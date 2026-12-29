// The settings page run whole, as the page has it (its elements, and every script of its own in
// its order, with the shared theme.js and pagekit.js), around a stand-in for the app: what each
// tab draws and says, what each switch sends, the search, the keybinds, your sounds, and a
// widget's own settings in a frame. settingspage.test.mjs has what it does as it's shown and left.
// node crates/glass-cannon/ui-tests/settingslook.test.mjs (exits non-zero on a failure).
// Made-up names only.

import vm from "node:vm";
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
}

const SOUNDS = () => ({ on: true, volume: 75, off: ["cubes"], alerts: { boss: "builtin:a", cube: "made-up.mp3" }, built_in: [{ id: "builtin:a", name: "Soft bell" }], files: [{ name: "made-up.mp3", uses: 1 }, { name: "another made-up.wav", uses: 0 }] });
// A computed colour: an element's own, else its theme's (theme.css); the page's root has the launcher's.
const FILLS = { night: "#c397d8", teal: "#124559", rose: "#f2a8a4" };
const colourOf = (n, name) => n?.props?.[name] ?? (n?.tag === "html" ? "#b8a7ff" : name === "--accent-fill" ? FILLS[n?.dataset?.theme] : undefined) ?? "";
const check = (text, level = "ok") => ({ level, text });
const STATUS = () => ({
  version: "0.0.0", npcap: check("1.80"), data: check("7,105 skills · 9,000 mobs & NPCs"), details: check("4,000 skills"), record: false, recording_now: false, scope: "party", auto_scope: true, party_size: 0,
  appearance: { ...APPEARANCE(), highlight: "self", bar_color: "theme", info_bar: false, quiet_notes: true, combat_power: true, odyle: true, fill_tint: false, row_motion: true, row_style: "blocks" },
  refresh_ms: 500, boss_hp: true, boss_casts: true, boss_mechanics: true, boss_on_you: true, cubes_need_key: true, cube_keys: 3, timer_region: "eu", alert_lead_min: 5, party_cooldowns_by_class: false, pet_souls: true,
  widgets: ["meter", "target"], arranging: false, alert_sound: true, hide_after_s: 10, meter_hide_after_s: null, launcher_close: "ask", close_with_game: false, hide_for_menus: true, hide_for_arena: true, hide_for_loading: false,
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

async function open({ frame = "", tab = null, change = {}, refuse = {}, hold = false } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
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
  const p = { doc, root, $: doc.getElementById, calls: [], status: { ...STATUS(), ...change }, sounds: SOUNDS(), refuse, stored: tab ? { "settings-tab": tab } : {}, polls: [], timers: [], windowOn: {}, played: [] };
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
    postMessage() {},
    __TAURI__: {
      core: {
        async invoke(cmd, args) {
          p.calls.push(args === undefined ? [cmd] : [cmd, JSON.parse(JSON.stringify(args))]);
          if (waits) await waits;
          if (p.refuse[cmd]) throw p.refuse[cmd];
          const answer = { settings_status: p.status, sounds: p.sounds, list_fonts: [{ name: "Made Mono", mono: true }, { name: "Made Sans", mono: false }], export_setup: "C:\\made-up\\setup.json", create_shortcuts: "added to Desktop", set_vitals: LOOKS.vitals_setup, ...LOOKS }[cmd];
          if (cmd === "set_appearance") return structuredClone(p.status.appearance);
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
  for (const [, f] of read("settings.html").matchAll(/<script src="([^"]+)"/g)) if (f !== "inshell.js") vm.runInContext(read(f), context, { filename: f });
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
const TABS = ["appearance", "overlay", "alerts", "keybinds", "general"];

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
  ["fade-choice", "30", "set_hide_after", { seconds: 30 }], ["meter-fade", "same", "set_meter_hide_after", { seconds: null }], ["meter-fade", "120", "set_meter_hide_after", { seconds: 120 }],
  ["launcher-close", "end", "set_launcher_close", { close: "end" }], ["inspect-grades", "all", "set_inspect_grades", { mode: "all" }], ["inspect-grading", "aion2index", "set_inspect_grading", { system: "aion2index" }],
  ["legion-members", "kisk", "set_legion_members", { source: "kisk" }], ["history-keep", "0", "set_history_keep", { keep: 0 }], ["volume-choice", "25", "set_sound_volume", { volume: 25 }],
  ["scope-choice", "auto", "set_scope", { scope: null }], ["scope-choice", "mine", "set_scope", { scope: "mine" }], ["refresh-choice", "100", "set_refresh", { ms: 100 }], ["highlight-choice", "all", "set_appearance", { change: { highlight: "all" } }],
  ["row-style-choice", "tower", "set_appearance", { change: { rowStyle: "tower" } }], ["party-sort", "gs_desc", "set_party_sort", { sort: "gs_desc" }], ["region-choice", "kr", "set_timer_region", { region: "kr" }], ["lead-choice", "15", "set_alert_lead", { minutes: 15 }],
  ["party-cd-choice", "class", "set_party_cooldowns_by_class", { on: true }], ["tf-value", "frame", "set_target_setup", { change: { classLook: "frame" } }], ["dp-who", "me", "set_death_popup_look", { look: { ...LOOKS.death_popup_look, who: "me" } }],
];

// What's saved, for each choice: the setting it's read from, and the value its button has.
const SAVED = [
  ["fade-choice", "hide_after_s"], ["meter-fade", "meter_hide_after_s", (v) => (v === "same" ? null : Number(v))], ["launcher-close", "launcher_close"], ["history-keep", "history_keep"], ["inspect-grades", "inspect_grades"],
  ["inspect-grading", "inspect_grading"], ["legion-members", "legion_members"], ["party-sort", "party_sort"], ["region-choice", "timer_region"], ["lead-choice", "alert_lead_min"], ["refresh-choice", "refresh_ms"],
];

await run({
  async "as it loads it asks the app what it always asked, once each, and changes nothing"() {
    const p = await open();
    assert.deepEqual(p.calls.map(([c]) => c).sort(), ["cast_bar_setup", "cooldowns_look", "death_popup_look", "settings_status", "sounds", "target_setup", "vitals_setup"]);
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
      "The size is for the overlay and the launcher's pages. The font, the colours and the edge are the overlay's.");
    assert.equal(p.root.querySelector('[data-theme-choice="night"]').ariaChecked, "true");
    assert.equal(p.root.querySelectorAll("[data-theme-choice]").filter((b) => b.ariaChecked === "true").length, 1);
    for (const id of ["part-accent", "part-numbers", "part-lines", "part-fills", "part-background", "text-colours"]) assert.equal(p.$(id).children.find((b) => b.ariaChecked === "true").textContent, "Theme", id);
    says(p.panel("overlay"), "Hide for game menus", "Fade outside combat", "With them", "Arrange", "Vitals arcs", "Healing received", "Market pins", "launcher's Widgets page");
    assert.deepEqual(p.root.querySelectorAll("[data-widget]").filter((b) => on(b) === "true").map((b) => b.dataset.widget), ["meter", "target"]);
    assert.equal(p.root.querySelectorAll("[data-widget]").length, 24);
    says(p.panel("alerts"), "Alert sound", "75%", "Boss warning", "World timer", "made-up.mp3", "Played by 1 thing", "Nothing plays it yet", "Add a sound", "Pet souls");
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

  async "a click on a choice sends that one; less and more send the next step"() {
    const p = await open();
    for (const [name, value, cmd, args] of CHOICES) {
      p.calls.length = 0;
      await p.click(p.root.querySelector(`[data-${name}="${value}"]`));
      assert.deepEqual(p.sent(), [[cmd, args]], `${name} ${value}`);
    }
    for (const id of ["font-up", "font-down", "opacity-up", "text-op-down", "parts-reset"]) await p.click(id);
    assert.deepEqual(p.sent().map(([, { change }]) => change), [{ fontSize: 15 }, { fontSize: 13 }, { opacity: 65 }, { textOpacity: 90 }, { backgroundColor: "theme", accentColor: "theme", numberColor: "theme", lineColor: "theme", fillColor: "theme" }]);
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
    // Each theme's tile is in its own colours.
    for (const b of p.root.querySelectorAll("[data-theme-choice]")) assert.equal(b.querySelector(".st-art").dataset.theme, b.dataset.themeChoice);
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
    assert.ok(p.panel("appearance").hasAttribute("data-miss"));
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
    assert.deepEqual(p.$("font-list").children.map((n) => n.textContent), ["Default", "Cascadia Mono (built in)", "Monospace", "Made Mono", "Other fonts", "Made Sans"]);
    p.$("font-filter").value = "zzz";
    p.$("font-filter").fire("input", { target: p.$("font-filter") });
    says(p.$("font-list"), "No fonts match");
    p.$("font-filter").value = "sans";
    p.$("font-filter").fire("input", { target: p.$("font-filter") });
    p.calls.length = 0;
    await p.key("font-filter", "Enter");
    assert.deepEqual([p.sent(), p.$("font-menu").hidden], [[["set_appearance", { change: { font: "Made Sans" } }]], true]);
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
    assert.deepEqual(boxes.map(([l]) => l), ["counting", "rows", "on the meter"]);
    says(meter.$("scope-hint"), "Follows your party");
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
    assert.deepEqual((await shown("boss-timers"))[1].map(([l]) => l), ["boss warnings"], "another widget's name is said");
    assert.deepEqual((await shown("target"))[1][0][1].slice(0, 4), ["Class colour", "Rank", "HP %", "Class"]);
    const [death] = await shown("death-popup");
    assert.deepEqual([death.$("dp-seconds-value").textContent, on(death.$("dp-sound"))], ["8 s", "true"]);
  },

  "every tab has its name over what a search finds in it"() {
    const html = read("settings.html");
    for (const tab of [...TABS, "meter"]) assert.match(html, new RegExp(`id="tab-${tab}"[^>]*>\\s*<h3 class="panel-title"><button type="button" class="gk-link" data-to-tab="${tab}">`), tab);
  },
});
