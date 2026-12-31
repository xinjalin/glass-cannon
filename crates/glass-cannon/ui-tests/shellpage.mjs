// For the launcher's tests (shell.test.mjs, themespage.test.mjs; wholepages.test.mjs for its page alone): ui/shell.html with its own
// scripts, run around just enough of a page, a stand-in for the scene's engine, and one for
// the app that turns pages, waits and asks as src/shell.rs does.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
export const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
// (The real list of scenes, by the engine's own file, which draws nothing here.)
export const SCENES = createRequire(import.meta.url)(decodeURIComponent(new URL("scene.js", ui).pathname.replace(/^\/(\w:)/, "$1"))).list();

// ---------------------------------------------------------------- just enough of a page

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const VOID = new Set(["input", "img", "br", "meta", "link"]);

// One part of a selector: a tag, #id, .class, [name], [name="value"], :disabled, :not(…).
function fits(n, part) {
  for (const m of part.matchAll(/:not\(([^)]*)\)|:disabled|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]|([\w-]+)/g)) {
    const [all, not, id, cls, attr, value, tag] = m;
    if (not !== undefined ? fits(n, not) : all === ":disabled" ? !n.disabled : id ? n.id !== id : cls ? !n.classList.contains(cls) : attr ? n.getAttribute(attr) === null || (value !== undefined && n.getAttribute(attr) !== value) : tag && n.tag !== tag) return false;
  }
  return true;
}
function matches(n, selector) {
  return selector.split(",").some((one) => {
    const parts = one.trim().split(/\s+/);
    if (!fits(n, parts.pop())) return false;
    let at = n.parentElement;
    while (parts.length && at) {
      if (fits(at, parts.at(-1))) parts.pop();
      at = at.parentElement;
    }
    return !parts.length;
  });
}

