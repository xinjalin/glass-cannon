// Tests for scene.js, the new launcher's moving background:
// node crates/glass-cannon/ui-tests/scene.test.mjs
// (The pond's fish have tests of their own: pond.test.mjs.)
// (no test runner needed; it exits non-zero on the first failure). A stand-in for the page:
// its clock, its screen and its graphics card do only what they're told. What the shaders
// draw isn't tested here; that they're handed work, and when, is.

import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);

// The page: time goes on only in run(). The screen shows a frame every 1000 / hz ms. A frame
// asked for between two of them comes with the next, or, as browsers may do it, at once with
// the time of the one before (eager).
const page = { now: 0, hz: 60, eager: false, waiting: new Map(), id: 0, asked: 0, ratio: 1, webgl: true, soft: false, down: false, slow: 0, images: [], videos: [], decodes: {} };
const later = (at, fn) => {
  page.waiting.set(++page.id, { at, fn });
  return page.id;
};
function run(ms) {
  const end = page.now + ms;
  for (;;) {
    const next = [...page.waiting].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next || next[1].at > end) break;
    page.waiting.delete(next[0]);
    page.now = Math.max(page.now, next[1].at);
    next[1].fn(page.now);
  }
  page.now = end;
}
const real = { setTimeout, clearTimeout, performance };
globalThis.window = { get devicePixelRatio() { return page.ratio; } };
Object.defineProperty(globalThis, "performance", { value: { now: () => page.now }, configurable: true });
globalThis.setTimeout = (fn, ms) => later(page.now + ms, fn);
globalThis.clearTimeout = (id) => page.waiting.delete(id);
globalThis.requestAnimationFrame = (fn) => {
  page.asked += 1;
  const step = 1000 / page.hz;
  const before = Math.floor(page.now / step + 1e-6) * step;
  if (page.eager && page.now - before > 1) return later(page.now + 0.1, () => fn(before));
  return later(before + step, () => fn(page.now));
};
globalThis.cancelAnimationFrame = (id) => page.waiting.delete(id);

