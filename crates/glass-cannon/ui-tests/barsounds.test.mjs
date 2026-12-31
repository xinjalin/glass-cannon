// An action bar's sounds (`hear` in ui/actionbar.js, their choices in barsettings.html and
// barsettings.js): node crates/glass-cannon/ui-tests/barsounds.test.mjs (exits non-zero on a
// failure).
//
// The page's whole script runs here, with just enough of a page around it, a clock of its
// own and a made-up app it asks ten times a second. What's kept: "about to end" once when an
// effect gets down to it, not again while it's under it, again after a renewal; never for
// effects too short for it (a mantra renewed every second) or endless ones; nothing made up
// for later after the sounds were off, the bar hidden or the overlay away; one sound a look,
// that one first; and the other three as they were.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (url) => readFileSync(url, "utf8").replace(/\r\n/g, "\n");
const SOURCE = read(new URL("actionbar.js", ui));
const theme = read(new URL("theme.js", ui));
const settings = read(new URL("barsettings.js", ui));
const html = read(new URL("barsettings.html", ui));
const rust = read(new URL("../src/actionbar.rs", import.meta.url));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const LOOK_MS = 100;
const BUFF = 555;
const SOUNDS = { ready: "ready.wav", gained: "gained.wav", ending: "ending.wav", ended: "ended.wav", ending_s: 2, off: false };
const ONLY_ENDING = { ...SOUNDS, ready: "none", gained: "none", ended: "none" };
const STYLE = { look: "icons", icon_size: 40, spacing: 3, shape: "square", vertical: false, countdown: true, tenths: true, colours: true, grey: true, glow: false, pulse: "moment", bar_width: 240, background: true, ready: "green", running: "blue", cooling: "red", opacity: 100 };

// An effect with `left` ms left, one endless, one that isn't on you; a skill.
const effect = (left, id = BUFF, family = id) => ({ id, family, cooling: false, on: true, left_ms: left });
const endless = (id = BUFF) => ({ id, family: id, cooling: false, on: true, left_ms: null });
const gone = (id = BUFF) => ({ id, family: id, cooling: false, on: false, left_ms: null });
const skill = (cooling, id = 900) => ({ id, family: id, cooling, on: false, left_ms: null });

function node() {
  return { dataset: {}, style: { setProperty() {} }, classList: { add() {}, toggle() {} }, append() {}, replaceChildren() {} };
}

// The bar's page: `look(watch)` is one look at these things, 100 ms after the last.
async function bar(sounds = ONLY_ENDING) {
  const page = { now: 1000, played: [], drawn: 0, tick: null, every: 0, shown: [], view: null };
  const view = { bar: 1, class: 13, exists: true, tracks: "buffs", hide_idle: false, in_combat: true, style: STYLE, all_effects: false };
  const given = {
    BAR: 1,
    $: () => node(),
    el: node,
    iconFor: node,
    barColour: (c) => c,
    morph: () => (page.drawn += 1),
    invoke: async () => JSON.parse(JSON.stringify(page.view)),
    onTick: (ms, fn) => ((page.every = ms), (page.tick = fn)),
    document: { hidden: false },
    performance: { now: () => page.now },
    window: { addEventListener() {}, parent: { postMessage: (m) => page.played.push(m) } },
  };
  const slot = { kind: "buff", id: BUFF, name: "Test Buff", icon_key: null, remaining_ms: 0, duration_ms: 0, charges: null, stacks: 0, endless: false, running: false, buff: false, missing: true, max_stacks: null };
  page.sounds = { ...sounds };
  page.set = {};
  page.look = async (watch, after = LOOK_MS) => {
    page.now += after;
    page.view = { ...view, slots: [slot], ...page.set, sounds: page.sounds, watch };
    await page.tick();
    return page.played.splice(0).map((m) => (assert.equal(m.type, "gc-sound"), assert.equal(m.choice, page.sounds[m.chime]), m.chime));
  };
  // The script's own first look: nothing on the bar.
  page.view = { ...view, slots: [slot], sounds: page.sounds, watch: [] };
  new Function(...Object.keys(given), SOURCE)(...Object.values(given));
  await new Promise((ok) => setImmediate(ok));
  assert.equal(page.every, LOOK_MS);
  // Counts one effect down from `from` to `to`; the time left at each sound.
  page.down = async (from, to, make = effect) => {
    const at = [];
    for (let left = from; left >= to; left -= LOOK_MS) for (const what of await page.look([make(left)])) at.push([what, left]);
    return at;
  };
  return page;
}

