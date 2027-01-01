// The scrolling combat text's queue (ui/combattext.js), run as the page has it with just
// enough of a page around it and a clock of its own:
// node crates/glass-cannon/ui-tests/combattext.test.mjs (exits non-zero on a failure).
//
// What's kept here: how long a number may wait for its hit in a busy fight, what's counted
// together, what goes unseen first, that a slow fight's numbers start as they always have,
// and that nothing stays behind once they're done. Both ways of a busy fight (one column
// that goes faster, and a cluster), and the sample numbers while the overlay's arranged,
// which are to show each setting as it is in play. And one spot, the way beside those: how many are
// up, that a number pushed on goes from where it is, and what the DPS line does; the number
// styles and the tags; and that with neither, a number is what it always was.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const SOURCE = `${read("combatpixel.js")}\n${read("combattext.js")}`;
const panelJs = read("panel.js");
const fmtSource = panelJs.match(/\nfunction fmt\([^)]*\) \{\n[\s\S]*?\n\}\n/);
assert.ok(fmtSource, "panel.js has no fmt");
const fmt = new Function(`${fmtSource[0]}; return fmt;`)();

const WIDTH = 200;
const HEIGHT = 260;
const BLEED = 120;

// A fresh page with the settings given: its functions, its clock, and what it did. `late`
// makes every timer that much later than asked for (a busy page); `seed` is for its
// Math.random; `answer` is the app's to a command (without it none is ever answered);
// `frame()`: how long after an animation's made the page draws its first frame of it, and how
// long before a change to one it drew its last (ms). A busy fight goes as `mode` says where the
// settings don't name a way.
let mode = "cluster";
function open(settings = {}, { late = 0, height = HEIGHT, area = "dealt", seed = 1, answer = null, frame = () => 0, search = "" } = {}) {
  let now = 1000;
  let timers = [];
  let ids = 0;
  const animations = [];
  function node(tag, className = "", text = "") {
    const n = {
      tag,
      className,
      textContent: text,
      kids: [],
      parent: null,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      clientWidth: WIDTH,
      clientHeight: height,
      offsetLeft: BLEED,
      // (Beside className, which stays what it was made with.)
      marks: new Set(),
      classList: { add(c) { n.marks.add(c); }, toggle(c, on) { if (on) n.marks.add(c); else n.marks.delete(c); } },
      append(...k) { for (const x of k) { x.remove(); x.parent = n; n.kids.push(x); } },
      prepend(...k) { n.append(...k); },
      remove() { if (n.parent === box) n.goneAt = now; if (n.parent) n.parent.kids = n.parent.kids.filter((x) => x !== n); n.parent = null; },
      querySelector: (what) => n.kids.find((k) => k.className === what.slice(1)) || null,
      animate(frames, options) {
        // As the browser has it: its time goes by its playbackRate from its start, and it
        // starts with the first frame that shows it, unless it's told when. Another
        // playbackRate has it go on from where the last frame had it; another start puts it
        // where that says.
        let rate = 1;
        let begun = null;
        const first = now + frame();
        const start = () => begun ?? (now >= first ? (begun = first) : null);
        const a = {
          on: n, frames, options, cancelled: false, told: [], born: now,
          cancel() { a.stopped ??= a.time(); a.cancelled = true; },
          get playbackRate() { return rate; },
          set playbackRate(r) { if (start() != null) { const last = now - frame(); begun = last - ((last - begun) * rate) / r; } rate = r; a.told.push([now, r]); },
          get startTime() { return start(); },
          set startTime(t) { begun = t; },
          time: () => (start() == null ? 0 : (now - begun) * rate),
        };
        animations.push(a);
        return a;
      },
    };
    return n;
  }
  const box = node("main");
  const listeners = {};
  // (The pixel style's drawings: what's put on them is combatpixel.test.mjs's.)
  const ink = { createImageData: (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }) };
  for (const k of ["putImageData", "drawImage", "scale", "rotate", "translate", "save", "restore", "beginPath", "moveTo", "lineTo", "quadraticCurveTo", "fill"]) ink[k] = () => {};
  ink.createLinearGradient = ink.createRadialGradient = () => ({ addColorStop() {} });
  const document = { hidden: false, createElement: (tag) => Object.assign(node(tag), { getContext: () => ink }) };
  const getComputedStyle = () => ({ getPropertyValue: () => "#ffffff" });
  const ticks = [];
  // What the page has the overlay play, and when.
  const posted = [];
  const random = Object.create(Math);
  random.random = dice(seed);
  const page = {
    $: () => box,
    AREA: area,
    AREA_LABELS: { dealt: "damage dealt" },
    document,
    getComputedStyle,
    window: { addEventListener: (name, fn) => { listeners[name] = fn; }, location: { search }, parent: { postMessage: (message, to) => posted.push({ message, to, at: now }) } },
    Math: random,
    el: node,
    setText: (n, text) => { n.textContent = text; },
    fmt,
    icons: new Map(),
    iconFor() {},
    morph: (parent, kids) => { parent.kids = []; parent.append(...kids); },
    invoke: (cmd, args) => (answer ? Promise.resolve(answer(cmd, args)) : new Promise(() => {})),
    tauri: { event: { listen: (name, fn) => { listeners[name] = fn; } } },
    onTick: (ms, fn) => ticks.push({ ms, fn }),
    ResizeObserver: class { constructor(fn) { listeners.resize = fn; } observe() {} },
    performance: { now: () => now },
    // (The two clocks don't start together.)
    Date: { now: () => now + 7_000_013 },
    setTimeout: (fn, ms) => { timers.push({ id: ++ids, at: now + ms + late, fn }); return ids; },
    clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
  };
  const started = [];
  const ct = new Function(
    ...Object.keys(page),
    "started",
    `${SOURCE}
const first = setup;
setup = { ...setup, ...${JSON.stringify({ busy: mode, ...settings })} };
applySetup();
const plain = start;
start = (c, l, now, lane) => { started.push({ l, key: l.key, at: now, waited: now - l.at, lane, tall: heightOf(l), wide: l.wide, column: c === columns.crit ? "crit" : "main", rate: c.rate, crowded: c.crowded != null }); return plain(c, l, now, lane); };
return { take, columns, first, setup: () => setup, spot: () => spotted, bigRule };`,
  )(...Object.values(page), started);
  // The clock on to `t`, what's due on the way done in its turn.
  function to(t) {
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      if (!timers.length || timers[0].at > t) break;
      const due = timers.shift();
      now = Math.max(now, due.at);
      due.fn();
    }
    now = Math.max(now, t);
  }
  return {
    ...ct, box, document, animations, started, posted, to,
    on: (ms) => to(now + ms),
    now: () => now,
    send: (events, more = {}) => listeners["combat-text"]({ payload: { last: events.at(-1).seq, events, ...more } }),
    timers: () => timers.length,
    ticks,
    // The settings panel's change, and arranging the overlay or done with it.
    set: (change) => listeners["combat-text-setup"]({ payload: { area, ...change } }),
    arrange: (on) => listeners.message({ data: { type: "gc-editing", on } }),
    // The settings page's play button beside a big hits' rule.
    sampleBig: (rule) => listeners.message({ data: { type: "gc-sample-big", rule } }),
    // The widget's box another height (or told of one that's as it was).
    resize: (h) => { box.clientHeight = h; listeners.resize(); },
    waiting: () => ct.columns.main.waiting.length + ct.columns.crit.waiting.length,
    live: () => ct.columns.main.live.length + ct.columns.crit.live.length,
  };
}

// The same made-up fight every time.
function dice(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
// A big hits' rule, and one of an amount for each of the kinds.
const rule = (from, kinds, leave = "same", sound = "none") => ({ kinds: [].concat(kinds), from, leave, sound });
const KINDS = ["normal", "crit", "perfect", "double"];
const each = (from, leave) => KINDS.map((kind) => rule(from, kind, leave));
const hit = (skill, over = {}) => ({ amount: 40_000, skill, crit: false, tick: false, miss: null, hits: 1, name: "Test Jab", who: null, icon_key: null, ...over });

// So many hits a second for a while, at moments of their own; each of another skill
// (`skills` 0: nothing to count together), or of one of a few.
function fight(page, rate, seconds, skills = 0) {
  const roll = dice(7);
  const from = page.now();
  const n = rate * seconds;
  let most = 0;
  for (let i = 0; i < n; i++) {
    page.to(from + ((i + roll()) * 1000) / rate);
    page.take(hit(skills ? Math.floor(roll() * skills) : i, { crit: roll() < 0.3, tick: roll() < 0.12 }));
    most = Math.max(most, page.waiting());
  }
  return { n, most };
}
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];
const seen = (page) => page.started.reduce((sum, s) => sum + s.l.hits, 0);
function nothingLeft(page) {
  page.on(20_000);
  assert.equal(page.waiting(), 0, "none waiting");
  assert.equal(page.live(), 0, "none on their way");
  assert.equal(page.box.kids.length, 0, "no line in the page");
  assert.equal(page.timers(), 0, "no timer left");
  assert.ok(page.animations.length && page.animations.every((a) => a.cancelled || a.options.duration === 140), "every number's animation stopped");
}

let passed = 0;
function test(name, fn, modes = ["cluster"]) {
  for (const m of modes) {
    mode = m;
    fn();
  }
  passed += 1;
  console.log(`ok ${name}${modes.length > 1 ? " (both ways)" : ""}`);
}
// What holds whatever's chosen for a busy fight.
const BOTH = ["cluster", "column"];

test("a busy fight's numbers are up within a few tenths of a second", () => {
  for (const settings of [{}, { motion: "straight" }, { crits: "right", crit_gap: 30 }, { align: "left" }, { align: "right" }, { steady: false }, { name: true }, { motion: "static" }]) {
    for (const skills of [0, 14]) {
      for (const rate of [15, 30]) {
        const page = open(settings);
        const { n } = fight(page, rate, 60, skills);
        page.on(2000);
        const waits = page.started.map((s) => s.waited);
        const what = `${JSON.stringify(settings)}, ${rate}/s, ${skills || "all"} skills`;
        // (Critical hits wait a little longer than the rest before they're given up.)
        const rest = page.started.filter((s) => !s.l.crit).map((s) => s.waited);
        assert.ok(at(rest, 0.95) <= 400, `${what}: p95 ${at(rest, 0.95)} ms`);
        assert.ok(at(waits, 0.95) <= 550, `${what}: p95 with critical hits ${at(waits, 0.95)} ms`);
        // (The most there can be is a column of its own: calm for up to 800 ms, then a rush.)
        assert.ok(at(waits, 1) <= 1000, `${what}: at most ${at(waits, 1)} ms`);
        if (rate === 15) assert.ok(at(waits, 0.5) <= 400, `${what}: median ${at(waits, 0.5)} ms`);
        // As it is at first, hardly a hit goes unseen at 15 a second (with every one of
        // another skill, nothing to count it into: more do).
        if (rate === 15 && settings.crits === undefined && !settings.name) assert.ok(seen(page) >= n * (skills ? 0.8 : 0.6), `${what}: ${seen(page)} of ${n} seen`);
        nothingLeft(page);
      }
    }
  }
});

test("critical hits are the last to go unseen, in a column of their own too", () => {
  // The most of them that may be missed at 8 and 15 hits a second, in every hundred.
  for (const [settings, most] of [[{}, [2, 8]], [{ crits: "right", crit_gap: 30 }, [2, 15]], [{ crits: "left", crit_gap: 30, merge: false }, [5, 26]]]) {
    [8, 15].forEach((rate, i) => {
      const page = open(settings);
      const roll = dice(7);
      const from = page.now();
      let sent = 0;
      for (let k = 0; k < rate * 60; k++) {
        page.to(from + ((k + roll()) * 1000) / rate);
        const crit = roll() < 0.3;
        if (crit) sent += 1;
        page.take(hit(Math.floor(roll() * 14), { crit }));
      }
      nothingLeft(page);
      const got = page.started.reduce((sum, s) => sum + (s.l.crit ? s.l.hits : 0), 0);
      const missed = 100 * (1 - got / sent);
      assert.ok(missed <= most[i], `${JSON.stringify(settings)}, ${rate}/s: ${missed.toFixed(1)}% of critical hits unseen`);
    });
  }
}, BOTH);

test("a few hits at once are all shown, however slowly their column makes room", () => {
  for (const late of [0, 8]) {
    for (const size of [100, 125, 150, 200, 300]) {
      for (const speed of [50, 60, 100]) {
        for (const over of [{}, { name: true }]) {
          const page = open({ crits: "right", size, speed, ...over }, { late });
          for (let i = 0; i < 3; i++) page.take(hit(i, { crit: true }));
          page.on(3000);
          const waits = page.started.map((s) => Math.round(s.waited));
          const what = `size ${size}, speed ${speed}, timers ${late} ms late: after ${waits.join(", ")} ms`;
          assert.equal(waits.length, 3, what);
          // The second no later than the calm rule's longest, the third behind it.
          assert.ok(waits[1] <= 800 + late && waits[2] <= 1500, what);
        }
      }
    }
  }
}, BOTH);

test("no number goes before it has faded, with more coming than there's room for", () => {
  for (const [settings, rate, height] of [[{}, 30, 700], [{ speed: 50 }, 15, 500], [{ speed: 50 }, 30, 500], [{ size: 60 }, 30, 400]]) {
    const page = open(settings, { height });
    fight(page, rate, 30, 14);
    let most = 0;
    for (let i = 0; i < 40; i++) {
      page.take(hit(i));
      page.on(33);
      most = Math.max(most, page.live());
    }
    assert.ok(most <= 40, `${most} in the page`);
    nothingLeft(page);
    const what = `${JSON.stringify(settings)}, ${rate}/s`;
    let hurried = 0;
    for (const { l, at: from } of page.started) {
      const [way, ...more] = page.animations.filter((a) => a.on === l.line && a.options.duration !== 140);
      const early = more.at(-1);
      if (early) {
        // From as faded as it was, to nothing.
        hurried += 1;
        assert.equal(more.length, 1);
        assert.equal(early.frames.at(-1).opacity, 0);
        assert.ok(l.line.goneAt >= l.ends, what);
        assert.ok(early.frames[0].opacity > 0 && early.frames[0].opacity <= 1, what);
      } else assert.ok(l.line.goneAt - from >= way.options.duration - 150 - 0.01, `${what}: gone after ${l.line.goneAt - from} ms`);
    }
    assert.ok(hurried > 0, `${what}: none had to`);
  }
});

test("past the limit: one animation a number at any moment, and the faded ones go at once", () => {
  for (const [settings, height, rate] of [[{ speed: 50 }, 500, 10], [{}, 700, 10], [{}, 900, 15], [{}, 260, 15]]) {
    const page = open({ merge: false, ...settings }, { height });
    const what = `${JSON.stringify(settings)}, ${height} px, ${rate}/s`;
    const roll = dice(7);
    const from = page.now();
    let hurried = 0;
    for (let i = 0; i < rate * 15; i++) {
      page.to(from + ((i + roll()) * 1000) / rate);
      page.take(hit(i));
      for (const l of page.columns.main.live) {
        assert.ok(page.now() - l.ends <= 200, `${what}: still there ${page.now() - l.ends} ms after its end`);
        const running = page.animations.filter((a) => a.on === l.line && !a.cancelled);
        assert.equal(running.length, 1, what);
        if (!l.hurried || running[0].options.duration !== 400) continue;
        hurried += 1;
        // Its way goes on in it, only moved and faded.
        assert.ok(running[0].frames.every((f) => f.transform && f.opacity !== undefined));
      }
      assert.ok(page.box.kids.length <= 35, `${what}: ${page.box.kids.length} in the page`);
    }
    if (settings.speed || height > 260) assert.ok(hurried > 0, `${what}: none had to`);
    nothingLeft(page);
  }
});

