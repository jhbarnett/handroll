// A kind's `pattern` and `patternProperties` regexes run on every record write, against text that phones, agents and
// share sheets supply. A pattern that backtracks catastrophically would let one crafted record burn the Worker's CPU
// until the request is killed. This refuses the shapes that do that, when the kind is defined, before any record meets it.

/** The longest pattern a kind may carry. Real field rules (an email, a slug, a date) are far shorter. */
export const MAX_PATTERN = 256;

/**
 * Why `pattern` is refused, or null if it is fine. It is refused when it is too long, or when a repeated group holds a
 * repeat of its own (`(a+)+`, `(\w*)*`, `(x{2,})+`, `((ab)*c)+`): the nested quantifier is what lets one input be
 * matched exponentially many ways. A group made optional with `?` or a bounded `{0,1}` repeats nothing, so it passes.
 * The pattern is assumed to be a valid regex already; this reads its structure, it does not run it.
 */
export function riskyPattern(pattern: string): string | null {
  if (pattern.length > MAX_PATTERN) return `it is longer than ${MAX_PATTERN} characters`;
  // One frame per open group: does anything inside it repeat?
  const groups: { repeats: boolean }[] = [{ repeats: false }];
  let i = 0;
  /** A quantifier may end in `?` (lazy), which changes nothing here. */
  const lazy = (at: number) => (pattern[at] === '?' ? at + 1 : at);
  /** If a quantifier starts at `at`, does it repeat (more than once), and where does it end? */
  const quantifier = (at: number): { repeats: boolean; end: number } | null => {
    const c = pattern[at];
    if (c === '*' || c === '+') return { repeats: true, end: lazy(at + 1) };
    if (c === '?') return { repeats: false, end: lazy(at + 1) };
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(at));
      if (!m) return null; // a literal brace (outside the u flag); not a quantifier
      const max = m[2] === undefined ? Number(m[1]) : m[3] === '' ? Infinity : Number(m[3]);
      return { repeats: max > 1, end: lazy(at + m[0].length) };
    }
    return null;
  };
  /** After an atom that ends at `at`: note a repeating quantifier on the innermost group and step past it. */
  const afterAtom = (at: number, inner: boolean) => {
    const q = quantifier(at);
    if (!q) return { at, risky: false };
    if (q.repeats) groups[groups.length - 1].repeats = true;
    return { at: q.end, risky: q.repeats && inner };
  };

  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '\\') {
      // \u{…}, \p{…}, \P{…} and \k<…> carry their own braces, which are not a quantifier.
      const open = pattern[i + 2];
      const close = open === '{' && 'upP'.includes(pattern[i + 1]) ? '}' : open === '<' && pattern[i + 1] === 'k' ? '>' : null;
      const end = close ? pattern.indexOf(close, i + 3) + 1 : i + 2;
      i = afterAtom(end > 0 ? end : pattern.length, false).at;
    } else if (c === '[') {
      // A character class is one atom: skip to its closing bracket, minding escapes.
      let j = i + 1;
      if (pattern[j] === '^') j++;
      if (pattern[j] === ']') j++;
      while (j < pattern.length && pattern[j] !== ']') j += pattern[j] === '\\' ? 2 : 1;
      i = afterAtom(j + 1, false).at;
    } else if (c === '(') {
      groups.push({ repeats: false });
      i++;
      if (pattern[i] === '?') {
        // (?: (?= (?! (?<= (?<! (?<name>: the group's own syntax is not an atom.
        i++;
        if (pattern[i] === '<' && pattern[i + 1] !== '=' && pattern[i + 1] !== '!') i = pattern.indexOf('>', i) + 1;
        else i++;
      }
    } else if (c === ')') {
      const group = groups.length > 1 ? groups.pop()! : { repeats: false };
      const next = afterAtom(i + 1, group.repeats);
      if (next.risky) return 'a repeated group holds another repeat, like (a+)+, which can take exponential time to match';
      if (group.repeats) groups[groups.length - 1].repeats = true;
      i = next.at;
    } else if (c === '|' || c === '^' || c === '$') {
      i++;
    } else {
      i = afterAtom(i + 1, false).at;
    }
  }
  return null;
}
