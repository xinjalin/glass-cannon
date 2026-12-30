// The status effects on you and, if set so, your party (statuseffects.rs → status_effects):
// what's shown, its order and how many come from the app already chosen; this page draws them
// as set up beside it on the overlay: large rows (whose, the icon, what it is, its time and a
// bar running out), chips (one short line) or icons alone. A row stays the same one for as
// long as its effect is on: only its time and its bar change, and only when they read
// otherwise. A new one comes in once; one whose end only moved doesn't come in again. A crowd
// control landing on you can sound, once each. While the overlay's being arranged, made-up
// effects show instead, chosen by the same setup. Text is set with textContent only.

const POLL_MS = 100;
// How a new row comes in.
const ENTER_MS = 160;
// A break longer than this (the overlay was hidden) and what's on by then isn't news.
const HEAR_GAP_MS = 1500;
// The bar's steps, over its whole length: a long effect's is then written a few times a second
// at most.
const BAR_STEPS = 250;
// How tall a row can be with the gap after it, in em of the widget's size (statuseffects.css):
// the room kept over the rows when they grow up.
const ROOM_EM = { party: 4.3, large: 4.1, chips: 2.1, icons: 4 };
const ICON_CELL_EM = 3.4;
// The widths, in em of the widget's size, under which its rows are drawn narrow, narrower and
// narrowest (statuseffects.css).
const NARROW_EM = { narrow: 13, narrower: 11, narrowest: 6 };
// The overlay's height is looked at once in this many polls.
const SCREEN_POLLS = 10;

let setup = {
  whose: "me", show: "harmful", hidden_kinds: [], rows: "auto", names: true, time: true, bar: true, member: true,
  order: "serious", grows: "down", size: 100, opacity: 100, most: 6, min_ms: 500, endless: false, sound: "none",
};
let editing = false;

// ---------------------------------------------------------------- how a row's drawn

const classIcons = new Map();
function classIcon(code) {
  if (!classIcons.has(code)) {
    classIcons.set(code, null);
    invoke("class_icon", { code })
      .then((url) => {
        classIcons.set(code, url);
        if (url) again();
      })
      .catch(() => {});
  }
  const url = classIcons.get(code);
  if (!url) return null;
  const img = el("img", "icon class");
  img.src = url;
  img.alt = "";
  return img;
}

// "2.6s" under ten seconds, "12s", "1:05". Never "0.0s": it's on for as long as it shows.
function timeText(ms, unit = "s") {
  if (ms < 10_000) return `${(Math.max(1, Math.floor(ms / 100)) / 10).toFixed(1)}${unit}`;
  if (ms < 60_000) return `${Math.floor(ms / 1000)}${unit}`;
  return clock(ms / 1000);
}

const formOf = (r) => (setup.rows === "icons" ? "icons" : setup.rows === "large" || (setup.rows === "auto" && r.serious) ? "large" : "chip");

// The rows up, by key: { box, sig, time, fill, said, share }.
const live = new Map();
// What waits for a picture is drawn again when it comes.
let pictures = 0;
function again() {
  pictures += 1;
  lastSeen.clear();
}

