// The fight history, a page of the launcher: fights by day, dungeon runs (open one for its
// fights), raids, bosses only, PvP sessions, or training dummy runs; and beside the list what's
// picked in it, or the newest. Clicking a fight shows it on the meter; right-clicking opens its
// analysis. Dummy runs: click one for its skill intervals, two to compare them.

const POLL_MS = 2000;

let tab = "all";
// The tab it was on, should the launcher have let the page go since (for this run of the app).
const TAB_KEY = "history-tab";
try {
  tab = sessionStorage.getItem(TAB_KEY) || tab;
} catch {
  // Not remembered, then.
}
let lastKey = "";
// Dungeon runs shown open (by when they started). The newest starts open.
const openRuns = new Set();
let runsSeen = false;

// ---------------------------------------------------------------- words

// A share of a boss's HP: 72.9%, 0.4%. In a row, where its place is short: 73%, 0.4%.
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const shortPct = (x) => (x * 100 < 9.95 ? pct(x) : `${Math.round(x * 100)}%`);
const count = (n) => n.toLocaleString("en-US");
const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const sum = (list, of) => list.reduce((n, x) => n + of(x), 0);

// Raids are what the game calls Sanctuaries (Abyssal Forge: Ludra…).
const RAID_KIND = "Sanctuary";
const isRaid = (place) => !!place && place.kind === RAID_KIND;
// What a place is: Raid, Conquest.
const kindOf = (place) => [isRaid(place) ? "Raid" : place.kind, place.mode].filter(Boolean).join(", ");

// A mob the app has no name for comes as "Unknown".
const named = (f) => !!f.target && f.target !== "Unknown";
const nameOf = (f) => (named(f) ? f.target : "Unnamed");
const nameTitle = (f) => (named(f) ? f.target : `Its name isn't known${f.target_type != null ? ` (mob ${f.target_type})` : ""}`);

