// A page in a window of its own (ui/popout.html with popout.js), run beside the launcher around
// one stand-in for the app (shellpage.mjs, popoutpage.mjs), and what opens an Inspect there
// (eager.js): node crates/glass-cannon/ui-tests/popout.test.mjs (exits non-zero on a failure).
//
// What it holds it to: what the window asks and in which order, and that it says it's drawn
// whatever goes wrong before; one frame, no scene and no clock; the launcher's own colours; the
// page told when it's seen and left; that it goes back one way with its place, once; and that
// each Inspect window hears what's for it and nothing of another's.

import { createRequire } from "node:module";
import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, FRAMED, SCENES, flush, launcher, read, run } from "./shellpage.mjs";
import { popout } from "./popoutpage.mjs";

const { parts } = createRequire(import.meta.url)("../ui/scene.js");

// The launcher on this page, and the page popped out of it by the strip's button.
async function out(name = "history", how = {}) {
  const p = await launcher({ up: true, ...how });
  await p.go(name);
  await p.click("pop");
  return p;
}
const WHO = (name, server = 1301) => ({ name, server, hint: null });
// Someone in an Inspect window of their own, from anywhere in the app.
const inspect = async (p, who) => {
  await p.asks("launcher", [])("open_inspect", { ...who, window: true });
  await flush();
};

