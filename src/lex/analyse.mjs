// Language-neutral analysis over a token stream plus a per-language spec
// (specs.mjs): import edges, literal loads, computed loads and directory
// walkers. A string or a comment is never code, so nothing here matches inside
// one; a call is read from `name` and `.` tokens only.

import { KINDS, cursor } from "./tokens.mjs";

const isPunct = (token, text) => Boolean(token) && token.kind === KINDS.punct && token.text === text;
const isName = (token, text) => Boolean(token) && token.kind === KINDS.name && (text === undefined || token.text === text);
const isDots = (token) => Boolean(token) && token.kind === KINDS.punct && /^\.+$/.test(token.text);
const BREAKS = new Set([KINDS.newline, KINDS.indent, KINDS.dedent]);
const AUGMENTED = /^(?:[-+*/%&|^@]|\*\*|\/\/|>>|<<)=$/;

/** Whether the token at `i` begins a statement: first in the file, after a line
 *  break or indent change, or after `;`. `afterColon` also takes `if x: import y`. */
function atStatementStart(tokens, i, afterColon) {
  if (i === 0) return true;
  const previous = tokens[i - 1];
  if (BREAKS.has(previous.kind)) return true;
  return isPunct(previous, ";") || (afterColon && isPunct(previous, ":"));
}

// --- Calls -------------------------------------------------------------------

/** The dotted callee ending at the name token `i`: `os.walk` is ["os", "walk"].
 *  `receiverUnknown` is true when a `.` precedes the chain, so its receiver is
 *  an expression (`Path(".").glob`, `x[0].glob`) rather than a name. */
function chainAt(tokens, i) {
  const parts = [tokens[i].text];
  let start = i;
  while (isPunct(tokens[start - 1], ".") && isName(tokens[start - 2])) {
    parts.unshift(tokens[start - 2].text);
    start -= 2;
  }
  return { start, parts, receiverUnknown: isPunct(tokens[start - 1], ".") };
}

/** The callee with its first segment's import alias applied: `il.import_module`
 *  is `importlib.import_module` after `import importlib as il`. A receiver that
 *  is an expression has no first name to resolve. */
function resolveParts(parts, receiverUnknown, aliases) {
  if (receiverUnknown || !aliases.has(parts[0])) return parts;
  return [...aliases.get(parts[0]).split("."), ...parts.slice(1)];
}

/** Whether `name` matches a callee: a dotted suffix of its resolved form, or,
 *  with a leading dot, a method call on any receiver. */
function matches(name, parts, resolved, receiverUnknown) {
  if (name.startsWith(".")) {
    return (parts.length > 1 || receiverUnknown) && parts[parts.length - 1] === name.slice(1);
  }
  const want = name.split(".");
  const offset = resolved.length - want.length;
  return offset >= 0 && want.every((segment, k) => resolved[offset + k] === segment);
}

const firstMatch = (names, parts, resolved, receiverUnknown) =>
  names.find((name) => matches(name, parts, resolved, receiverUnknown)) ?? null;

/** Every call whose dotted callee ends with one of `names`, as
 *  `{ index, name, line }`, `index` being the callee's last name token. A name
 *  right after a definition keyword (`def glob(`) is no call. */
export function callsTo(tokens, names, { aliases, definitions }) {
  const out = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].kind !== KINDS.name || !isPunct(tokens[i + 1], "(")) continue;
    const { start, parts, receiverUnknown } = chainAt(tokens, i);
    const before = tokens[start - 1];
    if (before && before.kind === KINDS.name && definitions.includes(before.text)) continue;
    const resolved = resolveParts(parts, receiverUnknown, aliases);
    const name = firstMatch(names, parts, resolved, receiverUnknown);
    if (name !== null) out.push({ index: i, name, line: tokens[i].line });
  }
  return out;
}

/** Every bare reference to a callee in `names`: the same match as `callsTo`, at
 *  a name that is not called (`map(importlib.import_module, xs)`, `load =
 *  os.walk`), so the callee can run where this file never shows it. A name in an
 *  import statement (`scope.imported`, token indices), after a definition
 *  keyword, or written to (`x.walk = f`, `f(walk=1)`) is no reference. */
