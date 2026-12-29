// Tests for the koi pond in scene.js: node crates/glass-cannon/ui-tests/pond.test.mjs
// (no test runner needed; it exits non-zero on the first failure). What the pond looks like
// is not tested here: that needs a browser. SCENE=<path> tests another copy of scene.js.

import { createRequire } from "node:module";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Scene = require(process.env.SCENE ? resolve(process.env.SCENE) : "../ui/scene.js");
const { koiPond, POND, PONDS, settle, paletteOf, accentsOf, plainStops, DEFAULTS } = Scene.parts;

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

const places = (pond) => pond.fish.map((f) => [f.x, f.y, f.a]);
const angle = (d) => Math.atan2(Math.sin(d), Math.cos(d));

// Made-up presets for what none in the list may use: two that circle, three abreast, every kind of
// thing that floats, and a fish with short fins in a school of its own.
const FINS = { tail: 1.2, front: 0.5, rear: 0.4 };
const MADE = [
  { id: "made-round", colours: POND[0].colours, inks: [2, "#102030"], sign: ["moon", "#ffffff"], swim: { way: "circle", r: 0.23, turn: -0.3 }, garden: { petals: { count: 0 } },
    school: [{ x: 0.6, y: 0.4, turn: 0, long: 0.26, skin: { body: 0 }, fins: FINS }, { x: 0.9, y: 0.6, turn: 3, long: 0.26, skin: { body: 3, rim: [4, 0.5], sheen: [0, 1, 0.5] }, fins: FINS }] },
  { id: "made-row", colours: POND[0].colours, swim: { way: "abreast" },
    school: [[0, -0.3], [0.06, 0], [-0.03, 0.3]].map((slot, i) => ({ x: 0, y: 0, turn: 0, slot, long: 0.2, skin: { body: i % 2 }, ...(i ? { fins: FINS } : {}) })),
    garden: { inks: [5, "#d8a040", [4, "#ffffff", 0.5]], groups: [
      { at: [0.1, 0.2], bob: 3, sway: 0.1, cast: 0.4, things: [["maple", 0, 0, 40, 0.6, 0], ["ginkgo", 90, 30, 30, 2.6, 1], ["leaf", 20, 5, 9, 1, 2], ["blossom", 5, 5, 20, 0, 2], ["twig", 0, 0, 90, 1, 2]] },
      { at: [0.5, 0.5], under: true, things: [["glow", 0, 0, 160, 0, 2, 0.3], ["moon", 0, 0, 46, 0, 2]] },
      { at: [0.9, 0.9], drift: [-0.004, 0.002], things: [["leaf", 0, 0, 9, 1, 2]] },
    ] } },
];
const ALL = [...POND, ...MADE];
// The inks named in a skin's `fine`, and in fins cut to measure.
const fineInks = ({ fine }) => (fine ? [...["light", "shade", "hair", "eyes", "back"].flatMap((k) => (fine[k] ? [fine[k][0]] : [])), ...(fine.crest || []).slice(0, 2), ...(fine.barbel >= 0 ? [fine.barbel] : []), ...(fine.blocks ? [fine.blocks.ink, ...(fine.blocks.hem || []).slice(0, 1)] : [])] : []);
const sheetInks = ({ sheets, hem, play }) => (sheets ? [...(hem || []).slice(0, 1), ...(play || []).slice(0, 2), ...sheets.flatMap((one) => [one.root, one.tip, one.ray, one.streak && one.streak[0]].filter((n) => n !== undefined))] : []);

test("the pond is in the list, with its presets and picker labels", () => {
  const pond = Scene.list().find((s) => s.id === "pond");
  assert.equal(pond.kind, "colour");
  assert.deepEqual(pond.presets.map((p) => p.id), ["blaze", "koi", "goldenlotus", "blackgold", "opal", "silvermoon", "slateblossom", "trio", "whitescarlet", "yinyang"]);
  assert.equal(pond.presets[0].colours.length, 6);
  assert.deepEqual(pond.presets[0].labels, ["Koi light", "Koi bright", "Lily pads", "Water", "Depth", "Flowers"]);
  for (const p of pond.presets) assert.equal(p.labels.length, 6, p.id);
  // What the tiles are drawn from: the two first ponds' as before, a school's fish by their colours.
  assert.deepEqual(pond.presets.slice(0, 2).map((p) => [p.fish, p.tile]), [[[1, 1, 1, 1, 0, 1], undefined], [[0, 0, 0, 1, 1, 0], undefined]]);
  assert.deepEqual(pond.presets[2].tile, { fish: [{ body: [1, 0, 0.12], fin: 1, mark: null, long: true }], sign: ["pad", 2] });
  // Where a fish's own inks would be lost on a tile, its `tile` says others.
  const tile = (id) => pond.presets.find((p) => p.id === id).tile;
  assert.deepEqual(tile("blackgold"), { fish: [{ body: [5, 0, 0.3], fin: 1, mark: null, long: true }], sign: ["ginkgo", 2] });
  assert.deepEqual([tile("silvermoon").sign, tile("slateblossom").sign, tile("opal").sign], [["moon", 2], ["blossom", 5], null]);
  // Three fish, one, and two; the black one lighter than it is, or it'd be lost.
  assert.deepEqual(["trio", "whitescarlet", "yinyang"].map((id) => [tile(id).fish.length, tile(id).sign]), [[3, null], [1, ["maple", 5]], [2, null]]);
  assert.deepEqual(tile("trio").fish[2], { body: [2, 0, 0.12], fin: [2, 0, 0.3], mark: null, long: true });
});

test("Trio, White scarlet and Yin yang are the fish of the owner's pictures", () => {
  const [trio, scarlet, pair] = ["trio", "whitescarlet", "yinyang"].map((id) => POND.find((p) => p.id === id));
  const bodies = (p) => p.school.map(({ skin }) => koiPond.inkOf(skin.body < 2 ? skin.body : p.inks[skin.body - 3], p.colours));
  const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // An orange one, a white one and a black one, with no patches, side by side.
  const [orange, white, black] = bodies(trio);
  assert.ok(orange[0] > 0.85 && orange[2] < 0.2 && light(white) > 0.8 && light(black) < 0.13, `${[orange, white, black]}`);
  assert.equal(trio.swim.way, "abreast");
  assert.ok(trio.school.every(({ skin }) => !skin.patches && !(skin.fine.blocks)));
  // Two, three and five lobes to their tails, and a strand on the first.
  assert.deepEqual(trio.school.map(({ fins }) => fins.sheets.filter((one) => one.tail).length), [3, 3, 5]);
  // A white one with fourteen blocks of scarlet in all, its tail longer than itself.
  assert.ok(light(bodies(scarlet)[0]) > 0.8);
  const { blocks } = scarlet.school[0].skin.fine;
  assert.deepEqual([blocks.ink, blocks.at.length], [8, 14]);
  const red = koiPond.inkOf(scarlet.inks[blocks.ink - 3], scarlet.colours);
  assert.ok(red[0] > 0.85 && red[1] < 0.3 && red[2] < 0.2, `${red}`);
  assert.ok(scarlet.school[0].fins.tail > 1);
  // A white one and an indigo one, round one middle; the gold is the launcher's accent.
  const [pale, indigo] = bodies(pair);
  assert.ok(light(pale) > 0.8 && light(indigo) < 0.15 && indigo[2] > 2 * indigo[0], `${pale} ${indigo}`);
  assert.equal(pair.swim.way, "circle");
  assert.equal(accentsOf(settle({ scene: "pond", preset: "yinyang" }, DEFAULTS)).acc, "#c98d62");
});

test("in a school no nose ever meets another fish's body", () => {
  for (const id of ["trio", "yinyang"]) {
    const pond = koiPond.at(20, POND.find((p) => p.id === id));
    let near = 9;
    for (let n = 0; n < 600 * 10; n++) {
      koiPond.go(pond, 0.1);
      for (const g of pond.fish) {
        let left = g.long * 1.25;
        let [x, y] = [g.x, g.y];
        for (let k = g.trail.length - 2; k >= 0 && left > 0; k -= 2) {
          for (const f of pond.fish) if (f !== g) near = Math.min(near, Math.hypot(f.x - x, f.y - y));
          left -= Math.hypot(x - g.trail[k], y - g.trail[k + 1]);
          [x, y] = [g.trail[k], g.trail[k + 1]];
        }
      }
    }
    // A body is 0.07 to 0.08 wide, so this is clear of its side.
    console.log(`   ${id}: a nose never nearer than ${near.toFixed(3)} to the middle of another's body`);
    assert.ok(near > 0.05, `${id}: ${near}`);
  }
});

