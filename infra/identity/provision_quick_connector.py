#!/usr/bin/env python3
"""Create the dedicated read-only Quick OAuth client in the demo's Cognito pool."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

os.umask(0o077)
region = "us-east-1"
private = Path(__file__).resolve().parents[2] / ".scramble-private"
handoff = private / "quick-oauth.json"
runtime = private / "quick-oauth-runtime.json"
scope = "scramble-workshop/read"
allowed_scopes = ["openid", scope]
client_name = "THE-SCRAMBLE-Quick-connector"


def save(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=private, delete=False) as output:
        json.dump(value, output, indent=2)
        output.write("\n")
    Path(output.name).replace(path)


def aws(operation, data, *, missing_ok=False):
    with tempfile.NamedTemporaryFile(mode="w", dir=private) as request:
        json.dump(data, request)
        request.flush()
        result = subprocess.run([
            "aws", "--profile", os.environ.get("SCRAMBLE_AWS_PROFILE", "boss"),
            "--region", region, "--no-cli-pager", "--output", "json",
            "--cli-connect-timeout", "5", "--cli-read-timeout", "12",
            "cognito-idp", operation, "--cli-input-json", "file://" + request.name,
        ], capture_output=True, text=True, timeout=40)
    if result.returncode:
        match = re.search(r"An error occurred \(([^)]+)\)", result.stderr)
        category = match.group(1) if match else "AWS request or transport failure"
        if category == "ResourceNotFoundException" and missing_ok:
            return None
        (private / "quick-oauth-last-error.log").write_text(result.stderr)
        raise SystemExit(f"{operation} failed: {category}. Details were saved privately.")
    return json.loads(result.stdout)


callback = os.environ.get("SCRAMBLE_QUICK_REDIRECT_URI", "")
if not re.fullmatch(r"https://us-east-1\.quicksight\.aws\.amazon\.com/sn/oauthcallback", callback):
    raise SystemExit("Set SCRAMBLE_QUICK_REDIRECT_URI to the exact US East Quick console redirect.")
if not private.is_dir() or private.stat().st_mode & 0o077:
    raise SystemExit("Use the owner-only .scramble-private directory.")

state = json.loads((private / "identity-resources.json").read_text())
workspace = dict(
    line.split("=", 1) for line in (private / "identity.env").read_text().splitlines() if line
)
pool = state["poolId"]
if not state.get("operatorConfirmed") or not re.fullmatch(r"us-east-1_[A-Za-z0-9]+", pool):
    raise SystemExit("Provision the dedicated Cognito workspace pool and operator first.")
issuer = f"https://cognito-idp.{region}.amazonaws.com/{pool}"
if workspace["SCRAMBLE_COGNITO_ISSUER"] != issuer:
    raise SystemExit("Workspace issuer does not match the dedicated Cognito pool.")
if not re.fullmatch(r"the-scramble-[a-f0-9]+", state["domain"]):
    raise SystemExit("Unexpected non-demo Cognito domain.")
base = f"https://{state['domain']}.auth.{region}.amazoncognito.com"

resource = {"UserPoolId": pool, "Identifier": "scramble-workshop"}
if not aws("describe-resource-server", resource, missing_ok=True):
    aws("create-resource-server", {
        **resource, "Name": "THE-SCRAMBLE workshop status",
        "Scopes": [{"ScopeName": "read", "ScopeDescription": "Read the synthetic workshop status"}],
    })
    print("Dedicated read scope registered.", flush=True)

options = {
    "UserPoolId": pool, "ClientName": client_name,
    "SupportedIdentityProviders": ["COGNITO"], "AllowedOAuthFlowsUserPoolClient": True,
    "AllowedOAuthFlows": ["code"], "AllowedOAuthScopes": allowed_scopes,
    "CallbackURLs": [callback], "DefaultRedirectURI": callback,
    "PreventUserExistenceErrors": "ENABLED", "EnableTokenRevocation": True,
    "ExplicitAuthFlows": ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
    "AccessTokenValidity": 1, "IdTokenValidity": 1, "RefreshTokenValidity": 1,
}
if handoff.exists():
    previous = json.loads(handoff.read_text())
    existing = aws("describe-user-pool-client", {
        "UserPoolId": pool, "ClientId": previous["clientId"],
    })["UserPoolClient"]
    if (
        existing["ClientName"] != client_name or existing["CallbackURLs"] != [callback]
        or set(existing["AllowedOAuthScopes"]) != set(allowed_scopes) or existing["AllowedOAuthFlows"] != ["code"]
    ):
        raise SystemExit("The existing dedicated Quick connector configuration is different.")
    client = existing
else:
    clients = aws("list-user-pool-clients", {"UserPoolId": pool, "MaxResults": 60})["UserPoolClients"]
    same_name = [item for item in clients if item["ClientName"] == client_name]
    if len(same_name) > 1:
        raise SystemExit("The dedicated Quick OAuth client inventory is ambiguous.")
    if same_name:
        existing = aws("describe-user-pool-client", {
            "UserPoolId": pool, "ClientId": same_name[0]["ClientId"],
        })["UserPoolClient"]
        if (
            existing.get("CallbackURLs") != [callback] or set(existing.get("AllowedOAuthScopes", [])) != set(allowed_scopes)
            or existing.get("AllowedOAuthFlows") != ["code"]
        ):
            raise SystemExit("An existing client with the dedicated name does not match the requested profile.")
        client = existing
    else:
        client = aws("create-user-pool-client", {**options, "GenerateSecret": True})["UserPoolClient"]
    if not client.get("ClientSecret") or client["ClientId"] == state["clientId"]:
        raise SystemExit("Expected a separate confidential Quick client.")
    save(handoff, {
        "authorizationUrl": base + "/oauth2/authorize",
        "tokenUrl": base + "/oauth2/token",
        "clientId": client["ClientId"],
        "clientSecret": client["ClientSecret"],
        "scope": scope,
    })

save(runtime, {
    "issuer": issuer, "clientId": client["ClientId"],
    "subject": workspace["SCRAMBLE_OPERATOR_SUBJECT"], "scope": scope,
})
print("Dedicated confidential Quick OAuth client is ready in .scramble-private/quick-oauth.json.", flush=True)
branding = aws("describe-managed-login-branding-by-client", {
    "UserPoolId": pool, "ClientId": client["ClientId"],
}, missing_ok=True)
if not branding:
    aws("create-managed-login-branding", {
        "UserPoolId": pool, "ClientId": client["ClientId"], "UseCognitoProvidedValues": True,
    })
print("Managed-login branding verified for the connector client.", flush=True)
