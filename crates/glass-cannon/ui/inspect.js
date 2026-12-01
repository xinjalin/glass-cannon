// The inspect window: a character as the official Aion 2 character index shows them.
// Who they are, what they wear (each piece with its lines, the skills it raises, its
// stones), their stats, titles, Daevanion boards, pet, wings and skills.
//
// A look is asked for here and made by the app (inspect.rs): by a search (a name and a
// server), a click on one of your party, or the eye on a row of the meter's party view,
// which opens this window on them. Nothing is asked until then (or a moment before: see
// eager.js). The pieces' details come
// a few at a time after the character, and fill in as they arrive.
//
// A piece with lines of its own gets a grade (the app's grades.rs): how close its lines
// come to what Korea's top players of the class carry on that slot, as kisk.app grades,
// from cielui.com's counts. Each line shows the share of them carrying it. The grades
// are against their PvE gear, their PvP gear or all of it: [pve] [pvp] [all], kept as a
// setting. Swapping asks the index nothing (the pieces are kept).
//
// How a piece is scored is a choice too ([kisk] [aion2index], kept as a setting): as
// kisk.app grades, against the best piece of the slot, counting each line's share and
// roll; or as aion2index.com scores, against the best lines the piece can hold as it
// is, each line counting whole, three quarters or nothing, whatever it rolled.
//
// [upgrades] turns the same sums around: the pieces with the most to gain first, and
// for each what to do (the app's plan): which lines to reroll and what to hope for,
// room for another line, binding, empty stone slots, enchants left.
//
// [daevanion] shows their Daevanion boards node by node: the boards with how far each
// is open, the one picked as its grid (a node's hover says what it gives), what that
// board's open nodes give, and what all the boards give together. The boards' nodes
// are asked for when the tab is first opened on a character, one board at a time.
//
// The star by a character's name keeps them as a favourite (on this computer): the
// favourites sit under the search, each a click to look up again, a line of them or
// all of them (where each has an × to take it off), dragged into your own order.
//
// Everything from the index is set with textContent, never innerHTML; images are only
// the addresses the app let through (NC's image hosts).

let setup = null;
let character = null;
// Each piece's detail by slot: what the index said, or { error }.
let pieces = {};
// The look in flight: a later one makes an earlier one's answers stale.
let asked = 0;
let busy = false;
let lastLook = null;
// Why nobody is shown, when there's a reason to give (a look that failed, your own
// character not known yet): said in place of the hint, until the next look.
let whyNobody = "";
// How many of the class's top players the grades are counted over ({ mode, players }).
let against = null;
// Which of the views shows: the character ("sheet"), their upgrades, their Daevanion or
// them beside another. Someone new opens on their sheet (see look).
let tab = "sheet";
// Each Daevanion board's nodes by the board's ID: what the index said, or { error };
// whether they've been asked for (for this character), and the board picked.
let boards = {};
let boardsAsked = false;
let board = 0;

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

const grade = (g) => (g ? ` grade-${String(g).toLowerCase().replace(/[^a-z]/g, "")}` : "");

function image(url, className) {
  if (!url) return el("span", `${className} blank`);
  const img = el("img", className);
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  // One that doesn't load leaves its frame, not a broken picture.
  img.addEventListener("error", () => img.replaceWith(el("span", `${className} blank`)));
  return img;
}

function section(title, note) {
  const s = el("section", "in-sec");
  const h = el("h2", "in-head", title);
  if (note) h.append(el("span", "note", note));
  s.append(h);
  return s;
}

// ---------------------------------------------------------------- the search

function drawSearch() {
  const select = $("server");
  const now = Number(select.value) || (lastLook && lastLook.server) || setup.your_server || Number(stored("inspect-server")) || 0;
  select.replaceChildren();
  // Your own region first (the region of the server last looked at, or yours), then the rest.
  const mine = (setup.servers.find((s) => s.id === now) || {}).region;
  const groups = new Map();
  for (const s of setup.servers) {
    const key = `${s.region} · ${s.side}`;
    if (!groups.has(key)) groups.set(key, { region: s.region, list: [] });
    groups.get(key).list.push(s);
  }
  const ordered = [...groups.entries()].sort((a, b) => (b[1].region === mine) - (a[1].region === mine));
  if (!now) select.append(new Option("server…", ""));
  for (const [label, g] of ordered) {
    const og = document.createElement("optgroup");
    og.label = label;
    for (const s of g.list) og.append(new Option(s.name, String(s.id)));
    select.append(og);
  }
  if (now) select.value = String(now);

  const party = $("party");
  const others = setup.enabled ? setup.party : [];
  party.hidden = !others.length;
  party.replaceChildren();
  if (others.length) {
    party.append(el("span", "note", "your group"));
    for (const m of others) {
      const b = el("button", "in-chip", m.name);
      b.type = "button";
      b.title = `Look ${m.name} up`;
      // (eager.js: looked up as the pointer rests on the name, ahead of the click.)
      b.dataset.look = m.name;
      b.dataset.lookServer = String(m.server);
      b.addEventListener("click", () => look(m.name, m.server));
      party.append(b);
    }
  }
  drawFavourites();
  compareRefresh();
  // The search: there when it's on (find.js), and drawn again if it's open.
  $("find").hidden = !setup.search;
  if (!setup.search) finderClose();
  drawFinder();
  for (const id of ["name", "server", "go"]) $(id).disabled = !setup.enabled;
  if (!setup.enabled) say("character lookups are off · settings → general → character lookups");
  else if (!character && !busy) say(whyNobody || "look a character up by name, or click the eye on a row of the meter's party view");
}

// The favourites: a chip each, the newest first until you drag them into an order of
// your own. One line of them shows, with a button for the rest; with all of them
// showing, each has an × to take it off.
let favsOpen = stored("inspect-favs-open") === "1";
// A chip is being dragged: the row isn't redrawn under it.
let sorting = false;

function drawFavourites() {
  if (sorting) return;
  const box = $("favs");
  const favs = setup.enabled ? [...(setup.favourites || [])].reverse() : [];
  box.hidden = !favs.length;
  box.classList.toggle("open", favsOpen);
  box.replaceChildren();
  if (!favs.length) return;
  const list = el("div", "in-fav-list");
  for (const f of favs) list.append(favChip(f));
  const more = el("button", "in-fav-more");
  more.type = "button";
  more.setAttribute("aria-expanded", String(favsOpen));
  more.addEventListener("click", () => {
    favsOpen = !favsOpen;
    store("inspect-favs-open", favsOpen ? "1" : "0");
    drawFavourites();
  });
  box.append(el("span", "note", "favourites"), list, more);
  dragToOrder(list);
  fitFavourites();
}

function favChip(f) {
  const where = setup.servers.find((s) => s.id === f.server);
  const chip = el("span", "in-fav-chip");
  chip.dataset.name = f.name;
  chip.dataset.server = String(f.server);
  const b = el("button", "in-chip", f.name);
  b.type = "button";
  b.title = `Look ${f.name} up` + (where ? ` (${where.name} · ${where.region})` : "") + " · drag to move";
  b.dataset.look = f.name;
  b.dataset.lookServer = String(f.server);
  b.addEventListener("click", () => look(f.name, f.server));
  chip.append(b);
  if (favsOpen) {
    const x = el("button", "in-chip-x", "×");
    x.type = "button";
    x.title = `Take ${f.name} off your favourites`;
    x.setAttribute("aria-label", x.title);
    x.addEventListener("click", () => unfavourite(f));
    chip.append(x);
  }
  return chip;
}