// A graphics card that takes everything and counts what reaches its canvas.
const COUNTED = ["Texture", "Framebuffer", "Program", "Buffer", "VertexArray"];
class Sheet {
  static all = [];
  constructor(width, height) {
    Object.assign(this, { width, height, heard: {}, passes: 0, sprites: [], shares: [], sent: {}, alive: Object.fromEntries(COUNTED.map((k) => [k, 0])) });
    if (width === 1) Sheet.last = this;
    Sheet.all.push(this);
  }
  addEventListener(name, fn) { this.heard[name] = fn; }
  removeEventListener(name) { delete this.heard[name]; }
  transferToImageBitmap() { if (page.down) throw new Error("ImageBitmap construction failed"); return { by: this.kind, width: this.width, height: this.height, close() {} }; }
  // How often each call was made.
  calls = {};
  strips = [];
  frames = [];
  getContext(kind, how = {}) {
    if (kind === "webgl2" && (!page.webgl || (page.soft && how.failIfMajorPerformanceCaveat))) return null;
    this.kind = kind;
    const known = {
      canvas: this,
      drawArrays: () => { this.passes += 1; },
      drawArraysInstanced: (mode, from, corners, count) => { this.sprites.push(count); page.now += page.slow; },
      // What each shader asks to be told, and what it was told last.
      // (What's only for the fish that are painted closer isn't asked by the others' shader.)
      shaderSource: (s, full) => {
        const text = full.includes("#define FINE\n") ? full : full.replace(/^#ifdef FINE\n[^]*?^#(?:else|endif)$/gm, "");
        s.asks = [...text.matchAll(/^uniform \w+ (\w+)(\[)?/gm)].map((m) => m[1] + (m[2] ? "[0]" : ""));
      },
      attachShader: (p, s) => { p.asks = [...(p.asks || []), ...(s.asks || [])]; },
      getActiveUniform: (p, i) => ({ name: p.asks[i] }),
      getUniformLocation: (p, name) => name.replace("[0]", ""),
      getExtension: (name) => (page.parallel && name === "KHR_parallel_shader_compile" ? { COMPLETION_STATUS_KHR: "COMPLETION_STATUS_KHR" } : null),
      getProgramParameter: (p, what) => {
        if (what === "COMPLETION_STATUS_KHR") return page.made;
        // (Asked before it's made, the browser stands still until it is.)
        if (what === "LINK_STATUS") { if (!page.made) this.waited = true; return !page.broken; }
        return what === "ACTIVE_UNIFORMS" ? (p.asks || []).length : 0;
      },
      bufferData: () => { this.calls.bufferData = (this.calls.bufferData || 0) + 1; },
      // A picture's strips: which rows, how wide, and when.
      texStorage2D: (to, levels, format, w, h) => { this.made = [w, h]; },
      // (Or a clip's frame, all of it: kept apart, by how far on in the clip it is.)
      texSubImage2D: (to, level, x, y, w, h, format, type, from) => {
        if (!(from instanceof Video)) this.strips.push([x, y, w, h, page.now]);
        else if (page.refused) throw new Error("the frame can't be had");
        else this.frames.push([w, h, from.currentTime]);
      },
      // How much of what's drawn next goes over what's there.
      blendColor: (r, g, b, a) => { this.shares.push(a); },
      getProgramInfoLog: () => "no good",
      getAttachedShaders: () => [],
      isContextLost: () => page.lost,
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    };
    for (const k of COUNTED) {
      known[`create${k}`] = () => { this.alive[k] += 1; this.calls[k] = (this.calls[k] || 0) + 1; return {}; };
      known[`delete${k}`] = (x) => { if (x) this.alive[k] -= 1; };
    }
    // (An array handed over is filled anew for the next frame: what's kept is a copy.)
    const tell = (at, ...v) => { this.sent[at] = typeof v[0] === "number" ? v : [...v[0]].slice(v[1] || 0, v[2] ? v[1] + v[2] : undefined); };
    return new Proxy(known, { get: (t, k) => (k in t ? t[k] : /^uniform\d/.test(String(k)) ? tell : /^[A-Z_0-9]+$/.test(String(k)) ? k : () => ({})), set: () => true });
  }
}
// A clip's player. It loads when it's told to (page.videos, come()), and while it plays it has a new
// frame 30 times a second of its own time, and says so to whoever asked since the last.
class Video {
  constructor() {
    Object.assign(this, { paused: true, playbackRate: 1, currentTime: 0, readyState: 0, heard: {}, plays: 0, asked: new Map(), due: 0 });
    page.videos.push(this);
  }
  addEventListener(name, fn) { this.heard[name] = fn; }
  removeAttribute(name) { delete this[name]; }
  load() { this.readyState = 0; }
  get videoWidth() { return this.readyState ? 2560 : 0; }
  get videoHeight() { return this.readyState ? 1440 : 0; }
  come() { this.readyState = 4; this.go(); }
  go() { if (!this.paused && this.readyState && !this.due) this.due = later(page.now + 1000 / 30 / this.playbackRate, () => this.frame()); }
  frame() {
    this.due = 0;
    this.currentTime += 1 / 30;
    this.go();
    const asked = [...this.asked.values()];
    this.asked.clear();
    for (const fn of asked) fn(page.now);
  }
  play() {
    this.plays += 1;
    this.paused = false;
    this.go();
    return page.unplayed ? Promise.reject(Object.assign(new Error("no"), { name: page.unplayed })) : Promise.resolve();
  }
  pause() {
    this.paused = true;
    page.waiting.delete(this.due);
    this.due = 0;
  }
  get requestVideoFrameCallback() { return page.silent ? undefined : (fn) => { this.asked.set(++page.id, fn); return page.id; }; }
  cancelVideoFrameCallback(id) { this.asked.delete(id); }
}
globalThis.document = { createElement: (tag) => (assert.equal(tag, "video"), new Video()) };
const CAN = { supported: true, smooth: true, powerEfficient: true };
Object.defineProperty(globalThis, "navigator", { value: { get mediaCapabilities() { return page.decodes && { decodingInfo: async (what) => { page.wanted = what; await page.thinks; return { ...CAN, ...page.decodes }; } }; } }, configurable: true });
globalThis.OffscreenCanvas = Sheet;
// Pictures come when they're told to: an artwork's strips (the last has 16 rows less), a clip's
// still, or, in any other file, one of 1000 x 2000.
globalThis.Image = class {
  constructor() { page.images.push(this); }
  get naturalWidth() { return this.src.startsWith("art/atreia/") ? 2560 : this.src.startsWith("art/") ? 3840 : 1000; }
  get naturalHeight() { return this.src.startsWith("art/atreia/") ? 1440 : !this.src.startsWith("art/") ? 2000 : this.src.endsWith("-3.jpg") ? 528 : 544; }
};
console.warn = () => {};

function canvas(width = 1280, height = 780) {
  const shown = [];
  return {
    width: 300,
    height: 150,
    shown,
    box: { width, height },
    getBoundingClientRect() { return this.box; },
    getContext: (kind) => (assert.equal(kind, "bitmaprenderer"), { transferFromImageBitmap: (b) => shown.push(b) }),
  };
}
function fresh(set = {}) {
  page.waiting.clear();
  Sheet.all = [];
  Object.assign(page, { now: 5000, hz: 60, eager: false, asked: 0, ratio: 1, webgl: true, soft: false, down: false, slow: 0, broken: false, parallel: false, made: true, lost: false, images: [], videos: [], decodes: {}, wanted: null, thinks: null, silent: false, refused: false, unplayed: "" }, set);
}

const Scene = require("../ui/scene.js");
const {
  settle, presetOf, pictureOf, patternOf, paletteOf, accentsOf, lift, plainStops, ditherLevel, sizesFor, pacer,
  cover, sprites, lightAt, currentTurns, hazeDiscs, emberShapes, koiPond,
  FIELDS, GENERATED, PICTURES, DEFAULTS, BAYER, SPRITE, MOST_SPRITES,
} = Scene.parts;
const choose = (change) => settle(change, DEFAULTS);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
const light = (hex) => [1, 3, 5].reduce((sum, i, k) => sum + (parseInt(hex.slice(i, i + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][k], 0);

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("one global, with the scenes, and all the Themes page needs of them", () => {
  assert.deepEqual(Object.keys(window), ["devicePixelRatio", "GCScene"]);
  const list = window.GCScene.list();
  const family = (kind) => list.filter((s) => s.kind === kind).map((s) => (s.presets ? `${s.name}: ${s.presets.map((p) => p.name).join(" ")}` : s.name));
  assert.deepEqual(family("artwork"), ["Eclipse", "Bloom", "Glimmer", "Koi maple", "Lantern", "Cranes", "Deer", "Koi lotus", "Peacock", "Tiger", "Wisteria", "Atreia: Daeva Elyos Asmodian"]);
  assert.deepEqual(family("colour"), ["Horizon: Rose Solar Cinder Violet Aurora Tier 1", "Current: Cobalt Jade Orchid Ash", "Pond: Orange koi White koi Golden lotus Black gold Opal Silver moon Slate blossom Trio White scarlet Yin yang"]);
  assert.deepEqual(family("generated"), ["Flare", "Ember", "Refraction", "Daybreak", "Drift", "Maelstrom", "Halo", "Mirror"]);
  assert.equal(list.length, 23, "and no other family");
  assert.equal(new Set(list.map((s) => s.id)).size, 23, "each id once");
  assert.deepEqual(list.filter((s) => s.clip).map((s) => s.id), ["atreia"], "one is a clip");
  const presets = list.flatMap((s) => s.presets || []);
  assert.equal(new Set(presets.map((p) => p.id)).size, 23, "and each preset's, over all the scenes");
  for (const p of [...presets, ...list.filter((s) => !s.presets)]) for (const c of Object.values(p.accents)) assert.match(c, /^#[0-9a-f]{6}$/, p.id);
  for (const p of presets) {
    assert.equal(p.labels.length, p.colours.length, p.id);
    for (const c of p.colours) assert.match(c, /^#[0-9a-f]{6}$/);
    const steps = p.colours.map(light);
    // The background is the darkest, and dark enough for white text.
    assert.equal(Math.min(...steps), steps[4], p.id);
    // (looks.test.mjs holds it to the pages' own limit. The pond's indigo, #001d29, is 0.093.)
    assert.ok(steps[4] < 0.095, p.id);
  }
  // A list that's changed by who asked for it doesn't change the scenes.
  const rose = () => Scene.list().find((s) => s.id === "horizon").presets[0];
  const mine = rose();
  mine.colours[0] = "#ffffff";
  mine.labels[0] = "Changed";
  mine.accents.acc = "#ffffff";
  assert.deepEqual([rose().colours[0], rose().labels[0], rose().accents.acc], ["#dca4ba", "Highlight", "#ee679a"]);
});

test("options: a change keeps the rest, and nonsense is left out", () => {
  const a = settle({ scene: "eclipse", style: "clean" }, DEFAULTS);
  assert.deepEqual([a.scene, a.preset, a.style, a.scale, a.motion], ["eclipse", "rose", "clean", "fine", "full"]);
  const b = settle({ scene: "puddle", preset: "beige", style: "pixel", scale: 2, motion: null, other: 1 }, a);
  assert.deepEqual(b, a);
  assert.deepEqual(settle(undefined, a), a);
  assert.deepEqual(settle({ art: { eclipse: "x.jpg", other: "y.jpg" } }, a).art.eclipse, ["x.jpg"]);
  assert.deepEqual(settle({ art: { eclipse: ["x.jpg", "y.jpg"] } }, a).art.eclipse, ["x.jpg", "y.jpg"]);
  assert.deepEqual(Object.keys(settle({ art: { other: "y.jpg" } }, a).art), Object.keys(PICTURES));
  for (const art of [{}, { eclipse: "" }, { eclipse: [] }, { eclipse: ["x.jpg", 2] }, { eclipse: null }]) {
    assert.deepEqual(settle({ art }, a).art.eclipse, ["art/eclipse-0.jpg", "art/eclipse-1.jpg", "art/eclipse-2.jpg", "art/eclipse-3.jpg"]);
  }
});

test("accents: the picture's own, or the palette's two lightest made light enough", () => {
  assert.deepEqual(accentsOf({ scene: "eclipse" }), { acc: "#b8a8ff", acc2: "#ffb072" });
  for (const p of Scene.list().find((s) => s.id === "horizon").presets) {
    const { acc, acc2 } = accentsOf({ scene: "horizon", preset: p.id });
    assert.ok(light(acc) >= 0.395 && light(acc2) >= 0.595, `${p.id} ${acc} ${acc2}`);
  }
  // Tier 1's are two hues, gold and crystal blue, each a colour of its palette as it is.
  assert.deepEqual(accentsOf({ scene: "horizon", preset: "tier1" }), { acc: "#e9bf55", acc2: "#b9d9ff" });
  // Light enough already: as it is.
  assert.equal(lift("#ee679a", 0.4), "#ee679a");
  assert.notEqual(lift("#be370f", 0.4), "#be370f");
  assert.match(accentsOf({ scene: "none" }).acc, /^#[0-9a-f]{6}$/);
});

test("dither: every step of the pattern once, four levels, the average kept", () => {
  assert.deepEqual([...BAYER].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i));
  const seen = new Set();
  for (let v = 0; v <= 1.0001; v += 0.01) {
    let sum = 0;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const out = ditherLevel(v, x, y);
      seen.add(Math.round(out * 3));
      sum += out;
    }
    near(sum / 16, v, 0.012);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3]);
  assert.equal(ditherLevel(0, 1, 3), 0);
  assert.equal(ditherLevel(1, 0, 0), 1);
  assert.equal(ditherLevel(0.4, 1, 2), ditherLevel(0.4, 5, 6));
});

test("sizes: Clean at the screen's pixels, Dither in whole ones", () => {
  assert.deepEqual(sizesFor(1280, 780, 1, "clean", "chunky"), { W: 1280, H: 780, cell: 1, w: 1280, h: 780, k: 1 });
  // Nothing holds Clean back on a large screen.
  assert.deepEqual(sizesFor(2560, 1400, 2, "clean", "fine"), { W: 5120, H: 2800, cell: 1, w: 5120, h: 2800, k: 2 });
  assert.deepEqual(sizesFor(1280, 780, 1, "dither", "fine"), { W: 1280, H: 780, cell: 2, w: 640, h: 390, k: 0.5 });
  assert.equal(sizesFor(1280, 780, 1, "dither", "medium").w, 427);
  assert.equal(sizesFor(1280, 780, 1, "dither", "chunky").w, 256);
  for (const ratio of [1, 1.25, 1.5, 1.75, 2, 3]) {
    const cells = ["fine", "medium", "chunky"].map((s) => sizesFor(1280, 780, ratio, "dither", s));
    for (const s of cells) {
      assert.equal(s.cell, Math.round(s.cell));
      assert.ok(s.w * s.cell >= s.W && s.h * s.cell >= s.H, "the cells reach the edges");
    }
    assert.ok(cells[0].cell < cells[1].cell && cells[1].cell < cells[2].cell, `three sizes at ${ratio}`);
  }
  // Maximised at 150%: 1706.67 of the page's pixels are 2560 of the screen's.
  assert.equal(sizesFor(1706.65625, 1000, 1.5, "clean", "fine").W, 2560);
});

test("the picture fills the window round the height it's about", () => {
  const f = PICTURES.eclipse.focus;
  for (const [w, h] of [[1280, 780], [2560, 1400], [640, 390], [400, 1200]]) {
    const b = cover(w, h, 1000, 2000, f);
    assert.ok(b.x <= 0 && b.y <= 0 && b.x + b.w >= w - 1e-6 && b.y + b.h >= h - 1e-6);
    near(b.w / b.h, 0.5);
  }
  const b = cover(1280, 780, 1000, 2000, f);
  near(b.y + f * b.h, 390);
  assert.equal(cover(1280, 780, 1000, 2000, 0).y, 0);
  near(cover(1280, 780, 1000, 2000, 1).y, 780 - 2560);
  // The app's own are 16:9: all of one shows on a 16:9 screen, and next to all in the window.
  for (const { focus } of Object.values(PICTURES).filter((p) => !p.clip)) {
    assert.deepEqual(cover(3840, 2160, 3840, 2160, focus), { x: 0, y: 0, w: 3840, h: 2160 });
    const small = cover(1280, 780, 3840, 2160, focus);
    assert.deepEqual([Math.round(small.x), small.y, small.h], [-53, 0, 780]);
    const wide = cover(1920, 1040, 3840, 2160, focus);
    assert.deepEqual([wide.x, wide.w, wide.h], [0, 1920, 1080]);
    assert.ok(wide.y <= 0 && wide.y >= -40);
  }
});

test("a picture that says which part of its width it's about keeps that, where its sides are trimmed", async () => {
  const x = (across, w = 1280, h = 780) => cover(w, h, 3840, 2160, 0.47, across).x;
  const over = (780 * 16) / 9 - 1280;
  near(x(0), 0);
  near(x(1), -over);
  near(x(0.5), -over / 2);
  assert.equal(x(undefined), x(0.5), "without one: the middle");
  near(x(0.49), 640 - 0.49 * (1280 + over));
  // Where none of its width is trimmed there's nothing to choose.
  for (const across of [0, 0.3, 1]) assert.deepEqual([x(across, 1920, 1040), x(across, 3840, 2160)].map(Math.abs), [0, 0]);
  // Deer's left: at the launcher's own size the open menu's edge would be down its face.
  assert.deepEqual(Object.entries(PICTURES).filter(([, p]) => p.across !== undefined).map(([id, p]) => [id, p.across]), [["deer", 0]]);
  // And so it's drawn.
  for (const [scene, left] of [["deer", 0], ["eclipse", -over / 2]]) {
    fresh();
    const e = Scene.create(canvas(), { scene, style: "clean" });
    await arrive();
    near(Sheet.last.sent.uBox[0], left);
    e.destroy();
  }
});

test("the light on the picture is where the picture's is, at any size", () => {
  const pic = { ...PICTURES.eclipse, sparkles: { r: 0.01, alpha: 0.6, at: [[0.6, 0.44]] } };
  const out = new Float32Array((pic.motes.count + 3) * SPRITE);
  const at = (n) => [...out.slice(n * SPRITE, (n + 1) * SPRITE)];
  for (const [w, h, k] of [[1280, 780, 1], [2560, 1400, 1], [640, 390, 0.5]]) {
    const box = cover(w, h, 1000, 2000, pic.focus);
    let glinted = 0;
    for (let t = 20; t < 60; t += 0.7) {
      const n = sprites(pic, box, t, k, h, out);
      assert.ok(n >= 2 && n <= pic.motes.count + 3);
      // The last two are the flare, on the picture's own star.
      for (const f of [at(n - 1), at(n - 2)]) {
        near(f[0], box.x + 0.543 * box.w, 0.01);
        near(f[1], box.y + 0.4775 * box.h, 0.01);
        assert.equal(f[7], 1);
      }
      for (let i = 0; i < n - 2; i++) {
        const s = at(i);
        for (const v of s) assert.ok(Number.isFinite(v));
        assert.ok(Math.max(s[4], s[5], s[6]) <= 1);
        if (s[7] === 1) {
          near(s[0], 0.6 * w, 0.01);
          near(s[1], box.y + 0.44 * box.h, 0.01);
          glinted += 1;
        } else {
          assert.ok(s[1] >= box.y + pic.motes.y0 * box.h - 1 && s[1] <= box.y + pic.motes.y1 * box.h + 1);
        }
      }
    }
    assert.ok(glinted > 5, "it twinkles");
  }
  // In Chunky there are no sparkles.
  const box = cover(256, 156, 1000, 2000, pic.focus);
  for (let t = 20; t < 40; t += 1) {
    const n = sprites(pic, box, t, 0.2, 156, out);
    for (let i = 0; i < n - 2; i++) assert.equal(at(i)[7], 0);
  }
});

test("the plain gradient goes from top to bottom in order", () => {
  for (const opts of [{ scene: "horizon", preset: "aurora" }, { scene: "eclipse" }, { scene: "none" }]) {
    const stops = plainStops(opts);
    assert.equal(stops[0][0], 0);
    assert.equal(stops.at(-1)[0], 1);
    stops.reduce((a, b) => (assert.ok(b[0] >= a[0]), b));
  }
});

test("at most 30 a second, on any screen, asking for no more frames than it draws", () => {
  for (const eager of [false, true]) {
    for (const hz of [60, 75, 120, 144, 165, 240]) {
      fresh({ hz, eager });
      let drawn = 0;
      const p = pacer(() => { drawn += 1; });
      p.start();
      p.start();
      run(10_000);
      assert.ok(drawn <= 301 && drawn >= 285, `${drawn} in 10 s at ${hz} Hz`);
      assert.ok(page.asked <= drawn + 2, `${page.asked} asked for ${drawn} at ${hz} Hz`);
      p.stop();
      assert.equal(page.waiting.size, 0);
    }
  }
  // A slower screen: as fast as it goes.
  fresh({ hz: 24 });
  let drawn = 0;
  const p = pacer(() => { drawn += 1; });
  p.start();
  run(5000);
  assert.ok(drawn >= 118 && drawn <= 121, `${drawn}`);
  p.stop();
});

test("a pause isn't caught up on, and stopping while drawing leaves nothing", () => {
  fresh();
  const times = [];
  const p = pacer((now) => {
    times.push(now);
    // One frame that takes half a second.
    if (times.length === 10) page.now += 500;
    if (times.length === 20) p.stop();
  });
  p.start();
  run(5000);
  assert.equal(times.length, 20);
  assert.equal(page.waiting.size, 0);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  assert.ok(gaps[9] >= 500);
  assert.ok(gaps.slice(10).every((g) => g > 25), gaps.join(" "));
});

test("the engine moves, rests with nothing waiting, and goes on", () => {
  for (const style of ["clean", "dither"]) {
    fresh();
    const c = canvas();
    const e = Scene.create(c, { scene: "horizon", preset: "violet", style, motion: "full" });
    assert.deepEqual([c.width, c.height], [1280, 780]);
    assert.equal(c.shown.length, 1, "a picture at once");
    run(4000);
    let s = e.stats();
    assert.ok(s.running && s.webgl && s.note === "");
    assert.ok(s.frames >= 118 && s.frames <= 122, `${s.frames}`);
    assert.ok(s.fps > 28 && s.fps < 31, `${s.fps}`);
    e.statsReset();
    assert.equal(e.stats().frames, 0);

    e.rest(true);
    assert.equal(page.waiting.size, 0);
    run(10_000);
    s = e.stats();
    assert.deepEqual([s.frames, s.fps, s.running], [0, 0, false]);
    // A change while it rests is drawn once, and leaves nothing waiting.
    e.set({ preset: "aurora" });
    e.resize();
    assert.equal(e.stats().frames, 2);
    assert.equal(page.waiting.size, 0);

    e.rest(false);
    run(1000);
    assert.ok(e.stats().frames > 28);
    e.destroy();
    assert.equal(page.waiting.size, 0);
    e.set({ preset: "rose" });
    e.rest(true);
    e.rest(false);
    assert.equal(page.waiting.size, 0);
  }
});

test("Still draws once for each change and has no loop", () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "horizon", motion: "still" });
  assert.equal(c.shown.length, 1);
  assert.equal(page.waiting.size, 0);
  e.set({ style: "clean" });
  assert.equal(c.shown.length, 2);
  e.rest(true);
  e.rest(false);
  assert.equal(page.waiting.size, 0);
  assert.equal(page.asked, 0);
  assert.equal(e.stats().running, false);
  e.set({ motion: "subtle" });
  assert.equal(e.stats().running, true);
  e.set({ motion: "still" });
  assert.equal(page.waiting.size, 0);
  // No scene: nothing to move either, and one pixel is enough.
  e.set({ scene: "none", motion: "full" });
  assert.deepEqual([page.waiting.size, c.width, c.height], [0, 1, 1]);
});

test("in the middle of the loop a change waits for its next frame; another scene or size doesn't", () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "horizon", preset: "rose", motion: "full" });
  run(1000);
  e.statsReset();
  // A colour dragged in its picker, 144 times a second.
  for (let i = 0; i < 144; i += 1) {
    e.set({ colours: { rose: [null, `#1012${(i + 16).toString(16).padStart(2, "0")}`, null, null, null] } });
    run(1000 / 144);
  }
  const { frames } = e.stats();
  assert.ok(frames >= 29 && frames <= 32, `${frames} frames in that second`);
  const drew = (change) => { const before = c.shown.length; change(); return c.shown.length - before; };
  assert.equal(drew(() => e.resize()), 0, "the size it has");
  assert.equal(drew(() => e.set({ scene: "flare" })), 1);
  assert.equal(drew(() => { c.box = { width: 900, height: 700 }; e.resize(); }), 1, "a new size empties the canvas");
  assert.equal(drew(() => e.set({ motion: "still", colours: { rose: null } })), 1, "no next frame to wait for");
  assert.equal(page.waiting.size, 0);
  e.destroy();
});

test("without the graphics card behind it, it's drawn once for each change", () => {
  fresh({ soft: true });
  const c = canvas();
  const e = Scene.create(c, { scene: "horizon", motion: "full" });
  assert.deepEqual([e.stats().webgl, e.stats().soft, e.stats().running, page.waiting.size, c.shown.length], [true, true, false, 0, 1]);
  assert.match(e.stats().note, /stands still/);
  e.set({ preset: "solar" });
  e.set({ scene: "pond" });
  assert.deepEqual([c.shown.length, c.shown.at(-1).by, page.waiting.size], [3, "webgl2", 0]);
  e.destroy();
  fresh();
  assert.equal(Scene.create(canvas(), { scene: "horizon" }).stats().soft, false);
});

