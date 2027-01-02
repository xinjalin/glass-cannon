// The overlay over the game: shows the widgets chosen in the settings, places them,
// arranges them (launcher → arrange), fades the fight widgets outside combat, and draws the
// boss warnings and timers from what the meter widget sends up. Text from the game is set
// with textContent, never innerHTML.

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;
const $ = (id) => document.getElementById(id);

// ---- one round trip a tick
//
// Every widget asks the app for its own data, most of them ten times a second, and each
// question used to be a command of its own: about a hundred a second with a full overlay,
// some 2 ms each to carry there and back whatever the answer, answered one at a time. The
// widgets tick together, so their questions queued behind each other; and nothing kept a
// widget from asking again before its last answer came, so on a machine that couldn't
// keep up the queue only grew, and the bars showed older and older news.
//
// The widgets get `invoke` from this page (panel.js). What they ask in the same moment
// is gathered here and sent as one command (the app's batch.rs answers each as if it
// had come alone):
// - the same question from several widgets (three ask for your HP and MP) goes once;
// - one batch is on its way at a time, and a question waits in the next one at most
//   once: a slow machine gets its answers less often, never later and later.
// Only what the app says a batch can carry goes this way (the commands the widgets
// poll); a click's command goes straight, as before. With an app that has no batches
// (a preview), everything does.
const BATCH_WAIT_MS = 3;
let batchable = new Set();
// What's been asked since the last batch left, by command and arguments.
let asked = new Map();
let batchOut = false;
let batchTimer = 0;

function ask(cmd, args, options) {
  if (!batchable.has(cmd)) return invoke(cmd, args, options);
  const key = `${cmd}|${args == null ? "" : JSON.stringify(args)}`;
  let call = asked.get(key);
  if (!call) {
    call = { cmd, args: args ?? null, waiters: [] };
    asked.set(key, call);
  }
  const answer = new Promise((ok, fail) => call.waiters.push([ok, fail]));
  // A moment for the other widgets ticking now to ask theirs.
  if (!batchOut && !batchTimer) batchTimer = setTimeout(sendBatch, BATCH_WAIT_MS);
  return answer;
}

async function sendBatch() {
  batchTimer = 0;
  if (batchOut || !asked.size) return;
  const calls = [...asked.values()];
  asked = new Map();
  batchOut = true;
  let answers = null;
  let failed = "no answer";
  try {
    answers = await invoke("hud_batch", { calls: calls.map((c) => ({ cmd: c.cmd, args: c.args })) });
  } catch (e) {
    // No batches after all: each question by itself from here on.
    failed = e;
    batchable = new Set();
  }
  batchOut = false;
  calls.forEach((c, i) => {
    const a = answers && answers[i];
    c.waiters.forEach(([ok, fail], n) => {
      if (!a) fail(failed);
      else if ("err" in a) fail(a.err);
      // Each asker its own copy, should one change what it's given.
      else ok(n ? structuredClone(a.ok) : a.ok);
    });
  });
  // What was asked while it was away goes now.
  if (asked.size && !batchTimer) batchTimer = setTimeout(sendBatch, 0);
}

// (The app's own object is sealed; the place it sits in isn't.)
tauri.core = Object.assign({}, tauri.core, { invoke: ask });

// ---- what a frame listens to stops with the frame
//
// The frames listen for the app's news through this page, so what they gave it to call
// stayed on its list when they were taken away (a widget turned off) or loaded again (a
// setup taken in, a settings panel opened): the app went on calling into pages long gone,
// and each was kept whole in memory for it. So a listener that belongs to a frame is taken
// off as that frame's page goes. Here rather than in the frames' own pages: this way it's
// every one of them, however it came by the app, and this page's code still runs when the
// frame's no longer does (a listener the app hadn't confirmed yet).
const listenToApp = tauri.event.listen;
// The frame whose page a function is from (each page has a Function of its own); none:
// this page's.
function frameOf(fn) {
  for (let i = 0; i < window.length; i += 1) {
    try {
      if (fn instanceof window[i].Function) return window[i];
    } catch {
      // A frame that isn't ours to look into.
    }
  }
  return null;
}
function listenFor(name, handler, options) {
  const frame = frameOf(handler);
  if (!frame) return listenToApp(name, handler, options);
  let held = handler;
  const listening = listenToApp(name, (e) => held && held(e), options);
  frame.addEventListener("pagehide", () => {
    if (!held) return;
    held = null;
    listening.then((stop) => stop()).catch(() => {});
  });
  return listening.then((stop) => () => {
    held = null;
    return stop();
  });
}
tauri.event = Object.assign({}, tauri.event, { listen: listenFor });

invoke("hud_batchable")
  .then((list) => {
    batchable = new Set(list);
  })
  .catch(() => {});

// Where each widget goes at first: its top left as a fraction of the overlay, and its size
// in CSS pixels (the meter's height follows its rows).
const DEFAULTS = {
  meter: { x: 0.72, y: 0.28, w: 420, h: 230 },
  "boss-warnings": { x: 0.3, y: 0.3, w: 0.4, h: 120 },
  "boss-timers": { x: 0.015, y: 0.47, w: 300, h: 150 },
  cubes: { x: 0.72, y: 0.06, w: 280, h: 150 },
  target: { x: 0.37, y: 0.02, w: 380, h: 170 },
  // Over your character's head, where your eyes are in a fight.
  stagger: { x: 0.41, y: 0.26, w: 0.18, h: 44 },
  // Up and to the right of your head, over the damage you deal: clear of the others.
  "attack-direction": { x: 0.62, y: 0.22, w: 0.1, h: 44 },
  player: { x: 0.37, y: 0.8, w: 300, h: 70 },
  // Around your character, in the middle of the screen.
  vitals: { x: 0.33, y: 0.36, w: 0.34, h: 300 },
  // Under your character (and the vitals arcs), over the action bar.
  "cast-bar": { x: 0.4, y: 0.64, w: 0.2, h: 48 },
  // The combat text, about your character: what you deal to its right, what you take to
  // its left, healing you get over it, healing you give further right.
  "combat-text": { x: 0.56, y: 0.3, w: 200, h: 260 },
  "combat-text-taken": { x: 0.33, y: 0.3, w: 200, h: 260 },
  "combat-text-healed": { x: 0.455, y: 0.2, w: 170, h: 160 },
  "combat-text-heals": { x: 0.68, y: 0.3, w: 200, h: 260 },
  party: { x: 0.015, y: 0.3, w: 260, h: 150 },
  cooldowns: { x: 0.6, y: 0.66, w: 300, h: 230 },
  // Right of the cooldowns, under the pets: clear of the others.
  "status-effects": { x: 0.815, y: 0.78, w: 240, h: 160 },
  // Under your character, above the game's own skill bar.
  "action-bar": { x: 0.36, y: 0.72, w: 0.28, h: 80 },
  // The other action bars, above the first.
  "action-bar-2": { x: 0.36, y: 0.66, w: 300, h: 50 },
  "action-bar-3": { x: 0.36, y: 0.6, w: 300, h: 50 },
  "action-bar-4": { x: 0.36, y: 0.54, w: 300, h: 50 },
  "action-bar-5": { x: 0.18, y: 0.66, w: 300, h: 50 },
  "action-bar-6": { x: 0.18, y: 0.6, w: 300, h: 50 },
  "party-cooldowns": { x: 0.015, y: 0.68, w: 330, h: 220 },
  "timer-pins": { x: 0.3, y: 0.06, w: 300, h: 80 },
  timers: { x: 0.015, y: 0.05, w: 330, h: 280 },
  pets: { x: 0.79, y: 0.5, w: 320, h: 230 },
  farm: { x: 0.79, y: 0.26, w: 300, h: 90 },
  // Over the middle, under the target frame: a death is told where you look.
  "death-popup": { x: 0.36, y: 0.14, w: 360, h: 180 },
  // Top right, out of the fight's way, over the farming widget.
  "market-pins": { x: 0.79, y: 0.08, w: 300, h: 120 },
  // Top middle, between the target frame and the stagger bar.
  "character-notice": { x: 0.4, y: 0.19, w: 0.2, h: 64 },
};

// The side widgets: their page, label, whether they take the mouse (the world timers have
// buttons; the others only show), and whether they're always as tall as what they
// show (the target frame with its stagger gauge, the party cooldowns' whole party: never
// cut off). A bare one (the vitals arcs) has no panel, so no frosted plate behind it; a
// quiet one (the character notice) has none while it has nothing to say, as its page tells
// (gc-empty).
const SIDE_WIDGETS = {
  target: { page: "target.html", label: "target", passive: true, grows: true },
  // A bar and its line of text, no panel.
  stagger: { page: "stagger.html", label: "stagger bar", passive: true, bare: true },
  // A word and no panel, a large one reaching past its box; set up beside it while
  // arranging (⚙).
  "attack-direction": { page: "attackdirection.html", label: "attack direction", passive: true, bare: true, bleed: 40, settings: "attackdirectionsettings.html" },
  player: { page: "player.html", label: "player bars", passive: true },
  // No panel: no frosted plate behind it either.
  vitals: { page: "vitals.html", label: "vitals arcs", passive: true, bare: true, bleed: 240 },
  // The same: a bar and no panel, its effect reaching past its box.
  "cast-bar": { page: "castbar.html", label: "cast bar", passive: true, bare: true, bleed: 160 },
  // The combat text's areas: numbers and no panel, an arc or a crit's pop reaching past
  // the box; each set up from a panel beside it while arranging (⚙).
  ...Object.fromEntries(
    [
      ["dealt", "combat-text", "combat text: damage dealt"],
      ["taken", "combat-text-taken", "combat text: damage taken"],
      ["healed", "combat-text-healed", "combat text: healing received"],
      ["heals", "combat-text-heals", "combat text: healing done"],
    ].map(([area, id, label]) => [id, { page: `combattext.html?area=${area}`, label, passive: true, bare: true, bleed: 120, settings: `combattextsettings.html?area=${area}` }]),
  ),
  party: { page: "party.html", label: "party frames", passive: true },
  // Always as tall as it shows: its list grows with the skills, its timeline is a bar.
  cooldowns: { page: "cooldowns.html", label: "cooldowns", passive: true, grows: true },
  // Rows on a dark band of their own, no panel; set up beside it while arranging (⚙).
  "status-effects": { page: "statuseffects.html", label: "status effects", passive: true, grows: true, bare: true, settings: "statuseffectssettings.html" },
  // The action bars: no box, as wide and tall as what they show, each set up from a panel
  // beside it while arranging (⚙).
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6].map((n) => [n === 1 ? "action-bar" : `action-bar-${n}`, { page: `actionbar.html?bar=${n}`, label: `action bar ${n}`, passive: true, grows: true, bare: true, fitWidth: true, settings: `barsettings.html?bar=${n}` }]),
  ),
  "party-cooldowns": { page: "party-cooldowns.html", label: "party cooldowns", passive: true, grows: true },
  timers: { page: "timers.html", label: "world timers", passive: false },
  // No box, as big as what it shows, set up beside it while arranging (⚙).
  "timer-pins": { page: "timerpins.html", label: "timer pins", passive: true, grows: true, bare: true, fitWidth: true, settings: "timerpinsettings.html" },
  pets: { page: "pets.html", label: "pet tracker", passive: false },
  // Only rows, as tall as they are; set up beside it while arranging (⚙). Clicks go
  // through it to the game, but for its reset button (a hot spot).
  farm: { page: "farm.html", label: "farming", passive: false, hot: true, grows: true, settings: "farmsettings.html" },
  // Cards with no box, as tall as they are; set up beside it while arranging (⚙).
  "death-popup": { page: "deathpopup.html", label: "death popup", passive: true, grows: true, bare: true, settings: "settings.html?frame=death-popup" },
  // A row a pinned item, as tall as they are; set up beside it while arranging (⚙). Clicks
  // go through it to the game, but for its refresh button (a hot spot): the one thing
  // that asks A2-Tracker for its prices.
  "market-pins": { page: "marketpins.html", label: "market pins", passive: false, hot: true, grows: true, settings: "marketpinssettings.html" },
  // What to do while the app doesn't know your character, and nothing at all otherwise.
  "character-notice": { page: "characternotice.html", label: "character notice", passive: true, grows: true, quiet: true },
};
// The other widgets' settings, beside them while arranging (⚙): their sections of the
// settings page (settings.html?frame=…), or a page of their own.
const WIDGET_SETTINGS = {
  meter: "settings.html?frame=meter",
  "boss-warnings": "settings.html?frame=boss-warnings",
  "boss-timers": "settings.html?frame=boss-timers",
  cubes: "settings.html?frame=cubes",
  cooldowns: "settings.html?frame=cooldowns",
  "party-cooldowns": "partycooldownssettings.html",
  vitals: "settings.html?frame=vitals",
  "cast-bar": "settings.html?frame=cast-bar",
  target: "settings.html?frame=target",
  timers: "settings.html?frame=timers",
  party: "partysettings.html",
};
const settingsOf = (id) => (SIDE_WIDGETS[id] && SIDE_WIDGETS[id].settings) || WIDGET_SETTINGS[id];
// The glass of one widget, over its settings (the Glass row): the overall choice, or its own.
// Not for a bare one, which has no panel to see through; and no frost for the three drawn in
// this page, which never have a plate behind them.
const hasGlass = (id) => !(SIDE_WIDGETS[id] && SIDE_WIDGETS[id].bare);
const DRAWN_HERE = ["boss-warnings", "boss-timers", "cubes"];
const GLASSES = [["overall", "Overall"], ["frosted", "Frosted"], ["tinted", "Tinted"], ["clear", "Clear"]];
// Whether there's a panel to open beside it (⚙): its settings, or the Glass row alone.
const hasPanel = (id) => !!settingsOf(id) || hasGlass(id);
// Every widget's name while arranging (the menu, its tab, its settings), in the settings' order.
const LABELS = [
  ["meter", "meter"],
  ["boss-warnings", "boss warnings"],
  ["boss-timers", "boss timers"],
  ["cubes", "hidden cubes"],
  ["target", "target frame"],
  ["stagger", "stagger bar"],
  ["attack-direction", "attack direction"],
  ["player", "player bars"],
  ["vitals", "vitals arcs"],
  ["cast-bar", "cast bar"],
  ["combat-text", "combat text: damage dealt"],
  ["combat-text-taken", "combat text: damage taken"],
  ["combat-text-healed", "combat text: healing received"],
  ["combat-text-heals", "combat text: healing done"],
  ["party", "party frames"],
  ["cooldowns", "cooldowns"],
  ["status-effects", "status effects"],
  ["action-bar", "action bar 1"],
  ["action-bar-2", "action bar 2"],
  ["action-bar-3", "action bar 3"],
  ["action-bar-4", "action bar 4"],
  ["action-bar-5", "action bar 5"],
  ["action-bar-6", "action bar 6"],
  ["party-cooldowns", "party cooldowns"],
  ["timers", "world timers"],
  ["timer-pins", "timer pins"],
  ["pets", "pet tracker"],
  ["farm", "farming"],
  ["death-popup", "death popup"],
  ["market-pins", "market pins"],
  ["character-notice", "character notice"],
];
// The arrange menu's groups, in its order, each widget in one. (One in none of them still
// shows there, in a last group: menuGroups.)
const MENU_GROUPS = [
  { id: "fight", name: "meter and fight", widgets: ["meter", "target", "stagger", "attack-direction", "death-popup"] },
  { id: "character", name: "your character", widgets: ["player", "vitals", "cast-bar", "cooldowns", "status-effects"] },
  { id: "combat-text", name: "combat text", widgets: ["combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals"] },
  { id: "action-bars", name: "action bars", widgets: ["action-bar", "action-bar-2", "action-bar-3", "action-bar-4", "action-bar-5", "action-bar-6"] },
  { id: "party", name: "party", widgets: ["party", "party-cooldowns"] },
  { id: "bosses", name: "bosses", widgets: ["boss-warnings", "boss-timers"] },
  { id: "world", name: "world", widgets: ["timers", "timer-pins", "cubes", "pets", "farm", "market-pins"] },
  { id: "system", name: "system", widgets: ["character-notice"] },
];
// Their names there, where the group's already says the rest.
const SHORT_LABELS = {
  "combat-text": "damage dealt",
  "combat-text-taken": "damage taken",
  "combat-text-healed": "healing received",
  "combat-text-heals": "healing done",
  "action-bar": "bar 1",
  "action-bar-2": "bar 2",
  "action-bar-3": "bar 3",
  "action-bar-4": "bar 4",
  "action-bar-5": "bar 5",
  "action-bar-6": "bar 6",
  party: "frames",
  "party-cooldowns": "cooldowns",
  "boss-warnings": "warnings",
  "boss-timers": "timers",
};
// The grids widgets can snap to while arranging (CSS pixels; 0: none), and the default.
const GRIDS = [0, 8, 16, 32, 64];
const DEFAULT_GRID = 16;
// Widths up to 1 are fractions of the overlay's width (the warnings span its middle).
const px = (w) => (w <= 1 ? w * innerWidth : w);