// What the button after the favourites says: how many the one line leaves out, or that
// they can be edited, or that you're done. Run again when the window's width changes.
function fitFavourites() {
  const box = $("favs");
  const list = box.querySelector(".in-fav-list");
  const more = box.querySelector(".in-fav-more");
  if (!list || !more || !list.firstChild) return;
  if (favsOpen) {
    list.style.maxHeight = "";
    more.textContent = "[done]";
    more.title = "Back to one line of them";
    return;
  }
  const first = list.firstChild;
  // One line is one chip high, whatever the font.
  if (first.offsetHeight) list.style.maxHeight = `${first.offsetHeight}px`;
  const below = [...list.children].filter((c) => c.offsetTop > first.offsetTop + 2).length;
  more.textContent = below ? `[+${below} more]` : "[edit]";
  more.title = (below ? `All ${list.children.length} of your favourites` : "Your favourites") + ": take one off with its ×";
}
new ResizeObserver(() => fitFavourites()).observe($("favs"));

// The star in the header follows a favourite taken off from the row.
function restar() {
  const shown = document.querySelector("#who .in-fav");
  if (shown && character) shown.replaceWith(star(character));
}

async function unfavourite(f) {
  try {
    setup.favourites = await invoke("set_inspect_favourite", { name: f.name, server: f.server, on: false });
  } catch {
    return;
  }
  drawFavourites();
  restar();
}

// Drag a favourite to move it among the others: it takes the place of the one the
// pointer is over (before it from its left half, after it from its right), and the
// order is kept when it's let go. Done with the pointer's own events: the app's
// windows take the browser's drag and drop for dropped files.
function dragToOrder(list) {
  let drag = null;
  let dragged = false;
  list.addEventListener("pointerdown", (e) => {
    const chip = e.button === 0 && !e.target.closest(".in-chip-x") ? e.target.closest(".in-fav-chip") : null;
    drag = chip && list.children.length > 1 ? { chip, x: e.clientX, y: e.clientY, id: e.pointerId, moving: false } : null;
  });
  list.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moving) {
      // A click with a shaky hand isn't a drag.
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.moving = sorting = true;
      // So the drag goes on when the pointer leaves the row.
      try {
        list.setPointerCapture(e.pointerId);
      } catch {}
      list.classList.add("sorting");
      drag.chip.classList.add("dragging");
    }
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const over = under && under.closest(".in-fav-chip");
    if (!over || over === drag.chip || over.parentNode !== list) return;
    const r = over.getBoundingClientRect();
    list.insertBefore(drag.chip, e.clientX > r.left + r.width / 2 ? over.nextSibling : over);
  });
  const end = async (e, keep) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moving;
    drag = null;
    if (!moved) return;
    // The click that follows letting go isn't a look.
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    if (keep) {
      // Kept the newest last, shown the newest first.
      const order = [...list.children].map((c) => ({ name: c.dataset.name, server: Number(c.dataset.server) })).reverse();
      try {
        setup.favourites = await invoke("order_inspect_favourites", { order });
      } catch {
        // They changed meanwhile (the star, another click): as they are now.
        const fresh = await invoke("inspect_setup").catch(() => null);
        if (fresh) setup.favourites = fresh.favourites;
      }
    }
    sorting = false;
    drawFavourites();
  };
  list.addEventListener("pointerup", (e) => end(e, true));
  list.addEventListener("pointercancel", (e) => end(e, false));
  list.addEventListener(
    "click",
    (e) => {
      if (!dragged) return;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}

const isFavourite = (c) => (setup.favourites || []).some((f) => f.server === c.server && f.name.toLowerCase() === c.name.toLowerCase());

// The star by the name: on for a favourite; a click keeps them or lets them go.
function star(c) {
  const on = isFavourite(c);
  const b = el("button", "in-fav" + (on ? " on" : ""), on ? "★" : "☆");
  b.type = "button";
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? `${c.name} is a favourite · click to take them off` : `Keep ${c.name} as a favourite, to look up again with a click`;
  b.addEventListener("click", async () => {
    try {
      setup.favourites = await invoke("set_inspect_favourite", { name: c.name, server: c.server, on: !on });
    } catch (e) {
      b.title = String(e);
      return;
    }
    b.replaceWith(star(c));
    drawFavourites();
  });
  return b;
}

function say(text) {
  const empty = $("empty");
  empty.hidden = !text;
  empty.textContent = text || "";
  $("view").hidden = !!text;
}

// `first`: the page's own load, which looks up whoever the window was opened on.
async function load(first) {
  setup = await invoke("inspect_setup").catch(() => null);
  if (!setup) return;
  if (!setup.enabled) {
    character = null;
    asked++;
  }
  drawSearch();
  const t = setup.target;
  if (first === true && t && setup.enabled && !lastLook) look(t.name, t.server);
}

// ---------------------------------------------------------------- a look

// Someone new, the moment they're asked for: their name, their server and whatever the
// list they were clicked in said of them (`hint`: class, level, gear score, combat
// power, legion), over the outline of a sheet. The index's answer takes its place.
function drawAhead(name, server, hint) {
  const h = hint || {};
  $("empty").hidden = true;
  $("view").hidden = false;
  $("view").classList.add("in-loading");
  const who = $("who");
  who.replaceChildren();
  const text = el("div", "in-who-text");
  const named = el("span", "in-name-row");
  named.append(el("span", "in-name", name), star({ name, server: Number(server) }));
  const at = setup.servers.find((s) => s.id === Number(server));
  const sub = el("span", "in-sub", [h.class, h.level ? `level ${h.level}` : "", h.legion, at && at.name, at && at.region].filter(Boolean).join(" · "));
  text.append(named, sub);
  const nums = el("div", "in-nums");
  for (const [label, value, title] of [
    ["cp", h.combat_power, "Combat power, as the list you clicked them in had it"],
    ["gs", h.gear_score, "Gear score, as the list you clicked them in had it"],
  ]) {
    if (!value) continue;
    const n = el("span", "in-num");
    n.append(el("span", "stat-tag", label), Number(value).toLocaleString("en-US"));
    n.title = title;
    nums.append(n);
  }
  who.append(image("", "in-portrait"), text, nums);
}

// `keep`: the tab stays as it is, though it's someone else (compare's [swap]).
// `hint`: what's already known of them, to show while the index is asked.
async function look(name, server, fresh = false, keep = false, hint = null) {
  name = String(name || "").trim();
  if (!name || !server) return;
  // Someone other than the character shown opens on their sheet, wherever the last
  // one was left; the same one asked for again (↻) stays where they are.
  const same = character && character.server === Number(server) && character.name.toLowerCase() === name.toLowerCase();
  if (!same && !keep) {
    tab = "sheet";
    $("view").scrollTop = 0;
  }
  // (find.js: the search's list gives way to who was picked from it.)
  finderClose();
  const mine = ++asked;
  busy = true;
  whyNobody = "";
  lastLook = { name, server };
  $("name").value = name;
  $("server").value = String(server);
  store("inspect-server", String(server));
  $("again").hidden = true;
  // The one shown, asked for again, stays up meanwhile; someone new has their name and
  // what's known of them up at once. (A blank window saying "looking up" was all there
  // was to see for the second or two the index takes.)
  $("when").textContent = same ? "asking again…" : "asking the index…";
  if (!same || $("view").hidden) drawAhead(name, server, hint);
  let c;
  try {
    c = await invoke("inspect_lookup", { name, server, fresh });
  } catch (e) {
    if (mine !== asked) return;
    busy = false;
    character = null;
    whyNobody = String(e);
    say(whyNobody);
    return;
  }
  if (mine !== asked) return;
  busy = false;
  character = c;
  pieces = {};
  flipped.clear();
  boards = {};
  boardsAsked = false;
  board = 0;
  against = null;
  // (With the Daevanion tab up, this asks for the boards too: see drawTabs.)
  draw();
  loadAgainst(mine);
  await loadPieces(mine);
}

// How many of a character's pieces are asked for at once (the app asks the index for
// as many at a time, whoever asks: inspect.rs).
const PIECES_AT_ONCE = 3;

// A character's pieces' details, a few at a time in the order worn (the ones the app
// has already come at once, graded as now chosen). `live()`: they're still wanted;
// `got(piece, detail)`: one came, or { error }.
async function readPieces(c, live, got) {
  const queue = [...c.gear];
  const one = async () => {
    while (queue.length && live()) {
      const p = queue.shift();
      let detail;
      try {
        detail = await invoke("inspect_piece", { key: c.key, server: c.server, slot: p.slot });
      } catch (e) {
        detail = { error: String(e) };
      }
      if (!live()) return;
      got(p, detail);
    }
  };
  await Promise.all(Array.from({ length: PIECES_AT_ONCE }, one));
}

function loadPieces(mine) {
  return readPieces(
    character,
    () => mine === asked,
    (p, detail) => {
      pieces[p.slot] = detail;
      drawPiece(p);
      drawOverall();
      drawUpgrades();
    },
  );
}

async function loadAgainst(mine) {
  const a = await invoke("inspect_against", { class: character.class }).catch(() => null);
  if (mine !== asked) return;
  against = a;
  drawGrading();
}

// ---------------------------------------------------------------- grades

const MODE_NAMES = { pve: "the PvE gear", pvp: "the PvP gear", all: "all the gear" };
const pct = (share) => `${Math.round(share * 100)}%`;
const gradeClass = (letter) => ` g-${letter.toLowerCase().replace("+", "plus")}`;
function letterOf(score) {
  const letters = setup.grades.letters;
  const found = letters.find(([least]) => score >= least);
  return found ? found[1] : letters[letters.length - 1][1];
}
// The system graded by, and what each is in a line.
const held = () => setup.grades.system === "aion2index";
const SYSTEM_TIPS = {
  kisk: "As kisk.app grades: a piece against the best piece of its slot (six of the most carried lines at their largest rolls); each line counts its share times its roll",
  aion2index: "As aion2index.com scores: a piece against the best lines it can hold as it is; a line among the slot's most carried counts whole, another the class carries three quarters, any other nothing, whatever it rolled",
};

function badge(grade, title) {
  const b = el("span", "in-grade" + gradeClass(grade.letter));
  b.append(el("span", "in-grade-letter", grade.letter), el("span", "in-grade-score", String(Math.round(grade.score))));
  b.title = title;
  return b;
}

// The line over the columns: whose gear the grades are against, and the switch.
function drawGrading() {
  const g = setup.grades;
  const box = $("grading");
  box.hidden = !g.available || !character;
  if (box.hidden) return;
  $("against").textContent = against
    ? `gear grades: against ${MODE_NAMES[g.mode]} of ${against.players.toLocaleString("en-US")} top ${character.class}s in Korea`
    : `gear grades: no counts for ${character.class || "this class"}`;
  const systems = $("systems");
  systems.replaceChildren();
  for (const s of g.systems) {
    const b = el("button", "", `[${s}]`);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(s === g.system));
    b.title = SYSTEM_TIPS[s] || "";
    b.addEventListener("click", () => s !== setup.grades.system && invoke("set_inspect_grading", { system: s }).catch(() => {}));
    systems.append(b);
  }
  const tabs = $("modes");
  tabs.replaceChildren();
  for (const m of g.modes) {
    const b = el("button", "", `[${m}]`);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(m === g.mode));
    b.title = `Grade each piece against ${MODE_NAMES[m]} of the class's top players`;
    b.addEventListener("click", () => setMode(m));
    tabs.append(b);
  }
}

