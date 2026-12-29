// The boss casts page (ui/bosscasts.html, bosscasts.js) as it's drawn: its bosses, the picked
// one's casts, what a search and Changed find, what its choices send, and what's said when
// there's nothing: node bosscastslook.test.mjs (exits non-zero on a failure). What it asks for
// as it's shown and left is fightpages.test.mjs's, and its sounds are sounds.test.mjs's.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, flush, parse, run } from "./shellpage.mjs";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// ---------------------------------------------------------------- made-up bosses

const cast = (skill, name, more = {}) => ({ skill, name, renamed: false, cast_ms: 3200, lands_ms: 0, seen: 18, fights: 11, last_ms: 1, warn: null, timer: null, auto_warn: true, auto_timer: true, sound: null, ...more });
const boss = (name, casts, modes = []) => ({ name, types: [1], modes, casts });
const VIEW = () => ({
  kinds: [
    { kind: "Expedition", places: [{ name: "Dungeon One", bosses: [boss("Gatekeeper", [])] }] },
    {
      kind: "Sanctuary",
      places: [
        { name: "Made-up Forge", bosses: [
          boss("First Warden", [
            cast(1604001, "Quick Poke", { cast_ms: 0, auto_warn: false, auto_timer: false, seen: 1, fights: 1 }),
            cast(1604002, null, { cast_ms: 2600, lands_ms: 900 }),
            cast(1604003, "My Slam", { renamed: true, cast_ms: 4100, warn: false, timer: true }),
          ], ["Conquest", "Exploration"]),
          boss("Second Warden", [cast(1605001, "Long Breath", { seen: 1234 })]),
          boss("Nobody's Warden", []),
        ] },
      ],
    },
    { kind: "Field boss", places: [{ name: "Some Field", bosses: [boss("Mob 2301234", [cast(1604003, "My Slam", { renamed: true, warn: false, timer: true }), cast(1700001, "Slammed Door", { sound: "Air Horn.wav" })])] }] },
  ],
  built_in: [{ id: "builtin:sound-06", name: "Made-up Sound" }], sounds: ["Air Horn.wav"], alert_sound: true, default_sound: "builtin:sound-06", volume: 100,
});

// ---------------------------------------------------------------- the page