test("a preset is whole: its fish, their inks and what floats are all there", () => {
  for (const p of ALL) {
    const own = p.inks || [];
    assert.ok(own.length <= koiPond.INKS - 3, p.id);
    for (const say of own) assert.ok(koiPond.inkOf(say, p.colours).every((v) => v >= 0 && v <= 1), `${p.id}: ${say}`);
    const ink = (n) => assert.ok(Number.isInteger(n) && n >= 0 && n < 3 + own.length, `${p.id}: ink ${n}`);
    if (p.school) {
      assert.ok(p.school.length >= 1 && p.school.length <= koiPond.FISH, p.id);
      for (const { skin, fins, slot, long } of p.school) {
        // (Black gold and Opal are as big as in their pictures: a test of their own, below.)
        assert.ok(long > 0.1 && long < (["blackgold", "opal"].includes(p.id) ? 0.6 : 0.45), p.id);
        ink(skin.body);
        for (const [, , , n] of skin.patches || []) ink(n);
        if (skin.rim) ink(skin.rim[0]);
        if (skin.sheen) skin.sheen.slice(0, 2).forEach(ink);
        fineInks(skin).forEach(ink);
        if (fins) {
          sheetInks(fins).forEach(ink);
          for (const k of fins.sheets ? ["tail"] : ["tail", "front", "rear"]) assert.ok(fins[k] > 0, `${p.id}: ${k}`);
          for (const k of ["root", "tip", "ray"]) if (fins[k] !== undefined) ink(fins[k]);
        }
        assert.equal(!!slot, !!p.swim && p.swim.way === "abreast", p.id);
      }
    }
    const { groups = [], inks = [], pads = [], lotuses = [] } = p.garden || {};
    assert.ok(inks.length <= 6);
    for (const [kind, x, y, size, turn, n = 0] of groups.flatMap((g) => g.things)) {
      assert.ok(koiPond.KINDS[kind] > koiPond.KINDS.wave, `${p.id}: ${kind}`);
      assert.ok([x, y, turn].every(Number.isFinite) && size > 0 && n < inks.length, `${p.id}: ${kind} ${n}`);
    }
    for (const one of [...pads, ...lotuses]) assert.ok(one.length >= 4 && one.every(Number.isFinite), p.id);
  }
});

test("ten minutes of swimming: no sharp turns, and nobody leaves", () => {
  const pond = koiPond.at(20);
  let turn = 0;
  let out = 0;
  let slow = 9;
  let fast = 0;
  for (let n = 0; n < 600 * 30; n++) {
    const before = places(pond);
    koiPond.go(pond, 1 / 30);
    pond.fish.forEach((f, i) => {
      const [x, y, a] = before[i];
      const v = Math.hypot(f.x - x, f.y - y) * 30;
      turn = Math.max(turn, Math.abs(angle(f.a - a)) * 30);
      out = Math.max(out, -f.x, f.x - 1.5, -f.y, f.y - 1);
      slow = Math.min(slow, v);
      fast = Math.max(fast, v);
    });
  }
  console.log(`   turning at most ${turn.toFixed(3)} rad/s, at most ${out.toFixed(3)} past the edge, ${slow.toFixed(3)} to ${fast.toFixed(3)} a second`);
  assert.ok(turn <= 0.7 + 1e-9);
  // 0.0505 in this run; over many hours a fish now and then gets 0.12 out, for a moment.
  assert.ok(out < 0.06);
  assert.ok(slow > 0.03 && fast < 0.08);
  assert.ok(Math.abs(pond.t - 620) < 1e-6);
});

test("a preset's own fish turn no sharper, don't get lost, and keep off each other", () => {
  for (const p of ALL.filter((x) => x.school)) {
    const pond = koiPond.at(20, p);
    assert.equal(pond.fish.length, p.school.length);
    let turn = 0;
    let out = 0;
    let away = 0;
    let near = 9;
    let [slow, fast] = [9, 0];
    for (let n = 0; n < 600 * 30; n++) {
      const before = places(pond);
      koiPond.go(pond, 1 / 30);
      pond.fish.forEach((f, i) => {
        const [x, y, a] = before[i];
        const v = Math.hypot(f.x - x, f.y - y) * 30;
        turn = Math.max(turn, Math.abs(angle(f.a - a)) * 30);
        const off = Math.max(-f.x, f.x - 1.5, -f.y, f.y - 1);
        out = Math.max(out, off);
        if (off > 0) away += 1;
        [slow, fast] = [Math.min(slow, v), Math.max(fast, v)];
        for (const g of pond.fish) if (g !== f) near = Math.min(near, Math.hypot(g.x - f.x, g.y - f.y));
      });
    }
    away /= 600 * 30 * pond.fish.length;
    console.log(`   ${p.id}: turning at most ${turn.toFixed(2)} rad/s, at most ${out.toFixed(2)} past the edge, there ${(away * 100).toFixed(1)}% of the time, ${slow.toFixed(3)} to ${fast.toFixed(3)} a second${pond.fish.length > 1 ? `, noses never nearer than ${near.toFixed(2)}` : ""}`);
    assert.ok(turn <= 0.75, p.id);
    assert.ok(out < 0.2 && away < 0.06, `${p.id}: ${out} ${away}`);
    assert.ok(slow > 0.02 && fast < 0.11, `${p.id}: ${slow} ${fast}`);
    if (p.swim && p.swim.way) assert.ok(near > 0.15, `${p.id}: ${near}`);
  }
});

// Measured in the owner's pictures: how long the body is along its spine, as a share of the picture's width.
const PICTURED = { blackgold: 1875 / 3840, opal: 1627 / 3840 };
test("Black gold and Opal are as big as in their pictures, whole in the window, and clear of the menu", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  for (const [id, share] of Object.entries(PICTURED)) {
    const p = POND.find((one) => one.id === id);
    assert.ok(Math.abs((p.school[0].long * 1.25) / 1.5 / share - 1) < 0.01, `${id}: ${(p.school[0].long * 1.25) / 1.5} of the width`);
    for (const [w, h, menu] of [[1280, 780, 224], [3840, 2160, 224]]) {
      const pond = koiPond.at(20, p);
      let [out, under, bent, n] = [0, 0, 0, 0];
      for (let i = 0; i < 20 * 60 * 2; i++) {
        koiPond.go(pond, 0.5);
        koiPond.pose(pond, w, h, spines, poses);
        const at = Array.from({ length: koiPond.SPINE }, (_, k) => [spines[k * 2], spines[k * 2 + 1]]);
        out += at.filter(([x, y]) => x < 0 || y < 0 || x > w || y > h).length;
        under += at.filter(([x]) => x < menu).length;
        n += at.length;
        const way = (k) => Math.atan2(at[k + 1][1] - at[k][1], at[k + 1][0] - at[k][0]);
        bent = Math.max(bent, Math.abs(Array.from({ length: koiPond.SPINE - 2 }, (_, k) => angle(way(k + 1) - way(k))).reduce((a, b) => a + b)));
      }
      console.log(`   ${id}, ${w} x ${h}: ${((out * 100) / n).toFixed(1)}% of its back past the window's edge, ${((under * 100) / n).toFixed(1)}% under the menu, bent by at most ${bent.toFixed(2)} rad`);
      assert.ok(out / n < 0.01 && under / n < 0.01, `${id}, ${w} x ${h}: ${out / n} ${under / n}`);
      // (More than this and its nose would come round to its own tail.)
      assert.ok(bent < 3, `${id}: ${bent}`);
    }
  }
});

test("Black gold's water in Dither is one even pattern: no patch of light with an edge in it", () => {
  const p = POND.find((one) => one.id === "blackgold");
  // The lit water, the water, and the depth: in each of a pattern's sixteen cells all three are the same.
  const { water } = koiPond.inks(p.colours, p);
  for (let c = 0; c < 3; c++) for (let i = 0; i < 16; i++) {
    const [lit, plain, deep] = [0, 1, 2].map((n) => Scene.parts.ditherLevel(water[n * 3 + c], i & 3, i >> 2));
    assert.ok(lit === plain && plain === deep, `channel ${c}, cell ${i}: ${lit} ${plain} ${deep}`);
  }
});

