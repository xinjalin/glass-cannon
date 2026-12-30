// The inspect page's character search (Browse ranking): the characters of the server picked,
// of one class or of all, by combat power, to look up or compare with a click.
//
// The list is aion2index.com's rankings (a fan site that reads the official character
// pages), read by the app one page of 50 at a time: when the search is opened, a class is
// picked, or List or Next 50 is clicked, and kept for 15 minutes. It ranks by combat
// power only, so by gear score is the order of the ones shown, not of the whole server.
//
// Loaded before inspect.js, whose helpers and state (el, $, invoke, setup, look…) it uses
// when called: it only declares things here.

let findOpen = false;
// The class asked for ("" for all), and the order shown: "power" or "gear".
let findClass = "";
let findSort = "power";
// The list shown: { server, class, rows, total, more, page }.
let found = null;
let findBusy = false;
let findError = "";
let findAsked = 0;

const findNum = (n) => Number(n || 0).toLocaleString("en-US");
const findServer = () => Number($("server").value) || 0;
const findPlace = (id) => (setup.servers.find((s) => s.id === id) || {}).name || "that server";

let findRestored = false;

// Opened from what's shown, it's a step: shut again, by its button or Esc or Back, the page is as it
// was before it (inspect.js). So while it's open the last step is always its own.
function finderToggle() {
  if (findOpen) return finderBack();
  // The class last listed, the first time it's opened.
  if (!findRestored) {
    findRestored = true;
    const last = stored("inspect-find-class");
    if (setup.classes.includes(last)) findClass = last;
  }
  tookStep();
  finderOpen();
  // Opening it asks for the list, if there's none for this server yet.
  if (setup.search && findServer() && !findBusy && !(found && found.server === findServer())) findList(false);
}

function finderOpen() {
  findOpen = true;
  document.body.classList.add("finding");
  $("find").setAttribute("aria-pressed", "true");
  drawFinder();
}

// As it was, for a step back to it: which list, its order and how far down, and what in it had
// the keys, a row's name say (inspect.js, place).
function finderPlace() {
  const at = document.activeElement;
  return { server: findServer(), class: findClass, sort: findSort, found, scroll: $("fd-list").scrollTop, key: at && $("fd-list").contains(at) ? at.dataset.key : null };
}
// (A page of it that has come since is in it.)
function finderReturn(w) {
  $("server").value = String(w.server || "");
  findClass = w.class;
  findSort = w.sort;
  if (found ? found.server !== w.server || found.class !== w.class : w.found) {
    found = w.found;
    findAsked++;
    findBusy = false;
    findError = "";
  }
  finderOpen();
  $("fd-list").scrollTop = w.scroll;
  // The keys go on from the row that was picked, unless they're on something that's still to be
  // seen, or outside the page (on the launcher's own arrow).
  const at = document.activeElement;
  const lost = !at || at === document.body || at.hidden || !!at.closest("#who, #views, #view, #empty");
  const row = w.key && lost && document.hasFocus() && [...$("fd-list").querySelectorAll("[data-key]")].find((n) => n.dataset.key === w.key);
  if (row) row.focus({ preventScroll: true });
}

function finderBack() {
  if (!stepBack()) finderClose();
}

function finderClose() {
  if (!findOpen) return;
  findOpen = false;
  document.body.classList.remove("finding");
  $("find").setAttribute("aria-pressed", "false");
  drawFinder();
}

// Asks for the first page of the server and class picked (`fresh`: even if kept), or with
// `more` the page after the last one shown.
async function findList(fresh, more = false) {
  const server = findServer();
  if (!server || !setup.search) return;
  const page = more && found ? found.page + 1 : 1;
  const mine = ++findAsked;
  findBusy = true;
  findError = "";
  if (!more) found = found && found.server === server && found.class === findClass ? found : null;
  drawFinder();
  let answer = null;
  try {
    answer = await invoke("find_ranked", { server, class: findClass || null, page, fresh: !!fresh }, { wanted: () => mine === findAsked });
  } catch (e) {
    findError = String(e);
  }
  if (mine !== findAsked) return;
  findBusy = false;
  if (answer) {
    const rows = more && found ? [...found.rows, ...answer.rows] : answer.rows;
    found = { server, class: findClass, rows, total: answer.total, more: answer.more, page: answer.page };
  }
  drawFinder();
}

