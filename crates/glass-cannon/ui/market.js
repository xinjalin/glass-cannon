// The market page. Search: with prices on, A2-Tracker's prices for a world (its list,
// searched, sorted, filtered, 50 a page; an item's ask on every world and its history), else
// items from the app's own item data (materials, gear, the shop's), found by name or ID; each
// opened on the market site picked here, or its ID copied; the site's market for your
// server. Favourites: the items you starred (☆ by an item, kept in the settings by ID): with
// prices on, A2-Tracker's list of them all (one ask, by their IDs, when you open the tab, page,
// sort, pick a world or ↻), else the app's own data for them. World Market (prices on):
// A2-Tracker's World Market board for the world shown (one request: every item, with the
// world's ask, the World Market's and its pool's, and the World Market's terms as given),
// sorted, filtered, searched and paged in the page, with an estimate of the profit either
// way (marketdata.js boardEstimate, the fees the answer's). Drops (prices on): A2-Tracker's
// market drops feed, on every world or the world shown, the newest first. Kina (prices on):
// the three Kina chests on the world shown, by what a million Kina costs in each (one list,
// by their IDs). World Market, Drops and Kina ask when the tab is opened with no answer
// under 5 minutes old, on ↻ and on another world (or, Drops, another pick). My trades:
// your own trades at the trade broker, as the game sent them to the meter (market.rs), per
// character, the newest first, with sums for the time shown.
//
// Whose prices they are is picked under "Prices from" (see "whose prices are shown", below):
// A2-Tracker's, or "Your prices", which asks nobody (what you paid, asked or typed in, an item's
// own part of its page whichever is picked), or none. What's said here of A2-Tracker holds for
// it alone; the page goes by what the source picked can give, and says so for what it can't. With
// no source to ask an item opens all the same, with what's known of it here.
//
// The sites, their addresses, the region rule and the prices' figures are marketdata.js's.
// Every site address is made from an item's ID and English name and a server's number,
// shown (its site) before you click, and opened by the app in your own browser. No image
// comes from a site (an item's icon is the app's own, when it has one).
//
// A2-Tracker is asked (by the app, a2tracker.rs: one request at a time, answers kept 5
// minutes) only when you do something here with prices on: a search (Enter, Search, or a
// suggestion taken: typing asks nothing, and the names suggested are from what the app has), a
// page, a sort, a filter, a world, current asks or the whole catalogue, an item
// opened (its every-world asks, then its history, one after the other), a history's
// days, Favourites opened, World Market, Drops or Kina opened (with no answer for it
// under 5 minutes old). A star asks nothing (taking one off in Favourites takes its row away
// from what's shown), nor does a price alert (set, or checked: Favourites checks its alerts
// on the list it read, the widget on its own refresh), the listing calculator, a recent
// search shown (one picked is a search, as typed), sorting, filtering, searching or paging
// World Market's board, switching tabs back and forth, or zooming the history's chart.
// Nothing when the page loads, while
// the window is hidden, or on a timer, but for one thing: a busy history is asked once more
// after 30 to 60 s, while it's still open and the window up. Going back from an item shows
// the list as it was, unasked. (Let go by the launcher and made again, the page is back on its
// search: what the app still has from the last 5 minutes is shown, else a button asks.)
//
// Item and character names, and everything a source sends, are set with textContent,
// never innerHTML.

let setup = null;
// In the order of their keys, 1 to 6.
const TABS = ["market", "favourites", "worldmarket", "drops", "kina", "trades"];
let tab = TABS.includes(stored("market-tab")) ? stored("market-tab") : "market";
const favs = () => tab === "favourites";
const wmTab = () => tab === "worldmarket";
const kinaTab = () => tab === "kina";
const dropsTab = () => tab === "drops";
// The tabs that open an item (each its own view of one, P: see LIST_PARTS): Search's and
// Favourites' lists are P's too; World Market's board and Drops' feed are their own
// (B, D), all in the page.
const LIST_TABS = ["market", "favourites", "worldmarket", "drops"];
const ownTab = () => tab === "worldmarket" || tab === "drops";
let found = [];
let foundFor = "";
// The search in flight: a later one makes an earlier one's answer stale.
let asked = 0;
let trades = null;
// The window is up. Its page loads with the app, hidden (where document.hidden can still be
// false): the trades are asked for only while it's up, never before; and so are prices.
let up = false;
// A page of the launcher (inshell.js), not a window of its own.
const inLauncher = document.documentElement.classList.contains("in-shell");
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
// A button that's only a sign: `label` is what it's read as (its title says more).
const signButton = (className, sign, label, title, click) => {
  const b = button(`${className} gk-btn square row quiet`.trim(), "", title, click);
  b.append(GCKit.icon(sign, "small"));
  b.setAttribute("aria-label", label);
  return b;
};
// A button with a sign before its word.
const wordButton = (className, sign, text, title, click) => {
  const b = button(`gk-btn ${className}`, "", title, click);
  b.replaceChildren(GCKit.icon(sign, "small"), text);
  return b;
};
// A word as a line begins (never for a name: those keep their own letters).
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const site = () => marketSite(setup && setup.source);
const server = () => (setup ? setup.your_server : null);

// ---- whose prices are shown
//
// The source picked under "Prices from" (kept in the settings; it changes only when the player
// picks another), as the app tells it: its name, whether it's asked online, its credit line and
// what it can give. The page never goes by a source's name but by that; A2-Tracker's own page
// addresses alone are used only while it's the source. Three ways the page can be:
//   asks   pricesOn(): the switch is on and an online source is picked. Only then is one asked.
//   yours  yoursOn(): the switch is on and "Your prices" is picked. Nobody is asked.
//   off    the switch is off. Nobody is asked, whatever is picked.
// An app that tells no sources: A2-Tracker's prices, as they were.
const A2T = { id: "a2-tracker", name: "A2-Tracker", host: "a2-tracker.com", online: true, credit: "A2-Tracker's public view. Lowest asks, not sales", can: {} };
const toldSources = () => !!setup && Array.isArray(setup.price_sources) && typeof setup.price_source === "string" && typeof setup.prices_on === "boolean";
const priceSources = () => (toldSources() ? setup.price_sources : []);
// (One that isn't among them is never taken for one that's asked.)
const priceSource = () => (toldSources() ? priceSources().find((s) => s.id === setup.price_source) || priceSources().find((s) => !s.online) : null) || A2T;
const isA2T = () => priceSource().id === A2T.id;
const whose = () => priceSource().name;
// Whom prices would be asked of, where the source picked asks nobody.
const askedOf = () => (priceSource().online ? whose() : "a price site");
const can = (part) => priceSource().can[part] !== false;
const switchOn = () => !!setup && (toldSources() ? setup.prices_on : pricesOn());
const yoursOn = () => switchOn() && !priceSource().online;
// A list of the source's to show: else Search and Favourites are the app's own items.
const listOn = () => pricesOn() && can("list");

// Every ask for prices goes by here: an answer that isn't the source's shown (another was picked
// while it was on its way) is never taken for its.
const askPrices = (cmd, args) =>
  invoke(cmd, args).then((a) => (a && a.price_source && a.price_source !== priceSource().id ? Promise.reject({ kind: "superseded", message: "The price source was changed meanwhile" }) : a));

// "Sat 19:12" this week, "12 Oct 19:12" before.
function when(ms) {
  if (Date.now() - ms < 6 * DAY_MS) return dayAndTime(ms);
  const d = new Date(ms);
  return `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${timeOfDay(ms)}`;
}

// Nothing to show: what that means (`words`: a text, or a node), and what can be done about it
// (`moves`: buttons, the first of them the page's main one). None of it: nothing's said.
function sayEmpty(id, head, words, moves) {
  const kids = [];
  if (head) kids.push(el("b", "", head));
  if (words) kids.push(typeof words === "string" ? el("p", "", words) : words);
  if (moves && moves.length) {
    const row = el("div", "gk-chips mk-moves");
    row.append(...moves);
    kids.push(row);
  }
  $(id).replaceChildren(...kids);
  $(id).hidden = !kids.length;
}
const mainMove = (text, title, click) => button("gk-btn primary", text, title, click);
const move = (text, title, click) => button("gk-btn", text, title, click);
// The line over a list: what it is, more of it, and when it was read (at the end).
function sayStatus(id, lead, note, read) {
  const parts = [];
  if (lead) parts.push(el("b", "", lead));
  if (note) parts.push(" ", el("span", "gk-note", note));
  if (read) parts.push(" ", el("span", "gk-note mk-read-at", read));
  $(id).replaceChildren(...parts);
}
const readSaid = (a, now) => `Read ${agoText(a.fetched_ms, now)}${a.cached ? " (kept from before)" : ""}`;
const askingSaid = () => `Asking ${whose()}…`;
// What a filter's button says: how many are on.
function sayFilters(id, n) {
  const kids = [GCKit.icon("filter"), "Filters"];
  if (n) kids.push(" ", el("span", "gk-count", String(n)));
  $(id).replaceChildren(...kids);
}
// A column's head: a click sorts by it. `cls` says which column (its cells are hidden and shown
// with it); the arrow is drawn from aria-sort.
function columnHead(cls, label, key, on, dir, said, title, click) {
  const h = el("span", cls);
  const b = button("mk-col", label, title, click);
  b.dataset.focus = key;
  b.setAttribute("aria-label", `${said}${on ? `, sorted ${dir === "asc" ? "up" : "down"}` : ""}: sort by it`);
  if (on) h.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
  h.append(b);
  return h;
}

// ---------------------------------------------------------------- icons

// Each item's icon, asked of the app once (gear's, the shop's, else a material's; a few
// newer items have none): its first letter until it comes, or when there's none.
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
    const blank = el("span", "icon gk-face blank" + g, name ? name[0] : "?");
    if (item != null) {
      blank.dataset.icon = String(item);
      blank.dataset.name = name || "";
      if (grade) blank.dataset.grade = grade;
    }
    return blank;
  }
  const img = el("img", "icon gk-face" + g);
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

// ---------------------------------------------------------------- favourites

// The items starred, as the app keeps them (by ID, in the order added): a star asks nothing
// of anyone; Favourites asks A2-Tracker for them when it's opened (or paged, sorted, ↻).
const favourites = () => (setup && Array.isArray(setup.favourites) ? setup.favourites : []);
const favouritesMost = () => (setup && setup.favourites_most) || 100;
const isFavourite = (item) => favourites().includes(item);

// The star by an item: filled for a favourite; a click keeps it or lets it go.
function star(item, name) {
  const on = isFavourite(item);
  const what = name || `item ${item}`;
  const full = !on && favourites().length >= favouritesMost();
  const b = signButton("mk-star" + (on ? " on" : ""), on ? "star" : "star-empty", `favourite: ${what}`, on ? `${what} is a favourite: click to take it off` : full ? `Your favourites are full (${favouritesMost()}, the most kept): take one off to keep ${what}` : `Keep ${what} on the Favourites tab`, () => setFavourite(item, !on));
  b.setAttribute("aria-pressed", String(on));
  b.dataset.star = String(item);
  b.dataset.name = what;
  b.dataset.focus = `star:${item}`;
  return b;
}

// ---------------------------------------------------------------- pins

// The items pinned to the overlay's market pins widget (📌, by ID, in the order pinned):
// a pin asks nothing of anyone; only the widget's own ↻ asks A2-Tracker for them.
const pins = () => (setup && Array.isArray(setup.pins) ? setup.pins : []);
const pinsMost = () => (setup && setup.pins_most) || 20;
const isPinned = (item) => pins().includes(item);

// The pin beside an item's star: pressed for a pinned item; a click pins it or takes it off.
function pinButton(item, name) {
  const on = isPinned(item);
  const what = name || `item ${item}`;
  const full = !on && pins().length >= pinsMost();
  const b = signButton("mk-pin" + (on ? " on" : ""), "pin", `pin to the overlay: ${what}`, on ? `${what} is pinned to the overlay's market pins widget: click to take it off` : full ? `The widget's pins are full (${pinsMost()}, the most it takes): take one off to pin ${what}` : `Pin ${what} to the overlay's market pins widget (turn the widget on in Settings, Overlay)`, () => setPin(item, !on));
  b.setAttribute("aria-pressed", String(on));
  b.dataset.pin = String(item);
  b.dataset.name = what;
  b.dataset.focus = `pin:${item}`;
  return b;
}

async function setPin(item, on) {
  let list;
  try {
    list = await invoke("set_market_pin", { item, on });
  } catch (e) {
    say(String(e));
    return;
  }
  pinsChanged(list);
}

// The pins as the app has them now (a 📌 here, or the event): every pin follows, the focus
// kept on the one it was on. Asks nothing.
function pinsChanged(list) {
  if (!setup || !Array.isArray(list)) return;
  setup.pins = list;
  for (const b of document.querySelectorAll("[data-pin]")) {
    const again = pinButton(Number(b.dataset.pin), b.dataset.name);
    const had = document.activeElement === b;
    b.replaceWith(again);
    if (had) again.focus({ preventScroll: true });
  }
}

async function setFavourite(item, on) {
  let list;
  try {
    list = await invoke("set_market_favourite", { item, on });
  } catch (e) {
    say(String(e));
    return;
  }
  favouritesChanged(list);
}

// The favourites as the app has them now (a star here, or the event): every star follows; one
// taken off leaves Favourites's rows at once, nothing asked. One added shows there when its
// list is next asked for (the tab opened, ↻, a page, an order, a world).
function favouritesChanged(list) {
  if (!setup || !Array.isArray(list)) return;
  const gone = favourites().filter((i) => !list.includes(i));
  // The rows Favourites shows, in their order, before the change: a star with the focus
  // that goes with its row hands it to the next row's.
  const rowsShown = () => {
    if (!listOn()) return favouriteFinds().map((f) => f.item);
    const L = (favouriteList() || {}).list;
    return L ? [...L.items.map((r) => r.item), ...unlistedFavourites(L)] : [];
  };
  const before = favs() ? rowsShown() : [];
  const focused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.star ? Number(document.activeElement.dataset.star) : null;
  const shown = favouriteList();
  // The favourites' list as asked for these favourites (not another world's, nor one asked
  // before a star was added).
  const current = !!shown && !!shown.list && shown.listKey === priceListKey(listAsk(shown.ask), favourites());
  setup.favourites = list;
  if (gone.length) {
    if (shown && shown.list) {
      const L = shown.list;
      const n = L.items.length;
      L.items = L.items.filter((r) => !gone.includes(r.item));
      if (L.total != null) L.total = Math.max(0, L.total - (n - L.items.length));
      if (Array.isArray(L.ids)) L.ids = L.ids.filter((i) => !gone.includes(i));
      // On one page, what's left is what asking again would bring: still the list for
      // these favourites (picking the tab again asks nothing).
      if (current && Array.isArray(L.ids) && wholeFor(L, L.ids)) shown.listKey = priceListKey(listAsk(shown.ask), list);
    }
    if (favFinds) favFinds = favFinds.filter((f) => !gone.includes(f.item));
  }
  for (const b of document.querySelectorAll("[data-star]")) {
    const again = star(Number(b.dataset.star), b.dataset.name);
    const had = document.activeElement === b;
    b.replaceWith(again);
    if (had) again.focus({ preventScroll: true });
  }
  if (!favs()) return;
  drawMarket();
  if (focused == null || !gone.includes(focused) || P.view !== "list") return;
  const left = before.filter((i) => !gone.includes(i));
  const at = Math.min(before.indexOf(focused), left.length - 1);
  const to = at >= 0 ? document.querySelector(`[data-star="${left[at]}"]`) : null;
  (to || $("fav-tab")).focus({ preventScroll: true });
}

// ---------------------------------------------------------------- opening a page

// Opens a site's page in your browser (the app checks it's one of the sites'); a link
// that can't be made says why instead.
function openLink(link) {
  if (!link.url) return say(link.why);
  invoke("open_market_link", { url: link.url })
    .then(() => say(`Opened in your browser: ${link.host}`))
    .catch((e) => say(`Couldn't open it: ${e}`));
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
    say(`Copied ${f.name}'s ID: ${f.item}`);
  } catch (e) {
    say(`Couldn't copy: ${e}`);
  }
}

// An item's name to copy, beside its ID: the game's own market search takes a name, not an
// ID. The name as the app's item data has it, else A2-Tracker's; none known, the button
// can't be clicked. `short`: a row's.
function nameButton(item, name, short) {
  const known = typeof name === "string" && !!name.trim() && name !== `item ${item}`;
  const title = known ? `Copies “${name}” to paste in the game's own market search` : "Its name isn't known here: copy its ID instead";
  const b = short ? signButton("mk-name-copy", "copy", known ? `copy the name ${name}` : "no name to copy", title, () => copyName(name)) : wordButton("small quiet mk-name-copy", "copy", "Copy name", title, () => copyName(name));
  b.disabled = !known;
  b.dataset.focus = `name:${item}`;
  return b;
}
// An item's ID to copy, for a site's search. `short`: a row's.
function idButton(item, name, short) {
  const title = `Copies ${item} to paste in a site's search`;
  const click = () => copyId({ item, name: name || `item ${item}` });
  const b = short ? button("gk-btn row quiet mk-id-copy", "ID", title, click) : wordButton("small quiet mk-id-copy", "copy", "Copy ID", title, click);
  b.dataset.focus = `id:${item}`;
  if (short) b.setAttribute("aria-label", `copy ID ${item}`);
  return b;
}
async function copyName(name) {
  try {
    await navigator.clipboard.writeText(name);
    say(`Copied the name: ${name} (for the game's market search)`);
  } catch (e) {
    say(`Couldn't copy: ${e}`);
  }
}

// ---------------------------------------------------------------- Search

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
  $("opens-said").textContent = `Opens on ${s.name}`;
  keepFocus(() =>
    $("sites").replaceChildren(
      ...MARKET_SITES.map((x) => {
        const b = button("", x.name, `${SITE_TIPS[x.id] || x.name}. Opens ${siteHost(x)} in your browser${pricesOn() && x.id !== priceSource().id ? ` (the prices shown stay ${whose()}'s)` : ""}`, () => pickSite(x.id));
        b.append(" ", el("span", "gk-note", siteHost(x)));
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(x.id === s.id));
        b.dataset.focus = `site:${x.id}`;
        return b;
      }),
    ),
  );
}

// The list of sites under its button: open, or shut (`back`: the keys go back to the button).
function openSites(open, back) {
  if ($("opens-pop").hidden === !open) return;
  $("opens-pop").hidden = !open;
  $("opens").setAttribute("aria-expanded", String(open));
  if (back) $("opens").focus();
}
$("opens").addEventListener("click", () => openSites($("opens-pop").hidden));
// (Shut by a click anywhere else, as the keys go on past it, and as the page is left.)
$("opens-box").addEventListener("focusout", (e) => {
  if (e.relatedTarget && !e.relatedTarget.closest("#opens-box")) openSites(false);
});
document.addEventListener("pointerdown", (e) => {
  if (!$("opens-pop").hidden && !(e.target && e.target.closest && e.target.closest("#opens-box"))) openSites(false);
});

// Your server, as the market links take it: "Siel (Europe)", or null.
function yourServer() {
  const region = serverRegion(server());
  return setup && setup.server_name && region ? `${setup.server_name} (${region.name})` : null;
}

function drawWhere() {
  const yours = yourServer();
  $("where").textContent = yours ? `${inLauncher ? "" : "· "}${yours}` : "";
  $("where").title = yours ? "Your server, as the meter last saw it: the market links are for it" : "";
  $("where-box").hidden = !yours;
  // The list of worlds says it, while it's there and on yours: then it's only read out.
  $("where-box").classList.toggle("heard", tab !== "trades" && pricesOn() && shownWorld() === server());
}

function drawOpen() {
  const s = site();
  const m = marketLink(s, server());
  const region = serverRegion(server());
  const yours = yourServer();
  $("open-market").replaceChildren(GCKit.icon("out", "small"), "Open its market");
  $("open-market").disabled = !m.url;
  $("open-market").title = m.url ? `Opens ${m.url} in your browser` : m.why;
  $("open-host").textContent = m.url ? `${m.host}${m.forServer && yours ? `, ${yours}` : ""}` : "";
  // What the site can't do here, said plainly (and marked on the button that opens this).
  const items = itemLink(s, 1, "x", server());
  const notes = [];
  if (!m.url) notes.push(m.why);
  else if (!items.url) notes.push(`${items.why}. Its market opens${m.forServer ? ", on your server" : ""}`);
  if (s.regions && !region) {
    const covers = s.regions.map((c) => Object.values(REGIONS).find((r) => r.code === c).name).join(" and ");
    notes.push(`${s.name} covers ${covers} only (the meter hasn't seen your server yet)`);
  }
  $("site-note").textContent = notes.join(". ");
  $("site-note").hidden = !notes.length;
  $("opens-warn").hidden = !notes.length;
  $("opens").title = notes.length ? notes.join(". ") : "The market site items open on, in your browser";
}

// An item of the app's own data, as a row: one button that opens it here, then its link, its ID
// and its name to copy. `line`: what's yours of it (market_own_items), said with "Your prices"
// picked: the newest figure, in words that say which it is.
function resultRow(f, line) {
  const li = el("li", "mk-result gk-r");
  li.append(star(f.item, f.name), pinButton(f.item, f.name));
  const main = el("button", "mk-result-main gk-pick");
  main.type = "button";
  main.dataset.focus = `row:${f.item}`;
  main.append(itemIcon(f.item, f.name, f.grade));
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name gk-cut", f.item, f.name, f.grade));
  main.append(what);
  // What it is, cut short when there's no room; its ID (what tells same-named items apart)
  // never is.
  const kind = [f.kind, f.slot, f.level != null ? `level ${f.level}` : null].filter(Boolean).join(", ");
  const sub = el("span", "mk-sub-what gk-cut", cap(kind));
  sub.title = kind;
  main.append(sub);
  // (One with nothing of yours has its place left empty: the columns stay.)
  if (yoursOn()) {
    const fig = line ? newestOfYours(line) : null;
    const of = el("span", "mk-of-yours gk-num gk-cut", fig ? fig.text : "");
    if (fig) of.title = fig.all;
    main.append(of);
  }
  main.append(el("span", "mk-grade" + (f.grade ? ` grade-${f.grade.toLowerCase()}` : ""), f.grade || ""), el("span", "gk-num mk-id", `ID ${f.item}`));
  main.addEventListener("click", () => openItem(knownRow(f), false, null));
  li.append(main);
  const s = site();
  const link = itemLink(s, f.item, f.name, server());
  const go = wordButton("small quiet", "out", link.url ? "Open" : NO_PAGE[link.reason] || "No page", link.url ? `Opens ${link.url} in your browser` : link.why, () => openLink(link));
  go.disabled = !link.url;
  const acts = el("div", "mk-acts");
  acts.append(go, idButton(f.item, f.name, true), nameButton(f.item, f.name, true));
  li.append(acts);
  return li;
}
// Why an item can't be opened on the site picked, short.
const NO_PAGE = { region: "Not your region", "no-item": "No item page", needs: "Needs your server" };
// An item of the app's own data (or only its ID), as the item view takes it: no figures.
const knownRow = (f) => ({ item: f.item, name: f.name || null, app_name: f.name || null, grade: f.grade || null, grade_class: f.grade || null, category: cap(f.kind) || null, level: f.level != null ? f.level : null, known: !!f.name, link: isA2T() ? a2tItemLink(f.item) : null });

// ---- what's yours of an item, in a row
//
// The newest of the three kinds (what you paid, asked or typed in), never put together: at the
// same moment paid, then typed, then asked. It's never called a price of the market's.
const kinaRange = (r) => (r.lo === r.hi ? kinaText(r.lo) : `${kinaText(r.lo)} to ${kinaText(r.hi)}`);
// "2026-12-29" as "29 Dec" (another year's with its year), by the calendar, whatever the zone.
function dayText(day) {
  const [y, m, d] = String(day).split("-").map(Number);
  const at = new Date(y, m - 1, d);
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(y === new Date().getFullYear() ? {} : { year: "numeric" }) });
}
const paidText = (x) => (x.each == null ? `Paid ${kinaText(x.total)} in all` : `Paid ${x.each_exact ? "" : "about "}${kinaText(x.each)}${x.count > 1 ? " each" : ""}`);
const askedText = (x) => (x.each == null ? `Asked ${kinaRange(x.total)} in all` : `Asked ${kinaRange(x.each)}${x.count > 1 ? " each" : ""}`);
// (A Kina chest's price is in a currency of its own.)
const typedText = (x, chest) => `Typed ${kinaText(x.each)}${chest ? ", not Kina" : ""}`;
function newestOfYours(line) {
  const now = Date.now();
  const all = [
    line.paid && { at: line.paid.at_ms, text: `${paidText(line.paid)}, ${agoText(line.paid.at_ms, now)}` },
    line.typed && { at: line.typed.seen_ms, text: `${typedText(line.typed, chestRow(line))}, ${dayText(line.typed.day)}` },
    line.asked && { at: line.asked.at_ms, text: `${askedText(line.asked)}, ${agoText(line.asked.at_ms, now)}` },
  ].filter(Boolean);
  if (!all.length) return null;
  const newest = all.reduce((a, b) => (b.at > a.at ? b : a));
  return { text: newest.text, all: `Yours, not a market price. The newest of each:\n${all.map((x) => x.text).join("\n")}` };
}
// The lines of some items (or, for null, of every item with something of yours), asked of the app,
// which asks no one: { lines: item → its line, list, total }, or null.
async function ownLines(items) {
  const a = await invoke("market_own_items", { items }).catch(() => null);
  return a && Array.isArray(a.lines) ? { lines: new Map(a.lines.map((l) => [l.item, l])), list: a.lines, total: a.total } : null;
}

// Found, with "Your prices" picked: the line of each item found, and how many there are in all.
let foundLines = null;
function drawResults() {
  const q = $("search").value.trim();
  const mine = yoursOn();
  const lines = mine && foundLines ? foundLines.lines : null;
  keepFocus(() => $("results").replaceChildren(...found.map((f) => resultRow(f, lines ? lines.get(f.item) : null))));
  const short = !/^\d+$/.test(q) && q.length < 2;
  if (found.length) sayEmpty("results-empty");
  else if (mine && !q) {
    if (foundFor === searchKey()) sayEmpty("results-empty", "Nothing of yours yet", "What you buy and list at the trade broker with the meter open shows here, and any price you type in. Look an item up by its name or its ID, and open it to type one in.");
    else sayEmpty("results-empty");
  } else if (!q) sayEmpty("results-empty", "Look an item up", "Type its name (two letters or more) or its ID. It's looked up in the app's own item data. A row opens the item here; its Open button, on the site you pick.");
  else if (short) sayEmpty("results-empty", "Two letters or more", "Or an item's ID.");
  else if (foundFor === searchKey()) sayEmpty("results-empty", "Nothing found", `Nothing in the item data matches “${q}”.`);
  else sayEmpty("results-empty");
  const all = mine && !q && foundLines ? foundLines.total : null;
  $("found").textContent = !found.length ? "" : all == null ? plural(found.length, "item") : `${all > found.length ? `The newest ${whole(found.length)} of ${plural(all, "item")}` : plural(all, "item")} you have a price for`;
}

// Favourites with prices off: each favourite as the app's own item data has it (asked of
// the app, which asks no one), the newest first; one it doesn't have reads "item <id>".
let favFinds = null;
let favFindsFor = null;
const favouriteFinds = () => {
  const known = new Map((favFinds || []).map((f) => [f.item, f]));
  return [...favourites()].reverse().map((item) => known.get(item) || { item, name: null, grade: null, kind: null, level: null, slot: null });
};
const noFavourites = () => `Click the star by an item (in a row on Search, World Market or Drops, or on an item's own page) to keep it here. ${yoursOn() ? "Each shows the newest price of yours." : `With prices on, their asks come in one list from ${askedOf()} when you open this tab.`}`;
async function loadFavouriteFinds() {
  const key = favourites().join(",");
  if (!up || favFindsFor === key) return;
  favFindsFor = key;
  const answer = await invoke("market_favourite_items").catch(() => null);
  if (!Array.isArray(answer)) {
    favFindsFor = null;
    return;
  }
  favFinds = answer;
  if (!favs() || P.view !== "list") return;
  if (!listOn()) drawFavouriteFinds();
  // (With prices on: the names of the favourites A2-Tracker doesn't list.)
  else drawPrices();
}
// With "Your prices" picked, what's yours of each (asked of the app, once for these favourites, and
// again when something of yours changed).
let favLines = null;
let favLinesFor = null;
async function loadFavouriteLines() {
  const key = favourites().join(",");
  if (!up || !yoursOn() || favLinesFor === key) return;
  favLinesFor = key;
  const lines = favourites().length ? await ownLines(favourites()) : null;
  if (favLinesFor !== key) return;
  favLines = lines;
  if (favs() && yoursOn() && P.view === "list") drawFavouriteFinds();
}
function drawFavouriteFinds() {
  // Nothing drawn (so no icon asked for) before the window is first up.
  const ready = !!favFinds || up;
  const rows = ready ? favouriteFinds() : [];
  const lines = yoursOn() && favLines ? favLines.lines : null;
  keepFocus(() => $("results").replaceChildren(...rows.map((f) => resultRow(f, lines ? lines.get(f.item) : null))));
  if (rows.length || favourites().length) sayEmpty("results-empty");
  else sayEmpty("results-empty", "No favourites yet", noFavourites());
}

// Something of yours changed (a trade came, a price was typed in): what's shown of it is read
// again, now or as the page is shown again.
function yoursChanged() {
  foundFor = lookingFor = favLinesFor = null;
  if (!setup || document.hidden || !up) return;
  if (yoursOn() && P.view === "list" && ["market", "favourites"].includes(tab)) GCKit.redraw(drawMarket);
}

// Favourites: how many there are, and when there's no room for more.
function drawFavouriteNote() {
  const n = favourites().length;
  const most = favouritesMost();
  const note = $("fav-note");
  // (With none of them on an alert, how one is set.)
  const none = listOn() && !favourites().some((i) => alertOf(i));
  note.textContent = !favs() || !n ? "" : n >= most ? `${whole(n)} favourites, the most kept: take a star off to keep another` : yoursOn() ? `${plural(n, "favourite")}, the newest first, with what you last paid, asked or typed in` : !listOn() ? `${plural(n, "favourite")}, from the app's own item data, the newest first` : none ? "The flag in a row sets a price alert on it" : "";
  note.classList.toggle("full", n >= most);
  note.hidden = !note.textContent;
}

// With prices off, what the tabs that are prices alone say instead (nothing is asked).
const pricesOffSaid = (of) =>
  ({
    market: `Market prices are off, so nothing is asked of ${askedOf()}. The switch is in Settings, General, Market prices.`,
    worldmarket: `World Market is ${askedOf()}'s board for your world: your asks beside the World Market's and its pool's.`,
    drops: `Drops is ${askedOf()}'s market drops feed: asks that dropped, on every world or yours.`,
    kina: `Kina compares the Kina chests by ${askedOf()}'s asks for them.`,
  })[of];