test("the trail stays short, and is long enough for the fins that lie along it", () => {
  const pond = koiPond.at(20);
  koiPond.go(pond, 60);
  for (const f of pond.fish) assert.ok(f.trail.length === 200, `${f.trail.length}`);
  for (const p of ALL.filter((x) => x.school)) {
    const own = koiPond.at(20, p);
    koiPond.go(own, 60);
    own.fish.forEach((f, i) => {
      assert.ok(f.trail.length <= f.keep && f.keep <= 900, `${p.id}: ${f.trail.length}`);
      let long = 0;
      for (let k = 2; k < f.trail.length; k += 2) long += Math.hypot(f.trail[k] - f.trail[k - 2], f.trail[k + 1] - f.trail[k - 1]);
      const { fins } = p.school[i];
      assert.ok(long > f.long * 1.25 * (1 + (fins ? fins.tail : 0)), `${p.id}, fish ${i}: ${long}`);
    });
  }
});

test("nothing stands in the water: every ripple comes from a fish's tail, spreads and is gone", () => {
  // The owner's rule. What's drawn on the water under the fish is ripples alone, but for a
  // preset's own things there (a moon); and twelve seconds of them are followed.
  const floats = new Float32Array(koiPond.MOST_FLOATS * koiPond.FLOATS);
  for (const p of ALL) {
    const pond = koiPond.at(20, p);
    const kept = new Map();
    let most = 0;
    let born = 0;
    for (let n = 0; n < 12 * 30; n++) {
      koiPond.go(pond, 1 / 30);
      koiPond.floats(pond, 1280, 780, floats, p);
      const own = p.garden && p.garden.groups ? p.garden.groups.filter((g) => g.under).flatMap((g) => g.things.map((t) => koiPond.KINDS[t[0]])) : [];
      const now = new Set();
      let waves = 0;
      for (let i = 0; i < koiPond.floats.under; i++) {
        const [x, y, r, turn, kind, crest, alpha] = floats.subarray(i * koiPond.FLOATS, (i + 1) * koiPond.FLOATS);
        if (i < own.length) { assert.equal(kind, own[i], p.id); continue; }
        assert.equal(kind, koiPond.KINDS.wave, `${p.id}: only ripples`);
        waves += 1;
        const id = [x, y, turn].join();
        now.add(id);
        const ring = r - 1.5 * crest;
        const was = kept.get(id);
        if (was) {
          // On its way every frame: over 20 pixels a second in this small window, a swell's own width in well under one.
          assert.ok((ring - was.ring) * 30 > 20, `${p.id}: ${(ring - was.ring) * 30}`);
          assert.ok(crest / ((ring - was.ring) * 30) < 0.95, `${p.id}: ${crest / ((ring - was.ring) * 30)}`);
          kept.set(id, { ...was, ring, alpha, age: was.age + 1 / 30 });
        } else {
          if (n > 3) {
            born += 1;
            assert.ok(ring < 16, `${p.id}: it starts small, ${ring}`);
            // Where a tail is: a body's length back from some nose, not further.
            const s0 = 1280 / 1.5;
            const from = Math.min(...pond.fish.map((f) => Math.abs(Math.hypot((x - f.x * s0), (y - ((780 - s0) / 2 + f.y * s0))) / (f.long * 1.25 * s0) - 0.8)));
            assert.ok(from < 0.35, `${p.id}: ${from}`);
          }
          kept.set(id, { ring, alpha, age: 0 });
        }
      }
      for (const [id, was] of kept) {
        if (now.has(id)) continue;
        assert.ok(was.alpha < 0.02, `${p.id}: it fades out, ${was.alpha}`);
        assert.ok(was.age < koiPond.RIPPLE_LIFE + 0.1);
        kept.delete(id);
      }
      most = Math.max(most, waves);
    }
    assert.ok(born >= pond.fish.length * 4, `${p.id}: ${born}`);
    assert.ok(most <= pond.fish.length * 4, `${p.id}: ${most} at once`);
  }
  // And the water's own shader has no lines in it: soft noise and one gradient.
  const water = PONDS.find(([name]) => name === "pond")[2].replace(/\/\/.*$/gm, "").split("void main()")[1];
  assert.ok(!/uPose|for \(|abs\(|exp\(/.test(water), "nothing thin, nothing round the fish");
  assert.equal(water.split("smoothed(").length - 1, 1);
  // Nor is the light of the ripples used in it, and nothing in it is a narrow step, which would be a line.
  assert.ok(!water.includes("uWater[3]"));
  const steps = [...water.matchAll(/smoothstep\(([\d.]+), ([\d.]+)/g)].map(([, a, b]) => Math.abs(b - a));
  assert.ok(steps.length === water.split("smoothstep(").length - 1 && steps.every((d) => d > 0.3), `${steps}`);
  // A ripple is an arc on the side the tail pushed to, never a ring.
  for (const name of ["floats", "garden"]) assert.ok(PONDS.find(([n]) => n === name)[2].includes("on = smoothstep(0.1, 1.0, cos(turn))"), name);
});

test("long fins: every strand from the body, as long as it should be, and it lags behind a turn", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  const paths = new Float32Array(koiPond.VEILS.length * koiPond.PATH * 2);
  const strands = new Float32Array(koiPond.VEILS.length * 4);
  // The shader has room for exactly these.
  const [vertex, fragment] = PONDS.find(([name]) => name === "veils").slice(1);
  assert.ok(vertex.includes(`uPaths[${(koiPond.VEILS.length * koiPond.PATH) / 2}]`) && vertex.includes(`uStrands[${koiPond.VEILS.length}]`) && fragment.includes(`uStrands[${koiPond.VEILS.length}]`));
  assert.ok(vertex.includes(`gl_InstanceID * ${koiPond.PATH} +`));
  for (const [name, , shader] of PONDS) if (["koi", "veils", "fine", "sheets"].includes(name)) assert.ok(shader.includes(`uKoi[${koiPond.INKS}]`), name);
  // (Fins cut to measure have a test of their own, below.)
  for (const p of ALL.filter((x) => x.school && !x.school.some((k) => k.fins && k.fins.sheets))) {
    const pond = koiPond.at(20, p);
    const before = JSON.stringify(pond);
    for (const [w, h] of [[1280, 780], [120, 73], [300, 900], [3840, 2160]]) {
      const s0 = Math.max(w / 1.5, h);
      koiPond.pose(pond, w, h, spines, poses);
      p.school.forEach(({ fins }, n) => {
        if (!fins) return;
        koiPond.veils(pond, w, h, n, fins, spines, paths, strands);
        const L = pond.fish[n].long * 1.25 * s0;
        koiPond.VEILS.forEach(([fin, , , , , , share], i) => {
          const at = (j) => [paths[(i * koiPond.PATH + j) * 2], paths[(i * koiPond.PATH + j) * 2 + 1]];
          assert.ok(Array.from({ length: koiPond.PATH }, (_, j) => at(j)).flat().every(Number.isFinite));
          let long = 0;
          for (let j = 1; j < koiPond.PATH; j++) long += Math.hypot(at(j)[0] - at(j - 1)[0], at(j)[1] - at(j - 1)[1]);
          assert.ok(Math.abs(long / (share * fins[fin] * L) - 1) < 0.02, `${p.id}: ${fin} ${long}`);
          const root = Math.min(...Array.from({ length: koiPond.SPINE }, (_, k) => Math.hypot(at(0)[0] - spines[(n * koiPond.SPINE + k) * 2], at(0)[1] - spines[(n * koiPond.SPINE + k) * 2 + 1])));
          assert.ok(root < 0.17 * L, `${p.id}: ${fin} starts ${root / L} of a body off`);
        });
        assert.ok(strands.every(Number.isFinite));
      });
    }
    assert.equal(JSON.stringify(pond), before, "working it out moves nothing");
  }
});

// How the edges of a fish's sheets lie: the two of the i-th, EDGE points each.
const edges = new Float32Array(koiPond.SHEETS * 2 * koiPond.EDGE * 2);
const edgeOf = (i, e) => Array.from({ length: koiPond.EDGE }, (_, j) => { const p = ((i * 2 + e) * koiPond.EDGE + j) * 2; return [edges[p], edges[p + 1]]; });
const CUT = POND.filter((p) => p.school && p.school.some((k) => k.fins && k.fins.sheets));

test("fins cut to measure: every sheet is whole, starts at the body, and is as long as it was measured", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  const [vertex, fragment] = PONDS.find(([name]) => name === "sheets").slice(1);
  assert.ok(vertex.includes(`uEdges[${koiPond.SHEETS * koiPond.EDGE}]`) && vertex.includes(`* ${koiPond.EDGE} + clamp(i, 0, ${koiPond.EDGE - 1})`));
  for (const k of ["uCuts", "uWeaves", "uInks", "uStreaks"]) assert.ok(fragment.includes(`${k}[${koiPond.SHEETS}]`), k);
  for (const id of ["goldenlotus", "blackgold", "opal", "silvermoon", "slateblossom", "trio", "whitescarlet", "yinyang"]) assert.ok(CUT.some((p) => p.id === id), id);
  for (const p of CUT) for (const [n, { fins, skin }] of p.school.entries()) {
    if (!fins || !fins.sheets) continue;
    assert.ok(fins.sheets.length <= koiPond.SHEETS && fins.sheets.some((one) => one.tail) && fins.sheets.some((one) => !one.tail), p.id);
    fins.sheets.forEach((one, i) => {
      assert.ok(one.rays > 0 && one.at.length === 4 && one.one.length === koiPond.HEADS + 1 && one.other.length === koiPond.HEADS + 1, `${p.id} ${i}`);
      assert.ok([...one.at, ...one.one, ...one.other, ...(one.cut || []), ...(one.streak || [])].every(Number.isFinite), `${p.id} ${i}`);
      // It can only start on one that's worked out before it.
      if (one.on) assert.ok(one.on[0] < i && Math.min(one.on[2], one.on[3]) >= 0 && Math.max(one.on[2], one.on[3]) <= 1, `${p.id} ${i}`);
    });
    // The trail is kept for as long as its longest one hangs behind the body.
    const longest = Math.max(...fins.sheets.filter((one) => one.tail && !one.on).map((one) => Math.max(one.at[0] + one.one[0], one.at[2] + one.other[0])));
    assert.ok(fins.tail > longest * 0.225 * 0.85, `${p.id}: ${longest * 0.225}`);
    const own = koiPond.sheetsOf(fins, skin.body);
    assert.equal(koiPond.sheetsOf(fins, skin.body), own, "made once");
    assert.equal(own.count, fins.sheets.length);
    for (const k of ["cuts", "weaves", "inks", "streaks", "cloth", "hem", "play"]) assert.ok(own[k].every(Number.isFinite), `${p.id}: ${k}`);
    const pond = koiPond.at(20, p);
    const before = JSON.stringify(pond);
    for (const [w, h] of [[1280, 780], [120, 73], [300, 900], [3840, 2160]]) {
      const wide = pond.fish[n].long * 1.25 * Math.max(w / 1.5, h) * 0.225;
      koiPond.pose(pond, w, h, spines, poses);
      assert.ok(Math.abs(poses[n * koiPond.POSE] * 2 - wide) < wide * 1e-5);
      koiPond.sheets(pond, w, h, n, fins, spines, edges);
      assert.ok(edges.every(Number.isFinite), p.id);
      fins.sheets.forEach((sheet, i) => {
        for (const e of [0, 1]) {
          const line = edgeOf(i, e);
          let long = 0;
          for (let j = 1; j < line.length; j++) long += Math.hypot(line[j][0] - line[j - 1][0], line[j][1] - line[j - 1][1]);
          // (The second of a pointed one is drawn to the first's end. One that's laid along the tail
          // is longer outside a bend and shorter inside it: it has a test of its own, below.)
          if (!(e && sheet.point) && !(fins.laid && sheet.tail)) assert.ok(Math.abs(long / ((e ? sheet.other : sheet.one)[0] * wide) - 1) < 0.02, `${p.id} ${i}: ${long / wide}`);
          if (sheet.on) {
            const [other, edge] = sheet.on;
            const near = Math.min(...edgeOf(other, edge).map(([x, y]) => Math.hypot(x - line[0][0], y - line[0][1])));
            assert.ok(near < (fins.sheets[other][edge ? "other" : "one"][0] * wide) / (koiPond.EDGE - 1), `${p.id} ${i}: ${near / wide}`);
          } else if (sheet.at[e * 2] <= 0) {
            const root = Math.min(...Array.from({ length: koiPond.SPINE }, (_, k) => Math.hypot(line[0][0] - spines[(n * koiPond.SPINE + k) * 2], line[0][1] - spines[(n * koiPond.SPINE + k) * 2 + 1])));
            assert.ok(root < 0.6 * wide, `${p.id} ${i}: ${root / wide} widths off the spine`);
          }
        }
        const [a, b] = [edgeOf(i, 0).at(-1), edgeOf(i, 1).at(-1)];
        if (sheet.point) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < wide * 1e-3, `${p.id} ${i}: one point`);
      });
    }
    assert.equal(JSON.stringify(pond), before, "working it out moves nothing");
  }
  const { fins } = CUT[0].school[0];
  assert.throws(() => koiPond.sheetsOf({ ...fins, sheets: Array(koiPond.SHEETS + 1).fill(fins.sheets[0]) }, 0), /too many sheets/);
});

// The edges of a sheet as they're measured: a walk along its headings, in widths, s behind the tail's
// root and v to the right.
const measured = (sheet, e) => {
  const [long, ...heads] = e ? sheet.other : sheet.one;
  let [s, v] = sheet.at.slice(e * 2, e * 2 + 2);
  return Array.from({ length: koiPond.EDGE }, (_, j) => {
    const here = [s, v];
    const f = ((j + 0.5) / (koiPond.EDGE - 1)) * (heads.length - 1);
    const k = Math.min(heads.length - 2, Math.floor(f));
    const a = heads[k] + (heads[k + 1] - heads[k]) * (f - k);
    s += (Math.cos(a) * long) / (koiPond.EDGE - 1);
    v += (Math.sin(a) * long) / (koiPond.EDGE - 1);
    return here;
  });
};
const LAID = CUT.flatMap((p) => p.school.map(({ fins }, n) => ({ p, n, fins }))).filter(({ fins }) => fins && fins.laid);

test("a tail laid along its line: as it was measured while that's straight, and never crossed over as it swings", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  assert.equal(LAID.length, 11);
  for (const { p, n, fins } of LAID) {
    const pond = koiPond.at(20, p);
    const wide = pond.fish[n].long * 1.25 * (1280 / 1.5) * 0.225;
    // One that came straight from the right, its tail without a swing: over a while its little
    // stirrings even out.
    const straight = koiPond.at(20, p);
    Object.assign(straight.fish[n], { x: 0.3, y: 0.5, a: Math.PI, trail: Array.from({ length: 375 }, (_, i) => [1.8 - i * 0.004, 0.5]).flat() });
    const still = { ...fins, swing: [0, 5, 9, 1, 1] };
    const root = [(0.3 + pond.fish[n].long * 1.25) * (1280 / 1.5), 390];
    const mean = new Float64Array(edges.length);
    for (let k = 0; k < 400; k++) {
      koiPond.pose({ ...straight, t: 20 + k * 0.63 }, 1280, 780, spines, poses);
      koiPond.sheets({ ...straight, t: 20 + k * 0.63 }, 1280, 780, n, still, spines, edges);
      edges.forEach((v, i) => { mean[i] += v / 400; });
    }
    fins.sheets.forEach((sheet, i) => {
      if (!sheet.tail) return;
      for (const e of sheet.point ? [0] : [0, 1]) measured(sheet, e).forEach(([s, v], j) => {
        const q = ((i * 2 + e) * koiPond.EDGE + j) * 2;
        const [ds, dv] = [(mean[q] - root[0]) / wide - s, (root[1] - mean[q + 1]) / wide - v];
        if (s > 0) assert.ok(Math.hypot(ds, dv) < 0.16, `${p.id} ${n}, sheet ${i}, point ${j}: ${ds} ${dv}`);
      });
    });
    // While it swims: does a piece of cloth lie the other way up from how it was measured, and is it
    // as wide? (How far a point of one edge is from the other edge.)
    let [turned, all] = [0, 0];
    const widths = [];
    const off = ([x, y], line) => Math.min(...line.slice(1).map(([bx, by], k) => {
      const [ax, ay] = line[k];
      const on = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      return Math.hypot(x - ax - on * (bx - ax), y - ay - on * (by - ay));
    }));
    const area = (l, m, j) => [l[j], l[j + 1], m[j + 1], m[j]].reduce((sum, [x, y], k, q) => sum + x * q[(k + 1) % 4][1] - q[(k + 1) % 4][0] * y, 0) / 2;
    for (let f = 0; f < 240; f++) {
      koiPond.go(pond, 0.5);
      koiPond.pose(pond, 1280, 780, spines, poses);
      koiPond.sheets(pond, 1280, 780, n, fins, spines, edges);
      fins.sheets.forEach((sheet, i) => {
        if (!sheet.tail || sheet.on) return;
        const [a, b, c, d] = [measured(sheet, 0), measured(sheet, 1), edgeOf(i, 0), edgeOf(i, 1)];
        // (Up to where a pointed one's second edge is drawn to the first.)
        for (let j = 0; j < 6; j++) {
          const before = area(a, b, j);
          if (Math.abs(before) < 0.03) continue;
          all += 1;
          // (The picture's y goes down, the measure's to the right goes up.)
          if (Math.sign(area(c, d, j)) !== -Math.sign(before)) turned += 1;
        }
        for (let j = 2; j < 8; j++) {
          const wide0 = off(a[j], b);
          if (wide0 > 0.2) widths.push(off(c[j], d) / wide / wide0);
        }
      });
    }
    // The narrowest twentieth. (With each edge swinging by itself it was 0.42 for White scarlet's: pinched.)
    const narrow = widths.sort((x, y) => x - y)[Math.floor(widths.length * 0.05)];
    console.log(`   ${p.id}, fish ${n}: ${((100 * turned) / all).toFixed(2)}% of ${all} pieces turned over, the narrowest twentieth ${narrow.toFixed(2)} of their width`);
    assert.ok(all > 1000 && turned / all < 0.02, `${p.id}, fish ${n}: ${turned / all}`);
    assert.ok(widths.length > 1000 && narrow > 0.72, `${p.id}, fish ${n}: ${narrow}`);
  }
});

