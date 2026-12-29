// The inspect page and the checklist run whole, as the page has them (their elements, and
// every script of theirs in its order, panel.js too), around a stand-in for the app: how
// their parts are joined, where characterpages.test.mjs has the parts by themselves.
// node crates/glass-cannon/ui-tests/wholepages.test.mjs (exits non-zero on a failure).
// Made-up characters only.
//
// What it holds them to: a link shows who it's to, with what the list knew of them, before the
// index has answered; a look, a comparison, the boards or a new way of grading that comes to an
// end after the page was left waits for it to be shown; Esc takes back what's open or typed and
// only then leaves; and a ticket's name is typed in its row, whatever comes in meanwhile.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
  get parentNode() { return this.parentElement; }
  get nodeType() { return 1; }
  hasAttribute(k) { return k in this.attrs; }
  append(...kids) {
    // (Moved, it leaves where it was.)
    for (const k of kids) if (typeof k !== "string" && k.parentElement) k.parentElement.kids = k.parentElement.kids.filter((x) => x !== k);
    super.append(...kids);
  }
  prepend(...kids) {
    const old = this.kids;
    this.kids = [];
    this.append(...kids);
    this.kids.push(...old);
  }
  replaceWith(n) {
    const { kids } = this.parentElement;
    n.parentElement = this.parentElement;
    kids[kids.indexOf(this)] = n;
    this.parentElement = null;
  }
  cloneNode() {
    const n = new PageNode(this.tag, this.doc);
    Object.assign(n.attrs, this.attrs);
    n.value = this.value;
    return n;
  }
  select() {}
}

// `answers` are the app's, by command.
async function open(page, answers) {
  const doc = { on: {}, hidden: false, activeElement: null, capturing: [] };
  const root = parse(read(`${page}.html`), doc, PageNode);
  const byId = (id) => root.all().find((n) => n.id === id) || null;
  const body = new PageNode("body", doc);
  body.dataset.panel = page;
  Object.assign(doc, {
    documentElement: root, body,
    getElementById: byId,
    createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn, capture) => (type === "keydown" && capture ? doc.capturing : (doc.on[type] ||= [])).push(fn),
    removeEventListener: (type, fn) => (doc.on[type] = (doc.on[type] || []).filter((f) => f !== fn)),
  });
  const p = { doc, $: byId, calls: [], away: 0, polls: [] };
  const heard = {};
  const store = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  };
  const context = {
    console, document: doc, localStorage: store(), sessionStorage: store(), queueMicrotask,
    Option: function (text, value) { const n = new PageNode("option", doc); n.append(text); n.value = value; return n; },
    setInterval: (fn) => p.polls.push(fn),
    setTimeout: (fn, ms = 0) => (ms ? 0 : setImmediate(fn)),
    clearTimeout() {}, clearInterval() {},
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    applyAppearance() {},
    addEventListener() {},
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          p.calls.push(args === undefined ? [cmd] : [cmd, JSON.parse(JSON.stringify(args))]);
          const a = answers[cmd];
          const got = typeof a === "function" ? await a(args) : a;
          return got === undefined ? null : structuredClone(got);
        },
      },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({ hide: async () => (p.away += 1), setAlwaysOnTop: async () => {} }) },
    },
  };
  context.window = context;
  context.parent = context;
  vm.createContext(context);
  for (const [, f] of read(`${page}.html`).matchAll(/<script src="([^"]+)"/g)) {
    if (!["inshell.js", "theme.js", "eager.js"].includes(f)) vm.runInContext(read(f), context, { filename: f });
  }
  await flush();
  return Object.assign(p, {
    has: (code) => vm.runInContext(code, context),
    asked: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
    async tell(event, payload) {
      for (const fn of heard[event] || []) fn({ payload });
      await flush();
    },
    async turn(shown) {
      doc.hidden = !shown;
      for (const fn of [...(doc.on.visibilitychange || [])]) fn({});
      await flush();
    },
    async poll() {
      p.polls.forEach((fn) => fn());
      await flush();
    },
    async click(n) {
      n.fire("click", { stopPropagation() {} });
      await flush();
    },
    // A key where it's pressed: the document first, then from there out to it again. (Esc in
    // a search box empties it, by the browser.)
    async press(n, key) {
      let stopped = false;
      const e = { key, target: n, preventDefault() {}, stopPropagation: () => (stopped = true) };
      const path = [doc.capturing];
      for (let at = n; at; at = at.parentElement) path.push(at.on.keydown || []);
      for (const fns of [...path, doc.on.keydown || []]) if (!stopped) for (const fn of fns) fn(e);
      if (key === "Escape" && n.type === "search") n.value = "";
      await flush();
    },
  });
}
// (Node keeps an input's type with its attributes; as the browser, it's read off it too.)
Object.defineProperty(PageNode.prototype, "type", { get() { return this.attrs.type || ""; }, set(v) { this.attrs.type = String(v); } });

