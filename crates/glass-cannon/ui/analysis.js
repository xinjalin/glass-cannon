// Glass Cannon analysis: one fight in full, a page of the launcher in its look (pagekit.css,
// pagekit.js). At the top what fight it is and who was in it: the player picked there is the
// one every tab is about. Under it the tabs: overview, skills, crits, rotation, buffs, healing,
// damage taken, deaths and the boss. Names come from network traffic, so text is set with
// textContent (or drawn on a canvas), never innerHTML.

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;
const win = tauri.window.getCurrentWindow();

const POLL_MS = 1000;
// A page of the launcher (inshell.js), not a window of its own.
const IN_SHELL = document.documentElement.classList.contains("in-shell");
const MAX_SERIES = 5; // players drawn in the DPS chart (validated colour slots)
const SMOOTH_S = 5; // DPS-over-time trailing average
const OPENER_CASTS = 24;
const LANE_H = 28;
const AXIS_H = 26;
const HP_STRIP_H = 22; // target HP strip under the DPS chart
const HIT = { CRIT: 0x01, BACK: 0x02, FRONT: 0x04, PERFECT: 0x08, DOUBLE: 0x10, DOT: 0x20, FIRST: 0x40, REFLECTED: 0x80 };
// The tabs keys 1 to 7 open: the first seven of the tab bar, in its order
// (ui-tests/tabs.test.mjs checks the two agree).
const DIGIT_TABS = ["overview", "skills", "crits", "rotation", "buffs", "healing", "taken"];

const $ = (id) => document.getElementById(id);

let selection = { fight: null, run: null, player: null };
// The player the app remembers: not the one shown when they aren't in this fight.
let remembered = null;
let data = null; // what analysis_data returned
const READING = "Reading the fight";
let noAnswer = READING; // why there's nothing to show yet; "" once the app has answered
let failed = ""; // what went wrong the last time it was read
let stamp = "";
let tab = "overview";
// The tab it was on, should the launcher have let the page go since (for this run of the app).
const TAB_KEY = "analysis-tab";
try {
  tab = sessionStorage.getItem(TAB_KEY) || tab;
} catch {
  // Not remembered, then.
}
let target = null; // null = every target
let sort = { key: "damage", dir: -1 };
// Each timeline's zoom: null = the whole fight, or { a, span } in ms. `follow` keeps a
// window that reaches the newest data pinned to it, so a live fight scrolls into view.
const zoom = { rotation: null, buffs: null };
let derived = null;

// ---------------------------------------------------------------- helpers

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// An amount, as the meter writes one (fmt in app.js): seven characters at most, and a dash for one
// that can't be (a fight saved by v1.1.1 or earlier can hold a biggest hit of 18 quintillion).
function fmt(n) {
  if (!(n >= 0 && n < 999.995e12)) return "–";
  for (const [from, one, sign] of [[999.995e9, 1e12, "T"], [999.995e6, 1e9, "B"], [999.95e3, 1e6, "M"]]) if (n >= from) return (n / one).toFixed(2) + sign;
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return Math.round(n).toLocaleString("en-US");
}

// On an axis: 50K, not 50.0K.
const fmtAxis = (n) => fmt(n).replace(/\.0+(?=[KMBT])/, "");

// Per-second rates: small ones (a little healing) keep a decimal instead of showing 0.
const fmtRate = (n) => (n > 0 && n < 10 ? n.toFixed(1) : fmt(n));
const pct = (n, of) => (of ? `${((n / of) * 100).toFixed(1)}%` : "–");

function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function gap(ms) {
  if (ms == null) return "–";
  const s = ms / 1000;
  return s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`;
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const seriesColor = (i) => css(`--series-${i + 1}`);

function name(id) {
  return (data && data.names[id]) || `#${id}`;
}

function skillName(id) {
  const m = data && data.skills[id];
  return (m && m.name) || String(id);
}

// A small "reflected" beside a skill that reflected damage back on whoever hit (a mob's
// Damage Reflection on you, your Wave Armor on a mob), or nothing.
function reflectedTag(id) {
  const m = data && data.skills[id];
  return m && m.reflected ? el("span", "gk-note", "reflected") : null;
}

// The skill an ID is part of: one skill lands under several IDs (its specialties, the extra
// hits it triggers, charge levels), shown as one row and one rotation lane.
function groupOf(id) {
  const m = data && data.skills[id];
  return m && m.group != null ? m.group : id;
}

// An extra hit a skill triggered (with its own cast ID): part of that skill's cast.
function isTriggered(id) {
  const m = data && data.skills[id];
  return !!(m && m.triggered);
}

// How many specialties a class skill's ID shows were chosen (its thousands, hundreds and
// tens digits, 1 to 5 each).
function specialtyCount(id) {
  const tail = id % 10000;
  return [Math.floor(tail / 1000), Math.floor(tail / 100) % 10, Math.floor(tail / 10) % 10].filter((d) => d >= 1 && d <= 5).length;
}

// Skill icons as images (for canvases) and data URLs, loaded once each.
const iconUrls = new Map();
const iconImages = new Map();
let redrawQueued = false;

function skillIconUrl(skill) {
  return iconUrlFor(data && data.skills[skill] && data.skills[skill].icon_key);
}

function iconUrlFor(key) {
  if (key == null) return null;
  if (!iconUrls.has(key)) {
    iconUrls.set(key, null);
    invoke("skill_icon", { skill: key })
      .then((url) => {
        iconUrls.set(key, url);
        if (url) {
          const img = new Image();
          img.onload = queueRedraw;
          img.src = url;
          iconImages.set(key, img);
        }
        queueRedraw();
      })
      .catch(() => {});
  }
  return iconUrls.get(key);
}

function skillIconImage(skill) {
  return iconImageFor(data.skills[skill] && data.skills[skill].icon_key);
}

function iconImageFor(key) {
  iconUrlFor(key);
  const img = iconImages.get(key);
  return img && img.complete ? img : null;
}

const classIcons = new Map();
function classIconUrl(code) {
  if (code == null) return null;
  if (!classIcons.has(code)) {
    classIcons.set(code, null);
    invoke("class_icon", { code })
      .then((url) => {
        classIcons.set(code, url);
        queueRedraw();
      })
      .catch(() => {});
  }
  return classIcons.get(code);
}

