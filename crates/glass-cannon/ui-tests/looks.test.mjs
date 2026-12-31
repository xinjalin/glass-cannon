// What a launcher look comes to (ui/looks.js): node crates/glass-cannon/ui-tests/looks.test.mjs
// (exits non-zero on a failure).
//
// What it holds it to: a saved look with anything wrong in it is still a look; the colours
// you pick are kept for their preset alone and come back off; a light ground is darkened
// before anything is drawn on it; the pages keep the player's font, its size and the class
// colours and take all else from the scene; every scene there is has text that reads on its
// fills, labels and pages; and the scene that matches the overlay knows theme.css's colours.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

// (UI: where the ui folder is, for a copy tried out elsewhere.)
const ui = process.env.UI ? new URL(`file:///${process.env.UI.replace(/\\/g, "/")}/`) : new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const { looks, theme } = new Function("window", "document", `${read("theme.js")}\n${read("looks.js").replace(/^if \(typeof module.*$/m, "")}\nreturn { looks: GCLooks, theme: { readable, inkOn, isHexColor, TEXT_THEME, LIGHT_THEMES } };`)({}, {});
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

const saved = {
  theme: "scarlet", bar_color: "class", highlight: "all", font: "Georgia", font_size: 17, opacity: 20, backdrop: "clear", row_style: "cards",
  class_palette: { 11: "#123456" }, text_color: "#111111", text_opacity: 50, text_edge: "outline", edge_color: "#ff0000",
  background_color: "#ffffff", accent_color: "#00ff00", number_color: "theme", line_color: "theme", fill_color: "theme",
};
const horizon = scenes.find((s) => s.id === "horizon");
const rose = horizon.presets.find((p) => p.id === "rose");
const at = (scene, preset, more = {}) => looks.settle({ scene, presets: preset ? { [scene]: preset } : {}, ...more }, scenes);
const hex = /^#[0-9a-f]{6}$/;

