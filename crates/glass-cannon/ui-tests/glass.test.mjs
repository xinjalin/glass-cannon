// A widget's own glass (frosted, tinted or clear), over the overlay's overall choice: node
// crates/glass-cannon/ui-tests/glass.test.mjs (exits non-zero on a failure).
//
// In four places: a widget's page takes its own (ui/theme.js), and no other page does; the
// overlay's page tells the app which widgets to put a frosted plate behind, and draws the three
// of its own by theirs (ui/hud.js, ui/hud.css); and the Glass row that sets it, over a widget's
// settings on the overlay (hud.js) and in the launcher's Widgets page (ui/widgetspage.js). The
// app's side of it (the command, the file) is Rust's to test.

import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, Node, flush, launcher, parse, read, run } from "./shellpage.mjs";

const hud = read("hud.js");
const constOf = (source, name) => source.match(new RegExp(`^const ${name} = (?:.*;$|[\\[{][\\s\\S]*?^[\\]}];$)`, "m"))[0];
const { SIDE_WIDGETS, LABELS, DRAWN_HERE, hasGlass } = new Function(`${["SIDE_WIDGETS", "LABELS", "DRAWN_HERE", "hasGlass"].map((n) => constOf(hud, n)).join("\n")}\nreturn { SIDE_WIDGETS, LABELS, DRAWN_HERE, hasGlass };`)();
const ALL = LABELS.map(([id]) => id);

// ---------------------------------------------------------------- the pages

class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    Object.assign(this.style, { removeProperty: (k) => delete this.props[k], getPropertyValue: (k) => this.props[k] ?? "" });
    if (this.contentWindow) this.contentWindow.postMessage = () => {};
  }
  // Where the page's script has put it.
  getBoundingClientRect() {
    const [left, top, width, height] = ["left", "top", "width", "height"].map((k) => parseFloat(this.style[k]) || 0);
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  get offsetHeight() { return this.hidden ? 0 : 100; }
  setPointerCapture() {}
  fire(type, more = {}) { return super.fire(type, { detail: 1, stopPropagation() {}, ...more }); }
}

// What theme.js makes of an appearance on a page: its root. `panel`: its body's name.
function dressed(appearance, { cls = "widget", panel, inShell = false } = {}) {
  const doc = { on: {} };
  const root = new PageNode("html", doc);
  root.className = cls;
  const body = new PageNode("body", doc);
  if (panel) body.dataset.panel = panel;
  Object.assign(doc, { documentElement: root, body, getElementById: () => null });
  const context = { console, document: doc, setTimeout, performance };
  // The root's variables as theme.css has them for its theme, under what's set on it.
  const themes = read("theme.css");
  const value = (k) => {
    const own = root.props[k] ?? { ...ruleOf(themes, ":root"), ...ruleOf(themes, `[data-theme="${root.dataset.theme}"]`) }[k] ?? "";
    const from = own.match(/^var\((--[\w-]+)\)$/);
    return from ? value(from[1]) : own;
  };
  context.getComputedStyle = () => ({ getPropertyValue: value });
  if (inShell) context.GCInShell = { dress: (a) => a };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read("theme.js"), context, { filename: "theme.js" });
  for (const a of [appearance].flat()) context.applyAppearance(a);
  return root;
}
const look = (more = {}) => ({ ...APPEARANCE(), backdrop: "frosted", row_style: "blocks", ...more });

// The overlay's page, whole: hud.html with its own scripts, and an app that keeps the glass.
async function overlay({ on = [], appearance = look(), fails = null } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read("hud.html"), doc, PageNode);
  const body = new PageNode("body", doc);
  Object.assign(doc, {
    documentElement: root, body, head: new PageNode("head", doc),
    getElementById: (id) => root.all().find((n) => n.id === id) || null, createElement: (t) => new PageNode(t, doc),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
  });
  const heard = {};
  const messages = [];
  const calls = [];
  const timers = [];
  const p = { root, doc, calls, appearance, $: doc.getElementById };
  p.tell = async (name, payload) => {
    for (const fn of heard[name] || []) fn({ payload: structuredClone(payload) });
    await flush();
  };
  const answers = {
    appearance: () => p.appearance, widgets_shown: () => on, widgets_fading: () => [], hud_batchable: () => [],
    set_widget_glass({ name, glass }) {
      if (fails) throw fails;
      const { [name]: _, ...rest } = p.appearance.glass || {};
      p.appearance = { ...p.appearance, glass: glass ? { ...rest, [name]: glass } : rest };
      p.tell("appearance", p.appearance);
      return p.appearance;
    },
  };
  const context = {
    console, document: doc, structuredClone, performance, devicePixelRatio: 1, innerWidth: 1920, innerHeight: 1080,
    localStorage: { getItem: () => null, setItem() {} }, CSS: { escape: (s) => s },
    // (Run by the test, all at once: none of what's here goes by how long they take.)
    setTimeout: (fn) => timers.push(fn), clearTimeout: (id) => id && (timers[id - 1] = null), setInterval: () => 0, clearInterval() {},
    addEventListener: (type, fn) => type === "message" && messages.push(fn),
    __TAURI__: {
      core: { invoke: async (cmd, args) => (calls.push([cmd, args && structuredClone(args)]), answers[cmd] ? answers[cmd](args) : null) },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
    },
  };
  context.window = context;
  vm.createContext(context);
  for (const f of ["theme.js", "lineups.js", "hud.js"]) vm.runInContext(read(f), context, { filename: f });
  await flush();
  return Object.assign(p, {
    widget: (id) => root.querySelector(`.widget[data-widget="${id}"]`),
    glass: (id) => p.widget(id).dataset.glass,
    // The last boxes sent, and of which widgets the panels are.
    rects: () => calls.filter(([c]) => c === "hud_rects").map(([, a]) => a),
    plated: () => p.rects().at(-1).panels.map((r) => ALL.find((id) => p.widget(id) && !p.widget(id).hidden && ["left", "top", "width", "height"].every((k, i) => Math.abs(p.widget(id).getBoundingClientRect()[k] - [r.x, r.y, r.width, r.height][i]) < 0.01))),
    message: async (data) => { for (const fn of messages) fn({ data }); await flush(); },
    async timers() { for (const fn of timers.splice(0)) if (fn) fn(); await flush(); },
    async arrange() {
      await p.tell("hud-edit", true);
      // (The launcher's look given up on: there's no such frame here.)
      await p.timers();
      return p;
    },
    async open(id) { p.widget(id).querySelector(".gear").click(); await flush(); },
    row: () => p.$("widget-panel-glass"),
    choices: () => p.$("widget-panel-glasses").children.filter((b) => !b.hidden).map((b) => b.textContent),
    chosen: () => p.$("widget-panel-glasses").children.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent),
    async choose(word) { p.$("widget-panel-glasses").children.find((b) => b.textContent === word).click(); await flush(); },
    sent: () => calls.filter(([c]) => c === "set_widget_glass").map(([, a]) => a),
  });
}

