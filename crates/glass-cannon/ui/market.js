// The market window. [market]: with prices on, A2-Tracker's prices for a world (its list,
// searched, sorted, filtered, 50 a page; an item's ask on every world and its history), else
// items from the app's own item data (materials, gear, the shop's), found by name or ID; each
// opened on the market site picked here, or its ID copied; the site's market for your
// server. [my trades]: your own trades at the trade broker, as the game sent them to the
// meter (market.rs), per character, the newest first, with sums for the time shown.
//
// The sites, their addresses, the region rule and the prices' figures are marketdata.js's.
// Every site address is made from an item's ID and English name and a server's number,
// shown (its site) before you click, and opened by the app in your own browser. No image
// comes from a site (an item's icon is the app's own, when it has one).
//
// A2-Tracker is asked (by the app, a2tracker.rs: one request at a time, answers kept 5
// minutes) only when you do something here with prices on: a search (Enter, [search], or a
// pause in typing), a page, a sort, a filter, a world, current asks or the whole catalogue,
// an item opened (its every-world asks, then its history, one after the other), a history's
// days. Nothing when the page loads, while the window is hidden, or on a timer, but for one
// thing: a busy history is asked once more after 30 to 60 s, while it's still open and the
// window up. Going back from an item shows the list as it was, unasked.
//
// Item and character names, and everything A2-Tracker sends, are set with textContent,
// never innerHTML.

let setup = null;
let tab = stored("market-tab") === "trades" ? "trades" : "market";
let found = [];
let foundFor = "";
// The search in flight: a later one makes an earlier one's answer stale.
let asked = 0;
let trades = null;
// The window is up. Its page loads with the app, hidden (where document.hidden can still be
// false): the trades are asked for only while it's up, never before; and so are prices.
let up = false;
let character = stored("market-character");
const SPANS = { 1: 1, 7: 7, 30: 30, 0: 0 };
let span = stored("market-span") in SPANS ? Number(stored("market-span")) : 0;
const DAY_MS = 86_400_000;
const POLL_MS = 3000;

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

const whole = (n) => Math.round(n).toLocaleString("en-US");
const kina = (n) => `${whole(n)} Kina`;
const plural = (n, one, many) => `${whole(n)} ${n === 1 ? one : many || one + "s"}`;
const button = (className, text, title, click) => {
  const b = el("button", className, text);
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", click);
  return b;
};
const site = () => marketSite(setup && setup.source);
const server = () => (setup ? setup.your_server : null);

// "Sat 19:12" this week, "12 Oct 19:12" before.
function when(ms) {
  if (Date.now() - ms < 6 * DAY_MS) return dayAndTime(ms);
  const d = new Date(ms);
  return `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${timeOfDay(ms)}`;
}

// ---------------------------------------------------------------- icons

// Each item's icon, asked of the app once (gear's and the shop's; most materials have
// none): its first letter until it comes, or when there's none.
const iconUrls = new Map();
function itemIcon(item, name, grade) {
  if (item != null && !iconUrls.has(item)) {
    iconUrls.set(item, null);
    invoke("market_icon", { item })
      .then((url) => {
        if (!url) return;
        iconUrls.set(item, url);
        for (const img of document.querySelectorAll(`[data-icon="${item}"]`)) img.replaceWith(itemIcon(item, img.dataset.name, img.dataset.grade || null));
      })
      .catch(() => {});
  }
  const g = grade ? ` grade-${grade.toLowerCase()}` : "";
  const url = item != null ? iconUrls.get(item) : null;
  if (!url) {
    const blank = el("span", "icon blank" + g, name ? name[0] : "?");
    if (item != null) {
      blank.dataset.icon = String(item);
      blank.dataset.name = name || "";
      if (grade) blank.dataset.grade = grade;
    }
    return blank;
  }
  const img = el("img", "icon" + g);
  img.src = url;
  img.alt = "";
  if (grade) img.title = grade;
  return img;
}

const nameEl = (className, item, name, grade) => {
  const n = el("span", className + (grade ? ` grade-${grade.toLowerCase()}` : ""), name || (item != null ? `item ${item}` : "item not read"));
  // Whole on hover, where a narrow window cuts it short.
  n.title = name || (item != null ? "Not in the app's item data" : "The game's message didn't say which item (a bought piece of gear's or timed item's details hide it)");
  return n;
};

// ---------------------------------------------------------------- opening a page

// Opens a site's page in your browser (the app checks it's one of the sites'); a link
// that can't be made says why instead.
function openLink(link) {
  if (!link.url) return say(link.why);
  invoke("open_market_link", { url: link.url })
    .then(() => say(`opened in your browser: ${link.host}`))
    .catch((e) => say(`couldn't open it: ${e}`));
}

let sayTimer = null;
function say(message) {
  $("copied").textContent = message || "";
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => ($("copied").textContent = ""), 4000);
}

async function copyId(f) {
  try {
    await navigator.clipboard.writeText(String(f.item));
    say(`copied ${f.name}'s ID: ${f.item}`);
  } catch (e) {
    say(`couldn't copy: ${e}`);
  }
}

// ---------------------------------------------------------------- [market]

const SITE_TIPS = {
  questlog: "QuestLog: its auction house for your server (it has no item page we know the address of)",
  daevaos: "DaevaOS: its market for your server, searched by an item's English name",
  "aion2.market": "aion2.market: Europe's servers only",
};

function pickSite(id) {
  if (!setup || setup.source === id) return;
  setup.source = id;
  drawMarket();
  invoke("set_market_source", { source: id }).catch(() => {});
}

function drawSites() {
  const s = site();
  const pick = $("site-pick");
  if (pick.options.length !== MARKET_SITES.length) pick.replaceChildren(...MARKET_SITES.map((x) => new Option(x.name, x.id)));
  pick.value = s.id;
  pick.title = `Where items open, in your browser${pricesOn() ? " (the prices shown stay A2-Tracker's)" : ""}`;
  $("sites").replaceChildren(
    ...MARKET_SITES.map((x) => {
      const b = button("", `[${x.name}]`, `${SITE_TIPS[x.id] || x.name} · opens ${siteHost(x)} in your browser${pricesOn() && x.id !== MARKET_SITES[0].id ? " (the prices shown stay A2-Tracker's)" : ""}`, () => pickSite(x.id));
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(x.id === s.id));
      return b;
    }),
  );
}

// Your server, as the market links take it: "Siel (Europe)", or null.
function yourServer() {
  const region = serverRegion(server());
  return setup && setup.server_name && region ? `${setup.server_name} (${region.name})` : null;
}

function drawWhere() {
  const yours = yourServer();
  $("where").textContent = yours ? `· ${yours}` : "";
  $("where").title = yours ? "Your server, as the meter last saw it: the market links are for it" : "";
}

function drawOpen() {
  const s = site();
  const m = marketLink(s, server());
  const region = serverRegion(server());
  const yours = yourServer();
  $("open-market").textContent = `[open the market on ${s.name}]`;
  $("open-market").disabled = !m.url;
  $("open-market").title = m.url ? `Opens ${m.url} in your browser` : m.why;
  $("open-host").textContent = m.url ? `→ ${m.host}${m.forServer && yours ? ` · ${yours}` : ""}` : "";
  // What the site can't do here, said plainly.
  const items = itemLink(s, 1, "x", server());
  const notes = [];
  if (!m.url) notes.push(m.why);
  else if (!items.url) notes.push(`${items.why} · [open the market] opens its market${m.forServer ? " for your server" : ""}`);
  if (s.regions && !region) {
    const covers = s.regions.map((c) => Object.values(REGIONS).find((r) => r.code === c).name).join(" and ");
    notes.push(`${s.name} covers ${covers} only (the meter hasn't seen your server yet)`);
  }
  $("site-note").textContent = notes.join(" · ");
  $("site-note").hidden = !notes.length;
}

function resultRow(f) {
  const li = el("li", "mk-result");
  li.append(itemIcon(f.item, f.name, f.grade));
  const what = el("div", "mk-what");
  what.append(nameEl("mk-name", f.item, f.name, f.grade));
  // What it is, cut short when the window is narrow; its ID (what tells same-named items
  // apart) never is.
  const sub = el("div", "note mk-sub");
  const kind = [f.kind, f.slot, f.level != null ? `Lv ${f.level}` : null, f.grade].filter(Boolean).join(" · ");
  if (kind) sub.append(el("span", "mk-sub-what", kind));
  sub.append(el("span", "mk-id", `${kind ? " · " : ""}ID ${f.item}`));
  what.append(sub);
  li.append(what);
  const s = site();
  const link = itemLink(s, f.item, f.name, server());
  const NOT = { region: "[not your region]", "no-item": "[no item page]", needs: "[needs your server]" };
  const go = button("mk-link", link.url ? `[open ↗ ${link.host}]` : NOT[link.reason] || "[no page]", link.url ? `Opens ${link.url} in your browser` : link.why, () => openLink(link));
  go.disabled = !link.url;
  const copy = button("mk-link", "[copy ID]", `Copies ${f.item} to paste in a site's search`, () => copyId(f));
  const acts = el("div", "mk-acts");
  acts.append(go, copy);
  li.append(acts);
  return li;
}

function drawResults() {
  const q = $("search").value.trim();
  $("results").replaceChildren(...found.map(resultRow));
  const short = !/^\d+$/.test(q) && q.length < 2;
  $("results-empty").textContent = !q
    ? "type an item's name (two letters or more) or its ID: it's looked up in the app's own item data, then opened on the site you pick"
    : short
      ? "two letters or more"
      : foundFor === q && !found.length
        ? `nothing in the item data matches “${q}”`
        : "";
  $("results-empty").hidden = found.length > 0;
  $("found").textContent = found.length ? plural(found.length, "item") : "";
}