// The day over its fights: Today, Yesterday, Saturday 27 December (as this PC writes a day, as
// on every page).
const inWords = (d, how) => d.toLocaleDateString([], how);
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
function dayName(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(ms, now)) return "Today";
  if (sameDay(ms, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return "Yesterday";
  return inWords(d, { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
// The hour of today, the day of any other: 21:04, 27 Dec.
const shortWhen = (ms) => (sameDay(ms, Date.now()) ? timeOfDay(ms) : inWords(new Date(ms), { day: "numeric", month: "short" }));
const whole = (ms) => `${dayName(ms)}, ${timeOfDay(ms)}`;

// ---------------------------------------------------------------- parts of the page

const sign = (name, more) => GCKit.icon(name, more);
const HERE = { all: "fights", runs: "fights", raids: "fights", bosses: "fights", pvp: "pvp", dummy: "dummy" };

// Words cut with dots where there's no room, whole in their title (or in one that says more).
function cut(text, className = "", title = text) {
  const s = el("span", `gk-cut ${className}`.trim(), text);
  s.title = title;
  return s;
}

function cell(className, text, title) {
  const s = el("span", className, text);
  if (title) s.title = title;
  return s;
}

// A figure of a row, with a star before it if it's your best.
function starred(className, text, best) {
  const s = el("span", `${className}${best ? " best" : ""}`);
  if (best) {
    s.append(sign("star", "small gk-star"));
    s.title = best;
  }
  s.append(text);
  return s;
}

function button(text, className, act, { key, icon, title } = {}) {
  const b = el("button", `gk-btn ${className}`.trim());
  b.type = "button";
  b.dataset.key = key || text;
  if (icon) b.append(sign(icon));
  b.append(icon ? el("span", "", text) : text);
  if (title) b.title = title;
  b.addEventListener("click", act);
  return b;
}

// A figure standing free: the number, its word, the lesser figure that goes with it.
function fig(value, word, small, { className = "", title } = {}) {
  const f = el("div", `gk-fig ${className}`.trim());
  f.append(el("b", "", value), cut(word, "", title || word));
  if (small) f.append(Object.assign(el("small", "", small), { title: title || small }));
  return f;
}

function figs(...list) {
  const box = el("div", "gk-figs hs-figs");
  box.append(...list.filter(Boolean));
  return box;
}

// A share as a thin bar, 0 to 1.
function meter(share, colour) {
  const m = el("span", "gk-meter");
  const i = el("i");
  i.style.setProperty("--at", String(Math.max(0, Math.min(1, share || 0)) * 100));
  if (colour) i.style.setProperty("--m", colour);
  m.append(i);
  return m;
}

const td = (text, className = "", title) => {
  const c = el("td", className);
  c.append(text);
  if (title) c.title = title;
  return c;
};

// `heads`: [word, class, title] each.
function table(className, heads, rows) {
  const t = el("table", `gk-table ${className}`);
  const top = el("thead");
  const line = el("tr");
  for (const [word, cls = "", title] of heads) {
    const h = el("th", cls, word);
    if (title) h.title = title;
    line.append(h);
  }
  top.append(line);
  const body = el("tbody");
  body.append(...rows);
  t.append(top, body);
  return t;
}

// A part of the side panel under its label; what stands beside the label is in its own letters.
function part(label, note, ...inside) {
  const p = el("section", "gk-part");
  const h = el("div", "gk-part-head");
  h.append(el("h3", "gk-label", label));
  const beside = el("span", "gk-note gk-cut hs-beside", note || "");
  beside.title = note || "";
  beside.hidden = !note;
  h.append(beside);
  p.append(h, ...inside.filter(Boolean));
  return Object.assign(p, { beside });
}

// What the side panel is about: what it is, its name, where, and when.
function headOf(label, name, title, where, when) {
  const h = el("div", "hs-head");
  const n = el("h2", "gk-title", name);
  n.title = title;
  h.append(el("p", "gk-label", label), n);
  if (where) h.append(cut(where, "gk-text"));
  h.append(cut(when, "gk-note"));
  return h;
}

// ---------------------------------------------------------------- the list's rows

// What's picked: "f" and a fight's number, "r" or "p" and when a run or a PvP session started;
// and the tab it was picked on. Not there on another tab: the newest of that is shown.
let picked = null;
let pickedOn = null;
// Kept with the runs that are open as the page is left, for when the launcher lets it go
// meanwhile or it moves to another window (carry.js).
const PICKED_KEY = "history-picked";
try {
  const was = JSON.parse(sessionStorage.getItem(PICKED_KEY));
  if (was) {
    [picked, pickedOn] = [was.picked, was.pickedOn];
    for (const run of was.runs) openRuns.add(run);
    runsSeen = !!was.seen;
  }
} catch {
  // As at the first time, then.
}
function keepPicked() {
  // (Never drawn, it knows of no more than what's there already.)
  if (!data) return;
  try {
    sessionStorage.setItem(PICKED_KEY, JSON.stringify({ picked, pickedOn, runs: [...openRuns], seen: runsSeen }));
  } catch {
    // Not remembered, then.
  }
}
// Whose the side panel is, and the rows by the same keys.
let shown = null;
const rows = new Map();
let newest = null;

const keyOf = { fight: (f) => `f${f.index}`, run: (r) => `r${r.started_ms}`, pvp: (s) => `p${s.started_us}` };

function row(key, className, click, menu) {
  const li = el("li", `${className} gk-r gk-pick`);
  li.dataset.key = key;
  li.tabIndex = -1;
  li.addEventListener("click", click);
  li.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (menu) menu();
  });
  rows.set(key, li);
  return li;
}

// Two rows change as another is picked, not the whole list.
function pick(key) {
  picked = key;
  pickedOn = tab;
  mark();
}

function mark() {
  if (tab === "dummy") {
    shown = null;
    drawSide(false);
    return;
  }
  const now = rows.has(picked) || (pickedOn === tab && about(picked)) ? picked : newest;
  const was = shown;
  shown = now;
  for (const key of new Set([was, now])) {
    const li = rows.get(key);
    if (!li) continue;
    li.setAttribute("aria-selected", String(key === now));
    // (Tab goes to the one that's picked, the arrows from there.)
    li.tabIndex = key === now ? 0 : -1;
  }
  if (!rows.has(now) && rows.size) rows.values().next().value.tabIndex = 0;
  drawSide(was !== now);
}

const openAnalysis = (fight, run) => invoke("open_analysis", { fight, run, player: null }).catch(() => {});
const showFight = (f) => invoke("show_fight", { index: f.index }).catch(() => {});
function clickFight(f) {
  showFight(f);
  pick(keyOf.fight(f));
}

// How it ended. A wipe says how far it got: the boss's lowest HP.
function result(f, best) {
  if (f.end === "kill") return el("span", "gk-ok", "Kill");
  if (f.end !== "wipe") return el("span", "");
  const s = starred("gk-bad", `Wipe${f.low_hp != null ? ` ${shortPct(f.low_hp)}` : ""}`, best && f.best_try && "Your best wipe against this boss: it got lowest");
  if (!s.title) s.title = f.low_hp != null ? `The boss had ${pct(f.low_hp)} of its HP left` : "How much HP the boss had left isn't known";
  return s;
}

const SUMMARY_ONLY = "Only its summary was kept (before 0.42.0 the newest 50 had more), so it shows on the meter but has no analysis.";
const dpsOf = (n) => (n != null ? fmt(n) : "–");

// `run`: the run it's listed under, if it is.
function fightItem(f, run) {
  const li = row(keyOf.fight(f), `fight-item${run ? " hs-in-run" : ""}${f.target_boss ? "" : " gk-low"}`, () => clickFight(f), () => openAnalysis(f.index, null));
  const what = el("span", "gk-with");
  what.append(f.target_boss ? sign("crown", "small hs-crown") : el("span", "hs-no-crown"), cut(nameOf(f), "", nameTitle(f)));
  if (!f.has_details) {
    const no = el("span", "hs-summary");
    no.title = SUMMARY_ONLY;
    no.append(sign("info", "small"));
    what.append(no);
  }
  const who = el("span", "who hs-who");
  who.append(what);
  // Where it was: a run over it says so already. (Its day, if that isn't the run's own: a run
  // stands under the day it ended.)
  if (!run && f.dungeon) who.append(cut(f.dungeon.name, "gk-note hs-where", [f.dungeon.name, kindOf(f.dungeon)].filter(Boolean).join(", ")));
  if (run && !sameDay(f.ended_ms, endOf(run))) who.append(cut(dayName(f.ended_ms), "gk-note hs-where"));
  li.append(
    cell("gk-num left", timeOfDay(f.ended_ms), whole(f.ended_ms)),
    who,
    result(f, true),
    cell("gk-num hs-deaths", f.deaths ? String(f.deaths) : "", f.deaths ? plural(f.deaths, "death") : ""),
    starred("gk-num", clock(f.duration_s), f.fastest && "Your fastest kill of this boss"),
    f.my_dps != null ? starred("gk-num main hs-you", fmt(f.my_dps), f.best_dps && "Your best DPS against this boss") : cell("gk-num hs-you", "–", "Which of its players was you isn't known"),
    cell("gk-num hs-party", fmt(f.total_dps)),
    cell("gk-num hs-players", String(f.players)),
  );
  li.title = "Click: show it on the meter. Right-click: its analysis";
  return li;
}

const fightsOf = (run) => data.fights.filter((f) => f.run != null && data.runs[f.run] === run);
const deathsOf = (fights) => sum(fights, (f) => f.deaths || 0);
// The whole party's, over the time spent fighting (as the app reckons yours).
const partyDps = (run) => (run.fight_s > 0 ? run.total_damage / run.fight_s : 0);
const endOf = (run) => run.ended_ms ?? run.started_ms;

// Each stage's time, your fastest of this dungeon and mode marked.
const stageTitle = (run, k) => `Stage ${k + 1}: ${clock(run.stages[k])}${run.best_stages[k] ? ", your fastest" : ""}`;

function runItem(run) {
  const open = openRuns.has(run.started_ms);
  const li = row(keyOf.run(run), "run-item gk-over", () => {
    if (open) openRuns.delete(run.started_ms);
    else openRuns.add(run.started_ms);
    [picked, pickedOn] = [keyOf.run(run), tab];
    draw(true);
  }, () => openAnalysis(null, [run.first, run.last]));
  li.setAttribute("aria-expanded", String(open));
  const who = el("span", "gk-with who");
  who.append(sign("right", "small turns"), cut(run.place.name));
  const deaths = deathsOf(fightsOf(run));
  // Its clear time, or the time spent in its fights.
  const length = run.clear_s != null
    ? starred("gk-num", clock(run.clear_s), run.best_clear && "Your fastest clear of this dungeon and mode")
    : cell("gk-num hs-fought", clock(run.fight_s), "The time spent in its fights: the game didn't say it was cleared");
  const under = el("span", "hs-under gk-note");
  const facts = (...more) => [kindOf(run.place), ...more, run.bosses ? plural(run.bosses, "boss", "bosses") : "", plural(run.players, "player")].filter(Boolean).join(", ");
  under.append(cut(facts(), "hs-what", facts(plural(run.fights, "fight"))));
  if (run.stages.length) {
    const stages = el("span", "hs-stages");
    stages.append(el("span", "", "Stages"), ...run.stages.map((s, k) => Object.assign(starred("gk-num", clock(s), run.best_stages[k]), { title: stageTitle(run, k) })));
    under.append(stages);
  }
  li.append(
    cell("gk-num left", timeOfDay(endOf(run)), whole(endOf(run))),
    who,
    run.clear_s != null ? el("span", "gk-ok", "Cleared") : el("span", ""),
    cell("gk-num hs-deaths", deaths ? String(deaths) : "", deaths ? plural(deaths, "death") : ""),
    length,
    cell(run.my_dps != null ? "gk-num main hs-you" : "gk-num hs-you", dpsOf(run.my_dps), "Your DPS over the time spent in its fights"),
    cell("gk-num hs-party", fmt(partyDps(run))),
    cell("gk-num hs-players", String(run.players)),
    under,
  );
  li.title = "Click: show or hide its fights. Right-click: the run's analysis";
  return li;
}

const rivals = (s) => s.opponents.slice(0, 3).map((o) => o.name).join(", ") + (s.opponents.length > 3 ? ` +${s.opponents.length - 3}` : "") || "Nobody known";

function pvpItem(s) {
  const li = row(keyOf.pvp(s), "run-item pvp", () => pick(keyOf.pvp(s)));
  li.append(
    cell("gk-num left", timeOfDay(s.started_us / 1000), whole(s.started_us / 1000)),
    cut(rivals(s), "who", s.opponents.map((o) => o.name).join(", ") || "Nobody known"),
    cell("gk-num main", String(s.kills)),
    cell("gk-num", String(s.deaths)),
    cell("gk-num", clock((s.ended_us - s.started_us) / 1e6)),
    cell("gk-num", fmt(s.dealt)),
    cell("gk-num hs-taken", fmt(s.taken)),
  );
  return li;
}

// ---------------------------------------------------------------- the side panel

function about(key) {
  if (!key || !data) return null;
  const id = Number(key.slice(1));
  if (key[0] === "f") return data.fights.find((f) => f.index === id);
  if (key[0] === "r") return data.runs.find((r) => r.started_ms === id);
  return [data.pvp.current, ...data.pvp.sessions].find((s) => s && s.started_us === id);
}

// A table whose last rows go where the panel has no room for them (two lists that scroll don't
// stand beside each other): `say` tells how many are left. Fills itself in fit().
let fitting = null;

// Goes to a fight's row from the side panel, as a click on it would.
function goTo(f) {
  const run = f.run != null ? data.runs[f.run] : null;
  if (run && tab !== "bosses" && !openRuns.has(run.started_ms) && rows.has(keyOf.run(run))) {
    openRuns.add(run.started_ms);
    [picked, pickedOn] = [keyOf.fight(f), tab];
    draw(true);
  }
  clickFight(f);
  see(rows.get(keyOf.fight(f)));
}

// Scrolls the list till a row is in sight.
function see(li) {
  if (li) GCKit.show($("scroll"), li);
}

function pickRow(key, on, act) {
  const tr = el("tr", "gk-pick");
  tr.tabIndex = 0;
  tr.dataset.key = key;
  tr.setAttribute("aria-selected", String(on));
  tr.addEventListener("click", act);
  return tr;
}

// Every fight against the same boss in the list, newest first.
const against = (f) => data.fights.filter((x) => x === f || (x.target_boss && (f.target_type != null ? x.target_type === f.target_type : named(f) && x.target === f.target)));

function youAgainst(f) {
  const all = against(f);
  const older = data.total > data.fights.length ? ` That's in the newest ${count(data.fights.length)} fights: Attempts counts every one.` : "";
  if (all.length < 2) return part("You against this boss", "", el("p", "gk-text", `The only fight against it here.${older}`));
  const kills = all.filter((x) => x.end === "kill");
  const wipes = all.filter((x) => x.end === "wipe");
  const said = el("p", "gk-text hs-tally");
  const lows = wipes.map((x) => x.low_hp).filter((x) => x != null);
  const facts = [
    [String(kills.length), kills.length === 1 ? " kill" : " kills"],
    [String(wipes.length), wipes.length === 1 ? " wipe" : " wipes"],
    ...(kills.length ? [["fastest ", clock(Math.min(...kills.map((x) => x.duration_s)))]] : []),
    ...(lows.length ? [["best try ", pct(Math.min(...lows)), " left"]] : []),
  ];
  facts.forEach((words, i) => {
    if (i) said.append(", ");
    for (const w of words) said.append(/^\d/.test(w) ? el("b", "gk-n", w) : w);
  });
  said.append(".");
  if (older) said.append(el("span", "gk-note", older));
  const mine = all.some((x) => x.my_dps != null);
  const list = all.map((x) => {
    const tr = pickRow(`t${x.index}`, x === f, () => goTo(x));
    const left = x.end === "wipe" && x.low_hp != null ? meter(x.low_hp, "var(--bad)") : "";
    tr.append(td(shortWhen(x.ended_ms), "left", whole(x.ended_ms)), wordTd(result(x)), td(left, "hs-hp"), td(clock(x.duration_s)), td(dpsOf(mine ? x.my_dps : x.total_dps), "main"));
    return tr;
  });
  const p = part("You against this boss", "", said, wide(table("hs-tries", [["When", "left"], ["Result", "left"], ["", "hs-hp"], ["Length"], mine ? ["You", "", "Your DPS"] : ["Party", "", "The party's DPS"]], list)));
  // (An older one that's picked stays when those before it go.)
  const place = all.indexOf(f);
  const which = (n) => (place < n ? (n > 1 ? `the last ${n} of` : "the last of") : n > 1 ? `the last ${n - 1} and this one, of` : "this one of");
  fitting = { rows: list, say: (n) => sayBeside(p, n < list.length ? `${which(n)} ${list.length}` : "") };
  return p;
}

const wordTd = (word) => {
  const c = td(word, "text");
  c.title = word.title;
  return c;
};
// (To the panel's edges.)
function wide(t) {
  const box = el("div", "hs-wide");
  box.append(t);
  return box;
}
function sayBeside(p, text) {
  p.beside.textContent = p.beside.title = text;
  p.beside.hidden = !text;
}

// A run's bosses in the order they were fought; `at`, the fight that's on show; `fits`, whether
// it gives way where the panel is full.
function bossesOf(run, at, fits) {
  const fights = fightsOf(run).filter((f) => f.target_boss).reverse();
  if (!fights.length) return null;
  // (A key of its own: the same fight may be in the table of tries over it.)
  const list = fights.map((f) => {
    const tr = pickRow(`b${f.index}`, f === at, () => goTo(f));
    const who = el("td", "who");
    who.append(cut(nameOf(f), "", nameTitle(f)));
    tr.append(who, wordTd(result(f)), td(clock(f.duration_s)), td(dpsOf(f.my_dps), "main hs-roomy"));
    return tr;
  });
  const p = part(at ? "Bosses of this run" : "Its bosses", "", wide(table("hs-bosses", [["Boss", "left"], ["Result", "left"], ["Length"], ["You", "hs-roomy", "Your DPS"]], list)));
  if (fits) fitting = { rows: list, say: (n) => sayBeside(p, n < list.length ? `the first ${n > 1 ? `${n} ` : ""}of ${list.length}` : "") };
  return p;
}

function tags(...list) {
  const made = list.filter(([on]) => on).map(([, className, text, star]) => {
    const t = el("span", `gk-tag ${className}`);
    if (star) t.append(sign("star", "small"));
    t.append(text);
    return t;
  });
  if (!made.length) return null;
  const box = el("div", "gk-chips");
  box.append(...made);
  return box;
}

function fightSide(f) {
  const run = f.run != null ? data.runs[f.run] : null;
  const its = run ? fightsOf(run) : [];
  const nth = run ? `, fight ${its.length - its.indexOf(f)} of ${its.length} in its run` : "";
  const place = f.dungeon || (run && run.place);
  const buttons = el("div", "gk-chips");
  const open = button("Open analysis", "primary", () => openAnalysis(f.index, null), { icon: "chart" });
  open.disabled = !f.has_details;
  buttons.append(open, button("Show on the meter", "", () => showFight(f)));
  const alone = f.players === 1;
  return [
    headOf(f.target_boss ? "Boss fight" : "Fight", nameOf(f), nameTitle(f), place ? [place.name, kindOf(place)].filter(Boolean).join(", ") : "", whole(f.ended_ms) + nth),
    tags(
      [f.end === "kill", "ok", "Kill"],
      [f.end === "wipe", "bad", f.low_hp != null ? `Wipe at ${pct(f.low_hp)}` : "Wipe"],
      [f.best_dps, "gold", "Your best DPS on it", true],
      [f.fastest, "gold", "Your fastest kill", true],
      [f.best_try, "gold", "Your best try", true],
    ),
    figs(
      f.my_dps != null && fig(fmt(f.my_dps), "Your DPS", alone || !(f.total_dps > 0) ? "" : `${Math.round((f.my_dps / f.total_dps) * 100)}% of all`),
      (!alone || f.my_dps == null) && fig(fmt(f.total_dps), "Party DPS", plural(f.players, "player")),
      f.total_damage > 0 && fig(fmt(f.total_damage), "Damage", "", { className: alone || f.my_dps == null ? "" : "hs-roomy" }),
      fig(clock(f.duration_s), "Length", f.deaths ? plural(f.deaths, "death") : "no deaths"),
    ),
    buttons,
    f.has_details ? null : el("p", "gk-text", SUMMARY_ONLY),
    f.target_boss ? youAgainst(f) : null,
    // The rest of its run: under a mob's few words, or where there's room for both.
    run ? roomy(bossesOf(run, f, !f.target_boss), f.target_boss) : null,
  ];
}

const roomy = (n, only) => {
  if (n && only) n.className += " hs-roomy";
  return n;
};

function runSide(run) {
  const fights = fightsOf(run);
  const cleared = run.clear_s != null;
  const buttons = el("div", "gk-chips");
  buttons.append(button("Open run analysis", "primary", () => openAnalysis(null, [run.first, run.last]), { icon: "chart" }));
  const longest = Math.max(...run.stages, 1);
  const stages = el("div", "hs-bars");
  run.stages.forEach((s, k) => {
    const best = run.best_stages[k];
    const time = starred("gk-num", clock(s), best && stageTitle(run, k));
    stages.append(el("span", "", `Stage ${k + 1}`), meter(s / longest), time);
  });
  const its = `in ${plural(run.fights, "fight")}`;
  const over = `Over the time spent in its ${run.fights === 1 ? "fight" : plural(run.fights, "fight")}`;
  return [
    headOf(isRaid(run.place) ? "Raid run" : "Dungeon run", run.place.name, run.place.name, kindOf(run.place), `${whole(run.started_ms)}${run.ended_ms != null ? ` to ${timeOfDay(run.ended_ms)}` : ""}`),
    tags([cleared, "ok", "Cleared"], [run.best_clear, "gold", "Your fastest clear", true]),
    figs(
      cleared ? fig(clock(run.clear_s), "Clear time", `${clock(run.fight_s)} fought`, { title: `${clock(run.fight_s)} of it was spent in its fights` }) : fig(clock(run.fight_s), "In fights"),
      run.my_dps != null ? fig(fmt(run.my_dps), "Your DPS", its, { title: over }) : fig(fmt(partyDps(run)), "Party DPS", its, { title: over }),
      fig(fmt(run.total_damage), "Damage", plural(run.players, "player")),
      fig(String(run.fights), run.fights === 1 ? "Fight" : "Fights", deathsOf(fights) ? plural(deathsOf(fights), "death") : "no deaths", { className: "hs-roomy" }),
    ),
    buttons,
    run.stages.length ? part("Stages", "", stages) : null,
    bossesOf(run, null, true),
  ];
}

function pvpSide(s) {
  const live = s === data.pvp.current;
  const secs = (s.ended_us - s.started_us) / 1e6;
  const list = s.opponents.map((o) => {
    const tr = el("tr");
    const who = el("td", "who");
    who.append(cut(o.name, "", `${o.name}: dealt ${fmt(o.dealt)}, taken ${fmt(o.taken)}, burst ${fmt(o.burst)}`));
    tr.append(who, td(fmt(o.dealt), "main"), td(fmt(o.taken), "hs-spare"), td(fmt(o.burst), "hs-spare"), td(o.deaths ? `${o.kills} of ${o.deaths}` : "", "", o.deaths ? `Died ${o.deaths === 1 ? "once" : `${o.deaths} times`}, ${o.kills} by your hand` : ""));
    return tr;
  });
  const last = s.last_killer ? el("p", "gk-text", "Last killed by ") : null;
  if (last) last.append(el("b", "", s.last_killer), ".");
  return [
    headOf(live ? "PvP, going on now" : "PvP session", rivals(s), s.opponents.map((o) => o.name).join(", ") || "Nobody known", "", whole(s.started_us / 1000)),
    figs(
      fig(String(s.kills), s.kills === 1 ? "Kill" : "Kills"),
      fig(String(s.deaths), s.deaths === 1 ? "Death" : "Deaths"),
      fig(clock(secs), "Length"),
      fig(fmt(s.dealt), "Dealt"),
      fig(fmt(s.taken), "Taken"),
    ),
    last,
    list.length ? part("Who you fought", plural(list.length, "player"), wide(table("hs-rivals", [["Player", "left"], ["Dealt"], ["Taken", "hs-spare"], ["Burst", "hs-spare", "The most damage you did them in 5 seconds"], ["Kills", "", "Of the times they died, how many you landed the killing blow"]], list))) : null,
  ];
}

// `turned`: it's about something else than before.
function drawSide(turned) {
  const side = $("side");
  fitting = null;
  const it = tab === "dummy" ? null : about(shown);
  const parts = !data ? [] : tab === "dummy" ? dummySide(data.dummy) : !it ? [] : shown[0] === "f" ? fightSide(it) : shown[0] === "r" ? runSide(it) : pvpSide(it);
  side.hidden = !parts.length;
  GCKit.keep(side, () => side.replaceChildren(...parts.filter(Boolean)));
  if (turned) side.scrollTop = 0;
  fit();
}

// One row at the least; the one that's picked stays.
const LEAST = 1;
function fit() {
  if (!fitting) return;
  const side = $("side");
  const list = [...fitting.rows];
  const high = list[0].offsetHeight;
  // (Twice at the most: the note of how many are left may take a line of its own.)
  for (let round = 0; round < 2; round += 1) {
    const over = side.scrollHeight - side.clientHeight;
    if (over <= 0) return;
    let go = Math.min(list.length - LEAST, Math.ceil(over / high));
    for (let i = list.length - 1; i >= 0 && go > 0; i -= 1) {
      if (list[i].getAttribute("aria-selected") === "true") continue;
      list[i].remove();
      list.splice(i, 1);
      go -= 1;
    }
    fitting.say(list.length);
  }
}

let data = null;

// ---------------------------------------------------------------- dummy runs

// Dummy mode's settings, each label's average, the runs, and two of them compared (click two;
// the older is the baseline).
let two = [];
// A label is being typed (for the runs to come, or for one): nothing's drawn under it
// meanwhile. `typed` keeps what the field has, as Enter does.
let naming = false;
let typed = () => {};

// The field for a label, in the place of `was` (the label as it's shown). Enter saves it; Esc,
// or a click elsewhere on the page, puts `was` back.
function labelField(label, was, save) {
  naming = true;
  const input = el("input", "gk-field dummy-rename");
  input.value = label || "";
  input.maxLength = 40;
  input.placeholder = "A label (empty for none)";
  input.setAttribute("aria-label", "Label");
  let over = false;
  const end = (keep, byKey) => {
    if (over) return;
    over = true;
    naming = false;
    input.replaceWith(was);
    // (The keys go on from where it was.)
    if (byKey) was.focus();
    const given = input.value.trim();
    if (keep && given !== (label || "")) save(given).then(load).catch(() => {});
  };
  typed = () => end(true);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      // (Else the same press opens it again: its button has the keys by now.)
      e.preventDefault();
      end(true, true);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      end(false, true);
    }
  });
  // (The keys gone to the launcher's menu or another window: it waits.)
  input.addEventListener("blur", () => setTimeout(() => document.hasFocus() && document.activeElement !== input && end(false)));
  // The run under it isn't clicked with it.
  for (const type of ["click", "contextmenu"]) input.addEventListener(type, (e) => e.stopPropagation());
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
  return input;
}