// An icon, or a placeholder with the first letter of `label` (skills the game data has no
// icon for).
function iconOrBlank(url, className, label) {
  if (url) {
    const img = el("img", `gk-face ${className || ""}`.trim());
    img.src = url;
    img.alt = "";
    return img;
  }
  const letter = label && !/^[#\d]/.test(label) ? label[0] : "";
  return el("span", `gk-face blank ${className || ""}`.trim(), letter);
}

// The same placeholder on a canvas.
function drawBlankIcon(ctx, x, y, size, label) {
  ctx.save();
  ctx.fillStyle = css("--track");
  roundRect(ctx, x, y, size, size, 3);
  ctx.fill();
  if (label && !/^[#\d]/.test(label)) {
    ctx.fillStyle = css("--muted");
    ctx.font = `600 ${Math.round(size * 0.55)}px ${css("--sans")}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label[0], x + size / 2, y + size / 2 + 1);
  }
  ctx.restore();
}

// Out of sight in the launcher, it waits for the page to be shown again.
let redrawOwed = false;
function queueRedraw() {
  if (document.hidden) {
    redrawOwed = true;
    return;
  }
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    GCKit.redraw(render);
  });
}

// ---------------------------------------------------------------- deriving stats

function emptyStats() {
  return { damage: 0, hits: 0, multiHits: 0, casts: 0, crit: 0, back: 0, front: 0, perfect: 0, double: 0, multi: 0, min: Infinity, max: 0 };
}

function addHit(s, h, cast = !!(h.flags & HIT.FIRST)) {
  s.damage += h.damage;
  s.hits += 1;
  s.multiHits += h.n;
  if (cast) s.casts += 1;
  if (h.flags & HIT.CRIT) s.crit += 1;
  if (h.flags & HIT.BACK) s.back += 1;
  if (h.flags & HIT.FRONT) s.front += 1;
  if (h.flags & HIT.PERFECT) s.perfect += 1;
  if (h.flags & HIT.DOUBLE) s.double += 1;
  if (h.n >= 2) s.multi += 1;
  // Hits the target parried (none kept in fights saved before parries were: see `data.hold`).
  s.parried = (s.parried || 0) + (h.parried ? 1 : 0);
  s.min = Math.min(s.min, h.damage);
  s.max = Math.max(s.max, h.damage);
}

// Everything the views need, of what was done to `only` (the target chosen; null: to all).
function derive(only = target) {
  const hits = only == null ? data.hits : data.hits.filter((h) => h.target === only);
  const players = new Map();
  let first = Infinity;
  let last = 0;
  for (const h of hits) {
    first = Math.min(first, h.t);
    last = Math.max(last, h.t);
    let p = players.get(h.player);
    if (!p) {
      p = { ...emptyStats(), skills: new Map() };
      players.set(h.player, p);
    }
    addHit(p, h, false);
    // One row per skill; an extra hit it triggered adds damage and hits, not a cast.
    const group = groupOf(h.skill);
    let s = p.skills.get(group);
    if (!s) {
      s = { ...emptyStats(), castTimes: [], triggeredCasts: 0, triggeredTimes: [], variants: new Map() };
      p.skills.set(group, s);
    }
    const isCast = !!(h.flags & HIT.FIRST);
    const triggered = isTriggered(h.skill);
    addHit(s, h, isCast && !triggered);
    if (isCast && triggered) s.triggeredCasts += 1;
    if (isCast && !(h.flags & HIT.DOT)) (triggered ? s.triggeredTimes : s.castTimes).push(h.t);
    s.variants.set(h.skill, (s.variants.get(h.skill) || 0) + h.damage);
  }
  for (const p of players.values()) {
    p.casts = 0;
    for (const s of p.skills.values()) {
      // A skill only ever triggered here: those are its casts.
      if (!s.casts && s.triggeredCasts) {
        s.casts = s.triggeredCasts;
        s.castTimes = s.triggeredTimes.sort((a, b) => a - b);
      }
      p.casts += s.casts;
      // The ID that shows its specialties best: a cast of its own, the most specialties
      // chosen, the most damage.
      s.shown = [...s.variants.entries()].sort(
        ([a, da], [b, db]) => isTriggered(a) - isTriggered(b) || specialtyCount(b) - specialtyCount(a) || db - da,
      )[0][0];
    }
  }
  const durationMs = only == null ? data.view.duration_s * 1000 : Math.max(1000, last - first);
  // Casts with their hits, per player, in time order.
  const casts = new Map();
  const open = new Map();
  // A skill's latest cast per player: the extra hits it triggers join it.
  const latest = new Map();
  for (const h of hits) {
    // Ticks and reflected damage are no cast.
    if (h.flags & (HIT.DOT | HIT.REFLECTED)) continue;
    const key = `${h.player}/${h.skill}/${h.cast}`;
    const group = groupOf(h.skill);
    let c = open.get(key);
    if (!c && isTriggered(h.skill)) {
      // Its skill's cast (not another extra hit: a skill only ever triggered has its own).
      const own = latest.get(`${h.player}/${group}`);
      if (own && !isTriggered(own.skill)) c = own;
    }
    if ((h.flags & HIT.FIRST && !isTriggered(h.skill)) || !c) {
      c = { player: h.player, skill: h.skill, group, t: h.t, damage: 0, hits: 0, crit: false, back: false, front: false };
      if (!casts.has(h.player)) casts.set(h.player, []);
      casts.get(h.player).push(c);
      latest.set(`${h.player}/${group}`, c);
    }
    open.set(key, c);
    c.damage += h.damage;
    c.hits += h.n;
    c.crit = c.crit || !!(h.flags & HIT.CRIT);
    c.back = c.back || !!(h.flags & HIT.BACK);
    c.front = c.front || !!(h.flags & HIT.FRONT);
  }
  // Misses (hits the target evaded, resisted or was immune to) come with the whole fight's
  // rows, so accuracy is only known with every target shown.
  if (only == null) {
    for (const [id, p] of players) {
      const row = data.view.players.find((r) => r.id === id);
      p.missed = (row && row.outcomes && row.outcomes.missed) || 0;
      for (const [skill, s] of p.skills) {
        const r = row && row.skills.find((x) => x.skill === skill);
        s.missed = (r && r.outcomes && r.outcomes.missed) || 0;
      }
    }
  }
  // By their damage to it, most first: their places, and what the bars are measured by.
  const order = data.view.players.map((p) => p.id).filter((id) => players.has(id));
  order.sort((a, b) => players.get(b).damage - players.get(a).damage);
  return { hits, players, order, durationMs, casts, endMs: data.view.duration_s * 1000, hp: targetHp(only) };
}

// The same of all targets, for the tabs that aren't about one (TARGETED, below): their list of
// targets isn't there to say that only one is counted.
let wholeFight = null;
const whole = () => (target == null ? derived : (wholeFight ||= derive(null)));
const counted = () => (TARGETED.includes(tab) ? derived : whole());

// A target's HP (the main one's, if it's all of them) as a fraction of its max, or null when
// the game sent none. Mob HP isn't in damage units, so only the fraction is shown.
function targetHp(only) {
  const id = only ?? data.view.target_id;
  const h = (data.target_hp || []).find((x) => x.target === id);
  if (!h || !h.max || !h.samples.length) return null;
  return { id, points: h.samples.map((s) => ({ t: s.t, f: Math.min(1, s.hp / h.max) })) };
}

// HP is a step function: the last sample at or before `t` (null before the first one).
function hpAt(hp, t) {
  let at = null;
  for (const p of hp.points) {
    if (p.t > t) break;
    at = p;
  }
  return at;
}

const hpText = (p) => (p ? `${(p.f * 100).toFixed(1)}%` : "–");

// Draws HP as a recessive stepped area between y(1) (full) and y(0) (dead), from its first
// sample to `tEnd`. The caller clips to the plot.
function drawHpArea(ctx, hp, x, y, tEnd, fillAlpha, lineColour) {
  const pts = hp.points;
  const last = pts[pts.length - 1];
  const xEnd = x(Math.max(last.t, tEnd));
  const steps = () =>
    pts.forEach((p, i) => {
      if (i) ctx.lineTo(x(p.t), y(pts[i - 1].f));
      else ctx.moveTo(x(p.t), y(p.f));
      ctx.lineTo(x(p.t), y(p.f));
    });
  ctx.save();
  ctx.beginPath();
  steps();
  ctx.lineTo(xEnd, y(last.f));
  ctx.lineTo(xEnd, y(0));
  ctx.lineTo(x(pts[0].t), y(0));
  ctx.closePath();
  ctx.fillStyle = css("--muted");
  ctx.globalAlpha = fillAlpha;
  ctx.fill();
  ctx.beginPath();
  steps();
  ctx.lineTo(xEnd, y(last.f));
  ctx.strokeStyle = lineColour;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

// A row of a chart's tooltip; `mark`, its colour as in the chart's key.
function tipRow(label, value, cls = "", mark = null) {
  const row = el("div", "gk-tip-row");
  const word = el("span");
  if (mark) word.append(mark);
  word.append(document.createTextNode(label));
  row.append(word, el("span", cls, value));
  return row;
}

const hpTooltipRow = (tip, hp, t) => tip.append(tipRow("Target's HP", hpText(hpAt(hp, t)), "", el("i", "hp")));

function selectedPlayer() {
  return derived && derived.players.get(selection.player);
}

// ---------------------------------------------------------------- parts of the page

const sign = (name, more) => GCKit.icon(name, more);

// Words cut with dots where there's no room, whole in their title (or in one that says more:
// the title of what's around them doesn't show over them).
function cut(text, className = "", title = text) {
  const s = el("span", `gk-cut ${className}`.trim(), text);
  s.title = title;
  return s;
}

// A figure standing free: the number, its word, the lesser figure that goes with it.
function fig(value, word, small, { lead, title } = {}) {
  const f = el("div", `gk-fig${lead ? " lead" : ""}`);
  f.append(el("b", "", value), cut(word, "", title ? `${word}: ${title}` : word));
  if (small) {
    const s = el("small", "", small);
    s.title = title ? `${small}. ${title}` : small;
    f.append(s);
  }
  if (title) f.title = title;
  return f;
}

// Someone or something shown in place of who's picked, and why. Nothing to say: no line.
function sayInstead(id, text) {
  $(id).hidden = !text;
  $(id).textContent = text;
}

// A name in its own letters beside a label (which is in capitals).
function sayWhose(id, text) {
  $(id).textContent = $(id).title = text;
}

// A share as a thin bar, 0 to 1.
function meter(share, colour) {
  const m = el("span", "gk-meter");
  const i = el("i");
  i.style.setProperty("--at", String(Math.max(0, Math.min(1, share || 0)) * 100));
  if (colour) i.style.setProperty("--m", colour);
  m.append(i);
  return m;
}

function barCell(share, colour) {
  const td = el("td", "an-bar");
  td.append(meter(share, colour));
  return td;
}

// A table's head: `key`, what a click sorts by; `by`, how it's sorted now.
function head(text, { key, by, left, title, className = "" } = {}) {
  const h = el("th", `${left ? "left" : ""} ${className}`.trim());
  if (title) h.title = title;
  if (!key) {
    h.textContent = text;
    return h;
  }
  h.dataset.key = key;
  const b = el("button", "", text);
  b.type = "button";
  b.dataset.key = key;
  h.append(b);
  h.setAttribute("aria-sort", by.key !== key ? "none" : by.dir > 0 ? "ascending" : "descending");
  return h;
}

// What a click on a head sorts by next: the other way round, or most first (a name: A first).
const sortNext = (by, key) => (by.key === key ? { key, dir: -by.dir } : { key, dir: key === "name" ? 1 : -1 });

// A click on one of a table's heads, with its key.
function onHead(id, act) {
  $(id).addEventListener("click", (e) => {
    const h = e.target.closest("th[data-key]");
    if (h) act(h.dataset.key);
  });
}

// A cell with a name, and its picture before it. `skill`: it has the skill's own tooltip.
// `title`: what it says (the name and more); `under`: a line under the name; `tag`: after it.
function whoCell(iconUrl, text, { skill, tag, title, under } = {}) {
  const td = el("td", "who");
  const box = el("div", "gk-with");
  if (iconUrl !== undefined) box.append(iconOrBlank(iconUrl, "", text));
  const word = cut(text, "", title);
  if (skill != null) {
    box.dataset.skill = skill;
    word.title = "";
  }
  if (under) {
    const two = el("div", "an-two-lines");
    two.append(word, cut(under, "gk-note"));
    box.append(two);
  } else box.append(word);
  if (tag) box.append(tag);
  if (title) td.title = title;
  td.append(box);
  return td;
}

// A move of a boss's the game data has no name for: that, and its number in the title.
const UNNAMED = "Unnamed";
const moveTitle = (named, id) => (named ? `${named}, skill ${id}` : `No name in the game data, skill ${id}`);

const playerCell = (id, classCode) => whoCell(classIconUrl(classCode !== undefined ? classCode : classOf(id)), name(id));

// Someone's class, from whichever of the fight's lists has them.
function classOf(id) {
  const v = data.view;
  const row = [v.players, v.healing, v.taken].map((l) => (l || []).find((p) => p.id === id)).find(Boolean);
  return row ? row.class_code : null;
}

// A row to pick: a click, or Enter on it (pagekit.js, the arrows too).
function pickRow(key, on, act) {
  const tr = el("tr", "gk-pick");
  tr.tabIndex = 0;
  tr.dataset.key = String(key);
  tr.setAttribute("aria-selected", String(on));
  tr.addEventListener("click", act);
  return tr;
}

// A table drawn anew, the keyboard's place in it kept.
function fill(id, heads, rows) {
  const table = $(id);
  GCKit.keep(table, () => {
    const top = el("thead");
    const line = el("tr");
    line.append(...heads);
    top.append(line);
    const body = el("tbody");
    body.append(...rows);
    table.replaceChildren(top, body);
  });
}

// What there is to say in place of what isn't there, with the one thing to do about it.
function sayEmpty(box, title, why, button) {
  box.replaceChildren(el("b", "", title));
  if (why) box.append(el("p", "", why));
  if (button) {
    const b = el("button", "gk-btn", button.text);
    b.type = "button";
    b.addEventListener("click", button.act);
    box.append(b);
  }
}

// Who's in the tab's chart: the first five, the player picked among them wherever they stand.
function charted(order) {
  const five = order.slice(0, MAX_SERIES);
  if (order.includes(selection.player) && !five.includes(selection.player)) five[five.length - 1] = selection.player;
  return five;
}

// Their colours, the same on a player's bars, in a chart's key and on its line, in every tab:
// the fight's first five have one each, and all others one between them, that's nobody's. Two
// of those in one chart are told apart by their dashes.
const REST = "var(--series-rest)";
const colourOf = (id) => {
  const i = data.view.players.findIndex((p) => p.id === id);
  return i >= 0 && i < MAX_SERIES ? `var(--series-${i + 1})` : REST;
};
const DASHES = [[], [7, 4], [2, 3], [12, 3], [7, 3, 2, 3]];
function looksOf(ids) {
  let others = 0;
  return new Map(ids.map((id) => [id, { colour: colourOf(id), dash: colourOf(id) === REST ? DASHES[others++ % DASHES.length] : [] }]));
}
// Under the chart's name: who's in it. (The one picked is in its key by name.)
const chartedText = (ids, order) => `5 s average${order.length <= ids.length ? "" : ids.every((id, i) => id === order[i]) ? ", top five" : ", top four and the one picked"}`;

function ordinal(n) {
  const tens = n % 100;
  return `${n}${tens >= 11 && tens <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- what's looked at, by whom, tabs

const isBoss = (v) => !!(v.target_boss || (v.target_id != null && data.bosses.includes(v.target_id)));
const whereText = () => (data.place ? [data.place.name, data.place.mode].filter(Boolean).join(", ") : "");

// When it ended: the hour, and the day if that's not today.
function endedText() {
  if (!data.ended_ms) return "";
  const at = new Date(data.ended_ms);
  const hour = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === new Date().toDateString()) return `ended ${hour}`;
  return `ended ${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${hour}`;
}

// What became of a boss: a kill, or how far it was brought. (A fight that only stopped, or
// one with no boss, has nothing to say.)
function endTag(v) {
  if (data.live || data.run || !isBoss(v)) return null;
  if (v.end === "kill") return el("span", "gk-tag ok", "Kill");
  if (v.end !== "wipe") return null;
  return el("span", "gk-tag bad", v.target_low_hp > 0 ? `Wipe at ${(v.target_low_hp * 100).toFixed(0)}%` : "Wipe");
}

function drawHeader() {
  const v = data.view;
  const run = data.run;
  const title = el("div", "gk-with an-name");
  const what = run ? (data.place ? data.place.name : "Dungeon run") : name(v.target_id) || v.target || "?";
  if (!run && isBoss(v)) {
    const crown = sign("crown", "small an-boss-sign");
    crown.title = "A boss";
    title.append(crown);
  }
  const h = el("h2", "gk-title", what);
  h.title = what;
  title.append(h);
  if (!run && v.target_count > 1) {
    const more = el("span", "gk-tag", `+${v.target_count - 1}`);
    more.title = `${plural(v.target_count - 1, "other target")} in it`;
    title.append(more);
  }
  const end = endTag(v);
  if (end) title.append(end);
  // A dungeon run: how many fights, and that they're the whole of it (or not).
  const fights = run ? (run.shown < run.fights ? `${run.shown} of ${run.fights} fights (older ones have no details)` : `the whole run, ${plural(run.fights, "fight")}`) : "";
  const where = run ? data.place && data.place.mode : whereText();
  const words = [where, fights, endedText()].filter(Boolean).join(", ");
  const note = el("p", "gk-note gk-cut an-where", words.charAt(0).toUpperCase() + words.slice(1));
  note.title = note.textContent;
  const facts = el("div", "gk-figs few an-sums");
  facts.append(
    fig(clock(v.duration_s * 1000), run ? "In fights" : "Length"),
    fig(fmt(v.total_damage), "Damage"),
    fig(fmt(v.total_dps ?? (v.duration_s ? v.total_damage / v.duration_s : 0)), "Party DPS"),
  );
  $("fight-label").replaceChildren(title, note, facts);
  $("live").hidden = !!run || !data.live;
}

// The fight's players, a cell each: the whole page is about the one picked. Made once for as
// long as they're the same ones in the same order, and then only written over: a click as the
// live fight is read again isn't lost.
let cells = new Map();
let cellsFor = "";
// Who was brought in sight, among whom.
let broughtIn = "";
function drawPlayers() {
  const box = $("players");
  const v = data.view;
  // (A healer who did no damage is one of them too.)
  const list = [...v.players, ...(v.healing || []).filter((h) => !v.players.some((p) => p.id === h.id))];
  const key = list.map((p) => p.id).join(" ");
  if (key !== cellsFor) {
    cellsFor = key;
    const at = box.scrollTop;
    GCKit.keep(box, () => {
      cells = new Map(list.map((p) => [p.id, makeCell(p)]));
      box.replaceChildren(...[...cells.values()].map((c) => c.button));
    });
    box.scrollTop = at;
  }
  const by = counted();
  const secs = by.durationMs / 1000;
  const all = damageOfAll(by);
  const top = by.order.length ? by.players.get(by.order[0]).damage : 1;
  for (const p of list) {
    const c = cells.get(p.id);
    const s = by.players.get(p.id);
    const on = p.id === selection.player;
    const url = classIconUrl(p.class_code) || "";
    if (c.url !== url) {
      c.url = url;
      c.icon.hidden = !url;
      c.icon.src = url;
    }
    c.word.textContent = p.name;
    // (A fight saved before it was kept, or someone the game never said it of: nothing.)
    const cp = p.combat_power ? `${fmt(p.combat_power)} cp` : "";
    // (The word apart: it goes where many stand side by side, analysis.css.)
    if (c.cp.textContent !== cp) c.cp.replaceChildren(...(cp ? [el("span", "", fmt(p.combat_power)), el("span", "an-cp-word", " cp")] : []));
    c.cp.hidden = !cp;
    c.button.title = cp ? `${p.name} · ${p.combat_power.toLocaleString("en-US")} combat power` : p.name;
    c.button.setAttribute("aria-checked", String(on));
    c.dps.textContent = s ? fmt(s.damage / secs) : "–";
    c.share.textContent = s ? pct(s.damage, all) : "no damage";
    c.bar.style.setProperty("--at", String(s ? (s.damage / top) * 100 : 0));
    c.bar.style.setProperty("--m", colourOf(p.id));
  }
  // With many of them the one picked may be under the box's edge. (Once, as they're picked or
  // others come: whoever looks further down after that is left there.)
  const picked = cells.get(selection.player);
  const seen = `${selection.player} of ${[...cells.keys()].sort((a, b) => a - b).join(" ")}`;
  if (picked && seen !== broughtIn) {
    broughtIn = seen;
    GCKit.show(box, picked.button);
  }
}

function makeCell(p) {
  const button = el("button", "gk-cell");
  button.type = "button";
  button.dataset.key = String(p.id);
  button.setAttribute("role", "radio");
  const who = el("span", "gk-with an-cell-name");
  const icon = el("img", "gk-face");
  icon.alt = "";
  icon.hidden = true;
  const word = el("span", "gk-cut");
  // Their combat power, when the game said it: beside the name, as on the meter.
  const cp = el("span", "an-cp");
  who.append(icon, word, cp);
  const nums = el("span", "nums");
  const [dps, share] = [el("b"), el("span")];
  nums.append(dps, share);
  const line = meter(0);
  button.append(who, nums, line);
  button.addEventListener("click", () => {
    if (tab === "deaths") deathOf(p.id);
    selectPlayer(p.id);
  });
  return { button, icon, word, cp, dps, share, bar: line.querySelector("i"), url: "" };
}

const damageOfAll = (by = derived) => [...by.players.values()].reduce((a, s) => a + s.damage, 0);

// One target or all of them, for the tabs that count what was done to one. (What it lists is
// only written over while the same ones are in the fight: the list may be open.)
const TARGETED = ["overview", "skills", "crits", "rotation", "buffs", "taken"];
let targetIds = [];
let targetWords = [];
function drawTargets() {
  const box = $("targets");
  const done = new Map();
  for (const h of data.hits) done.set(h.target, (done.get(h.target) || 0) + h.damage);
  const ids = [...done.keys()].sort((a, b) => done.get(b) - done.get(a)).slice(0, 8);
  // (The one picked stays on it, however little was done to it.)
  if (target != null && !ids.includes(target)) ids.push(target);
  box.hidden = done.size < 2 || !TARGETED.includes(tab);
  if (ids.join() !== targetIds.join() || !targetWords.length) {
    targetIds = ids;
    targetWords = [el("option", "", "All targets"), ...ids.map(() => el("option"))];
    targetWords.forEach((o, i) => (o.value = String(i)));
    box.replaceChildren(...targetWords);
  }
  ids.forEach((id, i) => {
    const words = `${name(id)}, ${fmt(done.get(id) || 0)}`;
    if (targetWords[i + 1].textContent !== words) targetWords[i + 1].textContent = words;
  });
  box.value = String(target == null ? 0 : targetIds.indexOf(target) + 1);
}
$("targets").addEventListener("change", () => setTarget(targetIds[Number($("targets").value) - 1] ?? null));

let deathsSaid = -1;
function drawTabs() {
  for (const b of document.querySelectorAll("#tabs [data-tab]")) {
    b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  }
  const deaths = ((data && data.view.deaths) || []).length;
  if (deaths !== deathsSaid) {
    deathsSaid = deaths;
    $("deaths-tab").replaceChildren(el("span", "", "Deaths"), ...(deaths ? [el("span", "gk-count", String(deaths))] : []));
  }
  const casts = (data && data.view.boss_casts) || [];
  // Shown for the boss's casts, or for how it held up against you (holdup.js).
  const bossTab = casts.length > 0 || heldUpRows().length > 0;
  $("boss-tab").hidden = !bossTab;
  // (Only once the fight is there to say so: the tab may be one the page came back to.)
  if (tab === "boss" && data && !bossTab) tab = "overview";
  for (const s of document.querySelectorAll(".tab")) s.hidden = !data || s.id !== `tab-${tab}`;
}

// ---------------------------------------------------------------- overview

function drawTiles() {
  const box = $("tiles");
  const p = selectedPlayer();
  if (!p) {
    box.replaceChildren(fig("–", `DPS of ${name(selection.player)}`, target == null ? "no damage" : "none to this target", { lead: true }));
    return;
  }
  const secs = derived.durationMs / 1000;
  const place = derived.order.indexOf(selection.player) + 1;
  box.replaceChildren(
    // (The word first: a long name is what's cut.)
    fig(fmt(p.damage / secs), `DPS of ${name(selection.player)}`, `${ordinal(place)} of ${derived.order.length}`, { lead: true, title: `Over ${clock(derived.durationMs)}` }),
    fig(fmt(p.damage), "Damage", `${pct(p.damage, damageOfAll())} of all`),
    fig(pct(p.crit, p.hits), "Crit", plural(p.crit, "hit")),
    fig(pct(p.back, p.hits), "Back attack", `front ${pct(p.front, p.hits)}`),
    fig(pct(p.perfect, p.hits), "Perfect", `double ${pct(p.double, p.hits)}`),
    fig(fmt(p.max), "Max hit", `min ${fmt(p.min === Infinity ? 0 : p.min)}`),
    fig(String(p.casts), "Casts", `${(p.casts / (secs / 60)).toFixed(1)} a min`),
    fig(String(p.multiHits), "Hits", `multi ${pct(p.multi, p.hits)}`, { title: `${p.hits} events` }),
  );
}

function setupCanvas(canvas, height) {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.parentElement.clientWidth;
  canvas.style.height = `${height}px`;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function niceStep(max, ticks) {
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * mag) return m * mag;
  return 10 * mag;
}

function timeStep(spanMs, px) {
  const want = spanMs / Math.max(2, px / 90);
  for (const s of [1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000]) if (s >= want) return s;
  return 600000;
}

const fontPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 13;
const canvasFont = (scale = 0.82) => `${Math.round(fontPx() * scale)}px ${css("--mono")}`;
// (For names. Figures are in the one above.)
const wordFont = (scale = 0.88) => `${Math.round(fontPx() * scale)}px ${css("--sans")}`;

// Per-second damage for the top players, as a 5 s trailing average.
function dpsSeries() {
  return perSecondSeries(derived.hits, charted(derived.order), (h) => h.player);
}

// Per-second amounts for each of `ids` (who an event belongs to: `keyOf`), as a 5 s
// trailing average, in their colours.
function perSecondSeries(events, ids, keyOf) {
  const looks = looksOf(ids);
  const seconds = Math.max(1, Math.ceil(derived.endMs / 1000) + 1);
  return ids.map((id) => {
    const perSec = new Float64Array(seconds);
    for (const h of events) if (keyOf(h) === id) perSec[Math.min(seconds - 1, Math.floor(h.t / 1000))] += h.damage;
    const dps = new Float64Array(seconds);
    let sum = 0;
    for (let s = 0; s < seconds; s++) {
      sum += perSec[s];
      if (s >= SMOOTH_S) sum -= perSec[s - SMOOTH_S];
      dps[s] = sum / Math.min(SMOOTH_S, s + 1);
    }
    const { colour, dash } = looks.get(id);
    return { id, colour: css(colour.slice(4, -1)), dash, dps };
  });
}

let dpsHover = null;

function drawDpsChart() {
  $("dps-note").textContent = chartedText(charted(derived.order), derived.order);
  drawSeriesChart($("dps-chart"), $("dps-legend"), dpsSeries(), { hover: dpsHover, hp: derived.hp });
}

// A chart's key: a line in each one's colour (and dashes), and the name, a button that picks.
function drawKey(box, series, picked) {
  GCKit.keep(box, () =>
    box.replaceChildren(
      ...series.map((s) => {
        const key = el("button");
        const line = el("i");
        line.style.setProperty("--m", s.colour);
        if (s.dash.length) {
          line.style.setProperty("--on", `${Math.min(5, s.dash[0])}px`);
          line.style.setProperty("--off", "2px");
        }
        key.type = "button";
        key.dataset.key = String(s.id);
        key.title = name(s.id);
        key.setAttribute("aria-pressed", String(s === picked));
        key.append(line, el("span", "gk-cut", name(s.id)));
        key.addEventListener("click", () => selectPlayer(s.id));
        return key;
      }),
    ),
  );
}

// A per-second line chart (one line per series, `whose` over the others and with the area under
// it) with a crosshair tooltip at `hover` (x in the canvas), and the target's HP in a strip
// underneath when given. A click on a line or its key picks that player.
const chartLayouts = new WeakMap();
function drawSeriesChart(box, legendBox, series, { hover, hp = null, whose = selection.player }) {
  const picked = series.find((s) => s.id === whose);
  // (The key first: a second line of it takes from the chart's height.)
  drawKey(legendBox, series, picked);
  const canvas = box.querySelector("canvas");
  const { ctx, width, height } = setupCanvas(canvas, box.clientHeight || 200);
  ctx.clearRect(0, 0, width, height);
  const left = 4.5 * fontPx();
  // The target's HP gets its own strip under the plot: same time axis, its own 0-100%.
  const strip = hp ? HP_STRIP_H : 0;
  const bottom = height - AXIS_H - strip;
  const right = width - 8;
  const top = 8;
  let max = 1;
  for (const s of series) for (const v of s.dps) max = Math.max(max, v);
  // Whole-number steps: a small maximum would otherwise label its gridlines 0, 0, 1, 1.
  const step = Math.max(1, niceStep(max, 4));
  max = Math.ceil(max / step) * step;
  const seconds = series.length ? series[0].dps.length : 1;
  const x = (s) => left + ((right - left) * s) / Math.max(1, seconds - 1);
  const y = (v) => bottom - ((bottom - top) * v) / max;

  // Recessive grid and axes.
  ctx.font = canvasFont();
  ctx.fillStyle = css("--t3");
  ctx.strokeStyle = css("--rule");
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let v = 0; v <= max; v += step) {
    ctx.beginPath();
    ctx.moveTo(left, Math.round(y(v)) + 0.5);
    ctx.lineTo(right, Math.round(y(v)) + 0.5);
    ctx.stroke();
    ctx.fillText(fmtAxis(v), left - 6, y(v));
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const tstep = timeStep(seconds * 1000, right - left) / 1000;
  for (let s = 0; s < seconds; s += tstep) {
    // The last label sits inside the plot rather than off its edge.
    const near = x(s) > right - 2 * fontPx();
    ctx.textAlign = near ? "right" : "center";
    ctx.fillText(clock(s * 1000), near ? right : x(s), bottom + strip + 6);
  }

  drawFightStarts(ctx, (t) => x(t / 1000), top, bottom + strip);
  drawEnrageMark(ctx, (t) => x(t / 1000), top, bottom + strip, (seconds - 1) * 1000);

  if (hp) {
    const sTop = bottom + 5;
    const sBottom = bottom + strip;
    const sy = (f) => sBottom - (sBottom - sTop) * f;
    ctx.strokeStyle = css("--line-faint");
    ctx.strokeRect(left + 0.5, Math.round(sTop) + 0.5, right - left - 1, sBottom - sTop);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillStyle = css("--faint");
    ctx.fillText("HP", left - 6, (sTop + sBottom) / 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, sTop, right - left, sBottom - sTop);
    ctx.clip();
    drawHpArea(ctx, hp, (t) => x(t / 1000), sy, derived.endMs, 0.28, css("--faint"));
    ctx.restore();
  }

  chartLayouts.set(box, { series, x, y, left, right, top, bottom, seconds });
  for (const s of [...series.filter((s) => s !== picked), ...(picked ? [picked] : [])]) {
    ctx.strokeStyle = s.colour;
    ctx.lineWidth = s === picked ? 2 : 1.25;
    ctx.lineJoin = "round";
    ctx.beginPath();
    s.dps.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
    ctx.setLineDash(s.dash);
    ctx.stroke();
    ctx.setLineDash([]);
    if (s !== picked) continue;
    ctx.lineTo(x(s.dps.length - 1), bottom);
    ctx.lineTo(x(0), bottom);
    ctx.fillStyle = s.colour;
    ctx.globalAlpha = 0.16;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Crosshair and tooltip.
  const tip = box.querySelector(".tooltip");
  if (hover != null && series.length) {
    const s = Math.max(0, Math.min(seconds - 1, Math.round(((hover - left) / (right - left)) * (seconds - 1))));
    ctx.strokeStyle = css("--muted");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x(s)) + 0.5, top);
    ctx.lineTo(Math.round(x(s)) + 0.5, bottom + strip);
    ctx.stroke();
    tip.replaceChildren(el("div", "gk-tip-head", clock(s * 1000)));
    const rows = series.map((ser) => ({ ser, v: ser.dps[s] })).sort((a, b) => b.v - a.v);
    for (const { ser, v } of rows) {
      ctx.fillStyle = ser.colour;
      ctx.strokeStyle = css("--ink");
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x(s), y(v), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const dot = el("i");
      dot.style.setProperty("--m", ser.colour);
      tip.append(tipRow(name(ser.id), `${fmt(v)}/s`, "", dot));
    }
    if (hp) hpTooltipRow(tip, hp, s * 1000);
    tip.hidden = false;
    placeTooltip(tip, box, x(s), top + 10);
  } else {
    tip.hidden = true;
  }
}

// The series whose line passes within a few pixels of (mx, my) on a chart, or null.
function lineAt(box, mx, my) {
  const L = chartLayouts.get(box);
  if (!L || !L.series.length || mx < L.left || mx > L.right || my < L.top || my > L.bottom) return null;
  const s = Math.max(0, Math.min(L.seconds - 1, Math.round(((mx - L.left) / (L.right - L.left)) * (L.seconds - 1))));
  let best = null;
  let bestD = 10;
  for (const ser of L.series) {
    const d = Math.abs(L.y(ser.dps[s]) - my);
    if (d < bestD) {
      bestD = d;
      best = ser;
    }
  }
  return best;
}

// A chart's tooltip at (x, y) in its box, beside the pointer; over the mark (`above`) where
// what's under it is out of the panel's sight.
function placeTooltip(tip, box, x, y, above = null) {
  const w = tip.offsetWidth;
  const left = x + 14 + w > box.clientWidth ? x - 14 - w : x + 14;
  tip.style.left = `${Math.max(0, left)}px`;
  if (above != null) {
    const top = box.getBoundingClientRect().top;
    const sight = $("scroll").getBoundingClientRect();
    const h = tip.offsetHeight;
    if (top + y + h > sight.bottom - 4) y = Math.max(sight.top + 4 - top, above - h);
  }
  tip.style.top = `${y}px`;
}

// The players, as they're sorted; the best of each column bold.
let playerSort = { key: "damage", dir: -1 };
const PLAYER_COLUMNS = [
  ["Damage", "damage", (s) => s.damage, (s) => fmt(s.damage)],
  ["Share", "share", (s) => s.damage, (s, all) => pct(s.damage, all)],
  ["Casts", "casts", (s) => s.casts, (s) => String(s.casts)],
  ["Crit", "crit", (s) => s.crit / s.hits, (s) => pct(s.crit, s.hits)],
  ["Back", "back", (s) => s.back / s.hits, (s) => pct(s.back, s.hits)],
  ["Front", "front", (s) => s.front / s.hits, (s) => pct(s.front, s.hits)],
  ["Perfect", "perfect", (s) => s.perfect / s.hits, (s) => pct(s.perfect, s.hits)],
  ["Double", "double", (s) => s.double / s.hits, (s) => pct(s.double, s.hits)],
  ["Max hit", "max", (s) => s.max, (s) => fmt(s.max)],
];

// The inspect page's eye for someone in the fight, at their row's end. Greyed, with why in its
// title, where they can't be looked up (it can still be gone to by the keys, to hear why).
function eyeCell(id) {
  const p = data.view.players.find((r) => r.id === id) || {};
  const who = p.name || name(id);
  // (Not a name: what stands for one the game never said, as "#12".)
  const nameless = /[#\s]/.test(who);
  const why = data.inspect_lookups === false ? "character lookups are off (Settings, General)" : nameless ? "the game never said their name" : !p.server ? "their server isn't known. Fights saved before it was kept don't have it" : "";
  const eye = el("button", "gk-btn square row an-eye");
  eye.type = "button";
  eye.dataset.key = `eye:${id}`;
  eye.setAttribute("aria-label", why ? `Can't inspect ${who}: ${why}` : `Inspect ${who}`);
  eye.title = why ? `Can't inspect ${who}: ${why}` : `Inspect ${who}: looks them up in the official character index. Ctrl+click: in a new window`;
  eye.append(sign("eye"));
  // (What the fight says of them goes along: the inspect page shows it at once.)
  const hint = { class: p.class_name || null, level: null, gear_score: null, combat_power: p.combat_power || null, legion: null };
  if (why) eye.setAttribute("aria-disabled", "true");
  else {
    // (eager.js: looked up as the pointer rests on the eye, ahead of the click; and Ctrl+click.)
    eye.dataset.look = who;
    eye.dataset.lookServer = String(p.server);
    eye.dataset.lookHint = JSON.stringify(hint);
  }
  eye.addEventListener("click", (e) => {
    // (The row under it isn't picked.)
    e.stopPropagation();
    if (!why) invoke("open_inspect", { name: who, server: p.server, hint }).catch(() => {});
  });
  const td = el("td", "an-c-eye");
  td.append(eye);
  return td;
}

function drawPlayersTable() {
  const secs = derived.durationMs / 1000;
  const all = damageOfAll();
  const rows = derived.order.map((id, i) => ({ id, place: i + 1, s: derived.players.get(id) }));
  const top = rows.length ? rows[0].s.damage : 1;
  const best = PLAYER_COLUMNS.map(([, , of]) => (rows.length > 1 ? Math.max(...rows.map((r) => of(r.s))) : Infinity));
  const by = playerSort;
  const col = PLAYER_COLUMNS.find((c) => c[1] === by.key);
  const eyes = head("", { className: "an-c-eye" });
  eyes.setAttribute("aria-label", "Inspect");
  rows.sort((a, b) => by.dir * (by.key === "name" ? name(a.id).localeCompare(name(b.id)) : col[2](a.s) - col[2](b.s)) || a.place - b.place);
  fill(
    "players-table",
    [
      head("#", { left: true, title: "Place by damage" }),
      head("Player", { key: "name", by, left: true }),
      // (By damage, which is the same order.)
      head("DPS", { key: "damage", by }),
      head("", { className: "an-bar" }),
      ...PLAYER_COLUMNS.map(([text, key]) => (key === "damage" || key === "share" ? head(text) : head(text, { key, by }))),
      eyes,
    ],
    rows.map(({ id, place, s }) => {
      const tr = pickRow(id, id === selection.player, () => selectPlayer(id));
      tr.append(
        el("td", "left", String(place)),
        playerCell(id),
        el("td", "main", fmt(s.damage / secs)),
        barCell(s.damage / top, colourOf(id)),
        ...PLAYER_COLUMNS.map(([, , of, say], i) => el("td", of(s) > 0 && of(s) === best[i] ? "best" : "", say(s, all))),
        eyeCell(id),
      );
      return tr;
    }),
  );
}
onHead("players-table", (key) => {
  playerSort = sortNext(playerSort, key);
  drawPlayersTable();
});

// What the one picked did most of it with: under the players, where a wide window has the room.
const BEST_SKILLS = 5;
function drawBestSkills() {
  const p = selectedPlayer();
  $("best-box").hidden = !p;
  if (!p) return;
  sayWhose("best-whose", name(selection.player));
  const best = [...p.skills].sort((a, b) => b[1].damage - a[1].damage).slice(0, BEST_SKILLS);
  fill(
    "best-skills",
    [head("Skill", { left: true }), head("Damage"), head("", { className: "an-bar" }), ...["share", "casts", "crit", "avg", "max"].map((k) => head(SKILL_COLUMNS[k][0], { title: SKILL_COLUMNS[k][3] }))],
    best.map(([id, s]) => {
      const tr = el("tr");
      tr.append(
        whoCell(skillIconUrl(id), skillName(id), { skill: s.shown, tag: reflectedTag(id) }),
        el("td", "main", fmt(s.damage)),
        barCell(s.damage / best[0][1].damage, colourOf(selection.player)),
        ...["share", "casts", "crit", "avg", "max"].map((k) => el("td", "", SKILL_COLUMNS[k][2](s, p))),
      );
      return tr;
    }),
  );
}

// ---------------------------------------------------------------- skills

// Its columns, in the three sets there are: head, what it's sorted by, its value, how it's said.
const SKILL_COLUMNS = {
  damage: ["Damage", (s) => s.damage, (s) => fmt(s.damage)],
  share: ["Share", (s, p) => s.damage / p.damage, (s, p) => pct(s.damage, p.damage)],
  casts: ["Casts", (s) => s.casts, (s) => String(s.casts)],
  multi: ["Multi", (s) => s.multi / s.hits, (s) => pct(s.multi, s.hits), "Hits that struck more than once"],
  crit: ["Crit", (s) => s.crit / s.hits, (s) => pct(s.crit, s.hits)],
  hits: ["Hits", (s) => s.hits, (s) => String(s.hits)],
  min: ["Min", (s) => s.min, (s) => fmt(s.min === Infinity ? 0 : s.min), "Its smallest hit"],
  max: ["Max", (s) => s.max, (s) => fmt(s.max), "Its biggest hit"],
  avg: ["Average", (s) => s.damage / s.hits, (s) => fmt(s.damage / s.hits), "Damage a hit"],
  double: ["Double", (s) => s.double / s.hits, (s) => pct(s.double, s.hits)],
  perfect: ["Perfect", (s) => s.perfect / s.hits, (s) => pct(s.perfect, s.hits)],
  back: ["Back", (s) => s.back / s.hits, (s) => pct(s.back, s.hits), "Hits from behind"],
  front: ["Front", (s) => s.front / s.hits, (s) => pct(s.front, s.hits), "Hits from the front"],
  acc: ["Landed", (s) => (s.missed == null ? Infinity : s.hits / (s.hits + s.missed)), (s) => accuracy(s), "Accuracy: hits that landed of those that could. Not known for one target alone"],
  gap: ["Gap", (s) => castGap(s) ?? Infinity, (s) => gap(castGap(s)), "Average time between casts"],
  parried: ["Parried", (s) => (data.hold ? (s.parried || 0) / s.hits : -1), (s) => (data.hold ? pct(s.parried || 0, s.hits) : "–"), "Hits the target parried"],
};
const SKILL_SETS = {
  main: ["damage", "share", "casts", "crit", "avg", "max", "gap"],
  hits: ["damage", "hits", "multi", "double", "perfect", "min", "back", "front", "acc", "parried"],
  all: Object.keys(SKILL_COLUMNS),
};
// The set picked, for this run of the app. None yet: all of them where they fit.
const COLUMNS_KEY = "analysis-skill-columns";
const ALL_FIT = 80; // the table's width in letters' heights
let columnsPicked = null;
try {
  columnsPicked = sessionStorage.getItem(COLUMNS_KEY);
} catch {
  // Not remembered, then.
}
const skillSet = () => (SKILL_SETS[columnsPicked] ? columnsPicked : $("scroll").clientWidth / fontPx() >= ALL_FIT ? "all" : "main");

// Hits that landed of those that could: "–" with a target picked (misses aren't per target).
const accuracy = (s) => (s.missed == null ? "–" : pct(s.hits, s.hits + s.missed));

function castGap(s) {
  const t = s.castTimes;
  if (t.length < 2) return null;
  return (t[t.length - 1] - t[0]) / (t.length - 1);
}

// How they're sorted: as asked, while that column is among those shown; else by damage.
const MOST_FIRST = { key: "damage", dir: -1 };
const sortedBy = (by, keys) => (by.key === "name" || keys.includes(by.key) ? by : MOST_FIRST);

function drawSkills() {
  const p = selectedPlayer();
  const set = skillSet();
  GCKit.pick($("skill-columns"), set);
  $("skills-legend").textContent = name(selection.player);
  const table = $("skills-table");
  table.className = `gk-table an-t-skills${set === "all" ? " all gk-stay" : ""}`;
  if (!p) {
    $("skills-summary").replaceChildren(el("span", "gk-note", target == null ? "Did no damage in this fight" : "Did no damage to this target"));
    table.replaceChildren();
    return;
  }
  const secs = derived.durationMs / 1000;
  $("skills-summary").replaceChildren(
    ...[
      [fmt(p.damage / secs), "DPS"],
      [fmt(p.damage), "damage"],
      [String(p.casts), p.casts === 1 ? "cast" : "casts"],
      [String(p.multiHits), p.multiHits === 1 ? "hit" : "hits"],
      [pct(p.crit, p.hits), "crit"],
      ...(p.missed == null ? [] : [[accuracy(p), "landed"]]),
    ].map(([n, word]) => {
      const s = el("span");
      s.append(el("b", "gk-n", n), document.createTextNode(` ${word}`));
      return s;
    }),
  );
  const keys = SKILL_SETS[set];
  const by = sortedBy(sort, keys);
  const col = SKILL_COLUMNS[by.key];
  const rows = [...p.skills.entries()].map(([id, s]) => ({ id, s }));
  rows.sort((a, b) => {
    if (by.key === "name") return by.dir * skillName(a.id).localeCompare(skillName(b.id));
    return by.dir * (col[1](a.s, p) - col[1](b.s, p)) || b.s.damage - a.s.damage;
  });
  const top = Math.max(...rows.map((r) => r.s.damage), 1);
  const bar = set === "main";
  fill(
    "skills-table",
    [
      head("Skill", { key: "name", by, left: true }),
      head("Spec", { left: true, title: "The specialties chosen, by their place in the skill's list" }),
      ...keys.flatMap((k) => {
        const h = head(SKILL_COLUMNS[k][0], { key: k, by, title: SKILL_COLUMNS[k][3] });
        return k === "damage" && bar ? [h, head("", { className: "an-bar" })] : [h];
      }),
    ],
    rows.map(({ id, s }) => {
      const tr = el("tr");
      // The skill's name and icon; its specialties (and tooltip) as its own casts show them.
      const spec = el("td", "left", specText(s.shown).replaceAll(" · ", " "));
      spec.dataset.skill = s.shown;
      tr.append(
        whoCell(skillIconUrl(id), skillName(id), { skill: s.shown, tag: reflectedTag(id) }),
        spec,
        ...keys.flatMap((k) => {
          const td = el("td", k === "damage" ? "main" : "", SKILL_COLUMNS[k][2](s, p));
          return k === "damage" && bar ? [td, barCell(s.damage / top, colourOf(selection.player))] : [td];
        }),
      );
      return tr;
    }),
  );
}
onHead("skills-table", (key) => {
  sort = sortNext(sortedBy(sort, SKILL_SETS[skillSet()]), key);
  drawSkills();
});
$("skill-columns").addEventListener("click", (e) => {
  const b = e.target.closest("[data-value]");
  if (!b) return;
  columnsPicked = b.dataset.value;
  try {
    sessionStorage.setItem(COLUMNS_KEY, columnsPicked);
  } catch {
    // Not remembered, then.
  }
  drawSkills();
});

// ---------------------------------------------------------------- crits

// The crits tab's figures (crits.js), worked out again only when the hits or the target
// filter change.
let critsOf = null;
let critsFor = null;
let critSort = MOST_FIRST;

// Which columns its two tables have: picked, for this run of the app, or else all where they
// fit. (`more`: in every column, but the party's own go where the two stand side by side.)
const CRIT_KEY = "analysis-crit-columns";
const CRITS_FIT = 64; // as ALL_FIT
let critsPicked = null;
try {
  critsPicked = sessionStorage.getItem(CRIT_KEY);
} catch {
  // Not remembered, then.
}
const critSet = () => (["main", "all"].includes(critsPicked) ? critsPicked : $("scroll").clientWidth / fontPx() >= CRITS_FIT ? "all" : "main");
$("crit-columns").addEventListener("click", (e) => {
  const b = e.target.closest("[data-value]");
  if (!b) return;
  critsPicked = b.dataset.value;
  try {
    sessionStorage.setItem(CRIT_KEY, critsPicked);
  } catch {
    // Not remembered, then.
  }
  drawCrits();
});

function critStats() {
  if (critsFor !== derived) {
    critsOf = Crits.analyse(derived.hits, groupOf);
    critsFor = derived;
  }
  return critsOf;
}

const meanHit = (sum, n) => (n ? fmt(sum / n) : "–");
const multText = (m) => (m ? `×${m.value.toFixed(2)}` : "–");

// What a rate's range says, for its tooltip: hits close together crit together, so the
// range is worth fewer rolls than there were hits (crits.js).
function rangeText(interval, digits, hits) {
  const lo = (interval.lo * 100).toFixed(digits);
  const hi = (interval.hi * 100).toFixed(digits);
  const rolls = Math.max(1, Math.round(interval.hits));
  if (rolls >= hits) return `likely between ${lo}% and ${hi}%`;
  return `likely between ${lo}% and ${hi}% · hits close together tend to crit together, so this counts them as about ${plural(rolls, "roll")}`;
}

// A rate, and the range it's likely in as a thin bar beside it (0 to 100%, the rate a mark
// on it); quiet when the hits are too few to say much.
function rateCell(k, n, interval, thin, title) {
  const td = el("td", thin ? "an-thin" : "");
  const box = el("span", "an-rate");
  box.append(el("span", "", pct(k, n)));
  const range = el("i", "an-range");
  if (interval) {
    range.style.setProperty("--lo", String(interval.lo * 100));
    range.style.setProperty("--hi", String(interval.hi * 100));
    range.style.setProperty("--at", String((k / n) * 100));
    td.title = title || `${k} of ${n} hits · ${rangeText(interval, 0, n)}`;
  } else {
    range.className = "an-range none";
  }
  box.append(range);
  td.append(box);
  return td;
}

// Why a multiplier is a dash: too few hits, or hits too small to show what a crit adds.
const SMALL_WHY = `its plain hits are too small (under ${Crits.SMALL_HIT} damage) to show what a crit adds`;

function multCell(m, why) {
  const td = el("td", "", multText(m));
  if (m && m.groups != null) {
    td.title = m.groups > 1
      ? `median of ${m.groups} skills and hit counts (by damage) · lowest ×${m.min.toFixed(2)}, highest ×${m.max.toFixed(2)}`
      : "from one skill and hit count";
  } else if (m) {
    td.title = `from ${m.crits} crits and ${m.nonCrits} plain hits`;
  } else {
    td.title = why;
  }
  return td;
}

// The party's columns: head, its place in the sheet, a cell, what the head says; in Main or not.
const PARTY_CRITS = [
  ["Hits", "n", (c) => el("td", "", String(c.direct)), "Direct hits (ticks and reflected damage left out)", true],
  ["Crit", "rate", (c) => rateCell(c.crits, c.direct, c.interval, false), "Crit rate, and the range it's likely in", true],
  ["Plain hit", "", (c) => el("td", "", meanHit(c.nonCritDamage, c.nonCrits)), "Average damage of a hit that didn't crit", true],
  ["Crit hit", "", (c) => el("td", "", meanHit(c.critDamage, c.crits)), "Average damage of a crit", true],
  ["Multiplier", "long", (c) => multCell(c.mult, c.small ? SMALL_WHY : `needs ${Crits.MIN_GROUP} crits and ${Crits.MIN_GROUP} plain hits of one skill`), "A crit against a plain hit of the same skill and hit count, double strikes left out", true],
  ["Crit share", "long", (c) => el("td", "", pct(c.critDamage, c.damage)), "Share of the damage done by crits", true],
  ["From crits", "long", (c) => el("td", "", c.added == null ? "–" : pct(c.added, c.damage)), "Damage the crits added over plain hits", true],
  ["Double", "", (c) => el("td", "", pct(c.doubles, c.direct))],
  ["Doubles add", "add", (c) => el("td", "", pct(c.doubleAdded, c.damage)), "Damage double strikes added (half of theirs)"],
  ["Perfect", "more", (c) => el("td", "more", pct(c.perfects, c.direct))],
  ["Back", "more", (c) => el("td", "more", pct(c.back, c.direct))],
  ["Front", "more", (c) => el("td", "more", pct(c.front, c.direct))],
];

function drawCritPlayers(stats) {
  const all = critSet() === "all";
  const columns = PARTY_CRITS.filter((c) => all || c[4]);
  const rows = [];
  for (const id of derived.order) {
    const c = stats.get(id);
    if (!c || !c.direct) continue;
    const tr = pickRow(id, id === selection.player, () => selectPlayer(id));
    tr.append(playerCell(id), ...columns.map(([, , cell]) => cell(c)));
    rows.push(tr);
  }
  $("crits-players").className = `gk-table an-t-critters${all ? " all gk-stay" : ""}`;
  fill("crits-players", [head("Player", { left: true }), ...columns.map(([text, className, , title]) => head(text, { className, title }))], rows);
}

// Your skills' columns: head, its key, what it's sorted by, what the head says, its place in the
// sheet, a cell; in Main or not.
const CRIT_COLUMNS = [
  ["Damage", "damage", (s) => s.damage, "", "long", (s) => el("td", "main", fmt(s.damage)), true],
  ["Hits", "hits", (s) => s.direct, "", "n", (s) => el("td", "", String(s.direct)), true],
  ["Crit", "crit", (s) => s.rate, "Crit rate, and the range it's likely in", "rate", (s) => rateCell(s.crits, s.direct, s.interval, s.direct < Crits.MIN_SKILL), true],
  ["Plain hit", "plain", (s) => (s.nonCrits ? s.nonCritDamage / s.nonCrits : -1), "Average damage of a hit that didn't crit", "", (s) => el("td", "", meanHit(s.nonCritDamage, s.nonCrits)), true],
  ["Crit hit", "avgcrit", (s) => (s.crits ? s.critDamage / s.crits : -1), "Average damage of a crit", "", (s) => el("td", "", meanHit(s.critDamage, s.crits)), true],
  ["Multiplier", "mult", (s) => (s.mult ? s.mult.value : -1), "A crit against a plain hit of the same hit count", "long", (s) => multCell(s.mult, s.small ? SMALL_WHY : `needs ${Crits.MIN_SKILL} crits and ${Crits.MIN_SKILL} plain hits`), true],
  ["Max plain", "maxplain", (s) => s.maxNonCrit, "", "long", (s) => el("td", "", s.nonCrits ? fmt(s.maxNonCrit) : "–")],
  ["Max crit", "maxcrit", (s) => s.maxCrit, "", "", (s) => el("td", "", s.crits ? fmt(s.maxCrit) : "–")],
  ["Crit share", "share", (s) => s.critDamage / s.damage, "Share of its damage done by crits", "long", (s) => el("td", "", pct(s.critDamage, s.damage)), true],
  ["Double", "double", (s) => s.doubles / s.direct, "", "", (s) => el("td", "", pct(s.doubles, s.direct))],
  ["Perfect", "perfect", (s) => s.perfects / s.direct, "", "last", (s) => el("td", "", pct(s.perfects, s.direct))],
];
const critColumns = () => CRIT_COLUMNS.filter((c) => critSet() === "all" || c[6]);

function drawCritSkills(stats) {
  sayWhose("crits-whose", name(selection.player));
  const c = stats.get(selection.player);
  const p = derived.players.get(selection.player);
  if (!c || !c.direct || !p) {
    $("crits-summary").replaceChildren(fig("–", "Crit", "no direct hits"));
    $("crits-skills").replaceChildren();
    return;
  }
  const out = [c.ticks ? plural(c.ticks, "tick") : "", c.reflected ? `${c.reflected} reflected` : ""].filter(Boolean);
  const [lo, hi] = c.interval ? [c.interval.lo, c.interval.hi].map((x) => Math.round(x * 100)) : [];
  $("crits-summary").replaceChildren(
    fig(pct(c.crits, c.direct), "Crit", c.interval ? `likely ${lo} to ${hi}%` : "", { title: c.interval ? rangeText(c.interval, 1, c.direct) : "" }),
    fig(multText(c.mult), "Multiplier", c.mult && c.mult.groups > 1 ? `×${c.mult.min.toFixed(2)} to ×${c.mult.max.toFixed(2)}` : "", { title: "A crit against a plain hit of the same skill and hit count" }),
    fig(pct(c.critDamage, c.damage), "Crit share", "of the damage"),
    fig(c.added == null ? "–" : pct(c.added, c.damage), "From crits", c.added == null ? "" : `about ${c.added < 0 ? "-" : ""}${fmt(Math.abs(c.added))}`, { title: "Damage the crits added over plain hits" }),
    fig(pct(c.doubleAdded, c.damage), "From doubles", `about ${fmt(c.doubleAdded)}`, { title: "Damage double strikes added" }),
    fig(String(c.direct), "Direct hits", out.length ? `${out.join(", ")} left out` : "none left out"),
  );

  // Rows with direct hits: a DoT's ticks and reflected damage never crit.
  const rows = [...c.skills.entries()].filter(([, s]) => s.direct).map(([id, s]) => ({ id, s }));
  const columns = critColumns();
  const by = sortedBy(critSort, columns.map((x) => x[1]));
  const col = columns.find((x) => x[1] === by.key);
  rows.sort((a, b) => {
    if (by.key === "name") return by.dir * skillName(a.id).localeCompare(skillName(b.id));
    return by.dir * (col[2](a.s) - col[2](b.s)) || b.s.damage - a.s.damage;
  });
  $("crits-skills").className = `gk-table an-t-crits${critSet() === "all" ? " all gk-stay" : ""}`;
  fill(
    "crits-skills",
    [head("Skill", { key: "name", by, left: true }), ...columns.map(([text, key, , title, className]) => head(text, { key, by, title, className }))],
    rows.map(({ id, s }) => {
      const tr = el("tr");
      const row = p.skills.get(id);
      tr.append(whoCell(skillIconUrl(id), skillName(id), { skill: row ? row.shown : id }), ...columns.map((x) => x[5](s)));
      return tr;
    }),
  );
}

function drawCrits() {
  const stats = critStats();
  GCKit.pick($("crit-columns"), critSet());
  drawCritPlayers(stats);
  drawCritSkills(stats);
}
onHead("crits-skills", (key) => {
  critSort = sortNext(sortedBy(critSort, critColumns().map((x) => x[1])), key);
  drawCritSkills(critStats());
});

// ---------------------------------------------------------------- healing / taken

const flowHover = { healing: null, taken: null };
const FLOW = {
  // Heals: rows are healers (`player`); "healed" lists who they healed.
  healing: { rowOf: (h) => h.player, otherOf: (h) => h.target, unit: "Healed", rate: "HPS", count: "Ticks", others: "Who was healed", skill: "Heal", none: "healed nobody" },
  // Damage taken: rows are who took it (`target`); "hit by" lists the mobs (`player`).
  taken: { rowOf: (h) => h.target, otherOf: (h) => h.player, unit: "Taken", rate: "Per s", count: "Hits", others: "Hit by", skill: "Skill", none: "took no damage" },
};

function flowEvents(kind) {
  const all = data[kind === "healing" ? "heals" : "taken"] || [];
  // The target filter picks the mob for damage taken; heals aren't on a target.
  return kind === "taken" && target != null ? all.filter((h) => h.player === target) : all;
}

// Totals per key: amount, events and biggest, plus per-skill and per-other breakdowns.
function flowStats(events, keyOf, otherOf) {
  const rows = new Map();
  for (const h of events) {
    const k = keyOf(h);
    let r = rows.get(k);
    if (!r) {
      r = { amount: 0, n: 0, max: 0, skills: new Map(), others: new Map() };
      rows.set(k, r);
    }
    r.amount += h.damage;
    r.n += 1;
    r.max = Math.max(r.max, h.damage);
    for (const [map, key] of [[r.skills, groupOf(h.skill)], [r.others, otherOf(h)]]) {
      const s = map.get(key) || { amount: 0, n: 0, max: 0 };
      s.amount += h.damage;
      s.n += 1;
      s.max = Math.max(s.max, h.damage);
      map.set(key, s);
    }
  }
  return rows;
}

// Who healed or was hit, most first, with their totals.
function flowOf(kind) {
  const f = FLOW[kind];
  const events = flowEvents(kind);
  const stats = flowStats(events, f.rowOf, f.otherOf);
  return { events, stats, order: [...stats.keys()].sort((a, b) => stats.get(b).amount - stats.get(a).amount) };
}

// (The player picked for the whole page is who the detail is about here too; or, with nothing
// here of theirs, whoever has the most, and a line says so.)
function drawFlow(kind) {
  const f = FLOW[kind];
  const healing = kind === "healing";
  const { events, stats, order } = flowOf(kind);
  const total = order.reduce((a, k) => a + stats.get(k).amount, 0);
  // (Heals aren't on a target: theirs is always the whole fight.)
  const ms = healing ? data.view.duration_s * 1000 : derived.durationMs;
  const secs = ms / 1000;
  const pick = stats.has(selection.player) ? selection.player : order[0];
  const row = stats.get(pick);
  for (const part of ["tiles", "box", "who", "detail"]) $(`${kind}-${part}`).hidden = !events.length;
  $(`${kind}-none`).hidden = events.length > 0;
  sayInstead(`${kind}-instead`, !events.length || pick === selection.player ? "" : `${name(selection.player)} ${f.none}. Showing ${name(pick)}.`);
  if (!events.length) return;

  // (Theirs first, then the party's.)
  $(`${kind}-tiles`).replaceChildren(
    fig(fmt(row.amount), `${f.unit} by ${name(pick)}`, `${pct(row.amount, total)}, ${fmtRate(row.amount / secs)}/s`, { lead: true }),
    fig(fmt(row.max), healing ? "Their biggest heal" : "Biggest hit on them", `of ${plural(row.n, healing ? "tick" : "hit")}`),
    fig(fmt(total), healing ? "Healed by the party" : "Taken by the party", `over ${clock(ms)}`),
    fig(fmtRate(total / secs), "Party per second", `${plural(order.length, healing ? "healer" : "player")}${order.length > 1 ? `, most ${name(order[0])}` : ""}`),
  );

  const top = stats.get(order[0]).amount;
  const shown = charted(order);
  $(`${kind}-note`).textContent = chartedText(shown, order);
  fill(
    `${kind}-table`,
    [head("#", { left: true }), head(healing ? "Healer" : "Player", { left: true }), head(f.rate), head("", { className: "an-bar" }), head(f.unit), head("Share"), head(f.count), head("Max")],
    order.map((id, i) => {
      const s = stats.get(id);
      const tr = pickRow(id, id === selection.player, () => selectPlayer(id));
      tr.append(
        el("td", "left", String(i + 1)),
        playerCell(id),
        el("td", "main", fmtRate(s.amount / secs)),
        barCell(s.amount / top, colourOf(id)),
        el("td", "", fmt(s.amount)),
        el("td", "", pct(s.amount, total)),
        el("td", "", String(s.n)),
        el("td", "", fmt(s.max)),
      );
      return tr;
    }),
  );

  sayWhose(`${kind}-detail-whose`, name(pick));
  // (A mob's move with no name says so, its number in the title.)
  const named = (key) => (data.skills[key] || {}).name;
  const breakdown = (id, map, skill, first) => {
    const entries = [...map.entries()].sort((a, b) => b[1].amount - a[1].amount);
    const most = entries.length ? entries[0][1].amount : 1;
    fill(
      id,
      [head(first, { left: true }), head(f.unit), head("", { className: "an-bar" }), head("Share"), head(f.count), head("Max")],
      entries.map(([key, s]) => {
        const tr = el("tr");
        tr.append(
          !skill
            ? whoCell(undefined, name(key))
            : named(key)
              ? whoCell(skillIconUrl(key), named(key), { skill: key, tag: reflectedTag(key) })
              : whoCell(null, UNNAMED, { title: moveTitle("", key), tag: reflectedTag(key) }),
          el("td", "main", fmt(s.amount)),
          barCell(s.amount / most),
          el("td", "", pct(s.amount, row.amount)),
          el("td", "", String(s.n)),
          el("td", "", fmt(s.max)),
        );
        return tr;
      }),
    );
  };
  breakdown(`${kind}-skills`, row.skills, true, f.skill);
  breakdown(`${kind}-others`, row.others, false, f.others);

  // Last, as it's as tall as what's under it leaves room for.
  drawSeriesChart($(`${kind}-chart`), $(`${kind}-legend`), perSecondSeries(events, shown, f.rowOf), { hover: flowHover[kind], whose: pick });
}

// ---------------------------------------------------------------- timelines (shared)

const timelineEnd = () => Math.max(1000, derived.endMs);

function viewWindow(which) {
  const end = timelineEnd();
  const z = zoom[which];
  if (!z) return [0, end];
  const a = z.follow ? Math.max(0, end - z.span) : z.a;
  return [a, a + z.span];
}

// A window [a, a + span]; it follows the live edge when it ends there.
function setWindow(which, a, span) {
  const end = timelineEnd();
  if (span >= end) {
    zoom[which] = null;
    return;
  }
  a = Math.max(0, Math.min(end - span, a));
  // Within a few pixels' worth of the end counts as at the end.
  zoom[which] = { a, span, follow: a + span >= end - span * 0.01 };
}

function zoomBy(which, factor, centreFrac = 0.5) {
  const end = timelineEnd();
  if (!factor) {
    zoom[which] = null;
  } else {
    const [t0, t1] = viewWindow(which);
    const centre = t0 + (t1 - t0) * centreFrac;
    const span = Math.min(end, Math.max(2000, (t1 - t0) * factor));
    setWindow(which, centre - span * centreFrac, span);
  }
  render();
}

function panBy(which, dxFrac) {
  const [t0, t1] = viewWindow(which);
  const span = t1 - t0;
  if (span >= timelineEnd()) return;
  setWindow(which, t0 - dxFrac * span, span);
  render();
}

// The newest part of the fight at the current zoom (or the last 30 s), followed live.
function jumpToNow(which) {
  const end = timelineEnd();
  const span = zoom[which] ? zoom[which].span : Math.min(end, 30000);
  setWindow(which, end - span, span);
  render();
}

// "following" while a zoomed window is pinned to a live fight's newest data.
function drawFollow(which) {
  const z = zoom[which];
  const on = !!(z && z.follow && data.live);
  const mark = document.querySelector(`[data-follow-state="${which}"]`);
  if (mark) mark.hidden = !on;
}

for (const b of document.querySelectorAll("[data-zoom]")) {
  b.addEventListener("click", () => zoomBy(b.dataset.zoom, Number(b.dataset.step)));
}
for (const b of document.querySelectorAll("[data-now]")) {
  b.addEventListener("click", () => jumpToNow(b.dataset.now));
}

// Ctrl and the wheel zoom a timeline, a drag moves it. (The wheel alone is the page's: the
// timeline may fill the panel, and what's under it couldn't be got to.)
function attachTimeline(boxId, which, gutter, onHover) {
  const box = $(boxId);
  const canvas = box.querySelector("canvas");
  let drag = null;
  canvas.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - gutter()) / (rect.width - gutter() - 8)));
    zoomBy(which, e.deltaY < 0 ? 0.8 : 1.25, frac);
  });
  canvas.addEventListener("mousedown", (e) => {
    drag = { x: e.clientX };
  });
  window.addEventListener("mouseup", () => (drag = null));
  canvas.addEventListener("mousemove", (e) => {
    const rect = canvas.getBoundingClientRect();
    if (drag && e.buttons & 1) {
      panBy(which, (e.clientX - drag.x) / (rect.width - gutter() - 8));
      drag.x = e.clientX;
      return;
    }
    onHover(e.clientX - rect.left, e.clientY - rect.top - AXIS_H, e);
  });
  canvas.addEventListener("mouseleave", () => onHover(null, null, null));
}

