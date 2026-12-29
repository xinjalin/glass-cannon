// The map: each world and Abyss map's picture with its zones (from Questlog's map), and
// one of two sides at a time:
// - pets: where the mobs that give each pet's souls spawn (from Aion DPS Meter's data), as
//   dots in their genus' colour. Pick a pet (in the list, or by clicking a dot) to light up
//   its spawns; a card says how far you've got with it and the areas it's found in (picked in
//   the list, the map moves to its spawns). Its pin tracks it (the pet tracker widget shows
//   the ones you track). The list has this map's pets; a search looks through every pet,
//   by name, genus or area.
// - gathering: where each material (ore, gems, herbs, logs, food, Odyle) and collectable
//   (hidden cubes, Empyrean traces) is (from Questlog's map), as dots in their kind's
//   colour. Its box shows or hides one on the map (or a whole kind); pick one to light it up
//   and see which areas have the most.
// You show as a ring on the map you're on, once the meter knows where you are. In a wide
// window what's picked stands beside the map, over the pets you track (or the areas with the
// most of what shows): both are drawn here always, and petmap.css says which is seen.

const ME_POLL_MS = 1000;
const PETS_POLL_MS = 5000;
// Pixels around the pointer a dot counts as under it.
const HIT_PX = 7;
// What's remembered between openings (only this page's own choices).
const MODE_KEY = "map.mode";
const HIDDEN_KEY = "map.hidden";

let data = null; // { maps: [{ key, name, ids, pets: { id: [[x, y]] }, image, zones }] }
let gather = null; // { kinds: [{ key, name }], items: [{ name, kind, icon, points: { mapId: [[x, y]] } }] }
let pets = new Map(); // id -> the pet tracker's row (name, level, need, found_in, tracked)
let me = null; // { map, at, exact }
let mapIndex = 0;
let mode = remembered(MODE_KEY) === "gather" ? "gather" : "pets";
let selected = null; // the pet picked
let picked = null; // the material picked
let hidden = new Set(); // the materials not shown on the map (by name)
// Which pets show: "all", "missing" (no copies: never summoned), "needed" (not at max
// level) or "tracked"; and the genera turned off. Remembered.
const SHOWS = ["all", "missing", "needed", "tracked"];
const SHOW_KEY = "map.petShow";
const GENERA_KEY = "map.generaOff";
// The map picked by its tab, should the launcher have let the page go since (for this run of
// the app).
const PICKED_KEY = "map.picked";
let show = SHOWS.includes(remembered(SHOW_KEY)) ? remembered(SHOW_KEY) : "needed";
let generaOff = new Set();
try {
  generaOff = new Set(JSON.parse(remembered(GENERA_KEY) || "[]"));
} catch {
  // All on, then.
}
// The game has sent this character's pets (else levels are unknown, and every pet counts
// as missing and needed).
let petsKnown = false;
// (They've been asked for: till then, and without maps for good, nothing's said of it.)
let petsAsked = false;
let character = null; // whose pets they are
let search = "";
// The view: the centre (metres) and pixels per metre; and whether it's still the whole map, as
// it's shown first (its place made larger, it then grows with it).
let view = null;
let whole = false;
// Moved by the page itself to stand clear of the card: back once the card's gone.
let lifted = false;

const canvas = $("map");
const ctx = canvas.getContext("2d");

const needs = (p) => !p || p.level == null || p.need != null;
const missing = (p) => !p || p.level == null || p.level === 0;
// The filters: how far you've got with it, and its genus. The pet picked always shows.
function passes(id, p) {
  if (id === selected) return true;
  if (p && p.genus && generaOff.has(p.genus)) return false;
  if (show === "missing") return missing(p);
  if (show === "needed") return needs(p);
  if (show === "tracked") return !!(p && p.tracked);
  return true;
}
const current = () => (data ? data.maps[mapIndex] : null);
const onMap = (m) => m && me && me.map != null && m.ids.includes(me.map);

function remembered(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept: fine.
  }
}

// Portraits, by pet (asked for once each).
const portraits = new Map();
function portrait(id, p) {
  if (!portraits.has(id)) {
    portraits.set(id, null);
    invoke("pet_icon", { pet: id })
      .then((url) => {
        if (!url) return portraits.delete(id);
        portraits.set(id, url);
        GCKit.redraw(drawList);
      })
      .catch(() => portraits.delete(id));
  }
  const url = portraits.get(id);
  if (url) {
    const img = el("img", "gk-face big pm-face");
    img.src = url;
    img.alt = "";
    return img;
  }
  return el("span", "gk-face big blank pm-face", ((p && p.name) || "?")[0]);
}

// Materials' icons, by file (asked for once each).
const itemIcons = new Map();
function icon(item) {
  const file = item.icon;
  if (file && !itemIcons.has(file)) {
    itemIcons.set(file, null);
    invoke("gather_icon", { file })
      .then((url) => {
        if (!url) return itemIcons.delete(file);
        itemIcons.set(file, url);
        GCKit.redraw(drawList);
      })
      .catch(() => itemIcons.delete(file));
  }
  const url = file && itemIcons.get(file);
  if (url) {
    const img = el("img", "gk-face big pm-face");
    img.src = url;
    img.alt = "";
    return img;
  }
  return el("span", "gk-face big blank pm-face", item.name[0]);
}

// Its level, one to three.
function pips(level) {
  const box = el("span", "pm-pips");
  for (let i = 1; i <= 3; i++) box.append(el("i", level >= i ? "on" : ""));
  return box;
}

// Words that may not have the room: the whole of them (or more) in the title.
function cut(text, className = "", title = text) {
  const s = el("span", `gk-cut ${className}`.trim(), text);
  s.title = title;
  return s;
}

const matches = (p, q) => p && (p.name.toLowerCase().includes(q) || (p.genus || "").toLowerCase().includes(q) || p.found_in.some((a) => a.toLowerCase().includes(q)));

// The pets on this map that the filters and the search let through, and the one picked, whose
// card is open: [id, points].
function shownPets() {
  const m = current();
  if (!m) return [];
  const q = search.trim().toLowerCase();
  return Object.entries(m.pets)
    .map(([id, pts]) => [Number(id), pts])
    .filter(([id]) => {
      const p = pets.get(id);
      return id === selected || (passes(id, p) && (!q || matches(p, q)));
    });
}

// The list's pets: this map's, or with a search, every pet that matches (those on this
// map first): [id, points here].
function listedPets() {
  const q = search.trim().toLowerCase();
  if (!q) return shownPets();
  const m = current();
  return [...pets.values()]
    .filter((p) => matches(p, q) && passes(p.id, p))
    .map((p) => [p.id, (m && m.pets[p.id]) || []]);
}

// The dots' colours, by genus (as Questlog's map has them).
const GENUS = { Fera: "#e5484d", Natura: "#46a758", Cogni: "#3e8ee8", Varian: "#9b6ef3", Special: "#f5b62e" };
const genusColour = (id) => GENUS[(pets.get(id) || {}).genus] || "#ebe1cd";

function petName(id) {
  const p = pets.get(id);
  return (p && p.name) || "Unnamed";
}

// --- Gathering -------------------------------------------------------------