// Widget places by name, "_grid" (the grid they snap to), and the line-ups' "_guides" (which
// kinds are on) and "_lines" (your own).
let layout = {};
let shown = new Set();
const grid = () => (GRIDS.includes(layout._grid) ? layout._grid : DEFAULT_GRID);
const snap = (v) => (grid() ? Math.round(v / grid()) * grid() : v);
// Heights the widgets asked for to fit (the meter's rows), kept apart from the saved
// layout so loading it doesn't undo them.
const fitted = {};
// Widths the widgets that fit their width asked for (the action bars).
const fittedWidth = {};
let editing = false;

// Where a widget is and how big, in CSS pixels, by the layout.
function boxOf(el) {
  const id = el.dataset.widget;
  const p = { ...DEFAULTS[id], ...(layout[id] || {}) };
  // A widget that fits its content: the meter and the growing ones exactly; the other
  // side widgets up to the height you gave them (they scroll beyond it). While arranging,
  // those show that full height, the most they'll take, so they're placed clear of each
  // other. A growing side widget moves up rather than run off the bottom.
  const grows = el.dataset.grows !== undefined;
  if (fitted[id]) p.h = el.dataset.side === undefined || grows ? fitted[id] : editing ? p.h : Math.min(fitted[id], p.h);
  // One that fits its width (an action bar) is as wide as it shows; while arranging, never
  // too small to grab.
  let w = px(p.w);
  if (el.dataset.fitWidth !== undefined && fittedWidth[id]) w = fittedWidth[id];
  if (el.dataset.fitWidth !== undefined && editing) {
    w = Math.max(w, 120);
    p.h = Math.max(p.h, 36);
  }
  const most = mostOf(el, { w, h: p.h });
  return { left: Math.min(Math.max(0, p.x * innerWidth), most.left), top: Math.max(0, Math.min(p.y * innerHeight, most.top)), w, h: p.h };
}
// The furthest right and down a widget of that size goes.
function mostOf(el, { w, h }) {
  return { left: innerWidth - Math.min(w, innerWidth), top: innerHeight - (el.dataset.grows !== undefined ? h : 40) };
}

