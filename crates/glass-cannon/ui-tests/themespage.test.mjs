// The launcher's Themes page (ui/themes.js, with skin.js and looks.js), run around a stand-in
// for the app and one for the scene's engine (shellpage.mjs):
// node crates/glass-cannon/ui-tests/themespage.test.mjs (exits non-zero on a failure).
//
// What it holds it to: every scene there is, a guild's preset and one that matches the overlay,
// as one choice; a preset and colours only where a scene has them; the sides of a picture; a colour being dragged drawn at once and
// saved now and then; the guard on a light Base; a style each for the artworks and the rest;
// what can't be chosen is off; and the two small pictures only while the page is seen.

import assert from "node:assert/strict";
import { APPEARANCE, SCENES, launcher, run } from "./shellpage.mjs";

const on = async (more = {}) => {
  const p = await launcher({ up: true, ...more });
  await p.go("themes");
  p.calls.length = 0;
  return Object.assign(p, {
    pick: (group, value) => p.click(p.$(group).querySelector(`[data-value="${value}"]`)),
    chosen: (group) => p.$(group).querySelectorAll('[aria-checked="true"]').map((b) => b.dataset.value),
    inputs: () => p.$("th-pickers").querySelectorAll("input"),
    saved: () => p.sent("set_launcher_look").map((a) => a.look),
    type(input, value) { input.value = value; input.fire("input"); },
  });
};