const lengthText = (s) => (s < 60 || s % 60 ? `${s} s` : `${s / 60} min`);

function settingRow(name, under, control) {
  const r = el("div", "gk-row");
  const n = el("span", "name", name);
  if (under) n.append(el("small", "", under));
  r.append(n, control);
  return r;
}

function dummyControls(d) {
  const box = el("div", "dummy-controls");
  const mode = el("button", "gk-switch", d.on ? "on" : "off");
  mode.type = "button";
  mode.dataset.key = "mode";
  mode.setAttribute("role", "switch");
  mode.setAttribute("aria-checked", String(d.on));
  mode.setAttribute("aria-label", "Dummy mode");
  mode.title = "Hitting a Training Scarecrow times a run and shows your pace against your best (the meter shows your damage only)";
  mode.addEventListener("click", () => invoke("set_dummy_mode", { on: !d.on }).then(load).catch(() => {}));
  const lengths = el("div", "gk-seg");
  lengths.setAttribute("role", "radiogroup");
  lengths.setAttribute("aria-label", "Run length");
  for (const s of d.lengths) {
    const b = el("button", "", lengthText(s));
    b.type = "button";
    b.dataset.value = String(s);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(s === d.run_s));
    b.title = `Runs of ${s} seconds from your first hit`;
    b.addEventListener("click", () => invoke("set_dummy_run_length", { seconds: s }).then(load).catch(() => {}));
    lengths.append(b);
  }
  const label = el("button", "gk-btn small hs-next-label");
  label.type = "button";
  label.dataset.key = "next-label";
  label.append(el("span", "gk-cut", d.label || "None"), sign("pencil", "small"));
  label.title = `${d.label ? `${d.label}. ` : ""}The label new runs get (a gear set, a rotation…), to compare runs by label`;
  label.addEventListener("click", () => {
    label.replaceWith(labelField(d.label, label, (given) => invoke("set_dummy_label", { label: given })));
  });
  box.append(settingRow("Dummy mode", "Times a run on a Training Scarecrow", mode), settingRow("Run length", "", lengths), settingRow("Label for new runs", "", label));
  return box;
}