test("once, as an effect gets down to it, and not again below it", async () => {
  const b = await bar();
  assert.deepEqual(await b.down(10_000, 100), [["ending", 2000]]);
  assert.deepEqual(await b.look([gone()]), []);
  // On again, it sounds again.
  assert.deepEqual(await b.down(10_000, 100), [["ending", 2000]]);
  // A look between two steps of it: at the first one under it.
  const c = await bar();
  assert.deepEqual(await c.down(5_050, 50), [["ending", 1950]]);
});

test("as long before as set", async () => {
  for (const s of [1, 5, 30]) {
    const b = await bar({ ...ONLY_ENDING, ending_s: s });
    assert.deepEqual(await b.down(s * 1000 + 4000, 100), [["ending", s * 1000]], `${s} s`);
  }
});

test("again after a renewal, but not after its end moved a little", async () => {
  const b = await bar();
  assert.deepEqual(await b.down(6000, 1500), [["ending", 2000]]);
  // Moved a little later, still under it or just over: nothing more.
  assert.deepEqual(await b.down(2200, 1500), []);
  assert.deepEqual(await b.down(2900, 1000), []);
  // Renewed to a second past it or more: due again, once.
  assert.deepEqual(await b.down(3000, 100), [["ending", 2000]]);
  // Renewed before it got there each time: never.
  for (let i = 0; i < 4; i++) assert.deepEqual(await b.down(10_000, 2100), []);
});

test("silent for effects too short for it", async () => {
  // A mantra of 2.4 s renewed every second, for a minute.
  const b = await bar();
  for (let i = 0; i < 60; i++) assert.deepEqual(await b.down(2400, 1500), []);
  // Run out: still nothing.
  assert.deepEqual(await b.down(2400, 100), []);
  // Not a second more than it left: silent. A second more: it sounds.
  assert.deepEqual(await b.look([gone()]), []);
  assert.deepEqual(await b.down(2900, 100), []);
  assert.deepEqual(await b.look([gone()]), []);
  assert.deepEqual(await b.down(3000, 100), [["ending", 2000]]);
  // With 1 s set, the same mantra goes quiet too while it's renewed, and sounds as it runs out.
  const c = await bar({ ...ONLY_ENDING, ending_s: 1 });
  for (let i = 0; i < 20; i++) assert.deepEqual(await c.down(2400, 1500), []);
  assert.deepEqual(await c.down(2400, 100), [["ending", 1000]]);
});

test("silent for an endless one, and one taken off early", async () => {
  const b = await bar();
  for (let i = 0; i < 100; i++) assert.deepEqual(await b.look([endless()]), []);
  assert.deepEqual(await b.look([gone()]), []);
  assert.deepEqual(await b.down(10_000, 5000), []);
  assert.deepEqual(await b.look([gone()]), []);
  // Back on with less left than it: not due from before.
  assert.deepEqual(await b.down(1900, 100), []);
  // Timed, then without an end: nothing's due any more.
  await b.down(10_000, 5000);
  assert.deepEqual(await b.look([endless()]), []);
  assert.deepEqual(await b.down(1900, 100), []);
});

test("nothing while the sounds are off or the bar's hidden, and nothing made up for later", async () => {
  for (const [name, quiet, loud] of [
    ["off", (b) => (b.sounds = { ...b.sounds, off: true }), (b) => (b.sounds = { ...b.sounds, off: false })],
    ["not set up", (b) => (b.set = { exists: false }), (b) => (b.set = {})],
    ["out of combat", (b) => (b.set = { hide_idle: true, in_combat: false }), (b) => (b.set = { hide_idle: true, in_combat: true })],
  ]) {
    const b = await bar();
    assert.deepEqual(await b.down(5000, 2100), []);
    quiet(b);
    assert.deepEqual(await b.down(2000, 1500), [], name);
    loud(b);
    assert.deepEqual(await b.down(1400, 100), [], `${name}, then back`);
    // Hidden or off and back before it got there: it sounds.
    await b.look([gone()]);
    quiet(b);
    await b.down(8000, 5000);
    loud(b);
    assert.deepEqual(await b.down(4900, 100), [["ending", 2000]], `${name}, back in time`);
  }
  // "none" chosen: nothing's sent.
  const b = await bar({ ...ONLY_ENDING, ending: "none" });
  assert.deepEqual(await b.down(10_000, 100), []);
});