// An answer let go when told.
function held(answer) {
  const waiting = [];
  return { ask: (args) => new Promise((ok) => waiting.push(() => ok(answer(args)))), go: async () => (waiting.splice(0).forEach((f) => f()), await flush()), waiting: () => waiting.length };
}

// ---------------------------------------------------------------- inspect

const WHO = (name, more) => ({
  key: `key-${name}`, name, server: 2503, server_name: "Testholm", region: "Test", class: "Chanter", level: 45, race: "Asmodian", fetched_ms: 1_796_900_400_000,
  combat_power: 9000, gear_score: 3000, stats: [], titles: { owned: 0, total: 0, worn: [] }, pet: null, wings: null, skills: [],
  boards: [81, 82, 83].map((id) => ({ id, name: `Board ${id}`, open: 1, total: 5 })),
  gear: [1, 2, 3, 4, 5].map((slot) => ({ slot, id: slot, group: "weapons", label: "blade", name: `Test Blade ${slot}`, grade: "Unique", enchant: 0, exceed: 0, icon: "" })),
  ...more,
});
const SETUP = {
  enabled: true, search: true, party: [], favourites: [], target: null, your_server: 2503, classes: ["Chanter"],
  servers: [{ id: 2503, name: "Testholm", region: "Test", side: "Asmodian" }],
  grades: { available: true, mode: "pve", modes: ["pve", "pvp"], system: "kisk", systems: ["kisk"], letters: [[0, "F"]], taken: "a made-up day" },
};
const inspect = (more) => open("inspect", {
  inspect_setup: SETUP,
  inspect_lookup: ({ name }) => WHO(name),
  inspect_piece: () => ({ lines: [], error: "made up" }),
  inspect_board: ({ board }) => ({ id: board, nodes: [], stats: [], skills: [] }),
  inspect_against: { mode: "pve", players: 100 },
  ...more,
});
const link = (name, hint = null) => ({ name, server: 2503, hint });