// The [market] tab: the sites, then the prices (on) or the app's own items (off).
function drawMarket() {
  drawSites();
  drawOpen();
  const on = pricesOn();
  $("market-tab").classList.toggle("prices", on);
  $("market-tab").classList.toggle("item-view", on && P.view === "item" && !!P.item);
  for (const id of ["p-world", "go", "priced", "filters-open", "p-credit"]) $(id).hidden = !on;
  $("filters").hidden = !on || !filtersOpen;
  $("results-box").hidden = on;
  $("found").hidden = on;
  $("prices-off").hidden = on || !setup || !setup.prices;
  $("search").placeholder = on ? "item name, or ID and Enter ( / )" : "item name or ID ( / )";
  $("search").setAttribute("aria-label", on ? "Search A2-Tracker's prices by an item's name, or open an item by its ID" : "Find an item by name or ID");
  if (on) drawPrices();
  else {
    $("p-list").hidden = true;
    $("p-item").hidden = true;
    drawResults();
    // Text typed while prices were on is looked up in the app's own items now they're off.
    const q = $("search").value.trim();
    if (q !== foundFor && q !== lookingFor) search();
  }
}

let searchTimer = null;
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  // Prices: asked once you stop typing for a moment (or at once with Enter); the app's own
  // items as you type.
  if (pricesOn()) searchTimer = setTimeout(() => searchPrices(false), TYPING_MS);
  else searchTimer = setTimeout(search, 150);
});
$("search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !pricesOn()) return;
  e.preventDefault();
  clearTimeout(searchTimer);
  searchPrices(true);
});
// What the app's own items were last looked up for (asked, maybe not answered yet).
let lookingFor = null;
async function search() {
  const q = $("search").value.trim();
  const mine = ++asked;
  lookingFor = q;
  if (!/^\d+$/.test(q) && q.length < 2) {
    found = [];
    foundFor = q;
    return drawResults();
  }
  const answer = await invoke("market_search", { query: q }).catch(() => []);
  if (mine !== asked) return;
  found = answer;
  foundFor = q;
  drawResults();
}

$("open-market").addEventListener("click", () => openLink(marketLink(site(), server())));
$("site-pick").addEventListener("change", () => pickSite($("site-pick").value));

// ---------------------------------------------------------------- [market]: A2-Tracker's prices

// A pause this long in typing asks for the search.
const TYPING_MS = 800;
const SORT_SAID = { name: "name", price: "ask", listings: "listings", observed: "last seen", grade: "grade", level: "level" };
// The way each column sorts first: names and asks up, the rest the most first.
const SORT_FIRST = { name: "asc", price: "asc", listings: "desc", observed: "desc", grade: "desc", level: "desc" };
const DAYS = [1, 7, 30];

const pricesOn = () => !!(setup && setup.prices && setup.prices.enabled);
// The world whose prices are shown: the one picked, else yours; null: you're to pick one.
const shownWorld = () => (setup && setup.prices ? setup.prices.shown : null);
const worldOf = (id) => (setup && setup.prices ? setup.prices.worlds.find((w) => w.id === id) : null) || null;
const worldSaid = (w) => (w ? `${w.name} · ${w.region} · ${w.side}` : "");
// Asked only while the window is up (the app refuses otherwise too).
const canAsk = () => up && !document.hidden;

const P = {
  // What's asked for: the page, order and choice of items kept between runs (the app's own
  // words); the search and filters not.
  ask: {
    page: 1,
    sort: SORT_SAID[stored("market-sort")] ? stored("market-sort") : "name",
    dir: stored("market-dir") === "desc" ? "desc" : "asc",
    priced: stored("market-priced") === "all" ? "all" : "current",
    q: null,
    grade: null,
    category: null,
    tier: null,
    minlevel: null,
    maxlevel: null,
  },
  // The list shown (kept: back from an item shows it as it was, unasked), and its key.
  list: null,
  listKey: null,
  // The key being asked for, and the ask's number: a later ask makes an earlier answer stale.
  asking: null,
  seq: 0,
  // Why the last ask gave no list, with when it came.
  error: null,
  // What's typed in the levels, when it isn't a range.
  levelWhy: null,
  view: "list",
  item: null,
  itemSeq: 0,
  days: DAYS.includes(Number(stored("market-days"))) ? Number(stored("market-days")) : 7,
  worldSort: { key: "price", dir: "asc" },
  listScroll: 0,
};
let filtersOpen = stored("market-filters") === "1";

// A command's refusal as the app sends it ({ kind, message, … }), or Tauri's own (a plain
// string), with when it came (to tell how long a wait has left).
function refusal(e) {
  const r = e && typeof e === "object" && e.kind ? { ...e } : { kind: "failed", message: String(e || "something went wrong") };
  r.at = r.at || Date.now();
  return r;
}

// An answer's warning (an old copy shown, and why) keeps when it came.
function landed(answer) {
  if (answer && answer.warning && typeof answer.warning === "object") answer.warning.at = Date.now();
  return answer;
}

// A wait or a refusal whose time has passed (by the clock now): asking again is offered
// again (the app holds back till then anyway). Any other refusal holds nothing back.
const holdOver = (e) => !["wait", "refused"].includes(e.kind) || Date.now() >= (e.at || 0) + (Number(e.wait_s) || 0) * 1000;
// What can be asked again after a refusal: not with prices off or an ask the app won't take,
// nor before a wait or a refusal is over.
const canRetry = (e) => !["off", "invalid"].includes(e.kind) && holdOver(e);

// A refusal in words, with its wait as a time of day (nothing counts down).
function refusalSaid(e) {
  if (!e) return "";
  const until = (s) => {
    if (!s) return "";
    const at = (e.at || Date.now()) + s * 1000;
    // A wait past today says its day.
    return ` (until ${at - Date.now() > 20 * 3_600_000 ? `${new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })} ` : ""}${timeOfDay(at)})`;
  };
  const over = holdOver(e);
  switch (e.kind) {
    case "wait":
      return `A2-Tracker asked us to wait ${e.wait_s} s${until(e.wait_s)}${over ? "" : ": nothing is asked of it till then"}`;
    case "refused":
      return `A2-Tracker refused the request${e.ref ? ` (ref ${e.ref})` : ""}${over ? "" : `: the app won't ask it again for ${spanText(e.wait_s) || "a while"}${until(e.wait_s)}`} · if it goes on, give A2-Tracker the ref`;
    case "hidden":
      return "not asked: the market window wasn't showing then";
    case "history_busy":
      return `A2-Tracker's price history is busy`;
    case "unreachable":
      return "couldn't reach A2-Tracker (is this PC online?)";
    case "busy":
      return "too many price requests at once: try again in a moment";
    case "superseded":
      return "newer requests took this one's place: ↻ asks again";
    case "no_world":
      return "pick a world to see its prices";
    default:
      return e.message || "A2-Tracker's answer didn't come";
  }
}

// A refusal's line: its words, and its ref to copy (what A2-Tracker needs to look it up).
function refusalLine(target, e, more) {
  const words = [refusalSaid(e), more].filter(Boolean).join(" · ");
  target.replaceChildren(el("span", "", words));
  if (e && e.ref) target.append(" ", button("mk-link", "[copy ref]", "Copies the ref A2-Tracker gave", () => copyText(e.ref, "the ref")));
  target.hidden = !words;
}

async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(String(text));
    say(`copied ${what}: ${text}`);
  } catch (e) {
    say(`couldn't copy: ${e}`);
  }
}

// Keeps the focus on what had it (a row's button, a column's head) when its part is drawn
// again.
function keepFocus(draw) {
  const key = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.focus : null;
  draw();
  if (!key) return;
  const again = document.querySelector(`[data-focus="${CSS.escape(key)}"]`);
  if (again && again !== document.activeElement) again.focus({ preventScroll: true });
}

// ---- the world

let worldsDrawn = "";
function drawWorld() {
  const pr = setup.prices;
  const yours = worldOf(server());
  const shown = shownWorld();
  const key = JSON.stringify([pr.worlds.length, server(), pr.world]);
  const sel = $("world");
  if (key !== worldsDrawn) {
    worldsDrawn = key;
    const options = [new Option(yours ? `yours: ${yours.name}` : "pick a world…", "")];
    // Yours (or the one picked) region first, then the rest, by region and side.
    const mine = (worldOf(shown) || yours || {}).region;
    const groups = new Map();
    for (const w of pr.worlds) {
      const label = `${w.region} · ${w.side}`;
      if (!groups.has(label)) groups.set(label, { region: w.region, list: [] });
      groups.get(label).list.push(w);
    }
    const ordered = [...groups.entries()].sort((a, b) => (b[1].region === mine) - (a[1].region === mine));
    for (const [label, g] of ordered) {
      const og = document.createElement("optgroup");
      og.label = label;
      for (const w of g.list) og.append(new Option(w.name, String(w.id)));
      options.push(og);
    }
    sel.replaceChildren(...options);
  }
  sel.value = pr.world != null ? String(pr.world) : "";
  sel.title = yours ? `The world whose prices are shown · the first choice is yours (${worldSaid(yours)})` : "The world whose prices are shown (the meter hasn't seen yours yet)";
  const w = worldOf(shown);
  $("p-world").classList.toggle("ask", !w);
  $("world-said").textContent = w ? `${w.region} · ${w.side}${w.id === server() ? " · your world" : " · picked"}` : "pick one: prices are a world's own (yours isn't known yet)";
}

// A pick from a list (a world, a filter, the order) is saved and asked for once it settles:
// the arrow keys on a closed list change it at each press, and a world or a filter passed
// on the way isn't asked for.
const SETTLE_MS = 500;
let settleTimer = null;
function settle(fn) {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    fn();
  }, SETTLE_MS);
}

