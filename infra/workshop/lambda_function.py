"""Read-only MCP and IAM-only clock control for the synthetic workshop."""

import base64
import json
import os
import uuid
from datetime import datetime, timezone
from urllib.parse import urlparse

import boto3
from botocore.exceptions import ClientError

SESSION_ID = "reinvent-workshop"
START_TIME = "16:03"
ADVANCED_TIME = "16:06"
PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26")
TOOL_NAME = "get_session_status"
OAUTH_ISSUER = os.getenv("WORKSHOP_OAUTH_ISSUER", "")
OAUTH_CLIENT = os.getenv("WORKSHOP_OAUTH_CLIENT", "")
OAUTH_SUBJECT = os.getenv("WORKSHOP_OAUTH_SUBJECT", "")
RESOURCE_URL = os.getenv("WORKSHOP_RESOURCE_URL", "")
READ_SCOPE = RESOURCE_URL + "/read"
API_DOMAIN = urlparse(RESOURCE_URL).netloc
METADATA_PATH = "/.well-known/oauth-protected-resource"
QUICK_ORIGINS = {
    "https://us-east-1.quicksight.aws.amazon.com",
    "https://quicksight.aws.amazon.com",
}
TABLE_NAME = os.environ["WORKSHOP_TABLE"]
table = boto3.client("dynamodb", config=boto3.session.Config(retries={"total_max_attempts": 2}))
key = {"sessionId": {"S": SESSION_ID}}

