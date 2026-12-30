// The vitals arcs widget: arcs either side of your character, as GT Companion's center HUD
// has them, with no box. At first on the left your HP (outer) with your stamina inside it,
// on the right your MP with your flight power inside it (each can go to any side, outside or
// in, or be turned off), each filling from the bottom; your cast
// under your feet (a charged skill you're holding fills to its top level, with a mark at
// each level, and stays full until you let go). Drawn to the widget's size (arrange it around your character), in the
// look chosen in the settings (overlay → vitals arcs): solid, thin, segmented, gradient,
// framed or ticked arcs, a damage trail on the HP arc, how
// round and thick they are, whether their tracks always show, the numbers (value, percent or both; their size,
// what's behind them, at the arcs' top or bottom ends), and the cast as an arc or a straight
// bar with its time at each end. Max HP is the game's; until it sends it, the highest HP
// seen stands in. Stamina and flight power read full until the game sends them (it sends
// them only as they change).
//
// A Brawler's Rage has an arc of its own over your head, as the cast has under your feet (no
// side arc moves for it), shown only once the game has sent your Rage. Its max fills the
// arc but is never shown as a number: the game's stat that should be it has never been
// seen, and until it comes the max is an estimate (the highest seen, at least 1,250).
// Full, and not in Rampage, the arc pulses and the sound chosen plays once (settings →
// vitals arcs → rage).

// (The effects, and the notches at a charge's levels, are in arcfx.js, loaded first.)
// The shield has the effect too, in its own colour, along its stretch of the HP arc.
fxKeys = [...fxKeys, "shield"];
fxOn = { shield: "hp" };

// Smooth enough for a cast.
const POLL_MS = 100;
// Below this share of HP, the HP arc glows.
const LOW_HP = 0.3;
// HP warning colours (settings → vitals arcs): the HP arc yellow from half HP, red from a
// fifth; or the player's own Warning and Danger colours, made to read on the arc's dark track
// (theme.js).
const HP_WARN = [
  [0.2, "var(--bad-own, #e5383b)"],
  [0.5, "var(--warn-own, #f5c542)"],
];
// Stamina and flight power are sent in hundredths of what the game shows.
const HUNDREDTHS = 100;

// ---------------------------------------------------------------- the look

// As the settings have it (vitals.rs); these until they're read.
let setup = { style: "solid", effect: "none", effect_strength: 100, effect_brightness: 100, effect_size: 100, effect_speed: 100, roundness: 50, text_size: 100, text_backing: "outline", text_at: "top", numbers: "value", cast: "arc", width: 100, always_show: false, show_cast: true, trail: false, hp_warn: false, hidden_arcs: [], arc_spots: {}, hide_full: false, rage_arc: true, rage_pulse: true, rage_in_fight: true, rage_sound: "none" };

// The side arcs hidden for now because they're full (hide when full).
const fullNow = new Set();

// Each side arc's spot: a side, outside or in (as at first, unless moved in the settings).
const SPOTS = { hp: "left-outer", stamina: "left-inner", mp: "right-outer", flight: "right-inner" };
const spotOf = (k) => (setup.arc_spots || {})[k] || SPOTS[k];

// A side arc turned off in the settings (only HP and stamina, say), or the Rage arc.
const arcOff = (k) => (k === "rage" ? setup.rage_arc === false : (setup.hidden_arcs || []).includes(k));

// At roundness 50 (as the arcs always were) each side arc bends this far either side of its
// middle, and the cast's arc this far either side of straight down; at 100, twice as far;
// at 0, straight. Angles in degrees.
const SIDE_BEND = 28;
const CAST_BEND = 32;
// The cast's circle at roundness 50, as a share of the side arcs'.
const CAST_R = 0.42;
// Segmented arcs: cells of this much of the arc (of 100), less the gap between them.
const CELL = 5;
const CELL_GAP = 1.2;
// Ticks: marks across the side arcs at these shares.
const TICKS = [0.25, 0.5, 0.75];
// The damage trail: how long the HP lost stays before it shrinks away (the shrinking is
// panel.css's).
const TRAIL_HOLD_MS = 600;

const SVG = "http://www.w3.org/2000/svg";
const ARCS = ["hp", "stamina", "mp", "flight", "cast", "rage"];

function svgEl(tag, cls) {
  const e = document.createElementNS(SVG, tag);
  if (cls) e.setAttribute("class", cls);
  return e;
}

