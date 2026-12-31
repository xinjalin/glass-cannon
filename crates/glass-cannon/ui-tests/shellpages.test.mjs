// The launcher's own pages as they're written (ui/shell.html with themes.js, widgetspage.js
// and shellpages.css): node crates/glass-cannon/ui-tests/shellpages.test.mjs (exits non-zero
// on a failure). What a browser would only say once the page is up: every element a script
// asks for by its id is there, once; nothing the app's content policy refuses; a tile for
// every scene; and the fonts and scripts it names.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const ui = process.env.UI ? new URL(`file:///${process.env.UI.replace(/\\/g, "/")}/`) : new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const html = read("shell.html");
const css = `${read("shell.css")}\n${read("shellpages.css")}`;
const scenes = createRequire(import.meta.url)(process.env.SCENE || decodeURIComponent(new URL("scene.js", ui).pathname.replace(/^\/(\w:)/, "$1"))).list();
let failed = 0;
function check(what, fn) {
  try {
    fn();
    console.log(`ok   ${what}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${what}\n     ${e.message}`);
  }
}

const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
check("every id is there once", () => assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []));
check("every element the scripts ask for by id is in the page", () => {
  for (const f of ["shell.js", "skin.js", "themes.js", "widgetspage.js"]) {
    const js = read(f);
    const asked = [...js.matchAll(/(?:\$|getElementById)\("([^"]+)"\)/g), ...js.matchAll(/(?:roving|choices|mark)\((?:\$\()?"([^"]+)"/g), ...js.matchAll(/"#([a-z-]+)[ "]/g)].map((m) => m[1]);
    for (const id of new Set(asked)) assert.ok(ids.includes(id), `${f}: #${id}`);
  }
});
check("labels point at what's there", () => {
  for (const m of html.matchAll(/aria-(?:labelledby|describedby|controls)="([^"]+)"/g)) for (const id of m[1].split(" ")) assert.ok(ids.includes(id), id);
});
check("nothing the content policy refuses, and no markup from script", () => {
  assert.doesNotMatch(html, /\sstyle=|<style|\son[a-z]+=|<script>/);
  for (const f of ["skin.js", "themes.js", "widgetspage.js"]) assert.doesNotMatch(read(f), /innerHTML|insertAdjacentHTML|setAttribute\("style"|\bfetch\(/, f);
});
check("every button is a plain button", () => {
  for (const m of html.matchAll(/<button\b[^>]*>/g)) assert.match(m[0], /type="button"/, m[0]);
});
check("a tile for every scene", () => {
  for (const s of scenes) {
    if (s.kind === "generated") assert.ok(css.includes(`.tile-${s.id} {`), s.id);
    assert.ok(["artwork", "colour", "generated"].includes(s.kind), `${s.id}: ${s.kind}`);
  }
});
check("each artwork's picture and its small copy are there, and no other (they're built into the program)", () => {
  const ids = scenes.filter((s) => s.kind === "artwork" && !s.presets).map((s) => s.id);
  const files = (dir) => readdirSync(new URL(dir, ui)).sort();
  assert.deepEqual(files("art/tiles/"), ids.map((id) => `${id}.jpg`).sort());
  // (The companion's sheets have a folder of their own there, once they're files: mate.test.mjs.)
  assert.deepEqual(files("art/").filter((f) => f !== "shugo"), [...ids.flatMap((id) => [0, 1, 2, 3].map((n) => `${id}-${n}.jpg`)), "atreia", "tier1", "tiles"].sort());
});
check("the picture that moves has a folder of its own: the clip, its still, a small copy of all of it and one for each side, the three sigils, and nothing that no sheet uses", () => {
  const files = readdirSync(new URL("art/atreia/", ui)).sort();
  const scene = ["atreia.jpg", "atreia.webm", "sigil-asmodian.png", "sigil-daeva.svg", "sigil-elyos.png", "tile-asmodian.jpg", "tile-daeva.jpg", "tile-elyos.jpg", "tile.jpg"];
  assert.deepEqual(scene.filter((f) => !files.includes(f)), []);
  const sheets = readdirSync(new URL("themes/", ui)).map((f) => read(`themes/${f}`)).join("\n");
  assert.deepEqual(files.filter((f) => !scene.includes(f) && !sheets.includes(`art/atreia/${f}`)), []);
  // (A tile is a small still, and the page asks for no other file of the scene's.)
  assert.doesNotMatch(`${read("themes.js")}\n${html}\n${css}`, /\.webm|atreia\.jpg|<video/);
});
// The rules of a house's sheet, which are its own alone and move nothing.
const houseRules = (house) => {
  const sheet = read(`themes/${house}-launcher.css`).replace(/\/\*[\s\S]*?\*\//g, "");
  // (@media's own braces aside.)
  const own = [...sheet.replace(/@media[^{]*\{/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
  assert.ok(own.length > 25, `only ${own.length}`);
  for (const [name] of own) assert.ok(name.startsWith(`html[data-house="${house}"]`), name);
  assert.doesNotMatch(sheet, /@import|@keyframes|animation|transition|filter|blur\(|https?:(?!\/\/www\.w3\.org)/);
  return own;
};
check("a guild's sheet is for its own preset alone, its pictures are there and no other, and nothing in it moves", () => {
  const own = houseRules("tier1");
  // What the two switches take away is under them, and nothing else is.
  for (const [what, of] of [["crest", /#hero|crest-full/], ["emblem", /\.mark > \.gem/]]) for (const [name, body] of own) assert.equal(name.includes(`:not([data-${what}="off"])`), of.test(name + body), name);
  // (The overlay's sheet for the guild's theme has its pictures in the same folder.)
  const sheets = readdirSync(new URL("themes/", ui)).map((f) => read(`themes/${f}`));
  const used = [...[...sheets, css].join("\n").matchAll(/art\/tier1\/([\w-]+\.webp)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)].sort(), readdirSync(new URL("art/tier1/", ui)).sort());
});
// (The factions' sigils are the game's, as pictures; Daeva's is a drawing.)
const SIGILS = { elyos: "sigil-elyos.png", asmodian: "sigil-asmodian.png", daeva: "sigil-daeva.svg" };
for (const house of Object.keys(SIGILS)) check(`the ${house} sheet is for its own side alone, with its own sigil, and nothing in it moves`, () => {
  const own = houseRules(house);
  const all = own.map(([name, body]) => `${name} {${body}}`).join("\n");
  assert.ok(all.includes(`art/atreia/${SIGILS[house]}`));
  for (const other of Object.keys(SIGILS)) assert.ok(other === house || !all.includes(`sigil-${other}`), other);
  assert.doesNotMatch(all, /\.webm|<video|atreia\.jpg/);
  // Each of the two switches takes something away, and the one by the name all that's there.
  for (const what of ["crest", "emblem"]) assert.ok(own.some(([name]) => name.includes(`:not([data-${what}="off"])`)), what);
  for (const [name] of own) if (name.includes(".mark > .gem")) assert.ok(name.includes(':not([data-emblem="off"])'), name);
});
for (const house of Object.keys(SIGILS)) check(`the ${house} sigil has the room Home's card leaves bare, and masks of its small places' own sizes`, () => {
  const own = houseRules(house);
  const body = (list, name) => list.find(([n]) => n === name)[1];
  const px = (text, what) => Number(text.match(new RegExp(`(?:^|[;\\s])${what}: (\\d+)px`))[1]);
  // The card by its own numbers: its first line, which can be as long as the card is wide ("Overlay
  // on, not over the game now"), the signs in two lines, the buttons.
  const all = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
  const card = body(all, ".standing");
  const [size, height] = body(all, ".k").match(/font: 400 (\d+)px\/([\d.]+)/).slice(1).map(Number);
  const under = px(card, "padding") + size * height;
  const buttons = under + px(card, "gap") + 2 * size * height + px(body(all, ".signs"), "gap") + px(card, "gap") + px(body(all, ".standing .actions"), "margin-top");
  const sigil = body(own, `html[data-house="${house}"]:not([data-crest="off"]) #hero > .standing::before`);
  assert.ok(px(sigil, "top") >= under, `it starts at ${px(sigil, "top")}, the first line ends at ${under}`);
  assert.ok(px(sigil, "top") + px(sigil, "height") <= buttons, `it ends at ${px(sigil, "top") + px(sigil, "height")}, the buttons start at ${buttons}`);
  // (What wraps before it leaves it its width: the card's padding is a part of that.)
  const aside = own.find(([name]) => name.endsWith("> :is(.signs, #problem)"))[1];
  assert.ok(Number(aside.match(/max-width: calc\(100% - (\d+)px\)/)[1]) + 16 > px(sigil, "right") + px(sigil, "width"));

  // A large mask is made small without smoothing, so each small place has copies as large as it is, and
  // twice that.
  const wide = (webp) => (webp.toString("latin1", 12, 16) === "VP8X" ? webp.readUIntLE(24, 3) + 1 : (webp.readUInt16LE(21) & 0x3fff) + 1);
  const sheet = body(own, `html[data-house="${house}"]`);
  const name = body(own, `html[data-house="${house}"]:not([data-emblem="off"]) .mark > .gem`);
  for (const [place, mask] of [[name, "--at-sigil-name"], [sigil, "--at-sigil-card"]]) {
    assert.ok(place.includes(`mask: var(${mask}) center / 100% 100% no-repeat`), mask);
    const copies = [...sheet.match(new RegExp(`${mask}: image-set\\(([^\\n]*)\\);`))[1].matchAll(/url\("data:image\/webp;base64,([^"]+)"\) (\d)x/g)];
    assert.deepEqual(copies.map((m) => [wide(Buffer.from(m[1], "base64")), m[2]]), [1, 2].map((n) => [px(place, "width") * n, String(n)]), mask);
  }
});
check("the files it names are there", () => {
  for (const m of [...html.matchAll(/(?:src|href)="([^"]+)"/g), ...css.matchAll(/url\("([^"]+)"\)/g)]) assert.ok(existsSync(new URL(m[1], ui)), m[1]);
});

const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
check("Home shows the scene clear: the scrims are the other pages', and nothing else lies over all of it", () => {
  const scrims = rules.filter(([, body]) => body.includes("--scrim-top)"));
  assert.deepEqual(scrims.map(([name]) => name), ["#main::before"]);
  assert.match(scrims[0][1], /opacity: 0;/);
  assert.deepEqual(rules.filter(([name, body]) => /^#main.*::before$/.test(name) && /opacity: 1/.test(body)).map(([name]) => name), ["#main:has(.page:not(#page-home, .away))::before"]);
  for (const [name, body] of rules) if (/(^|,\s*)(#main|#pages|\.page|#page-home|#hero|\.tiles|#strip)$/.test(name)) assert.doesNotMatch(body, /background|filter|box-shadow/, name);
});
check("what's written on Home stands on glass its words read on, even over a white spot of the scene", () => {
  const home = html.match(/<section id="page-home"[\s\S]*?<\/section>/)[0];
  // Its two blocks: the one panel, with all the overlay's state and its buttons, and the tiles.
  assert.match(home, /<div id="hero">\s*<div class="g standing">[\s\S]*id="overlay-state"[\s\S]*id="problem"[\s\S]*id="arrange"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<div class="tiles">/);
  const tiles = home.slice(home.indexOf('<div class="tiles">'));
  for (const m of tiles.matchAll(/<button\b[^>]*>/g)) assert.match(m[0], /class="g tile"/);
  const strip = html.match(/<header id="strip"[\s\S]*?<\/header>/)[0];
  assert.match(strip, /<div class="where">\s*<button id="back"[\s\S]*?<\/button>\s*<span class="k crumb">[\s\S]*?<\/div>/);
  assert.ok(rules.some(([name, body]) => name === "#main:has(#page-home:not(.away)) :is(.where, .controls)" && body.includes("background: var(--home);")));
  assert.ok(rules.some(([name, body]) => name === "#page-home .g" && body.includes("background: var(--home);")));

  const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((s, k, i) => s + k * ((c[i] /= 255) <= 0.04045 ? c[i] / 12.92 : ((c[i] + 0.055) / 1.055) ** 2.4), 0);
  const over = ([r, g, b, a = 1], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
  const colour = (text) => (text.startsWith("#") ? [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)) : text.match(/[\d.]+/g).map(Number));
  const named = (name) => colour(css.match(new RegExp(`${name}: (#[0-9a-f]{6}|rgba\\([^)]+\\));`))[1]);
  const white = [255, 255, 255];
  for (const glass of ["--home", "--home-over"]) {
    const ground = over(named(glass), white);
    const words = { crumb: [...white, 0.82], ping: [...white, 0.76], line: [...white, 0.8], ok: named("--ok"), warn: named("--warn"), bad: named("--bad-words") };
    for (const [name, c] of Object.entries(words)) {
      const ratio = (lum(over(c, ground)) + 0.05) / (lum([...ground]) + 0.05);
      assert.ok(ratio >= 4.5, `${name} on ${glass}: ${ratio.toFixed(2)}`);
    }
  }
  // A button that can't be pressed now is quieter, and still to be read.
  const off = rules.find(([name]) => name === ".plain:disabled")[1].match(/background: ([^;]+); color: ([^;]+);/).slice(1).map(colour);
  const under = over(off[0], over(named("--home"), white));
  const quiet = (lum(over(off[1], under)) + 0.05) / (lum([...under]) + 0.05);
  assert.ok(quiet >= 4.5, `a disabled button: ${quiet.toFixed(2)}`);
  // A message in the strip takes the room there is, never the page's name's.
  assert.match(rules.find(([name]) => name === ".where")[1], /flex: none;/);
  assert.match(rules.find(([name]) => name === ".crumb")[1], /white-space: nowrap;/);
  for (const id of ["#problem", "#fight-end.is-bad"]) assert.match(rules.find(([name]) => name === id)[1], /color: var\(--bad-words\)/, id);
});

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
