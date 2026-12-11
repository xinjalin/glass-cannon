// The battles window: a server's battles as kisk.app lists them, and one battle laid out
// round its map.
//
// It opens on your character's server (as the meter last saw it), else on the server last
// shown here, else asks for one. A battle's row opens it: its score in a strip, the map
// of the ground it was fought on with where its deaths fell, a clock under the map that
// plays the fight back over kills a minute, and beside them its legions, its players, who
// beat whom and the kills themselves.
//
// Everything picked narrows everything else, and each picture leaves out its own pick so
// it can be changed: a square of the map (a click), a stretch of the battle (a drag
// across the kills a minute), the clock (a click there, or play: the battle up to it),
// whose kills (over the map), legions pinned to the map (a click on their rows: the
// first three in colours and shapes of their own), and a player or a pair of legions.
// The map shows the deaths whatever square is picked; the kills a minute show them
// whatever the time.
//
// The numbers are counted here from the battle's deaths as kisk.app gives them (who
// killed whom, where, when, and the damage that did it by legion), so they follow what's
// picked. A player's own damage and assists come from kisk's list of the battle's people,
// for the whole battle only.
//
// The pages are asked for here and read by the app (battles.rs): one for a server's
// battles, two requests for a battle, each only when this window shows it, and kept for
// 15 minutes. ↻ asks again. A single kill's own page is never read. The map's picture is
// the app's own (the map window's), asked of the app and never of a site.
//
// Everything off a page is set with textContent, never innerHTML.

let setup = null;
// The server whose battles are listed, and the list.
let server = null;
let rows = null;
// Why what's shown couldn't be read.
let failed = "";
let busy = false;
// Something has been asked for. This page loads with the app, its window hidden: nothing
// is asked of kisk.app until the window is up.
let started = false;
// What's in flight: a later ask makes an earlier one's answer stale.
let asked = 0;
// The server picker is open, on this region.
let picking = false;
let pickRegion = "";
// The battle shown ({ date, key, row }), or null for the list; and what was read of it.
let current = null;
let B = null;

// What's picked. side: whose kills (-1 all). from/to: a stretch, in seconds from the
// battle's start. spot: a square of the map, in metres. focus: a player or a pair of
// legions. legions: the legions pinned to the map, each with its place among the marks
// (0 to 2: a colour and a shape of its own; 3: with the others).
const F = { side: -1, from: null, to: null, spot: null, focus: null, legions: new Map() };
// The clock. at: where it stands, in seconds from the battle's start (null: it isn't
// running, the whole battle shows). on: it's playing. speed: battle seconds a second.
const SPEEDS = [30, 60, 120, 300, 600];
const P = { on: false, at: null, speed: SPEEDS.includes(Number(stored("battles-speed"))) ? Number(stored("battles-speed")) : 120 };
// The deaths that pass: all of what's picked, all but the square (the map's), all but
// the time (the kills a minute's); and what they add up to.
let sel = { all: [], map: [], time: [] };
let agg = null;

const TABS = ["legions", "players", "matchups", "kills"];
const TAB_NAMES = { legions: "legions", players: "players", matchups: "who beat whom", kills: "kills" };
const MODES = ["deaths", "won", "each"];
const MODE_NAMES = { deaths: "heat", won: "who won", each: "each death" };
const MODE_TIPS = {
  deaths: "How many fell in each square: brighter, more",
  won: "Which side scored more of the kills in each square",
  each: "Every death as a mark where they fell: in the colour of the side that scored it, or of the legions you've pinned",
};
let tab = TABS.includes(stored("battles-tab")) ? stored("battles-tab") : "legions";
let mode = MODES.includes(stored("battles-map")) ? stored("battles-map") : "deaths";
// What the map showed before the first legion was pinned (pinning shows each death).
let modeBefore = null;
let fog = false;
let lists = stored("battles-lists") !== "off";
const sorts = { legions: "kills", players: "kills" };
let latestFirst = true;
// The legions whose rows are open to their players.
const opened = new Set();
// The kill whose row is open, and the one the pointer is on (ringed on the map).
let openKill = -1;
let pinned = -1;
// The most rows a list draws: the rest are a filter away.
const MOST_ROWS = 250;
// The most legions that get a colour and a shape of their own on the map.
const PIN_MARKS = 3;
// Asked for less motion: nothing eases or fades.
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function stored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered, then.
  }
}

const known = (id) => (setup && id ? setup.servers.find((s) => s.id === id) : null) || null;
const whole = (n) => Math.round(n).toLocaleString("en-US");
const plural = (n, one, many) => `${whole(n)} ${n === 1 ? one : many || one + "s"}`;
const button = (className, text, title, click) => {
  const b = el("button", className, text);
  b.type = "button";
  if (title) b.title = title;
  if (click) b.addEventListener("click", click);
  return b;
};
// "a 40 m square", "an 80 m square".
const square = (size) => `${size === 80 ? "an" : "a"} ${size} m square`;
const dot = (side) => el("i", `bt-dot${side === 0 || side === 1 ? ` s${side}` : ""}`);
const pinDot = (slot) => el("i", `bt-dot p${Math.min(slot, PIN_MARKS)}`);
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const hms = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const dayOf = (ms) => new Date(ms).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
// The time to the second without its "am" or "pm", for a column of them.
const clockParts = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const hmsBare = (ms) =>
  clockParts
    .formatToParts(new Date(ms))
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const NS = "http://www.w3.org/2000/svg";
function icon(paths, circle) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", paths);
  svg.append(p);
  if (circle) {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", "8");
    c.setAttribute("cy", "8");
    c.setAttribute("r", "1.9");
    svg.append(c);
  }
  return svg;
}
// The inspect window's eye, the legions window's two people (as on the launcher), a
// row's caret, and the clock's buttons.
const eyeIcon = () => icon("M1.5 8c1.6-2.8 3.8-4.2 6.5-4.2s4.9 1.4 6.5 4.2c-1.6 2.8-3.8 4.2-6.5 4.2S3.1 10.8 1.5 8z", true);
const peopleIcon = () => icon("M5.6 7.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM1.5 13c0-2.2 1.8-3.8 4.1-3.8S9.7 10.8 9.7 13M10.8 7.2a1.9 1.9 0 1 0 0-3.8M11.6 9.4c1.7.3 2.9 1.7 2.9 3.6");
const caretIcon = () => icon("M6 3.5l4.5 4.5L6 12.5");
const PLAY = "M4.6 2.6v10.8l9-5.4z";
const PAUSE = "M3.8 2.8h3.2v10.4H3.8zM9 2.8h3.2v10.4H9z";
const RESTART = "M3 2.8h2v10.4H3zM13.2 2.8v10.4L6 8z";

// A number that runs to its new value instead of jumping there.
const running = new WeakMap();
function setNumber(node, to, instant) {
  const st = running.get(node) || { shown: null, id: 0 };
  running.set(node, st);
  cancelAnimationFrame(st.id);
  if (instant || reduced || st.shown == null || st.shown === to) {
    st.shown = to;
    node.textContent = whole(to);
    return;
  }
  const from = st.shown;
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / 340);
    st.shown = t < 1 ? from + (to - from) * (1 - (1 - t) ** 3) : to;
    node.textContent = whole(st.shown);
    if (t < 1) st.id = requestAnimationFrame(step);
  };
  st.id = requestAnimationFrame(step);
}

// ---------------------------------------------------------------- asking

async function load(first) {
  setup = await invoke("battles_setup").catch(() => null);
  if (!setup) return;
  if (!setup.enabled) {
    asked++;
    busy = false;
    rows = current = B = null;
    P.on = false;
    draw();
    return;
  }
  if (!setup.showing) return;
  if (first || !started) {
    const last = Number(stored("battles-server"));
    server = known(setup.your_server) ? setup.your_server : known(last) ? last : null;
  }
  started = true;
  if (server) return showList(server, false);
  // No server known yet: one is picked first.
  picking = true;
  draw();
}

// A server's battles.
async function showList(id, fresh) {
  const mine = ++asked;
  if (id !== server) rows = null;
  server = id;
  current = B = null;
  rest();
  picking = false;
  store("battles-server", String(id));
  failed = "";
  busy = true;
  hideTip();
  draw();
  let answer = null;
  let error = "";
  try {
    answer = await invoke("battles_list", { server: id, fresh });
  } catch (e) {
    error = String(e);
  }
  if (mine !== asked) return;
  busy = false;
  failed = error;
  if (!error) rows = answer;
  draw();
}

// One battle.
async function showBattle(row, fresh) {
  const mine = ++asked;
  current = { date: row.date, key: row.key, row };
  B = null;
  P.on = false;
  picking = false;
  failed = "";
  busy = true;
  hideTip();
  draw();
  let answer = null;
  let error = "";
  try {
    answer = await invoke("battle_read", { server, date: row.date, key: row.key, fresh });
  } catch (e) {
    error = String(e);
  }
  if (mine !== asked) return;
  busy = false;
  failed = error;
  if (!error) {
    B = model(answer);
    F.side = -1;
    F.from = F.to = F.spot = F.focus = null;
    F.legions.clear();
    P.on = false;
    P.at = null;
    if (modeBefore) mode = modeBefore;
    modeBefore = null;
    opened.clear();
    openKill = pinned = -1;
    score = null;
    legendKey = "";
    $("filter").value = "";
    select();
    V.fit = true;
    V.to = V.ghost = null;
    V.auto = true;
  }
  draw();
}

// Back to the server's battles, as last read.
function backToList() {
  asked++;
  busy = false;
  failed = "";
  current = B = null;
  rest();
  hideTip();
  if (rows) draw();
  else showList(server, false);
}

// ---------------------------------------------------------------- a battle, counted

// What was read, as lists to count over: for each death its side scored and fallen, and
// where its damage and its sightings begin in their lists.
function model(b) {
  const D = b.deaths;
  const n = D.at.length;
  const m = {
    raw: b,
    n,
    at: Int32Array.from(D.at),
    x: Int32Array.from(D.x),
    y: Int32Array.from(D.y),
    killer: Int32Array.from(D.killer),
    victim: Int32Array.from(D.victim),
    hurt: D.hurt,
    seen: D.seen,
    hurtAt: new Int32Array(n),
    seenAt: new Int32Array(n),
    scored: new Int8Array(n),
    fell: new Int8Array(n),
    legionOf: Int32Array.from(b.players, (p) => p.legion),
    sideOf: Int8Array.from(b.legions, (l) => (l.side === 0 || l.side === 1 ? l.side : -1)),
    start: b.start_ms,
  };
  for (let i = 0, h = 0, s = 0; i < n; i++) {
    m.hurtAt[i] = h;
    h += 1 + 2 * D.hurt[h];
    m.seenAt[i] = s;
    s += 1 + D.seen[s];
    m.scored[i] = m.killer[i] >= 0 ? m.sideOf[m.legionOf[m.killer[i]]] : -1;
    m.fell[i] = m.sideOf[m.legionOf[m.victim[i]]];
  }
  // How long it ran: to its last death, or as long as kisk says it lasted.
  m.end = n ? m.at[n - 1] : 0;
  m.span = Math.max(60, m.end, Math.min(b.minutes * 60, m.end * 4 || b.minutes * 60));
  return m;
}

const legionName = (l) => {
  const legion = B.raw.legions[l];
  if (legion.name != null) return legion.name;
  const s = known(legion.server);
  return s ? `no legion · ${s.name}` : "no legion";
};
const playerName = (p) => B.raw.players[p].name;
const sideName = (s) => (B.raw.sides[s] ? B.raw.sides[s].name : "");
const sideOfs = (s) => (B.raw.sides[s] ? B.raw.sides[s].of : "");
const filtered = () => F.side >= 0 || F.from != null || !!F.spot || !!F.focus || F.legions.size > 0 || P.at != null;
// The time shown: from the stretch's start (or the battle's) to the clock, or the
// stretch's end, or the battle's.
const timeFrom = () => (F.from == null ? 0 : F.from);
const timeTo = () => (P.at != null ? P.at : F.to == null ? Infinity : F.to);
const timeEnd = () => (F.to == null ? B.span : F.to);

