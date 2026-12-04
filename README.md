# THE SCRAMBLE

A re:Invent workshop standby desk. Of 60 reserved seats, 42 are checked in and 18 are empty. Standby policy [SB-01](docs/standby-runbook.md) holds the unclaimed reservations until 4:05 p.m., five minutes after the workshop starts.

## Judge walkthrough

The public walkthrough opens without an account and uses a simulated clock and deterministic policy answers. [Open the public walkthrough](https://preview-fw54--the-scramble-judge-desk.amplify.app/snapshot/).

1. At **4:03 p.m.**, open **Chat** to see why the workshop shows **Sold out** even with 18 empty chairs.
2. Close the drawer, click **Advance to 4:06**, and reopen **Chat** to see that up to 18 standby attendees can enter in line order.
3. Click **Reset demo** to replay both states.

| Demo time, Las Vegas | Checked in | Held | Available | Standby decision |
| --- | ---: | ---: | ---: | --- |
| 4:03 p.m. | 42 | 18 | 0 | Wait until 4:05 p.m. |
| 4:06 p.m. | 42 | 0 | 18 | Admit up to 18 in line order. |

## Live operator workflow

An approved operator selects **Operator sign-in**, authenticates through Cognito, and clicks **Chat**. Scramble Desk opens as an embedded Amazon Quick conversation. The operator asks whether standby can enter, advances the clock, then asks **What about now?** in the same conversation. The agent is instructed to read the workshop record on every availability question. [Open the operator workspace](https://preview-fw54--the-scramble-judge-desk.amplify.app/).

### 1. The embedded Quick composer

The hosted Lambda workspace shows Scramble Desk’s own **Ask a question** field alongside the seat map. The app opens Quick using the registered user mapped to the signed-in operator.

![Embedded Scramble Desk composer in the Lambda-hosted workshop at 4:06 p.m.](docs/images/scramble-desk-embedded-composer.png)

### 2. A live answer in the Amplify workspace

On Amplify, the operator asked whether standby could enter. Scramble Desk cited the Workshop Status OAuth connector and displayed **60 seats, 42 checked in, zero active holds, and 18 available**. The 4:06 p.m. seat map shows those same 18 seats available.

![Scramble Desk answers a live question in Amplify and reports 18 available seats.](docs/images/scramble-desk-live-reply.png)

### 3. The MCP action behind that answer

Further down the same reply, Quick shows **`get_session_status` submitted**. The backend logged a fresh read at the 4:06 p.m. demo state, matching the answer shown in the drawer.

![The same embedded reply shows the get_session_status MCP action and 18 available seats.](docs/images/scramble-desk-mcp-action.png)

## What made it work

- **Operator sign-in.** The TanStack Start app uses Cognito authorization code with PKCE and stores an opaque session in DynamoDB. The server maps the verified operator to an approved Quick user and generates the embed URL for the Amplify origin.
- **One workshop record.** The app and `get_session_status` read the same DynamoDB record. A signed-in operator can advance the demo clock through Lambda. The MCP tool provides read-only access.
- **Quick connector authorization.** The Cognito resource server uses the exact MCP endpoint URL. API Gateway checks the token’s audience and read scope before Lambda returns the workshop status and a fresh receipt logged in CloudWatch.

- [Run the app and deploy the lab](docs/deployment.md)
- [Standby policy SB-01](docs/standby-runbook.md)
- [Scramble Desk instructions](docs/scramble-desk-instructions.md)
- [Builder Center submission copy](docs/builder-center.md)