function place() {
  for (const el of document.querySelectorAll(".widget")) {
    const b = boxOf(el);
    Object.assign(el.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.w}px`, height: `${b.h}px` });
  }
  reportRects();
  // (Only while arranging.)
  drawNudge();
}

// The app lets the mouse through everywhere but the widgets that take it, so it needs
// their boxes (in device pixels from the overlay's top left).
let rectsKey = "";
// A widget that takes the mouse only on a spot of its own (the farming widget's reset
// button): the spot, in CSS pixels from the widget's top left, as its page last gave it
// (gc-hot). None: it takes no clicks at all.
const hotSpots = {};
// The widgets there are to see. One showing only its note is gone with settings → hide empty
// notes (not while arranging): nothing of it to click or put a plate behind. A quiet one with
// nothing to say is gone whatever the settings.
function widgetsToSee() {
  const quiet = document.documentElement.classList.contains("quiet-notes");
  const gone = (el) => !editing && el.classList.contains("blank") && (quiet || el.dataset.quiet !== undefined);
  return [...document.querySelectorAll(".widget:not([hidden])")].filter((el) => !gone(el));
}
// Whether a widget's faded away just now.
const fadedOut = (el) => !editing && el.classList.contains("fades") && document.documentElement.classList.contains(el.dataset.widget === "meter" ? "meter-faded" : "faded");
// (`ofMate`: it's the companion that moved, and nothing it stands on.)
function reportRects(ofMate = false) {
  if (!ofMate) mateLooks();
  const dpr = window.devicePixelRatio || 1;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left * dpr, y: r.top * dpr, width: r.width * dpr, height: r.height * dpr };
  };
  const shown = widgetsToSee();
  const rects = shown
    .filter((el) => !el.classList.contains("passive"))
    .map((el) => {
      // All of it while arranging (to drag it); else only its spot, if it has one now.
      if (el.dataset.hot === undefined || editing) return box(el);
      const spot = hotSpots[el.dataset.widget];
      if (!spot) return null;
      const r = el.getBoundingClientRect();
      return { x: (r.left + spot.x) * dpr, y: (r.top + spot.y) * dpr, width: spot.width * dpr, height: spot.height * dpr };
    })
    .filter(Boolean);
  // The widgets with a panel get a frosted plate behind it (those whose glass is frosted),
  // but not while they're faded.
  const panels = shown
    .filter((el) => el.querySelector("iframe") && el.dataset.bare === undefined && el.dataset.glass === "frosted" && !fadedOut(el))
    .map(box);
  // Every widget on screen, bare ones too: the menu check leaves them out of the corner
  // it reads, so a widget there isn't taken for a menu's close X.
  const drawn = shown.map(box);
  // The companion too: where it takes the mouse, if it does, and where it's drawn.
  const inDevice = (r) => ({ x: r.x * dpr, y: r.y * dpr, width: r.width * dpr, height: r.height * dpr });
  const its = mateBoxes();
  rects.push(...its.takes.map(inDevice));
  drawn.push(...its.drawn.map(inDevice));
  // The meter's own panel: its plate stays while it shows over a party-finder lobby.
  const meterEl = shown.find((el) => el.dataset.widget === "meter");
  const meter = meterEl ? box(meterEl) : null;
  const key = JSON.stringify([rects, panels, drawn, meter ? [meter] : []].map((l) => l.map((r) => Object.values(r).map(Math.round))));
  if (key === rectsKey) return;
  rectsKey = key;
  invoke("hud_rects", { rects, panels, drawn, meter }).catch(() => {});
}

// The appearance this page has, and each widget's glass by it, on its section: for the plates
// above, and for what hud.css draws of the three in this page. (The framed ones' own pages
// go by it themselves: theme.js.)
let worn = null;
// Whether any widget's glass is another now.
function applyGlass() {
  if (!worn) return false;
  let changed = false;
  for (const el of document.querySelectorAll(".widget")) {
    const glass = glassOf(worn, el.dataset.widget);
    if (!glass || el.dataset.glass === glass) continue;
    el.dataset.glass = glass;
    changed = true;
  }
  return changed;
}
// (The meter sends it with each refresh too: only a change does anything.)
function takeAppearance(a) {
  applyAppearance(a);
  worn = a;
  if (applyGlass()) reportRects();
  drawGlass();
}

async function loadLayout() {
  const saved = await invoke("hud_layout").catch(() => null);
  layout = {};
  // Only what's a number: a place that isn't (a hand-edited file) would leave the widget
  // wherever it was.
  for (const [name, v] of Object.entries(saved && typeof saved === "object" ? saved : {})) {
    if (name === "_grid") {
      layout._grid = v;
      continue;
    }
    if (!v || typeof v !== "object") continue;
    if (name === "_guides") {
      layout._guides = Object.fromEntries(LineUps.KINDS.filter((k) => typeof v[k] === "boolean").map((k) => [k, v[k]]));
      continue;
    }
    if (name === "_lines") {
      const kept = (list) => (Array.isArray(list) ? list.filter((n) => Number.isFinite(n) && n >= 0 && n <= 1).slice(0, MAX_LINES) : []);
      layout._lines = { x: kept(v.x), y: kept(v.y) };
      continue;
    }
    const p = {};
    for (const k of ["x", "y", "w", "h"]) if (Number.isFinite(v[k])) p[k] = v[k];
    if (Object.keys(p).length) layout[name] = p;
  }
  place();
  if (editing) drawLines();
}

function saveLayout() {
  invoke("set_hud_layout", { layout }).catch(() => {});
}

window.addEventListener("resize", () => {
  place();
  mateAgain();
});

// ---------------------------------------------------------------- arranging

function setEditing(on) {
  // Done in the middle of a drag (the hotkey): it ends where it is.
  if (!on && endDrag) endDrag();
  editing = on;
  // (Not answered by then: the layout stays.)
  askReset(false);
  if (on) {
    say("");
    dressUp();
  } else undress();
  pointAt(null);
  document.documentElement.classList.toggle("editing", on);
  // The widgets that show a hint while arranging (an empty action bar) are told.
  for (const f of document.querySelectorAll(".widget iframe")) f.contentWindow?.postMessage({ type: "gc-editing", on }, "*");
  if (!on) closeWidgetPanel();
  // (It shows once it has its look: showMenu.)
  if (!on) $("arrange-menu").hidden = true;
  drawMenu();
  // On or off with arranging (drawMenu only draws while arranging).
  drawGrid();
  drawLines();
  place();
  mateTouch();
}

// ---- the launcher's look, for as long as arranging lasts
//
// The menu and the panel are the app's furniture and wear the launcher's look, not the
// overlay's theme. All it takes comes as arranging starts and goes with it: a sheet with the
// launcher's fonts (arrange.css), and a frame nobody sees that has the launcher's colours
// (arrangelook.html: skin.js, as a page's own window has it). The menu shows once both are
// there, or after LOOK_WAIT_MS as it is: Done is never missing for want of a colour.
const LOOK_WAIT_MS = 600;
const late = () => new Promise((ok) => setTimeout(ok, LOOK_WAIT_MS));
const LOOK_VARS = ["--acc", "--acc2", "--acc-ink", "--ground"];
// (Eclipse's, for a menu shown before its colours have come: it has no ground without any.)
const FIRST_COLOURS = ["#b8a8ff", "#ffb072", "#1b0f11", "#07080f"];
let look = null;
let undressing = 0;
// The colours of the last time, so that nothing changes colour as the menu comes a second time.
let lastColours = null;
function dressUp() {
  clearTimeout(undressing);
  if (look) return void Promise.all([look.ready, look.skin && Promise.race([look.again(), late()])]).catch(() => {}).then(showMenu);
  const mine = (look = { sheet: document.createElement("link"), frame: document.createElement("iframe"), stops: [], skin: null, page: null, ready: null, settled: false, again: null });
  const root = document.documentElement;
  const colour = (colours) => LOOK_VARS.forEach((v, i) => root.style.setProperty(v, colours[i]));
  if (lastColours) colour(lastColours);
  // The frame's colours, on this page too.
  const wear = () => {
    if (look !== mine) return;
    const from = mine.frame.contentDocument.documentElement.style;
    colour((lastColours = LOOK_VARS.map((v) => from.getPropertyValue(v))));
  };
  // The panel's page follows the look too. (It takes its colours from this page: so they're
  // here before it's told.)
  const follow = () => {
    const { w, tell, redress } = mine.page;
    mine.skin.join(w, (a) => (wear(), redress(a)), () => panelTell === tell);
  };
  // Arranged again before it went: the app tells the overlay of a change of look only while it's
  // arranged, so the one there may be an old one. Read again, and handed to the skin as the app
  // would have. (One it was told meanwhile is the newer.)
  let told = 0;
  let hear = null;
  mine.again = async () => {
    const before = told;
    const its = await invoke("launcher_look").catch(() => null);
    if (its && hear && told === before && look === mine) hear({ payload: its });
  };
  const loads = (el) => new Promise((ok) => ["load", "error"].forEach((t) => el.addEventListener(t, ok, { once: true })));
  Object.assign(mine.sheet, { rel: "stylesheet", href: "arrange.css" });
  mine.frame.src = "arrangelook.html";
  mine.frame.style.display = "none";
  const dressed = Promise.all([
    loads(mine.sheet).then(() => document.fonts && document.fonts.load && Promise.all(['600 13px "Sora"', '400 11px "JetBrains Mono"'].map((f) => document.fonts.load(f)))),
    loads(mine.frame).then(async () => {
      const skin = look === mine && mine.frame.contentWindow.GCSkin;
      if (!skin) return;
      mine.skin = skin;
      // (Late, with a panel open already.)
      if (mine.page) follow();
      skin.follow(wear);
      skin.start(invoke, (name, fn) => {
        const its = name === "launcher-look";
        if (its) hear = fn;
        mine.stops.push(listenToApp(name, its ? (e) => ((told += 1), fn(e)) : fn));
      });
      await skin.stands({ showing: true });
    }),
  ]).catch(() => {});
  mine.ready = Promise.race([dressed, late()]);
  mine.ready.then(() => {
    mine.settled = true;
    if (look === mine && !lastColours) colour(FIRST_COLOURS);
    showMenu();
  });
  document.head.append(mine.sheet);
  document.body.append(mine.frame);
  // What a settings page asks of the page it's in when that has the launcher's look
  // (inshell.js; popout.js is the other small one of these).
  window.GCShell = {
    popped: true,
    app: tauri,
    join(w, tell, redress) {
      if (w !== $("widget-panel-frame").contentWindow) return { shown: false, part: false };
      panelTell = tell;
      mine.page = { w, tell, redress };
      if (mine.skin) follow();
      return { shown: true, part: true };
    },
    ready() {},
    wrong() {},
    counts: () => false,
    errorOf: String,
    back: () => closeWidgetPanel(),
    dress: (a) => (mine.skin ? mine.skin.page(a) : a),
    listen: (from, event, handler, options) => tauri.event.listen(event, handler, options),
  };
}
// Gone a moment after the panel's page (it's still saving).
function undress() {
  const mine = look;
  clearTimeout(undressing);
  if (!mine) return;
  undressing = setTimeout(() => {
    if (editing || look !== mine) return;
    look = null;
    delete window.GCShell;
    for (const s of mine.stops) s.then((stop) => stop()).catch(() => {});
    mine.sheet.remove();
    mine.frame.remove();
    LOOK_VARS.forEach((v) => document.documentElement.style.removeProperty(v));
  }, PANEL_GONE_MS + 100);
}
function showMenu() {
  if (!editing) return;
  $("arrange-menu").hidden = false;
  keepMenuOnScreen();
}
// Folded to its strip, to see and drag what's under it; open again the next time the overlay
// starts.
$("menu-small").addEventListener("click", () => {
  const small = $("arrange-menu").classList.toggle("small");
  $("menu-small").setAttribute("aria-expanded", String(!small));
  keepMenuOnScreen();
});

// ---- the arrange menu
//
// The widgets in groups that fold, each under a header with how many of its widgets are on;
// per widget, its name, whether it shows, and whether it fades outside combat (or always
// shows); then the grid sizes. The groups and their rows are made once, when the menu first
// shows, and changed in place from then on: the list stays where it's scrolled to, and a
// button pressed with the keyboard keeps the focus.

// The groups as the menu has them: MENU_GROUPS with the widgets there are, and last,
// "other", whatever LABELS has that no group names (so a widget added there always shows).
function menuGroups() {
  const known = new Set(LABELS.map(([id]) => id));
  const grouped = new Set(MENU_GROUPS.flatMap((g) => g.widgets));
  const rest = { id: "other", name: "other", widgets: [...known].filter((id) => !grouped.has(id)) };
  return [...MENU_GROUPS, rest].map((g) => ({ ...g, widgets: g.widgets.filter((id) => known.has(id)) })).filter((g) => g.widgets.length);
}

// Which groups are folded. At first all of them (their headers say what's on), so the menu
// opens short; once you fold or open one it's as you left them, kept on this PC: the folded
// ones, and all the groups there were (one that's new since starts folded too).
const FOLDED_KEY = "arrange-folded";
const GROUPS_KEY = "arrange-groups";
// By group id, whether you left it folded; read when the menu's first drawn.
let folding = null;

// A kept list of group ids, or null when there's none (or it's not one).
function keptIds(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key));
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : null;
  } catch {
    return null;
  }
}
function readFolding() {
  const folded = keptIds(FOLDED_KEY);
  if (!folded) return new Map();
  return new Map([...(keptIds(GROUPS_KEY) || []).map((id) => [id, false]), ...folded.map((id) => [id, true])]);
}
function isFolded(id) {
  return folding.has(id) ? folding.get(id) : true;
}
// These groups folded, or open. The others are kept too, as they stand.
function setFolded(ids, folded) {
  for (const g of menuParts) folding.set(g.id, g.folded);
  for (const id of ids) folding.set(id, folded);
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...folding.keys()].filter((id) => folding.get(id))));
    localStorage.setItem(GROUPS_KEY, JSON.stringify([...folding.keys()]));
  } catch {
    // Not kept: it folds all the same, until the overlay's started again.
  }
  drawMenu();
}

// The menu's groups on the page: each one's header, list and rows; and the grid's choices.
let menuParts = null;
let gridParts = null;
function makeMenu() {
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const button = (className) => Object.assign(make("button", className), { type: "button" });
  const labels = new Map(LABELS);
  menuParts = menuGroups().map((g) => {
    const head = button("menu-group");
    const mark = make("span", "ar-i small i-right");
    // aria-expanded says it already (and turns it); the mark is for the eye.
    mark.setAttribute("aria-hidden", "true");
    const count = make("span", "menu-count");
    head.append(mark, make("span", "menu-group-name", g.name), count);
    const list = make("div", "menu-list");
    list.id = `menu-group-${g.id}`;
    head.setAttribute("aria-controls", list.id);
    const rows = g.widgets.map((id) => {
      const label = labels.get(id);
      const line = make("div", "menu-line");
      for (const [type, over] of [["pointerenter", id], ["pointerleave", null]]) line.addEventListener(type, () => pointAt(over));
      const name = Object.assign(button("menu-label"), { textContent: SHORT_LABELS[id] || label });
      name.title = hasPanel(id) ? `The ${label}: pick it, and open its settings` : `The ${label}: pick it`;
      name.addEventListener("click", (e) => meant(name, e) && pick(id));
      const on = button("menu-switch");
      on.setAttribute("role", "switch");
      on.setAttribute("aria-label", `${label} on the overlay`);
      on.title = `Show or hide the ${label}`;
      on.addEventListener("click", (e) => meant(on, e) && invoke("toggle_widget", { name: id }).catch(() => {}));
      const fade = button("menu-fade");
      fade.addEventListener("click", (e) => meant(fade, e) && invoke("toggle_widget_fade", { name: id }).catch(() => {}));
      line.append(name, fade, on);
      list.append(line);
      return { id, label, line, on, fade };
    });
    const part = { id: g.id, folded: false, head, count, list, rows };
    head.addEventListener("click", (e) => meant(head, e) && setFolded([g.id], !part.folded));
    return part;
  });
  $("menu-widgets").replaceChildren(...menuParts.flatMap((g) => [g.head, g.list]));
}
// A double click's second click lands where its first did. When the menu has moved between
// the two (a group opened at the screen's foot, and the menu moved up to fit), that's on
// another button than the one clicked: not meant, so nothing's done.
let lastPressed = null;
function meant(button, e) {
  if (e.detail > 1 && lastPressed !== button) return false;
  lastPressed = button;
  return true;
}
for (const [id, folded] of [["menu-open-all", false], ["menu-fold-all", true]]) {
  const all = $(id);
  all.addEventListener("click", (e) => meant(all, e) && setFolded(menuParts.map((g) => g.id), folded));
}

function drawMenu() {
  if (!editing) return;
  if (!folding) folding = readFolding();
  if (!menuParts) makeMenu();
  for (const g of menuParts) {
    // Action bars 2 to 6 only once added (⚙ on a bar → add a bar).
    const listed = g.rows.filter((r) => !/^action-bar-\d$/.test(r.id) || shown.has(r.id));
    const on = listed.filter((r) => shown.has(r.id)).length;
    g.folded = isFolded(g.id);
    g.head.setAttribute("aria-expanded", String(!g.folded));
    g.count.textContent = on ? `${on} of ${listed.length} on` : "none on";
    g.count.classList.toggle("none", !on);
    g.list.hidden = g.folded;
    for (const r of g.rows) {
      r.line.hidden = !listed.includes(r);
      r.line.classList.toggle("off", !shown.has(r.id));
      r.on.setAttribute("aria-checked", String(shown.has(r.id)));
      const fades = fading.has(r.id);
      r.fade.setAttribute("aria-pressed", String(fades));
      r.fade.textContent = fades ? "Fades" : "Stays";
      r.fade.title = fades ? `The ${r.label} fades outside combat: click to keep it shown` : `The ${r.label} always shows: click to have it fade outside combat`;
    }
  }
  $("widget-panel-off").hidden = !panelFor || shown.has(panelFor);
  if (!gridParts) {
    gridParts = GRIDS.map((g) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: g ? String(g) : "Off", title: g ? `Widgets snap to a ${g} px grid` : "Widgets move freely" });
      b.addEventListener("click", () => {
        layout._grid = g;
        saveLayout();
        drawMenu();
      });
      return { g, b };
    });
    $("menu-grid").replaceChildren(...gridParts.map((p) => p.b));
  }
  for (const { g, b } of gridParts) b.setAttribute("aria-pressed", String(g === grid()));
  drawGrid();
  drawGuidesMenu();
  keepMenuOnScreen();
}

// Moved by its title, the menu stays where it's put; one that has grown past the screen's
// edge since (a group opened, a smaller screen) moves back in.
function keepMenuOnScreen() {
  const menu = $("arrange-menu");
  if (!editing || !menu.style.top) return;
  const r = menu.getBoundingClientRect();
  const left = Math.max(0, Math.min(r.left, innerWidth - r.width));
  const top = Math.max(0, Math.min(r.top, innerHeight - r.height));
  if (left !== r.left || top !== r.top) Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
}
window.addEventListener("resize", keepMenuOnScreen);

// The grid shows while arranging.
function drawGrid() {
  const g = grid();
  document.documentElement.classList.toggle("gridded", editing && g > 0);
  document.documentElement.style.setProperty("--grid", `${g}px`);
}

// A widget's settings beside it (⚙ while arranging, or its name in the menu): its own page in
// a panel, next to it on whichever side has room when opened (where there's room for that,
// clear of what it shows past its box: a combat text area's sample numbers are there to be
// seen as its settings change), and there until moved by its title, its widget dragged, closed,
// or arranging's done (it doesn't follow the widget as it grows or shrinks, which would move a
// slider out from under the mouse). Every change shows on the widget at once. A widget's ⚙
// closes its panel again.
let panelFor = null;
// Where the keyboard was as it opened (its ⚙, its name in the menu): there again when it's
// closed from within (its x, Esc), or the keys would go to a page nobody sees.
let panelFrom = null;
// How its page is told that it's seen no longer (inshell.js): it then leaves the field being
// typed in, saves, and stops asking.
let panelTell = null;
function leavePanelPage() {
  if (panelTell) panelTell(false);
  panelTell = null;
}
// The panel waits, unseen, for its page to say how tall it is (it would show at its most
// and then jump to that: a flicker, the worst for a short page like the hidden cubes'); not
// for long, should a page never say.
let panelWait = 0;
const PANEL_WAIT_MS = 500;
function showWidgetPanel() {
  clearTimeout(panelWait);
  panelWait = 0;
  $("widget-panel").classList.remove("sizing");
}
function toggleWidgetPanel(id) {
  if (panelFor === id && !$("widget-panel").hidden) closeWidgetPanel();
  else openWidgetPanel(id);
}
// Closed, its page goes too, a moment later (a change made just before is saved within a few
// tenths of a second): it was left there, for the largest of them half as much again as all
// the widgets hold, and one of them still asking for its data.
let panelGone = 0;
const PANEL_GONE_MS = 2000;
// `fromList`: from a row of the menu, which then stays under the mouse.
function openWidgetPanel(id, fromList = false) {
  const page = settingsOf(id);
  if (!hasPanel(id) || !editing) return;
  // (Asked for before the launcher's look is there: its page would come without it.)
  if (look && !look.settled) return void look.ready.then(() => openWidgetPanel(id, fromList));
  clearTimeout(panelGone);
  panelFor = id;
  const box = $("widget-panel");
  const frame = $("widget-panel-frame");
  if (!box.contains(document.activeElement)) panelFrom = document.activeElement;
  // Read afresh each time it opens: what it showed last may have changed since (another
  // character, a setup taken in), and a change made in it saves all it shows.
  if (!page) {
    // The Glass row and nothing under it. (The page there was goes as when it's closed.)
    leavePanelPage();
    frame.hidden = true;
    box.style.height = "auto";
    showWidgetPanel();
    letPageGo();
  } else if (box.hidden || frame.hidden || !frame.src.endsWith(page)) {
    leavePanelPage();
    frame.hidden = false;
    frame.src = page;
    // At its most until the page says how tall it is, and not seen until then.
    box.style.height = "";
    box.classList.add("sizing");
    clearTimeout(panelWait);
    panelWait = setTimeout(showWidgetPanel, PANEL_WAIT_MS);
  }
  drawGlass();
  $("widget-panel-title").textContent = nameOf(id);
  if (touched !== id) touch(id);
  $("widget-panel-off").hidden = shown.has(id);
  for (const g of document.querySelectorAll(".gear")) g.setAttribute("aria-expanded", String(g.parentElement.dataset.widget === id));
  box.hidden = false;
  delete box.dataset.moved;
  placeWidgetPanel(true, fromList);
}
function closeWidgetPanel(fromList = false) {
  panelFor = null;
  showWidgetPanel();
  for (const g of document.querySelectorAll(".gear")) g.setAttribute("aria-expanded", "false");
  if ($("widget-panel").hidden) return;
  const hadKeys = $("widget-panel").contains(document.activeElement);
  $("widget-panel").hidden = true;
  if (!fromList) menuHome();
  leavePanelPage();
  if (editing && hadKeys && panelFrom) panelFrom.focus({ preventScroll: true });
  letPageGo();
}
function letPageGo() {
  clearTimeout(panelGone);
  panelGone = setTimeout(() => ($("widget-panel-frame").src = "about:blank"), PANEL_GONE_MS);
}
// The Glass row, between the panel's title and the widget's settings: made once, when it's
// first there, and changed in place.
let glassParts = null;
function drawGlass() {
  const row = $("widget-panel-glass");
  const has = !!panelFor && !!worn && hasGlass(panelFor);
  if (row.hidden !== !has) row.hidden = !has;
  if (!has) return;
  if (!glassParts) {
    glassParts = GLASSES.map(([glass, word]) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: word });
      b.addEventListener("click", () => {
        invoke("set_widget_glass", { name: panelFor, glass: glass === "overall" ? null : glass }).catch((e) => say(sentence(e), true));
      });
      return { glass, b };
    });
    $("widget-panel-glasses").replaceChildren(...glassParts.map((p) => p.b));
  }
  const its = (worn.glass && worn.glass[panelFor]) || "overall";
  const here = DRAWN_HERE.includes(panelFor);
  // (Frosted overall, one drawn here has a stronger tint: hud.css.)
  const whole = here && worn.backdrop === "frosted" ? "a stronger tint" : worn.backdrop;
  const titles = {
    overall: `As the overlay's glass is${whole ? `, ${whole} now` : ""}: Settings, Appearance`,
    frosted: "The game blurred behind it, under a tint",
    tinted: "A see-through tint, no blur",
    clear: "No ground at all",
  };
  for (const { glass, b } of glassParts) {
    const pressed = String(glass === its);
    if (b.getAttribute("aria-pressed") !== pressed) b.setAttribute("aria-pressed", pressed);
    if (b.title !== titles[glass]) b.title = titles[glass];
    const hide = here && glass === "frosted";
    if (b.hidden !== hide) b.hidden = hide;
  }
}
// `anew`: opened, or its widget let go somewhere else. Otherwise (its page is taller or shorter
// now) it keeps its side and its top, and moves only as far up as it must to stay on the screen.
let panelTop = 0;
// (Larger letters make it wider: then it's put beside its widget again, not left lying on it.)
let panelWide = 0;
function placeWidgetPanel(anew = false, fromList = false) {
  const box = $("widget-panel");
  if (box.hidden || box.dataset.moved !== undefined) return;
  // (Off, it isn't there to stand beside: beside the menu, then.)
  const its = panelFor && document.querySelector(`.widget[data-widget="${panelFor}"]:not([hidden])`);
  const r = (its || $("arrange-menu")).getBoundingClientRect();
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  const gap = 12;
  const clear = gap + ((its && SIDE_WIDGETS[panelFor] && SIDE_WIDGETS[panelFor].bleed) || 0);
  // Opened at the widget, or let go with it: the panel goes beside it, and the menu makes way.
  const makesWay = anew && !fromList && !!its && $("arrange-menu").dataset.moved === undefined;
  if (anew) box.dataset.way = makesWay ? "menu" : "";
  if (makesWay) menuHome();
  const menu = $("arrange-menu").getBoundingClientRect();
  const placing = anew || box.classList.contains("sizing") || w !== panelWide;
  panelWide = w;
  if (placing) panelTop = Math.max(0, r.top);
  const topAt = Math.min(panelTop, Math.max(0, innerHeight - h));
  const fits = (at) => at >= 0 && at + w <= innerWidth;
  const over = (at, o) => o.width && at < o.right && at + w > o.left && topAt < o.bottom && topAt + h > o.top;
  // Right of it, or left; clear of what it draws past its box, or else right at the box; on no
  // side free of the menu: beside the menu, as long as that's not on the widget.
  const beside = [r.right + clear, r.left - clear - w, r.right + gap, r.left - gap - w].filter(fits);
  const byMenu = [menu.right + gap, menu.left - gap - w].filter(fits);
  const best = box.dataset.way === "menu" && $("arrange-menu").dataset.moved === undefined && beside.length ? beside[0] : beside.find((at) => !over(at, menu)) ?? byMenu.find((at) => !over(at, r)) ?? beside[0] ?? Math.max(0, Math.min(r.right + gap, innerWidth - w));
  const left = placing ? best : box.offsetLeft;
  if (box.dataset.way === "menu") menuAside(r, { left, right: left + w, top: topAt, bottom: topAt + h });
  // On the menu for want of room, it's never on its strip: Done is there.
  let top = topAt;
  const strip = $("menu-head").getBoundingClientRect();
  if (strip.width && left < strip.right && left + w > strip.left && top < strip.bottom && top + h > strip.top) top = Math.min(strip.bottom + 8, Math.max(0, innerHeight - h));
  Object.assign(box.style, { left: `${left}px`, top: `${top}px` });
}
// The menu where it opens, unless you've moved it.
function menuHome() {
  const menu = $("arrange-menu");
  if (menu.dataset.moved === undefined) Object.assign(menu.style, { left: "", top: "", transform: "" });
}
// The menu off the panel, and off the widget it's for: to the nearest place that's free. (None:
// it stays, and the panel goes under its strip.)
function menuAside(widget, panel) {
  const menu = $("arrange-menu");
  if (menu.dataset.moved !== undefined) return;
  menuHome();
  const m = menu.getBoundingClientRect();
  const on = (at, o) => at < o.right && at + m.width > o.left && m.top < o.bottom && m.bottom > o.top;
  if (!m.width || !on(m.left, panel)) return;
  const gap = 12;
  const at = [panel, widget].flatMap((o) => [o.left - gap - m.width, o.right + gap]).filter((x) => x >= 0 && x + m.width <= innerWidth && !on(x, panel) && !on(x, widget));
  if (!at.length) return;
  at.sort((a, b) => Math.abs(a - m.left) - Math.abs(b - m.left));
  Object.assign(menu.style, { left: `${at[0]}px`, top: `${m.top}px`, transform: "none" });
}
$("widget-panel-close").addEventListener("click", () => closeWidgetPanel());
// Esc on its title or its Glass row, as in its page.
$("widget-panel").addEventListener("keydown", (e) => e.key === "Escape" && closeWidgetPanel());
$("widget-panel-head").addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || e.target.closest("button")) return;
  const box = $("widget-panel");
  const r = box.getBoundingClientRect();
  const start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
  $("widget-panel-head").setPointerCapture(e.pointerId);
  const move = (m) => {
    box.dataset.moved = "";
    const left = Math.min(Math.max(0, start.left + m.clientX - start.x), innerWidth - r.width);
    const top = Math.min(Math.max(0, start.top + m.clientY - start.y), innerHeight - r.height);
    Object.assign(box.style, { left: `${left}px`, top: `${top}px` });
  };
  const up = () => {
    $("widget-panel-head").removeEventListener("pointermove", move);
    $("widget-panel-head").removeEventListener("pointerup", up);
  };
  $("widget-panel-head").addEventListener("pointermove", move);
  $("widget-panel-head").addEventListener("pointerup", up);
});

