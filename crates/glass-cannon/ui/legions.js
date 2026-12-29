// The legions page: a server's legions and who's in each, as kisk.app's census lists
// them (the characters its users' addons saw in the last 30 days), with the inspect
// page's eye beside every member.
//
// It opens on your character's server (as the meter last saw it in a party), else on the
// server last shown here, else on the census: every server, by region. All servers goes
// back to that. The list is at the left, the legion picked at its right with its members
// (with none picked, the server at a glance, from the list already read); the eye on a
// member opens the inspect page on them (a lookup in the official character index, as from
// anywhere).
//
// The lists are asked for here and read by the app (legions.rs) from kisk.app's pages:
// one page for the census, one for a server's legions, one for a legion's members, each
// only when this page shows it, and kept for 15 minutes. The arrow at the top asks again.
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
// A list has been asked for. Nothing is asked of kisk.app unless this page is the one
// showing.
let started = false;
// A legion asked for from the inspect page (a click on a character's legion): brought into
// sight in its server's list, or said to be missing from it.
let wanted = "";
let missing = "";
// The list in flight: a later one makes an earlier one's answer stale.
let asked = 0;
// The legions open, by name: { busy }, { members } or { error }, with the site asked; and how
// its members are looked at: `only`, the classes shown (none: all).
const open = new Map();
// Inside the launcher there's room for the members beside the list: the legion picked, one
// at a time, in a panel of its own. In a window of its own they open under their legion's
// row, as many as you like.
const BESIDE = document.documentElement.classList.contains("in-shell");
// The first list is on its way.
let starting = false;
// A legion whose members were to be read as the page was left: { server, legion }, asked
// for when it's shown again.
let later = null;
const SORTS = ["power", "members", "name"];
let sort = SORTS.includes(stored("legions-sort")) ? stored("legions-sort") : "power";
// The members' own order: the strongest first, until you say.
let memberSort = { key: "power", dir: -1 };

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
const plural = (n, one, many = `${one}s`) => `${whole(n)} ${n === 1 ? one : many}`;
const button = (className, text, title, click) => {
  const b = el("button", className, text);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", click);
  return b;
};

// ---------------------------------------------------------------- asking

async function load(first) {
  setup = await invoke("legions_setup").catch(() => null);
  if (!setup) return;
  if (!setup.enabled) {
    asked++;
    busy = false;
    failed = "";
    census = legions = null;
    open.clear();
    later = null;
    // (On again, it starts as it did at first.)
    started = false;
    draw();
    return;
  }
  if (!setup.showing) return;
  if (first || !started) {
    // (Where it was left, when the launcher had let the page go meanwhile.)
    const at = leftAt();
    if (at && known(at.server) && at.legion) return goTo(at.server, at.legion);
    const last = Number(stored("legions-server"));
    server = at ? (known(at.server) ? at.server : null) : known(setup.your_server) ? setup.your_server : known(last) ? last : null;
  }
  started = true;
  show(server, false);
}

// Shows the census (no server) or a server's legions.
async function show(id, fresh) {
  const mine = ++asked;
  lose("again", "list", "empty");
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
    // (Asked again when the page is back, if it was refused as it was left: inshell.js.)
    const still = { wanted: () => mine === asked };
    answer = id ? await invoke("legions_list", { server: id, fresh }, still) : await invoke("legions_servers", { fresh }, still);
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
  GCKit.redraw(draw);
}

// A legion asked for from another page (inspect, battles): its server's legions, with it
// open and in view. kisk.app lists only the legions its users' addons have seen lately, so
// it may not be there.
async function goTo(id, name) {
  // The page's first list, if it has had none: not your own server's as well.
  started = true;
  later = null;
  const s = await invoke("legions_setup").catch(() => null);
  if (s) setup = s;
  if (!setup || !setup.enabled || !known(id)) return draw();
  // (Left already: it's gone to when the page is shown again.)
  if (document.hidden) {
    later = { server: id, legion: name };
    return;
  }
  await show(id, false);
  // Another list since, or this one couldn't be read (the page says why).
  if (server !== id || busy || !legions) return;
  $("filter").value = "";
  wanted = missing = "";
  const found = legions.find((l) => l.name === name) || legions.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (!found) {
    // With members read from aion2index, it is asked for them all the same.
    if (setup.members_from === "aion2index") return readElsewhere(name);
    missing = name;
    // (The members beside the list are another legion's: they'd look like the answer.)
    if (BESIDE) open.clear();
    drawList();
    $("view").scrollTop = 0;
    return;
  }
  wanted = found.name;
  if (open.has(found.name)) drawList();
  else toggle(found.name);
  reveal();
}

// A legion kisk's census doesn't list, to read from aion2index all the same: a row of
// its own at the end of the server's list, opened to its members.
function readElsewhere(name) {
  if (!legions || !server) return;
  missing = "";
  if (!legions.some((l) => l.name === name)) legions = [...legions, { name, members: 0, combat_power: 0, unlisted: true }];
  wanted = name;
  toggle(name, true, "aion2index");
  reveal();
}