test("without it, a picture that takes long is drawn four times a second while a colour is dragged, and once at the end", () => {
  fresh({ soft: true, slow: 25 });
  const c = canvas();
  const e = Scene.create(c, { scene: "pond", style: "clean" });
  const card = Sheet.last;
  const pick = (i) => e.set({ colours: { blaze: [null, `#fe${(i % 256).toString(16).padStart(2, "0")}00`] } });
  run(1000);
  assert.deepEqual([c.shown.length, page.waiting.size], [1, 0]);
  pick(1);
  assert.equal(c.shown.length, 2, "the first at once");
  for (let i = 2; i <= 200; i++) {
    run(10);
    pick(i);
    assert.ok(page.waiting.size <= 1);
  }
  assert.ok(c.shown.length >= 6 && c.shown.length <= 10, `${c.shown.length} in two seconds`);
  run(400);
  assert.equal(page.waiting.size, 0);
  assert.ok(Math.abs(card.sent.uKoi[4] - 200 / 255) < 1e-6, "the last colour picked");
  const { length } = c.shown;
  run(5000);
  assert.equal(c.shown.length, length);
  // Another scene or size doesn't wait, and at rest nothing does.
  pick(3);
  e.set({ preset: "koi" });
  assert.equal(page.waiting.size, 1);
  c.box = { width: 900, height: 700 };
  e.resize();
  assert.deepEqual([page.waiting.size, c.shown.at(-1).width], [0, 900]);
  pick(4);
  assert.equal(page.waiting.size, 1);
  e.rest(true);
  assert.equal(page.waiting.size, 0);
  const before = c.shown.length;
  pick(5);
  assert.deepEqual([c.shown.length - before, page.waiting.size], [1, 0]);
  e.rest(false);
  run(1000);
  assert.equal(page.waiting.size, 0);
  pick(6);
  pick(7);
  e.destroy();
  assert.equal(page.waiting.size, 0);
});

test("a canvas with no size waits for one", () => {
  fresh();
  const c = canvas(0, 0);
  const e = Scene.create(c, { scene: "horizon" });
  assert.deepEqual([page.waiting.size, c.shown.length], [0, 0]);
  c.box = { width: 640, height: 390 };
  page.ratio = 1.5;
  e.resize();
  assert.deepEqual([c.width, c.height, e.stats().running], [960, 585, true]);
  e.destroy();
});

const settled = () => new Promise((r) => real.setTimeout(r, 0));
// What was asked for comes, and goes onto the graphics card a strip a turn; and a clip, if there's one.
async function arrive(images = page.images) {
  for (const i of images.splice(0)) i.onload();
  for (let n = 0; n < 5; n++) {
    await settled();
    run(0);
  }
  if (page.videos.length && page.videos.at(-1).src) page.videos.at(-1).come();
}

test("the picture: dark until it's there, then it moves; the latest choice counts", async () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "eclipse", art: { eclipse: "some/picture.jpg" } });
  const sheet = Sheet.last;
  assert.deepEqual(page.images.map((i) => i.src), ["some/picture.jpg"]);
  assert.equal(page.waiting.size, 0);
  await arrive();
  assert.deepEqual(sheet.strips.map((s) => s.slice(0, 4)), [[0, 0, 1000, 2000]]);
  assert.equal(e.stats().running, true);
  run(500);
  assert.ok(sheet.sprites.length > 10 && sheet.sprites.every((n) => n >= 2 && n <= 20));
  e.destroy();

  // Chosen and left again before it came: it changes nothing.
  fresh();
  const f = Scene.create(canvas(), { scene: "eclipse", motion: "still" });
  f.set({ scene: "horizon" });
  const drawn = f.stats().frames;
  await arrive();
  assert.equal(f.stats().frames, drawn);

  // While it rests: one frame when it comes, and nothing left waiting.
  fresh();
  const g = Scene.create(canvas(), { scene: "eclipse" });
  g.rest(true);
  await arrive();
  assert.deepEqual([g.stats().frames, page.waiting.size], [2, 0]);

  // It can't be had: said so, and nothing runs for it.
  fresh();
  const h = Scene.create(canvas(), { scene: "eclipse" });
  page.images[0].onerror();
  await settled();
  assert.deepEqual([h.stats().note, h.stats().running], ["the picture didn't load", false]);
  h.set({ scene: "horizon" });
  assert.deepEqual([h.stats().note, h.stats().running], ["", true]);
  h.destroy();
});

test("a picture goes onto the card a strip a turn, whole, and is kept while it's the scene", async () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "eclipse", style: "clean", motion: "still" });
  const card = Sheet.last;
  assert.deepEqual(page.images.map((i) => i.src), [0, 1, 2, 3].map((n) => `art/eclipse-${n}.jpg`));
  for (const i of page.images.splice(0)) i.onload();
  for (let turn = 1; turn <= 4; turn++) {
    await settled();
    assert.equal(card.strips.length, turn, "one a turn, or the page is held up");
    run(0);
  }
  await settled();
  assert.deepEqual(card.strips.map((s) => s.slice(0, 4)), [[0, 0, 3840, 544], [0, 544, 3840, 544], [0, 1088, 3840, 544], [0, 1632, 3840, 528]]);
  assert.equal(card.strips.at(-1)[1] + card.strips.at(-1)[3], 2160);
  assert.equal(card.alive.Texture, 2, "it and what's fitted to the window");
  // Another size of the window: fitted again from the one that's kept.
  const passes = card.passes;
  page.ratio = 2;
  e.resize();
  assert.deepEqual([card.strips.length, page.images.length, card.passes - passes, card.alive.Texture], [4, 0, 2, 2]);
  e.set({ scene: "horizon" });
  assert.equal(card.alive.Texture, 0, "and let go with the scene");
  e.destroy();
});

test("a picture that's no longer wanted stops half way and leaves nothing on the card", async () => {
  // Another scene, another picture, the engine ended, the card lost.
  const ways = { scene: (e) => e.set({ scene: "horizon" }), picture: (e) => e.set({ scene: "bloom" }), end: (e) => e.destroy(), card: () => { page.lost = true; } };
  for (const [way, go] of Object.entries(ways)) {
    fresh();
    const e = Scene.create(canvas(), { scene: "eclipse", style: "clean", motion: "still" });
    const card = Sheet.last;
    for (const i of page.images.splice(0)) i.onload();
    await settled();
    run(0);
    await settled();
    assert.equal(card.strips.length, 2, way);
    const { frames } = e.stats();
    go(e);
    const after = e.stats().frames;
    for (let n = 0; n < 4; n++) {
      run(0);
      await settled();
    }
    assert.deepEqual([card.strips.length, card.alive.Texture, page.waiting.size], [2, 0, 0], way);
    assert.equal(e.stats().frames, after, way);
    assert.equal(after - frames, way === "scene" ? 1 : 0, way);
    assert.equal(Sheet.all.filter((s) => s.kind === "2d" && s.width > 1).length, 0, way);
    // The one chosen instead comes whole.
    if (way === "picture") {
      await arrive();
      assert.deepEqual([card.strips.length, card.alive.Texture, e.stats().frames - after], [6, 2, 1]);
    }
    e.destroy();
  }
});

test("until the picture is there the scene before it stays, and nothing runs", async () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "horizon" });
  run(500);
  const shown = c.shown.length;
  e.set({ scene: "eclipse" });
  run(1000);
  e.set({ style: "clean" });
  assert.deepEqual([c.shown.length, e.stats().running, page.waiting.size], [shown, false, 0], "no flash of the dark");
  await arrive();
  assert.deepEqual([c.shown.length, e.stats().running], [shown + 1, true]);
  // And so from one picture to the next.
  run(500);
  const before = c.shown.length;
  e.set({ scene: "koimaple" });
  run(1000);
  assert.equal(c.shown.length, before);
  await arrive();
  assert.equal(c.shown.length, before + 1);
  // One that can't be had doesn't leave the last one standing there.
  e.set({ scene: "bloom" });
  const last = c.shown.length;
  page.images[2].onerror();
  await settled();
  assert.deepEqual([c.shown.length, e.stats().note, e.stats().running], [last + 1, "the picture didn't load", false]);
  // A canvas that's emptied meanwhile (another size) isn't left empty.
  e.set({ scene: "eclipse" });
  c.box = { width: 1920, height: 1040 };
  e.resize();
  assert.equal(c.shown.length, last + 2);
  e.destroy();
});

test("an artwork's shaders are made while its picture loads, and nobody waits for them", async () => {
  for (const [style, programs] of [["clean", 3], ["dither", 4]]) {
    fresh({ parallel: true, made: false });
    const c = canvas();
    const e = Scene.create(c, { scene: "none" });
    const card = theCard();
    const shown = c.shown.length;
    e.set({ scene: "eclipse", style });
    assert.equal(card.calls.Program, programs, "handed over with the choice");
    await arrive();
    run(400);
    // (From the one pixel of "none" to the window's size: the dark, once.)
    assert.deepEqual([c.shown.length - shown, e.stats().running, !!card.waited], [1, false, false]);
    page.made = true;
    run(100);
    assert.ok(e.stats().running && c.shown.length > shown + 1);
    assert.ok(!card.waited);
    e.destroy();
  }
  // At rest nobody looks again until it's over.
  fresh({ parallel: true, made: false });
  const e = Scene.create(canvas(), { scene: "eclipse" });
  e.rest(true);
  await arrive();
  assert.equal(page.waiting.size, 0);
  page.made = true;
  e.rest(false);
  assert.equal(e.stats().running, true);
  e.destroy();
});

test("the picture is asked for again when the graphics card comes back, and never without one", async () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "eclipse" });
  const card = Sheet.last;
  await arrive();
  assert.equal(page.images.length, 0);
  const lose = () => {
    page.lost = true;
    card.heard.webglcontextlost({ preventDefault() {} });
  };
  lose();
  page.lost = false;
  card.heard.webglcontextrestored();
  assert.deepEqual(page.images.map((i) => i.src), [0, 1, 2, 3].map((n) => `art/eclipse-${n}.jpg`), "the same one");
  await arrive();
  assert.equal(c.shown.at(-1).by, "webgl2");
  // Another chosen meanwhile.
  lose();
  e.set({ scene: "lantern" });
  assert.deepEqual([page.images.length, c.shown.at(-1).by], [0, "2d"], "nothing to put it on");
  page.lost = false;
  card.heard.webglcontextrestored();
  assert.deepEqual(page.images.map((i) => i.src), [0, 1, 2, 3].map((n) => `art/lantern-${n}.jpg`));
  await arrive();
  assert.deepEqual([e.stats().running, e.stats().note, c.shown.at(-1).by], [true, "", "webgl2"]);
  e.destroy();

  fresh({ webgl: false });
  const f = Scene.create(canvas(), { scene: "eclipse" });
  f.set({ scene: "koimaple" });
  assert.equal(page.images.length, 0);
  assert.ok(f.stats().note);
  f.destroy();
});

test("no graphics card, or one that drops out: the plain gradient, and no loop", () => {
  fresh({ webgl: false });
  let c = canvas();
  let e = Scene.create(c, { scene: "horizon" });
  assert.deepEqual([e.stats().webgl, e.stats().running, page.waiting.size], [false, false, 0]);
  assert.ok(e.stats().note);
  assert.equal(c.shown.at(-1).by, "2d");
  e.set({ preset: "solar" });
  assert.equal(c.shown.length, 2);

  fresh();
  c = canvas();
  e = Scene.create(c, { scene: "horizon" });
  const sheet = Sheet.last;
  run(500);
  assert.equal(c.shown.at(-1).by, "webgl2");
  let held = false;
  sheet.heard.webglcontextlost({ preventDefault: () => { held = true; } });
  assert.ok(held, "or the browser never gives it back");
  assert.equal(c.shown.at(-1).by, "2d");
  assert.deepEqual([e.stats().webgl, e.stats().running, page.waiting.size], [false, false, 0]);
  assert.ok(e.stats().note);
  e.rest(true);
  sheet.heard.webglcontextrestored();
  assert.deepEqual([e.stats().webgl, e.stats().running, e.stats().note], [true, false, ""]);
  assert.equal(c.shown.at(-1).by, "webgl2");
  e.rest(false);
  assert.equal(e.stats().running, true);
  e.destroy();

  // The browser's whole graphics process gone: nothing can be handed over, not the gradient
  // either. The canvas is emptied, what's asked of it meanwhile fails nobody, and it's back.
  fresh();
  c = canvas();
  e = Scene.create(c, { scene: "horizon" });
  const lost = Sheet.last;
  page.down = true;
  lost.heard.webglcontextlost({ preventDefault() {} });
  e.set({ preset: "solar" });
  assert.deepEqual([c.shown.at(-1), e.stats().running], [null, false]);
  page.down = false;
  lost.heard.webglcontextrestored();
  assert.deepEqual([c.shown.at(-1).by, e.stats().running], ["webgl2", true]);
  e.destroy();

  fresh({ broken: true });
  c = canvas();
  e = Scene.create(c, { scene: "horizon" });
  assert.deepEqual([e.stats().webgl, e.stats().running, page.waiting.size, c.shown.at(-1).by], [false, false, 0, "2d"]);
});

// --- Current and Haze -------------------------------------------------------------------

test("Current in the list: its four presets, with Ash drawn as Haze", () => {
  const current = Scene.list().find((s) => s.id === "current");
  assert.equal(current.name, "Current");
  assert.equal(current.kind, "colour");
  assert.deepEqual(current.presets.map((p) => [p.id, p.name, p.pattern]), [
    ["cobalt", "Cobalt", "current"], ["jade", "Jade", "current"], ["orchid", "Orchid", "current"], ["ash", "Ash", "haze"],
  ]);
  assert.deepEqual(current.presets.map((p) => p.colours.join(" ")), [
    "#73a5fb #1248d9 #042587 #010e3a #010825",
    "#bcf4e4 #6ddebe #0f846e #043d37 #021714",
    "#8529b0 #511676 #210935 #0e0318 #05020c",
    "#f6eee7 #d23a22 #655452 #412c29 #0f0b0b",
  ]);
  assert.deepEqual(current.presets[0].labels, ["Highlight", "Bright", "Mid", "Deep", "Base"]);
  assert.deepEqual(current.presets[3].labels, ["Glow", "Accent", "Cloud", "Shade", "Base"]);
  assert.deepEqual(Scene.list().find((s) => s.id === "horizon").presets[0].labels, current.presets[0].labels);
  // The list is a copy: changing it changes nothing here.
  current.presets[0].colours[0] = "#000000";
  assert.equal(paletteOf(choose({ scene: "current", preset: "cobalt" }))[0], "#73a5fb");
});

