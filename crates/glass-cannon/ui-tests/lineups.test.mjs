// Where a widget dragged or resized while arranging goes, and the guides it's given
// (ui/lineups.js): node crates/glass-cannon/ui-tests/lineups.test.mjs (exits non-zero on a
// failure).
//
// What it holds them to: each kind of guide by itself and with the others, on both axes;
// which goes first; every guide that's met is given and none that isn't; damage taken
// dragged over to mirror damage dealt; a widget never off the screen, nor lined up with
// itself; the resizing limits; with nothing on, the grid and no more; many widgets, fast;
// and all of it over a few thousand made-up layouts.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../ui/lineups.js", import.meta.url), "utf8");
const LineUps = new Function(`${source}\nreturn LineUps;`)();
const { ALIGN_PX, KINDS } = LineUps;

const SCREEN = { w: 2000, h: 1125 };
const OFF = Object.fromEntries(KINDS.map((k) => [k, false]));
const only = (...kinds) => ({ ...OFF, ...Object.fromEntries(kinds.map((k) => [k, true])) });
const box = (id, left, top, w, h) => ({ id, left, top, w, h });
const move = (moved, others, more = {}) => LineUps.move({ box: moved, others, screen: SCREEN, grid: 0, lines: { x: [], y: [] }, on: {}, ...more });
const resize = (moved, others, more = {}) => LineUps.resize({ box: moved, others, screen: SCREEN, grid: 0, lines: { x: [], y: [] }, on: {}, least: { w: 160, h: 60 }, ...more });
const of = (got, kind, axis) => got.guides.filter((g) => g.kind === kind && (!axis || g.axis === axis));
const at = (got) => [got.left, got.top];
const near = (a, b) => Math.abs(a - b) <= 0.01;

// The same boxes with left and top changed about, to ask everything of the other axis too.
const flip = (b) => ({ ...b, left: b.top, top: b.left, w: b.h, h: b.w });
const flipped = (moved, others, more = {}) => {
  const got = move(flip(moved), others.map(flip), { ...more, screen: { w: SCREEN.h, h: SCREEN.w }, ...(more.lines ? { lines: { x: more.lines.y, y: more.lines.x } } : {}), ...(more.still ? { still: { x: more.still.y, y: more.still.x } } : {}) });
  return { left: got.top, top: got.left, guides: got.guides.map((g) => ({ ...g, axis: g.axis === "x" ? "y" : "x" })), distances: got.distances };
};
// Asked one way and the other, it's the same place.
function both(moved, others, more) {
  const got = move(moved, others, more);
  const other = flipped(moved, others, more);
  assert.deepEqual(at(other).map((v) => v.toFixed(6)), at(got).map((v) => v.toFixed(6)), "the same with the axes changed about");
  const tell = (g) => `${g.kind} ${g.axis} ${g.ids.join()}`;
  assert.deepEqual(other.guides.map(tell).sort(), got.guides.map(tell).sort());
  return got;
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

// Your overlay as it was when the guides were asked for (CSS pixels).
const YOURS = [
  box("combat-text", 1275, 453, 156, 212),
  box("vitals", 754, 513, 492, 100),
  box("combat-text-heals", 400, 870, 157, 205),
  box("combat-text-healed", 575, 948, 133, 127),
  box("target", 1197, 768, 300, 138),
  box("meter", 1332, 768, 398, 108),
];
const taken = (left, top) => box("combat-text-taken", left, top, 156, 214);

test("damage taken, dragged to the left, mirrors damage dealt and is level with it", () => {
  for (const [left, top] of [[569, 453], [567, 454], [571, 453.4], [568, 452.8]]) {
    const got = move(taken(left, top), YOURS, { grid: 8 });
    assert.deepEqual(at(got), [569, 453], `asked for ${left}, ${top}`);
    // As far from the middle (1000): 275 px each.
    const [mirror] = of(got, "mirror", "x");
    assert.deepEqual([mirror.ids, mirror.gap, mirror.at], [["combat-text"], 275, 1000]);
    assert.deepEqual(mirror.parts, [{ from: 725, to: 1000 }, { from: 1000, to: 1275 }]);
    assert.equal(mirror.reach, null, "level with it, nothing to reach on to");
    assert.ok(mirror.across > 453 && mirror.across < 665);
    // Level: one line, from the far end of one to the far end of the other.
    const [level] = of(got, "edge", "y");
    assert.deepEqual([level.at, level.from, level.to, level.ids], [453, 569, 1431, ["combat-text"]]);
    assert.deepEqual(level.marks, [{ id: null, at: 647 }, { id: "combat-text", at: 1353 }]);
  }
  // An edge near the mirror's place (healing received's centre, 5.5 px off) is still had by
  // going nearer to it.
  assert.equal(move(taken(565, 453), YOURS, { grid: 8 }).left, 563.5);
});

test("the mirror of a widget level with it has room, whatever is lower down", () => {
  // Healing received, far below, has an edge line 6 px from the mirror's place (569) on one
  // side and 5.5 px on the other. The mirror's is had from further off than they are, and
  // each of them still from near it.
  const go = (left, top = 453) => move(taken(left, top), YOURS, { grid: 8 }).left;
  for (let left = 566; left <= 573; left += 1) assert.equal(go(left), 569, `asked for ${left}`);
  assert.deepEqual([go(575), go(574), go(565), go(563.5)], [575, 575, 563.5, 563.5]);
  // Not level with damage dealt, its mirror is only one more place: the nearest has it.
  assert.deepEqual([go(573, 100), go(571, 100), go(567, 100), go(566, 100)], [575, 569, 569, 563.5]);
  // The same up and down (and a tie goes to it).
  const others = [box("o", 1300, 100, 100, 80), box("e", 606, 700, 500, 50)];
  assert.deepEqual([603, 604, 605].map((left) => both(box("m", left, 110, 100, 60), others).left), [600, 600, 606]);
});

test("a steady drag never steps back", () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const q = { ...madeUp(seed), grid: 0 };
    let last = -1;
    for (let left = 100; left < 300; left += 1) {
      const got = LineUps.move({ ...q, box: { ...q.box, left } });
      assert.ok(got.left >= last - 1e-9, `seed ${seed}: at ${left}, from ${last} to ${got.left}`);
      last = got.left;
    }
  }
});

