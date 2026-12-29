// The history page (ui/history.html, history.js) as it's drawn: its lists by day, the panel
// beside them, dummy runs, what's said when there's nothing, and what its buttons send:
// node historylook.test.mjs (exits non-zero on a failure). What it asks for as it's shown and
// left is fightpages.test.mjs's. (Nodes are compared by ===: assert.equal would write out two
// whole pages to tell their difference.)
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, flush, parse, run } from "./shellpage.mjs";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const NOW = new Date(2026, 11, 29, 15, 0).getTime();
const MIN = 60000;
const DAY = 1440 * MIN;
const hour = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// ---------------------------------------------------------------- a made-up history

const fight = (index, ago, more = {}) => ({
  index, started_ms: NOW - ago - 100000, ended_ms: NOW - ago, target: "Training Mob", target_type: 50, target_boss: false, duration_s: 77, total_damage: 8e6, total_dps: 104000, players: 4, my_dps: 40100,
  has_details: true, dungeon: null, run: null, end: "idle", deaths: 0, best_dps: false, fastest: false, low_hp: null, best_try: false, ...more,
});
const boss = (index, ago, end, more = {}) => fight(index, ago, { target: "Made-up Boss", target_type: 7, target_boss: true, end, low_hp: end === "wipe" ? 0.183 : 0, duration_s: 151, ...more });
const ONE = { name: "Dungeon One", kind: "Expedition", mode: "Conquest" };
const FORGE = { name: "Made-up Forge", kind: "Sanctuary", mode: "Exploration" };
const theRun = (place, first, last, started, ended, more = {}) => ({
  place, first, last, started_ms: started, ended_ms: ended, fight_s: 400, clear_s: 1204, stages: [210, 305, 288], best_stages: [false, true, false], best_clear: true, fights: last - first + 1, bosses: 2, total_damage: 100e6, players: 5, my_dps: 40900, ...more,
});
// (As the app sends them: fights newest first, runs oldest first.)
const HISTORY = () => ({
  fights: [
    boss(20, 5 * MIN, "wipe", { run: 1, dungeon: ONE, deaths: 3, best_dps: true, my_dps: 40700, total_dps: 163000 }),
    fight(19, 10 * MIN, { run: 1, dungeon: ONE }),
    boss(18, 15 * MIN, "kill", { run: 1, dungeon: ONE, fastest: true, duration_s: 262 }),
    fight(17, 60 * MIN, { target: "Unknown", target_type: 2900001, my_dps: null }),
    boss(16, DAY, "wipe", { target: "First Warden", target_type: 8, low_hp: 0.004, best_try: true, has_details: false, dungeon: FORGE }),
    boss(15, DAY + 30 * MIN, "wipe", { run: 0, dungeon: FORGE, low_hp: 0.61 }),
    fight(14, 3 * DAY, {}),
  ],
  runs: [theRun(FORGE, 15, 15, NOW - DAY - 40 * MIN, NOW - DAY - 30 * MIN, { clear_s: null, best_clear: false, stages: [], best_stages: [], my_dps: null }), theRun(ONE, 18, 20, NOW - 20 * MIN, NOW - 5 * MIN)],
  total: 950, bosses: 300, others: 400, keep: 500,
});
const rival = (name, more = {}) => ({ name, class_code: 11, dealt: 210000, taken: 90000, burst: 40000, deaths: 0, kills: 0, ...more });
const session = (ago, opponents, more = {}) => ({ started_us: (NOW - ago) * 1000, ended_us: (NOW - ago + 400000) * 1000, kills: 3, deaths: 1, dealt: 800000, taken: 300000, last_killer: "Rival-X", opponents, ...more });
const PVP = () => ({ current: null, sessions: [session(30 * MIN, ["X", "Y", "Z", "W"].map((n, i) => rival(`Rival-${n}`, { deaths: i, kills: i ? 1 : 0 }))), session(2 * DAY, [], { last_killer: null })] });
const button = (skill, more = {}) => ({ button: skill, skill, casts: 6, avg_gap_ms: 9000, cooldown_ms: 8000, ready_ms: 5100, charges: null, ...more });
const trial = (id, label, more = {}) => ({
  ended_ms: id, label, run_s: 60, dps: 40000, damage: 2.4e6, clean: true, helpers: [], hits: 200, crits: 90, back: 140, casts: 58,
  intervals: { idle_ms: 4200, idle_gaps: 2, longest_gap_ms: 2300, rows: [button(1), button(2, { unpressed: true, casts: 0, charges: 3 })] }, interval_names: ["Made-up Cut", null], ...more,
});
const DUMMY = () => ({ on: true, lengths: [30, 60, 180], run_s: 60, label: "Set C", runs: [trial(NOW - 9 * MIN, "Set A", { dps: 42000 }), trial(NOW - 30 * MIN, "Set B"), trial(NOW - 2 * DAY, "", { clean: false, helpers: ["Player-B"], intervals: null })] });
const COMPARED = () => ({
  dps_pct: 5, luck_free_pct: -2.1, crit_rate_a: 0.45, crit_rate_b: 0.47, verdict: "a real loss", skills: [[1, 100000, 110000], [2, 0, 50000], [4, 90000, 45000], [5, 40000, 40000]], skill_names: ["Made-up Cut", null, "Made-up Stab", "Made-up Kick"],
  buttons: [{ button: 1, skill: 1, a: button(1), b: button(1, { casts: 7, pressed_before: false }) }, { button: 3, skill: 3, a: null, b: button(3, { pressed_before: true }) }], button_names: ["Made-up Cut", "Made-up Shot"], idle_ms: [4200, 3100],
});