// Opens a legion to its members, or closes it. `from`: the site to read them from,
// when it isn't the one chosen (a legion kisk doesn't list).
async function toggle(name, fresh, from) {
  if (open.has(name) && !fresh) {
    open.delete(name);
    if (BESIDE) toTop();
    drawList();
    return;
  }
  // The page was left meanwhile (its list was still on its way): not asked for behind your
  // back, but when it's shown again.
  if (document.hidden) {
    later = { server, legion: name };
    return;
  }
  const mine = asked;
  lose("members");
  const unlisted = (legions || []).some((l) => l.name === name && l.unlisted);
  const source = from || (unlisted ? "aion2index" : null);
  // (The site asked is named while it's asked: the one chosen, unless another was said.)
  const site = source || setup.members_from;
  if (BESIDE && !open.has(name)) {
    open.clear();
    toTop();
  }
  open.set(name, { busy: true, source: site });
  drawList();
  let state;
  try {
    const read = await invoke("legions_members", { server, legion: name, fresh: !!fresh, source }, { wanted: () => mine === asked && open.has(name) });
    state = { members: read.rows, source: read.source, only: new Set() };
  } catch (e) {
    state = { error: String(e), source: site };
  }
  // Another list since, or closed while it was asked for.
  if (mine !== asked || !open.has(name)) return;
  open.set(name, state);
  // (Beside the list, the list stays as it is: nothing in it has changed.)
  GCKit.redraw(BESIDE ? drawPane : drawList);
}

// ---------------------------------------------------------------- parts of the page

// Words cut with dots where there's no room, whole in their title (or in one that says more).
function cut(text, className = "", title = text) {
  const s = el("span", `gk-cut ${className}`.trim(), text);
  s.title = title;
  return s;
}

// A figure standing free: the number, its word, and whose count it is.
function fig(value, word, small, title) {
  const f = el("div", "gk-fig");
  f.append(el("b", "", value), el("span", "", word), el("small", "", small));
  f.title = title;
  return f;
}

// A share as a thin bar, 0 to 1.
function meter(share, className = "") {
  const m = el("span", `gk-meter ${className}`.trim());
  const i = el("i");
  i.style.setProperty("--at", String(Math.max(0, Math.min(1, share || 0)) * 100));
  m.append(i);
  return m;
}

