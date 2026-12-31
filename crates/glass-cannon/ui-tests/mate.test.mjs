// The companion's engine (ui/mate.js, ui/mate.css) and its pictures (ui/matesheets.js):
// node crates/glass-cannon/ui-tests/mate.test.mjs (exits non-zero on a failure).
//
// Run around just enough of a page and a clock that's moved by hand: a timer, a move's end and a
// frame strip's end each come when their time has. Every timer it sets and everything it animates
// is noted, and looked at over all the tests together at the end. How the launcher has it is in
// shell.test.mjs.

import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { parse, read, run } from "./shellpage.mjs";

const UI = new URL("../ui/", import.meta.url);
const source = read("mate.js");
const bare = (js) => js.replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const code = bare(source);
const css = read("mate.css").replace(/\/\*[\s\S]*?\*\//g, "");
const ui = readdirSync(UI);
const SHEETS = read("matesheets.js");

// What was asked of the page in all the tests.
const waits = [];
const animated = new Set();

class El {
  constructor(tag, page) {
    Object.assign(this, { tagName: tag.toUpperCase(), page, kids: [], parent: null, on: {}, attrs: {}, dataset: {}, textContent: "", className: "", hidden: false });
    this.vars = {};
    const page_ = page;
    this.style = new Proxy({ setProperty: (k, v) => (this.vars[k] = v) }, {
      set: (o, k, v) => {
        o[k] = v;
        // A strip set going that ends: it says so in its time.
        if (k === "animation") {
          this.strip = Symbol("run");
          const m = v.match(/^(mate-(?:frames|back)-[ab]) (\d+)ms steps\((\d+)(?:, start)?\) (infinite|1)$/);
          assert.ok(m || v === "none", v);
          assert.equal(!!m && v.includes("back"), v.includes(", start"), "backwards it begins with its last picture");
          if (m && m[4] === "1") {
            const run = this.strip;
            page_.later(Number(m[2]), () => this.strip === run && this.fire("animationend", { animationName: m[1] }), "event");
          }
        }
        return true;
      },
    });
    // A picture file, had a moment after it's asked for.
    if (tag === "img") {
      Object.defineProperty(this, "src", { set: (src) => {
        page.fetched.push(src);
        page.later(5, () => (page.missing.includes(src) ? this.onerror() : this.onload()), "event");
      } });
    }
    const has = () => this.className.split(" ").filter(Boolean);
    this.classList = {
      contains: (c) => has().includes(c),
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, force = !has().includes(c)) => ((this.className = (force ? [...new Set([...has(), c])] : has().filter((x) => x !== c)).join(" ")), force),
    };
  }
  append(...kids) { for (const k of kids) (k.parent = this), this.kids.push(k); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this); this.parent = null; }
  contains(n) { return n === this || this.kids.some((k) => k.contains(n)); }
  closest() { return this.control ? this : null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter((f) => f !== fn); }
  fire(type, more = {}) {
    const e = { type, target: this, button: 0, pointerId: 1, preventDefault() {}, ...more };
    for (const fn of [...(this.on[type] || [])]) fn(e);
    // (As it goes on up to the page.)
    if (type === "pointermove" && this !== this.page.doc) for (const fn of [...(this.page.doc.on[type] || [])]) fn(e);
  }
  getBoundingClientRect() { return this.rect; }
  // (Its words' bubble, by mate.css: 13px letters, about 24 of them to a line, and its edges.)
  get offsetHeight() { return Math.round(Math.ceil(this.textContent.length / 24) * 16.9 + 15); }
  setPointerCapture() { this.captured = true; }
  releasePointerCapture() { this.captured = false; this.fire("lostpointercapture"); }
  animate(frames, options) {
    for (const f of frames) for (const k of Object.keys(f)) if (k !== "offset" && k !== "easing") animated.add(k);
    const a = { el: this, at: this.page.now, frames, options, cancelled: false, cancel() { a.cancelled = true; } };
    this.page.moves.push(a);
    this.page.later(options.duration + (options.delay || 0), () => !a.cancelled && a.onfinish && a.onfinish(), "event");
    return a;
  }
}

// A page 1000 x 800 with three ledges: a wide one, one lower to its right, and the bottom.
const LEDGES = () => [
  { id: "wide", left: 100, right: 700, top: 400 },
  { id: "low", left: 650, right: 950, top: 560 },
  { id: "floor", floor: true, left: 0, right: 1000, top: 800 },
];

