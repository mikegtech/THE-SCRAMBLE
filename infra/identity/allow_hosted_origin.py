#!/usr/bin/env python3
"""Add an exact HTTPS callback to the isolated workspace client and keep loopback."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlparse

os.umask(0o077)
private = Path(__file__).resolve().parents[2] / ".scramble-private"
profile = os.environ.get("SCRAMBLE_AWS_PROFILE", "boss")
if len(sys.argv) != 2:
    raise SystemExit("Usage: allow_hosted_origin.py https://deployed-workspace-origin")
origin = sys.argv[1].rstrip("/")
url = urlparse(origin)
if url.scheme != "https" or not url.hostname or origin != f"https://{url.netloc}" or url.username or url.port:
    raise SystemExit("Supply the exact HTTPS deployment origin, without path or port.")
state = json.loads((private / "identity-resources.json").read_text())
env = dict(line.split("=", 1) for line in (private / "identity.env").read_text().splitlines() if line)
assert env["SCRAMBLE_COGNITO_CLIENT_ID"] == state["clientId"]
assert env["SCRAMBLE_COGNITO_ISSUER"] == f"https://cognito-idp.us-east-1.amazonaws.com/{state['poolId']}"


def aws(operation, request=None, extra=()):
    command = ["aws", "--profile", profile, "--region", "us-east-1", "--no-cli-pager",
               "--cli-connect-timeout", "4", "--cli-read-timeout", "8", "--output", "json",
               "cognito-idp", operation, *extra]
    with tempfile.NamedTemporaryFile(mode="w", dir=private) as file:
        if request is not None:
            json.dump(request, file)
            file.flush()
            command += ["--cli-input-json", "file://" + file.name]
        proc = subprocess.run(command, capture_output=True, text=True, timeout=18)
    if proc.returncode:
        (private / "hosted-identity-last-error.log").write_text(proc.stderr)
        raise SystemExit(f"{operation} failed; diagnostics saved privately.")
    return json.loads(proc.stdout)


identity = {"UserPoolId": state["poolId"], "ClientId": state["clientId"]}
client = aws("describe-user-pool-client", identity)["UserPoolClient"]
if client["ClientName"] != "THE-SCRAMBLE-workspace" or client.get("ClientSecret"):
    raise SystemExit("Refusing to update any other Cognito client.")
loopback = state["origin"]
if loopback + "/api/auth/callback" not in client["CallbackURLs"] or loopback + "/" not in client["LogoutURLs"]:
    raise SystemExit("Existing workspace loopback callbacks are unexpected.")
shape = aws("update-user-pool-client", extra=("--generate-cli-skeleton", "input"))
desired = {k: v for k, v in client.items() if k in shape}
before = dict(desired)
desired["CallbackURLs"] = list(dict.fromkeys(client["CallbackURLs"] + [origin + "/api/auth/callback"]))
desired["LogoutURLs"] = list(dict.fromkeys(client["LogoutURLs"] + [origin + "/"]))
if desired != before:
    (private / "hosted-workspace-client-before.json").write_text(json.dumps(before, indent=2) + "\n")
    aws("update-user-pool-client", desired)
    updated = aws("describe-user-pool-client", identity)["UserPoolClient"]
    if any(
        set(updated.get(key, [])) != set(value) if key in ("CallbackURLs", "LogoutURLs")
        else updated.get(key) != value
        for key, value in desired.items()
    ):
        raise SystemExit("Callback readback differed. Review the private rollback file.")
env["SCRAMBLE_APP_ORIGIN"] = origin
(private / "hosted-identity.env").write_text("".join(f"{k}={v}\n" for k, v in env.items()))
print("Exact hosted callback and logout are allowlisted. Existing loopback registration preserved.")
