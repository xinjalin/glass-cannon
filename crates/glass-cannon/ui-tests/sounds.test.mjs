// The lists of sounds and what plays (ui/theme.js's fillSounds and hearChoice), the overlay's
// player (ui/hud.js's sounds section) and the pages that offer a sound:
// node crates/glass-cannon/ui-tests/sounds.test.mjs (exits non-zero on a failure).

import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

// Just enough of a page: elements with children, and a <select>'s options and value.
function element(tag) {
  const node = {
    tag,
    kids: [],
    value: "",
    textContent: "",
    append(...k) {
      this.kids.push(...k);
    },
    replaceChildren(...k) {
      this.kids = k;
    },
  };
  return node;
}
const document = { createElement: element, activeElement: null, documentElement: { classList: { contains: () => false } } };

// A context that says what it was asked to make: a chime's notes, or a sound's bytes played.
const played = [];
const decoded = [];
class AudioContext {
  currentTime = 0;
  destination = {};
  node(kind) {
    const n = {
      frequency: {
        set value(f) {
          played.push(f);
        },
      },
      gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect: (to) => to,
      start() {
        if (kind === "buffer") played.push(n.buffer.of);
      },
      stop() {},
    };
    return n;
  }
  createOscillator = () => this.node("note");
  createGain = () => this.node("gain");
  createBufferSource = () => this.node("buffer");
  async decodeAudioData(bytes) {
    const of = new TextDecoder().decode(bytes);
    decoded.push(of);
    return { of };
  }
}

// The app, made up: every sound's bytes are its own name.
const asked = [];
const app = {
  gone: new Set(),
  async invoke(cmd, args) {
    assert.equal(cmd, "sound_bytes");
    asked.push(args.name);
    if (app.gone.has(args.name)) throw "no such sound";
    return new TextEncoder().encode(args.name).buffer;
  },
};
const window = { __TAURI__: { core: app } };
const theme = new Function(
  "window",
  "document",
  "AudioContext",
  `${read("theme.js")}\nreturn { fillSounds, hearChoice, decodeSound, playSound, chime, CHIMES, SOUND_ADD, setVolume: (v) => (soundVolume = v) };`,
)(window, document, AudioContext);

const BUILT_IN = [
  { id: "builtin:sound-01", name: "sound 1" },
  { id: "builtin:sound-06", name: "sound 6" },
  { id: "builtin:sound-10", name: "sound 10" },
];
const CHIME = [["chime", "chime"]];
const shape = (sel) => sel.kids.map((k) => (k.tag === "optgroup" ? { [k.label]: k.kids.map((o) => [o.value, o.textContent]) } : [k.value, k.textContent]));
function filled(...args) {
  const sel = element("select");
  theme.fillSounds(sel, ...args);
  return sel;
}

await test("a list: the chime and none, the built-in sounds, your files, then one to add", () => {
  const sel = filled("chime", [["chime", "chime"], ["none", "none"]], BUILT_IN, ["Air Horn.wav", "sound-06.ogg"], true);
  assert.deepEqual(shape(sel), [
    ["chime", "chime"],
    ["none", "none"],
    { "Built in": BUILT_IN.map((b) => [b.id, b.name]) },
    { "Your files": [["Air Horn.wav", "Air Horn.wav"], ["sound-06.ogg", "sound-06.ogg"]] },
    [theme.SOUND_ADD, "Add a sound file…"],
  ]);
  assert.equal(sel.value, "chime");
});

await test("no files of yours: no group for them; no adding where a list hasn't it", () => {
  assert.deepEqual(shape(filled("chime", CHIME, BUILT_IN, [], false)), [["chime", "chime"], { "Built in": BUILT_IN.map((b) => [b.id, b.name]) }]);
  // The app not asked yet: the chime alone.
  assert.deepEqual(shape(filled("chime", CHIME, undefined, [], false)), [["chime", "chime"]]);
});

await test("the choice there is kept; one that's gone is the first of the list", () => {
  const files = ["sound-06.ogg", "sound 1.wav"];
  for (const choice of ["chime", "builtin:sound-06", "sound-06.ogg", "sound 1.wav"]) assert.equal(filled(choice, CHIME, BUILT_IN, files, true).value, choice);
  for (const choice of ["gone.wav", "builtin:gone", "sound-06", ""]) assert.equal(filled(choice, CHIME, BUILT_IN, files, true).value, "chime");
  assert.equal(filled("gone.wav", [["", "default"]], BUILT_IN, files, true).value, "");
});

await test("a file of yours named like a built-in sound: each listed once, each its own", () => {
  const sel = filled("builtin:sound-06", CHIME, BUILT_IN, ["sound-06.ogg"], false);
  const all = sel.kids.flatMap((k) => (k.tag === "optgroup" ? k.kids : [k])).map((o) => o.value);
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(all.filter((v) => v.includes("sound-06")), ["builtin:sound-06", "sound-06.ogg"]);
});