// Each arc's track, fill and numbers (its value; its percent when both are shown, or the
// cast bar's time left), and the cast bar's whole time; plates behind the numbers.
const parts = {};
let plates;
let ticks;
function build() {
  const svg = $("arcs");
  plates = svgEl("g");
  const defs = svgEl("defs");
  const lines = svgEl("g");
  ticks = svgEl("g", "arc-ticks");
  const texts = svgEl("g");
  svg.replaceChildren(defs, plates, lines, ticks, texts);
  for (const k of ARCS) {
    // The framed look's frame, under the track.
    const frame = svgEl("path", `arc-frame ${k}`);
    const track = svgEl("path", `arc-track ${k}`);
    const fill = svgEl("path", `arc-fill ${k}`);
    fill.setAttribute("pathLength", "100");
    track.setAttribute("pathLength", "100");
    lines.append(frame, track);
    // The HP arc's damage trail, under its fill.
    let trail = null;
    if (k === "hp") {
      trail = svgEl("path", "arc-trail hp");
      trail.setAttribute("pathLength", "100");
      lines.append(trail);
    }
    lines.append(fill);
    // The gradient look's: dark at the arc's start, its colour where the fill ends (moved
    // there as it fills).
    const grad = svgEl("linearGradient", `arc-grad ${k}`);
    grad.id = `grad-${k}`;
    grad.setAttribute("gradientUnits", "userSpaceOnUse");
    grad.append(svgEl("stop", "g0"), svgEl("stop", "g1"));
    grad.lastChild.setAttribute("offset", "1");
    defs.append(grad);
    const value = svgEl("text", `arc-text ${k}`);
    const pct = svgEl("text", `arc-text arc-pct ${k}`);
    texts.append(value, pct);
    parts[k] = { frame, track, trail, fill, grad, value, pct };
  }
  // The shield, over the HP arc's fill.
  parts.shield = svgEl("path", "arc-shield");
  parts.shield.setAttribute("pathLength", "100");
  lines.append(parts.shield);
  parts.castEnd = svgEl("text", "arc-text cast cast-end");
  texts.append(parts.castEnd);
  // A charged skill's levels: notches across the cast, light on its track (under the fill)
  // and dark on the fill (over it) where it has passed them.
  parts.castMarks = svgEl("path", "arc-cast-marks");
  parts.castMarksOn = svgEl("path", "arc-cast-marks on");
  for (const m of [parts.castMarks, parts.castMarksOn]) m.setAttribute("pathLength", "100");
  lines.insertBefore(parts.castMarks, parts.cast.fill);
  lines.append(parts.castMarksOn);
  // Rage full: a glow under the Rage arc, fading in and out (panel.css).
  parts.rageGlow = svgEl("path", "arc-rage-glow");
  lines.insertBefore(parts.rageGlow, parts.rage.frame);
}

function applySetup() {
  const svg = $("arcs");
  // Ticks are the thin look with marks.
  const look = setup.style === "ticks" ? "look-thin look-ticks" : `look-${setup.style}`;
  svg.setAttribute("class", `arcs ${look} effect-${setup.effect || "none"}${FX[setup.effect] ? " fx" : ""} backing-${setup.text_backing}${svg.classList.contains("low") ? " low" : ""}`);
  svg.style.setProperty("--vt", String(setup.text_size / 100));
  // Colours of your own; the rest as built in (panel.css).
  for (const k of ["hp", "stamina", "mp", "flight", "cast", "shield", "rage"]) {
    const c = (setup.colours || {})[k];
    if (isHexColor(c)) svg.style.setProperty(`--arc-${k}`, c);
    else svg.style.removeProperty(`--arc-${k}`);
  }
  hpColourNow = undefined;
  layoutArcs();
  draw(lastBars);
  fxColours();
  runFx();
}

// The HP arc's colour as its HP has it (HP warning colours): null, its own.
let hpColourNow;
function hpColour(hp) {
  const warn = setup.hp_warn && hp != null ? HP_WARN.find(([at]) => hp <= at) : null;
  const colour = warn ? warn[1] : null;
  if (colour === hpColourNow) return;
  hpColourNow = colour;
  const svg = $("arcs");
  const own = (setup.colours || {}).hp;
  if (colour) svg.style.setProperty("--arc-hp", colour);
  else if (isHexColor(own)) svg.style.setProperty("--arc-hp", own);
  else svg.style.removeProperty("--arc-hp");
  // The effect in it too.
  fxColours();
}

// ---------------------------------------------------------------- geometry