function ordinal(n) {
  const tens = n % 100;
  return `${whole(n)}${tens >= 11 && tens <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
}

// What the app said went wrong, as a sentence of the page's. (A site's name keeps its small
// letter; Sora has no arrow.)
function sentence(why) {
  const s = String(why).replace(/\s*→\s*/g, ", ").trim();
  const said = /^(kisk\.app|aion2index\.com)/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?]$/.test(said) ? said : `${said}.`;
}

// Which side a server is on: a square in its colour, and the word.
const sideOf = (s) => el("span", `gk-state lg-side ${s.side.toLowerCase()}`, s.side);

// A button that leads to the settings, where the launcher has a way there.
function settingsButton(className) {
  const way = window.GCInShell && window.GCInShell.settings;
  return way ? button(className, "Open settings", "Settings, General", () => way("general")) : null;
}

// The members from their beginning. (With large letters the whole panel scrolls, not they alone.)
function toTop() {
  $("members").scrollTop = $("pane").scrollTop = 0;
}

// The legion gone to, in sight in the list.
function reveal() {
  const row = $("list").querySelector(".lg-legion.wanted");
  if (!row) return;
  GCKit.show($("view"), row);
}

// Where the keyboard was, when what it was on goes for something that has yet to be read: the
// part of the page ("" for nowhere). (A list drawn anew keeps its place by itself: GCKit.keep.)
let lost = "";
function lose(...ids) {
  const at = document.activeElement;
  const id = at && at !== document.body && ids.find((i) => $(i).contains(at));
  if (id) lost = id;
}
// Given back once that's read: to the first thing to press in what came. Not if it has gone
// elsewhere meanwhile, on this page or in the launcher.
function giveBack() {
  const [state] = open.values();
  if (!lost || busy || (lost === "members" && state && state.busy)) return;
  const was = lost;
  lost = "";
  const at = document.activeElement;
  if ((at && at !== document.body && at.isConnected) || (document.hasFocus && !document.hasFocus())) return;
  const to = was === "again" ? [$("again")] : (was === "members" ? ["members", "legion"] : [$("view").hidden ? "empty" : "list", "crumbs"]).map((id) => $(id).querySelector("button"));
  const first = to.find(Boolean);
  if (first) first.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- drawing

// In the list's place: what there is to say while there's none, and the one thing to do about
// it. `waiting`: it's on its way.
function say(title, why, act, waiting) {
  const empty = $("empty");
  $("view").hidden = !!title;
  empty.hidden = !title;
  empty.className = waiting ? "gk-side lg-waiting" : "gk-empty";
  if (!title) return empty.replaceChildren();
  // (Not kept behind it: what's read next isn't that list, and the keys have no place in it.)
  $("list").replaceChildren();
  if (waiting) return empty.replaceChildren(el("p", "gk-text", title), ...[1, 2, 3, 2, 1, 3].map((n) => el("span", `gk-wait w${n}`)));
  const kids = [el("b", "", title)];
  if (why) kids.push(el("p", "", why));
  if (act) kids.push(act);
  empty.replaceChildren(...kids);
}

// What was last drawn was drawn for this setup.
let drawnFor = "";
function draw() {
  drawnFor = JSON.stringify(setup);
  drawCrumbs();
  const on = !!(setup && setup.enabled);
  $("filter").disabled = !on;
  $("again").disabled = !on || busy;
  $("site").disabled = !on;
  $("filter").placeholder = server ? "Search legions" : "Search servers";
  $("filter").setAttribute("aria-label", $("filter").placeholder);
  drawSource();
  drawCredit();
  drawList();
}

// The sites by the names the app knows them by, as they're said to you.
const SITES = { kisk: "kisk.app", aion2index: "aion2index.com" };

// Whose lists these are, by the members' source: one sentence in sight, the rest opens.
function drawCredit() {
  const elsewhere = setup && setup.members_from === "aion2index";
  $("credit").textContent = elsewhere ? "Legions from kisk.app, seen in the last 30 days. Members from aion2index.com." : "Legions and members from kisk.app, seen in the last 30 days.";
  $("about").textContent = elsewhere
    ? "The legions are from kisk.app's census: the ones its users' addons saw in the last 30 days, so not every legion (aion2index.com has no such list). A legion's members are from aion2index.com's legion page: the characters it has read from the official pages. Each is read when this page shows it, never by itself, and kept for 15 minutes."
    : "The legions and their members are from kisk.app's census: the characters its users' addons saw in the last 30 days, so not every legion or member. Each list is read from its pages when this page shows it, never by itself, and kept for 15 minutes.";
  // The button at the top opens the chosen site's page for what's shown.
  const site = SITES[elsewhere ? "aion2index" : "kisk"];
  $("site").replaceChildren(GCKit.icon("out"), el("span", "", `Open on ${site}`));
  $("site").title = elsewhere ? `Open ${site}'s own page for this server (or its servers) in your browser` : `Open ${site}'s own page for this list in your browser`;
}

// Where a legion's members are read from: a click changes it (kept in the settings).
const SOURCE_TIPS = {
  kisk: "A legion's members from kisk.app's census: the characters its users' addons saw in the last 30 days",
  aion2index: "A legion's members from aion2index.com's legion page: the characters it has read from the official pages, the strongest first, with level and gear score",
};
function drawSource() {
  const box = $("source");
  box.hidden = !(setup && setup.enabled && server);
  if (box.hidden) return box.replaceChildren();
  const kids = setup.sources.map((s) => {
    const b = button("", s, SOURCE_TIPS[s] || "", () => {
      if (setup.members_from !== s) invoke("set_legion_members", { source: s }).catch(() => {});
    });
    b.dataset.value = s;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(setup.members_from === s));
    return b;
  });
  GCKit.keep(box, () => box.replaceChildren(...kids));
}

function drawCrumbs() {
  const kids = [];
  const here = known(server);
  const yours = setup ? known(setup.your_server) : null;
  if (!setup || !setup.enabled) {
    kids.push(el("h2", "gk-title", "Legions"));
  } else if (here) {
    const all = button("gk-link", "All servers", "Every server in kisk.app's census", () => show(null, false));
    all.dataset.key = "all";
    const name = el("h2", "gk-title", here.name);
    name.title = here.name;
    kids.push(all, GCKit.icon("right", "small"), el("span", "gk-note", here.region), GCKit.icon("right", "small"), name, sideOf(here));
    if (yours && yours.id === here.id) kids.push(el("span", "gk-tag", "Your server"));
  } else {
    kids.push(el("h2", "gk-title", "All servers"));
  }
  if (yours && (!here || yours.id !== here.id) && setup.enabled) {
    const back = button("gk-btn small lg-yours", `Your server: ${yours.name}`, `${yours.name}, ${yours.region}, ${yours.side}`, () => show(yours.id, false));
    back.dataset.key = "yours";
    kids.push(back);
  }
  GCKit.keep($("crumbs"), () => $("crumbs").replaceChildren(...kids));
}

function drawList() {
  drawRows();
  drawPane();
}

function drawRows() {
  const list = $("list");
  $("count").textContent = $("count").title = "";
  $("old").hidden = $("tools").hidden = $("cols").hidden = true;
  if (!setup) return;
  if (!setup.enabled) return say("Legion lists are off", "With them on, this page reads a server's legions from kisk.app, and who's in one from aion2index.com or kisk.app, as you open it. The switch is in Settings, General, Legion lists.", settingsButton("gk-btn"));
  const rows = server ? legions : census;
  const what = server ? "legions" : "servers";
  if (failed && !rows) return say(`Couldn't read the ${what}`, sentence(failed), button("gk-btn", "Try again", "Ask kisk.app for this list again", () => show(server, true)));
  if (!rows) return busy ? say(`Asking kisk.app for the ${what}`, "", null, true) : say("");
  if (!rows.length) return say("No legions here lately", "kisk.app's census has none for this server: none of its users' addons has seen one there in the last 30 days.");
  // An older list goes on standing.
  $("old").hidden = !failed;
  $("old-why").textContent = failed ? `${sentence(failed)} Showing the list as last read.` : "";
  $("tools").hidden = false;
  const kids = server ? legionRows(rows) : serverRows(rows);
  if (!kids.length) {
    const clear = button("gk-btn", "Clear search", "", () => {
      $("filter").value = "";
      drawList();
      $("filter").focus();
    });
    return say("Nothing matches", `No ${server ? "legion" : "server or region"} with “${$("filter").value.trim()}” in its name.`, clear);
  }
  say("");
  drawCols();
  list.className = server ? "gk-rows" : "gk-rows lg-regions";
  GCKit.keep(list, () => list.replaceChildren(...kids));
}