const SO_OFF = "While they're off, nothing is asked. The switch is in Settings, General, Market prices.";
// What a tab that's prices alone needs of the source, and how it's said that a source hasn't it.
const TAB_PART = { worldmarket: "board", drops: "drops", kina: "chests" };
const HAS_NO = { board: "World Market board", drops: "drops feed", chests: "comparison of the Kina chests" };
// The part the tab shown needs that the source picked hasn't got; null when it has all it needs.
const tabLacks = () => (TAB_PART[tab] && !can(TAB_PART[tab]) ? TAB_PART[tab] : null);
// In the place of a tab that has nothing else: prices are off, or the source has no such part
// (with two ways on). Else a line over the app's own items: prices are off, or the source has no
// list. (The button to the settings only where the launcher has a way to them.)
function drawInstead() {
  const box = $("prices-off");
  const off = !!setup && !!setup.prices && !switchOn();
  const lacks = !off && !!setup ? tabLacks() : null;
  const alone = !!TAB_PART[tab];
  const noList = !off && !alone && pricesOn() && !can("list");
  box.hidden = !off && !lacks && !noList;
  if (box.hidden) return box.replaceChildren();
  box.className = `mk-prices-off ${alone ? "gk-empty" : "gk-said"}`;
  if (noList) return box.replaceChildren(el("span", "gk-state", "This source has no list of prices: open an item for its own."));
  if (lacks) {
    const s = site();
    const link = marketLink(s, server());
    const row = el("div", "gk-chips mk-moves");
    row.append(mainMove("Go to Search", "Find an item: it opens with what the app knows of it, and what's yours (1)", goToSearch));
    if (link.url) row.append(move(`Open ${s.name}'s market`, `Opens ${link.url} in your browser`, () => openLink(link)));
    return box.replaceChildren(el("b", "", `This source has no ${HAS_NO[lacks]}`), el("p", "", `${priceSource().online ? `${whose()} gives none.` : "“Your prices” is what you paid, asked or typed in yourself, and nobody is asked."} Which source the prices come from is picked at the top, under Prices from.`), row);
  }
  const way = typeof window.GCInShell === "object" && window.GCInShell && window.GCInShell.settings;
  const open = way ? [button(alone ? "gk-btn" : "gk-btn small", "Open settings", "Settings, General, where Market prices is", () => way("general"))] : [];
  if (alone) {
    // (With the picker at the top: that it's there too, and a way on without prices.)
    const told = toldSources();
    const row = el("div", "gk-chips mk-moves");
    row.append(...(told ? [mainMove("Go to Search", "Find an item: it opens with what the app knows of it, and what's yours (1)", goToSearch)] : []), ...open);
    return box.replaceChildren(el("b", "", "Market prices are off"), el("p", "", pricesOffSaid(tab)), el("p", "", told ? `${SO_OFF.slice(0, -1)}, or Prices from at the top.` : SO_OFF), ...(told ? [row] : open));
  }
  const end = el("span", "end");
  end.append(...open);
  box.replaceChildren(el("span", "gk-state", pricesOffSaid("market")), end);
}

// The page's own words that name whom it asks (its HTML's: titles, and two notes) are A2-Tracker's
// as written; for another source they take its name.
const NAMED = ["go", "p-again", "wm-again", "dr-again", "k-again"].map((id) => [$(id), "title"]);
NAMED.push([document.querySelector('#priced [data-priced="all"]'), "title"], [$("dr-honest"), "textContent"]);
const NAMED_SAID = NAMED.map(([n, key]) => n[key]);
const SOLD_NOTE = $("i-sold-note").textContent;
const IN_GAME = "The game's own listing window shows an item's last traded price and its 28-day lowest, highest and average.";
let namedFor = A2T.name;
function nameSource() {
  if (namedFor === askedOf()) return;
  namedFor = askedOf();
  NAMED.forEach(([n, key], i) => (n[key] = NAMED_SAID[i].replaceAll(A2T.name, namedFor)));
}

// ---- where the prices come from
//
// "Prices from", at the top: the sources the app has, then Off. A source picked is kept in the
// settings and turns the switch on; Off turns it off. A pick asks nobody anything: it's kept once
// it settles (the arrow keys on a closed list change it at each press), and the app tells every
// page, this one too.
let fromDrawn = "";
let fromTimer = null;
function drawFrom() {
  $("p-from-box").hidden = !toldSources() || tab === "trades";
  if (!toldSources()) return;
  const sel = $("p-from");
  const key = JSON.stringify(priceSources().map((s) => [s.id, s.name]));
  if (key !== fromDrawn) {
    fromDrawn = key;
    sel.replaceChildren(...priceSources().map((s) => new Option(s.name, s.id)), new Option("Off", "off"));
  }
  // (While a pick settles, what's picked is what it says.)
  if (fromTimer == null) sel.value = switchOn() ? priceSource().id : "off";
  sel.title = switchOn() ? `Where the prices come from: ${whose()} (${priceSource().credit}). Another is shown only when you pick it` : "Market prices are off: nobody is asked for any";
}
$("p-from").addEventListener("change", () => {
  clearTimeout(fromTimer);
  fromTimer = setTimeout(async () => {
    fromTimer = null;
    const v = $("p-from").value;
    if (v === (switchOn() ? priceSource().id : "off")) return;
    try {
      if (v === "off") await invoke("set_market_prices", { on: false });
      else await invoke("set_market_price_source", { source: v, on: true });
    } catch (e) {
      say(String(e));
      return drawFrom();
    }
    loadIfShown();
  }, SETTLE_MS);
});

// The Search, Favourites, World Market, Drops and Kina tabs: the sites, then the
// prices (on) or the app's own items (off): found by a search in Search, the ones starred in
// Favourites; World Market, Drops and Kina are prices only (off, they say so).
function drawMarket() {
  drawSites();
  drawOpen();
  drawRecent();
  if (!canSuggest()) shutSuggest();
  drawFrom();
  nameSource();
  const on = pricesOn();
  // (A list of the source's to show; without one Search and Favourites are the app's own items.)
  const list = listOn();
  const item = P.view === "item" && !!P.item;
  const fav = favs();
  const wm = wmTab();
  const kina = kinaTab();
  const drops = dropsTab();
  const mt = $("market-tab");
  mt.classList.toggle("prices", on);
  mt.classList.toggle("yours", yoursOn());
  mt.classList.toggle("favs", fav);
  mt.classList.toggle("wm", wm);
  mt.classList.toggle("drops", drops);
  mt.classList.toggle("kina", kina);
  frame(!kina && item);
  $("mk-bar").hidden = kina || wm || drops;
  $("p-world").hidden = !on;
  for (const id of ["go", "priced", "filters-open"]) $(id).hidden = !list;
  $("p-credit").hidden = !switchOn();
  $("tools").hidden = fav || kina || wm || drops;
  $("filters").hidden = !list || !filtersOpen || fav || kina || wm || drops;
  $("results-box").hidden = list || wm || kina || drops;
  $("found").hidden = list;
  drawInstead();
  $("kina").hidden = !on || !kina || !!tabLacks();
  if (!on) {
    $("wm").hidden = true;
    $("drops").hidden = true;
  }
  $("search").placeholder = list ? "Search an item, or its ID and Enter" : "Search an item, or its ID";
  $("search").setAttribute("aria-label", list ? `Search ${whose()}'s prices by an item's name, or open an item by its ID` : "Find an item by name or ID");
  drawFavouriteNote();
  // (Rows of a list that isn't shown go: an item come back from looks for its row by its ID.)
  if (list) $("results").replaceChildren();
  else for (const id of ["p-rows", "p-own-rows"]) $(id).replaceChildren();
  if (on) return drawPrices();
  $("p-list").hidden = true;
  $("p-item").hidden = !item || kina;
  for (const id of ["p-pages", "wm-pages"]) $(id).hidden = true;
  if (item && !kina) {
    drawBack();
    drawItem();
  } else if (!TAB_PART[tab]) drawOwnItems();
  drawWhere();
  drawCredit();
}

// Search and Favourites as the app's own items: prices off, "Your prices", or a source with no list.
function drawOwnItems() {
  if (favs()) {
    drawFavouriteFinds();
    loadFavouriteFinds();
    loadFavouriteLines();
    return;
  }
  drawResults();
  // Text typed while prices were on is looked up in the app's own items now they're off. (With
  // "Your prices", also none: every item with something of yours, once the window is up.)
  const key = searchKey();
  if (key !== foundFor && key !== lookingFor && (up || !yoursOn())) search();
}
// What the own items shown are for: the text, and whether what's yours of them is wanted too.
const searchKey = () => (yoursOn() ? "yours:" : "") + $("search").value.trim();

// The lists' panel, or an item's two: whose prices they are stands under the one shown.
function frame(item) {
  $("market-tab").classList.toggle("item-view", item);
  $("mk-main").hidden = item;
  const home = $(item ? "i-main" : "mk-main");
  if ($("mk-foot").parentElement !== home) home.append($("mk-foot"));
  $("mk-foot").hidden = !switchOn();
}

let searchTimer = null;
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  // The box emptied by you: your recent searches offered.
  if (!$("search").value.trim()) openRecent();
  else drawRecent();
  // Prices: names are suggested from what the app has, and A2-Tracker is asked only with Enter,
  // Search or a suggestion taken, never for typing. Off: the app's own items as you type.
  if (listOn()) typedForSuggestions();
  else searchTimer = setTimeout(search, SUGGEST_MS);
});
$("search").addEventListener("keydown", (e) => {
  // (A word still being put together by an input method: its keys are its own.)
  if (e.isComposing) return;
  if (suggestKey(e)) return;
  // ↓ from the box: your recent searches opened, then into them.
  if (e.key === "ArrowDown") {
    if ($("recent").hidden) openRecent();
    else {
      const first = $("recent").querySelector("[data-recent]");
      if (first) first.focus();
    }
    if (!$("recent").hidden) e.preventDefault();
    return;
  }
  // (Held down, a key asks once.)
  if (e.key !== "Enter" || e.repeat) return;
  rememberSearch();
  // (The app's own items are there as you type: Enter opens an item by its ID.)
  if (!listOn() && typedId() == null) return;
  e.preventDefault();
  shutSuggest();
  searchPrices();
});
// The item ID typed in the box, if that's what it is; else null.
const typedId = () => {
  const q = priceQuery($("search").value);
  return /^\d{5,10}$/.test(q) ? Number(q) : null;
};
// A search left with its text in the box (the cursor gone elsewhere: a result clicked) is
// one of your recent ones, as one Entered is.
$("search").addEventListener("change", rememberSearch);
// Offered on a click in the box (or ↓, or the box emptied), never on the cursor put there by
// the page (shown, or come back to): Esc then goes back, as before.
$("search").addEventListener("click", () => openRecent());
$("search").addEventListener("blur", (e) => {
  shutSuggest();
  if (!inRecent(e.relatedTarget)) closeRecent();
});

// ---- your recent searches
//
// Search's last searches (marketdata.js recentWith: RECENT_MOST, the newest first), kept on
// this PC only, in the page's own storage as its tab and order are: never in the settings, so
// never in an export or a shared setup. Offered while the search box has the cursor and is
// empty, once you click in it, press ↓ or empty it; one picked is searched as if typed and
// Entered (the same gate, the app's kept answers, one request at a time); Clear forgets
// them.
let recent = recentRead(stored("market-recent"));
let recentOpen = false;
// (Set while the cursor is put back in the box by Esc: the list stays shut.)
let recentShut = false;
const inRecent = (n) => !!n && !!n.closest && !!n.closest("#recent");

// The names taken from the suggestions that only A2-Tracker's answers had (in small letters):
// searched for as any, but never kept, as nothing of A2-Tracker's is written to the disk.
const theirNames = new Set();
const isTheirs = (text) => theirNames.has(String(text || "").trim().toLowerCase());

function remember(text) {
  if (isTheirs(text)) return;
  const next = recentWith(recent, text);
  if (JSON.stringify(next) === JSON.stringify(recent)) return;
  recent = next;
  store("market-recent", JSON.stringify(recent));
}
// The text in the box, as a search worth keeping: an ID, or two letters or more.
function rememberSearch() {
  const q = $("search").value.trim();
  if (tab === "market" && (/^\d+$/.test(q) || q.length >= 2)) remember(q);
}
function openRecent() {
  if (recentShut) return;
  recentOpen = true;
  drawRecent();
}
function closeRecent() {
  if (!recentOpen) return;
  recentOpen = false;
  drawRecent();
}
function drawRecent() {
  const box = $("recent");
  const show = recentOpen && tab === "market" && !$("search").value.trim() && recent.length > 0 && P.view !== "item";
  box.hidden = !show;
  sayBoxOpen();
  if (!show) return box.replaceChildren();
  const leave = (e) => {
    if (e.relatedTarget !== $("search") && !inRecent(e.relatedTarget)) closeRecent();
  };
  const items = recent.map((text, i) => {
    const b = button("gk-item mk-recent-item", "", `Search for “${text}” again, as if typed and Entered`, () => pickRecent(text));
    b.append(el("span", "gk-cut", text));
    b.dataset.recent = String(i);
    // (A click leaves the cursor in the box till the search is made.)
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("blur", leave);
    b.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const to = box.querySelector(`[data-recent="${i + (e.key === "ArrowDown" ? 1 : -1)}"]`);
      if (to) to.focus();
      else if (e.key === "ArrowUp") $("search").focus();
    });
    return b;
  });
  const clear = button("gk-btn small quiet mk-recent-clear", "Clear", "Forget these searches (kept on this PC only)", clearRecent);
  clear.addEventListener("mousedown", (e) => e.preventDefault());
  clear.addEventListener("blur", leave);
  box.replaceChildren(el("span", "gk-label mk-recent-head", "Recent searches"), ...items, clear);
}
// A recent search picked: in the box, and searched as if typed and Entered.
function pickRecent(text) {
  recentOpen = false;
  $("search").value = text;
  drawRecent();
  focusSearch();
  clearTimeout(searchTimer);
  shutSuggest();
  remember(text);
  if (listOn() || typedId() != null) searchPrices();
  else search();
}
function clearRecent() {
  recent = [];
  store("market-recent", "[]");
  recentOpen = false;
  drawRecent();
  focusSearch();
  say("Your recent searches are forgotten");
}
// The cursor back in the box, the list left shut.
function focusSearch() {
  recentShut = true;
  $("search").focus();
  recentShut = false;
}

// ---- names suggested as you type
//
// With prices on, a list under the box from two letters (or digits) on: from what the app has on
// this PC and nothing else, so that typing asks A2-Tracker nothing: its own item data
// (market_suggest), your favourites and pins, and the names in answers already read. With
// prices off there is none: the list under the box is those very items, as you type.
//
// A suggestion is a name, not an item: most items share theirs with others (another item for
// each class or way to get it, and a bound one), and which of them is sold can't be told
// here. So one taken is searched for by its whole name, as if typed and Entered: one request,
// and its list has every item of that name with its ask. Where an ID is typed each is one
// item, and taken it's opened, as Enter on its ID does.
//
// In this order: your favourites, your pins, the rest; of the rest what's bound comes last (it
// can't be sold); then names that begin with what's typed, those with a word that does, those
// with it inside a word, and those that only have its words apart ("dragon bow").
const SUGGEST_MS = 150;
const SUGGEST_MOST = 8;
// `at`: the one marked (-1: none, and Enter searches what's typed). `seq`: a later look, or the
// list shut, makes an answer still to come stale.
const SG = { list: [], at: -1, seq: 0, timer: null };
const canSuggest = () => tab === "market" && listOn() && P.view === "list" && canAsk();

// The names of the items pinned, as the app has them (asked of the app, which asks no one).
let pinFinds = [];
let pinFindsFor = null;
async function loadPinFinds() {
  const key = pins().join(",");
  if (pinFindsFor === key) return;
  pinFindsFor = key;
  const view = await invoke("market_pins_view").catch(() => null);
  if (view && Array.isArray(view.pins)) pinFinds = view.pins.map((f) => ({ item: f.item, name: f.name, grade: f.grade_class, theirs: !f.known }));
  else pinFindsFor = null;
}

// Typed in the box, with prices on: looked up once it rests for a moment.
function typedForSuggestions() {
  if (!canSuggest() || [...priceQuery($("search").value)].length < 2) return shutSuggest();
  if (favourites().length) loadFavouriteFinds();
  if (pins().length) loadPinFinds();
  // (The list till then is the last one's; what Enter does is said for what's in the box, and
  // one marked that isn't what's typed any more is let go: Enter would have taken it.)
  if (!$("suggest").hidden) {
    const q = priceQuery($("search").value);
    const s = SG.list[SG.at];
    markSuggestion(s && (s.byId ? String(s.item).startsWith(q) : nameFit(s.name, q) >= 0) ? SG.at : -1);
  }
  clearTimeout(SG.timer);
  SG.timer = setTimeout(suggest, SUGGEST_MS);
}
async function suggest() {
  clearTimeout(SG.timer);
  const q = priceQuery($("search").value);
  if (!canSuggest() || [...q].length < 2) return shutSuggest();
  const mine = ++SG.seq;
  // (One lookup: the names with every word typed, the best of them, each with all its items.)
  const answer = await invoke("market_suggest", { query: q }).then((a) => (Array.isArray(a) ? a : []), () => []);
  if (mine !== SG.seq) return;
  if (!canSuggest()) return shutSuggest();
  drawSuggest(q, suggestionsFor(q, answer));
}

// Where `typed` is in a name, both in small letters: where a word begins with it if one does,
// else the first place; -1 for nowhere.
const wordStart = (name, at) => at === 0 || !/[\p{L}\p{N}]/u.test(name[at - 1]);
function typedAt(name, typed) {
  const first = name.indexOf(typed);
  for (let at = first; at >= 0; at = name.indexOf(typed, at + 1)) if (wordStart(name, at)) return at;
  return first;
}
// How a name has what's typed: 0 begins with it, 1 a word of it does, 2 it's inside a word, 3
// its words are there but apart; -1: it hasn't.
function nameFit(name, typed) {
  const n = name.toLowerCase();
  const q = typed.toLowerCase();
  const at = typedAt(n, q);
  if (at >= 0) return at === 0 ? 0 : wordStart(n, at) ? 1 : 2;
  return q.includes(" ") && q.split(" ").every((w) => n.includes(w)) ? 3 : -1;
}

// Every item named on this page's answers so far (whichever world's: only names are taken).
// `theirs`: a name the app's own item data hasn't for it.
const namesRead = () =>
  [P, ...Object.values(lists)]
    .flatMap((L) => (L && L.list && L.list.items) || [])
    .concat((B.answer && B.answer.rows) || [], (D.answer && D.answer.deals) || [])
    .map((r) => ({ item: r.item, name: r.name, grade: r.grade_class, level: r.level, theirs: r.app_name !== r.name }));

function suggestionsFor(q, answer) {
  const id = /^\d{4,}$/.test(q);
  const all = new Map();
  const favFound = (favFinds || []).filter((f) => isFavourite(f.item));
  for (const f of [...favFound, ...pinFinds.filter((x) => isPinned(x.item)), ...answer, ...namesRead()]) {
    if (!f || !isItem(f.item) || typeof f.name !== "string" || !f.name.trim()) continue;
    const fit = nameFit(f.name, q);
    const byId = id && String(f.item).startsWith(q);
    if (fit < 0 && !byId) continue;
    const key = byId ? `id:${f.item}` : f.name.toLowerCase();
    const s = all.get(key) || {
      key,
      item: f.item,
      name: f.name,
      byId,
      rank: byId ? 0 : id ? 1 : fit,
      bound: / \(bound\)$/i.test(f.name),
      mine: 2,
      theirs: true,
      grades: new Set(),
      levels: new Set(),
      kinds: new Set(),
    };
    s.theirs = s.theirs && !!f.theirs;
    s.mine = Math.min(s.mine, isFavourite(f.item) ? 0 : isPinned(f.item) ? 1 : 2);
    if (f.grade) s.grades.add(f.grade);
    if (f.level) s.levels.add(f.level);
    if (f.kind) s.kinds.add(f.kind);
    all.set(key, s);
  }
  const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return [...all.values()].sort((a, b) => a.mine - b.mine || a.bound - b.bound || a.rank - b.rank || by(a.name, b.name) || a.item - b.item).slice(0, SUGGEST_MOST);
}

// A name with what was typed marked in it (its words each, where they're apart).
function markedName(name, typed) {
  const lower = name.toLowerCase();
  // (A letter that's longer in small: the places wouldn't be the same.)
  if (lower.length !== name.length) return [name];
  const q = typed.toLowerCase();
  const places = (lower.includes(q) ? [q] : q.split(" ")).map((w) => [typedAt(lower, w), w.length]).filter(([at]) => at >= 0);
  const parts = [];
  let done = 0;
  for (const [at, long] of places.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    if (at < done) continue;
    parts.push(name.slice(done, at), el("b", "", name.slice(at, at + long)));
    done = at + long;
  }
  return [...parts, name.slice(done)].filter((x) => x !== "");
}
function suggestRow(s, i, q) {
  const li = el("li", "gk-item mk-suggest-item");
  li.id = `suggest-${i}`;
  li.setAttribute("role", "option");
  const grade = s.grades.size === 1 ? [...s.grades][0] : null;
  // (Whole, on two lines if it must: many differ only at their end.)
  const name = el("span", "mk-suggest-name");
  name.append(...markedName(s.name, q));
  li.append(itemIcon(s.item, s.name, grade), name);
  // What it is: a piece of gear's level, or the shop's kind if its name doesn't say it ("Pet:
  // …", "… Wings"); its ID where that's what's typed.
  const levels = [...s.levels].sort((a, b) => a - b);
  const kind = [...s.kinds].find((k) => k !== "item" && k !== "gear" && !s.name.toLowerCase().includes(k));
  const what = s.byId ? `ID ${s.item}` : levels.length ? `Level ${levels[0]}${levels.length > 1 ? ` to ${levels.at(-1)}` : ""}` : kind ? cap(kind) : "";
  if (s.mine < 2) li.append(GCKit.icon(s.mine ? "pin" : "star", s.mine ? "small" : "small gk-star"));
  if (what) {
    const w = el("span", s.byId ? "gk-note gk-n" : "gk-note");
    w.append(...(s.byId ? markedName(what, q) : [what]));
    li.append(w);
  }
  if (grade) li.append(el("span", `mk-suggest-grade grade-${grade.toLowerCase()}`, grade));
  li.setAttribute("aria-label", [s.name, what, grade, ["a favourite", "pinned"][s.mine]].filter(Boolean).join(", "));
  li.addEventListener("click", () => takeSuggestion(i));
  return li;
}
function drawSuggest(q, list) {
  if (!list.length) return shutSuggest();
  // (What was marked stays so while it's still among them.)
  const had = SG.at >= 0 ? SG.list[SG.at].key : null;
  SG.list = list;
  $("suggest-list").replaceChildren(...list.map((s, i) => suggestRow(s, i, q)));
  $("suggest-list").scrollTop = 0;
  $("suggest").hidden = false;
  $("suggest-said").textContent = plural(list.length, "suggestion");
  sayBoxOpen();
  markSuggestion(list.findIndex((s) => s.key === had));
}
// Marks one (-1: none), and says what Enter does then.
function markSuggestion(at) {
  SG.at = at;
  const rows = $("suggest-list").children;
  for (let i = 0; i < rows.length; i++) rows[i].setAttribute("aria-selected", String(i === at));
  const s = SG.list[at];
  if (s) {
    $("search").setAttribute("aria-activedescendant", rows[at].id);
    GCKit.show($("suggest-list"), rows[at]);
  } else $("search").removeAttribute("aria-activedescendant");
  // (A long name is cut here: the whole of it in the title.)
  $("suggest-foot").title = $("suggest-foot").textContent = s && s.byId ? `Enter opens it, with ${whose()}'s prices` : `Enter searches ${whose()} for “${s ? s.name : priceQuery($("search").value)}”`;
}
// Shut, and nothing on its way opens it again.
function shutSuggest() {
  clearTimeout(SG.timer);
  SG.seq++;
  if ($("suggest").hidden) return;
  $("suggest").hidden = true;
  SG.list = [];
  $("suggest-list").replaceChildren();
  $("suggest-said").textContent = "";
  markSuggestion(-1);
  sayBoxOpen();
}
// Whether the box has a list open under it, and which.
function sayBoxOpen() {
  const recents = !$("recent").hidden;
  $("search").setAttribute("aria-expanded", String(recents || !$("suggest").hidden));
  $("search").setAttribute("aria-controls", recents ? "recent" : "suggest-list");
}
// One taken: its name in the box and searched, or by its ID opened (as pickRecent does with a
// search of yours, among which it's kept if the name is one the app has itself).
function takeSuggestion(i) {
  const s = SG.list[i];
  // (As it's put in the box, and as it's searched for: a long one is cut.)
  if (s && s.theirs && !s.byId) for (const t of [s.name.trim(), priceQuery(s.name)]) theirNames.add(t.toLowerCase());
  if (s) pickRecent(s.byId ? String(s.item) : s.name);
}
// The list's keys, the cursor staying in the box: ↓ and ↑ mark (past either end none is), Enter
// and Tab take the one marked. With none marked they're the box's, and the page's, own. True:
// it's done. (Esc is with the page's others.)
function suggestKey(e) {
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
  const open = !$("suggest").hidden;
  const n = SG.list.length;
  if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    // (-1, none, is a place of its own between the last and the first.)
    markSuggestion(((SG.at + 1 + (e.key === "ArrowDown" ? 1 : n)) % (n + 1)) - 1);
  } else if (e.key === "ArrowDown" && canSuggest() && $("search").value.trim()) {
    // (Held down over a text no name has, it's looked up once.)
    if (!e.repeat) suggest();
  } else if (open && SG.at >= 0 && (e.key === "Enter" || e.key === "Tab")) takeSuggestion(SG.at);
  else return false;
  e.preventDefault();
  return true;
}
// (Pressed on, the cursor stays in the box; pressed anywhere else, the list goes.)
$("suggest").addEventListener("mousedown", (e) => e.preventDefault());
document.addEventListener("pointerdown", (e) => {
  if (!$("suggest").hidden && !(e.target && e.target.closest && e.target.closest("#suggest, #search"))) shutSuggest();
});

// What the app's own items were last looked up for (asked, maybe not answered yet).
let lookingFor = null;
async function search() {
  const q = $("search").value.trim();
  const mine = ++asked;
  const key = searchKey();
  lookingFor = key;
  const yours = yoursOn();
  let lines = null;
  let answer = [];
  // With "Your prices" and nothing typed: every item with something of yours, the newest first.
  if (yours && !q) {
    lines = await ownLines(null);
    if (lines) answer = lines.list.map(({ item, name, grade, kind, level, slot }) => ({ item, name, grade, kind, level, slot }));
  } else if (/^\d+$/.test(q) || q.length >= 2) {
    answer = await invoke("market_search", { query: q }).catch(() => []);
    if (yours && answer.length && mine === asked) lines = await ownLines(answer.map((f) => f.item));
  }
  if (mine !== asked) return;
  found = answer;
  foundLines = lines;
  foundFor = key;
  drawResults();
}

$("open-market").addEventListener("click", () => openLink(marketLink(site(), server())));

// ---------------------------------------------------------------- Search: A2-Tracker's prices

const SORT_SAID = { name: "name", price: "ask", listings: "listings", observed: "last seen", grade: "grade", level: "level" };
// The way each column sorts first: names and asks up, the rest the most first.
const SORT_FIRST = { name: "asc", price: "asc", listings: "desc", observed: "desc", grade: "desc", level: "desc" };
const DAYS = [1, 7, 30];

const pricesOn = () => !!(setup && setup.prices && setup.prices.enabled);
// The world whose prices are shown: the one picked, else yours; null: you're to pick one.
const shownWorld = () => (setup && setup.prices ? setup.prices.shown : null);
const worldOf = (id) => (setup && setup.prices ? setup.prices.worlds.find((w) => w.id === id) : null) || null;
const worldSaid = (w) => (w ? `${w.name}, ${w.region}, ${w.side}` : "");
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
  // Something the player asked of this list while it was put aside (see LIST_PARTS).
  picked: false,
};
let filtersOpen = stored("market-filters") === "1";

// Search and Favourites show their lists in the same parts (the price list, an item, the
// world, the credit), and World Market and Drops their items in the same item view: P
// holds the list and the item of the tab shown, and the others' wait here, as they were, till
// their tab is back. An answer still coming for one put aside
// isn't shown (the app keeps it 5 minutes: asked again, it's there at once).
// `picked`: the player asked for something in a list while it was put aside (a pick that
// settled after its tab was left, or an ask still under way when it was): asked for when
// its tab is back, and nothing else is (a world that changed on its own, yours learned, isn't:
// ↻ asks for it).
const LIST_PARTS = ["ask", "list", "listKey", "error", "levelWhy", "listScroll", "picked"];
let listMode = "market";
const lists = { market: null, favourites: null, worldmarket: null, drops: null };
// Each list's order and choice of items, as kept: "market-sort", "market-fav-sort" and so on.
const PREFS = { market: "market", favourites: "market-fav" };
const pref = (name, mode) => `${PREFS[mode || listMode] || "market"}-${name}`;
const favouritesAsk = () => ({
  page: 1,
  sort: SORT_SAID[stored(pref("sort", "favourites"))] ? stored(pref("sort", "favourites")) : "name",
  dir: stored(pref("dir", "favourites")) === "desc" ? "desc" : "asc",
  favourites: true,
});
// World Market's and Drops' (whose list isn't P's: never asked for).
const ownAsk = () => ({ page: 1, sort: "name", dir: "asc", priced: "current", q: null, grade: null, category: null, tier: null, minlevel: null, maxlevel: null });
function useList(mode) {
  if (mode === listMode) return;
  if (P.view === "item") showList();
  if (P.asking) P.picked = true;
  P.seq++;
  P.asking = null;
  const aside = {};
  for (const k of LIST_PARTS) aside[k] = P[k];
  const back = lists[mode] || { ask: mode === "favourites" ? favouritesAsk() : ownAsk(), list: null, listKey: null, error: null, levelWhy: null, listScroll: 0, picked: false };
  for (const k of LIST_PARTS) P[k] = back[k];
  lists[listMode] = aside;
  lists[mode] = null;
  listMode = mode;
}
// The favourites' list, shown or put aside.
const favouriteList = () => (listMode === "favourites" ? P : lists.favourites);

// A command's refusal as the app sends it ({ kind, message, … }), or Tauri's own (a plain
// string), with when it came (to tell how long a wait has left).
function refusal(e) {
  const r = e && typeof e === "object" && e.kind ? { ...e } : { kind: "failed", message: String(e || "Something went wrong") };
  r.ref = r.ref || r.reference || null;
  if (!r.at) {
    r.at = Date.now();
    if (r.kind === "refused") refusedAt = r.at;
    heldFrom(r);
  }
  return r;
}
// When A2-Tracker last refused, as told here; 0 once an answer has come since. Till one has, a
// click is one request (as agreed with A2-Tracker): what would follow it by itself waits for a
// click of its own. (Each source's own, put by in `refusals` while another is picked: a refusal
// outlives any switching.)
let refusedAt = 0;
const refusals = new Map();
// Told that prices are off (the switch, or the pick, changed and the page hasn't heard yet).
function saidOff() {
  setup.prices.enabled = false;
  if (setup.prices_on !== undefined) setup.prices_on = false;
}

// An answer's warning (an old copy shown, and why) keeps when it came.
function landed(answer) {
  if (answer && answer.warning && typeof answer.warning === "object") answer.warning = refusal({ ...answer.warning, at: 0 });
  else if (answer && !answer.cached) refusedAt = 0;
  return answer;
}

// When a wait or a refusal ends, by the clock here.
const holdEnds = (e) => (e.at || 0) + (Number(e.wait_s) || 0) * 1000;
// A wait or a refusal whose time has passed (by the clock now): asking again is offered
// again (the app holds back till then anyway). Any other refusal holds nothing back.
const holdOver = (e) => !["wait", "refused"].includes(e.kind) || Date.now() >= holdEnds(e);
// What holds every ask back now, as the app told it (market_setup's `held`) or a refusal
// since: so a tab that wasn't asked for says so too, in place of offering to ask. An app that
// tells no `held`: null, and each tab knows of its own refusals only.
const holdNow = () => (setup && setup.held && !holdOver(setup.held) ? setup.held : null);
const HELD_KNOWS = ["kind", "wait_s", "step", "ref", "route", "at_ms", "at"];
function heldFrom(e) {
  if (!setup || setup.held === undefined || holdOver(e)) return;
  const was = holdNow();
  // (The one that ends last holds; what's told of one again may leave out its route and time.)
  if (was && holdEnds(was) > holdEnds(e) + 1500) return;
  const same = was && was.kind === e.kind && was.ref === e.ref && Math.abs(holdEnds(was) - holdEnds(e)) <= 1500;
  // (Told again to an ask made meanwhile: that one wasn't sent, so it wasn't what was refused.)
  if (same) e.held = true;
  const now = same ? { ...was } : { held: true };
  for (const k of HELD_KNOWS) if (e[k] != null) now[k] = e[k];
  setup.held = now;
}
// The setup read again: its `held` as the page has it, with what's known here of the same one.
function takeHeld(s, was) {
  if (s.held === undefined) return;
  const told = s.held;
  s.held = was && told && told.kind === was.kind && (told.reference || told.ref || null) === was.ref ? was : null;
  if (told && told.kind) refusal(told);
}
// What's told of an ask held back or refused: once its own time is over, the hold there is now.
const toldOf = (e) => (e && ["wait", "refused"].includes(e.kind) && holdOver(e) && holdNow()) || e;
// Whether asking again must wait still.
const heldStill = (e) => !holdOver(toldOf(e));
// What can be asked again after a refusal: not with prices off or an ask the app won't take,
// nor before a wait or a refusal is over.
const canRetry = (e) => !["off", "invalid", "lacks"].includes(e.kind) && !heldStill(e);

