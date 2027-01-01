// The scrolling combat text's pixel style, the ways a number goes from the one spot, and the big
// hits that take their time over it (ui/combattext.js, combatstyles.css), run as the page has it with just
// enough of a page around it and a clock of its own:
// node crates/glass-cannon/ui-tests/combatpixel.test.mjs (exits non-zero on a failure).
//
// What's kept here: what a plain, critical, perfect and double hit are marked as, and what the
// sheet draws for that; the streaks, only behind a double hit, only in this style, none at 0;
// each way of leaving its own, and the fade what it always was; and that a big hit sets off at
// once, how far it goes, how long it takes and can be read, and that it's clear of the others. (Which
// hits are big ones, the queue, the other styles and the settings: combattext.test.mjs.)

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const SOURCE = `${read("combatpixel.js")}\n${read("combattext.js")}`;
const fmt = new Function(`${read("panel.js").match(/\nfunction fmt\([^)]*\) \{\n[\s\S]*?\n\}\n/)[0]}; return fmt;`)();
const sheet = read("combatstyles.css").replace(/\/\*[\s\S]*?\*\//g, "");

const WIDTH = 200;
const HEIGHT = 260;

// A canvas that keeps what's put on it: the cells, or the shapes that are filled, as the points
// they're drawn through, in the canvas's own pixels.
function canvas(n) {
  n.shapes = [];
  let at = [1, 0, 0, 1, 0, 0];
  const saved = [];
  let shape = [];
  const by = ([a, b, c, d, e, f]) => { const [A, B, C, D, E, F] = at; at = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]; };
  const point = (x, y) => shape.push([at[0] * x + at[2] * y + at[4], at[1] * x + at[3] * y + at[5]]);
  const ink = () => ({ addColorStop() {} });
  n.getContext = () => ({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }),
    putImageData(picture) { n.picture = picture.data; },
    drawImage(of) { [n.picture, n.shapes] = [of.picture, of.shapes]; },
    createRadialGradient: ink, createLinearGradient: ink,
    scale: (x, y) => by([x, 0, 0, y, 0, 0]), translate: (x, y) => by([1, 0, 0, 1, x, y]),
    rotate: (a) => by([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]),
    save() { saved.push(at); }, restore() { at = saved.pop(); },
    beginPath() { shape = []; }, moveTo: point, lineTo: point, quadraticCurveTo: (a, b, x, y) => point(x, y),
    fill() { n.shapes.push(shape); },
  });
  return n;
}
// The colours a drawing is made of, and how many cells aren't empty.
function inks(n) {
  const seen = new Set();
  let full = 0;
  for (let i = 0; i < n.picture.length; i += 4) if (n.picture[i + 3]) { full += 1; seen.add([...n.picture.slice(i, i + 3)].join()); }
  return { seen, full };
}

// A fresh page with the settings given, its clock, and every animation it made.
function open(settings = {}, { area = "dealt", height = HEIGHT, bleed = 120, calm = false } = {}) {
  let now = 1000;
  let timers = [];
  let ids = 0;
  const animations = [];
  const styles = {};
  function node(tag, className = "", text = "") {
    const n = {
      tag, className, textContent: text, kids: [], parent: null, dataset: {},
      own: {}, style: { setProperty(k, v) { styles[k] = v; n.own[k] = v; }, removeProperty(k) { delete styles[k]; } },
      clientWidth: WIDTH, clientHeight: height, offsetLeft: bleed,
      marks: new Set(),
      classList: { add(c) { n.marks.add(c); }, toggle(c, on) { if (on) n.marks.add(c); else n.marks.delete(c); } },
      append(...k) { for (const x of k) { x.remove(); x.parent = n; n.kids.push(x); } },
      prepend(...k) { n.append(...k); },
      remove() { if (n.parent) n.parent.kids = n.parent.kids.filter((x) => x !== n); n.parent = null; },
      querySelector: (what) => n.kids.find((k) => k.className === what.slice(1)) || null,
      animate(frames, options) {
        const a = { on: n, frames, options, cancelled: false, born: now, startTime: now, playbackRate: 1, cancel() { a.cancelled = true; } };
        animations.push(a);
        return a;
      },
    };
    return n;
  }
  const box = node("main");
  const page = {
    $: () => box, AREA: area, AREA_LABELS: {}, el: node, fmt,
    document: { hidden: false, createElement: (tag) => canvas(node(tag)) },
    getComputedStyle: () => ({ getPropertyValue: (k) => styles[k] || (area === "dealt" ? "#ffffff" : k === "--ct-crit" ? "#ffffff" : "#ff9d94") }),
    // (`calm`: less motion asked for, in Windows.)
    window: { addEventListener() {}, location: { search: "" }, matchMedia: () => ({ matches: calm, addEventListener() {} }) },
    setText: (n, text) => { n.textContent = text; },
    icons: new Map(), iconFor() {},
    morph: (parent, kids) => { for (const k of [...parent.kids]) k.remove(); parent.append(...kids); },
    invoke: () => new Promise(() => {}),
    tauri: { event: { listen() {} } },
    onTick() {},
    ResizeObserver: class { observe() {} },
    performance: { now: () => now },
    Date: { now: () => now + 7_000_013 },
    setTimeout: (fn, ms) => { timers.push({ id: ++ids, at: now + ms, fn }); return ids; },
    clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
  };
  const ct = new Function(...Object.keys(page), `${SOURCE}
const first = setup;
change(${JSON.stringify(settings)});
return { take, first, spot: () => spotted, columns, tellDps };`)(...Object.values(page));
  const on = (ms) => {
    const t = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      if (!timers.length || timers[0].at > t) break;
      const due = timers.shift();
      now = Math.max(now, due.at);
      due.fn();
    }
    now = t;
  };
  return { ...ct, box, animations, styles, on, now: () => now, timers: () => timers.length };
}

