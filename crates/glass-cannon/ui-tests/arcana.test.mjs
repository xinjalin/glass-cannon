// What the arcana page works out by itself (ui/arcanaplan.js):
// node crates/glass-cannon/ui-tests/arcana.test.mjs (exits non-zero on a failure).
// Made-up skills and cards only.
//
// What it holds it to: a stepper goes from one reachable level to the next, over the gaps,
// and never off the set; a typed number goes to the nearest; what's asked of the planner has
// keep only where a card is worn; a change never touches the plan it came from; every
// row, card and set effect has its sign and its word; a card's face (its enchants, item level
// and main stat) says what's known and no more; and a skill's own level goes by what all six
// planned cards give it, less what the worn ones do.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../ui/arcanaplan.js", import.meta.url), "utf8");
const A = new Function(`${source}\nreturn ArcanaPlan;`)();

let passed = 0;
const failed = [];
function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    failed.push(name);
    console.error(`FAILED: ${name}\n  ${e.message}`);
  }
}

// ---------------------------------------------------------------- steppers

check("a stepper goes over the gaps, and stops at the ends", () => {
  const can = [0, 3, 4, 7, 12];
  const up = [];
  for (let v = 0; v !== null; v = A.step(can, v, 1)) up.push(v);
  assert.deepEqual(up, can);
  const down = [];
  for (let v = 12; v !== null; v = A.step(can, v, -1)) down.push(v);
  assert.deepEqual(down, [...can].reverse());
  // From a level that isn't one of them (the others were changed meanwhile).
  assert.equal(A.step(can, 5, 1), 7);
  assert.equal(A.step(can, 5, -1), 4);
});

check("a target can always be taken off, and nothing else is reached outside the set", () => {
  assert.equal(A.step([], 6, -1), 0);
  assert.equal(A.step([], 6, 1), null);
  assert.equal(A.step([], 0, 1), null);
  assert.equal(A.step([], 0, -1), null);
  assert.equal(A.step([3, 4], 3, -1), 0);
  // Every set of levels there could be of eight, from every level.
  for (let bits = 0; bits < 256; bits++) {
    const can = [...Array(8).keys()].filter((v) => (bits >> v) & 1);
    for (let from = 0; from < 9; from++) {
      const up = A.step(can, from, 1);
      const down = A.step(can, from, -1);
      assert.ok(up === null || (can.includes(up) && up > from && !can.some((v) => v > from && v < up)));
      assert.ok(down === null ? from === 0 : down < from && (down === 0 || can.includes(down)) && !can.some((v) => v < from && v > down));
    }
  }
});

check("a typed number goes to the nearest level that can be reached", () => {
  const can = [0, 3, 4, 8];
  assert.equal(A.snap(can, "4"), 4);
  assert.equal(A.snap(can, " 5 "), 4);
  assert.equal(A.snap(can, "6"), 8, "of two as near, the higher");
  assert.equal(A.snap(can, "99"), 8);
  assert.equal(A.snap(can, "1"), 3, "a 1 isn't 'no wish'");
  for (const none of ["", "  ", "-", "–", "0"]) assert.equal(A.snap(can, none), 0, `"${none}"`);
  for (const odd of ["x", "-3", "2.5", "1e3", "1000"]) assert.equal(A.snap(can, odd), null, odd);
  assert.equal(A.snap([0], "5"), null, "nowhere to go: it stays");
  assert.equal(A.snap([], "0"), 0);
});

check("the most, or what would make the targets work", () => {
  assert.equal(A.ranges([0, 1, 2, 3, 4, 6, 9, 10]), "1–4, 6, 9–10");
  assert.equal(A.ranges([0]), "");
  const skill = { target: 2, max: 6, reachable: [0, 1, 2, 3, 6] };
  assert.equal(A.reach(skill, true).text, "max 6");
  assert.ok(A.reach(skill, true).title.includes("1–3, 6"));
  assert.equal(A.reach({ ...skill, reachable: [3, 4, 5] }, false).text, "try 3–5");
  assert.equal(A.reach({ ...skill, reachable: [0] }, false).text, "try -");
  assert.equal(A.reach({ ...skill, reachable: [] }, false).text, "");
});

// ---------------------------------------------------------------- the plan