// A page in the launcher's look in its frame there, as far as ui/inshell.js sees one: what's on its
// <html>, and the sheets it was given, each time it takes its colours (theme.js asks for them).
async function framed(host, frame) {
  const sheets = [];
  const root = { classList: { contains: (c) => c === "kit", add() {}, remove() {}, toggle() {} }, style: { setProperty() {} }, dataset: {}, offsetWidth: 1 };
  const win = Object.assign(frame.contentWindow, {
    console, parent: host.context, location: { pathname: "/history.html" }, Event: class { constructor(type) { this.type = type; } },
    document: { documentElement: root, head: { append: (l) => sheets.push(l) }, body: null, activeElement: null, createElement: () => ({ getAttribute(k) { return this[k] ?? null; }, setAttribute(k, v) { this[k] = v; } }), addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 0, clearTimeout() {}, dispatchEvent() {}, addEventListener() {},
  });
  host.context.getComputedStyle = () => ({ getPropertyValue: () => "" });
  vm.createContext(win);
  win.window = frame.contentWindow = vm.runInContext("globalThis", win);
  vm.runInContext(read("inshell.js"), win, { filename: "inshell.js" });
  await flush();
  return () => {
    win.GCInShell.dress(APPEARANCE());
    return { dataset: root.dataset, sheets: sheets.filter((l) => l.href.startsWith("themes/")).map((l) => (assert.ok(!("disabled" in l)), [l.href, l.media])) };
  };
}

await run({
  // ---- opening

  async "it asks who it is, takes its colours, makes one frame and says it's drawn, in that order"() {
    const p = await out();
    let drawn = null;
    const w = await popout(p, "pop-history", {
      asking: (cmd, { root }) => cmd === "popout_drawn" && (drawn = [/^#/.test(root.props["--acc"]), root.querySelectorAll("iframe").length]),
    });
    assert.deepEqual(w.calls, [["popout_state"], ["launcher_look"], ["appearance"], ["popout_drawn"]]);
    assert.deepEqual(drawn, [true, 1], "its colours and its frame are there before it's shown");
    assert.deepEqual([w.root.querySelectorAll("iframe").length, w.frame().src, w.frame().title, w.root.querySelectorAll("canvas").length], [1, "history.html", "History", 0]);
    assert.deepEqual([w.text("crumb"), w.text("about"), w.doc.title], ["History", "", "Glass Cannon: History"]);
    assert.deepEqual([w.waits.size, w.wrong], [0, undefined], "nothing waits, and nothing went wrong");
  },

  async "each of the fourteen has its own page in it, by the menu's name"() {
    const p = await launcher({ up: true });
    for (const name of FRAMED) {
      await p.go(name);
      await p.click("pop");
      const w = await popout(p, name === "inspect" ? "pop-inspect-1" : `pop-${name}`);
      assert.deepEqual([w.frame().src, w.text("crumb")], [`${name}.html`, p.menu(name).textContent.trim()]);
      assert.ok(read(`${name}.html`).includes('<script src="inshell.js"></script>'), name);
    }
  },

  async "where the page was is there before the page is"() {
    const p = await launcher({ up: true });
    await p.go("history");
    p.session["history-tab"] = "pvp";
    await p.click("pop");
    let there = null;
    const w = await popout(p, "pop-history", { asking: (cmd, { session, root }) => cmd === "launcher_look" && (there = [{ ...session }, root.querySelectorAll("iframe").length]) });
    assert.deepEqual([there, w.session], [[{ "history-tab": "pvp" }, 0], { "history-tab": "pvp" }]);
  },

  async "it says it's drawn whatever goes wrong before, and can be closed then"() {
    for (const [cmd, said] of [["popout_state", "made up"], ["launcher_look", ""], ["appearance", ""]]) {
      const refuse = {};
      const p = await out("history", { refuse });
      refuse[cmd] = "made up";
      const w = await popout(p, "pop-history");
      assert.equal(w.calls.filter(([c]) => c === "popout_drawn").length, 1, cmd);
      assert.equal(w.text("said"), said, cmd);
      await w.click("exit");
      assert.deepEqual([w.window, p.outs.size], [[["close"]], 0], cmd);
    }
  },

  async "everything it hears it hears as itself"() {
    const p = await out();
    const before = p.listeners.length;
    const w = await popout(p, "pop-history");
    await w.load(["appearance", "history-cleared"]);
    const own = p.listeners.slice(before);
    assert.deepEqual(own.map((l) => l.name).sort(), ["appearance", "appearance", "history-cleared", "launcher-look", "popout-closing", "popout-state"]);
    assert.ok(own.every((l) => l.target === "pop-history"));
    assert.equal([...read("popout.js").matchAll(/tauri\.event\.listen\(/g)].length, 1);
    // What the app says to all of them comes here too.
    const got = await w.load(["history-cleared"]);
    await p.emit("history-cleared", null);
    assert.equal(got.heard.length, 1);
  },

  // ---- the look

  async "its colours are the launcher's for every scene and preset, and with colours changed"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    const GCLooks = vm.runInContext("GCLooks", w.context);
    const first = GCLooks.settle(null, SCENES);
    const looks = SCENES.flatMap((s) => (s.presets || [{}]).flatMap((q) => {
      const look = GCLooks.changed(first, { scene: s.id, ...(q.id ? { preset: q.id } : {}) }, SCENES);
      return q.id ? [look, GCLooks.changed(look, { colours: ["#a1b2c3", null, "#334455", null, "#203040"] }, SCENES)] : [look];
    }));
    assert.ok(looks.length > 25, `only ${looks.length}`);
    looks.push({ ...first, scene: GCLooks.MATCH });
    const seen = new Set();
    for (const look of looks) {
      await p.emit("launcher-look", look, "pop-history");
      // As the launcher has it: the engine's own accents for what it's drawing.
      const engine = parts.accentsOf(parts.settle(GCLooks.engineOptions(look, SCENES, false), parts.DEFAULTS));
      const c = GCLooks.colours(look, SCENES, engine, APPEARANCE());
      assert.deepEqual(["--acc", "--acc2", "--ground", "--acc-ink"].map((k) => w.root.props[k]), [c.acc, c.acc2, c.base, c.ink], JSON.stringify(look));
      assert.equal(w.$("win").classList.contains("bright"), GCLooks.bright(look, SCENES));
      seen.add(c.acc + c.base);
    }
    assert.ok(seen.size > 20, "they aren't all the same");
  },

  async "a guild's preset dresses its window as the launcher, and the page in it; another undresses them"() {
    const tier1 = { scene: "horizon", presets: { horizon: "tier1" }, crest: false };
    const p = await launcher({ up: true, look: tier1 });
    await p.go("history");
    const now = (root) => ["house", "crest", "emblem"].map((k) => root.dataset[k] ?? null);
    // (The two switches are the launcher's window's, for Home and its menu: a page in a frame has the house.)
    const inside = await framed(p, p.frame("history"));
    assert.deepEqual([now(p.root), now(inside())], [["tier1", "off", null], ["tier1", null, null]]);
    await p.click("pop");
    const w = await popout(p, "pop-history");
    const own = await framed(w, w.frame());
    assert.deepEqual([now(w.root), now(own())], [["tier1", "off", null], ["tier1", null, null]]);
    await p.emit("launcher-look", { ...tier1, presets: { horizon: "violet" } }, "pop-history");
    assert.deepEqual([now(w.root), now(own())], [[null, null, null], [null, null, null]]);
    assert.deepEqual(w.doc.head.querySelectorAll("link").map((l) => [l.href, l.media, l.disabled]), [["themes/tier1-launcher.css", "not all", false]]);
    assert.deepEqual([inside().sheets, own().sheets], [[["themes/tier1-launcher.css", "all"]], [["themes/tier1-launcher.css", "not all"]]], "the launcher still has it on");
  },

  async "a side of Atreia dresses both too, and from one house to another each has the new one's sheet in use alone"() {
    const looks = {
      tier1: { scene: "horizon", presets: { horizon: "tier1" } },
      elyos: { scene: "atreia", presets: { atreia: "elyos" }, emblem: false },
      asmodian: { scene: "atreia", presets: { atreia: "asmodian" } },
      daeva: { scene: "atreia", presets: { atreia: "daeva" } },
    };
    const p = await launcher({ up: true, look: looks.elyos });
    await p.go("history");
    await p.click("pop");
    const w = await popout(p, "pop-history");
    const own = await framed(w, w.frame());
    // (A sheet changed for another or one for each house: what counts is the one that's in use.)
    const worn = () => [
      [w.root.dataset.house, w.doc.head.querySelectorAll("link").filter((l) => l.href.startsWith("themes/") && l.media === "all").map((l) => l.href)],
      [own().dataset.house, own().sheets.filter(([, media]) => media === "all").map(([href]) => href)],
    ];
    for (const house of ["elyos", "asmodian", "daeva", "tier1", "daeva", "elyos", "daeva", "asmodian", "tier1", "asmodian", "elyos", "tier1"]) {
      await p.emit("launcher-look", looks[house], "pop-history");
      assert.deepEqual(worn(), [[house, [`themes/${house}-launcher.css`]], [house, [`themes/${house}-launcher.css`]]], house);
      assert.equal(w.root.dataset.emblem ?? null, house === "elyos" ? "off" : null, house);
    }
    await p.emit("launcher-look", { scene: "eclipse" }, "pop-history");
    assert.deepEqual(worn(), [[undefined, []], [undefined, []]]);
  },

  "the sheets of Atreia's three sides are sisters, and the dusk at Home's foot is not for a window of its own"() {
    const rules = (house) => [...read(`themes/${house}-launcher.css`).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim().replaceAll(`"${house}"`, '"it"'), [...m[2].matchAll(/(?:^|;)\s*([\w-]+):/g)].map((d) => d[1])]);
    const elyos = rules("elyos");
    for (const house of ["asmodian", "daeva"]) assert.deepEqual(rules(house), elyos, house);
    // (Each with its own sigil: the picture, and the small copies of it in the sheet.)
    for (const [house, sigil] of [["elyos", "png"], ["asmodian", "png"], ["daeva", "svg"]]) {
      const css = read(`themes/${house}-launcher.css`);
      assert.deepEqual([...css.matchAll(/url\("(?!data:)([^"]+)"\)/g)].map((m) => m[1]), [`../art/atreia/sigil-${house}.${sigil}`]);
      assert.ok(read(`art/atreia/sigil-${house}.${sigil}`).length > 1000, house);
      assert.equal([...css.matchAll(/url\("data:image\/webp;base64,/g)].length, 4, house);
    }
    const foot = elyos.filter(([name]) => name.includes("#main") && name.endsWith("::after"));
    assert.deepEqual(foot.map(([name]) => name), ['html[data-house="it"] #win:not(.popout) #main:has(#page-home:not(.away))::after']);
  },

  async "new colours reach its page while it can be seen, and as it's seen again"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    const got = await w.load();
    await p.emit("launcher-look", { scene: "horizon", presets: { horizon: "solar" } }, "pop-history");
    assert.equal(got.dressed.length, 1);
    await p.stand("pop-history", { showing: false });
    await p.emit("launcher-look", { scene: "eclipse" }, "pop-history");
    assert.equal(got.dressed.length, 1, "out of sight it isn't drawn again");
    await p.stand("pop-history", { showing: true });
    assert.equal(got.dressed.length, 2);
  },

  "its own sheet has no scrim and no picture, and its page's glass blurs nothing"() {
    const css = read("popout.css");
    assert.match(css, /#win\.popout \{ background: linear-gradient\([^;]*var\(--ground\)/);
    assert.match(css, /#win\.popout #main::before \{ content: none; \}/);
    assert.doesNotMatch(css, /url\(|backdrop-filter/);
    assert.match(read("pagekit.css"), /html\.kit\.in-shell\.popped \.gk-panel \{ backdrop-filter: none; \}/);
    assert.match(read("petmap.css"), /html\.in-shell\.kit\.popped \.pm-more \{ backdrop-filter: none; \}/);
    // As the content policy has it: nothing written into the page.
    assert.doesNotMatch(read("popout.html"), / style=|<style|<script>| on\w+=/);
    assert.match(read("popout.html"), /<link rel="stylesheet" href="shell\.css">\s*<link rel="stylesheet" href="popout\.css">/);
  },

  // ---- how it stands

  async "its page is told when it's seen and when it isn't, coming in only the first time"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    const got = await w.load();
    assert.deepEqual([got.shown, got.part, w.shell.popped], [true, false, true]);
    await p.stand("pop-history", { showing: false, focused: false });
    await p.stand("pop-history", { showing: true, focused: true });
    assert.deepEqual(got.told, [[false, false], [true, false]]);
    // Joined before the window can be seen: told as it is, and it comes in.
    const q = await launcher({ up: true, refuse: { popout_drawn: "not yet" } });
    await q.go("market");
    await q.click("pop");
    const w2 = await popout(q, "pop-market");
    const early = await w2.load();
    assert.equal(early.shown, false);
    await q.stand("pop-market", { showing: true });
    assert.deepEqual(early.told, [[true, true]]);
    assert.equal(w2.doc.activeElement, w2.frame(), "and has the keys");
  },

  async "words said while it's being made, or minimised, wait for its page and come once"() {
    const p = await out("legions");
    const word = (legion) => ["legions-open", { server: 1301, legion }];
    await p.open("legions", word("First"));
    const w = await popout(p, "pop-legions");
    const got = await w.load(["legions-open"]);
    assert.deepEqual(got.heard, [word("First")]);
    await p.stand("pop-legions", { showing: false });
    await p.open("legions", word("Second"));
    assert.equal(got.heard.length, 1);
    await p.stand("pop-legions", { showing: true });
    assert.deepEqual(got.heard, [word("First"), word("Second")]);
  },

  async "Esc goes nowhere, the settings are asked for by their tab, and what a page says goes after a while"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    await w.load();
    w.calls.length = 0;
    assert.equal(w.shell.back(), undefined);
    assert.deepEqual([w.calls, w.window], [[], []]);
    w.shell.settings("general");
    await flush();
    assert.deepEqual([w.calls, p.app.page], [[["open_settings", { tab: "general" }]], "settings"], "the launcher comes up on them");
    w.shell.say("made up");
    assert.deepEqual([w.text("said"), w.$("said").title, [...w.waits.values()].map((t) => t.ms)], ["made up", "made up", [6000]]);
    await w.later();
    assert.deepEqual([w.text("said"), w.waits.size], ["", 0]);
  },

  async "the strip's buttons, a double click on it and the window's edges"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    await w.click("min");
    const press = (at, more) => at.fire("mousedown", { button: 0, detail: 1, stopPropagation() {}, target: at, ...more });
    press(w.$("strip"), { detail: 2 });
    press(w.$("strip"));
    press(w.$("strip"), { detail: 2, target: w.$("min") });
    press(w.root.querySelector('[data-edge="SouthEast"]'));
    assert.deepEqual(w.window, [["minimize"], ["toggleMaximize"], ["startResizeDragging", "SouthEast"]]);
    await p.stand("pop-history", { maximized: true });
    press(w.root.querySelector('[data-edge="West"]'));
    assert.deepEqual([w.window.length, w.$("win").classList.contains("maximized")], [3, true]);
    for (const id of ["put-back", "min", "exit"]) assert.ok(w.$(id).title && w.$(id).getAttribute("aria-label"), id);
  },

  // ---- going back

  async "closed, the page saves where it is and that goes back; the launcher doesn't turn"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    const got = await w.load([], (session) => (session["history-tab"] = "raids"));
    w.calls.length = 0;
    await w.click("exit");
    assert.deepEqual([w.window, got.told, w.calls], [[["close"]], [[false, false]], [["put_back", { carried: { "history-tab": "raids" }, show: false }]]]);
    assert.deepEqual([p.outs.size, p.session["history-tab"], p.app.page, p.menu("history").classList.contains("out")], [0, "raids", "home", false]);
    // Told to go again meanwhile, it has gone already.
    await p.emit("popout-closing", { show: true }, "pop-history");
    assert.equal(w.calls.length, 1);
    // Chosen now, it's the launcher's.
    await p.go("history");
    assert.deepEqual([p.app.page, p.framed()], ["history", ["history"]]);
  },

  async "put back, by its button or the menu's, the launcher comes up on the page as it was"() {
    for (const by of ["button", "menu"]) {
      const p = await out();
      const w = await popout(p, "pop-history");
      await w.load([], (session) => (session["history-tab"] = "raids"));
      await p.tell({ up: false });
      if (by === "button") await w.click("put-back");
      else await p.asks("launcher", [])("put_page_back", { page: "history" });
      await flush();
      assert.deepEqual([p.app.up, p.app.page, p.framed(), p.session["history-tab"], p.outs.size], [true, "history", ["history"], "raids", 0], by);
    }
  },

  async "refused, it stays, its page is told so, and it can be asked again"() {
    const refuse = { put_back: "made up" };
    const p = await out("history", { refuse });
    const w = await popout(p, "pop-history");
    const got = await w.load();
    await w.click("put-back");
    assert.deepEqual([got.told, w.text("said"), p.outs.size], [[[false, false], [true, false]], "made up", 1]);
    delete refuse.put_back;
    await w.click("put-back");
    assert.deepEqual([p.outs.size, p.app.page], [0, "history"]);
  },

  async "popped out again it's a new window, with what the last one took back"() {
    const p = await out();
    const w = await popout(p, "pop-history");
    await w.load([], (session) => (session["history-tab"] = "bosses"));
    await w.click("put-back");
    await p.click("pop");
    const again = await popout(p, "pop-history");
    assert.deepEqual(again.session, { "history-tab": "bosses" });
  },

  // ---- what goes wrong in it

  async "the page is ready with its window's number, and what goes wrong in either is said once"() {
    const p = await out();
    const { load } = p.outs.get("pop-history");
    const w = await popout(p, "pop-history");
    await w.load();
    const said = () => w.calls.filter(([c]) => c === "page_ready").map(([, a]) => a);
    assert.deepEqual(said(), [{ page: "history", load, problem: null }]);
    const bad = (message) => w.windowOn.error.forEach((fn) => fn({ message, filename: "x/popout.js", lineno: 3 }));
    bad("ResizeObserver loop completed");
    bad("made up");
    bad("another");
    assert.deepEqual(said().slice(1), [{ page: "history", load, problem: "made up (popout.js:3)" }]);
    w.shell.wrong(w.frame().contentWindow, "the page's own");
    w.shell.wrong({}, "somebody else's");
    assert.deepEqual(said().slice(2).map((a) => a.problem), ["the page's own"]);
  },

  // ---- several Inspects

  async "each Inspect window keeps its own character, whatever is said to the others"() {
    const p = await launcher({ up: true });
    await p.go("inspect");
    const launchers = [];
    p.shell.listen({ addEventListener() {} }, "inspect-select", (e) => launchers.push(e.payload.name));
    await p.load(p.frame("inspect"));
    const windows = [];
    for (const [n, name] of ["Testchanter", "Testcleric", "Testranger"].entries()) {
      await inspect(p, WHO(name));
      const w = await popout(p, `pop-inspect-${n + 1}`);
      windows.push([w, await w.load(["inspect-select"])]);
    }
    const heard = () => windows.map(([, got]) => got.heard.map(([, who]) => who.name));
    assert.deepEqual([launchers, heard()], [[], [["Testchanter"], ["Testcleric"], ["Testranger"]]]);
    // The launcher's page is turned to someone else: it alone.
    await p.open("inspect", ["inspect-select", WHO("Testother")]);
    assert.deepEqual([launchers, heard()], [["Testother"], [["Testchanter"], ["Testcleric"], ["Testranger"]]]);
    // Someone who has a window: that one comes forward, and there's no fourth.
    await inspect(p, WHO("Testcleric"));
    assert.deepEqual([[...p.outs.keys()], [...p.outs.values()].map((o) => o.forwarded)], [["pop-inspect-1", "pop-inspect-2", "pop-inspect-3"], [0, 1, 0]]);
    // Closed, that one goes and nothing else changes; its number is the next one's.
    await windows[1][0].click("exit");
    assert.deepEqual([[...p.outs.keys()], p.app.page, p.menu("inspect").dataset.windows], [["pop-inspect-1", "pop-inspect-3"], "inspect", "2"]);
    await inspect(p, WHO("Testbard"));
    assert.ok(p.outs.has("pop-inspect-2"));
  },

  async "its strip and its name on the taskbar say who it's on"() {
    const p = await launcher({ up: true });
    await inspect(p, WHO("Testchanter"));
    const w = await popout(p, "pop-inspect-1");
    await w.load();
    const from = w.frame().contentWindow;
    w.shell.title(from, "Testchanter");
    w.shell.title(from, "Testchanter");
    w.shell.title({}, "somebody else's page");
    assert.deepEqual([w.text("crumb"), w.text("about"), w.doc.title], ["Inspect", "Testchanter", "Glass Cannon: Inspect / Testchanter"]);
    assert.deepEqual(w.window, [["setTitle", "Glass Cannon: Inspect / Testchanter"]]);
    w.shell.title(from, "");
    assert.deepEqual([w.text("about"), w.doc.title], ["", "Glass Cannon: Inspect"]);
  },

  "every eye in the app can do it, with what its row says of them, and tells you so"() {
    for (const f of ["app.js", "battles.js", "legions.js"]) {
      const code = read(f);
      assert.match(code, /character index\. Ctrl\+click: in a new window`/, f);
      const [hint] = code.match(/\bconst hint = \{[^}]*\};/) || [];
      assert.ok(hint, f);
      assert.match(code, /\beye\.dataset\.lookHint = JSON\.stringify\(hint\);/, f);
      assert.match(code, /invoke\("open_inspect", \{[^}]*\bhint \}\)/, f);
    }
    for (const page of ["index", "battles", "legions", "inspect"]) assert.ok(read(`${page}.html`).includes('<script src="eager.js"></script>'), page);
  },

  async "Ctrl+click, the middle button and Ctrl+Enter on a name open its window, and nothing else does"() {
    const on = {};
    const calls = [];
    const said = [];
    let refuse = null;
    const context = {
      document: { hidden: false, addEventListener: (type, fn, capture) => (on[type] ||= []).push([fn, capture]) },
      setTimeout: () => 0, clearTimeout() {}, JSON, Date, Map, Number, String,
      GCInShell: { say: (text) => said.push(text) },
      __TAURI__: { core: { invoke: async (cmd, args) => { calls.push([cmd, args]); if (refuse) throw refuse; } } },
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(read("eager.js"), context);
    const mark = { dataset: { look: "Testchanter", lookServer: "1301", lookHint: "{\"level\":45}" }, closest: () => mark };
    const fire = async (type, more, at = mark) => {
      calls.length = 0;
      let [kept, stopped] = [false, false];
      const e = { type, target: at, button: 0, ctrlKey: false, preventDefault: () => (kept = true), stopImmediatePropagation: () => (stopped = true), ...more };
      for (const [fn, capture] of on[type]) if (capture) fn(e);
      await flush();
      const asked = JSON.parse(JSON.stringify(calls.filter(([c]) => c === "open_inspect").map(([, a]) => a)));
      return [asked, kept, stopped];
    };
    const own = { name: "Testchanter", server: 1301, hint: { level: 45 }, window: true };
    for (const [type, more] of [["click", { ctrlKey: true }], ["auxclick", { button: 1 }], ["keydown", { key: "Enter", ctrlKey: true }]]) {
      assert.deepEqual(await fire(type, more), [[own], true, true], type);
    }
    // (Ctrl+Enter held down is one.)
    for (const [type, more] of [["click", {}], ["auxclick", { button: 2 }], ["keydown", { key: "Enter" }], ["keydown", { key: "Enter", ctrlKey: true, repeat: true }], ["keydown", { key: "a", ctrlKey: true }]]) {
      assert.deepEqual(await fire(type, more), [[], false, false], type);
    }
    assert.deepEqual(await fire("click", { ctrlKey: true }, { closest: () => null }), [[], false, false], "on nobody's name");
    // No scrolling by the pointer from a middle button held on a name.
    assert.deepEqual([(await fire("mousedown", { button: 1 }))[1], (await fire("mousedown", {}))[1]], [true, false]);
    // Without a hint, or with a broken one, they're opened all the same.
    for (const lookHint of [undefined, "{"]) {
      mark.dataset.lookHint = lookHint;
      assert.deepEqual((await fire("click", { ctrlKey: true }))[0], [{ ...own, hint: null }]);
    }
    refuse = "six Inspect windows are open: close one first";
    await fire("click", { ctrlKey: true });
    assert.deepEqual(said, [refuse]);
  },
});