// The switch saves the choice; the app says so back (as it does when the settings window
// changes it), and the pieces are graded again.
function setMode(mode) {
  if (mode !== setup.grades.mode) invoke("set_inspect_grades", { mode }).catch(() => {});
}

async function modeChanged(mode) {
  if (!setup || mode === setup.grades.mode) return;
  setup.grades.mode = mode;
  if (!character) return;
  const mine = ++asked;
  drawGrading();
  loadAgainst(mine);
  // (compare.js: the one compared with is graded anew too.)
  compareRegrade();
  await loadPieces(mine);
}

// The system changed (here, or in the settings): its letters, and every piece again.
async function systemChanged(system) {
  if (!setup || system === setup.grades.system) return;
  const fresh = await invoke("inspect_setup").catch(() => null);
  if (!fresh) return;
  setup.grades = fresh.grades;
  if (!character) return;
  const mine = ++asked;
  drawGrading();
  drawCredit();
  compareRegrade();
  await loadPieces(mine);
}

// Whose way of grading it is, and whose counts.
function drawCredit() {
  const g = setup.grades;
  $("credit").textContent = g.available ? ` · grades: as ${held() ? "aion2index.com scores" : "kisk.app grades"}, from cielui.com's counts of Korea's top players (${g.taken})` : "";
}

// Their gear in a word: the graded pieces' scores, averaged.
function drawOverall() {
  const slot = $("overall");
  if (!slot) return;
  // The Arcana are left out: theirs is a stand-in of our own, not the same measure.
  const worn = character.gear.filter((p) => p.group !== "arcana");
  const graded = worn.map((p) => pieces[p.slot]).filter((d) => d && d.grade);
  slot.replaceChildren();
  if (!graded.length) return;
  const score = graded.reduce((s, d) => s + d.grade.score, 0) / graded.length;
  const count = {};
  for (const d of graded) count[d.grade.letter] = (count[d.grade.letter] || 0) + 1;
  const spread = setup.grades.letters.map(([, l]) => (count[l] ? `${count[l]} × ${l}` : "")).filter(Boolean).join(" · ");
  slot.append(el("span", "stat-tag", "gear"), badge({ score, letter: letterOf(score) }, `The graded pieces' scores, averaged (${graded.length} pieces: weapons, armour, necklace, earrings and rings)\n${spread}\nThe Arcana have grades of their own, not counted here`));
}

// ---------------------------------------------------------------- upgrades

