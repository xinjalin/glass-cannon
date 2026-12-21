// The market window's pure parts, with no page and no app in them: the sites it links to,
// the rule that gives a server's region, the sums of your trade log, and how A2-Tracker's
// prices are shown (figures, ages, the stale mark, its pages' addresses, the history's
// chart). market.js draws with them; ui-tests/market.test.mjs runs them as they are.
//
// MARKET_SITES is the one table of the sites: a site is corrected here and nowhere else.
// The app (market.rs) reads each site's `id` and `origin` from this file, so it opens only
// these sites' pages, and keeps the site chosen only when it is one of these.
//
// Every link is made from an item's ID, its English name (DaevaOS finds an item by name)
// and your server's public number: never a character's or a legion's name. Nothing here
// asks any site for anything: a link is opened in your own browser when you click it.

// A server's region by its number: the thousands are the side (1 Elyos, 2 Asmodian), the
// hundreds the region, as the app reads them (inspect.rs). `daevaos` is how DaevaOS names it.
const REGIONS = {
  1: { code: "nae", name: "NA East", daevaos: "GLOBAL_NAE" },
  2: { code: "naw", name: "NA West", daevaos: "GLOBAL_NAW" },
  3: { code: "eu", name: "Europe", daevaos: "GLOBAL_EU" },
  4: { code: "la", name: "Latin America", daevaos: "GLOBAL_SA" },
  5: { code: "as", name: "Asia", daevaos: "GLOBAL_ASIA" },
};

function serverRegion(server) {
  const n = Number(server);
  if (server == null || !Number.isInteger(n) || n < 1000 || n >= 3000) return null;
  return REGIONS[Math.floor(n / 100) % 10] || null;
}

// A part of an address: as encodeURIComponent, with the five marks it leaves as they are
// encoded too.
const urlPart = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

// DaevaOS's name for a server: its region and number ("GLOBAL_EU:1301").
function daevaosServer(server) {
  const r = serverRegion(server);
  return r ? `${r.daevaos}:${Number(server)}` : null;
}

// The sites, A2-Tracker first (the one to begin with). Each has its id (what the settings
// keep), its name, its origin, the regions it covers (null: all), and its pages, made from
// { item, name, server } (server null when yours isn't known): `item`, an item's page (null
// when the site has none we know of, or the page returned is null when it can't be made
// from what's known), and `market`, its market (for your server, where it has one). `noItem`
// and `needs` say why there's no item page.
const MARKET_SITES = [
  {
    id: "a2-tracker",
    name: "A2-Tracker",
    origin: "https://a2-tracker.com",
    regions: null,
    item: (o) => `/item/${o.item}`,
    market: () => "/database",
  },
  {
    id: "aion2.exchange",
    name: "aion2.exchange",
    origin: "https://aion2.exchange",
    regions: null,
    item: (o) => `/items/${o.item}`,
    market: () => "/items",
  },
  {
    id: "questlog",
    name: "QuestLog",
    origin: "https://questlog.gg",
    regions: null,
    item: null,
    noItem: "QuestLog has no item page we know the address of",
    market: (o) => (o.server ? `/aion-2/en/auction-house?server=${o.server}` : "/aion-2/en/auction-house"),
  },
  {
    id: "daevaos",
    name: "DaevaOS",
    origin: "https://daevaos.com",
    regions: null,
    item: (o) => (o.server && o.name ? `/market?server=${urlPart(daevaosServer(o.server))}&q=${urlPart(o.name)}` : null),
    needs: "DaevaOS finds an item on your server's market, and the meter hasn't seen your server yet",
    market: (o) => (o.server ? `/market?server=${urlPart(daevaosServer(o.server))}` : "/market"),
  },
  {
    id: "aion2.market",
    name: "aion2.market",
    origin: "https://aion2.market",
    regions: ["eu"],
    item: (o) => `/en/objetos/${o.item}/`,
    market: () => "/en/",
  },
];

// A site by its id; the first (A2-Tracker) for one that isn't there.
const marketSite = (id) => MARKET_SITES.find((s) => s.id === id) || MARKET_SITES[0];

