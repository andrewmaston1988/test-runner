# Changes — 0.2.2

## Python tests are selected by what they really load

- Python source is now read properly instead of pattern-matched, so an import written inside a string or a comment no longer counts, and one spread over several lines is no longer missed.
- A test that loads a module by a fixed name, written out directly or held in a top-level constant that is never changed, is followed like an ordinary import. Before, any such test made its whole suite run on every change.
- A test that lists or walks directories now runs alongside the change instead of forcing its whole suite to run. Only a test that builds a module name at runtime, or loads code from a path, still makes its suite run whole.
- When a file cannot be read to the end, or a loader is passed around rather than called, the suite runs whole: an unsure case selects more tests, never fewer.

## Other languages

- JavaScript, PowerShell and Rust selection is unchanged.
