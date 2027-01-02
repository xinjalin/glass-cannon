// The stagger bar's fill (stagger.js, panel.css): node
// crates/glass-cannon/ui-tests/stagger.test.mjs (exits non-zero on a failure).
//
// It moves with every reading, ten a second, for as long as there's a boss. What this holds
// it to: only its transform moves (a width had the page laid out for every frame of the
// screen), and it's done before the next reading comes, so it isn't moving without end; and
// it stands where the gauge does.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = read("stagger.js");
const poll = Number(source.match(/const POLL_MS = (\d+);/)[1]);
const rules = [...read("panel.css").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => /\.sg-fill\b/.test(m[1]));
assert.ok(rules.length >= 1, "panel.css has no .sg-fill");
const transitions = rules.flatMap((m) => [...m[2].matchAll(/transition:\s*([^;]+)/g)].map((t) => t[1].trim()));
assert.ok(transitions.length >= 1);
for (const t of transitions) {
  const m = t.match(/^transform ([\d.]+)s /);
  assert.ok(m, `only the transform moves, not "${t}"`);
  assert.ok(Number(m[1]) * 1000 <= poll, `${t} is over within a reading's ${poll} ms`);
}
console.log("ok the stagger bar's fill moves by its transform alone, within a reading");

// The page itself, with just enough around it, given one reading after another.
const nodes = new Map();
const $ = (id) => {
  if (!nodes.has(id)) nodes.set(id, { hidden: false, textContent: "", title: "", style: {}, classList: { toggle() {}, remove() {} } });
  return nodes.get(id);
};
let answer = null;
let tick = null;
const page = {
  $,
  document: { hidden: false },
  window: { addEventListener() {} },
  invoke: async () => answer,
  unchanged: () => false,
  fmt: String,
  onTick: (_, fn) => (tick = fn),
};
new Function(...Object.keys(page), source)(...Object.values(page));
const boss = { name: "Test boss", size: 200, staggered: false, breakable: true, locked: false };
for (const [reading, slid] of [
  [{ ...boss, left: 200 }, 0],
  [{ ...boss, left: 50 }, -75],
  [{ ...boss, left: 0, locked: true }, -100],
  [{ ...boss, left: 500 }, 0],
  [{ ...boss, left: 0, staggered: true, stagger_ms: 5000, stagger_left_ms: 2000 }, -60],
  // (A boss whose stagger lasts 10 s: by its own length.)
  [{ ...boss, left: 0, staggered: true, stagger_ms: 10_100, stagger_left_ms: 7575 }, -25],
  // (How long it lasts isn't known: full.)
  [{ ...boss, left: 0, staggered: true, stagger_left_ms: 2000 }, 0],
]) {
  answer = reading;
  await tick();
  const style = $("fill").style;
  assert.deepEqual(Object.keys(style), ["transform"], "nothing but its transform is set");
  const m = style.transform.match(/^translateX\((-?[\d.]+)%\)$/);
  assert.ok(m && Math.abs(Number(m[1]) - slid) < 1e-9, `${style.transform}, not ${slid}%`);
}
console.log("ok it stands where the gauge does, or the time left of the stagger");

// What it says of a stagger: the time left, and how long this one lasts, whichever that is.
for (const [reading, text, lasts] of [
  [{ stagger_ms: 5100, stagger_left_ms: 4200 }, "staggered 4.2", / \(this one lasts about 5 seconds\)$/],
  [{ stagger_ms: 10_100, stagger_left_ms: 9900 }, "staggered 9.9", / \(this one lasts about 10 seconds\)$/],
  [{ stagger_ms: 10_100, stagger_left_ms: 0 }, "staggered!", / \(this one lasts about 10 seconds\)$/],
  [{}, "staggered!", /how long is left of it$/],
]) {
  answer = { ...boss, left: 0, staggered: true, ...reading };
  await tick();
  assert.equal($("text").textContent, text);
  assert.match($("text").title, lasts);
}
console.log("ok a stagger says how long is left of it, and how long this one lasts");
