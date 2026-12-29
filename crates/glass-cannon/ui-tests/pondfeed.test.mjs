// Tests for the food in the koi pond (scene.js): node crates/glass-cannon/ui-tests/pondfeed.test.mjs
// (no test runner needed; it exits non-zero on the first failure). SCENE=<path> tests another
// copy of scene.js. How it looks is not tested here: that needs a browser.

import { createRequire } from "node:module";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Scene = require(process.env.SCENE ? resolve(process.env.SCENE) : "../ui/scene.js");
const { koiPond, POND, PONDS } = Scene.parts;
const { KINDS, FLOATS } = koiPond;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

const FRAME = 1 / 30;
const angle = (d) => Math.atan2(Math.sin(d), Math.cos(d));
// Chance that comes out the same every time.
const chance = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
// About what Home leaves free of a window of 1280 x 780.
const HOME = { x0: 0.19, y0: 0.13, x1: 0.99, y1: 0.63 };
const [W, H] = [1280, 780];
const pondOf = (preset, seed) => {
  const pond = koiPond.at(20, preset);
  koiPond.go(pond, 3 + (seed * 17) % 60);
  return pond;
};
const feed = (pond, preset, rnd, part = HOME) => koiPond.feed(pond, koiPond.open(pond, W, H, preset, part), rnd);
const uneaten = (pond) => (pond.food ? pond.food.flakes.filter((one) => !one.eaten) : []);

const all = new Float32Array(koiPond.MOST_FLOATS * FLOATS);
function floats(pond, preset, still) {
  const count = koiPond.floats(pond, W, H, all, preset, still);
  return Array.from({ length: count }, (_, i) => {
    const [x, y, r, turn, kind, own, alpha] = all.subarray(i * FLOATS, (i + 1) * FLOATS);
    return { x, y, r, turn, kind, own, alpha, under: i < koiPond.floats.under };
  });
}

// How near any fish's nose is to the middle of another's body.
function nearest(pond) {
  let near = 9;
  for (const g of pond.fish) {
    let left = g.long * 1.25;
    let [x, y] = [g.x, g.y];
    for (let k = g.trail.length - 2; k >= 0 && left > 0; k -= 2) {
      for (const f of pond.fish) if (f !== g) near = Math.min(near, Math.hypot(f.x - x, f.y - y));
      left -= Math.hypot(x - g.trail[k], y - g.trail[k + 1]);
      [x, y] = [g.trail[k], g.trail[k + 1]];
    }
  }
  return near;
}

// How much of all the bodies a window of 1280 x 780 shows: 1 all of them, 0 an empty pond.
const EDGE = (1 - (1.5 * H) / W) / 2;
function inSight(pond) {
  const shares = pond.fish.map((f) => {
    let left = f.long * 1.25;
    let [x, y, all, seen] = [f.x, f.y, 0, 0];
    for (let k = f.trail.length - 2; k >= 0 && left > 0; k -= 2) {
      const d = Math.hypot(x - f.trail[k], y - f.trail[k + 1]);
      all += d;
      if (x > 0 && x < 1.5 && y > EDGE && y < 1 - EDGE) seen += d;
      left -= d;
      [x, y] = [f.trail[k], f.trail[k + 1]];
    }
    return seen / all;
  });
  return shares.reduce((sum, one) => sum + one, 0) / shares.length;
}

