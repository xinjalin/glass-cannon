// The market window's page (ui/market.js) with A2-Tracker's prices, run as the page has it
// (market.html's elements, marketdata.js, panel.js's helpers) around a stand-in for the app:
// node crates/glass-cannon/ui-tests/marketpage.test.mjs (exits non-zero on a failure).
// Made-up worlds, items and prices only.
//
// What it holds the page to: nothing is asked of A2-Tracker when the page loads, when the
// window is shown hidden, or after it was closed (whatever is clicked or typed); only a
// player's action asks; a busy history is asked once more, once; the list shown and its
// controls stay one view; an item's ask is never another world's figure; with prices off
// the tab is the app's own item search. Favourites: a star asks nothing; [favourites] asks once,
// for them all (the page names none: the app takes them from the settings); a star taken off
// there takes its row away, asking nothing; with prices off, the app's own data, nothing asked.

import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const PRICE_COMMANDS = ["market_prices", "market_item_prices", "market_item_history"];

// ---------------------------------------------------------------- just enough of a page

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const VOID = new Set(["input", "img", "br", "meta", "link", "hr", "source"]);

class Node {
  constructor(tag, doc) {
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.attrs = {};
    this.kids = [];
    this.parentElement = null;
    this.on = {};
    this.dataset = {};
    this.style = {};
    this.scrollTop = 0;
    this.clientWidth = 320;
    this.disabled = false;
    this.onclick = null;
    this.title = "";
    this.label = "";
    this.type = "";
    this.placeholder = "";
    this._value = null;
    const self = this;
    this.classList = {
      add: (c) => self.classList.toggle(c, true),
      remove: (c) => self.classList.toggle(c, false),
      contains: (c) => self.className.split(" ").includes(c),
      toggle(c, force) {
        const has = self.className.split(" ").filter(Boolean);
        const on = force === undefined ? !has.includes(c) : !!force;
        self.className = (on ? [...new Set([...has, c])] : has.filter((x) => x !== c)).join(" ");
        return on;
      },
    };
  }
  get id() {
    return this.attrs.id || "";
  }
  get className() {
    return this.attrs.class || "";
  }
  set className(v) {
    this.attrs.class = String(v);
  }
  get hidden() {
    return "hidden" in this.attrs;
  }
  set hidden(v) {
    if (v) this.attrs.hidden = "";
    else delete this.attrs.hidden;
  }
  get options() {
    const out = [];
    const walk = (n) => {
      for (const k of n.kids) if (typeof k !== "string") k.localName === "option" ? out.push(k) : walk(k);
    };
    walk(this);
    return out;
  }
  get value() {
    if (this.localName === "option") return this._value != null ? this._value : this.textContent;
    if (this.localName === "select") return this._value != null ? this._value : this.options[0] ? this.options[0].value : "";
    return this._value != null ? this._value : "";
  }
  set value(v) {
    v = String(v);
    if (this.localName === "select" && !this.options.some((o) => o.value === v)) v = this.options[0] ? this.options[0].value : "";
    this._value = v;
  }
  get textContent() {
    return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join("");
  }
  set textContent(v) {
    this.replaceChildren(String(v));
  }
  get childNodes() {
    return this.kids;
  }
  get children() {
    return this.kids.filter((k) => typeof k !== "string");
  }
  setAttribute(k, v) {
    v = String(v);
    this.attrs[k] = v;
    if (k.startsWith("data-")) this.dataset[camel(k.slice(5))] = v;
    else if (k === "value") this._value = v;
    else if (k === "disabled") this.disabled = true;
    else if (k === "title") this.title = v;
    else if (k === "type") this.type = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  append(...kids) {
    for (const k of kids) {
      if (typeof k !== "string") {
        if (k.parentElement) k.remove();
        k.parentElement = this;
      }
      this.kids.push(typeof k === "string" ? k : k);
    }
  }
  prepend(...kids) {
    const old = this.kids;
    this.kids = [];
    this.append(...kids);
    this.kids.push(...old);
  }
  replaceChildren(...kids) {
    for (const k of this.kids) if (typeof k !== "string") k.parentElement = null;
    this.kids = [];
    this.append(...kids);
  }
  replaceWith(n) {
    const p = this.parentElement;
    if (!p) return;
    const i = p.kids.indexOf(this);
    if (n.parentElement) n.remove();
    n.parentElement = p;
    p.kids[i] = n;
    this.parentElement = null;
  }
  remove() {
    if (this.parentElement) this.parentElement.kids = this.parentElement.kids.filter((k) => k !== this);
    this.parentElement = null;
  }
  addEventListener(type, fn) {
    (this.on[type] = this.on[type] || []).push(fn);
  }
  removeEventListener() {}
  fire(type, more) {
    const e = { type, target: this, key: undefined, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; }, ...more };
    for (const fn of this.on[type] || []) fn(e);
    if (type === "click" && this.onclick) this.onclick(e);
    return e;
  }
  click() {
    assert.ok(!this.disabled, `${this.textContent}: not to be clicked, it's disabled`);
    this.fire("click");
  }
  focus() {
    this.doc.activeElement = this;
  }
  blur() {
    this.doc.activeElement = this.doc.body;
  }
  select() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: 150 };
  }
  matches(part) {
    if (part.startsWith("#")) return this.id === part.slice(1);
    const m = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(part);
    if (m) return m[1] in this.attrs || (m[1].startsWith("data-") && camel(m[1].slice(5)) in this.dataset) ? m[2] === undefined || (this.attrs[m[1]] ?? this.dataset[camel(m[1].slice(5))]) === m[2].replace(/\\(.)/g, "$1") : false;
    return this.localName === part;
  }
  all() {
    return this.children.flatMap((k) => [k, ...k.all()]);
  }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+(?![^[]*\])/);
    const last = parts.pop();
    return this.all().filter((n) => {
      if (!n.matches(last)) return false;
      let want = parts.length - 1;
      for (let a = n.parentElement; a && want >= 0; a = a.parentElement) if (a.matches(parts[want])) want--;
      return want < 0;
    });
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  closest(sel) {
    const tags = sel.split(",").map((s) => s.trim());
    for (let n = this; n; n = n.parentElement) if (tags.some((t) => n.matches(t))) return n;
    return null;
  }
}

// market.html's body as elements.
function parse(html, doc) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  const root = new Node("html", doc);
  const stack = [root];
  const re = /<(\/?)([a-zA-Z0-9]+)((?:[^>"]|"[^"]*")*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(body))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      if (m[4].trim()) top.append(m[4].replace(/\s+/g, " "));
      continue;
    }
    if (m[1]) {
      stack.pop();
      continue;
    }
    const n = new Node(m[2], doc);
    for (const a of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) n.setAttribute(a[1], a[2] === undefined ? "" : a[2].replace(/&amp;/g, "&"));
    top.append(n);
    if (!VOID.has(n.localName) && !m[3].trim().endsWith("/")) stack.push(n);
  }
  return root;
}

// ---------------------------------------------------------------- the app, made up

const NOW = Date.now();
const WORLDS = [
  { id: 1301, name: "Testworld", region: "Europe", side: "Elyos" },
  { id: 2503, name: "Otherworld", region: "Asia", side: "Asmodian" },
];
const worldOf = (id) => WORLDS.find((w) => w.id === id) || {};

function setupAnswer(o) {
  return {
    showing: o.showing,
    your_server: 1301,
    server_name: "Testworld",
    source: "a2-tracker",
    favourites: [...(o.favourites || [])],
    favourites_most: 100,
    prices: { enabled: o.prices, world: o.world ?? null, shown: o.shown === undefined ? 1301 : o.shown, worlds: WORLDS, per_page: 50, delay_s: 300, stale_after_s: 900, sorts: ["name", "price", "listings", "observed", "grade", "level", "rarity", "type"], dirs: ["asc", "desc"], priced: ["current", "all"], days: [1, 7, 30], link: "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current" },
  };
}

const meta = (world, link) => ({ world, world_name: worldOf(world).name, world_region: worldOf(world).region, world_side: worldOf(world).side, fetched_ms: NOW, cached: false, age_s: 0, now_ms: NOW, delay_s: 300, stale_after_s: 900, data_source: null, link, warning: null });