// Where a site's links go, as shown before a click: "a2-tracker.com".
const siteHost = (site) => site.origin.replace(/^https:\/\//, "");

// Whether your region is outside the site's: a sentence saying so, else null. With your
// server not known, a site is taken to cover it (what it covers shows beside it).
function outside(site, region) {
  if (!site.regions || !region || site.regions.includes(region.code)) return null;
  const covers = site.regions.map((c) => Object.values(REGIONS).find((r) => r.code === c).name).join(" and ");
  return `${site.name} covers ${covers} only, and your server is in ${region.name}`;
}

const isItem = (item) => Number.isInteger(item) && item > 0 && item < 2 ** 32;

// An item's page on a site: { url, host }, or { url: null, host, why, reason } when there's
// none to open (never a wrong page instead). reason: "region" (the site doesn't cover
// yours), "no-item" (it has no item page), "needs" (it needs what isn't known: your
// server), "not-item".
function itemLink(site, item, name, server) {
  const host = siteHost(site);
  const region = serverRegion(server);
  const away = outside(site, region);
  if (away) return { url: null, host, why: away, reason: "region" };
  if (!site.item) return { url: null, host, why: site.noItem || `${site.name} has no item pages`, reason: "no-item" };
  if (!isItem(item)) return { url: null, host, why: "not an item", reason: "not-item" };
  const path = site.item({ item, name: name || null, server: region ? Number(server) : null });
  if (!path) return { url: null, host, why: site.needs || `${site.name} can't be asked for this item`, reason: "needs" };
  return { url: site.origin + path, host };
}

// A site's market: { url, host, forServer } (forServer: it opens on your server's), or
// { url: null, host, why } when the site doesn't cover your region.
function marketLink(site, server) {
  const host = siteHost(site);
  const region = serverRegion(server);
  const away = outside(site, region);
  if (away) return { url: null, host, why: away };
  const path = site.market({ server: region ? Number(server) : null });
  return { url: site.origin + path, host, forServer: !!region && /server=/.test(path) };
}

// A total of Kina as the window shows it: `sum` of the Kina of `n` trades, `unknown` of
// which had Kina not known. An unknown sum is never shown as 0: all unknown says so, and
// some unknown makes the sum a floor ("at least"). No trades: "0".
function kinaSum(sum, n, unknown) {
  if (!n) return "0";
  if (unknown >= n) return "Kina unknown";
  const said = `${Math.round(sum).toLocaleString("en-US")} Kina`;
  return unknown ? `at least ${said}` : said;
}

// Where a listing went, as a trade row says it (`market` as the app's market_trades gives
// it): your server's own market by the name the meter has for it ("Triniel (Asia) market"),
// another server's by its number, marked a guess (the number is read as 10,000 and the
// server's ID, seen on one server only), "World Market"; "" when the game's message didn't
// say (a listing kept before the app read it).
function marketPlace(market, yourServer, yourName) {
  if (!market) return "";
  if (market.kind === "world") return "World Market";
  if (market.kind !== "server" || !Number.isInteger(market.id)) return "";
  const yours = market.id === yourServer;
  if (yours && !yourName) return "your server's market";
  const r = serverRegion(market.id);
  const where = `${yours ? yourName : `server ${market.id}`}${r ? ` (${r.name})` : ""} market`;
  return yours ? where : `${where}, a guess from the game's number`;
}

// A sale's price as the app works it out from its listing's fee and its collection's Kina
// (`{ lo, hi }`, the lowest and the highest whole price that give both): "3,990 Kina" when
// one does, "3,990 to 3,991 Kina" when more do; "" when there's none.
function priceSaid(p) {
  if (!p || !Number.isFinite(p.lo) || !Number.isFinite(p.hi)) return "";
  const n = (x) => Math.round(x).toLocaleString("en-US");
  return p.lo === p.hi ? `${n(p.lo)} Kina` : `${n(p.lo)} to ${n(p.hi)} Kina`;
}

// The sums of your trades (rows as the app's market_trades gives them) at `fromMs` or
// later (0: all of them). Kina only as the game proved it: a trade whose Kina wasn't known
// is counted apart (…Unknown), never as 0. Per item, the newest first: bought (how many
// times and items, the Kina paid, and the average paid per item over the purchases whose
// price and count are both known), listed (and the fees), sold. A collection has no item.
function tradeSums(rows, fromMs) {
  const t = { listed: 0, fees: 0, feesUnknown: 0, sold: 0, collected: 0, proceeds: 0, proceedsUnknown: 0, bought: 0, spent: 0, spentUnknown: 0, items: [] };
  const byItem = new Map();
  const itemOf = (r) => {
    if (r.item == null) return null;
    let i = byItem.get(r.item);
    if (!i) {
      i = {
        item: r.item,
        name: r.name,
        grade: r.grade,
        last_ms: 0,
        bought: { times: 0, count: 0, kina: 0, kinaUnknown: 0, pricedCount: 0, pricedKina: 0, average: null },
        listed: { times: 0, count: 0, fees: 0, feesUnknown: 0 },
        sold: { times: 0, count: 0 },
      };
      byItem.set(r.item, i);
    }
    i.last_ms = Math.max(i.last_ms, r.at_ms);
    return i;
  };
  for (const r of rows) {
    if (r.at_ms < (fromMs || 0)) continue;
    const i = itemOf(r);
    const count = r.count == null ? 0 : r.count;
    if (r.kind === "listed") {
      t.listed++;
      if (r.kina == null) t.feesUnknown++;
      else t.fees += r.kina;
      if (i) {
        i.listed.times++;
        i.listed.count += count;
        if (r.kina == null) i.listed.feesUnknown++;
        else i.listed.fees += r.kina;
      }
    } else if (r.kind === "sold") {
      t.sold++;
      if (i) {
        i.sold.times++;
        i.sold.count += count;
      }
    } else if (r.kind === "collected") {
      t.collected++;
      if (r.kina == null) t.proceedsUnknown++;
      else t.proceeds += r.kina;
    } else if (r.kind === "bought") {
      t.bought++;
      if (r.kina == null) t.spentUnknown++;
      else t.spent += r.kina;
      if (i) {
        i.bought.times++;
        i.bought.count += count;
        if (r.kina == null) i.bought.kinaUnknown++;
        else i.bought.kina += r.kina;
        if (r.kina != null && r.count) {
          i.bought.pricedCount += r.count;
          i.bought.pricedKina += r.kina;
        }
      }
    }
  }
  for (const i of byItem.values()) if (i.bought.pricedCount) i.bought.average = i.bought.pricedKina / i.bought.pricedCount;
  t.items = [...byItem.values()].sort((a, b) => b.last_ms - a.last_ms || a.item - b.item);
  return t;
}

// ---------------------------------------------------------------- A2-Tracker's prices

// The prices the [market] tab shows are A2-Tracker's (read by the app, a2tracker.rs, under
// its licence): these are the pure parts of showing them. Every figure is whole Kina, every
// time Unix milliseconds; a price or a count that isn't there is "no data" in words, never 0.

// A2-Tracker's site: the pages linked to. Its list page takes these orders, directions and
// choices of items (as the app's own list, a2tracker.rs SORTS, DIRS and PRICED).
const A2T_ORIGIN = MARKET_SITES[0].origin;
const A2T_SORTS = ["name", "price", "listings", "observed", "grade", "level", "rarity", "type"];
const A2T_DIRS = ["asc", "desc"];
const A2T_PRICED = ["current", "all"];
const A2T_PER_PAGE = 50;
// The highest page the app asks for (a2tracker.rs PAGE_MOST).
const A2T_PAGE_MOST = 1000;
const A2T_QUERY_MOST = 48;
const A2T_LEVEL_MOST = 200;

// A2-Tracker's own page for a list: the same page, order, direction and choice of items
// (its address takes no search text or filters). As a2tracker.rs list_link makes it.
function a2tListLink(o) {
  const x = o || {};
  const one = (v, set) => (set.includes(v) ? v : set[0]);
  const page = Number.isInteger(x.page) && x.page >= 1 && x.page <= A2T_PAGE_MOST ? x.page : 1;
  return `${A2T_ORIGIN}/database?page=${page}&limit=${A2T_PER_PAGE}&locale=en-US&sort=${one(x.sort, A2T_SORTS)}&dir=${one(x.dir, A2T_DIRS)}&priced=${one(x.priced, A2T_PRICED)}`;
}

// An item's page on A2-Tracker; null for what isn't an item.
const a2tItemLink = (item) => (isItem(item) ? `${A2T_ORIGIN}/item/${item}` : null);

// The search as the app sends it (a2tracker.rs query): no control characters, spaces as
// one, trimmed, 48 characters at most; "" for nothing.
function priceQuery(q) {
  const words = String(q == null ? "" : q)
    .split(/[\s\u0000-\u001f\u007f-\u009f]+/)
    .filter(Boolean)
    .join(" ");
  return [...words].slice(0, A2T_QUERY_MOST).join("").trim();
}

// A whole number of Kina as the window shows it: "1,234,500"; "no data" for none (never 0,
// never NaN).
const isAmount = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;
const kinaText = (n) => (isAmount(n) ? Math.round(n).toLocaleString("en-US") : "no data");

// A count of listings: "37"; "no data" for none.
const countText = (n) => (isAmount(n) ? Math.round(n).toLocaleString("en-US") : "no data");

// A price short enough for a chart's axis: "850", "12.5k", "1.23M", "2.5B".
function shortKina(n) {
  if (!isAmount(n)) return "";
  const cut = (v, places) => String(Number(v.toFixed(places)));
  if (n < 10_000) return Math.round(n).toLocaleString("en-US");
  if (n < 1e6) return `${cut(n / 1e3, n < 1e5 ? 1 : 0)}k`;
  if (n < 1e9) return `${cut(n / 1e6, n < 1e8 ? 2 : 1)}M`;
  return `${cut(n / 1e9, 2)}B`;
}

// How long ago a time was, from `now`: "just now", "3 min ago", "2 h ago", "4 d ago" (short:
// without "ago", for a narrow column); null for no time.
function agoText(ms, now, short) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || typeof now !== "number" || !Number.isFinite(now)) return null;
  const s = Math.max(0, now - ms) / 1000;
  const ago = short ? "" : " ago";
  if (s < 60) return short ? "now" : "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min${ago}`;
  if (s < 48 * 3600) return `${Math.floor(s / 3600)} h${ago}`;
  return `${Math.floor(s / 86400)} d${ago}`;
}

