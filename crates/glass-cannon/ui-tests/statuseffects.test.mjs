// The status effects widget and its settings, whole (ui/statuseffects.html and
// statuseffectssettings.html with their scripts, theme.js, panel.js and pagekit.js), around a
// stand-in for the app: node crates/glass-cannon/ui-tests/statuseffects.test.mjs (exits
// non-zero on a failure). Made-up effects and players only.
//
// What it holds the widget to: rows as the app answers them, each kept as it is and written
// only where it reads otherwise; a bar that moves by its transform alone; a new row coming in
// once, and not again when only its end moved; made-up effects while arranging, by the setup,
// and none of the real ones; a crowd control on you heard once. And its settings: every option
// of the setup, each change sent with all of it, and what has no effect still and saying why.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

// What's written to the page, to see what a poll costs it.
let writes = [];
class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    const plain = this.style;
    Object.assign(plain, { removeProperty() {}, getPropertyValue: () => "" });
    this.style = new Proxy(plain, { set: (at, k, v) => (writes.push([this.className, k, v]), (at[k] = v), true) });
    this.animated = [];
  }
  get nodeType() { return 1; }
  hasAttribute(k) { return k in this.attrs; }
  get type() { return this.attrs.type || ""; }
  set type(v) { this.attrs.type = String(v); }
  querySelectorAll(s) { return super.querySelectorAll(s.replace(/'/g, '"')); }
  getClientRects() { return []; }
  get textContent() { return super.textContent; }
  set textContent(v) { writes.push([this.className, "text", String(v)]); super.replaceChildren(String(v)); }
  replaceChildren(...kids) { writes.push([this.className, "children", kids.length]); super.replaceChildren(...kids); }
  insertBefore(n, before) {
    writes.push([this.className, "insert", n.className]);
    if (n.parentElement) n.remove();
    if (before) super.insertBefore(n, before);
    else this.append(n);
  }
  remove() { writes.push([this.className, "remove", ""]); super.remove(); }
  // (Copied: what the page makes is of its own realm, which a strict comparison tells apart.)
  animate(frames, options) { this.animated.push(JSON.parse(JSON.stringify({ frames, options }))); }
}

const SETUP = (more = {}) => ({
  whose: "me", show: "harmful", hidden_kinds: [], rows: "auto", names: true, time: true, bar: true, member: true,
  order: "serious", grows: "down", size: 100, opacity: 100, most: 6, min_ms: 500, endless: false, sound: "none", ...more,
});
const CONTROL = ["stun", "root", "knock", "silence", "fear"];
const effect = (key, name, kind, remaining_ms, more = {}) => ({ key, effect: 1, who: null, name, icon_key: null, kind, serious: CONTROL.includes(kind), harmful: true, remaining_ms, duration_ms: 10_000, stacks: 1, ...more });
const STUN = (left, more) => effect("me-1", "Made-up Stun", "stun", left, { duration_ms: 4000, ...more });
const POISON = (left, more) => effect("me-2", "Made-up Poison", "dot", left, { duration_ms: 20_000, ...more });

async function open(page, answers) {
  const doc = { on: {}, hidden: false, activeElement: null, hasFocus: () => true };
  const html = read(`${page}.html`);
  const root = parse(html, doc, PageNode);
  root.className = html.match(/<html[^>]* class="([^"]*)"/)[1];
  const body = new PageNode("body", doc);
  body.dataset.panel = html.match(/<body[^>]* data-panel="([^"]*)"/)[1];
  Object.assign(doc, {
    documentElement: root, body, fonts: { ready: Promise.resolve() },
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
    removeEventListener() {},
  });
  const p = { doc, root, $: doc.getElementById, calls: [], loud: [], answers, posted: [], sizes: [], screen: 1080 };
  let now = 1e6;
  let made = 0;
  let timers = [];
  const heard = {};
  const on = {};
  const context = {
    console, document: doc, queueMicrotask, structuredClone, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    location: { search: "", pathname: `/${page}.html` },
    // (The overlay's, as the frame's parent.)
    get innerHeight() { return p.screen; },
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now },
    setInterval: () => 0, clearInterval() {},
    setTimeout: (fn, ms = 0) => (timers.push({ id: (made += 1), at: now + ms, fn }), made),
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} },
    ResizeObserver: class { constructor(fn) { p.sizes.push(fn); } observe() {} },
    matchMedia: () => ({ matches: !!p.still, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "", marginBottom: "0", paddingBottom: "0" }),
    addEventListener: (type, fn) => (on[type] ||= []).push(fn),
    postMessage: (m) => p.posted.push(JSON.parse(JSON.stringify(m))),
    // How loud each sound played: a file's (the chimes ramp instead).
    AudioContext: class {
      currentTime = 0;
      createGain() { return { gain: { set value(v) { p.loud.push(Math.round(v * 1000) / 1000); } }, connect: (to) => to }; }
      createBufferSource() { return { connect: (to) => to, start() {} }; }
      decodeAudioData() { return Promise.resolve({}); }
    },
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          p.calls.push([cmd, args === undefined ? null : structuredClone(JSON.parse(JSON.stringify(args)))]);
          const a = p.answers[cmd];
          const got = typeof a === "function" ? await a(args) : a;
          if (got === undefined && cmd.includes("status_effects")) throw new Error(`no answer to ${cmd}`);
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
  return Object.assign(p, {
    asked: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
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
    async arrange(is) { for (const fn of on.message || []) fn({ data: { type: "gc-editing", on: is } }); await flush(); },
    async click(n) { assert.ok(n, "nothing to click"); if (!n.disabled) n.fire("click", { detail: 1 }); await flush(); },
    async slide(n, v) { n.focus(); n.value = String(v); n.fire("input"); await flush(); },
  });
}