// ---------------------------------------------------------------- the page

class Part extends Node {
  replaceWith(n) {
    const box = this.parentElement;
    if (!box) return;
    box.kids.splice(box.kids.indexOf(this), 1, n);
    n.parentElement = box;
    this.parentElement = null;
  }
  select() {}
}

async function open({ tab, answers = {}, settings = null, change = () => {}, session = new Map(tab ? [["history-tab", tab]] : []) } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null, hasFocus: () => true, addEventListener: (t, fn) => (doc.on[t] ||= []).push(fn) };
  const root = parse(read("history.html"), doc, Part);
  Object.assign(doc, {
    documentElement: root, body: new Part("body", doc), createElement: (t) => new Part(t, doc),
    getElementById: (id) => { const n = root.all().find((x) => x.id === id); assert.ok(n, `no #${id}`); return n; },
    querySelectorAll: (s) => root.querySelectorAll(s), querySelector: (s) => root.querySelector(s),
  });
  doc.activeElement = doc.body;
  const p = { doc, root, calls: [], polls: [], waits: new Map(), $: doc.getElementById, data: { history_list: HISTORY(), pvp_list: PVP(), dummy_runs: DUMMY(), compare_dummy_runs: COMPARED() } };
  change(p.data);
  let made = 0;
  const invoke = async (cmd, args = null) => {
    p.calls.push([cmd, args]);
    if (answers[cmd]) return answers[cmd](args, p.data);
    return cmd in p.data ? structuredClone(p.data[cmd]) : null;
  };
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; }
    // (Dates the same wherever this runs.)
    toLocaleDateString(_, how) { return super.toLocaleDateString("en-GB", how); } }
  const scope = {
    document: doc, Date: Clock,
    window: { GCInShell: { settings }, __TAURI__: { core: { invoke }, event: { listen: async () => () => {} }, window: { getCurrentWindow: () => ({ hide() {} }) } } },
    sessionStorage: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, v) },
    setInterval: (fn) => p.polls.push(fn), setTimeout: (fn, ms = 0) => (ms ? (p.waits.set((made += 1), fn), made) : (setImmediate(fn), 0)), clearTimeout: (n) => p.waits.delete(n),
    requestAnimationFrame: (fn) => setImmediate(fn), ResizeObserver: class { observe() {} }, getComputedStyle: () => ({ fontSize: "14px" }),
    applyAppearance() {}, lastSeen: new Map(),
  };
  new Function(...Object.keys(scope), ["panel.js", "pagekit.js", "history.js"].map(read).join("\n"))(...Object.values(scope));
  await flush();
  p.text = (id) => p.$(id).textContent;
  p.asked = () => p.calls.splice(0);
  p.poll = async () => { p.polls.forEach((fn) => fn()); await flush(); };
  p.later = () => { const due = [...p.waits.values()]; p.waits.clear(); due.forEach((fn) => fn()); };
  p.tab = (name) => { p.root.querySelectorAll("#tabs [data-tab]").find((b) => b.dataset.tab === name).click(); };
  p.rows = () => p.$("list").children;
  // The rows' words: cells with a bar between.
  p.lines = () => p.rows().map((li) => li.children.map((c) => c.textContent).join("|"));
  p.row = (key) => p.rows().find((li) => li.dataset.key === key);
  p.picked = () => p.rows().filter((li) => li.getAttribute("aria-selected") === "true").map((li) => li.dataset.key);
  p.press = (words, box = "side") => { const b = p.$(box).all().find((n) => n.tag === "button" && n.textContent === words); assert.ok(b, `no button ${words}`); b.click(); return b; };
  p.side = () => p.text("side");
  return p;
}
const reads = ([cmd]) => ["history_list", "pvp_list", "dummy_runs"].includes(cmd);