// A length of time ahead: "45 s", "12 min", "1 h" (a wait).
function spanText(s) {
  if (typeof s !== "number" || !Number.isFinite(s) || s < 0) return null;
  if (s < 90) return `${Math.ceil(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}

// Whether a price is stale at `now`: seen longer ago than `afterS` (A2-Tracker's 15
// minutes), or with no time it was seen. No price, nothing to be stale (as a2tracker.rs).
function isStale(price, observedMs, now, afterS) {
  if (!isAmount(price)) return false;
  if (typeof observedMs !== "number" || !Number.isFinite(observedMs)) return true;
  return now - observedMs > (isAmount(afterS) ? afterS : 900) * 1000;
}

// A list ask as a key: two asks for the same view give the same key. The favourites' list is
// for the items starred (`ids`, in any order: the app asks for them in order of ID), so
// another star makes another view.
function priceListKey(a, ids) {
  const x = a || {};
  const v = (k) => (x[k] === undefined || x[k] === "" ? null : x[k]);
  const key = ["world", "page", "sort", "dir", "priced", "q", "grade", "category", "tier", "minlevel", "maxlevel"].map(v);
  if (x.favourites) key.push("favourites", [...new Set(ids || [])].sort((p, q) => p - q));
  return JSON.stringify(key);
}

// A level range from what's typed: { ok, min, max } (null: not given), or { ok: false, why }.
function levelRange(minText, maxText) {
  const read = (t) => {
    const s = String(t == null ? "" : t).trim();
    if (!s) return { v: null };
    if (!/^\d{1,3}$/.test(s) || Number(s) > A2T_LEVEL_MOST) return { bad: true };
    return { v: Number(s) };
  };
  const lo = read(minText);
  const hi = read(maxText);
  if (lo.bad || hi.bad) return { ok: false, why: `a level is a number from 0 to ${A2T_LEVEL_MOST}` };
  if (lo.v != null && hi.v != null && lo.v > hi.v) return { ok: false, why: "the lowest level is above the highest" };
  return { ok: true, min: lo.v, max: hi.v };
}

// The pages a list can go to: the last is the list's, or the highest the app asks for.
function pageMoves(page, pages) {
  const p = Number.isInteger(page) && page >= 1 ? page : 1;
  const last = Math.max(1, Math.min(Number.isInteger(pages) && pages >= 1 ? pages : p, A2T_PAGE_MOST));
  return { page: Math.min(p, last), last, first: p > 1 ? 1 : null, prev: p > 1 ? Math.min(p - 1, last) : null, next: p < last ? p + 1 : null, end: p < last ? last : null };
}

// A2-Tracker's grades in the game's order (its facets come in A-Z), any it adds after.
const GRADE_RANK = { Common: 1, Rare: 2, Epic: 3, Unique: 4, Legend: 5, Legendary: 5, Special: 6 };
function gradeOrder(grades) {
  const rank = (g) => GRADE_RANK[g] || 99;
  return [...(grades || [])].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Tiers as "t1" … "t4", in number order.
function tierOrder(tiers) {
  const n = (t) => Number(String(t).replace(/^\D+/, "")) || 0;
  return [...(tiers || [])].sort((a, b) => n(a) - n(b) || a.localeCompare(b));
}

// An item's asks on every world, in an order: by world (name), region, side, ask,
// listings, or when seen; "no data" always last whichever the direction, then by name.
function sortWorlds(rows, key, dir) {
  const up = dir === "desc" ? -1 : 1;
  const value = (r) => {
    if (key === "world") return r.name;
    if (key === "region") return r.region;
    if (key === "faction") return r.faction;
    if (key === "price") return isAmount(r.price) ? r.price : null;
    if (key === "listings") return isAmount(r.listings) ? r.listings : null;
    if (key === "observed") return isAmount(r.price) && typeof r.observed_ms === "number" ? r.observed_ms : null;
    return null;
  };
  return [...(rows || [])].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x == null || y == null) return (x == null) - (y == null) || String(a.name).localeCompare(String(b.name));
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return up * c || String(a.name).localeCompare(String(b.name)) || a.world - b.world;
  });
}

// A place in an order: "1st", "2nd", "3rd", "11th", "22nd".
const ordinalText = (n) => `${Math.round(n).toLocaleString("en-US")}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

// When to ask once more for a busy history (A2-Tracker asks for 30 to 60 s): after the
// app's own hold on it (`waitS`), in that span.
const historyRetryS = (waitS) => Math.min(60, Math.max(30, Math.ceil(isAmount(waitS) ? waitS : 45) + 1));

// ---------------------------------------------------------------- your price alerts

// Whether a price alert (`a`: { below, above }, whole numbers in the item's own currency:
// Kina, or a Kina chest's) is met by an ask: one that's there (no data never meets one), not
// stale at `atMs` (when the answer it's in was read: seen within A2-Tracker's stale time),
// at or below `below` or at or above `above`. The one rule for it: the overlay's market pins
// widget checks a refresh's asks with it (marketpins.js), and [favourites] its list's (market.js).
function priceAlertMet(a, price, observedMs, atMs, staleAfterS) {
  if (!a || !isAmount(price)) return false;
  if (isStale(price, observedMs, atMs, staleAfterS)) return false;
  return (isAmount(a.below) && price <= a.below) || (isAmount(a.above) && price >= a.above);
}

// An alert's thresholds, short: "≤ 1,250 ≥ 2,000".
const priceAlertText = (a) => (a ? [isAmount(a.below) ? `≤ ${kinaText(a.below)}` : null, isAmount(a.above) ? `≥ ${kinaText(a.above)}` : null].filter(Boolean).join(" ") : "");

// The sound a met alert plays, as the market pins widget's settings have it (`look`): its
// choice (the chime, or a sound file of yours), or null when its alert sound is off. Once
// for a read, however many alerts it meets. (The overlay plays the widget's only with the
// alert sound on, settings → sound; the market window checks that switch itself.)
const priceAlertSound = (look) => (look && look.sound ? (typeof look.sound_choice === "string" && look.sound_choice && look.sound_choice !== "none" ? look.sound_choice : "chime") : null);

// Rows with the alerts met first, each part in the order it had.
const metFirst = (rows, isMet) => [...rows.filter((r) => isMet(r)), ...rows.filter((r) => !isMet(r))];

// ---------------------------------------------------------------- listing an item

// What listing at the trade broker costs and pays, as the game showed it on 20 and 21
// December 2026: a fee of 2 % of the price, rounded down, paid as you list; once it sells,
// the market keeps its tax (the game's "current tax rate": 10 % on your server's own market,
// 20 % on the World Market) and the rest is yours at the Settlement screen. The game calls the
// rate current, so it can change. Seen on listings of one item each, both paying exactly 90 %
// and 80 %: how the game rounds what you receive isn't shown on either market (October's six
// fit rounding down or up), so it is worked rounded down here, a guess, the tax being what's
// left. These are written here on purpose, not taken from A2-Tracker's World Market terms
// (the board's): the calculator asks nothing. A change of rate is made here.
const LISTING_FEE_PCT = 2;
const MARKET_TAX_PCT = { server: 10, world: 20 };
// A price each and a quantity (whole numbers, 1 or more) on `market` ("server" or "world"):
// { total, fee, tax, receive, net } in Kina (net: what you receive less the fee), or null
// when either isn't one, or the total is past what the page holds exactly. A stack's figures
// are worked on its whole price: a guess (only one-item listings were seen).
function listingSums(each, count, market) {
  const pct = MARKET_TAX_PCT[market];
  if (pct == null || !Number.isSafeInteger(each) || each < 1 || !Number.isSafeInteger(count) || count < 1) return null;
  const total = BigInt(each) * BigInt(count);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const fee = (total * BigInt(LISTING_FEE_PCT)) / 100n;
  const receive = (total * BigInt(100 - pct)) / 100n;
  return { total: Number(total), fee: Number(fee), tax: Number(total - receive), receive: Number(receive), net: Number(receive - fee) };
}

// ---------------------------------------------------------------- recent searches

// [market]'s last searches, kept on this PC only (the page's own storage: never in a setting,
// an export or a shared setup). What was kept, read leniently: texts only, trimmed, each once
// (whatever its case), the newest first, at most RECENT_MOST.
const RECENT_MOST = 8;
function recentRead(kept) {
  let list = kept;
  if (typeof kept === "string") {
    try {
      list = JSON.parse(kept);
    } catch {
      list = [];
    }
  }
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const x of list) {
    if (typeof x !== "string") continue;
    const t = x.trim().slice(0, A2T_QUERY_MOST);
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= RECENT_MOST) break;
  }
  return out;
}
// The list with `text` searched last: first, once.
function recentWith(kept, text) {
  const t = String(text == null ? "" : text).trim().slice(0, A2T_QUERY_MOST);
  const old = recentRead(kept);
  if (!t) return old;
  return [t, ...old.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MOST);
}

