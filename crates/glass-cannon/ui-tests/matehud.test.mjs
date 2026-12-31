// The companion on the overlay (ui/hud.js, ui/hud.html, ui/hud.css): node
// crates/glass-cannon/ui-tests/matehud.test.mjs (exits non-zero on a failure).
//
// The overlay's page, whole, with a stand-in for the companion's engine that keeps what it was
// made with and what it's told (the engine itself is mate.test.mjs's, the launcher's side of this
// shell.test.mjs's): when it's there, what it can stand on, when it takes the mouse and what the
// app is told of that and of where it's drawn, how loud it is, and that nothing of it is made with it
// living elsewhere.

import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, Node, flush, parse, read, run } from "./shellpage.mjs";

const COMPANION = (more) => ({ home: "overlay", who: "scholar", size: "medium", sound: true, quiet: false, roams: "some", speaks: "touch", play_touch: false, at_launcher: null, at_overlay: null, ...more });
const plain = (v) => JSON.parse(JSON.stringify(v));

class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    Object.assign(this.style, { removeProperty: (k) => delete this.props[k], getPropertyValue: (k) => this.props[k] ?? "" });
    if (this.contentWindow) this.contentWindow.postMessage = () => {};
  }
  get firstElementChild() { return this.children[0] || null; }
  // Where the page's script has put it.
  getBoundingClientRect() {
    const [left, top, width, height] = ["left", "top", "width", "height"].map((k) => parseFloat(this.style[k]) || 0);
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  setPointerCapture() {}
}

// The status effects' own page, loaded, with these rows on it: [left, top, width, height] in it.
function effects(p, rows) {
  const el = p.widget("status-effects");
  const frame = el.querySelector("iframe");
  frame.getBoundingClientRect = () => el.getBoundingClientRect();
  let doc = frame.contentDocument;
  if (!doc) {
    const panel = new PageNode("main", {});
    doc = frame.contentDocument = { documentElement: new PageNode("html", {}), panel, getElementById: (id) => (id === "panel" ? panel : null), addEventListener() {} };
    for (const fn of p.$("widgets").on.load) fn({ target: frame });
  }
  doc.panel.replaceChildren(...rows.map(([left, top, width, height]) => {
    const row = new PageNode("div", {});
    row.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height });
    return row;
  }));
  // (The browser says so by itself.)
  for (const w of p.watched) if (w.on === doc.panel && w.how.childList) w.fn();
}

