// The legions window: a server's legions and who's in each, as kisk.app's census lists
// them (the characters its users' addons saw in the last 30 days), with the inspect
// window's eye beside every member.
//
// It opens on your character's server (as the meter last saw it in a party), else on the
// server last shown here, else on the census: every server, by region. [all servers]
// goes back to that. A legion's row opens to its members; the eye on a member opens the
// inspect window on them (a lookup in the official character index, as from anywhere).
//
// The lists are asked for here and read by the app (legions.rs) from kisk.app's pages:
// one page for the census, one for a server's legions, one for a legion's members, each
// only when this window shows it, and kept for 15 minutes. ↻ asks again.
//
// Everything off a page is set with textContent, never innerHTML.

let setup = null;
// The server shown, or null for the census.
let server = null;
let census = null;
let legions = null;
// Why the list shown couldn't be read.
let failed = "";
let busy = false;
// A list has been asked for. This page loads with the app, its window hidden: nothing
// is asked of kisk.app until the window is up.
let started = false;
// A legion asked for from the inspect window (a click on a character's legion): marked
// in its server's list, or said to be missing from it.
let wanted = "";
let missing = "";
// The list in flight: a later one makes an earlier one's answer stale.
let asked = 0;
// The legions open, by name: { busy }, { members } or { error }.
const open = new Map();
const SORTS = ["power", "members", "name"];
let sort = SORTS.includes(stored("legions-sort")) ? stored("legions-sort") : "power";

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
const button = (className, text, title, click) => {
  const b = el("button", className, text);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", click);
  return b;
};

function eyeIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const lid = document.createElementNS(NS, "path");
  lid.setAttribute("d", "M1.5 8c1.6-2.8 3.8-4.2 6.5-4.2s4.9 1.4 6.5 4.2c-1.6 2.8-3.8 4.2-6.5 4.2S3.1 10.8 1.5 8z");
  const pupil = document.createElementNS(NS, "circle");
  pupil.setAttribute("cx", "8");
  pupil.setAttribute("cy", "8");
  pupil.setAttribute("r", "1.9");
  svg.append(lid, pupil);
  return svg;
}

// ---------------------------------------------------------------- asking

async function load(first) {
  setup = await invoke("legions_setup").catch(() => null);
  if (!setup) return;
  if (!setup.enabled) {
    asked++;
    busy = false;
    census = legions = null;
    open.clear();
    draw();
    return;
  }
  if (!setup.showing) return;
  if (first || !started) {
    const last = Number(stored("legions-server"));
    server = known(setup.your_server) ? setup.your_server : known(last) ? last : null;
  }
  started = true;
  show(server, false);
}

// Shows the census (no server) or a server's legions.
async function show(id, fresh) {
  const mine = ++asked;
  if (id !== server || fresh) open.clear();
  if (id !== server || fresh) wanted = missing = "";
  if (id !== server) {
    legions = null;
    $("filter").value = "";
    $("view").scrollTop = 0;
  }
  server = id;
  if (id) store("legions-server", String(id));
  failed = "";
  busy = true;
  draw();
  let answer = null;
  let error = "";
  try {
    answer = id ? await invoke("legions_list", { server: id, fresh }) : await invoke("legions_servers", { fresh });
  } catch (e) {
    error = String(e);
  }
  if (mine !== asked) return;
  busy = false;
  failed = error;
  if (!error) {
    if (id) legions = answer;
    else census = answer;
  }
  draw();
}

// A legion asked for from the inspect window: its server's legions, with it open and in
// view. kisk.app lists only the legions its users' addons have seen lately, so it may
// not be there.
async function goTo(id, name) {
  // The window's first list, if it has had none: not your own server's as well.
  started = true;
  const s = await invoke("legions_setup").catch(() => null);
  if (s) setup = s;
  if (!setup || !setup.enabled || !known(id)) return draw();
  await show(id, false);
  // Another list since, or this one couldn't be read (the window says why).
  if (server !== id || busy || !legions) return;
  $("filter").value = "";
  wanted = missing = "";
  const found = legions.find((l) => l.name === name) || legions.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (!found) {
    // With members read from aion2index, it is asked for them all the same.
    if (setup.members_from === "aion2index") return readElsewhere(name);
    missing = name;
    drawList();
    $("view").scrollTop = 0;
    return;
  }
  wanted = found.name;
  if (open.has(found.name)) drawList();
  else toggle(found.name);
  const row = $("list").querySelector(".lg-legion.wanted");
  if (row) row.scrollIntoView({ block: "start" });
}