test("no mirror of a widget that's all but touching the middle", () => {
  // Less than a pixel: too little to show, so nothing goes there either.
  for (const [left, want] of [[1000.5, 895], [1001, 899]]) {
    const got = both(box("m", 895, 100, 100, 50), [box("o", left, 600, 100, 50)], { on: only("mirror") });
    assert.deepEqual([got.left, of(got, "mirror", "x").length], [want, want === 895 ? 0 : 1]);
  }
});

test("equal gaps one way are never lost to equal gaps the other", () => {
  // Between a and b, by 2 px in their row; and between c and d, which would take it 5 px
  // down and out of that row.
  const others = [box("a", 300, 148, 100, 54), box("b", 700, 148, 100, 54), box("c", 540, 40, 20, 60), box("d", 540, 410, 20, 60)];
  const got = both(box("m", 503, 200, 100, 100), others.slice(0, 2), { on: only("spacing") });
  assert.deepEqual(at(got), [500, 200]);
  assert.deepEqual(at(both(box("m", 503, 200, 100, 100), others.slice(2), { on: only("spacing") })), [503, 205]);
  const all = move(box("m", 503, 200, 100, 100), others, { on: only("spacing") });
  for (const [axis, put, asked] of [["x", all.left, 503], ["y", all.top, 200]]) assert.ok(put === asked || of(all, "spacing", axis).length, `${axis}: ${put} for no reason given`);
  assert.ok(of(all, "spacing").length, "one of them is had");
});

test("edges and centres, each way", () => {
  const other = box("o", 600, 300, 200, 100);
  const on = only("edges");
  // Left to left, right to right, right to left, left to right, centre to centre.
  for (const [asked, want] of [[603, 600], [697, 700], [495, 500], [806, 800], [652, 650]]) {
    const got = both(box("m", asked, 700, 100, 50), [other], { on });
    assert.equal(got.left, want);
    assert.ok(of(got, "edge", "x").every((g) => g.ids.join() === "o" && g.from === 300 && g.to === 750));
  }
  assert.equal(both(box("m", 609, 700, 100, 50), [other], { on }).left, 609, "9 px is out of reach");
  assert.equal(both(box("m", 608, 700, 100, 50), [other], { on }).left, 600, "8 px isn't");
});