// All of a row but what runs.
function build(row, r, form) {
  const timed = r.remaining_ms != null;
  const box = row.box;
  box.className = `se-row ${form}${r.serious ? " serious" : ""}${r.harmful ? "" : " helpful"}${r.who && setup.member ? " theirs" : ""}`;
  const icon = el("span", "se-icon");
  icon.append(iconFor(r.icon_key, r.name, again));
  const time = timed && setup.time ? el("span", "se-time") : null;
  const stacks = r.stacks > 1 ? el("span", "se-stacks", form === "icons" ? String(r.stacks) : `×${r.stacks}`) : null;
  let who = null;
  if (r.who && setup.member) {
    who = el("span", "se-who");
    const picture = r.who.class_code != null ? classIcon(r.who.class_code) : null;
    if (picture) who.append(picture);
    who.append(el("span", "se-member", r.who.name));
  }
  // (One the game has only a picture for has no name to say.)
  const name = setup.names && r.name && form !== "icons" ? el("span", "se-name", r.name) : null;
  let fill = null;
  const kids = [icon];
  if (form === "large") {
    const text = el("div", "se-text");
    if (who) text.append(who);
    const what = [name, stacks].filter(Boolean);
    if (what.length) {
      const line = el("div", "se-what");
      line.append(...what);
      text.append(line);
    }
    kids.push(text);
    if (time) kids.push(time);
    if (timed && setup.bar) {
      const bar = el("div", "se-bar");
      fill = el("span", "se-fill");
      bar.append(fill);
      kids.push(bar);
    }
  } else if (form === "chip") {
    kids.push(...[who, name, stacks, time].filter(Boolean));
  } else {
    icon.append(...[time, stacks].filter(Boolean));
    if (who) kids.push(who);
  }
  box.replaceChildren(...kids);
  Object.assign(row, { time, fill, said: "", share: -1 });
}

// Its time and its bar, where they read otherwise than they did.
function run(row, r, form) {
  if (r.remaining_ms == null) return;
  if (row.time) {
    const said = timeText(r.remaining_ms, form === "icons" ? "" : "s");
    if (said !== row.said) row.time.textContent = row.said = said;
  }
  if (row.fill) {
    const share = Math.round(Math.max(0, Math.min(1, r.remaining_ms / Math.max(1, r.duration_ms))) * BAR_STEPS) / BAR_STEPS;
    if (share !== row.share) {
      row.share = share;
      row.fill.style.transform = `scaleX(${share})`;
    }
  }
}

function comeIn(box) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const from = still ? { opacity: 0 } : { opacity: 0, transform: `translateY(${setup.grows === "up" ? "0.5em" : "-0.5em"})` };
  box.animate([from, still ? { opacity: 1 } : { opacity: 1, transform: "none" }], { duration: ENTER_MS, easing: "ease-out" });
}

// The rows as they are now. `quiet`: none of them comes in (they were there already).
function draw(rows, quiet) {
  const panel = $("panel");
  const here = new Set(rows.map((r) => r.key));
  for (const [key, row] of live) {
    if (here.has(key)) continue;
    row.box.remove();
    live.delete(key);
  }
  rows.forEach((r, i) => {
    const form = formOf(r);
    let row = live.get(r.key);
    const isNew = !row;
    if (isNew) live.set(r.key, (row = { box: el("div") }));
    const sig = JSON.stringify([form, r.name, r.icon_key, r.who, r.serious, r.harmful, r.stacks, r.remaining_ms == null, pictures]);
    if (sig !== row.sig) {
      row.sig = sig;
      build(row, r, form);
    }
    run(row, r, form);
    // (Moved only when another stands in its place.)
    if (panel.children[i] !== row.box) panel.insertBefore(row.box, panel.children[i] || null);
    if (isNew && !quiet) comeIn(row.box);
  });
}

function clear() {
  live.clear();
  $("panel").replaceChildren();
  lastSeen.clear();
}

// ---------------------------------------------------------------- the sound

// The crowd control on you as last looked at (the app says it whole, whatever the rows leave
// out). One there now that wasn't is one landing; one topped up is still the same.
let control = new Set();
let heardAt = null;
function hear(keys) {
  const now = performance.now();
  const news = heardAt != null && now - heardAt < HEAR_GAP_MS;
  heardAt = now;
  const landed = keys.some((k) => !control.has(k));
  control = new Set(keys);
  if (landed && news && setup.sound && setup.sound !== "none") window.parent.postMessage({ type: "gc-sound", choice: setup.sound, chime: "gained" }, "*");
}

// ---------------------------------------------------------------- while arranging

