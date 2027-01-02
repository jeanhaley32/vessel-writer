// Test of static/next/rebase.js. No browser and no server.
//   node tests/next_rebase.test.mjs              SEED=n draws the random cases of an earlier run again
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const { stretch, carry, placeIn } = await import(join(dirname(fileURLToPath(import.meta.url)), "..", "static", "next", "rebase.js"));
const failures = [];
const same = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const apply = (text, change) => (change ? text.slice(0, change.from) + change.insert + text.slice(change.to) : text);

same("typing at the end", stretch("one", "one two"), { from: 3, to: 3, insert: " two" });
same("a word replaced", stretch("a big dog", "a small dog"), { from: 2, to: 5, insert: "small" });
same("a repeat is one insertion", apply("aaa", stretch("aaa", "aaaa")), "aaaa");
same("nothing typed", carry("base", "base", "other"), null);
same("nobody else wrote", apply("base", carry("base", "base!", "base")), "base!");
same("they wrote above", apply("NEW\nalpha beta", carry("alpha beta", "alpha beta gamma", "NEW\nalpha beta")), "NEW\nalpha beta gamma");
same("they wrote below", apply("alpha beta\nEND", carry("alpha beta", "Xalpha beta", "alpha beta\nEND")), "Xalpha beta\nEND");
same("they wrote right behind my typing", apply("ab!", carry("ab", "Xab", "ab!")), "Xab!");
same("both in the same place", carry("one two three", "one 2 three", "one TWO three"), false);
same("mine inside what they replaced", carry("one two three", "one twwo three", "ONE TWO THREE"), false);
same("a caret ahead of the change stays", placeIn("alpha beta", "alpha beta\nEND", 3), 3);
same("a caret behind it moves along", placeIn("alpha beta", "NEW\nalpha beta", 10), 14);
same("a caret inside it goes to its end", placeIn("one two three", "one 2 three", 6), 5);
same("a caret between two changes stays by its words", placeIn("alpha beta gamma", "NEW alpha beta gamma END", 10), 14);
same("a character of two halves is not cut", apply("a😀", stretch("a😀", "a😁😀")), "a😁😀");
same("nor at its end", [...apply("😀b", stretch("😀b", "😀😁b"))].length, 3);
for (const [a, b] of [["a😀", "a😁😀"], ["😀b", "😀😁b"], ["x😀y", "x😁y"], ["😀", "😀😀"]]) {
  const { from, to } = stretch(a, b), whole = (text, at) => !(at > 0 && at < text.length && text.charCodeAt(at) >= 0xdc00 && text.charCodeAt(at) <= 0xdfff);
  same(`cuts fall between characters (${a} → ${b})`, [whole(a, from), whole(a, to)], [true, true]);
}

// Any two changes that do not touch give the text with both, whichever way round. Where a letter at the joint repeats, one
// text can come from a change in more than one place (an x typed after "fox" may as well be one typed before its x), and
// the texts are all that carry() gets: then each of those readings is right.
const SEED = Number(process.env.SEED ?? Math.floor(Math.random() * 2 ** 32)) >>> 0;
let state = SEED;
const random = () => {      // mulberry32: Math.random takes no seed
  let t = (state = (state + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const places = (text, { from, to, insert }) => {      // every change of that size that gives the same text
  const made = apply(text, { from, to, insert }), size = to - from;
  return Array.from({ length: text.length - size + 1 }, (_, at) => ({ from: at, to: at + size, insert: made.slice(at, at + insert.length) })).filter((other) => apply(text, other) === made);
};
const readings = (text, one, other) => places(text, one).flatMap((a) => places(text, other).flatMap((b) =>
  [[a, b], [b, a]].filter(([later, sooner]) => sooner.to <= later.from).map(([later, sooner]) => apply(apply(text, later), sooner))));

const words = ["", "x", "yz", "\n", "long word "];
let checked = 0;
for (let i = 0; i < 4000; i++) {
  const rnd = (n) => Math.floor(random() * n), base = "The quick brown fox jumps over the lazy dog.";
  const edit = () => { const from = rnd(base.length + 1), to = Math.min(base.length, from + rnd(4)); return { from, to, insert: words[rnd(words.length)] }; };
  const mine = edit(), theirs = edit();
  if (!(mine.to < theirs.from || theirs.to < mine.from)) continue;      // apart, with something between them
  const got = apply(apply(base, theirs), carry(base, apply(base, mine), apply(base, theirs)));
  const want = readings(base, mine, theirs);
  if (!want.includes(got)) { failures.push({ what: "two changes apart", mine, theirs, got, want: [...new Set(want)] }); break; }
  checked++;
}
if (checked < 500) failures.push({ what: "enough random cases", got: checked });
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); console.error(`SEED=${SEED}`); process.exit(1); }
console.log("ok");