test("every line that's met shows, not only the nearest", () => {
  const got = both(box("m", 1000, 302, 200, 100), [box("o", 600, 300, 200, 100)], { on: only("edges") });
  assert.equal(got.top, 300);
  assert.deepEqual(of(got, "edge", "y").map((g) => g.at), [300, 350, 400], "tops, middles and bottoms");
  // Two boxes on the one line are one guide, over all of them.
  const two = both(box("m", 1000, 302, 90, 40), [box("a", 100, 300, 200, 100), box("b", 1600, 300, 50, 70)], { on: only("edges") });
  const [top] = of(two, "edge", "y");
  assert.deepEqual([top.ids, top.from, top.to, top.marks.length], [["a", "b"], 100, 1650, 3]);
});

test("the screen's centre and edges", () => {
  const on = only("edges");
  const got = both(box("m", 903, 515, 200, 100), [], { on });
  assert.deepEqual(at(got), [900, 512.5]);
  assert.deepEqual(of(got, "screen").map((g) => [g.axis, g.at, g.centre]), [["x", 1000, true], ["y", 562.5, true]]);
  const corner = both(box("m", 5, 1020, 200, 100), [], { on });
  assert.deepEqual(at(corner), [0, 1025]);
  assert.deepEqual(of(corner, "screen").map((g) => [g.axis, g.at, g.centre]), [["x", 0, false], ["y", 1125, false]]);
  assert.deepEqual(at(move(box("m", 1797, 4, 200, 100), [], { on })), [1800, 0]);
});

test("a tie goes to the screen's centre", () => {
  // 3 px short of the centre one way, 3 px past an edge the other.
  const got = both(box("m", 1003, 100, 100, 50), [box("o", 1006, 700, 300, 50)], { on: only("edges") });
  assert.equal(got.left, 1000);
  assert.equal(of(got, "screen", "x").length, 1);
});

test("a mirror, the sizes different, level or not", () => {
  const on = only("mirror");
  const right = both(box("m", 1303, 100, 100, 50), [box("o", 500, 110, 200, 30)], { on });
  assert.equal(right.left, 1300, "their near edges as far from the middle");
  assert.equal(of(right, "mirror")[0].gap, 300);
  const left = both(box("m", 598, 800, 100, 50), [box("o", 1300, 110, 200, 30)], { on });
  assert.equal(left.left, 600);
  // Not level: the link goes on to its nearest corner.
  const [g] = of(left, "mirror", "x");
  assert.deepEqual(g.reach, { at: 1300, from: 825, to: 140 });
  // Across the horizontal centre line.
  const up = move(box("m", 100, 220, 100, 100), [box("o", 700, 800, 50, 50)], { on });
  assert.equal(up.top, 225);
  assert.deepEqual(of(up, "mirror").map((x) => [x.axis, x.gap]), [["y", 237.5]]);
});

test("nothing mirrors a widget over the middle", () => {
  for (const other of [box("o", 900, 100, 300, 50), box("o", 700, 100, 300, 50)]) {
    const got = both(box("m", 700, 400, 100, 50), [other], { on: only("mirror") });
    assert.deepEqual([got.left, of(got, "mirror", "x").length], [700, 0]);
  }
});

test("equal gaps: beside, on either side, and in between", () => {
  const on = only("spacing");
  const row = [box("a", 100, 100, 100, 50), box("b", 240, 110, 100, 50)];
  const after = both(box("m", 377, 105, 80, 50), row, { on });
  assert.equal(after.left, 380, "40 px after b, as b is after a");
  const [g] = of(after, "spacing", "x");
  assert.equal(g.gap, 40);
  assert.deepEqual(g.parts.map((p) => [p.from, p.to]), [[340, 380], [200, 240]]);
  assert.deepEqual([...g.ids].sort(), ["a", "b"]);
  assert.equal(both(box("m", 5, 105, 60, 50), row, { on }).left, 0, "40 px before a");
  const between = both(box("m", 402, 105, 100, 50), [box("a", 100, 100, 100, 50), box("b", 700, 90, 100, 80)], { on });
  assert.equal(between.left, 400, "200 px on each side");
  assert.deepEqual(of(between, "spacing", "x")[0].parts.map((p) => [p.from, p.to]), [[200, 400], [500, 700]]);
  // Not a row: b is lower down.
  assert.deepEqual(of(both(box("m", 377, 105, 80, 50), [row[0], box("b", 240, 400, 100, 50)], { on }), "spacing"), []);
});