// The dots' colours, by kind.
const KINDS = {
  metal: "#a9b4c2",
  jewelry: "#3ecfd6",
  herb: "#46a758",
  tree: "#a0703c",
  berry: "#e5484d",
  vegetable: "#f08a24",
  shellfish: "#f08fb0",
  od: "#9b6ef3",
  "hidden-cube": "#f5b62e",
  monolith: "#3e8ee8",
};
// The collectables start hidden (there are a lot of them); the materials show.
const HIDDEN_KINDS = ["hidden-cube", "monolith"];
const kindColour = (kind) => KINDS[kind] || "#ebe1cd";
const kindName = (kind) => ((gather && gather.kinds.find((k) => k.key === kind)) || { name: kind }).name;

// This map's materials: [item, points here], those it has.
const itemsCache = new Map();
function itemsOn(m) {
  if (!gather || !m) return [];
  if (!itemsCache.has(m.key)) {
    const list = gather.items.map((it) => [it, m.ids.flatMap((id) => it.points[id] || [])]).filter(([, pts]) => pts.length);
    itemsCache.set(m.key, list);
  }
  return itemsCache.get(m.key);
}

const itemMatches = (it, q) => !q || it.name.toLowerCase().includes(q) || kindName(it.kind).toLowerCase().includes(q);

// The materials on the map: shown ones the search lets through (and the one picked): [name, points].
function shownItems() {
  const q = search.trim().toLowerCase();
  return itemsOn(current())
    .filter(([it]) => it.name === picked || (!hidden.has(it.name) && itemMatches(it, q)))
    .map(([it, pts]) => [it.name, pts]);
}

// This map's materials the search lets through, by kind: [[kind, [[item, points here]]]].
function listedItems() {
  const m = current();
  const q = search.trim().toLowerCase();
  return (gather ? gather.kinds : [])
    .map((k) => [k, itemsOn(m).filter(([it]) => it.kind === k.key && itemMatches(it, q))])
    .filter(([, items]) => items.length);
}

function setHidden(names, hide) {
  for (const n of names) {
    if (hide) hidden.add(n);
    else hidden.delete(n);
  }
  remember(HIDDEN_KEY, JSON.stringify([...hidden]));
  drawList();
  draw();
}

// Which zone a spot is in: the smallest area that has it, else the region.
function inside(poly, x, y) {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on;
  }
  return on;
}
// (Each zone's own box first: most spots are nowhere near most zones.)
const boxes = new WeakMap();
function near(z, x, y) {
  let b = boxes.get(z);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [px, py] of z.polygons.flat()) b = [Math.min(b[0], px), Math.min(b[1], py), Math.max(b[2], px), Math.max(b[3], py)];
    boxes.set(z, b);
  }
  return x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3];
}
function zoneOf(m, x, y) {
  let best = null;
  for (const z of m.zones || []) {
    if ((best && z.rank <= best.rank) || !near(z, x, y) || !z.polygons.some((p) => inside(p, x, y))) continue;
    best = z;
  }
  return best ? best.name : null;
}

// The areas a pet's or a material's spots on a map are in, the most first: [[area, how many]].
// (What's in none of them comes last, as null.)
const areasCache = new Map();
function areasIn(m, key, pts) {
  const at = `${m.key}|${key}`;
  if (!areasCache.has(at)) {
    const count = new Map();
    for (const [x, y] of pts) {
      const z = zoneOf(m, x, y);
      count.set(z, (count.get(z) || 0) + 1);
    }
    areasCache.set(at, [...count.entries()].sort(([a, n], [b, k]) => (a === null) - (b === null) || k - n));
  }
  return areasCache.get(at);
}

// --- The map ---------------------------------------------------------------

// The picture of the map showing, as Questlog draws its big ones: the image is decoded
// once into levels (full size, half, quarter… down to 512 px), each cut into chunks of
// 2048 px, and only the chunks in view are drawn, from the level nearest the zoom. Only
// the map showing is kept; another map's picture is let go.
const CHUNK_PX = 2048;
const SMALLEST_LEVEL_PX = 512;
let picture = null; // { key, levels: [{ width, chunks: [{ bitmap, u0, v0, u1, v1 }] }] }
let pictureLoading = null;

function dropPicture() {
  if (picture) for (const l of picture.levels) for (const c of l.chunks) c.bitmap.close();
  picture = null;
}

async function loadPicture(m) {
  if (!m || !m.image || (picture && picture.key === m.key) || pictureLoading === m.key) return;
  pictureLoading = m.key;
  dropPicture();
  draw();
  sayOnMap();
  try {
    const url = await invoke("pet_map_image", { file: m.image.file });
    if (!url || current() !== m) return;
    // Through an image (the page may load data URLs as images, not fetch them).
    const img = new Image();
    img.src = url;
    await img.decode();
    const full = await createImageBitmap(img);
    const levels = [];
    for (let k = 1; ; k *= 2) {
      const w = Math.ceil(full.width / k);
      const h = Math.ceil(full.height / k);
      const chunks = [];
      const step = CHUNK_PX * k;
      for (let y = 0; y < full.height; y += step) {
        for (let x = 0; x < full.width; x += step) {
          const cw = Math.min(step, full.width - x);
          const ch = Math.min(step, full.height - y);
          const bitmap = await createImageBitmap(full, x, y, cw, ch, {
            resizeWidth: Math.max(1, Math.round(cw / k)),
            resizeHeight: Math.max(1, Math.round(ch / k)),
            resizeQuality: "high",
          });
          chunks.push({ bitmap, u0: x / full.width, v0: y / full.height, u1: (x + cw) / full.width, v1: (y + ch) / full.height });
        }
      }
      levels.push({ width: w, chunks });
      if (Math.max(w, h) <= SMALLEST_LEVEL_PX) break;
    }
    full.close();
    // (Another map since, or the page was left.)
    if (current() !== m || document.hidden) {
      for (const l of levels) for (const c of l.chunks) c.bitmap.close();
      return;
    }
    picture = { key: m.key, levels };
    draw();
  } catch {
    // No picture: the dots and zones still show.
  } finally {
    if (pictureLoading === m.key) pictureLoading = null;
    sayOnMap();
  }
}

// Over the map: that its picture is on its way, or that there's no map at all.
let mapsMissing = false;
function sayOnMap() {
  const coming = !mapsMissing && !document.hidden && !!pictureLoading && !picture && pictureLoading === (current() || {}).key;
  $("map-said").hidden = !coming && !mapsMissing;
  $("map-said").textContent = mapsMissing ? "The maps couldn't be read." : coming ? "Loading the map" : "";
  $("map-tools").hidden = mapsMissing;
}

function drawPicture(m, w, h) {
  if (!picture || picture.key !== m.key || !m.image) return;
  const { x, y, w: mw, h: mh } = m.image;
  const dpr = window.devicePixelRatio || 1;
  // The level whose pixels are nearest the screen's.
  const perScreenPx = picture.levels[0].width / mw / (view.scale * dpr);
  const k = Math.min(Math.max(Math.floor(Math.log2(perScreenPx)), 0), picture.levels.length - 1);
  ctx.globalAlpha = 0.9;
  for (const c of picture.levels[k].chunks) {
    const [x0, y0] = toPx(x + c.u0 * mw, y + c.v0 * mh);
    const [x1, y1] = toPx(x + c.u1 * mw, y + c.v1 * mh);
    if (x1 < 0 || y1 < 0 || x0 > w || y0 > h) continue;
    ctx.drawImage(c.bitmap, Math.round(x0), Math.round(y0), Math.round(x1) - Math.round(x0), Math.round(y1) - Math.round(y0));
  }
  ctx.globalAlpha = 1;
}

