# Changes — 0.2.5

## Terminal output

- On a terminal, a file's running line could get left behind as soon as another file started running at the same time. When that happened, the file's final pass/fail result printed as a new line wherever the output currently was, instead of overwriting its own running line in place — appearing stuck mid-way through another file's test list. Every running file's line is now overwritten correctly, however many files are running together.