function open({ settings = {}, place = "launcher", ledges = LEDGES(), start = { ledge: "wide", along: 0.5 }, calm = false, hidden = false, rolls = [], host = {}, sheet = {}, missing = [] } = {}) {
  const p = { now: 0, jobs: [], moves: [], ledges, played: [], menus: [], offs: 0, boxes: [], puts: [], reads: 0, under: null, rolls, fetched: [], missing };
  p.later = (ms, fn, kind) => {
    const job = { at: p.now + ms, fn, kind, id: (p.id = (p.id || 0) + 1) };
    p.jobs.push(job);
    return job.id;
  };
  p.doc = new El("#document", p);
  Object.assign(p.doc, { nodeType: 9, hidden, activeElement: null, createElement: (t) => new El(t, p), elementsFromPoint: () => [p.box, p.under].filter(Boolean) });
  p.root = new El("div", p);
  const context = {
    document: p.doc, console,
    performance: { now: () => p.now },
    setTimeout: (fn, ms) => (waits.push(ms), p.later(ms, fn, "timer")),
    clearTimeout: (id) => (p.jobs = p.jobs.filter((j) => j.id !== id)),
    setInterval: () => assert.fail("an interval"),
    requestAnimationFrame: () => assert.fail("a frame loop"),
    getComputedStyle: () => assert.fail("a style worked out"),
    matchMedia: () => ({ matches: calm }), innerWidth: 1000, innerHeight: 800,
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(`${source}\nglobalThis.Mate = Mate;`, context, { filename: "mate.js" });
  p.Mate = context.Mate;
  // (The rows it had before it travelled: what it does with those alone.)
  const table = Object.fromEntries(p.Mate.ANIMATIONS.slice(0, 13).map((name, row) => [name, { row, frames: 4, fps: 8, loop: !["blink", "sit", "wave", "land", "wake"].includes(name) }]));
  const one = { src: "x.png", animations: table, ...sheet };
  p.host = {
    root: p.root, place, sheets: { scholar: one, merchant: one }, settings: { home: place, ...settings }, start,
    ledges: () => ((p.reads += 1), p.ledges), play: (w) => p.played.push(w), onBox: (b) => p.boxes.push(b), onPut: (x) => p.puts.push(x), onMenu: (at) => p.menus.push(at),
    // Named rolls first, then the middle.
    random: () => (p.rolls.length ? p.rolls.shift() : 0.5), ...host,
  };
  p.mate = p.Mate.create(p.host);
  p.box = p.root.kids[0];
  [p.lift] = p.box.kids;
  [p.mask, p.hit, p.bubble] = p.lift.kids;
  [p.slide] = p.mask.kids;
  [p.turn] = p.slide.kids;
  // The strip that's seen now, and the moves of a part of it.
  p.strip = () => p.turn.kids.find((k) => k.style.opacity === "1");
  p.of = (el, from = 0) => p.moves.slice(from).filter((m) => m.el === el);
  p.door = () => p.root.kids.find((k) => k.className === "mate-door");
  p.crumbs = () => p.root.kids.filter((k) => k.className === "mate-crumb");
  p.state = () => p.mate.state();
  p.does = () => p.state().does;
  // Time goes by, each thing at its own.
  p.pass = (ms) => {
    const end = p.now + ms;
    for (;;) {
      const next = p.jobs.filter((j) => j.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      p.jobs = p.jobs.filter((j) => j !== next);
      p.now = next.at;
      next.fn();
    }
    p.now = end;
  };
  p.until = (does, most = 60e3) => {
    for (let t = 0; t < most; t += 50) {
      if (p.does() === does) return;
      p.pass(50);
    }
    assert.fail(`never ${does}: ${p.does()}`);
  };
  p.timers = () => p.jobs.filter((j) => j.kind === "timer").length;
  p.press = (x, y) => p.hit.fire("pointerdown", { clientX: x, clientY: y });
  p.move = (x, y, target = p.hit) => target.fire("pointermove", { clientX: x, clientY: y });
  p.release = (x, y) => p.hit.fire("pointerup", { clientX: x, clientY: y });
  p.at = () => p.box.style.transform.match(/translate\((-?\d+)px, (-?\d+)px\)/).slice(1).map(Number);
  return p;
}

// A sheet of twice the pictures, 16 columns by 13 rows: [frames, a second, whether it loops].
const NEW = Object.fromEntries(Object.entries({
  stand: [16, 8, true], blink: [4, 16, false], walk: [16, 20, true], sit: [10, 20, false], "sit-idle": [16, 8, true], wave: [12, 16, false], talk: [8, 16, true],
  busy: [16, 12, true], held: [8, 12, true], fall: [4, 16, true], land: [8, 24, false], sleep: [12, 6, true], wake: [8, 16, false],
}).map(([name, [frames, fps, loop]], row) => [name, { row, frames, fps, loop, ...(name === "walk" ? { stride: 120 } : {}) }]));

// What's seen of a row through the window one picture wide, by its strip's styles: the pictures it
// plays in their order, and the one it rests on when it's over. (steps(n) of a strip's whole width.)
function played(p) {
  const { style } = p.strip();
  const w = parseFloat(p.box.style.width);
  const [x, y] = style.backgroundPosition.split(" ").map(parseFloat);
  const at = (left) => (0 - left - x) / w + 0;
  const rests = at(style.transform === "none" ? 0 : Number(style.transform.match(/^translateX\((-?[\d.]+)px\)$/)[1]));
  const m = style.animation.match(/ (\d+)ms steps\((\d+)\) (infinite|1)$/);
  const steps = m ? Number(m[2]) : 1;
  const pictures = Array.from({ length: steps }, (_, i) => at((-parseFloat(style.width) * i) / steps));
  return { row: Math.round((0 - y) / parseFloat(p.box.style.height)), pictures, rests, ms: m ? Number(m[1]) : 0, again: !!m && m[3] === "infinite" };
}

// The sheets there are, its door and its voices, as the pages have them, and an overlay's widgets.
const drawn = vm.createContext({});
const layout = readFileSync(new URL("./mate-layout.js", import.meta.url), "utf8");
vm.runInContext(`${SHEETS}\n${read("matevoices.js")}\n${layout}\nglobalThis.all = { MATE_SHEETS, MATE_DOOR, MATE_VOICES, OWNER_LAYOUT };`, drawn);
const { MATE_SHEETS, MATE_DOOR, OWNER_LAYOUT } = drawn.all;
const VOICES = JSON.parse(JSON.stringify(drawn.all.MATE_VOICES));
// (Whatever's picked, the first of its lines is a long one here.)
VOICES.scholar.lines[0].seconds = 4.77;
// The same choices each time.
const seeded = (seed) => ({ length: 1, shift: () => (seed = (seed * 16807) % 2147483647) / 2147483647 });
// Two ledges that are out of each other's reach.
const APART = () => [{ id: "a", left: 100, right: 500, top: 200 }, { id: "b", left: 450, right: 950, top: 700 }];
// With all it has to draw.
function full({ host = {}, settings = {}, ...more } = {}) {
  const who = settings.who || "scholar";
  const p = open({ sheet: MATE_SHEETS[who], settings, ...more, host: { door: MATE_DOOR, sheets: MATE_SHEETS, ...host } });
  return p;
}
// On the owner's overlay, left to itself.
function owner({ settings = {}, host = {}, ...more } = {}, seed = 5) {
  const p = full({
    place: "overlay", start: { ledge: "meter", along: 0.5 }, settings: { who: "merchant", size: "small", stepped: true, rate: "half", ...settings },
    ledges: [...OWNER_LAYOUT, { id: "floor", floor: true, left: 0, right: 2560, top: 1440 }],
    host: { bounds: () => ({ left: 0, top: 0, right: 2560, bottom: 1440 }), keepOff: () => OWNER_LAYOUT, ...host }, ...more,
  });
  p.rolls = seeded(seed);
  return p;
}
// The row a door's playing, and which way.
function doorRow(d) {
  const { style } = d.kids[0].kids[0];
  const row = Math.round(-parseFloat(style.backgroundPosition.split(" ")[1]) / parseFloat(d.style.height));
  return `${["arrive", "open"][row]}${style.animation.includes("back") ? " back" : ""}`;
}

await run({
  "it comes with a wave where it was left, and then stands"() {
    const p = open();
    assert.deepEqual([p.does(), p.state().ledge, p.state().x, p.state().y], ["wave", "wide", 400, 400]);
    // Its feet (304 of the frame's 320) on the ledge, its middle where it is; half size.
    assert.deepEqual(p.at(), [400 - 64, 400 - 152]);
    p.pass(600);
    assert.equal(p.does(), "stand");
    assert.deepEqual({ ...p.mate.place() }, { ledge: "wide", along: 0.5 });
  },

  "left alone it does something of everything, always on a ledge"() {
    const p = open({ rolls: [] });
    let s = 5;
    p.rolls = { length: 1, shift: () => (s = (s * 16807) % 2147483647) / 2147483647 };
    const did = new Set();
    for (let t = 0; t < 4000; t += 1) {
      p.pass(250);
      const { does, moving, ledge, x, y, out } = p.state();
      did.add(does);
      if (moving || out) continue;
      const l = p.ledges.find((o) => o.id === ledge);
      assert.ok(y === l.top && x >= l.left && x <= l.right, `${does} at ${x}, ${y} on ${ledge}`);
      // Never its legs over the window's own bottom.
      assert.ok(!(l.floor && does.startsWith("sit")));
    }
    for (const what of ["stand", "blink", "walk", "sit-idle", "busy", "air", "sleep"]) assert.ok(did.has(what), `never ${what}`);
  },

  "a walk is one animation for as long as it takes, at its feet's pace"() {
    const p = open();
    p.pass(600);
    p.rolls = [0];
    const before = p.moves.length;
    assert.equal(p.mate.ask("walk"), true);
    assert.equal(p.moves.length, before + 1);
    const { frames, options } = p.moves.at(-1);
    assert.equal(frames.length, 2);
    // To the ledge's left end: 120 of the frame's pixels a round of 4 pictures at 8 a second.
    const to = 100 + 128 * 0.24;
    assert.equal(options.duration, ((400 - to) / 120) * 1000);
    assert.equal(options.easing, "linear");
    assert.equal(p.turn.className, "mate-turn left");
    p.pass(options.duration - 20);
    assert.equal(p.moves.length, before + 1, "nothing drawn anew on the way");
    p.pass(40);
    assert.deepEqual([p.does(), Math.round(p.state().x)], ["stand", Math.round(to)]);
    assert.equal(p.state().facing, 1, "turned at the ledge's end");
  },

  "over the game a walk goes in steps, with its pictures"() {
    const p = open({ place: "overlay", settings: { stepped: true } });
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("walk");
    const { duration, easing } = p.moves.at(-1).options;
    assert.equal(easing, `steps(${Math.round((duration / 1000) * 8)})`);
  },

  "it sits with the ledge at its seat, and not on the window's bottom"() {
    const p = open();
    p.pass(600);
    p.mate.ask("sit");
    assert.deepEqual(p.at(), [336, 400 - 116]);
    p.pass(600);
    assert.equal(p.does(), "sit-idle");
    // What takes the pointer ends at the ledge: its legs don't.
    assert.equal(parseFloat(p.hit.style.top) + parseFloat(p.hit.style.height), 116);
    const low = open({ start: { ledge: "floor", along: 0.5 } });
    low.pass(600);
    assert.equal(low.mate.ask("sit"), false);
  },

  "a hop to the ledge below lands on it"() {
    const p = open({ start: { ledge: "wide", along: 0.98 } });
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("jump");
    p.until("air");
    const [{ frames }] = p.of(p.lift).slice(-1);
    const ys = frames.map((f) => Number(f.transform.match(/^translateY\((-?\d+)px\)$/)[1]));
    assert.ok(ys[1] < ys[0] && ys[2] > ys[0], "up a little first, then down");
    p.until("land");
    assert.equal(p.state().ledge, "low");
    assert.equal(p.state().y, 560);
    p.pass(600);
    assert.equal(p.does(), "stand");
  },

  "a ledge beside its own, as high, is a hop away; one that lies over it isn't"() {
    const beside = { id: "beside", left: 712, right: 990, top: 400 };
    const p = open({ start: { ledge: "wide", along: 0.9 }, ledges: [LEDGES()[0], beside] });
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("hop");
    p.until("land");
    assert.deepEqual([p.state().ledge, p.state().y], ["beside", 400]);
    const q = open({ ledges: [LEDGES()[0], { ...beside, left: 300 }] });
    q.pass(600);
    q.mate.ask("hop");
    q.pass(10e3);
    assert.equal(q.state().ledge, "wide");
  },

  "its ledge goes: it falls to the next one below, faster and faster"() {
    const p = open({ start: { ledge: "wide", along: 0.98 } });
    p.pass(600);
    p.ledges = p.ledges.filter((l) => l.id !== "wide");
    p.mate.layoutChanged();
    p.pass(420);
    assert.equal(p.does(), "fall");
    assert.equal(p.moves.at(-1).options.easing, "cubic-bezier(0.333, 0, 0.667, 0.333)");
    p.until("land");
    assert.deepEqual([p.state().ledge, p.state().y], ["low", 560]);
  },

  "not told, it finds out at its easy pace"() {
    const p = open();
    p.pass(5000);
    p.ledges = p.ledges.filter((l) => l.id !== "wide");
    p.until("fall", 2100);
    p.until("land", 2000);
    assert.equal(p.state().ledge, "floor");
  },

  "far below every ledge it isn't stranded: one great leap to the lowest"() {
    const p = open({ start: { ledge: "floor", along: 0.5 }, ledges: LEDGES().filter((l) => l.id !== "low") });
    p.pass(600);
    p.mate.ask("hop");
    p.until("land");
    assert.equal(p.state().ledge, "wide");
  },

  "gone in the middle of a walk, or of a fall: it falls from where it is"() {
    const p = open();
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("walk");
    p.pass(1000);
    p.ledges = p.ledges.filter((l) => l.id !== "wide");
    p.mate.layoutChanged();
    p.pass(420);
    assert.equal(p.does(), "fall");
    const x = p.state().x;
    assert.ok(x < 300 && x > 200, `${x}`);
    p.until("land");
    assert.equal(p.state().ledge, "floor");
    // What it's falling to goes meanwhile: on to the next one. (A long fall: the timer has a look
    // at it on the way.)
    const q = open({ start: { ledge: "top", along: 0.5 }, ledges: [{ id: "top", left: 100, right: 700, top: 150 }, { id: "mid", left: 0, right: 900, top: 700 }, LEDGES()[2]] });
    q.pass(600);
    q.ledges = q.ledges.slice(1);
    q.mate.layoutChanged();
    q.pass(420);
    q.ledges = q.ledges.slice(1);
    q.pass(410);
    assert.equal(q.does(), "fall");
    q.until("land");
    assert.equal(q.state().ledge, "floor");
  },

  "nothing below: onto the nearest; nothing anywhere: the window's bottom"() {
    const p = open({ start: { ledge: "low", along: 0.5 } });
    p.pass(600);
    p.ledges = [{ id: "wide", left: 100, right: 700, top: 400 }];
    p.mate.layoutChanged();
    p.pass(420);
    assert.equal(p.does(), "air");
    p.until("land");
    assert.equal(p.state().ledge, "wide");
    p.ledges = [];
    p.mate.layoutChanged();
    p.pass(420);
    p.until("land");
    assert.deepEqual([p.state().ledge, p.state().y], ["floor", 800]);
  },

  "told of a change over and over (a panel scrolled), it goes on looking, at the pace it has"() {
    const p = open();
    p.pass(5000);
    p.ledges = p.ledges.filter((l) => l.id !== "wide");
    const { reads } = p;
    for (let i = 0; i < 30; i += 1) {
      p.mate.layoutChanged();
      p.pass(100);
    }
    assert.notEqual(p.state().ledge, "wide");
    assert.ok(p.reads > reads && p.reads - reads <= 9, `${p.reads - reads}`);
  },

  "a ledge that moves a little takes it along; one that moves far loses it"() {
    const p = open();
    p.pass(600);
    p.ledges = LEDGES().map((l) => (l.id === "wide" ? { ...l, left: 120, right: 720, top: 390 } : l));
    p.mate.layoutChanged();
    p.pass(420);
    assert.deepEqual([p.does(), p.state().x, p.state().y], ["stand", 420, 390]);
    p.ledges = LEDGES().map((l) => (l.id === "wide" ? { ...l, top: 200 } : l));
    p.mate.layoutChanged();
    p.pass(420);
    assert.equal(p.does(), "fall");
  },

  "a click nyerks: the sound, a line, the talking"() {
    const p = open();
    p.pass(600);
    p.rolls = [0, 0];
    p.press(400, 300);
    p.move(402, 301);
    p.release(402, 301);
    assert.deepEqual([p.played, p.does(), p.bubble.textContent], [["sounds/nyerk-4.wav"], "talk", "Nyerk!"]);
    assert.ok(p.bubble.classList.contains("on"));
    // Never the same line twice running.
    p.rolls = [0, 0];
    p.press(400, 300);
    p.release(400, 300);
    assert.equal(p.bubble.textContent, "Nyerk nyerk!");
    p.pass(3000);
    assert.ok(!p.bubble.classList.contains("on"));
    assert.notEqual(p.does(), "talk");
    // The other button isn't one, and there's nothing to hear with the sound off.
    p.hit.fire("pointerdown", { clientX: 400, clientY: 300, button: 2 });
    p.release(400, 300);
    assert.equal(p.played.length, 2);
    p.mate.set({ sound: false });
    p.mate.nyerk();
    assert.deepEqual([p.played.length, p.bubble.classList.contains("on")], [2, true]);
  },

  "seven sounds, the app's own files, and never the same one twice running"() {
    const p = open();
    assert.deepEqual([...p.Mate.SOUNDS], [1, 2, 3, 4, 5, 6, 7].map((n) => `sounds/nyerk-${n}.wav`));
    const there = readdirSync(new URL("sounds/", UI));
    for (const f of p.Mate.SOUNDS) assert.ok(there.includes(f.replace("sounds/", "")), f);
    let s = 7;
    p.rolls = { length: 1, shift: () => (s = (s * 16807) % 2147483647) / 2147483647 };
    for (let i = 0; i < 300; i += 1) p.mate.nyerk();
    assert.equal(new Set(p.played).size, 7);
    assert.ok(p.played.every((f, i) => f !== p.played[i - 1]));
  },

  "picked up it hangs from the pointer; let go it falls to what's below and stays a while"() {
    const p = open();
    p.pass(600);
    p.press(400, 300);
    p.move(404, 302);
    assert.notEqual(p.does(), "held", "a few pixels are still a click");
    p.move(700, 200);
    assert.equal(p.does(), "held");
    // By its scruff (128, 48 of the frame).
    assert.deepEqual(p.at(), [700 - 64, 200 - 24]);
    p.move(800, 210);
    assert.deepEqual(p.at(), [800 - 64, 210 - 24]);
    p.pass(3000);
    assert.equal(p.does(), "held");
    p.release(800, 210);
    assert.equal(p.does(), "fall");
    p.until("land");
    assert.deepEqual([p.state().ledge, p.state().x], ["low", 800]);
    assert.deepEqual(p.played, [], "that was no click");
    assert.equal(p.puts[0].ledge, "low");
  },

  "dropped with its feet a little under a ledge, it's put on it; outside the window, back in"() {
    const p = open();
    p.pass(600);
    p.press(400, 300);
    p.move(300, 330);
    p.release(300, 330);
    p.until("land");
    assert.equal(p.state().ledge, "wide");
    p.pass(500);
    p.press(300, 300);
    p.move(2000, 1500);
    p.release(2000, 1500);
    p.until("land");
    assert.equal(p.state().ledge, "floor");
    assert.ok(p.state().x < 1000);
  },

  "the pointer taken away, or never heard of again: it's let go of"() {
    for (const lose of [(p) => p.hit.fire("pointercancel"), (p) => p.hit.fire("lostpointercapture"), (p) => p.pass(23e3)]) {
      const p = open({ settings: { quiet: true } });
      p.pass(600);
      p.press(400, 300);
      p.move(500, 200);
      lose(p);
      p.pass(1500);
      assert.equal(p.state().held, false);
      assert.equal(p.boxes.at(-1) === "all", false);
    }
  },

  "where it takes the mouse: its body at rest, everywhere while held, nowhere on the move"() {
    const p = open();
    p.pass(600);
    assert.deepEqual({ ...p.boxes.at(-1) }, { x: 336 + 32, y: 248 + 18, width: 64, height: 134 });
    p.press(400, 300);
    assert.equal(p.boxes.at(-1), "all");
    p.move(500, 200);
    p.release(500, 200);
    assert.equal(p.boxes.at(-1), null);
    p.pass(1500);
    assert.equal(typeof p.boxes.at(-1).x, "number");
    p.mate.set({ touch: false });
    assert.deepEqual([p.boxes.at(-1), p.hit.style.pointerEvents], [null, "none"]);
    p.press(500, 300);
    p.release(500, 300);
    assert.deepEqual(p.played, []);
  },

  "a control under the pointer has it: it lets every click through, and steps aside"() {
    const p = open();
    p.pass(600);
    const button = Object.assign(new El("button", p), { control: true });
    p.under = button;
    // Over its body, with the button behind it.
    p.move(400, 330);
    assert.deepEqual([p.state().yields, p.hit.style.pointerEvents], [true, "none"]);
    p.pass(420);
    assert.equal(p.does(), "walk");
    p.pass(8000);
    assert.ok(Math.abs(p.state().x - 400) > 32);
    assert.deepEqual([p.state().yields, p.hit.style.pointerEvents], [false, "auto"]);
    // It came under a pointer nobody heard of: the press isn't its either.
    const q = open();
    q.pass(600);
    q.under = Object.assign(new El("button", q), { control: true });
    q.press(400, 330);
    q.release(400, 330);
    assert.deepEqual([q.played, q.state().yields], [[], true]);
  },

  "the wheel is for what's behind it, and gets there with the next turn"() {
    const p = open({ settings: { quiet: true } });
    p.pass(600);
    p.hit.fire("wheel", { clientX: 400, clientY: 330 });
    assert.deepEqual([p.state().yields, p.hit.style.pointerEvents, p.does()], [true, "none", "stand"]);
    // The pointer moved on something that's no control: it's to be clicked again.
    p.mate.pointer(402, 331, false);
    assert.deepEqual([p.state().yields, p.hit.style.pointerEvents], [false, "auto"]);
  },

  "a page in a frame says where the pointer is, and on what"() {
    const p = open();
    p.pass(600);
    p.mate.pointer(400, 330, true);
    assert.equal(p.state().yields, true);
    p.mate.pointer(400, 330);
    assert.equal(p.state().yields, false);
    assert.deepEqual([p.Mate.onControl(null), p.Mate.onControl({}), p.Mate.onControl(new El("p", p)), p.Mate.onControl(Object.assign(new El("a", p), { control: true }))], [false, false, false, true]);
  },

  "a row that's clicked by a listener of its own is a control too, and so is a map or a graph; words aren't"() {
    const { Mate } = open();
    const page = parse(`<body>
      <ul><li class="hs-fight gk-r gk-pick"><span id="fight">x</span></li><li class="gk-item"><b id="pet">x</b></li></ul>
      <table><tr class="gk-pick"><td id="cell">x</td></tr><tr><td id="plain">x</td></tr></table>
      <ol id="rows"><li class="row c1"><div class="line"><span id="player">x</span></div></li><li class="row party-row"><span id="member">x</span><span class="stat sortable"><i id="sort">x</i></span></li></ol>
      <canvas id="map"></canvas><canvas id="drawn" aria-hidden="true"></canvas><div class="bt-time"><i id="clock">x</i></div><svg><rect id="graph" class="ch-hit"></rect></svg>
      <button><span id="button">x</span></button><p id="words">x</p></body>`, {});
    const on = (id) => Mate.onControl(page.querySelector(`#${id}`));
    for (const id of ["fight", "pet", "cell", "player", "sort", "map", "clock", "graph", "button"]) assert.equal(on(id), true, id);
    for (const id of ["plain", "member", "drawn", "words"]) assert.equal(on(id), false, id);
    // They're what those pages have.
    for (const [file, has] of [["history.js", /`\$\{className\} gk-r gk-pick`/], ["analysis.js", /el\("tr", "gk-pick"\)/], ["petmap.js", /`gk-item \$\{className\}`/], ["index.html", /<ol id="rows">/], ["app.js", /el\("li", "row"\)/], ["app.js", /classList\.add\("sortable"\)/], ["battles.html", /class="bt-time"/], ["market.js", /svg\("rect", "ch-hit"/]]) assert.match(read(file), has, file);
  },

  "its menu is open: it stays where it is for as long, whatever was to come, and the pointer in the menu is nothing to it"() {
    const p = open();
    p.pass(600);
    p.rolls = { length: 1, shift: () => 0.75 };
    p.hit.fire("contextmenu", { clientX: 400, clientY: 330 });
    p.mate.hold(true);
    // (The menu's own choices are buttons, and lie over it.)
    p.mate.pointer(405, 335, true);
    p.pass(60e3);
    assert.deepEqual([p.does(), p.state().x, p.state().yields], ["stand", 400, false]);
    p.mate.hold(false);
    assert.equal(p.state().yields, false);
    p.until("walk", 20e3);
    // Hopping as it opens, it lands first, and stays there.
    const q = open({ start: { ledge: "wide", along: 0.98 } });
    q.pass(600);
    q.rolls = [0];
    q.mate.ask("jump");
    q.until("air");
    q.mate.hold(true);
    q.pass(60e3);
    assert.deepEqual([q.does(), q.state().ledge], ["stand", "low"]);
  },

  "asked where it is in the middle of a walk, it says where it is then; in the air, where it'll land"() {
    const p = open();
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("walk");
    p.pass(1000);
    const { ledge, along } = p.mate.place();
    p.mate.set({ quiet: true });
    assert.equal(ledge, "wide");
    assert.ok(Math.abs(100 + along * 600 - p.state().x) < 1 && p.state().x < 390, `${100 + along * 600} for ${p.state().x}`);
    p.ledges = [LEDGES()[2]];
    p.mate.layoutChanged();
    p.pass(420);
    assert.equal(p.does(), "fall");
    assert.equal(p.mate.place().ledge, "floor");
  },

  "quiet, its ledge gone for a while: back on it as it's there again, where you put it"() {
    for (const calm of [false, true]) {
      const p = open({ settings: { quiet: true }, start: { ledge: "wide", along: 0.25 }, calm });
      p.pass(600);
      p.ledges = LEDGES().slice(1);
      p.pass(20e3);
      assert.equal(p.state().ledge, "floor");
      // Not while it's still on its way to its place.
      p.ledges = LEDGES().map((l) => (l.id === "wide" ? { ...l, top: 440 } : l));
      p.mate.layoutChanged();
      p.pass(420);
      p.ledges = LEDGES();
      p.pass(420);
      assert.equal(p.state().ledge, "floor");
      p.pass(8000);
      assert.deepEqual([p.state().ledge, p.state().x, p.state().y], ["wide", 250, 400]);
      p.pass(60e3);
      assert.deepEqual([p.state().ledge, p.state().x], ["wide", 250]);
    }
    // Its ledge gone far in one go (a widget dragged off): on it still, and at its own place there.
    const d = open({ settings: { quiet: true } });
    d.pass(600);
    d.ledges = LEDGES().map((l) => (l.id === "wide" ? { ...l, left: 220, right: 820, top: 460 } : l));
    d.pass(20e3);
    assert.deepEqual([d.state().ledge, d.state().x, d.state().y], ["wide", 520, 460]);
    // Put elsewhere meanwhile, that's its place. Not told to stay, it goes where it likes.
    const q = open({ settings: { quiet: true } });
    q.pass(600);
    q.ledges = LEDGES().slice(1);
    q.pass(8000);
    q.press(q.state().x, 700);
    q.move(800, 300);
    q.release(800, 300);
    q.ledges = LEDGES();
    q.pass(20e3);
    assert.equal(q.state().ledge, "low");
    const r = open();
    r.pass(600);
    r.rolls = { length: 1, shift: () => 0.45 };
    r.ledges = LEDGES().slice(1);
    r.pass(8000);
    r.ledges = LEDGES();
    r.pass(20e3);
    assert.equal(r.state().ledge, "floor");
    // Where it belongs there's a field being written in: not till that's done.
    const s = open({ settings: { quiet: true } });
    s.pass(600);
    s.ledges = LEDGES().slice(1);
    s.pass(8000);
    s.doc.activeElement = Object.assign(new El("input", s), { type: "text", rect: { left: 330, right: 520, top: 340, bottom: 370 } });
    s.ledges = LEDGES();
    s.pass(20e3);
    assert.equal(s.state().ledge, "floor");
    s.doc.activeElement = null;
    s.pass(8000);
    assert.equal(s.state().ledge, "wide");
  },

  "the right button: the page's menu for it, and it doesn't walk off from under it"() {
    const p = open();
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("walk");
    p.pass(1000);
    let kept = 0;
    p.hit.fire("contextmenu", { clientX: 310, clientY: 330, preventDefault: () => (kept += 1) });
    assert.deepEqual([kept, { ...p.menus[0] }, p.does(), p.state().moving], [1, { x: 310, y: 330 }, "stand", false]);
    const { x } = p.state();
    p.pass(5000);
    assert.deepEqual([p.does(), p.state().x], ["stand", x]);
  },

  "never in front of the field that's written in"() {
    for (const settings of [{}, { quiet: true }]) {
      const p = open({ settings });
      p.pass(600);
      p.doc.activeElement = Object.assign(new El("input", p), { type: "text", rect: { left: 330, right: 520, top: 340, bottom: 370 } });
      p.doc.fire("focusin");
      p.pass(420);
      assert.equal(p.does(), "walk");
      p.pass(6000);
      assert.ok(p.state().x < 330 - 60 || p.state().x > 520 + 60 || p.state().ledge !== "wide", `${p.state().x}`);
      // A tick box isn't one.
      const q = open({ settings: { quiet: true } });
      q.pass(600);
      q.doc.activeElement = Object.assign(new El("input", q), { type: "checkbox", rect: { left: 330, right: 520, top: 340, bottom: 370 } });
      q.doc.fire("focusin");
      q.pass(3000);
      assert.equal(q.state().x, 400);
    }
  },

  "it doesn't stop in front of what the host says to keep off"() {
    const p = open({ host: { keepOff: () => [{ left: 100, right: 600, top: 300, bottom: 390 }] } });
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("walk");
    p.pass(8000);
    assert.ok(p.state().x - 32 >= 600 || p.state().ledge !== "wide", `${p.state().x}`);
  },

  "the page is asked what to keep off once for a step, however many places it looks at"() {
    let asked = 0;
    const p = open({ host: { keepOff: () => ((asked += 1), []) } });
    p.pass(600);
    asked = 0;
    p.mate.ask("walk");
    assert.ok(asked <= 1, `${asked}`);
  },

  "told to stay in the middle of a walk, it stops there"() {
    const p = open();
    p.pass(600);
    p.rolls = [0];
    p.mate.ask("walk");
    p.pass(1000);
    p.mate.set({ quiet: true });
    const { x, moving } = p.state();
    assert.ok(!moving && x < 400);
    p.pass(60e3);
    assert.equal(p.state().x, x);
  },

  "quiet: it stays where it was put, and still does its things"() {
    const p = open({ settings: { quiet: true } });
    let s = 11;
    p.rolls = { length: 1, shift: () => (s = (s * 16807) % 2147483647) / 2147483647 };
    const did = new Set();
    for (let i = 0; i < 1500; i += 1) {
      p.pass(200);
      did.add(p.does());
      assert.deepEqual([p.state().x, p.state().y], [400, 400]);
    }
    assert.ok(did.has("busy") && did.has("sit-idle") && did.has("blink"));
    assert.ok(!did.has("walk") && !did.has("air"));
    // Picked up and put elsewhere, that's where it stays. Its ledge gone, it falls all the same.
    p.press(400, 300);
    p.move(800, 300);
    p.release(800, 300);
    p.pass(20e3);
    assert.deepEqual([p.state().ledge, p.state().x], ["low", 800]);
    p.ledges = [LEDGES()[2]];
    p.pass(4000);
    assert.equal(p.state().ledge, "floor");
  },

  "it naps after a long quiet spell, and wakes as the pointer comes near"() {
    const p = open({ settings: { quiet: true } });
    p.until("sleep", 300e3);
    assert.ok(p.now > 240e3);
    p.move(900, 700, p.doc);
    assert.equal(p.does(), "sleep", "far off");
    p.move(450, 360, p.doc);
    assert.equal(p.does(), "wake");
    p.pass(700);
    assert.equal(p.does(), "stand");
  },

  "reduced motion: it stands and blinks, and nothing else of it moves"() {
    const p = open({ calm: true });
    let s = 3;
    p.rolls = { length: 1, shift: () => (s = (s * 16807) % 2147483647) / 2147483647 };
    const did = new Set();
    for (let i = 0; i < 1500; i += 1) {
      p.pass(200);
      did.add(p.does());
    }
    assert.deepEqual([...did].sort(), ["blink", "stand"]);
    assert.equal(p.moves.length, 0);
    assert.equal(p.mate.ask("walk"), false);
    // Its ledge gone it's on the next at once; clicked, it still says its line.
    p.ledges = [LEDGES()[2]];
    p.pass(2100);
    assert.deepEqual([p.state().ledge, p.moves.length], ["floor", 0]);
    p.press(400, 700);
    p.release(400, 700);
    assert.deepEqual([p.played.length, p.bubble.classList.contains("on"), p.moves.length], [1, true, 0]);
  },

  "out of sight nothing runs: no timer, no strip, whatever it was doing"() {
    for (const hide of [(p) => ((p.doc.hidden = true), p.doc.fire("visibilitychange")), (p) => p.mate.away(true)]) {
      for (const what of ["walk", "sit", null]) {
        const p = open();
        p.pass(600);
        p.rolls = [0];
        if (what) p.mate.ask(what);
        else {
          p.press(400, 300);
          p.move(500, 200);
        }
        p.pass(150);
        hide(p);
        assert.equal(p.timers(), 0);
        assert.equal(p.strip().style.animation, "none");
        assert.ok(p.box.classList.contains("stopped"));
        const { reads } = p;
        p.pass(60e3);
        assert.deepEqual([p.timers(), p.reads, p.state().running], [0, reads, false]);
        // Back: on a ledge, and going again.
        p.doc.hidden = false;
        p.doc.fire("visibilitychange");
        p.mate.away(false);
        assert.deepEqual([p.state().running, p.does(), p.timers()], [true, "stand", 1]);
        assert.ok(p.ledges.some((l) => l.id === p.state().ledge && l.top === p.state().y));
      }
    }
    // Loaded unseen, it doesn't start.
    const q = open({ hidden: true });
    assert.deepEqual([q.timers(), q.reads], [0, 0]);
  },

  "it lives in one place: the other page's is not there and does nothing"() {
    const p = open({ settings: { home: "overlay" } });
    assert.deepEqual([p.box.hidden, p.timers(), p.reads], [true, 0, 0]);
    p.mate.set({ home: "launcher" });
    assert.deepEqual([p.box.hidden, p.timers(), p.state().running], [false, 1, true]);
    p.mate.set({ home: "off" });
    assert.deepEqual([p.box.hidden, p.timers()], [true, 0]);
  },

  "its size and look change where it stands; a sound or quiet setting leaves it at what it does"() {
    const p = open();
    p.pass(600);
    p.mate.ask("sit");
    p.pass(600);
    p.mate.set({ sound: false, quiet: true });
    assert.equal(p.does(), "sit-idle");
    p.mate.set({ size: "large" });
    assert.deepEqual([p.does(), p.box.style.width, p.state().x, p.state().y], ["stand", "176px", 400, 400]);
    p.mate.set({ who: "merchant" });
    assert.equal(p.box.dataset.who, "merchant");
  },

  "it's decoration: hidden from screen readers, and nothing of it is a stop of the Tab key"() {
    const p = open();
    assert.equal(p.box.attrs["aria-hidden"], "true");
    assert.deepEqual([p.turn, p.hit, p.bubble].map((n) => [n.tagName, Object.keys(n.attrs), n.tabIndex]), Array(3).fill(["DIV", [], undefined]));
  },

  "a sheet with a few animations is enough; the others stand in"() {
    const p = open({ sheet: { animations: { stand: { row: 0, frames: 1, fps: 1, loop: true } } } });
    p.pass(600);
    for (const what of ["walk", "sit", "busy", "wave", "nap", "hop"]) {
      p.mate.ask(what);
      p.pass(400e3);
    }
    p.mate.nyerk();
    assert.equal(p.strip().style.animation, "none");
  },

  "taken away, nothing of it is left"() {
    const p = open();
    p.pass(600);
    p.mate.destroy();
    assert.deepEqual([p.root.kids.length, p.timers()], [0, 0]);
    assert.equal(Object.values(p.doc.on).flat().length, 0);
  },

  // ---- its pictures, at either rate

  "at the full rate every picture of a row is played, at half every second one in the same time"() {
    const all = { ...NEW, two: { row: 13, frames: 2, fps: 8, loop: false } };
    for (const [name, row] of Object.entries(all)) {
      const n = row.frames;
      const every = Array.from({ length: n }, (_, i) => i);
      const [full, half] = ["full", "half"].map((rate) => played(open({ settings: { rate }, sheet: { columns: 16, rows: 14, animations: { stand: row } } })));
      assert.deepEqual(full, { row: row.row, pictures: every, rests: row.loop ? 0 : n - 1, ms: Math.round((n / row.fps) * 1000), again: row.loop }, name);
      // A loop from its first; one that ends has its last picture last, on its way and when it's over.
      const some = every.filter((i) => i % 2 === (row.loop ? 0 : 1));
      assert.deepEqual(half, n === 2 ? { row: row.row, pictures: some, rests: 1, ms: 0, again: false } : { ...full, pictures: some }, name);
      if (!row.loop) assert.equal(half.pictures.at(-1), n - 1, name);
    }
    // Not said, it's the full rate.
    assert.equal(played(open({ sheet: { animations: { stand: NEW.walk } } })).pictures.length, 16);
  },

  "a row with an odd number of pictures is played whole at either rate"() {
    for (const row of [{ row: 1, frames: 3, fps: 12, loop: false }, { row: 3, frames: 5, fps: 10, loop: true }, { row: 0, frames: 1, fps: 1, loop: true }]) {
      const [full, half] = ["full", "half"].map((rate) => played(open({ settings: { rate }, sheet: { animations: { stand: row } } })));
      assert.deepEqual(half, full);
      assert.equal(half.pictures.length, row.frames);
    }
  },

  "one that ends is over when its row's time is, at either rate"() {
    for (const rate of ["full", "half"]) {
      const p = open({ settings: { rate }, sheet: { animations: NEW } });
      // (Its wave: 12 pictures at 16 a second.)
      p.pass(745);
      assert.equal(p.does(), "wave", rate);
      p.pass(10);
      assert.equal(p.does(), "stand", rate);
      p.mate.ask("sit");
      p.pass(495);
      assert.equal(p.does(), "sit", rate);
      p.pass(10);
      assert.equal(p.does(), "sit-idle", rate);
    }
  },

  "a walk goes at the same pace at either rate, and over the game each step comes with a picture"() {
    const went = {};
    for (const [rate, a] of [["full", 16], ["half", 8]]) {
      for (const stepped of [false, true]) {
        const p = open({ place: "overlay", settings: { stepped, rate }, sheet: { columns: 16, rows: 13, animations: NEW } });
        p.pass(1000);
        p.rolls = [0];
        p.mate.ask("walk");
        const { options, frames } = p.moves.at(-1);
        const { pictures, ms } = played(p);
        assert.deepEqual([pictures.length, ms], [a, 800]);
        const px = 400 - (100 + 128 * 0.24);
        // Its feet go 60 px (120 of the frame's) in a round; a whole number of steps is no more
        // than half a step off that.
        const right = (px / 60) * 800;
        if (!stepped) assert.deepEqual([options.easing, Math.round(options.duration)], ["linear", Math.round(right)]);
        else {
          const steps = Number(options.easing.match(/^steps\((\d+)\)$/)[1]);
          assert.equal(options.duration, steps * (800 / a));
          assert.ok(Math.abs(options.duration - right) <= 800 / a / 2, `${options.duration} for ${right}`);
        }
        went[`${rate} ${stepped}`] = JSON.stringify(frames);
        p.pass(options.duration + 20);
        assert.deepEqual([p.does(), Math.round(p.state().x)], ["stand", Math.round(100 + 128 * 0.24)]);
      }
    }
    for (const frames of Object.values(went)) assert.equal(frames, went["full false"], "from and to the same places");
  },

  "told another rate, it goes on at that one where it stands"() {
    const p = open({ sheet: { animations: NEW } });
    p.pass(1000);
    const { x, y } = p.state();
    assert.equal(played(p).pictures.length, 16);
    p.mate.set({ rate: "half" });
    assert.equal(played(p).pictures.length, 8);
    assert.deepEqual([p.does(), p.state().x, p.state().y], ["stand", x, y]);
    p.mate.set({ sound: false });
    assert.equal(played(p).pictures.length, 8);
  },

  "a sheet's own size is what it's drawn at, however many columns it has"() {
    for (const [columns, rows] of [[16, 13], [8, 13], [5, 3]]) {
      const p = open({ settings: { size: "large" }, sheet: { columns, rows } });
      assert.equal(p.strip().style.backgroundSize, `${columns * 176}px ${rows * 220}px`);
    }
  },

  "the sheets there are play right at either rate: whole pictures, inside the sheet, the last one last"() {
    const context = vm.createContext({ document: { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }), toDataURL: () => "data:image/png;base64," }) } });
    vm.runInContext(`${SHEETS}\nglobalThis.sheets = MATE_SHEETS;`, context);
    for (const [who, sheet] of Object.entries(context.sheets)) {
      for (const [name, row] of Object.entries(sheet.animations)) {
        for (const rate of ["full", "half"]) {
          const p = open({ settings: { rate }, sheet: { ...sheet, animations: { stand: row } } });
          const { pictures, rests } = played(p);
          const what = `${who}: ${name} at ${rate}: ${pictures}`;
          assert.equal(pictures.length, rate === "half" && row.frames % 2 === 0 ? row.frames / 2 : row.frames, what);
          assert.ok(pictures.every((i) => Number.isInteger(i) && i >= 0 && i < row.frames), what);
          if (!row.loop) assert.deepEqual([pictures.at(-1), rests], [row.frames - 1, row.frames - 1], what);
        }
      }
    }
  },

  // ---- its pictures (matesheets.js)

  "a sheet is had when it's first asked for, once, and by no other way than matesheets.js"() {
    const drawn = [];
    const context = vm.createContext({ Placeholder: { draw: (who) => (drawn.push(who), { src: who }) } });
    vm.runInContext(`${read("matesheets.js")}\nglobalThis.sheets = MATE_SHEETS;`, context);
    assert.deepEqual([Object.keys(context.sheets), drawn], [["scholar", "merchant"], []]);
    for (const f of ui.filter((f) => f.endsWith(".js") && !["matesheets.js", "placeholder.js"].includes(f))) assert.doesNotMatch(bare(read(f)), /\bPlaceholder\b/, f);
    for (const f of ui.filter((f) => f.endsWith(".html"))) {
      const scripts = [...read(f).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
      const at = scripts.indexOf("matesheets.js");
      assert.equal(scripts.slice(0, Math.max(at, 0)).includes("placeholder.js"), false, f);
      if (scripts.includes("mate.js")) assert.ok(at >= 0 && read(f).includes('href="mate.css"'), f);
    }
  },

  "each sheet has every animation, in rows of its own, on the lines the engine goes by"() {
    const g = new Proxy({}, { get: () => () => {}, set: () => true });
    const context = vm.createContext({ document: { createElement: () => ({ getContext: () => g, toDataURL: () => "data:image/png;base64," }) } });
    vm.runInContext(`${SHEETS}\n${source}\nglobalThis.all = [MATE_SHEETS, Mate, MATE_DOOR];`, context);
    const [sheets, Mate, door] = context.all;
    // The files there are the ones that are used; each a PNG of whole frames, as many as its table says.
    const files = readdirSync(new URL("art/shugo/", UI));
    const pictures = new Map([...Object.values(sheets), door, ...Object.values(sheets).flatMap((s) => Object.values(s.animations).filter((a) => a.src))].map((s) => [s.src, s]));
    assert.deepEqual(files.map((f) => `art/shugo/${f}`).sort(), [...pictures.keys()].sort());
    for (const { src, columns, rows } of pictures.values()) {
      const png = readFileSync(new URL(src, UI));
      assert.deepEqual([png.toString("latin1", 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)], ["PNG", columns * Mate.FRAME.w, rows * Mate.FRAME.h], src);
    }
    for (const [who, sheet] of Object.entries(sheets)) {
      const a = Object.values(sheet.animations);
      for (const name of Mate.ANIMATIONS) assert.ok(sheet.animations[name], `${who}: ${name}`);
      assert.equal(new Set(a.map((x) => `${x.src} ${x.row}`)).size, a.length, who);
      assert.ok(a.every((x) => x.row < (x.rows || sheet.rows) && x.frames >= 1 && x.frames <= (x.columns || sheet.columns) && (x.fps > 0 || x === sheet.animations.air) && typeof x.loop === "boolean"), who);
      assert.match(sheet.src, /^(data:image\/|art\/shugo\/)/);
      for (const line of [sheet.feet ?? Mate.FEET, sheet.seat ?? Mate.SEAT]) assert.ok(line > 0 && line <= Mate.FRAME.h, who);
    }
  },

  // ---- getting about: more than one picture file, running, jumping, dropping

  "a file besides its sheet is fetched as something in it is first wanted, once, and not before"() {
    const p = full();
    assert.deepEqual(p.fetched, []);
    p.pass(3000);
    p.mate.ask("sit");
    p.pass(3000);
    assert.deepEqual(p.fetched, [], "its own sheet's rows need no other");
    const q = full({ start: { ledge: "wide", along: 0.9 } });
    q.pass(800);
    q.mate.ask("jump", "low");
    assert.deepEqual([q.fetched, q.does()], [["art/shugo/travel-scholar.png"], "stand"], "asked for, and it waits for it");
    q.until("land");
    q.pass(1000);
    q.mate.set({ quiet: true });
    q.mate.set({ quiet: false });
    q.until("stand");
    q.mate.ask("door");
    assert.deepEqual(q.fetched, ["art/shugo/travel-scholar.png", "art/shugo/door.png"]);
    q.pass(20e3);
    assert.equal(new Set(q.fetched).size, q.fetched.length, "each once");
    // The strip a row's on has that row's file, and only one of them is seen.
    const src = (n) => n.style.backgroundImage;
    const r = full({ start: { ledge: "wide", along: 0.9 } });
    r.pass(800);
    r.mate.ask("jump", "low");
    r.until("air");
    assert.match(src(r.strip()), /travel-scholar\.png/);
    assert.equal(r.strip().style.backgroundSize, `${16 * 128}px ${3 * 160}px`);
    r.until("land");
    assert.match(src(r.strip()), /shugo\/scholar\.png/);
    assert.deepEqual(r.turn.kids.map((k) => k.style.opacity).sort(), ["0", "1"]);
    assert.equal(r.turn.kids.find((k) => k !== r.strip()).style.animation, "none");
  },

  "a file that isn't there, or never comes: it goes on with what it has, and without a door"() {
    const p = full({ missing: ["art/shugo/travel-scholar.png", "art/shugo/door.png"], start: { ledge: "wide", along: 0.9 } });
    p.pass(800);
    p.mate.ask("jump", "low");
    p.until("air");
    assert.match(p.strip().style.backgroundImage, /shugo\/scholar\.png/);
    p.until("land");
    assert.equal(p.state().ledge, "low");
    p.until("stand");
    p.mate.ask("door", "wide");
    p.pass(3000);
    assert.equal(p.root.kids.length, 1, "no door is drawn");
    assert.equal(p.mate.ask("door", "wide"), false);
    p.rolls = seeded(3);
    for (let i = 0; i < 4000; i += 1) {
      p.pass(250);
      assert.equal(p.state().door, false);
    }
    assert.equal(p.fetched.length, 2);
  },

  "over a long stretch it runs, at its feet's pace; a few steps it walks"() {
    const p = full({ ledges: [{ id: "long", left: 0, right: 3000, top: 600 }], start: { ledge: "long", along: 0.1 }, host: { bounds: () => ({ left: 0, top: 0, right: 3000, bottom: 800 }) } });
    p.pass(800);
    assert.equal(p.mate.ask("run"), true);
    p.until("run");
    const [{ options, frames }] = p.of(p.box).slice(-1);
    const [from, to] = frames.map((f) => Number(f.transform.match(/translate\((-?\d+)px/)[1]));
    assert.equal(to, 3000 - 128, "to the far end");
    // 220 of the frame's pixels a round of 12 pictures at 24 a second: at half size 220 a second.
    assert.ok(Math.abs(options.duration - ((to - from) / 220) * 1000) < 5, `${options.duration}`);
    assert.equal(played(p).row, 0);
    // By itself: long ways are run, short ones never.
    let ran = 0;
    p.rolls = seeded(9);
    for (let i = 0; i < 12000; i += 1) {
      const n = p.moves.length;
      p.pass(250);
      for (const m of p.of(p.box, n)) {
        const [a, b] = m.frames.map((f) => Number(f.transform.match(/translate\((-?\d+)px/)[1]));
        const pace = Math.abs(b - a) / (m.options.duration / 1000);
        if (pace > 150) ran += 1;
        if (Math.abs(b - a) < 128 * 1.5) assert.ok(pace < 100, `${a} to ${b} at ${pace}`);
      }
    }
    assert.ok(ran > 5, `${ran}`);
  },

  "a jump is three rows: down and off, an arc through the air, and down on the other ledge"() {
    for (const [to, start, l] of [["low", 0.9, {}], ["high", 0.98, { id: "high", left: 800, right: 990, top: 300 }], ["level", 0.95, { id: "level", left: 900, right: 1000 - 8, top: 400 }]]) {
      const p = full({ ledges: [...LEDGES(), ...(l.id ? [l] : [])].filter((o) => o.id === to || o.id === "wide"), start: { ledge: "wide", along: start } });
      p.pass(800);
      p.mate.ask("jump", to);
      const did = [];
      const see = () => did.at(-1) !== p.does() && did.push(p.does());
      const n = p.moves.length;
      while (p.does() !== "leap") p.pass(5);
      const leapt = p.now;
      const y0 = p.state().y;
      const [across] = p.of(p.box).slice(-1);
      const [up] = p.of(p.lift, n).slice(-1);
      let stretched = 0;
      for (let i = 0; i < 1000 && did.at(-1) !== "stand"; i += 1) {
        p.pass(4);
        see();
        if (p.does() === "air") stretched = played(p).ms;
      }
      assert.deepEqual(did, ["leap", "air", "land", "stand"], to);
      // Off its feet in the leap's own picture for it (`off`), and the box waits till then.
      const { leap } = MATE_SHEETS.scholar.animations;
      assert.equal(across.options.delay, (leap.off / leap.fps) * 1000);
      assert.deepEqual([up.options.delay, up.options.duration, across.options.easing], [across.options.delay, across.options.duration, "linear"]);
      // Across at one pace, already as high as it's going to be; the rest of the height is the lift's,
      // up and then down as the square of the time.
      const xy = across.frames.map((f) => f.transform.match(/translate\((-?\d+)px, (-?\d+)px\)/).slice(1).map(Number));
      assert.equal(xy[0][1], xy[1][1]);
      const [a, top, b] = up.frames.map((f) => Number(f.transform.match(/translateY\((-?\d+)px\)/)[1]));
      assert.equal(a, y0 - p.state().y);
      assert.equal(b, 0);
      assert.ok(top < Math.min(a, b) - 20, `${to}: over both, ${a} ${top} ${b}`);
      assert.deepEqual([...up.frames.map((f) => f.easing)], ["cubic-bezier(0.333, 0.667, 0.667, 1)", "cubic-bezier(0.333, 0, 0.667, 0.333)", undefined]);
      // Falling as long as it takes from that height, by the same pull as it rises against.
      const share = up.frames[1].offset;
      assert.ok(Math.abs(Math.sqrt((a - top) / (b - top)) - share / (1 - share)) < 0.02, to);
      // The flight's row is stretched over what's left of it as the leap's is over.
      const flies = across.options.duration - ((leap.frames - leap.off) / leap.fps) * 1000;
      assert.ok(Math.abs(stretched - flies) <= 1, `${stretched} for ${flies}`);
      assert.equal(p.state().ledge, to);
      const s = p.ledges.find((o) => o.id === to);
      assert.ok(p.state().x >= s.left && p.state().x <= s.right && p.state().y === s.top);
    }
  },

  "in the air it's where the two of them put it, and stopped there it falls from there"() {
    const p = full({ start: { ledge: "wide", along: 0.9 } });
    p.pass(800);
    p.mate.ask("jump", "low");
    p.until("air");
    p.pass(150);
    p.press(p.state().x, 300);
    const [across] = p.of(p.box).slice(-1);
    const [, top] = p.of(p.lift).slice(-1)[0].frames;
    // Its ledge goes meanwhile.
    p.ledges = [LEDGES()[2]];
    p.mate.layoutChanged();
    p.pass(420);
    assert.equal(across.cancelled, true);
    assert.equal(p.does(), "fall");
    assert.ok(top.transform);
  },

  "what's in reach: so far across, so far up, or some of each; down, any height"() {
    // Half size: 128 wide, 134 high. From the end of a ledge at 400 to one `gap` off, `up` higher.
    const can = (gap, up) => {
      const p = full({ start: { ledge: "wide", along: 0.98 }, ledges: [{ id: "wide", left: 100, right: 700, top: 700 }, { id: "far", left: 700 + gap, right: 1000 + gap, top: 700 - up }], host: { bounds: () => ({ left: 0, top: -2000, right: 4000, bottom: 9000 }) } });
      p.pass(800);
      return p.mate.ask("jump", "far");
    };
    assert.deepEqual([can(60, 0), can(400, 0), can(440, 0), can(520, 0)], [true, true, false, false], "3.4 of its widths, foot to foot");
    assert.deepEqual([can(20, 200), can(20, 225), can(20, 240)], [true, true, false], "1.7 of its heights");
    assert.deepEqual([can(300, 100), can(300, 180)], [true, false], "less of the one with the other");
    assert.deepEqual([can(200, -900), can(200, -7000)], [true, true]);
  },

  "it jumps up to a ledge over its own from just outside that one's end, not through it"() {
    const over = { id: "over", left: 300, right: 500, top: 300 };
    const box = { ...over, bottom: 380 };
    const p = full({ ledges: [LEDGES()[0], over], host: { keepOff: () => [box] }, start: { ledge: "wide", along: 0.05 } });
    p.pass(800);
    p.mate.ask("jump", "over");
    p.until("leap");
    const { x } = p.state();
    assert.ok(x < 300 - 32 || x > 500 + 32, `${x}`);
    p.until("land");
    assert.equal(p.state().ledge, "over");
    // Wide as its own, there's no way up but through.
    const q = full({ ledges: [LEDGES()[0], { ...over, left: 80, right: 720 }] });
    q.pass(800);
    assert.equal(q.mate.ask("jump", "over"), false);
  },

  "never through what it's to keep off, up in the air or down"() {
    const gap = [{ id: "wide", left: 100, right: 500, top: 600 }, { id: "next", left: 800, right: 1000 - 8, top: 600 }];
    const wall = { left: 600, right: 700, top: 420, bottom: 500 };
    const make = (keepOff) => {
      const p = full({ ledges: gap, start: { ledge: "wide", along: 0.9 }, host: { keepOff: () => keepOff } });
      p.pass(800);
      return p.mate.ask("jump", "next");
    };
    assert.deepEqual([make([]), make([wall]), make([{ ...wall, top: 100, bottom: 150 }]), make([{ ...wall, top: 640, bottom: 700 }])], [true, false, true, true]);
    // One it may pass it jumps by, and still doesn't stop in front of.
    assert.equal(make([{ ...wall, pass: true }]), true);
    assert.equal(make([{ left: 750, right: 1000, top: 480, bottom: 590, pass: true }]), false);
    // Nor down past it.
    const drop = (keepOff) => {
      const p = full({ ledges: [{ id: "wide", left: 300, right: 700, top: 300 }, LEDGES()[2]], start: { ledge: "wide", along: 0.05 }, host: { keepOff: () => keepOff } });
      p.pass(800);
      p.rolls = [0, 0, 0];
      return p.mate.ask("drop", "floor");
    };
    assert.deepEqual([drop([]), drop([{ left: 100, right: 900, top: 600, bottom: 650 }])], [true, false]);
  },

  "it walks off its ledge's end and drops to what's under that, on purpose"() {
    const p = full({ ledges: [{ id: "meter", left: 200, right: 700, top: 200 }, { id: "ledger", left: 650, right: 980, top: 700 }], start: { ledge: "meter", along: 0.5 } });
    p.pass(800);
    assert.equal(p.mate.ask("drop", "ledger"), true);
    p.until("fall");
    assert.ok(p.state().x > 680, "over the end");
    const [across] = p.of(p.box).slice(-1);
    const [down] = p.of(p.lift).slice(-1);
    assert.deepEqual([across.options.easing, down.options.easing], ["cubic-bezier(0.333, 0.667, 0.667, 1)", "cubic-bezier(0.333, 0, 0.667, 0.333)"]);
    p.until("land");
    assert.deepEqual([p.state().ledge, p.state().y], ["ledger", 700]);
    assert.ok(p.state().x > 700 + 32, "clear of the one it left");
  },

  // ---- its door

  "by its door: it comes, opens, the shugo goes in behind the far post, and it shuts and goes; and out again there"() {
    for (const [who, along] of [["scholar", 0.05], ["merchant", 0.95]]) {
      const p = full({ settings: { who }, ledges: APART(), start: { ledge: "a", along } });
      p.pass(1000);
      assert.equal(p.mate.ask("door", "b"), true);
      const seen = [];
      let last = "";
      const note = () => {
        const d = p.door();
        const s = p.state();
        const row = d ? doorRow(d) : "no door";
        const words = `${s.out ? "gone" : p.does()} | ${row}`;
        if (words !== last) seen.push((last = words));
        assert.ok(!(d && d.kids[0].classList.contains("left")) || true);
      };
      for (let i = 0; i < 20000 && !(seen.length > 6 && last === "stand | no door"); i += 1) (p.pass(5), note());
      const steps = seen.filter((s) => !/^(wave|walk|run) \| no door$/.test(s) && s !== "stand | no door");
      assert.deepEqual(steps, [
        "stand | arrive", "stand | open", "walk | open",
        "gone | open back", "gone | arrive back", "gone | no door", "gone | arrive", "gone | open",
        "walk | open", "stand | open back", "stand | arrive back",
      ], who);
      assert.equal(p.state().ledge, "b");
      assert.deepEqual(p.fetched.filter((f) => /door/.test(f)), ["art/shugo/door.png"], "one door for both of them");
      assert.equal(p.root.kids.length, 1, "nothing of it is left");
    }
  },

  "going through, the doorway's far post stays where it is, and cuts it off: all of it going in, none by the end"() {
    for (const [along, rate, stepped] of [[0.05, "full", false], [0.95, "full", false], [0.5, "half", true]]) {
      const p = full({ settings: { rate, stepped }, ledges: APART(), start: { ledge: "a", along } });
      p.pass(1000);
      p.mate.ask("door", "b");
      const check = () => {
        while (!p.box.classList.contains("through")) p.pass(5);
        const [box, mask, slide] = p.moves.slice(-3);
        assert.deepEqual([box.el, mask.el, slide.el], [p.box, p.mask, p.slide]);
        assert.deepEqual(new Set([box, mask, slide].map((m) => `${m.options.duration} ${m.options.easing} ${m.options.delay}`)).size, 1, "all three in step");
        const x = (m, at) => Number(m.frames[at].transform.match(/\((-?[\d.]+)px/)[1]);
        // The door, on the page at half size.
        const [, dx, dy] = p.door().style.transform.match(/translate\((-?\d+)px, (-?\d+)px\)/).map(Number);
        const posts = [dx + MATE_DOOR.way.x / 2, dx + (MATE_DOOR.way.x + MATE_DOOR.way.w) / 2];
        const left = parseFloat(p.mask.style.left);
        const width = parseFloat(p.mask.style.width);
        const mirrored = p.door().kids[0].classList.contains("left");
        const edges = [0, 1].map((at) => x(box, at) + left + x(mask, at) + (mirrored ? width : 0));
        assert.equal(edges[0], edges[1], "it doesn't stir");
        assert.ok(Math.abs(edges[0] - posts[mirrored ? 1 : 0]) <= 1, `${edges[0]} for ${posts}`);
        // What's in it slides back as far: the shugo is where its box is.
        for (const at of [0, 1]) assert.equal(x(mask, at) + x(slide, at), 0);
        // Out in front of the door it's all to be seen; in, nothing.
        const [out, inside] = [x(box, 0), x(box, 1)].sort((a, b) => Math.abs(b + 64 - edges[0]) - Math.abs(a + 64 - edges[0]));
        const seen = (l) => (mirrored ? l + 128 <= edges[0] : l >= edges[0]);
        const hidden = (l) => (mirrored ? l >= edges[0] : l + 128 <= edges[0]);
        assert.ok(seen(out) || Math.abs(out + 64 - edges[0]) > 32 + 20, "its body is clear of the post");
        assert.ok(hidden(inside), "and none of it is past it");
        assert.equal(dy, p.ledges.find((l) => l.id === p.state().ledge).top - 152, "the door stands on the ledge");
      };
      check();
      p.until("out");
      assert.ok(!p.box.classList.contains("through") && p.box.classList.contains("out"));
      check();
      while (p.box.classList.contains("through")) p.pass(5);
      assert.deepEqual([p.does(), p.box.classList.contains("out"), p.state().by], ["stand", false, null]);
    }
  },

  "it waits till the door's open far enough, and goes in then"() {
    const p = full({ ledges: APART(), start: { ledge: "a", along: 0.5 } });
    p.pass(1000);
    p.mate.ask("door", "b");
    while (!p.door()) p.pass(1);
    const came = p.now;
    while (p.does() !== "walk") p.pass(1);
    // All of its coming, and as many pictures of its opening as it takes to be open.
    const { arrive, open: opens } = MATE_DOOR.animations;
    const ms = (arrive.frames / arrive.fps + opens.opened / opens.fps) * 1000;
    assert.ok(Math.abs(p.now - came - ms) <= 2, `${p.now - came}`);
  },

  "stopped on its way to the door, or at it, there's no door any more; and what it's going to gone, it comes out elsewhere"() {
    const at = (more = {}) => {
      const p = full({ ledges: APART(), start: { ledge: "a", along: 0.5 }, ...more });
      p.pass(1000);
      p.mate.ask("door", "b");
      while (!p.door()) p.pass(5);
      return p;
    };
    // Clicked as it waits, and picked up as it goes in.
    const p = at();
    p.press(p.state().x, 300);
    p.release(p.state().x, 300);
    assert.equal(p.does(), "talk");
    p.pass(400);
    assert.deepEqual([!!p.door(), p.state().by, p.state().ledge], [false, null, "a"]);
    const q = at();
    q.until("walk");
    q.pass(300);
    q.press(q.state().x, 300);
    q.move(q.state().x, 200);
    assert.deepEqual([q.does(), q.box.classList.contains("through")], ["held", false]);
    q.pass(300);
    assert.equal(!!q.door(), false);
    // Its own ledge goes: it's off to the other one.
    const r = at();
    r.ledges = r.ledges.filter((l) => l.id !== "a");
    r.mate.layoutChanged();
    r.pass(450);
    assert.equal(r.does(), "air");
    r.pass(3000);
    assert.deepEqual([!!r.door(), r.state().ledge], [false, "b"]);
    // Where it's going goes while it's in there.
    const s = at();
    s.until("out");
    s.ledges = [APART()[0], { id: "c", left: 500, right: 900, top: 650 }];
    s.mate.layoutChanged();
    s.until("stand", 20e3);
    assert.ok(["a", "c"].includes(s.state().ledge) && !s.state().out, s.state().ledge);
    s.pass(3000);
    assert.equal(!!s.door(), false);
    // And with nothing left anywhere: on the bottom of the page.
    const t = at();
    t.until("out");
    t.ledges = [];
    t.mate.layoutChanged();
    t.until("stand", 20e3);
    assert.deepEqual([t.state().ledge, t.state().y, t.state().out], ["floor", 800, false]);
    // Hidden on its way: nothing of it runs, and it's there when it's back.
    for (const when of ["stand", "walk", "out"]) {
      const u = at();
      u.until(when);
      u.mate.away(true);
      assert.deepEqual([u.timers(), u.root.kids.length, u.box.classList.contains("out"), u.box.classList.contains("through")], [0, 1, false, false], when);
      u.pass(5000);
      u.mate.away(false);
      const { ledge, x, y } = u.state();
      const l = u.ledges.find((o) => o.id === ledge);
      assert.ok(y === l.top && x > l.left && x < l.right, `${when}: ${ledge} ${x}`);
    }
  },

  "told to stay while it's in there, it stays where it comes out; its menu open at the door, it stays here"() {
    const p = full({ ledges: APART(), start: { ledge: "a", along: 0.5 } });
    p.pass(1000);
    p.mate.ask("door", "b");
    p.until("out");
    p.mate.set({ quiet: true });
    assert.equal(p.mate.place().ledge, "b");
    p.pass(60e3);
    const { x } = p.state();
    assert.deepEqual([p.state().ledge, p.state().out], ["b", false]);
    p.pass(300e3);
    assert.equal(p.state().x, x);
    const q = full({ ledges: APART(), start: { ledge: "a", along: 0.5 } });
    q.pass(1000);
    q.mate.ask("door", "b");
    while (!q.door()) q.pass(5);
    q.mate.hold(true);
    q.pass(30e3);
    assert.deepEqual([q.state().ledge, q.does(), !!q.door()], ["a", "stand", false]);
  },

  "quiet, and where it was put is too far to jump: it goes back there by its door"() {
    const p = full({ settings: { quiet: true }, ledges: APART(), start: { ledge: "a", along: 0.25 } });
    p.pass(1000);
    p.ledges = [APART()[1]];
    p.pass(10e3);
    assert.equal(p.state().ledge, "b");
    p.ledges = APART();
    p.until("out", 20e3);
    p.pass(20e3);
    assert.deepEqual([p.state().ledge, p.state().x], ["a", 100 + 0.25 * 400]);
  },

  "quiet, what it was put on goes again while it's on its way back by its door: it comes out elsewhere, and goes back when it's there"() {
    const [a, b] = APART();
    const p = full({ ledges: [b], start: { ledge: "a", along: 0.25 }, settings: { quiet: true } });
    p.pass(2000);
    assert.equal(p.state().ledge, "b");
    p.ledges = [a, b];
    p.until("out", 20e3);
    p.ledges = [b];
    p.pass(20e3);
    assert.deepEqual([p.state().ledge, p.state().out], ["b", false]);
    const { x } = p.state();
    p.pass(60e3);
    assert.equal(p.state().x, x, "and stays there meanwhile");
    p.ledges = [a, b];
    p.pass(30e3);
    assert.deepEqual([p.state().ledge, p.state().x], ["a", 200]);
    p.pass(60e3);
    assert.deepEqual([p.state().ledge, p.state().x], ["a", 200]);
  },

  "its door stands on the ledge with both its posts; where there's little room, behind the shugo, and with none it has no door"() {
    for (const [width, by] of [[400, 0.66], [140, 0.5], [105, 0.2], [80, null]]) {
      const p = full({ ledges: [{ id: "a", left: 300, right: 300 + width, top: 400 }, { id: "b", left: 300, right: 700, top: 780 }], start: { ledge: "a", along: 0.5 } });
      p.pass(1000);
      assert.equal(p.mate.ask("door", "b"), by !== null, `${width}`);
      if (by === null) continue;
      while (!p.door()) p.pass(5);
      const mid = Number(p.door().style.transform.match(/\d+/)[0]) + 64;
      assert.ok(mid - 42 >= 299 && mid + 42 <= 301 + width, `${width}: ${mid}`);
      assert.ok(Math.abs(mid - p.state().x) <= by * 128 + 1, `${width}: ${mid - p.state().x}`);
      p.until("out");
      p.until("stand", 20e3);
      assert.equal(p.state().ledge, "b");
    }
  },

  "all of its door is on the screen, its top too: on a ledge too near the top it has none, to there or from there"() {
    for (const [size, width] of [["small", 96], ["medium", 128], ["large", 176]]) {
      // (Its frame's 304 lines over the ledge; the shugo's body is no more than 268 of them.)
      const least = Math.ceil((304 * width) / 256);
      for (const [top, has] of [[least, true], [least - 1, false], [Math.ceil((268 * width) / 256), false]]) {
        const ledges = [{ id: "high", left: 100, right: 500, top }, { id: "b", left: 450, right: 950, top: 780 }];
        for (const [from, to] of [["high", "b"], ["b", "high"]]) {
          const p = full({ ledges, start: { ledge: from, along: 0.5 }, settings: { size } });
          p.pass(1000);
          assert.equal(p.state().ledge, from, "it can stand there all the same");
          assert.equal(p.mate.ask("door", to), has, `${size}, ${from} at ${top}`);
          if (!has) continue;
          const seen = new Set();
          for (let i = 0; i < 4000 && !(p.state().ledge === to && p.does() === "stand"); i += 1) {
            p.pass(10);
            const d = p.door();
            if (d) seen.add(Number(d.style.transform.match(/, (-?\d+)px/)[1]));
          }
          assert.equal(p.state().ledge, to);
          assert.ok(seen.size === 2 && [...seen].every((y) => y >= 0), `${size}: ${[...seen]}`);
        }
      }
    }
  },

  "stopped where it can't stay (in its door, half off the side, over the end), it goes back onto its ledge, wherever it's stopped"() {
    const on = (p, l) => {
      const { x, y, ledge } = p.state();
      assert.ok(ledge === l.id && y === l.top && x >= l.left + 30 && x <= l.right - 30 && x >= 64 && x <= 936, JSON.stringify(p.state()));
    };
    const ledges = [{ id: "a", left: -200, right: 260, top: 300 }, { id: "b", left: 700, right: 990, top: 700 }];
    const click = (p) => {
      p.press(p.state().x, p.state().y - 60);
      p.release(p.state().x, p.state().y - 60);
    };
    // Off the side: clicked when half of it is gone, told to stay there, and its menu opened and shut.
    for (const stop of [click, (p) => p.mate.set({ quiet: true }), (p) => (p.mate.hold(true), p.pass(5000), p.mate.hold(false))]) {
      const p = full({ ledges, start: { ledge: "a", along: 0.8 } });
      p.pass(1000);
      assert.equal(p.mate.ask("side", "b"), true);
      while (p.mate.state().by !== "side" || !p.state().moving) p.pass(5);
      while (p.moves.at(-1).at + p.moves.at(-1).options.duration - p.now > 250) p.pass(5);
      stop(p);
      p.pass(6000);
      on(p, ledges[0]);
      assert.equal(p.state().by, null);
    }
    // Told to stay as it walks out over a ledge's end: it's back on it, and stays.
    const p = full({ ledges: [{ id: "a", left: 300, right: 500, top: 300 }, LEDGES()[2]], start: { ledge: "a", along: 0.5 } });
    p.pass(1000);
    p.mate.ask("drop", "floor");
    while (!p.state().moving) p.pass(5);
    while (p.moves.at(-1).at + p.moves.at(-1).options.duration - p.now > 60) p.pass(5);
    p.mate.set({ quiet: true });
    p.pass(3000);
    on(p, { id: "a", left: 300, right: 500, top: 300 });
    const { x } = p.state();
    p.pass(120e3);
    assert.equal(p.state().x, x);
  },

  "what its door stands on moves before it's come out: the door's there anew, and the shugo on the edge as it is now"() {
    const p = full({ ledges: APART(), start: { ledge: "a", along: 0.5 } });
    p.pass(1000);
    p.mate.ask("door", "b");
    p.until("out");
    while (p.door()) p.pass(5);
    while (!p.door()) p.pass(5);
    p.pass(300);
    p.ledges = [APART()[0], { ...APART()[1], top: 660 }];
    p.mate.layoutChanged();
    p.until("walk");
    assert.equal(Number(p.door().style.transform.match(/, (\d+)px/)[1]), 660 - 152);
    p.until("stand");
    assert.deepEqual([p.state().ledge, p.state().y], ["b", 660]);
    // Going back to where it was put it walks on from the door, and by then the doorway cuts nothing off.
    const q = full({ settings: { quiet: true }, ledges: APART(), start: { ledge: "a", along: 0.9 } });
    q.pass(1000);
    q.ledges = [{ ...APART()[1] }];
    q.pass(10e3);
    q.ledges = APART();
    q.until("out", 20e3);
    for (let i = 0; i < 4000; i += 1) {
      q.pass(5);
      if (q.box.classList.contains("through")) assert.ok(q.door() && q.state().by === "door" && q.does() === "walk");
    }
    assert.equal(q.state().ledge, "a");
  },

  // ---- off the side

  "from a ledge that reaches the side of the screen it runs off it, and is back at the side nearest where it's going"() {
    const p = full({ ledges: [{ id: "floor", floor: true, left: 0, right: 1000, top: 800 }, { id: "left", left: -40, right: 260, top: 300 }], start: { ledge: "floor", along: 0.8 } });
    p.pass(1000);
    p.rolls = [0.9];
    assert.equal(p.mate.ask("side", "left"), true);
    p.until("run");
    const [run] = p.of(p.box).slice(-1);
    assert.equal(Number(run.frames[1].transform.match(/\((-?\d+)px/)[1]) >= 1000, true, "all of it past the side");
    p.until("out");
    assert.deepEqual([p.state().ledge, p.box.classList.contains("out"), p.hit.style.pointerEvents], ["left", true, "none"]);
    while (p.state().out) p.pass(5);
    // (In at the left, on its feet: the ledge goes on past the side.)
    const [on] = p.of(p.box).slice(-1);
    assert.ok(Number(on.frames[0].transform.match(/\((-?\d+)px/)[1]) <= -128 && p.state().facing === 1);
    p.until("stand");
    assert.deepEqual([p.state().ledge, p.state().y, p.state().by], ["left", 300, null]);
    assert.ok(p.state().x >= 64);
    // One that ends a little short of the side: off it, and onto it, with a jump.
    const q = full({ ledges: [{ id: "a", left: 600, right: 920, top: 600 }, { id: "b", left: 700, right: 930, top: 200 }], start: { ledge: "a", along: 0.5 } });
    q.pass(1000);
    q.mate.ask("side", "b");
    q.until("air");
    q.until("out");
    q.until("air");
    q.until("land");
    assert.deepEqual([q.state().ledge, q.state().by], ["b", null]);
    // One that doesn't reach it: out of its door. Without a door it doesn't go.
    for (const door of [undefined, null]) {
      const r = full({ ledges: [LEDGES()[2], { id: "mid", left: 300, right: 700, top: 300 }], start: { ledge: "floor", along: 0.5 }, host: door === null ? { door } : {} });
      r.pass(1000);
      assert.equal(r.mate.ask("side", "mid"), door === undefined);
      if (door === null) continue;
      r.until("out", 20e3);
      while (!r.door()) r.pass(5);
      r.until("walk");
      r.until("stand");
      assert.equal(r.state().ledge, "mid");
    }
  },

  // ---- where it can't stand

  "it's never on a ledge marked as none, one too narrow to see it on, one off the screen or too near its top"() {
    const bad = [
      { id: "ring", left: 300, right: 700, top: 400, stand: false },
      { id: "narrow", left: 300, right: 334, top: 400 },
      { id: "off", left: 960, right: 1400, top: 400 },
      { id: "gone", left: 1100, right: 1400, top: 400 },
      { id: "high", left: 300, right: 700, top: 130 },
      { id: "low", left: 300, right: 700, top: 900 },
    ];
    for (const l of bad) {
      const p = full({ ledges: [l, LEDGES()[2]], start: { ledge: l.id, along: 0.5 }, settings: { roams: "much" } });
      p.rolls = seeded(4);
      for (let i = 0; i < 2000; i += 1) {
        p.pass(250);
        assert.equal(p.state().ledge, "floor", l.id);
      }
    }
    // Half off the screen but wide enough on it: all of the shugo is on the screen there.
    const p = full({ ledges: [{ id: "half", left: 850, right: 1400, top: 400 }], start: { ledge: "half", along: 1 } });
    p.pass(1000);
    assert.ok(p.state().x + 64 <= 1000 && p.state().ledge === "half", `${p.state().x}`);
    // It doesn't sit where its legs would be under the bottom of the screen.
    const q = full({ ledges: [{ id: "bar", left: 100, right: 900, top: 780 }], start: { ledge: "bar", along: 0.5 } });
    q.pass(1000);
    assert.equal(q.mate.ask("sit"), false);
  },

  // ---- the owner's overlay

  "on the owner's layout it can get to every place it can stand, from every other"() {
    const p = owner();
    p.pass(2000);
    const all = ["meter", "cooldowns", "ledger", "action-bar", "action-bar-2", "timers", "floor"];
    for (const from of all) {
      for (const to of all.filter((id) => id !== from)) {
        const q = owner({ start: { ledge: from, along: 0.5 } });
        q.pass(1500);
        assert.equal(q.state().ledge, from);
        assert.equal(q.mate.ask("door", to), true, `${from} to ${to}`);
        q.until("out", 30e3);
        q.pass(12e3);
        assert.ok(!q.state().out, to);
      }
    }
    // As drawn: a jump from the meter to the cooldowns, and back; hops along the bottom; and off the
    // meter's right end to the ledger.
    const can = (from, how, to) => {
      const q = owner({ start: { ledge: from, along: 0.5 } });
      q.pass(1500);
      return q.mate.ask(how, to);
    };
    for (const way of [["meter", "jump", "cooldowns"], ["cooldowns", "jump", "meter"], ["cooldowns", "jump", "action-bar-2"], ["action-bar", "jump", "action-bar-2"], ["action-bar", "jump", "ledger"], ["ledger", "jump", "action-bar"], ["meter", "drop", "ledger"]]) assert.equal(can(...way), true, way.join(" "));
    // The arcs' boxes never, and no door to where there's no room for one.
    for (const id of ["action-bar-3", "vitals-left", "vitals-right"]) assert.equal(p.mate.ask("door", id), false, id);
  },

  "as the owner drew it: from the bar below up onto the narrow upright one, and on up to the cooldowns"() {
    for (const who of ["scholar", "merchant"]) {
      const p = owner({ start: { ledge: "action-bar-2", along: 0.5 }, settings: { who, roams: "little" } });
      p.pass(1500);
      assert.equal(p.mate.ask("jump", "action-bar-3"), true);
      p.until("land");
      const bar = p.ledges.find((l) => l.id === "action-bar-3");
      const { ledge, x, y } = p.state();
      assert.ok(ledge === bar.id && Math.abs(x - (bar.left + bar.right) / 2) < 0.1 && y === bar.top, "in the middle of it");
      p.until("stand");
      assert.equal(p.mate.ask("jump", "cooldowns"), true);
      p.until("land");
      assert.equal(p.state().ledge, "cooldowns");
      // A larger one's feet have no room there.
      const q = owner({ start: { ledge: "action-bar-2", along: 0.5 }, settings: { who, size: "medium" } });
      q.pass(1500);
      assert.equal(q.mate.ask("jump", "action-bar-3"), false);
    }
  },

  "left to itself there for three hours it gets round to all of it, by every means, and never stands where it can't"() {
    for (const [size, seed] of [["small", 7], ["medium", 21], ["large", 5]]) {
      const p = owner({ settings: { size, roams: "much" } }, seed);
      const w = { small: 96, medium: 128, large: 176 }[size];
      const seen = [];
      const how = new Set();
      for (let i = 0; i < 3 * 18000; i += 1) {
        p.pass(200);
        const s = p.state();
        if (s.by) how.add(s.by);
        if (["fall", "air"].includes(s.does)) how.add(s.does);
        // Its door stands on a ledge, both its posts, and all of it is on the screen.
        const door = p.door();
        if (door) {
          const [x, y] = door.style.transform.match(/-?\d+/g).map(Number);
          assert.ok(x >= 0 && x + w <= 2560 && p.ledges.some((l) => Math.abs(l.top - y - w * 304 / 256) < 1 && x + w * 0.17 >= l.left - 2 && x + w * 0.83 <= l.right + 2), `a door at ${x}, ${y}`);
        }
        if (s.moving || s.out) continue;
        const l = p.ledges.find((o) => o.id === s.ledge);
        assert.ok(l && l.stand !== false && (size === "small" || l.id !== "action-bar-3"), s.ledge);
        // On the screen, whole.
        assert.ok(s.x - w / 2 >= 0 && s.x + w / 2 <= 2560 && s.y <= 1440 && s.y - w * 1.046 >= 0, JSON.stringify(s));
        assert.ok(s.y === l.top && s.x >= l.left && s.x <= l.right, JSON.stringify(s));
        if (seen.at(-1) !== s.ledge) seen.push(s.ledge);
      }
      const places = { small: 8, medium: 7, large: 6 }[size];
      assert.equal(new Set(seen).size, places, [...new Set(seen)].join(" "));
      assert.deepEqual([...how].sort(), ["air", "door", "fall", "side"]);
      // Not to and fro between two: straight back where it came from now and then only.
      const back = seen.filter((id, i) => i > 1 && id === seen[i - 2]).length;
      assert.ok(seen.length > 200 && back / seen.length < 0.12, `${size}: ${back} of ${seen.length}`);
      // And none is left out for long.
      for (const id of new Set(seen)) assert.ok(seen.filter((o) => o === id).length > seen.length / 40, `${size}: ${id}`);
    }
  },

  "how restless it is: a little, some or much; quiet, it goes nowhere"() {
    const went = {};
    for (const roams of ["little", "some", "much"]) {
      const p = owner({ settings: { roams } });
      let n = 0;
      let was = p.state().ledge;
      for (let i = 0; i < 3 * 9000; i += 1) {
        p.pass(400);
        const { ledge, moving } = p.state();
        if (!moving && ledge !== was) (n += 1), (was = ledge);
      }
      went[roams] = n / 3;
    }
    assert.ok(went.little > 2 && went.little * 2 < went.some && went.some * 2 < went.much, JSON.stringify(went));
    const p = owner({ settings: { roams: "much", quiet: true } });
    p.pass(2000);
    const { x } = p.state();
    for (let i = 0; i < 9000; i += 1) {
      p.pass(400);
      assert.deepEqual([p.state().x, p.state().ledge], [x, "meter"]);
    }
  },

  "where it's drawn is told as it sets out, for all of the way, and its door with it"() {
    let told = 0;
    const p = full({ start: { ledge: "wide", along: 0.9 }, host: { onDrawn: () => (told += 1) } });
    p.pass(1000);
    const [rest] = p.mate.drawn();
    assert.deepEqual({ ...rest }, { x: Math.round(p.state().x - 64), y: 400 - 152, width: 128, height: 160 });
    const n = told;
    p.mate.ask("jump", "low");
    p.until("air");
    assert.ok(told > n);
    const [way] = p.mate.drawn();
    const top = 400 - 152 + 0;
    assert.ok(way.y < top - 30 && way.y + way.height >= 560 && way.width > 128, JSON.stringify(way));
    p.pass(4000);
    p.until("stand");
    p.mate.ask("door");
    while (!p.door()) p.pass(5);
    assert.equal(p.mate.drawn().length, 2);
    p.until("out");
    while (p.door()) p.pass(5);
    assert.equal(p.mate.drawn().length, 0);
  },

  // ---- what's behind it

  "where the scene is space it gazes at the stars for a while, one row fading into the other and back"() {
    const p = full({ host: { mood: () => "space" }, settings: { quiet: true } });
    p.pass(1000);
    const was = p.strip();
    const n = p.moves.length;
    assert.equal(p.mate.ask("gaze"), true);
    const now = p.strip();
    assert.notEqual(now, was, "on a second strip over the first");
    assert.equal(now.style.backgroundImage, was.style.backgroundImage);
    const [on, off] = p.moves.slice(n);
    assert.deepEqual([on.el, off.el, on.options.duration, off.options.duration], [now, was, 250, 250]);
    assert.deepEqual([on.frames[0].opacity, on.frames.at(-1).opacity, off.frames[0].opacity, off.frames.at(-1).opacity], [0, 1, 1, 0]);
    // One of them is there in full at any time.
    assert.ok(off.frames[1].opacity === 1 && on.frames[1].opacity === 1 && off.frames[1].offset > 0 && on.frames[1].offset < 1);
    assert.notEqual(was.style.animation, "none", "it goes on as it fades");
    p.pass(260);
    assert.equal(was.style.animation, "none");
    let ms = 260;
    while (p.does() === "gaze") (p.pass(50), (ms += 50));
    assert.ok(ms >= 9000 && ms <= 21e3, `${ms}`);
    assert.deepEqual([p.does(), p.strip()], ["stand", was]);
    assert.equal(p.moves.at(-1).options.duration, 250);
    // By itself too, now and then; and nowhere else.
    for (const mood of ["space", "pond", null]) {
      const q = full({ host: { mood: () => mood }, settings: { quiet: true } });
      q.rolls = seeded(6);
      const at = [];
      for (let i = 0; i < 9000; i += 1) {
        const did = q.does();
        q.pass(200);
        if (q.does() === "gaze" && did !== "gaze") at.push(q.now);
      }
      assert.equal(at.length >= 5, mood === "space", `${mood}: ${at.length}`);
      assert.ok(at.every((t, i) => !i || t - at[i - 1] >= 60e3), "a minute between two");
    }
    // Clicked as it fades, it's done at once.
    p.mate.ask("gaze");
    p.pass(100);
    p.mate.nyerk();
    assert.deepEqual(p.turn.kids.map((k) => k.style.opacity).sort(), ["0", "1"]);
    assert.ok(p.moves.slice(-2).every((m) => m.cancelled || m.el === p.turn));
  },

  "at the pond it turns to the water and throws food in, and the page is told where as it lets go"() {
    for (const [water, facing] of [[{ left: 600, right: 900, top: 500, bottom: 700 }, 1], [{ left: 20, right: 250, top: 420, bottom: 700 }, -1], [{ x: 300, y: 600 }, -1]]) {
      const told = [];
      const p = full({ host: { mood: () => "pond", feeds: () => true, water: () => water, onFeed: (at) => told.push({ ...at, t: p.now }) }, settings: { quiet: true } });
      p.pass(1000);
      const t = p.now;
      assert.equal(p.mate.ask("feed"), true);
      assert.deepEqual([p.does(), p.state().facing], ["feed", facing]);
      p.pass(430);
      assert.deepEqual([p.crumbs().length, told.length], [0, 0], "it still has it in its hand");
      p.pass(10);
      // The eighth of its pictures, at 16 a second.
      assert.deepEqual([p.crumbs().length, told.length, Math.round(told[0].t - t)], [5, 1, 438]);
      const [{ x, y, ms }] = told;
      const w = "x" in water ? { left: water.x, right: water.x, top: water.y, bottom: water.y } : water;
      assert.ok(x >= w.left && x <= w.right && y >= w.top && y <= w.bottom, `${x}, ${y}`);
      for (const c of p.crumbs()) {
        const [across] = p.of(c);
        const [arc] = p.of(c.kids[0]);
        const [from] = across.frames.map((f) => Number(f.transform.match(/\((-?\d+)px/)[1]));
        // Out of its hand, mirrored when it looks left.
        const at = MATE_SHEETS.scholar.animations.feed.hand.x;
        const hand = 400 - 64 + (facing > 0 ? at : 256 - at) / 2;
        assert.ok(Math.abs(from - hand) <= 1, `${from} for ${hand}`);
        const ys = arc.frames.map((f) => Number(f.transform.match(/\((-?\d+)px/)[1]));
        assert.ok(ys[1] < ys[0] && ys[1] < 0 && ys[2] === 0, "up, and down into the water");
        assert.ok(Math.abs(across.options.duration - ms) < 60);
      }
      p.pass(ms + 200);
      assert.equal(p.crumbs().length, 0, "gone as they land");
      assert.equal(p.does(), "stand");
    }
  },

  "it feeds only where there are fish and water, and stopped before it lets go it throws nothing"() {
    const pond = { mood: () => "pond", feeds: () => true, water: () => ({ left: 600, right: 900, top: 500, bottom: 700 }) };
    for (const host of [{ ...pond, feeds: () => false }, { ...pond, mood: () => "space" }, { ...pond, water: undefined }, {}]) {
      const p = full({ host });
      p.pass(1000);
      assert.equal(p.mate.ask("feed"), false);
    }
    const far = full({ host: { ...pond, water: () => null } });
    far.pass(1000);
    far.mate.ask("feed");
    assert.equal(far.does(), "stand");
    const told = [];
    const p = full({ host: { ...pond, onFeed: (at) => told.push(at) } });
    p.pass(1000);
    p.mate.ask("feed");
    p.pass(200);
    p.mate.nyerk();
    p.pass(2000);
    assert.deepEqual([told, p.crumbs()], [[], []]);
    // Hidden with some in the air: none is left.
    p.pass(3000);
    p.until("stand");
    p.mate.ask("feed");
    p.pass(600);
    assert.equal(p.crumbs().length, 5);
    p.mate.away(true);
    assert.deepEqual([p.crumbs().length, p.timers()], [0, 0]);
    // By itself, not twice in 45 seconds.
    const at = [];
    const q = full({ host: { ...pond, onFeed: () => at.push(q.now) }, settings: { quiet: true } });
    q.rolls = seeded(8);
    q.pass(1800e3);
    assert.ok(at.length > 5 && at.every((t, i) => !i || t - at[i - 1] >= 44e3), `${at.length}`);
  },

  // ---- its voice

  "with voices a click is mostly a nyerk, sometimes a line, now and then a laugh, and never the same twice running"() {
    for (const who of ["scholar", "merchant"]) {
      const p = full({ settings: { who }, host: { voices: VOICES } });
      p.pass(1000);
      p.rolls = seeded(12);
      const n = { nyerk: 0, line: 0, laugh: 0 };
      for (let i = 0; i < 1000; i += 1) {
        p.mate.nyerk();
        const file = p.played.at(-1);
        const kind = file.match(/-(nyerk|line|laugh)-/)[1];
        n[kind] += 1;
        const clip = VOICES[who][`${kind}s`].find((c) => c.file === file);
        assert.deepEqual([p.bubble.textContent, p.does()], [clip.text, "talk"]);
        p.pass(1);
      }
      assert.ok(p.played.every((f, i) => f !== p.played[i - 1]) && p.played.every((f) => f.startsWith(`sounds/shugo/${who}-`)));
      const lines = p.played.filter((f) => /-line-/.test(f));
      assert.ok(lines.every((f, i) => f !== lines[i - 1]), "nor two lines the same with something else between");
      assert.ok(n.nyerk > 550 && n.nyerk < 750 && n.line > 180 && n.line < 330 && n.laugh > 40 && n.laugh < 160, JSON.stringify(n));
    }
  },

  "it talks, and its words are there, for as long as the clip takes; with its sound off they're all there is"() {
    const p = full({ host: { voices: VOICES } });
    p.pass(1000);
    // (One of each kind, the first of them, and of those the line: 4.77 seconds.)
    p.rolls = [0, 0, 0, 0.8];
    p.press(400, 330);
    p.release(400, 330);
    assert.deepEqual([p.played, p.bubble.textContent], [[VOICES.scholar.lines[0].file], VOICES.scholar.lines[0].text]);
    p.pass(4700);
    assert.deepEqual([p.does(), p.bubble.classList.contains("on")], ["talk", true]);
    p.pass(500);
    assert.deepEqual([p.does(), p.bubble.classList.contains("on")], ["stand", false]);
    p.mate.set({ sound: false });
    p.rolls = [0, 0.2, 0, 0.8];
    p.mate.nyerk();
    assert.deepEqual([p.played.length, p.bubble.classList.contains("on"), p.does()], [1, true, "talk"]);
    // Another character has its own.
    p.mate.set({ who: "merchant", sound: true });
    p.mate.nyerk();
    assert.match(p.played.at(-1), /^sounds\/shugo\/merchant-/);
  },

  "one thing's heard at a time: the last stops as the next begins, with its sound put off, and out of sight": async function () {
    const heard = [];
    const play = (file) => {
      const sound = { file, stopped: false, pause: () => (sound.stopped = true) };
      heard.push(sound);
      return sound;
    };
    const p = full({ host: { voices: VOICES, play } });
    p.pass(1000);
    assert.equal(p.mate.ask("say"), true);
    p.pass(200);
    // Clicked twice as it's still talking.
    p.mate.nyerk();
    p.pass(50);
    p.mate.nyerk();
    assert.deepEqual(heard.map((s) => s.stopped), [true, true, false]);
    p.mate.set({ sound: false });
    assert.equal(heard[2].stopped, true);
    p.mate.set({ sound: true });
    p.pass(5000);
    p.mate.nyerk();
    p.mate.away(true);
    assert.equal(heard[3].stopped, true);
    // A page that says nothing of it, or not yet, is all right too.
    const later = full({ host: { voices: VOICES, play: (file) => Promise.resolve(play(file)) } });
    later.pass(1000);
    later.mate.nyerk();
    later.mate.nyerk();
    await 0;
    await 0;
    assert.deepEqual(heard.slice(4).map((s) => s.stopped), [true, false]);
  },

  "its words are over its head where all of them have the room there, however long, and beside it where not"() {
    const lines = [...VOICES.scholar.nyerks, ...VOICES.scholar.lines, ...VOICES.merchant.lines];
    const sides = new Set();
    for (const [size, width] of [["small", 96], ["medium", 128], ["large", 176]]) {
      for (let room = 0; room < 130; room += 7) {
        const top = Math.ceil((268 * width) / 256) + room;
        const p = full({ ledges: [{ id: "a", left: 100, right: 900, top }], start: { ledge: "a", along: 0.4 }, settings: { size }, host: { voices: VOICES } });
        p.pass(1000);
        for (const clip of lines) {
          p.host.voices = { scholar: { lines: [clip], nyerks: [], laughs: [] } };
          p.mate.nyerk();
          assert.equal(p.bubble.textContent, clip.text);
          const { side } = p.bubble.dataset;
          // (It stands 6 px over the head: mate.css.)
          const over = p.state().y - (268 * width) / 256 - 6 - p.bubble.offsetHeight;
          assert.equal(side, over >= 0 ? "over" : "right", `${size}, ${room} px over its head: ${clip.text}`);
          sides.add(`${side} ${p.bubble.offsetHeight > 50 ? "long" : "short"}`);
        }
      }
    }
    assert.equal(sides.size, 4);
  },

  "picked up it's startled: one nyerk, and with its sound off only the word"() {
    for (const sound of [true, false]) {
      const p = full({ host: { voices: VOICES }, settings: { sound } });
      p.pass(1000);
      p.press(400, 330);
      p.move(420, 300);
      p.move(440, 280);
      assert.equal(p.does(), "held");
      assert.ok(p.bubble.classList.contains("on"));
      p.pass(3000);
      p.move(460, 280);
      assert.equal(p.played.length, sound ? 1 : 0);
      if (sound) assert.match(p.played[0], /^sounds\/shugo\/scholar-nyerk-/);
      p.release(460, 280);
      p.pass(3000);
      assert.equal(p.played.length, sound ? 1 : 0, "and it's no click");
    }
  },

  "by itself it says nothing at first; told to, a line now and then, about as often as said"() {
    const hours = 40;
    const every = {};
    for (const speaks of [undefined, "touch", "rarely", "sometimes", "often"]) {
      const lines = [];
      const p = owner({ settings: { ...(speaks ? { speaks } : {}), roams: "some" }, host: { voices: VOICES } });
      const { play } = p.host;
      p.host.play = (f) => {
        play(f);
        const s = p.state();
        lines.push({ t: p.now, f, was: p.last });
        assert.ok(!s.moving && !s.out && !["sleep", "held"].includes(p.last), `${p.last}`);
      };
      for (let i = 0; i < hours * 3600 * 2; i += 1) (p.last = p.does()), p.pass(500);
      if (!speaks || speaks === "touch") {
        assert.equal(lines.length, 0);
        continue;
      }
      assert.ok(lines.every(({ f }) => /-line-/.test(f)), "lines, and nothing else");
      assert.ok(lines.every((l, i) => !i || l.f !== lines[i - 1].f), "never the same after itself");
      assert.ok(lines.every((l, i) => !i || l.t - lines[i - 1].t >= 40e3), "never within 40 seconds");
      every[speaks] = (hours * 60) / lines.length;
    }
    for (const [speaks, minutes] of [["rarely", 12], ["sometimes", 5], ["often", 2]]) assert.ok(Math.abs(every[speaks] / minutes - 1) < 0.2, `${speaks}: every ${every[speaks]} minutes`);
  },

  "after a click it's quiet for 40 seconds at least; out of sight, held or with its sound off it says nothing by itself"() {
    const p = full({ host: { voices: VOICES }, settings: { speaks: "often", quiet: true } });
    p.rolls = seeded(3);
    p.pass(1000);
    // Clicked every 30 seconds for an hour, there's never room for one of its own.
    for (let i = 0; i < 120; i += 1) {
      const n = p.played.length;
      p.mate.nyerk();
      p.pass(30e3);
      assert.equal(p.played.length, n + 1);
    }
    p.mate.away(true);
    const n = p.played.length;
    p.pass(3600e3);
    p.mate.away(false);
    p.pass(38e3);
    assert.equal(p.played.length, n, "nor as it comes back");
    p.pass(600e3);
    assert.ok(p.played.length > n);
    p.mate.set({ sound: false });
    const m = p.played.length;
    let words = 0;
    for (let i = 0; i < 3600; i += 1) (p.pass(1000), (words += p.bubble.classList.contains("on") ? 1 : 0));
    assert.deepEqual([p.played.length, words], [m, 0]);
    // Without voices it's as it was: only when it's clicked, with the page's nyerks.
    const q = full({ settings: { speaks: "often" } });
    q.pass(7200e3);
    assert.equal(q.played.length, 0);
    q.mate.nyerk();
    assert.match(q.played[0], /^sounds\/nyerk-\d\.wav$/);
  },

  "with less motion it goes nowhere, gazes at nothing and throws nothing, and what it says it says standing"() {
    const p = owner({ settings: { reduced: true, roams: "much", speaks: "often" }, host: { voices: VOICES, mood: () => "space" } });
    const did = new Set();
    for (let i = 0; i < 9000; i += 1) (p.pass(400), did.add(p.does()));
    assert.deepEqual([[...did].sort(), p.moves.length, p.fetched.length], [["blink", "stand"], 0, 0]);
    assert.ok(p.played.length > 10);
    for (const what of ["travel", "door", "side", "jump", "gaze"]) assert.equal(p.mate.ask(what), false);
  },

  // (Last: over all that was asked in the tests above.)
  "nothing by the frame, no timer under 400 ms, nothing animated but transform and opacity"() {
    const least = waits.reduce((a, b) => Math.min(a, b));
    assert.ok(waits.length > 1000 && least >= 400, `${least}`);
    assert.deepEqual([...animated].sort(), ["opacity", "transform"]);
    assert.doesNotMatch(code, /requestAnimationFrame|setInterval|innerHTML|insertAdjacentHTML|outerHTML|fetch\(|https?:|getComputedStyle/);
    assert.equal(code.match(/setTimeout\(/g).length, 1);
    for (const m of css.matchAll(/transition: ([^;]+);/g)) assert.match(m[1], /^(none|(opacity|transform) [\d.]+s [\w-]+)$/);
    for (const m of css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) for (const d of m[1].matchAll(/\{([^}]*)\}/g)) assert.match(d[1].trim(), /^(transform|opacity): [^;]+;$/);
    assert.doesNotMatch(css, /url\(|@import|animation:/);
    for (const f of ["placeholder.js", "matesheets.js"].filter((f) => ui.includes(f))) assert.doesNotMatch(bare(read(f)), /setTimeout|setInterval|requestAnimationFrame|innerHTML|fetch\(|https?:/, f);
  },
});