// A run's fights sit back to back: a dashed line where each one (after the first) starts.
function drawFightStarts(ctx, x, top, bottom, t0 = -Infinity, t1 = Infinity) {
  if (!data || !data.run) return;
  ctx.save();
  ctx.strokeStyle = css("--muted");
  ctx.globalAlpha = 0.6;
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  for (const t of data.run.starts.slice(1)) {
    if (t < t0 || t > t1) continue;
    const px = Math.round(x(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.stroke();
  }
  ctx.restore();
}

// A boss fight the game gave an enrage time: a line where it enraged (or would have), when
// that's within the chart. Not for a run's fights back to back (each has its own), nor for
// fights saved by v0.58.0 and before: their time is the server's clock, which can be over
// a minute off the PC's that the fight is timed by.
function drawEnrageMark(ctx, x, top, bottom, endMs) {
  const v = data && !data.run ? data.view : null;
  if (!v || !v.berserk_corrected || !v.berserk_us || v.berserk_us <= v.start_us) return;
  const t = (v.berserk_us - v.start_us) / 1000;
  if (t > endMs) return;
  const px = Math.round(x(t)) + 0.5;
  ctx.save();
  ctx.strokeStyle = css("--bad");
  ctx.fillStyle = css("--bad");
  ctx.globalAlpha = 0.8;
  ctx.setLineDash([2, 3]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, top);
  ctx.lineTo(px, bottom);
  ctx.stroke();
  ctx.font = canvasFont();
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText("Enrage", px - 3, top);
  ctx.restore();
}

// (A timeline's lanes begin under its hours, AXIS_H down: they're what one looks for first.)
function drawTimeAxis(ctx, x0, x1, y, t0, t1) {
  drawFightStarts(ctx, (t) => x0 + ((x1 - x0) * (t - t0)) / (t1 - t0), 0, y, t0, t1);
  ctx.font = canvasFont();
  ctx.fillStyle = css("--t3");
  ctx.strokeStyle = css("--rule");
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const step = timeStep(t1 - t0, x1 - x0);
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    const x = x0 + ((x1 - x0) * (t - t0)) / (t1 - t0);
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, y);
    ctx.stroke();
    // A label at the right edge sits inside the plot rather than off it.
    const near = x > x1 - 2 * fontPx();
    ctx.textAlign = near ? "right" : "center";
    ctx.fillText(clock(t), near ? x1 : x, 8 - AXIS_H);
  }
}

