// The action bar's and the party frames' own settings, whole (ui/barsettings.html and
// partysettings.html with their scripts, theme.js, panel.js and pagekit.js), around a stand-in
// for the app: what they draw and say in every state, and what a click, a drag and a slider
// send. node crates/glass-cannon/ui-tests/ws-leadlook.test.mjs (exits non-zero on a failure).
// Made-up skills only.
//
// What it holds them to: no word in square brackets, in no state; a name on all that's
// pressed; what has no effect as things are is still and says why; one of a choice picked,
// always; a change sent whole; a slider saved once; the bar's icons dragged, taken off and
// added; a volume of the bar's own, by its number; removing a bar asks once more; nothing asked but what's read, and nothing while the
// page can't be seen; and a list read again doesn't take a press away.

import vm from "node:vm";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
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
  setPointerCapture() {}
  getClientRects() { return []; }
  // Icons in a row, 40 px each.
  getBoundingClientRect() {
    const i = this.parentElement ? this.parentElement.children.indexOf(this) : 0;
    return { left: i * 40, right: i * 40 + 34, top: 0, bottom: 34, width: 34, height: 34 };
  }
}

const skill = (id, more = {}) => ({ id, name: `Made-up Skill ${id}`, icon_key: null, chosen: false, learned: true, source: null, desc: "What it does.", ...more });
const STYLE = { look: "icons", icon_size: 40, spacing: 3, vertical: false, shape: "square", countdown: true, tenths: true, colours: true, grey: true, glow: true, pulse: "moment", bar_width: 240, background: true, ready: "green", running: "theme", cooling: "#d95926", opacity: 100 };
const SETUP = { tracks: "both", skills: [11, 12, 13], effects: [51], all_effects: false, show: "always", hide_idle: false, hide_unequipped: false, style: STYLE, sounds: { ready: "chime", gained: "none", ending: "none", ended: "builtin:one", ending_s: 3, off: false } };
const BAR = (more = {}, style = {}) => ({ bar: 1, class: 18, bars: [1, 2], exists: true, setup: { ...SETUP, ...more, style: { ...STYLE, ...style } }, stigmas_known: true, active: [skill(11), skill(12), skill(13), skill(14)], stigma: [skill(21), skill(22, { learned: false })], buffs: [skill(51, { source: "Player-B" }), skill(52, { name: null })], debuffs: [skill(61)] });
const SOUNDS = { on: true, volume: 100, built_in: [{ id: "builtin:one", name: "bell, made up" }], files: [{ name: "Made-up Horn.wav" }] };
const PARTY = { layout: "grid", columns: 0, size: 100, fill: "class", hp_text: "percent", names: true, effects: "both", sort: "roster", hp_warn: true, trail: false, target_mark: true, cleanse_mark: "known", cleanse_flash: false, incoming: true };

