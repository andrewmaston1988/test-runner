# Changes — 0.2.4

## Run tests by name

- A new `--name <pattern>` flag filters to tests whose name matches the pattern (node's own `--test-name-pattern`), on the normal live terminal or log output. On its own it searches every suite, same as `--all`, rather than being limited to the diff; add `--suite <name>` to narrow it to one suite.

## A log that keeps pace with the run

- The per-run log file now gains each test's row as soon as it passes or fails, instead of only being written once at the very end. A file still in progress no longer shows a premature "passed" header in the log.

## Developer convenience

- `npm test` now runs the package's own suite, the same as `node bin/test-runner.mjs --all`.
