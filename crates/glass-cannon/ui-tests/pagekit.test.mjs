// The pages' parts (ui/pagekit.css, ui/pagekit.js) and how a page takes them (ui/inshell.js,
// ui/theme.js): node pagekit.test.mjs. A page has them by the class kit on its <html>; every
// page that does is looked at here too, so a page that's redone is held to the rules as it's
// changed over.
import { readdirSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, Node, flush, read, run } from "./shellpage.mjs";

const css = read("pagekit.css");
const bare = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/url\("data:[^"]*"\)/g, "url()");
// Its rules: the selectors and what they set. (Those in @container, @supports and @media too.)
const rules = [...bare.replace(/@font-face \{[^}]*\}/g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, s, b]) => [s.trim(), b.trim()]);
// (Not at the commas inside :is(…).)
const parts = (s) => {
  const out = [""];
  let deep = 0;
  for (const c of s) {
    deep += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (c === "," && !deep) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim());
};
const pages = readdirSync(new URL("../ui/", import.meta.url)).filter((f) => f.endsWith(".html"));
const attrs = (html) => html.match(/<html([^>]*)>/)[1];
const taken = pages.filter((f) => /class="[^"]*\bkit\b/.test(attrs(read(f))));

// ---------------------------------------------------------------- colours, to see what reads

const lum = (c) => c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const over = (top, share, ground) => top.map((v, i) => v * share + ground[i] * (1 - share));
const token = (block, name) => (block.match(new RegExp(`${name}: ([^;]+);`)) || [])[1];
const outside = rules.find(([s]) => s === "html.kit:not(.in-shell)")[1];
const launcher = rules.find(([s, b]) => s === "html.kit.in-shell" && b.includes("--glass"))[1];

// A page in a frame, as far as inshell.js and theme.js see one. `kit`: its <html> has the class.
function framed({ kit, shown = true, parentDocument = true, settings } = {}) {
  const f = { looked: [], windowOn: {}, asked: [], boxes: [], colours: { "--acc": "#b8a8ff", "--acc2": "#ffb072", "--acc-ink": "#0a0b12", "--ground": "#090a11" }, glass: new Set(["glass-panels"]) };
  const doc = {};
  f.root = new Node("html", doc);
  if (kit) f.root.className = "kit";
  f.root.style.removeProperty = (k) => delete f.root.props[k];
  f.head = new Node("head", doc);
  let loaded;
  f.fontsCame = () => loaded();
  f.document = {
    documentElement: f.root, head: f.head, body: new Node("body", doc), activeElement: null,
    createElement: (t) => new Node(t, doc), getElementById: () => null, querySelector: () => null,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    fonts: { load: (what) => (f.asked.push(what), new Promise((ok) => (loaded = ((was) => () => (was && was(), ok([])))(loaded)))) },
  };
  f.context = {
    document: f.document, location: { pathname: "/history.html", search: "" }, console, Promise, JSON,
    Event: class { constructor(type) { this.type = type; } },
    frameElement: { closest: (s) => (assert.equal(s, ".framed"), { classList: { add: (c) => f.boxes.push(c) } }) },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    addEventListener: (type, fn) => (f.windowOn[type] = f.windowOn[type] || []).push(fn),
    dispatchEvent() {},
    __TAURI__: undefined,
    parent: {
      GCShell: {
        app: { core: { invoke: () => Promise.resolve(null) }, event: { listen: () => Promise.resolve(() => {}) }, window: {} },
        join: (w, tell, redress) => (Object.assign(f, { tell, redress }), { shown, part: false }),
        ready() {}, wrong() {}, counts: () => false, errorOf: String, back: () => Promise.resolve(),
        dress: (a) => ({ ...a, fill_color: "#ee679a" }),
        listen: () => Promise.resolve(() => {}),
        ...(settings ? { settings } : {}),
      },
      ...(parentDocument ? {
        document: { documentElement: "its root", getElementById: (id) => (assert.equal(id, "win"), { classList: { contains: (c) => f.glass.has(c) } }) },
        getComputedStyle: (n) => (assert.equal(n, "its root"), { getPropertyValue: (k) => ` ${f.colours[k]}` }),
      } : {}),
    },
  };
  vm.createContext(f.context);
  f.context.window = vm.runInContext("globalThis", f.context);
  vm.runInContext(read("inshell.js"), f.context, { filename: "inshell.js" });
  vm.runInContext(read("theme.js"), f.context, { filename: "theme.js" });
  f.apply = (a) => vm.runInContext("applyAppearance", f.context)(a);
  return f;
}

