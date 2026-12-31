// The market window's page (ui/market.js) with A2-Tracker's prices, run as the page has it
// (market.html's elements, marketdata.js, panel.js's helpers) around a stand-in for the app:
// node crates/glass-cannon/ui-tests/marketpage.test.mjs (exits non-zero on a failure).
// Made-up worlds, items and prices only.
//
// What it holds the page to: nothing is asked of A2-Tracker when the page loads, when the
// window is shown hidden, or after it was closed (whatever is clicked or typed); only a
// player's action asks; a busy history is asked once more, once; the list shown and its
// controls stay one view; an item's ask is never another world's figure; with prices off
// the tab is the app's own item search. Typing asks nothing either: the names suggested are
// from what the app has (see below). Favourites: a star asks nothing; Favourites asks once,
// for them all (the page names none: the app takes them from the settings); a star taken off
// there takes its row away, asking nothing; with prices off, the app's own data, nothing asked.
// World Market: the board (see below). Kina: one ask for the three chests when opened (none again within 5
// minutes), on ↻ and another world; stale and no-data chests left out of the comparison.
// World Market: one ask for the board when opened (none again within 5 minutes), on ↻ and
// another world; sorting, filtering, searching and paging all in the page, asking nothing.
// Drops: one ask for the feed when opened, on ↻, on the pick and (on the world shown) on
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
  set id(v) {
    this.attrs.id = String(v);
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
  contains(n) {
    for (; n; n = n.parentElement) if (n === this) return true;
    return false;
  }
  matches(part) {
    if (part.startsWith("#")) return this.id === part.slice(1);
    if (part.startsWith(".")) return hasClass(this, part.slice(1));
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
    prices: { enabled: o.prices, world: o.world ?? null, shown: o.shown === undefined ? 1301 : o.shown, worlds: WORLDS, per_page: 50, delay_s: 300, stale_after_s: 900, sorts: ["name", "price", "listings", "observed", "grade", "level", "rarity", "type"], dirs: ["asc", "desc"], priced: ["current", "all"], days: [1, 7, 30], link: o.link || "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current", chests: CHESTS },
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
  // (`launcher`: a page of the launcher, as ui/inshell.js marks it.)
  if (opts.launcher) doc.documentElement.className = "in-shell";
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
  // (`setup`: more of what market_setup answers, as `held`.)
  const state = { setup: { ...setupAnswer(opts), ...opts.setup } };
  // (`dated`: the page's clock goes on with its timers.)
  const Dated = class extends Date {
    constructor(...a) {
      super(...(a.length ? a : [NOW + clock]));
    }
    static now() {
      return NOW + clock;
    }
  };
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
      case "market_suggest":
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
    Date: opts.dated ? Dated : Date,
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
    // (`session`: a Map, kept by the check from one page to the next as the app's run does.)
    sessionStorage: { getItem: (k) => (opts.session && opts.session.get(k)) ?? null, setItem: (k, v) => opts.session && opts.session.set(k, String(v)) },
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
    tauri: { ...(opts.version ? { app: { getVersion: async () => opts.version } } : {}), event: { listen: (name, fn) => ((listeners[name] = listeners[name] || []).push(fn), Promise.resolve(() => {})) } },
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
  vm.runInContext(read("pagekit.js"), ctx, { filename: "pagekit.js" });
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
    // (`more`: a key held with it and the like. Gives the event back: whether it was `prevented`.)
    async key(key, target, more) {
      const t = target || doc.body;
      const e = { type: "keydown", key, target: t, stopped: false, prevented: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...more };
      for (const fn of win.on.keydown || []) if (!e.stopped) fn(e);
      if (!e.stopped) for (const fn of t.on.keydown || []) fn(e);
      if (!e.stopped) for (const fn of doc.on.keydown || []) fn(e);
      await flush();
      return e;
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

// The launcher tells the page it's shown and left as a document is (ui/inshell.js).
async function turned(p, shown) {
  p.ctx.document.hidden = !shown;
  p.state.setup.showing = shown;
  for (const fn of p.ctx.document.on.visibilitychange) fn();
  await p.flush();
}

const hasClass = (n, c) => n.className.split(" ").includes(c);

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
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.type("blade");
  await p.tick(2000);
  await p.key("Enter", p.$("search"));
  await p.emit("market-prices");
  await p.tick(2000);
  assert.deepEqual(p.priceCalls(), [], "nothing while hidden");
});

await check("Shown: still nothing until the player asks; then one list.", async () => {
  // Shown: still nothing until the player asks; then one list.
  const p = await page();
  await turned(p, true);
  await p.emit("market-prices", true);
  await p.emit("market-world", null);
  p.run("window.on.focus.forEach((f) => f())");
  await p.tick(5000);
  assert.deepEqual(p.priceCalls(), [], "nothing at load, as it's shown, on focus or on a timer");
  await p.click(p.button("p-empty", "Show the current asks"));
  assert.deepEqual(p.priceCalls().map((c) => c.cmd), ["market_prices"]);
  assert.equal(p.priceCalls()[0].args.ask.world, 1301);
  assert.equal(p.rows().length, 2);
  // The credit line and its link, always.
  assert.ok(!p.$("p-credit").hidden && p.$("credit-said").textContent.includes("A2-Tracker's public view"));
  // Closed (its button), then Esc: nothing more, whatever is clicked or typed.
  await p.click(p.$("close"));
  const n = p.priceCalls().length;
  await p.click(p.button("p-cols", "Ask"));
  await p.click(p.$("pg-next"));
  await p.type("leaf");
  await p.tick(2000);
  await p.click(p.main(0));
  assert.equal(p.priceCalls().length, n, "nothing after the window was closed");
});

await check("Esc closes it too (panel.js hides it): nothing asked after.", async () => {
  // Esc closes it too (panel.js hides it): nothing asked after.
  const p = await page();
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.key("Escape");
  const n = p.priceCalls().length;
  await p.type("leaf");
  await p.tick(2000);
  await p.click(p.$("pg-next"));
  assert.equal(p.priceCalls().length, n);
});

// ---------------------------------------------------------------- the list and its controls

await check("a late answer for a view left isn't shown", async () => {
  // Sorted by listings; Ask clicked (its answer slow), then Listed again before it came:
  // the price-sorted answer, landing late, isn't shown under the listings head.
  let late = null;
  const p = await page({
    respond: (cmd, args) => {
      if (cmd === "market_prices" && args.ask.sort === "price") return new Promise((r) => (late = () => r(listAnswer(args.ask))));
    },
  });
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.button("p-cols", "Listed"));
  assert.equal(p.run("P.list.asked.sort"), "listings");
  await p.click(p.button("p-cols", "Ask"));
  assert.equal(p.run("P.asking") != null, true);
  await p.click(p.button("p-cols", "Listed"));
  late();
  await p.flush();
  assert.equal(p.run("P.ask.sort"), "listings");
  assert.equal(p.run("P.list.asked.sort"), "listings", "the late answer isn't shown");
  assert.equal(p.run("P.asking"), null);
  assert.equal(p.button("p-cols", "Listed").parentElement.getAttribute("aria-sort"), "descending");
});

await check("Typing asks for no search, however long it rests; Enter does, once; an item opened after typing stays open.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.type("a");
  await p.click(p.main(0));
  assert.equal(p.run("P.view"), "item");
  const n = p.calls.filter((c) => c.cmd === "market_prices").length;
  await p.tick(1000);
  assert.equal(p.run("P.view"), "item", "the item stays open");
  assert.equal(p.calls.filter((c) => c.cmd === "market_prices").length, n, "no search sent");
  // Back (Esc), then typing: nothing asked for it, till Enter.
  await p.key("Escape");
  assert.equal(p.run("P.view"), "list");
  await p.type("test");
  await p.tick(300);
  await p.type("tests");
  await p.tick(60_000);
  assert.equal(p.calls.filter((c) => c.cmd === "market_prices").length, n, "typing asks nothing");
  await p.key("Enter", p.$("search"));
  await p.tick(60_000);
  const asks = p.calls.filter((c) => c.cmd === "market_prices");
  assert.equal(asks.length, n + 1);
  assert.equal(asks.at(-1).args.ask.q, "tests");
});

