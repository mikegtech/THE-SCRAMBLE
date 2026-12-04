# THE SCRAMBLE development guide

This public repository contains a synthetic workshop demo. Keep credentials, AWS identity and account values, signed embed URLs, and live read receipts in the ignored `.scramble-private/` directory. Use Node 24 and pnpm. Keep new changes inside this repository.

The workshop source of truth is one record for `reinvent-workshop`. The browser uses Cognito for operator sign-in. Only a verified operator can advance the demo clock. The public MCP transport serves synthetic status and exposes only `get_session_status`. Quick and the UI must read the same record. Maintain a single Quick conversation across the demo clock change.

Verify 60 seats, 42 checked in, 18 holds and no standby availability at 4:03 p.m. Verify 42 checked in, zero holds and 18 available at 4:06 p.m. Use the two distinct backend receipts to substantiate any live Quick claim. Label fallback screenshots and policy previews.
