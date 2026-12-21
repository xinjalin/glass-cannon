// The market window. [market]: with prices on, A2-Tracker's prices for a world (its list,
// searched, sorted, filtered, 50 a page; an item's ask on every world and its history), else
// items from the app's own item data (materials, gear, the shop's), found by name or ID; each
// opened on the market site picked here, or its ID copied; the site's market for your
// server. [favourites]: the items you starred (☆ by an item, kept in the settings by ID): with
// prices on, A2-Tracker's list of them all (one ask, by their IDs, when you open the tab, page,
// sort, pick a world or ↻), else the app's own data for them. [world market] (prices on):
// A2-Tracker's World Market board for the world shown (one request: every item, with the
// world's ask, the World Market's and its pool's, and the World Market's terms as given),
// sorted, filtered, searched and paged in the page, with an estimate of the profit either
// way (marketdata.js boardEstimate, the fees the answer's). [drops] (prices on): A2-Tracker's
// market drops feed, on every world or the world shown, the newest first. [kina] (prices on):
// the three Kina chests on the world shown, by what a million Kina costs in each (one list,
// by their IDs). [world market], [drops] and [kina] ask when the tab is opened with no answer
// under 5 minutes old, on ↻ and on another world (or, [drops], another pick). [my trades]:
// your own trades at the trade broker, as the game sent them to the meter (market.rs), per
// character, the newest first, with sums for the time shown.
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
// days, [favourites] opened, [world market], [drops] or [kina] opened (with no answer for it
// under 5 minutes old). A star asks nothing (taking one off in [favourites] takes its row away
// from what's shown), nor does a price alert (set, or checked: [favourites] checks its alerts
// on the list it read, the widget on its own refresh), the listing calculator, a recent
// search shown (one picked is a search, as typed), sorting, filtering, searching or paging
// [world market]'s board, switching tabs back and forth, or zooming the history's chart.
// Nothing when the page loads, while
// the window is hidden, or on a timer, but for one thing: a busy history is asked once more
// after 30 to 60 s, while it's still open and the window up. Going back from an item shows
// the list as it was, unasked.
//
// Item and character names, and everything A2-Tracker sends, are set with textContent,
// never innerHTML.

let setup = null;
// In the order of their keys, 1 to 6.
const TABS = ["market", "favourites", "worldmarket", "drops", "kina", "trades"];
let tab = TABS.includes(stored("market-tab")) ? stored("market-tab") : "market";
const favs = () => tab === "favourites";
const wmTab = () => tab === "worldmarket";
const kinaTab = () => tab === "kina";
const dropsTab = () => tab === "drops";
// The tabs that open an item (each its own view of one, P: see LIST_PARTS): [market]'s and
// [favourites]' lists are P's too; [world market]'s board and [drops]' feed are their own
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

// ---------------------------------------------------------------- favourites

// The items starred, as the app keeps them (by ID, in the order added): a star asks nothing
// of anyone; [favourites] asks A2-Tracker for them when it's opened (or paged, sorted, ↻).
const favourites = () => (setup && Array.isArray(setup.favourites) ? setup.favourites : []);
const favouritesMost = () => (setup && setup.favourites_most) || 100;
const isFavourite = (item) => favourites().includes(item);