// ---------------------------------------------------------------- the World Market, the drops, the Kina chests

// A2-Tracker's own pages for the [world market], [drops] and [kina] tabs.
const A2T_WORLD_MARKET = `${A2T_ORIGIN}/world-market`;
const A2T_MARKET_DEALS = `${A2T_ORIGIN}/market-deals`;
const A2T_KINA = `${A2T_ORIGIN}/kina-pricing`;

// A whole number as a BigInt (to work with exactly), or null: not a whole number a page holds
// exactly, or below 0.
const bigWhole = (n) => (Number.isSafeInteger(n) && n >= 0 ? BigInt(n) : null);

// a ÷ b (BigInts, b above 0), rounded half away from zero to a whole number.
function divRound(a, b) {
  const neg = a < 0n;
  const q = ((neg ? -a : a) * 2n + b) / (2n * b);
  return neg ? -q : q;
}

// A rate of the World Market's terms as the app sends it ({ ppm, given }: millionths of a
// whole, read exactly from the answer's own text; "0.25" is 250,000), as a BigInt; null when
// it wasn't given. No fee is the app's own: each comes from the board's answer.
const PPM = 1_000_000;
const ratePpm = (r) => (r && Number.isSafeInteger(r.ppm) && r.ppm >= 0 && r.ppm <= PPM ? BigInt(r.ppm) : null);
// A rate as text: as given, and as a percentage ("0.25 (25%)").
const rateText = (r) => (ratePpm(r) == null ? "not given" : `${r.given} (${Number(r.ppm) / 10_000}%)`);

// [world market]'s estimate: the two formulas, here and nowhere else. `yours`: your world's
// lowest ask; `basis`: the World Market side's figure (its own lowest ask, or its pool's
// median: boardBasis); `terms`: the board's World Market terms, whose rates are the fees.
//   out (buy on your world, sell on the World Market, which keeps its fee, terms.fee_rate):
//     profit = basis × (1 − feeRate) − yours
//   in (buy on the World Market, sell on your world, whose broker keeps terms.server_fee_rate):
//     profit = yours × (1 − serverFeeRate) − basis
// `profit` in whole Kina; `pct`: the profit against what's paid to buy (yours out, basis in),
// in percent to a tenth. Worked out exactly (BigInt, the rates in millionths, so nothing
// overflows or drifts) and rounded half away from zero only at the end. Any side missing (no
// ask, no rate given) gives null for both: no data, never 0; a buy at 0 gives no percentage.
// An estimate from asks, not sales.
function boardEstimate(direction, yours, basis, terms) {
  const y = bigWhole(yours);
  const b = bigWhole(basis);
  const t = terms || {};
  const fee = direction === "out" ? ratePpm(t.fee_rate) : direction === "in" ? ratePpm(t.server_fee_rate) : null;
  if (y == null || b == null || fee == null) return { profit: null, pct: null };
  const whole = BigInt(PPM);
  // The profit in millionths of a Kina, exactly.
  const exact = direction === "out" ? b * (whole - fee) - y * whole : y * (whole - fee) - b * whole;
  const paid = direction === "out" ? y : b;
  return { profit: Number(divRound(exact, whole)), pct: paid > 0n ? Number(divRound(exact * 1000n, paid * whole)) / 10 : null };
}

// Which World Market figure the estimate goes by: picked ("world": its own lowest ask;
// "median": its pool's median), else ("auto") the pool's median while the World Market isn't
// open (the board's terms say open: true), its own ask once it is.
const boardBasis = (terms, pick) => (pick === "world" || pick === "median" ? pick : terms && terms.open === true ? "world" : "median");

// Your world's ask's place in its World Market pool (one ask a world), from the pool's lowest,
// median and highest (the board gives no rank): 0 lowest, 1 below the median, 2 at it, 3
// above it, 4 highest; null with no ask or no pool to go by.
const PLACES = ["lowest", "below median", "at median", "above median", "highest"];
function placeInPool(yours, group) {
  const y = bigWhole(yours);
  if (y == null || !group) return null;
  const min = bigWhole(group.min);
  const med = bigWhole(group.median);
  const max = bigWhole(group.max);
  if (min != null && y <= min) return 0;
  if (max != null && y >= max) return 4;
  if (med == null) return null;
  return y < med ? 1 : y === med ? 2 : 3;
}