test("Slate blossom's tail goes on from the end of its body, however that bends, and so does the line down its back", () => {
  const { p, n, fins } = LAID.find((one) => one.p.id === "slateblossom");
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  const pond = koiPond.at(20, p);
  const wide = pond.fish[n].long * 1.25 * (1280 / 1.5) * 0.225;
  const [first, end] = [n * koiPond.SPINE * 2, (n * koiPond.SPINE + koiPond.SPINE - 1) * 2];
  let [most, bent] = [0, 0];
  for (let f = 0; f < 240; f++) {
    koiPond.go(pond, 0.5);
    koiPond.pose(pond, 1280, 780, spines, poses);
    koiPond.sheets(pond, 1280, 780, n, fins, spines, edges);
    const [x, y] = [spines[end], spines[end + 1]];
    bent = Math.max(bent, Math.abs(angle(Math.atan2(y - spines[end - 1], x - spines[end - 2]) - Math.atan2(spines[first + 3] - spines[first + 1], spines[first + 2] - spines[first]))));
    fins.sheets.forEach((sheet, i) => {
      if (!(sheet.tail || sheet.back) || sheet.at[0] > 0) return;
      // How far its middle passes from the body's end, in widths.
      const other = edgeOf(i, 1);
      const middle = edgeOf(i, 0).map(([u, v], j) => [(u + other[j][0]) / 2, (v + other[j][1]) / 2]);
      most = Math.max(most, Math.min(...middle.slice(1).map(([bx, by], j) => {
        const [ax, ay] = middle[j];
        const on = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        return Math.hypot(x - ax - on * (bx - ax), y - ay - on * (by - ay));
      })) / wide);
    });
  }
  assert.ok(bent > 0.8, `it bends: ${bent}`);
  console.log(`   they pass the body's end at most ${most.toFixed(2)} widths off`);
  // (With each edge of its tail swinging by itself it was 0.58: the tail grew out of its side.)
  assert.ok(most < 0.25, `${most} widths off`);
});

