// A theme's ornaments (settings: Ornaments, there with Tier 1 and with Atreia's three, Elyos, Asmodian and Daeva): node
// crates/glass-cannon/ui-tests/ornaments.test.mjs (exits non-zero on a failure).
//
// Who wears them and when (ui/theme.js, wearOrnaments): the widgets' pages and the overlay's own,
// while the theme is one of those and the choice isn't none. Each page here is its own html, with the
// sheets it links and theme.js run in it.

import vm from "node:vm";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { APPEARANCE, Node, parse, read } from "./shellpage.mjs";

const ui = new URL("../ui/", import.meta.url);
const SHEET = "themes/tier1.css";
const FACTIONS = ["elyos", "asmodian", "daeva"];
const look = (more = {}) => ({ ...APPEARANCE(), theme: "tier1", backdrop: "tinted", row_style: "blocks", ...more });

// An element whose rel and href are attributes, as a link's are, and a style that can be taken off.
class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    this.style.removeProperty = (k) => delete this.props[k];
  }
  get rel() { return this.getAttribute("rel"); }
  set rel(v) { this.setAttribute("rel", v); }
  get href() { return this.getAttribute("href"); }
  set href(v) { this.setAttribute("href", v); }
}

function page(name, { inShell = false, more = {} } = {}) {
  const html = read(name);
  const doc = { on: {} };
  const root = parse(html, doc, PageNode);
  root.className = html.match(/<html[^>]*\bclass="([^"]*)"/)?.[1] || "";
  const body = new PageNode("body", doc);
  const panel = html.match(/<body[^>]*\bdata-panel="([^"]*)"/)?.[1];
  if (panel) body.dataset.panel = panel;
  const head = new PageNode("head", doc);
  const link = (href) => Object.assign(new PageNode("link", doc), { rel: "stylesheet", href });
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  head.append(...sheets.map(link));
  // (How many links were made: a sheet that's kept isn't fetched again.)
  let made = 0;
  Object.assign(doc, {
    documentElement: root, body, head,
    createElement: (tag) => ((made += 1), new PageNode(tag, doc)),
    getElementById: (id) => [...root.all(), ...head.all()].find((n) => n.id === id) || null,
  });
  const context = { console, document: doc, setTimeout, performance, getComputedStyle: () => ({ getPropertyValue: () => "" }), ...more };
  if (inShell) context.GCInShell = { dress: (a) => a };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read("theme.js"), context, { filename: "theme.js" });
  const linked = () => head.children.map((n) => n.href);
  return {
    root, doc, made: () => made,
    wear: (more) => context.applyAppearance(look(more)),
    // Dressed so: the word on the root, and the sheet once and last, after all the page's own.
    is(level, why, sheet = SHEET) {
      assert.equal(root.getAttribute("data-ornaments"), level, why);
      assert.deepEqual(linked(), level ? [...sheets, sheet] : sheets, why);
      if (level) assert.equal(head.lastElementChild.rel, "stylesheet", why);
    },
  };
}

