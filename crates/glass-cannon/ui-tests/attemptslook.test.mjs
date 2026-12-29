// The attempts page (ui/attempts.html, attempts.js) as it's drawn: its words, its order, its
// choices and what clearing asks and sends: node attemptslook.test.mjs (exits non-zero on a
// failure). What it asks for as it's shown and left is fightpages.test.mjs's. (Its nodes are
// compared by ===: assert.equal would write out two whole pages to tell their difference.)
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, flush, parse, run } from "./shellpage.mjs";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const NOW = new Date(2026, 11, 29, 15, 0).getTime();
const DAY = 86400000;

// ---------------------------------------------------------------- made-up tries

const boss = (name, kills, wipes, more = {}) => ({ boss: 1, name, attempts: kills + wipes, kills, wipes, first_ms: NOW - 40 * DAY, last_ms: NOW, first_kill_ms: kills ? NOW - 30 * DAY : null, fastest_kill_s: kills ? 251 : null, best_wipe: wipes ? 0.183 : null, best_wipe_ms: wipes ? NOW - 2 * DAY : 0, fight_s: (kills + wipes) * 60, ...more });
const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
const place = (name, kind, mode, bosses) => ({ name, kind, mode, bosses, attempts: sum(bosses, "attempts"), kills: sum(bosses, "kills"), wipes: sum(bosses, "wipes"), fight_s: sum(bosses, "fight_s"), last_ms: Math.max(...bosses.map((b) => b.last_ms)) });
const who = (name, places) => ({ name, places, attempts: sum(places, "attempts"), kills: sum(places, "kills"), wipes: sum(places, "wipes") });
const FORGE = () => place("Made-up Forge", "Sanctuary", "Conquest", [boss("First Warden", 9, 3), boss("The Last One", 0, 3, { best_wipe: 0.642 }), boss("Third Warden", 0, 8), boss("Mob 2301234", 0, 1, { best_wipe: null, best_wipe_ms: 0 })]);
const DUNGEON = () => place("Dungeon One", "Expedition", "Exploration", [boss("Gatekeeper", 14, 0, { last_ms: NOW - DAY }), boss("Boss Two", 3, 1, { last_ms: NOW - 9 * DAY, fastest_kill_s: 3725 })]);
const SEALED = () => place("Sealed Place", "Sealed Dungeon", null, [boss("Sealed Boss", 1, 0, { last_ms: NOW - 400 * DAY })]);
const RIFT = () => place("Invasion Rift", "Dimensional Invasion", null, [boss("Rift Lord", 1, 0)]);
const FIELD = () => place("field bosses & others", null, null, [boss("Field Boss", 2, 0)]);
const LIST = () => ({ you: "Player-A", characters: [who("Player-B[Siel]", [DUNGEON(), DUNGEON(), DUNGEON()]), who("Player-A", [FORGE(), DUNGEON(), SEALED(), RIFT(), FIELD()]), who("", [SEALED()])] });

// ---------------------------------------------------------------- the page