test("numbers near each other stay more than half a row apart, or beside each other", () => {
  // Where a number's left and right edges are `ms` after its start, for a font of the usual
  // width; and how far up.
  const TRAVEL = (tall) => ((HEIGHT - tall) / 95) * 1000;
  const spot = (s, now, align, bow) => {
    const t = (now - s.at) / TRAVEL(s.tall);
    const wide = s.wide * 0.84;
    const share = { left: 0, center: 0.5, right: 1 }[align];
    const x = share * WIDTH + s.lane + bow * 4 * t * (1 - t);
    return { t, from: x - share * wide, to: x + (1 - share) * wide, up: ((now - s.at) * 95) / 1000 };
  };
  for (const [settings, bow] of [[{}, 90], [{ side: "left" }, -90], [{ align: "left" }, 90], [{ align: "right" }, 90], [{ motion: "straight" }, 0]]) {
    for (const rate of [8, 15]) {
      const page = open(settings);
      const what = `${JSON.stringify(settings)}, ${rate}/s`;
      fight(page, rate, 30, 14);
      const align = settings.align || "center";
      let beside = 0;
      page.started.forEach((b, i) => {
        // All of it on the page, wherever its arc takes it.
        for (const t of [0, 0.5, 1]) {
          const s = spot(b, b.at + t * TRAVEL(b.tall), align, bow);
          assert.ok(s.from >= -BLEED - 0.5 && s.to <= WIDTH + BLEED + 0.5, `${what}: from ${s.from} to ${s.to}`);
        }
        for (const a of page.started.slice(Math.max(0, i - 28), i)) {
          const closest = a.l.crit || b.l.crit ? 0.7 : 0.6;
          const apart = ((b.at - a.at) * 95) / 1000;
          if (apart >= ((a.tall + b.tall) / 2) * closest - 0.5) continue;
          beside += 1;
          // Side by side, but for a few px, from the start until the first begins to fade.
          for (let now = b.at; now < a.at + 0.78 * TRAVEL(a.tall); now += 100) {
            const [p, q] = [spot(a, now, align, bow), spot(b, now, align, bow)];
            assert.ok(p.to <= q.from + 8 || q.to <= p.from + 8, `${what}: ${Math.min(p.to - q.from, q.to - p.from).toFixed(1)} px over each other`);
          }
        }
      });
      assert.ok(beside > 0, `${what}: some went beside others`);
    }
  }
});

test("a slow trickle starts as it always has: at once, or a row behind the one before", () => {
  // At most three within any second, some of them together.
  const moments = [0, 1200, 1250, 2600, 2700, 2800, 4100, 4100, 5300, 5650, 6000, 7400, 7400, 7400, 9000];
  const kinds = [{}, { crit: true }, { tick: true }, { miss: "evaded" }];
  const tallOf = (e) => 27 * (e.crit ? 1.4 : e.tick || e.miss ? 0.8 : 1);
  const page = open();
  const from = page.now();
  const expected = [];
  let before = null;
  moments.forEach((m, i) => {
    const e = hit(i, kinds[i % 4]);
    // The time the one before takes, at 95 px a second, over half of both heights.
    const t = Math.max(from + m, before ? before.at + (((before.tall + tallOf(e)) / 2) / 95) * 1000 : 0);
    before = { at: t, tall: tallOf(e) };
    expected.push(t);
    page.to(from + m);
    page.take(e);
  });
  page.on(3000);
  assert.equal(page.started.length, moments.length);
  page.started.forEach((s, i) => {
    assert.ok(Math.abs(s.at - expected[i]) < 0.01, `number ${i}: ${s.at - from}, not ${expected[i] - from}`);
    assert.equal(s.lane, 0);
  });
  nothingLeft(page);
}, BOTH);

test("a number's way: the arc out and back at a steady speed, the pop, the fade", () => {
  const page = open();
  page.take(hit(1, { crit: true }));
  assert.equal(page.started[0].waited, 0);
  const [a] = page.animations;
  // Far enough for its height at 95 px a second, and a moment more unseen.
  const far = HEIGHT - 27 * 1.4;
  const ms = (far / 95) * 1000;
  assert.ok(Math.abs(a.options.duration - ms - 150) < 0.01);
  const share = ms / (ms + 150);
  const moves = a.frames.filter((f) => f.transform).map((f) => {
    const [, x, y, scale] = f.transform.match(/^translate\(calc\(-50% \+ (-?[\d.]+)px\), (-?[\d.]+)px\) scale\(([\d.]+)\)$/).map(Number);
    return { t: f.offset / share, x, y, scale };
  });
  assert.deepEqual([moves[0].x, moves[0].y, moves[0].scale], [100, Number(far.toFixed(2)), 1.75]);
  assert.ok(Math.abs(moves[1].t * ms - 110) < 0.01 && moves[1].scale === 1, "its size within 110 ms");
  for (const m of moves.slice(0, -1)) {
    assert.ok(Math.abs(m.y - far * (1 - m.t)) < 0.02, "steady");
    assert.ok(Math.abs(m.x - 100 - 90 * 4 * m.t * (1 - m.t)) < 0.02, "on the arc");
  }
  assert.ok(Math.max(...moves.map((m) => m.x)) === 190);
  const fade = a.frames.filter((f) => f.opacity !== undefined).map((f) => [Number((f.offset / share).toFixed(4)), f.opacity]);
  assert.deepEqual(fade.slice(0, 3), [[0, 1], [0.78, 1], [1, 0]]);
  for (let i = 1; i < a.frames.length; i++) assert.ok(a.frames[i].offset >= a.frames[i - 1].offset, "in order");
  // Only what the compositor moves; and one animation, on one element.
  assert.ok(a.frames.every((f) => Object.keys(f).every((k) => ["offset", "transform", "opacity"].includes(k))));
  assert.equal(page.animations.length, 1);
  assert.equal(page.box.kids.length, 1);
  // From the left edge, a length the browser takes (a bare 0 can't be added to).
  const left = open({ align: "left" });
  left.take(hit(1));
  assert.ok(left.animations[0].frames[0].transform.startsWith("translate(calc(0% + 0.00px), "));
}, BOTH);

test("counted together: with one waiting whatever its age, with one on its way within 450 ms", () => {
  const page = open();
  page.take(hit(1));
  page.on(440);
  page.take(hit(1));
  assert.equal(page.started.length, 1);
  assert.deepEqual([page.started[0].l.hits, page.started[0].l.amount], [2, 80_000]);
  // Not by when it was last counted into: by when it started.
  page.on(20);
  page.take(hit(1));
  assert.equal(page.started.length + page.waiting(), 2);
  // A critical hit, a tick and a miss are numbers of their own.
  const kinds = open();
  for (const over of [{}, { crit: true }, { tick: true }, { miss: "evaded" }, { who: "Testcleric" }]) kinds.take(hit(1, over));
  assert.equal(kinds.started.length + kinds.waiting(), 5);
  // Waiting for more than 450 ms (three critical hits at once, in a slow fight).
  const slow = open();
  for (const skill of [1, 2, 3]) slow.take(hit(skill, { crit: true }));
  slow.on(700);
  assert.equal(slow.waiting(), 1);
  slow.take(hit(3, { crit: true }));
  assert.equal(slow.waiting(), 1);
  slow.on(200);
  const third = slow.started.find((s) => s.key.startsWith("3|"));
  assert.ok(third.waited > 450 && third.l.hits === 2);
  // And 450 ms from its start, not from its hit.
  slow.on(200);
  slow.take(hit(3, { crit: true }));
  assert.equal(third.l.hits, 3);
  // Told not to: every hit is its own.
  const apart = open({ merge: false });
  apart.take(hit(1));
  apart.take(hit(1));
  assert.equal(apart.started.length + apart.waiting(), 2);
}, BOTH);

test("without room: counted into its kind's newest that's up, or unseen; critical hits last", () => {
  // Far more at once than can wait: the oldest that aren't critical hits go.
  const page = open();
  for (let i = 0; i < 40; i++) page.take(hit(i, { crit: i % 4 === 0 }));
  const left = [...page.started.map((s) => s.l), ...page.columns.main.waiting];
  assert.equal(page.waiting(), 24);
  assert.equal(left.filter((l) => l.crit).length, 10, "every critical hit's still there");
  assert.deepEqual(left.filter((l) => !l.crit).map((l) => Number(l.key.split("|")[0])), Array.from({ length: 40 }, (_, i) => i).filter((i) => i % 4).slice(-15), "and the newest of the rest");
  // Then critical hits first once it's getting late, and none after its time.
  page.on(1000);
  const crits = page.started.filter((s) => s.l.crit).length;
  const rest = page.started.filter((s) => !s.l.crit).length;
  assert.ok(crits / 10 > rest / 30, `${crits} of 10 critical hits, ${rest} of 30 others`);
  assert.ok(page.started.every((s) => s.waited <= (s.l.crit ? 550 : 400)));
  assert.equal(page.waiting(), 0);
  nothingLeft(page);

  // One whose kind is up already is counted there: nothing's lost.
  const kind = open({ name: true });
  kind.take(hit(999));
  kind.on(500);
  for (let i = 0; i < 24; i++) kind.take(hit(i));
  kind.take(hit(999));
  const up = kind.started[0].l;
  assert.equal(up.hits, 1);
  // (The oldest of the 25 went unseen; make the new 999 the oldest, and it's counted.)
  kind.columns.main.waiting.unshift(kind.columns.main.waiting.pop());
  kind.take(hit(1000));
  assert.deepEqual([up.hits, up.amount], [2, 80_000]);
}, BOTH);

test("a flood, a page that's kept busy, and a hidden one: never more than can wait", () => {
  const flood = open();
  let seq = 1;
  const events = (n, first) => Array.from({ length: n }, (_, i) => ({ ...hit(first + i), seq: seq++, area: "dealt" }));
  flood.send(events(5000, 0));
  assert.ok(flood.waiting() <= 24 && flood.live() <= 28);
  flood.on(300);
  assert.ok(flood.waiting() <= 24 && flood.live() <= 40);
  nothingLeft(flood);

  // Every timer 300 ms late.
  const busy = open({}, { late: 300 });
  const { most } = fight(busy, 30, 30);
  assert.ok(most <= 24, `${most} waiting`);
  assert.ok(at(busy.started.map((s) => s.waited), 1) <= 1300);
  assert.ok(busy.started.length > 60, "numbers still come");
  nothingLeft(busy);

  // Hidden: nothing's taken, nor played back when it's shown.
  const hidden = open();
  hidden.document.hidden = true;
  hidden.send(events(50, 0));
  assert.equal(hidden.waiting() + hidden.live() + hidden.timers(), 0);
}, BOTH);

test("the list: a row each, from the edge, and a taken row makes way", () => {
  const page = open({ motion: "static" });
  const rowOf = (a) => Number(a.frames[0].transform.match(/, (-?[\d.]+)px\)/)[1]);
  for (let i = 0; i < 3; i++) { page.take(hit(i)); page.on(400); }
  assert.deepEqual(page.animations.map(rowOf), [233, 206, 179]);
  // Where it stands from beginning to end.
  for (const a of page.animations) assert.equal(new Set(a.frames.filter((f) => f.transform).map((f) => f.transform.split(" scale")[0])).size, 1);
  assert.ok(page.started.every((s) => s.waited === 0 && s.lane === 0));
  fight(page, 15, 10);
  assert.ok(page.live() <= 9, "no more than there are rows");
  assert.ok(at(page.started.map((s) => s.waited), 1) <= 50);
  nothingLeft(page);

  // More at once than there are rows: each stands long enough to be read, and none is lost.
  for (const [count, settings, height] of [[8, {}, 160], [12, {}, 260], [8, { size: 150 }, 260], [5, { size: 200 }, 160]]) {
    const burst = open({ motion: "static", ...settings }, { height });
    for (let i = 0; i < count; i++) burst.take(hit(i));
    nothingLeft(burst);
    assert.equal(burst.started.length, count, `${count} at once in ${height} px`);
    for (const s of burst.started) assert.ok(s.l.line.goneAt - s.at >= 200 - 4, `${count} at once in ${height} px: one stood ${s.l.line.goneAt - s.at} ms`);
  }
}, BOTH);

// ---- a busy fight in one column

// The ways a column can be set up; a list has none (its rows are its own).
const WAYS = [{}, { motion: "straight" }, { crits: "right", crit_gap: 30 }, { crits: "left", crit_gap: 0 }, { align: "left" }, { align: "right", side: "left" }, { steady: false }, { name: true }, { direction: "down" }];

test("one column: a busy fight's numbers are up as soon as in a cluster, all on its line", () => {
  for (const settings of WAYS) {
    for (const skills of [0, 14]) {
      for (const rate of [8, 15, 30]) {
        const page = open(settings);
        const { n } = fight(page, rate, 60, skills);
        page.on(2000);
        const what = `${JSON.stringify(settings)}, ${rate}/s, ${skills || "all"} skills`;
        // (The limits are the cluster's own, above.)
        const waits = page.started.map((s) => s.waited);
        const rest = page.started.filter((s) => !s.l.crit).map((s) => s.waited);
        assert.ok(at(rest, 0.95) <= 400, `${what}: p95 ${at(rest, 0.95)} ms`);
        assert.ok(at(waits, 0.95) <= 550, `${what}: p95 with critical hits ${at(waits, 0.95)} ms`);
        assert.ok(at(waits, 1) <= 1000, `${what}: at most ${at(waits, 1)} ms`);
        if (rate <= 15) assert.ok(at(waits, 0.5) <= 400, `${what}: median ${at(waits, 0.5)} ms`);
        assert.ok(page.started.every((s) => s.lane === 0), `${what}: one beside its line`);
        // All but none unseen at 8 a second; at 15, few with skills to count them into.
        const least = { 8: 0.98, 15: skills ? 0.78 : 0.55 }[rate];
        if (least) assert.ok(seen(page) >= n * least, `${what}: ${seen(page)} of ${n} seen`);
        nothingLeft(page);
      }
    }
  }
}, ["column"]);

// On, a ms at a time, until it's so.
function until(page, so) {
  for (let i = 0; i < 20_000; i++) {
    if (so()) return;
    page.on(1);
  }
  assert.fail("it never was");
}
// Where a number is by its own animation: its place across, its middle, and how far on its
// start edge is.
function whereIs(page, l, height) {
  const a = page.animations.findLast((x) => x.on === l.line && x.options.duration !== 140);
  const moves = a.frames.filter((f) => f.transform).map((f) => {
    const [, x, y] = f.transform.match(/^translate\(calc\(-?\d+% \+ (-?[\d.]+)px\), (-?[\d.]+)px\)/).map(Number);
    return { offset: f.offset, x, y };
  });
  const t = Math.min(1, a.time() / a.options.duration);
  const i = Math.max(1, moves.findIndex((m) => m.offset >= t));
  const [p, q] = [moves[i - 1], moves[i]];
  const share = q.offset > p.offset ? (t - p.offset) / (q.offset - p.offset) : 1;
  const y = p.y + (q.y - p.y) * share;
  const { tall, column } = page.started.findLast((s) => s.l === l);
  const up = page.setup().direction === "up";
  // (Faded before its end, and through with that: it stands there, unseen, until it's swept.)
  const unseen = l.hurried && a.time() >= a.options.duration - 150;
  return { x: p.x + (q.x - p.x) * share, way: moves.map((m) => m.x), middle: y + tall / 2, on: up ? height - tall - y : y, tall, column, crit: l.crit && !l.miss, rate: a.playbackRate, unseen };
}