// The menu moves by its title.
$("menu-head").addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || e.target.closest("button")) return;
  const menu = $("arrange-menu");
  const r = menu.getBoundingClientRect();
  const start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
  $("menu-head").setPointerCapture(e.pointerId);
  const move = (m) => {
    // (Where you've put it, it stays: it makes way for no panel.)
    menu.dataset.moved = "";
    const left = Math.min(Math.max(0, start.left + m.clientX - start.x), innerWidth - r.width);
    const top = Math.min(Math.max(0, start.top + m.clientY - start.y), innerHeight - r.height);
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px`, transform: "none" });
  };
  const up = () => {
    $("menu-head").removeEventListener("pointermove", move);
    $("menu-head").removeEventListener("pointerup", up);
  };
  $("menu-head").addEventListener("pointermove", move);
  $("menu-head").addEventListener("pointerup", up);
});

// ---------------------------------------------------------------- line-ups

// Where a dragged widget (or its corner, or a line of your own) goes, and what it lines up
// with, is worked out in lineups.js; here the boxes are gathered for it, and its guides
// drawn. They're there only during the drag.

// The guides you've turned off in the arrange menu (all on at first), and your own lines:
// each way, where they are as fractions of the overlay. Both are kept with the layout.
const guideOn = (kind) => !(layout._guides && layout._guides[kind] === false);
const MAX_LINES = 16;
const ownLines = (axis) => (layout._lines && layout._lines[axis]) || [];
const screenLength = (axis) => (axis === "x" ? innerWidth : innerHeight);

// What lineups.js goes by, for a widget dragged to `box` (or a line, with none).
function lineUpWith(id, more) {
  const others = [...document.querySelectorAll(".widget:not([hidden])")].filter((o) => o.dataset.widget !== id);
  return {
    others: others.map((o) => ({ id: o.dataset.widget, ...boxOf(o) })),
    screen: { w: innerWidth, h: innerHeight },
    grid: grid(),
    lines: { x: ownLines("x").map((v) => v * innerWidth), y: ownLines("y").map((v) => v * innerHeight) },
    on: Object.fromEntries(LineUps.KINDS.map((k) => [k, guideOn(k)])),
    ...more,
  };
}

// A size or a place in the guides' labels: a half only where there is one.
const inPx = (v) => String(Math.round(v * 10) / 10);
// Half as wide, and as high, as a label is, in its own letters (hud.css).
const halfWide = (text) => 0.3 * text.length + 0.35;
const HALF_HIGH = 0.725;
// A label's place, kept on the screen: `before` and `after` it, what it takes there.
const keptIn = (at, before, after = before) => `clamp(${before}, ${at}px, calc(100% - (${after})))`;
// The room a label takes along a line, and what a widget's own name takes over it.
const LABEL_ROOM = 44;
const NAME_ROOM = 26;

// Draws the guides of a drag, and beside the widget where it is and how big; none (when
// `got` is null) once it's over.
function drawGuides(got, box) {
  const lit = (axis) => !!got && got.guides.some((g) => g.kind === "screen" && g.centre && g.axis === axis);
  $("centre-x").classList.toggle("on", lit("x"));
  $("centre-y").classList.toggle("on", lit("y"));
  const made = [];
  const add = (className, style, textContent = "") => {
    const el = Object.assign(document.createElement("div"), { className, textContent });
    for (const [k, v] of Object.entries(style)) el.style[k] = typeof v === "string" ? v : `${v}px`;
    made.push(el);
  };
  // A line at `at` on the x axis stands (from top to bottom); one on the y axis lies.
  const line = (axis, className, at, from, to) => add(`guide ${axis === "x" ? "v" : "h"} ${className}`, axis === "x" ? { left: at, top: from, height: to - from } : { top: at, left: from, width: to - from });
  const dot = (axis, className, at, along) => add(`guide-dot ${className}`, axis === "x" ? { left: at, top: along } : { left: along, top: at });
  // A distance along an axis, with its ends marked and its length on it (beside it, when
  // it's too short for that).
  const distance = (axis, className, from, to, way, text) => {
    const other = axis === "x" ? "y" : "x";
    line(other, className, way, from, to);
    for (const end of [from, to]) line(axis, `${className} end`, end, way - 5, way + 5);
    const mid = (from + to) / 2;
    const short = to - from < (axis === "x" ? LABEL_ROOM : LABEL_ROOM / 2);
    const [wide, high] = [halfWide(text), HALF_HIGH];
    if (axis === "x") add(`guide-label ${className}${short ? " over" : ""}`, { left: keptIn(mid, `${wide}em`), top: short ? keptIn(way, `${2 * high}em + 8px`, "0px") : keptIn(way, `${high}em`) }, text);
    else add(`guide-label ${className}${short ? " aside" : ""}`, { left: short ? keptIn(way, "0px", `${2 * wide}em + 10px`) : keptIn(way, `${wide}em`), top: keptIn(mid, `${high}em`) }, text);
  };
  for (const g of got ? got.guides : []) {
    if (g.kind === "screen" && !g.centre) line(g.axis, "met", Math.max(1, Math.min(g.at, screenLength(g.axis) - 1)), g.from, g.to);
    else if (g.kind === "own") line(g.axis, "met own", g.at, g.from, g.to);
    else if (g.kind === "edge") {
      line(g.axis, "met", g.at, g.from, g.to);
      for (const m of g.marks) dot(g.axis, "met", g.at, m.at);
    } else if (g.kind === "mirror") {
      for (const p of g.parts) distance(g.axis, "mirror", p.from, p.to, g.across, inPx(g.gap));
      if (g.reach) line(g.axis, "mirror reach", g.reach.at, Math.min(g.reach.from, g.reach.to), Math.max(g.reach.from, g.reach.to));
    } else if (g.kind === "spacing") {
      for (const p of g.parts) distance(g.axis, "spacing", p.from, p.to, p.across, inPx(g.gap));
    } else if (g.kind === "size") {
      for (const p of g.parts) distance(g.axis, "size", p.from, p.to, p.across, `= ${inPx(g.size)}`);
    }
  }
  for (const d of (got && got.distances) || []) distance(d.axis, "far", d.from, d.to, d.across, inPx(d.px));
  if (got && box && guideOn("measure")) {
    // Under the widget; with no room there, or a short distance's label in the way, over its
    // name; else in it.
    const room = (side) => (got.distances.find((d) => d.side === side) || { px: 0 }).px;
    const top = room("bottom") > 3 * NAME_ROOM ? box.top + box.h + 6 : room("top") > 4 * NAME_ROOM ? box.top - 2 * NAME_ROOM : box.top + box.h - NAME_ROOM;
    const text = `left ${inPx(box.left)} · top ${inPx(box.top)} · ${inPx(box.w)} × ${inPx(box.h)}`;
    add("guide-label readout", { left: keptIn(box.left, "0px", `${2 * halfWide(text)}em`), top }, text);
  }
  $("met-guides").replaceChildren(...made);
}

// A drag from a press on `el`: `move` hears each move until it's let go, taken away or
// arranging's done; then the guides go and the layout's saved. (Let go where the page isn't
// told of it, over another window, it loses the pointer as soon as the mouse is back.)
let endDrag = null;
const DRAG_ENDS = ["pointerup", "pointercancel", "lostpointercapture"];
function dragFrom(el, e, move) {
  if (endDrag) endDrag();
  el.setPointerCapture(e.pointerId);
  // The menu and the panel step back from the first move: a click only touches it, and
  // nothing blinks.
  let moved = false;
  const began = (m) => {
    if (moved || Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return;
    moved = true;
    document.documentElement.classList.add("dragging");
  };
  const end = () => {
    if (endDrag !== end) return;
    endDrag = null;
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointermove", began);
    for (const type of DRAG_ENDS) el.removeEventListener(type, end);
    document.documentElement.classList.remove("dragging");
    // Its settings beside it again.
    if (moved && el.dataset.widget === panelFor) placeWidgetPanel(true);
    drawGuides(null);
    saveLayout();
  };
  endDrag = end;
  el.addEventListener("pointermove", move);
  el.addEventListener("pointermove", began);
  for (const type of DRAG_ENDS) el.addEventListener(type, end);
}

// Ctrl held, a drag is free: nothing snaps. Shift held, it keeps to the way it has gone
// furthest. They come with the pointer's own events, so they work whether or not the
// overlay has the keyboard. (Not Alt: it's the game's key for its cursor, the overlay's own
// hotkey has it, and Windows takes it for a window's menu.)
const isFree = (m) => m.ctrlKey;
const stillAxis = (m, dx, dy) => (m.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? "y" : "x") : null);

// A widget's whole name, as the arrange menu, its tab and its settings have it.
const nameOf = (id) => (LABELS.find(([k]) => k === id) || [id, id])[1];

// A widget can be moved (and resized by its corner) while arranging.
function setUp(el) {
  const said = nameOf(el.dataset.widget);
  el.dataset.tag = said[0].toUpperCase() + said.slice(1);
  const grip = document.createElement("span");
  grip.className = "grip";
  el.append(grip);
  // Its settings beside it (an action bar's), from ⚙ while arranging.
  if (hasPanel(el.dataset.widget)) {
    const gear = document.createElement("button");
    gear.type = "button";
    gear.className = "gear";
    // (Its sign is drawn: arrange.css.)
    gear.title = `The ${said}'s settings`;
    gear.setAttribute("aria-label", gear.title);
    gear.setAttribute("aria-expanded", String(panelFor === el.dataset.widget));
    gear.addEventListener("pointerdown", (e) => e.stopPropagation());
    gear.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleWidgetPanel(el.dataset.widget);
    });
    el.append(gear);
  }
  el.addEventListener("pointerdown", (e) => {
    if (!editing || e.button !== 0) return;
    const id = el.dataset.widget;
    const start = { x: e.clientX, y: e.clientY, ...boxOf(el) };
    const was = { ...DEFAULTS[id], ...(layout[id] || {}) };
    const resizing = e.target === grip;
    touch(id);
    dragFrom(el, e, (m) => {
      const dx = m.clientX - start.x;
      const dy = m.clientY - start.y;
      const still = stillAxis(m, dx, dy);
      const p = { ...was };
      let got;
      if (resizing) {
        const wide = el.dataset.fitWidth === undefined && still !== "x";
        // The meter's height too, when it isn't fitted to what it shows (settings).
        const tall = (id !== "meter" || !fitted.meter) && el.dataset.grows === undefined && still !== "y";
        const box = { id, left: start.left, top: start.top, w: start.w + (wide ? dx : 0), h: start.h + (tall ? dy : 0) };
        got = LineUps.resize(lineUpWith(id, { box, change: { x: wide, y: tall }, least: { w: 160, h: 60 }, free: isFree(m) }));
        if (wide) p.w = got.w;
        if (tall) p.h = got.h;
      } else {
        const box = { id, left: start.left + (still === "x" ? 0 : dx), top: start.top + (still === "y" ? 0 : dy), w: start.w, h: start.h };
        got = LineUps.move(lineUpWith(id, { box, most: mostOf(el, start), still: { x: still === "x", y: still === "y" }, free: isFree(m) }));
        p.x = got.left / innerWidth;
        p.y = got.top / innerHeight;
      }
      layout[id] = p;
      place();
      drawGuides(got, boxOf(el));
    });
  });
}

