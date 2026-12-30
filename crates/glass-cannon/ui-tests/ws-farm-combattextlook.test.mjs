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
const TEXT = (area = "dealt", more = {}) => ({ area, motion: "arc", direction: "up", side: "right", align: "center", crits: "inline", crit_gap: 60, busy: "column", steady: true, size: 100, speed: 100, opacity: 90, icon: true, name: false, short: true, merge: true, ticks: true, misses: true, crit_pop: true, minimum: 1000, who: false, colour: null, crit_colour: "#ffd76a", style: "plain", tags: false, spot_hits: 1, pop: "punch", dps: false, ...more });

async function open(page, answers, { inside = false, hidden = false, search = "" } = {}) {
  const doc = { on: {}, hidden, activeElement: null };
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
  const p = { doc, $: doc.getElementById, calls: [], answers };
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
  }, { search: `?area=${area}`, ...at });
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
    for (const n of [...p.all("button"), ...p.all("input")]) {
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
    for (const area of ["dealt", "taken", "healed", "heals"]) for (const [what, more] of [["an arc", {}], ["a list", { motion: "static" }], ["a crit column", { crits: "left", colour: "#123456" }], ["one spot", { motion: "spot", spot_hits: 3, dps: true, tags: true, style: "ember" }]]) await plain(await text(area, more), `${area}, ${what}`);
    await plain(await text("dealt", {}, { inside: true }), "in the launcher");
    const p = await text("heals");
    assert.deepEqual(p.calls.filter(([c]) => c !== "appearance"), [["combat_text_setup", { area: "heals" }]], "asks only for what it shows");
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
    const own = ["spot_hits", "pop"].map((k) => p.q(`[data-choice="${k}"]`));
    const name = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const value = (c, b) => (["minimum", "spot_hits"].includes(c.dataset.choice) ? Number(b.dataset.v) : b.dataset.v);
    assert.deepEqual(own.map((c) => c.children.length), [5, 9]);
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
    const SPOT = Object.fromEntries(["Hits shown", "Appears", "DPS line"].map((k) => [k, "With one spot only"]));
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

  async "combat text: the styles' tiles are the numbers' own sheets', in the area's colours or yours"() {
    const p = await text("taken", { colour: "#112233", crit_colour: null });
    await p.tab("style");
    const tiles = p.q('[data-choice="style"]').children;
    assert.deepEqual(tiles.map((b) => [b.dataset.v, b.querySelector(".gk-cut").textContent]), [["plain", "Plain"], ["outline", "Outline"], ["ember", "Ember"], ["heavy", "Heavy"], ["slab", "Slab"], ["serif", "Serif"], ["console", "Console"], ["neon", "Neon"]]);
    for (const b of tiles) {
      const ct = b.querySelector(".ct");
      assert.deepEqual([ct.dataset.style, ct.dataset.area, ct.props["--ct-colour"], ct.props["--ct-crit"]], [b.dataset.v, "taken", "#112233", ""]);
      for (const n of ct.querySelectorAll(".ct-num")) assert.equal(n.dataset.n, n.textContent, "the shades are over the same digits");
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

  "each row is the kit's, with a name"() {
    for (const [f, most] of [["farmsettings.html", 7], ["combattextsettings.html", 19]]) {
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
