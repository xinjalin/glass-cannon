// The settings page run whole, as the page has it (its elements, and every script of its own in
// its order, with the shared theme.js and pagekit.js), around a stand-in for the app: what each
// tab draws and says, what each switch sends, the search, the keybinds, your sounds, and a
// widget's own settings in a frame. settingspage.test.mjs has what it does as it's shown and left.
// node crates/glass-cannon/ui-tests/settingslook.test.mjs (exits non-zero on a failure).
// Made-up names only.

import vm from "node:vm";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { APPEARANCE, Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    this.style.removeProperty = (k) => delete this.props[k];
    this.scrollTop = 0;
  }
  hasAttribute(k) { return k in this.attrs; }
  getClientRects() { return []; }
  // (The page has some 1,700 elements and looks for one of them often: in one list, and what a
  // selector asks for first looked for by name.)
  all(into = []) {
    for (const k of this.kids) if (typeof k !== "string") { into.push(k); k.all(into); }
    return into;
  }
  querySelectorAll(selector) {
    const one = /^\[([\w-]+)(?:="([^"]*)")?\]$|^\.([\w-]+)$/.exec(selector);
    if (!one) return super.querySelectorAll(selector);
    const [, attr, value, name] = one;
    return this.all().filter((n) => (attr ? attr in n.attrs && (value === undefined || n.attrs[attr] === value) : n.attrs.class && ` ${n.attrs.class} `.includes(` ${name} `)));
  }
  toggleAttribute(k, on) { if (on) this.attrs[k] = ""; else delete this.attrs[k]; }
  matches(s) { return this.closest(s) === this; }
  get previousElementSibling() { const all = this.parentElement.children; return all[all.indexOf(this) - 1] || null; }
  get ariaChecked() { return this.getAttribute("aria-checked"); }
  select() {}
  removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter((f) => f !== fn); }
}

const SOUNDS = () => ({ on: true, volume: 75, volumes: { "boss-warnings": 40, "combat-text": 0, "death-popup": 20 }, off: ["cubes"], alerts: { boss: "builtin:a", cube: "made-up.mp3" }, built_in: [{ id: "builtin:a", name: "Soft bell" }], files: [{ name: "made-up.mp3", uses: 1 }, { name: "another made-up.wav", uses: 0 }] });
// A computed colour: an element's own, else its theme's (theme.css); the page's root has the launcher's.
const FILLS = { night: "#c397d8", teal: "#124559", rose: "#f2a8a4" };
const colourOf = (n, name) => n?.props?.[name] ?? (n?.tag === "html" ? "#b8a7ff" : name === "--accent-fill" ? FILLS[n?.dataset?.theme] : undefined) ?? "";
const check = (text, level = "ok") => ({ level, text });
const STATUS = () => ({
  version: "0.0.0", npcap: check("1.80"), data: check("7,105 skills · 9,000 mobs & NPCs"), details: check("4,000 skills"), record: false, recording_now: false, scope: "party", auto_scope: true, party_size: 0,
  appearance: { ...APPEARANCE(), highlight: "self", bar_color: "theme", info_bar: false, quiet_notes: true, combat_power: true, odyle: true, fill_tint: false, row_motion: true, row_style: "blocks", glass: {}, ledger_look: "table", ledger_columns: ["crit", "back", "max"], skill_columns: ["damage", "share", "hits"] },
  refresh_ms: 500, boss_hp: true, boss_casts: true, boss_mechanics: true, boss_on_you: true, boss_timers: { look: "bars", learnt: true }, cubes_need_key: true, cube_keys: 3, timer_region: "eu", alert_lead_min: 5, pet_souls: true,
  widgets: ["meter", "target"], arranging: false, alert_sound: true, hide_after_s: 10, meter_hide_after_s: null, launcher_close: "ask", close_with_game: false, start_with_windows: { state: "off", path: null }, hide_for_menus: true, hide_for_arena: true, hide_for_loading: false,
  click_through: false, meter_fit: true, black_market_auto: true, history_keep: 200, inspect_lookups: true, inspect_own: false, inspect_ahead: true, inspect_grades: "pve", inspect_grading: "kisk", legion_lookups: true, battle_lookups: false,
  search_lookups: true, market_prices: false, update_lookups: true, legion_members: "aion2index", party_sort: "roster", menu_checks: [], menu_share: [80, 80], window_look: null, faction_artifacts: true, checklist_daily: true, invasion_from_game: true,
  hotkeys: [{ action: "arrange", what: "arrange the overlay", keys: "Ctrl+Shift+F10", default: "Ctrl+Shift+F10", state: "ready" }, { action: "show_hide", what: "show or hide the overlay", keys: "Alt+KeyE", default: "Alt+KeyE", state: "taken by another app (trying again)" }],
});
const LOOKS = {
  cooldowns_look: { look: "list", ready_right: false, size: 100, scale: "percent", bar: false },
  target_setup: { class_look: "name", rank_style: "title", hidden: ["cp"] },
  vitals_setup: { style: "solid", effect: "flames", numbers: "value", text_backing: "outline", text_at: "top", cast: "arc", roundness: 0, text_size: 100, width: 100, effect_strength: 100, effect_brightness: 100, effect_size: 100, effect_speed: 100, colours: { hp: "#123456" }, always_show: false, hide_full: false, trail: true, hp_warn: true, show_cast: true, hidden_arcs: ["mp"], arc_spots: { hp: "left-outer", stamina: "left-inner", mp: "right-outer", flight: "right-inner" }, rage_sound: "none" },
  cast_bar_setup: { style: "thin", ends: "round", time: "left", text_at: "above", effect: "match", thickness: 100, text_size: 100, icon: true, name: true, marks: true, always_show: false, effect_always: false, player_cast: true, colour: "" },
  death_popup_look: { who: "party", seconds: 8, hits: 5, effects: true, sound: true, sound_choice: "chime" },
};
// The shugo companion as the app has it at first (companion.rs).
const MATE = () => ({ home: "off", who: "scholar", size: "medium", sound: true, speaks: "touch", quiet: false, roams: "some", play_touch: false, at_launcher: null, at_overlay: null });

// What the app does with a change to the name styles (NameStyles in store.rs).
const NAMES = () => ({ on: true, you: true, party: true, style: "royal-gold", frame: "none", by_class: {} });
function restyleNames(a, { classCode, classStyle, classFrame, ...rest }) {
  const n = (a.name_styles = { ...NAMES(), on: false, ...a.name_styles, ...rest });
  if (classCode === undefined) return;
  const own = { style: "", frame: "", ...n.by_class[classCode], ...(classStyle === undefined ? {} : { style: classStyle }), ...(classFrame === undefined ? {} : { frame: classFrame }) };
  if (own.style || own.frame) n.by_class[classCode] = own;
  else delete n.by_class[classCode];
}

async function open({ frame = "", tab = null, change = {}, refuse = {}, hold = false, layout = null, stored = {}, mate = {}, more = {} } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null, hasFocus: () => true };
  const root = parse(read("settings.html"), doc, PageNode);
  root.classList.add("kit");
  root.classList.add("in-shell");
  const body = new PageNode("body", doc);
  const byId = new Map(root.all().filter((n) => n.id).map((n) => [n.id, n]));
  Object.assign(doc, {
    documentElement: root, body, activeElement: body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (t) => new PageNode(t, doc),
    createTextNode: (t) => t,
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
    removeEventListener() {},
  });
  const p = { doc, root, $: doc.getElementById, calls: [], status: { ...STATUS(), ...change }, sounds: SOUNDS(), mate: { ...MATE(), ...mate }, refuse, stored: { ...(tab ? { "settings-tab": tab } : {}), ...stored }, layout, saves: false, polls: [], timers: [], windowOn: {}, played: [] };
  const heard = {};
  let let_go;
  const waits = hold ? new Promise((r) => (let_go = r)) : null;
  p.answer = async () => { let_go(); await flush(); };
  const context = {
    console, document: doc, URLSearchParams, queueMicrotask,
    location: { search: frame ? `?frame=${frame}` : "", reload() {} },
    localStorage: { getItem: (k) => p.stored[k] ?? null, setItem: (k, v) => (p.stored[k] = String(v)) },
    setInterval: (fn) => p.polls.push(fn), clearInterval() {},
    setTimeout: (fn, ms = 0) => (ms ? p.timers.push([ms, fn]) : void setImmediate(fn)), clearTimeout: (n) => { if (n) p.timers[n - 1] = null; },
    getComputedStyle: (n) => ({ getPropertyValue: (name) => colourOf(n, name), marginBottom: "0" }),
    ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
    innerWidth: 1026, innerHeight: 712, performance,
    addEventListener: (type, fn) => (p.windowOn[type] ||= []).push(fn),
    postMessage() {}, ...more,
    __TAURI__: {
      core: {
        async invoke(cmd, args) {
          p.calls.push(args === undefined ? [cmd] : [cmd, JSON.parse(JSON.stringify(args))]);
          if (waits) await waits;
          // (With `slow`, a name style's change is done when the test says so.)
          if (p.slow && cmd === "set_name_styles") await new Promise((r) => p.slow.push(r));
          if (p.refuse[cmd]) throw p.refuse[cmd];
          const answer = { settings_status: p.status, sounds: p.sounds, list_fonts: [{ name: "Launcher", mono: false }, { name: "Made Mono", mono: true }, { name: "Made Sans", mono: false }], export_setup: "C:\\made-up\\setup.json", create_shortcuts: "added to Desktop", set_vitals: LOOKS.vitals_setup, ...LOOKS }[cmd];
          if (cmd === "hud_layout") return structuredClone(p.layout);
          if (cmd === "set_companion") for (const [k, v] of Object.entries(args.change)) p.mate[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = v;
          if (cmd === "companion_setup" || cmd === "set_companion") return structuredClone(p.mate);
          // (With `saves` a change is kept, as the app does it.)
          if (cmd === "set_appearance" && p.saves) for (const [k, v] of Object.entries(args.change)) p.status.appearance[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = v;
          if (cmd === "set_widget_glass") delete p.status.appearance.glass[args.name];
          if (cmd === "set_name_styles") restyleNames(p.status.appearance, args.change);
          if (cmd === "class_icon") return p.noIcons ? null : `data:image/webp;base64,${args.code}`;
          if (cmd === "set_appearance" || cmd === "set_widget_glass" || cmd === "set_name_styles") return structuredClone(p.status.appearance);
          return answer === undefined ? null : structuredClone(answer);
        },
      },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({ setAlwaysOnTop: async () => {} }) },
    },
  };
  context.window = context;
  context.parent = context;
  vm.createContext(context);
  for (const [, f] of read("settings.html").matchAll(/<script src="([^"]+)"/g)) {
    if (f !== "inshell.js") vm.runInContext(read(f), context, { filename: f });
  }
  for (const fn of doc.on.DOMContentLoaded || []) fn();
  await flush();
  const at = (n) => (typeof n === "string" ? p.$(n) : n);
  return Object.assign(p, {
    context,
    tabOf: (name) => root.querySelector(`#tabs [data-tab="${name}"]`),
    panel: (name) => p.$(`tab-${name}`),
    open: () => root.querySelectorAll(".tab-panel").filter((n) => n.classList.contains("active")).map((n) => n.dataset.tab),
    async click(n) { at(n).focus(); at(n).click(); await flush(); },
    async key(n, key, more = {}) { const e = at(n).fire("keydown", { key, ...more }); await flush(); return e; },
    // A key pressed, as the window hears it first.
    async press(code, more = {}) {
      for (const fn of p.windowOn.keydown || []) fn({ code, key: code, preventDefault() {}, stopPropagation() {}, ...more });
      await flush();
    },
    async poll() { for (const fn of p.polls) fn(); await flush(); },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
    // The timers of `ms` still running.
    running: (ms) => p.timers.filter((t) => t && t[0] === ms).length,
    async wait(ms) { for (const [i, t] of p.timers.entries()) if (t && t[0] === ms) { p.timers[i] = null; t[1](); } await flush(); },
    async type(words) { p.$("search").value = words; p.$("search").focus(); p.$("search").fire("input"); await flush(); },
    // The rows a search shows, by name; and their groups' labels.
    found: () => root.querySelectorAll(".gk-row, .check, .st-theme-line").filter((n) => !n.closest(".st-framed") && !n.closest("[data-miss]") && n.querySelector(".key")).map((n) => n.querySelector(".key").textContent),
    sent: () => p.calls.splice(0).filter(([c]) => c !== "settings_status" && c !== "sounds"),
  });
}
const NO_BRACKETS = (p, when) => {
  for (const n of p.root.all()) {
    for (const words of [n.kids.filter((k) => typeof k === "string").join(""), n.title, n.getAttribute("aria-label") || "", n.getAttribute("placeholder") || ""]) assert.doesNotMatch(words, /\[[^\]]*\]/, `${when}: ${words}`);
  }
};
const says = (n, ...words) => { for (const w of words) assert.ok(n.textContent.includes(w), `says "${w}": ${n.textContent.slice(0, 200)}`); };
const on = (n) => n.getAttribute("aria-pressed");
// What the font menu says of the font called Launcher.
const LAUNCHER_FONTS = "The launcher's own: Sora for words, JetBrains Mono for figures 0123";
// The meter's Columns tab, in its frame, with the Ledger style on; and what's in a list of columns.
async function ledger(more = {}, layout = null) {
  const p = await open({ frame: "meter", layout, stored: { "settings-meter-tab": "columns" }, change: { appearance: { ...STATUS().appearance, row_style: "ledger", ...more } } });
  p.saves = true;
  p.calls.length = 0;
  return p;
}
// The meter's Names tab, in its frame, with name styles on.
async function named(more = {}, appearance = {}) {
  const p = await open({ frame: "meter", stored: { "settings-meter-tab": "names" }, change: { appearance: { ...STATUS().appearance, name_styles: { ...NAMES(), ...more }, ...appearance } } });
  p.asked = p.calls.splice(0);
  return p;
}
// The page's catalogue; a box's tiles, and the one that's picked; a class's row: its two lists, and
// what its own name and icon are drawn in.
const { NAME_STYLES, NAME_FRAMES } = new Function(`${read("namestyles.js")}\nreturn { NAME_STYLES, NAME_FRAMES };`)();
const tiles = (p, id) => p.$(id).children.filter((b) => b.tag === "button");
const tile = (p, id, value) => tiles(p, id).find((b) => b.dataset.value === value);
const pickedTile = (p, id) => tiles(p, id).filter((b) => b.ariaChecked === "true").map((b) => b.dataset.value).join();
const wears = (n) => [n.querySelector(".name").getAttribute("data-name-style"), n.querySelector(".cf").getAttribute("data-frame")];
const classRow = (p, name) => p.$("ns-classes").children.find((r) => r.querySelector(".name").textContent === name);
const pickIn = async (list, value) => { list.value = value; list.fire("change"); await flush(); };
const keys = (p, id) => p.$(id).children.filter((b) => b.tag === "button").map((b) => b.dataset.key);
const words = (p, id) => p.$(id).children.map((b) => b.textContent);
const chip = (p, id, key) => p.$(id).children.find((b) => b.dataset.key === key);
const TABS = ["appearance", "overlay", "alerts", "keybinds", "general"];
// Every widget that sounds, in the order of the Volume group, by the name it has there.
const VOLUMES = [
  ["boss-warnings", "Boss warnings"], ["cubes", "Hidden cubes"], ["timers", "World timers"],
  ["action-bar", "Action bar 1"], ...[2, 3, 4, 5, 6].map((n) => [`action-bar-${n}`, `Action bar ${n}`]),
  ["vitals", "Vitals arcs"], ["status-effects", "Status effects"],
  ["combat-text", "Combat text: damage dealt"], ["combat-text-taken", "Combat text: damage taken"], ["combat-text-healed", "Combat text: healing received"], ["combat-text-heals", "Combat text: healing done"],
  ["market-pins", "Market pins"], ["death-popup", "Death popup"],
  // (No widget, and last: the companion.)
  ["companion", "Shugo companion"],
];
// The volume slider of a widget: in the alerts tab, or (`framed`) in its own sound box. What a
// volume says, and a slider moved to a percent, then let go.
const slider = (p, widget, framed = false) => p.root.querySelectorAll(`[data-volume="${widget}"]`).find((n) => !!n.closest(".st-framed") === framed);
const loud = (n) => [n.value, n.closest(".line").querySelector(".gk-value").textContent];
const move = (n, percent) => { n.focus(); n.value = String(percent); n.fire("input"); };
const letGo = async (n) => { n.fire("change"); await flush(); };
// What's heard from now on: each choice with its notes and its gain, or a bare chime.
function listenTo(p, could = true) {
  const heard = [];
  p.context.hearChoice = async (choice, notes, gain) => (heard.push([choice, notes, gain]), could);
  p.context.chime = (...with_) => (heard.push(["the chime", ...with_]), could);
  return heard;
}