function clipText(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t}…`;
}

// ---------------------------------------------------------------- rotation

let rotationHover = null;
let rotationLayout = null;
const rotationGutter = () => 13 * fontPx();

function drawOpener() {
  const casts = (derived.casts.get(selection.player) || []).slice(0, OPENER_CASTS);
  if (!casts.length) {
    $("opener").replaceChildren(el("span", "gk-note", "No casts"));
    return;
  }
  $("opener").replaceChildren(
    ...casts.map((c) => {
      const icon = iconOrBlank(skillIconUrl(c.skill), "", skillName(c.skill));
      icon.dataset.skill = c.skill;
      if (icon.alt === "") icon.alt = skillName(c.skill);
      return icon;
    }),
  );
}

function drawRotation() {
  const box = $("rotation");
  const canvas = box.querySelector("canvas");
  const casts = derived.casts.get(selection.player) || [];
  const p = selectedPlayer();
  const lanes = p ? [...p.skills.entries()].filter(([, s]) => s.castTimes.length).sort((a, b) => b[1].damage - a[1].damage).map(([id]) => id) : [];
  const height = Math.max(LANE_H * 2, lanes.length * LANE_H) + AXIS_H;
  const { ctx, width } = setupCanvas(canvas, height);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(0, AXIS_H);
  const gutter = rotationGutter();
  const [t0, t1] = viewWindow("rotation");
  const x = (t) => gutter + ((width - 8 - gutter) * (t - t0)) / (t1 - t0);
  const plotBottom = lanes.length * LANE_H;
  drawTimeAxis(ctx, gutter, width - 8, plotBottom, t0, t1);

  const icon = Math.round(LANE_H * 0.7);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  lanes.forEach((skill, i) => {
    const yMid = i * LANE_H + LANE_H / 2;
    if (i % 2) {
      ctx.fillStyle = "rgba(255,255,255,0.025)";
      ctx.fillRect(0, i * LANE_H, width, LANE_H);
    }
    const img = skillIconImage(skill);
    if (img) ctx.drawImage(img, 4, yMid - icon / 2, icon, icon);
    else drawBlankIcon(ctx, 4, yMid - icon / 2, icon, skillName(skill));
    ctx.fillStyle = css("--t1");
    ctx.font = wordFont();
    ctx.fillText(clipText(ctx, skillName(skill), gutter - icon - 18), icon + 11, yMid);
  });

  rotationLayout = { lanes, x, gutter, plotBottom, t0, t1, width, marks: [] };
  const laneOf = new Map(lanes.map((s, i) => [s, i]));
  ctx.save();
  ctx.beginPath();
  ctx.rect(gutter, 0, width - gutter, plotBottom);
  ctx.clip();
  // The target's HP behind the lanes: full at the top, dead at the bottom.
  const hp = derived.hp;
  if (hp && lanes.length) drawHpArea(ctx, hp, x, (f) => plotBottom - (plotBottom - 2) * f, derived.endMs, 0.07, css("--line-faint"));
  drawCoolingBands(ctx, lanes, x, t0, t1);
  for (const c of casts) {
    const lane = laneOf.get(c.group);
    if (lane == null || c.t < t0 - 2000 || c.t > t1 + 2000) continue;
    const cx = x(c.t);
    const cy = lane * LANE_H + LANE_H / 2;
    const img = skillIconImage(c.skill);
    if (img) {
      ctx.drawImage(img, cx - icon / 2, cy - icon / 2, icon, icon);
    } else {
      ctx.fillStyle = css("--accent");
      ctx.fillRect(cx - 3, cy - icon / 2, 6, icon);
    }
    if (c.crit) {
      ctx.strokeStyle = css("--accent-2");
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - icon / 2 - 1.5, cy - icon / 2 - 1.5, icon + 3, icon + 3);
    }
    if (c.back) {
      ctx.fillStyle = css("--text");
      ctx.beginPath();
      ctx.arc(cx, cy + icon / 2 + 2.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    rotationLayout.marks.push({ c, cx, cy });
  }
  ctx.restore();

  const tip = box.querySelector(".tooltip");
  const hit = rotationHover && nearestMark(rotationLayout.marks, rotationHover);
  if (hit) {
    const { c } = hit;
    tip.replaceChildren(el("div", "gk-tip-head", `${skillName(c.skill)} · ${clock(c.t)}`));
    if (specText(c.skill)) tip.append(el("div", "gk-note", `Specialties ${specText(c.skill)}`));
    const row = (a, b) => tip.append(tipRow(a, b));
    row("Damage", fmt(c.damage));
    row("Hits", String(c.hits));
    row("Crit", c.crit ? "yes" : "no");
    row("From", c.back ? "behind" : c.front ? "the front" : "the side");
    if (derived.hp) hpTooltipRow(tip, derived.hp, c.t);
    tip.hidden = false;
    placeTooltip(tip, box, hit.cx, hit.cy + AXIS_H + 12, hit.cy + AXIS_H - 14);
  } else if (derived.hp && rotationHover && inRotationPlot(rotationHover)) {
    // Between casts: the time and the target's HP there.
    const [mx, my] = rotationHover;
    const L = rotationLayout;
    const t = L.t0 + ((L.t1 - L.t0) * (mx - L.gutter)) / (L.width - 8 - L.gutter);
    tip.replaceChildren(el("div", "gk-tip-head", clock(t)));
    hpTooltipRow(tip, derived.hp, t);
    tip.hidden = false;
    placeTooltip(tip, box, mx, my + AXIS_H + 12, my + AXIS_H - 10);
  } else {
    tip.hidden = true;
  }
}

function inRotationPlot([mx, my]) {
  const L = rotationLayout;
  return L && mx >= L.gutter && mx <= L.width - 8 && my >= 0 && my <= L.plotBottom;
}

function nearestMark(marks, [mx, my]) {
  let best = null;
  let bestD = 14 * 14;
  for (const m of marks) {
    const d = (m.cx - mx) ** 2 + (m.cy - my) ** 2;
    if (d < bestD) {
      bestD = d;
      best = m;
    }
  }
  return best;
}

// The skill whose label (left of the lanes) is at (mx, my).
function rotationLabelAt(mx, my) {
  const L = rotationLayout;
  if (!L || mx == null || mx >= L.gutter || my < 0 || my >= L.plotBottom) return null;
  return L.lanes[Math.floor(my / LANE_H)] ?? null;
}

attachTimeline("rotation", "rotation", rotationGutter, (mx, my, e) => {
  const skill = rotationLabelAt(mx, my);
  rotationHover = mx == null || skill != null ? null : [mx, my];
  drawRotation();
  const shown = skill != null && selectedPlayer() ? selectedPlayer().skills.get(skill).shown : skill;
  canvasTip($("rotation"), skill != null ? `skill:${shown}` : null, e, () => buildSkillTip(shown));
});

// ---------------------------------------------------------------- skill intervals

const isYou = (id) => !!data && data.view.players.concat(data.view.healing || []).some((p) => p.id === id && p.is_self);
const secs = (ms) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}s`);

// Your buttons' cooling behind their rotation lanes: a stretch with no band is time the
// skill sat ready. Only yours: the game sends no one else's cooldowns.
function drawCoolingBands(ctx, lanes, x, t0, t1) {
  if (!isYou(selection.player) || !data.presses || !data.presses.cooling.length) return;
  const lanesOf = new Map();
  lanes.forEach((id, i) => {
    const m = data.skills[id];
    if (!m) return;
    if (!lanesOf.has(m.button)) lanesOf.set(m.button, []);
    lanesOf.get(m.button).push(i);
  });
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = css("--accent");
  for (const s of data.presses.cooling) {
    if (s.end < t0 || s.start > t1) continue;
    for (const i of lanesOf.get(s.button) || []) {
      ctx.fillRect(x(s.start), i * LANE_H + 3, Math.max(1, x(s.end) - x(s.start)), LANE_H - 6);
    }
  }
  ctx.restore();
}

// The picked player's buttons over the whole fight: presses and the gaps between them, and
// for you how long each was cooling and sat ready, and the time you pressed nothing.
function drawIntervals() {
  const note = $("intervals-note");
  const figs = $("intervals-figs");
  const kept = data.presses && data.presses.kept;
  const r = (data.intervals || []).find((x) => x.player === selection.player);
  const own = !!(kept && r && r.own);
  $("cooling-key").hidden = !own;
  figs.hidden = !own;
  if (!kept || !r) {
    $("intervals-table").replaceChildren();
    note.textContent = kept ? "No presses seen." : "No cast data: this fight was saved before presses were kept.";
    return;
  }
  const columns = [
    ["Presses", "Times pressed (a charge let go counts once)"],
    ["Average gap", "Average time between presses"],
    ["Longest gap", "The longest time between two presses"],
    ...(own
      ? [
          ["Cooldown", "The longest cooldown the game gave it at a press (the skill data's for one never pressed)"],
          ["Cooling", "Share of the fight it was cooling (with charges: had none left)"],
          ["Sat ready", "Time it could have been pressed and wasn't"],
          ["Charges", "The most charges seen, and how often all were used"],
        ]
      : []),
  ];
  fill(
    "intervals-table",
    [head("Skill", { left: true }), ...columns.map(([text, title]) => head(text, { title }))],
    r.rows.map((row) => {
      const tr = el("tr", row.unpressed ? "gk-low" : "");
      const presses = el("td", "main", row.unpressed ? "never" : row.pressed_before ? "before" : String(row.casts));
      if (row.pressed_before) presses.title = "pressed before the fight and still cooling as it began (not counted in its presses)";
      tr.append(whoCell(skillIconUrl(row.skill), skillName(row.skill), { skill: row.skill }), presses, el("td", "", secs(row.avg_gap_ms)), el("td", "", secs(row.max_gap_ms)));
      if (own) {
        const cd = el("td", "", row.cooldown_ms ? secs(row.cooldown_ms) : "none");
        if (row.unpressed) cd.title = "from the skill data: never pressed, so the game didn't say";
        if (row.pressed_before) cd.title = "the game's, from the press before the fight";
        const cooling = el("td", "", row.cooling_ms == null ? "–" : pct(row.cooling_ms, r.window_ms));
        cooling.title = `${secs(row.cooling_ms)} of ${secs(r.window_ms)}`;
        const charges = row.charges == null ? "–" : `${row.charges}${row.out_of_charges ? `, out ${row.out_of_charges}×` : ""}`;
        tr.append(cd, cooling, el("td", "", secs(row.ready_ms)), el("td", "", charges));
      }
      return tr;
    }),
  );
  if (own) {
    figs.replaceChildren(
      fig(secs(r.idle_ms), "Idle", `in ${plural(r.idle_gaps || 0, "gap")}`, { title: "no press for 1.5 s or more, basic attacks counted" }),
      fig(secs(r.longest_gap_ms), "Longest gap", "with no press"),
    );
    note.textContent = "Idle is no press for 1.5 s or more, basic attacks counted. Skills with charges show no ready time; their cooling is the time they had none left.";
  } else {
    note.textContent = "Only your own cooldowns are known: the game sends no one else's, so others get presses and gaps only.";
  }
}

// ---------------------------------------------------------------- buffs

let buffHover = null;
let buffLayout = null;
const buffGutter = () => 18 * fontPx();

const effectMeta = (effect) => (data.effect_meta && data.effect_meta[effect]) || null;

// A name you gave the effect, else its skill's, else the effect's own (from its ID), else
// the bare number.
function effectLabel(e) {
  const own = effectMeta(e.effect);
  const skill = e.skill != null && data.skills[e.skill];
  if (own && own.name && (own.own || !(skill && skill.name))) return own.name;
  if (skill && skill.name) return skill.name;
  if (own && own.name) return own.name;
  return e.skill != null ? String(e.skill) : `effect ${e.effect}`;
}

function effectIconKey(e) {
  const own = effectMeta(e.effect);
  if (own && own.icon_key != null) return own.icon_key;
  return e.skill != null && data.skills[e.skill] ? data.skills[e.skill].icon_key : null;
}

// One buff's effect IDs from different builds of its skill (two Clerics' Light of
// Regeneration) are one lane: the app says which go together.
const buffGroup = (effect) => (data.uptime && data.uptime.groups[effect]) || effect;
// How long an effect lasts, by its spans: what the game said, else the longest that started and
// ended in the fight (a shield that breaks, or a buff cast again, ends early). (One without an
// end says 2^32 - 1 ms.)
function lengthOf(spans) {
  const lasts = Math.max(0, ...spans.map((s) => (s.duration_ms < 2 ** 31 ? s.duration_ms : 0) || 0));
  return { lasts, longest: lasts || Math.max(0, ...spans.filter((s) => !s.before && !s.open).map((s) => s.end - s.start)) };
}

