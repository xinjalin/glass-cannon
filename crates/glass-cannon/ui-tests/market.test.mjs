// The market window's link table, server-to-region rule, trade sums and price helpers
// (ui/marketdata.js), run as they are: node crates/glass-cannon/ui-tests/market.test.mjs
// (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const src = readFileSync(new URL("../ui/marketdata.js", import.meta.url), "utf8");
const m = new Function(`${src}\nreturn { REGIONS, MARKET_SITES, marketSite, siteHost, serverRegion, daevaosServer, urlPart, itemLink, marketLink, tradeSums, kinaSum, marketPlace, priceSaid };`)();
const site = (id) => m.MARKET_SITES.find((s) => s.id === id);

// The sites, A2-Tracker first (the one to begin with); an unknown id gives it too.
assert.deepEqual(m.MARKET_SITES.map((s) => s.id), ["a2-tracker", "aion2.exchange", "questlog", "daevaos", "aion2.market"]);
assert.equal(m.marketSite("nope").id, "a2-tracker");
assert.equal(m.marketSite(null).id, "a2-tracker");
assert.deepEqual(m.MARKET_SITES.map(m.siteHost), ["a2-tracker.com", "aion2.exchange", "questlog.gg", "daevaos.com", "aion2.market"]);
// The app reads each site's id and origin from these lines: one each, in this shape.
for (const s of m.MARKET_SITES) {
  assert.ok(src.includes(`\n    id: "${s.id}",\n`) || src.includes(`\r\n    id: "${s.id}",\r\n`), `${s.id}: its id line`);
  assert.ok(src.includes(`    origin: "${s.origin}",`), `${s.id}: its origin line`);
  assert.match(s.origin, /^https:\/\/[a-z0-9.-]+$/);
}

// The region: the hundreds of the server's number (the thousands are the side).
const region = (s) => (m.serverRegion(s) || {}).code || null;
assert.deepEqual([1101, 1201, 1301, 1401, 1501, 2301, 2503].map(region), ["nae", "naw", "eu", "la", "as", "eu", "as"]);
assert.deepEqual([null, undefined, 999, 3000, 1601, 1001, "abc", 1301.5].map(region), [null, null, null, null, null, null, null, null]);
assert.equal(region("1301"), "eu");
// DaevaOS names a server by region and number.
assert.equal(m.daevaosServer(1301), "GLOBAL_EU:1301");
assert.equal(m.daevaosServer(2301), "GLOBAL_EU:2301");
assert.equal(m.daevaosServer(2503), "GLOBAL_ASIA:2503");
assert.deepEqual([1101, 1201, 1405].map(m.daevaosServer), ["GLOBAL_NAE:1101", "GLOBAL_NAW:1201", "GLOBAL_SA:1405"]);
assert.equal(m.daevaosServer(null), null);

const WILL = 610511014;
const link = (id, item, name, server) => m.itemLink(site(id), item, name, server);
const market = (id, server) => m.marketLink(site(id), server);

// A2-Tracker and aion2.exchange: by the item's ID, wherever you are.
assert.deepEqual(link("a2-tracker", WILL, "Wrathful Will", 1301), { url: "https://a2-tracker.com/item/610511014", host: "a2-tracker.com" });
assert.equal(link("a2-tracker", WILL, "Wrathful Will", null).url, "https://a2-tracker.com/item/610511014");
assert.equal(market("a2-tracker", 1301).url, "https://a2-tracker.com/database");
assert.equal(link("aion2.exchange", WILL, "x", 2503).url, "https://aion2.exchange/items/610511014");
assert.equal(market("aion2.exchange", null).url, "https://aion2.exchange/items");

// QuestLog: no item page; its auction house for your server, else its plain one.
const ql = link("questlog", WILL, "Wrathful Will", 1301);
assert.equal(ql.url, null);
assert.match(ql.why, /QuestLog/);
assert.equal(ql.reason, "no-item");
assert.deepEqual(market("questlog", 1301), { url: "https://questlog.gg/aion-2/en/auction-house?server=1301", host: "questlog.gg", forServer: true });
assert.deepEqual(market("questlog", null), { url: "https://questlog.gg/aion-2/en/auction-house", host: "questlog.gg", forServer: false });
assert.equal(market("questlog", 9999).url, "https://questlog.gg/aion-2/en/auction-house", "a server we don't know isn't put in");

// DaevaOS: its market on your server, searched by the English name (encoded).
assert.equal(link("daevaos", WILL, "Wrathful Will", 1301).url, "https://daevaos.com/market?server=GLOBAL_EU%3A1301&q=Wrathful%20Will");
assert.equal(link("daevaos", 110120003, "Ludra's Blade (Bound)!", 2503).url, "https://daevaos.com/market?server=GLOBAL_ASIA%3A2503&q=Ludra%27s%20Blade%20%28Bound%29%21");
const dv = link("daevaos", WILL, "Wrathful Will", null);
assert.equal(dv.url, null, "no server: no item page");
assert.match(dv.why, /server/);
assert.equal(dv.reason, "needs");
assert.deepEqual(market("daevaos", 2301), { url: "https://daevaos.com/market?server=GLOBAL_EU%3A2301", host: "daevaos.com", forServer: true });
assert.equal(market("daevaos", null).url, "https://daevaos.com/market");

// aion2.market: Europe only. Outside it, no link at all (not a wrong page); unknown, it's tried.
assert.equal(link("aion2.market", WILL, "x", 1301).url, "https://aion2.market/en/objetos/610511014/");
assert.equal(link("aion2.market", WILL, "x", 2305).url, "https://aion2.market/en/objetos/610511014/");
assert.equal(market("aion2.market", 1301).url, "https://aion2.market/en/");
for (const s of [1101, 1201, 1401, 2503]) {
  const l = link("aion2.market", WILL, "x", s);
  assert.equal(l.url, null);
  assert.match(l.why, /covers Europe only/);
  assert.equal(l.reason, "region");
  assert.equal(market("aion2.market", s).url, null);
}
assert.equal(link("aion2.market", WILL, "x", null).url, "https://aion2.market/en/objetos/610511014/");

// Never a link for what isn't an item.
for (const bad of [0, -1, 1.5, "610511014", null, 2 ** 32]) assert.equal(link("a2-tracker", bad, "x", 1301).url, null);
// Only the item's name goes in an address, and only DaevaOS's: never anything else given.
assert.ok(!link("a2-tracker", WILL, "Testtemplar", 1301).url.includes("Testtemplar"));
// Every address is one the app opens: a site's origin, a path, and plain characters.
for (const s of m.MARKET_SITES) {
  for (const server of [null, 1301, 2503, 1101]) {
    for (const l of [m.itemLink(s, WILL, "Ludra's Blade: \"x\" & <y>, z", server), m.marketLink(s, server)]) {
      if (!l.url) continue;
      assert.ok(l.url.startsWith(s.origin + "/"), l.url);
      assert.match(l.url, /^[A-Za-z0-9\-._~:/?=&%]+$/, l.url);
    }
  }
}

// The sums: Kina only as proved, unknowns apart (never 0), per item with the average paid.
const rows = [
  { kind: "listed", at_ms: 1000, item: WILL, name: "Wrathful Will", grade: "Unique", count: 2, kina: 14_799 },
  { kind: "listed", at_ms: 2000, item: 610610013, name: "Odyle", count: 178, kina: null },
  { kind: "sold", at_ms: 3000, item: WILL, name: "Wrathful Will", count: 2, kina: null },
  { kind: "collected", at_ms: 4000, item: null, count: null, kina: 665_998 },
  { kind: "collected", at_ms: 4100, item: null, count: null, kina: null },
  { kind: "bought", at_ms: 5000, item: 610300101, name: "Superior Soulstone", count: 1, kina: 720_000 },
  { kind: "bought", at_ms: 6000, item: 610300101, name: "Superior Soulstone", count: 1, kina: 749_998 },
  { kind: "bought", at_ms: 7000, item: 610300101, name: "Superior Soulstone", count: 3, kina: null },
  { kind: "bought", at_ms: 8000, item: null, count: null, kina: 50_000 },
];
const t = m.tradeSums(rows, 0);
assert.deepEqual(
  [t.listed, t.fees, t.feesUnknown, t.sold, t.collected, t.proceeds, t.proceedsUnknown, t.bought, t.spent, t.spentUnknown],
  [2, 14_799, 1, 1, 2, 665_998, 1, 4, 1_519_998, 1],
);
const stone = t.items.find((i) => i.item === 610300101);
assert.deepEqual([stone.bought.times, stone.bought.count, stone.bought.kina, stone.bought.kinaUnknown, stone.bought.average], [3, 5, 1_469_998, 1, 734_999]);
const will = t.items.find((i) => i.item === WILL);
assert.deepEqual([will.listed.times, will.listed.count, will.listed.fees, will.sold.times, will.sold.count, will.bought.average], [1, 2, 14_799, 1, 2, null]);
assert.equal(t.items.find((i) => i.item === 610610013).listed.feesUnknown, 1);
assert.deepEqual(t.items.map((i) => i.item), [610300101, WILL, 610610013], "the newest first");
// From a time on.
const late = m.tradeSums(rows, 4050);
assert.deepEqual([late.listed, late.collected, late.proceeds, late.proceedsUnknown, late.bought], [0, 1, 0, 1, 4]);
assert.equal(m.tradeSums([], 0).items.length, 0);
// A total: an unknown sum is never 0. All of it unknown says so; some unknown, "at least".
assert.equal(m.kinaSum(0, 0, 0), "0");
assert.equal(m.kinaSum(0, 2, 2), "Kina unknown");
assert.equal(m.kinaSum(0, 1, 1), "Kina unknown");
assert.equal(m.kinaSum(665_998, 2, 1), "at least 665,998 Kina");
assert.equal(m.kinaSum(1_519_998, 2, 0), "1,519,998 Kina");
const none = m.tradeSums([rows[4], { ...rows[4], at_ms: 4200 }], 0);
assert.equal(m.kinaSum(none.proceeds, none.collected, none.proceedsUnknown), "Kina unknown");

