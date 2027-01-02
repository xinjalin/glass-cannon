// The black market (ui/blackmarket.js) as a page of the launcher and as the small window that
// comes up at the merchant, run around a stand-in for the app:
// node crates/glass-cannon/ui-tests/blackmarket.test.mjs (exits non-zero on a failure).
// Made-up items and characters only.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, parse, read } from "./shellpage.mjs";

const MIN = 60_000;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

// (An icon comes in its letter's place.)
class Element extends Node {
  replaceWith(n) {
    const kids = this.parentElement.kids;
    kids[kids.indexOf(this)] = n;
    n.parentElement = this.parentElement;
    this.parentElement = null;
  }
}

const START = 1_000_000 * MIN;
const OFFER = { item: 7001, name: "Made-up wings", kind: "wings", detail: null, grade: "rare", pet: null, pet_level: null, pet_souls: null, pet_next: null, owned: false, effect: null, count: 1, price: 100, discounted_price: 70, percent_off: 30, sold_out: false, seen: 3, first_ms: 0 };
const offer = (item, more) => ({ ...OFFER, item, owned: null, seen: 9, ...more });
const pet = (item, level, souls, next, more) => offer(item, { name: `Made-up pet ${item}`, kind: "pet", detail: "Fera", pet: item, pet_level: level, pet_souls: souls, pet_next: next, ...more });
const shelf = (name, offers, more) => ({ page: 1, name, offers, next_refresh_ms: START + 23 * MIN, seen_ms: START, stale: false, refreshes: 0, looks: 4, ...more });
const answerOf = (...characters) => ({ you: "Mine", characters, next_refresh_ms: START + 23 * MIN });

// The page, in the launcher or not; what it asks, and a clock moved by hand.
async function page(launcher, storage = new Map(), answer = answerOf({ name: "Mine", pages: [shelf("special", [OFFER])] }), icons = {}, session = {}) {
  const polls = [];
  const calls = [];
  const clock = { now: START };
  const document = {
    hidden: false,
    on: {},
    createElement: (tag) => new Element(tag, document),
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    querySelectorAll: (q) => root.querySelectorAll(q),
    addEventListener: (type, fn) => (document.on[type] ||= []).push(fn),
  };
  const root = parse(read("blackmarket.html"), document, Element);
  document.documentElement = root;
  document.body = document.activeElement = new Element("body", document);
  if (launcher) root.classList.add("in-shell");
  const $ = document.getElementById;
  const context = vm.createContext({
    console,
    document,
    $,
    el: (tag, cls, text) => {
      const n = new Element(tag, document);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    },
    timeOfDay: () => "10:00",
    dayAndTime: () => "a day",
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    sessionStorage: { getItem: (k) => session[k] ?? null, setItem: (k, v) => (session[k] = String(v)) },
    setInterval: (fn) => polls.push(fn),
    setTimeout,
    Date: { now: () => clock.now },
    invoke: async (cmd, args) => {
      calls.push(cmd === "shop_icon" ? `shop_icon ${args.item}` : cmd);
      return cmd === "black_market" ? JSON.parse(JSON.stringify(answer)) : (icons[args.item] ?? null);
    },
  });
  for (const f of ["pagekit.js", "blackmarket.js"]) vm.runInContext(read(f), context, { filename: f });
  const flush = () => new Promise((r) => setTimeout(r));
  await flush();
  return {
    $,
    root,
    document,
    shows: root.querySelectorAll("#show [data-show]"),
    calls,
    clock,
    flush,
    answer,
    shelves: () => root.querySelectorAll(".bm-shelf"),
    rows: () => root.querySelectorAll(".bm-row"),
    async poll() {
      for (const f of polls) f();
      await flush();
    },
    async turned(shown) {
      document.hidden = !shown;
      for (const f of document.on.visibilitychange || []) f();
      await flush();
    },
  };
}
const asks = (p) => p.calls.filter((c) => c === "black_market").length;
// What's to be read of it, each part's words apart.
const words = (n) => n.kids.map((k) => (typeof k === "string" ? k : words(k))).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
const line = (n) => n.textContent.replace(/\s+/g, " ").trim();
const name = (row) => line(row.querySelector(".bm-title"));
const tags = (row) => row.querySelectorAll(".gk-tag").map((t) => [line(t), t.className]);