// The zones: their borders, and (below) their names: the big ones always, the small ones
// once zoomed in.
const SMALL_NAMES_FROM = 0.12; // px per metre
function drawZones(m) {
  if (!m.zones) return;
  ctx.lineJoin = "round";
  for (const z of m.zones) {
    ctx.strokeStyle = z.rank === 1 ? "rgba(60, 40, 20, 0.55)" : "rgba(60, 40, 20, 0.3)";
    ctx.lineWidth = z.rank === 1 ? 1.4 : 1;
    ctx.beginPath();
    for (const poly of z.polygons) {
      poly.forEach(([x, y], i) => {
        const [px, py] = toPx(x, y);
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.closePath();
    }
    ctx.stroke();
  }
}

// Their names, over the dots.
function drawZoneNames(m) {
  if (!m.zones) return;
  const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 13;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // Big zones first; a name that would overlap one already drawn is left out.
  const drawn = [];
  const order = [...m.zones].sort((a, b) => a.rank - b.rank);
  for (const z of order) {
    if (!z.label || (z.rank !== 1 && view.scale < SMALL_NAMES_FROM)) continue;
    const [px, py] = toPx(z.label[0], z.label[1]);
    ctx.font = `${z.rank === 1 ? 600 : 400} ${Math.max(9, Math.round(fs * (z.rank === 1 ? 0.95 : 0.85)))}px ${getComputedStyle(document.body).fontFamily}`;
    const half = ctx.measureText(z.name).width / 2 + 3;
    const box = [px - half, py - fs * 0.6, px + half, py + fs * 0.6];
    if (drawn.some((d) => box[0] < d[2] && box[2] > d[0] && box[1] < d[3] && box[3] > d[1])) continue;
    drawn.push(box);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(240, 228, 205, 0.85)";
    ctx.strokeText(z.name, px, py);
    ctx.fillStyle = "rgba(45, 30, 15, 0.95)";
    ctx.fillText(z.name, px, py);
  }
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function bounds(m) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  // The zones when there are some (the whole map), else the spawn points.
  const all = m.zones && m.zones.length ? m.zones.flatMap((z) => z.polygons.flat()) : Object.values(m.pets).flat();
  for (const [x, y] of all) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x0 <= x1) return [x0, y0, x1, y1];
  // (Neither: its picture's.)
  return m.image ? [m.image.x, m.image.y, m.image.x + m.image.w, m.image.y + m.image.h] : [0, 0, 1, 1];
}

// The view that frames a box (metres), at least `span` metres across, over the map's foot
// where something lies on it (`foot`, in pixels).
function framing([x0, y0, x1, y1], span, margin, foot = 0) {
  const w = canvas.clientWidth || 1;
  const h = Math.max(1, (canvas.clientHeight || 1) - foot);
  const scale = Math.min(w / Math.max(span, x1 - x0), h / Math.max(span, y1 - y0)) * margin;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + foot / 2 / scale, scale };
}

// How much of the map's foot the card of what's picked takes: nothing where it stands beside
// the map.
function cardFoot() {
  if ($("areas").hidden) return 0;
  const [map, card] = [canvas.getBoundingClientRect(), $("areas").getBoundingClientRect()];
  if (card.left >= map.right || card.right <= map.left) return 0;
  return Math.max(0, Math.min(map.bottom - card.top, map.height / 2));
}

const WHOLE_MARGIN = 0.9;
function fitView() {
  stopGlide();
  const m = current();
  if (!m) return;
  view = framing(bounds(m), 1, WHOLE_MARGIN);
  // (A little larger where the picture then fills its place, and nothing of the map is lost.)
  if (m.image) view.scale = Math.min(view.scale / WHOLE_MARGIN, Math.max(view.scale, (canvas.clientWidth || 1) / m.image.w, (canvas.clientHeight || 1) / m.image.h));
  view = onPicture(m, view);
  whole = true;
  lifted = false;
}

// A short glide of the view to another (cancelled by a drag, the wheel or a new one).
const GLIDE_MS = 280;
let glide = null;
let goal = null; // where it's going
function stopGlide() {
  if (glide) cancelAnimationFrame(glide);
  glide = null;
}
function glideTo(to) {
  stopGlide();
  whole = false;
  goal = to;
  // (There at once, for whoever wants nothing moving.)
  if (!view || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    view = to;
    draw();
    return;
  }
  const from = { ...view };
  const start = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - start) / GLIDE_MS);
    const e = 1 - (1 - k) ** 3;
    // The zoom eases on a log scale, so zooming in and out feel the same.
    view = {
      cx: from.cx + (to.cx - from.cx) * e,
      cy: from.cy + (to.cy - from.cy) * e,
      scale: Math.exp(Math.log(from.scale) + (Math.log(to.scale) - Math.log(from.scale)) * e),
    };
    draw();
    glide = k < 1 ? requestAnimationFrame(step) : null;
  };
  glide = requestAnimationFrame(step);
}

// A pet picked in the list: the map moves to its spawns: on this map when it has some,
// else on the map with the most of them. They're framed, but not closer than SPAWN_SPAN
// metres across (a few points close together).
const SPAWN_SPAN = 400;
function showSpawns(id) {
  if (!data) return;
  let i = mapIndex;
  if (!((current() && current().pets[id]) || []).length) {
    let most = 0;
    data.maps.forEach((m, k) => {
      const n = (m.pets[id] || []).length;
      if (n > most) [most, i] = [n, k];
    });
    if (!most) return;
  }
  if (i !== mapIndex) switchMap(i);
  const pts = data.maps[i].pets[id];
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  const foot = cardFoot();
  glideTo(onPicture(data.maps[i], framing(box, SPAWN_SPAN, 0.8, foot), foot));
  lifted = foot > 0;
}

// The view moved so that nothing past the picture's edge shows, where the picture's larger than
// the map's place. (Past its lower edge under the card, `foot` pixels: the spots over the card
// are what it's moved for.)
function onPicture(m, v, foot = 0) {
  if (!m.image) return v;
  const along = (at, from, long, place, spare = 0) => {
    const half = place / 2 / v.scale;
    return long < 2 * half ? at : Math.min(Math.max(at, from + half), from + long - half + spare / v.scale);
  };
  return { ...v, cx: along(v.cx, m.image.x, m.image.w, canvas.clientWidth || 1), cy: along(v.cy, m.image.y, m.image.h, canvas.clientHeight || 1, foot) };
}

const [LEAST_SCALE, MOST_SCALE] = [0.01, 20];
const inScale = (s) => Math.min(Math.max(s, LEAST_SCALE), MOST_SCALE);
// Nearer or further by a button: the middle stays where it is. (Pressed again on its way, it
// goes on from where it was going.)
const STEP = 1.6;
function zoomBy(k) {
  if (!view) return;
  lifted = false;
  const from = glide && goal ? goal : view;
  glideTo({ ...from, scale: inScale(from.scale * k) });
}

// Map metres to canvas pixels (north up: the game's y grows southwards, as the screen's).
const toPx = (x, y) => [(x - view.cx) * view.scale + canvas.clientWidth / 2, (y - view.cy) * view.scale + canvas.clientHeight / 2];
const toMap = (px, py) => [(px - canvas.clientWidth / 2) / view.scale + view.cx, (py - canvas.clientHeight / 2) / view.scale + view.cy];

