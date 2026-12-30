// The market pins widget's page (ui/marketpins.js), run as the page has it (marketpins.html's
// elements, marketdata.js, panel.js's `el`) around a stand-in for the app:
// node crates/glass-cannon/ui-tests/marketpins.test.mjs (exits non-zero on a failure).
// Made-up worlds, items and prices only.
//
// What it holds the page to: loading asks A2-Tracker nothing (and no icon while hidden); a
// click on ↻ asks once; two made-up refreshes give the arrows and differences; an alert met
// by a current ask flashes once (and sounds once, if wanted), a stale ask meets nothing, and a
// click that brings no new figures flashes nothing; an alert met on a pin past the rows
// shown is named on the "+n more" line; with the server ask not the row's figure, the ask
// that met an alert is said beside it and the row's figure isn't marked; the World Market
// column from a board, and "not read" from a list; a click that asked nothing says so, and
// stops saying so once out of date, as does a wait once it's over; with prices off the pins
// show by name and ↻ is gone; during a hold the widget says so and ↻ asks nothing. Nothing
// runs every frame, and the page's own tick (run here at its interval as the made-up clock
// moves) never flashes or sounds anything.

import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");

// ---------------------------------------------------------------- just enough of a page

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const VOID = new Set(["input", "img", "br", "meta", "link", "hr", "source"]);