// Each label's average DPS, over the clean runs of the length chosen.
function dummyLabels(d) {
  const by = new Map();
  for (const r of d.runs.filter((r) => r.run_s === d.run_s && r.clean)) {
    const k = r.label || "No label";
    const v = by.get(k) || { n: 0, sum: 0, best: 0 };
    v.n++;
    v.sum += r.dps;
    v.best = Math.max(v.best, r.dps);
    by.set(k, v);
  }
  if (by.size < 2) return [];
  const all = [...by].map(([k, v]) => [k, v, v.sum / v.n]).sort((a, b) => b[2] - a[2]);
  const head = el("span", "gk-label", "Average");
  head.title = `Each label's average DPS over its clean runs of ${lengthText(d.run_s)}`;
  return [head, ...all.map(([k, v, average], i) => {
    const s = el("span", `hs-average${i ? "" : " first"}`);
    s.append(cut(k), el("b", "gk-n", fmt(average)), el("span", "gk-note", plural(v.n, "run")));
    s.title = `${k}: ${plural(v.n, "clean run")} of ${lengthText(d.run_s)}, best ${fmt(v.best)}`;
    return s;
  })];
}

const signed = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`;
// (As good as the same is neither.)
const upDown = (x) => (Math.abs(x) < 0.05 ? "" : x > 0 ? "gk-ok" : "gk-bad");
const runName = (r) => `${r.label || "No label"}, ${shortWhen(r.ended_ms)}${sameDay(r.ended_ms, Date.now()) ? "" : ` ${timeOfDay(r.ended_ms)}`}`;

const skillCell = (name, id) => {
  const c = el("td", "who");
  c.append(cut(name || "Unnamed", "", name || `Its name isn't known (skill ${id})`));
  return c;
};