test("which preset and which shader", () => {
  assert.equal(presetOf(choose({ scene: "current" })).id, "cobalt");
  assert.equal(presetOf(choose({ scene: "horizon", preset: "jade" })).id, "rose");
  assert.equal(presetOf(choose({ scene: "eclipse" })), null);
  assert.equal(patternOf(choose({ scene: "current", preset: "orchid" })), "current");
  assert.equal(patternOf(choose({ scene: "current", preset: "ash" })), "haze");
  assert.equal(patternOf(choose({ scene: "horizon" })), "horizon");
  assert.equal(patternOf(choose({ scene: "none" })), "none");
  assert.equal(paletteOf(choose({ scene: "eclipse" })), null);
  for (const id of ["horizon", "current", "haze"]) assert.ok(FIELDS[id].shader.startsWith("#version 300 es"), id);
  assert.equal(choose({ scene: "current", preset: "beige" }).preset, DEFAULTS.preset);
});

test("Current's accents are the design's", () => {
  const accents = (preset, colours) => Object.values(accentsOf(choose({ scene: "current", preset, colours }))).join(" ");
  assert.equal(accents("cobalt"), "#5078e3 #73a5fb");
  assert.equal(accents("jade"), "#6ddebe #bcf4e4");
  assert.equal(accents("orchid"), "#906ba8 #bc8ad4");
  assert.equal(accents("ash"), "#d85641 #f6eee7");
});

test("picked colours: kept for each preset, and gone again with null", () => {
  let o = choose({ scene: "current", preset: "jade", colours: { jade: [null, "#FF8800", "red", "#12345", undefined], cobalt: ["#ffffff"], beige: ["#ffffff"] } });
  assert.deepEqual(o.colours, { jade: [null, "#ff8800", null, null, null], cobalt: ["#ffffff", null, null, null, null] });
  assert.deepEqual(paletteOf(o), ["#bcf4e4", "#ff8800", "#0f846e", "#043d37", "#021714"]);
  assert.equal(accentsOf(o).acc, "#ff8800");
  assert.deepEqual(settle({ style: "clean" }, o).colours, o.colours);
  assert.deepEqual(settle({ colours: { jade: "red" } }, o).colours, o.colours);
  o = settle({ colours: { jade: null } }, o);
  assert.deepEqual(Object.keys(o.colours), ["cobalt"]);
  assert.equal(paletteOf(o)[1], "#6ddebe");
  assert.deepEqual(settle({ colours: { cobalt: [null, null, null, null, null] } }, o).colours, {});
  assert.deepEqual(DEFAULTS.colours, {}, "the defaults were changed");
  o = choose({ scene: "horizon", preset: "rose", colours: { rose: [null, null, null, null, "#101010"] } });
  assert.equal(paletteOf(o)[4], "#101010");
});

test("Current's waves stay within a turn, however long it has run", () => {
  for (const t of [0, 20, 1e6]) {
    [0.143, 0.176, 0.209, 0.09].forEach((speed, i) => {
      const turn = currentTurns(t)[i];
      assert.ok(turn >= 0 && turn < 2 * Math.PI);
      assert.ok(Math.abs(Math.sin(turn) - Math.sin(t * speed)) < 1e-6);
    });
  }
});

test("Haze's clouds go with the window's shape and never leave it", () => {
  for (let t = 0; t < 2000; t += 7) {
    const narrow = hazeDiscs(1, t);
    const wide = hazeDiscs(2, t);
    assert.equal(wide.length, 16);
    for (let i = 0; i < 16; i += 4) {
      assert.equal(wide[i], narrow[i] * 2);
      assert.ok(wide[i] > 0 && wide[i] < 2 && wide[i + 1] > 0 && wide[i + 1] - wide[i + 2] < 1, `cloud ${i / 4} at ${t}`);
    }
  }
});

test("Current's and Haze's plain gradients, in picked colours too", () => {
  for (const preset of ["cobalt", "ash"]) {
    const stops = plainStops(choose({ scene: "current", preset, colours: { [preset]: [null, null, null, null, "#010203"] } }));
    assert.equal(stops[0][0], 0);
    assert.deepEqual(stops.at(-1), [1, "#010203"]);
    assert.ok(stops.every(([at], i) => !i || at > stops[i - 1][0]));
  }
});

test("Current and Haze move, rest and stand still as Horizon does", () => {
  for (const preset of ["cobalt", "ash"]) {
    for (const style of ["clean", "dither"]) {
      fresh();
      const e = Scene.create(canvas(), { scene: "current", preset, style, motion: "full" });
      run(4000);
      assert.ok(e.stats().running && e.stats().frames >= 118 && e.stats().frames <= 122, `${e.stats().frames}`);
      e.rest(true);
      assert.equal(page.waiting.size, 0);
      e.statsReset();
      // A colour picked while it rests is drawn once.
      e.set({ colours: { [preset]: [null, "#ff8800", null, null, null] } });
      assert.deepEqual([e.stats().frames, page.waiting.size, e.accents().acc], [1, 0, "#ff8800"]);
      e.rest(false);
      assert.equal(e.stats().running, true);
      e.set({ motion: "still" });
      assert.deepEqual([e.stats().running, page.waiting.size], [false, 0]);
      e.destroy();
    }
  }
});

// --- the artworks -----------------------------------------------------------------------

test("the artworks: each has its picture in the app, its accents and its plain colours", () => {
  const accents = {
    eclipse: ["#b8a8ff", "#ffb072"], bloom: ["#9db4ff", "#ffc8a0"], glimmer: ["#8ab8ee", "#ffac8c"],
    koimaple: ["#ff9f52", "#9bd9d3"], lantern: ["#ffb15c", "#a5dfd0"],
    cranes: ["#e8b878", "#f3dfc4"], deer: ["#f28c30", "#f1dcb4"], koilotus: ["#66c7c0", "#f0cf94"],
    peacock: ["#e0c474", "#a9dcbd"], tiger: ["#d9b27c", "#efe3cf"], wisteria: ["#cda6f2", "#f2c58a"],
  };
  // The size a JPEG's header says it has.
  const sizeOf = (file) => {
    for (let i = 2; i < file.length; i += 2 + file.readUInt16BE(i + 2)) if (file[i + 1] === 0xc0) return [file.readUInt16BE(i + 7), file.readUInt16BE(i + 5)];
    return null;
  };
  assert.deepEqual(Object.keys(PICTURES), [...Object.keys(accents), "atreia"]);
  for (const [id, pic] of Object.entries(PICTURES).filter(([, p]) => !p.clip)) {
    assert.ok(Scene.list().some((s) => s.id === id && s.kind === "artwork"), id);
    assert.equal(settle({ scene: id }, DEFAULTS).scene, id);
    assert.deepEqual(Object.values(accentsOf({ scene: id })), accents[id]);
    // Its strips, one below the other, are 3840 x 2160. (A cut that isn't on a block of 8 rows
    // would show: the pixels beside it are others than in the whole picture.)
    const strips = DEFAULTS.art[id].map((name) => {
      const file = readFileSync(new URL(`../ui/${name}`, import.meta.url));
      assert.deepEqual([...file.subarray(0, 3)], [0xff, 0xd8, 0xff], `${name} is a JPEG`);
      return sizeOf(file);
    });
    assert.deepEqual(strips, [[3840, 544], [3840, 544], [3840, 544], [3840, 528]], id);
    assert.deepEqual(sizeOf(readFileSync(new URL(`../ui/art/tiles/${id}.jpg`, import.meta.url))), [256, 144], `${id}'s small copy`);
    assert.ok(pic.focus > 0 && pic.focus < 1);
    assert.equal(pic.plain.length, 5);
    for (const c of pic.plain) assert.match(c, /^#[0-9a-f]{6}$/);
    const stops = plainStops({ scene: id });
    assert.ok(light(stops[0][1]) < 0.08 && light(stops.at(-1)[1]) < 0.08, `${id}: dark where the text is`);
  }
});

test("Atreia: a clip and its still in the app, and each preset's view of the one picture", () => {
  const ui = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url));
  const { still, clip } = PICTURES.atreia;
  assert.deepEqual([still, clip.file, DEFAULTS.art.atreia], ["art/atreia/atreia.jpg", "art/atreia/atreia.webm", [still]]);
  // (Matroska's first four bytes; and a file as large as an artwork's, not as the first clip was.)
  assert.deepEqual([...ui(clip.file).subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
  assert.ok(ui(clip.file).length < 4e6);
  const sizeOf = (file) => {
    for (let i = 2; i < file.length; i += 2 + file.readUInt16BE(i + 2)) if ([0xc0, 0xc2].includes(file[i + 1])) return [file.readUInt16BE(i + 7), file.readUInt16BE(i + 5)];
    return null;
  };
  assert.deepEqual(sizeOf(ui(still)), [clip.width, clip.height], "the still is as large as the clip, or it'd jump as that starts");
  assert.ok(!ui(still).includes("prompt"), "nothing in the still but the picture");
  for (const name of ["tile", "tile-daeva", "tile-elyos", "tile-asmodian"]) assert.deepEqual(sizeOf(ui(`art/atreia/${name}.jpg`)), [256, 144], name);
  const atreia = Scene.list().find((s) => s.id === "atreia");
  assert.deepEqual(atreia.presets.map((p) => [p.id, p.accents.acc, p.accents.acc2]), [["daeva", "#e6e4ef", "#bcd3ff"], ["elyos", "#eedba8", "#9deef0"], ["asmodian", "#b08cff", "#ffb8ee"]]);
  // The first is what the scene has before one's picked.
  assert.deepEqual(pictureOf({ scene: "atreia", preset: "rose" }), pictureOf({ scene: "atreia", preset: "daeva" }));
  // The Elyos' is turned round, and nothing else is.
  const views = atreia.presets.map((p) => pictureOf({ scene: "atreia", preset: p.id }));
  assert.deepEqual(views.map((v) => !!v.mirror), [false, true, false]);
  assert.ok(!Object.values(PICTURES).some((p) => p.mirror || p.zoom));
  for (const [i, v] of views.entries()) {
    assert.equal(v.plain.length, 5);
    const stops = plainStops({ scene: "atreia", preset: atreia.presets[i].id });
    assert.ok(light(stops[0][1]) < 0.08 && light(stops.at(-1)[1]) < 0.08, "dark where the text is");
    for (const [w, h] of [[1280, 780], [1920, 1040], [2560, 1440], [3440, 1440], [900, 1400]]) {
      const b = cover(w, h, 2560, 1440, v.focus, v.across, v.zoom, v.top);
      assert.deepEqual(b, cover(w, h, 2560, 1440, v.focus, v.across, v.zoom), "a window has it about the middle");
      near(b.w / b.h, 16 / 9);
      if (i) near(b.x + b.w, w, 1e-6);
      assert.ok(b.x <= 0 && b.x + b.w >= w - 1e-6 && b.y <= 0 && b.y + b.h >= h - 1e-6 && b.w >= w * v.zoom - 1e-6, "it fills the window, a faction's with its right edge on the window's");
      // Her head (a third down the picture, at its middle in height) is in it.
      assert.ok(b.y + 0.2 * b.h > 0 && b.y + 0.42 * b.h < h * 0.75, `${w} x ${h}`);
    }
    // And in the Themes page's two small ones, as flat as they get in a large window (their sizes at
    // 1280, 1920 and 2560 wide), and in a window twice as wide as a screen: from the hair to the chin.
    for (const [w, h] of [[216, 76], [376, 76], [536, 76], [5120, 1440]]) {
      const b = cover(w, h, 2560, 1440, v.focus, v.across, v.zoom, v.top);
      assert.ok(b.y + 0.21 * b.h >= 0 && b.y + 0.37 * b.h <= h, `heads in ${w} x ${h}`);
    }
  }
  // Daeva's is both women, from her silver hair (0.345 of the way across) to the dark one's (0.68), right of
  // the open menu in every window from the launcher's smallest to a screen's half stood on end.
  const [both] = views;
  for (const [w, h] of [[1280, 780], [1920, 1040], [1920, 1080], [2560, 1440], [3440, 1440], [1280, 1100], [1280, 1440]]) {
    const b = cover(w, h, 2560, 1440, both.focus, both.across, both.zoom, both.top);
    assert.ok(b.x + 0.345 * b.w > 224 && b.x + 0.68 * b.w < w, `both in ${w} x ${h}`);
  }
  assert.equal(cover(1280, 780, 2560, 1440, both.focus, both.across, both.zoom).x, 0, "at the smallest, its left edge on the window's");
  assert.equal(pictureOf({ scene: "eclipse" }), PICTURES.eclipse);
  assert.equal(pictureOf({ scene: "horizon", preset: "rose" }), undefined);
});

test("each artwork has only the light it's to have, and there's room for it", () => {
  const out = new Float32Array(MOST_SPRITES * SPRITE);
  for (const [id, pic] of Object.entries(PICTURES)) {
    const box = cover(1280, 780, 3840, 2160, pic.focus);
    const flare = pic.flare ? 2 : 0;
    const at = pic.sparkles ? pic.sparkles.at : [];
    const lit = new Set();
    let motes = 0;
    for (let t = 20; t < 100; t += 0.3) {
      const n = sprites(pic, box, t, 1, 780, out);
      for (let i = 0; i < n; i++) {
        const s = out.slice(i * SPRITE, (i + 1) * SPRITE);
        assert.ok(s.every(Number.isFinite), id);
        if (s[7] !== 1) motes += 1;
        else if (i < n - flare) lit.add(at.findIndex(([x, y]) => Math.hypot(s[0] - box.x - x * box.w, s[1] - box.y - y * box.h) < 0.01));
      }
    }
    assert.equal(motes > 0, !!pic.motes, `${id}: motes`);
    // Every place it names twinkles sooner or later, and no other does.
    assert.deepEqual([...lit].sort((a, b) => a - b), at.map((_, i) => i), `${id}: sparkles`);
    for (const v of at.flat()) assert.ok(v > 0 && v < 1, `${id}: a place in the picture`);
    // Without those, nothing but the flare where there's one.
    const bare = sprites({ ...pic, motes: null, sparkles: null }, box, 30, 1, 780, out);
    assert.equal(bare, flare, `${id}: flare`);
  }
  assert.deepEqual(Object.keys(PICTURES).filter((id) => !PICTURES[id].sparkles), ["eclipse", "koimaple", "lantern", "cranes", "peacock", "tiger", "wisteria", "atreia"], "a star on a koi's nose, a lantern's edge or a painted feather looks wrong");
  // The painted ones stand still: no part of the picture itself is moved.
  assert.deepEqual(Object.keys(PICTURES).filter((id) => ["ripple", "sway", "shade"].some((k) => PICTURES[id][k])), ["bloom", "glimmer", "koimaple", "lantern"], "the birds, beasts and flowers of the others are painted");
});

test("a picture's motes come all over their place, not in single file", () => {
  // Where they start, i * 0.618 and i * 0.755, is all but on the lines of slope 2: drifting one
  // across to two up they'd stay on them, and there'd be two streaks of them for good.
  const out = new Float32Array(MOST_SPRITES * SPRITE);
  const SIDE = 12;
  const share = (pic) => {
    const { x0, y0, x1, y1 } = pic.motes;
    const seen = new Set();
    for (let t = 20; t < 20000; t += 3.7) {
      const n = sprites({ ...pic, sparkles: null, flare: null }, { x: 0, y: 0, w: 1, h: 1 }, t, 1, 1, out);
      for (let i = 0; i < n; i++) {
        const at = [(out[i * SPRITE] - x0) / (x1 - x0), (out[i * SPRITE + 1] - y0) / (y1 - y0)].map((v) => Math.floor(v * SIDE));
        // (They sway a little out of it at the sides.)
        if (at.every((v) => v >= 0 && v < SIDE)) seen.add(at.join(" "));
      }
    }
    return seen.size / SIDE ** 2;
  };
  for (const [id, pic] of Object.entries(PICTURES).filter(([, p]) => p.motes)) assert.ok(share(pic) > 0.7, `${id}: only in ${share(pic).toFixed(2)} of it`);
  assert.ok(share({ motes: { ...PICTURES.tiger.motes, vx: 0.002, vy: -0.004 } }) < 0.6, "what it's there to find");
});

test("the sheen crosses the picture the way it's turned, the glow stays put", () => {
  const box = { x: -10, y: -300, w: 1300, h: 2400 };
  // How far the light's band is from a point, as the shader works it out (0: in its middle).
  const off = (l, x, y) => x * l.sheen[0] + y * l.sheen[1] + l.sheen[2];
  for (const angle of [10, 42, 100, 115]) {
    const pic = { sheen: { angle, speed: 0.05, strength: 0.2 } };
    const a = (angle * Math.PI) / 180;
    // The corner it comes from and the one it goes to.
    const from = [Math.cos(a) < 0 ? box.x + box.w : box.x, box.y];
    const to = [Math.cos(a) < 0 ? box.x : box.x + box.w, box.y + box.h];
    // At a time when the band's middle is at 0.3 of the way.
    const l = lightAt(pic, box, (0.6 / 1.6) / 0.05, 1);
    near(off(l, ...from), -0.3, 1e-9);
    near(off(l, ...to), 0.7, 1e-9);
    // Later it's further on: what was ahead of it comes nearer.
    assert.ok(off(lightAt(pic, box, (0.6 / 1.6) / 0.05 + 1, 1), ...to) < 0.7);
  }
  const { glow } = lightAt(PICTURES.lantern, box, 33, 1);
  near(glow[0], box.x + 0.728 * box.w);
  near(glow[1], box.y + 0.258 * box.h);
  assert.ok(glow[3] >= 0.12 * 0.2 - 1e-9 && glow[3] <= 0.12 + 1e-9);
});

test("water and sway: as wide in the page's pixels at any scale, and as good after days", () => {
  const box = cover(1280, 780, 1120, 2000, 0.5);
  assert.deepEqual(Object.keys(PICTURES).filter((id) => PICTURES[id].ripple), ["glimmer", "koimaple", "lantern"], "the ones with water");
  for (const id of ["glimmer", "koimaple", "lantern"]) {
    const r = PICTURES[id].ripple;
    const one = lightAt(PICTURES[id], box, 20, 1);
    const half = lightAt(PICTURES[id], cover(640, 390, 1120, 2000, 0.5), 20, 0.5);
    near(one.ripple[0], r.from * box.h);
    near(one.ripple[2], r.amp);
    near(half.ripple[2], r.amp / 2);
    // The same wave on half as many pixels.
    near(half.ripple[3] * half.ripple[0], one.ripple[3] * one.ripple[0]);
    assert.deepEqual(half.ripplePhase, one.ripplePhase);
  }
  const s = lightAt(PICTURES.bloom, box, 20, 0.5).sway;
  near(s[0], 1.5);
  for (const pic of Object.values(PICTURES)) {
    const l = lightAt(pic, box, 1e6, 1);
    for (const v of [...l.ripplePhase, l.sway[2], ...l.shadePhase]) assert.ok(v >= 0 && v < 6.2832);
    assert.deepEqual([l.sheen[3] > 0, l.glow[3] > 0, l.ripple[2] > 0, l.sway[0] > 0, l.shade[0] > 0], [!!pic.sheen, !!pic.glow, !!pic.ripple, !!pic.sway, !!pic.shade]);
    // What it hasn't got mustn't leave the shader a division by nothing.
    assert.ok(l.glow[2] > 0 && l.ripple[1] > 0 && l.shade[2] > 0);
  }
});

// Doorway isn't in the app now (parked.md, beside the artworks' originals, has it), and no other
// picture has shadows that move. What it needs of its entry is kept here, for when it's back.
const DOORWAY = { focus: 0.42, shade: { to: 0.388, soft: 0.12, amp: 5, speed: 0.6 } };

test("the shadows on Doorway's wall end before the door, at any size", async () => {
  assert.deepEqual(Object.keys(PICTURES).filter((id) => PICTURES[id].shade), []);
  // Lent to a picture that's there.
  PICTURES.eclipse.shade = DOORWAY.shade;
  try {
    fresh();
    const e = Scene.create(canvas(), { scene: "eclipse", style: "clean", motion: "still" });
    await arrive();
    // The clock starts at 20.
    const told = lightAt(PICTURES.eclipse, cover(1280, 780, 3840, 2160, PICTURES.eclipse.focus), 20, 1);
    assert.ok(told.shade[0] > 0);
    assert.deepEqual([Sheet.last.sent.uShade, Sheet.last.sent.uShadePhase], [told.shade, told.shadePhase], "and the shader is told");
    e.destroy();
  } finally {
    delete PICTURES.eclipse.shade;
  }
  const d = DOORWAY.shade;
  // The steps reach furthest to the left, at 0.388 of the picture; the door's frame starts at 0.42.
  assert.ok(d.to <= 0.388 && d.to - d.soft > 0.2);
  for (const [w, h, k] of [[1280, 780, 1], [3840, 2160, 1], [640, 390, 0.5]]) {
    const box = cover(w, h, 3840, 2160, DOORWAY.focus);
    const { shade, shadePhase } = lightAt(DOORWAY, box, 40, k);
    near(shade[0], 5 * k);
    near(shade[1], box.x + d.to * box.w);
    near(shade[2], d.soft * box.w);
    near(shade[3], box.x);
    near(shadePhase[0], (40 * d.speed) % (2 * Math.PI));
  }
});

test("from one artwork to another: the new picture is fitted, also when it came unseen", async () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "eclipse", style: "clean", motion: "still" });
  const sheet = Sheet.last;
  await arrive();
  // Nothing new: the picture alone is drawn. (A fit is one pass more.)
  let before = sheet.passes;
  e.resize();
  assert.equal(sheet.passes - before, 1);
  // Changed while the canvas has no size, and shown again.
  c.box = { width: 0, height: 0 };
  e.set({ scene: "glimmer" });
  await arrive();
  c.box = { width: 1280, height: 780 };
  before = sheet.passes;
  e.resize();
  assert.equal(sheet.passes - before, 2);
  e.destroy();
});