export function referencesTo(tokens, names, { aliases, definitions, imported }) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== KINDS.name || imported.has(i)) continue;
    const next = tokens[i + 1];
    if (isPunct(next, "(") || isPunct(next, ".") || isPunct(next, "=")) continue;
    const { start, parts, receiverUnknown } = chainAt(tokens, i);
    const before = tokens[start - 1];
    if (before && before.kind === KINDS.name && definitions.includes(before.text)) continue;
    const resolved = resolveParts(parts, receiverUnknown, aliases);
    const name = firstMatch(names, parts, resolved, receiverUnknown);
    if (name !== null) out.push({ index: i, name, line: tokens[i].line });
  }
  return out;
}

/** The tokens of argument `n` of the call whose `(` sits at `open`. */
function argAt(tokens, open, n) {
  const out = [];
  let depth = 0;
  let arg = 0;
  for (let i = open + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === KINDS.punct) {
      if (token.text === "(" || token.text === "[" || token.text === "{") depth++;
      else if (token.text === ")" || token.text === "]" || token.text === "}") {
        if (depth === 0) break;
        depth--;
      } else if (token.text === "," && depth === 0) {
        arg++;
        if (arg > n) break;
        continue;
      }
    }
    if (arg === n) out.push(token);
  }
  return out;
}

/** The string a call's argument `arg` spells, when it is exactly one plain
 *  string closed by `,` or `)`; null for `"a." + n`, a name, a call or an
 *  f-string. `i` is the callee's last name token. */
export function literalCall(tokens, i, arg) {
  if (!isPunct(tokens[i + 1], "(")) return null;
  const slice = argAt(tokens, i + 1, arg);
  return slice.length === 1 && slice[0].kind === KINDS.string && slice[0].plain ? slice[0].value : null;
}

// --- Constants ---------------------------------------------------------------

/** Where the value of the plain `=` assignment statement at name token `i`
 *  begins, or null when the statement is not one. */
function assignedAt(tokens, i) {
  const next = tokens[i + 1];
  if (isPunct(next, "=")) return i + 2;
  if (!isPunct(next, ":")) return null;
  for (let j = i + 2; j < tokens.length && tokens[j].kind !== KINDS.newline; j++) {
    if (isPunct(tokens[j], "=")) return j + 1;
  }
  return null;
}

/** Counts every place `tokens` binds a name, anywhere in the file: assignment
 *  and unpacking targets, augmented and walrus targets, `for` and `as` names,
 *  imports, `global`, parameters, and def and class names. A name inside a
 *  target that only reads it (`x[N] = 1`) counts too: over-counting only costs
 *  a constant, never a test. */
function bindingCounts(tokens, spec) {
  const counts = new Map();
  const bind = (token) => counts.set(token.text, (counts.get(token.text) ?? 0) + 1);
  const bindRange = (from, to) => {
    for (let j = from; j < to; j++) if (tokens[j].kind === KINDS.name) bind(tokens[j]);
  };
  const lineEnd = (from) => {
    let j = from;
    while (j < tokens.length && !BREAKS.has(tokens[j].kind) && !isPunct(tokens[j], ";")) j++;
    return j;
  };
  // Names that open a parameter list item: right after the opener, `,`, `*`, `**`.
  const bindParams = (from, closes) => {
    let depth = 0;
    for (let j = from; j < tokens.length && !BREAKS.has(tokens[j].kind); j++) {
      const token = tokens[j];
      if (token.kind === KINDS.punct && "([{".includes(token.text)) depth++;
      else if (token.kind === KINDS.punct && ")]}".includes(token.text)) depth--;
      if (depth < 0 || (depth === 0 && isPunct(token, closes))) return;
      const before = tokens[j - 1];
      if (depth === 0 && token.kind === KINDS.name && (j === from || isPunct(before, ",") || isPunct(before, "*") || isPunct(before, "**"))) bind(token);
    }
  };
  const { as, from, import: importWord } = spec.importKeywords;
  const { loop, loopEnd, lambda, scoped } = spec.bindings;
  let depth = 0;
  let segment = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (BREAKS.has(token.kind) || (depth === 0 && isPunct(token, ";"))) {
      segment = i + 1;
      continue;
    }
    if (token.kind === KINDS.punct) {
      if ("([{".includes(token.text)) depth++;
      else if (")]}".includes(token.text)) depth--;
      else if (depth === 0 && (token.text === "=" || AUGMENTED.test(token.text))) {
        bindRange(segment, i);
        if (token.text === "=") segment = i + 1;
      } else if (token.text === ":=") bindRange(i - 1, i);
      continue;
    }
    if (token.kind !== KINDS.name) continue;
    const before = tokens[i - 1];
    if (before && before.kind === KINDS.name && spec.definitions.includes(before.text)) bind(token);
    if (spec.definitions.includes(token.text) && isPunct(tokens[i + 2], "(")) bindParams(i + 3, ")");
    if (token.text === lambda) bindParams(i + 1, ":");
    if (token.text === as) bindRange(i + 1, isName(tokens[i + 1]) ? i + 2 : lineEnd(i + 1));
    if (token.text === loop) {
      let j = i + 1;
      while (j < tokens.length && !BREAKS.has(tokens[j].kind) && !isName(tokens[j], loopEnd)) j++;
      bindRange(i + 1, j);
    }
    if (!atStatementStart(tokens, i, false)) continue;
    if (token.text === importWord || token.text === from || scoped.includes(token.text)) bindRange(i + 1, lineEnd(i));
  }
  return counts;
}

