// The history, analysis, attempts and boss casts as pages of the launcher: what each asks
// for as it's shown, that it asks for nothing while it's left, what it keeps and lets go as
// it's left, and Esc:
// node crates/glass-cannon/ui-tests/fightpages.test.mjs (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, parse } from "./shellpage.mjs";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const PAGES = ["history", "analysis", "attempts", "bosscasts"];

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}
const settled = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r));
};

// ---------------------------------------------------------------- just enough of a page

// What's drawn on a canvas: the words on it (`said`), the rest goes nowhere.
const drawing = (said) => new Proxy({ measureText: (t) => ({ width: String(t).length * 6 }), fillText: (t) => said.push(String(t)) }, { get: (c, k) => c[k] ?? (() => {}), set: () => true });

function element(tag = "div", id = "") {
  const inner = new Map();
  const said = [];
  let own = "";
  const e = {
    tag, id, said, kids: [], on: {}, scrollTop: 0, dataset: {}, style: { setProperty() {}, removeProperty() {} }, attrs: {},
    // (As the browser has it: all that's said in it, and setting it empties it.)
    get textContent() { return own + e.kids.map((k) => (typeof k === "object" ? k.textContent : String(k))).join(""); },
    set textContent(t) { own = String(t); e.kids = []; },
    value: "", className: "", title: "", hidden: false, disabled: false, clientWidth: 900, clientHeight: 500,
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    append: (...k) => (k.forEach((n) => typeof n === "object" && (n.parent = e)), e.kids.push(...k)),
    replaceChildren: (...k) => ((own = ""), (e.kids = []), e.append(...k)),
    replaceWith: (n) => (e.parent.kids.splice(e.parent.kids.indexOf(e), 1, n), (n.parent = e.parent)),
    setAttribute: (k, v) => (e.attrs[k] = v),
    getAttribute: (k) => e.attrs[k] ?? null,
    addEventListener: (type, fn) => (e.on[type] ||= []).push(fn),
    fire: (type, event = {}) => (e.on[type] || []).map((fn) => fn({ target: e, preventDefault() {}, stopPropagation() {}, ...event })),
    querySelector: (q) => inner.get(q) || (inner.set(q, Object.assign(element(q), { parentElement: e })), inner.get(q)),
    querySelectorAll: () => [],
    closest: () => element(),
    contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 500 }),
    get children() { return e.kids; },
    getContext: () => drawing(said),
    toBlob: (done, type) => done({ type, said }),
    // (How often it was given the keys.)
    focused: 0,
    focus: () => (e.focused += 1),
    select() {},
    remove() {},
    click() {},
  };
  return e;
}
const all = (node) => [node, ...node.kids.flatMap((k) => (typeof k === "object" ? all(k) : []))];

// A page's own script, with a stand-in for the app and for its window. `answers` are the
// app's, by command; `shell`, whether it's a page of the launcher.
function open(page, answers, { shell = true, shown = true, session = new Map() } = {}) {
  const html = read(`${page}.html`);
  const ids = new Map([...html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"([^>]*)>/g)].map((m) => [m[2], Object.assign(element(m[1], m[2]), { hidden: /\shidden\b/.test(m[3]) })]));
  const tabs = [...html.matchAll(/data-tab="([^"]+)"/g)].map((m) => Object.assign(element("button"), { dataset: { tab: m[1] } }));
  const calls = [];
  const windowCalls = [];
  const heard = {};
  const timers = [];
  // What it has put off, by its number, till it's run (later, below); and how often it has
  // asked for a frame to draw in.
  const delayed = new Map();
  const clip = [];
  let made = 0;
  let frames = 0;
  const document = Object.assign(element("document"), {
    hidden: !shown,
    activeElement: null,
    // Whether the keys go to the page (and not to the launcher's menu).
    focus: true,
    hasFocus: () => document.focus,
    body: Object.assign(element("body"), { dataset: { panel: page }, hasAttribute: () => false }),
    documentElement: Object.assign(element("html"), { classList: { contains: (c) => c === "in-shell" && shell } }),
    createElement: (tag) => element(tag),
    createTextNode: (t) => Object.assign(element("#text"), { textContent: t }),
    getElementById: (id) => {
      assert.ok(ids.has(id), `${page}.html has no #${id}`);
      return ids.get(id);
    },
    querySelectorAll: (q) => (q === "#tabs [data-tab]" ? tabs : []),
  });
  const store = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  const win = new Proxy({}, { get: (_, k) => async () => (windowCalls.push(k), k === "isVisible" ? !document.hidden : undefined) });
  const invoke = async (cmd, args = null) => {
    calls.push([cmd, args]);
    const a = answers[cmd];
    return typeof a === "function" ? a(args) : a === undefined ? null : structuredClone(a);
  };
  const scope = {
    document,
    window: { __TAURI__: { core: { invoke }, event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) }, window: { getCurrentWindow: () => win } }, addEventListener() {}, parent: null, devicePixelRatio: 1 },
    localStorage: store(new Map()),
    sessionStorage: store(session),
    setInterval: (fn) => timers.push(fn),
    setTimeout: (fn, ms = 0) => (ms ? (delayed.set((made += 1), fn), made) : setImmediate(fn)),
    clearTimeout: (n) => delayed.delete(n),
    requestAnimationFrame: (fn) => ((frames += 1), setImmediate(fn)),
    ResizeObserver: class { observe() {} },
    MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "#ffffff", fontSize: "13px" }),
    applyAppearance() {},
    fillSounds() {},
    hearChoice() {},
    CHIMES: {},
    innerWidth: 1000,
    innerHeight: 700,
    navigator: { clipboard: { writeText: async (t) => void clip.push(t), write: async ([i]) => void clip.push(await i.what["image/png"]) } },
    ClipboardItem: class { constructor(what) { this.what = what; } },
    SOUND_ADD: "+",
    soundVolume: 1,
  };
  const scripts = page === "analysis" ? ["pagekit.js", "holdup.js", "crits.js", "analysis.js"] : ["panel.js", ...(html.includes('src="pagekit.js"') ? ["pagekit.js"] : []), `${page}.js`];
  const within = new Function(...Object.keys(scope), `${scripts.map(read).join("\n")}\nreturn (code) => eval(code);`)(...Object.values(scope));
  const turn = async (now) => {
    document.hidden = !now;
    document.fire("visibilitychange");
    await settled();
  };
  return {
    calls, windowCalls, document, heard, tabs, session, turn, delayed, within, clip, ids,
    $: (id) => ids.get(id),
    frames: () => frames,
    // What it has put off, now.
    later: async () => {
      const due = [...delayed.values()];
      delayed.clear();
      due.forEach((fn) => fn());
      await settled();
    },
    asked: () => calls.splice(0).map(([cmd]) => cmd),
    // Every timer it has, once.
    tick: async () => {
      timers.forEach((fn) => fn());
      await settled();
    },
  };
}

const CAST = { skill: 7, name: "Test Slam", seen: 2, fights: 1, cast_ms: 3000, lands_ms: 0, warn: true, timer: null, auto_warn: true, auto_timer: true, renamed: false, sound: null };
const ANSWERS = {
  history: { history_list: { fights: [], runs: [], total: 0, bosses: 0, others: 0, keep: 500 }, pvp_list: { current: null, sessions: [] }, dummy_runs: { on: false, lengths: [30], run_s: 30, label: "", runs: [] } },
  analysis: { analysis_selection: { fight: null, run: null, player: null }, analysis_stamp: (a) => (a.fight != null ? `saved-${a.fight}` : "live-1") },
  attempts: { attempts_list: { you: "Player-A", characters: [] } },
  bosscasts: { boss_casts_setup: { kinds: [{ kind: "Sanctuary", places: [{ name: "Test Place", bosses: [{ name: "Test Boss", modes: [], casts: [CAST] }] }] }], built_in: [], sounds: [], alert_sound: true, default_sound: "chime", volume: 100 } },
};
const LIST = { history: "history_list", analysis: "analysis_selection", attempts: "attempts_list", bosscasts: "boss_casts_setup" };

// ---------------------------------------------------------------- all four