// Where a listing went (the app's `market`): your server's market by its name, another's by
// number (marked a guess: one server seen), the World Market; nothing when the game's
// message didn't say.
assert.equal(m.marketPlace({ kind: "server", id: 2503 }, 2503, "Triniel"), "Triniel (Asia) market");
assert.equal(m.marketPlace({ kind: "server", id: 2503 }, 2503, null), "your server's market");
assert.equal(m.marketPlace({ kind: "server", id: 1101 }, 2503, "Triniel"), "server 1101 (NA East) market, a guess from the game's number");
assert.equal(m.marketPlace({ kind: "server", id: 9999 }, null, null), "server 9999 market, a guess from the game's number");
assert.equal(m.marketPlace({ kind: "world" }, 2503, "Triniel"), "World Market");
for (const unsaid of [null, undefined, {}, { kind: "server" }, { kind: "server", id: "2503" }, { kind: "moon" }]) assert.equal(m.marketPlace(unsaid, 2503, "Triniel"), "");

// A sale's price worked out from its fee and its collection (the app's { lo, hi }): one
// price, or the range; nothing without one.
assert.equal(m.priceSaid({ lo: 7_490, hi: 7_490 }), "7,490 Kina");
assert.equal(m.priceSaid({ lo: 3_990, hi: 3_991 }), "3,990 to 3,991 Kina");
for (const none of [null, undefined, {}, { lo: 1 }, { lo: "1", hi: "2" }]) assert.equal(m.priceSaid(none), "");

console.log("ok market links, regions, trade sums and totals");

// ---------------------------------------------------------------- A2-Tracker's prices

const p = new Function(
  `${src}\nreturn { A2T_ORIGIN, A2T_SORTS, a2tListLink, a2tItemLink, priceQuery, kinaText, countText, shortKina, agoText, spanText, isStale, priceListKey, levelRange, pageMoves, gradeOrder, tierOrder, sortWorlds, ordinalText, historyRetryS, niceTicks, scaleLinear, timeTicks, hourRuns, stepRuns, listingsIn, nearestAt, ZOOM_LEAST_MS, zoomClamp, zoomedIn, zoomAt, panBy, wheelZoom, zoomSpanText, marksIn, priceSpan, markAt, tooThick, foldRun, runNear };`,
)();

// Its pages: the list as the app links it (a2tracker.rs list_link), and an item's.
assert.equal(p.A2T_ORIGIN, "https://a2-tracker.com");
assert.equal(p.a2tListLink({ page: 1, sort: "name", dir: "asc", priced: "current" }), "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current");
assert.equal(p.a2tListLink({ page: 7, sort: "price", dir: "desc", priced: "all", q: "Testblade", grade: "Legend" }), "https://a2-tracker.com/database?page=7&limit=50&locale=en-US&sort=price&dir=desc&priced=all", "no search text or filters in it");
assert.equal(p.a2tListLink(null), "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current");
assert.equal(p.a2tListLink({ page: 0, sort: "<x>", dir: "up", priced: "some" }), p.a2tListLink(null), "anything odd: the first page as it opens");
assert.equal(p.a2tListLink({ page: 1001 }), p.a2tListLink(null));
assert.deepEqual(p.A2T_SORTS, ["name", "price", "listings", "observed", "grade", "level", "rarity", "type"]);
assert.equal(p.a2tItemLink(100000001), "https://a2-tracker.com/item/100000001");
for (const bad of [0, -1, 1.5, "100000001", null, 2 ** 32]) assert.equal(p.a2tItemLink(bad), null);
// Both are pages the app opens (market.rs site_page: the site's origin, a path, plain characters).
for (const l of [p.a2tListLink({ page: 3, sort: "observed", dir: "desc", priced: "all" }), p.a2tItemLink(4294967295)]) {
  assert.ok(l.startsWith("https://a2-tracker.com/"));
  assert.match(l, /^[A-Za-z0-9\-._~:/?=&%]+$/);
}

// The search as sent: spaces as one, no control characters, 48 at most.
assert.equal(p.priceQuery("  Test   blade\t\n"), "Test blade");
assert.equal(p.priceQuery("a\u0000b\u0007c"), "a b c");
assert.equal(p.priceQuery(null), "");
assert.equal(p.priceQuery("   "), "");
assert.equal(p.priceQuery("x".repeat(60)).length, 48);
assert.equal(p.priceQuery("Ä".repeat(60)), "Ä".repeat(48));

// Figures: whole Kina with separators; none is "no data", never 0 or NaN.
assert.equal(p.kinaText(1_234_500), "1,234,500");
assert.equal(p.kinaText(0), "0", "a real 0 stays 0");
assert.equal(p.kinaText(77), "77");
for (const none of [null, undefined, NaN, Infinity, -5, "400000.0000", {}]) {
  assert.equal(p.kinaText(none), "no data");
  assert.equal(p.countText(none), "no data");
}
assert.equal(p.countText(37), "37");
assert.equal(p.countText(12_000), "12,000");
assert.deepEqual([850, 9_999, 12_500, 250_000, 1_234_500, 12_000_000, 250_000_000, 2_500_000_000].map(p.shortKina), ["850", "9,999", "12.5k", "250k", "1.23M", "12M", "250M", "2.5B"]);
assert.equal(p.shortKina(null), "");

// Ages: as the window says them, from the app's clock; none for no time.
const NOW = 1_800_000_000_000;
const MIN = 60_000;
assert.equal(p.agoText(NOW - 20_000, NOW), "just now");
assert.equal(p.agoText(NOW - 3 * MIN, NOW), "3m ago");
assert.equal(p.agoText(NOW - 59 * MIN, NOW), "59m ago");
assert.equal(p.agoText(NOW - 125 * MIN, NOW), "2h ago");
assert.equal(p.agoText(NOW - 47 * 60 * MIN, NOW), "47h ago");
assert.equal(p.agoText(NOW - 4 * 24 * 60 * MIN, NOW), "4d ago");
assert.equal(p.agoText(NOW - 3 * MIN, NOW, true), "3m");
assert.equal(p.agoText(NOW + 5 * MIN, NOW), "just now", "a time ahead of the clock isn't negative");
for (const none of [null, undefined, NaN, "x"]) assert.equal(p.agoText(none, NOW), null);
assert.deepEqual([45, 89.2, 300, 3600, 7200].map(p.spanText), ["45 s", "90 s", "5 min", "60 min", "2 h"]);
assert.equal(p.spanText(null), null);

// Stale: seen more than 15 minutes ago, or with a price and no time; no price, not stale.
assert.equal(p.isStale(1000, NOW - 14 * MIN, NOW, 900), false);
assert.equal(p.isStale(1000, NOW - 16 * MIN, NOW, 900), true);
assert.equal(p.isStale(1000, null, NOW, 900), true);
assert.equal(p.isStale(null, NOW - 99 * MIN, NOW, 900), false);
assert.equal(p.isStale(1000, NOW - 16 * MIN, NOW, null), true, "15 minutes when the answer didn't say");
assert.equal(p.isStale(1000, NOW - 10 * MIN, NOW, 300), true, "the answer's own stale-after");

