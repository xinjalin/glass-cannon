// The overlay's performance log (ui/perf.js), run as the overlay's page has it, with a clock,
// frames and an app of its own: node crates/glass-cannon/ui-tests/perf.test.mjs (exits
// non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const source = read("perf.js");

// The overlay's page loads it, after hud.js (whose own way to the app it uses).
const scripts = [...read("hud.html").matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
assert.ok(scripts.indexOf("perf.js") > scripts.indexOf("hud.js"), "hud.html loads perf.js after hud.js");
// Nothing of it runs with every frame, and nothing on a timer but the minute's.
assert.ok(!/setInterval/.test(source));

// What it takes from the other pages' scripts by name is there under that name: it looks
// quietly, so a name changed there would only show as a log that's empty or all zeros.
for (const name of ["invoke", "asked", "boss"]) {
  assert.ok(new RegExp(`^(?:const|let) ${name}\\b`, "m").test(read("hud.js")), `hud.js has no ${name} of its own`);
  assert.ok(new RegExp(`\\b${name}\\b`).test(source), `perf.js doesn't use ${name}`);
}

const MINUTE = 60_000;
const COUNTERS = { ticks: 600, ms: 41.26, late_ms: 90, worst_ms: 3.14, skipped: 2 };
const counted = read("theme.js").match(/window\.__gcPerf = \{([^}]*)\};/);
assert.deepEqual([...counted[1].matchAll(/(\w+):/g)].map((m) => m[1]), Object.keys(COUNTERS), "theme.js counts what's read here");

// A widget's page: so many elements, animations and numbers, and its counters (or none).
function madePage({ elements = 10, animations = [], ct = 0, canvases = [], images = 0, counters = COUNTERS } = {}) {
  const doc = {
    getElementsByTagName: (tag) => (tag === "*" ? { length: elements } : tag === "canvas" ? canvases : []),
    getElementsByClassName: (c) => ({ length: c === "ct-line" ? ct : 0 }),
    getAnimations: () => animations,
    images: { length: images },
  };
  return { doc, win: counters ? { __gcPerf: { ...counters } } : {} };
}
function madeWidget(name, page, { hidden = false } = {}) {
  const frame = page && { src: `http://app/${name}.html`, getAttribute: () => `${name}.html`, contentDocument: page.doc, contentWindow: page.win };
  const el = { hidden, dataset: { widget: name }, querySelector: () => frame };
  if (frame) page.win.frameElement = { closest: () => el };
  return el;
}

// The overlay's page with these widgets, and a clock moved by hand.
function overlay({ widgets = [], answer = async () => null } = {}) {
  let now = 0;
  let timers = [];
  let nextId = 1;
  const later = (fn, ms) => {
    timers.push({ id: nextId, at: now + ms, fn });
    return nextId++;
  };
  const listeners = new Map();
  const observers = new Map();
  const sent = [];
  const own = madePage({ elements: 150 });
  const document = Object.assign(own.doc, {
    hidden: false,
    querySelectorAll: (sel) => (sel === ".widget" ? widgets : []),
    getElementById: () => null,
    documentElement: { classList: { contains: () => false } },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  });
  const page = {
    window: own.win,
    document,
    performance: { now: () => now, memory: { usedJSHeapSize: 31.44e6, totalJSHeapSize: 60e6 } },
    PerformanceObserver: class {
      constructor(hear) {
        this.hear = hear;
      }
      observe({ type }) {
        this.type = type;
        observers.set(type, this);
      }
      disconnect() {
        observers.delete(this.type);
      }
      takeRecords() {
        return [];
      }
    },
    setTimeout: later,
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    // At rest half the time: 10 ms of every 20.
    requestIdleCallback: (fn) => later(() => fn({ timeRemaining: () => 10 }), 20),
    requestAnimationFrame: (fn) => later(fn, 8),
    invoke: (cmd, args) => {
      sent.push({ cmd, args, at: now });
      return answer(sent.length);
    },
    asked: new Map([["a", 1]]),
    boss: null,
  };
  new Function(...Object.keys(page), source)(...Object.values(page));
  return {
    document,
    sent,
    observers,
    timers: () => timers,
    own: own.win,
    notes: () => sent.map((s) => s.args.sample),
    tell: (type, ...entries) => observers.get(type).hear({ getEntries: () => entries }),
    hide(on) {
      document.hidden = on;
      listeners.get("visibilitychange")?.();
    },
    async go(ms) {
      const until = now + ms;
      for (;;) {
        // What was promised comes before the next timer.
        await new Promise((ok) => setImmediate(ok));
        const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = Math.max(now, due.at);
        due.fn();
      }
      now = until;
    },
  };
}

