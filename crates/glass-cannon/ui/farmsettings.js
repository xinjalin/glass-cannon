// The farming widget's settings (farm.rs → farm_setup), beside it while the overlay's
// arranged and in the launcher's Widgets page: which parts show, what the rates go by, the
// run's reset, and which items are listed. Each change shows on the widget at once.

const POLL_MS = 2000;
let view = null;
let tab = "show";
// What the search has found (null: nothing's searched for).
let found = null;
let query = "";

const press = (b, on) => b.setAttribute("aria-pressed", String(!!on));
// One of a choice.
const pick = (b, on) => b.setAttribute("aria-checked", String(!!on));

// A setting with no effect as things are: greyed and still, with why in a few words under its
// name, and in a sentence under the pointer.
function grey(line, why, few = "") {
  line.classList.toggle("off", !!why);
  for (const c of line.querySelectorAll("button, input, select")) c.disabled = !!why;
  const name = line.querySelector(".name");
  let said = name.querySelector(".why");
  if (!said) name.append((said = el("small", "why")));
  setText(said, few);
  said.hidden = !few;
  line.title = why ? `No effect: ${why}` : "";
}

// Saves a change (the app tells the widget), and takes the settings as they are now.
async function change(cmd, args) {
  await invoke(cmd, args).catch(() => {});
  await load();
  draw();
}

const count = (n) => n.toLocaleString("en-US");

// An item to list or hide: its name, what you have of it, what the run brought, and a check
// that says whether it's listed.
function choice(r) {
  const b = el("button", "tp-item");
  b.type = "button";
  b.dataset.key = `item-${r.item}`;
  press(b, r.pinned);
  b.title = r.pinned ? `${r.name} is listed · click to hide it` : `Always list ${r.name}`;
  const text = el("span", "tp-text");
  text.append(el("span", "tp-name" + (r.grade ? ` grade-${r.grade.toLowerCase()} fs-grade` : ""), r.name));
  const meta = [];
  if (r.have != null) meta.push(`You have ${count(r.have)}`);
  if (r.spent) meta.push(`${meta.length ? "spent" : "Spent"} or used ${count(r.spent)}`);
  if (meta.length) {
    text.append(el("span", "tp-meta", meta.join(", ")));
    // (Cut where there's no room: the whole of it is here.)
    b.title += `\n${meta.join(", ")}`;
  }
  b.append(el("span", "gk-check"), text);
  if (r.gained) {
    const gain = el("span", "fs-gain");
    gain.append(el("span", "gk-value", `+${count(r.gained)}`));
    // (The others stand under those words already.)
    if (r.pinned) gain.append(el("span", "tp-meta", "this run"));
    b.append(gain);
  }
  b.addEventListener("click", async () => {
    await change("set_farm_pinned", { item: r.item, on: !r.pinned });
    if (query) search();
  });
  return b;
}

// A list drawn again only when something in it changed (what's under the pointer keeps its
// title), and the keyboard's place in it kept.
const drawn = {};
function fill(id, rows, none) {
  const key = JSON.stringify([rows, none]);
  if (drawn[id] === key) return;
  drawn[id] = key;
  const kids = rows.length ? rows.map(choice) : none ? [el("p", "gk-note", none)] : [];
  GCKit.keep($(id), () => $(id).replaceChildren(...kids));
}

function draw() {
  if (!view) return;
  for (const t of document.querySelectorAll(".bs-toggle[data-show]")) press(t, view.show[t.dataset.show]);
  press($("fs-all"), view.all);
  for (const b of $("fs-per").children) pick(b, view.per === b.dataset.v);
  for (const b of $("fs-window").children) pick(b, String(view.window_min) === b.dataset.v);
  // With the rate hidden, what it goes by changes nothing.
  for (const id of ["fs-per", "fs-window"]) grey($(id).closest(".bs-line"), ...(view.show.rate ? [""] : ["the widget doesn't show the rate", "Needs the rate shown"]));
  setText($("fs-run"), view.elapsed_s == null ? "No gains yet" : clock(view.elapsed_s));
  fill("fs-pinned", view.pinned, "Nothing is listed. Pick items below.");
  fill("fs-others", view.others, view.elapsed_s == null ? "Nothing yet." : "Nothing but the items listed.");
  fill("fs-found", found || [], found ? "No item by that name." : "");
}

function drawTabs() {
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
}

async function load() {
  try {
    view = await invoke("farm_setup");
  } catch {
    // Next time, then.
  }
}

async function search() {
  const q = query;
  const got = q.trim().length < 2 ? [] : await invoke("farm_search", { query: q }).catch(() => []);
  // Typed on since: that search's answer is the one to show.
  if (q !== query) return;
  found = q.trim().length < 2 ? null : got || [];
  draw();
}

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    drawTabs();
  });
}
for (const t of document.querySelectorAll(".bs-toggle[data-show]")) {
  t.addEventListener("click", () => view && change("set_farm_show", { part: t.dataset.show, on: !view.show[t.dataset.show] }));
}
$("fs-all").addEventListener("click", () => view && change("set_farm_all", { on: !view.all }));
for (const b of $("fs-per").children) b.addEventListener("click", () => change("set_farm_per", { per: b.dataset.v }));
for (const b of $("fs-window").children) b.addEventListener("click", () => change("set_farm_window", { minutes: Number(b.dataset.v) }));
$("fs-reset").addEventListener("click", () => change("farm_reset", {}));
$("fs-search").addEventListener("input", () => {
  query = $("fs-search").value;
  clearTimeout(search.timer);
  search.timer = setTimeout(search, 150);
});

// What the run has gained moves on while the panel's open. (Read again by itself: not drawn
// under a press.)
onTick(POLL_MS, async () => {
  if (document.hidden) return;
  await load();
  GCKit.redraw(draw);
});
load().then(draw);