await test("left, or the launcher put away: nothing is asked; shown again it's asked at once, not at the next poll", async () => {
  const p = await page(true);
  assert.equal(asks(p), 1);
  await p.poll();
  assert.equal(asks(p), 2);
  await p.turned(false);
  await p.poll();
  await p.poll();
  assert.equal(asks(p), 2, "nothing while it's left");
  await p.turned(true);
  assert.equal(asks(p), 3, "at once");
});

await test("who was picked by hand is there again when the page is made anew; the small window goes by who plays", async () => {
  const both = answerOf({ name: "Mine", pages: [shelf("special", [OFFER])] }, { name: "Other", pages: [shelf("pets", [OFFER])] });
  const who = (p) => p.$("characters").children.filter((b) => b.getAttribute("aria-selected") === "true").map((b) => b.textContent);
  const session = {};
  const p = await page(true, undefined, both, {}, session);
  assert.deepEqual([who(p), session], [["Mine"], {}]);
  p.$("characters").children[1].click();
  assert.deepEqual(session, { "black-market-character": "Other" });
  assert.deepEqual(who(await page(true, undefined, both, {}, session)), ["Other"]);
  const small = await page(false, undefined, both, {}, session);
  assert.deepEqual(who(small), ["Mine"]);
  delete session["black-market-character"];
  small.$("characters").children[1].click();
  assert.deepEqual(session, {}, "and keeps nothing");
});

await test("the time to the next offers counts down with nothing else changed", async () => {
  const p = await page(true);
  assert.equal(p.$("count").textContent, "new offers in 23m");
  p.clock.now += 3 * MIN;
  await p.poll();
  assert.equal(p.$("count").textContent, "new offers in 20m");
  p.answer.next_refresh_ms = p.clock.now + 65 * MIN;
  await p.poll();
  assert.equal(p.$("count").textContent, "new offers in 1h 5m");
});

await test("the small window has it after its name, as before", async () => {
  const p = await page(false);
  assert.equal(p.$("count").textContent, "· new offers in 23m");
  // The window is dragged by all of its title bar's words.
  for (const n of [p.$("bar"), p.root.querySelector(".brand"), p.$("count"), ...p.$("count").children]) assert.equal(n.getAttribute("data-tauri-drag-region"), "", n.tag);
});

await test("what's chosen is kept, and reaches the small window and the page from each other", async () => {
  const storage = new Map();
  const small = await page(false, storage);
  const inside = await page(true, storage);
  const chosen = (p) => [p.$("hide-maxed").attrs["aria-pressed"], ...p.shows.map((b) => b.attrs["aria-selected"])];
  inside.$("hide-maxed").on.click[0]();
  inside.shows[1].on.click[0]();
  assert.deepEqual([...storage], [["black-market-hide-maxed", "1"], ["black-market-show", "worth"]]);
  assert.deepEqual(chosen(small), ["false", "true", "false"]);
  await small.poll();
  assert.deepEqual(chosen(small), ["true", "false", "true"]);
  small.$("hide-maxed").on.click[0]();
  await inside.poll();
  assert.deepEqual(chosen(inside), ["false", "false", "true"]);
});

// ---- what it draws

const SPECIAL = [
  offer(1, { name: "Theostone: Made-up Schemes", kind: "theostone", effect: "Made-up effect (5 s cooldown)", seen: 2 }),
  offer(2, { name: "Made-up chest", kind: "skin chest", count: 20, price: 1_250_000, discounted_price: 1_000_000, percent_off: 20, seen: 1187 }),
  offer(3, { name: null, kind: null, grade: null, percent_off: 0, discounted_price: 5, price: 5 }),
];
const PETS = [pet(11, 0, 25, 75), pet(12, 2, 60, 150), pet(13, 5, 0, null), pet(14, 1, 0, 100, { seen: 1 }), pet(15, 0, 0, 75, { sold_out: true })];
const SKINS = [offer(21, { name: "Made-up hood", kind: "skin", detail: "Helm", owned: false, seen: 1 }), offer(22, { name: "Made-up boots", kind: "skin", detail: "Boots", owned: true, seen: 1 })];
const full = () => answerOf(
  { name: "Mine", pages: [shelf("special", SPECIAL, { looks: 40 }), shelf("pets", PETS, { looks: 40 }), shelf("skins", SKINS, { looks: 40 })] },
  { name: "Player-B", pages: [shelf("special", SPECIAL.slice(1), { looks: 40 })] },
);