check("a change gives a new plan and leaves the old one", () => {
  const plan = Object.freeze({ targets: Object.freeze({ 101: 3 }), keep: Object.freeze([2]), new_card: Object.freeze([4]), families: Object.freeze({ 6: 5 }) });
  const before = JSON.stringify(plan);
  assert.deepEqual(A.withTarget(plan, 102, 5).targets, { 101: 3, 102: 5 });
  assert.deepEqual(A.withTarget(plan, 101, 0).targets, {});
  assert.deepEqual(A.withMine(plan, [{ id: 101, now: 0 }, { id: 103, now: 7 }]).targets, { 103: 7 });
  assert.deepEqual(A.withFlag(plan, "keep", 1, true).keep, [1, 2]);
  assert.deepEqual(A.withFlag(plan, "keep", 2, false).keep, []);
  // Keep and new card: one or the other.
  const kept = A.withFlag(plan, "keep", 4, true);
  assert.deepEqual([kept.keep, kept.new_card], [[2, 4], []]);
  const fresh = A.withFlag(plan, "new_card", 2, true);
  assert.deepEqual([fresh.keep, fresh.new_card], [[], [2, 4]]);
  // The worn card's own family is no pick.
  assert.deepEqual(A.withFamily(plan, 1, 3, 5).families, { 1: 3, 6: 5 });
  assert.deepEqual(A.withFamily(plan, 6, 7, 7).families, {});
  assert.deepEqual(A.withFamily(plan, 6, null, null).families, {});
  assert.equal(JSON.stringify(plan), before);
  assert.deepEqual(A.copy(null), { targets: {}, keep: [], new_card: [], families: {} });
  assert.deepEqual([A.anyTarget(plan), A.anyTarget(A.EMPTY)], [true, false]);
  // What a plan asks to change: a kept card alone, nothing.
  assert.deepEqual([{ targets: { 101: 1 } }, { new_card: [4] }, { families: { 6: 5 } }, { keep: [2] }, {}].map((p) => A.anyWish(A.copy(p))), [true, true, true, false, false]);
});

check("the planner is asked to keep only cards that are worn", () => {
  const kinds = [{ id: 1, slot: 41 }, { id: 2, slot: 42 }, { id: 7, slot: 47 }];
  const worn = A.byKind([{ kind: 2, slot: 42, name: "a" }, { kind: null, slot: 41, name: "b" }, { kind: null, slot: 60 }, { kind: 2, slot: 42, name: "again" }], kinds);
  assert.deepEqual([...worn].map(([k, c]) => [k, c.name]).sort(), [[1, "b"], [2, "a"]]);
  const plan = { targets: { 101: 3 }, keep: [2, 5], new_card: [1, 6], families: { 6: 5 } };
  assert.deepEqual(A.ask(plan, worn), { targets: { 101: 3 }, keep: [2], new_card: [1], families: { 6: 5 } });
  assert.deepEqual(plan.keep, [2, 5], "what's saved keeps them all");
});

// ---------------------------------------------------------------- words and marks

const l = (id, level) => ({ id, level });
check("a row's level and mark", () => {
  const rows = {
    same: { old: l(1, 3), new: l(1, 3), change: "same" },
    up: { old: l(1, 2), new: l(1, 4), change: "up" },
    down: { old: l(1, 4), new: l(1, 1), change: "down" },
    changed: { old: l(1, 2), new: l(2, 3), change: "changed" },
    added: { old: null, new: l(2, 1), change: "added" },
    gone: { old: l(1, 2), new: null, change: "gone" },
  };
  const text = Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, [A.signed(A.levels(r)), A.levels(r).cls].join(" ")]));
  assert.deepEqual(text, { same: "+3 ", up: "+2 → +4 up", down: "+4 → +1 down", changed: "+3 ", added: "+1 ", gone: "+2 " });
  assert.equal(A.rowMark(rows.same, "enchant"), null);
  const marks = ["up", "down", "changed", "added", "gone"].map((k) => A.rowMark(rows[k], "change_skills"));
  // Each told apart without its colour.
  assert.deepEqual(marks.map((m) => [m.sign || "", m.short || "", m.cls]), [["up", "", "up"], ["down", "", "down"], ["", "new", "changed"], ["", "new", "added"], ["", "gone", "gone"]]);
  assert.ok(marks.every((m) => m.word));
  assert.equal(A.rowMark(rows.same, "kept"), null, "the card says it's kept");
  assert.equal(A.rowMark(rows.added, "add"), null, "on a card that's all new, the card says it");
  assert.equal(A.rowMark(rows.up, "new_card"), null, "a new card starts from nothing: no up or down against the old one");
});

// ---------------------------------------------------------------- a card's face

