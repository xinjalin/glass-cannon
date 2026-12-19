// Tests for crits.js, the [crits] tab's maths: node crates/glass-cannon/ui-tests/crits.test.mjs
// (no test runner needed; it exits non-zero on the first failure). Made-up fights only.

import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Crits = require("../ui/crits.js");
const { CRIT, DOUBLE, DOT, PERFECT, BACK, REFLECTED } = Crits.F;

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);

// count hits of one player (7), one skill, n parts, with these flags and damage, a second
// apart from the last hit made.
let clock = 0;
function hits(count, skill, damage, flags = 0, n = 1, player = 7) {
  return Array.from({ length: count }, () => ({ t: (clock += 1000), player, target: 1, skill, damage, flags, n }));
}
// One hit at time t (ms).
const at = (t, flags = 0, skill = 100, damage = 1000) => ({ t, player: 7, target: 1, skill, damage, flags, n: 1 });

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

test("wilson interval", () => {
  assert.equal(Crits.wilson(0, 0), null);
  // 46 of 100: 36.6% to 55.7% (the textbook Wilson score figures).
  const w = Crits.wilson(46, 100);
  near(w.lo, 0.3655);
  near(w.hi, 0.5571);
  // 0 of 10 still has room above 0, and 10 of 10 below 100%.
  const none = Crits.wilson(0, 10);
  assert.equal(none.lo, 0);
  near(none.hi, 0.2775);
  const all = Crits.wilson(10, 10);
  near(all.lo, 0.7225);
  assert.equal(all.hi, 1);
  // More hits, a narrower range around the same rate.
  const wide = Crits.wilson(5, 10);
  const narrow = Crits.wilson(500, 1000);
  assert.ok(narrow.hi - narrow.lo < (wide.hi - wide.lo) / 5);
});

test("a skill's multiplier, shares and what crits and doubles added", () => {
  const fight = [...hits(10, 100, 1000), ...hits(10, 100, 2000, CRIT), ...hits(2, 100, 4000, CRIT | DOUBLE)];
  const p = Crits.analyse(fight).get(7);
  const s = p.skills.get(100);
  assert.equal(p.direct, 22);
  assert.equal(p.crits, 12);
  near(s.mult.value, 2);
  near(p.mult.value, 2);
  assert.equal(p.mult.groups, 1);
  // 28,000 of 38,000 came from crits; a crit at x2 is half its own damage.
  near(p.critDamage / p.damage, 28 / 38);
  near(p.added, 14000);
  // The two doubles did 8,000: 4,000 of it was the double.
  near(p.doubleAdded, 4000);
});

test("ticks never count towards the rate", () => {
  // A plain hit and a crit in turn, a second apart: every 5 s span has 2 or 3 crits of 5,
  // no more spread than separate rolls, so the range is the plain Wilson one.
  const direct = Array.from({ length: 20 }, (_, i) => at(i * 1000, i % 2 ? CRIT : 0, 100, i % 2 ? 2000 : 1000));
  const fight = [...direct, ...hits(30, 200, 50, DOT)];
  const p = Crits.analyse(fight).get(7);
  assert.equal(p.direct, 20);
  assert.equal(p.ticks, 30);
  near(p.rate, 0.5);
  near(p.interval.lo, Crits.wilson(10, 20).lo);
  near(p.interval.hits, 20);
  // The ticks' damage still counts in the whole (what shares are of).
  assert.equal(p.damage, 31500);
  assert.equal(p.skills.get(200).rate, null);
});