test("the fin along the back bends as the back does, and is painted after the body", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  const pair = POND.find((p) => p.id === "yinyang");
  const { fins, skin } = pair.school[1];
  const last = fins.sheets.length - 1;
  assert.ok(fins.sheets[last].back);
  const pond = koiPond.at(20, pair);
  const wide = pond.fish[1].long * 1.25 * (1280 / 1.5) * 0.225;
  let most = 0;
  for (let f = 0; f < 60; f++) {
    koiPond.go(pond, 0.7);
    koiPond.pose(pond, 1280, 780, spines, poses);
    koiPond.sheets(pond, 1280, 780, 1, fins, spines, edges);
    const spine = Array.from({ length: koiPond.SPINE }, (_, k) => [spines[(koiPond.SPINE + k) * 2], spines[(koiPond.SPINE + k) * 2 + 1]]);
    // How far the ribbon's first half is from the spine it lies on, which is bent by more than half a radian.
    for (const [x, y] of edgeOf(last, 0).slice(0, 7)) {
      most = Math.max(most, Math.min(...spine.slice(1).map(([bx, by], k) => {
        const [ax, ay] = spine[k];
        const on = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        return Math.hypot(x - ax - on * (bx - ax), y - ay - on * (by - ay));
      })) / wide);
    }
  }
  assert.ok(most < 0.25, `${most} widths off`);
  // How many come before the body; one that isn't along the back after one that is can't be painted in its place.
  for (const p of CUT) for (const { fins: f, skin: s } of p.school) assert.equal(koiPond.sheetsOf(f, s.body).under, f.sheets.filter((one) => !one.back).length, p.id);
  assert.equal(koiPond.sheetsOf(fins, skin.body).under, last - 2);
  assert.throws(() => koiPond.sheetsOf({ ...fins, sheets: [fins.sheets[last], fins.sheets[0]] }, 0), /along the back come last/);
  // And how alike its rays are goes where the shader reads it.
  assert.deepEqual([koiPond.sheetsOf({ ...fins, even: 0.25 }, 0).hem[3], koiPond.sheetsOf(CUT.find((p) => p.id === "blackgold").school[0].fins, 0).hem[3]], [0.25, 0]);
  assert.ok(PONDS.find(([name]) => name === "sheets")[2].includes("uHem.w"));
});

test("fins cut to measure move softly: in two minutes no point jumps, and the tail swings to both sides", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  for (const p of CUT) for (const [n, { fins, long }] of p.school.entries()) {
    if (!fins || !fins.sheets) continue;
    const pond = koiPond.at(20, p);
    const wide = long * 1.25 * (1280 / 1.5) * 0.225;
    let [fastest, jerk] = [0, 0];
    let [left, right] = [0, 0];
    let [was, last] = [null, null];
    const tail = fins.sheets.reduce((best, one, k) => (one.tail && one.one[0] > fins.sheets[best].one[0] ? k : best), fins.sheets.findIndex((one) => one.tail));
    for (let f = 0; f < 120 * 30; f++) {
      koiPond.go(pond, 1 / 30);
      koiPond.pose(pond, 1280, 780, spines, poses);
      koiPond.sheets(pond, 1280, 780, n, fins, spines, edges);
      for (let i = 0; was && i < fins.sheets.length * 4 * koiPond.EDGE; i += 2) {
        const [vx, vy] = [edges[i] - was[i], edges[i + 1] - was[i + 1]];
        fastest = Math.max(fastest, Math.hypot(vx, vy));
        if (last) jerk = Math.max(jerk, Math.hypot(vx - was[i] + last[i], vy - was[i + 1] + last[i + 1]));
      }
      [last, was] = [was, edges.slice()];
      // Which side of the body's last bit the longest sheet's end is on.
      const [ex, ey] = edgeOf(tail, 0).at(-1);
      const [ax, ay, bx, by] = spines.subarray((n + 1) * koiPond.SPINE * 2 - 4, (n + 1) * koiPond.SPINE * 2);
      if ((bx - ax) * (ey - by) - (by - ay) * (ex - bx) > 0) right += 1; else left += 1;
    }
    console.log(`   ${p.id}: at most ${(fastest / wide).toFixed(2)} of its width a frame, its speed changes by ${(jerk / wide).toFixed(3)}, its tail ${Math.round((right * 100) / (left + right))}% of the time to the one side`);
    assert.ok(fastest < 0.2 * wide && jerk < 0.025 * wide, `${p.id}: ${fastest / wide} ${jerk / wide}`);
    if (!p.swim.way) assert.ok(Math.min(left, right) > 0.1 * (left + right), `${p.id}: ${left} ${right}`);
    // And of itself, not only for the turning: that of a fish that came straight.
    const straight = koiPond.at(20, p);
    const f = straight.fish[n];
    Object.assign(f, { x: 0.3, y: 0.5, a: Math.PI, trail: Array.from({ length: 300 }, (_, i) => [1.8 - i * 0.005, 0.5]).flat() });
    // (Its last third against its middle one: the whole of it going to and fro is only the body's beat.)
    const bent = [];
    for (let t = 20; t < 20 + fins.swing[2]; t += 0.25) {
      koiPond.pose({ ...straight, t }, 1280, 780, spines, poses);
      koiPond.sheets({ ...straight, t }, 1280, 780, n, fins, spines, edges);
      const [a, b, c] = [4, 8, 12].map((j) => edgeOf(tail, 0)[j]);
      bent.push(angle(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])));
    }
    assert.ok(Math.max(...bent) - Math.min(...bent) > 1.2 * fins.swing[0], `${p.id}: ${Math.max(...bent) - Math.min(...bent)}`);
  }
});