// A board row's figures as [world market] shows them (`o`: { direction, basis }): its asks
// (yours, the World Market's, the pool's median and lowest, the region's and all worlds'
// medians), the estimate on the basis picked, where it's cheaper to buy, its place in the
// pool. A figure with nothing to go on is null (no data), never 0. A Kina chest's asks aren't
// Kina: no estimate in Kina is made for one.
// Stale (`o.now`, `o.staleAfterS`: the answer's stale time): your ask or the World Market's
// seen longer ago than that, or not known when (isStale, as [market] has it). A stale ask is
// still shown and still counts (in the estimate, the sort and the filters, as A2-Tracker's
// own board); an estimate resting on one is said to (estStale). No `now`: nothing stale.
function boardFigures(row, terms, o) {
  const r = row || {};
  const ask = (a) => (a && bigWhole(a.price) != null ? a.price : null);
  const of = (p, k) => (p && bigWhole(p[k]) != null ? p[k] : null);
  const now = o && typeof o.now === "number" && Number.isFinite(o.now) ? o.now : null;
  const staleAsk = (a) => now != null && !!a && isStale(ask(a), a.observed_ms, now, o.staleAfterS);
  const chest = r.market_kind === "kina-chests";
  const basis = boardBasis(terms, o && o.basis);
  const yours = ask(r.yours);
  const wm = ask(r.world);
  const median = of(r.group, "median");
  const basisPrice = basis === "world" ? wm : median;
  const est = chest ? { profit: null, pct: null } : boardEstimate(o && o.direction === "in" ? "in" : "out", yours, basisPrice, terms);
  const place = placeInPool(yours, r.group);
  const yoursStale = staleAsk(r.yours);
  const wmStale = staleAsk(r.world);
  return {
    item: r.item,
    name: r.name || r.app_name || `item ${r.item}`,
    chest,
    basis,
    yours,
    wm,
    median,
    basisPrice,
    yoursStale,
    wmStale,
    yoursSeen: r.yours && typeof r.yours.observed_ms === "number" ? r.yours.observed_ms : null,
    wmSeen: r.world && typeof r.world.observed_ms === "number" ? r.world.observed_ms : null,
    estStale: est.profit != null && (yoursStale || (basis === "world" && wmStale)),
    profit: est.profit,
    pct: est.pct,
    cheaper: yours == null || wm == null ? null : wm < yours ? "World Market" : yours < wm ? "your world" : "same",
    cheaperBy: yours == null || wm == null ? null : yours - wm,
    cheapest: of(r.group, "min"),
    cheapestServer: r.group && r.group.min_server != null ? r.group.min_server : null,
    servers: r.group && Number.isSafeInteger(r.group.servers) ? r.group.servers : null,
    place,
    placeText: place == null ? null : PLACES[place],
    region: of(r.region, "median"),
    global: of(r.global, "median"),
  };
}

// [world market]'s view of the board, all in the page (nothing asked): the rows kept by the
// filters, sorted over all of them, then paged, 50 a page. `v`:
//   direction "out" | "in"; basis "auto" | "world" | "median";
//   least: the least of the pool's worlds with an ask (0: any, a row with no pool too);
//   category, grade: as the board names them ("" any); q: a name's part, or an item's ID;
//   minProfit: the least profit in Kina (null: any; set, a row with no estimate is left out);
//   mine: only items with an ask on your world;
//   sort (a BOARD_SORTS key), dir "asc" | "desc", page;
//   now, staleAfterS: what's stale (boardFigures), which changes no row's place or count.
// No data last whichever the direction; ties by name, then item ID.
const BOARD_PER_PAGE = 50;
const BOARD_SORTS = { name: "name", profit: "profit", pct: "pct", yours: "yours", median: "median", wm: "wm", cheaper: "cheaperBy", cheapest: "cheapest", place: "place", region: "region", global: "global" };
const boardName = (f) => f.name.toLowerCase();
function boardView(rows, terms, v) {
  const o = v || {};
  const q = String(o.q || "").trim().toLowerCase();
  const least = Number.isSafeInteger(o.least) && o.least > 0 ? o.least : 0;
  const kept = (rows || [])
    .filter((r) => r && isItem(r.item))
    .map((r) => ({ r, f: boardFigures(r, terms, o) }))
    .filter(
      ({ r, f }) =>
        (!least || (f.servers != null && f.servers >= least)) &&
        (!o.category || r.category === o.category) &&
        (!o.grade || r.grade === o.grade) &&
        (!q || boardName(f).includes(q) || (!!r.app_name && r.app_name.toLowerCase().includes(q)) || String(r.item) === q) &&
        (o.minProfit == null || (f.profit != null && f.profit >= o.minProfit)) &&
        (!o.mine || f.yours != null),
    );
  const key = BOARD_SORTS[o.sort] ? o.sort : "profit";
  const up = o.dir === "asc" ? 1 : -1;
  const val = (x) => (key === "name" ? boardName(x.f) : x.f[BOARD_SORTS[key]]);
  const byName = (a, b) => (boardName(a.f) < boardName(b.f) ? -1 : boardName(a.f) > boardName(b.f) ? 1 : 0) || a.r.item - b.r.item;
  kept.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if ((va == null) !== (vb == null)) return va == null ? 1 : -1;
    if (va != null && va !== vb && key !== "name") return up * (va < vb ? -1 : 1);
    if (key === "name") return up * byName(a, b);
    return byName(a, b);
  });
  const pages = Math.max(1, Math.ceil(kept.length / BOARD_PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.isSafeInteger(o.page) ? o.page : 1));
  return { rows: kept.slice((page - 1) * BOARD_PER_PAGE, page * BOARD_PER_PAGE), matched: kept.length, total: (rows || []).length, page, pages };
}

// What the board's rows offer to filter by, as it names them: its categories (sorted) and
// grades (in the grades' order).
function boardFacets(rows) {
  const cats = new Set();
  const grades = new Set();
  for (const r of rows || []) {
    if (r && r.category) cats.add(r.category);
    if (r && r.grade) grades.add(r.grade);
  }
  return { categories: [...cats].sort(), grades: gradeOrder([...grades]) };
}

// A drop's size from its basis points (hundredths of a percent), exactly: 2053 is "20.53%".
const dropPctText = (bp) => (Number.isSafeInteger(bp) && bp >= 0 ? `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, "0")}%` : "no data");

// The drops as [drops] shows them: the newest alert first (as the feed sends them; one with no
// time after those with one, in the feed's order), each once by its id, at most 100. Nothing
// else is left out or worked out again: the feed's threshold and period are its own.
const DROPS_MOST = 100;
function dropsShown(deals) {
  const seen = new Set();
  return (deals || [])
    .filter((d) => d && d.id != null && !seen.has(d.id) && seen.add(d.id))
    .map((d, i) => ({ d, i }))
    .sort((a, b) => (a.d.sent_ms == null) - (b.d.sent_ms == null) || (a.d.sent_ms != null && b.d.sent_ms != null ? b.d.sent_ms - a.d.sent_ms : 0) || a.i - b.i)
    .slice(0, DROPS_MOST)
    .map((x) => x.d);
}

// A drop's figure with what it's in: an item's in the feed's currency, as given ("Kinah");
// a Kina chest's never as Kina (a market of its own).
const isChestDeal = (d) => !!d && d.market_kind === "kina-chests";
function dealPriceText(n, d) {
  if (!isAmount(n)) return "no data";
  const cur = d && typeof d.currency === "string" && d.currency && !(isChestDeal(d) && /^kina/i.test(d.currency)) ? ` ${d.currency}` : "";
  return `${kinaText(n)}${cur}`;
}

