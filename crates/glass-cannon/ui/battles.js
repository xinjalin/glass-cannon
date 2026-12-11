// The battles window: a server's battles as kisk.app lists them, and one battle laid out
// to look into.
//
// It opens on your character's server (as the meter last saw it), else on the server last
// shown here, else asks for one. A battle's row opens it: its score, a map of where its
// deaths fell, kills a minute, and beside them its legions, its players, who beat whom
// and the kills themselves.
//
// Everything picked narrows everything else, and each picture leaves out its own pick so
// it can be changed: a square of the map (a click), a stretch of the battle (a drag
// across the kills a minute), whose kills (the tabs over the map), and a legion, a player
// or a pair of legions (a click on their row or square). The map shows the deaths whatever
// square is picked; the kills a minute show them whatever stretch is.
//
// The numbers are counted here from the battle's deaths as kisk.app gives them (who
// killed whom, where, when, and the damage that did it by legion), so they follow what's
// picked. A player's own damage and assists come from kisk's list of the battle's people,
// for the whole battle only.
//
// The pages are asked for here and read by the app (battles.rs): one for a server's
// battles, two requests for a battle, each only when this window shows it, and kept for
// 15 minutes. ↻ asks again. A single kill's own page is never read.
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
// battle's start. spot: a square of the map, in metres. focus: a legion, a player or a
// pair of legions.
const F = { side: -1, from: null, to: null, spot: null, focus: null };
// The deaths that pass: all of what's picked, all but the square (the map's), all but
// the stretch (the kills a minute's); and what they add up to.
let sel = { all: [], map: [], time: [] };
let agg = null;

const TABS = ["legions", "players", "matchups", "kills"];
const TAB_NAMES = { legions: "legions", players: "players", matchups: "who beat whom", kills: "kills" };
const MODES = ["deaths", "won", "each"];
const MODE_NAMES = { deaths: "deaths", won: "who won here", each: "each death" };
const MODE_TIPS = {
  deaths: "How many fell in each square: brighter, more",
  won: "Which side scored more of the kills in each square",
  each: "Every death as a dot, in the colour of the side that scored it",
};
let tab = TABS.includes(stored("battles-tab")) ? stored("battles-tab") : "legions";
let mode = MODES.includes(stored("battles-map")) ? stored("battles-map") : "deaths";
let fog = false;
const sorts = { legions: "kills", players: "kills" };
let latestFirst = true;
// The kill whose row is open, and the one the pointer is on (ringed on the map).
let openKill = -1;
let pinned = -1;
// The most rows a list draws: the rest are a filter away.
const MOST_ROWS = 250;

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
// (So do 8 and 18, were a square ever that size.)
const dot = (side) => el("i", `bt-dot${side === 0 || side === 1 ? ` s${side}` : ""}`);
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const hms = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const dayOf = (ms) => new Date(ms).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });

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
// The inspect window's eye, and the legions window's two people (as on the launcher).
const eyeIcon = () => icon("M1.5 8c1.6-2.8 3.8-4.2 6.5-4.2s4.9 1.4 6.5 4.2c-1.6 2.8-3.8 4.2-6.5 4.2S3.1 10.8 1.5 8z", true);
const peopleIcon = () => icon("M5.6 7.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM1.5 13c0-2.2 1.8-3.8 4.1-3.8S9.7 10.8 9.7 13M10.8 7.2a1.9 1.9 0 1 0 0-3.8M11.6 9.4c1.7.3 2.9 1.7 2.9 3.6");

// ---------------------------------------------------------------- asking

async function load(first) {
  setup = await invoke("battles_setup").catch(() => null);
  if (!setup) return;
  if (!setup.enabled) {
    asked++;
    busy = false;
    rows = current = B = null;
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
    openKill = pinned = -1;
    $("filter").value = "";
    select();
    V.fit = true;
  }
  draw();
}

