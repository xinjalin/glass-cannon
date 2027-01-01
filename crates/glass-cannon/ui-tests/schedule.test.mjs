// The world timers' schedule (ui/schedule.js), what the world timers and the timer pins make of
// it and of field bosses, the alerts (ui/app.js's checkAlerts), and the field bosses' names
// (gamedata/field-bosses.json).
// node crates/glass-cannon/ui-tests/schedule.test.mjs (exits non-zero on a failure).

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const json = (name) => JSON.parse(read(`../../../gamedata/${name}`));
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const REGIONS = ["as", "naw", "eu", "la", "kr", "tw"];
// A Monday, 00:00 UTC, with no clock change near it.
const MONDAY = Date.UTC(2027, 0, 4);

// A page's scripts, with the clock stopped at `now`.
function page(scripts, now, extra = {}) {
  const clock = { now };
  class At extends Date {
    constructor(...a) { super(...(a.length ? a : [clock.now])); }
    static now() { return clock.now; }
  }
  const context = vm.createContext({ console, Date: At, structuredClone, setInterval() {}, setTimeout: () => 0, clearTimeout() {}, addEventListener() {}, ...extra });
  context.window = context;
  for (const f of scripts) vm.runInContext(read(f), context, { filename: f });
  return { context, clock, js: (s) => vm.runInContext(s, context) };
}

// A week of a region's starts for an event, as "Thu 21:00" in the region's own time.
function week(region, id) {
  const { js } = page(["schedule.js"], MONDAY);
  const zone = js(`REGIONS[${JSON.stringify(region)}].timeZone`);
  const say = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const from = MONDAY + 12 * HOUR;
  return js(`startsBetween(${JSON.stringify(region)}, ${from}, ${from + 7 * DAY - 1})`).filter((s) => s.id === id).map((s) => say.format(s.start).replace(",", ""));
}
const sorted = (list) => [...list].sort();
const daily = (...times) => sorted(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].flatMap((d) => times.map((t) => `${d} ${t}`)));
const on = (days, ...times) => sorted(days.flatMap((d) => times.map((t) => `${d} ${t}`)));

// The world timers' page, drawn at `now`.
async function timers(now, answers) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read("timers.html"), doc);
  const $ = (id) => root.all().find((n) => n.id === id) || null;
  Object.assign(doc, { documentElement: root, getElementById: $, createElement: (t) => new Node(t, doc), addEventListener() {} });
  const el = (tag, cls, text) => {
    const n = new Node(tag, doc);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const all = { timer_settings: { region: "as", alerts: [], alert_lead_min: 5 }, field_bosses: [], timer_pins: { pins: [], world_events: [] }, ...answers };
  page(["schedule.js", "timers.js"], now, {
    document: doc, el, $, sign: () => el("span"), fmt: String, clock: String, dayAndTime: () => "20:00", timeOfDay: () => "19:00",
    invoke: async (cmd) => structuredClone(all[cmd] ?? null), tauri: { event: { listen: async () => {} } },
  });
  await flush();
  const rows = (id) => $(id).children.map((li) => ({ name: li.querySelector(".timer-name").textContent, meta: li.querySelector(".timer-meta").textContent, when: li.querySelector(".timer-when").textContent, about: li.querySelector(".timer-text").title, over: li.querySelector(".timer-when").title, bell: li.querySelector(".bell").title }));
  return { $, rows };
}

// What the timer pins make of a view at `now`.
function pins(now, bosses, look = {}, ids = ["boss:7"], set = {}) {
  const p = page(["schedule.js", "timericons.js", "timerpins.js"], now, {
    document: { hidden: true }, $: () => ({ style: { setProperty() {} }, dataset: {}, replaceChildren() {} }), el: () => ({ append() {} }),
    dayAndTime: () => "20:00", timeOfDay: () => "19:00", invoke: () => new Promise(() => {}), tauri: { event: { listen: async () => {} } },
  });
  Object.assign(p.context, { given: bosses, looked: look, ids, set });
  p.js("bosses = given; settings = { ...settings, ...set }; view = { ...view, pins: ids, look: { ...view.look, ...looked } };");
  return (at) => structuredClone(p.js(`items(${at})`)).map((it) => [it.id, it.state, it.time, ...(it.alert ? ["alert"] : [])]);
}

// An event's next starts at a moment, as the hover has them: "2027-03-14T17:30".
function nexts(region, id, now, n = 3) {
  const { js } = page(["schedule.js"], now);
  return [...js(`((x) => nextStarts(x.events["${id}"], x.events["${id}"].timeZone || x.r.timeZone, ${now}, ${n}))(regionEvents("${region}"))`)].map((s) => new Date(s.start).toISOString().slice(0, 16));
}