check("a number and what it was", () => {
  assert.deepEqual(A.move(3, 5), { now: 5, was: 3, cls: "up" });
  assert.deepEqual(A.move(5, 3), { now: 3, was: 5, cls: "down" });
  assert.deepEqual([A.move(4, 4), A.move(null, 4)], [{ now: 4, was: null, cls: "" }, { now: 4, was: null, cls: "" }]);
  // From 0 is a change like any other.
  assert.deepEqual([A.signed(A.move(0, 2)), A.signed(A.move(3, 5)), A.signed(A.move(5, 5))], ["+0 → +2", "+3 → +5", "+5"]);
});

check("the enchants: those done, those the plan adds, those open", () => {
  const say = (...of) => A.enchants(...of).map((m) => ({ on: "#", add: "+", off: "." })[m]).join("");
  assert.deepEqual([say(5, 0), say(5, 3), say(5, 5), say(4, 2)], [".....", "###..", "#####", "##.."]);
  assert.deepEqual([say(5, 5, 3), say(5, 4, 0), say(5, 3, 3), say(5, 2, 4)], ["###++", "++++.", "###..", "##..."]);
  // The most isn't known (an index that doesn't say): those it has all the same.
  assert.equal(say(0, 2), "##");
  assert.equal(A.enchantsSaid(A.enchants(5, 3)), "3 of 5 enchants done");
  assert.equal(A.enchantsSaid(A.enchants(5, 4, 1)), "1 of 5 enchants done, 3 more in the plan");
});

const DATA = {
  rules: { max_enchant: 5 },
  families: [{ id: 1, item_levels: { Unique: 80, Rare: 40 } }, { id: 5, item_levels: { Unique: 90 } }, { id: 8 }],
  cards: [
    { kind: 1, family: 1, stats: [{ name: "Made-up [One]", base: 20 }], stat_per_enchant: 1 },
    // One whose stat isn't in the data, but how it grows is; one the other way round.
    { kind: 1, family: 5, stats: [], stat_per_enchant: 2 },
    { kind: 2, family: 5, stats: [{ name: "Made-up [Two]", base: 20 }], stat_per_enchant: null },
    { kind: 6, family: 5, stats: [{ name: "Made-up [Two]", base: 10 }, { name: "Made-up [One]", base: 10 }], stat_per_enchant: 1 },
  ],
};
const on = (family, enchant, extra, more) => ({ name: "Worn", grade: "Unique", family, enchant, max_enchant: 5, stats: [{ name: "Made-up [Two]", value: "20", extra }], ...more });
const to = (kind, family, enchant, action, more) => ({ kind, family, enchant, action, name: "Planned", grade: "Unique", ...more });
const stats = (f) => f.stats.map((s) => [s.value, s.extra, s.cls, s.note].join("|"));

check("a worn card's face: as the index has it", () => {
  const f = A.face("current", on(5, 5, "10"), null, DATA);
  assert.deepEqual([f.name, f.grade, A.signed(f.enchant), f.level, f.marks.length], ["Worn", "Unique", "+5", 90, 5]);
  assert.deepEqual(f.stats, [{ name: "Made-up [Two]", value: "20", extra: "+10", cls: "", note: "" }]);
  // A lower grade has its own item level and fewer enchants.
  const rare = A.face("current", on(1, 2, "2", { grade: "Rare", max_enchant: 3 }), null, DATA);
  assert.deepEqual([rare.level, rare.marks], [40, ["on", "on", "off"]]);
  // At +0 nothing was added. A family, or a grade of it, that isn't in the data: no item level.
  assert.deepEqual(stats(A.face("current", on(5, 0, ""), null, DATA)), ["20|||"]);
  assert.deepEqual([on(null, 1, ""), on(3, 1, ""), on(8, 1, ""), on(5, 1, "", { grade: "Rare" })].map((c) => A.face("current", c, null, DATA).level), [null, null, null, null]);
  assert.equal(A.face("current", null, null, DATA), null);
});

check("a planned card's stat: grown only where the data says how, and the worn card agrees", () => {
  const face = (view, card, plan) => A.face(view, card, plan, DATA);
  const grown = [on(5, 3, "6"), to(1, 5, 5, "enchant")];
  assert.deepEqual(stats(face("changes", ...grown)), ["20|+6 → +10|up|"]);
  assert.deepEqual(stats(face("planned", ...grown)), ["20|+10||"]);
  assert.deepEqual(stats(face("changes", on(1, 0, ""), to(1, 1, 2, "change_skills"))), ["20|+0 → +2|up|"]);
  // Two stats, each by itself.
  const two = on(5, 1, "1", { stats: [{ name: "a", value: "10", extra: "1" }, { name: "b", value: "10", extra: "1" }] });
  assert.deepEqual(stats(face("changes", two, to(6, 5, 3, "redistribute"))), ["10|+1 → +3|up|", "10|+1 → +3|up|"]);
  // Nothing in the data on how it grows; a card the data doesn't have; a worn card that shows
  // something else: what it gives now, said to be that.
  for (const [card, plan] of [[on(5, 1, "2"), to(2, 5, 4, "enchant")], [on(8, 1, "2"), to(1, 8, 4, "enchant")], [on(5, 1, "1"), to(1, 5, 4, "enchant")]]) {
    for (const view of ["changes", "planned"]) assert.deepEqual(stats(face(view, card, plan)), [`20|+${card.stats[0].extra}||now`]);
  }
  // The same enchant: the worn card's, whatever the data has.
  assert.deepEqual(stats(face("changes", on(8, 2, "7"), to(1, 8, 2, "unchanged"))), ["20|+7||"]);
});