function inStretch(i) {
  return B.at[i] >= timeFrom() && B.at[i] <= timeTo();
}
function inSpot(i) {
  const s = F.spot;
  return !s || (B.x[i] >= s.x && B.x[i] < s.x + s.size && B.y[i] >= s.y && B.y[i] < s.y + s.size);
}
// Whose kills, the legions pinned, and the player or pair looked at.
function inFocus(i) {
  if (F.side >= 0 && B.scored[i] !== F.side) return false;
  const k = B.killer[i];
  const v = B.victim[i];
  const kl = k >= 0 ? B.legionOf[k] : -1;
  const vl = B.legionOf[v];
  if (F.legions.size && !F.legions.has(kl) && !F.legions.has(vl)) return false;
  const f = F.focus;
  if (!f) return true;
  if (f.kind === "player") return k === f.player || v === f.player;
  return (kl === f.a && vl === f.b) || (kl === f.b && vl === f.a);
}
// The first death at or after a time (they come in order).
function firstAt(t) {
  let lo = 0;
  let hi = B.n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (B.at[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// The deaths that pass what's picked, and what they add up to.
function select() {
  const all = [];
  const map = [];
  const time = [];
  for (let i = 0; i < B.n; i++) {
    if (!inFocus(i)) continue;
    const t = inStretch(i);
    const s = inSpot(i);
    if (t) map.push(i);
    if (s) time.push(i);
    if (t && s) all.push(i);
  }
  sel = { all, map, time };
  const L = B.raw.legions.length;
  const N = B.raw.players.length;
  const a = { lk: new Int32Array(L), ld: new Int32Array(L), ldmg: new Float64Array(L), lp: new Int32Array(L), pk: new Int32Array(N), pd: new Int32Array(N), kills: [0, 0], players: 0, legions: 0, peak: null };
  const minute = new Map();
  for (const i of all) {
    const k = B.killer[i];
    const v = B.victim[i];
    if (k >= 0) {
      a.pk[k]++;
      a.lk[B.legionOf[k]]++;
    }
    a.pd[v]++;
    a.ld[B.legionOf[v]]++;
    if (B.scored[i] >= 0) a.kills[B.scored[i]]++;
    for (let j = 0, h = B.hurtAt[i]; j < B.hurt[h]; j++) a.ldmg[B.hurt[h + 1 + 2 * j]] += B.hurt[h + 2 + 2 * j];
    const at = Math.floor(B.at[i] / 60);
    minute.set(at, (minute.get(at) || 0) + 1);
  }
  // Who's in it: with nothing picked, everyone kisk lists (those who only assisted or
  // dealt damage too); in what's picked, those who killed or died there.
  a.everyone = !filtered();
  for (let p = 0; p < N; p++) {
    if (!a.everyone && !a.pk[p] && !a.pd[p]) continue;
    a.players++;
    a.lp[B.legionOf[p]]++;
  }
  for (let l = 0; l < L; l++) if (a.lp[l] && B.raw.legions[l].name != null) a.legions++;
  for (const [at, count] of minute) if (!a.peak || count > a.peak.count || (count === a.peak.count && at < a.peak.at)) a.peak = { at, count };
  agg = a;
  V.bins = null;
  T.bars = null;
}

// Something picked changed: everything is counted and drawn again, the map's old picture
// fading into the new. `live` (a stretch being dragged out, the clock being moved): only
// the pictures and the score, the lists when it's let go.
function refresh(live) {
  if (!B) return;
  if (!live && !P.on) ghost();
  select();
  drawMap();
  drawTime();
  drawScore(!!live);
  drawClock();
  if (live) return;
  drawFilters();
  drawControls();
  drawTable();
}
// The same, and the map moves to what's now shown (unless you've moved it yourself).
function changed() {
  refresh();
  if (V.auto) easeTo(fitTarget());
}

function sameFocus(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "player") return a.player === b.player;
  return (a.a === b.a && a.b === b.b) || (a.a === b.b && a.b === b.a);
}
// Looks at a player or a pair of legions; again, lets it go.
function focusOn(f) {
  F.focus = sameFocus(F.focus, f) ? null : f;
  openKill = -1;
  $("table-view").scrollTop = 0;
  changed();
}
// Pins a legion to the map (the first three in colours of their own); again, unpins it.
// The first one pinned turns the map to each death, where its marks show.
function togglePin(l) {
  if (F.legions.has(l)) {
    F.legions.delete(l);
    if (!F.legions.size && modeBefore) {
      mode = modeBefore;
      modeBefore = null;
      drawModes();
    }
  } else {
    const taken = new Set(F.legions.values());
    let slot = 0;
    while (slot < PIN_MARKS && taken.has(slot)) slot++;
    F.legions.set(l, slot);
    if (F.legions.size === 1 && mode !== "each") {
      modeBefore = mode;
      mode = "each";
      drawModes();
    }
  }
  openKill = -1;
  changed();
}
// Lets go of everything picked.
function wholeBattle() {
  F.side = -1;
  F.from = F.to = F.spot = F.focus = null;
  F.legions.clear();
  if (modeBefore) mode = modeBefore;
  modeBefore = null;
  P.on = false;
  P.at = null;
  openKill = -1;
  drawModes();
  changed();
}

// ---------------------------------------------------------------- drawing: the frame

function say(text, waiting) {
  const empty = $("empty");
  empty.hidden = !text;
  empty.textContent = text || "";
  empty.classList.toggle("waiting", !!waiting);
}

function draw() {
  drawCrumbs();
  drawPicker();
  const on = !!(setup && setup.enabled);
  $("again").disabled = !on || busy || !server;
  $("site").disabled = !on || !server;
  $("list-view").hidden = true;
  $("dash").hidden = true;
  drawCredit();
  if (!setup) return;
  if (!on) return say("battles are off · settings → general → battles");
  if (!server) return say(picking ? "" : "pick a server");
  if (!current) return drawList();
  if (failed) return say(`${failed} · ↻ asks again`);
  if (!B) return say(busy ? "asking kisk.app for the battle…" : "", busy);
  say("");
  $("dash").hidden = false;
  drawBattle();
}

function drawCredit() {
  const reported = B ? ` (${plural(B.raw.addons.length, "addon")} reported this battle)` : "";
  const ground = B && B.raw.picture ? " · the map's picture is the game's, as in the map window" : "";
  $("credit").textContent = `from kisk.app: what its users' addons saw and sent in${reported}, so not every kill · read from its pages when this window shows a list or a battle${ground}`;
  $("site").title = current ? "Open kisk.app's own page for this battle in your browser" : "Open kisk.app's own page for this server's battles in your browser";
}

function whenOf(row) {
  const at = Date.parse(row.at);
  return Number.isFinite(at) ? at : null;
}

function drawCrumbs() {
  const crumbs = $("crumbs");
  crumbs.replaceChildren();
  if (!setup) return;
  const here = known(server);
  const yours = known(setup.your_server);
  if (!here) {
    crumbs.append(el("span", "lg-here", "battles"));
    return;
  }
  if (current) {
    crumbs.append(button("lg-crumb", "[battles]", `${here.name}'s battles`, backToList), el("span", "lg-sep", "›"));
  }
  crumbs.append(el("span", "lg-where", here.region), el("span", "lg-sep", "›"), el("span", current ? "lg-where" : "lg-here", here.name));
  if (current) {
    crumbs.append(el("span", "lg-sep", "›"), el("span", "lg-here", current.row.kind || "battle"));
    return;
  }
  crumbs.append(el("span", `lg-side ${here.side.toLowerCase()}`, here.side));
  if (yours && yours.id === here.id) crumbs.append(el("span", "note", "your server"));
  if (!setup.enabled) return;
  const other = button("lg-crumb lg-yours", picking ? "[close]" : "[another server]", "The battles of another server", () => {
    picking = !picking;
    pickRegion = here.region;
    draw();
  });
  crumbs.append(other);
  if (yours && yours.id !== here.id) crumbs.append(button("lg-crumb", `[your server: ${yours.name}]`, `${yours.name} · ${yours.region} · ${yours.side}`, () => showList(yours.id, false)));
}

// Another server: the regions, then the region's servers, the Elyos' and the Asmodians'.
function drawPicker() {
  const box = $("picker");
  box.replaceChildren();
  box.hidden = !(setup && setup.enabled && picking);
  if (box.hidden) return;
  const regions = [...new Set(setup.servers.map((s) => s.region))];
  if (!regions.includes(pickRegion)) pickRegion = (known(setup.your_server) || known(server) || setup.servers[0] || {}).region || regions[0];
  const tabs = el("nav", "tabs");
  tabs.setAttribute("role", "tablist");
  for (const r of regions) {
    const b = button("", `[${r}]`, "", () => {
      pickRegion = r;
      drawPicker();
    });
    b.setAttribute("aria-selected", String(r === pickRegion));
    tabs.append(b);
  }
  box.append(tabs);
  for (const side of ["Elyos", "Asmodian"]) {
    const line = el("div", "bt-servers");
    line.append(el("span", "note", side));
    for (const s of setup.servers.filter((x) => x.region === pickRegion && x.side === side)) {
      const b = button(s.id === setup.your_server ? "yours" : "", s.name, `${s.name} · ${s.region} · ${s.side}${s.id === setup.your_server ? " · your server" : ""}`, () => showList(s.id, false));
      b.setAttribute("aria-pressed", String(s.id === server));
      line.append(b);
    }
    if (line.children.length > 1) box.append(line);
  }
}

// ---------------------------------------------------------------- drawing: a server's battles

// A bar split between the two sides' kills.
function splitBar(a, b) {
  const bar = el("span", "bt-split");
  if (a + b > 0) {
    for (const [side, n] of [[0, a], [1, b]]) {
      const part = el("i", `s${side}`);
      part.style.flexGrow = String(n);
      part.hidden = !n;
      bar.append(part);
    }
  }
  return bar;
}

function drawList() {
  const list = $("battles");
  if (failed && !rows) return say(`${failed} · ↻ asks again`);
  if (!rows) return say(busy ? "asking kisk.app for the battles…" : "", busy);
  if (!rows.length) return say("kisk.app lists no battles for this server lately: none of its users' addons has sent one in");
  say("");
  $("list-view").hidden = false;
  const kids = [];
  let day = "";
  for (const r of rows) {
    const at = whenOf(r);
    const d = at != null ? dayOf(at) : r.date;
    if (d !== day) {
      day = d;
      kids.push(el("li", "bt-day", d));
    }
    const li = el("li");
    const row = button("bt-battle", undefined, `${r.kind}: open it`, () => showBattle(r, false));
    const what = el("span", "bt-what");
    const facts = [at != null ? hm(at) : "", r.minutes ? `${whole(r.minutes)} min` : "", r.place, r.killmails ? plural(r.killmails, "killmail") : "", r.players ? plural(r.players, "player") : "", r.counting ? "still being counted" : ""].filter(Boolean);
    what.append(el("b", "", r.kind), el("span", "note", facts.join(" · ")));
    const versus = el("span", "bt-versus");
    const counted = r.kills[0] + r.kills[1] > 0;
    const left = el("span", "bt-side");
    left.append(dot(0), el("span", "", r.sides[0]));
    const right = el("span", "bt-side right");
    right.append(el("span", "", r.sides[1]), dot(1));
    if (counted) {
      left.append(el("b", "", whole(r.kills[0])));
      right.prepend(el("b", "", whole(r.kills[1])));
    }
    versus.append(left, el("span", "note", counted ? "kills" : "against"), right);
    if (counted) versus.append(splitBar(r.kills[0], r.kills[1]));
    row.append(what, versus);
    li.append(row);
    kids.push(li);
  }
  list.replaceChildren(...kids);
  if (failed) kids[0].append(el("span", "note", ` · ${failed} · showing the list as last read`));
}

// ---------------------------------------------------------------- drawing: one battle

function drawBattle() {
  $("body").classList.toggle("wide", !lists);
  $("lists").setAttribute("aria-pressed", String(lists));
  drawModes();
  drawTabs();
  drawScore(true);
  drawFilters();
  drawControls();
  drawClock();
  drawMap();
  drawTime();
  drawTable();
}

// The battle's score: built once for the battle, its numbers set as what's picked changes.
let score = null;
function buildScore() {
  const b = B.raw;
  // When it ran: from the clock its deaths are counted from (kisk names a siege by its
  // hour, and counts it from the hour before), for as long as kisk says it lasted.
  const at = b.start_ms || Date.parse(b.at);
  const when = !Number.isFinite(at) ? "" : b.minutes ? `${dayOf(at)}, ${hm(at)} – ${hm(at + b.minutes * 60000)}` : `${dayOf(at)}, ${hm(at)}`;
  const facts = [when, b.minutes ? `${whole(b.minutes)} min` : "", b.place].filter(Boolean);
  const title = el("div", "bt-title");
  title.append(el("h1", "", b.kind || "Battle"), el("span", "note", facts.join(" · ")));

  const s = { a: el("b"), b: el("b"), split: el("span", "bt-split"), parts: [el("i", "s0"), el("i", "s1")], duel: el("div", "bt-duel") };
  s.split.append(...s.parts);
  const left = el("span", "bt-side");
  left.append(dot(0), el("span", "", sideName(0)), s.a, el("span", "note", "kills"));
  const right = el("span", "bt-side");
  right.append(el("span", "note", "kills"), s.b, el("span", "", sideName(1)), dot(1));
  s.duel.append(left, s.split, right);

  const tiles = el("div", "bt-tiles");
  const tile = (label, tip) => {
    const t = el("span", "bt-tile");
    const value = el("b");
    const more = el("b");
    const text = el("span", "", label);
    t.append(value, more, text);
    if (tip) t.title = tip;
    tiles.append(t);
    return { box: t, value, more, text };
  };
  s.kills = tile("killmails", "The deaths kisk.app has for this battle: the ones its users' addons saw");
  s.players = tile("players", "");
  s.legions = tile("legions", "Their legions");
  s.peak = tile("busiest minute", "The minute with the most deaths");
  s.addons = tile(b.addons.length === 1 ? "addon reported" : "addons reported", "How many kisk.app users' addons sent this battle in: what they didn't see isn't here. [addons] on the map shows where they were");
  s.addons.value.textContent = whole(b.addons.length);
  const headline = el("div", "bt-headline");
  headline.append(title, tiles);
  $("score").replaceChildren(headline, s.duel);
  score = s;
}

function drawScore(instant) {
  if (!score) {
    buildScore();
    instant = true;
  }
  const s = score;
  setNumber(s.a, agg.kills[0], instant);
  setNumber(s.b, agg.kills[1], instant);
  const none = agg.kills[0] + agg.kills[1] === 0;
  s.parts[0].style.flexGrow = String(none ? 1 : agg.kills[0]);
  s.parts[1].style.flexGrow = String(none ? 1 : agg.kills[1]);
  s.split.style.opacity = none ? "0.25" : "1";
  s.duel.title = `${sideOfs(0)} kills ${whole(agg.kills[0])} · ${sideOfs(1)} kills ${whole(agg.kills[1])}${filtered() ? " · in what's picked" : ""}`;
  setNumber(s.kills.value, sel.all.length, instant);
  s.kills.more.textContent = filtered() ? `of ${whole(B.n)}` : "";
  s.kills.more.hidden = !filtered();
  setNumber(s.players.value, agg.players, instant);
  s.players.more.hidden = true;
  s.players.box.title = agg.everyone ? "Everyone kisk.app lists in the battle: who killed, died, assisted or dealt damage" : "Who killed or died in what's picked";
  setNumber(s.legions.value, agg.legions, instant);
  s.legions.more.hidden = true;
  s.peak.box.hidden = !agg.peak;
  if (agg.peak) {
    s.peak.value.textContent = hm(B.start + agg.peak.at * 60000);
    s.peak.text.textContent = `busiest minute (${plural(agg.peak.count, "kill")})`;
  }
  s.peak.more.hidden = s.addons.more.hidden = true;
}

// What's picked, over the map: whose kills, then a chip for each thing narrowing the battle.
function drawFilters() {
  const box = $("filters");
  const sides = el("nav", "bt-seg");
  sides.setAttribute("role", "tablist");
  sides.setAttribute("aria-label", "Whose kills");
  for (const [side, text] of [[-1, "all kills"], [0, sideOfs(0)], [1, sideOfs(1)]]) {
    const b = button("", text, side < 0 ? "Every kill" : `Only the kills ${sideName(side)} scored`, () => {
      if (F.side === side) return;
      F.side = side;
      changed();
    });
    b.setAttribute("aria-selected", String(F.side === side));
    if (side >= 0) b.prepend(dot(side));
    sides.append(b);
  }
  const kids = [sides];
  const chip = (mark, text, title, drop) => {
    const c = el("span", "bt-chip");
    c.title = title;
    if (mark) c.append(mark);
    c.append(el("span", "", text), button("", "×", "Let it go", drop));
    return c;
  };
  if (F.from != null) {
    kids.push(
      chip(null, `${hm(B.start + F.from * 1000)} – ${hm(B.start + (F.to + 1) * 1000)}`, "The stretch of the battle picked on the kills a minute", () => {
        F.from = F.to = null;
        changed();
      }),
    );
  }
  if (P.at != null) {
    kids.push(
      chip(null, "up to the clock", "The clock is running: the map, the score and the lists show the battle up to it", () => {
        stopClock();
      }),
    );
  }
  if (F.spot) {
    kids.push(
      chip(null, `${square(F.spot.size)}: ${plural(sel.all.length, "kill")}`, "The square picked on the map", () => {
        F.spot = null;
        changed();
      }),
    );
  }
  for (const [l, slot] of F.legions) {
    kids.push(chip(pinDot(slot), `${legionName(l)}: ${whole(agg.lk[l])} / ${whole(agg.ld[l])}`, `${legionName(l)}, pinned to the map: ${plural(agg.lk[l], "kill")}, ${plural(agg.ld[l], "death")} in what's picked`, () => togglePin(l)));
  }
  const f = F.focus;
  if (f) {
    const text = f.kind === "player" ? `${playerName(f.player)}: ${whole(agg.pk[f.player])} / ${whole(agg.pd[f.player])}` : `${legionName(f.a)} against ${legionName(f.b)}: ${plural(sel.all.length, "kill")}`;
    kids.push(
      chip(null, text, f.kind === "player" ? `Only their kills and deaths: ${plural(agg.pk[f.player], "kill")}, ${plural(agg.pd[f.player], "death")}` : "Only the kills between these two legions", () => {
        F.focus = null;
        changed();
      }),
    );
  }
  if (filtered()) {
    const all = el("span", "bt-chip all");
    all.append(button("", "clear all", "Let go of everything picked (legions, players, the square, the side, the stretch and the clock): the whole battle again", wholeBattle));
    kids.push(all);
  }
  box.replaceChildren(...kids);
}

function drawModes() {
  const box = $("map-modes");
  box.replaceChildren();
  for (const m of MODES) {
    const b = button("", MODE_NAMES[m], MODE_TIPS[m], () => {
      if (mode === m) return;
      ghost();
      mode = m;
      // (Chosen by hand: it stays when the pins go.)
      modeBefore = null;
      store("battles-map", m);
      drawModes();
      drawMap();
    });
    b.setAttribute("aria-selected", String(mode === m));
    box.append(b);
  }
  $("fog").setAttribute("aria-pressed", String(fog));
  $("fog").hidden = !B.raw.stood.length;
}

function drawTabs() {
  const box = $("tabs");
  box.replaceChildren();
  for (const t of TABS) {
    const b = button("", `[${TAB_NAMES[t]}]`, "", () => openTab(t));
    b.setAttribute("aria-selected", String(tab === t));
    box.append(b);
  }
}
function openTab(t) {
  if (tab === t) return;
  tab = t;
  store("battles-tab", t);
  $("filter").value = "";
  $("table-view").scrollTop = 0;
  drawTabs();
  drawTable();
}

// ---------------------------------------------------------------- colours and canvases

// Whether the window is a light one: the charts then take their colours for light.
function tone() {
  const rgb = getComputedStyle(document.documentElement).getPropertyValue("--win-rgb").split(",").map(Number);
  const light = rgb.length === 3 && rgb.every(Number.isFinite) && rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 140;
  document.documentElement.classList.toggle("bt-light", light);
  return light;
}

// The charts' colours, as the stylesheet resolves them for the theme.
let ink = null;
function colours() {
  const light = tone();
  const probe = el("span");
  probe.hidden = true;
  document.body.append(probe);
  const read = (v) => {
    probe.style.color = `var(${v})`;
    return getComputedStyle(probe).color;
  };
  const body = getComputedStyle(document.body);
  ink = {
    light,
    side: [read("--bt-a"), read("--bt-b")],
    heat: [1, 2, 3, 4, 5, 6].map((k) => read(`--bt-h${k}`)),
    won: [1, 2, 3, 4, 5].map((k) => read(`--bt-d${k}`)),
    // (The same two over the ground's picture.)
    heatOver: [1, 2, 3, 4, 5, 6].map((k) => read(`--bt-g${k}`)),
    wonOver: [1, 2, 3, 4, 5].map((k) => read(`--bt-m${k}`)),
    edge: getComputedStyle(document.documentElement).getPropertyValue("--bt-edge").trim() || "rgba(0, 0, 0, 0.5)",
    pin: [1, 2, 3].map((k) => read(`--bt-p${k}`)),
    land: read("--bt-land"),
    fog: read("--bt-fog"),
    grid: read("--bt-grid"),
    axis: read("--bt-axis"),
    surface: read("--bt-surface"),
    text: read("--text"),
    muted: read("--muted"),
    faint: read("--faint"),
    accent: read("--accent"),
    family: body.fontFamily,
    px: parseFloat(body.fontSize) || 13,
  };
  probe.remove();
}

// A canvas as big as its box, sharp on any screen: what to draw with, and its size.
function fit(canvas) {
  const r = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

// The picture of the battle's ground (the map window's, from the app): toned once for
// the window (dimmed on a dark one, so the marks over it read), and kept at full size,
// half, a quarter… so that whatever the zoom there's one near the screen's own pixels.
let pic = null; // { key, levels: [{ canvas, w, h }] }
let picAsked = "";
const picKey = () => (B && B.raw.picture && ink ? `${B.raw.picture.file}|${ink.light ? "light" : "dark"}` : "");
async function loadPicture() {
  const key = picKey();
  if (!key || (pic && pic.key === key) || picAsked === key) return;
  picAsked = key;
  try {
    const url = await invoke("pet_map_image", { file: B.raw.picture.file });
    if (!url) return;
    // Through an image (the page may load data URLs as images, not fetch them).
    const img = new Image();
    img.src = url;
    await img.decode();
    const levels = [];
    let from = img;
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    for (;;) {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext("2d");
      g.imageSmoothingQuality = "high";
      if (!levels.length) {
        // Toned to stand back under the marks: on a dark window dimmed and greyed, on a
        // light one washed half out into the window's own colour.
        if (key.endsWith("light")) {
          g.fillStyle = ink.surface;
          g.fillRect(0, 0, w, h);
          g.globalAlpha = 0.5;
          g.filter = "saturate(0.85)";
        } else {
          g.filter = "brightness(0.3) contrast(1.1) saturate(0.6)";
        }
      }
      g.drawImage(from, 0, 0, w, h);
      g.globalAlpha = 1;
      g.filter = "none";
      levels.push({ canvas, w, h });
      if (Math.max(w, h) <= 640) break;
      from = canvas;
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
    }
    if (picKey() !== key) return;
    pic = { key, levels };
    ghost();
    drawMap();
  } catch {
    // No picture: the ground shows as its spots.
  } finally {
    if (picAsked === key) picAsked = "";
  }
}

// The window was closed, or the battle left: the clock stops, and the picture and the
// map's spare drawings are let go (the page stays loaded with the app, and they're tens
// of megabytes). The next look at a battle reads the picture again.
function rest() {
  P.on = false;
  pic = null;
  V.ghost = null;
  V.shade = null;
}

// ---------------------------------------------------------------- the map

// The view: the metre at the middle, how many pixels a metre is, and the squares the
// deaths are counted into at that zoom. to: where it's easing to. auto: it follows what's
// shown (until you move it yourself). ghost: the picture it's fading from.
const V = { cx: 0, cy: 0, scale: 1, cell: 20, bins: null, max: 0, breaks: [], fit: true, auto: true, to: null, ghost: null, hover: null, marks: [], w: 1, h: 1 };
const CELLS = [5, 10, 15, 20, 30, 40, 60, 80, 120, 160, 240, 320, 480, 640];
// The smallest a square is drawn, in pixels: the squares are as fine as that allows.
const LEAST_SQUARE = 8;
// The furthest in: 5 pixels a metre (the ground's picture has one, at its best).
const MOST_ZOOM = 5;
// How far a reporting addon's user sees, in metres (kisk's own figure).
const REACH = 50;

const sx = (x) => (x - V.cx) * V.scale + V.w / 2;
const sy = (y) => (y - V.cy) * V.scale + V.h / 2;
const wx = (px) => (px - V.w / 2) / V.scale + V.cx;
const wy = (py) => (py - V.h / 2) / V.scale + V.cy;
const leastZoom = () => {
  const f = B.raw.frame;
  return Math.min(V.w / (f[2] - f[0]), V.h / (f[3] - f[1])) * 0.55;
};

// All of what's picked (whatever the time), with room round it; the whole ground when
// nothing fell.
function fitTarget() {
  const f = B.raw.frame;
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < B.n; i++) {
    if (!inFocus(i)) continue;
    box[0] = Math.min(box[0], B.x[i]);
    box[1] = Math.min(box[1], B.y[i]);
    box[2] = Math.max(box[2], B.x[i]);
    box[3] = Math.max(box[3], B.y[i]);
  }
  if (box[0] > box[2]) box = [f[0], f[1], f[2], f[3]];
  const room = Math.max(60, 0.1 * Math.max(box[2] - box[0], box[3] - box[1]));
  box = [box[0] - room, box[1] - room, box[2] + room, box[3] + room];
  // (The tools float over the top of the map: the fight sits a little under them.)
  const top = Math.min(48, V.h * 0.12);
  const scale = clamp(Math.min(V.w / (box[2] - box[0]), (V.h - top) / (box[3] - box[1])), leastZoom(), MOST_ZOOM);
  return { cx: (box[0] + box[2]) / 2, cy: (box[1] + box[3]) / 2 - top / 2 / scale, scale };
}

// Moves the view there, easing (or at once, asked for less motion).
function easeTo(to) {
  if (reduced) {
    V.cx = to.cx;
    V.cy = to.cy;
    V.scale = to.scale;
    V.to = null;
    V.bins = null;
    drawMap();
    return;
  }
  V.to = to;
  kick();
}
// Zooms by a factor, what's under a point of the map staying under it.
function zoomBy(factor, px, py) {
  const scale = clamp((V.to ? V.to.scale : V.scale) * factor, leastZoom(), MOST_ZOOM);
  V.auto = false;
  V.hover = null;
  hideTip();
  easeTo({ scale, ax: wx(px), ay: wy(py), px, py, cx: wx(px) - (px - V.w / 2) / scale, cy: wy(py) - (py - V.h / 2) / scale });
}
// A step of the view's easing: whether there's more to come.
function easeView(dt) {
  const to = V.to;
  const k = 1 - Math.exp(-dt / 85);
  V.scale = Math.exp(Math.log(V.scale) + (Math.log(to.scale) - Math.log(V.scale)) * k);
  if (to.ax != null) {
    V.cx = to.ax - (to.px - V.w / 2) / V.scale;
    V.cy = to.ay - (to.py - V.h / 2) / V.scale;
  } else {
    V.cx += (to.cx - V.cx) * k;
    V.cy += (to.cy - V.cy) * k;
  }
  V.bins = null;
  const there = Math.abs(Math.log(to.scale / V.scale)) < 0.004 && Math.abs(to.cx - V.cx) * V.scale < 0.5 && Math.abs(to.cy - V.cy) * V.scale < 0.5;
  if (!there) return true;
  V.scale = to.scale;
  V.cx = to.cx;
  V.cy = to.cy;
  V.to = null;
  return false;
}

// The map as it is now, kept to fade out of when what it shows changes.
function ghost() {
  if (reduced || !B || $("dash").hidden) return;
  const base = $("map-base");
  if (base.width < 2 || base.height < 2) return;
  const canvas = V.ghost && V.ghost.canvas.width === base.width && V.ghost.canvas.height === base.height ? V.ghost.canvas : document.createElement("canvas");
  canvas.width = base.width;
  canvas.height = base.height;
  canvas.getContext("2d").drawImage(base, 0, 0);
  V.ghost = { canvas, t0: performance.now(), cx: V.cx, cy: V.cy, scale: V.scale };
}

// The counts' steps: each about as many times the one before, up to the most in a
// square; one a count where there are few.
function breaksFor(max) {
  if (max <= 6) return Array.from({ length: max }, (_, k) => k + 1);
  const out = [];
  for (let k = 1; k <= 6; k++) {
    const v = Math.round(max ** (k / 6));
    if (!out.length || v > out[out.length - 1]) out.push(v);
  }
  out[out.length - 1] = max;
  return out;
}
const stepOf = (n) => {
  const k = V.breaks.findIndex((b) => n <= b);
  const at = k < 0 ? V.breaks.length - 1 : k;
  return V.breaks.length >= 6 ? at : Math.max(0, Math.round(((at + 1) * 6) / V.breaks.length) - 1);
};
// Which side scored more in a square, in five steps, and how surely (few deaths, less).
const wonStep = (b) => {
  const share = b.a + b.b ? b.a / (b.a + b.b) : 0.5;
  return share >= 0.8 ? 0 : share >= 0.6 ? 1 : share > 0.4 ? 2 : share > 0.2 ? 3 : 4;
};
const wonSure = (n) => (n >= 4 ? 1 : n >= 2 ? 0.72 : 0.48);
const binKey = (ix, iy) => (ix + 32768) * 65536 + (iy + 32768);

function countSquares() {
  V.cell = CELLS.find((c) => c * V.scale >= LEAST_SQUARE) || CELLS[CELLS.length - 1];
  const bins = new Map();
  let max = 0;
  for (const i of sel.map) {
    const ix = Math.floor(B.x[i] / V.cell);
    const iy = Math.floor(B.y[i] / V.cell);
    const key = binKey(ix, iy);
    let b = bins.get(key);
    if (!b) bins.set(key, (b = { ix, iy, n: 0, a: 0, b: 0 }));
    b.n++;
    if (B.scored[i] === 0) b.a++;
    else if (B.scored[i] === 1) b.b++;
    if (b.n > max) max = b.n;
  }
  V.bins = bins;
  // (While the clock runs the steps are the whole fight's, so a square's colour means
  // the same from start to end.)
  V.max = max;
  V.breaks = breaksFor(P.at != null && V.whole && V.whole.cell === V.cell && V.whole.key === wholeKey() ? V.whole.max : max);
}
// The most in a square over the whole of what's picked, whatever the clock: counted when
// the clock starts, for the steps to hold still under it.
const wholeKey = () => `${F.side}|${F.from}|${F.to}|${F.focus ? JSON.stringify(F.focus) : ""}|${[...F.legions.keys()].join(",")}`;
function countWhole() {
  const cell = CELLS.find((c) => c * V.scale >= LEAST_SQUARE) || CELLS[CELLS.length - 1];
  if (V.whole && V.whole.cell === cell && V.whole.key === wholeKey()) return;
  const bins = new Map();
  let max = 0;
  for (let i = 0; i < B.n; i++) {
    if (!inFocus(i) || B.at[i] < timeFrom() || B.at[i] > timeEnd()) continue;
    const key = binKey(Math.floor(B.x[i] / cell), Math.floor(B.y[i] / cell));
    const n = (bins.get(key) || 0) + 1;
    bins.set(key, n);
    if (n > max) max = n;
  }
  V.whole = { cell, key: wholeKey(), max };
}

// A death's mark on the map: a pinned legion's (its place among the marks; hollow for a
// death of theirs that none of the pinned scored), or its side's.
function markOf(i) {
  if (!F.legions.size) return null;
  const k = B.killer[i];
  const kl = k >= 0 ? B.legionOf[k] : -1;
  if (F.legions.has(kl)) return { slot: F.legions.get(kl), hollow: false };
  return { slot: F.legions.get(B.legionOf[B.victim[i]]) ?? PIN_MARKS, hollow: true };
}
const markColour = (i, m) => (m ? (m.slot < PIN_MARKS ? ink.pin[m.slot] : ink.muted) : B.scored[i] >= 0 ? ink.side[B.scored[i]] : ink.faint);
// A mark's outline: a circle, a diamond or a square (a pinned legion's own).
function shape(g, slot, x, y, r) {
  g.beginPath();
  if (slot === 1) {
    g.moveTo(x, y - r * 1.25);
    g.lineTo(x + r * 1.25, y);
    g.lineTo(x, y + r * 1.25);
    g.lineTo(x - r * 1.25, y);
    g.closePath();
  } else if (slot === 2) {
    g.rect(x - r * 0.92, y - r * 0.92, r * 1.84, r * 1.84);
  } else {
    g.arc(x, y, r, 0, 2 * Math.PI);
  }
}

// Where a reporting addon's user stood at a time: between the two reports either side of
// it, or the one there is.
function standAt(a, t) {
  const b = B.raw;
  const path = b.stood[a];
  const k = t / b.step;
  const i = Math.floor(k);
  const at = (j) => (j >= 0 && 2 * j + 1 < path.length && path[2 * j] != null && path[2 * j + 1] != null ? [path[2 * j], path[2 * j + 1]] : null);
  const p0 = at(i);
  const p1 = at(i + 1);
  if (p0 && p1) return [p0[0] + (p1[0] - p0[0]) * (k - i), p0[1] + (p1[1] - p0[1]) * (k - i)];
  return p0 || (k - i > 0.5 ? p1 : null);
}
// The time the addons' users are shown at: the clock, or the end of what's picked.
const standTime = () => (P.at != null ? P.at : Math.min(timeEnd(), B.end));

function drawMap(now = performance.now()) {
  if (!B || $("dash").hidden) return;
  if (!ink) colours();
  const { g, w, h } = fit($("map-base"));
  V.w = w;
  V.h = h;
  if (V.fit && w > 2 && h > 2) {
    // The first look: all of it, coming in a little.
    const to = fitTarget();
    V.cx = to.cx;
    V.cy = to.cy;
    V.scale = reduced ? to.scale : to.scale * 0.8;
    V.fit = false;
    V.bins = null;
    if (!reduced) easeTo(to);
  }
  if (P.at != null) countWhole();
  if (!V.bins) countSquares();
  const b = B.raw;

  drawGround(g, w, h);
  if (fog && b.stood.length) drawFog(g, w, h);
  if (mode === "each") drawDeaths(g, w, h);
  else drawSquares(g, w, h);
  if (P.at != null) drawNow(g, w, h);
  V.marks = [];
  if (fog && b.stood.length) drawAddons(g, w, h);

  // The places named on the map.
  g.font = `${Math.round(ink.px * 0.85)}px ${ink.family}`;
  g.textBaseline = "middle";
  g.lineJoin = "round";
  for (const m of b.landmarks) {
    const x = sx(m.x);
    const y = sy(m.y);
    if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
    g.beginPath();
    g.moveTo(x, y - 5);
    g.lineTo(x + 5, y);
    g.lineTo(x, y + 5);
    g.lineTo(x - 5, y);
    g.closePath();
    g.fillStyle = ink.surface;
    g.fill();
    g.strokeStyle = ink.text;
    g.lineWidth = 1.4;
    g.stroke();
    const wide = g.measureText(m.name).width;
    const left = x + 9 + wide > w - 4;
    g.textAlign = left ? "right" : "left";
    g.strokeStyle = ink.surface;
    g.lineWidth = 3.5;
    g.strokeText(m.name, left ? x - 9 : x + 9, y);
    g.fillStyle = ink.text;
    g.fillText(m.name, left ? x - 9 : x + 9, y);
  }

  // How far is how far (at the bottom right, clear of the legend).
  const metres = [5, 10, 20, 50, 100, 200, 500, 1000, 2000].filter((m) => m * V.scale <= 130).pop() || 5;
  const len = metres * V.scale;
  const right = w - 12.5;
  g.strokeStyle = ink.surface;
  g.lineWidth = 4;
  for (const pass of [0, 1]) {
    g.beginPath();
    g.moveTo(right - len, h - 17);
    g.lineTo(right - len, h - 11.5);
    g.lineTo(right, h - 11.5);
    g.lineTo(right, h - 17);
    g.stroke();
    g.strokeStyle = ink.text;
    g.lineWidth = 1.3;
    void pass;
  }
  g.textAlign = "right";
  g.textBaseline = "bottom";
  g.strokeStyle = ink.surface;
  g.lineWidth = 3.5;
  g.strokeText(`${metres} m`, right - 5, h - 14);
  g.fillStyle = ink.text;
  g.fillText(`${metres} m`, right - 5, h - 14);

  if (!sel.map.length) {
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.strokeStyle = ink.surface;
    g.lineWidth = 4;
    const text = P.at != null ? "nobody has fallen yet" : "nobody fell in what's picked";
    g.strokeText(text, w / 2, h / 2);
    g.fillStyle = ink.text;
    g.fillText(text, w / 2, h / 2);
  }

  // What it showed a moment ago, fading out over what it shows now.
  if (V.ghost) {
    const t = (now - V.ghost.t0) / 220;
    const base = $("map-base");
    const same = V.ghost.cx === V.cx && V.ghost.cy === V.cy && V.ghost.scale === V.scale && V.ghost.canvas.width === base.width && V.ghost.canvas.height === base.height;
    if (t >= 1 || t < 0 || !same) {
      V.ghost = null;
    } else {
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = (1 - t) ** 2;
      g.drawImage(V.ghost.canvas, 0, 0);
      g.restore();
      kick();
    }
  }
  drawOver();
  drawMapLegend();
}

// The ground: its picture where the app has one, else a blot for each spot of it.
function drawGround(g, w, h) {
  const b = B.raw;
  const p = b.picture;
  if (p && pic && pic.key === picKey()) {
    // The level nearest the screen's own pixels (never one coarser than them).
    const want = V.scale * (window.devicePixelRatio || 1);
    let k = 0;
    while (k + 1 < pic.levels.length && pic.levels[k + 1].w / p.w >= want) k++;
    const L = pic.levels[k];
    const x0 = Math.max(p.x, wx(0));
    const y0 = Math.max(p.y, wy(0));
    const x1 = Math.min(p.x + p.w, wx(w));
    const y1 = Math.min(p.y + p.h, wy(h));
    if (x1 > x0 && y1 > y0) {
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(L.canvas, ((x0 - p.x) / p.w) * L.w, ((y0 - p.y) / p.h) * L.h, ((x1 - x0) / p.w) * L.w, ((y1 - y0) / p.h) * L.h, sx(x0), sy(y0), (x1 - x0) * V.scale, (y1 - y0) * V.scale);
    }
    return;
  }
  if (p) loadPicture();
  if (!b.land.length) return;
  const r = Math.max(1.5, b.land_reach * V.scale);
  g.save();
  g.filter = `blur(${Math.min(18, Math.max(1, r * 0.35)).toFixed(1)}px)`;
  g.fillStyle = ink.land;
  g.beginPath();
  for (let i = 0; i < b.land.length; i += 2) {
    const x = sx(b.land[i]);
    const y = sy(b.land[i + 1]);
    if (x < -r || y < -r || x > w + r || y > h + r) continue;
    g.moveTo(x + r, y);
    g.arc(x, y, r, 0, 2 * Math.PI);
  }
  g.fill();
  g.restore();
}

// Where no reporting addon's user was within reach (in the time shown): shaded.
function drawFog(g, w, h) {
  const b = B.raw;
  const base = $("map-base");
  const shade = V.shade && V.shade.width === base.width && V.shade.height === base.height ? V.shade : (V.shade = document.createElement("canvas"));
  shade.width = base.width;
  shade.height = base.height;
  const s = shade.getContext("2d");
  s.setTransform(g.getTransform());
  s.fillStyle = ink.fog;
  s.fillRect(0, 0, w, h);
  s.globalCompositeOperation = "destination-out";
  s.fillStyle = "#000";
  const r = REACH * V.scale;
  const first = Math.floor(timeFrom() / b.step);
  const last = Math.floor(Math.min(timeTo(), B.span) / b.step);
  s.beginPath();
  for (const stood of b.stood) {
    for (let k = first; k <= last && 2 * k + 1 < stood.length; k++) {
      if (stood[2 * k] == null || stood[2 * k + 1] == null) continue;
      const x = sx(stood[2 * k]);
      const y = sy(stood[2 * k + 1]);
      if (x < -r || y < -r || x > w + r || y > h + r) continue;
      s.moveTo(x + r, y);
      s.arc(x, y, r, 0, 2 * Math.PI);
    }
  }
  s.fill();
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(shade, 0, 0);
  g.restore();
}

// The ground's picture is under the map's marks (and not its outline in spots).
const onPicture = () => !!(B && B.raw.picture && pic && pic.key === picKey());
// The squares' colours: over the picture, the sets made to stand out from it.
const heatInk = () => (onPicture() ? ink.heatOver : ink.heat);
const wonInk = () => (onPicture() ? ink.wonOver : ink.won);

// The squares, a hair apart; over the ground's picture each has an edge, so the lowest
// counts stand out from whatever is under them.
function drawSquares(g, w, h) {
  const px = V.cell * V.scale;
  const gap = px >= 9 ? 1.5 : 0.75;
  const round = Math.min(3, px / 5);
  const edged = onPicture();
  const heat = heatInk();
  const won = wonInk();
  g.lineWidth = 1;
  g.strokeStyle = ink.edge;
  for (const sq of V.bins.values()) {
    const x = sx(sq.ix * V.cell);
    const y = sy(sq.iy * V.cell);
    if (x < -px || y < -px || x > w || y > h) continue;
    g.globalAlpha = mode === "won" ? Math.max(wonSure(sq.n), edged ? 0.6 : 0) : 1;
    g.fillStyle = mode === "won" ? won[wonStep(sq)] : heat[stepOf(sq.n)];
    g.beginPath();
    g.roundRect(x + gap / 2, y + gap / 2, px - gap, px - gap, round);
    g.fill();
    if (edged) {
      g.globalAlpha = 1;
      g.beginPath();
      g.roundRect(x + gap / 2 - 0.5, y + gap / 2 - 0.5, px - gap + 1, px - gap + 1, round + 0.5);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
}

// Every death: a mark in the colour of the side that scored it (or of a pinned legion,
// in its shape), ringed so two that touch stay two. With the clock running, the older
// ones stand back.
function drawDeaths(g, w, h) {
  const r = clamp(V.scale * 1.6, 2.4, 4.2);
  for (const pass of [0, 1]) {
    for (const i of sel.map) {
      const x = sx(B.x[i]);
      const y = sy(B.y[i]);
      if (x < -r * 2 || y < -r * 2 || x > w + r * 2 || y > h + r * 2) continue;
      const m = markOf(i);
      const slot = m ? m.slot : 0;
      g.globalAlpha = P.at != null && P.at - B.at[i] > 300 ? 0.5 : 1;
      if (!pass) {
        shape(g, slot, x, y, r + 1.1);
        g.fillStyle = ink.surface;
        g.fill();
      } else if (m && m.hollow) {
        shape(g, slot, x, y, r - 0.9);
        g.strokeStyle = markColour(i, m);
        g.lineWidth = 1.8;
        g.stroke();
      } else {
        shape(g, slot, x, y, r);
        g.fillStyle = markColour(i, m);
        g.fill();
      }
    }
  }
  g.globalAlpha = 1;
}

// With the clock running: the deaths of the last moments, each a ring opening where it
// fell (for about a second of your time, however fast the clock goes).
const nowSpan = () => Math.max(15, P.speed * 0.5);
function drawNow(g, w, h) {
  const span = nowSpan();
  const from = Math.max(timeFrom(), P.at - span);
  for (let i = firstAt(from); i < B.n && B.at[i] <= P.at; i++) {
    if (!inFocus(i) || !inSpot(i)) continue;
    const x = sx(B.x[i]);
    const y = sy(B.y[i]);
    if (x < -30 || y < -30 || x > w + 30 || y > h + 30) continue;
    const age = clamp((P.at - B.at[i]) / span, 0, 1);
    const colour = markColour(i, markOf(i));
    g.globalAlpha = (1 - age) ** 1.4;
    g.strokeStyle = ink.surface;
    g.lineWidth = 3.4;
    g.beginPath();
    g.arc(x, y, 4 + 11 * (1 - (1 - age) ** 2), 0, 2 * Math.PI);
    g.stroke();
    g.strokeStyle = colour;
    g.lineWidth = 1.7;
    g.stroke();
    g.fillStyle = colour;
    g.beginPath();
    g.arc(x, y, 3, 0, 2 * Math.PI);
    g.fill();
  }
  g.globalAlpha = 1;
}

// The players whose addons reported the battle: the way each came (the last five minutes
// with the clock running, else all of the time shown), and where each is, with how far
// they see and their name.
function drawAddons(g, w, h) {
  const b = B.raw;
  const now = standTime();
  const from = P.at != null ? Math.max(timeFrom(), now - 300) : timeFrom();
  const k0 = Math.ceil(from / b.step);
  const k1 = Math.floor(now / b.step);
  g.lineJoin = "round";
  g.lineCap = "round";
  b.stood.forEach((path, a) => {
    const player = b.addons[a];
    const side = B.sideOf[B.legionOf[player]];
    const colour = side >= 0 ? ink.side[side] : ink.muted;
    // The way they came, broken where their addon sent nothing.
    for (const [stroke, wide, alpha] of [[ink.surface, 4, 0.5], [colour, 1.8, 0.85]]) {
      g.strokeStyle = stroke;
      g.lineWidth = wide;
      g.globalAlpha = alpha;
      g.beginPath();
      let pen = false;
      for (let k = k0; k <= k1 && 2 * k + 1 < path.length; k++) {
        if (path[2 * k] == null || path[2 * k + 1] == null) {
          pen = false;
          continue;
        }
        if (pen) g.lineTo(sx(path[2 * k]), sy(path[2 * k + 1]));
        else g.moveTo(sx(path[2 * k]), sy(path[2 * k + 1]));
        pen = true;
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    const at = standAt(a, now);
    if (!at) return;
    const x = sx(at[0]);
    const y = sy(at[1]);
    if (x < -60 || y < -60 || x > w + 60 || y > h + 60) return;
    V.marks.push({ a, x, y });
    // How far they see.
    g.setLineDash([4, 4]);
    g.strokeStyle = ink.text;
    g.globalAlpha = 0.55;
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(x, y, REACH * V.scale, 0, 2 * Math.PI);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    // Them: a badge in their side's colour, ringed.
    g.beginPath();
    g.arc(x, y, 8, 0, 2 * Math.PI);
    g.fillStyle = ink.surface;
    g.fill();
    g.beginPath();
    g.arc(x, y, 6, 0, 2 * Math.PI);
    g.fillStyle = colour;
    g.fill();
    g.strokeStyle = ink.text;
    g.lineWidth = 1.6;
    g.stroke();
    // (An eye in the badge: they're the ones who saw.)
    g.fillStyle = ink.surface;
    g.beginPath();
    g.arc(x, y, 2.1, 0, 2 * Math.PI);
    g.fill();
    const name = playerName(player);
    g.font = `700 ${Math.round(ink.px * 0.85)}px ${ink.family}`;
    g.textBaseline = "middle";
    const wide = g.measureText(name).width;
    const left = x + 13 + wide > w - 4;
    g.textAlign = left ? "right" : "left";
    g.strokeStyle = ink.surface;
    g.lineWidth = 3.5;
    g.strokeText(name, left ? x - 12 : x + 12, y - 1);
    g.fillStyle = ink.text;
    g.fillText(name, left ? x - 12 : x + 12, y - 1);
  });
}

// Over the map: the square picked, the square the pointer is on, and the kill a row is on.
function drawOver() {
  if (!B || !ink) return;
  const { g } = fit($("map-over"));
  const px = V.cell * V.scale;
  if (F.spot) {
    const size = F.spot.size * V.scale;
    g.strokeStyle = ink.surface;
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(sx(F.spot.x), sy(F.spot.y), size, size, 3);
    g.stroke();
    g.strokeStyle = ink.text;
    g.lineWidth = 2;
    g.stroke();
  }
  if (V.hover && V.hover.cell === V.cell && mode !== "each") {
    g.strokeStyle = ink.accent;
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(sx(V.hover.ix * V.cell), sy(V.hover.iy * V.cell), px, px, 3);
    g.stroke();
  }
  const ring = pinned >= 0 ? pinned : openKill;
  if (ring >= 0 && ring < B.n) {
    const x = sx(B.x[ring]);
    const y = sy(B.y[ring]);
    for (const [r, colour, width] of [[9, ink.surface, 5], [9, ink.text, 2]]) {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.beginPath();
      g.arc(x, y, r, 0, 2 * Math.PI);
      g.stroke();
    }
    g.fillStyle = markColour(ring, markOf(ring));
    g.beginPath();
    g.arc(x, y, 3.5, 0, 2 * Math.PI);
    g.fill();
  }
}

function swatch(colour, opacity) {
  const s = el("i", "bt-swatch");
  s.style.background = colour;
  if (opacity != null) s.style.opacity = String(opacity);
  return s;
}
function key(mark, text) {
  const k = el("span", "bt-key");
  k.append(mark, el("span", "", text));
  return k;
}

// What the map's colours stand for (written again only when that changes).
let legendKey = "";
function drawMapLegend() {
  const pins = [...F.legions].map(([l, slot]) => `${l}:${slot}`).join(",");
  const now = `${mode}|${V.cell}|${V.breaks.join(",")}|${fog}|${pins}|${P.at != null}|${ink.light}|${onPicture()}`;
  if (now === legendKey) return;
  legendKey = now;
  const kids = [];
  if (mode === "deaths") {
    const steps = el("span", "bt-steps");
    let from = 1;
    for (const to of V.breaks) {
      steps.append(key(swatch(heatInk()[stepOf(to)]), from === to ? String(to) : `${from}–${to}`));
      from = to + 1;
    }
    if (V.breaks.length) kids.push(steps, el("span", "note", `deaths in ${square(V.cell)}`));
  } else if (mode === "won") {
    kids.push(key(swatch(wonInk()[0]), `${sideOfs(0)} kills`), key(swatch(wonInk()[2]), "even"), key(swatch(wonInk()[4]), `${sideOfs(1)} kills`), el("span", "note", `fainter under 4 deaths · ${V.cell} m squares`));
  } else if (F.legions.size) {
    for (const [l, slot] of F.legions) if (slot < PIN_MARKS) kids.push(key(pinDot(slot), legionName(l)));
    if ([...F.legions.values()].some((slot) => slot >= PIN_MARKS)) kids.push(key(pinDot(PIN_MARKS), "the others pinned"));
    kids.push(key(el("i", "bt-dot hollow"), "a death of theirs"));
  } else {
    kids.push(key(dot(0), `${sideOfs(0)} kills`), key(dot(1), `${sideOfs(1)} kills`));
  }
  if (P.at != null) kids.push(el("span", "note", "rings: just now"));
  if (fog && B.raw.stood.length) kids.push(key(swatch(ink.fog), `unseen: no addon within ${REACH} m`));
  $("map-legend").replaceChildren(...kids);
}

// The square under the pointer, if anyone fell in it.
function squareAt(px, py) {
  if (!V.bins) return null;
  return V.bins.get(binKey(Math.floor(wx(px) / V.cell), Math.floor(wy(py) / V.cell))) || null;
}
// The nearest death to the pointer, in "each death".
function deathAt(px, py) {
  let best = -1;
  let near = 9 * 9;
  for (const i of sel.map) {
    const d = (sx(B.x[i]) - px) ** 2 + (sy(B.y[i]) - py) ** 2;
    if (d < near) {
      near = d;
      best = i;
    }
  }
  return best;
}
// The reporting addon's user under the pointer.
function addonAt(px, py) {
  const m = V.marks.find((k) => (k.x - px) ** 2 + (k.y - py) ** 2 <= 11 * 11);
  return m ? m.a : -1;
}

function killLine(i) {
  const k = B.killer[i];
  return `${k >= 0 ? playerName(k) : "someone"} killed ${playerName(B.victim[i])}`;
}
function tipLine(mark, text, value) {
  const line = el("div", "bt-tip-line");
  line.append(mark, el("span", "", text), el("span", "", value));
  return line;
}

function squareTip(sq) {
  const kids = [];
  const head = el("div");
  head.append(el("b", "", plural(sq.n, "death")), ` in this ${V.cell} m square`);
  kids.push(head, tipLine(dot(0), `${sideOfs(0)} kills`, whole(sq.a)), tipLine(dot(1), `${sideOfs(1)} kills`, whole(sq.b)));
  // The legions that scored most here, and when.
  const by = new Map();
  let first = null;
  let last = null;
  for (const i of sel.map) {
    if (Math.floor(B.x[i] / V.cell) !== sq.ix || Math.floor(B.y[i] / V.cell) !== sq.iy) continue;
    if (first == null) first = B.at[i];
    last = B.at[i];
    if (B.killer[i] < 0) continue;
    const l = B.legionOf[B.killer[i]];
    by.set(l, (by.get(l) || 0) + 1);
  }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (top.length) kids.push(el("span", "note", `most kills: ${top.map(([l, n]) => `${legionName(l)} ${n}`).join(" · ")}`));
  if (first != null) kids.push(el("span", "note", first === last ? `at ${hm(B.start + first * 1000)}` : `from ${hm(B.start + first * 1000)} to ${hm(B.start + last * 1000)}`));
  kids.push(el("span", "note", F.spot && F.spot.x === sq.ix * V.cell && F.spot.y === sq.iy * V.cell && F.spot.size === V.cell ? "click to let it go" : "click to list them"));
  return kids;
}
function addonTip(a) {
  const player = B.raw.addons[a];
  const head = el("div");
  head.append(el("b", "", playerName(player)));
  let saw = 0;
  for (let i = 0; i < B.n; i++) for (let j = 0, s = B.seenAt[i]; j < B.seen[s]; j++) if (B.seen[s + 1 + j] === a) saw++;
  return [head, el("span", "note", `${legionName(B.legionOf[player])} · their addon reported this battle: it saw ${plural(saw, "death")} of the ${whole(B.n)}`), el("span", "note", "click for only their kills and deaths")];
}

function showTip(kids, clientX, clientY) {
  const tip = $("tip");
  tip.replaceChildren(...kids);
  tip.classList.add("on");
  const r = tip.getBoundingClientRect();
  let x = clientX + 14;
  let y = clientY + 14;
  if (x + r.width > window.innerWidth - 6) x = clientX - r.width - 12;
  if (y + r.height > window.innerHeight - 6) y = clientY - r.height - 12;
  tip.style.left = `${Math.max(4, x)}px`;
  tip.style.top = `${Math.max(4, y)}px`;
}
function hideTip() {
  $("tip").classList.remove("on");
}

// The pointer stays this box's until it's let go, wherever it goes.
function capture(box, e) {
  try {
    box.setPointerCapture(e.pointerId);
  } catch {
    // Not a pointer that can be kept: it's followed while it's over the box.
  }
}

// Picks a square of the map (again: lets it go), and lists its kills.
function pickSquare(sq) {
  const spot = { x: sq.ix * V.cell, y: sq.iy * V.cell, size: V.cell };
  const same = F.spot && F.spot.x === spot.x && F.spot.y === spot.y && F.spot.size === spot.size;
  F.spot = same ? null : spot;
  openKill = -1;
  if (!same && tab !== "kills") {
    tab = "kills";
    store("battles-tab", tab);
    $("filter").value = "";
    drawTabs();
  }
  $("table-view").scrollTop = 0;
  refresh();
}

(() => {
  const box = $("map");
  const over = $("map-over");
  let down = null;
  const at = (e) => {
    const r = box.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  over.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !B) return;
    const [x, y] = at(e);
    down = { x, y, cx: V.cx, cy: V.cy, moved: false };
    capture(over, e);
  });
  over.addEventListener("pointermove", (e) => {
    if (!B) return;
    const [x, y] = at(e);
    if (down) {
      if (!down.moved && Math.hypot(x - down.x, y - down.y) < 4) return;
      down.moved = true;
      box.classList.add("dragging");
      V.to = null;
      V.auto = false;
      V.cx = down.cx - (x - down.x) / V.scale;
      V.cy = down.cy - (y - down.y) / V.scale;
      V.bins = null;
      V.hover = null;
      hideTip();
      kick();
      return;
    }
    const a = fog ? addonAt(x, y) : -1;
    box.classList.toggle("aim", a >= 0);
    if (a >= 0) {
      if (V.hover) {
        V.hover = null;
        drawOver();
      }
      return showTip(addonTip(a), e.clientX, e.clientY);
    }
    if (mode === "each") {
      const i = deathAt(x, y);
      if (i !== pinned) {
        pinned = i;
        drawOver();
      }
      if (i < 0) return hideTip();
      const head = el("div");
      head.append(el("b", "", hms(B.start + B.at[i] * 1000)));
      return showTip([head, tipLine(dot(B.scored[i]), killLine(i), ""), el("span", "note", "click to open it in the kills")], e.clientX, e.clientY);
    }
    const sq = squareAt(x, y);
    const was = V.hover;
    if ((sq ? `${sq.ix},${sq.iy}` : "") !== (was ? `${was.ix},${was.iy}` : "") || (sq && was.cell !== V.cell)) {
      V.hover = sq ? { ix: sq.ix, iy: sq.iy, cell: V.cell } : null;
      drawOver();
    }
    if (sq) showTip(squareTip(sq), e.clientX, e.clientY);
    else hideTip();
  });
  const up = (e) => {
    if (!down) return;
    const was = down;
    down = null;
    box.classList.remove("dragging");
    if (was.moved || !B || e.type !== "pointerup") return;
    const [x, y] = at(e);
    const a = fog ? addonAt(x, y) : -1;
    if (a >= 0) return focusOn({ kind: "player", player: B.raw.addons[a] });
    if (mode === "each") {
      const i = deathAt(x, y);
      if (i >= 0) showKill(i);
      return;
    }
    const sq = squareAt(x, y);
    if (sq) pickSquare(sq);
  };
  over.addEventListener("pointerup", up);
  over.addEventListener("pointercancel", up);
  over.addEventListener("pointerleave", () => {
    if (down) return;
    hideTip();
    box.classList.remove("aim");
    if (V.hover || (pinned >= 0 && mode === "each")) {
      V.hover = null;
      if (mode === "each") pinned = -1;
      drawOver();
    }
  });
  over.addEventListener(
    "wheel",
    (e) => {
      if (!B) return;
      e.preventDefault();
      const [x, y] = at(e);
      zoomBy(Math.exp(-e.deltaY * 0.0022), x, y);
    },
    { passive: false },
  );
  over.addEventListener("dblclick", (e) => {
    if (!B) return;
    const [x, y] = at(e);
    zoomBy(1.9, x, y);
  });
  $("zoom-in").addEventListener("click", () => B && zoomBy(1.7, V.w / 2, V.h / 2));
  $("zoom-out").addEventListener("click", () => B && zoomBy(1 / 1.7, V.w / 2, V.h / 2));
  $("zoom-fit").addEventListener("click", () => {
    if (!B) return;
    V.auto = true;
    easeTo(fitTarget());
  });
  $("fog").addEventListener("click", () => {
    ghost();
    fog = !fog;
    $("fog").setAttribute("aria-pressed", String(fog));
    drawMap();
  });
  $("lists").addEventListener("click", () => {
    lists = !lists;
    store("battles-lists", lists ? "on" : "off");
    $("body").classList.toggle("wide", !lists);
    $("lists").setAttribute("aria-pressed", String(lists));
  });
})();

// ---------------------------------------------------------------- the clock, over kills a minute

// The battle in bars: one side's kills up from the line, the other's down, a bar a
// minute (more, for a battle too long to give each minute a bar); and the clock's line.
const T = { every: 60, bars: null, up: null, down: null, hover: -1, left: 34, right: 10, top: 9, bottom: 18, w: 1, h: 1 };

function countMinutes() {
  T.every = 60 * Math.max(1, Math.ceil(B.span / 60 / 150));
  T.bars = Math.max(1, Math.ceil(B.span / T.every));
  T.up = new Int32Array(T.bars);
  T.down = new Int32Array(T.bars);
  for (const i of sel.time) {
    const j = Math.min(T.bars - 1, Math.floor(B.at[i] / T.every));
    if (B.scored[i] === 0) T.up[j]++;
    else if (B.scored[i] === 1) T.down[j]++;
  }
}
const niceStep = (most) => [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => most / s <= 2.4) || 10000;
const secondsAt = (px) => clamp(((px - T.left) / (T.w - T.left - T.right)) * T.bars * T.every, 0, T.bars * T.every - 1);
const timeX = (seconds) => T.left + (seconds / (T.bars * T.every)) * (T.w - T.left - T.right);

function drawTime() {
  if (!B || $("dash").hidden) return;
  if (!ink) colours();
  if (!T.bars) countMinutes();
  const { g, w, h } = fit($("time-canvas"));
  T.w = w;
  T.h = h;
  const plotW = w - T.left - T.right;
  const plotH = h - T.top - T.bottom;
  const mostUp = Math.max(1, ...T.up);
  const mostDown = Math.max(1, ...T.down);
  const unit = plotH / (mostUp + mostDown);
  const base = T.top + mostUp * unit;
  const wide = plotW / T.bars;

  g.font = `${Math.round(ink.px * 0.8)}px ${ink.family}`;
  // The counts' lines, behind everything, and their numbers.
  const step = niceStep(Math.max(mostUp, mostDown));
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.lineWidth = 1;
  for (let v = step; v <= Math.max(mostUp, mostDown); v += step) {
    for (const y of [v <= mostUp ? base - v * unit : null, v <= mostDown ? base + v * unit : null]) {
      if (y == null) continue;
      g.strokeStyle = ink.grid;
      g.beginPath();
      g.moveTo(T.left, Math.round(y) + 0.5);
      g.lineTo(w - T.right, Math.round(y) + 0.5);
      g.stroke();
      g.fillStyle = ink.faint;
      g.fillText(whole(v), T.left - 6, y);
    }
  }
  g.fillStyle = ink.faint;
  g.fillText("0", T.left - 6, base);

  // The stretch picked: a band behind its bars.
  if (F.from != null) {
    const x0 = timeX(F.from);
    const x1 = timeX(F.to + 1);
    g.fillStyle = ink.accent;
    g.globalAlpha = 0.13;
    g.fillRect(x0, T.top - 2, x1 - x0, plotH + 4);
    g.globalAlpha = 1;
    g.strokeStyle = ink.accent;
    g.lineWidth = 1;
    for (const x of [x0, x1]) {
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, T.top - 2);
      g.lineTo(Math.round(x) + 0.5, T.top + plotH + 2);
      g.stroke();
    }
  }

  // The bars, a hair apart, rounded at their far ends: those outside the time shown
  // stand back (the one the clock is in, as far as the clock has got).
  const gap = wide >= 4 ? 1.5 : wide >= 2.5 ? 0.6 : 0;
  const round = Math.min(2.5, (wide - gap) / 2);
  const from = timeFrom();
  const to = Math.min(timeTo(), F.to == null ? Infinity : F.to);
  for (const pass of [0, 1]) {
    g.save();
    if (pass) {
      // (Drawn once dim, then once full inside the time shown.)
      const x0 = timeX(from);
      const x1 = Number.isFinite(to) ? timeX(to + (P.at != null ? 0 : 1)) : w;
      g.beginPath();
      g.rect(x0, 0, Math.max(0, x1 - x0), h);
      g.clip();
    } else {
      g.globalAlpha = 0.28;
    }
    for (let j = 0; j < T.bars; j++) {
      const x = T.left + j * wide + gap / 2;
      if (T.up[j]) {
        const tall = Math.max(1.5, T.up[j] * unit);
        g.fillStyle = ink.side[0];
        g.beginPath();
        g.roundRect(x, base - tall, wide - gap, tall - 0.75, [round, round, 0, 0]);
        g.fill();
      }
      if (T.down[j]) {
        const tall = Math.max(1.5, T.down[j] * unit);
        g.fillStyle = ink.side[1];
        g.beginPath();
        g.roundRect(x, base + 0.75, wide - gap, tall - 0.75, [0, 0, round, round]);
        g.fill();
      }
    }
    g.restore();
  }
  g.strokeStyle = ink.axis;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(T.left, Math.round(base) + 0.5);
  g.lineTo(w - T.right, Math.round(base) + 0.5);
  g.stroke();

  // The clock along the bottom, on round times.
  const span = T.bars * T.every;
  const every = [5, 10, 15, 30, 60, 120, 240].find((m) => (plotW / (span / 60)) * m >= 64) || 480;
  g.textAlign = "center";
  g.textBaseline = "top";
  g.fillStyle = ink.faint;
  const firstTick = Math.ceil(B.start / (every * 60000)) * every * 60000;
  for (let ms = firstTick; ms <= B.start + span * 1000; ms += every * 60000) {
    const x = timeX((ms - B.start) / 1000);
    if (x < T.left + 14 || x > w - T.right - 14) continue;
    g.fillText(hm(ms), x, h - T.bottom + 5);
    g.strokeStyle = ink.axis;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, h - T.bottom);
    g.lineTo(Math.round(x) + 0.5, h - T.bottom + 3);
    g.stroke();
  }

  // The minute the pointer is on.
  if (T.hover >= 0 && T.hover < T.bars) {
    const x = T.left + (T.hover + 0.5) * wide;
    g.strokeStyle = ink.muted;
    g.globalAlpha = 0.6;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, T.top - 2);
    g.lineTo(Math.round(x) + 0.5, T.top + plotH + 2);
    g.stroke();
    g.globalAlpha = 1;
  }
  // The clock's line, with a handle to take it by.
  if (P.at != null) {
    const x = timeX(P.at);
    g.strokeStyle = ink.surface;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, T.top - 3);
    g.lineTo(x, T.top + plotH + 3);
    g.stroke();
    g.strokeStyle = ink.text;
    g.lineWidth = 1.6;
    g.stroke();
    g.fillStyle = ink.text;
    g.beginPath();
    g.moveTo(x - 5, 0.5);
    g.lineTo(x + 5, 0.5);
    g.lineTo(x + 5, 4);
    g.lineTo(x, 9);
    g.lineTo(x - 5, 4);
    g.closePath();
    g.fill();
  }
  if (!sel.time.length) {
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = ink.muted;
    g.font = `${Math.round(ink.px * 0.85)}px ${ink.family}`;
    g.fillText("no kills in what's picked", T.left + plotW / 2, T.top + plotH / 2 - 8);
  }
}