TOOL = {
    "name": TOOL_NAME,
    "description": "Read the current synthetic workshop clock and capacity, including reservation holds, standby seats, and a fresh read receipt. Re-read on follow-up availability questions.",
    "inputSchema": {
        "type": "object",
        "properties": {"sessionId": {"type": "string", "description": "The exact workshop session ID, reinvent-workshop."}},
        "required": ["sessionId"],
        "additionalProperties": False,
    },
    "annotations": {"title": "Get workshop session status", "readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
}


def project(time):
    holds = 18 if time == START_TIME else 0
    return {
        "sessionId": SESSION_ID,
        "capacity": 60,
        "checkedIn": 42,
        "activeHolds": holds,
        "availableSeats": 60 - 42 - holds,
        "demoTime": time,
    }


def read_status():
    response = table.get_item(TableName=TABLE_NAME, Key=key, ConsistentRead=True)
    item = response.get("Item")
    time = item["demoTime"]["S"] if item else START_TIME
    if time not in (START_TIME, ADVANCED_TIME):
        raise ValueError("Unexpected workshop state")
    return project(time)


def change_clock(time):
    table.update_item(
        TableName=TABLE_NAME,
        Key=key,
        UpdateExpression="SET demoTime = :time",
        ExpressionAttributeValues={":time": {"S": time}},
    )
    print(json.dumps({"event": "clock_updated", "sessionId": SESSION_ID, "demoTime": time}))
    return project(time)


def http(status, value=None, extra_headers=None):
    headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
    headers.update(extra_headers or {})
    if value is not None:
        headers["Content-Type"] = "application/json"
    return {"statusCode": status, "headers": headers, "body": json.dumps(value) if value is not None else ""}


def rpc(message_id, result):
    return http(200, {"jsonrpc": "2.0", "id": message_id, "result": result})


def rpc_error(message_id, code, message, status=200):
    return http(status, {"jsonrpc": "2.0", "id": message_id, "error": {"code": code, "message": message}})


def authorized_operator(request_context):
    jwt = (request_context.get("authorizer") or {}).get("jwt") or {}
    claims = jwt.get("claims") or {}
    scopes = jwt.get("scopes") or (claims.get("scope") or "").split()
    return bool(
        OAUTH_ISSUER and OAUTH_CLIENT and OAUTH_SUBJECT
        and claims.get("iss") == OAUTH_ISSUER
        and claims.get("client_id") == OAUTH_CLIENT
        and claims.get("sub") == OAUTH_SUBJECT
        and claims.get("token_use") == "access"
        and READ_SCOPE in scopes
    )


def remote_request(event):
    context = event["requestContext"]
    if not API_DOMAIN or context.get("domainName") != API_DOMAIN:
        return http(403, {"error": "Use the workshop OAuth endpoint"})
    if event.get("rawPath") in (METADATA_PATH, METADATA_PATH + "/mcp"):
        return http(200, {
            "resource": RESOURCE_URL,
            "authorization_servers": [OAUTH_ISSUER],
            "scopes_supported": ["openid", READ_SCOPE],
            "bearer_methods_supported": ["header"],
        })
    if not authorized_operator(context):
        return http(403, {"error": "Workshop operator is not authorized"})
    return mcp(event)


def mcp(event):
    if event.get("rawPath") != "/mcp":
        return http(404, {"error": "Not found"})
    headers = event.get("headers") or {}
    if headers.get("origin") and headers["origin"] not in QUICK_ORIGINS:
        return http(403, {"error": "Origin not allowed"})
    if event["requestContext"]["http"]["method"] != "POST":
        return http(405, {"error": "Use POST for this MCP endpoint"}, {"Allow": "POST"})
    if headers.get("mcp-protocol-version", PROTOCOLS[-1]) not in PROTOCOLS:
        return rpc_error(None, -32600, "Unsupported MCP protocol version", 400)
    body = event.get("body") or ""
    if len(body) > 16_384:
        return http(413, {"error": "Request too large"})
    try:
        if event.get("isBase64Encoded"):
            body = base64.b64decode(body, validate=True)
        request = json.loads(body)
    except (ValueError, UnicodeError):
        return rpc_error(None, -32700, "Parse error", 400)
    if not isinstance(request, dict) or request.get("jsonrpc") != "2.0":
        return rpc_error(None, -32600, "Invalid request", 400)
    method = request.get("method")
    if "id" not in request:
        return http(202)
    message_id = request["id"]
    params = request.get("params", {})
    if not isinstance(params, dict):
        return rpc_error(message_id, -32602, "Invalid parameters")
    if method == "initialize":
        requested = params.get("protocolVersion")
        return rpc(message_id, {
            "protocolVersion": requested if requested in PROTOCOLS else PROTOCOLS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "the-scramble", "version": "1.0.0"},
        })
    if method == "ping":
        return rpc(message_id, {})
    if method == "tools/list":
        return rpc(message_id, {"tools": [TOOL]})
    if method != "tools/call":
        return rpc_error(message_id, -32601, "Method not found")
    if params.get("name") != TOOL_NAME or params.get("arguments") != {"sessionId": SESSION_ID}:
        return rpc_error(message_id, -32602, "Use get_session_status with sessionId reinvent-workshop")
    try:
        snapshot = read_status()
    except (ClientError, ValueError, KeyError):
        return rpc(message_id, {"isError": True, "content": [{"type": "text", "text": "Current workshop status is unavailable."}]})
    snapshot["readReceipt"] = str(uuid.uuid4())
    print(json.dumps({"event": "workshop_mcp_read", "observedAt": datetime.now(timezone.utc).isoformat(), **snapshot}))
    return rpc(message_id, {"content": [{"type": "text", "text": json.dumps(snapshot)}], "structuredContent": snapshot})


def handler(event, _context):
    # HTTP requests arrive in the AWS proxy envelope. Caller-supplied JSON
    # never reaches the IAM-only operations as a direct invocation.
    if "requestContext" in event:
        return remote_request(event)
    if event.get("sessionId") != SESSION_ID:
        return {"error": "Unknown session"}
    action = event.get("action")
    if action == "read":
        return read_status()
    if action == "advance":
        return change_clock(ADVANCED_TIME)
    if action == "reset":
        return change_clock(START_TIME)
    return {"error": "Unknown action"}
