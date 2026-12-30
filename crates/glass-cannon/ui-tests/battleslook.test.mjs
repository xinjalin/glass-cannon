// What the battles page draws (ui/battles.html, .js): the words of every state, tab and list,
// what's picked in them, the clock's keys, and the keyboard's place over what's drawn again.
// What it asks for as it's shown and left is held by worldpages.test.mjs. A made-up battle
// only: node battleslook.test.mjs (exits non-zero on a failure).
import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const SERVERS = [[2503, "Testholm", "Asia", "Asmodian"], [2504, "Otherholm", "Asia", "Asmodian"], [1501, "Lightholm", "Asia", "Elyos"], [2301, "Farholm", "Europe", "Asmodian"]].map(([id, name, region, side]) => ({ id, name, region, side }));
const ROW = { server: 1501, date: "2026-12-10", key: "siege", kind: "Test Siege", at: "2026-12-10T12:00:00.000Z", sides: ["Lightholm", "Testholm"], place: "Test Field", minutes: 10, killmails: 2640, players: 940, kills: [1298, 1324], counting: false };
const ROWS = [
  { ...ROW, date: "2026-12-11", key: "late", kind: "Test Guardian", at: "2026-12-11T11:00:00.000Z", players: 0, killmails: 61, kills: [0, 0], counting: true },
  ROW,
  { ...ROW, key: "none", kind: "", at: "2026-12-10T05:00:00.000Z", place: "", minutes: 0, killmails: 0, players: 0, kills: [0, 0] },
];
// Six deaths: at 10, 70, 80, 200, 300 and 500 seconds.
const BATTLE = {
  ...ROW, start_ms: Date.UTC(2026, 11, 10, 11), sides: [{ name: "Lightholm", of: "Lightholm" }, { name: "Testholm", of: "Testholm" }], frame: [-100, -100, 100, 100], land: [0, 0], land_reach: 25, landmarks: [{ name: "Test Rock", x: 0, y: 0 }],
  legions: [{ server: 1501, name: "Pancake", side: 0 }, { server: 2503, name: "Teapot", side: 1 }, { server: 2503, name: null, side: 1 }, { server: 1501, name: "Night Shift", side: 0 }],
  players: [
    { name: "Player-A", legion: 0, assists: 4, damage: 5000 },
    { name: "Player-B[Siel]", legion: 1, assists: 3, damage: 9000 },
    { name: "?", legion: 2, assists: null, damage: null },
    { name: "Player-D", legion: 3, assists: 9, damage: 100 },
  ],
  deaths: { at: [10, 70, 80, 200, 300, 500], x: [1, 2, 3, 40, 2, 2], y: [1, 2, 3, 40, 2, 2], killer: [0, 1, 0, 3, 0, -1], victim: [1, 0, 2, 1, 1, 0], hurt: [2, 0, 50, 3, 20, 1, 1, 50, 1, 0, 70, 1, 3, 10, 1, 0, 30, 0], seen: [1, 0, 0, 1, 0, 0, 0, 0] },
  addons: [0], step: 20, stood: [Array.from({ length: 60 }, (_, i) => i >> 1)], people: true, picture: null,
};

// What a page of the browser has and shellpage's stand-in hasn't.
Node.prototype.prepend ??= function (...kids) {
  for (const k of kids) if (typeof k !== "string") k.parentElement = this;
  this.kids.unshift(...kids);
};
Object.defineProperty(Node.prototype, "lastChild", { configurable: true, get() { return this.kids.at(-1) || null; } });
// (A click that a button in a row keeps to itself doesn't reach the row.)
Node.prototype.click = function () {
  if (this.disabled) return;
  let stopped = false;
  const e = { type: "click", target: this, preventDefault() {}, stopPropagation: () => (stopped = true) };
  for (let n = this; n && !stopped; n = n.parentElement) for (const fn of n.on.click || []) fn(e);
};
Node.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 500, width: 900, height: 500 });