// One layer of dots with a dark rim, to read on the map's parchment: the spots of the
// entries `filter` lets through.
function dots(shown, filter, r, fill, alpha) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.beginPath();
  for (const [key, pts] of shown) {
    if (!filter(key)) continue;
    for (const [x, y] of pts) {
      const [px, py] = toPx(x, y);
      if (px < -r || py < -r || px > w + r || py > h + r) continue;
      ctx.moveTo(px + r, py);
      ctx.arc(px, py, r, 0, Math.PI * 2);
    }
  }
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(20, 14, 8, 0.8)";
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = 1;
}

// Every other pet's spawns, then the tracked ones, by genus; the one picked on top (the
// others fade back).
function drawPets() {
  const shown = shownPets();
  const tracked = (id) => (pets.get(id) || {}).tracked;
  const faded = selected != null ? 0.45 : 0.85;
  for (const g of [...Object.keys(GENUS), null]) {
    const ofGenus = (id) => ((pets.get(id) || {}).genus in GENUS ? (pets.get(id) || {}).genus : null) === g;
    const fill = g ? GENUS[g] : "#ebe1cd";
    dots(shown, (id) => id !== selected && !tracked(id) && ofGenus(id), 1.9, fill, faded);
    dots(shown, (id) => id !== selected && tracked(id) && ofGenus(id), 2.6, fill, Math.min(1, faded + 0.15));
  }
  if (selected != null) {
    dots(shown, (id) => id === selected, 5, "#fff", 1);
    dots(shown, (id) => id === selected, 3.6, genusColour(selected), 1);
  }
}

// The materials shown, by kind; the one picked on top (the others fade back).
function drawGather() {
  const shown = shownItems();
  const kindOf = new Map(itemsOn(current()).map(([it]) => [it.name, it.kind]));
  const faded = picked != null ? 0.4 : 0.9;
  for (const kind of Object.keys(KINDS)) dots(shown, (n) => n !== picked && kindOf.get(n) === kind, 2.1, KINDS[kind], faded);
  if (picked != null) {
    dots(shown, (n) => n === picked, 5, "#fff", 1);
    dots(shown, (n) => n === picked, 3.6, kindColour(kindOf.get(picked)), 1);
  }
}

function draw() {
  const m = current();
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!m || !view) return;
  drawPicture(m, w, h);
  drawZones(m);
  if (mode === "gather") drawGather();
  else drawPets();
  drawZoneNames(m);
  // You.
  if (onMap(m) && me.at) {
    const [px, py] = toPx(me.at[0], me.at[1]);
    ctx.globalAlpha = me.exact ? 1 : 0.65;
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(20, 14, 8, 0.85)";
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.font = `600 ${getComputedStyle(document.documentElement).fontSize} ${getComputedStyle(document.body).fontFamily}`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(20, 14, 8, 0.85)";
    ctx.strokeText(me.exact ? "you" : "you ≈", px + 10, py + 4);
    ctx.fillStyle = "#fff";
    ctx.fillText(me.exact ? "you" : "you ≈", px + 10, py + 4);
    ctx.globalAlpha = 1;
  }
}

// The pets (or materials) with a dot under the pointer, nearest first.
function dotsAt(px, py) {
  const m = current();
  if (!m || !view) return [];
  const found = new Map();
  for (const [key, pts] of mode === "gather" ? shownItems() : shownPets()) {
    for (const [x, y] of pts) {
      const [qx, qy] = toPx(x, y);
      const d = Math.hypot(qx - px, qy - py);
      if (d <= HIT_PX && (!found.has(key) || d < found.get(key))) found.set(key, d);
    }
  }
  return [...found.entries()].sort((a, b) => a[1] - b[1]).map(([key]) => key);
}

const nameOf = (key) => (mode === "gather" ? key : petName(key));
const pickedNow = () => (mode === "gather" ? picked : selected);

// What the mouse does on the map: its title.
const HOW = "Scroll to zoom, drag to move, double-click for the whole map. Click a dot to pick it, the map to let go.";
canvas.title = HOW;

let drag = null;
const wrap = $("map-wrap");
wrap.addEventListener("pointerdown", (e) => {
  if (!view) return;
  stopGlide();
  drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false };
  wrap.setPointerCapture(e.pointerId);
});
wrap.addEventListener("pointermove", (e) => {
  const r = canvas.getBoundingClientRect();
  if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.moved) {
      wrap.classList.add("dragging");
      whole = lifted = false;
      view.cx = drag.cx - dx / view.scale;
      view.cy = drag.cy - dy / view.scale;
      $("tip").hidden = true;
      draw();
      return;
    }
  }
  const under = dotsAt(e.clientX - r.left, e.clientY - r.top);
  const tip = $("tip");
  // (Its own title would lie over the names.)
  const says = under.length || drag ? "" : HOW;
  if (canvas.title !== says) canvas.title = says;
  if (!under.length) {
    tip.hidden = true;
    return;
  }
  tip.replaceChildren(el("span", "", under.slice(0, 3).map(nameOf).join(", ")));
  if (under.length > 3) tip.append(el("span", "gk-note", ` and ${under.length - 3} more`));
  tip.hidden = false;
  const x = e.clientX - r.left + 12;
  const y = e.clientY - r.top + 12;
  tip.style.left = `${Math.min(x, r.width - tip.offsetWidth - 4)}px`;
  tip.style.top = `${Math.min(y, r.height - tip.offsetHeight - 4)}px`;
});
wrap.addEventListener("pointerup", (e) => {
  const was = drag;
  drag = null;
  wrap.classList.remove("dragging");
  if (!was || was.moved) return;
  const r = canvas.getBoundingClientRect();
  const under = dotsAt(e.clientX - r.left, e.clientY - r.top);
  // A dot picks its pet or material (the next one under it, if that one's picked already)
  // and shows it in the list; the map itself, away from the dots, lets go of the one picked.
  const now = pickedNow();
  if (under.length) {
    pick(under[0] === now && under.length > 1 ? under[1] : under[0]);
    clearOfCard(e.clientX, e.clientY);
  } else if (now != null) select(null);
});
// A dot picked where its card now lies comes up from under it.
const CLEAR_PX = 24;
function clearOfCard(x, y) {
  if (!cardFoot()) return;
  const card = $("areas").getBoundingClientRect();
  if (x < card.left - CLEAR_PX || x > card.right + CLEAR_PX || y < card.top - CLEAR_PX) return;
  glideTo({ ...view, cy: view.cy + (y - card.top + CLEAR_PX) / view.scale });
  lifted = true;
}
wrap.addEventListener("pointerleave", () => ($("tip").hidden = true));
wrap.addEventListener(
  "wheel",
  (e) => {
    if (!view) return;
    e.preventDefault();
    stopGlide();
    const r = canvas.getBoundingClientRect();
    const [mx, my] = toMap(e.clientX - r.left, e.clientY - r.top);
    const k = Math.exp(-e.deltaY * 0.0015);
    whole = lifted = false;
    view.scale = inScale(view.scale * k);
    // Keep the spot under the pointer where it is.
    const [nx, ny] = toMap(e.clientX - r.left, e.clientY - r.top);
    view.cx += mx - nx;
    view.cy += my - ny;
    draw();
  },
  { passive: false },
);
function showWhole() {
  fitView();
  draw();
}
wrap.addEventListener("dblclick", showWhole);
$("zoom-in").addEventListener("click", () => zoomBy(STEP));
$("zoom-out").addEventListener("click", () => zoomBy(1 / STEP));
$("whole").addEventListener("click", showWhole);
let besideWas = false;
new ResizeObserver(() => {
  if (!view || whole) fitView();
  draw();
  // (What stands beside the map in a wide window is drawn as it comes to be seen.)
  if (besideSeen() !== besideWas) GCKit.redraw(drawBeside);
  besideWas = besideSeen();
}).observe(wrap);
// (What's written on the map doesn't wait for the launcher's font: again once it's there.)
if (window.GCInShell && window.GCInShell.fonts) window.GCInShell.fonts.then(() => draw());

