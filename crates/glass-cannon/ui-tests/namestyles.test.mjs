// Name styles and class icon borders on the meter's rows (ui/namestyles.css, ui/namestyles.js and
// what ui/app.js does with them): node crates/glass-cannon/ui-tests/namestyles.test.mjs (exits
// non-zero on a failure).
//
// The meter's own page is run with its scripts around a made-up fight: which rows are styled, and
// how, for every way the setting can be; that a row it doesn't apply to is made as ever; and that
// a change shows at once. The sheet is held to its rules. How it looks is for pictures.

import { readFileSync, statSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, Node, flush, parse, read } from "./shellpage.mjs";

const { NAME_STYLES, NAME_FRAMES } = new Function(`${read("namestyles.js")}return { NAME_STYLES, NAME_FRAMES };`)();
const ids = (list) => list.map((s) => s.id);
const moving = (list) => ids(list.filter((s) => s.kind === "animated"));
const store = read("../src/store.rs");
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

// ---------------------------------------------------------------- the sheet's rules

// (A drawing's own braces, commas and semicolons are kept out of it.)
const pictures = [];
const sheet = bare(read("namestyles.css")).replace(/url\("([^"]*)"\)/g, (_, u) => `PICTURE${pictures.push(u) - 1}`);
const rules = [];
const keyframes = new Map();
(function take(css, within) {
  for (let i = 0; i < css.length; ) {
    const open = css.indexOf("{", i);
    if (open < 0) return assert.equal(css.slice(i).trim(), "", "loose text");
    let [depth, end] = [1, open + 1];
    for (; depth; end++) depth += { "{": 1, "}": -1 }[css[end]] || 0;
    const [head, body] = [css.slice(i, open).trim(), css.slice(open + 1, end - 1)];
    if (head.startsWith("@keyframes")) keyframes.set(head.slice(11).trim(), body);
    else if (/^@(media|container)\b/.test(head)) take(body, head);
    else {
      assert.ok(!head.startsWith("@"), head);
      rules.push({ selectors: split(head), body, within });
    }
    i = end;
  }
})(sheet, "");
// At the commas between selectors, not at those in brackets.
function split(head) {
  const out = [""];
  let depth = 0;
  for (const c of head) {
    depth += { "(": 1, ")": -1 }[c] || 0;
    if (c === "," && !depth) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim().replace(/\s+/g, " "));
}
const OWN = /^\.(name\[data-name-style|cf\[data-frame)="([a-z-]+)"\](?::not\(#ns#ns\))?(::before|::after)?$/;
const NAME = ".name[data-name-style]";
const CF = ".cf[data-frame]";
const HEAVY = ":not(#ns#ns)";

// ---------------------------------------------------------------- the meter's page

const EMPTY = new Set(["img"]);
class RowNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    this.style.removeProperty = (k) => delete this.props[k];
    this.offsetHeight = 20;
    this.offsetParent = null;
    this.childNodes = this.kids;
  }
  get alt() { return this.getAttribute("alt") ?? ""; }
  set alt(v) { this.setAttribute("alt", v); }
  replaceWith(n) {
    this.parentElement.insertBefore(n, this);
    this.remove();
  }
  insertBefore(n, before) {
    if (n.parentElement) n.remove();
    n.parentElement = this;
    const at = before ? this.kids.indexOf(before) : -1;
    this.kids.splice(at < 0 ? this.kids.length : at, 0, n);
  }
  getBoundingClientRect() { return { width: 100, height: 20, top: 0, left: 0 }; }
  getAnimations() { return this.doc.running; }
}
// The rows' markup, attributes in the order they were given; a run of blocks as # and -.
function html(n) {
  if (typeof n === "string") return n;
  const props = Object.entries(n.props).map(([k, v]) => `${k}: ${v}`).join("; ");
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join("") + (props ? ` style="${props}"` : "");
  if (n.className === "seg on" || n.className === "seg") return n.className === "seg" ? "-" : "#";
  return `<${n.tag}${attrs}>${EMPTY.has(n.tag) ? "" : `${n.kids.map(html).join("")}</${n.tag}>`}`;
}

const ROWS = [
  { id: 1, name: "Ysolde", is_self: true, in_party: false, class_code: 11, class_name: "Gladiator", dps: 5000, share: 0.5, combat_power: 307600 },
  { id: 2, name: "Tovrik", is_self: false, in_party: true, class_code: 12, class_name: "Templar", dps: 4000, share: 0.3, combat_power: 0 },
  { id: 3, name: "Mirelle", is_self: false, in_party: false, class_code: 12, class_name: "Templar", dps: 1000, share: 0.1, combat_power: 1000 },
  // (Your party's too, of a class not known yet.)
  { id: 4, name: "Brannoch", is_self: false, in_party: true, class_code: 0, class_name: null, dps: 100, share: 0.01, combat_power: 0 },
];
const PARTY = [
  { name: "Tovrik", class_code: 12, is_self: false, leader: true, ready: null, server: 1, combat_power: 200, gear_score: 9 },
  { name: "Ysolde", class_code: 11, is_self: true, leader: false, ready: true, server: 1, combat_power: 100, gear_score: null },
];
const STYLES = { on: true, you: true, party: true, style: "royal-gold", frame: "thin-gold", by_class: {} };

async function meter(name_styles, { view = "damage", fallen = [], shown = true, visibility = "visible" } = {}) {
  const doc = { on: {}, running: [], title: "" };
  const root = parse(read("index.html"), doc, RowNode);
  root.className = "widget";
  const link = Object.assign(new RowNode("link", doc), { id: "name-styles-sheet" });
  link.setAttribute("disabled", "");
  Object.assign(doc, {
    documentElement: root, head: new RowNode("head", doc), body: new RowNode("body", doc),
    createElement: (tag) => new RowNode(tag, doc), createElementNS: (_, tag) => new RowNode(tag, doc),
    getElementById: (id) => (id === link.id ? link : root.all().find((n) => n.id === id) || null),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener() {},
  });
  const appearance = (s) => ({ ...APPEARANCE(), row_style: "blocks", highlight: "off", bar_color: "theme", ...(s === undefined ? {} : { name_styles: s }) });
  const p = { doc, root, link, view, rows: ROWS, fallen, shown, visibility, appearance: appearance(name_styles), heard: {}, timers: [] };
  const answers = {
    snapshot: () => ({
      status: { phase: "capturing", message: "", dropped: 0 }, appearance: p.appearance, refresh_ms: 500, meter_view: p.view, meter_fit: true, party_sort: "roster", inspect_lookups: false,
      alerts: [], world_events: [], souls: [], cubes: [], fallen: p.fallen, boss_mechanics: [], boss_ahead: null, sounds: {}, tick: (p.tick = (p.tick || 0) + 1),
      meter: { self_name: "Ysolde", self_id: 1, scope: "party", party_size: 2, party: PARTY, encounter: { active: true, start_us: 1, duration_s: 60, target: "Test Golem", players: p.rows, healing: p.rows.slice(0, 2), taken: p.rows.slice(1), deaths: [], total_dps: 10000, total_damage: 1 } },
    }),
    class_icon: ({ code }) => `icon-${code}`,
    party_gear: () => ({}),
  };
  const context = {
    console, document: doc, performance, getComputedStyle: () => ({ visibility: p.visibility, getPropertyValue: () => "" }), innerHeight: 900, innerWidth: 330, devicePixelRatio: 1,
    requestAnimationFrame: () => 0, setTimeout: (fn, ms) => p.timers.push({ fn, ms }), clearTimeout() {}, setInterval: () => 0, clearInterval() {}, addEventListener() {}, postMessage() {},
    ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }), frameElement: {}, localStorage: { getItem: () => null, setItem() {} },
    __TAURI__: {
      core: { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null) },
      event: { listen: async (name, fn) => (p.heard[name] = fn) },
      window: { getCurrentWindow: () => ({ isVisible: async () => p.shown }) },
    },
  };
  context.window = context.parent = context;
  vm.createContext(context);
  for (const [, f] of read("index.html").matchAll(/<script src="([^"]+)"/g)) vm.runInContext(read(f), context, { filename: f });
  await flush();
  // (Class icons are asked for as the rows are drawn, and there for the next time.)
  p.refresh = async () => (await vm.runInContext("refresh()", context), await flush());
  p.poll = async () => {
    // (The meter's own clock: the last wait it asked for is its poll's.)
    const at = p.timers.findLast((t) => t.fn.name === "poll");
    p.timers = p.timers.filter((t) => t !== at);
    at.fn();
    await flush();
  };
  p.look = async (s) => (p.heard.appearance({ payload: (p.appearance = appearance(s)) }), await flush());
  p.list = () => root.all().find((n) => n.id === "rows");
  p.html = () => p.list().children.map(html);
  // Each row's name, its style and its border.
  p.styled = () => p.list().children.map((r) => {
    const [name, icon] = [r.querySelector(".name"), r.querySelector(".cf")];
    if (name.dataset.nameStyle) assert.equal(name.dataset.n, name.textContent, "drawn from the same words");
    else assert.equal(name.getAttribute("data-n"), null);
    if (icon) assert.deepEqual([icon.children.length, icon.children[0].className, icon.children[0].src !== ""], [1, "class-icon", true], "a border goes round a class icon");
    return [name.textContent, name.dataset.nameStyle ?? null, icon ? icon.dataset.frame : null];
  });
  await p.refresh();
  return p;
}

