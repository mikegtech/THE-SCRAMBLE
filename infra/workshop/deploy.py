"""Package and deploy THE-SCRAMBLE workshop, then write outputs privately."""

import argparse
import json
import os
import pathlib
import re
import subprocess
import tempfile

here = pathlib.Path(__file__).resolve().parent
root = here.parents[1]
private_directory = root / ".scramble-private"
parser = argparse.ArgumentParser()
parser.add_argument("--profile")
parser.add_argument("--region", default="us-east-1")
parser.add_argument("--stack-name", default="the-scramble-workshop")
parser.add_argument("--oauth-config", type=pathlib.Path, default=private_directory / "quick-oauth-runtime.json")
args = parser.parse_args()

command = ["aws", "--no-cli-pager", "--region", args.region]
if args.profile:
    command += ["--profile", args.profile]

template = json.loads((here / "app-stack.json").read_text())
template["Resources"]["WorkshopFunction"]["Properties"]["Code"] = {
    "ZipFile": (here / "lambda_function.py").read_text()
}
oauth = json.loads(args.oauth_config.read_text())
issuer = oauth.get("issuer", "")
subject = oauth.get("subject", "")
client = oauth.get("clientId", "")
if not re.fullmatch(r"https://cognito-idp\.us-east-1\.amazonaws\.com/us-east-1_[A-Za-z0-9]+", issuer):
    parser.error("Expected a us-east-1 Cognito issuer")
if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", subject):
    parser.error("Expected an approved Cognito operator subject")
if not re.fullmatch(r"[a-z0-9]{10,128}", client):
    parser.error("Expected the dedicated connector client ID")

with tempfile.TemporaryDirectory() as folder:
    packaged = pathlib.Path(folder) / "template.json"
    parameters = pathlib.Path(folder) / "parameters.json"
    packaged.write_text(json.dumps(template))
    parameters.write_text(json.dumps([
        {"ParameterKey": key, "ParameterValue": value}
        for key, value in {
            "OAuthIssuer": issuer,
            "OAuthClientId": client,
            "OAuthOperatorSubject": subject,
        }.items()
    ]))
    subprocess.run(command + [
        "cloudformation", "deploy",
        "--stack-name", args.stack_name,
        "--template-file", str(packaged),
        "--parameter-overrides", f"file://{parameters}",
        "--capabilities", "CAPABILITY_IAM",
        "--no-fail-on-empty-changeset",
    ], check=True)

outputs = json.loads(subprocess.check_output(command + [
    "cloudformation", "describe-stacks",
    "--stack-name", args.stack_name,
    "--query", "Stacks[0].Outputs",
    "--output", "json",
], text=True))

os.umask(0o077)
private_directory.mkdir(mode=0o700, exist_ok=True)
with tempfile.NamedTemporaryFile(dir=private_directory, mode="w", delete=False) as file:
    json.dump({item["OutputKey"]: item["OutputValue"] for item in outputs}, file, indent=2)
    file.write("\n")
os.replace(file.name, private_directory / "workshop-aws.json")
print("Workshop deployed. Outputs saved to .scramble-private/workshop-aws.json.")
