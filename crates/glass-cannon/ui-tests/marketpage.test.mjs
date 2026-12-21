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
// [world market]: the board (see below). [kina]: one ask for the three chests when opened (none again within 5
// minutes), on ↻ and another world; stale and no-data chests left out of the comparison.
// [world market]: one ask for the board when opened (none again within 5 minutes), on ↻ and
// another world; sorting, filtering, searching and paging all in the page, asking nothing.
// [drops]: one ask for the feed when opened, on ↻, on the pick and (on the world shown) on
// another world; its rows as the feed gives them. The chart's wheel: every turn over it is
// the chart's.

import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const PRICE_COMMANDS = ["market_prices", "market_item_prices", "market_item_history", "market_board", "market_drops"];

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

// The Kina chests, as the app's setup gives them (a2tracker.rs KINA_CHESTS).
const CHESTS = [
  { item: 516130001, kinah: 10_000_000 },
  { item: 516140001, kinah: 2_000_000 },
  { item: 516150001, kinah: 400_000 },
];

function setupAnswer(o) {
  return {
    showing: o.showing,
    your_server: 1301,
    server_name: "Testworld",
    source: "a2-tracker",
    favourites: [...(o.favourites || [])],
    favourites_most: 100,
    pins: [...(o.pins || [])],
    pins_most: 20,
    alerts: [...(o.alerts || [])],
    // The widget's look (its alert sound's switch and choice) and the alert sound (settings →
    // sound), as the app's setup gives them.
    pins_look: { server: true, world: false, median: false, cheapest: false, arrow: true, amount: false, percent: true, kina: false, flash: true, sound: false, sound_choice: "chime", rows: 10, ...(o.look || {}) },
    sound: { on: true, volume: 100, ...(o.sound || {}) },
    prices: { enabled: o.prices, world: o.world ?? null, shown: o.shown === undefined ? 1301 : o.shown, worlds: WORLDS, per_page: 50, delay_s: 300, stale_after_s: 900, sorts: ["name", "price", "listings", "observed", "grade", "level", "rarity", "type"], dirs: ["asc", "desc"], priced: ["current", "all"], days: [1, 7, 30], link: "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current", chests: CHESTS },
  };
}

const meta = (world, link) => ({ world, world_name: worldOf(world).name, world_region: worldOf(world).region, world_side: worldOf(world).side, fetched_ms: NOW, cached: false, age_s: 0, now_ms: NOW, delay_s: 300, stale_after_s: 900, data_source: null, link, warning: null });

function row(item, price, more) {
  return { item, name: `Test item ${item}`, grade: "Common", grade_rank: 1, category: "Equip", sub_category: null, tier: "t1", level: 10, price, listings: price == null ? null : 3, status: price == null ? null : "current", observed_ms: price == null ? null : NOW - 60_000, stale: false, market_kind: "items", currency: null, pool: null, chest_kinah: null, link: `https://a2-tracker.com/item/${item}`, known: false, app_name: null, app_grade: null, grade_class: "Common", ...more };
}

function listAnswer(ask, items) {
  const asked = { world: ask.world, page: ask.page || 1, sort: ask.sort || "name", dir: ask.dir || "asc", priced: ask.favourites ? "all" : ask.priced || "current", favourites: !!ask.favourites, q: ask.q || null, grade: ask.grade || null, category: ask.category || null, tier: ask.tier || null, minlevel: ask.minlevel ?? null, maxlevel: ask.maxlevel ?? null };
  const rows = items || [row(100000001, 1200), row(100000002, 800)];
  return { ...meta(ask.world, "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current"), asked, total: rows.length, page: asked.page, pages: 3, per_page: 50, items: rows, facets: { grades: ["Common", "Rare"], categories: ["Equip"], tiers: ["t1"] }, market_available: true, pool: { id: "1300", label: "Made-up pool", servers: 10, min_servers: 3 } };
}

// The Kina chests' list (made-up asks: 171.00, 175.00 and 175.00 a million Kina).
function chestsAnswer(ask, prices) {
  const [a, b, c] = prices || [1710, 350, 70];
  const chest = (i, price, kinah) => row(i, price, { name: `Made-up chest ${i}`, category: "Kina chest", market_kind: "kina-chests", chest_kinah: kinah });
  const rows = [chest(516130001, a, 10_000_000), chest(516140001, b, 2_000_000), chest(516150001, c, 400_000)];
  return { ...listAnswer({ world: ask.world, page: 1, sort: "name", dir: "asc", priced: "all" }, rows), asked: { world: ask.world, page: 1, sort: "name", dir: "asc", priced: "all", favourites: false, chests: true }, link: "https://a2-tracker.com/kina-pricing", pages: 1, facets: null };
}

function worldsAnswer(item, world) {
  return { ...meta(world, `https://a2-tracker.com/item/${item}`), item, primary_price: 999, rows: WORLDS.map((w) => ({ world: w.id, name: w.name, region: w.region, faction: w.side, known: true, price: w.id === world ? 999 : 500, last_price: null, listings: 2, status: "current", observed_ms: NOW - 60_000, stale: false, market_kind: "items", yours: w.id === 1301, shown: w.id === world })), known: false, app_name: null, app_grade: null };
}

function historyAnswer(item, world, days) {
  return { ...meta(world, `https://a2-tracker.com/item/${item}`), item, days, points: [], hours: [], lowest: null, highest: null, first: null, last: null, since_ms: null, until_ms: null, available: true, availability: "observed", truncated: false, market_kind: "items", known: false, app_name: null, app_grade: null };
}

// A World Market board (made up, in the app's shape): the terms as the app sends them (rates
// in millionths, as given), 60 items: 57 with an ask on 5 of the pool's worlds (your ask 100
// to 156, the pool's median 1,000, the World Market's 2,000), one thin (1 world), one not on
// your world, one with no pool.
const TERMS = { opens_ms: null, opens_at: "2027-01-15", open: false, sales_tax: { ppm: 210_000, given: "0.21" }, registration_fee: { ppm: 40_000, given: "0.04" }, fee_rate: { ppm: 250_000, given: "0.25" }, server_fee_rate: { ppm: 100_000, given: "0.10" }, daily_listing_limit: 7, membership_required: true, scope: "made-up-scope" };
function boardRow(item, yours, wm, median, servers, more) {
  const seen = (price) => (price == null ? null : { price, listings: 2, observed_ms: NOW - 60_000 });
  return { item, name: `Made-up item ${item}`, grade: "Rare", grade_rank: 2, category: "Equip", sub_category: null, auction_category: null, max_stack: 1, market_kind: null, currency: null, yours: seen(yours), group: median == null ? null : { min: median - 100, min_server: "2503", median, max: median + 100, max_server: "1301", servers, listings: 5 }, region: null, global: null, world: seen(wm), link: `https://a2-tracker.com/item/${item}`, known: false, app_name: null, app_grade: null, grade_class: "Rare", ...more };
}
const BOARD_ROWS = () => [
  ...Array.from({ length: 57 }, (_, i) => boardRow(300000000 + i, 100 + i, 2000, 1000, 5)),
  boardRow(300000100, 500, null, 1000, 1, { name: "Thin item" }),
  boardRow(300000101, null, 900, 1000, 4, { name: "Not on my world" }),
  boardRow(300000102, 800, 700, null, null, { name: "No pool", category: "Usable", grade: "Legend", grade_class: "Legend" }),
];
function boardAnswer(world, rows, terms) {
  return { ...meta(world, "https://a2-tracker.com/world-market"), world_label: null, region_name: null, faction_name: null, pool_id: "9", pool_label: "Made-up pool", pool_worlds: [{ world: 1301, label: null, name: "Testworld" }, { world: 2503, label: null, name: "Otherworld" }], pool_servers: 2, terms: terms === undefined ? TERMS : terms, delayed: true, last_observed_ms: NOW, as_of_ms: NOW, total: rows.length, rows };
}