let skill = 0;
// Each of a skill of its own, so that none is counted into another.
const hit = (amount, over = {}) => ({ amount, skill: ++skill, crit: false, tick: false, miss: null, hits: 1, name: "Made-up Strike", who: null, icon_key: null, ...over });
const part = (l, name) => l.line.kids.find((k) => k.className === name);
const marks = (l) => [...l.line.marks].sort();
const streaks = (l) => part(l, "ct-num").kids.filter((k) => k.className === "ct-lines");
const bursts = (page) => page.animations.filter((a) => a.on.className === "ct-lines");
const SPOT = { motion: "spot", style: "pixel" };
// The number a hit gets, once it's up.
function shown(settings, e, more) {
  const page = open(settings, more);
  page.take(e);
  page.on(1);
  return [page.spot().live[0] || page.columns.main.live[0] || page.columns.crit.live[0], page];
}
// Where a frame has a number: px across and down, its size each way, how solid.
const look = (f) => [...f.transform.match(/\+ (-?[\d.]+)px\), calc\(-50% \+ (-?[\d.]+)px\)\) scale\(([\d.]+), ([\d.]+)\)/).slice(1).map(Number), f.opacity];
const way = (page, l) => page.animations.filter((a) => a.on === l.line && !a.cancelled).at(-1);
const up = (page) => page.spot().live.filter((l) => !l.leaving);
const bigs = (page) => page.spot().live.filter((l) => l.big);
// A big hits' rule, for critical hits if nothing's said.
const rule = (leave = "same", from = 100_000, kinds = ["crit"]) => ({ kinds, from, leave });
// Where a number is at a moment of its way (ms), as the browser has it: from the spot.
function atMs(a, ms) {
  const share = Math.min(1, ms / a.options.duration);
  const i = Math.max(1, a.frames.findIndex((f) => f.offset >= share));
  const [p, q] = [a.frames[i - 1], a.frames[i]];
  const t = (share - p.offset) / (q.offset - p.offset);
  const [x, y, w, h, o] = look(p).map((v, k) => v + (look(q)[k] - v) * t);
  return { x: x - WIDTH / 2, y: y - HEIGHT / 2, w, h, o };
}
function nothingLeft(page) {
  page.on(30_000);
  assert.deepEqual([page.spot().live.length, page.columns.main.live.length, page.timers()], [0, 0, 0]);
  assert.ok(page.box.kids.every((k) => k.className === "ct-dps"));
  assert.ok(page.animations.every((a) => a.cancelled || a.options.duration === 140), "every animation stopped");
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

test("what a hit was is what its number is marked as, in every motion", () => {
  for (const motion of ["arc", "straight", "static", "spot"]) {
    for (const [over, are, lines] of [
      [{}, [], 0],
      [{ crit: true }, ["crit"], 0],
      [{ perfect: true }, ["perfect"], 0],
      [{ crit: true, perfect: true }, ["crit", "perfect"], 0],
      [{ double: true }, [], 1],
      [{ crit: true, perfect: true, double: true }, ["crit", "perfect"], 1],
      [{ miss: "evaded", amount: 0, crit: true, perfect: true, double: true }, ["miss"], 0],
    ]) {
      const [l, page] = shown({ style: "pixel", motion }, hit(40_000, over));
      const what = `${motion}, ${JSON.stringify(over)}`;
      assert.deepEqual([marks(l), streaks(l).length, bursts(page).length], [are, lines, lines], what);
      assert.equal(page.box.dataset.style, "pixel");
      // One animation for the number, whatever it was, and one for its streaks.
      assert.equal(page.animations.length, 1 + lines, what);
      assert.ok(page.animations.every((a) => a.frames.every((f) => Object.keys(f).every((k) => ["offset", "transform", "opacity"].includes(k)))), what);
      nothingLeft(page);
    }
  }
});

test("no star, no streaks and no yellow in any other style", () => {
  for (const style of ["plain", "outline", "ember", "heavy", "slab", "serif", "console", "neon"]) for (const motion of ["arc", "spot"]) {
    const [l, page] = shown({ style, motion, lines: 100 }, hit(40_000, { crit: true, perfect: true, double: true }));
    assert.deepEqual([marks(l), streaks(l).length, page.animations.length], [["crit"], 0, 1], style);
    assert.equal(part(l, "ct-num").kids.length, 0, style);
  }
  // All the star, the yellow and the pixel figures are is this style's.
  for (const [, rule, body] of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/--p\)|\.perfect\b/.test(rule + body) && !/\.ct-tag\.perfect|^\s*\.ct-fig, \.ct-lines /.test(rule)) {
      assert.ok(rule.split(/,(?![^(]*\))/).every((r) => r.includes('.ct[data-style="pixel"]')), rule);
    }
  }
});

test("the sheet: white, yellow for a perfect hit, on a star for a critical one, and all of it still", () => {
  const body = (selector) => {
    const found = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, s]) => s.split(/,(?![^(]*\))/).some((r) => r.trim() === selector));
    assert.ok(found.length, selector);
    return found.map(([, , b]) => b).join(" ");
  };
  const P = '.ct[data-style="pixel"]';
  assert.match(body(`${P}[data-area="dealt"]`), /--ct-colour: #ffffff; --ct-crit: #ffffff;/);
  // On the star it's white in the other areas too; their plain numbers keep the area's colour.
  assert.match(body(P), /--ct-crit: #ffffff/);
  assert.doesNotMatch(body(P), /--ct-colour/);
  // Yellow over the two colours of one's own, and those over the style's white.
  const FACE = { white: "255,255,255", yellow: "255,220,46", plain: "17,34,51", crit: "68,85,102", star: "224,80,47" };
  for (const [own, over, has, star] of [[{}, {}, "white", false], [{}, { crit: true }, "white", true], [{}, { perfect: true }, "yellow", false], [{}, { crit: true, perfect: true }, "yellow", true], [{ colour: "#112233", crit_colour: "#445566" }, {}, "plain", false], [{ colour: "#112233", crit_colour: "#445566" }, { crit: true }, "crit", true], [{ colour: "#112233", crit_colour: "#445566" }, { perfect: true, crit: true }, "yellow", true]]) {
    const [n] = shown({ ...SPOT, ...own }, hit(40_000, over));
    const drawing = part(n, "ct-num").kids.find((k) => k.className === "ct-fig");
    const { seen } = inks(drawing);
    assert.deepEqual([seen.has(FACE[has]), seen.has(FACE.star), drawing.width % 2, drawing.height % 2], [true, star, 0, 0], JSON.stringify([own, over]));
    // The text itself stays, for what reads the page.
    assert.equal(part(n, "ct-num").textContent, "40.0K");
  }
  assert.match(body(".ct-fig"), /image-rendering: pixelated/);
  assert.match(body(".ct-lines"), /z-index: -2; opacity: 0;/);
  assert.doesNotMatch(sheet, /filter|blur|@keyframes/);
  // A miss's word isn't drawn.
  assert.equal(part(shown(SPOT, hit(0, { miss: "evaded" }))[0], "ct-num").kids.length, 0);
  const [l] = shown({ ...SPOT }, hit(40_000, { hits: 3, reflected: true }));
  assert.deepEqual(l.line.kids.filter((k) => k.className === "ct-x").map((k) => k.kids.length), [1, 0]);
});

const LOOKS = ["fine", "blocky", "smooth"];
// How far a drawing of streaks goes from its middle, in cells, whichever way it's drawn.
function reachOf(n) {
  const [w, h] = [n.own["--w"], n.own["--h"]].map(Number);
  const dots = n.width / w;
  if (n.shapes.length) return Math.max(...n.shapes.flat().map(([x, y]) => Math.hypot(x / dots - w / 2, y / dots - h / 2)));
  let far = 0;
  for (let i = 0; i < n.picture.length / 4; i++) if (n.picture[4 * i + 3]) far = Math.max(far, Math.hypot((i % w) + 0.5 - w / 2, Math.floor(i / w) + 0.5 - h / 2));
  return far;
}

