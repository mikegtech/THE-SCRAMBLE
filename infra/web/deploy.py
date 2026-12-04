"""Deploy the TanStack Start workshop to its dedicated demo Lambda."""

import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import zipfile

root = Path(__file__).resolve().parents[2]
private = root / ".scramble-private"
profile = os.getenv("SCRAMBLE_DEPLOY_PROFILE", "boss")
region = "us-east-1"
name = "the-scramble-web"

def aws(*args, optional=False):
    p = subprocess.run(["aws","--profile",profile,"--region",region,"--no-cli-pager",*args,"--output","json"],capture_output=True,text=True,timeout=25)
    if p.returncode:
        if optional and re.search(r"ResourceConflictException|ResourceNotFoundException|EntityAlreadyExists|NoSuchEntity|ResourceAlreadyExistsException",p.stderr):
            return None
        if "cannot be assumed" in p.stderr:
            raise RuntimeError("IAM role not propagated")
        raise RuntimeError(f"AWS {args[0]} {args[1]} failed: " + next(iter(re.findall(r"\((\w+(?:Exception|Error))\)",p.stderr)),"unknown error"))
    return json.loads(p.stdout) if p.stdout else {}

os.umask(0o077)
identity = dict(line.split("=",1) for line in (private/"identity.env").read_text().splitlines() if "=" in line)
workshop = json.loads((private/"workshop-aws.json").read_text())
session_table = workshop.get("WorkshopSessionTableName")
proxy_file = private/"amplify-proxy.json"
proxy = json.loads(proxy_file.read_text()) if proxy_file.is_file() else None
if proxy and (
    not re.fullmatch(r"https://[a-z0-9-]+\.amplify\.app", proxy.get("origin", ""))
    or not re.fullmatch(r"[A-Za-z0-9_-]{43}", proxy.get("key", ""))
    or not session_table
):
    raise SystemExit("Expected the Amplify origin, a proxy key, and the deployed session table.")
if session_table and not re.fullmatch(r"[A-Za-z0-9_.-]{3,255}", session_table):
    raise SystemExit("Invalid session table name.")
account=aws("sts","get-caller-identity")["Account"]
role=aws("iam","get-role","--role-name",name,optional=True)
if role is None:
    trust={"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
    role=aws("iam","create-role","--role-name",name,"--assume-role-policy-document",json.dumps(trust))
role_arn=role["Role"]["Arn"]
policy={"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["logs:CreateLogStream","logs:PutLogEvents"],"Resource":f"arn:aws:logs:{region}:{account}:log-group:/aws/lambda/{name}:*"},
 {"Effect":"Allow","Action":"lambda:InvokeFunction","Resource":f"arn:aws:lambda:{region}:{account}:function:the-scramble-workshop"},
 {"Effect":"Allow","Action":"quicksight:GenerateEmbedUrlForRegisteredUser","Resource":identity["SCRAMBLE_QUICK_USER_ARN"]},
]}
if session_table:
    policy["Statement"].append({
        "Effect": "Allow",
        "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"],
        "Resource": f"arn:aws:dynamodb:{region}:{account}:table/{session_table}",
        "Condition": {
            "ForAllValues:StringLike": {"dynamodb:LeadingKeys": ["oauth#*", "operator#*"]},
            "Null": {"dynamodb:LeadingKeys": "false"},
        },
    })
aws("logs","create-log-group","--log-group-name",f"/aws/lambda/{name}",optional=True)
aws("logs","put-retention-policy","--log-group-name",f"/aws/lambda/{name}","--retention-in-days","7")
aws("iam","put-role-policy","--role-name",name,"--policy-name","ScrambleWebScope","--policy-document",json.dumps(policy))

with tempfile.TemporaryDirectory() as tmp:
    archive=Path(tmp)/"placeholder.zip"
    with zipfile.ZipFile(archive,"w") as z:
        z.writestr("adapter.mjs","export const handler=async()=>({statusCode:503,body:'Deployment in progress'})\n")
    if aws("lambda","get-function","--function-name",name,optional=True) is None:
        for _ in range(6):
            try:
                aws("lambda","create-function","--function-name",name,"--runtime","nodejs24.x","--handler","adapter.handler","--role",role_arn,"--timeout","20","--memory-size","384","--zip-file","fileb://"+str(archive))
                break
            except RuntimeError as error:
                if str(error)!="IAM role not propagated": raise
                time.sleep(3)
        else:
            raise RuntimeError("IAM propagation timed out")
    url=aws("lambda","get-function-url-config","--function-name",name,optional=True)
    if url is None:
        url=aws("lambda","create-function-url-config","--function-name",name,"--auth-type","NONE")
    origin=url["FunctionUrl"].rstrip("/")
    (private/"web-host.json").write_text(json.dumps({"origin":origin})+"\n")
    print("Hosted origin allocated; see private web-host.json.",flush=True)
    aws("lambda","put-function-concurrency","--function-name",name,"--reserved-concurrent-executions","5" if session_table else "1")
    aws("lambda","add-permission","--function-name",name,"--statement-id","ScrambleWebUrl","--action","lambda:InvokeFunctionUrl","--principal","*","--function-url-auth-type","NONE",optional=True)
    aws("lambda","add-permission","--function-name",name,"--statement-id","ScrambleWebInvokeViaUrl","--action","lambda:InvokeFunction","--principal","*","--invoked-via-function-url",optional=True)
    artifact=private/"web-package.zip"
    for _ in range(45):
        if artifact.is_file(): break
        time.sleep(1)
    else:
        raise RuntimeError("Waiting for packaged server timed out")
    aws("lambda","update-function-code","--function-name",name,"--zip-file","fileb://"+str(artifact))
    aws("lambda","wait","function-updated","--function-name",name)
    agent=json.loads((private/"quick-agent.json").read_text())
    variables={key:value for key,value in identity.items() if key.startswith("SCRAMBLE_")}
    variables.update(SCRAMBLE_APP_ORIGIN=origin,SCRAMBLE_WORKSHOP_FUNCTION_NAME="the-scramble-workshop")
    agent_id=agent.get("agentId") or agent.get("AgentId") or agent.get("id")
    if agent_id: variables["SCRAMBLE_QUICK_AGENT_ID"]=agent_id
    if session_table: variables["SCRAMBLE_SESSION_TABLE"] = session_table
    if proxy: variables.update(SCRAMBLE_PROXY_ORIGIN=proxy["origin"],SCRAMBLE_PROXY_KEY=proxy["key"])
    config = Path(tmp)/"environment.json"
    config.write_text(json.dumps({"Variables": variables}))
    aws("lambda","update-function-configuration","--function-name",name,"--environment",f"file://{config}")
    aws("lambda","wait","function-updated","--function-name",name)
print("TanStack server and Cognito configuration deployed.")