// --- The list --------------------------------------------------------------

// The list's row: picks the pet (or material), or lets go of it. A pet picked moves the
// map to its spawns.
function select(key) {
  $("track-said").hidden = true;
  if (mode === "gather") picked = picked === key ? null : key;
  else selected = selected === key ? null : key;
  const on = key != null && pickedNow() === key;
  if (on) atRow = String(key);
  drawList();
  draw();
  if (on && mode === "pets") showSpawns(key);
  if (on) showPicked();
}

// The row of what's picked, in sight: as it's picked, and as the player has the list hold others.
// (Not at a new reading: someone may be looking further down.)
function showPicked() {
  const row = [...$("pets").children].find((r) => r.getAttribute("aria-current") === "true");
  if (row) GCKit.show($("pets"), row);
}

// From the map: picks it and scrolls the list to it.
function pick(key) {
  $("track-said").hidden = true;
  if (mode === "gather") picked = key;
  else selected = key;
  atRow = String(key);
  drawList();
  draw();
  showPicked();
}

async function setTracked(id, on) {
  try {
    await invoke("set_pet_tracked", { id, on });
  } catch (e) {
    $("track-said").hidden = false;
    $("track-why").textContent = `Not ${on ? "tracked" : "changed"}: ${String(e)}.`;
    if (id === selected) showPicked(); // (The line takes its room from the list.)
    return;
  }
  $("track-said").hidden = true;
  await loadPets();
}

// The list, the card of what's picked, and what stands under it in a wide window.
function drawList() {
  const list = $("pets");
  const rows = mode === "gather" ? gatherRows() : petRows();
  GCKit.keep(list, () => list.replaceChildren(...rows));
  reach(rows.find((r) => r.dataset.key === atRow) || rows.find((r) => r.getAttribute("aria-current") === "true") || rows[0]);
  drawCard();
  drawBeside();
}

// Tab comes to the list once: to the row last gone to (else the one picked, or the first), and
// to the button in it; the arrows go from row to row (pagekit.js).
let atRow = null;
function reach(row) {
  for (const r of $("pets").children) {
    r.tabIndex = r === row ? 0 : -1;
    const inIt = r.querySelector("[data-in-row]");
    if (inIt) inIt.tabIndex = r.tabIndex;
  }
}
$("pets").addEventListener("focusin", (e) => {
  const row = [...$("pets").children].find((r) => r.contains(e.target));
  if (!row || row.dataset.key === undefined) return;
  atRow = row.dataset.key;
  reach(row);
});

// A row: pressed, it does `act`.
function row(key, className, act) {
  const li = el("li", `gk-item ${className}`.trim());
  li.dataset.key = key;
  li.tabIndex = -1; // (till reach() says)
  li.addEventListener("click", act);
  return li;
}

// Nothing to list: what that means, and what to do about it.
function none(title, why, button) {
  const li = el("li", "gk-empty");
  li.append(el("b", "", title));
  if (why) li.append(el("p", "", why));
  if (button) {
    const b = el("button", "gk-btn", button.text);
    b.type = "button";
    b.addEventListener("click", button.act);
    li.append(b);
  }
  return li;
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// --- Pets

// How far you've got with one, in words. (Not known before the game has sent them.)
function farWith(p) {
  if (!p || p.level == null) return "";
  return p.need == null ? "Highest level" : `${p.souls || 0} of ${p.need} souls`;
}

// Tracks it (the pet tracker widget shows the ones you track), or stops.
function trackButton(id, p, className) {
  const on = !!(p && p.tracked);
  const b = el("button", `gk-btn ${className}`);
  b.type = "button";
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Tracked: the pet tracker widget shows it. Click to stop" : "Track it in the pet tracker widget";
  // A pet at the highest level has nothing left to track (one tracked stops when it gets there).
  if (!needs(p) && !on) {
    b.disabled = true;
    b.title = "At the highest level: nothing left to track";
  }
  b.append(GCKit.icon("pin"));
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!b.disabled) setTracked(id, !on);
  });
  return b;
}

const mapName = (m) => m.name || "this map";
// An area as the game data has it ("area · map"), in words.
const areaWords = (a) => a.split(" · ").join(", ");
const dot = (colour) => {
  const d = el("span", "genus-dot");
  d.style.background = colour;
  return d;
};

function petRows() {
  const listed = listedPets()
    .map(([id, pts]) => [id, pts, pets.get(id)])
    .sort(([a, , pa], [b, , pb]) => needs(pb) - needs(pa) || petName(a).localeCompare(petName(b)));
  $("search-count").textContent = search.trim() ? `${listed.length} of ${pets.size}` : "";
  if (!listed.length) return [noPets()];
  return listed.map(([id, pts, p]) => {
    const li = row(String(id), needs(p) ? "" : "pm-back", () => select(id));
    li.setAttribute("aria-current", String(id === selected));
    const main = el("span", "main");
    const second = el("span", "pm-far");
    second.append(dot(genusColour(id)));
    const far = farWith(p) || (p && p.genus) || `Pet ${id}`;
    second.append(el("span", "gk-cut", far));
    if (p && p.level != null) second.append(pips(p.level));
    second.append(el("span", "gk-count", pts.length ? plural(pts.length, "spot") : "elsewhere"));
    main.append(el("span", "gk-cut", petName(id)), second);
    const track = trackButton(id, p, "square row quiet");
    track.dataset.key = `track-${id}`;
    track.dataset.inRow = "";
    track.setAttribute("aria-label", `Track ${petName(id)}`);
    li.append(portrait(id, p), main, track);
    li.title =
      `${petName(id)}${p && p.genus ? `, ${p.genus}` : ""}${p && p.name ? "" : `, pet ${id}`}` +
      `\n${p && p.level != null ? `Level ${p.level} of 3, ${farWith(p).toLowerCase()}` : "Your level isn't known yet"}` +
      `\n${pts.length ? `${plural(pts.length, "spot")} on this map` : "Not on this map"}` +
      (p && p.found_in.length ? `\nFound in ${p.found_in.map(areaWords).join("; ")}` : "") +
      (p && p.tracked ? "\nTracked" : "");
    li.setAttribute("aria-label", `${petName(id)}, ${[farWith(p), pts.length ? plural(pts.length, "spot") : "elsewhere"].filter(Boolean).join(", ")}`);
    return li;
  });
}