// Every preset fed a few times from different moments, frame by frame, until it's over.
const SEEDS = [1, 2, 3, 4];
const LONGEST = 100;
const runs = POND.flatMap((preset) => SEEDS.map((seed) => {
  const rnd = chance(seed * 7919);
  const pond = pondOf(preset, seed);
  const start = pond.t;
  const { fish } = pond;
  const run = { preset, seed, pond, count: feed(pond, preset, rnd), first: uneaten(pond).map((one) => ({ ...one })), eaten: [], lost: 0, gone: 0, over: 0, speed: 0, swerve: 0, sharp: 0, step: 0, out: 0, frames: 0, across: 0, moods: new Set(), drift: 0, away: 0, stood: 0, early: 0 };
  const stands = fish.map(() => 0);
  let was = fish.map((f) => ({ x: f.x, y: f.y, a: f.a, v: null, w: 0 }));
  while (pond.food && pond.t < start + 240) {
    // (Where they fall for one alone is still being chosen at first, and nothing of it is drawn.)
    const { tries } = pond.food;
    if (tries && floats(pond, preset).some((one) => one.kind === KINDS.flake)) run.early += 1;
    const before = uneaten(pond).map((one) => ({ one, x: one.x, y: one.y, drawn: one.at - pond.t < 0.4 }));
    koiPond.go(pond, FRAME);
    if (tries) run.first = uneaten(pond).map((one) => ({ ...one }));
    for (const { one, x, y, drawn } of before) {
      if (drawn) run.drift = Math.max(run.drift, Math.hypot(one.x - x, one.y - y));
      if (one.eaten) run.eaten.push({ off: Math.hypot(one.x - fish[one.by].x, one.y - fish[one.by].y), at: pond.t - start, by: one.by });
      else if (!pond.food || !pond.food.flakes.includes(one)) run.lost += 1;
    }
    was = fish.map((f, i) => {
      const l = was[i];
      const v = Math.hypot(f.x - l.x, f.y - l.y) / FRAME;
      const w = angle(f.a - l.a) / FRAME;
      if (l.v !== null) {
        run.speed = Math.max(run.speed, Math.abs(v - l.v));
        run.swerve = Math.max(run.swerve, Math.abs(w - l.w));
      }
      run.step = Math.max(run.step, v);
      stands[i] = v < 0.4 * f.v ? stands[i] + FRAME : 0;
      run.stood = Math.max(run.stood, stands[i]);
      // (Which way it swims is which way it heads: no fish slides sideways.)
      if (v > 0.01) run.sharp = Math.max(run.sharp, Math.abs(angle(Math.atan2(f.y - l.y, f.x - l.x) - f.a)));
      run.moods.add(f.mood || 0);
      const off = Math.max(-f.x, f.x - 1.5, -f.y, f.y - 1);
      if (off > 0.1) run.out += FRAME;
      return { x: f.x, y: f.y, a: f.a, v, w };
    });
    run.frames += 1;
    if (inSight(pond) < 0.4) run.away += FRAME;
    if (fish.length > 1 && nearest(pond) < 0.04) run.across += 1;
    if (!run.gone && !uneaten(pond).length) run.gone = pond.t - start;
  }
  run.over = pond.food ? Infinity : pond.t - start;
  return run;
}));
const each = (fn) => { for (const run of runs) fn(run, `${run.preset.id}, ${run.seed}`); };
const worst = (key) => Math.max(...runs.map((run) => run[key]));

test("a pinch is eight to fourteen flakes, on open water where Home shows it, elsewhere each time", () => {
  each(({ preset, seed, first, count }, who) => {
    assert.ok(count >= 8 && count <= 14 && first.length === count, `${who}: ${count}`);
    const pond = pondOf(preset, seed);
    const s0 = Math.max(W / 1.5, H);
    const lies = floats(pond, preset).filter((one) => !one.under && [KINDS.pad, KINDS.lotus, KINDS.ginkgo, KINDS.maple].includes(one.kind));
    let covered = 0;
    for (const { x, y } of first) {
      const [px, py] = [(W - 1.5 * s0) / 2 + x * s0, (H - s0) / 2 + y * s0];
      assert.ok(px >= HOME.x0 * W - 1 && px <= HOME.x1 * W + 1 && py >= HOME.y0 * H - 1 && py <= HOME.y1 * H + 1, `${who}: ${px} ${py}`);
      if (lies.some((one) => Math.hypot(one.x - px, one.y - py) < one.r)) covered += 1;
    }
    assert.ok(covered <= 2, `${who}: ${covered} on a leaf`);
    // Slightly different: no two of a size, and not all of one shade.
    assert.equal(new Set(first.map((one) => one.size)).size, count);
    assert.ok(Math.max(...first.map((one) => one.own)) - Math.min(...first.map((one) => one.own)) > 0.3, who);
  });
  for (const preset of POND) {
    // (By their middle: one flake may well come down where one did before.)
    const mean = (first, k) => (first.reduce((sum, one) => sum + one[k], 0) / first.length).toFixed(2);
    const places = runs.filter((run) => run.preset === preset).map(({ first }) => `${mean(first, "x")} ${mean(first, "y")}`);
    assert.equal(new Set(places).size, places.length, preset.id);
  }
});