// How long is left of a refusal, in words that are right as they're read (countDown): whole
// minutes, never less than there are.
const secondsLeft = (e) => (holdEnds(e) - Date.now()) / 1000;
const leftText = (s) => (s > 60 ? `${Math.ceil(s / 60)} min` : s > 30 ? "about a minute" : "less than a minute");

// A refusal in words, as [before, the time left, after] (the time left "" but for a refusal
// not over yet, whose minutes count down). A wait says its time of day.
function refusalParts(e) {
  if (!e) return ["", "", ""];
  const until = (s) => {
    if (!s) return "";
    const at = (e.at || Date.now()) + s * 1000;
    // A wait past today says its day.
    return ` (until ${at - Date.now() > 20 * 3_600_000 ? `${new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })} ` : ""}${timeOfDay(at)})`;
  };
  if (e.kind !== "refused") return [plainSaid(e, until), "", ""];
  // (`step`: which refusal in a row it is; not known, only the minutes are said.)
  const again = Number(e.step) >= 2;
  const who = `${whose()} refused ${e.held ? "a request" : "the request"}${again ? " again" : ""}${e.ref ? ` (ref ${e.ref})` : ""}. `;
  const quote = e.ref ? `. If you ask ${whose()} about this, quote the ref` : "";
  if (holdOver(e)) return [`${who}Glass Cannon can ask it again now${quote}`, "", ""];
  return [`${who}Glass Cannon won't ask it again for `, leftText(secondsLeft(e)), `, on any tab${again ? ": the wait is longer each time, up to 10 min" : ""}. After that prices can be asked for as usual, and there's nothing you need to do till then${quote}`];
}
const refusalSaid = (e) => refusalParts(e).join("");
// Any other, in words.
function plainSaid(e, until) {
  switch (e.kind) {
    case "wait":
      // (Of a hold told of later, only what's left of the wait is known.)
      return `${whose()} asked us to wait${e.held ? "" : ` ${e.wait_s} s`}${until(e.wait_s)}${holdOver(e) ? "" : ": nothing is asked of it till then"}`;
    case "hidden":
      return "Not asked: you'd left the market by then. Reading it again asks";
    case "history_busy":
      return `${whose()}'s price history is busy`;
    case "unreachable":
      return `Couldn't reach ${whose()} (is this PC online?)`;
    case "busy":
      return "Too many price requests at once: try again in a moment";
    case "superseded":
      return "Newer requests took this one's place: reading it again asks";
    case "no_world":
      return "Pick a world to see its prices";
    default:
      return cap(e.message) || `${whose()}'s answer didn't come`;
  }
}

// A refusal's line: its words, and its ref to copy (what A2-Tracker needs to look it up).
function refusalLine(target, of, more) {
  const e = toldOf(of);
  const [before, left, after] = refusalParts(e);
  const rest = [before + left + after, more].filter(Boolean).join(". ").slice(before.length + left.length);
  const words = el("span", "", before);
  if (e && !holdOver(e)) {
    // (Its minutes alone change as they count down, and aren't read out each time.)
    const time = el("span", "", left);
    time.setAttribute("aria-live", "off");
    time.dataset.left = "";
    tellsOf.set(time, e);
    words.append(time);
    countSoon(e);
  }
  if (rest) words.append(rest);
  target.replaceChildren(words);
  if (e && e.ref) target.append(" ", button("gk-btn small", "Copy ref", `Copies the ref ${whose()} gave, with when it refused, what was asked for and the app's version`, () => copyRef(e)));
  target.hidden = !words.textContent;
}

// A refusal's minutes, rewritten in their place as they go down; as it (or a wait) ends the
// page is drawn again: its words then, and the buttons that ask, are back. It draws; nothing is
// asked. One timer, to the next change, and none while the page is hidden or nothing's held.
const tellsOf = new WeakMap();
let countTimer = null;
let countDue = Infinity;
function stopCount() {
  clearTimeout(countTimer);
  countTimer = null;
  countDue = Infinity;
}
function countSoon(e) {
  if (document.hidden) return;
  const left = Math.max(0, holdEnds(e) - Date.now());
  const next = e.kind !== "refused" ? left : left > 60_000 ? left - (Math.ceil(left / 60_000) - 1) * 60_000 : left > 30_000 ? left - 30_000 : left;
  const due = Date.now() + next;
  if (countTimer != null && countDue <= due) return;
  stopCount();
  countDue = due;
  // (The longest a timer takes.)
  countTimer = setTimeout(countDown, Math.min(next + 50, 2 ** 31 - 1));
}
function countDown() {
  stopCount();
  if (document.hidden) return;
  let over = false;
  for (const time of document.querySelectorAll("[data-left]")) {
    const e = tellsOf.get(time);
    if (!e || holdOver(e)) {
      delete time.dataset.left;
      over = true;
      continue;
    }
    if (e.kind === "refused") time.textContent = leftText(secondsLeft(e));
    countSoon(e);
  }
  if (over && setup) GCKit.redraw(drawTab);
}

// What was refused, in words (the app's five routes).
const ROUTE_SAID = { list: "the price list", item: "an item's asks on every world", history: "an item's price history", board: "a World Market board", drops: "the market drops" };
// The ref as one line for whoever looks it up: when it was refused (here and UTC), what was
// asked for and the app's version, as far as they're known.
function refLine(e, version) {
  const at = new Date(typeof e.at_ms === "number" && e.at_ms > 0 ? e.at_ms : NaN);
  const parts = [`${whose()} ref ${e.ref}`];
  if (!Number.isNaN(at.getTime())) {
    const iso = (d) => d.toISOString().slice(0, 19).replace("T", " ");
    const ahead = -at.getTimezoneOffset();
    const two = (n) => String(n).padStart(2, "0");
    const zone = `UTC${ahead < 0 ? "-" : "+"}${two(Math.floor(Math.abs(ahead) / 60))}:${two(Math.abs(ahead) % 60)}`;
    parts.push(`refused ${iso(new Date(at.getTime() + ahead * 60_000))} local time (${zone}), ${iso(at)} UTC`);
  }
  if (Object.hasOwn(ROUTE_SAID, e.route)) parts.push(`asked for ${ROUTE_SAID[e.route]}`);
  if (version) parts.push(`Glass Cannon ${version}`);
  return parts.join("; ");
}
async function copyRef(e) {
  let version = null;
  try {
    version = await tauri.app.getVersion();
  } catch {
    // Without it, then.
  }
  await copyText(refLine(e, version), "the ref, as one line");
}

// A refusal with nothing to show under it: what it is, its words, and the way to ask again.
const REFUSED = { wait: "Asked to wait", refused: "Refused", unreachable: "Not reached", busy: "Too busy", hidden: "Not asked", superseded: "Not asked", no_world: "No world picked", lacks: "Not from this source" };
// The refusals that leave nothing to show where there would be prices: the app's own items stand
// in for them (Search, Favourites), or the way to those is offered.
const NOTHING_CAME = ["refused", "wait", "unreachable", "busy", "failed", "bad_request"];
const goToSearch = () => {
  showTab("market");
  focusSearch();
};
function sayRefused(id, of, again) {
  const e = toldOf(of);
  const words = el("p", "mk-refused");
  refusalLine(words, e);
  // (A hold told of on a tab that wasn't asked for: nothing of it was refused.)
  const moves = canRetry(e) ? [mainMove("Try again", `Ask ${whose()} again`, again)] : [];
  // (An app that tells no sources has this as it was: asking again, or nothing.)
  if (TAB_PART[tab] && toldSources() && NOTHING_CAME.includes(e.kind)) moves.push((moves.length ? move : mainMove)("Go to Search", "Find an item: it opens with what the app knows of it, whatever comes of its prices (1)", goToSearch));
  sayEmpty(id, e.held && e.kind === "refused" ? "Not asked" : REFUSED[e.kind] || "Not read", words, moves);
}

