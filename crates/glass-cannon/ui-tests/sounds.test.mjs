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

// A context that says what it was asked to make: a chime's notes, or a sound's bytes played;
// and how loud, a note's or a sound's gain at its highest.
const played = [];
const loud = [];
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
      gain: {
        set value(v) {
          loud.push(v);
        },
        setValueAtTime() {},
        exponentialRampToValueAtTime(v) {
          // (As a browser has it.)
          if (!(v > 0)) throw new RangeError("not to nothing");
          if (v > 0.0001) loud.push(v);
        },
      },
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
  `${read("theme.js")}\nreturn { fillSounds, hearChoice, decodeSound, playSound, chime, volumeOf, CHIMES, SOUND_ADD, setVolume: (v) => (soundVolume = v) };`,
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

await test("a sound's gain is a share of the volume; with nothing left of the two, nothing's started or fetched, and it says so", async () => {
  const at = (share) => Math.round(share * 1e6) / 1e6;
  const heard = () => [played.splice(0), [...new Set(loud.splice(0).map(at))]];
  heard();
  theme.setVolume(0.5);
  // With no gain said, as before there was one.
  assert.equal(theme.chime(theme.CHIMES.cube), true);
  assert.deepEqual(heard(), [theme.CHIMES.cube, [0.125]]);
  assert.equal(theme.chime(theme.CHIMES.cube, 0.4), true);
  assert.deepEqual(heard(), [theme.CHIMES.cube, [0.05]]);
  assert.equal(theme.playSound({ of: "a" }), true);
  assert.equal(theme.playSound({ of: "a" }, 0.4), true);
  assert.deepEqual(heard(), [["a", "a"], [0.4, 0.16]]);
  assert.equal(await theme.hearChoice("chime", theme.CHIMES.boss, 0.2), true);
  assert.deepEqual(heard(), [theme.CHIMES.boss, [0.025]]);
  assert.equal(await theme.hearChoice("builtin:sound-06", theme.CHIMES.boss, 0.2), true);
  assert.deepEqual(heard(), [["builtin:sound-06"], [0.08]]);
  // Nothing of the volume, by the gain or by the volume itself.
  asked.length = 0;
  for (const [volume, gain] of [[0.5, 0], [0, 1], [0, undefined], [0.5, NaN]]) {
    theme.setVolume(volume);
    assert.equal(theme.chime(theme.CHIMES.boss, gain), false);
    assert.equal(theme.playSound({ of: "a" }, gain), false);
    for (const choice of ["chime", "builtin:sound-06", "builtin:sound-01"]) assert.equal(await theme.hearChoice(choice, theme.CHIMES.boss, gain), false);
    // (None is none: there's nothing it couldn't play.)
    assert.equal(await theme.hearChoice("none", undefined, gain), true);
  }
  assert.deepEqual([heard(), asked], [[[], []], []]);
  theme.setVolume(1);
});

await test("a widget's volume, from what the app gives: 100 unless it says otherwise", () => {
  const view = { volume: 40, volumes: { cubes: 65, timers: 0, vitals: 250, party: -5, "boss-warnings": "loud" } };
  assert.deepEqual(["cubes", "timers", "vitals", "party", "boss-warnings", "death-popup"].map((w) => theme.volumeOf(view, w)), [65, 0, 100, 0, 100, 100]);
  for (const none of [undefined, null, {}, { volumes: null }]) assert.equal(theme.volumeOf(none, "cubes"), 100);
});

// A page of its own with one volume slider, and a clock moved by hand.
function volumePage(changed) {
  const p = { sent: [], timers: new Map(), now: 0, answers: [] };
  const doc = { ...document, activeElement: null, focused: true, hasFocus: () => doc.focused };
  const app = { invoke: (cmd, args) => (p.sent.push([cmd, args, p.now]), new Promise((ok, no) => p.answers.push({ ok, no }))) };
  let ids = 0;
  const names = {
    window: { __TAURI__: { core: app } },
    document: doc,
    setTimeout: (fn, ms) => (p.timers.set((ids += 1), { fn, at: p.now + ms }), ids),
    clearTimeout: (id) => p.timers.delete(id),
  };
  const { volumeSlider } = new Function(...Object.keys(names), `${read("theme.js")}\nreturn { volumeSlider };`)(...Object.values(names));
  const input = { value: "50", on: {}, addEventListener: (type, fn) => (input.on[type] = fn) };
  const value = { textContent: "" };
  return Object.assign(p, {
    input,
    value,
    draw: volumeSlider(input, value, "cubes", changed),
    move(to) {
      input.value = String(to);
      input.on.input();
    },
    pass(ms) {
      p.now += ms;
      for (const [id, t] of [...p.timers]) if (t.at <= p.now) p.timers.delete(id), t.fn();
    },
    focus: (on) => (doc.activeElement = on ? input : null),
    window: (on) => (doc.focused = on),
    async answered(how = "ok") {
      for (const a of p.answers.splice(0)) a[how]();
      await new Promise((r) => setTimeout(r, 0));
    },
    shows: () => [input.value, value.textContent],
  });
}