const rulesOf = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => [s.trim(), Object.fromEntries(b.split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]))]);
const ruleOf = (css, selector) => Object.assign({}, ...rulesOf(css).filter(([s]) => s === selector).map(([, b]) => b));

await run({
  // ---------------------------------------------------------------- a widget's own page

  "a widget's page has its own glass, or else the overall one"() {
    const own = { glass: { party: "clear", meter: "tinted" } };
    const at = (a, of) => dressed(a, of).dataset.backdrop;
    assert.equal(at(look(own), { panel: "party" }), "clear");
    assert.equal(at(look(own), { panel: "timers" }), "frosted");
    // The meter's page has no name on it.
    assert.equal(at(look(own)), "tinted");
    assert.equal(at(look({ ...own, backdrop: "clear" }), { panel: "timers" }), "clear");
    // An appearance from before there was any, and one with none.
    assert.equal(at(look(), { panel: "party" }), "frosted");
    assert.equal(at(look({ glass: {} }), { panel: "party" }), "frosted");
    // Changed, and taken back.
    assert.equal(at([look(), look(own)], { panel: "party" }), "clear");
    assert.equal(at([look(own), look({ glass: {} })], { panel: "party" }), "frosted");
  },

  "the settings pages and the launcher's go by the overall one"() {
    const a = look({ glass: Object.fromEntries(ALL.map((id) => [id, "clear"])) });
    const at = (of) => dressed(a, of).dataset.backdrop;
    assert.equal(at({ cls: "widget kit", panel: "party-settings" }), "frosted");
    // (The settings page, as a widget's too, has no name on it either: not the meter's.)
    assert.equal(at({ cls: "kit" }), "frosted");
    assert.equal(at({ cls: "kit framed" }), "frosted");
    assert.equal(at({ cls: "widget kit" }), "frosted");
    assert.equal(at({ cls: "widget", panel: "party", inShell: true }), "frosted");
    // The overlay's own page.
    assert.equal(at({ cls: "" }), "frosted");
  },

  "its text's shadow goes by its own glass"() {
    const shadow = (a, panel = "party") => dressed(look(a), { panel }).props["--shadow"];
    const glass = { party: "clear" };
    assert.equal(shadow({ glass }), undefined, "theme.css's, by data-backdrop");
    const heavy = "0 0 2px rgba(255, 0, 0, 0.95), 0 1px 3px rgba(255, 0, 0, 0.85)";
    assert.equal(shadow({ glass, edge_color: "#ff0000" }), heavy);
    assert.equal(shadow({ glass, edge_color: "#ff0000" }, "timers"), "0 1px 2px rgba(255, 0, 0, 0.55)");
    assert.equal(shadow({ glass, text_edge: "none" }), "none");
    // For the overlay's page, both; and gone with the edge.
    const both = (...a) => ["--shadow-ground", "--shadow-clear"].map((v) => dressed(a.map(look), { cls: "" }).props[v]);
    assert.deepEqual(both({ edge_color: "#ff0000" }), ["0 1px 2px rgba(255, 0, 0, 0.55)", heavy]);
    assert.deepEqual(both({ text_edge: "none" }), ["none", "none"]);
    assert.deepEqual(both({ text_edge: "none" }, {}), [undefined, undefined]);
  },

  "a text edge is round the drawn signs too: a filter for each of its shadows, as one can't have them all"() {
    const sign = (...a) => ["--sign-edge", "--sign-edge-ground", "--sign-edge-clear"].map((v) => dressed(a.map(look), { panel: "party" }).props[v]);
    const c = "#0044ff";
    const line = `drop-shadow(-1px 0 0 ${c}) drop-shadow(1px 0 0 ${c}) drop-shadow(0 -1px 0 ${c}) drop-shadow(0 1px 0 ${c})`;
    assert.deepEqual(sign({ text_edge: "outline", edge_color: c }), [line, line, line]);
    assert.equal(sign({ text_edge: "raised" })[0], "drop-shadow(1px 1px 0 #000000) drop-shadow(-1px -1px 0 rgba(255, 255, 255, 0.25))");
    assert.deepEqual(sign({ text_edge: "none" }), ["none", "none", "none"]);
    const soft = "drop-shadow(0 1px 2px rgba(255, 0, 0, 0.55))", firm = "drop-shadow(0 0 2px rgba(255, 0, 0, 0.95)) drop-shadow(0 1px 3px rgba(255, 0, 0, 0.85))";
    assert.deepEqual(sign({ edge_color: "#ff0000" }), [soft, soft, firm]);
    assert.equal(sign({ edge_color: "#ff0000", glass: { party: "clear" } })[0], firm);
    assert.deepEqual(sign({ text_edge: "outline" }, {}), [undefined, undefined, undefined], "gone with the edge");
  },

  "frosted glass keeps its tint where the words on it are dark: a light one over a dark game was a mid grey"() {
    const theme = read("theme.css");
    const dark = 'html.widget[data-backdrop="frosted"]';
    const share = (at) => ruleOf(theme, at)["--tint"];
    assert.equal(share(dark), "rgba(var(--tint-rgb), calc(var(--alpha) * 0.55))");
    assert.equal(share(`${dark}:is([data-theme="seafoam-light"], [data-own~="turned"])`), "rgba(var(--tint-rgb), calc(var(--alpha) + 0.1))");
    // The Settings preview too.
    const preview = read("settings.css");
    for (const tint of ["* 0.55", "+ 0.1"]) assert.ok(preview.includes(`> .st-hud { background: rgba(var(--tint-rgb), calc(var(--alpha) ${tint}));`), tint);
  },

  "the ledger's look is on the page only with the ledger"() {
    const at = (...a) => dressed(a.map(look)).getAttribute("data-ledger");
    assert.equal(at({ row_style: "ledger", ledger_look: "sheet" }), "sheet");
    assert.equal(at({ row_style: "ledger" }), "table");
    assert.equal(at({ row_style: "blocks", ledger_look: "sheet" }), null);
    assert.equal(at({ row_style: "ledger", ledger_look: "sheet" }, { row_style: "fill", ledger_look: "sheet" }), null);
  },

  // ---------------------------------------------------------------- the overlay's page

  async "only the frosted widgets get a plate"() {
    const on = ["meter", "party", "timers", "cooldowns", "vitals", "boss-timers"];
    const p = await overlay({ on, appearance: look({ glass: { party: "clear", timers: "tinted" } }) });
    assert.deepEqual(p.plated(), ["meter", "cooldowns"], "none for a bare one, or one drawn in the page");
    assert.deepEqual(on.map(p.glass), ["frosted", "clear", "tinted", "frosted", "frosted", "frosted"]);
    // Overall something else: only the ones frosted by themselves.
    const q = await overlay({ on, appearance: look({ backdrop: "tinted", glass: { party: "frosted" } }) });
    assert.deepEqual(q.plated(), ["party"]);
    assert.ok(q.rects().at(-1).meter, "the meter's box goes all the same: a lobby's plate is the app's to decide");
    const none = await overlay({ on, appearance: look({ backdrop: "clear" }) });
    assert.deepEqual(none.plated(), []);
  },

  async "the character notice has a plate only while its page has something to say"() {
    const p = await overlay({ on: ["meter", "character-notice"] });
    const says = (empty) => p.message({ type: "gc-empty", widget: "character-notice", empty });
    // (Whatever the empty notes are set to: this is no note.)
    assert.ok(!p.root.classList.contains("quiet-notes"));
    assert.deepEqual([p.plated(), p.rects().at(-1).drawn.length], [["meter"], 1], "not before it has said anything");
    await says(true);
    assert.deepEqual(p.plated(), ["meter"]);
    await says(false);
    assert.deepEqual([p.plated(), p.rects().at(-1).drawn.length], [["meter", "character-notice"], 2]);
    // It never takes the mouse, shown or not.
    assert.equal(p.rects().at(-1).rects.length, 1, "the meter's alone");
    await says(true);
    assert.deepEqual([p.plated(), p.rects().at(-1).rects.length], [["meter"], 1]);
    // On clear glass none, as any other.
    await p.tell("appearance", (p.appearance = look({ glass: { "character-notice": "clear" } })));
    await says(false);
    assert.deepEqual(p.plated(), ["meter"]);
  },

  async "a change of one widget's glass sends new boxes, and the same again none"() {
    const p = await overlay({ on: ["meter", "party"] });
    assert.deepEqual(p.plated(), ["meter", "party"]);
    const change = async (glass) => {
      const before = p.rects().length;
      await p.tell("appearance", (p.appearance = look({ glass })));
      return p.rects().length - before;
    };
    assert.equal(await change({ party: "tinted" }), 1);
    assert.deepEqual(p.plated(), ["meter"]);
    assert.equal(await change({ party: "tinted" }), 0);
    // (Neither had a plate: nothing to say.)
    assert.equal(await change({ party: "clear" }), 0);
    assert.equal(p.glass("party"), "clear");
    assert.equal(await change({}), 1);
    assert.deepEqual(p.plated(), ["meter", "party"]);
    // By way of the meter's page, whichever comes first.
    await p.message({ type: "gc-boss", boss: { appearance: look({ glass: { meter: "clear" } }), ahead: { upcoming: [] } } });
    assert.deepEqual([p.plated(), p.glass("meter"), p.root.dataset.backdrop], [["party"], "clear", "frosted"], "and the page keeps the overall one");
  },

  async "a widget turned on later has its glass from the start"() {
    const p = await overlay({ on: ["meter"], appearance: look({ glass: { party: "tinted", target: "frosted" }, backdrop: "clear" }) });
    await p.tell("hud-widgets", ["meter", "party", "target", "cubes"]);
    assert.deepEqual(["meter", "party", "target", "cubes"].map(p.glass), ["clear", "tinted", "frosted", "clear"]);
    assert.deepEqual(p.plated(), ["target"]);
  },

  async "with no appearance to go by, there's no plate and no harm"() {
    for (const appearance of [null, {}]) {
      const p = await overlay({ on: ["meter", "party"], appearance });
      assert.deepEqual(p.plated(), []);
      await p.arrange();
      await p.open("party");
      assert.equal(p.$("widget-panel").hidden, false);
    }
  },

  // ---------------------------------------------------------------- the three drawn there

  "on clear glass the light theme's own colours turn dark's, but not in a colour picked by hand"() {
    const light = { theme: "seafoam-light", backdrop: "tinted", number_color: "#203040" };
    const numbers = (more, page = { panel: "party" }) => dressed(look({ ...light, ...more }), page).props["--accent-2"];
    const onPale = numbers({});
    assert.equal(onPale, "#203040", "dark enough for the pale glass as it is");
    const onDark = numbers({ glass: { party: "clear" } });
    assert.notEqual(onDark, onPale, "made light for the game");
    assert.equal(onDark, numbers({ theme: "seafoam", backdrop: "clear" }));
    // (Text that's see-through, or in a pale colour, is on the dark side as before: the words change, and nothing round them.)
    for (const mine of [{ text_opacity: 80 }, { text_color: "#ffe9c0" }, { text_color: "#ffe9c0", text_opacity: 40 }]) assert.equal(numbers({ glass: { party: "clear" }, ...mine }), onDark, JSON.stringify(mine));
    for (const mine of [{ text_color: "#101820" }, { text_color: "#101820", text_opacity: 80 }, { background_color: "#f0f0f0" }]) assert.equal(numbers({ glass: { party: "clear" }, ...mine }), onPale, JSON.stringify(mine));
    const worn = (more, page = { panel: "party" }) => dressed(look({ ...light, ...more }), page).dataset.theme;
    assert.deepEqual([worn({}), worn({ glass: { party: "clear" } }), worn({ backdrop: "clear", glass: { party: "frosted" } }), worn({ backdrop: "clear", text_color: "#101820" })], ["seafoam-light", "seafoam", "seafoam-light", "seafoam-light"]);
    assert.equal(worn({ backdrop: "clear" }, { cls: "" }), "seafoam-light", "the overlay's own page: widgets.css sees to its three");
    // A page that's no widget has the launcher's glass, whatever the overlay's is.
    assert.equal(numbers({ backdrop: "clear" }, { cls: "widget kit", panel: "party" }), onPale);
  },

  "a page says which font and colours are the player's own"() {
    const says = (more) => { const { dataset, props } = dressed(look(more), { panel: "party" }); return [dataset.font, dataset.own, props["--mono"]]; };
    const [font, own, mono] = says({ font: "Launcher" });
    assert.deepEqual([font, own], ["launcher", ""]);
    assert.match(mono, /^"Glass Cannon Sans", /);
    assert.ok(!mono.includes("Launcher"), "that's no font's name");
    const mine = says({ font: "Calibri Light", text_color: "#ffffff", number_color: "#ffffff", line_color: "#ffffff", fill_color: "#ffffff", background_color: "#000000" });
    // (An accent and fills are in the theme's own variables: no rule needs a word for them. Lines are
    // too, but quiet colours leave a theme's out and a picked one in.)
    // (A text colour says which side it's on as well, pale or dark: the light theme on clear glass asks.)
    assert.deepEqual(mine.slice(0, 2), [undefined, "text pale numbers lines ground"]);
    assert.equal(says({ font: "Arial", hp_color: "#ffffff", mp_color: "#ffffff" })[1], "hp mp");
    assert.equal(says({ font: "Arial", ok_color: "#ffffff", warn_color: "#ffffff", bad_color: "#ffffff" })[1], "", "a state's needs none either");
    assert.equal(says({ font: "Arial", text_color: "#102030" })[1], "text dark");
    assert.match(mine[2], /^"Calibri Light", "Cascadia Mono"/);
    assert.equal(says({ font: "Arial", text_opacity: 70 })[1], "text");
    // The text's edge too: its kind, or the theme's in another colour.
    for (const edge of ["none", "shadow", "outline", "raised", "depressed"]) assert.equal(says({ text_edge: edge })[1], "edge", edge);
    assert.equal(says({ text_edge: "theme", edge_color: "#ff0000" })[1], "edge");
    assert.equal(says({ text_edge: "theme", edge_color: "#000000" })[1], "");
    // And back again, on the same page.
    const { dataset } = dressed([look({ font: "Launcher", fill_color: "#ffffff" }), look({ font: "Arial" })], { panel: "party" });
    assert.deepEqual([dataset.font, dataset.own], [undefined, ""]);
  },

  "a pale glass colour of the player's own: a dark ground and edge for pale words, and the theme's marks made dark for dark ones"() {
    const of = (more) => { const { dataset, props } = dressed(look({ theme: "night", backdrop: "tinted", ...more }), { panel: "party" }); return { theme: dataset.theme, own: dataset.own, ...props }; };
    const rgb = (s) => (s.startsWith("#") ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) : s.split(", ").map(Number));
    const contrast = (a, b) => {
      const lum = (s) => { const [r, g, b] = rgb(s).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const GROUND = { "--card-own": undefined, "--halo-own": undefined };
    const has = (r) => Object.fromEntries(Object.keys(GROUND).map((k) => [k, r[k]]));
    // A dark one, or none: nothing to do.
    for (const more of [{}, { background_color: "#0c1821" }, { background_color: "#0c1821", text_color: "#c00000" }]) {
      const r = of(more);
      assert.deepEqual([has(r), r["--shadow"], r["--ok"]], [GROUND, undefined, undefined], JSON.stringify(more));
      assert.doesNotMatch(r.own, /close|turned/);
    }
    // A middling one (grey, teal, amber) isn't pale, but pale words standing on the game are lost
    // in a card or halo of its colour all the same: those are made dark, and nothing else is.
    for (const glass of ["#808080", "#2a8f8f", "#b07a10"]) {
      const mid = of({ background_color: glass });
      assert.equal(mid.own, "ground", glass);
      assert.equal(mid["--tint-rgb"], rgb(glass).join(", "), "the glass is as picked");
      for (const words of ["#d4d4d5", "#fcb2b4"]) {
        assert.ok(contrast(words, mid["--card-own"]) >= 3, `${glass}: ${words} on the card ${contrast(words, mid["--card-own"])}`);
        assert.ok(contrast(words, mid["--halo-own"]) >= 7, `${glass}: ${words} in the halo`);
      }
      // (With dark words of the player's own on it, it's left as it is.)
      assert.deepEqual(has(of({ background_color: glass, text_color: "#202428" })), GROUND, glass);
    }
    for (const glass of ["#ffffff", "#e8e8e8", "#f7c6d8", "#ffff80", "#00ff66"]) {
      const pale = of({ background_color: glass });
      assert.equal(pale.own, "ground close", glass);
      assert.equal(pale["--tint-rgb"], rgb(glass).join(", "), "the glass is as picked");
      // (The night theme's own words and figures.)
      for (const words of ["#d4d4d5", "#fcb2b4"]) {
        assert.ok(contrast(words, pale["--card-own"]) >= 3, `${glass}: ${words} on the card ${contrast(words, pale["--card-own"])}`);
        assert.ok(contrast(words, pale["--halo-own"]) >= 7, `${glass}: ${words} in the halo`);
      }
      assert.match(pale["--shadow"], /^0 0 1px rgba\(0, 0, 0, 0\.9\)/);
      assert.equal(pale["--accent"], undefined, "marks go with the words");
      const dark = of({ background_color: glass, text_color: "#202428" });
      assert.equal(dark.own, "text dark ground turned", glass);
      assert.deepEqual(has(dark), GROUND);
      assert.match(dark["--shadow"], /rgba\(255, 255, 255/);
      // (On a glass with a colour of its own even black has less to give.)
      const least = /^#(..)\1\1$/.test(glass) ? 4.5 : 3.5;
      if (glass !== "#00ff66") for (const v of ["--accent", "--accent-2", "--ok", "--warn", "--bad"]) assert.ok(contrast(dark[v], glass) >= least, `${glass}: ${v} ${dark[v]} ${contrast(dark[v], glass)}`);
      // Its fills stay the theme's, with their words.
      assert.deepEqual([dark["--accent-fill"], dark["--ink"]], ["#c397d8", undefined]);
    }
    const light = { background_color: "#ffffff", text_color: "#202428" };
    // A picked accent is the fill too in a theme of one colour, with words that read on it; not in a palette's.
    const one = of({ ...light, accent_color: "#204080" });
    assert.deepEqual([one["--accent"], one["--accent-fill"], one["--ink"]], ["#204080", "#204080", "#fff7f3"]);
    const palette = of({ ...light, theme: "teal", accent_color: "#204080" });
    assert.deepEqual([palette["--accent-fill"], palette["--ink"]], ["#124559", undefined]);
    assert.deepEqual([of({ ...light, fill_color: "#ff0000" })["--accent-fill"], of({ ...light, number_color: "#ffff00" })["--accent-2"]], ["#ff0000", "#cccc00"]);
    // An edge picked by hand is what it is, and all of it goes again with the colour.
    assert.match(of({ background_color: "#ffffff", text_edge: "outline", edge_color: "#ff0000" })["--shadow"], /^-1px 0 0 #ff0000/);
    const { dataset, props } = dressed([look({ ...light, theme: "night" }), look({ theme: "night" })], { panel: "party" });
    assert.deepEqual([dataset.own, props["--ok"], props["--accent"], props["--accent-fill"], props["--shadow"]], ["", undefined, undefined, undefined, undefined]);
    // The light theme is worn on a pale glass with dark words, and is its dark side on any other.
    const worn = (more, page) => dressed(look({ theme: "seafoam-light", backdrop: "tinted", ...more }), page || { panel: "party" }).dataset.theme;
    assert.deepEqual(["#f0f0f0", "#101418"].map((background_color) => worn({ background_color })), ["seafoam-light", "seafoam"]);
    assert.equal(worn({ background_color: "#f0f0f0", text_color: "#ffffff" }), "seafoam");
    assert.equal(worn({ background_color: "#101418" }, { cls: "" }), "seafoam", "the overlay's own page as well: its three have the same glass colour");
  },

  "the states' colours of the player's own are made to read, on pale glass by contrast; the HP and MP bars' are as picked, and all go again"() {
    const of = (more, page = { panel: "party" }) => dressed([more].flat().map((m) => look({ theme: "night", backdrop: "tinted", ...m })), page).props;
    const STATES = { ok_color: "--ok", warn_color: "--warn", bad_color: "--bad" };
    const light = { theme: "seafoam-light" };
    const pale = { background_color: "#e8e8e8", text_color: "#202428" };
    for (const [field, v] of Object.entries(STATES)) {
      for (const picked of ["#10306a", "#ffe9c0", "#0060ff"]) {
        for (const look of [{}, light, pale, { ...light, background_color: "#0c1821" }, { background_color: "#e8e8e8" }]) {
          const p = of({ ...look, [field]: picked, accent_color: picked });
          // As an accent is, but on pale glass with dark words a pale one is darker still (below).
          if (picked !== "#ffe9c0" || (look !== light && look !== pale)) assert.equal(p[v], p["--accent"], `${field} ${picked} ${JSON.stringify(look)}`);
          else assert.notEqual(p[v], p["--accent"], field);
          // For what stands on an icon or the game: light in every theme.
          assert.equal(p[`${v}-own`], of({ [field]: picked })[v], `${field} ${picked} on something dark`);
        }
      }
      // Not for a light theme's own page on clear glass, whose glass is the game.
      assert.equal(of({ ...light, backdrop: "clear", [field]: "#10306a" })[v], of({ [field]: "#10306a" })[v]);
      for (const none of ["theme", undefined, "red", "#12"]) assert.deepEqual([of({ [field]: none })[v], of({ [field]: none })[`${v}-own`]], [undefined, undefined], String(none));
    }
    for (const [field, v] of [["hp_color", "--hp"], ["mp_color", "--mp"]]) {
      for (const look of [{}, light, pale]) assert.equal(of({ ...look, [field]: "#10306a" })[v], "#10306a", field);
      assert.equal(of({ [field]: "theme" })[v], undefined);
      // No danger colour of the player's own is an HP bar's.
      assert.equal(of({ bad_color: "#a020c0" })[v], undefined);
    }
    // On pale glass with dark words the theme's own HP red is made dark with its danger colour, as it was.
    assert.equal(of(pale)["--hp"], of(pale)["--bad"]);
    // And the gold of its stars and the red of a cube, which no picked warning or danger colour is.
    assert.deepEqual([of(pale)["--star"], of(pale)["--cube-red"]], [of(pale)["--warn"], of(pale)["--bad"]]);
    assert.ok(of(pale)["--star"]);
    for (const look of [{}, light, pale]) assert.deepEqual(["--star", "--cube-red"].map((v) => of({ ...look, warn_color: "#b400ff", bad_color: "#00c8e5" })[v]), ["--star", "--cube-red"].map((v) => of(look)[v]));
    const all = { ok_color: "#1f6fd0", warn_color: "#e07000", bad_color: "#a020c0", hp_color: "#2fae5a", mp_color: "#8a5cff", line_strength: "strong", color_amount: "bold" };
    assert.deepEqual(of([all, {}]), of({}), "all of it gone again");
  },

  "a state's colour picked for pale glass stands out from it as the light theme's own do, its hue kept: every one offered, and any other"() {
    const rgb = (s) => (s.startsWith("#") ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) : s.split(", ").map(Number));
    const lum = (s) => { const [r, g, b] = rgb(s).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const hue = (s) => { const [r, g, b] = rgb(s), max = Math.max(r, g, b), d = max - Math.min(r, g, b); return d ? 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) : 0; };
    const seafoam = ruleOf(read("theme.css"), '[data-theme="seafoam-light"]');
    const own = Math.min(...["--ok", "--warn", "--bad"].map((v) => contrast(seafoam[v], seafoam["--tint-rgb"])));
    assert.ok(own >= 4.8, `${own}`);
    const offered = [...read("settings.js").matchAll(/\["(?:good|warning|danger)", "(\w+)", "\w+", \[(.*)\]\],\r?\n/g)].map(([, field, all]) => [field, [...all.matchAll(/"(#[0-9a-f]{6})"/g)].map((m) => m[1])]);
    assert.deepEqual(offered.map(([field, all]) => [field, all.length]), [["ok_color", 6], ["warn_color", 6], ["bad_color", 6]]);
    const glasses = [[{ theme: "seafoam-light" }, seafoam["--tint-rgb"]], [{ theme: "seafoam-light", background_color: "#f7c6d8" }, "#f7c6d8"], [{ theme: "night", background_color: "#e8e8e8", text_color: "#202428" }, "#e8e8e8"]];
    for (const [field, all] of offered) for (const picked of [...all, "#00ffee", "#ffff00", "#7cc7ff"]) for (const [on, glass] of glasses) {
      const { props } = dressed(look({ backdrop: "tinted", ...on, [field]: picked }), { panel: "party" });
      const worn = props[`--${field.split("_")[0]}`];
      assert.ok(contrast(worn, glass) >= own - 0.05, `${field} ${picked} on ${glass}: ${worn} ${contrast(worn, glass)}`);
      const off = Math.abs(hue(worn) - hue(picked));
      assert.ok(Math.min(off, 360 - off) < 3, `${picked}: ${worn}`);
    }
    // On a glass that's hardly pale it's still a colour, not black.
    const middling = dressed(look({ theme: "night", background_color: "#949494", text_color: "#101010", warn_color: "#ffae3d" }), { panel: "party" }).props["--warn"];
    assert.ok(lum(middling) > 0.07, middling);
  },

  "how strong the lines are and how much of the colours is worn: a word each on the page, none for the usual"() {
    const at = (...a) => { const { dataset } = dressed(a.map((m) => look(m)), { panel: "party" }); return [dataset.lines, dataset.amount]; };
    assert.deepEqual(at({}), [undefined, undefined], "an appearance from before there was any");
    assert.deepEqual(at({ line_strength: "normal", color_amount: "themed" }), [undefined, undefined]);
    assert.deepEqual(at({ line_strength: "faint", color_amount: "quiet" }), ["faint", "quiet"]);
    assert.deepEqual(at({ line_strength: "strong", color_amount: "bold" }), ["strong", "bold"]);
    assert.deepEqual(at({ line_strength: "loud", color_amount: 3 }), [undefined, undefined]);
    assert.deepEqual(at({ line_strength: "strong", color_amount: "bold" }, { line_strength: "normal", color_amount: "themed" }), [undefined, undefined], "and gone again");
    // Quiet figures are the words': not a theme of one's own colour's, nor a pale glass's dark ones; but one picked.
    const numbers = (more) => dressed(look({ color_amount: "quiet", ...more }), { panel: "party" }).props["--accent-2"];
    for (const more of [{ theme: "#ff5fa2" }, { background_color: "#ffffff", text_color: "#202428" }]) assert.equal(numbers(more), undefined, JSON.stringify(more));
    assert.equal(numbers({ theme: "#ff5fa2", number_color: "#ffd400" }), dressed(look({ number_color: "#ffd400" })).props["--accent-2"]);
  },

  "none of these are the launcher's: not in a page of its own, nor in the black market's small window"() {
    const all = { ok_color: "#1f6fd0", warn_color: "#e07000", bad_color: "#a020c0", hp_color: "#2fae5a", mp_color: "#8a5cff", line_strength: "strong", color_amount: "bold" };
    for (const page of [{ cls: "widget kit", panel: "party", inShell: true }, { cls: "", inShell: true }, { cls: "kit" }]) {
      const [plain, chosen] = [look(), look(all)].map((a) => dressed(a, page));
      assert.deepEqual(chosen.props, plain.props, page.cls);
      assert.deepEqual({ ...chosen.dataset }, { ...plain.dataset }, page.cls);
    }
    // The overlay's own page has them, for the three drawn there and the rest's names.
    const { dataset, props } = dressed(look(all), { cls: "" });
    assert.deepEqual([dataset.lines, dataset.amount, props["--hp"]], ["strong", "bold", "#2fae5a"]);
  },

  "each kind of glass says its own tint and shadow again, the light theme's too"() {
    const [own, theme] = [read("hud.css"), read("theme.css")];
    const of = (kind) => ruleOf(own, `.widget[data-glass="${kind}"]`);
    assert.equal(of("tinted")["--tint"], ruleOf(theme, ":root")["--tint"]);
    assert.equal(of("frosted")["--tint"], ruleOf(own, '[data-backdrop="frosted"]')["--tint"]);
    assert.equal(of("clear")["--tint"], ruleOf(theme, '[data-backdrop="clear"]')["--tint"]);
    // (A shadow comes down as it was worked out: said again, or it's the page's.)
    assert.deepEqual(ruleOf(own, ".widget[data-glass]"), { "--shadow": "var(--shadow-ground)", "--sign-edge": "var(--sign-edge-ground)", "text-shadow": "var(--shadow)" });
    assert.deepEqual([of("clear")["--shadow"], of("clear")["--sign-edge"]], ["var(--shadow-clear)", "var(--sign-edge-clear)"]);
    // What a widget of this page turns to on clear glass is Seafoam, as theme.css has it.
    const widgets = read("widgets.css");
    // (Not with a dark text colour or a glass colour of the player's own: how opaque the text is
    // set, or a pale text colour, turns nothing back.)
    const dark = ruleOf(widgets, `[data-theme="seafoam-light"]:not([data-own~="dark"], [data-own~="ground"]) .widget[data-glass="clear"]`);
    const seafoam = { ...ruleOf(theme, ":root"), ...ruleOf(theme, '[data-theme="seafoam"]') };
    assert.equal(dark["--tint-rgb"], seafoam["--tint-rgb"]);
    // (A state's colour of the player's own wins there too, made light for it: theme.js.)
    for (const v of ["--ok", "--warn", "--bad"]) assert.equal(dark[v], `var(${v}-own, ${seafoam[v]})`, v);
    // Its words are Seafoam's too, as opaque as the player set them (theme.js, --text-alpha),
    // unless they picked a pale colour for them.
    const words = ruleOf(widgets, `[data-theme="seafoam-light"]:not([data-own~="dark"], [data-own~="pale"], [data-own~="ground"]) .widget[data-glass="clear"]`);
    const pale = [1, 3, 5].map((i) => parseInt(seafoam["--text"].slice(i, i + 2), 16)).join(", ");
    assert.equal(words["--text"], `rgba(${pale}, var(--text-alpha, 1))`);
    for (const [v, a] of [["--muted", "0.78"], ["--faint", "0.55"]]) {
      assert.equal(seafoam[v], `rgba(${pale}, ${a})`, v);
      assert.equal(words[v], `rgba(${pale}, calc(${a} * var(--text-alpha, 1)))`, v);
    }
    // The shadow on a tint is theme.css's; on none it's the widgets' own pages' (widgets.css).
    const light = '[data-theme="seafoam-light"]';
    for (const at of [":root", light]) assert.equal(ruleOf(own, at)["--shadow-ground"], ruleOf(theme, at)["--shadow"], at);
    const clear = ruleOf(widgets, 'html.widget[data-backdrop="clear"]')["--shadow"];
    assert.ok(clear);
    assert.equal(ruleOf(own, ":root")["--shadow-clear"], clear);
    // On the light theme too, whose words turn pale there; but in a dark colour of the player's
    // own, or on a glass colour of theirs, they don't, and keep their pale halo.
    const lightClear = 'html.widget[data-theme="seafoam-light"][data-backdrop="clear"]';
    const OWN = '[data-own~="dark"], [data-own~="ground"]';
    assert.equal(ruleOf(own, `${light}:is(${OWN})`)["--shadow-clear"], ruleOf(theme, `${light}[data-backdrop="clear"]`)["--shadow"]);
    assert.equal(ruleOf(widgets, lightClear)["--shadow"], ruleOf(theme, `${light}[data-backdrop="clear"]`)["--shadow"]);
    // theme.css's own rules for the page's glass mustn't take the sections for pages.
    assert.ok(!/closest\(".widget"\)\.dataset\.backdrop|el\.dataset\.backdrop/.test(hud));
  },

  // ---------------------------------------------------------------- the row on the overlay

  async "the Glass row says what a widget has, and sends what's chosen"() {
    const p = await (await overlay({ on: ["meter", "party"], appearance: look({ glass: { party: "tinted" } }) })).arrange();
    await p.open("party");
    assert.deepEqual([p.row().hidden, p.choices(), p.chosen()], [false, ["Overall", "Frosted", "Tinted", "Clear"], ["Tinted"]]);
    assert.match(p.$("widget-panel-frame").src, /^partysettings\.html$/);
    await p.choose("Clear");
    assert.deepEqual([p.sent(), p.chosen(), p.glass("party")], [[{ name: "party", glass: "clear" }], ["Clear"], "clear"]);
    await p.choose("Overall");
    assert.deepEqual([p.sent().at(-1), p.chosen(), p.glass("party")], [{ name: "party", glass: null }, ["Overall"], "frosted"]);
    assert.match(p.$("widget-panel-glasses").children[0].title, /, frosted now: Settings, Appearance$/);
    // Another's, by the same buttons.
    const buttons = p.$("widget-panel-glasses").children;
    await p.open("meter");
    assert.deepEqual(p.chosen(), ["Overall"]);
    await p.choose("Frosted");
    assert.deepEqual([p.sent().at(-1), p.chosen()], [{ name: "meter", glass: "frosted" }, ["Frosted"]]);
    assert.ok(p.$("widget-panel-glasses").children.every((b, i) => b === buttons[i]));
    // Changed in the launcher meanwhile.
    await p.tell("appearance", look({ glass: { meter: "clear" } }));
    assert.deepEqual(p.chosen(), ["Clear"]);
  },

  async "one that couldn't be saved is still what it was, and says why"() {
    const p = await (await overlay({ on: ["party"], fails: "no room on the disk" })).arrange();
    await p.open("party");
    await p.choose("Clear");
    assert.deepEqual([p.chosen(), p.$("menu-said").textContent, p.$("menu-said").hidden], [["Overall"], "No room on the disk", false]);
  },

  async "the three drawn in the page have no frost to choose; a bare one has no row"() {
    const p = await (await overlay({ on: ALL })).arrange();
    assert.deepEqual([...DRAWN_HERE].sort(), ["boss-timers", "boss-warnings", "cubes"]);
    for (const id of ALL) {
      const gear = p.widget(id).querySelector(".gear");
      const bare = !!(SIDE_WIDGETS[id] && SIDE_WIDGETS[id].bare);
      assert.equal(hasGlass(id), !bare, id);
      if (!gear) {
        assert.equal(id, "stagger", "all but the one with nothing to set can be opened");
        continue;
      }
      gear.click();
      await flush();
      assert.equal(p.$("widget-panel").hidden, false, id);
      assert.equal(p.row().hidden, bare, id);
      if (!bare) assert.deepEqual(p.choices(), DRAWN_HERE.includes(id) ? ["Overall", "Tinted", "Clear"] : ["Overall", "Frosted", "Tinted", "Clear"], id);
      // What the overall one comes to on it.
      if (!bare) assert.match(p.$("widget-panel-glasses").children[0].title, DRAWN_HERE.includes(id) ? /, a stronger tint now:/ : /, frosted now:/, id);
    }
  },

  async "a widget with a panel and no settings opens with the row alone"() {
    const p = await (await overlay({ on: ["meter", "player", "pets"] })).arrange();
    const [box, frame] = [p.$("widget-panel"), p.$("widget-panel-frame")];
    for (const id of ["player", "pets"]) {
      await p.open(id);
      assert.deepEqual([box.hidden, frame.hidden, p.row().hidden, box.style.height, box.classList.contains("sizing")], [false, true, false, "auto", false], id);
    }
    assert.equal(p.$("widget-panel-title").textContent, "pet tracker");
    // From one with settings: its page has time to save, and says nothing more about the size.
    await p.open("meter");
    assert.deepEqual([frame.hidden, frame.src, box.style.height], [false, "settings.html?frame=meter", ""]);
    await p.message({ type: "gc-panel-height", height: 300 });
    assert.match(box.style.height, /px$/);
    await p.open("player");
    assert.equal(frame.src, "settings.html?frame=meter");
    await p.message({ type: "gc-panel-height", height: 40 });
    assert.equal(box.style.height, "auto");
    // Back to it within that time: loaded again, as it was told it's left.
    await p.open("meter");
    assert.deepEqual([frame.hidden, box.style.height, box.classList.contains("sizing")], [false, "", true]);
    await p.open("player");
    await p.timers();
    assert.equal(frame.src, "about:blank");
    // Esc on it closes it.
    p.$("widget-panel-glasses").children[0].fire("keydown", { key: "Escape" });
    assert.equal(box.hidden, true);
  },

  // ---------------------------------------------------------------- the launcher's Widgets page

  "the Widgets page has the row for the same widgets as the overlay"() {
    const page = read("widgetspage.js");
    const { GLASS_WIDGETS, NEVER_FROSTED } = new Function(`${constOf(page, "GLASS_WIDGETS")}\n${constOf(page, "NEVER_FROSTED")}\nreturn { GLASS_WIDGETS, NEVER_FROSTED };`)();
    assert.deepEqual([...GLASS_WIDGETS].sort(), ALL.filter(hasGlass).sort());
    assert.deepEqual([...NEVER_FROSTED].sort(), [...DRAWN_HERE].sort());
  },

  async "its row says and sends the same"() {
    const p = await launcher({ up: true });
    p.appearance = { ...APPEARANCE(), glass: { party: "clear" } };
    await p.go("widgets");
    const pick = (name) => p.click(p.$("wd-list").querySelectorAll(".wd-pick").find((b) => b.querySelector(".wd-name").textContent === name));
    const radios = () => p.$("wd-glass-of").querySelectorAll("[role=radio]").filter((b) => !b.hidden);
    const chosen = () => radios().filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.textContent);
    assert.ok(p.$("wd-panel-head").hidden && p.$("wd-glass").hidden, "nothing picked yet");
    await pick("Frames");
    assert.deepEqual([p.$("wd-glass").hidden, radios().map((b) => b.textContent), chosen(), p.$("wd-glass-now").textContent], [false, ["Overall", "Frosted", "Tinted", "Clear"], ["Clear"], ""]);
    await p.click(radios()[1]);
    await p.click(radios()[0]);
    assert.deepEqual([p.sent("set_widget_glass"), chosen(), p.$("wd-glass-now").textContent], [[{ name: "party", glass: "frosted" }, { name: "party", glass: null }], ["Overall"], "Now tinted"]);
    // Changed on the overlay.
    await p.emit("appearance", { ...APPEARANCE(), glass: { party: "tinted" } });
    assert.deepEqual(chosen(), ["Tinted"]);
    // No panel, no row; no settings, a row all the same.
    await pick("Stagger bar");
    assert.equal(p.$("wd-glass").hidden, true);
    await pick("Vitals arcs");
    assert.equal(p.$("wd-glass").hidden, true);
    await pick("Player bars");
    assert.deepEqual([p.$("wd-glass").hidden, p.$("wd-none").hidden, chosen()], [false, false, ["Overall"]]);
    // Three for one that's never frosted, and the arrows pass the fourth by.
    await pick("Hidden cubes");
    assert.deepEqual(radios().map((b) => b.textContent), ["Overall", "Tinted", "Clear"]);
    await p.emit("appearance", look());
    assert.equal(p.$("wd-glass-now").textContent, "Now a stronger tint");
    radios()[0].focus();
    await p.key(null, "ArrowRight");
    assert.deepEqual([p.sent("set_widget_glass").at(-1), chosen()], [{ name: "cubes", glass: "tinted" }, ["Tinted"]]);
  },

  async "it has no row until it knows, and says what went wrong"() {
    const p = await launcher({ up: true, refuse: { settings_status: "no answer", set_widget_glass: "no room on the disk" } });
    await p.go("widgets");
    await p.click(p.$("wd-list").querySelectorAll(".wd-pick")[0]);
    assert.equal(p.$("wd-glass").hidden, true);
    await p.emit("appearance", APPEARANCE());
    assert.equal(p.$("wd-glass").hidden, false);
    await p.click(p.$("wd-glass-of").querySelector('[data-value="clear"]'));
    assert.deepEqual([p.$("wd-said").textContent, p.$("wd-said").hidden, p.$("wd-glass-of").querySelector('[data-value="overall"]').getAttribute("aria-checked")], ["no room on the disk", false, "true"]);
  },
});