// The legions' columns: a click sorts by one.
function drawCols() {
  const cols = $("cols");
  cols.hidden = !server;
  if (!server) return;
  const head = (key, text, title, className = "gk-num") => {
    const h = el("span", className);
    h.setAttribute("aria-sort", sort !== key ? "none" : key === "name" ? "ascending" : "descending");
    const b = button("", text, title, () => {
      sort = key;
      store("legions-sort", key);
      drawList();
    });
    b.dataset.key = key;
    h.append(b);
    return h;
  };
  GCKit.keep(cols, () =>
    cols.replaceChildren(
      el("span", "", "#"),
      head("name", "Legion", "Sort by name", ""),
      head("members", "Members", "Sort by members seen in the last 30 days"),
      head("power", "Power", "Sort by its members' combat power together"),
    ),
  );
}

function serverRows(rows) {
  const want = $("filter").value.trim().toLowerCase();
  const shown = rows.filter((s) => !want || s.name.toLowerCase().includes(want) || s.region.toLowerCase().includes(want));
  $("count").textContent = shown.length < rows.length ? `${whole(shown.length)} of ${plural(rows.length, "server")}` : plural(rows.length, "server");
  const yours = known(setup.your_server);
  const isYours = (s) => !!yours && yours.id === s.id;
  const groups = new Map();
  for (const s of shown) {
    if (!groups.has(s.region)) groups.set(s.region, []);
    groups.get(s.region).push(s);
  }
  const seen = (list) => list.reduce((n, s) => n + s.characters, 0);
  const most = Math.max(...rows.map((s) => s.characters));
  // Your region first, then the busiest; in it your server first, then the busiest.
  const ordered = [...groups.entries()].sort((a, b) => (yours ? (b[0] === yours.region) - (a[0] === yours.region) : 0) || seen(b[1]) - seen(a[1]));
  return ordered.map(([region, list]) => {
    const part = el("li", "lg-region");
    const head = el("div", "gk-part-head");
    head.append(el("h3", "gk-label", region), el("span", "gk-note", `${whole(seen(list))} characters seen`));
    const box = el("ol", "lg-servers");
    list.sort((a, b) => isYours(b) - isYours(a) || b.characters - a.characters || a.name.localeCompare(b.name));
    for (const s of list) {
      const li = el("li");
      const row = button("gk-r gk-pick lg-server", undefined, `${s.name}, ${s.region}, ${s.side}: its legions`, () => show(s.id, false));
      row.dataset.key = `server:${s.id}`;
      const who = el("span", "lg-two-lines");
      const name = el("span", "gk-with");
      name.append(cut(s.name, "who", `${s.name}: its legions`));
      if (isYours(s)) name.append(el("span", "gk-tag", "Your server"));
      who.append(name);
      if (s.strongest) who.append(cut(`Strongest: ${s.strongest}`, "gk-note", `Its strongest legion: ${s.strongest}`));
      const n = el("span", "lg-crowd");
      n.title = `${whole(s.characters)} characters seen in the last 30 days`;
      n.append(el("span", "gk-num main", whole(s.characters)), meter(s.characters / most));
      row.append(who, sideOf(s), n);
      li.append(row);
      box.append(li);
    }
    part.append(head, box);
    return part;
  });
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
  // (Of those kisk lists: one read from the other site has no counts of its.)
  const [listed, seen] = [rows, shown].map((list) => list.filter((l) => !l.unlisted));
  $("count").textContent = want ? `${whole(seen.length)} of ${plural(listed.length, "legion")}` : plural(listed.length, "legion");
  $("count").title = `${plural(seen.reduce((n, l) => n + l.members, 0), "member")} in ${seen.length === 1 ? "it" : "them"}, seen in the last 30 days`;
  const most = Math.max(...rows.map((l) => l.combat_power));
  const kids = [];
  if (missing) {
    const said = missing;
    const note = el("li", "gk-said warn lg-missing");
    note.append(
      el("span", "gk-state warn", `${said} isn't in kisk.app's census for this server: none of its users' addons has seen its members in the last 30 days.`),
      button("gk-btn small", "Read its members from aion2index.com", SOURCE_TIPS.aion2index, () => readElsewhere(said)),
    );
    kids.push(note);
  }
  for (const l of shown) {
    const state = open.get(l.name);
    const li = el("li", "lg-legion" + (state ? " open" : "") + (l.name === wanted ? " wanted" : ""));
    const row = button("gk-r gk-pick lg-line lg-row", undefined, "", () => toggle(l.name));
    row.dataset.key = `legion:${l.name}`;
    if (BESIDE) row.setAttribute("aria-current", String(!!state));
    else row.setAttribute("aria-expanded", String(!!state));
    // (One kisk doesn't list has no place or counts of its: its members say.)
    const all = l.combat_power ? `, ${whole(l.combat_power)} combat power together` : "";
    const title = l.unlisted ? `${l.name} isn't in kisk.app's census: its members are read from aion2index.com` : `${l.name}: ${plural(l.members, "member")}${all}`;
    row.title = title;
    row.append(
      el("span", "gk-num lg-rank", l.unlisted ? "–" : String(l.rank)),
      cut(l.name, "who", title),
      el("span", "gk-num", l.unlisted ? "" : whole(l.members)),
      el("span", "gk-num main", l.combat_power ? fmt(l.combat_power) : ""),
      meter(most ? l.combat_power / most : 0, "lg-share"),
    );
    li.append(row);
    if (state && !BESIDE) li.append(memberList(l, state));
    kids.push(li);
  }
  return kids;
}