// --- the clip -----------------------------------------------------------------------------

const theClip = () => page.videos.at(-1);
async function clipped(options = {}, set = {}) {
  fresh(set);
  const c = canvas();
  const e = Scene.create(c, { scene: "atreia", preset: "elyos", style: "clean", motion: "full", ...options });
  const card = Sheet.all.find((s) => s.kind === "webgl2");
  return { c, e, card };
}

test("a clip: its still first, then each of its frames as it comes, up over the still", async () => {
  const { e, card, c } = await clipped();
  assert.deepEqual([page.images.map((i) => i.src), page.videos.length], [["art/atreia/atreia.jpg"], 0], "nothing of the clip till its still is there");
  for (const i of page.images.splice(0)) i.onload();
  for (let n = 0; n < 3; n++) { await settled(); run(0); }
  const v = theClip();
  assert.deepEqual([page.videos.length, v.src, v.muted, v.loop, v.playsInline, !!v.controls, v.paused, v.playbackRate], [1, "art/atreia/atreia.webm", true, true, true, false, false, 1]);
  assert.deepEqual(page.wanted, { type: "file", video: { contentType: 'video/webm; codecs="vp09.02.50.10"', width: 2560, height: 1440, bitrate: 1350000, framerate: 30 } });
  // Slow to load: the still stands there, and nothing's drawn again for it.
  const { frames } = e.stats();
  run(3000);
  assert.deepEqual([e.stats().frames, card.frames.length, c.shown.at(-1).by], [frames, 0, "webgl2"]);
  // It has a frame: that's drawn, once each, and no loop runs beside it.
  v.come();
  page.asked = 0;
  run(1000);
  assert.ok(card.frames.length >= 29 && card.frames.length <= 30, `${card.frames.length}`);
  assert.deepEqual([e.stats().frames - frames, page.asked, e.stats().running], [card.frames.length, 0, true]);
  assert.deepEqual(card.frames[0].slice(0, 2), [2560, 1440]);
  assert.equal(new Set(card.frames.map((f) => f[2])).size, card.frames.length);
  // By twelve of them it has come up evenly over the still, and from then on it's all there is.
  assert.equal(card.shares.length, 11);
  let there = 0;
  card.shares.forEach((s, i) => { there += s * (1 - there); near(there, (i + 1) / 12); });
  e.destroy();
});

test("a clip rests, goes on from there, and is let go with its scene or in Still", async () => {
  const { e, card, c } = await clipped();
  await arrive();
  run(1000);
  const v = theClip();
  e.rest(true);
  const at = v.currentTime;
  assert.deepEqual([v.paused, page.waiting.size, v.asked.size, e.stats().running], [true, 0, 0, false]);
  run(5000);
  assert.equal(v.currentTime, at);
  // A change meanwhile is drawn, with the frame it stopped at.
  const had = card.frames.length;
  e.set({ preset: "asmodian" });
  assert.deepEqual([card.frames.length, v.paused, page.videos.length], [had, true, 1]);
  e.rest(false);
  run(1000);
  assert.ok(!v.paused && v.currentTime > at + 0.9 && page.videos.length === 1, "the same one, on from there");
  // A canvas that isn't laid out has nothing to show it on.
  c.box = { width: 0, height: 0 };
  e.resize();
  assert.equal(v.paused, true);
  c.box = { width: 1280, height: 780 };
  e.resize();
  assert.equal(v.paused, false);
  e.set({ motion: "subtle" });
  assert.deepEqual([v.playbackRate, page.videos.length], [0.6, 1]);
  // Still, or the PC's own wish for none: the still picture, and nothing kept of the clip.
  e.set({ motion: "still" });
  assert.deepEqual([v.paused, v.src, card.alive.Texture, page.waiting.size, e.stats().running, e.stats().note], [true, undefined, 2, 0, false, ""]);
  e.set({ motion: "full" });
  await arrive();
  run(500);
  assert.deepEqual([page.videos.length, theClip().paused, card.alive.Texture], [2, false, 3]);
  for (const leave of [{ scene: "eclipse" }, { scene: "horizon" }, { scene: "none" }]) {
    e.set({ scene: "atreia" });
    await arrive();
    run(100);
    const mine = theClip();
    assert.equal(mine.paused, false);
    e.set(leave);
    assert.deepEqual([mine.paused, mine.src], [true, undefined], leave.scene);
  }
  e.set({ scene: "atreia" });
  await arrive();
  run(100);
  e.destroy();
  assert.deepEqual([theClip().paused, theClip().src, page.waiting.size], [true, undefined, 0]);
  for (const [what, n] of Object.entries(card.alive)) assert.equal(n, 0, what);
});

test("where the clip isn't played its still stands: no graphics card for it, no word of that, an error, a refusal", async () => {
  const stands = (e, card, why) => {
    assert.deepEqual([e.stats().running, e.stats().webgl, page.waiting.size, card.alive.Texture], [false, true, 0, 2], why);
    assert.match(e.stats().note, /^its still is shown: /, why);
  };
  for (const decodes of [{ powerEfficient: false }, { supported: false }, null]) {
    const { e, card } = await clipped({}, { decodes });
    await arrive();
    assert.equal(page.videos.length, 0, "it isn't even asked for");
    stands(e, card, JSON.stringify(decodes));
    // Another faction doesn't ask again; the scene picked anew does.
    e.set({ preset: "asmodian" });
    await arrive();
    assert.equal(page.videos.length, 0);
    page.decodes = {};
    e.set({ scene: "horizon" });
    e.set({ scene: "atreia" });
    await arrive();
    assert.deepEqual([page.videos.length, e.stats().running, e.stats().note], [1, true, ""]);
    e.destroy();
  }
  // It doesn't load, or breaks off in the middle; the browser won't play it; a frame can't be had.
  for (const [why, go] of Object.entries({
    load: () => theClip().heard.error(),
    middle: () => { run(500); theClip().heard.error(); },
    frame: () => { run(500); page.refused = true; run(100); },
  })) {
    const { e, card } = await clipped();
    await arrive();
    go();
    assert.deepEqual([theClip().paused, theClip().src], [true, undefined], why);
    stands(e, card, why);
    e.destroy();
  }
  const { e, card } = await clipped({}, { unplayed: "NotAllowedError" });
  await arrive();
  stands(e, card, "refused");
  e.destroy();
  // Paused before it got going, it says it was broken off: that's no error.
  const other = await clipped({}, { unplayed: "AbortError" });
  await arrive();
  run(500);
  assert.deepEqual([other.e.stats().running, other.e.stats().note], [true, ""]);
  other.e.destroy();
  // In Still, or drawn by the processor, there's never one.
  for (const [options, set] of [[{ motion: "still" }, {}], [{}, { soft: true }]]) {
    const { e: calm } = await clipped(options, set);
    await arrive();
    run(1000);
    assert.deepEqual([page.videos.length, page.wanted, calm.stats().running], [0, null, false]);
    calm.destroy();
  }
  // The engine ended while the browser was still thinking about it: nothing comes of that.
  let said;
  const gone = await clipped({}, { thinks: new Promise((r) => { said = r; }) });
  await arrive();
  assert.ok(page.wanted);
  gone.e.destroy();
  said();
  await arrive();
  assert.equal(page.videos.length, 0);
});

