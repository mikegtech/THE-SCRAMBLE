"""Cognito V2 trigger for this demo's dedicated Quick reader."""
import os

READ_SCOPE = "scramble-workshop/read"


def handler(event, _context):
    request = event.get("request") or {}
    caller = event.get("callerContext") or {}
    claims = request.get("userAttributes") or {}
    scopes = request.get("scopes") or []
    client_id = os.environ["QUICK_CONNECTOR_CLIENT_ID"]
    subject = os.environ["QUICK_OPERATOR_SUBJECT"]

    if caller.get("clientId") != client_id or claims.get("sub") != subject:
        return event
    if "openid" not in scopes or READ_SCOPE in scopes:
        return event

    response = event.setdefault("response", {})
    override = response.setdefault("claimsAndScopeOverrideDetails", {})
    access = override.setdefault("accessTokenGeneration", {})
    added = access.setdefault("scopesToAdd", [])
    if READ_SCOPE not in added:
        added.append(READ_SCOPE)
    return event
