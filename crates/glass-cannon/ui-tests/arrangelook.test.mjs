// The launcher's look on the overlay while it's arranged: its sheet (ui/arrange.css), the frame
// nobody sees that has the launcher's colours (ui/arrangelook.html and .js), and what a widget's
// settings do in the panel beside it (ui/inshell.js, ui/barsettings.js). node arrangelook.test.mjs
// (exits non-zero on a failure). When all of it comes and goes is hud.js's: arrange.test.mjs.
//
// arrange.css is a second copy of a part of pagekit.css, under names of its own (the kit's rules
// are for pages with the class kit, and the overlay's page is the widgets' too). This holds the
// two alike: change one and it says where the other is.

import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, Node, flush, parse, read, run } from "./shellpage.mjs";

const files = readdirSync(new URL("../ui/", import.meta.url));
const rust = (name) => read(`../src/${name}`);
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
// A sheet's rules: selector and what it sets, by name. (A picture's own ; and } are kept out of
// it, and what's only for less motion.)
function rulesOf(css) {
  const pictures = [];
  const plain = bare(css).replace(/url\("[^"]*"\)/g, (u) => `url(${pictures.push(u) - 1})`).replace(/@media \(prefers-reduced-motion[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
  const back = (v) => v.replace(/url\((\d+)\)/g, (_, n) => pictures[n]);
  return [...plain.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, s, b]) => [
    s.trim().replace(/\s+/g, " "),
    Object.fromEntries(b.split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), back(d.slice(d.indexOf(":") + 1).trim())])),
  ]);
}
const sheet = read("arrange.css");
const [ours, kits] = [rulesOf(sheet), rulesOf(read("pagekit.css"))];
const rule = (rules, selector) => {
  const found = rules.filter(([s]) => s === selector);
  assert.equal(found.length, 1, `${found.length} rules for ${selector}`);
  return found[0][1];
};