const points = (n) => `+${n >= 9.5 ? Math.round(n) : n.toFixed(1)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function drawTabs() {
  for (const b of $("tabs").querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  $("sheet").hidden = tab !== "sheet";
  $("upgrades").hidden = tab !== "upgrades";
  $("daevanion").hidden = tab !== "daevanion";
  $("compare").hidden = tab !== "compare";
  // (compare.js: the character beside another.)
  if (tab === "compare") drawCompare();
  if (tab === "daevanion" && character) {
    drawDaevanion();
    // (Alongside the pieces, if those are still coming.)
    if (!busy) loadBoards();
  }
}

// What there is to do to a piece: steps (a label and what to say, as nodes), and how
// much its grade stands to gain by the rerolls.
function upgradesOf(p, d) {
  const steps = [];
  const step = (label, ...kids) => steps.push([label, kids]);
  const plan = d.plan;
  const who = `top ${character.class}s`;
  let gain = 0;
  const hope = (h) => {
    const e = el("span", "in-hope" + (h.skill ? " skill" : ""));
    e.append(el("span", "in-pair-name", h.name + (h.skill && p.group !== "arcana" ? " +1" : "")), " ", el("span", "in-share" + (h.share >= 0.75 ? " high" : h.share >= 0.25 ? " mid" : " low"), pct(h.share)));
    if (h.adds) e.append(" ", el("span", "in-pair-value", points(h.adds)));
    e.title = `${pct(h.share)} of ${who} carry ${h.name}` + (p.group === "arcana" ? " on their gear" : h.elsewhere ? ELSEWHERE : ` on their ${p.label}`) + (h.adds ? (held() ? `\nIt would add ${points(h.adds)} to this piece's score` : `\nIt would add up to ${points(h.adds)} to this piece's score (at the best this piece rolls)`) : "");
    return e;
  };
  if (p.group === "arcana") {
    if (d.max_enchant && p.enchant < d.max_enchant) step("enchant", `+${p.enchant} of +${d.max_enchant}: each level raises one of its skills`);
    const weak = d.skills.filter((s) => s.part && s.part.share < 0.25).map((s) => s.name);
    if (weak.length) step("few carry", weak.join(", "));
    if (plan && plan.hopes.length && (weak.length || (d.grade && d.grade.score < 55))) step("wanted", ...plan.hopes.map(hope));
    return { steps, gain };
  }
  if (plan && d.grade) {
    gain = plan.potential ? Math.max(0, plan.potential.score - d.grade.score) : 0;
    const lines = d.lines.length + d.skills.length;
    if (plan.reset_all) step("reset", `start its lines over: none of the ${lines} is one ${who} carry here`);
    else if (plan.rerolls.length) step("reroll", plan.rerolls.map((r) => r.name).join(", "));
    if (plan.hopes.length && (plan.rerolls.length || plan.room)) step("hope for", ...plan.hopes.map(hope));
    if (plan.room && plan.room_adds >= 0.5) step("add a line", `room for ${plural(plan.room, "more line")} with a Philosopher's Stone: up to `, el("span", "in-pair-value", points(plan.room_adds)));
    if (d.soul_bind && Number(d.soul_bind) < 100) step("bind", `its lines are ${d.soul_bind}% bound: bind them fully` + (plan.rerolls.length ? " once the rerolls have landed" : ""));
  }
  if (d.max_enchant && p.enchant < d.max_enchant) step("enchant", `+${p.enchant} of +${d.max_enchant}`);
  const stones = (d.stone_slots || 0) - d.stones.length;
  if (stones > 0) step("stones", `${plural(stones, "manastone slot")} empty of ${d.stone_slots}`);
  if ((d.theostone_slots || 0) > d.theostones.length) step("theostone", "none set");
  return { steps, gain };
}

// The upgrades view: the pieces with the most to gain first, then the ones with only
// something to fill in, then the Arcana.
function drawUpgrades() {
  const box = $("upgrades");
  if (!character) return;
  box.replaceChildren();
  const rows = [];
  let waiting = 0;
  for (const p of character.gear) {
    const d = pieces[p.slot];
    if (!d) waiting++;
    if (!d || d.error) continue;
    const u = upgradesOf(p, d);
    if (u.steps.length) rows.push({ p, d, ...u });
  }
  const rank = (r) => (r.p.group === "arcana" ? 2 : r.gain >= 0.5 ? 0 : 1);
  rows.sort((a, b) => rank(a) - rank(b) || b.gain - a.gain);
  if (waiting) box.append(el("p", "note", `reading their pieces… ${character.gear.length - waiting} of ${character.gear.length}`));
  if (!setup.grades.available) box.append(el("p", "note", "no counts to grade by: only what's empty or not enchanted shows"));
  let first = true;
  let lastRank = -1;
  for (const r of rows) {
    if (rank(r) !== lastRank) {
      lastRank = rank(r);
      box.append(section(["most to gain", "to fill in", "arcana"][lastRank], ["by rerolling, the biggest gain first", "nothing to reroll", "graded by our own estimate"][lastRank]));
    }
    const li = el("article", "in-card in-up" + grade(r.p.grade));
    const head = el("div", "in-card-head");
    const title = el("div", "in-card-title");
    const name = el("span", "in-card-name");
    if (r.p.enchant) name.append(el("span", "in-plus", `+${r.p.enchant} `));
    name.append(r.p.name);
    title.append(name);
    if (first && rank(r) === 0) title.append(el("span", "in-next", "up next"));
    first = false;
    const to = r.d.plan && r.d.plan.potential;
    if (r.d.grade) {
      const now = badge(r.d.grade, `Its grade now: ${r.d.grade.score.toFixed(1)} of 100`);
      title.append(now);
      if (to && r.gain >= 0.5) {
        const then = badge(to, held() ? `With each line that counts nothing replaced by the best line left: ${to.score.toFixed(1)} of 100` : `With each reroll landed on the best line left, at the best this piece rolls: ${to.score.toFixed(1)} of 100`);
        then.classList.add("then");
        title.append(el("span", "in-arrow", "→"), then);
      }
    }
    const words = el("div", "in-card-words");
    words.append(title, el("div", "in-card-sub", r.p.label));
    head.append(image(r.p.icon, "in-icon"), words);
    li.append(head);
    if (r.d.grade && to && r.gain >= 0.5) {
      // Where it is and where it could be, of 100.
      const bar = el("div", "in-gain");
      bar.style.setProperty("--now", `${r.d.grade.score.toFixed(1)}%`);
      bar.style.setProperty("--then", `${to.score.toFixed(1)}%`);
      li.append(bar);
    }
    const body = el("div", "in-card-body");
    for (const [label, kids] of r.steps) body.append(row(label, [wrap(kids)], "step"));
    li.append(body);
    box.append(li);
  }
  if (!rows.length && !waiting) box.append(el("p", "empty", "nothing to do: every piece is where it can be"));
}

// A step's words and chips, on one wrapping line.
function wrap(kids) {
  const s = el("span", "in-step");
  s.append(...kids);
  return s;
}

// ---------------------------------------------------------------- the character

// Their legion: with legion lists on, a click opens it in the legions window (which asks
// kisk.app for their server's legions and the legion's members).
function legionOf(c) {
  if (!setup || !setup.legions) {
    const legion = el("span", "in-legion", c.legion);
    legion.title = "Their legion";
    return legion;
  }
  const b = el("button", "in-legion", c.legion);
  b.type = "button";
  b.title = "Their legion · click to open it in the legions window (asks kisk.app for it)";
  b.addEventListener("click", () =>
    invoke("open_legions", { server: c.server, legion: c.legion }).catch((e) => {
      b.title = String(e);
    }),
  );
  return b;
}

