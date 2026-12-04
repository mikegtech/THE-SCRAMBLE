#!/usr/bin/env python3
"""Attach a V2 read-scope grant to the dedicated demo pool, or restore prior trigger config."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

os.umask(0o077)
here = Path(__file__).resolve().parent
private = here.parents[1] / ".scramble-private"
profile = os.environ.get("SCRAMBLE_AWS_PROFILE", "boss")
region = "us-east-1"
stack = "the-scramble-quick-scope"
receipt = private / "quick-scope-trigger-rollback.json"
pool = json.loads((private / "identity-resources.json").read_text())["poolId"]
connector = json.loads((private / "quick-oauth-runtime.json").read_text())

if connector["issuer"] != f"https://cognito-idp.{region}.amazonaws.com/{pool}":
    raise SystemExit("The connector must belong to the dedicated demo pool.")


def aws(service, operation, data=None, *, missing_ok=False, extra=()):
    command = [
        "aws", "--profile", profile, "--region", region, "--no-cli-pager", "--output", "json",
        "--cli-connect-timeout", "4", "--cli-read-timeout", "10", service, operation, *extra,
    ]
    with tempfile.NamedTemporaryFile(mode="w", dir=private) as request:
        if data is not None:
            json.dump(data, request)
            request.flush()
            command.extend(["--cli-input-json", "file://" + request.name])
        proc = subprocess.run(command, capture_output=True, text=True, timeout=26)
    if proc.returncode:
        if missing_ok and ("does not exist" in proc.stderr or "not found" in proc.stderr.lower()):
            return None
        (private / "quick-scope-trigger-last-error.log").write_text(proc.stderr)
        raise SystemExit(f"{service} {operation} failed. Private diagnostics saved.")
    return json.loads(proc.stdout) if proc.stdout.strip() else {}


def describe_pool():
    result = aws("cognito-idp", "describe-user-pool", {"UserPoolId": pool})["UserPool"]
    if result["Name"] != "THE-SCRAMBLE-workplace" or result["Id"] != pool:
        raise SystemExit("Refusing to update a different user pool.")
    return result


def apply_trigger(before, config):
    shape = aws("cognito-idp", "update-user-pool", extra=("--generate-cli-skeleton", "input"))
    writable = {key: value for key, value in before.items() if key in shape and key != "LambdaConfig"}
    writable["UserPoolId"] = pool
    writable["PoolName"] = before["Name"]
    aws("cognito-idp", "update-user-pool", {**writable, "LambdaConfig": config})
    after = describe_pool()
    for key, expected in writable.items():
        if key not in ("UserPoolId", "PoolName") and after.get(key) != expected:
            raise SystemExit("A user pool setting changed unexpectedly. Review the private rollback receipt.")
    actual = after.get("LambdaConfig") or {}
    if config.get("PreTokenGenerationConfig") != actual.get("PreTokenGenerationConfig"):
        raise SystemExit("The user pool did not read back the expected V2 trigger.")
    expected_other = {k: v for k, v in config.items() if k != "PreTokenGeneration"}
    actual_other = {k: v for k, v in actual.items() if k != "PreTokenGeneration"}
    if expected_other != actual_other:
        raise SystemExit("The user pool did not preserve its other trigger settings.")


before = describe_pool()
previous = before.get("LambdaConfig") or {}
if sys.argv[1:] == ["--rollback"]:
    old = json.loads(receipt.read_text())
    if old["poolId"] != pool:
        raise SystemExit("The rollback file references a different pool.")
    apply_trigger(before, old["previousLambdaConfig"])
    print("Restored the demo pool's original Lambda configuration.")
    raise SystemExit(0)
prepare = sys.argv[1:] == ["--prepare"]
if sys.argv[1:] and not prepare:
    raise SystemExit("Usage: deploy_quick_scope_trigger.py [--prepare | --rollback]")
if previous.get("PreTokenGeneration") or previous.get("PreTokenGenerationConfig"):
    if not receipt.exists():
        raise SystemExit("The demo pool already has a pre-token trigger. Review it before replacing it.")

template = {
    "AWSTemplateFormatVersion": "2010-09-09",
    "Description": "Dedicated THE-SCRAMBLE Cognito Quick read-scope trigger",
    "Parameters": {key: {"Type": "String"} for key in ("DemoPoolId", "ConnectorClientId", "ApprovedOperatorSubject")},
    "Resources": {
        "ScopeFunctionLogs": {"Type": "AWS::Logs::LogGroup", "Properties": {
            "LogGroupName": {"Fn::Sub": "/aws/lambda/${AWS::StackName}"},
            "RetentionInDays": 7,
        }},
        "ScopeFunctionRole": {"Type": "AWS::IAM::Role", "Properties": {
            "AssumeRolePolicyDocument": {"Version": "2012-10-17", "Statement": [{
                "Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole",
            }]},
            "Policies": [{"PolicyName": "OwnLogStreams", "PolicyDocument": {
                "Version": "2012-10-17", "Statement": [{
                    "Effect": "Allow", "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
                    "Resource": {"Fn::GetAtt": ["ScopeFunctionLogs", "Arn"]},
                }],
            }}],
        }},
        "ScopeFunction": {"Type": "AWS::Lambda::Function", "Properties": {
            "FunctionName": {"Ref": "AWS::StackName"}, "Handler": "index.handler",
            "Runtime": "python3.13", "Timeout": 3, "MemorySize": 128,
            "Role": {"Fn::GetAtt": ["ScopeFunctionRole", "Arn"]},
            "Code": {"ZipFile": (here / "quick_scope_trigger.py").read_text()},
            "Environment": {"Variables": {
                "QUICK_CONNECTOR_CLIENT_ID": {"Ref": "ConnectorClientId"},
                "QUICK_OPERATOR_SUBJECT": {"Ref": "ApprovedOperatorSubject"},
            }},
        }},
        "CognitoInvoke": {"Type": "AWS::Lambda::Permission", "Properties": {
            "Action": "lambda:InvokeFunction", "FunctionName": {"Ref": "ScopeFunction"},
            "Principal": "cognito-idp.amazonaws.com", "SourceAccount": {"Ref": "AWS::AccountId"},
            "SourceArn": {"Fn::Sub": "arn:${AWS::Partition}:cognito-idp:${AWS::Region}:${AWS::AccountId}:userpool/${DemoPoolId}"},
        }},
    },
    "Outputs": {"FunctionArn": {"Value": {"Fn::GetAtt": ["ScopeFunction", "Arn"]}}},
}

found = aws("cloudformation", "describe-stacks", {"StackName": stack}, missing_ok=True)
if not found:
    aws("cloudformation", "create-stack", {
        "StackName": stack, "TemplateBody": json.dumps(template), "Capabilities": ["CAPABILITY_IAM"],
        "Parameters": [
            {"ParameterKey": "DemoPoolId", "ParameterValue": pool},
            {"ParameterKey": "ConnectorClientId", "ParameterValue": connector["clientId"]},
            {"ParameterKey": "ApprovedOperatorSubject", "ParameterValue": connector["subject"]},
        ],
        "Tags": [{"Key": "Project", "Value": "THE-SCRAMBLE"}],
    })
    print("Dedicated least-privilege scope trigger stack requested.", flush=True)
deadline = time.monotonic() + 160
while True:
    stack_state = aws("cloudformation", "describe-stacks", {"StackName": stack})["Stacks"][0]
    status = stack_state["StackStatus"]
    if status == "CREATE_COMPLETE":
        break
    if status != "CREATE_IN_PROGRESS" or time.monotonic() >= deadline:
        raise SystemExit(f"Scope trigger stack status: {status}")
    time.sleep(4)

params = {entry["ParameterKey"]: entry["ParameterValue"] for entry in stack_state["Parameters"]}
if params != {"DemoPoolId": pool, "ConnectorClientId": connector["clientId"], "ApprovedOperatorSubject": connector["subject"]}:
    raise SystemExit("The existing scope trigger stack is bound to different identities.")
arn = next(output["OutputValue"] for output in stack_state["Outputs"] if output["OutputKey"] == "FunctionArn")
if not receipt.exists():
    receipt.write_text(json.dumps({"poolId": pool, "previousLambdaConfig": previous, "installedTriggerArn": arn}, indent=2) + "\n")
if prepare:
    print("Dedicated stack ready. No user pool configuration was changed.", flush=True)
    raise SystemExit(0)
if (previous.get("PreTokenGeneration") not in (None, arn)
        or (previous.get("PreTokenGenerationConfig") or {}).get("LambdaArn") not in (None, arn)):
    raise SystemExit("The current pre-token trigger was changed outside this deployment.")
apply_trigger(before, {**previous, "PreTokenGenerationConfig": {"LambdaVersion": "V2_0", "LambdaArn": arn}})
print("Cognito V2 scope grant attached and read back. Original trigger configuration saved privately.", flush=True)