// Back to the server's battles, as last read.
function backToList() {
  asked++;
  busy = false;
  failed = "";
  current = B = null;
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
const filtered = () => F.side >= 0 || F.from != null || !!F.spot || !!F.focus;

function inStretch(i) {
  return F.from == null || (B.at[i] >= F.from && B.at[i] <= F.to);
}
function inSpot(i) {
  const s = F.spot;
  return !s || (B.x[i] >= s.x && B.x[i] < s.x + s.size && B.y[i] >= s.y && B.y[i] < s.y + s.size);
}
// Whose kills, and the legion, player or pair looked at.
function inFocus(i) {
  if (F.side >= 0 && B.scored[i] !== F.side) return false;
  const f = F.focus;
  if (!f) return true;
  const k = B.killer[i];
  const v = B.victim[i];
  if (f.kind === "player") return k === f.player || v === f.player;
  const kl = k >= 0 ? B.legionOf[k] : -1;
  const vl = B.legionOf[v];
  if (f.kind === "legion") return kl === f.legion || vl === f.legion;
  return (kl === f.a && vl === f.b) || (kl === f.b && vl === f.a);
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
  const P = B.raw.players.length;
  const a = { lk: new Int32Array(L), ld: new Int32Array(L), ldmg: new Float64Array(L), lp: new Int32Array(L), pk: new Int32Array(P), pd: new Int32Array(P), kills: [0, 0], players: 0, legions: 0, peak: null };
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
  for (let p = 0; p < P; p++) {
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

// Something picked changed: everything is counted and drawn again. `live` (a stretch
// being dragged out): only the pictures, the lists when it's let go.
function refresh(live) {
  if (!B) return;
  select();
  drawMap();
  drawTime();
  if (live) return;
  drawScore();
  drawFilters();
  drawTable();
}

function sameFocus(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "player") return a.player === b.player;
  if (a.kind === "legion") return a.legion === b.legion;
  return (a.a === b.a && a.b === b.b) || (a.a === b.b && a.b === b.a);
}
// Looks at a legion, a player or a pair; again, lets it go.
function focusOn(f) {
  F.focus = sameFocus(F.focus, f) ? null : f;
  openKill = -1;
  $("table-view").scrollTop = 0;
  refresh();
}

// ---------------------------------------------------------------- drawing: the frame

function say(text) {
  const empty = $("empty");
  empty.hidden = !text;
  empty.textContent = text || "";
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
  if (!B) return say(busy ? "asking kisk.app for the battle…" : "");
  say("");
  $("dash").hidden = false;
  drawBattle();
}

function drawCredit() {
  const reported = B ? ` (${plural(B.raw.addons.length, "addon")} reported this battle)` : "";
  $("credit").textContent = `from kisk.app: what its users' addons saw and sent in${reported}, so not every kill · read from its pages when this window shows a list or a battle`;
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
      part.style.flex = String(n);
      part.hidden = !n;
      bar.append(part);
    }
  }
  return bar;
}

function drawList() {
  const list = $("battles");
  if (failed && !rows) return say(`${failed} · ↻ asks again`);
  if (!rows) return say(busy ? "asking kisk.app for the battles…" : "");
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
  drawModes();
  drawTabs();
  drawScore();
  drawFilters();
  drawMap();
  drawTime();
  drawTable();
}

// The battle's score, for what's picked.
function drawScore() {
  const b = B.raw;
  const box = $("score");
  const title = el("div", "bt-title");
  // When it ran: from the clock its deaths are counted from (kisk names a siege by its
  // hour, and counts it from the hour before), for as long as kisk says it lasted.
  const at = b.start_ms || Date.parse(b.at);
  const when = !Number.isFinite(at) ? "" : b.minutes ? `${dayOf(at)}, ${hm(at)} – ${hm(at + b.minutes * 60000)}` : `${dayOf(at)}, ${hm(at)}`;
  const facts = [when, b.minutes ? `${whole(b.minutes)} min` : "", b.place].filter(Boolean);
  title.append(el("h1", "", b.kind || "Battle"), el("span", "note", facts.join(" · ")));

  const duel = el("div", "bt-duel");
  const left = el("span", "bt-side");
  left.append(dot(0), el("span", "", sideName(0)), el("b", "", whole(agg.kills[0])), el("span", "note", "kills"));
  const right = el("span", "bt-side");
  right.append(el("span", "note", "kills"), el("b", "", whole(agg.kills[1])), el("span", "", sideName(1)), dot(1));
  duel.append(left, splitBar(agg.kills[0], agg.kills[1]), right);
  duel.title = `${sideOfs(0)} kills ${whole(agg.kills[0])} · ${sideOfs(1)} kills ${whole(agg.kills[1])}${filtered() ? " · in what's picked" : ""}`;

  const tiles = el("div", "bt-tiles");
  const tile = (value, label, tip) => {
    const t = el("span", "bt-tile");
    t.append(el("b", "", value), el("span", "", label));
    if (tip) t.title = tip;
    return t;
  };
  tiles.append(
    tile(filtered() ? `${whole(sel.all.length)} of ${whole(B.n)}` : whole(B.n), "killmails", "The deaths kisk.app has for this battle: the ones its users' addons saw"),
    tile(whole(agg.players), "players", agg.everyone ? "Everyone kisk.app lists in the battle: who killed, died, assisted or dealt damage" : "Who killed or died in what's picked"),
    tile(whole(agg.legions), "legions", "Their legions"),
  );
  if (agg.peak) tiles.append(tile(`${hm(B.start + agg.peak.at * 60000)}`, `busiest minute (${plural(agg.peak.count, "kill")})`, "The minute with the most deaths"));
  tiles.append(tile(whole(b.addons.length), b.addons.length === 1 ? "addon reported" : "addons reported", "How many kisk.app users' addons sent this battle in: what they didn't see isn't here. [addons' view] on the map shows where they were"));
  box.replaceChildren(title, duel, tiles);
}

