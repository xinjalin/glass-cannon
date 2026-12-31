// The attack direction's and the market pins' own settings, whole (their pages with their
// scripts, theme.js, panel.js and pagekit.js), around a stand-in for the app: what they draw and
// say in every state, and what a click, a slider and a word typed send.
// node crates/glass-cannon/ui-tests/ws-direction-marketpinslook.test.mjs (exits non-zero on a
// failure). Made-up items only.
//
// What it holds them to: no word in square brackets, in no state; a name on all that's pressed;
// one of a choice picked, always; a change sent by its own name; what's off stands back; the
// site whose prices they are, that they're asks and how old, in sight; and nothing asked but
// what's read.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    this.style.removeProperty = (k) => delete this.props[k];
  }
  get nodeType() { return 1; }
  hasAttribute(k) { return k in this.attrs; }
  get type() { return this.attrs.type || ""; }
  set type(v) { this.attrs.type = String(v); }
  get options() { return this.all().filter((n) => n.tag === "option"); }
  get selectedOptions() { return this.options.filter((o) => o.value === this.value).slice(0, 1); }
  append(...kids) {
    for (const k of kids) if (typeof k !== "string" && k.parentElement) k.parentElement.kids = k.parentElement.kids.filter((x) => x !== k);
    super.append(...kids);
  }
  // (The stand-in's selectors know double quotes, and no :is().)
  querySelectorAll(s) { return super.querySelectorAll(s.replace(/'/g, '"')); }
  removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter((f) => f !== fn); }
  getClientRects() { return []; }
}

const FIRST = { back: true, back_word: "BEHIND", back_tone: "good", front: true, front_word: "FRONT", front_tone: "bad", side: true, side_word: "SIDE", side_tone: "warn", size: 100, stays: 2, bosses: false };
const LOOK = { server: true, world: false, median: false, cheapest: true, arrow: true, amount: false, percent: true, kina: false, flash: true, sound: true, sound_choice: "chime", rows: 10 };
const PINS = [{ item: 700, name: "Made-up Stone", grade_class: "Epic" }, { item: 701, name: "Made-up Soul", grade_class: "Rare" }, { item: 702, name: "Made-up Soul", grade_class: null }, { item: 703, name: null, grade_class: null }];
const VIEW = (more = {}, look = {}) => ({ enabled: true, widget_on: true, world: 2503, world_name: "Made-up World", pins: PINS, pins_most: 20, alerts: [{ item: 700, below: 120000, above: 400000 }], link: "https://a2-tracker.com/", ...more, look: { ...LOOK, ...look } });
const SOUNDS = { on: true, volume: 100, built_in: [{ id: "builtin:one", name: "bell, made up" }], files: [{ name: "Made-up Horn.wav" }] };

// `inside`: in the launcher's Widgets page. `hidden`: not to be seen.
async function open(page, answers, { inside = false, hidden = false, shell } = {}) {
  const doc = { on: {}, hidden, activeElement: null, hasFocus: () => true };
  const html = read(`${page}.html`);
  const root = parse(html, doc, PageNode);
  root.className = `${html.match(/<html[^>]* class="([^"]*)"/)[1]}${inside ? " in-shell" : ""}`;
  Object.assign(root.style, { removeProperty() {} });
  const body = new PageNode("body", doc);
  body.dataset.panel = page;
  Object.assign(doc, {
    documentElement: root, body, fonts: { ready: Promise.resolve() },
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
    removeEventListener() {},
  });
  // A <select>'s and a slider's value is its own, not its attribute's.
  const p = { doc, $: doc.getElementById, calls: [], told: [], polls: [], answers };
  let now = 1e6, made = 0;
  let timers = [];
  const heard = {};
  const context = {
    console, document: doc, queueMicrotask, structuredClone, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    location: { search: "?bar=1", pathname: `/${page}.html` },
    Date: class extends Date { static now() { return now; } },
    setInterval: (fn) => p.polls.push(fn), clearInterval() {},
    setTimeout: (fn, ms = 0) => (timers.push({ id: (made += 1), at: now + ms, fn }), made),
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "", marginBottom: "0", paddingBottom: "0" }),
    addEventListener() {}, postMessage: (m) => p.told.push(structuredClone(m)),
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          p.calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
          const a = p.answers[cmd];
          const got = typeof a === "function" ? await a(args) : a;
          return got === undefined ? null : structuredClone(got);
        },
      },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({}) },
    },
  };
  context.window = context.parent = context;
  // (What inshell.js gives a page in the launcher.)
  if (shell) context.GCInShell = shell;
  vm.createContext(context);
  for (const [, f] of html.matchAll(/<script src="([^"]+)"/g)) if (f !== "inshell.js") vm.runInContext(read(f), context, { filename: f });
  await flush();
  const seen = (n) => { for (let at = n; at; at = at.parentElement) if (at.hidden) return false; return true; };
  return Object.assign(p, {
    seen,
    q: (s) => root.querySelector(s),
    all: (s) => root.querySelectorAll(s),
    text: (id) => p.$(id).textContent,
    // All that's read and heard on the page now: words, and what's in title and aria-label.
    words: () => root.all().filter(seen).flatMap((n) => [...n.kids.filter((k) => typeof k === "string"), n.title, n.getAttribute("aria-label") || ""]).filter(Boolean),
    asked: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
    // A value one of the page's scripts has.
    own: (name) => JSON.parse(JSON.stringify(vm.runInContext(name, context))),
    async click(n, more = {}) { assert.ok(n, "nothing to click"); if (!n.disabled) n.fire("click", { detail: 1, ...more }); await flush(); },
    async tab(name) { await p.click(root.querySelector(`.bs-tabs [data-tab="${name}"]`)); },
    async slide(n, v) { n.value = String(v); n.fire("input"); await flush(); },
    async doc_(type, target, more = {}) { for (const fn of doc.on[type] || []) fn({ target, buttons: 1, ...more }); await flush(); },
    async poll() { for (const fn of p.polls) fn(); await flush(); },
    async wait(ms) { now += ms; const due = timers.filter((t) => t.at <= now); timers = timers.filter((t) => t.at > now); for (const t of due) t.fn(); await flush(); },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
  });
}
// No square brackets round any word, in every tab; and a name on all that's pressed.
async function plain(p, what) {
  const tabs = p.all(".bs-tabs [data-tab]").map((b) => b.dataset.tab);
  for (const t of tabs.length ? tabs : [""]) {
    if (t) await p.tab(t);
    for (const w of p.words()) assert.ok(!/\[[^\]]*\]/.test(w), `${what} ${t}: ${w}`);
    for (const w of p.words()) assert.ok(!/undefined|null|NaN/.test(w), `${what} ${t}: ${w}`);
    for (const n of [...p.all("button"), ...p.all("select"), ...p.all("input")]) {
      if (!p.seen(n) || n.type === "color") continue;
      const by = n.getAttribute("aria-labelledby");
      assert.ok(n.getAttribute("aria-label") || n.textContent.trim() || (by && p.text(by)), `${what} ${t}: a ${n.tag} without a name (${n.id || n.className})`);
    }
    // One of a choice, and no more.
    for (const c of p.all('[role="radiogroup"]')) if (p.seen(c)) assert.equal(c.all().filter((b) => b.getAttribute("aria-checked") === "true").length, 1, `${what} ${t}: ${c.getAttribute("aria-label")}`);
    for (const s of p.all(".bs-toggle")) if (p.seen(s)) assert.match(s.getAttribute("aria-pressed") || "", /^(true|false)$/, `${what} ${t}: a switch not set`);
  }
}
const off = (p) => Object.fromEntries(p.all(".bs-line").filter((l) => l.classList.contains("off")).map((l) => [l.querySelector(".name").children[0].textContent, l.querySelector(".why").hidden ? "" : l.querySelector(".why").textContent]));
// The app, as far as the two pages ask it: a change is kept.
async function direction(more = {}, at = {}) {
  let kept = { ...FIRST, ...more };
  return open("attackdirectionsettings", { attack_direction_setup: () => kept, set_attack_direction: ({ change }) => (kept = { ...kept, ...change }), reset_attack_direction: () => (kept = { ...FIRST }) }, at);
}
async function pins(view = VIEW(), more = {}, at = {}) {
  const p = await open("marketpinssettings", {
    market_pins_view: () => view, sounds: SOUNDS,
    set_market_pins_look: ({ look }) => void (view = { ...view, look }),
    move_market_pin: ({ item, by }) => { const l = [...view.pins], i = l.findIndex((x) => x.item === item); l.splice(i + by, 0, ...l.splice(i, 1)); view = { ...view, pins: l }; },
    set_market_pin: ({ item }) => void (view = { ...view, pins: view.pins.filter((x) => x.item !== item) }),
    ...more,
  }, at);
  return Object.assign(p, { now: (v) => (view = v) });
}
const order = (p) => p.all("#mps-pins .tp-row").map((r) => r.querySelector(".tp-name").textContent);