// A legion kisk's census doesn't list, to read from aion2index all the same: a row of
// its own at the end of the server's list, opened to its members.
function readElsewhere(name) {
  if (!legions || !server) return;
  missing = "";
  if (!legions.some((l) => l.name === name)) legions = [...legions, { name, members: 0, combat_power: 0, unlisted: true }];
  wanted = name;
  toggle(name, true, "aion2index");
  const row = $("list").querySelector(".lg-legion.wanted");
  if (row) row.scrollIntoView({ block: "start" });
}

// Opens a legion to its members, or closes it. `from`: the site to read them from,
// when it isn't the one chosen (a legion kisk doesn't list).
async function toggle(name, fresh, from) {
  if (open.has(name) && !fresh) {
    open.delete(name);
    drawList();
    return;
  }
  const mine = asked;
  const unlisted = (legions || []).some((l) => l.name === name && l.unlisted);
  const source = from || (unlisted ? "aion2index" : null);
  // (The site asked is named while it's asked: the one chosen, unless another was said.)
  open.set(name, { busy: true, source: source || setup.members_from });
  drawList();
  let state;
  try {
    const read = await invoke("legions_members", { server, legion: name, fresh: !!fresh, source });
    state = { members: read.rows, source: read.source };
  } catch (e) {
    state = { error: String(e) };
  }
  // Another list since, or closed while it was asked for.
  if (mine !== asked || !open.has(name)) return;
  open.set(name, state);
  drawList();
}

// ---------------------------------------------------------------- drawing

function say(text) {
  const empty = $("empty");
  empty.hidden = !text;
  empty.textContent = text || "";
  $("view").hidden = !!text;
  if (text) $("cols").hidden = true;
}

function draw() {
  drawCrumbs();
  const on = !!(setup && setup.enabled);
  $("filter").disabled = !on;
  $("again").disabled = !on || busy;
  $("site").disabled = !on;
  $("filter").placeholder = server ? "filter legions" : "filter servers";
  drawSource();
  drawCredit();
  drawList();
}

// The sites by the names the app knows them by, as they're said to you.
const SITES = { kisk: "kisk.app", aion2index: "aion2index.com" };

// The line at the foot: which site each list is from, by the members' source.
function drawCredit() {
  const elsewhere = setup && setup.members_from === "aion2index";
  $("credit").textContent = elsewhere
    ? "the legions are from kisk.app's census (the ones its users' addons saw in the last 30 days; aion2index.com has no such list) · a legion's members are from aion2index.com's legion page: the characters it has read from the official pages · each is read when this window shows it"
    : "from kisk.app's census: the characters its users' addons saw in the last 30 days, so not every legion or member · read from its pages when this window shows a list";
  // The button beside it opens the chosen site's page for what's shown.
  const site = SITES[elsewhere ? "aion2index" : "kisk"];
  $("site").textContent = `[open on ${site}]`;
  $("site").title = elsewhere ? `Open ${site}'s own page for this server (or its servers) in your browser` : `Open ${site}'s own page for this list in your browser`;
}

// Where a legion's members are read from: a click changes it (kept in the settings).
const SOURCE_TIPS = {
  kisk: "A legion's members from kisk.app's census: the characters its users' addons saw in the last 30 days",
  aion2index: "A legion's members from aion2index.com's legion page: the characters it has read from the official pages, the strongest first, with level and gear score",
};
function drawSource() {
  const box = $("source");
  box.replaceChildren();
  box.hidden = !(setup && setup.enabled && server);
  if (box.hidden) return;
  box.append(el("span", "note", "members from"));
  for (const s of setup.sources) {
    const b = el("button", "", `[${s}]`);
    b.type = "button";
    b.title = SOURCE_TIPS[s] || "";
    b.setAttribute("aria-selected", String(setup.members_from === s));
    b.addEventListener("click", () => {
      if (setup.members_from !== s) invoke("set_legion_members", { source: s }).catch(() => {});
    });
    box.append(b);
  }
}