test("one column: none ever nearer another than the closest they may get, by their own animations", () => {
  const ROW = 27;
  for (const [settings, height] of [...WAYS.map((w) => [w, 260]), [{ speed: 50 }, 260], [{ speed: 200 }, 260], [{ size: 200 }, 260], [{ size: 300, speed: 50 }, 400], [{}, 160], [{}, 900], [{ speed: 50 }, 700]]) {
    for (const rate of [3, 8, 15]) {
      const page = open(settings, { height });
      const what = `${JSON.stringify(settings)}, ${height} px, ${rate}/s`;
      const row = (ROW * (settings.size || 100)) / 100;
      const roll = dice(11);
      const from = page.now();
      let pairs = 0;
      const look = () => {
        for (const c of ["main", "crit"]) {
          const there = page.columns[c].live.map((l) => whereIs(page, l, height));
          // Every one of them as fast as the column.
          assert.ok(there.every((w) => w.rate === page.columns[c].rate), `${what}: not all at one speed`);
          there.forEach((b, i) => {
            for (const a of there.slice(0, i)) {
              // (One that has come to the end of its way stands there, unseen, until it's swept.)
              if (a.unseen || a.on >= height - a.tall - 0.01) continue;
              pairs += 1;
              // (Half a px: a start may be 4 ms early.)
              const apart = Math.abs(a.middle - b.middle);
              assert.ok(apart >= 0.6 * row - 1, `${what}: middles ${apart.toFixed(1)} px apart`);
              const closest = settings.crits === undefined && (a.crit || b.crit) ? 0.73 : 0.6;
              assert.ok(a.on - b.on >= ((a.tall + b.tall) / 2) * closest - 1, `${what}: ${(a.on - b.on).toFixed(1)} px on`);
            }
          });
        }
      };
      for (let i = 0; i < rate * 20; i++) {
        page.to(from + ((i + roll()) * 1000) / rate);
        look();
        page.take(hit(Math.floor(roll() * 14), { crit: roll() < 0.3, tick: roll() < 0.12, miss: roll() < 0.05 ? "evaded" : null }));
      }
      // As it calms down, too.
      for (let i = 0; i < 60; i++) { page.on(35); look(); }
      assert.ok(pairs > 50, what);
      nothingLeft(page);
    }
  }
}, ["column"]);

test("one column: faster only while there's more than there's room for, and then its own speed", () => {
  // Three a second, one after another: never.
  const calm = open();
  for (let i = 0; i < 60; i++) { calm.take(hit(i, { crit: i % 3 === 0 })); calm.on(334); }
  assert.ok(calm.started.every((s) => s.rate === 1 && s.waited < 70));
  assert.ok(calm.animations.every((a) => a.told.length === 0));
  nothingLeft(calm);
  for (const [settings, height] of [[{}, 260], [{}, 160], [{ size: 200, speed: 150 }, 260], [{ steady: false }, 260]]) {
    const page = open(settings, { height });
    const what = `${JSON.stringify(settings)}, ${height} px`;
    fight(page, 15, 20, 14);
    const most = Math.max(...page.started.map((s) => s.rate));
    assert.ok(most > 1.3 && most <= 2.5, `${what}: ${most} times`);
    if (height === 260 && !settings.size) assert.equal(most, 2.5);
    // As fast as it takes at once, back a step at a time, a tick apart at least, and no more
    // often told than that.
    const ways = page.animations.filter((a) => a.options.duration !== 140);
    for (const { told, born } of ways) {
      told.forEach(([when, r], i) => {
        // (As it starts it's told the column's own, whatever that is.)
        if (when === born) return;
        const [before, was] = told[i - 1] ?? [-1000, 1];
        assert.ok(before === born || when - before >= 24.9, `${what}: from ${was} to ${r} in ${when - before} ms`);
        assert.ok(r > was || was / r <= 1.34, `${what}: from ${was} to ${r}`);
      });
    }
    assert.ok(ways.reduce((n, a) => n + a.told.length, 0) <= 3 * page.started.length, what);
    // No number's over its way sooner than it can be read (a critical hit's is a bit shorter).
    for (const { l, at: from } of page.started) if (l.line.goneAt) assert.ok(l.hurried || l.line.goneAt - from >= (l.crit ? 500 : 545), `${what}: gone after ${l.line.goneAt - from} ms`);
    // Calm again: straight back to its own speed (with large text, a step at a time), and
    // nothing left to do then.
    const down = [];
    for (let i = 0; i < 200; i++) {
      page.on(50);
      if (i % 10 === 0) page.take(hit(5000 + i));
      if (down.at(-1)?.[0] !== page.columns.main.rate) down.push([page.columns.main.rate, i * 50]);
    }
    assert.ok(down.length >= 2 && down.every(([r], i) => !i || r < down[i - 1][0]) && down.at(-1)[0] === 1, `${what}: ${down.join(" ")}`);
    if (!settings.size) assert.ok(down.at(-1)[1] <= 1500, `${what}: its own speed after ${down.at(-1)[1]} ms`);
    assert.equal(page.started.at(-1).waited, 0);
    nothingLeft(page);
  }
  // Nothing on its way: its own speed at once.
  const burst = open();
  for (let i = 0; i < 20; i++) burst.take(hit(i));
  burst.on(300);
  assert.ok(burst.columns.main.rate > 1);
  nothingLeft(burst);
  assert.equal(burst.columns.main.rate, 1);
}, ["column"]);

test("one column: in a low area too it keeps up, down to the lowest there is at first", () => {
  // The healing you get is 160 px high at first; so may any area be made.
  for (const [rate, least] of [[8, 0.98], [15, 0.78]]) {
    const page = open({}, { height: 160 });
    const { n } = fight(page, rate, 60, 14);
    nothingLeft(page);
    assert.equal(Math.max(...page.started.map((s) => s.rate)), 2.5);
    assert.ok(seen(page) >= n * least, `${rate}/s: ${seen(page)} of ${n} seen`);
  }
  // Lower still, only as much faster as leaves a number time to be read.
  const low = open({}, { height: 90 });
  fight(low, 15, 20, 14);
  const most = Math.max(...low.started.map((s) => s.rate));
  assert.ok(most > 1.1 && most < 1.3, `${most} times`);
}, ["column"]);

test("one column: as much faster as those waiting need, and soon its own speed again", () => {
  // So many at once, then a slow fight: how fast it goes, and for how long.
  const clump = (n) => {
    const page = open();
    for (let i = 0; i < n; i++) page.take(hit(i));
    let last = 0;
    let first = Infinity;
    let most = 1;
    for (let t = 10; t < 9000; t += 10) {
      if (t % 600 === 0) page.take(hit(100 + t));
      page.on(10);
      const { rate } = page.columns.main;
      if (rate > 1) { last = t; first = Math.min(first, t); }
      most = Math.max(most, rate);
    }
    assert.ok(page.started.every((s) => s.waited <= 800));
    return { most, first, last };
  };
  // Two come up a row apart as they are; so do three, until a fourth comes on top of them.
  assert.equal(clump(2).most, 1);
  const three = clump(3);
  assert.ok(three.first >= 600 && three.last < 1100, `three at once: from ${three.first} to ${three.last} ms`);
  for (const n of [4, 6]) {
    const { most, last } = clump(n);
    assert.ok(most > 1.3 && last < 1300, `${n} at once: ${most} times, for ${last} ms`);
  }
  // Where even three a second have no room a row apart (large text, a low speed), it keeps the
  // speed they need: none waits longer than a slow fight's may.
  for (const settings of [{ size: 200 }, { speed: 50 }]) {
    const page = open(settings);
    for (let i = 0; i < 60; i++) { page.take(hit(i, { crit: i % 3 === 0, tick: i % 8 === 1 })); page.on(340); }
    const longest = Math.max(...page.started.map((s) => s.waited));
    assert.ok(longest <= 800, `${JSON.stringify(settings)}: ${longest} ms`);
    // At moments of their own, half of them are up in no time (at its own speed again after
    // each: half a second).
    const uneven = open(settings);
    fight(uneven, 3, 60, 14);
    const median = at(uneven.started.map((s) => s.waited), 0.5);
    assert.ok(median <= 150, `${JSON.stringify(settings)}: median ${median} ms`);
  }
  // Two hits a second at moments of their own, some of them together: mostly at its own speed.
  const roll = dice(5);
  const page = open();
  const moments = Array.from({ length: 240 }, () => roll() * 120_000).sort((a, b) => a - b);
  const from = page.now();
  let faster = 0;
  let i = 0;
  for (let t = 0; t < 120_000; t += 25) {
    for (; moments[i] <= t; i++) { page.to(from + moments[i]); page.take(hit(i, { crit: i % 3 === 0 })); }
    page.to(from + t);
    if (page.columns.main.rate > 1) faster += 25;
  }
  assert.ok(faster < 0.25 * 120_000, `faster ${((100 * faster) / 120_000).toFixed(0)}% of the time`);
  // While many keep coming it isn't left at what will just do: half of them are up at about
  // a tenth of a second.
  const eight = open();
  fight(eight, 8, 60, 14);
  const median = at(eight.started.map((s) => s.waited), 0.5);
  assert.ok(median <= 130, `8 a second: median ${median} ms`);
  // Nor does it go slower and faster again in between.
  const busy = open();
  fight(busy, 15, 5, 14);
  const at15 = () => busy.columns.main.rate;
  let turns = 0;
  for (let k = 0, was = at15(); k < 300; k++) {
    busy.take(hit(k % 14, { crit: k % 3 === 0 }));
    busy.on(66);
    if (at15() !== was) turns += 1;
    was = at15();
  }
  assert.ok(turns <= 12, `${turns} changes of speed in 20 s`);
  // At eight a second none waits half of the time, and still it doesn't slow down for each.
  let changes = 0;
  const steady = open();
  const from8 = steady.now();
  for (let was8 = 1, k = 0; k < 480; k++) {
    steady.to(from8 + (k + roll()) * 125);
    steady.take(hit(Math.floor(roll() * 14), { crit: roll() < 0.3 }));
    if (steady.columns.main.rate !== was8) changes += 1;
    was8 = steady.columns.main.rate;
  }
  assert.ok(changes <= 100, `${changes} changes of speed in a minute at 8 a second`);
}, ["column"]);

test("one column: a number's up as soon as in a cluster, and no more of them go unseen", () => {
  // Hits at moments of their own, several together now and then, one hand of dice for all.
  const run = (busy, rate, seed) => {
    const page = open({ busy });
    const roll = dice(seed);
    const from = page.now();
    const hits = Array.from({ length: rate * 60 }, () => [roll() * 60_000, hit(Math.floor(roll() * 14), { crit: roll() < 0.3, tick: roll() < 0.12 })]).sort((a, b) => a[0] - b[0]);
    for (const [ms, h] of hits) { page.to(from + ms); page.take(h); }
    page.on(3000);
    return { waits: page.started.map((s) => s.waited), missed: hits.length - seen(page) };
  };
  for (const rate of [2, 3, 4, 5, 6, 8, 15]) {
    const [column, cluster] = ["column", "cluster"].map((busy) => {
      const runs = [3, 5, 8].map((seed) => run(busy, rate, seed));
      const waits = runs.flatMap((r) => r.waits);
      return { median: at(waits, 0.5), late: at(waits, 0.95), missed: runs.reduce((n, r) => n + r.missed, 0) / (rate * 180) };
    });
    const what = `${rate}/s: ${JSON.stringify([column, cluster])}`;
    assert.ok(column.median <= cluster.median + 30 && column.late <= cluster.late + 60, what);
    assert.ok(column.missed <= cluster.missed + (rate < 15 ? 0.01 : 0.06), what);
  }
});

test("one column: a number that has to wait pushes it on at once, by as much as it needs, and not for long", () => {
  // Four hits in a second make a rush; what it needs then, with the last so many ms after the
  // one before.
  const pushed = (apart) => {
    const page = open();
    for (let i = 0; i < 3; i++) { page.take(hit(i)); page.on(300); }
    page.on(20);
    page.take(hit(3));
    const from = page.now();
    page.on(apart);
    page.take(hit(4));
    const own = page.columns.main.rate;
    until(page, () => page.columns.main.rate > 1 || !page.waiting());
    const { rate } = page.columns.main;
    const after = page.now() - from - apart;
    until(page, () => !page.waiting());
    const up = page.now();
    until(page, () => page.columns.main.rate === 1);
    return { own, rate, after, up: up - from - apart, back: page.now() - up };
  };
  // Just behind another: nearly all it has, at the next tick, with no climbing to it.
  const near = pushed(40);
  assert.ok(near.own === 1 && near.rate >= 2 && near.after <= 25, JSON.stringify(near));
  assert.ok(near.up <= 100, JSON.stringify(near));
  // With most of the room there: a little.
  const far = pushed(100);
  assert.ok(far.rate > 1 && far.rate < near.rate, JSON.stringify(far));
  // And its own speed again soon after it's up, in one go (not at the very next tick: another
  // may well come).
  for (const { back } of [near, far]) assert.ok(back >= 130 && back <= 250, `${back} ms`);
  // Just as fast as it takes: the first of its speeds that has every one waiting where there's
  // room for it within 50 ms.
  const RATES = [1, 1.25, 1.5, 2, 2.5];
  const row = (0.6 * 27 * 1000) / 95;
  const seenAt = new Set();
  // (A tick's a fifth less tall than a row, and so as much sooner clear of the one before.)
  for (const [extra, tick] of [[0, false], [0, true], [1, false]]) {
    // (With two there's need after the first has its room, too: for the second.)
    for (let apart = 20; apart <= (extra ? 320 : 160); apart += 4) {
      const page = open();
      for (let i = 0; i < 3; i++) { page.take(hit(i)); page.on(300); }
      page.on(20);
      page.take(hit(3));
      until(page, () => !page.waiting());
      const from = page.started.at(-1).at;
      page.to(from + apart);
      for (let i = 0; i <= extra; i++) page.take(hit(4 + i, { tick }));
      until(page, () => page.columns.main.rate > 1 || page.waiting() <= extra);
      // (With the room there by the first tick, nothing to push for.)
      if (page.columns.main.rate === 1) continue;
      const need = (Math.max(0, row * (tick ? 0.9 : 1) - (page.columns.main.since - from)) + extra * row) / 50;
      const { rate } = page.columns.main;
      assert.equal(rate, RATES.find((r) => r >= need) ?? 2.5, `${apart} ms after, ${1 + extra} waiting: needs ${need.toFixed(2)}`);
      seenAt.add(rate);
    }
  }
  assert.ok([1.25, 1.5, 2, 2.5].every((r) => seenAt.has(r)), `only ${[...seenAt]}`);
}, ["column"]);