// ---------------------------------------------------------------- the legion picked

// The legion picked, in the panel beside the list (inside the launcher).
function drawPane() {
  if (!BESIDE) return;
  drawnNarrow = null;
  const pane = $("pane");
  // (With no list to pick from, what's said of that has the whole width, as the servers have.)
  const alone = !setup || !setup.enabled || !server || (legions ? !legions.length : !!failed);
  pane.hidden = alone;
  $("body").classList.toggle("one", alone);
  const [name] = open.keys();
  const legion = !alone && name != null && legions ? legions.find((l) => l.name === name) || null : null;
  const state = legion ? open.get(legion.name) : null;
  const read = state && state.members && state.members.length ? state : null;
  $("legion").parentElement.classList.toggle("none", !legion);
  GCKit.keep($("legion"), () => $("legion").replaceChildren(...(legion ? legionHead(legion, state) : noLegion())));
  drawClasses(read);
  drawMakeup(read);
  GCKit.keep($("members"), () => $("members").replaceChildren(...(legion ? [memberList(legion, state)] : glance())));
  giveBack();
}

const noLegion = () => [el("h2", "gk-title", "Pick a legion"), el("p", "gk-text", `Who's in it shows here, read from ${SITES[setup && setup.members_from] || "its site"} as you pick it.`)];

// Its place on the server, its name, and three figures, each with whose count it is.
function legionHead(legion, state) {
  const place = el("div", "gk-part-head");
  if (legion.unlisted) place.append(el("span", "gk-label", "Not listed"), el("span", "gk-note", "kisk.app's census doesn't have it: read from aion2index.com"));
  else if (!legion.combat_power) place.append(el("span", "gk-label", "Not ranked"), el("span", "gk-note", "its combat power isn't known"));
  else {
    const listed = legions.filter((l) => !l.unlisted);
    place.append(el("span", "gk-label", `${ordinal(listed.filter((l) => l.combat_power > legion.combat_power).length + 1)} of ${whole(listed.length)}`), el("span", "gk-note", "by combat power"));
  }
  const name = el("h2", "gk-title", legion.name);
  name.title = legion.name;
  const site = SITES[state.source] || "kisk.app";
  const out = button("gk-btn quiet lg-out", undefined, `Open this legion's page on ${site} in your browser`, () => {
    if (state.source === "aion2index") invoke("open_aion2index", { server, class: null, page: 1, legion: legion.name }).catch(() => {});
    else invoke("open_kisk", { server, legion: legion.name }).catch(() => {});
  });
  out.dataset.key = "out";
  out.append(GCKit.icon("out"), el("span", "", "Open its page"));
  const figs = el("div", "gk-figs few");
  if (!legion.unlisted) {
    figs.append(
      fig(whole(legion.members), "Members", "by kisk.app", "Its members seen by kisk.app's users' addons in the last 30 days"),
      fig(legion.combat_power ? fmt(legion.combat_power) : "–", "Combat power", "all together", legion.combat_power ? `${whole(legion.combat_power)} combat power, its members' together, by kisk.app` : "Not known"),
    );
  }
  if (state.members) figs.append(fig(whole(state.members.length), "Listed here", `by ${site}`, state.source === "aion2index" ? "The members aion2index.com has read from the official pages" : "The members kisk.app's page lists"));
  return [place, name, out, figs];
}

// How many of each class, the most first, and what they have on average.
function classesOf(members) {
  const all = new Map();
  for (const m of members) {
    const c = all.get(m.class) || { name: m.class, count: 0, power: 0, known: 0 };
    c.count += 1;
    if (m.combat_power) (c.power += m.combat_power), (c.known += 1);
    all.set(m.class, c);
  }
  return [...all.values()].sort((a, b) => b.count - a.count || className(a.name).localeCompare(className(b.name)));
}
const className = (name) => classWord(name) || "Class not known";

// Only the members of a class, or everyone again: more than one can be picked.
function only(state, name) {
  if (!state.only.delete(name)) state.only.add(name);
  toTop();
  drawPane();
}

function drawClasses(state) {
  const box = $("classes");
  const all = state ? classesOf(state.members) : [];
  // (Of one class there's nothing to choose.)
  box.hidden = all.length < 2;
  const kids = box.hidden ? [] : all.map((c) => {
    const b = button("gk-chip", undefined, `Show only: ${className(c.name)}`, () => only(state, c.name));
    b.dataset.key = `class:${c.name}`;
    b.setAttribute("aria-pressed", String(state.only.has(c.name)));
    b.append(el("span", "", className(c.name)), el("span", "gk-count", String(c.count)));
    return b;
  });
  GCKit.keep(box, () => box.replaceChildren(...kids));
}

// The middle one of some numbers.
function middle(list) {
  const l = [...list].sort((a, b) => a - b);
  const at = l.length >> 1;
  return l.length % 2 ? l[at] : (l[at - 1] + l[at]) / 2;
}