// One skill can put up several effects (Protection Circle: the circle, then Divine Barrier)
// that the game data doesn't name apart, and two skills can be called the same. Told apart by
// how long they last, or else by number: `apart`, a word beside the name. (Double-clicking
// the name on the timeline gives one its own.)
function tellApart(list) {
  const groups = new Map();
  for (const one of list) {
    const k = `${one.kind || ""}/${one.label}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(one);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const lengths = group.map((l) => (l.longest ? seconds(l.longest / 1000) : null));
    const byLength = lengths.every(Boolean) && new Set(lengths).size === group.length;
    [...group].sort((a, b) => a.effect - b.effect).forEach((one, i) => {
      one.siblings = group.length;
      one.apart = byLength ? seconds(one.longest / 1000) : `${i + 1} of ${group.length}`;
    });
  }
  return list;
}
const wholeLabel = (lane) => (lane.apart ? `${lane.label}, ${lane.apart}` : lane.label);

// The rows of what was on the party, or on the target, with what each is called.
function namedRows(rows) {
  const spans = new Map();
  for (const e of data.effects) {
    if (!spans.has(e.effect)) spans.set(e.effect, []);
    spans.get(e.effect).push(e);
  }
  return tellApart(rows.map((r) => ({ r, label: effectLabel(r), effect: r.effect, longest: lengthOf(r.effects.flatMap((id) => spans.get(id) || [])).longest })));
}
const effectCell = (n) => whoCell(iconUrlFor(effectIconKey(n.r)), n.label, { tag: n.apart ? el("span", "gk-note", n.apart) : null, title: `${wholeLabel(n)}, effect ${n.r.effects.join(", ")}` });

const unnamedLabel = (label) => /^(effect )?\d+$/.test(label);

// Merged spans as [start, end] pairs within [0, end], and the time they cover.
function mergeSpans(spans, end) {
  const out = [];
  for (const [a, b] of spans.map(([a, b]) => [Math.min(a, end), Math.min(b, end)]).sort((x, y) => x[0] - y[0])) {
    if (b <= a) continue;
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const spanTime = (merged) => merged.reduce((t, [a, b]) => t + b - a, 0);
function spanOverlap(x, y) {
  let [i, j, sum] = [0, 0, 0];
  while (i < x.length && j < y.length) {
    sum += Math.max(0, Math.min(x[i][1], y[j][1]) - Math.max(x[i][0], y[j][0]));
    if (x[i][1] < y[j][1]) i++;
    else j++;
  }
  return sum;
}

// A player's time alive and when they were dead, from the app (null: not in the fight's rows).
const lifeOf = (id) => (data.uptime ? data.uptime.players.find((p) => p.id === id) : null) || null;
// What a target's debuffs are a share of: the fight, or in a run the fights it was in.
function debuffTime(id, end) {
  const row = data.uptime && data.uptime.debuffs.find((r) => r.target === id);
  return (row && row.of_ms) || end;
}

// A buff's uptime in words: of the time alive when the player died, else of the fight.
function uptimeText(lane) {
  const fight = `${Math.round(lane.uptime * 100)}% of the fight`;
  return lane.alive == null ? fight : `${Math.round(lane.alive * 100)}% while alive · ${fight}`;
}
// The lane's main figure: of the time alive for a buff on a player who died.
const laneShare = (lane) => (lane.alive == null ? lane.uptime : lane.alive);

// Lanes of effect spans, one per buff: on the player (buffs), then on the target
// (debuffs). Also kept by key for the tooltips.
let lanesByKey = new Map();
// Every effect, or (the default) only what players put up that isn't there all fight.
let allEffects = false;
let hiddenEffects = 0;
function buffLanes() {
  const debuffTarget = target != null ? target : data.view.target_id;
  const players = new Set([...data.view.players, ...(data.view.healing || [])].map((p) => p.id));
  const lanes = new Map();
  for (const e of data.effects) {
    let kind = null;
    if (e.target === selection.player) kind = "buff";
    else if (e.target === debuffTarget) kind = "debuff";
    if (!kind) continue;
    const key = `${kind}/${buffGroup(e.effect)}`;
    if (!lanes.has(key)) {
      lanes.set(key, { key, kind, label: effectLabel(e), effect: e.effect, effects: new Set(), skill: e.skill, iconKey: effectIconKey(e), spans: [] });
    }
    const lane = lanes.get(key);
    lane.spans.push(e);
    lane.effects.add(e.effect);
  }
  // Mobs' effects, effects the data can't name, and passives up the whole fight (gear,
  // titles and the like) are noise unless asked for.
  const shown = (lane) => {
    const byPlayer = lane.spans.some((s) => players.has(s.source));
    const unnamed = unnamedLabel(lane.label);
    const passive = lane.skill == null && lane.spans.every((s) => s.before && s.open);
    return byPlayer && !unnamed && !passive;
  };
  hiddenEffects = 0;
  if (!allEffects) {
    for (const [key, lane] of lanes) {
      if (!shown(lane)) {
        lanes.delete(key);
        hiddenEffects++;
      }
    }
  }
  const end = (data.uptime && data.uptime.end_ms) || Math.max(1000, derived.endMs);
  const life = lifeOf(selection.player);
  const debuffEnd = debuffTime(debuffTarget, end);
  for (const lane of lanes.values()) {
    // Uptime: the union of the spans, as a share of the fight; a buff's also as a share
    // of the time the player was alive, when they died (the game mostly takes buffs off
    // at death, so the fight's share made the party look as if it let them drop).
    const merged = mergeSpans(lane.spans.map((s) => [s.start, s.end]), end);
    const covered = spanTime(merged);
    lane.uptime = Math.min(1, covered / (lane.kind === "debuff" ? debuffEnd : end));
    lane.alive = null;
    if (lane.kind === "buff" && life && life.dead.length && life.alive_ms > 0) {
      lane.alive = Math.min(1, (covered - spanOverlap(merged, life.dead)) / life.alive_ms);
    }
    Object.assign(lane, lengthOf(lane.spans));
  }
  const list = [...lanes.values()];
  list.sort((a, b) => (a.kind === b.kind ? laneShare(b) - laneShare(a) : a.kind === "buff" ? -1 : 1));
  tellApart(list);
  lanesByKey = new Map(list.map((l) => [l.key, l]));
  return { list };
}

function drawBuffTimeline() {
  const box = $("buff-timeline");
  const canvas = box.querySelector("canvas");
  const { list } = buffLanes();
  const laneH = Math.round(LANE_H * 0.8);
  const height = Math.max(laneH * 2, list.length * laneH) + AXIS_H;
  const { ctx, width } = setupCanvas(canvas, height);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(0, AXIS_H);
  const gutter = buffGutter();
  const [t0, t1] = viewWindow("buffs");
  const x = (t) => gutter + ((width - 8 - gutter) * (t - t0)) / (t1 - t0);
  const plotBottom = list.length * laneH;
  drawTimeAxis(ctx, gutter, width - 8, plotBottom, t0, t1);
  if (!list.length) {
    ctx.fillStyle = css("--muted");
    ctx.font = wordFont();
    ctx.textAlign = "center";
    ctx.fillText("No buffs or debuffs recorded for this player and target", width / 2, laneH);
  }
  const colours = { buff: css("--buff"), debuff: css("--debuff") };
  buffLayout = { bars: [], laneH, list, gutter };
  ctx.textBaseline = "middle";
  list.forEach((lane, i) => {
    const y = i * laneH;
    if (i % 2) {
      ctx.fillStyle = "rgba(255,255,255,0.025)";
      ctx.fillRect(0, y, width, laneH);
    }
    ctx.textAlign = "left";
    const pctText = `${Math.round(laneShare(lane) * 100)}%`;
    const icon = laneH - 6;
    const img = iconImageFor(lane.iconKey);
    if (img) ctx.drawImage(img, 4, y + 3, icon, icon);
    else drawBlankIcon(ctx, 4, y + 3, icon, lane.label);
    ctx.fillStyle = css("--t1");
    ctx.font = wordFont();
    // (What tells it from its namesakes is quieter, and stays when the name is cut.)
    const apart = lane.apart ? ` ${lane.apart}` : "";
    const apartW = apart ? ctx.measureText(apart).width : 0;
    const label = clipText(ctx, lane.label, gutter - 4.2 * fontPx() - icon - 10 - apartW);
    ctx.fillText(label, icon + 11, y + laneH / 2);
    ctx.fillStyle = css("--t3");
    if (apart) ctx.fillText(apart, icon + 11 + ctx.measureText(label).width, y + laneH / 2);
    ctx.textAlign = "right";
    ctx.font = canvasFont();
    ctx.fillStyle = css("--muted");
    ctx.fillText(pctText, gutter - 10, y + laneH / 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(gutter, y, width - gutter, laneH);
    ctx.clip();
    for (const s of lane.spans) {
      const a = x(Math.max(s.start, t0));
      const b = x(Math.min(s.end, t1));
      if (b < gutter || a > width) continue;
      const w = Math.max(2, b - a);
      ctx.fillStyle = colours[lane.kind];
      roundRect(ctx, a, y + 4, w, laneH - 8, 3);
      ctx.fill();
      buffLayout.bars.push({ lane, s, a, b: a + w, y0: y, y1: y + laneH });
    }
    ctx.restore();
  });

  const tip = box.querySelector(".tooltip");
  const hit = buffHover && buffLayout.bars.find((r) => buffHover[0] >= r.a - 2 && buffHover[0] <= r.b + 2 && buffHover[1] >= r.y0 && buffHover[1] < r.y1);
  if (hit) {
    const { lane, s } = hit;
    tip.replaceChildren(el("div", "gk-tip-head", wholeLabel(lane)));
    const row = (a, b) => tip.append(tipRow(a, b));
    row("On", name(s.target));
    row("From", name(s.source));
    row("Time", `${s.before ? "before " : ""}${clock(s.start)} – ${s.open ? "still up" : clock(s.end)}`);
    row("Length", gap(s.end - s.start));
    row("Uptime", uptimeText(lane));
    tip.hidden = false;
    placeTooltip(tip, box, buffHover[0], hit.y1 + AXIS_H + 4, hit.y0 + AXIS_H - 4);
  } else {
    tip.hidden = true;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// The lane whose label (left of the bars) is at (mx, my).
function buffLabelAt(mx, my) {
  const L = buffLayout;
  if (!L || mx == null || mx >= L.gutter || my < 0) return null;
  return L.list[Math.floor(my / L.laneH)] || null;
}

attachTimeline("buff-timeline", "buffs", buffGutter, (mx, my, e) => {
  const lane = buffLabelAt(mx, my);
  buffHover = mx == null || lane ? null : [mx, my];
  drawBuffTimeline();
  canvasTip($("buff-timeline"), lane ? `effect:${lane.key}` : null, e, () => buildEffectTip(lane));
});

// Double-click a buff's label to name it (saved with your other names).
$("buff-timeline").querySelector("canvas").addEventListener("dblclick", (e) => {
  const box = $("buff-timeline");
  const rect = box.querySelector("canvas").getBoundingClientRect();
  const y = e.clientY - rect.top - AXIS_H;
  const lane = buffLabelAt(e.clientX - rect.left, y);
  if (!lane) return;
  hideSkillTip();
  const input = el("input", "gk-field lane-name");
  const own = effectMeta(lane.effect);
  input.value = own && own.custom ? own.name : "";
  input.placeholder = lane.label;
  input.maxLength = 60;
  Object.assign(input.style, {
    top: `${AXIS_H + Math.floor(y / buffLayout.laneH) * buffLayout.laneH}px`,
    height: `${buffLayout.laneH}px`,
    width: `${buffLayout.gutter - 8}px`,
  });
  box.append(input);
  input.focus();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    input.remove();
    if (save && input.value.trim() !== (own && own.custom ? own.name : "")) {
      // Each of its IDs, so a buff's builds keep one name (and stay one lane).
      for (const effect of lane.effects) {
        await invoke("rename_skill", { skill: effect, name: input.value }).catch((err) => sayCopied(String(err)));
      }
      load(true);
    }
  };
  input.addEventListener("keydown", (k) => {
    k.stopPropagation();
    if (k.key === "Enter") finish(true);
    if (k.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
});

// What the tab shows: what was on the party, when each was up, or what was up as each skill
// landed. Kept for this run of the app.
const BUFF_VIEWS = ["party", "timeline", "skills"];
const BUFF_VIEW_KEY = "analysis-buffs";
function showBuffs(view) {
  buffView = view;
  try {
    sessionStorage.setItem(BUFF_VIEW_KEY, view);
  } catch {
    // Not remembered, then.
  }
}
let buffView = null;
try {
  buffView = sessionStorage.getItem(BUFF_VIEW_KEY);
} catch {
  // Not remembered, then.
}
if (!BUFF_VIEWS.includes(buffView)) buffView = "party";
$("buff-views").addEventListener("click", (e) => {
  const b = e.target.closest("[data-value]");
  if (!b) return;
  showBuffs(b.dataset.value);
  render();
});

function drawBuffs() {
  const on = target != null ? target : data.view.target_id;
  $("buffs-on-label").textContent = `On ${name(selection.player)}`;
  $("debuffs-on-label").textContent = `On ${on != null ? name(on) : "the target"}`;
  $("buff-key").hidden = buffView === "party";
  GCKit.pick($("buff-views"), buffView);
  for (const v of BUFF_VIEWS) $(`buffs-${v}`).hidden = v !== buffView;
  let more = 0;
  if (buffView === "party") {
    more = drawPartyUptime() + drawDebuffUptime();
    $("party-none").hidden = !($("party-uptime-box").hidden && $("debuff-uptime-box").hidden);
  } else if (buffView === "timeline") {
    drawBuffTimeline();
    drawFollow("buffs");
    more = hiddenEffects;
  } else {
    drawBuffsPerSkill();
    more = hiddenEffects;
  }
  const all = $("all-effects");
  all.setAttribute("aria-checked", String(allEffects));
  all.title = allEffects ? "Show only what players put up" : "Also show mobs' effects, unnamed effects and passives that are up the whole fight";
  $("all-effects-more").textContent = more && !allEffects ? `+${more}` : "";
}

// The party's buffs on each player: a row per buff, a column per player, each cell the share
// of the player's time alive it was on them, and shaded by it; the tooltip has the share of
// the fight, each caster's part and how often it went on. Says how many it leaves out.
function drawPartyUptime() {
  const u = data.uptime;
  const party = u ? u.party : [];
  const rows = party.filter((r) => allEffects || !unnamedLabel(effectLabel(r)));
  $("party-uptime-box").hidden = !rows.length;
  if (!rows.length) return party.length;
  $("party-uptime").className = `gk-table gk-stay an-t-party${u.players.length > 8 ? " many" : ""}`;
  const share = (ms, of) => (of ? `${Math.round((ms / of) * 100)}%` : "–");
  const mine = (p) => (p.id === selection.player ? "an-picked" : "");
  const heads = u.players.map((p) => {
    const h = el("th", mine(p));
    const b = el("button", "gk-with");
    b.type = "button";
    b.dataset.key = String(p.id);
    b.title = `${name(p.id)}: see their buffs on the timeline`;
    b.setAttribute("aria-pressed", String(p.id === selection.player));
    // (No picture where there are many: the name has the room.)
    if (u.players.length <= 6) b.append(iconOrBlank(classIconUrl(classOf(p.id)), ""));
    b.append(el("span", "gk-cut", name(p.id)));
    b.addEventListener("click", () => {
      showBuffs("timeline");
      selectPlayer(p.id);
    });
    h.append(b);
    return h;
  });
  const lines = namedRows(rows).map((n) => {
    const { r } = n;
    const text = wholeLabel(n);
    const tr = el("tr");
    tr.append(effectCell(n));
    for (const p of u.players) {
      const c = r.cells.find((x) => x.player === p.id);
      if (!c) {
        const td = el("td", mine(p), "–");
        td.title = `never on ${name(p.id)}`;
        tr.append(td);
        continue;
      }
      const td = el("td", `an-heat ${mine(p)}`.trim(), share(c.alive_ms, p.alive_ms));
      td.style.setProperty("--at", String(p.alive_ms ? Math.min(100, (c.alive_ms / p.alive_ms) * 100) : 0));
      const said = [`${text} on ${name(p.id)}`, `${pct(c.alive_ms, p.alive_ms)} of the time alive`];
      if (p.alive_ms < u.end_ms) said.push(`${pct(c.fight_ms, u.end_ms)} of the fight (dead ${gap(u.end_ms - p.alive_ms)})`);
      else if (!p.timed) said.push("of the whole fight: it was saved without the times of deaths");
      said.push(`applied ${c.applied}×`);
      if (c.by.length) said.push(`from ${c.by.map((s) => `${name(s.source)} ${share(s.ms, p.alive_ms)}`).join(", ")}`);
      td.title = said.join("\n");
      tr.append(td);
    }
    return tr;
  });
  // How long each was dead: what their shares leave out.
  const dead = el("tr", "gk-low");
  dead.append(el("td", "who", "Time dead"));
  for (const p of u.players) {
    const ms = u.end_ms - p.alive_ms;
    const td = el("td", mine(p), !p.timed ? "?" : ms ? gap(ms) : "–");
    td.title = !p.timed
      ? "this fight was saved without the times of deaths: shares are of the whole fight"
      : `${plural(p.deaths, "death")}${ms ? `, dead ${gap(ms)} of ${gap(u.end_ms)}` : ""}`;
    dead.append(td);
  }
  fill("party-uptime", [head("Buff", { left: true }), ...heads], [...lines, dead]);
  return party.length - rows.length;
}

// The debuffs players kept on the target: each one's share of the fight, and each caster's.
function drawDebuffUptime() {
  const u = data.uptime;
  const on = target != null ? target : data.view.target_id;
  const all = u ? u.debuffs.filter((r) => r.target === on) : [];
  const rows = all.filter((r) => allEffects || !unnamedLabel(effectLabel(r)));
  $("debuff-uptime-box").hidden = !rows.length;
  if (!rows.length) return all.length;
  sayWhose("debuff-uptime-whose", name(on));
  fill(
    "debuff-uptime",
    [head("Debuff", { left: true }), head("Uptime"), head("", { className: "an-bar" }), head("Applied"), head("By", { left: true })],
    namedRows(rows).map((n) => {
      const { r } = n;
      const tr = el("tr");
      // In a run, of the fights the target was in, not the whole run.
      const of = r.of_ms || u.end_ms;
      const who = r.by.map((s) => `${name(s.source)} ${pct(s.ms, of)}`).join(", ");
      const by = el("td", "text");
      by.append(cut(who, "", r.by.length > 1 ? `${who}\nEach caster's own time up: they overlap, so they can add up to more` : who));
      const up = el("td", "main", pct(r.ms, of));
      if (of < u.end_ms) up.title = `of the ${gap(of)} ${name(on)} was fought, not the whole run`;
      tr.append(effectCell(n), up, barCell(r.ms / of, "var(--debuff)"), el("td", "", `${r.applied}×`), by);
      return tr;
    }),
  );
  return all.length - rows.length;
}

// Each skill's casts, and the share of them that landed with each effect up.
function drawBuffsPerSkill() {
  const box = $("buffs-per-skill");
  box.replaceChildren();
  const p = selectedPlayer();
  const { list } = buffLanes();
  const up = (lane, t) => lane.spans.some((s) => s.start <= t && t <= s.end);
  const skills = p ? [...p.skills.entries()].filter(([, s]) => s.castTimes.length).sort((a, b) => b[1].damage - a[1].damage) : [];
  if (!skills.length || !list.length) {
    box.append(el("p", "gk-note", !skills.length ? "No casts." : "No buffs or debuffs recorded for this player and target."));
    return;
  }
  for (const [id, s] of skills.slice(0, 18)) {
    const card = el("section", "an-card");
    const top = el("div", "gk-with an-card-head");
    top.dataset.skill = s.shown;
    top.append(iconOrBlank(skillIconUrl(id), "", skillName(id)), el("span", "gk-cut", skillName(id)), el("span", "gk-count", `${plural(s.castTimes.length, "cast")}, ${pct(s.damage, p.damage)}`));
    card.append(top);
    const rows = list.map((lane) => ({ lane, share: s.castTimes.filter((t) => up(lane, t)).length / s.castTimes.length })).filter((r) => r.share > 0);
    const always = rows.filter((r) => r.share >= 1);
    if (always.length) {
      const tags = el("div", "gk-chips an-always");
      tags.append(el("span", "gk-note", "Always up"));
      for (const r of always) {
        const t = el("span", "gk-tag", wholeLabel(r.lane));
        t.dataset.effect = r.lane.key;
        tags.append(t);
      }
      card.append(tags);
    }
    for (const kind of ["buff", "debuff"]) {
      const most = rows.filter((r) => r.lane.kind === kind && r.share < 1).sort((a, b) => b.share - a.share);
      for (const r of most.slice(0, 3)) {
        const line = el("div", "an-up");
        const label = el("span", "gk-cut", wholeLabel(r.lane));
        label.dataset.effect = r.lane.key;
        line.append(label, meter(r.share, `var(--${kind})`), el("span", "gk-num", `${Math.round(r.share * 100)}%`));
        card.append(line);
      }
      if (most.length > 3) card.append(el("span", "gk-note", `and ${plural(most.length - 3, `more ${kind}`)}`));
    }
    box.append(card);
  }
}

// ---------------------------------------------------------------- render & data

// Why there's no fight to show, and what to do about it.
function drawEmpty() {
  const box = $("empty");
  box.hidden = !!data;
  if (data) return;
  const past = { text: "Open History", act: () => invoke("open_history").catch(() => {}) };
  if (noAnswer === READING) sayEmpty(box, READING);
  else if (noAnswer) sayEmpty(box, noAnswer, failed, { text: "Try again", act: () => load(true) });
  // (Picked from the history, its analysis gone, rather than no fight at all.)
  else if (selection.fight != null || selection.run) sayEmpty(box, "Only this fight's summary was kept", "Its full analysis is gone. The summary is in History.", past);
  else sayEmpty(box, "No fight to analyse yet", "Fight with the meter running, or pick a fight from History.", past);
}

function render() {
  drawTabs();
  // In the launcher there's no window to open on the live fight again: a button does it.
  $("to-live").hidden = !IN_SHELL || (selection.fight == null && selection.run == null);
  drawEmpty();
  // With no fight, nothing of the last one stays on show (title, players, targets).
  $("no-fight").hidden = !!data;
  $("toolbar").hidden = !data;
  $("views").hidden = !data && noAnswer !== READING;
  $("copying").hidden = !data;
  drawSaid();
  if (!data) {
    $("fight-label").textContent = "";
    $("live").hidden = true;
    $("players").replaceChildren();
    cellsFor = "";
    $("targets").hidden = true;
    return;
  }
  drawHeader();
  drawPlayers();
  drawTargets();
  // (Charts last: they take the height the rest leaves them.)
  if (tab === "overview") {
    drawTiles();
    drawPlayersTable();
    drawBestSkills();
    drawDpsChart();
  } else if (tab === "skills") {
    drawSkills();
  } else if (tab === "crits") {
    drawCrits();
  } else if (tab === "rotation") {
    drawOpener();
    drawIntervals();
    drawRotation();
    drawFollow("rotation");
  } else if (tab === "buffs") {
    drawBuffs();
  } else if (tab === "healing" || tab === "taken") {
    drawFlow(tab);
  } else if (tab === "deaths") {
    drawDeaths();
  } else if (tab === "boss") {
    drawBossTab();
  }
  // (Read again the next time it's opened: they can be set on another page too.)
  if (tab !== "boss") marksRead = false;
}

// ---------------------------------------------------------------- boss casts

// A skill cast this often in a fight is the boss's routine, not a mechanic.
const ROUTINE_CASTS = 8;
const FREQUENT_KEY = "analysis-boss-frequent";
let showFrequent = false;
try {
  showFrequent = localStorage.getItem(FREQUENT_KEY) === "1";
} catch {
  // No storage: routine casts start hidden.
}

