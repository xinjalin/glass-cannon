// The farming widget's and the combat text's own settings, whole (ui/farmsettings.html and
// combattextsettings.html with their scripts, theme.js, panel.js and pagekit.js), around a
// stand-in for the app: what they draw and say in every state, and what each click, slider and
// word typed sends. node crates/glass-cannon/ui-tests/ws-farm-combattextlook.test.mjs (exits
// non-zero on a failure). Made-up items only.
//
// What it holds them to: no word in square brackets, in no state; a name on all that's
// pressed; what has no effect as things are is still and says why; one of a choice picked; a
// change sent as the app takes it; nothing asked but what's read, and nothing while the page
// can't be seen; a list read again doesn't take a press or the keyboard's place away.

import vm from "node:vm";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
  get nodeType() { return 1; }
  hasAttribute(k) { return k in this.attrs; }
  get type() { return this.attrs.type || ""; }
  set type(v) { this.attrs.type = String(v); }
  // (The stand-in's selectors know double quotes, and no :is().)
  querySelectorAll(s) { return super.querySelectorAll(s.replace(/'/g, '"')); }
  getClientRects() { return []; }
  showPicker() { this.pickers = (this.pickers || 0) + 1; }
}

const item = (item, name, more = {}) => ({ item, name, grade: null, pinned: false, gained: 0, spent: 0, rate: null, have: null, ...more });
const FARM = (more = {}) => ({
  elapsed_s: 4210, window_min: 15, per: "hour", all: false, show: { time: true, reset: true, gained: true, rate: true },
  pinned: [item(1, "Kina", { pinned: true, gained: 1284000, have: 40210345 }), item(2, "Made-up Stone", { pinned: true, grade: "Epic", have: 0 })],
  others: [item(3, "Made-up Soul", { grade: "Rare", gained: 44, have: 302, spent: 30 }), item(4, "Made-up Fang", { gained: 210, spent: 5 })],
  ...more,
});
const TEXT = (area = "dealt", more = {}) => ({ area, motion: "arc", direction: "up", side: "right", align: "center", crits: "inline", crit_gap: 60, busy: "column", steady: true, size: 100, speed: 100, opacity: 90, icon: true, name: false, short: true, merge: true, ticks: true, misses: true, crit_pop: true, minimum: 1000, who: false, colour: null, crit_colour: "#ffd76a", style: "plain", tags: false, spot_hits: 1, pop: "punch", dps: false, lines: 60, line_look: "fine", leave: "fade", big: [], stay_s: 4, sound_crit: "none", sound_perfect: "none", sound_double: "none", sound_back: "none", ...more });
const SOUNDS = (more = {}) => ({ on: true, volume: 60, alerts: {}, off: [], built_in: [{ id: "builtin:sound-03", name: "Sound 3" }, { id: "builtin:sound-07", name: "Sound 7" }], files: [{ name: "made-up.wav", uses: 0 }], ...more });
const RULES = (...sounds) => [{ kinds: ["crit", "perfect"], from: 150000, leave: "arc-right" }, { kinds: ["normal"], from: 60000, leave: "same" }, { kinds: ["double"], from: 1234567, leave: "up" }].map((r, i) => ({ ...r, sound: sounds[i] || "none" }));
const KINDS = ["sound_crit", "sound_perfect", "sound_double", "sound_back"];

async function open(page, answers, { inside = false, hidden = false, search = "" } = {}) {
  // (`focused`: whether the page's window is the one in front. An element keeps its place in
  // one that isn't.)
  const doc = { on: {}, hidden, activeElement: null, focused: true, hasFocus: () => doc.focused };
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
  const p = { doc, $: doc.getElementById, calls: [], answers, played: [] };
  let now = 1e6, made = 0;
  let timers = [];
  const heard = {};
  const context = {
    console, document: doc, queueMicrotask, structuredClone, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    location: { search, pathname: `/${page}.html` },
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now },
    setInterval: () => 0, clearInterval() {},
    setTimeout: (fn, ms = 0) => (timers.push({ id: (made += 1), at: now + ms, fn }), made),
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "", marginBottom: "0", paddingBottom: "0" }),
    addEventListener() {}, postMessage() {},
    // What's heard, into `played`: a chime's notes or a file's bytes, each as loud as it's played.
    AudioContext: class {
      currentTime = 0;
      createGain() {
        const g = { loud: 0, connect: (to) => to, gain: { set value(v) { g.loud = v; }, setValueAtTime() {}, exponentialRampToValueAtTime(v) { g.loud = Math.max(g.loud, v); } } };
        return g;
      }
      createOscillator() {
        const o = { frequency: { value: 0 }, connect: (g) => (o.g = g), start: () => p.played.push({ note: o.frequency.value, g: o.g }), stop() {} };
        return o;
      }
      createBufferSource() {
        const s = { connect: (g) => (s.g = g), start: () => p.played.push({ file: s.buffer, g: s.g }) };
        return s;
      }
      async decodeAudioData(bytes) {
        if (!bytes.byteLength) throw new Error("no sound");
        return [...new Uint8Array(bytes)];
      }
    },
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
    words: () => root.all().filter(seen).flatMap((n) => [...n.kids.filter((k) => typeof k === "string"), n.title, n.getAttribute("aria-label") || "", n.getAttribute("placeholder") || ""]).filter(Boolean),
    asked: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
    // What was heard since last asked, how loud in thousandths of the most there is.
    heard: () => p.played.splice(0).map(({ g, ...what }) => ({ ...what, loud: Math.round(g.loud * 1000) })),
    // A value one of the page's scripts has.
    own: (name) => JSON.parse(JSON.stringify(vm.runInContext(name, context))),
    async click(n) { assert.ok(n, "nothing to click"); if (!n.disabled) n.fire("click", { detail: 1 }); await flush(); },
    async tab(name) { await p.click(root.querySelector(`.bs-tabs [data-tab="${name}"]`)); },
    async slide(n, v) { n.focus(); n.value = String(v); n.fire("input"); await flush(); },
    async doc_(type, target) { for (const fn of doc.on[type] || []) fn({ target, buttons: 1 }); await flush(); },
    // Time goes on: what's due by then runs in its order, what that sets too.
    async wait(ms) {
      const till = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= till).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.fn();
        await flush();
      }
      now = till;
    },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
  });
}
const farm = (view = FARM(), more = {}, at = {}) => open("farmsettings", { farm_setup: () => view, ...more }, at);
// The app's own way with a change: by its names (critPop), and "" for a colour is none.
function text(area = "dealt", more = {}, at = {}) {
  let now = TEXT(area, more);
  const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  return open("combattextsettings", {
    combat_text_setup: () => now,
    set_combat_text: ({ change }) => { for (const [k, v] of Object.entries(change)) { assert.ok(snake(k) in now, k); now = { ...now, [snake(k)]: v === "" ? null : v }; } return now; },
    reset_combat_text: () => (now = TEXT(area, { size: 150, colour: null, crit_colour: null })),
    sounds: SOUNDS(),
  },{ search: `?area=${area}`, ...at });
}

// The big hits' box and list, as they're used.
function bigs(p) {
  const kinds = p.all(".cs-kinds [data-kind]");
  // (A browser has the first of a list picked by itself.)
  p.$("cs-big-leave").value ||= "same";
  const b = {
    p, kinds, from: p.$("cs-big-from"), leave: p.$("cs-big-leave"), add: p.$("cs-big-add"),
    there: () => p.seen(p.$("cs-bigs")),
    ticked: () => kinds.filter((k) => k.getAttribute("aria-checked") === "true").map((k) => k.dataset.kind),
    // Whether the + can be pressed, and what it says of itself.
    plus: () => [b.add.getAttribute("aria-disabled") === "false", b.add.title],
    lines: () => p.$("cs-rules").children.map((l) => l.querySelector(".cs-words").textContent),
    said: () => (p.$("cs-big-note").hidden ? null : p.text("cs-big-note")),
    asked: () => p.asked("set_combat_text"),
    tick: (kind) => p.click(kinds.find((k) => k.dataset.kind === kind)),
    async type(words) { b.from.focus(); b.from.value = words; b.from.fire("input"); await flush(); },
    async put(which, from, leave) {
      await b.type(from);
      for (const k of which) if (!b.ticked().includes(k)) await b.tick(k);
      b.leave.value = leave;
      b.leave.fire("change");
      await p.click(b.add);
    },
  };
  return b;
}