const fix = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
const rad = (deg) => (deg * Math.PI) / 180;

function geometry() {
  const svg = $("arcs");
  const w = svg.clientWidth;
  const h = svg.clientHeight;
  const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 13;
  const ts = (fs * setup.text_size) / 100;
  const thin = setup.style === "thin" || setup.style === "ticks";
  // The arcs' thickness, as the look has it times the width chosen.
  const k = (setup.width || 100) / 100;
  const outer1 = thin ? Math.max(2, fs * 0.2) : Math.max(5, fs * 0.6);
  const outer = outer1 * k;
  const inner = (thin ? Math.max(2, fs * 0.16) : Math.max(3, fs * 0.38)) * k;
  const gap = thin ? Math.max(4, fs * 0.5) : inner * 0.7;
  // Room past the glow, and past the ticks look's notches (see drawTicks). None for an
  // effect: that draws past the widget's own box (see the bleed, below), so choosing one
  // never moves or resizes the arcs.
  const past = (thin ? 4 : 1) + (setup.style === "ticks" ? fs * 0.95 : 0);
  // The outer arcs' outer edges stay where they are whatever their width (they thicken
  // inward), and so does their length: `pad0` is the room at the look's own width.
  const pad = outer / 2 + past;
  const pad0 = outer1 / 2 + past;
  // Room for the numbers past the arcs' ends (the same at both, so the arcs stay centred),
  // from the overlay's text size alone: the numbers' own settings never move the arcs.
  const room = fs * 1.6;
  const len = Math.max(20, h - 2 * pad0 - 2 * room);
  const bend = Math.min(2 * SIDE_BEND, (SIDE_BEND * setup.roundness) / 50);
  return { w, h, fs, ts, outer, inner, gap, pad, pad0, len, bend, cx: w / 2, cy: h / 2 };
}

// A side arc, `d` in from the outer one's line, bottom to top: its path and its two ends.
// Round, it's part of a circle bulging outward with the outer arc `len` tall; straight, a
// line.
function sideArc(g, left, d) {
  const inward = left ? 1 : -1;
  const edge = left ? g.pad : g.w - g.pad;
  if (g.bend < 0.5) {
    const x = edge + inward * d;
    const bottom = [x, g.cy + g.len / 2];
    const top = [x, g.cy - g.len / 2];
    return { d: `M ${fix(bottom)} L ${fix(top)}`, top, bottom };
  }
  const t = rad(g.bend);
  const big = g.len / (2 * Math.sin(t));
  const cx = edge + inward * big;
  const r = big - d;
  const x = cx - inward * r * Math.cos(t);
  const bottom = [x, g.cy + r * Math.sin(t)];
  const top = [x, g.cy - r * Math.sin(t)];
  return { d: `M ${fix(bottom)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 ${left ? 1 : 0} ${fix(top)}`, top, bottom };
}

// The cast: an arc under your feet (as round as the side arcs), or a straight bar there.
function castShape(g) {
  const base = Math.min(g.w / 2 - g.pad0, g.len / (2 * Math.sin(rad(SIDE_BEND)))) * CAST_R;
  const low = g.cy + base;
  const half = base * Math.sin(rad(CAST_BEND));
  const left = [g.cx - half, low];
  const right = [g.cx + half, low];
  const bend = Math.min(2 * CAST_BEND, (CAST_BEND * setup.roundness) / 50);
  if (setup.cast === "bar" || bend < 0.5) {
    const bar = setup.cast === "bar";
    // The bar a little wider than the arc, level with its lowest point.
    const b = bar ? half * 1.25 : half;
    return { d: `M ${fix([g.cx - b, low])} L ${fix([g.cx + b, low])}`, left: [g.cx - b, low], right: [g.cx + b, low], low, bar };
  }
  // The same width whatever the bend: a circle through both ends with its lowest point at
  // `low`.
  const r = half / Math.sin(rad(bend));
  const top = low - r * (1 - Math.cos(rad(bend)));
  return { d: `M ${fix([left[0], top])} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 0 ${fix([right[0], top])}`, left: [left[0], top], right: [right[0], top], low, bar: false };
}