test("a clip plays by what the graphics card can do, not by how it went before", async () => {
  // Chrome's `smooth` is its own record of past playback: frames dropped once, on a busy PC, and it's
  // false from then on, also after a restart, till such a clip has played well again.
  const { e } = await clipped({}, { decodes: { smooth: false } });
  await arrive();
  run(500);
  assert.deepEqual([page.videos.length, theClip().paused, e.stats().running, e.stats().note], [1, false, true, ""]);
  e.destroy();
});

test("the faction's view: the same frame lies elsewhere, or turned round, at once and with nothing made anew", async () => {
  const { e, card } = await clipped();
  await arrive();
  run(1000);
  const lies = () => card.sent.uBox.map((v) => Math.round(v * 100) / 100);
  const [x, y, w, h] = lies();
  const wide = 780 * (16 / 9) * 1.12;
  near(x, 1280, 0.01);
  near(w, -wide, 0.01);
  const made = { ...card.calls };
  const [passes, videos] = [card.passes, page.videos.length];
  e.set({ preset: "asmodian" });
  // The Elyos goes from the window's right edge to its left; the Asmodian is as it's painted.
  assert.deepEqual(lies(), [Math.round((1280 - wide) * 100) / 100, y, -w, h]);
  assert.equal(card.passes - passes, 2, "fitted anew, and drawn: not a frame later");
  assert.deepEqual([card.calls.Texture, card.calls.Framebuffer, page.videos.length], [made.Texture, made.Framebuffer, videos]);
  e.destroy();
});

test("the clip in Dither, in the small pictures, and by the loop where the browser doesn't say when a frame's there", async () => {
  const { e, card } = await clipped({ style: "dither" });
  await arrive();
  const others = [small(), small()];
  e.previews([{ canvas: others[0], style: "clean" }, { canvas: others[1], style: "dither" }]);
  for (const c of others) c.copies = [];
  e.statsReset();
  run(3000);
  const { frames } = e.stats();
  assert.ok(frames >= 88 && frames <= 91, `${frames}`);
  for (const c of others) assert.ok(Math.abs(c.copies.length - frames / 3) <= 1, `${c.copies.length} of ${frames}`);
  e.previews([]);
  assert.equal(card.alive.Texture, 4, "the still, the clip, the same fitted to the window, and Dither's small drawing");
  e.destroy();

  const old = await clipped({}, { silent: true });
  await arrive();
  run(1000);
  assert.ok(old.card.frames.length >= 25 && old.card.frames.length <= 31, `${old.card.frames.length}`);
  assert.equal(new Set(old.card.frames.map((f) => f[2])).size, old.card.frames.length, "no frame twice");
  old.e.rest(true);
  assert.equal(page.waiting.size, 0);
  old.e.destroy();
});

test("Dither picked while the clip plays: what's there stays till its shader is made", async () => {
  const { e, c } = await clipped({}, { parallel: true });
  await arrive();
  run(1000);
  page.made = false;
  e.set({ style: "dither" });
  const shown = c.shown.length;
  run(300);
  assert.equal(c.shown.length, shown);
  page.made = true;
  run(500);
  assert.ok(c.shown.length > shown && c.shown.slice(shown).every((s) => s.by === "webgl2"));
  e.destroy();
});

test("the graphics card drops out under a clip: it's let go, and comes again with the card", async () => {
  const { e, card } = await clipped();
  await arrive();
  run(500);
  const v = theClip();
  page.lost = true;
  card.heard.webglcontextlost({ preventDefault() {} });
  assert.deepEqual([v.paused, v.src, page.waiting.size], [true, undefined, 0]);
  page.lost = false;
  card.heard.webglcontextrestored();
  await arrive();
  run(500);
  assert.deepEqual([page.videos.length, theClip().paused, e.stats().running, e.stats().note], [2, false, true, ""]);
  e.destroy();
});

test("the clip is asked for by nothing but the scene, and so never over the game", () => {
  const dir = new URL("../ui/", import.meta.url);
  const naming = readdirSync(dir, { recursive: true }).filter((f) => /\.(js|css|html)$/.test(f)).filter((f) => /atreia\.webm|<video/.test(readFileSync(new URL(f.replace(/\\/g, "/"), dir), "utf8").replace(/^\s*\/\/.*$/gm, "")));
  assert.deepEqual(naming, ["scene.js"]);
});

// --- the generated scenes ---------------------------------------------------------------

const MADE = [
  ["flare", "Flare", "#ff9a45", "#fff0dc", []],
  ["ember", "Ember", "#ff7a6b", "#ffc9c0", ["uShape"]],
  ["prism", "Refraction", "#7fe9dc", "#ffe08a", ["uStarCell"]],
  ["dawn", "Daybreak", "#aab9ff", "#ffc79a", ["uStarCell"]],
  ["drift", "Drift", "#c9adff", "#ffb8d4", ["uStarCell"]],
  ["maelstrom", "Maelstrom", "#8fc4ff", "#ffd2a1", ["uStarCell"]],
  ["halo", "Halo", "#b98cff", "#e6d4ff", ["uStarCell"]],
  ["mirror", "Mirror", "#6fb6ff", "#ffb884", ["uStarCell"]],
];

test("the generated scenes: the design's colours, as copies, and chosen like any other", () => {
  assert.deepEqual(Scene.list().filter((s) => s.kind === "generated"), MADE.map(([id, name, acc, acc2]) => ({ id, name, kind: "generated", accents: { acc, acc2 } })));
  for (const [scene, name, acc] of MADE) {
    const before = settle({ preset: "violet", style: "clean", scale: "chunky", motion: "subtle" }, DEFAULTS);
    const after = settle({ scene }, before);
    assert.deepEqual(after, { ...before, scene });
    assert.equal(settle({ scene: name }, after).scene, scene, "its name isn't its id");
    // The preset is kept for when a scene with presets comes back.
    assert.equal(settle({ scene: "horizon" }, after).preset, "violet");
    accentsOf(after).acc = "changed";
    assert.equal(accentsOf(after).acc, acc);
  }
});

test("the generated scenes: every number their shaders ask for is one they're given", () => {
  assert.deepEqual(Object.keys(GENERATED), MADE.map(([id]) => id));
  for (const [scene, , , , own] of MADE) {
    const { shader, more } = FIELDS[scene];
    const asked = [...shader.matchAll(/^uniform \w+ (\w+)/gm)].map((m) => m[1]).sort();
    assert.deepEqual(asked, ["uNoise", "uSize", "uTime", ...own].sort(), scene);
    // A star's cell in Clean is about 3 of the page's pixels, in whole ones of the screen's.
    if (!own.includes("uStarCell")) continue;
    let set = null;
    const gl = { uniform1f: (at, v) => { set = [at, v]; } };
    for (const [ratio, cell] of [[0.5, 2], [1, 3], [1.25, 4], [1.5, 5], [2, 6]]) {
      more(gl, { uStarCell: "here" }, sizesFor(1280, 780, ratio, "clean", "fine"), 20);
      assert.deepEqual(set, ["here", cell]);
    }
  }
  // Left of Maelstrom's eye the angle jumps by a full turn: there's no seam there only as
  // long as it's taken a whole number of times.
  const times = [...FIELDS.maelstrom.shader.matchAll(/turn \* ([\d.]+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(times, [3, 7, 2, 13]);
});

test("Ember's shapes: where the design has them, never out of the window, never jumping", () => {
  const wide = 640 / 390;
  const at20 = emberShapes(20, wide);
  assert.equal(at20.length, 12);
  near(at20[0], wide * (0.5 + 0.48 * Math.sin(2.2)));
  near(at20[1], 0.5 + 0.5 * Math.cos(1.8));
  near(at20[2], 0.34 + 0.08 * Math.sin(1.4));
  near(at20[9], wide * (0.5 + 0.48 * Math.sin(20 * 0.2 + 6.3)));
  near(at20[10], 0.5 + 0.5 * Math.cos(20 * 0.165 + 3.9));
  near(at20[11], 0.34 + 0.08 * Math.sin(4.4));
  for (let t = 0; t < 4000; t += 0.7) {
    const now = emberShapes(t, wide);
    const next = emberShapes(t + 1 / 30, wide);
    for (let i = 0; i < 12; i += 3) {
      assert.ok(now[i] > 0 && now[i] < wide && now[i + 1] >= 0 && now[i + 1] <= 1, `${t}`);
      assert.ok(Math.hypot(next[i] - now[i], next[i + 1] - now[i + 1]) < 0.01, `${t}`);
    }
  }
});

// --- all of them ------------------------------------------------------------------------

// Every scene, and every preset of those that have them.
const EVERY = Scene.list().flatMap((s) => (s.presets ? s.presets.map((p) => ({ scene: s.id, preset: p.id })) : [{ scene: s.id }]));
const named = (o) => (o.preset ? `${o.scene}/${o.preset}` : o.scene);

test("each scene has all its parts", () => {
  assert.equal(EVERY.length, 42);
  for (const o of EVERY) {
    const opts = choose(o);
    assert.equal(opts.scene, o.scene);
    const field = FIELDS[patternOf(opts)];
    assert.ok(field || PICTURES[o.scene] || o.scene === "pond", named(o));
    if (field) assert.ok(field.shader.startsWith("#version 300 es\n"), `${named(o)}: a shader's version is its first line`);
    const stops = plainStops(opts);
    assert.deepEqual([stops[0][0], stops.at(-1)[0]], [0, 1], named(o));
    stops.reduce((a, b) => (assert.ok(b[0] > a[0], named(o)), b));
    for (const [, colour] of stops) assert.match(colour, /^#[0-9a-f]{6}$/);
  }
});

test("one engine through all of them: each moves, rests, goes on, stands still", async () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "none" });
  const during = (ms) => {
    e.statsReset();
    run(ms);
    return e.stats().frames;
  };
  for (const style of ["clean", "dither"]) {
    for (const o of EVERY) {
      e.set({ ...o, style, motion: "full" });
      if (page.images.length || o.scene === "atreia") await arrive();
      const say = `${named(o)} ${style}`;
      assert.deepEqual([e.stats().running, e.stats().webgl, e.stats().note], [true, true, ""], say);
      let n = during(2000);
      assert.ok(n >= 58 && n <= 61, `${say}: ${n} in 2 s`);
      e.rest(true);
      assert.deepEqual([page.waiting.size, during(5000)], [0, 0], `${say} at rest`);
      e.resize();
      assert.deepEqual([e.stats().frames, page.waiting.size], [1, 0], `${say}: a change at rest is drawn once`);
      e.rest(false);
      n = during(1000);
      assert.ok(n >= 28 && n <= 31, `${say} after a rest: ${n}`);
      e.set({ motion: "subtle" });
      // (A clip plays slower, and has fewer frames for it.)
      assert.ok(during(1000) >= (o.scene === "atreia" ? 17 : 28), `${say} subtle`);
      e.set({ motion: "still" });
      assert.deepEqual([page.waiting.size, during(5000), e.stats().running], [0, 0, false], `${say} still`);
    }
  }
  e.destroy();
  assert.equal(page.waiting.size, 0);
});

test("going round them again and again piles nothing up on the graphics card", async () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "none" });
  const card = Sheet.last;
  const held = [];
  let most = 0;
  for (let round = 0; round < 3; round++) {
    for (const o of EVERY) {
      for (const style of ["clean", "dither"]) {
        e.set({ ...o, style });
        if (page.images.length || o.scene === "atreia") await arrive();
        run(100);
        most = Math.max(most, card.alive.Texture);
      }
    }
    e.set({ scene: "none" });
    held.push({ ...card.alive });
    // (No canvas is left behind either.)
    assert.equal(Sheet.all.filter((s) => s.kind === "2d" && s.width > 1).length, 0);
  }
  // A picture, a clip's frame, the same fitted to the window, and Dither's small drawing.
  assert.equal(most, 4);
  assert.deepEqual(held[1], held[0]);
  assert.deepEqual(held[2], held[0]);
  assert.deepEqual([held[0].Texture, held[0].Framebuffer], [0, 0], "with no scene there's nothing kept but the programs");
  e.destroy();
  for (const [what, n] of Object.entries(card.alive)) assert.equal(n, 0, `${what} after the end`);
});

test("the pond makes its meshes once, and Dither's drawing anew only for another size", () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "pond", style: "dither" });
  const { calls } = Sheet.last;
  run(1000);
  const made = { ...calls };
  assert.deepEqual([made.Texture, made.Buffer, made.bufferData, made.Program], [1, 2, 2, 4]);
  // Swimming, a colour dragged, the other preset, at rest and in Still: nothing new.
  run(5000);
  for (let i = 0; i < 100; i++) {
    e.set({ colours: { blaze: [null, `#fe${(16 + i).toString(16)}00`, null, null, null, null] } });
    run(7);
  }
  e.set({ preset: "koi" });
  run(1000);
  e.set({ motion: "still" });
  e.set({ colours: { koi: ["#ffffff", null, null, null, null, null] } });
  e.rest(true);
  e.resize();
  e.rest(false);
  assert.deepEqual(calls, made);
  c.box = { width: 1600, height: 900 };
  e.resize();
  assert.deepEqual(calls, { ...made, Texture: 2, Framebuffer: 2 }, "another size: the one small drawing");
  e.set({ style: "clean" });
  assert.deepEqual([Sheet.last.alive.Texture, calls.Buffer], [0, 2]);
  // Its fish, its floats and its rings are few draws: the rings, the fish, what floats.
  Sheet.last.sprites = [];
  e.resize();
  assert.ok(Sheet.last.sprites.length <= 3 && Sheet.last.sprites.includes(12), `${Sheet.last.sprites}`);
  e.destroy();
  assert.deepEqual(Object.values(Sheet.last.alive), [0, 0, 0, 0, 0]);
});