test("a widget wider than the gap isn't put in it", () => {
  const got = both(box("m", 180, 105, 300, 50), [box("a", 100, 100, 100, 50), box("b", 400, 100, 100, 50)], { on: only("spacing") });
  assert.deepEqual([got.left, got.guides], [180, []]);
});

test("a gap with something in it isn't one", () => {
  const got = both(box("m", 1000, 105, 50, 50), [box("a", 100, 100, 100, 50), box("b", 400, 100, 100, 50), box("c", 150, 100, 300, 50), box("d", 792, 100, 8, 50)], { on: only("spacing") });
  // a to b is filled by c: b to d (292 px) is the only gap there is.
  assert.equal(got.left, 1000);
  assert.equal(both(box("m", 1089, 105, 50, 50), [box("b", 400, 100, 100, 50), box("d", 792, 100, 8, 50)], { on: only("spacing") }).left, 1092);
});

test("widgets that overlap are lined up, never spaced", () => {
  const others = [box("a", 300, 300, 300, 200), box("b", 400, 350, 300, 200)];
  const got = both(box("m", 303, 420, 250, 200), others, {});
  assert.equal(got.left, 300);
  assert.deepEqual(of(got, "spacing"), []);
  assert.ok(of(got, "edge", "x").some((g) => g.at === 300 && g.ids.includes("a")));
});

test("your own lines first, then edges and mirrors by which is nearer, then spacing", () => {
  const edge = box("e", 604, 700, 500, 50);
  const m = box("m", 600, 100, 90, 50);
  const lines = { x: [595], y: [] };
  assert.equal(both(m, [edge], { lines }).left, 595, "your line, though the edge is nearer");
  assert.equal(both(m, [edge], { lines: { x: [595, 602], y: [] } }).left, 602, "the nearer of your lines");
  assert.equal(both(m, [edge]).left, 604);
  // A mirror (its place 598) and an edge (604): the nearer, and on a tie the edge.
  const mirrored = box("o", 1312, 900, 77, 33);
  assert.equal(both(m, [edge, mirrored]).left, 598);
  assert.equal(both(box("m", 602, 100, 90, 50), [edge, mirrored]).left, 604);
  assert.equal(both(box("m", 601, 100, 90, 50), [edge, mirrored]).left, 604);
  // Equal gaps (601) are nearest of all, and wait for the rest.
  const row = [box("a", 300, 100, 100, 50), box("b", 450.5, 100, 100, 50)];
  assert.equal(both(m, row).left, 601);
  assert.equal(both(m, [...row, edge]).left, 604);
  assert.equal(both(m, [...row, edge, mirrored]).left, 598);
});

test("a spot that's met two ways shows both", () => {
  // Level with o, and its mirror; and on a line of your own.
  const got = both(box("m", 602, 303, 100, 80), [box("o", 1300, 300, 100, 80)], { lines: { x: [650], y: [] } });
  assert.deepEqual(at(got), [600, 300]);
  assert.deepEqual([...new Set(got.guides.map((g) => `${g.kind} ${g.axis}`))].sort(), ["edge y", "mirror x", "own x"]);
  assert.equal(of(got, "own")[0].line, 0);
});

test("the grid, with nothing on or nothing near", () => {
  const others = [box("o", 603, 303, 100, 100)];
  for (const grid of [8, 16, 32, 64]) {
    const got = both(box("m", 605, 305, 100, 100), others, { grid, on: OFF });
    assert.deepEqual(at(got), [605, 305].map((v) => Math.round(v / grid) * grid));
    assert.deepEqual([got.guides, got.distances], [[], []]);
  }
  assert.deepEqual(at(both(box("m", 605.3, 305, 100, 100), others, { grid: 0, on: OFF })), [605.3, 305]);
  assert.deepEqual(at(both(box("m", 131, 733, 40, 40), others, { grid: 16 })), [128, 736]);
  // Each axis by itself: one on an edge, the other on the grid.
  assert.deepEqual(at(both(box("m", 605, 731, 40, 41), others, { grid: 16 })), [603, 736]);
});