// Keys: the same view, the same key, whatever was left out or empty.
assert.equal(p.priceListKey({ world: 1301, page: 1, sort: "name", q: "" }), p.priceListKey({ q: null, sort: "name", page: 1, world: 1301 }));
assert.notEqual(p.priceListKey({ world: 1301, page: 1 }), p.priceListKey({ world: 1301, page: 2 }));
assert.notEqual(p.priceListKey({ world: 1301 }), p.priceListKey({ world: 2301 }));
// The favourites' list: the items starred make the view (in any order), the plain list's not.
const favKey = (ids) => p.priceListKey({ world: 1301, page: 1, favourites: true }, ids);
assert.equal(favKey([3, 1, 2]), favKey([1, 2, 3, 2]));
assert.notEqual(favKey([1, 2]), favKey([1, 2, 3]));
assert.notEqual(favKey([1]), p.priceListKey({ world: 1301, page: 1 }, [1]));
assert.equal(p.priceListKey({ world: 1301 }, [1]), p.priceListKey({ world: 1301 }, [2]));

// A level range as typed.
assert.deepEqual(p.levelRange("", ""), { ok: true, min: null, max: null });
assert.deepEqual(p.levelRange(" 20 ", "40"), { ok: true, min: 20, max: 40 });
assert.deepEqual(p.levelRange("0", "200"), { ok: true, min: 0, max: 200 });
assert.equal(p.levelRange("40", "20").ok, false);
assert.match(p.levelRange("40", "20").why, /above/);
for (const bad of ["201", "-1", "1.5", "x", "1e2", "0012"]) assert.equal(p.levelRange(bad, "").ok, false, bad);

// Pages: first, previous, next and last; the app asks for 1,000 at most.
assert.deepEqual(p.pageMoves(1, 3), { page: 1, last: 3, first: null, prev: null, next: 2, end: 3 });
assert.deepEqual(p.pageMoves(2, 3), { page: 2, last: 3, first: 1, prev: 1, next: 3, end: 3 });
assert.deepEqual(p.pageMoves(3, 3), { page: 3, last: 3, first: 1, prev: 2, next: null, end: null });
assert.deepEqual(p.pageMoves(1, 0), { page: 1, last: 1, first: null, prev: null, next: null, end: null });
assert.equal(p.pageMoves(1, 4000).last, 1000);
assert.deepEqual(p.pageMoves(5, 2), { page: 2, last: 2, first: 1, prev: 2, next: null, end: null }, "past the end: the last page");

// Facets in the game's order, from the answer (anything new after, A-Z).
assert.deepEqual(p.gradeOrder(["Common", "Epic", "Legend", "Rare", "Special", "Unique"]), ["Common", "Rare", "Epic", "Unique", "Legend", "Special"]);
assert.deepEqual(p.gradeOrder(["Mythic", "Rare", "Aether", "Common"]), ["Common", "Rare", "Aether", "Mythic"]);
assert.deepEqual(p.gradeOrder(null), []);
assert.deepEqual(p.tierOrder(["t3", "t1", "t10", "t2"]), ["t1", "t2", "t3", "t10"]);

// Every world: sorted by a column, "no data" last both ways.
const worlds = [
  { world: 1301, name: "Testa", region: "Europe", faction: "Elyos", price: 2500, listings: 12, observed_ms: NOW - MIN },
  { world: 2301, name: "Testa", region: "Europe", faction: "Asmodian", price: null, listings: null, observed_ms: null },
  { world: 1101, name: "Testc", region: "NA East", faction: "Elyos", price: 900, listings: 40, observed_ms: NOW - 30 * MIN },
  { world: 1501, name: "Testb", region: "Asia", faction: "Elyos", price: 3100, listings: 3, observed_ms: NOW - 5 * MIN },
];
const ids = (rows) => rows.map((r) => r.world);
assert.deepEqual(ids(p.sortWorlds(worlds, "price", "asc")), [1101, 1301, 1501, 2301]);
assert.deepEqual(ids(p.sortWorlds(worlds, "price", "desc")), [1501, 1301, 1101, 2301]);
assert.deepEqual(ids(p.sortWorlds(worlds, "listings", "desc")), [1101, 1301, 1501, 2301]);
assert.deepEqual(ids(p.sortWorlds(worlds, "observed", "desc")), [1301, 1501, 1101, 2301]);
assert.deepEqual(ids(p.sortWorlds(worlds, "world", "asc")), [1301, 2301, 1501, 1101]);
assert.deepEqual(ids(p.sortWorlds(worlds, "region", "asc")), [1501, 1301, 2301, 1101]);
assert.equal(worlds[0].world, 1301, "the rows given aren't reordered");

assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111, 1002].map(p.ordinalText), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th", "1,002nd"]);

// A busy history is asked once more after 30 to 60 s, past the app's own hold.
assert.deepEqual([45, 10, 59, 120, null].map(p.historyRetryS), [46, 30, 60, 60, 46]);

// The chart's y axis: round steps, the range widened to them, never below 0.
const yt = p.niceTicks(3_332, 7_000, 4);
assert.ok(yt.min <= 3_332 && yt.max >= 7_000);
assert.equal(yt.step, 1_000);
assert.deepEqual(yt.ticks, [3_000, 4_000, 5_000, 6_000, 7_000]);
const flat = p.niceTicks(5_000, 5_000, 4);
assert.ok(flat.min < 5_000 && flat.max > 5_000 && flat.step > 0);
const tiny = p.niceTicks(1, 3, 4);
assert.ok(tiny.step >= 1 && tiny.min >= 0);
assert.ok(p.niceTicks(null, null, 4).step > 0, "nothing to show still makes an axis");
const s = p.scaleLinear(0, 10, 100, 0);
assert.equal(s(0), 100);
assert.equal(s(10), 0);
assert.equal(p.scaleLinear(5, 5, 0, 10)(5), 5);

// The time axis: marks inside the span, in order, on local hour or day boundaries.
const H = 3_600_000;
const day = p.timeTicks(NOW - 24 * H, NOW, 6);
assert.ok(day.length >= 3 && day.length <= 9, String(day.length));
for (const [i, m] of day.entries()) {
  assert.ok(m.at >= NOW - 24 * H && m.at <= NOW);
  assert.equal(new Date(m.at).getMinutes(), 0);
  assert.ok(typeof m.label === "string" && m.label.length > 0);
  if (i) assert.ok(m.at > day[i - 1].at);
}
const week = p.timeTicks(NOW - 7 * 24 * H, NOW, 8);
assert.ok(week.length >= 4 && week.length <= 9, String(week.length));
for (const m of week) assert.equal(new Date(m.at).getHours(), 0);
const month = p.timeTicks(NOW - 30 * 24 * H, NOW, 7);
assert.ok(month.length >= 3 && month.length <= 9, String(month.length));
assert.deepEqual(p.timeTicks(NOW, NOW, 6), []);

// The hourly rows as runs: a missing hour, or one with no average, is a gap.
const start = Math.floor(NOW / H) * H;
const hour = (i, average, lowest, highest) => ({ start_ms: start + i * H, average, lowest, highest, samples: 60 });
const runs = p.hourRuns([hour(0, 100, 90, 110), hour(1, 105, 100, 120), hour(3, 99, null, null), hour(4, null, null, null), hour(5, 101, 95, 99)]);
assert.deepEqual(runs.map((r) => r.length), [2, 1, 1]);
assert.equal(runs[0][0].at, start + H / 2, "drawn at the middle of its hour");
assert.deepEqual([runs[1][0].lowest, runs[1][0].highest], [99, 99], "no lowest or highest: the average");
assert.deepEqual([runs[2][0].lowest, runs[2][0].highest], [95, 101], "the band always holds the average");
assert.deepEqual(p.hourRuns([hour(1, 5), hour(0, 4)]).map((r) => r.map((h) => h.average)), [[4, 5]], "in time order");
assert.deepEqual(p.hourRuns(null), []);

// The asks seen, as steps: a sighting with no ask ends a run.
const pt = (i, price, listings) => ({ at_ms: start + i * MIN, price, listings });
const steps = p.stepRuns([pt(0, 10, 3), pt(5, 12, 2), pt(9, null, null), pt(12, 11, null)]);
assert.deepEqual(steps.map((r) => r.map((x) => [x.price, x.until - x.at])), [[[10, 5 * MIN], [12, 4 * MIN]], [[11, 0]]]);
assert.equal(steps[1][0].listings, null);
assert.deepEqual(p.stepRuns([]), []);
// Listings in an hour: the last seen in it.
assert.equal(p.listingsIn([pt(0, 10, 3), pt(5, 12, 2), pt(70, 12, 9)], start, start + H), 2);
assert.equal(p.listingsIn([pt(0, 10, null)], start, start + H), null);
assert.equal(p.nearestAt([{ at: 0 }, { at: 10 }, { at: 30 }], 18).at, 10);
assert.equal(p.nearestAt([], 5), null);