test("a fish painted closer: what its skin says goes to the shader in the places it reads", () => {
  const [vertex, fragment] = PONDS.find(([name]) => name === "fine").slice(1);
  const plain = PONDS.find(([name]) => name === "koi");
  for (const [mine, theirs] of [[vertex, plain[1]], [fragment, plain[2]]]) {
    assert.ok(mine.startsWith("#version 300 es") && mine.includes("#define FINE\n") && !theirs.includes("#define FINE"));
    assert.equal(mine.replace("#define FINE\n", ""), theirs, "one and the same but for that");
  }
  const count = Number(fragment.match(/uniform vec4 uFine\[(\d+)\]/)[1]) * 4;
  for (const p of ALL) {
    // Whether one of its fish is, for they're all drawn with the one program.
    const close = !!p.school && p.school.some((k) => k.skin.fine);
    for (const one of koiPond.skins(p).fine) assert.ok(close ? one.length === count && one.every(Number.isFinite) : one === null, p.id);
  }
  const fine = { light: [3, 0.5], shade: [4, 0.25], hair: [5, 0.75], eyes: [6, 1], split: 0.5, speckle: 0.125, gap: -0.5, soft: 2, shimmer: 0.0625, crest: [1, 2, 3, 4, 5], back: [7, 8, 9, 10], collar: 0.375, barbel: 1 };
  assert.deepEqual([...koiPond.skins({ school: [{ skin: { body: 0, fine } }] }).fine[0]], [3, 0.5, 4, 0.25, 5, 0.75, 6, 1, 0.5, 0.125, -0.5, 2, 1, 2, 3, 4, 7, 8, 9, 10, 0.0625, 0.375, 1, 5]);
});

test("a fish painted closer: where its scales start, how calm they are, and its blocks of colour", () => {
  const fragment = PONDS.find(([name]) => name === "fine")[2];
  const count = Number(fragment.match(/uniform vec4 uMarks\[(\d+)\]/)[1]) * 4;
  assert.equal(count, (1 + koiPond.BLOCKS) * 8, "as many as the shader has room for");
  for (const p of ALL) {
    const close = !!p.school && p.school.some((k) => k.skin.fine);
    for (const one of koiPond.skins(p).marks) assert.ok(close ? one.length === count && one.every(Number.isFinite) : one === null, p.id);
  }
  const marks = (fine) => [...koiPond.skins({ school: [{ skin: { body: 0, fine } }] }).marks[0]];
  // The first eight for the whole fish, then eight for each block, its lean as a direction.
  const blocks = { ink: 1, hem: [4, 0.5], at: [[5.5, 0.25, 0.5, 0.125], [11, -0.25, 1, 2, Math.PI / 2]] };
  const own = marks({ nape: 0.0625, calm: 0.75, blocks });
  assert.deepEqual(own.slice(0, 16), [0.0625, 2, 1, 4, 0.5, 0.75, 0, 0, 0.5, 0.25, 0.5, 0.125, 1, 0, 0, 0]);
  assert.deepEqual(own.slice(16, 24).map((v) => Math.round(v * 1e6) / 1e6 + 0), [1, -0.25, 1, 2, 0, 1, 0, 0]);
  // Without any of it: nothing, so that the presets that don't ask for it are as they were.
  assert.ok(marks({}).every((v) => v === 0));
  // How much thinner its barbels and its scales' rims are go where the shaders read them, the barbels in the vertices'.
  assert.deepEqual(marks({ slim: 0.25, keen: 0.125 }).slice(0, 8), [0, 0, 0, 0, 0, 0, 0.25, 0.125]);
  assert.ok(PONDS.find(([name]) => name === "fine")[1].includes("uniform vec4 uMarks[34];") && PONDS.find(([name]) => name === "fine")[1].includes("(1.0 - uMarks[1].z)"));
  assert.ok(fragment.includes("wide *= 1.0 - uMarks[1].w * smoothstep(20.0, 48.0, 1.0 / dx);"), "the rims only where they're drawn large");
  for (const id of ["opal", "slateblossom"]) assert.ok(koiPond.skins(POND.find((p) => p.id === id)).marks[0].every((v) => v === 0), id);
  assert.throws(() => marks({ blocks: { ink: 1, at: Array(koiPond.BLOCKS + 1).fill([1, 0, 1, 1]) } }), /too many blocks/);
  // The blocks lie on the fish, and none reaches an eye.
  for (const [along, aside, long, across] of POND.find((p) => p.id === "whitescarlet").school[0].skin.fine.blocks.at) {
    assert.ok(along > 0 && along <= 11 && Math.abs(aside) + across < 1.05 && long > 0 && across > 0);
    const u = along / 11;
    assert.ok(u < 0.09 || u > 0.17 || Math.abs(aside) + across < 0.55, `${along}`);
  }
});

test("two canvases that move the one pond don't make it go twice as fast", () => {
  const pond = koiPond.now();
  const start = pond.t;
  const FRAME = 1 / 30;
  let ms = 5000;
  koiPond.tick(ms, 0, 1);
  koiPond.tick(ms + 10, 0, 1);
  for (let n = 0; n < 300; n++) {
    ms += 1000 / 30;
    koiPond.tick(ms, FRAME, 1);
    koiPond.tick(ms + 10, FRAME, 1);
  }
  assert.ok(Math.abs(pond.t - start - 10) < 0.05, `${pond.t - start}`);
});

test("nothing moves without a tick, and a long wait is not made up for", () => {
  const pond = koiPond.now();
  koiPond.tick(100_000, 1 / 30, 1);
  const t = pond.t;
  const before = places(pond);
  // An hour at rest: the engine's first frame after it brings no time, the next one a frame's.
  koiPond.tick(3_700_000, 0, 1);
  assert.equal(pond.t, t);
  assert.deepEqual(places(pond), before);
  koiPond.tick(3_700_033, 0.033, 1);
  assert.ok(Math.abs(pond.t - t - 0.033) < 1e-9);
  pond.fish.forEach((f, i) => assert.ok(Math.hypot(f.x - before[i][0], f.y - before[i][1]) < 0.003));
  // Subtle is slower, Still gives none.
  koiPond.tick(3_700_133, 0.1, 0.4);
  assert.ok(Math.abs(pond.t - t - 0.073) < 1e-9);
  koiPond.tick(3_700_233, 0.1, 0);
  assert.ok(Math.abs(pond.t - t - 0.073) < 1e-9);
});

test("the poses and what floats: real numbers at any size, and working them out moves nothing", () => {
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  const floats = new Float32Array(koiPond.MOST_FLOATS * koiPond.FLOATS);
  for (const p of [undefined, ...ALL]) {
    const pond = koiPond.at(20, p);
    const before = JSON.stringify(pond);
    for (const [w, h, k] of [[1280, 780, 1], [640, 390, 0.5], [256, 156, 0.2], [120, 73, 1], [300, 900, 1], [3840, 2160, 1]]) {
      for (const t of [0, 3, 20, 86400 * 30]) {
        const at = { ...pond, t };
        koiPond.pose(at, w, h, spines, poses);
        const n = koiPond.floats(at, w, h, floats, p);
        // (Fewer than there's room for: past that they'd be left out.)
        assert.ok(n < koiPond.MOST_FLOATS && (p && p.school || n >= 30), `${n}`);
        assert.ok(koiPond.floats.under <= n);
        for (const l of [spines, poses, floats]) assert.ok(l.every(Number.isFinite), `${w} ${t}`);
      }
    }
    assert.equal(JSON.stringify(pond), before);
  }
});

test("the mesh: whole triangles, real numbers, no wider than the body is said to be", () => {
  const mesh = koiPond.mesh();
  assert.equal(mesh.length % (koiPond.CORNER * 3), 0);
  assert.ok(mesh.every(Number.isFinite));
  for (let u = -0.05; u < 1.1; u += 0.001) assert.ok(koiPond.outlineAt(u) >= 0 && koiPond.outlineAt(u) <= 1.01, `${u}`);
});