// The clock's buttons and what they say.
function drawControls() {
  if (!B) return;
  $("play").replaceChildren(icon(P.on ? PAUSE : PLAY));
  $("play").title = P.on ? "Pause (Space)" : "Play the fight back on the map (Space)";
  $("play").setAttribute("aria-label", P.on ? "Pause" : "Play");
  if (!$("restart").firstChild) $("restart").append(icon(RESTART));
  $("whole").hidden = P.at == null && F.from == null;
  $("whole").title = F.from != null && P.at != null ? "The whole timeline again: stops the clock and lets go of the stretch picked" : F.from != null ? "The whole timeline again: lets go of the stretch picked (a right click on the bars does too)" : "The whole timeline again: stops the clock";
  const speeds = $("speeds");
  if (!speeds.firstChild) {
    for (const s of SPEEDS) {
      speeds.append(
        button("", `${s}×`, `A second shows ${s >= 60 ? `${s / 60} minute${s === 60 ? "" : "s"}` : `${s} seconds`} of the battle`, () => {
          P.speed = s;
          store("battles-speed", String(s));
          drawControls();
        }),
      );
    }
  }
  [...speeds.children].forEach((b, k) => b.setAttribute("aria-selected", String(SPEEDS[k] === P.speed)));
  const minutes = T.every / 60;
  $("time-legend").replaceChildren(key(dot(0), `${sideOfs(0)} kills ↑`), key(dot(1), `${sideOfs(1)} kills ↓`), el("span", "note", minutes === 1 ? "a minute a bar" : `${minutes} minutes a bar`));
}
// The clock's time: where it stands and how far in, or that it isn't running.
function drawClock() {
  if (!B) return;
  const box = $("clock");
  if (!box.firstChild) box.append(el("b"), el("span"));
  if (P.at == null) {
    box.firstChild.textContent = F.from != null ? `${hm(B.start + F.from * 1000)} – ${hm(B.start + (F.to + 1) * 1000)}` : "whole timeline";
    box.lastChild.textContent = F.from != null ? "the stretch picked · right-click the bars to clear" : `${whole(B.span / 60)} min · play, or click the bars`;
    return;
  }
  const t = Math.floor(P.at);
  box.firstChild.textContent = hms(B.start + t * 1000);
  box.lastChild.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")} in · ${plural(sel.all.length, "kill")} so far`;
}