test("each look of the streaks is a drawing of its own, and one it doesn't know is the fine one", () => {
  const draws = (line_look, over = {}) => {
    const [l, page] = shown({ ...SPOT, ...(line_look === undefined ? {} : { line_look }) }, hit(40_000, { double: true, ...over }));
    const [n] = streaks(l);
    // One canvas and one animation more than without, whichever look, and behind the number's own.
    assert.deepEqual([streaks(l).length, part(l, "ct-num").kids.length, page.animations.length], [1, 2, 2], String(line_look));
    const [w, h, x, y] = ["--w", "--h", "--x", "--y"].map((k) => Number(n.own[k]));
    const wide = Number(part(l, "ct-num").own["--wide"]);
    // On the number's own middle, on whole cells.
    assert.deepEqual([x + w / 2, y + h / 2, Number.isInteger(x), Number.isInteger(y)], [wide / 2, 9, true, true], String(line_look));
    return { look: n.dataset.look, cells: !!n.picture, shapes: n.shapes, reach: reachOf(n), burst: JSON.stringify(bursts(page)[0].frames), wide };
  };
  const [fine, blocky, smooth] = LOOKS.map((name) => draws(name));
  assert.deepEqual([fine, blocky, smooth].map((d) => [d.look, d.cells, d.shapes.length]), [["fine", false, 16], ["blocky", true, 0], ["smooth", false, 33]]);
  assert.equal(new Set([fine, blocky, smooth].map((d) => d.burst)).size, 3);
  // Past the number, and past the star with one.
  for (const name of LOOKS) {
    assert.ok(draws(name).reach > draws(name).wide / 2 + 15, name);
    assert.ok(draws(name, { crit: true, perfect: true }).reach > 74 / 2 + 25, name);
  }
  // Uneven, and a point at both ends: no two of the fine ones as long, each widest between its ends.
  const long = fine.shapes.map((s) => Math.round(100 * Math.hypot(s[2][0] - s[0][0], s[2][1] - s[0][1])));
  assert.equal(new Set(long).size, long.length);
  for (const other of [undefined, null, "", "bold", "constructor", 3]) {
    const d = draws(other);
    assert.deepEqual([d.look, d.shapes, d.burst], ["fine", fine.shapes, fine.burst], String(other));
  }
  assert.equal(open().first.line_look, "fine");
  // Drawn in the screen's own pixels at the usual size, and no finer than three a cell however large.
  for (const [size, dots] of [[50, 1], [100, 2], [150, 3], [200, 3]]) {
    const [l] = shown({ ...SPOT, size }, hit(40_000, { double: true }));
    assert.equal(streaks(l)[0].width / Number(streaks(l)[0].own["--w"]), dots, String(size));
  }
});

for (const line_look of LOOKS) test(`the ${line_look} streaks: none at 0, and more of them, further and stronger, the more is set`, () => {
  const at = (lines) => {
    const [l, page] = shown({ ...SPOT, lines, line_look }, hit(40_000, { double: true }));
    const [burst] = bursts(page);
    const [n] = streaks(l);
    return { on: streaks(l).length, drawn: n && (n.shapes.length || inks(n).full), reach: n && reachOf(n), most: burst && Math.max(...burst.frames.map((f) => f.opacity)), burst, page };
  };
  assert.deepEqual([at(0).on, at(0).burst], [0, undefined]);
  const [some, usual, all] = [30, 60, 100].map(at);
  for (const k of ["drawn", "reach", "most"]) assert.ok(some[k] < usual[k] && usual[k] < all[k], `${k}: ${some[k]}, ${usual[k]}, ${all[k]}`);
  assert.ok(all.most <= 1);
  // Once, from small to nothing, and over long before the number is.
  assert.equal(usual.burst.frames.at(-1).opacity, 0);
  assert.ok(usual.burst.options.duration <= 500 && !usual.burst.options.iterations);
  // The app's setting not there yet: as many as there are at first.
  assert.equal(open().first.lines, 60);
});

test("the streaks are the newest number's in one spot, and few at once where numbers scroll", () => {
  const page = open({ ...SPOT, spot_hits: 3 });
  page.take(hit(40_000, { double: true }));
  page.on(100);
  assert.equal(bursts(page).filter((a) => !a.cancelled).length, 1);
  page.take(hit(41_000));
  page.on(1);
  assert.equal(bursts(page).filter((a) => !a.cancelled).length, 0);
  nothingLeft(page);
  const busy = open({ style: "pixel", merge: false });
  let most = 0;
  for (let i = 0; i < 200; i++) {
    busy.take(hit(40_000, { double: true }));
    busy.on(33);
    most = Math.max(most, bursts(busy).filter((a) => !a.cancelled && busy.now() - a.born < a.options.duration).length);
  }
  assert.ok(most >= 2 && most <= 3, `${most} at once`);
  nothingLeft(busy);
});

test("a number counted together loses its streaks and its yellow with the first hit that hadn't them", () => {
  const page = open(SPOT);
  const e = hit(40_000, { double: true, perfect: true });
  page.take(e);
  page.on(100);
  const [l] = page.spot().live;
  assert.deepEqual([marks(l), streaks(l).length], [["perfect"], 1]);
  page.take({ ...e, double: false, perfect: false });
  assert.deepEqual([l.hits, marks(l), streaks(l).length], [2, [], 0]);
  nothingLeft(page);
});

const WAYS = ["fade", "up", "down", "left", "right", "arc-left", "arc-right", "shrink"];
// How a number goes: from its last still moment on, in px from there.
function going(leave, pushed, more = {}) {
  const page = open({ motion: "spot", leave, ...more });
  page.take(hit(40_000));
  page.on(pushed ? 600 : 1);
  const [l] = page.spot().live;
  if (pushed) {
    page.take(hit(30_000));
    page.on(1);
    assert.equal(l.leaving, true);
  }
  const a = way(page, l);
  const all = a.frames.map(look);
  const from = pushed ? 0 : a.frames.findIndex((f) => Math.abs(f.offset * a.options.duration - 1425) < 0.01);
  const steps = all.slice(from).map(([x, y, w, , o]) => [x - WIDTH / 2, y - HEIGHT / 2, w, o]);
  nothingLeft(page);
  return { steps, ms: a.options.duration - 150 - (pushed ? 0 : 1425), frames: a.frames };
}

test("each way of leaving is its own, pushed out or when its time is up", () => {
  for (const pushed of [true, false]) {
    const ways = Object.fromEntries(WAYS.map((leave) => [leave, going(leave, pushed)]));
    assert.equal(new Set(WAYS.map((w) => JSON.stringify(ways[w].steps))).size, WAYS.length);
    for (const w of WAYS) {
      assert.equal(ways[w].steps.at(-1)[3], 0, `${w}: gone at its end`);
      const solid = ways[w].steps.map((s) => s[3]);
      assert.ok(solid.every((o, i) => !i || o <= solid[i - 1]), `${w}: never more solid again`);
    }
    const end = (w) => ways[w].steps.at(-1);
    assert.ok(end("up")[1] < -40 && end("up")[0] === 0 && end("down")[1] > 40 && end("down")[0] === 0);
    assert.ok(end("left")[0] < -40 && end("left")[1] === 0 && end("right")[0] > 40 && end("right")[1] === 0);
    for (const [w, side] of [["arc-left", -1], ["arc-right", 1]]) {
      const heights = ways[w].steps.map((s) => s[1]);
      const top = heights.indexOf(Math.min(...heights));
      assert.ok(top > 0 && top < heights.length - 1 && heights[top] < -10, `${w}: thrown up`);
      assert.ok(end(w)[1] > heights[top] && end(w)[1] < 0 && end(w)[0] * side > 40, `${w}: over to its side, and turning down`);
      assert.ok(end(w)[2] < 0.6, `${w}: smaller as it goes`);
    }
    assert.ok(end("shrink")[2] < 0.05 && end("shrink")[0] === 0 && end("shrink")[1] === 0);
    // To be seen: a while longer than the fade of one that's pushed out.
    for (const w of WAYS.slice(1)) assert.ok(ways[w].ms >= 400 && ways[w].ms <= 750, `${w}: ${ways[w].ms} ms`);
  }
});