await run({
  async "fights by day, a run over its own, how each ended, and your bests by their figures"() {
    const p = await open();
    assert.deepEqual(p.lines(), [
      "Today",
      `${hour(NOW - 5 * MIN)}|Dungeon One|Cleared|3|20:04|40.9K|250.0K|5|Expedition, Conquest, 2 bosses, 5 playersStages3:305:054:48`,
      `${hour(NOW - 5 * MIN)}|Made-up Boss|Wipe 18%|3|2:31|40.7K|163.0K|4`,
      `${hour(NOW - 10 * MIN)}|Training Mob|||1:17|40.1K|104.0K|4`,
      `${hour(NOW - 15 * MIN)}|Made-up Boss|Kill||4:22|40.1K|104.0K|4`,
      `${hour(NOW - 60 * MIN)}|Unnamed|||1:17|–|104.0K|4`,
      "Yesterday",
      `${hour(NOW - DAY)}|First WardenMade-up Forge|Wipe 0.4%||2:31|40.1K|104.0K|4`,
      `${hour(NOW - DAY - 30 * MIN)}|Made-up Forge|||6:40|–|250.0K|5|Raid, Exploration, 2 bosses, 5 players`,
      "Saturday 26 December",
      `${hour(NOW - 3 * DAY)}|Training Mob|||1:17|40.1K|104.0K|4`,
    ]);
    assert.deepEqual(p.$("heads").children.map((n) => n.textContent), ["Time", "Fight", "Result", "Deaths", "Length", "You", "Party", "Players"]);
    assert.equal(p.text("count"), "7 of 950");
    // A star stands in the cell it's about, and says of what.
    const stars = (key) => p.row(key).all().filter((n) => n.className.includes("gk-star")).map((n) => n.parentElement.title);
    assert.deepEqual([stars("f20"), stars("f18"), stars("f16")], [["Your best DPS against this boss"], ["Your fastest kill of this boss"], ["Your best wipe against this boss: it got lowest"]]);
    // A mob stands back, a fight kept as its summary says so, one with no name gives its number.
    assert.deepEqual(["f20", "f19"].map((k) => p.row(k).classList.contains("gk-low")), [false, true]);
    assert.ok(p.row("f16").all().some((n) => /^Only its summary was kept/.test(n.title)));
    assert.ok(p.row("f17").all().some((n) => n.title === "Its name isn't known (mob 2900001)"));
  },

  async "beside it the newest, which sends nothing; a click fills it and changes two rows, not the list"() {
    const p = await open();
    assert.deepEqual(p.picked(), ["f20"]);
    assert.match(p.side(), /^Boss fightMade-up BossDungeon One, Expedition, ConquestToday, .*, fight 3 of 3 in its runWipe at 18\.3%Your best DPS on it40\.7KYour DPS25% of all163\.0KParty DPS4 players/);
    assert.ok(p.asked().every(([c]) => reads([c]) || c === "appearance"));
    const were = p.rows();
    p.row("f17").click();
    assert.ok(p.rows().every((li, i) => li === were[i]), "the list isn't drawn again");
    assert.deepEqual([p.picked(), p.asked()], [["f17"], [["show_fight", { index: 17 }]]]);
    // Whose it is isn't known: the party's leads. No boss, no run: nothing more.
    assert.match(p.side(), /^FightUnnamedToday, [^,]*104\.0KParty DPS4 players8\.00MDamage1:17Lengthno deathsOpen analysisShow on the meter$/);
    p.press("Show on the meter");
    p.press("Open analysis");
    assert.deepEqual(p.asked(), [["show_fight", { index: 17 }], ["open_analysis", { fight: 17, run: null, player: null }]]);
    // Tab goes to the row that's picked.
    assert.deepEqual(p.rows().filter((li) => li.tabIndex === 0 && li.on.click).map((li) => li.dataset.key), ["f17"]);
  },

  async "left, it keeps the row that's picked and the runs that are open, for the page made anew"() {
    const session = new Map();
    const leave = (p) => {
      p.doc.hidden = true;
      p.doc.on.visibilitychange.forEach((fn) => fn());
    };
    const at = (p) => [p.picked(), p.rows().filter((li) => li.getAttribute("aria-expanded") === "true").map((li) => li.dataset.key)];
    let p = await open({ session });
    const [none, newest] = at(p);
    assert.equal(newest.length, 1, "the newest run starts open");
    const other = p.rows().map((li) => li.dataset.key).filter((k) => k && k[0] === "r").find((k) => k !== newest[0]);
    // The other run opened, the newest shut, and then a fight picked.
    p.row(newest[0]).click();
    p.row(other).click();
    p.row("f16").click();
    const was = at(p);
    assert.deepEqual(was, [["f16"], [other]]);
    assert.notDeepEqual(none, was[0]);
    leave(p);
    p = await open({ session });
    assert.deepEqual(at(p), was, "and the newest isn't opened again by itself");
    // Left before anything was read, it leaves what's kept as it is.
    const kept = session.get("history-picked");
    p = await open({ session, answers: { history_list: () => new Promise(() => {}) } });
    leave(p);
    assert.equal(session.get("history-picked"), kept);
    // What isn't what it keeps is as at the first time.
    assert.deepEqual(at(await open({ session: new Map([["history-picked", "{broken"]]) })), [none, newest]);
  },

  async "a fight kept as its summary has no analysis to open, and says why"() {
    const p = await open();
    p.row("f16").click();
    const b = p.$("side").all().find((n) => n.textContent === "Open analysis" && n.tag === "button");
    assert.equal(b.disabled, true);
    assert.match(p.side(), /Only its summary was kept \(before 0\.42\.0/);
    assert.match(p.side(), /You against this bossThe only fight against it here\. That's in the newest 7 fights/);
  },

  async "you against a boss: what it came to, and a row a try that goes to it"() {
    const p = await open();
    assert.match(p.side(), /You against this boss1 kill, 2 wipes, fastest 4:22, best try 18\.3% left\. That's in the newest 7 fights: Attempts counts every one\./);
    const tries = () => p.$("side").querySelectorAll(".hs-tries tr").slice(1);
    assert.deepEqual(tries().map((tr) => tr.children.map((c) => c.textContent).join("|")), [`${hour(NOW - 5 * MIN)}|Wipe 18%||2:31|40.7K`, `${hour(NOW - 15 * MIN)}|Kill||4:22|40.1K`, "28 Dec|Wipe 61%||2:31|40.1K"]);
    assert.deepEqual(tries().map((tr) => tr.getAttribute("aria-selected")), ["true", "false", "false"]);
    // The last one is in a run that's shut: it opens.
    assert.equal(p.row("f15"), undefined);
    p.asked();
    tries()[2].click();
    assert.deepEqual([p.picked(), p.asked()], [["f15"], [["show_fight", { index: 15 }]]]);
    assert.match(p.side(), /Wipe at 61\.0%/);
    // All of it read: nothing about older ones.
    const whole = await open({ change: (d) => (d.history_list.total = 7) });
    assert.ok(!/Attempts counts/.test(whole.side()));
  },

  async "a run: a click opens and shuts it and fills the panel; its stages, its bosses, its analysis"() {
    const p = await open();
    p.asked();
    p.row("r" + (NOW - 20 * MIN)).click();
    assert.equal(p.row("f20"), undefined, "shut");
    assert.equal(p.row(p.picked()[0]).getAttribute("aria-expanded"), "false");
    const today = `Today, ${hour(NOW - 20 * MIN)} to ${hour(NOW - 5 * MIN)}`;
    assert.ok(p.side().startsWith(`Dungeon runDungeon OneExpedition, Conquest${today}ClearedYour fastest clear20:04Clear time6:40 fought40.9KYour DPSin 3 fights100.00MDamage5 players`), p.side());
    assert.match(p.side(), /StagesStage 13:30Stage 25:05Stage 34:48Its bossesBossResultLengthYouMade-up BossKill4:2240\.1KMade-up BossWipe 18%2:3140\.7K$/);
    // (The longest is the whole bar.)
    assert.deepEqual(p.$("side").querySelectorAll(".hs-bars .gk-meter i").map((i) => Math.round(i.props["--at"])), [69, 100, 94]);
    assert.deepEqual(p.asked(), []);
    p.press("Open run analysis");
    assert.deepEqual(p.asked(), [["open_analysis", { fight: null, run: [18, 20], player: null }]]);
    p.row(p.picked()[0]).click();
    assert.ok(p.row("f20"));
    // How many fights it had is said in the list too, in the title of its second line.
    assert.ok(p.row("r" + (NOW - 20 * MIN)).all().some((n) => n.title === "Expedition, Conquest, 3 fights, 2 bosses, 5 players"));
    // One the game didn't say was cleared.
    p.row("r" + (NOW - DAY - 40 * MIN)).click();
    assert.match(p.side(), /^Raid runMade-up ForgeRaid, ExplorationYesterday, [^C]*6:40In fights250\.0KParty DPSin 1 fight/);
    assert.ok(!/Stages|Cleared/.test(p.side()));
  },

  async "runs, raids and bosses: what's in each, how many, and whose the panel is"() {
    const p = await open({ tab: "runs" });
    assert.deepEqual(p.lines().map((l) => l.split("|")[1] || l), ["Today", "Dungeon One", "Made-up Boss", "Training Mob", "Made-up Boss", "Yesterday", "Made-up Forge"]);
    assert.deepEqual([p.text("count"), p.$("count").title, p.picked()], ["2", "2 dungeon runs in the newest 7 of 950 fights", ["r" + (NOW - 20 * MIN)]], "the run itself, not its newest fight");
    p.tab("raids");
    assert.deepEqual(p.lines().map((l) => l.split("|")[1] || l), ["Yesterday", "First WardenMade-up Forge", "Made-up Forge"]);
    assert.deepEqual([p.text("count"), p.picked()], ["2", ["f16"]]);
    p.tab("bosses");
    assert.deepEqual(p.lines().map((l) => l.split("|")[1] || l), ["Today", "Made-up BossDungeon One", "Made-up BossDungeon One", "Yesterday", "First WardenMade-up Forge", "Made-up BossMade-up Forge"]);
    assert.equal(p.text("count"), "4");
    // Picked here, and still picked where it's there as well; else the newest of what is.
    p.row("f15").click();
    p.tab("all");
    assert.deepEqual(p.picked(), ["f20"]);
    p.tab("bosses");
    assert.deepEqual(p.picked(), ["f15"]);
  },

  async "PvP: who you fought, in the list by name and in the panel by what was done"() {
    const p = await open({ tab: "pvp", change: (d) => (d.pvp_list.current = session(2 * MIN, [rival("Rival-Q")])) });
    p.asked();
    assert.deepEqual(p.lines(), ["Now", `${hour(NOW - 2 * MIN)}|Rival-Q|3|1|6:40|800.0K|300.0K`, "Today", `${hour(NOW - 30 * MIN)}|Rival-X, Rival-Y, Rival-Z +1|3|1|6:40|800.0K|300.0K`, "Sunday 27 December", `${hour(NOW - 2 * DAY)}|Nobody known|3|1|6:40|800.0K|300.0K`]);
    assert.match(p.side(), /^PvP, going on nowRival-Q/);
    p.rows()[3].click();
    assert.match(p.side(), /^PvP sessionRival-X, Rival-Y, Rival-Z \+1.*3Kills1Death6:40Length800\.0KDealt300\.0KTakenLast killed by Rival-X\.Who you fought4 players/);
    // (Where there's no room for taken and burst, a name's title has them.)
    assert.ok(p.$("side").all().some((n) => n.title === "Rival-X: dealt 210.0K, taken 90.0K, burst 40.0K"));
    assert.match(p.side(), /Rival-X210\.0K90\.0K40\.0KRival-Y210\.0K90\.0K40\.0K1 of 1Rival-Z210\.0K90\.0K40\.0K1 of 2/);
    p.rows()[5].click();
    assert.ok(!/Last killed|Who you fought/.test(p.side()));
    assert.deepEqual(p.asked(), [], "nothing on the meter, nothing asked");
  },

  async "dummy runs: dummy mode's settings stand beside the list, and send what they did"() {
    const p = await open({ tab: "dummy" });
    assert.deepEqual(p.lines(), ["Today", `${hour(NOW - 9 * MIN)}|Set A|Clean|45%|70%|58|60 s|42.0K`, `${hour(NOW - 30 * MIN)}|Set B|Clean|45%|70%|58|60 s|40.0K`, "Sunday 27 December", `${hour(NOW - 2 * DAY)}|Add a label|Buffed|45%|70%|58|60 s|40.0K`]);
    assert.equal(p.text("labels"), "AverageSet A42.0K1 runSet B40.0K1 run", "clean ones only");
    assert.match(p.side(), /Label for new runsSet CPick a run for its skill intervals, or two to compare them\.$/);
    const mode = p.$("side").querySelector(".gk-switch");
    assert.deepEqual([mode.getAttribute("aria-checked"), mode.getAttribute("aria-label")], ["true", "Dummy mode"]);
    const lengths = p.$("side").querySelectorAll(".gk-seg button");
    assert.deepEqual(lengths.map((b) => `${b.textContent} ${b.getAttribute("aria-checked")}`), ["30 s false", "1 min true", "3 min false"]);
    p.asked();
    mode.click();
    lengths[2].click();
    await flush();
    assert.deepEqual(p.asked().filter((c) => !reads(c)), [["set_dummy_mode", { on: false }], ["set_dummy_run_length", { seconds: 180 }]]);
  },

  async "one dummy run: its figures and its skill intervals; two: compared, the earlier first"() {
    const p = await open({ tab: "dummy" });
    p.asked();
    const pick = async (i) => { p.rows().filter((li) => li.classList.contains("fight-item"))[i].click(); await flush(); };
    await pick(0);
    assert.match(p.side(), /Set ADeleteToday, .*, 1 min42\.0KDPS2\.40M in all45%Crit70%Back58CastsSkill intervals4\.2s idle in 2 gaps, longest gap 2\.3sSkillPressesAvg gapCooldownSat readyMade-up Cut69\.0s8\.0s5\.1sUnnamednever9\.0s8\.0s3 charges$/);
    assert.ok(p.$("side").querySelectorAll(".hs-intervals td").some((n) => n.textContent === "5.1s" && n.title === "Its cooldown: 8.0s"));
    assert.deepEqual(p.asked(), []);
    await pick(1);
    assert.deepEqual([p.picked().length, p.asked()], [2, [["compare_dummy_runs", { a: NOW - 30 * MIN, b: NOW - 9 * MIN }]]]);
    assert.match(p.side(), /Two runs comparedLaterSet A, .*42\.0KEarlierSet B, .*40\.0K\+5\.0%DPS−2\.1%At the same crit ratecrit 45%, 47%A real loss\./);
    assert.match(p.side(), /Made-up Cut100\.0K110\.0K\+10\.0%Unnamed050\.0Knew/);
    // (On a word in the cell: a table's own cells have their colour from the kit.)
    const change = (how) => p.$("side").querySelectorAll(`.hs-damage .${how}`).map((n) => `${n.tag} ${n.textContent}`);
    assert.deepEqual([change("gk-ok"), change("gk-bad")], [["span +10.0%"], ["span \u221250.0%"]]);
    assert.match(p.side(), /Idle 4\.2s, then 3\.1s.*Made-up Cut679\.09\.05\.15\.1Made-up Shot–0–9\.0–5\.1$/);
    assert.ok(p.$("side").all().some((n) => n.title === "Presses: –, then before. Average gap –, then 9.0s"));
    // One table at a time where there isn't room for both.
    const hidden = () => p.$("side").querySelectorAll(".hs-by").map((n) => n.classList.contains("hs-other"));
    assert.deepEqual(hidden(), [false, true]);
    p.press("Skill intervals");
    assert.deepEqual([hidden(), p.asked()], [[true, false], []]);
    // One that was buffed, and with no cast data. The first picked gives way.
    await pick(2);
    assert.match(p.side(), /One of them isn't clean/);
    await pick(1);
    assert.match(p.side(), /No labelDelete.*Buffed by Player-B: it doesn't compare fairly\..*No cast data: it was saved before presses were kept\.$/);
    p.press("Delete");
    assert.equal(p.$("delete-ask").hidden, false);
    assert.match(p.text("delete-what"), /^Delete this run for good\? Sunday 27 December, .*, 40\.0K DPS$/);
  },

  async "two runs that couldn't be compared say so, once asked"() {
    const p = await open({ tab: "dummy", answers: { compare_dummy_runs: () => Promise.reject("made up") } });
    for (const i of [0, 1]) p.rows().filter((li) => li.classList.contains("fight-item"))[i].click();
    await flush();
    assert.match(p.side(), /These two runs couldn't be compared\.$/);
    assert.equal(p.asked().filter(([c]) => c === "compare_dummy_runs").length, 1);
  },

  async "a comparison that comes while a label is typed is drawn once that's done"() {
    let answer;
    const p = await open({ tab: "dummy", answers: { compare_dummy_runs: (_, d) => new Promise((r) => (answer = () => r(d.compare_dummy_runs))) } });
    for (const i of [0, 1]) p.rows().filter((li) => li.classList.contains("fight-item"))[i].click();
    p.$("side").querySelector(".hs-next-label").click();
    await flush();
    const field = p.$("side").querySelector(".dummy-rename");
    answer();
    await flush();
    await p.poll();
    assert.ok(field.isConnected, "nothing's drawn under it");
    field.fire("keydown", { key: "Escape", stopPropagation() {} });
    await p.poll();
    assert.ok(!p.$("side").all().some((n) => n.classList.contains("gk-wait")));
    assert.match(p.side(), /Two runs compared/);
    assert.equal(p.asked().filter(([c]) => c === "compare_dummy_runs").length, 1);
  },

  async "a label typed and Enter: the field is shut, the keys on the label, and the same press doesn't open it again"() {
    const p = await open({ tab: "dummy" });
    for (const at of [() => p.$("side").querySelector(".hs-next-label"), () => p.$("list").querySelector(".dummy-label")]) {
      const label = at();
      label.fire("click", { stopPropagation() {} });
      await flush();
      const field = p.root.querySelector(".dummy-rename");
      assert.ok(field, "a field in its place");
      let stopped = false;
      field.fire("keydown", { key: "Enter", preventDefault: () => (stopped = true), stopPropagation() {} });
      assert.ok(stopped, "(the browser would press the button that has the keys by then)");
      assert.ok(!p.root.querySelector(".dummy-rename"));
      assert.ok(p.doc.activeElement === label);
    }
  },

  async "a day is written as this PC writes it, as on every page"() {
    assert.ok(!/toLocale(Date|Time)String\("/.test(read("history.js")));
  },

  async "Delete asked and not done: the keys go back to where they were, or to the run"() {
    const p = await open({ tab: "dummy" });
    p.rows()[1].click();
    const del = p.$("side").all().find((n) => n.tag === "button" && n.textContent === "Delete");
    for (const keep of [() => p.$("delete-no").click(), () => p.later()]) {
      del.focus();
      del.click();
      assert.ok(p.doc.activeElement === p.$("delete-no"));
      keep();
      assert.ok(p.doc.activeElement === del);
    }
    // By a right-click, with the keys nowhere.
    p.doc.activeElement = p.doc.body;
    p.rows()[2].fire("contextmenu");
    p.$("delete-no").click();
    assert.ok(p.doc.activeElement === p.rows()[2]);
    // Gone elsewhere meanwhile: they stay there.
    p.rows()[2].fire("contextmenu");
    p.$("open-attempts").focus();
    p.later();
    assert.ok(p.doc.activeElement === p.$("open-attempts"));
  },

  async "older fights by a button, all of them, and back"() {
    const limits = [];
    const many = (n) => Array.from({ length: n }, (_, i) => fight(5000 - i, i * MIN));
    const p = await open({ answers: { history_list: ({ limit }, d) => (limits.push(limit), { ...structuredClone(d.history_list), fights: many(Math.min(limit, 950)), runs: [] }) } });
    assert.equal(p.text("more"), "Show 400 olderShow all 950");
    p.press("Show 400 older", "more");
    await flush();
    assert.equal(p.text("count"), "800 of 950");
    assert.equal(p.text("more"), "Show all 950", "that's all there are");
    p.press("Show all 950", "more");
    await flush();
    assert.deepEqual([p.text("count"), p.text("more")], ["950", "Newest 400 only"]);
    p.press("Newest 400 only", "more");
    await flush();
    assert.deepEqual(limits, [400, 800, 1350, 400]);
    p.tab("pvp");
    assert.equal(p.text("more"), "");
  },

  async "a list that's full says so under it, with a way to its setting"() {
    const opened = [];
    const p = await open({ settings: (tab) => opened.push(tab), change: (d) => Object.assign(d.history_list, { bosses: 500, others: 500 }) });
    assert.match(p.lines().at(-1), /^The history is full for boss fights and other fights\. It keeps 500 of each, and the oldest goes with each new one\. It can keep more: Settings, General, History keeps\.\|Open settings$/);
    p.press("Open settings", "list");
    assert.deepEqual(opened, ["general"]);
    const most = await open({ settings: () => {}, change: (d) => Object.assign(d.history_list, { others: 5000, keep: 5000 }) });
    assert.match(most.lines().at(-1), /^The history is full for other fights\. It keeps 5,000 of each, and the oldest goes with each new one\.$/);
    assert.ok(!/full/.test((await open()).lines().at(-1)));
  },

  async "nothing to show: each tab says what will be there, alone, and there's nothing to clear"() {
    const p = await open({ change: (d) => { Object.assign(d.history_list, { fights: [], runs: [], total: 0 }); d.pvp_list.sessions = []; d.dummy_runs.runs = []; } });
    for (const [tab, what] of [["all", "No fights yet"], ["runs", "No dungeon runs yet"], ["raids", "No raid fights yet"], ["bosses", "No boss fights yet"], ["pvp", "No PvP yet"], ["dummy", "No dummy runs yet"]]) {
      p.tab(tab);
      assert.deepEqual([p.text("empty-what"), p.$("empty").hidden, p.$("heads").hidden, p.$("list").hidden, p.text("count")], [what, false, true, true, ""], tab);
      assert.match(p.text("empty-why"), /\.$/);
      assert.equal(p.$("side").hidden, tab !== "dummy", "dummy mode is turned on there");
    }
    assert.equal(p.$("clear").disabled, true);
    // None in the newest isn't none at all.
    const q = await open({ tab: "raids", change: (d) => (d.history_list.fights = d.history_list.fights.slice(0, 3)) });
    assert.equal(q.text("empty-what"), "No raid fights in the newest 3");
  },

  async "it waits before the first has come, says when it can't be read, and is there once it can"() {
    let fails = true;
    const p = await open({ tab: "runs", answers: { history_list: (_, d) => (fails ? Promise.reject("made up") : structuredClone(d.history_list)) } });
    assert.ok(p.$("list").all().some((n) => n.classList.contains("gk-wait")));
    assert.equal(p.$("said").hidden, false);
    assert.equal(p.root.querySelectorAll("#tabs [data-tab]").find((b) => b.getAttribute("aria-selected") === "true").dataset.tab, "runs");
    fails = false;
    await p.poll();
    assert.deepEqual([p.$("said").hidden, p.lines().length], [true, 7]);
    // What was read stays when a later one can't be.
    fails = true;
    await p.poll();
    assert.deepEqual([p.$("said").hidden, p.lines().length], [false, 7]);
  },

  async "read again: drawn only when something's new, also in a history that's full; what's picked stays"() {
    const p = await open();
    p.row("f18").click();
    const were = p.rows();
    await p.poll();
    assert.ok(p.rows().every((li, i) => li === were[i]));
    // One in, one out: as many as before.
    p.data.history_list.fights = [fight(21, MIN), ...p.data.history_list.fights.slice(0, -1)];
    await p.poll();
    assert.match(p.lines()[1], /Training Mob/);
    assert.deepEqual(p.picked(), ["f18"]);
  },

  async "a run cleared after its last fight was listed shows it, and so does a fight that's put right"() {
    const p = await open({ change: (d) => Object.assign(d.history_list.runs[1], { clear_s: null, best_clear: false }) });
    const run = "r" + (NOW - 20 * MIN);
    const line = (key) => p.row(key).children.map((c) => c.textContent).join("|");
    assert.match(line(run), /Dungeon One\|\|3\|6:40\|/);
    Object.assign(p.data.history_list.runs[1], { clear_s: 1204, best_clear: true });
    await p.poll();
    assert.match(line(run), /Dungeon One\|Cleared\|3\|20:04\|/);
    // The newest fight, then an older one: a summon's owner turned up.
    p.data.history_list.fights[0].my_dps = 99900;
    await p.poll();
    assert.match(line("f20"), /\|99\.9K\|/);
    assert.match(p.side(), /99\.9KYour DPS/);
    p.data.history_list.fights[6].my_dps = 88800;
    await p.poll();
    assert.match(line("f14"), /\|88\.8K\|/);
  },

  async "a run over midnight: its fights of the evening say their day, and every hour has its date"() {
    const p = await open({ change: (d) => {
      const night = new Date(2026, 11, 29, 0, 10).getTime();
      Object.assign(d.history_list, { fights: [boss(20, NOW - night, "kill", { run: 0, dungeon: ONE }), fight(19, NOW - night + 20 * MIN, { run: 0, dungeon: ONE }), fight(18, NOW - night + 90 * MIN)], runs: [theRun(ONE, 19, 20, night - 25 * MIN, night)], total: 3 });
    } });
    const evening = new Date(2026, 11, 28, 23, 50).getTime();
    assert.deepEqual(p.lines().map((l) => l.split("|")[1] || l), ["Today", "Dungeon One", "Made-up Boss", "Training MobYesterday", "Yesterday", "Training Mob"]);
    assert.equal(p.row("f19").children[0].title, `Yesterday, ${hour(evening)}`);
    p.rows()[1].click();
    assert.ok(p.side().includes(`Yesterday, ${hour(evening - 5 * MIN)} to ${hour(evening + 20 * MIN)}`), p.side());
    p.rows()[1].click();
    for (const tab of ["all", "pvp", "dummy"]) {
      p.tab(tab);
      for (const li of p.rows().filter((n) => n.dataset.key)) assert.match(li.children[0].title, /^(Today|Yesterday|\w+day \d+ \w+), \d/, `${tab} ${li.textContent}`);
    }
  },

  async "a boss that's in both tables of the panel keeps the keys in the one that was clicked"() {
    const p = await open();
    const keys = () => p.$("side").querySelectorAll("tr").map((tr) => tr.dataset.key).filter(Boolean);
    assert.equal(new Set(keys()).size, keys().length, keys().join());
    const row = p.$("side").querySelectorAll(".hs-bosses tr").find((tr) => tr.dataset.key && /Wipe/.test(tr.textContent));
    row.focus();
    row.click();
    assert.ok(p.doc.activeElement.closest(".hs-bosses"));
    assert.equal(p.doc.activeElement.dataset.key, "b20");
  },

  async "yours isn't known in any: the party's stands in its column"() {
    const p = await open({ change: (d) => d.history_list.fights.forEach((f) => (f.my_dps = null)) });
    assert.ok(p.$("scroll").classList.contains("hs-not-me"));
    assert.match(p.side(), /LengthParty.*Wipe 18%2:31163\.0K/);
    assert.ok(!(await open()).$("scroll").classList.contains("hs-not-me"));
  },

  async "clearing asks at the foot, with how many go; Keep, or six seconds, keep them"() {
    const p = await open();
    p.asked();
    p.$("clear").click();
    assert.deepEqual([p.$("foot").hidden, p.$("clear-ask").hidden, p.text("clear-yes")], [true, false, "Clear 950"]);
    assert.ok(p.doc.activeElement === p.$("clear-no"), "the keys are on what does nothing");
    p.$("clear-no").click();
    assert.ok(p.doc.activeElement === p.$("clear"));
    p.$("clear").click();
    p.later();
    assert.deepEqual([p.$("foot").hidden, p.$("clear-ask").hidden], [false, true]);
    assert.deepEqual(p.asked(), []);
    p.$("clear").click();
    p.$("clear-yes").click();
    await flush();
    assert.deepEqual(p.asked().filter((c) => !reads(c)), [["clear_history", null]]);
  },

  async "the tries give way where the panel is full, the one picked stays, and it says how many"() {
    const p = await open({ change: (d) => (d.history_list.fights = Array.from({ length: 12 }, (_, i) => boss(40 - i, i * MIN, "kill"))) });
    const side = p.$("side");
    const tries = () => side.querySelectorAll(".hs-tries tr").slice(1);
    assert.equal(tries().length, 12);
    let room = 200;
    Object.defineProperty(side, "clientHeight", { get: () => room });
    Object.defineProperty(side, "scrollHeight", { get: () => 100 + 20 * tries().length });
    Part.prototype.offsetHeight = 20;
    p.row("f30").click();
    assert.deepEqual(tries().map((tr) => tr.dataset.key), ["t40", "t39", "t38", "t37", "t30"]);
    assert.match(p.side(), /You against this bossthe last 4 and this one, of 12/);
    // A newer one picked: they're the newest, without a gap.
    p.row("f38").click();
    assert.match(p.side(), /You against this bossthe last 5 of 12/);
    // Hardly any room: the one picked at the least, and no scroll bar for the sake of two more.
    room = 130;
    p.row("f30").click();
    assert.deepEqual(tries().map((tr) => tr.dataset.key), ["t30"]);
    assert.match(p.side(), /You against this bossthis one of 12/);
    p.row("f40").click();
    assert.match(p.side(), /You against this bossthe last of 12/);
    delete Part.prototype.offsetHeight;
  },

  async "their note may take a line of its own: a row more goes for it"() {
    const p = await open({ change: (d) => (d.history_list.fights = Array.from({ length: 12 }, (_, i) => boss(40 - i, i * MIN, "kill"))) });
    const side = p.$("side");
    const tries = () => side.querySelectorAll(".hs-tries tr").slice(1);
    Object.defineProperty(side, "clientHeight", { get: () => 200 });
    Object.defineProperty(side, "scrollHeight", { get: () => 100 + 20 * tries().length + (side.querySelectorAll(".hs-beside").every((n) => n.hidden) ? 0 : 15) });
    Part.prototype.offsetHeight = 20;
    p.row("f40").click();
    assert.equal(tries().length, 4);
    assert.match(p.side(), /You against this bossthe last 4 of 12/);
    delete Part.prototype.offsetHeight;
  },

  async "no brackets round any word, title or label, in any tab or state"() {
    const words = [];
    const look = (p) => { for (const n of p.root.all()) words.push(n.title, n.getAttribute("aria-label"), n.getAttribute("placeholder"), ...n.kids.filter((k) => typeof k === "string")); };
    const p = await open({ settings: () => {}, change: (d) => Object.assign(d.history_list, { others: 500 }) });
    for (const tab of ["all", "runs", "raids", "bosses", "pvp", "dummy"]) {
      p.tab(tab);
      look(p);
      for (const key of p.rows().map((li) => li.dataset.key).filter(Boolean)) {
        const li = p.row(key);
        if (li) li.click();
        await flush();
        look(p);
      }
    }
    p.$("side").querySelector(".hs-next-label").click();
    look(p);
    assert.ok(words.length > 2000);
    for (const t of words) if (t) assert.ok(!/\[[^\]]*\]/.test(t), t);
    assert.ok(!words.some((t) => /undefined|NaN|null/.test(t || "")), words.find((t) => /undefined|NaN|null/.test(t || "")));
  },
});
