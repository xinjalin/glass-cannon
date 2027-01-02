// The inspect page: a character as the official Aion 2 character index shows them.
// Who they are, what they wear (each piece with its lines, the skills it raises, its
// stones), their stats, titles, Daevanion boards, pet, wings and skills.
//
// A look is asked for here and made by the app (inspect.rs): by a search (a name and a
// server), a click on one of your party, or the eye on a row of the meter's party view,
// which opens this page on them. Nothing is asked until then (or a moment before: see
// eager.js), and nothing more while the page isn't the one shown: what's left of a look
// waits until it is again. The pieces' details come
// a few at a time after the character, and fill in as they arrive.
//
// The whole set shows at once, a row a piece with its grade, and beside it the piece that's
// picked (or their stats, or their skills: a wide window has room for all three). Picking a
// piece asks the index nothing: they've all been read.
//
// A piece with lines of its own gets a grade (the app's grades.rs): how close its lines
// come to what Korea's top players of the class carry on that slot, as kisk.app grades,
// from cielui.com's counts. Each line shows the share of them carrying it. The grades
// are against their PvE gear, their PvP gear or all of it, kept as a setting. Swapping asks
// the index nothing (the pieces are kept).
//
// How a piece is scored is a choice too (kisk or aion2index, kept as a setting): as
// kisk.app grades, against the best piece of the slot, counting each line's share and
// roll; or as aion2index.com scores, against the best lines the piece can hold as it
// is, each line counting whole, three quarters or nothing, whatever it rolled.
//
// The Upgrades tab turns the same sums around: the pieces with the most to gain first, and
// for the one picked what to do (the app's plan): which lines to reroll and what to hope for,
// room for another line, binding, empty stone slots, enchants left.
//
// The Daevanion tab shows their boards node by node: the boards with how far each
// is open, the one picked as its grid (a node's hover says what it gives), what that
// board's open nodes give, and what all the boards give together. The boards' nodes
// are asked for when the tab is first opened on a character, one board at a time.
//
// The star by a character's name keeps them as a favourite (on this computer): the
// favourites sit under the search, each a click to look up again, a line of them or
// all of them (where each can be taken off), dragged into your own order.
//
// It can be open several times at once: the launcher's page, and up to six windows, each on a
// character of its own. The app keeps which is on whom (`target` of inspect_setup and the word
// "inspect-select" are this one's alone); the page itself knows of no other.
//
// Going from one to the next is a step (someone else looked up, the ranking opened, a character
// picked in it): the launcher's back arrow and Esc take the last one back before they leave the
// page (inshell.js). What someone wears is read anew then, from what the app still has.
//
// Everything from the index is set with textContent, never innerHTML; images are only
// the addresses the app let through (NC's image hosts).

let setup = null;
let character = null;
// Each piece's detail by slot: what the index said, or { error }.
let pieces = {};
// The look in flight: a later one makes an earlier one's answers stale.
let asked = 0;
// Who the page's elements show: null for nobody, or someone still asked for. (The ranking may be
// over them, and stepped back to from someone looked up since.)
let drawn = null;
let busy = false;
let lastLook = null;
// Why nobody is shown, when there's a reason to give (a look that failed): { head, why }, said
// in place of the hint, until the next look. `you`: it was your own character.
let whyNobody = null;
// How many of the class's top players the grades are counted over ({ mode, players }).
let against = null;
// Which of the views shows: the character ("sheet"), their upgrades, their Daevanion or
// them beside another. Someone new opens on their sheet (see look).
let tab = "sheet";
// The piece open beside the gear, and the one whose plan is open in Upgrades (0: the first
// there is), by slot.
let worn = 0;
let raising = 0;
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
// What a choice inside a view is on, for this run of the app.
function chosen(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function choose(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Not remembered, then.
  }
}

const grade = (g) => (g ? ` grade-${String(g).toLowerCase().replace(/[^a-z]/g, "")}` : "");

const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
// A reason as the app words it, as a sentence.
function sentence(s) {
  s = capital(String(s || "").trim());
  return !s || /[.!?…]$/.test(s) ? s : `${s}.`;
}

// Words that are cut where there's no room, the whole of them (or more) in the title.
function cut(text, className = "", title = text) {
  const s = el("span", `gk-cut ${className}`.trim(), text);
  s.title = title;
  return s;
}

// The index names a god's stat "Time [Siel]": the god stands after it, quieter, without the
// brackets. (Only as it's drawn: the names are matched by as they are.)
const GODS = /^(.+?) \[([^\]]+)\]$/;
const plainName = (name) => String(name).replace(GODS, "$1, $2");
function statName(name) {
  const said = GODS.exec(name);
  const s = cut(said ? said[1] : name, "", plainName(name));
  if (said) s.append(" ", el("span", "ip-god", said[2]));
  return s;
}

// A thing the index gives no name.
const called = (p) => p.name || "Unnamed";

// A picture, or the first letter of what it's of where there's none (or it doesn't load).
function image(url, className, name = "") {
  const blank = () => {
    const b = el("span", `${className} blank`, ((/[\p{L}\p{N}]/u.exec(name) || [""])[0] || "").toUpperCase());
    b.setAttribute("aria-hidden", "true");
    return b;
  };
  if (!url) return blank();
  const img = el("img", className);
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.addEventListener("error", () => img.replaceWith(blank()));
  return img;
}

// A part of a panel under its label, with a quieter word after it.
function section(title, note) {
  const s = el("section", "gk-part in-sec");
  const h = el("div", "gk-part-head");
  h.append(el("h2", "gk-label", title));
  if (note) h.append(el("span", "gk-note", note));
  s.append(h);
  return s;
}

// A figure standing free: the number (or what's drawn for it) and its word.
function fig(value, word, title = word, className = "") {
  const f = el("div", `gk-fig ${className}`.trim());
  const b = el("b");
  b.append(value);
  f.append(b, cut(word, "", title));
  f.title = title;
  return f;
}

// A share as a thin bar, 0 to 1; `more` is how far it could go, fainter.
function meter(share, more = 0) {
  const m = el("span", "gk-meter");
  const part = (n, className) => {
    const i = el("i", className);
    i.style.setProperty("--at", (Math.max(0, Math.min(1, n || 0)) * 100).toFixed(1));
    m.append(i);
  };
  part(share);
  if (more > share) part(more - share, "ip-could");
  return m;
}

// One of a few, picked: the choices of a box that's in the page, or made here from a list.
function button(className, text, title) {
  const b = el("button", className);
  b.type = "button";
  if (text) b.append(el("span", "", text));
  if (title) b.title = title;
  return b;
}
function radios(box, list, now, act) {
  GCKit.keep(box, () =>
    box.replaceChildren(
      ...list.map(([value, text, title]) => {
        const b = button("", text, title);
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(value === now));
        b.dataset.value = value;
        b.addEventListener("click", () => act(value));
        return b;
      }),
    ),
  );
}

// ---------------------------------------------------------------- the search

const UNKNOWN = { head: "The meter doesn't know your character yet", why: "It learns your name and server when you log in or load into a map with it running." };

function drawSearch() {
  const select = $("server");
  const now = Number(select.value) || (lastLook && lastLook.server) || setup.your_server || Number(stored("inspect-server")) || 0;
  select.replaceChildren();
  // Your own region first (the region of the server last looked at, or yours), then the rest.
  const mine = (setup.servers.find((s) => s.id === now) || {}).region;
  const groups = new Map();
  for (const s of setup.servers) {
    const key = `${s.region}, ${s.side}`;
    if (!groups.has(key)) groups.set(key, { region: s.region, list: [] });
    groups.get(key).list.push(s);
  }
  const ordered = [...groups.entries()].sort((a, b) => (b[1].region === mine) - (a[1].region === mine));
  if (!now) select.append(new Option("Server…", ""));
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
  GCKit.keep(party, () => {
    party.replaceChildren();
    if (!others.length) return;
    party.append(el("span", "gk-label", "Group"));
    for (const m of others) party.append(nameChip(m, `Look ${m.name} up`, () => goTo(m.name, m.server)));
  });
  drawFavourites();
  compareRefresh();
  // Your own character, if the meter knows (or last knew) who that is.
  const you = setup.you;
  $("mine").disabled = !setup.enabled || !you;
  $("mine").title = !setup.enabled ? "Character lookups are off: the switch is in Settings, General" : you ? `Look your own character up: ${you.name}` : `${UNKNOWN.head}. ${UNKNOWN.why}`;
  // The search: there when it's on (find.js), and drawn again if it's open.
  $("find").hidden = !setup.search;
  if (!setup.search && findOpen) finderBack();
  drawFinder();
  for (const id of ["name", "server", "go"]) $(id).disabled = !setup.enabled;
  if (!setup.enabled) say("Character lookups are off", "With them on, this page reads a character from the official character index, aion2.plaync.com, as you look one up. The switch is in Settings, General, Character lookups.", "general");
  else if (!character && !busy) {
    if (whyNobody) say(whyNobody.head, whyNobody.why);
    else if (setup.own && !you) say(UNKNOWN.head, `${UNKNOWN.why} This page opens on you from then on.`);
    else say("Nobody looked up yet", "Look a character up by name, or click the eye on a row of the meter's party view.");
  }
}

// Someone's name to click. (eager.js: looked up as the pointer rests on the name, ahead of
// the click.)
function nameChip(who, title, act) {
  const b = button("gk-chip in-chip", "", title);
  b.append(el("span", "gk-cut", who.name));
  b.dataset.look = who.name;
  b.dataset.lookServer = String(who.server);
  b.dataset.key = `${who.server}:${who.name}`;
  b.addEventListener("click", act);
  return b;
}