async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(String(text));
    say(`Copied ${what}: ${text}`);
  } catch (e) {
    say(`Couldn't copy: ${e}`);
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
    const options = [new Option(yours ? `${yours.name}, your world` : "Pick a world", "")];
    // Yours (or the one picked) region first, then the rest, by region and side.
    const mine = (worldOf(shown) || yours || {}).region;
    const groups = new Map();
    for (const w of pr.worlds) {
      const label = `${w.region}, ${w.side}`;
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
  const w = worldOf(shown);
  sel.title = `The world whose prices are shown${w ? `: ${worldSaid(w)}` : ""}. ${yours ? `The first choice is yours (${worldSaid(yours)})` : "Prices are a world's own, and the meter hasn't seen yours yet"}`;
  $("p-world").classList.toggle("ask", !w);
  $("world-said").textContent = w ? `${w.region}, ${w.side}` : "";
  drawWhere();
}

// A pick from a list (a world, a filter, the order) is saved and asked for once it settles:
// the arrow keys on a closed list change it at each press, and a world or a filter passed
// on the way isn't asked for.
const SETTLE_MS = 500;
let settleTimer = null;
// Where a pick is made: an item's tab (Search, Favourites, World Market, Drops), or
// Kina.
const pickMode = () => (kinaTab() ? "kina" : listMode);
// `fn` is given where the pick was made.
function settle(fn) {
  clearTimeout(settleTimer);
  const mode = pickMode();
  settleTimer = setTimeout(() => {
    settleTimer = null;
    fn(mode);
  }, SETTLE_MS);
}
// A pick that settled: asked for where it was made; that tab left meanwhile, a list's is
// asked for when its tab is back, not before (Kina's, when it's opened again: its answer
// is then another world's).
function askPicked(mode, changes) {
  if (mode === pickMode()) return mode === "kina" ? askKina() : mode === "worldmarket" || mode === "drops" ? null : askList(changes || {});
  if (mode === "kina") return;
  const L = mode === listMode ? P : lists[mode];
  if (!L) return;
  Object.assign(L.ask, changes || {});
  L.picked = true;
}

$("world").addEventListener("change", () => {
  const v = $("world").value;
  const world = v === "" ? null : Number(v);
  // Shown as picked at once; saved and asked for once the pick settles.
  setup.prices.world = world;
  setup.prices.shown = world != null ? world : worldOf(server()) ? server() : null;
  drawWorld();
  // (Another world's chests, board or drops are never shown as this one's.)
  if (kinaTab()) drawKina();
  if (wmTab() && P.view === "list") drawBoard();
  if (dropsTab() && P.view === "list") drawDrops();
  settle(async (mode) => {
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
    // Picked in the tab shown: it's asked for. Its tab left meanwhile: the tab now shown
    // was asked for as it opened; the one the world was picked in is, when it's back.
    if (mode === pickMode()) return mode === "kina" ? kinaWorldChanged() : worldChanged();
    drawWorld();
    askPicked(mode, { page: 1 });
  });
});

// Another world: the item open is asked for it (one opened from a drop stays on the drop's
// world), else the list's first page, the board, or the world's drops.
function worldChanged() {
  drawWorld();
  if (dropsTab() && P.view === "item" && P.item) return drawPrices();
  if (P.view === "item" && P.item && shownWorld() != null) return openItem(P.item.row, true);
  if (P.view === "item") backToList();
  if (wmTab()) return askBoard();
  if (dropsTab()) return D.all ? drawDrops() : askDrops();
  askList({ page: 1 });
}

// ---- the list

// The ask as sent: what's set (in the list shown, or `ask`: one put aside), and the world
// shown.
function listAsk(ask) {
  const a = { world: shownWorld() };
  for (const [k, v] of Object.entries(ask || P.ask)) if (v != null && v !== "") a[k] = v;
  return a;
}

// A favourites' answer as the favourites are now (the app read them when it was asked): a
// star taken off while it was coming takes its row away, and it keeps which were asked for
// (`ids`: those A2-Tracker doesn't list have no row of its, see unlistedFavourites).
function keptOnly(answer, asked) {
  if (!answer || !Array.isArray(answer.items)) return answer;
  const now = favourites();
  const n = answer.items.length;
  answer.items = answer.items.filter((r) => now.includes(r.item));
  if (answer.total != null) answer.total = Math.max(0, answer.total - (n - answer.items.length));
  answer.ids = asked.filter((i) => now.includes(i));
  return answer;
}

// The favourites' list as it would come if asked now: on one page, with no favourite added
// since, what's left of it once stars are taken off is just that (so its key follows the
// favourites, and picking the tab again asks nothing).
const wholeFor = (L, asked) => !!L && (L.pages || 1) <= 1 && favourites().every((i) => asked.includes(i));

// Favourites with prices on: the favourites A2-Tracker's answer leaves out (it doesn't list
// them on this world), when the answer is whole (one page): each still has its row, to open
// or take its star off. (On more pages, which they are can't be told: they're counted.)
function unlistedFavourites(L) {
  if (!L || !L.asked || !L.asked.favourites || !Array.isArray(L.ids) || (L.pages || 1) > 1) return [];
  const listed = new Set(L.items.map((r) => r.item));
  return L.ids.filter((i) => isFavourite(i) && !listed.has(i));
}
const unlistedCount = (L) => (L && Array.isArray(L.ids) ? Math.max(0, L.ids.filter(isFavourite).length - (L.total == null ? L.items.length : L.total)) : 0);

// Asks for the list with `changes` (a search, a page, an order, a filter, a world, current
// or all); `again`: the same view asked again (↻: the app answers from what it kept for 5
// minutes). The same view isn't asked twice otherwise. `kept`: only if the app still has it (see
// takeUp): it's told so, and what it hasn't is left to a button.
function askList(changes, again, kept) {
  Object.assign(P.ask, changes || {});
  if (!listOn()) return drawMarket();
  if (P.view !== "list") showList();
  const a = listAsk();
  const key = priceListKey(a, favourites());
  // An ask under way for another view than this one: its answer is no longer wanted (the
  // list shown and the controls stay one view).
  const drop = () => {
    if (P.asking && P.asking !== key) {
      P.seq++;
      P.asking = null;
    }
  };
  // (No favourites: nothing to ask for.)
  if (a.world == null || !canAsk() || (a.favourites && !favourites().length)) {
    drop();
    return drawPrices();
  }
  if (!again && (key === P.asking || (key === P.listKey && P.list && !P.error))) {
    drop();
    return drawPrices();
  }
  const mine = ++P.seq;
  P.asking = key;
  // Asked with the keys on a button in the list's place (Show the current asks): it goes with
  // the asking, and they go on from the first row that comes. Not if they're elsewhere by then.
  const keys = $("p-empty").contains(document.activeElement);
  // (The favourites as the app reads them for this ask.)
  const ids = a.favourites ? [...favourites()] : null;
  drawPrices();
  askPrices("market_prices", { ask: kept ? { ...a, kept: true } : a }).then(
    (answer) => {
      if (mine !== P.seq) return;
      P.asking = null;
      P.list = landed(ids ? keptOnly(answer, ids) : answer);
      P.listKey = ids && wholeFor(P.list, ids) ? priceListKey(a, favourites()) : key;
      P.error = null;
      // (An item come back to over it: its row, which wasn't kept with its place.)
      const row = kept && P.item && P.item.rowWorld == null ? P.list.items.find((r) => r.item === P.item.item) : null;
      if (row) Object.assign(P.item, { row, rowWorld: P.list.world });
      // Favourites' alerts, checked on this read (nothing more is asked for them).
      if (ids && P.list && Array.isArray(P.list.items)) favouritesLanded(P.list);
      if (P.view === "list") $("p-box").scrollTop = 0;
      drawPrices();
      if (keys && !(document.activeElement && document.activeElement !== document.body) && (!document.hasFocus || document.hasFocus())) {
        const first = $("p-rows").querySelector(".mk-prow-main");
        if (first) first.focus({ preventScroll: true });
      }
    },
    (e) => {
      if (mine !== P.seq) return;
      P.asking = null;
      const r = refusal(e);
      P.error = kept ? null : r;
      // What the app or A2-Tracker wouldn't take goes back to what the list shown was asked
      // with (the rest stays as picked, for ↻ to ask again).
      if ((r.kind === "invalid" || r.kind === "bad_request") && P.list && P.list.asked) {
        for (const k of Object.keys(P.ask)) P.ask[k] = P.list.asked[k] === undefined ? null : P.list.asked[k];
      }
      if (r.kind === "off") saidOff();
      if (r.kind === "no_world") setup.prices.shown = null;
      drawMarket();
    },
  );
}

// The search in the box asked for: Enter, Search, a suggestion or a recent one taken (never
// typing).
function searchPrices() {
  const q = priceQuery($("search").value);
  // An item's ID: the item itself.
  if (typedId() != null) return void openItemById(typedId());
  askList({ q: q || null, page: 1 }, q === (P.ask.q || "") && !!P.error);
}

async function openItemById(item) {
  if (!isItem(item)) return say("That isn't an item ID");
  // What the app's own data says of it (nothing is asked of A2-Tracker for this).
  const mine = (await invoke("market_search", { query: String(item) }).catch(() => [])).find((f) => f.item === item);
  if (!pricesOn()) return openItem(knownRow(mine || { item }), false, null);
  openItem({ item, name: mine ? mine.name : null, app_name: mine ? mine.name : null, grade_class: mine ? mine.grade : null, known: !!mine, link: isA2T() ? a2tItemLink(item) : null }, false, null);
}

// The columns' heads: click to sort by one (again: the other way).
const COLUMNS = [
  ["", null, "h-icon"],
  ["Item", "name", "h-name"],
  ["Ask", "price", "h-ask"],
  ["Listed", "listings", "h-count"],
  ["Seen", "observed", "h-seen"],
  ["Grade", "grade", "h-grade"],
  ["Level", "level", "h-level"],
  ["Kind", null, "h-kind"],
];
function drawColumns() {
  keepFocus(() =>
    $("p-cols").replaceChildren(
      ...COLUMNS.map(([label, key, cls]) => {
        if (!key) return el("span", cls, label);
        const on = P.ask.sort === key;
        const said = SORT_SAID[key];
        return columnHead(cls, label, `col:${key}`, on, P.ask.dir, said, `Sort by ${said}${on ? " the other way" : ""}`, () => sortBy(key));
      }),
    ),
  );
}
function sortBy(key) {
  const dir = P.ask.sort === key ? (P.ask.dir === "asc" ? "desc" : "asc") : SORT_FIRST[key] || "asc";
  // Each tab's list keeps its own order.
  store(pref("sort"), key);
  store(pref("dir"), dir);
  askList({ sort: key, dir, page: 1 });
}
// A favourite A2-Tracker's answer leaves out, as a row of the list (`f`: the app's own item
// data for it, or only its ID): no figures, said so.
const unlistedSaid = () => `not in ${whose()}'s list`;
const unlistedRow = (f) => ({ item: f.item, name: f.name || null, app_name: f.name || null, grade: f.grade || null, grade_class: f.grade || null, category: f.kind || null, level: f.level != null ? f.level : null, price: null, listings: null, status: null, observed_ms: null, link: isA2T() ? a2tItemLink(f.item) : null, known: !!f.name, unlisted: true });

// A row of the list: the item (its icon, name, ask, listings, when seen, grade, level and what
// it is), a button that opens it here; then its site link, its ID and its name to copy.
// `world`: the list's, whose figures these are. `fav`: Favourites' read, when it's one of
// its rows: its alert beside its name (marked while the read meets it) and its flag.
function priceRow(r, now, after, world, fav) {
  const li = el("li", "mk-prow gk-r");
  const name = r.name || r.app_name || `item ${r.item}`;
  li.append(star(r.item, name), pinButton(r.item, name));
  const main = el("button", "mk-prow-main gk-pick");
  main.type = "button";
  main.dataset.focus = `row:${r.item}`;
  const stale = isStale(r.price, r.observed_ms, now, after);
  const seen = agoText(r.observed_ms, now, true);
  const awaiting = r.status === "awaiting_prices";
  if (r.unlisted) li.classList.add("unlisted");
  main.append(itemIcon(r.item, name, r.grade_class));
  const cell = el("span", "c-name");
  cell.append(nameEl("mk-name gk-cut", r.item, name, r.grade_class));
  // (Why there's no ask, where that's known.)
  if (r.price == null && (r.unlisted || awaiting)) cell.append(el("span", "gk-note", r.unlisted ? unlistedSaid() : "not priced yet"));
  const alertLine = fav ? rowAlertLine(r, fav) : null;
  if (alertLine) cell.append(alertLine);
  if (fav && rowMet(r, fav)) {
    li.classList.add("met");
    if (FA.flashing.has(r.item)) li.classList.add("flash");
  }
  main.append(cell);
  main.append(el("span", "c-ask gk-num" + (r.price == null ? " none" : " main"), r.price == null ? "no data" : kinaText(r.price)));
  main.append(el("span", "c-count gk-num" + (r.listings == null ? " none" : ""), r.listings == null ? "–" : countText(r.listings)));
  main.append(seenEl("c-seen gk-num", seen, stale));
  main.append(el("span", "c-grade" + (r.grade_class ? ` grade-${r.grade_class.toLowerCase()}` : ""), r.grade || "–"));
  main.append(el("span", "c-level gk-num", r.level != null ? String(r.level) : "–"));
  // (Where there's room: in a wide window.)
  main.append(el("span", "c-kind gk-cut", [r.category, r.sub_category, r.tier].filter(Boolean).join(", ") || "–"));
  const what = [r.category, r.sub_category, r.tier, r.level != null ? `Lv ${r.level}` : null, r.grade].filter(Boolean).join(" · ");
  main.title = [
    `${name}${r.app_name && r.app_name !== name ? ` (in the app: ${r.app_name})` : ""} · ID ${r.item}`,
    what,
    r.price == null ? (r.unlisted ? `no data: ${unlistedSaid()} (it may not know it, or not on this world)` : awaiting ? `no data: ${whose()} hasn't priced it yet` : "no data: no ask seen") : `lowest ask ${kinaText(r.price)} Kina · ${r.listings == null ? "listings: no data" : plural(r.listings, "listing")}`,
    r.observed_ms ? `seen ${new Date(r.observed_ms).toLocaleString()}${stale ? " · stale: seen over 15 minutes ago" : ""}` : r.price != null ? "stale: not known when it was seen" : "",
    r.market_kind === "kina-chests" ? "a Kina chest: a market of its own" : "",
    "click to see it on every world, and its history",
  ]
    .filter(Boolean)
    .join("\n");
  main.addEventListener("click", () => openItem(r, false, world));
  const acts = itemActs(r.item, r.app_name || r.name, true);
  if (fav) acts.prepend(rowAlertButton(r, name));
  li.append(main, acts);
  if (fav && FA.editing === r.item) {
    li.classList.add("editing");
    li.append(rowAlertEditor(r, name));
  }
  return li;
}

// When an ask was seen, a stale one marked in the warning colour with "!" (and the word, for
// who hears it).
function seenEl(cls, seen, stale) {
  const cell = el("span", cls + (stale ? " stale" : seen ? "" : " none"), seen || "–");
  if (stale) cell.append(el("span", "mk-stale-mark", "!"), el("span", "heard", " stale"));
  return cell;
}

// An item's site link, its ID and its name to copy (short: for a row).
function itemActs(item, name, short) {
  const s = site();
  const world = shownWorld() != null ? shownWorld() : server();
  const link = itemLink(s, item, name, world);
  const title = link.url ? `Opens ${link.url} in your browser` : link.why;
  const NOT = { ...NO_PAGE, needs: "Needs a world" };
  const go = short ? signButton("mk-go", "out", link.url ? `open ${name || `item ${item}`} on ${link.host}` : `no page for it: ${link.why}`, title, () => openLink(link)) : wordButton("small", "out", link.url ? `Open on ${s.name}` : NOT[link.reason] || "No page", title, () => openLink(link));
  go.disabled = !link.url;
  go.dataset.focus = `go:${item}`;
  const acts = el("div", "mk-acts");
  acts.append(go, idButton(item, name, short), nameButton(item, name, short));
  return acts;
}

// What the list holds, as a line: its world, how many, when it was read.
function listSaid(L) {
  const a = L.asked || {};
  const listed = L.total == null ? L.items.length : L.total;
  const unlisted = a.favourites ? unlistedCount(L) : 0;
  const what = a.favourites
    ? plural(listed + unlisted, "favourite") + (unlisted ? ` (${whole(unlisted)} ${unlistedSaid()}${(L.pages || 1) > 1 ? ": prices off shows them all" : ""})` : "")
    : L.total == null
      ? `${plural(L.items.length, "item")} on this page`
      : `${plural(L.total, "item")} ${a.priced === "all" ? "in the catalogue" : "with a current ask"}`;
  const narrowed = [a.q ? `“${a.q}”` : null, a.grade, a.category, a.tier, a.minlevel != null || a.maxlevel != null ? `level ${a.minlevel != null ? a.minlevel : 0} to ${a.maxlevel != null ? a.maxlevel : 200}` : null].filter(Boolean);
  return [what, [`on ${L.world_name || `world ${L.world}`}`, ...narrowed].join(", ")];
}

// Nothing came of an ask (refused, held back, not reached) and nothing read before is there to
// show: under what's said of it, the app's own items for what was searched, or your favourites.
// They open as any other. Asked of the app alone, once for each text.
const U = { q: null, rows: null };
const ownBox = () => $(!listOn() ? "results-box" : $("p-own").hidden ? "p-box" : "p-own-rows");
function drawOwnUnder() {
  const why = P.list ? null : P.error ? toldOf(P.error) : P.asking ? null : holdNow();
  const fav = !!P.ask.favourites;
  const show = !!why && NOTHING_CAME.includes(why.kind) && shownWorld() != null && !(fav && !favourites().length);
  $("p-own").hidden = !show;
  if (!show) return $("p-own-rows").replaceChildren();
  let rows = [];
  let said = "Your favourites, from the app's own item data, without prices";
  if (fav) {
    loadFavouriteFinds();
    rows = favouriteFinds();
  } else {
    const q = P.ask.q || priceQuery($("search").value);
    const enough = /^\d+$/.test(q) || [...q].length >= 2;
    if (enough && U.q !== q) loadUnder(q);
    rows = (enough && U.rows) || [];
    said = !enough ? "Search for an item by its name: the app's own items show here, without prices" : U.rows && !rows.length ? `Nothing in the app's own item data matches “${q}”` : `The app's own items for “${q}”, without prices`;
  }
  $("p-own-said").textContent = said;
  keepFocus(() => $("p-own-rows").replaceChildren(...rows.map((f) => resultRow(f, null))));
}
async function loadUnder(q) {
  U.q = q;
  U.rows = null;
  const a = await invoke("market_search", { query: q }).catch(() => null);
  if (U.q !== q) return;
  U.rows = Array.isArray(a) ? a : [];
  if (listOn() && P.view === "list" && ["market", "favourites"].includes(tab)) drawOwnUnder();
}

function drawPriceList() {
  drawOwnUnder();
  const now = Date.now();
  const L = P.list;
  const world = shownWorld();
  const asking = !!P.asking;
  $("p-list").classList.toggle("asking", asking);
  // The line over the list.
  // ↻: once there's a list or a refusal, and not before a wait or a refusal is over.
  const none = !!P.ask.favourites && !favourites().length;
  const again = world != null && (!!L || !!P.error) && (!P.error || !heldStill(P.error)) && !none;
  const said = world != null && !none && !!L;
  const [lead, on] = said ? listSaid(L) : ["", ""];
  const other = said && L.world !== world ? `. That's another world than the one picked${again ? ": reading it again asks for it" : ""}` : "";
  sayStatus("p-status", lead, on + other, said ? (asking ? askingSaid() : readSaid(L, now)) : "");
  $("p-again").hidden = !again;
  $("p-line").hidden = !said && !again;
  // What went wrong (with a list shown: no refusal without a list is said here, but under),
  // or why an old copy is shown; and a level that isn't one, beside it, never instead.
  const warn = $("p-warn");
  warn.classList.toggle("bad", !!P.error && !L);
  warn.replaceChildren();
  warn.hidden = true;
  if (P.error && L) refusalLine(warn, P.error, "The list below is the one read before");
  else if (L && L.warning) refusalLine(warn, refusal(L.warning), `This is the list as read ${agoText(L.fetched_ms, now)}`);
  if (P.levelWhy) {
    warn.prepend(el("span", "", warn.hidden ? cap(P.levelWhy) : `${cap(P.levelWhy)}.`));
    warn.hidden = false;
  }
  drawColumns();
  // The rows: A2-Tracker's, then (in Favourites) the favourites it doesn't list, by the
  // app's own item data (asked of the app, which asks no one).
  const unlisted = unlistedFavourites(L);
  // (Their names asked for now: the rows are drawn again when they come.)
  const findsComing = unlisted.length > 0 && up && favFindsFor !== favourites().join(",");
  if (unlisted.length) loadFavouriteFinds();
  const known = new Map((favFinds || []).map((f) => [f.item, f]));
  let data = L ? [...L.items, ...unlisted.map((i) => unlistedRow(known.get(i) || { item: i }))] : [];
  // Favourites: its alerts on this read, and the rows met first or only those, as picked.
  const favL = L && L === favouritesRead() ? L : null;
  drawFavouriteAlerts(favL, data);
  const onlyMet = !!favL && FA.only;
  if (favL && FA.first) data = metFirst(data, (r) => rowMet(r, favL));
  if (onlyMet) data = data.filter((r) => rowMet(r, favL));
  const rows = data.map((r) => priceRow(r, now, L.stale_after_s, L.world, favL));
  // (A read's flash is drawn once: on the rows that stay, so not before the names asked for
  // just now redraw them.)
  if (favL && !findsComing) FA.flashing.clear();
  $("p-cols").parentElement.hidden = !rows.length;
  keepFocus(() => $("p-rows").replaceChildren(...rows));
  // Nothing to show: say why, with what can be done.
  const fav = !!P.ask.favourites;
  const wName = (worldOf(world) || {}).name || "this world";
  if (world == null) sayEmpty("p-empty", "Pick a world", "Prices are a world's own, and the meter hasn't seen yours yet (it learns it the first time it sees you in game). The list of worlds is at the top.");
  else if (none) sayEmpty("p-empty", "No favourites yet", noFavourites(), [mainMove("Go to Search", "Find an item to star (1)", () => showTab("market"))]);
  else if (P.error && !L) sayRefused("p-empty", P.error, () => askList({}, true));
  else if (!L && asking) sayEmpty("p-empty", askingSaid(), `Its list for ${wName}.`);
  else if (!L && holdNow()) sayRefused("p-empty", holdNow());
  else if (!L && fav) sayEmpty("p-empty", "Not read yet", `${whose()}'s prices for your ${plural(favourites().length, "favourite")} on ${wName}, in one list. Nothing is asked until you do.`, [mainMove("Show their prices", `Ask ${whose()} for your favourites' asks on this world`, () => askList({}, true))]);
  else if (!L) {
    const all = () => askList({ page: 1 }, true);
    const allTitle = `Ask ${whose()} for the first page of its list`;
    if (P.ask.q) sayEmpty("p-empty", `“${P.ask.q}”, as you left it`, `On ${wName}. Nothing is asked until you do.`, [mainMove("Search again", `Ask ${whose()} for this search`, () => askList({}, true)), move("Show the current asks", allTitle, all)]);
    else sayEmpty("p-empty", `Prices on ${wName}`, `Type an item's name and press Enter, or see every item with an ask, 50 a page. Nothing is asked of ${whose()} until you do.`, [mainMove("Show the current asks", allTitle, all)]);
  } else if (rows.length) sayEmpty("p-empty");
  else if (onlyMet) {
    sayEmpty("p-empty", "None met", `None of your alerts met on this read${(L.pages || 1) > 1 ? " (this page)" : ""}.`, [
      mainMove("Show them all", "Every favourite on this read again", () => {
        FA.only = false;
        drawPriceList();
      }),
    ]);
  } else if (fav) {
    if (L.page > 1) sayEmpty("p-empty", "Nothing here", "None of your favourites on this page.", [mainMove("The first page", "Your favourites' first page", () => askList({ page: 1 }))]);
    else sayEmpty("p-empty", "None left", "None of your favourites are left in this list. Reading it again asks for them.");
  } else {
    const a = L.asked || {};
    const filtered = a.grade || a.category || a.tier || a.minlevel != null || a.maxlevel != null;
    const moves = [];
    if (a.priced !== "all") moves.push(mainMove("Look in the whole catalogue", `Every item ${whose()} knows, with or without an ask`, () => pickPriced("all")));
    if (filtered) moves.push((moves.length ? move : mainMove)("Clear the filters", "Every grade, category, tier and level", clearFilters));
    sayEmpty("p-empty", "Nothing found", `Nothing ${a.q ? `matching “${a.q}” ` : ""}${filtered ? "with these filters " : ""}${a.priced === "all" ? `in ${whose()}'s catalogue` : "with a current ask"} on ${L.world_name || "this world"}.`, moves);
  }
  // The pages.
  const m = L ? pageMoves(L.page, L.pages) : null;
  $("p-pages").hidden = !rows.length;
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
    $("pg-said").textContent = `Page ${whole(m.page)} of ${whole(L.pages || 1)}${L.pages > m.last ? ` (the app shows ${whole(m.last)})` : ""}`;
  }
}

// ---- the filters and order

function fillFacet(sel, values, current) {
  const options = [new Option("Any", "")];
  for (const v of values) options.push(new Option(v, v));
  if (current && !values.includes(current)) options.push(new Option(current, current));
  sel.replaceChildren(...options);
  sel.value = current || "";
  sel.disabled = !values.length && !current;
  sel.title = values.length ? "" : `The choices come with ${whose()}'s first answer for this world`;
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
  if (!sort.options.length) sort.replaceChildren(...Object.entries(SORT_SAID).map(([k, v]) => new Option(cap(v), k)));
  sort.value = P.ask.sort;
  const up = P.ask.dir === "asc";
  $("f-dir").replaceChildren(GCKit.icon(up ? "up" : "down", "small"));
  $("f-dir").title = up ? "Ascending: click for descending" : "Descending: click for ascending";
  $("f-dir").setAttribute("aria-label", up ? "ascending" : "descending");
  const n = [P.ask.grade, P.ask.category, P.ask.tier, P.ask.minlevel, P.ask.maxlevel].filter((v) => v != null && v !== "").length;
  sayFilters("filters-open", n);
  $("filters-open").setAttribute("aria-expanded", String(filtersOpen));
  $("filters").hidden = !can("list") || !filtersOpen || favs() || kinaTab() || ownTab();
  $("f-clear").disabled = !n;
  for (const b of document.querySelectorAll("#priced [data-priced]")) b.setAttribute("aria-checked", String(b.dataset.priced === P.ask.priced));
}

for (const id of ["f-grade", "f-category", "f-tier"]) {
  $(id).addEventListener("change", () => {
    Object.assign(P.ask, { [$(id).dataset.filter]: $(id).value || null, page: 1 });
    settle((mode) => askPicked(mode));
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
  store(pref("sort"), key);
  store(pref("dir"), SORT_FIRST[key] || "asc");
  Object.assign(P.ask, { sort: key, dir: SORT_FIRST[key] || "asc", page: 1 });
  settle((mode) => askPicked(mode));
});
$("f-dir").addEventListener("click", () => {
  const dir = P.ask.dir === "asc" ? "desc" : "asc";
  store(pref("dir"), dir);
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
  store(pref("priced"), priced);
  askList({ priced, page: 1 });
}
for (const b of document.querySelectorAll("#priced [data-priced]")) b.addEventListener("click", () => pickPriced(b.dataset.priced));
$("go").addEventListener("click", () => {
  shutSuggest();
  rememberSearch();
  searchPrices();
});
$("p-again").addEventListener("click", () => {
  if (P.view === "list") askList({}, true);
});

// ---- an item

// The launcher's back arrow does as Esc does: from an item back to its list (inshell.js).
function sayWayBack() {
  if (window.GCInShell && window.GCInShell.oneStep) window.GCInShell.oneStep(LIST_TABS.includes(tab) && P.view === "item" ? backToList : null);
}

function showList() {
  if (P.item) clearTimeout(P.item.retry);
  P.item = null;
  P.itemSeq++;
  P.view = "list";
  sayWayBack();
  // (Its alert's boxes filled afresh when an item is opened again: the alert may have been
  // changed meanwhile, by a row's flag or the widget's settings.)
  alertFor = null;
}

// Back from an item: the list as it was (nothing asked), where it was scrolled to; asked
// again only when the world was changed meanwhile.
function backToList() {
  clearTimeout(searchTimer);
  const item = P.item ? P.item.item : null;
  showList();
  drawPrices();
  ownBox().scrollTop = P.listScroll;
  const row = item != null && !ownTab() ? document.querySelector(`[data-focus="row:${item}"]`) : null;
  if (ownTab()) {
    // World Market's board or Drops' feed, as it was; asked again only when what's held
    // for it is over 5 minutes old or another world's.
    $(wmTab() ? "wm-box" : "dr-box").scrollTop = wmTab() ? B.scroll : D.scroll;
    const key = wmTab() ? (item != null ? `wrow:${item}` : null) : D.focus != null ? `drow:${D.focus}` : null;
    const back = key ? document.querySelector(`[data-focus="${CSS.escape(key)}"]`) : null;
    if (back) back.focus({ preventScroll: true });
    else $(wmTab() ? "wm-tab" : "drops-tab").focus();
    return wmTab() ? boardOpened() : dropsOpened();
  }
  if (row) row.focus({ preventScroll: true });
  else if (favs()) $("fav-tab").focus();
  else $("search").focus();
  if (P.list && shownWorld() != null && P.list.world !== shownWorld()) askList({ page: 1 });
}
$("i-back").addEventListener("click", backToList);

// Opens an item: its asks on every world first, then its history (never together).
// `rowWorld`: the world the row's figures are for (the list's; none for an item opened by
// its ID, or from a drop); asked again (another world), it stays the row's. `onWorld`: the
// world it's opened on (a drop's), else the world shown. `kept`: only if the app still has it
// (see takeUp), `kept.history` saying whether its history was read too.
// With no source to ask (prices off, or "Your prices") it's put up with what's known here
// (`own`), and nothing is asked. A source without other worlds' asks is asked for the history.
function openItem(r, again, rowWorld, onWorld, kept) {
  const world = onWorld != null ? onWorld : shownWorld();
  const own = !pricesOn();
  if (!own && (!canAsk() || world == null)) return;
  clearTimeout(searchTimer);
  if (!again) {
    P.listScroll = ownBox().scrollTop;
    freshOwnForm();
  }
  const from = rowWorld !== undefined ? rowWorld : P.item ? P.item.rowWorld : null;
  if (P.item) clearTimeout(P.item.retry);
  P.view = "item";
  sayWayBack();
  P.item = { row: r, own, yours: again && P.item && P.item.item === r.item ? P.item.yours : null, rowWorld: from, item: r.item, world, days: P.days, seq: ++P.itemSeq, worlds: null, worldsError: null, askingWorlds: false, history: null, historyError: null, askingHistory: false, histSeq: 0, retry: null, retryAt: null };
  drawPrices();
  $("i-box").scrollTop = 0;
  $("i-worlds-box").scrollTop = 0;
  if (!again) $("i-back").focus();
  loadOwn(P.item);
  if (own) return;
  if (can("worlds")) askWorlds(P.item, kept);
  else if (can("history") && !(kept && !kept.history)) askHistory(P.item, false, !!kept);
}

async function askWorlds(it, kept) {
  it.askingWorlds = true;
  drawItem();
  try {
    const answer = await askPrices("market_item_prices", { item: it.item, world: it.world, ...(kept ? { kept: true } : {}) });
    if (P.item !== it) return;
    it.worlds = landed(answer);
    it.worldsError = null;
  } catch (e) {
    if (P.item !== it) return;
    // (Come back to, and the app hasn't it any more: the list, as after ←.)
    if (kept) {
      showList();
      return drawPrices();
    }
    it.worldsError = refusal(e);
  }
  it.askingWorlds = false;
  drawItem();
  // Then the history (the app asks one thing at a time anyway), unless it's in already, or the
  // item is only come back to and hadn't one (a button asks for it then). Nor if this ask was
  // the one after a refusal and failed some other way: that was the click's one request.
  // (Refused, or held back: the app asks nothing for the history either, and says so.)
  const why = it.worldsError || (it.worlds && it.worlds.warning);
  if (refusedAt && why && !["refused", "wait"].includes(why.kind)) return;
  if (P.item === it && canAsk() && can("history") && !it.askingHistory && !(it.history && it.history.days === it.days) && !(kept && !kept.history)) askHistory(it, false, !!kept);
}

// The item's history over its days. A busy history (A2-Tracker's 503) is asked once more,
// 30 to 60 s on, if the item is still open then and the window up; after that, the copy
// read before (if any) or "busy". `kept`: only if the app still has it, as askWorlds.
async function askHistory(it, retrying, kept) {
  const mine = ++it.histSeq;
  const days = it.days;
  clearTimeout(it.retry);
  it.retry = null;
  it.retryAt = null;
  it.askingHistory = true;
  it.retried = retrying;
  drawHistory();
  try {
    const answer = await askPrices("market_item_history", { item: it.item, world: it.world, days, ...(kept ? { kept: true } : {}) });
    if (P.item !== it || mine !== it.histSeq) return;
    it.history = landed(answer);
    it.historyError = null;
    // Busy, and the copy read before shown meanwhile: asked once more all the same.
    if (answer && answer.warning && answer.warning.kind === "history_busy" && !retrying) retryHistory(it, days, answer.warning.wait_s);
  } catch (e) {
    if (P.item !== it || mine !== it.histSeq) return;
    const r = refusal(e);
    it.historyError = kept ? null : r;
    if (r.kind === "history_busy" && !retrying && !kept) retryHistory(it, days, r.wait_s);
  }
  it.askingHistory = false;
  drawHistory();
}

// The one more ask of a busy history, 30 to 60 s on, if the item is still open then (on
// those days) and the window up; not if something was refused meanwhile (its wait outlasts
// this one, but a PC that slept can fire this long after both: then it's a click's to ask).
function retryHistory(it, days, waitS) {
  const s = historyRetryS(waitS);
  const since = Date.now();
  it.retryAt = since + s * 1000;
  it.retry = setTimeout(() => {
    it.retry = null;
    it.retryAt = null;
    if (P.item === it && P.view === "item" && it.days === days && canAsk() && refusedAt <= since) askHistory(it, true);
    else drawHistory();
  }, s * 1000);
}

for (const b of document.querySelectorAll("#i-days [data-days]")) {
  b.addEventListener("click", () => {
    const it = P.item;
    const days = Number(b.dataset.days);
    P.days = days;
    store("market-days", String(days));
    if (!it || it.days === days || it.own || !can("history")) return drawHistory();
    it.days = days;
    // Asked once the every-world asks are in (they're asked first).
    if (it.askingWorlds || !canAsk()) return drawHistory();
    askHistory(it, false);
  });
}

// Under an item's ask: its history, or your alert on it and what listing it comes to. Where
// there's room for both beside one another both show and the choice goes (market.css). Kept
// from item to item while the page is up; it asks nothing.
let itemPart = "chart";
function drawItemPart() {
  // (With no prices to ask for there's no history: what to do with it, alone.)
  $("i-box").dataset.part = P.item && P.item.own ? "do" : itemPart;
  for (const b of document.querySelectorAll("#i-part [data-part]")) b.setAttribute("aria-checked", String(b.dataset.part === itemPart));
}
for (const b of document.querySelectorAll("#i-part [data-part]")) {
  b.addEventListener("click", () => {
    if (itemPart === b.dataset.part) return;
    itemPart = b.dataset.part;
    drawItemPart();
    // (The chart is drawn to its box, which had no width till now.)
    if (P.item) drawHistory();
  });
}
drawItemPart();

// The item's line: icon, name in its grade's colour, its ID and what it is.
function drawItemHead(it) {
  const r = it.row;
  // (What the app's own data has of it comes with what's yours of it.)
  const known = (it.yours && it.yours.known) || {};
  const name = r.name || r.app_name || (it.worlds && it.worlds.app_name) || known.name || `item ${it.item}`;
  const grade = r.grade_class || (it.worlds && it.worlds.app_grade) || known.grade || null;
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name gk-title", it.item, name, grade));
  const sub = el("span", "gk-note gk-cut", [`ID ${it.item}`, r.category, r.sub_category, r.tier, r.level != null ? `level ${r.level}` : null, r.grade].filter(Boolean).join(", "));
  sub.title = sub.textContent;
  what.append(sub);
  $("i-head").replaceChildren(itemIcon(it.item, name, grade), what, star(it.item, name), pinButton(it.item, name));
  return name;
}

// With no source to ask, in the ask's place: what the app's own data says of it, and a way to
// each market site's page for it, its ID and its name to copy.
function drawKnown(it, name) {
  const y = it.yours;
  const r = it.row;
  const k = (y && y.known) || (r.known ? { kind: r.category, grade: r.grade, level: r.level, slot: null } : null);
  const facts = k ? [["Kind", cap(k.kind)], ["Grade", k.grade], ["Slot", cap(k.slot)], ["Level", k.level != null ? String(k.level) : null], ["Holds", y && y.chest_kinah != null ? kina(y.chest_kinah) : null]].filter(([, v]) => v) : [];
  const parts = [el("h3", "gk-label", "What the app knows")];
  if (facts.length) {
    const figs = el("div", "gk-figs few mk-facts");
    figs.append(
      ...facts.map(([label, value]) => {
        const f = el("div", "gk-fig");
        f.append(el("b", label === "Grade" ? `grade-${value.toLowerCase()}` : "", value), " ", el("span", "", label));
        return f;
      }),
    );
    parts.push(figs);
  } else parts.push(el("p", "gk-note", k ? "Its name, and no more." : "Not in the app's own item data: only its ID is known."));
  const real = r.app_name || r.name || (y && y.known && y.known.name) || null;
  const links = el("div", "gk-chips mk-open-on");
  links.append(
    ...MARKET_SITES.map((s) => {
      const link = itemLink(s, it.item, real, server());
      const b = wordButton("small", "out", s.name, link.url ? `Opens ${link.url} in your browser` : link.why, () => openLink(link));
      b.disabled = !link.url;
      b.dataset.focus = `on:${s.id}`;
      return b;
    }),
    idButton(it.item, name, false),
    nameButton(it.item, real, false),
  );
  parts.push(el("h3", "gk-label", "Open on"), links);
  keepFocus(() => $("i-ask").replaceChildren(...parts));
}

// Its ask on the world shown: from the every-world answer, else the list's row if that
// list was this world's (another world's figures are never shown as this one's); else not
// read yet, and why.
function drawAsk(it, name, now) {
  const w = it.worlds;
  const here = w ? w.rows.find((x) => x.shown) : null;
  const row = it.rowWorld != null && it.rowWorld === it.world ? it.row : null;
  const chest = isChest(it);
  const read = !!w || !!row;
  const price = here ? here.price : w ? w.primary_price : row ? row.price : null;
  const listings = here ? here.listings : w || !row ? null : row.listings;
  const seenMs = here ? here.observed_ms : w || !row ? null : row.observed_ms;
  const status = here ? here.status : w || !row ? null : row.status;
  const after = w ? w.stale_after_s : P.list ? P.list.stale_after_s : setup.prices.stale_after_s;
  const stale = isStale(price, seenMs, now, after);
  const world = worldOf(it.world);
  // The figure, what it is, and how many and when; then what to do with the item.
  const fig = el("div", "gk-fig lead mk-ask-fig");
  const big = el("b", price == null ? "none" : "", price != null ? kinaText(price) : read ? "no data" : "not read");
  if (price != null && !chest) big.append(el("span", "mk-unit", " Kina"));
  const bits = [];
  if (!read) bits.push(it.askingWorlds ? askingSaid() : it.worldsError ? `Couldn't be read. ${it.worldsError.kind === "refused" ? `${whose()} refused the request` : refusalSaid(it.worldsError)}` : can("worlds") ? "Not asked yet" : "This source gives an item's ask only in its list");
  else {
    if (price != null) bits.push(listings == null ? "listings: no data" : plural(listings, "listing"));
    if (seenMs != null) bits.push(`seen ${agoText(seenMs, now)}`);
    if (price == null && status === "awaiting_prices") bits.push(`${whose()} hasn't priced it yet`);
    else if (price == null) bits.push("no ask seen");
  }
  const more = el("small", "", bits.join(", "));
  if (stale) more.append(" ", el("span", "stale", seenMs == null ? "Stale: not known when it was seen" : `Stale: seen over ${Math.round(after / 60)}m ago`));
  more.title = more.textContent;
  // (Where that world is: only of one that isn't the page's own, a drop's.)
  const where = el("span", "", `Lowest ask on ${world ? world.name : `world ${it.world}`}${world && it.world !== shownWorld() ? ` (${world.region}, ${world.side})` : ""}`);
  where.title = world ? worldSaid(world) : "";
  fig.append(big, where, more);
  const line = el("div", "mk-ask-line");
  line.append(fig, itemActs(it.item, it.row.app_name || name, false));
  const parts = [line];
  if (chest) parts.push(el("p", "gk-note", "A Kina chest: a market of its own, apart from items; its asks aren't in Kina."));
  if (!w && it.askingWorlds && read) parts.push(el("p", "gk-note", askingSaid()));
  keepFocus(() => $("i-ask").replaceChildren(...parts));
  drawCalc(it, read && !stale ? price : null);
}

// ---- what listing it would cost and pay
//
// A price each and a quantity in; the broker's fee, the market's tax and what you'd receive
// out (marketdata.js listingSums: the game's own rates as seen). Arithmetic in the page:
// nothing is asked. The price each is the item's current ask on the world shown, when it has
// a fresh one, and follows it (the every-world answer coming after the list's row) until you
// type in it. Not for a Kina chest (its asks aren't in Kina). The market picked is kept, as
// the page's other small choices.
const CALC = { market: stored("market-calc-on") === "world" ? "world" : "server", item: null, prefill: "" };
function drawCalc(it, fresh) {
  const chest = isChest(it);
  $("i-calc").hidden = chest;
  if (chest) return;
  const each = $("c-each");
  if (CALC.item !== it.item) {
    CALC.item = it.item;
    CALC.prefill = "";
    each.value = "";
    $("c-count").value = "";
  }
  if (each.value === CALC.prefill && document.activeElement !== each) {
    each.value = isAmount(fresh) && fresh >= 1 ? kinaText(fresh) : "";
    CALC.prefill = each.value;
  }
  drawCalcSums();
}
// A whole number typed in the calculator (as alertPrice), but never one with a decimal part:
// "7490.00", "3.5" or "1,5" is refused, not read as 749,000, 35 or 15 (a dot or comma with
// one or two digits after it at the end, or a dot before a comma).
function calcAmount(text) {
  const t = String(text).trim();
  return /[.,]\d{1,2}$/.test(t) || /\.\d*,/.test(t) ? false : alertPrice(t);
}
function drawCalcSums() {
  for (const b of document.querySelectorAll("#c-market [data-calc]")) b.setAttribute("aria-checked", String(b.dataset.calc === CALC.market));
  const each = calcAmount($("c-each").value);
  const count = $("c-count").value.trim() ? calcAmount($("c-count").value) : 1;
  const out = $("c-sums");
  const tax = MARKET_TAX_PCT[CALC.market];
  const where = CALC.market === "world" ? "the World Market" : "your server's market";
  if (each == null) out.replaceChildren(el("p", "gk-note", "Type a price each (in Kina) to see the fee, the tax and what you'd receive."));
  else if (each === false || count === false) out.replaceChildren(el("p", "gk-note gk-bad", "A price each and a quantity are whole numbers, 1 or more, with no decimal part."));
  else {
    const s = listingSums(each, count, CALC.market);
    if (!s) out.replaceChildren(el("p", "gk-note gk-bad", "That's more Kina than this can work out exactly."));
    else {
      const line = (label, value, note, cls) => {
        const d = el("div", "mk-calc-row" + (cls ? ` ${cls}` : ""));
        const said = el("span", "gk-note mk-calc-note", note);
        // (Only where there's room for it: whole in the row's tooltip.)
        if (note) said.title = d.title = note;
        d.append(el("span", "mk-calc-label", label), el("span", "mk-calc-fig gk-num", `${kinaText(value)} Kina`), said);
        return d;
      };
      out.replaceChildren(
        line("Price", s.total, count > 1 ? `${kinaText(each)} × ${whole(count)}` : CALC.prefill && $("c-each").value === CALC.prefill ? "its current ask here" : ""),
        line(`Listing fee, ${LISTING_FEE_PCT}%`, s.fee, "paid as you list"),
        line(`Tax, ${tax}%`, s.tax, `kept by ${where} when it sells`),
        line("You receive", s.receive, "at the Settlement screen, once it sells", "mk-calc-main"),
        line("After the fee", s.net, "what you receive less the fee"),
      );
    }
  }
  $("c-note").textContent = `The game's own rates, as seen on 20 and 21 December 2026: a fee of ${LISTING_FEE_PCT}% of the price, rounded down (as both fees seen were), and a tax of ${MARKET_TAX_PCT.server}% on your server's market or ${MARKET_TAX_PCT.world}% on the World Market; the game calls the tax rate "current", so it can change. What you receive is worked rounded down, the tax being what's left: a guess, as no sale seen shows how the game rounds it (it can be 1 Kina off). For more than one, worked on the whole price: a guess (only one-item listings were seen). It asks nothing.`;
}
for (const id of ["c-each", "c-count"]) $(id).addEventListener("input", drawCalcSums);
for (const b of document.querySelectorAll("#c-market [data-calc]")) {
  b.addEventListener("click", () => {
    CALC.market = b.dataset.calc === "world" ? "world" : "server";
    store("market-calc-on", CALC.market);
    drawCalcSums();
  });
}

// An item that's a Kina chest (a market of its own: its asks aren't in Kina): by what
// A2-Tracker said of it (its every-world answer, the row it was opened from), or by its ID
// (the app's three chests).
function isChest(it) {
  const w = it.worlds;
  const here = w ? w.rows.find((x) => x.shown) : null;
  if ((here && here.market_kind === "kina-chests") || (it.row && it.row.market_kind === "kina-chests")) return true;
  const chests = setup && setup.prices && Array.isArray(setup.prices.chests) ? setup.prices.chests : [];
  return chests.some((c) => c.item === it.item);
}

// ---- your price alert on it (the overlay's market pins widget shows and checks it)

const alerts = () => (setup && Array.isArray(setup.alerts) ? setup.alerts : []);
const alertOf = (item) => alerts().find((a) => a.item === item) || null;
// The item whose alert the boxes were last filled for: they aren't filled again while
// you type, nor for the same item.
let alertFor = null;

// A price typed in a box: none when empty, else a whole number (of Kina, or a Kina chest's
// own currency), 1 or more (commas, dots and spaces between its digits are let pass);
// `false` when it isn't one.
function alertPrice(text) {
  const t = String(text).trim().replace(/[,.\s_]/g, "");
  if (!t) return null;
  if (!/^\d+$/.test(t)) return false;
  const n = Number(t);
  return Number.isSafeInteger(n) && n >= 1 ? n : false;
}

function drawAlert(it, again) {
  const a = alertOf(it.item);
  const below = $("i-alert-below");
  const above = $("i-alert-above");
  const typing = [below, above].includes(document.activeElement);
  if (again || (alertFor !== it.item && !typing)) {
    below.value = a && a.below != null ? kinaText(a.below) : "";
    above.value = a && a.above != null ? kinaText(a.above) : "";
    alertFor = it.item;
  }
  $("i-alert-clear").hidden = !a;
  // A chest's asks aren't in Kina: its alert is in its own currency.
  const chest = isChest(it);
  const unit = chest ? " in the chest's own currency (not Kina)" : " in Kina";
  // The choice that has it says there's one set (and a chest has nothing but the alert in it).
  $("i-part-set").hidden = !a;
  const mine = !!it.yours;
  $("i-part-said").textContent = chest ? (mine ? "Alert and your prices" : "Price alert") : mine ? "Alert, listing and your prices" : "Alert and listing";
  $("i-part-do").title = `Your price alert on it${a ? ` (set: ${alertWords(a)})` : ""}${chest ? "" : `${mine ? "," : ", and"} what listing it would cost and pay`}${mine ? ", and what you paid, asked or typed in for it" : ""}`;
  below.setAttribute("aria-label", `Alert when its ask on the market page's world is at or below this,${unit}`);
  above.setAttribute("aria-label", `Alert when its ask on the market page's world is at or above this,${unit}`);
  // The world the widget reads and checks: the market page's (the one picked, else yours),
  // which isn't always the one this item is shown on (a drop's).
  const shown = shownWorld();
  const wo = shown != null ? worldOf(shown) : null;
  const on = shown == null ? "the market page's world (none known yet)" : `${wo ? wo.name : `world ${shown}`}, the market page's world`;
  const said = [];
  if (a) said.push(`Set: ${[a.below != null ? `at or below ${kinaText(a.below)}` : null, a.above != null ? `at or above ${kinaText(a.above)}` : null].filter(Boolean).join(", ")}${chest ? " (its own currency, not Kina)" : " Kina"}`);
  else said.push("None set");
  // (The widget reads A2-Tracker's asks alone, and Favourites the source's list.)
  const where = [isPinned(it.item) && isA2T() ? "the widget is refreshed" : null, isFavourite(it.item) && can("list") ? "the Favourites list is read" : null].filter(Boolean);
  if (!pricesOn()) said.push(a ? "Kept, but not checked now: there are no market asks to check it against" : "One set now is kept, but not checked: there are no market asks to check it against");
  else if (where.length) said.push(`Checked when ${where.join(" or ")}, against a current ask on ${on}`);
  else if (isA2T()) said.push("Pin it (the overlay's widget) or star it (the Favourites tab) to have it checked");
  else said.push(can("list") ? "Star it (the Favourites tab) to have it checked" : "Kept, but not checked now: this source has no list of prices to check it against");
  $("i-alert-said").textContent = `${said.join(". ")}.`;
}

// An alert as typed in two boxes ("at or below", "at or above"): { below, above } (none for
// an empty box), or { why } when it can't be one. `chest`: a Kina chest's (its own currency).
function alertTyped(belowText, aboveText, chest) {
  const below = alertPrice(belowText);
  const above = alertPrice(aboveText);
  if (below === false || above === false) return { why: `A price is a whole number${chest ? " (in the chest's own currency, not Kina)" : " of Kina"}, 1 or more (or leave the box empty)` };
  // Both set: a band, "at or below" under "at or above" (else every price meets one of them).
  if (below != null && above != null && below >= above) return { why: "'at or below' must be under 'at or above' (else every price meets one of them)" };
  return { below, above };
}

// Keeps an item's alert (both none: clears it), asking nothing of anyone; the alerts as the
// app has them now, or why not (thrown). The widget, the item's boxes and Favourites' rows
// follow (the app tells every page: market-pins).
async function keepAlert(item, below, above) {
  const list = await invoke("set_market_alert", { item, below, above });
  if (setup) setup.alerts = list;
  alertsChanged();
  return list;
}

async function saveAlert(clear) {
  const it = P.item;
  if (!it) return;
  const t = clear ? { below: null, above: null } : alertTyped($("i-alert-below").value, $("i-alert-above").value, isChest(it));
  if (t.why) {
    $("i-alert-said").textContent = t.why;
    return;
  }
  try {
    await keepAlert(it.item, t.below, t.above);
  } catch (e) {
    $("i-alert-said").textContent = String(e);
    return;
  }
  if (P.item === it) drawAlert(it, true);
}

// The alerts changed (here, or in another window): the rows of Favourites that show them
// follow, asking nothing.
function alertsChanged() {
  if (favs() && P.view === "list" && listOn()) drawPriceList();
}

// ---- your price alerts in Favourites
//
// The list Favourites reads (when it's opened, ↻, a page, an order, a world: the player's
// own asks, and no other) is the one its alerts are checked on: no request is made for them.
// Each row with an alert shows it, marked while that read meets it (marketdata.js
// priceAlertMet, the widget's own rule: a current ask, never a stale one or no data); a read
// whose figures meet an alert they hadn't met before (a new ask, a new seen-time, another
// world, or the alert changed) flashes those rows once and plays the alert sound once (the
// widget's, if it's on: settings → sound and the widget's own switch), only while the window
// is up. The same figures again flash and sound nothing, however they come: the app's kept
// answer (within its 5 minutes), another order or page, or going back to one.
const FA = {
  // Only met: only the rows whose alert the read meets (for this run); Met first: those
  // first (kept, as the page's other small choices).
  only: false,
  first: stored("market-fav-met-first") === "1",
  // Each item with an alert, as a read last checked it: the alert and world, the figures (the
  // ask and when it was seen) and whether they met it. A row met again on the same figures is
  // heard once, and figures older than these aren't checked again. And the rows to flash as
  // the read is drawn (once: a row drawn again later doesn't flash again).
  heard: new Map(),
  flashing: new Set(),
  // The row whose alert is being set in place, what's typed in its boxes, and what it says.
  editing: null,
  typed: { below: "", above: "" },
  said: "",
};

// The favourites' list shown, when Favourites shows its read.
const favouritesRead = () => (listMode === "favourites" && P.list && P.list.asked && P.list.asked.favourites ? P.list : null);
// A row that's a Kina chest (its asks, and its alert, in its own currency).
const chestRow = (r) => !!r && (r.market_kind === "kina-chests" || ((setup && setup.prices && setup.prices.chests) || []).some((c) => c.item === r.item));
// Whether a row's alert is met on the read it's in (as of when that read came).
const rowMet = (r, L) => !!L && priceAlertMet(alertOf(r.item), r.price, r.observed_ms, L.landed_ms != null ? L.landed_ms : L.fetched_ms, L.stale_after_s);

// A read of the favourites just came: its alerts checked. Rows it meets on figures (or an
// alert) not already heard flash once, and one sound plays for them; the same figures again
// (or none met) neither. Nor figures older than ones already checked for that alert: a kept
// answer shown again after a newer one (going back to an order or a page) says nothing new.
function favouritesLanded(L) {
  L.landed_ms = Date.now();
  const fresh = [];
  for (const r of L.items) {
    const a = alertOf(r.item);
    if (!a) {
      FA.heard.delete(r.item);
      continue;
    }
    const on = `${L.world}|${a.below}|${a.above}`;
    const seen = Number(r.observed_ms) || 0;
    const h = FA.heard.get(r.item);
    const same = !!h && h.on === on;
    if (same && seen < h.seen) continue;
    const met = rowMet(r, L);
    if (met && !(same && h.met && seen === h.seen && r.price === h.price)) fresh.push(r.item);
    FA.heard.set(r.item, { on, seen, price: r.price, met });
  }
  FA.flashing = new Set(fresh);
  if (fresh.length) alertSound();
}

// The alert sound, once: the widget's choice (its own switch on) under the alert sound's
// switch, at the volume the app gives (settings → sound, times the market pins widget's own:
// 0 is muted); never while the window is hidden. Whether it played.
function alertSound() {
  const choice = priceAlertSound(setup && setup.pins_look);
  const s = setup && setup.sound;
  if (!choice || !s || !s.on || !canAsk() || typeof hearChoice !== "function") return false;
  const volume = Math.max(0, Math.min(1, Number(s.volume ?? 100) / 100));
  if (!(volume > 0)) return false;
  if (typeof soundVolume !== "undefined") soundVolume = volume;
  hearChoice(choice, typeof CHIMES !== "undefined" ? CHIMES.price : undefined);
  return true;
}

// An alert's two limits in a line of their own: a word between, or they read as one sum.
const alertWords = (a) => priceAlertText(a).replace(" ≥", " or ≥");
// A row's alert, beside its name: its thresholds, marked when met.
function rowAlertLine(r, L) {
  const a = alertOf(r.item);
  if (!a) return null;
  const met = rowMet(r, L);
  const unit = chestRow(r) ? " (its own currency)" : " Kina";
  const line = el("span", "mk-palert gk-tag" + (met ? " ok met" : ""));
  line.append(GCKit.icon(met ? "check" : "flag", "small"), `${alertWords(a)}${unit}${met ? ", met" : ""}`);
  line.title = `Your alert: ${alertWords(a)}${unit}\n` + (met
    ? "Its current ask on this read meets your alert"
    : r.price == null
      ? "No ask on this read: no data never meets an alert"
      : isStale(r.price, r.observed_ms, L.landed_ms != null ? L.landed_ms : L.fetched_ms, L.stale_after_s)
        ? "Its ask on this read is stale: a stale ask never meets an alert"
        : "Its ask on this read doesn't meet your alert");
  return line;
}

// The row's flag: sets, changes or clears its alert in place.
function rowAlertButton(r, name) {
  const a = alertOf(r.item);
  const open = FA.editing === r.item;
  const b = signButton("mk-alert-open" + (a ? " on" : ""), "flag", `price alert: ${name}`, a ? `Your alert on ${name}: ${alertWords(a)}. Click to change or clear it` : `Set a price alert on ${name}`, () => editRowAlert(r.item, !open));
  b.dataset.focus = `alert:${r.item}`;
  b.setAttribute("aria-expanded", String(open));
  return b;
}

function editRowAlert(item, open) {
  if (open) {
    const a = alertOf(item);
    FA.editing = item;
    FA.typed = { below: a && a.below != null ? kinaText(a.below) : "", above: a && a.above != null ? kinaText(a.above) : "" };
    FA.said = "";
  } else FA.editing = null;
  drawPriceList();
  const to = document.querySelector(`[data-focus="${CSS.escape(open ? `fa-below:${item}` : `alert:${item}`)}"]`);
  if (to) to.focus({ preventScroll: true });
}

// The boxes under a row: "at or below", "at or above", Set, Clear, the cross.
function rowAlertEditor(r, name) {
  const chest = chestRow(r);
  const box = el("div", "mk-row-alert");
  box.dataset.alertEditor = String(r.item);
  const field = (key, label) => {
    const l = el("label", "mk-alert-field");
    l.append(el("span", "gk-note", cap(label)));
    const i = el("input", "gk-field gk-n mk-kina-in");
    i.type = "text";
    i.setAttribute("inputmode", "numeric");
    i.setAttribute("autocomplete", "off");
    i.placeholder = "none";
    i.value = FA.typed[key];
    i.dataset.focus = `fa-${key}:${r.item}`;
    i.setAttribute("aria-label", `${name}: alert when its ask is ${label} this, ${chest ? "in the chest's own currency (not Kina)" : "in Kina"}`);
    i.addEventListener("input", () => (FA.typed[key] = i.value));
    i.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      saveRowAlert(r, false);
    });
    l.append(i);
    return l;
  };
  box.append(field("below", "at or below"), field("above", "at or above"));
  const set = button("gk-btn small", "Set", "Keep this alert (Enter in a box does too)", () => saveRowAlert(r, false));
  set.dataset.focus = `fa-set:${r.item}`;
  box.append(set);
  if (alertOf(r.item)) {
    const clear = button("gk-btn small quiet", "Clear", "Take this item's alert away", () => saveRowAlert(r, true));
    clear.dataset.focus = `fa-clear:${r.item}`;
    box.append(clear);
  }
  const close = signButton("", "cross", "close the alert's boxes", "Close, keeping the alert as it was (Esc)", () => editRowAlert(r.item, false));
  box.append(close);
  // (The widget checks only its pins.)
  const checked = `Checked on each read of your favourites${isPinned(r.item) ? ", and the widget's" : ". Pin it to have the widget check it too"}`;
  const said = el("span", "gk-note gk-cut mk-row-alert-said" + (FA.said ? " gk-bad" : ""), FA.said || `${chest ? "In the chest's own currency, not Kina" : "In Kina"}. ${checked}`);
  said.title = said.textContent;
  box.append(said);
  return box;
}

async function saveRowAlert(r, clear) {
  const t = clear ? { below: null, above: null } : alertTyped(FA.typed.below, FA.typed.above, chestRow(r));
  if (t.why) {
    FA.said = t.why;
    return keepFocus(drawPriceList);
  }
  try {
    await keepAlert(r.item, t.below, t.above);
  } catch (e) {
    FA.said = String(e);
    return keepFocus(drawPriceList);
  }
  editRowAlert(r.item, false);
}

// The line over Favourites' rows: how many of their alerts this read meets, Only met,
// Met first. Hidden when none of them has an alert.
function drawFavouriteAlerts(L, data) {
  const line = $("p-alerts");
  const set = L ? data.filter((r) => alertOf(r.item)) : [];
  // (No alert left on its read: Only met goes, or the list would stay empty.)
  if (L && !set.length) FA.only = false;
  line.hidden = !set.length;
  if (!set.length) return;
  const met = set.filter((r) => rowMet(r, L)).length;
  const page = (L.pages || 1) > 1 ? " (this page)" : "";
  $("p-alerts-said").textContent = met ? `${whole(met)} of ${plural(set.length, "alert")} met on this read${page}` : `None of your ${plural(set.length, "alert")} met on this read${page}`;
  $("p-alerts-said").title = `Checked on the asks this list was read with (${agoText(L.fetched_ms, Date.now()) || "–"}), asking nothing more: a current ask at or below, or at or above, yours; a stale ask or no data never meets one`;
  $("p-alerts-said").classList.toggle("met", met > 0);
  $("p-only-met").setAttribute("aria-pressed", String(FA.only));
  $("p-met-first").setAttribute("aria-pressed", String(FA.first));
}
$("p-only-met").addEventListener("click", () => {
  FA.only = !FA.only;
  keepFocus(drawPriceList);
});
$("p-met-first").addEventListener("click", () => {
  FA.first = !FA.first;
  store("market-fav-met-first", FA.first ? "1" : "0");
  keepFocus(drawPriceList);
});

$("i-alert-set").addEventListener("click", () => saveAlert(false));
$("i-alert-clear").addEventListener("click", () => saveAlert(true));
for (const id of ["i-alert-below", "i-alert-above"]) {
  $(id).addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    saveAlert(false);
  });
}