// The rows as the page made them before there were name styles.
const icon = (code) => (code ? `<img class="class-icon" src="icon-${code}" alt="">` : '<span class="class-icon blank"></span>');
const row = (p, i, blocks, cp, deaths) =>
  `<li class="row${p.is_self ? " self" : ""}${p.class_code ? ` c${p.class_code}` : ""}" title="${p.class_name ? `${p.class_name} · ` : ""}entity ${p.id}" style="--pct: ${((p.dps / 5000) * 100).toFixed(1)}%"><div class="line"><span class="rank">${i}</span><span class="who">${icon(p.class_code)}<span class="who-text"><span class="name"${deaths ?? ""}>${p.name}</span><span class="cp" title="Combat power">${cp}</span></span></span><span class="meter">${blocks}</span><span class="dps">${p.dps >= 1000 ? `${p.dps / 1000},000` : p.dps}</span><span class="share">${(p.share * 100).toFixed(0)}%</span></div></li>`;
const AS_EVER = [row(ROWS[0], 1, "############", "307.6K"), row(ROWS[1], 2, "##########--", "", ' data-deaths=""'), row(ROWS[2], 3, "##----------", "1,000", ' data-deaths="2"'), row(ROWS[3], 4, "#-----------", "")];
const FALLEN = [2, 3, 3];