test("reflected damage is no hit of the player's", () => {
  // Ten crits of ten, with a reflect skill (Wave Armor and the like) hitting back between
  // them: its hits never crit and aren't the player's own swings.
  const direct = Array.from({ length: 10 }, (_, i) => at(i * 1000, CRIT, 100, 2000));
  const alone = Crits.analyse(direct).get(7);
  const reflects = [at(500, REFLECTED, 900, 1), at(1500, REFLECTED, 900, 1), at(2500, REFLECTED, 900, 1000), at(7500, REFLECTED | BACK, 900, 1)];
  const p = Crits.analyse([...direct, ...reflects]).get(7);
  // Direct hits, rate and its range are those of the player's own hits alone.
  assert.equal(p.direct, 10);
  assert.equal(p.crits, 10);
  assert.equal(p.nonCrits, 0);
  near(p.rate, 1);
  near(p.interval.lo, alone.interval.lo);
  near(p.interval.hi, alone.interval.hi);
  near(p.interval.hits, alone.interval.hits);
  assert.equal(p.back, 0);
  assert.equal(p.reflected, 4);
  // Their damage still counts in the whole (what shares are of).
  assert.equal(p.damage, 20000 + 1003);
  // The reflect skill gets no rate of its own (no 0% row), and a big reflect makes no
  // plain hit for a multiplier.
  const s = p.skills.get(900);
  assert.equal(s.direct, 0);
  assert.equal(s.rate, null);
  assert.equal(s.interval, null);
  assert.equal(s.mult, null);
  assert.equal(s.small, false);
  // Enough plain and crit hits of the reflect skill to make a group, if reflects counted.
  const many = [...hits(10, 900, 1000, REFLECTED), ...hits(10, 900, 2000, CRIT | REFLECTED)];
  const q = Crits.analyse(many).get(7);
  assert.equal(q.direct, 0);
  assert.equal(q.mult, null);
  assert.equal(q.small, false);
});

test("minimum samples: a (skill, parts) group needs 5 of each for the player's figure", () => {
  const four = [...hits(20, 100, 1000), ...hits(4, 100, 2000, CRIT)];
  assert.equal(Crits.analyse(four).get(7).mult, null);
  const five = [...hits(20, 100, 1000), ...hits(5, 100, 2000, CRIT)];
  near(Crits.analyse(five).get(7).mult.value, 2);
  const fewPlain = [...hits(4, 100, 1000), ...hits(20, 100, 2000, CRIT)];
  assert.equal(Crits.analyse(fewPlain).get(7).mult, null);
  // No multiplier, nothing said about what crits added.
  assert.equal(Crits.analyse(four).get(7).added, null);
});

test("minimum samples: a skill needs 10 of each for its own", () => {
  const nine = [...hits(20, 100, 1000), ...hits(9, 100, 2000, CRIT)];
  const s9 = Crits.analyse(nine).get(7).skills.get(100);
  assert.equal(s9.mult, null);
  const ten = [...hits(20, 100, 1000), ...hits(10, 100, 2000, CRIT)];
  near(Crits.analyse(ten).get(7).skills.get(100).mult.value, 2);
  // Spread over parts groups, each needs 3 of each to count: 2 + 2 more crits in a group
  // with 2 plain hits don't make the 10.
  const spread = [...hits(20, 100, 1000), ...hits(8, 100, 2000, CRIT), ...hits(2, 100, 3000, 0, 3), ...hits(2, 100, 6000, CRIT, 3)];
  assert.equal(Crits.analyse(spread).get(7).skills.get(100).mult, null);
});

test("hits are compared within (skill, parts) and one skill row (its group)", () => {
  // One skill row from two IDs; the 3-part hits are bigger and crit more often here, both
  // at x1.5.
  const fight = [
    ...hits(15, 101, 1000),
    ...hits(5, 101, 1500, CRIT),
    ...hits(5, 102, 4000, 0, 3),
    ...hits(15, 102, 6000, CRIT, 3),
  ];
  const p = Crits.analyse(fight, () => 100).get(7);
  assert.equal(p.skills.size, 1);
  near(p.skills.get(100).mult.value, 1.5);
  near(p.mult.value, 1.5);
  assert.equal(p.mult.groups, 2);
  // Pooled without the groups (4,875 against 1,750) it would look like x2.79.
  near(p.mult.min, 1.5);
  near(p.mult.max, 1.5);
});