for (const el of document.querySelectorAll(".widget")) setUp(el);

// ---- your own lines
//
// Put there from the arrange menu, dragged, and removed by a double click; in the page only
// while arranging. Under the widgets, so none is ever in the way of a widget's own corner or
// ⚙; one that's met is drawn over them like any other guide.
function drawLines() {
  const made = !editing
    ? []
    : ["x", "y"].flatMap((axis) =>
        ownLines(axis).map((v, i) => {
          const el = document.createElement("div");
          el.className = `own-line ${axis === "x" ? "v" : "h"}`;
          el.title = "Your own guide line: drag to move it, double-click to remove it";
          el.style[axis === "x" ? "left" : "top"] = `${v * 100}%`;
          el.addEventListener("pointerdown", (e) => e.button === 0 && dragLine(el, e, axis, i));
          el.addEventListener("dblclick", () => {
            setLines(axis, ownLines(axis).filter((_, n) => n !== i));
          });
          return el;
        }),
      );
  $("own-lines").replaceChildren(...made);
}
function dragLine(el, e, axis, i) {
  const start = { at: axis === "x" ? e.clientX : e.clientY, line: ownLines(axis)[i] * screenLength(axis) };
  dragFrom(el, e, (m) => {
    const at = start.line + (axis === "x" ? m.clientX : m.clientY) - start.at;
    const got = LineUps.line(lineUpWith(null, { axis, at, free: isFree(m) }));
    layout._lines = { ...layout._lines, [axis]: ownLines(axis).map((v, n) => (n === i ? got.at / screenLength(axis) : v)) };
    el.style[axis === "x" ? "left" : "top"] = `${(100 * got.at) / screenLength(axis)}%`;
    drawGuides(got);
    const text = `${axis === "x" ? "left" : "top"} ${inPx(got.at)}`;
    const label = Object.assign(document.createElement("div"), { className: "guide-label readout", textContent: text });
    Object.assign(label.style, { left: keptIn(m.clientX + 14, "0px", `${2 * halfWide(text)}em`), top: `${Math.max(0, m.clientY - 30)}px` });
    $("met-guides").append(label);
  });
}
function setLines(axis, list) {
  layout._lines = { ...layout._lines, [axis]: list };
  saveLayout();
  drawLines();
  drawMenu();
}
// A new line, in the middle of the screen, or as near it as there's none already: a step of
// the grid at a time on each side, and between those once they're all taken.
function addLine(axis) {
  const list = ownLines(axis);
  if (list.length >= MAX_LINES) return;
  for (let step = (grid() || DEFAULT_GRID) / screenLength(axis); ; step /= 2) {
    for (let away = 0; away < 0.5; away += step) {
      const at = [0.5 + away, 0.5 - away].find((v) => !list.some((o) => Math.abs(o - v) < step / 2));
      if (at !== undefined) return setLines(axis, [...list, at]);
    }
  }
}

// ---- a pixel at a time
//
// The widget you last touched, moved from the arrange menu. By buttons rather than the arrow
// keys: until you click the overlay the keyboard is still the game's, and the keys would
// move you there.
let touched = null;
const touchedEl = () => [...document.querySelectorAll(".widget")].find((el) => el.dataset.widget === touched && !el.hidden);
function touch(id) {
  touched = id;
  for (const el of document.querySelectorAll(".widget")) el.classList.toggle("touched", el.dataset.widget === id);
  for (const r of (menuParts || []).flatMap((g) => g.rows)) r.line.classList.toggle("picked", r.id === id);
  drawNudge();
}
// The widget whose row in the menu's list the mouse is on (null: none).
function pointAt(id) {
  for (const el of document.querySelectorAll(".widget")) el.classList.toggle("pointed", el.dataset.widget === id);
}
// Picked in the menu's list, as on the launcher's Widgets page: it's the one touched, and its
// settings open (beside it, or beside the menu when it's off). One without any: another's
// don't stay open beside it.
function pick(id) {
  touch(id);
  if (!hasPanel(id)) closeWidgetPanel(true);
  else if (panelFor !== id) openWidgetPanel(id, true);
}
function nudge(dx, dy) {
  // (A button's pressed: no drag's still going, whatever the page was told.)
  if (endDrag) endDrag();
  const el = touchedEl();
  if (!el) return;
  const box = boxOf(el);
  const most = mostOf(el, box);
  const p = { ...DEFAULTS[touched], ...(layout[touched] || {}) };
  if (dx) p.x = Math.max(0, Math.min(box.left + dx, most.left)) / innerWidth;
  if (dy) p.y = Math.max(0, Math.min(box.top + dy, most.top)) / innerHeight;
  layout[touched] = p;
  place();
  saveLayout();
}

// ---- the arrange menu's guides
//
// Under a header that folds like the groups of widgets (folded at first, then as you left
// it): which guides show, your own lines, and the widget you last touched. Made once, when
// the menu first shows.
const GUIDE_ROWS = [
  ["edges", "edges and centres", "Line up with the other widgets' edges and centres, and the screen's"],
  ["mirror", "mirror", "Line up as far from the middle of the screen as another widget, on its other side"],
  ["spacing", "equal spacing", "Line up with gaps as wide as those between other widgets"],
  ["sizes", "same size", "Resized, a widget stops at another's width or height"],
  ["measure", "measurements", "Show where a dragged widget is, how big, and how far from what's beside it"],
];
const NUDGES = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];
const GUIDES_KEY = "arrange-guides";
let guideParts = null;
function makeGuidesMenu() {
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const button = (className, textContent, title, press) => {
    const b = Object.assign(make("button", className, textContent), { type: "button", title });
    b.addEventListener("click", (e) => meant(b, e) && press());
    return b;
  };
  let folded = true;
  try {
    folded = localStorage.getItem(GUIDES_KEY) !== "open";
  } catch {
    // Folded, then.
  }
  const head = button("menu-group", "", "", () => {
    guideParts.folded = !guideParts.folded;
    try {
      localStorage.setItem(GUIDES_KEY, guideParts.folded ? "folded" : "open");
    } catch {
      // Not kept: it folds all the same.
    }
    drawMenu();
  });
  // A drawn sign: for the eye, what it's on says the same.
  const sign = (name) => {
    const el = make("span", `ar-i small i-${name}`);
    el.setAttribute("aria-hidden", "true");
    return el;
  };
  const count = make("span", "menu-count");
  head.append(sign("right"), make("span", "menu-group-name", "guides"), count);
  const body = make("div", "menu-guides");
  body.id = "menu-guides-body";
  head.setAttribute("aria-controls", body.id);
  // The whole of each, its words too, is its switch.
  const list = make("div", "menu-two");
  const rows = GUIDE_ROWS.map(([kind, label, title]) => {
    const on = button("menu-switched", "", title, () => {
      layout._guides = Object.fromEntries(LineUps.KINDS.map((k) => [k, k === kind ? !guideOn(k) : guideOn(k)]));
      saveLayout();
      drawMenu();
    });
    on.setAttribute("role", "switch");
    on.append(make("span", "menu-switch"), make("span", "menu-guide", label));
    list.append(on);
    return { kind, on };
  });
  const lines = make("div", "menu-lines");
  const adds = (axis, word, name) => {
    const b = button("ar-btn", "", "", () => addLine(axis));
    b.append(sign("plus"), make("span", "", word));
    b.setAttribute("aria-label", name);
    return b;
  };
  const add = { x: adds("x", "Vertical", "Add a vertical line"), y: adds("y", "Horizontal", "Add a horizontal line") };
  const clear = button("ar-btn", "Clear", "Remove every guide line of your own", () => {
    delete layout._lines;
    saveLayout();
    drawLines();
    drawMenu();
  });
  lines.append(make("span", "", "Lines"), add.x, add.y, clear);
  // The widget last touched: its name, where it is, and a row of arrows a step.
  const name = make("div", "menu-touched");
  const at = make("div", "menu-at");
  const steps = [false, true].map((byGrid) => {
    const row = make("div", "menu-nudge");
    const label = make("span", "menu-step");
    const pad = make("span", "menu-pad");
    const step = () => (byGrid ? grid() : 1);
    const arrows = NUDGES.map(([way, dx, dy]) => [button("", "", "", () => nudge(dx * step(), dy * step())), way]);
    for (const [b, way] of arrows) b.append(sign(way));
    pad.append(...arrows.map(([b]) => b));
    row.append(label, pad);
    return { row, label, step, arrows };
  });
  const both = make("div", "menu-steps");
  both.append(...steps.map((s) => s.row));
  const hint = make("div", "menu-hint ar-note");
  const said = (text) => make("span", "", text);
  hint.append(make("span", "ar-key", "Ctrl"), said(" moves freely, "), make("span", "ar-key", "Shift"), said(" keeps to one way. Double-click a line of yours to remove it."));
  body.append(list, lines, name, at, both, hint);
  guideParts = { folded, head, count, body, rows, add, clear, name, at, steps };
  $("menu-guides").replaceChildren(head, body);
}
function drawGuidesMenu() {
  if (!guideParts) makeGuidesMenu();
  const g = guideParts;
  g.head.setAttribute("aria-expanded", String(!g.folded));
  const on = g.rows.filter((r) => guideOn(r.kind)).length;
  g.count.textContent = on ? `${on} of ${g.rows.length} on` : "none on";
  g.count.classList.toggle("none", !on);
  g.body.hidden = g.folded;
  for (const r of g.rows) r.on.setAttribute("aria-checked", String(guideOn(r.kind)));
  for (const [axis, way] of [["x", "vertical"], ["y", "horizontal"]]) {
    const full = ownLines(axis).length >= MAX_LINES;
    g.add[axis].disabled = full;
    g.add[axis].title = full ? `${MAX_LINES} ${way} lines at most` : `Put a ${way} guide line of your own in the middle of the screen: drag it where you like, double-click it to remove it`;
  }
  g.clear.disabled = !ownLines("x").length && !ownLines("y").length;
  drawNudge();
}
function drawNudge() {
  if (!editing || !guideParts) return;
  const g = guideParts;
  const el = touchedEl();
  const label = nameOf(touched);
  setText(g.name, el ? label : "move by a pixel");
  const box = el && boxOf(el);
  g.at.classList.toggle("set", !!el);
  setText(g.at, el ? `Left ${inPx(box.left)}, top ${inPx(box.top)}, ${inPx(box.w)} × ${inPx(box.h)}` : "Click a widget first");
  for (const s of g.steps) {
    s.row.hidden = !s.step();
    setText(s.label, `${s.step()} px`);
    for (const [b, way] of s.arrows) {
      b.disabled = !el;
      b.title = el ? `Move the ${label} ${s.step()} px ${way}` : "Click a widget first";
    }
  }
}