// The Rage arc: over your head, the cast's arc turned up (as round as it), from left to
// right.
function rageShape(g) {
  const base = Math.min(g.w / 2 - g.pad0, g.len / (2 * Math.sin(rad(SIDE_BEND)))) * CAST_R;
  const high = g.cy - base;
  const half = base * Math.sin(rad(CAST_BEND));
  const bend = Math.min(2 * CAST_BEND, (CAST_BEND * setup.roundness) / 50);
  if (bend < 0.5) return { d: `M ${fix([g.cx - half, high])} L ${fix([g.cx + half, high])}`, left: [g.cx - half, high], right: [g.cx + half, high], high };
  // A circle through both ends with its highest point at `high`.
  const r = half / Math.sin(rad(bend));
  const ends = high + r * (1 - Math.cos(rad(bend)));
  const [left, right] = [[g.cx - half, ends], [g.cx + half, ends]];
  return { d: `M ${fix(left)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${fix(right)}`, left, right, high };
}

function place(t, [x, y], anchor) {
  t.setAttribute("x", x.toFixed(1));
  t.setAttribute("y", y.toFixed(1));
  t.setAttribute("text-anchor", anchor);
}

// Lays the arcs and their numbers out for the widget's size and the look.
function layoutArcs() {
  const svg = $("arcs");
  const g = geometry();
  if (!g.w || !g.h) return;
  svg.setAttribute("viewBox", `0 0 ${g.w} ${g.h}`);
  const step = g.outer / 2 + g.gap + g.inner / 2;
  // Each arc in its spot; on a side whose outer arc is off, the inner one moves out to its
  // place (two arcs, one each side, say).
  const arcs = {};
  const sides = [];
  // Each side arc's layer as drawn (an inner arc alone on its side is drawn outside).
  const layers = {};
  for (const side of ["left", "right"]) {
    const left = side === "left";
    const at = (layer) => Object.keys(SPOTS).find((k) => spotOf(k) === `${side}-${layer}`);
    const [o, i] = [at("outer"), at("inner")];
    const outer = [sideArc(g, left, 0), g.outer];
    if (o) [arcs[o], layers[o]] = [outer, "outer"];
    if (i) [arcs[i], layers[i]] = [[sideArc(g, left, step), g.inner], "inner"];
    const shown = [o, i].filter((k) => k && !arcOff(k));
    if (shown.length === 1) [arcs[shown[0]], layers[shown[0]]] = [outer, "outer"];
    if (shown.length) sides.push([shown[0], shown[1], left]);
  }
  const cast = castShape(g);
  arcs.cast = [cast, cast.bar ? Math.max(2, g.inner * 0.6) : g.inner];
  const rage = rageShape(g);
  arcs.rage = [rage, g.inner];
  const framed = setup.style === "framed";
  // Framed: the fill inset in its track, the frame just outside it.
  const fillWidth = (width) => (framed ? Math.max(1.5, width - Math.max(2, width * 0.3)) : width);
  for (const [k, [shape, width]] of Object.entries(arcs)) {
    const p = parts[k];
    for (const e of [p.frame, p.track, p.trail, p.fill]) if (e) e.setAttribute("d", shape.d);
    p.track.style.strokeWidth = `${width}px`;
    p.fill.style.strokeWidth = `${fillWidth(width)}px`;
    if (p.trail) p.trail.style.strokeWidth = `${fillWidth(width)}px`;
    p.frame.style.strokeWidth = `${width + 3}px`;
    p.track.style.strokeDasharray = setup.style === "segmented" && k !== "cast" ? `${CELL - CELL_GAP} ${CELL_GAP}` : "";
  }
  parts.rageGlow.setAttribute("d", rage.d);
  parts.rageGlow.style.strokeWidth = `${g.inner * 2.2}px`;
  parts.shield.setAttribute("d", arcs.hp[0].d);
  parts.shield.style.strokeWidth = `${fillWidth(arcs.hp[1])}px`;
  for (const m of [parts.castMarks, parts.castMarksOn]) {
    m.setAttribute("d", arcs.cast[0].d);
    m.style.strokeWidth = `${fillWidth(arcs.cast[1])}px`;
  }
  drawTicks(arcs, g, sides.map(([o]) => o));
  layoutFx(arcs, layers, g);

  // The numbers, the outer arc's over the inner's, beside the chosen ends and inward of
  // both arcs' ends: the arcs bend outward from their ends, so nothing of them is further
  // in, and the numbers never cross them. With both, the percents go past the ends (over
  // the top ones, under the bottom ones), either side of the gap between the two arcs,
  // and the values a line further along the arcs, clear of them.
  const ts = g.ts;
  const both = setup.numbers === "both";
  for (const [outerKey, innerKey, left] of sides) {
    // One arc alone on its side: its numbers placed as the outer's, by it.
    const o = arcs[outerKey][0];
    const i = innerKey ? arcs[innerKey][0] : o;
    const inward = left ? 1 : -1;
    const anchor = left ? "start" : "end";
    const away = left ? "end" : "start";
    const end = setup.text_at === "bottom" ? "bottom" : "top";
    // Between the two arcs' ends, and a little either side of it.
    const mid = (o[end][0] + i[end][0]) / 2;
    const apart = ts * 0.15;
    const x = i[end][0] + inward * ((innerKey ? g.inner : g.outer) / 2 + ts * 0.35);
    if (end === "bottom") {
      // Upward from the outer arc's bottom end, as the top's mirrored: the outer arc's
      // value lowest, by its end (the lower one), the inner arc's over it, by its own.
      const y = o.bottom[1] + ts * 0.75 - (both ? ts : 0);
      place(parts[outerKey].value, [x, y], anchor);
      const py = Math.max(o.bottom[1], i.bottom[1]) + g.outer / 2 + ts * 0.9;
      if (!innerKey) place(parts[outerKey].pct, [mid, py], "middle");
      else {
        place(parts[innerKey].value, [x, y - ts], anchor);
        place(parts[outerKey].pct, [mid - inward * apart, py], away);
        place(parts[innerKey].pct, [mid + inward * apart, py], anchor);
      }
    } else {
      // Downward from the outer arc's top end.
      const y = o.top[1] - ts * 0.15 + (both ? ts : 0);
      place(parts[outerKey].value, [x, y], anchor);
      const py = Math.min(o.top[1], i.top[1]) - g.outer / 2 - ts * 0.45;
      if (!innerKey) place(parts[outerKey].pct, [mid, py], "middle");
      else {
        place(parts[innerKey].value, [x, y + ts], anchor);
        place(parts[outerKey].pct, [mid - inward * apart, py], away);
        place(parts[innerKey].pct, [mid + inward * apart, py], anchor);
      }
    }
  }
  if (cast.bar) {
    // The skill over the bar, the time left under its left end, the whole time under its
    // right.
    place(parts.cast.value, [g.cx, cast.low - ts * 0.55], "middle");
    place(parts.cast.pct, [cast.left[0], cast.low + ts * 1.0], "start");
    place(parts.castEnd, [cast.right[0], cast.low + ts * 1.0], "end");
  } else {
    place(parts.cast.value, [g.cx, cast.low + g.inner + ts], "middle");
  }
  // Rage's over its arc; with both, its percent by the arc's right end.
  place(parts.rage.value, [g.cx, rage.high - g.inner / 2 - ts * 0.45], "middle");
  place(parts.rage.pct, [rage.right[0] + g.inner / 2 + ts * 0.25, rage.right[1] + ts * 0.3], "start");
  drawPlates();
}

