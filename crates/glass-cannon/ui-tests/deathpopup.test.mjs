// The death popup's cards (ui/deathpopup.js), run as the page has it with just enough of a
// page around it: node crates/glass-cannon/ui-tests/deathpopup.test.mjs (exits non-zero on
// a failure). Made-up deaths only.
//
// What the page is given: the app (deathpopup.rs → death_popup) has already kept the last
// hits the look asks for and dropped the effects when they're off; the page puts deaths
// that come within 2 s of each other on one card, and caps the sample card's hits itself.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");

// Just enough of an element: a class, a text, a title, children.
function node(tag) {
  const n = {
    tag,
    className: "",
    textContent: "",
    title: "",
    kids: [],
    parent: null,
    classList: {
      add: (c) => { if (!n.classList.contains(c)) n.className = `${n.className} ${c}`.trim(); },
      remove: (c) => { n.className = n.className.split(" ").filter((x) => x && x !== c).join(" "); },
      contains: (c) => n.className.split(" ").includes(c),
    },
    append(...k) { for (const x of k) { x.parent = n; n.kids.push(x); } },
    prepend(...k) { for (const x of k) x.parent = n; n.kids.unshift(...k); },
    replaceChildren(...k) { n.kids = []; n.append(...k); },
    setAttribute(k, v) { n[k] = v; },
    remove() { if (n.parent) n.parent.kids = n.parent.kids.filter((x) => x !== n); n.parent = null; },
  };
  return n;
}
const has = (n, c) => n.className.split(" ").includes(c);
const all = (n, c) => n.kids.flatMap((k) => [...(has(k, c) ? [k] : []), ...all(k, c)]);
const one = (n, c) => {
  const [x, ...rest] = all(n, c);
  assert.ok(x && !rest.length, `one .${c}, not ${all(n, c).length}`);
  return x;
};
const text = (n) => n.textContent + n.kids.map(text).join("");