// `inside`: in the launcher's Widgets page. `hidden`: not to be seen. `number`: which bar.
async function open(page, answers, { inside = false, hidden = false, number = 1 } = {}) {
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
  const p = { doc, $: doc.getElementById, calls: [], told: [], polls: [], loud: [], answers };
  let now = 1e6, made = 0;
  let timers = [];
  const heard = {};
  const context = {
    console, document: doc, queueMicrotask, structuredClone, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    location: { search: `?bar=${number}`, pathname: `/${page}.html` },
    Date: class extends Date { static now() { return now; } },
    setInterval: (fn) => p.polls.push(fn), clearInterval() {},
    setTimeout: (fn, ms = 0) => (timers.push({ id: (made += 1), at: now + ms, fn }), made),
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "", marginBottom: "0", paddingBottom: "0" }),
    addEventListener() {}, postMessage: (m) => p.told.push(structuredClone(m)),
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
    words: () => root.all().filter(seen).flatMap((n) => [...n.kids.filter((k) => typeof k === "string"), n.title, n.getAttribute("aria-label") || ""]).filter(Boolean),
    asked: (cmd) => p.calls.filter(([c]) => c === cmd).map(([, a]) => a),
    async click(n, more = {}) { assert.ok(n, "nothing to click"); if (!n.disabled) n.fire("click", { detail: 1, ...more }); await flush(); },
    async tab(name) { await p.click(root.querySelector(`.bs-tabs [data-tab="${name}"]`)); },
    async slide(n, v) { n.value = String(v); n.fire("input"); await flush(); },
    async pointer(n, type, x) { n.fire(type, { button: 0, pointerId: 1, clientX: x, clientY: 17 }); await flush(); },
    async doc_(type, target, more = {}) { for (const fn of doc.on[type] || []) fn({ target, buttons: 1, ...more }); await flush(); },
    async poll() { for (const fn of p.polls) fn(); await flush(); },
    async wait(ms) { now += ms; const due = timers.filter((t) => t.at <= now); timers = timers.filter((t) => t.at > now); for (const t of due) t.fn(); await flush(); },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
  });
}
const bar = (view = BAR(), more = {}, at = {}) => open("barsettings", { action_bar_setup: () => view, set_action_bar_setup: ({ setup }) => setup, widgets_shown: ["meter", "action-bar", "action-bar-2"], sounds: SOUNDS, ...more }, at);
const party = (look = PARTY, more = {}, at = {}) => open("partysettings", { party_look: look, set_party_look: ({ look }) => look, learned_cleanses: 12, ...more }, at);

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
const last = (p, cmd = "set_action_bar_setup") => p.asked(cmd).at(-1);