$("world").addEventListener("change", () => {
  const v = $("world").value;
  const world = v === "" ? null : Number(v);
  // Shown as picked at once; saved and asked for once the pick settles.
  setup.prices.world = world;
  setup.prices.shown = world != null ? world : worldOf(server()) ? server() : null;
  drawWorld();
  settle(async () => {
    let saved;
    try {
      saved = await invoke("set_market_world", { world });
    } catch (e) {
      say(String(e));
      worldsDrawn = "";
      return load();
    }
    setup.prices.world = saved;
    setup.prices.shown = saved != null ? saved : worldOf(server()) ? server() : null;
    worldChanged();
  });
});

// Another world: the item open is asked for it, else the list's first page.
function worldChanged() {
  drawWorld();
  if (P.view === "item" && P.item && shownWorld() != null) return openItem(P.item.row, true);
  if (P.view === "item") backToList();
  askList({ page: 1 });
}

// ---- the list

// The ask as sent: what's set, and the world shown.
function listAsk() {
  const a = { world: shownWorld() };
  for (const [k, v] of Object.entries(P.ask)) if (v != null && v !== "") a[k] = v;
  return a;
}

// Asks for the list with `changes` (a search, a page, an order, a filter, a world, current
// or all); `again`: the same view asked again (↻: the app answers from what it kept for 5
// minutes). The same view isn't asked twice otherwise.
function askList(changes, again) {
  Object.assign(P.ask, changes || {});
  if (!pricesOn()) return drawMarket();
  if (P.view !== "list") showList();
  const a = listAsk();
  const key = priceListKey(a);
  // An ask under way for another view than this one: its answer is no longer wanted (the
  // list shown and the controls stay one view).
  const drop = () => {
    if (P.asking && P.asking !== key) {
      P.seq++;
      P.asking = null;
    }
  };
  if (a.world == null || !canAsk()) {
    drop();
    return drawPrices();
  }
  if (!again && (key === P.asking || (key === P.listKey && P.list && !P.error))) {
    drop();
    return drawPrices();
  }
  const mine = ++P.seq;
  P.asking = key;
  drawPrices();
  invoke("market_prices", { ask: a }).then(
    (answer) => {
      if (mine !== P.seq) return;
      P.asking = null;
      P.list = landed(answer);
      P.listKey = key;
      P.error = null;
      if (P.view === "list") $("p-box").scrollTop = 0;
      drawPrices();
    },
    (e) => {
      if (mine !== P.seq) return;
      P.asking = null;
      const r = refusal(e);
      P.error = r;
      // What the app or A2-Tracker wouldn't take goes back to what the list shown was asked
      // with (the rest stays as picked, for ↻ to ask again).
      if ((r.kind === "invalid" || r.kind === "bad_request") && P.list && P.list.asked) {
        for (const k of Object.keys(P.ask)) P.ask[k] = P.list.asked[k] === undefined ? null : P.list.asked[k];
      }
      if (r.kind === "off") setup.prices.enabled = false;
      if (r.kind === "no_world") setup.prices.shown = null;
      drawMarket();
    },
  );
}

function searchPrices(now) {
  // A pause in typing asks only for the list (an item opened meanwhile stays open).
  if (!now && P.view !== "list") return;
  const typed = $("search").value;
  const q = priceQuery(typed);
  // An item's ID, with Enter: the item itself.
  if (/^\d{5,10}$/.test(q)) {
    if (now) openItemById(Number(q));
    return;
  }
  if (!now && q === (P.ask.q || "") && P.view === "list") return;
  askList({ q: q || null, page: 1 }, now && q === (P.ask.q || "") && !!P.error);
}

async function openItemById(item) {
  if (!isItem(item)) return say("that isn't an item ID");
  // What the app's own data says of it (nothing is asked of A2-Tracker for this).
  const mine = (await invoke("market_search", { query: String(item) }).catch(() => [])).find((f) => f.item === item);
  openItem({ item, name: mine ? mine.name : null, app_name: mine ? mine.name : null, grade_class: mine ? mine.grade : null, known: !!mine, link: a2tItemLink(item) }, false, null);
}

// The columns' heads: click to sort by one (again: the other way).
const COLUMNS = [
  ["", null, "h-icon"],
  ["name", "name", "h-name"],
  ["ask", "price", "h-ask"],
  ["listed", "listings", "h-count"],
  ["seen", "observed", "h-seen"],
  ["grade", "grade", "h-grade"],
  ["level", "level", "h-level"],
];
function drawColumns() {
  keepFocus(() =>
    $("p-cols").replaceChildren(
      ...COLUMNS.map(([label, key, cls]) => {
        if (!key) return el("span", cls);
        const on = P.ask.sort === key;
        const b = button(`mk-col ${cls}${on ? " on" : ""}`, `${label}${on ? (P.ask.dir === "asc" ? " ▲" : " ▼") : ""}`, `Sort by ${SORT_SAID[key]}${on ? " the other way" : ""}`, () => sortBy(key));
        b.dataset.focus = `col:${key}`;
        b.setAttribute("aria-label", `${SORT_SAID[key]}${on ? `, sorted ${P.ask.dir === "asc" ? "up" : "down"}` : ""}: sort by it`);
        return b;
      }),
    ),
  );
}
function sortBy(key) {
  const dir = P.ask.sort === key ? (P.ask.dir === "asc" ? "desc" : "asc") : SORT_FIRST[key] || "asc";
  store("market-sort", key);
  store("market-dir", dir);
  askList({ sort: key, dir, page: 1 });
}

// A row of the list: the item (its icon, name in its grade's colour, ask, listings, when
// seen, grade, level), a button that opens it here; then its site link and its ID to copy.
// `world`: the list's, whose figures these are.
function priceRow(r, now, after, world) {
  const li = el("li", "mk-prow");
  const name = r.name || r.app_name || `item ${r.item}`;
  const main = el("button", "mk-prow-main");
  main.type = "button";
  main.dataset.focus = `row:${r.item}`;
  const stale = isStale(r.price, r.observed_ms, now, after);
  const seen = agoText(r.observed_ms, now, true);
  const awaiting = r.status === "awaiting_prices";
  main.append(itemIcon(r.item, name, r.grade_class));
  const cell = el("span", "c-name");
  cell.append(nameEl("mk-name", r.item, name, r.grade_class));
  // (Under the name when the window is too narrow for their columns.)
  const bits = [];
  if (r.price != null) bits.push(r.listings == null ? "listings: no data" : plural(r.listings, "listing"));
  if (seen) bits.push(`seen ${seen}${stale ? " · stale" : ""}`);
  else if (stale) bits.push("stale: not known when seen");
  cell.append(el("span", "note mk-psub" + (stale ? " stale" : ""), bits.join(" · ") || (awaiting ? "not priced yet" : "no ask seen")));
  main.append(cell);
  main.append(el("span", "c-ask" + (r.price == null ? " none" : ""), r.price == null ? "no data" : kinaText(r.price)));
  main.append(el("span", "c-count" + (r.listings == null ? " none" : ""), r.listings == null ? "–" : countText(r.listings)));
  const seenCell = el("span", "c-seen" + (stale ? " stale" : seen ? "" : " none"), seen || "–");
  if (stale) seenCell.append(el("span", "mk-stale-mark", "!"));
  main.append(seenCell);
  main.append(el("span", "c-grade" + (r.grade_class ? ` grade-${r.grade_class.toLowerCase()}` : ""), r.grade || "–"));
  main.append(el("span", "c-level", r.level != null ? String(r.level) : "–"));
  const what = [r.category, r.sub_category, r.tier, r.level != null ? `Lv ${r.level}` : null, r.grade].filter(Boolean).join(" · ");
  main.title = [
    `${name}${r.app_name && r.app_name !== name ? ` (in the app: ${r.app_name})` : ""} · ID ${r.item}`,
    what,
    r.price == null ? (awaiting ? "no data: A2-Tracker hasn't priced it yet" : "no data: no ask seen") : `lowest ask ${kinaText(r.price)} Kina · ${r.listings == null ? "listings: no data" : plural(r.listings, "listing")}`,
    r.observed_ms ? `seen ${new Date(r.observed_ms).toLocaleString()}${stale ? " · stale: seen over 15 minutes ago" : ""}` : r.price != null ? "stale: not known when it was seen" : "",
    r.market_kind === "kina-chests" ? "a Kina chest: a market of its own" : "",
    "click to see it on every world, and its history",
  ]
    .filter(Boolean)
    .join("\n");
  main.addEventListener("click", () => openItem(r, false, world));
  li.append(main, itemActs(r.item, r.app_name || r.name, true));
  return li;
}

// An item's site link and its ID to copy (short: for a row).
function itemActs(item, name, short) {
  const s = site();
  const world = shownWorld() != null ? shownWorld() : server();
  const link = itemLink(s, item, name, world);
  const NOT = { region: "[not your region]", "no-item": "[no item page]", needs: "[needs a world]" };
  const go = button("mk-link", short ? (link.url ? "[↗]" : "[–]") : link.url ? `[open ↗ ${link.host}]` : NOT[link.reason] || "[no page]", link.url ? `Opens ${link.url} in your browser` : link.why, () => openLink(link));
  go.disabled = !link.url;
  go.dataset.focus = `go:${item}`;
  if (short) go.setAttribute("aria-label", link.url ? `open ${name || `item ${item}`} on ${link.host}` : `no page for it: ${link.why}`);
  const copy = button("mk-link", short ? "[ID]" : "[copy ID]", `Copies ${item} to paste in a site's search`, () => copyId({ item, name: name || `item ${item}` }));
  copy.dataset.focus = `id:${item}`;
  if (short) copy.setAttribute("aria-label", `copy ID ${item}`);
  const acts = el("div", "mk-acts");
  acts.append(go, copy);
  return acts;
}