// The market drops feed (made up, in the app's shape): four drops and one sent twice, a chest's
// among them, one on a world the app doesn't know.
const AVAIL = NOW - 45_000;
const dealRow = (id, item, world, sent, more) => ({ id, identity_key: null, market_kind: "items", item, name: `Made-up drop ${item}`, grade: "Epic", price: 800, previous_price: 1000, reference_price: 1000, reference_label: "made-up 9-day average", drop_bp: 2000, sent_ms: sent, world, world_label: null, world_name: worldOf(world).name || null, world_market: false, currency: "Kinah", status: "available", availability_ms: AVAIL, link: `https://a2-tracker.com/item/${item}`, url_same: true, known: false, app_name: null, app_grade: null, grade_class: "Epic", ...more });
const DEALS = () => [
  dealRow("d1", 400000001, 1301, NOW - 60_000, { world_market: true }),
  dealRow("d2", 400000002, 2503, NOW - 30_000, { reference_label: "made-up previous ask", drop_bp: 2053, status: "unavailable" }),
  dealRow("d3", 516130001, 1301, NOW - 90_000, { market_kind: "kina-chests", currency: null, name: "Made-up chest", price: 1500, reference_price: 1900 }),
  dealRow("d4", 400000004, 9999, NOW - 120_000, { world_label: "Elsewhere", status: null, availability_ms: null }),
  dealRow("d1", 400000001, 1301, NOW - 10_000),
];
function dropsAnswer(args, deals) {
  const all = !!args.all;
  return { ...meta(all ? 0 : args.world, "https://a2-tracker.com/market-deals"), all, deals: deals || DEALS(), minimum_drop: "12", source: "made-up feed", as_of_ms: NOW, observation_times: false, period: { days: "7", since_ms: NOW - 7 * 86_400_000, until_ms: NOW, recorded_drops: 312, limit: 100, truncated: true, listed_since_ms: NOW - 30 * 86_400_000 }, delayed: true };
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
  // What the page put on the clipboard, in order.
  const copied = [];
  const frames = { asked: 0 };
  const state = { setup: setupAnswer(opts) };
  const respond = (cmd, args) => {
    const mine = opts.respond ? opts.respond(cmd, args, state) : undefined;
    if (mine !== undefined) return mine;
    switch (cmd) {
      case "market_setup":
        return JSON.parse(JSON.stringify(state.setup));
      case "market_prices":
        return args.ask.chests ? chestsAnswer(args.ask) : listAnswer(args.ask);
      case "market_item_prices":
        return worldsAnswer(args.item, args.world);
      case "market_item_history":
        return historyAnswer(args.item, args.world, args.days);
      case "market_board":
        return boardAnswer(args.world, BOARD_ROWS());
      case "market_drops":
        return dropsAnswer(args);
      case "set_market_world":
        return args.world;
      case "market_search":
        return [];
      case "set_market_pin": {
        const pins = state.setup.pins || [];
        state.setup.pins = args.on ? (pins.includes(args.item) ? pins : [...pins, args.item]) : pins.filter((i) => i !== args.item);
        return [...state.setup.pins];
      }
      case "set_market_alert": {
        const rest = (state.setup.alerts || []).filter((x) => x.item !== args.item);
        state.setup.alerts = args.below == null && args.above == null ? rest : [...rest, { item: args.item, below: args.below, above: args.above }];
        return JSON.parse(JSON.stringify(state.setup.alerts));
      }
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
    navigator: { clipboard: { writeText: async (text) => void copied.push(String(text)) } },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    CSS: { escape: (s) => String(s).replace(/["\\]/g, "\\$&") },
    ResizeObserver: class {
      observe() {}
    },
    // The window's width as media queries see it, when a check gives one (`o.media`: a
    // MediaQueryList's stand-in); none by default, as before.
    ...(opts.media ? { matchMedia: opts.media } : {}),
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
    copied,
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
    // An item's pin to the overlay's market pins widget, beside its star.
    pin: (item, rootId) => doc.getElementById(rootId).all().find((n) => n.dataset.pin === String(item)),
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
  // The whole period: a turn outwards is still the chart's (the page doesn't scroll under
  // it), and changes nothing: nothing drawn.
  assert.equal(p.$("i-zoom").hidden, true);
  assert.ok(p.$("i-read").textContent.includes("double-click or 0"), "the hint line says how to zoom and go back");
  assert.ok(p.$("i-read").textContent.includes("not the window"), "the hint line says the wheel is the chart's");
  assert.equal(wheel(100, 150).prevented, true);
  assert.deepEqual(view(), whole);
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
  // A double click: the whole period; a turn outwards then is still the chart's, changing nothing.
  chart.fire("dblclick", {});
  await p.tick(20);
  assert.deepEqual(view(), whole);
  const drawnBefore = p.frames.asked;
  assert.equal(wheel(100, 150).prevented, true);
  assert.deepEqual(view(), whole);
  assert.equal(p.frames.asked, drawnBefore, "nothing drawn");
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

await check("A pin (the overlay's market pins widget) beside each star asks nothing; an item's price alert is kept as typed, asking nothing.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  const n = p.priceCalls().length;
  const pin = p.pin(100000001, "p-rows");
  assert.ok(pin, "a row has a pin");
  assert.equal(pin.localName, "button");
  assert.equal(pin.getAttribute("aria-pressed"), "false");
  assert.equal(pin.getAttribute("aria-label"), "pin to the overlay: Test item 100000001");
  // Beside the row's star.
  const row = p.rows()[0].children;
  assert.equal(row.indexOf(p.star(100000001, "p-rows")) + 1, row.indexOf(pin));
  await p.click(pin);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_pin").map((c) => c.args), [{ item: 100000001, on: true }]);
  assert.equal(p.pin(100000001, "p-rows").getAttribute("aria-pressed"), "true");
  assert.equal(p.priceCalls().length, n, "a pin asks nothing");
  // Another window's change (the widget's settings): every pin follows.
  await p.emit("market-pins", { pins: [100000002], alerts: [], look: {} });
  assert.equal(p.pin(100000001, "p-rows").getAttribute("aria-pressed"), "false");
  assert.equal(p.pin(100000002, "p-rows").getAttribute("aria-pressed"), "true");
  // The item's view: a pin in its head too, and the alert's boxes.
  await p.click(p.main(0));
  const m = p.priceCalls().length;
  assert.ok(p.pin(100000001, "i-head"), "the item's head has a pin");
  assert.equal(p.$("i-alert-below").value, "");
  assert.ok(p.$("i-alert-said").textContent.includes("none set"), p.$("i-alert-said").textContent);
  p.$("i-alert-below").value = "1,250";
  await p.click(p.$("i-alert-set"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_alert").map((c) => c.args), [{ item: 100000001, below: 1250, above: null }]);
  assert.ok(p.$("i-alert-said").textContent.includes("at or below 1,250"), p.$("i-alert-said").textContent);
  // Not a price: said, nothing kept.
  p.$("i-alert-above").value = "lots";
  await p.click(p.$("i-alert-set"));
  assert.equal(p.calls.filter((c) => c.cmd === "set_market_alert").length, 1);
  assert.ok(p.$("i-alert-said").textContent.includes("whole number"), p.$("i-alert-said").textContent);
  await p.click(p.$("i-alert-clear"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_alert").map((c) => c.args)[1], { item: 100000001, below: null, above: null });
  assert.equal(p.$("i-alert-below").value, "");
  assert.equal(p.priceCalls().length, m, "an alert asks nothing");
});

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

await check("The wheel over the chart is the chart's, every turn: at the widest and the narrowest it does nothing, the window never scrolls under it.", async () => {
  const a = await charted((start, H) => ({ points: [{ at_ms: start + H, price: 1000, listings: 3 }, { at_ms: start + 5 * H, price: 1100, listings: 3 }] }));
  const wheel = (deltaY, more) => a.chart().fire("wheel", { deltaY, deltaX: 0, deltaMode: 0, clientX: 150, prevented: false, preventDefault() { this.prevented = true; }, ...more });
  const asked = a.p.priceCalls().length;
  const whole = a.p.run("({ ...C.whole })");
  // No page-wide wheel listener: off the chart, the window scrolls as it always does.
  assert.equal((a.p.ctx.document.on.wheel || []).length, 0, "the page itself doesn't take the wheel");
  assert.equal(a.p.run("typeof pageWheelAt"), "undefined");
  // The widest: outwards is taken, nothing changes, nothing drawn.
  assert.equal(wheel(100).prevented, true);
  assert.equal(wheel(100, { ctrlKey: true }).prevented, true, "with Ctrl too");
  assert.equal(wheel(0, { deltaX: 80 }).prevented, true, "sideways at the widest: nothing to move along");
  assert.deepEqual(a.p.run("({ ...C.view })"), whole);
  assert.equal(a.p.frames.asked, 0);
  // In, as far as it goes.
  for (let i = 0; i < 40; i++) assert.equal(wheel(-100).prevented, true);
  await a.p.tick(20);
  const span = a.p.run("C.view.to - C.view.from");
  assert.ok(Math.abs(span - 15 * 60_000) < 1, String(span));
  // The narrowest: inwards still taken, nothing changes, nothing drawn.
  const drawn = a.p.frames.asked;
  const at = a.p.run("({ ...C.view })");
  for (let i = 0; i < 5; i++) assert.equal(wheel(-100).prevented, true, "no narrower: still the chart's");
  await a.p.tick(20);
  assert.deepEqual(a.p.run("({ ...C.view })"), at);
  assert.equal(a.p.frames.asked, drawn, "nothing drawn");
  assert.equal(wheel(100).prevented, true, "outwards zooms out");
  await a.p.tick(20);
  assert.ok(a.p.run("C.view.to - C.view.from") > span);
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

// ---------------------------------------------------------------- [world market], [drops] and [kina]

const tabButton = (p, t) => p.ctx.document.querySelector(`[data-tab="${t}"]`);
const kinaRows = (p) => p.$("k-rows").children;
const boardRows = (p) => p.$("wm-rows").children;
const boardMain = (p, i) => boardRows(p)[i].children[2];
// A row's line one: the icon, the name, then the figures (line two, the last child, apart).
const boardCells = (p, i) => boardMain(p, i).children.filter((n) => !n.className.includes("mk-bsub")).map((n) => n.textContent);
const boardLine2 = (p, i) => boardMain(p, i).children.at(-1);
const hasClass = (n, c) => n.className.split(" ").includes(c);
const boardItems = (p) => [...boardRows(p)].map((r) => Number(r.children[0].dataset.star));
const dropRows = (p) => p.$("dr-rows").children;
const pick = async (p, id, value, event) => {
  const n = p.$(id);
  n.value = value;
  n.fire(event || "change");
  await p.flush();
};

await check("The keys 1 to 6 pick the six tabs in order.", async () => {
  const p = await page({ showing: false });
  for (const [k, t] of [["3", "worldmarket"], ["4", "drops"], ["5", "kina"], ["6", "trades"], ["2", "favourites"], ["1", "market"]]) {
    await p.key(k);
    assert.equal(p.run("tab"), t, `key ${k}`);
    assert.equal(tabButton(p, t).getAttribute("aria-selected"), "true");
  }
  for (const [id, n] of [["fav-tab", 2], ["wm-tab", 3], ["drops-tab", 4], ["kina-tab", 5]]) assert.ok(p.$(id).title.endsWith(`(${n})`), p.$(id).title);
  assert.ok(tabButton(p, "trades").title.endsWith("(6)"));
  // In a narrow window the longer names are shortened (each keeps its full name to be read).
  for (const [t, long, short] of [["favourites", "[favourites]", "[favs]"], ["worldmarket", "[world market]", "[w.market]"], ["trades", "[my trades]", "[trades]"]]) {
    const b = tabButton(p, t);
    assert.deepEqual(b.children.map((n) => [n.className, n.textContent]), [["tab-long", long], ["tab-short", short]]);
    assert.ok(b.getAttribute("aria-label"), t);
  }
});

await check("[kina] asks for the chests once, when opened (one request, by ID): not at load, not again within 5 minutes on switching back; ↻ and another world ask.", async () => {
  const p = await page();
  assert.equal(p.priceCalls().length, 0, "nothing at load");
  await p.click(p.$("kina-tab"));
  assert.deepEqual(p.priceCalls(), [{ cmd: "market_prices", args: { ask: { world: 1301, chests: true } } }]);
  assert.equal(p.$("kina").hidden, false);
  assert.equal(p.$("p-list").hidden, true);
  assert.equal(p.$("p-item").hidden, true);
  const rows = kinaRows(p);
  assert.equal(rows.length, 3);
  // 1,710 for 10,000,000 Kina: 171.00 a million, the cheapest; 350 for 2,000,000 and 70 for 400,000: 175.00, 2.3% more.
  assert.ok(rows[0].textContent.includes("171.00 per 1M Kina"), rows[0].textContent);
  assert.ok(rows[0].className.split(" ").includes("cheapest") && rows[0].textContent.includes("cheapest"));
  for (const r of [rows[1], rows[2]]) assert.ok(r.textContent.includes("175.00") && r.textContent.includes("+2.3% vs cheapest"), r.textContent);
  assert.ok(rows[0].textContent.includes("3 listings") && rows[0].textContent.includes("seen"), rows[0].textContent);
  assert.ok(!rows[0].all().some((n) => n.className.includes("mk-kpool")), "no pool line: none given");
  // The currency isn't assumed; how it's rounded is said.
  const note = p.$("k-note").textContent;
  assert.ok(note.includes("doesn't name the currency"), note);
  assert.ok(note.includes("rounded half up to a hundredth") && note.includes("tenth of a percent"), note);
  // The usual line, and A2-Tracker's own page for it.
  assert.ok(p.$("credit-said").textContent.includes("lowest asks, not sales") && p.$("credit-said").textContent.includes("5 min behind"));
  assert.equal(p.$("credit-link").textContent, "[A2-Tracker's Kina pricing ↗]");
  await p.click(p.$("credit-link"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "open_market_link").map((c) => c.args.url), ["https://a2-tracker.com/kina-pricing"]);
  // Away and back, in the 5 minutes: nothing asked.
  for (const k of ["1", "2", "6", "5"]) await p.key(k);
  assert.equal(p.priceCalls().filter((c) => c.args.ask && c.args.ask.chests).length, 1, "the held answer is under 5 minutes old");
  // Read over 5 minutes ago: opening the tab asks again.
  p.run("K.answer.fetched_ms -= 301_000");
  await p.key("1");
  await p.key("5");
  assert.equal(p.priceCalls().filter((c) => c.args.ask && c.args.ask.chests).length, 2);
  // ↻ asks (the app's kept answer within 5 minutes).
  assert.equal(p.$("k-again").hidden, false);
  await p.click(p.$("k-again"));
  assert.equal(p.priceCalls().filter((c) => c.args.ask && c.args.ask.chests).length, 3);
  // Another world picked here: its chests, once it settles; the other world's never shown as its.
  const world = p.$("world");
  world.value = "2503";
  world.fire("change");
  assert.equal(kinaRows(p).length, 0, "Testworld's chests aren't shown as Otherworld's");
  await p.tick(600);
  const asks = p.priceCalls().filter((c) => c.args.ask && c.args.ask.chests);
  assert.deepEqual(asks.map((c) => c.args.ask.world), [1301, 1301, 1301, 2503]);
  assert.equal(kinaRows(p).length, 3);
  assert.ok(p.priceCalls().every((c) => c.cmd === "market_prices" && c.args.ask.chests), "nothing else asked");
});

await check("[kina]: a stale ask is shown, marked and left out; no ask is no data; a pool is shown when given.", async () => {
  const stale = (item, price, kinah, more) => row(item, price, { name: `Made-up chest ${item}`, market_kind: "kina-chests", chest_kinah: kinah, ...more });
  const p = await page({
    respond: (cmd, args) =>
      cmd === "market_prices" && args.ask.chests
        ? { ...chestsAnswer(args.ask), items: [stale(516130001, 1, 10_000_000, { observed_ms: NOW - 20 * 60_000 }), stale(516140001, 350, 2_000_000, { pool: { median: 300, min: 250, max: 400, servers: 6 } }), stale(516150001, null, 400_000)] }
        : undefined,
  });
  await p.key("5");
  const rows = kinaRows(p);
  assert.ok(rows[0].className.split(" ").includes("stale") && rows[0].textContent.includes("stale: not compared"), rows[0].textContent);
  assert.ok(rows[0].textContent.includes("0.10"), "a stale ask is still shown");
  assert.ok(rows[1].textContent.includes("cheapest"), "the only fresh one");
  assert.ok(rows[1].textContent.includes("World Market pool, per 1M Kina: lowest 125.00 · median 150.00 · 6 servers"), rows[1].textContent);
  assert.ok(rows[2].textContent.includes("no data") && rows[2].textContent.includes("not compared"), rows[2].textContent);
  assert.ok(!rows[2].textContent.includes("0.00"), "no data is never 0");
});

await check("[kina]: an ask with no time it was seen: stale and left out, said so without a time.", async () => {
  const chest = (item, price, kinah, more) => row(item, price, { name: `Made-up chest ${item}`, market_kind: "kina-chests", chest_kinah: kinah, ...more });
  const p = await page({
    respond: (cmd, args) =>
      cmd === "market_prices" && args.ask.chests
        ? { ...chestsAnswer(args.ask), items: [chest(516130001, 1710, 10_000_000, { observed_ms: null }), chest(516140001, 350, 2_000_000), chest(516150001, 70, 400_000)] }
        : undefined,
  });
  await p.key("5");
  const r = kinaRows(p)[0];
  assert.ok(r.className.split(" ").includes("stale"), r.className);
  assert.ok(r.textContent.includes("not known when seen · stale: not known when it was seen, left out of the comparison"), r.textContent);
  assert.ok(!r.textContent.includes("seen over"), "no age it doesn't know");
});

await check("A Kina chest opened from a drop: its ask and its alert never said to be in Kina.", async () => {
  const p = await page({
    respond: (cmd, args) => (cmd === "market_item_prices" && args.item === 516130001 ? { ...worldsAnswer(args.item, args.world), rows: worldsAnswer(args.item, args.world).rows.map((r) => ({ ...r, market_kind: "kina-chests" })) } : undefined),
  });
  await p.key("4");
  const d3 = [...dropRows(p)].find((r) => r.textContent.includes("Made-up chest"));
  await p.click(d3.children[0].children[2]);
  const ask = p.$("i-ask").textContent;
  assert.ok(ask.includes("999") && !ask.includes("999 Kina"), ask);
  assert.ok(ask.includes("its asks aren't in Kina"), ask);
  // Its alert: in its own currency.
  p.$("i-alert-below").value = "1,000";
  await p.click(p.$("i-alert-set"));
  const said = p.$("i-alert-said").textContent;
  assert.ok(said.includes("at or below 1,000 (its own currency, not Kina)") && !said.includes("1,000 Kina"), said);
  assert.ok(p.$("i-alert-below").getAttribute("aria-label").includes("the chest's own currency (not Kina)"), p.$("i-alert-below").getAttribute("aria-label"));
  // Not a price: said without calling it Kina.
  p.$("i-alert-above").value = "lots";
  await p.click(p.$("i-alert-set"));
  assert.ok(p.$("i-alert-said").textContent.includes("in the chest's own currency, not Kina"), p.$("i-alert-said").textContent);
  // A chest whose every-world answer doesn't say what it is: the drop said so.
  const q = await page();
  await q.key("4");
  const n = q.calls.length;
  await q.click([...dropRows(q)].find((r) => r.textContent.includes("Made-up chest")).children[0].children[2]);
  assert.ok(q.calls.length > n);
  assert.ok(!q.$("i-ask").textContent.includes("999 Kina"), q.$("i-ask").textContent);
  // An item: in Kina, and the world the widget checks named.
  const r = await page();
  await r.click(r.button("p-empty", "[show the current asks]"));
  await r.click(r.main(0));
  assert.ok(r.$("i-ask").textContent.includes("999 Kina"), r.$("i-ask").textContent);
  r.$("i-alert-below").value = "900";
  r.$("i-alert-above").value = "500";
  await r.click(r.$("i-alert-set"));
  assert.ok(r.$("i-alert-said").textContent.includes("'at or below' must be under 'at or above'"), r.$("i-alert-said").textContent);
  assert.equal(r.calls.filter((c) => c.cmd === "set_market_alert").length, 0, "a band upside down isn't sent");
  r.$("i-alert-above").value = "";
  await r.click(r.$("i-alert-set"));
  assert.ok(r.$("i-alert-said").textContent.includes("at or below 900 Kina"), r.$("i-alert-said").textContent);
  assert.ok(r.$("i-alert-below").getAttribute("aria-label").endsWith("in Kina"), r.$("i-alert-below").getAttribute("aria-label"));
});

await check("[world market], [drops] and [kina] ask nothing while the window is hidden, nor with prices off (which each says, and how to turn them on).", async () => {
  // Opened last on one of them: nothing at load, nor when the window is shown.
  for (const t of ["kina", "worldmarket", "drops"]) {
    const q = await page({ stored: { "market-tab": t } });
    await q.emit("market-shown");
    assert.equal(q.run("tab"), t);
    assert.equal(q.priceCalls().length, 0, `${t}: nothing at load`);
  }
  const hidden = await page({ showing: false });
  for (const id of ["kina-tab", "wm-tab", "drops-tab"]) await hidden.click(hidden.$(id));
  await hidden.click(hidden.$("dr-again"));
  await hidden.click(hidden.$("wm-again"));
  assert.equal(hidden.priceCalls().length, 0);
  const off = await page({ prices: false });
  await off.click(off.$("kina-tab"));
  assert.equal(off.$("kina").hidden, true);
  assert.equal(off.$("prices-off").hidden, false);
  assert.ok(off.$("prices-off").textContent.includes("[kina]") && off.$("prices-off").textContent.includes("settings → general → market prices"), off.$("prices-off").textContent);
  for (const [id, name] of [["wm-tab", "[world market]"], ["drops-tab", "[drops]"]]) {
    await off.click(off.$(id));
    const said = off.$("prices-off").textContent;
    assert.ok(said.includes(name) && said.includes("nothing is asked") && said.includes("settings → general → market prices"), said);
    assert.equal(off.$("results-box").hidden, true);
    assert.equal(off.$("wm").hidden, true);
    assert.equal(off.$("drops").hidden, true);
  }
  await off.key("1");
  assert.equal(off.$("prices-off").textContent, "A2-Tracker's prices are off (settings → general → market prices)", "[market]'s own words, as before");
  assert.equal(off.$("results-box").hidden, false, "[market] with prices off: the app's own search");
  assert.equal(off.priceCalls().length, 0);
  // Turned off with the chests, the board and the drops held: they go.
  const p = await page();
  for (const k of ["3", "4", "5"]) await p.key(k);
  assert.equal(p.priceCalls().length, 3);
  p.state.setup = setupAnswer({ showing: true, prices: false });
  await p.emit("market-prices");
  assert.deepEqual([p.run("K.answer"), p.run("B.answer"), p.run("D.answer")], [null, null, null]);
  assert.equal(p.$("kina").hidden, true);
  await p.key("3");
  assert.equal(p.$("wm").hidden, true);
  assert.equal(p.priceCalls().length, 3);
});

await check("Switching between every tab asks nothing while what each holds is under 5 minutes old.", async () => {
  const p = await page();
  for (const k of ["3", "4", "5"]) await p.key(k);
  assert.deepEqual(p.priceCalls().map((c) => c.cmd), ["market_board", "market_drops", "market_prices"]);
  for (const k of ["1", "3", "4", "5", "6", "2", "4", "3", "5", "1", "3"]) await p.key(k);
  assert.equal(p.priceCalls().length, 3);
  assert.equal(boardRows(p).length, 50, "the board as it was");
});

await check("[world market] asks for the board once, when opened (one request, the world shown): not again within 5 minutes; ↻ and another world ask; sorting, filtering, searching, paging, the way and the basis ask nothing.", async () => {
  const p = await page();
  await p.key("3");
  assert.deepEqual(p.priceCalls(), [{ cmd: "market_board", args: { world: 1301 } }]);
  assert.equal(p.$("wm").hidden, false);
  assert.equal(p.$("p-list").hidden, true);
  assert.equal(p.$("tools").hidden, true, "[market]'s search isn't the board's");
  assert.equal(boardRows(p).length, 50);
  await p.click(p.button("wm-cols", "yours"));
  await p.click(p.$("wm-next"));
  await p.click(p.button("wm-dir", "[in]"));
  await pick(p, "wm-basis", "world");
  await pick(p, "wm-search", "thin", "input");
  await p.click(p.$("wm-filters-open"));
  await p.click(p.$("wm-mine"));
  await pick(p, "wm-least", "0");
  await pick(p, "wm-category", "Usable");
  await pick(p, "wm-grade", "Legend");
  await pick(p, "wm-profit", "100");
  await p.click(p.$("wm-clear"));
  assert.equal(p.priceCalls().length, 1, "nothing more asked");
  // Away and back within 5 minutes: nothing.
  for (const k of ["1", "2", "6", "3"]) await p.key(k);
  assert.equal(p.priceCalls().length, 1);
  // Read over 5 minutes ago: opening the tab asks again.
  p.run("B.answer.fetched_ms -= 301_000");
  await p.key("1");
  await p.key("3");
  assert.equal(p.priceCalls().length, 2);
  // ↻ asks (the app's kept answer within 5 minutes).
  await p.click(p.$("wm-again"));
  assert.equal(p.priceCalls().length, 3);
  // Another world: its board, once the pick settles; the other's never shown as its.
  await pick(p, "world", "2503");
  assert.equal(boardRows(p).length, 0, "Testworld's board isn't shown as Otherworld's");
  await p.tick(600);
  assert.deepEqual(p.priceCalls().map((c) => c.args.world), [1301, 1301, 1301, 2503]);
  assert.ok(p.priceCalls().every((c) => c.cmd === "market_board"), "nothing else asked");
  assert.equal(boardRows(p).length, 50);
});

await check("[world market]: the whole board in the page: sorted over every row (no data last both ways), 50 a page, each filter; the estimate both ways on the basis the terms give, with its switch; the terms as given; its links.", async () => {
  const p = await page();
  await p.key("3");
  // The line over it, short (one line): the pool, its worlds, the World Market not open, so by
  // the pool's median; in full words, with the pool's worlds, in its tooltip.
  assert.equal(p.$("wm-pool").textContent, "WM pool: Made-up pool · 2 worlds · WM not open yet · by pool median (auto)");
  const pool = p.$("wm-pool").title;
  assert.ok(pool.includes("World Market pool: Made-up pool · 2 worlds") && pool.includes("isn't open yet") && pool.includes("by the pool's median ask (auto)") && pool.includes("the pool's worlds: Testworld, Otherworld"), pool);
  // At least 3 of the pool's worlds with an ask (as it opens): 58 of the 60; the most profit
  // first: 1,000 × (1 − 0.25) − 100 = +650, 650.0% of 100.
  assert.equal(p.$("wm-pg-said").textContent, "page 1 of 2 · 58 items of 60");
  assert.deepEqual(boardCells(p, 0).slice(2), ["+650", "+650.0%", "100", "1,000", "2,000", "your world", "900", "lowest", "no data", "no data"]);
  assert.ok(boardCells(p, 0)[1].startsWith("Made-up item 300000000"), boardCells(p, 0)[1]);
  // The last page: the row with no estimate (no ask on your world) last.
  await p.click(p.$("wm-last"));
  assert.equal(boardRows(p).length, 8);
  assert.equal(boardItems(p).at(-1), 300000101);
  assert.deepEqual(boardCells(p, 7).slice(2, 5), ["no data", "no data", "no data"]);
  // The other way: over every row (not the page), the lowest first, no data still last.
  await p.click(p.button("wm-cols", "profit"));
  assert.equal(p.run("BV.page"), 1);
  assert.equal(boardItems(p)[0], 300000056);
  await p.click(p.$("wm-last"));
  assert.equal(boardItems(p).at(-1), 300000101);
  await p.click(p.$("wm-first"));
  await p.click(p.button("wm-cols", "profit"));
  // Each filter.
  await p.click(p.$("wm-filters-open"));
  assert.equal(p.$("wm-filters").hidden, false);
  await pick(p, "wm-least", "0");
  assert.equal(p.$("wm-pg-said").textContent, "page 1 of 2 · 60 items");
  await pick(p, "wm-category", "Usable");
  assert.deepEqual(boardItems(p), [300000102]);
  await pick(p, "wm-category", "");
  await pick(p, "wm-grade", "Legend");
  assert.deepEqual(boardItems(p), [300000102]);
  await pick(p, "wm-grade", "");
  await pick(p, "wm-search", "thin", "input");
  assert.deepEqual(boardItems(p), [300000100]);
  await pick(p, "wm-search", "", "input");
  await pick(p, "wm-profit", "600");
  assert.equal(p.$("wm-pg-said").textContent, "page 1 of 2 · 51 items of 60", "650 − i ≥ 600, and no estimate left out");
  await pick(p, "wm-profit", "lots");
  assert.ok(p.$("wm-warn").textContent.includes("profit: a whole number of Kina"), p.$("wm-warn").textContent);
  await pick(p, "wm-profit", "");
  await p.click(p.$("wm-mine"));
  assert.equal(p.$("wm-pg-said").textContent, "page 1 of 2 · 59 items of 60", "not listed on your world: left out");
  assert.equal(p.$("wm-filters-open").textContent, "[filters · 2]");
  await p.click(p.$("wm-clear"));
  assert.equal(p.$("wm-pg-said").textContent, "page 1 of 2 · 58 items of 60", "cleared: the least servers back to 3");
  // In: your ask × (1 − 0.10) − the pool's median: 156 × 0.9 − 1,000 = −859.6, −860 (−86.0%).
  await p.click(p.button("wm-dir", "[in]"));
  assert.equal(p.$("wm-dir").children[1].getAttribute("aria-selected"), "true");
  assert.equal(boardItems(p)[0], 300000056);
  assert.deepEqual(boardCells(p, 0).slice(2, 4), ["−860", "−86.0%"]);
  // By the World Market's own ask: 2,000 × 0.75 − 100 = +1,400.
  await p.click(p.button("wm-dir", "[out]"));
  await pick(p, "wm-basis", "world");
  // (The % column short from 1,000%; line two, what a screen reader reads, exact.)
  assert.deepEqual(boardCells(p, 0).slice(2, 4), ["+1,400", "+1400%"]);
  assert.equal(boardLine2(p, 0).children.find((n) => hasClass(n, "s-est")).textContent, "profit +1,400 (+1400.0%)");
  assert.ok(p.$("wm-pool").textContent.endsWith("by WM ask") && p.$("wm-pool").title.includes("by the World Market's own lowest ask") && !p.$("wm-pool").title.includes("(auto)"), p.$("wm-pool").title);
  // The note: an estimate from asks, its two formulas with the answer's fees, its rounding; the terms as given.
  const note = p.$("wm-note").textContent;
  for (const bit of ["an estimate from asks, not sales", "basis × (1 − 0.25) − your ask", "your ask × (1 − 0.10) − basis", "rounded half away from zero", "a listing can sell or change", "opens 2027-01-15", "fee 0.25 (25%)", "your world's fee 0.10 (10%)", "sales tax 0.21 (21%)", "registration fee 0.04 (4%)", "7 listings a day", "membership required", "scope: made-up-scope"]) assert.ok(note.includes(bit), bit);
  // A2-Tracker's World Market page, and each item's own.
  assert.equal(p.$("credit-link").textContent, "[A2-Tracker's World Market ↗]");
  assert.ok(p.$("credit-said").textContent.includes("A2-Tracker's World Market board") && p.$("credit-said").textContent.includes("not sales"));
  await p.click(p.$("credit-link"));
  await p.click(boardRows(p)[0].children[3].children[0]);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "open_market_link").map((c) => c.args.url), ["https://a2-tracker.com/world-market", `https://a2-tracker.com/item/${boardItems(p)[0]}`]);
  assert.equal(p.priceCalls().length, 1, "none of it asked anything");
});

await check("[world market] once the World Market is open: by its own ask (auto), with the switch to the median; no terms: no estimate.", async () => {
  const open = await page({ respond: (cmd, args) => (cmd === "market_board" ? boardAnswer(args.world, BOARD_ROWS(), { ...TERMS, open: true }) : undefined) });
  await open.key("3");
  assert.ok(open.$("wm-pool").textContent.includes("· WM open ·") && open.$("wm-pool").textContent.endsWith("by WM ask (auto)"), open.$("wm-pool").textContent);
  assert.ok(open.$("wm-pool").title.includes("the World Market is open") && open.$("wm-pool").title.includes("by the World Market's own lowest ask (auto)"), open.$("wm-pool").title);
  assert.deepEqual(boardCells(open, 0).slice(2, 4), ["+1,400", "+1400%"]);
  assert.deepEqual(open.$("wm-basis").options.map((o) => o.textContent), ["auto (WM ask)", "WM ask", "pool median"]);
  await pick(open, "wm-basis", "median");
  assert.deepEqual(boardCells(open, 0).slice(2, 4), ["+650", "+650.0%"]);
  const none = await page({ respond: (cmd, args) => (cmd === "market_board" ? boardAnswer(args.world, BOARD_ROWS(), null) : undefined) });
  await none.key("3");
  assert.deepEqual(boardCells(none, 0).slice(2, 4), ["no data", "no data"]);
  assert.ok(none.$("wm-note").textContent.includes("gives none, so no estimate is made"));
});

// Every node under a node, itself first.
const nodesIn = (n) => [n, ...n.children.flatMap(nodesIn)];
const boardAt = (p, item) => boardItems(p).indexOf(item);
const boardCell = (p, i, c) => nodesIn(boardMain(p, i)).find((n) => hasClass(n, c));

await check("[world market]: a stale ask (your world's or the World Market's, seen longer ago than the answer's stale time, or not known when) is marked as [market] marks one, still shown, counted and sorted; an estimate resting on one is in italics and says so; a fresh row has no mark.", async () => {
  const OLD = NOW - 20 * 60_000;
  const staleRows = () => {
    const r = BOARD_ROWS();
    const at = (item) => r.find((x) => x.item === item);
    at(300000000).yours.observed_ms = OLD; // the most profit: your ask stale
    at(300000001).world.observed_ms = OLD; // the World Market's ask stale
    at(300000002).world.observed_ms = null; // the World Market's ask: not known when seen
    return r;
  };
  const p = await page({ respond: (cmd, args) => (cmd === "market_board" ? boardAnswer(args.world, staleRows()) : undefined) });
  const fresh = await page();
  await p.key("3");
  await fresh.key("3");
  // Still shown, counted and sorted: the same rows, in the same order, the same figures (the
  // mark aside) and the same count as with every ask fresh, whatever the order or filter.
  const same = async (what) => {
    assert.deepEqual(boardItems(p), boardItems(fresh), what);
    assert.equal(p.$("wm-pg-said").textContent, fresh.$("wm-pg-said").textContent, what);
    for (let i = 0; i < boardRows(p).length; i++) assert.deepEqual(boardCells(p, i).map((t) => t.replace("!", "")), boardCells(fresh, i), `${what}: row ${i}`);
  };
  await same("by profit");
  for (const q of [p, fresh]) await q.click(q.button("wm-cols", "yours"));
  await same("by your ask");
  for (const q of [p, fresh]) await q.click(q.button("wm-cols", "yours"));
  await same("by your ask, the other way");
  for (const q of [p, fresh]) await q.click(q.button("wm-cols", "profit"));
  for (const q of [p, fresh]) {
    await q.click(q.$("wm-filters-open"));
    await pick(q, "wm-profit", "640");
  }
  await same("profit at least 640");
  assert.equal(p.$("wm-pg-said").textContent, "page 1 of 1 · 11 items of 60", "the stale row still counts: 650 − i ≥ 640");
  for (const q of [p, fresh]) await pick(q, "wm-profit", "");
  // Your ask stale: marked (the warning colour's class and "!", as [market]'s rows; the "!" in
  // a place of its own after the figure, so a cut figure can't take it), the estimate resting
  // on it in italics, "from a stale ask" on line two after the estimate, said in the tooltip.
  // Line two says why in words (a screen reader doesn't say "!"): it's what a screen reader
  // reads, the columns hidden from it.
  let i = boardAt(p, 300000000);
  const yours = boardCell(p, i, "c-yours");
  assert.ok(hasClass(yours, "stale") && yours.textContent === "100!", yours.className);
  assert.deepEqual(yours.children.map((n) => n.className), ["mk-fig", "mk-stale-mark"]);
  for (const n of boardMain(p, i).children.slice(2, -1)) assert.equal(n.getAttribute("aria-hidden"), "true", `${n.className}: hidden from a screen reader`);
  assert.equal(boardLine2(p, i).getAttribute("aria-hidden"), null, "line two read");
  assert.ok(hasClass(boardCell(p, i, "c-profit"), "on-stale") && hasClass(boardCell(p, i, "c-pct"), "on-stale") && hasClass(boardRows(p)[i], "on-stale"));
  const line2 = boardLine2(p, i);
  assert.equal(line2.children[0].textContent, "profit +650 (+650.0%)");
  assert.ok(hasClass(line2.children[1], "s-stale") && hasClass(line2.children[1], "stale") && line2.children[1].textContent === "from a stale ask", line2.children[1].textContent);
  assert.ok(hasClass(boardCell(p, i, "s-yours"), "stale"));
  assert.equal(boardCell(p, i, "s-yours").textContent, "yours 100! (stale: seen 20 min ago)");
  let title = boardMain(p, i).title;
  assert.ok(/your world's lowest ask: 100 \(2 listings\) · seen .+ · stale: seen over 15 minutes ago/.test(title), title);
  assert.ok(title.includes(": from asks, not sales · from a stale ask"), title);
  // The World Market's ask stale, the estimate by the pool's median (it isn't open): the ask
  // marked, the estimate not; the one not known when seen, said so.
  i = boardAt(p, 300000001);
  assert.ok(hasClass(boardCell(p, i, "c-wm"), "stale") && boardCell(p, i, "c-wm").textContent === "2,000!");
  assert.ok(hasClass(boardCell(p, i, "s-wm"), "stale"));
  assert.equal(boardCell(p, i, "s-wm").textContent, "WM 2,000! (stale: seen 20 min ago)");
  assert.ok(!hasClass(boardCell(p, i, "c-profit"), "on-stale") && !boardCell(p, i, "s-stale") && !hasClass(boardRows(p)[i], "on-stale"));
  assert.ok(/the World Market's own lowest ask: 2,000 \(2 listings\) · seen .+ · stale: seen over 15 minutes ago/.test(boardMain(p, i).title), boardMain(p, i).title);
  i = boardAt(p, 300000002);
  assert.ok(hasClass(boardCell(p, i, "c-wm"), "stale"));
  assert.equal(boardCell(p, i, "s-wm").textContent, "WM 2,000! (stale: not known when seen)");
  assert.ok(boardMain(p, i).title.includes("the World Market's own lowest ask: 2,000 (2 listings) · stale: not known when it was seen"), boardMain(p, i).title);
  // A fresh row: no mark anywhere, nothing said.
  i = boardAt(p, 300000003);
  assert.ok(!nodesIn(boardRows(p)[i]).some((n) => ["stale", "on-stale", "mk-stale-mark", "s-stale"].some((c) => hasClass(n, c))), "a fresh row unmarked");
  assert.ok(!boardMain(p, i).title.includes("stale") && !boardLine2(p, i).textContent.includes("stale"), boardMain(p, i).title);
  // By the World Market's own ask: the estimates resting on its stale asks are in italics too.
  await pick(p, "wm-basis", "world");
  for (const item of [300000000, 300000001, 300000002]) {
    i = boardAt(p, item);
    assert.ok(hasClass(boardCell(p, i, "c-profit"), "on-stale") && boardLine2(p, i).children[1].textContent === "from a stale ask", `item ${item}`);
  }
  assert.ok(!hasClass(boardCell(p, boardAt(p, 300000003), "c-profit"), "on-stale"));
  // The note under the table says what the mark means (both kinds of stale), in the answer's
  // own stale time.
  assert.ok(p.$("wm-note").textContent.includes("“!”: a stale ask (seen over 15 minutes ago, or not known when it was seen), still shown and counted; an estimate from one is in italics"), p.$("wm-note").textContent);
  assert.ok(!fresh.$("wm-rows").textContent.includes("!"), "no mark on a board with every ask fresh");
});

await check("[world market]: stale by the answer's own stale time, not a fixed one.", async () => {
  const rows = () => {
    const r = BOARD_ROWS();
    r[0].yours.observed_ms = NOW - 10 * 60_000;
    return r;
  };
  const five = await page({ respond: (cmd, args) => (cmd === "market_board" ? { ...boardAnswer(args.world, rows()), stale_after_s: 300 } : undefined) });
  await five.key("3");
  const i = boardAt(five, 300000000);
  assert.ok(hasClass(boardCell(five, i, "c-yours"), "stale") && boardMain(five, i).title.includes("stale: seen over 5 minutes ago"), boardMain(five, i).title);
  assert.ok(five.$("wm-note").textContent.includes("seen over 5 minutes ago"));
  const fifteen = await page({ respond: (cmd, args) => (cmd === "market_board" ? boardAnswer(args.world, rows()) : undefined) });
  await fifteen.key("3");
  assert.ok(!hasClass(boardCell(fifteen, boardAt(fifteen, 300000000), "c-yours"), "stale"), "10 minutes: fresh by 15");
  // A stale time that isn't whole minutes (a2tracker.rs keeps it to 60 s to a day, not to
  // minutes), or one minute: the words say it as given, the plural right.
  for (const [after, words] of [
    [90, "1 minute 30 seconds"],
    [60, "1 minute"],
  ]) {
    const q = await page({
      respond: (cmd, args) => {
        if (cmd !== "market_board") return undefined;
        const r = BOARD_ROWS();
        r[0].yours.observed_ms = NOW - 100_000;
        return { ...boardAnswer(args.world, r), stale_after_s: after };
      },
    });
    await q.key("3");
    const j = boardAt(q, 300000000);
    assert.ok(hasClass(boardCell(q, j, "c-yours"), "stale"), `100 s old, stale by ${after} s`);
    assert.ok(boardMain(q, j).title.includes(`stale: seen over ${words} ago`), boardMain(q, j).title);
    assert.ok(q.$("wm-note").textContent.includes(`(seen over ${words} ago, or not known when it was seen)`), q.$("wm-note").textContent);
    assert.ok(!/\b1 minutes\b|\bover 2 minutes\b/.test(q.$("wm-note").textContent + boardMain(q, j).title), "no rounded or ungrammatical minutes");
    assert.equal(boardCell(q, j, "s-yours").textContent, "yours 100! (stale: seen 1 min ago)");
  }
});

await check("[world market]: big figures fit their narrow columns: short from a million (\"12.3M\"), the stale \"!\" after it in a place of its own; line two (what a screen reader reads, whole on focus) and the tooltip exact.", async () => {
  const rows = () => {
    const r = BOARD_ROWS();
    // Your ask 12,345,678 seen 20 minutes ago, the pool's median 20,000,000: 20,000,000 × 0.75
    // − 12,345,678 = +2,654,322, 21.5% of it.
    r.push(boardRow(300000200, 12_345_678, 30_000_000, 20_000_000, 5, { name: "Big item" }));
    r.at(-1).yours.observed_ms = NOW - 20 * 60_000;
    // Hundreds of millions: 999,999,999 × 0.75 − 123,456,789 = +626,543,210 (rounded).
    r.push(boardRow(300000201, 123_456_789, 1_500_000_000, 999_999_999, 5, { name: "Huge item" }));
    return r;
  };
  const p = await page({ respond: (cmd, args) => (cmd === "market_board" ? boardAnswer(args.world, rows()) : undefined) });
  await p.key("3");
  let i = boardAt(p, 300000200);
  assert.deepEqual(boardCells(p, i).slice(2, 6), ["+2.65M", "+21.5%", "12.3M!", "20M"]);
  assert.deepEqual(boardCell(p, i, "c-yours").children.map((n) => [n.className, n.textContent]), [["mk-fig", "12.3M"], ["mk-stale-mark", "!"]]);
  assert.equal(boardCell(p, i, "s-est").textContent, "profit +2,654,322 (+21.5%)");
  assert.equal(boardCell(p, i, "s-yours").textContent, "yours 12,345,678! (stale: seen 20 min ago)");
  assert.equal(boardCell(p, i, "s-med").textContent, "pool med. 20,000,000");
  assert.equal(boardCell(p, i, "s-wm").textContent, "WM 30,000,000");
  const title = boardMain(p, i).title;
  assert.ok(title.includes("your world's lowest ask: 12,345,678") && title.includes("+2,654,322 (+21.5%)"), title);
  i = boardAt(p, 300000201);
  assert.deepEqual(boardCells(p, i).slice(2, 7), ["+627M", "+507.5%", "123M", "1B", "1.5B"]);
  assert.equal(boardCell(p, i, "s-est").textContent, "profit +626,543,210 (+507.5%)");
  // No column's figure is longer than the widest of the small ones ("−999,999", "+999.9%").
  for (let j = 0; j < boardRows(p).length; j++) {
    for (const c of ["c-profit", "c-pct", "c-yours", "c-med", "c-wm", "c-low", "c-region", "c-global"]) {
      const t = boardCell(p, j, c).children[0].textContent;
      assert.ok(t.length <= 8 || t === "no data", `${c}: ${t}`);
    }
  }
});

await check("[world market]: under 500 px the basis picker's choices are short (\"auto\", \"WM ask\", \"median\"; the line over the board names the basis in full); redone when the window crosses 500 px, asking nothing.", async () => {
  let narrow = true;
  let changed = null;
  const media = (q) => {
    assert.equal(q, "(max-width: 499px)");
    return {
      get matches() {
        return narrow;
      },
      addEventListener: (type, fn) => {
        assert.equal(type, "change");
        changed = fn;
      },
    };
  };
  const p = await page({ media });
  await p.key("3");
  const said = () => p.$("wm-basis").options.map((o) => o.textContent);
  assert.deepEqual(said(), ["auto", "WM ask", "median"]);
  assert.ok(p.$("wm-pool").textContent.endsWith("by pool median (auto)"));
  assert.ok(p.$("wm-basis").title.includes("(now: the pool's median)"), p.$("wm-basis").title);
  await pick(p, "wm-basis", "world");
  const asked = p.priceCalls().length;
  narrow = false;
  changed();
  assert.deepEqual(said(), ["auto (pool median)", "WM ask", "pool median"]);
  assert.equal(p.$("wm-basis").value, "world", "the choice kept");
  narrow = true;
  changed();
  assert.deepEqual(said(), ["auto", "WM ask", "median"]);
  assert.equal(p.priceCalls().length, asked, "nothing asked");
  // Without media queries (as the other checks run): the full words.
  const q = await page();
  await q.key("3");
  assert.deepEqual(q.$("wm-basis").options.map((o) => o.textContent), ["auto (pool median)", "WM ask", "pool median"]);
});

// Enough of CSS to read market.css's rules: each rule's selectors and body, with the window
// widths its @media gives (other at-rules' blocks skipped).
function cssRules(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const blockEnd = (open) => {
    let depth = 1;
    let j = open + 1;
    while (depth) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") depth--;
      j++;
    }
    return j;
  };
  const walk = (from, to, media) => {
    let i = from;
    while (i < to) {
      const open = src.indexOf("{", i);
      if (open < 0 || open >= to) break;
      const head = src.slice(i, open).trim();
      if (head.startsWith("@")) {
        const end = blockEnd(open);
        if (head.startsWith("@media")) {
          const min = /min-width:\s*(\d+)px/.exec(head);
          const max = /max-width:\s*(\d+)px/.exec(head);
          walk(open + 1, end - 1, { min: min ? Number(min[1]) : 0, max: max ? Number(max[1]) : Infinity });
        }
        i = end;
      } else {
        const close = src.indexOf("}", open);
        // The selectors: split at the commas outside brackets (":has(a, b)" is one).
        const selectors = [""];
        let depth = 0;
        for (const ch of head) {
          if (ch === "," && !depth) selectors.push("");
          else {
            depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
            selectors[selectors.length - 1] += ch;
          }
        }
        out.push({ selectors: selectors.map((s) => s.trim().replace(/\s+/g, " ")), body: src.slice(open + 1, close), media });
        i = close + 1;
      }
    }
  };
  walk(0, src.length, { min: 0, max: Infinity });
  return out;
}

await check("[world market]'s rows are two lines: line one the star, the pin, the icon, the name (its column takes what the others leave: no fixed width), the columns, the links; line two the figures with no column, on one line cut at its end. At each width every figure is shown once, a column or on line two; at 560 px the estimate, its percentage, your ask and the pool's median are columns, at 420 px the estimate and its percentage.", async () => {
  const p = await page();
  await p.key("3");
  const FIGS = ["profit", "pct", "yours", "med", "wm", "cheaper", "low", "place", "region", "global"];
  // Line two: every figure (the estimate, profit and %, as one), in order.
  const LINE2 = ["est", "yours", "med", "wm", "cheaper", "low", "place", "region", "global"];
  const line2Of = (k) => (k === "profit" || k === "pct" ? "est" : k);
  assert.ok(boardRows(p).length > 0);
  for (const li of boardRows(p)) {
    assert.deepEqual(li.children.map((n) => n.className.split(" ")[0]), ["mk-star", "mk-pin", "mk-prow-main", "mk-acts"]);
    const kids = li.children[2].children;
    assert.ok(hasClass(kids[0], "icon") && hasClass(kids[1], "c-name"), "the icon, then the name");
    assert.deepEqual(kids.slice(2, -1).map((n) => n.className.split(" ")[0]), FIGS.map((k) => `c-${k}`), "then the figures");
    for (const n of kids.slice(2, -1)) assert.equal(n.children[0].className, "mk-fig", "each figure in a place of its own (the stale mark after it)");
    assert.ok(hasClass(kids.at(-1), "mk-bsub") && kids.filter((n) => hasClass(n, "mk-bsub")).length === 1, "then line two, once");
    assert.deepEqual(kids.at(-1).children.map((n) => n.className.split(" ")[0]), LINE2.map((k) => `s-${k}`), "line two: every figure, in order");
    assert.ok(!kids.at(-1).textContent.includes("\n"));
  }
  const rules = cssRules(read("market.css"));
  const at = (w) => rules.filter((r) => r.media.min <= w && w <= r.media.max);
  const decl = (r, prop) => {
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(r.body);
    return m ? m[1].trim() : null;
  };
  // The last rule at a width naming the selector (as written) with the property: its value.
  const value = (w, selector, prop) => at(w).filter((r) => r.selectors.includes(selector) && decl(r, prop) != null).map((r) => decl(r, prop)).at(-1) ?? null;
  const shown = (w, selector) => value(w, selector, "display") !== "none";
  // Hidden but read (as a screen reader still reads it): out of the line, a pixel, clipped;
  // never display: none.
  const HIDDEN_READ = [["position", "absolute"], ["width", "1px"], ["height", "1px"], ["overflow", "hidden"], ["clip-path", "inset(50%)"]];
  const hiddenRead = (w, selector) => {
    if (value(w, selector, "position") !== "absolute") return false;
    for (const [prop, v] of HIDDEN_READ) assert.equal(value(w, selector, prop), v, `${selector} at ${w} px: ${prop}`);
    assert.ok(shown(w, selector), `${selector} at ${w} px: still read`);
    return true;
  };
  // Line two: one line, cut with an ellipsis, under the name and the columns; whole on focus,
  // every figure shown, "·" between, and the name whole too.
  const sub = rules.find((r) => r.selectors.includes(".mk-bsub") && r.media.min === 0 && r.media.max === Infinity);
  for (const [prop, v] of [["white-space", "nowrap"], ["overflow", "hidden"], ["text-overflow", "ellipsis"], ["grid-row", "2"], ["grid-column", "2 / -1"], ["position", "relative"]]) assert.equal(decl(sub, prop), v, prop);
  for (const w of [420, 560, 700, 1100]) {
    const F = ".mk-brow .mk-prow-main:focus-visible";
    for (const [prop, v] of [["white-space", "normal"], ["position", "relative"], ["width", "auto"], ["height", "auto"], ["clip-path", "none"]]) assert.equal(value(w, `${F} .mk-bsub`, prop), v, `focus at ${w} px: line two ${prop}`);
    for (const [prop, v] of [["position", "static"], ["width", "auto"], ["height", "auto"], ["overflow", "visible"], ["clip-path", "none"]]) assert.equal(value(w, `${F} .mk-bsub > span`, prop), v, `focus at ${w} px: a figure's ${prop}`);
    assert.equal(value(w, `${F} .mk-bsub > span + span::before`, "content"), '" · "');
    assert.equal(value(w, `${F} .mk-name`, "white-space"), "normal", `focus at ${w} px: the name whole`);
  }
  // The name: never a fixed width (its column is what's left).
  for (const r of rules.filter((r) => r.selectors.some((s) => /mk-(brow|board)/.test(s) && /c-name|mk-name/.test(s)))) assert.equal(decl(r, "width") ?? decl(r, "max-width"), null, r.selectors.join(", "));
  // A column's cell: the figure cut only at its own end, the stale mark in a place of its own.
  for (const [prop, v] of [["min-width", "0"], ["overflow", "hidden"], ["text-overflow", "ellipsis"]]) assert.equal(value(560, ".mk-brow .mk-fig", prop), v, `the figure: ${prop}`);
  assert.equal(value(560, ".mk-brow .mk-stale-mark", "flex"), "none", "the mark never shrinks");
  // An estimate from a stale ask: readable (no opacity), in italics, in the muted colour.
  assert.equal(value(560, ".c-profit.on-stale", "opacity"), null);
  assert.equal(value(560, ".c-profit.on-stale", "font-style"), "italic");
  assert.equal(value(560, ".c-profit.on-stale", "color"), "var(--muted)");
  for (const [w, want] of [[420, ["profit", "pct"]], [560, ["profit", "pct", "yours", "med"]], [700, ["profit", "pct", "yours", "med", "wm", "cheaper"]], [1100, FIGS]]) {
    const cols = FIGS.filter((k) => shown(w, `.c-${k}`));
    assert.deepEqual(cols, want, `columns at ${w} px`);
    for (const k of cols) assert.equal(value(w, `.c-${k}`, "display"), "flex", `the cell of ${k} at ${w} px`);
    for (const k of FIGS) assert.equal(shown(w, `.h-${k}`), shown(w, `.c-${k}`), `the head of ${k} at ${w} px`);
    // Every figure on line two: those with a column hidden but read, the rest shown.
    const below = LINE2.filter((k) => !hiddenRead(w, `.mk-bsub .s-${k}`));
    for (const k of FIGS) assert.equal(cols.includes(k) + below.includes(line2Of(k)), 1, `${k} shown once at ${w} px`);
    // The figures' tracks: the icon, the name's (what's left), one for each column.
    const tracks = value(w, ".mk-board", "--pcols").replace(/minmax\([^)]*\)/g, (m) => m.replace(/\s/g, "")).split(/\s+/);
    assert.equal(tracks[1], "minmax(0,1fr)", `the name's track at ${w} px`);
    assert.equal(tracks.length, 2 + cols.length, `tracks at ${w} px`);
    // The estimate first and never shown, so the second figure is the first that can show:
    // no "·" before it. Those with a column come next, so the first one shown past them is the
    // one without a "·".
    assert.equal(value(w, ".mk-bsub > .s-est + span::before", "content"), "none", `no "·" before the second at ${w} px`);
    const hiddenFirst = LINE2.filter((k) => !below.includes(k));
    assert.deepEqual(LINE2.slice(0, hiddenFirst.length), hiddenFirst, `line two's hidden figures first at ${w} px`);
    if (below.length && hiddenFirst.length > 1) assert.equal(value(w, `.mk-bsub > .s-est + .s-${hiddenFirst[1]} ~ .s-${below[0]}::before`, "content"), "none", `no "·" before the first shown at ${w} px`);
  }
  // At 1040 px and wider, line two shows only for the stale note or a chest's (else hidden but
  // read).
  assert.ok(hiddenRead(1100, ".mk-bsub:not(:has(.s-chest, .s-stale))"));
  assert.ok(!hiddenRead(700, ".mk-bsub:not(:has(.s-chest, .s-stale))"));
});

await check("[world market]: an item opened is the same item view (its world's ask the board's); back returns to the board as it was, asking nothing; Esc too; a star asks nothing.", async () => {
  const p = await page();
  await p.key("3");
  await p.click(p.$("wm-next"));
  await p.click(boardMain(p, 0));
  assert.equal(p.run("P.view"), "item");
  assert.equal(p.$("wm").hidden, true);
  assert.equal(p.$("p-item").hidden, false);
  assert.equal(p.$("i-back").textContent, "[← world market]");
  const item = p.run("P.item.item");
  assert.deepEqual(p.priceCalls().slice(1).map((c) => [c.cmd, c.args.item, c.args.world]), [["market_item_prices", item, 1301], ["market_item_history", item, 1301]]);
  assert.equal(p.$("credit-link").textContent, "[this item on A2-Tracker ↗]");
  const n = p.priceCalls().length;
  await p.click(p.$("i-back"));
  assert.equal(p.run("tab"), "worldmarket");
  assert.equal(p.$("wm").hidden, false);
  assert.equal(p.run("BV.page"), 2, "the page it was on");
  assert.equal(p.priceCalls().length, n, "nothing asked");
  await p.click(boardMain(p, 1));
  await p.key("Escape");
  assert.equal(p.run("P.view"), "list");
  assert.equal(p.$("wm").hidden, false);
  // A star here: nothing asked of A2-Tracker.
  const m = p.priceCalls().length;
  await p.click(boardRows(p)[0].children[0]);
  assert.equal(p.calls.filter((c) => c.cmd === "set_market_favourite").length, 1);
  assert.equal(p.priceCalls().length, m);
  // [market]'s list and its view are its own: [market] opens as it was.
  await p.key("1");
  assert.equal(p.run("P.view"), "list");
  assert.equal(p.$("p-list").hidden, false);
  assert.equal(p.$("wm").hidden, true);
});

await check("[drops] asks for the feed once, when opened (every world, as it opens): not again within 5 minutes; the pick (every world or the world shown), ↻, and another world (on the world shown) ask.", async () => {
  const p = await page();
  await p.key("4");
  assert.deepEqual(p.priceCalls(), [{ cmd: "market_drops", args: { all: true } }]);
  assert.equal(p.$("drops").hidden, false);
  assert.deepEqual(p.$("dr-pick").options.map((o) => [o.value, o.textContent]), [["all", "all worlds"], ["world", "Testworld"]]);
  await pick(p, "dr-pick", "world");
  assert.deepEqual(p.priceCalls().at(-1).args, { world: 1301 });
  for (const k of ["1", "2", "3", "4"]) await p.key(k);
  assert.equal(p.priceCalls().filter((c) => c.cmd === "market_drops").length, 2, "the held answer is under 5 minutes old");
  // The world shown changed: its drops.
  await pick(p, "world", "2503");
  assert.equal(dropRows(p).length, 0, "Testworld's drops aren't shown as Otherworld's");
  await p.tick(600);
  assert.deepEqual(p.priceCalls().at(-1).args, { world: 2503 });
  await pick(p, "dr-pick", "all");
  assert.deepEqual(p.priceCalls().at(-1).args, { all: true });
  await p.click(p.$("dr-again"));
  const drops = p.priceCalls().filter((c) => c.cmd === "market_drops");
  assert.equal(drops.length, 5);
  // On every world, another world asks nothing.
  await pick(p, "world", "1301");
  await p.tick(600);
  assert.equal(p.priceCalls().filter((c) => c.cmd === "market_drops").length, 5);
  // Read over 5 minutes ago: opening the tab asks again.
  p.run("D.answer.fetched_ms -= 301_000");
  await p.key("1");
  await p.key("4");
  assert.equal(p.priceCalls().filter((c) => c.cmd === "market_drops").length, 6);
  assert.ok(p.priceCalls().every((c) => c.cmd === "market_drops" || c.cmd === "market_board"));
});

await check("[drops]: newest first, each once; the drop, the ask and the reference named as the feed names it; availability as of the feed's time; the alert's time said to be that; the period as given; a chest's figures never said to be in Kina; links; a row opens its item on its own world.", async () => {
  const p = await page();
  await p.key("4");
  const rows = dropRows(p);
  assert.deepEqual([...rows].map((r) => r.children[0].children[2].dataset.focus), ["drow:d2", "drow:d1", "drow:d3", "drow:d4"], "the newest first; d1 once");
  const [d2, d1, d3, d4] = rows;
  const at = (ms) => p.run(`dateAndTime(${ms})`);
  assert.ok(d2.textContent.includes("Made-up drop 400000002") && d2.textContent.includes("Otherworld") && d2.textContent.includes("−20.53%"), d2.textContent);
  assert.ok(d2.textContent.includes("ask 800 Kinah · made-up previous ask 1,000 Kinah"), d2.textContent);
  assert.ok(d2.textContent.includes(`unavailable as of ${at(AVAIL)}, may have changed since`), d2.textContent);
  assert.ok(d2.textContent.includes(`alert sent ${at(NOW - 30_000)}`), d2.textContent);
  assert.ok(d1.textContent.includes("ask 800 Kinah · made-up 9-day average 1,000 Kinah") && d1.textContent.includes("−20.00%"), d1.textContent);
  assert.ok(d1.textContent.includes("World Market"), "a drop on the World Market says so");
  // A chest's: its own market, never in Kina (nor in the currency the feed gives items).
  assert.ok(d3.className.split(" ").includes("chest") && d3.textContent.includes("Kina chest: not in Kina"), d3.textContent);
  // ...first on its line, which a narrow window cuts at the end.
  const d3sub = d3.all().find((n) => String(n.className).split(" ").includes("mk-sub"));
  assert.ok(d3sub && d3sub.textContent.startsWith("Kina chest: not in Kina · "), d3sub && d3sub.textContent);
  assert.ok(d3.textContent.includes("ask 1,500 · made-up 9-day average 1,900") && !d3.textContent.includes("Kinah ·") && !d3.textContent.includes("1,500 Kinah"), d3.textContent);
  // A world the app doesn't know: only its link.
  assert.ok(d4.textContent.includes("Elsewhere") && d4.textContent.includes("availability: not given"), d4.textContent);
  assert.equal(d4.children[0].children[2].disabled, true);
  // Over them: the threshold and the period as given, the delay; what they are.
  const head = p.$("dr-head").textContent;
  for (const bit of ["drops of at least 12% (the feed's own threshold)", `the last 7 days, since ${at(NOW - 7 * 86_400_000)}, until ${at(NOW)}`, "312 recorded", "the newest 100 sent (cut short of those recorded)", `listings tracked since ${at(NOW - 30 * 86_400_000)}`, "A2-Tracker's delay: 5 min (delayed)"]) assert.ok(head.includes(bit), `${bit} in ${head}`);
  assert.equal(p.$("dr-honest").hidden, false);
  assert.ok(p.$("dr-honest").textContent.includes("asks, not sales") && p.$("dr-honest").textContent.includes("can sell or change before you get there") && p.$("dr-honest").textContent.includes("when the alert was sent, not when the ask was seen"));
  // A2-Tracker's market deals page, and each row's item page.
  assert.equal(p.$("credit-link").textContent, "[A2-Tracker's market deals ↗]");
  assert.ok(p.$("credit-said").textContent.includes("market drops feed") && p.$("credit-said").textContent.includes("asks, not sales"));
  await p.click(p.$("credit-link"));
  await p.click(d4.children[0].children[3].children[0]);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "open_market_link").map((c) => c.args.url), ["https://a2-tracker.com/market-deals", "https://a2-tracker.com/item/400000004"]);
  // A row opens its item on its own world (its asks there now: the drop's ask isn't shown as one).
  const n = p.priceCalls().length;
  await p.click(d2.children[0].children[2]);
  assert.deepEqual(p.priceCalls().slice(n).map((c) => [c.cmd, c.args.item, c.args.world]), [["market_item_prices", 400000002, 2503], ["market_item_history", 400000002, 2503]]);
  assert.equal(p.$("i-back").textContent, "[← drops]");
  assert.ok(p.$("i-ask").textContent.includes("lowest ask on Otherworld") && p.$("i-ask").textContent.includes("999 Kina") && !p.$("i-ask").textContent.includes("800 Kina"), p.$("i-ask").textContent);
  const m = p.priceCalls().length;
  await p.click(p.$("i-back"));
  assert.equal(p.$("drops").hidden, false);
  assert.equal(p.priceCalls().length, m, "back: nothing asked");
});

await check("[my trades]: a listing says where it went (your server's market by its name, another's by its number as a guess, the World Market; nothing when it wasn't read), and so does a sale of it; the Kina notes give each market's tax as the game's current rate; an unread listing's notes name its causes.", async () => {
  const at = Date.now() - 3_600_000;
  const row = (o) => ({ kind: "listed", at_ms: at, id: "A", item: 100000001, name: "Testblade", grade: null, count: 1, kina: 79, listed_ms: null, listed_fee: null, listed_on: null, sold_ms: null, market: null, fits: null, ...o });
  const rows = [
    row({ kind: "collected", at_ms: at + 5000, id: "C", item: null, name: null, count: null, kina: 3_591, fits: { id: "A", item: 100000001, name: "Testblade", count: 1, listed_ms: at, market: { kind: "server", id: 1301 }, sold_ms: at + 4000, price: { lo: 3_990, hi: 3_991 } } }),
    row({ kind: "sold", at_ms: at + 4000, kina: null, listed_ms: at, listed_fee: 79, market: { kind: "server", id: 1301 } }),
    row({ at_ms: at + 3000, id: "D" }),
    row({ at_ms: at + 2000, id: "E", market: { kind: "server", id: 2503 } }),
    row({ at_ms: at + 1000, id: "B", kina: 149, market: { kind: "world" } }),
    row({ sold_ms: at + 4000, market: { kind: "server", id: 1301 } }),
    // As v0.61.0 kept a listing whose fee came from bound Kina: no item, no fee, no market.
    row({ at_ms: at - 1000, id: "F", item: null, name: null, kina: null }),
  ];
  const view = { rev: 2, you: "Testtemplar", kept: 2000, characters: [{ name: "Testtemplar", rows }] };
  const p = await page({ respond: (cmd) => (cmd === "market_trades" ? JSON.parse(JSON.stringify(view)) : undefined) });
  await p.key("6");
  await p.flush();
  const entries = p.$("log").children;
  assert.equal(entries.length, 7);
  const sub = (k) => entries[k].children[2].children[1].textContent;
  assert.ok(sub(0).startsWith("probably for Testblade"), sub(0));
  assert.ok(sub(1).includes(" · Testworld (Europe) market · fee "), sub(1));
  assert.equal(sub(2), "not sold yet, as far as the meter saw");
  assert.equal(sub(3), "server 2503 (Asia) market, a guess from the game's number · not sold yet, as far as the meter saw");
  assert.equal(sub(4), "World Market · not sold yet, as far as the meter saw");
  assert.ok(sub(5).startsWith("Testworld (Europe) market · sold "), sub(5));
  // The guess and the Kina collected: each market's tax, as the game's current rate.
  const guess = entries[0].children[2].children[1].title;
  assert.ok(guess.includes("10% on a server's own market and 20% on the World Market") && guess.includes("current tax rate") && guess.includes("may change"), guess);
  const collected = entries[0].children[3].title;
  assert.ok(collected.includes("10% on a server's own market and 20% on the World Market") && collected.includes("20 December 2026") && collected.includes("21 December"), collected);
  // A listing kept unread: its tooltips name the bag change and bound Kina, not gear.
  assert.equal(sub(6), "not sold yet, as far as the meter saw");
  const name = entries[6].children[2].children[0].children[1];
  assert.equal(name.textContent, "item not read");
  assert.ok(name.title.includes("bound Kina") && !name.title.includes("gear"), name.title);
  const fee = entries[6].children[3];
  assert.equal(fee.textContent, "Kina unknown");
  assert.ok(fee.title.includes("bound Kina") && fee.title.includes("didn't come with it"), fee.title);
});

await check("[my trades]: a collection says its market; one fitted to a listing the meter never saw sell says so, with the price worked out (one price or a range), marked a guess; the listing and a sale say it too, apart from what the game said; a collection kept without its market names its listing's; the totals are the Kina collected, never a worked-out price.", async () => {
  const at = Date.now() - 2 * 86_400_000;
  const day = at + 86_400_000;
  const base = { item: null, name: null, grade: null, count: null, kina: null, listed_ms: null, listed_fee: null, listed_on: null, sold_ms: null, market: null, fits: null, collected: null };
  const yours = { kind: "server", id: 1301 };
  const world = { kind: "world" };
  const blade = { item: 100000001, name: "Testblade", count: 1 };
  // Made up in the shape of 2026-12-20 and 21: two listings, no sale message, both collected
  // a day later; and older, a collection as v0.61.1 kept it (no market) and the sale of its
  // listing.
  const rows = [
    { ...base, kind: "collected", at_ms: day + 17_000, id: "C2", kina: 3_591, market: yours, fits: { id: "L1", ...blade, listed_ms: at, market: yours, sold_ms: null, price: { lo: 3_990, hi: 3_991 } } },
    { ...base, kind: "collected", at_ms: day, id: "C1", kina: 5_992, market: world, fits: { id: "L2", ...blade, listed_ms: at + 215_000, market: world, sold_ms: null, price: { lo: 7_490, hi: 7_490 } } },
    { ...base, ...blade, kind: "listed", at_ms: at + 215_000, id: "L2", kina: 149, market: world, collected: { at_ms: day, id: "C1", price: { lo: 7_490, hi: 7_490 } } },
    { ...base, ...blade, kind: "listed", at_ms: at, id: "L1", kina: 79, market: yours, collected: { at_ms: day + 17_000, id: "C2", price: { lo: 3_990, hi: 3_991 } } },
    { ...base, kind: "collected", at_ms: at - 1000, id: "C0", kina: 532_800, fits: { id: "L3", ...blade, listed_ms: at - 9000, market: world, sold_ms: at - 2000, price: { lo: 666_000, hi: 666_001 } } },
    { ...base, ...blade, kind: "sold", at_ms: at - 2000, id: "L3", listed_ms: at - 9000, listed_fee: 13_320, market: world, collected: { at_ms: at - 1000, id: "C0", price: { lo: 666_000, hi: 666_001 } } },
    { ...base, kind: "collected", at_ms: at - 3000, id: "C9", kina: 1_000, market: world },
  ];
  const view = { rev: 3, you: "Testtemplar", kept: 2000, characters: [{ name: "Testtemplar", rows }] };
  const p = await page({ respond: (cmd) => (cmd === "market_trades" ? JSON.parse(JSON.stringify(view)) : undefined) });
  await p.key("6");
  await p.flush();
  const entries = p.$("log").children;
  assert.equal(entries.length, 7);
  const subOf = (k) => entries[k].children[2].children[1];
  const sub = (k) => subOf(k).textContent;
  const classes = (n) => String(n.className).split(" ");
  // The collections: their market first, the listing, the price, no sale message, a guess.
  assert.ok(sub(0).startsWith("Testworld (Europe) market · probably for Testblade ×1, listed "), sub(0));
  assert.ok(sub(0).endsWith(" · sold for 3,990 to 3,991 Kina · sold with no sale message (one sold while you're out of the game sends none) · a guess"), sub(0));
  assert.ok(sub(1).startsWith("World Market · probably for Testblade ×1, listed ") && sub(1).includes(" · sold for 7,490 Kina · sold with no sale message"), sub(1));
  assert.ok(classes(subOf(0)).includes("guess") && classes(subOf(1)).includes("guess"));
  for (const bit of ["10% on a server's own market and 20% on the World Market", "current tax rate", "may change", "with no sale message", "never saw could still be the one", "cancelled or expired", "[clear this log]", "rounding down or up alike", "rests on the same guess"]) assert.ok(subOf(0).title.includes(bit), `${bit} in ${subOf(0).title}`);
  // The listings: what the game said, then the guess apart, in italics, with its own note.
  assert.equal(subOf(2).childNodes[0], "World Market · no sale message came");
  const g = subOf(2).children[0];
  assert.ok(classes(g).includes("mk-guess") && !classes(subOf(2)).includes("guess"), subOf(2).className);
  assert.ok(g.textContent.startsWith(" · probably sold for 7,490 Kina, collected ") && g.textContent.endsWith(" · a guess"), g.textContent);
  assert.ok(g.title.includes("worked back from this listing's fee") && g.title.includes("20% on the World Market"), g.title);
  assert.ok(sub(3).startsWith("Testworld (Europe) market · no sale message came · probably sold for 3,990 to 3,991 Kina, collected "), sub(3));
  // Kept by v0.61.1: no market of its own, its listing's named; its listing's sale seen.
  assert.ok(sub(4).startsWith("probably for Testblade ×1, listed ") && sub(4).includes(" on World Market · sold for 666,000 to 666,001 Kina · a guess") && !sub(4).includes("no sale message"), sub(4));
  assert.ok(sub(5).startsWith("listed ") && sub(5).includes(" · World Market · fee 13,320 Kina · probably sold for 666,000 to 666,001 Kina, collected "), sub(5));
  // One not fitted: its market, and the game's silence.
  assert.equal(sub(6), "World Market · the game doesn't say which sale this is for");
  assert.ok(!classes(subOf(6)).includes("guess"));
  // The totals: the Kina that came in, 3,591 + 5,992 + 532,800 + 1,000.
  assert.ok(p.$("totals").textContent.includes("543,383 Kina"), p.$("totals").textContent);
  assert.ok(entries[1].children[3].title.includes("20% on the World Market"), entries[1].children[3].title);
});

// ---------------------------------------------------------------- [favourites]' price alerts

// Three favourites as A2-Tracker's read gives them: 1 at 1,500 seen a minute ago, 2 with no
// ask, 3 at 1,500 seen 20 minutes ago (stale). `fetched` gives the read's time (one read from
// another); the app's kept answer has the same.
const FAV3 = [100000001, 100000002, 100000003];
const alertRows = () => [row(100000001, 1500), row(100000002, null), row(100000003, 1500, { observed_ms: NOW - 20 * 60_000 })];
const alertRespond = (fetched, rows) => (cmd, args) => (cmd === "market_prices" && args.ask.favourites ? { ...listAnswer(args.ask, (rows || alertRows)()), pages: 1, fetched_ms: fetched ? fetched() : NOW } : undefined);
// The page's sound player (theme.js's hearChoice), made up: what it was asked to play.
const hear = (p) => p.run("var heard = []; var CHIMES = { price: [784, 988, 1175] }; var soundVolume = 1; function hearChoice(choice) { heard.push(choice); return Promise.resolve(true); }");
const heardN = (p) => p.run("heard.length");
const favRow = (p, item) => p.rows().find((li) => li.all().some((n) => n.dataset.star === String(item)));
const listAsks = (p) => p.priceCalls().filter((c) => c.cmd === "market_prices").length;

await check("[favourites]: its alerts are checked on the read the player asked for, nothing more asked; a met one marks its row, flashes it once and sounds once; a stale ask or no data never meets one; the same figures again neither flash nor sound (the app's kept answer, another order, or back to one); new figures do; nothing on a timer.", async () => {
  const alerts = [{ item: 100000001, below: 1600, above: null }, { item: 100000002, below: 5000, above: null }, { item: 100000003, below: null, above: 1000 }];
  let fetched = NOW;
  let figures = alertRows;
  const p = await page({ favourites: FAV3, alerts, look: { sound: true }, sound: { volume: 60 }, respond: alertRespond(() => fetched, () => figures()) });
  hear(p);
  await p.click(p.$("fav-tab"));
  assert.equal(p.priceCalls().length, 1, "one read: the tab's own");
  const [one, two, three] = FAV3.map((i) => favRow(p, i));
  assert.ok(hasClass(one, "met") && hasClass(one, "flash"), one.className);
  assert.ok(one.textContent.includes("⚑ alert met: ≤ 1,600 Kina"), one.textContent);
  assert.ok(one.all().find((n) => hasClass(n, "mk-palert")).title.startsWith("Your alert: ≤ 1,600 Kina\n"), "its thresholds whole in its tooltip (a narrow row cuts the line)");
  assert.ok(!hasClass(two, "met") && two.textContent.includes("⚑ alert ≤ 5,000 Kina"), "no data meets nothing");
  assert.ok(!hasClass(three, "met") && !hasClass(three, "flash") && three.textContent.includes("⚑ alert ≥ 1,000 Kina"), "a stale ask meets nothing");
  assert.ok(three.all().find((n) => hasClass(n, "mk-palert")).title.includes("stale"));
  assert.deepEqual([heardN(p), p.run("heard[0]"), p.run("soundVolume")], [1, "chime", 0.6], "one sound for the read, at the alert sound's volume");
  assert.ok(!p.$("p-alerts").hidden);
  assert.equal(p.$("p-alerts-said").textContent, "⚑ 1 of 3 alerts met on this read");
  // Drawn again (the alerts told again): the mark stays, the flash doesn't come back.
  await p.emit("market-pins", { pins: [], alerts, look: { sound: true } });
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"));
  // ↻ within 5 minutes: the app's kept answer, the same figures: no flash, no sound.
  await p.click(p.$("p-again"));
  assert.equal(p.priceCalls().length, 2);
  assert.ok(!hasClass(favRow(p, 100000001), "flash"));
  assert.equal(heardN(p), 1);
  // Another order (a new read, the player's), then back (the app's kept answer for the first
  // order, its own time): the same figures, so marked, but no flash and no sound.
  fetched = NOW + 1_000;
  await p.click(p.button("p-cols", "ask"));
  assert.equal(p.priceCalls().length, 3);
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"));
  fetched = NOW;
  await p.click(p.button("p-cols", "name"));
  assert.equal(p.priceCalls().length, 4);
  assert.ok(!hasClass(favRow(p, 100000001), "flash"));
  assert.equal(heardN(p), 1);
  // A read with new figures that meet it (a lower ask, seen since): checked again, flashed,
  // one sound more.
  fetched = NOW + 2_000;
  figures = () => [row(100000001, 1400, { observed_ms: NOW - 30_000 }), row(100000002, null), row(100000003, 1500, { observed_ms: NOW - 20 * 60_000 })];
  await p.click(p.$("p-again"));
  assert.equal(p.priceCalls().length, 5);
  assert.equal(heardN(p), 2);
  assert.ok(hasClass(favRow(p, 100000001), "flash"));
  // An older kept answer shown again after it (going back to another order's): figures older
  // than the ones already checked say nothing new, and neither do the newer ones shown once more.
  const newer = figures;
  figures = alertRows;
  fetched = NOW;
  await p.click(p.button("p-cols", "ask"));
  assert.equal(p.priceCalls().length, 6);
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"), "older figures, already checked: marked, no flash");
  assert.equal(heardN(p), 2);
  figures = newer;
  fetched = NOW + 2_000;
  await p.click(p.button("p-cols", "name"));
  assert.equal(p.priceCalls().length, 7);
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"));
  assert.equal(heardN(p), 2);
  // Nothing on a timer: a minute on, nothing asked, nothing heard.
  await p.tick(60_000);
  assert.deepEqual([p.priceCalls().length, heardN(p)], [7, 2]);
  // [market]'s list (no favourites' read) has no alert parts.
  await p.key("1");
  await p.click(p.button("p-empty", "[show the current asks]"));
  assert.ok(p.$("p-alerts").hidden);
  assert.ok(p.rows().every((li) => !li.all().some((n) => n.dataset.focus && n.dataset.focus.startsWith("alert:"))));
});

await check("[favourites]' alert sound: only with the widget's alert sound and the alert sound on, its choice; never once the window is closed, nor for a stale or no-data ask.", async () => {
  const alerts = [{ item: 100000001, below: 1600, above: null }];
  for (const [o, want] of [[{ look: { sound: false } }, []], [{ look: { sound: true }, sound: { on: false } }, []], [{ look: { sound: true, sound_choice: "Made-up bell.wav" } }, ["Made-up bell.wav"]]]) {
    const p = await page({ favourites: FAV3, alerts, respond: alertRespond(), ...o });
    hear(p);
    await p.click(p.$("fav-tab"));
    assert.deepEqual(JSON.parse(p.run("JSON.stringify(heard)")), want, JSON.stringify(o));
    assert.ok(hasClass(favRow(p, 100000001), "met"), "marked either way");
  }
  // The read comes after the window was closed: marked, never heard.
  let late = null;
  const q = await page({ favourites: FAV3, alerts, look: { sound: true }, respond: (cmd, args) => (cmd === "market_prices" && args.ask.favourites ? new Promise((r) => (late = () => r({ ...listAnswer(args.ask, alertRows()), pages: 1 }))) : undefined) });
  hear(q);
  await q.click(q.$("fav-tab"));
  await q.click(q.$("close"));
  late();
  await q.flush();
  assert.equal(heardN(q), 0);
  // Alerts on a stale ask and on no data only: nothing heard, flashed or marked.
  const r = await page({ favourites: FAV3, alerts: [{ item: 100000002, below: 5000, above: null }, { item: 100000003, below: 2000, above: null }], look: { sound: true }, respond: alertRespond() });
  hear(r);
  await r.click(r.$("fav-tab"));
  assert.equal(heardN(r), 0);
  assert.ok(r.rows().every((li) => !hasClass(li, "flash") && !hasClass(li, "met")));
  assert.equal(r.$("p-alerts-said").textContent, "none of your 2 alerts met on this read");
  // A Kina chest's alert: in its own currency, never called Kina.
  const chestRows = () => [row(516130001, 1710, { name: "Made-up chest", market_kind: "kina-chests" })];
  const k = await page({ favourites: [516130001], alerts: [{ item: 516130001, below: 1800, above: null }], respond: alertRespond(null, chestRows) });
  await k.click(k.$("fav-tab"));
  const kr = favRow(k, 516130001);
  assert.ok(hasClass(kr, "met") && kr.textContent.includes("⚑ alert met: ≤ 1,800 (its own currency)") && !kr.textContent.includes("1,800 Kina"), kr.textContent);
});

await check("[favourites]: a read's flash stays on its rows when a favourite A2-Tracker doesn't list has its name asked of the app (the rows drawn again as it comes); drawn again after that, no flash.", async () => {
  const alerts = [{ item: 100000001, below: 1600, above: null }];
  const p = await page({ favourites: [...FAV3, 100000009], alerts, look: { sound: true }, respond: alertRespond() });
  hear(p);
  await p.click(p.$("fav-tab"));
  assert.equal(p.calls.filter((c) => c.cmd === "market_favourite_items").length, 1, "its name asked of the app");
  assert.equal(p.rows().length, 4);
  assert.equal(heardN(p), 1);
  assert.ok(hasClass(favRow(p, 100000001), "met") && hasClass(favRow(p, 100000001), "flash"), "still flashing once the rows are drawn again");
  await p.emit("market-pins", { pins: [], alerts, look: { sound: true } });
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"));
  assert.equal(listAsks(p), 1);
});

await check("[favourites]: a row's [⚑] sets, changes or clears its alert in place, asking nothing; the item's boxes and the widget's event stay in step; Esc closes its boxes, not the window.", async () => {
  const p = await page({ favourites: FAV3, respond: alertRespond() });
  await p.click(p.$("fav-tab"));
  const n = listAsks(p);
  assert.ok(p.$("p-alerts").hidden, "no alert: no line");
  const flag = (item) => favRow(p, item).all().find((x) => x.dataset.focus === `alert:${item}`);
  const box = (item, key) => favRow(p, item).all().find((x) => x.dataset.focus === `fa-${key}:${item}`);
  const sets = () => p.calls.filter((c) => c.cmd === "set_market_alert").map((c) => c.args);
  const typeIn = (item, key, text) => {
    box(item, key).value = text;
    box(item, key).fire("input");
  };
  assert.equal(flag(100000001).getAttribute("aria-label"), "price alert: Test item 100000001");
  await p.click(flag(100000001));
  assert.ok(box(100000001, "below") && box(100000001, "above"), "its boxes, under it");
  assert.equal(p.ctx.document.activeElement, box(100000001, "below"));
  assert.equal(flag(100000001).getAttribute("aria-expanded"), "true");
  // Not a price, or a band upside down: said, nothing kept.
  typeIn(100000001, "below", "lots");
  await p.click(p.button("p-rows", "[set]"));
  assert.ok(favRow(p, 100000001).textContent.includes("whole number of Kina"), favRow(p, 100000001).textContent);
  typeIn(100000001, "below", "1,600");
  typeIn(100000001, "above", "900");
  await p.click(p.button("p-rows", "[set]"));
  assert.ok(favRow(p, 100000001).textContent.includes("'at or below' must be under 'at or above'"));
  assert.equal(sets().length, 0);
  // Kept with Enter: its boxes close, the row says it, met on this read (no flash: no new read).
  typeIn(100000001, "above", "");
  await p.key("Enter", box(100000001, "below"));
  assert.deepEqual(sets(), [{ item: 100000001, below: 1600, above: null }]);
  assert.ok(!box(100000001, "below"));
  const r1 = favRow(p, 100000001);
  assert.ok(r1.textContent.includes("⚑ alert met: ≤ 1,600 Kina") && hasClass(r1, "met") && !hasClass(r1, "flash"), r1.textContent);
  assert.equal(p.$("p-alerts-said").textContent, "⚑ 1 of 1 alert met on this read");
  // The item's own boxes say the same; changed there, the row follows.
  await p.click(p.main(0));
  assert.equal(p.$("i-alert-below").value, "1,600");
  assert.ok(p.$("i-alert-said").textContent.includes("[favourites]' list is read"), p.$("i-alert-said").textContent);
  p.$("i-alert-below").value = "";
  p.$("i-alert-above").value = "1,400";
  await p.click(p.$("i-alert-set"));
  await p.click(p.$("i-back"));
  assert.ok(favRow(p, 100000001).textContent.includes("⚑ alert met: ≥ 1,400 Kina"), favRow(p, 100000001).textContent);
  // Changed again by the row's [⚑]: the item's boxes, opened again, say it as it is now (so
  // their [set] can't put the old one back).
  await p.click(flag(100000001));
  typeIn(100000001, "above", "");
  typeIn(100000001, "below", "1,200");
  await p.key("Enter", box(100000001, "below"));
  await p.click(p.main(0));
  assert.deepEqual([p.$("i-alert-below").value, p.$("i-alert-above").value], ["1,200", ""]);
  // Changed by the widget's settings while it's open: the boxes follow (no box being typed in).
  await p.emit("market-pins", { alerts: [{ item: 100000001, below: 1_100, above: null }] });
  assert.equal(p.$("i-alert-below").value, "1,100");
  await p.click(p.$("i-back"));
  // Its boxes' note: the widget named only for a pinned item (it checks only its pins).
  await p.click(flag(100000001));
  assert.ok(favRow(p, 100000001).textContent.includes("checked on each read of [favourites] · 📌 pin it to have the widget check it too"), favRow(p, 100000001).textContent);
  await p.click(favRow(p, 100000001).all().find((x) => x.localName === "button" && x.textContent === "[×]"));
  const pinned = await page({ favourites: FAV3, pins: [100000001], respond: alertRespond() });
  await pinned.click(pinned.$("fav-tab"));
  const prow = () => pinned.rows().find((li) => li.all().some((x) => x.dataset.star === "100000001"));
  await pinned.click(prow().all().find((x) => x.dataset.focus === "alert:100000001"));
  assert.ok(prow().textContent.includes("checked on each read of [favourites], and the widget's"), prow().textContent);
  // The widget's settings changed them (the app tells every page): the rows follow.
  await p.emit("market-pins", { pins: [], alerts: [{ item: 100000002, below: 900, above: null }], look: {} });
  assert.ok(!favRow(p, 100000001).textContent.includes("⚑ alert"));
  assert.ok(favRow(p, 100000002).textContent.includes("⚑ alert ≤ 900 Kina"));
  // Cleared in place.
  await p.click(flag(100000002));
  assert.equal(box(100000002, "below").value, "900");
  await p.click(p.button("p-rows", "[clear]"));
  assert.deepEqual(sets().at(-1), { item: 100000002, below: null, above: null });
  assert.ok(!favRow(p, 100000002).textContent.includes("⚑ alert"));
  // Esc in its boxes closes them, the window staying up; the focus back on its [⚑].
  await p.click(flag(100000003));
  await p.key("Escape", box(100000003, "below"));
  assert.ok(!box(100000003, "below"));
  assert.equal(p.run("up"), true, "the window isn't closed");
  assert.equal(p.ctx.document.activeElement, flag(100000003));
  assert.equal(listAsks(p), n, "setting, changing and clearing alerts asks nothing");
});

await check("[favourites]: [only met] shows only the rows this read meets, [met first] puts them first (kept); neither asks anything.", async () => {
  const rows3 = () => [row(100000001, 1500), row(100000002, null), row(100000003, 900)];
  const alerts = [{ item: 100000001, below: null, above: 2000 }, { item: 100000003, below: 1000, above: null }];
  const order = (p) => p.rows().map((li) => Number(li.all().find((n) => n.dataset.star).dataset.star));
  const p = await page({ favourites: FAV3, alerts, respond: alertRespond(null, rows3) });
  await p.click(p.$("fav-tab"));
  const n = listAsks(p);
  assert.deepEqual(order(p), FAV3);
  assert.equal(p.$("p-met-first").getAttribute("aria-pressed"), "false");
  await p.click(p.$("p-met-first"));
  assert.deepEqual(order(p), [100000003, 100000001, 100000002]);
  assert.equal(p.run("localStorage.getItem('market-fav-met-first')"), "1");
  await p.click(p.$("p-only-met"));
  assert.deepEqual(order(p), [100000003]);
  assert.equal(p.$("p-only-met").getAttribute("aria-pressed"), "true");
  // Its alert changed so this read no longer meets it: none shown, said so, and the way back.
  await p.emit("market-pins", { alerts: [{ item: 100000003, below: 800, above: null }] });
  assert.equal(p.rows().length, 0);
  assert.ok(p.$("p-empty").textContent.includes("none of your alerts met on this read"), p.$("p-empty").textContent);
  await p.click(p.button("p-empty", "[show them all]"));
  assert.equal(p.rows().length, 3);
  assert.equal(listAsks(p), n, "in the page: nothing asked");
  // Kept: met first from the start next time.
  const q = await page({ favourites: FAV3, alerts, stored: { "market-fav-met-first": "1" }, respond: alertRespond(null, rows3) });
  await q.click(q.$("fav-tab"));
  assert.deepEqual(order(q), [100000003, 100000001, 100000002]);
  assert.equal(q.$("p-met-first").getAttribute("aria-pressed"), "true");
});

// ---------------------------------------------------------------- the market's small helps

await check("[copy name] beside [copy ID]: a row's [name], an item's [copy name], the board's and [drops]' rows, and with prices off; with no name known it can't be clicked.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  const acts = p.rows()[0].children.at(-1);
  assert.deepEqual(acts.children.map((b) => b.textContent), ["[↗]", "[ID]", "[name]"]);
  assert.equal(acts.children[2].getAttribute("aria-label"), "copy the name Test item 100000001");
  // Under 680 px a row's [name] is left out and the buttons' room is what it was without it
  // (a favourite's [⚑] added), so the item's name keeps its room; from 680 px it's there.
  assert.ok(hasClass(acts.children[2], "mk-name-copy"));
  const rules = cssRules(read("market.css"));
  const val = (w, sel, prop) =>
    rules
      .filter((r) => r.media.min <= w && w <= r.media.max && r.selectors.includes(sel))
      .map((r) => (new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(r.body) || [])[1])
      .filter(Boolean)
      .map((v) => v.trim())
      .at(-1) ?? null;
  const room = (w) => [val(w, ".mk-prow .mk-name-copy", "display"), val(w, ".mk-plist", "--acts-w"), val(w, ".mk-tab.favs .mk-plist", "--acts-w"), val(w, ".mk-board", "--acts-w")];
  for (const w of [420, 560, 679]) assert.deepEqual(room(w), ["none", "4.6em", "7.1em", "3.9em"], `${w} px`);
  for (const w of [680, 1200]) assert.deepEqual(room(w), [null, "8.6em", "11.1em", "7.8em"], `${w} px`);
  // The heads' gap at the rows' buttons' size (0.9em), so the heads sit over their columns;
  // the calculator's price box wide enough for a ten-digit ask with its commas.
  assert.deepEqual([val(560, ".mk-acts-gap", "font-size"), val(560, ".mk-acts", "font-size"), val(560, ".mk-alert-field #c-each", "width")], ["0.9em", "0.9em", "16ch"]);
  await p.click(acts.children[2]);
  assert.deepEqual(p.copied, ["Test item 100000001"]);
  assert.ok(p.$("copied").textContent.includes("for the game's market search"), p.$("copied").textContent);
  await p.click(p.main(1));
  await p.click(p.button("i-ask", "[copy name]"));
  assert.equal(p.copied.at(-1), "Test item 100000002");
  // An item opened by an ID the app doesn't know: no name, so nothing to copy.
  await p.click(p.$("i-back"));
  await p.type("123456789");
  await p.key("Enter", p.$("search"));
  assert.equal(p.button("i-ask", "[copy name]").disabled, true);
  assert.equal(p.button("i-ask", "[copy ID]").disabled, false);
  // The World Market board's rows.
  await p.click(p.$("i-back"));
  await p.key("3");
  const brow = p.$("wm-rows").children[0];
  assert.deepEqual(brow.children.at(-1).children.map((b) => b.textContent), ["[↗]", "[ID]", "[name]"]);
  // Prices off: the app's own items.
  const q = await page({ prices: false, respond: (cmd) => (cmd === "market_search" ? [{ item: 100000001, name: "Testblade", grade: "Rare", kind: "gear", level: 20, slot: null }] : undefined) });
  await q.type("testb");
  await q.tick(200);
  await q.click(q.button("results", "[copy name]"));
  assert.deepEqual(q.copied, ["Testblade"]);
});

await check("An item's listing calculator: its fresh ask to start, the fee, the tax and what you'd receive on either market (the game's own figures), asking nothing; never over what was typed; not for a Kina chest.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  const n = p.priceCalls().length;
  assert.ok(!p.$("i-calc").hidden);
  // The every-world answer's current ask on the world shown (after the list's row).
  assert.equal(p.$("c-each").value, "999");
  const figs = () => p.$("c-sums").children.map((r) => r.children[1].textContent);
  const set = async (id, text) => {
    p.$(id).value = text;
    p.$(id).fire("input");
    await p.flush();
  };
  assert.deepEqual(figs(), ["999 Kina", "19 Kina", "100 Kina", "899 Kina", "880 Kina"]);
  assert.equal(p.$("c-sums").children[0].children[2].textContent, "its current ask here");
  assert.equal(p.button("c-market", "[my server").getAttribute("aria-selected"), "true");
  await p.click(p.button("c-market", "[World Market"));
  assert.deepEqual(figs(), ["999 Kina", "19 Kina", "200 Kina", "799 Kina", "780 Kina"]);
  assert.equal(p.run("localStorage.getItem('market-calc-on')"), "world");
  // The game's own Settlement screens: 7,490 on the World Market paid 5,992 (its fee 149);
  // 3,990 on the server's market paid 3,591 (its fee 79).
  await set("c-each", "7,490");
  assert.deepEqual(figs(), ["7,490 Kina", "149 Kina", "1,498 Kina", "5,992 Kina", "5,843 Kina"]);
  await p.click(p.button("c-market", "[my server"));
  await set("c-each", "3990");
  assert.deepEqual(figs(), ["3,990 Kina", "79 Kina", "399 Kina", "3,591 Kina", "3,512 Kina"]);
  // A stack: on its whole price.
  await set("c-each", "1,250");
  await set("c-count", "4");
  assert.deepEqual(figs(), ["5,000 Kina", "100 Kina", "500 Kina", "4,500 Kina", "4,400 Kina"]);
  assert.equal(p.$("c-sums").children[0].children[2].textContent, "1,250 × 4");
  // Each note whole in its tooltip (a narrow window cuts it short).
  assert.ok(p.$("c-sums").children.every((r) => r.children[2].title === r.children[2].textContent), "notes in their tooltips");
  await set("c-count", "lots");
  assert.ok(p.$("c-sums").textContent.includes("whole numbers, 1 or more"), p.$("c-sums").textContent);
  // A decimal part is refused, never read as a price 100 times too big (or 10).
  for (const [each, count] of [["7490.00", ""], ["3.5", ""], ["7,490.5", ""], ["999", "1.5"], ["1,5", ""], ["1.234,56", ""]]) {
    await set("c-each", each);
    await set("c-count", count);
    assert.ok(p.$("c-sums").textContent.includes("no decimal part"), `${each} × ${count}: ${p.$("c-sums").textContent}`);
  }
  // Thousands written with dots or commas are still a price.
  await set("c-each", "7.490");
  assert.equal(figs()[0], "7,490 Kina");
  await set("c-each", "1,234,567");
  assert.equal(figs()[0], "1,234,567 Kina");
  await set("c-each", "");
  assert.ok(p.$("c-sums").textContent.includes("type a price each"), p.$("c-sums").textContent);
  const note = p.$("c-note").textContent;
  for (const bit of ["20 and 21 December 2026", "10% on your server's market", "20% on the World Market", 'calls the tax rate "current", so it can change', "rounded down (as both fees seen were)", "no sale seen shows how the game rounds it (it can be 1 Kina off)", "a guess", "asks nothing"]) assert.ok(note.includes(bit), `${bit} in ${note}`);
  assert.equal(p.priceCalls().length, n, "arithmetic in the page: nothing asked");
  // What was typed stays as typed when the item's figures are drawn again (another star).
  await set("c-each", "5,000");
  p.run("drawItem()");
  assert.equal(p.$("c-each").value, "5,000");
  // A stale ask: not filled in.
  const stale = (cmd, args) => (cmd === "market_item_prices" ? { ...worldsAnswer(args.item, args.world), rows: worldsAnswer(args.item, args.world).rows.map((x) => ({ ...x, observed_ms: NOW - 20 * 60_000 })) } : cmd === "market_prices" ? listAnswer(args.ask, [row(100000001, 1200, { observed_ms: NOW - 20 * 60_000 })]) : undefined);
  const q = await page({ respond: stale });
  await q.click(q.button("p-empty", "[show the current asks]"));
  await q.click(q.main(0));
  assert.equal(q.$("c-each").value, "");
  // A Kina chest: none.
  const c = await page({ respond: (cmd, args) => (cmd === "market_item_prices" ? { ...worldsAnswer(args.item, args.world), rows: worldsAnswer(args.item, args.world).rows.map((x) => ({ ...x, market_kind: "kina-chests" })) } : undefined) });
  await c.click(c.button("p-empty", "[show the current asks]"));
  await c.click(c.main(0));
  assert.ok(c.$("i-calc").hidden, "a Kina chest (by its every-world answer) has no calculator");
});

await check("Recent searches: kept on this PC only, the newest first; offered in an empty box with the cursor, once the player clicks, presses ↓ or empties it (never on the page's own focus), the whole list not asked meanwhile; one picked is searched as if typed and Entered (the same rules, nothing more asked); [clear] forgets them; Esc shuts them, not the window.", async () => {
  const p = await page();
  const s = p.$("search");
  const kept = () => JSON.parse(p.run("localStorage.getItem('market-recent')") || "[]");
  await p.type("blade");
  await p.key("Enter", s);
  await p.type("leaf");
  s.fire("change");
  await p.type("x");
  await p.key("Enter", s);
  assert.deepEqual(kept(), ["leaf", "blade"], "one letter isn't a search");
  const asked = listAsks(p);
  // The box emptied by the player: offered; and the whole list isn't asked after the typing
  // pause (they're there to pick one).
  await p.type("");
  assert.ok(!p.$("recent").hidden);
  await p.tick(2_000);
  assert.equal(listAsks(p), asked, "emptied to pick one: nothing asked");
  assert.ok(!p.$("recent").hidden);
  const picks = () => p.$("recent").all().filter((n) => n.dataset.recent != null);
  assert.deepEqual(picks().map((b) => b.textContent), ["leaf", "blade"]);
  assert.equal(s.getAttribute("aria-expanded"), "true");
  // Typing shuts them.
  await p.type("t");
  assert.ok(p.$("recent").hidden);
  await p.type("");
  assert.ok(!p.$("recent").hidden, "empty again, the cursor still there");
  // Picked: in the box, searched as Enter would (the gate, the app's kept answers, one ask).
  await p.click(picks()[1]);
  assert.equal(s.value, "blade");
  assert.ok(p.$("recent").hidden);
  assert.equal(listAsks(p), asked + 1);
  assert.equal(p.priceCalls().at(-1).args.ask.q, "blade");
  assert.deepEqual(kept(), ["blade", "leaf"]);
  // Picked again while that's what's shown: nothing more asked (as Enter would ask nothing).
  await p.type("");
  await p.click(picks()[0]);
  assert.equal(listAsks(p), asked + 1);
  // Esc shuts them, the window staying up; ↓ opens them again; [clear] forgets them.
  await p.type("");
  await p.key("Escape", s);
  assert.ok(p.$("recent").hidden);
  assert.equal(p.run("up"), true, "the window isn't closed");
  await p.key("ArrowDown", s);
  assert.ok(!p.$("recent").hidden, "↓ in the empty box offers them");
  await p.key("Escape", s);
  s.fire("click");
  await p.flush();
  assert.ok(!p.$("recent").hidden, "a click in the box offers them");
  await p.click(p.button("recent", "[clear]"));
  assert.deepEqual(kept(), []);
  assert.ok(p.$("recent").hidden);
  // The cursor put in the box by the page (the window shown, or come back to): not offered,
  // so Esc closes the window as before.
  const w = await page({ stored: { "market-recent": '["blade"]' } });
  w.$("search").focus();
  w.$("search").fire("focus");
  await w.emit("market-shown");
  assert.ok(w.$("recent").hidden, "not offered unasked");
  await w.key("Escape", w.$("search"));
  assert.equal(w.run("up"), false, "the first Esc closes the window");
  // Never in what the app is sent: only the page's own storage holds them.
  for (const c of p.calls) if (c.cmd !== "market_prices") assert.ok(!JSON.stringify(c.args || {}).includes("leaf"), `${c.cmd} carries no search`);
  // While the window is hidden a pick asks nothing.
  const h = await page({ showing: false, stored: { "market-recent": '["blade"]' } });
  h.$("search").fire("click");
  await h.flush();
  await h.click(h.$("recent").all().find((n) => n.dataset.recent === "0"));
  assert.deepEqual(h.priceCalls(), []);
  // Prices off: Enter keeps it, and a pick looks it up in the app's own items.
  const q = await page({ prices: false, stored: { "market-recent": '["testb"]' } });
  q.$("search").fire("click");
  await q.flush();
  await q.click(q.$("recent").all().find((n) => n.dataset.recent === "0"));
  assert.deepEqual(q.calls.filter((c) => c.cmd === "market_search").map((c) => c.args.query), ["testb"]);
  assert.deepEqual(q.priceCalls(), []);
});

await check("Keys: / puts the cursor in the search box ([world market]'s on its board), never while typing; Esc leaves an item for its list, even from a box on its page; 1 to 6 aren't taken in a box.", async () => {
  const p = await page();
  await p.key("/");
  assert.equal(p.ctx.document.activeElement, p.$("search"));
  await p.type("bl");
  await p.key("/", p.$("search"));
  assert.equal(p.run("tab"), "market");
  await p.key("2", p.$("search"));
  assert.equal(p.run("tab"), "market", "a digit typed in a box is the box's");
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  await p.key("3", p.$("c-count"));
  assert.equal(p.run("tab"), "market");
  await p.key("Escape", p.$("c-each"));
  assert.equal(p.run("P.view"), "list");
  assert.equal(p.run("up"), true);
  await p.key("3");
  await p.key("/");
  assert.equal(p.ctx.document.activeElement, p.$("wm-search"));
});

await check("An item's page answers \"what did it last sell for?\" under its ask, in the page that scrolls (not the fixed foot, which a small window needs room beside): A2-Tracker publishes no sales; the game's own listing window has its last traded price and 28-day figures.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "[show the current asks]"));
  await p.click(p.main(0));
  const said = p.$("credit-said").textContent;
  assert.ok(said.startsWith("prices: A2-Tracker's public view · lowest asks, not sales · 5 min behind"), said);
  assert.ok(!said.includes("28-day"), "not in the foot");
  const note = p.$("i-sold-note");
  assert.ok(p.$("i-box").all().includes(note), "in the item's scrolling page");
  assert.ok(note.textContent.includes("A2-Tracker publishes no sales · the game's own listing window shows an item's last traded price and its 28-day lowest, highest and average"), note.textContent);
});

if (failed.length) {
  console.error(`market page: ${failed.length} failed`);
  process.exit(1);
}
console.log("market page: ok");