function drawCrumbs() {
  const crumbs = $("crumbs");
  crumbs.replaceChildren();
  if (!setup) return;
  const here = known(server);
  const yours = known(setup.your_server);
  if (here) {
    crumbs.append(
      button("lg-crumb", "[all servers]", "Every server in kisk.app's census", () => show(null, false)),
      el("span", "lg-sep", "›"),
      el("span", "lg-where", here.region),
      el("span", "lg-sep", "›"),
      el("span", "lg-here", here.name),
      el("span", `lg-side ${here.side.toLowerCase()}`, here.side),
    );
    if (yours && yours.id === here.id) crumbs.append(el("span", "note", "your server"));
  } else {
    crumbs.append(el("span", "lg-here", "all servers"));
  }
  if (yours && (!here || yours.id !== here.id) && setup.enabled) {
    crumbs.append(button("lg-crumb lg-yours", `[your server: ${yours.name}]`, `${yours.name} · ${yours.region} · ${yours.side}`, () => show(yours.id, false)));
  }
}

function drawList() {
  const list = $("list");
  $("count").textContent = "";
  if (!setup) return;
  if (!setup.enabled) return say("legion lists are off · settings → general → legion lists");
  const rows = server ? legions : census;
  if (failed && !rows) return say(`${failed} · ↻ asks again`);
  if (!rows) return say(busy ? (server ? "asking kisk.app for the legions…" : "asking kisk.app for the servers…") : "");
  if (!rows.length) return say("kisk.app's census has no legions for this server: none of its users' addons has seen one there lately");
  const kids = server ? legionRows(rows) : serverRows(rows);
  if (!kids.length) return say(`nothing matching “${$("filter").value.trim()}”`);
  say("");
  drawCols();
  list.replaceChildren(...kids);
  if (failed) $("count").textContent = `${failed} · showing the list as last read`;
}

// The legions' columns: a click sorts by one.
function drawCols() {
  const cols = $("cols");
  cols.hidden = !server;
  if (!server) return;
  const head = (key, text, title) => {
    const b = button("lg-col" + (sort === key ? " on" : ""), text + (sort === key ? " ▾" : ""), title, () => {
      sort = key;
      store("legions-sort", key);
      drawList();
    });
    b.setAttribute("aria-pressed", String(sort === key));
    return b;
  };
  cols.replaceChildren(
    el("span", "lg-rank", "#"),
    head("name", "legion", "Sort by name"),
    head("members", "members", "Sort by members seen in the last 30 days"),
    head("power", "combat power", "Sort by its members' combat power together"),
  );
}

function serverRows(rows) {
  const want = $("filter").value.trim().toLowerCase();
  const shown = rows.filter((s) => !want || s.name.toLowerCase().includes(want) || s.region.toLowerCase().includes(want));
  $("count").textContent = `${whole(shown.length)} server${shown.length === 1 ? "" : "s"}`;
  const yours = known(setup.your_server);
  const groups = new Map();
  for (const s of shown) {
    if (!groups.has(s.region)) groups.set(s.region, []);
    groups.get(s.region).push(s);
  }
  const seen = (list) => list.reduce((n, s) => n + s.characters, 0);
  // Your region first, then the busiest.
  const ordered = [...groups.entries()].sort((a, b) => (yours ? (b[0] === yours.region) - (a[0] === yours.region) : 0) || seen(b[1]) - seen(a[1]));
  const kids = [];
  for (const [region, list] of ordered) {
    const head = el("li", "lg-group");
    head.append(el("span", "lg-group-name", region), el("span", "note", `${whole(seen(list))} characters seen`));
    kids.push(head);
    list.sort((a, b) => b.characters - a.characters || a.name.localeCompare(b.name));
    for (const s of list) {
      const li = el("li");
      const row = button("lg-row lg-server" + (yours && yours.id === s.id ? " yours" : ""), undefined, `${s.name} · ${s.region} · ${s.side}: its legions`, () => show(s.id, false));
      const top = el("span", "lg-top");
      top.append(el("span", "lg-name", s.name), el("span", `lg-side ${s.side.toLowerCase()}`, s.side));
      if (yours && yours.id === s.id) top.append(el("span", "note", "yours"));
      const strongest = el("span", "lg-strongest note", s.strongest ? `strongest: ${s.strongest}` : "");
      const n = el("span", "lg-num", whole(s.characters));
      n.title = `${whole(s.characters)} characters seen in the last 30 days`;
      row.append(top, strongest, n);
      li.append(row);
      kids.push(li);
    }
  }
  return kids;
}