test("one column: a busy fight's slows a step at a time, a second apart; a slow one's stops at once", () => {
  // Hits evenly spread, and at moments of their own with several together now and then: every
  // change of speed, looked for each ms.
  const run = (moments, seed) => {
    const page = open();
    const { main } = page.columns;
    const roll = dice(seed);
    const from = page.now();
    const changes = [];
    let was = 1;
    let i = 0;
    for (let t = 0; t < 60_000; t++) {
      for (; moments[i] <= t; i++) { page.to(from + moments[i]); page.take(hit(Math.floor(roll() * 14), { crit: roll() < 0.3, tick: roll() < 0.12 })); }
      page.to(from + t);
      if (main.rate === was) continue;
      changes.push({ was, rate: main.rate, at: page.now(), busy: main.crowded == null ? 0 : page.now() - main.crowded });
      was = main.rate;
    }
    return changes;
  };
  const RATES = [1, 1.25, 1.5, 2, 2.5];
  const even = (rate, roll) => Array.from({ length: rate * 60 }, (_, k) => ((k + roll()) * 1000) / rate);
  const uneven = (rate, roll) => Array.from({ length: rate * 60 }, () => roll() * 60_000).sort((a, b) => a - b);
  // Several at once, and no more: busy for under a second, and back at its own speed as soon as
  // the last of them is up and popped.
  for (const n of [5, 6, 7]) {
    const page = open();
    for (let i = 0; i < n; i++) page.take(hit(i));
    until(page, () => !page.waiting());
    const up = page.now();
    assert.ok(page.columns.main.rate > 1 && up - 1000 < 800, `${n} at once: up after ${up - 1000} ms`);
    until(page, () => page.columns.main.rate === 1);
    assert.ok(page.now() - up <= 230, `${n} at once: ${page.now() - up} ms after the last`);
  }
  const downs = { busy: 0, slow: 0 };
  for (const [how, rate, most] of [[even, 8, 90], [uneven, 4, 110], [uneven, 8, 85]]) {
    let all = 0;
    for (const seed of [5, 9, 21]) {
      const changes = run(how(rate, dice(seed)), seed);
      all += changes.length;
      changes.forEach((c, k) => {
        if (c.rate > c.was) return;
        const what = `${rate}/s, ${c.was} to ${c.rate} after ${c.busy.toFixed(0)} ms of a busy fight`;
        if (c.busy >= 1001) {
          downs.busy += 1;
          assert.equal(RATES.indexOf(c.was) - RATES.indexOf(c.rate), 1, what);
          // (And a second after the last change, whichever way that was.)
          assert.ok(c.at - changes[k - 1].at >= 999, `${what}, ${c.at - changes[k - 1].at} ms after the last change`);
        } else if (c.busy <= 999) {
          downs.slow += 1;
          assert.equal(c.rate, 1, what);
        }
      });
    }
    assert.ok(all / 3 <= most, `${rate}/s: ${(all / 3).toFixed(0)} changes of speed a minute`);
  }
  assert.ok(downs.busy > 50 && downs.slow > 50, JSON.stringify(downs));
}, ["column"]);

// The browser starts an animation with the first frame that shows it, up to this much late.
const slowFrames = (most, seed = 3) => { const roll = dice(seed); return () => (roll() < 0.3 ? most * roll() : 16 * roll()); };

test("every animation keeps its column's clock, whatever the frames and however often the speed changes", () => {
  for (const [settings, height, rate] of [[{}, 260, 8], [{}, 260, 15], [{ busy: "cluster" }, 260, 15], [{ speed: 50 }, 700, 10], [{ busy: "cluster", speed: 50 }, 500, 15], [{ motion: "static" }, 260, 10]]) {
    const page = open(settings, { height, late: 1.37, frame: slowFrames(160) });
    const what = `${JSON.stringify(settings)}, ${height} px, ${rate}/s`;
    const { main } = page.columns;
    // The column's own clock, kept here from the speed it's at.
    const roll = dice(13);
    const begun = new Map();
    let changes = 0;
    let looks = 0;
    let was = 1;
    const look = () => {
      const clock = main.clock + (page.now() - main.since) * main.rate;
      if (main.rate !== was) changes += 1;
      was = main.rate;
      for (const l of main.live) {
        const a = page.animations.findLast((x) => x.on === l.line && x.options.duration !== 140);
        assert.equal(a.options.fill, "both", "in its place before its start too");
        // (Its own clock's beginning, by when it was made: the clock then.)
        if (!begun.has(a)) begun.set(a, clock - (page.now() - a.born) * main.rate);
        assert.ok(Math.abs(a.time() - (clock - begun.get(a))) < 0.001, `${what}: its animation ${(a.time() - (clock - begun.get(a))).toFixed(2)} ms off the clock`);
        looks += 1;
      }
    };
    const every = page.now();
    for (let i = 0, next = 0; i < 12_000; i++) {
      // A busy spell and a slow one by turns.
      if (page.now() - every >= next) { page.take(hit(i, { crit: roll() < 0.3 })); next = page.now() - every + ((i % 4000 < 2500 ? 1000 : 4000) / rate) * 2 * roll(); }
      page.on(1);
      look();
    }
    assert.ok(looks > 10_000, what);
    if (page.setup().busy === "column" && settings.motion !== "static") assert.ok(changes >= 6, `${what}: ${changes} changes`);
    else assert.equal(changes, 0);
    nothingLeft(page);
  }
}, ["column"]);

test("a number the page is late to draw keeps its distance: it's where its clock says by then", () => {
  // Two numbers, the first drawn 160 ms late, the second at once.
  for (const busy of BOTH) {
    const lates = [160, 0];
    const page = open({ busy }, { frame: () => lates.shift() ?? 0 });
    page.take(hit(1));
    page.take(hit(2));
    until(page, () => page.live() === 2);
    const [a, b] = page.columns.main.live.map((l) => whereIs(page, l, HEIGHT));
    assert.ok(Math.abs(a.on - b.on - 27) < 0.5, `${busy}: ${(a.on - b.on).toFixed(1)} px on, not a row`);
    nothingLeft(page);
  }
  // A whole busy fight of such frames: never nearer than the closest, at any speed.
  for (const rate of [8, 15]) {
    const page = open({ busy: "column" }, { frame: slowFrames(160) });
    const roll = dice(17);
    const from = page.now();
    for (let i = 0; i < rate * 30; i++) {
      page.to(from + ((i + roll()) * 1000) / rate);
      const there = page.columns.main.live.map((l) => whereIs(page, l, HEIGHT));
      there.slice(1).forEach((b, k) => {
        const a = there[k];
        if (a.unseen || a.on >= HEIGHT - a.tall - 0.01) return;
        assert.ok(a.middle <= b.middle - 0.6 * 27 + 1, `${rate}/s: middles ${(b.middle - a.middle).toFixed(1)} px apart`);
      });
      page.take(hit(Math.floor(roll() * 14), { crit: roll() < 0.3 }));
    }
    nothingLeft(page);
  }
});

test("one column, faster: a number's still its size within about 110 ms of its start", () => {
  const page = open();
  fight(page, 15, 10, 14);
  let fast = 0;
  for (const s of page.started.filter((x) => x.rate >= 2)) {
    fast += 1;
    const a = page.animations.find((x) => x.on === s.l.line && x.options.duration !== 140);
    const settled = a.frames.filter((f) => f.transform)[1];
    assert.ok(settled.transform.endsWith("scale(1)"));
    // By the clock on the wall: its animation goes that much faster.
    const ms = (settled.offset * a.options.duration) / s.rate;
    assert.ok(Math.abs(ms - 110) < 1, `${ms.toFixed(0)} ms at ${s.rate} times its speed`);
  }
  assert.ok(fast > 20);
  // And if the column changes speed meanwhile: it's soon its own size all the same.
  for (const rate of [4, 5, 8]) {
    const uneven = open();
    const roll = dice(9);
    const from = uneven.now();
    const moments = Array.from({ length: rate * 60 }, () => roll() * 60_000).sort((a, b) => a - b);
    const popping = new Map();
    let changed = 0;
    let i = 0;
    for (let t = 0; t < 60_000; t += 2) {
      for (; moments[i] <= t; i++) { uneven.to(from + moments[i]); uneven.take(hit(i, { crit: roll() < 0.3 })); }
      uneven.to(from + t);
      for (const l of uneven.columns.main.live) {
        if (l.hurried || popping.get(l) === null) continue;
        if (!popping.has(l)) popping.set(l, uneven.columns.main.rate);
        const a = uneven.animations.findLast((x) => x.on === l.line && x.options.duration !== 140);
        if (a.time() < a.frames.filter((f) => f.transform)[1].offset * a.options.duration) continue;
        const ms = uneven.now() - l.started;
        assert.ok(ms <= 145, `${rate}/s: big for ${ms.toFixed(0)} ms`);
        if (popping.get(l) !== uneven.columns.main.rate) changed += 1;
        popping.set(l, null);
      }
    }
    assert.ok(changed > 0, `${rate}/s: none changed speed as it popped`);
  }
}, ["column"]);

test("a critical hit close behind another on one line pops as the rest do; clear of it, or beside it, from bigger", () => {
  for (const busy of BOTH) {
    const page = open({ busy });
    const roll = dice(19);
    const popOf = (l) => Number(page.animations.find((a) => a.on === l.line).frames[0].transform.match(/scale\(([\d.]+)\)$/)[1]);
    const count = { close: 0, clear: 0 };
    for (let i = 0; i < 400; i++) { page.on(((i % 100 < 70 ? 1000 / 12 : 1000 / 2) * 2) * roll()); page.take(hit(i, { crit: roll() < 0.4 })); }
    page.on(2000);
    page.started.forEach((s, i) => {
      const before = page.started[i - 1];
      if (!s.l.crit || !before) return;
      // How far apart they started (px), and the row they'd have in a slow fight.
      const close = busy === "column" && ((s.l.from - before.l.from) * 95) / 1000 < (s.tall + before.tall) / 2 - 0.5;
      count[close ? "close" : "clear"] += 1;
      assert.equal(popOf(s.l), close ? 1.12 : s.crowded ? 1.35 : 1.75, `${busy}: ${close ? "close" : "clear"}`);
    });
    assert.ok(count.clear > 5 && (busy === "cluster" || count.close > 20), JSON.stringify(count));
  }
});

test("a cluster's finished numbers go at the sweep's own ticks, every 100 ms", () => {
  const page = open({ busy: "cluster" });
  fight(page, 12, 30, 14);
  nothingLeft(page);
  const gone = page.started.filter((s) => s.l.line.goneAt).map((s) => s.l.line.goneAt + 7_000_013);
  assert.ok(gone.length > 100 && gone.every((t) => Math.abs(t / 100 - Math.round(t / 100)) < 1e-6), `${gone.find((t) => t % 100)}`);
});

test("one column, faster: gone when its animation is through, faded where it is, counted by the clock on the wall", () => {
  for (const [settings, height] of [[{}, 260], [{}, 900], [{ speed: 50 }, 900]]) {
    const page = open(settings, { height });
    fight(page, 15, 20, 0);
    nothingLeft(page);
    const what = `${JSON.stringify(settings)}, ${height} px`;
    let hurried = 0;
    for (const { l } of page.started) {
      const own = page.animations.filter((a) => a.on === l.line && a.options.duration !== 140);
      const last = own.at(-1);
      // Whole, and not left standing: taken away within the moment it holds, by its own time.
      assert.ok(last.stopped >= last.options.duration - 150 - 0.01, `${what}: stopped ${last.options.duration - last.stopped} ms before its end`);
      assert.ok(last.stopped <= last.options.duration + 0.01, `${what}: ended by itself ${last.stopped - last.options.duration} ms before`);
      if (own.length === 1) continue;
      hurried += 1;
      assert.equal(own.length, 2, what);
      // From where it was, and as faded.
      const [, x, y] = last.frames[0].transform.match(/\+ (-?[\d.]+)px\), (-?[\d.]+)px\)/).map(Number);
      const far = height - (l.crit ? 37.8 : l.tick ? 21.6 : 27);
      const t = own[0].stopped / (own[0].options.duration - 150);
      assert.ok(Math.abs(y - far * (1 - t)) < 0.02 && Math.abs(x - 100 - 90 * 4 * t * (1 - t)) < 0.02, `${what}: it jumped`);
      assert.ok(Math.abs(last.frames[0].opacity - Math.min(1, (1 - t) / 0.22)) < 0.001, what);
    }
    assert.equal(hurried > 0, height > 260, `${what}: ${hurried} had to`);
  }
  // Counted together within 450 ms of its start, however fast it goes.
  const page = open({}, { height: 700 });
  for (let i = 0; i < 24; i++) page.take(hit(i));
  page.on(400);
  assert.ok(page.columns.main.rate >= 2);
  for (const [after, hits] of [[440, 2], [460, 1]]) {
    page.on(2000);
    for (let i = 0; i < 12; i++) page.take(hit(100 * after + i));
    page.on(300);
    page.take(hit(77, { crit: true }));
    const l = page.columns.main.waiting.at(-1);
    until(page, () => l.started);
    assert.ok(page.columns.main.rate >= 1.5);
    page.to(l.started + after);
    page.take(hit(77, { crit: true }));
    assert.equal(l.hits, hits, `${after} ms after`);
  }
  // One there's no room for: into its kind's while that can be read, by how far that one is.
  for (const [share, hits] of [[0.65, 2], [0.75, 1]]) {
    const kind = open({}, { height: 600 });
    for (let i = 0; i < 20; i++) { kind.take(hit(i)); kind.on(60); }
    kind.take(hit(999, { crit: true }));
    const up = kind.columns.main.waiting.at(-1);
    until(kind, () => up.started);
    const own = kind.animations.find((a) => a.on === up.line);
    let i = 1000;
    until(kind, () => {
      if (i % 20 === 0) kind.take(hit(i));
      i += 1;
      return own.time() >= share * (own.options.duration - 150);
    });
    assert.ok(kind.columns.main.rate > 1);
    for (let k = 0; k < 24; k++) { kind.take(hit(i)); i += 1; }
    assert.equal(kind.waiting(), 24);
    kind.columns.main.waiting.unshift(kind.columns.main.waiting.pop());
    Object.assign(kind.columns.main.waiting[0], { key: up.key });
    kind.take(hit(i));
    assert.equal(up.hits, hits, `at ${share} of its way`);
  }
}, ["column"]);

test("one column costs what a cluster does: an element and an animation a number, and none left", () => {
  for (const [settings, height, rate] of [[{ speed: 50 }, 500, 15], [{}, 900, 15], [{}, 260, 30], [{ crits: "left" }, 260, 30]]) {
    const page = open({ merge: false, ...settings }, { height });
    const what = `${JSON.stringify(settings)}, ${height} px, ${rate}/s`;
    const roll = dice(7);
    const from = page.now();
    for (let i = 0; i < rate * 15; i++) {
      page.to(from + ((i + roll()) * 1000) / rate);
      page.take(hit(i, { crit: roll() < 0.3 }));
      const live = [...page.columns.main.live, ...page.columns.crit.live];
      for (const l of live) assert.equal(page.animations.filter((a) => a.on === l.line && !a.cancelled).length, 1, what);
      assert.equal(page.box.kids.length, live.length, what);
      assert.ok(page.columns.main.live.length <= 35 && page.columns.crit.live.length <= 35, what);
      // The sweep, and each column's own timer.
      assert.ok(page.timers() <= 3, `${what}: ${page.timers()} timers`);
    }
    assert.ok(page.animations.every((a) => a.frames.every((f) => Object.keys(f).every((k) => ["offset", "transform", "opacity"].includes(k)))));
    nothingLeft(page);
  }
  // Finished numbers go with one that starts, where they can: one frame for both.
  const page = open();
  fight(page, 15, 20, 14);
  const starts = new Set(page.started.map((s) => s.at));
  const together = page.started.filter((s) => starts.has(s.l.line.goneAt)).length / page.started.length;
  assert.ok(together > 0.25, `${(100 * together).toFixed(0)}% went with a start`);
}, ["column"]);

test("a list goes the same whatever's chosen for a busy fight", () => {
  const [a, b] = BOTH.map((busy) => {
    const page = open({ motion: "static", busy });
    fight(page, 15, 20, 14);
    return page.started.map((s) => [s.key, s.at, s.lane, s.rate, s.l.hits]);
  });
  assert.deepEqual(a, b);
  assert.ok(a.every(([, , lane, rate]) => lane === 0 && rate === 1));
});

test("one column unless you choose: the page's own settings, before the app's come", () => {
  assert.equal(open({ busy: "cluster" }).first.busy, "column");
});