// Puts the clock at a time (within the stretch picked, when there's one).
function seek(t, live) {
  P.at = clamp(t, timeFrom(), timeEnd());
  refresh(live || P.on);
  if (P.on) kick();
}
// Plays, or pauses. Played from the end, it starts again.
function play(on = !P.on) {
  if (!B) return;
  if (on) {
    if (P.at == null || P.at >= timeEnd() - 0.5) P.at = timeFrom();
    P.on = true;
    lastFrame = 0;
    listDue = 0;
    drawControls();
    drawFilters();
    kick();
  } else {
    P.on = false;
    refresh();
  }
}
// Stops the clock: the time shown is the stretch's again, or all of it.
function stopClock() {
  P.on = false;
  P.at = null;
  refresh();
}
// The whole timeline again: the clock stopped and the stretch let go. (What else is
// picked stays: legions, a player, a square.)
function resetTimeline() {
  P.on = false;
  P.at = null;
  F.from = F.to = null;
  openKill = -1;
  changed();
}

(() => {
  const box = $("time");
  let drag = null;
  let queued = false;
  const at = (e) => e.clientX - box.getBoundingClientRect().left;
  const onClock = (x) => P.at != null && Math.abs(x - timeX(P.at)) <= 7;
  const live = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      refresh(true);
    });
  };
  box.addEventListener("pointerdown", (e) => {
    // (Only the left button moves the clock or picks: the right one lets go.)
    if (e.button !== 0 || !B || !T.bars) return;
    const x = at(e);
    drag = { x, moved: false, scrub: onClock(x) };
    capture(box, e);
  });
  box.addEventListener("pointermove", (e) => {
    if (!B || !T.bars) return;
    const x = at(e);
    if (drag && drag.scrub) {
      // The clock's line, taken along.
      hideTip();
      P.at = clamp(secondsAt(x), timeFrom(), timeEnd());
      live();
      return;
    }
    if (drag) {
      if (!drag.moved && Math.abs(x - drag.x) < 4) return;
      drag.moved = true;
      hideTip();
      T.hover = -1;
      // A stretch, in whole bars: from the start of the first to the end of the last.
      // (The clock stops: it runs inside a stretch, and this is a new one.)
      P.on = false;
      P.at = null;
      const a = Math.floor(secondsAt(Math.min(x, drag.x)) / T.every);
      const b = Math.floor(secondsAt(Math.max(x, drag.x)) / T.every);
      F.from = a * T.every;
      F.to = (b + 1) * T.every - 1;
      live();
      return;
    }
    box.classList.toggle("scrub", onClock(x));
    const j = Math.floor(secondsAt(x) / T.every);
    if (j !== T.hover) {
      T.hover = j;
      drawTime();
    }
    const from = B.start + j * T.every * 1000;
    const head = el("div");
    head.append(el("b", "", T.every === 60 ? hm(from) : `${hm(from)} – ${hm(from + T.every * 1000)}`));
    const hint = F.from != null ? "click moves the clock · drag picks a stretch · right-click clears the stretch" : P.at != null ? "click moves the clock · drag picks a stretch · right-click stops the clock" : "click to move the clock here · drag for a stretch";
    showTip([head, tipLine(dot(0), `${sideOfs(0)} kills`, whole(T.up[j])), tipLine(dot(1), `${sideOfs(1)} kills`, whole(T.down[j])), el("span", "note", hint)], e.clientX, e.clientY);
  });
  const up = (e) => {
    if (!drag) return;
    const was = drag;
    drag = null;
    if (!B) return;
    // A click, not a drag: the clock goes there.
    if (!was.moved && !was.scrub && e.type === "pointerup") P.at = clamp(secondsAt(at(e)), timeFrom(), timeEnd());
    openKill = -1;
    if (was.moved) changed();
    else refresh();
    if (P.on) kick();
  };
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", up);
  box.addEventListener("pointerleave", () => {
    if (drag) return;
    hideTip();
    box.classList.remove("scrub");
    if (T.hover >= 0) {
      T.hover = -1;
      drawTime();
    }
  });
  $("play").addEventListener("click", () => play());
  $("restart").addEventListener("click", () => B && seek(timeFrom()));
  $("whole").addEventListener("click", () => B && resetTimeline());
  // A right click lets go of the stretch picked (and, with none, of the clock).
  box.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (!B || drag) return;
    hideTip();
    if (F.from != null) {
      F.from = F.to = null;
      if (P.at != null) P.at = clamp(P.at, 0, B.span);
      openKill = -1;
      changed();
    } else if (P.at != null) {
      stopClock();
    }
  });
  // Space plays, the arrows step half a minute (five with Shift), Home goes to the start.
  window.addEventListener("keydown", (e) => {
    if (!B || $("dash").hidden || e.ctrlKey || e.altKey || e.metaKey) return;
    const on = e.target && e.target.closest ? e.target.closest("input, textarea, select") : null;
    if (on) return;
    if (e.key === " ") {
      // (A button with the focus is pressed by Space itself: that's left to it.)
      if (e.target && e.target.closest && e.target.closest("button")) return;
      e.preventDefault();
      play();
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      seek((P.at == null ? timeFrom() : P.at) + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 300 : 30));
    } else if (e.key === "Home") {
      e.preventDefault();
      seek(timeFrom());
    }
  });
})();