await test("▶: a built-in sound is fetched and decoded the first time it's heard, then kept", async () => {
  // Every list above filled, and nothing asked for yet.
  assert.deepEqual([asked, decoded], [[], []]);
  assert.equal(await theme.hearChoice("builtin:sound-06", theme.CHIMES.boss), true);
  assert.equal(await theme.hearChoice("builtin:sound-06", theme.CHIMES.boss), true);
  assert.deepEqual([asked, decoded, played.splice(0)], [["builtin:sound-06"], ["builtin:sound-06"], ["builtin:sound-06", "builtin:sound-06"]]);
  // The chime, nothing, and one that can't be had.
  assert.equal(await theme.hearChoice("chime", theme.CHIMES.death), true);
  assert.deepEqual(played.splice(0), theme.CHIMES.death);
  assert.equal(await theme.hearChoice("none"), true);
  app.gone.add("gone.wav");
  assert.equal(await theme.hearChoice("gone.wav"), false);
  assert.deepEqual(played.splice(0), []);
});

await test("the overlay: only the sounds in use are fetched, and each alert plays its own", async () => {
  const hud = read("hud.js");
  const from = hud.indexOf("let sounds = {");
  const to = hud.indexOf("// A warning stays this long");
  assert.ok(from > 0 && to > from, "hud.js has no sounds section");
  const names = { invoke: app.invoke, decodeSound: theme.decodeSound, playSound: theme.playSound, chime: theme.chime, soundVolume: 1 };
  const player = new Function(...Object.keys(names), `${hud.slice(from, to)}\nreturn { setSounds, playChoice, alertSound };`)(...Object.values(names));
  asked.length = 0;
  const setup = { on: true, volume: 100, alerts: { boss: "builtin:sound-06", cube: "none" }, casts: { 7: "builtin:sound-10" }, muted: ["timer"], files: ["builtin:sound-06", "builtin:sound-10"] };
  player.setSounds(setup);
  // Not decoded yet: the chime in its place.
  player.alertSound("boss", theme.CHIMES.boss);
  assert.deepEqual(played.splice(0), theme.CHIMES.boss);
  for (let i = 0; i < 10; i++) await null;
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(asked, ["builtin:sound-06", "builtin:sound-10"]);
  player.alertSound("boss", theme.CHIMES.boss);
  player.alertSound("boss", theme.CHIMES.boss, 7);
  player.alertSound("cube", theme.CHIMES.cube);
  player.alertSound("timer", theme.CHIMES.timer);
  player.playChoice("builtin:sound-06", theme.CHIMES.death);
  assert.deepEqual(played.splice(0), ["builtin:sound-06", "builtin:sound-10", "builtin:sound-06"]);
  // The same setup again asks nothing; with the alert sound off, nothing sounds.
  player.setSounds({ ...setup });
  assert.equal(asked.length, 2);
  // A cast set to the chime chimes, whatever the boss warnings play.
  player.setSounds({ ...setup, casts: { 7: "chime" } });
  player.alertSound("boss", theme.CHIMES.boss, 7);
  assert.deepEqual(played.splice(0), theme.CHIMES.boss);
  player.setSounds({ ...setup, on: false });
  player.alertSound("boss", theme.CHIMES.boss);
  assert.deepEqual(played.splice(0), []);
});

await test("every page that lists sounds lists the built-in ones", () => {
  const dir = new URL("../ui/", import.meta.url);
  const calls = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js") && n !== "theme.js")) {
    for (const line of read(f).split("\n")) if (/\bfillSounds\(/.test(line)) calls.push([f, line.trim()]);
  }
  assert.deepEqual([...new Set(calls.map(([f]) => f))].sort(), ["barsettings.js", "bosscasts.js", "marketpinssettings.js", "settings.js", "statuseffectssettings.js"]);
  for (const [f, line] of calls) assert.match(line, /built_in|builtIn/, `${f}: ${line}`);
  // The four alerts share one call; the Rage alert and the death popup have theirs.
  assert.equal(calls.filter(([f]) => f === "settings.js").length, 3);
});