// The widgets chosen in the settings: the meter and the boss widgets show or hide (the
// meter keeps running hidden: the boss widgets go by what it sends up); the side widgets
// are made as they're chosen, and taken away.
function showWidgets(names) {
  const want = new Set(names || []);
  shown = want;
  for (const el of document.querySelectorAll(".widget:not([data-side])")) el.hidden = !want.has(el.dataset.widget);
  for (const el of document.querySelectorAll(".widget[data-side]")) {
    if (!want.has(el.dataset.widget)) el.remove();
  }
  for (const name of want) {
    const w = SIDE_WIDGETS[name];
    if (!w || document.querySelector(`.widget[data-widget="${name}"]`)) continue;
    const el = document.createElement("section");
    // (A quiet one's blank until its page has something to say.)
    el.className = `widget${w.passive ? " passive" : ""}${w.quiet ? " blank" : ""}${name === touched ? " touched" : ""}`;
    el.dataset.widget = name;
    el.dataset.side = "";
    if (w.grows) el.dataset.grows = "";
    if (w.hot) el.dataset.hot = "";
    if (w.bare) el.dataset.bare = "";
    if (w.quiet) el.dataset.quiet = "";
    if (w.fitWidth) el.dataset.fitWidth = "";
    el.dataset.label = w.label;
    const frame = document.createElement("iframe");
    frame.src = w.page;
    frame.title = w.label;
    // A widget whose drawing reaches past its box (the vitals arcs' effects): its page
    // bigger than the box by its bleed all round, and told so (the box, and so the widget,
    // is as it would be without). Never in the mouse's way.
    if (w.bleed) {
      frame.src = `${w.page}${w.page.includes("?") ? "&" : "?"}bleed=${w.bleed}`;
      Object.assign(frame.style, { position: "absolute", left: `${-w.bleed}px`, top: `${-w.bleed}px`, width: `calc(100% + ${2 * w.bleed}px)`, height: `calc(100% + ${2 * w.bleed}px)`, pointerEvents: "none" });
    }
    // Told whether the overlay's being arranged once it's loaded.
    frame.addEventListener("load", () => frame.contentWindow?.postMessage({ type: "gc-editing", on: editing }, "*"));
    el.append(frame);
    $("widgets").append(el);
    setUp(el);
  }
  // The one being dragged turned off: the drag's over.
  if (endDrag && touched && !touchedEl()) endDrag();
  applyFading();
  applyGlass();
  drawMenu();
  place();
}

tauri.event.listen("hud-widgets", (e) => showWidgets(e.payload));

// The widgets that fade outside combat (the arrange menu's fade column): each one's
// "fades" class, which the faded overlay hides.
let fading = new Set();
// The meter on a fade of its own (settings → meter fades): it fades, in the column or not.
let meterOwnFade = false;
function applyFading() {
  for (const el of document.querySelectorAll(".widget")) el.classList.toggle("fades", fading.has(el.dataset.widget) || (meterOwnFade && el.dataset.widget === "meter"));
}
function setFading(names) {
  fading = new Set(names || []);
  applyFading();
  drawMenu();
  reportRects();
}
tauri.event.listen("hud-fading", (e) => setFading(e.payload));

// The world map is open (settings → hide on the world map): every widget steps aside at
// once, and comes back at once. The companion goes with them.
tauri.event.listen("hud-map", (e) => {
  document.documentElement.classList.toggle("map-hidden", !!e.payload);
  mateAside();
});
// A menu over a party-finder lobby: the meter stays (showing the party), the rest step aside.
tauri.event.listen("hud-keep-meter", (e) => document.documentElement.classList.toggle("keep-meter", !!e.payload));

$("edit-done").addEventListener("click", () => invoke("hud_edit", { on: false }));
// Reset layout asks first. Only its red button resets; anything else keeps the layout: the
// other one (where the keyboard is as it opens), Esc, a press or the keyboard anywhere else,
// and done. (A press in a page's frame isn't heard here, but takes the focus off this page.)
function askReset(on) {
  $("menu-ask").hidden = !on;
  if (on) $("edit-reset-no").focus();
}
const asksReset = () => !$("menu-ask").hidden;
const resets = $("edit-reset");
resets.addEventListener("click", (e) => meant(resets, e) && askReset(true));
// Answered, or left with Esc: back at the button that asked.
function answered() {
  askReset(false);
  resets.focus();
}
for (const [id, does] of [
  ["edit-reset-no", () => {}],
  ["edit-reset-yes", () => {
    // The widgets' places: the grid, the guides and your own lines stay.
    layout = { _grid: layout._grid, _guides: layout._guides, _lines: layout._lines };
    saveLayout();
    place();
  }],
]) {
  const button = $(id);
  // (Not by the second click of a double click that asked.)
  button.addEventListener("click", (e) => {
    if (!meant(button, e) || !asksReset()) return;
    answered();
    does();
  });
}
for (const type of ["pointerdown", "focusin"]) document.addEventListener(type, (e) => asksReset() && !$("menu-ask").contains(e.target) && askReset(false), true);
document.addEventListener("keydown", (e) => e.key === "Escape" && asksReset() && answered());
window.addEventListener("blur", () => askReset(false));
// (A press on its words would take the keyboard off its buttons.)
$("menu-ask").addEventListener("mousedown", (e) => e.target.closest("button") || e.preventDefault());
tauri.event.listen("hud-edit", (e) => setEditing(!!e.payload));

// ---------------------------------------------------------------- from the meter widget

// The meter's page sends its height (it fits its rows), whether the fight widgets are
// faded (settings → fade outside combat), and, each refresh, the boss's cast and what's
// ahead, with the look picked for the timers.
let boss = null;
let bossAt = 0;
let timerLook = "bars";
window.addEventListener("message", (e) => {
  const m = e.data || {};
  if (m.type === "gc-empty" && m.widget) {
    const w = document.querySelector(`.widget[data-widget="${CSS.escape(m.widget)}"]`);
    if (w) w.classList.toggle("blank", !!m.empty);
    reportRects();
  } else if (m.type === "gc-hot" && m.widget) {
    // The one spot of the widget that takes the mouse (or none).
    if (m.rect) hotSpots[m.widget] = m.rect;
    else delete hotSpots[m.widget];
    reportRects();
  } else if (m.type === "gc-fit" && m.widget) {
    // No height: it's no longer fitted (the meter at the height given it while arranging).
    if (m.height == null) delete fitted[m.widget];
    else fitted[m.widget] = Math.ceil(m.height);
    if (m.width) fittedWidth[m.widget] = Math.ceil(m.width);
    place();
  } else if (m.type === "gc-panel-height" && m.height) {
    // (The last word of a page that's gone from under the Glass row.)
    if ($("widget-panel-frame").hidden) return;
    // The panel as tall as what it shows, up to the most it may take.
    const box = $("widget-panel");
    const most = Math.min(640, innerHeight * 0.9);
    const around = box.offsetHeight - $("widget-panel-frame").offsetHeight;
    box.style.height = `${Math.min(most, Math.ceil(m.height) + around)}px`;
    placeWidgetPanel();
    showWidgetPanel();
  } else if (m.type === "gc-open-settings" && m.widget) {
    // The panel's “Add a bar”: the new bar's panel, beside it once it's there.
    setTimeout(() => openWidgetPanel(m.widget), 150);
  } else if (m.type === "gc-close-settings") {
    closeWidgetPanel();
  } else if (m.type === "gc-timer-alert") {
    // A world timer's alert (the 🔔): a bell's three notes, rising as it's due, and
    // falling as it starts.
    alertSound("timer", m.starting ? [...CHIMES.timer].reverse() : CHIMES.timer);
  } else if (m.type === "gc-sound") {
    // A widget's own sound (an action bar's): only from one that shows, at its volume.
    const frame = [...document.querySelectorAll(".widget iframe")].find((f) => f.contentWindow === e.source);
    const from = frame && frame.closest(".widget");
    if (sounds.on && from && !from.hidden) playChoice(String(m.choice), CHIMES[m.chime] || CHIMES.boss, gainOf(from.dataset.widget));
  } else if (m.type === "gc-cubes") {
    drawCubes(m.cubes || [], !!m.sound);
  } else if (m.type === "gc-fade") {
    document.documentElement.classList.toggle("faded", !!m.faded);
    // The meter on a fade of its own (settings → meter fades); as the others before it.
    document.documentElement.classList.toggle("meter-faded", m.meter ?? !!m.faded);
    if (meterOwnFade !== !!m.own) {
      meterOwnFade = !!m.own;
      applyFading();
    }
    reportRects();
  } else if (m.type === "gc-boss") {
    boss = m.boss;
    bossAt = performance.now();
    timerLook = m.look || "bars";
    mechanics = m.mechanics || [];
    mechanicSound = !!m.sound;
    setSounds(m.sounds);
    if (boss && boss.appearance) takeAppearance(boss.appearance);
  }
});

// ---------------------------------------------------------------- boss warnings and timers

const PRE_WARN_S = 5;
// A cast's name; most boss skills have none in any data we have (name one on Analysis's
// Boss tab), so then the boss's name. With `long`, which one it is before it, as a name that doesn't
// fit loses its end: the health it comes at, or how long it takes to cast (the timers' rows; the
// warnings count it down instead).
function castName(c, long = true) {
  if (c.skill_name) return c.skill_name;
  const who = boss && boss.name ? boss.name : "the boss";
  if (!long) return who;
  const what = c.mark ? `${c.mark} cast` : c.cast_ms ? `${(c.cast_ms / 1000).toFixed(1)} s cast` : "a cast";
  return `${what} · ${who}`;
}

// Shrinks a line's font until it fits `width` (the box's padding included), down to a
// third of its size; it never wraps.
function fitLine(el, width) {
  el.style.fontSize = "";
  const box = el.parentElement;
  const pad = box.offsetWidth - box.clientWidth + parseFloat(getComputedStyle(box).paddingLeft) * 2;
  const room = width - pad;
  const full = parseFloat(getComputedStyle(el).fontSize);
  if (el.scrollWidth > room && room > 0) {
    el.style.fontSize = `${Math.max(full / 3, (full * room) / el.scrollWidth)}px`;
  }
}

// (A font comes a moment after the first words written in it, and is another width than what
// stood in for it: the name's fitted again then.)
if (document.fonts && document.fonts.addEventListener) {
  document.fonts.addEventListener("loadingdone", () => {
    const box = $("warning");
    if (!box.hidden) fitLine($("warning-name"), box.parentElement.clientWidth);
  });
}

// What the alerts play (settings → sound; the meter's page sends it with each refresh):
// whether they sound, how loud (all of them, and each widget's share of that where it isn't
// all of it), each alert's and boss cast's choice, and the sound files in use. Each file is
// fetched and decoded as it's named, so nothing waits for its sound (null until then, or
// when it isn't a sound: the chime plays).
let sounds = { on: false, volume: 100, volumes: {}, alerts: {}, casts: {}, muted: [], files: [] };
let soundsKey = "";
const soundFiles = new Map();
function setSounds(setup) {
  if (!setup) return;
  const key = JSON.stringify(setup);
  if (key === soundsKey) return;
  soundsKey = key;
  sounds = setup;
  soundVolume = Math.max(0.05, Math.min(1, setup.volume / 100));
  const names = new Set(setup.files);
  for (const name of [...soundFiles.keys()]) if (!names.has(name)) soundFiles.delete(name);
  for (const name of names) {
    if (soundFiles.has(name)) continue;
    soundFiles.set(name, null);
    invoke("sound_bytes", { name })
      .then(decodeSound)
      .then((sound) => {
        if (sound && soundFiles.has(name)) soundFiles.set(name, sound);
      })
      .catch(() => {});
  }
}
// The widget each alert belongs to (sounds.rs, SOUND_WIDGETS), whose volume it plays at.
const ALERT_WIDGETS = { boss: "boss-warnings", on_you: "boss-warnings", cube: "cubes", timer: "timers" };
// A widget's share of the volume everything plays at, up to 1 (theme.js, volumeOf).
const gainOf = (widget) => volumeOf(sounds, widget) / 100;
// A choice played, at a widget's share of the volume (`gain`; at 0, nothing): nothing, the
// chime (`notes`), or one of your sounds (the chime while it isn't ready, or when its file
// is gone).
function playChoice(choice, notes, gain = 1) {
  if (choice === "none" || !(gain > 0)) return;
  const own = choice === "chime" ? null : soundFiles.get(choice);
  if (!(own && playSound(own, gain))) chime(notes, gain);
}
// An alert's sound: a boss cast's own where you gave it one, else as the alert is set
// (its chime, unless set otherwise). None with the alert sound off, or its widget's own.
function alertSound(alert, notes, skill) {
  if (!sounds.on || (sounds.muted || []).includes(alert)) return;
  playChoice((skill != null && sounds.casts[skill]) || sounds.alerts[alert] || "chime", notes, gainOf(ALERT_WIDGETS[alert]));
}