test("a flake goes only into a mouth that has reached it, and no other way", () => {
  each(({ eaten, lost, count, drift, early, preset }, who) => {
    assert.equal(early, 0, who);
    assert.equal(lost, 0, who);
    assert.equal(eaten.length, count, who);
    for (const { off } of eaten) assert.ok(off < 0.009, `${who}: ${off}`);
    // It drifts, and is drawn in at the last, but never leaps there: under 9 pixels a frame.
    assert.ok(drift < 0.01, `${who}: ${drift}`);
    // One after another: a single fish takes no two in one bite.
    if ((preset.school || [1, 1]).length === 1) assert.ok(eaten.filter((one, i) => i && one.at - eaten[i - 1].at < 1e-6).length <= 2, who);
  });
  // Where there are several, more than one of them eats.
  for (const run of runs) if (run.pond.fish.length > 1) assert.ok(new Set(run.eaten.map((one) => one.by)).size > 1, run.preset.id);
});

test("fish that nobody lets near leave the food where it is", () => {
  const pond = koiPond.at(20, POND[0]);
  feed(pond, POND[0], chance(5));
  const { flakes } = pond.food;
  for (let n = 0; n < 30 * 30; n++) {
    // (Put back far away before each step.)
    pond.fish.forEach((f, i) => Object.assign(f, { x: 0.05 + 0.02 * i, y: 0.95 }));
    koiPond.go(pond, FRAME);
  }
  assert.ok(flakes.every((one) => !one.eaten && pond.food.flakes.includes(one)));
});

test(`every preset's flakes are all eaten within ${LONGEST} seconds, and then the fish go back`, () => {
  for (const preset of POND) {
    const mine = runs.filter((run) => run.preset === preset);
    console.log(`   ${preset.id}: eaten after ${mine.map((run) => run.gone.toFixed(0)).join(", ")} s, all as before after ${mine.map((run) => run.over.toFixed(0)).join(", ")} s`);
  }
  each(({ gone, over, moods }, who) => {
    assert.ok(gone > 3 && gone < LONGEST, `${who}: ${gone}`);
    assert.ok(over < 200, `${who}: ${over}`);
    // They noticed, ate, lingered and went back.
    assert.deepEqual([...moods].sort(), [0, 1, 2, 3], who);
  });
});

test("nothing jumps: not a place, not a speed, not the way a fish heads", () => {
  console.log(`   speed changes by at most ${worst("speed").toFixed(3)} a frame, turning by ${worst("swerve").toFixed(2)}, at most ${worst("step").toFixed(3)} a second`);
  each(({ speed, swerve, step, sharp }, who) => {
    // (It swims 0.04 to 0.15 a second.)
    assert.ok(speed < 0.02, `${who}: ${speed}`);
    assert.ok(swerve < 0.9, `${who}: ${swerve}`);
    assert.ok(step < 0.17, `${who}: ${step}`);
    assert.ok(sharp < 0.05, `${who}: ${sharp}`);
  });
});

test("the fish stay in their water", () => {
  each(({ out, over }, who) => assert.ok(out < 0.25 * over && out < 25, `${who}: ${out.toFixed(0)} of ${over.toFixed(0)} s far out`));
});