await run({
  // ---- the sheet

  "every rule is for a page that takes it"() {
    assert.ok(rules.length > 200);
    for (const [s] of rules) {
      if (/^@container scroll-state|^@/.test(s)) continue;
      for (const one of parts(s)) assert.match(one, /^html\.kit(?=[.:# ]|$)/, one);
    }
    // What's named by it is its own: no older sheet has a class of that beginning.
    for (const f of readdirSync(new URL("../ui/", import.meta.url))) {
      if (f.endsWith(".css") && f !== "pagekit.css") for (const [, own] of read(f).matchAll(/^([^{}@/]*\.gk-[^{]*)\{/gm)) assert.ok(own.includes("html.kit") || own.includes("html.in-shell"), `${f}: ${own}`);
    }
  },

  "a rule for the launcher's page alone says so, and nothing else in it is white"() {
    // On the overlay the same parts stand in the overlay's theme, which may be a light one.
    for (const [s, b] of rules) {
      if (s.startsWith("html.kit.in-shell")) continue;
      assert.ok(!/rgba\(255|rgba\((?!0, 0, 0)1?\d, 1?\d, |: #fff|: white/.test(b.replace(/var\(--knob, #fff\)/g, "")), `${s} { ${b} }`);
    }
    assert.match(outside, /--sans: var\(--mono\); *\n? *--code: var\(--mono\);/);
    for (const name of ["--w", "--t0", "--t1", "--t2", "--t3", "--t-off", "--acc", "--acc2", "--acc-ink", "--mark", "--lab", "--panel", "--well", "--solid", "--gap", "--sans", "--code"]) {
      assert.ok(token(outside, name), `${name}, on the overlay`);
      assert.ok(token(launcher, name), `${name}, in the launcher`);
    }
  },

  "no brackets by the sheet, no line of it that the content policy refuses"() {
    for (const [, words] of css.matchAll(/content: "([^"]*)"/g)) assert.equal(words, "");
    for (const [, from] of css.matchAll(/url\("([^"]*)"\)/g)) assert.match(from, /^(data:image\/svg\+xml,|fonts\/(sora|jetbrains-mono)\/)/);
    assert.ok(!/@import|https?:(?!\/\/www\.w3\.org\/2000\/svg)/.test(css));
  },

  "its fonts are the launcher's, as the launcher has them"() {
    const faces = (t) => [...t.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@font-face \{([^}]*)\}/g)].map(([, b]) => b.replace(/\s+/g, " ").trim());
    assert.deepEqual(faces(css), faces(read("shell.css")));
    assert.match(launcher, /--sans: "Sora"/);
    assert.match(launcher, /--code: "JetBrains Mono"/);
  },

  "letters go by the text size, and none is under 9 px"() {
    const root = rules.find(([s, b]) => s === "html.kit" && b.includes("--u:"))[1];
    assert.match(root, /--u: calc\(var\(--fs, 14px\) \/ 14\)/);
    for (const [, name, v] of root.matchAll(/(--f-[a-z]+): ([^;]+);/g)) {
      const at = +v.match(/calc\(([\d.]+) \* var\(--u\)\)/)[1];
      // (At 10 px, the least that can be chosen.)
      assert.ok(/^max\(9px, /.test(v) || (at * 10) / 14 >= 8.9, `${name}: ${v}`);
    }
    // (0 hides what a script writes in a switch.)
    for (const [s, b] of rules) for (const [, v] of b.matchAll(/font(?:-size)?: ([^;]*)/g)) assert.ok(!/\d(px|em|rem)\b/.test(v), `${s}: ${v}`);
  },

  "a switch and a choice go by whichever state the page writes"() {
    const all = rules.map(([s]) => s).join("\n");
    for (const state of ["aria-checked", "aria-pressed"]) assert.match(all, new RegExp(`\\.gk-switch:is\\([^)]*\\[${state}="true"\\]`));
    for (const part of ["gk-seg > button", "gk-chip", "gk-item"]) for (const state of ["aria-checked", "aria-pressed", "aria-selected"]) assert.match(all, new RegExp(`\\.${part}:is\\([^)]*\\[${state}="true"\\]`), `${part} by ${state}`);
    // Neither yet: drawn empty, as neither.
    const plain = rules.find(([s]) => s === "html.kit .gk-switch")[1];
    assert.match(plain, /background: none/);
  },

  "nothing that moves stays: its panels rise, not what they're in"() {
    for (const [s, b] of rules) {
      const a = token(`${b};`, "animation");
      if (a) assert.match(a, /^page-rise .* backwards$/, s);
      if (a) assert.match(s, /\.enter .*gk-panel/);
    }
    const inshell = read("inshell.css");
    assert.match(inshell, /@keyframes page-rise/);
    assert.match(inshell, /html\.in-shell\.enter:not\(\.kit\) #panel > :not\(#bar\)/);
    assert.match(inshell, /prefers-reduced-motion: reduce\) \{ html\.in-shell\.enter \* \{ animation: none !important; \} \}/);
  },

  "its words read on every theme's window, where a page of it stands outside the launcher"() {
    // The colours of each theme (theme.css), on its window's ground (window.css).
    const blocks = (t) => [...t.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const themes = {};
    for (const f of ["theme.css", "window.css"]) {
      for (const [, s, b] of blocks(read(f))) {
        const root = /^:root|(^|,)\s*:root/.test(s.trim()) || s.trim() === "html:not(.widget)";
        const name = (s.match(/\[data-theme="([\w-]+)"\]\s*$/) || [])[1];
        const into = name ? (themes[name] ||= {}) : root ? (themes[""] ||= {}) : null;
        if (into) for (const [, k, v] of b.matchAll(/(--[\w-]+): ([^;]+);/g)) into[k] = v;
      }
    }
    // (Rose's are the root's own, in one rule with it.)
    themes.rose ||= {};
    assert.ok(Object.keys(themes).length >= 13, Object.keys(themes).join(" "));
    const share = (name) => +outside.match(new RegExp(`${name}: color-mix\\(in srgb, var\\(--text\\) (\\d+)%, transparent\\)`))[1] / 100;
    for (const name of Object.keys(themes).filter(Boolean)) {
      const t = { ...themes[""], ...themes[name] };
      const ground = t["--win-rgb"].split(",").map(Number);
      const text = hex(t["--text"]);
      const said = (what, colour) => assert.ok(ratio(colour, ground) >= 4.5, `${name}: ${what} ${ratio(colour, ground).toFixed(2)}`);
      said("text", text);
      said("second", over(text, share("--t2"), ground));
      said("notes", over(text, share("--t3"), ground));
      for (const k of ["--accent", "--ok", "--warn", "--bad"]) said(k, hex(t[k]));
    }
  },

  // ---- the signs

  "a sign that's asked for is there"() {
    const signs = new Set([...css.matchAll(/^html\.kit \.gk-i\.i-([\w-]+) \{/gm)].map((m) => m[1]));
    assert.ok(signs.size >= 40);
    for (const f of taken) {
      const scripts = [...read(f).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
      for (const from of [f, ...scripts]) for (const [, name] of read(from).matchAll(/\bgk-i i-([\w-]+)|GCKit\.icon\("([\w-]+)"/g)) if (name) assert.ok(signs.has(name), `${from}: ${name}`);
    }
  },

  // ---- a page that has taken it

  "a page takes it by the class and the sheet, both, and the sheet before its own"() {
    for (const f of pages) {
      const html = read(f);
      const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
      const at = sheets.indexOf("pagekit.css");
      assert.equal(taken.includes(f), at >= 0, `${f}: the class without the sheet, or the sheet without the class`);
      if (at < 0) continue;
      // (After what it's over, whose rules are as strong here and there.)
      for (const base of ["theme.css", "panel.css", "window.css", "barsettings.css"]) assert.ok(sheets.indexOf(base) < at, `${f}: ${base} after it`);
      const own = f.replace(/\.html$/, ".css");
      if (sheets.includes(own) && own !== "barsettings.css") assert.ok(sheets.indexOf(own) > at, `${f}: ${own} before it`);
      if (html.includes('src="pagekit.js"')) assert.ok(html.indexOf('src="pagekit.js"') > html.indexOf('src="inshell.js"'), f);
    }
  },

  "a page that has taken it has no brackets round its words"() {
    // (Selectors in a script begin with one: [data-…], [role=…].)
    const SELECTOR = /^\[(data-|aria-|role|hidden|tabindex|type|name|id|class|open|href|title)/;
    for (const f of taken) {
      const html = read(f).replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
      for (const [, words] of html.matchAll(/>([^<]+)</g)) assert.ok(!/\[[^\]]*\]/.test(words), `${f}: ${words.trim()}`);
      for (const [, , words] of html.matchAll(/\b(title|aria-label|placeholder|alt)="([^"]*)"/g)) assert.ok(!/\[[^\]]*\]/.test(words), `${f}: ${words}`);
      const script = f.replace(/\.html$/, ".js");
      if (!read(f).includes(`src="${script}"`)) continue;
      const code = read(script).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
      for (const [, , words] of code.matchAll(/(["'`])(\[[^"'`\n]*\])\1/g)) assert.ok(SELECTOR.test(words) || words === "[]", `${script}: ${words}`);
    }
  },

  // ---- in the launcher (inshell.js), and the overlay's own font and size (theme.js)

  "in the launcher it has the launcher's font for figures, and the size that was chosen"() {
    const saved = { ...APPEARANCE(), font: "Georgia", font_size: 17 };
    const kit = framed({ kit: true });
    kit.apply(saved);
    assert.match(kit.root.props["--mono"], /^"JetBrains Mono", /);
    assert.equal(kit.root.props["--fs"], "17px");
    // One that hasn't taken it has your font, as before, and so has everything outside.
    const old = framed({ kit: false });
    old.apply(saved);
    assert.match(old.root.props["--mono"], /^"Georgia", /);
    assert.equal(old.root.props["--fs"], "17px");
    assert.deepEqual([old.asked, old.boxes, old.root.props["--acc"]], [[], [], undefined]);
    // What was saved isn't changed by it: the settings page shows it.
    assert.equal(saved.font, "Georgia");
  },

  "it takes the scene's own colours, and the launcher's glass as it's set"() {
    const f = framed({ kit: true });
    f.apply(APPEARANCE());
    for (const [k, v] of Object.entries(f.colours)) assert.equal(f.root.props[k], v, k);
    assert.deepEqual(f.boxes, ["kit"], "its box is marked: no sheet of glass behind it");
    const bright = () => f.root.classList.contains("bright");
    assert.equal(bright(), false);
    f.glass = new Set(["bright"]);
    f.apply({ ...APPEARANCE(), font_size: 15 });
    assert.equal(bright(), true);
    // (The overlay's own appearance, for a page that shows its colours.)
    assert.equal(f.context.GCInShell.saved().font_size, 15);
    // Set otherwise while it was away.
    f.tell(false);
    f.glass = new Set();
    f.tell(true, true);
    assert.equal(bright(), false);
    // Its settings: only while it's the page shown, and only where the launcher has a way there.
    assert.equal(f.context.GCInShell.settings, null);
    const opened = [];
    const lets = framed({ kit: true, settings: (tab) => opened.push(tab) });
    lets.context.GCInShell.settings("general");
    lets.tell(false);
    lets.context.GCInShell.settings("overlay");
    assert.deepEqual(opened, ["general"]);
    // Where the launcher can't be read, it's still a page.
    const alone = framed({ kit: true, parentDocument: false });
    alone.apply(APPEARANCE());
    assert.match(alone.root.props["--mono"], /JetBrains Mono/);
  },

  async "its charts are drawn again once the fonts are there, which are asked for as it shows"() {
    const f = framed({ kit: true, shown: false });
    const got = [];
    f.context.__TAURI__.event.listen("appearance", (e) => got.push(e.payload));
    const saved = APPEARANCE();
    f.apply(saved);
    assert.deepEqual(f.asked, [], "nothing for a page that's away");
    f.tell(true, true);
    assert.equal(f.asked.length, 4);
    await flush();
    assert.deepEqual(got, []);
    let came = false;
    f.context.GCInShell.fonts.then(() => (came = true));
    f.fontsCame();
    await flush();
    assert.deepEqual(got, [saved], "its appearance again, as at a change of colours");
    assert.ok(came);
    f.tell(false);
    f.tell(true, true);
    assert.equal(f.asked.length, 4, "asked for once");
  },

  // ---- pagekit.js

  "the arrow keys: a choice is picked by going to it, a row by Enter"() {
    const doc = { on: {}, activeElement: null, body: null, addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn), createElement: (t) => new Node(t, doc) };
    doc.body = new Node("body", doc);
    const context = vm.createContext({ document: doc, console });
    vm.runInContext(read("pagekit.js"), context, { filename: "pagekit.js" });
    const GCKit = vm.runInContext("GCKit", context);
    const make = (tag, attrs, ...kids) => {
      const n = new Node(tag, doc);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      n.append(...kids);
      return n;
    };
    const clicks = [];
    const button = (name, attrs = {}) => {
      const b = make("button", { "data-value": name, ...attrs }, name);
      b.addEventListener("click", () => clicks.push(name));
      return b;
    };
    const press = (n, key, more) => n.fire("keydown", { key, ...more });
    const here = () => doc.activeElement.dataset.value;

    const seg = make("div", { class: "gk-seg", role: "radiogroup" }, button("a", { role: "radio" }), button("b", { role: "radio", disabled: "" }), button("c", { role: "radio" }));
    doc.body.append(seg);
    seg.children[0].focus();
    assert.ok(press(seg.children[0], "ArrowRight").defaultPrevented);
    assert.deepEqual([here(), clicks.splice(0)], ["c", ["c"]], "past the one that can't be picked now");
    press(seg.children[2], "ArrowRight");
    assert.deepEqual([here(), clicks.splice(0)], ["a", ["a"]], "round");
    press(seg.children[0], "ArrowRight", { ctrlKey: true });
    press(seg.children[0], "x");
    assert.deepEqual([here(), clicks], ["a", []]);
    GCKit.pick(seg, "c");
    assert.deepEqual(seg.children.map((b) => b.getAttribute("aria-checked")), ["false", "false", "true"]);

    // One whose choices ask a site: gone to, not picked.
    const asks = make("nav", { class: "gk-tabs", role: "tablist", "data-arrows": "go" }, button("d", { role: "tab" }), button("e", { role: "tab" }));
    doc.body.append(asks);
    asks.children[0].focus();
    press(asks.children[0], "End");
    assert.deepEqual([here(), clicks], ["e", []]);

    const list = make("ol", { class: "gk-rows" }, ...["f", "g"].map((n) => {
      const r = make("li", { class: "gk-r gk-pick", tabindex: "0", "data-value": n }, n);
      r.addEventListener("click", () => clicks.push(n));
      return r;
    }));
    doc.body.append(list);
    list.children[0].focus();
    press(list.children[0], "ArrowDown");
    assert.deepEqual([here(), clicks], ["g", []]);
    press(list.children[1], "Enter");
    assert.deepEqual(clicks.splice(0), ["g"]);

    // Drawn again, the row that had the keys has them.
    GCKit.keep(list, () => list.replaceChildren(...["h", "f", "g"].map((n) => make("li", { class: "gk-r gk-pick", tabindex: "0", "data-value": n }, n))));
    assert.equal(here(), "g");
    assert.equal(GCKit.icon("star", "small").className, "gk-i i-star small");
  },

  "a button that's off while a site is asked has the keys again as it's on, if they went nowhere else"() {
    const doc = { on: {}, activeElement: null, body: null, focused: true, hasFocus: () => doc.focused, addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn), createElement: (t) => new Node(t, doc) };
    doc.body = new Node("body", doc);
    let changed;
    const context = vm.createContext({ document: doc, console, MutationObserver: class { constructor(fn) { changed = fn; } observe(_, how) { assert.deepEqual([...how.attributeFilter], ["disabled"]); } } });
    vm.runInContext(read("pagekit.js"), context, { filename: "pagekit.js" });
    const [again, other] = [new Node("button", doc), new Node("button", doc)];
    const go = (n) => { doc.activeElement = n; for (const fn of doc.on.focusin) fn({ target: n }); };
    const turn = (n, off) => { n.disabled = off; if (off && doc.activeElement === n) doc.activeElement = doc.body; changed([{ target: n }]); };
    again.focus = () => go(again);
    go(again);
    turn(again, true);
    turn(again, false);
    assert.equal(doc.activeElement, again);
    // Gone elsewhere meanwhile, on the page or in the launcher: they stay there.
    turn(again, true);
    go(other);
    turn(again, false);
    assert.equal(doc.activeElement, other);
    go(again);
    turn(again, true);
    doc.focused = false;
    turn(again, false);
    assert.equal(doc.activeElement, doc.body);
    // And one that never had them doesn't take them.
    doc.focused = true;
    go(again);
    doc.activeElement = doc.body;
    turn(other, true);
    turn(other, false);
    assert.equal(doc.activeElement, doc.body);
  },

  "it only listens: nothing asked, nothing that goes by itself"() {
    const code = read("pagekit.js").replace(/\/\/.*/g, "");
    assert.ok(!/setInterval|requestAnimationFrame|invoke|fetch\(|innerHTML|localStorage/.test(code));
    // (The one it has comes after a press, once, and only with something waiting for it.)
    assert.equal(code.match(/setTimeout/g).length, 1);
    assert.match(code, /if \(owed\.size\) setTimeout\(/);
  },

  "what's read again while something is pressed is drawn once it's let go, after its click"() {
    const doc = { on: {}, addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn) };
    const fire = (type, e = {}) => (doc.on[type] || []).forEach((fn) => fn({ target: null, ...e }));
    const later = [];
    const context = vm.createContext({ document: doc, setTimeout: (fn, ms) => (assert.ok(!ms), later.push(fn)) });
    vm.runInContext(read("pagekit.js"), context, { filename: "pagekit.js" });
    const GCKit = vm.runInContext("GCKit", context);
    let drawn = 0;
    const draw = () => (drawn += 1);
    const on = (what) => ({ target: { closest: (q) => (q.split(", ").includes(what) ? {} : null) } });
    const go = () => later.splice(0).forEach((fn) => fn());
    GCKit.redraw(draw);
    assert.equal(drawn, 1, "at once, with nothing pressed");
    for (const over of [["pointerup"], ["pointercancel"], ["visibilitychange"], ["pointermove", { buttons: 0 }]]) {
      drawn = 0;
      fire("pointerdown", on("button"));
      GCKit.redraw(draw);
      GCKit.redraw(draw);
      fire("pointermove", { buttons: 1 });
      assert.deepEqual([drawn, later.length], [0, 0], over[0]);
      fire(...over);
      assert.equal(drawn, 0, "not before the click");
      go();
      assert.equal(drawn, 1, "once, however often it was read");
    }
    fire("pointerdown", on("button"));
    fire("pointerup");
    assert.equal(later.length, 0, "nothing was waiting");
    // A drag on a chart, or a scroll bar: nothing to click is held up.
    fire("pointerdown", on("canvas"));
    drawn = 0;
    GCKit.redraw(draw);
    assert.equal(drawn, 1);
  },

  "it brings an item into sight in its own box, and moves nothing else"() {
    const context = vm.createContext({ document: { addEventListener() {} } });
    vm.runInContext(read("pagekit.js"), context, { filename: "pagekit.js" });
    const show = vm.runInContext("GCKit.show", context);
    const at = (top, bottom) => ({ getBoundingClientRect: () => ({ top, bottom }) });
    for (const [item, want] of [[at(120, 150), 40], [at(90, 120), 30], [at(190, 230), 70], [at(300, 500), 240]]) {
      const box = { ...at(100, 200), scrollTop: 40 };
      show(box, item);
      assert.equal(box.scrollTop, want);
    }
    assert.ok(!/scrollIntoView\(/.test(read("pagekit.js")));
    // Under heads that stay (the box says how tall: scroll-padding-top) it isn't in sight.
    context.getComputedStyle = () => ({ scrollPaddingTop: "28px" });
    for (const [item, want] of [[at(110, 140), 22], [at(128, 150), 40], [at(190, 230), 70], [at(300, 500), 212]]) {
      const box = { ...at(100, 200), scrollTop: 40 };
      show(box, item);
      assert.equal(box.scrollTop, want);
    }
    assert.match(css, /\.gk-rhead, \.gk-table\)\) \{ scroll-padding-top: /);
  },

  "a sort's arrow points up with the least first: its rule is as strong as the other's"() {
    const arrows = rules.map(([s]) => s).filter((s) => /\[aria-sort.*::after$/.test(s));
    assert.equal(arrows.length, 2);
    const weight = (s) => (s.match(/\[/g) || []).length;
    assert.deepEqual(arrows.map(weight), [2, 2]);
    // (And no page has one of its own.)
    for (const f of readdirSync(new URL("../ui/", import.meta.url))) if (f.endsWith(".css") && f !== "pagekit.css") assert.ok(!/aria-sort="ascending"/.test(read(f)), f);
  },
});