// The meter's alerts from `from` to `to`, looked at every 5 seconds: what each said.
async function alerts(region, ids, from, to, bosses = []) {
  const cut = read("app.js").match(/\nconst ALERT_MS = [^]*?\nsetInterval\(checkAlerts, 5000\);\n/);
  assert.ok(cut, "app.js has no checkAlerts");
  const said = [];
  const view = { alerts: ids, alert_lead_min: 5, timer_region: region, alert_sound: false, world_events: [], invasion_watch: false };
  const p = page(["schedule.js"], from, { lastView: view, notice: (text) => said.push(text), toHud() {}, timeOfDay: () => "20:00", invoke: async () => bosses });
  p.js(cut[0]);
  for (; p.clock.now <= to; p.clock.now += 5000) await p.js("checkAlerts()");
  return said;
}

await run({
  "Argo, the Spirit King is in every region, twice a day, and not as on for a time nobody knows"() {
    for (const r of ["as", "naw", "eu", "la"]) assert.deepEqual(sorted(week(r, "argo-spirit-king")), daily("10:30", "22:30"), r);
    for (const r of ["kr", "tw"]) assert.deepEqual(sorted(week(r, "argo-spirit-king")), daily("09:00", "21:00"), r);
    const { js } = page(["schedule.js", "timericons.js"], MONDAY);
    for (const r of REGIONS) assert.equal(js(`regionEvents("${r}").events["argo-spirit-king"].minutes`), undefined);
    assert.deepEqual([js('EVENTS["argo-spirit-king"]'), js('TIMER_SHORT["argo-spirit-king"]'), js('timerKind("argo-spirit-king")')], ["Argo, the Spirit King", "Argo", "boss"]);
  },

  "the Abyss's other bosses and sieges, by region, as NCSOFT's notes have them"() {
    for (const r of ["as", "naw", "eu", "la"]) {
      assert.deepEqual(sorted(week(r, "artifact-siege")), on(["Thu", "Sat"], "21:00"), r);
      assert.deepEqual(sorted(week(r, "siege-bosses")), on(["Thu", "Sat"], "21:30"), r);
      assert.deepEqual(sorted(week(r, "guardian-lord-nahma")), on(["Fri", "Sun"], "21:00"), r);
      assert.deepEqual(sorted(week(r, "watcher-kaira")), daily("01:00", "04:00", "07:00", "10:00", "13:00", "16:00", "19:00", "22:00"), r);
    }
    for (const r of ["kr", "tw"]) {
      const times = r === "kr" ? ["21:20", "21:40", "22:00"] : ["21:20"];
      assert.deepEqual(sorted(week(r, "artifact-siege")), on(["Wed", "Sat"], ...times), r);
      assert.deepEqual(sorted(week(r, "guardian-lord-nahma")), on(["Fri", "Sun"], ...times), r);
      assert.deepEqual(sorted(week(r, "watcher-kaira")), daily("01:00", "09:00", "13:00", "21:00"), r);
      assert.equal(week(r, "siege-bosses").length, 0, r);
    }
  },

  "every event of every region has a name, a short one and a kind of its own"() {
    const { js } = page(["schedule.js", "timericons.js"], MONDAY);
    for (const r of REGIONS) for (const id of js(`Object.keys(regionEvents("${r}").events)`)) assert.ok(js(`!!(EVENTS["${id}"] && TIMER_SHORT["${id}"] && TIMER_KINDS["${id}"])`), `${r} ${id}`);
  },

  async "the world timers: Argo with its bell, and which boss is which under the pointer"() {
    const p = await timers(MONDAY);
    const argo = p.rows("list").find((r) => r.name === "Argo, the Spirit King");
    assert.ok(argo, "no Argo");
    assert.deepEqual([argo.meta, argo.bell], ["20:00 · daily", "Alert me before Argo, the Spirit King"]);
    const about = (name) => p.rows("list").find((r) => r.name === name).about;
    assert.match(about("Siege Bosses"), /Executors Kaira, Argo and Tamasa \(not Argo, the Spirit King\)/);
    // Ten minutes was seen for the siege alone.
    assert.match(about("Artifact Siege"), /5 or 10 minutes later \(seen in Asia\)/);
    for (const name of ["Siege Bosses", "Guardian Lord Nahma"]) assert.match(about(name), /start 5 minutes later \(seen in Asia\)/);
    assert.match(about("Guardian Lord Nahma"), /Enraged Guardian Lord Nahma, in Middle Reshanta, comes at the same time/);
    assert.match(about("Argo, the Spirit King"), /name no time zone/);
    // Middle Reshanta's are an hour before in NA and EU, by the game's notes; LA's clock isn't known.
    for (const [region, says] of [["naw", /Middle Reshanta.* an hour before these times/], ["eu", /Middle Reshanta.* an hour before these times/], ["la", /Not confirmed for LA/]]) {
      const there = (await timers(MONDAY, { timer_settings: { region, alerts: [], alert_lead_min: 5 } })).rows("list");
      for (const name of ["Artifact Siege", "Siege Bosses", "Guardian Lord Nahma"]) {
        const text = there.find((r) => r.name === name).about;
        assert.match(text, says, `${region} ${name}`);
        assert.doesNotMatch(text, /at the same time/, `${region} ${name}`);
      }
    }
    assert.match(p.$("bosses-empty").textContent, /a zone at a time\. Argo, the Spirit King/);
    // Four times a day, not evenly: no "every 8 h".
    const kaira = async (region) => (await timers(MONDAY, { timer_settings: { region, alerts: [], alert_lead_min: 5 } })).rows("list").find((r) => r.name === "Watcher Kaira").meta;
    assert.equal(await kaira("kr"), "20:00 · daily");
    assert.equal(await kaira("as"), "20:00 · every 3 h");
    // Found in the settings by name, too.
    for (const w of ["timers", "timer-pins"]) assert.match(read("settings.html").match(new RegExp(`data-widget="${w}" data-keywords="([^"]*)"`))[1], /\bargo kaira nahma\b/, w);
  },

  "the next three starts, whatever the day, for an event on two days a week or one"() {
    for (const r of REGIONS) {
      const ids = page(["schedule.js"], MONDAY).js(`Object.keys(regionEvents("${r}").events)`);
      for (const id of ids) for (let h = 0; h < 7 * 24; h += 3) assert.equal(nexts(r, id, MONDAY + h * HOUR).length, 3, `${r} ${id} +${h} h`);
    }
    assert.deepEqual(nexts("as", "artifact-siege", MONDAY + 8 * HOUR - MIN), ["2027-01-07T12:00", "2027-01-09T12:00", "2027-01-14T12:00"]);
  },

  "starts on the far side of a clock change"() {
    // Los Angeles goes forward on 14 March 2027 at 2:00, Berlin on 28 March, and back on 31 October.
    assert.deepEqual(nexts("naw", "argo-spirit-king", Date.UTC(2027, 2, 14, 8)), ["2027-03-14T17:30", "2027-03-15T05:30", "2027-03-15T17:30"]);
    assert.deepEqual(nexts("eu", "argo-spirit-king", Date.UTC(2027, 2, 27, 23, 30), 1), ["2027-03-28T08:30"]);
    assert.deepEqual(nexts("eu", "artifact-siege", Date.UTC(2027, 2, 27, 23, 30), 1), ["2027-04-01T19:00"]);
    assert.deepEqual(nexts("eu", "argo-spirit-king", Date.UTC(2027, 9, 30, 20)), ["2027-10-30T20:30", "2027-10-31T09:30", "2027-10-31T21:30"]);
    // One each hour goes on each hour, over the hour skipped and the one shown twice.
    for (const from of [Date.UTC(2027, 2, 27, 20), Date.UTC(2027, 9, 30, 20)]) {
      const at = nexts("eu", "shugo-festival", from, 12).map((t) => Date.parse(`${t}Z`));
      for (let i = 0; i < 12; i++) assert.equal(at[i], from + (i + 1) * HOUR);
    }
  },

  async "starts that overlap: the one begun last shows, and the next once its alert is due"() {
    // Korea's siege, a Wednesday: 21:20, 21:40 and 22:00 in Seoul.
    const siege = MONDAY + 2 * DAY + 12 * HOUR + 20 * MIN;
    const at = pins(MONDAY, [], {}, ["artifact-siege"], { region: "kr", alerts: ["artifact-siege"], alert_lead_min: 5 });
    const say = (min) => at(siege + min * MIN)[0].slice(1);
    assert.deepEqual(say(-4), ["soon", "4:00", "alert"]);
    assert.deepEqual(say(10), ["on", "20:00"]);
    assert.deepEqual(say(16), ["soon", "4:00", "alert"]);
    assert.deepEqual(say(21), ["on", "29:00"]);
    assert.deepEqual(say(37), ["soon", "3:00", "alert"]);
    assert.deepEqual(say(41), ["on", "29:00"]);
    const row = async (min) => (await timers(siege + min * MIN, { timer_settings: { region: "kr", alerts: [], alert_lead_min: 5 } })).rows("list").find((r) => r.name === "Artifact Siege").when;
    assert.deepEqual([await row(16), await row(21)], ["240", "on · 1740"]);
  },

  async "alerts: 5 minutes before and as it starts, each start once, one that begins while another's on too"() {
    // Argo at 10:30 in Tokyo.
    const argo = MONDAY + 90 * MIN;
    assert.deepEqual(await alerts("as", ["argo-spirit-king"], argo - 10 * MIN, argo + 5 * MIN), ["🔔 Argo, the Spirit King in 5 min (20:00)", "🔔 Argo, the Spirit King is starting"]);
    // Korea's sieges, a Wednesday: 21:20, 21:40 and 22:00 in Seoul, each half an hour long.
    const siege = MONDAY + 2 * DAY + 12 * HOUR + 20 * MIN;
    assert.deepEqual(await alerts("kr", ["artifact-siege"], siege - 10 * MIN, siege + 60 * MIN), Array(3).fill(["🔔 Artifact Siege in 5 min (20:00)", "🔔 Artifact Siege is starting"]).flat());
    // A reset has no length; a field boss looked at a little late is still starting.
    const reset = MONDAY + 7 * HOUR;
    assert.deepEqual(await alerts("as", ["daily-reset"], reset - 10 * MIN, reset + MIN), ["🔔 Daily reset in 5 min (20:00)", "🔔 Daily reset is starting"]);
    const late = MONDAY + 6000;
    assert.deepEqual(await alerts("as", ["boss:7"], late, late + 1000, [{ id: 7, name: "Made-up Boss", time_ms: MONDAY }]), ["🔔 Made-up Boss is starting"]);
  },

  async "a field boss is up as it spawns, however long ago its map was read, and not known three hours on"() {
    const spawn = MONDAY + 6 * HOUR;
    const boss = { id: 7, map: 1, name: "Made-up Boss", time_ms: spawn, seen_ms: MONDAY, pos: null };
    const at = pins(MONDAY, [boss], { within_min: 60 });
    assert.deepEqual(at(spawn - 3 * MIN), [["boss:7", "soon", "3:00"]]);
    assert.deepEqual(at(spawn + 5000), [["boss:7", "up", "Up"]]);
    assert.deepEqual(at(spawn + 3 * HOUR + 5000), []);
    assert.deepEqual(pins(MONDAY, [boss], { train: true }, [])(spawn + 5000), [["boss:7", "up", "Up"]]);
    // Middle Reshanta's are there for half an hour.
    const middle = { ...boss, map: 22 };
    assert.deepEqual(at(spawn + 31 * MIN), [["boss:7", "up", "Up"]]);
    const there = pins(MONDAY, [middle]);
    assert.deepEqual([there(spawn + 29 * MIN), there(spawn + 31 * MIN)], [[["boss:7", "up", "Up"]], [["boss:7", "stale", "?"]]]);
    assert.deepEqual(pins(MONDAY, [middle], { train: true }, [])(spawn + 31 * MIN), []);
    // One the map showed up since long before counts from when it was read.
    const old = { ...boss, time_ms: MONDAY - 9 * HOUR };
    assert.deepEqual(pins(MONDAY, [old])(MONDAY + HOUR), [["boss:7", "up", "Up"]]);
    assert.deepEqual(pins(MONDAY, [old])(MONDAY + 4 * HOUR), [["boss:7", "stale", "?"]]);
    const row = async (now, b) => (await timers(now, { field_bosses: [b] })).rows("bosses")[0];
    const up = await row(spawn + 5000, boss);
    assert.equal(up.when, "up");
    assert.match(up.over, /^Its spawn time has passed, by the world map you opened/);
    assert.match(up.bell, /the spawn shown/);
    assert.match((await row(spawn + 5000, { ...boss, seen_ms: spawn + 1000 })).over, /^Up when you last opened/);
    assert.equal((await row(spawn + 4 * HOUR, boss)).when, "up?");
    // The Abyss's: its next spawn, but with a place, so it was up when it was read.
    // (With the day it was read: the next spawn can be days off.)
    assert.equal((await row(MONDAY + MIN, { ...boss, map_name: "Made-up Marsh", pos: [1, 2, 3] })).meta, "Made-up Marsh · up when read, 20:00 · spawns 20:00");
    assert.equal((await row(MONDAY + MIN, { ...boss, map_name: "Made-up Marsh" })).meta, "Made-up Marsh · spawns 20:00");
  },

  "the field bosses' maps have names, and Middle Reshanta's bosses their own"() {
    const { maps, bosses } = json("field-bosses.json");
    const npcs = json("npcs.json").npcs;
    for (const [id, b] of Object.entries(bosses)) assert.ok(maps[b.map] && npcs[b.npc], id);
    assert.deepEqual(["1011", "1111", "22"].map((m) => maps[m]), ["Eltnen", "Morheim", "Middle Reshanta"]);
    assert.deepEqual(["2201", "2202", "2203", "2204", "2205"].map((id) => npcs[bosses[id].npc].name), ["Enraged Guardian Lord Nahma", "Enraged Guardian Lord Nahma", "Executioner Dramos", "Turncoat Ducal", "Ravager Marakha"]);
    assert.equal(npcs[bosses["2001"].npc].name, "Argo, the Spirit King");
  },
});
