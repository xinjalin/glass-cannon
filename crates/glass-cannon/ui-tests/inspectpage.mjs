// For inspectsteps.test.mjs: the inspect page whole (its elements and every script of its own,
// inshell.js too) in the frame the launcher, or a window of the page's own, has for it, with
// theirs run as they are (shellpage.mjs, popoutpage.mjs). So a step taken in the page goes
// through all of them. Made-up characters only.
//
//   const p = await launcher({ up: true });
//   await p.go("inspect");
//   const i = await inspect(p, world());

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read } from "./shellpage.mjs";

class PageNode extends Node {
  get parentNode() { return this.parentElement; }
  get type() { return this.attrs.type || ""; }
  set type(v) { this.attrs.type = String(v); }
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
}

export const ME = { name: "Myrrine", server: 2503 };
export const ALT = { name: "Kaelvar", server: 2504 };
const same = (a, b) => !!a && !!b && a.server === b.server && a.name.toLowerCase() === b.name.toLowerCase();

const WHO = (name, server) => ({
  key: `key-${name}`, name, server, server_name: "Testholm", region: "Test", class: "Chanter", level: 45, race: "Asmodians", legion: "", title: "", title_grade: "",
  fetched_ms: 1_796_900_400_000, combat_power: 9000, gear_score: 3000, portrait: null, stats: [], titles: { owned: 0, total: 0, worn: [] }, boards: [], pet: null, wings: null, skills: [], unlearned: [],
  gear: [{ slot: 1, id: 1, group: "weapons", label: "weapon", name: "Test Blade", grade: "Unique", enchant: 0, exceed: 0, icon: "" }],
});

// The app's part, as src/inspect.rs has it: who you are (`you`), the switches, and whom each
// window's page is on. `down`: every lookup fails; `slow`: they're answered at `late()` only.
export function world(more = {}) {
  const w = { you: ME, own: false, enabled: true, search: true, down: false, server: 2503, slow: false, held: [], party: [{ name: "Seliane", server: 2503 }], favourites: [{ name: "Brannoc", server: 2503 }], on: {}, looks: [], lists: [], ...more };
  const opensOn = (at) => {
    if (!w.own || !w.enabled || !w.you) return null;
    const on = w.on[at];
    return !on || (at === "launcher" && on.yours && !same(on.who, w.you)) ? w.you : null;
  };
  w.late = async () => {
    w.slow = false;
    for (const ok of w.held.splice(0)) ok();
    await flush();
  };
  w.answers = {
    inspect_setup: (_, at) => ({
      enabled: w.enabled, search: w.search, legions: true, party: w.party, favourites: w.favourites, your_server: w.server, classes: ["Gladiator", "Chanter"],
      target: w.on[at] ? w.on[at].who : null, you: w.you, own: w.own, opens_on: opensOn(at),
      servers: [{ id: 2503, name: "Testholm", region: "Test", side: "Asmodian" }, { id: 2504, name: "Testmere", region: "Test", side: "Asmodian" }],
      grades: { available: false, mode: "pve", modes: ["pve", "pvp", "all"], system: "kisk", systems: ["kisk", "aion2index"], letters: [[0, "D"]], taken: "" },
    }),
    inspect_lookup: ({ name, server, shown }, at) => {
      if (!w.enabled) throw "character lookups are off (settings → general)";
      if (shown) {
        w.looks.push(name);
        w.on[at] = { who: { name, server }, yours: same(w.you, { name, server }) || !!(w.on[at] && w.on[at].yours && same(w.on[at].who, { name, server })) };
      }
      if (!w.down) return WHO(name, server);
      if (shown) delete w.on[at];
      throw "couldn't reach the character index";
    },
    inspect_stepped: ({ who }, at) => {
      if (who) w.on[at] = { who, yours: same(w.you, who) };
      else delete w.on[at];
    },
    inspect_piece: ({ slot }) => ({ slot, level: 1, category: "", soul_bind: "100", max_enchant: 15, max_exceed: 5, rerolls: 0, grade: null, plan: null, ideal: null, stone_slots: 0, theostone_slots: 0, main: [], lines: [], skills: [], stones: [], theostones: [], set: null }),
    find_ranked: ({ server, class: c, page }) => {
      w.lists.push(`${server} ${c || "all"} ${page}`);
      return { rows: [0, 1, 2].map((i) => ({ rank: i + 1 + (page - 1) * 50, name: `Ranked${"ABC"[i]}${page}`, class: c || "Chanter", level: 45, gear_score: 3000 + i * 10, combat_power: 9000 - i, updated: "9 minutes ago" })), total: 200, page, more: page < 3 };
    },
  };
  return w;
}