// ---- Skill intervals: a run's buttons (presses, gaps, cooldown, time sat ready) and idle
// time, alone or two runs side by side.
const ivSecs = (ms) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}s`);
const NO_CAST_DATA = "No cast data: it was saved before presses were kept.";
const IDLE = "No press for 1.5 s or more";

// What a button did in a run, for its cells: ready time, or its charges.
const readyText = (row) => (!row ? "–" : row.charges != null ? plural(row.charges, "charge") : ivSecs(row.ready_ms));
// "before": pressed before the run only, still cooling as it began.
const pressText = (row) => (!row ? "–" : row.unpressed ? "never" : row.pressed_before ? "before" : String(row.casts));

function oneRun(r) {
  const share = (n) => (r.hits ? `${Math.round((n / r.hits) * 100)}%` : "–");
  const iv = r.intervals;
  const head = el("div", "hs-head");
  const top = el("div", "gk-head");
  const name = el("h2", "gk-title", r.label || "No label");
  name.title = r.label || "No label";
  const end = el("span", "end");
  end.append(button("Delete", "small danger", () => ask(r), { key: "delete", title: "Delete this run (it asks first)" }));
  top.append(name, end);
  head.append(top, cut(`${whole(r.ended_ms)}, ${lengthText(r.run_s)}`, "gk-note"));
  const out = [
    head,
    r.clean ? null : warn(`Buffed by ${r.helpers.join(", ") || "someone"}: it doesn't compare fairly.`),
    figs(
      fig(fmt(r.dps), "DPS", `${fmt(r.damage)} in all`),
      fig(share(r.crits), "Crit"),
      fig(share(r.back), "Back"),
      fig(String(r.casts), "Casts"),
    ),
  ];
  if (!iv) return [...out, part("Skill intervals", "", el("p", "gk-text", NO_CAST_DATA))];
  const idle = el("p", "gk-text");
  idle.title = IDLE;
  idle.append(el("b", "gk-n", ivSecs(iv.idle_ms)), ` idle in ${plural(iv.idle_gaps || 0, "gap")}, longest gap `, el("b", "gk-n", ivSecs(iv.longest_gap_ms)));
  const list = iv.rows.map((row, i) => {
    const tr = el("tr");
    tr.append(skillCell(r.interval_names && r.interval_names[i], row.skill), td(pressText(row), "main"), td(ivSecs(row.avg_gap_ms)), td(row.cooldown_ms ? ivSecs(row.cooldown_ms) : "–"), td(readyText(row), "", row.cooldown_ms ? `Its cooldown: ${ivSecs(row.cooldown_ms)}` : ""));
    return tr;
  });
  return [...out, part("Skill intervals", "", idle, wide(table("hs-intervals", [["Skill", "left"], ["Presses"], ["Avg gap", "", "The average time between its presses"], ["Cooldown"], ["Sat ready", "", "The time it was ready and not pressed"]], list)))];
}