class Node {
  constructor(tag) {
    this.localName = tag.toLowerCase();
    this.attrs = {};
    this.kids = [];
    this.parentElement = null;
    this.on = {};
    this.dataset = {};
    this.title = "";
    this.type = "";
    this.src = "";
    this.alt = "";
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
  get textContent() {
    return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join("");
  }
  set textContent(v) {
    this.replaceChildren(String(v));
  }
  get children() {
    return this.kids.filter((k) => typeof k !== "string");
  }
  setAttribute(k, v) {
    v = String(v);
    this.attrs[k] = v;
    if (k.startsWith("data-")) this.dataset[camel(k.slice(5))] = v;
    else if (k === "title") this.title = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  prepend(...kids) {
    const was = this.kids;
    this.kids = [];
    this.append(...kids);
    this.kids.push(...was);
  }
  append(...kids) {
    for (const k of kids) {
      if (typeof k !== "string") {
        if (k.parentElement) k.remove();
        k.parentElement = this;
      }
      this.kids.push(k);
    }
  }
  replaceChildren(...kids) {
    for (const k of this.kids) if (typeof k !== "string") k.parentElement = null;
    this.kids = [];
    this.append(...kids);
  }
  remove() {
    if (this.parentElement) this.parentElement.kids = this.parentElement.kids.filter((k) => k !== this);
    this.parentElement = null;
  }
  addEventListener(type, fn) {
    (this.on[type] = this.on[type] || []).push(fn);
  }
  fire(type) {
    for (const fn of this.on[type] || []) fn({ type, target: this, preventDefault() {} });
  }
  click() {
    this.fire("click");
  }
  getClientRects() {
    return this.hidden ? [] : [{}];
  }
  getBoundingClientRect() {
    return { left: 250, top: 2, width: 18, height: 18 };
  }
  all() {
    return this.children.flatMap((k) => [k, ...k.all()]);
  }
}

function parse(html) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  const root = new Node("html");
  const stack = [root];
  const re = /<(\/?)([a-zA-Z0-9]+)((?:[^>"]|"[^"]*")*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(body))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      if (m[4].trim()) top.append(m[4].trim());
      continue;
    }
    if (m[1]) {
      stack.pop();
      continue;
    }
    const n = new Node(m[2]);
    for (const a of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) n.setAttribute(a[1], a[2] === undefined ? "" : a[2]);
    top.append(n);
    if (!VOID.has(n.localName)) stack.push(n);
  }
  return root;
}

// ---------------------------------------------------------------- the app, made up

const NOW = Date.now();
const MIN = 60_000;
const A = 100000001;
const B = 100000002;
const CHESTS = [
  { item: 516130001, kinah: 10_000_000 },
  { item: 516140001, kinah: 2_000_000 },
  { item: 516150001, kinah: 400_000 },
];
const LOOK = { server: true, world: false, median: false, cheapest: false, arrow: true, amount: false, percent: true, kina: false, flash: true, sound: false, sound_choice: "chime", rows: 10 };

// A pin's figures as a refresh read them (made up).
const fig = (item, server, more) => ({ item, name: `Made-up item ${item}`, grade: "Rare", market_kind: "items", currency: "Kinah", server, listings: server == null ? null : 3, observed_ms: server == null ? null : NOW - 2 * MIN, world: null, world_observed_ms: null, median: null, cheapest: null, pool_servers: null, ...more });
const reading = (seq, items, more) => ({ seq, landed_ms: NOW, fetched_ms: NOW - 3 * MIN - seq, cached: false, world: 1301, world_name: "Testworld", route: "list", delay_s: 300, stale_after_s: 900, asked: [A, B], items, chests: null, chests_fetched_ms: null, chests_error: null, warning: null, ...more });

function viewOf(o) {
  return {
    enabled: o.enabled ?? true,
    widget_on: true,
    world: 1301,
    world_name: "Testworld",
    pins: o.pins || [
      { item: A, name: "Testblade", grade_class: "Rare", known: true },
      { item: B, name: "Testpebble", grade_class: null, known: true },
    ],
    pins_most: 20,
    alerts: o.alerts || [],
    look: { ...LOOK, ...(o.look || {}) },
    last: o.last ?? null,
    before: o.before ?? null,
    asking: false,
    held: o.held ?? null,
    now_ms: NOW,
    fresh_s: 300,
    chests: CHESTS,
    link: "https://a2-tracker.com/",
  };
}

function page(first, opts = {}) {
  const doc = { hidden: opts.hidden ?? true, on: {} };
  const root = parse(read("marketpins.html"));
  const byId = (id) => root.all().find((n) => n.id === id) || null;
  doc.getElementById = byId;
  doc.createElement = (tag) => new Node(tag);
  doc.addEventListener = (t, fn) => (doc.on[t] = doc.on[t] || []).push(fn);
  const calls = [];
  const posted = [];
  const ticks = [];
  const timers = new Map();
  let nextTimer = 1;
  let clock = NOW;
  const frames = { asked: 0 };
  const state = { view: first, refresh: null };
  const respond = (cmd) => {
    switch (cmd) {
      case "market_pins_view":
        return state.view;
      case "market_pins_refresh":
        return state.refresh ? state.refresh() : state.view;
      case "market_icon":
        return null;
      default:
        return null;
    }
  };
  const listeners = {};
  const ctx = vm.createContext({
    console,
    Math,
    JSON,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    Promise,
    BigInt,
    Error,
    encodeURIComponent,
    Date: { now: () => clock },
    document: doc,
    window: { parent: { postMessage: (m) => posted.push(m) } },
    ResizeObserver: class {
      observe() {}
    },
    setTimeout: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { at: clock + (ms || 0), fn });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: () => {
      frames.asked++;
      return 0;
    },
    onTick: (ms, fn) => ticks.push({ ms, fn, next: clock + ms }),
    setText: (e, t) => {
      if (e.textContent !== t) e.textContent = t;
    },
    tauri: { event: { listen: (name, fn) => ((listeners[name] = listeners[name] || []).push(fn), Promise.resolve(() => {})) } },
    invoke: (cmd, args) => {
      calls.push({ cmd, args });
      try {
        const r = respond(cmd, args);
        return r && r.__refuse ? Promise.reject(r.__refuse) : Promise.resolve(r);
      } catch (e) {
        return Promise.reject(e);
      }
    },
  });
  // Date as the page uses it: Date.now() on the made-up clock.
  vm.runInContext(read("marketdata.js"), ctx, { filename: "marketdata.js" });
  const panel = read("panel.js");
  const start = panel.indexOf("\nfunction el(");
  vm.runInContext(panel.slice(start, panel.indexOf("\n}\n", start) + 3), ctx);
  // (A drawn sign, as theme.js makes it.)
  vm.runInContext(read("theme.js").match(/\nwindow\.sign = [^]*?\n\};\n/)[0].replace("window.sign =", "var sign ="), ctx);
  vm.runInContext("const $ = (id) => document.getElementById(id);", ctx);
  vm.runInContext(read("marketpins.js"), ctx, { filename: "marketpins.js" });
  const flush = async () => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  };
  return {
    state,
    calls,
    posted,
    ticks,
    frames,
    $: byId,
    doc,
    flush,
    listeners,
    asked: (cmd) => calls.filter((c) => c.cmd === cmd).length,
    rows: () => byId("mp-list").children,
    row: (item) => byId("mp-list").children.find((li) => li.dataset.item === String(item)),
    // Moves the made-up clock on by `ms`, running each timer as it comes due and the page's
    // own tick at its interval.
    async tick(ms) {
      const end = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        const beat = ticks.filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due && !beat) break;
        if (due && (!beat || due[1].at <= beat.next)) {
          timers.delete(due[0]);
          clock = due[1].at;
          due[1].fn();
        } else {
          clock = beat.next;
          beat.next += beat.ms;
          beat.fn();
        }
        await flush();
      }
      clock = end;
      await flush();
    },
    // The clock as the page reads it.
    now: () => clock,
    show() {
      doc.hidden = false;
      for (const fn of doc.on.visibilitychange || []) fn();
    },
  };
}

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n${e.stack}`);
  }
}

// ---------------------------------------------------------------- the tests

await test("loading asks A2-Tracker nothing, nor any icon while hidden", async () => {
  const p = page(viewOf({}));
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 0);
  assert.equal(p.asked("market_pins_view"), 1);
  assert.equal(p.asked("market_icon"), 0, "no icon asked for while the page is hidden");
  assert.equal(p.rows().length, 2);
  assert.match(p.row(A).textContent, /Testblade/);
  assert.match(p.row(A).textContent, /not read/);
  assert.equal(p.$("mp-ago").textContent, "not read yet");
  assert.ok(!p.$("mp-refresh").hidden);
  // The tick only redraws, asking nothing, and the page never asks for a frame.
  assert.equal(p.ticks.length, 1);
  p.ticks[0].fn();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 0);
  assert.equal(p.frames.asked, 0);
  // Its hot spot told: ↻ alone takes the mouse.
  const hot = p.posted.filter((m) => m.type === "gc-hot");
  assert.equal(hot.length, 1);
  assert.equal(hot[0].widget, "market-pins");
  // Shown: the icons are asked for then, once each.
  p.show();
  await p.flush();
  assert.equal(p.asked("market_icon"), 2);
  assert.equal(p.asked("market_pins_refresh"), 0);
});

await test("a click on ↻ asks once, and shows the figures", async () => {
  const p = page(viewOf({}));
  await p.flush();
  p.state.refresh = () => (p.state.view = viewOf({ last: reading(1, [fig(A, 1_000), fig(B, null)]) }));
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 1);
  assert.match(p.row(A).textContent, /1,000/);
  assert.match(p.row(A).textContent, /seen 2m ago/);
  assert.match(p.row(B).textContent, /no data/, "no ask is \"no data\", never 0");
  assert.doesNotMatch(p.row(B).textContent, /\b0\b/);
  assert.equal(p.$("mp-world").textContent, "Testworld");
  assert.equal(p.$("mp-ago").textContent, "read 3m ago");
  assert.ok(p.$("mp-note").hidden);
  // The heading says whose figures these are.
  assert.match(p.$("mp-head").title, /A2-Tracker's asks, 5 minutes behind, asks not sales/);
});

await test("two refreshes give the arrows and the differences", async () => {
  const one = reading(1, [fig(A, 1_000), fig(B, 500)], { fetched_ms: NOW - 20 * MIN });
  const two = reading(2, [fig(A, 900), fig(B, 600)], { fetched_ms: NOW - 2 * MIN });
  const p = page(viewOf({ last: one, look: { amount: true } }));
  await p.flush();
  assert.equal(p.row(A).textContent.includes("▼"), false, "one refresh: nothing to compare");
  p.state.refresh = () => (p.state.view = viewOf({ last: two, before: one, look: { amount: true } }));
  p.$("mp-refresh").click();
  await p.flush();
  const chg = (item) => p.row(item).all().find((n) => n.className.startsWith("mp-chg"));
  assert.equal(chg(A).textContent, "▼ −100 −10.0%");
  assert.ok(chg(A).classList.contains("down"));
  assert.equal(chg(B).textContent, "▲ +100 +20.0%");
  assert.ok(chg(B).classList.contains("up"));
  // How far apart the two refreshes were.
  assert.equal(p.$("mp-since").textContent, "changes: since the refresh 18m before");
  // Arrow only.
  p.state.view = viewOf({ last: two, before: one, look: { percent: false } });
  for (const fn of p.listeners["market-pins"]) fn();
  await p.flush();
  assert.equal(chg(A).textContent, "▼");
  // Another world before: no change shown.
  p.state.view = viewOf({ last: two, before: { ...one, world: 2503 } });
  for (const fn of p.listeners["market-pins"]) fn();
  await p.flush();
  assert.equal(chg(A), undefined);
  assert.match(p.$("mp-since").textContent, /another world's/);
});

await test("an alert met by a current ask flashes once and sounds once; a stale one doesn't", async () => {
  const alerts = [{ item: A, below: 950, above: null }, { item: B, below: null, above: 550 }];
  const one = reading(1, [fig(A, 1_000), fig(B, 500)]);
  const p = page(viewOf({ last: one, alerts, look: { sound: true } }));
  await p.flush();
  assert.ok(!p.row(A).classList.contains("flash"));
  assert.match(p.row(A).textContent, /alert ≤ 950/);
  // Refresh 2: A at 900 (current) meets "at or below 950"; B at 600, but seen 20 minutes
  // ago (stale): meets nothing.
  const two = reading(2, [fig(A, 900), fig(B, 600, { observed_ms: NOW - 20 * MIN })], { landed_ms: NOW });
  p.state.refresh = () => (p.state.view = viewOf({ last: two, before: one, alerts, look: { sound: true } }));
  p.$("mp-refresh").click();
  await p.flush();
  assert.ok(p.row(A).classList.contains("flash"), "A flashes");
  assert.ok(p.row(A).classList.contains("met"));
  assert.ok(!p.row(B).classList.contains("flash") && !p.row(B).classList.contains("met"), "a stale ask meets nothing");
  assert.match(p.row(B).textContent, /stale/);
  const sounds = () => p.posted.filter((m) => m.type === "gc-sound");
  assert.equal(sounds().length, 1);
  assert.deepEqual({ ...sounds()[0] }, { type: "gc-sound", choice: "chime", chime: "price" });
  // A few seconds on, the flash is over; the mark stays.
  await p.tick(5_000);
  assert.ok(!p.row(A).classList.contains("flash"));
  assert.ok(p.row(A).classList.contains("met"));
  // Its flag is drawn, and it's the first thing on its line, whose end is what's cut.
  const said = p.row(A).all().find((n) => n.className === "met");
  assert.deepEqual([said.textContent, said.children.map((n) => n.className)], ["alert ≤ 950", ["w-i i-flag"]]);
  assert.equal(said.parentElement.kids[0], said);
  // Clicked again within 5 minutes: the same figures (asked nothing): no flash, no sound.
  p.state.refresh = () => p.state.view;
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 2);
  assert.ok(!p.row(A).classList.contains("flash"));
  assert.equal(sounds().length, 1);
  assert.match(p.$("mp-note").textContent, /asked nothing/);
  // Nothing repeats on a timer: a minute of the page's own ticks (shown, so each redraws)
  // flashes nothing and sounds nothing.
  p.show();
  const drawn = p.$("mp-ago").textContent;
  await p.tick(60_000);
  assert.equal(sounds().length, 1);
  assert.ok(!p.row(A).classList.contains("flash"));
  assert.ok(p.$("mp-ago").textContent !== drawn || drawn.endsWith("ago"), "the tick ran");
  assert.equal(p.asked("market_pins_refresh"), 2);
  // ...and the click's "asked nothing" is no longer said once out of date.
  await p.tick(60_000);
  assert.ok(p.$("mp-note").hidden, p.$("mp-note").textContent);
});

await test("flash off: the mark, no flash; sound off: no sound", async () => {
  const alerts = [{ item: A, below: 950, above: null }];
  const p = page(viewOf({ alerts, look: { flash: false } }));
  await p.flush();
  p.state.refresh = () => (p.state.view = viewOf({ last: reading(1, [fig(A, 900)]), alerts, look: { flash: false } }));
  p.$("mp-refresh").click();
  await p.flush();
  assert.ok(!p.row(A).classList.contains("flash"));
  assert.ok(p.row(A).classList.contains("met"));
  assert.equal(p.posted.filter((m) => m.type === "gc-sound").length, 0);
});

await test("figures read before the page loaded flash nothing", async () => {
  const alerts = [{ item: A, below: 950, above: null }];
  const p = page(viewOf({ last: reading(4, [fig(A, 900)]), alerts, look: { sound: true } }));
  await p.flush();
  assert.ok(!p.row(A).classList.contains("flash"));
  assert.ok(p.row(A).classList.contains("met"));
  assert.equal(p.posted.filter((m) => m.type === "gc-sound").length, 0);
});

await test("prices off: the pins by name, and ↻ is gone", async () => {
  const p = page(viewOf({ enabled: false }));
  await p.flush();
  assert.deepEqual(p.rows().map((r) => r.textContent.trim()), ["TTestblade", "TTestpebble"]);
  assert.ok(p.$("mp-refresh").hidden);
  assert.match(p.$("mp-note").textContent, /market prices are off/);
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 0);
  // The overlay told where its spot is: nowhere.
  const hot = p.posted.filter((m) => m.type === "gc-hot");
  assert.equal(hot[hot.length - 1].rect, null);
});

await test("another source than A2-Tracker picked for the prices: the pins by name, ↻ gone, nothing asked, and it says why, not that prices are off", async () => {
  // (What was read before is the app's to forget; even told of it here, no figure shows.)
  const last = reading(1, [fig(A, 900)]);
  const p = page({ ...viewOf({ enabled: false, last, alerts: [{ item: A, below: 1000, above: null }] }), switch_on: true, price_source_name: "Your prices" });
  await p.flush();
  p.show();
  await p.flush();
  assert.deepEqual(p.rows().map((r) => r.textContent.trim()), ["TTestblade", "TTestpebble"]);
  assert.equal(p.$("mp-note").textContent, "this widget shows A2-Tracker's asks, and the market page's prices are set to come from Your prices: the pins by name only");
  assert.ok(p.$("mp-refresh").hidden);
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 0);
  assert.ok(!p.posted.some((m) => m.type === "gc-sound"));
  // The switch off as well: that's what's said.
  const off = page({ ...viewOf({ enabled: false }), switch_on: false, price_source_name: "Your prices" });
  await off.flush();
  assert.match(off.$("mp-note").textContent, /^market prices are off/);
});

await test("during a hold the widget says so, and ↻ asks nothing", async () => {
  const held = { kind: "wait", message: "wait", wait_s: 120, ref: null, code: null, status: 429, link: null };
  const p = page(viewOf({ last: reading(1, [fig(A, 1_000)]), held }));
  await p.flush();
  assert.match(p.$("mp-note").textContent, /asked the app to wait: ↻ asks nothing for 2 min/);
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 0);
  // A refusal: its ref.
  const refused = { kind: "refused", message: "refused", wait_s: 3600, ref: "MADEUP-1", code: "access_restricted", status: 403, link: null };
  const q = page(viewOf({ held: refused }));
  await q.flush();
  assert.match(q.$("mp-note").textContent, /refused the app's asks \(ref MADEUP-1\): ↻ asks nothing for 60 min/);
  q.$("mp-refresh").click();
  await q.flush();
  assert.equal(q.asked("market_pins_refresh"), 0);
  // A wait that comes as a click's answer: said, and the next click asks nothing.
  const r = page(viewOf({}));
  await r.flush();
  r.state.refresh = () => {
    r.state.view = viewOf({ held });
    return { __refuse: held };
  };
  r.$("mp-refresh").click();
  await r.flush();
  assert.equal(r.asked("market_pins_refresh"), 1);
  assert.match(r.$("mp-note").textContent, /wait/);
  r.$("mp-refresh").click();
  await r.flush();
  assert.equal(r.asked("market_pins_refresh"), 1);
  // Over: ↻ asks again.
  await r.tick(121_000);
  r.$("mp-refresh").click();
  await r.flush();
  assert.equal(r.asked("market_pins_refresh"), 2);
});

await test("a refusal: which step, its ref by either name, the time left as it goes down; over, ↻ asks once a click", async () => {
  const held = (step, wait_s, more) => ({ kind: "refused", message: "the app won't ask it again for a while", wait_s, step, reference: `MADEUP-${step}`, ...more });
  for (const [step, wait_s, words] of [
    [1, 60, "A2-Tracker refused the app's asks (ref MADEUP-1): ↻ asks nothing for 60 s"],
    [2, 120, "A2-Tracker refused the app's asks again (ref MADEUP-2): ↻ asks nothing for 2 min, longer each time up to 10 min"],
    [4, 600, "A2-Tracker refused the app's asks again (ref MADEUP-4): ↻ asks nothing for 10 min, longer each time up to 10 min"],
  ]) {
    const p = page(viewOf({ held: held(step, wait_s) }));
    await p.flush();
    assert.equal(p.$("mp-note").textContent, words);
    assert.equal(p.$("mp-refresh").title, words);
  }
  // No step told, no ref (after a restart): what there is.
  const bare = page(viewOf({ held: held(null, 300, { reference: null }) }));
  await bare.flush();
  assert.equal(bare.$("mp-note").textContent, "A2-Tracker refused the app's asks: ↻ asks nothing for 5 min");
  // A click refused, the app's view a moment behind: said by the click's own answer.
  const p = page(viewOf({}));
  await p.flush();
  p.state.refresh = () => ({ __refuse: held(3, 300) });
  p.$("mp-refresh").click();
  await p.flush();
  assert.match(p.$("mp-note").textContent, /refused the app's asks again \(ref MADEUP-3\): ↻ asks nothing for 5 min, longer/);
  p.show();
  await p.tick(181_000);
  assert.match(p.$("mp-note").textContent, /for 2 min/);
  await p.tick(120_000);
  assert.equal(p.asked("market_pins_refresh"), 1, "nothing asked by itself as it ends");
  assert.ok(!/refused/.test(p.$("mp-note").textContent), p.$("mp-note").textContent);
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.asked("market_pins_refresh"), 2);
  // An old read standing in: why, with no word of a wait that's over by then.
  const old = page(viewOf({ last: reading(1, [fig(A, 1_000)], { warning: held(1, 60) }) }));
  await old.flush();
  assert.equal(old.$("mp-note").textContent, "asks as read 3m ago: A2-Tracker refused the app's asks (ref MADEUP-1)");
});

await test("the Kina row: the cheapest per million as of the last refresh", async () => {
  const chest = (item, price) => ({ item, name: `Made-up chest ${item}`, price, listings: 2, observed_ms: NOW - MIN, currency: "Quna", market_kind: "kina-chests", chest_kinah: CHESTS.find((c) => c.item === item).kinah, pool: null });
  const chests = [chest(516130001, 1710), chest(516140001, 330), chest(516150001, 70)];
  const p = page(viewOf({ last: reading(1, [fig(A, 1_000)], { chests }), look: { kina: true } }));
  await p.flush();
  const k = p.$("mp-kina");
  assert.ok(!k.hidden);
  // 330 × 1,000,000 ÷ 2,000,000 = 165.00, the cheapest (171.00 and 175.00 the others).
  assert.match(k.textContent, /Made-up chest 516140001/);
  assert.match(k.textContent, /165\.00/);
  assert.match(k.textContent, /Quna per 1M/);
  // Off: no row.
  const q = page(viewOf({ last: reading(1, [fig(A, 1_000)], { chests }) }));
  await q.flush();
  assert.ok(q.$("mp-kina").hidden);
});

const pinsOf = (n) => Array.from({ length: n }, (_, i) => ({ item: A + i, name: `Testpin ${i + 1}`, grade_class: null, known: true }));

await test("an alert met past the rows shown: named on the \"+n more\" line, marked and flashed there", async () => {
  const pins = pinsOf(5);
  const alerts = [{ item: A + 4, below: 950, above: null }];
  const items = pins.map((p, i) => fig(p.item, 1_000 + i));
  const one = reading(1, items, { asked: pins.map((p) => p.item) });
  const p = page(viewOf({ pins, last: one, alerts, look: { rows: 3, sound: true } }));
  await p.flush();
  assert.equal(p.rows().length, 3);
  assert.equal(p.$("mp-more").textContent, "+2 more pinned (rows shown: the widget's settings)");
  assert.ok(!p.$("mp-more").classList.contains("met"));
  // A refresh: pin 5 (not shown) at 900 meets its alert.
  const two = reading(2, pins.map((p, i) => fig(p.item, i === 4 ? 900 : 1_000 + i)), { asked: pins.map((p) => p.item) });
  p.state.refresh = () => (p.state.view = viewOf({ pins, last: two, before: one, alerts, look: { rows: 3, sound: true } }));
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.posted.filter((m) => m.type === "gc-sound").length, 1);
  const more = p.$("mp-more");
  assert.equal(more.textContent, "+2 more pinned (rows shown: the widget's settings) · alert met: Testpin 5");
  assert.deepEqual(more.children.map((n) => n.className), ["w-i i-flag"]);
  assert.ok(more.classList.contains("met") && more.classList.contains("flash"), more.className);
  await p.tick(5_000);
  assert.ok(more.classList.contains("met") && !more.classList.contains("flash"), more.className);
  // Shown rows only: none of the three shown is marked.
  assert.ok(p.rows().every((r) => !r.classList.contains("met")));
});

await test("with the server ask not the row's figure, the ask that met an alert is said beside it", async () => {
  const alerts = [{ item: A, below: 1_000, above: null }];
  const look = { server: false, median: true };
  const one = reading(1, [fig(A, 1_200, { median: 5_000 })]);
  const two = reading(2, [fig(A, 900, { median: 5_100 })]);
  const p = page(viewOf({ last: one, alerts, look }));
  await p.flush();
  p.state.refresh = () => (p.state.view = viewOf({ last: two, before: one, alerts, look }));
  p.$("mp-refresh").click();
  await p.flush();
  const row = p.row(A);
  assert.ok(row.classList.contains("met"), row.className);
  assert.ok(!row.classList.contains("met-fig"), "the median isn't what met it: not marked");
  assert.equal(row.all().find((n) => n.className === "mp-fig").textContent, "5,100");
  const met = row.all().find((n) => n.className === "met");
  assert.equal(met.textContent, "alert ≤ 1,000: server 900");
  // With the server ask the row's figure: that figure is marked, and not said again.
  const q = page(viewOf({ last: one, alerts }));
  await q.flush();
  q.state.refresh = () => (q.state.view = viewOf({ last: two, before: one, alerts }));
  q.$("mp-refresh").click();
  await q.flush();
  assert.ok(q.row(A).classList.contains("met-fig"));
  assert.equal(q.row(A).all().find((n) => n.className === "met").textContent, "alert ≤ 1,000");
});

await test("the World Market column: from a board; \"not read\" after a list; no data for a pin not on the board", async () => {
  const look = { world: true };
  // A board reading: A on it with a World Market ask, B not on it.
  const board = reading(1, [fig(A, 1_200, { world: 1_050, world_observed_ms: NOW - MIN })], { route: "board" });
  const p = page(viewOf({ last: board, look }));
  await p.flush();
  assert.match(p.row(A).textContent, /WM 1,050/);
  assert.match(p.row(B).textContent, /no data/);
  assert.match(p.row(B).textContent, /WM no data/, "a pin the board doesn't have: no data, never 0");
  // A list reading (before the column was turned on): the WM figure wasn't read.
  const list = reading(1, [fig(A, 1_200), fig(B, 600)]);
  const q = page(viewOf({ last: list, look }));
  await q.flush();
  assert.match(q.row(A).textContent, /WM not read/);
  assert.match(q.row(B).textContent, /WM not read/);
  // World Market ask first: the row's own figure is "not read", never 0.
  const r = page(viewOf({ last: list, look: { server: false, world: true } }));
  await r.flush();
  assert.equal(r.row(A).all().find((n) => n.className === "mp-fig").textContent, "not read");
});

await test("a click served from memory with figures the market window read: said, neutrally, and the change since the widget's own refresh before", async () => {
  const one = reading(1, [fig(A, 1_000), fig(B, 500)], { fetched_ms: NOW - 20 * MIN });
  const p = page(viewOf({ last: one }));
  await p.flush();
  const kept = reading(2, [fig(A, 950), fig(B, 500)], { fetched_ms: NOW - 2 * MIN, cached: true });
  p.state.refresh = () => (p.state.view = viewOf({ last: kept, before: one }));
  p.$("mp-refresh").click();
  await p.flush();
  assert.equal(p.$("mp-note").textContent, "asked nothing: A2-Tracker was asked for these 2m ago, and its answer is kept 5 minutes");
  assert.equal(p.$("mp-since").textContent, "changes: since the refresh 18m before");
  assert.match(p.row(A).textContent, /▼/);
  // A pin added (the app tells every page): the note was about the last click: gone.
  for (const fn of p.listeners["market-pins"]) fn();
  await p.flush();
  assert.ok(p.$("mp-note").hidden, p.$("mp-note").textContent);
});

await test("a wait a click was answered with is said only while it lasts", async () => {
  const held = { kind: "wait", message: "wait", wait_s: 60, ref: null, code: null, status: 429, link: null };
  const p = page(viewOf({ last: reading(1, [fig(A, 1_000)]) }));
  await p.flush();
  // The app's view after the error doesn't carry the hold (it was read a moment too soon):
  // the click's own answer says it, and its time left goes down.
  p.state.refresh = () => ({ __refuse: held });
  p.$("mp-refresh").click();
  await p.flush();
  assert.match(p.$("mp-note").textContent, /asked the app to wait: ↻ asks nothing for 60 s/);
  p.show();
  await p.tick(30_000);
  assert.match(p.$("mp-note").textContent, /asks nothing for 30 s/);
  // Over, with the clock half an hour on: no longer said.
  await p.tick(30 * MIN);
  assert.ok(p.$("mp-note").hidden, p.$("mp-note").textContent);
});

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
