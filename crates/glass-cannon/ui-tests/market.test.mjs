// The market window's link table, server-to-region rule, trade sums and price helpers
// (ui/marketdata.js), run as they are: node crates/glass-cannon/ui-tests/market.test.mjs
// (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const src = readFileSync(new URL("../ui/marketdata.js", import.meta.url), "utf8");
const m = new Function(`${src}\nreturn { REGIONS, MARKET_SITES, marketSite, siteHost, serverRegion, daevaosServer, urlPart, itemLink, marketLink, tradeSums, kinaSum };`)();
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

console.log("ok market links, regions, trade sums and totals");

// ---------------------------------------------------------------- A2-Tracker's prices

const p = new Function(
  `${src}\nreturn { A2T_ORIGIN, A2T_SORTS, a2tListLink, a2tItemLink, priceQuery, kinaText, countText, shortKina, agoText, spanText, isStale, priceListKey, levelRange, pageMoves, gradeOrder, tierOrder, sortWorlds, ordinalText, historyRetryS, niceTicks, scaleLinear, timeTicks, hourRuns, stepRuns, listingsIn, nearestAt };`,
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
assert.equal(p.agoText(NOW - 3 * MIN, NOW), "3 min ago");
assert.equal(p.agoText(NOW - 59 * MIN, NOW), "59 min ago");
assert.equal(p.agoText(NOW - 125 * MIN, NOW), "2 h ago");
assert.equal(p.agoText(NOW - 47 * 60 * MIN, NOW), "47 h ago");
assert.equal(p.agoText(NOW - 4 * 24 * 60 * MIN, NOW), "4 d ago");
assert.equal(p.agoText(NOW - 3 * MIN, NOW, true), "3 min");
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

console.log("ok market prices: links, figures, ages, stale, pages, sorts, the chart's scales and runs");