await test("an offer says what it is, how it stands with you in one tag, how often it was seen, and what it costs", async () => {
  const p = await page(true, new Map(), full());
  assert.deepEqual(p.shelves().map((s) => words(s.querySelector(".bm-shead"))), ["special Opened 10:00", "pets Opened 10:00", "skins Opened 10:00"]);
  const said = p.rows().map((r) => [name(r), ...r.querySelectorAll(".bm-line").map((l) => l.children.map(line).join(" | ")), ...r.querySelector(".bm-sum").children.map(line)]);
  assert.deepEqual(said, [
    ["Made-up Schemes", "Rare | Theostone", "Seen 2× in 40 looks", "70", "−30%", "was 100"],
    ["Made-up chest", "Skin chest ×20", "Seen 1187× in 40 looks", "1,000,000", "−20%", "was 1,250,000"],
    ["Unnamed", "Item 3", "Seen 9× in 40 looks", "5"],
    ["Made-up pet 11", "Not yet | Pet, Fera", "25/75 | Seen 9× in 40 looks", "70", "−30%", "was 100"],
    ["Made-up pet 12", "Pet, Fera, level 2", "60/150 | Seen 9× in 40 looks", "70", "−30%", "was 100"],
    ["Made-up pet 13", "Highest level | Pet, Fera", "Level 5 | Seen 9× in 40 looks", "70", "−30%", "was 100"],
    ["Made-up pet 14", "Rare | Pet, Fera, level 1", "0/100 | First time seen", "70", "−30%", "was 100"],
    ["Made-up pet 15", "Bought | Pet, Fera", "0/75 | Seen 9× in 40 looks", "70", "−30%", "was 100"],
    ["Made-up hood", "Missing | Skin, Helm", "First time seen", "70", "−30%", "was 100"],
    ["Made-up boots", "Have | Skin, Boots", "First time seen", "70", "−30%", "was 100"],
  ]);
  // What's still to get stands out, what's seldom offered is gold, the rest is plain; and
  // what there's nothing more of stands back.
  assert.deepEqual(p.rows().flatMap(tags), [["Rare", "gk-tag gold"], ["Not yet", "gk-tag fill"], ["Highest level", "gk-tag"], ["Rare", "gk-tag gold"], ["Bought", "gk-tag"], ["Missing", "gk-tag fill"], ["Have", "gk-tag"]]);
  assert.deepEqual(p.rows().filter((r) => r.classList.contains("gk-low")).map(name), ["Made-up pet 13", "Made-up pet 15", "Made-up boots"]);
  // How far along a pet is, as a bar too.
  assert.deepEqual(p.root.querySelectorAll(".gk-meter").map((m) => Math.round(+m.children[0].props["--at"])), [33, 40, 0, 0]);
});

await test("an outfit's tag says your characters have its pieces, not that one of them has it", async () => {
  const SETS = [offer(31, { name: "Made-up suit", kind: "skin", detail: "Set", owned: true }), offer(32, { name: "Made-up gown", kind: "skin", detail: "Set", owned: false }), offer(33, { name: "Made-up mask", kind: "skin", detail: "Helm", owned: true })];
  const p = await page(true, new Map(), answerOf({ name: "Mine", pages: [shelf("skins", SETS)] }));
  assert.deepEqual(p.rows().map((r) => r.querySelector(".gk-tag").title), [
    "Your characters have every piece of it (as the game last sent your collection)",
    "None of your characters has it yet (as the game last sent your collection)",
    "One of your characters has it (as the game last sent your collection)",
  ]);
});