test("nobody who feeds them is left with an empty pond, nor with fish that stand about", () => {
  // (A fish as long as half the pond that turned the wrong way after its meal was gone for half a minute.)
  const more = POND.filter((p) => p.school).flatMap((preset) => [11, 12, 13, 14, 15, 16].map((seed) => {
    const pond = pondOf(preset, seed);
    feed(pond, preset, chance(seed * 7919));
    let away = 0;
    for (let n = 0; n < 30 * 60; n++) {
      koiPond.go(pond, FRAME);
      if (inSight(pond) < 0.4) away += FRAME;
    }
    return { preset, away };
  }));
  for (const preset of POND) {
    const away = [...runs, ...more].filter((run) => run.preset === preset).map((run) => run.away);
    const stood = runs.filter((run) => run.preset === preset).map((run) => run.stood);
    console.log(`   ${preset.id}: most of them out of sight for ${Math.max(...away).toFixed(1)} s at worst; one stood for ${Math.max(...stood).toFixed(1)} s`);
    assert.ok(Math.max(...away) < 6.5, `${preset.id}: ${away.map((s) => s.toFixed(1))}`);
    assert.ok(away.reduce((sum, s) => sum + s, 0) / away.length < 1, `${preset.id}: ${away.map((s) => s.toFixed(1))}`);
    assert.ok(Math.max(...stood) < 8, `${preset.id}: ${stood.map((s) => s.toFixed(1))}`);
  }
});

test("they swim over each other no more than ever: the six less, the three and the two hardly", () => {
  const share = (id) => {
    const mine = runs.filter((run) => run.preset.id === id);
    return mine.reduce((sum, run) => sum + run.across, 0) / mine.reduce((sum, run) => sum + run.frames, 0);
  };
  const pond = pondOf(POND[0], 1);
  let usual = 0;
  for (let n = 0; n < 3000; n++) {
    koiPond.go(pond, FRAME);
    if (nearest(pond) < 0.04) usual += 1 / 3000;
  }
  console.log(`   of the time: the six ${(share("blaze") * 100).toFixed(0)}% (unfed ${(usual * 100).toFixed(0)}%), the three ${(share("trio") * 100).toFixed(1)}%, the two ${(share("yinyang") * 100).toFixed(1)}%`);
  assert.ok(share("blaze") < usual, `${share("blaze")} ${usual}`);
  assert.ok(share("trio") < 0.05 && share("yinyang") < 0.05, `${share("trio")} ${share("yinyang")}`);
});

test("afterwards they do what they did: the row abreast, the circle round its middle, the others on their ways", () => {
  each(({ preset, pond }, who) => {
    const { swim } = pond;
    koiPond.go(pond, 60);
    assert.ok(!pond.food && pond.fish.every((f) => !f.mood), who);
    if (swim.way === "circle") {
      const { r, at = [0.75, 0.5], wander } = swim;
      for (let n = 0; n < 20; n++) {
        koiPond.go(pond, 1);
        const { t } = pond;
        const mid = [at[0] + wander[0] * Math.sin(t * 0.061), at[1] + wander[1] * Math.sin(t * 0.047 + 1)];
        for (const f of pond.fish) assert.ok(Math.abs(Math.hypot(f.x - mid[0], f.y - mid[1]) - r) < 0.075 * r + 0.03, `${who}: ${Math.hypot(f.x - mid[0], f.y - mid[1])}`);
        // The same way round as ever, and opposite each other.
        for (const f of pond.fish) assert.ok(Math.cos(f.a - Math.atan2(f.y - mid[1], f.x - mid[0]) - (Math.sign(swim.turn) * Math.PI) / 2) > 0.9, who);
        if (pond.fish.length === 2) assert.ok(Math.hypot(pond.fish[0].x - pond.fish[1].x, pond.fish[0].y - pond.fish[1].y) > 1.8 * r, who);
      }
    } else if (swim.way === "abreast") {
      const { lead } = pond;
      assert.deepEqual(pond.fish.map((f) => f.slot.join()).sort(), preset.school.map((k) => k.slot.join()).sort());
      for (let n = 0; n < 20; n++) {
        koiPond.go(pond, 1);
        const [c, s] = [Math.cos(lead.row), Math.sin(lead.row)];
        for (const f of pond.fish) assert.ok(Math.hypot(lead.x - c * f.slot[0] - s * f.slot[1] - f.x, lead.y - s * f.slot[0] + c * f.slot[1] - f.y) < 0.09, who);
      }
    }
  });
});