// The favourites: a chip each, the newest first until you drag them into an order of
// your own. One line of them shows, with a button for the rest; with all of them
// showing, each has a cross to take it off.
let favsOpen = stored("inspect-favs-open") === "1";
// A chip is being dragged: the row isn't redrawn under it.
let sorting = false;

function drawFavourites() {
  if (sorting) return;
  const box = $("favs");
  const favs = setup.enabled ? [...(setup.favourites || [])].reverse() : [];
  box.hidden = !favs.length;
  box.classList.toggle("open", favsOpen);
  GCKit.keep(box, () => {
    box.replaceChildren();
    if (!favs.length) return;
    const list = el("div", "in-fav-list gk-thin");
    for (const f of favs) list.append(favChip(f));
    const more = button("gk-btn quiet small in-fav-more");
    more.dataset.key = "more";
    more.setAttribute("aria-expanded", String(favsOpen));
    more.addEventListener("click", () => {
      favsOpen = !favsOpen;
      store("inspect-favs-open", favsOpen ? "1" : "0");
      drawFavourites();
    });
    box.append(el("span", "gk-label", "Favourites"), list, more);
    dragToOrder(list);
  });
  fitFavourites();
}

function favChip(f) {
  const where = setup.servers.find((s) => s.id === f.server);
  const chip = el("span", "in-fav-chip");
  chip.dataset.name = f.name;
  chip.dataset.server = String(f.server);
  chip.append(nameChip(f, `Look ${f.name} up${where ? ` (${where.name}, ${where.region})` : ""}, or drag to move`, () => goTo(f.name, f.server)));
  if (favsOpen) {
    const x = button("in-chip-x", "", `Take ${f.name} off your favourites`);
    x.setAttribute("aria-label", x.title);
    x.append(GCKit.icon("cross", "small"));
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
    more.textContent = "Done";
    more.title = "Back to one line of them";
    return;
  }
  const first = list.firstChild;
  // One line is one chip high, whatever the font.
  if (first.offsetHeight) list.style.maxHeight = `${first.offsetHeight}px`;
  const below = [...list.children].filter((c) => c.offsetTop > first.offsetTop + 2).length;
  more.textContent = below ? `+${below} more` : "Edit";
  more.title = (below ? `All ${list.children.length} of your favourites` : "Your favourites") + ", to put in order or take off";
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
  const b = button("gk-btn square quiet in-fav" + (on ? " on" : ""), "", on ? `${c.name} is a favourite: click to take them off` : `Keep ${c.name} as a favourite, to look up again with a click`);
  b.append(GCKit.icon(on ? "star" : "star-empty"));
  b.setAttribute("aria-label", "Favourite");
  b.setAttribute("aria-pressed", String(on));
  b.addEventListener("click", async () => {
    try {
      setup.favourites = await invoke("set_inspect_favourite", { name: c.name, server: c.server, on: !on });
    } catch (e) {
      b.title = sentence(e);
      return;
    }
    const now = star(c);
    const had = document.activeElement === b;
    b.replaceWith(now);
    if (had) now.focus();
    drawFavourites();
  });
  return b;
}

// Someone in an Inspect window of their own: this page stays on whom it's on. (The other ways
// there, Ctrl+click and the like on any name, are eager.js's.)
function inWindow(who, hint = null) {
  invoke("open_inspect", { name: who.name, server: Number(who.server), hint, window: true }).catch((e) => window.GCInShell && window.GCInShell.say && window.GCInShell.say(sentence(e)));
}
// The button for it by the name. None in such a window: there it's the same one again.
function windowed(c) {
  if (!window.GCInShell || window.GCInShell.popped) return null;
  const b = button("gk-btn square quiet in-out", "", `Open ${c.name} in a new window`);
  b.append(GCKit.icon("out"));
  b.setAttribute("aria-label", b.title);
  b.addEventListener("click", () => inWindow(c));
  return b;
}
// Whom the page is on, in the strip of a window of its own ("" for nobody).
const entitle = (name) => window.GCInShell && window.GCInShell.title && window.GCInShell.title(name);

// Nobody to show: what that means and what to do about it, in place of all that's shown of
// someone. "" once there is someone. `settings`: the settings' tab that has its switch.
function say(head, why, settings) {
  const box = $("empty");
  box.hidden = !head;
  for (const id of ["view", "who", "views"]) $(id).hidden = !!head;
  if (!head) return;
  drawn = null;
  entitle("");
  const said = el("div", "gk-empty");
  said.append(el("b", "", head));
  if (why) said.append(el("p", "", why));
  const open = settings && window.GCInShell && window.GCInShell.settings;
  if (open) {
    const b = button("gk-btn", "Open settings");
    b.addEventListener("click", () => open(settings));
    said.append(b);
  }
  box.replaceChildren(said);
}

// `first`: the page's own load, which looks up whoever it was opened on, or was on when the
// launcher let it go (the app has who: inspect.rs).
async function load(first) {
  setup = await invoke("inspect_setup").catch(() => null);
  if (!setup) return;
  setupCame();
  if (!setup.enabled) {
    character = lastLook = null;
    asked++;
    busy = false;
    // (And nobody to go back to: only the ranking can be open.)
    noSteps();
    if (findOpen) tookStep();
    // (Nothing's to go on saying when they were read, or by whose gear they were graded.)
    $("again").hidden = true;
    $("when").textContent = "";
    drawGrading();
  }
  drawSearch();
  const t = setup.target;
  if (first !== true || !setup.enabled) return;
  await seen();
  if (lastLook || opened) return;
  // (Someone or not: it's you again when you play another of your characters by now.)
  if (!t || setup.opens_on) return openOnYou(true);
  const kept = keptLook();
  const same = !!kept && cmpSame(kept, t);
  if (same) {
    tab = kept.tab;
    otherKept = kept.other;
  }
  look(t.name, t.server, false, same);
}

// ---------------------------------------------------------------- a look

// Who they are, at the top: { title, title_grade, name, server, portrait }, their facts (text,
// or a node) and their figures.
function drawWho(c, facts, figs) {
  const text = el("div", "ip-who-text");
  // (The title first, as it's read out; the name stands over it.)
  if (c.title) text.append(cut(c.title, "in-title" + grade(c.title_grade), `${c.title}, the title they wear`));
  const named = el("div", "in-name-row");
  named.append(...[cut(c.name, "gk-title in-name"), star(c), windowed(c)].filter(Boolean));
  entitle(c.name);
  const line = el("div", "gk-facts in-sub");
  line.append(...facts.filter(Boolean).map((f) => (typeof f === "string" ? cut(f) : f)));
  text.append(named, line);
  const nums = el("div", "gk-figs few in-nums");
  nums.append(...figs);
  $("who").replaceChildren(image(c.portrait, "gk-face in-portrait", c.name), text, nums);
}

// The class of who's shown, with its article: "a Chanter", "an Assassin".
const aClass = () => `${/^[AEIOU]/.test(classWord(character.class)) ? "an" : "a"} ${classWord(character.class)}`;

// Someone new, the moment they're asked for: their name, their server and whatever the
// list they were clicked in said of them (`hint`: class, level, gear score, combat
// power, legion), over the outline of a sheet. The index's answer takes its place.
function drawAhead(name, server, hint) {
  const h = hint || {};
  drawn = null;
  $("empty").hidden = true;
  for (const id of ["view", "who", "views"]) $(id).hidden = false;
  $("view").classList.add("in-loading");
  document.body.classList.remove("ip-two");
  const at = setup.servers.find((s) => s.id === Number(server));
  const figs = [];
  if (h.combat_power) figs.push(fig(Number(h.combat_power).toLocaleString("en-US"), "Combat power", "Combat power, as the list you clicked them in had it", "lead"));
  if (h.gear_score) figs.push(fig(Number(h.gear_score).toLocaleString("en-US"), "Gear score", "Gear score, as the list you clicked them in had it"));
  drawWho({ name, server: Number(server) }, [classWord(h.class), h.level ? `Level ${h.level}` : "", h.legion, at && [at.name, at.region].filter(Boolean).join(", ")], figs);
  // (Nothing to go to before they're here.)
  for (const b of $("tabs").querySelectorAll("button")) {
    b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    b.disabled = true;
  }
  $("grading").hidden = true;
  // (Nor by whose gear they're graded: that was the last one's class.)
  $("against").textContent = "";
  $("sources").title = $("sources").textContent;
}