const warn = (text) => el("p", "gk-state warn hs-warn", text);

// The earlier run's figure, then the later one's: bare here, in full in the title.
function pairTd(f, x, y, className, title) {
  const c = el("td", className);
  c.append(f(x), sign("right", "small hs-then"), f(y));
  c.title = title;
  return c;
}
const bareSecs = (ms) => (ms == null ? "–" : (ms / 1000).toFixed(1));
const barePresses = (row) => (row ? String(row.unpressed || row.pressed_before ? 0 : row.casts) : "–");
const bareReady = (row) => (row && row.charges != null ? `×${row.charges}` : bareSecs(row && row.ready_ms));
const thenText = (f, x, y) => `${f(x)}, then ${f(y)}`;

// By damage, or by presses: one of them at a time, both where there's room.
const COMPARED_KEY = "history-compared";
let compared = "damage";
try {
  compared = sessionStorage.getItem(COMPARED_KEY) || compared;
} catch {
  // Not remembered, then.
}

function twoRuns(c, a, b) {
  const head = el("div", "hs-head hs-versus");
  head.append(el("h2", "gk-title", "Two runs compared"));
  for (const [word, r] of [["Later", b], ["Earlier", a]]) head.append(el("span", "gk-note", word), cut(runName(r)), cell("gk-num", fmt(r.dps)));
  const crits = `Crit rate ${pct(c.crit_rate_a)}, then ${pct(c.crit_rate_b)}. At the same rate the difference in crits is taken out: what's left is real.`;
  const diffs = figs(
    fig(signed(c.dps_pct), "DPS", "", { className: c.dps_pct >= 0 ? "ok" : "bad" }),
    fig(signed(c.luck_free_pct), "At the same crit rate", `crit ${Math.round(c.crit_rate_a * 100)}%, ${Math.round(c.crit_rate_b * 100)}%`, { className: c.luck_free_pct >= 0 ? "ok" : "bad", title: crits }),
  );
  diffs.className += " hs-two";
  const verdict = el("p", "gk-text hs-verdict", `${c.verdict.slice(0, 1).toUpperCase()}${c.verdict.slice(1)}.`);
  verdict.title = crits;
  const choice = el("div", "gk-seg hs-choice");
  choice.setAttribute("role", "radiogroup");
  choice.setAttribute("aria-label", "Compared by");
  for (const [value, word] of [["damage", "Damage by skill"], ["presses", "Skill intervals"]]) {
    const o = el("button", "", word);
    o.type = "button";
    o.dataset.value = value;
    o.setAttribute("role", "radio");
    o.setAttribute("aria-checked", String(value === compared));
    o.addEventListener("click", () => {
      compared = value;
      try {
        sessionStorage.setItem(COMPARED_KEY, value);
      } catch {
        // Not remembered, then.
      }
      drawSide(false);
    });
    choice.append(o);
  }
  const skills = c.skills.slice(0, 8).map(([skill, x, y], i) => {
    const diff = x ? (y / x - 1) * 100 : null;
    const tr = el("tr");
    tr.append(skillCell(c.skill_names[i], skill), td(fmt(x)), td(fmt(y)), diff == null ? td("new", "hs-new", "Not used in the earlier run") : td(el("span", upDown(diff), signed(diff))));
    return tr;
  });
  const damage = part("Damage by skill", "", wide(table("hs-damage", [["Skill", "left"], ["Earlier"], ["Later"], ["Change"]], skills)));
  const presses = part("Skill intervals", "", ...buttonsCompared(c));
  for (const [value, p] of [["damage", damage], ["presses", presses]]) p.className += ` hs-by${value === compared ? "" : " hs-other"}`;
  return [head, a.clean && b.clean ? null : warn("One of them isn't clean (someone buffed you or debuffed the dummy): it doesn't compare fairly."), diffs, verdict, choice, damage, presses];
}

// Two runs' buttons side by side: the earlier run's figure, then the later one's.
function buttonsCompared(c) {
  if (!c.idle_ms) return [el("p", "gk-text", "No cast data for one of them: it was saved before presses were kept.")];
  const list = c.buttons.map((b, i) => {
    const tr = el("tr");
    const gap = (r) => ivSecs(r && r.avg_gap_ms);
    const gaps = `Average gap ${thenText(gap, b.a, b.b)}`;
    tr.append(
      skillCell(c.button_names[i], b.skill),
      pairTd(barePresses, b.a, b.b, "main", `Presses: ${thenText(pressText, b.a, b.b)}. ${gaps}`),
      pairTd((r) => bareSecs(r && r.avg_gap_ms), b.a, b.b, "", gaps),
      pairTd(bareReady, b.a, b.b, "", `Sat ready ${thenText(readyText, b.a, b.b)}`),
    );
    return tr;
  });
  const [ia, ib] = c.idle_ms;
  const idle = el("p", "gk-text", "Idle ");
  idle.title = IDLE;
  idle.append(el("b", "gk-n", ivSecs(ia)), ", then ", el("b", "gk-n", ivSecs(ib)));
  return [idle, wide(table("hs-presses", [["Skill", "left"], ["Presses"], ["Avg gap, s", "", "The average time between its presses, in seconds"], ["Sat ready, s", "", "The time it was ready and not pressed, in seconds (×3: it has three charges)"]], list))];
}

function dummyItem(r) {
  const on = two.includes(r.ended_ms);
  const share = (n) => (r.hits ? `${Math.round((n / r.hits) * 100)}%` : "–");
  const li = row(`d${r.ended_ms}`, "fight-item", () => {
    two = on ? two.filter((x) => x !== r.ended_ms) : [...two, r.ended_ms].slice(-2);
    draw(true);
  }, () => ask(r));
  li.setAttribute("aria-selected", String(on));
  li.tabIndex = 0;
  // Its label: a click names it. (Not a double click on the run: the first one picks it.)
  const tag = el("button", `gk-cut hs-label ${r.label ? "run-tag" : "dummy-label"}`, r.label || "Add a label");
  tag.type = "button";
  tag.dataset.key = `l${r.ended_ms}`;
  tag.title = r.label ? `${r.label}. Click to change it` : "Give it a label (a gear set, a rotation…)";
  tag.addEventListener("click", (e) => {
    e.stopPropagation();
    tag.replaceWith(labelField(r.label, tag, (given) => invoke("label_dummy_run", { id: r.ended_ms, label: given })));
  });
  const who = el("span", "who hs-label-cell");
  who.append(tag);
  li.append(
    cell("gk-num left", timeOfDay(r.ended_ms), whole(r.ended_ms)),
    who,
    r.clean ? el("span", "gk-ok", "Clean") : cell("gk-warn", "Buffed", `By ${r.helpers.join(", ") || "someone"}: it doesn't compare fairly`),
    cell("gk-num", share(r.crits)),
    cell("gk-num hs-less", share(r.back)),
    cell("gk-num hs-less", String(r.casts)),
    cell("gk-num", `${r.run_s} s`),
    cell("gk-num main", fmt(r.dps), `${fmt(r.damage)} damage in ${r.run_s} s`),
  );
  li.title = "Click a run for its skill intervals, two to compare them. Right-click: delete it";
  return li;
}

