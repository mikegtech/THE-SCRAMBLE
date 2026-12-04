"""Verify deployed discovery and the read-only workshop contract."""

import argparse
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request

root = pathlib.Path(__file__).resolve().parents[2]
private = root / ".scramble-private"
parser = argparse.ArgumentParser()
parser.add_argument("--profile")
parser.add_argument("--region", default="us-east-1")
parser.add_argument("--exercise-clock", action="store_true", help="Verify both phases and restore the original clock")
parser.add_argument("--bearer-stdin", action="store_true", help="Read the OAuth access token from standard input")
options = parser.parse_args()
connection = json.loads((private / "workshop-aws.json").read_text())
endpoint = connection["McpEndpoint"]
session_id = "reinvent-workshop"
arguments = {"sessionId": session_id}
protocol = "2025-03-26"
token = sys.stdin.readline().strip() if options.bearer_stdin else ""
if options.bearer_stdin and not token:
    parser.error("Expected an access token on standard input")


def mcp_headers(authenticate):
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": protocol,
    }
    if authenticate and token:
        headers["Authorization"] = "Bearer " + token
    return headers


def send(method, params=None, request_id=1, authenticate=True):
    data = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if request_id is not None:
        data["id"] = request_id
    request = urllib.request.Request(endpoint, data=json.dumps(data).encode(), headers=mcp_headers(authenticate), method="POST")
    with urllib.request.urlopen(request, timeout=15) as response:
        body = response.read()
        return response.status, json.loads(body) if body else None


def read():
    status, response = send("tools/call", {"name": "get_session_status", "arguments": arguments})
    assert status == 200
    data = response["result"]["structuredContent"]
    assert json.loads(response["result"]["content"][0]["text"]) == data
    assert data["sessionId"] == session_id and data["capacity"] == 60 and data["checkedIn"] == 42
    assert data["readReceipt"]
    return data


def clock(action):
    cli = ["aws", "--no-cli-pager", "--region", options.region]
    if options.profile:
        cli.extend(["--profile", options.profile])
    with tempfile.TemporaryDirectory() as directory:
        output = pathlib.Path(directory) / "response.json"
        metadata = json.loads(subprocess.check_output(cli + [
            "lambda", "invoke", "--function-name", connection["WorkshopFunctionName"],
            "--cli-binary-format", "raw-in-base64-out", "--payload",
            json.dumps({"action": action, **arguments}), str(output),
        ], text=True))
        assert metadata["StatusCode"] == 200 and not metadata.get("FunctionError"), metadata
        return json.loads(output.read_text())


try:
    send("tools/list", authenticate=False)
except urllib.error.HTTPError as error:
    assert error.code == 401
else:
    raise AssertionError("Secure endpoint did not reject an unauthenticated MCP request")

metadata_url = urllib.parse.urljoin(endpoint, "/.well-known/oauth-protected-resource/mcp")
with urllib.request.urlopen(metadata_url, timeout=15) as response:
    assert response.status == 200
    metadata = json.load(response)
    assert metadata["resource"] == endpoint and metadata["scopes_supported"] == ["openid", endpoint + "/read"]
print("OAuth endpoint rejects anonymous MCP and publishes protected-resource metadata.")
if not token:
    if options.exercise_clock:
        parser.error("--exercise-clock requires --bearer-stdin for authenticated MCP reads")
    sys.exit()

status, initialization = send("initialize", {"protocolVersion": protocol, "capabilities": {}, "clientInfo": {"name": "scramble-smoke", "version": "1.0.0"}})
assert status == 200 and initialization["result"]["protocolVersion"] == protocol
assert send("notifications/initialized", request_id=None) == (202, None)
status, discovery = send("tools/list")
assert status == 200
tools = discovery["result"]["tools"]
assert [tool["name"] for tool in tools] == ["get_session_status"]
assert tools[0]["annotations"]["readOnlyHint"]
_, mutation_attempt = send("tools/call", {"name": "advance_clock", "arguments": arguments})
assert mutation_attempt["error"]["code"] == -32602
_, wrong_session = send("tools/call", {"name": "get_session_status", "arguments": {"sessionId": "unrelated"}})
assert wrong_session["error"]["code"] == -32602

try:
    urllib.request.urlopen(urllib.request.Request(endpoint, data=json.dumps({"action": "advance", **arguments}).encode(), headers=mcp_headers(True), method="POST"), timeout=15).close()
except urllib.error.HTTPError as error:
    assert error.code == 400
else:
    raise AssertionError("Public endpoint did not reject a direct control request")

if options.exercise_clock:
    original = clock("read")["demoTime"]
    try:
        clock("reset")
        before = read()
        assert (before["demoTime"], before["activeHolds"], before["availableSeats"]) == ("16:03", 18, 0)
        clock("advance")
        after = read()
        assert (after["demoTime"], after["activeHolds"], after["availableSeats"]) == ("16:06", 0, 18)
        assert before["readReceipt"] != after["readReceipt"]
    finally:
        clock("reset" if original == "16:03" else "advance")
    os.umask(0o077)
    with (private / "workshop-smoke.json").open("w") as evidence:
        json.dump({"before": before, "after": after}, evidence, indent=2)
    print("Clock transitions and distinct receipts verified. Original clock restored.")
else:
    data = read()
    print(f"Read verified at {data['demoTime']}.")
print("MCP lifecycle, one read-only tool, wrong-session denial, and public mutation denial passed.")
