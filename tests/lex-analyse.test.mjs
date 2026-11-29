// The shared analysis over Python tokens: imports, literal and computed loads,
// walkers. Code in a string or a comment is nothing.

import { test } from "node:test";
import assert from "node:assert/strict";

import { callsTo, constants, facts, literalCall } from "../src/lex/analyse.mjs";
import { lexPython } from "../src/lex/python.mjs";
import { PYTHON_SPEC } from "../src/lex/specs.mjs";

const factsOf = (source) => facts(lexPython(source).tokens, PYTHON_SPEC);
const literal = (source) => factsOf(source).literalLoads.map((load) => load.module);
const computed = (source) => factsOf(source).computedLoads.length;
const walkers = (source) => factsOf(source).walkers.map((walker) => walker.name);

test("a literal module argument is a literal load", () => {
  assert.deepEqual(literal('import_module("a.b")\n'), ["a.b"]);
  assert.deepEqual(literal("import_module('a', package)\n"), ["a"]);
  assert.deepEqual(literal('__import__("a")\n'), ["a"]);
  assert.deepEqual(literal('importlib.util.find_spec("a")\n'), ["a"]);
  assert.deepEqual(literal('importlib.import_module("a.b", package="p")\n'), ["a.b"]);
  for (const source of ['import_module("a.b")\n', '__import__("a")\n', 'importlib.util.find_spec("a")\n']) {
    assert.equal(computed(source), 0, source);
  }
});

test("a module argument that is not one plain string is a computed load", () => {
  for (const source of [
    'import_module("a." + n)\n',
    '__import__("a" + n)\n',
    "import_module(name)\n",
    'import_module(f"a.{n}")\n',
    'import_module("a" "b")\n',
    "import_module(*args)\n",
    "import_module(get())\n",
    'import_module("a/b")\n',
    'import_module("a\n',
  ]) {
    assert.equal(computed(source), 1, `${JSON.stringify(source)} was not computed`);
    assert.deepEqual(literal(source), [], `${JSON.stringify(source)} was also literal`);
  }
});

test("a loader with no module argument is computed whatever it is given", () => {
  for (const source of [
    'importlib.util.spec_from_file_location("x", SCRIPT)\n',
    'spec_from_file_location("x", "a/b.py")\n',
    'runpy.run_path("a/b.py")\n',
    "runpy.run_path(var)\n",
    "pkgutil.walk_packages(p)\n",
  ]) {
    assert.equal(computed(source), 1, `${JSON.stringify(source)} was not computed`);
    assert.deepEqual(literal(source), []);
  }
});

test("a top-level string constant resolves one hop; reassigned or local ones are computed", () => {
  const top = 'PROOF_MOD = "scripts.x"\n\n\ndef test():\n    import_module(PROOF_MOD)\n';
  assert.deepEqual(literal(top), ["scripts.x"]);
  assert.equal(computed(top), 0);

  assert.equal(computed('PROOF_MOD = "a"\nPROOF_MOD = "b"\nimport_module(PROOF_MOD)\n'), 1, "reassigned");
  assert.equal(computed('PROOF_MOD = "a"\nPROOF_MOD += "b"\nimport_module(PROOF_MOD)\n'), 1, "augmented");
  assert.equal(computed('def f():\n    PROOF_MOD = "a"\n    import_module(PROOF_MOD)\n'), 1, "function-local");
  assert.equal(computed('if x:\n    PROOF_MOD = "a"\nimport_module(PROOF_MOD)\n'), 1, "not top level");
  assert.equal(computed('PROOF_MOD = "a" + n\nimport_module(PROOF_MOD)\n'), 1, "not a bare string");
  assert.equal(computed('PROOF_MOD = f"a{n}"\nimport_module(PROOF_MOD)\n'), 1, "an f-string");
  assert.equal(computed('A = "a"\nB = A\nimport_module(B)\n'), 1, "a chain of constants");
  assert.equal(computed("import_module(PROOF_MOD)\n"), 1, "never assigned");
  assert.deepEqual(literal('PROOF_MOD: str = "a.b"\nimport_module(PROOF_MOD)\n'), ["a.b"], "annotated");
  assert.equal(constants(lexPython('A = "a"; B = "b"\nC == "c"\n').tokens, PYTHON_SPEC).size, 2);
});

