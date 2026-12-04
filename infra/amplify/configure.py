"""Configure the existing preview's private connection to the workshop web Lambda."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile


root = Path(__file__).resolve().parents[2]
private = root / ".scramble-private"
parser = argparse.ArgumentParser()
parser.add_argument("--profile", required=True)
parser.add_argument("--app", default="the-scramble-judge-desk")
args = parser.parse_args()
os.umask(0o077)


def amplify(*operation, value=None):
    command = [
        "aws", "--profile", args.profile, "--region", "us-east-1", "--no-cli-pager",
        "--cli-connect-timeout", "5", "--cli-read-timeout", "15", "amplifygen3",
        *operation, "--app", args.app, "--env", "preview", "--output", "json",
    ]
    result = subprocess.run(command, input=value, capture_output=True, text=True, timeout=45)
    if result.returncode:
        (private / "amplify-config-last-error.log").write_text(result.stderr)
        raise SystemExit(f"Amplify {operation[0]} {operation[1]} failed. See the private diagnostic.")
    return result.stdout


upstream = json.loads((private / "web-host.json").read_text())["origin"]
origin = json.loads(amplify("env", "get"))["Url"].rstrip("/")
if not re.fullmatch(r"https://[a-z0-9-]+\.amplify\.app", origin):
    raise SystemExit("Expected an Amplify HTTPS preview URL.")
if not re.fullmatch(r"https://[a-z0-9]+\.lambda-url\.us-east-1\.on\.aws", upstream):
    raise SystemExit("Expected the dedicated us-east-1 web Lambda URL.")

binding = private / "amplify-proxy.json"
if binding.exists():
    saved = json.loads(binding.read_text())
    if saved.get("origin") != origin or not re.fullmatch(r"[A-Za-z0-9_-]{43}", saved.get("key", "")):
        raise SystemExit("Existing private proxy binding differs from this preview.")
    key = saved["key"]
else:
    key = secrets.token_urlsafe(32)
    with tempfile.NamedTemporaryFile(mode="w", dir=private, delete=False) as file:
        json.dump({"origin": origin, "key": key}, file)
    os.replace(file.name, binding)

amplify("var", "set", "SCRAMBLE_UPSTREAM_ORIGIN", upstream)
amplify("var", "set", "SCRAMBLE_PROXY_KEY", "--secret", value=key + "\n")
subprocess.run(
    [sys.executable, str(root / "infra/identity/allow_hosted_origin.py"), origin],
    env={**os.environ, "SCRAMBLE_AWS_PROFILE": args.profile},
    check=True,
)
print(f"Amplify proxy and Cognito callback configured for {origin}.")
