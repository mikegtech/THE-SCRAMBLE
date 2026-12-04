#!/usr/bin/env python3
"""Provision only the isolated THE-SCRAMBLE demo identity resources."""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
from urllib.parse import urlparse

os.umask(0o077)
region = "us-east-1"
profile = os.environ.get("SCRAMBLE_AWS_PROFILE", "boss")
origin = os.environ.get("SCRAMBLE_APP_ORIGIN", "http://localhost:4340")
quick_user = os.environ.get("SCRAMBLE_QUICK_USER_ARN", "")
private = Path(__file__).resolve().parents[2] / ".scramble-private"
private.mkdir(mode=0o700, exist_ok=True)
private.chmod(0o700)
receipt = private / "identity-resources.json"
operator_file = private / "operator-credentials.json"
env_file = private / "identity.env"


def save(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, indent=2) + "\n")
    tmp.chmod(0o600)
    tmp.replace(path)


def aws(operation, values):
    with tempfile.NamedTemporaryFile(mode="w", dir=private) as request:
        json.dump(values, request)
        request.flush()
        proc = subprocess.run(
            [
                "aws", "--profile", profile, "--region", region, "--no-cli-pager",
                "--cli-connect-timeout", "5", "--cli-read-timeout", "12",
                "--output", "json", "cognito-idp", operation,
                "--cli-input-json", "file://" + request.name,
            ],
            text=True, capture_output=True, check=False,
        )
    if proc.returncode:
        match = re.search(r"An error occurred \(([^)]+)\)", proc.stderr)
        category = match.group(1) if match else "CLI configuration or local transport failure"
        (private / "identity-last-error.log").write_text(proc.stderr)
        raise SystemExit(f"{operation} failed: {category}. Details were saved privately.")
    return json.loads(proc.stdout) if proc.stdout.strip() else {}


url = urlparse(origin)
if (
    origin != f"{url.scheme}://{url.netloc}"
    or url.username
    or not url.hostname
    or (url.scheme != "https" and not (url.scheme == "http" and url.hostname == "localhost"))
):
    raise SystemExit("SCRAMBLE_APP_ORIGIN must be an exact HTTPS origin or HTTP localhost.")
if not re.fullmatch(r"arn:aws:quicksight:us-east-1:\d{12}:user/[^\s]+", quick_user):
    raise SystemExit("Set SCRAMBLE_QUICK_USER_ARN privately to the approved us-east-1 Quick user.")

state = json.loads(receipt.read_text()) if receipt.exists() else {"origin": origin}
if state["origin"] != origin:
    raise SystemExit("This demo pool is already bound to another origin. Review callback settings before changing it.")
if "poolId" not in state:
    state["poolId"] = aws("create-user-pool", {
        "PoolName": "THE-SCRAMBLE-workplace",
        "UserPoolTier": "ESSENTIALS",
        "AdminCreateUserConfig": {"AllowAdminCreateUserOnly": True},
        "UsernameConfiguration": {"CaseSensitive": False},
        "Policies": {"PasswordPolicy": {
            "MinimumLength": 16, "RequireLowercase": True, "RequireUppercase": True,
            "RequireNumbers": True, "RequireSymbols": True, "TemporaryPasswordValidityDays": 1,
        }},
        "UserPoolTags": {"Project": "THE-SCRAMBLE", "Purpose": "hackathon-demo"},
    })["UserPool"]["Id"]
    save(receipt, state)
    print("Dedicated pool created.", flush=True)

pool = state["poolId"]
if "domain" not in state:
    state["domain"] = "the-scramble-" + secrets.token_hex(5)
    save(receipt, state)
if not state.get("domainCreated"):
    aws("create-user-pool-domain", {"Domain": state["domain"], "UserPoolId": pool, "ManagedLoginVersion": 2})
    state["domainCreated"] = True
    save(receipt, state)
    print("Managed-login domain requested.", flush=True)

if "clientId" not in state:
    state["clientId"] = aws("create-user-pool-client", {
        "UserPoolId": pool, "ClientName": "THE-SCRAMBLE-workspace",
        "GenerateSecret": False, "PreventUserExistenceErrors": "ENABLED",
        "EnableTokenRevocation": True, "ExplicitAuthFlows": ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
        "SupportedIdentityProviders": ["COGNITO"], "AllowedOAuthFlowsUserPoolClient": True,
        "AllowedOAuthFlows": ["code"], "AllowedOAuthScopes": ["openid"],
        "CallbackURLs": [origin + "/api/auth/callback"], "LogoutURLs": [origin + "/"],
        "AccessTokenValidity": 1, "IdTokenValidity": 1, "RefreshTokenValidity": 1,
    })["UserPoolClient"]["ClientId"]
    save(receipt, state)
    print("Authorization-code client created.", flush=True)

if not state.get("brandingCreated"):
    aws("create-managed-login-branding", {
        "UserPoolId": pool, "ClientId": state["clientId"], "UseCognitoProvidedValues": True,
    })
    state["brandingCreated"] = True
    save(receipt, state)

if not operator_file.exists():
    save(operator_file, {
        "username": "scramble-operator-" + secrets.token_hex(5),
        "password": "aA1!" + secrets.token_urlsafe(28),
    })
operator = json.loads(operator_file.read_text())
if not state.get("operatorCreated"):
    aws("admin-create-user", {
        "UserPoolId": pool, "Username": operator["username"],
        "TemporaryPassword": operator["password"], "MessageAction": "SUPPRESS",
    })
    state["operatorCreated"] = True
    save(receipt, state)
if not state.get("operatorConfirmed"):
    aws("admin-set-user-password", {
        "UserPoolId": pool, "Username": operator["username"], "Password": operator["password"], "Permanent": True,
    })
    state["operatorConfirmed"] = True
    save(receipt, state)

user = aws("admin-get-user", {"UserPoolId": pool, "Username": operator["username"]})
if not user.get("Enabled") or user["UserStatus"] != "CONFIRMED":
    raise SystemExit("Demo operator is not confirmed and enabled.")
subject = next(item["Value"] for item in user["UserAttributes"] if item["Name"] == "sub")
env = {
    "SCRAMBLE_APP_ORIGIN": origin,
    "SCRAMBLE_COGNITO_ISSUER": f"https://cognito-idp.{region}.amazonaws.com/{pool}",
    "SCRAMBLE_COGNITO_LOGIN_ORIGIN": f"https://{state['domain']}.auth.{region}.amazoncognito.com",
    "SCRAMBLE_COGNITO_CLIENT_ID": state["clientId"],
    "SCRAMBLE_OPERATOR_SUBJECT": subject,
    "SCRAMBLE_QUICK_USER_ARN": quick_user,
}
env_file.write_text("".join(f"{key}={value}\n" for key, value in env.items()))
env_file.chmod(0o600)
print("Cognito local operator confirmed. Private sign-in material is in .scramble-private/.")