await test("inshell.js is each page's first script, before its own styles are done with", () => {
  for (const page of PAGES) {
    const scripts = [...read(`${page}.html`).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(scripts[0], "inshell.js", page);
    assert.match(read(`${page}.html`), new RegExp(`<body data-panel="${page}">`), page);
  }
});

await test("what they have for the launcher is for the launcher only", () => {
  for (const page of PAGES) {
    const html = read(`${page}.html`);
    let own = read(`${page}.css`).replace(/\/\*[\s\S]*?\*\//g, "");
    // (The analysis's is its base as well, as it doesn't load panel.css: four rules, with the
    // chart's colours in one.)
    if (page === "analysis") for (const base of ["*", "html", "html, body", ":root"]) own = own.replace(new RegExp(`^${base.replace("*", "\\*")} \\{[^}]*\\}`, "m"), "");
    const rules = [...own.matchAll(/(?:^|[{};])\s*([^{}@;]+)\{/g)].map((m) => m[1].trim()).filter((s) => !/^(from|to)$/.test(s));
    assert.ok(rules.length > 5, page);
    for (const r of rules) for (const s of r.split(/,\s*(?=html)/)) assert.match(s, /^html\.in-shell\b/, `${page}.css: ${r}`);
    if (/<html[^>]*class="[^"]*\bkit\b/.test(html)) {
      // In the launcher's look, all that's seen of it is on a panel of glass (pagekit.css's,
      // measured over every scene), and none of that is made any thinner here.
      const main = parse(html, {}, Node).all().find((n) => n.id === "panel");
      // (Panels side by side stand in the kit's gk-cols, which has no look of its own.)
      const parts = main.children.flatMap((n) => (/\bgk-cols\b/.test(n.className) ? n.children : [n]));
      for (const n of parts) assert.ok(n.hidden || /\bgk-panel\b/.test(n.className), `${page}: <${n.tag} ${n.className}> on no ground`);
      assert.doesNotMatch(own, /#panel\b|--glass|\.gk-panel[^{]*\{[^}]*background/, page);
      // (Nor by another name of theirs, or by its id.)
      for (const n of parts.filter((c) => /\bgk-panel\b/.test(c.className))) {
        for (const its of [...n.className.split(" ").map((c) => `\\.${c}`), ...(n.id ? [`#${n.id}`] : [])]) {
          for (const [, s, b] of own.matchAll(/([^{};]+)\{([^{}]*)\}/g)) if (new RegExp(`${its}(?![\\w-])[^ >]*$`).test(s.trim())) assert.doesNotMatch(b, /\b(background|backdrop-filter|opacity|filter)\b/, `${page}: ${s.trim()}`);
        }
      }
    } else assert.match(own, /#panel \{ background: var\(--dense, /, `${page}: on the denser ground, or its small text isn't read over a bright scene`);
    // The colours are the theme's, never their own.
    assert.doesNotMatch(own, /#[0-9a-f]{3,8}\b(?=[^{}]*;)/i, page);
  }
});

for (const page of PAGES) {
  await test(`${page}: asks as it's shown, for nothing while it's left, and again as it's shown again`, async () => {
    const p = open(page, ANSWERS[page]);
    await settled();
    assert.ok(p.asked().includes(LIST[page]));
    await p.turn(false);
    await p.tick();
    p.$("close");
    assert.deepEqual(p.asked(), []);
    await p.turn(true);
    assert.ok(p.asked().includes(LIST[page]));
  });

  await test(`${page}: made while it isn't the page shown, it waits`, async () => {
    const p = open(page, ANSWERS[page], { shown: false });
    await settled();
    await p.tick();
    assert.deepEqual(p.asked().filter((c) => c !== "appearance" && c !== "analysis_selection"), []);
    await p.turn(true);
    assert.ok(p.asked().includes(LIST[page]));
  });

  await test(`${page}: Esc and its close ask its window to hide (in the launcher: back), and nothing more of it`, async () => {
    const p = open(page, ANSWERS[page]);
    await settled();
    p.windowCalls.length = 0;
    p.document.fire("keydown", { key: "Escape" });
    assert.deepEqual(p.windowCalls, ["hide"]);
    p.$("close").fire("click");
    assert.deepEqual(p.windowCalls, ["hide", "hide"]);
    // Being left does nothing to it.
    await p.turn(false);
    assert.deepEqual(p.windowCalls, ["hide", "hide"]);
  });
}

// ---------------------------------------------------------------- history and attempts

for (const page of ["history", "attempts"]) {
  await test(`${page}: left while it asks whether to clear, it stops asking`, async () => {
    const p = open(page, page === "history" ? ANSWERS.history : { attempts_list: { you: "Player-A", characters: [{ name: "Player-A", attempts: 1, kills: 1, wipes: 0, places: [] }] } });
    await settled();
    p.$("clear").fire("click");
    assert.equal(p.$("clear-ask").hidden, false);
    await p.turn(false);
    assert.equal(p.$("clear-ask").hidden, true);
    assert.equal(p.$("clear").hidden, false);
    assert.ok(!p.asked().some((c) => c.startsWith("clear")));
  });
}

await test("attempts: with none there's nothing to clear, also after coming back", async () => {
  const p = open("attempts", ANSWERS.attempts);
  await settled();
  assert.equal(p.$("clear").hidden, true);
  await p.turn(false);
  await p.turn(true);
  assert.equal(p.$("clear").hidden, true);
});

await test("history and analysis: made again, they're on the tab they were on", async () => {
  for (const [page, tab] of [["history", "pvp"], ["analysis", "taken"], ["analysis", "boss"]]) {
    const session = new Map();
    const p = open(page, ANSWERS[page], { session });
    await settled();
    // (Boss is there for a fight that has some.)
    if (tab === "boss") p.session.set("analysis-tab", tab);
    else p.tabs.find((b) => b.dataset.tab === tab).fire("click");
    assert.equal(session.get(`${page}-tab`), tab);
    // (Analysis: drawn before the fight has come, by its colours.)
    const wait = page === "analysis" ? { analysis_data: () => new Promise(() => {}) } : {};
    const again = open(page, { ...ANSWERS[page], ...wait }, { session });
    await settled();
    if (page === "analysis") {
      again.heard.appearance[0]({ payload: {} });
      await settled();
    }
    assert.equal(again.tabs.find((b) => b.dataset.tab === tab).attrs["aria-selected"], "true", page);
  }
});

// ---------------------------------------------------------------- history's dummy runs

const RUN = (id, label) => ({ ended_ms: id, label, run_s: 30, clean: true, helpers: [], hits: 10, crits: 5, back: 0, casts: 9, dps: 100, damage: 3000 });
const dummies = async (runs = [RUN(5, "Set A"), RUN(9, "")]) => {
  const p = open("history", { ...ANSWERS.history, dummy_runs: { on: false, lengths: [30], run_s: 30, label: "", runs } });
  await settled();
  p.tabs.find((b) => b.dataset.tab === "dummy").fire("click");
  p.calls.length = 0;
  // (The runs are in the list, dummy mode's settings in the panel beside it.)
  const find = (cls) => [p.$("list"), p.$("side")].flatMap(all).filter((n) => n.className.split(" ").includes(cls));
  return { p, find, sent: () => p.calls.filter(([c]) => /dummy/.test(c) && c !== "dummy_runs") };
};

await test("history: nothing in it stops the launcher with a question of the browser's", () => {
  assert.doesNotMatch(read("history.js"), /\b(prompt|confirm|alert)\(/);
});

await test("history: a run's label is typed on its row: Enter or leaving the page keeps it, Esc and a click elsewhere don't", async () => {
  for (const [how, want] of [["Enter", 1], ["left", 1], ["Escape", 0], ["elsewhere", 0]]) {
    const runs = [RUN(5, "Set A"), RUN(9, "")];
    const { p, find, sent } = await dummies(runs);
    find("run-tag")[0].fire("click");
    const input = find("dummy-rename")[0];
    assert.equal(input.value, "Set A");
    // (The list isn't drawn under it, though there's a run more.)
    runs.push(RUN(12, ""));
    await p.tick();
    assert.equal(find("dummy-rename")[0], input);
    input.value = " Set B ";
    let through = true;
    if (how === "left") await p.turn(false);
    else if (how === "elsewhere") input.fire("blur");
    else input.fire("keydown", { key: how, stopPropagation: () => (through = false) });
    await settled();
    assert.equal(find("dummy-rename").length, 0, how);
    assert.deepEqual(sent(), want ? [["label_dummy_run", { id: 5, label: "Set B" }]] : [], how);
    assert.equal(through, how !== "Escape", "Esc doesn't leave the page");
  }
});

await test("history: a run with no label has a button for one", async () => {
  const { find, sent } = await dummies();
  find("dummy-label")[0].fire("click");
  const input = find("dummy-rename")[0];
  input.value = "Set B";
  input.fire("keydown", { key: "Enter" });
  await settled();
  assert.deepEqual(sent(), [["label_dummy_run", { id: 9, label: "Set B" }]]);
});

await test("history: the next runs' label is typed in its button's place", async () => {
  const { find, sent } = await dummies();
  const button = all(find("dummy-controls")[0]).find((n) => n.textContent === "None");
  button.fire("click");
  const input = find("dummy-rename")[0];
  input.value = "Set C";
  input.fire("keydown", { key: "Enter" });
  await settled();
  assert.deepEqual(sent(), [["set_dummy_label", { label: "Set C" }]]);
});

await test("history: deleting a run asks at the page's foot, and stops asking as the page or the tab is left", async () => {
  const { p, find, sent } = await dummies();
  const row = () => find("fight-item")[1];
  for (const leave of [() => p.turn(false), () => p.tabs[0].fire("click"), () => p.$("delete-no").fire("click")]) {
    row().fire("contextmenu");
    assert.equal(p.$("delete-ask").hidden, false);
    assert.equal(p.$("clear-ask").hidden, true);
    await leave();
    assert.equal(p.$("delete-ask").hidden, true);
    await p.turn(true);
    p.tabs.find((b) => b.dataset.tab === "dummy").fire("click");
    assert.equal(p.$("clear").hidden, true, "Clear history isn't for these");
  }
  assert.deepEqual(sent(), []);
  row().fire("contextmenu");
  p.$("delete-yes").fire("click");
  await settled();
  assert.deepEqual(sent(), [["delete_dummy_run", { id: 9 }]]);
});

const LISTED = { index: 7, run: null, target: "Test Golem", target_boss: true, players: 5, ended_ms: 1_796_900_400_000, duration_s: 222, end: "kill", deaths: 0, has_details: true, my_dps: 58300, total_dps: 312400 };
const DUNGEON_RUN = { place: { name: "Test Place", kind: "Expedition" }, started_ms: 1_796_900_000_000, fight_s: 300, fights: 3, bosses: 1, players: 5, stages: [], best_stages: [], total_damage: 1e6, first: 3, last: 5 };

await test("history: a click shows a fight on the meter; a right-click opens the analysis of that fight, or of that run whole", async () => {
  const history_list = { ...ANSWERS.history.history_list, fights: [LISTED, { ...LISTED, index: 5, run: 0 }], runs: [DUNGEON_RUN], total: 2 };
  const p = open("history", { ...ANSWERS.history, history_list });
  await settled();
  const row = (cls, nth = 0) => all(p.$("list")).filter((n) => String(n.className).split(" ").includes(cls))[nth];
  p.calls.length = 0;
  row("fight-item").fire("click");
  row("fight-item").fire("contextmenu");
  row("run-item").fire("contextmenu");
  p.$("open-attempts").fire("click");
  assert.deepEqual(p.calls, [
    ["show_fight", { index: 7 }],
    ["open_analysis", { fight: 7, run: null, player: null }],
    ["open_analysis", { fight: null, run: [3, 5], player: null }],
    ["open_attempts", null],
  ]);
});

// ---------------------------------------------------------------- analysis

const loaded = (p) => p.calls.filter(([c]) => c === "analysis_data").map(([, a]) => a);

await test("analysis: shown again on another fight, it loads that one, once; on the same, nothing", async () => {
  let selection = { fight: null, run: null, player: null };
  const p = open("analysis", { ...ANSWERS.analysis, analysis_selection: () => ({ ...selection }) });
  await settled();
  assert.deepEqual(loaded(p), [{ fight: null, run: null }]);
  p.calls.length = 0;
  await p.turn(false);
  await p.turn(true);
  assert.deepEqual(loaded(p), []);
  await p.turn(false);
  selection = { fight: 12, run: null, player: 3 };
  // The app tells it as it's shown, and it asks as well.
  p.document.hidden = false;
  p.document.fire("visibilitychange");
  p.heard["analysis-select"][0]({ payload: selection });
  await settled();
  assert.deepEqual(loaded(p), [{ fight: 12, run: null }]);
  assert.equal(p.$("to-live").hidden, false);
});

// A fight as the page reads one, with nothing in it but its players.
const FIGHT = (ids) => ({
  view: { players: ids.map((id) => ({ id, name: `Player-${id}`, class_code: 1, is_self: id === 1, damage: 0, dps: 0 })), healing: [], deaths: [], boss_casts: [], duration_s: 10, total_damage: 0, target_id: null, target_count: 1 },
  hits: [], casts: [], buffs: [], names: {}, bosses: [], skills: {}, effects: {}, hp: [], live: false,
});

await test("analysis: the same fight opened again is read again when the app says its names have changed, and only then", async () => {
  let rev = 0;
  const p = open("analysis", { ...ANSWERS.analysis, analysis_stamp: (a) => (a.fight != null ? `saved-${a.fight}-${rev}` : "live-1") });
  await settled();
  const pick = async () => {
    p.calls.length = 0;
    p.heard["analysis-select"][0]({ payload: { fight: 4, run: null, player: null } });
    await settled();
    return loaded(p).length;
  };
  assert.equal(await pick(), 1);
  assert.equal(await pick(), 0);
  rev += 1;
  assert.equal(await pick(), 1);
});

await test("analysis: a fight that couldn't be read is read again the next time", async () => {
  let fails = true;
  const p = open("analysis", { ...ANSWERS.analysis, analysis_selection: { fight: 4, run: null, player: null }, analysis_data: () => (fails ? Promise.reject("no") : null) });
  await settled();
  assert.match(p.$("empty").textContent, /^This fight couldn't be read.*no/, "and why");
  fails = false;
  p.calls.length = 0;
  p.heard["analysis-select"][0]({ payload: { fight: 4, run: null, player: null } });
  await settled();
  assert.equal(loaded(p).length, 1);
});

await test("analysis: a fight on show stays there when it can't be read again, with a line that says so until it can", async () => {
  let fails = false;
  const p = open("analysis", { ...ANSWERS.analysis, analysis_data: () => (fails ? Promise.reject("made-up reason") : FIGHT([1])) }, { session: new Map([["analysis-tab", "deaths"]]) });
  await settled();
  assert.equal(p.$("said").hidden, true);
  fails = true;
  p.heard["analysis-select"][0]({ payload: { fight: 4, run: null, player: null } });
  await settled();
  assert.equal(p.$("said").hidden, false);
  assert.match(p.$("said-what").textContent, /made-up reason/);
  assert.match(p.$("fight-label").textContent, /0:10/);
  assert.equal(p.$("empty").hidden, true);
  fails = false;
  p.$("said-again").fire("click");
  await settled();
  assert.equal(p.$("said").hidden, true);
});

await test("analysis: its head says what became of a boss, once it's over", async () => {
  for (const [end, low, live, want] of [["wipe", 0.183, false, /Wipe at 18%/], ["kill", 0, false, /Kill/], ["idle", 0.5, false, null], ["wipe", 0.183, true, null]]) {
    const d = FIGHT([1]);
    Object.assign(d, { live, names: { 900: "Made-up Boss" }, bosses: [900] });
    Object.assign(d.view, { target_id: 900, target_boss: true, end, target_low_hp: low });
    const p = open("analysis", { ...ANSWERS.analysis, analysis_data: d }, { session: new Map([["analysis-tab", "deaths"]]) });
    await settled();
    const said = p.$("fight-label").textContent;
    assert.match(said, /^Made-up Boss/);
    if (want) assert.match(said, want);
    else assert.doesNotMatch(said, /Wipe|Kill/, `${end}, live: ${live}`);
    assert.equal(p.$("live").hidden, !live);
  }
});

await test("analysis: whoever is picked is in the chart, and nobody shares a colour", async () => {
  const p = open("analysis", { ...ANSWERS.analysis, analysis_data: FIGHT([1, 2, 3, 4, 5, 6, 7]) }, { session: new Map([["analysis-tab", "deaths"]]) });
  await settled();
  p.within("selection.player = 7");
  assert.deepEqual(p.within("charted([1, 2, 3, 4, 5, 6, 7])"), [1, 2, 3, 4, 7]);
  assert.deepEqual(p.within("charted([3, 7])"), [3, 7]);
  assert.deepEqual(p.within("charted([1, 2, 3, 4, 5, 6])"), [1, 2, 3, 4, 5], "not one who isn't in it");
  // The fight's first five keep theirs, in another order and among others; nobody else has one
  // of them, and two of those are told apart by their lines.
  const looks = p.within("looksOf([6, 3, 7, 1])");
  assert.deepEqual([...looks].map(([id, l]) => [id, l.colour]), [[6, "var(--series-rest)"], [3, "var(--series-3)"], [7, "var(--series-rest)"], [1, "var(--series-1)"]]);
  assert.equal(new Set([...looks.values()].map((l) => l.colour + l.dash)).size, 4);
  assert.deepEqual(looks.get(3).dash, []);
  for (const i of [1, 2, 3, 4, 5]) assert.equal(p.within(`colourOf(${i})`), `var(--series-${i})`, "whatever tab it is");
});

await test("analysis: a boss's move is named and warned of from its row, and a name being typed isn't drawn over", async () => {
  const d = FIGHT([1]);
  d.view.boss_casts = [{ boss: "Made-up Boss", skill: 7, skill_name: "Test Slam", at_s: 5, cast_ms: 3000, lands_ms: 0, areas: 0, stopped: false }];
  let rev = 0;
  const p = open("analysis", { ...ANSWERS.analysis, analysis_stamp: () => `live-${rev}`, analysis_data: d, boss_skill_alerts: {} }, { session: new Map([["analysis-tab", "boss"]]) });
  await settled();
  const find = (test) => all(p.$("boss-moves")).find(test);
  p.calls.length = 0;
  find((n) => n.textContent === "Off" && n.tag === "button" && n.title === "Never warn of it").fire("click");
  await settled();
  assert.deepEqual(p.calls[0], ["set_boss_skill_alert", { skill: 7, alert: false }]);
  find((n) => n.tag === "button" && /^Name it/.test(n.title)).fire("click");
  const field = () => find((n) => n.tag === "input");
  const typing = field();
  assert.equal(typing.value, "Test Slam");
  typing.value = "My Slam";
  rev += 1;
  p.calls.length = 0;
  await p.later();
  assert.equal(loaded(p).length, 1, "the live fight was read again");
  assert.equal(field(), typing);
  typing.fire("keydown", { key: "Enter" });
  await settled();
  assert.deepEqual(p.calls.find(([c]) => c === "rename_skill"), ["rename_skill", { skill: 7, name: "My Slam" }]);
  assert.equal(field(), undefined);
});

await test("analysis: a boss's casts are on the fight's own timeline, whichever began first", async () => {
  const p = open("analysis", { ...ANSWERS.analysis, analysis_data: FIGHT([1]) }, { session: new Map([["analysis-tab", "deaths"]]) });
  await settled();
  const at = (view) => p.within(`bossCastMs(${JSON.stringify({ duration_s: 60, start_us: 5_000_000, ...view })}, { at_s: 4 })`);
  // The boss's fight began 10 s after trash was hit, or 1.5 s before its first hit.
  assert.equal(at({ boss_zero_us: 15_000_000, boss_now_s: 50 }), 14000);
  assert.equal(at({ boss_zero_us: 3_500_000, boss_now_s: 61.5 }), 2500);
  // Fights saved before that was kept: as they were.
  assert.equal(at({ boss_now_s: 61.5 }), 2500);
  assert.equal(at({ boss_now_s: 50 }), 4000);
  assert.equal(at({}), 4000);
});

await test("analysis: a player remembered who isn't in the fight doesn't have it read again at every visit", async () => {
  const p = open("analysis", { ...ANSWERS.analysis, analysis_selection: { fight: 4, run: null, player: 99 }, analysis_data: FIGHT([2, 1]) }, { session: new Map([["analysis-tab", "deaths"]]) });
  await settled();
  assert.match(p.$("fight-label").textContent, /0:10/);
  assert.equal(loaded(p).length, 1);
  for (let i = 0; i < 2; i += 1) {
    await p.turn(false);
    await p.turn(true);
  }
  assert.equal(loaded(p).length, 1);
});

await test("analysis: it says there's no fight only once the app has said so", async () => {
  assert.doesNotMatch(read("analysis.html"), /no fight to analyse/i);
  let answer;
  const p = open("analysis", { ...ANSWERS.analysis, analysis_data: () => new Promise((ok) => (answer = ok)) });
  await settled();
  assert.doesNotMatch(p.$("empty").textContent, /no fight/i);
  answer(null);
  await settled();
  assert.match(p.$("empty").textContent, /^No fight to analyse yet/);
});

await test("analysis: a slow answer for the fight before doesn't take the new one's place", async () => {
  const slow = [];
  const fight = (target) => ({ target });
  const p = open("analysis", { ...ANSWERS.analysis, analysis_data: (a) => (a.fight === 1 ? new Promise((r) => slow.push(() => r(fight("old")))) : null) });
  await settled();
  p.heard["analysis-select"][0]({ payload: { fight: 1, run: null, player: null } });
  await settled();
  p.heard["analysis-select"][0]({ payload: { fight: 2, run: null, player: null } });
  await settled();
  assert.equal(p.$("empty").hidden, false);
  slow[0]();
  await settled();
  // (Taken in, the old one would hide the note, or fail at having no players.)
  assert.equal(p.$("empty").hidden, false);
  assert.equal(p.$("fight-label").textContent, "");
});

await test("analysis: left before the fight it was told of has loaded, it loads as it's shown again", async () => {
  const p = open("analysis", { ...ANSWERS.analysis, analysis_selection: { fight: 5, run: null, player: null } });
  await settled();
  p.calls.length = 0;
  p.heard["analysis-select"][0]({ payload: { fight: 6, run: null, player: null } });
  p.document.hidden = true;
  p.document.fire("visibilitychange");
  await settled();
  assert.deepEqual(loaded(p), []);
  p.heard["analysis-select"][0]({ payload: { fight: 5, run: null, player: null } });
  await p.turn(true);
  assert.deepEqual(loaded(p), [{ fight: 5, run: null }]);
});

await test("analysis: the live fight is read again and again while it's shown, a saved one isn't, and neither while it's left", async () => {
  const p = open("analysis", ANSWERS.analysis);
  await settled();
  p.calls.length = 0;
  for (let i = 0; i < 3; i += 1) await p.later();
  assert.equal(p.calls.filter(([c]) => c === "analysis_stamp").length, 3);
  await p.turn(false);
  p.calls.length = 0;
  assert.equal(p.delayed.size, 0, "nothing is left waiting");
  await p.turn(true);
  p.calls.length = 0;
  await p.later();
  assert.deepEqual(p.asked(), ["analysis_stamp"], "it goes on");
  p.heard["analysis-select"][0]({ payload: { fight: 3, run: null, player: null } });
  await settled();
  p.calls.length = 0;
  await p.later();
  assert.deepEqual(p.asked(), []);
});

await test("analysis: another run is another fight, and another player is another player", async () => {
  const p = open("analysis", ANSWERS.analysis);
  await settled();
  const tell = async (payload) => (p.heard["analysis-select"][0]({ payload }), await settled());
  p.calls.length = 0;
  await tell({ fight: null, run: [1, 3], player: null });
  await tell({ fight: null, run: [4, 6], player: null });
  assert.deepEqual(loaded(p), [{ fight: null, run: [1, 3] }, { fight: null, run: [4, 6] }]);
  await tell({ fight: null, run: [4, 6], player: 8 });
  assert.equal(p.within("selection.player"), 8);
});

await test("analysis: told of a fight before it has heard what to start on, it stays on the one it was told of", async () => {
  let answer;
  const first = new Promise((ok) => (answer = ok));
  const p = open("analysis", { ...ANSWERS.analysis, analysis_selection: () => first });
  await settled();
  p.heard["analysis-select"][0]({ payload: { fight: 9, run: null, player: null } });
  answer({ fight: 5, run: null, player: null });
  await settled();
  assert.equal(p.within("selection.fight"), 9);
  assert.ok(!loaded(p).some((a) => a.fight === 5));
});

await test("analysis: new colours draw its charts again, once it can be seen; its tooltip goes with the page", async () => {
  const p = open("analysis", ANSWERS.analysis);
  await settled();
  const recolour = async () => (p.heard.appearance.forEach((fn) => fn({ payload: {} })), await settled());
  let before = p.frames();
  await recolour();
  assert.equal(p.frames(), before + 1);
  p.$("skill-tip").hidden = false;
  await p.turn(false);
  assert.equal(p.$("skill-tip").hidden, true);
  before = p.frames();
  await recolour();
  assert.equal(p.frames(), before, "not while it's left");
  await p.turn(true);
  assert.equal(p.frames(), before + 1, "owed, and done as it's shown");
  await p.turn(false);
  await p.turn(true);
  assert.equal(p.frames(), before + 1, "once");
});

await test("analysis: Live fight is there on a saved fight or run in the launcher, and only there", async () => {
  for (const [selection, shell, there] of [[{ fight: 4 }, true, true], [{ run: [1, 3] }, true, true], [{}, true, false], [{ fight: 4 }, false, false]]) {
    const p = open("analysis", { ...ANSWERS.analysis, analysis_selection: { fight: null, run: null, player: null, ...selection } }, { shell });
    await settled();
    assert.equal(!p.$("to-live").hidden, there, JSON.stringify([selection, shell]));
    if (!there) continue;
    p.$("to-live").fire("click");
    assert.deepEqual(p.calls.at(-1), ["open_analysis", { fight: null, run: null, player: null }]);
  }
});

// A small fight with something in every tab. Three hit the boss, a fourth only heals; on the
// helper it's the other way round.
const FULL = () => {
  const [BOSS, SECOND, HELPER] = [900, 902, 901];
  const hit = (t, player, target, skill, damage, flags = 0x40) => ({ t, player, target, skill, cast: t, damage, flags, n: 1, parried: false });
  const hits = [];
  for (let i = 0; i < 12; i += 1) hits.push(hit(500 + i * 700, 1, BOSS, 101, 5000 + i, 0x40 | (i % 2 ? 1 : 2)), hit(600 + i * 700, 2, BOSS, i % 2 ? 201 : 202, 3000), hit(650 + i * 700, 3, BOSS, 301, 1000));
  hits.push(hit(300, 1, BOSS, 102, 9000), hit(9000, 3, HELPER, 301, 4000), hit(9100, 1, HELPER, 101, 700));
  hits.sort((a, b) => a.t - b.t);
  const names = { 1: "Player-A", 2: "Player-B", 3: "Player-C", 4: "Player-D", [BOSS]: "Made-up Boss", [SECOND]: "Second Boss", [HELPER]: "Small Helper" };
  const skill = (name, id) => ({ name, icon_key: null, group: id, button: id });
  const done = (id) => hits.filter((h) => h.player === id).reduce((n, h) => n + h.damage, 0);
  const row = (id) => ({ id, name: names[id], class_code: 10 + id, is_self: id === 1, damage: done(id), dps: done(id) / 10, share: done(id) / 110000, hits: hits.filter((h) => h.player === id).length, outcomes: { crits: 2, missed: 1 }, skills: [] });
  const cast = (at_s, boss, id, name, more) => ({ boss, skill: id, skill_name: name, at_s, cast_ms: 2600, lands_ms: 800, areas: 3, stopped: false, ...more });
  const death = (entity, at_s, more) => ({
    entity, name: names[entity], at_s, t_ms: at_s * 1000, killer: "Made-up Boss", skill: 7, skill_name: "Test Slam", time_to_death_s: 3.2, revived_after_s: null, direct: 60000, over_time: 500, healed: 900, hp_before: 2000, blow: 3000, blow_hits: 1, blow_checked: true, window_s: 5, also_hit: 1, also_avoided: 2, boss_hp: 0.5, mechanic: null, place: { distance_m: 6, angle: 40 }, max_hp: 6000,
    hp: [{ before_s: 5, v: 6000 }, { before_s: 1, v: 2000 }, { before_s: 0, v: 0 }], shield: [], effects: [], last_heal: null,
    casts: [{ skill: 7, skill_name: "Test Slam", before_s: 3, cast_ms: 2600, lands_ms: 0, areas: 0, killed: true, warned: false, stopped: false }],
    hits: [{ before_s: 1, skill: 8, skill_name: null, from: "Made-up Boss", amount: 4000, hp: 2000, dot: false, reflected: false }, { before_s: 0, skill: 7, skill_name: "Test Slam", from: "Made-up Boss", amount: 3000, hp: 0, dot: false, reflected: false }],
    ...more,
  });
  const effect = (id, target, source, start) => ({ effect: id, skill: 101, target, source, start, end: start + 3000, before: false, open: false, duration_ms: 3000 });
  const rate = (k, n) => ({ k, n, low: k / n - 0.05, high: k / n + 0.05 });
  const held = (target, player) => ({ target, player, parried: rate(30, 120), crit_back: rate(80, 200), crit_front: rate(9, 40), crit_staggered: { k: 0, n: 0, low: 0, high: 0 }, cc_resisted: 2 });
  const press = (id) => ({ skill: id, casts: 12, avg_gap_ms: 700, max_gap_ms: 900, cooldown_ms: 600, cooling_ms: 5000, ready_ms: 1000, charges: null });
  return {
    view: {
      duration_s: 10, target_id: BOSS, target: "Made-up Boss", target_boss: true, target_count: 2, total_damage: 110000, total_dps: 11000, total_healing: 3000, total_taken: 9000, start_us: 1, boss_now_s: 10.5,
      players: [row(1), row(2), row(3)], healing: [{ id: 4, name: "Player-D", class_code: 14, amount: 3000 }], taken: [{ id: 1, name: "Player-A", class_code: 11, amount: 9000 }],
      deaths: [death(2, 4), death(3, 8, { killer: null, skill: 0, skill_name: null, casts: [], blow: null })],
      boss_casts: [cast(1, "Made-up Boss", 7, "Test Slam"), cast(4, "Second Boss", 8, null, { stopped: true })],
    },
    hits, taken: [hit(2000, BOSS, 1, 7, 6000), hit(3000, HELPER, 1, 8, 3000)], heals: [hit(2500, 4, 1, 401, 2000, 0x20), hit(4500, 4, 2, 401, 1000, 0x20)],
    effects: [effect(51, 1, 1, 1000), effect(52, 1, 1, 5000), effect(53, BOSS, 1, 2000)],
    names, bosses: [BOSS, SECOND], mob_types: { [BOSS]: 1, [SECOND]: 1, [HELPER]: 2 }, effect_meta: {}, skill_details: {},
    skills: { 101: skill("Made-up Cut", 101), 102: skill("Made-up Opener", 102), 201: skill("Made-up Shot", 201), 202: skill("Made-up Trap", 202), 301: skill("Made-up Kick", 301), 401: skill("Made-up Mend", 401), 7: skill("Test Slam", 7) },
    target_hp: [{ target: BOSS, max: 100, samples: [{ t: 0, hp: 100 }, { t: 5000, hp: 50 }] }, { target: HELPER, max: 100, samples: [{ t: 0, hp: 80 }] }],
    place: { name: "Made-up Dungeon", mode: "Conquest" }, run: null, live: true, ended_ms: null,
    killers: { fights: 2, deaths: 3, rows: [{ skill: 7, name: "Test Slam", deaths: 2, fights: 2, here: 1 }] },
    hold: { resisted: [] }, hold_up: { rows: [held(BOSS, 1), held(BOSS, 2), held(SECOND, 1)], sure_crits: [], maybe_crits: [] },
    uptime: { end_ms: 10000, groups: {}, players: [1, 2].map((id) => ({ id, alive_ms: 9000, timed: true, deaths: id - 1, dead: [] })), party: [51, 52].map((id) => ({ effect: id, effects: [id], skill: 101, cells: [{ player: 1, alive_ms: 3000, fight_ms: 3000, applied: 1, by: [{ source: 1, ms: 3000 }] }] })), debuffs: [{ target: BOSS, effect: 53, effects: [53], skill: 101, ms: 3000, of_ms: null, applied: 1, by: [{ source: 1, ms: 3000 }] }] },
    intervals: [{ player: 1, own: true, window_ms: 10000, idle_ms: 1500, idle_gaps: 1, longest_gap_ms: 1600, rows: [press(101), { ...press(102), unpressed: true }] }], presses: { kept: true, cooling: [{ button: 101, start: 500, end: 1100 }] },
  };
};
// Opened on it. `change`: something of it made otherwise first.
const full = async (change = () => {}, more = {}) => {
  const d = FULL();
  change(d);
  let rev = 0;
  const p = open("analysis", { ...ANSWERS.analysis, analysis_stamp: (a) => `${a.fight}-${rev}`, analysis_data: () => structuredClone(d), boss_skill_alerts: {}, ...more });
  await settled();
  const text = (id) => p.$(id).textContent;
  return Object.assign(p, {
    d, text,
    // (A page that couldn't be drawn says the fight couldn't be read.)
    well: () => assert.equal(p.$("said").hidden, true, text("said-what")),
    tab: (name) => (p.tabs.find((b) => b.dataset.tab === name).fire("click"), p.well()),
    rows: (id) => p.$(id).kids[1].kids.map((tr) => tr.kids.map((td) => td.textContent)),
    row: (id, words) => all(p.$(id)).find((n) => n.tag === "tr" && n.on.click && n.textContent.includes(words)),
    sort: (id, key) => p.$(id).fire("click", { target: { closest: () => ({ dataset: { key } }) } }),
    choose: (id, value) => p.$(id).fire("click", { target: { closest: () => ({ dataset: { value } }) } }),
    aim: (i) => (Object.assign(p.$("targets"), { value: String(i) }).fire("change"), p.well()),
    again: async (change) => {
      if (change) change(d);
      rev += 1;
      await p.later();
    },
  });
};

await test("analysis: every tab says what's in the fight, without a bracket round a word", async () => {
  const p = await full();
  p.well();
  const said = {
    overview: ["tiles", /DPS of Player-A1st of 3/, "players-table", /1PPlayer-A[\s\S]*2PPlayer-B[\s\S]*3PPlayer-C/, "best-skills", /^SkillDamage[\s\S]*Made-up Cut[\s\S]*Made-up Opener/, "dps-legend", /Player-APlayer-BPlayer-C/],
    skills: ["skills-legend", /^Player-A$/, "skills-summary", /damage14 casts14 hits/, "skills-table", /Made-up Cut[\s\S]*Made-up Opener/],
    crits: ["crits-summary", /42\.9%Crit/, "crits-skills", /Made-up Cut/, "crits-players", /Player-B/],
    rotation: ["intervals-figs", /1\.5sIdle[\s\S]*1\.6sLongest gap/, "intervals-table", /Made-up Cut12[\s\S]*Made-up Openernever/],
    buffs: ["party-uptime", /Made-up Cut[\s\S]*33%[\s\S]*Time dead/, "debuff-uptime", /Made-up Cut30\.0%[\s\S]*Player-A 30\.0%/],
    healing: ["healing-table", /Player-D/, "healing-others", /Player-A[\s\S]*Player-B/, "healing-skills", /Made-up Mend/],
    taken: ["taken-tiles", /9,000Taken by Player-A/, "taken-skills", /Test Slam[\s\S]*Unnamed/, "taken-others", /Made-up Boss[\s\S]*Small Helper/],
    deaths: ["deaths-table", /0:04Player-BTest Slam[\s\S]*0:08Player-CNot known/, "recap-said", /Test Slam hit for 3,000\. They had 2,000 HP left, 1,000 too little\./, "recap-facts", /doesn't warn of this cast/, "recap-hits", /Unnamed4,000[\s\S]*Test Slam3,000/, "killers-table", /Test Slam/],
    boss: ["boss-table", /Test SlamMade-up Boss2\.6 s0\.8 s, 3 areas[\s\S]*UnnamedSecond BossStopped/, "boss-moves", /Test Slam1 cast, warns/, "held-up-table", /Made-up BossPPlayer-A25\.0%30 of 120[\s\S]*Player-B[\s\S]*Second BossPPlayer-A/],
  };
  const words = [];
  const look = () => {
    for (const [id, n] of p.ids) for (const m of all(n)) words.push([id, m.title], [id, m.attrs["aria-label"]], ...(m.kids.length ? [] : [[id, m.textContent]]), ...m.said.map((t) => [id, t]));
    for (const id of ["dps-chart", "rotation", "buff-timeline", "death-chart"]) words.push(...p.$(id).querySelector("canvas").said.map((t) => [id, t]), [id, p.$(id).querySelector(".tooltip").textContent]);
  };
  for (const [tab, wants] of Object.entries(said)) {
    p.tab(tab);
    for (let i = 0; i < wants.length; i += 2) assert.match(p.text(wants[i]), wants[i + 1], `${tab}: #${wants[i]}`);
    look();
  }
  // What a tab shows by choice, and what's under the pointer.
  p.tab("buffs");
  for (const view of ["timeline", "skills"]) (p.choose("buff-views", view), p.well(), look());
  assert.match(p.text("buffs-per-skill"), /Made-up Cut13 casts/);
  assert.ok(p.$("buff-timeline").querySelector("canvas").said.includes("Made-up Cut"));
  p.tab("deaths");
  p.$("death-chart").querySelector("canvas").fire("mousemove", { offsetX: 400 });
  assert.match(p.$("death-chart").querySelector(".tooltip").textContent, /s beforeHP/);
  p.tab("overview");
  p.$("dps-chart").querySelector("canvas").fire("mousemove", { offsetX: 400 });
  assert.match(p.$("dps-chart").querySelector(".tooltip").textContent, /Player-A[\s\S]*Target's HP/);
  look();
  assert.ok(words.length > 1000);
  for (const [id, t] of words) if (t) assert.ok(!/\[[^\]]*\]/.test(t), `#${id}: ${t}`);
});

await test("analysis: one target: its own places, bars and figures, and only where the list of them stands", async () => {
  const p = await full();
  assert.equal(p.$("targets").hidden, false);
  const cell = () => p.$("players").kids[0].textContent;
  const [every, tiles] = [cell(), p.text("tiles")];
  assert.deepEqual(p.rows("players-table").map((r) => r[1]), ["PPlayer-A", "PPlayer-B", "PPlayer-C"]);
  p.aim(2);
  assert.deepEqual(p.rows("players-table").map((r) => r.slice(0, 2)), [["1", "PPlayer-C"], ["2", "PPlayer-A"]]);
  assert.match(p.text("tiles"), /DPS of Player-A2nd of 2/);
  assert.notEqual(cell(), every);
  assert.equal(p.within("derived.players.get(3).damage"), 4000);
  // Healing, Deaths and Boss aren't about one target: the cells there are of all, and the
  // boss's HP is the boss's.
  for (const tab of ["healing", "deaths", "boss"]) {
    p.tab(tab);
    assert.equal(p.$("targets").hidden, true, tab);
    assert.equal(cell(), every, tab);
  }
  assert.equal(p.within("counted().hp.id"), 900);
  p.tab("overview");
  assert.notEqual(cell(), every);
  // Another fight begins with all of them.
  p.heard["analysis-select"][0]({ payload: { fight: 4, run: null, player: null } });
  await settled();
  p.well();
  assert.equal(p.text("tiles"), tiles);
  assert.equal(p.$("targets").value, "0");
  const alone = await full((d) => (d.hits = d.hits.filter((h) => h.target === 900)));
  assert.equal(alone.$("targets").hidden, true, "with one there's nothing to choose");
});

await test("analysis: a player picked, by a cell, a row or a line's name, is told to the app and is who every tab is about", async () => {
  const p = await full();
  const told = () => p.calls.filter(([c]) => c === "analysis_pick").map(([, a]) => a.player);
  p.$("players").kids[1].fire("click");
  assert.match(p.text("tiles"), /DPS of Player-B/);
  p.row("players-table", "Player-C").fire("click");
  assert.match(p.text("tiles"), /DPS of Player-C/);
  p.$("dps-legend").kids[0].fire("click");
  assert.match(p.text("tiles"), /DPS of Player-A/);
  p.tab("boss");
  p.row("held-up-table", "Player-B").fire("click");
  assert.deepEqual(told(), [2, 3, 1, 2]);
  p.tab("skills");
  assert.equal(p.text("skills-legend"), "Player-B");
  assert.match(p.text("skills-table"), /Made-up Shot/);
});

// A click as the browser has it: from what's clicked up to the row it's in, till it's stopped.
const click = (node) => {
  let going = true;
  for (let n = node; n && going; n = n.tag === "tr" ? null : n.parent) n.fire("click", { target: node, stopPropagation: () => (going = false) });
};
const eyes = (p) => all(p.$("players-table")).filter((n) => n.dataset.key && String(n.dataset.key).startsWith("eye:"));

await test("analysis: the eye at a player's row opens them on the Inspect page, and doesn't pick the row", async () => {
  const p = await full((d) => d.view.players.forEach((r, i) => Object.assign(r, { class_name: ["Gladiator", "Templar", null][i], combat_power: [312480, 98270, null][i], server: 2501 + i })));
  assert.deepEqual(eyes(p).map((e) => e.dataset.key), ["eye:1", "eye:2", "eye:3"]);
  const hint = { class: "Templar", level: null, gear_score: null, combat_power: 98270, legion: null };
  const eye = eyes(p)[1];
  assert.equal(eye.tag, "button", "the keys go to it");
  assert.equal(eye.attrs["aria-label"], "Inspect Player-B");
  assert.equal(eye.attrs["aria-disabled"], undefined);
  const was = p.text("tiles");
  p.calls.length = 0;
  click(eye);
  assert.deepEqual(p.calls, [["open_inspect", { name: "Player-B", server: 2502, hint }]]);
  assert.equal(p.text("tiles"), was, "whoever was picked still is");
  // Marked for eager.js: looked up as the pointer rests on it, and Ctrl+click.
  assert.match(read("analysis.html"), /<script src="eager\.js"><\/script>/);
  assert.deepEqual([eye.dataset.look, eye.dataset.lookServer, JSON.parse(eye.dataset.lookHint)], ["Player-B", "2502", hint]);
  // What isn't known of them isn't made up.
  assert.deepEqual(JSON.parse(eyes(p)[2].dataset.lookHint), { class: null, level: null, gear_score: null, combat_power: null, legion: null });
  // The row beside it is picked as ever.
  click(p.row("players-table", "Player-B").kids[2]);
  assert.match(p.text("tiles"), /DPS of Player-B/);
});

await test("analysis: without a server, a name or character lookups the eye is greyed, says why and does nothing", async () => {
  const p = await full((d) => {
    d.view.players.forEach((r) => (r.server = 2501));
    // (Saved before it was kept: not there at all; or never told.)
    delete d.view.players[0].server;
    d.view.players[1].server = null;
    d.view.players[2].name = d.names[3] = "#3";
  });
  const grey = (e, why) => {
    assert.equal(e.attrs["aria-disabled"], "true");
    assert.match(e.title, why);
    assert.equal(e.attrs["aria-label"], e.title);
    assert.equal(e.dataset.look, undefined, "nothing for eager.js to look up");
    p.calls.length = 0;
    click(e);
    assert.deepEqual(p.calls, [], "nothing opened, and the row not picked");
  };
  const [a, b, c] = eyes(p);
  grey(a, /^Can't inspect Player-A: their server isn't known/);
  grey(b, /^Can't inspect Player-B: their server isn't known/);
  grey(c, /^Can't inspect #3: the game never said their name/);
  // Switched off in the settings while the page is up, and on again.
  await p.again((d) => (d.view.players[1].server = 2502));
  assert.equal(eyes(p)[1].attrs["aria-disabled"], undefined);
  p.heard["inspect-changed"][0]({ payload: false });
  await settled();
  grey(eyes(p)[1], /character lookups are off/);
  p.heard["inspect-changed"][0]({ payload: true });
  await settled();
  assert.equal(eyes(p)[1].attrs["aria-disabled"], undefined);
});

await test("analysis: a player's combat power is beside their name, its word apart so that the name can have the room", async () => {
  const p = await full((d) => (d.view.players[0].combat_power = 312480));
  const [a, b] = p.$("players").kids;
  const cp = (cell) => all(cell).find((n) => n.className === "an-cp");
  assert.equal(cp(a).textContent, "312.5K cp");
  assert.equal(a.title, "Player-A · 312,480 combat power");
  assert.deepEqual(cp(a).kids.map((n) => [n.className, n.textContent]), [["", "312.5K"], ["an-cp-word", " cp"]]);
  assert.equal(cp(b).hidden, true);
  assert.equal(b.title, "Player-B");
  const sheet = read("analysis.css");
  assert.match(sheet, /\.an-cp \{ flex: none;/, "the name gives way, not the figure");
  assert.match(sheet, /\.an-players:has\(> :nth-child\(7\)\) \.an-cp-word \{ display: none; \}/);
});

await test("analysis: a head sorts; a sort by a column that isn't shown gives way to damage, and is back with it", async () => {
  const p = await full((d) => d.hits.push({ ...d.hits[0], t: 9800, skill: 101, damage: 20, flags: 0x48 }));
  const names = () => p.rows("skills-table").map((r) => r[0].slice(1)); // (past its letter)
  p.sort("players-table", "damage");
  assert.deepEqual(p.rows("players-table").map((r) => r[0]), ["3", "2", "1"], "the other way round, their places kept");
  p.tab("skills");
  assert.deepEqual(names(), ["Made-up Cut", "Made-up Opener"]);
  p.sort("skills-table", "name");
  p.sort("skills-table", "name");
  assert.deepEqual(names(), ["Made-up Opener", "Made-up Cut"]);
  p.choose("skill-columns", "hits");
  p.sort("skills-table", "min");
  assert.deepEqual(names(), ["Made-up Opener", "Made-up Cut"]);
  const marked = () => all(p.$("skills-table")).filter((n) => n.attrs["aria-sort"] && n.attrs["aria-sort"] !== "none").map((n) => n.textContent);
  assert.deepEqual(marked(), ["Min"]);
  p.choose("skill-columns", "main");
  assert.deepEqual([names(), marked()], [["Made-up Cut", "Made-up Opener"], ["Damage"]]);
  p.choose("skill-columns", "hits");
  assert.deepEqual(marked(), ["Min"]);
  // Crits the same.
  p.tab("crits");
  const crits = () => all(p.$("crits-skills")).filter((n) => n.attrs["aria-sort"] && n.attrs["aria-sort"] !== "none").map((n) => n.textContent);
  p.choose("crit-columns", "all");
  p.sort("crits-skills", "perfect");
  assert.deepEqual(crits(), ["Perfect"]);
  p.choose("crit-columns", "main");
  assert.deepEqual(crits(), ["Damage"]);
});

await test("analysis: opened as someone with nothing in a tab, it shows the first who has, and says so", async () => {
  const p = await full();
  p.tab("healing");
  assert.equal(p.$("healing-instead").hidden, false);
  assert.equal(p.text("healing-instead"), "Player-A healed nobody. Showing Player-D.");
  assert.match(p.text("healing-tiles"), /^3,000Healed by Player-D/);
  assert.equal(p.within("selection.player"), 1, "the pick is as it was");
  p.tab("deaths");
  assert.equal(p.text("recap-instead"), "Player-A didn't die. Showing Player-B.");
  // A death picked is its player picked; and back on the tab, it's theirs that's shown.
  p.$("deaths-table").kids[1].fire("click");
  assert.equal(p.within("selection.player"), 3);
  assert.equal(p.$("recap-instead").hidden, true);
  p.tab("overview");
  p.tab("deaths");
  assert.match(p.text("recap-legend"), /^Player-C/);
  p.$("players").kids[1].fire("click");
  assert.match(p.text("recap-legend"), /^Player-B/);
});

await test("analysis: two effects of one name are told apart, the same way in every view", async () => {
  const p = await full();
  p.tab("buffs");
  assert.deepEqual(p.rows("party-uptime").slice(0, 2).map((r) => r[0]), ["MMade-up Cut1 of 2", "MMade-up Cut2 of 2"]);
  const q = await full((d) => (d.effects[1].duration_ms = 24000));
  q.tab("buffs");
  assert.deepEqual(q.rows("party-uptime").slice(0, 2).map((r) => r[0]), ["MMade-up Cut3s", "MMade-up Cut24s"], "by how long they last, where that does");
  // A head there does what it says.
  const head = all(q.$("party-uptime")).find((n) => n.tag === "button" && /Player-B/.test(n.textContent));
  assert.match(head.title, /see their buffs on the timeline/);
  head.fire("click");
  assert.equal(q.$("buffs-timeline").hidden, false);
  assert.equal(q.within("selection.player"), 2);
});

await test("analysis: what a name or a figure has to say is over its words too", async () => {
  const p = await full();
  p.tab("boss");
  const over = (id, words) => all(p.$(id)).filter((n) => String(n.className).split(" ").includes("gk-cut") && n.textContent === words).map((n) => n.title);
  assert.match(over("boss-table", "Test Slam")[0], /skill 7\. Double-click to name it/);
  assert.match(over("boss-table", "Unnamed")[0], /skill 8/);
  p.tab("buffs");
  assert.match(over("party-uptime", "Made-up Cut")[0], /effect 51/);
  p.tab("crits");
  assert.match(over("crits-summary", "Multiplier")[0], /A crit against a plain hit/);
});

await test("analysis: a skill's own tooltip, and an effect's", async () => {
  const p = await full((d) => (d.skill_details[101] = { class: "Class", type: "Active", weapon: "Mace", cooldown_s: [12, 9], range: "4 m", desc: "Deals 100 damage.", desc_max: "Deals 400 damage.", specs: [{ id: 1231, desc: "Made-up specialty" }], chosen: [], max_level: 20 }));
  const at = (dataset) => p.document.fire("mouseover", { target: { closest: () => ({ dataset, contains: () => true }) }, clientX: 10, clientY: 10 });
  at({ skill: "101" });
  assert.equal(p.$("skill-tip").hidden, false);
  assert.match(p.text("skill-tip"), /^Made-up Cut[\s\S]*Cooldown 12s → 9s[\s\S]*100 → 400[\s\S]*In this fight: 13 casts, shortest gap 0\.7s/);
  p.tab("buffs");
  p.choose("buff-views", "timeline");
  at({ effect: "buff/52" });
  assert.match(p.text("skill-tip"), /^Made-up Cut, 2 of 2Buff on Player-A[\s\S]*One of 2 effects/);
});

await test("analysis: what's warned of is asked as Boss is opened and after a change, not at every read", async () => {
  const p = await full();
  const asked = () => p.asked().filter((c) => c === "boss_skill_alerts").length;
  assert.equal(asked(), 0);
  p.tab("boss");
  await settled();
  assert.equal(asked(), 1);
  await p.again();
  await p.again();
  assert.equal(asked(), 0);
  all(p.$("boss-moves")).find((n) => n.tag === "button" && n.textContent === "On").fire("click");
  await settled();
  assert.equal(asked(), 1);
  // (It can be set on another page.)
  await p.turn(false);
  await p.turn(true);
  await p.again();
  assert.equal(asked(), 1);
});

await test("analysis: Set in Boss opens the move's row, with the keys on it", async () => {
  const p = await full();
  p.choose("boss-views", "held");
  p.tab("deaths");
  all(p.$("recap-facts")).find((n) => n.tag === "button").fire("click");
  assert.equal(p.$("tab-boss").dataset.view, "casts");
  const row = p.$("boss-moves").kids.find((n) => n.textContent.startsWith("Test Slam"));
  assert.equal(row.attrs["aria-current"], "true");
  assert.equal(row.focused, 1);
});

await test("analysis: a fight read again while something's pressed is drawn once it's let go", async () => {
  const p = await full();
  const row = p.row("players-table", "Player-B");
  p.document.fire("pointerdown", { target: row });
  await p.again((d) => (d.view.total_damage = 5));
  assert.equal(p.row("players-table", "Player-B"), row, "it's still there to be clicked");
  p.document.fire("pointerup", { target: row });
  row.fire("click");
  await settled();
  assert.match(p.text("tiles"), /DPS of Player-B/);
  assert.match(p.text("fight-label"), /5Damage/);
});

await test("analysis: another fight that can't be read leaves the one on show as it was, its player and its target", async () => {
  let fails = false;
  const p = await full(undefined, { analysis_data: () => (fails ? Promise.reject("no") : FULL()) });
  p.aim(2);
  const was = p.text("tiles");
  fails = true;
  p.heard["analysis-select"][0]({ payload: { fight: 9, run: null, player: null } });
  await settled();
  assert.equal(p.$("said").hidden, false);
  p.heard.appearance[0]({ payload: {} });
  await settled();
  assert.equal(p.text("tiles"), was);
  assert.doesNotMatch(p.text("tiles"), /null/);
  assert.equal(p.$("targets").value, "2");
  assert.equal(p.$("to-live").hidden, false);
  fails = false;
  p.$("said-again").fire("click");
  await settled();
  assert.equal(p.$("targets").value, "0");
});

await test("analysis: the wheel over a timeline is the page's; with Ctrl it zooms", async () => {
  const p = await full();
  for (const [tab, id] of [["rotation", "rotation"], ["buffs", "buff-timeline"]]) {
    p.tab(tab);
    if (tab === "buffs") p.choose("buff-views", "timeline");
    let stopped = 0;
    const turn = (ctrlKey) => p.$(id).querySelector("canvas").fire("wheel", { ctrlKey, deltaY: -100, clientX: 400, preventDefault: () => (stopped += 1) });
    turn(false);
    assert.deepEqual([stopped, p.within(`zoom["${tab}"]`)], [0, null]);
    turn(true);
    assert.equal(stopped, 1);
    assert.ok(p.within(`zoom["${tab}"].span`) < 10000);
  }
});

await test("analysis: a chart's key is there before the chart takes its height", async () => {
  const p = await full();
  const canvas = p.$("dps-chart").querySelector("canvas");
  p.$("dps-legend").replaceChildren();
  let there = 0;
  const was = canvas.getContext;
  canvas.getContext = () => ((there = p.$("dps-legend").kids.length), was());
  p.$("players").kids[0].fire("click");
  assert.equal(there, 3);
});

await test("analysis: copied as text for Discord, and as a picture", async () => {
  const p = await full();
  p.$("copy-text").fire("click");
  await settled();
  assert.match(p.clip[0], /^\*\*BOSS Made-up Boss \+1\*\* · 0:10 · [\s\S]*```\n #  player[\s\S]*\n 1  Player-A[\s\S]*\n 2  Player-B[\s\S]*healing 3,000 \(most: Player-D\)/);
  assert.match(p.text("copied"), /^Copied/);
  p.$("copy-image").fire("click");
  await settled();
  assert.equal(p.clip[1].type, "image/png");
  assert.ok(["BOSS Made-up Boss +1", "Player-A", "Player-C"].every((t) => p.clip[1].said.includes(t)));
  assert.match(p.text("copied"), /^Image copied/);
});

await test("analysis: a fight saved before some of it was kept says so, and draws the rest", async () => {
  const p = await full((d) => {
    Object.assign(d, { presses: null, intervals: [], hold_up: null, hold: null, uptime: null, target_hp: [] });
    for (const x of d.view.deaths) Object.assign(x, { window_s: 0, hp: [], casts: [] });
  });
  for (const tab of ["overview", "rotation", "buffs", "deaths", "boss"]) p.tab(tab);
  assert.match(p.text("intervals-note"), /No cast data/);
  assert.equal(p.$("death-chart-note").hidden, false);
  assert.equal(p.$("held-none").hidden, false);
  assert.equal(p.$("held-up-table").hidden, true);
});

// ---------------------------------------------------------------- boss casts

const bosscasts = async () => {
  const p = open("bosscasts", ANSWERS.bosscasts);
  await settled();
  // (The first boss is picked by itself: its casts are there.)
  return { p, find: (cls) => all(p.$("list")).find((n) => n.className.split(" ").includes(cls)) };
};

await test("boss casts: a name being typed is kept as the page is left, by the menu too, and dropped on a click elsewhere", async () => {
  const kept = [["rename_skill", { skill: 7, name: "My Slam" }]];
  for (const [how, typed, want] of [["left", "My Slam ", kept], ["menu", "My Slam", kept], ["left", "Test Slam", []], ["elsewhere", "My Slam", []]]) {
    const { p, find } = await bosscasts();
    find("bc-name").fire("click");
    const input = find("bc-rename");
    input.value = typed;
    p.calls.length = 0;
    // The menu takes the keys at once, and the page is left a moment after.
    p.document.focus = how !== "menu";
    input.fire("blur");
    if (how !== "left") await settled();
    assert.equal(!!find("bc-rename"), how !== "elsewhere", how);
    await p.turn(false);
    assert.deepEqual(p.calls, want, how);
    assert.equal(find("bc-rename"), undefined);
  }
});

await test("boss casts: made again, what was searched for is still there", async () => {
  const session = new Map();
  const p = open("bosscasts", ANSWERS.bosscasts, { session });
  p.$("search").value = "Slam";
  p.$("search").fire("input");
  const again = open("bosscasts", ANSWERS.bosscasts, { session });
  await settled();
  assert.equal(again.$("search").value, "Slam");
  assert.ok(all(again.$("list")).some((n) => n.className.startsWith("bc-cast")), "it's what was found");
});

await test("boss casts: Esc empties the search first; only an empty one's goes back", async () => {
  const { p } = await bosscasts();
  const search = p.$("search");
  for (const [value, kept] of [["slam", true], ["", false]]) {
    let stopped = false;
    search.value = value;
    search.fire("keydown", { key: "Escape", stopPropagation: () => (stopped = true) });
    assert.equal(stopped, kept);
  }
});

await test("boss casts: left while it asks whether to reset, it stops asking", async () => {
  const { p } = await bosscasts();
  p.$("reset").fire("click");
  assert.equal(p.$("reset-ask").hidden, false);
  assert.match(p.$("reset-what").textContent, /^This takes off 0 names and 1 warning and timer choice\b/);
  await p.turn(false);
  assert.equal(p.$("reset-ask").hidden, true);
  assert.equal(p.$("share-note").textContent, "");
  await p.turn(true);
  // Not asking, its Reset does nothing; and the first press asks again.
  p.$("reset-sure").fire("click");
  p.$("reset").fire("click");
  await settled();
  assert.ok(!p.calls.some(([c]) => c === "reset_boss_casts"));
});

console.log(`${passed} passed`);