async function open(list = LIST(), { stored = {}, session = {}, language = [] } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null, addEventListener: (t, fn) => (doc.on[t] ||= []).push(fn) };
  const root = parse(read("attempts.html"), doc);
  // (#character-list: what's picked in it, as the browser keeps it.)
  Object.assign(doc, {
    documentElement: root, body: new Node("body", doc), createElement: (t) => new Node(t, doc),
    getElementById: (id) => { const n = root.all().find((x) => x.id === id); assert.ok(n, `no #${id}`); return n; },
    querySelectorAll: (s) => root.querySelectorAll(s), querySelector: (s) => root.querySelector(s),
  });
  doc.activeElement = doc.body;
  const p = { doc, root, list, calls: [], polls: [], waits: new Map(), stored, fail: false, $: doc.getElementById };
  let made = 0;
  const invoke = async (cmd, args = null) => {
    p.calls.push([cmd, args]);
    if (cmd === "clear_attempts") p.list.characters = p.list.characters.filter((c) => c.name !== args.character);
    if (cmd !== "attempts_list") return null;
    if (p.fail) throw "couldn't read it";
    return structuredClone(p.list);
  };
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } toLocaleDateString(l, o) { return super.toLocaleDateString(language, o); } }
  const scope = {
    document: doc, Date: Clock,
    window: { __TAURI__: { core: { invoke }, event: { listen: async () => () => {} }, window: { getCurrentWindow: () => ({ hide() {} }) } } },
    localStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => (stored[k] = v) },
    sessionStorage: { getItem: (k) => session[k] ?? null, setItem: (k, v) => (session[k] = String(v)), removeItem: (k) => delete session[k] },
    setInterval: (fn) => p.polls.push(fn), setTimeout: (fn, ms = 0) => (ms ? (p.waits.set((made += 1), fn), made) : (setImmediate(fn), 0)), clearTimeout: (n) => p.waits.delete(n),
    applyAppearance() {}, lastSeen: new Map(),
  };
  new Function(...Object.keys(scope), ["panel.js", "pagekit.js", "attempts.js"].map(read).join("\n"))(...Object.values(scope));
  await flush();
  p.text = (id) => p.$(id).textContent;
  p.poll = async () => { p.polls.forEach((fn) => fn()); await flush(); };
  p.later = () => { const due = [...p.waits.values()]; p.waits.clear(); due.forEach((fn) => fn()); };
  p.tabs = () => p.$("characters").children;
  p.kind = (k) => p.$("kinds").children.find((b) => b.dataset.kind === k).click();
  // The rows of the list, as said from left to right.
  p.rows = () => p.$("list").querySelectorAll(".gk-r");
  p.said = () => p.rows().map((r) => r.children.map((c) => c.children.some((k) => k.children.length || k.className.includes("gk-cut")) || c.children.length > 1 ? c.children.map((k) => k.textContent).filter(Boolean).join(" ") : c.textContent).join(" | "));
  p.names = () => p.said().map((r) => r.split(" | ")[0]);
  return p;
}
// Every word and title on the page that's to be seen.
const words = (p) => {
  const out = [];
  const go = (n) => {
    if (n.hidden) return;
    if (n.title) out.push(n.title);
    for (const k of n.kids) typeof k === "string" ? out.push(k) : go(k);
  };
  go(p.root);
  return out;
};
const day = (ms, o = {}) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "short", ...o });
const hour = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