$("boss-frequent").addEventListener("click", () => {
  showFrequent = !showFrequent;
  try {
    localStorage.setItem(FREQUENT_KEY, showFrequent ? "1" : "0");
  } catch {
    // Not kept, that's all.
  }
  drawBossCasts();
});

// The move picked: its casts stand out in the list.
let movePick = null;
// A name being typed: the lists aren't drawn under it.
let naming = false;

// Most boss skills have no name in the game data: you name them here (names.json), and
// the meter's cast line uses the name from then on.
function nameBossSkill(cell, c) {
  if (naming) return;
  naming = true;
  const input = el("input", "gk-field an-naming");
  input.value = c.skill_name || "";
  input.placeholder = `Skill ${c.skill}`;
  input.setAttribute("aria-label", "Its name");
  input.maxLength = 60;
  cell.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    naming = false;
    if (save && input.value.trim() !== (c.skill_name || "")) {
      await invoke("rename_skill", { skill: c.skill, name: input.value }).catch((err) => sayCopied(String(err)));
      load(true);
    }
    drawBossCasts();
  };
  // (Its own: a click in it, or a key, does nothing to the row it's in.)
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("keydown", (k) => {
    k.stopPropagation();
    if (k.key === "Enter") finish(true);
    if (k.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

// Which boss skills warn in the overlay: as they look (a cast that marks the ground or
// takes 2.5 s or more), always, or never.
let alertMarks = {};
let marksRead = false;
// As the app's rule (main.rs, DANGER_CAST_MS).
const looksDangerous = (c) => c.lands_ms > 0 || c.cast_ms >= 2500;

async function loadAlertMarks() {
  marksRead = true;
  alertMarks = (await invoke("boss_skill_alerts").catch(() => null)) || {};
  if (tab === "boss" && data) GCKit.redraw(drawBossCasts);
}

// Its casts with what's warned of, or how it held up: one of them picked, for this run of the
// app. (Both, where there's room: analysis.css. With only one of them there's no choice.)
const BOSS_VIEWS = ["casts", "held"];
const BOSS_VIEW_KEY = "analysis-boss";
let bossView = "casts";
try {
  bossView = sessionStorage.getItem(BOSS_VIEW_KEY);
} catch {
  // Not remembered, then.
}
if (!BOSS_VIEWS.includes(bossView)) bossView = "casts";
function showBoss(view) {
  bossView = view;
  try {
    sessionStorage.setItem(BOSS_VIEW_KEY, view);
  } catch {
    // Not remembered, then.
  }
}
$("boss-views").addEventListener("click", (e) => {
  const b = e.target.closest("[data-value]");
  if (!b) return;
  showBoss(b.dataset.value);
  drawBossTab();
});

function drawBossTab() {
  const casts = (data.view.boss_casts || []).length > 0;
  // (A fight saved before these were kept: said, where it had a boss.)
  const held = data.hold_up ? heldUpRows().length > 0 : (data.bosses || []).length > 0;
  $("boss-line").hidden = !(casts && held);
  $("tab-boss").dataset.view = casts && (bossView === "casts" || !held) ? "casts" : "held";
  GCKit.pick($("boss-views"), bossView);
  $("held-up-box").hidden = !held;
  drawBossCasts();
  if (held) drawHeld();
  if (!marksRead) loadAlertMarks();
}

const ALERTS = [["auto", null, "Auto"], ["always", true, "On"], ["never", false, "Off"]];
function alertChoice(skill, dangerous) {
  const mark = alertMarks[skill] ?? null;
  const box = el("div", "gk-seg an-alert");
  box.setAttribute("role", "radiogroup");
  box.setAttribute("aria-label", "Warn of it");
  for (const [key, alert, text] of ALERTS) {
    const b = el("button", "", text);
    b.type = "button";
    b.dataset.key = `${skill} ${key}`;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(mark === alert));
    b.title = { auto: `By how a cast looks: ${dangerous ? "it warns of one that marks the ground or takes 2.5 s or more" : "none of these warn"}`, always: "Always warn of it in the overlay", never: "Never warn of it" }[key];
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      await invoke("set_boss_skill_alert", { skill, alert }).catch(() => {});
      loadAlertMarks();
    });
    box.append(b);
  }
  return box;
}

function drawBossCasts() {
  if (naming || !data) return;
  const casts = data.view.boss_casts || [];
  // A fight with no boss casts can still show how the boss held up (drawHeld).
  $("boss-box").hidden = casts.length === 0;
  if (!casts.length) return;
  const moves = new Map();
  for (const c of casts) {
    const m = moves.get(c.skill) || { c, n: 0, dangerous: 0 };
    m.n += 1;
    m.dangerous += looksDangerous(c) ? 1 : 0;
    moves.set(c.skill, m);
  }
  const routine = (c) => c.skill_name === "Attack" || moves.get(c.skill).n >= ROUTINE_CASTS;
  const hidden = casts.filter(routine).length;
  const btn = $("boss-frequent");
  btn.hidden = !hidden;
  btn.setAttribute("aria-checked", String(showFrequent));
  $("boss-frequent-more").textContent = String(hidden);
  if (!moves.has(movePick)) movePick = null;
  drawCastList(casts.filter((c) => showFrequent || !routine(c)), new Set(casts.map((c) => c.boss)).size > 1);
  drawMoves([...moves.values()].sort((a, b) => routine(a.c) - routine(b.c) || b.n - a.n), routine);
}

const moveLabel = (c) => c.skill_name || UNNAMED;

function drawCastList(shown, several) {
  const rows = shown.map((c) => {
    const tr = el("tr", c.stopped ? "gk-low" : "");
    if (c.skill === movePick) tr.setAttribute("aria-current", "true");
    // (Whose it was under it, where there's more than one boss: a column of its own would be
    // half names that are cut.)
    const skill = whoCell(undefined, moveLabel(c), {
      title: `${moveTitle(c.skill_name, c.skill)}. Double-click to name it`,
      under: several ? c.boss : "",
      tag: c.stopped ? el("span", "gk-tag", "Stopped") : null,
    });
    skill.addEventListener("dblclick", () => nameBossSkill(skill, c));
    tr.append(
      el("td", "left", clock(c.at_s * 1000)),
      skill,
      el("td", "", c.cast_ms ? `${(c.cast_ms / 1000).toFixed(1)} s` : "instant"),
      el("td", "", c.lands_ms ? `${(c.lands_ms / 1000).toFixed(1)} s${c.areas > 1 ? `, ${c.areas} areas` : ""}` : "–"),
    );
    return tr;
  });
  if (!rows.length) {
    const tr = el("tr");
    const td = el("td", "text gk-note", "Only routine casts. The switch above shows them.");
    td.colSpan = 4;
    tr.append(td);
    rows.push(tr);
  }
  $("boss-table").className = `gk-table an-t-casts${several ? " several" : ""}`;
  fill("boss-table", [head("Time", { left: true }), head("Move", { left: true }), head("Cast"), head("Lands", { title: "How long after the cast the areas the game marked on the ground hit" })], rows);
}

// A row a move: how often it came, whether it's warned of, and its name to give.
function drawMoves(moves, routine) {
  const box = $("boss-moves");
  GCKit.keep(box, () =>
    box.replaceChildren(
      ...moves.map(({ c, n, dangerous }) => {
        const li = el("li", "gk-r gk-pick");
        li.tabIndex = 0;
        li.dataset.key = `move ${c.skill}`;
        li.setAttribute("aria-current", String(c.skill === movePick));
        li.title = "Mark its casts in the list";
        li.addEventListener("click", () => {
          movePick = movePick === c.skill ? null : c.skill;
          drawBossCasts();
        });
        const who = el("div", "an-move");
        const auto = (alertMarks[c.skill] ?? null) === null;
        const small = el("small", "gk-note", [c.skill_name ? "" : `Skill ${c.skill}`, plural(n, "cast"), routine(c) ? "routine" : "", auto ? (dangerous === n ? "warns" : dangerous ? `warns of ${dangerous}` : "quiet") : ""].filter(Boolean).join(", "));
        who.append(cut(moveLabel(c), "who", moveTitle(c.skill_name, c.skill)), small);
        const pencil = el("button", "gk-btn quiet square row");
        pencil.type = "button";
        pencil.dataset.key = `name ${c.skill}`;
        pencil.title = `Name it (skill ${c.skill})`;
        pencil.setAttribute("aria-label", c.skill_name ? `Name ${c.skill_name}` : `Name skill ${c.skill}`);
        pencil.append(sign("pencil", "small"));
        pencil.addEventListener("click", (e) => {
          e.stopPropagation();
          nameBossSkill(who, c);
        });
        li.append(who, pencil, alertChoice(c.skill, dangerous));
        return li;
      }),
    ),
  );
}

// How the boss held up against each player (counted by the app; holdup.js says from how many
// hits on a rate means much, and what was resisted). A row a player, under their boss's name
// where there are several.
function drawHeld() {
  const rows = heldUpRows();
  const table = $("held-up-table");
  $("held-none").hidden = !!data.hold_up;
  table.hidden = !rows.length;
  const several = new Set(rows.map((r) => r.target)).size > 1;
  const rate = (r, least, what) => {
    if (!r.n) return el("td", "", "–");
    const [lo, hi] = [r.low, r.high].map((x) => `${(x * 100).toFixed(1)}%`);
    const few = r.n < least;
    const td = rateCell(r.k, r.n, { lo: r.low, hi: r.high }, few, `${r.k} of ${r.n} ${what}: the rate likely lies between ${lo} and ${hi}${few ? " (too few hits to read much into)" : ""}`);
    td.append(el("small", "", `${r.k} of ${r.n}`));
    return td;
  };
  const lines = [];
  let of = null;
  for (const r of rows) {
    if (several && r.target !== of) {
      of = r.target;
      const boss = el("tr", "gk-group");
      const td = el("td", "who");
      td.colSpan = 6;
      td.append(cut(name(of)));
      boss.append(td);
      lines.push(boss);
    }
    const tr = pickRow(`${r.target} ${r.player}`, r.player === selection.player, () => selectPlayer(r.player));
    const resisted = el("td", "", String(r.cc_resisted));
    const which = resistedTitle(r);
    resisted.title = which.charAt(0).toUpperCase() + which.slice(1);
    tr.append(
      playerCell(r.player),
      rate(r.parried, HOLD_PARRY_MIN, "hits from the front or side parried"),
      rate(r.crit_back, HOLD_CRIT_MIN, "hits from behind were crits"),
      rate(r.crit_front, HOLD_CRIT_MIN, "hits from the front or side were crits"),
      rate(r.crit_staggered, HOLD_CRIT_MIN, "hits while it was staggered were crits"),
      resisted,
    );
    lines.push(tr);
  }
  fill("held-up-table", [head("Player", { left: true }), head("Parried"), head("Crit from behind"), head("Crit front or side"), head("Crit staggered"), head("Resisted", { title: "Stuns, knockdowns and the like of theirs that it resisted" })], lines);
  // Skills that crit on every hit of a player's since the meter started: left out of their
  // crits from 30 hits on, named as left in below that.
  const names = (list) => [...new Set((list || []).map(skillName))].join(", ");
  const { sure_crits: sure, maybe_crits: maybe } = data.hold_up || {};
  $("held-up-left-out").textContent = [
    (sure || []).length ? `Left out of crits, as they crit on every hit: ${names(sure)}.` : "",
    (maybe || []).length ? `Left in, as they crit on every hit but too few times to tell: ${names(maybe)}.` : "",
  ].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------- deaths

let deathPick = 0;
let deathHover = null;
let stripHover = null;

// When a death is on the analysis's timelines (ms from the fight's first counted hit).
const deathMs = (d) => (d.t_ms != null ? d.t_ms : d.at_s * 1000);

// What a mob's move is called: as the recaps, casts and tallies name it (our label for the
// move, or the cast it's of), else the skill table's unless that's only "Attack".
function moveName(skill) {
  for (const d of data.view.deaths || []) {
    if (d.skill === skill && d.skill_name) return d.skill_name;
    for (const h of d.hits || []) if (h.skill === skill && h.skill_name) return h.skill_name;
    for (const c of d.casts || []) if (c.skill === skill && c.skill_name) return c.skill_name;
  }
  const row = ((data.killers && data.killers.rows) || []).find((r) => r.skill === skill);
  if (row && row.name) return row.name;
  const m = data.skills[skill];
  return m && m.name && m.name !== "Attack" ? m.name : UNNAMED;
}

// The healing classes: Cleric and Chanter.
const HEALERS = [17, 18];
// Deaths this close together are one moment.
const TOGETHER_S = 5;

// What was going on around a death, from the rest of the fight.
function deathContext(d) {
  const deaths = data.view.deaths || [];
  const dead = (id, at) => deaths.some((o) => o.entity === id && o.at_s < at && !(o.revived_after_s != null && o.at_s + o.revived_after_s <= at));
  const healers = [...data.view.players, ...data.view.healing].filter((p, i, all) => HEALERS.includes(p.class_code) && all.findIndex((q) => q.id === p.id) === i);
  const cause = (d.casts || []).find((c) => c.killed) || null;
  const blow = killingBlow(d);
  return {
    together: deaths.filter((o) => o !== d && Math.abs(o.at_s - d.at_s) <= TOGETHER_S).length,
    healers: healers.length,
    healersUp: healers.filter((p) => p.id !== d.entity && !dead(p.id, d.at_s)).length,
    cause,
    blow,
    overkill: blow && d.hp_before != null ? Math.max(0, blow.amount - d.hp_before) : null,
  };
}

// The killing blow: the killing hit and the hits that landed with it (a move's several
// hits land at once), in all, as the meter marks them; null when nothing hit them at the
// end. A fight saved by v0.58.0 doesn't say (its `blow_checked` is false, its `blow` null):
// there, the last hit of the killing skill (else the last hit) and those in its moment, a
// death with no skill only if they took all the HP they had within the second before it.
// (ui-tests/deaths.test.mjs runs this.)
function killingBlow(d) {
  const hits = d.hits || [];
  if (d.blow_checked) return d.blow == null ? null : { amount: d.blow, hits: d.blow_hits || 1 };
  let kill = null;
  for (let i = hits.length - 1; i >= 0 && !kill; i--) if (hits[i].skill === d.skill) kill = hits[i];
  kill = kill || hits[hits.length - 1] || null;
  if (!kill) return null;
  const moment = hits.filter((h) => Math.abs(h.before_s - kill.before_s) <= 0.01);
  const amount = moment.reduce((sum, h) => sum + h.amount, 0);
  if (!d.skill && !(kill.before_s <= 1 && d.hp_before != null && amount >= d.hp_before)) return null;
  return { amount, hits: moment.length };
}

// Where they stood from the boss, in words.
function standText(p) {
  if (!p) return null;
  const side = p.angle == null ? "" : p.angle <= 60 ? "in front of it" : p.angle >= 120 ? "behind it" : "beside it";
  return [`${p.distance_m.toFixed(p.distance_m < 10 ? 1 : 0)} m`, side];
}

function drawDeaths() {
  const deaths = data.view.deaths || [];
  $("deaths-none").hidden = deaths.length > 0;
  $("deaths-strip-box").hidden = $("deaths-box").hidden = !deaths.length;
  if (!deaths.length) return;
  deathPick = Math.min(deathPick, deaths.length - 1);
  // The death on show is one of the player's who's picked, if they had any.
  const died = deaths.some((d) => d.entity === selection.player);
  if (died && deaths[deathPick].entity !== selection.player) deathPick = deaths.findIndex((d) => d.entity === selection.player);
  sayInstead("recap-instead", died ? "" : `${name(selection.player)} didn't die. Showing ${deaths[deathPick].name}.`);
  // (Whose move it was only where there's more than one killer: it's the boss, else.)
  const several = new Set(deaths.map((d) => d.killer).filter(Boolean)).size > 1;
  const list = $("deaths-table");
  GCKit.keep(list, () =>
    list.replaceChildren(
      ...deaths.map((d, i) => {
        const b = el("button", "gk-item");
        b.type = "button";
        b.dataset.key = String(i);
        b.setAttribute("aria-current", String(i === deathPick));
        const main = el("span", "main");
        const move = killedBy(d);
        const small = el("small", "", [move, several || !move ? d.killer : ""].filter(Boolean).join(", ") || "Not known");
        small.title = [move, d.killer].filter(Boolean).join(", ") || "What killed them isn't known";
        main.append(cut(d.name), small);
        b.append(el("span", "gk-count", clock(d.at_s * 1000)), main);
        b.addEventListener("click", () => pickDeath(i));
        return b;
      }),
    ),
  );
  drawKillers();
  drawRecap(deaths[deathPick]);
  drawDeathStrip();
}

const killedBy = (d) => d.skill_name || (d.skill ? UNNAMED : "");

// A death picked is its player picked, for the whole page.
function pickDeath(i) {
  deathPick = i;
  deathHover = null;
  const { entity } = data.view.deaths[i];
  if (entity === selection.player) drawDeaths();
  else selectPlayer(entity);
}

// Someone picked in the head while the deaths are on show: their first death, or the next of
// theirs if one of them is up.
function deathOf(id) {
  const theirs = (data.view.deaths || []).map((d, i) => (d.entity === id ? i : -1)).filter((i) => i >= 0);
  if (theirs.length) deathPick = theirs[(theirs.indexOf(deathPick) + 1) % theirs.length];
  deathHover = null;
}

// What killed, most deaths first: in this fight, and over the session's fights against the
// boss when there are others.
function drawKillers() {
  const k = data.killers || { fights: 1, deaths: 0, rows: [] };
  const session = k.fights > 1;
  $("killers-legend").title = session ? `${plural(k.deaths, "death")} in ${k.fights} fights against it this session` : "";
  $("killers-box").hidden = !k.rows.length;
  if (!k.rows.length) return;
  fill(
    "killers-table",
    [head("Move", { left: true }), head("Here", { title: "Deaths in this fight" }), ...(session ? [head("Session", { title: `Deaths in ${k.fights} fights against it` }), head("Fights", { title: `In how many of the ${k.fights} it killed someone` })] : [])],
    k.rows
      .filter((r) => session || r.here)
      .slice(0, 12)
      .map((r) => {
        const tr = el("tr");
        const move = whoCell(undefined, r.skill ? r.name || UNNAMED : "Not known", r.skill ? { title: moveTitle(r.name, r.skill) } : {});
        tr.append(move, el("td", r.here ? "main" : "", r.here ? String(r.here) : "–"));
        if (session) tr.append(el("td", "", String(r.deaths)), el("td", "", `${r.fights} of ${k.fights}`));
        return tr;
      }),
  );
}

// When a boss's cast began, in ms from the fight's first hit. The casts' clock starts with the
// boss's own fight: a moment before that hit, or well after it when other mobs were hit first.
// Older fights don't say when, only how far the clock had got by the last hit, and theirs never
// started after the first.
function bossCastMs(view, cast) {
  if (view.boss_zero_us != null) return (view.boss_zero_us - view.start_us) / 1000 + cast.at_s * 1000;
  const lead = view.boss_now_s != null ? Math.max(0, view.boss_now_s - view.duration_s) : 0;
  return (cast.at_s - lead) * 1000;
}

// The fight from end to end: the boss's HP, each death (the picked one bright), and the
// casts the overlay warns of along the top.
function drawDeathStrip() {
  const box = $("deaths-strip");
  const canvas = box.querySelector("canvas");
  const deaths = data.view.deaths || [];
  const { ctx, width, height } = setupCanvas(canvas, 4.6 * fontPx());
  ctx.clearRect(0, 0, width, height);
  const fs = fontPx();
  const left = 0.5 * fs;
  const right = width - 0.5 * fs;
  const top = 0.9 * fs;
  const bottom = height - 1.4 * fs;
  const { endMs, hp } = counted();
  const end = Math.max(endMs, ...deaths.map(deathMs), 1000);
  const x = (t) => left + ((right - left) * t) / end;
  ctx.strokeStyle = css("--rule");
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, Math.round(top) + 0.5, right - left - 1, bottom - top);
  if (hp) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    drawHpArea(ctx, hp, x, (f) => bottom - (bottom - top) * f, endMs, 0.22, css("--faint"));
    ctx.restore();
  }
  ctx.fillStyle = css("--warn");
  for (const c of data.view.boss_casts || []) {
    if (!(c.cast_ms >= 2500 || c.lands_ms > 0)) continue;
    const t = bossCastMs(data.view, c);
    if (t >= 0 && t <= end) ctx.fillRect(Math.round(x(t)), top - 0.45 * fs, 2, 0.4 * fs);
  }
  ctx.font = canvasFont(0.8);
  ctx.fillStyle = css("--faint");
  ctx.textBaseline = "top";
  const step = timeStep(end, right - left);
  for (let t = 0; t <= end; t += step) {
    const near = x(t) > right - 2 * fs;
    ctx.textAlign = near ? "right" : t ? "center" : "left";
    ctx.fillText(clock(t), near ? right : x(t), bottom + 3);
  }
  // Each death a mark: ones at the same moment side by side would hide each other, so
  // they stack from the bottom.
  const marks = deaths.map((d, i) => ({ d, i, x: x(deathMs(d)) }));
  const lanes = [];
  for (const m of marks) {
    let lane = lanes.findIndex((lastX) => m.x - lastX >= 5);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = m.x;
    m.lane = lane;
  }
  const laneH = Math.min(1.5 * fs, (bottom - top) / Math.max(1, lanes.length));
  const hovered = stripHover != null ? marks.reduce((a, m) => (Math.abs(m.x - stripHover) < Math.abs(a.x - stripHover) ? m : a), marks[0]) : null;
  const near = hovered && Math.abs(hovered.x - stripHover) <= 10 ? hovered : null;
  for (const m of marks) {
    const on = m.i === deathPick;
    ctx.fillStyle = on ? css("--text") : m === near ? css("--accent-2") : css("--bad");
    const y1 = bottom - m.lane * laneH;
    ctx.fillRect(Math.round(m.x) - (on ? 1.5 : 1), y1 - laneH + 1, on ? 3 : 2, laneH - 2);
  }
  box.dataset.near = near ? String(near.i) : "";
  const tip = box.querySelector(".tooltip");
  if (near) {
    tip.replaceChildren(el("div", "gk-tip-head", `${near.d.name}, ${clock(near.d.at_s * 1000)}`), el("div", "", killedBy(near.d) || "Not known"));
    tip.hidden = false;
    placeTooltip(tip, box, near.x, top);
  } else {
    tip.hidden = true;
  }
  canvas.style.cursor = near ? "pointer" : "";
}