// What the list holds, as a line: its world, how many, when it was read.
function listSaid(L, now) {
  const a = L.asked || {};
  const what = L.total == null ? `${plural(L.items.length, "item")} on this page` : `${plural(L.total, "item")} ${a.priced === "all" ? "in the catalogue" : "with a current ask"}`;
  const narrowed = [a.q ? `“${a.q}”` : null, a.grade, a.category, a.tier, a.minlevel != null || a.maxlevel != null ? `Lv ${a.minlevel != null ? a.minlevel : 0}–${a.maxlevel != null ? a.maxlevel : 200}` : null].filter(Boolean);
  const age = agoText(L.fetched_ms, now);
  return [L.world_name || `world ${L.world}`, what + (narrowed.length ? ` · ${narrowed.join(" · ")}` : ""), `read ${age}${L.cached ? " (kept from before)" : ""}`].join(" · ");
}

function drawPriceList() {
  const now = Date.now();
  const L = P.list;
  const world = shownWorld();
  const asking = !!P.asking;
  $("p-list").classList.toggle("asking", asking);
  // The line over the list.
  // ↻: once there's a list or a refusal, and not before a wait or a refusal is over.
  const again = world != null && (!!L || !!P.error) && (!P.error || holdOver(P.error));
  let said = "";
  if (world == null) said = "";
  else if (L) said = (asking ? "asking A2-Tracker… · " : "") + listSaid(L, now) + (L.world !== world ? ` · another world than the one picked${again ? ": ↻ asks for it" : ""}` : "");
  else if (asking) said = "asking A2-Tracker…";
  $("p-status").textContent = said;
  $("p-again").hidden = !again;
  // What went wrong (with a list shown: no refusal without a list is said here, but under),
  // or why an old copy is shown; and a level that isn't one, beside it, never instead.
  const warn = $("p-warn");
  warn.classList.toggle("bad", !!P.error && !L);
  warn.replaceChildren();
  warn.hidden = true;
  if (P.error && L) refusalLine(warn, P.error, "the list below is the one read before");
  else if (L && L.warning) refusalLine(warn, refusal(L.warning), `this is the list as read ${agoText(L.fetched_ms, now)}`);
  if (P.levelWhy) {
    warn.prepend(el("span", "", warn.hidden ? P.levelWhy : `${P.levelWhy} · `));
    warn.hidden = false;
  }
  drawColumns();
  $("p-cols").parentElement.hidden = !L || !L.items.length;
  // The rows.
  keepFocus(() => $("p-rows").replaceChildren(...(L ? L.items.map((r) => priceRow(r, now, L.stale_after_s, L.world)) : [])));
  // Nothing to show: say why, with what can be done.
  const empty = $("p-empty");
  const moves = [];
  if (world == null) empty.replaceChildren(el("div", "", "pick a world above to see its prices: they're a world's own, and the meter hasn't seen yours yet (it learns it the first time it sees you in game)"));
  else if (P.error && !L) {
    const words = el("div", "mk-warn bad");
    refusalLine(words, P.error);
    empty.replaceChildren(words);
    if (canRetry(P.error)) moves.push(button("mk-link", "[try again]", "Ask A2-Tracker again", () => askList({}, true)));
  } else if (!L && asking) empty.replaceChildren(el("div", "", "asking A2-Tracker…"));
  else if (!L) {
    empty.replaceChildren(el("div", "", `A2-Tracker's prices for ${(worldOf(world) || {}).name || "this world"}: type an item's name and press Enter, or see every item with an ask, 50 a page · nothing is asked until you do`));
    moves.push(button("mk-link", "[show the current asks]", "Ask A2-Tracker for the first page of its list", () => askList({ page: 1 }, true)));
  } else if (L && !L.items.length) {
    const a = L.asked || {};
    const filtered = a.grade || a.category || a.tier || a.minlevel != null || a.maxlevel != null;
    empty.replaceChildren(el("div", "", `nothing ${a.q ? `matching “${a.q}” ` : ""}${filtered ? "with these filters " : ""}${a.priced === "all" ? "in A2-Tracker's catalogue" : "with a current ask"} on ${L.world_name || "this world"}`));
    if (a.priced !== "all") moves.push(button("mk-link", "[look in the whole catalogue]", "Every item A2-Tracker knows, with or without an ask", () => pickPriced("all")));
    if (filtered) moves.push(button("mk-link", "[clear the filters]", "Every grade, category, tier and level", clearFilters));
  } else empty.replaceChildren();
  if (moves.length) empty.append(el("div", "", ""), ...moves);
  empty.hidden = !empty.childNodes.length;
  // The pages.
  const m = L ? pageMoves(L.page, L.pages) : null;
  $("p-pages").hidden = !L || !L.items.length;
  if (m) {
    const go = (id, page, what) => {
      $(id).disabled = page == null;
      $(id).title = page == null ? "" : `${what}: page ${page}`;
      $(id).setAttribute("aria-label", page == null ? what : `${what}: page ${page}`);
      $(id).onclick = page == null ? null : () => askList({ page });
    };
    go("pg-first", m.first, "The first page");
    go("pg-prev", m.prev, "The page before");
    go("pg-next", m.next, "The next page");
    go("pg-last", m.end, "The last page");
    $("pg-said").textContent = `page ${whole(m.page)} of ${whole(L.pages || 1)}${L.pages > m.last ? ` (the app shows ${whole(m.last)})` : ""}`;
  }
}

// ---- the filters and order

function fillFacet(sel, values, current) {
  const options = [new Option("any", "")];
  for (const v of values) options.push(new Option(v, v));
  if (current && !values.includes(current)) options.push(new Option(current, current));
  sel.replaceChildren(...options);
  sel.value = current || "";
  sel.disabled = !values.length && !current;
  sel.title = values.length ? "" : "The choices come with A2-Tracker's first answer for this world";
}

function drawFilters() {
  const L = P.list && P.list.world === shownWorld() ? P.list : null;
  const f = L ? L.facets : { grades: [], categories: [], tiers: [] };
  fillFacet($("f-grade"), gradeOrder(f.grades), P.ask.grade);
  fillFacet($("f-category"), [...f.categories].sort(), P.ask.category);
  fillFacet($("f-tier"), tierOrder(f.tiers), P.ask.tier);
  if (document.activeElement !== $("f-min")) $("f-min").value = P.ask.minlevel != null ? String(P.ask.minlevel) : $("f-min").classList.contains("bad") ? $("f-min").value : "";
  if (document.activeElement !== $("f-max")) $("f-max").value = P.ask.maxlevel != null ? String(P.ask.maxlevel) : $("f-max").classList.contains("bad") ? $("f-max").value : "";
  const sort = $("f-sort");
  if (!sort.options.length) sort.replaceChildren(...Object.entries(SORT_SAID).map(([k, v]) => new Option(v, k)));
  sort.value = P.ask.sort;
  $("f-dir").textContent = P.ask.dir === "asc" ? "[▲ up]" : "[▼ down]";
  const n = [P.ask.grade, P.ask.category, P.ask.tier, P.ask.minlevel, P.ask.maxlevel].filter((v) => v != null && v !== "").length;
  $("filters-open").textContent = n ? `[filters · ${n}]` : "[filters]";
  $("filters-open").setAttribute("aria-expanded", String(filtersOpen));
  $("filters").hidden = !filtersOpen;
  $("f-clear").disabled = !n;
  for (const b of document.querySelectorAll("#priced [data-priced]")) b.setAttribute("aria-selected", String(b.dataset.priced === P.ask.priced));
}

for (const id of ["f-grade", "f-category", "f-tier"]) {
  $(id).addEventListener("change", () => {
    Object.assign(P.ask, { [$(id).dataset.filter]: $(id).value || null, page: 1 });
    settle(() => askList({}));
  });
}
function levelsChanged() {
  const r = levelRange($("f-min").value, $("f-max").value);
  $("f-min").classList.toggle("bad", !r.ok);
  $("f-max").classList.toggle("bad", !r.ok);
  P.levelWhy = r.ok ? null : r.why;
  if (!r.ok) return drawPrices();
  if (r.min === P.ask.minlevel && r.max === P.ask.maxlevel) return drawPrices();
  askList({ minlevel: r.min, maxlevel: r.max, page: 1 });
}
for (const id of ["f-min", "f-max"]) {
  $(id).addEventListener("change", levelsChanged);
  $(id).addEventListener("keydown", (e) => {
    if (e.key === "Enter") levelsChanged();
  });
}
$("f-sort").addEventListener("change", () => {
  const key = $("f-sort").value;
  store("market-sort", key);
  store("market-dir", SORT_FIRST[key] || "asc");
  Object.assign(P.ask, { sort: key, dir: SORT_FIRST[key] || "asc", page: 1 });
  settle(() => askList({}));
});
$("f-dir").addEventListener("click", () => {
  const dir = P.ask.dir === "asc" ? "desc" : "asc";
  store("market-dir", dir);
  askList({ dir, page: 1 });
});
function clearFilters() {
  for (const id of ["f-min", "f-max"]) $(id).classList.remove("bad");
  $("f-min").value = "";
  $("f-max").value = "";
  P.levelWhy = null;
  askList({ grade: null, category: null, tier: null, minlevel: null, maxlevel: null, page: 1 });
}
$("f-clear").addEventListener("click", clearFilters);
$("filters-open").addEventListener("click", () => {
  filtersOpen = !filtersOpen;
  store("market-filters", filtersOpen ? "1" : "0");
  drawFilters();
});
function pickPriced(priced) {
  store("market-priced", priced);
  askList({ priced, page: 1 });
}
for (const b of document.querySelectorAll("#priced [data-priced]")) b.addEventListener("click", () => pickPriced(b.dataset.priced));
$("go").addEventListener("click", () => {
  clearTimeout(searchTimer);
  searchPrices(true);
});
$("p-again").addEventListener("click", () => {
  if (P.view === "list") askList({}, true);
});