// Each switch: its row, its command, and what it's sent when what's saved is `was`.
const SWITCHES = [
  ["hide-for-menus", "hide_for_menus", "set_hide_for_menus"], ["hide-for-arena", "hide_for_arena", "set_hide_for_arena"], ["hide-for-loading", "hide_for_loading", "set_hide_for_loading"], ["click-through", "click_through", "set_click_through"],
  ["alert-sound", "alert_sound", "set_alert_sound"], ["pet-souls", "pet_souls", "set_pet_souls"],
  ["inspect-lookups", "inspect_lookups", "set_inspect_lookups"], ["inspect-ahead", "inspect_ahead", "set_inspect_ahead"], ["inspect-own", "inspect_own", "set_inspect_own"], ["legion-lookups", "legion_lookups", "set_legion_lookups"],
  ["battle-lookups", "battle_lookups", "set_battle_lookups"], ["search-lookups", "search_lookups", "set_search_lookups"], ["market-prices", "market_prices", "set_market_prices"], ["update-lookups", "update_lookups", "set_update_lookups"],
  ["close-with-game", "close_with_game", "set_close_with_game"], ["black-market-auto", "black_market_auto", "set_black_market_auto"], ["checklist-daily", "checklist_daily", "set_checklist_daily"],
  ["boss-hp", "boss_hp", "set_boss_hp"], ["boss-casts", "boss_casts", "set_boss_casts"], ["boss-mechanics", "boss_mechanics", "set_boss_mechanics"], ["boss-on-you", "boss_on_you", "set_boss_on_you"], ["cubes-need-key", "cubes_need_key", "set_cubes_need_key"],
  ["meter-fit", "meter_fit", "set_meter_fit"], ["faction-artifacts", "faction_artifacts", "set_faction_artifacts"], ["invasion-from-game", "invasion_from_game", "set_invasion_from_game"],
];
// Each choice of one, by its data name, what's sent for one of its values.
const CHOICES = [
  ["theme-choice", "teal", "set_appearance", { change: { theme: "teal" } }], ["backdrop-choice", "clear", "set_appearance", { change: { backdrop: "clear" } }], ["text-edge", "outline", "set_appearance", { change: { textEdge: "outline" } }],
  ["color-amount", "quiet", "set_appearance", { change: { colorAmount: "quiet" } }], ["color-amount", "bold", "set_appearance", { change: { colorAmount: "bold" } }], ["line-strength", "strong", "set_appearance", { change: { lineStrength: "strong" } }],
  ["fade-choice", "30", "set_hide_after", { seconds: 30 }], ["meter-fade", "same", "set_meter_hide_after", { seconds: null }], ["meter-fade", "120", "set_meter_hide_after", { seconds: 120 }],
  ["launcher-close", "end", "set_launcher_close", { close: "end" }], ["inspect-grades", "all", "set_inspect_grades", { mode: "all" }], ["inspect-grading", "aion2index", "set_inspect_grading", { system: "aion2index" }],
  ["legion-members", "kisk", "set_legion_members", { source: "kisk" }], ["history-keep", "0", "set_history_keep", { keep: 0 }],
  ["scope-choice", "auto", "set_scope", { scope: null }], ["scope-choice", "mine", "set_scope", { scope: "mine" }], ["refresh-choice", "100", "set_refresh", { ms: 100 }], ["highlight-choice", "all", "set_appearance", { change: { highlight: "all" } }],
  ["row-style-choice", "tower", "set_appearance", { change: { rowStyle: "tower" } }], ["party-sort", "gs_desc", "set_party_sort", { sort: "gs_desc" }], ["region-choice", "kr", "set_timer_region", { region: "kr" }], ["lead-choice", "15", "set_alert_lead", { minutes: 15 }],
  ["tf-value", "frame", "set_target_setup", { change: { classLook: "frame" } }], ["dp-who", "me", "set_death_popup_look", { look: { ...LOOKS.death_popup_look, who: "me" } }],
];

// What's saved, for each choice: the setting it's read from, and the value its button has.
const SAVED = [
  ["fade-choice", "hide_after_s"], ["meter-fade", "meter_hide_after_s", (v) => (v === "same" ? null : Number(v))], ["launcher-close", "launcher_close"], ["history-keep", "history_keep"], ["inspect-grades", "inspect_grades"],
  ["inspect-grading", "inspect_grading"], ["legion-members", "legion_members"], ["party-sort", "party_sort"], ["region-choice", "timer_region"], ["lead-choice", "alert_lead_min"], ["refresh-choice", "refresh_ms"],
];