// An effect's own picture, by its number (gamedata.rs: EFFECT_ICON).
const pictureOf = (effect) => 0x8000_0000 + effect;
const member = (name, class_code) => ({ name, class_code });
// Made up, of every kind: [whose, effect, name, kind, how long (0: with no end), how far into
// it at first, and what else it is].
const SAMPLES = [
  [null, 100000301, "Stun", "stun", 3000, 400],
  [member("Kaelvar", 12), 100000201, "Root", "root", 5000, 1200],
  [null, 12000101, "Poison", "dot", 12_000, 0, { stacks: 3 }],
  [member("Seliane", 17), 12000221, "Silence", "silence", 6000, 2500],
  [null, 100000011, "Slow", "slow", 8000, 1500],
  [member("Brannoc", 11), 12000121, "Burn", "dot", 15_000, 3000],
  [null, 12000461, "Fear", "fear", 4000, 900],
  [member("Thessaly", 14), 100000321, "Knockdown", "knock", 2500, 300],
  [null, 11000201, "Defense Reduction", "weaken", 20_000, 5000],
  [member("Seliane", 17), 100000111, "Lethargy", "weaken", 18_000, 4000],
  [null, 12000011, "Flight Disabled", "grounded", 10_000, 2000],
  [null, null, "Made-up Curse", "other", 9000, 1000],
  [null, 181200101, "Recuperation", "other", 10_000, 3000, { harmful: false }],
  [null, 18017800, "Crystal Prison", "other", 0, 0],
].map(([who, effect, name, kind, duration_ms, into, more], i) => ({
  key: `sample-${i}`, effect: effect || 0, who, name, kind, duration_ms, into, stacks: 1,
  icon_key: effect ? pictureOf(effect) : null, harmful: true, serious: ["stun", "root", "knock", "silence", "fear"].includes(kind), ...more,
}));
let arrangedAt = 0;
// Those the setup would show, as the app chooses the real ones; each runs out and begins again.
function samples() {
  const whose = { me: (r) => !r.who, party: (r) => !!r.who, both: () => true }[setup.whose] || (() => true);
  const show = { harmful: (r) => r.harmful, control: (r) => r.serious, all: () => true }[setup.show] || (() => true);
  const all = SAMPLES.filter((r) => whose(r) && show(r) && !setup.hidden_kinds.includes(r.kind));
  const chosen = all.filter((r) => r.duration_ms && r.duration_ms >= setup.min_ms);
  // The one with no end comes last, and in the last one's place when there's no more room:
  // turning those on is then seen however few show (but not in the only one's).
  const endless = setup.endless && setup.most > 1 ? all.filter((r) => !r.duration_ms) : [];
  // (By how long they last and not by what's left, or they'd change places all the time.)
  if (setup.order === "serious") chosen.sort((a, b) => b.serious - a.serious || a.duration_ms - b.duration_ms);
  else if (setup.order === "soonest") chosen.sort((a, b) => a.duration_ms - b.duration_ms);
  const gone = performance.now() - arrangedAt;
  const timed = chosen.slice(0, setup.most - endless.length).map((r) => ({ ...r, remaining_ms: r.duration_ms - ((gone + r.into) % r.duration_ms) }));
  return [...timed, ...endless.map((r) => ({ ...r, remaining_ms: null }))];
}
function drawSamples() {
  const rows = samples();
  if (rows.length) {
    if (!live.size) $("panel").replaceChildren();
    draw(rows, true);
  } else if (live.size || !$("panel").children.length) {
    clear();
    $("panel").append(el("div", "se-hint", "Status effects: nothing is chosen to show"));
  }
}
window.addEventListener("message", (e) => {
  if (!e.data || e.data.type !== "gc-editing" || editing === !!e.data.on) return;
  editing = !!e.data.on;
  arrangedAt = performance.now();
  // What's on you by the end of it isn't news.
  heardAt = null;
  quietly = true;
  clear();
  refresh();
});

// ---------------------------------------------------------------- the widget