// Zoomed in, the time axis goes down to minutes: on 5, 10, 15 or 30 minute marks.
const hours2 = p.timeTicks(start + 7 * MIN, start + 2 * H + 7 * MIN, 5);
assert.ok(hours2.length >= 3 && hours2.length <= 6, String(hours2.length));
for (const m of hours2) {
  assert.ok(m.at >= start + 7 * MIN && m.at <= start + 2 * H + 7 * MIN);
  assert.equal(new Date(m.at).getMinutes() % 30, 0);
}
const minutes = p.timeTicks(start + 3 * MIN, start + 23 * MIN, 4);
assert.deepEqual(minutes.map((m) => (m.at - start) / MIN), [5, 10, 15, 20]);

console.log("ok market prices: links, figures, ages, stale, pages, sorts, the chart's scales and runs");

// ---------------------------------------------------------------- the chart's zoom

const whole = { from: start, to: start + 7 * 24 * H };
const width = (v) => v.to - v.from;
// The limits: none is the whole; never narrower than 15 minutes, never wider than the whole;
// moved back inside the period, never stretched.
assert.deepEqual(p.zoomClamp(null, whole), whole);
assert.deepEqual(p.zoomClamp({ from: 5, to: 5 }, whole), whole);
assert.equal(width(p.zoomClamp({ from: start + H, to: start + H + MIN }, whole)), p.ZOOM_LEAST_MS);
assert.equal(p.ZOOM_LEAST_MS, 15 * MIN);
assert.deepEqual(p.zoomClamp({ from: start - 10 * H, to: start + 30 * 24 * H }, whole), whole);
assert.deepEqual(p.zoomClamp({ from: start - 2 * H, to: start + 2 * H }, whole), { from: start, to: start + 4 * H });
assert.deepEqual(p.zoomClamp({ from: whole.to - H, to: whole.to + H }, whole), { from: whole.to - 2 * H, to: whole.to });
const short = { from: start, to: start + 10 * MIN };
assert.deepEqual(p.zoomClamp({ from: start, to: start + MIN }, short), short, "a period shorter than 15 minutes: shown whole");
assert.equal(p.zoomedIn(whole, whole), false);
assert.equal(p.zoomedIn({ from: start + H, to: whole.to }, whole), true);
assert.equal(p.zoomedIn(null, whole), false);

// About the pointer: the time under it stays where it was.
const at = start + 2 * 24 * H;
const frac = (v, t) => (t - v.from) / width(v);
const zin = p.zoomAt(whole, whole, 0.5, at);
assert.equal(width(zin), width(whole) / 2);
assert.ok(Math.abs(frac(zin, at) - frac(whole, at)) < 1e-9, "the time under the pointer stays put");
const zin2 = p.zoomAt(zin, whole, 0.5, at);
assert.ok(Math.abs(frac(zin2, at) - frac(zin, at)) < 1e-9);
const out = p.zoomAt(zin2, whole, 2, at);
assert.ok(Math.abs(out.from - zin.from) < 1 && Math.abs(out.to - zin.to) < 1, "in and out again: back where it was");
// At the limits: so far in, no further; out past the whole, the whole; out near an end, kept inside.
let deep = whole;
for (let i = 0; i < 60; i++) deep = p.zoomAt(deep, whole, 0.5, at);
assert.equal(width(deep), p.ZOOM_LEAST_MS);
assert.ok(deep.from <= at && deep.to >= at);
assert.deepEqual(p.zoomAt(zin, whole, 8, at), whole);
const nearEnd = p.zoomAt({ from: whole.to - 2 * H, to: whole.to }, whole, 3, whole.to - MIN);
assert.equal(nearEnd.to, whole.to);
assert.equal(width(nearEnd), 6 * H);
// A pointer outside the view (the axis's labels) zooms about the view's edge; none, its middle.
assert.equal(p.zoomAt(zin, whole, 0.5, whole.from - H).from, zin.from);
const mid = p.zoomAt(zin, whole, 0.5, undefined);
assert.equal((mid.from + mid.to) / 2, (zin.from + zin.to) / 2);

// A drag along: the same width, clamped to the period at either end.
const v4 = { from: start + 24 * H, to: start + 28 * H };
assert.deepEqual(p.panBy(v4, whole, 2 * H), { from: start + 26 * H, to: start + 30 * H });
assert.deepEqual(p.panBy(v4, whole, -100 * H), { from: start, to: start + 4 * H });
assert.deepEqual(p.panBy(v4, whole, 1000 * H), { from: whole.to - 4 * H, to: whole.to });
assert.deepEqual(p.panBy(v4, whole, NaN), v4);

// The wheel: away from you zooms in, towards you out; a notch about a fifth; one in and one
// out cancel; a line's or a page's turn counted as pixels; a fling held to a most.
assert.ok(p.wheelZoom(-100, 0) < 1 && p.wheelZoom(-100, 0) > 0.75);
assert.ok(p.wheelZoom(100, 0) > 1 && p.wheelZoom(100, 0) < 1.3);
assert.ok(Math.abs(p.wheelZoom(100, 0) * p.wheelZoom(-100, 0) - 1) < 1e-12);
assert.equal(p.wheelZoom(3, 1), p.wheelZoom(99, 0));
assert.equal(p.wheelZoom(5000, 0), p.wheelZoom(300, 0));
assert.equal(p.wheelZoom(NaN, 0), 1);
assert.deepEqual([40 * MIN, 12 * H, 90 * MIN, 5.5 * H, 60 * H, 7 * 24 * H].map(p.zoomSpanText), ["40 min", "12 h", "1.5 h", "5.5 h", "2.5 days", "7 days"]);

// What's in a view that has gaps: hours (by their hour) and asks (seen till the next look),
// any part in it; the price range of those only; none in a view wholly in a gap.
const hr = (i, lowest, highest) => ({ hour: true, at: start + i * H + H / 2, start: start + i * H, end: start + (i + 1) * H, lowest, highest, average: (lowest + highest) / 2 });
const ask = (m, price, until) => ({ at: start + m * MIN, until: start + (until ?? m) * MIN, price });
const marks = [hr(0, 100, 120), hr(1, 90, 110), hr(5, 300, 320), ask(400, 50, 430), ask(430, 70, 431), ask(500, 60)];
const pick = (from, to) => p.marksIn(marks, from, to).map((m) => marks.indexOf(m));
assert.deepEqual(pick(start + 30 * MIN, start + 90 * MIN), [0, 1]);
assert.deepEqual(pick(start + 2 * H + 1, start + 5 * H - 1), [], "wholly in the gap");
assert.equal(p.priceSpan(p.marksIn(marks, start + 2 * H + 1, start + 5 * H - 1)), null);
assert.deepEqual(p.priceSpan(p.marksIn(marks, start + 30 * MIN, start + 90 * MIN)), { lo: 90, hi: 120 });
assert.deepEqual(pick(start + 420 * MIN, start + 425 * MIN), [3], "an ask held into the view is in it");
assert.deepEqual(p.priceSpan(p.marksIn(marks, start + 420 * MIN, start + 600 * MIN)), { lo: 50, hi: 70 });
assert.deepEqual(pick(start + 499 * MIN, start + 501 * MIN), [5], "the latest ask, held no time");
// The one at a time: the one covering it, else the nearest within the slack, else none (a gap).
assert.equal(p.markAt(marks, start + 70 * MIN, 0), 1);
assert.equal(p.markAt(marks, start + 415 * MIN, 0), 3);
assert.equal(p.markAt(marks, start + 3 * H, MIN), -1);
assert.equal(p.markAt(marks, start + 2 * H + MIN / 2, MIN), 1, "just past an hour's end, within the slack");
assert.equal(p.markAt(marks, start + 502 * MIN, 5 * MIN), 5);
assert.equal(p.markAt([], start, H), -1);