check("a new card's face: its own stat if the data has it, and nothing of the old card's", () => {
  const old = on(5, 4, "8");
  const fresh = A.face("changes", old, to(1, 1, 3, "new_card"), DATA);
  assert.deepEqual([fresh.name, A.signed(fresh.enchant), fresh.level], ["Planned", "+3", 80]);
  assert.deepEqual(fresh.marks, ["add", "add", "add", "off", "off"], "all its enchants are to do");
  assert.deepEqual(A.face("planned", old, to(1, 1, 3, "new_card"), DATA).marks, ["on", "on", "on", "off", "off"]);
  assert.deepEqual(fresh.stats, [{ name: "Made-up [One]", value: "20", extra: "+3", cls: "", note: "" }]);
  assert.deepEqual(stats(A.face("changes", null, to(1, 1, 0, "add"), DATA)), ["20|||"]);
  // No stat in the data, or not how it grows, or no family picked: none, not a guess.
  for (const plan of [to(1, 5, 3, "new_card"), to(2, 5, 3, "add"), to(3, null, 3, "add")]) assert.deepEqual(A.face("changes", old, plan, DATA).stats, []);
  assert.equal(A.face("changes", null, to(3, null, 3, "add"), DATA).level, null);
});

check("a kept card's face is the worn one's, and a kept empty place has none", () => {
  const rare = on(1, 2, "2", { grade: "Rare", max_enchant: 3 });
  const f = A.face("changes", rare, to(1, 1, 2, "kept", { grade: "Rare" }), DATA);
  assert.deepEqual([A.signed(f.enchant), f.enchant.cls, f.level, f.marks, stats(f)], ["+2", "", 40, ["on", "on", "off"], ["20|+2||"]]);
  assert.equal(A.face("changes", null, to(3, null, null, "kept", { grade: null }), DATA), null);
});

check("a card's action in words", () => {
  const card = (action, more) => ({ action, enchants_to_do: 0, rows: [], new_because: null, ...more });
  const say = (c, known) => A.action(c, known).text;
  assert.equal(say(card("kept")), "Kept");
  assert.equal(say(card("unchanged")), "No change");
  assert.equal(say(card("enchant", { enchants_to_do: 2 })), "Enchant +2");
  assert.equal(say(card("redistribute")), "Move levels");
  assert.equal(say(card("redistribute", { enchants_to_do: 1 })), "Move levels, enchant +1");
  assert.equal(say(card("change_skills", { rows: [{ change: "changed" }, { change: "same" }] })), "Change 1 skill");
  assert.equal(say(card("change_skills", { enchants_to_do: 3, rows: [{ change: "changed" }, { change: "changed" }] })), "Change 2 skills, enchant +3");
  assert.equal(say(card("add")), "Add a card");
  // With your cards not known, an empty place isn't said to be empty.
  assert.deepEqual([A.action(card("add"), false).text, A.action(card("add"), false).why], ["A card", ""]);
  for (const why of ["asked", "family", "grade", "skills", "rules"]) assert.ok(A.action(card("new_card", { new_because: why })).why, why);
  assert.equal(A.action(card(null)), null);
});

check("the plan's work in figures", () => {
  const plan = (actions, cost) => ({ feasible: true, cards: actions.map((action) => ({ action })), cost });
  assert.deepEqual(A.todo(plan(["kept", "unchanged"], { skill_changes: 0, enchants: 0 })), [], "nothing to do");
  assert.deepEqual(A.todo(plan(["kept", "enchant"], { skill_changes: 0, enchants: 1 })), [{ n: 1, word: "card to work on" }, { n: 1, word: "enchant to do" }]);
  assert.deepEqual(A.todo(plan(["change_skills", "enchant", "add"], { skill_changes: 2, enchants: 4 })), [{ n: 3, word: "cards to work on" }, { n: 2, word: "skills to change" }, { n: 4, word: "enchants to do" }]);
  assert.equal(A.todo({ feasible: false, cards: [], cost: null }), null);
});