function finderRows() {
  const rows = [...found.rows];
  if (findSort === "gear") rows.sort((a, b) => b.gear_score - a.gear_score || b.combat_power - a.combat_power);
  return rows;
}

// One of the list's heads to order it by, an arrow on the one it's by now.
function finderSort(key, text, title) {
  const th = el("th");
  th.setAttribute("aria-sort", findSort === key ? "descending" : "none");
  const b = button("", text, title);
  b.dataset.key = `by-${key}`;
  b.addEventListener("click", () => {
    findSort = key;
    drawFinder();
  });
  th.append(b);
  return th;
}

function drawFinder() {
  const box = $("finder");
  if (!box || !setup) return;
  box.hidden = !findOpen;
  if (!findOpen) return;
  const [said, list, more] = [$("fd-said"), $("fd-list"), $("fd-more")];
  const empty = (head, why, act) => {
    const e = el("div", "gk-empty");
    e.append(el("b", "", head));
    if (why) e.append(el("p", "", why));
    if (act) e.append(act);
    list.replaceChildren(e);
  };
  if (!setup.search) {
    for (const id of ["fd-classes", "fd-what", "fd-tools", "fd-more"]) $(id).replaceChildren();
    said.hidden = true;
    const open = window.GCInShell && window.GCInShell.settings;
    const act = open ? button("gk-btn", "Open settings") : null;
    if (act) act.addEventListener("click", () => open("general"));
    empty("The character search is off", "With it on, this lists a server's characters by combat power, from aion2index.com. The switch is in Settings, General, Character search.", act);
    return;
  }
  const server = findServer();
  // The classes: a click lists that class. (The arrows only go: picking one asks the site.)
  const classes = $("fd-classes");
  GCKit.keep(classes, () => {
    classes.replaceChildren();
    for (const c of ["", ...setup.classes]) {
      const b = button("gk-item fd-class", classWord(c) || "All classes", c ? `${findPlace(server)}'s ${classWord(c)}s by combat power` : `Everyone on ${findPlace(server)} by combat power`);
      b.dataset.key = `class-${c}`;
      b.setAttribute("aria-pressed", String(findClass === c));
      b.addEventListener("click", () => {
        findClass = c;
        store("inspect-find-class", c);
        findList(false);
      });
      classes.append(b);
    }
  });

  const shown = found && found.server === server && found.class === findClass ? found : null;
  const place = server ? findPlace(server) : "No server";
  const what = `${place}, ${findClass ? `${classWord(findClass)}s` : "all classes"}`;
  const words = !server ? "" : shown ? `${shown.total ? `${findNum(shown.total)} ranked, ` : ""}the top ${findNum(shown.rows.length)} shown` : findBusy ? "Asking aion2index.com…" : "";
  $("fd-what").replaceChildren(cut(server ? what : "Rankings", "gk-title"), el("span", "gk-note", words));

  // Asked for: again when it's shown, and for the first time where it isn't.
  const ask = button(shown ? "gk-btn square quiet" : "gk-btn", shown ? "" : "List them", shown ? "Refresh: aion2index.com is asked (a page is kept for 15 minutes)" : `List ${what}`);
  ask.dataset.key = "ask";
  if (shown) {
    ask.setAttribute("aria-label", "Refresh");
    ask.append(GCKit.icon("again"));
  }
  ask.disabled = !server || findBusy;
  ask.addEventListener("click", () => findList(!!shown));
  GCKit.keep($("fd-tools"), () => $("fd-tools").replaceChildren(...(shown ? [ask] : [])));

  said.hidden = !findError || !shown;
  said.textContent = findError ? `${sentence(findError)} Showing the list as last read.` : "";

  drawFinderFoot(more, shown);
  if (!shown) {
    if (!server) empty("Pick a server above", "Its characters are listed by combat power, to look up or compare.");
    else if (findError) empty("Couldn't read the ranking", sentence(findError), ask);
    else if (findBusy) empty(`Asking aion2index.com for ${what}…`);
    else empty(what, "Listed by combat power, from aion2index.com.", ask);
    return;
  }
  if (!shown.rows.length) {
    empty("Nobody there", "aion2index.com ranks nobody of this class on this server.");
    return;
  }
  const at = list.scrollTop;
  GCKit.keep(list, () => list.replaceChildren(finderTable(shown)));
  list.scrollTop = at;
}