async function open(view = VIEW(), { stored = {}, session = {}, settings = null, fail = false } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null, hasFocus: () => true, addEventListener: (t, fn) => (doc.on[t] ||= []).push(fn) };
  const root = parse(read("bosscasts.html"), doc);
  root.className = "in-shell kit";
  Object.assign(doc, {
    documentElement: root, body: new Node("body", doc), createElement: (t) => new Node(t, doc),
    getElementById: (id) => { const n = root.all().find((x) => x.id === id); assert.ok(n, `no #${id}`); return n; },
    querySelectorAll: (s) => root.querySelectorAll(s), querySelector: (s) => root.querySelector(s),
  });
  doc.activeElement = doc.body;
  const p = { doc, root, view, calls: [], polls: [], waits: new Map(), heard: [], stored, session, fail, answers: {}, $: doc.getElementById };
  let made = 0;
  const invoke = async (cmd, args = null) => {
    p.calls.push([cmd, args]);
    if (cmd in p.answers) return p.answers[cmd](args);
    if (cmd !== "boss_casts_setup") return null;
    if (p.fail) throw "couldn't read it";
    return structuredClone(p.view);
  };
  const store = (m) => ({ getItem: (k) => m[k] ?? null, setItem: (k, v) => (m[k] = v) });
  const scope = {
    document: doc,
    window: { __TAURI__: { core: { invoke }, event: { listen: async () => () => {} }, window: { getCurrentWindow: () => ({ hide() {} }) } }, ...(settings ? { GCInShell: { settings } } : {}) },
    localStorage: store(stored), sessionStorage: store(session),
    setInterval: (fn) => p.polls.push(fn), setTimeout: (fn, ms = 0) => (ms ? (p.waits.set((made += 1), [fn, ms]), made) : (setImmediate(fn), 0)), clearTimeout: (n) => p.waits.delete(n),
    requestAnimationFrame: (fn) => setImmediate(fn),
    applyAppearance() {}, SOUND_ADD: "+", CHIMES: { boss: [1, 2] },
    fillSounds: (sel, current, base) => { sel.replaceChildren(...base.map(([v, t]) => Object.assign(new Node("option", doc), { value: v, textContent: t }))); sel.value = current; },
    hearChoice: async (choice) => (p.heard.push(choice), choice !== "Air Horn.wav"),
    addSoundFile: async (f) => f.name,
  };
  new Function(...Object.keys(scope), `let soundVolume = 1;\n${["panel.js", "pagekit.js", "bosscasts.js"].map(read).join("\n")}`)(...Object.values(scope));
  await flush();
  p.text = (id) => p.$(id).textContent;
  p.poll = async () => { p.polls.forEach((fn) => fn()); await flush(); };
  p.later = () => { const due = [...p.waits.values()]; p.waits.clear(); due.forEach(([fn]) => fn()); return due.map(([, ms]) => ms); };
  p.press = async (n) => { n.click(); await flush(); };
  p.show = (what) => p.press(p.$("show").children.find((b) => b.dataset.show === what));
  p.type = (words) => { p.$("search").value = words; p.$("search").fire("input"); };
  p.kind = (k) => { p.$("kinds").value = k; p.$("kinds").fire("change"); };
  p.bosses = () => p.$("bosses").children.map((n) => (n.className.includes("gk-item") ? [n.textContent, n.getAttribute("aria-current") === "true" ? "picked" : ""].filter(Boolean).join(" ") : `-- ${n.textContent}`));
  p.rows = () => p.$("list").querySelectorAll(".bc-cast");
  p.names = () => p.$("list").children.map((n) => (n.className.includes("bc-cast") ? n.querySelector(".bc-name").textContent : `-- ${n.textContent}`));
  p.set = () => p.calls.splice(0).filter(([c]) => !["boss_casts_setup", "appearance"].includes(c));
  p.choice = (row, n, text) => p.rows()[row].querySelectorAll(".gk-seg")[n].children.find((b) => b.textContent === text);
  p.hidden = (...ids) => ids.map((id) => p.$(id).hidden);
  return p;
}
// Every word, title, label and placeholder on the page, hidden or not.
const words = (p) => {
  const out = [];
  const go = (n) => {
    for (const k of ["title", "aria-label", "placeholder"]) if (n.getAttribute(k)) out.push(n.getAttribute(k));
    for (const k of n.kids) typeof k === "string" ? out.push(k) : go(k);
  };
  go(p.root);
  return out;
};
const unbracketed = (p) => assert.deepEqual(words(p).filter((w) => /[[\]]/.test(w)), []);

