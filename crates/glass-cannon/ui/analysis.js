// Glass Cannon analysis: one fight in full. Overview (tiles, DPS over time, players),
// skills, the rotation timeline and buffs. Names come from network traffic, so text is set
// with textContent (or drawn on a canvas), never innerHTML.

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;
const win = tauri.window.getCurrentWindow();

const POLL_MS = 1000;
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
let data = null; // what analysis_data returned
let stamp = "";
let tab = "overview";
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

function fmt(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return Math.round(n).toLocaleString("en-US");
}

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
  return m && m.reflected ? el("span", "muted", "reflected") : null;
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
    const img = el("img", className);
    img.src = url;
    img.alt = "";
    return img;
  }
  const letter = label && !/^[#\d]/.test(label) ? label[0] : "";
  return el("span", `${className || ""} blank`, letter);
}

// The same placeholder on a canvas.
function drawBlankIcon(ctx, x, y, size, label) {
  ctx.save();
  ctx.fillStyle = css("--line-faint");
  roundRect(ctx, x, y, size, size, 3);
  ctx.fill();
  if (label && !/^[#\d]/.test(label)) {
    ctx.fillStyle = css("--muted");
    ctx.font = `700 ${Math.round(size * 0.55)}px ${css("--mono")}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label[0], x + size / 2, y + size / 2 + 1);
  }
  ctx.restore();
}

function queueRedraw() {
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    render();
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

// Everything the views need, for the chosen target filter.
function derive() {
  const hits = target == null ? data.hits : data.hits.filter((h) => h.target === target);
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
  const durationMs = target == null ? data.view.duration_s * 1000 : Math.max(1000, last - first);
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
  if (target == null) {
    for (const [id, p] of players) {
      const row = data.view.players.find((r) => r.id === id);
      p.missed = (row && row.outcomes && row.outcomes.missed) || 0;
      for (const [skill, s] of p.skills) {
        const r = row && row.skills.find((x) => x.skill === skill);
        s.missed = (r && r.outcomes && r.outcomes.missed) || 0;
      }
    }
  }
  // Players in the full fight's order, so each keeps its colour whatever the filter.
  const order = data.view.players.map((p) => p.id).filter((id) => players.has(id));
  return { hits, players, order, durationMs, casts, endMs: data.view.duration_s * 1000, hp: targetHp() };
}

// The chosen target's HP (or the main target's) as a fraction of its max, or null when
// the game sent none. Mob HP isn't in damage units, so only the fraction is shown.
function targetHp() {
  const id = target ?? data.view.target_id;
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

function hpTooltipRow(tip, hp, t) {
  const row = el("div", "t-row");
  const label = el("span");
  label.append(el("span", "hp-swatch"), document.createTextNode(`hp · ${name(hp.id)}`));
  row.append(label, el("span", "", hpText(hpAt(hp, t))));
  tip.append(row);
}

function selectedPlayer() {
  return derived && derived.players.get(selection.player);
}

// ---------------------------------------------------------------- header, chips, tabs

function drawHeader() {
  const v = data.view;
  if (data.run) {
    // A dungeon run: where, how many fights, time spent fighting, damage, when it ended.
    const r = data.run;
    const where = data.place ? [data.place.name, data.place.mode].filter(Boolean).join(" ") : "dungeon";
    const fights = r.shown < r.fights ? `${r.shown} of ${r.fights} fights (older ones have no details)` : `${r.fights} fights`;
    const when = data.ended_ms ? ` · ${new Date(data.ended_ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
    $("fight-label").textContent = `${where} run · ${fights} · ${clock(v.duration_s * 1000)} · ${fmt(v.total_damage)}${when}`;
    $("live").hidden = true;
    return;
  }
  const when = data.ended_ms ? ` · ${new Date(data.ended_ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
  const boss = v.target_boss || (v.target_id != null && data.bosses.includes(v.target_id)) ? "BOSS " : "";
  const where = data.place ? ` · ${[data.place.name, data.place.mode].filter(Boolean).join(" ")}` : "";
  $("fight-label").textContent = `${boss}${name(v.target_id) || v.target || "?"}${v.target_count > 1 ? ` +${v.target_count - 1}` : ""}${where} · ${clock(v.duration_s * 1000)} · ${fmt(v.total_damage)}${when}`;
  $("live").hidden = !data.live;
}

function chip(label, sub, checked, onClick, iconUrl) {
  const b = el("button", "chip");
  b.type = "button";
  b.setAttribute("role", "radio");
  b.setAttribute("aria-checked", String(checked));
  if (iconUrl !== undefined) b.append(iconOrBlank(iconUrl, ""));
  b.append(el("span", "", label));
  if (sub) b.append(el("span", "sub", sub));
  b.addEventListener("click", onClick);
  return b;
}

function drawChips() {
  const players = $("players");
  players.replaceChildren();
  for (const p of data.view.players) {
    const stats = derived.players.get(p.id);
    if (!stats) continue;
    const dps = stats.damage / (derived.durationMs / 1000);
    players.append(
      chip(p.name, fmt(dps), p.id === selection.player, () => selectPlayer(p.id), classIconUrl(p.class_code)),
    );
  }
  const targets = $("targets");
  targets.replaceChildren(chip("all", null, target == null, () => setTarget(null)));
  const ids = [...new Set(data.hits.map((h) => h.target))];
  const byDamage = new Map();
  for (const h of data.hits) byDamage.set(h.target, (byDamage.get(h.target) || 0) + h.damage);
  ids.sort((a, b) => byDamage.get(b) - byDamage.get(a));
  if (ids.length > 1) {
    for (const id of ids.slice(0, 8)) {
      targets.append(chip(name(id), fmt(byDamage.get(id)), target === id, () => setTarget(id)));
    }
  }
}

function drawTabs() {
  for (const b of document.querySelectorAll("#tabs [data-tab]")) {
    b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  }
  const deaths = (data && data.view.deaths) || [];
  $("deaths-tab").textContent = deaths.length ? `[deaths ${deaths.length}]` : "[deaths]";
  const casts = (data && data.view.boss_casts) || [];
  // Shown for the boss's casts, or for how it held up against you (holdup.js).
  const bossTab = casts.length > 0 || heldUpRows().length > 0;
  $("boss-tab").hidden = !bossTab;
  if (tab === "boss" && !bossTab) tab = "overview";
  for (const s of document.querySelectorAll(".tab")) s.hidden = !data || s.id !== `tab-${tab}`;
}

// ---------------------------------------------------------------- overview

function tile(label, value, detail) {
  const t = el("div", "tile");
  t.append(el("div", "label", label), el("div", "value", value));
  if (detail) t.append(el("div", "detail", detail));
  return t;
}

function drawTiles() {
  const p = selectedPlayer();
  const box = $("tiles");
  box.replaceChildren();
  if (!p) return;
  const secs = derived.durationMs / 1000;
  const all = [...derived.players.values()].reduce((a, s) => a + s.damage, 0);
  box.append(
    tile("dps", fmt(p.damage / secs), `${clock(derived.durationMs)} fight`),
    tile("damage", fmt(p.damage), `${pct(p.damage, all)} of everyone's`),
    tile("casts", String(p.casts), `${(p.casts / (secs / 60)).toFixed(1)} per minute`),
    tile("hits", String(p.multiHits), `${p.hits} events · multi ${pct(p.multi, p.hits)}`),
    tile("crit", pct(p.crit, p.hits), `${p.crit} hits`),
    tile("back attack", pct(p.back, p.hits), `front ${pct(p.front, p.hits)}`),
    tile("perfect", pct(p.perfect, p.hits), `double ${pct(p.double, p.hits)}`),
    tile("max hit", fmt(p.max), `min ${fmt(p.min === Infinity ? 0 : p.min)}`),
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
const canvasFont = (scale = 0.85) => `${Math.round(fontPx() * scale)}px ${css("--mono")}`;

// Per-second damage for the top players, as a 5 s trailing average.
function dpsSeries() {
  return perSecondSeries(derived.hits, derived.order.slice(0, MAX_SERIES), (h) => h.player);
}

// Per-second amounts for each of `ids` (who an event belongs to: `keyOf`), as a 5 s
// trailing average. Colours go by position in `ids`.
function perSecondSeries(events, ids, keyOf) {
  const seconds = Math.max(1, Math.ceil(derived.endMs / 1000) + 1);
  return ids.map((id, i) => {
    const perSec = new Float64Array(seconds);
    for (const h of events) if (keyOf(h) === id) perSec[Math.min(seconds - 1, Math.floor(h.t / 1000))] += h.damage;
    const dps = new Float64Array(seconds);
    let sum = 0;
    for (let s = 0; s < seconds; s++) {
      sum += perSec[s];
      if (s >= SMOOTH_S) sum -= perSec[s - SMOOTH_S];
      dps[s] = sum / Math.min(SMOOTH_S, s + 1);
    }
    return { id, colour: seriesColor(i), dps };
  });
}

let dpsHover = null;

function drawDpsChart() {
  drawSeriesChart($("dps-chart"), $("dps-legend"), dpsSeries(), dpsHover, derived.hp, selectPlayer);
}

// A per-second line chart (one line per series) with a crosshair tooltip at `hover`
// (x in the canvas), and the target's HP in a strip underneath when given. With `onPick`,
// clicking a line or its legend entry picks that series.
const chartLayouts = new WeakMap();
function drawSeriesChart(box, legendBox, series, hover, hp, onPick) {
  const canvas = box.querySelector("canvas");
  box.classList.toggle("has-hp", !!hp);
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
  ctx.fillStyle = css("--faint");
  ctx.strokeStyle = css("--line-faint");
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let v = 0; v <= max; v += step) {
    ctx.beginPath();
    ctx.moveTo(left, Math.round(y(v)) + 0.5);
    ctx.lineTo(right, Math.round(y(v)) + 0.5);
    ctx.stroke();
    ctx.fillText(fmt(v), left - 6, y(v));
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
    ctx.fillText("hp", left - 6, (sTop + sBottom) / 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, sTop, right - left, sBottom - sTop);
    ctx.clip();
    drawHpArea(ctx, hp, (t) => x(t / 1000), sy, derived.endMs, 0.28, css("--faint"));
    ctx.restore();
  }

  chartLayouts.set(box, { series, x, y, left, right, top, bottom, seconds, onPick });
  for (const s of series) {
    ctx.strokeStyle = s.colour;
    ctx.lineWidth = s.id === selection.player ? 2.5 : 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    s.dps.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
    ctx.stroke();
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
    tip.replaceChildren(el("div", "t-head", clock(s * 1000)));
    const rows = series.map((ser) => ({ ser, v: ser.dps[s] })).sort((a, b) => b.v - a.v);
    for (const { ser, v } of rows) {
      ctx.fillStyle = ser.colour;
      ctx.strokeStyle = css("--ink");
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x(s), y(v), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const row = el("div", "t-row");
      const label = el("span");
      const dot = el("span", "dot");
      dot.style.background = ser.colour;
      label.append(dot, document.createTextNode(name(ser.id)));
      row.append(label, el("span", "", `${fmt(v)}/s`));
      tip.append(row);
    }
    if (hp) hpTooltipRow(tip, hp, s * 1000);
    tip.hidden = false;
    placeTooltip(tip, box, x(s), top + 10);
  } else {
    tip.hidden = true;
  }

  const legend = legendBox;
  legend.replaceChildren();
  for (const s of series) {
    const item = el("span", `item${onPick ? " pick" : ""}${onPick && s.id === selection.player ? " on" : ""}`);
    const line = el("span", "line");
    line.style.background = s.colour;
    item.append(line, document.createTextNode(name(s.id)));
    if (onPick) item.addEventListener("click", () => onPick(s.id));
    legend.append(item);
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

function placeTooltip(tip, box, x, y) {
  const w = tip.offsetWidth;
  const left = x + 14 + w > box.clientWidth ? x - 14 - w : x + 14;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${y}px`;
}

function th(label, key, left) {
  const h = el("th", left ? "left" : "", label);
  if (key) {
    h.dataset.key = key;
    if (sort.key === key) h.classList.add("sorted");
  }
  return h;
}

function barCell(text, fraction) {
  const td = el("td", "bar-cell");
  const bar = el("span", "bar");
  bar.style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
  td.append(bar, el("span", "", text));
  return td;
}

function drawPlayersTable() {
  const table = $("players-table");
  table.replaceChildren();
  const head = el("tr");
  head.append(th("#"), th("player", null, true), th("dps"), th("damage"), th("share"), th("casts"), th("crit"), th("back"), th("front"), th("perfect"), th("double"), th("max"));
  table.append(head);
  const secs = derived.durationMs / 1000;
  const all = [...derived.players.values()].reduce((a, s) => a + s.damage, 0);
  const top = derived.order.length ? derived.players.get(derived.order[0]).damage : 1;
  derived.order.forEach((id, i) => {
    const s = derived.players.get(id);
    const p = data.view.players.find((r) => r.id === id);
    const tr = el("tr", `clickable${id === selection.player ? " selected" : ""}`);
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    cell.append(iconOrBlank(classIconUrl(p && p.class_code), ""), el("span", "", name(id)));
    who.append(cell);
    tr.append(
      el("td", "muted", String(i + 1)),
      who,
      barCell(fmt(s.damage / secs), s.damage / top),
      el("td", "", fmt(s.damage)),
      el("td", "", pct(s.damage, all)),
      el("td", "", String(s.casts)),
      el("td", "", pct(s.crit, s.hits)),
      el("td", "", pct(s.back, s.hits)),
      el("td", "", pct(s.front, s.hits)),
      el("td", "", pct(s.perfect, s.hits)),
      el("td", "", pct(s.double, s.hits)),
      el("td", "", fmt(s.max)),
    );
    tr.addEventListener("click", () => selectPlayer(id));
    table.append(tr);
  });
}

// ---------------------------------------------------------------- skills

const SKILL_COLUMNS = [
  ["damage", "damage", (s) => s.damage],
  ["%", "share", (s, p) => s.damage / p.damage],
  ["casts", "casts", (s) => s.casts],
  ["multi", "multi", (s) => s.multi / s.hits],
  ["crit", "crit", (s) => s.crit / s.hits],
  ["hits", "hits", (s) => s.hits],
  ["min", "min", (s) => s.min],
  ["max", "max", (s) => s.max],
  ["avg", "avg", (s) => s.damage / s.hits],
  ["double", "double", (s) => s.double / s.hits],
  ["perfect", "perfect", (s) => s.perfect / s.hits],
  ["back", "back", (s) => s.back / s.hits],
  ["front", "front", (s) => s.front / s.hits],
  ["acc", "acc", (s) => (s.missed == null ? Infinity : s.hits / (s.hits + s.missed))],
  ["cast gap", "gap", (s) => castGap(s) ?? Infinity],
  ["parried", "parried", (s) => (data.hold ? (s.parried || 0) / s.hits : -1)],
];

// Hits that landed of those that could: "–" with a target picked (misses aren't per target).
const accuracy = (s) => (s.missed == null ? "–" : pct(s.hits, s.hits + s.missed));

function castGap(s) {
  const t = s.castTimes;
  if (t.length < 2) return null;
  return (t[t.length - 1] - t[0]) / (t.length - 1);
}

function drawSkills() {
  const p = selectedPlayer();
  const table = $("skills-table");
  table.replaceChildren();
  $("skills-legend").textContent = `skills · ${name(selection.player)}`;
  const summary = $("skills-summary");
  summary.replaceChildren();
  if (!p) return;
  const secs = derived.durationMs / 1000;
  const add = (label, value) => {
    const s = el("span", "", `${label} `);
    s.append(el("b", "", value));
    summary.append(s);
  };
  add("dps", fmt(p.damage / secs));
  add("casts", String(p.casts));
  add("hits", `${p.multiHits}`);
  add("crit", pct(p.crit, p.hits));
  add("back", pct(p.back, p.hits));
  add("front", pct(p.front, p.hits));
  add("perfect", pct(p.perfect, p.hits));
  add("double", pct(p.double, p.hits));
  add("accuracy", accuracy(p));

  const head = el("tr");
  head.append(th("skill", "name", true), th("spec"));
  for (const [label, key] of SKILL_COLUMNS) head.append(th(label, key));
  table.append(head);
  const col = SKILL_COLUMNS.find((c) => c[1] === sort.key);
  const rows = [...p.skills.entries()].map(([id, s]) => ({ id, s }));
  rows.sort((a, b) => {
    if (sort.key === "name") return sort.dir * skillName(a.id).localeCompare(skillName(b.id));
    const va = col ? col[2](a.s, p) : 0;
    const vb = col ? col[2](b.s, p) : 0;
    return sort.dir * (va - vb) || b.s.damage - a.s.damage;
  });
  const top = Math.max(...rows.map((r) => r.s.damage), 1);
  for (const { id, s } of rows) {
    const tr = el("tr");
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    // The skill's name and icon; its specialties (and tooltip) as its own casts show them.
    cell.dataset.skill = s.shown;
    cell.append(iconOrBlank(skillIconUrl(id), "", skillName(id)), el("span", "", skillName(id)));
    const tag = reflectedTag(id);
    if (tag) cell.append(tag);
    who.append(cell);
    const spec = el("td", "muted", specText(s.shown));
    spec.dataset.skill = s.shown;
    tr.append(
      who,
      spec,
      barCell(fmt(s.damage), s.damage / top),
      el("td", "", pct(s.damage, p.damage)),
      el("td", "", String(s.casts)),
      el("td", "", pct(s.multi, s.hits)),
      el("td", "", pct(s.crit, s.hits)),
      el("td", "", String(s.hits)),
      el("td", "", fmt(s.min === Infinity ? 0 : s.min)),
      el("td", "", fmt(s.max)),
      el("td", "", fmt(s.damage / s.hits)),
      el("td", "", pct(s.double, s.hits)),
      el("td", "", pct(s.perfect, s.hits)),
      el("td", "", pct(s.back, s.hits)),
      el("td", "", pct(s.front, s.hits)),
      el("td", "", accuracy(s)),
      el("td", "", gap(castGap(s))),
      el("td", "", data.hold ? pct(s.parried || 0, s.hits) : "–"),
    );
    table.append(tr);
  }
}

$("skills-table").addEventListener("click", (e) => {
  const h = e.target.closest("th[data-key]");
  if (!h) return;
  sort = h.dataset.key === sort.key ? { key: sort.key, dir: -sort.dir } : { key: h.dataset.key, dir: h.dataset.key === "name" ? 1 : -1 };
  drawSkills();
});

// ---------------------------------------------------------------- crits

// The crits tab's figures (crits.js), worked out again only when the hits or the target
// filter change.
let critsOf = null;
let critsFor = null;
let critSort = { key: "damage", dir: -1 };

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
  return `likely between ${lo}% and ${hi}% · hits close together tend to crit together, so this counts them as about ${rolls} ${rolls === 1 ? "roll" : "rolls"}`;
}

// A rate with its likely range under it, greyed when the hits are too few to say much.
function rateCell(k, n, interval, thin) {
  const td = el("td", thin ? "muted" : "", pct(k, n));
  if (interval) {
    td.append(el("span", "range", ` ${Math.round(interval.lo * 100)}–${Math.round(interval.hi * 100)}`));
    td.title = `${k} of ${n} hits · ${rangeText(interval, 0, n)}`;
  }
  return td;
}

// Why a multiplier is a dash: too few hits, or hits too small to show what a crit adds.
const SMALL_WHY = `its plain hits are too small (under ${Crits.SMALL_HIT} damage) to show what a crit adds`;

function multCell(m, why) {
  const td = el("td", m ? "" : "muted", multText(m));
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

function critTh(label, key, left, title) {
  const h = el("th", left ? "left" : "", label);
  if (title) h.title = title;
  if (key) {
    h.dataset.key = key;
    if (critSort.key === key) h.classList.add("sorted");
  }
  return h;
}

function drawCritPlayers(stats) {
  const table = $("crits-players");
  table.replaceChildren();
  const head = el("tr");
  head.append(
    th("player", null, true),
    critTh("hits", null, false, "direct hits (ticks and reflected damage left out)"),
    critTh("crit", null, false, "crit rate, and the range it's likely in"),
    critTh("avg plain"),
    critTh("avg crit"),
    critTh("multiplier", null, false, "a crit against a plain hit of the same skill and hit count, double strikes left out"),
    critTh("crit share", null, false, "share of the damage done by crits"),
    critTh("from crits", null, false, "damage the crits added over plain hits"),
    critTh("double"),
    critTh("from doubles", null, false, "damage double strikes added (half of theirs)"),
    critTh("perfect"),
    critTh("back"),
    critTh("front"),
  );
  table.append(head);
  for (const id of derived.order) {
    const c = stats.get(id);
    if (!c || !c.direct) continue;
    const p = data.view.players.find((r) => r.id === id);
    const tr = el("tr", `clickable${id === selection.player ? " selected" : ""}`);
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    cell.append(iconOrBlank(classIconUrl(p && p.class_code), ""), el("span", "", name(id)));
    who.append(cell);
    tr.append(
      who,
      el("td", "", String(c.direct)),
      rateCell(c.crits, c.direct, c.interval, false),
      el("td", "", meanHit(c.nonCritDamage, c.nonCrits)),
      el("td", "", meanHit(c.critDamage, c.crits)),
      multCell(c.mult, c.small ? SMALL_WHY : `needs ${Crits.MIN_GROUP} crits and ${Crits.MIN_GROUP} plain hits of one skill`),
      el("td", "", pct(c.critDamage, c.damage)),
      el("td", c.added == null ? "muted" : "", c.added == null ? "–" : pct(c.added, c.damage)),
      el("td", "", pct(c.doubles, c.direct)),
      el("td", "", pct(c.doubleAdded, c.damage)),
      el("td", "", pct(c.perfects, c.direct)),
      el("td", "", pct(c.back, c.direct)),
      el("td", "", pct(c.front, c.direct)),
    );
    tr.addEventListener("click", () => selectPlayer(id));
    table.append(tr);
  }
}

const CRIT_COLUMNS = [
  ["damage", "damage", (s) => s.damage],
  ["hits", "hits", (s) => s.direct],
  ["crit", "crit", (s) => s.rate],
  ["avg plain", "plain", (s) => (s.nonCrits ? s.nonCritDamage / s.nonCrits : -1)],
  ["avg crit", "avgcrit", (s) => (s.crits ? s.critDamage / s.crits : -1)],
  ["multiplier", "mult", (s) => (s.mult ? s.mult.value : -1)],
  ["max plain", "maxplain", (s) => s.maxNonCrit],
  ["max crit", "maxcrit", (s) => s.maxCrit],
  ["crit share", "share", (s) => s.critDamage / s.damage],
  ["double", "double", (s) => s.doubles / s.direct],
  ["perfect", "perfect", (s) => s.perfects / s.direct],
];

function drawCritSkills(stats) {
  const table = $("crits-skills");
  table.replaceChildren();
  $("crits-legend").textContent = `crits · ${name(selection.player)}`;
  const summary = $("crits-summary");
  summary.replaceChildren();
  const c = stats.get(selection.player);
  const p = derived.players.get(selection.player);
  if (!c || !c.direct || !p) {
    summary.append(el("span", "", "no direct hits"));
    return;
  }
  const add = (label, value, title) => {
    const s = el("span", "", `${label} `);
    s.append(el("b", "", value));
    if (title) s.title = title;
    summary.append(s);
  };
  const out = [c.ticks ? `${c.ticks} ticks` : "", c.reflected ? `${c.reflected} reflected` : ""].filter(Boolean);
  add("hits", String(c.direct), out.length ? `${out.join(", ")} left out` : "");
  add("crit", pct(c.crits, c.direct), c.interval ? rangeText(c.interval, 1, c.direct) : "");
  add("multiplier", multText(c.mult), c.mult && c.mult.groups > 1 ? `lowest ×${c.mult.min.toFixed(2)}, highest ×${c.mult.max.toFixed(2)}` : "");
  add("crit share", pct(c.critDamage, c.damage));
  add("from crits", c.added == null ? "–" : pct(c.added, c.damage), c.added == null ? "" : `about ${fmt(c.added)} damage`);
  add("from doubles", pct(c.doubleAdded, c.damage), `about ${fmt(c.doubleAdded)} damage`);

  const head = el("tr");
  head.append(critTh("skill", "name", true));
  for (const [label, key] of CRIT_COLUMNS) head.append(critTh(label, key));
  table.append(head);
  // Rows with direct hits: a DoT's ticks and reflected damage never crit.
  const rows = [...c.skills.entries()].filter(([, s]) => s.direct).map(([id, s]) => ({ id, s }));
  const col = CRIT_COLUMNS.find((x) => x[1] === critSort.key);
  rows.sort((a, b) => {
    if (critSort.key === "name") return critSort.dir * skillName(a.id).localeCompare(skillName(b.id));
    const va = col ? col[2](a.s) : 0;
    const vb = col ? col[2](b.s) : 0;
    return critSort.dir * (va - vb) || b.s.damage - a.s.damage;
  });
  const top = Math.max(...rows.map((r) => r.s.damage), 1);
  for (const { id, s } of rows) {
    const tr = el("tr");
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    const row = p.skills.get(id);
    cell.dataset.skill = row ? row.shown : id;
    cell.append(iconOrBlank(skillIconUrl(id), "", skillName(id)), el("span", "", skillName(id)));
    who.append(cell);
    tr.append(
      who,
      barCell(fmt(s.damage), s.damage / top),
      el("td", "", String(s.direct)),
      rateCell(s.crits, s.direct, s.interval, s.direct < Crits.MIN_SKILL),
      el("td", "", meanHit(s.nonCritDamage, s.nonCrits)),
      el("td", "", meanHit(s.critDamage, s.crits)),
      multCell(s.mult, s.small ? SMALL_WHY : `needs ${Crits.MIN_SKILL} crits and ${Crits.MIN_SKILL} plain hits`),
      el("td", "", s.nonCrits ? fmt(s.maxNonCrit) : "–"),
      el("td", "", s.crits ? fmt(s.maxCrit) : "–"),
      el("td", "", pct(s.critDamage, s.damage)),
      el("td", "", pct(s.doubles, s.direct)),
      el("td", "", pct(s.perfects, s.direct)),
    );
    table.append(tr);
  }
}

function drawCrits() {
  const stats = critStats();
  drawCritPlayers(stats);
  drawCritSkills(stats);
}

$("crits-skills").addEventListener("click", (e) => {
  const h = e.target.closest("th[data-key]");
  if (!h) return;
  critSort = h.dataset.key === critSort.key ? { key: critSort.key, dir: -critSort.dir } : { key: h.dataset.key, dir: h.dataset.key === "name" ? 1 : -1 };
  drawCritSkills(critStats());
});

// ---------------------------------------------------------------- healing / taken

const flowHover = { healing: null, taken: null };
const flowPick = { healing: null, taken: null }; // the row shown in detail
const FLOW = {
  // Heals: rows are healers (`player`); "healed" lists who they healed.
  healing: { rowOf: (h) => h.player, otherOf: (h) => h.target, unit: "healed", rate: "hps", others: "healed", skill: "heal" },
  // Damage taken: rows are who took it (`target`); "hit by" lists the mobs (`player`).
  taken: { rowOf: (h) => h.target, otherOf: (h) => h.player, unit: "taken", rate: "per s", others: "hit by", skill: "skill" },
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

function drawFlow(kind) {
  const f = FLOW[kind];
  const events = flowEvents(kind);
  const stats = flowStats(events, f.rowOf, f.otherOf);
  const order = [...stats.keys()].sort((a, b) => stats.get(b).amount - stats.get(a).amount);
  const total = order.reduce((a, k) => a + stats.get(k).amount, 0);
  const secs = derived.durationMs / 1000;
  if (!stats.has(flowPick[kind])) {
    flowPick[kind] = stats.has(selection.player) ? selection.player : order[0] ?? null;
  }
  const pick = flowPick[kind];
  const row = stats.get(pick);
  const viewRows = data.view[kind] || [];
  const classOf = (id) => (viewRows.find((r) => r.id === id) || data.view.players.find((r) => r.id === id) || {}).class_code;

  const tiles = $(`${kind}-tiles`);
  tiles.replaceChildren(
    tile(`total ${f.unit}`, fmt(total), `${fmtRate(total / secs)}/s over ${clock(derived.durationMs)}`),
    tile(order.length === 1 ? (kind === "healing" ? "healer" : "player hit") : kind === "healing" ? "healers" : "players hit", String(order.length), order.length ? `most: ${name(order[0])}` : "none"),
  );
  if (row) {
    tiles.append(
      tile(name(pick), fmt(row.amount), `${pct(row.amount, total)} · ${fmtRate(row.amount / secs)}/s`),
      tile("biggest", fmt(row.max), `${row.n} ${kind === "healing" ? "ticks" : "hits"}`),
    );
  }

  // An empty chart says nothing: hide it when there's nothing to draw.
  const chartBox = $(`${kind}-chart`).closest(".box");
  chartBox.hidden = !events.length;
  if (events.length) {
    drawSeriesChart(
      $(`${kind}-chart`),
      $(`${kind}-legend`),
      perSecondSeries(events, order.slice(0, MAX_SERIES), f.rowOf),
      flowHover[kind],
      null,
    );
  }

  const table = $(`${kind}-table`);
  table.replaceChildren();
  const head = el("tr");
  head.append(th("#"), th(kind === "healing" ? "healer" : "player", null, true), th(f.rate), th(f.unit), th("share"), th(kind === "healing" ? "ticks" : "hits"), th("max"));
  table.append(head);
  const top = order.length ? stats.get(order[0]).amount : 1;
  order.forEach((id, i) => {
    const s = stats.get(id);
    const tr = el("tr", `clickable${id === pick ? " selected" : ""}`);
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    cell.append(iconOrBlank(classIconUrl(classOf(id)), ""), el("span", "", name(id)));
    who.append(cell);
    tr.append(
      el("td", "muted", String(i + 1)),
      who,
      barCell(fmtRate(s.amount / secs), s.amount / top),
      el("td", "", fmt(s.amount)),
      el("td", "", pct(s.amount, total)),
      el("td", "", String(s.n)),
      el("td", "", fmt(s.max)),
    );
    tr.addEventListener("click", () => {
      flowPick[kind] = id;
      drawFlow(kind);
    });
    table.append(tr);
  });
  if (!order.length) {
    const tr = el("tr");
    const td = el("td", "muted left", kind === "healing" ? "no healing in this fight" : "no damage taken in this fight");
    td.colSpan = 7;
    tr.append(td);
    table.append(tr);
  }

  $(`${kind}-detail-legend`).textContent = row ? `${name(pick)} · by ${f.skill}` : "details";
  const breakdown = (tableId, map, labelOf, iconOf, firstHeader) => {
    const t = $(tableId);
    t.replaceChildren();
    if (!row) return;
    const h = el("tr");
    h.append(th(firstHeader, null, true), th(f.unit), th("share"), th(kind === "healing" ? "ticks" : "hits"), th("max"));
    t.append(h);
    const entries = [...map.entries()].sort((a, b) => b[1].amount - a[1].amount);
    const best = entries.length ? entries[0][1].amount : 1;
    for (const [key, s] of entries) {
      const tr = el("tr");
      const who = el("td", "left");
      const cell = el("div", "cell-name");
      if (iconOf) cell.dataset.skill = key;
      else cell.title = String(key);
      if (iconOf) cell.append(iconOrBlank(iconOf(key), "", labelOf(key)));
      cell.append(el("span", "", labelOf(key)));
      const tag = iconOf ? reflectedTag(key) : null;
      if (tag) cell.append(tag);
      who.append(cell);
      tr.append(who, barCell(fmt(s.amount), s.amount / best), el("td", "", pct(s.amount, row.amount)), el("td", "", String(s.n)), el("td", "", fmt(s.max)));
      t.append(tr);
    }
  };
  breakdown(`${kind}-skills`, row ? row.skills : new Map(), skillName, skillIconUrl, kind === "healing" ? "heal" : "skill");
  breakdown(`${kind}-others`, row ? row.others : new Map(), name, null, f.others);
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

// Wheel zoom and drag pan on a timeline canvas.
function attachTimeline(boxId, which, gutter, onHover) {
  const box = $(boxId);
  const canvas = box.querySelector("canvas");
  let drag = null;
  canvas.addEventListener("wheel", (e) => {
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
    onHover(e.clientX - rect.left, e.clientY - rect.top, e);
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
  ctx.fillText("enrage", px - 3, top);
  ctx.restore();
}

function drawTimeAxis(ctx, x0, x1, y, t0, t1) {
  drawFightStarts(ctx, (t) => x0 + ((x1 - x0) * (t - t0)) / (t1 - t0), 0, y, t0, t1);
  ctx.font = canvasFont();
  ctx.fillStyle = css("--faint");
  ctx.strokeStyle = css("--line-faint");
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
    ctx.fillText(clock(t), near ? x1 : x, y + 6);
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
  const box = $("opener");
  box.replaceChildren();
  const casts = (derived.casts.get(selection.player) || []).slice(0, OPENER_CASTS);
  if (!casts.length) {
    box.append(el("span", "note", "no casts"));
    return;
  }
  casts.forEach((c, i) => {
    const step = el("span", "step");
    if (i) step.append(document.createTextNode("›"));
    const icon = iconOrBlank(skillIconUrl(c.skill), "", skillName(c.skill));
    icon.dataset.skill = c.skill;
    step.append(icon);
    box.append(step);
  });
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
    ctx.fillStyle = css("--text");
    ctx.font = canvasFont();
    ctx.fillText(clipText(ctx, skillName(skill), gutter - icon - 16), icon + 10, yMid);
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
    tip.replaceChildren(el("div", "t-head", `${skillName(c.skill)} · ${clock(c.t)}`));
    if (specText(c.skill)) tip.append(el("div", "t-row muted", `specialties ${specText(c.skill)}`));
    const row = (a, b) => {
      const r = el("div", "t-row");
      r.append(el("span", "", a), el("span", "", b));
      tip.append(r);
    };
    row("damage", fmt(c.damage));
    row("hits", String(c.hits));
    row("crit", c.crit ? "yes" : "no");
    row("position", c.back ? "back" : c.front ? "front" : "side");
    if (derived.hp) hpTooltipRow(tip, derived.hp, c.t);
    tip.hidden = false;
    placeTooltip(tip, box, hit.cx, hit.cy + 12);
  } else if (derived.hp && rotationHover && inRotationPlot(rotationHover)) {
    // Between casts: the time and the target's HP there.
    const [mx, my] = rotationHover;
    const L = rotationLayout;
    const t = L.t0 + ((L.t1 - L.t0) * (mx - L.gutter)) / (L.width - 8 - L.gutter);
    tip.replaceChildren(el("div", "t-head", clock(t)));
    hpTooltipRow(tip, derived.hp, t);
    tip.hidden = false;
    placeTooltip(tip, box, mx, my + 12);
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
  const table = $("intervals-table");
  const note = $("intervals-note");
  table.replaceChildren();
  note.replaceChildren();
  $("intervals-legend").textContent = `skill intervals · ${name(selection.player)}`;
  const kept = data.presses && data.presses.kept;
  const r = (data.intervals || []).find((x) => x.player === selection.player);
  if (!kept) {
    note.textContent = "no cast data: this fight was saved before presses were kept";
    return;
  }
  if (!r) {
    note.textContent = "no presses seen";
    return;
  }
  const own = r.own;
  const head = el("tr");
  head.append(th("skill", null, true), th("presses"), th("avg gap"), th("longest gap"));
  if (own) head.append(th("cooldown"), th("cooling"), th("sat ready"), th("charges"));
  head.querySelectorAll("th").forEach((h, i) => {
    const tips = ["", "times pressed (a charge let go counts once)", "average time between presses", "the longest time between two presses",
      "the longest cooldown the game gave it at a press (the skill data's for one never pressed)",
      "share of the fight it was cooling (with charges: had none left)",
      "time it could have been pressed and wasn't", "the most charges seen, and how often all were used"];
    if (tips[i]) h.title = tips[i];
  });
  table.append(head);
  for (const row of r.rows) {
    const tr = el("tr", row.unpressed ? "muted" : "");
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    cell.dataset.skill = row.skill;
    cell.append(iconOrBlank(skillIconUrl(row.skill), "", skillName(row.skill)), el("span", "", skillName(row.skill)));
    who.append(cell);
    const presses = el("td", "", row.unpressed ? "never" : row.pressed_before ? "before" : String(row.casts));
    if (row.pressed_before) presses.title = "pressed before the fight and still cooling as it began (not counted in its presses)";
    tr.append(who, presses, el("td", "", secs(row.avg_gap_ms)), el("td", "", secs(row.max_gap_ms)));
    if (own) {
      const cd = el("td", "", row.cooldown_ms ? secs(row.cooldown_ms) : "none");
      if (row.unpressed) cd.title = "from the skill data: never pressed, so the game didn't say";
      if (row.pressed_before) cd.title = "the game's, from the press before the fight";
      const cooling = el("td", "", row.cooling_ms == null ? "–" : pct(row.cooling_ms, r.window_ms));
      cooling.title = `${secs(row.cooling_ms)} of ${secs(r.window_ms)}`;
      const charges = row.charges == null ? "–" : `${row.charges}${row.out_of_charges ? ` · out ×${row.out_of_charges}` : ""}`;
      tr.append(cd, cooling, el("td", "", secs(row.ready_ms)), el("td", "", charges));
    }
    table.append(tr);
  }
  if (own) {
    note.textContent = `idle (no press for 1.5s or more, basic attacks counted): ${secs(r.idle_ms)} in ${r.idle_gaps || 0} ${r.idle_gaps === 1 ? "gap" : "gaps"} · longest gap ${secs(r.longest_gap_ms)}. Skills with charges show no ready time; their cooling is the time they had none left.`;
  } else {
    note.textContent = "only your own cooldowns are known: the game sends no one else's, so others get presses and gaps only";
  }
}

// ---------------------------------------------------------------- buffs

let buffHover = null;
let buffLayout = null;
const buffGutter = () => 21 * fontPx();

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
    // How long it lasts: what the game said, else the longest span that started and
    // ended in the fight (a shield that breaks, or a buff cast again, ends early).
    // (An effect without an end says 2^32 - 1 ms.)
    lane.lasts = Math.max(0, ...lane.spans.map((s) => (s.duration_ms < 2 ** 31 ? s.duration_ms : 0) || 0));
    lane.longest = lane.lasts || Math.max(0, ...lane.spans.filter((s) => !s.before && !s.open).map((s) => s.end - s.start));
  }
  const list = [...lanes.values()];
  list.sort((a, b) => (a.kind === b.kind ? laneShare(b) - laneShare(a) : a.kind === "buff" ? -1 : 1));
  // One skill can put up several effects (Protection Circle: the circle, then Divine
  // Barrier) that the game data doesn't name apart. Tell them apart by how long they last,
  // or else by number; double-clicking the label names one.
  const groups = new Map();
  for (const lane of list) {
    const k = `${lane.kind}/${lane.label}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(lane);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const lengths = group.map((l) => (l.longest ? seconds(l.longest / 1000) : null));
    const byLength = lengths.every(Boolean) && new Set(lengths).size === group.length;
    [...group].sort((a, b) => a.effect - b.effect).forEach((lane, i) => {
      lane.siblings = group.length;
      lane.label += byLength ? ` · ${seconds(lane.longest / 1000)}` : ` · #${i + 1}`;
    });
  }
  lanesByKey = new Map(list.map((l) => [l.key, l]));
  return { list, debuffTarget };
}

function drawBuffTimeline() {
  const box = $("buff-timeline");
  const canvas = box.querySelector("canvas");
  const { list, debuffTarget } = buffLanes();
  const toggle = $("all-effects");
  toggle.textContent = allEffects ? "[players' effects]" : `[all effects${hiddenEffects ? ` +${hiddenEffects}` : ""}]`;
  toggle.title = allEffects
    ? "Show only what players put up"
    : "Also show mobs' effects, unnamed effects and passives that are up the whole fight";
  $("buffs-on-label").textContent = `on ${name(selection.player)}`;
  $("debuffs-on-label").textContent = `on ${debuffTarget != null ? name(debuffTarget) : "the target"}`;
  const laneH = Math.round(LANE_H * 0.8);
  const height = Math.max(laneH * 2, list.length * laneH) + AXIS_H;
  const { ctx, width } = setupCanvas(canvas, height);
  ctx.clearRect(0, 0, width, height);
  const gutter = buffGutter();
  const [t0, t1] = viewWindow("buffs");
  const x = (t) => gutter + ((width - 8 - gutter) * (t - t0)) / (t1 - t0);
  const plotBottom = list.length * laneH;
  drawTimeAxis(ctx, gutter, width - 8, plotBottom, t0, t1);
  if (!list.length) {
    ctx.fillStyle = css("--muted");
    ctx.font = canvasFont();
    ctx.textAlign = "center";
    ctx.fillText("no buffs or debuffs recorded for this player and target", (gutter + width) / 2, laneH);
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
    ctx.fillStyle = css("--text");
    ctx.font = canvasFont();
    const pctText = `${Math.round(laneShare(lane) * 100)}%`;
    const icon = laneH - 6;
    const img = iconImageFor(lane.iconKey);
    if (img) ctx.drawImage(img, 4, y + 3, icon, icon);
    else drawBlankIcon(ctx, 4, y + 3, icon, lane.label);
    ctx.fillStyle = css("--text");
    ctx.fillText(clipText(ctx, lane.label, gutter - 5 * fontPx() - icon - 6), icon + 10, y + laneH / 2);
    ctx.textAlign = "right";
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
    tip.replaceChildren(el("div", "t-head", lane.label));
    const row = (a, b) => {
      const r = el("div", "t-row");
      r.append(el("span", "", a), el("span", "", b));
      tip.append(r);
    };
    row("on", name(s.target));
    row("from", name(s.source));
    row("time", `${s.before ? "before " : ""}${clock(s.start)} – ${s.open ? "still up" : clock(s.end)}`);
    row("length", gap(s.end - s.start));
    row("uptime", uptimeText(lane));
    tip.hidden = false;
    placeTooltip(tip, box, buffHover[0], hit.y1 + 4);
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
  const lane = buffLabelAt(e.clientX - rect.left, e.clientY - rect.top);
  if (!lane) return;
  hideSkillTip();
  const input = el("input", "lane-name");
  const own = effectMeta(lane.effect);
  input.value = own && own.custom ? own.name : "";
  input.placeholder = lane.label;
  input.maxLength = 60;
  Object.assign(input.style, {
    top: `${Math.floor((e.clientY - rect.top) / buffLayout.laneH) * buffLayout.laneH}px`,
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

// The party's buffs on each player: a row per buff, a column per player, each cell the share
// of the player's time alive it was on them; the tooltip has the share of the fight, each
// caster's part and how often it went on. Plain cells, drawn when the data changes.
function drawPartyUptime() {
  const table = $("party-uptime");
  table.replaceChildren();
  const u = data.uptime;
  const rows = u ? u.party.filter((r) => allEffects || !unnamedLabel(effectLabel(r))) : [];
  $("party-uptime-box").hidden = !rows.length;
  if (!rows.length) return;
  const rowOf = (id) => [...data.view.players, ...(data.view.healing || [])].find((p) => p.id === id);
  const head = el("tr");
  head.append(th("buff", null, true));
  for (const p of u.players) {
    const h = el("th", `clickable${p.id === selection.player ? " selected" : ""}`);
    const who = el("div", "cell-name");
    const row = rowOf(p.id);
    who.append(iconOrBlank(classIconUrl(row && row.class_code), ""), el("span", "", name(p.id)));
    h.append(who);
    h.title = `see ${name(p.id)}'s buffs below`;
    h.addEventListener("click", () => selectPlayer(p.id));
    head.append(h);
  }
  table.append(head);
  const share = (ms, of) => (of ? `${Math.round((ms / of) * 100)}%` : "–");
  for (const r of rows) {
    const tr = el("tr");
    const label = el("td", "left");
    const cell = el("div", "cell-name");
    const text = effectLabel(r);
    cell.append(iconOrBlank(iconUrlFor(effectIconKey(r)), "", text), el("span", "", text));
    label.append(cell);
    label.title = `effect ${r.effects.join(", ")}`;
    tr.append(label);
    for (const p of u.players) {
      const c = r.cells.find((x) => x.player === p.id);
      const selected = p.id === selection.player ? " selected" : "";
      if (!c) {
        const td = el("td", `muted${selected}`, "–");
        td.title = `never on ${name(p.id)}`;
        tr.append(td);
        continue;
      }
      const td = barCell(share(c.alive_ms, p.alive_ms), p.alive_ms ? c.alive_ms / p.alive_ms : 0);
      if (selected) td.classList.add("selected");
      const lines = [`${text} on ${name(p.id)}`, `${pct(c.alive_ms, p.alive_ms)} of the time alive`];
      if (p.alive_ms < u.end_ms) lines.push(`${pct(c.fight_ms, u.end_ms)} of the fight (dead ${gap(u.end_ms - p.alive_ms)})`);
      else if (!p.timed) lines.push("of the whole fight: it was saved without the times of deaths");
      lines.push(`applied ${c.applied}×`);
      if (c.by.length) lines.push(`from ${c.by.map((s) => `${name(s.source)} ${share(s.ms, p.alive_ms)}`).join(", ")}`);
      td.title = lines.join("\n");
      tr.append(td);
    }
    table.append(tr);
  }
  // How long each was dead: what their shares leave out.
  const tr = el("tr");
  tr.append(el("td", "left muted", "time dead"));
  for (const p of u.players) {
    const dead = u.end_ms - p.alive_ms;
    const td = el("td", `muted${p.id === selection.player ? " selected" : ""}`, !p.timed ? "?" : dead ? gap(dead) : "–");
    td.title = !p.timed
      ? "this fight was saved without the times of deaths: shares are of the whole fight"
      : `${p.deaths} ${p.deaths === 1 ? "death" : "deaths"}${dead ? `, dead ${gap(dead)} of ${gap(u.end_ms)}` : ""}`;
    tr.append(td);
  }
  table.append(tr);
}

// The debuffs players kept on the target: each one's share of the fight, and each caster's.
function drawDebuffUptime() {
  const table = $("debuff-uptime");
  table.replaceChildren();
  const u = data.uptime;
  const on = target != null ? target : data.view.target_id;
  const rows = u ? u.debuffs.filter((r) => r.target === on && (allEffects || !unnamedLabel(effectLabel(r)))) : [];
  $("debuff-uptime-box").hidden = !rows.length;
  if (!rows.length) return;
  $("debuff-uptime-legend").textContent = `debuffs on ${name(on)}`;
  const head = el("tr");
  head.append(th("debuff", null, true), th("uptime"), th("applied"), th("by", null, true));
  table.append(head);
  for (const r of rows) {
    const tr = el("tr");
    const label = el("td", "left");
    const cell = el("div", "cell-name");
    const text = effectLabel(r);
    cell.append(iconOrBlank(iconUrlFor(effectIconKey(r)), "", text), el("span", "", text));
    label.append(cell);
    label.title = `effect ${r.effects.join(", ")}`;
    // In a run, of the fights the target was in, not the whole run.
    const of = r.of_ms || u.end_ms;
    const by = el("td", "left muted", r.by.map((s) => `${name(s.source)} ${pct(s.ms, of)}`).join(" · "));
    if (r.by.length > 1) by.title = "each caster's own time up: they overlap, so they can add up to more";
    const up = barCell(pct(r.ms, of), r.ms / of);
    if (of < u.end_ms) up.title = `of the ${gap(of)} ${name(on)} was fought, not the whole run`;
    tr.append(label, up, el("td", "", `${r.applied}×`), by);
    table.append(tr);
  }
}

// Each skill's casts, and the share of them that landed with each effect up.
function drawBuffsPerSkill() {
  const box = $("buffs-per-skill");
  box.replaceChildren();
  const p = selectedPlayer();
  if (!p) return;
  const { list } = buffLanes();
  const up = (lane, t) => lane.spans.some((s) => s.start <= t && t <= s.end);
  const skills = [...p.skills.entries()].filter(([, s]) => s.castTimes.length).sort((a, b) => b[1].damage - a[1].damage);
  if (!skills.length || !list.length) {
    box.append(el("p", "note", list.length ? "no casts" : "no buffs or debuffs recorded for this player and target"));
    return;
  }
  for (const [id, s] of skills.slice(0, 18)) {
    const card = el("div", "card");
    const head = el("div", "card-head");
    head.dataset.skill = s.shown;
    head.append(iconOrBlank(skillIconUrl(id), "", skillName(id)), el("span", "name", skillName(id)), el("span", "share", pct(s.damage, p.damage)));
    card.append(head, el("div", "sub", `${s.castTimes.length} casts · ${fmt(s.damage)}`));
    const rows = list.map((lane) => ({ lane, share: s.castTimes.filter((t) => up(lane, t)).length / s.castTimes.length })).filter((r) => r.share > 0);
    const always = rows.filter((r) => r.share >= 1);
    if (always.length) {
      card.append(el("div", "group", "ALWAYS UP"));
      const tags = el("div", "always");
      for (const r of always) {
        const t = el("span", "tag", r.lane.label);
        t.dataset.effect = r.lane.key;
        tags.append(t);
      }
      card.append(tags);
    }
    for (const kind of ["buff", "debuff"]) {
      const top = rows.filter((r) => r.lane.kind === kind && r.share < 1).sort((a, b) => b.share - a.share);
      if (!top.length) continue;
      card.append(el("div", "group", kind === "buff" ? `TOP BUFFS ON ${name(selection.player).toUpperCase()}` : "TOP DEBUFFS ON THE TARGET"));
      for (const r of top.slice(0, 3)) {
        const line = el("div", "uptime");
        const track = el("div", "track");
        const fill = el("div", `fill ${kind}`);
        fill.style.width = `${r.share * 100}%`;
        track.append(fill);
        const label = el("span", "label", r.lane.label);
        label.dataset.effect = r.lane.key;
        line.append(label, track, el("span", "pct", `${Math.round(r.share * 100)}%`));
        card.append(line);
      }
      if (top.length > 3) card.append(el("div", "sub", `+${top.length - 3} more`));
    }
    box.append(card);
  }
}

// ---------------------------------------------------------------- render & data

function render() {
  drawTabs();
  $("empty").hidden = !!data;
  // A fight picked from the history whose analysis is gone, rather than no fight at all.
  $("empty").textContent =
    selection.fight != null || selection.run ? "this fight's full analysis wasn't kept: only its summary, in the history" : "no fight to analyse yet";
  // With no fight, nothing of the last one stays on show (title, players, targets).
  $("toolbar").hidden = !data;
  $("copy-text").disabled = $("copy-image").disabled = !data;
  if (!data) {
    $("fight-label").textContent = "";
    $("live").hidden = true;
    $("players").replaceChildren();
    $("targets").replaceChildren();
    return;
  }
  drawHeader();
  drawChips();
  if (tab === "overview") {
    drawTiles();
    drawDpsChart();
    drawPlayersTable();
  } else if (tab === "skills") {
    drawSkills();
  } else if (tab === "crits") {
    drawCrits();
  } else if (tab === "rotation") {
    drawOpener();
    drawRotation();
    drawFollow("rotation");
    drawIntervals();
  } else if (tab === "buffs") {
    drawPartyUptime();
    drawDebuffUptime();
    drawBuffTimeline();
    drawBuffsPerSkill();
    drawFollow("buffs");
  } else if (tab === "healing" || tab === "taken") {
    drawFlow(tab);
  } else if (tab === "deaths") {
    drawDeaths();
  } else if (tab === "boss") {
    drawBossCasts();
    loadAlertMarks();
    drawHeldUp();
  }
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

// Most boss skills have no name in the game data: you name them here (names.json), and
// the meter's cast line uses the name from then on.
function nameBossSkill(cell, c) {
  const input = el("input", "rename-input");
  input.value = c.skill_name || "";
  input.placeholder = `skill ${c.skill}`;
  input.maxLength = 60;
  cell.replaceChildren(input);
  input.focus();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save && input.value.trim() !== (c.skill_name || "")) {
      await invoke("rename_skill", { skill: c.skill, name: input.value }).catch((err) => sayCopied(String(err)));
      load(true);
    } else {
      drawBossCasts();
    }
  };
  input.addEventListener("keydown", (k) => {
    k.stopPropagation();
    if (k.key === "Enter") finish(true);
    if (k.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

// Which boss skills warn in the overlay: as they look (a cast that marks the ground or
// takes 2.5 s or more), always, or never. Click the alert cell to go round them.
let alertMarks = {};
// As the app's rule (main.rs, DANGER_CAST_MS).
const looksDangerous = (c) => c.lands_ms > 0 || c.cast_ms >= 2500;

async function loadAlertMarks() {
  alertMarks = (await invoke("boss_skill_alerts").catch(() => null)) || {};
  if (tab === "boss") drawBossCasts();
}

function alertCell(c) {
  const mark = alertMarks[c.skill];
  const td = el("td", "alert-mark", mark === true ? "⚠ always" : mark === false ? "✕ never" : looksDangerous(c) ? "⚠" : "·");
  td.classList.toggle("on", mark === true || (mark == null && looksDangerous(c)));
  td.title = "Warn in the overlay: as it looks, always or never (click to change)";
  td.addEventListener("click", async () => {
    const next = mark == null ? true : mark === true ? false : null;
    await invoke("set_boss_skill_alert", { skill: c.skill, alert: next }).catch(() => {});
    loadAlertMarks();
  });
  return td;
}

function drawBossCasts() {
  const casts = data.view.boss_casts || [];
  // A fight with no boss casts can still show how the boss held up (holdup.js).
  $("boss-table").closest("fieldset").hidden = casts.length === 0;
  const count = new Map();
  for (const c of casts) count.set(c.skill, (count.get(c.skill) || 0) + 1);
  const routine = (c) => c.skill_name === "Attack" || count.get(c.skill) >= ROUTINE_CASTS;
  const hidden = casts.filter(routine).length;
  const btn = $("boss-frequent");
  btn.classList.toggle("on", showFrequent);
  btn.textContent = showFrequent ? "[frequent]" : `[frequent ${hidden}]`;
  const shown = casts.filter((c) => showFrequent || !routine(c));
  const bosses = new Set(casts.map((c) => c.boss));
  const table = $("boss-table");
  table.replaceChildren();
  if (!shown.length) {
    table.append(el("caption", "note", "only routine casts: show them with [frequent]"));
    return;
  }
  const head = el("tr");
  head.append(th("time", null, true));
  if (bosses.size > 1) head.append(th("boss", null, true));
  head.append(th("skill", null, true), th("cast"), th("lands"), th("alert", null, true), th("", null, true));
  table.append(head);
  for (const c of shown) {
    const tr = el("tr", c.stopped ? "faded" : "");
    tr.append(el("td", "left", clock(c.at_s * 1000)));
    if (bosses.size > 1) tr.append(el("td", "left", c.boss));
    const skill = el("td", "left rename", c.skill_name || `#${c.skill}`);
    skill.title = `skill ${c.skill} · double-click to name it`;
    skill.addEventListener("dblclick", () => nameBossSkill(skill, c));
    tr.append(
      skill,
      el("td", "", c.cast_ms ? `${(c.cast_ms / 1000).toFixed(1)} s` : "instant"),
      el("td", "", c.lands_ms ? `${(c.lands_ms / 1000).toFixed(1)} s${c.areas > 1 ? ` · ${c.areas} areas` : ""}` : "–"),
      alertCell(c),
      el("td", "left", c.stopped ? "✕ stopped" : ""),
    );
    table.append(tr);
  }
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
  return m && m.name && m.name !== "Attack" ? m.name : `#${skill}`;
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
function placeText(p) {
  if (!p) return null;
  const side = p.angle == null ? "" : p.angle <= 60 ? "in front of it" : p.angle >= 120 ? "behind it" : "beside it";
  return [`${p.distance_m.toFixed(p.distance_m < 10 ? 1 : 0)} m`, side];
}

function drawDeaths() {
  const deaths = data.view.deaths || [];
  const table = $("deaths-table");
  table.replaceChildren();
  drawKillers();
  if (!deaths.length) {
    table.append(el("caption", "note", "nobody died in this fight"));
    $("recap-legend").textContent = "recap";
    $("recap-tiles").replaceChildren();
    $("recap-facts").replaceChildren();
    $("recap-hits").replaceChildren();
    $("recap-heal").textContent = "";
    $("death-chart").hidden = true;
    $("deaths-strip-box").hidden = true;
    return;
  }
  deathPick = Math.min(deathPick, deaths.length - 1);
  const head = el("tr");
  head.append(th("time", null, true), th("who", null, true), th("killed by", null, true), th("to death"), th("back after"));
  table.append(head);
  deaths.forEach((d, i) => {
    const tr = el("tr", "clickable" + (i === deathPick ? " selected" : ""));
    tr.append(
      el("td", "left", clock(d.at_s * 1000)),
      el("td", "left", d.name),
      el("td", "left", [d.killer || "?", d.skill_name || (d.skill ? `#${d.skill}` : "")].filter(Boolean).join(" · ")),
      el("td", "", `${d.time_to_death_s.toFixed(1)} s`),
      el("td", "", d.revived_after_s != null ? `${d.revived_after_s.toFixed(1)} s` : "–"),
    );
    tr.addEventListener("click", () => pickDeath(i));
    table.append(tr);
  });
  $("deaths-strip-box").hidden = false;
  drawDeathStrip();
  drawRecap(deaths[deathPick]);
}

function pickDeath(i) {
  deathPick = i;
  deathHover = null;
  drawDeaths();
}

// What killed, most deaths first: in this fight, and over the session's fights against the
// boss when there are others.
function drawKillers() {
  const k = data.killers || { fights: 1, deaths: 0, rows: [] };
  const table = $("killers-table");
  table.replaceChildren();
  const session = k.fights > 1;
  $("killers-legend").textContent = session ? `what killed · ${k.deaths} deaths in ${k.fights} fights against it` : "what killed";
  $("killers-box").hidden = !k.rows.length;
  if (!k.rows.length) return;
  const head = el("tr");
  head.append(th("move", null, true), th("this fight"));
  if (session) head.append(th("session"), th("fights"));
  table.append(head);
  const most = Math.max(...k.rows.map((r) => (session ? r.deaths : r.here)), 1);
  for (const r of k.rows.filter((r) => session || r.here).slice(0, 12)) {
    const tr = el("tr");
    const label = el("td", "left bar-cell");
    const bar = el("div", "bar");
    bar.style.width = `${((session ? r.deaths : r.here) / most) * 100}%`;
    label.append(bar, el("span", "", r.skill ? r.name || `#${r.skill}` : "not known"));
    if (r.skill && r.name) label.title = `#${r.skill}`;
    tr.append(label, el("td", "", r.here ? String(r.here) : "–"));
    if (session) tr.append(el("td", "", String(r.deaths)), el("td", "", `${r.fights} of ${k.fights}`));
    table.append(tr);
  }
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
  const end = Math.max(derived.endMs, ...deaths.map(deathMs), 1000);
  const x = (t) => left + ((right - left) * t) / end;
  ctx.strokeStyle = css("--line-faint");
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, Math.round(top) + 0.5, right - left - 1, bottom - top);
  if (derived.hp) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    drawHpArea(ctx, derived.hp, x, (f) => bottom - (bottom - top) * f, derived.endMs, 0.22, css("--faint"));
    ctx.restore();
  }
  // The boss's casts are timed from the pull, a moment before the first hit.
  const lead = data.view.boss_now_s != null ? Math.max(0, data.view.boss_now_s - data.view.duration_s) : 0;
  ctx.fillStyle = css("--warn");
  for (const c of data.view.boss_casts || []) {
    if (!(c.cast_ms >= 2500 || c.lands_ms > 0)) continue;
    const t = (c.at_s - lead) * 1000;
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
    tip.replaceChildren(el("div", "t-head", `${near.d.name} · ${clock(near.d.at_s * 1000)}`), el("div", "", near.d.skill_name || (near.d.skill ? `#${near.d.skill}` : "not known")));
    tip.hidden = false;
    placeTooltip(tip, box, near.x, top);
  } else {
    tip.hidden = true;
  }
  canvas.style.cursor = near ? "pointer" : "";
}

function drawRecap(d) {
  const c = deathContext(d);
  $("recap-legend").textContent = `${d.name} at ${clock(d.at_s * 1000)}`;
  const tiles = $("recap-tiles");
  tiles.replaceChildren(
    tile("time to death", `${d.time_to_death_s.toFixed(1)} s`, "since full HP"),
    tile("taken", fmt(d.direct + d.over_time), `${fmt(d.direct)} direct · ${fmt(d.over_time)} over time`),
    tile("healed", fmt(d.healed), c.healers ? `healers up: ${c.healersUp} of ${c.healers}` : "in that time"),
    tile("revived", d.revived_after_s != null ? `${d.revived_after_s.toFixed(1)} s` : "–", d.revived_after_s != null ? "after the death" : "not in this fight"),
  );
  if (c.blow) {
    const parts = [c.blow.hits > 1 ? `${c.blow.hits} hits at once` : "", d.hp_before != null ? `from ${fmt(d.hp_before)} HP` : "", c.overkill ? `${fmt(c.overkill)} over` : ""];
    tiles.append(tile("killing blow", fmt(c.blow.amount), parts.filter(Boolean).join(" · ")));
  }
  if (d.window_s && d.skill) {
    const reached = d.also_hit + d.also_avoided;
    tiles.append(tile("the same move", reached ? `${d.also_hit} hit` : "only them", reached ? `${d.also_avoided} avoided it · of ${reached} others it reached` : "it reached nobody else"));
  }
  const place = placeText(d.place);
  if (place) tiles.append(tile("stood", place[0], place[1] ? `from the boss, ${place[1]}` : "from the boss"));
  if (d.boss_hp != null || d.mechanic) {
    tiles.append(tile("the boss", d.boss_hp != null ? `${(d.boss_hp * 100).toFixed(1)}%` : "–", d.mechanic || (c.together ? `${c.together} more died within ${TOGETHER_S} s` : "HP then")));
  }

  // In words: the move, the cast it came from and whether the overlay warns of it, and
  // who went with them.
  const facts = $("recap-facts");
  facts.replaceChildren();
  const fact = (label, text, cls) => {
    const p = el("p", "fact");
    p.append(el("span", "key", label), el("span", cls || "", text));
    facts.append(p);
  };
  if (c.cause) {
    const k = c.cause;
    const what = k.skill_name || `#${k.skill}`;
    const cast = k.cast_ms ? `a ${(k.cast_ms / 1000).toFixed(1)} s cast` : "no cast time";
    const marked = k.areas ? ` · ${k.areas} marked ${k.areas === 1 ? "spot" : "spots"}, landing ${(k.lands_ms / 1000).toFixed(1)} s on` : "";
    fact("from", `${what}, begun ${k.before_s.toFixed(1)} s before · ${cast}${marked}`);
    fact("warning", k.warned ? "the overlay warns of this cast" : "the overlay doesn't warn of this cast (the [boss] tab can mark it)", k.warned ? "good" : "warn-text");
  } else if (d.window_s && d.skill) {
    fact("from", "no boss cast seen for it (a helper's, or one with no cast message)");
  }
  if (d.mechanic) fact("during", d.mechanic);
  if (c.together) fact("with", `${c.together} more ${c.together === 1 ? "death" : "deaths"} within ${TOGETHER_S} s`);
  // What was on them as they died, mobs' first (fights saved by v0.58.0 have none).
  const on = (d.effects || []).map((x) => `${x.name || `#${x.effect}`}${x.stacks > 1 ? ` ×${x.stacks}` : ""}${x.from_mob ? " (a mob's)" : ""}`);
  if (on.length) fact("on them", on.join(" · "));

  drawDeathChart(d);

  const table = $("recap-hits");
  table.replaceChildren();
  const head = el("tr");
  head.append(th("before", null, true), th("from", null, true), th("skill", null, true), th("damage"), th("hp after"));
  table.append(head);
  const hits = d.hits || [];
  hits.forEach((h, i) => {
    const last = i === hits.length - 1;
    const tr = el("tr", last ? "selected" : "");
    tr.append(
      el("td", "left", `-${h.before_s.toFixed(1)} s`),
      el("td", "left", h.from),
      el("td", "left", (h.skill_name || `#${h.skill}`) + (h.dot ? " (over time)" : "") + (h.reflected ? " (reflected)" : "")),
      el("td", "", fmt(h.amount)),
      el("td", "", h.hp == null ? "–" : fmt(h.hp)),
    );
    table.append(tr);
  });
  if (!hits.length) table.append(el("caption", "note", "no hits seen on them before this"));
  const heal = d.last_heal;
  $("recap-heal").textContent = heal
    ? `last heal: ${heal.skill_name || `#${heal.skill}`} from ${heal.from}, ${heal.before_s.toFixed(1)} s before (${fmt(heal.amount)})`
    : "no heals on them in this fight";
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
    if (!lanes.has(label)) lanes.set(label, []);
    lanes.get(label).push({ from: Math.min(d.window_s, before(e.start)), to: Math.max(0, before(e.end)) });
  }
  return { hits, heals, effects: [...lanes].map(([label, spans]) => ({ label, spans })).slice(0, 5) };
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
    ctx.fillText(fmt(max * f), left - 6, y(max * f));
  }
  const all = top + plotH + (nCast ? nCast * laneH + 0.5 * fs : 0) + (ev.effects.length ? ev.effects.length * laneH + 0.5 * fs : 0);
  const step = timeStep(span * 1000, right - left) / 1000;
  ctx.textBaseline = "top";
  for (let s = 0; s <= span; s += step) {
    ctx.fillStyle = css("--faint");
    ctx.textAlign = s === 0 ? "right" : "center";
    ctx.fillText(s === 0 ? "death" : `-${s.toFixed(step < 1 ? 1 : 0)} s`, s === 0 ? right : x(s), all + 4);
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
    path(true);
    area();
    ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
    ctx.fill();
  }
  path(false);
  area();
  ctx.fillStyle = css("--bad");
  ctx.globalAlpha = 0.3;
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
    ctx.fillText("casts", left - 6, ly + (nCast * laneH) / 2);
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
        const label = c.skill_name || `#${c.skill}`;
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
    const row = (label, value, cls) => {
      const r = el("div", "t-row");
      r.append(el("span", "", label), el("span", cls || "", value));
      return r;
    };
    tip.replaceChildren(el("div", "t-head", s < 0.05 ? "the death" : `${s.toFixed(1)} s before`), row("hp", `${fmt(hp)}${d.max_hp ? ` · ${Math.round((hp / d.max_hp) * 100)}%` : ""}`));
    const shield = shieldAt(s);
    if (shield) tip.append(row("shield", fmt(shield)));
    const nearS = Math.max(0.25, (span / (right - left)) * 4);
    for (const h of ev.hits.filter((h) => Math.abs(h.s - s) <= nearS).slice(-6)) tip.append(row(`${moveName(h.skill)}${h.dot ? " (over time)" : ""}${h.reflected ? " (reflected)" : ""}`, `-${fmt(h.amount)}`, "bad-text"));
    for (const h of ev.heals.filter((h) => Math.abs(h.s - s) <= nearS).slice(-4)) tip.append(row(`${skillName(h.skill)} · ${name(h.from)}`, `+${fmt(h.amount)}`, "good"));
    for (const c of casts.filter((c) => s <= c.before_s && s >= c.before_s - Math.max(0.3, (c.cast_ms + c.lands_ms) / 1000))) {
      tip.append(row(c.skill_name || `#${c.skill}`, c.cast_ms ? `${(c.cast_ms / 1000).toFixed(1)} s cast${c.warned ? " · warned" : ""}` : c.warned ? "warned" : "cast"));
    }
    tip.hidden = false;
    placeTooltip(tip, box, deathHover, top + 10);
  } else {
    tip.hidden = true;
  }
}

function selectPlayer(id) {
  selection.player = id;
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

async function load(force) {
  try {
    const s = await invoke("analysis_stamp", { fight: selection.fight, run: selection.run });
    if (!force && s === stamp) return;
    stamp = s;
    const started = performance.now();
    const d = await invoke("analysis_data", { fight: selection.fight, run: selection.run });
    data = d || null;
    if (data) {
      if (target != null && !data.hits.some((h) => h.target === target)) target = null;
      derived = derive();
      // Healers who dealt no damage can be picked too (in the party buffs table).
      const ids = data.view.players.map((p) => p.id);
      const kept = [...ids, ...(data.view.healing || []).map((p) => p.id), ...(data.uptime ? data.uptime.players.map((p) => p.id) : [])];
      if (!kept.includes(selection.player)) {
        const self = data.view.players.find((p) => p.is_self);
        selection.player = self ? self.id : ids[0];
      }
    }
    render();
    loadMs = performance.now() - started;
  } catch (e) {
    $("fight-label").textContent = String(e);
  }
}

for (const b of document.querySelectorAll("#tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    render();
  });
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
  });
  canvas.addEventListener("mouseleave", () => {
    flowHover[k] = null;
    drawFlow(k);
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
  const series = perSecondSeries(data.hits, data.view.players.slice(0, MAX_SERIES).map((p) => p.id), (h) => h.player);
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
    sayCopied("copied: paste it in Discord");
  } catch (e) {
    sayCopied(`couldn't copy: ${e}`);
  }
});

$("copy-image").addEventListener("click", async () => {
  if (!data) return;
  try {
    // The item takes the promise, so the copy keeps the click's permission.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": summaryImage() })]);
    sayCopied("image copied: paste it in Discord");
  } catch (e) {
    sayCopied(`couldn't copy: ${e}`);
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
    ["cooldown", byLevel(d.cooldown_s, seconds)],
    ["cast", byLevel(d.cast_s, seconds)],
    ["MP", byLevel(d.mp, (n) => fmt(n))],
    ["range", d.range],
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
    tip.append(el("div", "st-group", chosen.length ? `specialties · ${chosen.length} chosen` : "specialties · none chosen"));
    // The chosen ones in full; the others one line each, dimmed.
    for (const spec of d.specs) {
      const n = specNumber(spec);
      const on = d.chosen.includes(n);
      const row = el("div", `st-spec${on ? " on" : ""}`);
      row.append(el("span", "st-mark", on ? "✓" : String(n)), el("span", "st-spec-text", spec.desc));
      if (spec.unlock) row.append(el("span", "st-unlock", `lv ${spec.unlock}`));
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
  tipHead(tip, skillIconUrl(id), skillName(id), kind || `skill ${id}`);
  const scaled = d ? appendSkillDetails(tip, d, false) : false;

  // From this fight: how often the selected player cast it.
  const s = selectedPlayer() && selectedPlayer().skills.get(groupOf(id));
  if (s && s.castTimes.length) {
    const t = s.castTimes;
    let shortest = Infinity;
    for (let i = 1; i < t.length; i++) shortest = Math.min(shortest, t[i] - t[i - 1]);
    const parts = [`${t.length} cast${t.length === 1 ? "" : "s"}`];
    if (shortest < Infinity) parts.push(`shortest gap ${gap(shortest)}`);
    tip.append(el("div", "st-measured", `this fight · ${parts.join(" · ")}`));
  }
  if (scaled) tip.append(el("div", "st-note", `a → b: level 1 → ${d.max_level || "max"} (the game doesn't say which level)`));
  else if (!d) tip.append(el("div", "st-note", "no description in the game data"));
}

// A buff or debuff: what it is, how it went in this fight, and what its skill does.
function buildEffectTip(lane) {
  const tip = $("skill-tip");
  tip.replaceChildren();
  const on = lane.kind === "buff" ? name(selection.player) : name(lane.spans[0].target);
  tipHead(tip, iconUrlFor(lane.iconKey), lane.label, `${lane.kind} on ${on}`);
  const line = el("div", "st-facts");
  const fact = (k, v) => {
    const f = el("span");
    f.append(el("span", "k", `${k} `), document.createTextNode(v));
    line.append(f);
  };
  fact("uptime", uptimeText(lane));
  fact("applied", `${lane.spans.length}×`);
  if (lane.lasts) fact("lasts", seconds(lane.lasts / 1000));
  else if (lane.longest) fact("lasts", `up to ${gap(lane.longest)}`);
  tip.append(line);
  const sources = [...new Set(lane.spans.map((s) => s.source).filter((x) => x != null))];
  if (sources.length) {
    const more = sources.length > 3 ? ` +${sources.length - 3}` : "";
    tip.append(el("div", "st-measured", `from ${sources.slice(0, 3).map(name).join(", ")}${more}`));
  }
  const d = lane.skill != null ? skillInfo(lane.skill) : null;
  let scaled = false;
  if (d) {
    tip.append(el("div", "st-group", `from the skill ${skillName(lane.skill)}`));
    scaled = appendSkillDetails(tip, d, true);
  }
  if (lane.siblings) {
    tip.append(el("div", "st-measured", `one of ${lane.siblings} effects this skill puts up; the game data doesn't name them apart`));
  }
  if (scaled) tip.append(el("div", "st-note", `a → b: level 1 → ${d.max_level || "max"}`));
  tip.append(el("div", "st-note", `effect ${lane.effect} · double-click the label to name it`));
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
  const n = Number(e.key);
  if (n >= 1 && n <= 7 && !e.ctrlKey && !e.altKey) {
    tab = DIGIT_TABS[n - 1];
    render();
  }
});

new ResizeObserver(queueRedraw).observe($("scroll"));

tauri.event.listen("analysis-select", (e) => {
  const run = e.payload.run ?? null;
  const fightChanged = e.payload.fight !== selection.fight || String(run) !== String(selection.run);
  selection = { fight: e.payload.fight, run, player: e.payload.player ?? selection.player };
  if (fightChanged) {
    target = null;
    zoom.rotation = null;
    zoom.buffs = null;
  }
  load(true);
});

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
  selection = await invoke("analysis_selection").catch(() => selection);
  await load(true);
  // Live fights refresh every second, or less often when a refresh is costly.
  const poll = async () => {
    // A hidden window still says it's visible (document.hidden), so ask the window.
    const shown = await win.isVisible().catch(() => true);
    // Only the live fight changes; saved fights and runs don't.
    if (selection.fight == null && selection.run == null && shown) await load(false);
    setTimeout(poll, Math.min(5000, Math.max(POLL_MS, loadMs * 10)));
  };
  setTimeout(poll, POLL_MS);
})();

$("all-effects").addEventListener("click", () => {
  allEffects = !allEffects;
  render();
});