await test("the market pins widget's settings: the list, the choice sent, and ▶ at the set volume", async () => {
  const els = new Map();
  const sent = [];
  const view = { look: { sound: true, sound_choice: "builtin:sound-06", rows: 10 }, pins: [], alerts: [], pins_most: 20, enabled: true, widget_on: true };
  const make = (id) => {
    const e = { ...element("div"), id, on: {}, dataset: {}, children: [], title: "", blur() {}, setAttribute() {}, classList: { toggle() {} } };
    e.closest = () => e;
    e.addEventListener = (type, fn) => (e.on[type] = fn);
    return e;
  };
  const $ = (id) => els.get(id) || (els.set(id, make(id)), els.get(id));
  const invoke = async (cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === "market_pins_view") return view;
    if (cmd === "sounds") return { on: true, volume: 40, built_in: BUILT_IN, files: [{ name: "Air Horn.wav", uses: 0 }] };
    if (cmd === "set_market_pins_look") view.look = args.look;
    return null;
  };
  const page = {
    $,
    invoke,
    el: (tag) => element(tag),
    setText() {},
    document: { ...document, querySelectorAll: () => [] },
    tauri: { event: { listen() {} } },
    fillSounds: theme.fillSounds,
    hearChoice: (...a) => sent.push(["hear", ...a]),
    CHIMES: theme.CHIMES,
    GCKit: { keep: (box, draw) => draw(), redraw: (draw) => draw() },
  };
  const volume = new Function(...Object.keys(page), `let soundVolume = 1;\n${read("marketpinssettings.js")}\nreturn () => soundVolume;`)(...Object.values(page));
  await new Promise((r) => setTimeout(r, 0));
  const sel = $("mps-sound");
  assert.deepEqual(shape(sel).map((x) => (Array.isArray(x) ? x[0] : Object.keys(x)[0])), ["chime", "Built in", "Your files"]);
  assert.equal(sel.value, "builtin:sound-06");
  assert.equal(volume(), 0.4);
  sel.value = "builtin:sound-10";
  sel.on.change();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sent.find(([cmd]) => cmd === "set_market_pins_look")[1].look.sound_choice, "builtin:sound-10");
  $("mps-hear").on.click();
  assert.deepEqual(sent.at(-1), ["hear", "builtin:sound-10", theme.CHIMES.price]);
});

await test("a boss cast's sound: as the boss warnings go, the chime whatever they play, a built-in one or yours", async () => {
  const els = new Map();
  const sent = [];
  const make = (tag = "div", cls = "", text = "") => {
    const e = { ...element(tag), className: cls, textContent: text, on: {}, dataset: {}, title: "", setAttribute() {}, classList: { toggle() {} }, get children() { return e.kids; } };
    e.addEventListener = (type, fn) => (e.on[type] = fn);
    return e;
  };
  const cast = { skill: 7, name: "Test Slam", seen: 2, fights: 1, cast_ms: 3000, lands_ms: 0, warn: null, timer: null, auto_warn: true, auto_timer: true, renamed: false, sound: null };
  const view = {
    kinds: [{ kind: "Sanctuary", places: [{ name: "Test Place", bosses: [{ name: "Test Boss", modes: [], casts: [cast] }] }] }],
    built_in: BUILT_IN,
    sounds: ["Air Horn.wav"],
    alert_sound: true,
    default_sound: "builtin:sound-06",
    volume: 100,
  };
  const page = {
    $: (id) => els.get(id) || (els.set(id, make()), els.get(id)),
    el: make,
    document: { ...document, querySelectorAll: () => [], addEventListener() {} },
    window: {},
    GCKit: { icon: () => make("span"), keep: (_, draw) => draw(), redraw: (draw) => draw(), show() {} },
    localStorage: { getItem: () => null, setItem() {} },
    setInterval() {},
    invoke: async (cmd, args) => {
      if (cmd === "boss_casts_setup") return structuredClone(view);
      sent.push([cmd, args]);
      if (cmd === "set_boss_skill_sound") cast.sound = args.sound;
      return null;
    },
    fillSounds: theme.fillSounds,
    SOUND_ADD: theme.SOUND_ADD,
    CHIMES: theme.CHIMES,
    hearChoice: async (...a) => sent.push(["hear", ...a]),
  };
  new Function(...Object.keys(page), `let soundVolume = 1;\n${read("bosscasts.js")}`)(...Object.values(page));
  const settled = () => new Promise((r) => setTimeout(r, 0));
  await settled();
  const all = (node) => [node, ...node.kids.flatMap((k) => (typeof k === "object" ? all(k) : []))];
  const box = () => all(page.$("list")).find((n) => /bc-sound/.test(n.className));
  const list = () => box().kids.find((k) => k.tag === "select");
  const hear = () => box().kids.find((k) => k.title === "Hear it").on.click();
  assert.deepEqual(shape(list()), [
    ["", "Default"],
    ["chime", "Chime"],
    { "Built in": BUILT_IN.map((b) => [b.id, b.name]) },
    { "Your files": [["Air Horn.wav", "Air Horn.wav"]] },
    [theme.SOUND_ADD, "Add a sound file…"],
  ]);
  // None of its own: what the boss warnings play.
  assert.equal(list().value, "");
  await hear();
  assert.deepEqual(sent.splice(0), [["hear", "builtin:sound-06", theme.CHIMES.boss]]);
  // Each kind chosen: sent, kept as the list is made again, and played.
  for (const choice of ["chime", "builtin:sound-10", "Air Horn.wav"]) {
    const sel = list();
    sel.value = choice;
    await sel.on.change();
    await settled();
    assert.equal(list().value, choice);
    await hear();
    assert.deepEqual(sent.splice(0), [["set_boss_skill_sound", { skill: 7, sound: choice }], ["hear", choice, theme.CHIMES.boss]]);
  }
  // And back to theirs.
  const sel = list();
  sel.value = "";
  await sel.on.change();
  assert.deepEqual(sent.splice(0), [["set_boss_skill_sound", { skill: 7, sound: null }]]);
});

console.log(`${passed} passed`);