function drawFilters() {
  const box = $("filters");
  const sides = el("nav", "tabs");
  sides.setAttribute("role", "tablist");
  sides.setAttribute("aria-label", "Whose kills");
  for (const [side, text] of [[-1, "[all kills]"], [0, `[${sideOfs(0)} kills]`], [1, `[${sideOfs(1)} kills]`]]) {
    const b = button("", text, side < 0 ? "Every kill" : `Only the kills ${sideName(side)} scored`, () => {
      if (F.side === side) return;
      F.side = side;
      refresh();
    });
    b.setAttribute("aria-selected", String(F.side === side));
    if (side >= 0) b.prepend(dot(side), " ");
    sides.append(b);
  }
  const kids = [sides];
  const chip = (text, title, drop) => {
    const c = el("span", "bt-chip");
    c.title = title;
    c.append(el("span", "", text), button("", "×", "Let it go", drop));
    return c;
  };
  if (F.from != null) {
    kids.push(
      chip(`${hm(B.start + F.from * 1000)} – ${hm(B.start + (F.to + 1) * 1000)}`, "The stretch of the battle picked on the kills a minute", () => {
        F.from = F.to = null;
        refresh();
      }),
    );
  }
  if (F.spot) {
    kids.push(
      chip(`${square(F.spot.size)} of the map: ${plural(sel.all.length, "kill")}`, "The square picked on the map", () => {
        F.spot = null;
        refresh();
      }),
    );
  }
  const f = F.focus;
  if (f) {
    const text = f.kind === "player" ? `${playerName(f.player)}: ${plural(agg.pk[f.player], "kill")}, ${plural(agg.pd[f.player], "death")}` : f.kind === "legion" ? `${legionName(f.legion)}: ${plural(agg.lk[f.legion], "kill")}, ${plural(agg.ld[f.legion], "death")}` : `${legionName(f.a)} against ${legionName(f.b)}: ${plural(sel.all.length, "kill")}`;
    kids.push(
      chip(text, "Only the kills they scored or fell to", () => {
        F.focus = null;
        refresh();
      }),
    );
  }
  if (filtered()) {
    kids.push(
      button("", "[the whole battle]", "Let go of everything picked", () => {
        F.side = -1;
        F.from = F.to = F.spot = F.focus = null;
        openKill = -1;
        refresh();
      }),
    );
  } else {
    kids.push(el("span", "note", "click a square of the map, drag across the kills a minute, or click a legion or a player: each narrows the rest"));
  }
  box.replaceChildren(...kids);
}