// The widget with these rows, which `show` changes; one poll after each.
async function widget(rows = [], setup = {}, more = {}) {
  let now = rows;
  // (As the app has it: the crowd control on you, whatever the rows leave out.)
  const mine = (rows) => rows.filter((r) => r.serious && !r.who).map((r) => r.key);
  let control = null;
  const p = await open("statuseffects", { status_effects_setup: SETUP(setup), status_effects: () => ({ rows: now, control: control || mine(now) }), class_icon: ({ code }) => `data:class-${code}`, ...more });
  await p.wait(100);
  p.rows = () => p.$("panel").children;
  p.show = async (rows, keys = null) => {
    now = rows;
    control = keys;
    writes = [];
    await p.wait(100);
    return writes;
  };
  p.text = (i, cls) => { const n = p.rows()[i].querySelector(`.${cls}`); return n ? n.textContent : null; };
  p.form = (i) => ["large", "chip", "icons"].find((c) => p.rows()[i].classList.contains(c));
  p.sounds = () => p.posted.filter((m) => m.type === "gc-sound");
  return p;
}

await run({
  async "rows are drawn as the app answers them: the serious large with a bar, the rest as chips"() {
    const p = await widget([STUN(2640), effect("p1-3", "Made-up Root", "root", 12_400, { duration_ms: 20_000, who: { name: "Kaelvar", class_code: 12 }, stacks: 2 }), POISON(65_000), effect("me-4", "Made-up Buff", "other", null, { harmful: false, duration_ms: 0 })]);
    await p.wait(100);
    assert.deepEqual([0, 1, 2, 3].map(p.form), ["large", "large", "chip", "chip"]);
    assert.deepEqual([0, 1, 2, 3].map((i) => p.text(i, "se-name")), ["Made-up Stun", "Made-up Root", "Made-up Poison", "Made-up Buff"]);
    assert.deepEqual([0, 1, 2, 3].map((i) => p.text(i, "se-time")), ["2.6s", "12s", "1:05", null], "tenths under ten seconds; none with no end");
    assert.equal(p.text(0, "se-member"), null, "yours has nobody's name");
    assert.equal(p.text(1, "se-member"), "Kaelvar");
    assert.equal(p.rows()[1].querySelector(".se-who").children[0].src, "data:class-12");
    assert.equal(p.text(1, "se-stacks"), "×2");
    assert.equal(p.text(0, "se-stacks"), null);
    assert.equal(p.rows()[0].querySelector(".se-fill").style.transform, "scaleX(0.66)");
    assert.equal(p.rows()[2].querySelector(".se-fill"), null, "a chip has no bar");
    assert.deepEqual(p.rows().map((r) => ["serious", "helpful"].filter((c) => r.classList.contains(c)).join()), ["serious", "serious", "", "helpful"]);
    await p.show([]);
    assert.equal(p.rows().length, 0, "nothing on you: nothing drawn");
  },

  async "one with only a picture, or of a member whose class isn't known, is drawn without them"() {
    const p = await widget([STUN(3000, { name: null, icon_key: 7, who: { name: "Ysolde", class_code: null } }), POISON(null, { name: null, duration_ms: 0 })], {}, { skill_icon: "data:picture" });
    await p.wait(200);
    assert.equal(p.text(0, "se-name"), null);
    assert.equal(p.text(0, "se-member"), "Ysolde");
    assert.equal(p.rows()[0].querySelector(".se-icon").children[0].src, "data:picture");
    assert.ok(!/null|undefined|NaN/.test(p.$("panel").textContent));
    assert.equal(p.asked("class_icon").length, 0);
  },

  async "a time never says 0.0, and goes from 10s to 9.9s"() {
    const p = await widget([POISON(10_050)]);
    const said = [p.text(0, "se-time")];
    for (const left of [9990, 60, 5]) (await p.show([POISON(left)]), said.push(p.text(0, "se-time")));
    assert.deepEqual(said, ["10s", "9.9s", "0.1s", "0.1s"]);
  },

  async "nothing is written but what reads otherwise"() {
    const p = await widget([STUN(3000), POISON(15_900)]);
    const [stun, poison] = p.rows();
    assert.deepEqual(await p.show([STUN(3000), POISON(15_900)]), [], "the same answer");
    assert.deepEqual(await p.show([STUN(3000), POISON(15_800)]), [], "a chip whose second hasn't gone");
    assert.deepEqual(await p.show([STUN(2900), POISON(15_700)]), [["se-time", "text", "2.9s"], ["se-fill", "transform", "scaleX(0.724)"]]);
    assert.deepEqual(p.rows(), [stun, poison], "the same rows all along");
    // Another place, and gone: the others stay the elements they were.
    await p.show([POISON(15_600), STUN(2800)]);
    assert.deepEqual(p.rows(), [poison, stun]);
    assert.deepEqual(await p.show([STUN(2800)]), [["se-row chip", "remove", ""]]);
  },

  async "a row comes in once, by opacity and transform, and not again when its end moves"() {
    const p = await widget([]);
    await p.show([STUN(3000)]);
    const [row] = p.rows();
    assert.equal(row.animated.length, 1);
    for (const f of row.animated[0].frames) assert.deepEqual(Object.keys(f).filter((k) => !["opacity", "transform"].includes(k)), []);
    assert.equal(row.animated[0].options.iterations, undefined);
    assert.ok(row.animated[0].options.duration <= 300);
    await p.show([STUN(2900)]);
    await p.show([STUN(4000)]);
    assert.equal(p.rows()[0], row);
    assert.equal(row.animated.length, 1);
    // With less motion, by its opacity alone; and what was on before the page isn't new.
    p.still = true;
    await p.show([STUN(3900), POISON(9000)]);
    assert.deepEqual(p.rows()[1].animated[0].frames, [{ opacity: 0 }, { opacity: 1 }]);
    const was = await widget([STUN(3000)]);
    assert.equal(was.rows()[0].animated.length, 0);
  },

  "the sheet moves nothing by itself"() {
    const css = read("statuseffects.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/transition|animation|@keyframes|filter|url\(/.test(css));
    const js = read("statuseffects.js");
    assert.ok(!/requestAnimationFrame|setInterval|innerHTML|offsetHeight|getBoundingClientRect|getComputedStyle|scrollHeight/.test(js));
  },

  async "each way to draw the rows, and what can be left off them"() {
    const party = effect("p1-1", "Made-up Fear", "fear", 4000, { who: { name: "Seliane", class_code: 17 } });
    const of = async (setup) => { const p = await widget([party, POISON(4000)], setup); await p.wait(100); return p; };
    for (const [rows, forms] of [["auto", ["large", "chip"]], ["large", ["large", "large"]], ["chips", ["chip", "chip"]], ["icons", ["icons", "icons"]]]) assert.deepEqual([0, 1].map((await of({ rows })).form), forms, rows);
    const icons = await of({ rows: "icons" });
    assert.equal(icons.text(0, "se-time"), "4.0");
    assert.equal(icons.text(0, "se-name"), null);
    assert.equal(icons.text(0, "se-member"), "Seliane");
    const bare = await of({ names: false, time: false, bar: false, member: false });
    for (const cls of ["se-name", "se-time", "se-fill", "se-member"]) assert.equal(bare.rows()[0].querySelector(`.${cls}`), null, cls);
  },

  async "the setup's size, opacity and way of growing, at once and without anything coming in"() {
    const p = await widget([STUN(3000)], { size: 120, opacity: 80 });
    const style = p.$("panel").style;
    assert.deepEqual([style.fontSize, style.opacity, p.$("panel").dataset.grows, style.minHeight || ""], ["1.2em", "0.8", "down", ""]);
    await p.tell("status-effects-setup", SETUP({ grows: "up", size: 70, most: 3 }));
    assert.deepEqual([style.fontSize, p.$("panel").dataset.grows], ["0.7em", "up"]);
    assert.match(style.minHeight, /^min\(\d+(\.\d)?em, 1080px\)$/, "room kept over the rows, so the lowest never moves");
    assert.equal(p.rows().length, 1);
    assert.equal(p.rows()[0].animated.length, 0);
    await p.tell("status-effects-setup", SETUP());
    assert.deepEqual([style.minHeight, style.maxHeight], ["", ""]);
  },

  async "growing up, it's never taller than the overlay: its bottom, where the first rows stand, stays on the screen"() {
    const p = await widget([STUN(3000)], { grows: "up", size: 200, most: 12 });
    const style = p.$("panel").style;
    assert.equal(style.maxHeight, "1080px");
    assert.match(style.minHeight, /, 1080px\)$/);
    // Another screen: seen within a second or so, and nothing's written for it but once.
    p.screen = 720;
    await p.wait(1200);
    assert.equal(style.maxHeight, "720px");
    assert.match(style.minHeight, /, 720px\)$/);
    writes = [];
    await p.wait(2500);
    assert.deepEqual(writes, []);
    // No telling how tall it is: as tall as the rows can get.
    p.screen = undefined;
    await p.wait(1200);
    assert.equal(style.maxHeight, "");
    assert.match(style.minHeight, /^\d+(\.\d)?em$/);
  },

  "a chip too long for the width: whose it is gives way before what it is, to the class's picture"() {
    const css = read("statuseffects.css");
    const shrink = (cls) => Number(css.match(new RegExp(`\\n\\.se-row\\.chip > \\.${cls} \\{ flex: 0 (\\d+) auto;`))[1]);
    assert.ok(shrink("se-who") >= 1000 * shrink("se-name"));
    assert.match(css, /\.se-row\.chip > \.se-who:has\(> \.icon\.class\) \{ min-width: 1\.25em; \}/);
  },

  async "narrow for its size: by its width in its own em, as the size changes too"() {
    const p = await widget([STUN(3000), effect("p1-3", "Made-up Root", "root", 2000, { who: { name: "Kaelvar", class_code: 12 } })], { whose: "both" });
    const size = (inlineSize) => p.sizes.at(-1)([{ borderBoxSize: [{ blockSize: 90, inlineSize }] }]);
    const how = () => ["narrow", "narrower", "narrowest"].filter((c) => p.$("panel").classList.contains(c)).length;
    size(240);
    const got = [how()];
    for (const s of [120, 150, 160, 200, 100]) (await p.tell("status-effects-setup", SETUP({ whose: "both", size: s })), got.push(how()));
    assert.deepEqual(got, [0, 0, 1, 2, 2, 0]);
    size(80);
    assert.equal(how(), 3);
    assert.deepEqual(p.rows().map((r) => r.classList.contains("theirs")), [false, true]);
    // The time is what never gives way.
    const css = read("statuseffects.css");
    assert.match(css, /\.se-time \{ flex: none;/);
    assert.ok(!/\.se-time[^{]*\{[^}]*display: none/.test(css));
  },

  async "the overlay is told how tall it is, when that changes"() {
    const p = await widget([STUN(3000)]);
    const size = (blockSize) => p.sizes.at(-1)([{ borderBoxSize: [{ blockSize, inlineSize: 300 }] }]);
    for (const h of [50.2, 50.4, 0, 90]) size(h);
    assert.deepEqual(p.posted.filter((m) => m.type === "gc-fit").map((m) => [m.widget, m.height]), [["status-effects", 51], ["status-effects", 1], ["status-effects", 90]]);
  },

  async "while arranging, made-up effects by the setup; the real ones after it"() {
    const p = await widget([STUN(3000)], { sound: "chime" });
    await p.arrange(true);
    const asked = p.asked("status_effects").length;
    const names = () => p.rows().map((r) => r.querySelector(".se-name")?.textContent);
    const first = p.rows()[0];
    assert.ok(p.rows().length >= 4 && !names().includes("Made-up Stun"), names().join());
    assert.equal(p.rows().filter((r) => r.querySelector(".se-member")).length, 0, "only yours");
    const time = p.text(0, "se-time");
    await p.wait(500);
    assert.notEqual(p.text(0, "se-time"), time, "they run");
    assert.equal(p.rows()[0], first);
    assert.equal(p.asked("status_effects").length, asked, "the real ones aren't asked for");
    await p.tell("status-effects-setup", SETUP({ whose: "both", most: 12 }));
    assert.ok(p.rows().some((r) => r.querySelector(".se-member")) && p.rows().some((r) => !r.querySelector(".se-member")));
    assert.equal(p.rows().length, 12);
    assert.ok(p.rows().every((r) => !r.classList.contains("helpful")));
    await p.tell("status-effects-setup", SETUP({ whose: "both", show: "control", most: 12 }));
    assert.ok(p.rows().every((r) => r.classList.contains("serious")));
    await p.tell("status-effects-setup", SETUP({ most: 1 }));
    assert.equal(p.rows().length, 1);
    // One with several of it; and with "Effects with no end" on, one of those, however few show.
    await p.tell("status-effects-setup", SETUP({ most: 12 }));
    const timed = p.rows().length;
    assert.ok(p.rows().some((r) => r.querySelector(".se-stacks")) && p.rows().every((r) => r.querySelector(".se-time")));
    const last = () => p.rows().at(-1).querySelector(".se-time");
    await p.tell("status-effects-setup", SETUP({ most: 12, endless: true, min_ms: 5000 }));
    assert.equal(last(), null, "no time, and not left out for how long it lasts");
    await p.tell("status-effects-setup", SETUP({ most: 12, endless: true }));
    assert.deepEqual([p.rows().length, last()], [timed + 1, null]);
    await p.tell("status-effects-setup", SETUP({ endless: true }));
    assert.deepEqual([p.rows().length, last()], [6, null]);
    await p.wait(300);
    assert.ok(!/NaN|null/.test(p.$("panel").textContent));
    for (const more of [{ whose: "party" }, { show: "control" }, { hidden_kinds: ["other"] }, { most: 1 }]) {
      await p.tell("status-effects-setup", SETUP({ endless: true, ...more }));
      assert.ok(last(), JSON.stringify(more));
    }
    await p.tell("status-effects-setup", SETUP({ show: "control", hidden_kinds: CONTROL }));
    assert.match(p.rows()[0].textContent, /nothing is chosen/);
    await p.tell("status-effects-setup", SETUP({ sound: "chime" }));
    assert.ok(p.rows().length >= 4 && !p.$("panel").querySelector(".se-hint"));
    await p.arrange(false);
    assert.deepEqual(names(), ["Made-up Stun"]);
    assert.deepEqual([p.rows()[0].animated.length, p.sounds().length], [0, 0], "it was on before");
  },

  async "a crowd control landing on you is heard once"() {
    const p = await widget([], { sound: "builtin:sound-06", whose: "both" });
    await p.show([STUN(3000), POISON(9000), effect("p1-1", "Made-up Root", "root", 3000, { who: { name: "Orrin", class_code: 15 } })]);
    assert.deepEqual(p.sounds(), [{ type: "gc-sound", choice: "builtin:sound-06", chime: "gained" }]);
    await p.show([STUN(2900)]);
    await p.show([STUN(4000)]);
    assert.equal(p.sounds().length, 1, "its end moved: the same one");
    await p.show([]);
    await p.show([STUN(4500)]);
    assert.equal(p.sounds().length, 2, "another one");
    await p.show([STUN(4400), effect("me-9", "Made-up Fear", "fear", 2000), effect("me-8", "Made-up Seal", "silence", 2000)]);
    assert.equal(p.sounds().length, 3, "two at once: one sound");
    // One the rows leave out (only your party's show, or more than fit) sounds too; one only cut
    // from the rows and back isn't another.
    await p.show([], ["me-7"]);
    assert.equal(p.sounds().length, 4);
    await p.show([effect("me-7", "Made-up Root", "root", 900)]);
    assert.equal(p.sounds().length, 4);
  },

  async "not one that was on before, nor after a break, nor with no sound chosen"() {
    const was = await widget([STUN(3000)], { sound: "chime" });
    await was.show([STUN(2900)]);
    assert.equal(was.sounds().length, 0);
    was.doc.hidden = true;
    await was.wait(3000);
    was.doc.hidden = false;
    await was.show([effect("me-9", "Made-up Fear", "fear", 2000)]);
    assert.equal(was.sounds().length, 0);
    const none = await widget([]);
    await none.show([STUN(3000)]);
    assert.equal(none.sounds().length, 0);
  },

  async "an app that doesn't answer leaves the page as it is"() {
    let fails = false;
    const p = await widget([], {}, { status_effects: () => { if (fails) throw new Error("not now"); return { rows: [STUN(3000)], control: ["me-1"] }; } });
    fails = true;
    await p.wait(500);
    assert.equal(p.rows().length, 1);
  },

  async "the settings have every option of the setup, and each change sends all of it"() {
    let kept = SETUP();
    const p = await open("statuseffectssettings", {
      status_effects_setup: () => kept,
      set_status_effects: ({ look }) => (kept = look),
      reset_status_effects: () => (kept = SETUP()),
      sounds: { on: true, volume: 50, built_in: [{ id: "builtin:sound-01", name: "Made-up bell" }], files: [] },
    });
    const line = (s) => p.root.querySelector(s);
    const last = () => p.asked("set_status_effects").at(-1).look;
    const has = new Set([...p.root.querySelectorAll("[data-key]").map((n) => n.dataset.key), "hidden_kinds", "sound"]);
    assert.deepEqual([...has].sort(), Object.keys(SETUP()).sort());
    assert.deepEqual(p.root.querySelectorAll("[data-kind]").map((n) => n.dataset.kind), ["stun", "root", "knock", "silence", "fear", "dot", "slow", "weaken", "grounded", "other"]);
    let want = SETUP();
    for (const [key, values] of Object.entries({ whose: ["me", "both", "party"], show: ["harmful", "control", "all"], rows: ["auto", "large", "chips", "icons"], order: ["serious", "soonest", "newest"], grows: ["down", "up"] })) {
      const choice = line(`.bs-choice[data-key="${key}"]`);
      assert.deepEqual(choice.children.map((b) => b.dataset.v), values, key);
      assert.equal(choice.querySelector('[aria-checked="true"]').dataset.v, values[0]);
      await p.click(choice.children[1]);
      want = { ...want, [key]: values[1] };
      assert.deepEqual(last(), want, key);
      assert.equal(choice.querySelector('[aria-checked="true"]').dataset.v, values[1]);
      await p.click(choice.children[0]);
      want = { ...want, [key]: values[0] };
    }
    await p.click(line('.bs-choice[data-key="whose"]').children[1]);
    want.whose = "both";
    for (const key of ["names", "time", "bar", "member", "endless"]) {
      await p.click(line(`.bs-toggle[data-key="${key}"]`));
      want = { ...want, [key]: !want[key] };
      assert.deepEqual(last(), want, key);
    }
    for (const [key, v, said] of [["size", 150, "150%"], ["opacity", 60, "60%"], ["most", 9, "9"], ["min_ms", 1500, "1.5 s"]]) {
      const n = p.asked("set_status_effects").length;
      await p.slide(line(`input[data-key="${key}"]`), v - 1);
      await p.slide(line(`input[data-key="${key}"]`), v);
      await p.wait(200);
      want = { ...want, [key]: v };
      assert.equal(p.asked("set_status_effects").length, n + 1, `${key}: sent once it rests`);
      assert.deepEqual(last(), want, key);
      assert.equal(line(`.bs-value[data-for="${key}"]`).textContent, said);
    }
    await p.click(line('[data-kind="slow"]'));
    await p.click(line('[data-kind="other"]'));
    assert.deepEqual(last().hidden_kinds, ["slow", "other"]);
    assert.equal(line('[data-kind="slow"]').getAttribute("aria-pressed"), "false");
    await p.click(line('[data-kind="slow"]'));
    assert.deepEqual(last().hidden_kinds, ["other"]);
    p.$("se-sound").value = "builtin:sound-01";
    p.$("se-sound").fire("change");
    await flush();
    want = { ...want, hidden_kinds: ["other"], sound: "builtin:sound-01" };
    assert.deepEqual(last(), want);
    await p.click(p.$("se-reset"));
    assert.equal(p.asked("reset_status_effects").length, 1);
    assert.equal(line(".bs-value[data-for=\"most\"]").textContent, "6");
    await p.tell("status-effects-setup", SETUP({ most: 11 }));
    assert.equal(line(".bs-value[data-for=\"most\"]").textContent, "11", "changed elsewhere");
  },

  async "what has no effect as things are is still, and says why"() {
    const off = async (setup) => {
      const p = await open("statuseffectssettings", { status_effects_setup: SETUP(setup), sounds: { on: false, volume: 50, built_in: [], files: [] } });
      const lines = p.root.querySelectorAll(".bs-line").filter((l) => l.classList.contains("off"));
      for (const l of lines) {
        assert.ok(l.querySelector(".why").textContent && l.title.startsWith("No effect: "));
        assert.ok(["button", "input", "select"].every((t) => l.querySelectorAll(t).every((c) => c.disabled)));
      }
      assert.equal(p.$("se-sound-off").hidden, false);
      return lines.map((l) => l.querySelector(".name").children[0].textContent);
    };
    assert.deepEqual(await off({}), ["Whose it is"]);
    assert.deepEqual(await off({ whose: "both", rows: "icons" }), ["Effect names", "Time bar"]);
    assert.deepEqual(await off({ whose: "both", rows: "chips" }), ["Time bar"]);
    assert.deepEqual(await off({ whose: "both", show: "control" }), ["Damage over time", "Slow", "Weakened", "No flying", "Other"]);
    assert.deepEqual(await off({ whose: "party" }), ["Effects with no end"]);
    assert.deepEqual(await off({ whose: "both", hidden_kinds: CONTROL }), ["Volume", "Control lands on you"]);
  },

  async "the settings' volume: the widget's own, saved apart from the setup, heard here, and in step"() {
    let sounds = { on: true, volume: 50, volumes: { "status-effects": 40, cubes: 5 }, built_in: [{ id: "builtin:sound-01", name: "Made-up bell" }], files: [] };
    const p = await open("statuseffectssettings", {
      status_effects_setup: SETUP({ sound: "builtin:sound-01" }), sounds: () => sounds, sound_bytes: [1, 2, 3],
      set_widget_volume: ({ widget, volume }) => { sounds = { ...sounds, volumes: { ...sounds.volumes, [widget]: volume } }; return null; },
    });
    const slider = p.root.querySelector('input[data-volume="status-effects"]');
    const said = p.root.querySelector('[data-volume-for="status-effects"]');
    const reads = () => [slider.value, said.textContent];
    assert.deepEqual(reads(), ["40", "40%"]);
    assert.ok(!("key" in slider.dataset) && !("for" in said.dataset), "no part of the setup");
    await p.click(p.$("se-hear"));
    assert.deepEqual(p.loud, [0.16], "0.8 as a file plays, half of it by the main volume, 40% of that");
    // Moved: heard at once, and saved once it rests.
    for (const v of [70, 80]) await p.slide(slider, v);
    await p.click(p.$("se-hear"));
    assert.deepEqual([said.textContent, p.loud.at(-1), p.asked("set_widget_volume").length], ["80%", 0.32, 0]);
    await p.wait(200);
    assert.deepEqual(p.asked("set_widget_volume"), [{ widget: "status-effects", volume: 80 }]);
    // Muted: nothing's played, and it says so till it's moved again.
    await p.slide(slider, 0);
    slider.fire("change");
    await flush();
    const played = p.loud.length;
    await p.click(p.$("se-hear"));
    assert.deepEqual([said.textContent, p.loud.length, p.$("se-note").hidden], ["Muted", played, false]);
    assert.equal(p.$("se-note").textContent, "This widget is muted: its volume is at 0.");
    await p.slide(slider, 5);
    slider.fire("change");
    await flush();
    assert.ok(p.$("se-note").hidden);
    // Changed elsewhere: not under the hand, but once it's let go.
    sounds = { ...sounds, volumes: { "status-effects": 65 } };
    await p.tell("sounds-changed", null);
    assert.deepEqual(reads(), ["5", "5%"]);
    slider.blur();
    await flush();
    assert.deepEqual(reads(), ["65", "65%"]);
    sounds = { ...sounds, volume: 100, volumes: {} };
    await p.tell("sounds-changed", null);
    assert.deepEqual(reads(), ["100", "100%"]);
    await p.click(p.$("se-hear"));
    assert.equal(p.loud.at(-1), 0.8, "the main volume too");
    // Alert sound turned off and on elsewhere (which says only timer-settings), and a new file.
    for (const on of [false, true]) {
      sounds = { ...sounds, on };
      await p.tell("timer-settings", {});
      assert.equal(p.$("se-sound-off").hidden, on);
    }
    sounds = { ...sounds, files: [{ name: "Made-up Horn.wav" }] };
    await p.tell("sounds-changed", null);
    assert.ok(p.$("se-sound").textContent.includes("Made-up Horn.wav"));
    assert.equal(p.asked("set_status_effects").length, 0, "the setup isn't sent for any of it");
    // An app that says nothing of it: 100, and not nothing.
    const none = await open("statuseffectssettings", { status_effects_setup: SETUP() });
    assert.equal(none.root.querySelector("[data-volume-for]").textContent, "100%");
  },

  async "the settings' tabs, one at a time, with a name on all that's pressed"() {
    const p = await open("statuseffectssettings", { status_effects_setup: SETUP() });
    for (const t of ["effects", "kinds", "look"]) {
      await p.click(p.root.querySelector(`.bs-tabs [data-tab="${t}"]`));
      assert.deepEqual(p.root.querySelectorAll(".bs-tab").filter((s) => !s.hidden).map((s) => s.dataset.tab), [t]);
      assert.deepEqual(p.root.querySelectorAll('.bs-tabs [aria-selected="true"]').map((b) => b.dataset.tab), [t]);
    }
    for (const n of [...p.root.querySelectorAll("button"), ...p.root.querySelectorAll("input"), ...p.root.querySelectorAll("select")]) assert.ok(n.getAttribute("aria-label") || n.textContent.trim(), n.className);
    assert.equal(p.asked("set_status_effects").length, 0, "looking changes nothing");
  },
});
