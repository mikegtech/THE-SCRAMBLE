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
workshop = private / "workshop-aws.json"
client_name = "THE-SCRAMBLE-Quick-connector"


def save(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=private, delete=False) as output:
        json.dump(value, output, indent=2)
        output.write("\n")
    Path(output.name).replace(path)


def aws(operation, data, *, missing_ok=False):
    command = [
        "aws", "--profile", os.environ.get("SCRAMBLE_AWS_PROFILE", "boss"),
        "--region", region, "--no-cli-pager", "--output", "json",
        "--cli-connect-timeout", "5", "--cli-read-timeout", "12",
        "cognito-idp", operation,
    ]
    with tempfile.NamedTemporaryFile(mode="w", dir=private) as request:
        if data is None:
            command += ["--generate-cli-skeleton", "input"]
        else:
            json.dump(data, request)
            request.flush()
            command += ["--cli-input-json", "file://" + request.name]
        result = subprocess.run(command, capture_output=True, text=True, timeout=40)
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

scope = None
if workshop.exists():
    endpoint = json.loads(workshop.read_text())["McpEndpoint"]
    if not re.fullmatch(r"https://[a-z0-9]+\.execute-api\.us-east-1\.amazonaws\.com/mcp", endpoint):
        raise SystemExit("Expected the exact workshop API Gateway MCP endpoint.")
    resource = {"UserPoolId": pool, "Identifier": endpoint}
    server = aws("describe-resource-server", resource, missing_ok=True)
    if server is None:
        server = aws("create-resource-server", {
            **resource, "Name": "THE-SCRAMBLE workshop status",
            "Scopes": [{"ScopeName": "read", "ScopeDescription": "Read the synthetic workshop status"}],
        })
    if {item["ScopeName"] for item in server["ResourceServer"]["Scopes"]} != {"read"}:
        raise SystemExit("The endpoint resource server must expose only the read scope.")
    scope = endpoint + "/read"

options = {
    "UserPoolId": pool, "ClientName": client_name,
    "SupportedIdentityProviders": ["COGNITO"], "AllowedOAuthFlowsUserPoolClient": True,
    "AllowedOAuthFlows": ["code"], "AllowedOAuthScopes": ["openid"] + ([scope] if scope else []),
    "CallbackURLs": [callback], "DefaultRedirectURI": callback,
    "PreventUserExistenceErrors": "ENABLED", "EnableTokenRevocation": True,
    "ExplicitAuthFlows": ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
    "AccessTokenValidity": 1, "IdTokenValidity": 1, "RefreshTokenValidity": 1,
}
if runtime.exists():
    client_id = json.loads(runtime.read_text())["clientId"]
elif handoff.exists():
    client_id = json.loads(handoff.read_text())["clientId"]
else:
    clients = aws("list-user-pool-clients", {"UserPoolId": pool, "MaxResults": 60})["UserPoolClients"]
    same_name = [item for item in clients if item["ClientName"] == client_name]
    if len(same_name) > 1:
        raise SystemExit("The dedicated Quick OAuth client inventory is ambiguous.")
    client_id = same_name[0]["ClientId"] if same_name else None

if client_id:
    client_key = {"UserPoolId": pool, "ClientId": client_id}
    client = aws("describe-user-pool-client", client_key)["UserPoolClient"]
    if (
        client.get("ClientName") != client_name or client_id == state["clientId"]
        or not client.get("ClientSecret") or client.get("CallbackURLs") != [callback]
        or client.get("AllowedOAuthFlows") != ["code"]
    ):
        raise SystemExit("Expected the dedicated confidential Quick client and its exact callback.")
    if scope and set(client.get("AllowedOAuthScopes", [])) != set(options["AllowedOAuthScopes"]):
        shape = aws("update-user-pool-client", None)
        update = {key: value for key, value in client.items() if key in shape}
        update.update(client_key, AllowedOAuthScopes=["openid", scope])
        aws("update-user-pool-client", update)
        client = aws("describe-user-pool-client", client_key)["UserPoolClient"]
        if set(client.get("AllowedOAuthScopes", [])) != {"openid", scope} or client.get("CallbackURLs") != [callback]:
            raise SystemExit("Cognito readback differed from the requested scope or callback.")
else:
    client = aws("create-user-pool-client", {**options, "GenerateSecret": True})["UserPoolClient"]

if scope:
    save(handoff, {
        "authorizationUrl": base + "/oauth2/authorize",
        "tokenUrl": base + "/oauth2/token",
        "clientId": client["ClientId"],
        "clientSecret": client["ClientSecret"],
        "scope": scope,
        "authorizationScopes": ["openid", scope],
        "mcpEndpoint": endpoint,
        "redirectUrl": callback,
    })

save(runtime, {
    "issuer": issuer, "clientId": client["ClientId"],
    "subject": workspace["SCRAMBLE_OPERATOR_SUBJECT"], "scope": scope,
})
branding = aws("describe-managed-login-branding-by-client", {
    "UserPoolId": pool, "ClientId": client["ClientId"],
}, missing_ok=True)
if not branding:
    aws("create-managed-login-branding", {
        "UserPoolId": pool, "ClientId": client["ClientId"], "UseCognitoProvidedValues": True,
    })
if scope:
    print("Endpoint-bound Quick OAuth settings saved to .scramble-private/quick-oauth.json.", flush=True)
else:
    print("Quick client provisioned. Deploy the workshop and rerun this command to grant its read scope.", flush=True)