await test("what a Theostone does, a discount's price before and the counts behind the words are in the titles", async () => {
  const p = await page(true, new Map(), full());
  const [stone, chest, unnamed, kitten, , most] = p.rows();
  assert.equal(stone.querySelector(".bm-title").title, "Theostone: Made-up Schemes: Made-up effect (5 s cooldown)");
  assert.equal(line(stone.querySelector(".bm-effect")), "Made-up effect (5 s cooldown)");
  assert.equal(chest.querySelector(".gk-ok").title, "1,250,000 before the discount");
  assert.equal(chest.querySelector(".bm-seen").title, "On offer in 1187 of the 40 hourly special pages you've opened (all characters), first a day");
  assert.equal(unnamed.querySelector(".bm-title").title, "Item 3: not in the item data");
  assert.match(kitten.querySelector(".bm-souls").title, /^None of your characters has it yet: 25 of the 75 souls it takes to summon/);
  assert.match(most.querySelector(".gk-tag").title, /^At its highest level on one of your characters/);
  // What a Theostone does: all over its row, and on its picture, which has its grade to say too.
  assert.equal(stone.title, "Theostone: Made-up Schemes: Made-up effect (5 s cooldown)");
  assert.equal(stone.querySelector(".bm-art").title, "Rare grade. Made-up effect (5 s cooldown)");
  assert.equal(chest.title, "", "nothing to say of others");
  assert.equal(chest.querySelector(".bm-art").title, "Rare grade");
  assert.equal(unnamed.querySelector(".bm-art").title, "");
  // Each tag says what it goes by. (Rare is a grade in the game too.)
  const of = (text) => p.rows().flatMap((r) => r.querySelectorAll(".gk-tag")).find((g) => line(g) === text).title;
  assert.match(of("Rare"), /^Seldom on offer\. On offer in 2 of the 40 hourly special pages/);
  assert.match(of("Not yet"), /^None of your characters has it yet .*pets\)$/);
  assert.match(of("Missing"), /^None of your characters has it yet .*collection\)$/);
  assert.match(of("Have"), /^One of your characters has it .*collection\)$/);
  assert.match(of("Bought"), /^Bought already/);
  assert.equal(p.$("count").title, "Every character's offers change on the hour (10:00)");
  assert.match(p.$("hide-maxed").title, /^Leave out what there's nothing more to get from/);
  assert.match(p.shows[1].title, /^Pets, skins and wings you don't have yet/);
  assert.deepEqual(["pin", "close"].map((id) => p.$(id).getAttribute("aria-label")), ["Keep on top", "Close"]);
});

await test("worth a look: what you don't have or have seldom seen, counted as it's shown", async () => {
  const p = await page(true, new Map(), full());
  assert.equal(line(p.shows[1]), "Worth a look 6");
  p.shows[1].click();
  assert.deepEqual(p.rows().map(name), ["Made-up Schemes", "Made-up pet 11", "Made-up pet 14", "Made-up pet 15", "Made-up hood", "Made-up boots"]);
  assert.equal(p.rows().length, +line(p.$("worth-count")));
  // Of those, the ones you have: one less, here and in the count, and it says so.
  p.$("hide-maxed").click();
  assert.deepEqual([p.rows().length, line(p.$("worth-count"))], [5, "5"]);
  assert.equal(words(p.shelves()[2].querySelector(".bm-none")), "1 hidden: you have it");
});

await test("worth a look leaves out a page that has nothing of it", async () => {
  const answer = full();
  answer.characters[0].pages[2].offers = [offer(23, { name: "Made-up gloves", kind: "skin", owned: true })];
  const p = await page(true, new Map(), answer);
  const pages = () => p.shelves().map((s) => line(s.querySelector(".gk-label")));
  assert.deepEqual(pages(), ["special", "pets", "skins"]);
  p.shows[1].click();
  assert.deepEqual(pages(), ["special", "pets"]);
});

await test("what you have hidden: the pages stay, and say how many", async () => {
  const p = await page(true, new Map([["black-market-hide-maxed", "1"]]), answerOf({ name: "Mine", pages: [shelf("pets", [pet(1, 5, 0, null), pet(2, 5, 0, null)]), shelf("skins", [])] }));
  assert.deepEqual(p.shelves().map(words), ["pets Opened 10:00 2 hidden: you have them", "skins Opened 10:00 Nothing on this page"]);
  assert.equal(p.$("hide-maxed").attrs["aria-pressed"], "true");
});

await test("an old hour's page says since when, and nothing in it calls you", async () => {
  const p = await page(true, new Map(), answerOf({ name: "Mine", pages: [shelf("skins", SKINS, { stale: true, looks: 40 })] }));
  assert.equal(words(p.shelves()[0]).startsWith("skins From a day. Open it again."), true, words(p.shelves()[0]));
  assert.deepEqual(p.rows().flatMap(tags), [["Missing", "gk-tag"], ["Have", "gk-tag"]]);
  assert.ok(p.rows().every((r) => r.classList.contains("gk-low")));
});