// The death in a sentence: what hit, for how much, and what they had left.
function deathSaid(d, c) {
  const move = d.skill_name || (d.skill || c.blow ? "An unnamed move" : "");
  if (!c.blow) return move ? `Killed by ${d.skill_name || "an unnamed move"}${d.killer ? `, from ${d.killer}` : ""}.` : "What killed them isn't known.";
  const hits = c.blow.hits > 1 ? ` in ${c.blow.hits} hits at once` : "";
  const had = d.hp_before != null ? `. They had ${fmt(d.hp_before)} HP left${c.overkill ? `, ${fmt(c.overkill)} too little` : ""}` : "";
  return `${move} hit for ${fmt(c.blow.amount)}${hits}${had}.`;
}

function drawRecap(d) {
  const c = deathContext(d);
  $("recap-legend").textContent = `${d.name}, ${clock(d.at_s * 1000)}`;
  $("recap-legend").title = d.name;
  $("recap-said").textContent = deathSaid(d, c);
  $("recap-said").title = d.skill ? moveTitle(d.skill_name, d.skill) : "";
  $("recap-tiles").replaceChildren(
    fig(`${d.time_to_death_s.toFixed(1)}s`, "Time to death", "since full HP"),
    fig(fmt(d.direct + d.over_time), "Taken", d.over_time ? `${fmt(d.over_time)} over time` : "all direct", { title: `${fmt(d.direct)} direct, ${fmt(d.over_time)} over time` }),
    fig(fmt(d.healed), "Healed", c.healers ? `${c.healersUp} of ${plural(c.healers, "healer")} up` : "in that time"),
    fig(d.boss_hp != null ? `${(d.boss_hp * 100).toFixed(1)}%` : "–", "Boss HP", "at the time"),
  );

  // In words: the move, the cast it came from and whether the overlay warns of it, and
  // who went with them.
  const facts = $("recap-facts");
  facts.replaceChildren();
  const fact = (label, text, cls = "") => {
    const dd = el("dd", cls, text);
    facts.append(el("dt", "", label), dd);
    return dd;
  };
  if (c.cause) {
    const k = c.cause;
    const what = k.skill_name || "An unnamed move";
    const cast = k.cast_ms ? `a ${(k.cast_ms / 1000).toFixed(1)} s cast` : "no cast time";
    const marked = k.areas ? `, ${k.areas} marked ${k.areas === 1 ? "spot" : "spots"} landing ${(k.lands_ms / 1000).toFixed(1)} s on` : "";
    fact("From", `${what}, begun ${k.before_s.toFixed(1)} s before: ${cast}${marked}`);
    const warned = fact("Warning", "");
    warned.append(el("span", `gk-state ${k.warned ? "ok" : "warn"}`, k.warned ? "The overlay warns of this cast" : "The overlay doesn't warn of this cast"));
    if (!k.warned && !$("boss-tab").hidden) {
      const set = el("button", "gk-btn small", "Set in Boss");
      set.type = "button";
      set.title = "Choose there whether the overlay warns of it";
      set.addEventListener("click", () => {
        movePick = k.skill;
        showBoss("casts");
        openTab("boss");
        // Its row in sight, and the keys on it.
        const row = [...$("boss-moves").children].find((li) => li.dataset.key === `move ${k.skill}`);
        if (!row) return;
        for (const box of ["boss-moves", "scroll"]) GCKit.show($(box), row);
        row.focus({ preventScroll: true });
      });
      warned.append(set);
    }
  } else if (d.window_s && d.skill) {
    fact("From", "No boss cast seen for it (a helper's, or one with no cast message)");
  }
  if (d.mechanic) fact("During", d.mechanic);
  if (d.window_s && d.skill) {
    const reached = d.also_hit + d.also_avoided;
    fact("The same move", reached ? `Hit ${d.also_hit} more and ${d.also_avoided} avoided it, of ${plural(reached, "other")} it reached` : "Reached nobody else");
  }
  const place = standText(d.place);
  if (place) fact("They stood", `${place[0]} from the boss${place[1] ? `, ${place[1]}` : ""}`);
  if (c.together) fact("With them", `${plural(c.together, "more death")} within ${TOGETHER_S} s`);
  // What was on them as they died, mobs' first (fights saved by v0.58.0 have none).
  const on = (d.effects || []).map((x) => `${x.name || `#${x.effect}`}${x.stacks > 1 ? ` ×${x.stacks}` : ""}${x.from_mob ? " (a mob's)" : ""}`);
  if (on.length) fact("On them", on.join(", "));
  fact("Back up", d.revived_after_s != null ? `After ${d.revived_after_s.toFixed(1)} s` : "Not in this fight");

  const hits = d.hits || [];
  // (Whose hits: said once where they're all of one, else in the rows.)
  const from = new Set(hits.map((h) => h.from));
  const several = from.size > 1;
  $("recap-from").textContent = from.size === 1 ? `All from ${hits[0].from}` : "";
  const table = $("recap-hits");
  table.className = `gk-table an-t-hits${several ? " several" : ""}`;
  table.hidden = !hits.length;
  if (!hits.length) $("recap-from").textContent = "None seen on them before this";
  fill(
    "recap-hits",
    [head("Before", { left: true }), head("Move", { left: true }), head("Damage"), head("HP after"), head("", { className: "an-bar" })],
    hits.map((h, i) => {
      const tr = el("tr");
      const last = i === hits.length - 1;
      const how = [h.dot ? "over time" : "", h.reflected ? "reflected" : ""].filter(Boolean).join(", ");
      const move = whoCell(undefined, h.skill_name || UNNAMED, { title: moveTitle(h.skill_name, h.skill), under: several ? h.from : "", tag: how ? el("span", "gk-note", how) : null });
      tr.append(
        el("td", "left", `${h.before_s.toFixed(1)} s`),
        move,
        el("td", last ? "best gk-bad" : "main", fmt(h.amount)),
        el("td", "", h.hp == null ? "–" : fmt(h.hp)),
        h.hp == null || !d.max_hp ? el("td", "an-bar") : barCell(h.hp / d.max_hp, "var(--bad)"),
      );
      return tr;
    }),
  );
  const heal = d.last_heal;
  $("recap-heal").textContent = heal
    ? `Last heal: ${heal.skill_name || "an unnamed one"} from ${heal.from}, ${heal.before_s.toFixed(1)} s before (${fmt(heal.amount)}).`
    : "No heals on them in this fight.";

  drawDeathChart(d);
}

// What a death's timeline shows, with times in seconds before the death.
function deathEvents(d) {
  const at = deathMs(d);
  const from = at - d.window_s * 1000;
  const inWindow = (t) => t >= from - 1 && t <= at + 250;
  const before = (t) => (at - t) / 1000;
  const hits = data.taken.filter((h) => h.target === d.entity && inWindow(h.t)).map((h) => ({ s: before(h.t), amount: h.damage, skill: h.skill, from: h.player, dot: (h.flags & 0x20) !== 0, reflected: (h.flags & HIT.REFLECTED) !== 0 }));
  const heals = data.heals.filter((h) => h.target === d.entity && inWindow(h.t)).map((h) => ({ s: before(h.t), amount: h.damage, skill: h.skill, from: h.player }));
  // What mobs put on them (a bleed, a knock-down, a mark): one lane per effect.
  const lanes = new Map();
  for (const e of data.effects) {
    if (e.target !== d.entity || e.end < from || e.start > at || !(e.source in data.mob_types)) continue;
    // By the name you gave it, else as the move that put it there is called.
    const own = effectMeta(e.effect);
    const label = own && own.own && own.name ? own.name : e.skill != null ? moveName(e.skill) : effectLabel(e);
    const key = label === UNNAMED ? e.skill : label;
    if (!lanes.has(key)) lanes.set(key, { label, spans: [] });
    lanes.get(key).spans.push({ from: Math.min(d.window_s, before(e.start)), to: Math.max(0, before(e.end)) });
  }
  return { hits, heals, effects: [...lanes.values()].slice(0, 5) };
}

// A death's timeline: their HP (and shield) from the last full HP to the death, each hit
// and heal on it, and under it the boss's casts and what mobs had put on them.
function drawDeathChart(d) {
  const box = $("death-chart");
  box.hidden = !(d.window_s > 0 && (d.hp || []).length);
  $("death-chart-note").hidden = !box.hidden;
  if (box.hidden) return;
  const ev = deathEvents(d);
  const casts = (d.casts || []).filter((c) => c.before_s <= d.window_s + (c.cast_ms + c.lands_ms) / 1000);
  // Casts that overlap take a lane each.
  const castLanes = [];
  for (const c of casts) {
    const endS = c.before_s - Math.max(0.6, (c.cast_ms + c.lands_ms) / 1000);
    let lane = castLanes.findIndex((free) => c.before_s <= free);
    if (lane < 0) lane = castLanes.length;
    castLanes[lane] = endS;
    c.lane = Math.min(lane, 2);
  }
  const fs = fontPx();
  const laneH = 1.35 * fs;
  const nCast = casts.length ? Math.min(3, castLanes.length) : 0;
  const plotH = 11 * fs;
  const top = 1.2 * fs;
  const height = top + plotH + (nCast ? nCast * laneH + 0.5 * fs : 0) + (ev.effects.length ? ev.effects.length * laneH + 0.5 * fs : 0) + 1.6 * fs;
  const { ctx, width } = setupCanvas(box.querySelector("canvas"), height);
  ctx.clearRect(0, 0, width, height);
  const left = 3.6 * fs;
  const right = width - 0.9 * fs;
  const bottom = top + plotH;
  const span = d.window_s;
  const x = (s) => right - ((right - left) * Math.max(0, Math.min(span, s))) / span;
  const shieldAt = (s) => {
    let v = 0;
    for (const p of d.shield || []) if (p.before_s >= s) v = p.v;
    return v;
  };
  const max = Math.max(d.max_hp || 0, ...d.hp.map((p) => p.v + shieldAt(p.before_s)), 1);
  const y = (v) => bottom - (plotH * Math.min(v, max)) / max;

  // Grid: HP in quarters of the max, time every few seconds.
  ctx.font = canvasFont();
  ctx.lineWidth = 1;
  ctx.textBaseline = "middle";
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    ctx.strokeStyle = css("--line-faint");
    ctx.beginPath();
    ctx.moveTo(left, Math.round(y(max * f)) + 0.5);
    ctx.lineTo(right, Math.round(y(max * f)) + 0.5);
    ctx.stroke();
    ctx.fillStyle = css("--faint");
    ctx.textAlign = "right";
    ctx.fillText(fmtAxis(max * f), left - 6, y(max * f));
  }
  const all = top + plotH + (nCast ? nCast * laneH + 0.5 * fs : 0) + (ev.effects.length ? ev.effects.length * laneH + 0.5 * fs : 0);
  const step = timeStep(span * 1000, right - left) / 1000;
  ctx.textBaseline = "top";
  for (let s = 0; s <= span; s += step) {
    ctx.fillStyle = css("--faint");
    ctx.textAlign = s === 0 ? "right" : "center";
    ctx.fillText(s === 0 ? "Death" : `-${s.toFixed(step < 1 ? 1 : 0)} s`, s === 0 ? right : x(s), all + 4);
  }

  // The shield on top of the HP, then the HP itself: steps, each lasting until the next.
  const pts = d.hp;
  const path = (extra) => {
    ctx.beginPath();
    pts.forEach((p, i) => {
      const v = p.v + (extra ? shieldAt(p.before_s) : 0);
      if (i) ctx.lineTo(x(p.before_s), y(pts[i - 1].v + (extra ? shieldAt(pts[i - 1].before_s) : 0)));
      else ctx.moveTo(x(p.before_s), y(v));
      ctx.lineTo(x(p.before_s), y(v));
    });
    const lastP = pts[pts.length - 1];
    ctx.lineTo(x(0), y(lastP.v + (extra ? shieldAt(0) : 0)));
  };
  const area = () => {
    ctx.lineTo(x(0), y(0));
    ctx.lineTo(x(pts[0].before_s), y(0));
    ctx.closePath();
  };
  if ((d.shield || []).some((p) => p.v > 0)) {
    // (Down to the HP and no further: that has a colour of its own.)
    path(true);
    for (let i = pts.length - 1; i >= 0; i--) {
      ctx.lineTo(x(i === pts.length - 1 ? 0 : pts[i + 1].before_s), y(pts[i].v));
      ctx.lineTo(x(pts[i].before_s), y(pts[i].v));
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
    ctx.fill();
  }
  path(false);
  area();
  ctx.fillStyle = css("--bad");
  ctx.globalAlpha = 0.26;
  ctx.fill();
  ctx.globalAlpha = 1;
  path(false);
  ctx.strokeStyle = css("--bad");
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Heals: a mark rising from the floor. Hits: a mark from the top, the biggest named.
  ctx.lineWidth = 2;
  ctx.strokeStyle = css("--ok");
  for (const h of ev.heals) {
    ctx.beginPath();
    ctx.moveTo(Math.round(x(h.s)) + 0.5, bottom);
    ctx.lineTo(Math.round(x(h.s)) + 0.5, bottom - Math.max(4, (plotH * 0.3 * Math.min(h.amount, max)) / max));
    ctx.stroke();
  }
  ctx.strokeStyle = css("--text");
  ctx.lineWidth = 1;
  const lastHit = ev.hits.reduce((a, h) => (!a || h.s <= a.s ? h : a), null);
  for (const h of ev.hits) {
    // (The killing blow in red.)
    ctx.strokeStyle = h === lastHit ? css("--bad") : css("--text");
    ctx.lineWidth = h === lastHit ? 2 : 1;
    ctx.globalAlpha = h.dot ? 0.35 : 0.8;
    ctx.beginPath();
    ctx.moveTo(Math.round(x(h.s)) + 0.5, top);
    ctx.lineTo(Math.round(x(h.s)) + 0.5, top + Math.max(4, (plotH * 0.3 * Math.min(h.amount, max)) / max));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const named = [...ev.hits].sort((a, b) => b.amount - a.amount).slice(0, 5).sort((a, b) => b.s - a.s);
  ctx.font = canvasFont(0.8);
  ctx.textBaseline = "bottom";
  let freeFrom = left;
  for (const h of named) {
    const label = `${fmt(h.amount)} ${moveName(h.skill)}`;
    const w = ctx.measureText(label).width;
    const lx = Math.max(freeFrom, Math.min(right - w, x(h.s) - w / 2));
    if (lx + w > right) continue;
    ctx.fillStyle = css("--muted");
    ctx.textAlign = "left";
    ctx.fillText(label, lx, top - 2);
    freeFrom = lx + w + 0.6 * fs;
  }
  // The death.
  ctx.strokeStyle = css("--text");
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(right, top);
  ctx.lineTo(right, all);
  ctx.stroke();

  // The boss's casts: solid while it's cast, lighter until it lands; red the one that
  // killed, amber the ones the overlay warns of.
  let ly = bottom + 0.5 * fs;
  ctx.textBaseline = "middle";
  ctx.font = canvasFont(0.8);
  if (nCast) {
    ctx.fillStyle = css("--faint");
    ctx.textAlign = "right";
    ctx.fillText("Casts", left - 6, ly + (nCast * laneH) / 2);
    for (const c of casts) {
      const colour = c.killed ? css("--bad") : c.warned ? css("--warn") : css("--muted");
      const yy = ly + c.lane * laneH + 2;
      const x0 = x(c.before_s);
      const x1 = x(c.before_s - c.cast_ms / 1000);
      const x2 = x(c.before_s - (c.cast_ms + c.lands_ms) / 1000);
      ctx.fillStyle = colour;
      ctx.globalAlpha = c.stopped ? 0.35 : 0.85;
      ctx.fillRect(x0, yy, Math.max(3, x1 - x0), laneH - 4);
      ctx.globalAlpha = 0.35;
      ctx.fillRect(x1, yy, Math.max(0, x2 - x1), laneH - 4);
      ctx.globalAlpha = 1;
      c.box = [x0, yy, Math.max(3, x2 - x0), laneH - 4];
    }
    // Their names, where there's room after each.
    const byLane = [0, 1, 2].map((n) => casts.filter((c) => c.lane === n));
    for (const lane of byLane) {
      lane.forEach((c, i) => {
        const label = c.skill_name || UNNAMED;
        const startX = c.box[0] + c.box[2] + 4;
        const room = (lane[i + 1] ? lane[i + 1].box[0] : right) - startX - 4;
        if (ctx.measureText(label).width > room) return;
        ctx.fillStyle = c.killed ? css("--text") : css("--muted");
        ctx.textAlign = "left";
        ctx.fillText(label, startX, c.box[1] + (laneH - 4) / 2);
      });
    }
    ly += nCast * laneH + 0.5 * fs;
  }
  for (const e of ev.effects) {
    ctx.fillStyle = css("--debuff");
    ctx.globalAlpha = 0.7;
    let firstX = right;
    for (const s of e.spans) {
      const x0 = x(s.from);
      ctx.fillRect(x0, ly + 2, Math.max(2, x(s.to) - x0), laneH - 4);
      firstX = Math.min(firstX, x0);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = css("--faint");
    ctx.textAlign = "right";
    const label = e.label.length > 22 ? `${e.label.slice(0, 21)}…` : e.label;
    ctx.fillText(label, Math.max(left - 6, Math.min(firstX - 6, right)), ly + laneH / 2);
    ly += laneH;
  }

  // Under the pointer: the time, their HP then, and what happened within a quarter second.
  const tip = box.querySelector(".tooltip");
  if (deathHover != null && deathHover >= left && deathHover <= right) {
    const s = ((right - deathHover) / (right - left)) * span;
    ctx.strokeStyle = css("--muted");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(deathHover) + 0.5, top);
    ctx.lineTo(Math.round(deathHover) + 0.5, all);
    ctx.stroke();
    let hp = pts[0].v;
    for (const p of pts) if (p.before_s >= s) hp = p.v;
    const row = tipRow;
    tip.replaceChildren(el("div", "gk-tip-head", s < 0.05 ? "The death" : `${s.toFixed(1)} s before`), row("HP", `${fmt(hp)}${d.max_hp ? `, ${Math.round((hp / d.max_hp) * 100)}%` : ""}`));
    const shield = shieldAt(s);
    if (shield) tip.append(row("Shield", fmt(shield)));
    const nearS = Math.max(0.25, (span / (right - left)) * 4);
    for (const h of ev.hits.filter((h) => Math.abs(h.s - s) <= nearS).slice(-6)) tip.append(row(`${moveName(h.skill)}${h.dot ? " (over time)" : ""}${h.reflected ? " (reflected)" : ""}`, `-${fmt(h.amount)}`, "gk-bad"));
    for (const h of ev.heals.filter((h) => Math.abs(h.s - s) <= nearS).slice(-4)) tip.append(row(`${skillName(h.skill)}, ${name(h.from)}`, `+${fmt(h.amount)}`, "gk-ok"));
    for (const c of casts.filter((c) => s <= c.before_s && s >= c.before_s - Math.max(0.3, (c.cast_ms + c.lands_ms) / 1000))) {
      tip.append(row(c.skill_name || UNNAMED, c.cast_ms ? `${(c.cast_ms / 1000).toFixed(1)} s cast${c.warned ? ", warned of" : ""}` : c.warned ? "warned of" : "cast"));
    }
    tip.hidden = false;
    placeTooltip(tip, box, deathHover, top + 10);
  } else {
    tip.hidden = true;
  }
}

function selectPlayer(id) {
  selection.player = remembered = id;
  invoke("analysis_pick", { player: id }).catch(() => {});
  render();
}

function setTarget(id) {
  target = id;
  derived = derive();
  zoom.rotation = null;
  zoom.buffs = null;
  render();
}

// How long the last full fetch and redraw took: a long live fight is fetched less often
// so the window never spends more than about a tenth of its time on it.
let loadMs = 0;

// Not the page being looked at in the launcher: nothing is asked for then.
const away = () => IN_SHELL && document.hidden;

// Someone in the fight: the player chosen, or you if they aren't in it.
function settlePlayer() {
  // Healers who dealt no damage can be picked too, and whoever took some.
  const ids = data.view.players.map((p) => p.id);
  const kept = [...ids, ...[data.view.healing, data.view.taken, data.uptime && data.uptime.players].flatMap((l) => (l || []).map((p) => p.id)), ...(data.view.deaths || []).map((d) => d.entity)];
  if (kept.includes(selection.player)) return;
  const self = data.view.players.find((p) => p.is_self);
  selection.player = self ? self.id : ids[0];
}

async function load(force) {
  // (No stamp, so that a page left before it comes loads it when it's shown again.)
  if (force) stamp = "";
  if (away()) return;
  const { fight, run } = selection;
  // Another fight was chosen while this one was on its way: that one has a load of its own.
  const passed = () => fight !== selection.fight || String(run) !== String(selection.run);
  try {
    const s = await invoke("analysis_stamp", { fight, run });
    if (passed() || away() || s === stamp) return;
    stamp = s;
    const started = performance.now();
    const d = await invoke("analysis_data", { fight, run });
    if (passed()) return;
    data = d || null;
    wholeFight = null;
    noAnswer = failed = "";
    if (opening) {
      opening = false;
      selection.player = remembered;
      target = zoom.rotation = zoom.buffs = null;
      deathPick = 0;
    }
    if (data) {
      if (target != null && !data.hits.some((h) => h.target === target)) target = null;
      derived = derive();
      settlePlayer();
    }
    GCKit.redraw(render);
    loadMs = performance.now() - started;
  } catch (e) {
    if (passed()) return;
    // (No stamp: it's read again the next time it's asked for.)
    stamp = "";
    noAnswer = "This fight couldn't be read";
    failed = String(e);
    GCKit.redraw(render);
  }
}

// A fight that's on show stays there when it (or the one asked for) couldn't be read.
function drawSaid() {
  $("said").hidden = !(data && failed);
  $("said-what").textContent = data && failed ? `The fight couldn't be read, so this is from before: ${failed}` : "";
}
$("said-again").addEventListener("click", () => load(true));

function openTab(which) {
  tab = which;
  try {
    sessionStorage.setItem(TAB_KEY, tab);
  } catch {
    // Not remembered, then.
  }
  render();
}
for (const b of document.querySelectorAll("#tabs [data-tab]")) {
  b.addEventListener("click", () => openTab(b.dataset.tab));
}

$("dps-chart").querySelector("canvas").addEventListener("mousemove", (e) => {
  dpsHover = e.offsetX;
  drawDpsChart();
  e.target.style.cursor = lineAt($("dps-chart"), e.offsetX, e.offsetY) ? "pointer" : "";
});
$("dps-chart").querySelector("canvas").addEventListener("click", (e) => {
  const s = lineAt($("dps-chart"), e.offsetX, e.offsetY);
  if (s) selectPlayer(s.id);
});
$("dps-chart").querySelector("canvas").addEventListener("mouseleave", () => {
  dpsHover = null;
  drawDpsChart();
});

// The deaths tab's two charts: what's under the pointer on a death's timeline; a death
// picked on the fight's strip.
{
  const chart = $("death-chart").querySelector("canvas");
  chart.addEventListener("mousemove", (e) => {
    deathHover = e.offsetX;
    const d = (data.view.deaths || [])[deathPick];
    if (d) drawDeathChart(d);
  });
  chart.addEventListener("mouseleave", () => {
    deathHover = null;
    const d = data && (data.view.deaths || [])[deathPick];
    if (d) drawDeathChart(d);
  });
  const strip = $("deaths-strip").querySelector("canvas");
  strip.addEventListener("mousemove", (e) => {
    stripHover = e.offsetX;
    drawDeathStrip();
  });
  strip.addEventListener("mouseleave", () => {
    stripHover = null;
    if (data) drawDeathStrip();
  });
  strip.addEventListener("click", () => {
    const near = $("deaths-strip").dataset.near;
    if (near) pickDeath(Number(near));
  });
}

for (const k of ["healing", "taken"]) {
  const canvas = $(`${k}-chart`).querySelector("canvas");
  canvas.addEventListener("mousemove", (e) => {
    flowHover[k] = e.offsetX;
    drawFlow(k);
    e.target.style.cursor = lineAt($(`${k}-chart`), e.offsetX, e.offsetY) ? "pointer" : "";
  });
  canvas.addEventListener("mouseleave", () => {
    flowHover[k] = null;
    if (data) drawFlow(k);
  });
  canvas.addEventListener("click", (e) => {
    const s = lineAt($(`${k}-chart`), e.offsetX, e.offsetY);
    if (s) selectPlayer(s.id);
  });
}

// ---------------------------------------------------------------- copy (Discord)

const COPY_ROWS = 10;

// Columns a string takes in a monospace font: CJK and other wide characters take two.
function displayWidth(s) {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    w += c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || c >= 0x20000) ? 2 : 1;
  }
  return w;
}