// None in the list has the strands of VEILS any more: Golden lotus gets back those it had, until what
// this returns is called.
function strands() {
  const [fish] = Scene.parts.POND.find((p) => p.id === "goldenlotus").school;
  const own = fish.fins;
  fish.fins = { tail: 2, front: 0.62, rear: 0.45, spread: 0.9, wave: 1.2, wide: 0.66, thick: 1.1, root: 8, tip: 4, ray: 5, back: false };
  return () => { fish.fins = own; };
}

test("a preset with long fins makes their mesh and program once, and only it does", () => {
  const giveBack = strands();
  fresh();
  const e = Scene.create(canvas(), { scene: "pond", preset: "blaze", style: "clean", motion: "still" });
  const card = Sheet.last;
  const { calls, sent } = card;
  assert.deepEqual([calls.Buffer, calls.Program, sent.uPaths], [2, 3, undefined], "the first pond has none of it");
  e.set({ preset: "goldenlotus" });
  const made = { ...calls };
  assert.deepEqual([made.Buffer, made.Program, made.bufferData], [3, 5, 3], "one mesh and two programs more: its fins', and that of a fish painted closer");
  for (const k of ["uPaths", "uStrands", "uCloth", "uRib", "uRim", "uSheen", "uShape", "uFirst", "uPool"]) assert.ok(sent[k] && sent[k].every(Number.isFinite), k);
  assert.deepEqual([sent.uPaths.length, sent.uStrands.length], [119 * 4, 17 * 4], "as many as the shader has room for");
  // Its one fish: the strands, then its barbels, and its body, each with a shadow. Nothing of the
  // other pond's five.
  card.sprites = [];
  e.resize();
  assert.ok(card.sprites.length <= 5 && card.sprites.includes(17) && card.sprites.filter((n) => n === 2).length === 2 && !card.sprites.includes(12), `${card.sprites}`);
  e.set({ motion: "full" });
  run(1000);
  e.set({ preset: "koi" });
  run(500);
  e.set({ preset: "goldenlotus" });
  run(500);
  assert.deepEqual(calls, made, "nothing new for going to and fro");
  e.destroy();
  assert.deepEqual(Object.values(card.alive), [0, 0, 0, 0, 0]);
  // Where the browser makes them in the background, they're asked for with that preset and not before.
  fresh({ parallel: true, made: false });
  const f = Scene.create(canvas(), { scene: "pond", preset: "blaze", style: "clean", motion: "full" });
  assert.equal(theCard().calls.Program, 3);
  f.set({ preset: "goldenlotus" });
  run(100);
  assert.deepEqual([theCard().calls.Program, !!theCard().waited], [5, false]);
  f.destroy();
  giveBack();
});

test("a preset with fins cut to measure makes one program for them and one for its fish, once", () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "pond", preset: "blackgold", style: "clean", motion: "still" });
  const card = Sheet.last;
  const { calls, sent } = card;
  // The water, the fish painted closer, its garden and its fins; none of the other fish's, nor the veils'.
  assert.deepEqual([calls.Buffer, calls.Program, sent.uPaths], [3, 4, undefined]);
  for (const k of ["uEdges", "uCuts", "uWeaves", "uInks", "uStreaks", "uCloth", "uHem", "uSheen", "uWidth", "uFine", "uMarks", "uFirst", "uFrom"]) assert.ok(sent[k] && sent[k].every(Number.isFinite), k);
  assert.deepEqual([sent.uEdges.length, sent.uFine.length, sent.uMarks.length], [koiPond.SHEETS * koiPond.EDGE * 4, 24, (1 + koiPond.BLOCKS) * 8], "as many as the shaders have room for");
  // Its one fish: the sheets, then its barbels, and its body, each with a shadow.
  card.sprites = [];
  e.resize();
  assert.ok(card.sprites.includes(14) && card.sprites.filter((n) => n === 2).length === 2 && !card.sprites.includes(17) && !card.sprites.includes(12), `${card.sprites}`);
  const made = { ...calls };
  for (const preset of ["goldenlotus", "opal", "silvermoon", "slateblossom", "trio", "whitescarlet", "yinyang"]) {
    e.set({ preset });
    const edges = [...sent.uEdges];
    e.set({ preset: "blackgold" });
    assert.notDeepEqual(edges, [...sent.uEdges], preset);
  }
  // (Opal has nothing on its water, so its ripples take the plainer program: one more.)
  assert.deepEqual([calls.Program, calls.Buffer], [made.Program + 1, made.Buffer], "and no more for the other seven");
  const again = { ...calls };
  e.set({ preset: "slateblossom", motion: "full" });
  run(1000);
  e.set({ preset: "opal" });
  run(500);
  assert.deepEqual(calls, again, "nothing new for going to and fro");
  e.destroy();
  assert.deepEqual(Object.values(card.alive), [0, 0, 0, 0, 0]);
});

test("several fish: every tail is painted before the first body, and the fin along a back after its own", () => {
  for (const [preset, tails, backs] of [["trio", [8, 8, 9], [1, 1, 2]], ["yinyang", [13, 10], [1, 3]], ["whitescarlet", [9], [2]]]) {
    fresh();
    const e = Scene.create(canvas(), { scene: "pond", preset, style: "clean", motion: "still" });
    const card = Sheet.last;
    card.sprites = [];
    e.resize();
    // (Each body: its barbels and itself, both with a shadow. What floats comes before and after them.)
    const want = [...tails, ...backs.flatMap((n) => [2, 2, n])];
    assert.ok(`,${card.sprites.join()},`.includes(`,${want.join()},`), `${preset}: ${card.sprites}, wanted ${want}`);
    // The last ones drawn start where those under the body end.
    assert.deepEqual(card.sent.uFrom, [tails.at(-1)], preset);
    e.destroy();
  }
});

test("the pond's shaders are told the preset's fish and every colour picked", () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "pond", preset: "blaze", style: "clean", motion: "still" });
  const { sent } = Sheet.last;
  const now = () => Object.fromEntries(Object.entries(sent).map(([k, v]) => [k, v.join()]));
  for (const k of ["uSpine", "uPose", "uFlow", "uPatches", "uBody", "uKoi", "uWater", "uShade", "uPads", "uPetals", "uBold"]) {
    assert.ok(sent[k] && sent[k].every(Number.isFinite), k);
  }
  assert.deepEqual([sent.uFlow.length, sent.uShade.length, sent.uPatches.length], [4, 4, 192]);
  const own = now();
  assert.deepEqual(sent.uBody, Scene.list().find((s) => s.id === "pond").presets[0].fish);
  // Each of the six colours, and who's told of it.
  const heard = [["uKoi", "uPads"], ["uKoi", "uPetals"], ["uPads"], ["uWater"], ["uWater", "uShade", "uKoi"], ["uPetals"]];
  heard.forEach((names, i) => {
    e.set({ colours: { blaze: Array.from({ length: 6 }, (_, n) => (n === i ? "#7f8081" : null)) } });
    const other = now();
    for (const k of names) assert.notEqual(other[k], own[k], `colour ${i}: ${k}`);
    assert.equal(other.uBody, own.uBody);
  });
  e.set({ colours: { blaze: null } });
  assert.deepEqual(now(), own);
  // The first preset has fish of its own.
  e.set({ preset: "koi" });
  const koi = now();
  for (const k of ["uBody", "uPatches", "uKoi", "uWater"]) assert.notEqual(koi[k], own[k], k);
  assert.deepEqual(sent.uBody, [0, 0, 0, 1, 1, 0]);
  e.destroy();
});

const theCard = () => Sheet.all.find((s) => s.kind === "webgl2");
// The pond's shaders are long, so they're made in the background where the browser can.
test("the pond's shaders are made while the page goes on: the plain gradient until then", () => {
  for (const style of ["clean", "dither"]) {
    fresh({ parallel: true, made: false });
    const c = canvas();
    const e = Scene.create(c, { scene: "pond", style, motion: "full" });
    const card = theCard();
    assert.equal(c.shown.at(-1).by, "2d");
    // (The cells' too, in Dither: they'd be waited for otherwise.)
    assert.equal(card.calls.Program, style === "dither" ? 4 : 3, "all handed over at once");
    run(1000);
    assert.deepEqual([c.shown.at(-1).by, e.stats().running, e.stats().note, card.calls.Program], ["2d", true, "", style === "dither" ? 4 : 3]);
    page.made = true;
    run(100);
    assert.equal(c.shown.at(-1).by, "webgl2");
    assert.ok(!card.waited, "nobody asked before they were made");
    e.destroy();
    assert.equal(page.waiting.size, 0);
  }
});

test("in Still one timer looks again until they're made, and at rest none does", () => {
  const start = (more = {}) => {
    fresh({ parallel: true, made: false });
    const c = canvas();
    return { c, e: Scene.create(c, { scene: "pond", style: "clean", motion: "still", ...more }), card: theCard() };
  };
  let { c, e, card } = start();
  for (let i = 0; i < 10; i++) {
    assert.equal(page.waiting.size, 1);
    run(40);
  }
  e.set({ colours: { blaze: [null, "#ff0000", null, null, null, null] } });
  e.resize();
  assert.equal(page.waiting.size, 1, "one, however often it's drawn");
  page.made = true;
  run(50);
  assert.deepEqual([c.shown.at(-1).by, page.waiting.size, !!card.waited], ["webgl2", 0, false]);
  e.destroy();

  // At rest: nothing waits, nor after a change while it rests; then it goes on.
  ({ c, e } = start());
  e.rest(true);
  assert.equal(page.waiting.size, 0);
  e.set({ colours: { blaze: ["#ffffff", null, null, null, null, null] } });
  e.set({ style: "dither" });
  e.resize();
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by], [0, "2d"]);
  page.made = true;
  e.rest(false);
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by], [0, "webgl2"]);
  e.destroy();
  ({ e } = start({ motion: "full" }));
  e.rest(true);
  assert.equal(page.waiting.size, 0);
  e.destroy();

  // Let go of, or on to another scene, before they're made.
  ({ e } = start());
  e.destroy();
  assert.equal(page.waiting.size, 0);
  ({ c, e } = start());
  e.set({ scene: "horizon" });
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by], [0, "webgl2"], "the others don't wait for the pond's");
  e.set({ scene: "pond" });
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by], [1, "2d"]);
  // The card lost and back meanwhile: made anew.
  card = theCard();
  page.lost = true;
  card.heard.webglcontextlost({ preventDefault() {} });
  assert.deepEqual([page.waiting.size, e.stats().webgl], [0, false]);
  page.lost = false;
  card.heard.webglcontextrestored();
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by, e.stats().webgl], [1, "2d", true]);
  page.made = true;
  run(50);
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by], [0, "webgl2"]);
  e.destroy();

  // One that can't be made: the gradient stays, with the reason, and nothing is tried again.
  ({ c, e } = start());
  Object.assign(page, { made: true, broken: true });
  run(50);
  assert.deepEqual([page.waiting.size, c.shown.at(-1).by, e.stats().webgl, e.stats().note], [0, "2d", false, "the scene can't be drawn"]);
  e.destroy();
});

test("a small picture in Dither beside a Clean pond in Still comes when its cells are made", () => {
  fresh({ parallel: true });
  const e = Scene.create(canvas(), { scene: "pond", style: "clean", motion: "still" });
  assert.equal(page.waiting.size, 0);
  page.made = false;
  const dither = small();
  e.previews([{ canvas: dither, style: "dither" }]);
  // (The cells' shader is new to it.)
  assert.deepEqual([dither.copies.length, page.waiting.size], [0, 1]);
  page.made = true;
  run(50);
  assert.deepEqual([dither.copies.length, page.waiting.size], [1, 0]);
  e.destroy();
});

test("another koi picked before its shaders are made: the pond that's there stays until it's drawn", () => {
  // (So that there's one with a shader neither of the first two has.)
  const giveBack = strands();
  fresh({ parallel: true });
  const c = canvas();
  const e = Scene.create(c, { scene: "pond", preset: "blaze", style: "clean", motion: "full" });
  run(100);
  assert.equal(c.shown.at(-1).by, "webgl2");
  page.made = false;
  let before = c.shown.length;
  const since = () => c.shown.slice(before).map((s) => s.by);
  e.set({ preset: "whitescarlet" });
  run(1000);
  assert.deepEqual([since(), e.stats().running], [[], true]);
  page.made = true;
  run(100);
  assert.deepEqual([...new Set(since())], ["webgl2"]);
  // In Still: one timer looks again; at rest none.
  e.set({ motion: "still" });
  page.made = false;
  before = c.shown.length;
  e.set({ preset: "goldenlotus" });
  run(200);
  assert.deepEqual([since(), page.waiting.size], [[], 1]);
  e.rest(true);
  e.set({ colours: { goldenlotus: ["#ffffff", null, null, null, null, null] } });
  e.resize();
  assert.deepEqual([since(), page.waiting.size], [[], 0]);
  e.rest(false);
  assert.deepEqual([since(), page.waiting.size], [[], 1]);
  // Another size empties the canvas, and another scene isn't a pond: then it's the plain gradient.
  c.box = { width: 1600, height: 900 };
  e.resize();
  assert.deepEqual(since(), ["2d"]);
  run(40);
  assert.deepEqual([...new Set(since())], ["2d"]);
  page.made = true;
  run(50);
  assert.equal(since().at(-1), "webgl2");
  e.destroy();
  assert.equal(page.waiting.size, 0);
  fresh({ parallel: true });
  const d = canvas();
  const f = Scene.create(d, { scene: "pond", preset: "blaze", style: "clean", motion: "still" });
  f.set({ scene: "horizon" });
  page.made = false;
  f.set({ scene: "pond", preset: "whitescarlet" });
  assert.deepEqual(d.shown.map((s) => s.by), ["webgl2", "webgl2", "2d"]);
  f.destroy();
  giveBack();
});