await test("a volume slider: said and heard as it moves, saved once, a moment after its last move", async () => {
  const heard = [];
  const p = volumePage((percent) => heard.push(percent));
  p.draw({ volumes: { cubes: 65 } });
  assert.deepEqual(p.shows(), ["65", "65%"]);
  p.draw({ volumes: {} });
  assert.deepEqual([p.shows(), heard, p.sent], [["100", "100%"], [], []], "drawn, nothing's saved or told");
  p.move(80);
  p.pass(100);
  p.move(40);
  p.pass(100);
  p.move(0);
  assert.deepEqual([p.shows(), heard, p.sent], [["0", "Muted"], [80, 40, 0], []]);
  p.pass(149);
  assert.deepEqual(p.sent, []);
  p.pass(1);
  assert.deepEqual(p.sent, [["set_widget_volume", { widget: "cubes", volume: 0 }, 350]]);
  p.pass(1000);
  assert.equal(p.sent.length, 1);
  // One that's given nothing to call is as good.
  const q = volumePage();
  q.move(5);
  assert.deepEqual(q.shows(), ["5", "5%"]);
});

await test("a volume slider let go: saved at once, and not a second time", () => {
  const p = volumePage();
  p.move(30);
  p.pass(20);
  p.input.on.change();
  assert.deepEqual(p.sent, [["set_widget_volume", { widget: "cubes", volume: 30 }, 20]]);
  p.pass(1000);
  assert.equal(p.sent.length, 1);
});

await test("a volume slider isn't moved while it has the focus, or its save is waiting or on its way", async () => {
  const p = volumePage();
  const theirs = { volumes: { cubes: 20 } };
  p.focus(true);
  p.input.value = "70";
  p.value.textContent = "70%";
  p.draw(theirs);
  assert.deepEqual(p.shows(), ["70", "70%"]);
  p.focus(false);
  p.move(75);
  p.draw(theirs);
  assert.deepEqual(p.shows(), ["75", "75%"], "its save waits");
  p.pass(150);
  p.draw(theirs);
  assert.deepEqual(p.shows(), ["75", "75%"], "the app hasn't said it has it");
  await p.answered();
  p.draw(theirs);
  assert.deepEqual(p.shows(), ["20", "20%"]);
  // Not saved: what the app has is shown again.
  p.move(90);
  p.pass(150);
  await p.answered("no");
  p.draw(theirs);
  assert.deepEqual(p.shows(), ["20", "20%"]);
});

await test("a volume slider last touched in a window that's been left follows what's changed in the other", async () => {
  // The launcher and the overlay each have one of the same volume, and a slider let go stays its
  // page's active element, also while its window is behind.
  const p = volumePage();
  p.focus(true);
  p.move(50);
  p.input.on.change();
  await p.answered();
  p.draw({ volumes: { cubes: 80 } });
  assert.deepEqual(p.shows(), ["50", "50%"], "in hand");
  p.window(false);
  p.draw({ volumes: { cubes: 80 } });
  assert.deepEqual(p.shows(), ["80", "80%"]);
  // Its own save is still waited for, the window left or not.
  p.move(30);
  p.draw({ volumes: { cubes: 80 } });
  assert.deepEqual(p.shows(), ["30", "30%"]);
});