// ---- a sample's shape, and the counters set back to nothing
{
  const cooldowns = madePage({
    elements: 92,
    images: 10,
    canvases: [{ width: 100, height: 200 }],
    animations: [{ animationName: "bar-ready", playState: "running" }, { transitionProperty: "width", playState: "running" }, { playState: "finished" }],
  });
  const text = madePage({ elements: 40, ct: 7, counters: null });
  const o = overlay({ widgets: [madeWidget("cooldowns", cooldowns), madeWidget("combat-text", text), madeWidget("meter", madePage(), { hidden: true }), madeWidget("cubes", null)] });
  assert.equal(o.sent.length, 0, "nothing at load");
  // A long task and a slow frame of the cooldowns' own.
  o.tell("longtask", { duration: 80, attribution: [{ containerSrc: "http://app/cooldowns.html" }] }, { duration: 60, attribution: [] });
  o.tell("long-animation-frame", { startTime: 100, duration: 90, renderStart: 170, scripts: [{ duration: 65, sourceURL: "http://app/cooldowns.js?x", sourceFunctionName: "draw", window: cooldowns.win }] });
  await o.go(MINUTE - 1);
  assert.equal(o.sent.length, 0, "nothing in the first minute");
  await o.go(5000);
  assert.equal(o.sent.length, 1);
  assert.equal(o.sent[0].cmd, "perf_note");
  assert.deepEqual(Object.keys(o.sent[0].args), ["sample"]);
  const s = o.notes()[0];
  assert.equal(s.up, 61);
  assert.equal(s.late, 0);
  assert.ok(Math.abs(s.free - 50) <= 1, `at rest half the time, not ${s.free}%`);
  assert.deepEqual(s.frames, [8, 8, 8]);
  assert.deepEqual(s.long, [2, 140, 80]);
  assert.deepEqual(s.slow, [1, 90, 90, 65, 20]);
  assert.deepEqual(s.by, { "cooldowns cooldowns.js draw": 65 });
  assert.deepEqual(s.heap, [31.4, 60]);
  assert.deepEqual(s.pages, [3, 3, 0]);
  assert.equal(s.asks, 1);
  assert.equal(s.ct, 7);
  assert.deepEqual(s.anims, { "bar-ready": 1, "~width": 1, script: 1 });
  assert.deepEqual(Object.keys(s.w), ["hud", "cooldowns", "combat-text", "meter"]);
  assert.deepEqual(s.w.cooldowns, { t: 600, ms: 41.3, late: 90, worst: 3.1, skip: 2, el: 92, cv: [1, 20], img: 10, long: [1, 80], an: 3, held: 1 });
  assert.deepEqual(s.w["combat-text"], { el: 40, ct: 7 }, "a page without counters is there without them");
  assert.equal(s.w.meter.off, 1);
  assert.deepEqual(s.all, { t: 1800, ms: 123.9, late: 270, worst: 3.1, skip: 6, el: 292, an: 3, held: 1, img: 10 });
  // Read, and begun again.
  const none = { ticks: 0, ms: 0, late_ms: 0, worst_ms: 0, skipped: 0 };
  assert.deepEqual(cooldowns.win.__gcPerf, none);
  assert.deepEqual(o.own.__gcPerf, none);
  assert.equal(text.win.__gcPerf, undefined, "none made where there were none");
  await o.go(MINUTE);
  assert.equal(o.sent.length, 2, "one a minute");
  const t = o.notes()[1];
  assert.equal(t.span, 60);
  assert.equal(t.w.cooldowns.t, 0);
  assert.equal(t.long, undefined);
  assert.equal(t.slow, undefined);
  console.log("ok a sample says how busy each page was and what it holds, and starts again");
}

// ---- never more often than once a minute, over an hour
{
  const o = overlay({ widgets: [madeWidget("meter", madePage())] });
  await o.go(61 * MINUTE);
  assert.ok(o.sent.length >= 60 && o.sent.length <= 61, `${o.sent.length}`);
  for (let i = 1; i < o.sent.length; i++) assert.ok(o.sent[i].at - o.sent[i - 1].at >= MINUTE);
  console.log("ok one sample a minute");
}