test("their fins trail softly all the while: no point of them jumps", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  for (const preset of POND.filter((p) => p.school)) {
    const pond = pondOf(preset, 2);
    const usual = Math.max(...preset.school.map((k) => k.long)) * 1.25 * 0.225 * 900;
    let [was, last] = [null, null];
    let [most, jerk] = [0, 0];
    feed(pond, preset, chance(77));
    for (let n = 0; n < 30 * 60; n++) {
      koiPond.go(pond, FRAME);
      koiPond.pose(pond, 1350, 900, spines, poses);
      const now = preset.school.map(({ fins }, i) => {
        const edges = new Float32Array(koiPond.SHEETS * 2 * koiPond.EDGE * 2);
        koiPond.sheets(pond, 1350, 900, i, fins, spines, edges);
        return edges.slice(0, fins.sheets.length * 2 * koiPond.EDGE * 2);
      });
      if (was) now.forEach((edges, i) => {
        for (let k = 0; k < edges.length; k += 2) {
          const [vx, vy] = [edges[k] - was[i][k], edges[k + 1] - was[i][k + 1]];
          most = Math.max(most, Math.hypot(vx, vy));
          if (last) jerk = Math.max(jerk, Math.hypot(vx - was[i][k] + last[i][k], vy - was[i][k + 1] + last[i][k + 1]));
        }
      });
      [last, was] = [was, now];
    }
    console.log(`   ${preset.id}: at most ${(most / usual).toFixed(2)} of a body's width a frame, its speed changes by ${(jerk / usual).toFixed(3)}`);
    assert.ok(most / usual < 0.25 && jerk / usual < 0.025, `${preset.id}: ${most / usual} ${jerk / usual}`);
  }
});

test("nothing stands in the water: a flake's rings start small, spread and are gone; a taken one shrinks away", () => {
  const preset = POND.find((p) => p.id === "opal");
  const pond = pondOf(preset, 1);
  feed(pond, preset, chance(9));
  const rings = new Map();
  const sizes = new Map();
  let seen = 0;
  for (let n = 0; n < 30 * 60 && pond.food; n++) {
    koiPond.go(pond, FRAME);
    const now = floats(pond, preset);
    // (A tail's ripple is a single arc, larger; a ring's are two, opposite.)
    const small = new Map((pond.food ? pond.food.rings : []).map((one) => [one, one]));
    for (const ring of small.keys()) {
      const arcs = now.filter((one) => one.under && one.kind === KINDS.wave && (one.turn === Math.fround(ring.turn) || one.turn === Math.fround(ring.turn + Math.PI)));
      if (!arcs.length) continue;
      assert.equal(arcs.length, 2);
      const was = rings.get(ring);
      if (was) assert.ok(arcs[0].r > was.r, "it's on its way every frame");
      else {
        seen += 1;
        assert.ok(arcs[0].r < 16, `${arcs[0].r}`);
      }
      rings.set(ring, { r: arcs[0].r, alpha: arcs[0].alpha });
    }
    for (const [ring, was] of rings) {
      if (small.has(ring)) continue;
      assert.ok(was.alpha < 0.05 && was.r < 60, `${was.alpha} ${was.r}`);
      rings.delete(ring);
    }
    for (const one of pond.food ? pond.food.flakes : []) {
      if (!one.eaten) continue;
      const drawn = now.find((f) => f.kind === KINDS.flake && f.own === Math.fround(one.own));
      if (!drawn) continue;
      if (sizes.has(one)) assert.ok(drawn.r < sizes.get(one));
      sizes.set(one, drawn.r);
    }
  }
  assert.ok(!pond.food && sizes.size >= 8 && seen >= 16, `${sizes.size} ${seen}`);
  // Standing still there are none, as there are no ripples: a line that doesn't spread would stay.
  const held = pondOf(preset, 1);
  feed(held, preset, chance(9));
  koiPond.go(held, 1.3);
  assert.ok(held.food.rings.length > 0 && floats(held, preset).some((one) => one.kind === KINDS.wave));
  assert.ok(floats(held, preset).some((one) => one.kind === KINDS.flake));
  assert.ok(!floats(held, preset, true).some((one) => one.kind === KINDS.wave || one.kind === KINDS.flake));
});

