// The Python lexer: source text to tokens (see tokens.mjs for the shape).
//
// It covers the string forms Python has -- `'`, `"`, triple quotes, the
// prefixes r b u f rb br fr rf in any case, backslash escapes -- implicit line
// joins inside brackets, `\` continuations, and indent/dedent so "top level" is
// decidable. `;` is a punct token: the analysis treats it as a statement end.
//
// An f-string is one `string` token with `plain: false` that keeps its raw
// text; its brace expressions are not lexed here.

import { KINDS, makeToken } from "./tokens.mjs";

// `t` is the 3.14 template string; it interpolates like an f-string.
const PREFIXES = new Set(["r", "b", "u", "f", "rb", "br", "fr", "rf", "t", "tr", "rt"]);
const OPERATORS = /^(?:\*\*=?|\/\/=?|>>=?|<<=?|->|:=|==|!=|<=|>=|[-+*/%&|^@]=|\.\.\.)/;
const NUMBER = /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?)/;
const NAME = /[\p{L}_][\p{L}\p{N}_]*/uy;
const ESCAPES = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", "'": "'", '"': '"' };

function newlinesIn(text) {
  let count = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) count++;
  return count;
}

/** A non-raw string body with its escapes applied. An unknown escape keeps its
 *  backslash, as Python does. */
function decode(body) {
  return body.replace(/\\(\n|x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|[0-7]{1,3}|N\{[^}]*\}|[\s\S])/g, (whole, esc) => {
    if (esc === "\n") return "";
    const code = esc[0];
    if ((code === "x" || code === "u" || code === "U") && esc.length > 1) {
      const point = parseInt(esc.slice(1), 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    if (/^[0-7]/.test(esc)) return String.fromCharCode(parseInt(esc, 8));
    if (esc.length > 1) return whole;
    return Object.hasOwn(ESCAPES, esc) ? ESCAPES[esc] : whole;
  });
}

/** Scans the string whose opening quote sits at `quotePos`. Returns where it
 *  ends (just past the closing quote, or at the newline / end of text when it
 *  never closes) and whether it closed. An f-string tracks its braces, and a
 *  quote inside one opens a nested string (PEP 701); a nested quote that never
 *  closes is read as an ordinary character, as in a format spec. */
function scanString(text, quotePos, interpolates) {
  const quote = text[quotePos];
  const triple = text.startsWith(quote.repeat(3), quotePos);
  const open = quotePos + (triple ? 3 : 1);
  let i = open;
  let braces = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") { i += 2; continue; }
    if (interpolates) {
      if (braces === 0 && ch === "{" && text[i + 1] === "{") { i += 2; continue; }
      if (ch === "{") { braces++; i++; continue; }
      if (braces > 0 && ch === "}") { braces--; i++; continue; }
      if (braces > 0 && (ch === "'" || ch === '"')) {
        const nested = scanString(text, i, false);
        i = nested.closed ? nested.end : i + 1;
        continue;
      }
    }
    if (ch === quote && (!triple || text.startsWith(quote.repeat(3), i))) {
      return { open, end: i + (triple ? 3 : 1), closed: true, triple };
    }
    if (ch === "\n" && !triple) return { open, end: i, closed: false, triple };
    i++;
  }
  return { open, end: Math.min(i, text.length), closed: false, triple };
}

/** Lexes Python source. Returns `{ tokens, incomplete }`; never throws. */
export function lexPython(source) {
  const text = String(source).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const tokens = [];
  const indents = [0];
  let p = 0;
  let line = 1;
  let depth = 0;
  let incomplete = false;
  let lineStart = true;
  const push = (kind, tokenText, startLine, extra) => tokens.push(makeToken(kind, tokenText, startLine, extra));
  const last = () => (tokens.length === 0 ? null : tokens[tokens.length - 1]);

  const startString = (from, prefix) => {
    const quotePos = from + prefix.length;
    const interpolates = /[ft]/i.test(prefix);
    const scanned = scanString(text, quotePos, interpolates);
    const raw = text.slice(from, scanned.end);
    const closing = scanned.closed ? (scanned.triple ? 3 : 1) : 0;
    const body = text.slice(scanned.open, scanned.end - closing);
    const plain = scanned.closed && !interpolates;
    if (!scanned.closed) incomplete = true;
    push(KINDS.string, raw, line, { value: plain ? (/r/i.test(prefix) ? body : decode(body)) : null, plain });
    line += newlinesIn(raw);
    p = scanned.end;
  };

  while (p < text.length) {
    if (lineStart && depth === 0) {
      let col = 0;
      let q = p;
      while (q < text.length && (text[q] === " " || text[q] === "\t" || text[q] === "\f")) {
        col = text[q] === "\t" ? (Math.floor(col / 8) + 1) * 8 : text[q] === "\f" ? 0 : col + 1;
        q++;
      }
      if (q >= text.length) { p = q; break; }
      if (text[q] === "\n") { p = q + 1; line++; continue; }
      if (text[q] === "#") {
        while (q < text.length && text[q] !== "\n") q++;
        p = q;
        continue;
      }
      p = q;
      lineStart = false;
      if (col > indents[indents.length - 1]) {
        indents.push(col);
        push(KINDS.indent, "", line);
      } else {
        while (col < indents[indents.length - 1]) {
          indents.pop();
          push(KINDS.dedent, "", line);
        }
        if (col > indents[indents.length - 1]) incomplete = true; // dedent to no open level
      }
    }

    const ch = text[p];
    if (ch === " " || ch === "\t" || ch === "\f") { p++; continue; }
    if (ch === "\n") {
      p++;
      line++;
      if (depth === 0) {
        if (last() && last().kind !== KINDS.newline) push(KINDS.newline, "", line - 1);
        lineStart = true;
      }
      continue;
    }
    if (ch === "\\") {
      if (text[p + 1] === "\n") { p += 2; line++; continue; }
      incomplete = true; // a stray backslash
      p++;
      continue;
    }
    if (ch === "#") {
      while (p < text.length && text[p] !== "\n") p++;
      continue;
    }
    if (ch === '"' || ch === "'") { startString(p, ""); continue; }

    NAME.lastIndex = p;
    const name = NAME.exec(text);
    if (name) {
      const quoteAfter = text[p + name[0].length];
      if ((quoteAfter === '"' || quoteAfter === "'") && PREFIXES.has(name[0].toLowerCase())) {
        startString(p, name[0]);
        continue;
      }
      push(KINDS.name, name[0], line);
      p += name[0].length;
      continue;
    }

    const rest = text.slice(p, p + 64);
    const number = NUMBER.exec(rest);
    if (number && (/\d/.test(ch) || (ch === "." && /\d/.test(text[p + 1] || "")))) {
      push(KINDS.number, number[0], line);
      p += number[0].length;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    const operator = OPERATORS.exec(rest);
    const punct = operator ? operator[0] : ch;
    if (ch === "$" || ch === "?" || ch === "`" || ch === "!" && !operator) incomplete = true;
    push(KINDS.punct, punct, line);
    p += punct.length;
  }

  if (depth > 0) incomplete = true; // an open bracket at the end of the text
  if (last() && last().kind !== KINDS.newline) push(KINDS.newline, "", line);
  while (indents.length > 1) {
    indents.pop();
    push(KINDS.dedent, "", line);
  }
  return { tokens, incomplete };
}
