// The Python lexer: one token per string form, comments dropped, brackets and
// continuations joining lines, and an input it cannot lex flagged, not thrown.

import { test } from "node:test";
import assert from "node:assert/strict";

import { lexPython } from "../src/lex/python.mjs";
import { cursor } from "../src/lex/tokens.mjs";

const strings = (source) => lexPython(source).tokens.filter((token) => token.kind === "string");
const kinds = (source) => lexPython(source).tokens.map((token) => token.kind);

test("every string form is one string token with its decoded value", () => {
  const forms = [
    ["'a'", "a"],
    ['"a"', "a"],
    ["'''a\nb'''", "a\nb"],
    ['"""a\nb"""', "a\nb"],
    ["r'a\\n'", "a\\n"],
    ["b'a'", "a"],
    ["u'a'", "a"],
    ["rb'a'", "a"],
    ["bR'a'", "a"],
    ["Rb'a'", "a"],
  ];
  for (const [source, value] of forms) {
    const found = strings(source);
    assert.equal(found.length, 1, `${source}: ${found.length} string tokens`);
    assert.equal(found[0].value, value, source);
    assert.equal(found[0].plain, true, `${source} was not plain`);
    assert.equal(found[0].text, source, `${source} lost its raw text`);
  }
});

test("an escape does not end a string, and a raw string keeps its backslashes", () => {
  assert.equal(strings(String.raw`"a\"b"`)[0].value, 'a"b');
  assert.equal(strings(String.raw`'a\'b'`)[0].value, "a'b");
  assert.equal(strings(String.raw`"a\\"`)[0].value, "a\\");
  assert.equal(strings(String.raw`"\x41\u0042\103\n"`)[0].value, "ABC\n");
  // A raw string's backslash still shields the quote, but is kept in the value.
  assert.equal(strings(String.raw`r"a\"b"`)[0].value, 'a\\"b');
  assert.equal(strings(String.raw`r"\\"`)[0].value, "\\\\");
});

test("a triple-quoted string holds a lone quote and ends at its own close", () => {
  const found = strings("x = '''a ' b '' c'''\ny = 'z'\n");
  assert.deepEqual(found.map((token) => token.value), ["a ' b '' c", "z"]);
});

test("an f-string is one non-plain token that keeps its raw text", () => {
  for (const source of ['f"a{b}"', "F'a{b}'", 'rf"a{b}"', "fr'a{b}'", 'f"""a{b}"""']) {
    const found = strings(source);
    assert.equal(found.length, 1, source);
    assert.equal(found[0].plain, false, `${source} was plain`);
    assert.equal(found[0].text, source);
    assert.equal(found[0].value, null);
  }
});

test("a quote inside an f-string's braces does not end the string", () => {
  // Pre-3.12 spelling, then the PEP 701 same-quote spelling.
  assert.equal(strings(`f"{d['k']}" + y`).length, 1);
  const nested = strings(`f"{d["k"]}" + y`);
  assert.equal(nested.length, 1, "a same-quote nesting split the f-string");
  assert.equal(nested[0].text, `f"{d["k"]}"`);
  assert.equal(strings('f"{{literal}} {x}"')[0].text, 'f"{{literal}} {x}"');
});

test("a string beside a name keeps both: only a real prefix joins the quote", () => {
  const lexed = lexPython("print'x'\n").tokens;
  assert.deepEqual(lexed.slice(0, 2).map((token) => [token.kind, token.text]), [["name", "print"], ["string", "'x'"]]);
});

test("comments produce no token and a # inside a string is not a comment", () => {
  const text = lexPython("a = 1  # import os\n# from x import y\nb = '# not a comment'\n").tokens
    .map((token) => token.text);
  assert.ok(!text.some((entry) => entry.includes("import")), text.join(" "));
  assert.ok(text.includes("'# not a comment'"));
});

test("a bracketed import is one logical line, and a continuation joins two", () => {
  const joined = lexPython("from x import (\n    a,\n    b,\n)\nimport y\n").tokens;
  assert.equal(joined.filter((token) => token.kind === "newline").length, 2);
  const continued = lexPython("x = 1 + \\\n    2\ny = 3\n").tokens;
  assert.equal(continued.filter((token) => token.kind === "newline").length, 2);
});

test("a semicolon is a punct token, and a newline ends the statement", () => {
  const tokens = lexPython("from a import b; from a import c\n").tokens;
  assert.equal(tokens.filter((token) => token.kind === "punct" && token.text === ";").length, 1);
  assert.equal(tokens.filter((token) => token.kind === "newline").length, 1);
});

test("indent and dedent tokens bracket a block", () => {
  assert.deepEqual(kinds("if a:\n    b\nc\n"), [
    "name", "name", "punct", "newline",
    "indent", "name", "newline",
    "dedent", "name", "newline",
  ]);
  // A block still open at the end of the text is closed.
  assert.deepEqual(kinds("if a:\n    b").slice(-2), ["newline", "dedent"]);
  // Blank and comment-only lines open no block.
  assert.ok(!kinds("a\n\n    # note\nb\n").includes("indent"));
});

test("operators lex whole, so == is never an assignment", () => {
  const texts = lexPython("a == b\nc != d\ne := 1\nf **= 2\ng = 3\n").tokens.map((token) => token.text);
  for (const operator of ["==", "!=", ":=", "**="]) assert.ok(texts.includes(operator), operator);
  assert.equal(texts.filter((entry) => entry === "=").length, 1);
});

test("a line number follows the token across a multi-line string", () => {
  const tokens = lexPython("a = '''x\ny\n'''\nb\n").tokens;
  assert.equal(tokens.find((token) => token.text === "b").line, 4);
  assert.equal(tokens.find((token) => token.kind === "string").line, 1);
});

test("an unterminated string returns what it has, flagged incomplete, and does not throw", () => {
  for (const source of ["x = 'abc\ny = 1\n", 'x = """abc\ny = 1\n', "x = f'{a\n", "x = (1,\n", "x = $\n"]) {
    const lexed = lexPython(source);
    assert.equal(lexed.incomplete, true, `${JSON.stringify(source)} was not incomplete`);
    assert.ok(lexed.tokens.length > 0);
  }
  // Lexing continues past the bad line, so a later import is still read.
  const after = lexPython("x = 'abc\nimport os\n").tokens;
  assert.ok(after.some((token) => token.text === "import"));
  assert.equal(strings("x = 'abc\n")[0].plain, false, "an unterminated string was plain");
  assert.equal(lexPython("x = 1\n").incomplete, false);
});

test("a non-string input is lexed as text and never throws", () => {
  assert.deepEqual(lexPython("").tokens, []);
  assert.doesNotThrow(() => lexPython(null));
  assert.doesNotThrow(() => lexPython("\u0000\u0001 \\"));
});

test("the cursor peeks, advances and skips newlines", () => {
  const read = cursor(lexPython("a\n\nb\n").tokens, 0);
  assert.equal(read.peek().text, "a");
  assert.equal(read.peek(1).kind, "newline");
  assert.equal(read.next().text, "a");
  read.skipNewlines();
  assert.equal(read.peek().text, "b");
  assert.equal(read.peek(50), null);
  read.next();
  read.skipNewlines();
  assert.equal(read.done(), true);
  assert.equal(read.next(), null);
});