test("they come faster than they roam, and slow down at a flake", () => {
  for (const id of ["blaze", "goldenlotus"]) {
    const preset = POND.find((p) => p.id === id);
    const pond = pondOf(preset, 3);
    feed(pond, preset, chance(3));
    let [far, near] = [0, []];
    for (let n = 0; n < 30 * 20 && uneaten(pond).length; n++) {
      koiPond.go(pond, FRAME);
      for (const f of pond.fish) {
        if (f.mood !== 1 || !f.pace) continue;
        far = Math.max(far, f.pace / f.v);
        if (f.goal && f.goal.far < 0.03) near.push(f.pace / f.v);
      }
    }
    near.sort((a, b) => a - b);
    assert.ok(far > 1.6, `${id}: ${far}`);
    assert.ok(near.length && near[near.length >> 1] < 1.2, `${id}: ${near[near.length >> 1]}`);
  }
});

test("pressed again and again there's more food, up to a limit, and it's eaten all the same", () => {
  const preset = POND.find((p) => p.id === "trio");
  const pond = pondOf(preset, 1);
  const rnd = chance(21);
  let fell = 0;
  for (let n = 0; n < 12; n++) {
    fell += feed(pond, preset, rnd);
    koiPond.go(pond, 0.4);
  }
  const { length } = pond.food.flakes;
  assert.ok(length > 14 && length <= 28 && fell >= length, `${length} ${fell}`);
  assert.equal(feed(pond, preset, rnd), 28 - length);
  const { t } = pond;
  while (pond.food && pond.t < t + 300) koiPond.go(pond, FRAME);
  assert.ok(!pond.food);
  // On their way back they turn round for more.
  feed(pond, preset, rnd);
  while (!pond.fish.some((f) => f.mood === 3)) koiPond.go(pond, FRAME);
  feed(pond, preset, rnd);
  koiPond.go(pond, 2);
  assert.ok(pond.fish.every((f) => f.mood === 1), `${pond.fish.map((f) => f.mood)}`);
});

test("more for a fish that's alone falls among what's there, not somewhere else to swim to and fro for", () => {
  for (const id of ["blackgold", "goldenlotus"]) for (const seed of SEEDS) {
    const preset = POND.find((p) => p.id === id);
    const pond = pondOf(preset, seed);
    const rnd = chance(seed * 31);
    const { t } = pond;
    // (At once, while its place is still being chosen; and again after that.)
    let fell = feed(pond, preset, rnd) + feed(pond, preset, rnd);
    koiPond.go(pond, 0.5);
    fell += feed(pond, preset, rnd);
    const now = uneaten(pond);
    assert.equal(now.length, fell);
    for (const one of now) assert.ok(now.filter((other) => Math.hypot(other.x - one.x, other.y - one.y) < 0.12).length >= 3, `${id}, ${seed}`);
    const long = (k) => Math.max(...now.map((one) => one[k])) - Math.min(...now.map((one) => one[k]));
    assert.ok(Math.hypot(long("x"), long("y")) < 0.45, `${id}, ${seed}: ${long("x")} ${long("y")}`);
    while (uneaten(pond).length && pond.t < t + 200) koiPond.go(pond, FRAME);
    assert.ok(pond.t < t + 60, `${id}, ${seed}: ${pond.t - t}`);
  }
});