// ---- an item

function showList() {
  if (P.item) clearTimeout(P.item.retry);
  P.item = null;
  P.itemSeq++;
  P.view = "list";
}

// Back from an item: the list as it was (nothing asked), where it was scrolled to; asked
// again only when the world was changed meanwhile.
function backToList() {
  clearTimeout(searchTimer);
  const item = P.item ? P.item.item : null;
  showList();
  drawPrices();
  $("p-box").scrollTop = P.listScroll;
  const row = item != null ? document.querySelector(`[data-focus="row:${item}"]`) : null;
  if (row) row.focus({ preventScroll: true });
  else $("search").focus();
  if (P.list && shownWorld() != null && P.list.world !== shownWorld()) askList({ page: 1 });
}
$("i-back").addEventListener("click", backToList);

// Opens an item: its asks on every world first, then its history (never together).
// `rowWorld`: the world the row's figures are for (the list's; none for an item opened by
// its ID); asked again (another world), it stays the row's.
function openItem(r, again, rowWorld) {
  if (!canAsk() || shownWorld() == null) return;
  clearTimeout(searchTimer);
  if (!again) P.listScroll = $("p-box").scrollTop;
  const from = rowWorld !== undefined ? rowWorld : P.item ? P.item.rowWorld : null;
  if (P.item) clearTimeout(P.item.retry);
  P.view = "item";
  P.item = { row: r, rowWorld: from, item: r.item, world: shownWorld(), days: P.days, seq: ++P.itemSeq, worlds: null, worldsError: null, askingWorlds: false, history: null, historyError: null, askingHistory: false, histSeq: 0, retry: null, retryAt: null };
  drawPrices();
  $("i-box").scrollTop = 0;
  if (!again) $("i-back").focus();
  askWorlds(P.item);
}

async function askWorlds(it) {
  it.askingWorlds = true;
  drawItem();
  try {
    const answer = await invoke("market_item_prices", { item: it.item, world: it.world });
    if (P.item !== it) return;
    it.worlds = landed(answer);
    it.worldsError = null;
  } catch (e) {
    if (P.item !== it) return;
    it.worldsError = refusal(e);
  }
  it.askingWorlds = false;
  drawItem();
  // Then the history (the app asks one thing at a time anyway), unless it's in already.
  if (P.item === it && canAsk() && !it.askingHistory && !(it.history && it.history.days === it.days)) askHistory(it, false);
}

// The item's history over its days. A busy history (A2-Tracker's 503) is asked once more,
// 30 to 60 s on, if the item is still open then and the window up; after that, the copy
// read before (if any) or "busy".
async function askHistory(it, retrying) {
  const mine = ++it.histSeq;
  const days = it.days;
  clearTimeout(it.retry);
  it.retry = null;
  it.retryAt = null;
  it.askingHistory = true;
  it.retried = retrying;
  drawHistory();
  try {
    const answer = await invoke("market_item_history", { item: it.item, world: it.world, days });
    if (P.item !== it || mine !== it.histSeq) return;
    it.history = landed(answer);
    it.historyError = null;
    // Busy, and the copy read before shown meanwhile: asked once more all the same.
    if (answer && answer.warning && answer.warning.kind === "history_busy" && !retrying) retryHistory(it, days, answer.warning.wait_s);
  } catch (e) {
    if (P.item !== it || mine !== it.histSeq) return;
    const r = refusal(e);
    it.historyError = r;
    if (r.kind === "history_busy" && !retrying) retryHistory(it, days, r.wait_s);
  }
  it.askingHistory = false;
  drawHistory();
}

// The one more ask of a busy history, 30 to 60 s on, if the item is still open then (on
// those days) and the window up.
function retryHistory(it, days, waitS) {
  const s = historyRetryS(waitS);
  it.retryAt = Date.now() + s * 1000;
  it.retry = setTimeout(() => {
    it.retry = null;
    it.retryAt = null;
    if (P.item === it && P.view === "item" && it.days === days && canAsk()) askHistory(it, true);
    else drawHistory();
  }, s * 1000);
}

for (const b of document.querySelectorAll("#i-days [data-days]")) {
  b.addEventListener("click", () => {
    const it = P.item;
    const days = Number(b.dataset.days);
    P.days = days;
    store("market-days", String(days));
    if (!it || it.days === days) return drawHistory();
    it.days = days;
    // Asked once the every-world asks are in (they're asked first).
    if (it.askingWorlds || !canAsk()) return drawHistory();
    askHistory(it, false);
  });
}

// The item's line: icon, name in its grade's colour, its ID and what it is.
function drawItemHead(it) {
  const r = it.row;
  const name = r.name || r.app_name || (it.worlds && it.worlds.app_name) || `item ${it.item}`;
  const grade = r.grade_class || (it.worlds && it.worlds.app_grade) || null;
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name", it.item, name, grade));
  const sub = [`ID ${it.item}`, r.category, r.sub_category, r.tier, r.level != null ? `Lv ${r.level}` : null, r.grade].filter(Boolean).join(" · ");
  what.append(el("span", "note mk-sub", sub));
  $("i-head").replaceChildren(itemIcon(it.item, name, grade), what);
  return name;
}

// Its ask on the world shown: from the every-world answer, else the list's row if that
// list was this world's (another world's figures are never shown as this one's); else not
// read yet, and why.
function drawAsk(it, name, now) {
  const w = it.worlds;
  const here = w ? w.rows.find((x) => x.shown) : null;
  const row = it.rowWorld != null && it.rowWorld === it.world ? it.row : null;
  const read = !!w || !!row;
  const price = here ? here.price : w ? w.primary_price : row ? row.price : null;
  const listings = here ? here.listings : w || !row ? null : row.listings;
  const seenMs = here ? here.observed_ms : w || !row ? null : row.observed_ms;
  const status = here ? here.status : w || !row ? null : row.status;
  const after = w ? w.stale_after_s : P.list ? P.list.stale_after_s : setup.prices.stale_after_s;
  const stale = isStale(price, seenMs, now, after);
  const world = worldOf(it.world);
  const box = $("i-ask");
  const head = el("div", "mk-ask-head");
  head.append(el("span", "note", `lowest ask on ${world ? world.name : `world ${it.world}`}${world ? ` (${world.region} · ${world.side})` : ""}`), itemActs(it.item, it.row.app_name || name, false));
  const line = el("div", "mk-ask-line");
  line.append(el("span", "mk-ask-price" + (price == null ? " none" : ""), price != null ? `${kinaText(price)} Kina` : read ? "no data" : "not read"));
  const bits = [];
  if (!read) bits.push(it.askingWorlds ? "asking A2-Tracker…" : it.worldsError ? `couldn't be read: ${refusalSaid(it.worldsError)}` : "not asked yet");
  else {
    if (price != null) bits.push(listings == null ? "listings: no data" : plural(listings, "listing"));
    if (seenMs != null) bits.push(`seen ${agoText(seenMs, now)}`);
    if (price == null && status === "awaiting_prices") bits.push("A2-Tracker hasn't priced it yet");
    else if (price == null) bits.push("no ask seen");
  }
  line.append(el("span", "note", ` · ${bits.join(" · ")}`));
  if (stale) line.append(el("span", "note stale", seenMs == null ? " · stale: not known when it was seen" : ` · stale: seen over ${Math.round(after / 60)} min ago`));
  const kind = (here && here.market_kind) || (row && row.market_kind);
  const parts = [head, line];
  if (kind === "kina-chests") parts.push(el("div", "note", "a Kina chest: a market of its own, apart from items"));
  if (!w && it.askingWorlds && read) parts.push(el("div", "note", "asking A2-Tracker…"));
  box.replaceChildren(...parts);
}

function drawItem() {
  const it = P.item;
  if (!it) return;
  const now = Date.now();
  const name = drawItemHead(it);
  drawAsk(it, name, now);
  drawWorlds(it, now);
  drawHistory();
  drawCredit();
}

// ---- an item on every world

const WORLD_COLUMNS = [
  ["world", "world", ""],
  ["region", "region", "w-region"],
  ["side", "faction", "w-side"],
  ["ask", "price", ""],
  ["listed", "listings", ""],
  ["seen", "observed", ""],
];
function drawWorlds(it, now) {
  const w = it.worlds;
  const said = $("i-worlds-said");
  said.className = "note mk-said";
  said.hidden = false;
  if (it.askingWorlds) said.textContent = w ? "asking A2-Tracker…" : "asking A2-Tracker for every world…";
  else if (it.worldsError) {
    said.classList.add(w ? "warn" : "bad");
    refusalLine(said, it.worldsError);
    if (canRetry(it.worldsError)) said.append(" ", button("mk-link", "[try again]", "Ask A2-Tracker again", () => askWorlds(it)));
  } else if (w && w.warning) {
    said.classList.add("warn");
    refusalLine(said, refusal(w.warning), `these are the asks as read ${agoText(w.fetched_ms, now)}`);
  } else if (w) {
    // Where the world shown stands among the asks (the cheapest is 1st).
    const here = w.rows.find((x) => x.shown);
    const asks = w.rows.filter((x) => x.price != null && x.market_kind === (here ? here.market_kind : x.market_kind));
    const rank = here && here.price != null ? asks.filter((x) => x.price < here.price).length + 1 : null;
    said.textContent = [`read ${agoText(w.fetched_ms, now)}${w.cached ? " (kept from before)" : ""}`, rank ? `${here.name} (${here.region})'s is the ${ordinalText(rank)} lowest of ${asks.length}` : null, "your world and the one shown are marked"].filter(Boolean).join(" · ");
  } else said.textContent = "";
  $("i-worlds").classList.toggle("asking", it.askingWorlds);
  const rows = w ? w.rows : [];
  $("i-worlds-count").textContent = w ? `· ${rows.filter((x) => x.price != null).length} of ${rows.length} with an ask` : "";
  $("i-wcols").hidden = !rows.length;
  const S = P.worldSort;
  keepFocus(() =>
    $("i-wcols").replaceChildren(
      ...WORLD_COLUMNS.map(([label, key, cls]) => {
        const on = S.key === key;
        const b = button(`mk-col ${cls}${on ? " on" : ""}`, `${label}${on ? (S.dir === "asc" ? " ▲" : " ▼") : ""}`, `Sort by ${label}${on ? " the other way" : ""}`, () => {
          P.worldSort = { key, dir: on ? (S.dir === "asc" ? "desc" : "asc") : ["listings", "observed"].includes(key) ? "desc" : "asc" };
          drawWorlds(it, Date.now());
        });
        b.dataset.focus = `wcol:${key}`;
        b.setAttribute("aria-label", `${label}${on ? `, sorted ${S.dir === "asc" ? "up" : "down"}` : ""}: sort by it`);
        return b;
      }),
    ),
  );
  const after = w ? w.stale_after_s : 900;
  $("i-worlds").replaceChildren(...sortWorlds(rows, S.key, S.dir).map((x) => worldRow(x, now, after)));
}

