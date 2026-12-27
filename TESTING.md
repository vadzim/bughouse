# Testing

- `./fast`: the fast tier that `land` runs: shellcheck and every `test/*.test.js` (well under a second).
- Slow tests go in `test/slow/` and run only in the test loop (`node --test test/slow/`); `./fast` skips them.
