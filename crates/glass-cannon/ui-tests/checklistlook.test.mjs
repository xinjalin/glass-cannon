// What the checklist page draws (ui/checklist.html, .js), run whole around a stand-in for the
// app: every state it has, in its own words, and that a reading leaves alone what didn't
// change: node checklistlook.test.mjs. Made-up characters and tickets only.
import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
  get nodeType() { return 1; }
  replaceWith(n) {
    const { kids } = this.parentElement;
    n.parentElement = this.parentElement;
    kids[kids.indexOf(this)] = n;
    this.parentElement = null;
  }
  select() {}
}

const H = 3_600_000;
// (A little over the hours, so that the minutes are the same however long this takes.)
const NOW = Date.now() + 20_000;
const source = (key, label, done, max, more) => ({ key, label, done, max, auto: false, seen_ms: null, own: null, ...more });
const person = (name, more) => ({
  name, energy: [812, 1200], energy_ms: NOW - H, server: 1,
  sources: [
    source("buy", "Kina buy at the trade guild", 4, 7, { auto: true, seen_ms: NOW - 2 * H }),
    source("convert16", "weekly conversion (16 a week)", 9, 16),
    source("convert4", "weekly conversion (4 a week)", 4, 4),
  ],
  today: [source("duty", "Duty Missions", 3, 5, { own: 2 })],
  duty_refreshed_ms: NOW - 40 * H, duty_seen_ms: NOW - H,
  ...more,
});
const view = (characters, more) => ({ you: "Player-A", characters, week_ms: 0, next_reset_ms: NOW + 60 * H, day_ms: NOW - 9 * H, next_daily_reset_ms: NOW + 15 * H, daily: true, ...more });
const ticket = (id, name, more) => ({ id, name, known: name ? "confirmed" : null, evidence: null, per_server: false, left: 3, charged: 0, max_seen: 14, timed: false, time_ms: null, charged_time_ms: null, seen_ms: NOW - H, last_spent_ms: null, spent_in: null, spent_in_game: null, ...more });
const TICKETS = [
  ticket(1, "Test Expedition", { known: "likely", evidence: "a made-up reason", charged: 7 }),
  ticket(2, "Test Hours", { timed: true, time_ms: 392 * 60_000, charged_time_ms: H, per_server: true }),
  ticket(3, "Test Spent", { left: 0, last_spent_ms: NOW - 26 * H, spent_in: "Made-up Rift", spent_in_game: "MadeUp_01" }),
  ticket(4, null, { left: 5, last_spent_ms: NOW - 26 * H, spent_in: "Made-up Rift" }),
  ticket(5, null),
];

async function open(checklist, tickets = ({ character }) => ({ character, list_ms: NOW - H, tickets: TICKETS, odyle_next_ms: NOW + 2 * H, odyle_refill: 15 }), session = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read("checklist.html"), doc, PageNode);
  const byId = (id) => root.all().find((n) => n.id === id) || null;
  Object.assign(doc, {
    documentElement: root, body: new PageNode("body", doc), getElementById: byId,
    createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
  });
  doc.activeElement = doc.body;
  const p = { doc, root, $: byId, calls: [], polls: [], checklist, tickets };
  const context = {
    console, document: doc, queueMicrotask,
    sessionStorage: { getItem: (k) => session[k] ?? null, setItem: (k, v) => (session[k] = String(v)) },
    setInterval: (fn) => p.polls.push(fn), setTimeout: (fn) => setImmediate(fn), clearTimeout() {},
    requestAnimationFrame: (fn) => setImmediate(fn),
    applyAppearance() {},
    __TAURI__: {
      core: {
        async invoke(cmd, args) {
          p.calls.push([cmd, args]);
          const a = { checklist: p.checklist, tickets_view: p.tickets }[cmd];
          const got = typeof a === "function" ? await a(args) : a;
          return got === undefined ? null : structuredClone(got);
        },
      },
      event: { listen: async () => () => {} },
      window: { getCurrentWindow: () => ({ hide: async () => {}, setAlwaysOnTop: async () => {} }) },
    },
  };
  context.window = context;
  vm.createContext(context);
  // (Its clock, which a test may move on.)
  p.later = (ms) => vm.runInContext(`{ const now = Date.now; Date.now = () => now() + ${ms}; }`, context);
  for (const [, f] of read("checklist.html").matchAll(/<script src="([^"]+)"/g)) {
    if (!["inshell.js", "theme.js"].includes(f)) vm.runInContext(read(f), context, { filename: f });
  }
  await flush();
  const shows = (n) => { for (let at = n; at; at = at.parentElement) if (at.hidden) return false; return true; };
  return Object.assign(p, {
    has: (code) => vm.runInContext(code, context),
    text: (id) => byId(id).textContent,
    shows: (id) => shows(byId(id)),
    async poll() { for (const fn of p.polls) fn(); await flush(); },
    async click(n) { n.focus(); n.click(); await flush(); },
    // Nothing on show, in a word, a title or a name for readers, has brackets round it.
    unbracketed() {
      for (const n of root.all().filter(shows)) for (const w of [...n.kids.filter((k) => typeof k === "string"), n.title, n.getAttribute("aria-label") || "", n.getAttribute("placeholder") || ""]) assert.ok(!/\[[^\]]*\]/.test(w), w);
    },
  });
}
const row = (p, list, key) => p.$(list).querySelector(`[data-key="${key}"]`);
// (Not assert.equal: it would write out the whole page, of two elements that differ.)
const same = (a, b, what) => assert.ok(a === b, what);
const presses = (li) => li.querySelectorAll(".gk-stepper button");

