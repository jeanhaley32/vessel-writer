// Carrying what was typed in one copy of a text over to another copy that others changed meanwhile. Each side's change
// is taken as one stretch (from its first difference to its last), which is exact for typing in one place and cautious
// for anything else: when the two stretches touch the same part of the text there is no answer here, and the caller
// lets the server merge instead.

// The one stretch of `a` that `b` replaces: { from, to, insert }, in `a`'s positions.
export function stretch(a, b) {
  const most = Math.min(a.length, b.length);
  let from = 0, tail = 0;
  while (from < most && a[from] === b[from]) from++;
  while (tail < most - from && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { from, to: a.length - tail, insert: b.slice(from, b.length - tail) };
}

// `mine` and `theirs` both started as `base`. What to change in `theirs` so that it has my change too: null when there is
// nothing to carry, a { from, to, insert } in `theirs`' positions, or false when both changed the same part.
export function carry(base, mine, theirs) {
  if (mine === base) return null;
  const my = stretch(base, mine);
  if (theirs === base) return my;
  const their = stretch(base, theirs), shift = their.insert.length - (their.to - their.from);
  if (my.to <= their.from) return my;
  if (my.from >= their.to) return { from: my.from + shift, to: my.to + shift, insert: my.insert };
  return false;
}

// Where a place in `before` is in `after`: unmoved ahead of what changed, moved along behind it, and at its end inside it.
export function placeIn(before, after, position) {
  const { from, to, insert } = stretch(before, after);
  if (position <= from) return position;
  if (position >= to) return position + insert.length - (to - from);
  return from + insert.length;
}