function draw() {
  const c = character;
  $("view").classList.remove("in-loading");
  say("");
  $("again").hidden = false;
  const at = new Date(c.fetched_ms);
  $("when").textContent = `as of ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  const who = $("who");
  who.replaceChildren();
  const text = el("div", "in-who-text");
  if (c.title) text.append(el("span", "in-title" + grade(c.title_grade), `[${c.title}]`));
  const named = el("span", "in-name-row");
  named.append(el("span", "in-name", c.name), star(c));
  text.append(named);
  const sub = el("span", "in-sub", [c.class, c.level ? `level ${c.level}` : "", c.race].filter(Boolean).join(" · "));
  // Their legion, when they're in one, then where they play.
  if (c.legion) sub.append(" · ", legionOf(c));
  const where = [c.server_name, c.region].filter(Boolean).join(" · ");
  if (where) sub.append(" · ", where);
  text.append(sub);
  const nums = el("div", "in-nums");
  const num = (label, value, title) => {
    const n = el("span", "in-num");
    n.append(el("span", "stat-tag", label), value);
    n.title = title;
    return n;
  };
  if (c.combat_power) nums.append(num("cp", c.combat_power.toLocaleString("en-US"), "Combat power"));
  if (c.gear_score) nums.append(num("gs", c.gear_score.toLocaleString("en-US"), "Gear score"));
  const overall = el("span", "in-num");
  overall.id = "overall";
  nums.append(overall);
  who.append(image(c.portrait, "in-portrait"), text, nums);
  drawGrading();
  drawCredit();

  const gear = $("gear");
  gear.replaceChildren();
  // A group of pieces as cards (none: no section).
  const cardsOf = (key, title) => {
    const list = c.gear.filter((p) => p.group === key);
    if (!list.length) return [];
    const s = section(title);
    const cards = el("div", "in-cards");
    for (const p of list) cards.append(card(p));
    s.append(cards);
    return [s];
  };
  for (const key of ["weapons", "armour", "accessories", "other"]) gear.append(...cardsOf(key, key));
  if (!c.gear.length) gear.append(el("p", "note", "nothing worn, as far as the index says"));

  // The Arcana go under the rest: the left column is long enough with twenty pieces.
  const rest = $("rest");
  rest.replaceChildren();
  rest.append(statsSection(c), titlesSection(c), boardsSection(c), companionsSection(c), ...skillSections(c), ...cardsOf("arcana", "arcana"));
  drawTabs();
  drawUpgrades();
  $("view").scrollTop = 0;
}

// A piece's card: its icon in its grade's colour, enchant and name, then its lines once
// they've come.
function card(p) {
  const li = el("article", "in-card in-turns" + grade(p.grade));
  li.dataset.slot = String(p.slot);
  const head = el("div", "in-card-head");
  const title = el("div", "in-card-title");
  const name = el("span", "in-card-name");
  if (p.enchant) name.append(el("span", "in-plus", `+${p.enchant} `));
  name.append(p.name);
  title.append(name);
  if (p.exceed) {
    const ex = el("span", "in-exceed", `◆${p.exceed}`);
    ex.title = `Exceeded ${p.exceed} times`;
    title.append(ex);
  }
  const sub = el("div", "in-card-sub", p.label);
  const words = el("div", "in-card-words");
  words.append(title, sub);
  head.append(image(p.icon, "in-icon"), words);
  const body = el("div", "in-card-body");
  body.append(el("span", "note", "…"));
  // The piece is one face of the card; a graded piece's card turns over to the best
  // piece of its slot (drawIdeal), stacked in the same place.
  const front = el("div", "in-face front");
  front.append(head, body);
  const faces = el("div", "in-faces");
  faces.append(front);
  li.append(faces);
  li.title = [p.grade, p.label].filter(Boolean).join(" ");
  return li;
}

function pair(name, value) {
  const s = el("span", "in-pair");
  s.append(el("span", "in-pair-name", name));
  if (value) s.append(" ", el("span", "in-pair-value", value));
  return s;
}

// A line the global game's gear rolls on this slot and Korea's doesn't (Move Speed on
// earrings, Might and Precision on accessories…): nobody there can be counted carrying
// it here, so its share is of the slot they do carry it on most, as kisk.app has it.
const ELSEWHERE = ", on the slot that carries it most (Korea's gear doesn't roll it on this one)";

// A line of a graded piece: after it, the share of the class's top players who carry it
// on this slot (a dash under the eight most carried, which counts as nothing).
function gradedPair(name, value, part, slotLabel, skill) {
  const s = pair(name, value);
  if (!part) return s;
  const who = `top ${character.class}s`;
  if (slotLabel === "arcana") {
    s.append(" ", el("span", "in-share" + (part.share >= 0.75 ? " high" : part.share >= 0.25 ? " mid" : " low"), part.share > 0 ? pct(part.share) : "–"));
    s.title = part.share > 0 ? `${pct(part.share)} of ${who} carry ${name} on their gear (on the slot that carries it most)\nCounts that share times its level` : `${who} don't carry ${name} on their gear: it counts as nothing`;
    return s;
  }
  const share = el("span", "in-share" + (part.share >= 0.75 ? " high" : part.share >= 0.25 ? " mid" : " low"), part.share > 0 ? pct(part.share) : "–");
  s.append(" ", share);
  // aion2index's way: a line counts whole, three quarters or nothing.
  if (held()) {
    const carried = part.share > 0 ? `${pct(part.share)} of ${who} carry ${name}` + (part.elsewhere ? ELSEWHERE : ` on their ${slotLabel}`) : `${who} don't carry ${name} on their ${slotLabel}`;
    const counts = part.weight >= 1 ? "Counts as a whole line: among the lines they carry most there" : part.weight > 0 ? "Counts as three quarters of a line: they carry it, but it isn't among the ones they carry most there" : "Counts as nothing: a line to replace";
    s.title = `${carried}\n${counts}`;
    share.classList.toggle("zero", part.weight === 0);
    return s;
  }
  s.title =
    part.share > 0
      ? `${pct(part.share)} of ${who} carry ${name}` + (part.elsewhere ? ELSEWHERE : ` on their ${slotLabel}`) + (skill ? "" : `\nThis roll is ${pct(part.of_largest)} of the largest the slot has`) + `\nCounts ${(part.share * part.of_largest * 100).toFixed(0)} toward the piece`
      : `${name} isn't among the eight ${skill ? "skills" : "lines"} ${who} carry most on their ${slotLabel}: it counts as nothing`;
  return s;
}

function row(label, kids, className) {
  const r = el("div", "in-row" + (className ? ` ${className}` : ""));
  r.append(el("span", "in-row-label", label));
  const v = el("span", "in-row-values");
  v.append(...kids);
  r.append(v);
  return r;
}