// The star by an item: filled for a favourite; a click keeps it or lets it go.
function star(item, name) {
  const on = isFavourite(item);
  const what = name || `item ${item}`;
  const full = !on && favourites().length >= favouritesMost();
  const b = button("mk-star" + (on ? " on" : ""), on ? "★" : "☆", on ? `${what} is a favourite · click to take it off` : full ? `Your favourites are full (${favouritesMost()}, the most kept): take one off to keep ${what}` : `Keep ${what} in [favourites]`, () => setFavourite(item, !on));
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", `favourite: ${what}`);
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
  const b = button("mk-pin" + (on ? " on" : ""), "📌", on ? `${what} is pinned to the overlay's market pins widget · click to take it off` : full ? `The widget's pins are full (${pinsMost()}, the most it takes): take one off to pin ${what}` : `Pin ${what} to the overlay's market pins widget (turn the widget on in settings → overlay)`, () => setPin(item, !on));
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", `pin to the overlay: ${what}`);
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
// taken off leaves [favourites]'s rows at once, nothing asked. One added shows there when its
// list is next asked for (the tab opened, ↻, a page, an order, a world).
function favouritesChanged(list) {
  if (!setup || !Array.isArray(list)) return;
  const gone = favourites().filter((i) => !list.includes(i));
  // The rows [favourites] shows, in their order, before the change: a star with the focus
  // that goes with its row hands it to the next row's.
  const rowsShown = () => {
    if (!pricesOn()) return favouriteFinds().map((f) => f.item);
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

// An item's name to copy, beside its ID: the game's own market search takes a name, not an
// ID. The name as the app's item data has it, else A2-Tracker's; none known, the button
// can't be clicked. `short`: a row's.
function nameButton(item, name, short) {
  const known = typeof name === "string" && !!name.trim() && name !== `item ${item}`;
  // (A row's [name] is left out under 680 px, market.css: the item's name needs the room.)
  const b = button(short ? "mk-link mk-name-copy" : "mk-link", short ? "[name]" : "[copy name]", known ? `Copies “${name}” to paste in the game's own market search` : "Its name isn't known here: copy its ID instead", () => copyName(name));
  b.disabled = !known;
  b.dataset.focus = `name:${item}`;
  if (short) b.setAttribute("aria-label", known ? `copy the name ${name}` : "no name to copy");
  return b;
}
async function copyName(name) {
  try {
    await navigator.clipboard.writeText(name);
    say(`copied the name: ${name} (for the game's market search)`);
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
  li.append(star(f.item, f.name), pinButton(f.item, f.name), itemIcon(f.item, f.name, f.grade));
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
  acts.append(go, copy, nameButton(f.item, f.name, false));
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

// [favourites] with prices off: each favourite as the app's own item data has it (asked of
// the app, which asks no one), the newest first; one it doesn't have reads "item <id>".
let favFinds = null;
let favFindsFor = null;
const favouriteFinds = () => {
  const known = new Map((favFinds || []).map((f) => [f.item, f]));
  return [...favourites()].reverse().map((item) => known.get(item) || { item, name: null, grade: null, kind: null, level: null, slot: null });
};
const NO_FAVOURITES = "no favourites yet: click ☆ by an item (a row in [market], [world market] or [drops], or an item's own page) to keep it here · with prices on, their asks come in one list from A2-Tracker when you open this tab";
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
  if (favs() && !pricesOn()) drawFavouriteFinds();
  // (With prices on: the names of the favourites A2-Tracker doesn't list.)
  else if (favs() && P.view === "list") drawPrices();
}
function drawFavouriteFinds() {
  // Nothing drawn (so no icon asked for) before the window is first up.
  const ready = !!favFinds || up;
  const rows = ready ? favouriteFinds() : [];
  keepFocus(() => $("results").replaceChildren(...rows.map(resultRow)));
  $("results-empty").textContent = rows.length || favourites().length ? "" : NO_FAVOURITES;
  $("results-empty").hidden = !$("results-empty").textContent;
}

// [favourites]: how many there are, and when there's no room for more.
function drawFavouriteNote() {
  const n = favourites().length;
  const most = favouritesMost();
  const note = $("fav-note");
  note.textContent = !favs() || !n ? "" : n >= most ? `${whole(n)} favourites, the most kept: take one off (★) to star another` : pricesOn() ? "" : `${plural(n, "favourite")} · from the app's own item data (prices are off) · the newest first`;
  note.classList.toggle("full", n >= most);
  note.hidden = !note.textContent;
}

// With prices off, what the tabs that are prices alone say instead (nothing is asked).
const PRICES_OFF = {
  market: "A2-Tracker's prices are off (settings → general → market prices)",
  worldmarket: "[world market] is A2-Tracker's World Market board for your world (its asks beside the World Market's and its pool's): its prices are off, so nothing is asked · settings → general → market prices turns them on",
  drops: "[drops] is A2-Tracker's market drops feed (asks that dropped, on every world or yours): its prices are off, so nothing is asked · settings → general → market prices turns them on",
  kina: "[kina] compares the Kina chests by A2-Tracker's asks for them: its prices are off, so nothing is asked · settings → general → market prices turns them on",
};

// The [market], [favourites], [world market], [drops] and [kina] tabs: the sites, then the
// prices (on) or the app's own items (off): found by a search in [market], the ones starred in
// [favourites]; [world market], [drops] and [kina] are prices only (off, they say so).
function drawMarket() {
  drawSites();
  drawOpen();
  drawRecent();
  const on = pricesOn();
  const fav = favs();
  const wm = wmTab();
  const kina = kinaTab();
  const drops = dropsTab();
  const mt = $("market-tab");
  mt.classList.toggle("prices", on);
  mt.classList.toggle("favs", fav);
  mt.classList.toggle("wm", wm);
  mt.classList.toggle("drops", drops);
  mt.classList.toggle("kina", kina);
  mt.classList.toggle("item-view", on && !kina && P.view === "item" && !!P.item);
  for (const id of ["p-world", "go", "priced", "filters-open", "p-credit"]) $(id).hidden = !on;
  $("tools").hidden = fav || kina || wm || drops;
  $("filters").hidden = !on || !filtersOpen || fav || kina || wm || drops;
  $("results-box").hidden = on || wm || kina || drops;
  $("found").hidden = on;
  $("prices-off").textContent = PRICES_OFF[tab] || PRICES_OFF.market;
  $("prices-off").hidden = on || !setup || !setup.prices;
  $("kina").hidden = !on || !kina;
  if (!on) {
    $("wm").hidden = true;
    $("drops").hidden = true;
  }
  $("search").placeholder = on ? "item name, or ID and Enter ( / )" : "item name or ID ( / )";
  $("search").setAttribute("aria-label", on ? "Search A2-Tracker's prices by an item's name, or open an item by its ID" : "Find an item by name or ID");
  drawFavouriteNote();
  if (on) drawPrices();
  else if (wm || kina || drops) {
    $("p-list").hidden = true;
    $("p-item").hidden = true;
  } else if (fav) {
    $("p-list").hidden = true;
    $("p-item").hidden = true;
    drawFavouriteFinds();
    loadFavouriteFinds();
  } else {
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
  // The box emptied by you: your recent searches offered.
  if (!$("search").value.trim()) openRecent();
  else drawRecent();
  // Prices: asked once you stop typing for a moment (or at once with Enter); the app's own
  // items as you type. Not the whole list for a box emptied while your recent searches show
  // (you're there to pick one): Enter or [search] asks it.
  if (pricesOn()) {
    if ($("search").value.trim() || $("recent").hidden) searchTimer = setTimeout(() => searchPrices(false), TYPING_MS);
  } else searchTimer = setTimeout(search, 150);
});
$("search").addEventListener("keydown", (e) => {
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
  if (e.key !== "Enter") return;
  rememberSearch();
  if (!pricesOn()) return;
  e.preventDefault();
  clearTimeout(searchTimer);
  searchPrices(true);
});
// A search left with its text in the box (the cursor gone elsewhere: a result clicked) is
// one of your recent ones, as one Entered is.
$("search").addEventListener("change", rememberSearch);
// Offered on a click in the box (or ↓, or the box emptied), never on the cursor put there by
// the page (the window shown, or come back to): Esc then closes the window, as before.
$("search").addEventListener("click", () => openRecent());
$("search").addEventListener("blur", (e) => {
  if (!inRecent(e.relatedTarget)) closeRecent();
});

// ---- your recent searches
//
// [market]'s last searches (marketdata.js recentWith: RECENT_MOST, the newest first), kept on
// this PC only, in the page's own storage as its tab and order are: never in the settings, so
// never in an export or a shared setup. Offered while the search box has the cursor and is
// empty, once you click in it, press ↓ or empty it; one picked is searched as if typed and
// Entered (the same gate, the app's kept answers, one request at a time); [clear] forgets
// them.
let recent = recentRead(stored("market-recent"));
let recentOpen = false;
// (Set while the cursor is put back in the box by Esc: the list stays shut.)
let recentShut = false;
const inRecent = (n) => !!n && !!n.closest && !!n.closest("#recent");

function remember(text) {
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
  const show = recentOpen && tab === "market" && !$("search").value.trim() && recent.length > 0 && !(pricesOn() && P.view === "item");
  box.hidden = !show;
  $("search").setAttribute("aria-expanded", String(show));
  if (!show) return box.replaceChildren();
  const leave = (e) => {
    if (e.relatedTarget !== $("search") && !inRecent(e.relatedTarget)) closeRecent();
  };
  const items = recent.map((text, i) => {
    const b = button("mk-link mk-recent-item", text, `Search for “${text}” again, as if typed and Entered`, () => pickRecent(text));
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
  const clear = button("mk-link mk-recent-clear", "[clear]", "Forget these searches (kept on this PC only)", clearRecent);
  clear.addEventListener("mousedown", (e) => e.preventDefault());
  clear.addEventListener("blur", leave);
  box.replaceChildren(el("span", "note mk-recent-head", "recent searches"), ...items, clear);
}
// A recent search picked: in the box, and searched as if typed and Entered.
function pickRecent(text) {
  recentOpen = false;
  $("search").value = text;
  drawRecent();
  focusSearch();
  clearTimeout(searchTimer);
  remember(text);
  if (pricesOn()) searchPrices(true);
  else search();
}
function clearRecent() {
  recent = [];
  store("market-recent", "[]");
  recentOpen = false;
  drawRecent();
  focusSearch();
  say("your recent searches are forgotten");
}
// The cursor back in the box, the list left shut.
function focusSearch() {
  recentShut = true;
  $("search").focus();
  recentShut = false;
}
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
  // Something the player asked of this list while it was put aside (see LIST_PARTS).
  picked: false,
};
let filtersOpen = stored("market-filters") === "1";

// [market] and [favourites] show their lists in the same parts (the price list, an item, the
// world, the credit), and [world market] and [drops] their items in the same item view: P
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
// [world market]'s and [drops]' (whose list isn't P's: never asked for).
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
// Where a pick is made: an item's tab ([market], [favourites], [world market], [drops]), or
// [kina].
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
// asked for when its tab is back, not before ([kina]'s, when it's opened again: its answer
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

// [favourites] with prices on: the favourites A2-Tracker's answer leaves out (it doesn't list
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
// minutes). The same view isn't asked twice otherwise.
function askList(changes, again) {
  Object.assign(P.ask, changes || {});
  if (!pricesOn()) return drawMarket();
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
  // (The favourites as the app reads them for this ask.)
  const ids = a.favourites ? [...favourites()] : null;
  drawPrices();
  invoke("market_prices", { ask: a }).then(
    (answer) => {
      if (mine !== P.seq) return;
      P.asking = null;
      P.list = landed(ids ? keptOnly(answer, ids) : answer);
      P.listKey = ids && wholeFor(P.list, ids) ? priceListKey(a, favourites()) : key;
      P.error = null;
      // [favourites]' alerts, checked on this read (nothing more is asked for them).
      if (ids && P.list && Array.isArray(P.list.items)) favouritesLanded(P.list);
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
        const dir = P.ask.dir;
        const said = SORT_SAID[key];
        const b = button(`mk-col ${cls}${on ? " on" : ""}`, `${label}${on ? (dir === "asc" ? " ▲" : " ▼") : ""}`, `Sort by ${said}${on ? " the other way" : ""}`, () => sortBy(key));
        b.dataset.focus = `col:${key}`;
        b.setAttribute("aria-label", `${said}${on ? `, sorted ${dir === "asc" ? "up" : "down"}` : ""}: sort by it`);
        return b;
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
const UNLISTED = "not in A2-Tracker's list";
const unlistedRow = (f) => ({ item: f.item, name: f.name || null, app_name: f.name || null, grade: f.grade || null, grade_class: f.grade || null, category: f.kind || null, level: f.level != null ? f.level : null, price: null, listings: null, status: null, observed_ms: null, link: a2tItemLink(f.item), known: !!f.name, unlisted: true });

// A row of the list: the item (its icon, name in its grade's colour, ask, listings, when
// seen, grade, level), a button that opens it here; then its site link and its ID to copy.
// `world`: the list's, whose figures these are. `fav`: [favourites]' read, when it's one of
// its rows: its alert under its name (marked while the read meets it) and its [⚑].
function priceRow(r, now, after, world, fav) {
  const li = el("li", "mk-prow");
  const name = r.name || r.app_name || `item ${r.item}`;
  li.append(star(r.item, name), pinButton(r.item, name));
  const main = el("button", "mk-prow-main");
  main.type = "button";
  main.dataset.focus = `row:${r.item}`;
  const stale = isStale(r.price, r.observed_ms, now, after);
  const seen = agoText(r.observed_ms, now, true);
  const awaiting = r.status === "awaiting_prices";
  if (r.unlisted) li.classList.add("unlisted");
  main.append(itemIcon(r.item, name, r.grade_class));
  const cell = el("span", "c-name");
  cell.append(nameEl("mk-name", r.item, name, r.grade_class));
  // (Under the name when the window is too narrow for their columns.)
  const bits = [];
  if (r.price != null) bits.push(r.listings == null ? "listings: no data" : plural(r.listings, "listing"));
  if (seen) bits.push(`seen ${seen}${stale ? " · stale" : ""}`);
  else if (stale) bits.push("stale: not known when seen");
  cell.append(el("span", "note mk-psub" + (stale ? " stale" : ""), bits.join(" · ") || (r.unlisted ? UNLISTED : awaiting ? "not priced yet" : "no ask seen")));
  const alertLine = fav ? rowAlertLine(r, fav) : null;
  if (alertLine) cell.append(alertLine);
  if (fav && rowMet(r, fav)) {
    li.classList.add("met");
    if (FA.flashing.has(r.item)) li.classList.add("flash");
  }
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
    r.price == null ? (r.unlisted ? `no data: ${UNLISTED} (it may not know it, or not on this world)` : awaiting ? "no data: A2-Tracker hasn't priced it yet" : "no data: no ask seen") : `lowest ask ${kinaText(r.price)} Kina · ${r.listings == null ? "listings: no data" : plural(r.listings, "listing")}`,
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
  acts.append(go, copy, nameButton(item, name, short));
  return acts;
}

// What the list holds, as a line: its world, how many, when it was read.
function listSaid(L, now) {
  const a = L.asked || {};
  const listed = L.total == null ? L.items.length : L.total;
  const unlisted = a.favourites ? unlistedCount(L) : 0;
  const what = a.favourites
    ? plural(listed + unlisted, "favourite") + (unlisted ? ` (${whole(unlisted)} not in A2-Tracker's list${(L.pages || 1) > 1 ? ": prices off shows them all" : ""})` : "")
    : L.total == null
      ? `${plural(L.items.length, "item")} on this page`
      : `${plural(L.total, "item")} ${a.priced === "all" ? "in the catalogue" : "with a current ask"}`;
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
  const none = !!P.ask.favourites && !favourites().length;
  const again = world != null && (!!L || !!P.error) && (!P.error || holdOver(P.error)) && !none;
  let said = "";
  if (world == null || none) said = "";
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
  // The rows: A2-Tracker's, then (in [favourites]) the favourites it doesn't list, by the
  // app's own item data (asked of the app, which asks no one).
  const unlisted = unlistedFavourites(L);
  // (Their names asked for now: the rows are drawn again when they come.)
  const findsComing = unlisted.length > 0 && up && favFindsFor !== favourites().join(",");
  if (unlisted.length) loadFavouriteFinds();
  const known = new Map((favFinds || []).map((f) => [f.item, f]));
  let data = L ? [...L.items, ...unlisted.map((i) => unlistedRow(known.get(i) || { item: i }))] : [];
  // [favourites]: its alerts on this read, and the rows met first or only those, as picked.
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
  const empty = $("p-empty");
  const moves = [];
  const fav = !!P.ask.favourites;
  const wName = (worldOf(world) || {}).name || "this world";
  if (world == null) empty.replaceChildren(el("div", "", "pick a world above to see its prices: they're a world's own, and the meter hasn't seen yours yet (it learns it the first time it sees you in game)"));
  else if (fav && !favourites().length) {
    empty.replaceChildren(el("div", "", NO_FAVOURITES));
    moves.push(button("mk-link", "[go to market]", "Find an item to star (1)", () => showTab("market")));
  } else if (P.error && !L) {
    const words = el("div", "mk-warn bad");
    refusalLine(words, P.error);
    empty.replaceChildren(words);
    if (canRetry(P.error)) moves.push(button("mk-link", "[try again]", "Ask A2-Tracker again", () => askList({}, true)));
  } else if (!L && asking) empty.replaceChildren(el("div", "", "asking A2-Tracker…"));
  else if (!L && fav) {
    empty.replaceChildren(el("div", "", `A2-Tracker's prices for your ${plural(favourites().length, "favourite")} on ${wName}, in one list · nothing is asked until you do`));
    moves.push(button("mk-link", "[show their prices]", "Ask A2-Tracker for your favourites' asks on this world", () => askList({}, true)));
  } else if (!L) {
    empty.replaceChildren(el("div", "", `A2-Tracker's prices for ${wName}: type an item's name and press Enter, or see every item with an ask, 50 a page · nothing is asked until you do`));
    moves.push(button("mk-link", "[show the current asks]", "Ask A2-Tracker for the first page of its list", () => askList({ page: 1 }, true)));
  } else if (L && !rows.length && onlyMet) {
    empty.replaceChildren(el("div", "", `none of your alerts met on this read${(L.pages || 1) > 1 ? " (this page)" : ""}`));
    moves.push(button("mk-link", "[show them all]", "Every favourite on this read again", () => {
      FA.only = false;
      drawPriceList();
    }));
  } else if (L && !rows.length && fav) {
    empty.replaceChildren(el("div", "", L.page > 1 ? "none of your favourites on this page" : "none of your favourites are left in this list: ↻ asks for them again"));
    if (L.page > 1) moves.push(button("mk-link", "[the first page]", "Your favourites' first page", () => askList({ page: 1 })));
  } else if (L && !rows.length) {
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
  $("filters").hidden = !filtersOpen || favs() || kinaTab() || ownTab();
  $("f-clear").disabled = !n;
  for (const b of document.querySelectorAll("#priced [data-priced]")) b.setAttribute("aria-selected", String(b.dataset.priced === P.ask.priced));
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
  clearTimeout(searchTimer);
  rememberSearch();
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
  // (Its alert's boxes filled afresh when an item is opened again: the alert may have been
  // changed meanwhile, by a row's [⚑] or the widget's settings.)
  alertFor = null;
}

// Back from an item: the list as it was (nothing asked), where it was scrolled to; asked
// again only when the world was changed meanwhile.
function backToList() {
  clearTimeout(searchTimer);
  const item = P.item ? P.item.item : null;
  showList();
  drawPrices();
  $("p-box").scrollTop = P.listScroll;
  const row = item != null && !ownTab() ? document.querySelector(`[data-focus="row:${item}"]`) : null;
  if (ownTab()) {
    // [world market]'s board or [drops]' feed, as it was; asked again only when what's held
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
// world it's opened on (a drop's), else the world shown.
function openItem(r, again, rowWorld, onWorld) {
  const world = onWorld != null ? onWorld : shownWorld();
  if (!canAsk() || world == null) return;
  clearTimeout(searchTimer);
  if (!again) P.listScroll = $("p-box").scrollTop;
  const from = rowWorld !== undefined ? rowWorld : P.item ? P.item.rowWorld : null;
  if (P.item) clearTimeout(P.item.retry);
  P.view = "item";
  P.item = { row: r, rowWorld: from, item: r.item, world, days: P.days, seq: ++P.itemSeq, worlds: null, worldsError: null, askingWorlds: false, history: null, historyError: null, askingHistory: false, histSeq: 0, retry: null, retryAt: null };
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
  $("i-head").replaceChildren(itemIcon(it.item, name, grade), what, star(it.item, name), pinButton(it.item, name));
  return name;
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
  const box = $("i-ask");
  const head = el("div", "mk-ask-head");
  head.append(el("span", "note", `lowest ask on ${world ? world.name : `world ${it.world}`}${world ? ` (${world.region} · ${world.side})` : ""}`), itemActs(it.item, it.row.app_name || name, false));
  const line = el("div", "mk-ask-line");
  line.append(el("span", "mk-ask-price" + (price == null ? " none" : ""), price != null ? `${kinaText(price)}${chest ? "" : " Kina"}` : read ? "no data" : "not read"));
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
  const parts = [head, line];
  if (chest) parts.push(el("div", "note", "a Kina chest: a market of its own, apart from items; its asks aren't in Kina"));
  if (!w && it.askingWorlds && read) parts.push(el("div", "note", "asking A2-Tracker…"));
  box.replaceChildren(...parts);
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
  for (const b of document.querySelectorAll("#c-market [data-calc]")) b.setAttribute("aria-selected", String(b.dataset.calc === CALC.market));
  const each = calcAmount($("c-each").value);
  const count = $("c-count").value.trim() ? calcAmount($("c-count").value) : 1;
  const out = $("c-sums");
  const tax = MARKET_TAX_PCT[CALC.market];
  const where = CALC.market === "world" ? "the World Market" : "your server's market";
  if (each == null) out.replaceChildren(el("div", "note", "type a price each (in Kina) to see the fee, the tax and what you'd receive"));
  else if (each === false || count === false) out.replaceChildren(el("div", "note bad", "a price each and a quantity are whole numbers, 1 or more, with no decimal part"));
  else {
    const s = listingSums(each, count, CALC.market);
    if (!s) out.replaceChildren(el("div", "note bad", "that's more Kina than this can work out exactly"));
    else {
      const line = (label, value, note, cls) => {
        const d = el("div", "mk-calc-row" + (cls ? ` ${cls}` : ""));
        const said = el("span", "note", note);
        // (Cut short in a narrow window: whole in its tooltip.)
        if (note) said.title = note;
        d.append(el("span", "mk-calc-label", label), el("span", "mk-calc-fig", `${kinaText(value)} Kina`), said);
        return d;
      };
      out.replaceChildren(
        line("price", s.total, count > 1 ? `${kinaText(each)} × ${whole(count)}` : CALC.prefill && $("c-each").value === CALC.prefill ? "its current ask here" : ""),
        line(`listing fee (${LISTING_FEE_PCT}%)`, s.fee, "paid as you list"),
        line(`tax (${tax}%)`, s.tax, `kept by ${where} when it sells`),
        line("you receive", s.receive, "at the Settlement screen, once it sells", "mk-calc-main"),
        line("after the fee", s.net, "what you receive less the fee"),
      );
    }
  }
  $("c-note").textContent = `the game's own rates, as seen on 20 and 21 December 2026: a fee of ${LISTING_FEE_PCT}% of the price, rounded down (as both fees seen were), and a tax of ${MARKET_TAX_PCT.server}% on your server's market or ${MARKET_TAX_PCT.world}% on the World Market; the game calls the tax rate "current", so it can change · what you receive is worked rounded down, the tax being what's left: a guess, as no sale seen shows how the game rounds it (it can be 1 Kina off) · for more than one, worked on the whole price: a guess (only one-item listings were seen) · asks nothing`;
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
  below.setAttribute("aria-label", `Alert when its ask on the market window's world is at or below this,${unit}`);
  above.setAttribute("aria-label", `Alert when its ask on the market window's world is at or above this,${unit}`);
  // The world the widget reads and checks: the market window's (the one picked, else yours),
  // which isn't always the one this item is shown on (a drop's).
  const shown = shownWorld();
  const wo = shown != null ? worldOf(shown) : null;
  const on = shown == null ? "the market window's world (none known yet)" : `${wo ? wo.name : `world ${shown}`}, the market window's world`;
  const said = [];
  if (a) said.push(`set: ${[a.below != null ? `at or below ${kinaText(a.below)}` : null, a.above != null ? `at or above ${kinaText(a.above)}` : null].filter(Boolean).join(" · ")}${chest ? " (its own currency, not Kina)" : " Kina"}`);
  else said.push("none set");
  const where = [isPinned(it.item) ? "the widget's ↻ lands" : null, isFavourite(it.item) ? "[favourites]' list is read" : null].filter(Boolean);
  said.push(where.length ? `checked when ${where.join(" or ")}, against a current ask on ${on}` : "📌 pin it (the overlay's widget) or ☆ star it ([favourites]) to have it checked");
  $("i-alert-said").textContent = said.join(" · ");
}

// An alert as typed in two boxes ("at or below", "at or above"): { below, above } (none for
// an empty box), or { why } when it can't be one. `chest`: a Kina chest's (its own currency).
function alertTyped(belowText, aboveText, chest) {
  const below = alertPrice(belowText);
  const above = alertPrice(aboveText);
  if (below === false || above === false) return { why: `a price is a whole number${chest ? " (in the chest's own currency, not Kina)" : " of Kina"}, 1 or more (or leave the box empty)` };
  // Both set: a band, "at or below" under "at or above" (else every price meets one of them).
  if (below != null && above != null && below >= above) return { why: "'at or below' must be under 'at or above' (else every price meets one of them)" };
  return { below, above };
}

// Keeps an item's alert (both none: clears it), asking nothing of anyone; the alerts as the
// app has them now, or why not (thrown). The widget, the item's boxes and [favourites]' rows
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

// The alerts changed (here, or in another window): the rows of [favourites] that show them
// follow, asking nothing.
function alertsChanged() {
  if (favs() && P.view === "list" && pricesOn()) drawPriceList();
}

// ---- your price alerts in [favourites]
//
// The list [favourites] reads (when it's opened, ↻, a page, an order, a world: the player's
// own asks, and no other) is the one its alerts are checked on: no request is made for them.
// Each row with an alert shows it, marked while that read meets it (marketdata.js
// priceAlertMet, the widget's own rule: a current ask, never a stale one or no data); a read
// whose figures meet an alert they hadn't met before (a new ask, a new seen-time, another
// world, or the alert changed) flashes those rows once and plays the alert sound once (the
// widget's, if it's on: settings → sound and the widget's own switch), only while the window
// is up. The same figures again flash and sound nothing, however they come: the app's kept
// answer (within its 5 minutes), another order or page, or going back to one.
const FA = {
  // [only met]: only the rows whose alert the read meets (for this run); [met first]: those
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

// The favourites' list shown, when [favourites] shows its read.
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
// switch and volume (settings → sound); never while the window is hidden. Whether it played.
function alertSound() {
  const choice = priceAlertSound(setup && setup.pins_look);
  const s = setup && setup.sound;
  if (!choice || !s || !s.on || !canAsk() || typeof hearChoice !== "function") return false;
  if (typeof soundVolume !== "undefined") soundVolume = Math.max(0.05, Math.min(1, (Number(s.volume) || 100) / 100));
  hearChoice(choice, typeof CHIMES !== "undefined" ? CHIMES.price : undefined);
  return true;
}

// A row's alert, under its name: its thresholds, marked when met.
function rowAlertLine(r, L) {
  const a = alertOf(r.item);
  if (!a) return null;
  const met = rowMet(r, L);
  const unit = chestRow(r) ? " (its own currency)" : " Kina";
  const line = el("span", "note mk-palert" + (met ? " met" : ""), `⚑ ${met ? "alert met: " : "alert "}${priceAlertText(a)}${unit}`);
  // (Its thresholds first: a narrow row cuts the line short.)
  line.title = `Your alert: ${priceAlertText(a)}${unit}\n` + (met
    ? "Its current ask on this read meets your alert"
    : r.price == null
      ? "No ask on this read: no data never meets an alert"
      : isStale(r.price, r.observed_ms, L.landed_ms != null ? L.landed_ms : L.fetched_ms, L.stale_after_s)
        ? "Its ask on this read is stale: a stale ask never meets an alert"
        : "Its ask on this read doesn't meet your alert");
  return line;
}

// The row's [⚑]: sets, changes or clears its alert in place.
function rowAlertButton(r, name) {
  const a = alertOf(r.item);
  const open = FA.editing === r.item;
  const b = button("mk-link mk-alert-open" + (a ? " on" : ""), "[⚑]", a ? `Your alert on ${name}: ${priceAlertText(a)} · click to change or clear it` : `Set a price alert on ${name}`, () => editRowAlert(r.item, !open));
  b.dataset.focus = `alert:${r.item}`;
  b.setAttribute("aria-expanded", String(open));
  b.setAttribute("aria-label", `price alert: ${name}`);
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

// The boxes under a row: "at or below", "at or above", [set], [clear], [×].
function rowAlertEditor(r, name) {
  const chest = chestRow(r);
  const box = el("div", "mk-row-alert");
  box.dataset.alertEditor = String(r.item);
  const field = (key, label) => {
    const l = el("label", "mk-alert-field", `${label} `);
    const i = el("input", "mk-level mk-alert-in");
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
  const set = button("mk-link", "[set]", "Keep this alert (Enter in a box does too)", () => saveRowAlert(r, false));
  set.dataset.focus = `fa-set:${r.item}`;
  box.append(set);
  if (alertOf(r.item)) {
    const clear = button("mk-link", "[clear]", "Take this item's alert away", () => saveRowAlert(r, true));
    clear.dataset.focus = `fa-clear:${r.item}`;
    box.append(clear);
  }
  const close = button("mk-link", "[×]", "Close, keeping the alert as it was (Esc)", () => editRowAlert(r.item, false));
  close.setAttribute("aria-label", "close the alert's boxes");
  box.append(close);
  // (The widget checks only its pins.)
  const checked = `checked on each read of [favourites]${isPinned(r.item) ? ", and the widget's" : " · 📌 pin it to have the widget check it too"}`;
  box.append(el("span", "note mk-row-alert-said", FA.said || `${chest ? "in the chest's own currency, not Kina" : "in Kina"} · ${checked}`));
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

// The line over [favourites]' rows: how many of their alerts this read meets, [only met],
// [met first]. Hidden when none of them has an alert.
function drawFavouriteAlerts(L, data) {
  const line = $("p-alerts");
  const set = L ? data.filter((r) => alertOf(r.item)) : [];
  // (No alert left on its read: [only met] goes, or the list would stay empty.)
  if (L && !set.length) FA.only = false;
  line.hidden = !set.length;
  if (!set.length) return;
  const met = set.filter((r) => rowMet(r, L)).length;
  const page = (L.pages || 1) > 1 ? " (this page)" : "";
  $("p-alerts-said").textContent = met ? `⚑ ${whole(met)} of ${plural(set.length, "alert")} met on this read${page}` : `none of your ${plural(set.length, "alert")} met on this read${page}`;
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
  drawAsk(it, name, now);
  drawAlert(it, false);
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
// figures don't hang on the chart (a row is marked while the chart reads its ask).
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
// moves a zoomed chart along, a double click (or 0, or [reset]) shows the whole period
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
const CH_H = 150;
const CH_PAD = { l: 44, r: 10, t: 8, b: 20 };
// Marks closer together than this (px) are folded.
const FOLD_PX = 3;
let chartWidth = 0;
// The chart shown: its marks, the whole period and the view of it, what's being read.
let C = null;

function drawChart(h) {
  const box = $("i-chart");
  const W = Math.max(220, Math.floor(box.clientWidth || 320));
  chartWidth = W;
  // The same history drawn again at the same width (the window focused or shown again, the
  // worlds' answer, a star): the chart stays as it is, with its zoom, a drag under way, the
  // keys' focus and what's read (the period's rows, drawn anew, are marked again).
  if (C && C.h === h && C.W === W && C.chart.parentElement === box) return markPeriod(C);
  const HOUR = 3_600_000;
  const runs = hourRuns(h.hours).map((run) => run.map((m) => ({ ...m, hour: true, listings: listingsIn(h.points, m.start, m.end) })));
  const hourly = runs.flat();
  const rolled = new Set(hourly.map((m) => m.start));
  const steps = stepRuns((h.points || []).filter((p) => p && typeof p.at_ms === "number" && !rolled.has(Math.floor(p.at_ms / HOUR) * HOUR)));
  const marks = [...hourly, ...steps.flat()].sort((a, b) => a.at - b.at);
  if (!marks.length) {
    if (C && C.frame) cancelAnimationFrame(C.frame);
    C = null;
    box.replaceChildren(el("p", "note", h.available === false ? `no history for this item on this world${h.availability ? ` (${h.availability})` : ""}` : "no asks seen in this time"));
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
  C = { key, h, W, runs, steps, marks, whole, view, chart, layer, rule, dot, at: -1, readT: null, gapAt: null, frame: 0, drag: null, what, kinds, folded: false };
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
  for (const tk of timeTicks(v.from, v.to, Math.max(2, Math.floor(plotW / 70)))) {
    parts.push(svg("line", "ch-grid", { x1: round(x(tk.at)), x2: round(x(tk.at)), y1: CH_PAD.t, y2: CH_H - CH_PAD.b }));
    const t = svg("text", "ch-label", { x: round(x(tk.at)), y: CH_H - 6, "text-anchor": "middle" });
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
  const listings = ["listings", m.listings == null ? "no data" : countText(m.listings)];
  if (m.hour) readOut([["hour", `${dateAndTime(m.start)}–${timeOfDay(m.end)}`], ["average ask", kinaText(m.average)], ["lowest – highest", `${kinaText(m.lowest)} – ${kinaText(m.highest)}`], listings]);
  else readOut([["ask seen", dateAndTime(m.at)], ["lowest ask", kinaText(m.price)], ["held until", m.until > m.at ? (sameDay(m.at, m.until) ? timeOfDay(m.until) : dateAndTime(m.until)) : "its latest"], listings]);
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
  readOut([["time", dateAndTime(t)], ["lowest ask", null], ["no ask seen", `${before ? edge(markEnd(before)) : "the start"} – ${after ? edge(markStart(after)) : "now"}`], ["listings", null]]);
  for (const tr of $("i-period").children) tr.classList.remove("on");
}

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// The read-out: four places, each a label and its figure, in the same place whatever is read.
function readOut(slots) {
  $("i-read").replaceChildren(
    ...slots.map(([label, value], i) => {
      const s = el("span", `r-slot r-${["when", "price", "range", "count"][i]}`);
      const dim = value == null || value === "no data";
      s.append(el("span", "r-label", label), el("span", dim ? "r-value none" : "r-value", value == null ? "none" : value));
      return s;
    }),
  );
}

// Nothing read: how to read it, and (the hint line) how to zoom and show it all again.
function leaveChart(c) {
  c.at = -1;
  c.gapAt = null;
  placeMark(c);
  $("i-read").replaceChildren(el("span", "r-hint", `point at the chart (or focus it and use ← →) to read ${c.what}`), el("span", "r-hint", "over it the wheel zooms it (not the window), as do + −; drag to move along, double-click or 0 for it all"));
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

// Under the read-out, zoomed in: what span is shown, and [reset]. Then what's drawn.
function drawZoomLine(c) {
  const v = c.view;
  const zoomed = zoomedIn(v, c.whole);
  $("i-zoom").hidden = !zoomed;
  $("i-zoom-said").textContent = zoomed ? `showing ${dateAndTime(v.from)} – ${sameDay(v.from, v.to) ? timeOfDay(v.to) : dateAndTime(v.to)}: ${zoomSpanText(v.to - v.from)} of ${zoomSpanText(c.whole.to - c.whole.from)}` : "";
  const h = c.h;
  const kind = h.market_kind === "kina-chests" ? " · Kina chests: a market of their own" : "";
  const notes = [];
  if (c.runs.length) notes.push("the line: each hour's average lowest ask; the band: the hour's lowest to highest");
  if (c.steps.length) notes.push(c.runs.length ? "the steps: its latest asks, as A2-Tracker saw each, held until it next looked" : "each step: the lowest ask as A2-Tracker saw it, held until it next looked");
  if (c.folded) notes.push("where too thick to draw one by one: their lowest to highest as a band, their average as the line (zoom in to see each)");
  $("i-chart-note").textContent = `${notes.join("; ")}; a gap: no ask seen then · in your local time${kind}`;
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
    if (h && P.view === "item" && Math.abs($("i-chart").clientWidth - chartWidth) > 4) drawChart(h);
  }, 150);
}).observe($("i-chart"));

// ---- whose prices, and their page

function drawCredit() {
  const item = LIST_TABS.includes(tab) && P.view === "item" && P.item ? P.item.item : null;
  const held = item != null ? null : wmTab() ? boardHeld() : dropsTab() ? dropsHeld() : kinaTab() ? kinaHeld() : P.list;
  const delay = (held && held.delay_s) || (setup && setup.prices && setup.prices.delay_s) || 300;
  const s = site();
  const elsewhere = s.id !== MARKET_SITES[0].id && (item != null || !ownTab()) ? ` · items open on ${s.name}; the prices are A2-Tracker's` : "";
  const whose = item != null ? "prices: A2-Tracker's public view · lowest asks, not sales" : wmTab() ? "prices: A2-Tracker's World Market board · lowest asks, not sales" : dropsTab() ? "drops: A2-Tracker's market drops feed · asks, not sales" : "prices: A2-Tracker's public view · lowest asks, not sales";
  // (On an item, the question its asks leave, "what did it last sell for?", is answered under
  // its ask, #i-sold-note: in the game.)
  $("credit-said").textContent = `${whose} · ${Math.round(delay / 60)} min behind${elsewhere}`;
  const b = $("credit-link");
  // [kina]: A2-Tracker's own page comparing the chests.
  if (kinaTab()) {
    b.textContent = "[A2-Tracker's Kina pricing ↗]";
    b.title = `Opens ${A2T_KINA} in your browser: A2-Tracker's own page comparing the Kina chests`;
    b.onclick = () => openLink({ url: A2T_KINA, host: "a2-tracker.com" });
    return;
  }
  // [world market]'s board: A2-Tracker's own World Market page; [drops]': its market deals.
  if (wmTab() && item == null) {
    b.textContent = "[A2-Tracker's World Market ↗]";
    b.title = `Opens ${A2T_WORLD_MARKET} in your browser: A2-Tracker's own World Market page`;
    b.onclick = () => openLink({ url: A2T_WORLD_MARKET, host: "a2-tracker.com" });
    return;
  }
  if (dropsTab() && item == null) {
    b.textContent = "[A2-Tracker's market deals ↗]";
    b.title = `Opens ${A2T_MARKET_DEALS} in your browser: A2-Tracker's own page of the market drops`;
    b.onclick = () => openLink({ url: A2T_MARKET_DEALS, host: "a2-tracker.com" });
    return;
  }
  // The favourites' page there: its whole catalogue (A2-Tracker's address takes no IDs).
  const url = item != null ? a2tItemLink(item) : P.list && !P.asking && P.list.link ? P.list.link : a2tListLink(P.ask.favourites ? { ...P.ask, page: 1, priced: "all" } : P.ask);
  b.textContent = item != null ? "[this item on A2-Tracker ↗]" : "[A2-Tracker ↗]";
  b.title = item == null && P.ask.favourites ? `Opens ${url} in your browser: A2-Tracker's own list (its page can't be opened on your favourites alone)` : `Opens ${url} in your browser: A2-Tracker's own page for what's shown`;
  b.onclick = () => openLink({ url, host: "a2-tracker.com" });
}

const BACK = { favourites: ["[← favourites]", "Back to your favourites (Esc)"], worldmarket: ["[← world market]", "Back to the World Market board (Esc)"], drops: ["[← drops]", "Back to the drops (Esc)"] };
function drawPrices() {
  const world = shownWorld();
  drawWorld();
  $("wm").hidden = true;
  $("drops").hidden = true;
  if (kinaTab()) {
    $("p-list").hidden = true;
    $("p-item").hidden = true;
    drawKina();
    drawCredit();
    return;
  }
  drawFilters();
  // (An item opened from a drop is on the drop's world, whatever world is shown.)
  const item = P.view === "item" && !!P.item && (world != null || dropsTab());
  $("market-tab").classList.toggle("item-view", item);
  $("p-list").hidden = item || ownTab();
  $("p-item").hidden = !item;
  $("wm").hidden = item || !wmTab();
  $("drops").hidden = item || !dropsTab();
  const [back, backTitle] = BACK[listMode] || ["[← list]", "Back to the list (Esc)"];
  $("i-back").textContent = back;
  $("i-back").title = backTitle;
  if (item) drawItem();
  else if (wmTab()) drawBoard();
  else if (dropsTab()) drawDrops();
  else drawPriceList();
  drawCredit();
}

// ---------------------------------------------------------------- [kina]: the Kina chests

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
  if (!pricesOn() || world == null || !canAsk()) return drawKina();
  if (K.asking === world) return;
  const mine = ++K.seq;
  K.asking = world;
  drawKina();
  invoke("market_prices", { ask: { world, chests: true } }).then(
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
      if (r.kind === "off") setup.prices.enabled = false;
      if (r.kind === "no_world") setup.prices.shown = null;
      if (kinaTab()) drawMarket();
    },
  );
}

// The answer held for the world shown, if any (another world's is never shown as this one's).
const kinaHeld = () => (K.answer && K.answer.world === shownWorld() ? K.answer : null);

// [kina] opened: asked for unless the answer held for this world is under 5 minutes old (or
// what came back last can't be asked again yet).
function kinaOpened() {
  const held = kinaHeld();
  if (held && !held.warning && Date.now() - (held.fetched_ms || 0) < KINA_FRESH_MS) return;
  if (K.error && K.error.world === shownWorld() && !canRetry(K.error)) return;
  askKina();
}

// Another world picked in [kina]: its chests are asked for.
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
  head.append(itemIcon(c.item, name, c.grade));
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name", c.item, name, c.grade));
  what.append(el("span", "note mk-sub", `holds ${whole(c.kinah)} Kina · ID ${c.item}`));
  head.append(what);
  const fig = el("span", "mk-kfig");
  if (c.state === "none") fig.append(el("span", "mk-kper none", "no data"));
  else {
    fig.append(el("span", "mk-kper", perMillionText(c.perMillionX100, c.currency)), el("span", "note mk-kunit", " per 1M Kina"));
  }
  head.append(fig);
  const mark = el("span", "mk-kmark");
  if (c.cheapest) mark.append(el("span", "mk-kbest", "cheapest"));
  else if (c.overPct != null) mark.append(el("span", "mk-kover", `${pctText(c.overPct)} vs cheapest`));
  else if (c.state === "stale") mark.append(el("span", "stale", "stale: not compared"));
  else if (c.state === "none") mark.append(el("span", "none", "not compared"));
  head.append(mark);
  li.append(head);
  // Its ask, listings and when seen (stale marked); then its World Market pool, if given.
  const seen = agoText(c.observed_ms, now);
  const bits =
    c.state === "none"
      ? [c.listings == null ? "no ask seen" : `no ask seen · ${plural(c.listings, "listing")}`]
      : [`ask ${kinaText(c.ask)}${c.currency ? ` ${c.currency}` : ""}`, c.listings == null ? "listings: no data" : plural(c.listings, "listing"), seen ? `seen ${seen}` : "not known when seen"];
  const line = el("div", "note mk-kline" + (c.state === "stale" ? " stale" : ""), bits.join(" · "));
  if (c.state === "stale") line.append(el("span", "", c.observed_ms == null ? " · stale: not known when it was seen, left out of the comparison" : ` · stale: seen over ${Math.round(after / 60)} min ago, left out of the comparison`));
  li.append(line);
  if (c.pool) {
    const p = c.pool;
    li.append(el("div", "note mk-kline mk-kpool", `World Market pool, per 1M Kina: lowest ${p.cheapestX100 == null ? "no data" : perMillionText(p.cheapestX100, c.currency)} · median ${p.medianX100 == null ? "no data" : perMillionText(p.medianX100, c.currency)}${p.servers != null ? ` · ${plural(p.servers, "server")} with an ask` : ""}`));
  }
  li.title = [
    `${name} · ID ${c.item} · holds ${whole(c.kinah)} Kina`,
    c.state === "none" ? "no data: no ask seen" : `lowest ask ${kinaText(c.ask)}${c.currency ? ` ${c.currency}` : " (A2-Tracker doesn't name the currency)"} · per 1,000,000 Kina: ${kinaText(c.ask)} × 1,000,000 ÷ ${whole(c.kinah)} = ${hundredthsText(c.perMillionX100)}`,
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
  const said = A ? [A.world_name || `world ${A.world}`, `read ${agoText(A.fetched_ms, now)}${A.cached ? " (kept from before)" : ""}`].join(" · ") : "";
  $("k-status").textContent = world == null ? "" : asking ? (said ? `asking A2-Tracker… · ${said}` : "asking A2-Tracker…") : said;
  $("k-again").hidden = world == null || (!A && !e) || (!!e && !holdOver(e));
  const warn = $("k-warn");
  warn.replaceChildren();
  warn.hidden = true;
  warn.classList.remove("bad");
  if (e && A) refusalLine(warn, e, "the chests below are as read before");
  else if (A && A.warning) refusalLine(warn, refusal(A.warning), `these are the chests as read ${agoText(A.fetched_ms, now)}`);
  const after = (A && A.stale_after_s) || (setup && setup.prices && setup.prices.stale_after_s) || 900;
  const k = A ? kinaPricing(A.items, kinaChests(), now, after) : null;
  keepFocus(() => $("k-rows").replaceChildren(...(k ? k.chests.map((c) => kinaRow(c, now, after)) : [])));
  // Nothing to show: say why, with what can be done.
  const empty = $("k-empty");
  const moves = [];
  const wName = (worldOf(world) || {}).name || "this world";
  if (world == null) empty.replaceChildren(el("div", "", "pick a world above to compare its Kina chests: their asks are a world's own"));
  else if (e && !A) {
    const words = el("div", "mk-warn bad");
    refusalLine(words, e);
    empty.replaceChildren(words);
    if (canRetry(e)) moves.push(button("mk-link", "[try again]", "Ask A2-Tracker again", () => askKina()));
  } else if (!A && asking) empty.replaceChildren(el("div", "", "asking A2-Tracker…"));
  else if (!A) {
    empty.replaceChildren(el("div", "", `the three Kina chests on ${wName}, by what a million Kina costs in each: asked of A2-Tracker when you open this tab (in one request)`));
    moves.push(button("mk-link", "[show the chests' asks]", "Ask A2-Tracker for the Kina chests' asks on this world", () => askKina()));
  } else empty.replaceChildren();
  if (moves.length) empty.append(el("div", "", ""), ...moves);
  empty.hidden = !empty.childNodes.length;
  // How it's worked out, and in what.
  const notes = [];
  if (k && k.mixed) notes.push("these asks aren't all in one market and currency, so none is named the cheapest");
  else if (k && k.compared && !k.currency) notes.push("A2-Tracker's answer doesn't name the currency the chests sell for, so none is named here");
  if (k) notes.push("per 1M Kina: the lowest ask × 1,000,000 ÷ the Kina the chest holds, worked out exactly and rounded half up to a hundredth; the cheapest is found on the exact figures, and the others' difference from it rounded half up to a tenth of a percent", `an ask seen over ${Math.round(after / 60)} minutes ago is shown, marked stale and left out of the comparison, as is a chest with no ask (no data)`);
  $("k-note").textContent = notes.join(" · ");
}

// ---------------------------------------------------------------- [world market]: the board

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
  if (!pricesOn() || world == null || !canAsk()) return drawBoard();
  if (B.asking === world) return;
  const mine = ++B.seq;
  B.asking = world;
  drawBoard();
  invoke("market_board", { world }).then(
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
      if (r.kind === "off") setup.prices.enabled = false;
      if (r.kind === "no_world") setup.prices.shown = null;
      if (wmTab()) drawMarket();
    },
  );
}

// The board held for the world shown, if any (another world's is never shown as this one's).
const boardHeld = () => (B.answer && Array.isArray(B.answer.rows) && B.answer.world === shownWorld() ? B.answer : null);

// [world market] opened (or back to it from an item): asked for unless the board held for this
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
  ["item", "name", "h-name"],
  ["profit", "profit", "h-profit"],
  ["%", "pct", "h-pct"],
  ["yours", "yours", "h-yours"],
  ["pool med.", "median", "h-med"],
  ["WM ask", "wm", "h-wm"],
  ["cheaper", "cheaper", "h-cheaper"],
  ["pool low", "cheapest", "h-low"],
  ["place", "place", "h-place"],
  ["region", "region", "h-region"],
  ["all", "global", "h-global"],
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
        const b = button(`mk-col ${cls}${on ? " on" : ""}`, `${label}${on ? (BV.dir === "asc" ? " ▲" : " ▼") : ""}`, `Sort the whole board by ${BOARD_SAID[key]}${on ? " the other way" : ""} (nothing is asked)`, () => sortBoard(key));
        b.dataset.focus = `wcol:${key}`;
        b.setAttribute("aria-label", `${BOARD_SAID[key]}${on ? `, sorted ${BV.dir === "asc" ? "up" : "down"}` : ""}: sort by it`);
        return b;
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
  const url = link || a2tItemLink(item);
  const what = name || `item ${item}`;
  const go = button("mk-link", "[↗]", url ? `Opens ${url} in your browser: ${what} on A2-Tracker` : "", () => openLink({ url, host: "a2-tracker.com", why: "no page for it" }));
  go.disabled = !url;
  go.setAttribute("aria-label", `open ${what} on A2-Tracker`);
  const copy = button("mk-link", "[ID]", `Copies ${item} to paste in a site's search`, () => copyId({ item, name: what }));
  copy.setAttribute("aria-label", `copy ID ${item}`);
  const acts = el("div", "mk-acts");
  acts.append(go, copy, nameButton(item, name, true));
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
// world's, the World Market's) is marked as [market] marks one (the warning colour and "!"),
// still shown and counted; an estimate from one is set in italics. Every figure in full in
// the tooltip. A click opens the item, as in [market]; [↗] is its page on A2-Tracker.
function boardRow(r, f, A, now) {
  const li = el("li", "mk-prow mk-brow" + (f.chest ? " chest" : "") + (f.estStale ? " on-stale" : ""));
  const name = f.name;
  li.append(star(r.item, name), pinButton(r.item, name));
  const main = el("button", "mk-prow-main");
  main.type = "button";
  main.dataset.focus = `wrow:${r.item}`;
  main.append(itemIcon(r.item, name, r.grade_class));
  const cell = el("span", "c-name");
  cell.append(nameEl("mk-name", r.item, name, r.grade_class));
  main.append(cell);
  // The stale mark: the warning colour (the caller's class) and "!" in a place of its own,
  // never cut with the figure.
  const marked = (node, stale) => {
    if (stale) node.append(el("span", "mk-stale-mark", "!"));
    return node;
  };
  const dim = f.estStale ? " on-stale" : "";
  const fig = (cls, v, text, stale) => {
    const node = el("span", cls + (v == null ? " none" : stale ? " stale" : ""));
    node.append(el("span", "mk-fig", v == null ? "no data" : text));
    node.setAttribute("aria-hidden", "true");
    return marked(node, stale && v != null);
  };
  main.append(
    fig("c-profit" + (f.profit != null && f.profit < 0 ? " loss" : "") + dim, f.profit, columnKinaText(f.profit, true)),
    fig("c-pct" + dim, f.pct, columnPctText(f.pct)),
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
  const sub = el("span", "note mk-bsub");
  const bit = (cls, text, stale, seen) => {
    const node = marked(el("span", cls + (stale ? " stale" : ""), text), stale);
    if (stale && seen !== undefined) node.append(staleSaid(seen));
    sub.append(node);
  };
  bit("s-est", f.chest ? "profit: no estimate" : `profit ${signedKinaText(f.profit)}${f.pct != null ? ` (${pctText(f.pct)})` : ""}`);
  if (f.estStale) bit("s-stale stale", "from a stale ask");
  if (f.chest) bit("s-chest", "Kina chest: not in Kina");
  bit("s-yours", `yours ${kinaText(f.yours)}`, f.yoursStale && f.yours != null, f.yoursSeen);
  bit("s-med", `pool med. ${kinaText(f.median)}`);
  bit("s-wm", `WM ${kinaText(f.wm)}`, f.wmStale && f.wm != null, f.wmSeen);
  bit("s-cheaper", `cheaper: ${f.cheaper || "no data"}`);
  bit("s-low", `pool low ${kinaText(f.cheapest)}`);
  bit("s-place", `place: ${f.placeText || "no data"}`);
  bit("s-region", `region ${kinaText(f.region)}`);
  bit("s-global", `all ${kinaText(f.global)}`);
  main.append(sub);
  const y = r.yours || {};
  const w = r.world || {};
  // When an ask was seen, and if it's stale (the words [market]'s rows use, with the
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

// The line over the board: its World Market pool, its worlds, whether the World Market is
// open, and the estimate's basis; short (one line in the window's usual width, "WM" as the
// columns and the basis say it), or in full words (its tooltip).
function boardPoolSaid(A, short) {
  const t = A.terms;
  const pool = A.pool_label || (A.pool_id ? `pool ${A.pool_id}` : null);
  const basis = boardBasis(t, BV.basis);
  const auto = BV.basis === "auto" ? " (auto)" : "";
  const worlds = A.pool_servers != null ? ` · ${plural(A.pool_servers, "world")}` : "";
  if (short) {
    return [
      `WM pool${pool ? `: ${pool}` : ""}${worlds}`,
      t && t.open === true ? "WM open" : t && t.open === false ? "WM not open yet" : "not said if the WM is open",
      `by ${basis === "world" ? "WM ask" : "pool median"}${auto}`,
    ].join(" · ");
  }
  return [
    `World Market pool${pool ? `: ${pool}` : ""}${worlds}`,
    t && t.open === true ? "the World Market is open" : t && t.open === false ? "the World Market isn't open yet" : "A2-Tracker's answer doesn't say if the World Market is open",
    `estimates by ${BOARD_BASIS_SAID[basis]}${auto}`,
  ].join(" · ");
}

// The World Market's terms, as A2-Tracker's answer gives them (nothing added).
function termsSaid(t) {
  if (!t) return "A2-Tracker's answer gives none, so no estimate is made";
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
    `profit is an estimate from asks, not sales: out (buy on your world, sell on the World Market): basis × (1 − ${fee}) − your ask; in (buy on the World Market, sell on your world): your ask × (1 − ${here}) − basis`,
    "basis: the pool's median while the World Market isn't open and its own lowest ask once it is (auto), or the one picked; % is the profit against what's paid to buy; worked out exactly and rounded half away from zero to a whole Kina and a tenth of a percent; no ask or no fee given: no data",
    "place: your ask among the pool's (lowest, below, at or above its median, highest); cheaper: where it costs less to buy, your world or the World Market",
    "a listing can sell or change before you get there; a Kina chest's asks aren't in Kina (a market of its own): no estimate is made for one",
    `“!”: a stale ask (seen over ${staleAfterWords(A.stale_after_s)} ago, or not known when it was seen), still shown and counted; an estimate from one is in italics`,
    `the World Market's terms, as A2-Tracker gives them: ${termsSaid(A.terms)}`,
  ].join(" · ");
}

// The basis picker: its choices in full ("auto (pool median)"), or short in a window under
// 500 px wide ("auto", "WM ask", "median"), where the line over the board names the basis in
// full; redone when the window crosses 500 px (an event, nothing on a timer).
const BASIS_NARROW = typeof matchMedia === "function" ? matchMedia("(max-width: 499px)") : null;
function fillBasis(A) {
  const narrow = !!(BASIS_NARROW && BASIS_NARROW.matches);
  const auto = boardBasis(A ? A.terms : null, "auto");
  const sel = $("wm-basis");
  sel.replaceChildren(new Option(narrow ? "auto" : `auto (${auto === "world" ? "WM ask" : "pool median"})`, "auto"), new Option("WM ask", "world"), new Option(narrow ? "median" : "pool median", "median"));
  sel.value = BV.basis;
  sel.title = `What the estimate goes by: auto is the pool's median while the World Market isn't open, its own lowest ask once it is${BV.basis === "auto" ? ` (now: ${auto === "world" ? "its own lowest ask" : "the pool's median"})` : ""}`;
}
if (BASIS_NARROW) BASIS_NARROW.addEventListener("change", () => fillBasis(boardHeld()));

// The board's controls: the way, the basis, the filters (the categories and grades are the
// board's own), the search.
function drawBoardTools(A) {
  for (const b of document.querySelectorAll("#wm-dir [data-dir]")) b.setAttribute("aria-selected", String(b.dataset.dir === BV.direction));
  fillBasis(A);
  const f = boardFacets(A ? A.rows : []);
  fillFacet($("wm-category"), f.categories, BV.category);
  fillFacet($("wm-grade"), f.grades, BV.grade);
  if (document.activeElement !== $("wm-least") && !$("wm-least").classList.contains("bad")) $("wm-least").value = String(BV.least);
  if (document.activeElement !== $("wm-profit") && !$("wm-profit").classList.contains("bad")) $("wm-profit").value = BV.minProfit == null ? "" : String(BV.minProfit);
  $("wm-mine").setAttribute("aria-pressed", String(BV.mine));
  $("wm-mine").textContent = BV.mine ? "[✓ listed on my world]" : "[listed on my world]";
  const n = [BV.category, BV.grade, BV.minProfit != null, BV.mine, BV.least !== BOARD_LEAST].filter(Boolean).length;
  $("wm-filters-open").textContent = n ? `[filters · ${n}]` : "[filters]";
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
  const said = A ? [A.world_name || `world ${A.world}`, `${plural(A.rows.length, "item")} on its board`, `read ${agoText(A.fetched_ms, now)}${A.cached ? " (kept from before)" : ""}`].join(" · ") : "";
  $("wm-status").textContent = world == null ? "" : asking ? (said ? `asking A2-Tracker… · ${said}` : "asking A2-Tracker…") : said;
  $("wm-again").hidden = world == null || (!A && !e) || (!!e && !holdOver(e));
  const warn = $("wm-warn");
  warn.replaceChildren();
  warn.hidden = true;
  warn.classList.remove("bad");
  if (e && A) refusalLine(warn, e, "the board below is the one read before");
  else if (A && A.warning) refusalLine(warn, refusal(A.warning), `this is the board as read ${agoText(A.fetched_ms, now)}`);
  if (boardWhy) {
    warn.prepend(el("span", "", warn.hidden ? boardWhy : `${boardWhy} · `));
    warn.hidden = false;
  }
  $("wm-pool").textContent = A ? boardPoolSaid(A, true) : "";
  const poolWorlds = A ? (A.pool_worlds || []).map((w) => w.name || w.label || (w.world != null ? `world ${w.world}` : "")).filter(Boolean).join(", ") : "";
  $("wm-pool").title = A ? boardPoolSaid(A) + (poolWorlds ? `\nthe pool's worlds: ${poolWorlds}` : "") : "";
  $("wm-pool").hidden = !A;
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
  const empty = $("wm-empty");
  const moves = [];
  const wName = (worldOf(world) || {}).name || "this world";
  if (world == null) empty.replaceChildren(el("div", "", "pick a world above to see its World Market board: it's a world's own, and the meter hasn't seen yours yet"));
  else if (e && !A) {
    const words = el("div", "mk-warn bad");
    refusalLine(words, e);
    empty.replaceChildren(words);
    if (canRetry(e)) moves.push(button("mk-link", "[try again]", "Ask A2-Tracker again", () => askBoard()));
  } else if (!A && asking) empty.replaceChildren(el("div", "", "asking A2-Tracker…"));
  else if (!A) {
    empty.replaceChildren(el("div", "", `${wName}'s World Market board, A2-Tracker's: each item's ask here beside the World Market's and its pool's, with an estimate either way · asked when you open this tab, in one request; then sorting, filtering and paging ask nothing`));
    moves.push(button("mk-link", "[show the board]", "Ask A2-Tracker for this world's World Market board", () => askBoard()));
  } else if (!rows.length) {
    empty.replaceChildren(el("div", "", A.rows.length ? `nothing on the board${BV.q ? ` matching “${BV.q}”` : ""} with these filters` : `A2-Tracker's board for ${A.world_name || wName} has no items`));
    if (A.rows.length) moves.push(button("mk-link", "[clear the filters]", "Every category and rarity, any profit, the least servers back to 3, and no search", clearBoardFilters));
  } else empty.replaceChildren();
  if (moves.length) empty.append(el("div", "", ""), ...moves);
  empty.hidden = !empty.childNodes.length;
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
    $("wm-pg-said").textContent = `page ${whole(view.page)} of ${whole(view.pages)} · ${plural(view.matched, "item")}${view.matched !== view.total ? ` of ${whole(view.total)}` : ""}`;
  }
  $("wm-note").textContent = A ? boardNote(A) : "";
  $("wm-note").hidden = !A;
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
  boardWhy = [leastOk ? null : "servers: a whole number, 0 to 99", profitOk ? null : "profit: a whole number of Kina"].filter(Boolean).join(" · ") || null;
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

// ---------------------------------------------------------------- [drops]: the market drops feed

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
  if (!pricesOn() || key == null || !canAsk()) return drawDrops();
  if (D.asking === key) return;
  const mine = ++D.seq;
  D.asking = key;
  drawDrops();
  invoke("market_drops", key === "all" ? { all: true } : { world: Number(key) }).then(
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
      if (r.kind === "off") setup.prices.enabled = false;
      if (r.kind === "no_world") setup.prices.shown = null;
      if (dropsTab()) drawMarket();
    },
  );
}

// [drops] opened (or back to it from an item): asked for unless the drops held for what's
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
const dealWorldSaid = (d) => d.world_name || d.world_label || (d.world != null ? `world ${d.world}` : "world not given");

// A drop opened: the same item view, on the drop's world (its asks there now, not the drop's).
function openDropItem(d) {
  D.scroll = $("dr-box").scrollTop;
  D.focus = d.id;
  openItem({ item: d.item, name: d.name, app_name: d.app_name, grade: d.grade, grade_class: d.grade_class, category: null, market_kind: d.market_kind, link: d.link, price: null, listings: null, observed_ms: null, status: null }, false, null, d.world);
}

// A drop: the item (its icon, its name in its grade's colour), its world, the drop; its ask and
// the reference it dropped from (named as the feed names it); how available it was and when
// (the feed's time, never this PC's: it may have changed since); when the alert was sent (not
// when the ask was seen). A chest's figures are never said to be in Kina. A click opens the item
// on the drop's world (one the app knows); [↗] is its page on A2-Tracker.
function dropRow(d) {
  const chest = isChestDeal(d);
  const li = el("li", "mk-drow" + (chest ? " chest" : ""));
  const name = d.name || d.app_name || `item ${d.item}`;
  const head = el("div", "mk-dhead");
  head.append(star(d.item, name), pinButton(d.item, name));
  const main = el("button", "mk-drow-main");
  main.type = "button";
  main.dataset.focus = `drow:${d.id}`;
  main.append(itemIcon(d.item, name, d.grade_class));
  const what = el("span", "mk-what");
  what.append(nameEl("mk-name", d.item, name, d.grade_class));
  // (A chest's warning first: the line is cut at the window's edge, and it mustn't be what's cut.)
  what.append(el("span", "note mk-sub", [chest ? "Kina chest: not in Kina" : null, dealWorldSaid(d), d.world_market === true ? "World Market" : null].filter(Boolean).join(" · ")));
  main.append(what, el("span", "mk-dpct" + (d.drop_bp == null ? " none" : ""), d.drop_bp == null ? "no data" : `−${dropPctText(d.drop_bp)}`));
  const canOpen = d.world != null && !!worldOf(d.world);
  main.disabled = !canOpen;
  if (canOpen) main.addEventListener("click", () => openDropItem(d));
  head.append(main, a2tActs(d.item, d.app_name || d.name, d.link));
  li.append(head);
  const ref = `${d.reference_label || "reference (not named)"} ${dealPriceText(d.reference_price, d)}`;
  li.append(el("div", "note mk-dline d-ask", `ask ${dealPriceText(d.price, d)} · ${ref}`));
  const avail = d.status ? `${d.status}${d.availability_ms != null ? ` as of ${dateAndTime(d.availability_ms)}` : " (not said as of when)"}, may have changed since` : "availability: not given";
  li.append(el("div", "note mk-dline d-when", `${avail} · alert sent ${d.sent_ms != null ? dateAndTime(d.sent_ms) : "(not said when)"}`));
  main.title = [
    `${name}${d.app_name && d.app_name !== d.name ? ` (in the app: ${d.app_name})` : ""} · ID ${d.item}`,
    `on ${dealWorldSaid(d)}${d.world_market === true ? " (the World Market)" : ""}`,
    `dropped ${dropPctText(d.drop_bp)}: ask ${dealPriceText(d.price, d)} against ${d.reference_label || "a reference not named"} ${dealPriceText(d.reference_price, d)}${isAmount(d.previous_price) ? ` · the ask before: ${dealPriceText(d.previous_price, d)}` : ""}`,
    chest ? "a Kina chest: a market of its own, its figures not in Kina" : "",
    d.sent_ms != null ? `the alert was sent ${new Date(d.sent_ms).toLocaleString()} (not when the ask was seen)` : "",
    d.url_same === false ? "the feed's own link for it isn't the item's page: [↗] opens the item's page" : "",
    canOpen ? `click to see it on every world, and its history (on ${dealWorldSaid(d)})` : "the app doesn't know this world: [↗] opens it on A2-Tracker",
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
  pick.replaceChildren(new Option("all worlds", "all"), new Option(w ? w.name : "the world shown", "world"));
  pick.value = D.all ? "all" : "world";
  const deals = A ? dropsShown(A.deals) : [];
  const said = A ? [plural(deals.length, "drop"), `read ${agoText(A.fetched_ms, now)}${A.cached ? " (kept from before)" : ""}`].join(" · ") : "";
  $("dr-status").textContent = key == null ? "" : asking ? (said ? `asking A2-Tracker… · ${said}` : "asking A2-Tracker…") : said;
  $("dr-again").hidden = key == null || (!A && !e) || (!!e && !holdOver(e));
  const warn = $("dr-warn");
  warn.replaceChildren();
  warn.hidden = true;
  warn.classList.remove("bad");
  if (e && A) refusalLine(warn, e, "the drops below are the ones read before");
  else if (A && A.warning) refusalLine(warn, refusal(A.warning), `these are the drops as read ${agoText(A.fetched_ms, now)}`);
  // Over the rows: the feed's threshold and period, as it gives them; its delay; what these are.
  const head = A ? dropsPeriodParts(A, dateAndTime) : [];
  if (A) head.push(`A2-Tracker's delay: ${spanText(A.delay_s) || "not given"}${A.delayed === true ? " (delayed)" : ""}`);
  $("dr-head").textContent = head.join(" · ");
  $("dr-head").hidden = !A;
  $("dr-honest").hidden = !A;
  keepFocus(() => $("dr-rows").replaceChildren(...deals.map((d) => dropRow(d))));
  // Nothing to show: say why, with what can be done.
  const empty = $("dr-empty");
  const moves = [];
  const what = D.all ? "every world" : w ? w.name : "the world shown";
  if (key == null) empty.replaceChildren(el("div", "", "pick a world above, or all worlds here, to see its drops (the meter hasn't seen your world yet)"));
  else if (e && !A) {
    const words = el("div", "mk-warn bad");
    refusalLine(words, e);
    empty.replaceChildren(words);
    if (canRetry(e)) moves.push(button("mk-link", "[try again]", "Ask A2-Tracker again", () => askDrops()));
  } else if (!A && asking) empty.replaceChildren(el("div", "", "asking A2-Tracker…"));
  else if (!A) {
    empty.replaceChildren(el("div", "", `A2-Tracker's market drops on ${what}: asks that dropped, the newest first · asked when you open this tab, in one request`));
    moves.push(button("mk-link", "[show the drops]", `Ask A2-Tracker for the drops on ${what}`, () => askDrops()));
  } else if (!deals.length) empty.replaceChildren(el("div", "", `no drops on ${what} in A2-Tracker's feed`));
  else empty.replaceChildren();
  if (moves.length) empty.append(el("div", "", ""), ...moves);
  empty.hidden = !empty.childNodes.length;
  $("dr-note").textContent = A ? `${A.source ? `source: ${A.source} · ` : ""}a drop is the ask against the reference named (as A2-Tracker gives it, by its basis points: a hundredth of a percent each) · a Kina chest's figures aren't in Kina: a market of its own · a row opens its item on its own world` : "";
}

// ---------------------------------------------------------------- [my trades]

const KIND_SAID = { listed: "listed", sold: "sold", collected: "collected", bought: "bought" };
const UNKNOWN_KINA = "The meter couldn't read the Kina: it didn't know your Kina yet when this came (it learns it at login and at each zone change), the bag change that carries it didn't come with it or couldn't be told apart from another, or (a listing kept by v0.61.0 or before) the fee came from bound Kina, which those versions didn't read";
// A listing's item comes from the same bag change as its fee.
const UNREAD_LISTING = "The meter couldn't read which item: the bag change that carries it didn't come with the listing or couldn't be told apart from another, or (a listing kept by v0.61.0 or before) the fee came from bound Kina, which those versions didn't read";
// Where a row's listing went, or a collection paid out, as the meter read it ("" when not
// known).
const placeOf = (r) => marketPlace(r.market, server(), setup && setup.server_name);
// What each market keeps of a sale, as the game's screens gave it.
const TAX_SAID = "10% on a server's own market and 20% on the World Market: the game's market screen on 20 December 2026 and its Settlement screens on 21 December (its \"current tax rate\", which may change)";
const FITS_TITLE = `A guess: no message links a collection to its sale, and none sends a price. The broker's fee is 2% of the price on both markets, rounded down, and it pays out the price less the market's tax (${TAX_SAID}); how it rounds what it pays out isn't shown (every sale in our recordings fits rounding down or up alike), so either is taken. This collection's Kina fits the fee of one listing only, on the market it paid out on, and no other collection could only be that listing's; no listing or sale the meter couldn't check (its fee or market not read, or a sale of a listing it never saw) could be the one. A listing can sell with no sale message (one sold while you're out of the game sends none), so it needn't have been seen to sell; and a listing the meter never saw could still be the one. No message for a cancelled or expired listing has been recorded, so the meter keeps such a listing as one that could still sell: a guess can name it, and it can keep later guesses away till [clear this log]. The price is every whole price that gives both the fee and this Kina: it rests on the same guess.`;
const PRICE_TITLE = `A guess: worked back from this listing's fee (2% of the price) and the Kina of the collection that fits it (the price less the market's tax: ${TAX_SAID}; rounded down or up, as how the game rounds isn't shown). No message links them, and none sends a price.`;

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
  const li = el("li", `mk-entry ${r.kind}`);
  const time = el("span", "mk-time note", when(r.at_ms));
  time.title = new Date(r.at_ms).toLocaleString();
  li.append(time, el("span", `mk-kind ${r.kind}`, KIND_SAID[r.kind]));
  const what = el("div", "mk-what");
  const line = el("div", "mk-line");
  if (r.kind === "collected") line.append(el("span", "mk-name", "Kina from a sale"));
  else {
    const n = nameEl("mk-name", r.item, r.name, r.grade);
    if (r.kind === "listed" && r.item == null) n.title = UNREAD_LISTING;
    line.append(itemIcon(r.item, r.name, r.grade), n);
    if (r.count != null) line.append(el("span", "mk-count", ` ×${whole(r.count)}`));
  }
  what.append(line);
  const d = detail(r);
  const price = soldFor(r);
  if (d || price) {
    const sub = el("div", "note mk-sub" + (r.fits ? " guess" : ""), d);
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
  // [market], [favourites], [world market], [drops] and [kina] share one section (each with
  // its own list, board, feed or chests).
  $("market-tab").hidden = tab === "trades";
  $("trades-tab").hidden = tab !== "trades";
  $("fav-tab").title = pricesOn()
    ? "The items you starred: A2-Tracker's asks for them all on the world shown, asked when you open this (2)"
    : "The items you starred, from the app's own item data (2)";
  $("wm-tab").title = pricesOn()
    ? "A2-Tracker's World Market board for the world shown: your asks beside the World Market's and its pool's, with an estimate either way; asked when you open this (3)"
    : "The World Market board: A2-Tracker's prices, which are off (3)";
  $("drops-tab").title = pricesOn()
    ? "A2-Tracker's market drops: asks that dropped, on every world or the world shown, the newest first; asked when you open this (4)"
    : "The market drops: A2-Tracker's prices, which are off (4)";
  $("kina-tab").title = pricesOn()
    ? "The Kina chests: what a million Kina costs in each, the cheapest marked; asked when you open this (5)"
    : "The Kina chests compared: A2-Tracker's prices, which are off (5)";
  if (tab === "trades") {
    drawTrades();
    loadTrades();
  } else drawMarket();
}
// A tab picked by the player. [favourites], [world market], [drops] and [kina] then ask for
// theirs (the only things that ask when a tab is picked): [favourites] if it hasn't a list
// for these favourites and this world, or the one it has was read over 5 minutes ago (the
// app's kept answer is used till then); [world market], [drops] and [kina] if they haven't
// their board, drops or chests (for this world, or this pick) read under 5 minutes ago.
// [market] asks only for what the player asked of it while it was put aside (`picked`: a
// pick that settled after the tab was left, or an ask still under way when it was); a world
// that changed on its own meanwhile (yours learned) isn't asked for: ↻ does. So switching
// back and forth asks nothing while what's held is under 5 minutes old.
function showTab(t) {
  disarmClear();
  if (pricesOn()) clearTimeout(searchTimer);
  recentOpen = false;
  FA.editing = null;
  tab = t;
  store("market-tab", t);
  if (LIST_TABS.includes(t)) useList(t);
  drawTab();
  if (t === "trades" || !pricesOn() || !canAsk()) return;
  if (t === "kina") return kinaOpened();
  if (P.view !== "list") return;
  const picked = P.picked;
  P.picked = false;
  if (t === "worldmarket") return boardOpened();
  if (t === "drops") return dropsOpened();
  if (t === "market") {
    if (picked) askList({});
    return;
  }
  if (!favourites().length) return;
  const key = priceListKey(listAsk(), favourites());
  const old = picked || !P.list || key !== P.listKey || !!P.error || Date.now() - (P.list.fetched_ms || 0) > 300_000;
  if (old && P.asking !== key) askList({}, true);
}
for (const b of document.querySelectorAll("#tabs [data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab));

// Esc, before the window closes (panel.js): your recent searches shut first (the cursor back
// in the box), then a favourite's alert boxes (back on its [⚑]), then an item goes back to
// the list it was opened from.
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape") return;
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
    if (!LIST_TABS.includes(tab) || !pricesOn() || P.view !== "item") return;
    e.preventDefault();
    e.stopPropagation();
    backToList();
  },
  true,
);

// 1 to 6 pick the tabs, in their order; / finds an item (Ctrl+F too: on [world market]'s
// board, with prices on and a board shown, else in [market]); Esc closes (panel.js).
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
    if (pricesOn() && P.view === "item") backToList();
    $("search").focus();
    $("search").select();
    return;
  }
  if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
  const n = /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
  if (n && n <= TABS.length) showTab(TABS[n - 1]);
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

// Prices turned off: what was read goes (the app forgets it too), the list put aside's too.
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
  // [kina]'s, [world market]'s and [drops]' too.
  Object.assign(K, { answer: null, error: null, asking: null, seq: K.seq + 1 });
  Object.assign(B, { answer: null, error: null, asking: null, seq: B.seq + 1 });
  Object.assign(D, { answer: null, error: null, asking: null, seq: D.seq + 1 });
}

tauri.event.listen("market-shown", () => {
  load();
  if (tab === "market") $("search").focus();
});
// A star taken off or put on (here, or by another window): nothing is asked.
tauri.event.listen("market-favourites", (e) => favouritesChanged(e.payload));
// A pin or an alert changed (here, the widget's settings, a setup taken in): nothing is asked.
tauri.event.listen("market-pins", (e) => {
  const said = e.payload;
  if (!setup || !said || typeof said !== "object") return;
  if (Array.isArray(said.pins)) pinsChanged(said.pins);
  // (The widget's look: its alert sound, which [favourites] plays too.)
  if (said.look && typeof said.look === "object") setup.pins_look = said.look;
  if (Array.isArray(said.alerts)) {
    setup.alerts = said.alerts;
    // (An item shown: its boxes say the alert as it is now, unless you're typing in one.)
    if (P.item) drawAlert(P.item, ![$("i-alert-below"), $("i-alert-above")].includes(document.activeElement));
    alertsChanged();
  }
});
// The alert sound's switch or volume changed (settings → sound): the setup again.
tauri.event.listen("sounds-changed", () => load());
tauri.event.listen("timer-settings", () => load());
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

// Opened last on [favourites], [world market] or [drops]: its own in place (nothing asked till
// the player does).
if (LIST_TABS.includes(tab) && tab !== "market") useList(tab);
load();
