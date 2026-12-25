# bughouse: how to work here

- Tests (owner, 2026-12-25): write a test only when fixing a bug, as its regression test. No tests for new features.
- Speed first: commit straight to main; the hub deploys every main commit to https://bughouse.hub.vadzim.info/.
- The UI is in Belarusian and phone-first. State lives in server memory only; identity is a cookie.