function drawPiece(p) {
  const li = $("view").querySelector(`.in-card[data-slot="${p.slot}"]`);
  if (!li) return;
  const d = pieces[p.slot];
  // The piece's own face (the card's other face has a head and a body too).
  const face = li.querySelector(".in-face.front");
  const body = face.querySelector(".in-card-body");
  body.replaceChildren();
  if (!d || d.error) {
    body.append(el("span", "note", d ? d.error : "…"));
    drawIdeal(li, p, null);
    return;
  }
  // What kind of weapon it is (a slot of armour says it already), and the item's level.
  const sub = [p.label, p.group === "weapons" ? d.category : "", d.level ? `level ${d.level}` : ""].filter(Boolean);
  // How far its lines are bound, only when it has lines to bind and they aren't all.
  if ((d.lines.length || d.skills.length) && d.soul_bind && Number(d.soul_bind) < 100) sub.push(`bound ${d.soul_bind}%`);
  face.querySelector(".in-card-sub").textContent = sub.join(" · ");
  const tip = [`${p.grade} ${d.category || p.label}`.trim()];
  if (d.max_enchant) tip.push(`enchant ${p.enchant}/${d.max_enchant}` + (d.max_exceed ? ` · exceed ${p.exceed}/${d.max_exceed}` : ""));
  if (d.main.length) tip.push("", ...d.main.map((m) => `${m.name} ${m.value}${m.extra ? ` (+${m.extra})` : ""}`));
  li.title = tip.join("\n");
  const title = face.querySelector(".in-card-title");
  for (const old of title.querySelectorAll(".in-grade")) old.remove();
  if (d.grade && p.group === "arcana")
    title.append(
      badge(
        d.grade,
        `Grade ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100 (our own estimate, not kisk's Arcana grade)\nEach skill counts how widely top ${character.class}s carry it on their gear, times its level\n100 is their four most carried skills, with every enchant on the first`,
      ),
    );
  else if (d.grade)
    title.append(
      badge(
        d.grade,
        held()
          ? `${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100: its lines against the best this ${p.label} could hold\n(100 is every line it holds among the ones top ${character.class}s carry most there; how big a line rolled doesn't count)`
          : `Grade ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100: its lines against the best ${p.label} top ${character.class}s could wear\n(100 is the lines they carry most, all at the largest roll)`,
      ),
    );

  if (d.lines.length) body.append(row("lines", d.lines.map((l) => gradedPair(l.name, l.value, d.grade && l.part, p.label, false))));
  if (d.skills.length) body.append(row("skills", d.skills.map((s) => gradedPair(s.name, `+${s.level}`, d.grade && s.part, p.label, true))));
  // An Arcana, a rune, an amulet, a belt: no lines of its own, so what it gives.
  if (!d.lines.length && !d.skills.length && d.main.length) body.append(row("gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value))));
  else if (p.group === "arcana" && d.main.length) body.append(row("gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value))));
  if (d.stones.length) {
    const stones = d.stones.map((s) => {
      const e = pair(s.name, s.value);
      e.className += grade(s.grade) + " in-stone";
      e.title = s.grade;
      return e;
    });
    body.append(row("stones", stones, "faint"));
  }
  for (const t of d.theostones) {
    const e = el("span", "in-pair" + grade(t.grade) + " in-stone", t.name.replace(/^Theostone:\s*/, ""));
    e.title = t.text;
    body.append(row("theostone", [e], "faint"));
  }
  if (d.set) {
    const e = el("span", "in-pair", `${d.set.name} (${d.set.worn})`);
    e.title = d.set.bonuses.map((b) => `${b.pieces} pieces: ${b.text}`).join("\n");
    body.append(row("set", [e], "faint"));
  }
  if (!body.children.length) body.append(el("span", "note", "nothing on it"));
  drawIdeal(li, p, d);
  compareRefresh();
}

// ---------------------------------------------------------------- the best piece of a slot
//
// A graded piece's card has a corner (bottom right) that turns it over to the best piece
// of its slot for the class: the lines a score of 100 is made of, and which of them
// this piece has. The turn is an edge crossing the card from that corner, one face
// cut away as the other is uncovered, with a band of colour riding the edge. Nothing
// moves while a card rests: the animations exist only while one turns.
//
// Both faces are laid out all the time, one over the other (the one that's down is
// only not shown), so a card is as tall as the taller of them whichever is up: turning
// one changes no size and moves nothing else in the window.

// The slots whose cards are turned over.
const flipped = new Set();
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
// The turn's length (the stylesheet's --flip), for the end an animation's own event
// should bring and might not (a card redrawn or hidden mid-turn).
const FLIP_MS = 560;

function drawIdeal(li, p, d) {
  const faces = li.querySelector(".in-faces");
  if (!faces) return;
  let back = faces.querySelector(".in-face.back");
  let corner = li.querySelector(".in-flip");
  const ideal = d && d.grade && d.ideal && d.ideal.lines.length ? d.ideal : null;
  if (!ideal) {
    // Not graded (any more): the piece's own face, and no corner to turn it by.
    flipped.delete(p.slot);
    if (back) back.remove();
    if (corner) corner.remove();
    li.classList.remove("flipped");
    return;
  }
  if (!back) {
    back = el("div", "in-face back");
    faces.append(back);
  }
  back.replaceChildren(...idealFace(p, ideal));
  if (!corner) {
    corner = el("button", "in-flip");
    corner.type = "button";
    corner.addEventListener("click", () => flip(li, p));
    li.append(corner);
    warm(li);
  }
  if (!li.classList.contains("flipping")) settle(li, p);
}

// Draws a band once, still and as good as unseen, in the first card that gets a corner:
// the graphics driver's first-time wait for one (see inspect.css) then falls here, in
// the loading, and not at the start of the first turn.
let warmed = false;
function warm(li) {
  if (warmed || calm.matches) return;
  warmed = true;
  const ghost = el("span", "in-sheen-box");
  ghost.append(el("span", "in-sheen in-warm"));
  li.classList.add("in-warming");
  li.append(ghost);
  setTimeout(() => {
    ghost.remove();
    li.classList.remove("in-warming");
  }, 400);
}

// A card as it rests: the face that's up, and what the corner says it does.
function settle(li, p) {
  const corner = li.querySelector(".in-flip");
  if (!corner) return;
  const on = flipped.has(p.slot);
  // (The stylesheet shows the face that's up.)
  li.classList.toggle("flipped", on);
  corner.setAttribute("aria-pressed", String(on));
  corner.title = on ? `Back to this ${p.label}` : `The best ${p.label} for a ${character.class}: the lines to aim for, and which of them this one has`;
  corner.setAttribute("aria-label", corner.title);
}

function flip(li, p) {
  if (li.classList.contains("flipping")) return;
  const on = !flipped.has(p.slot);
  if (on) flipped.add(p.slot);
  else flipped.delete(p.slot);
  if (calm.matches) return settle(li, p);
  // Both faces show while the edge crosses, each cut to its side of it; back the way
  // it came when the card turns to the piece again.
  // (The band, in the box that cuts it to the card.)
  const sheen = el("span", "in-sheen");
  const box = el("span", "in-sheen-box");
  box.append(sheen);
  li.append(box);
  li.classList.toggle("unflip", !on);
  li.classList.add("flipping");
  let over = false;
  const done = () => {
    if (over) return;
    over = true;
    li.classList.remove("flipping", "unflip");
    box.remove();
    settle(li, p);
  };
  sheen.addEventListener("animationend", done, { once: true });
  setTimeout(done, FLIP_MS + 240);
}

// The best piece's face: named, at the top grade, its lines the most carried first.
function idealFace(p, ideal) {
  const arcana = p.group === "arcana";
  const who = `top ${character.class}s`;
  const title = el("div", "in-card-title");
  title.append(el("span", "in-card-name", `ideal ${character.class} ${p.label}`));
  title.append(
    badge(
      { letter: letterOf(100), score: 100 },
      arcana
        ? `What 100 is for an Arcana (our own estimate): the four skills ${who} carry most on their gear, with every enchant on the first`
        : held()
          ? `What 100 is: every line the ${p.label} holds among the ones ${who} carry most there`
          : `What 100 is: the lines ${who} carry most on their ${p.label}, all at the largest roll`,
    ),
  );
  const words = el("div", "in-card-words");
  const sub = el("div", "in-card-sub", `best in slot · yours has ${ideal.have} of these ${ideal.lines.length}`);
  sub.title = arcana ? `The skills ${who} carry most on their gear` : held() ? `The lines ${who} carry most on their ${p.label}` : `The lines ${who} carry most on their ${p.label}, at the largest each rolls there`;
  words.append(title, sub);
  const head = el("div", "in-card-head");
  head.append(el("span", "in-icon in-ideal-icon", "★"), words);
  const lines = el("div", "in-ideal-lines");
  for (const l of ideal.lines) lines.append(idealLine(l, p, arcana));
  const body = el("div", "in-card-body");
  body.append(lines);
  return [head, body];
}

// One of its lines: a tick when the piece has it, the largest it rolls there, the share
// of the class's top players who carry it and a bar as long.
function idealLine(l, p, arcana) {
  const line = el("div", "in-ideal-line" + (l.have ? " have" : ""));
  const text = el("span", "in-pair");
  text.append(el("span", "in-ideal-mark", l.have ? "✓" : "○"), el("span", "in-pair-name", l.name));
  if (l.value) text.append(el("span", "in-pair-value", l.value));
  text.append(el("span", "in-share", pct(l.share)));
  const bar = el("span", "in-ideal-bar");
  const fill = el("span", "in-ideal-fill");
  fill.style.width = pct(l.share);
  bar.append(fill);
  line.append(text, bar);
  const where = arcana ? " on their gear (on the slot that carries it most)" : l.elsewhere ? ELSEWHERE : ` on their ${p.label}`;
  const tip = [`${pct(l.share)} of top ${character.class}s carry ${l.name}${where}`];
  if (l.value && !l.skill) tip.push(`${l.value} is the largest it rolls on a ${p.label}`);
  tip.push(l.have ? "Yours has it" : "Yours doesn't have it");
  line.title = tip.join("\n");
  return line;
}

function statsSection(c) {
  const s = section("stats");
  const main = el("div", "in-stats");
  for (const st of c.stats.filter((x) => x.kind === "main")) {
    const t = el("div", "in-stat");
    t.append(el("span", "in-stat-value", String(st.value)), el("span", "in-stat-name", st.name));
    t.title = st.effects.join("\n");
    main.append(t);
  }
  s.append(main);
  const divine = c.stats.filter((x) => x.kind === "divine");
  if (divine.length) {
    const list = el("div", "in-divine");
    for (const st of divine) {
      const r = el("div", "in-kv");
      r.append(el("span", "in-kv-name", st.name), el("span", "in-kv-value", String(st.value)));
      r.title = st.effects.join("\n");
      list.append(r);
    }
    s.append(list);
  }
  return s;
}

function titlesSection(c) {
  const s = section("titles", c.titles.total ? `${c.titles.owned}/${c.titles.total}` : "");
  for (const t of c.titles.worn) {
    const r = el("div", "in-title-row");
    const head = el("div", "in-title-head");
    head.append(el("span", "in-row-label", t.category), el("span", "in-title-name" + grade(t.grade), t.name), el("span", "note", t.total ? `${t.owned}/${t.total}` : ""));
    r.append(head);
    if (t.effects.length) {
      // A cell an effect, on the same columns for every title.
      const effects = el("div", "in-title-effects");
      for (const e of t.effects) {
        const cell = el("span", "in-effect", e);
        cell.title = e;
        effects.append(cell);
      }
      r.append(effects);
    }
    s.append(r);
  }
  if (!c.titles.worn.length) s.append(el("p", "note", "none worn"));
  return s;
}

function boardsSection(c) {
  const s = section("daevanion");
  const list = el("div", "in-boards");
  for (const b of c.boards) {
    const r = el("div", "in-board");
    const bar = el("span", "in-board-bar");
    bar.style.setProperty("--pct", `${b.total ? Math.min(100, (b.open / b.total) * 100).toFixed(1) : 0}%`);
    r.append(el("span", "in-kv-name", b.name), bar, el("span", "in-kv-value", `${b.open}/${b.total}`));
    list.append(r);
  }
  if (!c.boards.length) list.append(el("p", "note", "none open"));
  s.append(list);
  return s;
}

// ---------------------------------------------------------------- daevanion

// The boards' nodes, one board after another, once for a character.
async function loadBoards() {
  if (boardsAsked || !character) return;
  boardsAsked = true;
  const mine = asked;
  const c = character;
  for (const b of c.boards) {
    if (!b.id) continue;
    let detail;
    try {
      detail = await invoke("inspect_board", { key: c.key, server: c.server, board: b.id });
    } catch (e) {
      detail = { error: String(e) };
    }
    if (mine !== asked) return;
    boards[b.id] = detail;
    drawDaevanion();
  }
}

const amount = (e) => `+${e.value.toLocaleString("en-US", { maximumFractionDigits: 1 })}${e.percent ? "%" : ""}`;

// A list of what's given: name and amount, two to a row; skills with their icon.
function givenList(list, skills) {
  const box = el("div", skills ? "dv-list skills" : "dv-list");
  for (const e of list) {
    const r = el("div", "in-kv");
    const name = el("span", "in-kv-name", e.name);
    if (skills) {
      const known = character.skills.find((s) => s.name === e.name);
      name.prepend(image(known && known.icon, "in-icon small"), " ");
    }
    r.append(name, el("span", "in-kv-value dv-plus", e.value ? amount(e) : ""));
    box.append(r);
  }
  return box;
}

// Lists of what's given, added up by name (percentages apart from plain amounts).
function summed(lists) {
  const by = new Map();
  for (const e of lists.flat()) {
    const key = `${e.name}|${e.percent}`;
    const now = by.get(key);
    if (now) now.value += e.value;
    else by.set(key, { ...e });
  }
  return [...by.values()];
}

function drawDaevanion() {
  const c = character;
  if (!c || tab !== "daevanion") return;
  const list = c.boards.filter((b) => b.id);
  if (!list.some((b) => b.id === board)) board = list.length ? list[0].id : 0;

  // The boards, each with how far it's open; the one picked marked.
  const side = $("dv-boards");
  side.replaceChildren();
  const open = list.reduce((n, b) => n + b.open, 0);
  side.append(el("p", "note", list.length ? `${open.toLocaleString("en-US")} nodes open across ${plural(list.length, "board")}` : "no boards open, as far as the index says"));
  for (const b of list) {
    const pick = el("button", "dv-pick" + (b.id === board ? " on" : ""));
    pick.type = "button";
    pick.setAttribute("aria-pressed", String(b.id === board));
    const share = b.total ? Math.min(100, (b.open / b.total) * 100) : 0;
    const top = el("span", "dv-pick-top");
    top.append(el("span", "dv-pick-name", b.name), el("span", "note", `${Math.round(share)}%`));
    const bar = el("span", "in-board-bar");
    bar.style.setProperty("--pct", `${share.toFixed(1)}%`);
    pick.append(top, bar, el("span", "note", `${b.open} / ${b.total} nodes`));
    pick.addEventListener("click", () => {
      board = b.id;
      drawDaevanion();
    });
    side.append(pick);
  }

  // The board picked, node by node.
  const now = list.find((b) => b.id === board);
  const d = boards[board];
  const grid = $("dv-board");
  const gives = $("dv-gives");
  grid.replaceChildren();
  gives.replaceChildren();
  if (now) {
    const head = el("h2", "in-head", `${now.name} board`);
    head.append(el("span", "note", `${now.open} of ${now.total} nodes`));
    grid.append(head);
    if (!d) grid.append(el("p", "note", "asking the index for its nodes…"));
    else if (d.error) grid.append(el("p", "note", d.error));
    else if (!d.nodes.length) grid.append(el("p", "note", "the index lists no nodes for this board"));
    else grid.append(boardGrid(d), boardKey());
    gives.append(el("h2", "in-head", "this board gives"));
    if (d && !d.error) {
      gives.append(d.stats.length ? givenList(d.stats, false) : el("p", "note", "no stats yet"));
      if (d.skills.length) gives.append(el("h3", "dv-sub", "skill levels"), givenList(d.skills, true));
    }
  }

  // All of them together, as far as they've come.
  const all = $("dv-all");
  all.replaceChildren();
  const read = list.map((b) => boards[b.id]).filter((x) => x && !x.error);
  if (list.length) {
    const head = el("h2", "in-head", "all boards give");
    head.append(el("span", "note", read.length < list.length ? `${read.length} of ${list.length} boards read so far` : `${open.toLocaleString("en-US")} nodes open`));
    all.append(head);
    const stats = summed(read.map((x) => x.stats));
    const skills = summed(read.map((x) => x.skills)).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    if (stats.length) all.append(givenList(stats, false));
    if (skills.length) all.append(el("h3", "dv-sub", "skill levels"), givenList(skills, true));
  }
}

// A board's nodes where they sit (the grid has gaps): a stat in its grade's colour, a
// skill's level with the skill's icon when they have the skill, dim when locked.
function boardGrid(d) {
  const rows = d.nodes.map((n) => n.row);
  const cols = d.nodes.map((n) => n.col);
  const [top, left] = [Math.min(...rows), Math.min(...cols)];
  const g = el("div", "dv-grid");
  g.style.setProperty("--cols", String(Math.max(...cols) - left + 1));
  for (const n of d.nodes) {
    const cell = el("span", `dv-node ${n.kind}${grade(n.grade)}${n.open ? " open" : ""}`);
    cell.style.gridRow = String(n.row - top + 1);
    cell.style.gridColumn = String(n.col - left + 1);
    if (n.kind === "skill") {
      const of = n.effects.length ? n.effects[0].replace(/ \+[\d.,%]+$/, "") : n.name.replace(/^.* - /, "");
      const known = character.skills.find((s) => s.name === of);
      if (known && known.icon) cell.append(image(known.icon, "dv-node-icon"));
    }
    cell.title = [n.name, ...n.effects.filter((e) => e !== n.name), n.kind === "start" ? "where the board starts" : n.open ? "open" : "locked"].filter(Boolean).join("\n");
    g.append(cell);
  }
  return g;
}

function boardKey() {
  const key = el("div", "dv-key note");
  for (const [cls, text] of [["stat grade-common open", "stat"], ["stat grade-unique open", "unique stat"], ["skill grade-rare open", "skill · rare"], ["skill grade-legend open", "skill · legend"], ["stat grade-common", "locked"]]) {
    const item = el("span", "dv-key-item");
    item.append(el("span", `dv-node ${cls}`), text);
    key.append(item);
  }
  return key;
}

function companionsSection(c) {
  const s = section("pet & wings");
  const line = (icon, name, note, g) => {
    const r = el("div", "in-comp");
    r.append(image(icon, "in-icon small"), el("span", "in-comp-name" + grade(g), name), el("span", "note", note));
    return r;
  };
  if (c.pet) s.append(line(c.pet.icon, c.pet.name, c.pet.level ? `level ${c.pet.level}` : ""));
  if (c.wings) s.append(line(c.wings.icon, (c.wings.enchant ? `+${c.wings.enchant} ` : "") + c.wings.name, "wings", c.wings.grade));
  if (!c.pet && !c.wings) s.append(el("p", "note", "none out"));
  return s;
}

function skillSections(c) {
  const out = [];
  for (const [key, title] of [
    ["active", "skills"],
    ["passive", "passives"],
    ["stigma", "stigma"],
  ]) {
    const list = c.skills.filter((sk) => sk.group === key);
    if (!list.length) continue;
    // The ones on their bars first, then by level.
    list.sort((a, b) => b.equipped - a.equipped || b.level - a.level);
    const s = section(title, String(list.length));
    const grid = el("div", "in-skills");
    for (const sk of list) {
      const chip = el("div", "in-skill" + (sk.equipped || key === "passive" ? "" : " off"));
      chip.append(image(sk.icon, "in-icon small"), el("span", "in-skill-name", sk.name), el("span", "in-skill-level", String(sk.level)));
      chip.title = `${sk.name} · level ${sk.level}` + (key !== "passive" && !sk.equipped ? " · not on their bars" : "");
      grid.append(chip);
    }
    s.append(grid);
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- wiring

$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  look($("name").value, Number($("server").value));
});
for (const b of $("tabs").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    drawTabs();
    $("view").scrollTop = 0;
  });
}
$("again").addEventListener("click", () => {
  if (lastLook) look(lastLook.name, lastLook.server, true);
});
tauri.event.listen("inspect-select", (e) => {
  if (e.payload) look(e.payload.name, e.payload.server, false, false, e.payload.hint || null);
});
// Opened on your own character (that setting), before the meter knows who you are.
tauri.event.listen("inspect-own-unknown", () => {
  if (character || busy) return;
  say((whyNobody = "the meter doesn't know your character yet: it learns your name and server when you log in or load into a map with it running, and the window opens on you from then on"));
});
tauri.event.listen("inspect-changed", () => load(false));
// The character search went on or off (settings).
tauri.event.listen("search-changed", () => load(false));
$("find").addEventListener("click", finderToggle);
$("server").addEventListener("change", () => drawFinder());
// Legion lists went on or off: the legion shown is a click, or just a name.
tauri.event.listen("legions-changed", (e) => {
  if (!setup) return;
  setup.legions = !!e.payload;
  const shown = document.querySelector("#who .in-legion");
  if (shown && character && character.legion) shown.replaceWith(legionOf(character));
});
tauri.event.listen("inspect-grades", (e) => modeChanged(e.payload));
tauri.event.listen("inspect-grading", (e) => systemChanged(e.payload));
// Your group may have changed since the window was last up.
window.addEventListener("focus", () => {
  invoke("inspect_setup")
    .then((s) => {
      setup = s;
      drawSearch();
    })
    .catch(() => {});
});

load(true);