// A value of the kit's as it comes out in the launcher: its names filled in, and white by a
// share written as arrange.css writes it.
const kitNames = Object.assign({}, rule(kits, "html.kit"), ...kits.filter(([s]) => s === "html.kit.in-shell").map(([, b]) => b));
// (These four are the scene's in both.)
for (const name of ["--acc", "--acc2", "--acc-ink", "--ground", "--u", "--sans", "--code"]) delete kitNames[name];
function settled(v) {
  for (let was = ""; was !== v; ) {
    was = v;
    v = v.replace(/var\((--[\w-]+)(?:, [^()]*)?\)/g, (all, name) => kitNames[name] ?? (name === "--knob" ? "#fff" : all));
  }
  return v.replace(/color-mix\(in srgb, #fff (\d+)%, transparent\)/g, (_, n) => `rgba(255, 255, 255, ${n / 100})`);
}
// The same in both, for the properties named.
function alike(mine, its, names) {
  const [a, b] = [rule(ours, mine), rule(kits, its)];
  for (const name of names) {
    assert.ok(b[name] !== undefined, `the kit's ${its} has no ${name}`);
    assert.equal(a[name], settled(b[name]), `${name}: ${mine} in arrange.css, ${its} in pagekit.css`);
  }
}

// ---------------------------------------------------------------- pages, as far as they're needed

// A settings page in a frame of something that offers a GCShell, as far as inshell.js sees one.
// `win`: the class of the outer page's #win; null: it has none (the overlay).
function framed({ win = null, popped = true, part = true } = {}) {
  const f = { back: 0, keys: [], loads: [], colours: { "--acc": "#b8a8ff", "--acc2": "#ffb072", "--acc-ink": "#1b0f11", "--ground": "#07080f" } };
  const doc = { on: {}, open: null };
  const root = new Node("html", doc);
  root.className = "widget kit";
  Object.assign(doc, {
    documentElement: root, head: new Node("head", doc), body: new Node("body", doc), activeElement: null,
    createElement: (t) => new Node(t, doc), getElementById: () => null, querySelector: () => doc.open,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  });
  const outer = {
    documentElement: "its root",
    getElementById: (id) => (assert.equal(id, "win"), win === null ? null : { classList: { contains: (c) => win.split(" ").includes(c) } }),
  };
  const context = vm.createContext({
    document: doc, location: { pathname: "/partysettings.html", search: "" }, console,
    Event: class { constructor(type) { this.type = type; } },
    frameElement: { closest: () => null },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    addEventListener: (type, fn) => ({ keydown: f.keys, load: f.loads })[type]?.push(fn), dispatchEvent() {},
    parent: {
      document: outer,
      getComputedStyle: (n) => (assert.equal(n, "its root"), { getPropertyValue: (k) => ` ${f.colours[k]}` }),
      GCShell: {
        popped, app: { core: { invoke: async () => null }, event: { listen: async () => () => {} }, window: {} },
        join: () => ({ shown: true, part }), ready() {}, wrong() {}, counts: () => false, errorOf: String,
        back: () => (f.back += 1), dress: (a) => a, listen: async () => () => {},
      },
    },
  });
  context.window = vm.runInContext("globalThis", context);
  vm.runInContext(read("inshell.js"), context, { filename: "inshell.js" });
  return Object.assign(f, {
    root, doc, context,
    press(key) {
      const e = { key, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopImmediatePropagation() {} };
      for (const fn of f.keys) fn(e);
    },
  });
}

class PageNode extends Node {
  get options() { return this.all().filter((n) => n.tag === "option"); }
  get selectedOptions() { return this.options.filter((o) => o.value === this.value).slice(0, 1); }
  hasAttribute(k) { return k in this.attrs; }
  getClientRects() { return []; }
  removeEventListener() {}
  querySelectorAll(s) { return super.querySelectorAll(s.replace(/'/g, '"')); }
}
// The action bar's own settings, bar 1 of three, all of them on the overlay; `where`: the
// classes its <html> has got by where it is.
async function barPage(where) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const html = read("barsettings.html");
  const root = parse(html, doc, PageNode);
  root.className = `widget kit ${where}`;
  root.style.removeProperty = () => {};
  Object.assign(doc, {
    documentElement: root, body: new PageNode("body", doc), fonts: { ready: Promise.resolve() },
    getElementById: (id) => root.all().find((n) => n.id === id) || null, createElement: (t) => new PageNode(t, doc),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s), addEventListener() {}, removeEventListener() {},
  });
  const skill = (id) => ({ id, name: `Made-up Skill ${id}`, icon_key: null, chosen: false, learned: true, source: null, desc: "" });
  const style = { look: "icons", icon_size: 40, spacing: 3, vertical: false, shape: "square", countdown: true, tenths: true, colours: true, grey: true, glow: true, pulse: "moment", bar_width: 240, background: true, ready: "green", running: "theme", cooling: "red", opacity: 100 };
  const answers = {
    action_bar_setup: { bar: 1, class: 18, bars: [1, 2, 3], exists: true, stigmas_known: true, active: [skill(11)], stigma: [], buffs: [], debuffs: [], setup: { tracks: "both", skills: [11], effects: [], all_effects: false, show: "always", hide_idle: false, hide_unequipped: false, style, sounds: { ready: "none", gained: "none", ending: "none", ended: "none", ending_s: 3, off: false } } },
    widgets_shown: ["action-bar", "action-bar-2", "action-bar-3"], sounds: { on: true, volume: 100, built_in: [], files: [] },
  };
  const said = [];
  const context = {
    console, document: doc, queueMicrotask, structuredClone, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    location: { search: "?bar=1", pathname: "/barsettings.html" }, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: (fn) => setImmediate(fn), MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "", marginBottom: "0", paddingBottom: "0" }),
    addEventListener() {}, postMessage: (m) => said.push({ ...m }),
    __TAURI__: { core: { invoke: async (cmd) => structuredClone(answers[cmd] ?? null) }, event: { listen: async () => () => {} }, window: { getCurrentWindow: () => ({}) } },
  };
  context.window = context.parent = context;
  vm.createContext(context);
  for (const [, f] of html.matchAll(/<script src="([^"]+)"/g)) if (f !== "inshell.js") vm.runInContext(read(f), context, { filename: f });
  await flush();
  return { bars: doc.getElementById("bs-bars"), said };
}

const CUT = ["glass-cannon-sans", "glass-cannon-mono"];
const SCRIPTS = ["scene.js", "theme.js", "looks.js", "skin.js", "arrangelook.js"];
const scriptsOf = (html) => [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
const sheetsOf = (html) => [...html.matchAll(/<link\b[^>]*\bhref="([^"]+\.css)"/g)].map((m) => m[1]);

await run({
  // ---------------------------------------------------------------- the sheet beside the kit

  "a switch is the launcher's: 40 by 22, its knob 18 and 18 to the side"() {
    const at = "html.kit .gk-switch";
    alike(".ar .menu-switch", at, ["position", "flex", "width", "height", "padding", "border-radius"]);
    alike(".ar .menu-switch::before", `${at}::before`, ["content", "position", "top", "left", "width", "height", "border-radius", "transition"]);
    assert.deepEqual([rule(ours, ".ar .menu-switch").width, rule(ours, ".ar .menu-switch").height, rule(ours, ".ar .menu-switch::before").width], ["40px", "22px", "18px"]);
    const kit = (on) => `html.kit :is(.gk-switch:is([aria-checked="${on}"], [aria-pressed="${on}"]), :is([aria-checked="${on}"], [aria-pressed="${on}"]) > .gk-switch)`;
    const on = '.ar :is(.menu-switch[aria-checked="true"], [aria-checked="true"] > .menu-switch)';
    alike(".ar .menu-switch", kit(false), ["background"]);
    alike(".ar .menu-switch::before", `${kit(false)}::before`, ["background"]);
    alike(on, kit(true), ["background"]);
    alike(`${on}::before`, `${kit(true)}::before`, ["background", "transform"]);
    alike(".ar .menu-switch:hover", 'html.kit :is(.gk-switch:is([aria-checked="false"], [aria-pressed="false"]), :is([aria-checked="false"], [aria-pressed="false"]):hover > .gk-switch):hover', ["background"]);
    // One that's on isn't paled by the pointer on its row.
    assert.equal(rule(ours, '.ar .menu-switched[aria-checked="true"]:hover > .menu-switch').background, "var(--acc)");
    assert.match(sheet, /@media \(prefers-reduced-motion: reduce\) \{ \.ar \.menu-switch::before \{ transition: none; \} \}/);
  },

  "one of a few, and the buttons, are the launcher's too"() {
    const kit = "html.kit .gk-seg > button:is([aria-checked=\"true\"], [aria-pressed=\"true\"], [aria-selected=\"true\"])";
    alike('.ar .ar-seg > button[aria-pressed="true"]', kit, ["background", "box-shadow", "color", "font-weight"]);
    alike(".ar .ar-seg > button", "html.kit .gk-seg > button", ["border-radius", "color"]);
    alike(".ar .ar-seg > button:hover", "html.kit .gk-seg > button:hover", ["background", "color"]);
    alike(".ar .ar-btn", "html.kit .gk-btn", ["display", "flex", "align-items", "justify-content", "border-radius", "white-space"]);
    alike(".ar .ar-btn", "html.kit .gk-btn.small", ["min-height", "padding"]);
    alike(".ar .ar-btn:hover", "html.kit .gk-btn:hover", ["background"]);
    alike(".ar .ar-btn.primary", "html.kit .gk-btn.primary", ["border-color", "background", "color"]);
    alike(".ar .ar-btn:disabled", 'html.kit :is(.gk-btn, .gk-seg > button, .gk-tabs > button, .gk-stepper > button):disabled', ["border-color", "background", "color", "cursor"]);
    // What takes something away, and its second press: the kit's red for a widget's settings.
    const red = rule(kits, "html.kit.in-shell:is(.widget, .framed)")["--bad"];
    assert.equal(rule(ours, ".ar .ar-btn.danger").color, red);
    const [sure, its] = [rule(ours, ".ar .ar-btn.danger.sure"), rule(kits, "html.kit .gk-btn.danger.sure, html.kit .gk-btn.danger.sure:hover")];
    assert.deepEqual([sure["border-color"], sure.background, sure.color], [its["border-color"], kitNames["--bad"], its.color.match(/, (#\w+)\)/)[1]]);
    alike(".ar-label", "html.kit .gk-label", ["letter-spacing", "text-transform"]);
    assert.equal(rule(ours, ".ar-label").color, "var(--lab)");
    assert.equal(rule(ours, "html.editing")["--lab"], kitNames["--lab"]);
  },

  "every sign is the launcher's picture of that name"() {
    const signs = ours.filter(([s]) => /^\.i-[a-z]+$/.test(s));
    assert.deepEqual(signs.map(([s]) => s.slice(3)).sort(), ["cross", "down", "gear", "left", "plus", "right", "up"]);
    for (const [s, b] of signs) assert.equal(b["--i"], rule(kits, `html.kit .gk-i${s}`)["--i"], s);
    // (On a widget it's drawn a little heavier.)
    const gears = ours.filter(([s, b]) => s === ".editing .gear" && b["--i"]);
    assert.equal(gears.length, 1);
    assert.equal(gears[0][1]["--i"].replace("stroke-width='2'", "stroke-width='1.8'"), rule(ours, ".i-gear")["--i"]);
  },

  "its two fonts are the launcher's, and it fetches nothing else"() {
    const faces = (css) => [...bare(css).matchAll(/@font-face \{[^}]*\}/g)].map((m) => m[0]);
    assert.equal(faces(sheet).length, 2);
    assert.deepEqual(faces(sheet), faces(read("pagekit.css")));
    for (const [, from] of sheet.matchAll(/url\("([^"]*)"\)/g)) assert.match(from, /^(data:image\/svg\+xml,|fonts\/(sora|jetbrains-mono)\/)/);
    assert.ok(!/@import|https?:(?!\/\/www\.w3\.org\/2000\/svg)/.test(sheet));
    for (const [, words] of sheet.matchAll(/content: "([^"]*)"/g)) assert.equal(words, "");
  },

  "no rule of it reaches what a widget draws"() {
    // Each is for the two panels, for what lies on a widget while arranging, or for the guides.
    const OURS = /^(html\.editing|html\.gridded body|html\.dragging|\.editing \.(widget|gear|grip)\b|#(arrange-menu|menu-[a-z]+|widget-panel(-frame)?)\b|\.(ar|menu)\b|\.ar-[a-z]+|\.menu-[a-z]+|\.i-[a-z]+$|\.guide\b|\.guide-(dot|label)$)/;
    const parts = (s) => s.split(/,(?![^(]*\))/).map((p) => p.trim());
    for (const [s] of ours) if (s !== "@font-face") for (const one of parts(s)) assert.match(one, OURS, one);
    // (The kit's own class here would restyle the warnings, the timers and the cubes.)
    assert.ok(!/\bkit\b/.test(bare(sheet)) && !bare(sheet).includes("gk-"));
  },

  "the question before a reset lies over the menu's foot, and shows where the keys are"() {
    const ask = rule(ours, ".menu-ask");
    assert.deepEqual([ask.position, ask.right, ask.bottom, ask.left], ["absolute", "0", "0", "0"], "nothing moves as it comes");
    assert.ok(ask.background.includes("var(--ground)") && !/transparent/.test(ask.background), "what's under it doesn't show through");
    // Clear of the button that asked, which is at the left: a double click doesn't answer.
    assert.equal(rule(ours, ".menu-ask-row")["justify-content"], "flex-end");
    // (:focus, not :focus-visible: after a mouse's press that wouldn't show.)
    assert.match(rule(ours, ".ar .menu-ask .ar-btn:focus").outline, /^2px solid var\(--acc2\)$/);
    assert.equal(rule(ours, ".ar [hidden], .ar[hidden]").display, "none !important");
  },

  // ---------------------------------------------------------------- only while arranging

  "no page has the sheet or the frame by itself, and a widget has nothing of the launcher but the cut-down fonts"() {
    for (const f of files.filter((f) => f.endsWith(".html"))) {
      const html = read(f);
      assert.ok(!sheetsOf(html).includes("arrange.css"), f);
      assert.ok(f === "arrangelook.html" || !/arrangelook/.test(html.replace(/<!--[\s\S]*?-->/g, "")), f);
    }
    for (const f of files.filter((f) => f.endsWith(".css") && f !== "arrange.css")) assert.ok(!/@import[^;]*arrange/.test(read(f)), f);
    // The overlay's page and every page it puts in a widget.
    const hud = read("hud.html");
    const code = read("hud.js").replace(/\/\/.*$/gm, "");
    const widgets = [...new Set([...`${hud.replace(/<!--[\s\S]*?-->/g, "")}${code}`.matchAll(/\b([\w-]+\.html)/g)].map((m) => m[1]))].filter((f) => f !== "arrangelook.html" && !/settings\.html$/.test(f));
    assert.ok(widgets.length > 12 && widgets.includes("party.html") && widgets.includes("index.html"), widgets.join());
    const LAUNCHERS = /^(scene|skin|looks|themes|inshell|shell|pagekit|arrangelook)\.js$|^(shell|shellpages|pagekit|inshell|arrange)\.css$/;
    for (const f of ["hud.html", ...widgets]) {
      const html = read(f);
      for (const has of [...scriptsOf(html), ...sheetsOf(html)]) assert.ok(!LAUNCHERS.test(has), `${f} has ${has}`);
      // The launcher's two fonts whole are not for these: each widget's page unpacks a copy of its
      // own, which took some 230 MB more. Cut down (fonts/widgets), they're widgets.css's alone;
      // but the name styles' one weight, which is the meter's.
      for (const s of sheetsOf(html)) {
        const said = bare(read(s));
        assert.ok(!/fonts\/(sora|jetbrains-mono)\//.test(said), `${f}: a whole font of the launcher's, by ${s}`);
        // (In quotes of either kind, or in none; "#grad-hp" is a part of the page itself.)
        const froms = [...said.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]+))\s*\)/gi)].map((m) => m[1] ?? m[2] ?? m[3]).filter((u) => !/^(data:|#)/.test(u));
        assert.deepEqual(froms, s === "widgets.css" ? CUT.map((n) => `fonts/widgets/${n}.woff2`) : f === "index.html" && s === "style.css" ? ["fonts/widgets/glass-cannon-names.woff2"] : [], `${f}: what ${s} fetches`);
      }
      // The widgets' look, last, so that it wins; in the meter the row styles win over it, and a
      // name's own style over those.
      const [mine, last] = [sheetsOf(html), f === "index.html" ? ["widgets.css", "rowstyles.css", "namestyles.css"] : ["widgets.css"]];
      assert.deepEqual(mine.slice(-last.length), last, `${f}: ${mine}`);
    }
    // And no page of the launcher's has it: theirs is pagekit.css.
    for (const f of files.filter((f) => f.endsWith(".html") && f !== "hud.html" && !widgets.includes(f))) assert.ok(!sheetsOf(read(f)).includes("widgets.css"), f);
  },

  "the cut-down fonts are small, and go by names of their own"() {
    const at = (n) => new URL(`../ui/fonts/widgets/${n}.woff2`, import.meta.url);
    const sizes = CUT.map((n) => readFileSync(at(n)).length);
    assert.ok(sizes[0] + sizes[1] < 60_000, `${sizes} bytes: each page has its own copy`);
    for (const n of CUT) assert.equal(readFileSync(at(n)).subarray(0, 4).toString("latin1"), "wOF2");
    // (On the overlay's page while it's arranged both pairs are there: one name for two files
    // would have the last sheet win.)
    const names = (css) => [...bare(css).matchAll(/@font-face \{[^}]*?font-family: "([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(names(read("widgets.css")), ["Glass Cannon Sans", "Glass Cannon Mono"]);
    assert.deepEqual(names(sheet), ["Sora", "JetBrains Mono"]);
    // Asked for only by a page that writes in them.
    const said = bare(read("widgets.css")).replace(/@font-face \{[^}]*\}/g, "");
    const uses = rulesOf(said).filter(([, b]) => Object.values(b).some((v) => /Glass Cannon/.test(v)));
    assert.deepEqual(uses.map(([s]) => s), [':root[data-font="launcher"]']);
  },

  // ---------------------------------------------------------------- the frame with the colours

  "the unseen frame has the five scripts in their order, nothing inline and no scene"() {
    const html = read("arrangelook.html");
    assert.deepEqual(scriptsOf(html), SCRIPTS);
    assert.deepEqual(sheetsOf(html), []);
    assert.equal((html.match(/<script\b/g) || []).length, SCRIPTS.length);
    for (const [, inside] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) assert.equal(inside, "");
    const said = html.replace(/<!--[\s\S]*?-->/g, "");
    assert.ok(!/<style|\sstyle=|\son\w+=/.test(said));
    assert.ok(!/id="scene"|<canvas/.test(said), "no #scene: an engine would be made");
    assert.match(said, /<div id="win"><\/div>/, "skin.js puts the look's classes on it");
  },

  async "it hands over the launcher's colours, takes a new look, and makes no engine"() {
    const doc = { on: {} };
    const html = read("arrangelook.html");
    const root = parse(html, doc);
    Object.assign(doc, { documentElement: root, getElementById: (id) => root.all().find((n) => n.id === id) || null, createElement: (t) => new Node(t, doc), addEventListener() {} });
    const none = (what) => () => assert.fail(what);
    const context = {
      console, document: doc, setTimeout, clearTimeout, URLSearchParams,
      setInterval: none("it has no clock"), requestAnimationFrame: none("nothing's drawn"), fetch: none("nothing's fetched"),
      matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, location: { search: "", pathname: "/arrangelook.html" },
      localStorage: { getItem: () => null, setItem() {} },
    };
    context.window = context.parent = context;
    vm.createContext(context);
    for (const f of scriptsOf(html)) {
      vm.runInContext(read(f), context, { filename: f });
      if (f === "scene.js") context.GCScene.create = none("one engine in the whole app, and it's the launcher's");
    }
    const skin = context.GCSkin;
    assert.ok(skin && typeof skin.start === "function", "handed to the page that made the frame");
    const [asked, heard, taken] = [[], {}, []];
    const colours = () => ["--acc", "--acc2", "--acc-ink", "--ground"].map((v) => root.props[v]);
    skin.follow(() => taken.push(colours()));
    const saved = { launcher_look: { scene: "eclipse" }, appearance: APPEARANCE() };
    skin.start(async (cmd) => (asked.push(cmd), saved[cmd]), (name, fn) => (heard[name] = fn));
    assert.deepEqual([asked, taken], [[], []], "nothing's asked before it's to show");
    await skin.stands({ showing: true });
    assert.deepEqual(asked.sort(), ["appearance", "launcher_look"], "read, and nothing saved");
    assert.equal(taken.length, 1);
    for (const c of taken[0]) assert.match(c, /^#[0-9a-f]{6}$/);
    // (By the scene's own two.)
    const its = context.GCScene.accents(vm.runInContext("GCLooks.engineOptions(GCLooks.settle({ scene: 'eclipse' }, GCScene.list()), GCScene.list(), true)", context));
    assert.deepEqual(taken[0].slice(0, 2), [its.acc, its.acc2]);
    heard["launcher-look"]({ payload: { scene: "moonlit" } });
    assert.equal(taken.length, 2);
    assert.notEqual(taken[1][0], taken[0][0], "another look has other colours");
    assert.equal(asked.length, 2, "and is not sent back");
  },

  // ---------------------------------------------------------------- a widget's settings in the panel

  "a settings page takes the look from a page without a #win, and Esc closes it"() {
    // The overlay: no #win, and so never the glass for a bright scene.
    const f = framed();
    f.context.GCInShell.dress(APPEARANCE());
    for (const [k, v] of Object.entries(f.colours)) assert.equal(f.root.props[k], v, k);
    const has = () => ["in-shell", "popped", "bright"].filter((c) => f.root.classList.contains(c));
    assert.deepEqual(has(), ["in-shell", "popped"]);
    // A page that was bright (it had been) isn't any more.
    f.root.classList.add("bright");
    f.context.GCInShell.dress(APPEARANCE());
    assert.deepEqual(has(), ["in-shell", "popped"]);
    f.press("a");
    assert.equal(f.back, 0);
    f.press("Escape");
    assert.equal(f.back, 1);
    // One that closes a list opened in it does that alone.
    f.doc.open = {};
    f.press("Escape");
    assert.equal(f.back, 1);
    // In the launcher, by its #win as before.
    for (const [win, bright] of [["glass-panels bright", true], ["glass-panels", false]]) {
      const g = framed({ win, popped: false });
      g.context.GCInShell.dress(APPEARANCE());
      assert.equal(g.root.classList.contains("bright"), bright, win);
      assert.equal(g.root.classList.contains("popped"), false);
    }
  },

  "its blocks don't rise in the panel, which is as tall as they say they are"() {
    // (Measured as they rose, they said 14 px too much: panel.js, tell.)
    const rises = (where) => {
      const f = framed(where);
      assert.equal(f.loads.length, 1);
      f.loads[0]();
      return f.root.classList.contains("enter");
    };
    assert.equal(rises({ popped: true, part: true }), false);
    // In the Widgets page, and a page in a window of its own, as before.
    assert.equal(rises({ win: "", popped: false, part: true }), true);
    assert.equal(rises({ win: "popout", popped: true, part: false }), true);
  },

  async "the bars to go between are there in the panel, and not twice in the launcher"() {
    const panel = await barPage("in-shell popped");
    assert.equal(panel.bars.hidden, false, "nothing else lists them there");
    assert.deepEqual(panel.bars.children.map((b) => b.textContent), ["Bar 1", "Bar 2", "Bar 3"]);
    panel.bars.children[1].fire("click");
    assert.deepEqual(panel.said.filter((m) => m.type === "gc-open-settings"), [{ type: "gc-open-settings", widget: "action-bar-2" }]);
    assert.equal((await barPage("in-shell")).bars.hidden, true, "the Widgets page has them beside it");
    assert.equal((await barPage("")).bars.hidden, false);
  },

  // ---------------------------------------------------------------- the app's side

  "a new look is told to the overlay only while it's arranged"() {
    // (By its source: there's no window to tell in a test.)
    const own = rust("launcherlook.rs").split("\n#[cfg(test)]\n")[0];
    const body = own.split("pub fn set_launcher_look(")[1].split("\n}\n")[0];
    const guarded = body.match(/\n    if app\.hud_editing\.load\(Ordering::SeqCst\) \{\n([\s\S]*?)\n    \}\n/);
    assert.ok(guarded, "asked whether it's being arranged");
    assert.match(guarded[1], /handle\.emit_to\(overlay, "launcher-look", look\.clone\(\)\)/);
    assert.equal(body.match(/emit/g).length, 1);
    // After the settings are let go of, and with the windows of their own told as well.
    const at = (what) => (assert.ok(body.includes(what), what), body.indexOf(what));
    assert.ok(at("s.save(") < at("\n    }\n") && at("\n    }\n") < at("hud_editing"), "nothing's told under the settings' lock");
    assert.ok(at("emit_to(") < at("crate::popout::tell_all("));
    assert.match(own, /use tauri::\{[^}]*\bEmitter\b/, "emit_to is the Emitter's");
  },

  "what's told to the overlay alone, as popout.rs reads it, isn't what a page listens for"() {
    // The Rust test the_pages_and_the_app_speak_of_the_same_things takes an event named right
    // after one of these for one only the overlay is told, and skin.js listens for this one.
    const all = readdirSync(new URL("../src/", import.meta.url)).filter((f) => f.endsWith(".rs")).map(rust).join("");
    const alone = new Set(["HUD", "hud::HUD", "crate::hud::HUD"].flatMap((to) => all.split(`emit_to(${to}, "`).slice(1).map((s) => s.split('"')[0])));
    assert.ok(alone.has("meter-changed") && alone.size >= 5, [...alone].join());
    const told = [...read("skin.js").matchAll(/listen\("([\w-]+)"/g)].map((m) => m[1]);
    assert.ok(told.includes("launcher-look"));
    for (const event of told) assert.ok(!alone.has(event), event);
  },
});