// No square brackets round any word, in every tab; and a name on all that's pressed.
async function plain(p, what) {
  for (const t of p.all(".bs-tabs [data-tab]").map((b) => b.dataset.tab)) {
    await p.tab(t);
    assert.deepEqual(p.all(".bs-tab").filter((s) => !s.hidden).map((s) => s.dataset.tab), [t], what);
    assert.deepEqual(p.all('.bs-tabs [aria-selected="true"]').map((b) => b.dataset.tab), [t], what);
    for (const w of p.words()) {
      assert.ok(!/\[[^\]]*\]/.test(w), `${what} ${t}: ${w}`);
      assert.ok(!/undefined|null|NaN/.test(w), `${what} ${t}: ${w}`);
    }
    for (const n of [...p.all("button"), ...p.all("input"), ...p.all("select")]) {
      if (!p.seen(n) || n.type === "color") continue;
      const by = n.getAttribute("aria-labelledby");
      assert.ok(n.getAttribute("aria-label") || n.textContent.trim() || (by && p.text(by)), `${what} ${t}: a ${n.tag} without a name (${n.id || n.className})`);
    }
    for (const c of p.all('[role="radiogroup"]')) if (p.seen(c)) assert.equal(c.all().filter((b) => b.getAttribute("aria-checked") === "true").length, 1, `${what} ${t}: ${c.getAttribute("aria-label")}`);
    for (const s of p.all(".bs-toggle")) if (p.seen(s)) assert.match(s.getAttribute("aria-pressed") || "", /^(true|false)$/, `${what} ${t}: a switch not set`);
  }
}
const off = (p) => Object.fromEntries(p.all(".bs-line").filter((l) => l.classList.contains("off")).map((l) => [l.querySelector(".name").children[0].textContent, l.querySelector(".why").textContent]));
const names = (p, id) => p.$(id).querySelectorAll(".tp-name").map((n) => n.textContent);