function legionRows(rows) {
  const want = $("filter").value.trim().toLowerCase();
  const by = {
    power: (a, b) => b.combat_power - a.combat_power || b.members - a.members,
    members: (a, b) => b.members - a.members || b.combat_power - a.combat_power,
    name: (a, b) => a.name.localeCompare(b.name),
  }[sort];
  // Ranked among them all, so a filter doesn't make everyone first.
  const ranked = [...rows].sort(by).map((l, i) => ({ ...l, rank: i + 1 }));
  const shown = ranked.filter((l) => !want || l.name.toLowerCase().includes(want));
  const people = shown.reduce((n, l) => n + l.members, 0);
  $("count").textContent = `${whole(shown.length)} legion${shown.length === 1 ? "" : "s"} · ${whole(people)} members`;
  const kids = [];
  if (missing) {
    const said = missing;
    const note = el("li", "note lg-missing", `${said} isn't in kisk.app's census for this server: none of its users' addons has seen its members in the last 30 days.`);
    note.append(button("lg-crumb", "[read its members from aion2index.com]", SOURCE_TIPS.aion2index, () => readElsewhere(said)));
    kids.push(note);
  }
  for (const l of shown) {
    const state = open.get(l.name);
    const li = el("li", "lg-legion" + (state ? " open" : "") + (l.name === wanted ? " wanted" : ""));
    const row = button("lg-row", undefined, state ? "Close" : `${l.name}: its members`, () => toggle(l.name));
    row.setAttribute("aria-expanded", String(!!state));
    const power = el("span", "lg-num", l.combat_power ? fmt(l.combat_power) : "");
    if (l.combat_power) power.title = `${whole(l.combat_power)} combat power, its members' together`;
    // (One kisk doesn't list has no place or counts of its: its members say.)
    row.append(el("span", "lg-rank", l.unlisted ? "–" : String(l.rank)), el("span", "lg-name", l.name), el("span", "lg-num", l.unlisted ? "" : whole(l.members)), power);
    if (l.unlisted) row.title = `${l.name} isn't in kisk.app's census: its members are read from aion2index.com`;
    li.append(row);
    if (state) li.append(memberList(l, state));
    kids.push(li);
  }
  return kids;
}