// The page in its frame, loaded. `host`: the launcher (shellpage.mjs) or its own window
// (popoutpage.mjs); `at`: that window's label.
export async function inspect(host, w, { frame = host.frame("inspect"), at = host.label || "launcher" } = {}) {
  const win = frame.contentWindow;
  const bus = () => ({ first: {}, then: {} });
  const listens = (b) => (type, fn, how) => ((how === true || (how && how.capture) ? b.first : b.then)[type] ||= []).push(fn);
  const [onDoc, onWin] = [bus(), bus()];
  const tell = (b, e) => [...(b.first[e.type] || []), ...(b.then[e.type] || [])].forEach((fn) => fn(e));
  const doc = { on: onDoc.then, activeElement: null, hasFocus: () => true };
  const root = parse(read("inspect.html"), doc, PageNode);
  const byId = (id) => root.all().find((n) => n.id === id) || null;
  Object.assign(doc, {
    documentElement: root, body: new PageNode("body", doc), head: new PageNode("head", doc),
    getElementById: byId, createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: listens(onDoc), dispatchEvent: (e) => tell(onDoc, e),
    removeEventListener: (type, fn) => (onDoc.then[type] = (onDoc.then[type] || []).filter((f) => f !== fn)),
  });
  doc.activeElement = doc.body;
  root.scrollIntoView = () => {};
  const stores = (m) => ({ getItem: (k) => m[k] ?? null, setItem: (k, v) => (m[k] = String(v)), removeItem: (k) => delete m[k] });
  const app = host.context.__TAURI__;
  // The page's own questions; the launcher's go to the stand-in for the app, as ever.
  const shells = (host.shells ||= app.core.invoke);
  const calls = [];
  app.core.invoke = async (cmd, args) => {
    const answer = w.answers[cmd];
    if (!answer) return shells(cmd, args);
    calls.push([cmd, args]);
    const got = await answer(args || {}, at);
    if (cmd === "inspect_lookup" && w.slow) await new Promise((ok) => w.held.push(ok));
    // (Someone it's about to be told of is left to that.)
    if (cmd === "inspect_setup" && host.app && (host.app.waiting.inspect || []).length) got.target = got.opens_on = null;
    return got === undefined ? null : structuredClone(got);
  };
  Object.assign(win, {
    console, document: doc, location: { pathname: "/inspect.html", search: "" }, parent: host.context, structuredClone, queueMicrotask,
    localStorage: stores((host.local ||= {})), sessionStorage: stores(host.session),
    Event: class { constructor(type) { this.type = type; } },
    Option: function (text, value) { const n = new PageNode("option", doc); n.append(text); n.value = value; return n; },
    setInterval: () => 1, clearInterval() {}, clearTimeout() {}, setTimeout: (fn, ms = 0) => (ms ? 0 : setImmediate(fn)),
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: true, addEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }),
    applyAppearance() {}, addEventListener: listens(onWin), dispatchEvent: (e) => tell(onWin, e),
  });
  vm.createContext(win);
  // (Its scripts know it by this, and the launcher tells its frames apart by it.)
  win.window = frame.contentWindow = vm.runInContext("globalThis", win);
  for (const [, f] of read("inspect.html").matchAll(/<script src="([^"]+)"/g)) {
    if (!["theme.js", "eager.js"].includes(f)) vm.runInContext(read(f), win, { filename: f });
  }
  await flush();
  tell(onWin, { type: "load" });
  await flush();
  const i = {
    win, doc, root, $: byId, calls,
    has: (code) => vm.runInContext(code, win),
    text: (id) => byId(id).textContent,
    find: (s) => root.querySelector(s),
    // Whom it shows, or its list, or what it says with nobody.
    at: () => (!byId("finder").hidden ? `list ${byId("fd-what").textContent}` : !byId("empty").hidden ? byId("empty").querySelector("b").textContent : byId("who").querySelector(".in-name").textContent),
    async click(n) {
      n = typeof n === "string" ? root.querySelector(n) : n;
      assert.ok(n && !n.disabled && !n.hidden, "something to click");
      n.focus();
      n.fire("click", { stopPropagation() {} });
      await flush();
    },
    // A name typed and looked up.
    async search(name, server = 2503) {
      byId("name").value = name;
      byId("server").value = String(server);
      byId("search").fire("submit");
      await flush();
    },
    // Esc in the page, where the keys are: the window first, then in to it and out again.
    async esc(target = doc.activeElement) {
      let on = true;
      const e = { type: "keydown", key: "Escape", repeat: false, target, defaultPrevented: false, preventDefault: () => (e.defaultPrevented = true), stopPropagation: () => (on = false), stopImmediatePropagation: () => (on = false) };
      for (const fns of [onWin.first, onDoc.first, onDoc.then, onWin.then]) for (const fn of fns.keydown || []) if (on) fn(e);
      await flush();
    },
    async focus() {
      tell(onWin, { type: "focus" });
      await flush();
    },
  };
  return i;
}