function worldRow(x, now, after) {
  const li = el("li", "mk-wrow" + (x.shown ? " shown" : ""));
  const stale = isStale(x.price, x.observed_ms, now, after);
  const name = el("span", "w-name");
  const top = el("span", "", x.name);
  const tags = [x.yours ? "yours" : null, x.shown ? "shown" : null].filter(Boolean);
  if (tags.length) top.append(el("span", "w-tag", ` · ${tags.join(" · ")}`));
  name.append(top, el("span", "note w-where", [x.region, x.faction].filter(Boolean).join(" · ")));
  const seen = agoText(x.observed_ms, now, true);
  const seenCell = el("span", "w-seen" + (stale ? " stale" : seen ? "" : " none"), seen || "–");
  if (stale) seenCell.append(el("span", "mk-stale-mark", "!"));
  li.append(
    name,
    el("span", "w-region", x.region || "–"),
    el("span", "w-side", x.faction || "–"),
    el("span", "w-ask" + (x.price == null ? " none" : ""), x.price == null ? "no data" : kinaText(x.price)),
    el("span", "w-count" + (x.listings == null ? " none" : ""), x.listings == null ? "–" : countText(x.listings)),
    seenCell,
  );
  li.title = [
    `${x.name}${x.region ? ` · ${x.region}` : ""}${x.faction ? ` · ${x.faction}` : ""}`,
    x.price == null ? (x.status === "awaiting_prices" ? "no data: A2-Tracker hasn't priced it here yet" : "no data: no ask seen") : `lowest ask ${kinaText(x.price)} Kina · ${x.listings == null ? "listings: no data" : plural(x.listings, "listing")}`,
    x.last_price != null ? `the ask before: ${kinaText(x.last_price)} Kina` : "",
    x.observed_ms ? `seen ${new Date(x.observed_ms).toLocaleString()}${stale ? " · stale" : ""}` : "",
    x.market_kind === "kina-chests" ? "Kina chests: a market of their own" : "",
  ]
    .filter(Boolean)
    .join("\n");
  return li;
}

// ---- an item's history

const dateAndTime = (ms) => `${new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} ${timeOfDay(ms)}`;

function drawHistory() {
  const it = P.item;
  if (!it) return;
  const now = Date.now();
  for (const b of document.querySelectorAll("#i-days [data-days]")) b.setAttribute("aria-selected", String(Number(b.dataset.days) === it.days));
  const h = it.history && it.history.days === it.days ? it.history : null;
  const said = $("i-hist-said");
  said.className = "note mk-said";
  said.hidden = false;
  const e = it.historyError;
  if (it.askingHistory) said.textContent = it.retried ? "A2-Tracker's price history was busy: asking once more…" : "asking A2-Tracker for the history…";
  else if (it.askingWorlds && !h) said.textContent = "asked after every world's asks";
  else if (e) {
    said.classList.add(h ? "warn" : "bad");
    let more = "";
    if (e.kind === "history_busy") more = it.retryAt ? `asking once more at ${timeOfDay(it.retryAt)}` : it.retried ? "still busy: try again in a while" : "";
    refusalLine(said, e, more);
    if (!it.retry && canRetry(e)) said.append(" ", button("mk-link", "[try again]", "Ask A2-Tracker for this history again", () => askHistory(it, true)));
  } else if (h && h.warning) {
    said.classList.add("warn");
    const more = [`this is the history as read ${agoText(h.fetched_ms, now)}`, it.retryAt ? `asking once more at ${timeOfDay(it.retryAt)}` : ""].filter(Boolean).join(" · ");
    refusalLine(said, refusal(h.warning), more);
  } else if (h) {
    const notes = [`${h.days === 1 ? "the last day" : `the last ${h.days} days`} on ${h.world_name || `world ${h.world}`}`, `read ${agoText(h.fetched_ms, now)}${h.cached ? " (kept from before)" : ""}`];
    if (h.truncated) notes.push("A2-Tracker sent part of it only");
    said.textContent = notes.join(" · ");
  } else said.textContent = "";
  $("i-hist").classList.toggle("asking", it.askingHistory);
  if (!h) {
    $("i-hist").hidden = true;
    $("i-chart-note").textContent = "";
    return;
  }
  $("i-hist").hidden = false;
  drawPeriod(h);
  drawChart(h);
}

// The period's lowest, highest, first and last ask, with when and how many were listed: the
// figures don't hang on the chart.
const dayAndClock = (ms) => `${new Date(ms).toLocaleDateString([], { day: "numeric", month: "short" })} ${timeOfDay(ms)}`;
function drawPeriod(h) {
  $("i-period").replaceChildren(
    ...[["lowest", h.lowest], ["highest", h.highest], ["first", h.first], ["last", h.last]].map(([label, a]) => {
      const tr = el("tr", "");
      tr.append(el("th", "", `${label} ask`));
      if (!a || a.price == null) {
        const none = el("td", "none", "no data");
        none.colSpan = 3;
        tr.append(none);
        return tr;
      }
      tr.append(el("td", "p-ask", kinaText(a.price)), el("td", "note p-when", a.at_ms != null ? dayAndClock(a.at_ms) : "–"), el("td", "note p-count", a.listings != null ? `${countText(a.listings)} listed` : "–"));
      if (a.at_ms != null) tr.title = `${dateAndTime(a.at_ms)}${a.listings != null ? ` · ${plural(a.listings, "listing")}` : ""}`;
      return tr;
    }),
  );
}

// The chart: one y axis of Kina, time along the bottom in local time. A2-Tracker sends the
// older part of a history as hourly rows and its latest asks one by one (its hours stop
// where those begin), so both are drawn: each hour's average lowest ask as a line, its
// lowest to highest as a band behind; the asks in no hour's row as steps. A gap (no ask)
// stays a gap. Drawn once per answer (and again if the window's width changes), nothing
// moving; what's under the pointer (or picked with the arrow keys) is read out under it.
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, cls, attrs) {
  const e = document.createElementNS(SVG, tag);
  if (cls) e.setAttribute("class", cls);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v));
  return e;
}
const round = (n) => Math.round(n * 10) / 10;
let chartWidth = 0;

