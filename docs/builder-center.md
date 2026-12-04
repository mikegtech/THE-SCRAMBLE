# THE-SCRAMBLE Workshop Desk

## Problem

A sold-out workshop can have a row of empty chairs. At 4:03 p.m., 42 of 60 attendees have checked in and the other 18 still have reserved seats. The operator needs to know whether they can admit anyone from the standby line before those reservations expire.

## What we built

THE-SCRAMBLE puts the seating map, policy, and current availability in one operator workspace. The operator opens Scramble Desk and asks whether the standby line can enter. Policy SB-01 keeps unclaimed seats held until 4:05 p.m. The operator advances the demo clock to 4:06 p.m. and asks “What about now?” in the same conversation. The second read of the same workshop shows 18 seats available for standby.

We built the workspace in TanStack Start and TypeScript with Amazon Cognito managed sign-in and a drawer for Amazon Quick Chat. Amazon API Gateway validates Cognito access tokens for the read-only Lambda MCP action, and Amazon DynamoDB holds the shared workshop clock. CloudFormation provisions the backend. The signed-in operator advances the clock through the app’s IAM-authorized Lambda call. The deployed tool returned the expected counts at both times with distinct read receipts in Amazon CloudWatch Logs.

## What we learned

An empty chair describes the room. An available seat describes the room, the policy, and the time. Re-reading the current workshop record on every follow-up lets the assistant explain a changed decision and gives the operator a receipt for the evidence behind it.

## Submission checklist

- Capture the full seating map at 4:03 p.m. with 42 checked in, 18 held, zero available, and **Sold out** visible.
- Capture the first verified Quick answer while the clock is still at 4:03 p.m. Show that the seats are held until 4:05 p.m.
- Advance the clock once and capture the follow-up in the same conversation. Show 4:06 p.m. and 18 seats available. Match both displayed answers to their separate backend receipts before claiming live Quick verification.
- Describe the path that passed. If only native Quick works, say the workspace links to native Quick. If a screenshot uses the snapshot fallback, label it **Snapshot demo**. Claim workforce federation or embedded replies only after observing them.

## Related

- [Public source repository](https://github.com/mikegtech/THE-SCRAMBLE)
- [Standby policy SB-01](standby-runbook.md)