// What the feed says of the drops it sends, as given (`time`: a Unix ms as text): its
// threshold, its period, how many it recorded, its limit and whether it's cut short, and
// since when it tracks listings. Each part only when the answer gives it.
function dropsPeriodParts(answer, time) {
  const a = answer || {};
  const p = a.period || {};
  const t = (ms) => (typeof ms === "number" ? time(ms) : null);
  const parts = [];
  if (a.minimum_drop != null) parts.push(`drops of at least ${a.minimum_drop}% (the feed's own threshold)`);
  const span = [p.days != null ? `the last ${p.days} ${p.days === "1" ? "day" : "days"}` : null, t(p.since_ms) ? `since ${t(p.since_ms)}` : null, t(p.until_ms) ? `until ${t(p.until_ms)}` : null].filter(Boolean);
  if (span.length) parts.push(span.join(", "));
  if (isAmount(p.recorded_drops)) parts.push(`${countText(p.recorded_drops)} recorded`);
  if (isAmount(p.limit)) parts.push(`the newest ${countText(p.limit)} sent${p.truncated === true ? " (cut short of those recorded)" : p.truncated === false ? " (all of those recorded)" : ""}`);
  else if (p.truncated != null) parts.push(p.truncated ? "cut short of those recorded" : "all of those recorded");
  if (t(p.listed_since_ms)) parts.push(`listings tracked since ${t(p.listed_since_ms)}`);
  return parts;
}

// The Kina chests compared on a world (the [kina] tab): what a million Kina costs in each,
// by its lowest ask and the Kina it holds. `rows`: the list's rows (a chest's has
// `chest_kinah`); `chests`: [{ item, kinah }], the chests to show, in that order (one the
// list left out too), else the rows' own. An ask seen over `afterS` ago (or not known when)
// is stale: shown, marked, and left out of the comparison; a chest with no ask is "none" (no
// data), and left out too. Asks are compared only within one market and one currency
// (`mixed` when the ones left aren't: none is named cheapest then). Exact (BigInt) up to the
// last rounding:
//   perMillionX100: ask × 1,000,000 ÷ the Kina held, in hundredths, rounded half up;
//   cheapest: the lowest of those, found on the exact figures (a tie: each of them);
//   overPct: how much more a million Kina costs in it than in the cheapest, in percent,
//     (ask × cheapest's Kina − cheapest's ask × Kina) × 100 ÷ (cheapest's ask × Kina),
//     rounded half up to a tenth;
//   pool: the chest's World Market pool, when the list gives one: its cheapest and median
//     per million the same way (else null).
function kinaPricing(rows, chests, now, afterS) {
  const all = (rows || []).filter((r) => r && isItem(r.item));
  const byItem = new Map(all.map((r) => [r.item, r]));
  const wanted = Array.isArray(chests) && chests.length ? chests : all.map((r) => ({ item: r.item, kinah: r.chest_kinah }));
  const list = wanted.filter((c) => c && isItem(c.item) && bigWhole(c.kinah) != null && c.kinah > 0);
  const perX100 = (price, kinah) => Number(divRound(price * 100_000_000n, kinah));
  const exact = new Map();
  const out = list.map((c) => {
    const r = byItem.get(c.item) || null;
    const kinah = BigInt(c.kinah);
    const ask = r ? bigWhole(r.price) : null;
    const p = r && r.pool && typeof r.pool === "object" ? r.pool : null;
    const pMin = p ? bigWhole(p.min) : null;
    const pMed = p ? bigWhole(p.median) : null;
    const chest = {
      item: c.item,
      kinah: c.kinah,
      name: r ? r.name || r.app_name || null : null,
      grade: r ? r.grade_class || null : null,
      ask: ask == null ? null : r.price,
      listings: r && isAmount(r.listings) ? r.listings : null,
      observed_ms: r && typeof r.observed_ms === "number" ? r.observed_ms : null,
      currency: r && typeof r.currency === "string" ? r.currency : null,
      market_kind: r && typeof r.market_kind === "string" ? r.market_kind : null,
      state: ask == null ? "none" : isStale(r.price, r.observed_ms, now, afterS) ? "stale" : "ok",
      perMillionX100: ask == null ? null : perX100(ask, kinah),
      cheapest: false,
      overPct: null,
      pool: p && (pMin != null || pMed != null) ? { cheapestX100: pMin == null ? null : perX100(pMin, kinah), medianX100: pMed == null ? null : perX100(pMed, kinah), servers: Number.isSafeInteger(p.servers) ? p.servers : null } : null,
    };
    if (ask != null) exact.set(chest, { ask, kinah });
    return chest;
  });
  const fresh = out.filter((c) => c.state === "ok");
  const mixed = new Set(fresh.map((c) => `${c.market_kind}|${c.currency}`)).size > 1;
  if (!mixed && fresh.length) {
    let low = null;
    for (const c of fresh) {
      const x = exact.get(c);
      if (!low || x.ask * low.kinah < low.ask * x.kinah) low = x;
    }
    for (const c of fresh) {
      const x = exact.get(c);
      const over = x.ask * low.kinah - low.ask * x.kinah;
      const base = low.ask * x.kinah;
      c.cheapest = over === 0n;
      c.overPct = base > 0n ? Number(divRound(over * 1000n, base)) / 10 : null;
    }
  }
  return { chests: out, compared: mixed ? 0 : fresh.length, mixed, currency: !mixed && fresh.length ? fresh[0].currency : null };
}

// A figure in hundredths as text: "171.00", "1,234.50"; "no data" for none.
const hundredthsText = (x100) => (Number.isSafeInteger(x100) && x100 >= 0 ? `${Math.floor(x100 / 100).toLocaleString("en-US")}.${String(x100 % 100).padStart(2, "0")}` : "no data");

// A percentage with its sign, to a tenth: "+12.5%", "−3.0%", "0.0%"; "no data" for none.
const pctText = (p) => (typeof p === "number" && Number.isFinite(p) ? `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%` : "no data");

// Whole Kina with its sign: "+1,234", "−56", "0"; "no data" for none.
const signedKinaText = (n) => (typeof n === "number" && Number.isFinite(n) ? `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.round(Math.abs(n)).toLocaleString("en-US")}` : "no data");

// Kina short enough for the board's narrow columns: whole below a million ("999,999"), then
// to three figures with M or B ("1.23M", "12.3M", "123M", "1.5B"); `signed`: with its sign,
// as an estimate ("+4.57M", "−12.3M"); "no data" for none. The exact figure is on the row's
// line two (what a screen reader reads, shown in full on focus) and in its tooltip.
function columnKinaText(n, signed) {
  if (typeof n !== "number" || !Number.isFinite(n) || (!signed && n < 0)) return "no data";
  const sign = signed ? (n > 0 ? "+" : n < 0 ? "−" : "") : "";
  const a = Math.round(Math.abs(n));
  if (a < 1e6) return sign + a.toLocaleString("en-US");
  const three = (v) => Number(v.toPrecision(3));
  const m = three(a / 1e6);
  return m < 1000 ? `${sign}${m}M` : `${sign}${three(a / 1e9)}B`;
}