function drawItem() {
  const it = P.item;
  if (!it) return;
  const now = Date.now();
  const name = drawItemHead(it);
  // With no prices to ask for: no ask, no history, no other worlds. A source that hasn't other
  // worlds' asks: no list of them.
  $("p-item").classList.toggle("own", !!it.own);
  $("p-item").classList.toggle("alone", !!it.own || !can("worlds"));
  $("p-item").setAttribute("aria-label", it.own ? "An item" : "An item's prices");
  $("i-ask").setAttribute("aria-label", it.own ? "What the app knows of it" : "Its ask");
  $("i-part").hidden = !!it.own;
  document.querySelector(".mk-hist-part").hidden = !!it.own;
  document.querySelector(".mk-worlds-panel").hidden = !!it.own || !can("worlds");
  $("i-sold-note").textContent = it.own ? `${IN_GAME}${it.yours ? " Type what you saw there in under Your prices to keep it." : ""}` : isA2T() ? SOLD_NOTE : `Asks, not sales. ${IN_GAME}`;
  drawItemPart();
  // (What's yours comes first where there's no ask, for the keys and a reader as for the eye.)
  const parts = $("i-own").parentElement;
  if ((parts.children[0] === $("i-own")) !== !!it.own) parts.append(...(it.own ? [$("i-alert"), $("i-calc")] : [$("i-own")]));
  if (it.own) {
    drawKnown(it, name);
    drawCalc(it, null);
  } else drawAsk(it, name, now);
  drawAlert(it, false);
  drawOwn(it);
  if (!it.own) {
    drawWorlds(it, now);
    drawHistory();
  }
  drawCredit();
}

// ---- your prices, of an item
//
// What's yours of it, from the app alone (market_own_item: nobody is asked): what you paid (from
// your trades: exact), what you asked (from your listings: the fee allows a range of 50 Kina), and
// prices you typed in. The three are told apart in every row, never put together, and never called
// market prices. The price box is never filled in by the page, but for one of yours you change.
const OWN_FIRST = 3;
const OW = { editing: null, sure: null, timer: null, all: new Set(), busy: false };
const OWN_OLDEST = "2025-01-01";
// A day as the box has it, by this PC's calendar.
const dayValue = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function loadOwn(it) {
  const mine = (it.yoursSeq = (it.yoursSeq || 0) + 1);
  const a = await invoke("market_own_item", { item: it.item }).catch(() => null);
  if (P.item === it && mine === it.yoursSeq) takeOwn(it, a);
}
// (No answer, from an app that has none: the part isn't there.)
function takeOwn(it, a) {
  if (!a || !["paid", "asked", "typed"].every((k) => Array.isArray(a[k]))) return;
  it.yours = a;
  // (The one being changed is gone, removed elsewhere: what's in the boxes stays, to keep as a new one.)
  if (OW.editing != null && !a.typed.some((x) => x.id === OW.editing)) OW.editing = null;
  GCKit.redraw(drawItem);
}

function freshOwnForm() {
  clearTimeout(OW.timer);
  Object.assign(OW, { editing: null, sure: null });
  OW.all.clear();
  $("own-each").value = "";
  $("own-day").value = dayValue(new Date());
  $("own-market").replaceChildren();
  $("own-why").textContent = "";
}

const marketValue = (m) => (!m ? "" : m.kind === "world" ? "world" : `server:${m.id}`);
const marketOf = (v) => (v === "world" ? { kind: "world" } : /^server:\d+$/.test(v) ? { kind: "server", id: Number(v.slice(7)) } : null);
// A market you typed in, by the world's name.
const typedMarket = (m) => (!m ? "market not said" : m.kind === "world" ? "World Market" : worldOf(m.id) ? `${worldOf(m.id).name}'s market` : `server ${m.id}`);
const whoseTrade = (name) => name || "not known whose";

// A row: which kind it is, its figure with what it's from, when and where.
function ownRow(kind, main, from, facts, title, acts) {
  const li = el("li", "mk-own gk-r");
  const fig = el("span", "mk-own-fig");
  fig.append(el("b", "gk-num main", main), " ", el("span", "gk-note", from));
  li.append(el("span", "gk-tag mk-own-kind", kind), fig, el("span", "gk-note mk-own-when", facts.filter(Boolean).join(", ")));
  if (title) li.title = title;
  if (acts) li.append(acts);
  return li;
}
function paidRow(x) {
  const one = x.count === 1;
  return ownRow(
    "You paid",
    x.each == null ? `${kina(x.total)} in all` : `${x.each_exact ? "" : "about "}${kina(x.each)}${one ? "" : " each"}`,
    x.count == null ? "how many wasn't read" : one ? "for one" : `${kina(x.total)} for ${whole(x.count)}`,
    [when(x.at_ms), whoseTrade(x.character), "market not known"],
    `${kina(x.total)}, exact, as the game sent it, on ${new Date(x.at_ms).toLocaleString()}. The meter doesn't read which market a purchase was on`,
  );
}
function askedRow(x) {
  const one = x.count === 1;
  const back = `worked back from the fee, ${kina(x.fee)}`;
  return ownRow(
    "You asked",
    x.each == null ? `${kinaRange(x.total)} Kina in all` : `${kinaRange(x.each)} Kina${one ? "" : " each"}`,
    x.count == null ? `how many wasn't read; ${back}` : one ? back : `${kinaRange(x.total)} Kina for ${whole(x.count)}, ${back}; each assumes the fee is on the whole price`,
    [when(x.at_ms), marketPlace(x.market, server(), setup && setup.server_name) || "market not known", whoseTrade(x.character), x.sold_ms != null ? `sold ${when(x.sold_ms)}` : null],
    `A range, not a price the game sent: the broker's fee is ${LISTING_FEE_PCT}% of the price, rounded down, and any price from ${kina(x.total.lo)} to ${kina(x.total.hi)} for the listing gives a fee of ${kina(x.fee)}`,
  );
}
function typedRow(it, x) {
  const chest = isChest(it);
  const acts = el("span", "mk-own-acts");
  const day = dayText(x.day);
  const sure = OW.sure === x.id;
  if (sure) {
    const go = button("gk-btn small danger sure", "Remove it", `Click to remove the price typed in for ${day}: it can't be brought back`, () => removeOwn(it, x.id));
    go.dataset.focus = `own-remove:${x.id}`;
    acts.append(go, button("gk-btn small", "Leave it", "Leave this price as it is", () => sureOfOwn(it, null)));
  } else {
    const edit = button("gk-btn small quiet", "Edit", `Change the price typed in for ${day}`, () => editOwn(it, x));
    const gone = button("gk-btn small quiet", "Remove", `Remove the price typed in for ${day} (asks once more)`, () => sureOfOwn(it, x.id));
    edit.dataset.focus = `own-edit:${x.id}`;
    gone.dataset.focus = `own-remove:${x.id}`;
    acts.append(edit, gone);
  }
  const li = ownRow("Typed by you", chest ? `${kinaText(x.each)} each` : `${kina(x.each)} each`, chest ? "in the chest's own currency, not Kina" : "", [`seen ${day}`, typedMarket(x.market)], "", acts);
  li.classList.toggle("editing", OW.editing === x.id);
  return li;
}

function drawOwn(it) {
  const y = it.yours;
  $("i-own").hidden = !y;
  if (!y) return;
  const rows = [];
  // Each kind the newest first, a few of them and the rest at a click; then how many more there are.
  const part = (kind, list, count, unread, row, one) => {
    const shown = OW.all.has(kind) ? list : list.slice(0, OWN_FIRST);
    rows.push(...shown.map(row));
    const say = (...what) => {
      const li = el("li", "mk-own-more gk-note");
      li.append(...what);
      rows.push(li);
    };
    if (shown.length < list.length) {
      const b = button("gk-btn small quiet", `Show ${plural(list.length - shown.length, `more ${one}`)}`, "", () => {
        OW.all.add(kind);
        drawOwn(it);
      });
      b.dataset.focus = `own-more:${kind}`;
      say(b);
    } else if (count > list.length) say(`The newest ${whole(list.length)} of ${plural(count, one)}.`);
    // (A chest's price is in a currency of its own: its fee, in Kina, says nothing of it.)
    if (unread) say(kind === "asked" && y.chest_kinah != null ? `${plural(unread, "listing")} of yours: a chest's price can't be worked back from its fee.` : `${plural(unread, `${count ? "more " : ""}${one}`)} whose ${kind === "asked" ? "fee" : "Kina"} wasn't read.`);
  };
  part("paid", y.paid, y.paid_count, y.paid_unread, paidRow, "purchase");
  part("asked", y.asked, y.asked_count, y.asked_unread, askedRow, "listing");
  part("typed", y.typed, y.typed.length, 0, (x) => typedRow(it, x), "typed price");
  keepFocus(() => $("i-own-rows").replaceChildren(...rows));
  $("i-own-rows").hidden = !rows.length;
  $("i-own-said").textContent = rows.length ? "Your own trades and what you typed in. Not market prices." : "Nothing of yours for this item yet. Your own trades in it and what you type in show here: not market prices.";
  // The markets one can be typed in for: yours, the one shown if it's another, the World Market.
  const editing = y.typed.find((x) => x.id === OW.editing) || null;
  const sel = $("own-market");
  // (And the one being changed keeps its own, also a server the app doesn't know.)
  const its = editing && editing.market && editing.market.kind === "server" ? editing.market.id : null;
  const worlds = [...new Set([server(), shownWorld(), its])].filter((id) => id != null && (id === its || worldOf(id)));
  const options = [["", "Not said"], ...worlds.map((id) => [`server:${id}`, `${worldOf(id) ? worldOf(id).name : `server ${id}`}${id === server() ? ", your server" : ""}`]), ["world", "World Market"]];
  if (JSON.stringify(sel.options.length ? [...sel.options].map((o) => [o.value, o.textContent]) : []) !== JSON.stringify(options)) {
    const had = sel.value;
    sel.replaceChildren(...options.map(([v, text]) => new Option(text, v)));
    sel.value = options.some(([v]) => v === had) ? had : "";
  }
  const chest = isChest(it);
  $("own-each").placeholder = chest ? "not Kina" : "Kina";
  $("own-each").setAttribute("aria-label", chest ? "A price you saw, each, in the chest's own currency (not Kina)" : "A price you saw, each, in Kina");
  $("own-day").min = OWN_OLDEST;
  $("own-day").max = dayValue(new Date());
  $("own-keep").textContent = editing ? "Keep the change" : "Keep";
  $("own-cancel").hidden = !editing;
}

// Removing asks once more, and goes back by itself.
function sureOfOwn(it, id) {
  clearTimeout(OW.timer);
  const was = OW.sure;
  OW.sure = id;
  if (id != null) OW.timer = setTimeout(() => P.item === it && sureOfOwn(it, null), 6000);
  drawOwn(it);
  if (id == null && was != null && document.activeElement === document.body) {
    const to = document.querySelector(`[data-focus="own-remove:${was}"]`);
    if (to) to.focus({ preventScroll: true });
  }
}
async function removeOwn(it, id) {
  if (OW.busy) return;
  OW.busy = true;
  clearTimeout(OW.timer);
  OW.sure = null;
  const changing = OW.editing === id;
  let a = null;
  try {
    a = await invoke("remove_market_own_price", { id });
  } catch (e) {
    if (P.item === it) $("own-why").textContent = `${cap(String(e))}.`;
  }
  OW.busy = false;
  if (P.item !== it) return;
  if (a) {
    // (The form is made anew if this was the one being changed: then what's said, last.)
    if (changing) freshOwnForm();
    takeOwn(it, a);
    $("own-why").textContent = "Removed.";
    $("own-each").focus({ preventScroll: true });
  } else loadOwn(it);
}
function editOwn(it, x) {
  sureOfOwn(it, null);
  OW.editing = x.id;
  $("own-each").value = kinaText(x.each);
  $("own-day").value = x.day;
  $("own-why").textContent = "";
  drawOwn(it);
  $("own-market").value = marketValue(x.market);
  $("own-each").focus();
}
function leaveOwnEdit() {
  const it = P.item;
  const id = OW.editing;
  const all = [...OW.all];
  freshOwnForm();
  for (const k of all) OW.all.add(k);
  if (!it) return;
  drawOwn(it);
  const back = document.querySelector(`[data-focus="own-edit:${id}"]`);
  if (back) back.focus({ preventScroll: true });
}
async function keepOwn() {
  const it = P.item;
  if (!it || !it.yours || OW.busy) return;
  const why = (text) => ($("own-why").textContent = text);
  const each = calcAmount($("own-each").value);
  if (each == null) return void (why("Type the price of one first."), $("own-each").focus());
  // (A whole number too long to be kept exactly is told apart from what's no whole number.)
  const long = /^[\d,.\s_]+$/.test($("own-each").value) && $("own-each").value.replace(/\D/g, "").length > 15;
  if (each === false) return void (why(long ? "That's more than a price can be." : "A price is a whole number, 1 or more, with no decimal part."), $("own-each").focus());
  const day = $("own-day").value;
  const id = OW.editing;
  // (One being changed may keep the day it has, also one still to come: the clock may have been put back.)
  const had = id == null ? null : it.yours.typed.find((x) => x.id === id);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || ((day > dayValue(new Date()) || day < OWN_OLDEST) && !(had && had.day === day))) return void why("Pick the day you saw it: today, or a day before it.");
  OW.busy = true;
  let a = null;
  try {
    a = await invoke("set_market_own_price", { id, item: it.item, each, market: marketOf($("own-market").value), day });
  } catch (e) {
    if (P.item === it) why(`${cap(String(e))}.`);
  }
  OW.busy = false;
  if (P.item !== it) return;
  // (Refused: what's there may have changed meanwhile. What was typed stays.)
  if (!a) return void loadOwn(it);
  // (The market and the day stay for the next one; a change of one is done.)
  OW.editing = null;
  $("own-each").value = "";
  why(id == null ? "Kept, on this PC only." : "Changed.");
  takeOwn(it, a);
  $("own-each").focus({ preventScroll: true });
}
$("own-keep").addEventListener("click", keepOwn);
$("own-cancel").addEventListener("click", leaveOwnEdit);
for (const id of ["own-each", "own-day"]) {
  $(id).addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.repeat) return;
    e.preventDefault();
    keepOwn();
  });
}

// ---- an item on every world

const WORLD_COLUMNS = [
  ["World", "world", "wh-world"],
  ["Region", "region", "wh-region"],
  ["Side", "faction", "wh-side"],
  ["Ask", "price", "wh-fig"],
  ["Listed", "listings", "wh-fig"],
  ["Seen", "observed", "wh-fig"],
];
function drawWorlds(it, now) {
  const w = it.worlds;
  const said = $("i-worlds-said");
  said.className = "gk-note mk-said";
  said.hidden = false;
  if (it.askingWorlds) said.textContent = w ? askingSaid() : `Asking ${whose()} for every world…`;
  else if (it.worldsError) {
    said.classList.add(w ? "warn" : "bad");
    refusalLine(said, it.worldsError);
    if (canRetry(it.worldsError)) said.append(" ", button("gk-btn small", "Try again", `Ask ${whose()} again`, () => askWorlds(it)));
  } else if (w && w.warning) {
    said.classList.add("warn");
    refusalLine(said, refusal(w.warning), `These are the asks as read ${agoText(w.fetched_ms, now)}`);
  } else if (w) {
    // Where the world shown stands among the asks (the cheapest is 1st).
    const here = w.rows.find((x) => x.shown);
    const asks = w.rows.filter((x) => x.price != null && x.market_kind === (here ? here.market_kind : x.market_kind));
    const rank = here && here.price != null ? asks.filter((x) => x.price < here.price).length + 1 : null;
    said.textContent = [rank ? `${here.name}'s is the ${rank === 1 ? "" : `${ordinalText(rank)} `}lowest of ${asks.length}` : null, readSaid(w, now)].filter(Boolean).join(". ");
  } else said.textContent = "";
  $("i-worlds").classList.toggle("asking", it.askingWorlds);
  const rows = w ? w.rows : [];
  $("i-worlds-count").textContent = w ? `${rows.filter((x) => x.price != null).length} of ${rows.length} with an ask` : "";
  $("i-wcols").hidden = !rows.length;
  const S = P.worldSort;
  keepFocus(() =>
    $("i-wcols").replaceChildren(
      ...WORLD_COLUMNS.map(([label, key, cls]) => {
        const on = S.key === key;
        const what = label.toLowerCase();
        return columnHead(cls, label, `wcol:${key}`, on, S.dir, what, `Sort by ${what}${on ? " the other way" : ""}`, () => {
          P.worldSort = { key, dir: on ? (S.dir === "asc" ? "desc" : "asc") : ["listings", "observed"].includes(key) ? "desc" : "asc" };
          drawWorlds(it, Date.now());
        });
      }),
    ),
  );
  const after = w ? w.stale_after_s : 900;
  $("i-worlds").replaceChildren(...sortWorlds(rows, S.key, S.dir).map((x) => worldRow(x, now, after)));
}

function worldRow(x, now, after) {
  const li = el("li", "mk-wrow gk-r" + (x.shown ? " shown" : ""));
  if (x.shown) li.setAttribute("aria-current", "true");
  const stale = isStale(x.price, x.observed_ms, now, after);
  const name = el("span", "w-name");
  // (The world shown is the marked row; yours has the word.)
  const top = el("span", "gk-with");
  top.append(el("span", "gk-cut who", x.name));
  if (x.yours) top.append(el("span", "gk-tag", "Yours"));
  // (Under it where region and side have no columns; yours is said to be, in place of them.)
  name.append(top, el("span", "gk-note gk-cut w-where", x.yours ? "Your world" : [x.region, x.faction].filter(Boolean).join(", ")));
  const seen = agoText(x.observed_ms, now, true);
  li.append(
    name,
    el("span", "w-region gk-cut", x.region || "–"),
    el("span", "w-side gk-cut", x.faction || "–"),
    el("span", "w-ask gk-num" + (x.price == null ? " none" : " main"), x.price == null ? "no data" : kinaText(x.price)),
    el("span", "w-count gk-num" + (x.listings == null ? " none" : ""), x.listings == null ? "–" : countText(x.listings)),
    seenEl("w-seen gk-num", seen, stale),
  );
  li.title = [
    `${x.name}${x.region ? ` · ${x.region}` : ""}${x.faction ? ` · ${x.faction}` : ""}${x.yours ? " · your world" : ""}${x.shown ? " · the one shown" : ""}`,
    x.price == null ? (x.status === "awaiting_prices" ? `no data: ${whose()} hasn't priced it here yet` : "no data: no ask seen") : `lowest ask ${kinaText(x.price)} Kina · ${x.listings == null ? "listings: no data" : plural(x.listings, "listing")}`,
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
  for (const b of document.querySelectorAll("#i-days [data-days]")) b.setAttribute("aria-checked", String(Number(b.dataset.days) === it.days));
  const h = it.history && it.history.days === it.days ? it.history : null;
  const said = $("i-hist-said");
  said.className = "gk-note mk-said";
  said.hidden = false;
  $("i-days").hidden = !can("history");
  if (!can("history")) {
    said.textContent = "This source has no price history";
    $("i-hist").hidden = true;
    $("i-chart-note").textContent = "";
    return;
  }
  const e = it.historyError;
  if (it.askingHistory) said.textContent = it.retried ? `${whose()}'s price history was busy: asking once more…` : `Asking ${whose()} for the history…`;
  else if (it.askingWorlds && !h) said.textContent = "Asked after every world's asks";
  else if (e) {
    said.classList.add(h ? "warn" : "bad");
    let more = "";
    if (e.kind === "history_busy") more = it.retryAt ? `Asking once more at ${timeOfDay(it.retryAt)}` : it.retried ? "Still busy: try again in a while" : "";
    // (Refused with the every-world asks: said whole there, once.)
    if (e.kind === "refused" && heldStill(e) && it.worldsError && it.worldsError.kind === "refused") said.textContent = `Not asked: ${whose()} refused the request before it`;
    else refusalLine(said, e, more);
    if (!it.retry && canRetry(e)) said.append(" ", button("gk-btn small", "Try again", `Ask ${whose()} for this history again`, () => askHistory(it, true)));
  } else if (h && h.warning) {
    said.classList.add("warn");
    const more = [`This is the history as read ${agoText(h.fetched_ms, now)}`, it.retryAt ? `Asking once more at ${timeOfDay(it.retryAt)}` : ""].filter(Boolean).join(". ");
    refusalLine(said, refusal(h.warning), more);
  } else if (h) {
    const notes = [`On ${h.world_name || `world ${h.world}`}`, `read ${agoText(h.fetched_ms, now)}${h.cached ? " (kept from before)" : ""}`];
    if (h.truncated) notes.push(`${whose()} sent part of it only`);
    said.textContent = notes.join(", ");
  } else if (holdNow()) {
    said.classList.add("bad");
    refusalLine(said, holdNow());
  } else said.replaceChildren("Not asked yet ", button("gk-btn small", "Show the history", `Ask ${whose()} for this item's history`, () => askHistory(it, false)));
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
// figures don't hang on the chart (one is marked while the chart reads its ask).
const dayAndClock = (ms) => `${new Date(ms).toLocaleDateString([], { day: "numeric", month: "short" })} ${timeOfDay(ms)}`;
function drawPeriod(h) {
  $("i-period").replaceChildren(
    ...[["Lowest", h.lowest], ["Highest", h.highest], ["First", h.first], ["Last", h.last]].map(([label, a]) => {
      const tr = el("div", "gk-fig");
      tr.append(el("span", "", `${label} ask`));
      if (!a || a.price == null) {
        tr.append(el("b", "none", "no data"), el("small", "", "–"));
        return tr;
      }
      tr.append(el("b", "p-ask", kinaText(a.price)), el("small", "", a.at_ms != null ? dayAndClock(a.at_ms) : "–"), el("small", "", a.listings != null ? `${countText(a.listings)} listed` : "–"));
      // Marked when the chart reads it (or its hour).
      if (a.at_ms != null) tr.dataset.at = String(a.at_ms);
      if (a.at_ms != null) tr.title = `${dateAndTime(a.at_ms)}${a.listings != null ? ` · ${plural(a.listings, "listing")}` : ""}`;
      return tr;
    }),
  );
}

// The chart: one y axis of Kina, time along the bottom in local time. A2-Tracker sends the
// older part of a history as hourly rows and its latest asks one by one (its hours stop
// where those begin), so both are drawn: each hour's average lowest ask as a line, its
// lowest to highest as a band behind; the asks in no hour's row as steps (each ask held as
// a level, the jumps between them faint). Where hours or asks come too thick to draw one by
// one (closer than 3 px), they're folded: each few pixels' lowest to highest as the band,
// their average as the line. A gap (no ask) stays a gap. What's under the pointer (or picked
// with the arrow keys) is marked on the chart and read out under it.
//
// Zoom: the wheel zooms the time axis about the pointer (+ and - about what's read), a drag
// moves a zoomed chart along, a double click (or 0, or Reset) shows the whole period
// again. It only draws again what the page has, at most once a frame while the wheel or a
// drag moves, and nothing between; it never asks A2-Tracker anything. A new item, number of
// days or world starts from the whole period. With the pointer over the chart, every turn
// of the wheel is the chart's: it zooms if it can, and does nothing at the widest or the
// narrowest view; the window never scrolls under it. With the pointer off the chart, the
// wheel scrolls the window as anywhere else.
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, cls, attrs) {
  const e = document.createElementNS(SVG, tag);
  if (cls) e.setAttribute("class", cls);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v));
  return e;
}
const round = (n) => Math.round(n * 10) / 10;
let CH_H = 150;
const CH_PAD = { l: 44, r: 10, t: 8, b: 20 };
// Room for its letters, which go by the text size (these are at 14 px), and its height, which
// the sheet says (--chart-h): more in a wide window.
let chartUnit = 1;
function chartRoom(box) {
  if (typeof getComputedStyle !== "function") return;
  chartUnit = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 14) / 14;
  CH_H = Math.round((parseFloat(getComputedStyle(box).getPropertyValue("--chart-h")) || 150) * chartUnit);
  CH_PAD.l = Math.round(44 * chartUnit);
  CH_PAD.b = Math.round(20 * chartUnit);
}
// Marks closer together than this (px) are folded.
const FOLD_PX = 3;
let chartWidth = 0;
// The chart shown: its marks, the whole period and the view of it, what's being read.
let C = null;

function drawChart(h) {
  const box = $("i-chart");
  const W = Math.max(220, Math.floor(box.clientWidth || 320));
  chartWidth = W;
  chartRoom(box);
  // The same history drawn again at the same width (the window focused or shown again, the
  // worlds' answer, a star): the chart stays as it is, with its zoom, a drag under way, the
  // keys' focus and what's read (the period's rows, drawn anew, are marked again).
  if (C && C.h === h && C.W === W && C.H === CH_H && C.chart.parentElement === box) return markPeriod(C);
  const HOUR = 3_600_000;
  const runs = hourRuns(h.hours).map((run) => run.map((m) => ({ ...m, hour: true, listings: listingsIn(h.points, m.start, m.end) })));
  const hourly = runs.flat();
  const rolled = new Set(hourly.map((m) => m.start));
  const steps = stepRuns((h.points || []).filter((p) => p && typeof p.at_ms === "number" && !rolled.has(Math.floor(p.at_ms / HOUR) * HOUR)));
  const marks = [...hourly, ...steps.flat()].sort((a, b) => a.at - b.at);
  if (!marks.length) {
    if (C && C.frame) cancelAnimationFrame(C.frame);
    C = null;
    box.replaceChildren(el("p", "gk-note mk-no-chart", h.available === false ? `No history for this item on this world${h.availability ? ` (${h.availability})` : ""}` : "No asks seen in this time"));
    $("i-read").replaceChildren();
    $("i-zoom").hidden = true;
    $("i-chart-note").textContent = "";
    return;
  }
  const first = Math.min(...marks.map(markStart));
  const last = Math.max(...marks.map(markEnd));
  const from = Math.min(h.since_ms != null ? h.since_ms : first, first);
  const to = Math.max(h.until_ms != null ? h.until_ms : last, last, from + HOUR);
  const whole = { from, to };
  // The same item, days and world drawn again (a new width, a redraw): its zoom kept.
  const key = `${h.item}|${h.days}|${h.world}`;
  const view = C && C.key === key ? zoomClamp(C.view, whole) : { ...whole };
  if (C && C.frame) cancelAnimationFrame(C.frame);
  const chart = svg("svg", "", { viewBox: `0 0 ${W} ${CH_H}`, width: W, height: CH_H, role: "img", tabindex: 0 });
  const clip = svg("clipPath", "", { id: "ch-clip" });
  clip.append(svg("rect", "", { x: CH_PAD.l, y: 0, width: W - CH_PAD.l - CH_PAD.r, height: CH_H - CH_PAD.b + 1 }));
  const defs = svg("defs", "");
  defs.append(clip);
  const layer = svg("g", "");
  // What's under the pointer: a rule and a mark (and its figures read out below).
  const rule = svg("line", "ch-rule", { y1: CH_PAD.t, y2: CH_H - CH_PAD.b, visibility: "hidden" });
  const dot = svg("circle", "ch-mark", { r: 4, visibility: "hidden" });
  const hit = svg("rect", "ch-hit", { x: CH_PAD.l, y: 0, width: W - CH_PAD.l - CH_PAD.r, height: CH_H });
  chart.append(defs, layer, rule, dot, hit);
  const what = hourly.length ? (steps.length ? "an hour or an ask" : "an hour") : "an ask";
  const kinds = hourly.length ? (steps.length ? "Hourly, then seen," : "Hourly") : "Seen";
  C = { key, h, W, H: CH_H, runs, steps, marks, whole, view, chart, layer, rule, dot, at: -1, readT: null, gapAt: null, frame: 0, drag: null, what, kinds, folded: false };
  wireChart(C);
  box.replaceChildren(chart);
  paintChart(C);
  leaveChart(C);
}