await check("a pick from a list is asked for once it settles", async () => {
  // A filter or a world picked with the arrow keys (a change at each press) is asked for once,
  // when it settles.
  const p = await page();
  await p.click(p.button("p-empty", "Show the current asks"));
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

await check("A 429 with no list: no ↻ nor Try again till its time has passed; then both.", async () => {
  // A 429 with no list: no ↻ nor Try again till its time has passed; then both.
  const p = await page({ respond: (cmd) => (cmd === "market_prices" ? { __refuse: refusal("wait", { wait_s: 60 }) } : undefined) });
  await p.click(p.button("p-empty", "Show the current asks"));
  assert.ok(p.$("p-again").hidden);
  assert.ok(p.$("p-empty").textContent.includes("A2-Tracker asked us to wait 60 s"));
  assert.ok(!p.$("p-empty").all().some((n) => n.textContent === "Try again"));
  p.run("P.error.at -= 61_000; drawPrices()");
  assert.ok(!p.$("p-again").hidden, "↻ once the wait is over");
  assert.ok(p.$("p-empty").all().some((n) => n.textContent === "Try again"));
  // A level that isn't one, with a refusal over a list shown: both said.
  p.run(`P.list = ${JSON.stringify(listAnswer({ world: 1301 }))}; P.error = { ...P.error, at: Date.now() }; P.levelWhy = "a level is a number from 0 to 200"; drawPrices()`);
  const warn = p.$("p-warn").textContent;
  assert.ok(warn.includes("A level is a number") && warn.includes("asked us to wait"), warn);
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
  await p.click(p.button("p-empty", "Show the current asks"));
  const world = p.$("world");
  world.value = "2503";
  world.fire("change");
  await p.tick(600);
  assert.equal(p.run("P.list.world"), 1301);
  await p.click(p.main(0));
  const ask = p.$("i-ask").textContent;
  assert.ok(ask.includes("Lowest ask on Otherworld"), ask);
  assert.ok(!ask.includes("1,200"), `not Testworld's ask: ${ask}`);
  assert.ok(ask.includes("Couldn't be read") && !ask.includes("no ask seen"), ask);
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
  await p.click(p.button("p-empty", "Show the current asks"));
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
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  const chart = p.$("i-chart").children[0];
  assert.equal(chart.localName, "svg");
  const of = (cls) => chart.all().filter((n) => n.className === cls);
  assert.equal(of("ch-band").length, 1, "the hours' band");
  assert.equal(of("ch-line").length, 2, "the hours' line and the asks' steps");
  assert.ok(chart.getAttribute("aria-label").startsWith("Hourly, then seen,"), chart.getAttribute("aria-label"));
  assert.ok(of("ch-label").some((n) => n.textContent === "3,000"), "the asks' height is on the axis");
  chart.fire("focus");
  assert.ok(p.$("i-read").textContent.includes("Lowest ask3,000"), p.$("i-read").textContent);
  assert.ok(p.$("i-chart-note").textContent.includes("The steps"), p.$("i-chart-note").textContent);
});

await check("The chart zooms and moves (the wheel, + and -, a drag; back by a double click, 0 or Reset), asking nothing, drawn at most once a frame.", async () => {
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
  await p.click(p.button("p-empty", "Show the current asks"));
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
  assert.equal(p.$("i-read").textContent, "Point at the chart to read an hour or an ask.", "one short line over the figures");
  assert.ok(p.$("i-chart-note").textContent.includes("double-click or 0"), "how it's drawn says how to zoom and go back");
  assert.ok(p.$("i-chart-note").textContent.includes("not the page"), "and that the wheel is the chart's");
  assert.ok(p.$("i-chart-note").textContent.includes("the arrow keys"), "and how the keys read it");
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
  assert.ok(/Showing .* of 7 days/.test(p.$("i-zoom").textContent), p.$("i-zoom").textContent);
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
  // The keys: + and - about what's read, 0 back; the arrows still read; Reset too.
  chart.fire("focus");
  chart.fire("keydown", { key: "+" });
  await p.tick(20);
  assert.equal(width(view()), width(whole) / 2);
  chart.fire("keydown", { key: "+" });
  chart.fire("keydown", { key: "-" });
  await p.tick(20);
  assert.equal(width(view()), width(whole) / 2);
  chart.fire("keydown", { key: "ArrowLeft" });
  assert.ok(p.$("i-read").textContent.includes("Lowest ask"), p.$("i-read").textContent);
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
  assert.ok(p.$("i-read").textContent.includes("Lowest ask2,900"), p.$("i-read").textContent);
  assert.deepEqual(p.$("i-period").children.filter((r) => r.classList.contains("on")).map((r) => r.children[0].textContent), ["Lowest ask"]);
  for (let i = 0; i < 10; i++) wheel(-100, xOf(gapFrom + 1.5 * H));
  await p.tick(20);
  chart.fire("pointermove", { clientX: xOf(gapFrom + 1.5 * H) });
  assert.ok(p.$("i-read").textContent.includes("No ask seen"), p.$("i-read").textContent);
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
  await p.click(p.button("p-empty", "Show the current asks"));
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
  assert.ok(p.$("i-hist-said").textContent.includes("Still busy"));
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
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  assert.equal(n, 1);
  assert.ok(p.$("i-hist-said").textContent.includes("Asking once more at"));
  await p.tick(61_000);
  assert.equal(n, 2);
  await p.tick(600_000);
  assert.equal(n, 2);
});

await check("A busy history's retry while the window is closed: not asked.", async () => {
  // A busy history's retry while the window is closed: not asked.
  const p = await page({ respond: (cmd) => (cmd === "market_item_history" ? { __refuse: refusal("history_busy", { wait_s: 45 }) } : undefined) });
  await p.click(p.button("p-empty", "Show the current asks"));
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
  await p.click(p.button("p-empty", "Show the current asks"));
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
  assert.ok(p.$("i-alert-said").textContent.includes("None set"), p.$("i-alert-said").textContent);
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

await check("A star asks nothing of A2-Tracker; Favourites asks once, for them all, naming none.", async () => {
  const p = await page({ respond: favRespond });
  await p.click(p.button("p-empty", "Show the current asks"));
  const n = p.priceCalls().length;
  const s = p.star(100000001, "p-rows");
  assert.equal(s.getAttribute("aria-pressed"), "false");
  assert.ok(s.getAttribute("aria-label").includes("Test item 100000001"), s.getAttribute("aria-label"));
  await p.click(s);
  await p.click(p.star(100000002, "p-rows"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_favourite").map((c) => c.args), [{ item: 100000001, on: true }, { item: 100000002, on: true }]);
  assert.equal(p.priceCalls().length, n, "a star asks nothing");
  assert.equal(p.star(100000001, "p-rows").getAttribute("aria-pressed"), "true");
  assert.ok(hasClass(p.star(100000001, "p-rows").children[0], "i-star") && hasClass(p.star(100000002, "p-rows").children[0], "i-star"), "filled");
  // Favourites: one list, for the favourites (the page sends no IDs: the app has them).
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
  await p.click(p.button("p-cols", "Ask"));
  assert.equal(p.priceCalls().length, n + 2);
  assert.deepEqual(p.priceCalls().at(-1).args.ask, { world: 1301, page: 1, sort: "price", dir: "asc", favourites: true });
  // Search again: its own list, as it was, nothing asked.
  await p.click(p.button("tabs", "Search"));
  assert.equal(p.priceCalls().length, n + 2);
  assert.ok(!p.$("tools").hidden);
  assert.equal(p.run("P.ask.favourites"), undefined);
  assert.equal(p.run("P.ask.sort"), "name");
  // A star taken off in Search asks nothing; Favourites (one page) loses its row, and
  // opened again asks nothing. One added in Search: the new set is asked for as it opens.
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

await check("Asked for with the keys on the button in the list's place: they go on from the first row; not if they went elsewhere.", async () => {
  for (const elsewhere of [false, true]) {
    const p = await page();
    const ask = p.button("p-empty", "Show the current asks");
    ask.focus();
    const asked = p.click(ask);
    // (As a browser has it: what's taken away has the keys no more.)
    p.ctx.document.activeElement = elsewhere ? p.$("search") : p.ctx.document.body;
    await asked;
    assert.ok(p.rows().length);
    assert.ok(p.ctx.document.activeElement === (elsewhere ? p.$("search") : p.main(0)), `on ${p.ctx.document.activeElement.className}`);
  }
});

await check("A star taken off in Favourites takes its row away at once, and asks nothing.", async () => {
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
  assert.ok(p.$("p-empty").textContent.includes("No favourites yet"), p.$("p-empty").textContent);
  assert.ok(p.$("p-again").hidden, "nothing to ask for again");
  // The tab picked again: nothing to ask for.
  await p.click(p.$("fav-tab"));
  assert.equal(p.priceCalls().length, n);
});

await check("Favourites asks nothing at load, hidden, or until the player picks it.", async () => {
  // Opened last on Favourites, its page loading hidden at the app's start.
  const p = await page({ showing: false, favourites: [100000001], stored: { "market-tab": "favourites" }, respond: favRespond });
  assert.equal(p.run("tab"), "favourites");
  await p.click(p.$("fav-tab"));
  await p.key("2");
  await p.emit("market-prices");
  await p.tick(5000);
  assert.deepEqual(p.priceCalls(), [], "nothing while hidden");
  // Shown: still nothing till the player asks.
  const q = await page({ favourites: [100000001], stored: { "market-tab": "favourites" }, respond: favRespond });
  await turned(q, true);
  q.run("window.on.focus.forEach((f) => f())");
  await q.tick(5000);
  assert.deepEqual(q.priceCalls(), []);
  assert.ok(q.$("p-empty").textContent.includes("your 1 favourite"), q.$("p-empty").textContent);
  await q.click(q.button("p-empty", "Show their prices"));
  assert.equal(q.priceCalls().length, 1);
  assert.equal(q.priceCalls()[0].args.ask.favourites, true);
  // Closed: nothing more, whatever is clicked.
  await q.click(q.$("close"));
  await q.click(q.$("fav-tab"));
  await q.click(q.button("p-cols", "Ask"));
  assert.equal(q.priceCalls().length, 1);
});

await check("No favourites: Favourites says how to add one, and asks nothing.", async () => {
  const p = await page({ respond: favRespond });
  await p.click(p.$("fav-tab"));
  assert.deepEqual(p.priceCalls(), []);
  assert.ok(p.$("p-empty").textContent.includes("Click the star by an item"), p.$("p-empty").textContent);
  await p.click(p.button("p-empty", "Go to Search"));
  assert.equal(p.run("tab"), "market");
});

await check("An item opened from Favourites: its own view with its star; back returns there.", async () => {
  const p = await page({ favourites: [100000001, 100000002], respond: favRespond });
  await p.click(p.$("fav-tab"));
  const lists = p.calls.filter((c) => c.cmd === "market_prices").length;
  await p.click(p.main(0));
  assert.equal(p.run("P.view"), "item");
  assert.equal(p.$("i-back").textContent, "Favourites");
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
  await p.click(p.button("p-empty", "Show the current asks"));
  const s = p.star(100000001, "p-rows");
  assert.ok(s.title.includes("full"), s.title);
  await p.click(s);
  assert.ok(p.$("copied").textContent.includes("100 favourites"), p.$("copied").textContent);
  assert.equal(p.star(100000001, "p-rows").getAttribute("aria-pressed"), "false");
  await p.click(p.$("fav-tab"));
  assert.ok(!p.$("fav-note").hidden && p.$("fav-note").textContent.includes("the most kept"), p.$("fav-note").textContent);
});

await check("Prices off: Favourites is the app's own data for them, nothing asked of A2-Tracker.", async () => {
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
  assert.ok(p.$("results-empty").textContent.includes("No favourites yet"));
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

await check("Search picked again: a pick made in it meanwhile is asked for; a world that changed on its own (yours learned) isn't.", async () => {
  const p = await page({ favourites: [100000001], respond: favRespond });
  await p.click(p.button("p-empty", "Show the current asks"));
  assert.equal(marketAsks(p).length, 1);
  // A filter picked, then Favourites before it settles: that tab is asked for as it opens;
  // the filter, once Search is back.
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
  // The same with a world: saved as it settles, asked for in Search when it's back.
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
  // Back to yours; then on My trades the meter learns your server is another: the
  // window's focus reads it, and Search picked again asks nothing (↻ does).
  world.value = "";
  world.fire("change");
  await p.tick(600);
  const m = marketAsks(p).length;
  await p.key("3");
  p.state.setup.your_server = 2503;
  p.state.setup.prices.shown = 2503;
  await focusWindow(p);
  await p.key("1");
  await p.click(p.button("tabs", "Favourites"));
  await p.click(p.button("tabs", "Search"));
  assert.equal(marketAsks(p).length, m, "nothing asked of [market]");
  assert.equal(marketAsks(p).filter((c) => c.args.ask.world === 2503).length, 1, "only the world picked was asked for, never the one learned");
  assert.ok(p.$("p-status").textContent.includes("another world than the one picked: reading it again asks for it"), p.$("p-status").textContent);
});

await check("A Search search still coming when another tab is picked: asked again (the app's kept answer) when Search is back.", async () => {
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
  // Its list there now: picking Search again asks nothing more.
  await p.key("2");
  await p.key("1");
  assert.equal(marketAsks(p).length, 2);
});

await check("A star taken off in Favourites (one page): picking the tab again asks nothing; on more pages it does.", async () => {
  const p = await page({ favourites: [100000001, 100000003], respond: favRespond });
  await p.click(p.$("fav-tab"));
  assert.equal(favAsks(p).length, 1);
  await p.click(p.star(100000001, "p-rows"));
  await p.key("2");
  await p.click(p.button("tabs", "Search"));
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

await check("A star taken off while Favourites's list is coming: the late answer doesn't bring its row back.", async () => {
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
  await p.click(p.button("p-cols", "Ask"));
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

await check("A favourite A2-Tracker doesn't list still has its row in Favourites (to open, or take its star off), counted.", async () => {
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

await check("Favourites: after 5 minutes picking it asks again (not before); a world and a page ask for the favourites.", async () => {
  const p = await page({ favourites: [100000001, 100000002], respond: (cmd, args, state) => (cmd === "market_prices" && args.ask.favourites ? favListAnswer(args.ask, state.setup.favourites, 2) : undefined) });
  await p.click(p.$("fav-tab"));
  await p.click(p.button("tabs", "Search"));
  await p.click(p.$("fav-tab"));
  assert.equal(favAsks(p).length, 1, "under 5 minutes: nothing");
  const real = Date.now();
  p.ctx.Date = class extends Date {
    static now() {
      return real + 6 * 60_000;
    }
  };
  await p.click(p.button("tabs", "Search"));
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

await check("No favourites left in Favourites: another world asks nothing.", async () => {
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
  await p.click(p.button("p-empty", "Show the current asks"));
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

// ---------------------------------------------------------------- World Market, Drops and Kina

const tabButton = (p, t) => p.ctx.document.querySelector(`[data-tab="${t}"]`);
const kinaRows = (p) => p.$("k-rows").children;
const boardRows = (p) => p.$("wm-rows").children;
const boardMain = (p, i) => boardRows(p)[i].children[2];
// A row's line one: the icon, the name, then the figures (line two, the last child, apart).
const boardCells = (p, i) => boardMain(p, i).children.filter((n) => !n.className.includes("mk-bsub")).map((n) => n.textContent);
const boardLine2 = (p, i) => boardMain(p, i).children.at(-1);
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
  assert.deepEqual(p.$("tabs").children.map((b) => b.textContent), ["Search", "Favourites", "World Market", "Drops", "Kina", "My trades"]);
});

await check("Kina asks for the chests once, when opened (one request, by ID): not at load, not again within 5 minutes on switching back; ↻ and another world ask.", async () => {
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
  assert.ok(rows[0].className.split(" ").includes("cheapest") && rows[0].textContent.includes("Cheapest"));
  for (const r of [rows[1], rows[2]]) assert.ok(r.textContent.includes("175.00") && r.textContent.includes("+2.3% over the cheapest"), r.textContent);
  assert.ok(rows[0].textContent.includes("Listed 3") && rows[0].textContent.includes("Seen 1m ago"), rows[0].textContent);
  assert.ok(!rows[0].all().some((n) => n.className.includes("mk-kpool")), "no pool line: none given");
  // The currency isn't assumed; how it's rounded is said.
  const note = p.$("k-note").textContent;
  assert.ok(note.includes("doesn't name the currency"), note);
  assert.ok(note.includes("rounded half up to a hundredth") && note.includes("tenth of a percent"), note);
  // The usual line, and A2-Tracker's own page for it.
  assert.ok(p.$("credit-said").textContent.includes("Lowest asks, not sales") && p.$("credit-said").textContent.includes("5 min behind"));
  assert.equal(p.$("credit-link").textContent, "A2-Tracker's Kina pricing");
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

await check("Kina: a stale ask is shown, marked and left out; no ask is no data; a pool is shown when given.", async () => {
  const stale = (item, price, kinah, more) => row(item, price, { name: `Made-up chest ${item}`, market_kind: "kina-chests", chest_kinah: kinah, ...more });
  const p = await page({
    respond: (cmd, args) =>
      cmd === "market_prices" && args.ask.chests
        ? { ...chestsAnswer(args.ask), items: [stale(516130001, 1, 10_000_000, { observed_ms: NOW - 20 * 60_000 }), stale(516140001, 350, 2_000_000, { pool: { median: 300, min: 250, max: 400, servers: 6 } }), stale(516150001, null, 400_000)] }
        : undefined,
  });
  await p.key("5");
  const rows = kinaRows(p);
  assert.ok(rows[0].className.split(" ").includes("stale") && rows[0].textContent.includes("Stale, not compared"), rows[0].textContent);
  assert.ok(rows[0].textContent.includes("0.10"), "a stale ask is still shown");
  assert.ok(rows[1].textContent.includes("Cheapest"), "the only fresh one");
  for (const bit of ["World Market pool, lowest per 1M 125.00", "World Market pool, median per 1M 150.00", "Servers with an ask 6"]) assert.ok(rows[1].textContent.includes(bit), rows[1].textContent);
  assert.ok(rows[2].textContent.includes("no data") && rows[2].textContent.includes("Not compared"), rows[2].textContent);
  assert.ok(!rows[2].textContent.includes("0.00"), "no data is never 0");
});

await check("Kina: an ask with no time it was seen: stale and left out, said so without a time.", async () => {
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
  assert.ok(r.textContent.includes("Seen not knownStale: not known when it was seen, so it's left out of the comparison"), r.textContent);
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
  await r.click(r.button("p-empty", "Show the current asks"));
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

await check("World Market, Drops and Kina ask nothing while the window is hidden, nor with prices off (which each says, and how to turn them on).", async () => {
  // Opened last on one of them: nothing at load, nor when the window is shown.
  for (const t of ["kina", "worldmarket", "drops"]) {
    const q = await page({ stored: { "market-tab": t } });
    await turned(q, true);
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
  assert.ok(off.$("prices-off").textContent.includes("Kina compares") && off.$("prices-off").textContent.includes("Settings, General, Market prices"), off.$("prices-off").textContent);
  for (const [id, name] of [["wm-tab", "World Market is"], ["drops-tab", "Drops is"]]) {
    await off.click(off.$(id));
    const said = off.$("prices-off").textContent;
    assert.ok(said.includes(name) && said.includes("nothing is asked") && said.includes("Settings, General, Market prices"), said);
    assert.equal(off.$("results-box").hidden, true);
    assert.equal(off.$("wm").hidden, true);
    assert.equal(off.$("drops").hidden, true);
  }
  await off.key("1");
  assert.equal(off.$("prices-off").textContent, "Market prices are off, so nothing is asked of A2-Tracker. The switch is in Settings, General, Market prices.", "Search's own words");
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

await check("World Market asks for the board once, when opened (one request, the world shown): not again within 5 minutes; ↻ and another world ask; sorting, filtering, searching, paging, the way and the basis ask nothing.", async () => {
  const p = await page();
  await p.key("3");
  assert.deepEqual(p.priceCalls(), [{ cmd: "market_board", args: { world: 1301 } }]);
  assert.equal(p.$("wm").hidden, false);
  assert.equal(p.$("p-list").hidden, true);
  assert.equal(p.$("tools").hidden, true, "[market]'s search isn't the board's");
  assert.equal(boardRows(p).length, 50);
  await p.click(p.button("wm-cols", "Yours"));
  await p.click(p.$("wm-next"));
  await p.click(p.button("wm-dir", "Buy there, sell here"));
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

await check("World Market: the whole board in the page: sorted over every row (no data last both ways), 50 a page, each filter; the estimate both ways on the basis the terms give, with its switch; the terms as given; its links.", async () => {
  const p = await page();
  await p.key("3");
  // The line over it, short (one line): the pool, its worlds, the World Market not open, so by
  // the pool's median; in full words, with the pool's worlds, in its tooltip.
  assert.deepEqual(p.$("wm-pool").children.map((n) => n.textContent), ["Made-up pool World Market pool, 2 worlds", "Not open yet World Market, opens 2027-01-15", "25% Its fee, yours 10%"]);
  const pool = p.$("wm-pool").title;
  assert.ok(pool.includes("World Market pool: Made-up pool · 2 worlds") && pool.includes("isn't open yet") && pool.includes("by the pool's median ask (auto)") && pool.includes("the pool's worlds: Testworld, Otherworld"), pool);
  // At least 3 of the pool's worlds with an ask (as it opens): 58 of the 60; the most profit
  // first: 1,000 × (1 − 0.25) − 100 = +650, 650.0% of 100.
  assert.equal(p.$("wm-pg-said").textContent, "Page 1 of 2, 58 items of 60");
  assert.deepEqual(boardCells(p, 0).slice(2), ["+650", "+650.0%", "100", "1,000", "2,000", "your world", "900", "lowest", "no data", "no data"]);
  assert.ok(boardCells(p, 0)[1].startsWith("Made-up item 300000000"), boardCells(p, 0)[1]);
  // The last page: the row with no estimate (no ask on your world) last.
  await p.click(p.$("wm-last"));
  assert.equal(boardRows(p).length, 8);
  assert.equal(boardItems(p).at(-1), 300000101);
  assert.deepEqual(boardCells(p, 7).slice(2, 5), ["no data", "no data", "no data"]);
  // The other way: over every row (not the page), the lowest first, no data still last.
  await p.click(p.button("wm-cols", "Profit"));
  assert.equal(p.run("BV.page"), 1);
  assert.equal(boardItems(p)[0], 300000056);
  await p.click(p.$("wm-last"));
  assert.equal(boardItems(p).at(-1), 300000101);
  await p.click(p.$("wm-first"));
  await p.click(p.button("wm-cols", "Profit"));
  // Each filter.
  await p.click(p.$("wm-filters-open"));
  assert.equal(p.$("wm-filters").hidden, false);
  await pick(p, "wm-least", "0");
  assert.equal(p.$("wm-pg-said").textContent, "Page 1 of 2, 60 items");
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
  assert.equal(p.$("wm-pg-said").textContent, "Page 1 of 2, 51 items of 60", "650 − i ≥ 600, and no estimate left out");
  await pick(p, "wm-profit", "lots");
  assert.ok(p.$("wm-warn").textContent.includes("Profit: a whole number of Kina"), p.$("wm-warn").textContent);
  await pick(p, "wm-profit", "");
  await p.click(p.$("wm-mine"));
  assert.equal(p.$("wm-pg-said").textContent, "Page 1 of 2, 59 items of 60", "not listed on your world: left out");
  assert.equal(p.$("wm-filters-open").textContent, "Filters 2");
  await p.click(p.$("wm-clear"));
  assert.equal(p.$("wm-pg-said").textContent, "Page 1 of 2, 58 items of 60", "cleared: the least servers back to 3");
  // In: your ask × (1 − 0.10) − the pool's median: 156 × 0.9 − 1,000 = −859.6, −860 (−86.0%).
  await p.click(p.button("wm-dir", "Buy there, sell here"));
  assert.equal(p.$("wm-dir").children[1].getAttribute("aria-checked"), "true");
  assert.equal(boardItems(p)[0], 300000056);
  assert.deepEqual(boardCells(p, 0).slice(2, 4), ["−860", "−86.0%"]);
  // By the World Market's own ask: 2,000 × 0.75 − 100 = +1,400.
  await p.click(p.button("wm-dir", "Buy here, sell there"));
  await pick(p, "wm-basis", "world");
  // (The % column short from 1,000%; line two, what a screen reader reads, exact.)
  assert.deepEqual(boardCells(p, 0).slice(2, 4), ["+1,400", "+1400%"]);
  assert.equal(boardLine2(p, 0).children.find((n) => hasClass(n, "s-est")).textContent, "Profit +1,400 (+1400.0%)");
  assert.ok(p.$("wm-pool").title.includes("by the World Market's own lowest ask") && !p.$("wm-pool").title.includes("(auto)"), p.$("wm-pool").title);
  // The note: an estimate from asks, its two formulas with the answer's fees, its rounding; the terms as given.
  const note = p.$("wm-note").textContent;
  for (const bit of ["an estimate from asks, not sales", "basis × (1 − 0.25) − your ask", "your ask × (1 − 0.10) − basis", "rounded half away from zero", "A listing can sell or change", "opens 2027-01-15", "fee 0.25 (25%)", "your world's fee 0.10 (10%)", "sales tax 0.21 (21%)", "registration fee 0.04 (4%)", "7 listings a day", "membership required", "scope: made-up-scope"]) assert.ok(note.includes(bit), bit);
  // A2-Tracker's World Market page, and each item's own.
  assert.equal(p.$("credit-link").textContent, "A2-Tracker's World Market");
  assert.ok(p.$("credit-said").textContent.includes("A2-Tracker's World Market board") && p.$("credit-said").textContent.includes("not sales"));
  await p.click(p.$("credit-link"));
  await p.click(boardRows(p)[0].children[3].children[0]);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "open_market_link").map((c) => c.args.url), ["https://a2-tracker.com/world-market", `https://a2-tracker.com/item/${boardItems(p)[0]}`]);
  assert.equal(p.priceCalls().length, 1, "none of it asked anything");
});

await check("World Market once the World Market is open: by its own ask (auto), with the switch to the median; no terms: no estimate.", async () => {
  const open = await page({ respond: (cmd, args) => (cmd === "market_board" ? boardAnswer(args.world, BOARD_ROWS(), { ...TERMS, open: true }) : undefined) });
  await open.key("3");
  assert.ok(open.$("wm-pool").children[1].textContent === "Open World Market", open.$("wm-pool").textContent);
  assert.ok(open.$("wm-pool").title.includes("the World Market is open") && open.$("wm-pool").title.includes("by the World Market's own lowest ask (auto)"), open.$("wm-pool").title);
  assert.deepEqual(boardCells(open, 0).slice(2, 4), ["+1,400", "+1400%"]);
  assert.deepEqual(open.$("wm-basis").options.map((o) => o.textContent), ["Automatic: WM ask", "World Market ask", "Pool median"]);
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

await check("World Market: a stale ask (your world's or the World Market's, seen longer ago than the answer's stale time, or not known when) is marked as Search marks one, still shown, counted and sorted; an estimate resting on one is in italics and says so; a fresh row has no mark.", async () => {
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
  for (const q of [p, fresh]) await q.click(q.button("wm-cols", "Yours"));
  await same("by your ask");
  for (const q of [p, fresh]) await q.click(q.button("wm-cols", "Yours"));
  await same("by your ask, the other way");
  for (const q of [p, fresh]) await q.click(q.button("wm-cols", "Profit"));
  for (const q of [p, fresh]) {
    await q.click(q.$("wm-filters-open"));
    await pick(q, "wm-profit", "640");
  }
  await same("profit at least 640");
  assert.equal(p.$("wm-pg-said").textContent, "Page 1 of 1, 11 items of 60", "the stale row still counts: 650 − i ≥ 640");
  for (const q of [p, fresh]) await pick(q, "wm-profit", "");
  // Your ask stale: marked (the warning colour's class and "!", as Search's rows; the "!" in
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
  assert.equal(line2.children[0].textContent, "Profit +650 (+650.0%)");
  assert.ok(hasClass(line2.children[1], "s-stale") && hasClass(line2.children[1], "stale") && line2.children[1].textContent === "From a stale ask", line2.children[1].textContent);
  assert.ok(hasClass(boardCell(p, i, "s-yours"), "stale"));
  assert.equal(boardCell(p, i, "s-yours").textContent, "Yours 100! (stale: seen 20m ago)");
  let title = boardMain(p, i).title;
  assert.ok(/your world's lowest ask: 100 \(2 listings\) · seen .+ · stale: seen over 15 minutes ago/.test(title), title);
  assert.ok(title.includes(": from asks, not sales · from a stale ask"), title);
  // The World Market's ask stale, the estimate by the pool's median (it isn't open): the ask
  // marked, the estimate not; the one not known when seen, said so.
  i = boardAt(p, 300000001);
  assert.ok(hasClass(boardCell(p, i, "c-wm"), "stale") && boardCell(p, i, "c-wm").textContent === "2,000!");
  assert.ok(hasClass(boardCell(p, i, "s-wm"), "stale"));
  assert.equal(boardCell(p, i, "s-wm").textContent, "WM 2,000! (stale: seen 20m ago)");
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
    assert.ok(hasClass(boardCell(p, i, "c-profit"), "on-stale") && boardLine2(p, i).children[1].textContent === "From a stale ask", `item ${item}`);
  }
  assert.ok(!hasClass(boardCell(p, boardAt(p, 300000003), "c-profit"), "on-stale"));
  // The note under the table says what the mark means (both kinds of stale), in the answer's
  // own stale time.
  assert.ok(p.$("wm-note").textContent.includes("“!”: a stale ask (seen over 15 minutes ago, or not known when it was seen), still shown and counted; an estimate from one is in italics"), p.$("wm-note").textContent);
  assert.ok(!fresh.$("wm-rows").textContent.includes("!"), "no mark on a board with every ask fresh");
});

await check("World Market: stale by the answer's own stale time, not a fixed one.", async () => {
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
        r[0].yours.observed_ms = Date.now() - 100_000;
        return { ...boardAnswer(args.world, r), stale_after_s: after };
      },
    });
    await q.key("3");
    const j = boardAt(q, 300000000);
    assert.ok(hasClass(boardCell(q, j, "c-yours"), "stale"), `100 s old, stale by ${after} s`);
    assert.ok(boardMain(q, j).title.includes(`stale: seen over ${words} ago`), boardMain(q, j).title);
    assert.ok(q.$("wm-note").textContent.includes(`(seen over ${words} ago, or not known when it was seen)`), q.$("wm-note").textContent);
    assert.ok(!/\b1 minutes\b|\bover 2 minutes\b/.test(q.$("wm-note").textContent + boardMain(q, j).title), "no rounded or ungrammatical minutes");
    assert.equal(boardCell(q, j, "s-yours").textContent, "Yours 100! (stale: seen 1m ago)");
  }
});

await check("World Market: big figures fit their narrow columns: short from a million (\"12.3M\"), the stale \"!\" after it in a place of its own; line two (what a screen reader reads, whole on focus) and the tooltip exact.", async () => {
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
  assert.equal(boardCell(p, i, "s-est").textContent, "Profit +2,654,322 (+21.5%)");
  assert.equal(boardCell(p, i, "s-yours").textContent, "Yours 12,345,678! (stale: seen 20m ago)");
  assert.equal(boardCell(p, i, "s-med").textContent, "Pool med. 20,000,000");
  assert.equal(boardCell(p, i, "s-wm").textContent, "WM 30,000,000");
  // (In sight as short as its column has it: the sheet shows that in the exact one's place.)
  assert.equal(boardCell(p, i, "s-wm").children[0].dataset.short, "30M");
  const title = boardMain(p, i).title;
  assert.ok(title.includes("your world's lowest ask: 12,345,678") && title.includes("+2,654,322 (+21.5%)"), title);
  i = boardAt(p, 300000201);
  assert.deepEqual(boardCells(p, i).slice(2, 7), ["+627M", "+507.5%", "123M", "1B", "1.5B"]);
  assert.equal(boardCell(p, i, "s-est").textContent, "Profit +626,543,210 (+507.5%)");
  // No column's figure is longer than the widest of the small ones ("−999,999", "+999.9%").
  for (let j = 0; j < boardRows(p).length; j++) {
    for (const c of ["c-profit", "c-pct", "c-yours", "c-med", "c-wm", "c-low", "c-region", "c-global"]) {
      const t = boardCell(p, j, c).children[0].textContent;
      assert.ok(t.length <= 8 || t === "no data", `${c}: ${t}`);
    }
  }
});

await check("World Market: the basis picker says what automatic goes by now, in its list and in full in its title.", async () => {
  const p = await page();
  await p.key("3");
  assert.deepEqual(p.$("wm-basis").options.map((o) => [o.value, o.textContent]), [["auto", "Automatic: pool median"], ["world", "World Market ask"], ["median", "Pool median"]]);
  assert.ok(p.$("wm-basis").title.includes("(now: the pool's median)"), p.$("wm-basis").title);
  const asked = p.priceCalls().length;
  await pick(p, "wm-basis", "world");
  assert.equal(p.$("wm-basis").value, "world");
  assert.equal(p.priceCalls().length, asked, "nothing asked");
});

// Enough of CSS to read market.css's rules: each rule's selectors (without the html.in-shell
// they all begin with) and body, with the widths of the panel (@container main), in rem, that
// it's for; other at-rules' blocks are skipped.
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
  // (":is(a, b) c" is "a c" and "b c".)
  const each = (s) => {
    const m = /:is\(([^()]*)\)/.exec(s);
    return m ? m[1].split(",").flatMap((one) => each(s.slice(0, m.index) + one.trim() + s.slice(m.index + m[0].length))) : [s];
  };
  const walk = (from, to, media) => {
    let i = from;
    while (i < to) {
      const open = src.indexOf("{", i);
      if (open < 0 || open >= to) break;
      const head = src.slice(i, open).trim();
      if (head.startsWith("@")) {
        const end = blockEnd(open);
        if (head.startsWith("@container main")) {
          const min = /min-width:\s*(\d+)rem/.exec(head);
          const max = /max-width:\s*(\d+)rem/.exec(head);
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
        out.push({ selectors: selectors.flatMap((s) => each(s.trim().replace(/\s+/g, " ").replace(/^html\.in-shell /, ""))), body: src.slice(open + 1, close), media });
        i = close + 1;
      }
    }
  };
  walk(0, src.length, { min: 0, max: Infinity });
  return out;
}

await check("World Market's rows are two lines: line one the star, the pin, the icon, the name (its column takes what the others leave: no fixed width), the columns, the links; line two the figures with no column, on one line cut at its end. At each width every figure is shown once, a column or on line two; at 50 rem the estimate, its percentage, your ask and the pool's median are columns, from 64 the World Market's ask and where it's cheaper too, from 82 all of them.", async () => {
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
    for (const [prop, v] of HIDDEN_READ) assert.equal(value(w, selector, prop), v, `${selector} at ${w} rem: ${prop}`);
    assert.ok(shown(w, selector), `${selector} at ${w} rem: still read`);
    return true;
  };
  // Line two: one line, cut with an ellipsis, under the name and the columns; whole on focus,
  // every figure shown, a gap between, and the name whole too.
  const sub = rules.find((r) => r.selectors.includes(".mk-bsub") && r.media.min === 0 && r.media.max === Infinity);
  for (const [prop, v] of [["white-space", "nowrap"], ["overflow", "hidden"], ["text-overflow", "ellipsis"], ["grid-row", "2"], ["grid-column", "2 / -1"], ["position", "relative"]]) assert.equal(decl(sub, prop), v, prop);
  for (const w of [50, 70, 90, 119]) {
    const F = ".mk-brow .mk-prow-main:focus-visible";
    for (const [prop, v] of [["white-space", "normal"], ["position", "relative"], ["width", "auto"], ["height", "auto"], ["clip-path", "none"]]) assert.equal(value(w, `${F} .mk-bsub`, prop), v, `focus at ${w} rem: line two ${prop}`);
    for (const [prop, v] of [["position", "static"], ["width", "auto"], ["height", "auto"], ["overflow", "visible"], ["clip-path", "none"]]) assert.equal(value(w, `${F} .mk-bsub > span`, prop), v, `focus at ${w} rem: a figure's ${prop}`);
    assert.equal(value(w, `${F} .mk-bsub > span + span::before`, "content"), '" "');
    assert.equal(value(w, `${F} .mk-name`, "white-space"), "normal", `focus at ${w} rem: the name whole`);
  }
  // The name: never a fixed width (its column is what's left).
  for (const r of rules.filter((r) => r.selectors.some((s) => /mk-(brow|board)/.test(s) && /c-name|mk-name/.test(s)))) assert.equal(decl(r, "width") ?? decl(r, "max-width"), null, r.selectors.join(", "));
  // A column's cell: the figure cut only at its own end, the stale mark in a place of its own.
  for (const [prop, v] of [["min-width", "0"], ["overflow", "hidden"], ["text-overflow", "ellipsis"]]) assert.equal(value(50, ".mk-brow .mk-fig", prop), v, `the figure: ${prop}`);
  assert.equal(value(50, ".mk-brow .mk-stale-mark", "flex"), "none", "the mark never shrinks");
  // An estimate from a stale ask: readable (no opacity), in italics, in the muted colour.
  assert.equal(value(50, ".c-profit.on-stale", "opacity"), null);
  assert.equal(value(50, ".c-profit.on-stale", "font-style"), "italic");
  assert.equal(value(50, ".c-profit.on-stale", "color"), "var(--t2)");
  // (38 rem: a small window of the page's own.)
  assert.equal(value(38, ".mk-bsub > .s-est + .s-yours ~ .s-wm::before", "content"), '" "', "past your ask and the median, shown there, a gap");
  for (const [w, want] of [[38, ["profit", "pct"]], [50, ["profit", "pct", "yours", "med"]], [70, ["profit", "pct", "yours", "med", "wm", "cheaper"]], [90, FIGS], [119, FIGS]]) {
    const cols = FIGS.filter((k) => shown(w, `.c-${k}`));
    assert.deepEqual(cols, want, `columns at ${w} rem`);
    for (const k of cols) assert.equal(value(w, `.c-${k}`, "display"), "flex", `the cell of ${k} at ${w} rem`);
    for (const k of FIGS) assert.equal(shown(w, `.h-${k}`), shown(w, `.c-${k}`), `the head of ${k} at ${w} rem`);
    // Every figure on line two: those with a column hidden but read, the rest shown.
    const below = LINE2.filter((k) => !hiddenRead(w, `.mk-bsub .s-${k}`));
    for (const k of FIGS) assert.equal(cols.includes(k) + below.includes(line2Of(k)), 1, `${k} shown once at ${w} rem`);
    // The figures' tracks: the icon, the name's (what's left), one for each column.
    const tracks = value(w, ".mk-board", "--pcols").replace(/calc\([^()]*var\(--u\)\)/g, "u").replace(/minmax\([^)]*\)/g, (m) => m.replace(/\s/g, "")).split(/\s+/);
    assert.equal(tracks[1], w < 108 ? "minmax(0,1fr)" : "minmax(0,u)", `the name's track at ${w} rem`);
    assert.equal(tracks.length, 2 + cols.length, `tracks at ${w} rem`);
    // The estimate first and never shown, so the second figure is the first that can show:
    // no gap before it. Those with a column come next, so the first one shown past them is the
    // one without a gap.
    assert.equal(value(w, ".mk-bsub > .s-est + span::before", "content"), "none", `no gap before the second at ${w} rem`);
    const hiddenFirst = LINE2.filter((k) => !below.includes(k));
    assert.deepEqual(LINE2.slice(0, hiddenFirst.length), hiddenFirst, `line two's hidden figures first at ${w} rem`);
    if (below.length && hiddenFirst.length > 1) assert.equal(value(w, `.mk-bsub > .s-est + .s-${hiddenFirst[1]} ~ .s-${below[0]}::before`, "content"), "none", `no gap before the first shown at ${w} rem`);
  }
  // Where all of them are columns, line two shows only for the stale note or a chest's (else hidden but
  // read).
  assert.ok(hiddenRead(90, ".mk-bsub:not(:has(.s-chest, .s-stale))"));
  assert.ok(!hiddenRead(70, ".mk-bsub:not(:has(.s-chest, .s-stale))"));
});

await check("World Market: an item opened is the same item view (its world's ask the board's); back returns to the board as it was, asking nothing; Esc too; a star asks nothing.", async () => {
  const p = await page();
  await p.key("3");
  await p.click(p.$("wm-next"));
  await p.click(boardMain(p, 0));
  assert.equal(p.run("P.view"), "item");
  assert.equal(p.$("wm").hidden, true);
  assert.equal(p.$("p-item").hidden, false);
  assert.equal(p.$("i-back").textContent, "World Market");
  const item = p.run("P.item.item");
  assert.deepEqual(p.priceCalls().slice(1).map((c) => [c.cmd, c.args.item, c.args.world]), [["market_item_prices", item, 1301], ["market_item_history", item, 1301]]);
  assert.equal(p.$("credit-link").textContent, "This item on A2-Tracker");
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
  // Search's list and its view are its own: Search opens as it was.
  await p.key("1");
  assert.equal(p.run("P.view"), "list");
  assert.equal(p.$("p-list").hidden, false);
  assert.equal(p.$("wm").hidden, true);
});

await check("Drops asks for the feed once, when opened (every world, as it opens): not again within 5 minutes; the pick (every world or the world shown), ↻, and another world (on the world shown) ask.", async () => {
  const p = await page();
  await p.key("4");
  assert.deepEqual(p.priceCalls(), [{ cmd: "market_drops", args: { all: true } }]);
  assert.equal(p.$("drops").hidden, false);
  assert.deepEqual(p.$("dr-pick").options.map((o) => [o.value, o.textContent]), [["all", "All worlds"], ["world", "Testworld"]]);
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

await check("Drops: newest first, each once; the drop, the ask and the reference named as the feed names it; availability as of the feed's time; the alert's time said to be that; the period as given; a chest's figures never said to be in Kina; links; a row opens its item on its own world.", async () => {
  const p = await page();
  await p.key("4");
  const rows = dropRows(p);
  assert.deepEqual([...rows].map((r) => r.children[0].children[2].dataset.focus), ["drow:d2", "drow:d1", "drow:d3", "drow:d4"], "the newest first; d1 once");
  const [d2, d1, d3, d4] = rows;
  const at = (ms) => p.run(`dateAndTime(${ms})`);
  const short = (ms) => p.run(`when(${ms})`);
  const cell = (d, c) => d.all().find((n) => hasClass(n, c)).textContent;
  assert.ok(d2.textContent.includes("Made-up drop 400000002") && d2.textContent.includes("Otherworld") && d2.textContent.includes("−20.53%"), d2.textContent);
  assert.deepEqual([cell(d2, "d-ask"), cell(d2, "d-was"), cell(d2, "d-before")], ["800 Kinah", "1,000 Kinah made-up previous ask", "1,000 Kinah"]);
  assert.equal(cell(d2, "d-when"), `Unavailable as of ${short(AVAIL)}`);
  assert.ok(d2.children[0].children[2].title.includes(`unavailable as of ${at(AVAIL)}, may have changed since`), d2.children[0].children[2].title);
  assert.equal(cell(d2, "d-sent"), short(NOW - 30_000));
  assert.deepEqual(p.$("dr-cols").children[1].children.map((n) => n.textContent), ["", "Item", "Drop", "Ask", "Was", "Ask before", "Available", "Alert sent"], "what each is, over them");
  assert.ok(cell(d1, "d-was") === "1,000 Kinah made-up 9-day average" && d1.textContent.includes("−20.00%"), d1.textContent);
  assert.ok(d1.textContent.includes("World Market"), "a drop on the World Market says so");
  // A chest's: its own market, never in Kina (nor in the currency the feed gives items).
  assert.ok(d3.className.split(" ").includes("chest") && d3.textContent.includes("Kina chest: not in Kina"), d3.textContent);
  // ...first on its line, which a narrow window cuts at the end.
  const d3sub = d3.all().find((n) => String(n.className).split(" ").includes("mk-sub"));
  assert.ok(d3sub && d3sub.textContent.startsWith("Kina chest: not in Kina, "), d3sub && d3sub.textContent);
  assert.deepEqual([cell(d3, "d-ask"), cell(d3, "d-was")], ["1,500", "1,900 made-up 9-day average"]);
  assert.ok(!d3.textContent.includes("Kinah"), d3.textContent);
  // A world the app doesn't know: only its link.
  assert.ok(d4.textContent.includes("Elsewhere") && cell(d4, "d-when").startsWith("Not given"), d4.textContent);
  assert.equal(d4.children[0].children[2].disabled, true);
  // Over them: the threshold and the period as given, the delay; what they are.
  const head = p.$("dr-head").textContent;
  for (const bit of ["Drops of at least 12% (the feed's own threshold)", `The last 7 days, since ${at(NOW - 7 * 86_400_000)}, until ${at(NOW)}`, "312 recorded", "The newest 100 sent (cut short of those recorded)", `Listings tracked since ${at(NOW - 30 * 86_400_000)}`, "A2-Tracker's delay: 5 min (delayed)"]) assert.ok(head.includes(bit), `${bit} in ${head}`);
  assert.equal(p.$("dr-honest").hidden, false);
  assert.ok(p.$("dr-honest").textContent.includes("asks, not sales") && p.$("dr-honest").textContent.includes("can sell or change before you get there") && p.$("dr-honest").textContent.includes("when the alert was sent, not when the ask was seen"));
  // A2-Tracker's market deals page, and each row's item page.
  assert.equal(p.$("credit-link").textContent, "A2-Tracker's market deals");
  assert.ok(p.$("credit-said").textContent.includes("market drops feed") && p.$("credit-said").textContent.includes("Asks, not sales"));
  await p.click(p.$("credit-link"));
  await p.click(d4.children[0].children[3].children[0]);
  assert.deepEqual(p.calls.filter((c) => c.cmd === "open_market_link").map((c) => c.args.url), ["https://a2-tracker.com/market-deals", "https://a2-tracker.com/item/400000004"]);
  // A row opens its item on its own world (its asks there now: the drop's ask isn't shown as one).
  const n = p.priceCalls().length;
  await p.click(d2.children[0].children[2]);
  assert.deepEqual(p.priceCalls().slice(n).map((c) => [c.cmd, c.args.item, c.args.world]), [["market_item_prices", 400000002, 2503], ["market_item_history", 400000002, 2503]]);
  assert.equal(p.$("i-back").textContent, "Drops");
  assert.ok(p.$("i-ask").textContent.includes("Lowest ask on Otherworld") && p.$("i-ask").textContent.includes("999 Kina") && !p.$("i-ask").textContent.includes("800 Kina"), p.$("i-ask").textContent);
  const m = p.priceCalls().length;
  await p.click(p.$("i-back"));
  assert.equal(p.$("drops").hidden, false);
  assert.equal(p.priceCalls().length, m, "back: nothing asked");
});

await check("My trades: a listing says where it went (your server's market by its name, another's by its number as a guess, the World Market; nothing when it wasn't read), and so does a sale of it; the Kina notes give each market's tax as the game's current rate; an unread listing's notes name its causes.", async () => {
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

await check("My trades: a collection says its market; one fitted to a listing the meter never saw sell says so, with the price worked out (one price or a range), marked a guess; the listing and a sale say it too, apart from what the game said; a collection kept without its market names its listing's; the totals are the Kina collected, never a worked-out price.", async () => {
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
  for (const bit of ["10% on a server's own market and 20% on the World Market", "current tax rate", "may change", "with no sale message", "never saw could still be the one", "cancelled or expired", "Clear this log", "rounding down or up alike", "rests on the same guess"]) assert.ok(subOf(0).title.includes(bit), `${bit} in ${subOf(0).title}`);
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

// ---------------------------------------------------------------- Favourites' price alerts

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

await check("Favourites: its alerts are checked on the read the player asked for, nothing more asked; a met one marks its row, flashes it once and sounds once; a stale ask or no data never meets one; the same figures again neither flash nor sound (the app's kept answer, another order, or back to one); new figures do; nothing on a timer.", async () => {
  const alerts = [{ item: 100000001, below: 1600, above: null }, { item: 100000002, below: 5000, above: null }, { item: 100000003, below: null, above: 1000 }];
  let fetched = NOW;
  let figures = alertRows;
  const p = await page({ favourites: FAV3, alerts, look: { sound: true }, sound: { volume: 60 }, respond: alertRespond(() => fetched, () => figures()) });
  hear(p);
  await p.click(p.$("fav-tab"));
  assert.equal(p.priceCalls().length, 1, "one read: the tab's own");
  const [one, two, three] = FAV3.map((i) => favRow(p, i));
  assert.ok(hasClass(one, "met") && hasClass(one, "flash"), one.className);
  assert.ok(one.textContent.includes("≤ 1,600 Kina, met"), one.textContent);
  assert.ok(one.all().find((n) => hasClass(n, "mk-palert")).title.startsWith("Your alert: ≤ 1,600 Kina\n"), "its thresholds whole in its tooltip (a narrow row cuts the line)");
  assert.ok(!hasClass(two, "met") && two.textContent.includes("≤ 5,000 Kina"), "no data meets nothing");
  assert.ok(!hasClass(three, "met") && !hasClass(three, "flash") && three.textContent.includes("≥ 1,000 Kina"), "a stale ask meets nothing");
  assert.ok(three.all().find((n) => hasClass(n, "mk-palert")).title.includes("stale"));
  assert.deepEqual([heardN(p), p.run("heard[0]"), p.run("soundVolume")], [1, "chime", 0.6], "one sound for the read, at the alert sound's volume");
  assert.ok(!p.$("p-alerts").hidden);
  assert.equal(p.$("p-alerts-said").textContent, "1 of 3 alerts met on this read");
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
  await p.click(p.button("p-cols", "Ask"));
  assert.equal(p.priceCalls().length, 3);
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"));
  fetched = NOW;
  await p.click(p.button("p-cols", "Item"));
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
  await p.click(p.button("p-cols", "Ask"));
  assert.equal(p.priceCalls().length, 6);
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"), "older figures, already checked: marked, no flash");
  assert.equal(heardN(p), 2);
  figures = newer;
  fetched = NOW + 2_000;
  await p.click(p.button("p-cols", "Item"));
  assert.equal(p.priceCalls().length, 7);
  assert.ok(hasClass(favRow(p, 100000001), "met") && !hasClass(favRow(p, 100000001), "flash"));
  assert.equal(heardN(p), 2);
  // Nothing on a timer: a minute on, nothing asked, nothing heard.
  await p.tick(60_000);
  assert.deepEqual([p.priceCalls().length, heardN(p)], [7, 2]);
  // Search's list (no favourites' read) has no alert parts.
  await p.key("1");
  await p.click(p.button("p-empty", "Show the current asks"));
  assert.ok(p.$("p-alerts").hidden);
  assert.ok(p.rows().every((li) => !li.all().some((n) => n.dataset.focus && n.dataset.focus.startsWith("alert:"))));
});

await check("Favourites' alert sound: only with the widget's alert sound and the alert sound on, its choice; never once the window is closed, nor for a stale or no-data ask.", async () => {
  const alerts = [{ item: 100000001, below: 1600, above: null }];
  for (const [o, want] of [[{ look: { sound: false } }, []], [{ look: { sound: true }, sound: { on: false } }, []], [{ look: { sound: true, sound_choice: "Made-up bell.wav" } }, ["Made-up bell.wav"]]]) {
    const p = await page({ favourites: FAV3, alerts, respond: alertRespond(), ...o });
    hear(p);
    await p.click(p.$("fav-tab"));
    assert.deepEqual(JSON.parse(p.run("JSON.stringify(heard)")), want, JSON.stringify(o));
    assert.ok(hasClass(favRow(p, 100000001), "met"), "marked either way");
  }
  // At the volume the app gives (the market pins widget's own is in it): under the least the
  // overall one goes to, and at 0 not at all.
  for (const [volume, want] of [[2, [["chime"], 0.02]], [0, [[], 1]]]) {
    const p = await page({ favourites: FAV3, alerts, look: { sound: true }, sound: { volume }, respond: alertRespond() });
    hear(p);
    await p.click(p.$("fav-tab"));
    assert.deepEqual(JSON.parse(p.run("JSON.stringify([heard, soundVolume])")), want, `at ${volume}`);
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
  assert.equal(r.$("p-alerts-said").textContent, "None of your 2 alerts met on this read");
  // A Kina chest's alert: in its own currency, never called Kina.
  const chestRows = () => [row(516130001, 1710, { name: "Made-up chest", market_kind: "kina-chests" })];
  const k = await page({ favourites: [516130001], alerts: [{ item: 516130001, below: 1800, above: null }], respond: alertRespond(null, chestRows) });
  await k.click(k.$("fav-tab"));
  const kr = favRow(k, 516130001);
  assert.ok(hasClass(kr, "met") && kr.textContent.includes("≤ 1,800 (its own currency), met") && !kr.textContent.includes("1,800 Kina"), kr.textContent);
});

await check("Favourites: a read's flash stays on its rows when a favourite A2-Tracker doesn't list has its name asked of the app (the rows drawn again as it comes); drawn again after that, no flash.", async () => {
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

await check("Favourites: a row's flag sets, changes or clears its alert in place, asking nothing; the item's boxes and the widget's event stay in step; Esc closes its boxes, not the window.", async () => {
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
  await p.click(p.button("p-rows", "Set"));
  assert.ok(favRow(p, 100000001).textContent.includes("whole number of Kina"), favRow(p, 100000001).textContent);
  typeIn(100000001, "below", "1,600");
  typeIn(100000001, "above", "900");
  await p.click(p.button("p-rows", "Set"));
  assert.ok(favRow(p, 100000001).textContent.includes("'at or below' must be under 'at or above'"));
  assert.equal(sets().length, 0);
  // Kept with Enter: its boxes close, the row says it, met on this read (no flash: no new read).
  typeIn(100000001, "above", "");
  await p.key("Enter", box(100000001, "below"));
  assert.deepEqual(sets(), [{ item: 100000001, below: 1600, above: null }]);
  assert.ok(!box(100000001, "below"));
  const r1 = favRow(p, 100000001);
  assert.ok(r1.textContent.includes("≤ 1,600 Kina, met") && hasClass(r1, "met") && !hasClass(r1, "flash"), r1.textContent);
  assert.equal(p.$("p-alerts-said").textContent, "1 of 1 alert met on this read");
  // The item's own boxes say the same; changed there, the row follows.
  await p.click(p.main(0));
  assert.equal(p.$("i-alert-below").value, "1,600");
  assert.ok(p.$("i-alert-said").textContent.includes("the Favourites list is read"), p.$("i-alert-said").textContent);
  p.$("i-alert-below").value = "";
  p.$("i-alert-above").value = "1,400";
  await p.click(p.$("i-alert-set"));
  await p.click(p.$("i-back"));
  assert.ok(favRow(p, 100000001).textContent.includes("≥ 1,400 Kina, met"), favRow(p, 100000001).textContent);
  // Changed again by the row's flag: the item's boxes, opened again, say it as it is now (so
  // their Set can't put the old one back).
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
  assert.ok(favRow(p, 100000001).textContent.includes("Checked on each read of your favourites. Pin it to have the widget check it too"), favRow(p, 100000001).textContent);
  await p.click(favRow(p, 100000001).all().find((x) => x.localName === "button" && x.getAttribute("aria-label") === "close the alert's boxes"));
  const pinned = await page({ favourites: FAV3, pins: [100000001], respond: alertRespond() });
  await pinned.click(pinned.$("fav-tab"));
  const prow = () => pinned.rows().find((li) => li.all().some((x) => x.dataset.star === "100000001"));
  await pinned.click(prow().all().find((x) => x.dataset.focus === "alert:100000001"));
  assert.ok(prow().textContent.includes("Checked on each read of your favourites, and the widget's"), prow().textContent);
  // The widget's settings changed them (the app tells every page): the rows follow.
  await p.emit("market-pins", { pins: [], alerts: [{ item: 100000002, below: 900, above: null }], look: {} });
  assert.ok(!favRow(p, 100000001).all().some((n) => hasClass(n, "mk-palert")));
  assert.ok(favRow(p, 100000002).textContent.includes("≤ 900 Kina"));
  // Cleared in place.
  await p.click(flag(100000002));
  assert.equal(box(100000002, "below").value, "900");
  await p.click(p.button("p-rows", "Clear"));
  assert.deepEqual(sets().at(-1), { item: 100000002, below: null, above: null });
  assert.ok(!favRow(p, 100000002).all().some((n) => hasClass(n, "mk-palert")));
  // Esc in its boxes closes them, the window staying up; the focus back on its flag.
  await p.click(flag(100000003));
  await p.key("Escape", box(100000003, "below"));
  assert.ok(!box(100000003, "below"));
  assert.equal(p.run("up"), true, "the window isn't closed");
  assert.equal(p.ctx.document.activeElement, flag(100000003));
  assert.equal(listAsks(p), n, "setting, changing and clearing alerts asks nothing");
});

await check("Favourites: Only met shows only the rows this read meets, Met first puts them first (kept); neither asks anything.", async () => {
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
  assert.ok(p.$("p-empty").textContent.includes("None of your alerts met on this read"), p.$("p-empty").textContent);
  await p.click(p.button("p-empty", "Show them all"));
  assert.equal(p.rows().length, 3);
  assert.equal(listAsks(p), n, "in the page: nothing asked");
  // Kept: met first from the start next time.
  const q = await page({ favourites: FAV3, alerts, stored: { "market-fav-met-first": "1" }, respond: alertRespond(null, rows3) });
  await q.click(q.$("fav-tab"));
  assert.deepEqual(order(q), [100000003, 100000001, 100000002]);
  assert.equal(q.$("p-met-first").getAttribute("aria-pressed"), "true");
});

// ---------------------------------------------------------------- the market's small helps

await check("Copy name beside [copy ID]: a row's Name, an item's Copy name, the board's and Drops' rows, and with prices off; with no name known it can't be clicked.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "Show the current asks"));
  const acts = p.rows()[0].children.at(-1);
  const signs = (n) => n.children.map((b) => b.textContent || b.children[0].className.match(/i-([a-z-]+)/)[1]);
  assert.deepEqual(signs(acts), ["out", "ID", "copy"]);
  assert.deepEqual(acts.children.map((b) => b.getAttribute("aria-label")), ["open Test item 100000001 on a2-tracker.com", "copy ID 100000001", "copy the name Test item 100000001"], "each says what it is");
  assert.ok(acts.children.every((b) => b.title));
  assert.equal(acts.children[2].getAttribute("aria-label"), "copy the name Test item 100000001");
  // Their room is kept in the heads too, so these stand over their columns: a sign more in a
  // favourite's row, for its alert.
  const css = read("market.css");
  assert.match(css, /\.mk-main \{ --acts: calc\(78 \* var\(--u\)\); \}/);
  assert.match(css, /\.favs \.mk-main \{ --acts: calc\(104 \* var\(--u\)\); \}/);
  assert.match(css, /:is\(\.mk-prow, \.mk-dhead, \.mk-heads\) \{ --cols: [^;]* var\(--acts\);/);
  await p.click(acts.children[2]);
  assert.deepEqual(p.copied, ["Test item 100000001"]);
  assert.ok(p.$("copied").textContent.includes("for the game's market search"), p.$("copied").textContent);
  await p.click(p.main(1));
  await p.click(p.button("i-ask", "Copy name"));
  assert.equal(p.copied.at(-1), "Test item 100000002");
  // An item opened by an ID the app doesn't know: no name, so nothing to copy.
  await p.click(p.$("i-back"));
  await p.type("123456789");
  await p.key("Enter", p.$("search"));
  assert.equal(p.button("i-ask", "Copy name").disabled, true);
  assert.equal(p.button("i-ask", "Copy ID").disabled, false);
  // The World Market board's rows.
  await p.click(p.$("i-back"));
  await p.key("3");
  const brow = p.$("wm-rows").children[0];
  assert.deepEqual(signs(brow.children.at(-1)), ["out", "ID", "copy"]);
  // Prices off: the app's own items.
  const q = await page({ prices: false, respond: (cmd) => (cmd === "market_search" ? [{ item: 100000001, name: "Testblade", grade: "Rare", kind: "gear", level: 20, slot: null }] : undefined) });
  await q.type("testb");
  await q.tick(200);
  // (By signs, as in the priced list: the row's room is for what the item is.)
  const offActs = q.$("results").children[0].children.at(-1);
  assert.deepEqual(offActs.children.slice(1).map((b) => b.getAttribute("aria-label")), ["copy ID 100000001", "copy the name Testblade"]);
  assert.deepEqual(signs(offActs).slice(1), ["ID", "copy"]);
  await q.click(offActs.children[2]);
  assert.deepEqual(q.copied, ["Testblade"]);
});

await check("An item's listing calculator: its fresh ask to start, the fee, the tax and what you'd receive on either market (the game's own figures), asking nothing; never over what was typed; not for a Kina chest.", async () => {
  const p = await page();
  await p.click(p.button("p-empty", "Show the current asks"));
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
  assert.equal(p.button("c-market", "My server").getAttribute("aria-checked"), "true");
  await p.click(p.button("c-market", "World Market"));
  assert.deepEqual(figs(), ["999 Kina", "19 Kina", "200 Kina", "799 Kina", "780 Kina"]);
  assert.equal(p.run("localStorage.getItem('market-calc-on')"), "world");
  // The game's own Settlement screens: 7,490 on the World Market paid 5,992 (its fee 149);
  // 3,990 on the server's market paid 3,591 (its fee 79).
  await set("c-each", "7,490");
  assert.deepEqual(figs(), ["7,490 Kina", "149 Kina", "1,498 Kina", "5,992 Kina", "5,843 Kina"]);
  await p.click(p.button("c-market", "My server"));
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
  assert.ok(p.$("c-sums").textContent.includes("Type a price each"), p.$("c-sums").textContent);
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
  await q.click(q.button("p-empty", "Show the current asks"));
  await q.click(q.main(0));
  assert.equal(q.$("c-each").value, "");
  // A Kina chest: none.
  const c = await page({ respond: (cmd, args) => (cmd === "market_item_prices" ? { ...worldsAnswer(args.item, args.world), rows: worldsAnswer(args.item, args.world).rows.map((x) => ({ ...x, market_kind: "kina-chests" })) } : undefined) });
  await c.click(c.button("p-empty", "Show the current asks"));
  await c.click(c.main(0));
  assert.ok(c.$("i-calc").hidden, "a Kina chest (by its every-world answer) has no calculator");
});

await check("Recent searches: kept on this PC only, the newest first; offered in an empty box with the cursor, once the player clicks, presses ↓ or empties it (never on the page's own focus), the whole list not asked meanwhile; one picked is searched as if typed and Entered (the same rules, nothing more asked); Clear forgets them; Esc shuts them, not the window.", async () => {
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
  // Esc shuts them, the window staying up; ↓ opens them again; Clear forgets them.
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
  await p.click(p.button("recent", "Clear"));
  assert.deepEqual(kept(), []);
  assert.ok(p.$("recent").hidden);
  // The cursor put in the box by the page (the window shown, or come back to): not offered,
  // so Esc closes the window as before.
  const w = await page({ stored: { "market-recent": '["blade"]' } });
  w.$("search").focus();
  w.$("search").fire("focus");
  await turned(w, true);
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

await check("Keys: / puts the cursor in the search box (World Market's on its board), never while typing; Esc leaves an item for its list, even from a box on its page; 1 to 6 aren't taken in a box.", async () => {
  const p = await page();
  await p.key("/");
  assert.equal(p.ctx.document.activeElement, p.$("search"));
  await p.type("bl");
  await p.key("/", p.$("search"));
  assert.equal(p.run("tab"), "market");
  await p.key("2", p.$("search"));
  assert.equal(p.run("tab"), "market", "a digit typed in a box is the box's");
  await p.click(p.button("p-empty", "Show the current asks"));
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
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  const said = p.$("credit-said").textContent;
  assert.ok(said.startsWith("Prices: A2-Tracker's public view. Lowest asks, not sales, 5 min behind"), said);
  assert.ok(!said.includes("28-day"), "not in the foot");
  const note = p.$("i-sold-note");
  assert.ok(p.$("i-box").all().includes(note), "in the item's scrolling page");
  assert.ok(note.textContent.includes("A2-Tracker publishes no sales. The game's own listing window shows an item's last traded price and its 28-day lowest, highest and average"), note.textContent);
});

// ---------------------------------------------------------------- names suggested as you type

// The app's own item lookup, made up as market_search answers (names that begin with it first,
// then by name; digits: IDs that begin with them).
const OWN = [
  [200000001, "Test Leaf", "Rare", "item", null],
  [200000002, "Test Leaf", "Rare", "item", null],
  [200000003, "Leaf Chest (Bound)", "Rare", "item", null],
  [200000004, "Leaf of Testing", "Epic", "gear", 45],
  [200000005, "Leaf of Testing", "Epic", "gear", 52],
  [200000006, "Autumn Leaf", null, "skin", null],
  [200000007, "Leafless Ring", "Unique", "gear", 30],
  [200000008, "Golden Leaf", null, "currency", null],
  [100000001, "Zinc Leaf", "Common", "item", null],
  [200000009, "Pet: Old Elm", "Rare", "pet", null],
].map(([item, name, grade, kind, level]) => ({ item, name, grade, kind, level, slot: null }));
function ownFind(query) {
  const q = query.toLowerCase();
  const rank = (f) => (/^\d+$/.test(q) ? (String(f.item).startsWith(q) ? 0 : -1) : f.name.toLowerCase().indexOf(q) === 0 ? 0 : f.name.toLowerCase().includes(q) ? 1 : -1);
  return OWN.filter((f) => rank(f) >= 0).sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.item - b.item));
}
// And its names to suggest, as market_suggest answers: every word typed is in the name, in any
// order; at most 12 different names, each with all its items; those ending "(Bound)" last, then
// those that begin with the text, those with a word that does, those with it inside a word and
// those with its words apart; then by name. Digits: IDs that begin with them.
function suggestFrom(items, query) {
  const q = query.trim().toLowerCase().replace(/ +/g, " ");
  if (q.length < 2) return [];
  if (/^\d+$/.test(q)) return items.filter((f) => String(f.item).startsWith(q)).sort((a, b) => a.item - b.item).slice(0, 12);
  const rank = (name) => {
    const n = name.toLowerCase();
    if (!q.split(" ").every((w) => n.includes(w))) return -1;
    const at = [...n].findIndex((_, i) => n.startsWith(q, i) && (!i || !/[\p{L}\p{N}]/u.test(n[i - 1])));
    return (/\(bound\)$/.test(n) ? 10 : 0) + (at === 0 ? 0 : at > 0 ? 1 : n.includes(q) ? 2 : 3);
  };
  const names = [...new Set(items.map((f) => f.name.toLowerCase()))].filter((n) => rank(n) >= 0).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)).slice(0, 12);
  return names.flatMap((n) => items.filter((f) => f.name.toLowerCase() === n).sort((a, b) => a.item - b.item));
}
const ownRespond = (cmd, args) => (cmd === "market_search" ? ownFind(args.query) : cmd === "market_suggest" ? suggestFrom(OWN, args.query) : undefined);
const offered = (p) => p.$("suggest-list").children;
const offeredNames = (p) => offered(p).map((li) => li.children.find((n) => hasClass(n, "mk-suggest-name")).textContent);
const chosen = (p) => offered(p).findIndex((li) => li.getAttribute("aria-selected") === "true");
const isOpen = (p) => !p.$("suggest").hidden;
// Typed, and the pause after it.
async function typed(p, text) {
  p.$("search").focus();
  await p.type(text);
  await p.tick(200);
}
const lookups = (p) => p.calls.filter((c) => c.cmd === "market_suggest").map((c) => c.args.query);

await check("Typing asks A2-Tracker nothing, however long it rests, whatever it's typed over: the app's own item data is looked up, once the typing rests. Enter asks, once.", async () => {
  const p = await page({ respond: ownRespond, favourites: [100000001], pins: [200000008] });
  for (const text of ["l", "le", "lea", "leaf", "leafy", "leaf"]) {
    await p.type(text);
    await p.tick(40);
  }
  assert.deepEqual(lookups(p), [], "not on every key");
  await p.tick(600_000);
  assert.deepEqual(lookups(p), ["leaf"]);
  assert.ok(isOpen(p));
  await typed(p, "");
  await p.tick(600_000);
  await typed(p, "200000001");
  await p.tick(600_000);
  // Through the list with the keys, the Esc that shuts it and the ↓ that opens it: still nothing.
  for (const k of ["ArrowDown", "ArrowDown", "ArrowUp", "Escape", "ArrowDown", "ArrowDown", "Escape"]) await p.key(k, p.$("search"));
  await p.tick(600_000);
  assert.deepEqual(p.priceCalls(), [], "nothing asked of A2-Tracker for any of it");
  // What it does ask is all the app's own: names and pictures.
  assert.deepEqual([...new Set(p.calls.map((c) => c.cmd))].sort(), ["market_favourite_items", "market_icon", "market_pins_view", "market_setup", "market_suggest"]);
  // Over a list that's shown, too: it stays as it was till Enter.
  await p.click(p.button("p-empty", "Show the current asks"));
  await typed(p, "leaf");
  await p.tick(600_000);
  assert.equal(p.priceCalls().length, 1, "the list asked for, and no more");
  await p.key("Enter", p.$("search"));
  await p.tick(600_000);
  assert.deepEqual(p.priceCalls().map((c) => c.args.ask.q), [undefined, "leaf"]);
  assert.ok(!isOpen(p), "Enter shuts the list");
});

await check("Suggestions: from two letters on; favourites, pins, then what begins with it, then what has it inside, the bound ones last; each name once, eight at most; what was typed is marked.", async () => {
  // (The favourite's and the pin's names are the app's; the pinned one isn't in its item data.)
  const respond = (cmd, args) =>
    cmd === "market_favourite_items" ? [{ item: 100000001, name: "Zinc Leaf", grade: "Common", kind: "item", level: null, slot: null }] : cmd === "market_pins_view" ? { pins: [{ item: 300000009, name: "Young leaf", grade_class: "Epic", known: false }] } : ownRespond(cmd, args);
  const p = await page({ respond, favourites: [100000001], pins: [300000009] });
  await typed(p, "l");
  assert.ok(!isOpen(p), "one letter: none");
  await typed(p, "LEAF");
  assert.deepEqual(offeredNames(p), ["Zinc Leaf", "Young leaf", "Leaf of Testing", "Leafless Ring", "Autumn Leaf", "Golden Leaf", "Test Leaf", "Leaf Chest (Bound)"]);
  const said = (i) => offered(p)[i].getAttribute("aria-label");
  assert.deepEqual([0, 1, 2, 3, 4, 7].map(said), ["Zinc Leaf, Common, a favourite", "Young leaf, Epic, pinned", "Leaf of Testing, Level 45 to 52, Epic", "Leafless Ring, Level 30, Unique", "Autumn Leaf, Skin", "Leaf Chest (Bound), Rare"]);
  assert.deepEqual(offered(p)[0].all().filter((n) => hasClass(n, "gk-i")).map((n) => n.className), ["gk-i i-star small gk-star"]);
  assert.deepEqual(offered(p).map((li) => li.all().find((n) => n.localName === "b").textContent), ["Leaf", "leaf", "Leaf", "Leaf", "Leaf", "Leaf", "Leaf", "Leaf"]);
  // Each has its own picture (the app's), asked for by its ID.
  assert.ok(p.calls.some((c) => c.cmd === "market_icon" && c.args.item === 300000009));
  // More than there's room for.
  const many = await page({ respond: (cmd) => (cmd === "market_suggest" ? Array.from({ length: 60 }, (_, i) => ({ item: 210000000 + i, name: `Leaf ${String(i).padStart(2, "0")}`, grade: null, kind: "item", level: null, slot: null })) : undefined) });
  await typed(many, "leaf");
  assert.deepEqual(offeredNames(many), ["00", "01", "02", "03", "04", "05", "06", "07"].map((n) => `Leaf ${n}`));
  // Names the app doesn't know, from an answer already read.
  const read = await page({ respond: (cmd, args) => (cmd === "market_prices" ? listAnswer(args.ask, [row(400000001, 5, { name: "Brand new leaf" })]) : ownRespond(cmd, args)) });
  await read.click(read.button("p-empty", "Show the current asks"));
  await typed(read, "brand");
  assert.deepEqual(offeredNames(read), ["Brand new leaf"]);
  // Its kind isn't said twice, wherever its name says it.
  await typed(read, "elm");
  assert.equal(offered(read)[0].getAttribute("aria-label"), "Pet: Old Elm, Rare");
  const wings = await page({ respond: (cmd) => (cmd === "market_suggest" ? [{ item: 210000001, name: "Made-up Wings", grade: "Rare", kind: "wings", level: null, slot: null }] : undefined) });
  await typed(wings, "made");
  assert.equal(offered(wings)[0].getAttribute("aria-label"), "Made-up Wings, Rare");
  // None: no empty list.
  await typed(read, "nothing like it");
  assert.ok(!isOpen(read) && read.$("search").getAttribute("aria-expanded") === "false");
});

await check("Suggestions' keys: up and down go round by way of none, Enter and Tab take the one marked, with none marked Enter searches what's typed and Tab goes on; one taken is one search of its whole name.", async () => {
  const p = await page({ respond: ownRespond });
  const s = p.$("search");
  assert.deepEqual(["role", "aria-autocomplete", "aria-expanded", "aria-controls"].map((a) => s.getAttribute(a)), ["combobox", "list", "false", "suggest-list"]);
  assert.equal(p.$("suggest-list").getAttribute("role"), "listbox");
  await typed(p, "leaf");
  assert.deepEqual([s.getAttribute("aria-expanded"), s.getAttribute("aria-controls"), s.getAttribute("aria-activedescendant")], ["true", "suggest-list", null]);
  assert.equal(p.$("suggest-said").textContent, "7 suggestions");
  assert.ok(offered(p).every((li) => li.getAttribute("role") === "option" && li.getAttribute("aria-selected") === "false"));
  assert.equal(p.$("suggest-foot").textContent, "Enter searches A2-Tracker for “leaf”");
  const e = await p.key("ArrowDown", s);
  assert.ok(e.prevented, "the cursor in the box stays where it is");
  assert.equal(chosen(p), 0);
  assert.equal(s.getAttribute("aria-activedescendant"), offered(p)[0].id);
  assert.equal(p.$("suggest-foot").textContent, "Enter searches A2-Tracker for “Leaf of Testing”");
  assert.equal(p.$("suggest-foot").title, p.$("suggest-foot").textContent, "a long one is cut: whole in its title");
  assert.equal(p.ctx.document.activeElement, s, "the cursor never leaves the box");
  await p.key("ArrowUp", s);
  assert.deepEqual([chosen(p), s.getAttribute("aria-activedescendant")], [-1, null]);
  await p.key("ArrowUp", s);
  assert.equal(chosen(p), 6);
  await p.key("ArrowDown", s);
  assert.equal(chosen(p), -1);
  // Shift with an arrow is the text's own.
  assert.ok(!(await p.key("ArrowDown", s, { shiftKey: true })).prevented);
  assert.equal(chosen(p), -1);
  // Tab with none marked goes on to the next thing, as ever.
  assert.ok(!(await p.key("Tab", s)).prevented);
  assert.deepEqual(p.priceCalls(), []);
  // Marked, then more typed: it stays marked while it's still offered, wherever it is by then.
  await p.key("ArrowDown", s);
  await p.key("ArrowDown", s);
  assert.equal(offeredNames(p)[chosen(p)], "Leafless Ring");
  await typed(p, "leafl");
  assert.deepEqual([offeredNames(p), chosen(p)], [["Leafless Ring"], 0]);
  await p.key("Enter", s);
  assert.equal(s.value, "Leafless Ring");
  assert.ok(!isOpen(p));
  assert.deepEqual(p.priceCalls().map((c) => [c.cmd, c.args.ask.q, c.args.ask.page]), [["market_prices", "Leafless Ring", 1]]);
  assert.deepEqual(JSON.parse(p.run("localStorage.getItem('market-recent')")), ["Leafless Ring"], "kept as a search of yours, not the letters typed on the way");
  // Tab.
  await typed(p, "gold");
  await p.key("ArrowDown", s);
  assert.ok((await p.key("Tab", s)).prevented);
  assert.deepEqual([p.priceCalls().length, p.priceCalls().at(-1).args.ask.q], [2, "Golden Leaf"]);
  // A click; the press before it leaves the cursor in the box.
  await typed(p, "autumn");
  assert.ok(p.$("suggest").fire("mousedown", { preventDefault() { this.kept = true; } }).kept);
  await p.click(offered(p)[0]);
  assert.deepEqual([p.priceCalls().length, p.priceCalls().at(-1).args.ask.q], [3, "Autumn Leaf"]);
  // With none marked, Enter searches for what's typed, as is said before its own list has come.
  await typed(p, "le");
  await p.type("lea");
  assert.equal(p.$("suggest-foot").textContent, "Enter searches A2-Tracker for “lea”");
  await p.key("Enter", s);
  assert.deepEqual([p.priceCalls().length, p.priceCalls().at(-1).args.ask.q], [4, "lea"]);
  // While a word's being put together by an input method, its Enter isn't the list's nor a search.
  await typed(p, "test");
  await p.key("ArrowDown", s);
  await p.key("Enter", s, { isComposing: true });
  assert.equal(p.priceCalls().length, 4);
  assert.ok(isOpen(p));
});

await check("Digits: items by their ID, the digits marked in it; one taken is opened, as Enter on its ID does.", async () => {
  const p = await page({ respond: ownRespond });
  await typed(p, "20000000");
  assert.equal(offered(p).length, 8);
  assert.equal(offered(p)[0].getAttribute("aria-label"), "Autumn Leaf, ID 200000006");
  await typed(p, "200000004");
  assert.deepEqual(offeredNames(p), ["Leaf of Testing"]);
  assert.equal(offered(p)[0].all().find((n) => n.localName === "b").textContent, "200000004");
  await p.key("ArrowDown", p.$("search"));
  assert.equal(p.$("suggest-foot").textContent, "Enter opens it, with A2-Tracker's prices");
  await p.key("Enter", p.$("search"));
  assert.deepEqual([p.run("P.view"), p.run("P.item.item"), p.run("P.item.row.name")], ["item", 200000004, "Leaf of Testing"]);
  assert.deepEqual(p.priceCalls().map((c) => c.cmd), ["market_item_prices", "market_item_history"], "as any item opened: its worlds, then its history");
  assert.ok(!isOpen(p));
});

await check("Esc shuts the suggestions first, what's typed staying; then it's as before: in the launcher it empties the box, then goes back.", async () => {
  const p = await page({ respond: ownRespond, launcher: true });
  let through = 0;
  p.ctx.document.addEventListener("keydown", (e) => (through += e.key === "Escape"));
  await typed(p, "leaf");
  assert.ok((await p.key("Escape", p.$("search"))).prevented, "(a search box's own Esc would empty it)");
  assert.deepEqual([isOpen(p), p.$("search").value, through], [false, "leaf", 0]);
  await p.tick(5000);
  assert.ok(!isOpen(p), "and it stays shut");
  // ↓ opens it again.
  await p.key("ArrowDown", p.$("search"));
  assert.ok(isOpen(p) && chosen(p) === -1);
  await p.key("Escape", p.$("search"));
  await p.key("Escape", p.$("search"));
  assert.deepEqual([p.$("search").value, through], ["", 0]);
  await p.key("Escape", p.$("search"));
  assert.equal(through, 1);
  // Esc before the list has come: the box emptied at once, and no list after it.
  await p.type("leaf");
  await p.key("Escape", p.$("search"));
  await p.tick(5000);
  assert.deepEqual([p.$("search").value, isOpen(p)], ["", false]);
  // In a window of its own the first Esc shuts the list, not the window.
  const w = await page({ respond: ownRespond });
  await typed(w, "leaf");
  await w.key("Escape", w.$("search"));
  assert.deepEqual([isOpen(w), w.run("up")], [false, true]);
  await w.key("Escape", w.$("search"));
  assert.equal(w.run("up"), false);
});

await check("Suggestions: a word that begins with what's typed comes before it inside one; words typed apart or the other way round find the names with all of them, still only the app's own data asked.", async () => {
  const names = ["Abel Forest", "Bright Ore", "Forest Ore", "Ore Dust", "Seashore"].map((name, i) => ({ item: 210000001 + i, name, grade: null, kind: "item", level: null, slot: null }));
  const o = await page({ respond: (cmd, args) => (cmd === "market_suggest" ? names.filter((f) => f.name.toLowerCase().includes(args.query.toLowerCase())) : undefined) });
  await typed(o, "ore");
  assert.deepEqual(offeredNames(o), ["Ore Dust", "Bright Ore", "Forest Ore", "Abel Forest", "Seashore"]);
  const marks = (p, i) => offered(p)[i].all().filter((n) => n.localName === "b").map((n) => n.textContent);
  assert.deepEqual([marks(o, 2), marks(o, 3)], [["Ore"], ["ore"]], "the word is marked, not the letters inside the one before it");
  const p = await page({ respond: ownRespond });
  await typed(p, "leaf golden");
  assert.deepEqual(lookups(p), ["leaf golden"], "one lookup: the app matches every word");
  assert.deepEqual([offeredNames(p), marks(p, 0)], [["Golden Leaf"], ["Golden", "Leaf"]]);
  // One word that no name has is looked up once, ↓ held down over it too; pressed again, again.
  const n = lookups(p).length;
  await typed(p, "qqqq");
  await p.key("ArrowDown", p.$("search"), { repeat: true });
  await p.key("ArrowDown", p.$("search"), { repeat: true });
  assert.ok(!isOpen(p) && lookups(p).length === n + 1);
  await p.key("ArrowDown", p.$("search"));
  assert.equal(lookups(p).length, n + 2);
  assert.deepEqual(p.priceCalls(), []);
});

await check("A suggestion marked is let go as soon as it isn't what's typed any more: Enter straight after searches what's typed.", async () => {
  const p = await page({ respond: ownRespond });
  const s = p.$("search");
  await typed(p, "leaf");
  await p.key("ArrowDown", s);
  await p.type("leaf o");
  assert.equal(offeredNames(p)[chosen(p)], "Leaf of Testing", "it still fits: it stays");
  await p.type("leaf x");
  assert.deepEqual([isOpen(p), chosen(p), s.getAttribute("aria-activedescendant")], [true, -1, null]);
  await p.key("Enter", s);
  assert.deepEqual(p.priceCalls().map((c) => c.args.ask.q), ["leaf x"]);
});

await check("An answer that comes late never shows over a newer one, nor after the list was shut, searched past or left.", async () => {
  const slow = [];
  const respond = (cmd, args) => (cmd === "market_suggest" ? new Promise((r) => slow.push([args.query, () => r(suggestFrom(OWN, args.query))])) : undefined);
  const p = await page({ respond, launcher: true });
  const s = p.$("search");
  await typed(p, "autumn");
  await typed(p, "golden");
  assert.deepEqual(slow.map((x) => x[0]), ["autumn", "golden"]);
  slow[1][1]();
  await p.flush();
  assert.deepEqual(offeredNames(p), ["Golden Leaf"]);
  slow[0][1]();
  await p.flush();
  assert.deepEqual(offeredNames(p), ["Golden Leaf"], "the older answer, come last, isn't shown");
  // Each way on from the box, with an answer still to come.
  const ways = {
    "the box left": () => s.fire("blur", { relatedTarget: null }),
    "Enter": () => p.key("Enter", s),
    "Esc": () => p.key("Escape", s),
    "down to one letter": () => typed(p, "t"),
    "another tab": () => p.key("6"),
    "the page left": () => turned(p, false),
  };
  for (const [name, go] of Object.entries(ways)) {
    if (p.run("tab") !== "market") await p.key("1");
    await typed(p, "test");
    const last = slow.at(-1)[1];
    assert.equal(slow.at(-1)[0], "test", name);
    await go();
    last();
    await p.flush();
    assert.ok(!isOpen(p), name);
  }
});

await check("Suggestions don't stay open: not in the page left, on another tab, by a press elsewhere, as the cursor goes, or with prices turned off (whose list under the box is those items already).", async () => {
  const p = await page({ respond: ownRespond, launcher: true });
  const s = p.$("search");
  const shut = () => {
    assert.ok(!isOpen(p) && !offered(p).length);
    assert.deepEqual([s.getAttribute("aria-expanded"), s.getAttribute("aria-activedescendant"), p.$("suggest-said").textContent], ["false", null, ""]);
  };
  const press = (on) => p.ctx.document.on.pointerdown.forEach((f) => f({ target: on }));
  const ways = [
    () => turned(p, false).then(() => turned(p, true)),
    () => p.click(p.button("tabs", "Favourites")).then(() => p.click(p.button("tabs", "Search"))),
    () => press(p.$("p-list")),
    () => s.fire("blur", { relatedTarget: p.$("world") }),
    () => p.click(p.$("go")),
  ];
  for (const go of ways) {
    await typed(p, "leaf");
    await p.key("ArrowDown", s);
    assert.ok(isOpen(p) && chosen(p) === 0);
    press(offered(p)[0]);
    press(s);
    assert.ok(isOpen(p), "a press on it, or in the box, leaves it");
    await go();
    shut();
  }
  // Its setup read again by itself (the page has the focus back) leaves it open.
  await typed(p, "leaf");
  await p.emit("market-prices", true);
  assert.ok(isOpen(p) && s.getAttribute("aria-expanded") === "true");
  p.state.setup.prices.enabled = false;
  await p.emit("market-prices", false);
  shut();
  await typed(p, "test");
  assert.ok(!isOpen(p) && p.$("results").children.length === 4, "prices off: the items themselves, as you type");
  // The box emptied: your recent searches instead, never both.
  const q = await page({ respond: ownRespond, stored: { "market-recent": '["blade"]' } });
  await typed(q, "leaf");
  await typed(q, "");
  assert.ok(!isOpen(q) && !q.$("recent").hidden);
  assert.deepEqual([q.$("search").getAttribute("aria-controls"), q.$("search").getAttribute("aria-expanded")], ["recent", "true"]);
  // While the window is hidden none are looked for.
  const h = await page({ respond: ownRespond, showing: false });
  await typed(h, "leaf");
  assert.deepEqual([isOpen(h), lookups(h)], [false, []]);
});

// ---------------------------------------------------------------- as a page of the launcher

await check("In the launcher: left, nothing is asked, whatever is clicked or the app says; shown again, its setup is read and no price asked till the player does.", async () => {
  const p = await page({ launcher: true });
  assert.equal(p.ctx.document.activeElement, p.$("search"), "the cursor's in the search");
  await p.click(p.button("p-empty", "Show the current asks"));
  await turned(p, false);
  assert.equal(p.run("up"), false);
  const n = p.calls.length;
  await p.click(p.button("p-cols", "Ask"));
  await p.click(p.$("pg-next"));
  for (const e of ["sounds-changed", "timer-settings", "market-prices", "market-world", "market-trades"]) await p.emit(e, null);
  p.run("window.on.focus.forEach((f) => f())");
  await p.tick(5000);
  assert.deepEqual(p.calls.slice(n).filter((c) => c.cmd !== "shop_icon"), [], "nothing while it's left");
  const asked = p.priceCalls().length;
  await turned(p, true);
  assert.ok(p.calls.slice(n).some((c) => c.cmd === "market_setup"), "its setup is read again");
  assert.equal(p.run("up"), true);
  await p.tick(5000);
  assert.equal(p.priceCalls().length, asked, "and nothing asked of A2-Tracker");
  await p.click(p.button("p-cols", "Listed"));
  assert.equal(p.priceCalls().length, asked + 1, "till the player does something");
});

await check("In the launcher Esc empties a filled search (asking nothing), then goes from an item to its list, then is the launcher's; with no page to go back to the market still asks.", async () => {
  const p = await page({ launcher: true });
  let through = 0;
  p.ctx.document.addEventListener("keydown", (e) => (through += e.key === "Escape"));
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.type("blade");
  const n = p.priceCalls().length;
  await p.key("Escape", p.$("search"));
  await p.tick(2000);
  assert.deepEqual([p.$("search").value, p.priceCalls().length, through], ["", n, 0]);
  await p.click(p.main(0));
  assert.equal(p.run("P.view"), "item");
  await p.key("Escape");
  assert.deepEqual([p.run("P.view"), through], ["list", 0]);
  await p.key("Escape");
  assert.equal(through, 1, "the next goes on to panel.js, which goes back");
  assert.equal(p.run("up"), true, "a page that stays goes on asking");
  const m = p.priceCalls().length;
  await p.click(p.button("p-cols", "Listed"));
  assert.equal(p.priceCalls().length, m + 1);
});

await check("In the launcher Esc in the board's filled search is the browser's, which empties it: it goes no further.", async () => {
  const p = await page({ launcher: true });
  await p.key("3");
  let through = 0;
  p.ctx.document.addEventListener("keydown", () => (through += 1));
  p.$("wm-search").value = "leaf";
  await p.key("Escape", p.$("wm-search"));
  assert.equal(through, 0);
  p.$("wm-search").value = "";
  await p.key("Escape", p.$("wm-search"));
  assert.equal(through, 1);
});

await check("In the launcher, shown again, the cursor's in the search, unless something else has the keys.", async () => {
  const p = await page({ launcher: true });
  const doc = p.ctx.document;
  await turned(p, false);
  doc.activeElement = doc.body;
  await turned(p, true);
  assert.equal(doc.activeElement.id, "search");
  await turned(p, false);
  doc.activeElement = p.$("world");
  await turned(p, true);
  assert.equal(doc.activeElement.id, "world");
});

await check("Made again after the launcher let it go: its search, filters and item are back from what the app still has; read over 5 minutes ago, the search is there and a button asks.", async () => {
  const session = new Map();
  const p = await page({ launcher: true, session });
  await p.type("stone");
  await p.key("Enter", p.$("search"));
  await p.tick(1000);
  await p.click(p.$("pg-next"));
  await turned(p, false);
  const kept = session.get("market-kept");
  const again = await page({ launcher: true, session });
  assert.equal(again.$("search").value, "stone");
  assert.deepEqual(again.priceCalls().map((c) => [c.cmd, c.args.ask.q, c.args.ask.page]), [["market_prices", "stone", 2]]);
  assert.equal(again.rows().length, 2);
  // With an item open: the item, over its list.
  await again.click(again.main(1));
  await turned(again, false);
  const third = await page({ launcher: true, session });
  assert.equal(third.run("P.item.item"), 100000002);
  assert.equal(third.run("P.list.items.length"), 2);
  // Another world since, or too long ago: nothing by itself.
  const old = JSON.parse(kept);
  for (const change of [{ at: old.at - 300_000 }, { world: 2503 }]) {
    const late = await page({ launcher: true, session: new Map([["market-kept", JSON.stringify({ ...old, ...change })]]) });
    await late.tick(5000);
    assert.deepEqual(late.priceCalls(), []);
    assert.equal(late.$("search").value, "stone");
    // (Left before it's asked for, it's still there the next time.)
    await turned(late, false);
    await turned(late, true);
    await late.click(late.button("p-empty", "Search again"));
    assert.deepEqual(late.priceCalls().map((c) => c.args.ask.q), ["stone"]);
  }
  // Made while another tab is the one shown: as Search is come back to.
  const other = await page({ launcher: true, session: new Map([["market-kept", kept]]), stored: { "market-tab": "trades" } });
  assert.deepEqual(other.priceCalls(), []);
  await other.key("1");
  assert.deepEqual(other.priceCalls().map((c) => c.args.ask.q), ["stone"]);
});

// The app's reader as far as this goes: an answer that came is had (by what was asked), and
// anything else would be a request to A2-Tracker, kept in `sent`. What's asked for as `kept` and
// isn't had is refused, nothing sent. `trouble`: what a request comes to instead of an answer.
function madeUpReader() {
  const had = new Set();
  const r = { had, sent: [], loose: [], trouble: () => undefined };
  r.respond = (cmd, args) => {
    if (!PRICE_COMMANDS.includes(cmd)) return undefined;
    const a = JSON.parse(JSON.stringify(args));
    const kept = !!(a.kept || (a.ask && a.ask.kept));
    delete a.kept;
    if (a.ask) delete a.ask.kept;
    const key = cmd + JSON.stringify(a);
    if (!kept) r.loose.push(key);
    if (had.has(key)) return undefined;
    if (kept) return { __refuse: refusal("hidden") };
    r.sent.push(key);
    const bad = r.trouble(cmd, a);
    if (!bad) had.add(key);
    return bad;
  };
  return r;
}

await check("Made again after the launcher let it go, whatever it was left waiting for: nothing is asked of A2-Tracker by itself, and a button asks.", async () => {
  const never = () => new Promise(() => {});
  const wrong = () => ({ __refuse: refusal("failed") });
  const page2 = (answer) => (cmd, a) => (a.ask && a.ask.page === 2 ? answer() : undefined);
  const history = (answer) => (cmd) => (cmd === "market_item_history" ? answer() : undefined);
  const next = (p) => p.click(p.$("pg-next"));
  const open = (p) => p.click(p.main(0));
  const cases = {
    "all answered": [() => undefined, open],
    "the next page still waited for": [page2(never), next],
    "the next page failed": [page2(wrong), next],
    "a filter picked just before": [() => undefined, (p) => pick(p, "f-grade", "Rare")],
    "an item's history still waited for": [history(never), open],
    "an item's history failed": [history(wrong), open],
    "forgotten meanwhile (prices off, then on)": [() => undefined, open, true],
  };
  for (const [name, [trouble, act, forgotten]] of Object.entries(cases)) {
    const session = new Map();
    const r = madeUpReader();
    const p = await page({ launcher: true, session, respond: r.respond });
    await p.type("stone");
    await p.key("Enter", p.$("search"));
    await p.tick(1000);
    r.trouble = trouble;
    await act(p);
    await turned(p, false);
    r.trouble = () => undefined;
    r.sent.length = r.loose.length = 0;
    if (forgotten) r.had.clear();
    const again = await page({ launcher: true, session, respond: r.respond });
    await again.tick(60_000);
    assert.deepEqual(r.sent, [], `${name}: nothing sent`);
    assert.deepEqual(r.loose, [], `${name}: nothing asked for but what's kept`);
    assert.equal(again.$("search").value, "stone", name);
    // What isn't there is a button away, and nothing says that something went wrong.
    if (act === open && !forgotten) {
      assert.equal(again.run("P.item.item"), 100000001, name);
      assert.ok(again.$("i-head").textContent.includes("Test item 100000001"), `${name}: its row is the list's again`);
      if (name === "all answered") assert.ok(again.run("!!P.item.history"), name);
      else {
        await again.click(again.button("i-hist-said", "Show the history"));
        assert.deepEqual(r.sent.length, 1, name);
        assert.ok(again.run("!!P.item.history"), name);
      }
    } else {
      assert.equal(again.run("P.view"), "list", name);
      assert.equal(again.run("P.error"), null, name);
      await again.click(again.button("p-empty", "Search again"));
      assert.equal(r.sent.length, 1, name);
    }
  }
});

await check("What it keeps of where it was has nothing of A2-Tracker's in it (a browser writes its session storage to the disk).", async () => {
  const session = new Map();
  const p = await page({
    launcher: true,
    session,
    respond: (cmd, args) => (cmd === "market_prices" ? listAnswer(args.ask, [row(100000001, 7654321, { name: "Their name", app_name: "Our name", app_grade: "Rare", known: true, tier: "their-tier", category: "Their category" }), row(100000002, 7654322, { name: "Their other name" })]) : undefined),
  });
  await p.click(p.button("p-empty", "Show the current asks"));
  for (const [i, own] of [[0, "Our name"], [1, null]]) {
    await p.click(p.main(i));
    await turned(p, false);
    const place = session.get("market-kept");
    assert.ok(!/their|765432/i.test(place), place);
    assert.deepEqual([JSON.parse(place).item.row.item, JSON.parse(place).item.row.name], [100000001 + i, own]);
    await turned(p, true);
    await p.click(p.$("i-back"));
  }
});

await check("A suggested name only A2-Tracker's answers had is searched for, but not kept: not among the recent searches, nor in the place the page is put back to. The app's own is.", async () => {
  const long = "Brand new leaf with a name that goes on well past what a search takes";
  for (const [name, app_name, keeps] of [["Brand new leaf", null, false], ["Brand new leaf", "Brand New Leaf, ours", false], [long, null, false], ["Brand new leaf", "Brand new leaf", true]]) {
    const session = new Map();
    const p = await page({ launcher: true, session, respond: (cmd, args) => (cmd === "market_prices" ? listAnswer(args.ask, [row(400000001, 5, { name, app_name })]) : cmd === "market_search" ? [] : undefined) });
    await p.click(p.button("p-empty", "Show the current asks"));
    await typed(p, "brand");
    await p.click(offered(p)[0]);
    p.$("search").fire("change");
    assert.ok(name.startsWith(p.priceCalls().at(-1).args.ask.q), "searched for all the same");
    const recent = p.run("localStorage.getItem('market-recent')") || "[]";
    await turned(p, false);
    assert.deepEqual([/brand/i.test(recent), /brand/i.test(session.get("market-kept"))], [keeps, keeps], `${name}, the app's: ${app_name}`);
    if (!keeps) assert.equal(JSON.parse(session.get("market-kept")).at, 0, "and what it found isn't asked for as another's");
  }
  // A pin's name the app hasn't itself, too.
  const p = await page({ launcher: true, pins: [300000009], respond: (cmd) => (cmd === "market_pins_view" ? { pins: [{ item: 300000009, name: "Young leaf", grade_class: "Epic", known: false }] } : cmd === "market_search" ? [] : undefined) });
  await typed(p, "young");
  await p.click(offered(p)[0]);
  assert.equal(p.run("localStorage.getItem('market-recent')"), null);
  assert.equal(p.priceCalls().length, 1);
});

await check("A key held down asks once, however long A2-Tracker fails.", async () => {
  const p = await page({ launcher: true, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: refusal("failed") } : undefined) });
  await p.type("stone");
  await p.key("Enter", p.$("search"));
  for (let i = 0; i < 20; i++) await p.key("Enter", p.$("search"), { repeat: true });
  assert.equal(p.priceCalls().length, 1);
  await p.key("3");
  for (let i = 0; i < 20; i++) await p.key("3", null, { repeat: true });
  assert.equal(p.priceCalls().length, 2);
  // Pressed again, it asks again.
  await p.key("3");
  assert.equal(p.priceCalls().length, 3);
});

await check("Refused: who refused, its ref, how long nothing is asked and that nothing need be done; no word of a ref when there's none. As its time ends the way to ask is back by itself, and nothing is asked.", async () => {
  const refused = (ref) => (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: refusal("refused", { wait_s: 3420, ref }) } : undefined);
  const p = await page({ launcher: true, respond: refused("made-up-ref") });
  await p.click(p.button("p-empty", "Show the current asks"));
  const words = p.$("p-empty").textContent;
  for (const part of ["A2-Tracker refused the request (ref made-up-ref)", "Glass Cannon won't ask it again for 57 min, on any tab. After", "prices can be asked for as usual", "nothing you need to do", "If you ask A2-Tracker about this, quote the ref"]) assert.ok(words.includes(part), `${part}: ${words}`);
  // (An app that doesn't say which refusal in a row it is: the minutes only.)
  assert.ok(!/again \(ref|longer each time/.test(words), words);
  // Drawn again later, the minutes are those left.
  p.run("P.error.at -= 600_000; drawTab()");
  assert.ok(p.$("p-empty").textContent.includes("for 47 min, on any tab"), p.$("p-empty").textContent);
  assert.ok(!p.$("p-credit").hidden && !p.$("credit-link").hidden, "the link to A2-Tracker stays");
  const n = p.priceCalls().length;
  p.run("P.error.at -= 2_820_001");
  await p.tick(2_821_000);
  assert.ok(p.$("p-empty").textContent.includes("Glass Cannon can ask it again now"), p.$("p-empty").textContent);
  p.button("p-empty", "Try again");
  assert.equal(p.priceCalls().length, n, "drawn, not asked");
  // An item: said whole once, not three times.
  const it = await page({ launcher: true, respond: refused("made-up-ref") });
  await it.type("100000001");
  await it.key("Enter", it.$("search"));
  const all = ["i-ask", "i-worlds-said", "i-hist-said"].map((id) => it.$(id).textContent);
  assert.equal(all.filter((t) => t.includes("made-up-ref")).length, 1, all.join(" | "));
  assert.ok(all.every((t) => t.includes("A2-Tracker refused")), all.join(" | "));
  // As after a restart: the app keeps when it ends, not the ref.
  const none = await page({ launcher: true, respond: refused(null) });
  await none.click(none.button("p-empty", "Show the current asks"));
  assert.ok(none.$("p-empty").textContent.includes("57 min") && !/\bref\b/.test(none.$("p-empty").textContent), none.$("p-empty").textContent);
});

// A refusal as the app sends it since the steps were agreed (its ref as `ref` or `reference`).
const STEP_WAITS = [60, 120, 300, 600];
const steppedRefusal = (step, more) => refusal("refused", { wait_s: STEP_WAITS[Math.min(step, 4) - 1], step, ref: `made-up-${step}`, route: "list", at_ms: NOW, ...more });
const saysRefused = (p, id) => p.$(id).textContent;

await check("Refused again and again: the minutes of each step, that the wait gets longer, and one ask a click, none by itself.", async () => {
  let step = 0;
  const p = await page({ launcher: true, dated: true, setup: { held: null }, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: steppedRefusal(++step) } : undefined) });
  await p.click(p.button("p-empty", "Show the current asks"));
  for (const [n, time] of [[1, "about a minute"], [2, "2 min"], [3, "5 min"], [4, "10 min"], [5, "10 min"]]) {
    const words = saysRefused(p, "p-empty");
    assert.ok(words.startsWith(`RefusedA2-Tracker refused the request${n > 1 ? " again" : ""} (ref made-up-${n}). `), words);
    assert.ok(words.includes(`won't ask it again for ${time}, on any tab${n > 1 ? ": the wait is longer each time, up to 10 min" : ""}. After that`), `${n}: ${words}`);
    assert.ok(!/by themselves|come back/.test(words), words);
    assert.equal(p.$("p-again").hidden, true);
    // Its time over: nothing asked till the click, then one.
    await p.tick(STEP_WAITS[Math.min(n, 4) - 1] * 1000 + 120_000);
    assert.equal(p.priceCalls().length, n, "nothing asked by itself");
    assert.ok(saysRefused(p, "p-empty").includes("can ask it again now"), saysRefused(p, "p-empty"));
    await p.click(p.button("p-empty", "Try again"));
    assert.equal(p.priceCalls().length, n + 1);
  }
});

await check("A refusal's minutes count down in their place while the page shows; no timer is left while it's hidden, nor once it's over.", async () => {
  const p = await page({ launcher: true, dated: true, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: steppedRefusal(3) } : undefined) });
  const before = p.timersLeft();
  await p.click(p.button("p-empty", "Show the current asks"));
  const copy = p.button("p-empty", "Copy ref");
  const time = () => /again for (.*?), on any tab/.exec(saysRefused(p, "p-empty"))[1];
  const seen = [time()];
  assert.equal(p.timersLeft(), before + 1, "one timer");
  for (let s = 0; s < 299; s++) {
    await p.tick(1000);
    if (time() !== seen[seen.length - 1]) seen.push(time());
    const left = 299 - s;
    const least = /^(\d+) min$/.exec(time());
    assert.ok(least ? Number(least[1]) * 60 >= left - 1 && (Number(least[1]) - 1) * 60 <= left : left <= 61, `${left} s left: ${time()}`);
  }
  assert.deepEqual(seen, ["5 min", "4 min", "3 min", "2 min", "about a minute", "less than a minute"]);
  assert.ok(p.button("p-empty", "Copy ref") === copy, "nothing but the time was drawn again");
  assert.equal(p.$("p-empty").querySelector("[data-left]").getAttribute("aria-live"), "off");
  await p.tick(2000);
  assert.ok(saysRefused(p, "p-empty").includes("can ask it again now"));
  p.button("p-empty", "Try again");
  assert.equal(p.timersLeft(), before, "over: no timer");
  assert.equal(p.priceCalls().length, 1);

  // Hidden meanwhile: no timer; shown again, right at once, whatever the app says then.
  const q = await page({ launcher: true, dated: true, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: steppedRefusal(4) } : undefined) });
  await q.click(q.button("p-empty", "Show the current asks"));
  await turned(q, false);
  assert.equal(q.timersLeft(), before, "hidden: no timer");
  await q.emit("market-prices", true);
  await q.tick(400_000);
  assert.equal(q.timersLeft(), before);
  assert.ok(saysRefused(q, "p-empty").includes("for 10 min"));
  q.ctx.document.hidden = false;
  for (const fn of q.ctx.document.on.visibilitychange) fn();
  assert.ok(saysRefused(q, "p-empty").includes("for 4 min"), saysRefused(q, "p-empty"));
  await q.flush();
  assert.equal(q.timersLeft(), before + 1);
  await q.tick(61_000);
  assert.ok(saysRefused(q, "p-empty").includes("for 3 min"), saysRefused(q, "p-empty"));
  assert.equal(q.priceCalls().length, 1);

  // Refused once the page was left: drawn, with no timer till it's shown.
  let answer;
  const r = await page({ launcher: true, dated: true, respond: (cmd) => (cmd === "market_prices" ? new Promise((_, no) => (answer = no)) : undefined) });
  await r.click(r.button("p-empty", "Show the current asks"));
  await turned(r, false);
  answer(steppedRefusal(2));
  await r.flush();
  assert.ok(saysRefused(r, "p-empty").includes("for 2 min"), saysRefused(r, "p-empty"));
  assert.equal(r.timersLeft(), before, "refused while hidden: no timer");
});

await check("Copy ref: one line with the ref, when it was refused (here and UTC), what was asked for and the version; what isn't known is left out.", async () => {
  const at = Date.UTC(2026, 11, 29, 23, 48, 12);
  const zone = process.env.TZ;
  const line = async (more, version) => {
    const p = await page({ launcher: true, version, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: steppedRefusal(1, more) } : undefined) });
    await p.click(p.button("p-empty", "Show the current asks"));
    await p.click(p.button("p-empty", "Copy ref"));
    assert.equal(p.copied.length, 1);
    return p.copied[0];
  };
  try {
    for (const [tz, local] of [["Asia/Kolkata", "2026-12-30 05:18:12 local time (UTC+05:30)"], ["America/St_Johns", "2026-12-29 20:18:12 local time (UTC-03:30)"]]) {
      process.env.TZ = tz;
      assert.equal(await line({ at_ms: at, route: "history" }, "9.8.7"), `A2-Tracker ref made-up-1; refused ${local}, 2026-12-29 23:48:12 UTC; asked for an item's price history; Glass Cannon 9.8.7`);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
  const said = {};
  for (const route of ["list", "item", "history", "board", "drops"]) said[route] = (await line({ at_ms: null, route }, "9.8.7")).split("; ");
  assert.deepEqual(Object.values(said).map((x) => x[1]), ["asked for the price list", "asked for an item's asks on every world", "asked for an item's price history", "asked for a World Market board", "asked for the market drops"]);
  assert.equal(await line({ at_ms: null, route: null }, null), "A2-Tracker ref made-up-1");
  assert.equal(await line({ at_ms: "soon", route: "toString", ref: null, reference: "made-up-r" }, "9.8.7"), "A2-Tracker ref made-up-r; Glass Cannon 9.8.7");
});

await check("A hold the app tells of (market_setup's `held`): a tab not asked for says so in place of offering to ask, and offers again as it ends, asking nothing.", async () => {
  const empties = [["market", "p-empty", "Show the current asks"], ["favourites", "p-empty", "Show their prices"], ["worldmarket", "wm-empty", "Show the board"], ["drops", "dr-empty", "Show the drops"], ["kina", "k-empty", "Show the chests' asks"]];
  const buttons = (p, id) => p.$(id).all().filter((n) => n.localName === "button").map((n) => n.textContent);
  for (const [tab, id, offer] of empties) {
    const held = { kind: "refused", wait_s: 300, step: 3, reference: "made-up-h" };
    const p = await page({ launcher: true, dated: true, favourites: [100000001], stored: { "market-tab": tab }, setup: { held } });
    const words = saysRefused(p, id);
    assert.ok(words.startsWith("Not askedA2-Tracker refused a request again (ref made-up-h). Glass Cannon won't ask it again for 5 min, on any tab"), `${tab}: ${words}`);
    assert.deepEqual(buttons(p, id), ["Copy ref"], tab);
    p.state.setup.held = null;
    await p.tick(301_000);
    assert.deepEqual(buttons(p, id).slice(0, 1), [offer], tab);
    assert.deepEqual(p.priceCalls(), [], `${tab}: nothing asked`);
    // None, or an app that doesn't tell: as ever.
    for (const none of [{ held: null }, {}]) assert.deepEqual(buttons(await page({ launcher: true, favourites: [100000001], stored: { "market-tab": tab }, setup: none }), id).slice(0, 1), [offer], tab);
  }
  // A wait A2-Tracker asked for (429): till when.
  const w = await page({ launcher: true, setup: { held: { kind: "wait", wait_s: 37, step: null, reference: null } } });
  assert.match(saysRefused(w, "p-empty"), /^Asked to waitA2-Tracker asked us to wait \(until .+\): nothing is asked of it till then$/);
  assert.deepEqual(buttons(w, "p-empty"), []);
});

await check("Refused on one tab, the others say so without being asked for; one asked for meanwhile wasn't itself what was refused; what was learned first (its time, its route) is still copied after the setup is read again.", async () => {
  let left = 120;
  const p = await page({
    launcher: true,
    dated: true,
    setup: { held: null },
    respond: (cmd, args) => {
      if (args && args.ask && args.ask.chests) return { __refuse: steppedRefusal(2, { route: "list", at_ms: Date.UTC(2026, 0, 2, 3, 4, 5) }) };
      if (cmd === "market_board") return { __refuse: steppedRefusal(2, { wait_s: left, route: null, at_ms: null }) };
    },
  });
  await p.key("5");
  assert.ok(saysRefused(p, "k-empty").startsWith("RefusedA2-Tracker refused the request again (ref made-up-2)"), saysRefused(p, "k-empty"));
  await p.key("1");
  assert.ok(saysRefused(p, "p-empty").startsWith("Not askedA2-Tracker refused a request again (ref made-up-2)"), saysRefused(p, "p-empty"));
  assert.equal(p.priceCalls().length, 1);
  await p.tick(50_000);
  left = 70;
  await p.key("3");
  assert.ok(saysRefused(p, "wm-empty").startsWith("Not askedA2-Tracker refused a request again"), saysRefused(p, "wm-empty"));
  p.state.setup.held = { kind: "refused", wait_s: 70, step: 2, reference: "made-up-2" };
  await p.emit("market-prices", true);
  await p.key("1");
  assert.ok(saysRefused(p, "p-empty").includes("for 2 min"), saysRefused(p, "p-empty"));
  await p.click(p.button("p-empty", "Copy ref"));
  assert.ok(/2026-01-02 03:04:05 UTC; asked for the price list$/.test(p.copied[0]), p.copied[0]);
  // The app's word that nothing's held is taken.
  p.state.setup.held = null;
  await p.emit("market-prices", true);
  p.button("p-empty", "Show the current asks");
});

await check("A refusal that's over on its tab, with a later one from another: that one is said there, and no way to ask.", async () => {
  let step = 0;
  const p = await page({ launcher: true, dated: true, setup: { held: null }, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: steppedRefusal(++step) } : undefined) });
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.tick(61_000);
  await p.key("5");
  await p.key("1");
  const words = saysRefused(p, "p-empty");
  assert.ok(words.includes("(ref made-up-2)") && words.includes("for 2 min") && !words.includes("Try again"), words);
  assert.ok(p.$("p-again").hidden);
  await p.tick(121_000);
  p.button("p-empty", "Try again");
  assert.equal(p.priceCalls().length, 2);
});

await check("An old answer shown over a refusal: how long, over it, and which it is; a history not read says the hold.", async () => {
  const p = await page({ launcher: true, dated: true, setup: { held: null }, respond: (cmd, args) => (cmd === "market_prices" ? { ...listAnswer(args.ask), warning: steppedRefusal(2) } : undefined) });
  await p.click(p.button("p-empty", "Show the current asks"));
  const words = p.$("p-warn").textContent;
  assert.ok(words.includes("refused the request again (ref made-up-2)") && words.includes("for 2 min") && words.includes("quote the ref. This is the list as read"), words);
  await p.tick(61_000);
  assert.ok(p.$("p-warn").textContent.includes("for about a minute, on any tab"), p.$("p-warn").textContent);
  await p.click(p.main(0));
  p.run("P.item.history = null; P.item.historyError = null; drawHistory()");
  assert.ok(p.$("i-hist-said").textContent.includes("refused a request again (ref made-up-2)") && !p.$("i-hist-said").textContent.includes("Show the history"), p.$("i-hist-said").textContent);
});

await check("The first click after a refusal's wait is one request: an item's history follows its asks only once A2-Tracker has answered; and a busy history isn't asked again by itself if something was refused meanwhile.", async () => {
  // (Each ask of the item's: refused, then failed two ways, then answered.)
  const old = (args) => ({ ...worldsAnswer(args.item, args.world), cached: true, warning: refusal("failed") });
  const answers = [() => ({ __refuse: steppedRefusal(1, { route: "item" }) }), () => ({ __refuse: refusal("unreachable") }), old, () => undefined];
  let held = true;
  const p = await page({ launcher: true, dated: true, setup: { held: null }, respond: (cmd, args) => (cmd === "market_item_prices" ? answers.shift()(args) : cmd === "market_item_history" && held ? { __refuse: steppedRefusal(1, { route: "item" }) } : undefined) });
  const sent = () => p.priceCalls().map((c) => c.cmd);
  await p.type("100000001");
  await p.key("Enter", p.$("search"));
  // (Refused: the history's ask is the app's to hold back; it asks nothing.)
  assert.deepEqual(sent(), ["market_item_prices", "market_item_history"]);
  await p.tick(61_000);
  held = false;
  p.calls.length = 0;
  await p.click(p.button("i-worlds-said", "Try again"));
  assert.deepEqual(sent(), ["market_item_prices"], "one request");
  p.button("i-hist-said", "Try again");
  p.calls.length = 0;
  p.run("askWorlds(P.item)");
  await p.flush();
  assert.deepEqual(sent(), ["market_item_prices"], "an old copy is no answer either");
  p.calls.length = 0;
  p.run("askWorlds(P.item)");
  await p.flush();
  assert.deepEqual(sent(), ["market_item_prices", "market_item_history"], "answered: as ever");
  p.calls.length = 0;
  answers.push(() => ({ __refuse: refusal("unreachable") }));
  p.run("P.item.history = null; askWorlds(P.item)");
  await p.flush();
  assert.deepEqual(sent(), ["market_item_prices", "market_item_history"], "and from then on, whatever fails");

  // Without a refusal before it, an item's asks failing doesn't keep its history back.
  const q = await page({ launcher: true, respond: (cmd) => (cmd === "market_item_prices" ? { __refuse: refusal("unreachable") } : undefined) });
  await q.type("100000001");
  await q.key("Enter", q.$("search"));
  assert.deepEqual(q.priceCalls().map((c) => c.cmd), ["market_item_prices", "market_item_history"]);

  // Busy, then a refusal on another tab: the one more ask isn't sent, and a button offers it.
  for (const refusedToo of [false, true]) {
    const b = await page({ launcher: true, dated: true, respond: (cmd, args) => (cmd === "market_item_history" ? { __refuse: refusal("history_busy", { wait_s: 45 }) } : refusedToo && args && args.ask && args.ask.chests ? { __refuse: steppedRefusal(1) } : undefined) });
    await b.type("100000001");
    await b.key("Enter", b.$("search"));
    await b.tick(2000);
    await b.key("5");
    await b.key("1");
    await b.tick(120_000);
    assert.equal(b.calls.filter((c) => c.cmd === "market_item_history").length, refusedToo ? 1 : 2);
    b.button("i-hist-said", "Try again");
  }
});

await check("Your server is said where the list of worlds doesn't say it; every rule of the sheet is the launcher's page's, and nothing in it hides your server or the credit.", async () => {
  const p = await page({ launcher: true });
  assert.equal(p.$("where").textContent, "Testworld (Europe)");
  assert.ok((await page()).$("where").textContent.startsWith("· "));
  // The list says it while yours is the world shown: then it's only to be heard.
  assert.equal(p.$("world").options[0].textContent, "Testworld, your world");
  assert.ok(hasClass(p.$("where-box"), "heard") && !p.$("where-box").hidden);
  await pick(p, "world", "2503");
  await p.tick(600);
  assert.ok(!hasClass(p.$("where-box"), "heard"), "another world picked: yours is said beside it");
  await pick(p, "world", "");
  await p.tick(600);
  await p.key("6");
  assert.ok(!hasClass(p.$("where-box"), "heard") && p.$("p-world").hidden, "My trades has no list of worlds");
  const off = await page({ launcher: true, prices: false });
  assert.ok(!hasClass(off.$("where-box"), "heard") && off.$("p-world").hidden);
  const plain = read("market.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  let n = 0;
  for (const [, heads, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    n++;
    const one = [""];
    let deep = 0;
    for (const c of heads) {
      deep += c === "(" ? 1 : c === ")" ? -1 : 0;
      if (c === "," && !deep) one.push("");
      else one[one.length - 1] += c;
    }
    for (const s of one) assert.ok(s.trim().startsWith("html.in-shell"), s.trim());
    if (/display:\s*none/.test(body)) assert.doesNotMatch(heads, /#where|#bar|where-box|mk-yours|credit/);
  }
  assert.ok(n > 150, String(n));
});

// ---------------------------------------------------------------- what the page draws

// A trade log of two, and one of a character more.
const tradesAnswer = (rev) => {
  const base = { item: 100000001, name: "Testblade", grade: "Rare", count: 2, listed_ms: null, listed_fee: null, listed_on: null, sold_ms: null, market: null, fits: null, collected: null };
  const rows = [{ ...base, kind: "bought", at_ms: NOW - 5000, id: "B", kina: 7000 }, { ...base, kind: "listed", at_ms: NOW - 9000, id: "A", kina: 40 }];
  return { rev: rev || 1, you: "Player-A", kept: 2000, characters: [{ name: "Player-A", rows }, { name: "Player-B", rows: rows.slice(1) }] };
};
const withTrades = (cmd) => (cmd === "market_trades" ? tradesAnswer() : undefined);
// What a node says that shows (a part that's hidden says nothing), and every title and name.
const showing = (n) => (n.hidden ? "" : n.kids.map((k) => (typeof k === "string" ? k : showing(k))).join(" ")).replace(/\s+/g, " ").trim();
const whole = (p) => [p.$("panel"), ...p.$("panel").all()];
const said = (p) => whole(p).flatMap((n) => [n.kids.filter((k) => typeof k === "string").join(" "), n.title, n.getAttribute("aria-label") || "", n.placeholder, n.getAttribute("title") || "", n.getAttribute("placeholder") || ""]);
// No brackets round a word, no letter where a sign should be, and nothing that isn't there read
// out as words.
function clean(p, where) {
  for (const s of said(p)) {
    assert.ok(!/\[[^\]]*\]/.test(s), `${where}: ${s}`);
    assert.ok(!/[☆★📌⚑↻↗←→▲▼✓]/u.test(s), `${where}: ${s}`);
    assert.ok(!/\b(undefined|NaN|null)\b|\[object/.test(s), `${where}: ${s}`);
  }
  const main = whole(p).filter((n) => hasClass(n, "primary") && !n.disabled);
  const shownMain = main.filter((n) => {
    for (let a = n; a; a = a.parentElement) if (a.hidden) return false;
    return true;
  });
  assert.ok(shownMain.length <= 1, `${where}: one main button, not ${shownMain.map((n) => n.textContent)}`);
}

await check("Every tab, as it's opened, asked for and read, and an item: its words, none in brackets and no letter for a sign.", async () => {
  const p = await page({ launcher: true, favourites: [100000001, 100000002], pins: [100000002], alerts: [{ item: 100000001, below: 1300, above: null }], respond: withTrades });
  clean(p, "Search, nothing asked");
  assert.ok(showing(p.$("p-empty")).startsWith("Prices on Testworld Type an item's name"), showing(p.$("p-empty")));
  await p.click(p.button("p-empty", "Show the current asks"));
  clean(p, "Search");
  assert.equal(showing(p.$("p-line")), "2 items with a current ask on Testworld Read just now");
  assert.equal(showing(p.$("p-cols")), "Item Ask Listed Seen Grade Level Kind");
  assert.deepEqual(p.main(0).children.slice(1).map((n) => n.textContent), ["Test item 100000001", "1,200", "3", "1m", "Common", "10", "Equip, t1"]);
  assert.equal(showing(p.$("p-pages")), "Page 1 of 3");
  assert.equal(showing(p.$("p-credit")), "Prices: A2-Tracker's public view. Lowest asks, not sales, 5 min behind A2-Tracker");
  // The sort's arrow is the head's aria-sort, and only one has it.
  assert.deepEqual(p.$("p-cols").children.filter((n) => n.getAttribute("aria-sort")).map((n) => [n.textContent, n.getAttribute("aria-sort")]), [["Item", "ascending"]]);
  // Narrowed: how many ways, on the button; and in the line over the list.
  await pick(p, "f-grade", "Rare");
  await p.tick(600);
  assert.equal(p.$("filters-open").textContent, "Filters 1");
  assert.ok(showing(p.$("p-status")).includes("on Testworld, Rare"), showing(p.$("p-status")));

  await p.key("2");
  clean(p, "Favourites");
  assert.equal(showing(p.$("p-alerts")), "1 of 1 alert met on this read (this page) Only met Met first");
  assert.ok(showing(p.rows()[0]).includes("≤ 1,300 Kina, met"), showing(p.rows()[0]));
  assert.ok(p.$("fav-note").hidden);

  await p.key("3");
  clean(p, "World Market");
  assert.ok(showing(p.$("wm-line")).endsWith("60 items on Testworld's board Read just now"), showing(p.$("wm-line")));
  assert.equal(showing(p.$("wm-cols")), "Item Profit % Yours Pool med. WM ask Cheaper Pool low Place Region All");
  assert.ok(showing(p.$("wm-more")).startsWith("An estimate from asks, not sales. How it's worked out Profit is an estimate"), showing(p.$("wm-more")));
  // Green only where there's a gain.
  const coloured = () => p.$("wm-rows").children.map((li) => li.children[2].children[2]).map((n) => [hasClass(n, "gain"), hasClass(n, "loss"), n.textContent[0]]);
  assert.ok(coloured().length === 50 && coloured().every(([gain, loss, sign]) => gain && !loss && sign === "+"));
  await p.click(p.button("wm-dir", "Buy there, sell here"));
  assert.ok(coloured().every(([gain, loss, sign]) => !gain && loss && sign === "−"), "each at a loss the other way");

  await p.key("4");
  clean(p, "Drops");
  assert.equal(showing(p.$("dr-line")), "Drops on All worlds Testworld 4 drops of 12% or more, the last 7 days Read just now");

  await p.key("5");
  clean(p, "Kina");
  assert.ok(showing(p.$("k-line")).startsWith("A million Kina on Testworld"), showing(p.$("k-line")));
  assert.equal(whole(p).filter((n) => hasClass(n, "lead") && hasClass(n, "mk-kfig")).length, 1, "the cheapest's figure leads, alone");

  await p.key("6");
  clean(p, "My trades");
  assert.equal(showing(p.$("totals")), "0 Collected, 0 times 7,000 Kina Bought, 1 purchase 0 Sold 1 Listed, fees 40 Kina");
  assert.deepEqual(p.$("characters").children.map((b) => [b.textContent, b.getAttribute("aria-checked")]), [["Player-A", "true"], ["Player-B", "false"]]);
  assert.ok(showing(p.$("log").children[0]).includes("Bought") && showing(p.$("log").children[0]).endsWith("−7,000 Kina"), showing(p.$("log").children[0]));
  assert.ok(showing(p.$("items")).includes("Bought 2 in 1 purchase for 7,000 Kina, 3,500 Kina each on average Listed 2 in 1 listing (fees 40 Kina)"), showing(p.$("items")));

  await p.key("1");
  await p.click(p.main(1));
  clean(p, "an item");
  assert.ok(showing(p.$("i-ask")).startsWith("999 Kina Lowest ask on Testworld 2 listings, seen 1m ago Open on A2-Tracker Copy ID Copy name"), showing(p.$("i-ask")));
  assert.equal(showing(p.$("i-wcols")), "World Region Side Ask Listed Seen");
  assert.deepEqual(p.$("i-worlds").children.map((li) => li.getAttribute("aria-current")), [null, "true"], "the world shown is the marked row (the cheapest first)");
  assert.ok(showing(p.$("i-worlds")).includes("Testworld Yours"), showing(p.$("i-worlds")));
  assert.equal(p.$("i-days").children.filter((b) => b.getAttribute("aria-checked") === "true").length, 1);
});

await check("With nothing to show it's said what that means, with the one thing to do: no world known, prices off, refused, asked for, no trades.", async () => {
  const none = await page({ launcher: true, shown: null, respond: (cmd) => (cmd === "market_trades" ? { rev: 1, you: null, kept: 2000, characters: [] } : undefined) });
  none.state.setup.your_server = null;
  none.state.setup.server_name = null;
  await none.emit("market-world", null);
  assert.ok(hasClass(none.$("p-world"), "ask") && none.$("world").options[0].textContent === "Pick a world");
  for (const [k, id, words] of [["1", "p-empty", "Pick a world"], ["2", "p-empty", "Pick a world"], ["3", "wm-empty", "Pick a world"], ["5", "k-empty", "Pick a world"], ["6", "trades-empty", "No trades yet"]]) {
    await none.key(k);
    clean(none, `${k}, nothing known`);
    assert.ok(showing(none.$(id)).startsWith(words), showing(none.$(id)));
  }
  assert.ok(none.$("clear").hidden && none.$("where-box").hidden);

  const off = await page({ launcher: true, prices: false, favourites: [100000001] });
  for (const k of ["1", "2", "3", "4", "5"]) {
    await off.key(k);
    clean(off, `${k}, prices off`);
    assert.ok(showing(off.$("prices-off")).includes("Settings, General, Market prices"), k);
    assert.ok(!off.$("prices-off").all().some((n) => n.localName === "button"), "no way to the settings here: no button that says so");
  }
  // Where the launcher has a way there, a button; it goes to that tab and asks nothing.
  off.run("window.GCInShell = { settings: (tab) => (window.went = tab) }; drawMarket()");
  await off.click(off.button("prices-off", "Open settings"));
  assert.equal(off.run("window.went"), "general");
  assert.deepEqual(off.priceCalls(), []);

  // A refusal with its ref: said, the ref to copy, and no way to ask till its time is over.
  const no = await page({ launcher: true, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: refusal("refused", { wait_s: 600, ref: "made-up-ref" }) } : undefined) });
  await no.click(no.button("p-empty", "Show the current asks"));
  for (const [k, id] of [["1", "p-empty"], ["3", "wm-empty"], ["4", "dr-empty"], ["5", "k-empty"]]) {
    await no.key(k);
    clean(no, `${k}, refused`);
    assert.ok(showing(no.$(id)).startsWith("Refused A2-Tracker refused the request (ref made-up-ref)"), showing(no.$(id)));
    assert.ok(!no.$(id).all().some((n) => n.textContent === "Try again"));
    await no.click(no.button(id, "Copy ref"));
  }
  assert.deepEqual(no.copied, Array(4).fill("A2-Tracker ref made-up-ref"));
  // The page's link to A2-Tracker is there all the same.
  assert.ok(!no.$("p-credit").hidden && !no.$("mk-foot").hidden && !no.$("credit-link").hidden);

  // While it's asked for.
  const slow = await page({ launcher: true, respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? new Promise(() => {}) : undefined) });
  await slow.click(slow.button("p-empty", "Show the current asks"));
  for (const [k, id] of [["1", "p-empty"], ["3", "wm-empty"], ["4", "dr-empty"], ["5", "k-empty"]]) {
    await slow.key(k);
    if (k === "1") continue; // (Put aside while it was coming: asked for as the tab's back.)
    assert.ok(showing(slow.$(id)).startsWith("Asking A2-Tracker…"), showing(slow.$(id)));
  }
});

await check("Whose prices they are, and their link, stand under what's shown: the list's panel, or an item's; one panel at a time.", async () => {
  const p = await page({ launcher: true });
  const under = () => p.$("mk-foot").parentElement.id;
  assert.deepEqual([under(), p.$("mk-main").hidden, p.$("p-item").hidden], ["mk-main", false, true]);
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  assert.deepEqual([under(), p.$("mk-main").hidden, p.$("p-item").hidden], ["i-main", true, false]);
  assert.equal(p.$("credit-link").textContent, "This item on A2-Tracker");
  for (const k of ["5", "3", "4", "2"]) {
    await p.key(k);
    assert.deepEqual([under(), p.$("mk-main").hidden, p.$("p-credit").hidden], ["mk-main", false, false], k);
  }
  await p.key("1");
  assert.ok(p.$("i-main").hidden === false && p.run("P.view") === "list");
  assert.equal(under(), "mk-main");
  // Off: nothing of A2-Tracker's is shown, so nothing is said to be.
  const off = await page({ launcher: true, prices: false });
  assert.ok(off.$("mk-foot").hidden);
});

await check("The site items open on is picked from the list under its button: kept, asking nothing; what the site can't do is marked on the button; Esc, a press elsewhere and another tab shut it.", async () => {
  const p = await page({ launcher: true });
  const asked = p.priceCalls().length;
  assert.ok(p.$("opens-pop").hidden && p.$("opens").textContent === "Opens on A2-Tracker" && p.$("opens-warn").hidden);
  await p.click(p.$("opens"));
  assert.ok(!p.$("opens-pop").hidden && p.$("opens").getAttribute("aria-expanded") === "true");
  assert.deepEqual(p.$("sites").children.map((b) => b.getAttribute("aria-checked")), ["true", "false", "false", "false", "false"]);
  p.button("sites", "QuestLog").focus();
  await p.click(p.button("sites", "QuestLog"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_source").map((c) => c.args), [{ source: "questlog" }]);
  assert.equal(p.$("opens").textContent, "Opens on QuestLog");
  assert.ok(!p.$("opens-warn").hidden && p.$("opens").title.includes("QuestLog has no item page"), p.$("opens").title);
  assert.ok(!p.$("site-note").hidden);
  assert.ok(p.ctx.document.activeElement === p.button("sites", "QuestLog"), "the keyboard's place, over the list drawn again");
  clean(p, "the sites");
  await p.click(p.$("open-market"));
  assert.ok(p.calls.at(-1).cmd === "open_market_link" && p.calls.at(-1).args.url.startsWith("https://questlog.gg/"), JSON.stringify(p.calls.at(-1)));
  // A press in it leaves it open; one elsewhere shuts it.
  const press = (n) => p.ctx.document.on.pointerdown.forEach((f) => f({ target: n }));
  press(p.button("sites", "DaevaOS"));
  assert.ok(!p.$("opens-pop").hidden);
  press(p.$("mk-main"));
  assert.ok(p.$("opens-pop").hidden);
  // Esc: the list first, the keys back on its button; the page stays.
  await p.click(p.$("opens"));
  let through = 0;
  p.ctx.document.addEventListener("keydown", () => (through += 1));
  await p.key("Escape", p.button("sites", "DaevaOS"));
  assert.ok(p.$("opens-pop").hidden && through === 0);
  assert.ok(p.ctx.document.activeElement === p.$("opens"), "the keys back on the button");
  await p.click(p.$("opens"));
  await p.key("2");
  assert.ok(p.$("opens-pop").hidden);
  assert.equal(p.priceCalls().length, asked, "none of it asked for a price");
});

await check("The list of sites shuts as the page is left, and as the keys go on past it; not while they go along it, nor as it's drawn again.", async () => {
  const p = await page({ launcher: true });
  const out = (to) => p.$("opens-box").on.focusout.forEach((f) => f({ relatedTarget: to }));
  await p.click(p.$("opens"));
  out(p.button("sites", "DaevaOS"));
  out(p.$("opens"));
  out(null);
  assert.ok(!p.$("opens-pop").hidden);
  out(p.$("credit-link"));
  assert.ok(p.$("opens-pop").hidden && p.$("opens").getAttribute("aria-expanded") === "false");
  await p.click(p.$("opens"));
  await turned(p, false);
  await turned(p, true);
  assert.ok(p.$("opens-pop").hidden, "left by the launcher's menu: shut as it's come back to");
  assert.deepEqual(p.priceCalls(), []);
});

await check("An item: its history, or its alert and listing, one at a time where there's no room for both; the pick stays from item to item, asks nothing, and the chart is drawn to its box as it's shown.", async () => {
  const H = 3_600_000;
  const start = Math.floor(NOW / H) * H - 24 * H;
  const hours = Array.from({ length: 24 }, (_, i) => ({ start_ms: start + i * H, lowest: 900, highest: 1100, average: 1000, samples: 60 }));
  const p = await page({ launcher: true, alerts: [{ item: 100000001, below: 1000, above: 999000 }], respond: (cmd, args) => (cmd === "market_item_history" ? { ...historyAnswer(args.item, args.world, args.days), hours, since_ms: start, until_ms: NOW } : undefined) });
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  const [chart, both] = p.$("i-part").children;
  const picked = () => [p.$("i-box").dataset.part, chart.getAttribute("aria-checked"), both.getAttribute("aria-checked")];
  assert.deepEqual(picked(), ["chart", "true", "false"]);
  assert.deepEqual([showing(chart), showing(both)], ["Price history", "Alert and listing"]);
  assert.ok(!p.$("i-part-set").hidden && both.title.includes("set: ≤ 1,000 or ≥ 999,000"), both.title);
  const asked = p.priceCalls().length;
  // Hidden, its chart has no width; the window made another size meanwhile.
  await p.click(both);
  assert.deepEqual(picked(), ["do", "false", "true"]);
  p.$("i-chart").clientWidth = 600;
  await p.click(chart);
  assert.deepEqual(picked(), ["chart", "true", "false"]);
  assert.equal(p.run("C.W"), 600);
  assert.equal(p.priceCalls().length, asked, "nothing asked");
  await p.click(both);
  await p.click(p.$("i-back"));
  await p.click(p.main(1));
  assert.equal(picked()[0], "do");
  assert.ok(p.$("i-part-set").hidden && !both.title.includes("set:"), "no alert on this one");
  assert.deepEqual(p.priceCalls().slice(asked).map((c) => c.cmd), ["market_item_prices", "market_item_history"], "asked for as ever, whichever is shown");
  clean(p, "an item's alert and listing");
  // One is hidden only where there's no room for both, and there the choice shows.
  const rules = sheetRules(read("market.css"));
  const hides = rules.filter((r) => /display: none/.test(r.body) && /\.mk-item-do|\.mk-hist-part$|\.mk-item-part/.test(r.sel));
  assert.deepEqual(hides.map((r) => [r.at, r.sel.includes("mk-item-part")]), [["@container item not (min-width: 62rem)", false], ["@container item not (min-width: 62rem)", false], ["@container item (min-width: 62rem)", true]]);
});

await check("A Kina chest has an alert only: the choice says so.", async () => {
  const p = await page({ launcher: true, favourites: [516130001], respond: (cmd, args) => (cmd === "market_prices" ? { ...listAnswer(args.ask, [row(516130001, 1710, { name: "Made-up chest", market_kind: "kina-chests" })]), pages: 1 } : undefined) });
  await p.click(p.$("fav-tab"));
  await p.click(p.main(0));
  assert.ok(p.$("i-calc").hidden);
  assert.equal(showing(p.$("i-part")), "Price history Price alert");
  assert.ok(!p.$("i-part-do").title.includes("listing"), p.$("i-part-do").title);
});

// A sheet's rules one selector at a time, in order: the at-rule they stand in, the selector as
// written and each it stands for, and how much it weighs (an :is() or :not() as its strongest).
function sheetRules(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const parts = (s) => {
    const out = [""];
    let deep = 0;
    for (const c of s) {
      deep += c === "(" ? 1 : c === ")" ? -1 : 0;
      if (c === "," && !deep) out.push("");
      else out[out.length - 1] += c;
    }
    return out.map((x) => x.trim()).filter(Boolean);
  };
  const heavier = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const weigh = (s) => {
    const w = [0, 0, 0];
    let rest = s;
    for (let m; (m = /:(is|not|has|where)\(((?:[^()]|\([^()]*\))*)\)/.exec(rest)); rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length)) {
      if (m[1] === "where") continue;
      const most = parts(m[2]).map(weigh).sort(heavier).at(-1);
      most.forEach((n, i) => (w[i] += n));
    }
    rest = rest.replace(/::[\w-]+/g, () => ((w[2] += 1), ""));
    rest = rest.replace(/\[[^\]]*\]/g, () => ((w[1] += 1), ""));
    rest = rest.replace(/#[\w-]+/g, () => ((w[0] += 1), ""));
    rest = rest.replace(/[.:][\w-]+/g, () => ((w[1] += 1), ""));
    w[2] += (rest.match(/[a-z][\w-]*/gi) || []).length;
    return w;
  };
  const each = (s) => {
    const m = /:is\(([^()]*)\)/.exec(s);
    return m ? parts(m[1]).flatMap((one) => each(s.slice(0, m.index) + one + s.slice(m.index + m[0].length))) : [s];
  };
  const out = [];
  const walk = (s, at) => {
    for (let i = 0, open; (open = s.indexOf("{", i)) >= 0; ) {
      let j = open + 1;
      for (let deep = 1; deep; j++) deep += s[j] === "{" ? 1 : s[j] === "}" ? -1 : 0;
      const head = s.slice(i, open).trim();
      const body = s.slice(open + 1, j - 1);
      if (head.startsWith("@container") || head.startsWith("@media")) walk(body, head);
      else if (!head.startsWith("@")) for (const sel of parts(head)) out.push({ at, sel, each: each(sel), body, weight: weigh(sel) });
      i = j;
    }
  };
  walk(src, "");
  out.forEach((r, n) => (r.n = n));
  out.wins = (rules, prop) => {
    const has = rules.filter((r) => new RegExp(`(^|[;\\s])${prop}:`).test(r.body)).sort((a, b) => heavier(a.weight, b.weight) || a.n - b.n);
    return has.length ? new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]*)`).exec(has.at(-1).body)[1].trim() : null;
  };
  return out;
}

await check("Every world, where there's room: region and side are shown (what hides them elsewhere is no stronger), in columns the rows have as the heads do.", async () => {
  const rules = sheetRules(read("market.css"));
  const last = (r, c) => r.each.some((s) => new RegExp(`\\${c}$`).test(s));
  const wide = (r) => r.at === "" || r.at === "@container worlds (min-width: 40rem)";
  for (const c of [".w-region", ".w-side"]) {
    assert.equal(rules.wins(rules.filter((r) => r.at === "" && last(r, c)), "display"), "none", c);
    assert.equal(rules.wins(rules.filter((r) => wide(r) && last(r, c)), "display"), "block", c);
  }
  const cols = (c) => rules.wins(rules.filter((r) => wide(r) && last(r, c)), "--cols");
  assert.equal(cols(".mk-wrow"), "minmax(0, 1fr) calc(90 * var(--u)) calc(90 * var(--u)) var(--figs)");
  assert.equal(cols(".mk-wcols"), cols(".mk-wrow"));
  assert.equal(rules.wins(rules.filter((r) => wide(r) && last(r, ".w-where")), "display"), "none", "said once");
});

await check("A column sorted the least first has its arrow up, the most first down.", async () => {
  // (The kit's sheet, then the page's, as they're loaded; what's for a head in a list.)
  const rules = sheetRules(`${read("pagekit.css")}\n${read("market.css")}`);
  const arrow = (way, side) => rules.wins(rules.filter((r) => r.each.some((s) => s.includes(".gk-rhead") && /\[aria-sort[^\]]*\][^ ]*::after$/.test(s) && !s.includes(way === "ascending" ? '"descending"' : '="ascending"'))), `border-${side}-color`);
  assert.deepEqual([arrow("ascending", "bottom"), arrow("ascending", "top")], ["var(--mark)", "transparent"]);
  assert.deepEqual([arrow("descending", "bottom"), arrow("descending", "top")], [null, "var(--mark)"]);
});

await check("Drops: where the alert's time has no head of its own it stands with its word.", async () => {
  const rules = sheetRules(read("market.css"));
  const gone = rules.find((r) => r.sel === "html.in-shell #dr-cols .mk-pcols > :last-child" && /display: none/.test(r.body));
  const word = rules.find((r) => r.sel.endsWith(".d-sent::before"));
  assert.ok(gone && word && gone.at === word.at && word.body.includes('content: "sent "'));
});

await check("An alert with both limits says one or the other, on its row and in its titles.", async () => {
  const p = await page({ favourites: [100000001], alerts: [{ item: 100000001, below: 1000, above: 999000 }] });
  await p.click(p.$("fav-tab"));
  const r = p.rows()[0];
  const tag = r.all().find((n) => hasClass(n, "mk-palert"));
  assert.equal(showing(tag), "≤ 1,000 or ≥ 999,000 Kina");
  assert.ok(tag.title.startsWith("Your alert: ≤ 1,000 or ≥ 999,000 Kina\n"), tag.title);
  assert.ok(r.all().find((n) => hasClass(n, "mk-alert-open")).title.includes("≤ 1,000 or ≥ 999,000"));
});

await check("My trades: clearing asks once more, with a button that keeps them; a log read again while something is pressed is drawn once it's let go.", async () => {
  let rev = 1;
  const p = await page({ launcher: true, stored: { "market-tab": "trades" }, respond: (cmd) => (cmd === "market_trades" ? tradesAnswer(rev) : undefined) });
  const cleared = () => p.calls.filter((c) => c.cmd === "clear_market_trades");
  assert.equal(p.$("clear").textContent, "Clear this log");
  await p.click(p.$("clear"));
  assert.equal(p.$("clear").textContent, "Clear 2 trades");
  assert.ok(hasClass(p.$("clear"), "sure") && !p.$("clear-keep").hidden);
  // What it asks, in the foot's note's place.
  assert.deepEqual([p.$("clear-what").textContent, p.$("clear-what").hidden, p.$("clear-note").hidden], ["Clear this character's trades for good?", false, true]);
  await p.click(p.$("clear-keep"));
  assert.ok(p.$("clear").textContent === "Clear this log" && p.$("clear-keep").hidden && !hasClass(p.$("clear"), "sure"));
  assert.deepEqual([p.$("clear-what").hidden, p.$("clear-note").hidden], [true, false]);
  assert.deepEqual(cleared(), []);
  // Left alone it goes back by itself.
  await p.click(p.$("clear"));
  await p.tick(6000);
  assert.ok(p.$("clear").textContent === "Clear this log" && p.$("clear-keep").hidden);
  // Read again (the game sent something) with a button held down: not under it.
  const first = p.$("characters").children[0];
  const doc = p.ctx.document;
  doc.on.pointerdown.forEach((f) => f({ target: p.$("characters").children[1] }));
  rev = 2;
  await p.emit("market-trades");
  assert.ok(p.$("characters").children[0] === first, "what's pressed is still there");
  doc.on.pointerup.forEach((f) => f({}));
  await p.tick(1);
  assert.ok(p.$("characters").children[0] !== first, "and drawn once it's let go");
  // Asked twice: cleared, for that character.
  await p.click(p.$("clear"));
  await p.click(p.$("clear"));
  assert.deepEqual(cleared().map((c) => c.args), [{ character: "Player-A" }]);
});

// ---------------------------------------------------------------- where the prices come from
//
// (Every check above has a setup that tells no sources: A2-Tracker's page, as it was.)

const PARTS = ["list", "worlds", "history", "board", "drops", "chests"];
const canDo = (...parts) => Object.fromEntries(PARTS.map((k) => [k, parts.includes(k)]));
const A2T_SOURCE = { id: "a2-tracker", name: "A2-Tracker", host: "a2-tracker.com", online: true, credit: "A2-Tracker's public view. Lowest asks, not sales", can: canDo(...PARTS) };
const YOURS_SOURCE = { id: "yours", name: "Your prices", host: null, online: false, credit: "what you paid, asked or typed in yourself. Not market prices", can: canDo() };
// A later site's, made up: it can do what a check says.
const madeUpSource = (...parts) => ({ id: "made-up", name: "Madeup", host: "made-up.test", online: true, credit: "Madeup's hourly asks, not sales", can: canDo(...parts) });
// What market_setup says with a source picked, and the switch (`page`'s options).
function sourced(from, { on = true, third = null, ...more } = {}) {
  const sources = [A2T_SOURCE, ...(third ? [third] : []), YOURS_SOURCE];
  return { launcher: true, link: from === "made-up" ? "https://made-up.test/market" : undefined, prices: on && sources.find((s) => s.id === from).online, setup: { price_source: from, prices_on: on, price_sources: sources, held: null, source: "daevaos", ...more } };
}
const pickSource = (p, from, on = true) => {
  Object.assign(p.state.setup, { price_source: from, prices_on: on });
  p.state.setup.prices.enabled = on && p.state.setup.price_sources.find((s) => s.id === from).online;
};

// The app's part of "Your prices", made up: trades as market_own_item gives them, and prices typed.
const HOUR = 3_600_000;
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();
const paidEntry = (ago, count, total, more) => ({ at_ms: NOW - ago, character: "Player-A", count, total, each: count ? Math.floor((2 * total + count) / (2 * count)) : null, each_exact: !!count && total % count === 0, ...more });
const askedEntry = (ago, count, fee, more) => {
  const total = { lo: Math.max(1, 50 * fee), hi: 50 * fee + 49 };
  const each = count ? { lo: Math.ceil(total.lo / count), hi: Math.floor(total.hi / count) } : null;
  return { at_ms: NOW - ago, character: "Player-A", count, market: null, fee, total, each: each && each.lo <= each.hi ? each : null, sold_ms: null, ...more };
};
function ownApp({ paid = {}, asked = {}, typed = [], unread = {}, more = () => undefined } = {}) {
  const st = { typed: typed.map((x, i) => ({ id: i + 1, market: null, day: today, ...x })), next: typed.length + 1, refuse: null };
  const known = (item) => OWN.find((f) => f.item === item) || null;
  st.item = (item) => ({
    item, known: known(item), chest_kinah: (CHESTS.find((c) => c.item === item) || {}).kinah ?? null,
    paid: paid[item] || [], paid_count: (paid[item] || []).length, paid_unread: (unread.paid || {})[item] || 0,
    asked: asked[item] || [], asked_count: (asked[item] || []).length, asked_unread: (unread.asked || {})[item] || 0,
    typed: st.typed.filter((x) => x.item === item).map(({ item: _, ...x }) => ({ ...x, seen_ms: Date.parse(`${x.day}T12:00:00Z`), written_ms: NOW })), typed_most: 50,
  });
  st.line = (item) => {
    const a = st.item(item);
    const one = { paid: a.paid[0] || null, asked: a.asked[0] || null, typed: a.typed[0] || null };
    if (!one.paid && !one.asked && !one.typed) return null;
    return { item, name: null, grade: null, kind: null, level: null, slot: null, ...a.known, ...one, last_ms: Math.max(...[one.paid?.at_ms, one.asked?.at_ms, one.typed?.seen_ms].filter(Boolean)) };
  };
  st.respond = (cmd, args, state) => {
    const mine = more(cmd, args, state);
    if (mine !== undefined) return mine;
    if (cmd === "market_own_item") return st.item(args.item);
    if (cmd === "market_own_items") {
      const lines = (args.items || [...new Set([...Object.keys(paid), ...Object.keys(asked), ...st.typed.map((x) => x.item)].map(Number))]).map(st.line).filter(Boolean);
      if (!args.items) lines.sort((a, b) => b.last_ms - a.last_ms);
      return { lines, total: lines.length };
    }
    if (cmd === "set_market_own_price") {
      if (st.refuse) return { __refuse: st.refuse };
      const { id, item, each, market, day } = args;
      if (id == null) st.typed.push({ id: st.next++, item, each, market, day });
      else Object.assign(st.typed.find((x) => x.id === id), { each, market, day });
      return st.item(item);
    }
    if (cmd === "remove_market_own_price") {
      const gone = st.typed.find((x) => x.id === args.id);
      st.typed = st.typed.filter((x) => x !== gone);
      return st.item(gone.item);
    }
    return ownRespond(cmd, args);
  };
  return st;
}
// What shows (or is said of what shows), each with the element that says it.
const isShown = (n) => {
  for (let a = n; a; a = a.parentElement) if (a.hidden) return false;
  return true;
};
const sayings = (p) =>
  [p.$("panel"), ...p.$("panel").all()].filter(isShown).flatMap((n) => [n.kids.filter((k) => typeof k === "string").join(" "), n.title, n.getAttribute("aria-label") || "", n.placeholder].filter(Boolean).map((s) => [s, n]));
// Another source is picked: nothing that shows names A2-Tracker, but as a site to open a link on
// or as one of the sources to pick.
function notA2T(p, where) {
  for (const [s, n] of sayings(p)) if (/A2-Tracker|a2-tracker/.test(s)) assert.ok(n.closest("#p-from") || n.closest("#opens-pop") || (n.dataset.focus || "").startsWith("on:a2-tracker"), `${where}: ${s}`);
}
const ownRows = (p, id = "results") => p.$(id).children;
const rowMain = (li) => li.children.find((n) => hasClass(n, "mk-result-main"));
const figureOf = (li) => rowMain(li).children.find((n) => hasClass(n, "mk-of-yours")).textContent;
const LEAF = 100000001;
const openTyped = async (p, item) => {
  await p.type(String(item));
  await p.key("Enter", p.$("search"));
};

await check("\"Your prices\": every tab opened, everything typed, keyed and clicked, and nobody is asked for a price; no word calls them market prices, names A2-Tracker as their source, or is an error.", async () => {
  const app = ownApp({ paid: { [LEAF]: [paidEntry(3 * HOUR, 2, 7000)] }, more: withTrades });
  const p = await page({ ...sourced("yours"), respond: app.respond, favourites: [LEAF, 200000004], pins: [LEAF] });
  const look = (where) => {
    clean(p, where);
    notA2T(p, where);
    for (const [s] of sayings(p)) if (/market prices?/i.test(s)) assert.ok(/not (a )?market price|Which source|Market prices/i.test(s), `${where}: ${s}`);
    if (p.run("tab") !== "trades") assert.equal(showing(p.$("p-credit")), "Your prices: what you paid, asked or typed in yourself. Not market prices", where);
    assert.ok(p.$("credit-link").hidden && p.$("p-world").hidden, where);
  };
  for (const [key, words] of [["1", null], ["2", null], ["3", "This source has no World Market board"], ["4", "This source has no drops feed"], ["5", "This source has no comparison of the Kina chests"], ["6", null]]) {
    await p.key(key);
    look(`tab ${key}`);
    if (!words) continue;
    assert.ok(showing(p.$("prices-off")).startsWith(words), showing(p.$("prices-off")));
    assert.deepEqual(p.$("prices-off").all().filter((n) => n.localName === "button").map((n) => [n.textContent, hasClass(n, "primary")]), [["Go to Search", true], ["Open DaevaOS's market", false]]);
    await p.click(p.button("prices-off", "Open DaevaOS"));
    assert.ok(p.calls.at(-1).cmd === "open_market_link" && p.calls.at(-1).args.url.startsWith("https://daevaos.com/market"));
    await p.click(p.button("prices-off", "Go to Search"));
    assert.deepEqual([p.run("tab"), p.ctx.document.activeElement.id], ["market", "search"]);
  }
  await p.key("1");
  await typed(p, "leaf");
  await p.key("Enter", p.$("search"));
  await p.key("ArrowDown", p.$("search"));
  look("a search");
  // Everything that can be pressed in what shows, again and again.
  for (const key of ["1", "2", "3", "4", "5"]) {
    await p.key(key);
    for (let i = 0; i < p.$("panel").all().filter((n) => n.localName === "button" && isShown(n) && !n.disabled).length && i < 80; i++) {
      const b = p.$("panel").all().filter((n) => n.localName === "button" && isShown(n) && !n.disabled)[i];
      if (b.closest("#tabs") || b.id === "close" || b.id === "pin") continue;
      await p.click(b);
      if (p.run("tab") !== "market" || key !== "1") await p.key(key);
      if (p.run("P.view") === "item") {
        look("an item");
        await p.key("Escape");
      }
    }
  }
  await p.emit("market-world", null);
  await p.emit("market-price-source", { source: "yours", on: true });
  await p.tick(600_000);
  assert.deepEqual(p.priceCalls(), [], "nobody is asked");
  assert.ok(!p.calls.some((c) => c.cmd === "set_market_price_source" || c.cmd === "set_market_prices"), "and the pick stays");
});

await check("\"Your prices\", the lists: an empty box shows every item with something of yours, the newest first; a search and Favourites show each item's newest figure, said for what it is; one with nothing has none; they follow what's typed in and traded.", async () => {
  const day = (ago) => new Date(NOW - ago).toISOString().slice(0, 10);
  const app = ownApp({
    paid: { [LEAF]: [paidEntry(75 * HOUR, 2, 7000)], 200000001: [paidEntry(2 * HOUR, 3, 10_000)], 200000007: [paidEntry(100 * HOUR, null, 9000)] },
    asked: { 200000004: [askedEntry(50 * HOUR, 1, 79)], 200000005: [askedEntry(51 * HOUR, 3, 79)], [LEAF]: [askedEntry(80 * HOUR, 1, 60)] },
    typed: [{ item: 200000008, each: 1200, day: day(240 * HOUR) }, { item: 516130001, each: 1710, day: day(250 * HOUR) }],
  });
  const p = await page({ ...sourced("yours"), respond: app.respond, favourites: [LEAF, 200000002, 200000008] });
  assert.deepEqual(p.calls.filter((c) => c.cmd === "market_own_items").map((c) => c.args), [{ items: null }]);
  assert.deepEqual(ownRows(p).map((li) => Number(li.children[0].dataset.star)), [200000001, 200000004, 200000005, LEAF, 200000007, 200000008, 516130001]);
  const said = (ago) => p.run(`dayText("${day(ago)}")`);
  assert.deepEqual(ownRows(p).map(figureOf), ["Paid about 3,333 each, 2h ago", "Asked 3,950 to 3,999, 2d ago", "Asked 1,317 to 1,333 each, 2d ago", "Paid 3,500 each, 3d ago", "Paid 9,000 in all, 4d ago", `Typed 1,200, ${said(240 * HOUR)}`, `Typed 1,710, not Kina, ${said(250 * HOUR)}`]);
  assert.match(said(240 * HOUR), /^\d{1,2} [A-Z][a-z]{2,3}( \d{4})?$/);
  // The title has each kind's newest, told apart.
  const all = rowMain(ownRows(p)[3]).children.find((n) => hasClass(n, "mk-of-yours")).title;
  assert.equal(all, "Yours, not a market price. The newest of each:\nPaid 3,500 each, 3d ago\nAsked 3,000 to 3,049, 3d ago");
  assert.equal(p.$("found").textContent, "7 items you have a price for");
  // A search: the app's own items, each with yours if there is any.
  await typed(p, "leaf");
  assert.equal(p.$("found").textContent, "9 items");
  assert.deepEqual(Object.fromEntries(ownRows(p).map((li) => [li.children[0].dataset.star, figureOf(li)])), { 200000003: "", 200000004: "Asked 3,950 to 3,999, 2d ago", 200000005: "Asked 1,317 to 1,333 each, 2d ago", 200000007: "Paid 9,000 in all, 4d ago", 200000006: "", 200000008: `Typed 1,200, ${said(240 * HOUR)}`, 200000001: "Paid about 3,333 each, 2h ago", 200000002: "", [LEAF]: "Paid 3,500 each, 3d ago" });
  // Favourites: theirs, the newest starred first.
  await p.key("2");
  assert.deepEqual(ownRows(p).map(figureOf), [`Typed 1,200, ${said(240 * HOUR)}`, "", "Paid 3,500 each, 3d ago"]);
  // One typed in elsewhere shows at once, and without a word to anybody.
  app.typed.push({ id: 90, item: 200000002, each: 55, market: null, day: today });
  await p.emit("market-own-prices", 200000002);
  assert.ok(figureOf(ownRows(p)[1]).startsWith("Typed 55, "), figureOf(ownRows(p)[1]));
  await p.key("1");
  await typed(p, "");
  assert.equal(p.$("found").textContent, "8 items you have a price for");
  // Nothing of yours at all: said, with what to do.
  const none = await page({ ...sourced("yours"), respond: ownApp().respond });
  assert.ok(showing(none.$("results-empty")).startsWith("Nothing of yours yet What you buy and list"), showing(none.$("results-empty")));
  // Put away, as at the app's start: not even the app is asked.
  const away = await page({ ...sourced("yours"), respond: ownApp().respond, showing: false });
  assert.deepEqual(away.calls.map((c) => c.cmd), ["market_setup"]);
});

await check("At the same moment what you paid goes before what you typed in, and that before what you asked.", async () => {
  const p = await page({ ...sourced("yours"), respond: ownApp().respond });
  const at = Date.parse(`${today}T12:00:00Z`);
  const first = (kinds) => p.run(`newestOfYours(${JSON.stringify({ item: 1, paid: null, asked: null, typed: null, ...kinds })}).text`).split(" ")[0];
  const [paid, asked, typed] = [{ ...paidEntry(0, 1, 5), at_ms: at }, { ...askedEntry(0, 1, 5), at_ms: at }, { each: 5, day: today, seen_ms: at }];
  assert.deepEqual([first({ paid, asked, typed }), first({ asked, typed }), first({ asked })], ["Paid", "Typed", "Asked"]);
});

await check("Prices off, or \"Your prices\": a row opens its item with what's known here, asking nobody; its ask, chart and every world aren't there; back, Esc and / work, the keys back on the row; an ID and Enter open one too, known or not.", async () => {
  for (const [name, o] of [["off", sourced("a2-tracker", { on: false })], ["off, an app that tells no sources", { launcher: true, prices: false }], ["yours", sourced("yours")]]) {
    const p = await page({ ...o, respond: ownRespond, alerts: [{ item: 200000004, below: 900, above: null }] });
    await typed(p, "testing");
    assert.equal(ownRows(p).length, 2, name);
    // The row: one button, what's copied and opened last.
    assert.ok(hasClass(ownRows(p)[0].children.at(-1), "mk-acts") && ownRows(p)[0].children.filter((n) => hasClass(n, "gk-pick")).length === 1);
    await p.click(rowMain(ownRows(p)[0]));
    assert.deepEqual([p.run("P.view"), p.$("p-item").hidden, p.$("mk-main").hidden, p.ctx.document.activeElement.id], ["item", false, true, "i-back"], name);
    clean(p, `${name}: an item`);
    const box = showing(p.$("i-ask"));
    assert.ok(box.startsWith("What the app knows Gear Kind Epic Grade 45 Level Open on A2-Tracker aion2.exchange QuestLog DaevaOS aion2.market Copy ID Copy name"), box);
    const sites = p.$("i-ask").all().filter((n) => (n.dataset.focus || "").startsWith("on:"));
    assert.deepEqual(sites.map((b) => b.disabled), [false, false, true, false, false]);
    assert.ok(sites[2].title.startsWith("QuestLog has no item page"), sites[2].title);
    await p.click(sites[1]);
    assert.equal(p.calls.at(-1).args.url, "https://aion2.exchange/items/200000004");
    for (const sel of [".mk-hist-part", ".mk-worlds-panel", "#i-part"]) assert.ok(p.ctx.document.querySelector(sel).hidden, `${name}: ${sel}`);
    assert.equal(p.$("i-box").dataset.part, "do", "what to do with it shows");
    assert.ok(p.$("i-sold-note").textContent.startsWith("The game's own listing window shows an item's last traded price"));
    assert.ok(!p.$("i-calc").hidden && p.$("c-each").value === "", "the calculator, its box empty");
    assert.equal(p.$("i-alert-said").textContent, "Set: at or below 900 Kina. Kept, but not checked now: there are no market asks to check it against.");
    p.$("i-alert-below").value = "800";
    await p.click(p.$("i-alert-set"));
    assert.deepEqual(p.calls.at(-1), { cmd: "set_market_alert", args: { item: 200000004, below: 800, above: null } }, "and it can be changed");
    // Back: by its button, by Esc and by /.
    await p.click(p.$("i-back"));
    assert.deepEqual([p.run("P.view"), p.ctx.document.activeElement.dataset.focus], ["list", "row:200000004"], name);
    await p.click(rowMain(ownRows(p)[1]));
    await p.key("Escape");
    assert.deepEqual([p.run("P.view"), p.ctx.document.activeElement.dataset.focus], ["list", "row:200000005"], name);
    await p.click(rowMain(ownRows(p)[1]));
    await p.key("/");
    assert.deepEqual([p.run("P.view"), p.ctx.document.activeElement.id], ["list", "search"], name);
    await openTyped(p, 200000008);
    assert.deepEqual([p.run("P.item.item"), showing(p.$("i-head")).startsWith("G Golden Leaf ID 200000008")], [200000008, true], showing(p.$("i-head")));
    await p.key("Escape");
    await openTyped(p, 987654321);
    assert.ok(showing(p.$("i-ask")).includes("Not in the app's own item data: only its ID is known."), showing(p.$("i-ask")));
    clean(p, `${name}: an item the app doesn't know`);
    assert.deepEqual(p.priceCalls(), [], name);
    // From Favourites, back there.
    await p.key("2");
    assert.equal(p.run("P.view"), "list");
  }
});

await check("An app that tells no sources: no list of them, no part for your prices, and A2-Tracker's words as they were.", async () => {
  const p = await page({ launcher: true });
  assert.ok(p.$("p-from-box").hidden);
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  assert.ok(p.$("i-own").hidden);
  assert.equal(p.$("i-part-said").textContent, "Alert and listing");
  // The words in its HTML are A2-Tracker's as written, with it picked too.
  const q = await page(sourced("a2-tracker"));
  for (const id of ["go", "p-again", "wm-again", "dr-again", "k-again"]) assert.ok(q.$(id).title === p.$(id).title && q.$(id).title.includes("A2-Tracker"), id);
  assert.ok(q.$("dr-honest").textContent.includes("as A2-Tracker last saw it"));
});

await check("A source that lacks a part: said in its place, nothing asked for it, and no error; without a list the app's own items open for that item's prices; what it does give is said to be its own.", async () => {
  const asks = (p) => p.priceCalls().map((c) => c.cmd);
  // Its answers as the app gives them: its own name and its own pages in them.
  const its = (a) => JSON.parse(JSON.stringify({ ...a, price_source: "made-up" }).replaceAll("https://a2-tracker.com/", "https://made-up.test/"));
  const respond = (cmd, args) => (cmd === "market_item_prices" ? its(worldsAnswer(args.item, args.world)) : cmd === "market_item_history" ? its(historyAnswer(args.item, args.world, args.days)) : cmd === "market_prices" ? its(listAnswer(args.ask)) : ownRespond(cmd, args));
  // One item's asks on every world, and no more (the likeliest next site's shape).
  const p = await page({ ...sourced("made-up", { third: madeUpSource("worlds") }), respond, favourites: [LEAF], pins: [LEAF], alerts: [{ item: LEAF, below: 5, above: null }] });
  assert.equal(showing(p.$("prices-off")), "This source has no list of prices: open an item for its own.");
  assert.ok(["go", "priced", "filters-open", "filters", "p-list"].every((id) => p.$(id).hidden) && !p.$("p-world").hidden);
  await typed(p, "leaf");
  assert.ok(!isOpen(p) && ownRows(p).length > 3 && p.$("prices-off").hidden === false, "no suggestions: the items themselves");
  notA2T(p, "no list");
  assert.ok(showing(p.$("p-credit")).startsWith("Prices: Madeup's hourly asks, not sales, 5 min behind"), showing(p.$("p-credit")));
  await p.key("2");
  assert.equal(ownRows(p).length, 1);
  assert.deepEqual(asks(p), []);
  await p.click(rowMain(ownRows(p)[0]));
  assert.deepEqual(asks(p), ["market_item_prices"], "its asks, and no history");
  assert.ok(showing(p.$("i-ask")).startsWith("999 Kina Lowest ask on Testworld"), showing(p.$("i-ask")));
  assert.equal(p.$("i-hist-said").textContent, "This source has no price history");
  assert.ok(p.$("i-days").hidden && p.$("i-hist").hidden && !p.ctx.document.querySelector(".mk-worlds-panel").hidden);
  assert.ok(p.$("i-alert-said").textContent.endsWith("this source has no list of prices to check it against."), p.$("i-alert-said").textContent);
  notA2T(p, "an item");
  clean(p, "a made-up source's item");
  // Its link back is its own page.
  assert.ok(!p.$("credit-link").hidden && p.$("credit-link").textContent === "This item on Madeup" && p.$("credit-link").title.startsWith(`Opens https://made-up.test/item/${LEAF} in your browser`), p.$("credit-link").title);
  await p.key("Escape");
  assert.equal(p.ctx.document.activeElement.dataset.focus, `row:${LEAF}`);
  for (const [k, words] of [["3", "World Market board"], ["4", "drops feed"], ["5", "comparison of the Kina chests"]]) {
    await p.key(k);
    await p.key(k);
    assert.ok(showing(p.$("prices-off")).startsWith(`This source has no ${words} Madeup gives none.`), showing(p.$("prices-off")));
    assert.ok(["wm", "drops", "kina", "p-list", "results-box"].every((id) => p.$(id).hidden), k);
    notA2T(p, k);
    clean(p, `made-up, ${k}`);
  }
  await pick(p, "world", "2503");
  await p.tick(600);
  assert.deepEqual(asks(p), ["market_item_prices"], "another world picked there asks nothing either");
  // A list, and nothing of one item: its ask is the list's, and no other world's.
  const q = await page({ ...sourced("made-up", { third: madeUpSource("list", "history") }), respond });
  await q.click(q.button("p-empty", "Show the current asks"));
  notA2T(q, "its list");
  await q.click(q.main(0));
  assert.deepEqual(asks(q), ["market_prices", "market_item_history"], "the history at once");
  assert.ok(showing(q.$("i-ask")).startsWith("1,200 Kina") && q.ctx.document.querySelector(".mk-worlds-panel").hidden);
  // Its refusals are its own, and it says so.
  const no = await page({ ...sourced("made-up", { third: madeUpSource(...PARTS) }), respond: (cmd) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: refusal("refused", { wait_s: 60, ref: "made-up-r", link: null }) } : undefined) });
  await no.click(no.button("p-empty", "Show the current asks"));
  assert.ok(showing(no.$("p-empty")).startsWith("Refused Madeup refused the request (ref made-up-r)"), showing(no.$("p-empty")));
  for (const k of ["1", "2", "3", "4", "5"]) {
    await no.key(k);
    notA2T(no, `refused, ${k}`);
  }
});

await check("Refused, told to wait or not reached with nothing read before: the app's own items for what was searched stand under it, one request made and no more; they open, and say why there's no ask; Favourites the same; the other tabs have a way to Search.", async () => {
  for (const [kind, more] of [["refused", { wait_s: 120, ref: "made-up" }], ["wait", { wait_s: 60 }], ["unreachable", {}]]) {
    const p = await page({ ...sourced("a2-tracker"), favourites: [LEAF, 200000004], respond: (cmd, args) => (PRICE_COMMANDS.includes(cmd) ? { __refuse: refusal(kind, more) } : ownRespond(cmd, args)) });
    assert.ok(p.$("p-own").hidden, "not before it's asked");
    await p.type("testing");
    await p.key("Enter", p.$("search"));
    await p.tick(1000);
    assert.equal(p.priceCalls().length, 1, kind);
    assert.ok(!p.$("p-own").hidden && !p.$("p-empty").hidden, kind);
    assert.equal(p.$("p-own-said").textContent, "The app's own items for “testing”, without prices");
    assert.deepEqual(ownRows(p, "p-own-rows").map((li) => Number(li.children[0].dataset.star)), [200000004, 200000005]);
    clean(p, `${kind}, its own items`);
    await p.click(rowMain(ownRows(p, "p-own-rows")[1]));
    assert.deepEqual([p.run("P.view"), p.run("P.item.own")], ["item", false]);
    assert.ok(showing(p.$("i-ask")).startsWith("not read Lowest ask on Testworld Couldn't be read."), showing(p.$("i-ask")));
    assert.ok(!p.$("i-calc").hidden && !p.$("i-alert").hidden);
    await p.key("Escape");
    assert.equal(p.ctx.document.activeElement.dataset.focus, "row:200000005", "back on its row");
    await p.key("2");
    assert.equal(p.$("p-own-said").textContent, "Your favourites, from the app's own item data, without prices");
    assert.equal(ownRows(p, "p-own-rows").length, 2);
    for (const [k, id] of [["3", "wm-empty"], ["4", "dr-empty"], ["5", "k-empty"]]) {
      await p.key(k);
      clean(p, `${kind}, ${k}`);
      await p.click(p.button(id, "Go to Search"));
      assert.deepEqual([p.run("tab"), p.ctx.document.activeElement.id], ["market", "search"], `${kind}, ${k}`);
    }
  }
  // With a list read before still there, it stays, and nothing's put under it.
  let no = false;
  const p = await page({ ...sourced("a2-tracker"), respond: (cmd, args) => (no && cmd === "market_prices" ? { __refuse: refusal("unreachable") } : ownRespond(cmd, args)) });
  await p.click(p.button("p-empty", "Show the current asks"));
  no = true;
  await p.click(p.$("p-again"));
  assert.ok(p.rows().length === 2 && !p.$("p-warn").hidden && p.$("p-own").hidden);
});

await check("An item's \"Your prices\": what you paid, asked and typed in, each in its own words, told apart, never put together; how sure each is; a few of each and the rest at a click; what couldn't be read is counted.", async () => {
  const app = ownApp({
    paid: { [LEAF]: [paidEntry(HOUR, 2, 7000), paidEntry(2 * HOUR, 3, 10_000, { character: null }), paidEntry(3 * HOUR, 1, 3600), paidEntry(4 * HOUR, null, 8000), paidEntry(5 * HOUR, 1, 3700)] },
    asked: { [LEAF]: [askedEntry(HOUR, 1, 79, { market: { kind: "world" } }), askedEntry(2 * HOUR, 3, 79, { market: { kind: "server", id: 1301 }, sold_ms: NOW - HOUR })] },
    typed: [{ item: LEAF, each: 1200, market: { kind: "server", id: 1301 }, day: "2026-01-29" }, { item: LEAF, each: 1300, market: { kind: "server", id: 7777 } }],
    unread: { paid: { [LEAF]: 2 }, asked: { [LEAF]: 1, 516130001: 1 } },
  });
  const p = await page({ ...sourced("yours"), respond: app.respond });
  await openTyped(p, LEAF);
  const rows = () => p.$("i-own-rows").children.map(showing);
  assert.ok(!p.$("i-own").hidden && p.$("i-own-said").textContent === "Your own trades and what you typed in. Not market prices.");
  const at = (h) => p.run(`when(${NOW - h * HOUR})`);
  assert.deepEqual(rows(), [
    `You paid 3,500 Kina each 7,000 Kina for 2 ${at(1)}, Player-A, market not known`,
    `You paid about 3,333 Kina each 10,000 Kina for 3 ${at(2)}, not known whose, market not known`,
    `You paid 3,600 Kina for one ${at(3)}, Player-A, market not known`,
    "Show 2 more purchases",
    "2 more purchases whose Kina wasn't read.",
    `You asked 3,950 to 3,999 Kina worked back from the fee, 79 Kina ${at(1)}, World Market, Player-A`,
    `You asked 1,317 to 1,333 Kina each 3,950 to 3,999 Kina for 3, worked back from the fee, 79 Kina; each assumes the fee is on the whole price ${at(2)}, Testworld (Europe) market, Player-A, sold ${at(1)}`,
    "1 more listing whose fee wasn't read.",
    `Typed by you 1,200 Kina each seen ${p.run('dayText("2026-01-29")')}, Testworld's market Edit Remove`,
    `Typed by you 1,300 Kina each seen ${p.run(`dayText("${today}")`)}, server 7777 Edit Remove`,
  ]);
  assert.ok(!rows().some((r) => /average/i.test(r)));
  clean(p, "your prices");
  await p.click(p.button("i-own-rows", "Show 2 more"));
  assert.ok(rows()[3].startsWith("You paid 8,000 Kina in all how many wasn't read"), rows()[3]);
  assert.equal(p.$("i-own-rows").children.filter((li) => showing(li).startsWith("You paid")).length, 5);
  // A chest's typed price isn't in Kina, and its listings can't be worked back.
  app.typed.push({ id: 80, item: 516130001, each: 1710, market: null, day: today });
  await p.key("Escape");
  await openTyped(p, 516130001);
  assert.deepEqual(rows().slice(0, 1), ["1 listing of yours: a chest's price can't be worked back from its fee."]);
  assert.ok(rows()[1].startsWith("Typed by you 1,710 each in the chest's own currency, not Kina"), rows()[1]);
  assert.ok(p.$("i-calc").hidden && p.$("own-each").getAttribute("aria-label").includes("not Kina"));
  // More than the app sends: how many there are.
  const many = ownApp({ paid: { [LEAF]: Array.from({ length: 50 }, (_, i) => paidEntry(i * HOUR, 1, 5)) }, more: (cmd, args) => (cmd === "market_own_item" ? { ...many.item(args.item), paid_count: 64 } : undefined) });
  const m = await page({ ...sourced("yours"), respond: many.respond });
  await openTyped(m, LEAF);
  await m.click(m.button("i-own-rows", "Show 47 more"));
  assert.equal(showing(m.$("i-own-rows").children.at(-1)), "The newest 50 of 64 purchases.");
  // Nothing: said so. No answer, or an error: the part isn't there.
  const none = await page({ ...sourced("yours"), respond: ownApp().respond });
  await openTyped(none, LEAF);
  assert.ok(none.$("i-own-said").textContent.startsWith("Nothing of yours for this item yet.") && none.$("i-own-rows").hidden && !none.$("own-keep").hidden);
  const wrong = await page({ ...sourced("yours"), respond: (cmd, args) => (cmd === "market_own_item" ? { __refuse: "made up" } : ownRespond(cmd, args)) });
  await openTyped(wrong, LEAF);
  assert.ok(wrong.$("i-own").hidden);
});

await check("A price typed in: the box is empty whatever ask shows, and only a whole price is sent, once, with its market and day; an error of the app's is said and nothing lost; Edit fills it with that one, Esc leaves it; Remove asks once more.", async () => {
  const app = ownApp();
  const p = await page({ ...sourced("a2-tracker"), respond: app.respond });
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  assert.ok(showing(p.$("i-ask")).startsWith("999 Kina") && p.$("c-each").value === "999", "an ask on the page, and in the calculator");
  const each = p.$("own-each");
  assert.equal(each.value, "", "never put in the player's own");
  assert.equal(p.$("i-part-said").textContent, "Alert, listing and your prices");
  const sent = () => p.calls.filter((c) => c.cmd === "set_market_own_price").map((c) => c.args);
  assert.deepEqual(p.$("own-market").options.map((o) => [o.value, o.textContent]), [["", "Not said"], ["server:1301", "Testworld, your server"], ["world", "World Market"]]);
  assert.deepEqual([p.$("own-day").value, p.$("own-day").max], [today, today]);
  // What isn't a price, or a day it was seen on, isn't sent.
  for (const [text, day, why] of [["", today, "Type the price of one first."], ["12.50", today, "A price is a whole number, 1 or more, with no decimal part."], ["0", today, "A price is a whole number"], ["1200", "", "Pick the day"], ["1200", "2999-01-01", "Pick the day"], ["1200", "2024-12-31", "Pick the day"]]) {
    each.value = text;
    p.$("own-day").value = day;
    await p.click(p.$("own-keep"));
    assert.ok(p.$("own-why").textContent.startsWith(why), `${text} ${day}: ${p.$("own-why").textContent}`);
  }
  assert.deepEqual(sent(), []);
  each.value = "1,200";
  p.$("own-day").value = today;
  p.$("own-market").value = "world";
  app.refuse = "that's 50 prices typed in for this item, the most kept: remove one first";
  await p.click(p.$("own-keep"));
  assert.deepEqual([p.$("own-why").textContent, each.value], ["That's 50 prices typed in for this item, the most kept: remove one first.", "1,200"]);
  app.refuse = null;
  await p.key("Enter", each);
  assert.deepEqual(sent().at(-1), { id: null, item: LEAF, each: 1200, market: { kind: "world" }, day: today });
  assert.deepEqual([each.value, p.$("own-why").textContent, p.ctx.document.activeElement], ["", "Kept, on this PC only.", each]);
  assert.ok(showing(p.$("i-own-rows")).includes("Typed by you 1,200 Kina each"));
  // Changed.
  p.$("own-market").value = "server:1301";
  await p.click(p.button("i-own-rows", "Edit"));
  assert.deepEqual([each.value, p.$("own-market").value, p.$("own-keep").textContent, p.$("own-cancel").hidden], ["1,200", "world", "Keep the change", false]);
  await p.key("Escape", each);
  assert.deepEqual([p.run("P.view"), each.value, p.$("own-keep").textContent, p.$("own-cancel").hidden], ["item", "", "Keep", true], "Esc leaves the change, not the item");
  await p.click(p.button("i-own-rows", "Edit"));
  each.value = "1300";
  await p.click(p.$("own-keep"));
  assert.deepEqual(sent().at(-1), { id: 1, item: LEAF, each: 1300, market: { kind: "world" }, day: today });
  assert.equal(app.typed.length, 1);
  // Removed: asked once more; left alone it goes back.
  const removed = () => p.calls.filter((c) => c.cmd === "remove_market_own_price").map((c) => c.args);
  await p.click(p.button("i-own-rows", "Remove"));
  assert.deepEqual(removed(), []);
  p.button("i-own-rows", "Leave it");
  await p.tick(6000);
  assert.ok(!p.$("i-own-rows").all().some((n) => n.textContent === "Leave it"));
  await p.click(p.button("i-own-rows", "Remove"));
  await p.click(p.button("i-own-rows", "Remove it"));
  assert.deepEqual(removed(), [{ id: 1 }]);
  assert.ok(p.$("i-own-rows").hidden);
  // Another item: nothing typed for the last one is still in the box.
  each.value = "77";
  await p.key("Escape");
  await p.click(p.main(1));
  assert.equal(each.value, "");
  assert.equal(p.$("c-each").value, "999", "and the calculator goes by the ask, as ever");
});

await check("Where the prices come from is picked at the top: the sources, then Off; it's sent once it settles, once for all passed on the way, and asks nobody anything; the same again sends nothing; My trades hasn't it.", async () => {
  const p = await page({ ...sourced("a2-tracker"), respond: (cmd, args, state) => {
    if (cmd === "set_market_price_source") return void pickSource({ state }, args.source, args.on) ?? null;
    if (cmd === "set_market_prices") return void pickSource({ state }, state.setup.price_source, args.on) ?? null;
    return ownRespond(cmd, args);
  } });
  const sel = p.$("p-from");
  assert.ok(!p.$("p-from-box").hidden);
  assert.deepEqual([sel.options.map((o) => [o.value, o.textContent]), sel.value], [[["a2-tracker", "A2-Tracker"], ["yours", "Your prices"], ["off", "Off"]], "a2-tracker"]);
  const sent = () => p.calls.filter((c) => ["set_market_price_source", "set_market_prices"].includes(c.cmd));
  const choose = async (...values) => {
    for (const v of values) {
      sel.value = v;
      sel.fire("change");
      await p.tick(200);
    }
    await p.tick(600);
  };
  await choose("yours", "off", "yours");
  assert.deepEqual(sent(), [{ cmd: "set_market_price_source", args: { source: "yours", on: true } }]);
  assert.ok(sel.value === "yours" && !p.$("results-box").hidden && p.$("p-list").hidden, "and the page is that one's");
  await choose("off");
  assert.deepEqual(sent().at(-1), { cmd: "set_market_prices", args: { on: false } });
  assert.ok(sel.value === "off" && !p.$("prices-off").hidden);
  await choose("yours", "off");
  assert.equal(sent().length, 2, "back where it was: nothing");
  await choose("a2-tracker");
  assert.deepEqual(sent().at(-1).args, { source: "a2-tracker", on: true }, "a source picked while it's off turns prices on");
  assert.ok(!p.$("p-list").hidden && sel.value === "a2-tracker");
  await p.key("6");
  assert.ok(p.$("p-from-box").hidden);
  assert.deepEqual(p.priceCalls(), []);
  // One the app won't take: said, and the list says what is.
  const no = await page({ ...sourced("a2-tracker"), respond: (cmd) => (cmd === "set_market_price_source" ? { __refuse: "no such price source: yours" } : undefined) });
  no.$("p-from").value = "yours";
  no.$("p-from").fire("change");
  await no.tick(600);
  assert.deepEqual([no.$("copied").textContent, no.$("p-from").value], ["no such price source: yours", "a2-tracker"]);
});

await check("Another source picked while an answer is on its way: what comes isn't shown, what was read is gone, an item open is closed, and nothing is asked of the one picked. The hold of the one left isn't the other's, and is there again on coming back.", async () => {
  const late = [];
  const p = await page({ ...sourced("a2-tracker"), respond: (cmd, args) => (cmd === "market_prices" && args.ask.q === "slow" ? new Promise((r) => late.push(() => r({ ...listAnswer(args.ask), price_source: "a2-tracker" }))) : ownRespond(cmd, args)) });
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.key("3");
  await p.click(boardMain(p, 0));
  await p.key("1");
  await p.type("slow");
  await p.key("Enter", p.$("search"));
  const n = p.priceCalls().length;
  pickSource(p, "yours");
  await p.emit("market-price-source", { source: "yours", on: true });
  late.forEach((f) => f());
  await p.flush();
  assert.deepEqual([p.run("P.list"), p.run("B.answer"), p.run("P.error"), p.run("P.view")], [null, null, null, "list"]);
  for (const id of ["p-rows", "wm-rows", "i-ask", "i-worlds"]) assert.equal(p.$(id).children.length, 0, id);
  assert.ok(!showing(p.$("panel")).includes("1,200"));
  pickSource(p, "a2-tracker");
  await p.emit("market-price-source", { source: "a2-tracker", on: true });
  await p.tick(5000);
  assert.equal(p.priceCalls().length, n, "nothing asked for the pick");
  // An answer that says it's another's, before the page has heard of the pick.
  const q = await page({ ...sourced("a2-tracker"), respond: (cmd, args) => (cmd === "market_prices" ? { ...listAnswer(args.ask), price_source: "made-up" } : undefined) });
  await q.click(q.button("p-empty", "Show the current asks"));
  assert.deepEqual([q.run("P.list"), q.rows().length], [null, 0]);
  // A hold.
  const h = await page({ ...sourced("a2-tracker", { held: { kind: "refused", wait_s: 300, step: 1, reference: "made-up-h" } }), dated: true, respond: ownRespond });
  assert.ok(showing(h.$("p-empty")).includes("(ref made-up-h)"));
  pickSource(h, "yours");
  h.state.setup.held = null;
  await h.emit("market-price-source", { source: "yours", on: true });
  assert.equal(h.run("holdNow()"), null);
  notA2T(h, "after a hold");
  await h.tick(60_000);
  pickSource(h, "a2-tracker");
  h.state.setup.held = { kind: "refused", wait_s: 240, step: 1, reference: "made-up-h" };
  await h.emit("market-price-source", { source: "a2-tracker", on: true });
  assert.ok(showing(h.$("p-empty")).includes("for 4 min"), showing(h.$("p-empty")));
  assert.deepEqual(h.priceCalls(), []);
});

await check("What's yours never sets an alert off, and an alert is said to be unchecked while no asks are read.", async () => {
  const app = ownApp({ paid: { [LEAF]: [paidEntry(HOUR, 1, 500)] }, typed: [{ item: LEAF, each: 400 }] });
  const p = await page({ ...sourced("yours"), respond: app.respond, favourites: [LEAF], alerts: [{ item: LEAF, below: 1000, above: null }], look: { sound: true } });
  hear(p);
  await p.key("2");
  await p.emit("market-own-prices", LEAF);
  await p.click(rowMain(ownRows(p)[0]));
  assert.equal(heardN(p), 0);
  assert.ok(!p.$("panel").all().some((n) => hasClass(n, "met") || hasClass(n, "flash")));
  assert.ok(p.$("i-alert-said").textContent.includes("Kept, but not checked now"));
});

await check("Prices off, with the picker at the top: World Market, Drops and Kina have a way on to Search and say where prices are turned on; the picker's label is there at every width.", async () => {
  const p = await page({ ...sourced("a2-tracker", { on: false }), respond: ownApp().respond });
  for (const key of ["3", "4", "5"]) {
    await p.key(key);
    const off = p.$("prices-off");
    assert.ok(showing(off).startsWith("Market prices are off") && showing(off).includes("Settings, General, Market prices, or Prices from at the top."), showing(off));
    await p.click(p.button("prices-off", "Go to Search"));
    assert.deepEqual([p.run("tab"), p.ctx.document.activeElement.id], ["market", "search"]);
  }
  assert.deepEqual(p.priceCalls(), []);
  const hiding = sheetRules(read("market.css")).filter((r) => /> label$/.test(r.sel) && /display:\s*none/.test(r.body)).map((r) => r.sel);
  assert.ok(hiding.length >= 2 && hiding.every((s) => /:not\(#p-from-box\) > label$|#p-from-box:not\(\[hidden\]\) ~ \.mk-world > label$/.test(s)), hiding.join("\n"));
});

await check("A source the page isn't told of is never taken for one that's asked; the calculator stays empty beside what you paid; a refusal is remembered over a switch away and back.", async () => {
  const app = ownApp({ paid: { [LEAF]: [paidEntry(HOUR, 1, 3500)] } });
  const p = await page({ ...sourced("yours", { price_source: "a-later-site" }), respond: app.respond });
  assert.equal(showing(p.$("p-credit")), "Your prices: what you paid, asked or typed in yourself. Not market prices");
  assert.equal(figureOf(ownRows(p)[0]).startsWith("Paid 3,500"), true);
  await openTyped(p, LEAF);
  assert.ok(showing(p.$("i-own-rows")).includes("3,500 Kina"));
  assert.equal(p.$("c-each").value, "");
  assert.deepEqual(p.priceCalls(), []);
  // Refused, then away and back: an item is one request still (its history waits for a click).
  const no = (kind) => ({ __refuse: { kind, message: "made up", wait_s: kind === "refused" ? 1 : null, step: 1, ref: null, code: null, status: null, link: null } });
  const asks = async (away) => {
    const q = await page({ ...sourced("a2-tracker"), dated: true, respond: ownApp({ more: (cmd) => (cmd === "market_prices" ? no("refused") : cmd === "market_item_prices" ? no("unreachable") : undefined) }).respond });
    await q.click(q.button("p-empty", "Show the current asks"));
    for (const to of away) {
      pickSource(q, to);
      await q.emit("market-price-source", { source: to, on: true });
    }
    const n = q.priceCalls().length;
    await openTyped(q, LEAF);
    return q.priceCalls().slice(n).map((c) => c.cmd);
  };
  assert.deepEqual(await asks([]), ["market_item_prices"]);
  assert.deepEqual(await asks(["yours", "a2-tracker"]), ["market_item_prices"]);
});

await check("A typed price being changed keeps the server and the day it has, also ones a new price can't have; one gone meanwhile is said, and what was typed stays to keep as a new one.", async () => {
  const app = ownApp({ typed: [{ item: LEAF, each: 1200, market: { kind: "server", id: 7777 }, day: "2999-01-01" }] });
  const p = await page({ ...sourced("yours"), respond: app.respond });
  await openTyped(p, LEAF);
  const markets = () => p.$("own-market").options.map((o) => [o.value, o.textContent]);
  assert.ok(!markets().some(([v]) => v === "server:7777"));
  await p.click(p.button("i-own-rows", "Edit"));
  assert.ok(p.$("own-market").value === "server:7777" && markets().some(([v, s]) => v === "server:7777" && s === "server 7777"), JSON.stringify(markets()));
  p.$("own-each").value = "1300";
  await p.click(p.$("own-keep"));
  assert.deepEqual(p.calls.filter((c) => c.cmd === "set_market_own_price").at(-1).args, { id: 1, item: LEAF, each: 1300, market: { kind: "server", id: 7777 }, day: "2999-01-01" });
  assert.ok(p.$("own-why").textContent === "Changed." && !markets().some(([v]) => v === "server:7777"), "no choice for the next one");
  // Its day for a new one, or another day still to come for it, isn't taken.
  await p.click(p.button("i-own-rows", "Edit"));
  p.$("own-day").value = "2999-01-02";
  await p.click(p.$("own-keep"));
  assert.ok(p.$("own-why").textContent.startsWith("Pick the day"));
  p.$("own-day").value = "2999-01-01";
  p.$("own-each").value = "1400";
  // Removed by another window, unheard of here.
  app.typed = [];
  app.refuse = "that price isn't there any more";
  await p.click(p.$("own-keep"));
  assert.deepEqual([p.$("own-why").textContent, p.$("own-each").value, p.$("own-keep").textContent, p.$("i-own-rows").hidden], ["That price isn't there any more.", "1400", "Keep", true]);
});

await check("Your prices, by the keys: with no ask it comes before the alert and the calculator in the page's own order too, with one after them; Esc at \"Remove it\" leaves the price and the item; removing the one being changed says so; a number too long is told apart.", async () => {
  const order = (p) => p.$("i-own").parentElement.children.map((n) => n.id);
  const app = ownApp({ typed: [{ item: LEAF, each: 1200 }, { item: LEAF, each: 1300 }] });
  const p = await page({ ...sourced("yours"), respond: app.respond });
  await openTyped(p, LEAF);
  assert.deepEqual(order(p), ["i-own", "i-alert", "i-calc"]);
  await p.click(p.button("i-own-rows", "Remove"));
  await p.key("Escape", p.button("i-own-rows", "Remove it"));
  assert.ok(p.run("P.view") === "item" && !p.$("i-own-rows").all().some((n) => n.textContent === "Remove it"), "the asking goes, the item stays");
  assert.equal(p.calls.filter((c) => c.cmd === "remove_market_own_price").length, 0);
  await p.click(p.button("i-own-rows", "Edit"));
  await p.click(p.button("i-own-rows", "Remove"));
  await p.click(p.button("i-own-rows", "Remove it"));
  assert.deepEqual([p.$("own-why").textContent, p.$("own-each").value, p.$("own-keep").textContent, app.typed.length], ["Removed.", "", "Keep", 1]);
  p.$("own-each").value = "9,007,199,254,740,992";
  await p.click(p.$("own-keep"));
  assert.equal(p.$("own-why").textContent, "That's more than a price can be.");
  assert.equal(p.calls.filter((c) => c.cmd === "set_market_own_price").length, 0);
  // Asks picked: the alert and the calculator first again.
  pickSource(p, "a2-tracker");
  await p.emit("market-price-source", { source: "a2-tracker", on: true });
  await openTyped(p, LEAF);
  assert.deepEqual(order(p), ["i-alert", "i-calc", "i-own"]);
});

await check("Suggestions: \"ticket\" finds the ticket that can be sold behind any number of bound ones, in one lookup.", async () => {
  const tickets = [...Array.from({ length: 70 }, (_, i) => `Made-up Ticket ${String(i).padStart(2, "0")} (Bound)`), "Worn Ticket", "Ticket of Testing"].map((name, i) => ({ item: 210000001 + i, name, grade: null, kind: "item", level: null, slot: null }));
  // (The list of items as market_search has it is cut at 60: all of them bound.)
  const p = await page({ ...sourced("a2-tracker"), respond: (cmd, args) => (cmd === "market_suggest" ? suggestFrom(tickets, args.query) : cmd === "market_search" ? tickets.slice(0, 60) : undefined) });
  await typed(p, "ticket");
  assert.deepEqual(offeredNames(p).slice(0, 3), ["Ticket of Testing", "Worn Ticket", "Made-up Ticket 00 (Bound)"]);
  assert.deepEqual(p.calls.filter((c) => ["market_search", "market_suggest"].includes(c.cmd)), [{ cmd: "market_suggest", args: { query: "ticket" } }]);
  assert.deepEqual(p.priceCalls(), []);
});

await check("The launcher's back arrow goes from an item to its list, as Esc does; on a tab without it, and on the list, the page is left.", async () => {
  const p = await page({ launcher: true });
  p.run("window.GCInShell = { oneStep: (undo) => (window.back = undo) }");
  await p.click(p.button("p-empty", "Show the current asks"));
  await p.click(p.main(0));
  assert.equal(p.run("P.view"), "item");
  p.run("showTab('trades')");
  assert.equal(p.run("window.back"), null);
  p.run("showTab('market')");
  const n = p.priceCalls().length;
  p.run("window.back()");
  assert.deepEqual([p.run("P.view"), p.run("window.back"), p.priceCalls().length - n], ["list", null, 0]);
  await p.click(p.main(0));
  await p.key("Escape");
  assert.deepEqual([p.run("P.view"), p.run("window.back")], ["list", null]);
});

if (failed.length) {
  console.error(`market page: ${failed.length} failed`);
  process.exit(1);
}
console.log("market page: ok");