// What two runs came to, and the two that couldn't be compared.
let comparing = null;
function dummySide(d) {
  const out = [dummyControls(d)];
  const [a, b] = two.map((id) => d.runs.find((r) => r.ended_ms === id)).sort((x, y) => x.ended_ms - y.ended_ms);
  if (!d.runs.length) return out;
  if (!a) return [...out, el("p", "gk-text", "Pick a run for its skill intervals, or two to compare them.")];
  if (!b) return [...out, ...oneRun(a)];
  const key = `${a.ended_ms}|${b.ended_ms}`;
  if (comparing && comparing.key === key) {
    if (comparing.c) return [...out, ...twoRuns(comparing.c, a, b)];
    return [...out, el("p", "gk-text", "These two runs couldn't be compared.")];
  }
  invoke("compare_dummy_runs", { a: a.ended_ms, b: b.ended_ms })
    .then((c) => (comparing = { key, c }))
    .catch(() => (comparing = { key, c: null }))
    .then(() => {
      if (tab !== "dummy") return;
      // (Not under a label being typed: the next read after it draws it.)
      if (naming) lastKey = "";
      else drawSide(false);
    });
  return [...out, el("span", "gk-wait w3"), el("span", "gk-wait w1")];
}

// ---------------------------------------------------------------- the list

// How many of the history's fights are asked for: its newest, and more with "Show older".
const PAGE = 400;
let limit = PAGE;

async function load() {
  try {
    const [h, p, d] = await Promise.all([invoke("history_list", { limit }), invoke("pvp_list"), invoke("dummy_runs")]);
    data = { fights: h.fights, runs: h.runs, total: h.total || h.fights.length, bosses: h.bosses || 0, others: h.others || 0, keep: h.keep || 0, pvp: p, dummy: d };
    $("said").hidden = true;
  } catch {
    // (What was read stays, with a line that it's from before.)
    $("said").hidden = false;
    return;
  }
  // (Not under a click: it's drawn once that's let go.)
  GCKit.redraw(drawAgain);
}
const drawAgain = () => draw(false);

const HEADS = {
  fights: [["Time", "", "When it ended"], ["Fight"], ["Result"], ["Deaths", "gk-num hs-deaths"], ["Length", "gk-num"], ["You", "gk-num hs-you", "Your DPS"], ["Party", "gk-num hs-party", "The party's DPS"], ["Players", "gk-num hs-players"]],
  pvp: [["Time", "", "When it began"], ["Players you fought"], ["Kills", "gk-num"], ["Deaths", "gk-num"], ["Length", "gk-num"], ["Dealt", "gk-num"], ["Taken", "gk-num hs-taken"]],
  dummy: [["Time"], ["Label"], ["Clean", "", "Nobody buffed you or debuffed the dummy"], ["Crit", "gk-num"], ["Back", "gk-num hs-less", "Hits from behind"], ["Casts", "gk-num hs-less"], ["Length", "gk-num"], ["DPS", "gk-num"]],
};

const label = (text) => {
  const li = el("li", "gk-r gk-group");
  li.append(el("span", "gk-label", text));
  return li;
};

// Fills the list and gives back how many of its own things it shows. Newest first, a label over
// each day's.
function fillList(list) {
  let day = "";
  const under = (ms) => {
    const its = new Date(ms).toDateString();
    if (its !== day) list.append(label(dayName(ms)));
    day = its;
  };
  if (tab === "dummy") {
    for (const r of data.dummy.runs) {
      under(r.ended_ms);
      list.append(dummyItem(r));
    }
    return data.dummy.runs.length;
  }
  if (tab === "pvp") {
    const { current, sessions } = data.pvp;
    if (current) list.append(label("Now"), pvpItem(current));
    for (const s of sessions) {
      under(s.started_us / 1000);
      list.append(pvpItem(s));
    }
    return sessions.length + (current ? 1 : 0);
  }
  const { fights, runs } = data;
  let n = 0;
  let shownRun = null;
  for (const f of fights) {
    if (tab === "bosses") {
      if (!f.target_boss) continue;
    } else if (f.run != null) {
      const run = runs[f.run];
      if (tab === "raids" && !isRaid(run.place)) continue;
      if (shownRun !== f.run) {
        shownRun = f.run;
        under(endOf(run));
        list.append(runItem(run));
        n++;
      }
      if (openRuns.has(run.started_ms)) list.append(fightItem(f, run));
      continue;
    } else if (tab === "runs" || (tab === "raids" && !isRaid(f.dungeon))) continue;
    under(f.ended_ms);
    list.append(fightItem(f, null));
    n++;
  }
  return n;
}

// Boss fights and the rest are kept apart, so each kind fills up by itself.
function fullNote() {
  const full = [];
  if (data.keep && data.bosses >= data.keep) full.push("boss fights");
  if (data.keep && data.others >= data.keep) full.push("other fights");
  if (!full.length) return null;
  const li = el("li", "hs-full");
  const say = el("p", "gk-text");
  say.append(el("span", "gk-state warn", `The history is full for ${full.join(" and ")}.`), ` It keeps ${count(data.keep)} of each, and the oldest goes with each new one.${data.keep >= 5000 ? "" : " It can keep more: Settings, General, History keeps."}`);
  say.title = `${count(data.bosses)} boss fights and ${count(data.others)} other fights kept, of ${count(data.keep)} each`;
  li.append(say);
  const settings = data.keep < 5000 && window.GCInShell && window.GCInShell.settings;
  if (settings) li.append(button("Open settings", "small quiet", () => settings("general"), { key: "settings" }));
  return li;
}

// How much of the history the list has, with a way to more of it or back to its newest.
function moreButtons(older) {
  const go = (to) => () => {
    limit = to();
    load();
  };
  if (older > 0) {
    const next = Math.min(PAGE, older);
    return [
      ...(older > next ? [button(`Show ${count(next)} older`, "small quiet", go(() => limit + PAGE), { key: "older", title: `Show ${count(next)} more of the ${count(older)} older fights` })] : []),
      button(`Show all ${count(data.total)}`, "small quiet", go(() => data.total + PAGE), { key: "all", title: `Show all ${count(data.total)} fights` }),
    ];
  }
  if (data.fights.length <= PAGE) return [];
  return [button(`Newest ${PAGE} only`, "small quiet", go(() => PAGE), { key: "newest", title: "Back to the newest fights (the older ones stay in the history)" })];
}

const NOTHING = {
  all: ["No fights yet", "Every fight is kept here once it's over."],
  runs: ["No dungeon runs yet", "Your fights in a dungeon stand together here, with its stages and how long it took."],
  raids: ["No raid fights yet", "Abyssal Forge: Ludra and the other Sanctuaries show here."],
  bosses: ["No boss fights yet", "Every kill and wipe is kept here once it's over."],
  pvp: ["No PvP yet", "Fights with players outside your party show here."],
  dummy: ["No dummy runs yet", "Turn dummy mode on and hit a Training Scarecrow for a whole run."],
};
const UNIT = { runs: ["dungeon run"], bosses: ["boss fight"], raids: ["raid run or fight", "raid runs and fights"], pvp: ["session"], dummy: ["run"] };