test("a kind that's off neither snaps nor shows", () => {
  const others = [box("o", 1300, 300, 100, 80), box("p", 1450, 300, 100, 80)];
  for (const kind of ["edges", "mirror", "spacing", "measure"]) {
    const got = move(box("m", 600, 300, 100, 80), others, { on: { [kind]: false } });
    assert.ok(got.guides.every((g) => (kind === "edges" ? g.kind !== "edge" && g.kind !== "screen" : g.kind !== kind)), kind);
    assert.equal(got.distances.length === 0, kind === "measure");
  }
  assert.equal(resize(box("m", 100, 100, 198, 90), [box("o", 900, 700, 200, 50)], { on: { sizes: false } }).w, 198);
});

test("free: no snapping at all; kept to one way, the other doesn't move", () => {
  const others = [box("o", 600, 300, 100, 100)];
  const m = box("m", 603, 297, 100, 100);
  assert.deepEqual(at(both(m, others, { grid: 16, free: true })), [603, 297]);
  assert.deepEqual(at(both(m, others, { grid: 16, still: { y: true } })), [600, 297]);
  assert.deepEqual(at(both(m, others, { grid: 16, still: { x: true } })), [603, 300]);
});

test("never off the screen, whatever's near its edge", () => {
  const others = [box("o", 1950, 1100, 100, 100)];
  for (const [left, top] of [[-50, -80], [1990, 1500], [1847, 1078], [1848, 1072]]) {
    const got = both(box("m", left, top, 150, 50), others, { grid: 64 });
    assert.ok(got.left >= 0 && got.left <= 1850 && got.top >= 0 && got.top <= 1075, at(got).join());
  }
  // One that may hang off the bottom (all but the growing ones, down to 40 px of it) still
  // can, but no guide puts it there from where it was all on the screen.
  const most = { left: 1900, top: 1085 };
  assert.equal(move(box("m", 100, 1080, 100, 200), [], { most }).top, 1080);
  assert.equal(move(box("m", 100, 923, 100, 200), [], { most, lines: { x: [], y: [927] } }).top, 925, "the screen's edge, not your line past it");
});

test("never lined up with itself", () => {
  const m = box("m", 603, 303, 100, 100);
  const got = both(m, [box("m", 600, 300, 100, 100)], {});
  assert.deepEqual([at(got), got.guides], [[603, 303], []]);
  assert.deepEqual(resize(m, [box("m", 600, 300, 170, 100)]).guides, []);
});

test("resizing: the corner to edges, and to another's size", () => {
  const others = [box("o", 900, 700, 300, 120)];
  // Its right edge to o's left, its bottom to o's top.
  let got = resize(box("m", 500, 500, 397, 203), others);
  assert.deepEqual([got.w, got.h], [400, 200]);
  assert.deepEqual(got.guides.map((g) => [g.kind, g.axis, g.at]), [["edge", "x", 900], ["edge", "y", 700]]);
  // As wide and as high as o, far from its edges.
  got = resize(box("m", 100, 100, 296, 124), others);
  assert.deepEqual([got.w, got.h], [300, 120]);
  assert.deepEqual(of(got, "size").map((g) => [g.axis, g.size, g.parts.map((p) => [p.id, p.from, p.to])]), [
    ["x", 300, [[null, 100, 400], ["o", 900, 1200]]],
    ["y", 120, [[null, 100, 220], ["o", 700, 820]]],
  ]);
  // The screen's centre and edges, your own line, the grid.
  assert.equal(resize(box("m", 500, 100, 503, 100), []).w, 500);
  assert.equal(resize(box("m", 1500, 100, 495, 100), []).w, 500);
  assert.equal(resize(box("m", 100, 100, 505, 100), [], { lines: { x: [600], y: [] } }).w, 500);
  assert.equal(resize(box("m", 104, 100, 505, 101), [], { grid: 16, on: OFF }).w, 608 - 104, "its edge on the grid, not its size");
  assert.deepEqual(((r) => [r.w, r.h])(resize(box("m", 104, 100, 505, 101), others, { grid: 16, free: true })), [505, 101]);
});