// A warning stays this long once it's over, dimmed, so it can be read to the end (but not
// one whose cast a stagger cut: nothing comes of it).
const WARNING_HOLD_MS = 1500;
let warnedFor = "";
let lastShown = null;
// The bosses' mechanics going on (gamedata/boss-mechanics.json), most important first, as
// the meter last sent them.
let mechanics = [];
let mechanicSound = false;

// A quiet mechanic has no sound but one you gave its cast yourself: once a cast, as it starts (a key is
// the mechanic, when it began, and its step).
let quietFor = "";
function quietSound(m) {
  const [what, at, step] = m.key.split(":");
  const cast = `${what}:${at}`;
  if (cast === quietFor) return false;
  quietFor = cast;
  return (!step || step === "0") && m.skill != null && !!sounds.casts[m.skill];
}

// A mechanic as a card: what it is (and on whom, for an ally's), what to do, and its time
// left when known.
function mechanicCard(m, elapsed) {
  const left = m.left_ms == null ? null : m.left_ms - elapsed;
  const who = m.who && m.who.length ? ` · ${m.who.join(", ")}` : "";
  return {
    cls: "now",
    what: `${m.what}${who}`,
    title: m.say,
    time: left != null && left > 0 ? `${(left / 1000).toFixed(1)} s` : "now",
    key: m.key,
    done: "over",
    sound: mechanicSound,
    // The cast that set it off, when one did: its own sound.
    skill: m.skill,
  };
}

// How long "on you" shows once the boss turns to you (the target frame keeps saying so).
const ON_YOU_MS = 3000;
// The boss's last turn to you (when, by the capture's clock) and when it first showed here.
let onYou = { key: 0, at: 0 };

function drawWarnings(elapsed) {
  const box = $("warning");
  const live = boss && boss.cast;
  // A mechanic goes before the boss's casts: it says what to do. (A quiet one after all else.)
  const first = mechanics.find((m) => !m.quiet);
  let show = first ? mechanicCard(first, elapsed) : null;
  const turned = boss ? boss.onYou : 0;
  if (turned && turned !== onYou.key) onYou = { key: turned, at: performance.now() };
  if (!show && live && boss.ahead.cast_danger) {
    const castLeft = live.cast_left_ms - elapsed;
    const landsLeft = live.lands_left_ms - elapsed;
    const key = `cast:${live.skill}:${boss.castKey}`;
    if (castLeft > 0) show = { cls: "now", what: "casting", title: castName(live, false), time: `${(castLeft / 1000).toFixed(1)} s`, key, skill: live.skill };
    else if (landsLeft > 0) show = { cls: "now lands", what: "lands · move", title: castName(live, false), time: `${(landsLeft / 1000).toFixed(1)} s`, key, skill: live.skill };
  }
  // The boss turned to attack you: after what to do and its cast, before what's coming.
  if (!show && turned && turned === onYou.key && performance.now() - onYou.at < ON_YOU_MS) {
    show = { cls: "now you", what: boss.name || "the boss", title: "on you", time: "", key: `you:${turned}`, done: "", alert: "on_you" };
  }
  if (!show && boss) {
    const left = (r) => r.in_s - elapsed / 1000;
    const next = ((boss.ahead && boss.ahead.rows) || []).find((r) => r.card && r.in_s != null && left(r) > 0 && left(r) <= PRE_WARN_S);
    if (next) show = { cls: "soon", what: "coming", title: castName({ skill_name: next.name }, false), time: `in ${Math.ceil(left(next))} s`, key: "" };
  }
  const quiet = show ? null : mechanics.find((m) => m.quiet);
  if (quiet) show = { ...mechanicCard(quiet, elapsed), key: "", quiet };
  const now = performance.now();
  if (show) {
    lastShown = { ...show, at: now, cut: boss ? boss.cut : 0 };
  } else if (lastShown && boss && boss.cut && boss.cut !== lastShown.cut) {
    // A cast was cut since the card was up: it goes at once.
    lastShown = null;
  } else if (lastShown && now - lastShown.at < WARNING_HOLD_MS && lastShown.cls !== "soon") {
    // Just over: the same card, dimmed, a moment longer.
    show = { ...lastShown, cls: `${lastShown.cls} over`, time: lastShown.done || (lastShown.cls.includes("lands") ? "landed" : "now"), key: "" };
  }
  // (Each written only as it changes: a text set to what it was still has the whole
  // overlay drawn again.)
  if (box.hidden !== !show) box.hidden = !show;
  if (!show) return;
  if (box.className !== show.cls) box.className = show.cls;
  setText($("warning-what"), show.what);
  const nameEl = $("warning-name");
  if (nameEl.textContent !== show.title || nameEl.dataset.cls !== show.cls) {
    nameEl.textContent = show.title;
    nameEl.dataset.cls = show.cls;
    fitLine(nameEl, box.parentElement.clientWidth);
  }
  setText($("warning-time"), show.time);
  if (show.key && show.key !== warnedFor) {
    warnedFor = show.key;
    // Only with the warning to see: not while the boss warnings widget is turned off.
    if ((show.sound ?? boss.sound) && !box.closest(".widget").hidden) alertSound(show.alert || "boss", CHIMES[show.alert || "boss"], show.skill);
  }
  if (show.quiet && show.sound && !box.closest(".widget").hidden && quietSound(show.quiet)) alertSound("boss", CHIMES.boss, show.skill);
}