function noPets() {
  const m = current();
  if (!m) return none("No map data", "Without the maps there's nothing to list.");
  const everyPet = { text: "Show all pets", act: () => setShow("all") };
  const q = search.trim().toLowerCase();
  // (What the genera that are off alone keep back.)
  const kept = (q ? [...pets.values()].filter((p) => matches(p, q)) : Object.keys(m.pets).map((id) => pets.get(Number(id)))).filter((p) => p && generaOff.has(p.genus));
  if (q && kept.length) return none("No pet matches", "One that does is of a genus that's off.", { text: "Show every genus", act: allGenera });
  if (q && show !== "all" && [...pets.values()].some((p) => matches(p, q))) return none("No pet matches", { missing: "Not among the ones you're missing.", needed: "Not among the ones you still need.", tracked: "Not among the ones you track." }[show], everyPet);
  if (q) return none("No pet matches", "Nothing is called that, or found in an area called that.", { text: "Clear search", act: clearSearch });
  if (kept.length) return none("No pets here", `Some on ${mapName(m)} are of a genus that's off.`, { text: "Show every genus", act: allGenera });
  if (show === "missing") return none("No pets here you're missing", `You've summoned every pet on ${mapName(m)}.`, everyPet);
  if (show === "needed") return none("No pets you still need here", `Every pet on ${mapName(m)} is at the highest level.`, everyPet);
  if (show === "tracked") return none("No tracked pets here", "Press the pin in a pet's row to track it: the pet tracker widget shows it too.", everyPet);
  return none("No pets here", `None are known on ${mapName(m)}.`);
}

// Where a pet is on the map showing, and where else. `here`: [[area, how many]], those the game's
// data names and no spot is known in last, with none. `others`: the other maps, the most first:
// [[map, how many (none known: 0), [area]]].
function whereIs(id, p) {
  const m = current();
  const here = [...areasIn(m, `pet ${id}`, m.pets[id] || [])];
  const others = new Map();
  for (const o of data ? data.maps : []) if (o !== m && (o.pets[id] || []).length) others.set(o.name, [o.pets[id].length, []]);
  for (const a of p ? p.found_in : []) {
    const [area, on = ""] = a.split(" · ");
    const its = data && (data.maps.find((o) => o.name === on) || data.maps.find((o) => (o.zones || []).some((z) => z.name === area)));
    if (its && its === m) {
      if (!here.some(([z]) => z === area)) here.push([area, 0]);
      continue;
    }
    // (One with no map to its name stands by itself.)
    const name = its ? its.name : on || area;
    if (!others.has(name)) others.set(name, [0, []]);
    if (name !== area) others.get(name)[1].push(area);
  }
  return { here, others: [...others].map(([name, [n, areas]]) => [name, n, areas]).sort((a, b) => b[1] - a[1]) };
}

// --- What's picked

const MOST_AREAS = 4; // in sight on the map's card (petmap.css has the same)

// Its areas with how many spots each has: on the card the first few, and what the rest are.
function zoneList(areas) {
  const ul = el("ul", "pm-zones");
  const named = areas.map(([z, n]) => [z === null ? "Outside the named areas" : z, n]);
  for (const [z, n] of named) {
    const li = el("li");
    li.append(cut(z), el("span", "gk-n", n ? n.toLocaleString("en-US") : ""));
    ul.append(li);
  }
  const rest = named.slice(MOST_AREAS);
  if (rest.length) {
    const li = el("li", "pm-rest", `and ${rest.length} more`);
    li.title = rest.map(([z, n]) => (n ? `${z} ${n}` : z)).join("\n");
    ul.append(li);
  }
  return ul;
}

function cardHead(face, name, under, ...buttons) {
  const head = el("div", "pm-head");
  const main = el("div", "main");
  const close = el("button", "gk-btn square quiet");
  close.type = "button";
  close.title = "Let go of it";
  close.setAttribute("aria-label", "Let go of it");
  close.dataset.key = "let-go";
  close.append(GCKit.icon("cross"));
  close.addEventListener("click", () => {
    // (The keys go on from its row in the list.)
    const key = String(pickedNow());
    select(null);
    const its = [...$("pets").children].find((r) => r.dataset.key === key);
    if (!its) return;
    its.focus({ preventScroll: true });
    GCKit.show($("pets"), its);
  });
  main.append(cut(name, "pm-name"), under);
  head.append(face, main, ...buttons, close);
  return head;
}

function petCard() {
  if (selected == null || !data) return null;
  const [id, m, p] = [selected, current(), pets.get(selected)];
  const pts = m.pets[id] || [];
  const under = el("span", "gk-note gk-with");
  under.append(dot(genusColour(id)), cut([p && p.genus, p && p.level != null ? (p.level ? `level ${p.level}` : "not summoned") : "", p && p.name ? "" : `pet ${id}`].filter(Boolean).join(", ") || "Not known"));
  const track = trackButton(id, p, p && p.tracked ? "" : "primary");
  track.dataset.key = "track";
  track.append(el("span", "", p && p.tracked ? "Tracked" : "Track"));
  const out = [cardHead(portrait(id, p), petName(id), under, track)];
  const souls = el("div", "pm-souls");
  if (!p || p.level == null) souls.append(el("span", "", "How far you've got with it isn't known yet."));
  else if (p.need == null) souls.append(el("span", "gk-tag ok", "Highest level"));
  else {
    const bar = el("span", "gk-meter");
    const i = el("i");
    i.style.setProperty("--at", String(Math.min(100, ((p.souls || 0) / p.need) * 100)));
    bar.append(i);
    souls.append(bar, el("span", "", `${farWith(p)} to ${p.level ? `level ${p.level + 1}` : "summon it"}`));
  }
  if (p && p.in_view) souls.append(el("span", "gk-tag ok", `${p.in_view} in view now`));
  out.push(souls);
  const { here, others } = whereIs(id, p);
  const part = el("div", "gk-part");
  if (here.length) part.append(partHead(`On ${mapName(m)}`, plural(pts.length, "spot"), "pm-roomy"), zoneList(here));
  else part.append(el("p", "gk-text", others.length ? `Not on ${mapName(m)}.` : "Where it's found isn't known."));
  if (others.length) {
    // One line on the card, a row each where there's room.
    const words = others.map(([name, n, areas]) => `${name}${n ? ` ${n}` : ""}${areas.length ? `: ${areas.join(", ")}` : ""}`).join("\n");
    part.append(cut(`Also on ${others.map(([name, n]) => (n ? `${name} ${n}` : name)).join(", ")}`, "gk-note pm-tight", words));
  }
  out.push(part);
  if (others.length) {
    const more = el("div", "gk-part pm-roomy");
    const rows = el("ul", "pm-zones");
    for (const [name, n, areas] of others) {
      const li = el("li");
      const words = el("span", "pm-words");
      words.append(cut(name));
      if (areas.length) words.append(el("span", "gk-note", areas.join(", ")));
      li.append(words, el("span", "gk-n", n ? n.toLocaleString("en-US") : ""));
      rows.append(li);
    }
    more.append(partHead("Elsewhere", ""), rows);
    out.push(more);
  }
  return out;
}

function itemCard() {
  const it = picked != null ? itemsOn(current()).find(([i]) => i.name === picked) : null;
  if (!it) return null;
  const [item, pts] = it;
  const under = el("span", "gk-note gk-with");
  under.append(dot(kindColour(item.kind)), cut(`${kindName(item.kind)}, ${plural(pts.length, "spot")}`));
  const part = el("div", "gk-part");
  part.append(partHead("Most in", ""), zoneList(areasIn(current(), item.name, pts)));
  return [cardHead(icon(item), item.name, under), part];
}

function partHead(label, note, className = "") {
  const head = el("div", `gk-part-head ${className}`.trim());
  head.append(el("span", "gk-label", label));
  if (note) head.append(el("span", "gk-note", note));
  return head;
}

function drawCard() {
  const box = $("areas");
  const card = mode === "gather" ? itemCard() : petCard();
  box.hidden = !card;
  GCKit.keep(box, () => box.replaceChildren(...(card || [])));
  if (card || !lifted) return;
  lifted = false;
  glideTo(onPicture(current(), view));
}