export class Node {
  constructor(tag, doc) {
    this.tag = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.attrs = {};
    this.kids = [];
    this.parentElement = null;
    this.on = {};
    this.tabIndex = 0;
    this.value = "";
    this.checked = false;
    this.open = false;
    this.props = {};
    this.style = { setProperty: (k, v) => (this.props[k] = v) };
    this.offsetWidth = 100;
    this.clientWidth = 1028;
    this.dataset = new Proxy({}, {
      get: (_, k) => this.getAttribute(`data-${kebab(String(k))}`) ?? undefined,
      set: (_, k, v) => (this.setAttribute(`data-${kebab(k)}`, v), true),
      deleteProperty: (_, k) => (this.removeAttribute(`data-${kebab(k)}`), true),
    });
    // Every class it was given, in order (a page's panels coming in again).
    this.given = [];
    const has = () => this.className.split(" ").filter(Boolean);
    this.classList = {
      contains: (c) => has().includes(c),
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, force) => {
        const on = force === undefined ? !has().includes(c) : !!force;
        if (on && !has().includes(c)) this.given.push(c);
        this.className = (on ? [...new Set([...has(), c])] : has().filter((x) => x !== c)).join(" ");
        return on;
      },
    };
    // A frame's window, kept through what it loads.
    if (this.tag === "iframe") this.contentWindow = { frameElement: this, closed: false, given: 0, focus: () => ((this.contentWindow.given += 1), (doc.activeElement = this)) };
  }
  get id() { return this.attrs.id || ""; }
  set id(v) { this.attrs.id = v; }
  get className() { return this.attrs.class || ""; }
  set className(v) { this.attrs.class = v; }
  get title() { return this.attrs.title || ""; }
  set title(v) { this.attrs.title = String(v); }
  get src() { return this.attrs.src || ""; }
  set src(v) { this.attrs.src = String(v); }
  get hidden() { return "hidden" in this.attrs; }
  set hidden(v) { if (v) this.attrs.hidden = ""; else delete this.attrs.hidden; }
  get disabled() { return "disabled" in this.attrs; }
  set disabled(v) { if (v) this.attrs.disabled = ""; else delete this.attrs.disabled; }
  get children() { return this.kids.filter((k) => typeof k !== "string"); }
  get firstChild() { return this.kids[0] || null; }
  get lastElementChild() { return this.children.at(-1) || null; }
  get isConnected() { return this === this.doc.documentElement || (!!this.parentElement && this.parentElement.isConnected); }
  get textContent() { return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(""); }
  set textContent(v) { this.replaceChildren(String(v)); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...kids) {
    for (const k of kids) {
      if (typeof k !== "string") k.parentElement = this;
      this.kids.push(k);
    }
  }
  insertBefore(n, before) {
    n.parentElement = this;
    this.kids.splice(this.kids.indexOf(before), 0, n);
  }
  replaceChildren(...kids) {
    for (const k of this.children) k.parentElement = null;
    this.kids = [];
    this.append(...kids);
  }
  remove() {
    if (this.parentElement) this.parentElement.kids = this.parentElement.kids.filter((k) => k !== this);
    this.parentElement = null;
    if (this.contentWindow) this.contentWindow.frameElement = null;
    if (this.contains(this.doc.activeElement)) this.doc.activeElement = this.doc.body;
  }
  contains(n) { return n === this || this.children.some((k) => k.contains(n)); }
  closest(selector) { return matches(this, selector) ? this : this.parentElement && this.parentElement.closest(selector); }
  querySelectorAll(selector) { return this.all().filter((n) => matches(n, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  focus() { this.doc.activeElement = this; }
  blur() {
    if (this.doc.activeElement !== this) return;
    this.doc.activeElement = this.doc.body;
    this.fire("blur");
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  click() { if (!this.disabled) this.fire("click"); }
  addEventListener(type, fn) { (this.on[type] = this.on[type] || []).push(fn); }
  // (Up through what it's in, as clicks and keys go.)
  fire(type, more = {}) {
    const e = { type, target: this, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...more };
    for (let n = this; n; n = ["click", "keydown"].includes(type) ? n.parentElement : null) for (const fn of n.on[type] || []) fn(e);
    if (type === "keydown") for (const fn of this.doc.on.keydown || []) fn(e);
    return e;
  }
  getContext() { return { createImageData: (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }), putImageData() {}, drawImage() {} }; }
  getBoundingClientRect() { return { width: 100, height: 76 }; }
  all() { return this.children.flatMap((k) => [k, ...k.all()]); }
}

// (`Kind`: what its elements are made as, where a page needs more of them.)
export function parse(html, doc, Kind = Node) {
  const inside = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  const root = new Kind("html", doc);
  const stack = [root];
  for (const m of inside.matchAll(/<(\/?)([a-zA-Z0-9]+)((?:[^>"]|"[^"]*")*)>|([^<]+)/g)) {
    const top = stack.at(-1);
    if (m[4] !== undefined) {
      if (m[4].trim()) top.append(m[4].replace(/\s+/g, " ").replace(/&amp;/g, "&"));
    } else if (m[1]) stack.pop();
    else {
      const n = new Kind(m[2], doc);
      for (const a of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) n.setAttribute(a[1], (a[2] ?? "").replace(/&amp;/g, "&"));
      top.append(n);
      if (!VOID.has(n.tag) && !m[3].trim().endsWith("/")) stack.push(n);
    }
  }
  return root;
}

// ---------------------------------------------------------------- the app, made up

export const LAUNCHER = () => ({
  version: "0.0.0", status: { phase: "capturing", message: "capturing on Test adapter", dropped: 0, overlapping: 0 }, ping_ms: 38, game: true,
  overlay_on: true, overlay_showing: true, arranging: false, step_aside: "", hidden: false, hide_keys: "Alt+KeyE", on_top: false, widgets: 4,
  fight: { live: false, target: "Test Golem", boss: true, duration_s: 222, my_dps: 58300, total_dps: 312400, players: 4, end: "kill" }, fights: 12,
});
export const APPEARANCE = () => ({ theme: "night", font: "", font_size: 14, class_palette: {}, text_color: "theme", text_opacity: 100, text_edge: "theme", edge_color: "#000000", background_color: "theme", accent_color: "theme", number_color: "theme", line_color: "theme", fill_color: "theme", ok_color: "theme", warn_color: "theme", bad_color: "theme", hp_color: "theme", mp_color: "theme", line_strength: "normal", color_amount: "themed", ornaments: "regalia", backdrop: "tinted", opacity: 60 });
const OWN = ["home", "widgets", "themes"];
// The pages in frames, in the menu's order.
export const FRAMED = ["analysis", "history", "attempts", "bosscasts", "inspect", "arcana", "collection", "checklist", "petmap", "legions", "battles", "market", "blackmarket", "settings"];
const KEPT = 2;

export const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};

// (`answers`: what the app says to commands it doesn't know below, each a function.)
export async function launcher({ answers = {}, reduced = false, scene = true, refuse = {}, meanwhile = null, page = "home", look = null, up = false, release = null } = {}) {
  const doc = {
    on: {}, activeElement: null, focused: true,
    hasFocus: () => doc.focused,
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new Node(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] = doc.on[type] || []).push(fn),
  };
  const root = parse(read("shell.html"), doc);
  doc.documentElement = root;
  doc.body = doc.activeElement = new Node("body", doc);
  doc.head = new Node("head", doc);
  const p = {
    root, doc, $: doc.getElementById, calls: [], window: [], state: LAUNCHER(), release, look, appearance: APPEARANCE(), widgets: ["meter", "target"], fading: ["meter"],
    engine: null, stats: { fps: 30, frames: 0, drawMsAvg: 0.5, drawMsMax: 1, running: true, webgl: true }, stored: {}, session: {}, target: null, sounds: [], observers: [],
  };

  // ---- what src/shell.rs keeps, and does with it
  const app = { up, focused: up, maximized: false, on_top: false, menu_shut: false, page, trail: [], frames: [], loads: 0, ready: new Set(), waiting: {}, told: "" };
  p.app = app;
  const heard = {};
  // (`to`: to one window alone, by its label. As Tauri has it, that's heard by who listens as
  // that window, and by who listens as none in particular.)
  p.listeners = [];
  p.emit = async (name, payload, to) => {
    for (const fn of [...(heard[name] || [])]) {
      const as = (p.listeners.find((l) => l.fn === fn) || {}).target;
      if (!to || !as || as === to) fn({ event: name, payload: payload === undefined ? null : JSON.parse(JSON.stringify(payload)) });
    }
    await flush();
  };
  p.listen = async (name, fn, options) => {
    p.listeners.push({ name, fn, target: options && options.target });
    (heard[name] = heard[name] || []).push(fn);
    return () => (heard[name] = heard[name].filter((f) => f !== fn));
  };
  const settle = () => {
    if (!OWN.includes(app.page)) {
      const at = app.frames.findIndex((f) => f.page === app.page);
      app.frames.push(at >= 0 ? app.frames.splice(at, 1)[0] : { page: app.page, load: ++app.loads });
    }
    while (app.frames.length > KEPT + (OWN.includes(app.page) ? 0 : 1)) app.ready.delete(app.frames.shift().page);
  };
  const stands = () => ({ showing: app.up, focused: app.up && app.focused, maximized: app.maximized, on_top: app.on_top, menu_shut: app.menu_shut, page: app.page, back: app.trail.length > 0, frames: app.frames.map((f) => ({ ...f })), out: FRAMED.filter((name) => outs.has(`pop-${name}`)), inspects: [...outs.values()].filter((o) => o.slot).length });
  p.tell = async (change = {}) => {
    Object.assign(app, change);
    const now = JSON.stringify(stands());
    if (now !== app.told) {
      app.told = now;
      await p.emit("shell-state", JSON.parse(now), "launcher");
    }
    if (app.up && app.ready.has(app.page)) {
      const words = app.waiting[app.page] || [];
      delete app.waiting[app.page];
      for (const [event, payload] of words) await p.emit(event, payload, "launcher");
    }
  };

  // ---- and src/popout.rs: the windows pages are in by themselves, by their labels
  const outs = (p.outs = new Map());
  let windows = 1_000_000;
  const deliver = async (label) => {
    const o = outs.get(label);
    if (o && o.ready && o.state.showing) for (const [event, payload] of o.words.splice(0)) await p.emit(event, payload, label);
  };
  // How one stands: told to it alone.
  p.stand = async (label, change) => {
    await p.emit("popout-state", Object.assign(outs.get(label).state, change), label);
    await deliver(label);
  };
  // Brought to the front, with a word for its page or without.
  const forward = (label, word) => {
    const o = outs.get(label);
    o.forwarded += 1;
    if (word) o.words = [word];
    return deliver(label);
  };
  const claim = (name, slot, carried, words, who = null) => outs.set(slot ? `pop-${name}-${slot}` : `pop-${name}`, {
    page: name, slot, load: ++windows, carried, words, who, ready: false, forwarded: 0, state: { showing: false, focused: false, maximized: false, on_top: app.on_top },
  });
  const inspectIn = (who, carried = {}) => {
    const mine = [...outs].filter(([, o]) => o.slot);
    const has = who && mine.find(([, o]) => o.who && o.who.name === who.name && o.who.server === who.server);
    if (has) return forward(has[0]);
    const slot = [1, 2, 3, 4, 5, 6].find((n) => !outs.has(`pop-inspect-${n}`));
    if (!slot) throw "six Inspect windows are open: close one first";
    claim("inspect", slot, carried, who ? [["inspect-select", { ...who }]] : [], who || p.target);
    return p.tell();
  };
  const goneBack = async (label, carried, show) => {
    const o = outs.get(label);
    if (!o) return;
    outs.delete(label);
    if (o.slot && !show) return p.tell();
    if (o.slot) {
      p.target = o.who;
      app.frames = app.frames.filter((f) => f.page !== "inspect");
      app.ready.delete("inspect");
    }
    if (o.words.length) app.waiting[o.page] = o.words;
    if (Object.keys(carried).length) await p.emit("page-carried", { page: o.page, keys: carried }, "launcher");
    return show ? p.open(o.page) : p.tell();
  };

  // `open`: a link with something to show.
  p.open = (to, word) => {
    if (outs.has(`pop-${to}`)) return forward(`pop-${to}`, word);
    if (app.page !== to) app.trail.push(app.page);
    app.page = to;
    settle();
    if (word) app.waiting[to] = [word];
    return p.tell({ up: true });
  };
  const COMMANDS = {
    shell_state() {
      // (Loaded again, the page has none of the frames there were; at the start they stand.)
      if (OWN.some((name) => app.ready.has(name))) {
        app.frames = [];
        app.ready.clear();
      }
      settle();
      app.told = JSON.stringify(stands());
      if (meanwhile) for (const fn of heard["shell-state"]) fn({ payload: { ...stands(), ...meanwhile } });
      return stands();
    },
    visit_page: ({ page: to }) => { if (to !== app.page) return p.open(to); },
    page_back() {
      if (!app.trail.length) return;
      app.page = app.trail.pop();
      settle();
      return p.tell();
    },
    pop_out({ page: name, carried }) {
      if (OWN.includes(name)) throw "that page stays in the launcher";
      if (name === "inspect") return inspectIn(null, carried);
      if (outs.has(`pop-${name}`)) return forward(`pop-${name}`);
      claim(name, 0, carried, app.waiting[name] || []);
      delete app.waiting[name];
      app.frames = app.frames.filter((f) => f.page !== name);
      app.ready.delete(name);
      app.trail = app.trail.filter((step) => step !== name);
      if (app.page === name) app.page = app.trail.pop() || "home";
      settle();
      return p.tell();
    },
    put_page_back: ({ page: name }) => { if (outs.has(`pop-${name}`)) return p.emit("popout-closing", { show: true }, `pop-${name}`); },
    popout_state(_, from) {
      const o = outs.get(from);
      const start = { page: o.page, name: p.menu(o.page).textContent.trim(), slot: o.slot, load: o.load, carried: o.carried, state: { ...o.state } };
      o.carried = {};
      return start;
    },
    popout_drawn: (_, from) => p.stand(from, { showing: true, focused: true }),
    put_back: ({ carried, show }, from) => goneBack(from, carried, show),
    open_settings: ({ tab }) => p.open("settings", ["settings-tab", tab]),
    open_inspect({ name, server, hint, window: own }) {
      if (own) return inspectIn({ name, server, hint });
      p.target = { name, server };
      return p.open("inspect", ["inspect-select", { name, server, hint }]);
    },
    page_ready({ page: name, load }, from) {
      if (from !== "launcher") {
        const o = outs.get(from);
        if (o && o.page === name && o.load === load) o.ready = true;
        return deliver(from);
      }
      if (!OWN.includes(name) && !app.frames.some((f) => f.page === name && f.load === load)) return;
      app.ready.add(name);
      return p.tell();
    },
    set_launcher_menu: ({ shut }) => p.tell({ menu_shut: shut }),
    set_launcher_on_top: ({ on }) => p.tell({ on_top: on }),
    launcher_state: () => p.state,
    update_release: () => p.release,
    launcher_look: () => p.look,
    set_launcher_look: ({ look: l }) => void (p.look = l),
    appearance: () => p.appearance,
    widgets_shown: () => p.widgets,
    widgets_fading: () => p.fading,
    settings_status: () => ({ hide_after_s: 10, meter_hide_after_s: null, appearance: p.appearance }),
    set_widget_glass({ name, glass }) {
      const { [name]: _, ...rest } = p.appearance.glass || {};
      p.appearance = { ...p.appearance, glass: glass ? { ...rest, [name]: glass } : rest };
      return p.emit("appearance", p.appearance).then(() => p.appearance);
    },
    toggle_widget: ({ name }) => p.emit("hud-widgets", (p.widgets = p.widgets.includes(name) ? p.widgets.filter((w) => w !== name) : [...p.widgets, name])),
    toggle_widget_fade: ({ name }) => p.emit("hud-fading", (p.fading = p.fading.includes(name) ? p.fading.filter((w) => w !== name) : [...p.fading, name])),
    ...answers,
  };

  // What a window has to ask the app with (Tauri tells the app which it was), noted in `calls`.
  p.asks = (from, calls) => async (cmd, args) => {
    calls.push(args === undefined ? [cmd] : [cmd, JSON.parse(JSON.stringify(args))]);
    if (cmd in refuse) throw refuse[cmd];
    const answer = COMMANDS[cmd] && (await COMMANDS[cmd](args || {}, from));
    return answer === undefined ? null : JSON.parse(JSON.stringify(answer));
  };

  // ---- the page's surroundings
  const timers = new Map();
  let ids = 0;
  let clock = 1_000_000;
  const ran = (name) => (...args) => (p.window.push([name, ...args]), Promise.resolve());
  const reducedQuery = { matches: reduced, addEventListener: (_, fn) => (reducedQuery.changed = fn) };
  const windowOn = {};
  const context = {
    console, document: doc, URLSearchParams,
    Date: { now: () => clock },
    setInterval: (fn, ms) => (timers.set(++ids, { fn, ms, at: clock + ms }), ids),
    setTimeout: (fn, ms) => (timers.set(++ids, { fn, once: true, at: clock + ms }), ids),
    clearInterval: (id) => timers.delete(id),
    clearTimeout: (id) => timers.delete(id),
    ResizeObserver: class { constructor(fn) { p.observers.push(fn); } observe() {} },
    Audio: class { constructor(src) { p.sounds.push(src); } play() { return Promise.resolve(); } },
    localStorage: { getItem: (k) => p.stored[k] ?? null, setItem: (k, v) => (p.stored[k] = String(v)) },
    sessionStorage: { getItem: (k) => p.session[k] ?? null, setItem: (k, v) => (p.session[k] = String(v)), removeItem: (k) => delete p.session[k] },
    __TAURI__: {
      core: {
        invoke: p.asks("launcher", p.calls),
      },
      window: { getCurrentWindow: () => ({ label: "launcher", minimize: ran("minimize"), toggleMaximize: ran("toggleMaximize"), startResizeDragging: ran("startResizeDragging"), close: ran("close"), hide: ran("hide"), setAlwaysOnTop: ran("setAlwaysOnTop") }) },
      event: { listen: p.listen },
    },
    devicePixelRatio: 1, innerWidth: 1280, innerHeight: 780,
    matchMedia: () => reducedQuery,
    addEventListener: (type, fn) => (windowOn[type] = windowOn[type] || []).push(fn),
  };
  if (scene) {
    context.GCScene = {
      list: () => JSON.parse(JSON.stringify(SCENES)),
      create(canvas, options) {
        assert.equal(p.engine, null, "one engine");
        // (The real one draws nothing on a canvas that isn't laid out, and tries again at the
        // next change only.)
        const laidOut = () => !p.$("win").classList.contains("match");
        const e = (p.engine = { canvas, options: JSON.parse(JSON.stringify(options)), drawn: laidOut(), sets: 0, resting: null, resized: 0, previews: [] });
        return {
          set(o) { e.sets += 1; e.drawn = laidOut(); Object.assign(e.options, JSON.parse(JSON.stringify(o))); },
          resize: () => (e.resized += 1),
          rest: (on) => (e.resting = on),
          accents: () => ({ eclipse: { acc: "#b8a8ff", acc2: "#ffb072" }, flare: { acc: "#ff9a45", acc2: "#fff0dc" } })[e.options.scene] || { acc: "#ee679a", acc2: "#dca4ba" },
          previews: (list) => (e.previews = list),
          feeds: () => p.stats.webgl && !e.resting && e.options.scene === "pond" && e.options.motion !== "still",
          feed: (part) => (e.fed = [...(e.fed || []), JSON.parse(JSON.stringify(part))]).length,
          stats: () => p.stats,
          destroy() {},
        };
      },
    };
  }
  context.window = context;
  vm.createContext(context);
  // The scripts shell.html names, in its order. (The scene's is the stand-in's.)
  for (const [, f] of read("shell.html").matchAll(/<script src="([^"]+)"/g)) {
    if (f !== "scene.js") vm.runInContext(read(f), context, { filename: f });
  }
  for (const fn of doc.on.DOMContentLoaded || []) fn();
  await flush();

  return Object.assign(p, {
    context, windowOn, reducedQuery, timers, heard,
    shell: context.GCShell,
    // (`const Skin` of a script is there for the others by name, not on the window.)
    skin: vm.runInContext("Skin", context),
    async click(n) {
      n = typeof n === "string" ? p.$(n) : n;
      assert.ok(!n.disabled, "clicked a disabled button");
      n.focus();
      n.fire("click");
      await flush();
    },
    async key(n, key, more) {
      const e = (n || doc.activeElement).fire("keydown", { key, ...more });
      await flush();
      return e;
    },
    menu: (name) => p.$("menu").querySelector(`[data-page="${name}"]`),
    go: (name) => p.click(p.menu(name)),
    // The frames there are, by page (a widget's settings aren't one).
    framed: () => root.querySelectorAll(".framed iframe").map((f) => f.src.replace(".html", "")),
    frame: (name) => p.$(`page-${name}`).querySelector("iframe"),
    // A frame's page joins and reports ready, as ui/inshell.js has it; what it's told.
    async load(frame) {
      const got = { told: [], dressed: [] };
      Object.assign(got, p.shell.join(frame.contentWindow, (on, came) => got.told.push([on, came]), (a) => got.dressed.push(a)));
      p.shell.ready(frame.contentWindow, null);
      await flush();
      return got;
    },
    async wait(ms) {
      for (const end = clock + ms; ; ) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) { clock = end; return; }
        clock = next[1].at;
        if (next[1].once) timers.delete(next[0]);
        else next[1].at += next[1].ms;
        next[1].fn();
        await flush();
      }
    },
    asked: () => p.calls.splice(0).map(([c]) => c),
    sent: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
  });
}

export async function run(tests) {
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    try {
      await test();
      console.log(`ok   ${name}`);
    } catch (e) {
      failed += 1;
      console.log(`FAIL ${name}\n${e.stack}`);
    }
  }
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
}