// aion2index's "31 minutes ago", short enough for a column: "31m ago" (anything else
// as it's written).
const AGO = { second: "s", minute: "m", hour: "h", day: "d", week: "w", month: "mo", year: "y" };
function ago(text) {
  const m = /^(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago$/i.exec(String(text || "").trim());
  return m ? `${m[1]}${AGO[m[2].toLowerCase()]} ago` : text || "";
}

function memberList(legion, state) {
  const elsewhere = state.source === "aion2index";
  const box = el("div", "lg-members" + (elsewhere ? " wide" : ""));
  if (state.busy) {
    box.append(el("p", "note", `asking ${SITES[state.source] || "kisk.app"} for its members…`));
    return box;
  }
  if (state.error) {
    const p = el("p", "note", `${state.error} · `);
    p.append(button("lg-crumb", "[try again]", "", () => toggle(legion.name, true)));
    box.append(p);
    return box;
  }
  // aion2index's members come with more: a column each, under their names.
  if (elsewhere && state.members.length) {
    const head = el("div", "lg-member head");
    const updated = el("span", "", "updated");
    updated.title = "How long ago aion2index.com last read them from the official pages";
    head.append(el("span", "lg-level", "lv"), el("span", "", "character"), el("span", "", "class"), el("span", "", "gear"), el("span", "", "power"), updated, el("span", "", ""));
    box.append(head);
  }
  for (const m of state.members) {
    const row = el("div", "lg-member");
    const power = el("span", "lg-num", m.combat_power ? whole(m.combat_power) : "");
    if (m.combat_power) power.title = "combat power";
    if (elsewhere) {
      const level = el("span", "lg-level", m.level ? String(m.level) : "");
      level.title = "level";
      row.append(level);
    }
    row.append(el("span", "lg-name", m.name), el("span", "lg-class", m.class));
    if (elsewhere) {
      const gear = el("span", "lg-num", m.gear_score ? whole(m.gear_score) : "");
      gear.title = "gear score";
      row.append(gear);
    }
    row.append(power);
    if (elsewhere) {
      const when = el("span", "lg-when", ago(m.updated));
      if (m.updated) when.title = `aion2index.com last read them ${m.updated}`;
      row.append(when);
    }
    if (setup.inspect) {
      const eye = button("lg-eye", undefined, `Inspect ${m.name}: looks them up in the official character index`, () =>
        // (What the row says of them goes along: the inspect window shows it at once.)
        invoke("open_inspect", { name: m.name, server, hint: { class: m.class || null, level: m.level || null, gear_score: m.gear_score || null, combat_power: m.combat_power || null, legion: legion.name } }).catch(() => {}),
      );
      eye.setAttribute("aria-label", `Inspect ${m.name}`);
      // (eager.js: looked up as the pointer rests on the eye, ahead of the click.)
      eye.dataset.look = m.name;
      eye.dataset.lookServer = String(server);
      eye.append(eyeIcon());
      row.append(eye);
    }
    box.append(row);
  }
  const foot = el("p", "note lg-members-foot", elsewhere ? `${whole(state.members.length)} read by aion2index.com, the strongest first (someone joins its list when it reads them)` : `${whole(state.members.length)} seen in the last 30 days`);
  if (!setup.inspect) foot.append(" · character lookups are off (settings → general), so no eye");
  if (elsewhere) foot.append(" · ", button("lg-crumb", "[on aion2index.com]", "Open this legion's page on aion2index.com in your browser", () => invoke("open_aion2index", { server, class: null, page: 1, legion: legion.name }).catch(() => {})));
  else foot.append(" · ", button("lg-crumb", "[on kisk.app]", "Open this legion's page on kisk.app in your browser", () => invoke("open_kisk", { server, legion: legion.name }).catch(() => {})));
  box.append(foot);
  return box;
}

// ---------------------------------------------------------------- wiring

$("filter").addEventListener("input", () => {
  missing = "";
  drawList();
});
$("again").addEventListener("click", () => show(server, true));
$("site").addEventListener("click", () => {
  if (setup && setup.members_from === "aion2index") invoke("open_aion2index_servers", { server: server || null }).catch(() => {});
  else invoke("open_kisk", { server, legion: null }).catch(() => {});
});
tauri.event.listen("legions-changed", () => load(false));
tauri.event.listen("legions-shown", () => refresh());
// The members' source changed (here, or in the settings): the legions open are read
// again from it, as their rows are next opened.
tauri.event.listen("legions-source", (e) => {
  if (!setup) return;
  setup.members_from = e.payload;
  const were = [...open.keys()];
  open.clear();
  draw();
  // The ones that were open, from the other site (your click on the switch).
  if (setup.showing !== false) for (const name of were.slice(0, 3)) toggle(name);
});
tauri.event.listen("legions-open", (e) => {
  if (e.payload) goTo(e.payload.server, e.payload.legion);
});
// The eye goes with character lookups (the inspect window's own switch).
tauri.event.listen("inspect-changed", () => refresh());
// Your server may have become known since the window was last up.
window.addEventListener("focus", () => refresh());

async function refresh() {
  const s = await invoke("legions_setup").catch(() => null);
  if (!s) return;
  const was = setup;
  setup = s;
  // The window's first time up: its first list.
  if (!started && s.enabled && s.showing) return load(true);
  if (was && was.enabled !== s.enabled) return load(false);
  draw();
}

load(true);
