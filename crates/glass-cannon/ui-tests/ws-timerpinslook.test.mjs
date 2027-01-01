// The timer pins' own settings, whole (ui/timerpinsettings.html with its scripts, theme.js,
// panel.js, pagekit.js, schedule.js and timericons.js), around a stand-in for the app: what
// they draw and say in every state, and what a click and a slider send.
// node crates/glass-cannon/ui-tests/ws-timerpinslook.test.mjs (exits non-zero on a failure).
// Made-up bosses only.
//
// What it holds them to: no word in square brackets, in no state; a name on all that's
// pressed; a pin and its bell sent as they are; what has no effect as things are is still and
// says why; the look sent whole, a slider once; an answer asked for before a change doesn't
// undo it; nothing asked while the page can't be seen; and a list read again doesn't take a
// press or the keyboard's place away.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const HTML = read("timerpinsettings.html");

class PageNode extends Node {
  get nodeType() { return 1; }
  hasAttribute(k) { return k in this.attrs; }
  get type() { return this.attrs.type || ""; }
  set type(v) { this.attrs.type = String(v); }
  append(...kids) {
    for (const k of kids) if (typeof k !== "string" && k.parentElement) k.parentElement.kids = k.parentElement.kids.filter((x) => x !== k);
    super.append(...kids);
  }
  // (The stand-in's selectors know double quotes.)
  querySelectorAll(s) { return super.querySelectorAll(s.replace(/'/g, '"')); }
  removeEventListener() {}
  getClientRects() { return []; }
}

const LOOK = { layout: "icons", icon_size: 40, columns: 6, names: true, sort: "time", train: true, train_min: 30, within_min: 120 };
const VIEW = (look = {}, pins = ["spacetime-rift", "boss:11"]) => ({ pins, look: { ...LOOK, ...look }, world_events: [], invasion_watch: false });
const SETTINGS = { region: "as", alerts: ["shugo-festival"], alert_lead_min: 5, favourites: [], favourites_only: false, alert_sound: true };
const BOSSES = [
  { id: 12, map: 2, name: "Second Made-up Boss", level: 52, place: null, map_name: "Made-up Peak" },
  { id: 11, map: 1, name: "Made-up Boss", level: 45, place: "Northern ford", map_name: "Made-up Marsh" },
  { id: 13, map: 3, name: null, level: null, place: null, map_name: null },
];

async function open({ view = VIEW(), settings = SETTINGS, bosses = BOSSES, inside = false, ...more } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(HTML, doc, PageNode);
  root.className = `${HTML.match(/<html[^>]* class="([^"]*)"/)[1]}${inside ? " in-shell" : ""}`;
  Object.assign(root.style, { removeProperty() {} });
  const body = new PageNode("body", doc);
  body.dataset.panel = "timer-pins-settings";
  Object.assign(doc, {
    documentElement: root, body, fonts: { ready: Promise.resolve() },
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new PageNode(tag, doc),
    createElementNS: (_, tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
    removeEventListener() {},
  });
  const answers = { timer_pins: view, timer_settings: settings, field_bosses: bosses, set_pins_look: ({ look }) => look, ...more };
  const p = { doc, $: doc.getElementById, calls: [], polls: [], answers };
  let now = 1e6, made = 0;
  let timers = [];
  const heard = {};
  const context = {
    console, document: doc, queueMicrotask, structuredClone, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    location: { search: "", pathname: "/timerpinsettings.html" },
    setInterval: (fn) => p.polls.push(fn), clearInterval() {},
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
  for (const [, f] of HTML.matchAll(/<script src="([^"]+)"/g)) if (f !== "inshell.js") vm.runInContext(read(f), context, { filename: f });
  await flush();
  const seen = (n) => { for (let at = n; at; at = at.parentElement) if (at.hidden) return false; return true; };
  return Object.assign(p, {
    seen,
    q: (s) => root.querySelector(s),
    all: (s) => root.querySelectorAll(s),
    text: (id) => p.$(id).textContent,
    words: () => root.all().filter(seen).flatMap((n) => [...n.kids.filter((k) => typeof k === "string"), n.title, n.getAttribute("aria-label") || ""]).filter(Boolean),
    asked: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
    async click(n) { assert.ok(n, "nothing to click"); if (!n.disabled) n.fire("click", { detail: 1 }); await flush(); },
    async tab(name) { await p.click(root.querySelector(`.bs-tabs [data-tab="${name}"]`)); },
    async slide(n, v) { n.value = String(v); n.fire("input"); await flush(); },
    async doc_(type, target) { for (const fn of doc.on[type] || []) fn({ target, buttons: 1 }); await flush(); },
    async poll() { for (const fn of p.polls) fn(); await flush(); },
    async wait(ms) { now += ms; const due = timers.filter((t) => t.at <= now); timers = timers.filter((t) => t.at > now); for (const t of due) t.fn(); await flush(); },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
    rows: (id) => p.$(id).children.map((r) => {
      const [item, bell] = [r.querySelector(".tp-item"), r.querySelector(".tp-bell")];
      return { item, bell, name: r.querySelector(".tp-name").textContent, meta: r.querySelector(".tp-meta")?.textContent ?? "", on: item.getAttribute("aria-pressed") === "true", rings: bell.getAttribute("aria-pressed") === "true" };
    }),
  });
}
const off = (p) => Object.fromEntries(p.all(".bs-line").filter((l) => l.classList.contains("off")).map((l) => [l.querySelector(".name").children[0].textContent, l.querySelector(".why").hidden ? "" : l.querySelector(".why").textContent]));
const look = (p) => p.asked("set_pins_look").at(-1)?.look;

await run({
  async "no brackets, no sign as a letter and no nameless button, in any state"() {
    for (const [what, at] of [
      ["as it is", {}],
      ["as a list, no train", { view: VIEW({ layout: "list", train: false }) }],
      ["nothing pinned, no bosses", { view: VIEW({ within_min: 0 }, []), bosses: [] }],
      ["no sound", { settings: { ...SETTINGS, alert_sound: false } }],
      ["another region", { settings: { ...SETTINGS, region: "naw" } }],
      ["in the launcher", { inside: true }],
    ]) {
      const p = await open(at);
      for (const t of ["pins", "style"]) {
        await p.tab(t);
        for (const w of p.words()) assert.ok(!/\[[^\]]*\]|undefined|null|NaN|📌|🔔/.test(w), `${what} ${t}: ${w}`);
        for (const n of [...p.all("button"), ...p.all("input")]) if (p.seen(n)) assert.ok(n.getAttribute("aria-label") || n.textContent.trim(), `${what} ${t}: a ${n.tag} without a name (${n.id || n.className})`);
        for (const c of p.all('[role="radiogroup"]')) assert.equal(c.children.filter((b) => b.getAttribute("aria-checked") === "true").length, 1, `${what}: ${c.getAttribute("aria-label")}`);
        for (const s of p.all(".bs-toggle")) { assert.match(s.getAttribute("aria-pressed") || "", /^(true|false)$/, `${what}: a switch not set`); assert.equal(s.textContent, ""); }
      }
    }
  },

  async "it opens on the pins: the region's events, then the field bosses by map"() {
    const p = await open();
    assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "appearance").sort(), ["field_bosses", "timer_pins", "timer_settings"]);
    assert.ok(!p.q('.bs-tab[data-tab="pins"]').hidden && p.q('.bs-tab[data-tab="style"]').hidden);
    const events = p.rows("tp-events");
    assert.equal(events.length, 10);
    assert.ok(events.some((r) => r.name === "Argo, the Spirit King"));
    assert.deepEqual(events.filter((r) => r.on).map((r) => r.name), ["Spacetime Rift"]);
    assert.deepEqual(events.filter((r) => r.rings).map((r) => r.name), ["Shugo Festival"]);
    assert.deepEqual(p.rows("tp-bosses").map((r) => [r.name, r.meta, r.on]), [["Field boss 13", "", false], ["Made-up Boss", "Level 45, Northern ford", true], ["Second Made-up Boss", "Level 52, Made-up Peak", false]]);
    // The whole of what a row may cut, under the pointer.
    assert.deepEqual(p.rows("tp-bosses").map((r) => r.item.title), ["Pin Field boss 13", "Made-up Boss (Level 45, Northern ford, Made-up Marsh) is pinned · click to unpin", "Pin Second Made-up Boss (Level 52, Made-up Peak)"]);
    assert.ok(events.every((r) => r.item.querySelector(".gk-check") && r.item.querySelector(".timer-icon") && r.bell.querySelector(".i-bell")));
    assert.deepEqual([p.text("tp-within-value"), p.text("tp-train-value")], ["2h", "30 min"]);
    // NA has the arena as well.
    assert.ok((await open({ settings: { ...SETTINGS, region: "naw" } })).rows("tp-events").some((r) => r.name === "Arena of Tactics (10v10)"));
    const none = await open({ bosses: [], view: VIEW({ within_min: 0, train_min: 90 }) });
    assert.equal(none.text("tp-bosses"), "None yet: open the world map in game.");
    assert.deepEqual([none.text("tp-within-value"), none.text("tp-train-value")], ["Always", "1h 30"]);
  },

  async "a pin and a bell: each sends its own, and is shown at once"() {
    const p = await open();
    const row = (id, name) => p.rows(id).find((r) => r.name === name);
    await p.click(row("tp-events", "Watcher Kaira").item);
    assert.ok(row("tp-events", "Watcher Kaira").on);
    await p.click(row("tp-bosses", "Made-up Boss").item);
    assert.ok(!row("tp-bosses", "Made-up Boss").on);
    assert.deepEqual(p.asked("set_timer_pinned"), [{ id: "watcher-kaira", on: true }, { id: "boss:11", on: false }]);
    assert.equal(p.asked("set_alert").length, 0);
    await p.click(row("tp-bosses", "Second Made-up Boss").bell);
    await p.click(row("tp-events", "Shugo Festival").bell);
    assert.deepEqual(p.asked("set_alert"), [{ id: "boss:12", on: true }, { id: "shugo-festival", on: false }]);
    assert.deepEqual([row("tp-bosses", "Second Made-up Boss").rings, row("tp-events", "Shugo Festival").rings], [true, false]);
    assert.equal(row("tp-bosses", "Second Made-up Boss").bell.title, "Alert 5 min before Second Made-up Boss, and as it starts · click to stop");
    assert.equal(p.asked("set_timer_pinned").length, 2);
  },

  async "how the alerts come is said: how long before, and whether they sound"() {
    assert.equal((await open()).text("tp-alerts-note"), "The bell sets an alert on the meter, 5 min before and as it starts, with a chime. Change that in the world timers' own settings.");
    // (Where both are, as the settings page has it.)
    const theirs = read("settings.html").split('data-for="timers timer-pins"').slice(1).map((box) => box.split("</fieldset>")[0]).join("");
    for (const what of [/data-lead-choice="5"/, /data-sound-widget="timers"/]) assert.match(theirs, what);
    assert.match((await open({ settings: { ...SETTINGS, alert_lead_min: 15, alert_sound: false } })).text("tp-alerts-note"), /15 min before and as it starts, without a sound \(it's off\)/);
  },

  async "the look is sent whole, and a slider once, as it settles"() {
    const p = await open();
    await p.tab("style");
    assert.deepEqual(p.all(".bs-tabs [data-tab]").map((b) => b.getAttribute("aria-selected")), ["false", "true"]);
    let now = { ...LOOK };
    for (const [k, v] of [["layout", "list"], ["layout", "icons"], ["sort", "pinned"], ["sort", "time"]]) {
      await p.click(p.q(`[data-key="${k}"] [data-v="${v}"]`));
      now = { ...now, [k]: v };
      assert.deepEqual(look(p), now);
      assert.equal(p.q(`[data-key="${k}"] [data-v="${v}"]`).getAttribute("aria-checked"), "true");
    }
    await p.click(p.q('.bs-toggle[data-key="names"]'));
    now.names = false;
    assert.equal(p.q('.bs-toggle[data-key="names"]').getAttribute("aria-pressed"), "false");
    assert.deepEqual(look(p), now);
    for (const [q, k, vs, said] of [
      ['input[data-key="icon_size"]', "icon_size", [44, 60], () => p.q('[data-for="icon_size"]').textContent === "60 px"],
      ['input[data-key="columns"]', "columns", [7, 9], () => p.q('[data-for="columns"]').textContent === "9"],
      ["#tp-within", "within_min", [60, 0], () => p.text("tp-within-value") === "Always"],
      ["#tp-train-min", "train_min", [45, 180], () => p.text("tp-train-value") === "3h"],
    ]) {
      const n = p.asked("set_pins_look").length;
      for (const v of vs) await p.slide(p.q(q), v);
      assert.ok(said(), k);
      assert.equal(p.asked("set_pins_look").length, n, `${k}: not at every step`);
      await p.wait(200);
      assert.equal(p.asked("set_pins_look").length, n + 1);
      now[k] = vs.at(-1);
      assert.deepEqual(look(p), now);
    }
  },

  async "what has no effect as things are, is still and says why"() {
    const p = await open();
    assert.deepEqual(off(p), {});
    await p.click(p.$("tp-train"));
    assert.equal(look(p).train, false);
    // (The switch right over it says it: no words under its name.)
    assert.deepEqual(off(p), { "Spawning within": "" });
    assert.ok(p.$("tp-train-min").disabled);
    assert.equal(p.$("tp-train-line").title, "No effect: the world boss train is off");
    await p.click(p.$("tp-train"));
    assert.deepEqual(off(p), {});
    assert.ok(!p.$("tp-train-min").disabled && !p.$("tp-train-line").title);
    await p.click(p.q('[data-key="layout"] [data-v="list"]'));
    assert.deepEqual(off(p), { "Per row": "As icons only", Names: "As icons only" });
    assert.ok(p.q('input[data-key="columns"]').disabled && p.q('.bs-toggle[data-key="names"]').disabled && !p.q('input[data-key="icon_size"]').disabled);
  },

  async "read again: only while it's seen, and as it's told"() {
    const p = await open();
    await p.poll();
    assert.equal(p.asked("timer_pins").length, 2);
    p.doc.hidden = true;
    await p.poll();
    assert.equal(p.asked("timer_pins").length, 2);
    p.doc.hidden = false;
    p.answers.timer_settings = { ...SETTINGS, alert_lead_min: 10 };
    await p.tell("timer-settings");
    assert.match(p.text("tp-alerts-note"), /10 min before/);
    await p.tell("timer-pins", VIEW({ icon_size: 56 }, []));
    assert.equal(p.q('[data-for="icon_size"]').textContent, "56 px");
    assert.ok(p.rows("tp-events").every((r) => !r.on));
  },

  async "what was asked for before a change doesn't undo it"() {
    const p = await open();
    const held = [];
    const slow = (now) => () => new Promise((done) => held.push(() => done(now)));
    Object.assign(p.answers, { timer_pins: slow(VIEW()), timer_settings: slow(SETTINGS), field_bosses: slow(BOSSES) });
    const answer = async () => { for (const go of held.splice(0)) go(); await flush(); };
    const kaira = () => p.rows("tp-events").find((r) => r.name === "Watcher Kaira");
    await p.poll();
    await p.click(kaira().item);
    await p.click(kaira().bell);
    await answer();
    assert.deepEqual([kaira().on, kaira().rings], [true, true]);
    // A slider still being moved: what's sent is what it says, not what was read meanwhile.
    await p.slide(p.$("tp-within"), 240);
    await p.poll();
    await answer();
    await p.wait(200);
    assert.equal(look(p).within_min, 240);
    // Nothing changed since: what's read counts.
    await p.poll();
    await answer();
    assert.deepEqual([kaira().on, kaira().rings], [false, false]);
  },

  async "a list read again takes neither a press nor the keyboard's place"() {
    const p = await open();
    const first = p.rows("tp-events")[1].item;
    await p.doc_("pointerdown", first);
    await p.poll();
    assert.ok(p.$("tp-events").contains(first), "what's pressed stays till it's let go");
    await p.doc_("pointerup", first);
    await p.wait(1);
    assert.ok(!p.$("tp-events").contains(first), "then it's drawn");
    const bell = p.rows("tp-bosses")[1].bell;
    bell.focus();
    await p.click(bell);
    assert.ok(p.doc.activeElement !== bell && p.doc.activeElement === p.rows("tp-bosses")[1].bell);
  },

  async "nothing could be read: that's said, and only that, till it can"() {
    const p = await open({ timer_pins: () => Promise.reject("made-up refusal") });
    const shows = () => [!p.$("tp-error").hidden, !p.q(".bs-tabs").hidden, ...p.all(".bs-tab").map((s) => !s.hidden)];
    assert.deepEqual(shows(), [true, false, false, false]);
    assert.equal(p.text("tp-error"), "Your pins couldn't be read. It tries again by itself.");
    p.answers.timer_pins = VIEW();
    await p.poll();
    assert.deepEqual(shows(), [false, true, true, false]);
    // Later, what was read last stays.
    p.answers.timer_pins = () => Promise.reject("made-up refusal");
    await p.poll();
    assert.deepEqual(shows(), [false, true, true, false]);
  },

  "each row is the kit's, with a name, and nothing is styled in the page"() {
    const lines = [...HTML.matchAll(/<div class="(bs-line[^"]*)"[^>]*>(.{0,30})/g)];
    assert.equal(lines.length, 8);
    for (const [all, cls, then] of lines) assert.ok(/\bgk-row\b/.test(cls) && then.startsWith('<span class="name"'), all);
    for (const [all] of HTML.matchAll(/<(?:span|button)[^>]*class="bs-(?:choice|toggle|value)[^>]*>/g)) assert.match(all, /gk-(seg|switch|value)/);
    for (const [all] of HTML.matchAll(/<input type="range"[^>]*>/g)) assert.match(all, /class="gk-slider"/);
    assert.ok(!/ style="|<style/.test(HTML));
  },
});
