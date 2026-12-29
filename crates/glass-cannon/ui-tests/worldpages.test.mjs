// The map, legions and battles as pages of the launcher: what each asks for as it's shown,
// that it asks for nothing while it's left, what it lets go and takes up again, a link in,
// and Esc. Made-up legions and a made-up battle only:
// node crates/glass-cannon/ui-tests/worldpages.test.mjs (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const PAGES = ["petmap", "legions", "battles"];

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}
const settled = async () => {
  for (let i = 0; i < 25; i += 1) await new Promise((r) => setImmediate(r));
};

// ---------------------------------------------------------------- just enough of a page

const context2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "measureText" ? () => ({ width: 10 }) : () => context2d), set: (t, k, v) => ((t[k] = v), true) });

class Element {
  constructor(tag = "div", id = "", hidden = false) {
    Object.assign(this, { tagName: tag.toUpperCase(), id, hidden, kids: [], on: {}, dataset: {}, attrs: {}, value: "", title: "", disabled: false, scrollTop: 0, parentElement: null, offsetWidth: 900 });
    this.style = { setProperty() {}, removeProperty() {} };
    this.classes = new Set();
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      contains: (c) => this.classes.has(c),
      toggle: (c, on = !this.classes.has(c)) => (on ? this.classes.add(c) : this.classes.delete(c), on),
    };
  }
  get className() { return [...this.classes].join(" "); }
  set className(v) { this.classes = new Set(String(v).split(" ").filter(Boolean)); }
  get textContent() { return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(""); }
  set textContent(v) { this.replaceChildren(String(v)); }
  get all() { return this.kids.flatMap((k) => (typeof k === "string" ? [] : [k, ...k.all])); }
  get children() { return this.kids.filter((k) => typeof k !== "string"); }
  get childNodes() { return this.kids; }
  get firstChild() { return this.kids[0] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get lastChild() { return this.kids.at(-1) || null; }
  append(...kids) {
    for (const k of kids) {
      if (typeof k !== "string") {
        if (k.parentElement) k.remove();
        k.parentElement = this;
      }
      this.kids.push(k);
    }
  }
  prepend(...kids) { this.append(...kids); }
  before(...kids) { if (this.parentElement) this.parentElement.append(...kids); }
  // (Counted: a row put away for a new one never gets the click it was pressed for.)
  replaceChildren(...kids) { this.drawn = (this.drawn || 0) + 1; this.kids = []; this.append(...kids); }
  remove() {
    if (this.parentElement) this.parentElement.kids = this.parentElement.kids.filter((k) => k !== this);
    this.parentElement = null;
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  setAttributeNS(_, k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn, capture) { (this.on[type] ||= []).push({ fn, capture: capture === true }); }
  // The classes and data-… names these pages look for.
  matches(q) {
    return [...q.matchAll(/\.([\w-]+)|\[data-([\w-]+)(?:="([^"]*)")?\]/g)].every(([, c, d, v]) => (c ? this.classes.has(c) : d in this.dataset && (v === undefined || this.dataset[d] === v)));
  }
  querySelectorAll(q) { return this.all.filter((e) => /^[.[]/.test(q) && e.matches(q)); }
  querySelector(q) { return this.querySelectorAll(q)[0] || null; }
  closest() { return null; }
  contains(e) { return e === this || this.all.includes(e); }
  getBoundingClientRect() { return { left: 0, top: 0, x: 0, y: 0, width: 900, height: 500, right: 900, bottom: 500 }; }
  getClientRects() { return [1]; }
  getContext() { return context2d; }
  scrollIntoView() {}
  focus() {}
  click() { for (const { fn } of this.on.click || []) fn({ target: this, preventDefault() {}, stopPropagation() {} }); }
}

// A page's own script, with a stand-in for the app and for its window. `answers` are the
// app's, by command (a promise: it takes its time); `shell`, whether it's a page of the
// launcher.
async function open(page, app, { shell = true, shown = true, session = new Map() } = {}) {
  const html = read(`${page}.html`);
  const ids = new Map([...html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)].map((m) => [m[2], new Element(m[1], m[2], /\shidden\b/.test(m[3]))]));
  const panel = ids.get("panel");
  for (const e of ids.values()) if (e !== panel) panel.append(e);
  const calls = [];
  const heard = {};
  const timers = [];
  const document = new Element("document");
  const html0 = new Element("html");
  if (shell) html0.classes.add("in-shell");
  Object.assign(document, {
    hidden: !shown,
    body: Object.assign(new Element("body"), { hasAttribute: () => false }),
    documentElement: html0,
    createElement: (tag) => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    getElementById: (id) => {
      assert.ok(ids.has(id), `${page}.html has no #${id}`);
      return ids.get(id);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  const store = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  const window = new Element("window");
  Object.assign(window, {
    __TAURI__: {
      core: {
        invoke: async (cmd, args = null) => {
          calls.push([cmd, args]);
          const a = app[cmd];
          const answer = typeof a === "function" ? await a(args, document) : a;
          return answer === undefined ? null : structuredClone(answer);
        },
      },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({ hide: async () => calls.push(["hide", null]) }) },
    },
    parent: null, devicePixelRatio: 1, innerWidth: 1026, innerHeight: 712,
    matchMedia: () => ({ matches: false }),
  });
  let closed = 0;
  let frames = 0;
  const recoloured = [];
  const scope = {
    document, window,
    localStorage: store(new Map()),
    sessionStorage: store(session),
    setInterval: (fn) => timers.push(fn),
    setTimeout: (fn, ms = 0) => (ms ? 0 : setImmediate(fn)),
    clearTimeout() {},
    requestAnimationFrame: () => (frames += 1),
    cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} },
    MutationObserver: class { constructor(fn) { recoloured.push(fn); } observe() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "10, 11, 20", color: "rgb(1, 2, 3)", fontFamily: "Test", fontSize: "14px" }),
    Image: class { constructor() { Object.assign(this, { naturalWidth: 64, naturalHeight: 64 }); } decode() { return app.decode ? app.decode() : Promise.resolve(); } },
    createImageBitmap: async () => ({ width: 64, height: 64, close: () => (closed += 1) }),
    CSS: { escape: String },
    applyAppearance() {},
    fmt: String,
  };
  const within = new Function(...Object.keys(scope), `${read("panel.js")}\n${html.includes('src="pagekit.js"') ? read("pagekit.js") : ""}\n${read(`${page}.js`)}\nreturn (code) => eval(code);`)(...Object.values(scope));
  await settled();
  return {
    calls, document, session, within,
    $: (id) => ids.get(id),
    closed: () => closed,
    // How often it has asked for a frame to draw in, and how often a function of its has run
    // since this was asked.
    frames: () => frames,
    counted: (name) => within(`(() => { let n = 0; const real = ${name}; ${name} = (...a) => ((n += 1), real(...a)); return () => n; })()`),
    // The launcher's colours changed on it.
    recolour: () => recoloured.forEach((fn) => fn()),
    // The window's focus alone, as when it's clicked on.
    focus: async () => {
      for (const { fn } of window.on.focus || []) fn({});
      await settled();
    },
    // What it has asked since it was last looked at, without what only the page's look needs.
    asked: () => calls.splice(0).filter(([cmd]) => cmd !== "appearance").map(([cmd]) => cmd),
    hears: async (name, payload) => {
      for (const fn of heard[name] || []) fn({ payload });
      await settled();
    },
    // Shown or left, as inshell.js tells it: the document hidden, then the window's focus.
    turn: async (now) => {
      document.hidden = !now;
      for (const { fn } of document.on.visibilitychange || []) fn({});
      for (const { fn } of window.on[now ? "focus" : "blur"] || []) fn({});
      await settled();
    },
    tick: async () => {
      for (const fn of timers) fn();
      await settled();
    },
    // A key, from where it's pressed out to the window (and what the browser does of itself:
    // Esc in a search box empties it).
    press: async (key, at) => {
      let stopped = false;
      const target = at || document.body;
      const e = { key, target, preventDefault() {}, stopPropagation: () => (stopped = true), stopImmediatePropagation: () => (stopped = true) };
      for (const [node, capture] of [[window, true], ...(at ? [[at, false]] : []), [document, false], [window, false]]) {
        for (const l of node.on.keydown || []) if (l.capture === capture && !stopped) l.fn(e);
      }
      if (key === "Escape" && at && at.value) {
        at.value = "";
        for (const { fn } of at.on.input || []) fn({ target: at });
      }
      await settled();
    },
  };
}

// ---------------------------------------------------------------- the app, made up

const SERVERS = [[2503, "Testholm"], [2504, "Otherholm"], [2507, "Farholm"]].map(([id, name]) => ({ id, name, region: "Test", side: "Asmodian" }));
const LEGIONS = [{ name: "Pancake", members: 12, combat_power: 9000 }, { name: "Teapot", members: 8, combat_power: 7000 }];
const lists = (more) => {
  const app = { enabled: true, waits: false, from: "kisk", ...more };
  app.legions_setup = (_, doc) => ({ enabled: app.enabled, showing: !doc.hidden && !app.waits, members_from: app.from, sources: ["kisk", "aion2index"], inspect: true, your_server: 2503, servers: SERVERS });
  app.legions_list ||= LEGIONS;
  app.legions_members ||= ({ source }) => ({ source: source || app.from, rows: [{ name: "Player-A", class: "Cleric", combat_power: 100 }] });
  app.battles_setup = (_, doc) => ({ enabled: app.enabled, showing: !doc.hidden, inspect: true, legions: true, your_server: 2503, servers: SERVERS });
  app.battles_list = [BATTLE_ROW];
  app.battle_read ||= BATTLE;
  return app;
};
const BATTLE_ROW = { date: "2026-12-10", key: "siege", kind: "Test Siege", at: "2026-12-10T12:00:00.000Z", sides: ["Testholm", "Otherholm"], place: "Test Field", minutes: 10, killmails: 2, players: 2, kills: [1, 1], counting: false };
const BATTLE = {
  ...BATTLE_ROW, start_ms: 1_796_900_400_000, sides: [{ name: "Testholm", of: "Testholm" }, { name: "Otherholm", of: "Otherholm" }], frame: [-100, -100, 100, 100], land: [0, 0], land_reach: 25, landmarks: [],
  legions: [{ server: 2503, name: "Pancake", side: 0, assists: 0 }, { server: 2504, name: "Teapot", side: 1, assists: 0 }],
  players: [{ name: "Player-A", legion: 0, assists: 0, damage: 5 }, { name: "Player-B", legion: 1, assists: 0, damage: 5 }],
  deaths: { at: [10, 300], x: [1, 2], y: [1, 2], killer: [0, 1], victim: [1, 0], hurt: [1, 0, 50, 1, 1, 50], seen: [0, 0] },
  addons: [0], step: 20, stood: [[0, 0]], people: true, picture: { file: "test.webp", h: 200, w: 200, x: -100, y: -100 },
};
const map = (more) => ({
  pet_map: { maps: [{ key: "a", name: "Test Field", ids: [1], pets: { 7: [[10, 10]] }, image: { file: "a.webp", x: 0, y: 0, w: 100, h: 100 }, zones: [] }] },
  gather_map: { kinds: [], items: [] },
  pet_map_me: { map: 1, at: [10, 10], exact: true },
  pet_map_image: "data:,",
  pet_icon: "data:,",
  pet_tracker: { synced: true, pets: [{ id: 7, name: "Test Pet", genus: "Fera", level: 0, need: 3, found_in: [], tracked: false }] },
  ...more,
});
// An answer let go when told.
const held = (answer) => {
  let go;
  const gate = new Promise((ok) => (go = ok));
  return { answer: () => gate.then(() => answer), go: () => (go(), settled()) };
};

// ---------------------------------------------------------------- all three

await test("inshell.js is each page's first script, and what's for the launcher is for it alone", () => {
  for (const page of PAGES) {
    const scripts = [...read(`${page}.html`).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(scripts[0], "inshell.js", page);
    const css = read(`${page}.css`);
    const block = css.slice(css.indexOf("in the launcher */")).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^in the launcher \*\//, "");
    assert.ok(block.length > 200, page);
    for (const [, selectors] of block.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)) {
      for (const s of selectors.split(",")) assert.match(s.trim(), /^html\.in-shell/, `${page}: ${s}`);
    }
  }
});

await test("their title bars are the launcher's, and the legions are two panes side by side", () => {
  for (const page of PAGES) assert.match(read(`${page}.css`), new RegExp(`html\\.in-shell body\\[data-panel="${page}"\\] #bar \\{ display: none; \\}`), page);
  assert.match(read("legions.css"), /html\.in-shell \.lg-body \{ display: grid; [^}]*grid-template-columns: minmax\(0, 5fr\) minmax\(0, 8fr\)/);
});

await test("legions and battles hear of your server when their window gets the focus", async () => {
  for (const page of ["legions", "battles"]) {
    const p = await open(page, lists());
    p.asked();
    await p.focus();
    assert.deepEqual(p.asked(), [`${page}_setup`], page);
  }
});

await test("Esc in a search with text in it only empties it; again, it goes back", async () => {
  for (const [page, box, app] of [["petmap", "search", map()], ["legions", "filter", lists()], ["battles", "filter", lists()]]) {
    const p = await open(page, app);
    p.$(box).value = "pan";
    p.asked();
    await p.press("Escape", p.$(box));
    assert.equal(p.$(box).value, "", page);
    assert.ok(!p.asked().includes("hide"), page);
    await p.press("Escape", p.$(box));
    assert.ok(p.asked().includes("hide"), page);
  }
});

// ---------------------------------------------------------------- the map

await test("the map asks nothing while it's left, lets its picture go, and has it again when shown", async () => {
  const p = await open("petmap", map());
  assert.ok(p.asked().includes("pet_map_image"));
  assert.ok(p.within("!!picture"));
  await p.turn(false);
  assert.equal(p.within("picture"), null);
  assert.ok(p.closed() > 0);
  await p.tick();
  assert.deepEqual(p.asked(), []);
  await p.turn(true);
  assert.deepEqual(p.asked().sort(), ["pet_map_image", "pet_map_me", "pet_tracker"]);
  assert.ok(p.within("!!picture"));
  await p.tick();
  assert.deepEqual(p.asked().sort(), ["pet_map_me", "pet_tracker"]);
});

await test("a picture of the map that comes after the page was left isn't kept", async () => {
  const late = held(undefined);
  const p = await open("petmap", map({ decode: late.answer }));
  await p.turn(false);
  await late.go();
  assert.equal(p.within("picture"), null);
});

await test("the map: standing still draws nothing, a step does; a glide stops as it's left; where you are is beside the maps", async () => {
  const app = map();
  const p = await open("petmap", app);
  assert.equal(p.$("where").parentElement, p.$("tabs").parentElement);
  assert.ok(p.$("where").parentElement.classes.has("map-top"));
  assert.equal(p.$("where").textContent, "You're in Test Field");
  const draws = p.counted("draw");
  await p.tick();
  assert.equal(draws(), 0);
  app.pet_map_me = { map: 1, at: [12, 10], exact: true };
  await p.tick();
  assert.equal(draws(), 1);
  p.within("glideTo({ ...view, cx: 50 })");
  assert.ok(p.within("glide !== null"));
  await p.turn(false);
  assert.equal(p.within("glide"), null);
});

await test("the map no longer asks for a window's size", () => {
  assert.doesNotMatch(read("petmap.js"), /fit_pet_map/);
});

// ---------------------------------------------------------------- legions

await test("legions reads your server's list once, however it's told it's shown", async () => {
  const p = await open("legions", lists(), { shown: false });
  assert.deepEqual(p.asked(), ["legions_setup"]);
  await p.turn(true);
  await p.focus();
  assert.equal(p.asked().filter((c) => c === "legions_list").length, 1);
});

await test("a link to a legion asks for that server's list and that legion, not your own server's", async () => {
  const app = lists({ waits: true });
  const p = await open("legions", app);
  app.waits = false;
  await p.hears("legions-open", { server: 2507, legion: "Teapot" });
  assert.deepEqual(p.calls.filter(([c]) => /list|members/.test(c)).map(([c, a]) => [c, a.server, a.legion]), [["legions_list", 2507, undefined], ["legions_members", 2507, "Teapot"]]);
});

await test("in the launcher one legion is open at a time, beside the list; in a window of its own as many as you like", async () => {
  for (const [shell, open_] of [[true, ["Teapot"]], [false, ["Pancake", "Teapot"]]]) {
    const p = await open("legions", lists(), { shell });
    await p.within("toggle('Pancake')");
    await p.within("toggle('Teapot')");
    await settled();
    assert.deepEqual(p.within("[...open.keys()]"), open_);
    assert.equal(p.$("list").all.filter((e) => e.classes.has("lg-members")).length, shell ? 0 : 2);
    if (!shell) continue;
    assert.match(p.$("legion").textContent, /Teapot.*8Members/);
    assert.match(p.$("members").textContent, /Player-A/);
  }
});

await test("legions left asks nothing online: another source, lists turned off and on, a list still on its way", async () => {
  const online = (p) => p.asked().filter((c) => c === "legions_list" || c === "legions_members" || c === "legions_servers");
  const app = lists();
  const p = await open("legions", app);
  await p.within("toggle('Pancake')");
  await p.turn(false);
  p.asked();
  app.from = "aion2index";
  await p.hears("legions-source", "aion2index");
  assert.deepEqual(online(p), []);
  await p.turn(true);
  assert.deepEqual(online(p), ["legions_members"]);
  assert.equal(p.within("open.get('Pancake').source"), "aion2index");
  await p.turn(false);
  app.enabled = false;
  await p.hears("legions-changed", false);
  app.enabled = true;
  await p.hears("legions-changed", true);
  assert.deepEqual(online(p), []);
  await p.turn(true);
  assert.equal(p.$("list").all.filter((e) => e.classes.has("lg-legion")).length, 2);

  const late = held(LEGIONS);
  const q = await open("legions", lists({ waits: false, legions_list: late.answer }), { shown: false });
  await q.turn(true);
  q.hears("legions-open", { server: 2504, legion: "Teapot" });
  await settled();
  await q.turn(false);
  await late.go();
  assert.ok(!online(q).includes("legions_members"));
  await q.turn(true);
  assert.deepEqual(q.calls.filter(([c]) => c === "legions_members").map(([, a]) => a.legion), ["Teapot"]);
});

await test("a link to a legion that comes while the page is left is followed when it's shown", async () => {
  const p = await open("legions", lists());
  await p.turn(false);
  p.asked();
  await p.hears("legions-open", { server: 2504, legion: "Teapot" });
  assert.ok(!p.asked().some((c) => /list|members|servers/.test(c)));
  await p.turn(true);
  assert.deepEqual(p.calls.filter(([c]) => /list|members/.test(c)).map(([c, a]) => [c, a.server, a.legion]), [["legions_list", 2504, undefined], ["legions_members", 2504, "Teapot"]]);
});

await test("a legions page let go while it was left comes back where it was", async () => {
  const session = new Map();
  const p = await open("legions", lists(), { session });
  await p.within("show(2504, false)");
  await p.within("toggle('Teapot')");
  await p.turn(false);
  const q = await open("legions", lists(), { session });
  assert.equal(q.within("server"), 2504);
  assert.deepEqual(q.within("[...open.keys()]"), ["Teapot"]);
  assert.equal(q.asked().filter((c) => c === "legions_list").length, 1);
});

// ---------------------------------------------------------------- battles

await test("a battle left while it plays stops, lets its picture go, and is there again when shown", async () => {
  const p = await open("battles", lists({ pet_map_image: "data:," }));
  assert.equal(p.asked().filter((c) => c === "battles_list").length, 1);
  await p.within("showBattle(rows[0], false)");
  await settled();
  p.within("play()");
  assert.equal(p.within("P.on"), true);
  assert.ok(p.within("!!pic"));
  await p.turn(false);
  assert.equal(p.within("P.on || !!pic"), false);
  p.asked();
  // (Its colours changed meanwhile: drawn when it's shown, not before.)
  p.within("drawMap()");
  await settled();
  assert.deepEqual(p.asked(), []);
  await p.turn(true);
  assert.ok(p.within("!!pic && !!B"));
  assert.match(p.$("play").title, /^Play /);
  assert.ok(!p.asked().some((c) => c === "battle_read" || c === "battles_list"));
});

await test("a battle that can't be seen asks for no frames, isn't drawn in new colours, and leaves no tip up", async () => {
  const p = await open("battles", lists({ pet_map_image: "data:," }));
  await p.within("showBattle(rows[0], false)");
  await settled();
  const maps = p.counted("drawMap");
  p.recolour();
  assert.equal(maps(), 1, "seen, it is");
  p.within("play()");
  const frames = p.frames();
  p.within("frame(1000)");
  assert.equal(p.frames(), frames + 1, "playing, one asks for the next");
  p.$("tip").classList.add("on");
  await p.turn(false);
  assert.ok(!p.$("tip").classList.contains("on"));
  // A frame asked for before still comes: the last one, even with the clock running.
  const then = [p.frames(), maps()];
  p.within("P.on = true; frame(2000)");
  p.recolour();
  assert.deepEqual([p.frames(), maps(), p.within("P.on")], [...then, false]);
});

await test("with no server known there's only the picker, and Esc leaves the page", async () => {
  const app = lists();
  const setup = app.battles_setup;
  app.battles_setup = (...a) => ({ ...setup(...a), your_server: null });
  const p = await open("battles", app);
  assert.equal(p.within("picking && !server"), true);
  p.asked();
  await p.press("Escape");
  assert.ok(p.asked().includes("hide"));
});

await test("in the launcher Esc leaves the server picker, then the battle, then the page", async () => {
  const p = await open("battles", lists({ pet_map_image: "data:," }));
  await p.within("showBattle(rows[0], false)");
  p.asked();
  await p.press("Escape");
  assert.equal(p.within("current"), null);
  p.within("picking = true");
  await p.press("Escape");
  assert.equal(p.within("picking"), false);
  assert.ok(!p.asked().includes("hide"));
  await p.press("Escape");
  assert.ok(p.asked().includes("hide"));
  // In a window of its own it closes, as ever.
  const q = await open("battles", lists({ pet_map_image: "data:," }), { shell: false });
  await q.within("showBattle(rows[0], false)");
  await q.press("Escape");
  assert.ok(q.asked().includes("hide"));
  assert.ok(q.within("!!current"));
});

await test("battles turned off and on while it's left asks nothing, and lists them when it's shown", async () => {
  const app = lists();
  const p = await open("battles", app);
  await p.turn(false);
  p.asked();
  app.enabled = false;
  await p.hears("battles-changed", false);
  app.enabled = true;
  await p.hears("battles-changed", true);
  assert.ok(!p.asked().includes("battles_list"));
  await p.turn(true);
  assert.equal(p.asked().filter((c) => c === "battles_list").length, 1);
  assert.equal(p.$("list-view").hidden, false);
});

await test("a battles page let go while it was left opens the battle it was on, and not the list as well", async () => {
  // (A battle under the other side's server: it's read from there again, refreshed there,
  // and going back lists the server it was opened from.)
  const session = new Map();
  const there = () => {
    const app = lists();
    app.battles_list = [{ ...BATTLE_ROW, server: 2504 }];
    return app;
  };
  const p = await open("battles", there(), { session });
  await p.within("showBattle(rows[0], false)");
  await p.turn(false);
  const q = await open("battles", there(), { session });
  assert.equal(q.within("current && current.key"), "siege");
  assert.deepEqual(q.calls.filter(([c]) => c === "battle_read").map(([, a]) => a.server), [2504]);
  assert.deepEqual(q.asked().filter((c) => c === "battle_read" || c === "battles_list"), ["battle_read"]);
  q.$("again").click();
  await q.within("backToList()");
  assert.deepEqual(q.calls.filter(([c]) => c === "battle_read" || c === "battles_list").map(([c, a]) => [c, a.server]), [["battle_read", 2504], ["battles_list", 2503]]);
});

await test("a battle whose address is under the other side's server is read, and opened at the site, from there", async () => {
  // (kisk.app lists a server's battles with each one's address under its first side's
  // server. Asked at the list's own server instead, there is no such battle.)
  const app = lists();
  app.battles_list = [{ ...BATTLE_ROW, server: 2504 }, BATTLE_ROW];
  const p = await open("battles", app);
  assert.equal(p.within("server"), 2503);
  await p.within("showBattle(rows[0], false)");
  p.$("site").click();
  await p.within("showBattle(rows[1], false)");
  p.$("site").click();
  await p.within("backToList()");
  p.$("site").click();
  assert.deepEqual(p.calls.filter(([c]) => c === "battle_read").map(([, a]) => [a.server, a.key]), [[2504, "siege"], [2503, "siege"]]);
  assert.deepEqual(p.calls.filter(([c]) => c === "open_kisk_battle").map(([, a]) => [a.server, a.key]), [[2504, "siege"], [2503, "siege"], [2503, null]]);
});

await test("legions: the focus coming back draws nothing again unless something changed, and the click it came with counts", async () => {
  const app = lists();
  const p = await open("legions", app);
  const drawn = () => ["list", "crumbs", "source", "cols"].map((id) => p.$(id).drawn || 0).join();
  const before = drawn();
  await p.turn(true);
  assert.equal(drawn(), before);
  app.from = "aion2index";
  await p.turn(true);
  assert.notEqual(drawn(), before);
});

await test("legions: a link to a legion that isn't listed doesn't leave another's members beside it", async () => {
  const p = await open("legions", lists());
  await p.hears("legions-open", { server: 2503, legion: "Pancake" });
  assert.deepEqual(p.within("[...open.keys()]"), ["Pancake"]);
  await p.hears("legions-open", { server: 2503, legion: "Not There" });
  assert.deepEqual(p.within("[...open.keys()]"), []);
  assert.match(p.$("list").textContent, /Not There isn't in kisk/);
  assert.match(p.$("legion").textContent, /^Pick a legion/);
  assert.doesNotMatch(p.$("members").textContent, /Player-A/);
});

await test("the map: the same pets read again draw nothing; the map picked is there again when the page is made again", async () => {
  const app = map();
  app.pet_map = { maps: ["a", "b"].map((key, i) => ({ ...map().pet_map.maps[0], key, name: `Test Field ${key}`, ids: [i + 1] })) };
  const session = new Map();
  const p = await open("petmap", app, { session });
  const before = p.$("pets").drawn;
  await p.tick();
  assert.equal(p.$("pets").drawn, before);
  app.pet_tracker = { synced: true, pets: [{ ...map().pet_tracker.pets[0], level: 1 }] };
  await p.tick();
  assert.ok(p.$("pets").drawn > before);
  assert.equal(p.within("current().key"), "a", "the one you're on");
  p.$("tabs").children[1].click();
  await settled();
  const again = await open("petmap", app, { session });
  assert.equal(again.within("current().key"), "b");
});

console.log(`${passed} passed`);