await run({
  async "how long there is, and every character with where they stand"() {
    const p = await open(view([person("Player-A"), person("Player-B", { energy: null, energy_ms: null, today: [source("duty", "Duty Missions", 5, 5, { own: 5 })] })]));
    assert.deepEqual([p.text("day"), p.text("week")], ["15h 0m", "2d 12h"]);
    assert.equal(p.text("day-until"), `Left today, until ${p.has(`timeOfDay(${NOW + 15 * H})`)}`);
    // (Its own day by this clock, not "Wednesday" wherever you are.)
    assert.equal(p.text("week-until"), `Left this week, until ${new Date(NOW + 60 * H).toLocaleDateString([], { weekday: "long" })} ${p.has(`timeOfDay(${NOW + 60 * H})`)}`);
    const [a, b] = p.$("characters").children;
    assert.equal(a.textContent, "Player-APlaying812+ 1,200Day 3/5Week 1/3");
    assert.equal(b.textContent, "Player-BNo energy yetDay 5/5Week 1/3");
    assert.match(a.title, /playing now\. Odyle energy 812 basic and 1,200 charged, read .*\. 3 of 5 done today\. 1 of 3 weekly sources done/);
    assert.ok(b.querySelector(".cq-day").classList.contains("gk-ok") && !a.querySelector(".cq-day").classList.contains("gk-ok"));
    assert.deepEqual([a, b].map((n) => n.getAttribute("aria-selected")), ["true", "false"]);
    assert.equal(p.text("who"), "Player-A, playing now");
    // Another picked: their things, and their tickets asked for.
    p.calls.length = 0;
    await p.click(b);
    assert.deepEqual(p.calls.map(([c, a]) => [c, { ...a }]), [["tickets_view", { character: "Player-B" }]]);
    assert.equal(p.text("who"), "Player-B");
    assert.match(p.text("energy"), /^Not read yet: log in with the meter open/);
    same(p.doc.activeElement, p.$("characters").children[1], "the keys stay on them");
    p.unbracketed();
  },

  async "who was picked by hand is there again when the page is made anew, for as long as they're there"() {
    const session = {};
    const both = () => view([person("Player-A"), person("Player-B")]);
    const p = await open(both(), undefined, session);
    assert.deepEqual(session, {}, "who's playing isn't picked");
    await p.click(p.$("characters").children[1]);
    assert.deepEqual(session, { "checklist-character": "Player-B" });
    const again = await open(both(), undefined, session);
    assert.equal(again.text("who"), "Player-B");
    assert.deepEqual(again.calls.filter(([c]) => c === "tickets_view").at(-1)[1].character, "Player-B");
    assert.equal((await open(view([person("Player-A")]), undefined, session)).text("who"), "Player-A, playing now");
  },

  async "one character needs no choosing, and none says what to do"() {
    const one = await open(view([person("Player-A")]));
    assert.ok(!one.shows("characters") && one.shows("boxes") && !one.shows("empty"));
    assert.ok(!one.$("panel").classList.contains("cq-several"));
    const none = await open(view([], { you: null }));
    assert.ok(none.shows("empty") && !none.shows("boxes") && !none.shows("characters"));
    assert.match(none.text("empty"), /No character yet.*Log in with the meter open/);
    assert.equal(none.text("who"), "");
    assert.equal(none.text("week"), "2d 12h");
    assert.ok(!none.calls.some(([c]) => c === "tickets_view"));
    none.unbracketed();
  },

  async "what's to do: the energy, today and the week, each with where its count is from"() {
    const p = await open(view([person("Player-A")]));
    assert.match(p.text("energy"), /^812Basic1,200ChargedRead .* · next \+15 at .* if not full$/);
    const duty = row(p, "today", "duty");
    assert.equal(duty.textContent, "Duty MissionsOne count for the server, 2 here3 of 5");
    assert.match(duty.querySelector(".gk-note").title, /^Guides say the 5 a day .* 2 of these ticked on this character/);
    const [buy, sixteen, four] = p.$("sources").children;
    assert.match(buy.textContent, /^Kina buy at the trade guildRead from the game .*4 of 7$/);
    assert.equal(presses(buy).length, 0, "the game says it: nothing to press");
    assert.equal(sixteen.textContent, "Weekly conversion16 a week, ticked by hand9 of 16");
    assert.equal(four.textContent, "Weekly conversion4 a week, ticked by hand4 of 4");
    // The one that's done stands back with a tick, and goes no further.
    assert.ok(four.classList.contains("gk-low") && four.querySelector(".i-check") && !sixteen.querySelector(".i-check"));
    assert.deepEqual([...presses(four), ...presses(sixteen)].map((b) => b.disabled), [false, true, false, false]);
    assert.equal(sixteen.querySelector("i").props["--at"], (9 / 16) * 100);
    assert.equal(p.text("count"), "1 of 3 done");
    assert.match(p.text("duty-board"), /^Duty board last refreshed .*, read /);
    p.unbracketed();
  },

  async "what isn't known says so"() {
    const none = { energy: null, energy_ms: null, server: null, duty_refreshed_ms: null, duty_seen_ms: null, sources: [source("buy", "Kina buy at the trade guild", null, 7, { auto: true })], today: [source("duty", "Duty Missions", 0, 5, { own: 0 })] };
    const p = await open(view([person("Player-A", none)]), ({ character }) => ({ character, list_ms: null, tickets: [], odyle_next_ms: null, odyle_refill: null }));
    assert.equal(p.text("energy"), "Not read yet: log in with the meter open");
    assert.equal(row(p, "sources", "buy").textContent, "Kina buy at the trade guildNot read yet: log in, or open a shop, with the meter open? of 7");
    assert.match(row(p, "today", "duty").textContent, /Counted for this character alone0 of 5$/);
    assert.deepEqual(presses(row(p, "today", "duty")).map((b) => b.disabled), [true, false]);
    assert.equal(p.text("duty-board"), "Duty board not read yet: log in, or change zone, with the meter open");
    assert.ok(p.shows("tickets-none") && !p.shows("tickets-table") && !p.shows("tickets-foot") && !p.shows("tickets-wait"));
    assert.match(p.text("tickets-none"), /No tickets read yet.*Log in, or change zone, with the meter open/);
    p.checklist.characters[0].duty_refreshed_ms = p.checklist.characters[0].duty_seen_ms = NOW;
    await p.poll();
    assert.match(p.text("duty-board"), /^Duty board refreshed today, read /);
  },

  async "with today's part off there's nothing of today, and nobody has any"() {
    const off = person("Player-A");
    delete off.today;
    const p = await open(view([off, { ...off, name: "Player-B" }], { daily: false }));
    assert.ok(!p.shows("today-box") && !p.shows("day-left") && p.shows("week-left"));
    assert.equal(p.$("characters").children[0].textContent, "Player-APlaying812+ 1,200Week 1/3");
    assert.ok(p.$("panel").classList.contains("cq-weekly"));
  },

  async "tickets: what's left, what's extra, a guess that says so, and those without a name when asked"() {
    const p = await open(view([person("Player-A")]));
    const list = p.$("tickets");
    const cells = (key) => row(p, "tickets", key).children.map((td) => td.textContent);
    assert.equal(list.children.length, 3);
    assert.deepEqual(cells(1), ["Test ExpeditionLikely", "3", "+7", "14", "–"]);
    assert.match(row(p, "tickets", 1).querySelector(".cq-likely").title, /^Not proven: a made-up reason$/);
    assert.deepEqual(cells(2), ["Test HoursServer", "6h 32m", "+1h 0m", "–", "–"]);
    assert.deepEqual(cells(3).slice(0, 4), ["Test SpentUsed in Made-up Rift", "0", "–", "14"]);
    assert.ok(row(p, "tickets", 3).classList.contains("gk-low") && !row(p, "tickets", 1).classList.contains("gk-low"));
    assert.match(row(p, "tickets", 3).querySelector(".cq-last").title, /^Last used in Made-up Rift .*The game calls where it was used MadeUp_01$/);
    assert.match(p.text("tickets-when"), /^List of /);
    assert.equal(p.text("unnamed-tickets"), "Show 2 unnamed tickets");
    await p.click(p.$("unnamed-tickets"));
    assert.equal(list.children.length, 5);
    assert.equal(cells(4)[0], "UnnamedNumber 4, used in Made-up Rift");
    assert.equal(cells(5)[0], "UnnamedNumber 5");
    assert.equal(p.text("unnamed-tickets"), "Hide unnamed tickets");
    p.unbracketed();
  },

  async "tickets that all lack a name are said to be there"() {
    const p = await open(view([person("Player-A")]), ({ character }) => ({ character, list_ms: NOW, tickets: TICKETS.slice(3), odyle_next_ms: null, odyle_refill: null }));
    assert.match(p.text("tickets-none"), /^2 tickets, none with a name yet/);
    assert.ok(p.shows("unnamed-tickets") && !p.shows("tickets-table"));
    await p.click(p.$("unnamed-tickets"));
    assert.ok(!p.shows("tickets-none") && p.shows("tickets-table"));
  },

  async "another character's tickets on their way: the old ones go"() {
    let come;
    const p = await open(view([person("Player-A"), person("Player-B")]));
    p.tickets = ({ character }) => new Promise((ok) => (come = () => ok({ character, list_ms: NOW, tickets: [ticket(9, "Test Other")], odyle_next_ms: null, odyle_refill: null })));
    await p.click(p.$("characters").children[1]);
    assert.equal(p.$("tickets").children.length, 0);
    assert.ok(p.shows("tickets-wait") && !p.shows("tickets-none") && !p.shows("tickets-foot"));
    assert.ok(!/next \+15/.test(p.text("energy")), "nor the other's refill");
    come();
    await flush();
    assert.match(p.text("tickets"), /Test Other/);
    assert.ok(!p.shows("tickets-wait"));
  },

  async "the first tickets on their way: it says so, and not with an empty table"() {
    let come;
    const p = await open(view([person("Player-A")]), ({ character }) => new Promise((ok) => (come = () => ok({ character, list_ms: NOW, tickets: [ticket(9, "Test First")], odyle_next_ms: null, odyle_refill: null }))));
    assert.ok(p.shows("tickets-wait") && !p.shows("tickets-table") && !p.shows("tickets-none"));
    come();
    await flush();
    assert.ok(!p.shows("tickets-wait") && p.shows("tickets-table"));
  },

  async "a guess for the whole server: both tags under the name, which has the line to itself"() {
    const p = await open(view([person("Player-A")]), ({ character }) => ({ character, list_ms: NOW, tickets: [ticket(1, "Test Festival keys", { known: "likely", evidence: "made up", per_server: true, last_spent_ms: NOW, spent_in: "Made-up Rift" }), ticket(2, "Test Guess", { known: "likely" })], odyle_next_ms: null, odyle_refill: null }));
    const [both, one] = [1, 2].map((id) => row(p, "tickets", id));
    assert.deepEqual(both.querySelector(".cq-words").children.map((n) => n.textContent), ["Test Festival keys", "Used in Made-up RiftLikelyServer"]);
    assert.deepEqual(both.querySelector(".cq-ticket").children.length, 2, "beside the name only the pencil");
    assert.deepEqual(one.querySelector(".cq-words").children.map((n) => n.textContent), ["Test Guess"]);
    assert.equal(one.querySelector(".cq-ticket").children[1].textContent, "Likely");
  },

  async "how old a count is, and what the game calls the place, are said where they always show"() {
    const p = await open(view([person("Player-A")]));
    const [name, left] = [row(p, "tickets", 3).querySelector(".ck-label"), row(p, "tickets", 3).children[1]];
    assert.equal(left.title, `Entries left, as of ${p.has(`dayAndTime(${NOW - H})`)}`);
    assert.match(row(p, "tickets", 2).children[1].title, /^Time left as the game last sent it, as of /);
    assert.match(name.title, /^Ticket 3\. Last used in Made-up Rift .*\. The game calls where it was used MadeUp_01\. Double-click to name it$/);
    // The same name in the game: nothing to add.
    p.tickets = ({ character }) => ({ character, list_ms: NOW, tickets: [{ ...TICKETS[2], spent_in_game: "Made-up Rift" }], odyle_next_ms: null, odyle_refill: null });
    await p.poll();
    assert.doesNotMatch(row(p, "tickets", 3).querySelector(".ck-label").title, /The game calls/);
  },

  async "one without a name says what it is while it's being named"() {
    const p = await open(view([person("Player-A")]));
    await p.click(p.$("unnamed-tickets"));
    await p.click(row(p, "tickets", 4).querySelector(".cq-pencil"));
    assert.ok(row(p, "tickets", 4).querySelector("input"));
    assert.equal(row(p, "tickets", 4).children[0].textContent, "Number 4, used in Made-up Rift");
    assert.match(row(p, "tickets", 4).querySelector(".gk-note").title, /^Last used in Made-up Rift /);
    p.unbracketed();
  },

  async "a name of yours is taken off by an empty box"() {
    const p = await open(view([person("Player-A")]), ({ character }) => ({ character, list_ms: NOW, tickets: [ticket(1, "Test Mine", { known: "yours" })], odyle_next_ms: null, odyle_refill: null }));
    await p.click(row(p, "tickets", 1).querySelector(".cq-pencil"));
    const box = p.$("tickets").querySelector("input");
    assert.equal(box.value, "Test Mine");
    box.value = "";
    box.fire("keydown", { key: "Enter" });
    await flush();
    assert.deepEqual(p.calls.filter(([c]) => c === "rename_ticket").map(([, a]) => ({ ...a })), [{ id: 1, name: "" }]);
  },

  async "a ticket read again under a held press waits for it to be let go"() {
    const p = await open(view([person("Player-A")]));
    const pencil = row(p, "tickets", 1).querySelector(".cq-pencil");
    for (const fn of p.doc.on.pointerdown) fn({ target: pencil });
    p.tickets = ({ character }) => ({ character, list_ms: NOW, tickets: TICKETS.map((t) => (t.id === 1 ? { ...t, left: 2 } : t)), odyle_next_ms: null, odyle_refill: null });
    await p.poll();
    assert.equal(row(p, "tickets", 1).children[1].textContent, "3");
    same(row(p, "tickets", 1).querySelector(".cq-pencil"), pencil, "what's pressed is still there");
    for (const fn of p.doc.on.pointerup) fn({ target: pencil });
    await flush();
    assert.equal(row(p, "tickets", 1).children[1].textContent, "2");
  },

  async "the time left goes on by itself, with nothing new to read"() {
    const p = await open(view([person("Player-A")]));
    assert.deepEqual([p.text("day"), p.text("week")], ["15h 0m", "2d 12h"]);
    // (Read once more first: the second reading is drawn whatever it brings.)
    await p.poll();
    p.later(61_000);
    await p.poll();
    assert.deepEqual([p.text("day"), p.text("week")], ["14h 59m", "2d 11h"]);
  },

  async "one fewer takes one off, and each button says whose it is"() {
    const p = await open(view([person("Player-A")]));
    const less = presses(row(p, "sources", "convert16"))[0];
    p.calls.length = 0;
    await p.click(less);
    assert.deepEqual({ ...p.calls[0][1] }, { character: "Player-A", key: "convert16", delta: -1 });
    const said = p.root.querySelectorAll(".gk-stepper button").map((b) => b.getAttribute("aria-label"));
    assert.deepEqual(said, [
      "Duty Missions: one fewer", "Duty Missions: one more done",
      "Weekly conversion (16 a week): one fewer", "Weekly conversion (16 a week): one more done",
      "Weekly conversion (4 a week): one fewer", "Weekly conversion (4 a week): one more done",
    ]);
  },

  async "the pencil names one as a double click does, and gives the keys back"() {
    const p = await open(view([person("Player-A")]));
    await p.click(row(p, "tickets", 1).querySelector(".cq-pencil"));
    const box = p.$("tickets").querySelector("input");
    same(p.doc.activeElement, box, "the box has the keys");
    assert.equal(box.value, "", "a guess isn't a name of yours");
    box.value = "Made up";
    box.fire("keydown", { key: "Enter" });
    await flush();
    assert.deepEqual(p.calls.filter(([c]) => c === "rename_ticket").map(([, a]) => ({ ...a })), [{ id: 1, name: "Made up" }]);
    same(p.$("tickets").querySelector("input"), null, "the box is gone");
    same(p.doc.activeElement, row(p, "tickets", 1).querySelector(".cq-pencil"), "the pencil has the keys");
  },

  async "a press is sent once and read at once, and a reading makes anew only what changed"() {
    const p = await open(view([person("Player-A"), person("Player-B")]));
    const more = presses(row(p, "sources", "convert16"))[1];
    const other = row(p, "tickets", 1);
    const theirs = p.$("characters").children[1];
    p.calls.length = 0;
    p.checklist.characters[0].sources[1].done = 10;
    await p.click(more);
    assert.deepEqual(p.calls.map(([c, a]) => [c, { ...a }]), [["step_checklist", { character: "Player-A", key: "convert16", delta: 1 }], ["checklist", {}], ["tickets_view", { character: "Player-A" }]]);
    assert.match(row(p, "sources", "convert16").textContent, /10 of 16$/);
    same(presses(row(p, "sources", "convert16"))[1], more, "the button pressed is the one there was");
    // Another of the tickets changed.
    const now = TICKETS.map((t) => (t.id === 2 ? { ...t, time_ms: H } : t));
    p.tickets = ({ character }) => ({ character, list_ms: NOW, tickets: now, odyle_next_ms: null, odyle_refill: null });
    await p.poll();
    same(row(p, "tickets", 1), other, "a ticket that didn't change");
    assert.match(row(p, "tickets", 2).textContent, /1h 0m/);
    same(p.$("characters").children[1], theirs, "a character that didn't change");
    // Something held down as it's read: drawn once it's let go.
    for (const fn of p.doc.on.pointerdown) fn({ target: more });
    p.checklist.characters[0].sources[1].done = 11;
    await p.poll();
    assert.match(row(p, "sources", "convert16").textContent, /10 of 16$/);
    for (const fn of p.doc.on.pointerup) fn({ target: more });
    await flush();
    assert.match(row(p, "sources", "convert16").textContent, /11 of 16$/);
  },

  async "the last one done gives the keys to the button that's left"() {
    const p = await open(view([person("Player-A")]));
    const [less, more] = presses(row(p, "sources", "convert16"));
    p.checklist.characters[0].sources[1].done = 16;
    await p.click(more);
    assert.ok(more.disabled && !less.disabled);
    same(p.doc.activeElement, less, "the other has the keys");
    // What others ticked today doesn't come off here.
    p.checklist.characters[0].today[0].own = 0;
    await p.poll();
    assert.deepEqual(presses(row(p, "today", "duty")).map((b) => b.disabled), [true, false]);
  },
});