test("once a pond has shown, what the other presets need is made in the background, once", () => {
  // (All but that of the strands, VEILS, which none in the list has.)
  const every = Scene.parts.PONDS.length - 1;
  for (const motion of ["full", "still"]) {
    fresh({ parallel: true, made: false });
    const c = canvas();
    const e = Scene.create(c, { scene: "pond", preset: "blaze", style: "clean", motion });
    const card = theCard();
    run(200);
    assert.equal(card.calls.Program, 3, "its own come first, alone");
    page.made = true;
    run(100);
    assert.deepEqual([c.shown.at(-1).by, card.calls.Program, page.waiting.size], ["webgl2", every, motion === "full" ? 1 : 0]);
    // Those under way are never waited for, and don't hold up the pond that's there.
    page.made = false;
    const before = c.shown.length;
    run(1000);
    assert.deepEqual([c.shown.length > before, !!card.waited], [motion === "full", false]);
    page.made = true;
    for (const { id } of Scene.parts.POND) e.set({ preset: id });
    run(500);
    assert.equal(card.calls.Program, every, "nothing is left to make for any of them");
    // The card lost and back: on the new one again.
    card.heard.webglcontextlost({ preventDefault() {} });
    card.heard.webglcontextrestored();
    run(100);
    assert.equal(card.calls.Program, 2 * every);
    e.destroy();
  }
  // Not at rest, not for another scene, and not where the browser would have to wait for them.
  fresh({ parallel: true, made: false });
  let e = Scene.create(canvas(), { scene: "pond", preset: "blaze", style: "clean", motion: "full" });
  e.rest(true);
  page.made = true;
  e.resize();
  assert.deepEqual([theCard().calls.Program, page.waiting.size], [3, 0]);
  e.rest(false);
  run(100);
  assert.equal(theCard().calls.Program, every);
  e.destroy();
  fresh({ parallel: true });
  e = Scene.create(canvas(), { scene: "horizon", motion: "full" });
  run(500);
  assert.equal(theCard().calls.Program, 2);
  e.destroy();
  fresh();
  e = Scene.create(canvas(), { scene: "pond", preset: "blaze", style: "clean", motion: "full" });
  run(500);
  assert.equal(theCard().calls.Program, 3);
  e.destroy();
});

test("standing still a pond has no ripples: in Still, without the graphics card, and in the small pictures", () => {
  // What lies under the fish: the preset's own things and, while they swim, the ripples.
  const under = (p, ripples) => {
    const pond = koiPond.now(p);
    koiPond.floats(ripples ? pond : { ...pond, fish: pond.fish.map((f) => ({ ...f, wake: [] })) }, 1280, 780, new Float32Array(koiPond.MOST_FLOATS * koiPond.FLOATS), p);
    return koiPond.floats.under;
  };
  for (const p of Scene.parts.POND) {
    for (const soft of [false, true]) {
      fresh({ soft });
      const e = Scene.create(canvas(), { scene: "pond", preset: p.id, style: "clean", motion: "full" });
      run(1000);
      assert.equal(e.stats().running, !soft);
      const had = koiPond.floats.under;
      assert.ok(under(p, true) > under(p, false), `${p.id}: it has ripples to leave out`);
      assert.equal(had, under(p, !soft), `${p.id}: ${soft ? "none" : "all"}`);
      e.set({ motion: "still" });
      assert.equal(koiPond.floats.under, under(p, false), p.id);
      e.set({ motion: "full" });
      e.previews([{ canvas: small(), style: "clean" }]);
      run(200);
      assert.equal(koiPond.floats.under, under(p, !soft), `${p.id}: its small picture`);
      e.destroy();
    }
  }
});

test("every preset of the pond swims, and its water, garden and style are its own", () => {
  for (const p of Scene.parts.POND) {
    // What drawing it takes, where everything is made as it's needed.
    fresh();
    Scene.create(canvas(), { scene: "pond", preset: p.id, style: "clean", motion: "still" }).destroy();
    const needed = theCard().calls.Program;
    fresh({ parallel: true, made: false });
    const e = Scene.create(canvas(), { scene: "pond", preset: p.id, style: "clean", motion: "full" });
    const card = theCard();
    assert.equal(card.calls.Program, needed, `${p.id}: every shader it's drawn with is asked for in the background`);
    page.made = true;
    run(200);
    const was = card.sent.uSpine.join();
    run(500);
    assert.notEqual(card.sent.uSpine.join(), was, `${p.id} swims`);
    assert.deepEqual(card.sent.uPool, p.pool || [0.54, 0.46, 1], p.id);
    if (p.garden && p.garden.groups) assert.deepEqual(card.sent.uGarden, [...koiPond.inks(p.colours, p).garden], p.id);
    assert.deepEqual(card.sent.uBold, [1], p.id);
    card.sprites = [];
    run(40);
    assert.ok(koiPond.floats.under > 0 && card.sprites[0] === koiPond.floats.under, `${p.id}: what lies under the fish, its ripples too, is drawn first`);
    e.set({ style: "dither" });
    run(40);
    assert.deepEqual(card.sent.uBold, [1.6], p.id);
    e.destroy();
  }
});

test("the pond stands still while its engine rests, and goes on from there", () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "pond" });
  const pond = koiPond.now();
  const from = pond.t;
  run(3000);
  assert.ok(pond.t - from > 2.8 && pond.t - from < 3.1, `${pond.t - from}`);
  e.rest(true);
  const at = pond.t;
  const nose = [pond.fish[0].x, pond.fish[0].y];
  run(3_600_000);
  e.resize();
  assert.equal(pond.t, at);
  e.rest(false);
  assert.equal(pond.t, at, "the first frame after it brings no time");
  run(100);
  assert.ok(pond.t - at < 0.15, `${pond.t - at}`);
  assert.ok(Math.hypot(pond.fish[0].x - nose[0], pond.fish[0].y - nose[1]) < 0.02);
  // Another scene shown: nobody moves it.
  e.set({ scene: "ember" });
  const left = pond.t;
  run(2000);
  assert.equal(pond.t, left);
  e.set({ scene: "pond", motion: "subtle" });
  run(2000);
  assert.ok(pond.t - left > 0.7 && pond.t - left < 0.85, `${pond.t - left}`);
  e.destroy();
});

// (What food does to the fish: pondfeed.test.mjs.)
test("fish are fed only in a pond that moves, and with nothing waiting for it but the next frame", () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "horizon" });
  const pond = koiPond.now();
  assert.deepEqual([e.feeds(), e.feed({})], [false, 0]);
  e.set({ scene: "pond", motion: "still" });
  assert.deepEqual([e.feeds(), e.feed({})], [false, 0]);
  e.set({ motion: "full" });
  e.rest(true);
  assert.deepEqual([e.feeds(), e.feed({}), page.waiting.size], [false, 0, 0]);
  e.rest(false);
  assert.equal(e.feeds(), true);
  assert.ok(!pond.food);
  run(1000);
  const waiting = page.waiting.size;
  // On the part of the canvas that's said.
  const fell = e.feed({ x0: 0.5, y0: 0.2, x1: 0.8, y1: 0.6 });
  assert.ok(fell >= 8 && fell <= 14 && pond.food.flakes.length === fell);
  const s0 = 1280 / 1.5;
  for (const { x, y } of pond.food.flakes) {
    const [px, py] = [(x * s0) / 1280, ((780 - s0) / 2 + y * s0) / 780];
    assert.ok(px > 0.499 && px < 0.801 && py > 0.199 && py < 0.601, `${px} ${py}`);
  }
  assert.equal(page.waiting.size, waiting, "no timer of its own");
  e.statsReset();
  run(3000);
  assert.ok(e.stats().frames >= 88 && e.stats().frames <= 91);
  // Hidden meanwhile the food waits with the fish.
  e.rest(true);
  const before = JSON.stringify(pond);
  run(60_000);
  assert.deepEqual([JSON.stringify(pond) === before, page.waiting.size], [true, 0]);
  e.rest(false);
  run(180_000);
  assert.ok(!pond.food, "eaten, and nothing left of it");
  e.destroy();
  // Without the graphics card the pond stands still, whatever motion is chosen.
  fresh({ soft: true });
  const s = Scene.create(canvas(), { scene: "pond" });
  assert.deepEqual([s.feeds(), s.feed({})], [false, 0]);
  s.destroy();
  fresh();
});

test("the overlay's plain ground: in the colours it's given, and never moving", () => {
  assert.ok(!Scene.list().some((s) => s.id === "overlay" || s.id === "none"));
  const opts = choose({ scene: "overlay", overlay: { base: "#01161E", acc: "#124559", acc2: "red" } });
  assert.deepEqual(accentsOf(opts), { acc: "#124559", acc2: DEFAULTS.overlay.acc2 });
  assert.deepEqual(paletteOf(opts), ["#124559", "#01161e"]);
  assert.equal(plainStops(opts).at(-1)[1], "#01161e");
  assert.equal(plainStops(opts)[0][1], "#041f2a");
  assert.equal(settle({ style: "clean" }, opts).overlay.base, "#01161e");
  assert.equal(DEFAULTS.overlay.base, "#101317", "the defaults were changed");
  fresh();
  const e = Scene.create(canvas(), { scene: "horizon" });
  run(500);
  e.set({ scene: "overlay", overlay: { base: "#1e2749" }, motion: "full" });
  e.statsReset();
  assert.deepEqual([e.stats().running, page.waiting.size], [false, 0]);
  run(5000);
  assert.equal(e.stats().frames, 0);
  e.set({ overlay: { acc: "#ffffff" } });
  assert.deepEqual([e.stats().frames, page.waiting.size, e.accents().acc], [1, 0, "#ffffff"]);
  // Clean, whatever the style: one pass, straight to the canvas.
  const { passes } = Sheet.last;
  e.set({ style: "dither" });
  assert.equal(Sheet.last.passes, passes + 1);
  e.set({ scene: "horizon" });
  assert.equal(e.stats().running, true);
  e.destroy();
});

test("a scene that can't be drawn doesn't take the next with it", () => {
  fresh();
  const c = canvas();
  const e = Scene.create(c, { scene: "horizon" });
  const card = Sheet.last;
  page.broken = true;
  e.set({ scene: "halo" });
  assert.deepEqual([e.stats().webgl, e.stats().running, page.waiting.size, c.shown.at(-1).by], [false, false, 0, "2d"]);
  for (const [what, n] of Object.entries(card.alive)) assert.equal(n, 0, `${what} left behind`);
  page.broken = false;
  e.set({ style: "clean" });
  assert.equal(e.stats().webgl, false, "the same scene isn't tried over and over");
  e.set({ scene: "drift" });
  assert.deepEqual([e.stats().webgl, e.stats().running, e.stats().note, c.shown.at(-1).by], [true, true, "", "webgl2"]);
  e.destroy();
});

// --- the previews -----------------------------------------------------------------------

function small(width = 216, height = 76) {
  const c = { width: 1, height: 1, box: { width, height }, copies: [], from: [], getBoundingClientRect() { return this.box; } };
  c.getContext = (kind) => (assert.equal(kind, "2d"), { drawImage: (...a) => { c.from.push(a[0]); c.copies.push(a.slice(1)); } });
  return c;
}

test("previews: a third of the frames each, both at once in Still, none once let go", async () => {
  fresh();
  const e = Scene.create(canvas(), { scene: "eclipse", style: "clean" });
  const card = Sheet.last;
  await arrive();
  const [clean, dither] = [small(), small()];
  const before = { ...card.alive };
  e.previews([{ canvas: clean, style: "clean" }, { canvas: dither, style: "dither" }]);
  e.statsReset();
  clean.copies = [];
  dither.copies = [];
  run(3000);
  const { frames } = e.stats();
  assert.ok(frames >= 88 && frames <= 91, `${frames}: the scene's own rate stays`);
  for (const c of [clean, dither]) {
    assert.ok(Math.abs(c.copies.length - frames / 3) <= 1, `${c.copies.length} of ${frames}`);
    assert.deepEqual([c.width, c.height], [216, 76]);
    // From the sheet's lower left corner, as big as it is.
    assert.deepEqual(c.copies[0], [0, 780 - 76, 216, 76, 0, 0, 216, 76]);
  }
  // The window hidden: nothing, for them neither.
  e.rest(true);
  clean.copies = [];
  dither.copies = [];
  run(5000);
  assert.deepEqual([clean.copies.length, dither.copies.length, page.waiting.size], [0, 0, 0]);
  e.rest(false);
  e.set({ motion: "still" });
  clean.copies = [];
  dither.copies = [];
  e.set({ scene: "horizon" });
  assert.deepEqual([clean.copies.length, dither.copies.length, page.waiting.size], [1, 1, 0]);
  // No scene, or one with no size of its own on the sheet: nothing to show, and nothing breaks.
  e.set({ scene: "none" });
  assert.deepEqual([clean.copies.length, e.stats().webgl], [1, true]);
  e.set({ scene: "eclipse", motion: "full" });
  await arrive();
  run(500);
  e.previews([]);
  assert.deepEqual([card.alive.Texture, card.alive.Framebuffer, card.alive.VertexArray], [before.Texture, before.Framebuffer, before.VertexArray]);
  clean.copies = [];
  run(500);
  assert.equal(clean.copies.length, 0);
  assert.equal(e.stats().running, true);

  // The graphics card drops out and comes back: they do too.
  e.previews([{ canvas: clean, style: "clean" }]);
  card.heard.webglcontextlost({ preventDefault() {} });
  clean.copies = [];
  e.resize();
  assert.equal(clean.copies.length, 0);
  card.heard.webglcontextrestored();
  await arrive();
  run(500);
  assert.ok(clean.copies.length >= 4);
  assert.equal(clean.from.at(-1).by, "webgl2", "after that from a picture handed over: the sheet itself may read black");
  // One that can't be drawn on leaves the scene as it is.
  clean.getContext = () => ({ drawImage() { throw new Error("no"); } });
  e.previews([{ canvas: clean, style: "clean" }]);
  run(500);
  assert.deepEqual([e.stats().running, e.stats().webgl], [true, true]);
  e.destroy();
});

test("nothing the app's content policy refuses", () => {
  const code = readFileSync(new URL("../ui/scene.js", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
  for (const word of ["fetch(", "eval(", "new Function", "innerHTML", "canvas.style", "setAttribute", "http:", "https:"]) {
    assert.ok(!code.includes(word), word);
  }
});

for (const [name, fn] of tests) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}
console.log(`${passed} passed`);