function row(item, price, more) {
  return { item, name: `Test item ${item}`, grade: "Common", grade_rank: 1, category: "Equip", sub_category: null, tier: "t1", level: 10, price, listings: price == null ? null : 3, status: price == null ? null : "current", observed_ms: price == null ? null : NOW - 60_000, stale: false, market_kind: "items", link: `https://a2-tracker.com/item/${item}`, known: false, app_name: null, app_grade: null, grade_class: "Common", ...more };
}

function listAnswer(ask, items) {
  const asked = { world: ask.world, page: ask.page || 1, sort: ask.sort || "name", dir: ask.dir || "asc", priced: ask.favourites ? "all" : ask.priced || "current", favourites: !!ask.favourites, q: ask.q || null, grade: ask.grade || null, category: ask.category || null, tier: ask.tier || null, minlevel: ask.minlevel ?? null, maxlevel: ask.maxlevel ?? null };
  const rows = items || [row(100000001, 1200), row(100000002, 800)];
  return { ...meta(ask.world, "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current"), asked, total: rows.length, page: asked.page, pages: 3, per_page: 50, items: rows, facets: { grades: ["Common", "Rare"], categories: ["Equip"], tiers: ["t1"] }, market_available: true };
}

function worldsAnswer(item, world) {
  return { ...meta(world, `https://a2-tracker.com/item/${item}`), item, primary_price: 999, rows: WORLDS.map((w) => ({ world: w.id, name: w.name, region: w.region, faction: w.side, known: true, price: w.id === world ? 999 : 500, last_price: null, listings: 2, status: "current", observed_ms: NOW - 60_000, stale: false, market_kind: "items", yours: w.id === 1301, shown: w.id === world })), known: false, app_name: null, app_grade: null };
}

function historyAnswer(item, world, days) {
  return { ...meta(world, `https://a2-tracker.com/item/${item}`), item, days, points: [], hours: [], lowest: null, highest: null, first: null, last: null, since_ms: null, until_ms: null, available: true, availability: "observed", truncated: false, market_kind: "items", known: false, app_name: null, app_grade: null };
}

const refusal = (kind, more) => ({ kind, message: kind, wait_s: null, ref: null, code: null, status: null, link: "https://a2-tracker.com/database", ...more });

// A page of its own: the window shown or not, prices on or off; `respond` answers a command
// (undefined: the made-up default). Every command the page sends is kept, in order.
async function page(o = {}) {
  const opts = { showing: true, prices: true, ...o };
  const doc = { activeElement: null, hidden: false, on: {} };
  const root = parse(read("market.html"), doc);
  doc.body = root.querySelector("body") || root;
  doc.activeElement = doc.body;
  doc.documentElement = new Node("html", doc);
  doc.getElementById = (id) => root.all().find((n) => n.id === id) || null;
  doc.querySelectorAll = (sel) => root.querySelectorAll(sel);
  doc.querySelector = (sel) => root.querySelector(sel);
  doc.createElement = (tag) => new Node(tag, doc);
  doc.createElementNS = (_, tag) => new Node(tag, doc);
  doc.addEventListener = (type, fn) => (doc.on[type] = doc.on[type] || []).push(fn);
  const win = { on: {}, addEventListener: (type, fn) => (win.on[type] = win.on[type] || []).push(fn) };

  let clock = 0;
  let nextTimer = 1;
  const timers = new Map();
  const listeners = {};
  const calls = [];
  const frames = { asked: 0 };
  const state = { setup: setupAnswer(opts) };
  const respond = (cmd, args) => {
    const mine = opts.respond ? opts.respond(cmd, args, state) : undefined;
    if (mine !== undefined) return mine;
    switch (cmd) {
      case "market_setup":
        return JSON.parse(JSON.stringify(state.setup));
      case "market_prices":
        return listAnswer(args.ask);
      case "market_item_prices":
        return worldsAnswer(args.item, args.world);
      case "market_item_history":
        return historyAnswer(args.item, args.world, args.days);
      case "set_market_world":
        return args.world;
      case "market_search":
        return [];
      case "set_market_favourite": {
        const list = state.setup.favourites.filter((i) => i !== args.item);
        if (args.on) {
          if (state.setup.favourites.length >= 100 && !state.setup.favourites.includes(args.item)) return { __refuse: "that's 100 favourites, the most kept: take one off first" };
          state.setup.favourites = state.setup.favourites.includes(args.item) ? state.setup.favourites : [...state.setup.favourites, args.item];
        } else state.setup.favourites = list;
        return [...state.setup.favourites];
      }
      case "market_favourite_items":
        return state.setup.favourites.map((item) => (item === 100000001 ? { item, name: "Testblade", grade: "Rare", kind: "gear", level: 20, slot: null } : { item, name: null, grade: null, kind: null, level: null, slot: null }));
      default:
        return null;
    }
  };
  const store = new Map(Object.entries(opts.stored || {}));
  const ctx = vm.createContext({
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    Promise,
    Error,
    encodeURIComponent,
    document: doc,
    window: win,
    navigator: { clipboard: { writeText: async () => {} } },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    CSS: { escape: (s) => String(s).replace(/["\\]/g, "\\$&") },
    ResizeObserver: class {
      observe() {}
    },
    Option: function Option(text, value) {
      const n = new Node("option", doc);
      n.textContent = text;
      if (value !== undefined) n._value = String(value);
      return n;
    },
    setTimeout: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { at: clock + (ms || 0), fn });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    // A frame: 16 ms on the made-up clock; each one asked for is counted.
    requestAnimationFrame: (fn) => {
      frames.asked++;
      const id = nextTimer++;
      timers.set(id, { at: clock + 16, fn });
      return id;
    },
    cancelAnimationFrame: (id) => timers.delete(id),
    setInterval: () => 0,
    tauri: { event: { listen: (name, fn) => ((listeners[name] = listeners[name] || []).push(fn), Promise.resolve(() => {})) } },
    invoke: (cmd, args) => {
      calls.push({ cmd, args: args === undefined ? undefined : JSON.parse(JSON.stringify(args)) });
      try {
        const r = respond(cmd, args);
        return r && typeof r.then === "function" ? r : r && r.__refuse ? Promise.reject(r.__refuse) : Promise.resolve(r);
      } catch (e) {
        return Promise.reject(e);
      }
    },
  });
  vm.runInContext(read("marketdata.js"), ctx, { filename: "marketdata.js" });
  const panel = read("panel.js");
  for (const name of ["el", "timeOfDay", "dayAndTime"]) {
    const start = panel.indexOf(`\nfunction ${name}(`);
    assert.ok(start >= 0, `panel.js has ${name}`);
    vm.runInContext(panel.slice(start, panel.indexOf("\n}\n", start) + 3), ctx);
  }
  vm.runInContext("const $ = (id) => document.getElementById(id);", ctx);
  vm.runInContext(read("market.js"), ctx, { filename: "market.js" });

  const flush = async () => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  };
  const p = {
    ctx,
    calls,
    frames,
    state,
    $: doc.getElementById,
    run: (code) => vm.runInContext(code, ctx),
    flush,
    priceCalls: () => calls.filter((c) => PRICE_COMMANDS.includes(c.cmd)),
    async tick(ms) {
      const end = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].fn();
        await flush();
      }
      clock = end;
      await flush();
    },
    timersLeft: () => timers.size,
    async emit(name, payload) {
      for (const fn of listeners[name] || []) fn({ payload });
      await flush();
    },
    async key(key, target) {
      const t = target || doc.body;
      const e = { type: "keydown", key, target: t, stopped: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, stopPropagation() { this.stopped = true; } };
      for (const fn of win.on.keydown || []) if (!e.stopped) fn(e);
      if (!e.stopped) for (const fn of t.on.keydown || []) fn(e);
      if (!e.stopped) for (const fn of doc.on.keydown || []) fn(e);
      await flush();
    },
    async type(text) {
      const s = doc.getElementById("search");
      s.value = text;
      s.fire("input");
      await flush();
    },
    async click(n) {
      n.click();
      await flush();
    },
    button(rootId, text) {
      const b = doc.getElementById(rootId).all().find((n) => n.localName === "button" && n.textContent.startsWith(text));
      assert.ok(b, `#${rootId}: a button "${text}"`);
      return b;
    },
    rows: () => doc.getElementById("p-rows").children,
    // A row's button that opens its item (after the row's star).
    main: (i) => doc.getElementById("p-rows").children[i].children.find((n) => n.className.split(" ").includes("mk-prow-main")),
    // An item's star, wherever it is (a row's, the item's head).
    star: (item, rootId) => doc.getElementById(rootId).all().find((n) => n.dataset.star === String(item)),
  };
  await flush();
  return p;
}