// The overlay's page with these widgets on. `setup`: what the app says of the companion when asked;
// `layout`: where you put the widgets; `showing`: whether its window shows.
async function overlay({ on = ["meter", "party"], fades = [], setup = COMPANION(), layout = null, dpr = 1, showing = true } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read("hud.html"), doc, PageNode);
  const body = new PageNode("body", doc);
  Object.assign(doc, {
    documentElement: root, body, head: new PageNode("head", doc),
    getElementById: (id) => root.all().find((n) => n.id === id) || null, createElement: (t) => new PageNode(t, doc),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
  });
  const heard = {};
  const onWindow = {};
  const calls = [];
  const p = { root, doc, calls, made: [], played: [], watched: [], sheetsDrawn: 0, $: doc.getElementById };
  p.tell = async (name, payload) => {
    for (const fn of heard[name] || []) fn({ payload: payload === undefined ? undefined : structuredClone(payload) });
    await flush();
  };
  const answers = { appearance: APPEARANCE, widgets_shown: () => on, widgets_fading: () => fades, hud_batchable: () => [], hud_layout: () => layout, hud_showing: () => showing, companion_setup: () => (typeof setup === "function" ? setup() : setup) };
  // The engine as the page sees it: a box in the page, and what it says of itself.
  const create = (host) => {
    assert.ok(p.$("widgets").children.length >= 3 && calls.some(([c]) => c === "widgets_shown"), "made with the widgets in their places");
    const box = new PageNode("div", doc);
    box.className = "mate";
    host.root.append(box);
    const m = { host, box, told: [], gone: false, boxes: [] };
    const say = (what) => (...args) => m.told.push([what, ...args]);
    // It's drawn there from now on: itself, and its door.
    m.draws = async (...boxes) => ((m.boxes = boxes), host.onDrawn(), await flush());
    m.took = (what) => m.told.splice(0).filter(([w]) => !what || w === what).map(plain);
    p.made.push(m);
    // (The real one says both while it's still being made.)
    host.onDrawn();
    host.onBox(null);
    return { set: say("set"), layoutChanged: say("layoutChanged"), away: say("away"), pointer: say("pointer"), drawn: () => m.boxes, destroy: () => ((m.gone = true), box.remove(), host.onDrawn(), host.onBox(null)) };
  };
  const context = {
    console, document: doc, structuredClone, performance, devicePixelRatio: dpr, innerWidth: 1920, innerHeight: 1080,
    localStorage: { getItem: () => null, setItem() {} }, CSS: { escape: (s) => s },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    addEventListener: (type, fn) => (onWindow[type] ||= []).push(fn),
    Mate: { create, onControl: (el) => !!(el && el.control) },
    MATE_SHEETS: { get scholar() { return (p.sheetsDrawn += 1); }, get merchant() { return (p.sheetsDrawn += 1); } },
    MATE_DOOR: { src: "the door" },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; }
      observe(on, how) { p.watched.push({ on, how, fn: this.fn }); }
    },
    Audio: class {
      constructor(src) { this.src = src; }
      play() { p.played.push([this.src, this.volume]); return Promise.reject(new Error("no device")); }
      pause() { this.stopped = true; }
    },
    __TAURI__: {
      core: { invoke: async (cmd, args) => (calls.push([cmd, args && plain(args)]), answers[cmd] ? answers[cmd](args) : null) },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
    },
  };
  context.window = context;
  vm.createContext(context);
  for (const f of ["theme.js", "lineups.js", "matevoices.js", "hud.js"]) vm.runInContext(read(f), context, { filename: f });
  await flush();
  return Object.assign(p, {
    context,
    // (Something of the page's own, by its name.)
    its: (name) => vm.runInContext(name, context),
    mate: () => p.made.at(-1),
    widget: (id) => root.querySelector(`.widget[data-widget="${id}"]`),
    rects: () => calls.filter(([c]) => c === "hud_rects").map(([, a]) => a),
    sent: (cmd) => calls.filter(([c]) => c === cmd).map(([, a]) => a),
    ledges: () => plain(p.mate().host.ledges()),
    message: async (data) => { for (const fn of onWindow.message) fn({ data }); await flush(); },
    async resize(w, h) { Object.assign(context, { innerWidth: w, innerHeight: h }); for (const fn of onWindow.resize) fn({ type: "resize" }); await flush(); },
  });
}

