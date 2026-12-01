// The inspect window's character search ([find]): the characters of the server picked,
// of one class or of all, by combat power, to look up or compare with a click.
//
// The list is aion2index.com's rankings (a fan site that reads the official character
// pages), read by the app one page of 50 at a time: when the search is opened, a class is
// picked, or [list] or [more] is clicked, and kept for 15 minutes. It ranks by combat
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

function finderToggle() {
  // The class last listed, the first time it's opened.
  if (!findRestored) {
    findRestored = true;
    const last = stored("inspect-find-class");
    if (setup.classes.includes(last)) findClass = last;
  }
  findOpen = !findOpen;
  document.body.classList.toggle("finding", findOpen);
  $("find").setAttribute("aria-pressed", String(findOpen));
  drawFinder();
  // Opening it asks for the list, if there's none for this server yet.
  if (findOpen && setup.search && findServer() && !findBusy && !(found && found.server === findServer())) findList(false);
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
    answer = await invoke("find_ranked", { server, class: findClass || null, page, fresh: !!fresh });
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

function drawFinder() {
  const box = $("finder");
  if (!box || !setup) return;
  box.hidden = !findOpen;
  box.replaceChildren();
  if (!findOpen) return;
  if (!setup.search) {
    box.append(el("p", "note", "the character search is off · settings → general → character search"));
    return;
  }
  const server = findServer();
  // The classes: a click lists that class.
  const classes = el("nav", "tabs fd-classes");
  classes.setAttribute("aria-label", "Class");
  for (const c of ["", ...setup.classes]) {
    const b = el("button", "", c ? `[${c.toLowerCase()}]` : "[all classes]");
    b.type = "button";
    b.setAttribute("aria-selected", String(findClass === c));
    b.title = c ? `${findPlace(server)}'s ${c}s by combat power` : `Everyone on ${findPlace(server)} by combat power`;
    b.addEventListener("click", () => {
      findClass = c;
      store("inspect-find-class", c);
      findList(false);
    });
    classes.append(b);
  }
  box.append(classes);

  const shown = found && found.server === server && found.class === findClass ? found : null;
  const line = el("div", "fd-line");
  const what = `${findPlace(server)} · ${findClass ? `${findClass}s` : "all classes"}`;
  if (!server) line.append(el("span", "note", "pick a server above"));
  else if (shown) line.append(el("span", "note", `${what} · ${shown.total ? `${findNum(shown.total)} ranked · ` : ""}the top ${findNum(shown.rows.length)} shown`));
  else line.append(el("span", "note", findBusy ? `asking aion2index.com for ${what}…` : what));
  const tools = el("span", "fd-tools");
  if (shown) {
    const sorts = el("nav", "tabs");
    sorts.setAttribute("aria-label", "Order");
    for (const [key, label, title] of [
      ["power", "[combat power]", "By combat power, as aion2index ranks them"],
      ["gear", "[gear score]", "The ones shown, by gear score (aion2index ranks by combat power only: this isn't the whole server's order)"],
    ]) {
      const b = el("button", "", label);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-selected", String(findSort === key));
      b.addEventListener("click", () => {
        findSort = key;
        drawFinder();
      });
      sorts.append(b);
    }
    tools.append(sorts);
  }
  const list = el("button", "in-go", shown ? "↻" : "[list]");
  list.type = "button";
  list.disabled = !server || findBusy;
  list.title = shown ? "Ask aion2index.com again (a page is kept for 15 minutes)" : `List ${what}`;
  list.addEventListener("click", () => findList(!!shown));
  tools.append(list);
  line.append(tools);
  box.append(line);

  if (findError) box.append(el("p", "note fd-say", `${findError}${shown ? " · showing the list as last read" : ""}`));
  if (!shown) return;
  if (!shown.rows.length) {
    box.append(el("p", "note fd-say", "aion2index.com ranks nobody there"));
    return;
  }
  const table = el("div", "fd-table");
  const head = el("div", "fd-row fd-head");
  head.append(el("span", "", "#"), el("span", "", "character"), el("span", "", "class"), el("span", "fd-num", "lv"), el("span", "fd-num", "gear score"), el("span", "fd-num", "combat power"), el("span", "fd-when", "read"), el("span", "", ""));
  table.append(head);
  for (const r of finderRows()) {
    const row = el("div", "fd-row");
    let who;
    if (setup.enabled) {
      who = el("button", "fd-name", r.name);
      who.type = "button";
      who.title = `Look ${r.name} up`;
      who.dataset.look = r.name;
      who.dataset.lookServer = String(shown.server);
      // (What the row says of them shows at once, while the index is asked.)
      who.addEventListener("click", () => look(r.name, shown.server, false, false, { class: r.class, level: r.level, gear_score: r.gear_score, combat_power: r.combat_power }));
    } else who = el("span", "fd-name", r.name);
    row.append(el("span", "fd-rank", String(r.rank)), who, el("span", "note", r.class), el("span", "fd-num", r.level ? String(r.level) : ""), el("span", "fd-num", findNum(r.gear_score)), el("span", "fd-num fd-power", findNum(r.combat_power)), el("span", "fd-when note", r.updated));
    // Beside the character shown: a click sets this one against them.
    if (setup.enabled && character && !(character.server === shown.server && character.name.toLowerCase() === r.name.toLowerCase())) {
      const vs = el("button", "fd-vs", "[vs]");
      vs.type = "button";
      vs.title = `Compare ${character.name} with ${r.name}`;
      vs.addEventListener("click", () => {
        finderClose();
        tab = "compare";
        drawTabs();
        compareWith(r.name, shown.server);
      });
      row.append(vs);
    } else row.append(el("span", "", ""));
    table.append(row);
  }
  box.append(table);

  const foot = el("div", "fd-foot");
  if (shown.more) {
    const more = el("button", "in-go", findBusy ? "asking…" : "[the next 50]");
    more.type = "button";
    more.disabled = findBusy;
    more.title = "Ask aion2index.com for its next page";
    more.addEventListener("click", () => findList(false, true));
    foot.append(more);
  }
  const site = el("button", "in-go", "[open on aion2index.com]");
  site.type = "button";
  site.title = "Open aion2index.com's own page for this ranking in your browser";
  site.addEventListener("click", () => invoke("open_aion2index", { server: shown.server, class: shown.class || null, page: 1, legion: null }).catch(() => {}));
  foot.append(site);
  box.append(foot, el("p", "note fd-credit", "from aion2index.com's rankings: the characters it has read from the official pages, by combat power (it re-reads the strongest hourly, the rest less often) · one page is read when you ask, and kept 15 minutes"));
}