test("resizing: its limits", () => {
  // Never under the least, though a smaller one's size or an edge is near.
  const small = [box("o", 900, 700, 157, 57), box("p", 100, 1000, 156, 57)];
  let got = resize(box("m", 100, 300, 158, 58), small);
  assert.deepEqual([got.w, got.h], [160, 60]);
  assert.deepEqual(got.guides, []);
  assert.deepEqual(((r) => [r.w, r.h])(resize(box("m", 100, 300, -40, -40), small, { free: true })), [160, 60]);
  // Not wider than there's room for.
  assert.equal(resize(box("m", 1700, 500, 900, 100), [], { grid: 64 }).w, 300);
  assert.equal(resize(box("m", 1950, 500, 10, 100), []).w, 160);
  // One that fits its width, or height: as it was, and no guides that way.
  got = resize(box("m", 100, 100, 297, 118), [box("o", 900, 700, 300, 120)], { change: { x: false, y: true } });
  assert.deepEqual([got.w, got.h], [297, 120]);
  assert.ok(got.guides.length && got.guides.every((g) => g.axis === "y"));
});

test("how far to what's beside it: the nearest, else the screen's edge", () => {
  const others = [box("l", 100, 300, 100, 100), box("far", 20, 300, 50, 100), box("b", 510, 800, 50, 50), box("elsewhere", 1500, 900, 50, 50)];
  const got = move(box("m", 500, 320, 100, 60), others, { free: true, on: only("measure") });
  assert.deepEqual(Object.fromEntries(got.distances.map((d) => [d.side, [d.px, d.id]])), { left: [300, "l"], right: [1400, null], top: [320, null], bottom: [420, "b"] });
  // Against the edge, nothing to say there.
  assert.deepEqual(move(box("m", 0, 0, 100, 60), [], { free: true }).distances.map((d) => d.side), ["right", "bottom"]);
  // Not said again where an equal gap says it; and beside a mirror's own mark.
  const spaced = move(box("m", 400, 105, 100, 50), [box("a", 100, 100, 100, 50), box("b", 700, 90, 100, 80)]);
  assert.deepEqual(spaced.distances.map((d) => d.side), ["top", "bottom"]);
  for (const on of [{}, { spacing: false }]) {
    const yours = move(taken(569, 453), YOURS, { grid: 8, on });
    const [mirror] = of(yours, "mirror", "x");
    const right = yours.distances.find((d) => d.side === "right");
    const [gaps] = of(yours, "spacing", "x");
    // The arcs are in the middle, so the gaps on their two sides are equal too.
    if (gaps) assert.deepEqual([gaps.gap, gaps.ids.sort(), right], [29, ["combat-text", "vitals"], undefined]);
    else assert.deepEqual([right.px, right.id], [29, "vitals"]);
    for (const mark of gaps ? gaps.parts : [right]) assert.ok(Math.abs(mark.across - mirror.across) >= 16);
  }
});

test("your own line dragged: to the widgets' edges, else the grid", () => {
  const others = [box("o", 603, 300, 100, 80)];
  const line = (axis, v, more = {}) => LineUps.line({ axis, at: v, others, screen: SCREEN, grid: 16, on: {}, ...more });
  assert.equal(line("x", 607).at, 603);
  assert.equal(line("x", 700).at, 703);
  assert.equal(line("y", 337).at, 340);
  assert.equal(line("x", 1004).at, 1000);
  assert.equal(line("x", 1303).at, 1296);
  assert.equal(line("x", 607, { free: true }).at, 607);
  assert.equal(line("x", 607, { on: OFF }).at, 608);
  assert.deepEqual([line("x", -30).at, line("y", 5000).at], [0, 1125]);
  const [g] = line("x", 607).guides;
  assert.deepEqual([g.kind, g.at, g.from, g.to, g.ids], ["edge", 603, 300, 380, ["o"]]);
});

// ---- made-up layouts