await run({
  async "what you've done with all of it, first"() {
    const p = await open();
    assert.equal(p.$("totals").hidden, false);
    assert.deepEqual(["tries", "whose", "count", "kills", "kills-share", "wipes", "wipes-share", "fought", "fought-each", "down", "left"].map(p.text), [
      "46", "Tries by Player-A", `last ${hour(NOW)}`, "30", "65% of tries", "16", "35% of tries", "46m", "1:00 a try", "6 of 9", "3 still to kill",
    ]);
    assert.equal(p.$("wait").hidden, true);
    assert.equal(p.$("empty").hidden, true);
  },

  async "what's still to kill leads, least HP left first; then each place with what was killed there"() {
    const p = await open();
    assert.deepEqual(p.names(), [
      "Still to kill 3", "Third Warden Made-up Forge, Conquest", "The Last One Made-up Forge, Conquest", "Unnamed2301234 Made-up Forge, Conquest",
      "Made-up Forge Raid Conquest, 3 still to kill", "First Warden",
      "Dungeon One Expedition, Exploration", "Gatekeeper", "Boss Two",
      "Sealed Place Sealed Dungeon", "Sealed Boss",
      "Invasion Rift Dimensional Invasion", "Rift Lord",
      "Field bosses and others", "Field Boss",
    ]);
    const at = (name) => p.said().find((r) => r.startsWith(name));
    assert.equal(at("Third Warden"), `Third Warden Made-up Forge, Conquest | 0 8 | 18% left | 8 | 8:00 | ${day(NOW - 40 * DAY)} |  | Today`);
    assert.equal(at("Unnamed").split(" | ")[2], "HP not read");
    assert.equal(at("First Warden"), `First Warden | 9 3 | 4:11 | 12 | 12:00 | ${day(NOW - 40 * DAY)} | ${day(NOW - 30 * DAY)} | Today`);
    // A place says what all its tries come to, those at the bosses over it too.
    assert.equal(at("Made-up Forge"), "Made-up Forge Raid Conquest, 3 still to kill | 9 15 |  | 24 | 24:00 |  |  | Today");
    assert.equal(at("Gatekeeper").split(" | ").at(-1), "Yesterday");
    assert.equal(at("Boss Two").split(" | ")[2], "1:02:05");
    assert.equal(at("Boss Two").split(" | ").at(-1), day(NOW - 9 * DAY));
    assert.equal(at("Sealed Boss").split(" | ").at(-1), new Date(NOW - 400 * DAY).toLocaleDateString([], { month: "short", year: "numeric" }));
  },

  async "a place where nothing's killed yet says what its tries come to as well"() {
    const cave = (...b) => place("Made-up Cave", "Sanctuary", "Conquest", b);
    const p = await open({ you: "Player-A", characters: [who("Player-A", [cave(boss("Third Warden", 0, 8), boss("The Last One", 0, 3)), DUNGEON()])] });
    assert.equal(p.said().find((r) => r.startsWith("Made-up Cave")), "Made-up Cave Raid Conquest, 2 still to kill | 0 11 |  | 11 | 11:00 |  |  | Today");
    assert.deepEqual(p.names(), ["Still to kill 2", "Third Warden Made-up Cave, Conquest", "The Last One Made-up Cave, Conquest", "Made-up Cave Raid Conquest, 2 still to kill", "Dungeon One Expedition, Exploration", "Gatekeeper", "Boss Two"]);
    // With one boss alone, its row says the same: no second one.
    const one = await open({ you: "Player-A", characters: [who("Player-A", [cave(boss("Third Warden", 0, 8))])] });
    assert.deepEqual(one.names(), ["Still to kill 1", "Third Warden Made-up Cave, Conquest"]);
  },

  async "a date is as short as its column in any language, and one way down it"() {
    const last = async (language) => { const p = await open(LIST(), { language }); const at = (name) => p.rows().find((r) => r.textContent.startsWith(name)); return [at("Sealed Boss").children.at(-1).textContent, at("Boss Two").children.at(-1).textContent, at("Sealed Boss").children.at(-1).title.split(",")[0]]; };
    assert.deepEqual(await last("en-US"), ["Nov 2025", "Dec 20", "Nov 24"]);
    // (Those with longer words: in figures, and the title has the words.)
    assert.deepEqual((await last("ru-RU")).slice(0, 2), ["11.2025", "20 \u0434\u0435\u043a."]);
    assert.match((await last("ru-RU"))[2], /^24 \u043d\u043e\u044f\u0431/);
    // (Vietnamese has no short way of its own for a month and its year.)
    assert.deepEqual((await last("vi")).slice(0, 2), ["11/2025", "20 thg 12"]);
    for (const l of ["pt-BR", "fr", "hu", "cs", "lv", "fi"]) for (const said of (await last(l)).slice(0, 2)) assert.ok(said.length <= 10, `${l}: ${said}`);
  },

  async "a fastest kill has its star, a best wipe the HP that was left as a bar; both sides of every try"() {
    const p = await open();
    const row = (name) => p.rows().find((r) => r.textContent.startsWith(name));
    const bars = (r) => r.querySelectorAll(".gk-meter i").map((i) => [i.props["--at"], i.props["--m"]]);
    assert.deepEqual(bars(row("First Warden")), [["75", "var(--ok)"], ["25", "var(--bad)"]]);
    assert.equal(row("First Warden").querySelectorAll(".i-star").length, 1);
    assert.deepEqual(bars(row("Third Warden")), [["0", "var(--ok)"], ["100", "var(--bad)"], ["18.3", "var(--bad)"]]);
    assert.equal(row("Third Warden").querySelectorAll(".i-star").length, 0);
    assert.equal(row("Gatekeeper").querySelectorAll(".gk-bad").length, 0, "no wipes: nought isn't red");
  },

  async "what a row has no column for is in its titles"() {
    const p = await open();
    const titles = (name) => p.rows().find((r) => r.textContent.startsWith(name)).all().map((n) => n.title).filter(Boolean).join("\n");
    assert.ok(titles("First Warden").includes(`First Warden. First try: ${day(NOW - 40 * DAY)}, ${hour(NOW)}. Last: Today, ${hour(NOW)}. First kill: ${day(NOW - 30 * DAY)}, ${hour(NOW)}. 12:00 in its fights`), titles("First Warden"));
    assert.ok(titles("First Warden").includes("9 kills and 3 wipes: 75% of tries were kills"));
    assert.ok(titles("First Warden").includes(`Your fastest kill. First kill: ${day(NOW - 30 * DAY)}, ${hour(NOW)}`));
    assert.ok(titles("Third Warden").includes("Your best wipe: the boss got down to 18.3% ("));
    assert.ok(titles("Third Warden").includes("Made-up Forge, Raid, Conquest"));
    assert.ok(titles("Unnamed").includes("Unnamed, number 2301234. First try"));
    assert.ok(titles("Made-up Forge").includes("3 still to kill: The Last One, Third Warden, Mob 2301234"));
  },

  async "a tab a character, you picked first; the one that wasn't known has its own"() {
    const p = await open();
    assert.deepEqual(p.tabs().map((b) => [b.textContent, b.getAttribute("aria-selected")]), [["Player-B[Siel]", "false"], ["Player-A", "true"], ["Unknown", "false"]]);
    assert.match(p.tabs()[1].title, /^Player-A: 46 tries, playing now$/);
    assert.match(p.tabs()[2].title, /^1 try, from fights before the meter knew your character$/);
    p.tabs()[2].click();
    assert.deepEqual([p.text("whose"), p.text("tries"), p.text("clear-word"), p.text("left")], ["Tries, character unknown", "1", "Forget these tries", "all you've tried"]);
    assert.equal(p.$("down").title, "Of the bosses with a try here: the game has more");
    // Read again, it stays with who was picked.
    await p.poll();
    assert.equal(p.text("whose"), "Tries, character unknown");
    // Alone, a known one has no tab, and one that isn't known does.
    assert.equal((await open({ you: "Player-A", characters: [who("Player-A", [SEALED()])] })).$("characters").hidden, true);
    assert.equal((await open({ you: null, characters: [who("", [SEALED()])] })).$("characters").hidden, false);
    // You with no tries yet: who has the most.
    assert.equal((await open({ ...LIST(), you: "Player-C" })).text("whose"), "Tries by Player-B[Siel]");
  },

  async "who was picked by hand is there again when the page is made anew, for as long as they're there"() {
    const session = {};
    let p = await open(LIST(), { session });
    assert.deepEqual(session, {}, "you, by itself, isn't picked");
    p.tabs()[2].click();
    assert.deepEqual(session, { "attempts-character": "" });
    p = await open(LIST(), { session });
    assert.equal(p.text("whose"), "Tries, character unknown");
    // Someone who isn't there any more is let be: you.
    assert.equal((await open(LIST(), { session: { "attempts-character": "Player-Z" } })).text("whose"), "Tries by Player-A");
    // Forgotten, they aren't picked any more.
    p.$("clear").click();
    p.$("clear-yes").click();
    await flush();
    assert.deepEqual(session, {});
  },

  async "past five characters they're a list to open"() {
    const p = await open({ you: "Player-3", characters: [1, 2, 3, 4, 5, 6].map((n) => who(`Player-${n}`, n === 5 ? [FORGE()] : [SEALED()])) });
    assert.equal(p.$("characters").hidden, true);
    const list = p.$("character-list");
    assert.equal(list.hidden, false);
    assert.deepEqual(list.children.map((o) => o.textContent), ["Player-1", "Player-2", "Player-3, playing now", "Player-4", "Player-5", "Player-6"]);
    assert.equal(list.value, "Player-3");
    const first = list.children[0];
    list.value = "Player-5";
    list.fire("change");
    assert.equal(p.text("whose"), "Tries by Player-5");
    // (Not made anew as it's read again: it may be open.)
    p.list.characters[0].attempts += 1;
    await p.poll();
    assert.ok(list.children[0] === first);
    assert.equal((await open()).$("character-list").hidden, true);
  },

  async "each kind shows its places, and is remembered"() {
    const p = await open();
    const places = () => p.rows().filter((r) => r.className.includes("gk-over")).map((r) => r.querySelector(".who").textContent);
    const want = { raids: ["Made-up Forge"], dungeons: ["Dungeon One"], sealed: ["Sealed Place"], other: ["Invasion Rift", "Field bosses and others"], all: ["Made-up Forge", "Dungeon One", "Sealed Place", "Invasion Rift", "Field bosses and others"] };
    for (const [k, names] of Object.entries(want)) {
      p.kind(k);
      assert.deepEqual(places(), names, k);
      assert.equal(p.stored["attempts-kind"], k);
      assert.deepEqual(p.$("kinds").children.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.kind), [k]);
    }
    p.kind("raids");
    assert.equal(p.text("count"), `of 46, last ${hour(NOW)}`);
    assert.equal((await open(LIST(), { stored: { "attempts-kind": "sealed" } })).text("tries"), "1");
    // (Something else kept there: all of it.)
    assert.equal((await open(LIST(), { stored: { "attempts-kind": "nothing" } })).text("tries"), "46");
  },

  async "nothing to show says so, with a way out where there is one"() {
    const none = await open({ you: "Player-A", characters: [] });
    assert.equal(none.$("empty").hidden, false);
    assert.match(none.text("empty"), /^No boss kills or wipes yet/);
    assert.deepEqual([none.$("totals").hidden, none.$("list").hidden, none.$("foot").hidden, none.$("clear").hidden], [true, true, true, true]);
    const p = await open({ you: "Player-A", characters: [who("Player-A", [DUNGEON()])] });
    for (const [k, title] of [["raids", "No raid tries yet"], ["sealed", "No sealed dungeon or stronghold tries yet"], ["other", "No field boss tries yet"]]) {
      p.kind(k);
      assert.equal(p.$("empty").querySelector("b").textContent, title);
      assert.equal(p.$("list").hidden, true);
      assert.equal(p.$("totals").hidden, true);
    }
    p.$("empty").querySelector("button").focus();
    p.$("empty").querySelector("button").click();
    assert.equal(p.doc.activeElement.dataset.kind, "all", "the button's gone, and the keys go to what it picked");
    assert.equal(p.text("tries"), "18");
    assert.equal(p.$("empty").hidden, true);
    const other = await open({ you: "Player-A", characters: [who("Player-A", [FORGE()])] });
    other.kind("dungeons");
    assert.match(other.text("empty"), /^No dungeon boss tries yet/);
    // One with no places at all.
    const bare = await open({ you: "Player-A", characters: [{ name: "Player-A", attempts: 1, kills: 1, wipes: 0, places: [] }] });
    assert.match(bare.text("empty"), /^No boss kills or wipes yet/);
    assert.equal(bare.$("clear").hidden, false);
  },

  async "it can't be read: it says so till it can, and leaves what was read before"() {
    const p = await open(LIST());
    p.fail = true;
    await p.poll();
    assert.equal(p.text("tries"), "46");
    assert.equal(p.$("empty").hidden, true);
    // From the start.
    const q = await open(new Proxy({}, { ownKeys() { throw "couldn't read it"; } }));
    assert.match(q.text("empty"), /^Your tries can't be read/);
    assert.equal(q.$("wait").hidden, true);
    q.list = LIST();
    await q.poll();
    assert.equal(q.$("empty").hidden, true);
    assert.equal(q.text("tries"), "46");
  },

  async "with many still to kill, the nearest few and a button for the rest"() {
    const p = await open({ you: "Player-A", characters: [who("Player-A", [place("Dungeon Two", "Expedition", null, [boss("Killed One", 1, 0), ...Array.from({ length: 14 }, (_, i) => boss(`Boss ${i}`, 0, 1, { best_wipe: (14 - i) / 20 }))])])] });
    const left = () => p.$("list").querySelectorAll(".at-left").map((r) => r.querySelector(".who").textContent);
    assert.deepEqual(left(), [13, 12, 11, 10, 9, 8, 7, 6].map((n) => `Boss ${n}`));
    const more = () => p.$("list").querySelector(".at-more button");
    assert.equal(more().textContent, "Show 6 more");
    more().focus();
    more().click();
    assert.equal(left().length, 14);
    assert.ok(p.doc.activeElement === more());
    more().click();
    assert.equal(left().length, 8);
    assert.equal((await open()).$("list").querySelector(".at-more"), null);
  },

  async "its two halves are of one length, about, and in one order"() {
    const p = await open();
    const halves = p.$("list").children.filter((n) => n.className === "at-half");
    assert.match(p.$("list").className, /\btwo\b/);
    assert.deepEqual(halves.map((h) => h.children.length), [6, 9]);
    assert.equal(p.$("list").querySelectorAll(".gk-rhead").length, 2);
    const one = await open({ you: "Player-A", characters: [who("Player-A", [SEALED()])] });
    assert.doesNotMatch(one.$("list").className, /\btwo\b/);
    assert.equal(one.$("list").querySelectorAll(".gk-rhead").length, 1);
    // Five rows are too few to part, seven aren't.
    const few = (...more) => open({ you: "Player-A", characters: [who("Player-A", [DUNGEON(), SEALED(), ...more])] });
    assert.doesNotMatch((await few()).$("list").className, /\btwo\b/);
    assert.match((await few(FIELD())).$("list").className, /\btwo\b/);
  },

  async "forgetting is asked about first: whose, how many; and it's theirs that go"() {
    const p = await open();
    const sent = () => p.calls.filter(([c]) => c === "clear_attempts");
    assert.equal(p.text("clear-word"), "Forget tries by Player-A");
    p.kind("raids");
    p.$("clear").focus();
    p.$("clear").click();
    assert.equal(p.text("clear-what"), "Forget all 46 tries by Player-A, in every place? This can't be undone.");
    assert.deepEqual([p.$("clear").hidden, p.$("hint").hidden, p.$("clear-ask").hidden], [true, true, false]);
    // As History asks: a line of its own in the foot's place, marked as bad, its buttons at its end.
    assert.equal(p.$("foot").hidden, true);
    assert.ok(p.$("clear-ask").classList.contains("gk-said") && p.$("clear-ask").classList.contains("bad"));
    assert.ok(p.$("clear-what").parentElement.classList.contains("gk-state") && p.$("clear-no").parentElement.classList.contains("end"));
    await p.poll();
    assert.deepEqual([p.$("foot").hidden, p.$("clear-ask").hidden], [true, false], "and read again meanwhile it still asks");
    assert.equal(p.doc.activeElement.id, "clear-no");
    p.$("clear-no").click();
    assert.deepEqual([p.$("clear").hidden, p.$("hint").hidden, p.$("clear-ask").hidden, p.$("foot").hidden], [false, false, true, false]);
    assert.equal(p.doc.activeElement.id, "clear");
    p.$("clear").click();
    p.later();
    assert.equal(p.$("clear-ask").hidden, true, "it stops asking by itself");
    p.$("clear").click();
    p.tabs()[0].click();
    assert.equal(p.$("clear-ask").hidden, true, "and with another character picked");
    assert.deepEqual(sent(), []);
    p.tabs()[1].click();
    p.kind("all");
    p.$("clear").click();
    // Gone meanwhile from what's read again: another is shown, and isn't who it asked about.
    p.list.characters = p.list.characters.filter((c) => c.name !== "Player-A");
    await p.poll();
    p.$("clear-yes").click();
    await flush();
    assert.deepEqual(sent(), [["clear_attempts", { character: "Player-A" }]]);
    p.tabs().at(-1).click();
    p.$("clear").click();
    p.$("clear-yes").click();
    await flush();
    assert.deepEqual(sent().at(-1), ["clear_attempts", { character: "" }]);
    assert.equal(p.text("whose"), "Tries by Player-B[Siel]");
  },

  async "drawn again only for something new, and not under a press"() {
    const p = await open();
    const first = p.rows()[1];
    await p.poll();
    assert.ok(p.rows()[1] === first);
    for (const fn of p.doc.on.pointerdown) fn({ target: p.tabs()[0] });
    p.list.characters[1].places[0].bosses[2].wipes = 9;
    await p.poll();
    assert.ok(p.rows()[1] === first);
    for (const fn of p.doc.on.pointerup) fn({ target: p.tabs()[0] });
    await flush();
    assert.ok(p.rows()[1] !== first);
  },

  async "no bracket round a word, no letter for a sign"() {
    const p = await open();
    const look = (where) => { for (const w of words(p)) assert.ok(!/\[[^\]]*\]/.test(w.replace("[Siel]", "")) && !/[✓✗★·×]/.test(w), `${where}: ${w}`); };
    look("all");
    for (const k of ["raids", "dungeons", "sealed", "other"]) { p.kind(k); look(k); }
    p.$("clear").click();
    look("asked");
    p.tabs()[0].click();
    look("another");
    p.tabs()[2].click();
    p.kind("raids");
    look("empty");
  },
});