test("the fade is what it always was: its moments, its places and its time", () => {
  const page = open({ motion: "spot" });
  assert.equal(page.first.leave, "fade");
  page.take(hit(40_000));
  page.on(400);
  const [l] = page.spot().live;
  assert.equal(way(page, l).options.duration, 1900 + 150);
  assert.deepEqual(way(page, l).frames.slice(-3).map((f) => [f.offset * 2050, ...look(f)].map((v) => Math.round(v * 100) / 100)), [[1425, 100, 130, 1, 1, 1], [1900, 100, 130, 1, 1, 0], [2050, 100, 130, 1, 1, 0]]);
  page.take(hit(30_000));
  page.on(1);
  // In 0.18 s, a step along as it goes.
  const at = (y, size) => `translate(calc(-50% + 100.00px), calc(-50% + ${y}px)) scale(${size}, ${size})`;
  assert.deepEqual([way(page, l).frames, way(page, l).options], [[
    { offset: 0, transform: at("130.00", "1.000"), opacity: 1 },
    { offset: 180 / 330, transform: at("98.14", "0.800"), opacity: 0 },
    { offset: 1, transform: at("98.14", "0.800"), opacity: 0 },
  ], { duration: 330, fill: "both" }]);
  // A way the page doesn't know is that too.
  assert.deepEqual(going("sideways", true).frames, going("fade", true).frames);
});

test("a trail goes the way that's set too, and one on its way isn't sent again", () => {
  const page = open({ ...SPOT, spot_hits: 2, leave: "arc-right" });
  for (const n of [1, 2, 3]) {
    page.take(hit(n * 10_000));
    page.on(200);
  }
  const [, , third] = page.spot().live;
  assert.deepEqual(page.spot().live.map((l) => l.leaving), [false, false, true]);
  const a = way(page, third);
  page.take(hit(50_000));
  page.on(1);
  assert.equal(way(page, third), a);
  // Their time up, both that are left are on their way as the next one comes, and stay on it.
  nothingLeft(page);
  page.take(hit(10_000));
  page.on(1500);
  const [last] = page.spot().live;
  const b = way(page, last);
  page.take(hit(20_000));
  page.on(1);
  assert.deepEqual([last.leaving, way(page, last) === b], [true, true]);
  nothingLeft(page);
});

test("at rest a number is on whole pixels, at its own size, its cells whole pixels too", () => {
  for (const size of [50, 70, 100, 150, 200]) for (const pop of ["punch", "rise", "drop", "slam", "slide", "flip", "shake", "fade", "none"]) for (const over of [{}, { crit: true }]) {
    const [l, page] = shown({ ...SPOT, size, pop, spot_hits: 3 }, hit(40_000, over));
    const all = way(page, l).frames.map(look);
    const what = `${size}, ${pop}`;
    assert.ok(Number.isInteger(parseFloat(l.line.own["--p"])) && parseFloat(l.line.own["--p"]) >= 1, what);
    // What a layer is drawn for is the biggest it gets: a whole number of times its size at rest.
    assert.ok(all.every(([, , w, h]) => Number.isInteger(Math.max(1, ...all.map((f) => Math.max(f[2], f[3])))) && w > 0 && h > 0), what);
    const [x, y, w, h] = all.at(-2);
    assert.deepEqual([x % 1, y % 1, w, h], [0, 0, 1, 1], what);
    page.on(300);
    page.take(hit(30_000));
    page.on(1);
    const older = way(page, l).frames.map(look);
    assert.ok(older.every((f) => f[2] === 1 && f[3] === 1), what);
    assert.ok(parseFloat(l.line.own["--p"]) <= Math.max(1, Math.round(size / 50) - 1), `${what}: smaller by its cells`);
    nothingLeft(page);
  }
});

// The way a big hit takes, alone.
function lingering(leave, more = {}, over = {}, how) {
  const [l, page] = shown({ ...SPOT, icon: false, big: [rule(leave)], ...more }, hit(412_600, { crit: true, ...over }), how);
  return [way(page, l), l, page];
}
const GOES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0], "arc-left": [-1, -1], "arc-right": [1, -1] };

test("a big hit sets off at once, its rule's way, takes the seconds set, and can be read till the last quarter of them", () => {
  for (const style of ["plain", "ember", "pixel"]) for (const stay_s of [2, 4, 15]) for (const leave of WAYS) {
    const what = `${style}, ${stay_s} s, ${leave}`;
    const [a, l, page] = lingering(leave, { style, stay_s });
    const ms = stay_s * 1000;
    assert.equal(a.options.duration, ms + 150, what);
    assert.ok(a.frames.every((f) => Object.keys(f).every((k) => ["offset", "transform", "opacity"].includes(k))), what);
    // At its full strength and size from its pop's end on, and gone at the end: fading, not at once.
    for (let t = 0.25; t <= 0.75; t += 0.05) assert.deepEqual([atMs(a, Math.max(230, ms * t))].map(({ w, h, o }) => [w, h, o].map((v) => Number(v.toFixed(3))))[0], [1, 1, 1], `${what}, ${t}`);
    const [late, end] = [atMs(a, ms * 0.87), atMs(a, ms)];
    assert.ok(late.o > 0.3 && late.o <= 1 && end.o === 0, what);
    if (leave !== "fade" && GOES[leave]?.[0] === undefined) assert.ok(late.w < 0.7 && end.w < 0.05, `${what}: shrinks`);
    const [soon, half, most] = [atMs(a, 300), atMs(a, ms / 2), atMs(a, ms * 0.75)];
    if (!GOES[leave]) {
      // Nowhere to go: it stands, out of the way of the numbers to come.
      for (const at of [atMs(a, 0), soon, half, end]) assert.deepEqual([at.x, at.y], [half.x, half.y], what);
      assert.ok(Math.abs(half.y) >= 27, what);
    } else {
      const [dx, dy] = GOES[leave];
      const far = ({ x, y }) => Math.hypot(x, y);
      // From the spot, off by a good way within 0.3 s, and further all the time.
      assert.ok(far(atMs(a, 0)) < 1 && far(soon) > 25, `${what}: ${far(soon)} px off`);
      assert.deepEqual([Math.sign(Math.round(half.x)), dy && Math.sign(Math.round(half.y))], [dx, dy], what);
      // (To a side: straight, over or under the spot where a wide one can't get clear of it.)
      if (!dy) assert.ok(Math.abs(atMs(a, 1200).y - end.y) < 0.1 && (style === "pixel" ? Math.abs(end.y) > 50 : end.y === 0), `${what}: at ${end.y}`);
      const along = (at) => (dx ? at.x * dx : at.y * dy);
      let was = along(soon);
      for (let t = 0.2; t <= 1; t += 0.1) {
        const now = along(atMs(a, ms * t));
        if (ms * t > 300) assert.ok(now > was, `${what}: it goes on at ${t}`);
        was = now;
      }
      // No crawl: the lingering is still a quarter of its way.
      assert.ok(along(end) - along(soon) >= 0.2 * along(end) && along(end) >= 100, `${what}: ${along(soon)} to ${along(end)}`);
      if (dx && dy) assert.ok(most.y < -40 && Math.min(...a.frames.map((f) => look(f)[1] - HEIGHT / 2)) < end.y - 1, `${what}: thrown up, and turning down`);
    }
    page.on(ms - 1);
    assert.ok(page.spot().live.includes(l), what);
    page.on(300);
    assert.equal(page.spot().live.length, 0, what);
    nothingLeft(page);
  }
});

