# Changes — 0.2.3

## Live terminal output

- On an interactive terminal, each test file now starts with a live spinner and streams individual tests as they finish, then rewrites the file header in place with its final status and millisecond duration. Long test names and slow-test paths are trimmed to stay on one line on screen while keeping full names in the log.
- Plain tests whose event stream omits an explicit type are now counted and displayed properly instead of showing as zero tests.

## Cleaner default output and logs

- In default mode, runner housekeeping notes are diverted to a fresh run log each invocation, leaving standard output to suite headers, live test rows, compact totals (printed ahead of the slowest tests), and an aligned per-suite summary table.
- Failed rows now colour only the mark and duration red so the test name stays easy to read, slow timings stand out in yellow, and failure details are included in the per-suite log with formatting stripped.