// The ticks look's marks: notches like a ruler's on the outside of each side's outer arc
// (`outers`: HP and MP at first), clear of both arcs, at a quarter, half (longer) and three
// quarters of the way up.
function drawTicks(arcs, g, outers) {
  const marks = [];
  if (setup.style === "ticks") {
    for (const k of outers) {
      const path = parts[k].track;
      const len = path.getTotalLength();
      const from = arcs[k][1] / 2 + Math.max(2, g.fs * 0.15);
      for (const t of TICKS) {
        const [a, b] = [path.getPointAtLength(len * t - 0.5), path.getPointAtLength(len * t + 0.5)];
        // Across the arc (its direction there, turned a quarter), away from the middle.
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const n = Math.hypot(dx, dy) || 1;
        const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
        let [nx, ny] = [-dy / n, dx / n];
        if ((mx + nx - g.cx) ** 2 < (mx - g.cx) ** 2) [nx, ny] = [-nx, -ny];
        const long = g.fs * (t === 0.5 ? 0.75 : 0.45);
        const line = svgEl("line", `arc-tick ${k}`);
        line.dataset.at = String(t);
        line.setAttribute("x1", (mx + nx * from).toFixed(1));
        line.setAttribute("y1", (my + ny * from).toFixed(1));
        line.setAttribute("x2", (mx + nx * (from + long)).toFixed(1));
        line.setAttribute("y2", (my + ny * (from + long)).toFixed(1));
        marks.push(line);
      }
    }
  }
  ticks.replaceChildren(...marks);
}