await run({
  async "farming: no brackets and no nameless button, in any state"() {
    for (const [what, view, at] of [
      ["as it is", FARM()],
      ["no gains", FARM({ elapsed_s: null, pinned: [], others: [] })],
      ["no rate", FARM({ show: { time: false, reset: false, gained: false, rate: false } })],
      ["the whole run", FARM({ window_min: 0, per: "minute", all: true })],
      ["in the launcher", FARM(), { inside: true }],
    ]) await plain(await farm(view, {}, at), what);
    const none = await farm(FARM({ elapsed_s: null, pinned: [], others: [] }));
    assert.deepEqual([none.text("fs-run"), none.text("fs-pinned"), none.text("fs-others"), none.text("fs-found")], ["No gains yet", "Nothing is listed. Pick items below.", "Nothing yet.", ""]);
    assert.equal((await farm(FARM({ others: [] }))).text("fs-others"), "Nothing but the items listed.");
    // Not answered: nothing said of it, and all of it once it is.
    const late = await farm(FARM(), { farm_setup: () => Promise.reject("made-up refusal") });
    assert.equal(late.text("fs-run"), "");
    late.answers.farm_setup = () => FARM();
    await late.wait(2100);
    assert.equal(late.text("fs-run"), "1:10:10");
  },

  async "farming: each item's name, what you have of it and what the run brought, and a check for listed"() {
    const p = await farm();
    assert.deepEqual([names(p, "fs-pinned"), names(p, "fs-others")], [["Kina", "Made-up Stone"], ["Made-up Soul", "Made-up Fang"]]);
    const said = (id) => p.$(id).children.map((b) => [b.getAttribute("aria-pressed"), ...b.querySelectorAll(".tp-meta").map((m) => m.textContent), ...b.querySelectorAll(".gk-value").map((v) => v.textContent)]);
    assert.deepEqual(said("fs-pinned"), [["true", "You have 40,210,345", "this run", "+1,284,000"], ["true", "You have 0"]]);
    assert.deepEqual(said("fs-others"), [["false", "You have 302, spent or used 30", "+44"], ["false", "Spent or used 5", "+210"]]);
    assert.ok(p.all(".tp-item").every((b) => b.querySelector(".gk-check")));
    assert.equal(p.$("fs-others").children[0].title, "Always list Made-up Soul\nYou have 302, spent or used 30");
    assert.equal(p.$("fs-pinned").children[1].title, "Made-up Stone is listed · click to hide it\nYou have 0");
    assert.ok(p.$("fs-pinned").querySelectorAll(".tp-name")[1].classList.contains("grade-epic"));
  },

  async "farming: every switch, choice and the reset, each sent as it is"() {
    const view = FARM();
    const p = await farm(view, {
      set_farm_show: ({ part, on }) => void (view.show[part] = on), set_farm_all: ({ on }) => void (view.all = on),
      set_farm_per: ({ per }) => void (view.per = per), set_farm_window: ({ minutes }) => void (view.window_min = minutes),
      farm_reset: () => void (view.elapsed_s = null),
    });
    assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "appearance"), ["farm_setup"], "asks only for what it shows");
    for (const t of p.all(".bs-toggle[data-show]")) {
      await p.click(t);
      assert.deepEqual(p.asked("set_farm_show").at(-1), { part: t.dataset.show, on: false });
      assert.equal(t.getAttribute("aria-pressed"), "false");
      if (t.dataset.show === "rate") {
        assert.deepEqual(off(p), { Per: "Needs the rate shown", "Measured over": "Needs the rate shown" });
        assert.ok(p.$("fs-per").children.every((b) => b.disabled));
        assert.equal(p.$("fs-per").closest(".bs-line").title, "No effect: the widget doesn't show the rate");
      }
      await p.click(t);
      assert.deepEqual(p.asked("set_farm_show").at(-1), { part: t.dataset.show, on: true });
    }
    assert.deepEqual(off(p), {});
    await p.click(p.$("fs-all"));
    assert.deepEqual(p.asked("set_farm_all"), [{ on: true }]);
    await p.click(p.q('#fs-per [data-v="minute"]'));
    assert.deepEqual(p.asked("set_farm_per"), [{ per: "minute" }]);
    for (const b of p.$("fs-window").children) {
      await p.click(b);
      assert.deepEqual(p.asked("set_farm_window").at(-1), { minutes: Number(b.dataset.v) });
      assert.deepEqual(p.$("fs-window").children.filter((x) => x.getAttribute("aria-checked") === "true"), [b]);
    }
    await p.click(p.$("fs-reset"));
    assert.equal(p.asked("farm_reset").length, 1);
    assert.equal(p.text("fs-run"), "No gains yet");
  },

  async "farming: an item listed, hidden, and found by its name"() {
    const view = FARM();
    const pinned = ({ item, on }) => {
      const r = [...view.pinned, ...view.others].find((x) => x.item === item);
      for (const k of ["pinned", "others"]) view[k] = view[k].filter((x) => x !== r);
      view[on ? "pinned" : "others"].push({ ...r, pinned: on });
    };
    const p = await farm(view, { set_farm_pinned: pinned, farm_search: () => [...view.pinned, ...view.others].map(({ item, name, grade, pinned }) => ({ item, name, grade, pinned })) });
    await p.tab("items");
    const first = p.$("fs-others").children[0];
    first.focus();
    await p.click(first);
    assert.deepEqual(p.asked("set_farm_pinned"), [{ item: 3, on: true }]);
    assert.deepEqual(names(p, "fs-pinned"), ["Kina", "Made-up Stone", "Made-up Soul"]);
    assert.ok(p.$("fs-others").contains(p.doc.activeElement), "the keyboard's place is kept");
    await p.click(p.$("fs-pinned").children[0]);
    assert.deepEqual(p.asked("set_farm_pinned").at(-1), { item: 1, on: false });
    // By name: from two letters, once typing rests, and only the last of it.
    const type = async (words) => { p.$("fs-search").value = words; p.$("fs-search").fire("input"); await p.wait(60); };
    await type("m");
    await type("ma");
    await type("mad");
    assert.deepEqual([p.asked("farm_search"), p.text("fs-found")], [[], ""], "nothing said before it's asked");
    await p.wait(150);
    assert.deepEqual(p.asked("farm_search"), [{ query: "mad" }]);
    assert.equal(names(p, "fs-found").length, 4);
    // What's found has no figures: none made up.
    assert.ok(!p.$("fs-found").querySelector(".tp-meta") && !p.$("fs-found").querySelector(".gk-value"));
    const stone = p.$("fs-found").children.find((b) => b.textContent.includes("Made-up Stone"));
    await p.click(stone);
    assert.deepEqual(p.asked("set_farm_pinned").at(-1), { item: 2, on: false });
    assert.equal(p.$("fs-found").children.find((b) => b.textContent.includes("Made-up Stone")).getAttribute("aria-pressed"), "false", "found again, as it is now");
    p.answers.farm_search = [];
    await type("zz");
    await p.wait(150);
    assert.equal(p.text("fs-found"), "No item by that name.");
    const asked = p.asked("farm_search").length;
    await type("z");
    await p.wait(150);
    assert.deepEqual([p.text("fs-found"), p.asked("farm_search").length], ["", asked]);
  },

  async "farming: an answer to what was typed before is let go"() {
    let answer = null;
    const p = await farm(FARM(), { farm_search: ({ query }) => (query === "ma" ? new Promise((r) => (answer = r)) : [item(9, "Made-up Late")]) });
    const box = p.$("fs-search");
    box.value = "ma"; box.fire("input");
    await p.wait(150);
    box.value = "late"; box.fire("input");
    await p.wait(150);
    assert.deepEqual(names(p, "fs-found"), ["Made-up Late"]);
    answer([item(8, "Made-up Early")]);
    await flush();
    assert.deepEqual(names(p, "fs-found"), ["Made-up Late"]);
  },

  async "farming: read again every two seconds while it's seen, and never under a press"() {
    let view = FARM();
    const p = await farm(view, { farm_setup: () => view });
    const row = p.$("fs-others").children[0];
    await p.wait(2000);
    assert.equal(p.asked("farm_setup").length, 2);
    assert.ok(p.$("fs-others").children[0] === row, "nothing new in it: not drawn again");
    await p.doc_("pointerdown", row);
    view = FARM({ elapsed_s: 4212, others: [item(3, "Made-up Soul", { gained: 45 })] });
    await p.wait(2000);
    assert.ok(p.$("fs-others").contains(row), "still the one that's pressed");
    await p.doc_("pointerup", row);
    await p.wait(1);
    assert.equal(p.$("fs-others").querySelector(".gk-value").textContent, "+45");
    const n = p.asked("farm_setup").length;
    p.doc.hidden = true;
    await p.wait(6000);
    assert.equal(p.asked("farm_setup").length, n);
  },

  async "combat text: no brackets and no nameless button, in any area and state"() {
    for (const area of ["dealt", "taken", "healed", "heals"]) for (const [what, more] of [["an arc", {}], ["a list", { motion: "static" }], ["a crit column", { crits: "left", colour: "#123456" }], ["one spot", { motion: "spot", spot_hits: 3, dps: true, tags: true, style: "ember" }], ["pixels, with big hits", { motion: "spot", style: "pixel", lines: 0, leave: "arc-left", big: RULES() }]]) await plain(await text(area, more), `${area}, ${what}`);
    await plain(await text("dealt", { motion: "spot", big: RULES() }, { inside: true }), "in the launcher");
    const p = await text("heals");
    assert.deepEqual(p.calls.filter(([c]) => c !== "appearance"), [["sounds", null], ["combat_text_setup", { area: "heals" }]], "asks only for what it shows");
  },

  async "combat text: what each area says of itself"() {
    const misses = (p) => p.q('[data-toggle="misses"]').closest(".bs-line").hidden;
    for (const [area, who, only, says, none] of [["dealt", "Who you hit", true, /^The damage you and your summons deal\.$/, false], ["taken", "Who hit you", true, /^The damage you take\.$/, false], ["healed", "Who healed you", false, /^The healing you get.*A heal counts what it restored/, true], ["heals", "Who you healed", false, /^The healing you give.*A heal counts what it restored/, true]]) {
      const p = await text(area);
      assert.deepEqual([p.text("cs-who-label"), !p.$("cs-who-note").hidden, misses(p)], [who, only, none], area);
      assert.match(p.text("cs-what"), says);
    }
  },

  async "combat text: every choice, switch and slider, each sent by the app's name for it"() {
    const p = await text("dealt", { motion: "spot" });
    const sent = () => p.asked("set_combat_text").at(-1);
    // One spot's own first: with the others they're still.
    const own = ["spot_hits", "pop", "leave"].map((k) => p.q(`[data-choice="${k}"]`));
    const name = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const value = (c, b) => (["minimum", "spot_hits"].includes(c.dataset.choice) ? Number(b.dataset.v) : b.dataset.v);
    assert.deepEqual(own.map((c) => c.children.length), [5, 9, 8]);
    for (const c of own) for (const b of c.children) {
      await p.click(b);
      assert.deepEqual(sent(), { area: "dealt", change: { [name(c.dataset.choice)]: value(c, b) } });
      assert.deepEqual(c.children.filter((x) => x.getAttribute("aria-checked") === "true"), [b]);
    }
    const dps = p.q('[data-toggle="dps"]');
    await p.click(dps);
    assert.deepEqual([sent().change, dps.getAttribute("aria-pressed")], [{ dps: true }, "true"]);
    await p.click(p.q('[data-choice="pop"] [data-v="punch"]'));
    await p.click(p.q('[data-choice="motion"] [data-v="arc"]'));
    for (const c of p.all(".bs-choice[data-choice]")) for (const b of c.children) {
      if (b.disabled) continue;
      await p.click(b);
      assert.deepEqual(sent(), { area: "dealt", change: { [name(c.dataset.choice)]: value(c, b) } });
      assert.deepEqual(c.children.filter((x) => x.getAttribute("aria-checked") === "true"), [b]);
    }
    await p.click(p.q('[data-choice="motion"] [data-v="arc"]'));
    for (const t of p.all(".bs-toggle")) {
      if (t.disabled) continue;
      const was = t.getAttribute("aria-pressed") === "true";
      await p.click(t);
      assert.deepEqual(sent(), { area: "dealt", change: { [name(t.dataset.toggle)]: !was } });
      assert.equal(t.getAttribute("aria-pressed"), String(!was));
    }
    for (const [key, its, v, said] of [["speed", "speed", 150, "150%"], ["size", "size", 200, "200%"], ["opacity", "opacity", 50, "50%"], ["crit_gap", "critGap", 120, "120 px"]]) {
      await p.slide(p.q(`input[data-key="${key}"]`), v);
      assert.deepEqual(sent(), { area: "dealt", change: { [its]: v } });
      assert.equal(p.q(`.bs-value[data-for="${key}"]`).textContent, said);
    }
  },

  async "combat text: what has no effect as the area is, is still and says why"() {
    const SPOT = Object.fromEntries(["Hits shown", "Appears", "Leaves by", "DPS line"].map((k) => [k, "With one spot only"]));
    assert.deepEqual(off(await text()), { ...SPOT, "Column gap": "Needs a crit column" });
    assert.deepEqual(off(await text("dealt", { motion: "straight" })), { ...SPOT, Bows: "With an arc only", "Column gap": "Needs a crit column" });
    assert.deepEqual(off(await text("dealt", { crits: "right" })), { ...SPOT, Bows: "Away from the crit column" });
    const list = await text("dealt", { motion: "static", crits: "right" });
    assert.deepEqual(off(list), { ...SPOT, Bows: "With an arc only", "Steady speed": "Not for a list", "When busy": "Not for a list" });
    assert.ok(list.q('[data-toggle="steady"]').disabled && list.q('[data-choice="busy"]').children.every((b) => b.disabled));
    assert.equal(list.q('[data-choice="side"]').closest(".bs-line").title, "No effect: the numbers stand in a list");
    // And back: nothing of it left.
    await list.click(list.q('[data-choice="motion"] [data-v="arc"]'));
    await list.click(list.q('[data-choice="crits"] [data-v="inline"]'));
    assert.deepEqual(off(list), { ...SPOT, "Column gap": "Needs a crit column" });
    const side = list.q('[data-choice="side"]').closest(".bs-line");
    assert.ok(side.title === "" && side.querySelector(".why").hidden && !side.querySelector("button").disabled);
    // In one spot: what only numbers that travel have, whatever it's set to.
    const spot = await text("dealt", { motion: "spot", crits: "right" });
    const NOT = Object.fromEntries(["Steady speed", "When busy", "Crits go", "Column gap"].map((k) => [k, "Not with one spot"]));
    assert.deepEqual(off(spot), { Bows: "With an arc only", ...NOT });
    assert.equal(spot.q('[data-choice="crits"]').closest(".bs-line").title, "No effect: the numbers stay in one spot");
    assert.match(spot.text("cs-way"), /^The newest number stands in the middle.*not every hit is seen\.$/);
    // A crit's pop is in how it appears: nothing of it in the two with nothing to make more of.
    for (const [pop, none] of [["fade", true], ["none", true], ["slam", false]]) {
      await spot.click(spot.q(`[data-choice="pop"] [data-v="${pop}"]`));
      assert.equal(off(spot)["Crits pop"], none ? "Not with this way to appear" : undefined, pop);
    }
    await spot.click(spot.q('[data-choice="motion"] [data-v="straight"]'));
    assert.match(spot.text("cs-way"), /^The numbers travel the widget's height\./);
    // Your DPS is of what you deal: no such line in the other areas.
    for (const [area, hidden] of [["dealt", false], ["taken", true], ["healed", true], ["heals", true]]) assert.equal((await text(area, { motion: "spot" })).q('[data-toggle="dps"]').closest(".bs-line").hidden, hidden, area);
  },

  async "combat text: the speed lines are the pixel style's alone, and off at none"() {
    const p = await text();
    await p.tab("style");
    const slider = p.q('input[data-key="lines"]');
    const said = () => p.q('.bs-value[data-for="lines"]').textContent;
    const there = () => p.seen(slider);
    for (const b of p.q('[data-choice="style"]').children) {
      await p.click(b);
      assert.equal(there(), b.dataset.v === "pixel", b.dataset.v);
    }
    // (In every way the numbers move: nothing greys it.)
    for (const motion of ["arc", "straight", "static", "spot"]) assert.ok(!("Speed lines" in off(await text("dealt", { motion, style: "pixel" }))), motion);
    assert.deepEqual([slider.getAttribute("min"), slider.getAttribute("max"), said(), String(slider.value)], ["0", "100", "60%", "60"]);
    for (const [v, words] of [[100, "100%"], [5, "5%"], [0, "Off"]]) {
      await p.slide(slider, v);
      assert.deepEqual([p.asked("set_combat_text").at(-1), said()], [{ area: "dealt", change: { lines: v } }, words]);
    }
    // What they look like: there with the slider, and three to choose from.
    const looks = p.q('[data-choice="line_look"]');
    for (const b of p.q('[data-choice="style"]').children) {
      await p.click(b);
      assert.equal(p.seen(looks), b.dataset.v === "pixel", b.dataset.v);
    }
    const on = () => looks.children.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.v);
    assert.deepEqual([looks.children.map((b) => b.textContent), on()], [["Fine", "Blocky", "Smooth"], ["fine"]]);
    for (const b of [...looks.children].reverse()) {
      await p.click(b);
      assert.deepEqual([p.asked("set_combat_text").at(-1), on()], [{ area: "dealt", change: { lineLook: b.dataset.v } }, [b.dataset.v]]);
    }
    // Only there: another slider's nothing is a figure.
    assert.equal((await text("dealt", { crit_gap: 0 })).q('.bs-value[data-for="crit_gap"]').textContent, "0 px");
  },

  async "combat text: a rule for big hits is put together in the box, and nothing of it sent before it's added"() {
    const b = await bigs(await text("dealt", { motion: "spot" }));
    // As it opens: nothing picked, the list empty, the + greyed and saying what for.
    assert.deepEqual([b.from.value, b.leave.value, b.ticked(), b.lines(), b.p.seen(b.p.$("cs-no-rules"))], ["", "same", [], [], true]);
    assert.equal(b.p.text("cs-no-rules"), "No big hits yet: pick the kinds, an amount and how it leaves, then add it.");
    assert.deepEqual(b.kinds.map((k) => [k.textContent, k.getAttribute("role"), !!k.title]), ["Normal", "Critical", "Perfect", "Double"].map((w) => [w, "checkbox", true]));
    // The ways by the names Leaves by has them, after the others' own.
    const ways = b.p.q('[data-choice="leave"]').children;
    assert.deepEqual(b.leave.children.map((o) => [o.getAttribute("value"), o.textContent]), [["same", "Leaves as the others do"], ...ways.map((w) => [w.dataset.v, w.textContent])]);
    assert.equal(b.add.getAttribute("aria-label"), "Add this rule");
    assert.deepEqual(b.plus(), [false, "Give an amount and tick a kind of hit first"]);
    await b.type("150k");
    assert.deepEqual(b.plus(), [false, "Tick a kind of hit first"]);
    await b.tick("crit");
    assert.deepEqual([b.plus(), b.ticked()], [[true, "Add this rule"], ["crit"]]);
    await b.type("");
    assert.deepEqual(b.plus(), [false, "Give an amount first"]);
    await b.type("0");
    assert.deepEqual(b.plus(), [false, "Give an amount first"]);
    for (const words of ["lots", "k", "1.2.3", "-5", "5b", "1,2,3k", "."]) {
      await b.type(words);
      assert.deepEqual([b.from.getAttribute("aria-invalid"), b.plus()], ["true", [false, "That's no amount: 25000, 25k or 1.2m"]], words);
    }
    // Greyed, it does nothing, by the pointer or by Enter, but the keyboard can come to it.
    await b.p.click(b.add);
    b.from.fire("keydown", { key: "Enter" });
    await flush();
    assert.ok(!b.add.disabled);
    // Unticked again; a kind picked and a way chosen are sent to nobody.
    await b.tick("crit");
    b.leave.value = "up";
    b.leave.fire("change");
    await b.p.wait(5000);
    assert.deepEqual([b.ticked(), b.asked()], [[], []]);
    // Changed elsewhere meanwhile: the list follows, what's in the box stays.
    await b.type("2");
    await b.p.tell("combat-text-setup", TEXT("dealt", { motion: "spot", big: RULES() }));
    assert.deepEqual([b.from.value, b.leave.value, b.lines().length], ["2", "up", 3]);
  },

  async "combat text: the amounts as they're typed, sent and shown"() {
    const b = await bigs(await text("dealt", { motion: "spot" }));
    for (const [words, amount, shown] of [
      ["30000", 30000, "30K"], ["25k", 25000, "25K"], ["1.2m", 1200000, "1.2M"], ["1.25M", 1250000, "1.25M"], [" 12.5 K ", 12500, "12.5K"], ["1,2m", 1200000, "1.2M"], [".5m", 500000, "500K"],
      ["25,000", 25000, "25K"], ["1.200.000", 1200000, "1.2M"], ["25.000", 25000, "25K"], ["1,200k", 1200000, "1.2M"], ["1234567", 1234567, "1,234,567"], ["12345", 12345, "12,345"], ["999", 999, "999"],
      ["900m", 100000000, "100M"], ["7", 7, "7"],
    ]) {
      await b.p.tell("combat-text-setup", TEXT("dealt", { motion: "spot" }));
      await b.type(words);
      b.from.blur();
      assert.equal(b.from.value, shown, `${words}: short once it's left, but whole where short would lose something`);
      await b.tick("normal");
      await b.p.click(b.add);
      assert.deepEqual(b.asked().at(-1), { area: "dealt", change: { big: [{ kinds: ["normal"], from: amount, leave: "same", sound: "none" }] } }, words);
      assert.deepEqual(b.lines(), [`Normal | ${shown} | leaves as the others do`]);
    }
  },

  async "combat text: adding and removing a big hit's rule send the whole list, and the list is what the app answers"() {
    const p = await text("dealt", { motion: "spot" });
    const b = await bigs(p);
    const [first, second, third] = RULES();
    // Ticked in any order, sent in their own; added by the +, and the box is empty for the next.
    await b.put(["perfect", "crit"], "150k", "arc-right");
    assert.deepEqual(b.asked(), [{ area: "dealt", change: { big: [first] } }]);
    assert.deepEqual([b.from.value, b.ticked(), b.plus()[0], p.doc.activeElement === b.from], ["", [], false, true]);
    // By Enter in the amount.
    await b.type("60k");
    await b.tick("normal");
    b.leave.value = "same";
    b.from.fire("keydown", { key: "Enter" });
    await flush();
    assert.deepEqual(b.asked().at(-1).change, { big: [first, second] });
    await b.put(["double"], "1234567", "up");
    assert.deepEqual(b.asked().at(-1).change, { big: [first, second, third] });
    assert.deepEqual(b.lines(), ["Critical + Perfect | 150K | arcs right", "Normal | 60K | leaves as the others do", "Double | 1,234,567 | goes up"]);
    assert.ok(!p.seen(p.$("cs-no-rules")));
    // One that's there already: said so, and nothing sent.
    const n = b.asked().length;
    await b.put(["normal"], "60000", "same");
    assert.deepEqual([b.asked().length, b.said()], [n, "That rule is in the list already."]);
    await b.type("61k");
    assert.equal(b.said(), null, "and no more of it once something's changed");
    await b.tick("normal");
    // Removed: the rest, and the keyboard goes on to the next line's.
    const remove = (i) => p.$("cs-rules").children[i].querySelector(".danger");
    assert.deepEqual([remove(0).title, remove(0).getAttribute("aria-label")], ["Remove this rule", "Remove this rule: Critical + Perfect | 150K | arcs right"]);
    remove(0).focus();
    await p.click(remove(0));
    assert.deepEqual(b.asked().at(-1).change, { big: [second, third] });
    assert.ok(p.doc.activeElement === remove(0));
    // Two at once, before the first is answered: both are gone.
    for (const x of [remove(0), remove(1)]) x.fire("click");
    await flush();
    assert.deepEqual([b.asked().at(-1).change, b.lines(), p.seen(p.$("cs-no-rules"))], [{ big: [] }, [], true]);
    assert.ok(p.doc.activeElement === b.from, "the last one gone, the keyboard's at the box");
    // Refused: the reason said, the list as it was, and what was put together still there.
    p.answers.set_combat_text = () => Promise.reject("a made-up refusal");
    await b.put(["crit"], "5k", "shrink");
    assert.deepEqual([b.said(), b.lines(), b.from.value, b.ticked()], ["A made-up refusal.", [], "5k", ["crit"]]);
    // Reset: none again, and nothing more said.
    await p.click(p.$("cs-reset"));
    assert.equal(b.said(), null);
  },

  async "combat text: eight rules are the most, and every way to leave has its words"() {
    const ways = ["same", "fade", "up", "down", "left", "right", "arc-left", "arc-right"];
    const p = await text("dealt", { motion: "spot", big: ways.map((leave, i) => ({ kinds: ["crit", "perfect", "double"], from: 1000 * (i + 1), leave, sound: "none" })) });
    const b = await bigs(p);
    assert.deepEqual(b.lines().map((l) => l.split(" | ").slice(1)), [["1K", "leaves as the others do"], ["2K", "fades"], ["3K", "goes up"], ["4K", "goes down"], ["5K", "goes left"], ["6K", "goes right"], ["7K", "arcs left"], ["8K", "arcs right"]]);
    assert.match(b.lines()[0], /^Critical \+ Perfect \+ Double \| /);
    await b.put(["crit"], "5k", "shrink");
    assert.deepEqual([b.asked(), b.plus()], [[], [false, "There are 8 rules, the most there can be: remove one first"]]);
    await p.click(p.$("cs-rules").children[0].querySelector(".danger"));
    assert.deepEqual(b.plus(), [true, "Add this rule"], "room again, with what's in the box");
    await p.click(b.add);
    assert.deepEqual([b.lines().length, b.lines().at(-1)], [8, "Critical | 5K | shrinks"]);
    // The app has the same most.
    const rust = readFileSync(new URL("../src/combattext.rs", import.meta.url), "utf8");
    assert.deepEqual([Number(rust.match(/pub const BIG_MOST: usize = (\d+);/)[1]), Number(rust.match(/pub const STAY_MOST: u32 = ([\d_]+);/)[1].replace(/_/g, ""))], [p.own("BIG_MOST"), p.own("STAY_MOST")]);
  },

  async "combat text: a big hit is all of what's picked: normal, which is none of the others, goes by itself"() {
    const b = await bigs(await text("dealt", { motion: "spot" }));
    for (const kind of ["crit", "perfect", "double"]) await b.tick(kind);
    assert.deepEqual(b.ticked(), ["crit", "perfect", "double"], "these go together");
    await b.tick("normal");
    assert.deepEqual(b.ticked(), ["normal"]);
    await b.tick("perfect");
    assert.deepEqual(b.ticked(), ["perfect"]);
    await b.tick("perfect");
    assert.deepEqual(b.ticked(), [], "taking a tick away brings none back");
    // Said on the page, and in each kind's title; never "or", nor "any".
    assert.ok(b.p.words().includes("A hit has to be all of what you pick: Critical and Perfect is one that's both."));
    for (const k of b.kinds.slice(1)) assert.match(k.title, /^The hit has to be .* and all else that's picked here too$/);
    assert.match(b.kinds[0].title, /goes by itself: picking it clears the others/);
    await b.put(["double", "crit"], "90k", "up");
    assert.deepEqual([b.asked().at(-1).change.big[0].kinds, b.lines()], [["crit", "double"], ["Critical + Double | 90K | goes up"]]);
  },

  async "combat text: each rule for big hits has its sound beside what removes it: picked, sent with the whole list, heard"() {
    const p = await text("dealt", { motion: "spot", big: RULES() });
    const row = (i) => p.$("cs-rules").children[i];
    const list = (i) => row(i).querySelector("select");
    const hear = (i) => row(i).querySelector("button[data-hear]");
    // The rule, its sound and the way to hear it, and then the x.
    assert.deepEqual(row(0).children.map((n) => n.className), ["cs-rule", "bs-sound", "gk-btn square danger"]);
    assert.deepEqual(row(0).querySelectorAll("select").map((s) => s.getAttribute("aria-label")), ["The sound of this rule: Critical + Perfect | 150K | arcs right"]);
    // What every list of sounds in the panel offers; none at first.
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(list(i).querySelectorAll("option").map((o) => [o.value, o.textContent]), p.q('select[data-sound="sound_crit"]').querySelectorAll("option").map((o) => [o.value, o.textContent]));
      assert.deepEqual([list(i).value, hear(i).disabled, hear(i).title], ["none", true, "Hear it"]);
    }
    const first = list(1);
    const choose = async (i, v) => { list(i).focus(); list(i).value = v; list(i).fire("change"); await flush(); };
    await choose(1, "builtin:sound-07");
    assert.deepEqual(p.asked("set_combat_text"), [{ area: "dealt", change: { big: RULES(null, "builtin:sound-07") } }]);
    assert.ok(list(1) === first && p.doc.activeElement === first, "the line's as it was, and the keyboard in it");
    assert.deepEqual([first.value, first.title, hear(1).disabled, hear(0).disabled], ["builtin:sound-07", "Sound 7", false, true]);
    // Two soon after each other: both are kept.
    for (const [i, v] of [[0, "chime"], [2, "made-up.wav"]]) { list(i).value = v; list(i).fire("change"); }
    await flush();
    assert.deepEqual(p.asked("set_combat_text").at(-1).change, { big: RULES("chime", "builtin:sound-07", "made-up.wav") });
    // Heard as loud as the area; one that can't be is said so here, in sight of the list.
    p.answers.sound_bytes = [1, 2, 3];
    await p.click(hear(2));
    assert.deepEqual([p.asked("sound_bytes"), p.heard()], [[{ name: "made-up.wav" }], [{ file: [1, 2, 3], loud: 480 }]]);
    p.answers.sound_bytes = () => Promise.reject("gone");
    await p.click(hear(1));
    assert.deepEqual([p.$("cs-big-note").hidden, p.text("cs-big-note"), p.$("cs-sound-note").hidden], [false, "Couldn't play Sound 7.", true]);
    // A rule gone, or there anew: each keeps its own.
    await p.click(row(0).querySelector(".danger"));
    assert.deepEqual([list(0).value, list(1).value], ["builtin:sound-07", "made-up.wav"]);
    // One added is silent, and its list is filled though the keyboard's in the one before it.
    const b = await bigs(p);
    await b.put(["crit"], "5k", "shrink");
    assert.deepEqual([p.asked("set_combat_text").at(-1).change.big[2], list(2).value, list(2).querySelectorAll("option").length], [{ kinds: ["crit"], from: 5000, leave: "shrink", sound: "none" }, "none", 5]);
    list(0).focus();
    await p.tell("combat-text-setup", TEXT("dealt", { motion: "spot", big: RULES("chime") }));
    assert.ok([0, 1, 2].every((i) => list(i).querySelectorAll("option").length === 5) && list(0).value === "chime");
    // Refused: as it was, and why.
    p.answers.set_combat_text = () => Promise.reject("no such sound");
    await choose(0, "made-up.wav");
    assert.deepEqual([list(0).value, p.text("cs-big-note")], ["chime", "No such sound."]);
    // Alert sound off: still, and why under the list.
    p.answers.sounds = SOUNDS({ on: false });
    await p.tell("timer-settings", null);
    assert.ok([0, 1, 2].every((i) => list(i).disabled && hear(i).disabled && /alert sound is off/.test(list(i).title)));
    assert.equal(p.text("cs-big-sounds"), "Alert sound is off in Settings, Alerts: no rule's sound plays.");
  },

  async "combat text: big hits are one spot's, and a heal's only a normal one"() {
    for (const motion of ["arc", "straight", "static"]) assert.ok(!(await bigs(await text("dealt", { motion, big: RULES() }))).there(), motion);
    const p = await text("dealt", { big: RULES() });
    await p.click(p.q('[data-choice="motion"] [data-v="spot"]'));
    assert.ok((await bigs(p)).there());
    for (const [area, words] of [["dealt", ["Normal", "Critical", "Perfect", "Double"]], ["taken", ["Normal", "Critical", "Perfect", "Double"]], ["healed", ["Normal"]], ["heals", ["Normal"]]]) {
      const b = await bigs(await text(area, { motion: "spot" }));
      assert.deepEqual(b.kinds.filter(b.p.seen).map((k) => k.textContent), words, area);
      // (The one there is, is ticked already.)
      assert.deepEqual(b.ticked(), words.length === 1 ? ["normal"] : [], area);
      await b.type("9k");
      if (words.length > 1) await b.tick("normal");
      await b.p.click(b.add);
      assert.deepEqual(b.asked(), [{ area, change: { big: [{ kinds: ["normal"], from: 9000, leave: "same", sound: "none" }] } }]);
      assert.deepEqual(b.ticked(), words.length === 1 ? ["normal"] : [], area);
    }
  },

  async "combat text: a rule's play button has the stage show one hit of it, by its place in the list"() {
    const p = await text("dealt", { motion: "spot", big: RULES() }, { inside: true });
    const told = [];
    p.$("cs-preview").contentWindow = { postMessage: (m) => told.push({ ...m }) };
    const play = () => p.$("cs-rules").querySelectorAll("button").filter((b) => b.title === "Show one above");
    assert.deepEqual(play().map((b) => b.getAttribute("aria-label").split(": ")[1]), (await bigs(p)).lines());
    for (const b of play()) await p.click(b);
    assert.deepEqual(told, [0, 1, 2].map((rule) => ({ type: "gc-sample-big", rule })));
    assert.equal(p.asked("set_combat_text").length, 0, "only looked at: nothing's saved");
    // Beside the area on the overlay there's no stage, and so nothing to play it on.
    const over = await text("dealt", { motion: "spot", big: RULES() });
    assert.deepEqual(over.$("cs-rules").querySelectorAll("button").map((b) => b.title), ["Hear it", "Remove this rule", "Hear it", "Remove this rule", "Hear it", "Remove this rule"]);
  },

  async "combat text: the seconds a big hit goes over"() {
    const p = await text("dealt", { motion: "spot" });
    const box = p.q('input[data-key="stay_s"]');
    const line = box.closest(".bs-line");
    assert.deepEqual([line.querySelector(".name").children[0].textContent, line.querySelector("label").children[0].textContent, box.value], ["Seconds", "over", "4"]);
    // Done with Enter (or by going elsewhere, which is the same to the field).
    const type = async (words) => {
      box.focus();
      box.value = words;
      box.fire("input");
      await p.wait(5000);
      const bad = box.getAttribute("aria-invalid") === "true";
      const n = p.asked("set_combat_text").length;
      box.fire("keydown", { key: "Enter" });
      await flush();
      assert.ok(p.doc.activeElement !== box && box.getAttribute("aria-invalid") === null);
      return { bad, sent: p.asked("set_combat_text").slice(n), shown: box.value };
    };
    for (const [words, v, shown] of [["7", 7, "7"], ["12 s", 12, "12"], ["3.6s", 4, "4"]]) assert.deepEqual(await type(words), { bad: false, sent: [{ area: "dealt", change: { stayS: v } }], shown }, words);
    for (const words of ["", "soon", "-3"]) assert.deepEqual(await type(words), { bad: true, sent: [], shown: "4" }, words);
    assert.equal(p.asked("set_combat_text").length, 3, "half typed, nothing's sent");
    // The app holds it between 2 and 15: what it kept is what's shown.
    p.answers.set_combat_text = () => TEXT("dealt", { motion: "spot", stay_s: 15 });
    assert.equal((await type("99")).shown, "15");
    // One refused: as it was.
    p.answers.set_combat_text = () => Promise.reject("made-up refusal");
    assert.equal((await type("9")).shown, "15");
  },

  async "combat text: a sound for each kind of hit, silent at first, picked, sent and heard"() {
    const p = await text();
    assert.deepEqual(p.all(".bs-tabs [data-tab]").map((b) => b.textContent), ["Motion", "Style", "Text", "Filter", "Sound"]);
    await p.tab("sound");
    const lists = p.all("select[data-sound]");
    assert.deepEqual(lists.map((s) => s.dataset.sound), KINDS);
    const hear = (k) => p.q(`button[data-hear="${k}"]`);
    for (const s of lists) {
      assert.ok(p.seen(s) && !s.disabled);
      assert.deepEqual(s.querySelectorAll("option").map((o) => [o.value, o.textContent]), [["none", "None"], ["chime", "Chime"], ["builtin:sound-03", "Sound 3"], ["builtin:sound-07", "Sound 7"], ["made-up.wav", "made-up.wav"]]);
      assert.deepEqual([s.value, s.title, hear(s.dataset.sound).disabled], ["none", "None", true], "none at first, and nothing to hear");
      assert.match(s.closest(".bs-line").querySelector(".name").title, /^Plays for /);
    }
    assert.ok(p.$("cs-sound-off").hidden && p.$("cs-sound-note").hidden);
    assert.equal(p.asked("set_combat_text").length, 0);
    const its = ["soundCrit", "soundPerfect", "soundDouble", "soundBack"];
    for (const [i, s] of lists.entries()) {
      s.focus();
      s.value = "builtin:sound-03";
      s.fire("change");
      await flush();
      assert.deepEqual(p.asked("set_combat_text").at(-1), { area: "dealt", change: { [its[i]]: "builtin:sound-03" } });
      assert.deepEqual([s.value, s.title, hear(s.dataset.sound).disabled], ["builtin:sound-03", "Sound 3", false]);
      assert.equal(p.asked("set_combat_text").length, i + 1, "one change, and the others as they were");
    }
    // Heard: its bytes asked for by its name; one that can't be played is said so, until the next.
    await p.click(hear("sound_crit"));
    assert.deepEqual(p.asked("sound_bytes"), [{ name: "builtin:sound-03" }]);
    assert.ok(!p.$("cs-sound-note").hidden);
    assert.equal(p.text("cs-sound-note"), "Couldn't play Sound 3.");
    const crit = p.q('select[data-sound="sound_crit"]');
    crit.value = "chime";
    crit.fire("change");
    await flush();
    assert.ok(p.$("cs-sound-note").hidden);
    await p.click(hear("sound_crit"));
    assert.equal(p.asked("sound_bytes").length, 1, "the chime is no file");
    // The chime the overlay plays for it (combattext.js says "gained"), at the volume that's set.
    const chimed = (loud) => p.own("CHIMES.gained").map((note) => ({ note, loud }));
    assert.match(read("combattext.js"), /type: "gc-sound",[^}]*chime: "gained"/);
    assert.deepEqual(p.heard(), chimed(150), "0.25 at the most, at 60%");
    // And a sound that's there: itself, as loud.
    p.answers.sound_bytes = [1, 2, 3];
    await p.click(hear("sound_back"));
    assert.deepEqual([p.heard(), p.$("cs-sound-note").hidden], [[{ file: [1, 2, 3], loud: 480 }], true], "0.8 at the most, at 60%");
    // The volume changed elsewhere: that loud from then on.
    p.answers.sounds = SOUNDS({ volume: 20 });
    await p.tell("sounds-changed", null);
    await p.click(hear("sound_back"));
    await p.click(hear("sound_crit"));
    assert.deepEqual(p.heard(), [{ file: [1, 2, 3], loud: 160 }, ...chimed(50)]);
    // One the app won't take (its file's gone): as it was, though the list still has the keyboard.
    p.answers.set_combat_text = () => Promise.reject("made-up refusal");
    crit.focus();
    crit.value = "made-up.wav";
    crit.fire("change");
    await flush();
    assert.deepEqual([crit.value, crit.title], ["chime", "Chime"]);
  },

  async "combat text: the sounds there are are followed, and with alert sound off they're still"() {
    const p = await text("dealt", { sound_double: "made-up.wav" });
    await p.tab("sound");
    const list = (k) => p.q(`select[data-sound="${k}"]`);
    const names = (k) => list(k).querySelectorAll("option").map((o) => o.textContent);
    assert.equal(list("sound_double").value, "made-up.wav");
    // Added elsewhere: there in every list but one that may be open, which has it after.
    list("sound_crit").focus();
    p.answers.sounds = SOUNDS({ files: [{ name: "another.wav", uses: 0 }, { name: "made-up.wav", uses: 1 }] });
    await p.tell("sounds-changed", null);
    assert.deepEqual([names("sound_back").includes("another.wav"), names("sound_crit").includes("another.wav")], [true, false]);
    list("sound_crit").blur();
    assert.deepEqual(names("sound_crit"), names("sound_back"), "once it's left");
    // The panel's window left for the launcher's settings: the list last used keeps its place,
    // but can't be open. What's added, deleted or set meanwhile is there on coming back.
    list("sound_crit").focus();
    p.doc.focused = false;
    list("sound_crit").fire("blur");
    p.answers.sounds = SOUNDS({ files: [{ name: "third.wav", uses: 1 }] });
    await p.tell("sounds-changed", null);
    await p.tell("combat-text-setup", TEXT("dealt", { sound_crit: "third.wav" }));
    assert.ok(p.doc.activeElement === list("sound_crit"));
    assert.deepEqual([names("sound_crit").slice(-1), list("sound_crit").value, list("sound_crit").title], [["third.wav"], "third.wav", "third.wav"]);
    assert.ok(!names("sound_crit").includes("another.wav"), "deleted: not offered");
    p.doc.focused = true;
    list("sound_crit").blur();
    p.answers.sounds = SOUNDS();
    await p.tell("sounds-changed", null);
    await p.tell("combat-text-setup", TEXT("dealt", { sound_double: "made-up.wav" }));
    // Alert sound off, and on again: that's told as the timers' settings.
    p.answers.sounds = SOUNDS({ on: false });
    await p.tell("timer-settings", null);
    assert.ok(!p.$("cs-sound-off").hidden);
    assert.equal(p.text("cs-sound-off"), "Alert sound is off in Settings, Alerts: nothing sounds.");
    const volume = p.q("input[data-volume]");
    assert.ok([volume, ...p.all("select[data-sound]"), ...p.all("button[data-hear]")].every((c) => c.disabled));
    for (const c of [volume, list("sound_double")]) assert.equal(c.title, "No effect: alert sound is off in Settings, Alerts");
    p.answers.sounds = SOUNDS();
    await p.tell("timer-settings", null);
    assert.ok(p.$("cs-sound-off").hidden && p.all("select[data-sound]").every((s) => !s.disabled));
    assert.ok(!volume.disabled && !volume.title);
    assert.deepEqual(p.all("button[data-hear]").filter((b) => !b.disabled).map((b) => b.dataset.hear), ["sound_double"]);
    // No answer about sounds: the rest of the panel is there all the same.
    const none = await text("dealt", { size: 130 });
    none.answers.sounds = () => Promise.reject("made-up refusal");
    await none.tell("sounds-changed", null);
    assert.equal(none.q('.bs-value[data-for="size"]').textContent, "130%");
  },

  async "combat text: each area's own volume, over its sounds: heard at once, saved a moment after"() {
    for (const [area, widget] of [["dealt", "combat-text"], ["taken", "combat-text-taken"], ["healed", "combat-text-healed"], ["heals", "combat-text-heals"]]) {
      const p = await text(area, { motion: "spot", big: RULES(null, "made-up.wav") });
      await p.tab("sound");
      const row = p.all("section[data-tab='sound'] .bs-line").filter(p.seen)[0];
      const slider = row.querySelector("input[data-volume]");
      const said = row.querySelector(".bs-value");
      assert.equal(p.all("[data-volume]").length, 1, area);
      assert.deepEqual([slider.dataset.volume, said.dataset.volumeFor], [widget, widget], "the first row of the tab");
      assert.deepEqual([slider.value, said.textContent], ["100", "100%"], "all of the main volume, unless it's set");
      p.answers.sound_bytes = [1, 2, 3];
      // (A rule's, which every area has; it's said by the rules, under Motion.)
      const hear = p.q('button[data-hear="big-1"]');
      const loud = async () => { await p.click(hear); return p.heard().map((h) => h.loud); };
      assert.deepEqual(await loud(), [480], "0.8 at the most, at 60%");
      // Moved: said and heard at once, and saved for the area's widget alone, once.
      await p.slide(slider, 80);
      await p.slide(slider, 50);
      assert.deepEqual([said.textContent, p.asked("set_widget_volume")], ["50%", []]);
      assert.deepEqual(await loud(), [240]);
      await p.wait(150);
      assert.deepEqual(p.asked("set_widget_volume"), [{ widget, volume: 50 }]);
      assert.equal(p.asked("set_combat_text").length, 0, "none of the area's own setup");
      // At 0 nothing sounds, and it's said why; till it's moved.
      await p.slide(slider, 0);
      assert.equal(said.textContent, "Muted");
      assert.deepEqual(await loud(), []);
      assert.deepEqual([p.$("cs-big-note").hidden, p.text("cs-big-note")], [false, "This widget is muted: its volume is at 0."]);
      await p.slide(slider, 5);
      assert.ok(p.$("cs-big-note").hidden);
      slider.fire("change");
      await flush();
      assert.deepEqual(p.asked("set_widget_volume").at(-1), { widget, volume: 5 }, "let go: saved at once");
      // Set elsewhere (the launcher's Settings): followed, though not while it's in hand.
      p.answers.sounds = SOUNDS({ volumes: { [widget]: 25, "market-pins": 0 } });
      await p.tell("sounds-changed", null);
      assert.deepEqual([slider.value, said.textContent], ["5", "5%"]);
      slider.blur();
      assert.deepEqual([slider.value, said.textContent], ["25", "25%"], "once it's left");
      assert.deepEqual(await loud(), [120]);
      p.answers.sounds = SOUNDS({ volume: 100, volumes: { [widget === "combat-text" ? "combat-text-taken" : "combat-text"]: 10 } });
      await p.tell("sounds-changed", null);
      assert.deepEqual([slider.value, await loud()], ["100", [800]], "another area's isn't this one's");
    }
  },

  async "combat text: the Sound tab has the kinds' sounds alone, and says where the big hits' are"() {
    const where = "Big hits have their own sounds, set on each rule under Motion, Big hits.";
    for (const area of ["dealt", "taken", "healed", "heals"]) for (const motion of ["spot", "arc", "straight", "static"]) {
      const p = await text(area, { motion, big: RULES("chime") });
      await p.tab("sound");
      assert.equal(p.text("cs-big-which"), motion === "spot" ? where : `${where} The list is there with One spot picked; its sounds play with any way to move.`, `${area}, ${motion}`);
      assert.deepEqual(p.all("section[data-tab='sound'] select").filter(p.seen).map((s) => s.dataset.sound), area.startsWith("heal") ? [] : KINDS, area);
      assert.deepEqual(p.all("section[data-tab='sound'] input").map((i) => i.type), ["range"], `${area}: the volume alone`);
    }
  },


  async "combat text: why a rule wasn't added is said just under the box, over the list, and brought into sight"() {
    const p = await text("dealt", { motion: "spot", big: RULES() });
    const b = await bigs(p);
    const kids = p.$("cs-bigs").children;
    const place = (id) => kids.indexOf(p.$(id));
    assert.ok(place("cs-big-note") === kids.indexOf(p.q(".cs-build")) + 1 && place("cs-big-note") < place("cs-rules"));
    // Below the page's edge by 90 px: it goes on by that.
    p.$("bs").getBoundingClientRect = () => ({ top: 0, bottom: 600 });
    p.$("cs-big-note").getBoundingClientRect = () => ({ top: 654, bottom: 690 });
    p.$("bs").scrollTop = 200;
    await b.put(["double"], "1234567", "up");
    assert.equal(b.said(), "That rule is in the list already.");
    assert.equal(p.$("bs").scrollTop, 290);
    // The whole of a rule can be read: its line isn't cut.
    assert.ok(!p.$("cs-rules").querySelector(".gk-cut"));
    assert.doesNotMatch(read("combattextsettings.css").match(/\.cs-words \{[^}]*\}/)[0], /nowrap|ellipsis|hidden/);
  },

  async "combat text: a heal is only ever a normal one: its areas have no kinds' sounds, and a rule's all the same"() {
    for (const area of ["dealt", "taken", "healed", "heals"]) {
      const p = await text(area, { motion: "spot", big: RULES() });
      const files = "Add sound files in Settings, Alerts";
      assert.deepEqual([p.all("select[data-sound]").filter(p.seen).length, p.words().filter((w) => w === files).length], [3, 1], `${area}: a rule's`);
      await p.tab("sound");
      const heal = area.startsWith("heal");
      assert.deepEqual(p.all(".gk-label").filter(p.seen).map((h) => h.textContent), heal ? [] : ["Kinds of hit"], area);
      const words = p.words();
      assert.equal(words.filter((w) => w === files).length, heal ? 0 : 1, area);
      assert.equal(words.some((w) => /^A hit plays one sound: a big hit's first, then perfect, double, critical, back attack\./.test(w)), !heal, area);
      assert.ok(words.some((w) => /within a fifth of a second/.test(w)), area);
    }
  },

  async "combat text: the styles' tiles are the numbers' own sheets', in the area's colours or yours"() {
    const p = await text("taken", { colour: "#112233", crit_colour: null });
    await p.tab("style");
    const tiles = p.q('[data-choice="style"]').children;
    assert.deepEqual(tiles.map((b) => [b.dataset.v, b.querySelector(".gk-cut").textContent]), [["plain", "Plain"], ["outline", "Outline"], ["ember", "Ember"], ["heavy", "Heavy"], ["slab", "Slab"], ["serif", "Serif"], ["console", "Console"], ["neon", "Neon"], ["pixel", "Pixel"]]);
    for (const b of tiles) {
      const ct = b.querySelector(".ct");
      assert.deepEqual([ct.dataset.style, ct.dataset.area, ct.props["--ct-colour"], ct.props["--ct-crit"]], [b.dataset.v, "taken", "#112233", ""]);
      for (const n of ct.querySelectorAll(".ct-num")) {
        assert.equal(n.dataset.n, n.textContent, "the shades are over the same digits");
        // (The pixel style's are the page's own drawing, one each however often it's drawn.)
        assert.equal(n.querySelectorAll(".ct-fig").length, b.dataset.v === "pixel" ? 1 : 0, b.dataset.v);
      }
    }
    const box = p.q('[data-choice="style"]');
    assert.ok(!box.classList.contains("tagged"));
    await p.click(p.q('[data-toggle="tags"]'));
    assert.ok(box.classList.contains("tagged"), "with the tags as they show");
    // The first in the overlay's font, which this page doesn't have; a name that's no font's isn't let in.
    await p.tell("appearance", { font: "Made Up Sans", class_palette: {} });
    assert.match(box.props["--overlay-font"], /^"Made Up Sans", "Cascadia Mono"/);
    // (The launcher's pair has its figures in the second.)
    await p.tell("appearance", { font: "Launcher", class_palette: {} });
    assert.match(box.props["--overlay-font"], /^"JetBrains Mono", "Cascadia Mono"/);
    await p.tell("appearance", { font: 'x"; color: red', class_palette: {} });
    assert.match(box.props["--overlay-font"], /^"Cascadia Mono"/);
  },

  async "combat text: the stage with the samples is the launcher's alone, and stands still while it can't be seen"() {
    const over = await text();
    assert.ok(over.$("cs-stage").hidden && !over.$("cs-preview").src, "on the overlay the area itself is beside the panel");
    const p = await text("healed", {}, { inside: true });
    assert.ok(!p.$("cs-stage").hidden);
    const frame = p.$("cs-preview");
    assert.equal(frame.src, "combattext.html?area=healed&bleed=120&preview=1");
    const told = [];
    frame.contentWindow = { postMessage: (m) => told.push({ ...m }) };
    frame.fire("load");
    p.doc.hidden = true;
    await p.doc_("visibilitychange", null);
    p.doc.hidden = false;
    await p.doc_("visibilitychange", null);
    assert.deepEqual(told, [true, false, true].map((on) => ({ type: "gc-editing", on })));
    const calls = p.calls.length;
    for (const b of p.all(".cs-grounds button")) {
      await p.click(b);
      assert.equal(p.$("cs-stage").dataset.ground, b.dataset.ground);
      assert.deepEqual(p.all('.cs-grounds [aria-checked="true"]'), [b]);
    }
    assert.equal(p.calls.length, calls, "only looked at: nothing's saved");
  },

  async "combat text: the stage has room for all of a number's way, and shows it at its own size where it can"() {
    // (As large as it is in the launcher at its least size, which is the size it opens at.)
    const [w, h] = [480, 334];
    const laid = async (more, area = "dealt") => {
      const p = await text(area, more, { inside: true });
      Object.assign(p.$("cs-stage"), { clientWidth: w, clientHeight: h });
      await p.tell("combat-text-setup", TEXT(area, more));
      const { "--wide": wide, "--tall": tall, "--fit": fit } = p.$("cs-preview").props;
      return { wide: parseFloat(wide), tall: parseFloat(tall), fit: Number(fit), bleed: Number(p.$("cs-preview").src.match(/bleed=(\d+)/)[1]) };
    };
    assert.deepEqual(await laid({ motion: "spot" }), { wide: w, tall: h, fit: 1, bleed: 120 }, "in one spot: what the stage shows, and nothing past it");
    for (const motion of ["arc", "straight", "static"]) assert.deepEqual(await laid({ motion, size: 300 }), { wide: w, tall: h + 220, fit: 1, bleed: 120 }, "elsewhere: the box as high as the stage");
    // How far the numbers go, by the area's own page: no further than's reckoned with.
    const page = read("combattext.js");
    const drifts = [...page.matchAll(/drift\((-?[\d.]+), (-?[\d.]+)\)/g)].map((m) => m.slice(1).map((n) => Math.abs(Number(n))));
    const tossed = Number(page.match(/const TOSS_ACROSS = ([\d.]+);/)[1]);
    assert.equal(drifts.length, 4);
    assert.deepEqual([Math.max(...drifts.map(([x]) => x), tossed), Math.max(...drifts.map(([, y]) => y))], (await text()).own("REACH"));
    // However large, wide or many they are: smaller, till a critical hit and its way are on it.
    for (const style of ["plain", "pixel"]) for (const size of [50, 100, 200, 300]) for (const align of ["left", "center", "right"]) for (const more of [{}, { name: true, who: true, short: false }, { spot_hits: 5, tags: true, dps: true }]) {
      const got = await laid({ motion: "spot", style, size, align, ...more, leave: "arc-left" });
      const row = (size / 100) * (style === "pixel" ? 38 : 27);
      const what = `${style} ${size} ${align} ${JSON.stringify(more)}`;
      assert.ok(Math.abs(got.wide * got.fit - w) < 2 && Math.abs(got.tall * got.fit - h) < 2, `${what}: as large as the stage`);
      assert.ok(got.tall > 2 * got.bleed && got.wide > 2 * got.bleed, `${what}: there's a box in it`);
      // (From the middle, or from the box's edge, where it's lined up.)
      const beside = align === "center" ? got.wide / 2 - 2.5 * row : got.bleed;
      assert.ok(beside >= 3.2 * row, `${what}: to a side`);
      assert.ok(got.tall / 2 >= (2.4 + 0.7 + (more.spot_hits ? 5 : 0)) * row, `${what}: up and down`);
      // With rules for big hits it's no smaller for more than the row these need; and where the
      // numbers go nowhere, as at first, larger.
      const ruled = await laid({ motion: "spot", style, size, align, ...more, leave: "arc-left", big: RULES() });
      assert.ok(ruled.fit >= 0.99 * got.fit, `${what}: ${ruled.fit} with rules, ${got.fit} without`);
      const stands = await laid({ motion: "spot", style, size, align, ...more, leave: "fade" });
      assert.ok(stands.fit >= got.fit, what);
    }
    // At the usual size, whatever the rules and with the skill's name: its own size, or near it.
    for (const style of ["plain", "ember", "pixel"]) for (const align of ["left", "center", "right"]) for (const more of [{}, { name: true }, { size: 150 }]) {
      const got = await laid({ motion: "spot", style, align, big: RULES(), leave: "fade", ...more });
      assert.ok(got.fit >= (more.name || more.size ? 0.7 : 0.95), `${style} ${align} ${JSON.stringify(more)}: ${got.fit}`);
    }
  },

  async "combat text: a colour of the area's own, a named one, one of yours; and the reset"() {
    const p = await text();
    await p.tab("text");
    const box = (f) => p.q(`[data-colour="${f}"]`);
    const picked = (f) => box(f).children.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.title);
    const sent = () => p.asked("set_combat_text").at(-1).change;
    assert.deepEqual([picked("colour"), picked("crit_colour")], [["The area's own colour"], ["Gold"]]);
    assert.equal(box("colour").dataset.arrows, "go", "the arrows don't pick: the last opens a picker");
    const red = box("colour").children.find((b) => b.title === "Red");
    red.focus();
    await p.click(red);
    assert.deepEqual([sent(), picked("colour")], [{ colour: "#ff7a70" }, ["Red"]]);
    assert.ok(p.doc.activeElement.title === "Red" && box("colour").contains(p.doc.activeElement), "the keyboard's place is kept");
    await p.click(box("crit_colour").querySelector(".gk-chip"));
    assert.deepEqual([sent(), picked("crit_colour")], [{ critColour: "" }, ["The area's own colour"]]);
    const input = box("colour").querySelector("input");
    await p.click(box("colour").querySelector(".own"));
    assert.equal(input.pickers, 1);
    // A picker that's open isn't closed by another change.
    await p.click(p.q('[data-toggle="icon"]'));
    assert.ok(box("colour").querySelector("input") === input);
    input.value = "#123456";
    input.fire("change");
    await flush();
    assert.deepEqual([sent(), picked("colour")], [{ colour: "#123456" }, ["#123456 · click to pick another"]]);
    assert.equal(box("colour").querySelector(".own").props["--swatch"], "#123456");
    await p.click(p.$("cs-reset"));
    assert.deepEqual(p.asked("reset_combat_text"), [{ area: "dealt" }]);
    assert.deepEqual([p.q('.bs-value[data-for="size"]').textContent, picked("colour")], ["150%", ["The area's own colour"]]);
  },

  async "combat text: changed elsewhere, it follows; not another area's, and not under a drag"() {
    const p = await text();
    const said = (k) => p.q(`.bs-value[data-for="${k}"]`).textContent;
    await p.tell("combat-text-setup", TEXT("taken", { size: 300 }));
    assert.equal(said("size"), "100%");
    await p.tell("combat-text-setup", TEXT("dealt", { size: 120 }));
    assert.deepEqual([said("size"), String(p.q('input[data-key="size"]').value)], ["120%", "120"]);
    const size = p.q('input[data-key="size"]');
    size.focus();
    size.value = "250";
    await p.tell("combat-text-setup", TEXT("dealt", { size: 240 }));
    assert.equal(size.value, "250", "not pulled back while it's dragged");
    // One refused: as it was.
    p.answers.set_combat_text = () => Promise.reject("made-up refusal");
    await p.click(p.q('[data-toggle="icon"]'));
    assert.equal(p.q('[data-toggle="icon"]').getAttribute("aria-pressed"), "true");
  },

  "no function of a page's own takes the place of one it shares its window with"() {
    // (They're all plain scripts in one window: the later of two by one name is what both call.)
    const functions = (f) => [...read(f).matchAll(/^(?:async )?function (\w+)/gm)].map((m) => m[1]);
    for (const page of ["farmsettings", "combattextsettings"]) {
      const shared = [...read(`${page}.html`).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((f) => f !== `${page}.js`);
      assert.ok(shared.includes("theme.js") && shared.length > 3);
      const theirs = shared.flatMap(functions);
      assert.deepEqual(functions(`${page}.js`).filter((name) => theirs.includes(name)), [], page);
    }
  },

  "each row is the kit's, with a name"() {
    for (const [f, most] of [["farmsettings.html", 7], ["combattextsettings.html", 22]]) {
      const html = read(f);
      const lines = [...html.matchAll(/<div class="(bs-line[^"]*)"[^>]*>(.{0,30})/g)];
      assert.ok(lines.length > most, `${f}: ${lines.length}`);
      for (const [all, cls, then] of lines) assert.ok(/\bgk-row\b/.test(cls) && then.startsWith('<span class="name"'), `${f}: ${all}`);
      for (const [all] of html.matchAll(/<(?:span|button)[^>]*class="bs-(?:choice|toggle|value|swatches)[^>]*>/g)) assert.match(all, /gk-(seg|switch|value|swatches|tiles)/, f);
      for (const [all] of html.matchAll(/<input type="range"[^>]*>/g)) assert.match(all, /class="gk-slider"/, f);
      assert.ok(!/ style="|<style/.test(html), f);
    }
  },
});
