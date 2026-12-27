# Testing

- `./fast`: the fast tier that `land` runs: shellcheck and every `test/*.test.js` (well under a second).
- Slow tests go in `test/slow/` and run only in the test loop (`node --test test/slow/`); `./fast` skips them.
- When the first test lands in test/slow/: send xata a testloop config (~/work/tools/testloop/README.md) so those tests run (code-style-keeper).