await run({
  async "as it loads it asks the app what it always asked, once each, and changes nothing"() {
    const p = await open();
    // (companion_setup: the companion's group is on the page, and it's no part of settings_status.)
    assert.deepEqual(p.calls.map(([c]) => c).sort(), ["cast_bar_setup", "companion_setup", "cooldowns_look", "death_popup_look", "settings_status", "sounds", "target_setup", "vitals_setup"]);
    p.calls.length = 0;
    await p.poll();
    assert.deepEqual(p.calls, [["settings_status"]]);
  },

  async "till the app has answered no switch says on or off"() {
    const p = await open({ hold: true });
    for (const n of p.root.querySelectorAll(".opt")) assert.equal(n.getAttribute("aria-pressed"), null, n.textContent);
    says(p.$("check-npcap"), "…");
    await p.answer();
    // (All but what only does something: Arrange, Add, Set up, the resets.)
    const unknown = p.root.querySelectorAll(".opt").filter((n) => n.querySelector(".gk-switch") && n.getAttribute("aria-pressed") === null);
    assert.deepEqual(unknown.map((n) => n.textContent), []);
  },

  async "each tab draws its settings as they're saved"() {
    const p = await open();
    assert.deepEqual(p.open(), ["appearance"]);
    assert.deepEqual(p.root.querySelectorAll("#tabs [data-tab]").filter((b) => !b.hidden).map((b) => b.textContent), ["Appearance", "Overlay", "Alerts", "Keybinds", "General"]);
    says(p.panel("appearance"), "theme", "Night", "Seafoam light", "Your own", "Accent", "class colours", "Gladiator", "Elementalist", "Font size", "14 px", "Cascadia Mono", "Text opacity", "100%", "Depressed", "Frosted", "Tint", "60%",
      "The size is for the overlay and the launcher's pages. The font, the colours and the edge are the overlay's. The font called Launcher is the launcher's own two: one for words, one for figures.");
    assert.equal(p.root.querySelector('[data-theme-choice="night"]').ariaChecked, "true");
    assert.equal(p.root.querySelectorAll("[data-theme-choice]").filter((b) => b.ariaChecked === "true").length, 1);
    for (const id of ["part-accent", "part-numbers", "part-lines", "part-fills", "part-good", "part-warning", "part-danger", "part-hp", "part-mp", "part-background", "text-colours"]) assert.equal(p.$(id).children.find((b) => b.ariaChecked === "true").textContent, "Theme", id);
    says(p.panel("overlay"), "Hide for game menus", "Fade outside combat", "With them", "Arrange", "Vitals arcs", "Status effects", "Healing received", "Market pins", "launcher's Widgets page");
    assert.deepEqual(p.root.querySelectorAll("[data-widget]").filter((b) => on(b) === "true").map((b) => b.dataset.widget), ["meter", "target"]);
    assert.equal(p.root.querySelectorAll("[data-widget]").length, 26);
    says(p.panel("alerts"), "Alert sound", "Main volume", "75%", "Boss warning", "World timer", "made-up.mp3", "Played by 1 thing", "Nothing plays it yet", "Add a sound", "Pet souls");
    says(p.panel("keybinds"), "Arrange the overlay", "Show or hide the overlay", "Taken by another app", "puts back the default");
    says(p.panel("general"), "Npcap", "1.80", "7,105 skills", "v0.0.0", "Xinjalin", "Closing the launcher", "Everything", "Record fights", "Saves packets", "Export", "Reset appearance");
    for (const [id, field] of SWITCHES) assert.equal(on(p.$(id)), String(STATUS()[field]), id);
    NO_BRACKETS(p, "as it opens");
  },

  async "each online switch has its site by it, in sight"() {
    const p = await open();
    const site = (id) => p.$(id).querySelector(".st-site").textContent;
    assert.deepEqual(["inspect-lookups", "inspect-ahead", "legion-lookups", "battle-lookups", "search-lookups", "market-prices"].map(site), ["aion2.plaync.com", "aion2.plaync.com", "kisk.app, aion2index.com", "kisk.app", "aion2index.com", "A2-Tracker"]);
    says(p.$("update-lookups"), "GitHub");
    says(p.$("update-hint"), "Asks GitHub's public release list when the launcher opens; sends nothing about you; never downloads anything");
    // Six things: the titles that count them are right.
    for (const id of ["inspect-lookups", "legion-lookups"]) assert.match(p.$(id).title, /one of the six things/);
  },

  async "a click on a switch sends the other of what's saved, that alone, and reads again"() {
    const p = await open();
    for (const [id, field, cmd] of SWITCHES) {
      p.calls.length = 0;
      await p.click(id);
      assert.deepEqual(p.calls[0], [cmd, { on: !p.status[field] }]);
      assert.ok(p.calls.slice(1).every(([c]) => c === "settings_status" || (id === "alert-sound" && c === "sounds")), id);
      p.status[field] = !p.status[field];
      await p.poll();
      assert.equal(on(p.$(id)), String(p.status[field]), id);
    }
    p.calls.length = 0;
    await p.click("record");
    await p.click(p.root.querySelector('[data-widget="pets"]'));
    await p.click("arrange-overlay");
    await p.click("quiet-notes");
    assert.deepEqual(p.sent(), [["set_record", { record: true }], ["toggle_widget", { name: "pets" }], ["hud_edit", { on: true }], ["set_appearance", { change: { quietNotes: false } }]]);
    p.status.arranging = true;
    await p.poll();
    says(p.$("arrange-overlay"), "Done");
  },

  async "Start with Windows is drawn as Windows has it, and says what's in its way"() {
    const p = await open();
    const row = p.$("start-with-windows");
    const note = p.$("start-note");
    // In the launcher's group, just above Close with the game, with what it does right under it.
    const all = row.parentElement.children;
    assert.equal(row.closest(".box").querySelector("legend").textContent, "launcher");
    assert.deepEqual(all.slice(all.indexOf(row), all.indexOf(row) + 3), [row, note, p.$("close-with-game")]);
    assert.ok(note.classList.contains("hint"));
    const seen = (n) => !n.closest("[hidden]");
    const said = () => note.querySelectorAll("span").filter((n) => seen(n) && n.id !== "start-ways" && n.textContent).map((n) => n.textContent);
    const ways = () => note.querySelectorAll("button").filter(seen).map((b) => b.textContent);
    const wear = async (start, more = {}) => {
      Object.assign(p.status, { start_with_windows: start, ...more });
      await p.poll();
      return [on(row), row.disabled, row.classList.contains("off"), said(), ways()];
    };
    const does = "Glass Cannon starts minimised when you sign in to Windows.";
    const closes = "With Close with the game on, it closes after your first game session and is not there for the next until you start it.";
    const other = "C:\\made-up\\glass cannon 1.0\\glass-cannon.exe";
    assert.deepEqual(await wear({ state: "off" }), ["false", false, false, [does], []]);
    assert.deepEqual(await wear({ state: "on" }), ["true", false, false, [does], []]);
    // Closing with the game matters only to one that starts by itself.
    assert.deepEqual(await wear({ state: "on" }, { close_with_game: true }), ["true", false, false, [does, closes], []]);
    assert.deepEqual(await wear({ state: "off" }), ["false", false, false, [does], []]);
    // Turned off in Windows, only Windows turns it on again.
    assert.deepEqual(await wear({ state: "disabled" }), ["false", true, true, [does, "Turned off in Windows' startup settings"], ["Open startup settings"]]);
    // Another copy's (or one that's gone): off, with its path whole. A click here still makes it this one's.
    assert.deepEqual(await wear({ state: "elsewhere", path: other }), ["false", false, false, [does, "Windows' startup entry is for another copy:", other], ["Use this copy", "Remove"]]);
    const long = `C:\\${"made-up\\".repeat(32)}glass-cannon.exe`;
    assert.deepEqual(await wear({ state: "too_long", path: long }), ["false", true, true, [does, "Windows takes no startup entry over 260 characters, and this copy's path is too long for one. Move Glass Cannon to a folder with a shorter path:", long], []]);
    // (No path told: no colon before nothing.)
    assert.match((await wear({ state: "too_long", path: null }))[3].at(-1), /shorter path$/);
    // Every way the app can say it stands (startup.rs) has its words here, and no other.
    const rust = readFileSync(new URL("../src/startup.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n").split("#[cfg(test)]")[0];
    const states = new Set([...rust.matchAll(/(?:Status::of\(|state: )"(\w+)"/g)].map((m) => m[1]));
    assert.deepEqual([...states].sort(), vm.runInContext("Object.keys(START_SAYS).sort().join()", p.context).split(","));
    // Not read, it's neither on nor off; nor with an app that says nothing of it, or something new.
    for (const start of [{ state: "unreadable" }, undefined, { state: "made-up" }]) assert.deepEqual(await wear(start), [null, true, true, [does, "Couldn't read Windows' startup entry, so whether this is on isn't known"], []]);
    assert.deepEqual(await wear({ state: "on" }, { close_with_game: false }), ["true", false, false, [does], []], "and all of it goes again");
    NO_BRACKETS(p, "start with Windows");
  },

  async "Start with Windows asks for a change only on a click, and shows what Windows has after it"() {
    const p = await open();
    const row = p.$("start-with-windows");
    // Drawn from every state, and asked again: nothing is written by itself.
    for (const state of ["off", "on", "disabled", "elsewhere", "too_long", "unreadable"]) {
      p.status.start_with_windows = { state, path: "C:\\made-up\\glass-cannon.exe" };
      await p.poll();
    }
    assert.deepEqual(p.sent().filter(([c]) => /start/.test(c)), []);
    const now = async (state) => {
      p.status.start_with_windows = { state, path: "C:\\made-up\\glass-cannon.exe" };
      await p.poll();
      p.calls.length = 0;
    };
    for (const [state, id, want] of [["off", "start-with-windows", true], ["on", "start-with-windows", false], ["elsewhere", "start-with-windows", true], ["elsewhere", "start-use", true], ["elsewhere", "start-remove", false]]) {
      await now(state);
      // (What Windows has once it's done.)
      p.status.start_with_windows = { state: want ? "on" : "off" };
      await p.click(id);
      assert.deepEqual(p.calls, [["set_start_with_windows", { on: want }], ["settings_status"]], `${state}: ${id}`);
      assert.equal(on(row), String(want), `${state}: ${id}`);
      // The two buttons go with what they were for: the keys are on the switch then.
      assert.equal(p.doc.activeElement, row, `${state}: ${id}`);
    }
    await now("disabled");
    await p.click("start-open");
    assert.deepEqual(p.sent(), [["open_windows_startup_settings"]]);
    for (const state of ["disabled", "too_long", "unreadable"]) {
      await now(state);
      await p.click(row);
      assert.deepEqual(p.sent(), [], state);
    }
    // One that Windows won't take is said, and the switch stays as it is.
    await now("off");
    p.refuse.set_start_with_windows = "Windows wouldn't add the startup entry";
    await p.click(row);
    says(p.$("message"), "Windows wouldn't add the startup entry");
    assert.equal(on(row), "false");
    await now("disabled");
    p.refuse.open_windows_startup_settings = "Windows' settings didn't open";
    await p.click("start-open");
    says(p.$("message"), "Windows' settings didn't open");
    // A reset takes it out as well, and says so.
    assert.match(p.$("reset-all").title, /Start with Windows off\. Kept: /);
  },

  async "what Windows refused of Start with Windows is said till a later try works, and nothing else said goes with it"() {
    const p = await open();
    const line = () => [p.$("message").textContent, p.$("message").classList.contains("bad")];
    const no = "Windows wouldn't change its list of startup apps: Access is denied. (os error 5)";
    p.refuse.set_start_with_windows = no;
    await p.click("start-with-windows");
    await p.poll();
    assert.deepEqual(line(), [no, true], "said, and not gone by itself");
    await p.click("start-with-windows");
    assert.deepEqual(line(), [no, true], "refused again");
    // It works: the switch is on, and nothing says it isn't.
    delete p.refuse.set_start_with_windows;
    p.status.start_with_windows = { state: "on" };
    await p.click("start-with-windows");
    assert.deepEqual([on(p.$("start-with-windows")), ...line()], ["true", "", false]);
    // The way to Windows' own settings, the same.
    p.status.start_with_windows = { state: "disabled" };
    await p.poll();
    p.refuse.open_windows_startup_settings = "Windows' settings didn't open";
    await p.click("start-open");
    assert.deepEqual(line(), ["Windows' settings didn't open", true]);
    delete p.refuse.open_windows_startup_settings;
    await p.click("start-open");
    assert.deepEqual(line(), ["", false]);
    // What another setting said since stays.
    p.status.start_with_windows = { state: "off" };
    await p.poll();
    p.refuse.set_start_with_windows = no;
    await p.click("start-with-windows");
    p.refuse.create_shortcuts = "made up: no desktop";
    await p.click("shortcut");
    const [other] = line();
    assert.match(other, /made up: no desktop/);
    delete p.refuse.set_start_with_windows;
    await p.click("start-with-windows");
    assert.deepEqual(line(), [other, true]);
  },

  async "Start with Windows is the best match for what it's looked for by, its note with it"() {
    const p = await open();
    for (const words of ["start", "startup", "windows", "boot", "sign in", "start with windows"]) {
      await p.type(words);
      assert.ok(p.found().includes("Start with Windows"), `${words}: ${p.found()}`);
      assert.equal(p.root.querySelector(".found").id, "start-with-windows", words);
      assert.equal(p.$("start-note").hasAttribute("data-miss"), false, words);
    }
    await p.type("merchant");
    assert.equal(p.$("start-note").hasAttribute("data-miss"), true);
  },

  async "a click on a choice sends that one; less and more send the next step"() {
    const p = await open();
    for (const [name, value, cmd, args] of CHOICES) {
      p.calls.length = 0;
      await p.click(p.root.querySelector(`[data-${name}="${value}"]`));
      assert.deepEqual(p.sent(), [[cmd, args]], `${name} ${value}`);
    }
    for (const id of ["font-up", "font-down", "opacity-up", "text-op-down", "parts-reset"]) await p.click(id);
    assert.deepEqual(p.sent().map(([, { change }]) => change), [{ fontSize: 15 }, { fontSize: 13 }, { opacity: 65 }, { textOpacity: 90 }, { backgroundColor: "theme", accentColor: "theme", numberColor: "theme", lineColor: "theme", fillColor: "theme", okColor: "theme", warnColor: "theme", badColor: "theme", hpColor: "theme", mpColor: "theme" }]);
    assert.equal(p.$("text-op-up").disabled, true);
    // Going past them with the arrows deletes no fights, and opens no colour picker.
    assert.equal(p.root.querySelector("[data-history-keep]").parentElement.dataset.arrows, "go");
    await p.key(p.root.querySelector('[data-history-keep="0"]'), "ArrowLeft");
    assert.deepEqual(p.sent(), []);
    for (const row of p.root.querySelectorAll(".swatches")) assert.equal(row.dataset.arrows, "go");
    await p.key(p.root.querySelector('[data-launcher-close="ask"]'), "ArrowRight");
    assert.deepEqual(p.sent(), [["set_launcher_close", { close: "minimise" }]]);
  },

  async "of each choice the saved one is picked, and no other"() {
    const p = await open();
    for (const [name, field, read] of SAVED) {
      const buttons = p.root.querySelectorAll(`[data-${name}]`);
      assert.ok(buttons.length > 1, name);
      for (const b of buttons) {
        const value = b.getAttribute(`data-${name}`);
        p.status[field] = read ? read(value) : typeof STATUS()[field] === "number" ? Number(value) : value;
        await p.poll();
        assert.deepEqual(buttons.filter((x) => x.ariaChecked === "true").map((x) => x.getAttribute(`data-${name}`)), [value], name);
      }
    }
  },

  async "where the market's prices come from: a button for each source the app has, the picked one marked; a click sends that one alone, never the switch; it follows the Market page; an app that tells none has no row"() {
    const sources = [{ id: "a2-tracker", name: "A2-Tracker", online: true, credit: "A2-Tracker's public view. Lowest asks, not sales" }, { id: "yours", name: "Your prices", online: false, credit: "what you paid, asked or typed in yourself. Not market prices" }];
    const old = await open({ tab: "general" });
    assert.ok(old.$("market-from-row").hidden);
    says(old.$("market-site"), "A2-Tracker");
    const p = await open({ tab: "general", change: { market_prices: false, market_price_source: "yours", market_price_sources: sources } });
    const buttons = () => p.$("market-from").children;
    const picked = () => buttons().map((b) => [b.textContent, b.getAttribute("aria-checked")]);
    assert.ok(!p.$("market-from-row").hidden);
    assert.deepEqual(picked(), [["A2-Tracker", "false"], ["Your prices", "true"]]);
    says(p.$("market-site"), "Your prices: no site");
    assert.equal(p.$("market-prices").getAttribute("aria-pressed"), "false", "the switch is its own");
    p.calls.length = 0;
    await p.click(buttons()[0]);
    assert.deepEqual(p.calls, [["set_market_price_source", { source: "a2-tracker", on: null }], ["settings_status"]]);
    // Picked, or turned on, on the Market page: read again.
    for (const event of ["market-price-source", "market-prices"]) {
      p.calls.length = 0;
      p.status.market_price_source = "a2-tracker";
      await p.tell(event, null);
      assert.deepEqual(p.calls, [["settings_status"]], event);
    }
    assert.deepEqual(picked(), [["A2-Tracker", "true"], ["Your prices", "false"]]);
    says(p.$("market-site"), "A2-Tracker");
  },

  async "the preview is the overlay's look as it's saved, not the launcher's"() {
    const p = await open();
    const box = p.$("preview");
    assert.deepEqual([box.dataset.theme, box.dataset.backdrop, box.dataset.highlight, box.dataset.bars, box.props["--alpha"]], ["night", "tinted", "self", "theme", "0.60"]);
    assert.equal(box.props["--accent"], undefined, "a theme's own colours are theme.css's");
    Object.assign(p.status.appearance, { theme: "#ff0000", line_color: "#010203", bar_color: "#fefefe", font: "Made Sans", text_color: "#00ff00" });
    await p.poll();
    assert.deepEqual([box.dataset.theme, box.dataset.bars, box.props["--accent-fill"], box.props["--line-base"], box.props["--bar"], box.props["--text"]], ["custom", "custom", "#ff0000", "#010203", "#fefefe", "rgba(0, 255, 0, 1.000)"]);
    assert.match(box.props["--mono"], /^"Made Sans", /);
    Object.assign(p.status.appearance, { theme: "teal", line_color: "theme", bar_color: "rose", font: 'x"; }', text_color: "theme" });
    await p.poll();
    assert.deepEqual([box.dataset.theme, box.dataset.bars, box.props["--accent-fill"], box.props["--line-base"], box.props["--bar"], box.props["--text"]], ["teal", "rose", undefined, undefined, undefined, undefined]);
    assert.match(box.props["--mono"], /^"Cascadia Mono"/);
    assert.equal(box.dataset.font, "own");
    // The launcher's two: this page's own, so nothing by that name is looked for.
    p.status.appearance.font = "Launcher";
    await p.poll();
    assert.deepEqual([box.dataset.font, box.props["--mono"]], ["launcher", "var(--sans)"]);
    // The light theme on clear glass turns to its dark side, as a widget does; not in your own text colour.
    Object.assign(p.status.appearance, { theme: "seafoam-light", backdrop: "clear" });
    await p.poll();
    assert.deepEqual([box.dataset.theme, box.dataset.own], ["seafoam", ""]);
    p.status.appearance.text_color = "#102030";
    await p.poll();
    assert.deepEqual([box.dataset.theme, box.dataset.own], ["seafoam-light", "text dark"]);
    // It's the meter: a glass of the meter's own goes before the overall one; another widget's doesn't.
    Object.assign(p.status.appearance, { text_color: "theme", backdrop: "tinted", glass: { meter: "clear", party: "frosted" } });
    await p.poll();
    assert.deepEqual([box.dataset.theme, box.dataset.backdrop], ["seafoam", "clear"]);
    Object.assign(p.status.appearance, { backdrop: "clear", glass: { meter: "tinted" } });
    await p.poll();
    assert.deepEqual([box.dataset.theme, box.dataset.backdrop], ["seafoam-light", "tinted"]);
    // The target's tag, what's cast, and the two mode buttons as the meter has them on auto.
    assert.deepEqual([...box.querySelectorAll(".st-hud-mode")].map((n) => n.textContent), ["Autoparty", "Dmg"]);
    assert.equal(box.querySelector(".st-hud-now").textContent, "party");
    says(box.querySelector(".st-hud-cast"), "Slam", "0.8s");
    // See-through highlight, and under half a tint its words as they are then.
    const classes = () => ["fill-tint", "thin-fill"].filter((c) => box.classList.contains(c));
    assert.deepEqual(classes(), []);
    Object.assign(p.status.appearance, { fill_tint: true, opacity: 60 });
    await p.poll();
    assert.deepEqual(classes(), ["fill-tint"]);
    p.status.appearance.opacity = 45;
    await p.poll();
    assert.deepEqual(classes(), ["fill-tint", "thin-fill"]);
    // Its rows are blocks whatever yours are: said with any other style.
    assert.equal(p.$("preview-note").hidden, true);
    p.status.appearance.row_style = "cards";
    await p.poll();
    assert.deepEqual([p.$("preview-note").hidden, p.$("preview-note").textContent], [false, "Drawn as Blocks. Your rows: Cards"]);
    p.status.appearance.row_style = "blocks";
    await p.poll();
    assert.equal(p.$("preview-note").hidden, true);
    // Each theme's tile is in its own colours.
    for (const b of p.root.querySelectorAll("[data-theme-choice]")) assert.equal(b.querySelector(".st-art").dataset.theme, b.dataset.themeChoice);
  },

  async "each of the four colours says what it's for, and is found by it"() {
    const p = await open();
    const said = (name) => {
      const row = p.$(`part-${name}`).closest(".line");
      return `${row.querySelector(".name").title} | ${row.querySelector("small").textContent}`;
    };
    for (const [name, ...jobs] of [["accent", /[Hh]eadings/, /signs/, /what's picked/, /thin bars.*casts and cooldowns/], ["numbers", /main figures/, /percents/, /ready or about to run out keeps/], ["lines", /[Ee]dges/, /empty part of bars/], ["fills", /rows/, /tag/, /mode buttons/, /timers' bars/]]) for (const job of jobs) assert.match(said(name), job, name);
    // A job is one colour's: no buttons in the accent any more, no bars' empty part in the fills.
    assert.doesNotMatch(said("accent"), /button/);
    await p.type("cooldowns bars");
    assert.ok(p.found().includes("Accent"));
  },

  async "how much colour, how strong the lines, and the status and bar colours: under its colours, each sent alone, drawn as saved and found by a search"() {
    const p = await open();
    const picked = (name) => p.root.querySelectorAll(`[data-${name}]`).filter((b) => b.ariaChecked === "true").map((b) => b.getAttribute(`data-${name}`));
    assert.deepEqual([picked("color-amount"), picked("line-strength")], [["themed"], ["normal"]]);
    // In their places: the amount first, the strength right after the lines, the rest a group of its own.
    const rows = (legend) => p.panel("appearance").querySelectorAll(".box").find((b) => b.querySelector("legend").textContent === legend).querySelectorAll(".key").map((k) => k.textContent);
    assert.deepEqual(rows("its colours"), ["Colour amount", "Accent", "Numbers", "Lines", "Line strength", "Fills", "Back to the theme"]);
    assert.deepEqual(rows("status and bars"), ["Good", "Warning", "Danger", "HP bars", "MP bars"]);
    // An app that has never heard of them says nothing: what they are at first.
    for (const k of ["color_amount", "line_strength", "ok_color", "hp_color"]) delete p.status.appearance[k];
    await p.poll();
    assert.deepEqual([picked("color-amount"), picked("line-strength"), p.$("part-good").children[0].ariaChecked], [["themed"], ["normal"], "true"]);
    Object.assign(p.status.appearance, { color_amount: "bold", line_strength: "faint", hp_color: "#123456" });
    await p.poll();
    assert.deepEqual([picked("color-amount"), picked("line-strength")], [["bold"], ["faint"]]);
    // A colour of one's own is on the last swatch.
    assert.deepEqual([p.$("part-hp").children.at(-1).ariaChecked, p.$("part-hp").children.at(-1).props["--swatch"]], ["true", "#123456"]);
    p.calls.length = 0;
    for (const [name, key] of [["good", "okColor"], ["warning", "warnColor"], ["danger", "badColor"], ["hp", "hpColor"], ["mp", "mpColor"]]) {
      const all = p.$(`part-${name}`).children;
      assert.deepEqual([all.length, all[0].textContent], [8, "Theme"], name);
      await p.click(all[1]);
      await p.click(all[0]);
      const [first, back] = p.sent();
      assert.match(first[1].change[key], /^#[0-9a-f]{6}$/);
      assert.deepEqual([Object.keys(first[1].change), back], [[key], ["set_appearance", { change: { [key]: "theme" } }]], name);
    }
    // The first of the three is the set for red-green colour blindness, and says so; as light as
    // they're made on dark glass, so what's picked is what's drawn.
    for (const name of ["good", "warning", "danger"]) {
      assert.match(p.$(`part-${name}`).children[1].title, /colour blindness/, name);
      assert.match(p.$(`part-${name}`).closest(".line").querySelector(".name").title, /blue, orange and magenta.*red-green colour blindness/, name);
      for (const b of p.$(`part-${name}`).children.slice(1, -1)) assert.equal(p.context.readable(b.dataset.value), b.dataset.value, b.title);
    }
    // The set's blue is no theme's Numbers: what's good would look like any other figure.
    const numbers = [...read("theme.css").matchAll(/--accent-2: (#[0-9a-f]{6});/g)].map((m) => m[1]);
    const lab = (h) => {
      const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
      return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7825967 * m - 0.808675766 * s];
    };
    const good = p.$("part-good").children[1].dataset.value;
    assert.ok(numbers.length > 10);
    for (const n of numbers) assert.ok(Math.hypot(...lab(good).map((x, i) => x - lab(n)[i])) > 0.12, `${good} beside ${n}`);
    // An action bar's green and red don't follow them: the two that would seem to say so.
    for (const name of ["good", "danger"]) assert.match(p.$(`part-${name}`).closest(".line").querySelector(".name").title, /action bars have colours of their own for ready, buffs and cooldowns, in each bar's settings under Style/i, name);
    for (const [words, name] of [["quiet", "Colour amount"], ["bold", "Colour amount"], ["faint", "Line strength"], ["line strength", "Line strength"], ["colour blind", "Good"], ["ready", "Good"], ["soon", "Warning"], ["danger", "Danger"], ["wipe", "Danger"], ["hp", "HP bars"], ["mana", "MP bars"]]) {
      await p.type(words);
      assert.ok(p.found().includes(name), `${words}: ${p.found()}`);
    }
    // Which to take is said beside them, and in a search for that; not in any other.
    const how = p.$("states-hint");
    assert.match(how.textContent, /colour blindness.*the first colour of each/);
    for (const [words, shown] of [["colour blind", true], ["colorblind", true], ["deuteranopia", true], ["wipe", false], ["hp", false], ["", true]]) {
      await p.type(words);
      assert.equal(!how.hasAttribute("data-miss"), shown, words);
    }
    // The button that puts them back says how far it reaches before it's clicked, in any width.
    const back = p.$("parts-reset").closest(".line").querySelector("small");
    assert.match(back.textContent, /status and bar colours, and the glass's/);
    assert.ok(!back.classList.contains("st-roomy"));
    assert.match(p.$("parts-reset").title, /Colour amount, Line strength, a theme's Ornaments and the class colours stay/);
  },

  async "a theme's ornaments: under the themes, there only while the theme has some, each choice sent alone, and found by a search while they're there"() {
    const p = await open();
    const row = p.$("ornaments-row");
    const all = row.querySelectorAll("[data-ornaments]");
    const picked = () => all.filter((b) => b.ariaChecked === "true").map((b) => b.dataset.ornaments);
    const wear = async (change) => {
      Object.assign(p.status.appearance, change);
      await p.poll();
    };
    assert.deepEqual(all.map((b) => [b.dataset.ornaments, b.textContent]), [["none", "None"], ["trim", "Trim"], ["regalia", "Regalia"]]);
    // In the themes' own box, right after them; and gone in the page as it's written, so that it
    // doesn't flash by with another theme.
    assert.equal(row.closest(".box").querySelector("legend").textContent, "theme");
    assert.equal(row.previousElementSibling, p.$("themes").closest(".line"));
    assert.match(read("settings.html"), /<div id="ornaments-row"[^>]* hidden>/);
    const having = [];
    for (const b of p.root.querySelectorAll("[data-theme-choice]")) {
      await wear({ theme: b.dataset.themeChoice });
      if (!row.hidden) having.push(b.dataset.themeChoice);
    }
    assert.deepEqual(having, ["tier1", "elyos", "asmodian", "daeva"]);
    // Their tiles are the last of them, Atreia's three beside each other in that order.
    assert.deepEqual(p.root.querySelectorAll("[data-theme-choice]").slice(-4).map((b) => [b.dataset.themeChoice, b.textContent]), [["tier1", "Tier 1"], ["elyos", "Elyos"], ["asmodian", "Asmodian"], ["daeva", "Daeva"]]);
    await wear({ theme: "#e9bf55" });
    assert.equal(row.hidden, true, "a colour of one's own");
    // An app that has never heard of them says nothing: all of them. Else what's saved.
    delete p.status.appearance.ornaments;
    await wear({ theme: "tier1" });
    assert.deepEqual(picked(), ["regalia"]);
    for (const b of all) {
      await wear({ ornaments: b.dataset.ornaments });
      assert.deepEqual(picked(), [b.dataset.ornaments]);
      p.calls.length = 0;
      await p.click(b);
      assert.deepEqual(p.sent(), [["set_appearance", { change: { ornaments: b.dataset.ornaments } }]]);
    }
    // Its tip says what each of them is. It's no colour: the colours' button leaves it be.
    for (const word of ["None: ", "Trim: ", "Regalia: "]) assert.ok(row.querySelector(".name").title.includes(word), word);
    p.calls.length = 0;
    await p.click(p.$("parts-reset"));
    assert.ok(!("ornaments" in p.sent()[0][1].change));
    // The word on the page's root (theme.js, on a widget's page) makes no button of the page.
    assert.match(read("settings.js"), /"button\[data-ornaments\]"/);
    for (const words of ["ornaments", "ornamnets", "crest", "guild", "tier 1", "gems", "swords", "trim", "regalia"]) {
      await p.type(words);
      assert.ok(p.found().includes("Ornaments"), `${words}: ${p.found()}`);
    }
    // With another theme it isn't found; what has them is. Picked there, it's found at once.
    await p.type("regalia");
    await wear({ theme: "night" });
    assert.deepEqual([p.found(), p.$("no-results").hidden], [[], false]);
    await wear({ theme: "tier1" });
    assert.deepEqual([p.found(), p.$("no-results").hidden], [["Ornaments"], true]);
    await wear({ theme: "night" });
    await p.type("ornaments");
    // (And the button whose tip says it leaves them be.)
    assert.deepEqual(p.found(), ["Theme", "Back to the theme"]);
    await p.type("");
    await wear({ theme: "tier1" });
    assert.deepEqual([row.hidden, row.hasAttribute("data-miss")], [false, false]);
  },

  async "each theme's ornaments are said in its own words, and found by them"() {
    const p = await open();
    const row = p.$("ornaments-row");
    const wear = async (theme) => {
      p.status.appearance.theme = theme;
      await p.poll();
    };
    // Every theme that has them has its words, and no other.
    const [having, worded] = ["ORNAMENTS", "ORNAMENT_WORDS"].map((list) => vm.runInContext(`Object.keys(${list}).join()`, p.context));
    assert.equal(worded, having);
    const said = () => [row.querySelector(".name").title, row.querySelector("small").textContent, ...row.querySelectorAll("[data-ornaments]").map((b) => b.title)];
    const seen = [];
    // (From one to the next with no other theme between them, and back.)
    for (const [theme, its, others] of [["tier1", [/guild's crest/, /crowns/], /Elyos|Asmodian|wing/], ["elyos", [/Elyos/, /winged sword/], /guild|crest|crown|Asmodian|spear/], ["asmodian", [/Asmodians/, /crossed spears/], /guild|crest|crown|Elyos|sword/], ["daeva", [/Daevas/, /half a plume beside half a shard/, /tower/], /guild|crest|crown|Elyos|Asmodian|sword|spear/], ["tier1", [/guild's crest/], /Elyos|Asmodian|Daeva/]]) {
      await wear(theme);
      const all = said();
      assert.ok(all.every(Boolean), `${theme}: ${all.join(" | ")}`);
      for (const what of its) assert.match(all.join(" "), what, theme);
      assert.doesNotMatch(all.join(" "), others, theme);
      for (const level of ["None: ", "Trim: ", "Regalia: "]) assert.ok(all[0].includes(level), `${theme}: ${level}`);
      // (Nothing of a side's stands over a widget's edge: its sigil is in the glass alone.)
      if (theme !== "tier1") {
        assert.match(all[0], /faint in the glass of the meter and the target/, theme);
        assert.doesNotMatch(all.join(" "), /\bwings?\b|tuft|room above|over the meter/, theme);
      }
      seen.push(all.join("|"));
    }
    assert.equal(seen[4], seen[0]);
    // A search goes by the words of the theme that's on, as it's changed among what's found.
    await p.type("guild crest");
    assert.ok(p.found().includes("Ornaments"));
    await wear("asmodian");
    assert.ok(!p.found().includes("Ornaments"), String(p.found()));
    for (const words of ["ornaments", "spears", "shards", "sigil"]) {
      await p.type(words);
      assert.ok(p.found().includes("Ornaments"), `${words}: ${p.found()}`);
    }
    // The three themes are found by the name they share.
    for (const words of ["atreia", "faction", "elyos", "asmodian", "daeva"]) {
      await p.type(words);
      assert.ok(p.found().includes("Theme"), `${words}: ${p.found()}`);
    }
  },

  async "the preview wears the states' and HP bars' colours, the lines' strength and the amount"() {
    const p = await open();
    const box = p.$("preview");
    says(box.querySelector(".st-hud-hp"), "62%", "enrage 1:12", "best 44K");
    assert.ok(box.querySelector(".st-hud-died"));
    assert.deepEqual([box.dataset.lines, box.dataset.amount, box.props["--ok"], box.props["--hp"]], [undefined, undefined, undefined, undefined]);
    Object.assign(p.status.appearance, { ok_color: "#4490ff", bad_color: "#f14ba1", hp_color: "#4fb46a", line_strength: "strong", color_amount: "quiet" });
    await p.poll();
    assert.deepEqual([box.dataset.lines, box.dataset.amount, box.props["--ok"], box.props["--warn"], box.props["--bad"], box.props["--hp"]], ["strong", "quiet", "#4490ff", undefined, "#f14ba1", "#4fb46a"]);
    // The page round it is the launcher's: none of it there.
    assert.deepEqual([p.root.dataset.lines, p.root.dataset.amount, p.root.props["--ok"], p.root.props["--hp"]], [undefined, undefined, undefined, undefined]);
    Object.assign(p.status.appearance, { ok_color: "theme", bad_color: "theme", hp_color: "theme", line_strength: "normal", color_amount: "themed" });
    await p.poll();
    assert.deepEqual([box.dataset.lines, box.dataset.amount, box.props["--ok"], box.props["--hp"]], [undefined, undefined, undefined, undefined]);
    // A theme that has none of its own has theme.css's, said again on the preview (the page's are the launcher's).
    const first = read("theme.css").match(/^:root \{([^]*?)^\}/m)[1], here = read("settings.css").match(/:where\(\.st-preview, \.st-art\) \{([^}]*)\}/)[1];
    for (const v of ["--ok", "--warn", "--bad", "--hp", "--mp"]) assert.equal(here.match(new RegExp(`${v}: ([^;]+);`))[1], first.match(new RegExp(`${v}: ([^;]+);`))[1], v);
  },

  "the preview is quiet and bold by the widgets' own sums"() {
    const sheet = read("widgets.css").replace(/\/\*[^]*?\*\//g, ""), here = read("settings.css").replace(/\/\*[^]*?\*\//g, "");
    const quiet = here.match(/\[data-amount="quiet"\]:not\(\[data-own~="lines"\]\) > \.st-hud \{ --line-base: var\(--hud-1\);([^}]*)\}/)[1];
    const its = sheet.match(/\n\[data-amount="quiet"\]:not\(\[data-own~="lines"\]\)[^{]*\{([^}]*)\}/)[1];
    for (const what of ["line", "ground"]) {
      const sum = its.match(new RegExp(`--${what}-by: ([^;]+);`))[1];
      assert.ok(quiet.includes(`--hud-${what}: ${sum};`), `${what}: ${sum}`);
    }
    const tag = (css, at) => css.match(new RegExp(`\\[data-amount="quiet"\\] \\.${at} \\{([^}]*)\\}`))[1].trim();
    assert.equal(tag(here, "st-hud-boss").replaceAll("--hud-w", "--w").replaceAll("--hud-1", "--t1"), tag(sheet, "boss"));
    const thicker = sheet.match(/\[data-amount="bold"\][^{]*\{[^}]*--thicker: ([^;]+);/)[1];
    assert.ok(here.includes(`--hud-top: var(--accent); --hud-thicker: ${thicker};`), thicker);
    // The target's name among dark words: a deeper accent, as the meter's.
    const deep = sheet.match(/\[data-amount="bold"\]:is\(([^)]*)\) \{ --title: ([^;]+); \}/);
    const name = here.match(/\[data-amount="bold"\]:is\(([^)]*)\) \.st-hud-target \{ color: ([^;]+); \}/);
    assert.deepEqual([name[1], name[2]], [deep[1], deep[2].replace("--mark", "--accent").replace("--pole", "--hud-pole")]);
  },

  "the preview's bars lie on Atreia's darker grounds by theme.css's own sums"() {
    const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, ""), here = read("settings.css").replace(/\/\*[^]*?\*\//g, "");
    const its = (sum) => sum.replaceAll("--ground-by", "--hud-ground").replaceAll("--card-rgb", "--hud-card").replaceAll("--empty", "--hud-empty").replaceAll("var(--w)", "var(--hud-w)");
    // The empty part of the Daevas' bars, with a glass and with none.
    const track = theme.match(/\[data-theme="daeva"\][^{}]*\{ --track: ([^;]+); \}/)[1];
    assert.ok(here.includes(`--hud-track: ${its(track)}; }`), track);
    const empty = theme.match(/\[data-theme="daeva"\]\[data-backdrop="clear"\][^{}]*\{ --empty: ([\d.]+); \}/)[1];
    assert.ok(here.includes(`.st-preview[data-theme="daeva"][data-backdrop="clear"] > .st-hud { --hud-empty: ${empty}; }`), empty);
    // The slot under the blocks and thin bars of the two pale themes, with none.
    const [, who, slot] = theme.match(/\n:root(:is\([^)]*\)\[data-backdrop="clear"\]) \{ --slot: ([^;]+); \}/);
    assert.ok(here.includes(`.st-preview${who} > .st-hud { --hud-slot: ${its(slot)}; }`), `${who} ${slot}`);
  },

  async "a class colour of yours is marked, and one button puts all back"() {
    const p = await open();
    const [first] = p.$("class-colours").children;
    assert.equal(p.$("class-colours").children.at(-1).hidden, true);
    p.status.appearance.class_palette = { 11: "#111111" };
    await p.poll();
    assert.deepEqual([first.props["--swatch"], first.classList.contains("yours"), first.title], ["#111111", true, "Gladiator: #111111 (yours) · click to pick another colour"]);
    const reset = p.$("class-colours").children.at(-1);
    assert.deepEqual([reset.hidden, reset.textContent], [false, "Reset"]);
    await p.click(reset);
    assert.deepEqual(p.sent().at(-1), ["set_appearance", { change: { classPalette: {} } }]);
  },

  async "the search counts what it shows, and nothing of the widgets' own settings"() {
    const p = await open();
    await p.type("boss");
    const found = p.found();
    assert.equal(p.$("search-count").textContent, `${found.length} settings`);
    for (const name of ["Boss warnings", "Boss timers", "Boss warning", "Boss on you"]) assert.ok(found.includes(name), name);
    assert.ok(p.$("scroll").classList.contains("gk-panel"));
    // A tab with nothing found has no name standing there, the Meter's among them.
    assert.ok(p.panel("meter").hasAttribute("data-miss"));
    // (Appearance has some since HP bars and Warning say they're the boss's too.)
    assert.ok(p.panel("keybinds").hasAttribute("data-miss"));
    for (const box of p.root.querySelectorAll(".st-framed .box")) assert.ok(box.hasAttribute("data-miss"));
    await p.type("roundness");
    assert.deepEqual([p.$("search-count").textContent, p.$("no-results").hidden], ["0 settings", false]);
    says(p.$("no-results"), "Nothing matches", "Widgets page");
    await p.type("kisk");
    assert.deepEqual(p.found(), ["Legion lists", "Battles", "Gear grades against", "Gear grades by", "Legion members from"]);
    await p.type("alrt snd");
    assert.equal(p.root.querySelector(".found").id, "alert-sound");
    await p.key("search", "Enter");
    assert.equal(p.doc.activeElement.id, "alert-sound");
    assert.deepEqual(p.sent().filter(([c]) => c.startsWith("set_")), []);
  },

  async "a search leaves every name as it was"() {
    const p = await open();
    const names = () => p.root.querySelectorAll(".key").map((k) => k.textContent);
    const before = names();
    assert.ok(before.includes("Boss warning") && before.includes("World timer"));
    await p.type("boss");
    assert.deepEqual(p.root.querySelectorAll("mark").map((m) => m.textContent).filter((t) => t !== "Boss"), []);
    await p.click("search-clear");
    assert.deepEqual([names(), p.$("search-clear").hidden, p.$("scroll").classList.contains("gk-panel"), p.doc.activeElement.id], [before, true, false, "search"]);
    // With its widget's sound off an alert says so, and says what it is again after.
    const cube = p.root.querySelectorAll('[data-sound-alert="cube"]').find((n) => !n.closest(".st-framed")).closest(".line");
    says(cube, "Hidden cube", "Its widget's own sound is off");
  },

  async "a found tab's name opens it, and so does the launcher"() {
    const p = await open();
    await p.type("kisk");
    await p.click(p.root.querySelector('[data-to-tab="general"]'));
    assert.deepEqual([p.open(), p.$("search").value, p.stored["settings-tab"]], [["general"], "", "general"]);
    await p.type("boss");
    p.context.clearSearch(false);
    p.context.showTab("alerts");
    assert.deepEqual([p.open(), p.$("search").value], [["alerts"], ""]);
    // One with nothing of its own isn't opened.
    p.context.showTab("meter");
    assert.deepEqual(p.open(), ["appearance"]);
    assert.deepEqual((await open({ tab: "meter" })).open(), ["appearance"]);
    assert.deepEqual((await open({ tab: "general" })).open(), ["general"]);
  },

  async "sent to a tab it's on that one, and a search left in the box goes first; a widget's panel isn't sent anywhere"() {
    const p = await open();
    await p.type("boss");
    await p.tell("settings-tab", "alerts");
    assert.deepEqual([p.open(), p.$("search").value, p.stored["settings-tab"]], [["alerts"], "", "alerts"]);
    await p.tell("settings-tab", "no such tab");
    assert.deepEqual(p.open(), ["appearance"]);
    const panel = await open({ frame: "meter", tab: "alerts" });
    await panel.tell("settings-tab", "general");
    assert.equal(panel.stored["settings-tab"], "alerts");
  },

  async "the keys go from tab to tab in sight, round"() {
    const p = await open();
    const been = [];
    for (let i = 0; i < 5; i += 1) { await p.key(p.doc.activeElement === p.doc.body ? p.tabOf("appearance") : p.doc.activeElement, "ArrowRight"); been.push(...p.open()); }
    assert.deepEqual(been, ["overlay", "alerts", "keybinds", "general", "appearance"]);
    await p.key(p.doc.activeElement, "End");
    assert.deepEqual(p.open(), ["general"]);
    await p.key(p.doc.activeElement, "Tab", { ctrlKey: true, shiftKey: true });
    assert.deepEqual(p.open(), ["keybinds"]);
  },

  async "a keybind shows its keys as caps, and is picked by pressing them"() {
    const p = await open({ tab: "keybinds" });
    const rows = () => p.$("hotkeys").children;
    const caps = (row) => row.querySelectorAll(".gk-key").map((k) => k.textContent);
    assert.deepEqual(rows().map(caps), [["Ctrl", "Shift", "F10"], ["Alt", "E"]]);
    const [first] = rows();
    await p.poll();
    assert.ok(rows()[0] === first, "read again and the same: the row stays, with the keys or the pointer on it");
    await p.click(first);
    says(rows()[0], "Press the new keys");
    // How it's done is said once: beside them, or under them where a search shows them alone.
    says(p.panel("keybinds"), "one of those four alone");
    assert.equal(p.$("hotkeys-hint").hidden, true);
    assert.ok(p.doc.activeElement === rows()[0]);
    p.calls.length = 0;
    await p.press("KeyG", { ctrlKey: true });
    assert.deepEqual(p.sent(), [["set_hotkey", { action: "arrange", keys: "Ctrl+KeyG" }], ["pause_hotkeys", { on: false }]]);
    assert.equal(p.$("hotkeys-hint").hidden, true);
    p.refuse.set_hotkey = "show or hide the overlay already uses Alt+KeyE";
    await p.click(rows()[0]);
    await p.press("KeyE", { altKey: true });
    assert.deepEqual([p.$("hotkeys-hint").hidden, p.$("hotkeys-hint").textContent], [false, "Show or hide the overlay already uses Alt+KeyE"]);
    await p.click(rows()[0]);
    await p.press("Escape");
    assert.deepEqual(caps(rows()[0]), ["Ctrl", "Shift", "F10"]);
    await p.type("arrange");
    await p.click(rows()[0]);
    assert.equal(p.$("hotkeys-hint").hidden, false);
    says(p.$("hotkeys-hint"), "one of those four alone", "Esc keeps the old ones, Delete puts back the default");
  },

  async "a sound of yours is deleted by the second click, or kept"() {
    const p = await open({ tab: "alerts" });
    const row = () => p.$("sound-files").querySelector(".st-file");
    const button = (words) => row().querySelectorAll("button").find((b) => b.textContent === words || b.title.startsWith(words));
    await p.click(button("Delete it"));
    assert.deepEqual([p.sent().filter(([c]) => c === "delete_sound"), !!button("Keep")], [[], true]);
    await p.click(button("Keep"));
    assert.equal(button("Click again"), undefined);
    await p.click(button("Delete it"));
    await p.wait(4000);
    assert.equal(button("Click again"), undefined, "it asks for a few seconds");
    // Asked, kept and asked again: the first ask's few seconds are over with it.
    await p.click(button("Delete it"));
    await p.click(button("Keep"));
    assert.equal(p.running(4000), 0);
    await p.click(button("Delete it"));
    assert.equal(p.running(4000), 1);
    await p.click(button("Keep"));
    await p.click(button("Delete it"));
    await p.click(button("Click again"));
    assert.deepEqual(p.sent().filter(([c]) => c === "delete_sound"), [["delete_sound", { name: "made-up.mp3" }]]);
    p.sounds.files = [];
    await p.context.refreshSounds();
    says(p.$("sound-files"), "None yet", "Add a sound");
    NO_BRACKETS(p, "with no sounds");
  },

  async "an alert's list has the chime, none, the built-in ones and yours, and sends the one picked"() {
    const p = await open();
    const sel = p.root.querySelector('select[data-sound-alert="boss"]');
    assert.deepEqual([sel.value, sel.all().filter((n) => n.tag === "option").map((n) => n.textContent).slice(0, 5)], ["builtin:a", ["Chime", "None", "Soft bell", "made-up.mp3", "another made-up.wav"]]);
    sel.value = "none";
    sel.fire("change");
    await flush();
    assert.deepEqual(p.sent().at(-1), ["set_sound_choice", { alert: "boss", sound: "none" }]);
  },

  async "a reset asks once more, and lets go of it by itself"() {
    const p = await open({ tab: "general" });
    p.calls.length = 0;
    for (const [id, cmd, said] of [["reset", "reset_appearance", "The appearance is back to the defaults"], ["reset-all", "reset_settings", "Settings and keybinds are back to the defaults"]]) {
      const word = () => p.$(id).querySelector(".state");
      await p.click(id);
      assert.deepEqual([p.sent(), word().textContent, word().classList.contains("sure")], [[], "Sure? Reset", true]);
      await p.wait(3000);
      assert.deepEqual([word().textContent, word().classList.contains("sure")], ["Reset", false]);
      p.refuse = {};
      LOOKS.reset_appearance = p.status.appearance;
      await p.click(id);
      await p.click(id);
      delete LOOKS.reset_appearance;
      assert.deepEqual(p.sent(), [[cmd]]);
      assert.equal(p.$("message").textContent, said);
      assert.match(p.$("message").className, /\bok\b/);
    }
    // What was said goes with the tab it was said on.
    p.context.showTab("overlay");
    assert.equal(p.$("message").textContent, "");
  },

  async "what's wrong is said in words, on the tab, in the status and under the tabs"() {
    const p = await open({ tab: "general", change: { npcap: check("not installed (npcap.com)", "bad"), details: check("missing: no skill tooltips", "warn"), recording_now: true } });
    const sign = p.tabOf("general").querySelector(".tab-dot");
    assert.deepEqual([sign.hidden, sign.classList.contains("bad"), p.tabOf("general").title], [false, true, "A status check needs a look"]);
    says(p.$("check-npcap"), "not installed (npcap.com)");
    assert.match(p.$("check-npcap").className, /\bgk-state bad\b/);
    says(p.$("record-hint"), "Applies next time you open the meter (now recording)");
    p.refuse.settings_status = "the settings couldn't be read";
    await p.poll();
    assert.deepEqual([p.$("message").textContent, /\bbad\b/.test(p.$("message").className)], ["The settings couldn't be read", true]);
    delete p.refuse.settings_status;
    await p.poll();
    assert.equal(p.$("message").textContent, "", "gone once they are");
    await p.click("shortcut");
    await p.poll();
    assert.equal(p.$("message").textContent, "Added to Desktop");
    // What was said since an error isn't taken for it.
    p.refuse.settings_status = "the settings couldn't be read";
    await p.poll();
    await p.click("shortcut");
    delete p.refuse.settings_status;
    await p.poll();
    assert.equal(p.$("message").textContent, "Added to Desktop");
  },

  "the message stands after what scrolls, so that no row moves as it comes"() {
    const html = read("settings.html");
    assert.ok(html.indexOf('id="message"') > html.indexOf('id="no-results"'));
    assert.doesNotMatch(html.slice(html.indexOf("<header"), html.indexOf("</header>")), /id="message"/);
  },

  "the mark on the best match isn't drawn with what draws a status check's light"() {
    assert.match(read("pagekit.css"), /\.gk-state::before \{/);
    assert.match(read("settings.css"), /\.found::after \{/);
    assert.doesNotMatch(read("settings.css"), /\.found::before/);
  },

  async "what deletes fights says so in sight, and the main switch isn't said to be off"() {
    const p = await open();
    const row = p.root.querySelector("[data-history-keep]").closest(".line");
    const all = row.parentElement.children;
    const hint = all[all.indexOf(row) + 1];
    assert.ok(hint.classList.contains("hint") && !hint.hidden && !hint.classList.contains("st-roomy"));
    says(hint, "deletes the oldest fights at once");
    assert.doesNotMatch(p.$("alert-sound").querySelector("small").textContent, /^Off\b/);
  },

  async "the alert sound switch names all it turns off, the combat text's hits too"() {
    const p = await open();
    const says = p.$("alert-sound").title;
    assert.match(says, /^Everything that sounds: /);
    for (const what of ["boss warning", "hidden cube", "world timer", "action bars", "status effects", "combat text", "Rage alert", "price alerts", "death popup", "shugo companion"]) assert.ok(says.includes(what), what);
  },

  async "the volume group: the main one, then every widget that sounds, each with its slider, its percent and its name"() {
    const p = await open({ tab: "alerts" });
    const box = p.$("main-volume").closest(".box");
    assert.equal(box.querySelector("legend").textContent, "volume");
    says(box.querySelector(".hint"), "a share of the main one", "its settings too");
    const rows = box.querySelectorAll(".gk-row");
    assert.deepEqual(rows.map((r) => r.querySelector(".key").textContent), ["Main volume", ...VOLUMES.map(([, name]) => name)]);
    assert.deepEqual(rows.slice(1).map((r) => r.querySelector("input").dataset.volume), VOLUMES.map(([id]) => id));
    assert.deepEqual(rows.slice(1).map((r) => r.querySelector(".gk-value").dataset.volumeFor), VOLUMES.map(([id]) => id));
    // The app's own list (sounds.rs), as its parts say it.
    const rust = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
    assert.match(rust("sounds.rs"), /const OTHER_VOLUMES: \[&str; 4\] = \["vitals", "status-effects", "death-popup", crate::marketpins::WIDGET\];/);
    assert.match(rust("actionbar.rs"), /pub const BARS: \w+ = 6;/);
    assert.match(rust("companion.rs"), /pub const VOLUME: &str = "companion";/);
    const range = (n) => ["type", "min", "max", "step"].map((k) => n.getAttribute(k)).join(" ");
    assert.equal(range(p.$("main-volume")), "range 5 100 5");
    for (const n of p.root.querySelectorAll("[data-volume]")) {
      assert.equal(range(n), "range 0 100 5", n.dataset.volume);
      assert.ok(n.classList.contains("gk-slider") && n.getAttribute("aria-label") && n.closest(".gk-row.slide"), n.dataset.volume);
      // (Those are what the setups' tests and panels go by.)
      assert.ok(!n.hasAttribute("data-key") && !n.hasAttribute("data-for"), n.dataset.volume);
    }
    assert.deepEqual(loud(p.$("main-volume")), ["75", "75%"]);
    const drawn = Object.fromEntries(VOLUMES.map(([id]) => [id, loud(slider(p, id))]));
    assert.deepEqual([drawn["boss-warnings"], drawn["combat-text"], drawn["death-popup"], drawn.vitals], [["40", "40%"], ["0", "Muted"], ["20", "20%"], ["100", "100%"]]);
    assert.equal(p.root.querySelectorAll("[data-volume-choice]").length, 0, "the five buttons are gone");
  },

  async "the main volume is heard and saved as it's let go; moving it saves a moment after the last move, with no sound"() {
    const p = await open({ tab: "alerts" });
    const heard = listenTo(p);
    const main = p.$("main-volume");
    p.calls.length = 0;
    for (const percent of [70, 60, 50]) move(main, percent);
    assert.deepEqual([loud(main), p.calls, heard, p.running(150)], [["50", "50%"], [], [], 1]);
    await p.wait(150);
    assert.deepEqual([p.sent(), heard], [[["set_sound_volume", { volume: 50 }]], []]);
    move(main, 30);
    await letGo(main);
    assert.deepEqual([p.sent(), heard, p.running(150)], [[["set_sound_volume", { volume: 30 }]], [["the chime"]], 0]);
    assert.equal(vm.runInContext("soundVolume", p.context), 0.3);
    // Changed elsewhere with the keys on it: left be, and drawn as they leave it.
    p.sounds.volume = 90;
    await p.tell("sounds-changed", null);
    assert.deepEqual(loud(main), ["30", "30%"]);
    main.blur();
    assert.deepEqual([loud(main), vm.runInContext("soundVolume", p.context)], [["90", "90%"], 0.9]);
  },

  async "a widget's volume is saved by its name, and follows what's changed elsewhere"() {
    const p = await open({ tab: "alerts" });
    p.calls.length = 0;
    const pins = slider(p, "market-pins");
    move(pins, 0);
    assert.deepEqual([loud(pins), p.calls], [["0", "Muted"], []]);
    await letGo(pins);
    assert.deepEqual(p.sent(), [["set_widget_volume", { widget: "market-pins", volume: 0 }]]);
    pins.blur();
    p.sounds.volumes = { "market-pins": 65, cubes: 5 };
    await p.tell("sounds-changed", null);
    assert.deepEqual([loud(pins), loud(slider(p, "cubes")), loud(slider(p, "cubes", true)), loud(slider(p, "boss-warnings"))], [["65", "65%"], ["5", "5%"], ["5", "5%"], ["100", "100%"]]);
    // An app that tells no volumes: all of them full.
    delete p.sounds.volumes;
    await p.tell("sounds-changed", null);
    assert.deepEqual(p.root.querySelectorAll("[data-volume]").filter((n) => n.value !== "100"), []);
  },

  async "a widget with its own sound off has its volume greyed as its alerts are, and why"() {
    const p = await open({ tab: "alerts" });
    const line = (id, framed) => slider(p, id, framed).closest(".line");
    const muted = () => p.root.querySelectorAll("[data-volume-line]").filter((n) => n.classList.contains("muted")).map((n) => n.querySelector("input").dataset.volume);
    assert.deepEqual(muted(), ["cubes", "cubes"]);
    assert.match(line("cubes").querySelector(".key").title, /^A hidden cube coming into view · its widget's own sound is off/);
    p.sounds.off = [];
    await p.tell("sounds-changed", null);
    assert.deepEqual([muted(), line("cubes").querySelector(".key").title], [[], "A hidden cube coming into view"]);
    // The death popup's switch is in its own look.
    await p.tell("death-popup-look", { ...LOOKS.death_popup_look, sound: false });
    assert.deepEqual(muted(), ["death-popup", "death-popup"]);
  },

  async "in a frame each widget that sounds has its volume in its sound box, over what it plays"() {
    for (const [frame, first] of [["boss-warnings", '[data-sound-alert="boss"]'], ["cubes", '[data-sound-alert="cube"]'], ["timers", '[data-sound-alert="timer"]'], ["death-popup", "#dp-sound-choice"], ["vitals", "#vt-rage-sound"]]) {
      const p = await open({ frame });
      const rows = p.root.querySelectorAll(".frame-show").flatMap((b) => b.querySelectorAll("[data-volume-line]"));
      assert.equal(rows.length, 1, frame);
      const [row] = rows;
      assert.deepEqual([row.querySelector("input").dataset.volume, row.querySelector(".key").textContent], [frame, "Volume"]);
      assert.match(row.querySelector(".key").title, /a share of the main volume in Settings, Alerts/);
      const beside = row.parentElement.children;
      assert.ok(beside[beside.indexOf(row) + 1].querySelector(first), `${frame}: right over its first sound`);
      assert.ok(row.parentElement.querySelector("[data-sound-note]"), `${frame}: what goes wrong is said there`);
    }
    const p = await open({ frame: "boss-timers" });
    assert.equal(p.root.querySelectorAll(".frame-show").flatMap((b) => b.querySelectorAll("[data-volume-line]")).length, 0);
  },

  async "the companion's volume is saved by its own name, and greyed while its sound is off in Appearance"() {
    const p = await open({ tab: "alerts" });
    p.calls.length = 0;
    const mate = slider(p, "companion");
    move(mate, 40);
    await letGo(mate);
    assert.deepEqual([p.sent(), loud(mate)], [[["set_widget_volume", { widget: "companion", volume: 40 }]], ["40", "40%"]]);
    const line = mate.closest(".line");
    assert.deepEqual([line.classList.contains("muted"), line.querySelector(".key").title], [false, "Its nyerks and its lines"]);
    await p.click("mate-sound");
    assert.ok(line.classList.contains("muted"));
    assert.equal(line.querySelector(".key").title, "Its nyerks and its lines · its own sound is off (in Appearance, under Shugo companion)");
    // What the app says of the sounds since leaves it so.
    await p.tell("sounds-changed", null);
    assert.ok(line.classList.contains("muted"));
    await p.click("mate-sound");
    assert.ok(!line.classList.contains("muted"));
  },

  async "a hear button plays at its widget's share, as it's moved too; muted, it says so"() {
    const p = await open({ tab: "alerts" });
    const heard = listenTo(p);
    const hear = (alert) => p.click(p.root.querySelector(`button[data-hear-alert="${alert}"]`));
    const CHIMES = vm.runInContext("CHIMES", p.context);
    for (const alert of ["boss", "on_you", "cube", "timer"]) await hear(alert);
    await p.click("vt-rage-hear");
    await p.click("dp-hear");
    assert.deepEqual(heard, [["builtin:a", CHIMES.boss, 0.4], ["chime", CHIMES.on_you, 0.4], ["made-up.mp3", CHIMES.cube, 1], ["chime", CHIMES.timer, 1], ["none", CHIMES.rage, 1], ["chime", CHIMES.death, 0.2]]);
    // A file of yours in the list is nobody's yet: at the main volume.
    heard.length = 0;
    await p.click(p.$("sound-files").querySelector("button"));
    assert.deepEqual(heard, [["made-up.mp3", undefined, undefined]]);
    // Not saved yet, and heard at it already.
    heard.length = 0;
    move(slider(p, "boss-warnings"), 85);
    await hear("boss");
    assert.equal(heard[0][2], 0.85);
    // What couldn't be played is said, and that it's muted when that's why; moved again that's over.
    listenTo(p, false);
    await hear("boss");
    says(p.$("sound-note"), "Couldn't play builtin:a");
    move(slider(p, "boss-warnings"), 0);
    assert.equal(p.$("sound-note").textContent, "");
    await hear("boss");
    says(p.$("sound-note"), "It's muted: its volume is at 0");
    move(slider(p, "boss-warnings"), 10);
    assert.equal(p.$("sound-note").textContent, "");
  },

  async "a search finds the volumes, by widget and by word, and goes to the slider"() {
    const p = await open();
    await p.type("volume");
    assert.deepEqual(p.found(), ["Alert sound", "Main volume", ...VOLUMES.map(([, name]) => name)]);
    assert.equal(p.root.querySelector(".found").querySelector("input").id, "main-volume");
    await p.key("search", "Enter");
    assert.equal(p.doc.activeElement.id, "main-volume");
    await p.type("volume market");
    assert.deepEqual(p.found(), ["Market pins"]);
    await p.type("volume healing");
    assert.deepEqual(p.found(), ["Combat text: healing received", "Combat text: healing done"]);
  },

  async "the companion has its group in Appearance, drawn as it's saved"() {
    const p = await open({ mate: { home: "overlay", who: "merchant", size: "large", speaks: "rarely", quiet: true, roams: "much" } });
    const box = p.$("mate-who").closest(".box");
    assert.deepEqual([box.closest(".tab-panel").dataset.tab, box.querySelector("legend").textContent], ["appearance", "shugo companion"]);
    assert.deepEqual(box.querySelectorAll(".key").map((k) => k.textContent), ["Lives", "Character", "Size", "Sound", "Speaks", "Stays where you put it", "Roams", "Can be clicked while you play"]);
    says(box, "Click it and it nyerks, drag it to move it; in the launcher, right-click it for a short menu", "Off", "In the launcher", "On the overlay", "Scholar", "Merchant", "Small", "Medium", "Large", "Only when touched", "Rarely", "Sometimes", "Often", "A little", "Some", "A lot");
    const picked = () => box.querySelectorAll("[data-mate]").filter((b) => b.ariaChecked === "true").map((b) => b.dataset.mateValue);
    assert.deepEqual([picked(), on(p.$("mate-sound")), on(p.$("mate-quiet")), on(p.$("mate-play"))], [["overlay", "merchant", "large", "rarely", "much"], "true", "true", "false"]);
    // What's offered is what the app takes, in its order.
    const rust = readFileSync(new URL("../src/companion.rs", import.meta.url), "utf8");
    for (const [key, list] of [["home", "HOMES"], ["who", "WHO"], ["size", "SIZES"], ["speaks", "SPEAKS"], ["roams", "ROAMS"]]) {
      const known = new RegExp(`const ${list}: \\[&str; \\d\\] = \\[([^\\]]*)\\];`).exec(rust)[1].match(/\w+/g);
      assert.deepEqual(box.querySelectorAll(`[data-mate="${key}"]`).map((b) => b.dataset.mateValue), known, key);
    }
  },

  async "each change to the companion is sent at once, that alone; it's in step with one made elsewhere"() {
    const p = await open();
    const pick = (key, value) => p.root.querySelectorAll(`[data-mate="${key}"]`).find((b) => b.dataset.mateValue === value);
    p.calls.length = 0;
    await p.click(pick("home", "overlay"));
    await p.click(pick("who", "merchant"));
    await p.click(pick("size", "small"));
    await p.click(pick("speaks", "often"));
    await p.click(pick("roams", "little"));
    for (const id of ["mate-sound", "mate-quiet", "mate-play"]) await p.click(id);
    assert.deepEqual(p.calls, [{ home: "overlay" }, { who: "merchant" }, { size: "small" }, { speaks: "often" }, { roams: "little" }, { sound: false }, { quiet: true }, { playTouch: true }].map((change) => ["set_companion", { change }]));
    assert.deepEqual([pick("home", "overlay").ariaChecked, pick("home", "off").ariaChecked, on(p.$("mate-sound")), on(p.$("mate-quiet")), on(p.$("mate-play"))], ["true", "false", "false", "true", "true"]);
    // Its own short menu, there: here at once.
    p.calls.length = 0;
    await p.tell("companion-setup", { ...MATE(), who: "scholar", home: "launcher" });
    assert.deepEqual([pick("home", "launcher").ariaChecked, pick("who", "scholar").ariaChecked, on(p.$("mate-quiet")), p.calls], ["true", "true", "false", []]);
    // While the page isn't shown it waits till it is.
    p.doc.hidden = true;
    await p.tell("companion-setup", { ...MATE(), home: "off" });
    assert.equal(pick("home", "off").ariaChecked, "false");
    p.doc.hidden = false;
    for (const fn of p.doc.on.visibilitychange) fn();
    assert.equal(pick("home", "off").ariaChecked, "true");
    // One the app won't have is said, and nothing here says otherwise than what's saved.
    p.refuse.set_companion = "the companion has no home called launcher";
    await p.click(pick("home", "launcher"));
    says(p.$("message"), "The companion has no home called launcher");
    assert.equal(pick("home", "off").ariaChecked, "true");
  },

  async "when it speaks waits for its sound, and how far it roams for it not to stay put: else they're greyed, and why; what each does is said under it"() {
    const p = await open({ mate: { speaks: "sometimes", roams: "much" } });
    const row = (what) => p.root.querySelector(`[data-mate-row="${what}"]`);
    const stands = (what) => [row(what).classList.contains("off"), row(what).querySelectorAll("button").every((b) => b.disabled), row(what).querySelectorAll("button").some((b) => b.disabled), row(what).querySelectorAll("button").find((b) => b.ariaChecked === "true").dataset.mateValue];
    const greyed = (value) => [true, true, true, value];
    const free = (value) => [false, false, false, value];
    assert.deepEqual([stands("speaks"), stands("roams")], [free("sometimes"), free("much")]);
    await p.click("mate-sound");
    assert.deepEqual([stands("speaks"), stands("roams")], [greyed("sometimes"), free("much")], "what's picked is kept");
    await p.click("mate-quiet");
    assert.deepEqual([stands("speaks"), stands("roams")], [greyed("sometimes"), greyed("much")]);
    await p.click("mate-sound");
    await p.click("mate-quiet");
    assert.deepEqual([stands("speaks"), stands("roams")], [free("sometimes"), free("much")]);
    // Turned elsewhere, the same.
    await p.tell("companion-setup", { ...MATE(), sound: false, quiet: true });
    assert.deepEqual([stands("speaks"), stands("roams")], [greyed("touch"), greyed("some")]);
    // Each right under the switch it waits for, and what it does right under it.
    const all = row("speaks").parentElement.children;
    const after = (n) => all[all.indexOf(n) + 1];
    assert.deepEqual([after(p.$("mate-sound")) === row("speaks"), after(p.$("mate-quiet")) === row("roams")], [true, true]);
    for (const [what, why, does] of [
      ["speaks", "Its Sound is off", "By itself, it says a line now and then; touched, only when you click it or pick it up"],
      ["roams", "Not while it stays where you put it", "How far it wanders: walking, running, jumping between panels and leaving by its door"],
    ]) {
      says(row(what).querySelector("small"), why);
      says(after(row(what)), does);
      assert.ok(after(row(what)).classList.contains("hint"));
    }
  },

  async "whether it can be clicked in play is only for the overlay: else it's off, and why; what it costs is always said"() {
    const p = await open({ mate: { home: "launcher", play_touch: true } });
    const row = p.$("mate-play");
    const all = row.parentElement.children;
    const hint = all[all.indexOf(row) + 1];
    says(hint, "On, it can take a click meant for the game when the click lands on it", "Off, you can click and move it while arranging the overlay");
    assert.ok(hint.classList.contains("hint") && !hint.hidden);
    for (const [home, off] of [["launcher", true], ["overlay", false], ["off", true]]) {
      await p.tell("companion-setup", { ...MATE(), home, play_touch: true });
      assert.deepEqual([row.disabled, row.classList.contains("off"), on(row)], [off, off, "true"], home);
    }
    says(row.querySelector("small"), "Only when it lives on the overlay");
    assert.match(read("settings.css"), /:is\(\.cd-timeline, \.st-mate-play, \.st-mate-when\):not\(\.off\) > \.name > small \{ display: none; \}/, "why, only while it's off");
  },

  async "each character's tile has a small picture of its own, in the page: none of the companion's sheets is had for it"() {
    const p = await open();
    const tiles = p.root.querySelectorAll('[data-mate="who"]');
    assert.deepEqual(tiles.map((b) => b.dataset.mateValue), ["scholar", "merchant"]);
    const pictures = tiles.map((b) => {
      const [img, ...more] = b.querySelectorAll(".art");
      assert.deepEqual([img.tag, img.getAttribute("alt"), more.length], ["img", "", 0], "its name is under it");
      assert.equal(img.getAttribute("draggable"), "false", "a click that slips is still a click");
      const src = img.getAttribute("src");
      assert.match(src, /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/);
      return Buffer.from(src.split(",")[1], "base64");
    });
    for (const webp of pictures) {
      assert.deepEqual([webp.toString("latin1", 0, 4), webp.readUInt32LE(4) + 8, webp.toString("latin1", 8, 16)], ["RIFF", webp.length, "WEBPVP8X"]);
      // One frame of a sheet (256 by 320), smaller, with nothing behind it.
      assert.deepEqual([webp.readUIntLE(24, 3) + 1, webp.readUIntLE(27, 3) + 1, !!(webp[20] & 0x10)], [160, 200, true]);
      assert.ok(webp.length < 8192, `${webp.length} bytes`);
    }
    assert.ok(!pictures[0].equals(pictures[1]));
    // (A sheet is some 10 MB, 80 unpacked, and the page opens with these tiles in sight.)
    assert.doesNotMatch(read("settings.html") + read("settings.js") + read("settings.css"), /matesheets|MATE_SHEETS|art\/shugo/);
  },

  async "a widget's own panel asks nothing of the companion, and shows none of it"() {
    const p = await open({ frame: "cubes" });
    assert.ok(!p.calls.some(([c]) => c === "companion_setup"));
    assert.ok(!p.$("mate-who").closest(".box").classList.contains("frame-show"));
  },

  async "a search finds the companion's settings, by its name and by what they do"() {
    const p = await open();
    await p.type("shugo companion");
    // (Its own, then its volume between what turns it off and what leaves it be.)
    assert.deepEqual(p.found(), ["Lives", "Character", "Size", "Sound", "Speaks", "Stays where you put it", "Roams", "Can be clicked while you play", "Alert sound", "Shugo companion", "Reset appearance"]);
    for (const [words, name] of [["merchant", "Character"], ["wander", "Stays where you put it"], ["wander", "Roams"], ["door", "Roams"], ["voice", "Speaks"], ["often", "Speaks"], ["nyerk", "Sound"], ["volume companion", "Shugo companion"], ["clicked play", "Can be clicked while you play"]]) {
      await p.type(words);
      assert.ok(p.found().includes(name), `${words}: ${p.found()}`);
    }
  },

  async "where another setting matches as well as the companion's, the other is the best match"() {
    const best = (p) => p.root.querySelector(".found").querySelector(".key").textContent;
    for (const mate of [{}, { home: "overlay" }]) {
      const p = await open({ mate });
      for (const [words, name] of [["sound", "Alert sound"], ["mute", "Alert sound"], ["noise", "Alert sound"], ["beep", "Alert sound"], ["bell", "Alert sound"], ["mouse", "Click-through"], ["click", "Click-through"]]) {
        await p.type(words);
        assert.equal(best(p), name, words);
      }
      // Enter goes to it, and it's what the keys then switch.
      await p.type("mute");
      await p.key("search", "Enter");
      assert.equal(p.doc.activeElement.id, "alert-sound");
      // Meant, its own are found first.
      for (const [words, name] of [["nyerk", "Sound"], ["shugo", "Shugo companion"], ["companion sound", "Shugo companion"], ["wander", "Stays where you put it"], ["clicked while", "Can be clicked while you play"]]) {
        await p.type(words);
        assert.equal(best(p), name, words);
      }
    }
  },

  async "the character notice has its switch among the overlay's own, said what it is, and in step with one turned elsewhere"() {
    const p = await open({ tab: "overlay", change: { widgets: ["meter", "character-notice"] } });
    const row = p.root.querySelector('[data-widget="character-notice"]');
    assert.equal(row.closest(".box").querySelector("legend").textContent, "over the game");
    says(row, "Character notice", "Says what to do while your character isn't known");
    assert.ok(!row.querySelector("small").classList.contains("st-roomy"), "the line is always there");
    assert.match(row.title, /Take a Kibelisk, or go to the character screen and enter the game again/);
    assert.equal(on(row), "true");
    p.calls.length = 0;
    await p.click(row);
    assert.deepEqual(p.sent(), [["toggle_widget", { name: "character-notice" }]]);
    // Off on the Widgets page or on the overlay: here at once, not at the next look.
    p.status.widgets = ["meter"];
    await p.tell("hud-widgets", ["meter"]);
    assert.equal(on(row), "false");
    await p.type("kibelisk");
    assert.deepEqual(p.found(), ["Character notice"]);
  },

  async "a cast's own colour is the overlay theme's, not the launcher's, and follows it"() {
    for (const [frame, swatch] of [["cast-bar", (p) => p.$("cb-colour").querySelector(".st-colour")], ["vitals", (p) => p.$("vt-colours").children.find((b) => b.textContent === "Cast")]]) {
      const p = await open({ frame });
      const colour = () => swatch(p).props["--swatch"];
      assert.equal(colour(), FILLS.night, frame);
      for (const [theme, want] of [["teal", FILLS.teal], ["#ff0000", "#ff0000"], ["rose", FILLS.rose]]) {
        p.status.appearance.theme = theme;
        await p.poll();
        assert.equal(colour(), want, `${frame}, ${theme}`);
      }
      assert.match(swatch(p).title, /the theme's/);
    }
  },

  async "with the list, the timeline's own rows are off and say why"() {
    const p = await open({ frame: "cooldowns" });
    const rows = p.root.querySelectorAll(".cd-timeline");
    assert.deepEqual(rows.map((r) => r.querySelector(".key").textContent), ["Timeline scale", "Timeline size", "Timeline ready at"]);
    for (const r of rows) { assert.ok(r.classList.contains("off")); says(r, "Only with the timeline"); }
    LOOKS.set_cooldowns_look = { ...LOOKS.cooldowns_look, look: "timeline" };
    await p.click(p.root.querySelector('[data-cd-look="timeline"]'));
    delete LOOKS.set_cooldowns_look;
    for (const r of rows) assert.ok(!r.classList.contains("off"));
    assert.equal(p.root.querySelector('[data-cd-scale="time"]').disabled, false);
  },

  async "a setup's parts are ticked, and go out as ticked"() {
    const p = await open();
    await p.click(p.root.querySelector('[data-share="theme"]'));
    p.calls.length = 0;
    await p.click("setup-export");
    assert.deepEqual([p.sent(), p.$("setup-note").textContent], [[["export_setup", { parts: ["layout", "settings"] }]], "Saved to C:\\made-up\\setup.json"]);
  },

  async "the font menu lists them in groups, and Esc puts only it away"() {
    const p = await open();
    await p.click("font-button");
    assert.equal(p.$("font-menu").hidden, false);
    assert.deepEqual(p.$("font-list").children.map((n) => n.textContent), ["Default", `Launcher${LAUNCHER_FONTS}`, "Monospace", "Cascadia Mono (built in)", "Made Mono", "Other fonts", "Made Sans"]);
    p.$("font-filter").value = "zzz";
    p.$("font-filter").fire("input", { target: p.$("font-filter") });
    says(p.$("font-list"), "No fonts match");
    p.$("font-filter").value = "sans";
    p.$("font-filter").fire("input", { target: p.$("font-filter") });
    p.calls.length = 0;
    await p.key("font-filter", "Enter");
    assert.deepEqual([p.sent(), p.$("font-menu").hidden], [[["set_appearance", { change: { font: "Made Sans" } }]], true]);
  },

  async "the launcher's fonts come first, are what's picked from the start, and can be gone back to"() {
    const p = await open({ change: { appearance: { ...STATUS().appearance, font: "Launcher" } } });
    p.saves = true;
    const options = () => p.$("font-list").children.filter((n) => n.getAttribute("role") === "option");
    const picked = () => options().filter((n) => n.getAttribute("aria-selected") === "true").map((n) => n.title);
    const LAUNCHER = "The launcher's own fonts: Sora for words, JetBrains Mono for figures";
    assert.equal(p.$("font-name").textContent, "Launcher");
    await p.click("font-button");
    const [first] = options();
    assert.deepEqual([first.textContent, picked(), first.classList.contains("active")], [`Launcher${LAUNCHER_FONTS}`, [LAUNCHER], true]);
    // (Its words in the page's own font, its figures in the page's own for those.)
    assert.deepEqual([first.style.fontFamily, first.querySelector(".gk-n").textContent], [undefined, "JetBrains Mono for figures 0123"]);
    p.calls.length = 0;
    // Another, the built-in one, and back.
    for (const [title, font, name] of [["Made Sans", "Made Sans", "Made Sans"], ["Cascadia Mono (built in)", "", "Cascadia Mono"], [LAUNCHER, "Launcher", "Launcher"]]) {
      if (p.$("font-menu").hidden) await p.click("font-button");
      await p.click(options().find((n) => n.title === title));
      assert.deepEqual([p.sent().filter(([c]) => c === "set_appearance"), p.$("font-name").textContent, p.$("font-menu").hidden], [[["set_appearance", { change: { font } }]], name, true]);
      await p.click("font-button");
      assert.deepEqual(picked(), [title]);
    }
    // Found by its name and by its two fonts'. (The app lists it as well: it's there once.)
    const find = (q) => { p.$("font-filter").value = q; p.$("font-filter").fire("input", { target: p.$("font-filter") }); return options().map((n) => n.title); };
    assert.deepEqual([find("laun"), find("sora"), find("jetbr")], [[LAUNCHER], [LAUNCHER], [LAUNCHER]]);
    assert.deepEqual(find("mono"), ["Cascadia Mono (built in)", "Made Mono"]);
    NO_BRACKETS(p, "font menu");
  },

  async "in a frame there's the widget's own, and no name said twice"() {
    const shown = async (frame) => {
      const p = await open({ frame });
      NO_BRACKETS(p, frame);
      const boxes = p.root.querySelectorAll(".frame-show");
      assert.ok(boxes.every((b) => b.closest(".st-framed")), frame);
      return [p, boxes.map((b) => [b.querySelector("legend").hidden ? "" : b.querySelector("legend").textContent, b.querySelectorAll(".key").map((k) => k.textContent)])];
    };
    const [meter, boxes] = await shown("meter");
    assert.deepEqual(boxes.map(([l]) => l), ["counting", "on the meter", "", "name styles", "applies to", "style", "icon border", "by class", "ledger", "an open row's skills"]);
    says(meter.$("scope-hint"), "Follows your party");
    // (The party cooldowns have a page of their own: partycooldownssettings.html.)
    assert.equal(meter.root.querySelectorAll('[data-for="party-cooldowns"], [data-subtab="party-cooldowns"]').length, 0);
    assert.doesNotMatch(read("settings.js"), /party_cooldowns/);
    const style = meter.root.querySelector("[data-row-style-choice]").parentElement;
    assert.equal(style.parentElement.querySelector(".st-picked").textContent, "A strip of blocks beside the numbers");
    const [vitals, [[legend, keys]]] = await shown("vitals");
    const effects = vitals.root.querySelector('[data-vt="effect"]').parentElement;
    const [effect, line] = [effects.children.find((b) => b.ariaChecked === "true"), effects.parentElement.querySelector(".st-picked")];
    assert.equal(effect.dataset.vtValue, "flames");
    assert.ok(effect.title && line.textContent === effect.title, "the picked effect is described");
    assert.equal(legend, "");
    for (const k of ["Look", "Colours", "HP warning colours", "Flight power", "Sound when full", "Reset"]) assert.ok(keys.includes(k), k);
    assert.equal(vitals.$("vt-round-value").textContent, "Straight");
    assert.deepEqual(vitals.root.querySelectorAll("[data-vt-arc]").map((b) => [b.dataset.vtArc, b.ariaChecked]), [["hp", "true"], ["stamina", "true"], ["mp", "false"], ["flight", "true"]]);
    says(vitals.$("vt-colours"), "HP", "Flight power", "Rage", "Reset");
    vitals.calls.length = 0;
    await vitals.click(vitals.root.querySelector('[data-vt-spot="hp"][data-vt-layer="inner"]'));
    await vitals.click("vt-trail");
    assert.deepEqual(vitals.sent(), [["set_vitals", { change: { arc: "hp", spot: "left-inner" } }], ["set_vitals", { change: { trail: false } }]]);
    const [cast] = await shown("cast-bar");
    assert.equal(cast.$("cb-fx-always").disabled, true);
    says(cast.$("cb-fx-always"), "Needs the bar shown between casts");
    says(cast.$("cb-colour"), "The theme's");
    assert.deepEqual((await shown("cubes"))[1].map(([l]) => l), ["", "sound"]);
    assert.deepEqual((await shown("boss-timers"))[1].map(([l, k]) => [l, k.slice(0, 2)]), [["", ["Look", "Learnt health marks"]], ["boss warnings", ["Boss mechanics", "Boss on you"]]], "another widget's name is said");
    assert.deepEqual((await shown("boss-warnings"))[1].map(([l]) => l), ["", "sound"], "the timers' look is the timers' alone");
    assert.deepEqual((await shown("target"))[1][0][1].slice(0, 4), ["Class colour", "Rank", "HP %", "Class"]);
    const [death] = await shown("death-popup");
    assert.deepEqual([death.$("dp-seconds-value").textContent, on(death.$("dp-sound"))], ["8 s", "true"]);
  },

  async "the boss timers' look is one of three, each with its line, and a switch has the learnt marks"() {
    const p = await open({ frame: "boss-timers" });
    const looks = p.root.querySelectorAll("[data-boss-timers-look]");
    const part = looks[0].closest(".box");
    const now = () => [looks.filter((b) => b.ariaChecked === "true").map((b) => b.dataset.bossTimersLook).join(), on(p.$("boss-timers-learnt"))];
    const line = part.querySelector(".st-picked");
    // (The overlay knows the same three, and draws any other word as the first of them.)
    assert.deepEqual(looks.map((b) => b.dataset.bossTimersLook), JSON.parse(/const TIMER_LOOKS = (\[[^\]]*\])/.exec(read("hud.js"))[1]));
    const rust = readFileSync(new URL("../src/store.rs", import.meta.url), "utf8");
    assert.deepEqual(looks.map((b) => b.dataset.bossTimersLook), [.../pub const BOSS_TIMER_LOOKS: \[&str; 3\] = \[([^\]]*)\]/.exec(rust)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]));
    assert.deepEqual(looks.map((b) => [b.textContent, b.getAttribute("role")]), [["Bars", "radio"], ["Ladder", "radio"], ["Tags", "radio"]]);
    assert.equal(looks[0].parentElement.getAttribute("role"), "radiogroup");
    assert.deepEqual(looks.map((b) => /^[A-Z].{40,}\.$/.test(b.title)), [true, true, true]);
    assert.deepEqual([now(), line.textContent], [["bars", "true"], looks[0].title]);
    says(p.$("boss-timers-learnt"), "For bosses the app has no marks for", "once five agree", "Marked learnt, and silent");
    p.calls.length = 0;
    await p.click(looks[1]);
    await p.click("boss-timers-learnt");
    assert.deepEqual(p.sent(), [["set_boss_timers", { look: "ladder" }], ["set_boss_timers", { learnt: false }]], "only what changed");
    // What's drawn is what the app says, not what was clicked.
    assert.deepEqual(now(), ["bars", "true"]);
    p.status.boss_timers = { look: "tags", learnt: false };
    await p.poll();
    assert.deepEqual([now(), line.textContent], [["tags", "false"], looks[2].title]);
    await p.click("boss-timers-learnt");
    assert.deepEqual(p.sent(), [["set_boss_timers", { learnt: true }]]);
    // An app from before them, and a look there isn't.
    for (const old of [undefined, { look: "made-up", learnt: true }]) {
      p.status.boss_timers = old;
      await p.poll();
      assert.deepEqual([now(), line.textContent], [["bars", "true"], looks[0].title]);
    }
    p.refuse.set_boss_timers = "no such look";
    await p.click(looks[2]);
    assert.equal(p.$("message").textContent, "No such look");
    // It's over the part the timers share with the warnings, and no search of the settings finds it.
    assert.deepEqual(p.root.querySelectorAll(".frame-show").map((b) => b.dataset.for), ["boss-timers", "boss-warnings boss-timers"]);
    const all = await open();
    await all.type("learnt health marks");
    assert.ok(!all.found().includes("Learnt health marks"));
  },

  async "the glass says how many widgets have their own, and one click has them all follow again"() {
    const p = await open();
    assert.equal(p.$("own-glass").hidden, true, "none has: nothing's said");
    // (The meter's own is the one the preview has.)
    p.status.appearance.glass = { meter: "clear" };
    await p.poll();
    assert.equal(p.$("own-glass-count").textContent, "The meter has its own glass, as in the picture");
    p.status.appearance.glass = { party: "clear" };
    await p.poll();
    assert.deepEqual([p.$("own-glass").hidden, p.$("own-glass-count").textContent], [false, "1 widget has its own glass"]);
    p.status.appearance.glass = { party: "clear", meter: "frosted" };
    await p.poll();
    says(p.$("own-glass"), "2 widgets have their own glass", "Use the overall one everywhere");
    p.calls.length = 0;
    await p.click("own-glass-reset");
    assert.deepEqual(p.sent(), [["set_widget_glass", { name: "party", glass: null }], ["set_widget_glass", { name: "meter", glass: null }]]);
    assert.equal(p.$("own-glass").hidden, true);
  },

  async "the tint can be changed as long as something is drawn with it"() {
    const p = await open();
    const tint = async (backdrop, glass, opacity = 60) => {
      Object.assign(p.status.appearance, { backdrop, glass, opacity });
      await p.poll();
      return [p.$("opacity-value").textContent, p.$("opacity-down").disabled, p.$("opacity-up").disabled];
    };
    assert.deepEqual(await tint("clear", {}), ["None", true, true]);
    assert.deepEqual(await tint("clear", { party: "clear" }), ["None", true, true]);
    for (const own of ["tinted", "frosted"]) assert.deepEqual(await tint("clear", { meter: "clear", party: own }), ["60%", false, false], own);
    p.calls.length = 0;
    await p.click("opacity-up");
    assert.deepEqual(p.sent(), [["set_appearance", { change: { opacity: 65 } }]]);
    assert.deepEqual(await tint("tinted", { party: "clear" }), ["60%", false, false]);
  },

  async "the meter's settings are in four tabs, the last one picked remembered"() {
    const p = await open({ frame: "meter" });
    const seen = () => p.root.querySelectorAll("[data-mt-panel]").filter((n) => !n.hidden).map((n) => n.dataset.mtPanel);
    const tab = (name) => p.root.querySelector(`[data-mt-tab="${name}"]`);
    const picked = () => p.root.querySelectorAll("[data-mt-tab]").filter((b) => b.getAttribute("aria-selected") === "true").map((b) => b.textContent);
    assert.deepEqual([seen(), picked()], [["meter"], ["Meter"]]);
    assert.ok(p.$("mt-tabs").parentElement.classList.contains("st-framed"), "the strip is in no group, or it wouldn't show");
    // Everything of the meter's is in one of them.
    assert.ok(p.root.querySelectorAll('[data-for="meter"]').every((b) => b.closest("[data-mt-panel]")));
    for (const b of p.root.querySelectorAll("[data-mt-tab]")) assert.equal(p.$(b.getAttribute("aria-controls")).getAttribute("aria-labelledby"), b.id);
    await p.key(tab("meter"), "ArrowRight");
    assert.deepEqual([seen(), picked(), p.stored["settings-meter-tab"]], [["rows"], ["Rows"], "rows"]);
    assert.equal(p.$("to-columns").hidden, true);
    p.status.appearance.row_style = "ledger";
    await p.poll();
    assert.equal(p.$("to-columns").hidden, false);
    await p.click("to-columns");
    assert.deepEqual([seen(), p.doc.activeElement.id], [["columns"], "mt-tab-columns"]);
    assert.ok(p.sent().every(([c]) => !c.startsWith("set_")), "going round them changes nothing");
  },

  async "name styles: off at first and in an app that has none, all of it greyed but the switch; turned on, that alone is sent and the rest can be used"() {
    const p = await open({ frame: "meter", stored: { "settings-meter-tab": "names" } });
    p.calls.length = 0;
    const own = () => p.root.querySelectorAll(".ns-own");
    const controls = () => p.$("mt-panel-names").querySelectorAll("button, select").filter((b) => b.id !== "ns-on");
    assert.deepEqual([on(p.$("ns-on")), on(p.$("ns-you")), on(p.$("ns-party"))], ["false", "true", "true"]);
    says(p.$("mt-panel-names"), "Give names on the meter a look of their own: a font, colours and an icon border, apart from the rest of the overlay.");
    assert.ok(own().length > 9 && own().every((n) => n.classList.contains("off")));
    assert.ok(controls().length > 80 && controls().every((b) => b.disabled));
    assert.equal(p.$("ns-on").disabled, false);
    await p.click("ns-on");
    assert.deepEqual(p.sent(), [["set_name_styles", { change: { on: true } }]]);
    assert.equal(on(p.$("ns-on")), "true");
    assert.ok(own().every((n) => !n.classList.contains("off")) && controls().every((b) => !b.disabled));
    // You and Party, each by itself; with neither it says that nothing's styled.
    assert.equal(p.$("ns-nobody").hidden, true);
    await p.click("ns-you");
    assert.equal(p.$("ns-nobody").hidden, true);
    await p.click("ns-party");
    assert.deepEqual(p.sent(), [["set_name_styles", { change: { you: false } }], ["set_name_styles", { change: { party: false } }]]);
    assert.deepEqual([on(p.$("ns-you")), on(p.$("ns-party")), p.$("ns-nobody").hidden], ["false", "false", false]);
    await p.click("ns-on");
    assert.deepEqual([p.sent(), p.$("ns-nobody").hidden], [[["set_name_styles", { change: { on: false } }]], true]);
    NO_BRACKETS(p, "name styles");
  },

  async "name styles: the samples are written in your own character's name, as the app remembers it, and anew when the meter sees another"() {
    const written = (p) => [p.$("ns-sample"), ...tiles(p, "ns-styles")].map((n) => n.querySelector(".name")).map((n) => [n.textContent, n.getAttribute("data-n")]);
    const all = (p, name) => assert.deepEqual([...new Set(written(p).map((w) => w.join("|")))], [`${name}|${name}`]);
    const p = await open({ frame: "meter", stored: { "settings-meter-tab": "names" }, change: { own_name: "Testchanter", appearance: { ...STATUS().appearance, name_styles: NAMES() } } });
    assert.equal(written(p).length, NAME_STYLES.length + 2);
    all(p, "Testchanter");
    // (A class's row keeps the class's own name: it says which row it is.)
    assert.ok(classRow(p, "Gladiator"));
    // Seen meanwhile, on another character: the page reads the app's status again every few seconds.
    p.status.own_name = "Kaelvar";
    await p.poll();
    all(p, "Kaelvar");
    assert.deepEqual(wears(p.$("ns-sample")), ["royal-gold", null]);
    // Never seen at all: the app's own name, and the first one seen takes its place.
    const q = await named();
    all(q, "Glass Cannon");
    q.status.own_name = "Testchanter";
    await q.poll();
    all(q, "Testchanter");
    NO_BRACKETS(q, "name styles");
  },

  async "name styles: a tile for each in the catalogue, None first, in its groups, each drawn in its own; a click sends that one and the sample wears it"() {
    const p = await named();
    assert.ok(NAME_STYLES.length > 30 && NAME_FRAMES.length > 10);
    assert.deepEqual(tiles(p, "ns-styles").map((b) => b.dataset.value), ["none", ...NAME_STYLES.map((s) => s.id)]);
    assert.deepEqual(tiles(p, "ns-frames").map((b) => b.dataset.value), ["none", ...NAME_FRAMES.map((s) => s.id)]);
    assert.deepEqual(p.$("ns-styles").children.filter((n) => n.tag === "span").map((n) => n.textContent), [...new Set(NAME_STYLES.map((s) => s.group))]);
    for (const s of NAME_STYLES) {
      const b = tile(p, "ns-styles", s.id);
      const name = b.querySelector(".name");
      // (The meter has never seen a character here: the samples are written in the app's own name.)
      assert.deepEqual([name.getAttribute("data-name-style"), name.getAttribute("data-n"), name.textContent, b.title], [s.id, "Glass Cannon", "Glass Cannon", s.says]);
      says(b, s.label);
    }
    for (const s of NAME_FRAMES) assert.equal(tile(p, "ns-frames", s.id).querySelector(".cf").getAttribute("data-frame"), s.id);
    // (None has no attribute at all: an empty one would still be styled.)
    assert.equal(tile(p, "ns-styles", "none").querySelector(".name").hasAttribute("data-name-style"), false);
    assert.equal(tile(p, "ns-frames", "none").querySelector(".cf").hasAttribute("data-frame"), false);
    assert.deepEqual([pickedTile(p, "ns-styles"), pickedTile(p, "ns-frames"), wears(p.$("ns-sample"))], ["royal-gold", "none", ["royal-gold", null]]);
    await p.click(tile(p, "ns-styles", "tide-line"));
    await p.click(tile(p, "ns-frames", "thin-gold"));
    assert.deepEqual(p.sent(), [["set_name_styles", { change: { style: "tide-line" } }], ["set_name_styles", { change: { frame: "thin-gold" } }]]);
    assert.deepEqual([pickedTile(p, "ns-styles"), pickedTile(p, "ns-frames"), wears(p.$("ns-sample"))], ["tide-line", "thin-gold", ["tide-line", "thin-gold"]]);
    await p.click(tile(p, "ns-styles", "none"));
    assert.deepEqual([p.sent(), wears(p.$("ns-sample"))], [[["set_name_styles", { change: { style: "none" } }]], [null, "thin-gold"]]);
    // One that can't be saved isn't shown as if it was.
    p.refuse.set_name_styles = "the settings couldn't be saved";
    await p.click(tile(p, "ns-styles", "royal-gold"));
    await pickIn(classRow(p, "Ranger").querySelectorAll("select")[0], "late-dusk");
    assert.deepEqual([pickedTile(p, "ns-styles"), classRow(p, "Ranger").querySelectorAll("select")[0].value], ["none", ""]);
    says(p.$("message"), "The settings couldn't be saved");
  },

  async "name styles: the boxes are gone round with the arrows, which pick nothing, and the Tab key stops at each once"() {
    const p = await named({ style: "tide-line" });
    for (const id of ["ns-styles", "ns-frames"]) {
      assert.deepEqual([p.$(id).getAttribute("role"), p.$(id).dataset.arrows], ["radiogroup", "go"]);
      assert.ok(tiles(p, id).every((b) => b.getAttribute("role") === "radio" && b.getAttribute("aria-label")));
      assert.deepEqual(tiles(p, id).filter((b) => b.tabIndex === 0).map((b) => b.dataset.value), [pickedTile(p, id)]);
    }
    tile(p, "ns-styles", "tide-line").focus();
    await p.key(tile(p, "ns-styles", "tide-line"), "ArrowRight");
    const next = NAME_STYLES[NAME_STYLES.findIndex((s) => s.id === "tide-line") + 1].id;
    assert.deepEqual([p.doc.activeElement.dataset.value, pickedTile(p, "ns-styles"), p.sent()], [next, "tide-line", []]);
    // What a tile is drawn as isn't said twice, but that it moves is said.
    assert.equal(tile(p, "ns-styles", "banked-coals").getAttribute("aria-label"), "Banked coals, animated");
  },

  async "name styles: All, Still and Animated narrow each box by itself; None stays, a group with nothing left goes, and nothing is sent"() {
    const p = await named();
    const only = (field, value) => p.root.querySelectorAll(`[data-ns-only="${field}"]`).find((b) => b.dataset.value === value);
    const shown = (id) => tiles(p, id).filter((b) => !b.hidden).map((b) => b.dataset.value);
    const heads = () => p.$("ns-styles").children.filter((n) => n.tag === "span" && !n.hidden).map((n) => n.textContent);
    const of = (all, kind) => ["none", ...all.filter((s) => s.kind === kind).map((s) => s.id)];
    await p.click(only("style", "animated"));
    assert.deepEqual([shown("ns-styles"), shown("ns-frames").length], [of(NAME_STYLES, "animated"), NAME_FRAMES.length + 1]);
    assert.deepEqual(heads(), [...new Set(NAME_STYLES.filter((s) => s.kind === "animated").map((s) => s.group))]);
    // (The picked one isn't in sight: the Tab key goes to the first.)
    assert.deepEqual(tiles(p, "ns-styles").filter((b) => b.tabIndex === 0).map((b) => b.dataset.value), ["none"]);
    await p.click(only("style", "static"));
    await p.click(only("frame", "animated"));
    assert.deepEqual([shown("ns-styles"), shown("ns-frames")], [of(NAME_STYLES, "static"), of(NAME_FRAMES, "animated")]);
    assert.deepEqual(["all", "static", "animated"].map((v) => only("style", v).ariaChecked), ["false", "true", "false"]);
    await p.click(only("style", "all"));
    assert.equal(shown("ns-styles").length, NAME_STYLES.length + 1);
    assert.deepEqual(p.sent(), []);
  },

  async "name styles by class: a row for each class, drawn as it will look; each list has As above, None and the catalogue in its groups, and sends that class's one thing"() {
    const p = await named({ style: "tide-line", frame: "thin-gold", by_class: { 13: { style: "neon-settle", frame: "" }, 18: { style: "none", frame: "none" } } });
    assert.deepEqual(p.$("ns-classes").children.map((r) => r.querySelector(".name").textContent), ["Gladiator", "Templar", "Assassin", "Ranger", "Sorcerer", "Elementalist", "Cleric", "Chanter", "Brawler"]);
    const lists = (name) => classRow(p, name).querySelectorAll("select");
    const options = (n) => n.querySelectorAll("option").map((o) => [o.value, o.textContent]);
    const [style, frame] = lists("Templar");
    assert.deepEqual(options(style), [["", "As above"], ["none", "None"], ...NAME_STYLES.map((s) => [s.id, s.label])]);
    assert.deepEqual(options(frame), [["", "As above"], ["none", "None"], ...["static", "animated"].flatMap((k) => NAME_FRAMES.filter((s) => s.kind === k).map((s) => [s.id, s.label]))]);
    assert.deepEqual(style.querySelectorAll("optgroup").map((g) => g.label), [...new Set(NAME_STYLES.map((s) => s.group))]);
    assert.deepEqual(frame.querySelectorAll("optgroup").map((g) => g.label), ["Still", "Animated"]);
    assert.deepEqual([style, frame].map((n) => n.getAttribute("aria-label")), ["Templar's name style", "Templar's icon border"]);
    assert.deepEqual(["Templar", "Assassin", "Chanter"].map((n) => [...lists(n).map((x) => x.value), ...wears(classRow(p, n))]), [["", "", "tide-line", "thin-gold"], ["neon-settle", "", "neon-settle", "thin-gold"], ["none", "none", null, null]]);
    await pickIn(style, "late-dusk");
    await pickIn(frame, "none");
    await pickIn(lists("Assassin")[0], "");
    assert.deepEqual(p.sent(), [["set_name_styles", { change: { classCode: "12", classStyle: "late-dusk" } }], ["set_name_styles", { change: { classCode: "12", classFrame: "none" } }], ["set_name_styles", { change: { classCode: "13", classStyle: "" } }]]);
    assert.deepEqual([wears(classRow(p, "Templar")), wears(classRow(p, "Assassin")), style.title], [["late-dusk", null], ["tide-line", "thin-gold"], "Late dusk"]);
    // What's as above goes with what's picked above.
    await p.click(tile(p, "ns-styles", "royal-gold"));
    assert.deepEqual([wears(classRow(p, "Assassin"))[0], wears(classRow(p, "Templar"))[0]], ["royal-gold", "late-dusk"]);
  },

  async "name styles by class: a list gone through by the arrow keys isn't put back by the answer to an earlier step; when all are through it has what the app has"() {
    const p = await named();
    const list = classRow(p, "Gladiator").querySelectorAll("select")[0];
    p.slow = [];
    const steps = NAME_STYLES.slice(0, 3).map((s) => s.id);
    for (const id of steps) await pickIn(list, id);
    const seen = [];
    for (let i = 0; i < steps.length; i++) {
      p.slow.shift()();
      await flush();
      // (The app tells every window too, and the page reads its settings again now and then.)
      await p.tell("appearance", structuredClone(p.status.appearance));
      seen.push(list.value);
    }
    assert.deepEqual(seen, [steps[2], steps[2], steps[2]]);
    assert.deepEqual(p.sent().map(([, a]) => a.change.classStyle), steps);
    assert.equal(wears(classRow(p, "Gladiator"))[0], steps[2]);
    // The last one refused: it goes back to the one before it.
    await pickIn(list, steps[0]);
    await pickIn(list, steps[1]);
    p.slow.shift()();
    await flush();
    p.refuse.set_name_styles = "the settings couldn't be saved";
    p.slow.shift()();
    await flush();
    assert.equal(list.value, steps[0]);
    // And with none on its way it follows a change made elsewhere, in hand or not.
    list.focus();
    await p.tell("appearance", { ...p.status.appearance, name_styles: { ...NAMES(), by_class: { 11: { style: "ward-rune", frame: "" } } } });
    assert.equal(list.value, "ward-rune");
  },

  async "name styles changed elsewhere are there at once, and what's as it was isn't made again; still rows say that nothing moves"() {
    const p = await named();
    const before = tile(p, "ns-styles", "royal-gold");
    await p.tell("appearance", { ...p.status.appearance, name_styles: { ...NAMES(), on: false, you: false, style: "ward-rune", frame: "sun-halo", by_class: { 11: { style: "", frame: "none" } } } });
    assert.deepEqual([on(p.$("ns-on")), on(p.$("ns-you")), pickedTile(p, "ns-styles"), wears(p.$("ns-sample")), wears(classRow(p, "Gladiator"))], ["false", "false", "ward-rune", ["ward-rune", "sun-halo"], ["ward-rune", null]]);
    await p.poll();
    assert.deepEqual([on(p.$("ns-on")), pickedTile(p, "ns-styles"), classRow(p, "Gladiator").querySelectorAll("select")[1].value], ["true", "royal-gold", ""]);
    assert.equal(tile(p, "ns-styles", "royal-gold"), before);
    assert.equal(p.$("ns-still").hidden, true);
    p.status.appearance.row_motion = false;
    await p.poll();
    assert.equal(p.$("ns-still").hidden, false);
    // (The page's root is what the styles' own stops go by.)
    assert.ok(p.root.classList.contains("row-still"));
    assert.deepEqual(p.sent(), []);
  },

  async "the Names tab alone asks for the class icons, once each, and is drawn only in the meter's own settings"() {
    const p = await named();
    assert.deepEqual(p.asked.filter(([c]) => c === "class_icon").map(([, a]) => a.code), [11, 12, 13, 14, 15, 16, 17, 18, 19]);
    assert.equal(p.$("ns-sample").querySelector(".class-icon").src, "data:image/webp;base64,15");
    assert.ok(p.$("ns-classes").querySelectorAll(".class-icon").every((n, i) => n.src === `data:image/webp;base64,${11 + i}`));
    await p.click("mt-tab-rows");
    await p.click("mt-tab-names");
    assert.deepEqual(p.sent(), [], "not asked again");
    // Not till the tab's opened; and never on the page itself, whatever tab was the last.
    for (const how of [{ frame: "meter" }, { stored: { "settings-meter-tab": "names" } }, { frame: "vitals", stored: { "settings-meter-tab": "names" } }]) {
      const other = await open(how);
      assert.ok(other.calls.every(([c]) => c !== "class_icon"), JSON.stringify(how));
      assert.equal(other.$("ns-styles").children.length, 0);
    }
    const html = read("settings.html");
    assert.ok(html.indexOf('href="pagekit.css"') < html.indexOf('href="namestyles.css"') && html.indexOf('src="namestyles.js"') < html.indexOf('src="settings.js"'));
  },

  async "the ledger's columns: every one the app knows has a name, and a change sends the whole list"() {
    const p = await ledger();
    const rust = readFileSync(new URL("../src/store.rs", import.meta.url), "utf8");
    for (const [id, name] of [["lg", "LEDGER_COLUMNS"], ["sk", "SKILL_COLUMNS"]]) {
      const known = [...new RegExp(`pub const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`).exec(rust)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
      assert.deepEqual([...keys(p, `${id}-on`), ...keys(p, `${id}-more`)].sort(), known.sort(), name);
    }
    assert.deepEqual(p.root.querySelectorAll("[data-ledger-look]").map((b) => b.dataset.ledgerLook), [.../pub const LEDGER_LOOKS: \[&str; 4\] = \[([^\]]*)\]/.exec(rust)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]));
    assert.deepEqual([words(p, "lg-on"), words(p, "sk-on")], [["Crit %", "Back %", "Biggest hit"], ["Damage", "Share", "Hits"]]);
    assert.deepEqual([p.$("lg-reset").disabled, p.$("sk-reset").disabled], [true, true], "nothing to put back");
    await p.click(chip(p, "lg-more", "front"));
    await p.click(chip(p, "lg-on", "back"));
    await p.click(chip(p, "sk-more", "min"));
    assert.deepEqual(p.sent(), [["set_appearance", { change: { ledgerColumns: ["crit", "back", "max", "front"] } }], ["set_appearance", { change: { ledgerColumns: ["crit", "max", "front"] } }], ["set_appearance", { change: { skillColumns: ["damage", "share", "hits", "min"] } }]]);
    assert.deepEqual([keys(p, "lg-on"), keys(p, "sk-on")], [["crit", "max", "front"], ["damage", "share", "hits", "min"]]);
    // Two clicks before the first is saved: the second has the first in it.
    for (const c of ["hits", "casts"]) chip(p, "lg-more", c).click();
    await flush();
    assert.deepEqual(p.sent().map(([, a]) => a.change.ledgerColumns), [["crit", "max", "front", "hits"], ["crit", "max", "front", "hits", "casts"]]);
    await p.click("lg-reset");
    assert.deepEqual(p.sent(), [["set_appearance", { change: { ledgerColumns: ["crit", "back", "max"] } }]]);
    await p.click(p.root.querySelector('[data-ledger-look="lines"]'));
    assert.deepEqual(p.sent(), [["set_appearance", { change: { ledgerLook: "lines" } }]]);
    says(p.root.querySelector("[data-ledger-look]").closest(".line").querySelector(".st-picked"), "Two lines a player");
    // One that can't be saved isn't shown as if it was.
    p.refuse.set_appearance = "the settings couldn't be saved";
    await p.click(chip(p, "lg-more", "hits"));
    assert.deepEqual(keys(p, "lg-on"), ["crit", "back", "max"]);
    says(p.$("message"), "The settings couldn't be saved");
  },

  async "a column is moved with the keys, which stay on it, and is taken off with Enter"() {
    const p = await ledger();
    const sent = () => p.sent().map(([, a]) => a.change.ledgerColumns.join(" "));
    chip(p, "lg-on", "max").focus();
    const at = () => p.doc.activeElement;
    await p.key(at(), "ArrowRight");
    assert.deepEqual(sent(), [], "it's the last already");
    await p.key(at(), "ArrowLeft");
    await p.key(at(), "ArrowLeft");
    assert.deepEqual([sent(), at().dataset.key, at().getAttribute("aria-label")], [["crit max back", "max crit back"], "max", "Biggest hit, 1 of 3"]);
    await p.key(at(), "ArrowRight");
    await p.key(at(), "End");
    await p.key(at(), "Home");
    assert.deepEqual(sent(), ["crit max back", "crit back max", "max crit back"]);
    // (Enter on a button is a click of no pointer.)
    for (const left of ["crit back", "back", ""]) { at().fire("click", { detail: 0 }); await flush(); assert.deepEqual(sent(), [left]); }
    says(p.$("lg-on"), "None");
    assert.ok(p.$("lg-more").contains(at()), "with none left the keys go on to what there is to add");
    assert.equal(p.$("lg-reset").disabled, false);
  },

  async "a column is dragged before or after another, and a click takes it off once"() {
    const p = await ledger();
    const sent = () => p.sent().map(([, a]) => a.change.ledgerColumns.join(" "));
    const lay = () => p.$("lg-on").children.forEach((b, i) => (b.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 90, top: 0, bottom: 26 })));
    const drag = async (key, ...xs) => {
      lay();
      const b = chip(p, "lg-on", key);
      const at = (type, x) => { for (const fn of [...(b.on[type] || [])]) fn({ type, button: 0, pointerId: 1, clientX: x, clientY: 13, preventDefault() {} }); };
      at("pointerdown", p.$("lg-on").children.indexOf(b) * 100 + 45);
      for (const x of xs) at("pointermove", x);
      const marked = p.$("lg-on").children.filter((c) => /drop-/.test(c.className)).map((c) => `${c.dataset.key} ${/drop-(\w+)/.exec(c.className)[1]}`);
      at("pointerup", xs.at(-1));
      b.fire("click", { detail: 1 });
      await flush();
      return marked;
    };
    assert.deepEqual([await drag("crit", 60, 275), sent()], [["max after"], ["back max crit"]]);
    assert.deepEqual([await drag("crit", 110), sent()], [["max before"], ["back crit max"]]);
    assert.deepEqual([await drag("crit", 180), sent()], [[], []], "let go where it was");
    assert.deepEqual([await drag("back", 47), sent()], [[], ["crit max"]], "hardly moved: a click");
  },

  async "eight columns at most; the rest wait till one is taken off"() {
    const p = await ledger({ ledger_columns: ["crit", "back", "front", "perfect", "double", "multi", "hits", "casts"] });
    assert.ok(p.$("lg-more").children.every((b) => b.disabled && /take one off first/.test(b.title)));
    await p.click(chip(p, "lg-on", "casts"));
    assert.ok(p.$("lg-more").children.every((b) => !b.disabled));
  },

  async "the keys are never left on nothing: the eighth added, Reset, and the button that picks the Ledger"() {
    const p = await ledger({ row_style: "tower", ledger_columns: ["crit", "back", "front", "perfect", "double", "multi", "hits"], skill_columns: ["damage", "share", "hits", "crit", "back", "front", "perfect"] });
    const at = () => p.doc.activeElement;
    const go = async (n) => { n.focus(); n.fire("click", { detail: 0 }); await flush(); };
    await go(p.$("lg-use"));
    assert.deepEqual([at().dataset.ledgerLook, at().disabled], ["table", false], "to its look");
    for (const [id, key, first] of [["lg", "casts", "max"], ["sk", "min", "hits"]]) {
      await go(chip(p, `${id}-more`, key));
      assert.deepEqual([keys(p, `${id}-on`).length, at().dataset.key, at() === p.$(`${id}-on`).children.at(-1)], [8, key, true], "to the one just added, the last shown");
      await go(p.$(`${id}-reset`));
      assert.deepEqual([p.$(`${id}-reset`).disabled, at().dataset.key, at() === p.$(`${id}-on`).children.at(-1)], [true, first, true]);
    }
    // Elsewhere, they stay there.
    p.$("show-cp").focus();
    p.status.appearance.ledger_columns = ["hits"];
    await p.poll();
    assert.deepEqual([keys(p, "lg-on"), at().id], [["hits"], "show-cp"]);
  },

  async "with another row style the ledger's part is off and says so, and one button picks it; the skills' isn't"() {
    const p = await ledger({ row_style: "tower" });
    const off = () => p.root.querySelectorAll(".lg-own").map((n) => n.classList.contains("off"));
    assert.deepEqual([off(), p.$("lg-other").hidden], [[true, true, true, true], false]);
    says(p.$("lg-other"), "Only with the Ledger row style", "Use the Ledger style");
    const inside = p.root.querySelectorAll(".lg-own").flatMap((n) => n.querySelectorAll("button"));
    assert.ok(inside.length > 15 && inside.every((b) => b.disabled));
    assert.ok(p.$("sk-more").children.every((b) => !b.disabled));
    await p.key(chip(p, "lg-on", "crit"), "Tab");
    await p.click("lg-use");
    assert.deepEqual(p.sent(), [["set_appearance", { change: { rowStyle: "ledger" } }]]);
    assert.deepEqual([off(), p.$("lg-other").hidden], [[false, false, false, false], true]);
    assert.ok(p.root.querySelectorAll("[data-ledger-look]").every((b) => !b.disabled));
  },

  async "read again and the same, the columns' buttons stay, with the keys or the pointer on them"() {
    const p = await ledger();
    const [first] = p.$("lg-on").children;
    await p.poll();
    assert.ok(p.$("lg-on").children[0] === first);
    // A setup from before there were any has the first three.
    delete p.status.appearance.ledger_columns;
    await p.poll();
    assert.deepEqual(keys(p, "lg-on"), ["crit", "back", "max"]);
  },

  "what it says fits goes by the widths rowstyles.css has"() {
    const [css, js] = [read("rowstyles.css"), read("settings.js")];
    const room = (look) => Object.fromEntries([...new RegExp(`^  ${look}: \\{ (rest.*) \\},$`, "m").exec(js)[1].matchAll(/(\w+): ([\d.]+)/g)].map((m) => [m[1], Number(m[2])]));
    // Every rule of a look's rows, joined: a later one's widths go over the first's.
    const rules = (look) => [...css.matchAll(new RegExp(`^\\[data-row-style="ledger"\\]${look}[^\\n{]*\\.row\\[data-figures\\] \\{([^}]*)\\}`, "gm"))].map((m) => m[1]).join("");
    const last = (text, name) => Number([...text.matchAll(new RegExp(`--lg-${name}: ([\\d.]+)em`, "g"))].at(-1)[1]);
    for (const [look, own] of [["table", ""], ["sheet", '\\[data-ledger="sheet"\\]'], ["bars", '\\[data-ledger="bars"\\]']]) {
      const text = rules(" ") + (own ? rules(own) : "");
      const near = (a, b) => assert.ok(Math.abs(a - b) < 0.02, `${look}: ${a} here, ${b} there (LEDGER_ROOM in settings.js)`);
      // (The figures' letters are 0.8 of the row's.)
      near(room(look).column, last(text, "rate") * 0.8);
      near(room(look).wide, last(text, "wide") * 0.8);
      near(room(look).gap, last(text, "space") * 0.8);
      near(room(look).rest, last(text, "who") + last(text, "rest"));
      const power = new RegExp(`^@container ledger \\(min-width: 20em\\) \\{\\n  \\[data-row-style="ledger"\\]${own}\\.show-cp \\.row\\[data-figures\\] \\{ --lg-who: ([\\d.]+)em; \\}`, "m");
      // (The bars have the table's.)
      near(room(look).power, Number((power.exec(css) || new RegExp(power.source.replace(own, ""), "m").exec(css))[1]) - last(text, "who"));
    }
    assert.match(js, /^const POWER_FROM = 20;$/m);
    // The table's own steps, for its first three.
    const steps = (power) => [...css.matchAll(new RegExp(`^@container ledger \\(min-width: ([\\d.]+)em\\) \\{\\n  \\[data-row-style="ledger"\\]${power ? "" : ":not\\(\\.show-cp\\)"} \\.row \\{ [^}]*--lg-(?:cells: flex|second: block|third: block);`, "gm"))].map((m) => Number(m[1]));
    const has = /^const FIRST_THREE = \{ power: \[(.*?)\], none: \[(.*?)\] \};$/m.exec(js).slice(1).map((l) => l.split(", ").map(Number));
    assert.deepEqual(has, [steps(true), steps(false)]);
  },

  "and an open row's by the widths app.js and style.css have"() {
    const [css, app, js, rust] = [read("style.css"), read("app.js"), read("settings.js"), readFileSync(new URL("../src/store.rs", import.meta.url), "utf8")];
    const theirs = Object.fromEntries([.../^const SKILL_COLUMNS = \{\n([\s\S]*?)^\};/m.exec(app)[1].matchAll(/^  (\w+): \[.*?, ([\d.]+)(?:, true)?\],$/gm)].map((m) => [m[1], Number(m[2])]));
    const ours = Object.fromEntries([.../^const SKILL_ROOM = \{ (.*) \};$/m.exec(js)[1].matchAll(/(\w+): ([\d.]+)/g)].map((m) => [m[1], Number(m[2])]));
    assert.ok(Object.keys(theirs).length > 10);
    assert.deepEqual(ours, theirs);
    const number = (name) => Number(new RegExp(`^const ${name} = ([\\d.]+);$`, "m").exec(js)[1]);
    assert.equal(number("SKILL_NAME"), Number(/\.skill-figures > span \{[^}]*100cqi - ([\d.]+)em - var\(--end\)/.exec(css)[1]));
    // (Its letters are widgets.css's --f-text: how many px of the meter's 14, and the letters' own
    // step with any font but the launcher's.)
    const sheet = read("widgets.css");
    assert.match(sheet, /^\.skills \{[^}]*font-size: var\(--f-text\);/m);
    const px = Number(/^  --f-text: calc\(([\d.]+) \* var\(--k\) \* var\(--u\)\);$/m.exec(sheet)[1]);
    const own = Number(/^:root \{[^}]*?--k: ([\d.]+);/m.exec(sheet)[1]);
    const launcher = Number(/^:root\[data-font="launcher"\] \{[^}]*?--k: ([\d.]+);/m.exec(sheet)[1]);
    const letters = /^const SKILL_LETTERS = \[([\d.]+), ([\d.]+)\];$/m.exec(js).slice(1).map(Number);
    [launcher, own].forEach((k, i) => assert.ok(Math.abs(letters[i] - (px * k) / 14) < 0.001, `${letters[i]} here, ${(px * k) / 14} there (SKILL_LETTERS in settings.js)`));
    const styles = [.../pub const ROW_STYLES: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
    const sides = [.../^const SKILL_SIDES = \{ (.*) \};$/m.exec(js)[1].matchAll(/(\w+): \[[\d.]+, [\d.]+\]/g)].map((m) => m[1]);
    assert.ok(sides.length > 7);
    for (const name of sides) assert.ok(styles.includes(name), name);
  },

  async "it says when the meter hasn't room for them all, and only the meter's frame asks how wide it is"() {
    const six = ["crit", "back", "front", "max", "hits", "avg"];
    const p = await ledger({ ledger_columns: six }, { meter: { x: 0, y: 0, w: 420, h: 200 } });
    assert.deepEqual([p.$("lg-fit").hidden, p.$("lg-fit").textContent], [false, "Your meter is 420 px wide: about 3 of these 6 fit. Make it wider, or pick Lines."]);
    p.status.appearance.ledger_look = "lines";
    await p.poll();
    assert.equal(p.$("lg-fit").hidden, true, "Lines wraps");
    p.status.appearance.ledger_look = "table";
    p.layout = { meter: { x: 0, y: 0, w: 600, h: 200 } };
    p.$("mt-panel-columns").fire("pointerenter");
    await flush();
    assert.equal(p.$("lg-fit").hidden, true, "made wider");
    // (Never placed by hand: as wide as it comes.)
    assert.equal((await ledger({ ledger_columns: six })).$("lg-fit").hidden, false);
    assert.equal((await ledger()).$("lg-fit").hidden, true, "the first three fit");
    assert.ok((await open()).calls.every(([c]) => c !== "hud_layout"));
    // Large letters and the bars: as many as are drawn, and none said as none.
    const bars = (w) => ledger({ ledger_look: "bars", font_size: 18, ledger_columns: ["crit", "back", "front", "perfect", "double", "multi", "hits"] }, { meter: { x: 0, y: 0, w, h: 200 } });
    says((await bars(520)).$("lg-fit"), "520 px wide: about 2 of these 7 fit");
    says((await bars(420)).$("lg-fit"), "420 px wide: none of these 7 fit");
  },

  async "the same for an open row's columns, in any row style"() {
    const eight = ["damage", "share", "hits", "crit", "back", "avg", "max", "min"];
    const p = await ledger({ skill_columns: eight, ledger_look: "lines", font_size: 14 }, { meter: { x: 0, y: 0, w: 420, h: 200 } });
    assert.deepEqual([p.$("sk-fit").hidden, p.$("sk-fit").textContent], [false, "Your meter is 420 px wide: about 4 of these 8 fit. Make it wider."]);
    // (The numbers the real page drew at this size: fewer in the ladder, whose list is indented
    // more, and one more in either with the launcher's fonts, whose letters are smaller.)
    const drawn = async (row_style, font) => {
      Object.assign(p.status.appearance, { row_style, font });
      await p.poll();
      return Number(/about (\d) of these 8/.exec(p.$("sk-fit").textContent)[1]);
    };
    assert.deepEqual([await drawn("ladder", "Calibri Light"), await drawn("ladder", "Launcher")], [3, 4]);
    assert.deepEqual([await drawn("blocks", "Calibri Light"), await drawn("blocks", "Launcher")], [4, 5]);
    p.layout = { meter: { x: 0, y: 0, w: 620, h: 200 } };
    p.$("mt-panel-columns").fire("pointerenter");
    await flush();
    assert.equal(p.$("sk-fit").hidden, true, "made wider");
    p.layout = { meter: { x: 0, y: 0, w: 260, h: 200 } };
    p.$("mt-panel-columns").fire("pointerenter");
    await flush();
    assert.equal(p.$("sk-fit").hidden, false);
    await p.click("sk-reset");
    assert.equal(p.$("sk-fit").hidden, true, "the first three always show");
  },

  "every tab has its name over what a search finds in it"() {
    const html = read("settings.html");
    for (const tab of [...TABS, "meter"]) assert.match(html, new RegExp(`id="tab-${tab}"[^>]*>\\s*<h3 class="panel-title"><button type="button" class="gk-link" data-to-tab="${tab}">`), tab);
  },
});
