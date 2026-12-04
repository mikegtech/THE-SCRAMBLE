# THE SCRAMBLE

[Open the operator workspace](https://preview-fw54--the-scramble-judge-desk.amplify.app/) for Cognito sign-in and embedded Quick Chat. The [public snapshot walkthrough](https://preview-fw54--the-scramble-judge-desk.amplify.app/snapshot/) shows both policy decisions without sign-in.

A re:Invent workshop standby desk. It shows when a physically empty chair becomes a seat someone in the standby line can use.

| Demo time, Las Vegas | Checked in | Held | Available | Standby decision |
| --- | ---: | ---: | ---: | --- |
| 4:03 p.m. | 42 | 18 | 0 | Wait until 4:05 p.m. |
| 4:06 p.m. | 42 | 0 | 18 | Admit up to 18 in line order. |

Open the workshop, sign in as the operator, and ask Scramble Desk whether standby can enter. Advance the demo clock, then ask **What about now?** in the same conversation. Quick reads the current workshop record on each turn.

The workspace is built with TanStack Start and TypeScript. Cognito manages operator login, Amazon Quick hosts the conversation, and a read-only MCP tool retrieves workshop state from Lambda and DynamoDB.

- [Run the app and deploy the lab](docs/deployment.md)
- [Standby policy SB-01](docs/standby-runbook.md)
- [Scramble Desk instructions](docs/scramble-desk-instructions.md)
- [Builder Center submission copy](docs/builder-center.md)