// In a wide window: the classes as rows (a click shows only those, as the chips do), and what a
// member has.
function drawMakeup(state) {
  const box = $("makeup");
  box.hidden = !state;
  if (!state) return box.replaceChildren();
  const all = classesOf(state.members);
  const head = el("div", "gk-part-head");
  head.append(el("h3", "gk-label", "Classes"), el("span", "gk-note", `of the ${whole(state.members.length)} listed`));
  const rows = el("div", "gk-rows");
  const heads = el("div", "gk-rhead lg-class-line");
  const average = el("span", "gk-num", "Average");
  average.title = "The average combat power of its members";
  heads.append(el("span", "", "Class"), el("span"), el("span", "gk-num", "Count"), average);
  rows.append(heads);
  for (const c of all) {
    const row = button("gk-r gk-pick lg-class-line", undefined, `Show only: ${className(c.name)}`, () => only(state, c.name));
    row.dataset.key = `class:${c.name}`;
    row.setAttribute("aria-pressed", String(state.only.has(c.name)));
    row.append(cut(className(c.name), "who", `Show only: ${className(c.name)}`), meter(c.count / all[0].count), el("span", "gk-num main", String(c.count)), el("span", "gk-num", c.known ? fmt(c.power / c.known) : "–"));
    rows.append(row);
  }
  const kids = [head, rows];
  const has = (key) => state.members.map((m) => m[key]).filter(Boolean);
  const [power, gear] = [has("combat_power"), has("gear_score")];
  const mean = (l) => l.reduce((n, x) => n + x, 0) / l.length;
  const figs = el("div", "gk-figs");
  if (power.length) figs.append(fig(fmt(mean(power)), "Combat power", "on average", "The average combat power of the members listed"), fig(fmt(middle(power)), "Combat power", "in the middle", "Half of the members listed have more combat power, half less"));
  if (gear.length) figs.append(fig(whole(mean(gear)), "Gear score", "on average", "The average gear score of the members listed"), fig(whole(Math.max(...gear)), "Gear score", "at the most", "The highest gear score of the members listed"));
  if (figs.firstChild) kids.push(el("h3", "gk-label", "A member has"), figs);
  GCKit.keep(box, () => box.replaceChildren(...kids));
}

// With none picked: the server from the list already read. Nothing is asked for it.
// (Twenty where the window is wide, twelve else: legions.css.)
const GLANCE_ROWS = 20;
const GLANCE_LEAST = 10;
function glance() {
  const listed = (legions || []).filter((l) => !l.unlisted);
  if (!listed.length) return [];
  const members = listed.reduce((n, l) => n + l.members, 0);
  const power = listed.reduce((n, l) => n + l.combat_power, 0);
  const box = el("div", "gk-side lg-glance");
  const head = el("div", "gk-part-head");
  head.append(el("h3", "gk-label", "At a glance"), el("span", "gk-note", known(server) ? known(server).name : ""));
  const figs = el("div", "gk-figs few");
  figs.append(
    fig(whole(listed.length), listed.length === 1 ? "Legion" : "Legions", "by kisk.app", "The legions kisk.app's users' addons saw in the last 30 days"),
    fig(whole(members), "Members", "in all of them", "The members seen in the last 30 days, all legions together"),
    fig(members ? fmt(power / members) : "–", "Combat power", "per member", "The legions' combat power together, shared by their members"),
  );
  box.append(head, figs);
  const lists = el("div", "lg-tops");
  // A list of legions that isn't the one at the left: a click picks one, as there.
  const top = (label, note, tip, rows, value, title) => {
    if (rows.length < 2) return;
    const part = el("div", "gk-part");
    const said = el("div", "gk-part-head");
    said.append(el("h3", "gk-label", label), el("span", "gk-note", note));
    said.title = tip;
    const list = el("div", "gk-rows");
    for (const l of rows.slice(0, GLANCE_ROWS)) {
      const row = button("gk-r gk-pick lg-top-line", undefined, `${l.name}: ${title(l)}`, () => {
        wanted = l.name;
        toggle(l.name);
        reveal();
        // (This row is gone: the keys go on from the legion's own.)
        const at = $("list").querySelector(".lg-legion.wanted .lg-row");
        if (at) at.focus({ preventScroll: true });
      });
      row.dataset.key = `${label}:${l.name}`;
      row.append(cut(l.name, "who", `${l.name}: ${title(l)}`), el("span", "gk-num main", value(l)));
      list.append(row);
    }
    part.append(said, list);
    lists.append(part);
  };
  const each = (l) => l.combat_power / l.members;
  top("Most members", "", "The legions with the most members seen in the last 30 days", [...listed].sort((a, b) => b.members - a.members || b.combat_power - a.combat_power), (l) => whole(l.members), (l) => plural(l.members, "member"));
  top("Best average", `power, ${GLANCE_LEAST} members or more`, `The combat power of a member on average, of the legions with ${GLANCE_LEAST} members or more`, listed.filter((l) => l.members >= GLANCE_LEAST && l.combat_power).sort((a, b) => each(b) - each(a)), (l) => fmt(each(l)), (l) => `${whole(each(l))} combat power a member, of ${whole(l.members)}`);
  if (lists.firstChild) box.append(lists);
  return [box];
}

// ---------------------------------------------------------------- its members

// (panel.js has the words of it, ago(); this is how long that is, in seconds, to sort by.)
function age(text) {
  const m = agoParts(text);
  return m ? Number(m[1]) * AGO[m[2].toLowerCase()][1] : Infinity;
}