// Under it, in a wide window: the pets you track, on whichever map; or, gathering with nothing
// picked, the areas with the most of what shows on this one.
const MOST_LISTED = 14;
const besideSeen = () => !$("beside").checkVisibility || $("beside").checkVisibility();
function drawBeside() {
  const box = $("beside");
  // (Not where it isn't seen: counting a map's areas takes a moment.)
  const kids = data && besideSeen() ? (mode === "gather" ? mostOf() : trackedOnes()) : [];
  GCKit.keep(box, () => box.replaceChildren(...kids));
}

function trackedOnes() {
  const its = [...pets.values()].filter((p) => p.tracked).sort((a, b) => petName(a.id).localeCompare(petName(b.id)));
  const out = [partHead("Tracked", its.length ? "In the pet tracker widget too" : "")];
  if (!its.length) return [...out, el("p", "gk-text", "None yet. Press the pin in a pet's row to track it: it shows here and in the pet tracker widget.")];
  const list = el("ul", "gk-list");
  for (const p of its) {
    const li = el("li", "gk-item");
    li.tabIndex = 0;
    li.dataset.key = `tracked-${p.id}`;
    li.setAttribute("aria-current", String(p.id === selected));
    li.addEventListener("click", () => p.id !== selected && select(p.id));
    const on = data.maps.filter((m) => (m.pets[p.id] || []).length).sort((a, b) => (b === current()) - (a === current()) || b.pets[p.id].length - a.pets[p.id].length)[0];
    const main = el("span", "main");
    const second = el("span", "pm-far");
    second.append(dot(genusColour(p.id)), cut(on ? `On ${on.name}` : "On no map"), el("span", "end", farWith(p)));
    main.append(cut(petName(p.id)), second);
    if (p.need) {
      const bar = el("span", "gk-meter");
      const i = el("i");
      i.style.setProperty("--at", String(Math.min(100, ((p.souls || 0) / p.need) * 100)));
      bar.append(i);
      main.append(bar);
    }
    li.append(main);
    list.append(li);
  }
  return [...out, list];
}

function mostOf() {
  if (!$("areas").hidden) return [];
  const m = current();
  const shown = itemsOn(m).filter(([it]) => !hidden.has(it.name));
  const count = new Map();
  for (const [it, pts] of shown) for (const [z, n] of areasIn(m, it.name, pts)) if (z !== null) count.set(z, (count.get(z) || 0) + n);
  if (!count.size) {
    // (Empty, it would leave a hole beside the map.)
    let why = "What's shown is in none of the named areas.";
    if (!gather) why = "What's gathered where couldn't be read.";
    else if (!itemsOn(m).length) why = `No spots are known on ${mapName(m)}.`;
    else if (!shown.length) why = "Nothing is shown. Tick a material to see where there's most of it.";
    return [partHead("Most to gather", ""), el("p", "gk-text", why)];
  }
  return [partHead("Most to gather", "Of what's shown"), zoneList([...count].sort((a, b) => b[1] - a[1]).slice(0, MOST_LISTED))];
}

// --- Materials

// The box of a row: shown on the map, some of them shown, or hidden.
function showBox(state, title, onClick) {
  const b = el("button", "gk-check");
  b.type = "button";
  b.setAttribute("role", "checkbox");
  b.setAttribute("aria-checked", { all: "true", some: "mixed", none: "false" }[state]);
  b.setAttribute("aria-label", title);
  b.title = title;
  b.dataset.inRow = "";
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

// By kind: a kind with more than one material has a row of its own (to show or hide them
// all), its materials under it.
function gatherRows() {
  const m = current();
  const rows = [];
  const kinds = listedItems();
  const all = kinds.flatMap(([, items]) => items.map(([it]) => it.name));
  const seen = all.filter((n) => !hidden.has(n)).length;
  $("search-count").textContent = search.trim() ? `${all.length} of ${itemsOn(m).length}` : "";
  $("gather-count").textContent = all.length ? `${seen} of ${all.length} shown` : "";
  $("gather-tools").hidden = !all.length;
  $("gather-show").disabled = seen === all.length;
  $("gather-hide").disabled = !seen;
  for (const [k, items] of kinds) {
    if (items.length > 1) {
      const names = items.map(([it]) => it.name);
      const shownCount = names.filter((n) => !hidden.has(n)).length;
      const state = shownCount === names.length ? "all" : shownCount ? "some" : "none";
      const flip = () => setHidden(names, state === "all");
      const li = row(`kind-${k.key}`, `pm-kind pm-first${state === "none" ? " pm-back" : ""}`, flip);
      const total = items.reduce((n, [, pts]) => n + pts.length, 0);
      const box = showBox(state, `${state === "all" ? "Hide" : "Show"} every one of ${k.name} on the map`, flip);
      box.dataset.key = `show-kind-${k.key}`;
      li.append(box, dot(kindColour(k.key)), el("span", "main gk-label", k.name), el("span", "gk-count", total.toLocaleString("en-US")));
      li.title = `${k.name}: ${plural(total, "spot")} on this map`;
      rows.push(li);
    }
    for (const [it, pts] of items) {
      const off = hidden.has(it.name);
      const li = row(it.name, `pm-item${items.length > 1 ? "" : " pm-first"}${off ? " pm-back" : ""}`, () => select(it.name));
      li.setAttribute("aria-current", String(it.name === picked));
      const box = showBox(off ? "none" : "all", `${off ? "Show" : "Hide"} ${it.name} on the map`, () => setHidden([it.name], !off));
      box.dataset.key = `show-${it.name}`;
      li.append(box, items.length > 1 ? el("span", "pm-nodot") : dot(kindColour(it.kind)), icon(it), el("span", "main gk-cut", it.name), el("span", "gk-count", pts.length.toLocaleString("en-US")));
      li.title = `${it.name}, ${kindName(it.kind)}: ${plural(pts.length, "spot")} on this map${off ? "\nHidden on the map" : ""}`;
      li.setAttribute("aria-label", `${it.name}, ${plural(pts.length, "spot")}${off ? ", hidden" : ""}`);
      rows.push(li);
    }
  }
  if (rows.length) return rows;
  if (!gather) return [none("No gathering data", "What's gathered where couldn't be read from the game's data.")];
  if (!m) return [none("No map data", "Without the maps there's nothing to list.")];
  if (search.trim()) return [none("Nothing matches", `No material on ${mapName(m)} is called that.`, { text: "Clear search", act: clearSearch })];
  return [none("Nothing to gather here", `No spots are known on ${mapName(m)}.`)];
}

function drawTabs() {
  if (!data) return;
  const tabs = data.maps.map((m, i) => {
    const b = el("button", "", m.name);
    b.type = "button";
    b.dataset.key = m.key;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(i === mapIndex));
    if (onMap(m)) {
      b.append(el("span", "pm-on"));
      b.title = "You're here";
    }
    b.addEventListener("click", () => {
      try {
        sessionStorage.setItem(PICKED_KEY, m.key);
      } catch {
        // Not remembered, then.
      }
      switchMap(i);
    });
    return b;
  });
  GCKit.keep($("tabs"), () => $("tabs").replaceChildren(...tabs));
  const here = data.maps.find(onMap);
  $("where").textContent = here ? `You're in ${here.name}` : "";
}