await test("nothing to show says what to do about it", async () => {
  const none = await page(true, new Map(), { ...answerOf(), you: null });
  assert.equal(none.$("empty").hidden, false);
  assert.equal(none.$("pages").hidden, true);
  assert.equal(none.$("characters").hidden, true);
  assert.equal(line(none.$("worth-count")), "");
  assert.match(words(none.$("empty")), /^No offers yet Open the Black Cloud Merchant in the shop \(H\) with the meter open/);
  const had = await page(false, new Map([["black-market-show", "worth"]]), answerOf({ name: "Mine", pages: [shelf("skins", [offer(1, { owned: true })])] }));
  assert.match(words(had.$("empty")), /^Nothing worth a look .* Show all$/);
  had.$("empty").querySelector("button").click();
  assert.equal(had.$("empty").hidden, true);
  assert.equal(had.rows().length, 1);
  assert.ok(had.document.activeElement === had.shows[0], "the keys go to what was picked");
  had.shows[0].fire("keydown", { key: "ArrowRight" });
  assert.equal(had.shows[1].attrs["aria-selected"], "true", "and the arrows go on from there");
});

await test("a character a tab with a second one, you first picked, and what they haven't opened yet", async () => {
  const p = await page(true, new Map(), full());
  const who = () => p.$("characters").children.map((b) => [line(b), b.attrs["aria-selected"]]);
  assert.deepEqual(who(), [["Mine", "true"], ["Player-B", "false"]]);
  assert.equal(p.root.querySelectorAll(".bm-unopened").length, 0);
  p.$("characters").children[1].click();
  assert.deepEqual(who(), [["Mine", "false"], ["Player-B", "true"]]);
  assert.deepEqual(p.shelves().length, 1);
  assert.equal(words(p.root.querySelector(".bm-unopened")), "Not opened yet Pets and skins show here once you open them at the Black Cloud Merchant in the shop (H), with the meter open.");
  // The arrows go on to the next, and pick it.
  p.$("characters").children[1].fire("keydown", { key: "ArrowLeft" });
  assert.deepEqual(who(), [["Mine", "true"], ["Player-B", "false"]]);
  assert.equal((await page(true)).$("characters").hidden, true, "one alone needs none");
});

await test("many characters are a list, left as it is by what's read meanwhile", async () => {
  const many = answerOf(...["Mine", "", "c", "d", "e", "f", "g"].map((name) => ({ name, pages: [shelf("special", name === "c" ? SPECIAL : [OFFER])] })));
  const p = await page(false, new Map(), many);
  const list = p.$("characters").children[0];
  assert.equal(list.tag, "select");
  assert.deepEqual([list.value, ...list.children.map(line)], ["Mine", "Mine, playing now", "Unnamed", "c", "d", "e", "f", "g"]);
  list.value = "c";
  list.fire("change");
  assert.equal(p.rows().length, 3);
  many.characters[2].pages[0].offers = SPECIAL.slice(1);
  await p.poll();
  assert.equal(p.rows().length, 2, "drawn again");
  assert.ok(p.$("characters").children[0] === list, "an open list isn't taken away");
  assert.equal(list.value, "c");
});

await test("an icon is asked for once, for what's shown, and comes in its letter's place", async () => {
  const p = await page(true, new Map([["black-market-show", "worth"]]), full(), { 1: "data:image/png;base64,AA==" });
  const asked = () => p.calls.filter((c) => c.startsWith("shop_icon")).map((c) => +c.split(" ")[1]);
  assert.deepEqual(asked(), [1, 11, 14, 15, 21, 22]);
  const art = p.root.querySelectorAll(".bm-art");
  assert.deepEqual(art.map((a) => [a.tag, line(a)]), [["img", ""], ["span", "P"], ["span", "P"], ["span", "P"], ["span", "S"], ["span", "S"]]);
  assert.equal(art[0].title, "Rare grade. Made-up effect (5 s cooldown)");
  // (Drawn again before the answers come: not asked again.)
  p.shows[0].click();
  p.shows[1].click();
  p.shows[0].click();
  await p.flush();
  assert.deepEqual(asked(), [1, 11, 14, 15, 21, 22, 2, 3, 12, 13]);
});