test("afresh after a gap, or when the bar became another", async () => {
  const b = await bar();
  await b.down(6000, 4000);
  // Away for longer than a moment, back under it: silent, and so on down.
  assert.deepEqual(await b.look([effect(1900)], 2100), []);
  assert.deepEqual(await b.down(1800, 100), []);
  // Back with enough left: due from that look on.
  await b.look([effect(9000)], 5000);
  assert.deepEqual(await b.down(8900, 100), [["ending", 2000]]);
  // The first look of all.
  const c = await bar();
  assert.deepEqual(await c.down(1900, 100), []);
  // What was due before is forgotten, also when it comes back over it but not by enough to be
  // due again: after a gap, and with another class, other things tracked or every effect.
  for (const [name, set, after] of [
    ["nothing changed", {}, LOOK_MS],
    ["a gap", {}, 1600],
    ["another class", { class: 18 }, LOOK_MS],
    ["tracks", { tracks: "both" }, LOOK_MS],
    ["every effect", { all_effects: true }, LOOK_MS],
  ]) {
    const d = await bar();
    assert.deepEqual(await d.down(6000, 2600), []);
    d.set = set;
    assert.deepEqual(await d.look([effect(2500)], after), [], name);
    assert.deepEqual(await d.down(2400, 100), name === "nothing changed" ? [["ending", 2000]] : [], name);
  }
});

test("changing how long before doesn't sound by itself", async () => {
  const b = await bar();
  assert.deepEqual(await b.down(8000, 4000), []);
  b.sounds = { ...b.sounds, ending_s: 5 };
  assert.deepEqual(await b.down(3900, 2500), []);
  b.sounds = { ...b.sounds, ending_s: 1 };
  assert.deepEqual(await b.down(2400, 100), [["ending", 1000]]);
});

test("two forms of one buff are one, two buffs are two", async () => {
  const b = await bar();
  // The form it's listed as changes between looks: still due, once.
  let form = 0;
  const forms = (left) => effect(left, 184200101 + 100 * (form++ % 2), 184200001);
  assert.deepEqual(await b.down(6000, 100, forms), [["ending", 2000]]);
  // Two at the same moment: one sound. A second apart: one each.
  const c = await bar();
  const heard = [];
  for (let left = 8000; left >= 100; left -= 100) heard.push(...(await c.look([effect(left, 1), effect(left, 2), effect(left + 1000, 3)])).map(() => left));
  assert.deepEqual(heard, [2000, 1000]);
});

test("one sound a look: about to end, ready, ended, gained", async () => {
  // All four in one look: 1 gets down to it, the skill's ready, 2 ends and 3 comes on.
  const order = async (sounds) => {
    const b = await bar(sounds);
    await b.look([effect(9000, 1), skill(true), effect(9000, 2), gone(3)]);
    return b.look([effect(2000, 1), skill(false), gone(2), effect(5000, 3)]);
  };
  assert.deepEqual(await order(SOUNDS), ["ending"]);
  assert.deepEqual(await order({ ...SOUNDS, ending: "none" }), ["ready"]);
  assert.deepEqual(await order({ ...SOUNDS, ending: "none", ready: "none" }), ["ended"]);
  assert.deepEqual(await order({ ...SOUNDS, ending: "none", ready: "none", ended: "none" }), ["gained"]);
});

test("the other three as they were", async () => {
  const b = await bar({ ...SOUNDS, ending: "none" });
  assert.deepEqual(await b.look([gone(), skill(false)]), []);
  assert.deepEqual(await b.look([effect(5000), skill(false)]), ["gained"]);
  assert.deepEqual(await b.look([effect(9000), skill(true)]), []);
  assert.deepEqual(await b.look([effect(8900), skill(false)]), ["ready"]);
  assert.deepEqual(await b.look([gone(), skill(false)]), ["ended"]);
  // With all four, a buff's whole time on you.
  const c = await bar(SOUNDS);
  await c.look([gone()]);
  assert.deepEqual(await c.down(4000, 100), [["gained", 4000], ["ending", 2000]]);
  assert.deepEqual(await c.look([gone()]), ["ended"]);
});