async function open(app = {}, session = new Map()) {
  const words = [];
  const fonts = new Set();
  const g = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : k === "measureText" ? () => ({ width: 10 }) : k === "fillText" ? (text) => (words.push(text), fonts.add(t.font)) : () => g),
    set: (t, k, v) => ((t[k] = v), true),
  });
  Node.prototype.getContext = () => g;
  const doc = { on: {}, hidden: false, addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn), createElement: (t) => new Node(t, doc) };
  const win = {};
  const root = parse(read("battles.html"), doc);
  root.classList.add("in-shell");
  doc.documentElement = root;
  doc.body = doc.activeElement = root.all().find((n) => n.tag === "body");
  doc.body.hasAttribute = () => false;
  doc.getElementById = (id) => root.all().find((n) => n.id === id) || assert.fail(`no #${id}`);
  const all = (type, e, where = win[type]) => (where || []).forEach((l) => (l.fn || l)(e));
  Node.prototype.focus = function () {
    doc.activeElement = this;
    all("focusin", { target: this });
    all("focusin", { target: this }, doc.on.focusin);
  };
  const heard = {};
  const calls = [];
  const opened = [];
  const later = [];
  const frames = [];
  const p = { doc, root, calls, opened, words, fonts, frames, enabled: true, inspect: true, legions: true, yours: 2503 };
  const answers = {
    battles_setup: () => ({ enabled: p.enabled, showing: !doc.hidden, inspect: p.inspect, legions: p.legions, your_server: p.yours, servers: SERVERS }),
    battles_list: () => ROWS,
    battle_read: () => BATTLE,
    ...app,
  };
  const store = (m = new Map()) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  const context = vm.createContext({
    document: doc, console, applyAppearance() {}, localStorage: store(), sessionStorage: store(session),
    setTimeout: (fn) => later.push(fn), clearTimeout() {}, queueMicrotask, performance: { now: () => 0 },
    requestAnimationFrame: (fn) => frames.push(fn), cancelAnimationFrame() {},
    // (Asked for less motion: numbers and the map are where they're going at once.)
    matchMedia: () => ({ matches: true }), innerWidth: 1026, innerHeight: 712, devicePixelRatio: 1,
    ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ color: "rgb(1, 2, 3)", fontFamily: "Body", fontSize: "14px", getPropertyValue: (k) => ({ "--win-rgb": "10, 11, 20", "--sans": "Words", "--code": "Figures" })[k] || "" }),
    addEventListener: (type, fn, capture) => (win[type] ||= []).push({ fn, capture: capture === true }),
    // (`oneStep`: what the launcher's back arrow does before it leaves the page.)
    GCInShell: { settings: (tab) => opened.push(tab), oneStep: (undo) => (p.back = undo) },
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
          const a = answers[cmd];
          const given = typeof a === "function" ? await a(args || {}) : a;
          return given === undefined ? null : JSON.parse(JSON.stringify(given));
        },
      },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({ hide: async () => {} }) },
    },
  });
  context.window = vm.runInContext("globalThis", context);
  // Dates the same wherever this runs.
  vm.runInContext(`for (const k of ["toLocaleTimeString", "toLocaleDateString"]) { const was = Date.prototype[k]; Date.prototype[k] = function (_, o) { return was.call(this, "en-GB", { ...o, timeZone: "UTC" }); }; }
    { const was = Intl.DateTimeFormat; Intl.DateTimeFormat = function (_, o) { return new was("en-GB", { ...o, timeZone: "UTC" }); }; }`, context);
  for (const f of ["panel.js", "pagekit.js", "battles.js"]) vm.runInContext(read(f), context, { filename: f });
  await flush();
  Object.assign(p, {
    $: doc.getElementById,
    within: (code) => vm.runInContext(code, context),
    text: (id) => doc.getElementById(id).textContent,
    asked: () => calls.splice(0).filter(([c]) => !["appearance", "battles_setup"].includes(c)),
    seen: (id) => {
      for (let n = doc.getElementById(id); n; n = n.parentElement) if (n.hidden) return false;
      return true;
    },
    key: (id, key) => doc.getElementById(id).all().find((n) => n.getAttribute("data-key") === key) || assert.fail(`#${id} has nothing with the key ${key}`),
    click: async (id, what) => {
      const box = doc.getElementById(id);
      const n = what === undefined ? box : box.all().find((x) => x.getAttribute("data-key") === what) || box.all().find((x) => x.tag === "button" && x.textContent === what) || assert.fail(`#${id} has no ${what}: ${box.textContent}`);
      all("pointerdown", { target: n });
      all("pointerdown", { target: n }, doc.on.pointerdown);
      n.focus();
      all("pointerup", { target: n }, doc.on.pointerup);
      n.click();
      later.splice(0).forEach((fn) => fn());
      await flush();
    },
    // A key, from the window in to what has the focus, and out again.
    press: async (key, more = {}) => {
      const target = doc.activeElement;
      let stopped = false;
      const e = { key, target, ...more, defaultPrevented: false, preventDefault: () => (e.defaultPrevented = true), stopPropagation: () => (stopped = true), stopImmediatePropagation: () => (stopped = true) };
      for (const l of win.keydown.filter((x) => x.capture)) if (!stopped) l.fn(e);
      if (!stopped) all("keydown", e, doc.on.keydown);
      for (const l of win.keydown.filter((x) => !x.capture)) if (!stopped) l.fn(e);
      await flush();
      return e;
    },
    search: (text) => {
      doc.getElementById("filter").value = text;
      doc.getElementById("filter").on.input.forEach((fn) => fn({ target: doc.getElementById("filter") }));
    },
    // What was put off to the next moment.
    late: () => later.splice(0).forEach((fn) => fn()),
    // The next frame, at a time in ms.
    frame: (at) => frames.splice(0).forEach((fn) => fn(at)),
    rows: () => doc.getElementById("table").querySelectorAll(".gk-pick").map((r) => r.children.map((c) => c.textContent).filter(Boolean).join(" ")),
    count: () => doc.getElementById("count").textContent,
    picked: () => doc.getElementById("filters").querySelectorAll(".bt-chip").map((c) => c.textContent),
    turn: async (on) => {
      doc.hidden = !on;
      for (const l of doc.on.visibilitychange) l({});
      if (on) all("focus", {});
      await flush();
    },
    // No bracket round any word or in any title, but in a name that has its own; no arrow or
    // cross that the page's letters lack.
    well: () => {
      let n = 0;
      for (const e of root.all()) {
        if (e.tag === "title") continue;
        for (const t of [e.title, e.getAttribute("aria-label"), e.getAttribute("placeholder"), ...e.kids.filter((k) => typeof k === "string")]) {
          if (!t) continue;
          n += 1;
          const bare = String(t).replaceAll("Player-B[Siel]", "Player-B");
          assert.ok(!/\[[^\]]*\]/.test(bare), `brackets: ${t}`);
          assert.ok(!/[→←↑↓↻▾▸✓★⚑·]/.test(bare), `a sign as a letter, or facts joined by dots: ${t}`);
          assert.ok(!/undefined|null|NaN/.test(bare), t);
        }
      }
      return n;
    },
  });
  return p;
}
// On the battle that has been read.
const battle = async (app, session) => {
  const p = await open(app, session);
  await p.click("battles", "1501/2026-12-10/siege");
  assert.ok(p.seen("dash"));
  p.asked();
  return p;
};
const held = () => {
  let go;
  const gate = new Promise((ok) => (go = ok));
  return [gate, async () => (go(), flush())];
};

