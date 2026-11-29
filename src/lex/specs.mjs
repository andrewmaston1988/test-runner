// The per-language spec `facts()` reads: names as data, so a new language adds
// a spec and a lexer and leaves the analysis alone.
//
// `walkers` and loader `name`s are dotted callee suffixes: `os.walk` matches
// `os.walk(` however it is reached, an alias resolved. A leading dot (`.glob`)
// is a method on any receiver. A loader's `arg` is the index of its module-name
// argument, or null when it loads from a path and so can never be literal.

export const PYTHON_SPEC = {
  // Keywords the import statements are read from.
  importKeywords: { from: "from", import: "import", as: "as" },
  // A name after one of these is a definition, not a call.
  definitions: ["def", "class"],
  // Keywords that bind a name besides `=`: a loop target ends at `in`.
  bindings: { loop: "for", loopEnd: "in", lambda: "lambda", scoped: ["global", "nonlocal"] },
  // How a non-plain string holds code: Python's f-string braces.
  interpolation: "braces",
  // A literal that is not shaped like a module name is not followed: it counts
  // as computed, so a path handed to `import_module` widens rather than drops.
  moduleName: /^[\w.]+$/,
  // Bare `walk` is not here, and neither is a `.walk` method: both match
  // `ast.walk`, a tree walk that reads no directory.
  walkers: [
    "os.walk", "os.fwalk", "os.listdir", "os.scandir", "glob.glob", "glob.iglob",
    ".glob", ".rglob", ".iglob", ".iterdir",
  ],
  loaders: [
    { name: "import_module", arg: 0 },
    { name: "__import__", arg: 0 },
    { name: "importlib.util.find_spec", arg: 0 },
    { name: "spec_from_file_location", arg: null },
    { name: "runpy.run_path", arg: null },
    { name: "pkgutil.walk_packages", arg: null },
  ],
};