await run({
  async "inspect: a link shows who it's to at once, with what the list knew of them, and then them"() {
    const late = held(({ name }) => WHO(name, { title: "Made Up" }));
    const p = await inspect({ inspect_lookup: late.ask });
    assert.deepEqual(p.asked("inspect_lookup"), [], "nobody by itself");
    await p.tell("inspect-select", link("Testchanter", { class: "Chanter", combat_power: 1234 }));
    assert.equal(p.asked("inspect_lookup")[0].name, "Testchanter");
    assert.match(p.$("who").textContent, /Testchanter.*Chanter.*1,234/);
    await late.go();
    assert.match(p.$("who").textContent, /Made Up.*Testchanter.*9,000/);
    assert.equal(p.asked("inspect_piece").length, 5);
  },

  async "inspect: a look that ends after the page was left is drawn when it's shown, and its pieces asked for then"() {
    const late = held(({ name }) => WHO(name, { title: "Made Up" }));
    const p = await inspect({ inspect_lookup: late.ask });
    await p.tell("inspect-select", link("Testchanter"));
    await p.turn(false);
    await late.go();
    assert.ok(!p.$("who").textContent.includes("Made Up"), "its pictures are the index's too");
    assert.equal(p.asked("inspect_piece").length, 0);
    await p.turn(true);
    assert.ok(p.$("who").textContent.includes("Made Up"));
    assert.equal(p.asked("inspect_piece").length, 5);
  },

  async "inspect: so is a comparison, and the boards go on where they were"() {
    let late = null;
    const boards = held(({ board }) => ({ id: board, nodes: [], stats: [], skills: [] }));
    const p = await inspect({ inspect_lookup: (a) => (late ? late.ask(a) : WHO(a.name)), inspect_board: boards.ask });
    await p.tell("inspect-select", link("Testchanter"));
    late = held(({ name }) => WHO(name));
    p.has('compareWith("Testcleric", 2503)');
    await flush();
    await p.turn(false);
    await late.go();
    assert.equal(p.has("other"), null);
    await p.turn(true);
    assert.equal(p.has("other && other.name"), "Testcleric");
    // A board at a time.
    await p.click(p.doc.querySelector('[data-tab="daevanion"]'));
    assert.equal(p.asked("inspect_board").length, 1);
    await p.turn(false);
    await boards.go();
    assert.equal(p.asked("inspect_board").length, 1, "not the next while it's left");
    await p.turn(true);
    assert.equal(p.asked("inspect_board").length, 2);
  },

  async "inspect: another way of grading, chosen in the settings while it's left, is read once it's shown"() {
    let mode = "pve";
    const p = await inspect({ inspect_setup: () => ({ ...SETUP, grades: { ...SETUP.grades, mode } }) });
    await p.tell("inspect-select", link("Testchanter"));
    await p.turn(false);
    p.calls.length = 0;
    mode = "pvp";
    await p.tell("inspect-grades", mode);
    assert.deepEqual(p.calls, []);
    await p.turn(true);
    assert.equal(p.has("setup.grades.mode"), "pvp");
    assert.equal(p.asked("inspect_piece").length, 5);
  },

  async "inspect: Esc empties a search, closes the list, and only then leaves the page"() {
    const p = await inspect();
    await p.tell("inspect-select", link("Testchanter"));
    await p.click(p.doc.querySelector('[data-tab="compare"]'));
    const box = p.$("compare").querySelector("input");
    box.value = "Testcle";
    await p.press(box, "Escape");
    assert.deepEqual([box.value, p.away], ["", 0], "the name to compare with");
    await p.press(box, "Escape");
    assert.equal(p.away, 1);
    await p.click(p.$("find"));
    assert.equal(p.$("finder").hidden, false);
    await p.press(p.$("find"), "Escape");
    assert.deepEqual([p.$("finder").hidden, p.away], [true, 1]);
    // The name of who's shown isn't one being typed.
    assert.equal(p.$("name").value, "Testchanter");
    await p.press(p.$("name"), "Escape");
    assert.equal(p.away, 2);
  },

  // ---------------------------------------------------------------- the checklist

  async "checklist: a double click on a ticket types its name in its row, whatever comes in meanwhile"() {
    let left = 3;
    const ticket = () => ({ id: 7, name: "Test Ticket", known: "yours", timed: false, left, charged: 0, max_seen: 5, per_server: false });
    const p = await open("checklist", {
      checklist: { you: "Player-A", daily: false, day_ms: 0, next_reset_ms: Date.now() + 1e8, next_daily_reset_ms: Date.now() + 1e7, characters: [{ name: "Player-A", energy: [100, 5], sources: [] }] },
      tickets_view: () => ({ character: "Player-A", tickets: [ticket()] }),
    });
    const name = () => p.$("tickets").querySelector(".ck-label");
    const box = () => p.$("tickets").querySelector("input");
    assert.equal(name().textContent, "Test Ticket");
    assert.match(p.$("tickets").textContent, /3/);
    name().fire("dblclick");
    await flush();
    assert.equal(box().value, "Test Ticket");
    assert.equal(name(), null, "in its place");
    const typing = box();
    typing.value = "Half a na";
    left = 2;
    await p.poll();
    assert.equal(box(), typing);
    assert.equal(typing.value, "Half a na");
    await p.press(typing, "Escape");
    assert.deepEqual([box(), p.away], [null, 0]);
    assert.match(p.$("tickets").textContent, /Test Ticket.*2/, "and what came in shows");
    assert.equal(p.asked("rename_ticket").length, 0);
  },
});