// The gradient look: an arc's gradient from its start to where its fill ends.
function placeGradient(k, share) {
  const p = parts[k];
  const len = p.fill.getTotalLength();
  if (!len) return;
  const a = p.fill.getPointAtLength(0);
  const b = p.fill.getPointAtLength(len * Math.max(0.02, Math.min(1, share)));
  for (const [attr, v] of [["x1", a.x], ["y1", a.y], ["x2", b.x], ["y2", b.y]]) p.grad.setAttribute(attr, v.toFixed(1));
}

// The damage trail: the HP arc's fill as it was before a hit, held a moment, then let go
// down to the HP now (panel.css shrinks it). Up again, it follows at once (the fill
// covers it).
let trailAt = null;
let trailTimer = null;
let hpNow = null;
function drawTrail(pct) {
  const t = parts.hp.trail;
  hpNow = pct;
  if (!setup.trail || pct == null) {
    t.style.display = "none";
    trailAt = null;
    clearTimeout(trailTimer);
    trailTimer = null;
    return;
  }
  t.style.display = "";
  if (trailAt == null || pct >= trailAt) {
    trailAt = pct;
    clearTimeout(trailTimer);
    trailTimer = null;
  } else if (!trailTimer) {
    trailTimer = setTimeout(() => {
      trailTimer = null;
      if (hpNow != null && trailAt != null && hpNow < trailAt) {
        trailAt = hpNow;
        setTrail();
      }
    }, TRAIL_HOLD_MS);
  }
  setTrail();
}

function setTrail() {
  parts.hp.trail.style.strokeDasharray = setup.style === "segmented" ? cells(0, trailAt) : `${trailAt.toFixed(2)} 100`;
}

// ---------------------------------------------------------------- drawing

// A segmented arc's fill from `from` to `to` (in hundredths of the arc): the cells' parts
// in that stretch, so the gaps stay where the track's are. A dash of nothing first, so
// the gaps and dashes alternate from there.
function cells(from, to) {
  const dashes = [0];
  let pos = 0;
  for (let at = Math.floor(from / CELL) * CELL; at < to - 0.001; at += CELL) {
    const a = Math.max(from, at);
    const b = Math.min(to, at + CELL - CELL_GAP);
    if (b - a <= 0.05) continue;
    dashes.push((a - pos).toFixed(2), (b - a).toFixed(2));
    pos = b;
  }
  dashes.push(100);
  return dashes.join(" ");
}

function arc(k, share, value, percent, shielded = false) {
  const p = parts[k];
  // Hide when full: a side arc at the top (HP with no shield on it) goes until it drops.
  const full = setup.hide_full && k !== "cast" && k !== "rage" && share != null && share >= 0.999 && !shielded;
  if (full) fullNow.add(k);
  else fullNow.delete(k);
  // Turned off, or full: none of it.
  fxShare[k] = arcOff(k) || full || share == null ? null : Math.max(0, Math.min(1, share));
  if (arcOff(k) || full) {
    for (const e of [p.frame, p.track, p.fill, p.value, p.pct]) e.style.display = "none";
    return;
  }
  const known = share != null;
  // Always shown: the empty track stays up with nothing to fill it.
  p.track.style.display = known || setup.always_show ? "" : "none";
  // The framed look's frame goes with its track.
  p.frame.style.display = setup.style === "framed" ? p.track.style.display : "none";
  for (const e of [p.fill, p.value, p.pct]) e.style.display = known ? "" : "none";
  if (!known) return;
  const pct = Math.max(0, Math.min(1, share)) * 100;
  p.fill.style.strokeDasharray = setup.style === "segmented" && k !== "cast" ? cells(0, pct) : `${pct.toFixed(2)} 100`;
  if (setup.style === "gradient") placeGradient(k, share);
  p.value.textContent = setup.numbers === "percent" ? percent : value;
  p.pct.textContent = setup.numbers === "both" ? percent : "";
}

// "value/max", in the game's units.
const pair = (v, max, scale = 1) => `${Math.round(v / scale).toLocaleString("en-US")}/${Math.round(max / scale).toLocaleString("en-US")}`;

// Whether the last reading was a charge.
let charging = false;

