// Tier 1's ornaments' sheet (ui/themes/tier1.css): node
// crates/glass-cannon/ui-tests/ornamentsheet.test.mjs (exits non-zero on a failure).
//
// Who wears it and when is ornaments.test.mjs's. Here, what's in it: nothing outside its two strengths,
// nothing that moves, no colour of its own, and only pictures and names that are there.

import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { read } from "./shellpage.mjs";

const ui = new URL("../ui/", import.meta.url);
const SHEET = "themes/tier1.css";

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split("\n").join("\n     ")}`); }
}

const css = read(SHEET).replace(/\/\*[\s\S]*?\*\//g, "");
// Its rules, those in @media and the like too: [selector, declarations].
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);

check("every rule is for one strength, or both, and there are some for each", () => {
  // (Split at the commas that are in no brackets.)
  const parts = (s) => { const out = [""]; let deep = 0; for (const c of s) { if (c === "(" || c === "[") deep++; if (c === ")" || c === "]") deep--; if (c === "," && !deep) out.push(""); else out[out.length - 1] += c; } return out.map((x) => x.trim()); };
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
  for (const [selector] of rules) for (const one of parts(selector)) assert.match(one, /^(html\.widget|:root(\.widget)?|\.editing)?\[data-ornaments(="(trim|regalia)")?\]/, one);
  for (const level of ["trim", "regalia"]) assert.ok(rules.filter(([s]) => s.includes(`"${level}"`)).length > 10, level);
});

check("it's still, and light: nothing moves, blurs or casts", () => {
  // (:has on the root itself is looked up again at every change in a page.)
  assert.doesNotMatch(css, /\[data-ornaments[^\]]*\][^\s,{]*:has\(/);
  assert.doesNotMatch(css, /@keyframes|@import|\banimation\b|\btransition\b|\bfilter\b|\bblur\(|drop-shadow|will-change|text-shadow/);
});

check("its colours are the player's: none written out but black and white", () => {
  for (const m of css.matchAll(/#([0-9a-f]{3,8})\b|\brgba?\(\s*(\d[\d\s,.]*)\)/gi)) assert.match(m[0], /^#(fff|000)$|^rgba?\((255, 255, 255|0, 0, 0)(, [\d.]+)?\)$/i, m[0]);
});

check("its pictures are there, and its own names are all given", () => {
  const files = [...css.matchAll(/url\("(?!data:)([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(files.length);
  for (const f of files) assert.ok(existsSync(new URL(f, new URL(SHEET, ui))), f);
  for (const m of css.matchAll(/var\((--(?:t1-[\w-]+|o))\)/g)) assert.ok(new RegExp(`${m[1]}:`).test(css), m[1]);
});

check("the meter's page is known by its #box, which no other page's panel has (Trim: by its body having no name)", () => {
  const boxed = readdirSync(ui).filter((f) => f.endsWith(".html") && /<main id="panel"[\s\S]*<div id="box"/.test(read(f)));
  assert.deepEqual(boxed, ["index.html"]);
  assert.match(read("index.html"), /<body>\s*(<!--[\s\S]*?-->\s*)?<main id="panel">/);
});

check("the crest beside a name takes nothing off its end: no margin, which stays on the name's line", () => {
  const signs = rules.filter(([s]) => /\.target-name\b.*::after/.test(s));
  assert.ok(signs.length > 1);
  for (const [s, what] of signs) { assert.doesNotMatch(what, /margin|padding/, s); assert.match(what, /content: "\\200B(\\00a0)+"/, s); }
});

check("a party's tiles: blades on your own alone, as they're the gold of the ring that marks it", () => {
  const tiles = rules.map(([s]) => s).filter((s) => /\.frame\b/.test(s));
  assert.ok(tiles.length);
  for (const s of tiles) assert.match(s, /\.frame\.self\b/, s);
});

check("a class's colour over the whole target frame stays, on every glass", () => {
  const grounds = rules.filter(([s, what]) => /^html\.widget\[data-ornaments="regalia"\](\[data-backdrop="clear"\])? #panel:not\(/.test(s) && /background:/.test(what));
  assert.equal(grounds.length, 2);
  for (const [s, what] of grounds) assert.match(what, /var\(--t1-under,/, s);
  assert.ok(rules.some(([s, what]) => s.endsWith('[data-class-look="frame"] > #panel.has-class') && /--t1-under:.*var\(--class\)/.test(what)));
});

check("strong lines don't make a tile's line as strong as your own's ring", () => {
  const [, line] = rules.find(([s]) => /#panel > \*$/.test(s)) || [];
  assert.match(line || "", /--edge:.*\* min\(1, var\(--line-by, 1\)\)/);
});

check("the target's HP bar has its slant in every class look (panel.css's for Frame has two ids)", () => {
  const [of] = rules.filter(([s]) => /(^|\s)#tf-hp-fill(,|$)/.test(s)).map(([s]) => s);
  assert.match(of || "", /\[data-class-look="frame"\] #panel\.has-class \.tf-hp #tf-hp-fill/);
});

process.exit(failed ? 1 : 0);