// ---------------------------------------------------------------- the tests

const tests = {
  "the app's list, the page's and the sheet's are the same, in one order"() {
    const listOf = (name) => {
      const m = bare(store).replace(/\/\/[^\n]*/g, "").match(new RegExp(`pub const ${name}: \\[&str; (\\d+)\\] = \\[([^\\]]*)\\]`));
      assert.ok(m, `store.rs has no ${name}`);
      const list = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
      assert.equal(list.length, Number(m[1]));
      return list;
    };
    for (const [name, list, what] of [["NAME_STYLES", NAME_STYLES, "name"], ["NAME_FRAMES", NAME_FRAMES, "cf"]]) {
      assert.ok(list.length > 15);
      assert.deepEqual(listOf(name).filter((id) => id !== "none"), ids(list), name);
      assert.ok(listOf(name).includes("none"), name);
      const drawn = new Set(rules.flatMap((r) => r.selectors).map((s) => s.match(OWN)).filter((m) => m && m[1].startsWith(what)).map((m) => m[2]));
      assert.deepEqual([...drawn].sort(), ids(list).sort(), `rules for each, and for nothing else: ${name}`);
      assert.equal(new Set(ids(list)).size, list.length);
      for (const s of list) {
        assert.match(s.id, /^[a-z]+(-[a-z]+)*$/);
        assert.ok(s.label && s.says && ["static", "animated"].includes(s.kind) && (what === "cf" || s.group), s.id);
      }
    }
    assert.ok(!ids(NAME_STYLES).some((id) => ids(NAME_FRAMES).includes(id)), "one id for both");
  },

  "every rule is one style's or one border's, or among the few they share"() {
    const shared = new Set();
    for (const { selectors, within } of rules) for (const s of selectors) {
      const m = s.match(OWN);
      if (m) {
        // (In a query of the row's room only: a rule of one's own is without weight.)
        assert.equal(s.includes(HEAVY), within.startsWith("@container"), s);
        continue;
      }
      shared.add(s);
      assert.match(s, /^(html\.row-still )?(\.name\[data-name-style\]|\.cf\[data-frame\])|^\.who(-text:not\(#ns#ns\):has\(> |:has\()\.name\[data-name-style\]\)/, s);
    }
    assert.ok(shared.size <= 36, `${shared.size} shared: ${[...shared].join("\n")}`);
    // The row styles named are the meter's.
    const known = store.match(/pub const ROW_STYLES: \[&str; \d+\] = \[([^\]]*)\]/)[1];
    for (const [, id] of sheet.matchAll(/data-row-style="([a-z]+)"/g)) assert.ok(known.includes(`"${id}"`), id);
    // And what's theirs is for a row of the meter's: the settings page has the row style on its root
    // too, and its tiles of names and borders aren't in one.
    for (const s of shared) if (s.includes("data-row-style") && !s.startsWith(".who")) for (const part of s.match(/\[data-row-style=[^,)]*/g)) assert.match(part, / \.row\b/, s);
  },

  "what a row style does with its class icon it does with one in a border"() {
    // (What's a rule for .who > .class-icon isn't one for the icon in its border.)
    const of = (s) => rules.filter((r) => r.within === "" && r.selectors.includes(`${CF}:is([data-row-style="${s}"] .row *)`)).map((r) => r.body).join("");
    assert.match(bare(read("rowstyles.css")), /\[data-row-style="ladder"\] \.who > \.class-icon \{ align-self: center; \}/);
    assert.match(of("ladder"), /align-self: center;/);
    assert.match(of("terminal"), /display: none;/);
  },

  "a name with room for no letter isn't there, nor is the dark edge of its first one"() {
    const hides = rules.filter((r) => /visibility: hidden;/.test(r.body)).map((r) => [r.selectors.join(), r.within]);
    assert.deepEqual(hides, [
      [NAME, "@container ns-who (max-width: 2.5em)"],
      // (A mark after it has its room too.)
      [`${NAME}:has(~ :is(.leader-mark, .ready-mark))`, "@container ns-who (max-width: 4.2em)"],
      [`${NAME}:has(~ .leader-mark):has(~ .ready-mark)`, "@container ns-who (max-width: 5.9em)"],
    ]);
  },

  "beside a death mark a name has all the room but the mark's, by how many figures its count has"() {
    const css = bare(read("style.css"));
    // (In em: the gap before the mark and the mark itself, less the 0.7em the name's margins give.)
    for (const digits of ["", '[data-digits="1"]', '[data-digits="2"]']) {
      const of = (selector, what) => Number(css.split(`${selector} {`)[1].match(new RegExp(`^[^}]*${what}`))[1]);
      const wide = of(`.name-deaths${digits}`, "[ ;]width: ([\\d.]+)em");
      const kept = of(`${NAME}${HEAVY}:has(+ .name-deaths${digits})`, "--kept: ([\\d.]+)em;");
      // (At the launcher's font the gap is a little more of the name's em.)
      const spare = kept + 0.7 - wide - 0.5 / 0.9;
      assert.ok(spare > 0 && spare < 0.05, `${digits}: ${spare}em to spare`);
    }
    // (Said once, so that where the mark goes, with next to no room, the name has it whatever the count.)
    assert.deepEqual([...css.matchAll(/:has\(\+ \.name-deaths[^{]*\{[^}]*max-width: ([^;]+);/g)].map((m) => m[1]), ["calc(100% - var(--kept))", "calc(100% + 0.7em)"]);
    // In the ledger's sheet it keeps off the cell's edge, as the names do.
    assert.match(css, /\[data-row-style="ledger"\]\[data-ledger="sheet"\] \.row\[data-figures\] \.name-deaths \{ margin-right: var\(--lg-pad\); \}/);
  },

  "nothing is fetched, and nothing costly is asked for"() {
    assert.ok(pictures.length > 20);
    for (const u of pictures) {
      assert.match(u, /^data:image\/svg\+xml,/);
      assert.doesNotMatch(decodeURIComponent(u.slice(19)), /<script|<image|<foreignObject|href=|https?:(?!\/\/www\.w3\.org\/2000\/svg)/i);
    }
    assert.doesNotMatch(sheet, /url\(|@import|@font-face|backdrop-filter|mix-blend-mode|will-change|!important|transition/i);
    for (const [, v] of sheet.matchAll(/[^-]filter:\s*([^;]+);/g)) assert.equal(v, "none");
  },

  "only transform and opacity ever move, and each animated one does"() {
    const by = new Map();
    for (const { selectors, body, within } of rules) {
      const m = body.match(/animation:\s*([^;]+);/);
      if (!m || m[1] === "none") continue;
      assert.equal(within, "");
      for (const s of selectors) {
        const own = s.match(OWN);
        assert.ok(own && own[3], `${s} moves`);
        const [name, time] = m[1].split(" ");
        assert.ok(parseFloat(time) >= 1.6, `${s}: ${time}`);
        assert.ok(keyframes.has(name), name);
        by.set(own[2], name);
      }
    }
    assert.deepEqual([...by.keys()].sort(), [...moving(NAME_STYLES), ...moving(NAME_FRAMES)].sort());
    assert.deepEqual([...new Set(by.values())].sort(), [...keyframes.keys()].sort());
    for (const [name, body] of keyframes) for (const [, what] of body.matchAll(/([\w-]+)\s*:/g)) assert.ok(["transform", "opacity"].includes(what), `${name} moves ${what}`);
    // app.js knows them by their names.
    for (const name of keyframes.keys()) assert.match(name, /^(ns|cf)-/);
  },

  "and none with rows that stand still, with less motion, or while nobody sees it"() {
    // (Each stops both layers of any name or border: so every animated one, whichever moves.)
    const stops = (list, within, selector) => list.some((r) => r.within === within && r.selectors.includes(selector) && /animation: none;/.test(r.body));
    for (const w of [NAME, CF]) for (const layer of ["::before", "::after"]) {
      assert.ok(stops(rules, "", `html.row-still ${w}${layer}`), w + layer);
      assert.ok(stops(rules, "@media (prefers-reduced-motion: reduce)", `${w}${HEAVY}${layer}`), w + layer);
    }
    assert.match(bare(read("style.css")), /html\.names-unseen :is\(\.name\[data-name-style\], \.cf\[data-frame\]\)::before,\s*html\.names-unseen :is\(\.name\[data-name-style\], \.cf\[data-frame\]\)::after \{ animation: none; \}/);
  },

  "the page has them last, the sheet asleep till they're on, and a small font of their own"() {
    const page = read("index.html");
    assert.match(page, /<link id="name-styles-sheet" rel="stylesheet" href="namestyles\.css" disabled>\s*<\/head>/);
    assert.ok(page.indexOf('src="namestyles.js"') > 0 && page.indexOf('src="namestyles.js"') < page.indexOf('src="app.js"'));
    const face = bare(read("style.css")).match(/@font-face \{([^}]*)\}/)[1];
    assert.match(face, /font-family: "Sora";/);
    assert.match(face, /font-weight: 800;/);
    // (The styles' fills are set to this font's height as the launcher's pages have it.)
    const height = (css) => [...css.matchAll(/(ascent|descent|line-gap)-override: [^;]+/g)].map((m) => m[0]);
    assert.deepEqual(height(face), height(bare(read("pagekit.css")).match(/@font-face \{[^}]*"Sora"[^}]*\}/)[0]));
    const file = new URL(`../ui/${face.match(/url\("([^"]+)"\)/)[1]}`, import.meta.url);
    assert.equal(readFileSync(file).subarray(0, 4).toString("latin1"), "wOF2");
    assert.ok(statSync(file).size < 20_000);
  },

  async "off, the rows are as ever: every element, class and attribute"() {
    for (const off of [undefined, null, { ...STYLES, on: false }, { ...STYLES, on: false, by_class: { 11: { style: "cut-ruby", frame: "sun-halo" } } }]) {
      const p = await meter(off, { fallen: FALLEN });
      assert.deepEqual(p.html(), AS_EVER);
      assert.equal(p.link.disabled, true, "nor is the sheet fetched");
      assert.equal(p.root.className.includes("names-unseen"), false);
    }
    // The party's rows too.
    const party = (await meter({ ...STYLES, on: false }, { view: "party" })).html();
    assert.deepEqual(party, (await meter(undefined, { view: "party" })).html());
    assert.match(party[0], /<span class="who"><img class="class-icon" src="icon-12" alt=""><span class="name">Tovrik<\/span><span class="w-i i-star leader-mark" aria-hidden="true" title="Leader"><\/span><\/span>/);
    assert.doesNotMatch(party.join(""), /data-n|class="cf"/);
  },

  async "on, a row they don't apply to is still as ever"() {
    const p = await meter({ ...STYLES, by_class: { 12: { style: "cut-ruby", frame: "sun-halo" } } }, { fallen: FALLEN });
    assert.equal(p.html()[2], AS_EVER[2], "a stranger's");
    assert.notEqual(p.html()[1], AS_EVER[1]);
    for (const none of [{ you: false, party: false }, { style: "none", frame: "none" }]) assert.deepEqual((await meter({ ...STYLES, ...none }, { fallen: FALLEN })).html(), AS_EVER);
    assert.deepEqual((await meter({ ...STYLES, party: false }, { fallen: FALLEN })).html().slice(1), AS_EVER.slice(1));
    assert.equal((await meter({ ...STYLES, you: false }, { fallen: FALLEN })).html()[0], AS_EVER[0]);
  },

  async "who gets which: you, your party, everyone's and each class's own"() {
    const general = [["none", null], ["royal-gold", "royal-gold"]];
    const frames = [["none", null], ["thin-gold", "thin-gold"]];
    const own = [[undefined, undefined], ["", ""], ["none", "none"], ["cut-ruby", ""], ["", "sun-halo"], ["cut-ruby", "sun-halo"]];
    const pick = (mine, all) => (mine === undefined || mine === "" ? all : mine === "none" ? null : mine);
    for (const on of [true, false]) for (const you of [true, false]) for (const party of [true, false]) for (const [style, s] of general) for (const [frame, f] of frames) for (const [cs, cf] of own) {
      const by_class = cs === undefined ? {} : { 11: { style: cs, frame: cf }, 12: { style: cs, frame: cf } };
      const p = await meter({ on, you, party, style, frame, by_class });
      const mine = [pick(cs, s), pick(cf, f)];
      const none = [null, null];
      const why = JSON.stringify(p.appearance.name_styles);
      assert.deepEqual(p.styled(), [
        ["Ysolde", ...(on && you ? mine : none)],
        ["Tovrik", ...(on && party ? mine : none)],
        ["Mirelle", ...none],
        // (No class yet: everyone's; and a border has nothing to go round.)
        ["Brannoch", on && party ? s : null, null],
      ], why);
      p.view = "party";
      await p.refresh();
      assert.deepEqual(p.styled(), [["Tovrik", ...(on && party ? mine : none)], ["Ysolde", ...(on && you ? mine : none)]], why);
    }
  },

  async "in the healing and damage taken rows too; and an id the page doesn't know is no style"() {
    for (const view of ["healing", "taken"]) {
      const p = await meter(STYLES, { view });
      assert.deepEqual(p.styled().find(([n]) => n === "Tovrik"), ["Tovrik", "royal-gold", "thin-gold"], view);
    }
    assert.deepEqual((await meter({ ...STYLES, style: "gone", frame: "gone" })).html(), (await meter(undefined)).html());
  },

  async "a styled name's deaths stand beside it, before its combat power"() {
    const p = await meter({ ...STYLES, frame: "none" }, { fallen: [...FALLEN, 1] });
    const said = () => p.list().children.map((r) => [r.querySelector(".name").getAttribute("data-deaths"), r.querySelector(".who-text").children.map((n) => (n.className === "cp" ? "cp" : n.textContent)).join("|")]);
    assert.deepEqual(said(), [[null, "Ysolde|☠|cp"], [null, "Tovrik|☠|cp"], ["2", "Mirelle|cp"], [null, "Brannoch|cp"]]);
    p.fallen = [1, 1, 1];
    await p.refresh();
    assert.deepEqual(said().slice(0, 2), [[null, "Ysolde|☠3|cp"], [null, "Tovrik|cp"]]);
    // (How wide it is goes by how many figures it has: none, one, or two.)
    const digits = () => p.list().children[0].querySelector(".name-deaths").getAttribute("data-digits");
    assert.equal(digits(), "1");
    p.fallen = Array(12).fill(1);
    await p.refresh();
    assert.equal(digits(), "2");
    p.fallen = [1];
    await p.refresh();
    assert.equal(digits(), null);
    p.fallen = [1, 1, 1];
    await p.refresh();
    await p.look({ ...STYLES, on: false });
    assert.deepEqual(said().slice(0, 2), [["3", "Ysolde|cp"], [null, "Tovrik|cp"]]);
  },

  async "a change dresses the rows that are up at once, the same rows, and off leaves nothing behind"() {
    const p = await meter(undefined, { fallen: FALLEN });
    const rows = [...p.list().children];
    assert.equal(p.link.disabled, true);
    await p.look(STYLES);
    assert.equal(p.link.disabled, false, "the sheet is on");
    assert.deepEqual(p.styled()[0], ["Ysolde", "royal-gold", "thin-gold"]);
    await p.look({ ...STYLES, by_class: { 11: { style: "late-dusk", frame: "" } } });
    assert.deepEqual(p.styled().slice(0, 2), [["Ysolde", "late-dusk", "thin-gold"], ["Tovrik", "royal-gold", "thin-gold"]]);
    await p.look({ ...STYLES, you: false, frame: "sun-halo" });
    assert.deepEqual(p.styled().slice(0, 2), [["Ysolde", null, null], ["Tovrik", "royal-gold", "sun-halo"]]);
    await p.look({ ...STYLES, on: false });
    assert.deepEqual(p.html(), AS_EVER);
    assert.deepEqual([...p.list().children], rows);
    assert.equal(p.link.disabled, true);
  },

  async "nothing is written again while nothing changed; another name is, both ways it's drawn"() {
    const p = await meter({ ...STYLES, style: "turning-sky" }, { fallen: FALLEN });
    const kept = p.list().children.map((r) => r.querySelector(".who").all());
    let writes = 0;
    for (const n of kept.flat()) for (const k of ["setAttribute", "removeAttribute", "replaceChildren", "insertBefore", "append", "remove"]) {
      const was = n[k];
      n[k] = function (...a) { writes += 1; return was.apply(this, a); };
    }
    for (let i = 0; i < 5; i++) await p.refresh();
    assert.equal(writes, 0);
    p.list().children.forEach((r, i) => assert.deepEqual(r.querySelector(".who").all(), kept[i]));
    p.rows = ROWS.map((r) => (r.id === 2 ? { ...r, name: "Kaelthorn" } : r));
    await p.refresh();
    assert.deepEqual(p.styled()[1].slice(0, 2), ["Kaelthorn", "turning-sky"]);
  },

  async "someone who joins or leaves your party is dressed, or not, from the next redraw"() {
    const p = await meter(STYLES);
    p.rows = ROWS.map((r) => ({ ...r, in_party: r.id === 3 }));
    await p.refresh();
    assert.deepEqual(p.styled().map(([, s]) => s), ["royal-gold", null, "royal-gold", null]);
  },

  async "one that moves goes by the page's clock, whenever its row was put there"() {
    const animation = (animationName, startTime) => ({ animationName, startTime });
    const p = await meter({ ...STYLES, style: "turning-sky" }, { view: "party" });
    p.doc.running = [animation("ns-turning-sky", null), animation("cf-racing-light", 812), animation("cards-lift", 900), animation(undefined, 5)];
    await p.refresh();
    assert.deepEqual(p.doc.running.map((a) => a.startTime), [0, 0, 900, 5]);
    // (With none that moves nothing's asked.)
    const still = await meter(STYLES, { view: "party" });
    still.doc.running = null;
    await still.refresh();
  },

  async "and rests while nobody sees the overlay"() {
    const p = await meter({ ...STYLES, style: "turning-sky" });
    const rests = async (change) => (Object.assign(p, change), await p.poll(), p.root.classList.contains("names-unseen"));
    assert.equal(await rests({}), false);
    assert.equal(await rests({ shown: false }), true, "its window hidden");
    assert.equal(await rests({ shown: true }), false);
    assert.equal(await rests({ visibility: "hidden" }), true, "out of sight for the map");
    assert.equal(await rests({ visibility: "visible" }), false);
    // One class's alone that moves is one that moves; none that does, or rows that stand still, and nothing's asked.
    await p.look({ ...STYLES, by_class: { 12: { style: "", frame: "sun-halo" } } });
    assert.equal(await rests({ shown: false }), true);
    await p.look(STYLES);
    assert.equal(await rests({}), false);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try {
    await test();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${e.stack}`);
  }
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exitCode = failed ? 1 : 0;