// ---------------------------------------------------------------- what moves

// One frame of whatever is moving: the clock playing, the view easing, a fade running.
// It asks for the next only while something still is.
let raf = 0;
let lastFrame = 0;
let listDue = 0;
function kick() {
  if (!raf) raf = requestAnimationFrame(frame);
}
function frame(now) {
  raf = 0;
  if (!B || $("dash").hidden) {
    P.on = false;
    lastFrame = 0;
    return;
  }
  const dt = lastFrame ? Math.min(100, now - lastFrame) : 16;
  lastFrame = now;
  let more = false;
  let ended = false;
  const playing = P.on;
  if (playing) {
    P.at = Math.min(timeEnd(), P.at + (dt / 1000) * P.speed);
    if (P.at >= timeEnd()) {
      P.on = false;
      ended = true;
    }
    select();
    more = P.on;
  }
  if (V.to) more = easeView(dt) || more;
  drawMap(now);
  if (playing) {
    drawTime();
    drawScore(true);
    drawClock();
    // (The lists follow twice a second: they're many rows to write.)
    if (ended || now >= listDue) {
      listDue = now + 500;
      drawTable();
    }
    if (ended) {
      drawControls();
      drawFilters();
    }
  }
  if (more || V.ghost) kick();
  else lastFrame = 0;
}