// Too thick to draw one by one: closer than the least pixels apart on average.
const dense = Array.from({ length: 100 }, (_, i) => ask(i, 10 + (i % 2) * 5, i + 1));
assert.equal(p.tooThick(dense, start, start + 100 * MIN, 200, 3), true);
assert.equal(p.tooThick(dense, start, start + 100 * MIN, 400, 3), false);
assert.equal(p.tooThick(dense, start, start + 10 * MIN, 200, 3), false, "zoomed in: each drawn");
// Folded: each slice's lowest and highest, and the prices' average over the time each held.
const fold = p.foldRun(dense, start, start + 100 * MIN, 10);
assert.equal(fold.length, 1);
assert.equal(fold[0].length, 10);
assert.deepEqual([fold[0][0].lowest, fold[0][0].highest, fold[0][0].average], [10, 15, 12.5]);
assert.equal(fold[0][0].at, start + 5 * MIN);
const held = p.foldRun([ask(0, 10, 9), ask(9, 20, 10)], start, start + 10 * MIN, 1);
assert.equal(held[0][0].average, 11, "held 9 minutes at 10, 1 at 20");
// A gap stays a gap: the slices it covers are left out, and the fold is two runs.
const gappy = [...dense.slice(0, 30), ...dense.slice(70)];
gappy[29] = ask(29, 10, 29);
assert.deepEqual(p.foldRun(gappy, start, start + 100 * MIN, 10).map((r) => r.length), [3, 3]);
// Hours fold the same way; a view's edge cuts an hour (only its part in the view counts).
const hfold = p.foldRun([hr(0, 100, 120), hr(1, 90, 110)], start + 30 * MIN, start + 90 * MIN, 2);
assert.deepEqual(hfold[0].map((s) => [s.lowest, s.highest, s.average]), [[100, 120, 110], [90, 110, 100]]);
assert.deepEqual(p.foldRun(dense, start, start, 10), []);
// Drawn: the marks in view and one either side (cut by the chart at its edges).
assert.deepEqual(p.runNear(dense, start + 50 * MIN + 1, start + 52 * MIN).map((m) => (m.at - start) / MIN), [49, 50, 51, 52, 53]);
assert.deepEqual(p.runNear(dense, start + 200 * MIN, start + 300 * MIN), []);
assert.deepEqual(p.runNear(dense, start - 10 * MIN, start + MIN / 2).map((m) => (m.at - start) / MIN), [0, 1]);

console.log("ok market chart zoom: limits, about the pointer, pans, the wheel, what's in a view, folding");

