# Changes — 0.2.6

## Kept temp folders

- A failed run's leftover temp folder is now kept for less time and in smaller numbers: only the newest one per suite, and only for two days, where it used to be the newest three for three days. A few failing runs in a row no longer fill the disk with gigabytes of evidence.
- Two new environment variables set how much is kept. `TEST_KEEP_PER_LABEL` is how many folders to keep per suite (`0` keeps none), and `TEST_KEEP_DAYS` is how many days to keep them. A value that is not a number of 0 or more is named in the output and the default is used. A folder written to within the last day is still never removed.