test("“same” is the area's own way, and only that; a rule's own is nothing to the other numbers", () => {
  for (const style of ["plain", "pixel"]) for (const leave of WAYS) {
    assert.deepEqual(lingering("same", { style, leave })[0].frames, lingering(leave, { style, leave })[0].frames, leave);
    // (What leaves the spot that way too may have it go beside them.)
    for (const its of GOES[leave] ? [leave, "fade", "arc-left"] : []) {
      const [soon, end] = [600, 4000].map((ms) => atMs(lingering(leave, { style, leave: its })[0], ms));
      const [dx, dy] = GOES[leave];
      assert.ok(dx ? (end.x - soon.x) * dx > 20 : (end.y - soon.y) * dy > 20, `${style}, ${leave} among ${its}`);
    }
    // One that isn't big goes in its own short time, as it does without a rule.
    const small = (big) => {
      const [l, page] = shown({ motion: "spot", style, leave, big }, hit(99_999, { crit: true }));
      return JSON.stringify(way(page, l).frames);
    };
    assert.equal(small([rule("down")]), small([]), leave);
  }
});

test("how far a big hit goes: all of it within 120 px of the box, whatever frame it's shown in, and nine rows at most", () => {
  for (const style of ["plain", "pixel"]) for (const leave of Object.keys(GOES)) for (const align of ["center", "left", "right"]) for (const size of [50, 100, 200]) {
    const what = JSON.stringify([style, leave, align, size]);
    const [a, l] = lingering(leave, { style, align, size });
    // (The settings' preview has a larger one.)
    assert.deepEqual(lingering(leave, { style, align, size }, {}, { bleed: 400 })[0].frames, a.frames, what);
    const row = style === "pixel" ? 38 * (size / 100) : 27 * (size / 100);
    const share = { left: 0, center: 0.5, right: 1 }[align];
    const from = { left: 0, center: WIDTH / 2, right: WIDTH }[align];
    const wide = l.wide * 0.86;
    // (One has a row's way at least, however little room.)
    const spare = row + 1;
    for (let ms = 0; ms <= 4000; ms += 100) {
      const at = atMs(a, ms);
      const x = at.x + WIDTH / 2 - from;
      assert.ok(Math.abs(x) <= 9 * row + 1 && Math.abs(at.y) <= 9 * row + 1, what);
      if (ms < 300 || size === 200) continue;
      assert.ok(from + x - share * wide >= -120 - 1 && from + x + (1 - share) * wide <= WIDTH + 121, `${what}: across at ${ms}`);
      assert.ok(Math.abs(at.y) + row / 2 <= HEIGHT / 2 + 121, `${what}: down at ${ms}`);
    }
    if (size === 200) assert.ok(Math.abs(atMs(a, 4000).y) <= HEIGHT / 2 + 120 + spare, what);
  }
  // In a low area, less; in a tall one, more.
  const end = (height) => Math.abs(look(lingering("up", { style: "plain" }, {}, { height })[0].frames.at(-1))[1] - height / 2);
  assert.ok(end(100) < end(260) && end(260) < end(900) && Math.abs(end(900) - 243) < 1, [100, 260, 900].map(end).join());
});

test("nothing moves a big hit aside, sends it off sooner or takes its place; the others come and go as they do", () => {
  for (const style of ["plain", "pixel"]) for (const spot_hits of [1, 3]) for (const leave of ["same", "up", "right", "arc-left", "shrink"]) {
    const what = JSON.stringify([style, spot_hits, leave]);
    const others = (big) => {
      const page = open({ ...SPOT, style, spot_hits, icon: false, big: big ? [rule(leave)] : [] });
      if (big) page.take(hit(412_600, { crit: true }));
      page.on(200);
      const [l] = bigs(page);
      const a = l && way(page, l);
      const seen = [];
      for (let i = 0; i < 36; i++) {
        page.take(hit(10_000 + i));
        page.on(100);
        if (big) assert.ok(way(page, l) === a && page.spot().live.includes(l) && page.animations.filter((o) => o.on === l.line).length === 1, what);
        seen.push(up(page).filter((o) => !o.big).map((o) => [o.amount, o.slot, ...look(way(page, o).frames.at(-1))].join()));
      }
      nothingLeft(page);
      return seen;
    };
    assert.deepEqual(others(true), others(false), what);
  }
});

test("big hits at once: all of them go, each clear of the others", () => {
  for (const style of ["plain", "pixel"]) for (const leave of WAYS) for (const more of [{}, { spot_hits: 3 }, { tags: true }]) for (const apart of [0, 60, 300]) {
    const what = JSON.stringify([style, leave, more, apart]);
    const page = open({ ...SPOT, style, icon: false, big: [rule(leave)], ...more });
    for (const amount of [412_600, 350_100, 287_400]) {
      page.take(hit(amount, { crit: true }));
      if (apart) page.on(apart);
    }
    page.on(700);
    for (const ms of [0, 800, 700]) {
      page.on(ms);
      const all = bigs(page).map((l) => ({ l, ...atMs(way(page, l), page.now() - way(page, l).startTime) }));
      assert.deepEqual(all.map((b) => b.l.amount).sort(), [287_400, 350_100, 412_600], what);
      for (const a of all) for (const b of all) if (a !== b) {
        // (Their figures: a star's points may touch.)
        const tall = style === "pixel" ? 36 : 24;
        const wide = style === "pixel" ? 100 : 60;
        assert.ok(Math.abs(a.x - b.x) >= wide || Math.abs(a.y - b.y) >= tall, `${what}: ${a.l.amount} at ${[a.x, a.y]}, ${b.l.amount} at ${[b.x, b.y]}`);
      }
    }
    nothingLeft(page);
  }
});