await run({
  async "every scene, and the overlay's, is one choice in four rows under their own headings"() {
    const p = await on();
    const ids = ["th-artwork", "th-generated", "th-themed", "th-plain"];
    const rows = Object.fromEntries(ids.map((id) => [id, p.$(id).querySelectorAll("[role=radio]").map((b) => b.dataset.value)]));
    assert.deepEqual(rows, {
      "th-artwork": ["eclipse", "bloom", "glimmer", "koimaple", "lantern", "cranes", "deer", "koilotus", "peacock", "tiger", "wisteria"],
      "th-generated": ["flare", "ember", "prism", "dawn", "drift", "maelstrom", "halo", "mirror", "horizon", "current"],
      "th-themed": ["pond", "tier1", "atreia"],
      "th-plain": ["overlay"],
    });
    assert.deepEqual(ids.flatMap((id) => rows[id]).filter((id) => !["tier1", "overlay"].includes(id)).sort(), SCENES.map((s) => s.id).sort(), "every scene there is, once");
    assert.deepEqual(p.$("th-scenes").querySelectorAll("h3").map((h) => h.textContent), ["Artwork", "Generated", "Themed", "Plain"]);
    assert.deepEqual(p.$("th-themed").querySelectorAll(".th-name").map((n) => n.textContent), ["Pond", "Tier 1", "Atreia"]);
    // The first look: Flare, dithered finely and moving.
    assert.deepEqual(["th-scenes", "th-styles", "th-scale", "th-motion"].flatMap(p.chosen), ["flare", "dither", "fine", "full"]);
    for (const s of SCENES) {
      await p.pick("th-scenes", s.id);
      assert.deepEqual([p.chosen("th-scenes"), p.engine.options.scene], [[s.id], s.id]);
      assert.equal(p.$("th-palette").hidden, !s.presets, s.id);
      if (s.presets) assert.deepEqual(p.$("th-presets").querySelectorAll("[role=radio]").map((b) => b.dataset.value), s.presets.map((x) => x.id).filter((id) => id !== "tier1"), s.id);
    }
    assert.equal(p.saved().length, SCENES.length);
  },

  async "the artworks' tiles are their small copies, asked for once, when the page is first seen"() {
    const p = await launcher({ up: true });
    const all = () => p.$("th-scenes").querySelectorAll("img");
    assert.deepEqual(all().map((i) => [!!i.src, i.decoding]), all().map(() => [false, "async"]), "nothing yet");
    await p.go("themes");
    const files = [...SCENES.filter((s) => s.kind === "artwork" && !s.presets).map((s) => `art/tiles/${s.id}.jpg`), "art/atreia/tile.jpg"];
    assert.deepEqual(all().map((i) => i.src), files);
    // And not again the next time.
    for (const i of all()) i.src += "?had";
    await p.go("home");
    await p.go("themes");
    assert.deepEqual(all().map((i) => i.src), files.map((f) => `${f}?had`));
  },

  async "it asks nothing of the app"() {
    const p = await on();
    await p.wait(2000);
    assert.deepEqual([...new Set(p.asked())], ["launcher_state"], "the menu's card alone does");
  },

  async "each group is one stop of the Tab key, and the arrows choose along it"() {
    const p = await on();
    await p.pick("th-scenes", "horizon");
    for (const id of ["th-scenes", "th-presets", "th-styles", "th-motion", "th-scale"]) assert.equal(p.$(id).querySelectorAll("[role=radio]").filter((b) => b.tabIndex === 0).length, 1, id);
    p.$("th-scenes").querySelector('[data-value="horizon"]').focus();
    await p.key(null, "ArrowRight");
    assert.equal(p.engine.options.scene, "current");
    await p.key(null, "ArrowLeft");
    await p.key(null, "ArrowLeft");
    assert.equal(p.engine.options.scene, "mirror");
    // From row to row, and a guild's preset is a stop like any scene.
    const both = () => [p.engine.options.scene, p.engine.options.preset];
    p.$("th-scenes").querySelector('[data-value="current"]').focus();
    await p.key(null, "ArrowRight");
    assert.equal(p.engine.options.scene, "pond", "through the rows, one into the next");
    await p.key(null, "ArrowRight");
    assert.deepEqual(both(), ["horizon", "tier1"]);
    await p.key(null, "ArrowRight");
    assert.deepEqual(both(), ["atreia", "daeva"]);
    await p.key(null, "End");
    assert.equal(p.engine.options.scene, "none");
    await p.key(null, "Home");
    assert.equal(p.engine.options.scene, "eclipse");
    // And along all the artworks, one press each, to the first generated scene.
    const row = ["eclipse"];
    while (row.length < 12) {
      await p.key(null, "ArrowRight");
      row.push(p.engine.options.scene);
    }
    assert.deepEqual(row, ["eclipse", "bloom", "glimmer", "koimaple", "lantern", "cranes", "deer", "koilotus", "peacock", "tiger", "wisteria", "flare"]);
    assert.equal(p.app.page, "themes");
  },

  async "a scene comes back on the preset it had, with its own names at the pickers"() {
    const p = await on();
    await p.pick("th-scenes", "current");
    await p.pick("th-presets", "ash");
    assert.deepEqual(p.$("th-pickers").querySelectorAll("label").map((l) => l.textContent), ["Glow", "Accent", "Cloud", "Shade", "Base"]);
    await p.pick("th-scenes", "pond");
    assert.equal(p.$("th-preset-row").hidden, false);
    const ponds = p.$("th-presets").querySelectorAll("[role=radio]").map((b) => b.dataset.value);
    assert.deepEqual(ponds, SCENES.find((s) => s.id === "pond").presets.map((x) => x.id));
    assert.deepEqual(ponds.slice(0, 3), ["blaze", "koi", "goldenlotus"], "the orange fish, the first ones, and those after the owner's pictures");
    assert.deepEqual([p.chosen("th-presets"), p.engine.options.preset], [["blaze"], "blaze"]);
    assert.deepEqual(p.$("th-pickers").querySelectorAll("label").map((l) => l.textContent), ["Koi light", "Koi bright", "Lily pads", "Water", "Depth", "Flowers"]);
    // Another with names of its own for its six, and every one has a tile.
    await p.pick("th-presets", "goldenlotus");
    assert.equal(p.engine.options.preset, "goldenlotus");
    assert.deepEqual(p.$("th-pickers").querySelectorAll("label").map((l) => l.textContent), ["Light on the koi", "Koi", "Lily pads", "Water", "Depth", "Lotus"]);
    for (const b of p.$("th-presets").querySelectorAll("[role=radio]")) assert.match(b.querySelector(".th-tile").style.background, /^url\("data:image\/svg\+xml,.+gradient\(/, b.dataset.value);
    await p.pick("th-scenes", "current");
    assert.deepEqual([p.chosen("th-presets"), p.engine.options.preset], [["ash"], "ash"]);
  },

  async "a colour being dragged is drawn at once and saved now and then, and its input stays"() {
    const p = await on();
    await p.pick("th-scenes", "horizon");
    p.calls.length = 0;
    const input = p.inputs()[1];
    for (let i = 0; i < 20; i++) {
      p.type(input, `#10${(16 + i).toString(16)}ff`);
      assert.equal(p.engine.options.colours.rose[1], input.value);
      await p.wait(50);
    }
    assert.ok(p.saved().length >= 2 && p.saved().length <= 4, `${p.saved().length} saves`);
    input.fire("change");
    assert.deepEqual(p.saved().at(-1).colours, { rose: [null, "#1023ff", null, null, null] });
    assert.equal(p.inputs()[1], input, "made again, its picker would close");
    assert.equal(p.$("th-reset").disabled, false);
    // Another preset has its own, and Reset takes this one's back.
    await p.pick("th-presets", "solar");
    assert.ok(p.$("th-reset").disabled);
    await p.pick("th-presets", "rose");
    assert.equal(p.inputs()[1].value, "#1023ff");
    await p.click("th-reset");
    assert.deepEqual([p.saved().at(-1).colours, p.inputs()[1].value, p.engine.options.colours.rose, p.$("th-reset").disabled], [{}, "#ee679a", [null, null, null, null, null], true]);
  },

  async "a colour still in its picker as the window goes is kept"() {
    const p = await on();
    await p.pick("th-scenes", "horizon");
    p.calls.length = 0;
    p.type(p.inputs()[0], "#abcdef");
    await p.tell({ up: false });
    assert.deepEqual(p.saved().map((l) => l.colours), [{ rose: ["#abcdef", null, null, null, null] }]);
  },

  async "a light Base is drawn dark, and said so, and the picker keeps it as picked"() {
    const p = await on();
    await p.pick("th-scenes", "horizon");
    assert.ok(p.$("th-held").hidden);
    const base = p.inputs()[4];
    p.type(base, "#fff0d0");
    base.fire("change");
    const drawn = p.engine.options.colours.rose[4];
    const light = [1, 3, 5].map((i) => parseInt(drawn.slice(i, i + 2), 16));
    assert.ok(Math.max(...light) < 0x24, `${drawn} is dark`);
    assert.deepEqual([p.$("th-held").hidden, base.value, p.root.props["--ground"], p.saved().at(-1).colours.rose[4]], [false, "#fff0d0", drawn, "#fff0d0"]);
    assert.match(p.$("th-held").textContent, /^Your Base is drawn darker/);
    await p.click("th-reset");
    assert.ok(p.$("th-held").hidden);
    // By the name the scene shows it under: the Pond's is Depth.
    await p.pick("th-scenes", "pond");
    p.type(p.inputs()[4], "#fff0d0");
    const label = p.$("th-pickers").querySelectorAll("label")[4].textContent;
    assert.deepEqual([label, p.$("th-held").hidden, p.$("th-held").textContent.split(" is ")[0]], ["Depth", false, "Your Depth"]);
  },

  async "the artworks have a style of their own, and the cells are Dither's alone"() {
    const p = await on();
    const scale = () => p.$("th-scale").querySelectorAll("[role=radio]").map((b) => b.disabled);
    await p.pick("th-scenes", "eclipse");
    assert.deepEqual([p.chosen("th-styles"), p.engine.options.style, scale()], [["clean"], "clean", [true, true, true]]);
    await p.pick("th-scenes", "horizon");
    assert.deepEqual([p.chosen("th-styles"), p.engine.options.style, scale()], [["dither"], "dither", [false, false, false]]);
    await p.pick("th-scale", "chunky");
    await p.pick("th-styles", "clean");
    await p.pick("th-scenes", "flare");
    assert.equal(p.engine.options.style, "clean", "the generated scenes go by the colour ones'");
    await p.pick("th-scenes", "eclipse");
    await p.pick("th-styles", "dither");
    assert.deepEqual([p.engine.options.style, p.engine.options.scale, p.saved().at(-1).styles], ["dither", "chunky", { artwork: "dither", colour: "clean", pond: "clean" }]);
    for (const m of ["subtle", "still", "full"]) {
      await p.pick("th-motion", m);
      assert.equal(p.engine.options.motion, m);
    }
  },

  async "the pond has a style of its own, Clean until another is chosen, and the control shows and sets that one"() {
    // A look saved before it had one, on the pond, dithered like the other drawn scenes.
    const p = await on({ look: { scene: "pond", presets: { pond: "koi" }, styles: { artwork: "clean", colour: "dither" } } });
    const says = () => p.$("th-style-for").textContent;
    assert.deepEqual([p.chosen("th-styles"), p.engine.options.style, says()], [["clean"], "clean", "for the pond"]);
    assert.ok(p.$("th-scale").querySelectorAll("[role=radio]").every((b) => b.disabled));
    await p.pick("th-scenes", "horizon");
    assert.deepEqual([p.chosen("th-styles"), p.engine.options.style, says()], [["dither"], "dither", "for the generated scenes and Tier 1"]);
    await p.pick("th-scenes", "pond");
    await p.pick("th-styles", "dither");
    assert.deepEqual([p.chosen("th-styles"), p.engine.options.style, p.saved().at(-1).styles], [["dither"], "dither", { artwork: "clean", colour: "dither", pond: "dither" }]);
    // The others don't go by it, nor it by them; every preset of the pond does.
    await p.pick("th-scenes", "horizon");
    await p.pick("th-styles", "clean");
    await p.pick("th-scenes", "pond");
    await p.pick("th-presets", "goldenlotus");
    assert.deepEqual([p.chosen("th-styles"), p.engine.options.style], [["dither"], "dither"]);
    // And the next time the launcher comes up it's what was chosen.
    const q = await on({ look: p.saved().at(-1) });
    assert.deepEqual([q.chosen("th-scenes"), q.chosen("th-styles"), q.engine.options.style], [["pond"], ["dither"], "dither"]);
    await q.pick("th-scenes", "eclipse");
    assert.deepEqual([q.chosen("th-styles"), q.$("th-style-for").textContent], [["clean"], "for the artworks and Atreia"]);
  },

  async "Tier 1 is a tile of its own: the scene and its preset in one step, and shown as chosen exactly when that's the look"() {
    const p = await on();
    const now = () => [p.chosen("th-scenes"), p.engine.options.scene, p.engine.options.preset];
    const tile = (id) => p.$("th-scenes").querySelector(`[data-value="${id}"] .th-tile`).style.background;
    await p.pick("th-scenes", "horizon");
    await p.pick("th-presets", "solar");
    const solar = tile("horizon");
    assert.ok(!p.$("th-presets").querySelector('[data-value="tier1"]'), "not among the scene's others too");
    assert.equal(p.$("th-presets").querySelectorAll("[role=radio]").length, SCENES.find((s) => s.id === "horizon").presets.length - 1);
    p.calls.length = 0;
    await p.pick("th-scenes", "tier1");
    assert.deepEqual(now(), [["tier1"], "horizon", "tier1"]);
    assert.deepEqual(p.saved().map((l) => [l.scene, l.presets.horizon]), [["horizon", "tier1"]], "saved once");
    // Nothing of the scene's others beside it, its own colours to pick, and the scene's tile as it was.
    assert.deepEqual([p.$("th-palette").hidden, p.$("th-preset-row").hidden, p.$("th-colours-head").hidden, p.inputs().length], [false, true, false, 5]);
    assert.deepEqual([tile("horizon"), tile("tier1") === solar], [solar, false]);
    p.type(p.inputs()[1], "#30a0ff");
    p.inputs()[1].fire("change");
    assert.equal(p.saved().at(-1).colours.tier1[1], "#30a0ff");
    assert.match(tile("tier1"), /#30a0ff/);
    // The scene's tile goes back to the preset it had, by way of another scene or not.
    await p.pick("th-scenes", "horizon");
    assert.deepEqual([now(), p.$("th-preset-row").hidden, p.chosen("th-presets")], [[["horizon"], "horizon", "solar"], false, ["solar"]]);
    await p.pick("th-scenes", "tier1");
    await p.pick("th-scenes", "flare");
    assert.deepEqual([p.chosen("th-scenes"), tile("horizon")], [["flare"], solar]);
    await p.pick("th-scenes", "horizon");
    assert.deepEqual(now(), [["horizon"], "horizon", "solar"]);
    // And in a launcher started anew on Tier 1.
    await p.pick("th-scenes", "tier1");
    const anew = await on({ look: p.saved().at(-1) });
    assert.deepEqual([anew.chosen("th-scenes"), anew.engine.options.preset], [["tier1"], "tier1"]);
    await anew.pick("th-scenes", "horizon");
    assert.deepEqual([anew.chosen("th-scenes"), anew.engine.options.preset], [["horizon"], "solar"]);
    // Saved as it always was: a look from before the tile shows as it, and the scene is then in its first.
    const q = await on({ look: { scene: "horizon", presets: { horizon: "tier1" } } });
    assert.deepEqual([q.chosen("th-scenes"), q.engine.options.preset], [["tier1"], "tier1"]);
    await q.pick("th-scenes", "horizon");
    assert.deepEqual([q.chosen("th-scenes"), q.engine.options.preset], [["horizon"], "rose"]);
    // And one that comes from a setup while the page isn't seen is remembered too.
    await q.go("home");
    await q.emit("launcher-look", { scene: "horizon", presets: { horizon: "violet" } });
    await q.emit("launcher-look", { scene: "horizon", presets: { horizon: "tier1" } });
    await q.go("themes");
    await q.pick("th-scenes", "horizon");
    assert.equal(q.engine.options.preset, "violet");
  },

  async "Atreia is one tile, and its three sides a choice under it, each by its small picture and with no colours to pick"() {
    const p = await on();
    await p.pick("th-scenes", "pond");
    assert.deepEqual([p.$("th-presets-name").textContent, p.$("th-presets").querySelectorAll("img").length], ["Preset", 0]);
    await p.pick("th-scenes", "atreia");
    assert.deepEqual([p.chosen("th-scenes"), p.chosen("th-presets"), p.engine.options.scene, p.engine.options.preset], [["atreia"], ["daeva"], "atreia", "daeva"], "a first pick is the one for both sides");
    assert.deepEqual([p.$("th-palette").hidden, p.$("th-preset-row").hidden, p.$("th-presets-name").textContent], [false, false, "Side"]);
    const chips = p.$("th-presets").querySelectorAll("[role=radio]");
    assert.deepEqual(chips.map((b) => [b.dataset.value, b.textContent, b.querySelector("img").src]), [["daeva", "Daeva", "art/atreia/tile-daeva.jpg"], ["elyos", "Elyos", "art/atreia/tile-elyos.jpg"], ["asmodian", "Asmodian", "art/atreia/tile-asmodian.jpg"]]);
    const none = () => [p.$("th-colours-head").hidden, p.$("th-pickers").hidden, p.inputs().length, p.$("th-held").hidden];
    assert.deepEqual(none(), [true, true, 0, true]);
    await p.pick("th-presets", "asmodian");
    assert.deepEqual([p.chosen("th-scenes"), p.chosen("th-presets"), p.engine.options.preset, none()], [["atreia"], ["asmodian"], "asmodian", [true, true, 0, true]]);
    assert.equal(p.$("th-presets").querySelectorAll("[role=radio]")[0], chips[0], "the chips stay as they were made");
    assert.deepEqual([p.saved().at(-1).scene, p.saved().at(-1).presets.atreia], ["atreia", "asmodian"]);
    // Drawn and moving as the artworks are chosen to be.
    assert.deepEqual([p.$("th-draw").hidden, p.$("th-style-for").textContent, p.chosen("th-styles")], [false, "for the artworks and Atreia", ["clean"]]);
    // Another scene has its colours back, and this one its side.
    await p.pick("th-scenes", "current");
    assert.deepEqual([p.$("th-presets-name").textContent, p.$("th-colours-head").hidden, p.$("th-pickers").hidden, p.inputs().length], ["Preset", false, false, 5]);
    await p.pick("th-scenes", "atreia");
    assert.deepEqual(p.chosen("th-presets"), ["asmodian"]);
    // A faction chosen before there was a third stays the one, from another scene and on a new day.
    const q = await on({ look: { scene: "flare", presets: { atreia: "elyos" } } });
    await q.pick("th-scenes", "atreia");
    assert.deepEqual([q.chosen("th-presets"), q.engine.options.preset], [["elyos"], "elyos"]);
    const anew = await on({ look: q.saved().at(-1) });
    assert.deepEqual([anew.chosen("th-scenes"), anew.chosen("th-presets"), anew.engine.options.preset], [["atreia"], ["elyos"], "elyos"]);
    // The third is kept like the others.
    await q.pick("th-presets", "daeva");
    await q.pick("th-scenes", "pond");
    await q.pick("th-scenes", "atreia");
    assert.deepEqual([q.chosen("th-presets"), q.engine.options.preset], [["daeva"], "daeva"]);
  },

  async "a side's two switches say its sigil, Daeva's as its own and no faction's, and a guild's its crest and emblem"() {
    const p = await on();
    const says = () => [p.$("th-house").hidden, p.$("th-house-name").textContent, ...p.$("th-house").querySelectorAll("label").map((l) => l.textContent.trim())];
    const titles = () => p.$("th-house").querySelectorAll("label").map((l) => l.title);
    const guild = titles();
    await p.pick("th-scenes", "atreia");
    assert.deepEqual(says(), [false, "Daeva look", "Sigil on Home", "Sigil by the name"]);
    for (const t of titles()) assert.ok(/^Daeva's own sigil, .+\. Off: /.test(t) && !/faction|guild|Elyos|Asmodian/.test(t), t);
    await p.pick("th-presets", "elyos");
    assert.deepEqual(says(), [false, "Elyos look", "Sigil on Home", "Sigil by the name"]);
    for (const t of titles()) assert.match(t, /^The Elyos sigil .+\. Off: /);
    await p.pick("th-presets", "asmodian");
    assert.deepEqual(says(), [false, "Asmodian look", "Sigil on Home", "Sigil by the name"]);
    for (const t of titles()) assert.ok(/^The Asmodian sigil /.test(t) && !/guild/.test(t), t);
    await p.click("th-crest");
    assert.deepEqual([p.root.dataset.house, p.root.dataset.crest, p.saved().at(-1).crest], ["asmodian", "off", false]);
    await p.pick("th-scenes", "tier1");
    assert.deepEqual([says(), titles()], [[false, "Tier 1 look", "Crest on Home", "Emblem by the name"], guild], "as the page is written");
  },

  async "a guild's preset has its own two switches, there only while it's the one chosen"() {
    const p = await on();
    // Off to the eye: hidden itself, or in the panel that is.
    const shown = () => !p.$("th-palette").hidden && !p.$("th-house").hidden;
    const now = () => ["house", "crest", "emblem"].map((k) => p.root.dataset[k] ?? null);
    const states = () => ["th-crest", "th-emblem"].map((id) => p.$(id).getAttribute("aria-checked"));
    // (Never by `disabled`: a link put out by it while it's still loading stays out for good.)
    const sheets = () => p.doc.head.querySelectorAll("link").map((l) => (assert.ok(!l.disabled), [l.href, { all: true, "not all": false }[l.media]]));
    assert.deepEqual([shown(), now(), sheets()], [false, [null, null, null], []], "Flare");
    await p.pick("th-scenes", "horizon");
    assert.deepEqual([shown(), now(), sheets()], [false, [null, null, null], []], "Horizon in Rose");
    await p.pick("th-scenes", "tier1");
    assert.deepEqual([shown(), now(), states(), sheets()], [true, ["tier1", null, null], ["true", "true"], [["themes/tier1-launcher.css", true]]]);
    assert.deepEqual([p.$("th-house-name").textContent, p.$("th-house").querySelectorAll("label").map((l) => l.textContent.trim())], ["Tier 1 look", ["Crest on Home", "Emblem by the name"]]);
    // One, the other, and the first again: marked on the page at once, and saved as they are.
    const saved = () => [p.saved().at(-1).crest, p.saved().at(-1).emblem];
    const sent = p.saved().length;
    await p.click("th-crest");
    assert.deepEqual([now(), states(), saved()], [["tier1", "off", null], ["false", "true"], [false, true]]);
    await p.click("th-emblem");
    assert.deepEqual([now(), states(), saved()], [["tier1", "off", "off"], ["false", "false"], [false, false]]);
    await p.click("th-crest");
    assert.deepEqual([now(), states(), saved(), p.saved().length - sent], [["tier1", null, "off"], ["true", "false"], [true, false], 3]);
    // Another look has none of it, and coming back it's as it was left.
    for (const [group, value] of [["th-scenes", "horizon"], ["th-presets", "violet"], ["th-scenes", "flare"], ["th-scenes", "overlay"]]) {
      await p.pick(group, value);
      assert.deepEqual([shown(), now(), sheets()], [false, [null, null, null], [["themes/tier1-launcher.css", false]]], value);
    }
    await p.pick("th-scenes", "tier1");
    assert.deepEqual([shown(), now(), states(), sheets()], [true, ["tier1", null, "off"], ["true", "false"], [["themes/tier1-launcher.css", true]]], "one sheet, in use again");
    // And so the next time the launcher comes up, on Home.
    const q = await launcher({ up: true, look: p.saved().at(-1) });
    assert.deepEqual([q.root.dataset.house, q.root.dataset.crest ?? null, q.root.dataset.emblem], ["tier1", null, "off"]);
  },

  async "matching the overlay is a plain ground in its colours, that nothing is drawn for"() {
    const p = await on();
    await p.pick("th-scenes", "overlay");
    assert.ok(p.$("win").classList.contains("match"));
    assert.deepEqual([p.engine.options.scene, p.engine.resting], ["none", true]);
    assert.deepEqual([p.$("th-draw").hidden, p.$("th-palette").hidden, p.$("th-nothing").hidden], [true, true, false]);
    assert.equal(p.root.props["--ground"], "#101317");
    await p.emit("appearance", { ...APPEARANCE(), theme: "teal" });
    assert.equal(p.root.props["--ground"], "#01161e", "it follows a new theme");
    assert.equal(p.shell.dress({ ...APPEARANCE(), theme: "teal" }).theme, "teal");
    // Started on it, there's no engine at all.
    const q = await launcher({ up: true, look: p.look });
    assert.equal(q.engine, null);
    await q.go("themes");
    await q.click(q.$("th-scenes").querySelector('[data-value="glimmer"]'));
    assert.deepEqual([q.engine.options.scene, q.engine.resting], ["glimmer", false]);
  },

  async "from the plain ground to a scene, with this page not open: it's drawn on a canvas that's there"() {
    const p = await launcher({ up: true });
    await p.emit("launcher-look", { scene: "overlay" });
    assert.equal(p.engine.drawn, false);
    await p.emit("launcher-look", { scene: "horizon" });
    assert.deepEqual([p.engine.options.scene, p.engine.drawn, p.engine.resting], ["horizon", true, false]);
    // And so when the launcher came up on the plain one: the engine is made then.
    const q = await launcher({ up: true, look: { scene: "overlay" } });
    await q.emit("launcher-look", { scene: "horizon" });
    assert.deepEqual([q.engine.options.scene, q.engine.drawn], ["horizon", true]);
  },

  async "a scene that stands still by itself has its reason under the motion"() {
    const p = await on();
    assert.ok(p.$("th-still").hidden);
    p.stats = { ...p.stats, soft: true };
    await p.pick("th-scenes", "horizon");
    assert.deepEqual([p.$("th-still").hidden, /without the graphics card/.test(p.$("th-still").textContent)], [false, true]);
    const q = await on({ reduced: true });
    assert.deepEqual([q.$("th-still").hidden, /^Windows/.test(q.$("th-still").textContent)], [false, true]);
  },

  async "the two small pictures are drawn only while the page is seen"() {
    const p = await on();
    assert.equal([...p.engine.previews].map((v) => v.style).join(), "dither,clean");
    await p.tell({ up: false });
    assert.equal(p.engine.previews.length, 0);
    await p.tell({ up: true });
    assert.equal(p.engine.previews.length, 2);
    await p.go("home");
    assert.equal(p.engine.previews.length, 0);
    await p.go("themes");
    await p.pick("th-scenes", "overlay");
    assert.equal(p.engine.previews.length, 0);
  },

  async "a look put back by a reset or a setup shows here too"() {
    const p = await on();
    await p.emit("launcher-look", { scene: "current", presets: { current: "jade" }, motion: "subtle", styles: { colour: "clean" } });
    assert.deepEqual(["th-scenes", "th-presets", "th-motion", "th-styles"].flatMap(p.chosen), ["current", "jade", "subtle", "clean"]);
    assert.equal(p.saved().length, 0, "and isn't sent back");
  },

  async "a scene this version hasn't got is shown as the first, and stays in the file"() {
    const p = await on({ look: { scene: "garden-2", presets: { "garden-2": "dusk" } } });
    assert.deepEqual(p.chosen("th-scenes"), ["flare"]);
    await p.pick("th-motion", "still");
    assert.deepEqual([p.saved()[0].scene, p.saved()[0].presets, p.saved()[0].motion], ["garden-2", { "garden-2": "dusk" }, "still"]);
  },
});