test("every preset's fish have a pattern each, with no more patches than the shader takes", () => {
  for (const p of ALL) {
    assert.ok(!p.fish || p.fish.length === koiPond.FISH, p.id);
    const { patches, bodies, rims, sheens, shapes } = koiPond.skins(p);
    assert.equal(bodies.length, koiPond.FISH);
    assert.equal(patches.length, koiPond.FISH * koiPond.PATCHES * 4);
    // The first two ponds' fish are two colours and none of what a school's can have besides.
    if (!p.school) {
      assert.ok([...bodies].every((b) => b === 0 || b === 1));
      bodies.forEach((_, n) => assert.deepEqual([rims, sheens, shapes].map((l) => [...l.subarray(n * 4, n * 4 + 4)]), [[0, 0, 0, 0], [0, 0, 0, 1], [1, 1, 0, 1]], p.id));
    }
    // Where one ends, the next fish's begin: what's left of its room is empty.
    bodies.forEach((_, n) => {
      const { patches: own = [] } = p.school ? (p.school[n] || { skin: {} }).skin : koiPond.KOI_PATTERNS[p.fish ? p.fish[n] : [0, 1, 5, 3, 4, 2][n]];
      const got = Array.from({ length: koiPond.PATCHES }, (_, i) => patches[(n * koiPond.PATCHES + i) * 4 + 2]);
      assert.deepEqual(got.map((v) => v >= 0), got.map((_, i) => i < own.length), `${p.id}, fish ${n}`);
    });
  }
  for (const p of koiPond.KOI_PATTERNS) assert.ok(p.patches.length <= koiPond.PATCHES, `${p.patches.length}`);
  // One too many is said, and not drawn on the next fish.
  const { patches } = koiPond.KOI_PATTERNS[7];
  const kept = [...patches];
  while (patches.length <= koiPond.PATCHES) patches.push([5, 0, 1, 0]);
  assert.throws(() => koiPond.skins(POND[0]), /too many patches/);
  patches.splice(0, patches.length, ...kept);
  assert.throws(() => koiPond.skins({ school: Array.from({ length: koiPond.FISH + 1 }, () => ({ skin: { body: 0 } })) }), /too many koi/);
});

test("each preset with a school of its own has a pond of its own, and the first two share one", () => {
  assert.equal(koiPond.now(POND[0]), koiPond.now(POND[1]));
  assert.equal(koiPond.now(), koiPond.now(POND[0]));
  const golden = POND.find((p) => p.id === "goldenlotus");
  assert.notEqual(koiPond.now(golden), koiPond.now());
  assert.equal(koiPond.now(golden), koiPond.now(golden));
  const [a, b] = [koiPond.now().t, koiPond.now(golden).t];
  koiPond.tick(9_000_000, 0.05, 1, golden);
  assert.deepEqual([koiPond.now().t, Math.round((koiPond.now(golden).t - b) * 1000)], [a, 50], "only the one that's shown moves");
});

test("the water's drift comes round without a jump, in every shader that adds it", () => {
  const [a, b] = [new Float64Array(koiPond.DRIFT.length), new Float64Array(koiPond.DRIFT.length)];
  koiPond.DRIFT.forEach((speed, i) => {
    for (const round of [1, 2, 37]) {
      const t = (256 / speed) * round;
      koiPond.flow(t - 1 / 60, a);
      koiPond.flow(t + 1 / 60, b);
      const step = b[i] - a[i];
      assert.ok(Math.abs(step + 256 - speed / 30) < 1e-6, `${i}: ${step}`);
    }
  });
  // The noise comes round after 256: what a shader takes of the drift must do so with it.
  let used = 0;
  for (const [name, , shader] of PONDS) {
    const code = shader.replace(/\/\/.*$/gm, "");
    assert.ok(name === "floats" || name === "garden" || code.includes("& 255"), `${name}: the noise that comes round`);
    for (const [all, before, after] of code.matchAll(/([\d.]*\s*[*/]?\s*)uFlow(?:\.\w+)?(\s*[*/]\s*[\d.]*)?/g)) {
      used += 1;
      const by = `${/[*/]/.test(before) ? before : ""}${after || ""}`;
      assert.ok(!by.includes("/"), all);
      for (const [n] of by.matchAll(/[\d.]+/g)) assert.equal((Number(n) * 256) % 256, 0, `${name}: ${all}`);
      assert.ok(!by || /\d/.test(by), `${name}: ${all} by what?`);
    }
  }
  assert.ok(used >= 8, `${used}`);
});

test("the back fin never folds away: it lies to one side or the other, and slides over between", () => {
  const pond = koiPond.at(20);
  const spines = new Float32Array(koiPond.FISH * koiPond.SPINE * 2);
  const poses = new Float32Array(koiPond.FISH * koiPond.POSE);
  let before = null;
  let quickest = 0;
  const sides = new Set();
  for (let n = 0; n < 300 * 30; n++) {
    koiPond.go(pond, 1 / 30);
    koiPond.pose(pond, 1280, 780, spines, poses);
    const lean = Array.from({ length: koiPond.FISH }, (_, i) => poses[i * koiPond.POSE + 1]);
    lean.forEach((v, i) => {
      assert.ok(Math.abs(v) <= 1);
      if (Math.abs(v) > 0.6) sides.add(`${i}${Math.sign(v)}`);
      if (before) quickest = Math.max(quickest, Math.abs(v - before[i]));
    });
    before = lean;
  }
  console.log(`   it moves at most ${quickest.toFixed(3)} of the way a frame, ${sides.size} of 12 sides seen`);
  assert.ok(quickest < 0.09, `${quickest}`);
  assert.ok(sides.size >= 9);
});

test("the colours for the shaders: made once for six colours, and again when one changes", () => {
  const own = POND[0].colours;
  const a = koiPond.inks(own);
  assert.equal(koiPond.inks([...own]), a, "the same six: the same arrays");
  for (const list of Object.values(a)) assert.ok(list instanceof Float32Array && list.every((v) => v >= 0 && v <= 1));
  for (let i = 0; i < 6; i++) {
    const other = koiPond.inks(own.map((c, n) => (n === i ? "#7f8081" : c)));
    assert.notEqual(other, a);
    assert.ok(Object.keys(a).some((k) => a[k].join() !== other[k].join()), `picker ${i} changes something`);
  }
  // Another preset with the same six is another drawing.
  assert.notDeepEqual([...koiPond.inks(own, MADE[1]).garden], [...koiPond.inks(own, POND[0]).garden]);
  assert.deepEqual(koiPond.inkOf([4, "#ffffff", 0.5], ["", "", "", "", "#000000"]), [0.5, 0.5, 0.5]);
  assert.deepEqual(koiPond.inkOf([[0, 1, 1], "#0000ff", 0], ["#000000", "#ff0000"]), [1, 0, 0], "one in another");
});

test("every picker of every preset changes something that's to be seen in it", () => {
  // What of the inks each part is drawn with; a picker that only feeds what isn't there does nothing.
  for (const p of POND) {
    const g = p.garden || { pads: [1], lotuses: [1], petals: { count: 1 } };
    const seen = (inks) => {
      const used = new Set();
      if (p.school) {
        for (const { skin, fins } of p.school) {
          [skin.body, ...(skin.patches || []).map((x) => x[3]), ...(skin.rim ? [skin.rim[0]] : []), ...(skin.sheen || []).slice(0, 2), ...(fins ? [fins.root, fins.tip, fins.ray, ...sheetInks(fins)] : [0]), ...fineInks(skin)].forEach((n) => n !== undefined && used.add(n));
        }
      } else [0, 1, 2].forEach((n) => used.add(n));
      const parts = [...inks.water, ...inks.shade, ...[...used].sort().flatMap((n) => [...inks.koi.subarray(n * 3, n * 3 + 3)])];
      if ((g.pads || []).length) parts.push(...inks.pads);
      if ((g.lotuses || []).length || (g.petals && g.petals.count)) parts.push(...inks.petals);
      for (const n of new Set((g.groups || []).flatMap((x) => x.things.map((one) => one[5] || 0)))) parts.push(...inks.garden.subarray(n * 3, n * 3 + 3));
      return parts.map((v) => v.toFixed(4)).join();
    };
    const own = seen(koiPond.inks(p.colours, p));
    p.colours.forEach((_, i) => assert.notEqual(seen(koiPond.inks(p.colours.map((c, n) => (n === i ? "#7f8081" : c)), p)), own, `${p.id}: ${i}`));
  }
});

