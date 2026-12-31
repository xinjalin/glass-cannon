// The ornaments' sheets, Tier 1's (ui/themes/tier1.css) and Atreia's three (elyos.css, asmodian.css, daeva.css): node
// crates/glass-cannon/ui-tests/ornamentsheet.test.mjs (exits non-zero on a failure).
//
// Who wears it and when is ornaments.test.mjs's. Here, what's in it: nothing outside its two strengths,
// nothing that moves, no colour of its own, and only pictures and names that are there.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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

// ---- Atreia's three: its two factions', and the Daevas', who are of both

const THREE = ["elyos", "asmodian", "daeva"];
const whole = Object.fromEntries(THREE.map((f) => [f, read(`themes/${f}.css`).replaceAll("\r\n", "\n")]));
const bare = Object.fromEntries(THREE.map((f) => [f, whole[f].replace(/\/\*[\s\S]*?\*\//g, "")]));
const rulesOf = (s) => [...s.replace(/url\("[^"]*"\)/g, "url()").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
const split = (s) => { const out = [""]; let deep = 0; for (const c of s) { if (c === "(" || c === "[") deep++; if (c === ")" || c === "]") deep--; if (c === "," && !deep) out.push(""); else out[out.length - 1] += c; } return out.map((x) => x.trim()); };

check("Atreia's three are sisters: under \"both factions\" word for word the same, and only what each is made of its own", () => {
  const [a, b, d] = THREE.map((f) => whole[f].split("/* ================================================================ both factions */"));
  assert.deepEqual([a.length, b.length, d.length], [2, 2, 2]);
  assert.ok(a[1].length > 10000);
  assert.equal(a[1], b[1]);
  assert.equal(a[1], d[1]);
  // What each says of its own is said by the other too.
  const names = (s) => [...new Set([...s.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/^\s+(--at-[\w-]+):/gm)].map((m) => m[1]))].sort();
  assert.deepEqual(names(a[0]), names(b[0]));
  // (The Daevas' has the sky's two colours over those, and its own light in the glass and size beside a title.)
  assert.deepEqual(names(d[0]).filter((n) => !names(a[0]).includes(n)), ["--at-blue", "--at-dawn", "--at-deep", "--at-dusk", "--at-glass", "--at-pink", "--at-rose", "--at-s", "--at-shape", "--at-steel"]);
  assert.deepEqual(names(a[0]).filter((n) => !names(d[0]).includes(n)), []);
});

check("the Daevas': the numbers' blue and the accent's rose are the player's, by a and b, as the browser says a pale grey has no hue and draws it as red", () => {
  assert.match(bare.daeva, /--at-dusk: color-mix\(in oklab, var\(--fig\) \d+%, var\(--at-gold\)\);/);
  assert.match(bare.daeva, /--at-dawn: var\(--mark\);/);
  assert.doesNotMatch(bare.daeva.split("[data-ornaments][data-amount=\"quiet\"]")[0].split("--at-lean: #fff;")[0], /oklch/);
  // Its own light in the glass goes wherever the shared one goes.
  const off = (f, v) => rulesOf(bare[f]).filter(([, b]) => b.includes(`${v}: transparent`)).map(([s]) => s.replace(/^:root/, ""));
  assert.deepEqual(off("daeva", "--at-blue"), off("elyos", "--at-shine"));
  assert.deepEqual(off("daeva", "--at-pink"), off("elyos", "--at-shine"));
});

check("the Daevas': the mark of a place has a dark edge on clear glass, as its pale blue is the sky's own; outside the mark, and not on a filled row", () => {
  const edged = rulesOf(bare.daeva).filter(([s]) => /\.rank::before$/.test(s) && s.includes('[data-backdrop="clear"]'));
  assert.equal(edged.length, 1);
  const [[s, what]] = edged, parts = split(s);
  // Trim's mark is yours, Regalia's the first's (and yours, where your row is see-through).
  assert.deepEqual(parts.map((p) => p.match(/ornaments="(\w+)".*#rows (.*)$/).slice(1)), [["trim", ".row.self .rank::before"], ["regalia", "> .row:not(.party-row, .self):first-child .rank::before"], ["regalia", "> .row.self:not(.party-row):first-child .rank::before"]]);
  // (Each is a place where the shared part draws the mark; with dark words it'd be dark on dark.)
  const shared = rulesOf(bare.daeva).filter(([x, b]) => /\.rank::before$/.test(x) && b.includes("var(--at-mark)")).flatMap(([x]) => split(x)).map((x) => x.match(/#rows (.*)$/)[1]);
  for (const p of parts) { assert.ok(shared.includes(p.match(/#rows (.*)$/)[1]), p); assert.match(p, /^html\.widget\[data-ornaments="\w+"\]\[data-backdrop="clear"\]:root:not\(\[data-own~="turned"\]\)/); }
  // The three styles that fill a row whole: only where that row isn't, or is see-through.
  for (const p of parts) assert.match(p, /:is\(\[data-row-style="blocks"\], \[data-row-style="stigma"\], \[data-row-style="pulse"\]\)(:is\((\[data-highlight="off"\]|:not\(\[data-highlight="all"\]\)), \.thin-fill\)|\[data-highlight="self"\])/, p);
  assert.ok(parts[2].includes(".thin-fill"));
  // What it takes for the edge it gives back, so nothing in a row moves.
  const [margin, padding] = ["margin", "padding"].map((v) => what.match(new RegExp(`${v}: calc\\((-?[\\d.]+) \\* var\\(--u\\)\\);`))[1]);
  assert.equal(Number(margin), -Number(padding));
  // The drawing is the mark's own, with room round it for the edge: 1.5 of its 12 and 20, at 0.8 of a point each.
  const drawn = [...whole.daeva.matchAll(/url\("(data:[^"]+)"\)/g)].map((m) => decodeURIComponent(m[1]));
  const mark = drawn.find((d) => d.includes("viewBox='0 0 12 20'")), paths = [...mark.matchAll(/ d='([^']+)'/g)].map((m) => m[1]);
  const own = drawn.filter((d) => d.includes("viewBox='-1.5 -1.5 15 23'"));
  assert.equal(own.length, 3);
  for (const d of own) for (const p of paths) assert.ok(d.includes(p), p);
  assert.equal(Number(padding).toFixed(2), (1.5 * 9.6 / 12).toFixed(2));
});

for (const f of THREE) {
  const sheet = bare[f], rs = rulesOf(sheet), drawings = [...sheet.matchAll(/url\("(data:[^"]+)"\)/g)].map((m) => decodeURIComponent(m[1]));

  check(`${f}: every rule is for one strength, or both, and there are some for each; and none says the theme`, () => {
    assert.equal((sheet.match(/\{/g) || []).length, (sheet.match(/\}/g) || []).length);
    for (const [selector] of rs) for (const one of split(selector.replace(/^[\s\S]*\{/, ""))) assert.match(one, /^(html\.widget|:root)?\[data-ornaments(="(trim|regalia)")?\]/, one);
    // (Most of Trim is in both.)
    for (const [level, least] of [["trim", 2], ["regalia", 20]]) assert.ok(rs.filter(([s]) => s.includes(`"${level}"`)).length >= least, level);
    // (theme.js has the sheet in a page with its own theme alone.)
    assert.doesNotMatch(sheet, /data-theme/);
  });

  check(`${f}: it's still, and light: nothing moves, blurs or casts`, () => {
    assert.doesNotMatch(sheet, /\[data-ornaments[^\]]*\][^\s,{]*:has\(/);
    assert.doesNotMatch(sheet, /@keyframes|@import|\banimation\b|\btransition\b|\bfilter\b|\bblur\(|drop-shadow|will-change|text-shadow/);
  });

  check(`${f}: its colours are the player's: none written out but black and white, and greys in its drawings`, () => {
    const said = sheet.replace(/url\("[^"]*"\)/g, "url()");
    for (const m of said.matchAll(/#([0-9a-f]{3,8})\b|\brgba?\(\s*(\d[\d\s,.]*)\)/gi)) assert.match(m[0], /^#(fff|000)$|^rgba?\((255, 255, 255|0, 0, 0)(, [\d.]+)?\)$/i, m[0]);
    for (const d of drawings) for (const [, c] of d.matchAll(/#([0-9a-f]+)/gi)) assert.ok(c.length === 3 ? new Set(c).size === 1 : c.slice(0, 2) === c.slice(2, 4) && c.slice(2, 4) === c.slice(4), c);
    // The mark, the corners (four and two) and the line; the Daevas' has the mark's three with a dark edge as well.
    assert.equal(drawings.length, f === "daeva" ? 7 : 4);
    // (The corners and the sigil take the player's Accent, or with Quiet the Lines.)
    assert.match(sheet, /--at-gold: var\(--mark\);/);
    assert.match(sheet, /\[data-ornaments\]\[data-amount="quiet"\] \{ --at-gold: var\(--w\); \}/);
    assert.match(sheet, /--at-corner: linear-gradient\([^;]*var\(--at-gold\)/);
  });

  check(`${f}: its one picture is its sigil, there and with a clear ground; its own names are all given; no clip`, () => {
    const files = [...new Set([...sheet.matchAll(/url\("(?!data:)([^"]+)"\)/g)].map((m) => m[1]))];
    // (The factions' are pictures; the Daevas' is a drawing of our own.)
    const file = `art/atreia/sigil-${f}.${f === "daeva" ? "svg" : "png"}`;
    assert.deepEqual(files, [`../${file}`]);
    const picture = readFileSync(new URL(file, ui));
    if (f === "daeva") {
      // As large as they are, in white and see-through alone, and nothing in it that isn't its own.
      const svg = picture.toString();
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="256" height="256" viewBox="0 0 256 256">/);
      assert.doesNotMatch(svg, /<(script|style|image|text|use)\b|href|\son\w+=/);
      // (The black is in its mask, where it's what's left out.)
      const drawn = svg.replace(/<mask[\s\S]*?<\/mask>/g, "");
      assert.deepEqual([...new Set([...drawn.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]))].sort(), ["#fff", "none"]);
    // (PNG's own head: 256 by 256, colours with a see-through part.)
    } else assert.deepEqual([picture.subarray(1, 4).toString(), picture.readUInt32BE(16), picture.readUInt32BE(20), picture[25]], ["PNG", 256, 256, 6]);
    for (const m of sheet.matchAll(/var\((--at-[\w-]+)\)/g)) assert.ok(new RegExp(`${m[1]}:`).test(sheet), m[1]);
    // (The launcher's moving picture is never the overlay's.)
    assert.doesNotMatch(whole[f], /webm|atreia\.jpg|<video/);
  });

  check(`${f}: nothing stands over a widget's edge: nothing is drawn on the widget itself, before it or after it`, () => {
    // (A widget's own page is a frame, which cuts off what's outside it. Only the overlay's page, where the
    // widgets are [data-widget], could draw over an edge.)
    for (const [s] of rs) for (const one of split(s.replace(/^[\s\S]*\{/, ""))) assert.doesNotMatch(one, /\[data-widget\b.*::?(before|after)$/, one);
    assert.doesNotMatch(sheet, /data-crowded|--at-(tuft|wing)|anchor|position-visibility|position: fixed/);
    assert.match(sheet, /--at-o: min\(1px, var\(--u\)\);/);
  });

  check(`${f}: the sigil beside a name takes nothing off its end`, () => {
    const signs = rs.filter(([s]) => /\.target-name\b.*::after/.test(s));
    // (The Daevas' has a size of its own there, and that alone.)
    assert.equal(signs.length, f === "daeva" ? 2 : 1);
    if (f === "daeva") for (const [, what] of signs.splice(0, 1)) assert.deepEqual([...what.matchAll(/^\s+([\w-]+):/gm)].map((m) => m[1]), ["--at-s", "--at-shape"]);
    for (const [s, what] of signs) { assert.match(s, /\[data-backdrop="clear"\]/); assert.doesNotMatch(what, /margin|padding/, s); assert.match(what, /content: var\(--at-word\);/, s); }
    assert.match(sheet, /\[data-ornaments\] \{[^}]*--at-word: "\\200B(\\00a0)+";/);
    // The Asmodians' crossed spears can't be made out that small on fewer pixels, and the Daevas' two wings run together into a
    // broken heart: none there. The winged sword can.
    const small = sheet.match(/@media \(max-resolution: ([\d.]+)dppx\) \{\s*\[data-ornaments\] \{ --at-word: none; \}\s*\}/);
    assert.equal(!!small, f !== "elyos");
    if (small) assert.ok(Number(small[1]) >= 1.5 && Number(small[1]) < 2);
  });

  check(`${f}: a party's corners on your own tile alone; a class's colour over the target stays; strong lines don't pass for your ring`, () => {
    for (const [s] of rs) if (/\.frame\b/.test(s)) assert.match(s, /\.frame\.self\b/, s);
    const [, ground] = rs.find(([s]) => /^html\.widget\[data-ornaments="regalia"\]:not\(\[data-backdrop="clear"\]\) #panel:not\([^)]*\)$/.test(s)) || [];
    assert.match(ground || "", /background: var\(--at-glass\), var\(--at-under,.*var\(--tint\);/);
    assert.ok(rs.some(([s, what]) => s.endsWith('[data-class-look="frame"] > #panel.has-class') && /--at-under:.*var\(--class\)/.test(what)));
    const [, line] = rs.find(([s]) => /#panel > \*$/.test(s)) || [];
    assert.match(line || "", /--edge:.*\* min\(1, var\(--line-by, 1\)\)/);
  });

  check(`${f}: a plate's cut end is clear of the last number`, () => {
    // (style.css: the row's own room at its ends is 0.35 of its letters, 4.9 at the usual size.)
    const plate = sheet.match(/--at-plate: polygon\(([^;]+)\);/)[1];
    for (const [, n] of plate.matchAll(/calc\(100% - ([\d.]+)px\)/g)) assert.ok(Number(n) <= 4, plate);
  });
}

process.exit(failed ? 1 : 0);