// The next real rows were there before (another setup, arranging over): none comes in.
let quietly = true;
async function refresh() {
  if (editing) return drawSamples();
  let view;
  try {
    view = await invoke("status_effects");
  } catch {
    return;
  }
  // (Arranging began meanwhile.)
  if (editing || !view) return;
  hear(view.control || []);
  if (unchanged("rows", view.rows)) return;
  draw(view.rows, quietly);
  quietly = false;
}

// How tall the overlay is (0: there's no telling), looked at now and then.
let screenTall = 0;
let looks = 0;
function seeScreen() {
  if (looks++ % SCREEN_POLLS) return;
  let h = 0;
  try {
    h = window.parent.innerHeight || 0;
  } catch {}
  if (h === screenTall) return;
  screenTall = h;
  keepRoom();
}

// The widget's box is as tall as its rows, from its top down. Growing up, the rows stand on
// its bottom, so it's kept as tall as they can get: the lowest row then never moves. Never
// taller than the overlay, though, or its bottom, and the first rows with it, would be off the
// screen: what there's no room for is then the last rows, past the top.
let wide = 0;
// The widget's em, in px.
const em = () => ((parseFloat(document.documentElement.style.getPropertyValue("--fs")) || 14) * setup.size) / 100;
function keepRoom() {
  const p = $("panel");
  const most = setup.grows === "up" && screenTall ? `${screenTall}px` : "";
  if ((p.style.maxHeight || "") !== most) p.style.maxHeight = most;
  if (setup.grows !== "up") {
    p.style.minHeight = "";
    return;
  }
  const party = setup.member && setup.whose !== "me";
  let rows = setup.most * (setup.rows === "chips" ? ROOM_EM.chips : party ? ROOM_EM.party : ROOM_EM.large);
  if (setup.rows === "icons") {
    rows = Math.ceil(setup.most / Math.max(1, Math.floor((wide || 280) / (ICON_CELL_EM * em())))) * ROOM_EM.icons;
  }
  const all = `${Math.round(rows * 10) / 10}em`;
  const room = most ? `min(${all}, ${most})` : all;
  if (p.style.minHeight !== room) p.style.minHeight = room;
}

// How narrow it is for its size: by the script, as the browser doesn't look at its own rules
// for it again when only the size changes.
function seeNarrow() {
  const width = wide ? (wide - 4) / em() : Infinity;
  for (const [cls, under] of Object.entries(NARROW_EM)) if ($("panel").classList.contains(cls) !== width < under) $("panel").classList.toggle(cls, width < under);
}

function applySetup(s) {
  setup = { ...setup, ...s };
  const p = $("panel");
  p.style.fontSize = `${setup.size / 100}em`;
  p.style.opacity = String(setup.opacity / 100);
  p.dataset.grows = setup.grows;
  keepRoom();
  seeNarrow();
  // Drawn anew as it is now, with nothing coming in and nothing sounding for it.
  heardAt = null;
  quietly = true;
  clear();
  refresh();
}

// How tall it is, told to the overlay when that changes. (Given by the observer: nothing is
// measured for it, however often a time changes.)
let tall = 0;
new ResizeObserver((all) => {
  const size = all[all.length - 1].borderBoxSize[0];
  const h = Math.ceil(size.blockSize);
  if (h !== tall) {
    tall = h;
    window.parent.postMessage({ type: "gc-fit", widget: "status-effects", height: Math.max(1, h), width: null }, "*");
  }
  if (size.inlineSize !== wide) {
    wide = size.inlineSize;
    if (setup.rows === "icons") keepRoom();
  }
  // (Another text size shows in the height alone.)
  seeNarrow();
}).observe($("panel"), { box: "border-box" });

tauri.event.listen("status-effects-setup", (e) => e.payload && applySetup(e.payload));
invoke("status_effects_setup")
  .then((s) => s && applySetup(s))
  .catch(() => {});
seeScreen();
onTick(POLL_MS, () => {
  if (document.hidden) return;
  seeScreen();
  return refresh();
});
refresh();