// A percentage short enough for the board's narrow column: to a tenth below 1,000%
// ("+14.6%"), whole below 10,000% ("+1400%"), then to two figures with k or M ("+12k%");
// "no data" for none. The exact one as columnKinaText's.
function columnPctText(p) {
  if (typeof p !== "number" || !Number.isFinite(p)) return "no data";
  const a = Math.abs(p);
  if (a < 999.95) return pctText(p);
  const sign = p > 0 ? "+" : "−";
  if (a < 9999.5) return `${sign}${Math.round(a)}%`;
  const two = (v) => Number(v.toPrecision(2));
  const k = two(a / 1e3);
  return k < 1000 ? `${sign}${k}k%` : `${sign}${two(a / 1e6)}M%`;
}

// A2-Tracker's stale time in words: "15 minutes", "1 minute 30 seconds", "24 hours"; its
// 15 minutes when the answer gives none (as isStale).
function staleAfterWords(s) {
  const t = isAmount(s) ? Math.round(s) : 900;
  const n = (v, one) => `${v} ${one}${v === 1 ? "" : "s"}`;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return [h && n(h, "hour"), m && n(m, "minute"), sec && n(sec, "second")].filter(Boolean).join(" ") || n(0, "second");
}

// ---------------------------------------------------------------- the history's chart

// A y axis for prices from `lo` to `hi`: round steps (1, 2 or 5 of a power of ten), about
// `want` of them, the range widened to them. Never a step of 0 or below.
function niceTicks(lo, hi, want) {
  let a = isAmount(lo) ? lo : 0;
  let b = isAmount(hi) ? hi : a;
  if (b < a) [a, b] = [b, a];
  if (a === b) {
    const pad = a ? Math.max(1, a * 0.05) : 1;
    a = Math.max(0, a - pad);
    b += pad;
  }
  const raw = (b - a) / Math.max(1, want || 4);
  const power = 10 ** Math.floor(Math.log10(raw));
  const f = raw / power;
  const step = Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * power);
  const min = Math.max(0, Math.floor(a / step) * step);
  const max = Math.ceil(b / step) * step;
  const ticks = [];
  for (let v = min; v <= max + step / 2 && ticks.length < 50; v += step) ticks.push(Math.round(v));
  return { min, max: max > min ? max : min + step, step, ticks };
}

// A straight map from [d0, d1] onto [r0, r1] (a flat domain goes to the middle).
function scaleLinear(d0, d1, r0, r1) {
  return (v) => (d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0));
}