await run({
  // ---- one boss

  async "the first boss fought, picked by itself, and its casts with the likeliest mechanics first"() {
    const p = await open();
    // (Never chosen: the first content with something in it, not the first there is.)
    assert.equal(p.$("kinds").value, "Sanctuary");
    assert.deepEqual(p.$("kinds").children.map((o) => o.textContent), ["Expedition", "Raids, 2 fought", "Field bosses, 1 fought"]);
    assert.deepEqual(p.bosses(), ["-- Made-up Forge", "First Warden1 changed3 picked", "Second Warden1"]);
    assert.deepEqual([p.text("title"), p.text("about")], ["First Warden", "3 casts, 1 changed. Made-up Forge, Conquest, Exploration"]);
    assert.deepEqual(p.names(), ["My Slam", "Unnamed", "Quick Poke"]);
    assert.equal(p.text("count"), "3 bosses fought, 6 casts, 3 changed");
    assert.deepEqual(p.hidden("heads", "list", "help", "kinds"), [false, false, false, false]);
    assert.deepEqual(p.hidden("empty", "wait", "more", "found", "sound-off", "share-said", "reset-ask", "search-clear"), Array(8).fill(true));
    unbracketed(p);
  },

  async "a cast's facts in a line and in columns, its number by one with no name, and what auto does now"() {
    const p = await open();
    const [slam, unnamed, poke] = p.rows();
    assert.equal(unnamed.querySelector(".bw-facts").textContent, "2.6 s cast, lands 0.9 s after, seen 18 times");
    assert.equal(unnamed.querySelector(".bw-facts").title, "2.6 s cast, lands 0.9 s after, seen 18 times in 11 fights, skill 1604002");
    assert.equal(unnamed.querySelector(".bw-line").textContent, "UnnamedSkill 1604002");
    assert.deepEqual(unnamed.querySelectorAll(".gk-num").map((n) => n.textContent), ["2.6 s", "0.9 s", "18", "11"]);
    // (In how many fights, where they have no column.)
    assert.deepEqual([unnamed, poke].map((r) => r.querySelectorAll(".gk-num")[2].title), ["Seen 18 times in 11 fights", "Seen 1 time in 1 fight"]);
    assert.equal(poke.querySelector(".bw-facts").textContent, "instant, seen 1 time");
    assert.deepEqual(poke.querySelectorAll(".gk-num").map((n) => n.textContent), ["instant", "–", "1", "1"]);
    assert.equal(slam.querySelector(".bw-line").textContent, "My SlamChanged");
    assert.match(slam.querySelector(".bc-name").title, /^My Slam: your name for it\. .*skill 1604003/);
    // Under Warn, Timer and Sound.
    const under = (r) => r.querySelectorAll(".bw-under").map((n) => n.textContent);
    assert.deepEqual([under(slam), under(unnamed), under(poke)], [["", "", "not warned of"], ["warns", "shown", ""], ["quiet", "hidden", "not warned of"]]);
    const picked = (r) => r.querySelectorAll('[aria-checked="true"]').map((n) => n.textContent);
    assert.deepEqual([picked(slam), picked(unnamed)], [["Off", "On"], ["Auto", "Auto"]]);
    assert.match(unnamed.querySelector(".bc-sound").title, /\(Default: Made-up Sound now\)/);
    assert.deepEqual(unnamed.querySelector("select").children.map((o) => o.textContent), ["Default", "Chime"]);
    // The heads over them, as many as there are columns.
    assert.equal(p.$("heads").children.length, unnamed.children.length);
    assert.deepEqual(p.$("heads").children.map((n) => n.textContent), ["Cast", "Time", "Lands", "Seen", "Fights", "Warn", "Timer", "Sound"]);
  },

  async "a choice sends what it says and reads again"() {
    const p = await open();
    for (const [n, text, want] of [[0, "Auto", ["set_boss_skill_alert", { skill: 1604003, alert: null }]], [0, "On", ["set_boss_skill_alert", { skill: 1604003, alert: true }]], [1, "Off", ["set_boss_skill_timer", { skill: 1604003, timer: false }]], [1, "Auto", ["set_boss_skill_timer", { skill: 1604003, timer: null }]]]) {
      p.calls.length = 0;
      await p.press(p.choice(0, n, text));
      assert.deepEqual(p.calls, [want, ["boss_casts_setup", null]]);
    }
    p.view.kinds[1].places[0].bosses[0].casts[1].warn = false;
    await p.press(p.choice(1, 0, "Off"));
    assert.equal(p.choice(1, 0, "Off").getAttribute("aria-checked"), "true");
    // The keys are where they were, on the button drawn anew.
    p.choice(1, 0, "Off").focus();
    await p.press(p.choice(1, 0, "Off"));
    assert.ok(p.doc.activeElement === p.choice(1, 0, "Off"));
  },

  async "another boss, picked and kept for its content; the keys and one saved by an older version"() {
    const p = await open();
    await p.press(p.$("bosses").children[2]);
    assert.deepEqual([p.text("title"), p.names()], ["Second Warden", ["Long Breath"]]);
    assert.equal(p.rows()[0].querySelectorAll(".gk-num")[2].textContent, "1,234");
    p.kind("Field boss");
    assert.equal(p.text("title"), "Mob 2301234");
    assert.equal(p.stored["boss-casts-kind"], "Field boss");
    p.kind("Sanctuary");
    assert.equal(p.text("title"), "Second Warden");
    const again = await open(VIEW(), { stored: p.stored });
    assert.equal(again.text("title"), "Second Warden");
    // (It kept the bosses that were unfolded: any of them does.)
    const old = await open(VIEW(), { stored: { "boss-casts-open": JSON.stringify(["Expedition/Gone/Gone", "Sanctuary/Made-up Forge/Second Warden"]) } });
    assert.equal(old.text("title"), "Second Warden");
    assert.equal((await open(VIEW(), { stored: { "boss-casts-open": "{broken" } })).text("title"), "First Warden");
  },

  // ---- what's found

  async "a search looks in all content, and lists every match under its boss"() {
    const p = await open();
    p.type("SLAM");
    assert.deepEqual(p.names(), ["-- First WardenRaids, Made-up Forge, Conquest, Exploration1 cast", "My Slam", "-- Mob 2301234Field bosses, Some Field2 casts", "My Slam", "Slammed Door"]);
    assert.deepEqual(p.bosses(), ["-- Made-up Forge", "First WardenRaids1", "-- Some Field", "Mob 2301234Field bosses2"]);
    assert.deepEqual([p.text("title"), p.text("about")], ["Casts with “SLAM”", "3 casts of 2 bosses, in all content"]);
    assert.deepEqual(p.hidden("kinds", "found", "search-clear"), [true, false, false]);
    assert.equal(p.session["boss-casts-search"], "SLAM");
    unbracketed(p);
    // By a boss's name all of its casts, and by a number the cast, which then says it.
    p.type("warden");
    assert.equal(p.rows().length, 4);
    p.type("1605001");
    assert.equal(p.rows()[0].querySelector(".bw-line").textContent, "Long BreathSkill 1605001");
    // One gone to is marked, and stays so.
    p.type("slam");
    await p.press(p.$("bosses").children[3]);
    assert.equal(p.bosses()[3], "Mob 2301234Field bosses2 picked");
    // And back to where it was.
    p.$("search-clear").click();
    assert.deepEqual([p.$("search").value, p.text("title"), p.doc.activeElement.id], ["", "First Warden", "search"]);
  },

  async "Changed is what you've named or set, in all content"() {
    const p = await open();
    await p.show("changed");
    assert.deepEqual(p.names().filter((n) => !n.startsWith("--")), ["My Slam", "My Slam", "Slammed Door"]);
    assert.deepEqual([p.text("title"), p.text("about"), p.stored["boss-casts-show"]], ["Changed casts", "3 casts of 2 bosses, in all content", "changed"]);
    assert.deepEqual(p.$("show").children.map((b) => b.getAttribute("aria-checked")), ["false", "false", "true"]);
    assert.ok(!p.rows().some((r) => /Changed/.test(r.textContent)), "it needn't say so of each");
  },

  async "All has the bosses never fought too"() {
    const p = await open();
    await p.show("all");
    assert.deepEqual(p.bosses(), ["-- Made-up Forge", "First Warden1 changed3 picked", "Second Warden1", "Nobody's WardenNo casts yet"]);
    await p.press(p.$("bosses").children[3]);
    assert.deepEqual([p.text("title"), p.text("about"), p.text("empty-title")], ["Nobody's Warden", "Made-up Forge", "No casts seen yet"]);
    assert.deepEqual(p.hidden("empty", "empty-do", "heads", "help"), [false, true, true, true]);
    p.type("nobody");
    assert.deepEqual(p.names(), ["-- Nobody's WardenRaids, Made-up ForgeNo casts yet"]);
  },

  async "thousands found aren't drawn at once"() {
    const v = VIEW();
    v.kinds[2].places[0].bosses = Array.from({ length: 10 }, (_, b) => boss(`Field Boss ${b}`, Array.from({ length: 30 }, (__, i) => cast(1700000 + b * 100 + i, `Move ${i}`))));
    const p = await open(v);
    p.type("field boss");
    assert.equal(p.rows().length, 80);
    assert.equal(p.text("about"), "300 casts of 10 bosses, in all content");
    assert.equal(p.text("show-more"), "Show 80 more of 220 casts");
    p.$("show-more").click();
    assert.deepEqual([p.rows().length, p.text("show-more")], [160, "Show 80 more of 140 casts"]);
    // One further down than that is drawn, to be gone to.
    p.type("field boss ");
    await p.press(p.$("bosses").children.at(-1));
    assert.equal(p.rows().length, 300);
    assert.equal(p.$("more").hidden, true);
    // Something else searched for: from the start again.
    p.type("field bos");
    assert.equal(p.rows().length, 80);
  },

  async "a boss gone to comes right under the heads, further up too, though the rows passed stay there"() {
    const p = await open();
    // Every row 50 high, the heads 26; a boss's row that's been passed stays under the heads.
    const [box, heads] = [p.$("casts"), p.$("heads")];
    box.scrollTop = 0;
    box.getBoundingClientRect = () => ({ top: 100, height: 200 });
    heads.getBoundingClientRect = () => ({ top: 100, height: 26 });
    const made = p.doc.createElement;
    p.doc.createElement = (tag) => {
      const n = made(tag);
      n.getBoundingClientRect = () => {
        const at = 126 + p.$("list").children.indexOf(n) * 50 - box.scrollTop;
        return { top: n.className.includes("bw-boss") ? Math.max(at, 125) : at, bottom: at + 50, height: 50 };
      };
      return n;
    };
    await p.show("changed");
    // -- First Warden, My Slam, -- Mob 2301234, My Slam, Slammed Door
    await p.press(p.$("bosses").children[3]);
    assert.equal(box.scrollTop, 100);
    box.scrollTop = 170;
    await p.press(p.$("bosses").children[3]);
    assert.equal(box.scrollTop, 100);
    await p.press(p.$("bosses").children[1]);
    assert.equal(box.scrollTop, 0);
  },

  // ---- a name

  async "a name is changed in its place, for one row only, though two bosses have the skill"() {
    const p = await open();
    p.type("my slam");
    p.calls.length = 0;
    await p.press(p.rows()[1].querySelector(".bc-name"));
    const fields = p.$("list").querySelectorAll(".bc-rename");
    assert.equal(fields.length, 1);
    assert.ok(p.doc.activeElement === fields[0]);
    assert.equal(fields[0].value, "My Slam");
    // Read again meanwhile: nothing's asked, nothing's drawn.
    await p.poll();
    assert.ok(p.$("list").querySelector(".bc-rename") === fields[0]);
    assert.deepEqual(p.calls, []);
    fields[0].value = "  Another  ";
    fields[0].fire("keydown", { key: "Enter" });
    await flush();
    assert.deepEqual(p.calls, [["rename_skill", { skill: 1604003, name: "Another" }], ["boss_casts_setup", null]]);
    assert.equal(p.$("list").querySelector(".bc-rename"), null);
    assert.ok(p.doc.activeElement === p.rows()[1].querySelector(".bc-name"), "the keys are on the name");
    // Esc: nothing sent, and the page doesn't have it.
    p.calls.length = 0;
    await p.press(p.rows()[0].querySelector(".bc-name"));
    let stopped = false;
    p.$("list").querySelector(".bc-rename").fire("keydown", { key: "Escape", stopPropagation: () => (stopped = true) });
    assert.deepEqual([stopped, p.calls, p.$("list").querySelector(".bc-rename")], [true, [], null]);
  },

  async "drawn again only for something new, and not under a press or a name"() {
    const p = await open();
    const first = p.rows()[0];
    await p.poll();
    assert.ok(p.rows()[0] === first, "the same: left as it is");
    p.view.kinds[1].places[0].bosses[0].casts[2].seen += 1;
    for (const fn of p.doc.on.pointerdown) fn({ target: p.choice(0, 0, "Auto") });
    await p.poll();
    assert.ok(p.rows()[0] === first, "something's being pressed");
    for (const fn of p.doc.on.pointerup) fn({});
    await flush();
    assert.ok(p.rows()[0] !== first);
    assert.match(p.rows()[0].textContent, /seen 19 times/);
  },

  // ---- with all of them

  async "a reset asks first, says what goes, and is over by itself"() {
    const p = await open();
    p.answers.reset_boss_casts = () => ({ names: 1, warns: 1, timers: 1, saved: "C:\\made-up\\before.json" });
    p.$("reset").focus();
    p.$("reset").click();
    assert.equal(p.$("reset-ask").hidden, false);
    assert.equal(p.doc.activeElement.id, "reset-keep", "the keys on what does nothing");
    // (One skill of two bosses, named and set: once, as the app keeps it.)
    assert.equal(p.text("reset-what"), "This takes off 1 name and 2 warning and timer choices, in all content. A copy is saved to the exports folder first. Your sounds stay.");
    p.$("reset-keep").click();
    p.$("reset").click();
    assert.deepEqual(p.later(), [6000]);
    assert.equal(p.$("reset-ask").hidden, true);
    p.$("reset-sure").click();
    await flush();
    assert.deepEqual(p.set(), []);
    p.$("reset").click();
    await p.press(p.$("reset-sure"));
    assert.deepEqual(p.set(), [["reset_boss_casts", null]]);
    assert.equal(p.text("share-note"), "Reset 1 name and 2 choices. Your mapping as it was is in C:\\made-up\\before.json");
    assert.deepEqual(p.hidden("reset-ask", "share-said"), [true, false]);
    p.$("share-close").click();
    assert.equal(p.$("share-said").hidden, true);
    // With nothing set there's nothing to ask about.
    const bare = VIEW();
    bare.kinds.splice(1);
    const q = await open(bare);
    q.$("reset").click();
    assert.deepEqual([q.$("reset-ask").hidden, q.text("share-note")], [true, "Nothing to reset: no cast is named or set"]);
  },

  async "a file saved, one taken in, and what went wrong"() {
    const p = await open();
    p.answers.export_boss_casts = () => "C:\\made-up\\casts.json";
    await p.press(p.$("export"));
    assert.equal(p.text("share-note"), "Saved to C:\\made-up\\casts.json");
    p.answers.import_boss_casts = ({ json }) => { if (json !== "{}") throw "that isn't a boss cast mapping"; return { names: 1, warns: 4, timers: 1 }; };
    const take = async (json) => { p.$("import-file").files = [{ text: async () => json }]; p.$("import-file").fire("change"); await flush(); };
    await take("{}");
    assert.equal(p.text("share-note"), "Took in 1 name, 4 warning and 1 timer choice");
    await take("no");
    assert.equal(p.text("share-note"), "That isn't a boss cast mapping");
    assert.match(p.$("share-said").className, /\bbad\b/);
    // A sound of a file of your own, for the cast it was picked for.
    p.calls.length = 0;
    const sel = p.rows()[1].querySelector("select");
    sel.value = "+";
    sel.fire("change");
    assert.equal(sel.value, "");
    p.$("sound-file").files = [{ name: "Air Horn.wav" }];
    p.$("sound-file").fire("change");
    await flush();
    assert.deepEqual(p.set(), [["set_boss_skill_sound", { skill: 1604002, sound: "Air Horn.wav" }]]);
    assert.equal(p.text("share-note"), "Added Air Horn.wav");
    // Hear it: its own, or what the boss warnings play.
    await p.press(p.rows()[1].all().find((n) => n.title === "Hear it"));
    assert.deepEqual(p.heard, ["builtin:sound-06"]);
    p.type("slammed");
    await p.press(p.rows()[0].all().find((n) => n.title === "Hear it"));
    assert.equal(p.text("share-note"), "Couldn't play Air Horn.wav");
  },

  // ---- nothing, and what's off

  async "with the alert sound off it says so, and leads there where there's a way"() {
    const v = VIEW();
    v.alert_sound = false;
    const went = [];
    const p = await open(v, { settings: (tab) => went.push(tab) });
    assert.deepEqual(p.hidden("sound-off", "sound-settings"), [false, false]);
    assert.match(p.text("sound-off"), /Alert sound is off, so warnings are silent/);
    p.$("sound-settings").click();
    assert.deepEqual(went, ["alerts"]);
    assert.deepEqual((await open(v)).hidden("sound-off", "sound-settings"), [false, true]);
  },

  async "nothing to show: what that means, and the one thing to do about it"() {
    const said = (p) => [p.text("empty-title"), p.$("empty-do").hidden ? "" : p.text("empty-do")];
    const p = await open(VIEW(), { stored: { "boss-casts-kind": "Expedition" } });
    assert.deepEqual([p.text("title"), ...said(p)], ["Boss casts", "No expedition bosses fought yet", "Show all bosses"]);
    assert.deepEqual(p.hidden("bosses", "list", "heads"), [true, true, true]);
    await p.press(p.$("empty-do"));
    assert.deepEqual([p.text("title"), p.stored["boss-casts-show"]], ["Gatekeeper", "all"]);
    await p.show("fought");
    p.type("gatekeeper");
    assert.deepEqual(said(p), ["Nothing matches", "Look in all bosses"]);
    assert.match(p.text("empty-text"), /“gatekeeper”/);
    await p.press(p.$("empty-do"));
    assert.equal(p.names().length, 1);
    p.type("zzz");
    assert.deepEqual(said(p), ["Nothing matches", "Empty the search"]);
    unbracketed(p);
    await p.press(p.$("empty-do"));
    assert.equal(p.$("search").value, "");
    const bare = VIEW();
    bare.kinds.splice(1);
    const q = await open(bare, { stored: { "boss-casts-show": "changed" } });
    assert.deepEqual(said(q), ["Nothing changed yet", "Show the bosses fought"]);
    const none = await open({ ...VIEW(), kinds: [] });
    assert.deepEqual(said(none), ["No bosses here", ""]);
    unbracketed(none);
  },

  async "not to be read: it says so, and draws as soon as it can be"() {
    const p = await open(VIEW(), { fail: true });
    assert.equal(p.text("empty-title"), "Couldn't read the boss casts");
    assert.deepEqual(p.hidden("wait", "empty"), [true, false]);
    p.fail = false;
    await p.poll();
    assert.deepEqual([p.text("title"), ...p.hidden("empty", "bosses", "kinds")], ["First Warden", true, false, false]);
    // Once there's a list, one that can't be read changes nothing.
    p.fail = true;
    await p.poll();
    assert.equal(p.rows().length, 3);
    assert.equal(p.$("empty").hidden, true);
  },
});