// The page's own el and fmt (panel.js) and sign (theme.js), on the made-up elements.
const panelJs = read("panel.js");
const helper = (name) => {
  const src = panelJs.match(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}\\n`));
  assert.ok(src, `panel.js has no ${name}`);
  return src[0];
};
const document = { hidden: true, createElement: node, addEventListener() {} };
const { el, fmt, sign } = new Function("document", `${helper("el")}${helper("fmt")}${read("theme.js").match(/\nwindow\.sign = [^]*?\n\};\n/)[0].replace("window.sign =", "const sign =")}; return { el, fmt, sign };`)(document);

// deathpopup.js itself, whole, with what theme.js and panel.js would have given it, and a
// way in to what it keeps.
const panel = node("div");
const listeners = [];
const answers = [];
// What the page told the overlay.
const posted = [];
const page = {
  window: { addEventListener: (type, fn) => listeners.push({ type, fn }), parent: { postMessage: (m) => posted.push(m) } },
  document,
  el,
  fmt,
  sign,
  iconFor: (key, label) => el("span", "icon blank", label ? label[0] : ""),
  $: (id) => (id === "panel" ? panel : null),
  setTimeout: () => 0,
  clearTimeout() {},
  requestAnimationFrame() {},
  onTick() {},
  invoke: async (cmd) => {
    assert.equal(cmd, "death_popup");
    return answers.shift();
  },
};
const dp = new Function(
  ...Object.keys(page),
  `${read("deathpopup.js")}\nreturn { fill, add, poll, cards: () => cards };`,
)(...Object.values(page));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

const LOOK = { who: "party", seconds: 8, hits: 5, effects: true, sound: false, sound_choice: "chime" };
const hit = (before_s, amount, extra = {}) => ({ before_s, skill: 100010, skill_name: "Test Jab", from: "Test Boss", amount, dot: false, ...extra });
// A death as the app sends it, at at_ms: killed by Test Slam from 3,000 HP with a 5,000 blow.
function death(at_ms, name = "Testchanter", over = {}) {
  return {
    seq: 0,
    at_ms,
    you: false,
    in_fight: true,
    hp_last: 3000,
    ...over,
    death: {
      name,
      skill: 100020,
      skill_name: "Test Slam",
      killer: "Test Boss",
      hp_before: 3000,
      blow: 5000,
      blow_hits: 1,
      hits: [hit(2.4, 1200), hit(1.1, 800, { skill_name: "Test Burn", dot: true }), hit(0, 5000, { skill: 100020, skill_name: "Test Slam", kill: true })],
      effects: [],
      ...over.death,
    },
  };
}
const card = (deaths) => {
  const c = { box: el("section", "dp-card"), deaths };
  dp.fill(c);
  return c.box;
};
// (The skull before a title's words is drawn: a sign, with no text of its own.)
const title = (box) => {
  const t = one(box, "dp-title");
  assert.deepEqual([has(t.kids[0], "dp-skull"), has(t.kids[0], "i-skull"), t.kids[0]["aria-hidden"], text(t.kids[0])], [true, true, "true", ""]);
  return text(t);
};
// A fresh page: no cards up.
function clear() {
  for (const c of dp.cards()) c.box.remove();
  dp.cards().length = 0;
}

await test("one death: the title, the blow, HP and the hits it was given", () => {
  const box = card([death(1000)]);
  assert.equal(title(box), "Testchanter died");
  const line = one(box, "dp-death");
  // Alone on the card: the title says who, so the line doesn't.
  assert.equal(all(line, "dp-name").length, 0);
  assert.equal(text(one(line, "dp-by")), "Test Slam · Test Boss");
  assert.equal(text(one(line, "dp-hp")), "3,000 HP, hit for 5,000 (2,000 over)");
  const hits = one(line, "dp-hits").kids;
  assert.deepEqual(hits.map((h) => h.kids.map(text)), [
    ["\u22122.4s", "Test Jab", "1,200"],
    ["\u22121.1s", "Test Burn ·dot", "800"],
    ["0", "Test Slam", "5,000"],
  ]);
  assert.ok(has(hits[2], "kill") && !has(hits[0], "kill"));
  // A blow of several hits says so; none over, no "over".
  const many = card([death(1000, "Testchanter", { death: { blow: 2500, blow_hits: 3 } })]);
  assert.equal(text(one(many, "dp-hp")), "3,000 HP, hit for 2,500 in 3 hits");
  // The page lists every hit it's given: the app keeps the look's number (deathpopup.rs).
  const ten = card([death(1000, "Testchanter", { death: { hits: Array.from({ length: 10 }, (_, i) => hit(9 - i, 100)) } })]);
  assert.equal(one(ten, "dp-hits").kids.length, 10);
});

await test("the sample card keeps only as many hits as the look says", async () => {
  // The look comes with the poll; then the overlay's being arranged.
  document.hidden = false;
  answers.push({ look: { ...LOOK, hits: 2, effects: false }, seq: 4, cards: [] });
  await dp.poll();
  for (const l of listeners.filter((x) => x.type === "message")) l.fn({ data: { type: "gc-editing", on: true } });
  const [sample] = dp.cards();
  assert.ok(sample && sample.sample, "a sample card while arranging");
  assert.equal(title(sample.box), "Testchanter died");
  // The last two of its three, and no effects.
  assert.deepEqual(one(sample.box, "dp-hits").kids.map((h) => text(h.kids[1])), ["Sample burn ·dot", "Sample skill"]);
  assert.equal(all(sample.box, "dp-effects").length, 0);
  // A real death takes its place.
  answers.push({ look: { ...LOOK, hits: 2, effects: false }, seq: 5, cards: [death(50_000, "Testcleric")] });
  await dp.poll();
  assert.deepEqual(dp.cards().map((c) => [!!c.sample, title(c.box)]), [[false, "Testcleric died"]]);
  for (const l of listeners.filter((x) => x.type === "message")) l.fn({ data: { type: "gc-editing", on: false } });
  document.hidden = true;
  clear();
});

await test("two deaths 0.9 s apart share a card, each with its hits", () => {
  dp.add(death(10_000, "Testchanter"));
  dp.add(death(10_900, "Testcleric"));
  const cards = dp.cards();
  assert.equal(cards.length, 1);
  const box = cards[0].box;
  assert.equal(title(box), "2 died to Test Slam");
  const lines = all(box, "dp-death");
  assert.deepEqual(lines.map((l) => text(one(l, "dp-name"))), ["Testchanter", "Testcleric"]);
  for (const l of lines) assert.equal(one(l, "dp-hits").kids.length, 3);
  assert.equal(all(box, "dp-more").length, 0);
  // The card on the page is the one filled.
  assert.deepEqual(panel.kids, [box]);
  clear();
});

await test("two deaths 2.1 s apart get a card each", () => {
  dp.add(death(20_000, "Testchanter"));
  dp.add(death(22_100, "Testcleric"));
  // Newest first.
  assert.deepEqual(dp.cards().map((c) => title(c.box)), ["Testcleric died", "Testchanter died"]);
  assert.equal(panel.kids.length, 2);
  clear();
  // 2 s from the card's last death, not its first: a run of deaths stays one card.
  dp.add(death(30_000, "Testchanter"));
  dp.add(death(31_500, "Testcleric"));
  dp.add(death(33_400, "Testtemplar"));
  assert.deepEqual(dp.cards().map((c) => title(c.box)), ["3 died to Test Slam"]);
  clear();
});

await test("eight deaths on a card: five lines, the rest counted, no hits", () => {
  const names = ["Testchanter", "Testcleric", "Testtemplar", "Testranger", "Testsorcerer", "Testgladiator", "Testassassin", "Testspiritmaster"];
  names.forEach((n, i) => dp.add(death(40_000 + i * 200, n)));
  assert.equal(dp.cards().length, 1);
  const box = dp.cards()[0].box;
  assert.equal(title(box), "8 died to Test Slam");
  const lines = all(box, "dp-death");
  assert.deepEqual(lines.map((l) => text(one(l, "dp-name"))), names.slice(0, 5));
  assert.equal(text(one(box, "dp-more")), "+3 more");
  assert.equal(all(box, "dp-hits").length, 0);
  // Still the blow and HP on each line.
  for (const l of lines) assert.equal(text(one(l, "dp-hp")), "3,000 HP, hit for 5,000 (2,000 over)");
  clear();
  // Not all to one skill: just how many.
  const mixed = names.map((n, i) => death(40_000 + i * 200, n, i === 3 ? { death: { skill: 100030, skill_name: "Test Sweep" } } : {}));
  assert.equal(title(card(mixed)), "8 died");
});

await test("a killing blow under 0.05 s before the death reads 0", () => {
  const d = death(1000, "Testchanter", { death: { hits: [hit(0.6, 900), hit(0.049, 900), hit(0.04, 5000, { kill: true })] } });
  const at = one(card([d]), "dp-hits").kids.map((h) => text(h.kids[0]));
  assert.deepEqual(at, ["\u22120.6s", "0", "0"]);
  assert.ok(!at.some((t) => /0\.0s/.test(t)), "no −0.0s");
});

await test("a death with no fight on", () => {
  const nothing = { skill: 0, skill_name: null, killer: null, hp_before: null, blow: null, blow_hits: 0, hits: [] };
  const box = card([death(1000, "Testchanter", { in_fight: false, hp_last: null, death: nothing })]);
  assert.equal(text(one(box, "dp-hp")), "no fight on: no hits kept");
  assert.equal(text(one(box, "dp-by")), "no skill named");
  assert.equal(all(box, "dp-hits").length, 0);
  // With the HP it last had.
  const hp = card([death(1000, "Testchanter", { in_fight: false, hp_last: 1234, death: nothing })]);
  assert.equal(text(one(hp, "dp-hp")), "had 1,234 HP · no fight on: no hits kept");
  // In a fight, nothing at the end: no such note.
  const scripted = card([death(1000, "Testchanter", { hp_last: null, death: nothing })]);
  assert.equal(text(one(scripted, "dp-by")), "no killing hit");
  assert.equal(all(scripted, "dp-hp").length, 0);
});

await test("its sound: once a card, as chosen; its chime at first; none with it off", async () => {
  const sounds = async (at_ms, look) => {
    clear();
    posted.length = 0;
    answers.push({ seq: 1, look: { ...LOOK, ...look }, cards: [death(at_ms), death(at_ms + 500, "Testcleric")] });
    // (The page shown: it asks nothing while it's hidden.)
    document.hidden = false;
    await dp.poll();
    document.hidden = true;
    return posted.filter((m) => m.type === "gc-sound").map((m) => [m.choice, m.chime]);
  };
  assert.deepEqual(await sounds(100_000, { sound: true }), [["chime", "death"]]);
  assert.deepEqual(await sounds(200_000, { sound: true, sound_choice: "builtin:sound-08" }), [["builtin:sound-08", "death"]]);
  assert.deepEqual(await sounds(300_000, { sound: true, sound_choice: "Air Horn.wav" }), [["Air Horn.wav", "death"]]);
  assert.deepEqual(await sounds(400_000, { sound: true, sound_choice: undefined }), [["chime", "death"]]);
  assert.deepEqual(await sounds(500_000, { sound: false, sound_choice: "builtin:sound-08" }), []);
  clear();
});

console.log(`${passed} passed`);