test("any other binding of the name, anywhere, makes the constant computed", () => {
  const rebound = (rebind) => `PROOF_MOD = "a"\n${rebind}\nimport_module(PROOF_MOD)\n`;
  assert.equal(computed(rebound('for PROOF_MOD in ["b"]:\n    pass')), 1, "for target");
  assert.equal(computed(rebound('with open(p) as PROOF_MOD:\n    pass')), 1, "with ... as");
  assert.equal(computed(rebound('PROOF_MOD, other = "b", "c"')), 1, "tuple unpack");
  assert.equal(computed(rebound('[PROOF_MOD, other] = "b", "c"')), 1, "list unpack");
  assert.equal(computed(rebound('PROOF_MOD += "b"')), 1, "augmented");
  assert.equal(computed(rebound("if (PROOF_MOD := get()):\n    pass")), 1, "walrus");
  assert.equal(computed(rebound('def f():\n    global PROOF_MOD\n    PROOF_MOD = "b"')), 1, "global rebind");
  assert.equal(computed(rebound("def f(PROOF_MOD):\n    pass")), 1, "parameter");
  assert.equal(computed(rebound("g = lambda PROOF_MOD: 1")), 1, "lambda parameter");
  assert.equal(computed(rebound("import other as PROOF_MOD")), 1, "import as");
  assert.equal(computed(rebound("def PROOF_MOD():\n    pass")), 1, "def name");
  assert.equal(computed(rebound("class PROOF_MOD:\n    pass")), 1, "class name");
  assert.equal(computed(rebound('other = PROOF_MOD = "b"')), 1, "chained assignment");
  assert.deepEqual(literal(rebound("f(PROOF_MOD)\nprint(PROOF_MOD.upper())")), ["a"], "only reads");
});

test("an import alias renames the callee before it is matched", () => {
  assert.equal(computed("from importlib import import_module as load\nload(n)\n"), 1);
  assert.deepEqual(literal('from importlib import import_module as load\nload("a")\n'), ["a"]);
  assert.deepEqual(literal('import importlib as il\nil.import_module("a")\n'), ["a"]);
  assert.equal(computed("import importlib as il\nil.import_module(n)\n"), 1);
  assert.deepEqual(walkers("import os as o\no.walk(p)\n"), ["os.walk"]);
  assert.deepEqual(walkers("from os import walk\nwalk(p)\n"), ["os.walk"]);
  assert.deepEqual(walkers("from glob import glob as g\ng('*')\n"), ["glob.glob"]);
  assert.equal(computed("from importlib.util import spec_from_file_location\nspec_from_file_location(a, b)\n"), 1);
  // An unaliased bare name is not a walker, and a relative import's alias is a local module.
  assert.deepEqual(walkers("walk(p)\n"), []);
  assert.deepEqual(walkers("from .tools import walk\nwalk(p)\n"), []);
});

test("code in an f-string's braces is read as text and over-selects", () => {
  assert.equal(computed('x = f"{import_module(n)}"\n'), 1);
  assert.deepEqual(walkers("x = f\"{p.rglob('*')}\"\n"), [".rglob"]);
  assert.deepEqual(walkers('x = f"{os.listdir(d)}"\n'), ["os.listdir"]);
  assert.equal(computed('x = f"import_module(n) {a}"\n'), 0, "text outside the braces was read");
  assert.equal(computed('x = f"{{import_module(n)}}"\n'), 0, "an escaped brace was read as code");
});

test("code inside a plain string or a comment is nothing", () => {
  for (const source of [
    'cmd = ["python", "-c", "runpy.run_path(x)"]\n',
    'cmd = "import_module(name) and os.walk(p)"\n',
    "# import_module(name)\n# os.walk(p)\nx = 1\n",
    'x = 1  # p.iterdir()\n',
    '"""\nimport_module(name)\nos.listdir(d)\n"""\n',
    "def import_module(name):\n    return name\n",
    "class glob:\n    def rglob(self):\n        pass\n",
  ]) {
    const found = factsOf(source);
    assert.deepEqual(
      [found.literalLoads, found.computedLoads, found.walkers],
      [[], [], []],
      `${JSON.stringify(source)}: ${JSON.stringify(found)}`,
    );
  }
});

test("a loader named without a call is a computed load", () => {
  for (const source of [
    "import importlib\nmods = map(importlib.import_module, names)\n",
    "import importlib\nload = importlib.import_module\nload(x)\n",
    "fn(__import__)\n",
    "from importlib import import_module\nmods = list(map(import_module, names))\n",
    "import importlib as il\nload = il.import_module\n",
  ]) {
    assert.ok(computed(source) >= 1, `${JSON.stringify(source)} was not computed`);
  }
});

test("a walker named without a call is a walker", () => {
  assert.ok(walkers("import os\nrun(os.walk, root)\n").includes("os.walk"));
  assert.ok(walkers("import os\nscan = os.listdir\n").includes("os.listdir"));
  assert.ok(walkers("lists = map(p.glob, patterns)\n").includes(".glob"));
});