// ---- hidden: nothing sent, and what's counted goes into the next sample
{
  const meter = madePage();
  const o = overlay({ widgets: [madeWidget("meter", meter)] });
  await o.go(MINUTE + 5000);
  o.hide(true);
  await o.go(5 * MINUTE);
  assert.equal(o.sent.length, 1, "nothing while hidden");
  meter.win.__gcPerf.ticks = 12;
  o.hide(false);
  await o.go(MINUTE);
  assert.equal(o.sent.length, 2);
  const s = o.notes()[1];
  assert.deepEqual(s.hid, [2, 300]);
  assert.ok(s.span >= 300);
  assert.equal(s.w.meter.t, 12);
  // Hidden between the minute and the sample: not sent either.
  await o.go(MINUTE - 5000 + 100);
  o.hide(true);
  await o.go(5000);
  assert.equal(o.sent.length, 2);
  console.log("ok nothing while the overlay is hidden");
}

// ---- an app without the command: no more of it, and no timer left
{
  const o = overlay({ widgets: [madeWidget("meter", madePage())], answer: async () => Promise.reject("Command perf_note not found") });
  await o.go(10 * MINUTE);
  assert.equal(o.sent.length, 1);
  assert.equal(o.timers().length, 0);
  assert.equal(o.observers.size, 0);
  console.log("ok quiet for good when the app has no such command");
}
// One note the app couldn't write doesn't end it; three in a row do.
{
  const o = overlay({ answer: async (n) => (n === 2 ? null : Promise.reject("the disk is full")) });
  await o.go(12 * MINUTE);
  assert.equal(o.sent.length, 5);
  assert.equal(o.timers().length, 0);
  console.log("ok a note refused now and then is let go");
}

// ---- no part of it throws into the page, and the rest of the sample still goes
{
  const broken = madeWidget("pets", madePage());
  Object.defineProperty(broken.querySelector(), "contentDocument", { get: () => assert.fail("not ours to look into") });
  const half = madePage();
  half.doc.getAnimations = () => assert.fail("no such thing");
  const o = overlay({ widgets: [broken, madeWidget("farm", half)] });
  await o.go(MINUTE + 5000);
  assert.deepEqual(Object.keys(o.notes()[0].w), ["hud", "farm"]);
  assert.equal(o.notes()[0].w.farm.el, 10);
  console.log("ok what can't be read is left out");
}

// ---- a page whose frame is gone but which something still holds
{
  const widgets = [madeWidget("meter", madePage()), madeWidget("target", madePage())];
  const held = widgets[1];
  const o = overlay({ widgets });
  await o.go(MINUTE + 5000);
  widgets.pop();
  await o.go(MINUTE);
  assert.deepEqual(o.notes()[1].pages, [1, 1, 1]);
  assert.ok(held);
  console.log("ok a page still in memory after its frame went is counted");
}

// ---- within 16 KB: the detail goes, the totals stay
{
  const sizeOf = (s) => new TextEncoder().encode(JSON.stringify(s)).length;
  for (const [count, cut] of [[3, undefined], [200, 2], [1500, 3]]) {
    const widgets = Array.from({ length: count }, (_, i) => madeWidget(`widget-${i}`, madePage({ images: 3, ct: 2, counters: { ...COUNTERS, ms: i } })));
    const o = overlay({ widgets });
    await o.go(MINUTE + 5000);
    const s = o.notes()[0];
    assert.ok(sizeOf(s) <= 16 * 1024, `${count} widgets: ${sizeOf(s)} bytes`);
    assert.equal(s.cut, cut, `${count} widgets`);
    assert.equal(s.all.t, 600 * (count + 1));
    assert.equal(s.all.el, 150 + 10 * count);
    assert.deepEqual(s.pages, [count, count, 0]);
    assert.ok(s.free != null && s.heap);
    // The busiest are the ones kept.
    if (cut) assert.equal(s.w[`widget-${count - 1}`].ms, count - 1);
    if (cut === 3) assert.equal(s.w["widget-0"], undefined);
  }
  console.log("ok a sample stays within 16 KB");
}