// The members' columns. `more`: only aion2index has it. `up`: what's first when it's sorted by
// (a name's A, the one read last), where it isn't the most.
const COLUMNS = [
  { key: "name", text: "Character", left: true, up: true, of: (m) => m.name || "" },
  { key: "class", text: "Class", left: true, up: true, of: (m) => classWord(m.class) || "" },
  { key: "level", text: "Lv", title: "Level", more: true, of: (m) => m.level || 0, say: (m) => (m.level ? String(m.level) : "–") },
  { key: "gear", text: "Gear", title: "Gear score", more: true, of: (m) => m.gear_score || 0, say: (m) => (m.gear_score ? whole(m.gear_score) : "–") },
  { key: "power", text: "Power", title: "Combat power", main: true, of: (m) => m.combat_power || 0, say: (m) => (m.combat_power ? whole(m.combat_power) : "–") },
  { key: "updated", text: "Read", title: "How long ago aion2index.com last read them from the official pages", more: true, up: true, of: (m) => age(m.updated) },
];

// Sorted as you said, or by power where the column it was isn't there (kisk has fewer).
function sorted(members, columns) {
  const by = columns.some((c) => c.key === memberSort.key) ? memberSort : { key: "power", dir: -1 };
  const of = columns.find((c) => c.key === by.key).of;
  const compare = (a, b) => {
    const [x, y] = [of(a), of(b)];
    // (What isn't known is last, either way round.)
    const [none, nor] = [!x || x === Infinity, !y || y === Infinity];
    if (none || nor) return none - nor;
    return (typeof x === "string" ? x.localeCompare(y) : x === y ? 0 : x < y ? -1 : 1) * by.dir;
  };
  // (Those equal in it: the strongest first.)
  return [[...members].sort((a, b) => compare(a, b) || (b.combat_power || 0) - (a.combat_power || 0)), by];
}

// Where the panel is narrow (legions.css says when) these have no column of their own: they
// stand under the name, and their heads beside its head.
const UNDER = ["class", "updated"];
const narrow = () => !!window.getComputedStyle && getComputedStyle($("members")).getPropertyValue("--under").trim() === "1";
// How the members on show were drawn (null: there are none, or they have no such columns).
let drawnNarrow = null;
// (The window made another size, or the letters: by the head over the members, which has the
// panel's width and the letters' height.)
if (BESIDE && window.ResizeObserver) new ResizeObserver(() => {
  if (drawnNarrow !== null && !$("pane").hidden && narrow() !== drawnNarrow) GCKit.redraw(drawPane);
}).observe($("legion").parentElement);

// A column's head, with those of the columns that stand under it.
function memberHead(column, by, under) {
  const h = el("th", `lg-c-${column.key}${column.left ? " left" : ""}`);
  const say = (box, c) => {
    box.setAttribute("aria-sort", by.key !== c.key ? "none" : by.dir > 0 ? "ascending" : "descending");
    const b = button("", c.text, `${c.title ? `${c.title}. ` : ""}Click to sort by it`, () => {
      memberSort = by.key === c.key ? { key: c.key, dir: -by.dir } : { key: c.key, dir: c.up ? 1 : -1 };
      drawList();
    });
    b.dataset.key = `sort:${c.key}`;
    box.append(b);
    return box;
  };
  if (!under.length) return say(h, column);
  const all = el("div", "lg-heads");
  all.append(...[column, ...under].map((c) => say(el("span"), c)));
  h.append(all);
  return h;
}

function memberRow(m, columns, legion) {
  const row = el("tr", "lg-member");
  for (const c of columns) {
    if (c.key === "name") {
      const td = el("td", "who");
      td.append(cut(m.name || "Unnamed", "lg-name"));
      // (Where the panel is narrow the class and when they were read stand under the name.)
      const under = [classWord(m.class), ago(m.updated)].filter(Boolean).join(", ");
      if (under) td.append(cut(under, "gk-note lg-under"));
      row.append(td);
    } else if (c.key === "class") {
      const td = el("td", "text lg-c-class");
      td.append(cut(classWord(m.class) || "–", "", className(m.class)));
      row.append(td);
    } else if (c.key === "updated") {
      const td = el("td", "lg-c-updated");
      td.append(cut(ago(m.updated) || "–", "", m.updated ? `aion2index.com last read them ${m.updated}` : "Not known"));
      row.append(td);
    } else row.append(el("td", `lg-c-${c.key}${c.main ? " main" : ""}`, c.say(m)));
  }
  if (!setup.inspect) return row;
  const last = el("td", "lg-c-eye");
  if (m.name) {
    // (What the row says of them goes along: the inspect page shows it at once.)
    const hint = { class: m.class || null, level: m.level || null, gear_score: m.gear_score || null, combat_power: m.combat_power || null, legion: legion.name };
    const eye = button("gk-btn square row lg-eye", undefined, `Inspect ${m.name}: looks them up in the official character index. Ctrl+click: in a new window`, () =>
      invoke("open_inspect", { name: m.name, server, hint }).catch(() => {}),
    );
    eye.setAttribute("aria-label", `Inspect ${m.name}`);
    // (eager.js: looked up as the pointer rests on the eye, ahead of the click; and Ctrl+click.)
    eye.dataset.look = m.name;
    eye.dataset.lookServer = String(server);
    eye.dataset.lookHint = JSON.stringify(hint);
    eye.dataset.key = `eye:${m.name}`;
    eye.append(GCKit.icon("eye"));
    last.append(eye);
  }
  row.append(last);
  return row;
}