/** Top-level `NAME = "<plain string>"` with nothing after the string on its
 *  line, as a name-to-value map. A name bound anywhere else, in any way, is not
 *  a constant (see `bindingCounts`). One hop: no chains. */
export function constants(tokens, spec) {
  const values = new Map();
  let level = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === KINDS.indent) level++;
    else if (token.kind === KINDS.dedent) level--;
    if (token.kind !== KINDS.name || !atStatementStart(tokens, i, false)) continue;
    const at = assignedAt(tokens, i);
    if (at === null || level !== 0) continue;
    const value = tokens[at];
    const after = tokens[at + 1];
    const ends = !after || after.kind === KINDS.newline || isPunct(after, ";");
    if (value && value.kind === KINDS.string && value.plain && ends) values.set(token.text, value.value);
  }
  const counts = bindingCounts(tokens, spec);
  return new Map([...values].filter(([name]) => counts.get(name) === 1));
}

// --- Imports -----------------------------------------------------------------

/** `a.b.c` read from the cursor: a name, then `.name` pairs. */
function readDotted(read) {
  let text = read.next().text;
  while (isPunct(read.peek(), ".") && isName(read.peek(1))) {
    read.next();
    text += `.${read.next().text}`;
  }
  return text;
}

/** The `name [as alias]` items of an import list, parenthesised or running to
 *  the end of the statement. A star and a comma are skipped. */
function readItems(read, keywords, dotted) {
  const parenthesised = isPunct(read.peek(), "(");
  if (parenthesised) read.next();
  const items = [];
  for (let token = read.peek(); token; token = read.peek()) {
    const ends = parenthesised ? isPunct(token, ")") : token.kind === KINDS.newline || isPunct(token, ";");
    if (ends) {
      if (parenthesised) read.next();
      break;
    }
    if (token.kind !== KINDS.name) {
      read.next();
      continue;
    }
    const name = dotted ? readDotted(read) : read.next().text;
    let alias = null;
    if (isName(read.peek(), keywords.as) && isName(read.peek(1))) {
      read.next();
      alias = read.next().text;
    }
    items.push({ name, alias });
  }
  return items;
}

/** `from <dots><module> import <items>` at name token `i`, or null when the
 *  tokens after `from` are not an import. */
function readFrom(tokens, i, keywords) {
  const read = cursor(tokens, i + 1);
  let module = "";
  while (isDots(read.peek())) module += read.next().text;
  if (isName(read.peek()) && read.peek().text !== keywords.import) module += readDotted(read);
  if (!isName(read.peek(), keywords.import)) return null;
  read.next();
  return { module, items: readItems(read, keywords, false), end: read.index };
}

/** Every import statement, the import aliases that rename a callee
 *  (`from importlib import import_module as load` binds `load`), and the indices
 *  of the tokens the statements cover. */
function readImports(tokens, keywords) {
  const imports = [];
  const aliases = new Map();
  const imported = new Set();
  const cover = (from, to) => {
    for (let j = from; j < to; j++) imported.add(j);
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind !== KINDS.name || !atStatementStart(tokens, i, true)) continue;
    if (token.text === keywords.from) {
      const read = readFrom(tokens, i, keywords);
      if (read === null) continue;
      imports.push({ kind: "from", module: read.module, names: read.items.map((item) => item.name) });
      // A relative import names a local module, never a stdlib callee.
      if (!read.module.startsWith(".")) {
        for (const { name, alias } of read.items) {
          aliases.set(alias ?? name, read.module === "" ? name : `${read.module}.${name}`);
        }
      }
      cover(i, read.end);
      i = read.end - 1;
    } else if (token.text === keywords.import) {
      const read = cursor(tokens, i + 1);
      const items = readItems(read, keywords, true);
      imports.push({ kind: "import", names: items.map((item) => item.name) });
      for (const { name, alias } of items) {
        if (alias !== null) aliases.set(alias, name);
      }
      cover(i, read.index);
      i = read.index - 1;
    }
  }
  return { imports, aliases, imported };
}