test("an import statement or a definition alone names no loader or walker", () => {
  for (const source of [
    "from importlib import import_module\n",
    "import importlib\n",
    "import importlib.util\nfrom importlib.util import find_spec\n",
    "from importlib import (\n    import_module,\n    invalidate_caches,\n)\n",
    "from os import walk\nimport os\n",
    "def import_module(): ...\n",
    "class walk:\n    pass\n",
    "def f():\n    pass\nself.import_module = f\nobj.rglob = f\n",
    "g(import_module=1)\n",
  ]) {
    const found = factsOf(source);
    assert.deepEqual([found.computedLoads, found.walkers], [[], []], `${JSON.stringify(source)}: ${JSON.stringify(found)}`);
  }
});

test("directory walkers are read; a tree walk is not one", () => {
  for (const [source, name] of [
    ["os.walk(p)\n", "os.walk"],
    ["os.fwalk(p)\n", "os.fwalk"],
    ["os.listdir(p)\n", "os.listdir"],
    ["os.scandir(p)\n", "os.scandir"],
    ["glob.glob('*')\n", "glob.glob"],
    ["glob.iglob('*')\n", "glob.iglob"],
    ["p.glob('*')\n", ".glob"],
    ["p.rglob('*')\n", ".rglob"],
    ["p.iterdir()\n", ".iterdir"],
    ["Path('.').iterdir()\n", ".iterdir"],
    ["self.root.rglob('*.py')\n", ".rglob"],
    ["x[0].glob('*')\n", ".glob"],
  ]) {
    assert.ok(walkers(source).includes(name), `${source.trim()} was not ${name}: ${walkers(source)}`);
  }
  for (const source of ["ast.walk(tree)\n", "walk(tree)\n", "tree.walk()\n", "p.walk()\n", "os.path.join(a, b)\n"]) {
    assert.deepEqual(walkers(source), [], `${source.trim()} was a walker`);
  }
});

test("a walker is not a computed load, nor a load a walker", () => {
  assert.equal(computed("os.walk(p)\np.rglob('*')\n"), 0);
  assert.deepEqual(walkers("import_module(n)\n"), []);
});

test("from-imports and plain imports yield their names", () => {
  assert.deepEqual(factsOf("from a import b; from a import c\n").imports, [
    { kind: "from", module: "a", names: ["b"] },
    { kind: "from", module: "a", names: ["c"] },
  ]);
  assert.deepEqual(factsOf("from shop import (\n    cart,\n    widgets,\n)\n").imports, [
    { kind: "from", module: "shop", names: ["cart", "widgets"] },
  ]);
  assert.deepEqual(factsOf("from m import total as t, other\n").imports, [
    { kind: "from", module: "m", names: ["total", "other"] },
  ]);
  assert.deepEqual(factsOf("from shop import *\n").imports, [{ kind: "from", module: "shop", names: [] }]);
  assert.deepEqual(factsOf("from .. import legacy\nfrom .a.b import c\nfrom ... import d\n").imports, [
    { kind: "from", module: "..", names: ["legacy"] },
    { kind: "from", module: ".a.b", names: ["c"] },
    { kind: "from", module: "...", names: ["d"] },
  ]);
  assert.deepEqual(factsOf("import a.b, c as d\nimport e\n").imports, [
    { kind: "import", names: ["a.b", "c"] },
    { kind: "import", names: ["e"] },
  ]);
});

test("an import is read at any indent and after a colon, but not inside a string or a comment", () => {
  assert.equal(factsOf("def f():\n    import a\n").imports.length, 1);
  assert.equal(factsOf("try:\n    import a\nexcept ImportError:\n    import b\n").imports.length, 2);
  assert.equal(factsOf("if x: import a\n").imports.length, 1);
  assert.equal(factsOf('x = "import a"\n# import b\n').imports.length, 0);
  assert.equal(factsOf("raise X from e\nyield from g\n").imports.length, 0);
});

test("callsTo and literalCall read a call from name and dot tokens only", () => {
  const tokens = lexPython('a.b.c("x", y)\nc("z" + 1)\n').tokens;
  const scope = { aliases: new Map(), definitions: [] };
  const calls = callsTo(tokens, ["b.c", "c"], scope);
  assert.deepEqual(calls.map((call) => [call.name, call.line]), [["b.c", 1], ["c", 2]]);
  assert.equal(literalCall(tokens, calls[0].index, 0), "x");
  assert.equal(literalCall(tokens, calls[0].index, 1), null, "argument 1 is a name");
  assert.equal(literalCall(tokens, calls[1].index, 0), null);
});