// Shows another map, all of it.
function switchMap(i) {
  mapIndex = i;
  loadPicture(current());
  fitView();
  drawTabs();
  drawList();
  showPicked();
  draw();
}

// Pets or gathering: the side shown, on the map and in the list.
function drawMode() {
  for (const b of $("mode").querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  $("pet-filters").hidden = mode !== "pets";
  if (mode === "pets") $("gather-tools").hidden = true; // (else as gatherRows() finds)
  const s = $("search");
  s.placeholder = mode === "gather" ? "Search a material" : "Search a pet";
  s.title = mode === "gather" ? "A material, by name or kind" : "Any pet, by name, genus or area (not only this map's)";
  $("map").setAttribute("aria-label", mode === "gather" ? "Where each material is gathered" : "Where the mobs that give pet souls spawn");
}
for (const b of $("mode").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    if (mode === b.dataset.mode) return;
    mode = b.dataset.mode;
    remember(MODE_KEY, mode);
    $("search").value = "";
    $("tip").hidden = true;
    $("track-said").hidden = true;
    $("pets").scrollTop = 0;
    drawMode();
    find("");
  });
}
drawMode();

// What's searched for, in the list and on the map.
function find(what) {
  search = what;
  $("search-clear").hidden = !what;
  drawList();
  if (!what) showPicked();
  draw();
}
function clearSearch() {
  $("search").value = "";
  find("");
  $("search").focus();
}
$("search").addEventListener("input", (e) => find(e.target.value));
$("search-clear").addEventListener("click", clearSearch);

$("gather-show").addEventListener("click", () => setHidden(listedItems().flatMap(([, items]) => items.map(([it]) => it.name)), false));
$("gather-hide").addEventListener("click", () => setHidden(listedItems().flatMap(([, items]) => items.map(([it]) => it.name)), true));

function drawFilters() {
  for (const b of document.querySelectorAll("#pet-filters [data-show]")) b.setAttribute("aria-checked", String(b.dataset.show === show));
  for (const b of document.querySelectorAll("#pet-filters [data-genus]")) {
    b.setAttribute("aria-pressed", String(!generaOff.has(b.dataset.genus)));
    b.title = `${b.dataset.genus} pets are ${generaOff.has(b.dataset.genus) ? "hidden. Click to show them" : "shown. Click to hide them"}`;
  }
  // Levels unknown: missing and needed can't tell yet.
  $("pets-unknown").hidden = !petsAsked || petsKnown || show === "all" || show === "tracked";
  // Whose they are, and how far along with them all.
  const top = [...pets.values()].filter((p) => p.level != null && p.need == null).length;
  $("whose").hidden = !petsKnown || !pets.size;
  const far = el("span", "", `${top} of ${pets.size} at level 3`);
  far.title = "At the highest level: nothing left to get for them";
  $("whose").replaceChildren(cut(character ? `${character}'s pets` : "Your pets"), far);
}
function filtered() {
  drawFilters();
  drawList();
  draw();
}
function setShow(which) {
  show = which;
  remember(SHOW_KEY, show);
  filtered();
  showPicked();
}
function allGenera() {
  generaOff.clear();
  remember(GENERA_KEY, "[]");
  filtered();
}
for (const b of document.querySelectorAll("#pet-filters [data-show]")) b.addEventListener("click", () => setShow(b.dataset.show));
for (const b of document.querySelectorAll("#pet-filters [data-genus]")) {
  b.querySelector(".genus-dot").style.background = GENUS[b.dataset.genus];
  b.addEventListener("click", () => {
    const g = b.dataset.genus;
    if (generaOff.has(g)) generaOff.delete(g);
    else generaOff.add(g);
    remember(GENERA_KEY, JSON.stringify([...generaOff]));
    filtered();
  });
}
drawFilters();

// --- Data ------------------------------------------------------------------

let petsRead = "";
async function loadPets() {
  const first = !petsAsked;
  try {
    const t = await invoke("pet_tracker");
    petsAsked = true;
    // (Nothing new: nothing is drawn again, and the keyboard stays where it is.)
    const read = JSON.stringify(t);
    if (read === petsRead) return;
    petsRead = read;
    pets = new Map(t.pets.map((p) => [p.id, p]));
    petsKnown = !!t.synced;
    character = t.character || null;
    drawFilters();
  } catch {
    petsAsked = true;
    if (first) drawFilters();
    return;
  }
  if (mode !== "pets") return;
  GCKit.redraw(drawList);
  draw();
}

async function loadMe() {
  const was = me;
  try {
    me = await invoke("pet_map_me");
  } catch {
    return;
  }
  // (Standing still, nothing is drawn again.)
  if (JSON.stringify(me) === JSON.stringify(was)) return;
  if (!was || me.map !== was.map) GCKit.redraw(drawTabs);
  draw();
}

async function loadGather() {
  try {
    gather = await invoke("gather_map");
  } catch {
    gather = null;
  }
  if (!gather || !gather.items) gather = null;
  let names = null;
  try {
    names = JSON.parse(remembered(HIDDEN_KEY));
  } catch {
    names = null;
  }
  hidden = new Set(Array.isArray(names) ? names : gather ? gather.items.filter((it) => HIDDEN_KINDS.includes(it.kind)).map((it) => it.name) : []);
}

(async () => {
  try {
    data = await invoke("pet_map");
  } catch {
    data = null;
  }
  await loadGather();
  if (!data || !data.maps || !data.maps.length) {
    data = null;
    mapsMissing = true;
    sayOnMap();
    drawList();
    return;
  }
  await Promise.all([loadPets(), loadMe()]);
  // Start on the map picked before, or on the one you're on, if it's one of these.
  let before = null;
  try {
    before = sessionStorage.getItem(PICKED_KEY);
  } catch {
    // None, then.
  }
  const at = data.maps.findIndex((m) => m.key === before);
  const here = at >= 0 ? at : data.maps.findIndex(onMap);
  if (here >= 0) mapIndex = here;
  loadPicture(current());
  fitView();
  drawTabs();
  drawList();
  draw();
})();

setInterval(() => {
  if (!document.hidden && data) loadMe();
}, ME_POLL_MS);
setInterval(() => {
  if (!document.hidden && data) loadPets();
}, PETS_POLL_MS);

// Left and shown again, inside the launcher (inshell.js). Left, the map's picture is let go
// (tens of megabytes) and nothing moves; shown, it's read again, and you and your pets with
// it, without waiting for the next poll.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopGlide();
    drag = null;
    wrap.classList.remove("dragging");
    $("tip").hidden = true;
    dropPicture();
    sayOnMap();
    return;
  }
  if (!data) return;
  loadPicture(current());
  draw();
  loadMe();
  loadPets();
});

(() => {
  if (!document.documentElement.classList.contains("in-shell")) return;
  // Esc clears the search first (the browser does that); with none it's panel.js's, back a page.
  $("search").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && e.target.value) e.stopPropagation();
  });
  // With a card over the map (or beside it) Esc lets go of what's picked, before panel.js
  // hears it.
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (e.target === $("search") && e.target.value)) return;
    const close = document.querySelector('[data-key="let-go"]');
    if (!close || (close.checkVisibility && !close.checkVisibility())) return;
    e.stopImmediatePropagation();
    close.click();
  }, true);
  // The title bar is the shell's: where you are goes to the end of the maps' row.
  const top = el("div", "gk-tabbar map-top");
  $("tabs").before(top);
  top.append($("tabs"), $("where"));
})();