function drawModes() {
  const box = $("map-modes");
  box.replaceChildren();
  for (const m of MODES) {
    const b = button("", `[${MODE_NAMES[m]}]`, MODE_TIPS[m], () => {
      if (mode === m) return;
      mode = m;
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
}

// The charts' colours, as the stylesheet resolves them for the theme.
let ink = null;
function colours() {
  tone();
  const probe = el("span");
  probe.hidden = true;
  document.body.append(probe);
  const read = (v) => {
    probe.style.color = `var(${v})`;
    return getComputedStyle(probe).color;
  };
  const body = getComputedStyle(document.body);
  ink = {
    side: [read("--bt-a"), read("--bt-b")],
    heat: [1, 2, 3, 4, 5, 6].map((k) => read(`--bt-h${k}`)),
    won: [1, 2, 3, 4, 5].map((k) => read(`--bt-d${k}`)),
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

// ---------------------------------------------------------------- the map

// The view: the metre at the middle, how many pixels a metre is, and the squares the
// deaths are counted into at that zoom.
const V = { cx: 0, cy: 0, scale: 1, cell: 20, bins: null, max: 0, breaks: [], fit: true, hover: null, w: 1, h: 1 };
const CELLS = [5, 10, 15, 20, 30, 40, 60, 80, 120, 160, 240, 320, 480, 640];
// The smallest a square is drawn, in pixels: the squares are as fine as that allows.
const LEAST_SQUARE = 8;
const MOST_ZOOM = 10;

const sx = (x) => (x - V.cx) * V.scale + V.w / 2;
const sy = (y) => (y - V.cy) * V.scale + V.h / 2;
const wx = (px) => (px - V.w / 2) / V.scale + V.cx;
const wy = (py) => (py - V.h / 2) / V.scale + V.cy;
const leastZoom = () => {
  const f = B.raw.frame;
  return Math.min(V.w / (f[2] - f[0]), V.h / (f[3] - f[1])) * 0.7;
};

// All of what's shown, with room round it; the whole map when nothing fell.
function fitView() {
  const f = B.raw.frame;
  let box = [f[0], f[1], f[2], f[3]];
  if (sel.map.length) {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const i of sel.map) {
      box[0] = Math.min(box[0], B.x[i]);
      box[1] = Math.min(box[1], B.y[i]);
      box[2] = Math.max(box[2], B.x[i]);
      box[3] = Math.max(box[3], B.y[i]);
    }
    const room = Math.max(60, 0.08 * Math.max(box[2] - box[0], box[3] - box[1]));
    box = [box[0] - room, box[1] - room, box[2] + room, box[3] + room];
  }
  V.cx = (box[0] + box[2]) / 2;
  V.cy = (box[1] + box[3]) / 2;
  V.scale = Math.max(leastZoom(), Math.min(MOST_ZOOM, V.w / (box[2] - box[0]), V.h / (box[3] - box[1])));
  V.bins = null;
}

function zoomBy(factor, px, py) {
  const before = [wx(px), wy(py)];
  V.scale = Math.max(leastZoom(), Math.min(MOST_ZOOM, V.scale * factor));
  // What was under the pointer stays under it.
  V.cx += before[0] - wx(px);
  V.cy += before[1] - wy(py);
  V.bins = null;
  V.hover = null;
  hideTip();
  drawMap();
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
  V.max = max;
  V.breaks = breaksFor(max);
}

function drawMap() {
  if (!B || $("dash").hidden) return;
  if (!ink) colours();
  const { g, w, h } = fit($("map-base"));
  V.w = w;
  V.h = h;
  if (V.fit && w > 2 && h > 2) {
    fitView();
    V.fit = false;
  }
  if (!V.bins) countSquares();
  const b = B.raw;

  // The ground: a blot for each spot of it, run together.
  if (b.land.length) {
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

  // Where no reporting addon was within 50 m (in the stretch picked): shaded.
  if (fog && b.stood.length) {
    const shade = document.createElement("canvas");
    shade.width = $("map-base").width;
    shade.height = $("map-base").height;
    const s = shade.getContext("2d");
    s.setTransform(g.getTransform());
    s.fillStyle = ink.fog;
    s.fillRect(0, 0, w, h);
    s.globalCompositeOperation = "destination-out";
    s.fillStyle = "#000";
    const r = 50 * V.scale;
    const first = F.from == null ? 0 : Math.floor(F.from / b.step);
    const last = F.from == null ? Infinity : Math.floor(F.to / b.step);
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

  if (mode === "each") {
    // Every death: a dot in the colour of the side that scored it, ringed so two that
    // touch stay two.
    const r = Math.max(2.2, Math.min(4, V.scale * 1.6));
    for (const pass of [0, 1]) {
      for (const i of sel.map) {
        const x = sx(B.x[i]);
        const y = sy(B.y[i]);
        if (x < -r || y < -r || x > w + r || y > h + r) continue;
        g.beginPath();
        g.arc(x, y, pass ? r : r + 1, 0, 2 * Math.PI);
        g.fillStyle = pass ? (B.scored[i] >= 0 ? ink.side[B.scored[i]] : ink.faint) : ink.surface;
        g.fill();
      }
    }
  } else {
    // The squares, a hair apart.
    const px = V.cell * V.scale;
    const gap = px >= 9 ? 1.5 : 0.75;
    const round = Math.min(3, px / 5);
    for (const sq of V.bins.values()) {
      const x = sx(sq.ix * V.cell);
      const y = sy(sq.iy * V.cell);
      if (x < -px || y < -px || x > w || y > h) continue;
      g.globalAlpha = mode === "won" ? wonSure(sq.n) : 1;
      g.fillStyle = mode === "won" ? ink.won[wonStep(sq)] : ink.heat[stepOf(sq.n)];
      g.beginPath();
      g.roundRect(x + gap / 2, y + gap / 2, px - gap, px - gap, round);
      g.fill();
    }
    g.globalAlpha = 1;
  }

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
    g.fillStyle = ink.muted;
    g.fillText(m.name, left ? x - 9 : x + 9, y);
  }

  // How far is how far.
  const metres = [5, 10, 20, 50, 100, 200, 500, 1000, 2000].filter((m) => m * V.scale <= 130).pop() || 5;
  const len = metres * V.scale;
  g.strokeStyle = ink.muted;
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(10.5, h - 16);
  g.lineTo(10.5, h - 10.5);
  g.lineTo(10.5 + len, h - 10.5);
  g.lineTo(10.5 + len, h - 16);
  g.stroke();
  g.textAlign = "left";
  g.textBaseline = "bottom";
  g.strokeStyle = ink.surface;
  g.lineWidth = 3.5;
  g.strokeText(`${metres} m`, 16, h - 13);
  g.fillStyle = ink.muted;
  g.fillText(`${metres} m`, 16, h - 13);

  if (!sel.map.length) {
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = ink.muted;
    g.fillText("nobody fell in what's picked", w / 2, h / 2);
  }
  drawOver();
  drawMapLegend();
}

// Over the map: the square picked, the square the pointer is on, and the kill a row is on.
function drawOver() {
  if (!B || !ink) return;
  const { g } = fit($("map-over"));
  const px = V.cell * V.scale;
  if (F.spot) {
    const size = F.spot.size * V.scale;
    g.strokeStyle = ink.text;
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(sx(F.spot.x), sy(F.spot.y), size, size, 3);
    g.stroke();
  }
  if (V.hover && mode !== "each") {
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
    g.fillStyle = B.scored[ring] >= 0 ? ink.side[B.scored[ring]] : ink.faint;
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

function drawMapLegend() {
  const box = $("map-legend");
  const kids = [];
  if (mode === "deaths") {
    const steps = el("span", "bt-steps");
    let from = 1;
    for (const [k, to] of V.breaks.entries()) {
      steps.append(key(swatch(ink.heat[stepOf(to)]), from === to ? String(to) : `${from}–${to}`));
      from = to + 1;
      if (k > 6) break;
    }
    kids.push(steps, el("span", "note", V.max ? `deaths in ${square(V.cell)}` : ""));
  } else if (mode === "won") {
    kids.push(key(swatch(ink.won[0]), `${sideOfs(0)} kills`), key(swatch(ink.won[2]), "even"), key(swatch(ink.won[4]), `${sideOfs(1)} kills`), el("span", "note", `paler between · fainter where fewer than 4 fell · ${V.cell} m squares`));
  } else {
    kids.push(key(dot(0), `${sideOfs(0)} kills`), key(dot(1), `${sideOfs(1)} kills`), el("span", "note", "a dot a death, where they fell"));
  }
  if (fog && B.raw.stood.length) kids.push(key(swatch(ink.fog), "no reporting addon within 50 m"));
  kids.push(el("span", "note", `wheel to zoom · drag to move · ${mode === "each" ? "click a dot for its kill" : "click a square to list its kills"}`));
  box.replaceChildren(...kids);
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

function killLine(i) {
  const k = B.killer[i];
  return `${k >= 0 ? playerName(k) : "someone"} killed ${playerName(B.victim[i])}`;
}

function tipLine(side, text, value) {
  const line = el("div", "bt-tip-line");
  line.append(dot(side), el("span", "", text), el("span", "", value));
  return line;
}

function squareTip(sq) {
  const kids = [];
  const head = el("div");
  head.append(el("b", "", plural(sq.n, "death")), ` in this ${V.cell} m square`);
  kids.push(head, tipLine(0, `${sideOfs(0)} kills`, whole(sq.a)), tipLine(1, `${sideOfs(1)} kills`, whole(sq.b)));
  // The legions that scored most here.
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

function showTip(kids, clientX, clientY) {
  const tip = $("tip");
  tip.replaceChildren(...kids);
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = clientX + 14;
  let y = clientY + 14;
  if (x + r.width > window.innerWidth - 6) x = clientX - r.width - 12;
  if (y + r.height > window.innerHeight - 6) y = clientY - r.height - 12;
  tip.style.left = `${Math.max(4, x)}px`;
  tip.style.top = `${Math.max(4, y)}px`;
}
function hideTip() {
  $("tip").hidden = true;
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
  const map = $("map");
  let down = null;
  let queued = false;
  // (A drag draws once a frame, however often the pointer says where it is.)
  const soon = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      drawMap();
    });
  };
  const at = (e) => {
    const r = map.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  map.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !B) return;
    const [x, y] = at(e);
    down = { x, y, cx: V.cx, cy: V.cy, moved: false };
    capture(map, e);
  });
  map.addEventListener("pointermove", (e) => {
    if (!B) return;
    const [x, y] = at(e);
    if (down) {
      if (!down.moved && Math.hypot(x - down.x, y - down.y) < 4) return;
      down.moved = true;
      map.classList.add("dragging");
      V.cx = down.cx - (x - down.x) / V.scale;
      V.cy = down.cy - (y - down.y) / V.scale;
      V.hover = null;
      hideTip();
      soon();
      return;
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
      return showTip([head, tipLine(B.scored[i], killLine(i), ""), el("span", "note", "click to open it in the kills")], e.clientX, e.clientY);
    }
    const sq = squareAt(x, y);
    if (sq !== V.hover) {
      V.hover = sq;
      drawOver();
    }
    if (sq) showTip(squareTip(sq), e.clientX, e.clientY);
    else hideTip();
  });
  const up = (e) => {
    if (!down) return;
    const was = down;
    down = null;
    map.classList.remove("dragging");
    if (was.moved || !B || e.type !== "pointerup") return;
    const [x, y] = at(e);
    if (mode === "each") {
      const i = deathAt(x, y);
      if (i >= 0) showKill(i);
      return;
    }
    const sq = squareAt(x, y);
    if (sq) pickSquare(sq);
  };
  map.addEventListener("pointerup", up);
  map.addEventListener("pointercancel", up);
  map.addEventListener("pointerleave", () => {
    if (down) return;
    hideTip();
    if (V.hover || (pinned >= 0 && mode === "each")) {
      V.hover = null;
      if (mode === "each") pinned = -1;
      drawOver();
    }
  });
  map.addEventListener(
    "wheel",
    (e) => {
      if (!B) return;
      e.preventDefault();
      const [x, y] = at(e);
      zoomBy(Math.exp(-e.deltaY * 0.0016), x, y);
    },
    { passive: false },
  );
  $("zoom-in").addEventListener("click", () => B && zoomBy(1.6, V.w / 2, V.h / 2));
  $("zoom-out").addEventListener("click", () => B && zoomBy(1 / 1.6, V.w / 2, V.h / 2));
  $("zoom-fit").addEventListener("click", () => {
    if (!B) return;
    V.fit = true;
    drawMap();
  });
  $("fog").addEventListener("click", () => {
    fog = !fog;
    $("fog").setAttribute("aria-pressed", String(fog));
    drawMap();
  });
})();

// ---------------------------------------------------------------- kills a minute

// The battle in bars: one side's kills up from the line, the other's down, a bar a
// minute (more, for a battle too long to give each minute a bar).
const T = { every: 60, bars: null, up: null, down: null, hover: -1, left: 34, right: 8, top: 6, bottom: 18, w: 1, h: 1 };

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
const secondsAt = (px) => Math.max(0, Math.min(T.bars * T.every - 1, ((px - T.left) / (T.w - T.left - T.right)) * T.bars * T.every));

function drawTime() {
  if (!B || $("dash").hidden) return;
  if (!ink) colours();
  if (!T.bars) countMinutes();
  const { g, w, h } = fit($("time-canvas"));
  T.w = w;
  T.h = h;
  const minutes = T.every / 60;
  $("time-title").textContent = minutes === 1 ? "kills a minute" : `kills every ${minutes} minutes`;
  const legend = $("time-legend");
  legend.replaceChildren(key(dot(0), `${sideOfs(0)} kills, up`), key(dot(1), `${sideOfs(1)} kills, down`));

  const plotW = w - T.left - T.right;
  const plotH = h - T.top - T.bottom;
  const mostUp = Math.max(1, ...T.up);
  const mostDown = Math.max(1, ...T.down);
  const unit = plotH / (mostUp + mostDown);
  const base = T.top + mostUp * unit;
  const wide = plotW / T.bars;
  const X = (seconds) => T.left + (seconds / (T.bars * T.every)) * plotW;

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
    const x0 = X(F.from);
    const x1 = X(F.to + 1);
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

  // The bars, a hair apart, rounded at their far ends.
  const gap = wide >= 4 ? 1.5 : wide >= 2.5 ? 0.6 : 0;
  const round = Math.min(2.5, (wide - gap) / 2);
  for (let j = 0; j < T.bars; j++) {
    const out = F.from != null && (j * T.every + T.every - 1 < F.from || j * T.every > F.to);
    g.globalAlpha = out ? 0.3 : 1;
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
  g.globalAlpha = 1;
  g.strokeStyle = ink.axis;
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
    const x = X((ms - B.start) / 1000);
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
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, T.top - 2);
    g.lineTo(Math.round(x) + 0.5, T.top + plotH + 2);
    g.stroke();
  }
  if (!sel.time.length) {
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = ink.muted;
    g.font = `${Math.round(ink.px * 0.85)}px ${ink.family}`;
    g.fillText("no kills in what's picked", T.left + plotW / 2, T.top + plotH / 2 - 8);
  }
}

(() => {
  const box = $("time");
  let drag = null;
  let queued = false;
  const at = (e) => e.clientX - box.getBoundingClientRect().left;
  const live = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      refresh(true);
    });
  };
  box.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !B) return;
    drag = { x: at(e), moved: false };
    capture(box, e);
  });
  box.addEventListener("pointermove", (e) => {
    if (!B || !T.bars) return;
    const x = at(e);
    if (drag) {
      if (!drag.moved && Math.abs(x - drag.x) < 4) return;
      drag.moved = true;
      hideTip();
      T.hover = -1;
      // Whole bars: from the start of the first to the end of the last.
      const a = Math.floor(secondsAt(Math.min(x, drag.x)) / T.every);
      const b = Math.floor(secondsAt(Math.max(x, drag.x)) / T.every);
      F.from = a * T.every;
      F.to = (b + 1) * T.every - 1;
      live();
      return;
    }
    const j = Math.floor(secondsAt(x) / T.every);
    if (j !== T.hover) {
      T.hover = j;
      drawTime();
    }
    const from = B.start + j * T.every * 1000;
    const head = el("div");
    head.append(el("b", "", T.every === 60 ? hm(from) : `${hm(from)} – ${hm(from + T.every * 1000)}`));
    showTip([head, tipLine(0, `${sideOfs(0)} kills`, whole(T.up[j])), tipLine(1, `${sideOfs(1)} kills`, whole(T.down[j]))], e.clientX, e.clientY);
  });
  const up = (e) => {
    if (!drag) return;
    const was = drag;
    drag = null;
    if (!B) return;
    // A click, not a drag: the stretch is let go.
    if (!was.moved && e.type === "pointerup") {
      if (F.from == null) return;
      F.from = F.to = null;
    }
    openKill = -1;
    refresh();
  };
  box.addEventListener("pointerup", up);
  box.addEventListener("pointercancel", up);
  box.addEventListener("pointerleave", () => {
    if (drag) return;
    hideTip();
    if (T.hover >= 0) {
      T.hover = -1;
      drawTime();
    }
  });
})();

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
const line = (row, go) => {
  const box = el("div", "bt-line");
  box.append(row, go || blank());
  return box;
};
const nameCell = (side, name, of) => {
  const cell = el("span", "bt-name");
  cell.append(dot(side), el("span", "", name));
  if (of) cell.append(el("span", "bt-of", of));
  return cell;
};
const wholeBattle = (what) => `${what}, over the whole battle (kisk.app's own count: it doesn't follow what's picked)`;