// The time axis's marks between `from` and `to` (local time): every 3 or 6 hours for a day,
// a day for a week, a few days for a month; zoomed in, down to every 5 minutes. [{ at,
// label }], at most about `most`.
function timeTicks(from, to, most) {
  if (!(to > from)) return [];
  const H = 3_600_000;
  const span = to - from;
  const fit = Math.max(2, most || 6);
  const ticks = [];
  const d = new Date(from);
  const stepM = [5, 10, 15, 30].find((m) => span / (m * 60_000) <= fit);
  if (stepM) {
    d.setSeconds(0, 0);
    d.setMinutes(Math.ceil(d.getMinutes() / stepM) * stepM);
    if (d.getTime() < from) d.setMinutes(d.getMinutes() + stepM);
    for (; d.getTime() <= to && ticks.length < 60; d.setMinutes(d.getMinutes() + stepM)) {
      ticks.push({ at: d.getTime(), label: d.getHours() === 0 && d.getMinutes() === 0 ? d.toLocaleDateString([], { weekday: "short", day: "numeric" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
    }
    return ticks;
  }
  let stepH = [1, 2, 3, 6, 12, 24, 48, 72, 120, 168].find((h) => span / (h * H) <= fit) || 168;
  if (stepH < 24) {
    d.setMinutes(0, 0, 0);
    while (d.getTime() < from || d.getHours() % stepH) d.setHours(d.getHours() + 1);
    for (; d.getTime() <= to && ticks.length < 60; d.setHours(d.getHours() + stepH)) {
      const at = d.getTime();
      ticks.push({ at, label: d.getHours() === 0 ? d.toLocaleDateString([], { weekday: "short", day: "numeric" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
    }
  } else {
    const days = stepH / 24;
    d.setHours(0, 0, 0, 0);
    if (d.getTime() < from) d.setDate(d.getDate() + 1);
    for (; d.getTime() <= to && ticks.length < 60; d.setDate(d.getDate() + days)) {
      ticks.push({ at: d.getTime(), label: days < 3 ? d.toLocaleDateString([], { weekday: "short", day: "numeric" }) : d.toLocaleDateString([], { day: "numeric", month: "short" }) });
    }
  }
  return ticks;
}

// The hourly rows as runs to draw: an hour missing (or with no average) ends a run, so a
// gap stays a gap. Each hour: { at (its middle), start, end, average, lowest, highest,
// samples }, its lowest and highest the average where A2-Tracker gave none.
function hourRuns(hours) {
  const H = 3_600_000;
  const list = (hours || []).filter((h) => h && typeof h.start_ms === "number").sort((a, b) => a.start_ms - b.start_ms);
  const runs = [];
  let run = null;
  let last = null;
  for (const h of list) {
    if (!isAmount(h.average)) {
      run = null;
      last = null;
      continue;
    }
    if (!run || h.start_ms - last > H * 1.5) {
      run = [];
      runs.push(run);
    }
    const lowest = isAmount(h.lowest) ? h.lowest : h.average;
    const highest = isAmount(h.highest) ? h.highest : h.average;
    run.push({ at: h.start_ms + H / 2, start: h.start_ms, end: h.start_ms + H, average: h.average, lowest: Math.min(lowest, h.average), highest: Math.max(highest, h.average), samples: isAmount(h.samples) ? h.samples : null });
    last = h.start_ms;
  }
  return runs;
}

// The asks seen, as steps: each held from when it was seen to the next sighting; a sighting
// with no ask ends a run (a gap, never drawn down to 0). [[{ at, until, price, listings }]].
function stepRuns(points) {
  const list = (points || []).filter((p) => p && typeof p.at_ms === "number").sort((a, b) => a.at_ms - b.at_ms);
  const runs = [];
  let run = null;
  list.forEach((p, i) => {
    if (!isAmount(p.price)) {
      run = null;
      return;
    }
    if (!run) {
      run = [];
      runs.push(run);
    }
    const next = list[i + 1];
    run.push({ at: p.at_ms, until: next ? next.at_ms : p.at_ms, price: p.price, listings: isAmount(p.listings) ? p.listings : null });
  });
  return runs;
}

// The listings A2-Tracker last saw in [from, to) (an hour of the chart), or null.
function listingsIn(points, from, to) {
  let best = null;
  for (const p of points || []) {
    if (p && p.at_ms >= from && p.at_ms < to && isAmount(p.listings) && (!best || p.at_ms >= best.at_ms)) best = p;
  }
  return best ? best.listings : null;
}

// Of `marks` (each with `at`), the one nearest the time `t`; null for none.
function nearestAt(marks, t) {
  let best = null;
  for (const m of marks || []) if (!best || Math.abs(m.at - t) < Math.abs(best.at - t)) best = m;
  return best;
}

// ---------------------------------------------------------------- the chart's zoom

// What the chart shows is a view, { from, to }, of the whole period it was given (`whole`,
// the same shape). Zooming only draws again what the page already has: it never asks
// anyone anything. The narrowest view is 15 minutes (or the whole, when that's shorter).
const ZOOM_LEAST_MS = 15 * 60_000;

// A view kept to the whole period: no narrower than the least, no wider than the whole,
// moved (never stretched) back inside it. None, or one that makes no sense, is the whole.
function zoomClamp(view, whole) {
  const all = whole.to - whole.from;
  if (!view || !Number.isFinite(view.from) || !Number.isFinite(view.to) || !(view.to > view.from)) return { from: whole.from, to: whole.to };
  const w = Math.min(all, Math.max(Math.min(ZOOM_LEAST_MS, all), view.to - view.from));
  const from = Math.min(whole.to - w, Math.max(whole.from, view.from));
  return { from, to: from + w };
}

// Whether a view shows less than the whole period (to the millisecond, give or take one).
const zoomedIn = (view, whole) => !!view && (view.from > whole.from + 1 || view.to < whole.to - 1);

// Zoomed by `factor` (below 1 in, above 1 out) about the time `at`, which stays where it
// was on the chart unless the view meets an end of the period.
function zoomAt(view, whole, factor, at) {
  const v = zoomClamp(view, whole);
  const all = whole.to - whole.from;
  const span = v.to - v.from;
  const w = Math.min(all, Math.max(Math.min(ZOOM_LEAST_MS, all), span * (factor > 0 ? factor : 1)));
  const t = Math.min(v.to, Math.max(v.from, Number.isFinite(at) ? at : (v.from + v.to) / 2));
  const from = t - ((t - v.from) / span) * w;
  return zoomClamp({ from, to: from + w }, whole);
}

// Moved along by `ms` (dragged), kept inside the period at the same width.
function panBy(view, whole, ms) {
  const v = zoomClamp(view, whole);
  const d = Number.isFinite(ms) ? ms : 0;
  return zoomClamp({ from: v.from + d, to: v.to + d }, whole);
}

// How much a turn of the wheel zooms: about a fifth for a mouse's notch (100 px), a
// touchpad's small steps a little each; in for a turn away from you, out towards you.
function wheelZoom(deltaY, deltaMode) {
  const px = (Number.isFinite(deltaY) ? deltaY : 0) * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1);
  return Math.exp(Math.max(-300, Math.min(300, px)) * 0.002);
}

// A view's length: "40 min", "12 h", "2.5 days".
function zoomSpanText(ms) {
  const m = Math.round(ms / 60_000);
  if (m < 90) return `${m} min`;
  const h = ms / 3_600_000;
  if (h < 48) return `${Number(h.toFixed(h < 10 ? 1 : 0))} h`;
  return `${Number((h / 24).toFixed(1))} days`;
}

// The time a mark covers (an hour of the chart: its hour; an ask: from when it was seen
// until A2-Tracker next looked).
const markStart = (m) => (m.hour ? m.start : m.at);
const markEnd = (m) => (m.hour ? m.end : Math.max(m.until, m.at));

// The marks any part of which is in [from, to].
function marksIn(marks, from, to) {
  return (marks || []).filter((m) => markEnd(m) >= from && markStart(m) <= to);
}

// The lowest and highest price of `marks` (an hour's band, an ask): { lo, hi }; null for
// none (a view wholly in a gap).
function priceSpan(marks) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const m of marks || []) {
    lo = Math.min(lo, m.hour ? m.lowest : m.price);
    hi = Math.max(hi, m.hour ? m.highest : m.price);
  }
  return lo <= hi ? { lo, hi } : null;
}

// Of `marks` (in time order), the index of the one at the time `t`: the one that covers it,
// else the nearest within `slackMs`; -1 in a gap.
function markAt(marks, t, slackMs) {
  let best = -1;
  let far = Infinity;
  (marks || []).forEach((m, i) => {
    const d = t < markStart(m) ? markStart(m) - t : t > markEnd(m) ? t - markEnd(m) : 0;
    if (d < far || (d === far && d === 0 && Math.abs(m.at - t) < Math.abs(marks[best].at - t))) {
      best = i;
      far = d;
    }
  });
  return far <= (slackMs || 0) ? best : -1;
}

// Whether a run's marks in view come closer together than `leastPx` on average, with the
// view drawn `plotPx` wide: then they're folded (foldRun) rather than drawn one by one.
function tooThick(run, from, to, plotPx, leastPx) {
  const shown = marksIn(run, from, to);
  if (shown.length < 3 || !(to > from)) return false;
  const a = Math.max(from, markStart(shown[0]));
  const b = Math.min(to, markEnd(shown[shown.length - 1]));
  return ((b - a) / (to - from)) * plotPx < shown.length * leastPx;
}

// A run of marks (hours, or asks) too thick to draw one by one, folded into `n` equal slices
// of [from, to]: each slice any of them covers, with their lowest and highest price, and the
// average of their prices over the time each held in it, drawn at the slice's middle. A
// slice none covers ends a run, so a gap stays a gap. [[{ at, start, end, lowest, highest,
// average }]].
function foldRun(run, from, to, n) {
  const out = [];
  if (!(to > from) || !(n >= 1)) return out;
  const count = Math.floor(n);
  const w = (to - from) / count;
  const slices = new Array(count).fill(null);
  for (const m of run || []) {
    const s = markStart(m);
    const e = markEnd(m);
    if (e < from || s > to) continue;
    const lo = m.hour ? m.lowest : m.price;
    const hi = m.hour ? m.highest : m.price;
    const mean = m.hour ? m.average : m.price;
    const i0 = Math.max(0, Math.min(count - 1, Math.floor((s - from) / w)));
    const i1 = Math.max(i0, Math.min(count - 1, Math.ceil((e - from) / w) - 1));
    for (let i = i0; i <= i1; i++) {
      const a = from + i * w;
      const held = Math.max(1, Math.min(e, a + w) - Math.max(s, a));
      const sl = slices[i] || (slices[i] = { at: a + w / 2, start: a, end: a + w, lowest: lo, highest: hi, sum: 0, time: 0 });
      sl.lowest = Math.min(sl.lowest, lo);
      sl.highest = Math.max(sl.highest, hi);
      sl.sum += mean * held;
      sl.time += held;
    }
  }
  let now = null;
  for (const sl of slices) {
    if (!sl) {
      now = null;
      continue;
    }
    if (!now) out.push((now = []));
    now.push({ at: sl.at, start: sl.start, end: sl.end, lowest: sl.lowest, highest: sl.highest, average: sl.sum / sl.time });
  }
  return out;
}

// Of a run (in time order), the marks in [from, to] and one either side, so a line drawn
// through them runs on past the view's edges (where the chart cuts it).
function runNear(run, from, to) {
  const i0 = run.findIndex((m) => markEnd(m) >= from);
  if (i0 < 0) return [];
  let i1 = i0;
  while (i1 + 1 < run.length && markStart(run[i1 + 1]) <= to) i1++;
  if (markStart(run[i0]) > to) return [];
  return run.slice(Math.max(0, i0 - 1), Math.min(run.length, i1 + 2));
}
