# Run and verify THE SCRAMBLE

## Local preview

Use Node 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [the local workshop](http://localhost:4340/). Without AWS configuration, the site opens with a labeled synthetic snapshot. With the server running, `pnpm test` exercises the Cognito authorization contract with fixtures and checks the desktop and mobile drawer, focus, counts, and iframe persistence. Also run `pnpm check` and `pnpm build`. Install Playwright Chromium with `pnpm exec playwright install chromium` if needed.

## Amplify preview

The Amplify preview serves the live operator workspace at `/` and the anonymous policy walkthrough at `/snapshot/`. Sign in to the workspace through Cognito, then select **Chat** to open Quick Chat. The snapshot uses its own browser clock.

After provisioning the AWS workshop and web Lambda below, configure the existing preview, rebuild the Lambda with the private proxy settings, then deploy the Amplify package. Use Node 24 and the authorized AWS profile throughout.

```sh
python3 infra/amplify/configure.py --profile <profile>
python3 infra/web/package.py
SCRAMBLE_DEPLOY_PROFILE=<profile> python3 infra/web/deploy.py
node infra/amplify/build.mjs
aws --profile <profile> amplifygen3 deploy --app the-scramble-judge-desk --env preview --prebuilt .scramble-private/amplify-site
```

The configuration command gets the exact Amplify origin, registers its Cognito callback, and stores the proxy key privately. The Lambda requires that key before treating a request as coming through Amplify. Both HTTPS hosts keep independent session cookies.

## Authorized AWS demo

1. Provide the approved registered Quick user ARN as the private `SCRAMBLE_QUICK_USER_ARN` value. Run `python3 infra/identity/provision.py` with `SCRAMBLE_AWS_PROFILE` set to the authorized profile. It creates the dedicated Cognito pool, workspace app client, managed login, and demo operator. Keep the generated `.scramble-private/identity.env` and operator credential file local.
2. Set `SCRAMBLE_QUICK_REDIRECT_URI` to the exact callback shown in the Quick connector wizard and provision the separate confidential client with `python3 infra/identity/provision_quick_connector.py`.
3. Deploy the workshop in `us-east-1` with `python3 infra/workshop/deploy.py --profile <profile>`. Rerun `python3 infra/identity/provision_quick_connector.py` to register the workshop endpoint as a Cognito resource server and grant its `read` scope to the Quick client. `.scramble-private/quick-oauth.json` contains the endpoint, client credentials, OAuth URLs, callback, and scope.
4. In Quick, create **Workshop Status OAuth** through **Customize → Connectors → Create → Model Context Protocol (MCP)**. Choose **Public network**, **User authentication (OAuth)**, and **Custom OAuth app**. Use the private handoff values and leave **Public OAuth client** unchecked. Sign in as the approved operator. Enable only `get_session_status` in Permissions.
5. Load the private identity environment and use the authorized AWS profile. Run `python3 scripts/quick-agent.py setup` then `python3 scripts/quick-agent.py attach`. The script creates Scramble Desk and attaches Workshop Status OAuth. The [standby runbook](standby-runbook.md) is represented in the [published agent instructions](scramble-desk-instructions.md) and can be added as an agent document.
6. Set `SCRAMBLE_WORKSHOP_FUNCTION_NAME` and `SCRAMBLE_QUICK_AGENT_ID` from the private deployment outputs. Start the local app with the same AWS profile for IAM Lambda invocation and the Quick registered-user embed API. Sign in through Cognito and confirm the live clock is at 4:03 p.m.

### Hosted workspace

With the workshop backend, registered Quick user, and Cognito workspace client already provisioned, build and deploy the server package. Use the authorized AWS profile for both deployment and OAuth registration.

```sh
python3 infra/web/package.py
SCRAMBLE_DEPLOY_PROFILE=<profile> python3 infra/web/deploy.py
SCRAMBLE_AWS_PROFILE=<profile> python3 infra/identity/allow_hosted_origin.py <https-origin>
```

Pass the Lambda origin from `.scramble-private/web-host.json` to the last command if you also want direct sign-in there. The hosted workspace stores short-lived OAuth transactions and opaque operator sessions under distinct DynamoDB key prefixes. Its role can access only those prefixes. The workshop clock lives in its own record and persists across deployments.

### OAuth troubleshooting

Quick binds OAuth requests to the advertised MCP endpoint. The Cognito resource server identifier, access token audience, and MCP metadata `resource` use that exact URL, including `/mcp`. Discovery advertises `openid` for managed sign-in and the endpoint URL with `/read` appended for tool access. API Gateway validates the issuer, audience, and read scope, and the Lambda checks the dedicated client, operator, and access token type. After a scope change, start a fresh Quick sign-in. [AWS Quick MCP authentication](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html) · [Cognito resource binding](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-define-resource-servers.html)

## Judge walkthrough

1. Ask **There are 18 empty chairs. Can I let the standby line in?** in Scramble Desk.
2. Return to the signed-in workshop and select **Advance to 4:06**. If the drawer is open, close it to reach the clock. Reopening it keeps the same Quick iframe mounted.
3. Ask **What about now?** in the same conversation. Use **Copy question** and **Open in Quick** if the embed fails to show a reply.
4. Match both displayed receipts to their CloudWatch reads. Store the two receipts in the ignored `.scramble-private/native-quick-receipts.json` file with `first` and `second` keys. Run `python3 scripts/verify-quick-reads.py` under the authorized AWS profile.

Cognito uses authorization code, S256 PKCE, state and nonce. A verified subject maps to one approved registered Quick user server-side. The loopback process stores opaque sessions in memory. The workshop holds its clock in a DynamoDB record. The application can advance it using IAM-authenticated Lambda invocation. The external MCP connector reads synthetic status and never advances the clock.

## Related

- [THE SCRAMBLE overview](../README.md)
- [Builder Center submission](builder-center.md)
- [AWS MCP connector setup](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html)