function drawChart(h) {
  const box = $("i-chart");
  const W = Math.max(220, Math.floor(box.clientWidth || 320));
  chartWidth = W;
  const H = 150;
  const pad = { l: 44, r: 10, t: 8, b: 20 };
  const HOUR = 3_600_000;
  const runs = hourRuns(h.hours);
  const hourly = runs.flat();
  const rolled = new Set(hourly.map((m) => m.start));
  const steps = stepRuns((h.points || []).filter((p) => p && typeof p.at_ms === "number" && !rolled.has(Math.floor(p.at_ms / HOUR) * HOUR)));
  const marks = [...hourly.map((m) => ({ ...m, hour: true, listings: listingsIn(h.points, m.start, m.end) })), ...steps.flat()].sort((a, b) => a.at - b.at);
  if (!marks.length) {
    box.replaceChildren(el("p", "note", h.available === false ? `no history for this item on this world${h.availability ? ` (${h.availability})` : ""}` : "no asks seen in this time"));
    $("i-read").textContent = "";
    $("i-chart-note").textContent = "";
    return;
  }
  const lows = marks.map((m) => (m.hour ? m.lowest : m.price));
  const highs = marks.map((m) => (m.hour ? m.highest : m.price));
  const yAxis = niceTicks(Math.min(...lows), Math.max(...highs), 4);
  const first = Math.min(...marks.map((m) => (m.hour ? m.start : m.at)));
  const last = Math.max(...marks.map((m) => (m.hour ? m.end : Math.max(m.until, m.at))));
  const what = hourly.length ? (steps.length ? "an hour or an ask" : "an hour") : "an ask";
  const from = Math.min(h.since_ms != null ? h.since_ms : first, first);
  const to = Math.max(h.until_ms != null ? h.until_ms : last, last, from + 3_600_000);
  const x = scaleLinear(from, to, pad.l, W - pad.r);
  const y = scaleLinear(yAxis.min, yAxis.max, H - pad.b, pad.t);
  const chart = svg("svg", "", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", tabindex: 0, "aria-label": `${hourly.length ? (steps.length ? "Hourly, then seen," : "Hourly") : "Seen"} lowest asks from ${dateAndTime(from)} to ${dateAndTime(to)}: point at it, or use the arrow keys, to read it` });
  // The grid and its labels.
  for (const v of yAxis.ticks) {
    chart.append(svg("line", "ch-grid", { x1: pad.l, x2: W - pad.r, y1: round(y(v)), y2: round(y(v)) }));
    const t = svg("text", "ch-label", { x: pad.l - 5, y: round(y(v)) + 3.5, "text-anchor": "end" });
    t.textContent = shortKina(v);
    chart.append(t);
  }
  const ticks = timeTicks(from, to, Math.max(2, Math.floor((W - pad.l - pad.r) / 70)));
  for (const tk of ticks) {
    chart.append(svg("line", "ch-grid", { x1: round(x(tk.at)), x2: round(x(tk.at)), y1: pad.t, y2: H - pad.b }));
    const t = svg("text", "ch-label", { x: round(x(tk.at)), y: H - 6, "text-anchor": "middle" });
    t.textContent = tk.label;
    chart.append(t);
  }
  // The series: the hours, then the asks seen one by one.
  for (const run of runs) {
    if (run.length === 1) {
      const m = run[0];
      chart.append(svg("rect", "ch-band", { x: round(x(m.start)), y: round(y(m.highest)), width: Math.max(1, round(x(m.end) - x(m.start))), height: Math.max(1, round(y(m.lowest) - y(m.highest))) }));
      chart.append(svg("line", "ch-line", { x1: round(x(m.start)), x2: round(x(m.end)), y1: round(y(m.average)), y2: round(y(m.average)) }));
      continue;
    }
    const top = run.map((m) => `${round(x(m.at))},${round(y(m.highest))}`);
    const bottom = run.map((m) => `${round(x(m.at))},${round(y(m.lowest))}`).reverse();
    chart.append(svg("path", "ch-band", { d: `M${top.join("L")}L${bottom.join("L")}Z` }));
    chart.append(svg("path", "ch-line", { d: `M${run.map((m) => `${round(x(m.at))},${round(y(m.average))}`).join("L")}` }));
  }
  for (const run of steps) {
    let d = "";
    run.forEach((m, i) => {
      d += `${i ? "V" : "M" + round(x(m.at)) + ","}${round(y(m.price))}H${round(x(Math.max(m.until, m.at)))}`;
    });
    chart.append(svg("path", "ch-line", { d }));
    // An ask with no sighting after it (the latest, or one alone) is a dot, not lost as a step of no width.
    const end = run[run.length - 1];
    if (end.until === end.at) chart.append(svg("circle", "ch-dot", { cx: round(x(end.at)), cy: round(y(end.price)), r: 2.5 }));
  }
  // What's under the pointer: a rule and a mark, and its figures read out below.
  const rule = svg("line", "ch-rule", { y1: pad.t, y2: H - pad.b, visibility: "hidden" });
  const dot = svg("circle", "ch-mark", { r: 4, visibility: "hidden" });
  const hit = svg("rect", "ch-hit", { x: pad.l, y: 0, width: W - pad.l - pad.r, height: H });
  chart.append(rule, dot, hit);
  let at = -1;
  const read = (i) => {
    at = Math.max(0, Math.min(marks.length - 1, i));
    const m = marks[at];
    const v = m.hour ? m.average : m.price;
    for (const [k, val] of [["x1", round(x(m.at))], ["x2", round(x(m.at))]]) rule.setAttribute(k, val);
    dot.setAttribute("cx", round(x(m.at)));
    dot.setAttribute("cy", round(y(v)));
    rule.setAttribute("visibility", "visible");
    dot.setAttribute("visibility", "visible");
    $("i-read").textContent = m.hour
      ? `${dateAndTime(m.start)}–${timeOfDay(m.end)} · lowest ${kinaText(m.lowest)} · highest ${kinaText(m.highest)} · average ${kinaText(m.average)} · ${m.listings == null ? "listings: no data" : plural(m.listings, "listing")}`
      : `${dateAndTime(m.at)} · ask ${kinaText(m.price)} · ${m.listings == null ? "listings: no data" : plural(m.listings, "listing")}`;
  };
  const leave = () => {
    rule.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    $("i-read").textContent = `point at the chart (or focus it and use ← →) to read ${what}`;
  };
  hit.addEventListener("pointermove", (e) => {
    const r = chart.getBoundingClientRect();
    const t = from + ((e.clientX - r.left) * (W / r.width) - pad.l) / (W - pad.l - pad.r) * (to - from);
    const m = nearestAt(marks, t);
    if (m) read(marks.indexOf(m));
  });
  hit.addEventListener("pointerleave", leave);
  chart.addEventListener("blur", leave);
  chart.addEventListener("focus", () => read(at < 0 ? marks.length - 1 : at));
  chart.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -marks.length, End: marks.length }[e.key];
    if (step == null) return;
    e.preventDefault();
    read((at < 0 ? marks.length - 1 : at) + step);
  });
  box.replaceChildren(chart);
  leave();
  const kind = h.market_kind === "kina-chests" ? " · Kina chests: a market of their own" : "";
  const notes = [];
  if (hourly.length) notes.push("the line: each hour's average lowest ask; the band: the hour's lowest to highest");
  if (steps.length) notes.push(hourly.length ? "the steps: its latest asks, as A2-Tracker saw each, held until it next looked" : "each step: the lowest ask as A2-Tracker saw it, held until it next looked");
  $("i-chart-note").textContent = `${notes.join("; ")}; a gap: no ask seen then · in your local time${kind}`;
}

// The chart is drawn again only when the window's width changes it (not on every frame).
let chartTimer = null;
new ResizeObserver(() => {
  clearTimeout(chartTimer);
  chartTimer = setTimeout(() => {
    const it = P.item;
    const h = it && it.history && it.history.days === it.days ? it.history : null;
    if (h && P.view === "item" && Math.abs($("i-chart").clientWidth - chartWidth) > 4) drawChart(h);
  }, 150);
}).observe($("i-chart"));

// ---- whose prices, and their page

function drawCredit() {
  const delay = (P.list && P.list.delay_s) || (setup && setup.prices && setup.prices.delay_s) || 300;
  const s = site();
  const elsewhere = s.id !== MARKET_SITES[0].id ? ` · items open on ${s.name}; the prices are A2-Tracker's` : "";
  $("credit-said").textContent = `prices: A2-Tracker's public view · lowest asks, not sales · ${Math.round(delay / 60)} min behind${elsewhere}`;
  const item = P.view === "item" && P.item ? P.item.item : null;
  const url = item != null ? a2tItemLink(item) : P.list && !P.asking && P.list.link ? P.list.link : a2tListLink(P.ask);
  const b = $("credit-link");
  b.textContent = item != null ? "[this item on A2-Tracker ↗]" : "[A2-Tracker ↗]";
  b.title = `Opens ${url} in your browser: A2-Tracker's own page for what's shown`;
  b.onclick = () => openLink({ url, host: "a2-tracker.com" });
}

function drawPrices() {
  const world = shownWorld();
  drawWorld();
  drawFilters();
  const item = P.view === "item" && P.item && world != null;
  $("market-tab").classList.toggle("item-view", !!item);
  $("p-list").hidden = item;
  $("p-item").hidden = !item;
  if (item) drawItem();
  else drawPriceList();
  drawCredit();
}

// ---------------------------------------------------------------- [my trades]

const KIND_SAID = { listed: "listed", sold: "sold", collected: "collected", bought: "bought" };
const UNKNOWN_KINA = "The meter didn't know your Kina yet when this came (it learns it at login and at each zone change)";

// The character shown: as picked, else you, else the first.
function shownCharacter() {
  if (!trades || !trades.characters.length) return null;
  const key = (c) => (c.name == null ? "" : c.name);
  return trades.characters.find((c) => key(c) === character) || trades.characters.find((c) => c.name === trades.you) || trades.characters[0];
}

function kinaCell(r) {
  if (r.kind === "sold") {
    const s = el("span", "mk-kina note", "no price sent");
    s.title = "The game sends no price with a sale: its Kina comes when you collect it";
    return s;
  }
  if (r.kina == null) {
    const s = el("span", "mk-kina note", "Kina unknown");
    s.title = UNKNOWN_KINA;
    return s;
  }
  const said = { listed: `fee ${kina(r.kina)}`, collected: `+${kina(r.kina)}`, bought: `−${kina(r.kina)}` }[r.kind];
  const s = el("span", `mk-kina ${r.kind}`, said);
  s.title = { listed: "The listing fee the broker took", collected: "The Kina that came in for a sale: what the broker paid out (about 10% less than the price, judging by the sales seen so far)", bought: "What you paid" }[r.kind];
  return s;
}

function detail(r) {
  if (r.kind === "listed") {
    return r.sold_ms ? `sold ${when(r.sold_ms)}` : "not sold yet, as far as the meter saw";
  }
  if (r.kind === "sold") {
    if (r.listed_ms == null) return "listed before the meter saw it";
    const fee = r.listed_fee != null ? ` · fee ${kina(r.listed_fee)}` : "";
    return `listed ${when(r.listed_ms)}${fee}${r.listed_on ? ` · on ${r.listed_on}` : ""}`;
  }
  if (r.kind === "collected") {
    if (!r.fits) return "the game doesn't say which sale this is for";
    const f = r.fits;
    return `probably for ${f.name || (f.item != null ? `item ${f.item}` : "a listing")}${f.count != null ? ` ×${whole(f.count)}` : ""}, listed ${when(f.listed_ms)} · a guess`;
  }
  return "";
}