test("the settings panel: each of the area's settings there, by its own name, and the choices", () => {
  const html = read("combattextsettings.html");
  const names = [...html.matchAll(/ data-(?:choice|toggle|key|colour|sound)="([^"]+)"/g)].map((m) => m[1]);
  // (Each name once. The big hits' rules are the list's.)
  assert.deepEqual([...new Set(names)].sort(), Object.keys(open().first).sort());
  assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), [], "no setting has two");
  // A line with its choice, and what each of its buttons sets.
  const lineOf = (name) => html.match(new RegExp(`<div class="bs-line gk-row"[^>]*>(?:(?!</div>)[\\s\\S])*data-choice="${name}"(?:(?!</div>)[\\s\\S])*</div>`))[0];
  const busy = lineOf("busy");
  assert.deepEqual([...busy.matchAll(/ data-v="([^"]+)"/g)].map((m) => m[1]), ["column", "cluster"]);
  // (Greyed for a list, where it changes nothing.)
  assert.match(busy, /^<div class="bs-line gk-row" data-not-motion="static spot">/);
  // The same two as the app takes.
  const rust = readFileSync(new URL("../src/combattext.rs", import.meta.url), "utf8");
  assert.match(rust, /pub const BUSY: \[&str; 2\] = \["column", "cluster"\];/);
  // One spot's own go still without it, and what a style has to itself is only there with it.
  for (const name of ["spot_hits", "pop", "leave"]) assert.match(lineOf(name), /^<div class="bs-line gk-row" data-spot-only>/, name);
  // A big hits' rule: for the kinds the app takes, and to go as the rest do or in any of its ways,
  // in its order.
  const inOrder = (name) => [...rust.match(new RegExp(`pub const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const [leaves] = html.match(/<select id="cs-big-leave"[\s\S]*?<\/select>/);
  assert.deepEqual([...leaves.matchAll(/<option value="([^"]+)">/g)].map((m) => m[1]), inOrder("BIG_LEAVES"));
  assert.deepEqual([[...html.matchAll(/ data-kind="([^"]+)"/g)].map((m) => m[1]), inOrder("BIG_KINDS")], [KINDS, KINDS]);
  const lines = html.match(/<div class="bs-line gk-row slide" data-style-only="pixel" hidden>.*/)[0];
  assert.match(lineOf("line_look"), /^<div class="bs-line gk-row" data-style-only="pixel" hidden>/);
  // The slider goes as far as the app does, and the panel keeps an amount within what it takes.
  const [, least, most] = rust.match(/pub const LINES: RangeInclusive<u16> = (\d+)\.\.=(\d+);/);
  assert.ok(lines.includes(`min="${least}" max="${most}"`) && lines.includes('data-key="lines"'));
  const [, stays] = rust.match(/pub const STAY_MOST: u32 = ([\d_]+);/);
  assert.ok(read("combattextsettings.js").includes(`const STAY_MOST = ${stays};`));
});

// ---- the sample numbers while the overlay's arranged

// A page being arranged, `ms` in.
function arranged(settings, ms, more) {
  const page = open(settings, more);
  page.arrange(true);
  page.on(ms);
  return page;
}
// A whole round of the samples, and what's in a number: its text by class, its picture.
const ROUND = 8500;
const part = (l, name) => l.line.kids.find((k) => k.className === name);
const textOf = (l) => part(l, "ct-num").textContent;
const tagsOf = (l) => (part(l, "ct-tags")?.kids || []).map((k) => k.textContent);

// The app's hits, all at one moment, each with its number; and the choices played for one of
// them alone.
let sent = 0;
const real = (page, ...hits) => page.send(hits.map((e) => ({ ...e, seq: ++sent, area: "dealt" })));
const played = (page) => page.posted.map((p) => p.message.choice);
function heard(settings, over = {}) {
  const page = open(settings);
  real(page, hit(1, over));
  return played(page);
}

test("arranging: the busy spell shows a column and a cluster apart, as play does", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const [cluster, col] = BOTH.map((busy) => arranged({ busy }, 1700, { seed }));
    // Within about a second of its start.
    const soon = (page) => page.started.filter((s) => s.at <= 1000 + 1200);
    assert.ok(soon(cluster).filter((s) => s.lane !== 0).length >= 3, "a cluster goes beside");
    assert.ok(cluster.started.every((s) => s.rate === 1));
    assert.ok(col.started.every((s) => s.lane === 0), "a column doesn't");
    assert.ok(Math.max(...soon(col).map((s) => s.rate)) >= 2, `it goes ${Math.max(...soon(col).map((s) => s.rate))} times as fast`);
    for (const page of [cluster, col]) {
      assert.ok(page.started.every((s) => s.waited <= 550));
      // Then a slow fight's, on their own line, at their own speed; and so on, again.
      page.on(ROUND - 1700 - 200);
      const slow = page.started.filter((s) => s.at > 1000 + 5500);
      assert.ok(slow.length >= 3 && slow.every((s) => s.lane === 0 && s.rate === 1 && !s.crowded), "calm");
      const before = page.started.length;
      page.on(2000);
      assert.ok(page.started.length - before >= 10, "busy again");
      if (page === cluster) assert.ok(page.started.slice(before).some((s) => s.lane !== 0));
      else assert.ok(page.started.slice(before).some((s) => s.rate >= 2));
    }
  }
});

test("arranging: every setting of the area shows in the samples", () => {
  const checks = {
    motion: () => {
      const across = (p) => p.animations.filter((a) => a.options.duration !== 140).map((a) => new Set(a.frames.filter((f) => f.transform).map((f) => f.transform.match(/\+ (-?[\d.]+)px/)[1])).size);
      const down = (p) => p.animations.filter((a) => a.options.duration !== 140).map((a) => new Set(a.frames.filter((f) => f.transform).map((f) => f.transform.match(/, (-?[\d.]+)px/)[1])).size);
      assert.ok(across(arranged({ motion: "arc" }, 1000)).every((n) => n > 5));
      const straight = arranged({ motion: "straight" }, 1000);
      assert.ok(across(straight).every((n) => n === 1) && down(straight).every((n) => n > 1));
      assert.ok(down(arranged({ motion: "static" }, 1000)).every((n) => n === 1));
      const spot = arranged({ motion: "spot" }, 1000);
      assert.ok(spot.spot().live.length >= 1 && spot.live() === 0 && !spot.started.length, "in no column");
    },
    direction: () => {
      const first = (p) => Number(p.animations[0].frames[0].transform.match(/, (-?[\d.]+)px/)[1]);
      assert.ok(first(arranged({ direction: "up" }, 100)) > 200);
      assert.equal(first(arranged({ direction: "down" }, 100)), 0);
    },
    side: () => {
      const bow = (p) => Math.max(...p.animations[0].frames.filter((f) => f.transform).map((f) => Number(f.transform.match(/\+ (-?[\d.]+)px/)[1])));
      assert.ok(bow(arranged({ side: "right" }, 100)) > 150 && bow(arranged({ side: "left" }, 100)) <= 100);
    },
    align: () => {
      for (const [align, anchor] of [["left", "0% + 0.00px"], ["center", "-50% + 100.00px"], ["right", "-100% + 200.00px"]]) {
        const page = arranged({ align }, 100);
        assert.ok(page.animations[0].frames[0].transform.includes(anchor));
        assert.equal(page.box.dataset.align, align);
      }
    },
    crits: () => {
      for (const crits of ["inline", "left", "right"]) {
        const page = arranged({ crits, crit_gap: 60 }, 1000);
        const of = (yes) => page.started.filter((s) => !!s.l.crit === yes);
        assert.ok(of(true).length && of(false).length, "both within a second");
        assert.ok(of(true).every((s) => s.column === (crits === "inline" ? "main" : "crit")) && of(false).every((s) => s.column === "main"));
      }
    },
    crit_gap: () => {
      const gap = (crit_gap) => {
        const page = arranged({ crits: "right", crit_gap }, 1000);
        const x = (crit) => Number(page.animations.find((a) => a.on === page.started.find((s) => !!s.l.crit === crit && s.lane === 0)?.l.line).frames[0].transform.match(/\+ (-?[\d.]+)px/)[1]);
        return x(true) - x(false);
      };
      assert.deepEqual([gap(0), gap(100)], [100, 200]);
    },
    steady: () => {
      // In a tall area: all at one speed, or all in the same time.
      const took = (steady) => arranged({ steady }, 100, { height: 900 }).animations[0].options.duration;
      assert.ok(took(true) > 9000 && took(false) < 3300);
    },
    speed: () => {
      const took = (speed) => arranged({ speed }, 100).animations[0].options.duration - 150;
      assert.ok(Math.abs(took(50) / took(100) - 2) < 0.001);
    },
    size: () => {
      const page = arranged({ size: 200 }, 100);
      assert.ok(Math.abs(page.started[0].tall - 2 * 27 * 1.4) < 0.001);
    },
    icon: () => {
      const page = arranged({ icon: true }, ROUND);
      assert.ok(page.started.every((s) => part(s.l, "ct-icon")?.src.startsWith("data:image/")), "a stand-in of its size, drawn as an icon is");
      assert.ok(arranged({ icon: false }, ROUND).started.every((s) => !part(s.l, "ct-icon")));
    },
    name: () => {
      const page = arranged({ name: true }, ROUND);
      assert.ok(new Set(page.started.map((s) => part(s.l, "ct-name").textContent)).size >= 4, "of several skills");
      assert.ok(arranged({ name: false }, ROUND).started.every((s) => !part(s.l, "ct-name")));
    },
    who: () => {
      // Of what you hit or are hit by, and of who heals you, only some are other players.
      for (const [area, all] of [["dealt", false], ["taken", false], ["healed", false], ["heals", true]]) {
        const page = arranged({ who: true }, ROUND, { area });
        const named = page.started.filter((s) => part(s.l, "ct-who")).length;
        assert.ok(named > 0 && (named === page.started.length) === all, `${area}: ${named} of ${page.started.length}`);
        assert.ok(arranged({ who: false }, ROUND, { area }).started.every((s) => !part(s.l, "ct-who")));
      }
    },
    short: () => {
      for (const area of ["dealt", "taken", "healed", "heals"]) {
        assert.ok(arranged({ short: true }, 1500, { area }).started.some((s) => /K$/.test(textOf(s.l))), area);
        assert.ok(arranged({ short: false }, 1500, { area }).started.some((s) => /\d\d,\d{3}$/.test(textOf(s.l))), area);
      }
    },
    merge: () => {
      // The three hits of one skill in the slow spell: one number, or three.
      for (const seed of [1, 2, 3]) {
        const slow = (merge) => arranged({ merge }, ROUND, { seed }).started.filter((s) => s.at > 1000 + 3000);
        assert.ok(slow(true).some((s) => s.l.hits === 3 && part(s.l, "ct-x").textContent === "\u00d73"));
        assert.ok(slow(false).every((s) => s.l.hits === 1 && !part(s.l, "ct-x")));
        assert.equal(slow(false).length, slow(true).length + 2);
        // A skill that hits twice at once says so either way, as in play; no heal does.
        const twice = (area) => arranged({ merge: false }, ROUND, { seed, area }).started.filter((s) => s.l.hits > 1).map((s) => part(s.l, "ct-x").textContent);
        for (const area of ["dealt", "taken"]) assert.deepEqual(twice(area), ["\u00d72"], area);
        for (const area of ["healed", "heals"]) assert.deepEqual(twice(area), [], area);
      }
    },
    ticks: () => {
      assert.ok(arranged({ ticks: true }, 1700).started.some((s) => s.l.tick));
      assert.ok(arranged({ ticks: false }, ROUND).started.every((s) => !s.l.tick));
    },
    misses: () => {
      assert.ok(arranged({ misses: true }, 1700).started.some((s) => textOf(s.l) === "evaded"));
      assert.ok(arranged({ misses: false }, ROUND).started.every((s) => !s.l.miss));
      // No heal misses, or is a critical hit.
      for (const area of ["healed", "heals"]) assert.ok(arranged({}, ROUND, { area }).started.every((s) => !s.l.miss && !s.l.crit));
    },
    crit_pop: () => {
      const pop = (crit_pop) => {
        const page = arranged({ crit_pop }, 100);
        assert.ok(page.started[0].l.crit, "a critical hit first");
        return Number(page.animations[0].frames[0].transform.match(/scale\(([\d.]+)\)/)[1]);
      };
      assert.deepEqual([pop(true), pop(false)], [1.75, 1.12]);
    },
    minimum: () => {
      // Each step of the panel's leaves out some the one before showed.
      const shown = [0, 100, 1000, 5000, 20000, 100000].map((minimum) => {
        const page = arranged({ minimum, merge: false }, 6 * ROUND);
        assert.ok(page.started.every((s) => s.l.miss || s.l.amount >= minimum));
        return page.started.filter((s) => !s.l.miss).length;
      });
      assert.ok(shown.every((n, i) => n > 0 && (!i || n < shown[i - 1])), shown.join(", "));
    },
    style: () => {
      const page = arranged({ style: "ember" }, 100);
      assert.equal(page.box.dataset.style, "ember");
      assert.equal(part(page.started[0].l, "ct-num").dataset.n, textOf(page.started[0].l));
    },
    tags: () => {
      const said = (more, area) => new Set(arranged({ tags: true, ...more }, ROUND, { area }).started.flatMap((s) => tagsOf(s.l)));
      for (const area of ["dealt", "taken"]) assert.deepEqual([...said({}, area)].sort(), ["Back", "Crit", "Double", "Front", "Perfect"], area);
      assert.deepEqual([[...said({}, "healed")], [...said({}, "heals")]], [["Life steal"], []]);
      assert.equal(said({ tags: false }, "dealt").size, 0);
    },
    spot_hits: () => {
      for (const spot_hits of [1, 2, 3, 4, 5]) assert.equal(arranged({ motion: "spot", spot_hits }, 1500).spot().live.filter((l) => !l.leaving).length, spot_hits);
    },
    pop: () => {
      const first = (pop) => JSON.stringify(arranged({ motion: "spot", pop }, 40).animations[0].frames.slice(0, 2));
      const all = ["punch", "rise", "drop", "slam", "slide", "flip", "shake", "fade", "none"].map(first);
      assert.equal(new Set(all).size, all.length, "each its own");
    },
    dps: () => {
      const line = (more) => arranged({ motion: "spot", dps: true, ...more }, 200).box.kids.find((k) => k.className === "ct-dps");
      assert.match(line({}).textContent, /^DPS 1,2\d\d,\d{3}$/);
      assert.ok(!line({ dps: false }) && !line({ motion: "arc" }));
    },
    lines: () => {
      const streaks = (more) => arranged({ style: "pixel", ...more }, ROUND).started.filter((s) => part(s.l, "ct-num").kids.some((k) => k.className === "ct-lines")).length;
      assert.ok(streaks({ lines: 60 }) > 0 && streaks({ motion: "straight", lines: 5 }) > 0);
      assert.deepEqual([streaks({ lines: 0 }), streaks({ style: "slab" })], [0, 0]);
    },
    line_look: () => {
      const look = (line_look) => new Set(arranged({ style: "pixel", line_look }, ROUND).started.flatMap((s) => part(s.l, "ct-num").kids.filter((k) => k.className === "ct-lines").map((k) => k.dataset.look)));
      for (const name of ["fine", "blocky", "smooth"]) assert.deepEqual([...look(name)], [name]);
    },
    leave: () => {
      const ways = ["fade", "up", "down", "left", "right", "arc-left", "arc-right", "shrink"].map((leave) => JSON.stringify(arranged({ motion: "spot", leave }, 40).animations[0].frames.slice(-3)));
      assert.equal(new Set(ways).size, ways.length, "each its own");
    },
    // A big hit of each rule is among them now and then, the last rule's at once, and goes its way.
    big: () => {
      const big = [rule(90_000, "perfect", "left"), rule(500_000, ["crit", "double"], "up"), rule(700_000, "normal", "arc-right")];
      const page = arranged({ motion: "spot", big }, 0);
      const seen = new Map();
      for (let i = 0; i < 180; i++) {
        page.on(50);
        for (const l of page.spot().live.filter((o) => o.big)) seen.set(l, l.big);
      }
      assert.deepEqual([...new Set([...seen.values()].map((r) => r.from))].sort(), [500_000, 700_000, 90_000]);
      assert.equal([...seen.values()][0].from, 700_000);
      assert.ok([...arranged({ motion: "spot" }, 9000).spot().live].every((l) => !l.big), "none without a rule");
      // A rule more, less or another: they begin again. The same ones once more change nothing.
      for (const [to, anew] of [[[], true], [big.slice(1), true], [[...big.slice(1), rule(90_000, "perfect", "up")], true], [structuredClone(big), false]]) {
        const now = arranged({ motion: "spot", big }, 1300);
        const before = now.box.kids.filter((k) => k.className === "ct-line");
        now.set({ big: to });
        assert.equal(before.some((k) => now.box.kids.includes(k)), !anew, JSON.stringify(to));
      }
    },
    stay_s: () => {
      const longest = (stay_s) => Math.max(...arranged({ motion: "spot", big: [rule(1, "crit")], stay_s }, 3000).animations.map((a) => a.options.duration));
      assert.deepEqual([longest(4), longest(12)], [4150, 12_150]);
    },
    // A sound isn't for the samples: the kind's own hit has it, in play, and no other kind's.
    ...Object.fromEntries(Object.entries({ crit: { crit: true }, perfect: { perfect: true }, double: { double: true }, back: { back: true } }).map(([kind, over], _, all) => [`sound_${kind}`, () => {
      const settings = { [`sound_${kind}`]: "builtin:sound-03" };
      assert.deepEqual(heard(settings, over), ["builtin:sound-03"]);
      assert.deepEqual(heard(settings, {}), []);
      for (const [other, its] of all) if (other !== kind) assert.deepEqual(heard(settings, its), [], other);
      assert.deepEqual(arranged(settings, ROUND).posted, []);
    }])),
    busy: () => {}, // The test before this one.
    // Nothing of the numbers' own: they're the box's style, for the samples as for the rest.
    opacity: () => {}, colour: () => {}, crit_colour: () => {},
  };
  // None forgotten.
  assert.deepEqual(Object.keys(checks).sort(), Object.keys(open().setup()).sort());
  for (const [name, check] of Object.entries(checks)) {
    try {
      check();
    } catch (e) {
      e.message = `${name}: ${e.message}`;
      throw e;
    }
  }
}, BOTH);

test("arranging: a change shows at once, with nothing left of the way it was before", () => {
  const styles = [];
  for (const [change, still] of [[{ busy: "cluster" }], [{ motion: "straight" }], [{ direction: "down" }], [{ side: "left" }], [{ align: "left" }], [{ crits: "right" }], [{ size: 200 }], [{ speed: 50 }], [{ steady: false }], [{ name: true }], [{ icon: false }], [{ merge: false }], [{ minimum: 5000 }], [{ style: "slab" }], [{ style: "pixel" }], [{ tags: true }], [{ opacity: 50 }, true], [{ colour: "#112233" }, true], [{ crit_colour: "#112233" }, true]]) {
    // In the middle of the busy spell, and of the slow one.
    for (const ms of [900, 5000]) {
      const page = open({ busy: "column" });
      page.box.style.setProperty = (k, v) => styles.push([k, v]);
      page.arrange(true);
      page.on(ms);
      const before = page.live();
      assert.ok(before > 0);
      const started = page.started.length;
      page.set(change);
      const what = `${JSON.stringify(change)} at ${ms} ms`;
      if (still) {
        // Only its look: those that are up go on.
        assert.deepEqual([page.live(), page.started.length], [before, started], what);
        continue;
      }
      // The ones that were up are gone, the first of the new ones is, and within a second
      // enough of them, a critical hit among them, for any setting to show.
      assert.deepEqual([page.live(), page.waiting(), page.started.length], [1, 0, started + 1], what);
      assert.equal(page.box.kids.filter((k) => k.className === "ct-line").length, 1, what);
      page.on(1000);
      const since = page.started.slice(started);
      assert.ok(since.length >= 3 && since.some((s) => s.l.crit) && since.some((s) => !s.l.crit), `${what}: ${since.length}`);
      if (change.busy) assert.ok(since.some((s) => s.lane !== 0), what);
      page.arrange(false);
      nothingLeft(page);
    }
  }
  for (const [k, v] of [["--ct-opacity", "0.5"], ["--ct-colour", "#112233"], ["--ct-crit", "#112233"]]) assert.ok(styles.some(([a, b]) => a === k && b === v), k);
  // Told the same again (another area's change, or none): they go on.
  const page = arranged({}, 900);
  const live = page.live();
  page.set({ size: 100 });
  page.set({ area: "taken", size: 200 });
  assert.equal(page.live(), live);
  // And a change while not arranging has no sample come.
  const play = open();
  play.take(hit(1));
  play.set({ motion: "straight" });
  assert.deepEqual([play.live(), play.timers()], [0, 0]);
});

test("arranging: with the widget another size, the samples begin again in it", () => {
  for (const ms of [900, 5000]) {
    const page = arranged({}, ms);
    assert.ok(page.live() > 0);
    // Dragged by its corner, another size every frame: nothing of the old way, nothing yet
    // of the new.
    for (let h = 250; h >= 130; h -= 10) {
      page.resize(h);
      assert.deepEqual([page.live(), page.waiting(), page.timers()], [0, 0, 1], `${h} px`);
      page.on(16);
    }
    // Let go: from its new edge on, with the busy spell.
    const before = page.started.length;
    page.on(200);
    assert.equal(page.started.length > before, true, "begun");
    const { l, tall } = page.started[before];
    const [, y] = page.animations.find((a) => a.on === l.line).frames[0].transform.match(/, (-?[\d.]+)px\)/);
    assert.ok(Math.abs(Number(y) - (130 - tall)) < 0.01, `${y} px down`);
    page.on(1000);
    assert.ok(page.started.length >= before + 6);
    // Told the size it has: they go on.
    const live = page.live();
    page.resize(130);
    assert.equal(page.live(), live);
    page.arrange(false);
    nothingLeft(page);
  }
  // Not arranging, no sample comes of it, and the numbers there are go on.
  const play = open();
  play.take(hit(1));
  play.resize(130);
  assert.equal(play.live(), 1);
  nothingLeft(play);
  assert.equal(play.started.length, 1);
}, BOTH);

test("arranging: no real numbers meanwhile, and nothing of either goes on into the other", () => {
  const page = open();
  let seq = 0;
  const real = (n) => page.send(Array.from({ length: n }, (_, i) => ({ ...hit(9000 + i), seq: ++seq, area: "dealt" })));
  const areReal = (list) => list.every((s) => Number(s.key.split("|")[0]) >= 9000);
  real(8);
  assert.ok(page.live() + page.waiting() === 8);
  page.arrange(true);
  assert.equal(page.live() + page.waiting(), 1, "only the first sample");
  const from = page.started.length;
  for (let i = 0; i < 50; i++) { real(2); page.on(97); }
  assert.ok(page.started.length > from + 12 && page.started.slice(from).every((s) => !areReal([s])), "samples only");
  // (Told again as another widget loads: no second beginning.)
  const up = page.live();
  page.arrange(true);
  assert.equal(page.live(), up);
  // Done: gone at once, nothing ticking, and the next hit's number is up as ever.
  for (const ms of [0, 1300, 3000, 5000]) {
    page.on(ms);
    page.arrange(false);
    assert.deepEqual([page.live(), page.waiting(), page.timers(), page.box.kids.length], [0, 0, 0, 0]);
    assert.deepEqual([page.columns.main.rate, page.columns.crit.rate], [1, 1]);
    const at = page.started.length;
    page.on(3000);
    assert.equal(page.started.length, at);
    real(1);
    assert.deepEqual([page.started.length, page.started.at(-1).waited, areReal([page.started.at(-1)])], [at + 1, 0, true]);
    page.arrange(true);
  }
  // Hidden meanwhile: the samples stop, with no timer left; shown again, the poll's tick has
  // them begin.
  const [tick, ...others] = page.ticks;
  assert.ok(!others.length && tick.ms === 1000, "no tick of the samples' own");
  page.document.hidden = true;
  tick.fn();
  page.on(20_000);
  assert.deepEqual([page.live(), page.waiting(), page.timers()], [0, 0, 0]);
  tick.fn();
  assert.equal(page.timers(), 0);
  page.document.hidden = false;
  tick.fn();
  assert.equal(page.live(), 1);
  page.on(500);
  const n = page.started.length;
  tick.fn();
  assert.equal(page.started.length, n, "going already");
  page.arrange(false);
  tick.fn();
  assert.equal(page.live() + page.timers(), 0);
}, BOTH);

// ---- which hits are big ones

test("big hits: a rule fits a hit that's all of its kinds and comes to its amount; the most kinds count, then the highest amount, then the first", () => {
  const { bigRule } = open();
  const of = (big, over, amount = 60_000) => bigRule({ big }, hit(1, { amount, ...over }));
  const crit = { crit: true };
  const both = { crit: true, perfect: true };
  const three = { ...both, double: true };
  // At least the amount, of the kind; it may be more than that.
  const a = rule(60_000, "crit");
  for (const over of [crit, both, three, { ...crit, back: true }]) assert.equal(of([a], over), a, JSON.stringify(over));
  assert.equal(of([a], crit, 59_999), null);
  for (const over of [{}, { perfect: true }, { double: true }, { back: true }]) assert.equal(of([a], over), null, JSON.stringify(over));
  // Of two kinds: a hit that's both, whatever else it is, and none that's one of them.
  const pair = rule(1, ["crit", "perfect"]);
  for (const over of [both, three]) assert.equal(of([pair], over), pair);
  for (const over of [crit, { perfect: true }, { crit: true, double: true }, { double: true }, {}]) assert.equal(of([pair], over), null, JSON.stringify(over));
  const every = rule(1, ["crit", "perfect", "double"]);
  assert.deepEqual([of([every], three), of([every], both)], [every, null]);
  // Normal is a hit that's none of the three; whichever side it was from.
  const normal = rule(1, "normal");
  assert.deepEqual([of([normal], {}), of([normal], { back: true, tick: true }), of([normal], crit), of([normal], both)], [normal, normal, null, null]);
  // The one for the most kinds, wherever it is in the list and however much higher another's
  // amount is; but not under its own amount.
  const [one, two, all] = [rule(90_000, "crit"), rule(50_000, ["crit", "perfect"]), rule(30_000, ["crit", "perfect", "double"])];
  for (const list of [[one, two, all], [all, two, one], [two, one, all]]) {
    assert.deepEqual([of(list, three, 95_000), of(list, both, 95_000), of(list, crit, 95_000), of(list, both, 40_000), of(list, three, 20_000)], [all, two, one, null, null]);
  }
  // For as many kinds: the highest amount it comes to; as high: the earlier.
  const [low, mid, high] = [rule(10_000, "crit", "up"), rule(50_000, "perfect", "down"), rule(90_000, "crit", "left")];
  for (const list of [[low, mid, high], [high, mid, low], [mid, high, low]]) {
    assert.deepEqual([of(list, both), of(list, crit), of(list, both, 90_000), of(list, both, 20_000), of(list, both, 9_999)], [mid, low, high, low, null]);
  }
  const [up, down] = [rule(50_000, "perfect", "up"), rule(50_000, "crit", "down")];
  assert.deepEqual([of([up, down], both), of([down, up], both)], [up, down]);
  // Never a miss; and none without a list, as before there was one.
  assert.equal(of(each(1), { ...both, miss: "evaded" }), null);
  assert.deepEqual([bigRule({}, hit(1)), bigRule({ big: null }, hit(1)), of([], both)], [null, null, null]);
  for (const motion of ["spot", "arc"]) {
    const page = open({ motion, big: null });
    real(page, hit(1));
    page.on(2000);
    assert.deepEqual(played(page), []);
  }
  // Every heal is a normal one.
  for (const area of ["healed", "heals"]) {
    const heal = open({}, { area });
    assert.equal(heal.bigRule({ big: [a, pair, normal] }, hit(1, { ...both, amount: 90_000 })), normal, area);
  }
  // The settings page has none of this itself.
  assert.doesNotMatch(read("combattextsettings.js"), /function bigRule|bigRule =/);
});

test("big hits: the settings page has one of any rule played, all its kinds at once, whatever the others are, and it goes that rule's way", () => {
  const big = [rule(30_000, ["crit", "perfect", "double"], "left"), rule(150_000, ["crit", "perfect"], "up"), rule(30_000, "crit", "right"), rule(100_000_000, "double", "fade"), rule(30_000, "normal", "down"), rule(31_000, "crit", "left")];
  // (Between two samples, in the slow part of them.)
  const page = arranged({ motion: "spot", big, minimum: 1000, short: false }, 3000, { search: "?area=dealt&bleed=120&preview=1" });
  for (let i = 0; i < 24; i++) {
    const its = big[i % big.length];
    const before = new Set(page.spot().live);
    page.sampleBig(i % big.length);
    page.on(60);
    const [l] = page.spot().live.filter((o) => o.big && !before.has(o) && !o.leaving && o.key.startsWith("big"));
    assert.deepEqual(l.big, its);
    assert.ok(l.amount >= its.from && l.amount <= its.from * 1.15 + 1, `${l.amount}`);
    const kinds = KINDS.slice(1).filter((k) => l[k]);
    assert.deepEqual(kinds.length ? kinds : ["normal"], its.kinds);
    // By this rule it would go in play too.
    assert.deepEqual(page.bigRule({ big }, { ...l, miss: null }), its);
    page.on(400);
  }
  assert.deepEqual(page.posted, [], "and no sound");
  // No such rule, not arranging, or not in one spot: nothing.
  const up = page.spot().big.length;
  for (const no of [big.length, -1, undefined, "x"]) page.sampleBig(no);
  assert.equal(page.spot().big.length, up);
  const still = open({ motion: "spot", big });
  still.sampleBig(0);
  const arc = arranged({ motion: "arc", big, merge: false }, 3000);
  const waiting = arc.waiting() + arc.live();
  arc.sampleBig(0);
  assert.deepEqual([still.timers(), arc.waiting() + arc.live()], [0, waiting]);
});

// ---- the sounds of the hits

const OF_KINDS = { sound_perfect: "p", sound_double: "d", sound_crit: "c", sound_back: "b" };
// (A rule for one kind, with that kind's letter for its sound.)
const LETTERS = { normal: "N", crit: "C", perfect: "P", double: "D" };
const loud = (from, kind) => rule(from, kind, "same", LETTERS[kind]);
const ALL_KINDS = { crit: true, perfect: true, double: true, back: true };

test("sounds: none at first, whatever comes and however", () => {
  const first = open().first;
  const names = Object.keys(first).filter((k) => k.startsWith("sound_"));
  assert.deepEqual(names.sort(), Object.keys(OF_KINDS).sort());
  assert.ok(names.every((k) => first[k] === "none"));
  for (const motion of ["arc", "straight", "static", "spot"]) {
    const page = open({ motion, big: each(1) });
    for (const over of [{}, { crit: true }, { perfect: true }, { double: true }, { back: true }, ALL_KINDS]) {
      real(page, hit(1, over));
      page.on(300);
    }
    assert.deepEqual(page.posted, [], motion);
  }
});

test("sounds: one a hit, its big hits' rule's first, then perfect, double, critical, back attack", () => {
  // Asked of the overlay as the status effects' is.
  const page = open({ sound_crit: "chime" });
  real(page, hit(1, { crit: true }));
  assert.deepEqual(page.posted, [{ message: { type: "gc-sound", choice: "chime", chime: "gained" }, to: "*", at: 1000 }]);
  // With each one in turn not set, the next.
  const settings = { ...OF_KINDS, big: [loud(30_000, "crit")] };
  assert.deepEqual(heard(settings, ALL_KINDS), ["C"]);
  settings.big = [rule(30_000, "crit")];
  for (const [name, choice] of [["sound_perfect", "p"], ["sound_double", "d"], ["sound_crit", "c"], ["sound_back", "b"]]) {
    assert.deepEqual(heard(settings, ALL_KINDS), [choice], name);
    settings[name] = "none";
  }
  assert.deepEqual(heard(settings, ALL_KINDS), []);
  // The rule the hit goes by has its sound: that for the most kinds, then the highest amount's.
  const both = { crit: true, perfect: true };
  const rules = { ...OF_KINDS, big: [loud(90_000, "crit"), loud(50_000, "perfect"), rule(70_000, ["crit", "perfect"], "up", "CP")] };
  assert.deepEqual([40_000, 60_000, 80_000, 95_000].map((amount) => heard(rules, { ...both, amount })), [["p"], ["P"], ["CP"], ["CP"]]);
  assert.deepEqual(heard(rules, { crit: true, amount: 95_000 }), ["C"]);
  assert.deepEqual(heard(rules, { crit: true, amount: 60_000 }), ["c"], "not big for a critical hit");
  // (It has none: the kinds' own, and not another rule's that fits too.)
  rules.big[2].sound = "none";
  assert.deepEqual(heard(rules, { ...both, amount: 95_000 }), ["p"]);
  // With a rule's alone; and a side it was hit from is no kind of big hit.
  assert.deepEqual([heard({ big: [loud(30_000, "normal")] }, { back: true }), heard({ big: [loud(30_000, "normal")] }, { crit: true }), heard({ ...OF_KINDS }, { front: true })], [["N"], [], []]);
});

test("sounds: a big hit has its own however the numbers move, and whether or not its own is seen", () => {
  for (const motion of ["arc", "straight", "static", "spot"]) {
    const page = open({ motion, ...OF_KINDS, big: [loud(30_000, "crit")] });
    real(page, hit(1, { crit: true }));
    assert.deepEqual(played(page), ["C"], motion);
    // Counted into the one that's up; and by itself: a small one in a big number is no big hit.
    page.on(210);
    real(page, hit(1, { crit: true }));
    page.on(210);
    real(page, hit(1, { crit: true, amount: 20_000 }));
    assert.deepEqual(played(page), ["C", "C", "c"], `${motion}: counted together`);
    const lines = motion === "spot" ? page.spot().live.length : page.live() + page.waiting();
    assert.equal(lines, 1, `${motion}: one number`);
    // One among more than there's room for.
    const busy = open({ motion, merge: false, big: [loud(30_000, "perfect")] });
    real(busy, hit(0, { perfect: true, amount: 30_000 }), ...Array.from({ length: 60 }, (_, i) => hit(i + 1, { crit: true, amount: 90_000 })));
    assert.deepEqual(played(busy), ["P"], `${motion}: busy`);
  }
}, BOTH);

test("sounds: none for a hit the area leaves out, nor for a miss", () => {
  const settings = { ...OF_KINDS, big: [loud(1, "normal"), loud(1, "crit")] };
  for (const motion of ["arc", "spot"]) {
    const of = (more, over) => heard({ motion, ...settings, ...more }, over);
    assert.deepEqual(of({ minimum: 50_000 }, { crit: true, amount: 49_999 }), []);
    assert.deepEqual(of({ minimum: 50_000 }, { crit: true, amount: 50_000 }), ["C"]);
    assert.deepEqual(of({ ticks: false }, { crit: true, tick: true }), []);
    assert.deepEqual(of({ ticks: true }, { crit: true, tick: true }), ["C"]);
    for (const misses of [true, false]) assert.deepEqual(of({ misses }, { ...ALL_KINDS, miss: "evaded" }), []);
  }
  // Nor another area's, nor one it has had already.
  const page = open(settings);
  page.send([{ ...hit(1), seq: 5_000_000, area: "taken" }]);
  assert.deepEqual(page.posted, []);
  for (let i = 0; i < 2; i++) {
    page.send([{ ...hit(1), seq: 5_000_001, area: "dealt" }]);
    page.on(500);
  }
  assert.deepEqual(played(page), ["N"]);
});

test("sounds: none for the samples, nor for what came while arranging or hidden", () => {
  const settings = { ...OF_KINDS, big: KINDS.map((kind) => loud(1, kind)) };
  for (const motion of ["arc", "spot"]) {
    // Arranged, with real hits meanwhile.
    const page = open({ motion, ...settings });
    page.arrange(true);
    for (let i = 0; i < 50; i++) {
      real(page, hit(i, ALL_KINDS));
      page.on(ROUND / 50);
    }
    page.arrange(false);
    page.on(1000);
    assert.deepEqual(page.posted, [], motion);
    // Hidden.
    page.document.hidden = true;
    real(page, hit(1));
    page.document.hidden = false;
    page.on(1000);
    assert.deepEqual(page.posted, [], motion);
    // And after it, as ever.
    real(page, hit(1));
    assert.deepEqual(played(page), ["N"], motion);
    // The settings' stage.
    const stage = open({ motion, ...settings }, { search: "?preview" });
    stage.arrange(true);
    for (let i = 0; i < 20; i++) {
      real(stage, hit(i));
      stage.on(ROUND / 20);
    }
    assert.ok(stage.animations.length);
    assert.deepEqual(stage.posted, [], `${motion}: the stage`);
  }
});

test("sounds: the same one again only 200 ms after it last started; another at any time", () => {
  const page = open({ sound_crit: "c", sound_perfect: "c", sound_back: "b" });
  const from = page.now();
  // (199 ms from the last that started, not from the last hit that would have had it.)
  for (const [ms, over] of [[0, { crit: true }], [0, { crit: true }], [50, { back: true }], [100, { crit: true }], [199, { perfect: true }], [200, { crit: true }], [240, { back: true }], [250, { back: true }], [399, { crit: true }], [400, { perfect: true }]]) {
    page.to(from + ms);
    real(page, hit(1, over));
  }
  assert.deepEqual(page.posted.map((p) => [p.at - from, p.message.choice]), [[0, "c"], [50, "b"], [200, "c"], [250, "b"], [400, "c"]]);
  // However many come: five a second, with no timer of its own.
  const busy = open({ motion: "spot", sound_crit: "c" });
  for (let i = 0; i < 300; i++) {
    real(busy, hit(i % 9, { crit: true }));
    busy.on(10);
  }
  assert.equal(busy.posted.length, 15);
  busy.on(20_000);
  assert.equal(busy.timers(), 0);
});

test("sounds: another choice is heard from the next hit on, and takes no number away", () => {
  const page = open({ big: [rule(30_000, "crit")] });
  real(page, hit(1, { crit: true }));
  assert.deepEqual([page.live(), page.posted.length], [1, 0]);
  page.set({ big: [loud(30_000, "crit")] });
  assert.equal(page.live(), 1, "still up");
  real(page, hit(2, { crit: true }));
  page.set({ big: [rule(30_000, "crit")] });
  page.on(500);
  real(page, hit(3, { crit: true }));
  assert.deepEqual(played(page), ["C"]);
});

// ---- one spot

// Where a frame has a number: px across and down from its place, its size each way, how solid.
const look = (f) => [...f.transform.match(/\+ (-?[\d.]+)px\), calc\(-50% \+ (-?[\d.]+)px\)\) scale\(([\d.]+), ([\d.]+)\)/).slice(1).map(Number), f.opacity];
// …and as the browser has it at an animation's time `ms`.
function lookAt(a, ms) {
  const share = Math.min(1, ms / a.options.duration);
  const i = Math.max(1, a.frames.findIndex((f) => f.offset >= share));
  const [from, to] = [a.frames[i - 1], a.frames[i]];
  const t = (share - from.offset) / (to.offset - from.offset);
  return look(from).map((v, k) => v + (look(to)[k] - v) * t);
}
const running = (page, line) => page.animations.filter((a) => a.on === line && !a.cancelled);
const staying = (page) => page.spot().live.filter((l) => !l.leaving);
// Every hit of a fight, with a look at the page after each.
function flood(page, rate, seconds, each = () => {}, skills = 14) {
  const roll = dice(11);
  const from = page.now();
  for (let i = 0; i < rate * seconds; i++) {
    page.to(from + ((i + roll()) * 1000) / rate);
    page.take(hit(skills ? Math.floor(roll() * skills) : i, { amount: Math.round(1000 + 90_000 * roll()), crit: roll() < 0.3, tick: roll() < 0.12, back: roll() < 0.5 }));
    each();
  }
}
function spotLeft(page) {
  page.on(20_000);
  const spot = page.spot();
  assert.deepEqual([spot.live.length, spot.next, spot.pump, spot.sweeper], [0, null, null, null]);
  assert.deepEqual(page.box.kids.filter((k) => k.className !== "ct-dps"), [], "no number in the page");
  assert.equal(page.timers(), 0, "no timer left");
  assert.ok(page.animations.length && page.animations.every((a) => a.cancelled || a.options.duration === 140), "every number's animation stopped");
}
const POP_NAMES = ["punch", "rise", "drop", "slam", "slide", "flip", "shake", "fade", "none"];

test("one spot: never more numbers than are set, the newest in the middle, the rest a step along", () => {
  for (const spot_hits of [1, 2, 3, 4, 5]) for (const direction of ["up", "down"]) {
    const page = open({ motion: "spot", spot_hits, direction });
    let most = 0;
    flood(page, 15, 10, () => {
      page.on(1);
      assert.ok(staying(page).length <= spot_hits);
      most = Math.max(most, staying(page).length);
      // (With those on their way out: each is gone 0.18 s after, at the next tick.)
      assert.ok(page.spot().live.length <= spot_hits + 5, `${page.spot().live.length} in the page`);
      assert.equal(page.live() + page.waiting(), 0, "nothing in the columns");
    });
    assert.equal(most, spot_hits);
    // Standing: in turn away from the middle, smaller and fainter by turns.
    page.on(300);
    const at = staying(page).map((l) => lookAt(running(page, l.line)[0], 300));
    assert.deepEqual(at[0].map((v) => Math.round(v * 100) / 100), [WIDTH / 2, HEIGHT / 2, 1, 1, 1]);
    for (let i = 1; i < at.length; i++) {
      const step = (at[i][1] - at[i - 1][1]) * (direction === "up" ? -1 : 1);
      assert.ok(step >= 0.5 * 27 * (at[i][2] + at[i - 1][2]) * 0.9, `${spot_hits}, ${direction}: ${step} px`);
      assert.ok(at[i][2] < at[i - 1][2] && at[i][4] < at[i - 1][4]);
    }
    spotLeft(page);
  }
});

test("one spot: one animation a number however it's pushed, from where it was, of transform and opacity alone", () => {
  for (const pop of POP_NAMES) for (const spot_hits of [1, 3, 5]) {
    const page = open({ motion: "spot", spot_hits, pop, tags: true, dps: true, merge: false });
    flood(page, 30, 4, () => {
      for (const l of page.spot().live) assert.equal(running(page, l.line).length, 1, `${pop}, ${spot_hits}`);
    }, 0);
    const pushed = new Map();
    let moved = 0;
    for (const a of page.animations) {
      assert.ok(a.frames.every((f) => Object.keys(f).every((k) => ["offset", "transform", "opacity"].includes(k))));
      if (a.options.duration === 140 || a.on.className === "ct-tags") continue;
      assert.ok(a.frames.every((f, i) => f.offset >= 0 && f.offset <= 1 && (!i || f.offset > a.frames[i - 1].offset)), "its moments in order");
      assert.equal(a.frames.at(-1).opacity, 0);
      const was = pushed.get(a.on);
      if (was) {
        moved += 1;
        const [before, now] = [lookAt(was, a.born - was.startTime), look(a.frames[0])];
        now.forEach((v, i) => assert.ok(Math.abs(v - before[i]) < 0.02, `${pop}: ${now} from ${before}`));
      }
      pushed.set(a.on, a);
    }
    assert.ok(moved > 30, `${moved} pushed`);
    spotLeft(page);
  }
});

test("one spot: thirty hits a second for half a minute leave nothing behind", () => {
  for (const more of [{}, { spot_hits: 5, merge: false }, { spot_hits: 3, style: "neon", tags: true, dps: true, speed: 200 }, { spot_hits: 5, direction: "down", speed: 50 }]) {
    for (const late of [0, 30]) {
      const page = open({ motion: "spot", ...more }, { late });
      let kids = 0;
      flood(page, 30, 30, () => {
        kids = Math.max(kids, page.box.kids.length);
        assert.ok(page.timers() <= 2, `${page.timers()} timers`);
      });
      assert.ok(kids <= (more.spot_hits || 1) + 7, `${kids} in the page`);
      spotLeft(page);
    }
  }
  // Another setting in the middle of it, or arranging: all of it at once.
  for (const stop of [(p) => p.set({ motion: "arc" }), (p) => p.set({ spot_hits: 2 })]) {
    const page = open({ motion: "spot", spot_hits: 5, dps: true });
    flood(page, 30, 2);
    stop(page);
    assert.deepEqual([page.box.kids.length, page.timers(), page.spot().live.length], [0, 0, 0]);
  }
});

test("one spot: a number is up at once, then at most one a tick: a critical hit first, then the biggest", () => {
  const page = open({ motion: "spot", spot_hits: 5 });
  // Together: one of them, as soon as they've all been taken.
  page.take(hit(1, { amount: 90_000 }));
  page.take(hit(2, { amount: 5_000, crit: true }));
  page.take(hit(3, { amount: 70_000 }));
  page.take(hit(4, { miss: "evaded", amount: 0 }));
  page.on(0);
  assert.deepEqual(page.spot().live.map((l) => [l.key.split("|")[0], page.now() - l.at]), [["2", 0]]);
  // Without one: the biggest; of one skill, together.
  page.on(500);
  page.take(hit(5, { amount: 20_000 }));
  page.take(hit(6, { amount: 30_000 }));
  page.take(hit(6, { amount: 30_000 }));
  page.take(hit(7, { amount: 50_000 }));
  page.on(0);
  assert.deepEqual([page.spot().live[0].amount, page.spot().live[0].hits], [60_000, 2]);
  // One that lost to it is counted into its kind's that's still up.
  page.on(600);
  page.take(hit(6, { amount: 1_000 }));
  page.take(hit(8, { amount: 80_000 }));
  page.on(0);
  assert.deepEqual(page.spot().live.slice(0, 2).map((l) => [l.amount, l.hits]), [[80_000, 1], [61_000, 3]]);
  // No two within a tick of the clock's.
  const busy = open({ motion: "spot", spot_hits: 2, merge: false });
  const starts = [];
  flood(busy, 60, 10, () => { const l = busy.spot().live[0]; if (l && starts.at(-1) !== l.started) starts.push(l.started); }, 0);
  const ticks = starts.map((t) => Math.floor((t + 7_000_013) / 50));
  assert.equal(new Set(ticks).size, ticks.length);
  assert.ok(starts.length > 10 * 15, `${starts.length} in ten seconds`);
  assert.ok(busy.animations.filter((a) => a.options.duration !== 140).every((a) => a.startTime === a.born));
});

test("one spot: hits of one skill count up in its number, which they nudge; all stay as long as the newest", () => {
  const page = open({ motion: "spot", spot_hits: 3 });
  page.take(hit(1));
  page.on(200);
  page.take(hit(1));
  page.on(1);
  assert.deepEqual(page.spot().live.map((l) => l.hits), [2]);
  assert.equal(page.animations.filter((a) => a.options.duration === 140).length, 1);
  page.on(400);
  page.take(hit(1));
  page.on(1);
  assert.deepEqual(page.spot().live.map((l) => l.hits), [1, 2], "past 450 ms, one of its own");
  page.on(1000);
  page.take(hit(2));
  page.on(1);
  assert.equal(new Set(page.spot().live.map((l) => Math.round(l.ends))).size, 1);
  // One that has begun to fade goes; it doesn't light up again.
  page.on(1600);
  page.take(hit(3));
  page.on(1);
  assert.deepEqual(page.spot().live.map((l) => l.leaving), [false, true, true, true]);
  spotLeft(page);
});

test("one spot: a number's tags aren't shown while its pop would have them over the DPS line", () => {
  // The line's top, and how far down the tags of a number are, in rows from the middle.
  const LINE = 1.2;
  const shown = (pop, crit, more = {}, area = "dealt") => {
    const page = open({ motion: "spot", pop, tags: true, dps: true, ...more }, { area });
    page.take({ ...hit(1, { crit }), back: true });
    page.on(0);
    const [l] = page.spot().live;
    const tags = l.line.querySelector(".ct-tags");
    const waits = page.animations.filter((a) => a.on === tags);
    assert.ok(waits.length <= 1 && waits.every((a) => a.startTime === a.born && !a.options.fill && a.frames.every((f) => f.opacity === 0)));
    const wait = waits.length ? waits[0].options.duration : 0;
    const way = running(page, l.line)[0];
    let most = 0;
    for (let t = wait; t < 400; t += 2) {
      const [, y, , h] = lookAt(way, t);
      most = Math.max(most, (y - HEIGHT / 2) / 27 + ((crit ? 1.4 : 1) / 2 + 0.5) * h);
    }
    return { wait, most };
  };
  for (const pop of POP_NAMES) for (const crit of [false, true]) {
    const { wait, most } = shown(pop, crit);
    assert.ok(wait <= 100, `${pop}: ${wait} ms`);
    assert.ok(most <= LINE + 0.35, `${pop}: ${(most - LINE).toFixed(2)} of a row over the line`);
  }
  assert.deepEqual([shown("punch", true).wait, shown("slam", true).wait, shown("slide", true).wait, shown("none", true).wait], [90, 100, 0, 0]);
  // With no line there, they're there from the start.
  assert.deepEqual([shown("punch", true, { dps: false }).wait, shown("punch", true, {}, "taken").wait], [0, 0]);
});

test("one spot: the DPS line, with the figure that's sent, as long as a number is up; for damage dealt alone", () => {
  let seq = 0;
  const one = (page, area, dps) => page.send([{ ...hit(1000 + seq), seq: ++seq, area }], dps === undefined ? {} : { dps });
  const line = (page) => page.box.kids.find((k) => k.className === "ct-dps");
  const page = open({ motion: "spot", dps: true });
  one(page, "dealt", null);
  page.on(10);
  assert.ok(!line(page), "no figure, no line");
  one(page, "dealt", 1_234_567.4);
  page.on(100);
  assert.deepEqual([line(page).textContent, line(page).marks.has("on")], ["DPS 1,234,567", true]);
  one(page, "dealt", null);
  page.on(100);
  assert.equal(line(page).textContent, "DPS 1,234,567", "none sent: as it was");
  assert.equal(page.animations.filter((a) => a.on === line(page)).length, 0, "it doesn't move");
  // It goes with the last number's fade, and comes with the next.
  page.on(1400);
  assert.equal(line(page).marks.has("on"), false);
  assert.equal(page.spot().live.length, 1, "still fading");
  one(page, "dealt", 1_300_000);
  page.on(1);
  assert.deepEqual([line(page).textContent, line(page).marks.has("on")], ["DPS 1,300,000", true]);
  spotLeft(page);
  // Not asked for, not in this area, or not in one spot: none.
  for (const [settings, area] of [[{ motion: "spot" }, "dealt"], [{ motion: "spot", dps: true }, "taken"], [{ dps: true }, "dealt"]]) {
    const none = open(settings, { area });
    seq = 0;
    one(none, area, 5_000);
    one(none, area, 6_000);
    none.on(10);
    assert.ok(none.box.kids.length && !line(none), JSON.stringify(settings));
  }
  // While arranging it's a made-up one, and the real one isn't there after.
  const held = open({ motion: "spot", dps: true });
  held.arrange(true);
  held.on(100);
  seq = 0;
  one(held, "dealt", 42);
  held.on(300);
  assert.match(line(held).textContent, /^DPS 1,2/);
  held.arrange(false);
  assert.ok(!line(held) && held.spot().figure == null);
});

// ---- styles and tags

const drawn = (l) => l.line.kids.map((k) => [k.tag, k.className, k.textContent, ...Object.entries(k.dataset).flat(), ...k.kids.map((x) => [x.tag, x.className, x.textContent])]);

test("as it is at first, a number is what it always was, whatever its hit was", () => {
  const all = { back: true, front: true, perfect: true, double: true, drain: true };
  const page = open({ name: true, who: true });
  for (const [e, is] of [
    [hit(1, { ...all, icon_key: "sample" }), [["img", "ct-icon", ""], ["span", "ct-num", "40.0K"], ["span", "ct-name", "Test Jab"]]],
    [hit(2, { ...all, crit: true, hits: 3, who: "Myrrine" }), [["span", "ct-num", "40.0K"], ["span", "ct-x", "\u00d73"], ["span", "ct-name", "Test Jab"], ["span", "ct-who", "Myrrine"]]],
    [hit(3, { ...all, miss: "evaded", amount: 0 }), [["span", "ct-num", "evaded"], ["span", "ct-name", "Test Jab"]]],
    [hit(4, { ...all, reflected: true }), [["span", "ct-num", "40.0K"], ["span", "ct-x", "reflected"], ["span", "ct-name", "Test Jab"]]],
  ]) {
    page.take(e);
    const l = [...page.columns.main.waiting, ...page.columns.main.live].find((x) => x.key.startsWith(`${e.skill}|`));
    assert.deepEqual(drawn(l), is);
    assert.deepEqual([l.line.tag, l.line.className, Object.keys(l.line.dataset)], ["div", "ct-line", []]);
  }
  assert.ok(!("spot" in page.box.dataset));
  assert.equal(page.box.kids.every((k) => k.className === "ct-line"), true);
  // And as wide as it was reckoned: (icon + five digits) of the text's size.
  const wide = open();
  wide.take(hit(1, { amount: 12_345 }));
  assert.equal(wide.columns.main.live[0].wide, (1.45 + 5 * 0.6) * 20);
}, BOTH);

test("tags: what the hit was, in one order; a merged number's only what every hit in it was", () => {
  const page = open({ tags: true });
  const last = () => [...page.columns.main.live, ...page.columns.main.waiting].at(-1);
  page.take(hit(1, { crit: true, back: true, double: true, perfect: true }));
  assert.deepEqual(tagsOf(last()), ["Crit", "Double", "Perfect", "Back"]);
  page.take(hit(1, { crit: true, back: true, perfect: true }));
  assert.deepEqual([last().hits, tagsOf(last())], [2, ["Crit", "Perfect", "Back"]]);
  page.take(hit(1, { crit: true, front: true }));
  assert.deepEqual([last().hits, tagsOf(last())], [3, ["Crit"]]);
  page.take(hit(1, { crit: true, back: true }));
  assert.deepEqual(tagsOf(last()), ["Crit"], "one that's gone doesn't come back");
  // None on a hit that was nothing of it, or on a miss; no word for a side.
  page.take(hit(2));
  assert.ok(!part(last(), "ct-tags"));
  page.take(hit(3, { miss: "resisted", amount: 0, back: true }));
  assert.ok(!part(last(), "ct-tags"));
  assert.ok(!/"Side"/.test(SOURCE));
  // Life drained by a hit is told from a heal.
  const healed = open({ tags: true }, { area: "healed" });
  healed.take(hit(1, { drain: true }));
  assert.deepEqual(tagsOf(healed.columns.main.live[0]), ["Life steal"]);
  // They're counted in its width, so what goes beside it keeps clear of them; so is a wider face.
  const wide = (settings, more) => { const p = open(settings); p.take(hit(1, more)); return p.columns.main.live[0].wide; };
  assert.ok(wide({ tags: true }, { back: true }) > wide({ tags: true }, {}) + 25);
  assert.ok(wide({ style: "serif" }, {}) > wide({}, {}) + 8);
}, BOTH);

test("a number has the room it takes in its style's face, icon and tags and all", () => {
  // Measured in the browser (px, at size 100, with its icon): 137,905; 137.9K; 888.8K, a
  // critical hit; 44.4K ×12; and 137.9K with the tag Back.
  const TAKES = {
    outline: [100.2, 91.3, 123.3, 109.8, 122],
    ember: [97.4, 89, 120.1, 106.9, 119],
    heavy: [105, 94.8, 131.1, 118.3, 125],
    slab: [101.6, 90.5, 122.2, 109.7, 121],
    serif: [113.7, 104, 140.4, 125.8, 134],
    console: [111, 99.3, 134.1, 118.9, 130],
    neon: [97.4, 89, 120.1, 106.9, 119],
    // (Drawn, on whole cells: it's known to the px.)
    pixel: [220, 188, 192, 252, 220],
  };
  const beside = Number(SOURCE.match(/const BESIDE = ([\d.]+);/)[1]);
  assert.deepEqual(Object.keys(TAKES), [...SOURCE.match(/const FIGURES = \{([^}]*)\}/)[1].matchAll(/(\w+):/g)].map((m) => m[1]), "every style's measured");
  for (const [style, takes] of Object.entries(TAKES)) {
    const hits = [[{ amount: 137_905 }, { short: false }], [{ amount: 137_900 }], [{ amount: 888_800, crit: true }], [{ amount: 44_400, hits: 12 }], [{ amount: 137_900, back: true }, { tags: true }]];
    hits.forEach(([e, settings], i) => {
      const page = open({ busy: "cluster", style, ...settings });
      page.take(hit(1, e));
      const room = page.columns.main.live[0].wide * beside;
      assert.ok(room >= takes[i] && room < takes[i] * 1.1, `${style}, ${JSON.stringify(e)}: ${room.toFixed(1)} px for ${takes[i]}`);
    });
  }
});

test("one spot: what stands still about the number keeps clear of it, or in line with it", () => {
  // The area's name is at the edge the older numbers don't go towards.
  const page = open({ motion: "spot" });
  assert.equal(page.box.dataset.spot, "up");
  assert.equal(open({ motion: "spot", direction: "down" }).box.dataset.spot, "down");
  const css = read("combattext.css");
  assert.match(css, /\.ct\[data-spot\] \.ct-hint \{ place-items: end center; \}\s+\.ct\[data-spot="down"\] \.ct-hint \{ place-items: start center; \}/);
  // The DPS line sits by its own middle or edge, as the number does: held between the box's
  // edges, one wider than the box went out to the right alone.
  const styles = read("combatstyles.css");
  assert.match(styles, /\n\.ct-dps \{ position: absolute; left: 50%; transform: translateX\(-50%\);/);
  assert.match(styles, /\.ct\[data-align="left"\] \.ct-dps \{ left: 0; transform: none; \}/);
  assert.match(styles, /\.ct\[data-align="right"\] \.ct-dps \{ right: 0; left: auto; transform: none; \}/);
});

test("the styles' sheet: a rule for each, nothing in it moves, nothing's fetched", () => {
  const css = read("combatstyles.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const html = read("combattextsettings.html");
  const styles = [...html.match(/data-choice="style"[\s\S]*?<\/section>/)[0].matchAll(/ role="radio" data-v="([^"]+)" class="gk-tile"/g)].map((m) => m[1]);
  assert.equal(styles[0], open().first.style);
  const figures = SOURCE.match(/const FIGURES = \{([^}]*)\}/)[1];
  for (const s of styles.slice(1)) {
    assert.ok(css.includes(`.ct[data-style="${s}"]`), s);
    assert.match(figures, new RegExp(`\\b${s}: 0\\.\\d`), `${s}: how wide its digits are`);
    // Its colours are for damage dealt; what you take and heal keep theirs.
    assert.match(css, new RegExp(`\\[data-style="${s}"\\]\\[data-area="dealt"\\] \\{ --ct-colour: #[0-9a-f]{6}; --ct-crit: #[0-9a-f]{6}; \\}`));
  }
  assert.doesNotMatch(css, /@keyframes|animation|@import|url\(|filter:|will-change/);
  assert.deepEqual([...css.matchAll(/transition: ([^;]+);/g)].map((m) => m[1]), ["opacity 0.3s", "none"]);
  assert.ok(!/plain"\] \./.test(css.replace(/:not\(\[data-style="plain"\]\) /g, "")), "plain has nothing here");
  for (const page of ["combattext.html", "combattextsettings.html"]) assert.match(read(page), /combattext\.css">\s*<link rel="stylesheet" href="combatstyles\.css">/, page);
});

test("in the settings' stage: the samples and nothing else, and nothing asked for", () => {
  const asked = [];
  const page = open({}, { search: "?area=dealt&bleed=120&preview=1", answer: (cmd) => { asked.push(cmd); return {}; } });
  page.send([{ ...hit(1), seq: 1, area: "dealt" }], { dps: 5 });
  assert.equal(page.live(), 0, "no real number");
  page.arrange(true);
  page.on(1000);
  assert.ok(page.live() >= 3 && !page.box.kids.some((k) => k.className === "ct-hint"));
  for (const t of page.ticks) t.fn();
  assert.deepEqual(asked, ["combat_text_setup"]);
  page.arrange(false);
  nothingLeft(page);
});

test("the ways to move, the number styles and the ways to appear and to leave are the ones the app takes, in its order", () => {
  const html = read("combattextsettings.html");
  const rust = readFileSync(new URL("../src/combattext.rs", import.meta.url), "utf8");
  for (const [name, choice] of [["MOTIONS", "motion"], ["STYLES", "style"], ["POPS", "pop"], ["LINE_LOOKS", "line_look"], ["LEAVES", "leave"]]) {
    const has = rust.match(new RegExp(`pub const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`));
    assert.ok(has, `combattext.rs has no ${name}`);
    const box = html.match(new RegExp(`data-choice="${choice}"[\\s\\S]*?</(?:div|section)>`))[0];
    assert.deepEqual([...box.matchAll(/ role="radio" data-v="([^"]+)"/g)].map((m) => m[1]), [...has[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]), name);
  }
});

// What happened while arranging isn't played back afterwards, not by the asking either: the
// app answers with everything since the last one the page has had.
{
  mode = "column";
  const happened = [];
  const answer = (cmd, { after }) => {
    if (cmd !== "combat_text") return {};
    return { last: happened.length, events: after == null ? [] : happened.filter((e) => e.seq > after) };
  };
  const settle = () => new Promise((ok) => setImmediate(ok));
  const page = open({}, { answer });
  await settle();
  const happens = (skill, sent) => {
    happened.push({ ...hit(skill), seq: happened.length + 1, area: "dealt" });
    if (sent) page.send([happened.at(-1)]);
  };
  const ask = async () => { page.ticks[0].fn(); await settle(); };
  page.arrange(true);
  for (let i = 0; i < 20; i++) {
    // Some sent as they happen, some only there to be asked for.
    happens(9000 + i, i % 2 === 0);
    page.on(300);
    if (i % 3 === 0) await ask();
  }
  await ask();
  page.arrange(false);
  const from = page.started.length;
  await ask();
  page.on(1000);
  assert.equal(page.started.length, from, "none of them");
  // The next one comes, sent or asked for.
  happens(9100, true);
  page.on(1000);
  happens(9101, false);
  await ask();
  assert.deepEqual(page.started.slice(from).map((s) => s.key.split("|")[0]), ["9100", "9101"]);
  nothingLeft(page);
  passed += 1;
  console.log("ok arranging: what happened meanwhile isn't asked for afterwards");
}

console.log(`${passed} passed`);