await test("what's read while something is pressed is drawn once it's let go", async () => {
  const p = await page(true, new Map(), full());
  const rows = p.rows();
  const fire = (type, target) => p.document.on[type].forEach((fn) => fn({ target, buttons: 1 }));
  fire("pointerdown", p.shows[1]);
  p.answer.characters[0].pages.length = 1;
  await p.poll();
  // (By hand: assert would write the whole page out in its message, for minutes.)
  assert.ok(rows.length === p.rows().length && p.rows().every((r, i) => r === rows[i]), "the same rows under the press");
  fire("pointerup", p.shows[1]);
  await p.flush();
  assert.equal(p.rows().length, 3);
});

await test("no brackets round a word, in either place", async () => {
  for (const launcher of [true, false]) {
    for (const [answer, stored] of [[full()], [full(), [["black-market-show", "worth"]]], [answerOf()], [answerOf({ name: "", pages: [shelf("skins", SKINS, { stale: true })] }, { name: "b", pages: [] })]]) {
      const p = await page(launcher, new Map(stored), answer);
      for (const n of p.root.all()) for (const t of [...n.kids.filter((k) => typeof k === "string"), n.title, n.attrs["aria-label"] || ""]) assert.ok(!/[[\]]/.test(t), t);
    }
  }
});

// ---- its sheet

const css = read("blackmarket.css").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => [s.trim(), b.trim()]);

await test("the time to the next offers stands in the hidden title bar's place: neither is hidden", () => {
  for (const [heads, body] of rules) if (/display:\s*none/.test(body)) assert.doesNotMatch(heads, /(#bar|#count|\.bm-when)\s*(,|$)/);
});

await test("the adapter is the page's first script; its rules are this page's alone, and each says which place it's for", () => {
  assert.match(read("blackmarket.html").match(/<script src="([^"]+)"/)[1], /^inshell\.js$/);
  assert.ok(rules.length > 40);
  // (panel.css's rows of the same beginning are the collection's too.)
  for (const [h] of rules) for (const one of h.split(/,(?![^(]*\))/)) assert.match(one.trim(), /^html\.kit(\.in-shell|:not\(\.in-shell\))? body\[data-panel="blackmarket"\] /, one);
  // The small window is in the overlay's theme, which may be a light one: no colour of its own.
  for (const [h, b] of rules) assert.doesNotMatch(b, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![\w-])(white|black)(?![\w-])/i, h);
});

const IN = 'html.kit.in-shell body[data-panel="blackmarket"] ', OUT = 'html.kit:not(.in-shell) body[data-panel="blackmarket"] ', BOTH = 'html.kit body[data-panel="blackmarket"] ';
const ruled = (head) => rules.filter(([h]) => h === head).map(([, b]) => b).join(" ");

await test("the price before and what a Theostone does are in sight only where there's the room", () => {
  for (const one of [".bm-was", ".bm-effect"]) {
    assert.match(ruled(BOTH + one), /display: none/, one);
    assert.match(ruled(IN + one), /display: block/, one);
    assert.equal(ruled(OUT + one), "", one);
  }
});

await test("the small window's lights are never pushed out: its name gives way, and says the whole", () => {
  assert.match(ruled(`${OUT}#bar`), /min-width: 0/);
  assert.match(ruled(`${OUT}#bar .brand`), /flex: 0 1 auto; min-width: 0; overflow: hidden;.*text-overflow: ellipsis/);
  assert.match(read("blackmarket.html"), /<h1 class="brand gk-title" title="Black market"/);
});

await test("the characters' tabs stand in line with the rest: no older sheet gives them a margin by their id", () => {
  for (const f of ["theme.css", "panel.css", "window.css", "pagekit.css"]) assert.ok(!/#characters/.test(read(f)), f);
});

await test("two or three pages in a wide window stand together, each as wide as it may be", () => {
  const most = ruled(`${BOTH}.bm-shelves > *`).match(/max-width: (\d+px)/)[1];
  assert.equal(ruled(`${BOTH}.bm-shelves:has(> :nth-child(2):last-child)`), `grid-template-columns: repeat(2, minmax(0, ${most}));`);
  assert.equal(ruled(`${BOTH}.bm-shelves:has(> :nth-child(3))`), `grid-template-columns: repeat(3, minmax(0, ${most}));`);
});

console.log(`${passed} passed`);