function memberList(legion, state) {
  const box = el("div", "lg-members");
  const site = SITES[state.source] || "kisk.app";
  if (state.busy) {
    const wait = el("div", "gk-side lg-waiting");
    wait.append(el("p", "gk-text", `Asking ${site} for its members`), ...[2, 1, 3, 2, 1].map((n) => el("span", `gk-wait w${n}`)));
    box.append(wait);
    return box;
  }
  if (state.error) {
    const said = el("div", "gk-empty");
    const again = button("gk-btn", "Try again", `Ask ${site} for its members again`, () => toggle(legion.name, true));
    again.dataset.key = "again";
    said.append(el("b", "", "Couldn't read its members"), el("p", "", sentence(state.error)), again);
    box.append(said);
    return box;
  }
  const elsewhere = state.source === "aion2index";
  if (!state.members.length) {
    const none = el("div", "gk-empty");
    none.append(el("b", "", "No members listed"), el("p", "", elsewhere ? "aion2index.com hasn't read anyone in it yet. Someone joins its list when it reads them." : "None of kisk.app's users' addons has seen one in the last 30 days."));
    box.append(none);
    return box;
  }
  const columns = COLUMNS.filter((c) => !c.more || elsewhere);
  const shown = state.only.size ? state.members.filter((m) => state.only.has(m.class)) : state.members;
  const [rows, by] = sorted(shown, columns);
  drawnNarrow = elsewhere ? narrow() : null;
  const under = drawnNarrow ? columns.filter((c) => UNDER.includes(c.key)) : [];
  const beside = columns.filter((c) => !under.includes(c));
  const table = el("table", `gk-table lg-table${elsewhere ? " wide" : ""}`);
  const top = el("thead");
  const heads = el("tr");
  heads.append(...beside.map((c) => memberHead(c, by, c.key === "name" ? under : [])));
  if (setup.inspect) {
    const eye = el("th", "lg-c-eye");
    eye.setAttribute("aria-label", "Inspect");
    heads.append(eye);
  }
  top.append(heads);
  const body = el("tbody");
  body.append(...rows.map((m) => memberRow(m, beside, legion)));
  table.append(top, body);
  box.append(table);
  const said = [];
  if (shown.length < state.members.length) said.push(`Showing ${whole(shown.length)} of ${whole(state.members.length)}.`);
  said.push(elsewhere ? `${whole(state.members.length)} read by aion2index.com. Someone joins its list when it reads them.` : `${whole(state.members.length)} seen by kisk.app's users' addons in the last 30 days.`);
  if (!setup.inspect) said.push("Character lookups are off, so there's no eye to open one with. The switch is in Settings, General.");
  const foot = el("div", "lg-members-foot");
  foot.append(el("p", "gk-note", said.join(" ")));
  const way = setup.inspect ? null : settingsButton("gk-btn small");
  if (way) foot.append(way);
  box.append(foot);
  return box;
}

// ---------------------------------------------------------------- wiring

$("filter").addEventListener("input", () => {
  missing = "";
  drawList();
});
// Esc clears the search first (the browser does that); with none it's panel.js's, back a page.
$("filter").addEventListener("keydown", (e) => {
  if (BESIDE && e.key === "Escape" && e.target.value) e.stopPropagation();
});
$("again").addEventListener("click", () => show(server, true));
$("site").addEventListener("click", () => {
  if (setup && setup.members_from === "aion2index") invoke("open_aion2index_servers", { server: server || null }).catch(() => {});
  else invoke("open_kisk", { server, legion: null }).catch(() => {});
});
tauri.event.listen("legions-changed", () => load(false));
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
// The eye goes with character lookups (the inspect page's own switch).
tauri.event.listen("inspect-changed", () => refresh());
// Your server may have become known since the page was last shown.
window.addEventListener("focus", () => refresh());
// Shown again, or left, inside the launcher (inshell.js). Left, where you are is kept for as
// long as the app runs: the launcher lets go of pages you haven't been on for a while.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return refresh().then(takeUp);
  if (!started) return;
  try {
    sessionStorage.setItem("legions-at", JSON.stringify({ server, legion: [...open.keys()][0] || "" }));
  } catch {
    // Not kept: it opens on your server.
  }
});
// What was put off as the page was left. (Not when something else is to be shown first.)
function takeUp() {
  const put = later;
  if (!put || document.hidden) return;
  later = null;
  if (!setup || !setup.enabled || !setup.showing || starting) return;
  if (put.server !== server || !legions) goTo(put.server, put.legion);
  else if (!open.has(put.legion)) toggle(put.legion);
}
function leftAt() {
  try {
    return JSON.parse(sessionStorage.getItem("legions-at"));
  } catch {
    return null;
  }
}

async function refresh() {
  const s = await invoke("legions_setup").catch(() => null);
  if (!s) return;
  const was = setup;
  setup = s;
  // The page's first time shown: its first list. (Asked for once, however many things say
  // it's up at the same moment: each would be a request to kisk.app.)
  if (!started && s.enabled && s.showing) {
    if (starting) return;
    starting = true;
    return load(true).finally(() => (starting = false));
  }
  if (was && was.enabled !== s.enabled) return load(false);
  // (Only when something changed: the click that brings the focus back is often on a row, and
  // a row made anew under the pointer never gets that click.)
  if (JSON.stringify(s) !== drawnFor) GCKit.redraw(draw);
}

refresh();