// ---------------------------------------------------------------- the lists

function colHead(list, id, text, title) {
  const on = sorts[list] === id;
  const b = button("bt-colhead" + (on ? " on" : ""), text + (on ? " ▾" : ""), title, () => {
    sorts[list] = id;
    drawTable();
  });
  b.setAttribute("aria-pressed", String(on));
  return b;
}

// The inspect window's eye for a player (none without character lookups, or for a server
// we can't look up on).
function eyeFor(p) {
  const legion = B.raw.legions[B.legionOf[p]];
  const name = playerName(p);
  if (!setup.inspect || !known(legion.server) || name === "?") return null;
  const eye = button("bt-go", undefined, `Inspect ${name}: looks them up in the official character index`, (e) => {
    e.stopPropagation();
    invoke("open_inspect", { name, server: legion.server, hint: { class: null, level: null, gear_score: null, combat_power: null, legion: legion.name } }).catch(() => {});
  });
  eye.setAttribute("aria-label", `Inspect ${name}`);
  // (eager.js: looked up as the pointer rests on the eye, ahead of the click.)
  eye.dataset.look = name;
  eye.dataset.lookServer = String(legion.server);
  eye.append(eyeIcon());
  return eye;
}

// The legions window, on a legion (none for players of no legion, or with legion lists off).
function legionLink(l) {
  const legion = B.raw.legions[l];
  if (!setup.legions || legion.name == null || !known(legion.server)) return null;
  const go = button("bt-go", undefined, `${legion.name} in the legions window: its members`, (e) => {
    e.stopPropagation();
    invoke("open_legions", { server: legion.server, legion: legion.name }).catch(() => {});
  });
  go.setAttribute("aria-label", `${legion.name} in the legions window`);
  go.append(peopleIcon());
  return go;
}