await run({
  // ---- a server's battles

  async "a server's battles, a day at a time, in columns: when, what, how long, how many, and the score"() {
    const p = await open();
    assert.equal(p.text("crumbs"), "BattlesTestholm, AsiaAsmodianYour server");
    assert.deepEqual(p.$("battles").children.map((r) => r.textContent), [
      "Friday 11 December",
      "11:00Test GuardianTest Field1061–LightholmStill being countedTestholm",
      "Thursday 10 December",
      "12:00Test SiegeTest Field102,6409401,2981,324LightholmTestholm",
      "05:00Battle–––LightholmagainstTestholm",
    ]);
    // The hour is the one it's listed under, not when it began (a siege's is an hour later).
    const heads = p.$("list-scroll").querySelector(".gk-rhead");
    assert.equal(heads.textContent, "TimeBattleMinutesDeathsPlayersKills, side against side");
    assert.match(heads.children[0].title, /^The hour kisk\.app lists it under/);
    assert.match(p.key("battles", "1501/2026-12-10/siege").querySelector(".bt-hour").title, /^The hour kisk\.app lists it under/);
    // Who won it stands out.
    const siege = p.key("battles", "1501/2026-12-10/siege");
    assert.deepEqual(siege.querySelectorAll(".main").map((n) => n.textContent), ["1,324"]);
    assert.deepEqual(siege.querySelector(".bt-split").children.map((n) => [n.className, n.style.flexGrow]), [["s0", "1298"], ["s1", "1324"]]);
    assert.ok(p.seen("list-view") && !p.seen("empty") && !p.seen("said") && !p.seen("score") && !p.seen("rail"));
    assert.ok(p.well() > 40);
  },

  async "none, off, failed, and an older list that stands: each says what it means, with the button that helps"() {
    const none = await open({ battles_list: () => [] });
    assert.match(none.text("empty"), /^No battles latelykisk\.app lists none for this server/);
    assert.ok(!none.seen("list-view"));
    none.well();

    const off = await open({ battles_setup: () => ({ enabled: false, showing: true, inspect: true, legions: true, your_server: 2503, servers: SERVERS }) });
    assert.match(off.text("empty"), /^Battles are off.*Settings, General, Battles\.Open settings$/);
    assert.deepEqual(off.asked(), []);
    assert.ok(off.$("again").disabled && off.$("site").disabled);
    await off.click("empty", "Open settings");
    assert.deepEqual(off.opened, ["general"]);
    off.well();

    let fail = true;
    const p = await open({ battles_list: () => (fail ? Promise.reject("couldn't reach kisk.app") : ROWS) });
    assert.equal(p.text("empty"), "The battles couldn't be readCouldn't reach kisk.app.Try again");
    p.asked();
    fail = false;
    await p.click("empty", "Try again");
    assert.deepEqual(p.asked(), [["battles_list", { server: 2503, fresh: true }]]);
    assert.ok(p.seen("list-view") && !p.seen("empty"));
    fail = true;
    await p.click("again");
    assert.equal(p.text("said"), "Couldn't reach kisk.app. This is the list as last read.Try again");
    assert.ok(p.seen("said") && p.seen("list-view"));
    assert.equal(p.$("battles").querySelectorAll(".bt-battle").length, 3);
    fail = false;
    await p.click("said", "Try again");
    assert.ok(!p.seen("said"));
  },

  async "another server: over the list, by its region; only a server picked asks for anything"() {
    const p = await open();
    p.asked();
    const toggle = () => p.key("crumbs", "server");
    assert.equal(toggle().getAttribute("aria-expanded"), "false");
    await p.click("crumbs", "server");
    assert.ok(p.seen("picker") && p.seen("list-view"));
    assert.equal(toggle().getAttribute("aria-expanded"), "true");
    assert.equal(p.text("picker"), "AsiaEuropeElyosLightholmAsmodianTestholmYoursOtherholm");
    assert.equal(p.key("picker", "server:2503").getAttribute("aria-current"), "true");
    await p.click("picker", "region:Europe");
    assert.equal(p.text("picker"), "AsiaEuropeAsmodianFarholm");
    assert.equal(p.doc.activeElement.getAttribute("data-key"), "region:Europe", "the keys stay on it");
    p.well();
    await p.press("Escape");
    assert.ok(!p.seen("picker") && p.doc.activeElement === toggle());
    assert.deepEqual(p.asked(), []);
    await p.click("crumbs", "server");
    await p.click("picker", "server:2504");
    assert.deepEqual(p.asked(), [["battles_list", { server: 2504, fresh: false }]]);
    assert.ok(!p.seen("picker"));
    assert.equal(p.text("crumbs"), "BattlesOtherholm, AsiaAsmodianYour server: Testholm");
    await p.click("crumbs", "yours");
    assert.deepEqual(p.asked(), [["battles_list", { server: 2503, fresh: false }]]);
  },

  async "with no server known the page is a server to pick"() {
    const p = await open({ battles_setup: () => ({ enabled: true, showing: true, inspect: true, legions: true, your_server: null, servers: SERVERS }) });
    assert.match(p.text("picker"), /^Pick a server: its battles are then read from kisk\.app\.AsiaEurope/);
    assert.equal(p.$("picker").className, "bt-picker first");
    assert.ok(!p.seen("empty") && !p.seen("list-view"));
    assert.deepEqual(p.asked(), []);
    p.well();
  },

  // ---- one battle

  async "while a battle is read its name, score and place stand; what goes wrong is said with a button"() {
    const [gate, go] = held();
    let answer = () => gate.then(() => Promise.reject("kisk.app has nothing on this battle yet"));
    const p = await open({ battle_read: (a) => answer(a) });
    p.asked();
    await p.click("battles", "1501/2026-12-10/siege");
    assert.equal(p.text("crumbs"), "All battlesTest SiegeThu 10 Dec, Test Field");
    assert.equal(p.text("duel"), "Lightholm1,2981,324Testholm");
    assert.match(p.text("facts"), /^2,640deaths940players/);
    assert.equal(p.text("empty"), "Asking kisk.app for the battle…");
    assert.ok(p.seen("score") && !p.seen("dash") && !p.seen("about"));
    assert.ok(p.$("again").disabled);
    await go();
    assert.equal(p.text("empty"), "This battle couldn't be readkisk.app has nothing on this battle yet.Try again");
    assert.equal(p.text("duel"), "Lightholm1,2981,324Testholm");
    p.well();
    p.asked();
    answer = () => BATTLE;
    await p.click("empty", "Try again");
    assert.deepEqual(p.asked(), [["battle_read", { server: 1501, date: "2026-12-10", key: "siege", fresh: true }]]);
    assert.ok(p.seen("dash") && !p.seen("empty") && p.seen("about"));
  },

  async "a battle that can't be read has its own score in the score's title, not the last one's"() {
    const other = { ...ROW, key: "other", kills: [25, 1] };
    let fail = false;
    const p = await battle({ battles_list: () => [...ROWS, other, { ...other, key: "uncounted", kills: [0, 0] }], battle_read: () => (fail ? Promise.reject("couldn't reach kisk.app") : BATTLE) });
    assert.equal(p.$("duel").title, "Lightholm: 4 kills. Testholm: 1 kill");
    fail = true;
    await p.click("crumbs", "back");
    await p.click("battles", "1501/2026-12-10/other");
    assert.equal(p.text("duel"), "Lightholm251Testholm");
    assert.equal(p.$("duel").title, "Lightholm: 25 kills. Testholm: 1 kill");
    await p.click("crumbs", "back");
    await p.click("battles", "1501/2026-12-10/uncounted");
    assert.equal(p.$("duel").title, "");
  },

  async "its score leads, then what it adds up to; whose figures they are is said"() {
    const p = await battle();
    assert.equal(p.text("crumbs"), "All battlesTest SiegeThu 10 Dec, 11:00 to 11:10, Test Field");
    assert.equal(p.text("duel"), "Lightholm41Testholm");
    assert.deepEqual(p.$("duel").querySelectorAll(".won").map((n) => n.textContent), ["4"]);
    const facts = p.$("facts").children.filter((f) => !f.hidden).map((f) => f.children.filter((c) => !c.hidden).map((c) => c.textContent).join(" "));
    assert.deepEqual(facts, ["6 deaths", "4 players", "3 legions", "11:01 busiest minute, 2 kills", "1 addon"]);
    assert.match(p.text("about"), /^From kisk\.app, so not every kill/);
    assert.match(p.text("credit"), /1 addon reported this battle.*kept for 15 minutes\.$/);
    assert.equal(p.text("filters"), "The whole battle. Click a square, a legion or a player to narrow it");
    assert.ok(p.$("clear").hidden);
    assert.equal(p.text("sides"), "All killsLightholmTestholm");
    assert.equal(p.text("map-modes"), "HeatWho wonEach death");
    assert.equal(p.text("clock"), "Whole timeline10 minutes long");
    assert.equal(p.text("speeds"), "30×60×120×300×600×");
    assert.equal(p.text("time-legend"), "Kills a minuteLightholm upTestholm down");
    assert.match(p.text("map-legend"), /^Deaths in (a|an) \d+ m square1/);
    // Names in one font, figures in the other.
    assert.ok(p.words.includes("Test Rock") && p.words.some((w) => /^\d+ m$/.test(w)));
    assert.deepEqual([...new Set([...p.fonts].map((f) => f.split(" ").at(-1)))].sort(), ["Figures", "Words"]);
    p.well();
  },

  async "the legions: sorted, searched, pinned; how many of how many is said"() {
    const p = await battle();
    assert.equal(p.text("tabs"), "LegionsPlayersWho beat whomKills");
    assert.deepEqual(p.rows(), ["1 Pancake 3 2 150", "2 Teapot 1 3 50", "3 Night Shift 1 0 30", "4 No legion, Testholm 0 1 0"]);
    assert.equal(p.count(), "3 legions");
    const sorted = () => p.$("table").querySelectorAll("[aria-sort]").map((h) => `${h.children[0].getAttribute("aria-label")} ${h.getAttribute("aria-sort")}`);
    assert.deepEqual(sorted(), ["Kills descending"]);
    await p.click("table", "sort:deaths");
    assert.deepEqual(sorted(), ["Deaths descending"]);
    assert.equal(p.rows()[0], "1 Teapot 1 3 50");
    assert.equal(p.doc.activeElement.getAttribute("data-key"), "sort:deaths");
    await p.click("table", "sort:name");
    assert.deepEqual(sorted(), ["Legion ascending"]);
    await p.click("table", "sort:kills");
    p.search("tea");
    assert.deepEqual(p.rows(), ["2 Teapot 1 3 50"]);
    assert.equal(p.count(), "1 of 3 legions");
    p.search("xyz");
    assert.match(p.text("table"), /No legion matches “xyz”$/);
    p.search("");
    // Pinned: a mark of its own on its row and its chip, the map at each death, the rest narrowed.
    await p.click("table", "l:3");
    assert.deepEqual(p.picked(), ["Night Shift1 / 0"]);
    assert.equal(p.key("table", "l:3").getAttribute("aria-selected"), "true");
    assert.ok(p.key("table", "l:3").querySelector(".p0") && p.key("filters", "l:3").querySelector(".p0"));
    assert.equal(p.key("map-modes", "each").getAttribute("aria-checked"), "true");
    assert.equal(p.text("map-legend"), "Night ShiftA death of theirs");
    assert.equal(p.text("duel"), "Lightholm10Testholm");
    assert.equal(p.$("facts").children[0].textContent, "1of 6deaths");
    assert.equal(p.count(), "2 of 3 legions");
    assert.ok(!p.$("clear").hidden);
    p.well();
    await p.click("filters", "l:3");
    assert.deepEqual(p.picked(), []);
    assert.equal(p.key("map-modes", "deaths").getAttribute("aria-checked"), "true", "what the map showed before");
    await p.click("table", "l:0");
    await p.click("sides", "1");
    await p.click("clear");
    assert.equal(p.text("duel"), "Lightholm41Testholm");
    assert.deepEqual(p.asked(), [], "and nothing of it asked for anything");
  },

  async "the map's key names the legions pinned, each by its own mark, whatever chips are out of sight"() {
    const p = await battle({ battle_read: () => ({ ...BATTLE, legions: [...BATTLE.legions, { server: 2503, name: "Fifth Wheel", side: 1 }], players: [...BATTLE.players, { name: "Player-E", legion: 4, assists: 0, damage: 0 }] }) });
    const keyed = () => p.$("map-legend").querySelectorAll(".bt-key").map((k) => `${k.children[0].className.split(" ").at(-1)} ${k.textContent}`);
    for (const l of [1, 3, 0]) await p.click("table", `l:${l}`);
    assert.deepEqual(keyed(), ["p0 Teapot", "p1 Night Shift", "p2 Pancake", "hollow A death of theirs"]);
    // (Let go of and pinned again, each mark has its place.)
    await p.click("filters", "l:1");
    await p.click("table", "l:1");
    assert.deepEqual(keyed(), ["p0 Teapot", "p1 Night Shift", "p2 Pancake", "hollow A death of theirs"]);
    await p.click("tabs", "kills");
    p.within("togglePin(2)");
    assert.deepEqual(keyed().slice(3), ["p3 No legion, Testholm", "hollow A death of theirs"], "the only one with that mark");
    p.within("togglePin(4)");
    assert.deepEqual(keyed().slice(3), ["p3 The others pinned", "hollow A death of theirs"]);
    p.well();
  },

  async "the fight is fitted over the map's key, however many lines that takes, and again when it changes"() {
    const p = await battle();
    // How far down the map (500 px high) its lowest death is.
    const lowest = () => p.within("Math.max(...sel.map.map((i) => sy(B.y[i])))");
    const key = p.$("map-legend");
    const flat = lowest();
    assert.ok(flat <= 470, `${flat}`);
    // Three lines as "Who won" opens: the fight goes up by itself.
    key.offsetHeight = 150;
    await p.click("map-modes", "won");
    const over = lowest();
    assert.ok(over < 500 - 164 && over < flat, `${over} from ${flat}`);
    // One again: back down.
    key.offsetHeight = 10;
    await p.click("map-modes", "deaths");
    assert.ok(Math.abs(lowest() - flat) < 0.01, `${lowest()}, ${flat}`);
    // Moved by hand, it stays where it was put.
    await p.click("zoom-in");
    const put = p.within("[V.cx, V.cy, V.scale].join()");
    key.offsetHeight = 150;
    await p.click("map-modes", "won");
    assert.equal(p.within("[V.cx, V.cy, V.scale].join()"), put);
    await p.click("zoom-fit");
    assert.ok(Math.abs(lowest() - over) < 0.01);
    // (What was measured on the way isn't what's left written: the squares are this zoom's.)
    key.offsetHeight = 0;
    await p.click("map-modes", "deaths");
    assert.match(p.text("map-legend"), new RegExp(`^Deaths in an? ${p.within("V.cell")} m square`));
  },

  async "the lists are a grid whose rows hold cells, all of them, with what's open in a cell too"() {
    const p = await battle();
    const check = (list) => {
      const grid = p.$("table");
      assert.equal(grid.getAttribute("role"), "grid");
      assert.equal(grid.getAttribute("aria-label"), list);
      const rows = grid.children.flatMap((r) => (r.getAttribute("role") === "rowgroup" ? r.children : [r]));
      for (const r of rows) {
        assert.equal(r.getAttribute("role"), "row", r.textContent);
        assert.ok(r.children.length > 0);
        for (const c of r.children) assert.ok(["columnheader", "gridcell"].includes(c.getAttribute("role")) || c.getAttribute("aria-hidden") === "true", `${r.textContent}: ${c.tag} ${c.className}`);
      }
      // (A button stays one, inside its cell.)
      for (const b of grid.all().filter((n) => n.tag === "button")) assert.equal(b.getAttribute("role"), null);
      return rows.length;
    };
    assert.equal(check("Legions"), 5);
    await p.click("table", "open:1");
    assert.equal(check("Legions"), 8, "its line, its heads and its one player");
    p.search("nobody");
    check("Legions");
    await p.click("tabs", "players");
    check("Players");
    await p.click("table", "p:0");
    check("Players");
    await p.click("tabs", "kills");
    p.within("showKill(0)");
    assert.equal(p.$("table").querySelector(".bt-kill-more").getAttribute("role"), "gridcell");
    check("Kills");
    await p.click("tabs", "matchups");
    assert.equal(p.$("table").getAttribute("role"), "group");
  },

  async "a legion opened: its players, and the way to the Legions page"() {
    const p = await battle();
    await p.click("table", "open:1");
    const box = p.$("table").querySelector(".bt-members");
    assert.equal(box.textContent, "1 playerOn the Legions pagePlayerKDADamagePlayer-B[Siel]1339,000");
    assert.equal(p.key("table", "open:1").getAttribute("aria-expanded"), "true");
    assert.deepEqual(p.picked(), [], "its caret pins nothing");
    await p.click("table", "legion:1");
    assert.deepEqual(p.asked(), [["open_legions", { server: 2503, legion: "Teapot" }]]);
    assert.deepEqual(p.picked(), []);
    await p.click("table", "eye:1");
    assert.deepEqual(p.asked(), [["open_inspect", { name: "Player-B[Siel]", server: 2503, hint: { class: null, level: null, gear_score: null, combat_power: null, legion: "Teapot" } }]]);
    p.well();
    // (No way there for players of no legion, nor with the legion lists off.)
    await p.click("table", "open:2");
    assert.ok(!p.$("table").all().some((n) => n.getAttribute("data-key") === "legion:2"));
    p.legions = false;
    await p.turn(true);
    assert.ok(!p.$("table").all().some((n) => n.getAttribute("data-key") === "legion:1"));
  },

  async "the players: with their legion, one with no name, and the eye the only thing that looks anyone up"() {
    const p = await battle();
    await p.click("tabs", "players");
    assert.deepEqual(p.rows(), ["1 Player-APancake 3 2 4 5,000", "2 Player-B[Siel]Teapot 1 3 3 9,000", "3 Player-DNight Shift 1 0 9 100", "4 UnnamedNo legion, Testholm 0 1 – –"]);
    assert.equal(p.count(), "4 players");
    assert.deepEqual(p.$("table").all().filter((n) => n.getAttribute("data-look")).map((n) => [n.tag, n.getAttribute("data-look"), n.getAttribute("data-look-server")]), [["button", "Player-A", "1501"], ["button", "Player-B[Siel]", "2503"], ["button", "Player-D", "1501"]]);
    await p.click("table", "p:3");
    assert.deepEqual(p.picked(), ["Player-D1 / 0"]);
    assert.equal(p.count(), "2 of 4 players");
    assert.match(p.text("table"), /Assists and damage are for the whole battle\.$/);
    p.well();
    p.inspect = false;
    await p.turn(true);
    assert.match(p.text("table"), /Character lookups are off \(Settings, General\)/);
    assert.ok(!p.$("table").querySelector("[data-look]"));

    const q = await battle({ battle_read: () => ({ ...BATTLE, people: false }) });
    await q.click("tabs", "players");
    assert.match(q.text("table"), /people couldn't be read: no assists or damage\.$/);
  },

  async "who beat whom: a square a pair, each says who killed how many, and picks the two"() {
    const p = await battle();
    await p.click("tabs", "matchups");
    assert.ok(p.$("find").hidden);
    // (Pancake and Teapot 2 to 1; Pancake one of no legion's; Night Shift one of Teapot's.)
    const square = p.key("table", "x:0:1");
    assert.equal(square.textContent, "2:1");
    assert.equal(square.title, "Pancake killed 2 of Teapot. Teapot killed 1 of Pancake. Click for only these");
    assert.ok(p.key("table", "x:3:2").disabled, "a pair that never met");
    assert.match(p.text("table"), /Lightholm legion killed moreEvenTestholm legion killed more/);
    await p.click("table", "x:0:1");
    assert.deepEqual(p.picked(), ["Pancake against Teapot3 kills"]);
    assert.equal(p.key("table", "x:0:1").getAttribute("aria-pressed"), "true");
    assert.equal(p.key("table", "x:3:1").textContent, "1:0", "the others stay, to pick another");
    await p.click("table", "l:1");
    assert.ok(p.picked().some((c) => c.startsWith("Teapot")));
    p.well();
  },

  async "the kills: the latest first or the earliest, who and whom; one opens to the damage that did it"() {
    const p = await battle();
    await p.click("tabs", "kills");
    assert.equal(p.count(), "6 kills");
    assert.deepEqual(p.rows().slice(0, 2), ["11:08:20 Someone Player-APancake", "11:05:00 Player-APancake Player-B[Siel]Teapot"]);
    await p.click("table", "sort:time");
    assert.equal(p.rows()[0], "11:00:10 Player-APancake Player-B[Siel]Teapot");
    assert.equal(p.$("table").querySelector("[aria-sort]").getAttribute("aria-sort"), "ascending");
    await p.click("table", "k:0");
    assert.equal(p.$("table").querySelector(".bt-kill-more").textContent, "Player-APlayer-B[Siel]The damage that killed them, by legionPancake50Night Shift20Show on the mapSeen by 1 addon");
    assert.equal(p.key("table", "k:0").getAttribute("aria-expanded"), "true");
    await p.click("table", "show:0");
    assert.ok(p.within("Math.abs(V.cx - 1) < 0.01 && V.scale >= 2.2"), "the map goes there");
    await p.click("table", "k:5");
    assert.match(p.text("table"), /kisk\.app has no damage for this one\. Seen by 0 addons/);
    await p.click("table", "only:0");
    assert.deepEqual(p.picked(), ["Player-A3 / 2"]);
    assert.equal(p.count(), "5 of 6 kills");
    p.well();
  },

  async "a square, a stretch and the clock each have a chip that lets them go; nothing there is said"() {
    const p = await battle();
    p.within("pickSquare(squareAt(sx(40), sy(40)))");
    assert.match(p.picked()[0], /^\d+ m square1 kill$/);
    assert.equal(p.key("tabs", "kills").getAttribute("aria-selected"), "true");
    assert.equal(p.count(), "1 of 6 kills");
    await p.click("filters", "spot");
    p.within("F.from = 60; F.to = 119; changed()");
    assert.deepEqual(p.picked(), ["11:01 to 11:02"]);
    assert.equal(p.text("clock"), "11:01 to 11:02The stretch picked");
    assert.equal(p.count(), "2 of 6 kills");
    assert.ok(!p.$("whole").hidden);
    p.words.length = 0;
    p.within("F.from = 400; F.to = 459; changed()");
    assert.match(p.text("table"), /No kills in what's picked$/);
    assert.ok(p.words.includes("Nobody fell in what's picked"));
    await p.click("whole");
    assert.equal(p.text("clock"), "Whole timeline10 minutes long");
    p.within("seek(100)");
    assert.deepEqual(p.picked(), ["Up to the clock"]);
    assert.equal(p.text("clock"), "11:01:401:40 in, 3 kills");
    assert.match(p.text("map-legend"), /Rings: just now$/);
    p.well();
    await p.click("filters", "clock");
    assert.deepEqual(p.picked(), []);
  },

  async "the map's own words: who won, each death, and what the addons saw"() {
    const p = await battle();
    await p.click("map-modes", "won");
    assert.equal(p.text("map-legend"), "Lightholm wonEvenTestholm wonFainter under 4 deaths");
    await p.click("map-modes", "each");
    assert.equal(p.text("map-legend"), "Lightholm killsTestholm kills");
    await p.click("fog");
    assert.equal(p.$("fog").getAttribute("aria-pressed"), "true");
    assert.match(p.text("map-legend"), /Unseen: no addon within 50 m$/);
    assert.ok(p.words.includes("Player-A"), "who reported it, by name");
    p.within("showTip(addonTip(0), 5, 5)");
    assert.match(p.text("tip"), /^Player-APancakeTheir addon reported this battle: it saw 2 deaths of the 6/);
    p.within("showTip(squareTip([...V.bins.values()][0]), 5, 5)");
    assert.match(p.text("tip"), /^\d deaths? in this \d+ m squareLightholm kills\d/);
    p.well();
    // (No button for what nobody reported.)
    const q = await battle({ battle_read: () => ({ ...BATTLE, stood: [] }) });
    assert.ok(q.$("fog").hidden);
    await q.click("lists");
    assert.ok(q.$("body").classList.contains("wide"));
    assert.equal(q.$("lists").getAttribute("aria-pressed"), "false");
  },

  // ---- the keys

  async "Space, the arrows and Home are the clock's, also after a click; come to by the keys, a row and a choice have their own"() {
    const p = await battle();
    const plays = () => p.$("play").title.startsWith("Pause");
    await p.click("table", "l:0");
    assert.equal(p.doc.activeElement.getAttribute("data-key"), "l:0", "the row that was clicked keeps the focus");
    await p.press(" ");
    assert.ok(plays());
    assert.ok(p.picked().some((c) => c.startsWith("Pancake")), "and isn't pressed again");
    await p.press(" ");
    assert.ok(!plays());
    await p.press("Home");
    await p.press("ArrowRight");
    assert.match(p.text("clock"), /^11:00:30/);
    await p.press("ArrowRight", { shiftKey: true });
    assert.match(p.text("clock"), /^11:05:30/);
    await p.press("ArrowLeft");
    assert.match(p.text("clock"), /^11:05:00/);
    // By the keys.
    await p.press("Tab");
    p.key("table", "l:0").focus();
    const time = () => p.$("clock").children[0].textContent;
    const was = time();
    await p.press(" ");
    assert.ok(!plays() && !p.picked().some((c) => c.startsWith("Pancake")), "it unpins its row");
    assert.equal(p.doc.activeElement.getAttribute("data-key"), "l:0");
    await p.press("ArrowDown");
    assert.ok(p.doc.activeElement.getAttribute("data-key").startsWith("l:") && p.doc.activeElement !== p.key("table", "l:0"));
    p.key("map-modes", "deaths").focus();
    await p.press("ArrowRight");
    assert.equal(p.key("map-modes", "won").getAttribute("aria-checked"), "true");
    assert.equal(p.doc.activeElement, p.key("map-modes", "won"));
    assert.equal(time(), was, "none of it moved the clock");
    // Typed in the search, they're letters.
    p.$("filter").focus();
    assert.ok(!(await p.press(" ")).defaultPrevented);
    assert.ok(!(await p.press("Home")).defaultPrevented);
  },

  async "the keyboard's place is kept over what's drawn again: the list of battles, the lists, the chips"() {
    const p = await open();
    p.key("battles", "1501/2026-12-10/siege").focus();
    p.within("draw()");
    assert.equal(p.doc.activeElement, p.key("battles", "1501/2026-12-10/siege"));
    await p.press("ArrowDown");
    assert.equal(p.doc.activeElement.getAttribute("data-key"), "1501/2026-12-10/none");
    await p.click("battles", "1501/2026-12-10/siege");
    await p.click("crumbs", "back");
    assert.equal(p.doc.activeElement, p.key("battles", "1501/2026-12-10/siege"), "back from a battle, on its row");
    await p.click("battles", "1501/2026-12-10/siege");
    await p.click("tabs", "players");
    assert.equal(p.doc.activeElement, p.key("tabs", "players"));
    p.key("table", "eye:1").focus();
    p.within("drawTable()");
    assert.equal(p.doc.activeElement, p.key("table", "eye:1"));
  },

  async "a battle opened from its row by the keys: they go on from the way back; from the rail they stay on it"() {
    const p = await open();
    const row = p.key("battles", "1501/2026-12-10/siege");
    row.focus();
    row.click();
    await flush();
    assert.ok(p.seen("dash"));
    assert.equal(p.doc.activeElement.getAttribute("data-key"), "back");
    await p.press("Escape");
    assert.ok(p.doc.activeElement === p.key("battles", "1501/2026-12-10/siege"));
    await p.click("battles", "1501/2026-12-10/siege");
    await p.click("rail-list", "1501/2026-12-10/none");
    assert.ok(p.doc.activeElement === p.key("rail-list", "1501/2026-12-10/none"));
  },

  async "the list of servers closes as the keys go on from it, and a press on a row under it still opens that battle"() {
    const p = await open();
    await p.click("crumbs", "server");
    assert.ok(p.seen("picker"));
    p.$("site").focus();
    assert.ok(p.seen("picker"), "the head's own buttons are beside it, not under it");
    p.key("battles", "1501/2026-12-10/siege").focus();
    assert.ok(!p.seen("picker"));
    assert.ok(p.doc.activeElement === p.key("battles", "1501/2026-12-10/siege"));
    await p.click("crumbs", "server");
    p.asked();
    await p.click("battles", "1501/2026-12-10/siege");
    assert.ok(p.seen("dash") && !p.seen("picker"));
    assert.deepEqual(p.asked().map(([c]) => c), ["battle_read"]);
  },

  async "the launcher's back arrow does as Esc: from a battle to the list, the servers shut, and then it's the launcher's"() {
    const p = await open();
    assert.equal(p.back, null);
    const row = p.key("battles", "1501/2026-12-10/siege");
    await p.click("battles", "1501/2026-12-10/siege");
    assert.ok(p.seen("dash"));
    p.asked();
    p.back();
    await flush();
    assert.ok(p.seen("list-view") && !p.seen("dash") && row);
    assert.deepEqual([p.asked(), p.back], [[], null]);
    await p.click("crumbs", "server");
    assert.ok(p.seen("picker"));
    p.back();
    assert.deepEqual([p.seen("picker"), p.back], [false, null]);
    // Esc took it back itself: there's no step left of it.
    await p.click("battles", "1501/2026-12-10/siege");
    await p.press("Escape");
    assert.equal(p.back, null);
  },

  async "Esc lets go of one thing at a time: whose figures they are, then the battle"() {
    const p = await battle();
    p.$("about").open = true;
    await p.press("Escape");
    assert.ok(!p.$("about").open && p.seen("dash"));
    await p.press("Escape");
    assert.ok(!p.seen("dash") && p.seen("list-view"));
    assert.deepEqual(p.asked(), []);
  },

  async "while the clock plays a press isn't lost to a list drawn again"() {
    const p = await battle();
    p.within("seek(100)");
    await p.click("play");
    const row = p.key("table", "l:0");
    p.frame(1000);
    assert.notEqual(p.key("table", "l:0"), row, "(drawn again as it plays)");
    const pressed = p.key("table", "l:0");
    p.doc.on.pointerdown.forEach((fn) => fn({ target: pressed }));
    p.frame(1090);
    p.within("listDue = 0");
    p.frame(1180);
    assert.equal(p.key("table", "l:0"), pressed);
    // To its end: it stops there.
    p.doc.on.pointerup.forEach((fn) => fn({}));
    for (let t = 1280; p.frames.length && t < 60000; t += 100) p.frame(t);
    assert.ok(p.$("play").title.startsWith("Play ") && !p.within("P.on"));
    assert.equal(p.text("duel"), "Lightholm41Testholm");
  },

  async "All battles held as the clock comes to its end: the list, and nothing breaks"() {
    const p = await battle();
    p.within("seek(495)");
    await p.click("play");
    const back = p.key("crumbs", "back");
    p.doc.on.pointerdown.forEach((fn) => fn({ target: back }));
    for (let t = 1000; p.frames.length && t < 60000; t += 100) p.frame(t);
    assert.ok(!p.within("P.on"));
    // What the last frame owed is drawn once it's let go, and by then the battle is left.
    p.doc.on.pointerup.forEach((fn) => fn({}));
    back.click();
    p.late();
    assert.ok(p.seen("list-view") && !p.seen("dash"));
  },

  // ---- the others beside it

  async "the server's battles stand beside the open one once they've been read, and are never asked for by it"() {
    const session = new Map();
    const p = await battle({}, session);
    assert.ok(p.seen("rail"));
    assert.equal(p.text("rail-list"), "Friday 11 DecemberTest Guardian11:00Still being countedThursday 10 DecemberTest Siege12:001,2981,324Battle05:00Lightholm against Testholm");
    assert.equal(p.key("rail-list", "1501/2026-12-10/siege").getAttribute("aria-current"), "true");
    p.well();
    await p.click("rail-list", "1501/2026-12-11/late");
    assert.deepEqual(p.asked(), [["battle_read", { server: 1501, date: "2026-12-11", key: "late", fresh: false }]]);
    assert.equal(p.key("rail-list", "1501/2026-12-11/late").getAttribute("aria-current"), "true");
    await p.turn(false);
    const q = await open({}, session);
    assert.deepEqual(q.asked().map(([c]) => c), ["battle_read"]);
    assert.ok(q.seen("dash") && !q.seen("rail"));
  },

  async "one that's still being counted says so everywhere, also with a score by now"() {
    const p = await battle({ battles_list: () => [{ ...ROW, counting: true }, { ...ROW, key: "done" }] });
    assert.equal(p.text("rail-list"), "Thursday 10 DecemberTest Siege12:001,2981,324Still being countedTest Siege12:001,2981,324");
    assert.equal(p.text("crumbs"), "All battlesTest SiegeThu 10 Dec, 11:00 to 11:10, Test FieldStill being counted");
    assert.match(p.key("rail-list", "1501/2026-12-10/siege").querySelector(".gk-n").title, /^The hour kisk\.app lists it under/);
    p.well();
    await p.click("rail-list", "1501/2026-12-10/done");
    assert.equal(p.text("crumbs"), "All battlesTest SiegeThu 10 Dec, 11:00 to 11:10, Test Field");
  },

  "its own sheet stands alone, and its script lets no sign or listener of the old page live on"() {
    const html = read("battles.html");
    assert.ok(!/legions\.css/.test(html));
    assert.ok(!/\blg-/.test(html + read("battles.css") + read("battles.js")));
    assert.ok(!/battles-shown|scrollIntoView\(/.test(read("battles.js")));
    // The charts' colours are no scene's.
    for (const [, name, v] of read("battles.css").matchAll(/(--bt-[abhdgmp]\d?): ([^;]+);/g)) assert.match(v, /^#[0-9a-f]{6}$/, name);
  },
});