test("a pond nobody fed swims as if there was no food in the world", () => {
  const state = (pond) => JSON.stringify(pond);
  for (const preset of POND) {
    const alone = koiPond.at(20, preset);
    for (let n = 0; n < 300; n++) koiPond.go(alone, FRAME);
    // The same with another one fed beside it, frame about.
    const beside = koiPond.at(20, preset);
    const other = koiPond.at(20, POND[7]);
    feed(other, POND[7], chance(4));
    for (let n = 0; n < 300; n++) {
      koiPond.go(other, FRAME);
      koiPond.go(beside, FRAME);
      floats(other, POND[7]);
    }
    assert.equal(state(beside), state(alone), preset.id);
    assert.ok(!alone.food && alone.fish.every((f) => !f.mood && f.more === 0));
    assert.ok(!floats(alone, preset).some((one) => one.kind === KINDS.flake));
    // And asking where food could fall moves nothing.
    koiPond.open(alone, W, H, preset, HOME);
    assert.equal(state(beside), state(alone), preset.id);
  }
});

test("in Subtle motion it goes at Subtle's pace, and at rest not at all", () => {
  const preset = POND.find((p) => p.id === "opal");
  const pond = koiPond.now(preset);
  feed(pond, preset, chance(8));
  let ms = 1000;
  koiPond.tick(ms, 0, 0.4, preset);
  const start = pond.t;
  for (let n = 0; n < 60; n++) koiPond.tick((ms += 1000 / 30), FRAME, 0.4, preset);
  assert.ok(Math.abs(pond.t - start - 0.8) < 1e-6);
  const { flakes } = pond.food;
  // (They fall over 1.1 s: some are down, not all.)
  assert.ok(flakes.some((one) => one.wet) && flakes.some((one) => !one.wet));
  const before = JSON.stringify(pond);
  koiPond.tick((ms += 60_000), 0, 0.4, preset);
  const { seen, ...rest } = JSON.parse(JSON.stringify(pond));
  assert.deepEqual(rest, (({ seen: _, ...was }) => was)(JSON.parse(before)));
});

test("in any window the food falls where it can be seen and reached", () => {
  for (const [w, h, part] of [[1280, 780, {}], [3840, 2160, HOME], [1280, 780, { x0: 0.5, y0: 0.4, x1: 0.52, y1: 0.42 }], [900, 1400, HOME], [2560, 700, HOME], [1280, 780, { x0: 0, y0: 0, x1: 0.01, y1: 0.01 }]]) {
    for (const preset of [POND[0], POND[3], POND[7]]) {
      const pond = koiPond.at(20, preset);
      const { ax, ay, bx, by } = koiPond.open(pond, w, h, preset, part);
      assert.ok(ax >= 0.2 && bx <= 1.3 && ay >= 0.2 && by <= 0.8 && ax <= bx && ay <= by, `${[ax, bx, ay, by]}`);
      assert.ok(koiPond.feed(pond, koiPond.open(pond, w, h, preset, part), chance(2)) >= 8);
      for (const one of pond.food.flakes) assert.ok(one.x >= ax && one.x <= bx && one.y >= ay && one.y <= by);
    }
  }
});

test("both of the shaders that draw what floats know a flake", () => {
  for (const name of ["floats", "garden"]) assert.ok(PONDS.find(([n]) => n === name)[2].includes(`kind == ${KINDS.flake}`), name);
});

console.log(`${passed} passed`);