// The grid, the axes and the series for the view, drawn again whole (the read mark moved).
function paintChart(c) {
  const { W, view: v } = c;
  const plotW = W - CH_PAD.l - CH_PAD.r;
  const shown = marksIn(c.marks, v.from, v.to);
  const span = priceSpan(shown) || priceSpan(c.marks);
  const yAxis = niceTicks(span.lo, span.hi, 4);
  const x = scaleLinear(v.from, v.to, CH_PAD.l, W - CH_PAD.r);
  const y = scaleLinear(yAxis.min, yAxis.max, CH_H - CH_PAD.b, CH_PAD.t);
  c.x = x;
  c.y = y;
  const parts = [];
  for (const val of yAxis.ticks) {
    parts.push(svg("line", "ch-grid", { x1: CH_PAD.l, x2: W - CH_PAD.r, y1: round(y(val)), y2: round(y(val)) }));
    const t = svg("text", "ch-label", { x: CH_PAD.l - 5, y: round(y(val)) + 3.5, "text-anchor": "end" });
    t.textContent = shortKina(val);
    parts.push(t);
  }
  for (const tk of timeTicks(v.from, v.to, Math.max(2, Math.floor(plotW / (70 * chartUnit))))) {
    parts.push(svg("line", "ch-grid", { x1: round(x(tk.at)), x2: round(x(tk.at)), y1: CH_PAD.t, y2: CH_H - CH_PAD.b }));
    const t = svg("text", "ch-label", { x: round(x(tk.at)), y: CH_H - 6 * chartUnit, "text-anchor": "middle" });
    t.textContent = tk.label;
    parts.push(t);
  }
  // The series, cut at the axes: the hours, then the asks seen one by one.
  const series = svg("g", "", { "clip-path": "url(#ch-clip)" });
  let folded = false;
  for (const run of [...c.runs, ...c.steps]) {
    const near = runNear(run, v.from, v.to);
    if (!near.length) continue;
    if (tooThick(run, v.from, v.to, plotW, FOLD_PX)) {
      folded = true;
      for (const f of foldRun(run, v.from, v.to, Math.ceil(plotW / FOLD_PX))) drawBand(series, f, x, y);
    } else if (near[0].hour) drawBand(series, near, x, y);
    else drawSteps(series, near, x, y, near[near.length - 1] === run[run.length - 1]);
  }
  c.folded = folded;
  c.layer.replaceChildren(...parts, series);
  const zoomed = zoomedIn(v, c.whole);
  c.chart.classList.toggle("zoomed", zoomed);
  c.chart.setAttribute("aria-label", `${c.kinds} lowest asks from ${dateAndTime(v.from)} to ${dateAndTime(v.to)}${zoomed ? ` (zoomed in: ${zoomSpanText(v.to - v.from)} of ${zoomSpanText(c.whole.to - c.whole.from)})` : ""}: point at it, or use the arrow keys, to read it; + and - zoom, 0 shows it all`);
  placeMark(c);
  drawZoomLine(c);
}

// Hours (or folded slices): the line through their averages, their band behind it.
function drawBand(g, run, x, y) {
  if (run.length === 1) {
    const m = run[0];
    g.append(
      svg("rect", "ch-band", { x: round(x(m.start)), y: round(y(m.highest)), width: Math.max(1, round(x(m.end) - x(m.start))), height: Math.max(1, round(y(m.lowest) - y(m.highest))) }),
      svg("line", "ch-line", { x1: round(x(m.start)), x2: round(x(m.end)), y1: round(y(m.average)), y2: round(y(m.average)) }),
    );
    return;
  }
  const top = run.map((m) => `${round(x(m.at))},${round(y(m.highest))}`);
  const bottom = run.map((m) => `${round(x(m.at))},${round(y(m.lowest))}`).reverse();
  g.append(svg("path", "ch-band", { d: `M${top.join("L")}L${bottom.join("L")}Z` }), svg("path", "ch-line", { d: `M${run.map((m) => `${round(x(m.at))},${round(y(m.average))}`).join("L")}` }));
}

// Asks: each held as a level till A2-Tracker next looked, the jumps between them faint.
// An ask with no sighting after it (the latest, or one alone) is a dot, not lost as a step of
// no width.
function drawSteps(g, run, x, y, withEnd) {
  let levels = "";
  let jumps = "";
  run.forEach((m, i) => {
    const x1 = round(x(Math.max(m.until, m.at)));
    const at = round(y(m.price));
    levels += `M${round(x(m.at))},${at}H${x1}`;
    if (run[i + 1]) jumps += `M${x1},${at}V${round(y(run[i + 1].price))}`;
  });
  if (jumps) g.append(svg("path", "ch-jump", { d: jumps }));
  g.append(svg("path", "ch-line", { d: levels }));
  const end = run[run.length - 1];
  if (withEnd && end.until === end.at) g.append(svg("circle", "ch-dot", { cx: round(x(end.at)), cy: round(y(end.price)), r: 2.5 }));
}

// The pointer, the wheel, a drag, a double click and the keys.
function wireChart(c) {
  const chart = c.chart;
  const plotW = c.W - CH_PAD.l - CH_PAD.r;
  // From the pointer's x on the page: the time under it, and how many ms a pixel is.
  const scale = () => {
    const r = chart.getBoundingClientRect();
    return { left: r.left, k: c.W / (r.width || c.W) };
  };
  const timeAt = (clientX) => {
    const s = scale();
    return c.view.from + (((clientX - s.left) * s.k - CH_PAD.l) / plotW) * (c.view.to - c.view.from);
  };
  const msPerPx = () => ((c.view.to - c.view.from) / plotW) * scale().k;
  chart.addEventListener("pointermove", (e) => {
    if (c.drag) {
      c.view = panBy(c.drag.view, c.whole, -(e.clientX - c.drag.x) * c.drag.ms);
      return repaint(c);
    }
    const t = Math.min(c.view.to, Math.max(c.view.from, timeAt(e.clientX)));
    const i = markAt(c.marks, t, 2 * msPerPx());
    if (i >= 0) readMark(c, i, t);
    else readGap(c, t);
  });
  chart.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !zoomedIn(c.view, c.whole)) return;
    c.drag = { x: e.clientX, view: c.view, ms: msPerPx() };
    chart.classList.add("dragging");
    if (chart.setPointerCapture && e.pointerId != null) chart.setPointerCapture(e.pointerId);
  });
  const drop = () => {
    c.drag = null;
    chart.classList.remove("dragging");
  };
  chart.addEventListener("pointerup", drop);
  chart.addEventListener("pointercancel", drop);
  chart.addEventListener("pointerleave", () => {
    if (!c.drag) leaveChart(c);
  });
  // Over the chart, every turn of the wheel is the chart's (the window never scrolls under
  // it): it zooms, or moves a zoomed chart along, if it can, and else does nothing.
  chart.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const was = c.view;
      // Sideways (or Shift and the wheel): along a zoomed chart.
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (zoomedIn(was, c.whole)) c.view = panBy(was, c.whole, d * (e.deltaMode === 1 ? 33 : 1) * msPerPx());
      } else if (e.deltaY) c.view = zoomAt(was, c.whole, wheelZoom(e.deltaY, e.deltaMode), timeAt(e.clientX));
      // At the widest or the narrowest (or an end, moving along): nothing to draw.
      if (Math.abs(c.view.from - was.from) < 1 && Math.abs(c.view.to - was.to) < 1) {
        c.view = was;
        return;
      }
      repaint(c);
    },
    { passive: false },
  );
  chart.addEventListener("dblclick", (e) => {
    e.preventDefault();
    resetZoom(c);
  });
  chart.addEventListener("blur", () => leaveChart(c));
  chart.addEventListener("focus", () => {
    if (c.at >= 0) return readMark(c, c.at);
    const shown = c.marks.map((m, i) => (markEnd(m) >= c.view.from && markStart(m) <= c.view.to ? i : -1)).filter((i) => i >= 0);
    readMark(c, shown.length ? shown[shown.length - 1] : c.marks.length - 1);
  });
  chart.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -c.marks.length, End: c.marks.length }[e.key];
    if (step != null) {
      e.preventDefault();
      readMark(c, (c.at < 0 ? c.marks.length - 1 : c.at) + step);
      // Read outside the view: the view moves to it.
      const m = c.marks[c.at];
      if (m.at < c.view.from || m.at > c.view.to) {
        const half = (c.view.to - c.view.from) / 2;
        c.view = zoomClamp({ from: m.at - half, to: m.at + half }, c.whole);
        repaint(c);
      }
      return;
    }
    const factor = { "+": 0.5, "=": 0.5, "-": 2, _: 2 }[e.key];
    if (factor) {
      e.preventDefault();
      const at = c.at >= 0 ? c.marks[c.at].at : c.gapAt != null ? c.gapAt : (c.view.from + c.view.to) / 2;
      c.view = zoomAt(c.view, c.whole, factor, at);
      return repaint(c);
    }
    if (e.key === "0") {
      e.preventDefault();
      resetZoom(c);
    }
  });
}

// Drawn again at the next frame, once however many wheel turns or drag moves came first.
function repaint(c) {
  if (c.frame) return;
  c.frame = requestAnimationFrame(() => {
    c.frame = 0;
    if (C === c) paintChart(c);
  });
}

function resetZoom(c) {
  if (!zoomedIn(c.view, c.whole)) return;
  c.view = { ...c.whole };
  repaint(c);
}

// `t`: the pointer's time (the mark and rule follow it along what's read); none: the keys'.
function readMark(c, i, t) {
  c.at = Math.max(0, Math.min(c.marks.length - 1, i));
  c.readT = t != null ? t : null;
  c.gapAt = null;
  placeMark(c);
  const m = c.marks[c.at];
  const listings = ["Listings", m.listings == null ? "no data" : countText(m.listings)];
  if (m.hour) readOut([["Hour", `${dateAndTime(m.start)}–${timeOfDay(m.end)}`], ["Average ask", kinaText(m.average)], ["Lowest to highest", `${kinaText(m.lowest)} – ${kinaText(m.highest)}`], listings]);
  else readOut([["Ask seen", dateAndTime(m.at)], ["Lowest ask", kinaText(m.price)], ["Held until", m.until > m.at ? (sameDay(m.at, m.until) ? timeOfDay(m.until) : dateAndTime(m.until)) : "its latest"], listings]);
  markPeriod(c);
}

// The period's lowest, highest, first or last ask, marked where it's the one read (or in
// the hour read).
function markPeriod(c) {
  const m = c.at >= 0 ? c.marks[c.at] : null;
  for (const tr of $("i-period").children) {
    const at = Number(tr.dataset.at);
    tr.classList.toggle("on", !!m && Number.isFinite(at) && tr.dataset.at !== "" && (m.hour ? at >= m.start && at < m.end : at === m.at));
  }
}

// A time with no ask: when, and the gap it's in.
function readGap(c, t) {
  c.at = -1;
  c.gapAt = t;
  placeMark(c);
  let before = null;
  let after = null;
  for (const m of c.marks) {
    if (markEnd(m) <= t && (!before || markEnd(m) > markEnd(before))) before = m;
    if (markStart(m) >= t && (!after || markStart(m) < markStart(after))) after = m;
  }
  const edge = (ms) => (sameDay(ms, t) ? timeOfDay(ms) : dateAndTime(ms));
  readOut([["Time", dateAndTime(t)], ["Lowest ask", null], ["No ask seen", `${before ? edge(markEnd(before)) : "the start"} – ${after ? edge(markStart(after)) : "now"}`], ["Listings", null]]);
  for (const tr of $("i-period").children) tr.classList.remove("on");
}

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// The read-out: four places, each a label and its figure, in the same place whatever is read.
function readOut(slots) {
  $("i-read").replaceChildren(
    ...slots.map(([label, value], i) => {
      const s = el("span", `r-slot r-${["when", "price", "range", "count"][i]}`);
      const dim = value == null || value === "no data";
      const v = el("span", dim ? "r-value none" : "r-value", value == null ? "none" : value);
      if (value != null) v.title = value;
      s.append(el("span", "r-label", label), v);
      return s;
    }),
  );
}

// Nothing read: how to read it. (By the keys, and how to zoom and show it all again: in how
// it's drawn, under it.)
function leaveChart(c) {
  c.at = -1;
  c.gapAt = null;
  placeMark(c);
  $("i-read").replaceChildren(el("span", "r-hint", `Point at the chart to read ${c.what}.`));
  for (const tr of $("i-period").children) tr.classList.remove("on");
}

// The rule and the mark where what's read is: under the pointer, along the hour or held ask
// it reads; read with the keys, at its own time; either kept to the part of it in view
// (hidden only when none of it is).
function placeMark(c) {
  const m = c.at >= 0 ? c.marks[c.at] : null;
  let t = c.gapAt;
  if (m) {
    const lo = Math.max(markStart(m), c.view.from);
    const hi = Math.min(markEnd(m), c.view.to);
    const want = c.readT != null ? c.readT : m.at;
    t = lo <= hi ? Math.min(hi, Math.max(lo, want)) : null;
  }
  const shown = t != null && t >= c.view.from && t <= c.view.to;
  const px = shown ? round(c.x(t)) : 0;
  c.rule.setAttribute("x1", px);
  c.rule.setAttribute("x2", px);
  c.rule.setAttribute("class", m ? "ch-rule" : "ch-rule gap");
  c.rule.setAttribute("visibility", shown ? "visible" : "hidden");
  if (m && shown) {
    c.dot.setAttribute("cx", px);
    c.dot.setAttribute("cy", round(c.y(m.hour ? hourLineAt(c, m, t) : m.price)));
  }
  c.dot.setAttribute("visibility", m && shown ? "visible" : "hidden");
}

// Where an hour's line is at `t`: through each hour's average at its middle, straight
// between the hours of a run (as drawn); an hour alone is level.
function hourLineAt(c, m, t) {
  const run = c.runs.find((r) => r.includes(m));
  const i = run ? run.indexOf(m) : -1;
  const o = i < 0 ? null : t < m.at ? run[i - 1] : t > m.at ? run[i + 1] : null;
  if (!o || c.folded) return m.average;
  return m.average + ((o.average - m.average) * (t - m.at)) / (o.at - m.at);
}

// Under the read-out, zoomed in: what span is shown, and Reset. Then what's drawn.
function drawZoomLine(c) {
  const v = c.view;
  const zoomed = zoomedIn(v, c.whole);
  $("i-zoom").hidden = !zoomed;
  $("i-zoom-said").textContent = zoomed ? `Showing ${dateAndTime(v.from)} – ${sameDay(v.from, v.to) ? timeOfDay(v.to) : dateAndTime(v.to)}: ${zoomSpanText(v.to - v.from)} of ${zoomSpanText(c.whole.to - c.whole.from)}` : "";
  const h = c.h;
  const kind = h.market_kind === "kina-chests" ? " Kina chests are a market of their own." : "";
  const notes = [];
  if (c.runs.length) notes.push("The line: each hour's average lowest ask; the band: the hour's lowest to highest");
  if (c.steps.length) notes.push(c.runs.length ? `The steps: its latest asks, as ${whose()} saw each, held until it next looked` : `Each step: the lowest ask as ${whose()} saw it, held until it next looked`);
  if (c.folded) notes.push("Where too thick to draw one by one: their lowest to highest as a band, their average as the line (zoom in to see each)");
  $("i-chart-note").textContent = `${notes.join(". ")}. A gap: no ask seen then. In your local time.${kind} To read it, point at it, or go to it and use the arrow keys. Over it the wheel zooms it (not the page), as do + and −. Drag to move, double-click or 0 for it all.`;
}

$("i-zoom-reset").addEventListener("click", () => {
  if (C) resetZoom(C);
});

// The chart is drawn again only when the window's width changes it (not on every frame).
let chartTimer = null;
new ResizeObserver(() => {
  clearTimeout(chartTimer);
  chartTimer = setTimeout(() => {
    const it = P.item;
    const h = it && it.history && it.history.days === it.days ? it.history : null;
    // (None while its part isn't the one shown.)
    if (h && P.view === "item" && $("i-chart").clientWidth && Math.abs($("i-chart").clientWidth - chartWidth) > 4) drawChart(h);
  }, 150);
}).observe($("i-chart"));

// ---- whose prices, and their page

function drawCredit() {
  const item = LIST_TABS.includes(tab) && P.view === "item" && P.item ? P.item.item : null;
  const held = item != null ? null : wmTab() ? boardHeld() : dropsTab() ? dropsHeld() : kinaTab() ? kinaHeld() : P.list;
  const delay = (held && held.delay_s) || (setup && setup.prices && setup.prices.delay_s) || 300;
  const s = site();
  const elsewhere = s.id !== priceSource().id && (item != null || !ownTab()) ? `. Items open on ${s.name}; the prices are ${whose()}'s` : "";
  const b = $("credit-link");
  const link = (text) => b.replaceChildren(GCKit.icon("out", "small"), text);
  // Yours: nobody's page to go to. Another source than A2-Tracker: its own line, and its page for
  // what's shown as its answer gives it, else the one it's given with (setup).
  if (!isA2T()) {
    const src = priceSource();
    const it = item != null ? P.item : null;
    const to = !src.online ? null : (it ? (it.worlds && it.worlds.link) || (it.history && it.history.link) || it.row.link : held && held.link) || (setup && setup.prices && setup.prices.link) || null;
    const late = src.online ? (held && held.delay_s) || (setup && setup.prices && setup.prices.delay_s) : null;
    $("credit-said").textContent = src.online ? `Prices: ${src.credit}${late ? `, ${Math.round(late / 60)} min behind` : ""}${elsewhere}` : `${src.name}: ${src.credit}`;
    b.hidden = !to;
    link(it ? `This item on ${src.name}` : src.name);
    b.title = to ? `Opens ${to} in your browser: ${src.name}'s own page for what's shown` : "";
    b.onclick = to ? () => openLink({ url: to, host: src.host }) : null;
    return;
  }
  b.hidden = false;
  const credit = item != null ? "Prices: A2-Tracker's public view. Lowest asks, not sales" : wmTab() ? "Prices: A2-Tracker's World Market board. Lowest asks, not sales" : dropsTab() ? "Drops: A2-Tracker's market drops feed. Asks, not sales" : "Prices: A2-Tracker's public view. Lowest asks, not sales";
  // (On an item, the question its asks leave, "what did it last sell for?", is answered under
  // its ask, #i-sold-note: in the game.)
  $("credit-said").textContent = `${credit}, ${Math.round(delay / 60)} min behind${elsewhere}`;
  // Kina: A2-Tracker's own page comparing the chests.
  if (kinaTab()) {
    link("A2-Tracker's Kina pricing");
    b.title = `Opens ${A2T_KINA} in your browser: A2-Tracker's own page comparing the Kina chests`;
    b.onclick = () => openLink({ url: A2T_KINA, host: "a2-tracker.com" });
    return;
  }
  // World Market's board: A2-Tracker's own World Market page; Drops': its market deals.
  if (wmTab() && item == null) {
    link("A2-Tracker's World Market");
    b.title = `Opens ${A2T_WORLD_MARKET} in your browser: A2-Tracker's own World Market page`;
    b.onclick = () => openLink({ url: A2T_WORLD_MARKET, host: "a2-tracker.com" });
    return;
  }
  if (dropsTab() && item == null) {
    link("A2-Tracker's market deals");
    b.title = `Opens ${A2T_MARKET_DEALS} in your browser: A2-Tracker's own page of the market drops`;
    b.onclick = () => openLink({ url: A2T_MARKET_DEALS, host: "a2-tracker.com" });
    return;
  }
  // The favourites' page there: its whole catalogue (A2-Tracker's address takes no IDs).
  const url = item != null ? a2tItemLink(item) : P.list && !P.asking && P.list.link ? P.list.link : a2tListLink(P.ask.favourites ? { ...P.ask, page: 1, priced: "all" } : P.ask);
  link(item != null ? "This item on A2-Tracker" : "A2-Tracker");
  b.title = item == null && P.ask.favourites ? `Opens ${url} in your browser: A2-Tracker's own list (its page can't be opened on your favourites alone)` : `Opens ${url} in your browser: A2-Tracker's own page for what's shown`;
  b.onclick = () => openLink({ url, host: "a2-tracker.com" });
}

const BACK = { favourites: ["Favourites", "Back to your favourites (Esc)"], worldmarket: ["World Market", "Back to the World Market board (Esc)"], drops: ["Drops", "Back to the drops (Esc)"] };
function drawBack() {
  const [back, backTitle] = BACK[listMode] || ["Search", "Back to the list (Esc)"];
  $("i-back").replaceChildren(GCKit.icon("back"), back);
  $("i-back").title = backTitle;
}
function drawPrices() {
  // (Off, or "Your prices": the app's own items, or one of them.)
  if (!pricesOn()) return drawMarket();
  const world = shownWorld();
  // (A part the source hasn't got is said in its tab's place: drawInstead.)
  const lacks = !!tabLacks();
  drawWorld();
  $("wm").hidden = true;
  $("drops").hidden = true;
  if (kinaTab()) {
    $("p-list").hidden = true;
    $("p-item").hidden = true;
    frame(false);
    if (!lacks) drawKina();
    drawCredit();
    return;
  }
  drawFilters();
  // (An item opened from a drop is on the drop's world, whatever world is shown.)
  const item = P.view === "item" && !!P.item && (world != null || dropsTab());
  frame(item);
  $("p-list").hidden = item || ownTab() || !can("list");
  $("p-item").hidden = !item;
  $("wm").hidden = item || !wmTab() || lacks;
  $("drops").hidden = item || !dropsTab() || lacks;
  drawBack();
  if (lacks || !can("list")) for (const id of ["p-pages", "wm-pages"]) $(id).hidden = true;
  if (item) drawItem();
  else if (lacks) return drawCredit();
  else if (wmTab()) drawBoard();
  else if (dropsTab()) drawDrops();
  else if (!can("list")) drawOwnItems();
  else drawPriceList();
  drawCredit();
}

// ---------------------------------------------------------------- Kina: the Kina chests

// The chests' list on the world shown (the app asks for the three by their IDs, by name,
// whatever their ask): asked when the tab is opened with no answer for this world under 5
// minutes old, on ↻ (the app's kept answer within 5 minutes), and when another world is
// picked here; never at load, while hidden, or on a timer. `asking`: the world being asked
// for; a later ask (another world) makes an earlier answer stale.
const KINA_FRESH_MS = 300_000;
const K = { answer: null, error: null, asking: null, seq: 0 };
const kinaChests = () => (setup && setup.prices && Array.isArray(setup.prices.chests) ? setup.prices.chests : null);

function askKina() {
  const world = shownWorld();
  if (!pricesOn() || !can("chests")) return drawMarket();
  if (world == null || !canAsk()) return drawKina();
  if (K.asking === world) return;
  const mine = ++K.seq;
  K.asking = world;
  drawKina();
  askPrices("market_prices", { ask: { world, chests: true } }).then(
    (answer) => {
      if (mine !== K.seq) return;
      K.asking = null;
      K.answer = landed(answer);
      K.error = null;
      if (kinaTab()) drawKina();
    },
    (e) => {
      if (mine !== K.seq) return;
      K.asking = null;
      const r = refusal(e);
      r.world = world;
      K.error = r;
      if (r.kind === "off") saidOff();
      if (r.kind === "no_world") setup.prices.shown = null;
      if (kinaTab()) drawMarket();
    },
  );
}

// The answer held for the world shown, if any (another world's is never shown as this one's).
const kinaHeld = () => (K.answer && K.answer.world === shownWorld() ? K.answer : null);

// Kina opened: asked for unless the answer held for this world is under 5 minutes old (or
// what came back last can't be asked again yet).
function kinaOpened() {
  const held = kinaHeld();
  if (held && !held.warning && Date.now() - (held.fetched_ms || 0) < KINA_FRESH_MS) return;
  if (K.error && K.error.world === shownWorld() && !canRetry(K.error)) return;
  askKina();
}

// Another world picked in Kina: its chests are asked for.
function kinaWorldChanged() {
  drawWorld();
  askKina();
}

$("k-again").addEventListener("click", () => askKina());

// What a million Kina costs, as the tab says it: "171.00", with the answer's currency when
// it names one.
const perMillionText = (x100, currency) => `${hundredthsText(x100)}${currency ? ` ${currency}` : ""}`;