function drawArcs(b) {
  const share = (v, max) => (v != null && max ? v / max : null);
  const side = (cls, v, max, scale, shielded) => {
    const s = share(v, max);
    arc(cls, s, s != null ? pair(v, max, scale) : "", s != null ? `${Math.round(Math.min(1, s) * 100)}` : "", shielded);
  };
  const hp = share(b && b.hp, b && b.hp_max);
  // The shield: on along the arc from the HP's end (a dash after a gap the HP's length).
  const span = b && !arcOff("hp") ? shieldSpan(b.hp, b.hp_max, b.shield) : null;
  side("hp", b && b.hp, b && b.hp_max, 1, !!span);
  drawTrail(hp != null && !arcOff("hp") && !fullNow.has("hp") ? Math.max(0, Math.min(1, hp)) * 100 : null);
  parts.shield.style.display = span ? "" : "none";
  // The effect along it in the shield's colour: the HP's own stops where the shield starts
  // (at full HP the shield is over the HP's end).
  fxSpan.shield = span;
  if (span && fxShare.hp != null) fxShare.hp = Math.min(fxShare.hp, span[0]);
  // The ticks look's HP notches beside the shield, in its colour.
  for (const l of ticks.querySelectorAll(".arc-tick.hp")) {
    const at = Number(l.dataset.at);
    l.classList.toggle("shielded", !!span && at >= span[0] - 0.005 && at <= span[0] + span[1] + 0.005);
  }
  if (span) {
    const [from, to] = [span[0] * 100, (span[0] + span[1]) * 100];
    // Segmented: in the cells, as the HP is. Otherwise one dash, moved along to where it
    // starts (a dash of nothing first would show as a dot with round ends).
    const segmented = setup.style === "segmented";
    parts.shield.style.strokeDasharray = segmented ? cells(from, to) : `${(to - from).toFixed(2)} 200`;
    parts.shield.style.strokeDashoffset = segmented ? "" : (-from).toFixed(2);
  }
  // Its amount after your HP's, in its colour.
  if (span && b.hp != null && setup.numbers !== "percent") {
    const t = svgEl("tspan", "arc-shield-text");
    t.textContent = ` +${Math.round(b.shield).toLocaleString("en-US")}`;
    parts.hp.value.append(t);
  }
  side("stamina", b && b.stamina, b && b.stamina_max, HUNDREDTHS);
  side("mp", b && b.mp, b && b.mp_max, 1);
  side("flight", b && b.flight, b && b.flight_max, HUNDREDTHS);
  // A full arc's ruler notches go with it.
  for (const l of ticks.querySelectorAll(".arc-tick")) l.style.display = [...fullNow].some((k) => l.classList.contains(k)) ? "none" : "";
  $("arcs").classList.toggle("low", hp != null && hp < LOW_HP);
  hpColour(hp);
  const c = b && b.cast;
  // A charged skill held: filling to its top level, then full ("max") until it's let go.
  const charge = c && c.charge;
  const name = c ? c.skill_name || (charge ? "charging" : "casting") : "";
  const left = c ? (charge && charge.levels > 1 && c.remaining_ms <= 0 ? "max" : (c.remaining_ms / 1000).toFixed(1)) : "";
  // A charge is short: glide between readings (not into its first, from the last cast's end).
  parts.cast.fill.classList.toggle("charging", !!charge && charging);
  charging = !!charge;
  const marked = charge && charge.levels > 1 && setup.show_cast !== false && !arcOff("cast");
  for (const m of [parts.castMarks, parts.castMarksOn]) m.style.display = marked ? "" : "none";
  if (marked) {
    parts.castMarks.style.strokeDasharray = levelMarks(charge.levels);
    parts.castMarksOn.style.strokeDasharray = levelMarks(charge.levels, (1 - c.remaining_ms / Math.max(1, c.cast_ms)) * 100);
  }
  if (setup.cast === "bar") {
    arc("cast", c ? 1 - c.remaining_ms / Math.max(1, c.cast_ms) : null, name, "");
    parts.cast.pct.textContent = left;
    parts.castEnd.textContent = c ? (c.cast_ms / 1000).toFixed(1) : "";
  } else {
    arc("cast", c ? 1 - c.remaining_ms / Math.max(1, c.cast_ms) : null, c ? `${name} ${left}` : "", "");
    parts.cast.pct.textContent = "";
    parts.castEnd.textContent = "";
  }
  parts.castEnd.style.display = c && setup.cast === "bar" ? "" : "none";
  // The cast turned off: none of it, track included.
  if (setup.show_cast === false) {
    for (const e of [parts.cast.frame, parts.cast.track, parts.cast.fill, parts.cast.value, parts.cast.pct, parts.castEnd]) e.style.display = "none";
  }
  drawRage(b && b.rage);
}