// The chart's read-out (ui/market.css): an hour on a 12-hour clock ("Mon, 14 Dec 10:30 pm–11:30 pm",
// about 13.5em) was cut short in the 560 and 420 windows. Measured headless in en-AU, en-US and
// en-GB from 410 to 760 wide: four places in a row only from 42em, "when" given the most room;
// under 29em "when" has a row of its own; each layout's least height fits its tallest reading,
// so nothing under the chart moves when the pointer starts or stops reading.
{
  const css = readFileSync(new URL("../ui/market.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const rule = (sel, within) => {
    const at = within.search(new RegExp(`(^|\\n)\\s*html\\.in-shell ${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{`));
    assert.ok(at >= 0, `${sel}: its rule`);
    return within.slice(at, within.indexOf("}", at) + 1);
  };
  const query = (q) => {
    const at = css.indexOf(`@container (${q}) {`);
    assert.ok(at >= 0, `@container (${q})`);
    return css.slice(at, css.indexOf("\n}", at) + 2);
  };
  const em = (text, prop) => Number((text.match(new RegExp(`${prop}: ([0-9.]+)em`)) || [])[1]);
  assert.equal(em(rule(".mk-read", css), "min-height"), 5.3, "two by two: fits a reading (73.3 px at 14 px), not only the hints");
  const four = query("min-width: 42em");
  assert.match(rule(".mk-read", four), /grid-template-columns: minmax\(0, 1\.9fr\) minmax\(0, 1fr\) minmax\(0, 1\.6fr\) minmax\(0, 0\.7fr\)/);
  assert.equal(em(rule(".mk-read", four), "min-height"), 2.6);
  assert.ok(!css.includes("@container (min-width: 34em)"), "no four in a row at 34em: an hour's 'when' was cut there");
  const narrow = query("max-width: 29em");
  assert.match(rule(".r-when", narrow), /grid-column: 1 \/ -1/);
  assert.equal(em(rule(".mk-read", narrow), "min-height"), 8);
}
console.log("ok market chart read-out: room for an hour on a 12-hour clock, a steady height");

// ---------------------------------------------------------------- the World Market, the drops, the Kina chests

{
  const w = new Function(`${src}\nreturn { A2T_WORLD_MARKET, A2T_MARKET_DEALS, A2T_KINA, divRound, boardEstimate, boardBasis, placeInPool, boardFigures, boardView, boardFacets, BOARD_PER_PAGE, rateText, dropPctText, dropsShown, dealPriceText, dropsPeriodParts, kinaPricing, hundredthsText, pctText, signedKinaText, columnKinaText, columnPctText, staleAfterWords };`)();
  // A2-Tracker's own pages for the three tabs (pages the app opens: market.rs site_page).
  assert.equal(w.A2T_WORLD_MARKET, "https://a2-tracker.com/world-market");
  assert.equal(w.A2T_MARKET_DEALS, "https://a2-tracker.com/market-deals");
  assert.equal(w.A2T_KINA, "https://a2-tracker.com/kina-pricing");
  // No fee is written in the page: each comes from the board's answer.
  const code = src.slice(src.indexOf("the World Market, the drops"), src.indexOf("// The Kina chests compared")).split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/salesTaxPct|registrationPct|WORLD_MARKET_COSTS|0\.2|220_?000|\b22\b|\b20\b/.test(code), "no fee in the code");
  // Rounding half away from zero.
  assert.deepEqual([[5n, 2n], [-5n, 2n], [4n, 3n], [-4n, 3n], [7n, 7n], [0n, 9n]].map(([a, b]) => w.divRound(a, b)), [3n, -3n, 1n, -1n, 1n, 0n]);

  // The two formulas, with made-up terms (rates as the app sends them: millionths, as given).
  const T = { open: false, fee_rate: { ppm: 250_000, given: "0.25" }, server_fee_rate: { ppm: 100_000, given: "0.10" } };
  // out: 1,000 × (1 − 0.25) − 700 = 50, 50 ÷ 700 = 7.14%: 7.1.
  assert.deepEqual(w.boardEstimate("out", 700, 1000, T), { profit: 50, pct: 7.1 });
  // in: 1,000 × (1 − 0.10) − 700 = 200, 200 ÷ 700 = 28.57%: 28.6.
  assert.deepEqual(w.boardEstimate("in", 1000, 700, T), { profit: 200, pct: 28.6 });
  // A loss; rounding half away from zero at the end only: 3 × 0.75 − 2 = 0.25 → 0 (12.5%);
  // 2 × 0.75 − 2 = −0.5 → −1 (−25.0%); 25 × 0.75 − 20 = −1.25 → −1 (−6.25%: −6.3);
  // 1 × 0.9 − 0 → 1, no percentage for a buy at 0.
  assert.deepEqual(w.boardEstimate("out", 1200, 1000, T), { profit: -450, pct: -37.5 });
  assert.deepEqual(w.boardEstimate("out", 2, 3, T), { profit: 0, pct: 12.5 });
  assert.deepEqual(w.boardEstimate("out", 2, 2, T), { profit: -1, pct: -25 });
  assert.deepEqual(w.boardEstimate("out", 20, 25, T), { profit: -1, pct: -6.3 });
  assert.deepEqual(w.boardEstimate("in", 1, 0, T), { profit: 1, pct: null });
  // A rate read exactly: 0.333333 of 3 is 0.999999, so 3 × (1 − 0.333333) − 1 = 1.000001 → 1.
  assert.equal(w.boardEstimate("out", 1, 3, { fee_rate: { ppm: 333_333, given: "0.333333" } }).profit, 1);
  // No overflow: the largest whole a page holds, exactly.
  const big = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(w.boardEstimate("out", big, big, { fee_rate: { ppm: 0, given: "0" } }), { profit: 0, pct: 0 });
  assert.equal(w.boardEstimate("in", big, 0, { server_fee_rate: { ppm: 0, given: "0" } }).profit, big);
  // A side missing (an ask, a rate, the terms), or a way not known: no data, never 0.
  for (const [dir, y, b, t] of [["out", null, 1000, T], ["out", 700, null, T], ["out", 700, 1000, { fee_rate: null }], ["in", 700, 1000, { fee_rate: T.fee_rate }], ["out", 700, 1000, null], ["sideways", 700, 1000, T], ["out", -1, 1000, T], ["out", 1.5, 1000, T]]) {
    assert.deepEqual(w.boardEstimate(dir, y, b, t), { profit: null, pct: null }, `${dir} ${y} ${b}`);
  }
  assert.equal(w.rateText(T.fee_rate), "0.25 (25%)");
  assert.equal(w.rateText(null), "not given");

  // The basis: the pool's median while the World Market isn't open, its own ask once it is;
  // picked, as picked.
  assert.deepEqual([w.boardBasis(T, "auto"), w.boardBasis({ open: true }, "auto"), w.boardBasis(null, "auto"), w.boardBasis({ open: true }, "median"), w.boardBasis(T, "world")], ["median", "world", "median", "median", "world"]);

  // Your ask's place in the pool, from its lowest, median and highest.
  const g = { min: 100, median: 200, max: 300 };
  assert.deepEqual([50, 100, 150, 200, 250, 300, 400].map((p) => w.placeInPool(p, g)), [0, 0, 1, 2, 3, 4, 4]);
  assert.deepEqual([w.placeInPool(null, g), w.placeInPool(150, null), w.placeInPool(150, { min: 100 })], [null, null, null]);

  // A row's figures (made up): the basis switches with the World Market open.
  const ask = (price) => (price == null ? null : { price, listings: 2, observed_ms: 1 });
  const pool = (min, median, max, servers) => ({ min, min_server: "1302", median, max, max_server: "1303", servers, listings: 9 });
  const brow = (item, name, yours, wm, group, more) => ({ item, name, grade: "Rare", category: "Equip", market_kind: null, currency: null, yours: ask(yours), world: ask(wm), group, region: pool(90, 210, 400, 20), global: pool(80, 220, 500, 40), link: `https://a2-tracker.com/item/${item}`, app_name: null, grade_class: "Rare", ...more });
  const r1 = brow(100000001, "Made-up blade", 700, 900, pool(600, 1000, 1400, 5));
  let f = w.boardFigures(r1, T, { direction: "out", basis: "auto" });
  assert.deepEqual([f.basis, f.basisPrice, f.profit, f.pct, f.cheaper, f.cheaperBy, f.cheapest, f.place, f.placeText, f.region, f.global, f.servers], ["median", 1000, 50, 7.1, "your world", -200, 600, 1, "below median", 210, 220, 5]);
  f = w.boardFigures(r1, { ...T, open: true }, { direction: "out", basis: "auto" });
  assert.deepEqual([f.basis, f.basisPrice, f.profit], ["world", 900, -25]);
  f = w.boardFigures(r1, { ...T, open: true }, { direction: "out", basis: "median" });
  assert.deepEqual([f.basis, f.profit], ["median", 50], "the switch back to the median");
  f = w.boardFigures(r1, T, { direction: "in", basis: "median" });
  assert.deepEqual([f.profit, f.pct], [-370, -37]);
  // No World Market ask: no data for the World Market's basis, and nowhere cheaper.
  f = w.boardFigures(brow(3, "x", 700, null, null), { ...T, open: true }, { direction: "out", basis: "auto" });
  assert.deepEqual([f.wm, f.profit, f.pct, f.cheaper, f.median, f.place, f.servers], [null, null, null, null, null, null, null]);
  // A Kina chest: no estimate in Kina.
  f = w.boardFigures(brow(516130001, "chest", 1700, 1600, pool(1500, 1650, 1800, 4), { market_kind: "kina-chests" }), T, { direction: "out", basis: "auto" });
  assert.deepEqual([f.chest, f.profit, f.pct, f.yours], [true, null, null, 1700]);
  // Stale asks (by the answer's stale time, as isStale): flagged, never left out or changed;
  // an estimate resting on one (your ask always; the World Market's when it's the basis) too.
  const T0 = 1_800_000_000_000;
  const MIN = 60_000;
  const seenAt = (price, ms) => ({ price, listings: 2, observed_ms: ms });
  const st = (yours, wm, o) => w.boardFigures({ ...brow(7, "s", null, null, pool(600, 1000, 1400, 5)), yours, world: wm }, T, { direction: "out", basis: "auto", now: T0, staleAfterS: 900, ...o });
  const flags = (x) => [x.yoursStale, x.wmStale, x.estStale, x.profit];
  assert.deepEqual(flags(st(seenAt(700, T0 - 16 * MIN), seenAt(900, T0 - MIN))), [true, false, true, 50], "your ask stale: the estimate rests on it");
  assert.deepEqual(flags(st(seenAt(700, T0 - MIN), seenAt(900, T0 - 16 * MIN))), [false, true, false, 50], "the World Market's stale, the estimate by the median: not from it");
  assert.deepEqual(flags(st(seenAt(700, T0 - MIN), seenAt(900, T0 - 16 * MIN), { basis: "world" })), [false, true, true, -25], "by the World Market's ask: from it");
  assert.deepEqual(flags(st(seenAt(700, null), null)), [true, false, true, 50], "not known when seen: stale");
  assert.deepEqual(flags(st(seenAt(700, T0 - 14 * MIN), seenAt(900, T0))), [false, false, false, 50], "fresh");
  assert.deepEqual(flags(st(seenAt(700, T0 - 10 * MIN), null, { staleAfterS: 300 })), [true, false, true, 50], "the answer's own stale time");
  assert.deepEqual(flags(st(seenAt(700, T0 - 16 * MIN), null, { basis: "world" })), [true, false, false, null], "no estimate: nothing to mark");
  assert.deepEqual(flags(st(seenAt(700, T0 - 16 * MIN), null, { now: undefined })), [false, false, false, 50], "no time given: nothing stale");
  assert.deepEqual([st(seenAt(700, T0 - 16 * MIN), seenAt(900, T0 - 16 * MIN)).yoursSeen, st(seenAt(700, null), null).wmSeen], [T0 - 16 * MIN, null]);

  // The board's view: everything in the page; sorted over all rows, then paged, 50 a page.
  assert.equal(w.BOARD_PER_PAGE, 50);
  const rows = [];
  for (let i = 0; i < 120; i++) rows.push(brow(200000000 + i, `Item ${String(i).padStart(3, "0")}`, 100 + i, null, pool(50, 200, 400, (i % 5) + 1), { category: i % 2 ? "Equip" : "Usable", grade: i % 3 ? "Rare" : "Legend" }));
  const V = (o) => w.boardView(rows, T, { direction: "out", basis: "auto", least: 0, sort: "profit", dir: "desc", page: 1, ...o });
  let v = V({});
  assert.deepEqual([v.total, v.matched, v.pages, v.page, v.rows.length], [120, 120, 3, 1, 50]);
  // profit: 200 × 0.75 − (100 + i) = 50 − i: the highest is item 0, over every row, not a page.
  assert.deepEqual(v.rows.slice(0, 3).map((x) => x.r.item), [200000000, 200000001, 200000002]);
  assert.equal(V({ dir: "asc" }).rows[0].r.item, 200000119);
  v = V({ page: 3 });
  assert.deepEqual([v.page, v.rows.length, v.rows[19].r.item], [3, 20, 200000119]);
  assert.equal(V({ page: 99 }).page, 3, "a page past the last: the last");
  assert.equal(V({ page: 0 }).page, 1);
  // No data last in both directions; ties by name, then item ID.
  const nulls = [brow(5, "b", 100, null, pool(50, 200, 400, 3)), brow(4, "none", null, null, pool(50, 200, 400, 3)), brow(3, "a", 100, null, pool(50, 200, 400, 3)), brow(2, "a", 100, null, pool(50, 200, 400, 3)), brow(1, "c", 90, null, pool(50, 200, 400, 3))];
  const order = (dir, sort) => w.boardView(nulls, T, { direction: "out", least: 0, sort: sort || "profit", dir }).rows.map((x) => x.r.item);
  assert.deepEqual(order("desc"), [1, 2, 3, 5, 4]);
  assert.deepEqual(order("asc"), [2, 3, 5, 1, 4]);
  assert.deepEqual(order("asc", "yours"), [1, 2, 3, 5, 4]);
  assert.deepEqual(order("desc", "yours"), [2, 3, 5, 1, 4]);
  assert.deepEqual(order("asc", "name"), [2, 3, 5, 1, 4]);
  assert.deepEqual(order("asc", "nope").length, 5, "an order not known: by profit");
  // Each filter.
  assert.equal(V({ least: 3 }).matched, 72, "an ask on at least 3 of the pool's worlds");
  assert.equal(w.boardView([brow(1, "x", 1, null, null)], T, { least: 1 }).matched, 0, "no pool: none to count");
  assert.equal(w.boardView([brow(1, "x", 1, null, null)], T, { least: 0 }).matched, 1);
  assert.equal(V({ category: "Equip" }).matched, 60);
  assert.equal(V({ grade: "Legend" }).matched, 40);
  assert.equal(V({ category: "Equip", grade: "Legend" }).matched, 20);
  assert.deepEqual(V({ q: "item 01" }).rows.map((x) => x.r.item).sort(), Array.from({ length: 10 }, (_, i) => 200000010 + i));
  assert.deepEqual(V({ q: " 200000007 " }).rows.map((x) => x.r.item), [200000007], "an item's ID");
  assert.equal(V({ minProfit: 45 }).matched, 6, "50 − i ≥ 45: i 0 to 5");
  assert.equal(V({ minProfit: -1000 }).matched, 120);
  assert.equal(w.boardView([brow(1, "x", null, null, pool(1, 2, 3, 3))], T, { minProfit: -1000 }).matched, 0, "no estimate: left out once a least profit is set");
  assert.equal(w.boardView([brow(1, "x", null, null, pool(1, 2, 3, 3)), brow(2, "y", 5, null, pool(1, 2, 3, 3))], T, { mine: true }).matched, 1, "only items listed on my world");
  assert.deepEqual(w.boardFacets(rows), { categories: ["Equip", "Usable"], grades: ["Rare", "Legend"] });
  // Stale asks (these rows' were all seen at 1 ms: stale at T0) change no row's place or count.
  for (const o of [{}, { dir: "asc" }, { sort: "yours" }, { sort: "yours", dir: "desc" }, { minProfit: 45 }, { least: 3 }, { page: 3 }]) {
    const stale = V({ ...o, now: T0, staleAfterS: 900 });
    const fresh = V(o);
    assert.ok(stale.rows.every((x) => x.f.yoursStale && x.f.estStale) && fresh.rows.every((x) => !x.f.yoursStale), JSON.stringify(o));
    assert.deepEqual([stale.matched, stale.pages, stale.rows.map((x) => [x.r.item, x.f.profit])], [fresh.matched, fresh.pages, fresh.rows.map((x) => [x.r.item, x.f.profit])], JSON.stringify(o));
  }

  // The drops: a drop's size from its basis points, exactly; newest first, each once.
  assert.deepEqual([2053, 1500, 9969, 5, 0, null, -1, 1.5].map(w.dropPctText), ["20.53%", "15.00%", "99.69%", "0.05%", "0.00%", "no data", "no data", "no data"]);
  const deal = (id, sent, more) => ({ id, item: 1, sent_ms: sent, market_kind: "items", currency: "Kinah", ...more });
  assert.deepEqual(w.dropsShown([deal("a", 10), deal("b", 30), deal("a", 99), deal("c", null), deal("d", 20)]).map((d) => d.id), ["b", "d", "a", "c"]);
  assert.equal(w.dropsShown(Array.from({ length: 130 }, (_, i) => deal(`x${i}`, i))).length, 100);
  // A chest's figure is never Kinah; an item's in the currency given.
  assert.equal(w.dealPriceText(1234, deal("i", 1)), "1,234 Kinah");
  assert.equal(w.dealPriceText(1234, deal("k", 1, { market_kind: "kina-chests", currency: null })), "1,234");
  assert.equal(w.dealPriceText(1234, deal("k", 1, { market_kind: "kina-chests", currency: "Kinah" })), "1,234");
  assert.equal(w.dealPriceText(null, deal("i", 1)), "no data");
  // The feed's period, as given (nothing worked out again).
  const parts = w.dropsPeriodParts({ minimum_drop: "15", period: { days: "7", since_ms: 1000, until_ms: 2000, recorded_drops: 312, limit: 100, truncated: true, listed_since_ms: 500 } }, (ms) => `t${ms}`);
  assert.deepEqual(parts, ["drops of at least 15% (the feed's own threshold)", "the last 7 days, since t1000, until t2000", "312 recorded", "the newest 100 sent (cut short of those recorded)", "listings tracked since t500"]);
  assert.deepEqual(w.dropsPeriodParts({ minimum_drop: null, period: null }, String), []);
  assert.deepEqual(w.dropsPeriodParts({ period: { days: "1", truncated: false } }, String), ["the last 1 day", "all of those recorded"]);

  // The Kina chests (made-up asks): per million Kina, exactly, the cheapest, the others' difference.
  const now = 1_800_000_000_000;
  const CH = [{ item: 516130001, kinah: 10_000_000 }, { item: 516140001, kinah: 2_000_000 }, { item: 516150001, kinah: 400_000 }];
  const row = (item, price, ago, extra) => ({ item, name: `made-up chest ${item}`, price, listings: 4, observed_ms: ago == null ? null : now - ago * 1000, market_kind: "kina-chests", currency: null, ...extra });
  let k = w.kinaPricing([row(516130001, 1710, 60), row(516140001, 350, 60), row(516150001, 70, 60)], CH, now, 900);
  assert.deepEqual(k.chests.map((c) => [c.item, c.state, c.perMillionX100, c.cheapest, c.overPct]), [
    [516130001, "ok", 17100, true, 0],
    [516140001, "ok", 17500, false, 2.3],
    [516150001, "ok", 17500, false, 2.3],
  ]);
  assert.deepEqual([k.compared, k.mixed, k.currency], [3, false, null]);
  assert.equal(w.hundredthsText(k.chests[0].perMillionX100), "171.00");
  // A tie: each is the cheapest; the other's difference from it.
  k = w.kinaPricing([row(516130001, 1800, 60), row(516140001, 350, 60), row(516150001, 70, 60)], CH, now, 900);
  assert.deepEqual(k.chests.map((c) => [c.cheapest, c.overPct]), [[false, 2.9], [true, 0], [true, 0]]);
  // Stale (seen over 15 minutes ago, or not known when): shown, left out; no ask: no data, left out.
  k = w.kinaPricing([row(516130001, 1, 901), row(516140001, 350, 60), row(516150001, null, null)], CH, now, 900);
  assert.deepEqual(k.chests.map((c) => [c.state, c.perMillionX100, c.cheapest, c.overPct]), [["stale", 10, false, null], ["ok", 17500, true, 0], ["none", null, false, null]]);
  assert.equal(k.compared, 1);
  assert.equal(w.kinaPricing([row(516130001, 1, null)], CH, now, 900).chests[0].state, "stale", "not known when seen");
  // A chest the list left out: still shown, no data; the order is the chests'.
  k = w.kinaPricing([row(516150001, 70, 60)], CH, now, 900);
  assert.deepEqual(k.chests.map((c) => [c.item, c.state]), [[516130001, "none"], [516140001, "none"], [516150001, "ok"]]);
  // Rounding half up to a hundredth, only at the end: 1 and 2 for 3,000,000 Kina are 0.33 and 0.67.
  k = w.kinaPricing([row(1, 1, 60), row(2, 2, 60)], [{ item: 1, kinah: 3_000_000 }, { item: 2, kinah: 3_000_000 }], now, 900);
  assert.deepEqual(k.chests.map((c) => c.perMillionX100), [33, 67]);
  assert.deepEqual(k.chests.map((c) => c.overPct), [0, 100]);
  // Another currency or market among them: none named cheapest; one currency named: said.
  k = w.kinaPricing([row(516130001, 1710, 60, { currency: "Made-up A" }), row(516140001, 350, 60, { currency: "Made-up B" })], CH, now, 900);
  assert.deepEqual([k.mixed, k.compared, k.chests.some((c) => c.cheapest)], [true, 0, false]);
  k = w.kinaPricing([row(516130001, 1710, 60, { currency: "Made-up A" }), row(516140001, 350, 60, { currency: "Made-up A" })], CH, now, 900);
  assert.deepEqual([k.mixed, k.currency], [false, "Made-up A"]);
  // The chests from the rows' own chest_kinah when none are given; a pool per million when given.
  k = w.kinaPricing([row(516140001, 350, 60, { chest_kinah: 2_000_000, pool: { median: 300, min: 250, servers: 6 } })], null, now, 900);
  assert.deepEqual(k.chests.map((c) => [c.item, c.kinah, c.pool]), [[516140001, 2_000_000, { cheapestX100: 12500, medianX100: 15000, servers: 6 }]]);
  assert.equal(w.kinaPricing([row(516140001, 350, 60)], CH, now, 900).chests[1].pool, null, "no pool given: none");

  // As the tabs say them.
  assert.deepEqual([17100, 5, 123456789, null, -1].map(w.hundredthsText), ["171.00", "0.05", "1,234,567.89", "no data", "no data"]);
  assert.deepEqual([2.3, -16.7, 0, null, NaN].map(w.pctText), ["+2.3%", "−16.7%", "0.0%", "no data", "no data"]);
  assert.deepEqual([-64, 1234, 0, null].map(w.signedKinaText), ["−64", "+1,234", "0", "no data"]);

  // The board's narrow columns: whole below a million, then three figures with M or B (never
  // rounded up past its letter: 999,999,999 is "1B"); with a sign for an estimate.
  assert.deepEqual([0, 999, 999_999, 999_999.4, 999_999.6, 1_000_000, 1_234_567, 12_345_678, 99_950_000, 123_456_789, 999_499_999, 999_999_999, 1_500_000_000, 12_345_678_901, null, -5, NaN].map((n) => w.columnKinaText(n)), ["0", "999", "999,999", "999,999", "1M", "1M", "1.23M", "12.3M", "100M", "123M", "999M", "1B", "1.5B", "12.3B", "no data", "no data", "no data"]);
  assert.deepEqual([0, 650, -999_999, 1_000_000, -1_845_678, 4_574_322, -626_543_210, null].map((n) => w.columnKinaText(n, true)), ["0", "+650", "−999,999", "+1M", "−1.85M", "+4.57M", "−627M", "no data"]);
  assert.deepEqual([14.6, -86, 999.9, 999.96, 1400, -9_999.4, 9_999.6, 12_345, 1_234_567, null].map(w.columnPctText), ["+14.6%", "−86.0%", "+999.9%", "+1000%", "+1400%", "−9999%", "+10k%", "+12k%", "+1.2M%", "no data"]);
  for (const n of [0, 999_999, 1e6, 99_950_000, 999_999_999, 12_345_678_901, -999_999, -626_543_210]) assert.ok(w.columnKinaText(n, true).length <= 8, n);
  for (const n of [999.9, -999.9, 1400, -9999.4, 12_345, 99_999, 1_234_567]) assert.ok(w.columnPctText(n).length <= 7, n);
  // The stale time in words, as given: never "1 minutes", never 90 s as "2 minutes".
  assert.deepEqual([900, 300, 60, 90, 100, 3600, 3690, 86_400, 0, null, -1].map(w.staleAfterWords), ["15 minutes", "5 minutes", "1 minute", "1 minute 30 seconds", "1 minute 40 seconds", "1 hour", "1 hour 1 minute 30 seconds", "24 hours", "0 seconds", "15 minutes", "15 minutes"]);
}
console.log("ok market World Market board, drops and the Kina chests' arithmetic");