test("double strikes and floored hits are left out of the multiplier", () => {
  const fight = [
    ...hits(10, 100, 1000),
    ...hits(10, 100, 1800, CRIT),
    ...hits(10, 100, 3600, CRIT | DOUBLE),
    ...hits(10, 100, 1, 0), // floored at 1 damage
  ];
  const p = Crits.analyse(fight).get(7);
  near(p.mult.value, 1.8);
  // But they're hits: in the rate and the totals.
  assert.equal(p.direct, 40);
  near(p.rate, 0.5);
  assert.equal(p.doubles, 10);
});

test("the player's multiplier is the damage-weighted median of the groups", () => {
  near(Crits.weightedMedian([{ value: 1, weight: 1 }, { value: 3, weight: 10 }, { value: 2, weight: 1 }]), 3);
  near(Crits.weightedMedian([{ value: 1, weight: 5 }, { value: 3, weight: 1 }, { value: 2, weight: 5 }]), 2);
  const fight = [
    ...hits(10, 100, 1000), ...hits(10, 100, 1600, CRIT),
    ...hits(10, 200, 5000), ...hits(10, 200, 10000, CRIT),
    ...hits(10, 300, 1000), ...hits(10, 300, 3000, CRIT),
  ];
  const p = Crits.analyse(fight).get(7);
  // Skill 200 does the most damage: its x2 is the median.
  near(p.mult.value, 2);
  near(p.mult.min, 1.6);
  near(p.mult.max, 3);
  assert.equal(p.mult.groups, 3);
});

test("a skill with no crits keeps its 0% and range", () => {
  const fight = [...hits(20, 100, 1000), ...hits(20, 100, 2000, CRIT), ...hits(40, 200, 500)];
  const p = Crits.analyse(fight).get(7);
  const s = p.skills.get(200);
  assert.equal(s.rate, 0);
  assert.equal(s.interval.lo, 0);
  assert.ok(s.interval.hi > 0.05);
  // It counts in the player's rate: 20 of 80.
  near(p.rate, 0.25);
});

test("hits that crit together widen the range", () => {
  // 20 spans of 10 hits, every hit of a span critting or none of them (a cast's hits, a
  // buff): 100 crits of 200 hits, but worth about 20 rolls, not 200.
  const clustered = [];
  for (let span = 0; span < 20; span += 1) {
    for (let i = 0; i < 10; i += 1) clustered.push(at(span * Crits.SPAN_MS + i * 100, span % 2 ? CRIT : 0));
  }
  const c = Crits.analyse(clustered).get(7);
  near(c.rate, 0.5);
  // Design effect (20/19) * 20 * 5^2 / (200 * 0.25) = 200/19: 9.5 crits of 19.
  near(c.interval.hits, 19);
  near(c.interval.lo, Crits.wilson(9.5, 19).lo);
  near(c.interval.hi, Crits.wilson(9.5, 19).hi);
  assert.ok(c.interval.lo < Crits.wilson(100, 200).lo - 0.1);
  // The same rate with 5 crits in every span: no more spread than separate rolls.
  const even = [];
  for (let span = 0; span < 20; span += 1) {
    for (let i = 0; i < 10; i += 1) even.push(at(span * Crits.SPAN_MS + i * 100, i % 2 ? CRIT : 0));
  }
  const e = Crits.analyse(even).get(7);
  near(e.interval.hits, 200);
  near(e.interval.lo, Crits.wilson(100, 200).lo);
  // A skill row's spread is its own: skill 200's hits, one per span with every other a
  // crit, are separate rolls even though the player's other hits clump (19 of 20: the
  // m/(m-1) that keeps a variance from few spans from reading low).
  const mixed = [...clustered];
  for (let span = 0; span < 20; span += 1) mixed.push(at(span * Crits.SPAN_MS + 2000, span % 2 ? 0 : CRIT, 200));
  const s = Crits.analyse(mixed).get(7).skills.get(200);
  near(s.interval.hits, 19);
  near(s.interval.lo, Crits.wilson(9.5, 19).lo);
});