// Numbers in a fixed order from a seed (mulberry32), so a failure comes again.
function numbers(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function madeUp(seed, most = 14) {
  const next = numbers(seed);
  const between = (lo, hi) => lo + next() * (hi - lo);
  const screen = [{ w: 1920, h: 1080 }, { w: 2000, h: 1125 }, { w: 2560, h: 1440 }, { w: 1280, h: 720 }][Math.floor(next() * 4)];
  const whole = next() < 0.5;
  const px = (v) => (whole ? Math.round(v) : v);
  const one = (id) => {
    const [w, h] = [px(between(40, 420)), px(between(20, 300))];
    return box(id, px(between(0, screen.w - w)), px(between(0, screen.h - h)), w, h);
  };
  const others = Array.from({ length: Math.floor(next() * most) }, (_, i) => one(`w${i}`));
  // Some of them set out neatly, as people do: level with, or as big as, the one before.
  others.forEach((o, i) => {
    if (!i || next() < 0.5) return;
    Object.assign(o, { top: others[i - 1].top, w: others[i - 1].w, h: others[i - 1].h });
    o.left = Math.min(o.left, screen.w - o.w);
  });
  const lines = (length) => Array.from({ length: Math.floor(next() * 3) }, () => px(next() * length));
  return {
    box: one("moved"),
    others,
    screen,
    grid: [0, 8, 16, 32, 64][Math.floor(next() * 5)],
    lines: { x: lines(screen.w), y: lines(screen.h) },
    on: Object.fromEntries(KINDS.map((k) => [k, next() < 0.8])),
  };
}

const START = { x: "left", y: "top" };
const SIZE = { x: "w", y: "h" };
// The guide checked against the boxes themselves, not lineups.js's own sums.
function assertMet(g, end, q, seed) {
  const say = `seed ${seed}: ${JSON.stringify(g)}`;
  const boxes = new Map([[null, end], ...q.others.map((o) => [o.id, o])]);
  const [a, b] = [end[START[g.axis]], end[START[g.axis]] + end[SIZE[g.axis]]];
  const lines = (o) => [0, 0.5, 1].map((k) => o[START[g.axis]] + k * o[SIZE[g.axis]]);
  const middle = (g.axis === "x" ? q.screen.w : q.screen.h) / 2;
  assert.ok(!g.ids.includes("moved") && g.ids.every((id) => boxes.has(id)), say);
  const mine = (v) => lines(end).some((l) => near(l, v));
  if (g.kind === "screen") assert.ok(mine(g.at) && [0, middle, 2 * middle].some((v) => near(v, g.at)), say);
  else if (g.kind === "own") assert.ok(mine(g.at) && near(q.lines[g.axis][g.line], g.at), say);
  else if (g.kind === "edge") assert.ok(mine(g.at) && g.ids.length && g.ids.every((id) => lines(boxes.get(id)).some((l) => near(l, g.at))), say);
  else if (g.kind === "mirror") {
    const o = boxes.get(g.ids[0]);
    const [oa, ob] = [o[START[g.axis]], o[START[g.axis]] + o[SIZE[g.axis]]];
    assert.ok((b < middle && near(middle - b, oa - middle)) || (a > middle && near(a - middle, middle - ob)), say);
    assert.ok(g.gap > 0 && g.parts.every((p) => near(p.to - p.from, g.gap)), say);
  } else if (g.kind === "spacing") {
    assert.ok(g.parts.length > 1 && g.parts.every((p) => near(p.to - p.from, g.gap)), say);
    assert.ok(g.parts.some((p) => near(p.to, a) || near(p.from, b)), say);
    // Each gap is from a box to a box, with nothing in the way.
    const row = [...boxes.values()].filter((o) => o === end || (g.axis === "x" ? o.top < end.top + end.h && o.top + o.h > end.top : o.left < end.left + end.w && o.left + o.w > end.left));
    for (const p of g.parts) {
      assert.ok(row.some((o) => near(lines(o)[2], p.from)) && row.some((o) => near(lines(o)[0], p.to)), say);
      assert.ok(!row.some((o) => lines(o)[0] < p.to - 0.01 && lines(o)[2] > p.from + 0.01), say);
    }
  } else if (g.kind === "size") assert.ok(g.ids.every((id) => near(boxes.get(id)[SIZE[g.axis]], end[SIZE[g.axis]])), say);
  else assert.fail(say);
}

test("4000 made-up layouts: within reach of where it was asked, and every guide really met", () => {
  const seen = new Map();
  for (let seed = 1; seed <= 4000; seed += 1) {
    const q = madeUp(seed);
    const got = LineUps.move(q);
    const end = { ...q.box, left: got.left, top: got.top };
    for (const [axis, asked, length] of [["x", q.box.left, q.screen.w], ["y", q.box.top, q.screen.h]]) {
      const put = end[START[axis]];
      const size = q.box[SIZE[axis]];
      const onGrid = Math.max(0, Math.min(q.grid ? Math.round(asked / q.grid) * q.grid : asked, length - size));
      assert.ok(Math.abs(put - asked) <= ALIGN_PX + 1e-9 || near(put, onGrid), `seed ${seed}: ${axis} ${asked} -> ${put}`);
      assert.ok(put >= 0 && put <= length - size + 1e-9, `seed ${seed}: off the screen`);
      // Moved off where the grid puts it, there's a guide to say why.
      assert.ok(near(put, onGrid) || got.guides.some((g) => g.axis === axis), `seed ${seed}: ${axis} ${asked} -> ${put} for no reason given`);
    }
    for (const g of got.guides) {
      assertMet(g, end, q, seed);
      seen.set(g.kind, (seen.get(g.kind) || 0) + 1);
    }
    assert.ok(got.distances.length <= 4 && new Set(got.distances.map((d) => d.side)).size === got.distances.length);
    assert.ok(got.distances.every((d) => d.px > 0 && d.id !== "moved"));
    // Asked again from there, it stays: no creeping from guide to guide. (A line of your own
    // may be in reach of there where it wasn't before, and goes first.)
    if (!q.grid && !q.on.spacing && !q.lines.x.length && !q.lines.y.length) {
      const again = LineUps.move({ ...q, box: end });
      assert.ok(near(again.left, end.left) && near(again.top, end.top), `seed ${seed}: ${at(got)} then ${at(again)}`);
    }
    // With nothing on, the grid only.
    // (Asked for past the screen's edges too, and for next to no size.)
    const beyond = { ...q.box, left: q.box.left * 1.6 - 300, top: q.box.top * 1.6 - 200 };
    const none = { ...q, on: OFF, lines: { x: [], y: [] } };
    const snap = (v) => (q.grid ? Math.round(v / q.grid) * q.grid : v);
    const want = (v, room) => Math.max(0, Math.min(snap(v), room));
    assert.deepEqual(at(LineUps.move({ ...none, box: beyond })), [want(beyond.left, q.screen.w - q.box.w), want(beyond.top, q.screen.h - q.box.h)], `seed ${seed}`);
    const small = LineUps.resize({ ...none, box: { ...q.box, w: q.box.w - 150, h: q.box.h - 60 }, least: { w: 160, h: 60 } });
    const roomy = Math.max(160, q.screen.w - q.box.left);
    assert.ok(near(small.w, Math.min(roomy, Math.max(160, snap(q.box.left + q.box.w - 150) - q.box.left))) && near(small.h, Math.max(60, snap(q.box.top + q.box.h - 60) - q.box.top)), `seed ${seed}: resized`);

    const sized = LineUps.resize({ ...q, least: { w: 160, h: 60 } });
    const big = { ...q.box, w: sized.w, h: sized.h };
    assert.ok(sized.w >= 160 && sized.h >= 60, `seed ${seed}: too small`);
    assert.ok(q.box.left + sized.w <= Math.max(q.screen.w, q.box.left + 160) + 1e-9, `seed ${seed}: too wide`);
    for (const g of sized.guides) {
      assertMet(g, big, q, seed);
      seen.set(g.kind, (seen.get(g.kind) || 0) + 1);
    }
  }
  console.log(`   guides met: ${[...seen].map(([k, n]) => `${k} ${n}`).join(", ")}`);
  for (const kind of ["screen", "own", "edge", "mirror", "spacing", "size"]) assert.ok(seen.get(kind) > 20, `too few with a ${kind} guide to say`);
});

test("60 widgets: under 4 ms a move", () => {
  const BUDGET_MS = 4;
  const next = numbers(7);
  const others = Array.from({ length: 60 }, (_, i) => box(`w${i}`, next() * 1800, next() * 1000, 40 + next() * 160, 20 + next() * 100));
  // The slowest there is: all of them in one row, so every gap counts.
  const row = Array.from({ length: 60 }, (_, i) => box(`w${i}`, i * 33 + next() * 6, 500 + next() * 20, 20, 80));
  for (const [name, boxes] of [["about the screen", others], ["in one row", row]]) {
    const run = (n) => {
      const times = [];
      for (let i = 0; i < n; i += 1) {
        const q = { box: box("m", 300 + i, 505, 11, 60), others: boxes, screen: SCREEN, grid: 8, lines: { x: [500, 900], y: [300] }, on: {} };
        const from = performance.now();
        LineUps.move(q);
        times.push(performance.now() - from);
      }
      return times.sort((a, b) => a - b)[Math.floor(n / 2)];
    };
    run(100);
    const typical = run(300);
    console.log(`   ${name}: ${typical.toFixed(3)} ms`);
    assert.ok(typical < BUDGET_MS, `${name}: ${typical} ms`);
  }
});

console.log(`${passed} passed`);