const htmls = readdirSync(ui).filter((f) => f.endsWith(".html") && /src="theme\.js"/.test(read(f)));
// Those with the widgets' sheet are the overlay's: each widget's, and hud.html, which the frames are in.
const OVERLAY = htmls.filter((f) => read(f).includes('href="widgets.css"'));
const OTHERS = htmls.filter((f) => !OVERLAY.includes(f));

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(e.message).split("\n").join("\n     ")}`);
  }
}

check("each widget's page and the overlay's own: the level that's picked, its sheet the page's last", () => {
  assert.ok(OVERLAY.length >= 20 && OVERLAY.includes("hud.html") && OVERLAY.includes("index.html"), OVERLAY.join(" "));
  for (const f of OVERLAY) for (const level of ["trim", "regalia"]) {
    const p = page(f);
    p.is(null, `${f}, before its appearance has come`);
    p.wear({ ornaments: level });
    p.is(level, `${f}, ${level}`);
  }
});

check("none is none: no sheet, no word", () => {
  for (const f of OVERLAY) {
    const p = page(f);
    p.wear({ ornaments: "none" });
    p.is(null, f);
  }
});

check("missing, or no word there is: regalia", () => {
  for (const said of [undefined, null, "", "Trim", "crest", 7]) for (const f of ["index.html", "hud.html"]) {
    const p = page(f);
    p.wear({ ornaments: said });
    p.is("regalia", `${f}, ${said}`);
  }
  const p = page("index.html");
  const { ornaments, ...before } = { ornaments: "trim" };
  p.wear(before);
  p.is("regalia", "an appearance from before there was the choice");
});

check("another theme has none of it, whatever the choice is", () => {
  for (const theme of ["night", "rose", "scarlet", "seafoam", "seafoam-light", "indigo", "#d8b45a"]) for (const ornaments of ["none", "trim", "regalia", undefined]) {
    const p = page("index.html");
    p.wear({ theme, ornaments });
    p.is(null, `${theme}, ${ornaments}`);
    assert.equal(p.made(), 0, theme);
  }
});

check("the glass and the colours of one's own change nothing of it", () => {
  for (const more of [{ backdrop: "clear" }, { backdrop: "frosted" }, { background_color: "#f7c6d8" }, { accent_color: "#ff5fa2", line_color: "#ffffff", color_amount: "quiet" }]) {
    const p = page("index.html");
    p.wear({ ornaments: "trim", ...more });
    p.is("trim", JSON.stringify(more));
  }
});

check("changed live: put on, taken off with the theme or the choice, and one sheet kept for both levels", () => {
  for (const f of ["index.html", "hud.html", "party.html"]) {
    const p = page(f);
    const steps = [
      [{ theme: "night" }, null], [{}, "regalia"], [{ theme: "night" }, null],
      [{ ornaments: "trim" }, "trim"], [{ ornaments: "none" }, null], [{ ornaments: "regalia" }, "regalia"],
      [{ theme: "night", ornaments: "regalia" }, null], [{ ornaments: "regalia" }, "regalia"], [{ theme: "#d8b45a", ornaments: "regalia" }, null],
    ];
    for (const [i, [more, level]] of steps.entries()) {
      p.wear(more);
      p.is(level, `${f}, step ${i}`);
    }
    p.wear({ ornaments: "trim" });
    const made = p.made();
    for (const [more, level] of [[{ ornaments: "regalia" }, "regalia"], [{ ornaments: "regalia", font_size: 18 }, "regalia"], [{ ornaments: "trim" }, "trim"]]) {
      p.wear(more);
      p.is(level, f);
    }
    assert.equal(p.made(), made, `${f}: fetched again`);
  }
});

check("Atreia's three have a sheet each, worn as Tier 1's is", () => {
  for (const theme of FACTIONS) {
    const sheet = `themes/${theme}.css`;
    assert.ok(existsSync(new URL(sheet, ui)), sheet);
    for (const f of OVERLAY) {
      const p = page(f);
      p.wear({ theme, ornaments: "none" });
      p.is(null, `${f}, ${theme}, none`);
      for (const [said, level] of [["trim", "trim"], ["regalia", "regalia"], [undefined, "regalia"], ["wings", "regalia"]]) {
        p.wear({ theme, ornaments: said });
        p.is(level, `${f}, ${theme}, ${said}`, sheet);
      }
      assert.equal(p.made(), 1, "one sheet for both levels");
    }
    for (const f of ["settings.html", "history.html", "shell.html"]) for (const inShell of [false, true]) {
      const p = page(f, { inShell });
      p.wear({ theme, ornaments: "regalia" });
      p.is(null, `${f}, ${theme}`);
    }
  }
});

check("nothing of Atreia's stands over a widget's edge, so no widget is told of a neighbour or of the screen's end, nor watched for it", () => {
  for (const theme of FACTIONS) for (const ornaments of ["trim", "regalia"]) {
    const watches = [];
    class MutationObserver { constructor() { watches.push(this); } observe() {} disconnect() {} }
    const p = page("hud.html", { more: { MutationObserver, innerWidth: 1920, innerHeight: 1080, addEventListener: (type) => watches.push(type), removeEventListener() {} } });
    // (As the page starts it listens for what every page does; what counts is what the ornaments add.)
    watches.length = 0;
    const widgets = p.root.all().find((n) => n.id === "widgets");
    // The target at the top of the screen, the meter right under it: neither had room for a wing or a tuft.
    for (const [name, top] of [["target", 0], ["meter", 180]]) {
      const el = Object.assign(new PageNode("section", p.doc), { className: "widget" });
      el.dataset.widget = name;
      Object.assign(el.style, { left: "0px", top: `${top}px`, width: "380px", height: "180px" });
      widgets.append(el);
    }
    p.wear({ theme, ornaments });
    p.is(ornaments, theme, `themes/${theme}.css`);
    for (const el of widgets.children) assert.equal(el.dataset.crowded, undefined, `${theme}, ${ornaments}: ${el.dataset.widget}`);
    assert.deepEqual(watches, [], `${theme}, ${ornaments}`);
  }
  assert.doesNotMatch(read("theme.js"), /data-crowded|dataset\.crowded/);
});

check("from one such theme to another there's one sheet at a time, the new one's", () => {
  // (Their rules go by the level alone: two of them together would dress a page in both.)
  for (const f of ["index.html", "hud.html"]) {
    const p = page(f);
    for (const theme of ["tier1", "elyos", "asmodian", "daeva", "elyos", "daeva", "tier1", "daeva", "asmodian"]) {
      p.wear({ theme, ornaments: "regalia" });
      p.is("regalia", `${f}, ${theme}`, `themes/${theme}.css`);
    }
    p.wear({ theme: "night", ornaments: "regalia" });
    p.is(null, f);
  }
});

check("a settings page and the launcher's pages never do, in the launcher or in a window of their own", () => {
  assert.ok(OTHERS.length > 20 && ["settings.html", "barsettings.html", "history.html", "blackmarket.html", "shell.html", "popout.html"].every((f) => OTHERS.includes(f)), OTHERS.join(" "));
  for (const f of OTHERS) for (const inShell of [false, true]) for (const ornaments of ["trim", "regalia", undefined]) {
    const p = page(f, { inShell });
    p.wear({ ornaments });
    p.is(null, `${f}, ${ornaments}${inShell ? ", in the launcher" : ""}`);
  }
  // Nor does such a page take a change of it for a change of its look (a chart drawn again).
  const p = page("history.html");
  p.wear({ ornaments: "trim" });
  p.root.dataset.theme = "as it was";
  p.wear({ ornaments: "regalia" });
  assert.equal(p.root.dataset.theme, "as it was");
});

check("trim's blades are on every widget's panel, but those that carry a state down their edge", () => {
  // Each widget with a panel of its own, as the Widgets page has them (its Glass row).
  const panels = JSON.parse(read("widgetspage.js").match(/const GLASS_WIDGETS = (\[[^\]]*\]);/)[1]);
  const rule = read(SHEET).match(/body:is\((:not\(\[data-panel\]\)[^{]*)\) > #panel \{/)[1];
  const bladed = [...rule.matchAll(/\[data-panel="([^"]+)"\]/g)].map((m) => m[1]);
  // (The meter's page is the one that says no panel's name.)
  const state = ["boss-warnings", "boss-timers", "cubes"];
  assert.deepEqual(["meter", ...bladed].sort(), panels.filter((w) => !state.includes(w)).sort());
  // Atreia's corners are on every panel but those that are no panel of glass, by what their pages call them.
  for (const theme of FACTIONS) {
    const not = [...read(`themes/${theme}.css`).matchAll(/#panel:not\(([^)]*)\)::after \{/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(not)], [".stagger-bar, .dp, .pins, .bar, .se"], theme);
  }
});

check("the sheet is there, and the app's rules let a page link it", () => {
  assert.ok(existsSync(new URL(SHEET, ui)));
  const { app, build } = JSON.parse(read("../tauri.conf.json"));
  // (All of ui/ goes into the program, by folder.)
  assert.equal(build.frontendDist, "ui");
  const csp = Object.fromEntries(app.security.csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.ok(csp["style-src"].includes("'self'"));
  // (Its pictures: files of ours, and drawings written in the sheet.)
  for (const from of ["'self'", "data:"]) assert.ok(csp["img-src"].includes(from), from);
});

process.exit(failed ? 1 : 0);