// A number's figures and icon where they are now (px from the spot), and how much of `a` is on `b`.
function figuresOf(page, l) {
  const { x, y, o } = atMs(way(page, l), page.now() - way(page, l).startTime);
  const [wide, half] = [l.wide * 0.86, l.line.marks.has("crit") || page.style === "pixel" ? page.tall : page.tall * 0.7];
  return { left: x - wide / 2, right: x + wide / 2, top: y - half, bottom: y + half, o };
}
const onto = (a, b) => (Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))) / ((a.right - a.left) * (a.bottom - a.top));
// Big hits at the moments given among ordinary ones every 0.35 s: for what share of its time at full
// strength more than a tenth of each is on an ordinary number, and on another big one.
function hidden(settings, moments) {
  const page = open({ motion: "spot", ...settings });
  const size = (settings.size || 100) / 100;
  Object.assign(page, { style: settings.style, tall: (settings.style === "pixel" ? 20 : 15) * size });
  const all = new Map();
  for (let ms = 0; ms < 5000; ms += 25) {
    const i = moments.indexOf(ms);
    if (i >= 0) page.take(hit([412_600, 298_100, 1_350_000][i], { crit: true, icon_key: 5 }));
    if (ms >= 450 && (ms - 450) % 350 === 0) page.take(hit([31_250, 28_410, 45_120, 9_480, 33_480, 12_345][((ms - 450) / 350) % 6], { crit: ((ms - 450) / 350) % 3 === 2, icon_key: 5 }));
    page.on(25);
    const there = page.spot().live.map((l) => [l, figuresOf(page, l)]).filter(([, b]) => b.o > 0.3);
    for (const [l, at] of there) {
      if (!l.big || page.now() - l.started < 400 || at.o < 0.95) continue;
      const seen = all.get(l) || all.set(l, { n: 0, plain: 0, big: 0 }).get(l);
      seen.n += 1;
      for (const kind of ["plain", "big"]) if (there.some(([o, its]) => o !== l && !!o.big === (kind === "big") && onto(at, its) > 0.1)) seen[kind] += 1;
    }
  }
  assert.equal(all.size, moments.length);
  nothingLeft(page);
  return [...all.values()].map(({ n, plain, big }) => [plain / n, big / n]);
}

test("a big hit can be read all the way, with its icon, whatever comes and goes in the spot and however wide it is", () => {
  for (const style of ["pixel", "ember"]) for (const size of [100, 150, 200]) for (const its of WAYS) for (const leave of new Set(["fade", its, "arc-right"])) {
    // (Twice the size in pixels, two in a row take all of the frame's width.)
    const [[plain]] = hidden({ style, size, leave, big: [rule(its)] }, [0]);
    assert.ok(plain <= 0.06, `${style} ${size}, ${its} among ${leave}: under or over an ordinary number for ${Math.round(plain * 100)}% of its time`);
  }
});

test("big hits soon after each other can all be read, going the same way", () => {
  for (const style of ["pixel", "ember"]) for (const size of [100, 150]) for (const its of WAYS) for (const moments of [[0, 350, 800], [0, 700]]) {
    for (const [i, [plain, big]] of hidden({ style, size, leave: "fade", big: [rule(its)] }, moments).entries()) {
      const what = `${style} ${size}, ${its}, ${moments}: number ${i + 1}`;
      assert.ok(big <= 0.12, `${what} is on another for ${Math.round(big * 100)}% of its time`);
      assert.ok(plain <= 0.12, `${what} is on ordinary ones for ${Math.round(plain * 100)}% of its time`);
    }
  }
});

test("many big hits at once: however full it gets, none is cut off by the frame", () => {
  for (const style of ["pixel", "ember"]) for (const size of [100, 150]) for (const height of [96, HEIGHT]) for (const its of WAYS) {
    const page = open({ motion: "spot", style, size, big: [rule(its)] }, { height });
    const half = (style === "pixel" ? 18 : 13) * (size / 100);
    for (let i = 0; i < 8; i++) {
      page.take(hit(150_000 + i * 1000, { crit: true, icon_key: 5 }));
      for (let ms = 0; ms < 300; ms += 50) {
        page.on(50);
        for (const l of bigs(page)) {
          // (From the box's middle, as atMs has it for a box of the usual height.)
          const y = atMs(way(page, l), page.now() - way(page, l).startTime).y + (HEIGHT - height) / 2;
          assert.ok(Math.abs(y) + half <= height / 2 + 120 + 1, `${style} ${size}, ${height} high, ${its}: number ${i + 1} at ${y}`);
        }
      }
    }
    nothingLeft(page);
  }
});

test("what still passes a big hit passes under it", () => {
  const [, l, page] = lingering("up");
  assert.ok(l.line.marks.has("big"));
  page.take(hit(31_250));
  page.on(100);
  assert.deepEqual(page.spot().live.map((o) => o.line.marks.has("big")), [false, true]);
  assert.match(read("combattext.css"), /\n\.ct-line\.big \{ z-index: 1; \}/);
});

test("a bigger hit isn't counted into one that goes by a lower rule: it goes by its own", () => {
  const big = [rule("right", 100), rule("left", 1000)];
  const e = hit(500, { crit: true });
  const going = (hits, apart) => {
    const page = open({ ...SPOT, big });
    for (const amount of hits) {
      page.take({ ...e, amount });
      if (apart) page.on(apart);
    }
    page.on(1000);
    const said = bigs(page).map((l) => [l.amount, l.hits, l.big.leave]).sort((a, b) => a[0] - b[0]);
    nothingLeft(page);
    return said;
  };
  assert.deepEqual(going([500, 1500], 200), [[500, 1, "right"], [1500, 1, "left"]]);
  // By the same rule, or a lower one, or no rule: counted together, as other hits are.
  assert.deepEqual(going([500, 600], 200), [[1100, 2, "right"]]);
  assert.deepEqual(going([1500, 500, 20], 100), [[2020, 3, "left"]]);
  // (Not on its way yet: the one number, by the higher rule.)
  assert.deepEqual(going([500, 1500], 0), [[2000, 2, "left"]]);
});

test("nor is one that fits a rule for more kinds into one that goes by a rule for fewer, whatever the amounts", () => {
  const big = [rule("right", 1000), rule("left", 100, ["crit", "perfect"])];
  const e = hit(500, { crit: true });
  const going = (hits, apart) => {
    const page = open({ ...SPOT, big });
    for (const [amount, perfect] of hits) {
      page.take({ ...e, amount, perfect });
      if (apart) page.on(apart);
    }
    page.on(1000);
    return bigs(page).map((l) => [l.amount, l.hits, l.big.leave]).sort((a, b) => a[0] - b[0]);
  };
  assert.deepEqual(going([[1500, false], [500, true]], 200), [[500, 1, "left"], [1500, 1, "right"]]);
  assert.deepEqual(going([[500, true], [1500, false]], 200), [[2000, 2, "left"]]);
  assert.deepEqual(going([[1500, false], [500, true]], 0), [[2000, 2, "left"]]);
});