// Your price alerts: the one rule the overlay's market pins widget and Favourites check them
// by, on the widget's own cases (marketpins.test.mjs); the alerts' thresholds; the sound a met
// one plays. A listing's fee, tax and payout as the game showed them. Recent searches.
{
  const a = new Function(`${src}\nreturn { priceAlertMet, priceAlertText, priceAlertSound, metFirst, listingSums, LISTING_FEE_PCT, MARKET_TAX_PCT, recentRead, recentWith, RECENT_MOST, kinaText };`)();
  const now = Date.UTC(2026, 11, 21, 12, 0, 0);
  const MIN = 60_000;
  const met = (alert, price, seenAgoMin, after) => a.priceAlertMet(alert, price, seenAgoMin == null ? null : now - seenAgoMin * MIN, now, after === undefined ? 900 : after);
  const below = { item: 1, below: 950, above: null };
  const above = { item: 2, below: null, above: 550 };
  const band = { item: 3, below: 800, above: 2000 };
  // The widget's cases: 900 seen a minute ago meets "at or below 950"; 1,000 doesn't; 600 seen
  // 20 minutes ago meets nothing (stale), seen a minute ago meets "at or above 550".
  assert.deepEqual([met(below, 900, 1), met(below, 1_000, 1), met(above, 600, 20), met(above, 600, 1), met(above, 500, 1)], [true, false, false, true, false]);
  // At the threshold is met, both ways; inside a band isn't, either side of it is.
  assert.deepEqual([met(below, 950, 1), met(above, 550, 1), met(band, 1_500, 1), met(band, 800, 1), met(band, 2_000, 1), met(band, 799, 1), met(band, 2_001, 1)], [true, true, false, true, true, true, true]);
  // No data never meets one (never read as 0), nor does an ask with no time it was seen.
  assert.deepEqual([met(below, null, 1), met(below, undefined, 1), met(above, null, 1), met(below, 900, null), met(below, NaN, 1), met(below, -5, 1)], [false, false, false, false, false, false]);
  // Stale by the answer's own stale time (as of when the read came), not a fixed one.
  assert.deepEqual([met(below, 900, 6, 300), met(below, 900, 4, 300), met(below, 900, 14), met(below, 900, 16)], [false, true, true, false]);
  // No alert, or one with neither threshold: nothing met.
  assert.deepEqual([a.priceAlertMet(null, 900, now, now, 900), a.priceAlertMet({ item: 1, below: null, above: null }, 900, now, now, 900)], [false, false]);
  // A Kina chest's alert is in its own currency: the rule only compares the chest's ask with it.
  assert.equal(met({ item: 516130001, below: 1_800, above: null }, 1_710, 1), true);
  // The thresholds, short (as the widget says them).
  assert.deepEqual([a.priceAlertText(below), a.priceAlertText(above), a.priceAlertText(band), a.priceAlertText(null)], ["≤ 950", "≥ 550", "≤ 800 ≥ 2,000", ""]);
  // The sound: the widget's choice with its alert sound on; none with it off.
  assert.deepEqual([{ sound: true, sound_choice: "chime" }, { sound: true, sound_choice: "Made-up bell.wav" }, { sound: true, sound_choice: "builtin:sound-02" }, { sound: true }, { sound: true, sound_choice: "none" }, { sound: false, sound_choice: "chime" }, null].map(a.priceAlertSound), ["chime", "Made-up bell.wav", "builtin:sound-02", "chime", "chime", null, null]);
  // Met first: those met, then the rest, each in the order it had.
  assert.deepEqual(a.metFirst([1, 2, 3, 4, 5], (n) => n % 2 === 0), [2, 4, 1, 3, 5]);
  assert.deepEqual(a.metFirst([1, 2], () => false), [1, 2]);

  // Listing: the game's screens on 20 and 21 December 2026 (one item each): 3,990 on the
  // server's market paid 3,591 (a 10% tax), 7,490 on the World Market 5,992 (20%), each exact;
  // the fees were 79 and 149 (2%, rounded down).
  assert.deepEqual([a.LISTING_FEE_PCT, a.MARKET_TAX_PCT.server, a.MARKET_TAX_PCT.world], [2, 10, 20]);
  assert.deepEqual(a.listingSums(3_990, 1, "server"), { total: 3_990, fee: 79, tax: 399, receive: 3_591, net: 3_512 });
  assert.deepEqual(a.listingSums(7_490, 1, "world"), { total: 7_490, fee: 149, tax: 1_498, receive: 5_992, net: 5_843 });
  // Worked rounded down (a guess: how the game rounds a payout isn't shown): 9 pays 8 on a
  // server's market and 7 on the World Market, its fee 0.
  assert.deepEqual([a.listingSums(9, 1, "server").receive, a.listingSums(9, 1, "world").receive, a.listingSums(9, 1, "world").fee], [8, 7, 0]);
  // A stack: on its whole price (each × how many).
  assert.deepEqual(a.listingSums(1_250, 4, "server"), { total: 5_000, fee: 100, tax: 500, receive: 4_500, net: 4_400 });
  // Not a price or a quantity, another market, or past what the page holds exactly: none.
  for (const [each, n, m] of [[0, 1, "server"], [1.5, 1, "server"], [100, 0, "server"], [100, 1, "elsewhere"], [-1, 1, "world"], [null, 1, "world"], [Number.MAX_SAFE_INTEGER, 2, "world"]]) assert.equal(a.listingSums(each, n, m), null, `${each} × ${n} on ${m}`);
  assert.equal(a.listingSums(Number.MAX_SAFE_INTEGER, 1, "server").fee, Math.floor(Number.MAX_SAFE_INTEGER / 50), "exact at the top");

  // Recent searches: the newest first, once each whatever its case, trimmed, 8 at most.
  assert.equal(a.RECENT_MOST, 8);
  let r = [];
  for (const t of ["blade", " Leaf ", "", "   ", "BLADE", "pebble"]) r = a.recentWith(r, t);
  assert.deepEqual(r, ["pebble", "BLADE", "Leaf"]);
  for (let i = 0; i < 12; i++) r = a.recentWith(r, `made-up ${i}`);
  assert.equal(r.length, 8);
  assert.equal(r[0], "made-up 11");
  assert.deepEqual(a.recentWith(r, "x".repeat(60))[0], "x".repeat(48), "as long as the search box takes");
  // Read leniently from what was kept: texts only, each once, 8 at most; anything else nothing.
  assert.deepEqual(a.recentRead('["a1", 5, null, "A1", " b2 ", {"x":1}]'), ["a1", "b2"]);
  assert.deepEqual([a.recentRead("not json"), a.recentRead('{"a":1}'), a.recentRead(null), a.recentRead(undefined)], [[], [], [], []]);
  assert.equal(a.recentRead(JSON.stringify(Array.from({ length: 20 }, (_, i) => `t${i}`))).length, 8);
}
console.log("ok market price alerts' rule, a listing's fee and tax, recent searches");