await run({
  async "the attack direction's settings: no brackets and no nameless button, in any state"() {
    for (const [what, more, at] of [["as at first"], ["all off", { back: false, front: false, side: false }], ["largest, bosses", { size: 300, stays: 5, bosses: true, back_word: "W".repeat(24) }], ["in the launcher", {}, { inside: true }]]) {
      const p = await direction(more, at);
      await plain(p, `attack direction, ${what}`);
      assert.deepEqual(p.all(".gk-label").map((h) => h.textContent), ["Words and colours", "Text", "Hits"]);
      assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "appearance"), ["attack_direction_setup"], what);
    }
  },

  async "each colour, switch and slider sends its own setting and shows it"() {
    const p = await direction();
    const sent = () => p.asked("set_attack_direction").at(-1).change;
    for (const box of p.all("[data-tone-of]")) {
      assert.equal(box.children.length, 5);
      for (const b of box.children) {
        assert.ok(b.title, "a colour says what it is");
        await p.click(b);
        assert.deepEqual(sent(), { [box.dataset.toneOf]: b.dataset.tone });
        assert.deepEqual(box.children.filter((x) => x.getAttribute("aria-checked") === "true").map((x) => x.dataset.tone), [b.dataset.tone]);
      }
    }
    for (const t of p.all(".bs-toggle")) for (const on of [t.dataset.toggle === "bosses", t.dataset.toggle !== "bosses"]) {
      await p.click(t);
      assert.deepEqual(sent(), { [t.dataset.toggle]: on });
      assert.equal(t.getAttribute("aria-pressed"), String(on));
      const line = t.closest(".ad-line");
      if (line) assert.equal(line.classList.contains("off"), !on, "a direction that's off stands back");
      assert.ok(!t.disabled, "and can be turned on again");
    }
    for (const [k, v, said] of [["size", 150, "150%"], ["stays", 4, "4 s"]]) {
      await p.slide(p.q(`input[data-key="${k}"]`), v);
      assert.deepEqual(sent(), { [k]: v });
      assert.equal(p.q(`.bs-value[data-for="${k}"]`).textContent, said);
    }
    await p.click(p.$("ad-reset"));
    assert.equal(p.asked("reset_attack_direction").length, 1);
    assert.equal(p.q('.bs-value[data-for="size"]').textContent, "100%");
  },

  async "one that's off can be set up before it's on: its word and colours take the mouse"() {
    const p = await direction({ front: false });
    const line = p.q('.ad-line[data-direction="front"]');
    assert.ok(line.classList.contains("off"));
    await p.click(p.q('[data-tone-of="front_tone"]').children[3]);
    assert.deepEqual(p.asked("set_attack_direction"), [{ change: { front_tone: "accent" } }]);
    assert.ok([...line.querySelectorAll("button"), ...line.querySelectorAll("input")].every((e) => !e.disabled));
    // The kit has a row that's off take no clicks: not this one.
    assert.match(read("pagekit.css"), /\.gk-row\.off :is\(button, input, select\) \{ pointer-events: none;/);
    for (const e of ["button", "input"]) assert.match(read("barsettings.css"), new RegExp(`html\\.kit #bs \\.bs-entry\\.off ${e} \\{[^}]*pointer-events: auto`));
  },

  async "in the launcher the colours to pick are the overlay's own, not the scene's"() {
    // The launcher's half: what's saved comes by, and the page gets the scene's instead.
    const shell = { dress: (a) => ({ ...a, theme: "custom", font: "JetBrains Mono" }) };
    const SAVED = { theme: "seafoam-light", font_size: 14, opacity: 80, bar_color: "theme", text_opacity: 100 };
    const p = await direction({}, { inside: true, shell });
    const boxes = p.all("[data-tone-of]");
    const themes = () => [...new Set(boxes.map((b) => b.dataset.theme))];
    assert.equal(boxes.length, 3);
    assert.deepEqual(themes(), ["night"], "the first theme's, till it's known");
    const dressed = shell.dress(SAVED);
    assert.deepEqual(themes(), ["seafoam-light"]);
    assert.equal(dressed.theme, "custom", "and the page still gets the launcher's");
    // Every theme there is has its colours by that name, or takes theme.css's for all.
    assert.match(read("theme.css"), /\[data-theme="seafoam-light"\] \{[^}]*--ok: #217a4a;/);
    const all = read("theme.css").match(/\n:root \{[\s\S]*?\n\}/)[0];
    const rest = read("attackdirectionsettings.css").match(/html\.kit\.in-shell \.ad-line \{([^}]*)\}/)[1];
    for (const v of ["--ok", "--warn", "--bad", "--text"]) assert.equal(rest.match(new RegExp(`${v}: (#\\w+);`))[1], all.match(new RegExp(`${v}: (#\\w+);`))[1], v);
    // Colours of your own, and gone again with them.
    const own = () => boxes.map((b) => [b.dataset.theme, b.props["--accent"], b.props["--text"]]);
    shell.dress({ ...SAVED, theme: "#ff8800", text_color: "#ffffff" });
    for (const o of own()) assert.deepEqual(o, ["custom", "#ffa53d", "rgba(255, 255, 255, 1.000)"], "made to read, as the widget has it");
    shell.dress({ ...SAVED, accent_color: "#ffaa00" });
    for (const o of own()) assert.deepEqual(o, ["seafoam-light", "#cc8800", undefined]);
    shell.dress(SAVED);
    for (const o of own()) assert.deepEqual(o, ["seafoam-light", undefined, undefined]);
    // On the overlay the page has the theme itself, and nothing's put on them.
    assert.ok((await direction()).all("[data-tone-of]").every((b) => !b.dataset.theme));
  },

  async "the market pins' settings: no brackets and no nameless button, in any state and tab"() {
    for (const [what, view, more, at] of [
      ["as it is"],
      ["nothing pinned", VIEW({ pins: [], alerts: [] })],
      ["prices off", VIEW({ enabled: false })],
      ["the widget off, no world", VIEW({ widget_on: false, world: null, world_name: null })],
      ["no world known", VIEW({ world: null, world_name: null })],
      ["a world without a name", VIEW({ world_name: null })],
      ["no sound", VIEW({}, { sound: false })],
      ["alert sound off", VIEW(), { sounds: { ...SOUNDS, on: false } }],
      ["in the launcher", VIEW(), {}, { inside: true }],
    ]) {
      const p = await pins(view, more, at);
      await plain(p, `market pins, ${what}`);
      assert.deepEqual([...new Set(p.calls.map(([c]) => c))].filter((c) => c !== "appearance").sort(), ["market_pins_view", "sounds"], `${what}: only what's read, no site`);
    }
    await assert.doesNotReject(pins(VIEW(), { market_pins_view: () => { throw "made-up error"; } }));
  },

  async "each figure's switch and the rows send the whole look, changed by that"() {
    const p = await pins();
    let look = { ...LOOK };
    const sent = () => p.asked("set_market_pins_look").at(-1).look;
    assert.deepEqual(p.all(".bs-toggle").map((t) => t.dataset.look).sort(), Object.keys(LOOK).filter((k) => typeof LOOK[k] === "boolean").sort());
    for (const t of p.all(".bs-toggle")) for (const n of [0, 1]) {
      await p.click(t);
      look = { ...look, [t.dataset.look]: !look[t.dataset.look] };
      assert.deepEqual(sent(), look, `${t.dataset.look} ${n}`);
      assert.equal(t.getAttribute("aria-pressed"), String(look[t.dataset.look]));
    }
    for (const b of p.$("mps-rows").children) {
      await p.click(b);
      look = { ...look, rows: Number(b.textContent) };
      assert.deepEqual(sent(), look);
      assert.deepEqual(p.$("mps-rows").children.filter((x) => x.getAttribute("aria-checked") === "true").map((x) => x.textContent), [b.textContent]);
    }
  },

  async "the sound: still while it's off, said when nothing sounds or it can't be played"() {
    let p = await pins(VIEW({}, { sound: false }));
    const line = () => p.$("mps-sound").closest(".bs-line");
    assert.ok(line().classList.contains("off") && p.$("mps-sound").disabled && p.$("mps-hear").disabled);
    assert.equal(line().title, "No effect: the alerts' sound is off");
    await p.click(p.q('[data-look="sound"]'));
    assert.ok(!line().classList.contains("off") && !p.$("mps-sound").disabled && !p.$("mps-hear").disabled && !line().title);
    // Another picked: sent, its whole name under the pointer; and said when it can't be played.
    p.$("mps-sound").value = "Made-up Horn.wav";
    p.$("mps-sound").fire("change");
    await flush();
    assert.equal(p.asked("set_market_pins_look").at(-1).look.sound_choice, "Made-up Horn.wav");
    assert.equal(p.$("mps-sound").title, "Made-up Horn.wav");
    assert.ok(p.$("mps-unheard").hidden && p.$("mps-sound-off").hidden);
    await p.click(p.$("mps-hear"));
    assert.deepEqual(p.asked("sound_bytes"), [{ name: "Made-up Horn.wav" }]);
    assert.ok(!p.$("mps-unheard").hidden && p.text("mps-unheard-said") === "Couldn't play Made-up Horn.wav.");
    p = await pins(VIEW(), { sounds: { ...SOUNDS, on: false } });
    assert.ok(!p.$("mps-sound-off").hidden, "alert sound is off for everything");
  },

  async "the widget's own volume: before its sound, heard at once, saved a moment after, still while its sound is off"() {
    const p = await pins();
    const slider = p.q('input[data-volume="market-pins"]');
    const said = p.q('[data-volume-for="market-pins"]');
    const line = slider.closest(".bs-line");
    const loud = () => Math.round(p.own("soundVolume") * 1000);
    const lines = p.all(".bs-line");
    assert.equal(lines.indexOf(line) + 1, lines.indexOf(p.$("mps-sound").closest(".bs-line")));
    assert.equal(p.all("[data-volume]").length, 1);
    assert.deepEqual([slider.value, said.textContent, loud()], ["100", "100%", 1000], "all of the main volume, unless it's set");
    p.answers.sounds = { ...SOUNDS, volume: 40, volumes: { "market-pins": 65, "combat-text": 5 } };
    await p.tell("sounds-changed");
    assert.deepEqual([slider.value, said.textContent, loud()], ["65", "65%", 260]);
    // Moved: said and heard at once, and saved once; none of the look.
    slider.focus();
    await p.slide(slider, 30);
    await p.slide(slider, 50);
    assert.deepEqual([said.textContent, loud(), p.asked("set_widget_volume")], ["50%", 200, []]);
    await p.wait(150);
    assert.deepEqual([p.asked("set_widget_volume"), p.asked("set_market_pins_look")], [[{ widget: "market-pins", volume: 50 }], []]);
    // At 0 nothing sounds, and it's said why; till it's moved.
    await p.slide(slider, 0);
    assert.equal(said.textContent, "Muted");
    await p.click(p.$("mps-hear"));
    assert.deepEqual([p.$("mps-unheard").hidden, p.text("mps-unheard-said")], [false, "This widget is muted: its volume is at 0."]);
    await p.slide(slider, 20);
    assert.ok(p.$("mps-unheard").hidden);
    slider.fire("change");
    await flush();
    assert.deepEqual(p.asked("set_widget_volume").at(-1), { widget: "market-pins", volume: 20 }, "let go: saved at once");
    // Set elsewhere while it's in hand: as it is now, once it's left.
    await p.tell("sounds-changed");
    assert.deepEqual([slider.value, loud()], ["20", 80]);
    slider.blur();
    assert.deepEqual([slider.value, said.textContent, loud()], ["65", "65%", 260]);
    await p.click(p.q('[data-look="sound"]'));
    assert.ok(slider.disabled && line.classList.contains("off"));
    assert.equal(line.title, "No effect: the alerts' sound is off");
    await p.click(p.q('[data-look="sound"]'));
    assert.ok(!slider.disabled && !line.classList.contains("off") && !line.title);
  },

  async "the pins: in their order, moved and taken off, each told apart"() {
    const p = await pins();
    await p.tab("pins");
    assert.deepEqual(order(p), ["Made-up Stone", "Made-up Soul", "Made-up Soul", "Item 703"]);
    assert.deepEqual(p.all("#mps-pins .tp-row").map((r) => r.querySelectorAll(".tp-meta").map((m) => m.textContent)), [["Alert at or below 120,000, at or above 400,000"], ["ID 701"], ["ID 702"], []]);
    assert.ok(p.all("#mps-pins .tp-name").every((n, i) => n.title.endsWith(`ID ${700 + i}`)), "its number, under the pointer");
    assert.equal(p.text("mps-pins-note"), "4 of 20, in the widget's order");
    assert.deepEqual(["up-700", "down-700", "up-703", "down-703"].map((k) => !!p.q(`[data-key="${k}"]`).disabled), [true, false, false, true]);
    await p.click(p.q('[data-key="down-700"]'));
    assert.deepEqual(p.asked("move_market_pin"), [{ item: 700, by: 1 }]);
    assert.equal(order(p)[1], "Made-up Stone");
    await p.click(p.q('[data-key="up-703"]'));
    assert.deepEqual(p.asked("move_market_pin").at(-1), { item: 703, by: -1 });
    await p.click(p.q('[data-key="cross-701"]'));
    assert.deepEqual(p.asked("set_market_pin"), [{ item: 701, on: false }]);
    assert.ok(!p.q('[data-key="cross-701"]') && p.text("mps-pins-note") === "3 of 20, in the widget's order");
    for (const id of [700, 702, 703]) await p.click(p.q(`[data-key="cross-${id}"]`));
    assert.equal(p.text("mps-pins"), "Nothing pinned yet.");
  },

  async "pins changed elsewhere while one's button is pressed wait till it's let go"() {
    const p = await pins();
    await p.tab("pins");
    const b = p.q('[data-key="cross-701"]');
    await p.doc_("pointerdown", b);
    p.now(VIEW({ pins: PINS.slice(1) }));
    await p.tell("market-pins");
    assert.ok(p.$("mps-pins").contains(b), "still the one that's pressed");
    await p.doc_("pointerup", b);
    await p.wait(1);
    assert.equal(order(p).length, 3);
  },

  async "whose prices they are, that they're asks and how old: in sight; and when they're off, in every tab"() {
    let p = await pins();
    assert.ok(p.$("mps-state-line").hidden);
    await p.tab("about");
    // (What's folded away isn't in sight.)
    const words = p.all(".bs-tab").find((s) => s.dataset.tab === "about").all().filter((n) => p.seen(n) && !n.closest(".gk-more")).flatMap((n) => n.kids.filter((k) => typeof k === "string")).join(" ");
    for (const w of ["A2-Tracker", "Asks, not sales", "5 minutes behind", "under the licence it gave Glass Cannon", "only when you click its refresh button"]) assert.ok(words.includes(w), w);
    assert.equal(p.text("mps-state"), "Its refresh button asks about Made-up World, the Market page's world.");
    await p.click(p.$("mps-link"));
    assert.deepEqual(p.asked("open_market_link"), [{ url: "https://a2-tracker.com/" }]);
    p = await pins(VIEW({ enabled: false }));
    for (const t of ["show", "pins", "about"]) {
      await p.tab(t);
      assert.deepEqual(p.all(".bs-tab").filter((s) => p.seen(s)).map((s) => s.dataset.tab), [t], "one tab at a time");
      assert.ok(!p.$("mps-state-line").hidden && /^Market prices are off in Settings, General/.test(p.text("mps-state")) && p.$("mps-state").classList.contains("warn"), t);
    }
    // Prices on, but another source than A2-Tracker's: that, and not that they're off.
    p = await pins(VIEW({ enabled: false, switch_on: true, price_source_name: "Your prices" }));
    assert.ok(!p.$("mps-state-line").hidden);
    assert.equal(p.text("mps-state"), "This widget shows A2-Tracker's asks, and the Market page's prices are set to come from Your prices: your pins by name only.");
    p = await pins(VIEW({ widget_on: false }));
    await p.tab("about");
    // (Beside it on the overlay its switch is in the arrange menu, in the launcher on the Widgets
    // page; pressed there with this page open, it's said here at once.)
    assert.equal(p.text("mps-state"), "The widget is off. Its switch is on the launcher's Widgets page and in the arrange menu.");
    p.answers.market_pins_view = VIEW({ widget_on: true });
    await p.tell("hud-widgets", ["market-pins"]);
    assert.match(p.text("mps-state"), /^Its refresh button asks about/);
    p.answers.market_pins_view = VIEW({ widget_on: false });
    await p.tell("hud-widgets", []);
    assert.match(p.text("mps-state"), /^The widget is off/);
  },

  "each row is the kit's, with a name"() {
    for (const f of ["attackdirectionsettings.html", "marketpinssettings.html"]) {
      const html = read(f);
      const lines = [...html.matchAll(/<div class="([^"]*\bbs-line\b[^"]*)"[^>]*>(.{0,30})/g)];
      assert.ok(lines.length >= 6, f);
      for (const [all, cls, then] of lines) assert.ok(/\bgk-row\b/.test(cls) && then.startsWith('<span class="name"'), `${f}: ${all}`);
      for (const [all] of html.matchAll(/<(?:span|button)[^>]*class="bs-(?:choice|toggle|value|swatches)[^>]*>/g)) assert.match(all, /gk-(seg|switch|value|swatches)/, f);
      for (const [all] of html.matchAll(/<input type="range"[^>]*>/g)) assert.match(all, /class="gk-slider"/, f);
      assert.ok(!/ style="|<style|[📌🔔▶↑↓✕↻▲▼↗]/u.test(html), f);
      // A sheet of their own is only for the kit's look.
      const own = f.replace(".html", ".css");
      if (html.includes(`href="${own}"`)) for (const [, s] of read(own).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{/g)) assert.ok(s.trim().startsWith("html.kit"), s);
    }
  },
});