// Cuts to `width` columns, then pads to exactly that.
function fitColumns(s, width) {
  let out = "";
  for (const ch of s) {
    if (displayWidth(out + ch) > width) break;
    out += ch;
  }
  return out + " ".repeat(width - displayWidth(out));
}

function fightTitle() {
  const v = data.view;
  if (data.run) return `${data.place ? [data.place.name, data.place.mode].filter(Boolean).join(" ") : "Dungeon"} run`;
  const boss = v.target_boss || (v.target_id != null && data.bosses.includes(v.target_id)) ? "BOSS " : "";
  const more = v.target_count > 1 ? ` +${v.target_count - 1}` : "";
  return `${boss}${name(v.target_id) || v.target || "?"}${more}`;
}

function fightWhen() {
  return new Date(data.ended_ms || Date.now()).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

// The fight as a Discord message: a title line and a monospace table in a code block.
function summaryText() {
  const v = data.view;
  const rows = v.players.slice(0, COPY_ROWS);
  const nameW = Math.min(18, Math.max(6, ...rows.map((p) => displayWidth(name(p.id)))));
  const lines = [];
  lines.push(` #  ${fitColumns("player", nameW)}     dps   damage  share   crit`);
  rows.forEach((p, i) => {
    const crit = p.hits ? `${Math.round((p.outcomes.crits / p.hits) * 100)}%` : "–";
    lines.push(
      `${String(i + 1).padStart(2)}  ${fitColumns(name(p.id), nameW)}  ${fmt(p.dps).padStart(6)}  ${fmt(p.damage).padStart(7)}  ${`${(p.share * 100).toFixed(1)}%`.padStart(5)}  ${crit.padStart(5)}`,
    );
  });
  if (v.players.length > rows.length) lines.push(`    … and ${v.players.length - rows.length} more`);
  const extra = [];
  if (v.total_healing) extra.push(`healing ${fmt(v.total_healing)} (most: ${name(v.healing[0].id)})`);
  if (v.total_taken) extra.push(`taken ${fmt(v.total_taken)} (most: ${name(v.taken[0].id)})`);
  if (extra.length) lines.push("", extra.join(" · "));
  const head = `**${fightTitle()}** · ${clock(v.duration_s * 1000)} · ${fmt(v.total_damage)} damage · ${fmt(v.total_dps)}/s · ${fightWhen()}`;
  return `${head}\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n-# Glass Cannon`;
}

// ---------------------------------------------------------------- copy (image card)

// A summary card: title, the players as bars, and DPS over time for the top five.
async function summaryImage() {
  const v = data.view;
  const rows = v.players.slice(0, 8);
  const W = 760;
  const pad = 24;
  const rowH = 30;
  const chartH = 150;
  const H = pad + 64 + rows.length * rowH + 22 + chartH + 40 + pad;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const mono = css("--mono");
  const text = css("--text");
  const muted = css("--muted");
  const accent = css("--accent");

  ctx.fillStyle = `rgb(${css("--tint-rgb")})`;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = css("--line");
  ctx.lineWidth = 1;
  roundRect(ctx, 0.5, 0.5, W - 1, H - 1, 10);
  ctx.stroke();

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = accent;
  ctx.font = `12px ${mono}`;
  ctx.fillText("─ glass cannon", pad, pad + 10);
  ctx.textAlign = "right";
  ctx.fillStyle = muted;
  ctx.fillText(fightWhen(), W - pad, pad + 10);
  ctx.textAlign = "left";
  ctx.fillStyle = text;
  ctx.font = `bold 20px ${mono}`;
  ctx.fillText(fightTitle(), pad, pad + 38);
  ctx.font = `13px ${mono}`;
  ctx.fillStyle = muted;
  const extra = [v.total_healing ? `healing ${fmt(v.total_healing)}` : "", v.total_taken ? `taken ${fmt(v.total_taken)}` : ""].filter(Boolean).join(" · ");
  ctx.fillText(`${clock(v.duration_s * 1000)} · ${fmt(v.total_damage)} damage · ${fmt(v.total_dps)}/s${extra ? ` · ${extra}` : ""}`, pad, pad + 58);

  // Player bars.
  const top = rows.length ? rows[0].dps || 1 : 1;
  const nameX = pad + 26;
  const barX = pad + 230;
  const barW = W - barX - pad - 150;
  let y = pad + 76;
  rows.forEach((p, i) => {
    ctx.fillStyle = muted;
    ctx.font = `13px ${mono}`;
    ctx.fillText(String(i + 1), pad, y + 19);
    ctx.fillStyle = p.is_self ? accent : text;
    ctx.font = `${p.is_self ? "bold " : ""}14px ${mono}`;
    ctx.fillText(clipText(ctx, name(p.id), barX - nameX - 10), nameX, y + 19);
    ctx.fillStyle = css("--line-faint");
    roundRect(ctx, barX, y + 8, barW, 14, 3);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.globalAlpha = p.is_self ? 1 : 0.55;
    roundRect(ctx, barX, y + 8, Math.max(4, (barW * p.dps) / top), 14, 3);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = text;
    ctx.textAlign = "right";
    ctx.font = `14px ${mono}`;
    ctx.fillText(`${fmt(p.dps)}/s`, W - pad - 60, y + 19);
    ctx.fillStyle = muted;
    ctx.fillText(`${(p.share * 100).toFixed(0)}%`, W - pad, y + 19);
    ctx.textAlign = "left";
    y += rowH;
  });

  // DPS over time for the top five (the same lines as the overview).
  y += 22;
  const five = data.view.players.slice(0, MAX_SERIES).map((p) => p.id);
  const series = perSecondSeries(data.hits, five, (h) => h.player).map((s, i) => ({ ...s, colour: seriesColor(i) }));
  let max = 1;
  for (const s of series) for (const val of s.dps) max = Math.max(max, val);
  const seconds = series.length ? series[0].dps.length : 1;
  const left = pad;
  const right = W - pad;
  const x = (s) => left + ((right - left) * s) / Math.max(1, seconds - 1);
  const yv = (val) => y + chartH - (chartH * val) / max;
  ctx.strokeStyle = css("--line-faint");
  ctx.beginPath();
  ctx.moveTo(left, y + chartH + 0.5);
  ctx.lineTo(right, y + chartH + 0.5);
  ctx.stroke();
  for (const s of series) {
    ctx.strokeStyle = s.colour;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    s.dps.forEach((val, i) => (i ? ctx.lineTo(x(i), yv(val)) : ctx.moveTo(x(i), yv(val))));
    ctx.stroke();
  }
  ctx.fillStyle = muted;
  ctx.font = `11px ${mono}`;
  ctx.fillText(`dps over time · peak ${fmt(max)}/s`, left, y - 6);
  // Legend: a line in each colour, then the name.
  let lx = left;
  const ly = y + chartH + 26;
  ctx.font = `12px ${mono}`;
  for (const s of series) {
    ctx.fillStyle = s.colour;
    ctx.fillRect(lx, ly - 5, 14, 2);
    ctx.fillStyle = muted;
    const label = clipText(ctx, name(s.id), 110);
    ctx.fillText(label, lx + 20, ly);
    lx += 20 + ctx.measureText(label).width + 22;
  }

  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

let copiedTimer = null;
function sayCopied(message) {
  $("copied").textContent = message;
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => ($("copied").textContent = ""), 2500);
}

$("copy-text").addEventListener("click", async () => {
  if (!data) return;
  try {
    await navigator.clipboard.writeText(summaryText());
    sayCopied("Copied. Paste it in Discord");
  } catch (e) {
    sayCopied(`Couldn't copy it: ${e}`);
  }
});

$("copy-image").addEventListener("click", async () => {
  if (!data) return;
  try {
    // The item takes the promise, so the copy keeps the click's permission.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": summaryImage() })]);
    sayCopied("Image copied. Paste it in Discord");
  } catch (e) {
    sayCopied(`Couldn't copy it: ${e}`);
  }
});

// ---------------------------------------------------------------- skill tooltips

// What the skill data says about a class skill (null when there's nothing).
const skillInfo = (id) => (data && data.skill_details && data.skill_details[id]) || null;

// The specialty a spec entry is (1-5, its position in the skill's list).
const specNumber = (spec) => Math.floor((spec.id % 10000) / 10);

// "3 · 4": the specialties a skill ID shows were chosen ("–" for none, "" for no data or a
// Theostone, which has none).
function specText(id) {
  const d = skillInfo(id);
  if (!d || !d.chosen) return "";
  return d.chosen.length ? d.chosen.join(" · ") : "–";
}

const seconds = (v) => `${Number(v.toFixed(1))}s`;
// One number, or "level 1 → top level" when it changes with the skill's level.
function byLevel(v, unit) {
  if (v == null) return null;
  return Array.isArray(v) ? `${unit(v[0])} → ${unit(v[1])}` : unit(v);
}

// The level 1 description with the numbers that grow with the skill's level shown as
// "1,384 → 4,386", so one text says both. Null when the two texts don't line up.
function mergeLevels(low, high) {
  // "1384-1384 damage" is one number.
  const tidy = (t) => t.replace(/(\d[\d.,]*)-\1(?![\d.,])/g, "$1");
  const num = /(\d[\d.,]*%?)/;
  const a = tidy(low).split(num);
  const b = tidy(high || low).split(num);
  if (a.length !== b.length || a.some((part, i) => i % 2 === 0 && part !== b[i])) return null;
  let scaled = false;
  const nodes = a.map((part, i) => {
    if (i % 2 === 0 || part === b[i]) return document.createTextNode(part);
    scaled = true;
    return el("b", "st-scale", `${part} → ${b[i]}`);
  });
  return { nodes, scaled };
}

// The skill data's description, kind, facts and specialties.
function appendSkillDetails(tip, d, compact) {
  const facts = [
    ["Cooldown", byLevel(d.cooldown_s, seconds)],
    ["Cast", byLevel(d.cast_s, seconds)],
    ["MP", byLevel(d.mp, (n) => fmt(n))],
    ["Range", d.range],
  ].filter(([, v]) => v);
  if (facts.length) {
    const line = el("div", "st-facts");
    for (const [k, v] of facts) {
      const f = el("span");
      f.append(el("span", "k", `${k} `), document.createTextNode(v));
      line.append(f);
    }
    tip.append(line);
  }
  let scaled = Array.isArray(d.cooldown_s) || Array.isArray(d.cast_s) || Array.isArray(d.mp);
  if (d.desc) {
    const merged = mergeLevels(d.desc, d.desc_max);
    const p = el("div", "st-desc");
    if (merged) {
      p.append(...merged.nodes);
      scaled = scaled || merged.scaled;
    } else p.textContent = d.desc;
    tip.append(p);
  }
  if (d.properties && !compact) tip.append(el("div", "st-props", d.properties.split(" | ").join(" · ")));
  if (d.specs && d.specs.length && !compact) {
    const chosen = d.specs.filter((sp) => d.chosen.includes(specNumber(sp)));
    tip.append(el("div", "st-group", `Specialties, ${chosen.length || "none"} chosen`));
    // The chosen ones in full; the others one line each, dimmed.
    for (const spec of d.specs) {
      const n = specNumber(spec);
      const on = d.chosen.includes(n);
      const row = el("div", `st-spec${on ? " on" : ""}`);
      row.append(el("span", "st-mark", String(n)), el("span", "st-spec-text", spec.desc));
      if (spec.unlock) row.append(el("span", "st-unlock", `level ${spec.unlock}`));
      tip.append(row);
    }
  }
  return scaled;
}

function tipHead(tip, iconUrl, title, kind) {
  const head = el("div", "st-head");
  head.append(iconOrBlank(iconUrl, ""));
  const t = el("div", "st-title");
  t.append(el("div", "st-name", title), el("div", "st-kind", kind));
  head.append(t);
  tip.append(head);
}

function buildSkillTip(id) {
  const tip = $("skill-tip");
  tip.replaceChildren();
  const d = skillInfo(id);
  const kind = d ? [d.class, d.subtype || d.type, d.weapon].filter(Boolean).join(" · ") : "";
  tipHead(tip, skillIconUrl(id), skillName(id), kind || `Skill ${id}`);
  const scaled = d ? appendSkillDetails(tip, d, false) : false;

  // From this fight: how often the selected player cast it.
  const p = data && counted().players.get(selection.player);
  const s = p && p.skills.get(groupOf(id));
  if (s && s.castTimes.length) {
    const t = s.castTimes;
    let shortest = Infinity;
    for (let i = 1; i < t.length; i++) shortest = Math.min(shortest, t[i] - t[i - 1]);
    const parts = [`${t.length} cast${t.length === 1 ? "" : "s"}`];
    if (shortest < Infinity) parts.push(`shortest gap ${gap(shortest)}`);
    tip.append(el("div", "st-measured", `In this fight: ${parts.join(", ")}`));
  }
  if (scaled) tip.append(el("div", "st-note", `Two numbers: at level 1 and at level ${d.max_level || "max"} (the game doesn't say which it is)`));
  else if (!d) tip.append(el("div", "st-note", "No description in the game data"));
}

// A buff or debuff: what it is, how it went in this fight, and what its skill does.
function buildEffectTip(lane) {
  const tip = $("skill-tip");
  tip.replaceChildren();
  const on = lane.kind === "buff" ? name(selection.player) : name(lane.spans[0].target);
  tipHead(tip, iconUrlFor(lane.iconKey), wholeLabel(lane), `${lane.kind === "buff" ? "Buff" : "Debuff"} on ${on}`);
  const line = el("div", "st-facts");
  const fact = (k, v) => {
    const f = el("span");
    f.append(el("span", "k", `${k} `), document.createTextNode(v));
    line.append(f);
  };
  fact("Uptime", uptimeText(lane));
  fact("Applied", `${lane.spans.length}×`);
  if (lane.lasts) fact("Lasts", seconds(lane.lasts / 1000));
  else if (lane.longest) fact("Lasts", `up to ${gap(lane.longest)}`);
  tip.append(line);
  const sources = [...new Set(lane.spans.map((s) => s.source).filter((x) => x != null))];
  if (sources.length) {
    const more = sources.length > 3 ? ` +${sources.length - 3}` : "";
    tip.append(el("div", "st-measured", `From ${sources.slice(0, 3).map(name).join(", ")}${more}`));
  }
  const d = lane.skill != null ? skillInfo(lane.skill) : null;
  let scaled = false;
  if (d) {
    tip.append(el("div", "st-group", `From the skill ${skillName(lane.skill)}`));
    scaled = appendSkillDetails(tip, d, true);
  }
  if (lane.siblings) {
    tip.append(el("div", "st-measured", `One of ${lane.siblings} effects this skill puts up; the game data doesn't name them apart`));
  }
  if (scaled) tip.append(el("div", "st-note", `Two numbers: at level 1 and at level ${d.max_level || "max"}`));
  tip.append(el("div", "st-note", `Effect ${lane.effect}. Double-click its name on the timeline to change it`));
}

// The tooltip follows the pointer, kept inside the window.
function placeSkillTip(x, y) {
  const tip = $("skill-tip");
  const pad = 14;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const left = x + pad + w > innerWidth ? x - pad - w : x + pad;
  tip.style.left = `${Math.max(4, left)}px`;
  tip.style.top = `${Math.max(4, Math.min(innerHeight - h - 4, y + pad))}px`;
}

let tipFor = null; // what the tooltip shows: "skill:<id>" or "effect:<lane key>"
let tipHost = null; // the element (or canvas box) it belongs to

function showTip(key, host, build, x, y) {
  if (tipFor !== key) {
    tipFor = key;
    build();
  }
  tipHost = host;
  $("skill-tip").hidden = false;
  placeSkillTip(x, y);
}

function hideSkillTip() {
  $("skill-tip").hidden = true;
  tipFor = null;
  tipHost = null;
}

// For a canvas: show the tooltip `key` (built by `build`) at the pointer, or hide it.
function canvasTip(box, key, e, build) {
  box.querySelector("canvas").style.cursor = key ? "help" : "";
  if (key && e) showTip(key, box, build, e.clientX, e.clientY);
  else if (tipHost === box) hideSkillTip();
}

// Any element with data-skill (or data-effect, a buff lane) shows its tooltip while the
// pointer is on it.
function tipTarget(e) {
  const host = e.target.closest && e.target.closest("[data-skill], [data-effect]");
  if (!host) return null;
  if (host.dataset.skill) {
    const id = Number(host.dataset.skill);
    return { host, key: `skill:${id}`, build: () => buildSkillTip(id) };
  }
  const lane = lanesByKey.get(host.dataset.effect);
  return lane ? { host, key: `effect:${lane.key}`, build: () => buildEffectTip(lane) } : null;
}
document.addEventListener("mouseover", (e) => {
  const t = tipTarget(e);
  if (t) showTip(t.key, t.host, t.build, e.clientX, e.clientY);
});
document.addEventListener("mouseout", (e) => {
  if (tipHost && tipHost.dataset && tipHost.contains(e.target) && !tipHost.contains(e.relatedTarget)) hideSkillTip();
});
document.addEventListener("mousemove", (e) => {
  if (!$("skill-tip").hidden && tipHost && tipHost.dataset && (tipHost.dataset.skill || tipHost.dataset.effect)) placeSkillTip(e.clientX, e.clientY);
});

$("close").addEventListener("click", () => win.hide());
$("max").addEventListener("click", () => win.toggleMaximize());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") win.hide();
  // (In the list of targets a digit goes to one.)
  if (e.target && e.target.matches && e.target.matches("select, input")) return;
  const n = Number(e.key);
  if (n >= 1 && n <= 7 && !e.ctrlKey && !e.altKey) {
    openTab(DIGIT_TABS[n - 1]);
  }
});

new ResizeObserver(queueRedraw).observe($("scroll"));

// Told what to show (or, shown again, asks): the fight or run, and maybe the player.
let told = false;
// Another fight than the one on show was asked for: what's of the one on show (its player, its
// target, its death) stays till the other has come. It may never.
let opening = false;
function select(s) {
  told = true;
  const run = s.run ?? null;
  const fightChanged = s.fight !== selection.fight || String(run) !== String(selection.run);
  // (Told of the same player as before, it stays on whom it shows: they may not be in this
  // fight. Another fight may have them.)
  const picked = s.player != null && s.player !== remembered;
  remembered = s.player ?? remembered;
  if (fightChanged) opening = true;
  selection = { fight: s.fight, run, player: (picked || fightChanged) && !(opening && data) ? remembered : selection.player };
  if (fightChanged) {
    noAnswer = READING;
    failed = "";
    if (!data) render();
  } else if (picked && data) {
    settlePlayer();
    render();
  }
  // (The same again: only if the fight, or what's said of it, has changed.)
  return load(fightChanged);
}
tauri.event.listen("analysis-select", (e) => select(e.payload));
// The eye goes with character lookups (the inspect page's own switch).
tauri.event.listen("inspect-changed", (e) => {
  if (!data) return;
  data.inspect_lookups = e.payload;
  queueRedraw();
});

// Shown and left, in the launcher: what it should show may have changed meanwhile (the
// meter on another fight says so only to a page that's up), and so may its size.
document.addEventListener("visibilitychange", async () => {
  hideSkillTip();
  marksRead = false;
  if (document.hidden) return;
  const s = await invoke("analysis_selection").catch(() => null);
  await (s ? select(s) : load(false));
  if (!redrawOwed || document.hidden) return;
  redrawOwed = false;
  queueRedraw();
});

$("to-live").addEventListener("click", () => invoke("open_analysis", { fight: null, run: null, player: null }).catch(() => {}));

// A theme or font change in the settings shows here straight away.
tauri.event.listen("appearance", (e) => {
  applyAppearance(e.payload);
  queueRedraw();
});

(async () => {
  invoke("appearance").then((a) => {
    applyAppearance(a);
    queueRedraw();
  }).catch(() => {});
  const first = await invoke("analysis_selection").catch(() => selection);
  // (Unless it was told since: that's the newer.)
  if (!told) {
    selection = first;
    remembered = first.player;
  }
  await load(true);
  // Live fights refresh every second, or less often when a refresh is costly.
  const poll = async () => {
    // A hidden window still says it's visible (document.hidden), so ask the window.
    const shown = await win.isVisible().catch(() => true);
    // Only the live fight changes; saved fights and runs don't.
    if (selection.fight == null && selection.run == null && shown) await load(false);
    next();
  };
  // (Not while the page is left: it goes on when it's shown again.)
  let waiting = 0;
  const next = () => {
    clearTimeout(waiting);
    if (!document.hidden) waiting = setTimeout(poll, Math.min(5000, Math.max(POLL_MS, loadMs * 10)));
  };
  document.addEventListener("visibilitychange", next);
  next();
})();

$("all-effects").addEventListener("click", () => {
  allEffects = !allEffects;
  render();
});