test("however many big hits come, a dozen at most are on their way, and nothing's left behind", () => {
  for (const leave of ["same", "arc-right"]) for (const style of ["plain", "pixel"]) {
    const page = open({ ...SPOT, style, stay_s: 15, spot_hits: 3, big: [rule(leave, 1)] });
    for (let i = 0; i < 400; i++) {
      page.take(hit(5_000 + i, { crit: i % 4 > 0 }));
      page.on(33);
      assert.ok(up(page).filter((l) => l.big).length <= 12 && page.box.kids.length <= 30 && page.timers() <= 2, `${page.box.kids.length} in the page`);
    }
    nothingLeft(page);
  }
});

test("less motion asked for in Windows: a big hit goes as it does without, like the other numbers", () => {
  for (const leave of WAYS) assert.deepEqual(lingering(leave, {}, {}, { calm: true })[0].frames, lingering(leave)[0].frames);
});

// Where every number is at a moment, with what's drawn round it, from the spot's middle (px).
function boxesAt(page) {
  const now = page.now();
  return page.spot().live.map((l) => {
    const a = way(page, l);
    const t = (now - a.startTime) / a.options.duration;
    const i = Math.max(1, a.frames.findIndex((f) => f.offset >= t));
    const [p, q] = [look(a.frames[i - 1]), look(a.frames[i])];
    const k = Math.min(1, Math.max(0, (t - a.frames[i - 1].offset) / (a.frames[i].offset - a.frames[i - 1].offset || 1)));
    const [x, y, s, , o] = p.map((v, j) => v + (q[j] - v) * k);
    const n = part(l, "ct-num").kids.find((c) => c.className === "ct-fig");
    const p1 = parseFloat(l.line.own["--p"]);
    const wide = Math.max(Number(n.own["--w"]), Number(part(l, "ct-num").own["--wide"])) * p1 * s;
    const star = l.line.marks.has("crit");
    const half = (star ? (Number(n.own["--h"]) - 4) / 2 : 9) * p1 * s;
    // (What's its figures', by how far they go past the frame's nearest edge.)
    const own = (Number(part(l, "ct-num").own["--wide"]) / 2) * p1 * s;
    const past = Math.max(Math.abs(x - WIDTH / 2) + own - WIDTH / 2 - 120, Math.abs(y - HEIGHT / 2) + 9 * p1 * s - HEIGHT / 2 - 120);
    return { l, big: !!l.big, past, cell: p1, figures: { left: x - WIDTH / 2 - own, right: x - WIDTH / 2 + own, top: y - HEIGHT / 2 - 9 * p1 * s, bottom: y - HEIGHT / 2 + 9 * p1 * s }, solid: o, left: x - WIDTH / 2 - wide / 2, right: x - WIDTH / 2 + wide / 2, top: y - HEIGHT / 2 - half, bottom: y - HEIGHT / 2 + half + (star ? 4 * p1 * s : 0) };
  });
}
const meet = (a, b) => a.left < b.right - 0.1 && b.left < a.right - 0.1 && a.top < b.bottom - 0.1 && b.top < a.bottom - 0.1;

test("numbers that go up, down or are tossed don't go through the big hits that stand", () => {
  for (const leave of ["arc-left", "arc-right", "up", "down"]) for (const more of [{}, { short: false }, { spot_hits: 3 }, { direction: "down", spot_hits: 3 }, { tags: true, dps: true }]) for (const crit of [false, true]) {
    const what = JSON.stringify([leave, more, crit]);
    const page = open({ ...SPOT, icon: false, big: [rule("fade", 400_000, ["perfect"])], stay_s: 15, leave, ...more });
    page.tellDps(5_000);
    page.take(hit(412_600, { crit: true, perfect: true }));
    page.on(400);
    let seen = 0;
    for (let i = 0; i < 6; i++) {
      page.take(hit(88_410 + i, { crit }));
      page.on(leave.startsWith("arc") ? 200 : 40);
      for (let ms = 0; ms < 700; ms += 20) {
        page.on(20);
        const all = boxesAt(page).filter((b) => b.solid > 0);
        const [stands] = all.filter((b) => b.big);
        assert.ok(stands.past <= 2 * stands.cell + 0.5, `${what}: ${stands.past} px past the frame`);
        // (Not while it pops: twice its size, for a tenth of a second.)
        for (const b of all.filter((o) => !o.big && page.now() - o.l.started > 200)) {
          seen += 1;
          // (Its star may be touched by another's points.)
          assert.ok(!meet(b.figures, stands.figures), `${what}: ${b.l.amount} over it`);
        }
      }
    }
    assert.ok(seen > 50, what);
    nothingLeft(page);
  }
});

test("a trail's numbers are clear of the stars of those before them, and none is cut through by the frame", () => {
  const up = (page) => boxesAt(page).filter((b) => !b.l.leaving);
  for (const direction of ["up", "down"]) for (const size of [50, 100, 150, 200]) for (const spot_hits of [3, 5]) for (const over of [{}, { tags: true, dps: true }]) for (const newest of [{}, { crit: true }]) {
    const what = JSON.stringify([direction, size, spot_hits, over, newest]);
    const page = open({ ...SPOT, short: false, size, spot_hits, direction, ...over });
    page.tellDps(1_234_567);
    for (const [amount, is] of [[31_250, {}], [88_410, { crit: true }], [45_120, { perfect: true }], [142_900, { crit: true }], [67_210, { double: true }], [288_410, newest]]) {
      page.take(hit(amount, is));
      page.on(300);
    }
    const all = up(page);
    for (const [i, b] of all.entries()) {
      assert.ok(b.past <= 0, `${what}: ${b.l.amount} is ${b.past} px past the frame`);
      // Each is drawn over those before it: its star isn't on their figures.
      for (const older of all.slice(i + 1)) assert.ok(!meet(b, older.figures), `${what}: ${b.l.amount} over ${older.l.amount}`);
    }
    // At the usual size there's room for all of them, tags and all.
    if (size === 100) assert.equal(all.length, spot_hits, what);
    assert.ok(all.length >= 2, what);
    nothingLeft(page);
  }
  // Room for a star only where there's one.
  const third = (over) => {
    const page = open({ ...SPOT, spot_hits: 3 });
    for (const e of [hit(31_250), hit(45_120, over), hit(67_210)]) {
      page.take(e);
      page.on(300);
    }
    return up(page)[2].top;
  };
  assert.ok(third({}) > third({ crit: true }) + 5);
});