test("a rate the spread can't be measured on borrows the player's", () => {
  // Skill 200 never crits: a 0% has no spread of its own, so its 40 hits are worth what
  // the player's are worth (here half: two hits a span that crit together or not).
  const fight = [];
  for (let span = 0; span < 20; span += 1) {
    fight.push(at(span * Crits.SPAN_MS, span % 2 ? CRIT : 0), at(span * Crits.SPAN_MS + 100, span % 2 ? CRIT : 0));
    fight.push(at(span * Crits.SPAN_MS + 200, 0, 200), at(span * Crits.SPAN_MS + 300, 0, 200));
  }
  const p = Crits.analyse(fight).get(7);
  const own = p.interval.hits / p.direct;
  assert.ok(own < 0.9);
  const s = p.skills.get(200);
  assert.equal(s.rate, 0);
  near(s.interval.hits, 40 * own);
  near(s.interval.hi, Crits.wilson(0, 40 * own).hi);
  // A player with no spread to measure (every hit a crit) takes the spans as the rolls.
  const allCrits = Array.from({ length: 30 }, (_, i) => at(i * 1000, CRIT));
  near(Crits.analyse(allCrits).get(7).interval.hits, 6);
  // What's borrowed never makes a skill worth less than a roll a span: 3 plain hits in 3
  // spans stay 3 rolls beside a player whose hits come 10 to a span, critting together.
  const clumped = [];
  for (let span = 0; span < 20; span += 1) {
    for (let i = 0; i < 10; i += 1) clumped.push(at(span * Crits.SPAN_MS + i * 100, span % 2 ? CRIT : 0));
  }
  for (let span = 0; span < 3; span += 1) clumped.push(at(span * Crits.SPAN_MS + 2000, 0, 200));
  const lone = Crits.analyse(clumped).get(7);
  assert.ok(lone.interval.hits < 25);
  near(lone.skills.get(200).interval.hits, 3);
});

test("groups of small hits make no multiplier", () => {
  // A proc that does 12 plain and 150 on a crit (×12.5: not what a crit adds to a real
  // hit), beside a skill at ×2.
  const fight = [
    ...hits(20, 100, 1000), ...hits(20, 100, 2000, CRIT),
    ...hits(20, 300, 12), ...hits(20, 300, 150, CRIT),
  ];
  const p = Crits.analyse(fight).get(7);
  near(p.mult.value, 2);
  assert.equal(p.mult.groups, 1);
  near(p.mult.max, 2);
  assert.equal(p.small, false);
  const proc = p.skills.get(300);
  assert.equal(proc.mult, null);
  assert.equal(proc.small, true);
  // Its hits still count in the rate and the crit share.
  assert.equal(p.direct, 80);
  near(proc.rate, 0.5);
  // A player with nothing but small hits gets no multiplier either, and is told why.
  const only = Crits.analyse([...hits(20, 300, 12), ...hits(20, 300, 150, CRIT)]).get(7);
  assert.equal(only.mult, null);
  assert.equal(only.small, true);
  assert.equal(only.added, null);
  // A plain average of exactly SMALL_HIT counts.
  const edge = [...hits(20, 400, Crits.SMALL_HIT), ...hits(20, 400, Crits.SMALL_HIT * 2, CRIT)];
  near(Crits.analyse(edge).get(7).skills.get(400).mult.value, 2);
  // Too few hits isn't the same as small ones.
  assert.equal(Crits.analyse(hits(5, 100, 1000)).get(7).small, false);
});

test("perfect, back and front are counted over direct hits", () => {
  const fight = [...hits(4, 100, 1000, PERFECT | BACK), ...hits(6, 100, 1000), ...hits(5, 100, 100, DOT | BACK)];
  const p = Crits.analyse(fight).get(7);
  assert.equal(p.perfects, 4);
  assert.equal(p.back, 4);
  assert.equal(p.direct, 10);
});

test("players are kept apart", () => {
  const fight = [...hits(10, 100, 1000, 0, 1, 1), ...hits(10, 100, 2000, CRIT, 1, 2)];
  const res = Crits.analyse(fight);
  near(res.get(1).rate, 0);
  near(res.get(2).rate, 1);
  assert.equal(res.get(1).mult, null);
});

console.log(`${passed} passed`);
