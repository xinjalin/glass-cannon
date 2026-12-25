// The scrolling combat text's queue (ui/combattext.js), run as the page has it with just
// enough of a page around it and a clock of its own:
// node crates/glass-cannon/ui-tests/combattext.test.mjs (exits non-zero on a failure).
//
// What's kept here: how long a number may wait for its hit in a busy fight, what's counted
// together, what goes unseen first, that a slow fight's numbers start as they always have,
// and that nothing stays behind once they're done.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const SOURCE = read("combattext.js");
const panelJs = read("panel.js");
const fmtSource = panelJs.match(/\nfunction fmt\([^)]*\) \{\n[\s\S]*?\n\}\n/);
assert.ok(fmtSource, "panel.js has no fmt");
const fmt = new Function(`${fmtSource[0]}; return fmt;`)();

const WIDTH = 200;
const HEIGHT = 260;
const BLEED = 120;

// A fresh page with the settings given: its functions, its clock, and what it did. `late`
// makes every timer that much later than asked for (a busy page).
function open(settings = {}, { late = 0, height = HEIGHT } = {}) {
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
      classList: { toggle() {} },
      append(...k) { for (const x of k) { x.remove(); x.parent = n; n.kids.push(x); } },
      prepend(...k) { n.append(...k); },
      remove() { if (n.parent === box) n.goneAt = now; if (n.parent) n.parent.kids = n.parent.kids.filter((x) => x !== n); n.parent = null; },
      querySelector: (what) => n.kids.find((k) => k.className === what.slice(1)) || null,
      animate(frames, options) {
        const a = { on: n, frames, options, cancelled: false, cancel() { a.cancelled = true; } };
        animations.push(a);
        return a;
      },
    };
    return n;
  }
  const box = node("main");
  const listeners = {};
  const document = { hidden: false };
  const page = {
    $: () => box,
    AREA: "dealt",
    AREA_LABELS: { dealt: "damage dealt" },
    document,
    window: { addEventListener() {} },
    el: node,
    setText: (n, text) => { n.textContent = text; },
    fmt,
    icons: new Map(),
    iconFor() {},
    morph: (parent, kids) => { parent.kids = []; parent.append(...kids); },
    invoke: () => new Promise(() => {}),
    tauri: { event: { listen: (name, fn) => { listeners[name] = fn; } } },
    onTick() {},
    ResizeObserver: class { observe() {} },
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
setup = { ...setup, ...${JSON.stringify(settings)} };
applySetup();
const plain = start;
start = (c, l, now, lane) => { started.push({ l, key: l.key, at: now, waited: now - l.at, lane, tall: heightOf(l), wide: l.wide, column: c === columns.crit ? "crit" : "main" }); return plain(c, l, now, lane); };
return { take, columns };`,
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
    ...ct, box, document, animations, started, to,
    on: (ms) => to(now + ms),
    now: () => now,
    send: (events) => listeners["combat-text"]({ payload: { last: events.at(-1).seq, events } }),
    timers: () => timers.length,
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
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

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
});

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
});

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
});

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
});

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
});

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
});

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
});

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
});

console.log(`${passed} passed`);