test("a number wider than the frame has the largest whole cell with which it isn't", () => {
  const FRAME = WIDTH + 240;
  for (const motion of ["spot", "arc"]) for (const align of ["center", "left", "right"]) for (const [settings, e, cell] of [
    [{ size: 100 }, hit(1_234_567, { crit: true }), 2],
    [{ size: 200, icon: false }, hit(48_210), 4],
    [{ size: 200, icon: false }, hit(1_234_567), align === "center" ? 4 : 2],
    [{ size: 200, icon: true }, hit(1_234_567, { icon_key: 1 }), align === "center" ? 3 : 2],
    // (No less than half: what the name takes, smaller figures don't give back.)
    [{ size: 200, icon: true, name: true, who: true }, hit(1_234_567, { icon_key: 1, name: "A Made-up Name So Long", who: "Another Player" }), 2],
  ]) {
    const [l, page] = shown({ style: "pixel", motion, align, short: false, ...settings }, e);
    const what = `${motion}, ${align}, ${JSON.stringify(settings)}, ${e.amount}`;
    assert.equal(parseFloat(l.line.own["--p"]), cell, what);
    if (!settings.name) assert.ok(l.wide * 0.86 <= (align === "center" ? FRAME : FRAME - 120), what);
    nothingLeft(page);
  }
  // Counted up past it, its cells are smaller from then on.
  const page = open({ ...SPOT, size: 200, short: false, icon: true });
  const e = hit(99_000, { icon_key: 1 });
  page.take(e);
  page.on(100);
  const [l] = page.spot().live;
  assert.equal(l.line.own["--p"], "4px");
  page.take({ ...e, amount: 1_200_000 });
  assert.equal(l.line.own["--p"], "2px");
  // The other styles' have no cells.
  assert.equal(shown({ motion: "spot", size: 200, short: false }, hit(1_234_567))[0].line.own["--p"], undefined);
});

test("the streaks end within the frame at their biggest, and are as long as ever where there's room", () => {
  for (const motion of ["spot", "straight"]) for (const line_look of LOOKS) for (const size of [50, 100, 150, 200]) for (const lines of [60, 100]) for (const icon of [false, true]) {
    const what = JSON.stringify([motion, line_look, size, lines, icon]);
    const [l, page] = shown({ style: "pixel", motion, line_look, size, lines, icon }, hit(74_390, { double: true }));
    const [n] = streaks(l);
    const [w, h] = [n.own["--w"], n.own["--h"]].map(Number);
    const dots = n.width / w;
    const points = n.shapes.length ? n.shapes.flat().map(([x, y]) => [x / dots - w / 2, y / dots - h / 2]) : [[w / 2, h / 2]];
    const most = Math.max(...bursts(page)[0].frames.map((f) => Number(f.transform.match(/scale\(([\d.]+)\)/)[1]))) * parseFloat(l.line.own["--p"]);
    const room = motion === "spot" ? HEIGHT / 2 + 120 : 120 + 9 * parseFloat(l.line.own["--p"]);
    assert.ok(Math.max(...points.map(([x]) => Math.abs(x))) * most <= WIDTH / 2 + 120 + 0.5, `${what}: across`);
    assert.ok(Math.max(...points.map(([, y]) => Math.abs(y))) * most <= room + size / 50 + 0.5, `${what}: down`);
    // At the usual size, as many as there are at first: the size they always had.
    if (motion === "spot" && size === 100 && lines === 60 && line_look !== "blocky") assert.deepEqual([w, h], line_look === "fine" ? [186, 144] : [240, 200], what);
  }
});

test("a list's critical hits have the room of their stars, and every number the middle of its rows", () => {
  for (const crits of ["inline", "right"]) for (const direction of ["up", "down"]) for (const size of [50, 100, 150]) {
    const what = JSON.stringify([crits, direction, size]);
    const page = open({ style: "pixel", motion: "static", crits, direction, size, short: false, merge: false });
    const cell = size / 50;
    for (let i = 0; i < 40; i++) {
      page.take(hit(150_000 + i, { crit: i % 3 !== 1 }));
      page.on(230);
      for (const c of [page.columns.main, page.columns.crit]) {
        const at = c.live.map((l) => ({ l, y: Number(l.spot(l.ends).match(/, (-?[\d.]+)px\)/)[1]) + 9 * cell }));
        for (const a of at) {
          assert.ok(a.y - 9 * cell >= -1 && a.y + 9 * cell <= HEIGHT + 1, `${what}: ${a.y}`);
          for (const b of at) if (a !== b) assert.ok(Math.abs(a.y - b.y) >= (a.l.crit && b.l.crit ? 39 : 18) * cell - 1, `${what}: ${a.y} and ${b.y}`);
        }
      }
    }
    nothingLeft(page);
  }
});

test("where numbers scroll in a busy fight, plain ones aren't pushed into one another", () => {
  for (const motion of ["arc", "straight"]) {
    const page = open({ style: "pixel", motion, crits: "right", merge: false, icon: false });
    let least = Infinity;
    for (let i = 0; i < 120; i++) {
      page.take(hit(57_000 + i));
      page.on(70);
      const c = page.columns.main;
      const clock = c.clock + (page.now() - c.since) * c.rate;
      const at = c.live.filter((l) => l.ends > clock).map((l) => Number(l.spot(clock).match(/, (-?[\d.]+)px\)/)[1])).sort((a, b) => a - b);
      for (let k = 1; k < at.length; k++) least = Math.min(least, at[k] - at[k - 1]);
    }
    // Their figures are 18 cells high, and their dark edges may meet.
    assert.ok(least >= 35.5 && least < 60, `${motion}: ${least} px`);
    nothingLeft(page);
  }
});

test("the DPS line is over the numbers that come after it", () => {
  assert.match(sheet, /\.ct\[data-style="pixel"\] \.ct-dps \{ z-index: 1; \}/);
});

test("a tag has the figures' dark edge in this style, over the star as it is", () => {
  assert.match(sheet, /\.ct\[data-style="pixel"\] :is\(\.ct-tags, \.ct-dps\) \{ -webkit-text-stroke: [\d.]+em #0c080a; paint-order: stroke fill; text-shadow: none; \}/);
});

test("small hits counted together aren't a big one; a big one counted in has the number set off from where it is", () => {
  const settings = { ...SPOT, big: [rule("right", 50_000, ["normal"])] };
  const page = open(settings);
  const e = hit(30_000);
  for (let i = 0; i < 3; i++) page.take(e);
  page.on(100);
  assert.deepEqual([bigs(page).length, page.spot().live[0].amount], [0, 90_000]);
  for (const ms of [0, 100, 400]) {
    const grown = open(settings);
    const f = hit(30_000);
    grown.take(f);
    if (ms) grown.on(ms);
    grown.take({ ...f, amount: 60_000 });
    if (!ms) grown.on(0);
    const [l] = bigs(grown);
    assert.deepEqual([l.amount, l.hits, grown.spot().live.length], [90_000, 2, 1]);
    const a = way(grown, l);
    assert.deepEqual([a.options.duration, Math.round(atMs(a, 0).x)], [4150, 0]);
    assert.ok(atMs(a, 500).x > 60);
    grown.on(3900);
    assert.equal(grown.spot().live.length, 1, "its whole time from then");
    nothingLeft(grown);
  }
});

test("not in one spot, neither the ways of leaving nor the big hits change anything", () => {
  const ways = (more) => {
    const page = open({ style: "pixel", ...more });
    skill = 0;
    for (let i = 0; i < 20; i++) {
      page.take(hit(10_000 * i, { crit: i % 3 === 0 }));
      page.on(120);
    }
    return JSON.stringify(page.animations.map((a) => [a.born, a.frames]));
  };
  for (const motion of ["arc", "straight", "static"]) assert.equal(ways({ motion, leave: "arc-left", big: [rule("up", 1, ["normal"]), rule("up", 1, ["crit"])] }), ways({ motion }));
});

console.log(`${passed} passed`);