await run({
  "the page has its files in their order, and a layer of its own over the widgets"() {
    const html = read("hud.html");
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    const wanted = ["matesheets.js", "matevoices.js", "mate.js", "hud.js"];
    assert.deepEqual(scripts.filter((s) => wanted.includes(s)), wanted);
    assert.match(html, /<link rel="stylesheet" href="mate\.css">/);
    const root = parse(html, {});
    const layer = root.querySelector("#companion");
    assert.equal(layer.getAttribute("aria-hidden"), "true");
    assert.ok(!layer.closest("#widgets") && !layer.classList.contains("widget"), "it's no widget");
    const css = read("hud.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const [, rule] = css.match(/#companion \{([^}]*)\}/);
    assert.match(rule, /position: absolute; inset: 0;/);
    assert.match(rule, /pointer-events: none;/);
    assert.match(rule, /overflow: clip;/, "its picture below the screen's bottom is no room to scroll, and it leaves by the sides");
    // Above the widgets, but a boss warning; below the arrange menu and the panel.
    const its = Number(rule.match(/z-index: (\d+)/)[1]);
    assert.ok(its > 0 && its < Number(css.match(/\[data-widget="boss-warnings"\] \{ z-index: (\d+)/)[1]));
    for (const id of ["arrange-menu", "widget-panel"]) assert.ok(its < Number(read("arrange.css").match(new RegExp(`#${id} \\{[^}]*z-index: (\\d+)`))[1]), id);
    // (It's in none of the lists of widgets, so it has no place in the layout or the menu.)
    const hud = read("hud.js");
    for (const name of ["DEFAULTS", "SIDE_WIDGETS", "LABELS", "MENU_GROUPS"]) assert.ok(!/companion/.test(hud.match(new RegExp(`^const ${name} = [\\s\\S]*?^[\\]}];$`, "m"))[0]), name);
  },

  async "living elsewhere, or nowhere, nothing of it is made here"() {
    for (const setup of [COMPANION({ home: "off" }), COMPANION({ home: "launcher" }), null]) {
      const p = await overlay({ setup });
      await p.tell("hud-edit", true);
      await p.tell("hud-edit", false);
      await p.tell("hud-map", true);
      await p.tell("hud-map", false);
      await p.resize(1600, 900);
      assert.deepEqual([p.made.length, p.sheetsDrawn, p.$("companion").children.length], [0, 0, 0]);
      assert.equal(p.sent("companion_setup").length, 1, "asked once");
      assert.deepEqual(p.rects().at(-1).drawn.length, 2, "the two widgets");
    }
  },

  async "it's made as the settings have it, on a layer of its own, from where you last put it"() {
    const at = { ledge: "party", along: 0.25 };
    const p = await overlay({ setup: COMPANION({ who: "merchant", size: "large", sound: false, quiet: true, roams: "much", speaks: "often", at_overlay: at, at_launcher: { ledge: "floor", along: 1 } }) });
    assert.equal(p.made.length, 1);
    const { host } = p.mate();
    assert.equal(host.root, p.$("companion"));
    assert.equal(host.place, "overlay");
    assert.equal(host.sheets, p.context.MATE_SHEETS);
    assert.equal(p.sheetsDrawn, 0, "the engine draws the one it wants");
    assert.deepEqual(plain(host.settings), { who: "merchant", home: "overlay", size: "large", sound: false, quiet: true, roams: "much", speaks: "often", touch: false, stepped: true, rate: "half" });
    assert.deepEqual(plain(host.start), at);
    assert.equal(host.onMenu, undefined, "no menu over the game");
    // The door both use, and the voices, as their files have them.
    assert.equal(host.door, p.context.MATE_DOOR);
    assert.equal(host.voices, p.its("MATE_VOICES"));
    for (const who of ["scholar", "merchant"]) for (const kind of ["nyerks", "laughs", "lines"]) assert.ok(host.voices[who][kind].every((c) => /^sounds\/shugo\/[\w-]+\.ogg$/.test(c.file) && c.text && c.seconds > 0), `${who}'s ${kind}`);
    // (There's no scene behind the overlay: no stars, no fish.)
    for (const none of ["mood", "feeds", "water", "onFeed", "bounds"]) assert.equal(host[none], undefined, none);
    // Everything the page gives is something the engine takes, by that name.
    const engine = read("mate.js");
    for (const name of Object.keys(host)) assert.match(engine, new RegExp(`host\\.${name}\\b|\\{[^}\\n]*\\b${name}\\b[^\\n]*\\} = host;`), name);
    assert.deepEqual(p.mate().took(), [["away", false], ["layoutChanged"]]);
  },

  async "it comes, changes and goes as it's told"() {
    const p = await overlay({ setup: COMPANION({ home: "off" }) });
    await p.tell("companion-setup", COMPANION());
    assert.equal(p.made.length, 1);
    const one = p.mate();
    one.took();
    await p.tell("companion-setup", COMPANION({ who: "merchant", size: "small", sound: false }));
    assert.deepEqual(one.took(), [["set", { who: "merchant", home: "overlay", size: "small", sound: false, quiet: false, roams: "some", speaks: "touch", touch: false }]], "and not a word of its rate, which stays");
    // How much it gets about, and how often it speaks by itself.
    await p.tell("companion-setup", COMPANION({ roams: "little", speaks: "sometimes" }));
    const [[, told]] = one.took("set");
    assert.deepEqual([told.roams, told.speaks], ["little", "sometimes"]);
    for (const home of ["launcher", "off"]) {
      await p.tell("companion-setup", COMPANION({ home }));
      assert.ok(p.mate().gone, home);
      assert.equal(p.rects().at(-1).drawn.length, 2, "only the widgets are left");
      await p.tell("companion-setup", COMPANION({ at_overlay: { ledge: "meter", along: 0.5 } }));
      assert.ok(!p.mate().gone);
      assert.deepEqual(plain(p.mate().host.start), { ledge: "meter", along: 0.5 });
    }
    assert.equal(p.made.length, 3, "one at a time");
  },

  async "told of a change before it has its answer, it goes by the change"() {
    let answer;
    const p = await overlay({ setup: () => new Promise((ok) => (answer = ok)) });
    await p.tell("companion-setup", COMPANION({ who: "merchant" }));
    assert.equal(p.made.length, 0, "not before the widgets are known to be in their places");
    answer(COMPANION({ home: "launcher" }));
    await flush();
    assert.equal(p.made.length, 1);
    assert.equal(p.mate().host.settings.who, "merchant");
  },

  async "it stands on the widgets that show and have an edge, and on the bottom of the screen"() {
    const on = ["meter", "boss-warnings", "boss-timers", "cubes", "party", "target", "vitals", "stagger", "attack-direction", "cast-bar", "combat-text", "action-bar", "status-effects", "character-notice"];
    const p = await overlay({ on, fades: ["target"] });
    effects(p, [[2, 2, 256, 40]]);
    const ids = () => p.ledges().map((l) => l.id);
    // Not the ones drawn in the page, nor an empty box with no panel; the notice has nothing to say.
    assert.deepEqual(ids(), ["meter", "party", "target", "action-bar", "status-effects", "floor"]);
    const box = p.widget("party").getBoundingClientRect();
    assert.deepEqual(p.ledges()[1], { id: "party", left: box.left, right: box.right, top: box.top });
    assert.deepEqual(p.ledges().at(-1), { id: "floor", floor: true, left: 0, right: 1920, top: 1080 });
    // Faded away outside combat, and back while arranging.
    await p.message({ type: "gc-fade", faded: true, meter: false });
    assert.deepEqual(ids(), ["meter", "party", "action-bar", "status-effects", "floor"]);
    await p.tell("hud-edit", true);
    assert.ok(ids().includes("target"));
    await p.tell("hud-edit", false);
    await p.message({ type: "gc-fade", faded: false });
    // Only its note to show, with empty notes hidden.
    p.doc.documentElement.classList.add("quiet-notes");
    await p.message({ type: "gc-empty", widget: "party", empty: true });
    assert.ok(!ids().includes("party"));
    await p.message({ type: "gc-empty", widget: "character-notice", empty: false });
    assert.ok(ids().includes("character-notice"));
    await p.tell("hud-widgets", ["party"]);
    assert.deepEqual(ids(), ["floor"]);
  },

  async "which widgets have an edge: a panel; one sized to what it shows, while it shows something; no other"() {
    const PANELS = ["meter", "target", "player", "party", "cooldowns", "party-cooldowns", "timers", "pets", "farm", "market-pins", "character-notice"];
    const SIZED = ["status-effects", ...[1, 2, 3, 4, 5, 6].map((n) => (n === 1 ? "action-bar" : `action-bar-${n}`)), "timer-pins", "death-popup"];
    const AIR = ["vitals", "cast-bar", "stagger", "attack-direction", "combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals"];
    const HERE = ["boss-warnings", "boss-timers", "cubes"];
    const all = [...PANELS, ...SIZED, ...AIR, ...HERE];
    const p = await overlay({ on: all });
    // (A new widget has to be put in one of the four.)
    assert.deepEqual([...all].sort(), plain(p.its("LABELS")).map(([id]) => id).sort());
    const stands = () => p.ledges().map((l) => l.id).filter((id) => id !== "floor").sort();
    const say = (widget, height) => p.message({ type: "gc-fit", widget, height, width: null });
    await p.message({ type: "gc-empty", widget: "character-notice", empty: false });
    for (const id of SIZED) await say(id, 40);
    effects(p, [[2, 2, 256, 36]]);
    assert.deepEqual(stands(), [...PANELS, ...SIZED].sort());
    // Nothing to show, it's a line a pixel or two high: there's nothing to stand on.
    for (const id of SIZED) await say(id, id === "status-effects" ? 1 : 2);
    effects(p, []);
    assert.deepEqual(stands(), [...PANELS].sort());
    // Something again, and it's told to look.
    p.mate().took();
    await say("status-effects", 24);
    effects(p, [[2, 2, 90, 20]]);
    assert.deepEqual(stands(), [...PANELS, "status-effects"].sort());
    assert.ok(p.mate().took("layoutChanged").length);
    // A panel is one however little is in it, and those that are mostly empty never are, however large.
    await say("target", 6);
    await say("vitals", 700);
    assert.deepEqual(stands(), [...PANELS, "status-effects"].sort());
    // By which of them it may go, in front: the mostly empty ones, and no other.
    const passed = p.mate().host.keepOff().map((r, i) => [r, p.its("widgetsToSee")()[i].dataset.widget]).filter(([r]) => r.pass).map(([, id]) => id);
    assert.deepEqual(plain(passed).sort(), [...AIR].sort());
  },

  async "of the status effects it's the rows that count, not their box: growing up, that's as tall as its most rows"() {
    const p = await overlay({ on: ["meter", "status-effects"], layout: { "status-effects": { x: 0.5, y: 0.25, w: 260 } } });
    const ledge = () => p.ledges().find((l) => l.id === "status-effects");
    const off = () => plain(p.mate().host.keepOff()).slice(1);
    // Its page isn't there yet: there's nothing of it to see.
    assert.deepEqual([ledge(), off()], [undefined, []]);
    // Kept as tall as six rows, with none: nothing to stand on, and nothing to keep off.
    await p.message({ type: "gc-fit", widget: "status-effects", height: 345, width: null });
    const box = p.widget("status-effects").getBoundingClientRect();
    assert.deepEqual([box.left, box.top, box.height], [960, 270, 345]);
    effects(p, []);
    assert.deepEqual([ledge(), off()], [undefined, []]);
    // A large row at the bottom, and a chip over it: it stands on the chip, and the page tells it to
    // look by itself, as the box is no other height for it.
    p.mate().took();
    effects(p, [[2, 298, 256, 45], [2, 269, 133, 25]]);
    assert.ok(p.mate().took("layoutChanged").length);
    assert.deepEqual(ledge(), { id: "status-effects", left: 962, right: 1095, top: 539 });
    // (Nothing above the edge it stands on is to be kept off, or it had no place on it.)
    assert.deepEqual(off(), [{ left: 962, top: 539, right: 1218, bottom: 613, pass: false }]);
    // Two chips beside each other on top, one of them a little lower as it comes in.
    effects(p, [[2, 298, 256, 45], [2, 269, 133, 25], [139, 276, 80, 25]]);
    assert.deepEqual(ledge(), { id: "status-effects", left: 962, right: 1179, top: 539 });
    // More than there's room for: what's past the top of its box isn't to be seen.
    effects(p, [[2, 298, 256, 45], [2, -20, 256, 45]]);
    assert.equal(ledge().top, 270);
    // Looked at once for each page, however often that's heard of.
    for (const fn of p.$("widgets").on.load) fn({ target: p.widget("status-effects").querySelector("iframe") });
    assert.equal(p.watched.length, 1);
  },

  async "a widget at the screen's edge is given as it lies there, for the engine to see what's off it"() {
    // As you put them, no widget's further out than the screen's sides and its top.
    const layout = { meter: { x: -0.2, y: 0.4 }, party: { x: 0.97, y: 0.5, w: 260, h: 150 }, target: { x: 0.4, y: -0.1, w: 380 } };
    const p = await overlay({ on: ["meter", "party", "target"], layout });
    const ledge = (id) => p.ledges().find((l) => l.id === id);
    assert.equal(ledge("meter").left, 0);
    assert.deepEqual([ledge("party").left, ledge("party").right], [1660, 1920]);
    assert.equal(ledge("target").top, 0, "at the very top: the engine has no room for it there");
    // One that's half off all the same is given whole: not cut to the screen, which would have it
    // stand at the very side of it.
    p.widget("meter").style.left = "-210px";
    p.widget("party").style.left = "1790px";
    p.widget("target").style.top = "-30px";
    assert.deepEqual([ledge("meter").left, ledge("meter").right], [-210, 210]);
    assert.deepEqual([ledge("party").left, ledge("party").right], [1790, 2050]);
    assert.equal(ledge("target").top, -30);
    const [meter] = p.mate().host.keepOff();
    assert.deepEqual([meter.left, meter.right], [-210, 210]);
    assert.deepEqual(p.ledges().at(-1), { id: "floor", floor: true, left: 0, right: 1920, top: 1080 }, "the screen itself");
  },

  async "it isn't to stop in front of a widget, one with no edge too; by a mostly empty one it may go"() {
    const p = await overlay({ on: ["meter", "boss-warnings", "vitals", "action-bar"], fades: ["meter"] });
    const off = () => plain(p.mate().host.keepOff());
    const box = (id, pass) => {
      const { left, top, right, bottom } = p.widget(id).getBoundingClientRect();
      return { left, top, right, bottom, pass };
    };
    assert.deepEqual(off(), [box("meter", false), box("boss-warnings", false), box("vitals", true), box("action-bar", false)]);
    // Faded away, there's nothing of it to cover.
    await p.message({ type: "gc-fade", faded: true, meter: true });
    assert.deepEqual(off(), [box("boss-warnings", false), box("vitals", true), box("action-bar", false)]);
  },

  async "it's told as a widget comes, goes, moves or fades, and not by its own moves"() {
    const p = await overlay({ fades: ["party"] });
    const m = p.mate();
    m.took();
    const looked = async (what, does) => {
      await does();
      assert.ok(m.took("layoutChanged").length >= 1, what);
    };
    await looked("shown", () => p.tell("hud-widgets", ["meter", "party", "target"]));
    await looked("hidden", () => p.tell("hud-widgets", ["party"]));
    await looked("sized to what it shows", () => p.message({ type: "gc-fit", widget: "party", height: 90 }));
    await looked("faded", () => p.message({ type: "gc-fade", faded: true }));
    await looked("another set to fade", () => p.tell("hud-fading", ["meter"]));
    await looked("empty", () => p.message({ type: "gc-empty", widget: "party", empty: true }));
    await looked("arranged", () => p.tell("hud-edit", true));
    m.took();
    await m.draws({ x: 1, y: 2, width: 128, height: 160 });
    m.host.onBox({ x: 1, y: 2, width: 3, height: 4 });
    await flush();
    assert.deepEqual(m.took(), []);
  },

  async "it steps aside with the widgets, and comes back with them"() {
    const p = await overlay();
    const m = p.mate();
    m.took();
    await p.tell("hud-map", true);
    assert.deepEqual(m.took("away"), [["away", true]]);
    // (The meter over a lobby's menu stays by itself.)
    await p.tell("hud-keep-meter", true);
    assert.deepEqual(m.took("away"), []);
    await p.tell("hud-map", false);
    assert.deepEqual(m.took("away"), [["away", false]]);
    // One that comes while they're aside waits with them.
    await p.tell("hud-map", true);
    await p.tell("companion-setup", COMPANION({ home: "off" }));
    await p.tell("companion-setup", COMPANION());
    assert.deepEqual(p.mate().took("away"), [["away", true]]);
  },

  // (A hidden window's page still says it's visible: only the app can tell.)
  async "with its window hidden it's away, whatever the widgets do, and back as the window is"() {
    const p = await overlay({ showing: false });
    const last = () => p.mate().took("away").at(-1);
    assert.deepEqual(last(), ["away", true], "hidden as the page came");
    await p.tell("hud-map", false);
    assert.deepEqual(last(), ["away", true], "the map gone is no window back");
    await p.tell("hud-shown", true);
    assert.deepEqual(last(), ["away", false]);
    await p.tell("hud-shown", false);
    assert.deepEqual(last(), ["away", true]);
    await p.tell("hud-map", false);
    assert.deepEqual(last(), ["away", true]);
    // One that moves in meanwhile waits too.
    await p.tell("companion-setup", COMPANION({ home: "off" }));
    await p.tell("companion-setup", COMPANION());
    assert.equal(p.made.length, 2);
    assert.deepEqual(last(), ["away", true]);
    // Shown again with the map open, it's the map that keeps it.
    await p.tell("hud-map", true);
    await p.tell("hud-shown", true);
    assert.deepEqual(last(), ["away", true]);
    await p.tell("hud-map", false);
    assert.deepEqual(last(), ["away", false]);
  },

  async "it takes the mouse while arranging, and in play only with the setting on"() {
    const p = await overlay();
    const m = p.mate();
    m.took();
    const touch = () => m.took("set").map(([, s]) => s.touch);
    await p.tell("hud-edit", true);
    assert.deepEqual(touch(), [true]);
    // (Any other change meanwhile leaves it so.)
    await p.tell("companion-setup", COMPANION({ who: "merchant" }));
    assert.deepEqual(touch(), [true]);
    await p.tell("hud-edit", false);
    const told = m.took();
    assert.deepEqual(told.filter(([w]) => w === "set").map(([, s]) => s.touch), [false]);
    // And the pointer it knew of is on nothing here any more.
    assert.ok(told.some(([w, x, y, control]) => w === "pointer" && x < 0 && y < 0 && !control));
    await p.tell("companion-setup", COMPANION({ play_touch: true }));
    assert.deepEqual(touch(), [true]);
    await p.tell("hud-edit", true);
    await p.tell("hud-edit", false);
    assert.deepEqual(touch(), [true, true]);
  },

  async "the app's told where it takes the mouse, in device pixels, and all of the screen while it's held"() {
    const p = await overlay({ on: ["party"], setup: COMPANION({ play_touch: true }), dpr: 1.5 });
    const m = p.mate();
    // (The party frames take no mouse themselves.)
    const takes = async (box) => {
      m.host.onBox(box);
      await flush();
      return p.rects().at(-1).rects;
    };
    assert.deepEqual(await takes({ x: 100, y: 200, width: 64, height: 134 }), [{ x: 150, y: 300, width: 96, height: 201 }]);
    assert.deepEqual(await takes("all"), [{ x: 0, y: 0, width: 2880, height: 1620 }]);
    assert.deepEqual(await takes(null), []);
    // The widgets' own come along as ever.
    await p.tell("hud-widgets", ["meter"]);
    assert.equal((await takes({ x: 100, y: 200, width: 64, height: 134 })).length, 2);
    // The same again isn't sent again.
    const n = p.rects().length;
    await takes({ x: 100, y: 200, width: 64, height: 134 });
    await m.draws();
    assert.equal(p.rects().length, n);
  },

  async "the app's told where it's drawn, on its way too, so it isn't taken for a menu of the game's"() {
    const p = await overlay({ on: ["party"], dpr: 1.5 });
    const m = p.mate();
    const its = () => p.rects().at(-1).drawn.slice(1);
    // (Where its own box is in the page says nothing: the engine says where it's drawn.)
    Object.assign(m.box.style, { left: "7px", top: "7px", width: "128px", height: "160px" });
    await m.draws({ x: 300, y: 400, width: 128, height: 160 });
    assert.deepEqual(its(), [{ x: 450, y: 600, width: 192, height: 240 }]);
    assert.deepEqual(p.rects().at(-1).rects, [], "it takes no mouse for that");
    // Out of sight, nowhere.
    await m.draws();
    assert.deepEqual(its(), []);
    // Told of both at once, the app is told once.
    const n = p.rects().length;
    m.host.onBox({ x: 1, y: 2, width: 3, height: 4 });
    await m.draws({ x: 1, y: 2, width: 128, height: 160 });
    assert.equal(p.rects().length, n + 1);
  },

  async "in a jump and at its door: where it's drawn is all of its way and the door, and it takes the mouse only at rest"() {
    const p = await overlay({ on: ["party"], setup: COMPANION({ play_touch: true }) });
    const m = p.mate();
    const now = () => ({ takes: p.rects().at(-1).rects, drawn: p.rects().at(-1).drawn.slice(1) });
    const its = { x: 332, y: 418, width: 64, height: 134 };
    const at = { x: 300, y: 400, width: 128, height: 160 };
    m.host.onBox(its);
    await m.draws(at);
    assert.deepEqual(now(), { takes: [its], drawn: [at] }, "standing: its body, and its picture");
    // In the air: it takes nothing, so a click under its arc is the game's; the arc is all drawn.
    const arc = { x: 300, y: 250, width: 500, height: 310 };
    m.host.onBox(null);
    await m.draws(arc);
    assert.deepEqual(now(), { takes: [], drawn: [arc] });
    // Down, and its door beside it, which is drawn and never takes the mouse.
    const down = { ...at, x: 672 };
    const door = { x: 760, y: 400, width: 128, height: 160 };
    const there = { ...its, x: 704 };
    m.host.onBox(there);
    await m.draws(down, door);
    assert.deepEqual(now(), { takes: [there], drawn: [down, door] });
    // Gone in: the door alone, and nothing to click; and then nothing at all, till it's elsewhere.
    m.host.onBox(null);
    await m.draws(door);
    assert.deepEqual(now(), { takes: [], drawn: [door] });
    await m.draws();
    assert.deepEqual(now(), { takes: [], drawn: [] });
    // Sent away in the middle of it, nothing of it is left.
    await m.draws(door);
    await p.tell("companion-setup", COMPANION({ home: "off" }));
    assert.deepEqual(now(), { takes: [], drawn: [] });
  },

  async "where it's put down is kept, for the overlay"() {
    const p = await overlay();
    p.mate().host.onPut({ ledge: "meter", along: 0.4 });
    assert.deepEqual(p.sent("set_companion"), [{ change: { atOverlay: { ledge: "meter", along: 0.4 } } }]);
  },

  async "the page another size, it's put where it belongs again"() {
    const p = await overlay();
    await p.tell("companion-setup", COMPANION({ at_overlay: { ledge: "party", along: 0.75 } }));
    await p.resize(2560, 1440);
    assert.equal(p.made.length, 2);
    assert.ok(p.made[0].gone && !p.made[1].gone);
    assert.deepEqual(plain(p.mate().host.start), { ledge: "party", along: 0.75 });
    assert.equal(p.ledges().at(-1).top, 1440);
  },

  async "it's as loud as the main volume and its own make it, and silent where that's nothing"() {
    const p = await overlay();
    const { host } = p.mate();
    const click = async (sounds) => {
      if (sounds) await p.message({ type: "gc-boss", boss: null, sounds: { on: true, volume: 80, volumes: {}, alerts: {}, casts: {}, muted: [], files: [], ...sounds } });
      host.play("sounds/nyerk-3.wav");
      await flush();
      return p.played.splice(0);
    };
    assert.deepEqual(await click(), [], "not before the settings are known");
    assert.deepEqual(await click({}), [["sounds/nyerk-3.wav", 0.8]]);
    assert.deepEqual(await click({ volumes: { companion: 50, vitals: 0 } }), [["sounds/nyerk-3.wav", 0.4]]);
    assert.deepEqual(await click({ volumes: { companion: 0 } }), []);
    // The alert sound off silences the alerts, not the companion: that's its own switch's.
    assert.deepEqual(await click({ on: false }), [["sounds/nyerk-3.wav", 0.8]]);
  },

  async "what it plays is given back, so the engine can stop it as the next begins"() {
    const p = await overlay();
    const { host } = p.mate();
    const { file } = host.voices.scholar.lines[0];
    const set = (sounds) => p.message({ type: "gc-boss", boss: null, sounds: { on: true, volume: 60, volumes: { companion: 50 }, alerts: {}, casts: {}, muted: [], files: [], ...sounds } });
    assert.equal(host.play(file), null, "nothing's playing: nothing to stop");
    await set({});
    const sound = host.play(file);
    assert.deepEqual(p.played, [[file, 0.3]], "the voice's own file, as loud as the companion is");
    assert.equal(sound.src, file);
    sound.pause();
    assert.ok(sound.stopped, "and it's the one that's playing");
    // (That it wouldn't play, or was stopped before it could, isn't an error of the page's.)
    await flush();
    for (const none of [{ volume: 0 }, { volumes: { companion: 0 } }]) {
      await set(none);
      assert.equal(host.play(file), null);
    }
    assert.equal(p.played.length, 1);
  },

  async "it hears of the pointer on a widget's own page, and of it leaving"() {
    const p = await overlay();
    const m = p.mate();
    const frame = p.widget("party").querySelector("iframe");
    frame.getBoundingClientRect = () => ({ left: 40, top: 300 });
    const page = () => {
      const doc = { on: {}, documentElement: new PageNode("html", {}), addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn) };
      return doc;
    };
    // (One that has only begun to load has no root yet.)
    frame.contentDocument = { documentElement: null, addEventListener: () => assert.fail("not a page yet") };
    for (const fn of p.$("widgets").on.load) fn({ target: frame });
    // Loaded, and loaded again.
    for (const doc of [page(), page()]) {
      frame.contentDocument = doc;
      for (let i = 0; i < 2; i += 1) for (const fn of p.$("widgets").on.load) fn({ target: frame });
      assert.equal(doc.on.pointermove.length, 1, "once a page");
      m.took();
      doc.on.pointermove[0]({ clientX: 5, clientY: 6, target: { control: true } });
      doc.documentElement.fire("pointerleave");
      const [[, ...on], [, x, y, control]] = m.took("pointer");
      assert.deepEqual(on, [45, 306, true]);
      assert.ok(x < 0 && y < 0 && !control);
    }
    // Gone, its pages are left alone.
    await p.tell("companion-setup", COMPANION({ home: "off" }));
    frame.contentDocument.on.pointermove[0]({ clientX: 5, clientY: 6, target: {} });
    assert.deepEqual(m.took("pointer"), []);
  },
});