function drawTable() {
  if (!B) return;
  const side = $("table-view").closest(".bt-right");
  side.className = `bt-card bt-right t-${tab}`;
  $("filter").placeholder = tab === "legions" ? "filter legions" : tab === "matchups" ? "" : "filter players or legions";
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

// The legions in what's picked: how many of theirs fought, their kills, their deaths, and
// the damage they did to those who fell. The one looked at opens to its players.
function legionRows() {
  const want = $("filter").value.trim().toLowerCase();
  const list = [];
  for (let l = 0; l < B.raw.legions.length; l++) {
    if (!agg.lp[l] && !agg.ldmg[l]) continue;
    list.push({ l, name: legionName(l), players: agg.lp[l], kills: agg.lk[l], deaths: agg.ld[l], damage: agg.ldmg[l] });
  }
  const by = {
    kills: (a, b) => b.kills - a.kills || b.damage - a.damage,
    deaths: (a, b) => b.deaths - a.deaths || b.kills - a.kills,
    damage: (a, b) => b.damage - a.damage || b.kills - a.kills,
    players: (a, b) => b.players - a.players || b.kills - a.kills,
    name: (a, b) => a.name.localeCompare(b.name),
  }[sorts.legions];
  // Ranked among them all, so a filter doesn't make everyone first.
  list.sort(by).forEach((r, i) => (r.rank = i + 1));
  const shown = list.filter((r) => !want || r.name.toLowerCase().includes(want));
  const head = [
    el("span", "bt-rank", "#"),
    colHead("legions", "name", "legion", "Sort by name"),
    colHead("legions", "players", "players", "Sort by how many of its players killed or died"),
    colHead("legions", "kills", "kills", "Sort by kills"),
    colHead("legions", "deaths", "deaths", "Sort by deaths"),
    colHead("legions", "damage", "damage", "Sort by the damage it did to those who fell"),
  ];
  const kids = [];
  const looked = F.focus && F.focus.kind === "legion" ? F.focus.legion : -1;
  for (const r of shown.slice(0, MOST_ROWS)) {
    const on = r.l === looked;
    const row = button("bt-row" + (on ? " on" : ""), undefined, on ? "Let it go" : `${r.name}: only its kills and deaths, and its players`, () => focusOn({ kind: "legion", legion: r.l }));
    row.setAttribute("aria-expanded", String(on));
    row.append(el("span", "bt-rank", String(r.rank)), nameCell(B.sideOf[r.l], r.name), num(whole(r.players)), num(whole(r.kills)), num(whole(r.deaths)), num(fmt(r.damage), `${whole(r.damage)} damage to those who fell`));
    kids.push(line(row, legionLink(r.l)));
    if (on) kids.push(memberRows(r.l));
  }
  if (!shown.length) kids.push(el("p", "empty", want ? `no legion matching “${want}”` : "no legion in what's picked"));
  if (shown.length > MOST_ROWS) kids.push(el("p", "note", `${whole(shown.length - MOST_ROWS)} more: filter to find one`));
  return { head, kids, count: `${plural(shown.length, "legion")}${filtered() ? " in what's picked" : ""}` };
}

// A legion's own players, under its row.
function memberRows(l) {
  const box = el("div", "bt-members");
  const mine = [];
  for (let p = 0; p < B.raw.players.length; p++) if (B.legionOf[p] === l && (agg.everyone || agg.pk[p] || agg.pd[p])) mine.push(p);
  mine.sort((a, b) => agg.pk[b] - agg.pk[a] || (B.raw.players[b].damage || 0) - (B.raw.players[a].damage || 0));
  const head = el("div", "bt-row head");
  head.append(el("span", "", "its players"), num("kills"), num("deaths"), num("assists", wholeBattle("Assists")), num("damage", wholeBattle("Damage to those who fell")));
  box.append(line(head));
  for (const p of mine.slice(0, 60)) box.append(playerLine(p, false));
  if (mine.length > 60) box.append(el("p", "note", `${whole(mine.length - 60)} more in [players]`));
  if (!mine.length) box.append(el("p", "note", "none of its players killed or died in what's picked"));
  return box;
}

// A player's row: their kills and deaths in what's picked, their assists and damage over
// the whole battle, and the eye.
function playerLine(p, withLegion, rank) {
  const raw = B.raw.players[p];
  const on = F.focus && F.focus.kind === "player" && F.focus.player === p;
  const row = button("bt-row" + (on ? " on" : ""), undefined, on ? "Let it go" : `${raw.name}: only their kills and deaths`, () => focusOn({ kind: "player", player: p }));
  if (rank != null) row.append(el("span", "bt-rank", String(rank)));
  const dim = filtered() ? "bt-whole" : "";
  row.append(
    nameCell(B.sideOf[B.legionOf[p]], raw.name, withLegion ? legionName(B.legionOf[p]) : ""),
    num(whole(agg.pk[p])),
    num(whole(agg.pd[p])),
    num(raw.assists == null ? "–" : whole(raw.assists), wholeBattle("Assists"), dim),
    num(raw.damage == null ? "–" : fmt(raw.damage), raw.damage == null ? "" : wholeBattle(`${whole(raw.damage)} damage to those who fell`), dim),
  );
  return line(row, eyeFor(p));
}

function playerRows() {
  const want = $("filter").value.trim().toLowerCase();
  const looked = F.focus && F.focus.kind === "legion" ? F.focus.legion : -1;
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
  const shown = list.filter((r) => !want || r.name.toLowerCase().includes(want) || legionName(B.legionOf[r.p]).toLowerCase().includes(want));
  const head = [
    el("span", "bt-rank", "#"),
    colHead("players", "name", "player", "Sort by name"),
    colHead("players", "kills", "kills", "Sort by kills"),
    colHead("players", "deaths", "deaths", "Sort by deaths"),
    colHead("players", "assists", "assists", "Sort by assists (over the whole battle)"),
    colHead("players", "damage", "damage", "Sort by damage to those who fell (over the whole battle)"),
  ];
  const kids = shown.slice(0, MOST_ROWS).map((r) => playerLine(r.p, r.p >= 0 && B.legionOf[r.p] !== looked, r.rank));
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
    for (let i = 0; i < B.n; i++) if ((F.side < 0 || B.scored[i] === F.side) && inStretch(i) && inSpot(i)) deaths.push(i);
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
  grid.style.gridTemplateColumns = `minmax(5em, 11em) repeat(${across.length}, minmax(1.7em, 1fr))`;
  const corner = el("span", "bt-mx-corner");
  corner.append(dot(0), ` ${sideName(0)} ↓`, el("br"), dot(1), ` ${sideName(1)} →`);
  grid.append(corner);
  for (const b of across) {
    const head = button("bt-mx-col", undefined, `${legionName(b)}: only its kills and deaths`, () => focusOn({ kind: "legion", legion: b }));
    head.append(el("span", "", legionName(b)));
    grid.append(head);
  }
  for (const a of down) {
    grid.append(button("bt-mx-row", legionName(a), `${legionName(a)}: only its kills and deaths`, () => focusOn({ kind: "legion", legion: a })));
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
  kids.push(legend, el("p", "note", `each square: the kills of the legion at its left on the one above it, then the other way round · the ${MOST} busiest legions a side${filtered() ? " in what's picked" : ""} · fainter where fewer than 4 fell`));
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
    const row = button("bt-row" + (on ? " on" : ""), undefined, on ? "Close" : "The damage that did it, and where", () => {
      openKill = on ? -1 : i;
      drawTable();
      drawOver();
    });
    row.setAttribute("aria-expanded", String(on));
    row.dataset.kill = String(i);
    row.append(
      el("span", "bt-kill-time", hms(B.start + B.at[i] * 1000)),
      k >= 0 ? nameCell(B.scored[i], playerName(k), legionName(B.legionOf[k])) : nameCell(-1, "someone", ""),
      el("span", "bt-arrow", "killed"),
      nameCell(B.fell[i], playerName(v), legionName(B.legionOf[v])),
    );
    kids.push(row);
    if (on) kids.push(killMore(i));
  }
  if (!list.length) kids.push(el("p", "empty", want ? `no kill matching “${want}”` : "no kills in what's picked"));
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
    row.append(nameCell(B.sideOf[l], legionName(l)), track, el("span", "bt-hurt-num", whole(amount)));
    box.append(row);
  }
  const s = B.seenAt[i];
  const facts = [hurt.length ? `the damage that killed them, by legion${hurt.length > 6 ? ` (the 6 that did most of ${hurt.length})` : ""}` : "kisk.app has no damage for this one", `seen by ${plural(B.seen[s], "addon")}`];
  const note = el("p", "note", facts.join(" · ") + " · ");
  note.append(
    button("", "[on the map]", "Bring the map to where they fell", () => {
      V.cx = B.x[i];
      V.cy = B.y[i];
      V.scale = Math.max(V.scale, 2.2);
      V.bins = null;
      drawMap();
    }),
  );
  box.append(note);
  return box;
}

// Opens a kill in the kills (from a dot on the map).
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
  V.bins = null;
  drawMap();
  drawTime();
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
  if (B && !$("dash").hidden) {
    drawMap();
    drawTime();
    drawTable();
  }
}).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-theme"] });
tone();
// Your server may have become known since the window was last up.
window.addEventListener("focus", () => again());

async function again() {
  const s = await invoke("battles_setup").catch(() => null);
  if (!s) return;
  const was = setup;
  setup = s;
  // The window's first time up: its first list.
  if (!started && s.enabled && s.showing) return load(true);
  if (was && was.enabled !== s.enabled) return load(false);
  if (was && (was.inspect !== s.inspect || was.legions !== s.legions) && B && !$("dash").hidden) drawTable();
  if (!was || was.your_server !== s.your_server) drawCrumbs();
}

load(true);