// A time left, as a row says it: in tenths under 10 s, then by the second, minutes from one on.
function timeLeft(s) {
  if (s < 9.95) return `${s.toFixed(1)} s`;
  const whole = Math.round(s);
  return whole < 60 ? `${whole} s` : clockLeft(whole);
}
const clockLeft = (whole) => `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;

// What a row says (bosstimers.rs, `rows`), in the look picked for the timers: its classes, its tag (its
// mark on the ladder), the cast, the words and the figure at its right, and how full its bar is. Null
// when it has nothing to say: an earlier fight's second that has gone by.
function timerWords(r, elapsed, look) {
  const left = Math.max(0, (r.in_s ?? 0) - elapsed / 1000);
  const mark = r.mark == null ? "" : `${Math.ceil(r.mark)}%`;
  const tags = look === "tags";
  const row = { cls: r.kind, tag: "", name: "", words: "", figure: "", learnt: !tags && !!r.learnt, share: 0 };
  if (r.kind !== "down") row.name = castName({ skill_name: r.name, cast_ms: r.cast_ms, mark });
  if (r.learnt) row.cls += " learnt";
  const share = r.of_s > 0 ? left / r.of_s : 0;
  switch (r.kind) {
    case "down":
      row.share = share;
      row.figure = left > 0 ? timeLeft(left) : "now";
      row.name = !tags ? "Staggered" : left > 0 ? "Staggered, casts again in" : "Staggered, casts again";
      if (!tags) row.words = left > 0 ? "casts again in " : "casts again ";
      break;
    case "count":
      // (`danger` is the red of a real countdown, and of nothing else: the themes' sheets go by it too.)
      row.cls += left <= PRE_WARN_S ? " danger near" : " danger";
      row.share = share;
      row.figure = left > 0 ? timeLeft(left) : "now";
      if (tags) row.tag = mark || "in";
      break;
    case "next":
    case "soon":
      row.words = r.kind;
      if (tags) row.tag = mark ? mark + (r.learnt ? "?" : "") : r.kind === "next" ? "cd" : "~";
      break;
    case "cool":
      if (tags) row.tag = "cd";
      if (left > 0) {
        row.share = share;
        row.figure = timeLeft(left);
        if (!tags) row.words = "ready in ";
        break;
      }
      row.cls = "any";
      row.words = "any moment";
      break;
    case "any":
      row.words = "any moment";
      if (tags) row.tag = "cd";
      break;
    case "about":
      if (!left) return null;
      row.share = share;
      if (tags) row.tag = "~";
      else row.words = "about ";
      row.figure = clockLeft(Math.max(1, Math.round(left)));
      break;
    case "hp":
      if (tags) row.tag = mark + (r.learnt ? "?" : "");
      else if (look === "ladder") row.tag = mark;
      else {
        row.words = "at ";
        row.figure = mark;
      }
      break;
    default:
      return null;
  }
  // (On the ladder's card only a countdown and the stagger have a bar.)
  if (look === "ladder" && (r.kind === "cool" || r.kind === "about")) row.share = 0;
  return row;
}

const madeEl = (tag, className, ...kids) => {
  const el = Object.assign(document.createElement(tag), { className });
  el.append(...kids);
  return el;
};
// A style written as it changes: the page is looked at twenty times a second.
const setStyle = (el, what, value) => {
  if (el.style[what] !== value) el.style[what] = value;
};
const shownOf = (share, steps) => Math.round(Math.max(0, Math.min(1, share)) * steps) / steps;

// The rows made so far, used again by their place: none moves, what they say does.
const timerRows = [];
function timerRow(i) {
  if (!timerRows[i]) {
    const parts = { fill: madeEl("span", "fill"), hp: madeEl("i", ""), tick: madeEl("u", ""), tag: madeEl("span", "tag"), name: madeEl("span", "name"), words: madeEl("span", "words"), figure: madeEl("b", ""), learnt: madeEl("small", "") };
    parts.track = madeEl("span", "track", parts.hp, parts.tick);
    parts.li = madeEl("li", "", parts.fill, parts.track, parts.tag, parts.name, madeEl("span", "left", parts.words, parts.figure, parts.learnt));
    timerRows[i] = parts;
  }
  return timerRows[i];
}
// The ladder's line for the boss's HP, with the rail's first stretch under it.
let hpLine = null;
function theHpLine() {
  if (!hpLine) {
    hpLine = { below: madeEl("i", ""), says: madeEl("span", "") };
    hpLine.now = madeEl("span", "now", hpLine.says);
    hpLine.li = madeEl("li", "line", madeEl("span", "rail", hpLine.below), hpLine.now);
  }
  return hpLine;
}

// The boss's next casts, in the look picked for them: bars, a ladder of its health marks, or bars with
// a tag in front. All three say the same rows, in the order they're sent; none of them makes a sound.
const TIMER_LOOKS = ["bars", "ladder", "tags"];
function drawTimers(elapsed) {
  const list = $("timers");
  const look = TIMER_LOOKS.includes(timerLook) ? timerLook : "bars";
  if (list.dataset.look !== look) list.dataset.look = look;
  const ahead = (boss && boss.ahead) || {};
  const rows = [];
  for (const r of ahead.rows || []) {
    const say = r.bar !== false && timerWords(r, elapsed, look);
    if (say) rows.push({ r, say, hp: r.kind === "hp" });
  }
  const held = rows.length > 0 && rows[0].r.kind === "down";
  list.classList.toggle("held", held);
  // Its HP by the whole percent, rounded up: a cast that waits for 50% doesn't stand beside “50%”.
  const hp = ahead.hp_pct == null ? null : Math.ceil(ahead.hp_pct);
  // The marks still to come are last, the nearest first.
  const nearest = rows.findIndex((x) => x.hp);
  const lis = rows.map(({ r, say, hp: waits }, i) => {
    const row = timerRow(i);
    const cls = waits && i !== nearest ? `${say.cls} far` : say.cls;
    if (row.li.className !== cls) row.li.className = cls;
    // (The bar by half a percent.)
    setStyle(row.fill, "transform", `scaleX(${shownOf(say.share, 200)})`);
    const track = waits && look === "bars" && hp != null;
    if (row.track.hidden === track) row.track.hidden = !track;
    if (track) {
      setStyle(row.hp, "transform", `scaleX(${shownOf(hp / 100, 100)})`);
      setStyle(row.tick, "left", `${Math.round(r.mark * 10) / 10}%`);
    }
    setText(row.tag, say.tag);
    setText(row.name, say.name);
    setText(row.words, say.words);
    setText(row.figure, waits && look === "tags" && i === nearest && hp != null ? `HP ${hp}%` : say.figure);
    setText(row.learnt, say.learnt ? "learnt" : "");
    return row.li;
  });
  if (look === "ladder" && nearest >= 0 && hp != null) {
    // How far it is from the last mark passed to the next: the rungs are evenly spaced, so the
    // line is no scale of its whole health, and jumps back up as a mark is passed.
    const line = theHpLine();
    const from = ahead.passed_pct ?? 100, next = rows[nearest].r.mark;
    const down = `translateY(${Math.round(shownOf(from > next ? (from - hp) / (from - next) : 1, 100) * 100)}%)`;
    setStyle(line.below, "transform", down);
    setStyle(line.now, "transform", down);
    setText(line.says, `HP ${hp}%`);
    lis.splice(nearest, 0, line.li);
  }
  if (lis.length !== list.children.length || lis.some((li, i) => li !== list.children[i])) list.replaceChildren(...lis);
}

// ---------------------------------------------------------------- hidden cubes

// How long a cube that just came into view stands out (and its sound plays once).
const CUBE_NEW_MS = 6000;
// The cubes in view at the last update, by entity: one not among them is new.
let cubesSeen = new Set();

// An alert per hidden cube in view: gold or red, nearby, or taken once opened. The game
// never says where you are as you move, so it can't say which way the cube is: it only
// tells you one is close, with a sound the first time (settings → alert sound).
function drawCubes(cubes, sound) {
  const fresh = cubes.filter((c) => !c.opened && !cubesSeen.has(c.entity));
  cubesSeen = new Set(cubes.map((c) => c.entity));
  if (fresh.length && sound && !$("cubes").closest(".widget").hidden) alertSound("cube", CHIMES.cube);
  const list = $("cubes");
  const key = JSON.stringify(cubes.map((c) => [c.entity, c.look, c.opened]));
  if (key === list.dataset.key && !fresh.length) return;
  list.dataset.key = key;
  const isNew = new Set(fresh.map((c) => c.entity));
  list.replaceChildren(
    ...cubes.map((c) => {
      const li = document.createElement("li");
      li.className = `cube ${c.look}${c.opened ? " opened" : ""}${isNew.has(c.entity) ? " new" : ""}`;
      if (isNew.has(c.entity)) setTimeout(() => li.classList.remove("new"), CUBE_NEW_MS);
      li.append(sign("cube", "mark"));
      li.append(Object.assign(document.createElement("span"), { className: "what", textContent: `${c.look} hidden cube` }));
      li.append(Object.assign(document.createElement("span"), { className: "state", textContent: c.opened ? "taken" : "nearby" }));
      return li;
    }),
  );
}

// ---------------------------------------------------------------- the companion

// The small shugo that walks about on the widgets (mate.js, which does all of that), while the
// overlay is where it lives (settings → appearance; src/companion.rs). It's no widget: it's in
// none of the lists here, isn't arranged, and has no place in the layout. With it living
// elsewhere nothing of it is made here, and none of what follows does anything.
let companion = null;
let mate = null;
// The widgets are in their places: it's started on one of them.
let mateMay = false;
// Where it takes the mouse, as it last said: a box, "all" while it's held, or null.
let mateTakes = null;

function takeCompanion(now) {
  companion = now;
  if (!now || now.home !== "overlay") return sendMateOff();
  if (mate) mate.set(mateSettings());
  else bringMate();
}
async function askCompanion() {
  const first = await invoke("companion_setup").catch(() => null);
  mateMay = true;
  // (Told meanwhile, the answer is the older of the two.)
  takeCompanion(companion || first);
}
tauri.event.listen("companion-setup", (e) => takeCompanion(e.payload));

// It takes the mouse while you're arranging, and in play only if you've let it. (With
// click-through on, the app lets every click in play through, whatever's said here: hud.rs.)
const mateSettings = () => ({ ...Object.fromEntries(["who", "home", "size", "sound", "quiet", "roams", "speaks"].map((k) => [k, companion[k]])), touch: editing || !!companion.play_touch });
function bringMate() {
  if (mate || !mateMay || !companion || companion.home !== "overlay") return;
  mate = Mate.create({
    root: $("companion"),
    place: "overlay",
    sheets: MATE_SHEETS,
    door: MATE_DOOR,
    voices: MATE_VOICES,
    // (Half its pictures, and a step at a time: nothing's drawn over the game between two of them.)
    settings: { ...mateSettings(), stepped: true, rate: "half" },
    start: companion.at_overlay,
    ledges: mateLedges,
    keepOff: mateKeepsOff,
    play: nyerkAloud,
    onPut: (at) => invoke("set_companion", { change: { atOverlay: at } }).catch(() => {}),
    onBox(box) {
      mateTakes = box;
      mateMoved();
    },
    onDrawn: mateMoved,
  });
  for (const frame of document.querySelectorAll(".widget iframe")) mateHears(frame);
  mateAside();
  mateLooks();
}
function sendMateOff() {
  if (!mate) return;
  mate.destroy();
  mate = mateTakes = null;
  reportRects(true);
}
// It takes the mouse somewhere else now, or it's drawn somewhere else, or its door is: the app's told,
// once it's done with what it's at (it says so of each by itself, and as it's made too).
let mateTells = false;
function mateMoved() {
  if (mateTells) return;
  mateTells = true;
  Promise.resolve().then(() => {
    mateTells = false;
    reportRects(true);
  });
}
// The page is another size (the game's window came, or changed): every widget is somewhere else at
// once, and it's put where it belongs instead of falling there.
function mateAgain() {
  sendMateOff();
  bringMate();
}
// What it stands on has moved, or is about to.
function mateLooks() {
  if (mate) mate.layoutChanged();
}
function mateAside() {
  if (mate) mate.away(windowShows === false || document.documentElement.classList.contains("map-hidden"));
}
// Whether this window shows, as the app says: a hidden window's page still says it's visible, and
// the companion would go on walking and talking there with nobody to see it. (Null: not said.)
let windowShows = null;
function takeShows(on) {
  windowShows = on;
  mateAside();
}
async function askShows() {
  await tauri.event.listen("hud-shown", (e) => takeShows(!!e.payload));
  const first = await invoke("hud_showing").catch(() => null);
  // (Told meanwhile, the answer is the older of the two.)
  if (windowShows === null && typeof first === "boolean") takeShows(first);
}
askShows();
const NOWHERE = -1e4;
function mateTouch() {
  if (!mate) return;
  mate.set(mateSettings());
  // Done arranging, the pointer's the game's again, and isn't heard of here.
  if (!editing) mate.pointer(NOWHERE, NOWHERE);
}

// A bare widget that isn't sized to what it shows: its numbers or its arcs come and go in a box that's
// mostly empty.
const mostlyAir = (el) => el.dataset.bare !== undefined && el.dataset.grows === undefined;
// One that's sized to it, with nothing to show (no effects on you, no death lately), is a line a pixel
// or two high. Anything it does show is taller than this.
const SOMETHING_PX = 8;
// The status effects' box says nothing of what's in it: growing up it's kept as tall as its most rows,
// which are at its bottom, and a line of chips may be far shorter than it's wide. So of that widget
// it's the rows themselves that count.
const byRows = (el) => el.dataset.widget === "status-effects";
const rowsOf = (frame) => (frame && frame.contentDocument && frame.contentDocument.getElementById("panel")) || null;
// What's to be seen of a widget, in the page's pixels: { all: its box, edge: the top of that, to stand
// on }; null: nothing (no effects on you, or its page isn't there yet).
function seenOf(el) {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  if (!byRows(el)) return { all: { left, top, right, bottom }, edge: { left, right, top } };
  const frame = el.querySelector("iframe");
  const panel = rowsOf(frame);
  const rows = panel ? [...panel.children].map((r) => r.getBoundingClientRect()) : [];
  if (!rows.length) return null;
  const at = frame.getBoundingClientRect();
  const span = (some) => ({ left: at.left + Math.min(...some.map((r) => r.left)), right: at.left + Math.max(...some.map((r) => r.right)) });
  // The highest line of them: what stands beside the highest one. (What's past the top is cut off.)
  const high = rows.reduce((a, b) => (b.top < a.top ? b : a));
  const line = Math.max(top, at.top + high.top);
  return {
    all: { ...span(rows), top: line, bottom: at.top + Math.max(...rows.map((r) => r.bottom)) },
    edge: { ...span(rows.filter((r) => r.top < high.bottom)), top: line },
  };
}
// What it can stand on: the widgets that show and have an edge to stand on, by name, and the bottom
// of the screen. A bare one has none, unless it's just as tall as what it shows, and shows something;
// nor have the three drawn in this page, which are empty most of the time. (Which of them it has the
// room to stand on, with the screen's sides and its top, is the engine's to say.)
function mateLedges() {
  const edged = (el) => el.querySelector("iframe") && !fadedOut(el) && !mostlyAir(el) && (el.dataset.bare === undefined || el.getBoundingClientRect().height > SOMETHING_PX);
  const ledges = widgetsToSee().filter(edged).flatMap((el) => {
    const seen = seenOf(el);
    return seen ? [{ id: el.dataset.widget, ...seen.edge }] : [];
  });
  return [...ledges, { id: "floor", floor: true, left: 0, right: innerWidth, top: innerHeight }];
}

// What it isn't to stop in front of, nor to jump through: every widget there is to see. By the mostly
// empty ones it may go past: the vitals' box is all of the middle of the screen.
function mateKeepsOff() {
  return widgetsToSee().filter((el) => !fadedOut(el)).flatMap((el) => {
    const seen = seenOf(el);
    return seen ? [{ ...seen.all, pass: mostlyAir(el) }] : [];
  });
}

// Its boxes, for the app (reportRects), in CSS pixels: where it takes the mouse, and where it's drawn
// (all of the way it's going, and its door), which only the engine knows: in a jump its box isn't
// where it's to be seen.
function mateBoxes() {
  if (!mate) return { takes: [], drawn: [] };
  const all = { x: 0, y: 0, width: innerWidth, height: innerHeight };
  return { takes: mateTakes ? [mateTakes === "all" ? all : mateTakes] : [], drawn: mate.drawn() };
}

// In play the mouse is over a widget's own page (the meter's, say), whose moves aren't heard out
// here: it's told of them, to get out of the way of what's there to click.
const mateHeard = new WeakSet();
function mateHears(frame) {
  const doc = frame.contentDocument;
  // (One that's only begun to load has nothing in it yet: it's heard of again once it has.)
  if (!mate || !doc || !doc.documentElement || mateHeard.has(doc)) return;
  mateHeard.add(doc);
  doc.addEventListener("pointermove", (e) => {
    if (!mate) return;
    const at = frame.getBoundingClientRect();
    mate.pointer(at.left + e.clientX, at.top + e.clientY, Mate.onControl(e.target));
  }, { passive: true });
  doc.documentElement.addEventListener("pointerleave", () => mate && mate.pointer(NOWHERE, NOWHERE));
  // A row that comes or goes there may leave the widget's box as it is, and then nothing else says so.
  const rows = byRows(frame.closest(".widget")) && rowsOf(frame);
  if (rows) new MutationObserver(mateLooks).observe(rows, { childList: true });
}
// (A frame's own event, heard on its way down: it doesn't come up.)
$("widgets").addEventListener("load", (e) => mateHears(e.target), true);

// Clicked, picked up or with something to say, with its sound on: as loud as the main volume and its
// own make it. Its own switch is the one that silences it: the alert sound's is for the alerts. Not
// before the settings are known, which say how loud. (A file of the page's own, which it can play
// but not read: so not by the players above.) What's playing is given back: the engine stops it as
// the next begins, so two are never heard at once.
function nyerkAloud(file) {
  const volume = (sounds.volume / 100) * gainOf("companion");
  if (!soundsKey || !(volume > 0)) return null;
  const sound = new Audio(file);
  sound.volume = Math.min(1, volume);
  sound.play().catch(() => {});
  return sound;
}

// Twenty times a second (their times are in tenths), not with every frame of the screen:
// each change here has the whole overlay drawn again.
const FRAME_MS = 50;
function frame() {
  if (document.hidden) return;
  // Since the meter last sent the boss and its mechanics.
  const elapsed = performance.now() - bossAt;
  drawWarnings(elapsed);
  drawTimers(elapsed);
}

(async () => {
  const a = await invoke("appearance").catch(() => null);
  if (a) takeAppearance(a);
  tauri.event.listen("appearance", (e) => {
    takeAppearance(e.payload);
    // Hide empty notes may have changed: what can be clicked and plated with it.
    reportRects();
    // Larger text makes the arrange menu larger.
    keepMenuOnScreen();
  });
  await loadLayout();
  fading = new Set(await invoke("widgets_fading").catch(() => []));
  showWidgets(await invoke("widgets_shown").catch(() => []));
  onTick(FRAME_MS, frame);
  askCompanion();
})();

// Sharing a setup from the arrange menu: all of it out, and in, what a file has (setup.rs).
$("setup-export").addEventListener("click", async () => {
  try {
    const path = String(await invoke("export_setup", { parts: ["layout", "theme", "settings"] }));
    say(`Saved as ${path.split(/[\\/]/).pop()}, in the exports folder`, false, path);
  } catch (e) {
    say(sentence(e), true);
  }
});
$("setup-import").addEventListener("click", () => $("setup-file").click());
$("setup-file").addEventListener("change", async () => {
  const file = $("setup-file").files[0];
  $("setup-file").value = "";
  if (!file) return;
  try {
    const took = await invoke("import_setup", { json: await file.text(), parts: ["layout", "theme", "settings"] });
    say(`Took in its ${took.join(", ")}`);
  } catch (e) {
    say(sentence(e), true);
  }
});
const sentence = (e) => String((e && e.message) || e).replace(/^./, (c) => c.toUpperCase());
// What came of it, in a line under the buttons.
function say(text, bad = false, title = "") {
  $("menu-said").textContent = text;
  $("menu-said").title = title;
  $("menu-said").classList.toggle("bad", bad);
  $("menu-said").hidden = !text;
  // (Seen, on a screen too small for the whole menu too: it's the last of it.)
  if (text) $("menu-body").scrollTop = $("menu-body").scrollHeight;
  keepMenuOnScreen();
}
// A setup taken in: its layout, widgets and theme, each widget's page again (for its
// settings); arranging goes on.
tauri.event.listen("setup-imported", async () => {
  await loadLayout();
  setFading(await invoke("widgets_fading").catch(() => []));
  showWidgets(await invoke("widgets_shown").catch(() => []));
  for (const f of document.querySelectorAll(".widget iframe")) f.src = f.src;
  // An open settings panel too, or a change in it would save what it had before.
  if (!$("widget-panel").hidden && !$("widget-panel-frame").hidden) $("widget-panel-frame").src = $("widget-panel-frame").src;
  const a = await invoke("appearance").catch(() => null);
  if (a) takeAppearance(a);
  place();
  keepMenuOnScreen();
});