const first = { scene: "flare", presets: {}, styles: { artwork: "clean", colour: "dither", pond: "clean" }, scale: "fine", motion: "full", crest: true, emblem: true, colours: {} };
check("nothing saved, or rubbish, is the look as at first", () => {
  for (const was of [undefined, null, 7, "x", {}, { scene: 3, presets: 1, styles: null, scale: "huge", motion: [], colours: { rose: "red", gone: ["#ffffff"] } }]) assert.deepEqual(looks.settle(was, scenes), first);
  assert.deepEqual(looks.engineOptions(looks.settle(null, scenes), scenes, false), { scene: "flare", style: "dither", scale: "fine", motion: "full" });
});
check("the scene that was first before is kept by a look saved with it", () => {
  const was = { ...first, scene: "eclipse" };
  const l = looks.settle(was, scenes);
  assert.deepEqual(l, was);
  assert.deepEqual(looks.engineOptions(l, scenes, false), { scene: "eclipse", style: "clean", scale: "fine", motion: "full" });
  assert.deepEqual(looks.saving(was, l, scenes), was);
});
check("before the look is known the launcher has the first one's colours (shell.css)", () => {
  const css = read("shell.css");
  const l = looks.settle(null, scenes);
  const c = looks.colours(l, scenes, scenes.find((s) => s.id === l.scene).accents, saved);
  const root = Object.fromEntries([...css.match(/^:root \{([^}]*)\}/m)[1].matchAll(/--(acc|acc2|acc-ink|ground): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(root, { acc: c.acc, acc2: c.acc2, "acc-ink": c.ink, ground: c.base });
  // And the still gradient there is dark enough for the text without a scrim, whichever scene it stands in for.
  const stops = css.match(/^#win \{[^}]*background: linear-gradient\(([^)]*)\)/m)[1].match(/#[0-9a-f]{6}/g);
  assert.ok(stops.length > 3 && stops.every((s) => looks.contrast(s, "#ffffff") > 12), stops.join());
});
check("what's right in a look is kept, and what isn't goes", () => {
  const l = looks.settle({ scene: "horizon", presets: { horizon: "solar", eclipse: "rose", gone: "x" }, styles: { artwork: "dither", colour: "pixel" }, scale: "chunky", motion: "still", colours: { rose: ["#ABCDEF", "nope", null], solar: [horizon.presets[1].colours[0]] } }, scenes);
  assert.deepEqual(l, { scene: "horizon", presets: { horizon: "solar" }, styles: { artwork: "dither", colour: "dither", pond: "clean" }, scale: "chunky", motion: "still", crest: true, emblem: true, colours: { rose: ["#abcdef", null, null, null, null] } });
});
check("a look saved with an artwork has it, and its style", () => {
  const all = scenes.filter((s) => s.kind === "artwork").map((s) => s.id);
  assert.deepEqual(all, ["eclipse", "bloom", "glimmer", "koimaple", "lantern", "cranes", "deer", "koilotus", "peacock", "tiger", "wisteria", "atreia"]);
  for (const id of all) {
    const l = looks.settle({ scene: id, styles: { artwork: "dither", colour: "clean", pond: "clean" }, scale: "medium", motion: "subtle" }, scenes);
    const first = id === "atreia" ? { preset: "daeva", colours: { daeva: Array(5).fill(null) } } : {};
    assert.deepEqual(looks.engineOptions(l, scenes, false), { scene: id, style: "dither", scale: "medium", motion: "subtle", ...first });
    assert.equal(looks.saving(l, l, scenes).scene, id);
  }
});
check("a look saved with an artwork that's parked comes up as Flare, the first, in the colour scenes' style it has, and the file keeps its name until another is picked", () => {
  for (const id of ["spectrum", "moonlit", "swell", "beacon", "doorway", "pagoda"]) {
    const was = { ...first, scene: id, styles: { artwork: "dither", colour: "clean", pond: "clean" }, scale: "medium", motion: "subtle" };
    const l = looks.settle(was, scenes);
    assert.deepEqual(l, { ...was, scene: "flare" }, id);
    assert.deepEqual(looks.engineOptions(l, scenes, false), { scene: "flare", style: "clean", scale: "medium", motion: "subtle" });
    assert.equal(looks.bright(l, scenes), true, `${id}: Flare's own shades`);
    assert.deepEqual(looks.saving(was, looks.changed(l, { motion: "still" }, scenes), scenes), { ...was, motion: "still" });
    assert.equal(looks.saving(was, looks.changed(l, { scene: "bloom" }, scenes), scenes).scene, "bloom");
  }
});
check("of the scenes without a palette, the light ones alone have the stronger shades behind the text: five of the artworks, for their white flowers and birds", () => {
  assert.deepEqual(scenes.filter((s) => !s.presets && looks.bright(at(s.id), scenes)).map((s) => s.id), ["cranes", "deer", "koilotus", "tiger", "wisteria", "flare", "prism", "maelstrom"]);
});
check("Atreia goes by that list too, whichever side it has and whatever its colours are", () => {
  for (const preset of ["daeva", "elyos", "asmodian"]) for (const colours of [{}, { [preset]: Array(5).fill("#010101") }]) assert.equal(looks.bright(at("atreia", preset, { colours }), scenes), true, preset);
  assert.equal(looks.bright(at("horizon", "rose"), scenes), false, "a colour scene by its palette, as before");
});
check("a pond saved with its first colours still has them, though another preset comes first now", () => {
  const pond = scenes.find((s) => s.id === "pond");
  assert.deepEqual(pond.presets.slice(0, 2).map((p) => p.id), ["blaze", "koi"]);
  const own = ["#ffffff", "#ee1122", null, "#123456", "#010203", "#abcdef"];
  // As they were saved: no preset said, for there was only one.
  const l = looks.settle({ scene: "pond", presets: {}, colours: { koi: own } }, scenes);
  assert.deepEqual([l.presets, l.colours], [{ pond: "koi" }, { koi: own }]);
  const o = looks.engineOptions(l, scenes, false);
  assert.deepEqual([o.scene, o.preset, o.colours], ["pond", "koi", { koi: own }]);
  assert.deepEqual(looks.settle(l, scenes), l);
  // Taken back, it stays on that preset; the other one picked is the other one.
  assert.equal(looks.presetOf(looks.changed(l, { colours: null }, scenes), pond).id, "koi");
  const other = looks.changed(l, { preset: "blaze" }, scenes);
  assert.deepEqual([looks.presetOf(other, pond).id, other.colours], ["blaze", { koi: own }]);
  assert.equal(looks.presetOf(looks.settle(other, scenes), pond).id, "blaze");
  // With none of your own it's the first, and so it is where the first has some.
  assert.equal(looks.presetOf(looks.settle({ scene: "pond" }, scenes), pond).id, "blaze");
  assert.deepEqual(looks.settle({ scene: "pond", colours: { koi: own, blaze: own } }, scenes).presets, {});
  assert.deepEqual(looks.settle({ colours: { rose: own.slice(0, 5) } }, scenes).presets, {});
});
check("the pond's own look: an orange accent on an indigo ground, its preset's to the digit", () => {
  const l = at("pond", "blaze");
  const pond = scenes.find((s) => s.id === "pond");
  const c = looks.colours(l, scenes, pond.presets[0].accents, saved);
  assert.deepEqual([c.acc, c.base], ["#fe6700", "#001d29"]);
});
check("a change is that change alone", () => {
  let l = looks.settle(null, scenes);
  l = looks.changed(l, { scene: "horizon", preset: "aurora" }, scenes);
  assert.deepEqual(l, { ...first, scene: "horizon", presets: { horizon: "aurora" } });
  l = looks.changed(l, { scene: "eclipse" }, scenes);
  l = looks.changed(l, { style: "dither" }, scenes);
  assert.deepEqual(l.styles, { artwork: "dither", colour: "dither", pond: "clean" });
  l = looks.changed(l, { scene: "horizon" }, scenes);
  assert.equal(looks.presetOf(l, horizon).id, "aurora", "back on the preset it had");
  assert.equal(looks.presetOf(looks.settle(null, scenes), horizon).id, "rose", "never picked: its first");
  assert.equal(looks.changed(l, { scene: "gone" }, scenes).scene, "flare");
});
check("what a newer version saved stays through a change made by this one", () => {
  const newer = { ...first, scene: "garden-2", presets: { "garden-2": "dusk", horizon: "solar" }, colours: { dusk: ["#112233"], rose: [null, "#445566", null, null, null] } };
  const l = looks.settle(newer, scenes);
  assert.equal(l.scene, "flare", "shown as the first");
  const out = looks.saving(newer, looks.changed(l, { motion: "still" }, scenes), scenes);
  assert.deepEqual(out, { ...newer, motion: "still" });
  assert.equal(looks.saving(newer, looks.changed(l, { scene: "horizon" }, scenes), scenes).scene, "horizon", "another one picked is that one");
  assert.deepEqual(looks.saving(newer, looks.changed(looks.changed(l, { scene: "horizon", preset: "rose" }, scenes), { colours: null }, scenes), scenes).colours, { dusk: ["#112233"] });
});
check("the style is the artworks', the pond's or the other scenes'", () => {
  const l = looks.settle({ styles: { artwork: "clean", colour: "dither" } }, scenes);
  assert.equal(looks.engineOptions({ ...l, scene: "eclipse" }, scenes, false).style, "clean");
  assert.equal(looks.engineOptions({ ...l, scene: "horizon" }, scenes, false).style, "dither");
  assert.equal(looks.engineOptions({ ...l, scene: "current" }, scenes, false).style, "dither");
  for (const s of scenes.filter((x) => x.kind === "generated")) assert.equal(looks.engineOptions({ ...l, scene: s.id }, scenes, false).style, "dither");
});
check("the pond starts Clean, in a look from before it had a style too, and then it's yours", () => {
  const style = (l) => looks.engineOptions(l, scenes, false).style;
  // As it was saved then, with Dither for every drawn scene, chosen or not; and with junk for it.
  for (const styles of [{ artwork: "clean", colour: "dither" }, { artwork: "dither", colour: "dither" }, { artwork: "clean", colour: "dither", pond: "pixel" }, undefined, null]) {
    const l = looks.settle({ scene: "pond", presets: { pond: "blaze" }, styles }, scenes);
    assert.deepEqual([style(l), l.styles.pond, l.styles.colour], ["clean", "clean", "dither"], JSON.stringify(styles));
  }
  const l = looks.settle({ scene: "pond", styles: { artwork: "clean", colour: "dither" } }, scenes);
  const own = looks.changed(l, { style: "dither" }, scenes);
  assert.deepEqual(own.styles, { artwork: "clean", colour: "dither", pond: "dither" }, "the pond's alone");
  // Saved and read again it holds, and changing another's leaves it.
  const back = looks.settle(JSON.parse(JSON.stringify(looks.saving(null, own, scenes))), scenes);
  assert.equal(style(back), "dither");
  const other = looks.changed(looks.changed(back, { scene: "horizon" }, scenes), { style: "clean" }, scenes);
  assert.deepEqual(other.styles, { artwork: "clean", colour: "clean", pond: "dither" });
  assert.equal(style(looks.changed(other, { scene: "pond" }, scenes)), "dither");
});
check("a guild's preset and each of Atreia's alone have a house, and its crest and emblem are on until you leave them out", () => {
  const houses = scenes.flatMap((s) => (s.presets || [{}]).map((p) => [s.id, p.id, looks.house(at(s.id, p.id), scenes)])).filter(([, , house]) => house);
  assert.deepEqual(houses, [["atreia", "daeva", "daeva"], ["atreia", "elyos", "elyos"], ["atreia", "asmodian", "asmodian"], ["horizon", "tier1", "tier1"]]);
  assert.equal(looks.house(at("atreia"), scenes), "daeva", "never picked: its first");
  // Picked last in Horizon, with another scene on, or the overlay's colours: none.
  for (const scene of ["flare", looks.MATCH]) assert.equal(looks.house(looks.changed(at("horizon", "tier1"), { scene }, scenes), scenes), null);
  // (A look from before there were any has both; what isn't a yes or no is one as at first.)
  for (const was of [{}, { crest: null, emblem: "off" }, { crest: 0, emblem: [] }]) assert.deepEqual([looks.settle(was, scenes).crest, looks.settle(was, scenes).emblem], [true, true]);
  const l = looks.changed(at("horizon", "tier1"), { crest: false }, scenes);
  assert.deepEqual([l.crest, l.emblem], [false, true], "each alone");
  // Kept through other scenes, saved and read again, and no matter of the engine's.
  const back = looks.settle(JSON.parse(JSON.stringify(looks.saving(null, looks.changed(l, { scene: "flare" }, scenes), scenes))), scenes);
  assert.deepEqual([back.scene, back.crest, back.emblem], ["flare", false, true]);
  assert.deepEqual(looks.engineOptions(l, scenes, false), looks.engineOptions(at("horizon", "tier1"), scenes, false));
  assert.equal(looks.changed(back, { crest: true }, scenes).crest, true);
});
check("the preset a scene had before the one with a tile of its own is kept with the look, while that one's on", () => {
  assert.deepEqual(looks.APART, { tier1: "horizon" });
  const again = (l, kept = null) => looks.settle(JSON.parse(JSON.stringify(looks.saving(kept, l, scenes))), scenes);
  const before = (l) => (looks.presetBefore(l, horizon) || {}).id;
  const l = looks.changed(at("horizon", "solar"), { preset: "tier1" }, scenes);
  assert.deepEqual(l.presets, { horizon: "tier1", "horizon-before": "solar" });
  // In another day's launcher, by way of another scene, and with Tier 1 picked once more.
  assert.equal(before(again(l)), "solar");
  assert.equal(before(again(looks.changed(l, { scene: "flare" }, scenes))), "solar");
  assert.equal(before(looks.changed(l, { preset: "tier1" }, scenes)), "solar");
  // It goes with it, in the file too.
  const back = looks.changed(l, { preset: "solar" }, scenes);
  assert.deepEqual([back.presets, again(back, l).presets], [{ horizon: "solar" }, { horizon: "solar" }]);
  // None said, or none there is: nothing. (And colours of its own with no preset said at all.)
  for (const presets of [{ horizon: "tier1" }, { horizon: "tier1", "horizon-before": "gone" }, { horizon: "tier1", "horizon-before": "tier1" }]) assert.equal(before(looks.settle({ scene: "horizon", presets }, scenes)), undefined);
  assert.deepEqual(looks.settle({ scene: "horizon", colours: { tier1: [null, "#30a0ff"] } }, scenes).presets, { horizon: "tier1" });
  // No matter of another scene's.
  assert.deepEqual(looks.changed(at("atreia", "elyos"), { preset: "asmodian" }, scenes).presets, { atreia: "asmodian" });
});
check("a PC that asks for no motion gets none, whatever's chosen", () => {
  assert.equal(looks.engineOptions(at("horizon", "rose", { motion: "full" }), scenes, true).motion, "still");
});
check("a colour picked is its preset's alone, and goes when it's the preset's own again", () => {
  const l = at("horizon", "rose");
  const one = looks.changed(l, { colours: looks.picking(l, rose, 1, "#00FF00") }, scenes);
  assert.deepEqual(one.colours, { rose: [null, "#00ff00", null, null, null] });
  assert.deepEqual(l.colours, {}, "the look before isn't changed");
  assert.equal(looks.palette(one, horizon.presets[1]).changed, false);
  assert.deepEqual(looks.changed(one, { colours: looks.picking(one, rose, 1, rose.colours[1]) }, scenes).colours, {}, "the preset again");
  assert.deepEqual(looks.changed(one, { colours: null }, scenes).colours, {});
  assert.deepEqual(looks.engineOptions(one, scenes, false).colours, { rose: [null, "#00ff00", null, null, null] });
  // Put back, the engine is told to forget it.
  assert.deepEqual(looks.engineOptions(l, scenes, false).colours, { rose: [null, null, null, null, null] });
});
check("a light ground is drawn dark in its own hue, and shown as picked", () => {
  const l = looks.changed(at("horizon", "rose"), { colours: looks.picking(at("horizon", "rose"), rose, 4, "#fff0d0") }, scenes);
  const p = looks.palette(l, rose);
  assert.equal(p.picked[4], "#fff0d0");
  assert.equal(p.held, true);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(p.drawn[4].slice(i, i + 2), 16));
  assert.ok(r >= g && g >= b, `${p.drawn[4]} keeps its hue`);
  assert.ok(looks.contrast("#ffffff", p.drawn[4]) > 16, `${looks.contrast("#ffffff", p.drawn[4])}`);
  assert.equal(looks.engineOptions(l, scenes, false).colours.rose[4], p.drawn[4]);
  assert.equal(looks.colours(l, scenes, { acc: "#b8a8ff", acc2: "#ffb072" }, saved).base, p.drawn[4]);
});
check("no preset's own ground needs that", () => {
  for (const s of scenes) for (const p of s.presets || []) assert.equal(looks.palette(at(s.id, p.id), p).held, false, p.id);
});
check("the pages keep your font, its size and the class colours, and take the rest from the scene", () => {
  const l = at("horizon", "rose");
  const c = looks.colours(l, scenes, { acc: "#ee679a", acc2: "#dca4ba" }, saved);
  const a = looks.pageAppearance(saved, l, scenes, c);
  for (const k of ["font", "font_size", "class_palette", "row_style", "bar_color", "highlight"]) assert.deepEqual(a[k], saved[k], k);
  assert.deepEqual([a.theme, a.backdrop, a.background_color, a.accent_color, a.fill_color, a.text_color, a.text_opacity, a.text_edge], ["night", "tinted", "#070507", "#dca4ba", "#ee679a", "#ffffff", 100, "theme"]);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(saved).sort(), "no field more or less");
  assert.equal(saved.theme, "scarlet", "the saved one isn't changed");
});
check("the matching scene is the overlay's own look, dark whatever it is", () => {
  const l = at(looks.MATCH);
  assert.deepEqual(looks.engineOptions(l, scenes, false), { scene: "none", motion: "still" });
  const light = { ...saved, theme: "seafoam-light", background_color: "theme", text_color: "#26417e", accent_color: "theme" };
  const a = looks.pageAppearance(light, l, scenes, null);
  assert.deepEqual([a.theme, a.background_color, a.font], ["seafoam", "#0c1821", "Georgia"]);
  assert.ok(looks.contrast(a.text_color, a.background_color) > 4.5);
  assert.ok(looks.contrast(looks.pageAppearance(saved, l, scenes, null).background_color, "#ffffff") > 16, "a white background of your own");
  for (const theme of ["nonsense", "#00ff00", "#000000", ...Object.keys(looks.THEMES), "seafoam-light"]) {
    const c = looks.colours(l, scenes, null, { ...light, theme });
    for (const k of ["acc", "acc2", "base", "ink"]) assert.match(c[k], hex, `${theme} ${k}`);
    assert.ok(looks.contrast(c.acc2, c.base) > 4.5, `${theme}: labels ${looks.contrast(c.acc2, c.base)}`);
    assert.ok(looks.contrast(c.acc, c.ink) > 4.5, `${theme}: the text on its fills ${looks.contrast(c.acc, c.ink)}`);
    assert.ok(looks.contrast(c.acc, c.base) > 3, `${theme}: its fills ${looks.contrast(c.acc, c.base)}`);
  }
});
check("its colours are theme.css's and window.css's", () => {
  const css = read("theme.css");
  const windows = read("window.css");
  const night = windows.match(/--win-rgb: ([\d, ]+);/)[1];
  for (const [name, [accent, numbers, fill, base]] of Object.entries(looks.THEMES)) {
    const block = css.match(new RegExp(`\\[data-theme="${name}"\\] \\{([^}]*)\\}`))[1];
    const v = (k) => (block.match(new RegExp(`--${k}: (#[0-9a-f]{6})`)) || [])[1];
    assert.deepEqual([accent, numbers, fill], [v("accent"), v("accent-2"), v("accent-fill") || v("accent")], name);
    const win = (windows.match(new RegExp(`data-theme="${name}"\\] \\{ --win-rgb: ([\\d, ]+);`)) || [])[1] || night;
    assert.equal(base, `#${win.split(", ").map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`, `${name}'s ground`);
  }
});
check("every theme the app knows is in the pages too: its colours, its tile, its text's colour and the scene that matches it", () => {
  const css = read("theme.css");
  const known = [...readFileSync(new URL("../src/store.rs", import.meta.url), "utf8").match(/^pub const THEMES: \[&str; \d+\] = \[([^\]]*)\];/m)[1].matchAll(/"([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(known.length >= 13 && known.includes("tier1"), known.join(" "));
  assert.deepEqual([...read("settings.html").matchAll(/data-theme-choice="([\w-]+)"/g)].map((m) => m[1]), known, "the tiles, in the same order");
  assert.deepEqual([...Object.keys(looks.THEMES), ...theme.LIGHT_THEMES].sort(), [...known].sort());
  for (const name of known) {
    const block = css.match(new RegExp(`\\[data-theme="${name}"\\] \\{([^}]*)\\}`))[1];
    assert.equal(theme.TEXT_THEME[name], (block.match(/--text: (#[0-9a-f]{6});/) || [])[1], `${name}'s text, for its opacity`);
  }
});
check("Tier 1 is gold and crystal blue over midnight, and reads", () => {
  assert.deepEqual(looks.THEMES.tier1, ["#e9bf55", "#7fc4ff", "#e0b043", "#070b18"]);
  const block = read("theme.css").match(/\[data-theme="tier1"\] \{([^}]*)\}/)[1];
  const v = (k) => block.match(new RegExp(`--${k}: ([^;]+);`))[1];
  const [accent, numbers, fill, ground] = looks.THEMES.tier1;
  // The glass over the game is its windows' ground.
  assert.equal(`#${v("tint-rgb").split(", ").map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`, ground);
  for (const c of [v("text"), accent, numbers]) assert.ok(looks.contrast(c, ground) >= 7, `${c} ${looks.contrast(c, ground)}`);
  assert.ok(looks.contrast(v("ink"), fill) >= 7, `${looks.contrast(v("ink"), fill)}`);
  // On rows filled under their numbers those are paler, and from the same crystal blue.
  const rows = read("style.css").match(/^\[data-theme="tier1"\]:is\(([^)]*)\):not\(\[data-own~="numbers"\], \[data-amount="quiet"\]\) #rows \.row \{ --accent-2: color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, var\(--text\)\); \}$/m);
  assert.deepEqual([[...rows[1].matchAll(/data-row-style="(\w+)"/g)].map((m) => m[1]), rows[2]], [["fill", "cards", "podium", "tiles"], numbers]);
  assert.ok(Number(rows[3]) <= 40, rows[3]);
});
check("the launcher in Tier 1's colours has both its hues, till the player picks a fill or an accent", () => {
  const block = read("theme.css").match(/\[data-theme="tier1"\] \{([^}]*)\}/)[1];
  const plain = { ...saved, theme: "tier1", background_color: "theme", accent_color: "theme", fill_color: "theme" };
  const of = (change) => looks.colours(at(looks.MATCH), scenes, null, { ...plain, ...change });
  const c = of({});
  assert.deepEqual(c, { acc: "#e0b043", acc2: "#7fc4ff", base: "#070b18", ink: block.match(/--ink: (#[0-9a-f]{6});/)[1], glow: "#2f7fe0" });
  assert.ok(looks.matchTile(c).includes("#2f7fe0"));
  const own = of({ fill_color: "#33cc88", accent_color: "#ffcc88" });
  assert.deepEqual([own.acc, own.acc2, own.glow, own.ink], ["#33cc88", "#ffcc88", "#33cc88", theme.inkOn("#33cc88")]);
  // Any other theme's light is its fill.
  const night = of({ theme: "night" });
  assert.deepEqual([night.acc2, night.glow], ["#c397d8", night.acc]);
});

check("Atreia's three overlay themes are the design's, and in the launcher each has both its hues and reads", () => {
  const css = read("theme.css");
  const plain = { ...saved, background_color: "theme", accent_color: "theme", fill_color: "theme" };
  const want = { elyos: ["#eedba8", "#86e6ea", "#061b24", "#3a8aa6"], asmodian: ["#6f42dc", "#ffa0e6", "#0b0616", "#6f42dc"], daeva: ["#d6def5", "#b3cfff", "#0d1122", "#5f6fb4"] };
  for (const [name, [acc, acc2, base, glow]] of Object.entries(want)) {
    const v = (k) => css.match(new RegExp(`\\[data-theme="${name}"\\] \\{([^}]*)\\}`))[1].match(new RegExp(`--${k}: (#[0-9a-f]{6});`))[1];
    const c = looks.colours(at(looks.MATCH), scenes, null, { ...plain, theme: name });
    assert.deepEqual(c, { acc, acc2, base, ink: v("ink"), glow }, name);
    for (const text of [v("text"), v("accent"), v("accent-2")]) assert.ok(looks.contrast(text, base) >= 7, `${name} ${text} ${looks.contrast(text, base)}`);
    assert.ok(looks.contrast(c.ink, c.acc) >= 4.5 && looks.contrast(c.acc, base) >= 3, name);
    // (A fill of the player's own has nothing of the theme's with it.)
    const own = looks.colours(at(looks.MATCH), scenes, null, { ...plain, theme: name, fill_color: "#33cc88" });
    assert.deepEqual([own.acc, own.glow, own.ink], ["#33cc88", "#33cc88", theme.inkOn("#33cc88")]);
  }
});

// Every scene there is, by the engine's own accents. The least a page's glass leaves behind
// its text is the panel over the lightest 1% of the scene; #3a3b44 is the lightest that came
// to over all of them (check/contrast.py; jade).
check("every scene's text reads: on its fills, its labels, its headings and its numbers", () => {
  const { parts } = createRequire(import.meta.url)(process.env.SCENE || decodeURIComponent(new URL("scene.js", ui).pathname.replace(/^\/(\w:)/, "$1")));
  const poor = [];
  for (const s of scenes) {
    for (const p of s.presets || [null]) {
      const l = at(s.id, p && p.id);
      const accents = parts.accentsOf({ ...looks.engineOptions(l, scenes, false), colours: {} });
      const c = looks.colours(l, scenes, accents, saved);
      const a = looks.pageAppearance(saved, l, scenes, c);
      const name = p ? p.id : s.id;
      const row = { ink: looks.contrast(c.acc, c.ink), label: looks.contrast(c.acc2, c.base), heading: looks.contrast(theme.readable(a.accent_color), c.base), number: looks.contrast(theme.readable(a.number_color), c.base), fill: looks.contrast(c.acc, c.base) };
      if (process.env.SHOW) console.log(`     ${name.padEnd(10)} acc ${c.acc} acc2 ${c.acc2} numbers ${a.number_color} ink ${c.ink}`, Object.entries(row).map(([k, v]) => `${k} ${v.toFixed(1)}`).join("  "), looks.bright(l, scenes) ? "bright" : "");
      if (row.ink < 4.5 || row.label < 7 || row.heading < 7 || row.number < 7 || row.fill < 3) poor.push(`${name} ${JSON.stringify(row)}`);
      for (const k of ["accent_color", "number_color", "fill_color", "background_color"]) assert.match(a[k], hex, `${name} ${k}`);
    }
  }
  assert.deepEqual(poor, []);
});
check("every preset has a picker's name for each colour and a tile", () => {
  for (const s of scenes) for (const p of s.presets || []) {
    assert.equal(looks.labels(p).length, p.colours.length, p.id);
    assert.match(looks.presetTile(at(s.id, p.id), s, p), /gradient\(/);
  }
});
check("the pond's tiles show each preset's own fish, in its colours", () => {
  const pond = scenes.find((s) => s.id === "pond");
  const drawn = (l, p) => decodeURIComponent(looks.presetTile(l, pond, p).match(/^url\("data:image\/svg\+xml,([^"]+)"\) center \/ cover, radial-gradient\(/)[1]);
  const [orange, white] = pond.presets.slice(0, 2).map((p) => {
    const text = drawn(at("pond", p.id), p);
    for (const i of [0, 1, 2]) assert.ok(text.includes(p.colours[i]), `${p.id} ${p.colours[i]}`);
    // (How many of the two are light ones with patches.)
    return text.split("<ellipse").length - 1;
  });
  assert.deepEqual([orange, white], [0, 6]);
  const own = [null, "#00ff00", null, null, null, null];
  const green = looks.settle({ scene: "pond", presets: { pond: "blaze" }, colours: { blaze: own } }, scenes);
  assert.ok(drawn(green, pond.presets[0]).includes("#00ff00"));
  // Those with a school of their own: a body a fish (up to three), every colour a real one, no two
  // of the tiles alike, and a colour picked shows on them.
  const seen = new Set();
  for (const p of pond.presets.filter((x) => x.tile)) {
    const text = drawn(at("pond", p.id), p);
    assert.equal(text.split("<g transform").length - 1, p.tile.fish.length, p.id);
    assert.ok(p.tile.fish.length >= 1 && p.tile.fish.length <= 3);
    for (const [, c] of text.matchAll(/fill="([^"]*)"/g)) assert.match(c, hex, p.id);
    if (p.tile.sign) assert.match(text, /^<svg[^>]*><path d="M/, `${p.id}: ${p.tile.sign[0]} is a sign there is`);
    seen.add(text);
    const mine = looks.settle({ scene: "pond", presets: { pond: p.id }, colours: { [p.id]: ["#00ff00", "#00ff01", "#00ff02", null, null, "#00ff05"] } }, scenes);
    assert.notEqual(drawn(mine, p), text, p.id);
  }
  assert.ok(seen.size >= 1 && seen.size === pond.presets.filter((x) => x.tile).length);
});

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