await run({
  async "the action bar's settings: no brackets and no nameless button, in any state"() {
    for (const [what, view, more, at] of [
      ["as it is", BAR()],
      ["bars, no countdown", BAR({}, { look: "bars", countdown: false, glow: false })],
      ["buffs", BAR({ tracks: "buffs" })],
      ["every debuff", BAR({ tracks: "debuffs", all_effects: true })],
      ["nothing on it", { ...BAR({ skills: [], effects: [] }), active: [], stigma: [], buffs: [], debuffs: [] }],
      ["nothing on it, buffs", { ...BAR({ tracks: "buffs", effects: [] }), buffs: [] }],
      ["gaps and rows", BAR({ skills: [11, 1, 12, 2, 1, 99] })],
      ["hidden stigmas, unknown", { ...BAR({ hide_unequipped: true }), stigmas_known: false }],
      ["not set up", { ...BAR(), exists: false }],
      ["sounds off", BAR({ sounds: { ...SETUP.sounds, off: true } }), { sounds: { ...SOUNDS, on: false } }],
      ["in the launcher", BAR(), {}, { inside: true }],
    ]) await plain(await bar(view, more, at), what);
    const none = await bar({ ...BAR(), class: null });
    assert.ok(none.$("bs-body").hidden && !none.$("bs-empty").hidden && none.$("bs-note").hidden);
    assert.match(none.text("bs-empty"), /No class known yet.*Use a skill in game first/);
    const wrong = await bar(BAR(), { action_bar_setup: () => Promise.reject("made-up refusal") });
    assert.ok(!wrong.$("bs-note").hidden && wrong.$("bs-body").hidden);
    assert.equal(wrong.text("bs-note"), "made-up refusal");
    // Read after all: there it is, and nothing more said of it. The same if it fails later.
    wrong.answers.action_bar_setup = () => BAR();
    await wrong.poll();
    assert.ok(wrong.$("bs-note").hidden && !wrong.$("bs-body").hidden);
    wrong.answers.action_bar_setup = () => Promise.reject("made-up refusal");
    await wrong.poll();
    assert.ok(!wrong.$("bs-note").hidden && !wrong.$("bs-body").hidden);
    wrong.answers.action_bar_setup = () => BAR();
    await wrong.poll();
    assert.ok(wrong.$("bs-note").hidden);
  },

  async "it opens on the bar being built, and asks for nothing but what it shows"() {
    const p = await bar();
    assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "appearance").sort(), ["action_bar_setup", "sounds", "widgets_shown"]);
    const skills = p.q('.bs-tab[data-tab="skills"]');
    assert.ok(!skills.hidden && skills.children[0].contains(p.$("bs-on")), "the bar comes first");
    assert.deepEqual(p.$("bs-on").querySelectorAll(".bs-pick").map((b) => b.title.split("\n")[0]), [11, 12, 13].map((n) => `Made-up Skill ${n} · drag to move it · click to take it off`));
    assert.ok(p.$("bs-on").querySelectorAll(".bs-pick").every((b) => b.title.endsWith("\nWhat it does.")));
    // Read again: only while it's seen.
    await p.poll();
    assert.equal(p.asked("action_bar_setup").length, 2);
    p.doc.hidden = true;
    await p.poll();
    assert.equal(p.asked("action_bar_setup").length, 2);
  },

  async "what has no effect as the bar is, is still and says why"() {
    const drawn = async (view) => { const p = await bar(view); return [off(p), p]; };
    const [icons, p] = await drawn(BAR());
    assert.deepEqual(icons, { "Bar width": "Bars look only", "Bar background": "Bars look only", "How long before": "Needs a sound" });
    const width = p.q('input[data-key="bar_width"]');
    assert.ok(width.disabled);
    assert.equal(width.closest(".bs-line").title, "No effect: not with the Icons look");
    assert.ok(!p.q('input[data-key="icon_size"]').disabled);
    const [bars] = await drawn(BAR({}, { look: "bars", countdown: false }));
    assert.deepEqual([bars.Shape, bars.Vertical, bars["Grey icon on cooldown"], bars["Tenths under 3 s"], bars["Countdown colours"], bars["Bar width"]], ["Icons look only", "Icons look only", "Icons look only", "Needs the time left shown", "Needs the time left shown", undefined]);
    const [buffs] = await drawn(BAR({ tracks: "buffs" }));
    assert.deepEqual([buffs["Pulse when ready"], buffs["Pulse for"], buffs.Ready, buffs.Cooldown, buffs.Buffs, buffs["A skill is ready"]], ["For skills only", "For skills only", "Not on this bar", "Not on this bar", undefined, "For skills only"]);
    const [cooldowns] = await drawn(BAR({ tracks: "cooldowns" }));
    assert.deepEqual([cooldowns["An effect ends"], cooldowns["How long before"]], ["For effects only", "For effects only"]);
    // Its sounds off: the switch over them says so, and no row does.
    const [quiet, q] = await drawn(BAR({ sounds: { ...SETUP.sounds, off: true } }));
    assert.deepEqual([quiet["A skill is ready"], quiet["An effect ends"], quiet["How long before"]], ["", "", ""]);
    assert.ok(q.all("select").every((s) => s.disabled));
    assert.equal(q.all("select")[0].closest(".bs-line").title, "No effect: this bar's sounds are off");
  },

  async "a change is sent with all the rest as it was, and shown"() {
    const p = await bar();
    await p.tab("style");
    await p.click(p.q('[data-key="shape"] [data-v="sharp"]'));
    assert.deepEqual(last(p), { bar: 1, setup: { ...SETUP, style: { ...STYLE, shape: "sharp" } } });
    assert.equal(p.q('[data-key="shape"] [data-v="sharp"]').getAttribute("aria-checked"), "true");
    await p.click(p.q('.bs-toggle[data-key="vertical"]'));
    assert.equal(last(p).setup.style.vertical, true);
    assert.equal(p.q('.bs-toggle[data-key="vertical"]').getAttribute("aria-pressed"), "true");
    // A slider: once it settles, not at every step.
    const before = p.asked("set_action_bar_setup").length;
    const size = p.q('input[data-key="icon_size"]');
    for (const v of [42, 50, 64]) await p.slide(size, v);
    assert.equal(p.q('.bs-value[data-for="icon_size"]').textContent, "64 px");
    assert.equal(p.asked("set_action_bar_setup").length, before);
    await p.wait(200);
    assert.equal(p.asked("set_action_bar_setup").length, before + 1);
    assert.equal(last(p).setup.style.icon_size, 64);
    // Colours: the theme's, a named one, one of your own.
    const ready = () => p.$("bs-colours").children[0];
    assert.equal(ready().querySelector('[aria-checked="true"]').title, "A skill that's ready: green");
    // (Where that colour is set, as the settings page has it.)
    assert.equal(ready().querySelector(".gk-chip").title, "The overlay's bar colour (in the meter's own settings, on the Widgets page)");
    const meter = read("settings.html").split('data-tab="meter">')[1].split("</section>")[0];
    assert.match(meter, /aria-label="Bar colour"/);
    await p.click(ready().querySelector(".gk-chip"));
    assert.equal(last(p).setup.style.ready, "theme");
    await p.click(ready().querySelectorAll(".bs-swatch")[1]);
    assert.equal(last(p).setup.style.ready, "blue");
    const own = ready().querySelector("input");
    own.value = "#123456";
    own.fire("change");
    await flush();
    assert.equal(last(p).setup.style.ready, "#123456");
    assert.ok(ready().querySelector('[aria-checked="true"]').classList.contains("own"));
    await p.tab("prefs");
    await p.click(p.q('#bs-show [data-v="missing"]'));
    assert.equal(last(p).setup.show, "missing");
    const sound = p.q('select[data-sound="ending"]');
    assert.deepEqual(sound.options.map((o) => o.textContent), ["None", "Chime", "bell, made up", "Made-up Horn.wav"]);
    sound.value = "Made-up Horn.wav";
    sound.fire("change");
    await flush();
    assert.equal(last(p).setup.sounds.ending, "Made-up Horn.wav");
    assert.equal(sound.title, "Made-up Horn.wav", "a long one is cut in its list");
    assert.ok(!p.$("bs-ending-s").disabled, "with a sound, how long before counts");
  },

  async "its own volume: by the bar's number, saved apart from the bar, and heard here"() {
    let sounds = { ...SOUNDS, volume: 50, volumes: { "action-bar": 20, "action-bar-3": 40 } };
    const p = await bar(BAR(), { sounds: () => sounds, sound_bytes: [1, 2, 3], set_widget_volume: ({ widget, volume }) => void (sounds = { ...sounds, volumes: { ...sounds.volumes, [widget]: volume } }) }, { number: 3 });
    await p.tab("prefs");
    const line = p.q("[data-volume-line]");
    const [slider, said] = [line.querySelector("input"), line.querySelector(".bs-value")];
    assert.deepEqual([slider.dataset.volume, said.dataset.volumeFor], ["action-bar-3", "action-bar-3"]);
    assert.deepEqual([slider.value, said.textContent, slider.disabled], ["40", "40%", false]);
    // Over the sounds it's for, under the switch they all have.
    const rows = line.parentElement.children.filter((n) => n.classList.contains("bs-line"));
    assert.ok(rows[0].contains(p.$("bs-sounds-on")) && rows[1] === line);
    const hear = p.q('[data-hear="ended"]');
    await p.click(hear);
    assert.deepEqual(p.loud, [0.16], "0.8 as a file plays, half of it by the main volume, 40% of that");
    // Moved: heard at once, saved once it rests, and nothing of the bar's own is.
    slider.focus();
    for (const v of [60, 80]) await p.slide(slider, v);
    assert.equal(said.textContent, "80%");
    await p.click(hear);
    assert.equal(p.loud.at(-1), 0.32);
    assert.deepEqual(p.asked("set_widget_volume"), []);
    // (What's read meanwhile is from before.)
    await p.poll();
    assert.deepEqual([slider.value, said.textContent], ["80", "80%"]);
    await p.click(hear);
    assert.equal(p.loud.at(-1), 0.32);
    await p.wait(200);
    assert.deepEqual(p.asked("set_widget_volume"), [{ widget: "action-bar-3", volume: 80 }]);
    assert.deepEqual(p.asked("set_action_bar_setup"), []);
    // Muted: nothing's played, and it says so rather than that it couldn't.
    slider.value = "0";
    slider.fire("input");
    slider.fire("change");
    await flush();
    assert.deepEqual([said.textContent, p.asked("set_widget_volume").at(-1).volume], ["Muted", 0]);
    const played = p.loud.length;
    await p.click(hear);
    assert.equal(p.loud.length, played);
    assert.equal(p.text("bs-note"), "This bar's sounds are muted: their volume is at 0.");
    // Changed elsewhere: at once, but not under the hand, where it catches up once it's let go.
    sounds = { ...sounds, volumes: { "action-bar-3": 65 } };
    await p.tell("sounds-changed", null);
    assert.equal(slider.value, "0");
    slider.blur();
    await p.poll();
    assert.deepEqual([slider.value, said.textContent], ["65", "65%"]);
    assert.ok(p.$("bs-note").hidden, "muted no more, and no more said of it");
    sounds = { ...sounds, volumes: {} };
    await p.tell("sounds-changed", null);
    assert.deepEqual([slider.value, said.textContent], ["100", "100%"]);
    // Not while the page can't be seen.
    const asked = p.asked("sounds").length;
    p.doc.hidden = true;
    await p.tell("sounds-changed", null);
    assert.equal(p.asked("sounds").length, asked);
    // The bar's sounds off: still, as the rows under it. An app that says nothing of it: 100.
    const off = await bar(BAR({ sounds: { ...SETUP.sounds, off: true } }));
    const still = off.q("[data-volume-line]");
    assert.deepEqual([still.title, still.querySelector("input").disabled, still.querySelector("input").value], ["No effect: this bar's sounds are off", true, "100"]);
    assert.equal(off.q("[data-volume]").dataset.volume, "action-bar");
    assert.equal((await bar(BAR(), { sounds: () => Promise.reject("made-up refusal") })).q("[data-volume-for]").textContent, "100%");
  },

  async "the bar's icons: dragged, taken off, added, with gaps and rows"() {
    const p = await bar();
    const on = () => p.$("bs-on").querySelectorAll(".bs-pick");
    // The first dropped on the right half of the second, and the last before the first.
    await p.pointer(on()[0], "pointerdown", 17);
    await p.pointer(on()[0], "pointermove", 70);
    assert.ok(on()[0].classList.contains("dragging") && on()[1].classList.contains("drop-after"));
    await p.pointer(on()[0], "pointerup", 70);
    assert.deepEqual(last(p).setup.skills, [12, 11, 13]);
    await p.pointer(on()[2], "pointerdown", 97);
    await p.pointer(on()[2], "pointermove", 5);
    assert.ok(on()[0].classList.contains("drop-before"));
    await p.pointer(on()[2], "pointerup", 5);
    assert.deepEqual(last(p).setup.skills, [13, 12, 11]);
    await p.click(p.$("bs-on").querySelectorAll(".bs-pick")[0], { detail: 0 });
    assert.deepEqual(last(p).setup.skills, [12, 11]);
    await p.click(p.$("bs-active").children[2]);
    // One pressed and let go where it is comes off; by the keys too, and the focus stays near.
    await p.pointer(on()[1], "pointerdown", 57);
    await p.pointer(on()[1], "pointerup", 57);
    assert.deepEqual(last(p).setup.skills, [12, 13]);
    on()[1].focus();
    await p.click(on()[1], { detail: 0 });
    assert.deepEqual(last(p).setup.skills, [12]);
    assert.ok(p.$("bs-on").contains(p.doc.activeElement), "the keyboard's place is kept");
    // Added from below; one that's on it isn't added twice.
    const sent = p.asked("set_action_bar_setup").length;
    await p.click(p.$("bs-active").children[1]);
    assert.equal(p.asked("set_action_bar_setup").length, sent);
    await p.click(p.$("bs-stigma").children[0]);
    const [gap, row] = p.$("bs-on").querySelectorAll(".bs-add-mark");
    assert.deepEqual([gap.textContent, row.textContent], ["Gap", "Row"]);
    await p.click(gap);
    await p.click(p.$("bs-on").querySelectorAll(".bs-add-mark")[1]);
    assert.deepEqual(last(p).setup.skills, [12, 21, 1, 2]);
    assert.deepEqual(on().slice(2).map((b) => [b.textContent, b.title.split(" · ")[0]]), [["Gap", "A gap"], ["Row", "A new row"]]);
    // Effects: their own list, and none to pick with every one on.
    await p.click(p.q('#bs-tracks [data-v="buffs"]'));
    assert.ok(p.$("bs-on").hidden && !p.$("bs-effects-on").hidden && p.$("bs-skills").hidden && !p.$("bs-effects").hidden);
    assert.equal(p.text("bs-effects-head"), "Buffs on you in the last hour");
    await p.click(p.$("bs-effects-seen").children[0]);
    assert.deepEqual(last(p).setup.effects, [51, 52]);
    assert.equal(p.text("bs-effects-seen"), "All of them are on the bar.");
    await p.click(p.$("bs-all"));
    assert.equal(last(p).setup.all_effects, true);
    assert.ok(p.$("bs-effects").hidden && /Every buff on you/.test(p.text("bs-effects-on")));
  },

  async "stigmas you haven't equipped: hidden once they're known, and it says how many"() {
    const p = await bar(BAR({ hide_unequipped: true }));
    assert.equal(p.$("bs-stigma").children.length, 1);
    assert.equal(p.text("bs-stigma-head"), "Click to add. 1 not equipped is hidden");
    assert.ok(p.$("bs-stigmas-unknown").hidden);
    const unknown = await bar({ ...BAR({ hide_unequipped: true }), stigmas_known: false });
    assert.equal(unknown.$("bs-stigma").children.length, 2);
    assert.ok(!unknown.$("bs-stigmas-unknown").hidden);
  },

  async "the class's bars to go between: on the overlay, and where the launcher's list lacks one"() {
    const shown = async (view, widgets, at) => { const p = await bar(view, { widgets_shown: widgets }, at); return p.$("bs-bars").hidden ? null : p.$("bs-bars").children.map((b) => b.textContent); };
    const both = ["action-bar", "action-bar-2"];
    assert.deepEqual(await shown(BAR(), both, {}), ["Bar 1", "Bar 2"]);
    assert.equal(await shown({ ...BAR(), bars: [1] }, both, {}), null, "one alone is no choice");
    assert.equal(await shown(BAR(), both, { inside: true }), null, "the list beside it has them");
    assert.deepEqual(await shown(BAR(), ["action-bar"], { inside: true }), ["Bar 1", "Bar 2"], "one that's not on the overlay isn't in the list");
    const p = await bar();
    p.told.length = 0;
    // Buttons that each open another bar's settings, the one that's open pressed: no choice of
    // one, which the arrow keys would go along.
    assert.equal(p.$("bs-bars").getAttribute("role"), "group");
    assert.deepEqual(p.$("bs-bars").children.map((b) => [b.getAttribute("role"), b.getAttribute("aria-pressed")]), [[null, "true"], [null, "false"]]);
    await p.click(p.$("bs-bars").children[1]);
    assert.deepEqual(p.told, [{ type: "gc-open-settings", widget: "action-bar-2" }]);
  },

  async "removing a bar asks once more, and lets go of it by itself"() {
    const p = await bar(BAR(), { add_action_bar: 3 });
    p.told.length = 0;
    const words = () => [p.text("bs-remove"), p.$("bs-keep").hidden, p.$("bs-remove").classList.contains("sure")];
    assert.deepEqual(words(), ["Remove this bar", true, false]);
    await p.click(p.$("bs-remove"));
    assert.deepEqual(words(), ["Remove it for good", false, true]);
    await p.click(p.$("bs-keep"));
    assert.deepEqual(words(), ["Remove this bar", true, false]);
    await p.click(p.$("bs-remove"));
    await p.wait(3100);
    assert.deepEqual(words(), ["Remove this bar", true, false]);
    assert.deepEqual(p.asked("remove_action_bar"), []);
    await p.click(p.$("bs-remove"));
    await p.click(p.$("bs-remove"));
    assert.deepEqual(p.asked("remove_action_bar"), [{ bar: 1 }]);
    assert.deepEqual(p.told, [{ type: "gc-close-settings" }]);
    await p.click(p.$("bs-add"));
    assert.deepEqual(p.told.at(-1), { type: "gc-open-settings", widget: "action-bar-3" });
    assert.ok((await bar({ ...BAR(), bars: [1, 2, 3, 4, 5, 6] })).$("bs-add").hidden, "six are the most");
  },

  async "a list read again while something in it is pressed waits till it's let go"() {
    let view = BAR();
    const p = await bar(view, { action_bar_setup: () => view });
    const one = p.$("bs-active").children[3];
    await p.doc_("pointerdown", one);
    view = { ...BAR(), active: [skill(11), skill(12), skill(13), skill(14), skill(15)] };
    await p.poll();
    assert.ok(p.$("bs-active").contains(one), "still the one that's pressed");
    await p.doc_("pointerup", one);
    await p.wait(1);
    assert.equal(p.$("bs-active").children.length, 5);
  },

  async "this bar shown or not: set up first if it isn't, and its switch follows at once"() {
    let on = ["action-bar-2"];
    const p = await bar({ ...BAR(), exists: false }, { widgets_shown: () => on, toggle_widget: () => void (on = ["action-bar", "action-bar-2"]) });
    assert.match(p.text("bs-note"), /^Bar 1 isn't set up for this class yet/);
    assert.equal(p.$("bs-shown").getAttribute("aria-pressed"), "false");
    await p.click(p.$("bs-shown"));
    assert.deepEqual(p.calls.slice(-5).map(([c]) => c), ["set_action_bar_setup", "toggle_widget", "action_bar_setup", "widgets_shown", "sounds"]);
    assert.deepEqual(p.asked("toggle_widget"), [{ name: "action-bar" }]);
    assert.equal(p.$("bs-shown").getAttribute("aria-pressed"), "true");
  },

  async "the party frames' settings: in four groups, without brackets, each change sent whole"() {
    const p = await party();
    await plain(p, "party");
    await plain(await party({ ...PARTY, layout: "list" }, { learned_cleanses: 0 }), "party, a list");
    assert.deepEqual(p.all(".gk-label").map((h) => h.textContent), ["Layout", "HP", "Effects and cleanses", "Order"]);
    assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "appearance").sort(), ["learned_cleanses", "party_look"]);
    assert.equal(p.q('.bs-value[data-for="columns"]').textContent, "Fit");
    const sent = () => last(p, "set_party_look").look;
    let look = { ...PARTY };
    // What the tiles are filled in, by the names the app knows (PARTY_FILLS in widgets.rs).
    const fills = p.q('[data-key="fill"]').children;
    assert.deepEqual(fills.map((b) => [b.dataset.v, b.textContent]), [["class", "Class colours"], ["hp", "HP colour"], ["accent", "Accent"]]);
    assert.deepEqual(fills.map((b) => b.dataset.v), JSON.parse(`[${readFileSync(new URL("../src/widgets.rs", import.meta.url), "utf8").match(/PARTY_FILLS: \[&str; 3\] = \[([^\]]+)\]/)[1]}]`));
    for (const c of p.all(".bs-choice")) for (const b of c.children) {
      if (b.disabled) continue;
      await p.click(b);
      look = { ...look, [c.dataset.key]: b.dataset.v };
      assert.deepEqual(sent(), look);
      assert.deepEqual(c.children.filter((x) => x.getAttribute("aria-checked") === "true"), [b]);
    }
    for (const t of p.all(".bs-toggle")) {
      await p.click(t);
      look = { ...look, [t.dataset.key]: !look[t.dataset.key] };
      assert.deepEqual(sent(), look);
      assert.equal(t.getAttribute("aria-pressed"), String(look[t.dataset.key]));
    }
    // (The last of the layouts tried is the list, which has no tiles to a row.)
    assert.deepEqual(off(p), { "Per row": "In a grid only" });
    await p.click(p.q('[data-key="layout"] [data-v="grid"]'));
    assert.deepEqual(off(p), {});
    const n = p.asked("set_party_look").length;
    for (const v of [3, 5]) await p.slide(p.q('input[data-key="columns"]'), v);
    await p.wait(200);
    assert.equal(p.asked("set_party_look").length, n + 1);
    assert.deepEqual([sent().columns, p.q('.bs-value[data-for="columns"]').textContent], [5, "5"]);
    // Changed elsewhere, and what it has learned: forgotten.
    await p.tell("party-look", { ...PARTY, size: 150 });
    assert.equal(p.q('.bs-value[data-for="size"]').textContent, "150%");
    assert.equal(p.text("learned"), "12");
    p.answers.learned_cleanses = 0;
    await p.click(p.$("forget"));
    assert.equal(p.asked("forget_learned_cleanses").length, 1);
    assert.ok(p.text("learned") === "0" && p.$("forget").disabled);
  },

  "each row is the kit's, with a name; the seven pages' sheet is for the kit alone, and holds nothing none of them has"() {
    for (const f of ["barsettings.html", "partysettings.html"]) {
      const html = read(f);
      const lines = [...html.matchAll(/<div class="(bs-line[^"]*)"[^>]*>(.{0,30})/g)];
      assert.ok(lines.length > 12, f);
      for (const [all, cls, then] of lines) assert.ok(/\bgk-row\b/.test(cls) && then.startsWith('<span class="name"'), `${f}: ${all}`);
      for (const [all] of html.matchAll(/<(?:span|button)[^>]*class="bs-(?:choice|toggle|value)[^>]*>/g)) assert.match(all, /gk-(seg|switch|value)/, f);
      for (const [all] of html.matchAll(/<input type="range"[^>]*>/g)) assert.match(all, /class="gk-slider"/, f);
      assert.ok(!/ style="|<style/.test(html), f);
    }
    const css = read("barsettings.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{(.*)\}/g, "$1");
    const pages = ["bar", "party", "farm", "combattext", "attackdirection", "marketpins", "timerpin"].map((p) => `${p}settings`);
    for (const p of pages) {
      const html = read(`${p}.html`);
      assert.match(html, /<html lang="en" class="widget kit">/, p);
      assert.match(html, /href="barsettings\.css"/, p);
    }
    const said = pages.map((p) => read(`${p}.html`) + read(`${p}.js`)).join("\n") + read("timericons.js") + read("panel.js") + read("skillpicks.js");
    for (const [, s] of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
      for (const one of s.trim().split(/,\s*(?![^(]*\))/)) assert.match(one, /^html\.kit[ .:]/);
      for (const [, name] of s.matchAll(/\.([a-z][\w-]*)/g)) assert.ok(["kit", "in-shell"].includes(name) || new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(said), `no page has .${name}`);
    }
  },
});
