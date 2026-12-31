# bughouse: how to work here

- Tests (owner, 2026-12-25): write a test only when fixing a bug, as its regression test. No tests for new features.
- Speed first, through land: commit on a branch, `land --onto main`, switch back; never commit on main itself (nothing else pushes it). Docs too. The hub deploys every main commit to https://bughouse.hub.vadzim.info/.
- The UI is in Belarusian and phone-first. State persists in /data/state.json (DATA_DIR) on the named volume `bughouse-data`: never delete the volume on redeploy (no `down -v`); identity is a cookie.
- Every agent brief says: «Run only the tests of your own change (written or edited for it, by name); never run, read or edit other tests, whole unrelated test files or ./fast: that is the test loop's job, and land runs ./fast itself.» and «A slow test you write goes in test/slow/ and runs only in the testloop.»
- Every agent brief also says: «A decision reached in discussion becomes a plain rule in ARCHITECTURE.md (create it if missing), in the same commit as its code; the rule names nobody, who decided goes in the commit message only. The code it governs gets a one-line comment pointing to the section (e.g. «see ARCHITECTURE «Lobby»»), never to an id. Before deleting code whose comment names a section, read that section; if the rule still stands, change the rule first, in the same commit.»