function logRow(r) {
  const li = el("li", `mk-entry ${r.kind}`);
  const time = el("span", "mk-time note", when(r.at_ms));
  time.title = new Date(r.at_ms).toLocaleString();
  li.append(time, el("span", `mk-kind ${r.kind}`, KIND_SAID[r.kind]));
  const what = el("div", "mk-what");
  const line = el("div", "mk-line");
  if (r.kind === "collected") line.append(el("span", "mk-name", "Kina from a sale"));
  else {
    line.append(itemIcon(r.item, r.name, r.grade), nameEl("mk-name", r.item, r.name, r.grade));
    if (r.count != null) line.append(el("span", "mk-count", ` ×${whole(r.count)}`));
  }
  what.append(line);
  const d = detail(r);
  if (d) {
    const sub = el("div", "note mk-sub" + (r.fits ? " guess" : ""), d);
    if (r.fits) sub.title = "A guess: no message links a collection to its sale. Every sold listing's fee seen so far was 2% of a price and its collection 90% of it; this collection's Kina fits the fee of one sold listing only, and no sale the meter couldn't check (its fee not seen) came before it: that's all it rests on.";
    what.append(sub);
  }
  li.append(what, kinaCell(r));
  li.title = `ID ${r.id}`;
  return li;
}

function totalCell(label, main, extra, title) {
  const c = el("div", "mk-total");
  c.append(el("span", "note", label), el("span", "mk-total-main", main));
  if (extra) c.append(el("span", "note mk-total-extra", extra));
  if (title) c.title = title;
  return c;
}

function drawTotals(t) {
  const unknown = (n) => (n ? `${whole(n)} with Kina unknown` : "");
  $("totals").replaceChildren(
    totalCell("listed", whole(t.listed), !t.listed ? "" : t.feesUnknown >= t.listed ? "fees unknown" : `fees ${kina(t.fees)}${t.feesUnknown ? ` + ${t.feesUnknown} unknown` : ""}`, "Listings made, and the fees the broker took for them"),
    totalCell("sold", whole(t.sold), "", "Your listings that sold (the game sends no price with a sale)"),
    totalCell("collected", kinaSum(t.proceeds, t.collected, t.proceedsUnknown), [plural(t.collected, "time"), unknown(t.proceedsUnknown)].filter(Boolean).join(" · "), "The Kina that came in from sales: what the broker paid out"),
    totalCell("bought", kinaSum(t.spent, t.bought, t.spentUnknown), [plural(t.bought, "purchase"), unknown(t.spentUnknown)].filter(Boolean).join(" · "), "What you paid for what you bought"),
  );
}

function itemRow(i) {
  const li = el("li", "mk-item");
  li.append(itemIcon(i.item, i.name, i.grade));
  const what = el("div", "mk-what");
  what.append(nameEl("mk-name", i.item, i.name, i.grade));
  const parts = [];
  const b = i.bought;
  if (b.times) {
    let s = `bought ${whole(b.count)} in ${plural(b.times, "purchase")}`;
    if (b.kina) s += ` for ${kina(b.kina)}`;
    if (b.kinaUnknown) s += ` (${b.kinaUnknown} with the price unknown)`;
    if (b.average != null) s += ` · ${kina(b.average)} each on average`;
    parts.push(s);
  }
  const l = i.listed;
  if (l.times) parts.push(`listed ${whole(l.count)} in ${plural(l.times, "listing")}${l.fees ? ` (fees ${kina(l.fees)}${l.feesUnknown ? ` + ${l.feesUnknown} unknown` : ""})` : ""}`);
  if (i.sold.times) parts.push(`sold ${whole(i.sold.count)} in ${plural(i.sold.times, "sale")}`);
  what.append(el("div", "note mk-sub", parts.join(" · ")));
  li.append(what);
  return li;
}

function drawTrades() {
  const c = shownCharacter();
  const chars = trades ? trades.characters : [];
  $("characters").replaceChildren(
    ...chars.map((x) => {
      const label = x.name == null ? "[not known whose]" : `[${x.name}]`;
      const b = button("", label, x.name == null ? "Trades of this run that came before the meter knew it was you: they go to you once this login shows who you are (at a zone change), else they're shown until the app closes and never saved" : x.name === trades.you ? "playing now" : "", () => {
        character = x.name == null ? "" : x.name;
        store("market-character", character);
        disarmClear();
        drawTrades();
      });
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(c === x));
      return b;
    }),
  );
  $("characters").hidden = chars.length < 2;
  for (const b of document.querySelectorAll("#span [data-span]")) b.setAttribute("aria-selected", String(Number(b.dataset.span) === span));
  const from = span ? Date.now() - span * DAY_MS : 0;
  const rows = c ? c.rows.filter((r) => r.at_ms >= from) : [];
  const t = tradeSums(rows, 0);
  const empty = !c || !c.rows.length;
  $("totals").hidden = empty;
  $("log-box").hidden = empty || !rows.length;
  $("span").hidden = empty;
  $("clear").hidden = empty;
  drawTotals(t);
  $("items").replaceChildren(...t.items.map(itemRow));
  $("per-item").hidden = !t.items.length;
  $("log").replaceChildren(...rows.map(logRow));
  $("log-count").textContent = rows.length ? `· ${whole(rows.length)}` : "";
  $("log-count").title = trades ? `The newest ${whole(trades.kept)} are kept per character` : "";
  $("trades-empty").hidden = !empty && rows.length > 0;
  $("trades-empty").textContent = empty
    ? "your trades show here as you use the trade broker with the meter open: what you list (and its fee), what sells, the Kina you collect, and what you buy (and what it cost) · they're kept per character, on this PC only"
    : "nothing in this time: pick a longer one";
}

// Asked while the window is up on [my trades] (the app answers nothing when nothing changed).
async function loadTrades() {
  if (!up || document.hidden || tab !== "trades") return;
  const answer = await invoke("market_trades", { rev: trades ? trades.rev : null, you: trades ? trades.you : null }).catch(() => null);
  if (!answer) return;
  trades = answer;
  if (tab === "trades") drawTrades();
}

// Forgetting a character's trades: asks once more, for the character shown then. A click
// on another's log asks again for that one; picking another, a time or a tab disarms it.
let clearAsked = null;
const CLEAR_TITLE = "Forget this character's trades (asks once more)";
function clearButton(asking) {
  $("clear").textContent = asking ? "[clear: sure?]" : "[clear this log]";
  $("clear").classList.toggle("danger", asking);
  if (!asking) $("clear").title = CLEAR_TITLE;
}
function disarmClear() {
  if (!clearAsked) return;
  clearTimeout(clearAsked.timer);
  clearAsked = null;
  clearButton(false);
}
$("clear").addEventListener("click", async () => {
  const c = shownCharacter();
  if (!c) return;
  if (!clearAsked || clearAsked.name !== c.name) {
    disarmClear();
    clearButton(true);
    $("clear").title = `Forgets ${plural(c.rows.length, "trade")} of ${c.name == null ? "this run's not known whose" : c.name}: they can't be brought back · click again to clear`;
    clearAsked = { name: c.name, timer: setTimeout(disarmClear, 6000) };
    return;
  }
  disarmClear();
  await invoke("clear_market_trades", { character: c.name }).catch(() => {});
  loadTrades();
});

for (const b of document.querySelectorAll("#span [data-span]")) {
  b.addEventListener("click", () => {
    span = Number(b.dataset.span);
    store("market-span", String(span));
    disarmClear();
    drawTrades();
  });
}

// ---------------------------------------------------------------- the window

function drawTab() {
  drawWhere();
  for (const b of document.querySelectorAll("#tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  $("market-tab").hidden = tab !== "market";
  $("trades-tab").hidden = tab !== "trades";
  if (tab === "trades") {
    drawTrades();
    loadTrades();
  } else drawMarket();
}
function showTab(t) {
  disarmClear();
  if (pricesOn()) clearTimeout(searchTimer);
  tab = t;
  store("market-tab", t);
  drawTab();
}
for (const b of document.querySelectorAll("#tabs [data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));

// Esc on an item goes back to the list first (before the window closes, panel.js).
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape" || tab !== "market" || !pricesOn() || P.view !== "item") return;
    e.preventDefault();
    e.stopPropagation();
    backToList();
  },
  true,
);

// 1 and 2 pick the tabs, / finds an item (Ctrl+F too); Esc closes (panel.js).
document.addEventListener("keydown", (e) => {
  const typing = e.target && e.target.closest && e.target.closest("input, textarea, select");
  if ((e.key === "f" && e.ctrlKey && !e.altKey) || (e.key === "/" && !typing)) {
    e.preventDefault();
    if (tab !== "market") showTab("market");
    if (pricesOn() && P.view === "item") backToList();
    $("search").focus();
    $("search").select();
    return;
  }
  if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === "1") showTab("market");
  else if (e.key === "2") showTab("trades");
});

// Only what the app has: the settings and your server (no site is asked anything). The
// trades are read when the window is up; prices when you ask for them.
async function load() {
  const s = await invoke("market_setup").catch(() => null);
  if (!s) return;
  const wasOn = pricesOn();
  setup = s;
  up = s.showing;
  if (wasOn && !pricesOn()) forgetPrices();
  drawTab();
}

// Prices turned off: what was read goes (the app forgets it too).
function forgetPrices() {
  clearTimeout(searchTimer);
  clearTimeout(settleTimer);
  showList();
  P.list = null;
  P.listKey = null;
  P.asking = null;
  P.error = null;
  P.seq++;
}

tauri.event.listen("market-shown", () => {
  load();
  if (tab === "market") $("search").focus();
});
tauri.event.listen("market-source", (e) => {
  if (!setup || setup.source === e.payload) return;
  setup.source = e.payload;
  drawMarket();
});
// Prices turned on or off (settings → general), or the world picked changed.
tauri.event.listen("market-prices", () => load());
tauri.event.listen("market-world", () => load());
tauri.event.listen("market-trades", () => loadTrades());
// Closed (its button or Esc, panel.js): nothing more is asked till it's up again.
$("close").addEventListener("click", () => (up = false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") up = false;
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) up = false;
});
// Your server may have become known since the window was last up.
window.addEventListener("focus", () => load());
setInterval(loadTrades, POLL_MS);

load();
