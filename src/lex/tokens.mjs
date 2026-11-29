// A lexer never throws: input it cannot lex returns `incomplete: true` and the
// caller treats the file as a computed load, so it over-selects, never drops.
// `plain` is false for any string that is not a constant (an f-string).

export const KINDS = Object.freeze({
  name: "name",
  string: "string",
  number: "number",
  punct: "punct",
  newline: "newline",
  indent: "indent",
  dedent: "dedent",
});

export function makeToken(kind, text, line, { value = null, plain = false } = {}) {
  return { kind, text, value, plain, line };
}

/** A read cursor over a token list, from index `start`. `peek(n)` looks ahead
 *  without moving and returns null past the end, so a caller never indexes out
 *  of range. */
export function cursor(tokens, start) {
  let at = start;
  return {
    get index() { return at; },
    peek(n = 0) { return at + n < tokens.length ? tokens[at + n] : null; },
    next() { return at < tokens.length ? tokens[at++] : null; },
    skipNewlines() {
      while (at < tokens.length && tokens[at].kind === KINDS.newline) at++;
    },
    done() { return at >= tokens.length; },
  };
}