test("how much lighter the lit water is, how strong the ripples are, and what hangs over Slate blossom: as the preset says", () => {
  const silver = POND.find((p) => p.id === "silvermoon");
  const lit = (p) => koiPond.inks(p.colours, p).water.slice(0, 3).join();
  assert.notEqual(lit({ ...silver, id: "a", lit: 0 }), lit({ ...silver, id: "b" }));
  assert.equal(lit({ ...silver, id: "a", lit: 0 }), koiPond.inks(silver.colours, silver).water.slice(3, 6).join(), "none: its own colour");
  assert.equal(lit({ ...silver, id: "c", lit: 0.07 }), lit({ ...silver, id: "b" }), "what it is without");
  const floats = new Float32Array(koiPond.MOST_FLOATS * koiPond.FLOATS);
  const strongest = (ripples) => {
    const pond = koiPond.at(20, { ...silver, swim: { ...silver.swim, ripples } });
    const n = koiPond.floats(pond, 1280, 780, floats, { garden: {} });
    return Math.max(...Array.from({ length: n }, (_, i) => floats[i * koiPond.FLOATS + 6]));
  };
  assert.ok(Math.abs(strongest(0.5) / strongest(undefined) - 0.5) < 1e-6 && strongest(1) === strongest(undefined));
  // The branch hangs in from the right, clear of the launcher's menu.
  const slate = POND.find((p) => p.id === "slateblossom");
  const n = koiPond.floats(koiPond.at(20, slate), 1280, 780, floats, slate);
  const kinds = {};
  for (let i = 0; i < n; i++) {
    const [x, , r, , kind] = floats.subarray(i * koiPond.FLOATS, (i + 1) * koiPond.FLOATS);
    kinds[kind] = (kinds[kind] || 0) + 1;
    if (kind === koiPond.KINDS.blossom || kind === koiPond.KINDS.twig) assert.ok(x - r > 640, `${x}`);
  }
  assert.deepEqual([kinds[koiPond.KINDS.blossom], kinds[koiPond.KINDS.twig], kinds[koiPond.KINDS.loose]], [46, 21, 15 + 38]);
});

test("the maple: its branch's shadow lies under Trio's fish, and three leaves float with White scarlet", () => {
  const floats = new Float32Array(koiPond.MOST_FLOATS * koiPond.FLOATS);
  const maples = (id) => {
    const p = POND.find((x) => x.id === id);
    const n = koiPond.floats(koiPond.at(20, p), 1280, 780, floats, p);
    const all = Array.from({ length: n }, (_, i) => [i < koiPond.floats.under, ...floats.subarray(i * koiPond.FLOATS, (i + 1) * koiPond.FLOATS)]);
    return { leaves: all.filter((f) => f[5] === koiPond.KINDS.maple), twigs: all.filter((f) => f[5] === koiPond.KINDS.twig), dark: koiPond.inks(p.colours, p).garden.slice(0, 3) };
  };
  const trio = maples("trio");
  assert.deepEqual([trio.leaves.length, trio.twigs.length], [76, 8]);
  // Each soft, faint and nearly black, on the right of the window, where no menu is.
  for (const [under, x, , r, , , , alpha, soft] of trio.leaves) assert.ok(under && soft > 1 && alpha < 0.5 && x - r > 600, `${x} ${alpha} ${soft}`);
  assert.ok(trio.twigs.every(([under]) => under) && Math.max(...trio.dark) < 0.05);
  const scarlet = maples("whitescarlet");
  assert.equal(scarlet.leaves.length, 3);
  for (const [under, , , , , , , alpha, soft] of scarlet.leaves) assert.ok(!under && alpha === 1 && soft === 0);
  // A leaf's eight lobes are told to the shader that draws it, and to no other.
  for (const [name, , shader] of PONDS) assert.equal(shader.includes("const vec2 MAPLE[8]"), name === "garden", name);
});

test("a row that keeps its places turns together: each is as far from the others as it was, whichever way they swim", () => {
  const trio = POND.find((p) => p.id === "trio");
  const pond = koiPond.at(20, trio);
  const { slot: [a, b] } = trio.school[0];
  const { slot: [c, d] } = trio.school[2];
  let most = 0;
  const ways = new Set();
  for (let n = 0; n < 3000; n++) {
    koiPond.go(pond, 0.1);
    const [first, , third] = pond.fish;
    // (To the left of its place is `back` in a slot, below it `aside`.)
    most = Math.max(most, Math.hypot(third.x - first.x - (a - c), third.y - first.y - (d - b)));
    ways.add(Math.floor((angle(pond.lead.a) + Math.PI) / (Math.PI / 2)) % 4);
  }
  assert.ok(most < 0.12, `${most}`);
  assert.equal(ways.size, 4, "and they have swum every way");
  // How sharply one may turn for its place is up to the preset: `most`.
  const sharpest = (most0) => {
    const own = koiPond.at(20, { ...trio, swim: { ...trio.swim, wheel: 0.1, calm: 0.9, most: most0 } });
    let turn = 0;
    for (let n = 0; n < 1200; n++) { koiPond.go(own, 0.1); own.fish.forEach((f) => { turn = Math.max(turn, Math.abs(f.w)); }); }
    return turn;
  };
  assert.ok(sharpest(0.2) <= 0.2 + 1e-9 && sharpest(0.6) > 0.3, `${sharpest(0.2)} ${sharpest(0.6)}`);
});

test("shadows are dark in any water, and what's nearly black is", () => {
  const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const [a, b, c, d, , f] = POND[0].colours;
  for (const depth of ["#001d29", "#06141c", "#c4dce4", "#f4efe6", "#ffffff", "#000000"]) {
    const { shade, koi } = koiPond.inks([a, b, c, d, depth, f]);
    assert.ok(light(shade) < 0.036, `${depth}: shadow ${shade}`);
    assert.ok(shade[3] >= 0.55 - 1e-6 && shade[3] <= 1);
    assert.ok(light(koi.slice(6)) < 0.061, `${depth}: nearly black ${koi.slice(6)}`);
  }
  // In every preset's own water they are as strong as they can be.
  for (const p of POND) assert.equal(koiPond.inks(p.colours, p).shade[3], 1, p.id);
});

test("a colour picked before there were two presets is the old preset's, and draws as it did", () => {
  const opts = settle({ scene: "pond", preset: "koi", colours: { koi: ["#ffffff", "#ee1122", "#334455", "#123456", "#010203", "#abcdef"] } }, DEFAULTS);
  assert.deepEqual(paletteOf(opts), ["#ffffff", "#ee1122", "#334455", "#123456", "#010203", "#abcdef"]);
  assert.deepEqual(POND[1].colours, ["#f6efe4", "#f26a1b", "#3f8a4a", "#0c3440", "#06141c", "#f08fb4"]);
  assert.equal(POND[1].fish, undefined, "each fish has the pattern it always had");
});

test("the default is the orange on the indigo", () => {
  const opts = settle({ scene: "pond" }, DEFAULTS);
  assert.deepEqual([paletteOf(opts)[1], paletteOf(opts)[3], paletteOf(opts)[4]], ["#fe6700", "#003740", "#001d29"]);
  assert.equal(accentsOf(opts).acc, "#fe6700");
});

test("picked colours: only the good ones are taken, and they can be taken back", () => {
  let opts = settle({ scene: "pond", preset: "koi", colours: { koi: [null, "#00FF00", "red", null, 7] } }, DEFAULTS);
  assert.equal(opts.scene, "pond");
  assert.deepEqual(opts.colours.koi, [null, "#00ff00", null, null, null, null]);
  assert.deepEqual(DEFAULTS.colours, {});
  const own = POND[1].colours;
  assert.deepEqual(paletteOf(opts), [own[0], "#00ff00", ...own.slice(2)]);
  assert.equal(accentsOf(opts).acc, "#00ff00");
  // Another change leaves them.
  opts = settle({ style: "clean" }, opts);
  assert.equal(paletteOf(opts)[1], "#00ff00");
  opts = settle({ colours: { koi: null } }, opts);
  assert.deepEqual(paletteOf(opts), own);
  assert.deepEqual(opts.colours, {});
  assert.deepEqual(accentsOf(opts), { acc: "#f26a1b", acc2: "#f6efe4" });
  assert.deepEqual(plainStops(opts).map((s) => s[1]), [own[4], own[3], own[4]]);
});

console.log(`${passed} passed`);