function kinaRow(c, now, after) {
  const li = el("li", `mk-krow ${c.state}${c.cheapest ? " cheapest" : ""}`);
  const name = c.name || `Kina chest: ${whole(c.kinah)} Kina`;
  const head = el("div", "mk-khead");
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name gk-cut", c.item, name, c.grade), el("span", "gk-note", `Holds ${whole(c.kinah)} Kina`));
  head.append(itemIcon(c.item, name, c.grade), what);
  // What a million Kina costs in it: the cheapest's leads; and how it compares, in a word.
  const fig = el("div", `gk-fig mk-kfig${c.cheapest ? " lead" : ""}`);
  if (c.state === "none") fig.append(el("b", "mk-kper none", "no data"));
  else {
    const per = el("b", "mk-kper", hundredthsText(c.perMillionX100));
    if (c.currency) per.append(el("span", "mk-unit", ` ${c.currency}`));
    fig.append(per);
  }
  fig.append(el("span", "", " per 1M Kina"));
  const mark = el("div", "mk-kmark");
  if (c.cheapest) mark.append(el("span", "gk-tag fill mk-kbest", "Cheapest"));
  else if (c.overPct != null) mark.append(el("span", "gk-tag mk-kover", `${pctText(c.overPct)} over the cheapest`));
  else if (c.state === "stale") mark.append(el("span", "gk-tag gold", "Stale, not compared"));
  else if (c.state === "none") mark.append(el("span", "gk-tag", "Not compared"));
  li.append(head, fig, mark);
  // Its ask, listings and when seen (stale marked); then its World Market pool, if given.
  const seen = agoText(c.observed_ms, now);
  const facts = el("div", "mk-kfacts");
  const fact = (label, value, cls) => {
    const row = el("div", "gk-row" + (cls ? ` ${cls}` : ""));
    row.append(el("span", "gk-note", label), " ", el("span", "gk-value", value));
    facts.append(row);
  };
  fact("Ask", c.state === "none" ? "no ask seen" : `${kinaText(c.ask)}${c.currency ? ` ${c.currency}` : ""}`);
  fact("Listed", c.listings == null ? "no data" : countText(c.listings));
  if (c.state !== "none") fact("Seen", seen || "not known", c.state === "stale" ? "stale" : "");
  if (c.pool) {
    const p = c.pool;
    const of = (x100) => (x100 == null ? "no data" : perMillionText(x100, c.currency));
    fact("World Market pool, lowest per 1M", of(p.cheapestX100), "mk-kpool");
    fact("World Market pool, median per 1M", of(p.medianX100), "mk-kpool");
    if (p.servers != null) fact("Servers with an ask", whole(p.servers), "mk-kpool");
  }
  li.append(facts);
  if (c.state === "stale") li.append(el("p", "gk-note stale", c.observed_ms == null ? "Stale: not known when it was seen, so it's left out of the comparison." : `Stale: seen over ${Math.round(after / 60)}m ago, so it's left out of the comparison.`));
  li.title = [
    `${name} · ID ${c.item} · holds ${whole(c.kinah)} Kina`,
    c.state === "none" ? "no data: no ask seen" : `lowest ask ${kinaText(c.ask)}${c.currency ? ` ${c.currency}` : ` (${whose()} doesn't name the currency)`} · per 1,000,000 Kina: ${kinaText(c.ask)} × 1,000,000 ÷ ${whole(c.kinah)} = ${hundredthsText(c.perMillionX100)}`,
    c.observed_ms ? `seen ${new Date(c.observed_ms).toLocaleString()}` : "",
    c.cheapest ? "the cheapest a million Kina comes in" : c.overPct != null ? `a million Kina costs ${pctText(c.overPct)} more in it than in the cheapest` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return li;
}

function drawKina() {
  const world = shownWorld();
  const now = Date.now();
  const A = kinaHeld();
  const asking = K.asking != null && K.asking === world;
  const e = K.error && K.error.world === world ? K.error : null;
  $("kina").classList.toggle("asking", asking);
  // The line over the chests: the world, when read; ↻ once there's an answer or a refusal.
  $("k-again").hidden = world == null || (!A && !e) || (!!e && heldStill(e));
  $("k-line").hidden = !A && $("k-again").hidden;
  const warn = $("k-warn");
  warn.replaceChildren();
  warn.hidden = true;
  warn.classList.remove("bad");
  if (e && A) refusalLine(warn, e, "The chests below are as read before");
  else if (A && A.warning) refusalLine(warn, refusal(A.warning), `These are the chests as read ${agoText(A.fetched_ms, now)}`);
  const after = (A && A.stale_after_s) || (setup && setup.prices && setup.prices.stale_after_s) || 900;
  const k = A ? kinaPricing(A.items, kinaChests(), now, after) : null;
  keepFocus(() => $("k-rows").replaceChildren(...(k ? k.chests.map((c) => kinaRow(c, now, after)) : [])));
  sayStatus("k-status", A ? `A million Kina on ${A.world_name || `world ${A.world}`}` : "", k && k.mixed ? "These asks aren't all in one market and currency, so none is named the cheapest" : "", A ? (asking ? askingSaid() : readSaid(A, now)) : "");
  // Nothing to show: say why, with what can be done.
  const wName = (worldOf(world) || {}).name || "this world";
  if (world == null) sayEmpty("k-empty", "Pick a world", "The Kina chests' asks are a world's own. The list of worlds is at the top.");
  else if (e && !A) sayRefused("k-empty", e, () => askKina());
  else if (!A && asking) sayEmpty("k-empty", askingSaid(), `The three Kina chests on ${wName}.`);
  else if (!A && holdNow()) sayRefused("k-empty", holdNow());
  else if (!A) sayEmpty("k-empty", "Not read yet", `The three Kina chests on ${wName}, by what a million Kina costs in each: asked of ${whose()} when you open this tab, in one request.`, [mainMove("Show the chests' asks", `Ask ${whose()} for the Kina chests' asks on this world`, () => askKina())]);
  else sayEmpty("k-empty");
  // How it's worked out, and in what.
  const notes = [];
  if (k && k.compared && !k.currency) notes.push(`${whose()}'s answer doesn't name the currency the chests sell for, so none is named here.`);
  if (k) notes.push("Per 1M Kina: the lowest ask × 1,000,000 ÷ the Kina the chest holds, worked out exactly and rounded half up to a hundredth. The cheapest is found on the exact figures, and the others' difference from it rounded half up to a tenth of a percent.", `An ask seen over ${Math.round(after / 60)} minutes ago is shown, marked stale and left out of the comparison, as is a chest with no ask (no data).`);
  $("k-note").textContent = notes.join(" ");
  $("k-more").hidden = !notes.length;
}

// ---------------------------------------------------------------- World Market: the board

// The world shown's World Market board, A2-Tracker's: every item it tracks there, with the
// world's lowest ask, the World Market's own, and the asks on the World Market pool's worlds,
// the region's and every world's; and the World Market's terms (its fees among them, as
// given: none is the app's own). One request, asked when the tab is opened with no answer for
// the world under 5 minutes old, on ↻ and on another world picked here; never at load, while
// hidden, or on a timer. Sorting, filtering, searching and paging it ask nothing: the whole
// board is in the page (boardView). `asking`: the world being asked for; a later ask makes an
// earlier answer stale.
const BOARD_FRESH_MS = 300_000;
const B = { answer: null, error: null, asking: null, seq: 0, scroll: 0 };
// What's shown of it: the way, the basis, the least servers and the order kept between runs;
// the rest for this run.
const BV = {
  direction: stored("market-board-direction") === "in" ? "in" : "out",
  basis: ["world", "median"].includes(stored("market-board-basis")) ? stored("market-board-basis") : "auto",
  least: /^\d{1,2}$/.test(stored("market-board-least") || "") ? Number(stored("market-board-least")) : 3,
  category: "",
  grade: "",
  q: "",
  minProfit: null,
  mine: false,
  sort: BOARD_SORTS[stored("market-board-sort")] ? stored("market-board-sort") : "profit",
  dir: stored("market-board-dir") === "asc" ? "asc" : "desc",
  page: 1,
};
const BOARD_LEAST = 3;
let boardFiltersOpen = stored("market-board-filters") === "1";
// What's typed in a filter's box when it isn't a figure.
let boardWhy = null;

function askBoard() {
  const world = shownWorld();
  if (!pricesOn() || !can("board")) return drawMarket();
  if (world == null || !canAsk()) return drawBoard();
  if (B.asking === world) return;
  const mine = ++B.seq;
  B.asking = world;
  drawBoard();
  askPrices("market_board", { world }).then(
    (answer) => {
      if (mine !== B.seq) return;
      B.asking = null;
      if (!answer || !B.answer || B.answer.world !== answer.world) BV.page = 1;
      B.answer = landed(answer);
      B.error = null;
      if (wmTab() && P.view === "list") {
        $("wm-box").scrollTop = 0;
        drawBoard();
        drawCredit();
      }
    },
    (e) => {
      if (mine !== B.seq) return;
      B.asking = null;
      const r = refusal(e);
      r.world = world;
      B.error = r;
      if (r.kind === "off") saidOff();
      if (r.kind === "no_world") setup.prices.shown = null;
      if (wmTab()) drawMarket();
    },
  );
}

// The board held for the world shown, if any (another world's is never shown as this one's).
const boardHeld = () => (B.answer && Array.isArray(B.answer.rows) && B.answer.world === shownWorld() ? B.answer : null);

// World Market opened (or back to it from an item): asked for unless the board held for this
// world is under 5 minutes old (or what came back last can't be asked again yet).
function boardOpened() {
  const held = boardHeld();
  if (held && !held.warning && Date.now() - (held.fetched_ms || 0) < BOARD_FRESH_MS) return drawBoard();
  if (B.error && B.error.world === shownWorld() && !canRetry(B.error)) return drawBoard();
  askBoard();
}

$("wm-again").addEventListener("click", () => askBoard());

// The columns: each sorts the whole board (nothing asked); again, the other way.
const BOARD_COLUMNS = [
  ["", null, "h-icon"],
  ["Item", "name", "h-name"],
  ["Profit", "profit", "h-profit"],
  ["%", "pct", "h-pct"],
  ["Yours", "yours", "h-yours"],
  ["Pool med.", "median", "h-med"],
  ["WM ask", "wm", "h-wm"],
  ["Cheaper", "cheaper", "h-cheaper"],
  ["Pool low", "cheapest", "h-low"],
  ["Place", "place", "h-place"],
  ["Region", "region", "h-region"],
  ["All", "global", "h-global"],
];
const BOARD_SAID = {
  name: "name",
  profit: "the estimated profit",
  pct: "the estimated profit in percent",
  yours: "your world's lowest ask",
  median: "the pool's median ask",
  wm: "the World Market's own lowest ask",
  cheaper: "where it's cheaper to buy (your ask less the World Market's)",
  cheapest: "the pool's lowest ask",
  place: "your ask's place in the pool",
  region: "the region's median ask",
  global: "every world's median ask",
};
const BOARD_FIRST = { name: "asc", profit: "desc", pct: "desc", yours: "asc", median: "asc", wm: "asc", cheaper: "desc", cheapest: "asc", place: "asc", region: "asc", global: "asc" };
const BOARD_BASIS_SAID = { world: "the World Market's own lowest ask", median: "the pool's median ask" };

function drawBoardColumns() {
  keepFocus(() =>
    $("wm-cols").replaceChildren(
      ...BOARD_COLUMNS.map(([label, key, cls]) => {
        if (!key) return el("span", cls);
        const on = BV.sort === key;
        return columnHead(cls, label, `wcol:${key}`, on, BV.dir, BOARD_SAID[key], `Sort the whole board by ${BOARD_SAID[key]}${on ? " the other way" : ""} (nothing is asked)`, () => sortBoard(key));
      }),
    ),
  );
}
function sortBoard(key) {
  BV.dir = BV.sort === key ? (BV.dir === "asc" ? "desc" : "asc") : BOARD_FIRST[key] || "asc";
  BV.sort = key;
  BV.page = 1;
  store("market-board-sort", key);
  store("market-board-dir", BV.dir);
  drawBoard();
}

// A board's or a drop's item: its page on A2-Tracker (where these prices are from), and its ID
// to copy.
function a2tActs(item, name, link) {
  const url = link || (isA2T() ? a2tItemLink(item) : null);
  const what = name || `item ${item}`;
  const go = signButton("mk-go", "out", `open ${what} on ${whose()}`, url ? `Opens ${url} in your browser: ${what} on ${whose()}` : "", () => openLink({ url, host: priceSource().host, why: "No page for it" }));
  go.disabled = !url;
  go.dataset.focus = `go:${item}`;
  const acts = el("div", "mk-acts");
  acts.append(go, idButton(item, name, true), nameButton(item, name, true));
  return acts;
}

// A world as the board names it (an ID's text): the app's name for it, if it knows it.
const worldText = (s) => (s == null ? null : (worldOf(Number(s)) || {}).name || String(s));

// An item of the board, as the item view takes it: its world's ask is the board's own.
function boardItemRow(r) {
  const y = r.yours || {};
  return { item: r.item, name: r.name, app_name: r.app_name, grade: r.grade, grade_class: r.grade_class, category: r.category, sub_category: r.sub_category, price: y.price ?? null, listings: y.listings ?? null, observed_ms: y.observed_ms ?? null, status: null, market_kind: r.market_kind, link: r.link };
}
function openBoardItem(r, world) {
  B.scroll = $("wm-box").scrollTop;
  openItem(boardItemRow(r), false, world);
}

// A row of the board, two lines. Line one: the star, the pin, the item (its icon, its name in
// its grade's colour, as wide as the row lets it be), the columns the window has room for
// (the estimate and its percentage always; then your ask and the pool's median; then the World
// Market's ask and where it's cheaper; then the pool's lowest, your place in the pool, the
// region's and every world's medians), its links. Line two, the same figures run together
// (CSS shows there only those with no column; the rest are hidden but read), the estimate
// first, then "from a stale ask" when it rests on one. The columns are short (a million and
// up to three figures: "12.3M") and hidden from a screen reader: line two has every figure
// exact, with its name, and what makes an ask stale in words; it's what a screen reader
// reads, and it shows whole (every figure, the name unwrapped) while the row has the
// keyboard's focus. "no data" where there's nothing to go on, never 0. A stale ask (your
// world's, the World Market's) is marked as Search marks one (the warning colour and "!"),
// still shown and counted; an estimate from one is set in italics. Every figure in full in
// the tooltip. A click opens the item, as in Search; the link is its page on A2-Tracker.
function boardRow(r, f, A, now) {
  const li = el("li", "mk-prow mk-brow gk-r" + (f.chest ? " chest" : "") + (f.estStale ? " on-stale" : ""));
  const name = f.name;
  li.append(star(r.item, name), pinButton(r.item, name));
  const main = el("button", "mk-prow-main gk-pick");
  main.type = "button";
  main.dataset.focus = `wrow:${r.item}`;
  main.append(itemIcon(r.item, name, r.grade_class));
  const cell = el("span", "c-name");
  cell.append(nameEl("mk-name gk-cut", r.item, name, r.grade_class));
  main.append(cell);
  // The stale mark: the warning colour (the caller's class) and "!" in a place of its own,
  // never cut with the figure.
  const marked = (node, stale) => {
    if (stale) node.append(el("span", "mk-stale-mark", "!"));
    return node;
  };
  const dim = f.estStale ? " on-stale" : "";
  const fig = (cls, v, text, stale) => {
    const node = el("span", `${cls} gk-num` + (v == null ? " none" : stale ? " stale" : ""));
    node.append(el("span", "mk-fig", v == null ? "no data" : text));
    node.setAttribute("aria-hidden", "true");
    return marked(node, stale && v != null);
  };
  main.append(
    fig("c-profit main" + (f.profit != null && f.profit < 0 ? " loss" : f.profit > 0 ? " gain" : "") + dim, f.profit, columnKinaText(f.profit, true)),
    fig("c-pct" + (f.pct > 0 ? " gain" : "") + dim, f.pct, columnPctText(f.pct)),
    fig("c-yours", f.yours, columnKinaText(f.yours), f.yoursStale),
    fig("c-med", f.median, columnKinaText(f.median)),
    fig("c-wm", f.wm, columnKinaText(f.wm), f.wmStale),
    fig("c-cheaper", f.cheaper, f.cheaper),
    fig("c-low", f.cheapest, columnKinaText(f.cheapest)),
    fig("c-place", f.placeText, f.placeText),
    fig("c-region", f.region, columnKinaText(f.region)),
    fig("c-global", f.global, columnKinaText(f.global)),
  );
  // Why an ask is stale, in words (a screen reader doesn't say "!"): when it was seen, or
  // that it isn't known.
  const staleSaid = (ms) => ` (stale: ${ms != null ? `seen ${agoText(ms, now) || "a while ago"}` : "not known when seen"})`;
  const sub = el("span", "mk-bsub gk-note");
  const bit = (cls, text, stale, seen) => {
    const [word, n] = Array.isArray(text) ? text : [text];
    const made = el("span", cls + (stale ? " stale" : ""), word);
    if (Array.isArray(text)) {
      // As short as a column has it; exact to a reader, and on the keyboard's row (market.css).
      const exact = el("span", "mk-exact", kinaText(n));
      exact.dataset.short = columnKinaText(n);
      made.append(exact);
    }
    const node = marked(made, stale);
    if (stale && seen !== undefined) node.append(staleSaid(seen));
    sub.append(node);
  };
  bit("s-est", f.chest ? "Profit: no estimate" : `Profit ${signedKinaText(f.profit)}${f.pct != null ? ` (${pctText(f.pct)})` : ""}`);
  if (f.estStale) bit("s-stale stale", "From a stale ask");
  if (f.chest) bit("s-chest", "Kina chest: not in Kina");
  bit("s-yours", `Yours ${kinaText(f.yours)}`, f.yoursStale && f.yours != null, f.yoursSeen);
  bit("s-med", `Pool med. ${kinaText(f.median)}`);
  bit("s-wm", ["WM ", f.wm], f.wmStale && f.wm != null, f.wmSeen);
  bit("s-cheaper", `Cheaper: ${f.cheaper || "no data"}`);
  bit("s-low", ["Pool low ", f.cheapest]);
  bit("s-place", `Place: ${f.placeText || "no data"}`);
  bit("s-region", ["Region ", f.region]);
  bit("s-global", ["All ", f.global]);
  main.append(sub);
  const y = r.yours || {};
  const w = r.world || {};
  // When an ask was seen, and if it's stale (the words Search's rows use, with the
  // answer's own stale time).
  const seenSaid = (ms, stale) => (ms != null ? ` · seen ${new Date(ms).toLocaleString()}${stale ? ` · stale: seen over ${staleAfterWords(A.stale_after_s)} ago` : ""}` : stale ? " · stale: not known when it was seen" : "");
  main.title = [
    `${name}${r.app_name && r.app_name !== r.name ? ` (in the app: ${r.app_name})` : ""} · ID ${r.item}`,
    [r.category, r.sub_category, r.grade].filter(Boolean).join(" · "),
    `your world's lowest ask: ${kinaText(f.yours)}${isAmount(y.listings) ? ` (${plural(y.listings, "listing")})` : ""}${f.yours != null ? seenSaid(f.yoursSeen, f.yoursStale) : ""}`,
    `the World Market's own lowest ask: ${kinaText(f.wm)}${isAmount(w.listings) ? ` (${plural(w.listings, "listing")})` : ""}${f.wm != null ? seenSaid(f.wmSeen, f.wmStale) : ""}${f.cheaper ? ` · cheaper to buy: ${f.cheaper}` : ""}`,
    r.group ? `its pool (${f.servers == null ? "no data" : plural(f.servers, "world")} with an ask): lowest ${kinaText(f.cheapest)}${f.cheapestServer ? ` on ${worldText(f.cheapestServer)}` : ""} · median ${kinaText(f.median)} · highest ${kinaText(r.group.max)}${r.group.max_server ? ` on ${worldText(r.group.max_server)}` : ""}` : "its pool: no data",
    `your ask's place in the pool: ${f.placeText || "no data"}`,
    `the region's median ${kinaText(f.region)} · every world's median ${kinaText(f.global)}`,
    f.chest
      ? "a Kina chest: its asks aren't in Kina (a market of its own), so no estimate is made"
      : `estimate (${BV.direction}, by ${BOARD_BASIS_SAID[f.basis]}): ${signedKinaText(f.profit)}${f.pct != null ? ` (${pctText(f.pct)})` : ""}: from asks, not sales${f.estStale ? " · from a stale ask: it may have sold or changed since" : ""}`,
    "click to see it on every world, and its history",
  ]
    .filter(Boolean)
    .join("\n");
  main.addEventListener("click", () => openBoardItem(r, A.world));
  li.append(main, a2tActs(r.item, r.app_name || r.name, r.link));
  return li;
}

// Over the board: its World Market pool, whether the World Market is open (or when it opens) and
// its fee, as three facts; in full words, with the estimate's basis, in their tooltip.
const ratePct = (r) => (r && Number.isSafeInteger(r.ppm) ? `${r.ppm / 10_000}%` : null);
function drawBoardPool(A) {
  const box = $("wm-pool");
  box.hidden = !A;
  if (!A) return box.replaceChildren();
  const t = A.terms || {};
  const pool = A.pool_label || (A.pool_id ? `Pool ${A.pool_id}` : "Not named");
  const fee = ratePct(t.fee_rate);
  const mine = ratePct(t.server_fee_rate);
  const facts = [
    [pool, `World Market pool${A.pool_servers != null ? `, ${plural(A.pool_servers, "world")}` : ""}`],
    [t.open === true ? "Open" : t.open === false ? "Not open yet" : "Not said", t.open !== true && t.opens_at ? `World Market, opens ${t.opens_at}` : "World Market"],
    [fee || "Not given", `Its fee${mine ? `, yours ${mine}` : ""}`],
  ];
  box.replaceChildren(
    ...facts.map(([main, word]) => {
      const f = el("div", "gk-fig");
      f.append(el("b", "", main), " ", el("span", "", word));
      return f;
    }),
  );
  const worlds = (A.pool_worlds || []).map((w) => w.name || w.label || (w.world != null ? `world ${w.world}` : "")).filter(Boolean).join(", ");
  box.title = boardPoolSaid(A) + (worlds ? `\nthe pool's worlds: ${worlds}` : "");
}
function boardPoolSaid(A) {
  const t = A.terms;
  const pool = A.pool_label || (A.pool_id ? `pool ${A.pool_id}` : null);
  const basis = boardBasis(t, BV.basis);
  return [
    `World Market pool${pool ? `: ${pool}` : ""}${A.pool_servers != null ? ` · ${plural(A.pool_servers, "world")}` : ""}`,
    t && t.open === true ? "the World Market is open" : t && t.open === false ? "the World Market isn't open yet" : `${whose()}'s answer doesn't say if the World Market is open`,
    `estimates by ${BOARD_BASIS_SAID[basis]}${BV.basis === "auto" ? " (auto)" : ""}`,
  ].join(" · ");
}

// The World Market's terms, as A2-Tracker's answer gives them (nothing added).
function termsSaid(t) {
  if (!t) return "its answer gives none, so no estimate is made";
  const parts = [];
  if (t.open != null) parts.push(t.open ? "open" : "not open");
  if (t.opens_at) parts.push(`opens ${t.opens_at}`);
  parts.push(`fee ${rateText(t.fee_rate)}`, `your world's fee ${rateText(t.server_fee_rate)}`, `sales tax ${rateText(t.sales_tax)}`, `registration fee ${rateText(t.registration_fee)}`);
  if (t.daily_listing_limit != null) parts.push(`${countText(t.daily_listing_limit)} listings a day`);
  if (t.membership_required != null) parts.push(t.membership_required ? "membership required" : "no membership required");
  if (t.scope) parts.push(`scope: ${t.scope}`);
  return parts.join(", ");
}

// The note under the board: what the estimate is (from asks, not sales), its two formulas
// with the fees the answer gives, its rounding; the terms as given.
function boardNote(A) {
  const t = A.terms || {};
  const fee = t.fee_rate ? t.fee_rate.given : "the World Market's fee (not given)";
  const here = t.server_fee_rate ? t.server_fee_rate.given : "your world's fee (not given)";
  return [
    `Profit is an estimate from asks, not sales. Buy here, sell there: basis × (1 − ${fee}) − your ask. Buy there, sell here: your ask × (1 − ${here}) − basis`,
    "Basis: the pool's median while the World Market isn't open and its own lowest ask once it is (automatic), or the one picked. % is the profit against what's paid to buy; worked out exactly and rounded half away from zero to a whole Kina and a tenth of a percent; no ask or no fee given: no data",
    "Place: your ask among the pool's (lowest, below, at or above its median, highest). Cheaper: where it costs less to buy, your world or the World Market",
    "A listing can sell or change before you get there. A Kina chest's asks aren't in Kina (a market of its own): no estimate is made for one",
    `“!”: a stale ask (seen over ${staleAfterWords(A.stale_after_s)} ago, or not known when it was seen), still shown and counted; an estimate from one is in italics`,
    `The World Market's terms, as ${whose()} gives them: ${termsSaid(A.terms)}`,
  ];
}

// The basis picker: "Automatic" says which it is now.
function fillBasis(A) {
  const auto = boardBasis(A ? A.terms : null, "auto");
  const sel = $("wm-basis");
  sel.replaceChildren(new Option(`Automatic: ${auto === "world" ? "WM ask" : "pool median"}`, "auto"), new Option("World Market ask", "world"), new Option("Pool median", "median"));
  sel.value = BV.basis;
  sel.title = `What the estimate goes by: automatic is the pool's median while the World Market isn't open, its own lowest ask once it is${BV.basis === "auto" ? ` (now: ${auto === "world" ? "its own lowest ask" : "the pool's median"})` : ""}`;
}

// The board's controls: the way, the basis, the filters (the categories and grades are the
// board's own), the search.
function drawBoardTools(A) {
  for (const b of document.querySelectorAll("#wm-dir [data-dir]")) b.setAttribute("aria-checked", String(b.dataset.dir === BV.direction));
  fillBasis(A);
  const f = boardFacets(A ? A.rows : []);
  fillFacet($("wm-category"), f.categories, BV.category);
  fillFacet($("wm-grade"), f.grades, BV.grade);
  if (document.activeElement !== $("wm-least") && !$("wm-least").classList.contains("bad")) $("wm-least").value = String(BV.least);
  if (document.activeElement !== $("wm-profit") && !$("wm-profit").classList.contains("bad")) $("wm-profit").value = BV.minProfit == null ? "" : String(BV.minProfit);
  $("wm-mine").setAttribute("aria-pressed", String(BV.mine));
  const n = [BV.category, BV.grade, BV.minProfit != null, BV.mine, BV.least !== BOARD_LEAST].filter(Boolean).length;
  sayFilters("wm-filters-open", n);
  $("wm-filters-open").setAttribute("aria-expanded", String(boardFiltersOpen));
  $("wm-filters").hidden = !A || !boardFiltersOpen;
  $("wm-clear").disabled = !n;
  if (document.activeElement !== $("wm-search") && $("wm-search").value !== BV.q) $("wm-search").value = BV.q;
}

function drawBoard() {
  const world = shownWorld();
  const now = Date.now();
  const A = boardHeld();
  const asking = B.asking != null && B.asking === world;
  const e = B.error && B.error.world === world ? B.error : null;
  $("wm").classList.toggle("asking", asking);
  // The line over the board: the world, how many items, when read; ↻ once there's an answer
  // or a refusal.
  sayStatus("wm-status", "", A ? `${plural(A.rows.length, "item")} on ${A.world_name || `world ${A.world}`}'s board` : "", A ? (asking ? askingSaid() : readSaid(A, now)) : "");
  $("wm-again").hidden = world == null || (!A && !e) || (!!e && heldStill(e));
  $("wm-line").hidden = !A && $("wm-again").hidden;
  const warn = $("wm-warn");
  warn.replaceChildren();
  warn.hidden = true;
  warn.classList.remove("bad");
  if (e && A) refusalLine(warn, e, "The board below is the one read before");
  else if (A && A.warning) refusalLine(warn, refusal(A.warning), `This is the board as read ${agoText(A.fetched_ms, now)}`);
  if (boardWhy) {
    warn.prepend(el("span", "", warn.hidden ? boardWhy : `${boardWhy}.`));
    warn.hidden = false;
  }
  drawBoardPool(A);
  $("wm-tools").hidden = !A;
  drawBoardTools(A);
  // All of it in the page: filtered, sorted over every row, then 50 a page; stale asks by the
  // answer's own stale time.
  const view = A ? boardView(A.rows, A.terms, { ...BV, now, staleAfterS: A.stale_after_s }) : null;
  if (view) BV.page = view.page;
  const rows = view ? view.rows.map(({ r, f }) => boardRow(r, f, A, now)) : [];
  $("wm-cols").parentElement.hidden = !rows.length;
  drawBoardColumns();
  keepFocus(() => $("wm-rows").replaceChildren(...rows));
  // Nothing to show: say why, with what can be done.
  const wName = (worldOf(world) || {}).name || "this world";
  if (world == null) sayEmpty("wm-empty", "Pick a world", "A World Market board is a world's own, and the meter hasn't seen yours yet. The list of worlds is at the top.");
  else if (e && !A) sayRefused("wm-empty", e, () => askBoard());
  else if (!A && asking) sayEmpty("wm-empty", askingSaid(), `${wName}'s World Market board.`);
  else if (!A && holdNow()) sayRefused("wm-empty", holdNow());
  else if (!A) sayEmpty("wm-empty", "Not read yet", `${wName}'s World Market board, ${whose()}'s: each item's ask here beside the World Market's and its pool's, with an estimate either way. Asked when you open this tab, in one request; then sorting, filtering and paging ask nothing.`, [mainMove("Show the board", `Ask ${whose()} for this world's World Market board`, () => askBoard())]);
  else if (rows.length) sayEmpty("wm-empty");
  else if (A.rows.length) sayEmpty("wm-empty", "Nothing found", `Nothing on the board${BV.q ? ` matching “${BV.q}”` : ""} with these filters.`, [mainMove("Clear the filters", "Every category and rarity, any profit, the least servers back to 3, and no search", clearBoardFilters)]);
  else sayEmpty("wm-empty", "An empty board", `${whose()}'s board for ${A.world_name || wName} has no items.`);
  // The pages.
  $("wm-pages").hidden = !rows.length;
  if (view) {
    const go = (id, page, what) => {
      $(id).disabled = page == null;
      $(id).title = page == null ? "" : `${what}: page ${page}`;
      $(id).setAttribute("aria-label", page == null ? what : `${what}: page ${page}`);
      $(id).onclick = page == null ? null : () => pageBoard(page);
    };
    go("wm-first", view.page > 1 ? 1 : null, "The first page");
    go("wm-prev", view.page > 1 ? view.page - 1 : null, "The page before");
    go("wm-next", view.page < view.pages ? view.page + 1 : null, "The next page");
    go("wm-last", view.page < view.pages ? view.pages : null, "The last page");
    $("wm-pg-said").textContent = `Page ${whole(view.page)} of ${whole(view.pages)}, ${plural(view.matched, "item")}${view.matched !== view.total ? ` of ${whole(view.total)}` : ""}`;
  }
  $("wm-note").replaceChildren(...(A ? boardNote(A).map((s) => el("span", "mk-para", `${s}. `)) : []));
  $("wm-more").hidden = !A;
}

function pageBoard(page) {
  BV.page = page;
  drawBoard();
  $("wm-box").scrollTop = 0;
}

function clearBoardFilters() {
  for (const id of ["wm-least", "wm-profit"]) $(id).classList.remove("bad");
  boardWhy = null;
  Object.assign(BV, { category: "", grade: "", minProfit: null, mine: false, least: BOARD_LEAST, q: "", page: 1 });
  store("market-board-least", String(BOARD_LEAST));
  $("wm-search").value = "";
  drawBoard();
}

// What's typed in the least servers and the least profit: a whole number each (the profit
// may be below 0), else said and left as it was.
function boardFiguresTyped() {
  const least = $("wm-least").value.trim();
  const profit = $("wm-profit").value.trim().replace(/[,\s]/g, "").replace("−", "-");
  const leastOk = least === "" || /^\d{1,2}$/.test(least);
  const profitOk = profit === "" || /^-?\d{1,12}$/.test(profit);
  $("wm-least").classList.toggle("bad", !leastOk);
  $("wm-profit").classList.toggle("bad", !profitOk);
  boardWhy = [leastOk ? null : "Servers: a whole number, 0 to 99", profitOk ? null : "Profit: a whole number of Kina"].filter(Boolean).join(". ") || null;
  if (leastOk) {
    BV.least = least === "" ? 0 : Number(least);
    store("market-board-least", String(BV.least));
  }
  if (profitOk) BV.minProfit = profit === "" ? null : Number(profit);
  BV.page = 1;
  drawBoard();
}

$("wm-search").addEventListener("input", () => {
  BV.q = $("wm-search").value;
  BV.page = 1;
  drawBoard();
});
for (const b of document.querySelectorAll("#wm-dir [data-dir]")) {
  b.addEventListener("click", () => {
    BV.direction = b.dataset.dir === "in" ? "in" : "out";
    store("market-board-direction", BV.direction);
    BV.page = 1;
    drawBoard();
  });
}
$("wm-basis").addEventListener("change", () => {
  const v = $("wm-basis").value;
  BV.basis = v === "world" || v === "median" ? v : "auto";
  store("market-board-basis", BV.basis);
  BV.page = 1;
  drawBoard();
});
for (const [id, key] of [["wm-category", "category"], ["wm-grade", "grade"]]) {
  $(id).addEventListener("change", () => {
    BV[key] = $(id).value || "";
    BV.page = 1;
    drawBoard();
  });
}
for (const id of ["wm-least", "wm-profit"]) {
  $(id).addEventListener("change", boardFiguresTyped);
  $(id).addEventListener("keydown", (e) => {
    if (e.key === "Enter") boardFiguresTyped();
  });
}
$("wm-mine").addEventListener("click", () => {
  BV.mine = !BV.mine;
  BV.page = 1;
  drawBoard();
});
$("wm-clear").addEventListener("click", clearBoardFilters);
$("wm-filters-open").addEventListener("click", () => {
  boardFiltersOpen = !boardFiltersOpen;
  store("market-board-filters", boardFiltersOpen ? "1" : "0");
  drawBoard();
});

// ---------------------------------------------------------------- Drops: the market drops feed

// A2-Tracker's market drops feed: alerts for asks that dropped (by at least the feed's own
// threshold), on every world or on the world shown (picked here), the newest first, at most
// 100. One request, asked when the tab is opened with no answer for what's picked under 5
// minutes old, on ↻, and when the pick changes (or, on the world shown, another world is
// picked); never at load, while hidden, or on a timer. Nothing in it is filtered or worked out
// again: its threshold, period and times are the feed's own. `asking`: what's being asked for
// ("all", or a world's ID as text).
const DROPS_FRESH_MS = 300_000;
const D = { answer: null, error: null, asking: null, seq: 0, scroll: 0, focus: null, all: stored("market-drops-on") !== "world" };
const dropsKey = () => (D.all ? "all" : shownWorld() == null ? null : String(shownWorld()));
const dropsKeyOf = (a) => (a ? (a.all ? "all" : String(a.world)) : null);
const dropsHeld = () => (D.answer && Array.isArray(D.answer.deals) && dropsKeyOf(D.answer) === dropsKey() ? D.answer : null);

function askDrops() {
  const key = dropsKey();
  if (!pricesOn() || !can("drops")) return drawMarket();
  if (key == null || !canAsk()) return drawDrops();
  if (D.asking === key) return;
  const mine = ++D.seq;
  D.asking = key;
  drawDrops();
  askPrices("market_drops", key === "all" ? { all: true } : { world: Number(key) }).then(
    (answer) => {
      if (mine !== D.seq) return;
      D.asking = null;
      D.answer = landed(answer);
      D.error = null;
      if (dropsTab() && P.view === "list") {
        $("dr-box").scrollTop = 0;
        drawDrops();
        drawCredit();
      }
    },
    (e) => {
      if (mine !== D.seq) return;
      D.asking = null;
      const r = refusal(e);
      r.key = key;
      D.error = r;
      if (r.kind === "off") saidOff();
      if (r.kind === "no_world") setup.prices.shown = null;
      if (dropsTab()) drawMarket();
    },
  );
}

// Drops opened (or back to it from an item): asked for unless the drops held for what's
// picked are under 5 minutes old (or what came back last can't be asked again yet).
function dropsOpened() {
  const held = dropsHeld();
  if (held && !held.warning && Date.now() - (held.fetched_ms || 0) < DROPS_FRESH_MS) return drawDrops();
  if (D.error && D.error.key === dropsKey() && !canRetry(D.error)) return drawDrops();
  askDrops();
}

$("dr-again").addEventListener("click", () => askDrops());
$("dr-pick").addEventListener("change", () => {
  D.all = $("dr-pick").value !== "world";
  store("market-drops-on", D.all ? "all" : "world");
  askDrops();
});

// A drop's world as said: the app's name for it, else the feed's.
const dealWorldSaid = (d) => d.world_name || d.world_label || (d.world != null ? `world ${d.world}` : "World not given");

// A drop opened: the same item view, on the drop's world (its asks there now, not the drop's).
function openDropItem(d) {
  D.scroll = $("dr-box").scrollTop;
  D.focus = d.id;
  openItem({ item: d.item, name: d.name, app_name: d.app_name, grade: d.grade, grade_class: d.grade_class, category: null, market_kind: d.market_kind, link: d.link, price: null, listings: null, observed_ms: null, status: null }, false, null, d.world);
}

// A drop: the item (its icon and name) over its world; the drop; its ask, and the reference it
// dropped from over the name the feed gives it; how available it was, over when (the feed's
// time, never this PC's: it may have changed since); when the alert was sent (not when the ask
// was seen). A chest's figures are never said to be in Kina. A click opens the item on the
// drop's world (one the app knows); its first sign is its page on A2-Tracker.
const DROP_COLUMNS = [
  ["", ""],
  ["Item", ""],
  ["Drop", "gk-num"],
  ["Ask", "gk-num"],
  ["Was", "gk-num"],
  ["Ask before", "gk-num d-before"],
  ["Available", ""],
  ["Alert sent", "gk-num"],
];
function drawDropColumns(shown) {
  $("dr-cols").hidden = !shown;
  if ($("dr-cols").children.length) return;
  const cols = el("div", "mk-pcols");
  cols.append(...DROP_COLUMNS.map(([label, cls]) => el("span", cls, label)));
  $("dr-cols").append(el("span", "mk-star-gap"), cols, el("span", "mk-acts-gap"));
}
function dropRow(d) {
  const chest = isChestDeal(d);
  const li = el("li", "mk-drow" + (chest ? " chest" : ""));
  const name = d.name || d.app_name || `item ${d.item}`;
  const head = el("div", "mk-dhead gk-r");
  head.append(star(d.item, name), pinButton(d.item, name));
  const main = el("button", "mk-drow-main gk-pick");
  main.type = "button";
  main.dataset.focus = `drow:${d.id}`;
  main.append(itemIcon(d.item, name, d.grade_class));
  // Two lines in a cell: what it is, and the quieter word under it.
  const two = (cls, first, second, node) => {
    const c = el("span", cls);
    c.append(node || el("span", "gk-cut", first), " ", el("span", "gk-note gk-cut", second));
    return c;
  };
  // (A chest's warning first: the line is cut at its end, and it mustn't be what's cut.)
  const where = [chest ? "Kina chest: not in Kina" : null, dealWorldSaid(d), d.world_market === true ? "World Market" : null].filter(Boolean).join(", ");
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name gk-cut", d.item, name, d.grade_class), " ", el("span", "gk-note gk-cut mk-sub", where));
  main.append(
    what,
    el("span", "mk-dpct gk-num" + (d.drop_bp == null ? " none" : ""), d.drop_bp == null ? "no data" : `−${dropPctText(d.drop_bp)}`),
    el("span", "d-ask gk-num main", dealPriceText(d.price, d)),
    two("d-was gk-num", dealPriceText(d.reference_price, d), d.reference_label || "not named"),
    el("span", "d-before gk-num", isAmount(d.previous_price) ? dealPriceText(d.previous_price, d) : "–"),
    two("d-when", d.status ? cap(d.status) : "Not given", d.status ? (d.availability_ms != null ? `as of ${when(d.availability_ms)}` : "not said when") : ""),
    el("span", "d-sent gk-num", d.sent_ms != null ? when(d.sent_ms) : "not said"),
  );
  const canOpen = d.world != null && !!worldOf(d.world);
  main.disabled = !canOpen;
  if (canOpen) main.addEventListener("click", () => openDropItem(d));
  head.append(main, a2tActs(d.item, d.app_name || d.name, d.link));
  li.append(head);
  main.title = [
    `${name}${d.app_name && d.app_name !== d.name ? ` (in the app: ${d.app_name})` : ""} · ID ${d.item}`,
    `on ${dealWorldSaid(d)}${d.world_market === true ? " (the World Market)" : ""}`,
    `dropped ${dropPctText(d.drop_bp)}: ask ${dealPriceText(d.price, d)} against ${d.reference_label || "a reference not named"} ${dealPriceText(d.reference_price, d)}${isAmount(d.previous_price) ? ` · the ask before: ${dealPriceText(d.previous_price, d)}` : ""}`,
    d.status ? `${d.status}${d.availability_ms != null ? ` as of ${dateAndTime(d.availability_ms)}` : " (not said as of when)"}, may have changed since` : "availability: not given",
    chest ? "a Kina chest: a market of its own, its figures not in Kina" : "",
    d.sent_ms != null ? `the alert was sent ${new Date(d.sent_ms).toLocaleString()} (not when the ask was seen)` : "",
    d.url_same === false ? "the feed's own link for it isn't the item's page: the sign at the end opens the item's page" : "",
    canOpen ? `click to see it on every world, and its history (on ${dealWorldSaid(d)})` : `the app doesn't know this world: the sign at the end opens it on ${whose()}`,
  ]
    .filter(Boolean)
    .join("\n");
  return li;
}

function drawDrops() {
  const world = shownWorld();
  const now = Date.now();
  const key = dropsKey();
  const A = dropsHeld();
  const asking = D.asking != null && D.asking === key;
  const e = D.error && D.error.key === key ? D.error : null;
  $("drops").classList.toggle("asking", asking);
  // The pick: every world's drops, or the world shown's.
  const w = worldOf(world);
  const pick = $("dr-pick");
  pick.replaceChildren(new Option("All worlds", "all"), new Option(w ? w.name : "The world shown", "world"));
  pick.value = D.all ? "all" : "world";
  const deals = A ? dropsShown(A.deals) : [];
  const days = A && A.period && A.period.days != null ? `the last ${A.period.days} ${A.period.days === "1" ? "day" : "days"}` : null;
  sayStatus("dr-status", A ? plural(deals.length, "drop") : "", A ? [A.minimum_drop != null ? `of ${A.minimum_drop}% or more` : null, days].filter(Boolean).join(", ") : "", A ? (asking ? askingSaid() : readSaid(A, now)) : "");
  $("dr-again").hidden = key == null || (!A && !e) || (!!e && heldStill(e));
  const warn = $("dr-warn");
  warn.replaceChildren();
  warn.hidden = true;
  warn.classList.remove("bad");
  if (e && A) refusalLine(warn, e, "The drops below are the ones read before");
  else if (A && A.warning) refusalLine(warn, refusal(A.warning), `These are the drops as read ${agoText(A.fetched_ms, now)}`);
  // What these are, over the rows; under them the feed's threshold and period, as it gives
  // them, and its delay.
  const head = A ? dropsPeriodParts(A, dateAndTime) : [];
  if (A) head.push(`${whose()}'s delay: ${spanText(A.delay_s) || "not given"}${A.delayed === true ? " (delayed)" : ""}`);
  $("dr-head").textContent = head.map((s) => `${cap(s)}.`).join(" ");
  $("dr-more").hidden = !A;
  $("dr-honest").hidden = !A;
  drawDropColumns(deals.length > 0);
  keepFocus(() => $("dr-rows").replaceChildren(...deals.map((d) => dropRow(d))));
  // Nothing to show: say why, with what can be done.
  const what = D.all ? "every world" : w ? w.name : "the world shown";
  if (key == null) sayEmpty("dr-empty", "Pick a world", "At the top, or all worlds here: the meter hasn't seen yours yet.");
  else if (e && !A) sayRefused("dr-empty", e, () => askDrops());
  else if (!A && asking) sayEmpty("dr-empty", askingSaid(), `The market drops on ${what}.`);
  else if (!A && holdNow()) sayRefused("dr-empty", holdNow());
  else if (!A) sayEmpty("dr-empty", "Not read yet", `${whose()}'s market drops on ${what}: asks that dropped, the newest first. Asked when you open this tab, in one request.`, [mainMove("Show the drops", `Ask ${whose()} for the drops on ${what}`, () => askDrops())]);
  else if (!deals.length) sayEmpty("dr-empty", "No drops", `None on ${what} in ${whose()}'s feed.`);
  else sayEmpty("dr-empty");
  $("dr-note").textContent = A ? `${A.source ? `Source: ${A.source}. ` : ""}A drop is the ask against the reference named (as ${whose()} gives it, by its basis points: a hundredth of a percent each). A Kina chest's figures aren't in Kina: a market of its own. A row opens its item on its own world.` : "";
}

// ---------------------------------------------------------------- My trades

const KIND_SAID = { listed: "Listed", sold: "Sold", collected: "Collected", bought: "Bought" };
const UNKNOWN_KINA = "The meter couldn't read the Kina: it didn't know your Kina yet when this came (it learns it at login and at each zone change), the bag change that carries it didn't come with it or couldn't be told apart from another, or (a listing kept by v0.61.0 or before) the fee came from bound Kina, which those versions didn't read";
// A listing's item comes from the same bag change as its fee.
const UNREAD_LISTING = "The meter couldn't read which item: the bag change that carries it didn't come with the listing or couldn't be told apart from another, or (a listing kept by v0.61.0 or before) the fee came from bound Kina, which those versions didn't read";
// Where a row's listing went, or a collection paid out, as the meter read it ("" when not
// known).
const placeOf = (r) => marketPlace(r.market, server(), setup && setup.server_name);
// What each market keeps of a sale, as the game's screens gave it.
const TAX_SAID = "10% on a server's own market and 20% on the World Market: the game's market screen on 20 December 2026 and its Settlement screens on 21 December (its \"current tax rate\", which may change)";
const FITS_TITLE = `A guess: no message links a collection to its sale, and none sends a price. The broker's fee is 2% of the price on both markets, rounded down, and it pays out the price less the market's tax (${TAX_SAID}); how it rounds what it pays out isn't shown (every sale in our recordings fits rounding down or up alike), so either is taken. This collection's Kina fits the fee of one listing only, on the market it paid out on, and no other collection could only be that listing's; no listing or sale the meter couldn't check (its fee or market not read, or a sale of a listing it never saw) could be the one. A listing can sell with no sale message (one sold while you're out of the game sends none), so it needn't have been seen to sell; and a listing the meter never saw could still be the one. No message for a cancelled or expired listing has been recorded, so the meter keeps such a listing as one that could still sell: a guess can name it, and it can keep later guesses away till the log is cleared (Clear this log). The price is every whole price that gives both the fee and this Kina: it rests on the same guess.`;
const PRICE_TITLE = `A guess: worked back from this listing's fee (2% of the price) and the Kina of the collection that fits it (the price less the market's tax: ${TAX_SAID}; rounded down or up, as how the game rounds isn't shown). No message links them, and none sends a price.`;

// The character shown: as picked, else you, else the first.
function shownCharacter() {
  if (!trades || !trades.characters.length) return null;
  const key = (c) => (c.name == null ? "" : c.name);
  return trades.characters.find((c) => key(c) === character) || trades.characters.find((c) => c.name === trades.you) || trades.characters[0];
}

function kinaCell(r) {
  if (r.kind === "sold") {
    const s = el("span", "mk-kina gk-note", "No price sent");
    s.title = "The game sends no price with a sale: its Kina comes when you collect it";
    return s;
  }
  if (r.kina == null) {
    const s = el("span", "mk-kina gk-note", "Kina unknown");
    s.title = UNKNOWN_KINA;
    return s;
  }
  const said = { listed: `Fee ${kina(r.kina)}`, collected: `+${kina(r.kina)}`, bought: `−${kina(r.kina)}` }[r.kind];
  const s = el("span", `mk-kina gk-num ${r.kind}`, said);
  s.title = { listed: "The listing fee the broker took", collected: `The Kina that came in for a sale: what the broker paid out, the price less the market's tax (${TAX_SAID})`, bought: "What you paid" }[r.kind];
  return s;
}

function detail(r) {
  const place = placeOf(r);
  if (r.kind === "listed") {
    const sold = r.sold_ms ? `sold ${when(r.sold_ms)}` : r.collected ? "no sale message came" : "not sold yet, as far as the meter saw";
    return `${place ? `${place} · ` : ""}${sold}`;
  }
  if (r.kind === "sold") {
    if (r.listed_ms == null) return "listed before the meter saw it";
    const fee = r.listed_fee != null ? ` · fee ${kina(r.listed_fee)}` : "";
    return `listed ${when(r.listed_ms)}${place ? ` · ${place}` : ""}${fee}${r.listed_on ? ` · on ${r.listed_on}` : ""}`;
  }
  if (r.kind === "collected") {
    const on = place ? `${place} · ` : "";
    if (!r.fits) return `${on}the game doesn't say which sale this is for`;
    const f = r.fits;
    // The listing's market, when the collection didn't say its own (kept by v0.61.1 or before).
    const listedOn = !place ? marketPlace(f.market, server(), setup && setup.server_name) : "";
    const unseen = f.sold_ms == null ? " · sold with no sale message (one sold while you're out of the game sends none)" : "";
    return `${on}probably for ${f.name || (f.item != null ? `item ${f.item}` : "a listing")}${f.count != null ? ` ×${whole(f.count)}` : ""}, listed ${when(f.listed_ms)}${listedOn ? ` on ${listedOn}` : ""} · sold for ${priceSaid(f.price)}${unseen} · a guess`;
  }
  return "";
}

// A listing's or its sale's price, from the collection fitted to it: a guess.
function soldFor(r) {
  const c = r.kind === "listed" || r.kind === "sold" ? r.collected : null;
  return c ? `probably sold for ${priceSaid(c.price)}, collected ${when(c.at_ms)} · a guess` : "";
}

function logRow(r) {
  const li = el("li", `mk-entry gk-r ${r.kind}`);
  const time = el("span", "mk-time gk-num", when(r.at_ms));
  time.title = new Date(r.at_ms).toLocaleString();
  li.append(time, el("span", `mk-kind gk-tag ${r.kind}${["sold", "collected"].includes(r.kind) ? " ok" : ""}`, KIND_SAID[r.kind]));
  const what = el("div", "mk-what");
  const line = el("div", "mk-line gk-with");
  if (r.kind === "collected") line.append(el("span", "mk-name gk-cut", "Kina from a sale"));
  else {
    const n = nameEl("mk-name gk-cut", r.item, r.name, r.grade);
    if (r.kind === "listed" && r.item == null) n.title = UNREAD_LISTING;
    line.append(itemIcon(r.item, r.name, r.grade), n);
    if (r.count != null) line.append(el("span", "gk-count", ` ×${whole(r.count)}`));
  }
  what.append(line);
  const d = detail(r);
  const price = soldFor(r);
  if (d || price) {
    const sub = el("div", "gk-note mk-sub" + (r.fits ? " guess" : ""), d);
    if (r.fits) sub.title = FITS_TITLE;
    if (price) {
      const g = el("span", "mk-guess", `${d ? " · " : ""}${price}`);
      g.title = PRICE_TITLE;
      sub.append(g);
    }
    what.append(sub);
  }
  li.append(what, kinaCell(r));
  li.title = `ID ${r.id}`;
  return li;
}

function totalCell(label, main, extra, title) {
  const c = el("div", "gk-fig mk-total");
  c.append(el("b", "", main), " ", el("span", "", [label, extra].filter(Boolean).join(", ")));
  if (title) c.title = title;
  return c;
}

function drawTotals(t) {
  const unknown = (n) => (n ? `${whole(n)} with Kina unknown` : "");
  $("totals").replaceChildren(
    totalCell("Collected", kinaSum(t.proceeds, t.collected, t.proceedsUnknown), [plural(t.collected, "time"), unknown(t.proceedsUnknown)].filter(Boolean).join(", "), "The Kina that came in from sales: what the broker paid out"),
    totalCell("Bought", kinaSum(t.spent, t.bought, t.spentUnknown), [plural(t.bought, "purchase"), unknown(t.spentUnknown)].filter(Boolean).join(", "), "What you paid for what you bought"),
    totalCell("Sold", whole(t.sold), "", "Your listings that sold (the game sends no price with a sale)"),
    totalCell("Listed", whole(t.listed), !t.listed ? "" : t.feesUnknown >= t.listed ? "fees unknown" : `fees ${kina(t.fees)}${t.feesUnknown ? ` and ${t.feesUnknown} unknown` : ""}`, "Listings made, and the fees the broker took for them"),
  );
}

function itemRow(i) {
  const li = el("li", "mk-traded gk-r");
  li.append(itemIcon(i.item, i.name, i.grade));
  const what = el("div", "mk-what");
  what.append(nameEl("mk-name gk-cut", i.item, i.name, i.grade));
  const parts = [];
  const b = i.bought;
  if (b.times) {
    let s = `Bought ${whole(b.count)} in ${plural(b.times, "purchase")}`;
    if (b.kina) s += ` for ${kina(b.kina)}`;
    if (b.kinaUnknown) s += ` (${b.kinaUnknown} with the price unknown)`;
    if (b.average != null) s += `, ${kina(b.average)} each on average`;
    parts.push(s);
  }
  const l = i.listed;
  if (l.times) parts.push(`Listed ${whole(l.count)} in ${plural(l.times, "listing")}${l.fees ? ` (fees ${kina(l.fees)}${l.feesUnknown ? ` and ${l.feesUnknown} unknown` : ""})` : ""}`);
  if (i.sold.times) parts.push(`Sold ${whole(i.sold.count)} in ${plural(i.sold.times, "sale")}`);
  what.append(...parts.map((s) => el("div", "gk-note", s)));
  li.append(what);
  return li;
}

function drawTrades() {
  const c = shownCharacter();
  const chars = trades ? trades.characters : [];
  keepFocus(() => $("characters").replaceChildren(
    ...chars.map((x) => {
      const label = x.name == null ? "Not known whose" : x.name;
      const b = button("", label, x.name == null ? "Trades of this run that came before the meter knew it was you: they go to you once this login shows who you are (at a zone change), else they're shown until the app closes and never saved" : x.name === trades.you ? "Playing now" : "", () => {
        character = x.name == null ? "" : x.name;
        store("market-character", character);
        disarmClear();
        drawTrades();
      });
      b.dataset.focus = `char:${x.name == null ? "" : x.name}`;
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(c === x));
      return b;
    }),
  ));
  $("characters").hidden = chars.length < 2;
  for (const b of document.querySelectorAll("#span [data-span]")) b.setAttribute("aria-checked", String(Number(b.dataset.span) === span));
  const from = span ? Date.now() - span * DAY_MS : 0;
  const rows = c ? c.rows.filter((r) => r.at_ms >= from) : [];
  const t = tradeSums(rows, 0);
  const empty = !c || !c.rows.length;
  $("totals").hidden = empty;
  $("log-box").hidden = empty || !rows.length;
  $("span").hidden = empty;
  $("tr-bar").hidden = empty && chars.length < 2;
  $("clear").hidden = empty;
  drawTotals(t);
  $("items").replaceChildren(...t.items.map(itemRow));
  $("per-item").hidden = !t.items.length;
  $("log").replaceChildren(...rows.map(logRow));
  $("log-count").textContent = rows.length ? whole(rows.length) : "";
  $("log-count").title = trades ? `The newest ${whole(trades.kept)} are kept per character` : "";
  if (empty) sayEmpty("trades-empty", "No trades yet", "They show here as you use the trade broker with the meter open: what you list (and its fee), what sells, the Kina you collect, and what you buy (and what it cost). They're kept per character, on this PC only.");
  else if (!rows.length) sayEmpty("trades-empty", "Nothing in this time", "Pick a longer one.");
  else sayEmpty("trades-empty");
}

// Asked while the window is up on My trades (the app answers nothing when nothing changed).
async function loadTrades() {
  if (!up || document.hidden || tab !== "trades") return;
  const answer = await invoke("market_trades", { rev: trades ? trades.rev : null, you: trades ? trades.you : null }).catch(() => null);
  if (!answer) return;
  trades = answer;
  GCKit.redraw(drawTradesRead);
}
// (Read again by itself: drawn once what's being pressed is let go.)
const drawTradesRead = () => void (tab === "trades" && drawTrades());

// Forgetting a character's trades: asks once more, for the character shown then. A click
// on another's log asks again for that one; picking another, a time or a tab disarms it.
let clearAsked = null;
const CLEAR_TITLE = "Forget this character's trades (asks once more)";
function clearButton(asking) {
  const c = shownCharacter();
  $("clear").textContent = asking && c ? `Clear ${plural(c.rows.length, "trade")}` : "Clear this log";
  $("clear").classList.toggle("sure", asking);
  $("clear-keep").hidden = !asking;
  // (What it asks stands where the foot's note does.)
  $("clear-what").hidden = !asking;
  $("clear-note").hidden = asking;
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
    $("clear").title = `Forgets ${plural(c.rows.length, "trade")} of ${c.name == null ? "this run's not known whose" : c.name}: they can't be brought back. Click again to clear`;
    clearAsked = { name: c.name, timer: setTimeout(disarmClear, 6000) };
    return;
  }
  disarmClear();
  await invoke("clear_market_trades", { character: c.name }).catch(() => {});
  loadTrades();
});