function draw(force) {
  if (!data) return;
  const { fights, runs, pvp } = data;
  // (Fights come newest first, runs oldest first. A run's clear time comes after its last fight,
  // and a saved fight is put right when a summon's owner turns up: as many as before.)
  const news = [fights[0], sum(fights, (f) => f.total_damage + (f.my_dps || 0)), runs.at(-1), sum(runs, (r) => (r.clear_s || 0) + r.stages.length)];
  const key = JSON.stringify([tab, fights.length, runs.length, ...news, data.total, data.keep, data.bosses >= data.keep, data.others >= data.keep, pvp.sessions.length, pvp.current, data.dummy, new Date().toDateString()]);
  if (!force && (key === lastKey || naming)) return;
  lastKey = key;
  naming = false;
  two = two.filter((id) => data.dummy.runs.some((r) => r.ended_ms === id));
  if (!runsSeen && runs.length) {
    runsSeen = true;
    const last = fights.find((f) => f.run != null);
    if (last) openRuns.add(runs[last.run].started_ms);
  }

  const kind = HERE[tab];
  const older = kind === "fights" ? data.total - fights.length : 0;
  $("cols").className = `gk-cols ends hs-cols hs-on-${kind}`;
  // (No column of your DPS where none of them knows it: the party's stands there.)
  const scroll = $("scroll");
  scroll.className = `gk-scroll hs-scroll hs-${kind}${kind === "fights" && fights.length && fights.every((f) => f.my_dps == null) ? " hs-not-me" : ""}`;
  // (An hour is longer where the day has twelve.)
  $("cols").style.setProperty("--time", String(Math.max(5, timeOfDay(new Date(2020, 1, 1, 22, 0).getTime()).length)));
  $("heads").replaceChildren(...HEADS[kind].map(([word, className = "", title]) => cell(className, word, title)));

  const list = $("list");
  rows.clear();
  let n = 0;
  GCKit.keep(list, () => {
    list.replaceChildren();
    n = fillList(list);
    const full = n && kind === "fights" ? fullNote() : null;
    if (full) list.append(full);
  });
  $("heads").hidden = list.hidden = !n;
  const words = $("empty");
  words.hidden = n > 0;
  const some = older > 0 && !n;
  $("empty-what").textContent = some ? NOTHING[tab][0].replace(" yet", ` in the newest ${count(fights.length)}`) : NOTHING[tab][0];
  $("empty-why").textContent = some ? "Older fights can be shown with the buttons under this." : NOTHING[tab][1];

  // Of everything, how much of the history it is; of a part of it, how many.
  $("count").textContent = !n ? "" : tab === "all" ? (older > 0 ? `${count(fights.length)} of ${count(data.total)}` : count(fights.length)) : count(n);
  $("count").title = !n ? "" : tab === "all" ? `The newest ${count(fights.length)} of ${count(data.total)} fights` : `${plural(n, ...UNIT[tab])}${older > 0 ? ` in the newest ${count(fights.length)} of ${count(data.total)} fights` : ""}`;

  const averages = tab === "dummy" ? dummyLabels(data.dummy) : [];
  $("labels").replaceChildren(...averages);
  $("labels").hidden = !averages.length;
  $("more").replaceChildren(...(kind === "fights" ? moreButtons(older) : []));
  // Clearing doesn't touch dummy runs.
  $("clear").hidden = tab === "dummy";
  const nothing = !data.total && !pvp.sessions.length;
  $("clear").disabled = nothing;
  $("clear-yes").textContent = data.total ? `Clear ${count(data.total)}` : "Clear all";

  // The newest there is, for when nothing's picked: of an open run its newest fight, but the
  // run itself where runs are what's listed.
  const [first, next] = rows.keys();
  newest = first && first[0] === "r" && tab === "all" && next && next[0] === "f" ? next : first || null;
  mark();
}

// Clearing, and deleting a dummy run, ask first (they can't be undone), at the page's foot,
// and stop asking after a few seconds.
const ASK_MS = 6000;
let asking = null; // "clear", or the run to delete
let askTimer = null;
// Where the keys were as it asked, and the row of the run it's about.
let askedFrom = null;
let askedRow = null;
const inSight = (n) => n && n !== document.body && n.isConnected && (n.checkVisibility ? n.checkVisibility() : !n.hidden);
function ask(what) {
  clearTimeout(askTimer);
  const at = document.activeElement;
  const had = asking && at && [$("clear-ask"), $("delete-ask")].some((b) => b.contains(at));
  if (what) {
    if (!had) askedFrom = at;
    askedRow = what === "clear" ? null : `d${what.ended_ms}`;
  }
  asking = what;
  const clear = what === "clear";
  $("foot").hidden = !!what;
  $("clear-ask").hidden = !clear;
  $("delete-ask").hidden = !what || clear;
  if (!what) {
    const back = had && [askedFrom, rows.get(askedRow), $("clear")].find(inSight);
    if (back) back.focus({ preventScroll: true });
    return;
  }
  if (!clear) $("delete-what").textContent = `Delete this run for good? ${whole(what.ended_ms)}, ${fmt(what.dps)} DPS`;
  // (The keys go to what does nothing.)
  $(clear ? "clear-no" : "delete-no").focus();
  askTimer = setTimeout(() => ask(null), ASK_MS);
}
$("clear").addEventListener("click", () => ask("clear"));
$("open-attempts").addEventListener("click", () => invoke("open_attempts").catch(() => {}));
$("delete-no").addEventListener("click", () => ask(null));
$("delete-yes").addEventListener("click", () => {
  const id = asking.ended_ms;
  ask(null);
  two = two.filter((x) => x !== id);
  invoke("delete_dummy_run", { id }).then(load).catch(() => {});
});
$("clear-no").addEventListener("click", () => ask(null));
$("clear-yes").addEventListener("click", async () => {
  ask(null);
  await invoke("clear_history").catch(() => {});
  openRuns.clear();
  picked = null;
  load();
});

const showTab = () => {
  for (const b of document.querySelectorAll("#tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
};
showTab();
for (const b of document.querySelectorAll("#tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    showTab();
    naming = false;
    ask(null);
    try {
      sessionStorage.setItem(TAB_KEY, tab);
    } catch {
      // Not remembered, then.
    }
    draw(true);
    $("scroll").scrollTop = 0;
  });
}

// Another size of the window or of the letters: the side panel's table is cut anew.
let room = "";
const sized = new ResizeObserver(() => {
  const now = `${$("panel").clientHeight}|${$("panel").clientWidth}|${getComputedStyle(document.documentElement).fontSize}`;
  if (now === room) return;
  const first = !room;
  room = now;
  if (!first && data && !naming) drawSide(false);
});
for (const id of ["panel", "tabs"]) sized.observe($(id));

if (!document.hidden) load();
setInterval(() => {
  if (!document.hidden) load();
}, POLL_MS);
// Shown again in the launcher: up to date at once. Left: a label being typed is kept, as
// Enter would, and it stops asking whether to clear or delete.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    load();
    return;
  }
  if (naming) typed();
  if (asking) ask(null);
  keepPicked();
});