function finderTable(shown) {
  const table = el("table", "gk-table fd-table");
  const [top, line, body] = [el("thead"), el("tr"), el("tbody")];
  const th = (text, className = "") => el("th", className, text);
  line.append(
    th("#"),
    th("Character", "left"),
    th("Class", "left"),
    th("Level"),
    finderSort("gear", "Gear score", "The ones shown, by gear score (aion2index ranks by combat power only: this isn't the whole server's order)"),
    finderSort("power", "Combat power", "By combat power, as aion2index ranks them"),
    th("Read"),
    th(""),
  );
  top.append(line);
  for (const r of finderRows()) {
    const tr = el("tr");
    const td = (what, className = "") => {
      const c = el("td", className);
      c.append(what);
      return c;
    };
    let who;
    // (What the row says of them shows at once, while the index is asked.)
    const hint = { class: r.class, level: r.level, gear_score: r.gear_score, combat_power: r.combat_power };
    const act = el("div", "fd-act");
    if (setup.enabled) {
      who = button("gk-link fd-name", "", `Look ${r.name} up`);
      who.append(el("span", "gk-cut", r.name));
      who.dataset.look = r.name;
      who.dataset.lookServer = String(shown.server);
      who.dataset.key = `name-${r.name}`;
      // (Ctrl+click and the like open a window: eager.js, with the hint.)
      who.dataset.lookHint = JSON.stringify(hint);
      who.addEventListener("click", () => goTo(r.name, shown.server, hint));
    } else who = cut(r.name);
    // Beside the character shown: a click sets this one against them.
    if (setup.enabled && character && !(character.server === shown.server && character.name.toLowerCase() === r.name.toLowerCase())) {
      const vs = button("gk-btn quiet small fd-vs", "Compare", `Compare ${character.name} with ${r.name}`);
      vs.setAttribute("aria-label", vs.title);
      vs.prepend(GCKit.icon("swap", "small"));
      vs.dataset.key = `vs-${r.name}`;
      vs.addEventListener("click", () => {
        tookStep();
        finderClose();
        tab = "compare";
        if (character && character === drawn) {
          drawTabs();
          compareWith(r.name, shown.server);
          return;
        }
        // (Stepped back to the list from someone else, or a refresh failed: the one it's over is
        // read first.)
        compareClear();
        otherKept = { name: r.name, server: shown.server };
        character = null;
        look(lastLook.name, lastLook.server, false, true);
      });
      act.append(vs);
    }
    // In a window of their own, the list staying where it is.
    if (setup.enabled) {
      const out = button("gk-btn quiet square row fd-out", "", `Open ${r.name} in a new window`);
      out.setAttribute("aria-label", out.title);
      out.append(GCKit.icon("out", "small"));
      out.dataset.key = `out-${r.name}`;
      out.addEventListener("click", () => inWindow({ name: r.name, server: shown.server }, hint));
      act.append(out);
    }
    tr.append(td(String(r.rank)), td(who, "who"), td(cut(classWord(r.class), "", r.level ? `${classWord(r.class)}, level ${r.level}` : classWord(r.class)), "text"), td(r.level ? String(r.level) : ""), td(findNum(r.gear_score), findSort === "gear" ? "main" : ""), td(findNum(r.combat_power), findSort === "power" ? "main" : ""), td(cut(ago(r.updated) || "–", "", r.updated ? `aion2index.com last read them ${r.updated}` : "Not known"), "text fd-when"), td(act));
    body.append(tr);
  }
  table.append(top, body);
  return table;
}

function drawFinderFoot(box, shown) {
  const next = shown && shown.more ? button("gk-btn small", findBusy ? "Asking…" : "Next 50", "Ask aion2index.com for its next page") : null;
  if (next) {
    next.disabled = findBusy;
    next.dataset.key = "next";
    next.addEventListener("click", () => findList(false, true));
  }
  const site = shown ? button("gk-btn quiet small", "Open on aion2index.com", "Open aion2index.com's own page for this ranking in your browser") : null;
  if (site) {
    site.dataset.key = "site";
    site.prepend(GCKit.icon("out", "small"));
    site.addEventListener("click", () => invoke("open_aion2index", { server: shown.server, class: shown.class || null, page: 1, legion: null }).catch(() => {}));
  }
  GCKit.keep(box, () => box.replaceChildren(...[next, site].filter(Boolean)));
}