// `keep`: the tab stays as it is, though it's someone else (compare's swap).
// `hint`: what's already known of them, to show while the index is asked.
async function look(name, server, fresh = false, keep = false, hint = null) {
  name = String(name || "").trim();
  if (!name || !server) return;
  // Someone other than the character shown opens on their sheet, wherever the last
  // one was left; the same one asked for again stays where they are.
  const same = character && character.server === Number(server) && character.name.toLowerCase() === name.toLowerCase();
  if (!same && !keep) {
    tab = "sheet";
    $("view").scrollTop = 0;
  }
  if (!same) worn = raising = 0;
  // (find.js: the search's list gives way to who was picked from it.)
  finderClose();
  const mine = ++asked;
  busy = true;
  whyNobody = null;
  lastLook = { name, server };
  $("name").value = name;
  $("server").value = String(server);
  store("inspect-server", String(server));
  $("again").hidden = true;
  // The one shown, asked for again, stays up meanwhile; someone new has their name and
  // what's known of them up at once. (A blank window saying "looking up" was all there
  // was to see for the second or two the index takes.)
  $("when").textContent = same ? "Asking again…" : "Asking the index…";
  if (!same || $("view").hidden) drawAhead(name, server, hint);
  let c;
  try {
    // (Refused as the page was left, it's asked again when the page is back, but only if it's
    // still wanted: inshell.js. `shown`: they're who the page is on from now.)
    c = await invoke("inspect_lookup", { name, server: Number(server), fresh, shown: true }, { wanted: () => mine === asked });
  } catch (e) {
    if (mine !== asked) return;
    busy = false;
    character = null;
    $("when").textContent = "";
    drawGrading();
    whyNobody = { head: `Couldn't look ${name} up`, why: sentence(e), you: !!cmpSame({ name, server: Number(server) }, setup.you) };
    say(whyNobody.head, whyNobody.why);
    return;
  }
  // (Its pictures come from the index too.)
  await seen();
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

// Once the page is the one shown: at once when it is. (In the launcher a page is told so as
// it's shown and left: inshell.js. The index isn't asked for one that was left.)
function seen() {
  if (!document.hidden) return Promise.resolve();
  return new Promise((ok) => {
    const turned = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", turned);
      ok();
    };
    document.addEventListener("visibilitychange", turned);
  });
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
      await seen();
      if (!live() || !queue.length) return;
      const p = queue.shift();
      let detail;
      try {
        detail = await invoke("inspect_piece", { key: c.key, server: c.server, slot: p.slot }, { wanted: live });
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
      GCKit.redraw(drawUpgrades);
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

const MODES = { pve: "PvE", pvp: "PvP", all: "All" };
const MODE_NAMES = { pve: "the PvE gear", pvp: "the PvP gear", all: "all the gear" };
// (A share that rounds to nothing is still somebody.)
const pct = (share) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);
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

// (A band's name, Radiant, is longer than a letter: a row leaves it to the title.)
function badge(grade, title) {
  const b = el("span", "in-grade" + (grade.letter.length > 3 ? " word" : "") + gradeClass(grade.letter));
  b.append(el("span", "in-grade-letter", grade.letter), el("span", "in-grade-score", String(Math.round(grade.score))));
  b.title = title;
  return b;
}

// The choices at the end of the tabs' line, and whose gear the grades are against.
function drawGrading() {
  const g = setup.grades;
  const box = $("grading");
  box.hidden = !g.available || !character;
  const said = box.hidden
    ? ""
    : against
      ? `of ${MODE_NAMES[g.mode]} of ${against.players.toLocaleString("en-US")} top ${classWord(character.class)}s in Korea`
      : `none for ${classWord(character.class) || "this class"}`;
  // (After whose counts they are: see drawCredit.)
  $("against").textContent = said ? `, ${said}.` : "";
  $("sources").title = $("sources").textContent;
  box.title = against ? `Graded by the counts ${said}` : `No counts to grade by: ${said}`;
  if (box.hidden) return;
  // (The app says the choice back, as it does when the settings page changes it.)
  radios($("systems"), g.systems.map((s) => [s, s, SYSTEM_TIPS[s] || ""]), g.system, (s) => {
    if (s !== setup.grades.system) invoke("set_inspect_grading", { system: s }).catch(() => {});
  });
  radios($("modes"), g.modes.map((m) => [m, MODES[m] || m, `Grade each piece against ${MODE_NAMES[m]} of the class's top players`]), g.mode, setMode);
}

// The switch saves the choice; the app says so back (as it does when the settings page
// changes it), and the pieces are graded again.
function setMode(mode) {
  if (mode !== setup.grades.mode) invoke("set_inspect_grades", { mode }).catch(() => {});
}

async function modeChanged(mode) {
  await seen();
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
  await seen();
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
  $("credit").textContent = g.available ? ` Grades as ${held() ? "aion2index.com" : "kisk.app"}, counts by cielui.com, ${g.taken}` : "";
  $("graded").textContent = g.available ? ` ${sentence(SYSTEM_TIPS[g.system] || "")} The counts are of what Korea's top players wear.` : "";
  $("sources").title = $("sources").textContent;
}

// Their gear in a word: the graded pieces' scores, averaged.
function drawOverall() {
  const slot = $("overall");
  if (!slot) return;
  // The Arcana are left out: theirs is a stand-in of our own, not the same measure.
  const graded = character.gear.filter((p) => p.group !== "arcana").map((p) => pieces[p.slot]).filter((d) => d && d.grade);
  slot.replaceChildren();
  if (!graded.length) return;
  const score = graded.reduce((s, d) => s + d.grade.score, 0) / graded.length;
  const count = {};
  for (const d of graded) count[d.grade.letter] = (count[d.grade.letter] || 0) + 1;
  const spread = setup.grades.letters.map(([, l]) => (count[l] ? `${count[l]} × ${l}` : "")).filter(Boolean).join(", ");
  const title = `The graded pieces' scores, averaged (${graded.length} pieces: the weapons, armour and accessories with lines to reroll)\n${spread}\nThe Arcana have grades of their own, not counted here`;
  const b = el("b");
  b.append(badge({ score, letter: letterOf(score) }, title));
  slot.append(b, cut("Gear grade", "", title));
}

// ---------------------------------------------------------------- upgrades

const points = (n) => `+${n >= 9.5 ? Math.round(n) : n.toFixed(1)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function drawTabs() {
  for (const b of $("tabs").querySelectorAll("button")) {
    b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    b.disabled = false;
  }
  $("sheet").hidden = tab !== "sheet";
  $("upgrades").hidden = tab !== "upgrades";
  $("daevanion").hidden = tab !== "daevanion";
  $("compare").hidden = tab !== "compare";
  document.body.classList.remove("ip-two");
  // (compare.js: the character beside another.)
  if (tab === "compare" && otherKept && character) {
    const { name, server } = otherKept;
    otherKept = null;
    compareWith(name, server);
  } else if (tab === "compare") drawCompare();
  if (tab === "daevanion" && character) {
    drawDaevanion();
    // (Alongside the pieces, if those are still coming.)
    if (!busy) loadBoards();
  }
}

// What a piece is called where the best of its kind is meant: an Arcana by its kind of card
// ("Bell"), and by its grade too when that isn't the highest, since each kind carries skills
// of its own and each grade its own number of levels.
function kindOf(p, d) {
  if (p.group !== "arcana") return p.label;
  const kind = (d && d.category) || "arcana";
  return p.grade && p.grade !== "Unique" ? `${p.grade} ${kind}` : kind;
}

// An Arcana below Unique is held against the best of its own grade: a word for its badge,
// since a Unique beside it can be the better card and score less.
const ownScale = (p) => (p.group === "arcana" && p.grade && p.grade !== "Unique" ? `\nA Unique one is held against a better card than that, so the two scores don't compare` : "");

// What there is to do to a piece: steps (a label with what to say, or with the lines to
// hope for), and how much its grade stands to gain by the rerolls.
function upgradesOf(p, d) {
  const steps = [];
  const step = (label, text, hopes) => steps.push({ label, text, hopes });
  const plan = d.plan;
  let gain = 0;
  if (p.group === "arcana") {
    // (One that carries stats has no skills to raise; one below Unique starts with fewer than
    // it can have.)
    const raises = !d.skills.length ? "" : p.grade === "Unique" ? " Each level raises one of its skills." : " Each level adds a skill or raises one.";
    if (d.max_enchant && p.enchant < d.max_enchant) step("Enchant", `+${p.enchant} of +${d.max_enchant}.${raises}`);
    // (Only skills this kind of card can carry, and only where they'd be better than its own.)
    if (plan && plan.rerolls.length) step("Fewest carry", plan.rerolls.map((r) => r.name).join(", "));
    if (plan && plan.hopes.length) step("Wanted", "", plan.hopes);
    return { steps, gain };
  }
  if (plan && d.grade) {
    gain = plan.potential ? Math.max(0, plan.potential.score - d.grade.score) : 0;
    const lines = d.lines.length + d.skills.length;
    if (plan.reset_all) step("Reset", `Start its lines over: none of the ${lines} is one top ${classWord(character.class)}s carry here.`);
    else if (plan.rerolls.length) step("Reroll", plan.rerolls.map((r) => r.name).join(", "));
    if (plan.hopes.length && (plan.rerolls.length || plan.room)) step("Hope for", "", plan.hopes);
    if (plan.room && plan.room_adds >= 0.5) step("Add a line", `Room for ${plural(plan.room, "more line")} with a Philosopher's Stone: up to ${points(plan.room_adds)}.`);
    if (d.soul_bind && Number(d.soul_bind) < 100) step("Bind", `${d.soul_bind}% bound. Bind its lines fully${plan.rerolls.length ? " once the rerolls have landed" : ""}.`);
  }
  if (d.max_enchant && p.enchant < d.max_enchant) step("Enchant", `+${p.enchant} of +${d.max_enchant}`);
  const stones = (d.stone_slots || 0) - d.stones.length;
  if (stones > 0) step("Stones", `${plural(stones, "manastone slot")} empty of ${d.stone_slots}`);
  if ((d.theostone_slots || 0) > d.theostones.length) step("Theostone", "None set");
  return { steps, gain };
}

// The steps, as they stand in a plan.
function stepsBox(p, steps) {
  const box = el("div", "ip-steps");
  for (const s of steps) {
    if (!s.hopes) box.append(row(s.label, [el("span", "", s.text)], "step"));
    else box.append(hopeTable(p, s.label, s.hopes));
  }
  return box;
}

// The lines to hope for: how many of the top players carry each, and what it would add.
function hopeTable(p, label, hopes) {
  const arcana = p.group === "arcana";
  const who = `top ${classWord(character.class)}s`;
  const adds = hopes.some((h) => h.adds);
  const t = el("div", `gk-rows ip-hopes${adds ? " adds" : ""}`);
  const head = el("div", "gk-rhead");
  head.append(el("span", "", label), headNum("Carried by", `The share of ${who} who carry it`));
  if (adds) head.append(headNum("Adds", "What it would add to this piece's score, of 100"));
  t.append(head);
  for (const h of hopes) {
    const r = el("div", "gk-r in-hope");
    const title = `${pct(h.share)} of ${who} carry ${h.name}` + (arcana ? " on their gear" : h.elsewhere ? ELSEWHERE : ` on their ${p.label}`) + (h.adds ? (held() ? `\nIt would add ${points(h.adds)} to this piece's score` : `\nIt would add up to ${points(h.adds)} to this piece's score (at the best this piece rolls)`) : "");
    r.title = title;
    r.append(cut(h.name + (h.skill && !arcana ? " +1" : ""), "who", title), shareOf(h.share));
    if (adds) r.append(el("span", "gk-num main", h.adds ? points(h.adds) : ""));
    t.append(r);
  }
  return t;
}
function headNum(text, title) {
  const s = el("span", "gk-num", text);
  s.title = title;
  return s;
}

// The upgrades view: the pieces with the most to gain first, then the ones with only
// something to fill in, then the Arcana; and beside them the plan for the one picked, which
// is the first until you pick.
const RANKS = [
  ["Most to gain", "By rerolling, the biggest gain first"],
  ["To fill in", "Nothing to reroll"],
  ["Arcana", "Graded by our own estimate"],
];
const rankOf = (r) => (r.p.group === "arcana" ? 2 : r.gain >= 0.5 ? 0 : 1);

function drawUpgrades() {
  if (!character) return;
  const rows = [];
  let waiting = 0;
  for (const p of character.gear) {
    const d = pieces[p.slot];
    if (!d) waiting++;
    if (!d || d.error) continue;
    const u = upgradesOf(p, d);
    if (u.steps.length) rows.push({ p, d, ...u });
  }
  rows.sort((a, b) => rankOf(a) - rankOf(b) || b.gain - a.gain);
  const said = [];
  if (waiting) said.push(`Reading their pieces, ${character.gear.length - waiting} of ${character.gear.length}…`);
  if (!setup.grades.available) said.push("No counts to grade by: only what's empty or not enchanted shows.");
  $("up-said").hidden = !said.length;
  $("up-said").textContent = said.join(" ");

  const now = rows.find((r) => r.p.slot === raising) || rows[0];
  const list = $("up-list");
  const at = list.scrollTop;
  GCKit.keep(list, () => {
    list.replaceChildren();
    let group = null;
    rows.forEach((r, i) => {
      const rank = rankOf(r);
      if (!group || group.dataset.rank !== String(rank)) {
        group = el("div", "ip-up-group");
        group.dataset.rank = String(rank);
        const head = el("div", "gk-part-head ip-up-head");
        head.append(el("h2", "gk-label", RANKS[rank][0]), el("span", "gk-note", setup.grades.available ? RANKS[rank][1] : ""));
        group.append(head);
        list.append(group);
      }
      group.append(upRow(r, i + 1, r === now));
    });
    if (!rows.length && !waiting) {
      const none = el("div", "gk-empty");
      none.append(el("b", "", "Nothing to do"), el("p", "", "Every piece is where it can be."));
      list.append(none);
    }
  });
  list.scrollTop = at;
  $("up-panel").hidden = !now;
  $("upgrades").classList.toggle("ip-one", !now);
  const plan = $("up-plan");
  const down = plan.scrollTop;
  plan.replaceChildren(...(now ? planOf(now, now === rows[0] && rankOf(now) === 0) : []));
  plan.scrollTop = down;
}

function upRow(r, n, on) {
  const b = button("gk-item ip-up" + grade(r.p.grade));
  b.dataset.key = `up-${r.p.slot}`;
  b.setAttribute("aria-pressed", String(on));
  const gains = rankOf(r) === 0;
  const main = el("span", "main");
  const under = gains ? r.p.label : r.steps.map((s, i) => (i ? s.label.toLowerCase() : s.label)).join(", ");
  main.append(cut(called(r.p), "", `${called(r.p)}, ${r.p.label}`), el("small", "", capital(under)));
  main.lastElementChild.title = capital(under);
  b.append(el("span", "ip-up-n", String(n)), image(r.p.icon, "gk-face in-icon", r.p.name), main);
  if (gains) {
    const to = r.d.plan.potential;
    const bar = meter(r.d.grade.score / 100, to.score / 100);
    bar.title = `Its grade now is ${r.d.grade.score.toFixed(1)} of 100, and could be ${to.score.toFixed(1)}`;
    b.append(bar, el("span", "gk-num ip-up-gain", points(r.gain)));
  }
  b.addEventListener("click", () => {
    raising = r.p.slot;
    $("up-plan").scrollTop = 0;
    drawUpgrades();
  });
  return b;
}

// The plan for one piece: from where to where, and the steps; beside them, where there's
// room, what's on it now.
function planOf(r, first) {
  const { p, d } = r;
  const to = d.plan && d.plan.potential;
  const gains = d.grade && to && r.gain >= 0.5;
  const head = pieceHead(p, d);
  const grades = el("span", "ip-from-to");
  if (d.grade) grades.append(badge(d.grade, `Its grade now: ${d.grade.score.toFixed(1)} of 100`));
  if (gains) {
    const then = badge(to, held() ? `With each line that counts nothing replaced by the best line left: ${to.score.toFixed(1)} of 100` : `With each reroll landed on the best line left, at the best this piece rolls: ${to.score.toFixed(1)} of 100`);
    grades.append(GCKit.icon("right", "small"), then);
  }
  head.append(grades);
  if (first) head.querySelector(".in-card-title").append(el("span", "gk-tag", "Up next"));
  const plan = el("div", "ip-plan");
  // Where it is and where it could be, of 100.
  if (gains) plan.append(meter(d.grade.score / 100, to.score / 100));
  plan.append(stepsBox(p, r.steps));
  const has = section("On it now");
  has.className += " ip-has";
  has.append(...pieceBody(p, d));
  const both = el("div", "ip-plan-both");
  both.append(plan, has);
  return [head, both];
}

// ---------------------------------------------------------------- the character

// Their legion: with legion lists on, a click opens it in the legions page (which asks
// kisk.app for their server's legions and the legion's members).
function legionOf(c) {
  if (!setup || !setup.legions) {
    const legion = el("span", "in-legion", c.legion);
    legion.title = "Their legion";
    return legion;
  }
  const b = el("button", "gk-link in-legion", c.legion);
  b.type = "button";
  b.title = "Their legion: click to open it in the legions page (asks kisk.app for it)";
  b.addEventListener("click", () =>
    invoke("open_legions", { server: c.server, legion: c.legion }).catch((e) => {
      b.title = sentence(e);
    }),
  );
  return b;
}

// Refresh was pressed with the keys on it: it's away while the index is asked.
let againKeys = false;

function draw() {
  const c = (drawn = character);
  $("view").classList.remove("in-loading");
  say("");
  $("again").hidden = false;
  // (Asked again with the keys on it: they're back on it, if they went nowhere else.)
  if (againKeys && (!document.activeElement || document.activeElement === document.body) && (!document.hasFocus || document.hasFocus())) $("again").focus({ preventScroll: true });
  againKeys = false;
  const at = new Date(c.fetched_ms);
  $("when").textContent = `As of ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  const figs = [];
  if (c.combat_power) figs.push(fig(c.combat_power.toLocaleString("en-US"), "Combat power", "Combat power", "lead"));
  if (c.gear_score) figs.push(fig(c.gear_score.toLocaleString("en-US"), "Gear score"));
  const overall = el("div", "gk-fig");
  overall.id = "overall";
  figs.push(overall);
  // (Their legion, when they're in one, then where they play.)
  drawWho(c, [classWord(c.class), c.level ? `Level ${c.level}` : "", c.race, c.legion && legionOf(c), [c.server_name, c.region].filter(Boolean).join(", ")], figs);
  drawGrading();
  drawCredit();

  drawGear();
  $("stats").replaceChildren(statsSection(c), titlesSection(c), boardsSection(c), companionsSection(c));
  $("skills").replaceChildren(...skillSections(c));
  drawParts();
  drawTabs();
  drawUpgrades();
  $("view").scrollTop = 0;
}

// ---------------------------------------------------------------- the gear

// The whole set, two columns of rows (one where the letters are large) and the Arcana under
// them, each with its grade as it comes; the one picked open beside it.
function drawGear() {
  const c = character;
  if (!c.gear.some((p) => p.slot === worn)) worn = c.gear.length ? c.gear[0].slot : 0;
  const of = (...groups) => c.gear.filter((p) => groups.includes(p.group));
  const set = c.gear.filter((p) => p.group !== "arcana");
  const box = $("gear");
  if (!c.gear.length) {
    const none = el("div", "gk-empty");
    none.append(el("b", "", "Nothing worn"), el("p", "", "As far as the index says."));
    box.replaceChildren(none);
  } else {
    // (One list for the arrow keys.)
    const list = el("div", "gk-list ip-set");
    const column = (list) => {
      const col = el("div", "ip-column");
      col.append(...list.map(gearRow));
      return col;
    };
    const head = el("div", "gk-part-head ip-set-head");
    head.append(el("h2", "gk-label", "Gear"), el("span", "gk-note", plural(set.length, "piece")));
    list.append(head, column(of("weapons", "armour")), column(c.gear.filter((p) => !["weapons", "armour", "arcana"].includes(p.group))));
    const arcana = of("arcana");
    if (arcana.length) {
      const title = el("div", "gk-part-head ip-set-head");
      title.append(el("h2", "gk-label", "Arcana"));
      if (setup.grades.available) title.append(el("span", "gk-note", "Graded by our own estimate"));
      const strip = el("div", "ip-arcana");
      strip.append(...arcana.map(gearRow));
      list.append(title, strip);
    }
    box.replaceChildren(list);
  }
  drawOpen();
}

function gearRow(p) {
  const b = button("gk-item ip-piece" + grade(p.grade));
  b.dataset.piece = String(p.slot);
  b.dataset.key = `piece-${p.slot}`;
  b.title = [`${p.enchant ? `+${p.enchant} ` : ""}${called(p)}`, [p.grade, p.label].filter(Boolean).join(" "), p.name ? "" : `Item ${p.id}`].filter(Boolean).join("\n");
  b.setAttribute("aria-pressed", String(p.slot === worn));
  const main = el("span", "main");
  const under = el("small");
  if (p.enchant) under.append(el("span", "in-plus", `+${p.enchant}`), " ");
  under.append(el("span", "ip-slot", p.label));
  if (p.exceed) under.append(" ", el("span", "in-exceed", `exceed ${p.exceed}`));
  main.append(el("span", "gk-cut", called(p)), under);
  const end = el("span", "ip-end gk-note", "…");
  b.append(el("i", "ip-mark"), image(p.icon, "gk-face in-icon", p.name), main, end);
  b.addEventListener("click", () => {
    worn = p.slot;
    for (const o of $("gear").querySelectorAll("[data-piece]")) o.setAttribute("aria-pressed", String(o.dataset.piece === String(p.slot)));
    drawOpen();
    $("rest").scrollTop = 0;
    if (part !== "piece") pickPart("piece");
  });
  return b;
}

// A piece's row, once it's been read: its grade, and a mark in the grade's colour at the
// row's edge, so that a weak one shows.
function drawRow(p) {
  const b = $("gear").querySelector(`[data-piece="${p.slot}"]`);
  if (!b) return;
  const d = pieces[p.slot];
  const end = b.querySelector(".ip-end");
  const mark = b.querySelector(".ip-mark");
  end.replaceChildren();
  mark.className = "ip-mark" + (d && d.grade ? gradeClass(d.grade.letter) : "");
  const old = b.querySelector(".ip-more");
  if (old) old.remove();
  if (!d) return end.append("…");
  if (d.error) {
    const w = GCKit.icon("warning", "small");
    w.title = sentence(d.error);
    return end.append(w);
  }
  if (d.grade) end.append(badge(d.grade, gradeSaid(p, d)));
  // (Where there's room: the item's level.)
  if (d.level) b.querySelector("small").append(el("span", "ip-more", `, level ${d.level}`));
}

// Which of the three stands beside the gear.
let part = chosen("inspect-beside") || "piece";
function drawParts() {
  GCKit.pick($("parts"), part);
  $("rest").dataset.part = part;
}
function pickPart(to) {
  part = to;
  choose("inspect-beside", to);
  $("rest").scrollTop = 0;
  drawParts();
}

// The piece that's open: its card, which turns to the best piece of its slot, and under it
// the plain way to turn it; then, where there's room, what would raise it.
function drawOpen() {
  const p = character.gear.find((x) => x.slot === worn);
  if (!p) {
    $("piece").replaceChildren(el("p", "gk-note ip-none", "Nothing to show."));
    return;
  }
  const faces = el("div", "gk-seg ip-faces");
  faces.setAttribute("role", "radiogroup");
  faces.setAttribute("aria-label", "This piece or the best");
  faces.hidden = true;
  $("piece").replaceChildren(card(p), faces, el("div", "ip-raise"));
  drawPiece(p);
}

// What a piece is, in facts: its slot (and what kind of weapon), the item's level, and how far
// its lines are bound, only when it has lines to bind and they aren't all.
function factsOf(p, d) {
  const facts = [capital(p.label) + (d && p.group === "weapons" && d.category ? `, ${d.category}` : "")];
  if (!d || d.error) return facts;
  if (d.level) facts.push(`Level ${d.level}`);
  if ((d.lines.length || d.skills.length) && d.soul_bind && Number(d.soul_bind) < 100) facts.push(`Bound ${d.soul_bind}%`);
  return facts;
}

// Its picture, its name in its rarity's colour, and its facts.
function pieceHead(p, d) {
  const head = el("div", "in-card-head" + grade(p.grade));
  const words = el("div", "in-card-words");
  const title = el("div", "in-card-title");
  const name = cut("", "in-card-name", p.name || `Item ${p.id}`);
  if (p.enchant) name.append(el("span", "in-plus", `+${p.enchant} `));
  name.append(called(p));
  title.append(name);
  const facts = el("div", "gk-facts in-card-sub");
  facts.append(...factsOf(p, d).map((f) => el("span", "", f)));
  if (p.exceed) facts.append(el("span", "in-exceed", `Exceeded ${p.exceed === 1 ? "once" : `${p.exceed} times`}`));
  words.append(title, facts);
  head.append(image(p.icon, "gk-face in-icon", p.name), words);
  return head;
}

// The open piece: its icon in its rarity's colour, enchant and name, then its lines once
// they've come.
function card(p) {
  const li = el("article", "in-card in-turns" + grade(p.grade));
  li.dataset.slot = String(p.slot);
  const body = el("div", "in-card-body");
  // The piece is one face of the card; a graded piece's card turns over to the best
  // piece of its slot (drawIdeal), stacked in the same place.
  const front = el("div", "in-face front");
  front.append(pieceHead(p, null), body);
  const faces = el("div", "in-faces");
  faces.append(front);
  li.append(faces);
  return li;
}

function pair(name, value) {
  const s = el("span", "in-pair");
  s.append(statName(name));
  if (value) s.append(" ", el("span", "in-pair-value", value));
  return s;
}

// A line the global game's gear rolls on this slot and Korea's doesn't (Move Speed on
// earrings, Might and Precision on accessories…): nobody there can be counted carrying
// it here, so its share is of the slot they do carry it on most, as kisk.app has it.
const ELSEWHERE = ", on the slot that carries it most (Korea's gear doesn't roll it on this one)";

// How many of the class's top players carry it (a dash for none that count).
function shareOf(share) {
  return el("span", "gk-num in-share" + (share >= 0.75 ? " high" : share >= 0.25 ? " mid" : " low"), share > 0 ? pct(share) : "–");
}

// A line of a graded piece: after it, the share of the class's top players who carry it
// on this slot (a dash under the eight most carried, which counts as nothing).
function gradedLine(name, value, part, slotLabel, skill, icon) {
  const r = el("div", "gk-r");
  const who = `top ${classWord(character.class)}s`;
  let title = value ? `${name} ${value}` : name;
  if (part && slotLabel === "arcana") title = part.share > 0 ? `${pct(part.share)} of ${who} carry ${name} on their gear (on the slot that carries it most)\nCounts that share times its level` : `${who} don't carry ${name} on their gear: it counts as nothing`;
  // aion2index's way: a line counts whole, three quarters or nothing.
  else if (part && held()) {
    const carried = part.share > 0 ? `${pct(part.share)} of ${who} carry ${name}` + (part.elsewhere ? ELSEWHERE : ` on their ${slotLabel}`) : `${who} don't carry ${name} on their ${slotLabel}`;
    const counts = part.weight >= 1 ? "Counts as a whole line: among the lines they carry most there" : part.weight > 0 ? "Counts as three quarters of a line: they carry it, but it isn't among the ones they carry most there" : "Counts as nothing: a line to replace";
    title = `${carried}\n${counts}`;
  } else if (part)
    title =
      part.share > 0
        ? `${pct(part.share)} of ${who} carry ${name}` + (part.elsewhere ? ELSEWHERE : ` on their ${slotLabel}`) + (skill ? "" : `\nThis roll is ${pct(part.of_largest)} of the largest the slot has`) + `\nCounts ${(part.share * part.of_largest * 100).toFixed(0)} toward the piece`
        : `${name} isn't among the eight ${skill ? "skills" : "lines"} ${who} carry most on their ${slotLabel}: it counts as nothing`;
  title = capital(title);
  const named = el("span", "gk-with who");
  if (skill) named.append(image(icon, "gk-face", name));
  named.append(cut(name, "", title));
  r.title = title;
  r.append(named, el("span", "gk-num main", value));
  if (part) {
    const share = shareOf(part.share);
    share.classList.toggle("zero", part.weight === 0);
    r.append(share);
  }
  return r;
}

// A word, and beside it what goes with it, two to a line.
function row(label, kids, className) {
  const r = el("div", "in-row" + (className ? ` ${className}` : ""));
  r.append(el("span", "in-row-label", label));
  const v = el("span", "in-row-values");
  v.append(...kids);
  r.append(v);
  return r;
}

// What's on a piece: its own lines and the skills it raises, then what every such piece has,
// its stones and its set.
function pieceBody(p, d) {
  const out = [];
  if (d.lines.length || d.skills.length) {
    const t = el("div", `gk-rows ip-lines${d.grade ? " graded" : ""}`);
    const head = el("div", "gk-rhead");
    head.append(el("span", "", d.lines.length ? (d.skills.length ? "Lines and skills" : "Lines") : "Skills"), el("span", "gk-num", d.lines.length ? "Roll" : "Level"));
    if (d.grade) head.append(headNum("Carried by", `The share of the class's top players who carry it. Green is three quarters of them or more, yellow a quarter`));
    t.append(head);
    for (const l of d.lines) t.append(gradedLine(l.name, l.value, d.grade && l.part, p.label, false));
    for (const s of d.skills) t.append(gradedLine(s.name, `+${s.level}`, d.grade && s.part, p.label, true, s.icon));
    out.push(t);
  }
  const more = el("div", "ip-rows");
  if (d.main.length) {
    const own = d.lines.length || (d.skills.length && p.group !== "arcana");
    more.append(row(own ? "Base" : "Gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value)), "fit"));
  }
  if (d.stones.length) {
    const stones = d.stones.map((s) => {
      const e = pair(s.name, s.value);
      e.className += grade(s.grade) + " in-stone";
      e.title = `${s.name} ${s.value}, ${s.grade}`;
      return e;
    });
    more.append(row("Stones", stones, "one"));
  }
  for (const t of d.theostones) {
    const e = el("span", "in-pair" + grade(t.grade) + " in-stone ip-whole");
    e.append(cut(t.name.replace(/^Theostone:\s*/, ""), "", t.text || t.name));
    e.title = t.text;
    more.append(row("Theostone", [e]));
  }
  if (d.set) {
    const e = el("span", "ip-set-of ip-whole");
    e.append(el("span", "", `${d.set.name}, ${d.set.worn} worn`));
    for (const b of d.set.bonuses) {
      const has = d.set.worn >= b.pieces;
      const line = el("span", "ip-bonus" + (has ? " has" : ""));
      line.append(has ? GCKit.icon("check", "small") : el("span", "ip-gap"), el("span", "", `${b.pieces} pieces: ${b.text}`));
      e.append(line);
    }
    more.append(row("Set", [e]));
  }
  if (more.children.length) out.push(more);
  if (!out.length) out.push(el("p", "gk-note", "Nothing on it."));
  return out;
}

// What a grade says, in its title.
function gradeSaid(p, d) {
  const g = d.grade;
  if (p.group === "arcana") return `Grade ${g.letter}, ${g.score.toFixed(1)} of 100 (our own estimate, not kisk's Arcana grade)\nEach skill counts how widely top ${classWord(character.class)}s carry it on their gear, times its level\n100 is the best ${kindOf(p, d)} there can be: of the skills it can carry, the ones they carry most, at the highest levels it can reach${ownScale(p)}`;
  return held()
    ? `${g.letter}, ${g.score.toFixed(1)} of 100: its lines against the best this ${p.label} could hold\n(100 is every line it holds among the ones top ${classWord(character.class)}s carry most there; how big a line rolled doesn't count)`
    : `Grade ${g.letter}, ${g.score.toFixed(1)} of 100: its lines against the best ${p.label} top ${classWord(character.class)}s could wear\n(100 is the lines they carry most, all at the largest roll)`;
}

// A piece came (or was graded anew): its row, and its card when it's the one that's open.
function drawPiece(p) {
  drawRow(p);
  compareRefresh();
  const li = $("view").querySelector(`.in-card[data-slot="${p.slot}"]`);
  if (!li) return;
  const d = pieces[p.slot];
  const raise = $("piece").querySelector(".ip-raise");
  raise.replaceChildren();
  // The piece's own face (the card's other face has a head and a body too).
  const face = li.querySelector(".in-face.front");
  const body = face.querySelector(".in-card-body");
  const head = pieceHead(p, d);
  face.querySelector(".in-card-head").replaceWith(head);
  if (!d || d.error) {
    body.replaceChildren(el("p", "gk-note", d ? sentence(d.error) : "Reading it…"));
    drawIdeal(li, p, null);
    return;
  }
  const tip = [`${p.grade} ${d.category || p.label}`.trim()];
  if (d.max_enchant) tip.push(`Enchant ${p.enchant} of ${d.max_enchant}` + (d.max_exceed ? `, exceed ${p.exceed} of ${d.max_exceed}` : ""));
  head.title = tip.join("\n");
  if (d.grade) head.append(badge(d.grade, gradeSaid(p, d)));
  body.replaceChildren(...pieceBody(p, d));
  drawIdeal(li, p, d);
  const { steps } = upgradesOf(p, d);
  if (steps.length) {
    const s = section("To raise it");
    s.append(stepsBox(p, steps));
    raise.append(s);
  }
}

// ---------------------------------------------------------------- the best piece of a slot
//
// A graded piece's card has a corner (bottom right) that turns it over to the best piece
// of its slot for the class: the lines a score of 100 is made of, and which of them
// this piece has. (The choice under the card does the same.) The turn is an edge crossing the
// card from that corner, one face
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
  const choice = $("piece").querySelector(".ip-faces");
  choice.hidden = !ideal;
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
  back.replaceChildren(...idealFace(p, d));
  radios(choice, [["own", "This piece", `The ${kindOf(p, d)} they wear`], ["best", "Best in slot", `The best ${kindOf(p, d)} for ${aClass()}: ${aims(p)}`]], flipped.has(p.slot) ? "best" : "own", (to) => {
    if ((to === "best") !== flipped.has(p.slot)) flip(li, p);
  });
  choice.lastElementChild.append(el("span", "gk-count", `${ideal.have} of ${ideal.lines.length}`));
  if (!corner) {
    corner = button("in-flip");
    corner.addEventListener("click", () => flip(li, p));
    li.append(corner);
    warm(li);
  }
  if (!li.classList.contains("flipping")) settle(li, p);
}

// What the best piece shows: an Arcana has skills, not lines.
const aims = (p) => (p.group === "arcana" ? "the skills to aim for" : "the lines to aim for");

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
  const kind = kindOf(p, pieces[p.slot]);
  corner.title = on ? `Back to this ${kind}` : `The best ${kind} for ${aClass()}: ${aims(p)}, and which of them this one has`;
  corner.setAttribute("aria-label", corner.title);
}

function flip(li, p) {
  if (li.classList.contains("flipping")) return;
  const on = !flipped.has(p.slot);
  if (on) flipped.add(p.slot);
  else flipped.delete(p.slot);
  GCKit.pick($("piece").querySelector(".ip-faces"), on ? "best" : "own");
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
function idealFace(p, d) {
  const ideal = d.ideal;
  const arcana = p.group === "arcana";
  const kind = kindOf(p, d);
  const who = `top ${classWord(character.class)}s`;
  const title = el("div", "in-card-title");
  title.append(cut(`Best ${kind} for ${aClass()}`, "in-card-name"));
  const words = el("div", "in-card-words");
  const sub = el("div", "gk-facts in-card-sub");
  sub.append(el("span", "", `Theirs has ${ideal.have} of these ${ideal.lines.length}`));
  // (kisk's best piece has the most lines there are, which only crafted gear holds.)
  const holds = Math.max((d.rerolls || 0) + 1, d.lines.length + d.skills.length);
  if (!arcana && !held() && holds < ideal.lines.length) sub.append(el("span", "", `It can hold ${holds}`));
  const rest = arcana && ideal.lines.length < d.skills.length ? "\nAny others it can carry fill it up: too few carry those for the counts to have them" : "";
  sub.title = arcana ? `Of the skills a ${kind} can carry, the ones ${who} carry most on their gear${rest}` : held() ? `The lines ${who} carry most on their ${p.label}` : `The lines ${who} carry most on their ${p.label}, at the largest each rolls there`;
  words.append(title, sub);
  const head = el("div", "in-card-head");
  const sign = el("span", "in-icon in-ideal-icon");
  sign.append(GCKit.icon("star"));
  head.append(
    sign,
    words,
    badge(
      { letter: letterOf(100), score: 100 },
      arcana
        ? `What 100 is for a ${kind} (our own estimate): of the skills it can carry, the ones ${who} carry most on their gear, at the highest levels it can reach`
        : held()
          ? `What 100 is: every line the ${p.label} holds among the ones ${who} carry most there`
          : `What 100 is: the lines ${who} carry most on their ${p.label}, all at the largest roll`,
    ),
  );
  const lines = el("div", "gk-rows ip-ideal");
  const top = el("div", "gk-rhead");
  top.append(el("span", "", "Has it"), el("span", "", arcana ? "Skill" : "Line"), headNum(arcana ? "Level" : "Largest", arcana ? "The level it would have, fully enchanted: a skill goes no higher than 4 on a card" : "The largest it rolls on this slot"), headNum("Carried by", `The share of ${who} who carry it`));
  lines.append(top, ...ideal.lines.map((l) => idealLine(l, p, arcana)));
  const body = el("div", "in-card-body");
  body.append(lines);
  return [head, body];
}

// One of its lines: a tick when the piece has it, the largest it rolls there, the share
// of the class's top players who carry it and a bar as long.
function idealLine(l, p, arcana) {
  const line = el("div", "gk-r in-ideal-line" + (l.have ? " have" : ""));
  const where = arcana ? " on their gear (on the slot that carries it most)" : l.elsewhere ? ELSEWHERE : ` on their ${p.label}`;
  const tip = [`${pct(l.share)} of top ${classWord(character.class)}s carry ${l.name}${where}`];
  if (l.value && !l.skill) tip.push(`${l.value} is the largest it rolls on this slot`);
  tip.push(l.have ? "Theirs has it" : "Theirs doesn't have it");
  line.title = tip.join("\n");
  const mark = GCKit.icon(l.have ? "check" : "minus", l.have ? "small gk-ok" : "small");
  const share = el("span", "in-ideal-share");
  share.append(meter(l.share), el("span", "gk-num", pct(l.share)));
  line.append(mark, cut(l.name, "who", line.title), el("span", "gk-num", l.value || ""), share);
  return line;
}

// ---------------------------------------------------------------- stats, titles, boards, skills

// A name and its figure, on one line.
function kv(name, value, title) {
  const r = el("div", "in-kv");
  r.append(name, el("span", "gk-num in-kv-value", value));
  if (title) r.title = title;
  return r;
}

function statsSection(c) {
  const s = section("Stats");
  const main = c.stats.filter((x) => x.kind === "main");
  if (main.length) {
    const figs = el("div", "gk-figs in-stats");
    for (const st of main) figs.append(fig(String(st.value), st.name, [st.name, ...st.effects].join("\n")));
    s.append(figs);
  }
  const divine = c.stats.filter((x) => x.kind === "divine");
  if (divine.length) {
    const list = el("div", "in-divine");
    for (const st of divine) {
      const title = [plainName(st.name), ...st.effects].join("\n");
      const name = statName(st.name);
      name.title = title;
      list.append(kv(name, String(st.value), title));
    }
    s.append(list);
  }
  if (!main.length && !divine.length) s.append(el("p", "gk-note", "None, as far as the index says."));
  return s;
}

function titlesSection(c) {
  const s = section("Titles", c.titles.total ? `${c.titles.owned} of ${c.titles.total}` : "");
  for (const t of c.titles.worn) {
    const r = el("div", "in-title-row");
    r.append(el("span", "in-row-label", capital(t.category)), cut(t.name, "in-title-name" + grade(t.grade)), el("span", "gk-num gk-note", t.total ? `${t.owned} of ${t.total}` : ""));
    if (t.effects.length) r.append(el("span", "in-title-effects", t.effects.join(", ")));
    s.append(r);
  }
  if (!c.titles.worn.length) s.append(el("p", "gk-note", "None worn."));
  return s;
}

function boardsSection(c) {
  const s = section("Daevanion", c.boards.length ? `${c.boards.reduce((n, b) => n + b.open, 0).toLocaleString("en-US")} nodes open` : "");
  for (const b of c.boards) {
    const r = el("div", "in-board");
    r.append(cut(b.name), meter(b.total ? b.open / b.total : 0), el("span", "gk-num", `${b.open} of ${b.total}`));
    s.append(r);
  }
  if (!c.boards.length) s.append(el("p", "gk-note", "None open."));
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
    await seen();
    if (mine !== asked) return;
    let detail;
    try {
      detail = await invoke("inspect_board", { key: c.key, server: c.server, board: b.id }, { wanted: () => mine === asked });
    } catch (e) {
      detail = { error: String(e) };
    }
    if (mine !== asked) return;
    boards[b.id] = detail;
    GCKit.redraw(drawDaevanion);
  }
}

const amount = (e) => `+${e.value.toLocaleString("en-US", { maximumFractionDigits: 1 })}${e.percent ? "%" : ""}`;

// A list of what's given: name and amount; skills with their icon.
function givenList(list, skills) {
  const box = el("div", skills ? "dv-list skills" : "dv-list");
  for (const e of list) {
    const name = el("span", "gk-with");
    if (skills) {
      const known = character.skills.find((s) => s.name === e.name);
      name.append(image(known && known.icon, "gk-face", e.name));
    }
    name.append(cut(e.name, "", plainName(e.name)));
    box.append(kv(name, e.value ? amount(e) : ""));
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

// Which of the two lists shows, where there's no room for both.
let given = chosen("inspect-given") || "one";
function drawGiven() {
  GCKit.pick($("dv-what"), given);
  $("dv-lists").dataset.part = given;
}

function drawDaevanion() {
  const c = character;
  if (!c || tab !== "daevanion") return;
  const list = c.boards.filter((b) => b.id);
  if (!list.some((b) => b.id === board)) board = list.length ? list[0].id : 0;
  drawGiven();
  document.querySelector(".dv-side").hidden = !list.length;
  $("daevanion").classList.toggle("ip-one", !list.length);

  // The boards, each with how far it's open; the one picked marked.
  const side = $("dv-boards");
  const open = list.reduce((n, b) => n + b.open, 0);
  side.hidden = !list.length;
  GCKit.keep(side, () => {
    side.replaceChildren();
    const head = el("div", "gk-part-head dv-boards-head");
    head.append(el("h2", "gk-label", "Boards"));
    side.append(head);
    for (const b of list) {
      const pick = button("gk-item dv-pick");
      pick.dataset.key = `board-${b.id}`;
      pick.setAttribute("aria-pressed", String(b.id === board));
      const share = b.total ? Math.min(1, b.open / b.total) : 0;
      const top = el("span", "dv-pick-top");
      top.append(cut(b.name), el("span", "gk-count", pct(share)));
      pick.title = `${b.open} of ${b.total} nodes`;
      pick.append(top, meter(share), el("small", "", `${b.open} of ${b.total} nodes`));
      pick.addEventListener("click", () => {
        board = b.id;
        drawDaevanion();
      });
      side.append(pick);
    }
    side.append(el("p", "gk-note dv-sum", `${open.toLocaleString("en-US")} nodes open across ${plural(list.length, "board")}`));
  });

  // The board picked, node by node.
  const now = list.find((b) => b.id === board);
  const d = boards[board];
  const grid = $("dv-board");
  const gives = $("dv-gives");
  grid.replaceChildren();
  gives.replaceChildren();
  if (now) {
    const head = el("div", "gk-part-head");
    head.append(cut(`${now.name} board`, "gk-title"), el("span", "gk-note", `${now.open} of ${now.total} nodes open`));
    grid.append(head);
    if (!d) grid.append(el("p", "gk-note", "Asking the index for its nodes…"));
    else if (d.error) grid.append(el("p", "gk-note", sentence(d.error)));
    else if (!d.nodes.length) grid.append(el("p", "gk-note", "The index lists no nodes for this board."));
    else {
      const fits = el("div", "dv-room gk-thin");
      fits.append(boardGrid(d));
      grid.append(fits, boardKey());
    }
    const s = section("This board gives", d && !d.error && !d.stats.length ? "No stats yet" : "");
    if (!d) s.append(el("p", "gk-note", "Asking the index…"));
    if (d && !d.error && d.stats.length) s.append(givenList(d.stats, false));
    gives.append(s);
    if (d && !d.error && d.skills.length) {
      const more = section("Skill levels", "This board");
      more.append(givenList(d.skills, true));
      gives.append(more);
    }
  } else {
    const none = el("div", "gk-empty");
    none.append(el("b", "", "No boards open"), el("p", "", "As far as the index says."));
    grid.append(none);
  }

  // All of them together, as far as they've come.
  const all = $("dv-all");
  all.replaceChildren();
  const read = list.map((b) => boards[b.id]).filter((x) => x && !x.error);
  if (list.length) {
    const s = section("All boards give", read.length < list.length ? `${read.length} of ${list.length} boards read so far` : "");
    const stats = summed(read.map((x) => x.stats));
    const skills = summed(read.map((x) => x.skills)).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    if (stats.length) s.append(givenList(stats, false));
    all.append(s);
    if (skills.length) {
      const more = section("Skill levels", "All boards");
      more.append(givenList(skills, true));
      all.append(more);
    }
  }
}

// A board's nodes where they sit (the grid has gaps): a stat in its grade's colour, a
// skill's level with the skill's icon when they have the skill, dim when locked. As large as
// the room allows (--rows and --cols, for the stylesheet).
function boardGrid(d) {
  const rows = d.nodes.map((n) => n.row);
  const cols = d.nodes.map((n) => n.col);
  const [top, left] = [Math.min(...rows), Math.min(...cols)];
  const g = el("div", "dv-grid");
  g.style.setProperty("--cols", String(Math.max(...cols) - left + 1));
  g.style.setProperty("--rows", String(Math.max(...rows) - top + 1));
  for (const n of d.nodes) {
    const cell = el("span", `dv-node ${n.kind}${grade(n.grade)}${n.open ? " open" : ""}`);
    cell.style.gridRow = String(n.row - top + 1);
    cell.style.gridColumn = String(n.col - left + 1);
    if (n.kind === "skill") {
      const of = n.effects.length ? n.effects[0].replace(/ \+[\d.,%]+$/, "") : n.name.replace(/^.* - /, "");
      const known = character.skills.find((s) => s.name === of);
      if (known && known.icon) cell.append(image(known.icon, "dv-node-icon"));
    }
    cell.title = [n.name, ...n.effects.filter((e) => e !== n.name), n.kind === "start" ? "Where the board starts" : n.open ? "Open" : "Locked"].filter(Boolean).join("\n");
    g.append(cell);
  }
  return g;
}

function boardKey() {
  const key = el("div", "gk-legend dv-key");
  for (const [cls, text] of [["stat grade-common open", "Stat"], ["stat grade-unique open", "Unique stat"], ["skill grade-rare open", "Rare skill"], ["skill grade-legend open", "Legend skill"], ["stat grade-common", "Locked"]]) {
    const item = el("span", "dv-key-item");
    item.append(el("span", `dv-node ${cls}`), text);
    key.append(item);
  }
  return key;
}

function companionsSection(c) {
  const s = section("Pet and wings");
  const line = (icon, name, note, g) => {
    const r = el("div", "gk-with in-comp" + grade(g));
    r.append(image(icon, "gk-face in-icon", name), cut(name || "Unnamed", "in-comp-name"), el("span", "gk-note", note));
    return r;
  };
  if (c.pet) s.append(line(c.pet.icon, c.pet.name, c.pet.level ? `Level ${c.pet.level}` : "Pet"));
  if (c.wings) s.append(line(c.wings.icon, (c.wings.enchant ? `+${c.wings.enchant} ` : "") + c.wings.name, "Wings", c.wings.grade));
  if (!c.pet && !c.wings) s.append(el("p", "gk-note", "None out."));
  return s;
}

function skillSections(c) {
  const out = [];
  for (const [key, title] of [
    ["active", "Skills"],
    ["passive", "Passives"],
    ["stigma", "Stigma"],
  ]) {
    const list = c.skills.filter((sk) => sk.group === key);
    if (!list.length) continue;
    // The ones on their bars first, then by level.
    list.sort((a, b) => b.equipped - a.equipped || b.level - a.level);
    const off = key === "passive" ? 0 : list.filter((sk) => !sk.equipped).length;
    const s = section(title, off ? `${list.length}, ${off} off their bars` : String(list.length));
    const grid = el("div", "in-skills");
    for (const sk of list) {
      const chip = el("div", "in-skill" + (sk.equipped || key === "passive" ? "" : " off"));
      const name = sk.name || "Unnamed";
      const title = `${name}, level ${sk.level}` + (key !== "passive" && !sk.equipped ? ", not on their bars" : "");
      chip.append(image(sk.icon, "gk-face", sk.name), cut(name, "in-skill-name", title), el("span", "gk-num in-skill-level", String(sk.level)));
      chip.title = title;
      grid.append(chip);
    }
    s.append(grid);
    out.push(s);
  }
  if (!out.length) out.push(el("p", "gk-note", "No skills, as far as the index says."));
  return out;
}

// ---------------------------------------------------------------- wiring

$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  goTo($("name").value, Number($("server").value));
});
$("mine").addEventListener("click", () => goTo(setup.you.name, setup.you.server));
for (const b of $("tabs").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    drawTabs();
    $("view").scrollTop = 0;
  });
}
for (const b of $("parts").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    pickPart(b.dataset.value);
    // (Where it all scrolls as one.)
    $("view").scrollTop = 0;
  });
}
for (const b of $("dv-what").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    given = b.dataset.value;
    choose("inspect-given", given);
    $("dv-lists").scrollTop = 0;
    drawGiven();
  });
}
compareWire();
$("again").addEventListener("click", () => {
  againKeys = document.activeElement === $("again");
  if (!lastLook) return;
  if (findOpen) tookStep();
  look(lastLook.name, lastLook.server, true);
});
// (Told as the page has only just been made, a look waits for the setup: the servers, your
// favourites.)
let setupCame;
const setupRead = new Promise((ok) => (setupCame = ok));
let opened = false;
tauri.event.listen("inspect-select", async (e) => {
  if (!e.payload) return;
  opened = true;
  await setupRead;
  // (Come to from elsewhere: back is there, not at who this page was on before.)
  noSteps();
  look(e.payload.name, e.payload.server, false, false, e.payload.hint || null);
});
// Lookups, or the character search, went on or off (settings): read again now, or once the
// page is the one shown.
let stale = false;
function settingChanged() {
  if (document.hidden) stale = true;
  else load(false).then(() => openOnYou());
}
tauri.event.listen("inspect-changed", settingChanged);
tauri.event.listen("search-changed", settingChanged);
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
// Your group may have changed since the page was last looked at. (Drawn again only when
// something did: the click that brings the focus back is often on one of these names, and a
// name made anew under the pointer never gets that click.)
const plain = (s) => JSON.stringify({ ...s, target: null, opens_on: null });
// The tab the one shown was on and who they're compared with, for when the launcher has let
// the page go meanwhile (for this run of the app).
const KEPT_KEY = "inspect-kept";
// Who they were compared with, until that tab is looked at.
let otherKept = null;
function keptLook() {
  try {
    return JSON.parse(sessionStorage.getItem(KEPT_KEY));
  } catch {
    return null;
  }
}
function keepLook() {
  if (!lastLook) return;
  const b = other ? { name: other.name, server: other.server } : otherKept;
  try {
    sessionStorage.setItem(KEPT_KEY, JSON.stringify({ name: lastLook.name, server: Number(lastLook.server), tab, other: b }));
  } catch {
    // Not remembered, then.
  }
}
// (A window of its own opened from here takes it along, with this page staying where it is.)
if (window.GCInShell && window.GCInShell.keep) window.GCInShell.keep(keepLook);
// On your own character, with that setting on (the app says whether and on whom: inspect.rs,
// opens_on). As the page is come to (`came`): made, or shown again, by whatever way. While it
// stays up, only if nobody was looked up yet, nor is being typed: you've only now logged in, say.
function openOnYou(came = false) {
  const you = setup && setup.opens_on;
  if (!you || busy || findOpen || document.hidden) return;
  if (!came && (lastLook || $("name").value)) return;
  // (Someone else's look that failed stays, with the name typed and the reason; your own is
  // tried again.)
  if (whyNobody && !whyNobody.you) return;
  look(you.name, you.server);
}