check("a set effect: on now, in the plan, both or neither", () => {
  const of = (now, planned, works = true) => A.effectMark({ now, planned }, works);
  const all = [of(true, true), of(true, false), of(false, true), of(false, false)];
  assert.deepEqual(all.map((m) => m.word), ["Active now and in the plan", "Active now, lost in the plan", "Active in the plan", "Not active"]);
  assert.equal(new Set(all.map((m) => m.sign)).size, 4);
  // With no plan that works, only what's worn is spoken of.
  assert.deepEqual([of(true, false, false).word, of(false, true, false).word], ["Active now", "Not active"]);
  // With the worn cards not known, nothing is said of now.
  const unknown = [[true, true], [false, true], [false, false]].map(([planned, works]) => A.effectMark({ now: false, planned }, works, false).word);
  assert.deepEqual(unknown, ["Active in the plan", "Not active in the plan", "Not known"]);
});

check("whether the worn cards meet a target", () => {
  assert.equal(A.metMark({ now: 4 }, 4, true).word, "Met");
  assert.equal(A.metMark({ now: 5 }, 4, true).word, "Not yet", "exactly, not at least");
  assert.equal(A.metMark({ now: 4 }, 0, true), null);
  assert.equal(A.metMark({ now: 0 }, 4, false), null, "cards not known: nothing said");
});

// ---------------------------------------------------------------- the character's own levels

check("what the planned cards give: every skill on them, over all of them", () => {
  const rows = (...all) => ({ rows: all.map(([o, n, filler]) => ({ old: o, new: n, filler: !!filler })) });
  const cards = [
    rows([l(1, 2), l(1, 4)], [l(2, 1), l(3, 1), true]),
    // A kept card as it is, a skill that goes, and one that only fills.
    rows([l(1, 3), l(1, 3)], [l(4, 2), null], [null, l(3, 2), true]),
    rows(),
  ];
  assert.deepEqual([...A.fromCards({ feasible: true, cards })], [[1, 7], [3, 3]]);
  assert.equal(A.fromCards({ feasible: false, cards }), null);
  assert.equal(A.fromCards(null), null);
});

check("a skill's own level, now and with the plan", () => {
  const say = (...of) => {
    const r = A.ownLevel(...of);
    return [r.now, r.to, r.mark ? `${r.mark.sign} ${r.mark.word}` : "", r.cls].join("|");
  };
  // The level has the worn cards' levels in it: they go, the planned ones come.
  assert.equal(say(16, 3, 5), "16|→ 18|up +2|up");
  assert.equal(say(16, 5, 3), "16|→ 14|down −2|down");
  assert.equal(say(16, 5, 5), "16|||same");
  // One nobody asked for: comes onto a card, or drops off them all.
  assert.equal(say(10, 0, 1), "10|→ 11|up +1|up");
  assert.equal(say(12, 2, 0), "12|→ 10|down −2|down");
  // No largest level is known, so none is made up.
  assert.equal(say(26, 8, 12), "26|→ 30|up +4|up");
  // No plan: the level now, and nothing said of another.
  assert.equal(say(16, 3, null), "16|||");
  // Not learned, and not known, are two things, and neither gets a level.
  assert.equal(say(0, 0, 4), "Not learned|||unlearned");
  assert.equal(say(undefined, 0, 4), "–|||unknown");
  // The cards give all of the level, or more: they're from another moment than the level.
  assert.equal(say(4, 4, 6), "4|→ ?||unknown");
  assert.equal(say(4, 3, 6), "4|→ 7|up +3|up");
  for (const of of [[16, 3, 5], [16, 5, 5], [16, 3, null], [0, 0, 4], [undefined, 0, 4], [4, 4, 6]]) assert.ok(A.ownLevel(...of).title, String(of));
});

check("how many levels go up and down, in a line", () => {
  const of = (up, down) => A.levelsSaid([...Array(up).fill({ cls: "up" }), ...Array(down).fill({ cls: "down" }), { cls: "same" }, { cls: "unlearned" }]);
  assert.deepEqual([of(0, 0), of(1, 0), of(5, 3), of(2, 1), of(0, 1), of(0, 2)], ["No skill's level changes", "1 skill goes up", "5 skills go up, 3 go down", "2 skills go up, 1 goes down", "1 skill goes down", "2 skills go down"]);
});

if (failed.length) {
  console.error(`arcana: ${failed.length} failed`);
  process.exit(1);
}
console.log(`arcana: ok (${passed} checks)`);