// Each check on a page of its own; every failure is told, then the run fails.
const failed = [];
async function check(name, fn) {
  try {
    await fn();
  } catch (e) {
    failed.push(name);
    console.error(`FAILED: ${name}\n  ${e.message.split("\n")[0]}`);
  }
}

// ---------------------------------------------------------------- nothing unasked

await check("Its page loads hidden, as at the app's start: nothing asked, whatever is clicked.", async () => {
  // Its page loads hidden, as at the app's start: nothing asked, whatever is clicked.
  const p = await page({ showing: false });
  assert.equal(p.calls[0].cmd, "market_setup");
  assert.deepEqual(p.priceCalls(), []);
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.type("blade");
  await p.tick(2000);
  await p.key("Enter", p.$("search"));
  await p.emit("market-shown");
  await p.tick(2000);
  assert.deepEqual(p.priceCalls(), [], "nothing while hidden");
});

await check("Shown: still nothing until the player asks; then one list.", async () => {
  // Shown: still nothing until the player asks; then one list.
  const p = await page();
  await p.emit("market-shown");
  await p.emit("market-prices", true);
  await p.emit("market-world", null);
  p.run("window.on.focus.forEach((f) => f())");
  await p.tick(5000);
  assert.deepEqual(p.priceCalls(), [], "nothing at load, at market-shown, on focus or on a timer");
  await p.click(p.button("p-empty", "[show the current asks]"));
  assert.deepEqual(p.priceCalls().map((c) => c.cmd), ["market_prices"]);
  assert.equal(p.priceCalls()[0].args.ask.world, 1301);
  assert.equal(p.rows().length, 2);
  // The credit line and its link, always.
  assert.ok(!p.$("p-credit").hidden && p.$("credit-said").textContent.includes("A2-Tracker's public view"));
  // Closed (its button), then Esc: nothing more, whatever is clicked or typed.
  await p.click(p.$("close"));
  const n = p.priceCalls().length;
  await p.click(p.button("p-cols", "ask"));
  await p.click(p.$("pg-next"));
  await p.type("leaf");
  await p.tick(2000);
  await p.click(p.main(0));
  assert.equal(p.priceCalls().length, n, "nothing after the window was closed");
});

await check("Esc closes it too (panel.js hides it): nothing asked after.", async () => {
  // Esc closes it too (panel.js hides it): nothing asked after.
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.key("Escape");
  const n = p.priceCalls().length;
  await p.type("leaf");
  await p.tick(2000);
  await p.click(p.$("pg-next"));
  assert.equal(p.priceCalls().length, n);
});

// ---------------------------------------------------------------- the list and its controls

await check("a late answer for a view left isn't shown", async () => {
  // Sorted by listings; [ask] clicked (its answer slow), then [listed] again before it came:
  // the price-sorted answer, landing late, isn't shown under the listings head.
  let late = null;
  const p = await page({
    respond: (cmd, args) => {
      if (cmd === "market_prices" && args.ask.sort === "price") return new Promise((r) => (late = () => r(listAnswer(args.ask))));
    },
  });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.button("p-cols", "listed"));
  assert.equal(p.run("P.list.asked.sort"), "listings");
  await p.click(p.button("p-cols", "ask"));
  assert.equal(p.run("P.asking") != null, true);
  await p.click(p.button("p-cols", "listed"));
  late();
  await p.flush();
  assert.equal(p.run("P.ask.sort"), "listings");
  assert.equal(p.run("P.list.asked.sort"), "listings", "the late answer isn't shown");
  assert.equal(p.run("P.asking"), null);
  assert.ok(p.button("p-cols", "listed ").textContent.includes("▼"));
});

await check("A pause in typing asks for the search; an item opened before it does stays open.", async () => {
  // A pause in typing asks for the search; an item opened before it does stays open.
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.type("a");
  await p.click(p.main(0));
  assert.equal(p.run("P.view"), "item");
  const n = p.calls.filter((c) => c.cmd === "market_prices").length;
  await p.tick(1000);
  assert.equal(p.run("P.view"), "item", "the item stays open");
  assert.equal(p.calls.filter((c) => c.cmd === "market_prices").length, n, "no search sent");
  // Back (Esc), then typing: asked once, after the pause.
  await p.key("Escape");
  assert.equal(p.run("P.view"), "list");
  await p.type("test");
  await p.tick(300);
  await p.type("tests");
  await p.tick(1000);
  const asks = p.calls.filter((c) => c.cmd === "market_prices");
  assert.equal(asks.length, n + 1);
  assert.equal(asks.at(-1).args.ask.q, "tests");
});

await check("a pick from a list is asked for once it settles", async () => {
  // A filter or a world picked with the arrow keys (a change at each press) is asked for once,
  // when it settles.
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  const before = p.calls.length;
  const grade = p.$("f-grade");
  for (const v of ["Common", "Rare", "Common"]) {
    grade.value = v;
    grade.fire("change");
    await p.tick(100);
  }
  await p.tick(600);
  const sent = p.calls.slice(before).filter((c) => c.cmd === "market_prices");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].args.ask.grade, "Common");
  const world = p.$("world");
  const mark = p.calls.length;
  for (const v of ["2503", "1301", "2503"]) {
    world.value = v;
    world.fire("change");
    await p.tick(100);
  }
  await p.tick(600);
  const later = p.calls.slice(mark);
  assert.deepEqual(later.filter((c) => c.cmd === "set_market_world").map((c) => c.args.world), [2503]);
  assert.deepEqual(later.filter((c) => c.cmd === "market_prices").map((c) => c.args.ask.world), [2503]);
});