$("clear-keep").addEventListener("click", () => {
  disarmClear();
  $("clear").focus();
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
  sayWayBack();
  drawWhere();
  for (const b of document.querySelectorAll("#tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  // Search, Favourites, World Market, Drops and Kina share one section (each with
  // its own list, board, feed or chests).
  $("market-tab").hidden = tab === "trades";
  $("trades-tab").hidden = tab !== "trades";
  $("fav-tab").title = listOn()
    ? `The items you starred: ${whose()}'s asks for them all on the world shown, asked when you open this (2)`
    : yoursOn()
      ? "The items you starred, each with the newest price of yours (2)"
      : "The items you starred, from the app's own item data (2)";
  // (What the source hasn't got, or what's off, is said as the tab says it.)
  const title = (id, part, key, asked, name) => ($(id).title = !switchOn() ? `${name}: ${askedOf()}'s prices, which are off (${key})` : can(part) ? `${asked} (${key})` : `${name}: this source has none (${key})`);
  title("wm-tab", "board", 3, `${whose()}'s World Market board for the world shown: your asks beside the World Market's and its pool's, with an estimate either way; asked when you open this`, "The World Market board");
  title("drops-tab", "drops", 4, `${whose()}'s market drops: asks that dropped, on every world or the world shown, the newest first; asked when you open this`, "The market drops");
  title("kina-tab", "chests", 5, "The Kina chests: what a million Kina costs in each, the cheapest marked; asked when you open this", "The Kina chests compared");
  if (tab === "trades") {
    $("p-world").hidden = true;
    drawFrom();
    drawTrades();
    loadTrades();
  } else drawMarket();
}
// A tab picked by the player. Favourites, World Market, Drops and Kina then ask for
// theirs (the only things that ask when a tab is picked): Favourites if it hasn't a list
// for these favourites and this world, or the one it has was read over 5 minutes ago (the
// app's kept answer is used till then); World Market, Drops and Kina if they haven't
// their board, drops or chests (for this world, or this pick) read under 5 minutes ago.
// Search asks only for what the player asked of it while it was put aside (`picked`: a
// pick that settled after the tab was left, or an ask still under way when it was); a world
// that changed on its own meanwhile (yours learned) isn't asked for: ↻ does. So switching
// back and forth asks nothing while what's held is under 5 minutes old.
function showTab(t) {
  disarmClear();
  if (listOn()) clearTimeout(searchTimer);
  recentOpen = false;
  shutSuggest();
  openSites(false);
  FA.editing = null;
  tab = t;
  store("market-tab", t);
  if (LIST_TABS.includes(t)) useList(t);
  drawTab();
  // (Nor is anything asked for a part the source hasn't got.)
  if (t === "trades" || !pricesOn() || !canAsk() || !can(TAB_PART[t] || "list")) return;
  if (t === "kina") return kinaOpened();
  if (P.view !== "list") return;
  const picked = P.picked;
  P.picked = false;
  if (t === "worldmarket") return boardOpened();
  if (t === "drops") return dropsOpened();
  if (t === "market") {
    if (picked) askList({});
    else takeUp();
    return;
  }
  if (!favourites().length) return;
  const key = priceListKey(listAsk(), favourites());
  const old = picked || !P.list || key !== P.listKey || !!P.error || Date.now() - (P.list.fetched_ms || 0) > 300_000;
  if (old && P.asking !== key) askList({}, true);
}
for (const b of document.querySelectorAll("#tabs [data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));

// Esc, before the window closes (panel.js): the names suggested or your recent searches shut first
// (the cursor back in the box) and the list of sites, then a favourite's alert boxes (back on its flag), then an item goes back to
// the list it was opened from.
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape") return;
    // The names suggested shut first, what's typed staying in the box.
    if (!$("suggest").hidden) {
      e.preventDefault();
      e.stopPropagation();
      return shutSuggest();
    }
    // (In the launcher Esc goes back a page: a search box with something in it is emptied
    // first. The board's by the browser: it's searched in the page. Search's here, so that
    // nothing is asked for the box emptied.)
    if (inLauncher && e.target && e.target.type === "search" && e.target.value) {
      e.stopPropagation();
      if (e.target !== $("search")) return;
      e.preventDefault();
      clearTimeout(searchTimer);
      shutSuggest();
      $("search").value = "";
      drawRecent();
      if (!listOn()) search();
      return;
    }
    if (!$("opens-pop").hidden) {
      e.preventDefault();
      e.stopPropagation();
      return openSites(false, true);
    }
    if (!$("recent").hidden) {
      e.preventDefault();
      e.stopPropagation();
      recentOpen = false;
      drawRecent();
      focusSearch();
      return;
    }
    const editor = FA.editing != null && e.target && e.target.closest ? e.target.closest("[data-alert-editor]") : null;
    if (editor) {
      e.preventDefault();
      e.stopPropagation();
      return editRowAlert(FA.editing, false);
    }
    // (A price of yours about to be removed, or being changed: that first.)
    if ((OW.sure != null || OW.editing != null) && P.view === "item" && P.item && e.target && e.target.closest && e.target.closest("#i-own")) {
      e.preventDefault();
      e.stopPropagation();
      return OW.sure != null ? sureOfOwn(P.item, null) : leaveOwnEdit();
    }
    if (!LIST_TABS.includes(tab) || P.view !== "item") return;
    e.preventDefault();
    e.stopPropagation();
    backToList();
  },
  true,
);

// 1 to 6 pick the tabs, in their order; / finds an item (Ctrl+F too: on World Market's
// board, with prices on and a board shown, else in Search); Esc closes (panel.js).
document.addEventListener("keydown", (e) => {
  const typing = e.target && e.target.closest && e.target.closest("input, textarea, select");
  if ((e.key === "f" && e.ctrlKey && !e.altKey) || (e.key === "/" && !typing)) {
    e.preventDefault();
    if (tab === "worldmarket" && pricesOn() && boardHeld()) {
      if (P.view === "item") backToList();
      $("wm-search").focus();
      $("wm-search").select();
      return;
    }
    if (tab !== "market") showTab("market");
    if (P.view === "item") backToList();
    $("search").focus();
    $("search").select();
    return;
  }
  if (typing || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const n = /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
  if (n && n <= TABS.length) showTab(TABS[n - 1]);
});

// Only what the app has: the settings and your server (no site is asked anything). The
// trades are read when the window is up; prices when you ask for them.
async function load() {
  const s = await invoke("market_setup").catch(() => null);
  if (!s) return;
  const first = !setup;
  const was = shownAs();
  const from = priceSource().id;
  const wasHeld = holdNow();
  setup = s;
  const other = !first && from !== priceSource().id;
  // (Another source's hold isn't this one's; the one left keeps its own in the app.)
  takeHeld(s, other ? null : wasHeld);
  up = s.showing;
  if (!first && was !== shownAs()) forgetPrices();
  if (other) {
    refusals.set(from, refusedAt);
    refusedAt = refusals.get(priceSource().id) || 0;
    FA.heard.clear();
  }
  // (Read again by itself, as the page is come back to with a click too.)
  GCKit.redraw(drawTab);
  takeUp();
  // An item come back to: what's yours of it may have changed meanwhile.
  if (P.view === "item" && P.item) loadOwn(P.item);
}
// What the page is showing prices as: whose, and whether they're on. When it changes, what was
// read goes.
const shownAs = () => `${pricesOn()} ${switchOn()} ${priceSource().id}`;

// Search as it was left, should the launcher have let the page go since (for this run of the
// app): the search, its page and filters, and the item open. What was read under 5 minutes ago
// the app still has, and it's shown again without A2-Tracker being asked; else only the search
// is put back, with a button that asks. Nothing may be asked by itself here: only what was
// answered is kept as read (not a page, a filter or a history still waited for as it was left),
// and each is asked of the app as `kept`, which then answers from what it has or not at all.
//
// Nothing of A2-Tracker's is in it: a browser writes its session storage to the disk. The item
// is its ID and what the app's own data says of it; its row comes with the list.
const KEPT_KEY = "market-kept";
const KEPT_MS = 280_000;
function keepPlace() {
  const L = listMode === "market" ? P : lists.market;
  if (!L) return;
  const list = L.list;
  const it = tab === "market" && P.view === "item" ? P.item : null;
  // (The list shown may be an earlier ask's: the last still waited for, or failed.)
  // (Nor one searched for by a name that's A2-Tracker's alone: that isn't kept.)
  const theirs = isTheirs(L.ask.q);
  const answered = list && !theirs && L.listKey === priceListKey(listAsk(L.ask));
  const own = it && { item: it.item, name: it.row.app_name || null, app_name: it.row.app_name || null, grade_class: it.row.app_grade || null, known: !!it.row.known, link: isA2T() ? a2tItemLink(it.item) : null };
  const place = {
    text: isTheirs($("search").value) ? "" : $("search").value,
    ask: theirs ? { ...L.ask, q: null, page: 1 } : L.ask,
    world: list ? list.world : null,
    at: answered ? list.fetched_ms : 0,
    item: it && it.worlds ? { row: own, world: it.world, at: it.worlds.fetched_ms || 0, history: it.history && it.history.days === it.days ? it.history.fetched_ms || 0 : 0 } : null,
  };
  // (Not yet taken up itself: it stays as it was.)
  if (kept && !list) Object.assign(place, { world: kept.world, at: kept.at, item: place.item || kept.item });
  try {
    sessionStorage.setItem(KEPT_KEY, JSON.stringify(place));
  } catch {
    // Not remembered, then.
  }
}
function takeUp() {
  if (!kept || tab !== "market" || !pricesOn() || !canAsk()) return;
  const { world, at, item } = kept;
  kept = null;
  const had = (w, ms) => w === shownWorld() && Date.now() - ms < KEPT_MS;
  if (P.list || P.asking || P.view !== "list") return;
  if (had(world, at)) askList({}, false, true);
  if (item && had(item.world, item.at)) openItem(item.row, false, null, undefined, { history: had(item.world, item.history) });
}

// Prices turned off, or another source picked: what was read goes (the app forgets it too), the
// list put aside's too, and what's drawn of it.
function forgetPrices() {
  clearTimeout(searchTimer);
  clearTimeout(settleTimer);
  showList();
  P.list = null;
  P.listKey = null;
  P.asking = null;
  P.error = null;
  P.picked = false;
  P.seq++;
  for (const aside of Object.values(lists)) if (aside) Object.assign(aside, { list: null, listKey: null, error: null, picked: false });
  // Kina's, World Market's and Drops' too.
  Object.assign(K, { answer: null, error: null, asking: null, seq: K.seq + 1 });
  Object.assign(B, { answer: null, error: null, asking: null, seq: B.seq + 1 });
  Object.assign(D, { answer: null, error: null, asking: null, seq: D.seq + 1 });
  // (The names of the pins may be its answers' too.)
  pinFinds = [];
  pinFindsFor = null;
  if (C && C.frame) cancelAnimationFrame(C.frame);
  C = null;
  for (const id of ["p-rows", "wm-rows", "dr-rows", "k-rows", "i-worlds", "i-ask", "i-chart", "i-read", "i-period"]) $(id).replaceChildren();
}

// The cursor in the search as the page comes up, unless something in it has the keys.
function atSearch() {
  if (tab === "market" && document.activeElement === document.body) $("search").focus();
}
// A star taken off or put on (here, or by another window): nothing is asked.
tauri.event.listen("market-favourites", (e) => favouritesChanged(e.payload));
// A pin or an alert changed (here, the widget's settings, a setup taken in): nothing is asked.
tauri.event.listen("market-pins", (e) => {
  const said = e.payload;
  if (!setup || !said || typeof said !== "object") return;
  if (Array.isArray(said.pins)) pinsChanged(said.pins);
  // (The widget's look: its alert sound, which Favourites plays too.)
  if (said.look && typeof said.look === "object") setup.pins_look = said.look;
  if (Array.isArray(said.alerts)) {
    setup.alerts = said.alerts;
    // (An item shown: its boxes say the alert as it is now, unless you're typing in one.)
    if (P.item) drawAlert(P.item, ![$("i-alert-below"), $("i-alert-above")].includes(document.activeElement));
    alertsChanged();
  }
});
// (Left, or hidden: it's read as it's shown again.)
const loadIfShown = () => void (document.hidden || load());
// The alert sound's switch or volume changed (settings → sound): the setup again.
tauri.event.listen("sounds-changed", loadIfShown);
tauri.event.listen("timer-settings", loadIfShown);
tauri.event.listen("market-source", (e) => {
  if (!setup || setup.source === e.payload) return;
  setup.source = e.payload;
  drawMarket();
});
// Prices turned on or off (settings → general), or the world picked changed.
tauri.event.listen("market-prices", loadIfShown);
tauri.event.listen("market-world", loadIfShown);
// Another source picked (here, or in Settings): what was read from the one left goes; nothing is
// asked of the one picked till you do.
tauri.event.listen("market-price-source", loadIfShown);
// A price of yours typed in, changed or removed (in this window or another).
tauri.event.listen("market-own-prices", (e) => {
  yoursChanged();
  if (P.item && P.item.item === e.payload && !document.hidden) loadOwn(P.item);
});
tauri.event.listen("market-trades", () => {
  loadTrades();
  yoursChanged();
  if (P.item && !document.hidden) loadOwn(P.item);
});
// Closed (its button or Esc, panel.js): nothing more is asked till it's up again.
$("close").addEventListener("click", () => (up = false));
// (In the launcher Esc goes back a page, or nowhere: the page is told when it's left.)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !inLauncher) up = false;
});
// Left, or hidden: nothing more is asked. Shown again: whether it's up is the app's to say.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    up = false;
    openSites(false);
    shutSuggest();
    stopCount();
    if (setup) keepPlace();
    return;
  }
  countDown();
  load();
  if (inLauncher) atSearch();
});
// Your server may have become known since the window was last up.
window.addEventListener("focus", loadIfShown);
setInterval(loadTrades, POLL_MS);

let kept = null;
try {
  kept = JSON.parse(sessionStorage.getItem(KEPT_KEY));
} catch {
  // Not remembered, then.
}
if (kept) {
  Object.assign(P.ask, kept.ask);
  $("search").value = kept.text;
}
// Opened last on Favourites, World Market or Drops: its own in place (nothing asked till
// the player does).
if (LIST_TABS.includes(tab) && tab !== "market") useList(tab);
load();
if (inLauncher && !document.hidden) atSearch();