await test("the overlay: only the sounds in use are fetched, and each alert plays its own", async () => {
  const hud = read("hud.js");
  const from = hud.indexOf("let sounds = {");
  const to = hud.indexOf("// A warning stays this long");
  assert.ok(from > 0 && to > from, "hud.js has no sounds section");
  const names = { invoke: app.invoke, decodeSound: theme.decodeSound, playSound: theme.playSound, chime: theme.chime, volumeOf: theme.volumeOf, soundVolume: 1 };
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

// The overlay's own page, as far as its sounds go: theme.js, what hears the widgets' pages and
// the sounds section, with these widgets on it.
async function overlaySounds(widgets) {
  const hud = read("hud.js");
  const cut = (a, b) => {
    const [from, to] = [hud.indexOf(a), hud.indexOf(b)];
    assert.ok(from > 0 && to > from, `hud.js has no ${a}`);
    return hud.slice(from, to);
  };
  const frames = new Map(
    widgets.map((id) => {
      const section = { dataset: { widget: id }, hidden: false };
      return [id, { contentWindow: { of: id }, section, closest: (s) => (assert.equal(s, ".widget"), section) }];
    }),
  );
  let hear = null;
  const names = {
    window: { __TAURI__: { core: app }, addEventListener: (type, fn) => type === "message" && (hear = fn) },
    document: { ...document, querySelectorAll: (s) => (assert.equal(s, ".widget iframe"), [...frames.values()]) },
    AudioContext,
    invoke: app.invoke,
  };
  const { alertSound, CHIMES } = new Function(
    ...Object.keys(names),
    `${read("theme.js")}\nlet mechanics, mechanicSound;\n${cut("let boss = null;", "// ---------------------------------------------------------------- boss warnings and timers")}\n${cut("let sounds = {", "// A warning stays this long")}\nreturn { alertSound, CHIMES };`,
  )(...Object.values(names));
  const tell = (data, source) => hear({ data, source });
  return {
    CHIMES,
    alertSound,
    tell,
    section: (id) => frames.get(id).section,
    // As the meter's page sends it, with each refresh.
    async sounds(setup) {
      tell({ type: "gc-boss", boss: null, sounds: { on: true, alerts: {}, casts: {}, muted: [], files: [], ...setup } });
      await new Promise((r) => setTimeout(r, 0));
    },
    // What sounds, and how loud, of everything there is: the share of a chime's own loudness, or
    // of a file's.
    heard(does, own = 0.25) {
      played.length = loud.length = 0;
      does();
      const shares = [...new Set(loud.map((v) => Math.round((v / own) * 1e4) / 1e4))];
      assert.ok(shares.length <= 1, "one sound, one loudness");
      return played.length ? shares[0] : null;
    },
    ask: (id, choice = "chime") => tell({ type: "gc-sound", choice, chime: "gained" }, frames.get(id).contentWindow),
  };
}
// Each widget with a sound of its own to ask for, and a volume of its own here.
const ASKING = ["vitals", "status-effects", "combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals", "action-bar", "action-bar-2", "action-bar-3", "action-bar-4", "action-bar-5", "action-bar-6", "death-popup", "market-pins"];

await test("the overlay plays each source at the volume times its widget's own", async () => {
  const p = await overlaySounds(ASKING);
  const C = p.CHIMES;
  const volumes = { "boss-warnings": 80, cubes: 60, timers: 20, ...Object.fromEntries(ASKING.map((id, i) => [id, 5 * (i + 1)])) };
  await p.sounds({ volume: 50, volumes, casts: { 7: "builtin:sound-10" }, files: ["builtin:sound-10"] });
  assert.equal(p.heard(() => p.alertSound("boss", C.boss)), 0.4);
  assert.equal(p.heard(() => p.alertSound("on_you", C.on_you)), 0.4);
  assert.equal(p.heard(() => p.alertSound("boss", C.boss, 7), 0.8), 0.4, "a cast's own sound is a boss warning's");
  assert.deepEqual(played, ["builtin:sound-10"]);
  assert.equal(p.heard(() => p.alertSound("cube", C.cube)), 0.3);
  assert.equal(p.heard(() => p.tell({ type: "gc-timer-alert" })), 0.1);
  for (const [i, id] of ASKING.entries()) assert.equal(p.heard(() => p.ask(id)), Math.round(0.5 * 5 * (i + 1) * 100) / 1e4, id);
  assert.equal(p.heard(() => p.ask("death-popup", "builtin:sound-10"), 0.8), 0.325);
  // One whose volume isn't among them plays at all of it; so do all, with none (an app that
  // doesn't say).
  await p.sounds({ volume: 50, volumes: { cubes: 60 } });
  assert.deepEqual([p.heard(() => p.alertSound("boss", C.boss)), p.heard(() => p.alertSound("cube", C.cube)), p.heard(() => p.ask("vitals"))], [0.5, 0.3, 0.5]);
  await p.sounds({ volume: 50 });
  assert.deepEqual([p.heard(() => p.alertSound("cube", C.cube)), p.heard(() => p.ask("vitals"))], [0.5, 0.5]);
  // The volume's least is its own: with a widget's, it's lower.
  await p.sounds({ volume: 1, volumes: { vitals: 10 } });
  assert.deepEqual([p.heard(() => p.ask("status-effects")), p.heard(() => p.ask("vitals"))], [0.05, 0.005]);
});

await test("the overlay: a widget at 0 starts nothing, and the others sound", async () => {
  const p = await overlaySounds(ASKING);
  const C = p.CHIMES;
  const files = ["builtin:sound-10"];
  await p.sounds({ volume: 100, volumes: { "boss-warnings": 0, cubes: 0, timers: 0, ...Object.fromEntries(ASKING.map((id) => [id, 0])) }, casts: { 7: files[0] }, files });
  for (const does of [() => p.alertSound("boss", C.boss), () => p.alertSound("on_you", C.on_you), () => p.alertSound("boss", C.boss, 7), () => p.alertSound("cube", C.cube), () => p.tell({ type: "gc-timer-alert", starting: true }), ...ASKING.flatMap((id) => [() => p.ask(id), () => p.ask(id, files[0])])]) assert.equal(p.heard(does), null);
  await p.sounds({ volume: 100, volumes: { "boss-warnings": 0, vitals: 0 } });
  assert.deepEqual([p.heard(() => p.alertSound("boss", C.boss)), p.heard(() => p.ask("vitals")), p.heard(() => p.alertSound("cube", C.cube)), p.heard(() => p.ask("action-bar-3"))], [null, null, 1, 1]);
  // As before: not from a widget that doesn't show, a page that's none of them, or with the
  // alert sound off.
  p.section("action-bar-3").hidden = true;
  assert.equal(p.heard(() => p.ask("action-bar-3")), null);
  assert.equal(p.heard(() => p.tell({ type: "gc-sound", choice: "chime", chime: "gained" }, {})), null);
  await p.sounds({ on: false, volume: 100 });
  assert.equal(p.heard(() => p.ask("market-pins")), null);
});

await test("every page that lists sounds lists the built-in ones", () => {
  const dir = new URL("../ui/", import.meta.url);
  const calls = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js") && n !== "theme.js")) {
    for (const line of read(f).split("\n")) if (/\bfillSounds\(/.test(line)) calls.push([f, line.trim()]);
  }
  assert.deepEqual([...new Set(calls.map(([f]) => f))].sort(), ["barsettings.js", "bosscasts.js", "combattextsettings.js", "marketpinssettings.js", "settings.js", "statuseffectssettings.js"]);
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
  let again = null;
  let plays = true;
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
    setInterval: (fn) => (again = fn),
    invoke: async (cmd, args) => {
      if (cmd === "boss_casts_setup") return structuredClone(view);
      sent.push([cmd, args]);
      if (cmd === "set_boss_skill_sound") cast.sound = args.sound;
      return null;
    },
    fillSounds: theme.fillSounds,
    SOUND_ADD: theme.SOUND_ADD,
    CHIMES: theme.CHIMES,
    hearChoice: async (...a) => (sent.push(["hear", ...a]), plays),
  };
  const volume = new Function(...Object.keys(page), `let soundVolume = 1;\n${read("bosscasts.js")}\nreturn () => soundVolume;`)(...Object.values(page));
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
  // At the volume the app gives, 0 too: nothing's heard then, and it says why.
  assert.equal(volume(), 1);
  const said = page.$("share-note");
  assert.equal(said.textContent, "");
  for (const [given, says] of [[30, "Couldn't play sound 6"], [0, "Boss warnings are muted: their volume is at 0"]]) {
    view.volume = given;
    again();
    await settled();
    assert.equal(volume(), given / 100);
    plays = false;
    await hear();
    assert.equal(said.textContent, says);
  }
});

console.log(`${passed} passed`);