const blank = () => {
  const b = button("bt-go");
  b.disabled = true;
  b.tabIndex = -1;
  return b;
};
const num = (text, title, extra) => {
  const n = el("span", "bt-num" + (extra ? ` ${extra}` : ""), text);
  if (title) n.title = title;
  return n;
};
const line = (row, ...go) => {
  const box = el("div", "bt-line");
  box.append(row, ...go.map((g) => g || blank()));
  return box;
};
const nameCell = (mark, name, of) => {
  const cell = el("span", "bt-name");
  const who = el("span", "bt-who");
  who.append(el("span", "", name));
  if (of) who.append(el("span", "bt-of", of));
  cell.append(mark, who);
  return cell;
};
// A legion's mark: its pin's, when it's pinned to the map, else its side's.
const legionMark = (l) => (F.legions.has(l) ? pinDot(F.legions.get(l)) : dot(B.sideOf[l]));
const overWhole = (what) => `${what}, over the whole battle (kisk.app's own count: it doesn't follow what's picked)`;
// A row's wash: how much of the list's most it has, in its side's colour.
function wash(row, side, share) {
  if (side !== 0 && side !== 1) return;
  row.classList.add(`w${side}`);
  row.style.setProperty("--share", `${clamp(share * 100, 0, 100).toFixed(1)}%`);
}

function drawTable() {
  if (!B) return;
  $("side").className = `bt-lists t-${tab}`;
  $("filter").placeholder = tab === "legions" ? "filter legions" : "filter players or legions";
  $("filter").hidden = tab === "matchups";
  const draws = { legions: legionRows, players: playerRows, matchups: matchRows, kills: killRows };
  const { head, kids, count } = draws[tab]();
  // The heading scrolls with the list's width (its scrollbar or none), and stays on top.
  if (head) {
    const cols = el("div", "bt-cols");
    cols.append(...head);
    kids.unshift(cols);
  }
  $("count").textContent = count || "";
  $("table").replaceChildren(...kids);
}

// The legions in what's picked: their kills, their deaths, and the damage they did to
// those who fell. A click pins one to the map; its caret opens it to its players.
function legionRows() {
  const want = $("filter").value.trim().toLowerCase();
  const list = [];
  for (let l = 0; l < B.raw.legions.length; l++) {
    if (!agg.lp[l] && !agg.ldmg[l] && !F.legions.has(l)) continue;
    list.push({ l, name: legionName(l), players: agg.lp[l], kills: agg.lk[l], deaths: agg.ld[l], damage: agg.ldmg[l] });
  }
  const by = {
    kills: (a, b) => b.kills - a.kills || b.damage - a.damage,
    deaths: (a, b) => b.deaths - a.deaths || b.kills - a.kills,
    damage: (a, b) => b.damage - a.damage || b.kills - a.kills,
    name: (a, b) => a.name.localeCompare(b.name),
  }[sorts.legions];
  // Ranked among them all, so a filter doesn't make everyone first.
  list.sort(by).forEach((r, i) => (r.rank = i + 1));
  const column = sorts.legions === "name" ? "kills" : sorts.legions;
  const most = Math.max(1, ...list.map((r) => r[column]));
  const shown = list.filter((r) => !want || r.name.toLowerCase().includes(want));
  const head = [
    el("span", "bt-rank", "#"),
    colHead("legions", "name", "legion", "Sort by name"),
    colHead("legions", "kills", "kills", "Sort by kills"),
    colHead("legions", "deaths", "deaths", "Sort by deaths"),
    colHead("legions", "damage", "damage", "Sort by the damage it did to those who fell"),
  ];
  const kids = [];
  for (const r of shown.slice(0, MOST_ROWS)) {
    const on = F.legions.has(r.l);
    const open = opened.has(r.l);
    const row = button("bt-row" + (on ? " on" : ""), undefined, `${r.name} · ${plural(r.players, "player")} · ${on ? "click to unpin it from the map" : "click to pin it to the map: only the pinned legions' kills and deaths show (pin as many as you like)"}`, () => togglePin(r.l));
    row.setAttribute("aria-pressed", String(on));
    wash(row, B.sideOf[r.l], r[column] / most);
    row.append(el("span", "bt-rank", String(r.rank)), nameCell(legionMark(r.l), r.name), num(whole(r.kills)), num(whole(r.deaths)), num(fmt(r.damage), `${whole(r.damage)} damage to those who fell`));
    const caret = button("bt-go" + (open ? " open" : ""), undefined, open ? "Close its players" : `Its ${plural(r.players, "player")}`, () => {
      if (open) opened.delete(r.l);
      else opened.add(r.l);
      drawTable();
    });
    caret.setAttribute("aria-expanded", String(open));
    caret.append(caretIcon());
    kids.push(line(row, caret, legionLink(r.l)));
    if (open) kids.push(memberRows(r.l));
  }
  if (!shown.length) kids.push(el("p", "empty", want ? `no legion matching “${want}”` : "no legion in what's picked"));
  if (shown.length > MOST_ROWS) kids.push(el("p", "note", `${whole(shown.length - MOST_ROWS)} more: filter to find one`));
  if (!F.legions.size && shown.length) kids.push(el("p", "note", "click a legion to pin it to the map"));
  return { head, kids, count: `${plural(shown.length, "legion")}${filtered() ? " in what's picked" : ""}` };
}

// A legion's own players, under its row.
function memberRows(l) {
  const box = el("div", "bt-members");
  const mine = [];
  for (let p = 0; p < B.raw.players.length; p++) if (B.legionOf[p] === l && (agg.everyone || agg.pk[p] || agg.pd[p])) mine.push(p);
  mine.sort((a, b) => agg.pk[b] - agg.pk[a] || (B.raw.players[b].damage || 0) - (B.raw.players[a].damage || 0));
  const head = el("div", "bt-row head");
  head.append(el("span", "", "its players"), num("kills"), num("deaths"), num("assists", overWhole("Assists")), num("damage", overWhole("Damage to those who fell")));
  box.append(line(head, null));
  for (const p of mine.slice(0, 60)) box.append(playerLine(p, false));
  if (mine.length > 60) box.append(el("p", "note", `${whole(mine.length - 60)} more in [players]`));
  if (!mine.length) box.append(el("p", "note", "none of its players killed or died in what's picked"));
  return box;
}

// A player's row: their kills and deaths in what's picked, their assists and damage over
// the whole battle, and the eye.
function playerLine(p, withLegion, rank, share) {
  const raw = B.raw.players[p];
  const on = F.focus && F.focus.kind === "player" && F.focus.player === p;
  const row = button("bt-row" + (on ? " on" : ""), undefined, on ? "Let it go" : `${raw.name}: only their kills and deaths`, () => focusOn({ kind: "player", player: p }));
  if (rank != null) row.append(el("span", "bt-rank", String(rank)));
  if (share != null) wash(row, B.sideOf[B.legionOf[p]], share);
  const dim = filtered() ? "bt-whole" : "";
  row.append(
    nameCell(dot(B.sideOf[B.legionOf[p]]), raw.name, withLegion ? legionName(B.legionOf[p]) : ""),
    num(whole(agg.pk[p])),
    num(whole(agg.pd[p])),
    num(raw.assists == null ? "–" : whole(raw.assists), overWhole("Assists"), dim),
    num(raw.damage == null ? "–" : fmt(raw.damage), raw.damage == null ? "" : overWhole(`${whole(raw.damage)} damage to those who fell`), dim),
  );
  return line(row, eyeFor(p));
}