test("an effect's time left alone doesn't draw the bar again", async () => {
  const b = await bar();
  await b.look([effect(9000)]);
  const drawn = b.drawn;
  await b.down(8900, 100);
  assert.equal(b.drawn, drawn);
  // What's drawn changed: it is.
  b.set = { slots: [{ kind: "buff", id: 1, name: "Another", icon_key: null, remaining_ms: 900, duration_ms: 1000, charges: null, stacks: 1, endless: false, running: true, buff: false, missing: false, max_stacks: null }] };
  await b.look([gone()]);
  assert.equal(b.drawn, drawn + 1);
});

test("each sound has its list, its chime and the bars that have it", async () => {
  const CHIMES = new Function(`${theme.match(/\nconst CHIMES = \{[\s\S]*?\n\};\n/)[0]}; return CHIMES;`)();
  const BAR_SOUNDS = new Function(`${settings.match(/\nconst BAR_SOUNDS = \{.*\};\n/)[0]}; return BAR_SOUNDS;`)();
  const lists = [...html.matchAll(/<select class="sound-select gk-select" data-sound="([^"]+)"/g)].map((m) => m[1]);
  const plays = [...html.matchAll(/data-hear="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(lists, ["ready", "gained", "ending", "ended"]);
  assert.deepEqual(plays, lists);
  assert.deepEqual(Object.keys(BAR_SOUNDS), lists);
  for (const k of lists) assert.ok(CHIMES[k] && CHIMES[k].length, `${k} has a chime`);
  assert.equal(new Set(lists.map((k) => CHIMES[k].join())).size, lists.length, "each its own");
  assert.deepEqual(BAR_SOUNDS.ending, ["buffs", "both", "debuffs"]);
  // The app keeps each of them.
  const kept = rust.match(/pub struct BarSounds \{([\s\S]*?)\n\}/)[1];
  for (const k of lists) assert.match(kept, new RegExp(`pub ${k}: String`));
});

test("how long before: whole seconds as the app keeps them, and never in the bar's style", () => {
  const slider = html.match(/<input type="range" id="bs-ending-s"[^>]*>/)[0];
  const [, least, most] = rust.match(/pub const ENDING_S: RangeInclusive<u16> = (\d+)\.\.=(\d+);/);
  assert.deepEqual([slider.match(/min="(\d+)"/)[1], slider.match(/max="(\d+)"/)[1], slider.match(/step="(\d+)"/)[1]], [least, most, "1"]);
  // With a data-key it would be saved with the style, and its value drawn from there in px.
  assert.doesNotMatch(slider, /data-key/);
  assert.doesNotMatch(html.match(/<span class="bs-value gk-value" id="bs-ending-value"[^>]*>/)[0], /data-for/);
  // Nor is the bar's volume the style's, or any part of the bar's setup: it's the app's own.
  const volume = html.match(/<div class="bs-line gk-row slide" data-volume-line>.*<\/div>/)[0];
  assert.doesNotMatch(volume, /data-(?:key|for|sound|hear)\b/);
  assert.match(volume, /<input type="range" min="0" max="100" step="5" /);
  // Moved, it's saved as a number with the bar's sounds, and nothing else changes.
  const node = { value: "2", addEventListener: (name, fn) => (node[name] = fn) };
  const view = { setup: { tracks: "buffs", style: { ...STYLE }, sounds: { ...SOUNDS } } };
  const saved = [];
  new Function("$", "view", "save", settings.match(/\n\$\("bs-ending-s"\)\.addEventListener\(.*\);\n/)[0])((id) => (assert.equal(id, "bs-ending-s"), node), view, (setup) => saved.push(setup));
  node.value = "7";
  node.input();
  assert.deepEqual(saved, [{ tracks: "buffs", style: STYLE, sounds: { ...SOUNDS, ending_s: 7 } }]);
});

test("how long before shows as it's saved, but isn't pulled back while it's dragged", () => {
  const lines = settings.match(/\n {2}const seconds = [\s\S]*?\n {2}\$\("bs-ending-value"\).*\n/)[0];
  const slider = { value: "50" };
  const value = {};
  const draw = (mine, activeElement) => new Function("mine", "$", "document", lines)(mine, (id) => ({ "bs-ending-s": slider, "bs-ending-value": value })[id], { activeElement });
  draw({ ending_s: 7 }, null);
  assert.deepEqual([slider.value, value.textContent], ["7", "7 s"]);
  draw({ ending_s: 9 }, slider);
  assert.deepEqual([slider.value, value.textContent], ["7", "9 s"]);
});

for (const [name, fn] of tests) {
  await fn();
  console.log(`ok ${name}`);
}