// The steps from one to the next in here, for the launcher's back arrow and Esc (inshell.js).
// Where the page is: who it's on and how they're shown, and the ranking if that's over them.
function place() {
  return { whom: whyNobody ? null : lastLook, character, whyNobody, tab, worn, raising, other: other ? { name: other.name, server: other.server } : otherKept, compared: otherAsked, list: findOpen ? finderPlace() : null };
}
// The page is about to go somewhere else.
function tookStep() {
  const home = window.GCInShell;
  if (!home || !home.step) return;
  const from = place();
  home.step(() => stepTo(from));
}
const stepBack = () => !!(window.GCInShell && window.GCInShell.stepBack && window.GCInShell.stepBack());
const noSteps = () => window.GCInShell && window.GCInShell.noSteps && window.GCInShell.noSteps();
const whomOf = (l) => l && { name: l.name, server: Number(l.server) };

// Someone clicked or typed: a step, unless the page is on them already.
function goTo(name, server, hint = null) {
  name = String(name || "").trim();
  if (!name || !server) return;
  if (findOpen || !cmpSame(whomOf(lastLook), { name, server: Number(server) })) tookStep();
  look(name, server, false, false, hint);
}

// Back where the page was.
function stepTo(w) {
  // (A ranking there's no search for any more isn't gone back to: on to what it was opened over.)
  if (w.list && !setup.search) {
    if (stepBack()) return;
    w = { ...w, list: null };
  }
  finderClose();
  // They're here still (or on their way): only something else was over them.
  const here = !!w.whom && cmpSame(whomOf(w.whom), whomOf(lastLook)) && (busy || (!!character && character === drawn));
  // Another comparison since goes with the step, also one that's still asked for or has failed.
  const beside = other || otherKept;
  if (w.compared !== otherAsked && (otherBusy || otherError || (beside !== w.other && !cmpSame(beside, w.other)))) {
    compareClear();
    otherKept = w.other;
  }
  tab = w.tab;
  if (w.whom) $("name").value = w.whom.name;
  if (here) {
    if (!w.list) $("server").value = String(w.whom.server);
    // (Still being asked for, there's nothing to go to yet: look draws it.)
    if (!w.list && !busy) drawTabs();
  } else if (w.whom && !w.list) {
    // (Not as the same one asked for again: what's drawn is someone else.)
    character = null;
    look(w.whom.name, w.whom.server, false, true);
    [worn, raising] = [w.worn, w.raising];
  } else {
    // Nobody; or the ranking, and nobody is asked for till they show under it.
    asked++;
    busy = false;
    character = w.character;
    lastLook = w.whom;
    whyNobody = w.whyNobody;
    [worn, raising] = [w.worn, w.raising];
    if (!w.whom) $("name").value = "";
    $("again").hidden = true;
    $("when").textContent = "";
    entitle(w.whom ? w.whom.name : "");
    invoke("inspect_stepped", { who: whomOf(w.whom) }).catch(() => {});
    if (!w.list) {
      drawGrading();
      drawSearch();
    }
  }
  if (w.list) finderReturn(w.list);
}

async function freshen(came) {
  const s = await invoke("inspect_setup").catch(() => null);
  if (!s) return;
  const same = setup && plain(s) === plain(setup);
  setup = s;
  if (!same) drawSearch();
  openOnYou(came === true);
}
window.addEventListener("focus", freshen);
// (In the launcher a page is told so when it's shown again: inshell.js.)
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    keepLook();
    return;
  }
  if (stale) load(false).then(() => openOnYou(true));
  else freshen(true);
  stale = false;
});
// Esc takes back what's open in the page first: a name being typed, then the search's list.
// Only then is it panel.js's, which leaves the page.
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape") return;
    const box = e.target.type === "search" ? e.target : null;
    if (box && box.value && !(lastLook && box.id === "name" && box.value === lastLook.name)) {
      // (The browser empties the box itself.)
      e.stopPropagation();
    } else if (findOpen) {
      e.stopPropagation();
      finderBack();
    } else if (box) {
      // The name of who's shown stays in the box, for when you're back.
      e.preventDefault();
    }
  },
  true,
);

load(true);