// --- Strings that hold code --------------------------------------------------

/** The expressions between a Python f-string's braces; `{{` is a literal. */
function braceExpressions(raw) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < raw.length; i++) {
    if (depth === 0 && raw[i] === "{" && raw[i + 1] === "{") { i++; continue; }
    if (raw[i] === "{") {
      if (depth === 0) from = i + 1;
      depth++;
    } else if (raw[i] === "}" && depth > 0) {
      depth--;
      if (depth === 0) out.push(raw.slice(from, i));
    }
  }
  if (depth > 0) out.push(raw.slice(from));
  return out;
}

const INTERPOLATIONS = { braces: braceExpressions };

/** Every call written in `expression` as a dotted callee, with no argument
 *  analysis: code inside a string is read as text, so it can only over-select. */
function callsIn(expression) {
  const out = [];
  const call = /(\.\s*)?([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*\(/g;
  let match;
  while ((match = call.exec(expression)) !== null) {
    out.push({ parts: match[2].split(/\s*\.\s*/), receiverUnknown: Boolean(match[1]) });
  }
  return out;
}

// --- Facts -------------------------------------------------------------------

/** The module a loader call names, or null when it names no fixed one: a
 *  loader without a module argument, a computed argument, or a literal that is
 *  not shaped like a module name. A single name resolves through `consts`. */
function literalModule(tokens, index, loader, consts, spec) {
  if (loader.arg === null) return null;
  let value = literalCall(tokens, index, loader.arg);
  if (value === null) {
    const slice = argAt(tokens, index + 1, loader.arg);
    if (slice.length === 1 && isName(slice[0]) && consts.has(slice[0].text)) value = consts.get(slice[0].text);
  }
  return value !== null && spec.moduleName.test(value) ? value : null;
}

/** `{ imports, literalLoads, computedLoads, walkers }` for a token stream.
 *  A literal load names a module the graph can follow; a computed load can
 *  import anything; a walker reads a directory. */
export function facts(tokens, spec) {
  const { imports, aliases, imported } = readImports(tokens, spec.importKeywords);
  const consts = constants(tokens, spec);
  const scope = { aliases, definitions: spec.definitions, imported };
  const loaders = new Map(spec.loaders.map((loader) => [loader.name, loader]));
  const literalLoads = [];
  const computedLoads = [];
  const walkers = [];

  for (const call of callsTo(tokens, [...loaders.keys()], scope)) {
    const module = literalModule(tokens, call.index, loaders.get(call.name), consts, spec);
    if (module === null) computedLoads.push({ line: call.line, name: call.name });
    else literalLoads.push({ line: call.line, module });
  }
  for (const call of callsTo(tokens, spec.walkers, scope)) walkers.push({ line: call.line, name: call.name });

  // A loader or walker passed or stored without a call can run anywhere, so it
  // is a computed load or a walker whatever its arguments would have been.
  for (const ref of referencesTo(tokens, [...loaders.keys()], scope)) computedLoads.push({ line: ref.line, name: ref.name });
  for (const ref of referencesTo(tokens, spec.walkers, scope)) walkers.push({ line: ref.line, name: ref.name });

  // A string that interpolates code is read as text: a loader there is a
  // computed load and a walker there is a walker, so it over-selects.
  const expressions = INTERPOLATIONS[spec.interpolation];
  const loaderNames = [...loaders.keys()];
  for (const token of tokens) {
    if (token.kind !== KINDS.string || token.plain) continue;
    for (const expression of expressions(token.text)) {
      for (const { parts, receiverUnknown } of callsIn(expression)) {
        const resolved = resolveParts(parts, receiverUnknown, aliases);
        const loader = firstMatch(loaderNames, parts, resolved, receiverUnknown);
        if (loader !== null) computedLoads.push({ line: token.line, name: loader });
        const walker = firstMatch(spec.walkers, parts, resolved, receiverUnknown);
        if (walker !== null) walkers.push({ line: token.line, name: walker });
      }
    }
  }
  return { imports, literalLoads, computedLoads, walkers };
}