function playerRows() {
  const want = $("filter").value.trim().toLowerCase();
  const list = [];
  for (let p = 0; p < B.raw.players.length; p++) {
    if (!agg.everyone && !agg.pk[p] && !agg.pd[p]) continue;
    const raw = B.raw.players[p];
    list.push({ p, name: raw.name, kills: agg.pk[p], deaths: agg.pd[p], assists: raw.assists || 0, damage: raw.damage || 0 });
  }
  const by = {
    kills: (a, b) => b.kills - a.kills || b.damage - a.damage,
    deaths: (a, b) => b.deaths - a.deaths || b.kills - a.kills,
    assists: (a, b) => b.assists - a.assists || b.kills - a.kills,
    damage: (a, b) => b.damage - a.damage || b.kills - a.kills,
    name: (a, b) => a.name.localeCompare(b.name),
  }[sorts.players];
  list.sort(by).forEach((r, i) => (r.rank = i + 1));
  const column = sorts.players === "name" ? "kills" : sorts.players;
  const most = Math.max(1, ...list.map((r) => r[column]));
  const shown = list.filter((r) => !want || r.name.toLowerCase().includes(want) || legionName(B.legionOf[r.p]).toLowerCase().includes(want));
  const head = [
    el("span", "bt-rank", "#"),
    colHead("players", "name", "player", "Sort by name"),
    colHead("players", "kills", "kills", "Sort by kills"),
    colHead("players", "deaths", "deaths", "Sort by deaths"),
    colHead("players", "assists", "assists", "Sort by assists (over the whole battle)"),
    colHead("players", "damage", "damage", "Sort by damage to those who fell (over the whole battle)"),
  ];
  const kids = shown.slice(0, MOST_ROWS).map((r) => playerLine(r.p, true, r.rank, r[column] / most));
  if (!shown.length) kids.push(el("p", "empty", want ? `nobody matching “${want}”` : "nobody in what's picked"));
  if (shown.length > MOST_ROWS) kids.push(el("p", "note", `${whole(shown.length - MOST_ROWS)} more: filter to find someone`));
  const notes = [];
  if (!B.raw.people) notes.push("kisk.app's list of this battle's people couldn't be read: no assists or damage");
  else if (filtered()) notes.push("assists and damage are for the whole battle");
  if (!setup.inspect) notes.push("character lookups are off (settings → general), so no eye");
  if (notes.length) kids.push(el("p", "note", notes.join(" · ")));
  return { head, kids, count: `${plural(shown.length, "player")}${filtered() ? " in what's picked" : ""}` };
}

// Who beat whom: the busiest legions of the first side down, of the second across. In
// each square, which of the two killed more of the other.
function matchRows() {
  const MOST = 10;
  // (A pair picked here doesn't narrow this: the others stay, to pick another.)
  let deaths = sel.all;
  if (F.focus && F.focus.kind === "pair") {
    deaths = [];
    for (let i = 0; i < B.n; i++) {
      if (F.side >= 0 && B.scored[i] !== F.side) continue;
      if (inStretch(i) && inSpot(i)) deaths.push(i);
    }
  }
  const pairs = new Map();
  const busy = new Int32Array(B.raw.legions.length);
  for (const i of deaths) {
    if (B.killer[i] < 0) continue;
    const kl = B.legionOf[B.killer[i]];
    const vl = B.legionOf[B.victim[i]];
    busy[kl]++;
    busy[vl]++;
    pairs.set(kl * 65536 + vl, (pairs.get(kl * 65536 + vl) || 0) + 1);
  }
  const top = (side) => {
    const list = [];
    for (let l = 0; l < busy.length; l++) if (B.sideOf[l] === side && busy[l] > 0) list.push(l);
    return list.sort((a, b) => busy[b] - busy[a]).slice(0, MOST);
  };
  const down = top(0);
  const across = top(1);
  if (!down.length || !across.length) return { head: null, kids: [el("p", "empty", "nobody of one side killed anybody of the other in what's picked")], count: "" };
  const grid = el("div", "bt-matrix");
  grid.style.gridTemplateColumns = `max-content repeat(${across.length}, minmax(1.7em, 1fr))`;
  const corner = el("span", "bt-mx-corner");
  corner.append(dot(0), ` ${sideName(0)} ↓`, el("br"), dot(1), ` ${sideName(1)} →`);
  grid.append(corner);
  const pinTip = (l) => `${legionName(l)}: ${F.legions.has(l) ? "unpin it from the map" : "pin it to the map"}`;
  for (const b of across) {
    const head = button("bt-mx-col" + (F.legions.has(b) ? " on" : ""), undefined, pinTip(b), () => togglePin(b));
    head.append(el("span", "", legionName(b)));
    grid.append(head);
  }
  for (const a of down) {
    grid.append(button("bt-mx-row" + (F.legions.has(a) ? " on" : ""), legionName(a), pinTip(a), () => togglePin(a)));
    for (const b of across) {
      const ours = pairs.get(a * 65536 + b) || 0;
      const theirs = pairs.get(b * 65536 + a) || 0;
      const on = F.focus && F.focus.kind === "pair" && sameFocus(F.focus, { kind: "pair", a, b });
      const cell = button("bt-mx-cell" + (ours + theirs ? "" : " none") + (on ? " on" : ""), ours + theirs ? `${ours}:${theirs}` : "");
      if (ours + theirs) {
        const step = wonStep({ a: ours, b: theirs });
        cell.style.background = `color-mix(in srgb, var(--bt-d${step + 1}) ${Math.round(wonSure(ours + theirs) * 100)}%, transparent)`;
        // (White numbers on a square in a side's full colour, the text's own on the paler.)
        if ((step === 0 || step === 4) && ours + theirs >= 4) cell.classList.add("strong");
        cell.title = `${legionName(a)} killed ${whole(ours)} of ${legionName(b)} · ${legionName(b)} killed ${whole(theirs)} of ${legionName(a)}${on ? " · click to let it go" : " · click for only these"}`;
        cell.addEventListener("click", () => focusOn({ kind: "pair", a, b }));
      } else {
        cell.disabled = true;
      }
      grid.append(cell);
    }
  }
  const kids = [grid];
  const legend = el("div", "bt-legend");
  legend.append(key(swatch(ink ? ink.won[0] : ""), `${sideOfs(0)} legion killed more`), key(swatch(ink ? ink.won[2] : ""), "even"), key(swatch(ink ? ink.won[4] : ""), `${sideOfs(1)} legion killed more`));
  kids.push(legend, el("p", "note", `each square: the kills of the legion at its left on the one above it, then the other way round · the ${MOST} busiest legions a side${filtered() ? " in what's picked" : ""} · fainter under 4 deaths · a name pins its legion to the map`));
  return { head: null, kids, count: "" };
}

// The kills themselves: when, who killed whom. A row opens to the damage that did it, by
// legion, and the eyes for the two of them.
function killRows() {
  const want = $("filter").value.trim().toLowerCase();
  const match = (p) => p >= 0 && (playerName(p).toLowerCase().includes(want) || legionName(B.legionOf[p]).toLowerCase().includes(want));
  let list = want ? sel.all.filter((i) => match(B.killer[i]) || match(B.victim[i])) : sel.all;
  if (latestFirst) list = [...list].reverse();
  const order = button("bt-colhead on", latestFirst ? "latest first ▾" : "earliest first ▾", "Turn the order round", () => {
    latestFirst = !latestFirst;
    drawTable();
  });
  const kids = [];
  const drawn = list.slice(0, MOST_ROWS);
  // (The kill that's open is drawn wherever it comes in a list longer than that.)
  if (openKill >= 0 && !drawn.includes(openKill) && list.includes(openKill)) drawn.unshift(openKill);
  for (const i of drawn) {
    const k = B.killer[i];
    const v = B.victim[i];
    const on = i === openKill;
    const row = button("bt-row" + (on ? " on" : ""), undefined, on ? "Close" : `${hms(B.start + B.at[i] * 1000)} · the damage that did it, and where`, () => {
      openKill = on ? -1 : i;
      drawTable();
      drawOver();
    });
    row.setAttribute("aria-expanded", String(on));
    row.dataset.kill = String(i);
    row.append(
      el("span", "bt-kill-time", hmsBare(B.start + B.at[i] * 1000)),
      k >= 0 ? nameCell(dot(B.scored[i]), playerName(k), legionName(B.legionOf[k])) : nameCell(dot(-1), "someone", ""),
      el("span", "bt-arrow", "killed"),
      nameCell(dot(B.fell[i]), playerName(v), legionName(B.legionOf[v])),
    );
    kids.push(row);
    if (on) kids.push(killMore(i));
  }
  if (!list.length) kids.push(el("p", "empty", want ? `no kill matching “${want}”` : P.at != null ? "no kills yet" : "no kills in what's picked"));
  if (list.length > MOST_ROWS) kids.push(el("p", "note", `the ${latestFirst ? "latest" : "earliest"} ${MOST_ROWS} of ${whole(list.length)}: pick a square of the map, a stretch of the battle, a legion or a player for fewer`));
  return { head: [order], kids, count: plural(list.length, "kill") };
}

function killMore(i) {
  const box = el("div", "bt-kill-more");
  const who = el("div", "bt-kill-who");
  for (const p of [B.killer[i], B.victim[i]]) {
    if (p < 0) continue;
    const one = el("span");
    one.append(button("lg-crumb", `[${playerName(p)}]`, `${playerName(p)}: only their kills and deaths`, () => focusOn({ kind: "player", player: p })));
    const eye = eyeFor(p);
    if (eye) one.append(eye);
    who.append(one);
  }
  box.append(who);
  // The damage that killed them, by legion, the most first.
  const hurt = [];
  for (let j = 0, h = B.hurtAt[i]; j < B.hurt[h]; j++) hurt.push([B.hurt[h + 1 + 2 * j], B.hurt[h + 2 + 2 * j]]);
  hurt.sort((a, b) => b[1] - a[1]);
  const most = hurt.length ? hurt[0][1] : 0;
  for (const [l, amount] of hurt.slice(0, 6)) {
    const row = el("div", "bt-hurt");
    const bar = el("span", `bt-hurt-bar${B.sideOf[l] >= 0 ? ` s${B.sideOf[l]}` : ""}`);
    bar.style.width = `${most ? Math.max(2, (amount / most) * 100) : 0}%`;
    const track = el("span");
    track.append(bar);
    row.append(nameCell(dot(B.sideOf[l]), legionName(l)), track, el("span", "bt-hurt-num", whole(amount)));
    box.append(row);
  }
  const s = B.seenAt[i];
  const facts = [hurt.length ? `the damage that killed them, by legion${hurt.length > 6 ? ` (the 6 that did most of ${hurt.length})` : ""}` : "kisk.app has no damage for this one", `seen by ${plural(B.seen[s], "addon")}`];
  const note = el("p", "note", facts.join(" · ") + " · ");
  note.append(
    button("", "[on the map]", "Bring the map to where they fell", () => {
      V.auto = false;
      easeTo({ cx: B.x[i], cy: B.y[i], scale: Math.max(V.scale, 2.2) });
    }),
  );
  box.append(note);
  return box;
}

// Opens a kill in the kills (from a mark on the map).
function showKill(i) {
  openKill = i;
  if (tab !== "kills") {
    tab = "kills";
    store("battles-tab", tab);
    drawTabs();
  }
  $("filter").value = "";
  drawTable();
  drawOver();
  const row = $("table").querySelector(`[data-kill="${i}"]`);
  if (row) row.scrollIntoView({ block: "center" });
}

// ---------------------------------------------------------------- wiring

$("filter").addEventListener("input", () => drawTable());
// The kill the pointer is on, ringed on the map.
$("table").addEventListener("pointerover", (e) => {
  const row = e.target.closest ? e.target.closest("[data-kill]") : null;
  const i = row ? Number(row.dataset.kill) : -1;
  if (i === pinned) return;
  pinned = i;
  drawOver();
});
$("table").addEventListener("pointerleave", () => {
  if (pinned < 0) return;
  pinned = -1;
  drawOver();
});
$("again").addEventListener("click", () => {
  if (current) showBattle(current.row, true);
  else if (server) showList(server, true);
});
$("site").addEventListener("click", () => {
  if (!server) return;
  invoke("open_kisk_battle", { server, date: current ? current.date : null, key: current ? current.key : null }).catch(() => {});
});
// The pictures follow their boxes.
new ResizeObserver(() => {
  if (!B || $("dash").hidden) return;
  const r = $("map").getBoundingClientRect();
  if (Math.round(r.width) === V.w && Math.round(r.height) === V.h) return;
  V.bins = null;
  V.ghost = null;
  if (V.auto && !V.fit) {
    // (Still following what's shown: it stays all in view as the map's box changes.)
    const { w, h } = fit($("map-base"));
    V.w = w;
    V.h = h;
    const to = fitTarget();
    V.to = null;
    V.cx = to.cx;
    V.cy = to.cy;
    V.scale = to.scale;
  }
  drawMap();
}).observe($("map"));
new ResizeObserver(() => drawTime()).observe($("time"));

tauri.event.listen("battles-changed", () => load(false));
tauri.event.listen("battles-shown", () => again());
// The eye goes with character lookups, the way to the legions window with legion lists.
tauri.event.listen("inspect-changed", () => again());
tauri.event.listen("legions-changed", () => again());
// The appearance was applied or changed (theme.js sets it on the page's root): the
// pictures take its colours.
new MutationObserver(() => {
  tone();
  ink = null;
  legendKey = "";
  if (B && !$("dash").hidden) {
    drawMap();
    drawTime();
    drawTable();
  }
}).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-theme"] });
tone();
// Your server may have become known since the window was last up.
window.addEventListener("focus", () => again());
// Closed (its button, Esc, or the launcher's): what it held is let go.
$("close").addEventListener("click", rest);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") rest();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) rest();
  else if (B && !$("dash").hidden) drawMap();
});

async function again() {
  const s = await invoke("battles_setup").catch(() => null);
  if (!s) return;
  const was = setup;
  setup = s;
  // The window's first time up: its first list.
  if (!started && s.enabled && s.showing) return load(true);
  if (was && was.enabled !== s.enabled) return load(false);
  if (was && (was.inspect !== s.inspect || was.legions !== s.legions) && B && !$("dash").hidden) drawTable();
  // (Up again on a battle: its map's picture was let go when the window closed.)
  if (B && !$("dash").hidden && !pic) drawMap();
  if (!was || was.your_server !== s.your_server) drawCrumbs();
}

load(true);