// A Brawler's Rage, or none of its arc (any other class, and until the game sends it: the
// arc's track doesn't show for everyone, even with tracks always shown). The max fills the
// arc but isn't shown, the game's no more than the estimate (see the top): the value alone,
// in place of a percent too.
function drawRage(r) {
  const p = parts.rage;
  if (!r) {
    for (const e of [p.frame, p.track, p.fill, p.value, p.pct]) e.style.display = "none";
    fxShare.rage = null;
  } else {
    const share = r.max ? r.value / r.max : 0;
    const value = Math.round(r.value).toLocaleString("en-US");
    arc("rage", share, value, "");
    if (setup.numbers === "percent" && p.value.style.display !== "none") p.value.textContent = value;
  }
  parts.rageGlow.classList.toggle("on", !!r && !arcOff("rage") && setup.rage_pulse !== false && rageAlerting(r));
}

// Rage full and nothing using it: not in Rampage (it drains Rage, which is full as it
// starts), and in a fight if the alert is kept to fights.
const rageAlerting = (r) => !!r && r.full && !r.rampage && (setup.rage_in_fight === false || r.in_combat);

// The Rage alert's sound: once as Rage becomes full, played by the overlay (an action
// bar's sounds go the same way). Again only once Rage has dropped under 90% of its max,
// or a Rampage has started. Not on the first look, nor after a break (the overlay was
// hidden): Rage already full then isn't news. Rage not known (a zone change) changes
// nothing.
const RAGE_REARM = 0.9;
const RAGE_GAP_MS = 1500;
let rageArmed = false;
let rageLookAt = 0;
function hearRage(r) {
  const now = performance.now();
  const follows = now - rageLookAt < RAGE_GAP_MS;
  rageLookAt = now;
  const alerting = rageAlerting(r);
  if (!follows) rageArmed = !(r && r.full);
  else if (rageArmed && alerting && setup.rage_sound && setup.rage_sound !== "none") {
    window.parent.postMessage({ type: "gc-sound", choice: setup.rage_sound, chime: "rage" }, "*");
  }
  if (alerting) rageArmed = false;
  else if (r && (r.rampage || r.value < r.max * RAGE_REARM)) rageArmed = true;
}

// A dark plate behind each number shown (backing "plate").
function drawPlates() {
  if (!plates) return;
  if (setup.text_backing !== "plate") {
    if (plates.childElementCount) plates.replaceChildren();
    return;
  }
  const rects = [];
  for (const t of $("arcs").querySelectorAll(".arc-text")) {
    if (t.style.display === "none" || !t.textContent) continue;
    const bb = t.getBBox();
    if (!bb.width) continue;
    const r = svgEl("rect", "arc-plate");
    const padX = bb.height * 0.3;
    const padY = bb.height * 0.06;
    r.setAttribute("x", (bb.x - padX).toFixed(1));
    r.setAttribute("y", (bb.y - padY).toFixed(1));
    r.setAttribute("width", (bb.width + 2 * padX).toFixed(1));
    r.setAttribute("height", (bb.height + 2 * padY).toFixed(1));
    r.setAttribute("rx", (bb.height * 0.3).toFixed(1));
    rects.push(r);
  }
  plates.replaceChildren(...rects);
}

// ---------------------------------------------------------------- refresh

let lastBars = null;
function draw(b) {
  lastBars = b;
  $("empty").hidden = !!(b && (b.hp != null || b.mp != null));
  drawArcs(b);
  drawPlates();
  // Still effects follow the fills here (moving ones each frame).
  if (calm.matches && FX[setup.effect]) fxStill();
}

async function refresh() {
  let b = null;
  try {
    b = await invoke("self_bars");
  } catch {
    return;
  }
  // Each look, changed or not (a break between looks is the overlay hidden).
  hearRage(b && b.rage);
  // Nothing new: the arcs stay as they are.
  if (unchanged("bars", b)) return;
  draw(b);
}

build();
new ResizeObserver(layoutArcs).observe(document.documentElement);
// (The overlay's own font comes a moment after the first numbers in it, and is another width.)
document.fonts.addEventListener("loadingdone", drawPlates);
tauri.event.listen("appearance", () =>
  requestAnimationFrame(() => {
    layoutArcs();
    fxColours();
  }),
);
tauri.event.listen("vitals-setup", (e) => {
  if (e.payload) setup = e.payload;
  applySetup();
});
invoke("vitals_setup")
  .then((s) => {
    if (s) setup = s;
    applySetup();
  })
  .catch(() => applySetup());
applySetup();
onTick(POLL_MS, () => {
  if (!document.hidden) return refresh();
});
refresh();