await check("A 429 with no list: no ↻ nor [try again] till its time has passed; then both.", async () => {
  // A 429 with no list: no ↻ nor [try again] till its time has passed; then both.
  const p = await page({ respond: (cmd) => (cmd === "market_prices" ? { __refuse: refusal("wait", { wait_s: 60 }) } : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  assert.ok(p.$("p-again").hidden);
  assert.ok(p.$("p-empty").textContent.includes("A2-Tracker asked us to wait 60 s"));
  assert.ok(!p.$("p-empty").all().some((n) => n.textContent === "[try again]"));
  p.run("P.error.at -= 61_000; drawPrices()");
  assert.ok(!p.$("p-again").hidden, "↻ once the wait is over");
  assert.ok(p.$("p-empty").all().some((n) => n.textContent === "[try again]"));
  // A level that isn't one, with a refusal over a list shown: both said.
  p.run(`P.list = ${JSON.stringify(listAnswer({ world: 1301 }))}; P.error = { ...P.error, at: Date.now() }; P.levelWhy = "a level is a number from 0 to 200"; drawPrices()`);
  const warn = p.$("p-warn").textContent;
  assert.ok(warn.includes("a level is a number") && warn.includes("asked us to wait"), warn);
  assert.ok(!p.$("p-status").textContent.includes("↻"));
});

// ---------------------------------------------------------------- an item

await check("an item's ask is never another world's figure", async () => {
  // The list shown is Testworld's; Otherworld picked, its list refused (429): a row opened
  // shows no Testworld figure under Otherworld's name.
  const p = await page({
    respond: (cmd, args) => {
      if (cmd === "market_prices" && args.ask.world === 2503) return { __refuse: refusal("wait", { wait_s: 60 }) };
      if (cmd === "market_item_prices" && args.world === 2503) return { __refuse: refusal("unreachable") };
    },
  });
  await p.click(p.button("p-empty", "[show the current asks]"));
  const world = p.$("world");
  world.value = "2503";
  world.fire("change");
  await p.tick(600);
  assert.equal(p.run("P.list.world"), 1301);
  await p.click(p.main(0));
  const ask = p.$("i-ask").textContent;
  assert.ok(ask.includes("lowest ask on Otherworld"), ask);
  assert.ok(!ask.includes("1,200"), `not Testworld's ask: ${ask}`);
  assert.ok(ask.includes("couldn't be read") && !ask.includes("no ask seen"), ask);
});

await check("Opened by its ID while A2-Tracker can't be reached: \"not read\", never \"no ask seen\".", async () => {
  // Opened by its ID while A2-Tracker can't be reached: "not read", never "no ask seen".
  const p = await page({ respond: (cmd) => (cmd === "market_item_prices" ? { __refuse: refusal("unreachable") } : undefined) });
  await p.type("100000001");
  await p.key("Enter", p.$("search"));
  assert.equal(p.run("P.view"), "item");
  const ask = p.$("i-ask").textContent;
  assert.ok(ask.includes("not read") && !ask.includes("no ask seen"), ask);
});

await check("A price with no time it was seen: stale, said so without a time.", async () => {
  // A price with no time it was seen: stale, said so without a time.
  const p = await page({ respond: (cmd, args) => (cmd === "market_prices" ? listAnswer(args.ask, [row(100000001, 1200, { observed_ms: null })]) : cmd === "market_item_prices" ? { __refuse: refusal("unreachable") } : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  assert.ok(p.rows()[0].textContent.includes("stale"));
  await p.click(p.main(0));
  const ask = p.$("i-ask").textContent;
  assert.ok(ask.includes("1,200") && ask.includes("not known when it was seen") && !ask.includes("seen over"), ask);
});

await check("A history in hours, then its latest asks one by one (as A2-Tracker sends it): both charted.", async () => {
  // A history in hours, then its latest asks one by one (as A2-Tracker sends it): both charted.
  // Its hourly rows stop where the asks begin; the chart shows the hours and the asks after.
  const H = 3_600_000;
  const start = Math.floor((NOW - 7 * 24 * H) / H) * H;
  const hours = [];
  for (let t = start; t < start + 120 * H; t += H) hours.push({ start_ms: t, lowest: 900, highest: 1100, average: 1000, samples: 60 });
  const points = [];
  for (let t = start + 120 * H + 60_000; t < NOW - H; t += 2 * H) points.push({ at_ms: t, price: 3000, listings: 4 });
  const p = await page({ respond: (cmd, args) => (cmd === "market_item_history" ? { ...historyAnswer(args.item, args.world, args.days), points, hours, since_ms: start, until_ms: NOW } : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  const chart = p.$("i-chart").children[0];
  assert.equal(chart.localName, "svg");
  const of = (cls) => chart.all().filter((n) => n.className === cls);
  assert.equal(of("ch-band").length, 1, "the hours' band");
  assert.equal(of("ch-line").length, 2, "the hours' line and the asks' steps");
  assert.ok(chart.getAttribute("aria-label").startsWith("Hourly, then seen,"), chart.getAttribute("aria-label"));
  assert.ok(of("ch-label").some((n) => n.textContent === "3,000"), "the asks' height is on the axis");
  chart.fire("focus");
  assert.ok(p.$("i-read").textContent.includes("lowest ask3,000"), p.$("i-read").textContent);
  assert.ok(p.$("i-chart-note").textContent.includes("the steps"), p.$("i-chart-note").textContent);
});

await check("The chart zooms and moves (the wheel, + and -, a drag; back by a double click, 0 or [reset]), asking nothing, drawn at most once a frame.", async () => {
  // Five days of hours, then two of asks jumping between 2,900 and 3,800 every 10 minutes,
  // with a 3-hour gap in them.
  const H = 3_600_000;
  const start = Math.floor((NOW - 7 * 24 * H) / H) * H;
  const hours = [];
  for (let t = start; t < start + 120 * H; t += H) hours.push({ start_ms: t, lowest: 900, highest: 1100, average: 1000, samples: 60 });
  const points = [];
  const gapFrom = start + 140 * H;
  for (let t = start + 120 * H + 60_000; t < NOW - H; t += 10 * 60_000) {
    if (t >= gapFrom && t < gapFrom + 3 * H) {
      if (points[points.length - 1].price != null) points.push({ at_ms: t, price: null, listings: null });
      continue;
    }
    points.push({ at_ms: t, price: points.length % 2 ? 3800 : 2900, listings: 4 });
  }
  const lowest = points.filter((x) => x.price === 2900)[5];
  const history = (args) => ({ ...historyAnswer(args.item, args.world, args.days), points, hours, since_ms: start, until_ms: NOW, lowest, highest: points.find((x) => x.price === 3800), first: points[0], last: points[points.length - 1] });
  const p = await page({ respond: (cmd, args) => (cmd === "market_item_history" ? history(args) : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  await p.tick(20);
  const asked = p.priceCalls().length;
  const chart = p.$("i-chart").children[0];
  const view = () => p.run("({ ...C.view })");
  const whole = p.run("({ ...C.whole })");
  const width = (v) => v.to - v.from;
  const W = 320;
  const plot = W - 44 - 10;
  const xOf = (t) => 44 + ((t - view().from) / width(view())) * plot;
  const wheel = (deltaY, clientX, more) => chart.fire("wheel", { deltaY, deltaX: 0, deltaMode: 0, clientX, prevented: false, preventDefault() { this.prevented = true; }, ...more });
  const labels = (y) => chart.all().filter((n) => n.className === "ch-label" && (y ? n.getAttribute("text-anchor") === "end" : true)).map((n) => n.textContent);
  // The whole period: a turn outwards isn't the chart's, so the page scrolls; nothing drawn.
  assert.equal(p.$("i-zoom").hidden, true);
  assert.ok(p.$("i-read").textContent.includes("double-click or 0"), "the hint line says how to zoom and go back");
  assert.equal(wheel(100, 150).prevented, false);
  assert.equal(p.frames.asked, 0);
  // In, about the pointer: three turns, one frame drawn; the time under the pointer stays.
  const t0 = view().from + ((150 - 44) / plot) * width(whole);
  for (let i = 0; i < 3; i++) assert.equal(wheel(-100, 150).prevented, true);
  assert.equal(p.frames.asked, 1, "drawn once for the three turns");
  await p.tick(20);
  assert.ok(width(view()) < width(whole) * 0.6, String(width(view()) / width(whole)));
  assert.ok(Math.abs(xOf(t0) - 150) < 0.01, "the time under the pointer stays under it");
  assert.equal(p.$("i-zoom").hidden, false);
  assert.ok(/showing .* of 7 days/.test(p.$("i-zoom").textContent), p.$("i-zoom").textContent);
  // Fully in over the hours: the price axis fits them alone (the asks' 2,900 and 3,800 out of view).
  for (let i = 0; i < 12; i++) wheel(-100, 60);
  await p.tick(20);
  assert.ok(labels(true).every((s) => Number(s.replace(/,/g, "")) < 2000), labels(true).join(" "));
  assert.ok(labels(false).some((s) => /\d\d:\d\d/.test(s)), "the time axis's labels follow");
  // A drag moves it along: to the right is earlier; kept inside the period.
  const before = view();
  chart.fire("pointerdown", { button: 0, clientX: 200, pointerId: 1 });
  chart.fire("pointermove", { clientX: 260, pointerId: 1 });
  chart.fire("pointermove", { clientX: 300, pointerId: 1 });
  chart.fire("pointerup", { clientX: 300, pointerId: 1 });
  await p.tick(20);
  assert.ok(view().from < before.from && Math.abs(width(view()) - width(before)) < 1, "moved earlier, the same width");
  chart.fire("pointerdown", { button: 0, clientX: 100, pointerId: 1 });
  chart.fire("pointermove", { clientX: 100 + 100_000, pointerId: 1 });
  chart.fire("pointerup", { pointerId: 1 });
  await p.tick(20);
  assert.equal(view().from, whole.from, "no further than the period's start");
  // A double click: the whole period; a turn outwards then scrolls the page again.
  chart.fire("dblclick", {});
  await p.tick(20);
  assert.deepEqual(view(), whole);
  assert.equal(wheel(100, 150).prevented, false);
  // The keys: + and - about what's read, 0 back; the arrows still read; [reset] too.
  chart.fire("focus");
  chart.fire("keydown", { key: "+" });
  await p.tick(20);
  assert.equal(width(view()), width(whole) / 2);
  chart.fire("keydown", { key: "+" });
  chart.fire("keydown", { key: "-" });
  await p.tick(20);
  assert.equal(width(view()), width(whole) / 2);
  chart.fire("keydown", { key: "ArrowLeft" });
  assert.ok(p.$("i-read").textContent.includes("lowest ask"), p.$("i-read").textContent);
  chart.fire("keydown", { key: "0" });
  await p.tick(20);
  assert.deepEqual(view(), whole);
  chart.fire("keydown", { key: "+" });
  await p.tick(20);
  await p.click(p.$("i-zoom-reset"));
  await p.tick(20);
  assert.deepEqual(view(), whole);
  // Pointing: an ask (its row in the period's four marked when it's one), and a gap.
  chart.fire("pointermove", { clientX: xOf(lowest.at_ms + 60_000) });
  assert.ok(p.$("i-read").textContent.includes("lowest ask2,900"), p.$("i-read").textContent);
  assert.deepEqual(p.$("i-period").children.filter((r) => r.classList.contains("on")).map((r) => r.children[0].textContent), ["lowest ask"]);
  for (let i = 0; i < 10; i++) wheel(-100, xOf(gapFrom + 1.5 * H));
  await p.tick(20);
  chart.fire("pointermove", { clientX: xOf(gapFrom + 1.5 * H) });
  assert.ok(p.$("i-read").textContent.includes("no ask seen"), p.$("i-read").textContent);
  assert.equal(p.$("i-period").children.filter((r) => r.classList.contains("on")).length, 0);
  // Never asked anything; nothing waiting to be drawn.
  assert.equal(p.priceCalls().length, asked, "zooming asks A2-Tracker nothing");
  const drawn = p.frames.asked;
  await p.tick(1000);
  assert.equal(p.frames.asked, drawn, "nothing drawn while nothing moves");
  // Another number of days: the whole period again.
  for (let i = 0; i < 4; i++) wheel(-100, 150);
  await p.tick(20);
  assert.ok(width(view()) < width(whole));
  await p.click(p.$("i-days").children.find((b) => b.dataset.days === "1"));
  await p.tick(20);
  assert.equal(p.run("zoomedIn(C.view, C.whole)"), false);
});

await check("A busy history is asked once more (30 to 60 s on), once; then it says so.", async () => {
  // A busy history is asked once more (30 to 60 s on), once; then it says so.
  const p = await page({ respond: (cmd) => (cmd === "market_item_history" ? { __refuse: refusal("history_busy", { wait_s: 45, code: "history_busy" }) } : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  const histories = () => p.calls.filter((c) => c.cmd === "market_item_history").length;
  // The every-world asks first, then the history: one after the other.
  const order = p.calls.filter((c) => PRICE_COMMANDS.includes(c.cmd)).map((c) => c.cmd);
  assert.deepEqual(order.slice(-2), ["market_item_prices", "market_item_history"]);
  assert.equal(histories(), 1);
  await p.tick(29_000);
  assert.equal(histories(), 1, "not before 30 s");
  await p.tick(32_000);
  assert.equal(histories(), 2, "once more");
  await p.tick(600_000);
  assert.equal(histories(), 2, "and no more");
  assert.ok(p.$("i-hist-said").textContent.includes("still busy"));
});

await check("Busy, with the copy read before shown meanwhile: asked once more all the same.", async () => {
  // Busy, with the copy read before shown meanwhile: asked once more all the same.
  let n = 0;
  const p = await page({
    respond: (cmd, args) => {
      if (cmd !== "market_item_history") return undefined;
      n++;
      return { ...historyAnswer(args.item, args.world, args.days), cached: true, warning: refusal("history_busy", { wait_s: 45, code: "history_busy" }) };
    },
  });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  assert.equal(n, 1);
  assert.ok(p.$("i-hist-said").textContent.includes("asking once more at"));
  await p.tick(61_000);
  assert.equal(n, 2);
  await p.tick(600_000);
  assert.equal(n, 2);
});

await check("A busy history's retry while the window is closed: not asked.", async () => {
  // A busy history's retry while the window is closed: not asked.
  const p = await page({ respond: (cmd) => (cmd === "market_item_history" ? { __refuse: refusal("history_busy", { wait_s: 45 }) } : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  await p.click(p.$("close"));
  await p.tick(120_000);
  assert.equal(p.calls.filter((c) => c.cmd === "market_item_history").length, 1);
});

// ---------------------------------------------------------------- prices off

await check("prices turned off while typing: the base window", async () => {
  // Typed with prices on, then turned off before the pause ends: the base window, its own
  // search for the text, and the price list hidden.
  const p = await page();
  await p.type("bl");
  p.state.setup = setupAnswer({ showing: true, prices: false });
  await p.emit("market-prices", false);
  await p.tick(1000);
  assert.ok(p.$("p-list").hidden && p.$("p-item").hidden && !p.$("results-box").hidden);
  assert.ok(!p.$("prices-off").hidden);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "market_search").map((c) => c.args.query), ["bl"]);
  assert.deepEqual(p.priceCalls(), []);
});

await check("Searched with prices on (Enter), then off: the same text looked up in the app's items.", async () => {
  // Searched with prices on (Enter), then off: the same text looked up in the app's items.
  const p = await page();
  await p.type("blade");
  await p.key("Enter", p.$("search"));
  assert.equal(p.calls.filter((c) => c.cmd === "market_prices").length, 1);
  p.state.setup = setupAnswer({ showing: true, prices: false });
  await p.emit("market-prices", false);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "market_search").map((c) => c.args.query), ["blade"]);
  assert.ok(p.$("p-credit").hidden && p.$("p-list").hidden);
});

await check("Off from the start: nothing asked of A2-Tracker, whatever is done.", async () => {
  // Off from the start: nothing asked of A2-Tracker, whatever is done.
  const p = await page({ prices: false });
  await p.type("blade");
  await p.key("Enter", p.$("search"));
  await p.tick(2000);
  assert.deepEqual(p.priceCalls(), []);
  assert.ok(p.$("p-list").hidden && p.$("p-credit").hidden);
});

// ---------------------------------------------------------------- favourites

// (Fewer than 50 favourites: one page, as A2-Tracker gives it.)
const favListAnswer = (ask, ids, pages) => ({ ...listAnswer(ask, ids.map((item) => row(item, item === 100000002 ? null : 1500))), pages: pages || 1 });
const favRespond = (cmd, args, state) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, state.setup.favourites) : undefined);

await check("A star asks nothing of A2-Tracker; [favourites] asks once, for them all, naming none.", async () => {
  const p = await page({ respond: favRespond });
  await p.click(p.button("p-empty", "[show the current asks]"));
  const n = p.priceCalls().length;
  const s = p.star(100000001, "p-rows");
  assert.equal(s.getAttribute("aria-pressed"), "false");
  assert.ok(s.getAttribute("aria-label").includes("Test item 100000001"), s.getAttribute("aria-label"));
  await p.click(s);
  await p.click(p.star(100000002, "p-rows"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_favourite").map((c) => c.args), [{ item: 100000001, on: true }, { item: 100000002, on: true }]);
  assert.equal(p.priceCalls().length, n, "a star asks nothing");
  assert.equal(p.star(100000001, "p-rows").getAttribute("aria-pressed"), "true");
  assert.equal(p.star(100000001, "p-rows").textContent, "★");
  // [favourites]: one list, for the favourites (the page sends no IDs: the app has them).
  await p.click(p.$("fav-tab"));
  const asked = p.priceCalls().slice(n);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].cmd, "market_prices");
  assert.deepEqual(asked[0].args.ask, { world: 1301, page: 1, sort: "name", dir: "asc", favourites: true });
  assert.equal(p.rows().length, 2);
  assert.ok(p.$("tools").hidden, "no search, filters or current/all there");
  assert.ok(p.$("p-status").textContent.includes("2 favourites"), p.$("p-status").textContent);
  // One with no ask now still shows, as "no data".
  assert.ok(p.rows()[1].textContent.includes("no data"), p.rows()[1].textContent);
  // The credit and its link: A2-Tracker's list, its asks 5 minutes behind.
  assert.ok(!p.$("p-credit").hidden && p.$("credit-said").textContent.includes("5 min behind"));
  // Picked again: what's shown is fresh, nothing more asked.
  await p.click(p.$("fav-tab"));
  assert.equal(p.priceCalls().length, n + 1);
  // Sorting there asks once more, for the favourites.
  await p.click(p.button("p-cols", "ask"));
  assert.equal(p.priceCalls().length, n + 2);
  assert.deepEqual(p.priceCalls().at(-1).args.ask, { world: 1301, page: 1, sort: "price", dir: "asc", favourites: true });
  // [market] again: its own list, as it was, nothing asked.
  await p.click(p.button("tabs", "[market]"));
  assert.equal(p.priceCalls().length, n + 2);
  assert.ok(!p.$("tools").hidden);
  assert.equal(p.run("P.ask.favourites"), undefined);
  assert.equal(p.run("P.ask.sort"), "name");
  // A star taken off in [market] asks nothing; [favourites] (one page) loses its row, and
  // opened again asks nothing. One added in [market]: the new set is asked for as it opens.
  await p.click(p.star(100000002, "p-rows"));
  assert.equal(p.priceCalls().length, n + 2);
  await p.key("2");
  assert.equal(p.run("tab"), "favourites");
  assert.equal(p.rows().length, 1);
  assert.equal(p.priceCalls().length, n + 2, "what's left is the list for these favourites");
  await p.key("1");
  await p.click(p.star(100000002, "p-rows"));
  assert.equal(p.priceCalls().length, n + 2);
  await p.key("2");
  assert.equal(p.priceCalls().length, n + 3, "the favourites changed: asked for when the tab opens");
});

await check("A star taken off in [favourites] takes its row away at once, and asks nothing.", async () => {
  const p = await page({ favourites: [100000001, 100000002], respond: favRespond });
  await p.click(p.$("fav-tab"));
  assert.equal(p.rows().length, 2);
  const n = p.priceCalls().length;
  p.star(100000001, "p-rows").focus();
  await p.click(p.star(100000001, "p-rows"));
  assert.equal(p.rows().length, 1);
  assert.equal(p.priceCalls().length, n, "nothing asked");
  assert.ok(p.$("p-status").textContent.includes("1 favourite"), p.$("p-status").textContent);
  assert.equal(p.ctx.document.activeElement, p.star(100000002, "p-rows"), "the focus goes to the next row's star");
  // The event the app sends for it changes nothing more.
  await p.emit("market-favourites", [100000002]);
  assert.equal(p.rows().length, 1);
  await p.click(p.star(100000002, "p-rows"));
  assert.equal(p.rows().length, 0);
  assert.equal(p.priceCalls().length, n);
  assert.ok(p.$("p-empty").textContent.includes("no favourites yet"), p.$("p-empty").textContent);
  assert.ok(p.$("p-again").hidden, "nothing to ask for again");
  // The tab picked again: nothing to ask for.
  await p.click(p.$("fav-tab"));
  assert.equal(p.priceCalls().length, n);
});

await check("[favourites] asks nothing at load, hidden, or until the player picks it.", async () => {
  // Opened last on [favourites], its page loading hidden at the app's start.
  const p = await page({ showing: false, favourites: [100000001], stored: { "market-tab": "favourites" }, respond: favRespond });
  assert.equal(p.run("tab"), "favourites");
  await p.click(p.$("fav-tab"));
  await p.key("2");
  await p.emit("market-shown");
  await p.tick(5000);
  assert.deepEqual(p.priceCalls(), [], "nothing while hidden");
  // Shown: still nothing till the player asks.
  const q = await page({ favourites: [100000001], stored: { "market-tab": "favourites" }, respond: favRespond });
  await q.emit("market-shown");
  q.run("window.on.focus.forEach((f) => f())");
  await q.tick(5000);
  assert.deepEqual(q.priceCalls(), []);
  assert.ok(q.$("p-empty").textContent.includes("your 1 favourite"), q.$("p-empty").textContent);
  await q.click(q.button("p-empty", "[show their prices]"));
  assert.equal(q.priceCalls().length, 1);
  assert.equal(q.priceCalls()[0].args.ask.favourites, true);
  // Closed: nothing more, whatever is clicked.
  await q.click(q.$("close"));
  await q.click(q.$("fav-tab"));
  await q.click(q.button("p-cols", "ask"));
  assert.equal(q.priceCalls().length, 1);
});

await check("No favourites: [favourites] says how to add one, and asks nothing.", async () => {
  const p = await page({ respond: favRespond });
  await p.click(p.$("fav-tab"));
  assert.deepEqual(p.priceCalls(), []);
  assert.ok(p.$("p-empty").textContent.includes("click ☆ by an item"), p.$("p-empty").textContent);
  await p.click(p.button("p-empty", "[go to market]"));
  assert.equal(p.run("tab"), "market");
});

await check("An item opened from [favourites]: its own view with its star; back returns there.", async () => {
  const p = await page({ favourites: [100000001, 100000002], respond: favRespond });
  await p.click(p.$("fav-tab"));
  const lists = p.calls.filter((c) => c.cmd === "market_prices").length;
  await p.click(p.main(0));
  assert.equal(p.run("P.view"), "item");
  assert.equal(p.$("i-back").textContent, "[← favourites]");
  const s = p.star(100000001, "i-head");
  assert.equal(s.getAttribute("aria-pressed"), "true");
  // Taken off from the item's head: the item stays, its row leaves the list behind.
  await p.click(s);
  assert.equal(p.star(100000001, "i-head").getAttribute("aria-pressed"), "false");
  await p.key("Escape");
  assert.equal(p.run("P.view"), "list");
  assert.equal(p.run("tab"), "favourites");
  assert.equal(p.rows().length, 1);
  assert.equal(p.calls.filter((c) => c.cmd === "market_prices").length, lists, "back asks nothing");
});

await check("A full list of favourites: a star refused says so.", async () => {
  const many = Array.from({ length: 100 }, (_, i) => 200000001 + i);
  const p = await page({ favourites: many });
  await p.click(p.button("p-empty", "[show the current asks]"));
  const s = p.star(100000001, "p-rows");
  assert.ok(s.title.includes("full"), s.title);
  await p.click(s);
  assert.ok(p.$("copied").textContent.includes("100 favourites"), p.$("copied").textContent);
  assert.equal(p.star(100000001, "p-rows").getAttribute("aria-pressed"), "false");
  await p.click(p.$("fav-tab"));
  assert.ok(!p.$("fav-note").hidden && p.$("fav-note").textContent.includes("the most kept"), p.$("fav-note").textContent);
});

await check("Prices off: [favourites] is the app's own data for them, nothing asked of A2-Tracker.", async () => {
  const p = await page({ prices: false, favourites: [100000001, 123] });
  await p.click(p.$("fav-tab"));
  assert.deepEqual(p.priceCalls(), []);
  assert.equal(p.calls.filter((c) => c.cmd === "market_favourite_items").length, 1);
  const rows = p.$("results").children;
  // The newest first; one the app doesn't know by its ID alone.
  assert.equal(rows.length, 2);
  assert.ok(rows[0].textContent.includes("item 123"), rows[0].textContent);
  assert.ok(rows[1].textContent.includes("Testblade"), rows[1].textContent);
  assert.ok(p.$("tools").hidden && p.$("p-credit").hidden && p.$("p-list").hidden);
  // A star taken off: its row goes; still nothing asked of A2-Tracker.
  await p.click(p.star(123, "results"));
  assert.equal(p.$("results").children.length, 1);
  await p.click(p.star(100000001, "results"));
  assert.equal(p.$("results").children.length, 0);
  assert.ok(p.$("results-empty").textContent.includes("no favourites yet"));
  assert.deepEqual(p.priceCalls(), []);
  // Hidden at the app's start: not even the app's own data is asked for.
  const q = await page({ prices: false, showing: false, favourites: [100000001], stored: { "market-tab": "favourites" } });
  assert.deepEqual(q.calls.map((c) => c.cmd), ["market_setup"], JSON.stringify(q.calls));
});

// ---------------------------------------------------------------- picking a tab asks only for what the player asked

const marketAsks = (p) => p.priceCalls().filter((c) => c.cmd === "market_prices" && !c.args.ask.favourites);
const favAsks = (p) => p.priceCalls().filter((c) => c.cmd === "market_prices" && c.args.ask.favourites);
const focusWindow = async (p) => {
  for (const fn of p.ctx.window.on.focus || []) fn({});
  await p.flush();
};

await check("[market] picked again: a pick made in it meanwhile is asked for; a world that changed on its own (yours learned) isn't.", async () => {
  const p = await page({ favourites: [100000001], respond: favRespond });
  await p.click(p.button("p-empty", "[show the current asks]"));
  assert.equal(marketAsks(p).length, 1);
  // A filter picked, then [favourites] before it settles: that tab is asked for as it opens;
  // the filter, once [market] is back.
  const grade = p.$("f-grade");
  grade.value = "Rare";
  grade.fire("change");
  await p.key("2");
  await p.tick(600);
  assert.equal(marketAsks(p).length, 1, "not asked while [market] is put aside");
  assert.equal(favAsks(p).length, 1);
  await p.key("1");
  assert.equal(marketAsks(p).length, 2);
  assert.equal(marketAsks(p).at(-1).args.ask.grade, "Rare");
  // The same with a world: saved as it settles, asked for in [market] when it's back.
  const world = p.$("world");
  world.value = "2503";
  world.fire("change");
  await p.key("2");
  await p.tick(600);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_world").map((c) => c.args.world), [2503]);
  assert.equal(marketAsks(p).length, 2);
  await p.key("1");
  assert.equal(marketAsks(p).length, 3);
  assert.deepEqual([marketAsks(p).at(-1).args.ask.world, marketAsks(p).at(-1).args.ask.page], [2503, 1]);
  // Back to yours; then on [my trades] the meter learns your server is another: the
  // window's focus reads it, and [market] picked again asks nothing (↻ does).
  world.value = "";
  world.fire("change");
  await p.tick(600);
  const m = marketAsks(p).length;
  await p.key("3");
  p.state.setup.your_server = 2503;
  p.state.setup.prices.shown = 2503;
  await focusWindow(p);
  await p.key("1");
  await p.click(p.button("tabs", "[favourites]"));
  await p.click(p.button("tabs", "[market]"));
  assert.equal(marketAsks(p).length, m, "nothing asked of [market]");
  assert.equal(marketAsks(p).filter((c) => c.args.ask.world === 2503).length, 1, "only the world picked was asked for, never the one learned");
  assert.ok(p.$("p-status").textContent.includes("another world than the one picked: ↻ asks for it"), p.$("p-status").textContent);
});

await check("A [market] search still coming when another tab is picked: asked again (the app's kept answer) when [market] is back.", async () => {
  let release = null;
  const p = await page({
    favourites: [100000001],
    respond: (cmd, args, state) => {
      if (cmd === "market_prices" && args.ask.favourites) return favListAnswer(args.ask, state.setup.favourites);
      if (cmd === "market_prices" && args.ask.q && !release) return new Promise((r) => (release = () => r(listAnswer(args.ask))));
      return undefined;
    },
  });
  await p.type("blade");
  await p.key("Enter", p.$("search"));
  assert.equal(marketAsks(p).length, 1);
  await p.key("2");
  release();
  await p.flush();
  await p.key("1");
  assert.equal(marketAsks(p).length, 2);
  assert.equal(marketAsks(p).at(-1).args.ask.q, "blade");
  assert.equal(p.rows().length, 2, "the search's list shows");
  // Its list there now: picking [market] again asks nothing more.
  await p.key("2");
  await p.key("1");
  assert.equal(marketAsks(p).length, 2);
});

await check("A star taken off in [favourites] (one page): picking the tab again asks nothing; on more pages it does.", async () => {
  const p = await page({ favourites: [100000001, 100000003], respond: favRespond });
  await p.click(p.$("fav-tab"));
  assert.equal(favAsks(p).length, 1);
  await p.click(p.star(100000001, "p-rows"));
  await p.key("2");
  await p.click(p.button("tabs", "[market]"));
  await p.click(p.$("fav-tab"));
  assert.equal(favAsks(p).length, 1, "what's left is the list for these favourites");
  assert.equal(p.rows().length, 1);
  // A star added: that list is asked for.
  await p.emit("market-favourites", [100000003, 100000004]);
  await p.key("2");
  assert.equal(favAsks(p).length, 2);
  // Two pages: a row taken off the first moves one up from the next, so it's asked again.
  const q = await page({ favourites: [100000001, 100000003], respond: (cmd, args, state) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, state.setup.favourites, 2) : undefined) });
  await q.click(q.$("fav-tab"));
  await q.click(q.star(100000001, "p-rows"));
  assert.equal(favAsks(q).length, 1);
  await q.key("2");
  assert.equal(favAsks(q).length, 2);
});

await check("A star taken off while [favourites]'s list is coming: the late answer doesn't bring its row back.", async () => {
  let release = null;
  let asks = 0;
  const p = await page({
    favourites: [100000001, 100000002],
    respond: (cmd, args, state) => {
      if (cmd !== "market_prices" || !args.ask.favourites) return undefined;
      // The app reads the favourites as it's asked; the second answer comes late.
      const ids = [...state.setup.favourites];
      if (++asks === 1) return favListAnswer(args.ask, ids);
      return new Promise((r) => (release = () => r(favListAnswer(args.ask, ids))));
    },
  });
  await p.click(p.$("fav-tab"));
  await p.click(p.button("p-cols", "ask"));
  await p.click(p.star(100000001, "p-rows"));
  assert.equal(p.rows().length, 1);
  release();
  await p.flush();
  assert.equal(p.rows().length, 1, "the row taken off stays off");
  assert.equal(p.star(100000001, "p-rows"), undefined);
  assert.ok(p.$("p-status").textContent.includes("1 favourite") && !p.$("p-status").textContent.includes("2 favourites"), p.$("p-status").textContent);
  // And it's the list for what's left: picking the tab again asks nothing.
  await p.key("2");
  assert.equal(asks, 2);
});

await check("A favourite A2-Tracker doesn't list still has its row in [favourites] (to open, or take its star off), counted.", async () => {
  const p = await page({
    favourites: [100000001, 100000002],
    respond: (cmd, args, state) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, state.setup.favourites.filter((i) => i !== 100000001)) : undefined),
  });
  await p.click(p.$("fav-tab"));
  assert.equal(p.rows().length, 2);
  const row = p.rows()[1];
  assert.ok(row.textContent.includes("Testblade") && row.textContent.includes("not in A2-Tracker's list"), row.textContent);
  assert.equal(p.star(100000001, "p-rows").getAttribute("aria-pressed"), "true");
  assert.ok(p.$("p-status").textContent.includes("2 favourites (1 not in A2-Tracker's list)"), p.$("p-status").textContent);
  // Its name is the app's own (asked of the app, which asks no one): one ask of A2-Tracker.
  assert.equal(p.calls.filter((c) => c.cmd === "market_favourite_items").length, 1);
  assert.equal(p.priceCalls().length, 1);
  // Its star taken off: its row goes, nothing asked.
  await p.click(p.star(100000001, "p-rows"));
  assert.equal(p.rows().length, 1);
  assert.ok(p.$("p-status").textContent.includes("1 favourite") && !p.$("p-status").textContent.includes("not in"), p.$("p-status").textContent);
  assert.equal(p.priceCalls().length, 1);
  // Every one unlisted: rows still, not "none left".
  const q = await page({ favourites: [100000001], respond: (cmd, args) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, []) : undefined) });
  await q.click(q.$("fav-tab"));
  assert.equal(q.rows().length, 1);
  assert.ok(q.$("p-empty").hidden, q.$("p-empty").textContent);
  // On two pages which are missing can't be told: counted, and prices off shows them all.
  const r = await page({ favourites: [100000001, 100000002], respond: (cmd, args, state) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, state.setup.favourites.slice(1), 2) : undefined) });
  await r.click(r.$("fav-tab"));
  assert.equal(r.rows().length, 1);
  assert.ok(r.$("p-status").textContent.includes("1 not in A2-Tracker's list: prices off shows them all"), r.$("p-status").textContent);
});

await check("[favourites]: after 5 minutes picking it asks again (not before); a world and a page ask for the favourites.", async () => {
  const p = await page({ favourites: [100000001, 100000002], respond: (cmd, args, state) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, state.setup.favourites, 2) : undefined) });
  await p.click(p.$("fav-tab"));
  await p.click(p.button("tabs", "[market]"));
  await p.click(p.$("fav-tab"));
  assert.equal(favAsks(p).length, 1, "under 5 minutes: nothing");
  const real = Date.now();
  p.ctx.Date = class extends Date {
    static now() {
      return real + 6 * 60_000;
    }
  };
  await p.click(p.button("tabs", "[market]"));
  await p.click(p.$("fav-tab"));
  assert.equal(favAsks(p).length, 2, "over 5 minutes: asked again");
  p.ctx.Date = Date;
  const world = p.$("world");
  world.value = "2503";
  world.fire("change");
  await p.tick(600);
  assert.deepEqual(favAsks(p).at(-1).args.ask, { world: 2503, page: 1, sort: "name", dir: "asc", favourites: true });
  await p.click(p.$("pg-next"));
  assert.deepEqual(favAsks(p).at(-1).args.ask, { world: 2503, page: 2, sort: "name", dir: "asc", favourites: true });
  assert.equal(marketAsks(p).length, 0);
});

await check("No favourites left in [favourites]: another world asks nothing.", async () => {
  const p = await page({ favourites: [100000001], respond: favRespond });
  await p.click(p.$("fav-tab"));
  await p.click(p.star(100000001, "p-rows"));
  const n = p.priceCalls().length;
  const world = p.$("world");
  world.value = "2503";
  world.fire("change");
  await p.tick(600);
  assert.equal(p.calls.filter((c) => c.cmd === "set_market_world").length, 1);
  assert.equal(p.priceCalls().length, n);
});

// ---------------------------------------------------------------- the chart, zoomed

// An item's history (made up) charted at 1 day: `hist` gives its points or hours.
async function charted(hist) {
  const H = 3_600_000;
  const start = Math.floor((NOW - 24 * H) / H) * H;
  const p = await page({ respond: (cmd, args) => (cmd === "market_item_history" ? { ...historyAnswer(args.item, args.world, args.days), ...hist(start, H), since_ms: start, until_ms: start + 24 * H } : undefined) });
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  await p.click(p.$("i-days").children.find((b) => b.dataset.days === "1"));
  await p.tick(20);
  const chart = () => p.$("i-chart").children[0];
  const part = (cls) => chart().all().find((n) => (n.className || "").split(" ")[0] === cls);
  return { p, start, H, chart, part, plot: 320 - 44 - 10 };
}

await check("Zoomed into a held ask or an hour, the rule and the mark show where the pointer reads it.", async () => {
  const a = await charted((start, H) => ({ points: [{ at_ms: start + H, price: 1000, listings: 3 }, { at_ms: start + 11 * H, price: 1200, listings: 3 }, { at_ms: start + 20 * H, price: 1100, listings: 3 }] }));
  const view = () => a.p.run("({ ...C.view })");
  const xOf = (t) => 44 + ((t - view().from) / (view().to - view().from)) * a.plot;
  const target = a.start + 6 * a.H;
  for (let i = 0; i < 40; i++) a.chart().fire("wheel", { deltaY: -100, deltaX: 0, deltaMode: 0, clientX: xOf(target), preventDefault() {} });
  await a.p.tick(20);
  assert.equal(view().to - view().from, 15 * 60_000);
  const mid = 44 + a.plot / 2;
  a.chart().fire("pointermove", { clientX: mid });
  assert.ok(a.p.$("i-read").textContent.includes("1,000"), a.p.$("i-read").textContent);
  assert.equal(a.part("ch-rule").getAttribute("visibility"), "visible");
  assert.equal(a.part("ch-mark").getAttribute("visibility"), "visible");
  assert.ok(Math.abs(Number(a.part("ch-rule").getAttribute("x1")) - mid) < 0.2, a.part("ch-rule").getAttribute("x1"));
  // Read with the keys: at its own time where that's in view, else the part of it in view.
  a.chart().fire("keydown", { key: "ArrowRight", preventDefault() {} });
  a.chart().fire("keydown", { key: "ArrowLeft", preventDefault() {} });
  await a.p.tick(20);
  assert.equal(a.part("ch-rule").getAttribute("visibility"), "visible");
  // Hours: 15 minutes of one hour, its middle out of view.
  const b = await charted((start, H) => {
    const hours = [];
    for (let t = start; t < start + 20 * H; t += H) hours.push({ start_ms: t, lowest: 900, highest: 1100, average: 1000 + ((t - start) / H) * 10, samples: 60 });
    return { hours };
  });
  b.p.run(`C.view = { from: ${b.start + 5 * b.H}, to: ${b.start + 5 * b.H + 15 * 60_000} }; paintChart(C);`);
  b.chart().fire("pointermove", { clientX: 44 + b.plot / 2 });
  assert.ok(b.p.$("i-read").textContent.includes("1,050"), b.p.$("i-read").textContent);
  assert.equal(b.part("ch-rule").getAttribute("visibility"), "visible");
  assert.ok(Math.abs(Number(b.part("ch-rule").getAttribute("x1")) - (44 + b.plot / 2)) < 0.2);
  // The mark sits on the line drawn between the hours' middles (here, part way to the hour before).
  const y = b.p.run("C.y");
  const cy = Number(b.part("ch-mark").getAttribute("cy"));
  assert.ok(cy > y(1050) && cy < y(1040), `${cy} between ${y(1050)} and ${y(1040)}`);
});

await check("The wheel over the chart: a page scroll carrying on over it scrolls on; at the narrowest, inwards scrolls the page.", async () => {
  const a = await charted((start, H) => ({ points: [{ at_ms: start + H, price: 1000, listings: 3 }, { at_ms: start + 5 * H, price: 1100, listings: 3 }] }));
  const wheel = (deltaY) => a.chart().fire("wheel", { deltaY, deltaX: 0, deltaMode: 0, clientX: 150, prevented: false, preventDefault() { this.prevented = true; } });
  const asked = a.p.priceCalls().length;
  // The page scrolled a moment ago (the wheel over the item's box): the chart lets it go on.
  for (const fn of a.p.ctx.document.on.wheel || []) fn({ type: "wheel", target: a.p.$("i-box") });
  assert.equal(wheel(-100).prevented, false);
  assert.equal(wheel(-100).prevented, false, "and on, while the wheel turns");
  assert.equal(a.p.frames.asked, 0);
  // The wheel still a moment: over the chart, it zooms.
  a.p.run("pageWheelAt = 0");
  assert.equal(wheel(-100).prevented, true);
  for (let i = 0; i < 40; i++) wheel(-100);
  await a.p.tick(20);
  const span = a.p.run("C.view.to - C.view.from");
  assert.ok(Math.abs(span - 15 * 60_000) < 1, String(span));
  assert.equal(wheel(-100).prevented, false, "no narrower: the page scrolls");
  assert.equal(wheel(100).prevented, true, "outwards still zooms out");
  assert.equal(a.p.priceCalls().length, asked, "nothing asked");
});

await check("The item drawn again as the window takes focus: the chart stays, with its zoom, a drag under way and the keys' focus.", async () => {
  const a = await charted((start, H) => {
    const points = [];
    for (let t = start + H; t < start + 20 * H; t += 20 * 60_000) points.push({ at_ms: t, price: 1000 + (points.length % 2) * 300, listings: 3 });
    return { points, lowest: points[0] };
  });
  const first = a.chart();
  for (let i = 0; i < 8; i++) first.fire("wheel", { deltaY: -100, deltaX: 0, deltaMode: 0, clientX: 150, preventDefault() {} });
  await a.p.tick(20);
  const v0 = a.p.run("C.view.from");
  first.focus();
  first.fire("focus");
  first.fire("pointerdown", { button: 0, clientX: 200, pointerId: 1 });
  await focusWindow(a.p);
  assert.equal(a.chart(), first, "the same chart");
  assert.equal(a.p.ctx.document.activeElement, first, "still focused");
  first.fire("pointermove", { clientX: 260, pointerId: 1 });
  await a.p.tick(20);
  assert.ok(a.p.run("C.view.from") < v0, "the drag moved the view");
  first.fire("pointerup", { pointerId: 1 });
  // + still zooms (focus kept), and the period's row read is marked again once redrawn.
  const span = a.p.run("C.view.to - C.view.from");
  first.fire("keydown", { key: "+", preventDefault() {} });
  await a.p.tick(20);
  assert.ok(a.p.run("C.view.to - C.view.from") < span);
  first.fire("keydown", { key: "Home", preventDefault() {} });
  await focusWindow(a.p);
  assert.ok(a.p.$("i-period").children.some((tr) => tr.className.split(" ").includes("on")), "the lowest ask's row is marked");
});

if (failed.length) {
  console.error(`market page: ${failed.length} failed`);
  process.exit(1);
}
console.log("market page: ok");
