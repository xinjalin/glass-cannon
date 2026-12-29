// The attempts, a page of the launcher: each character's tries at every dungeon and raid boss
// (kills, wipes, the wipe that got furthest, the fastest kill), from every fight the meter saw.
// What's still to kill first, the nearest to it on top; then the dungeons and raids, latest
// tried first. Text from the game and character names are set with textContent, never
// innerHTML.

const POLL_MS = 3000;
const RAID_KIND = "Sanctuary";
// Out in the world, though the game puts you in a copy of it: with the field bosses.
const FIELD_KINDS = ["Dimensional Invasion"];
// Cleared once each, solo: a choice of their own.
const SEALED_KINDS = ["Sealed Dungeon", "Stronghold"];
const KINDS = ["all", "raids", "dungeons", "sealed", "other"];
// More characters than this are a list to open, not tabs.
const MAX_TABS = 5;
// With more bosses still to kill than the first, the nearest few of them, and a button for the
// rest: the places come after them.
const [MANY_LEFT, FEW_LEFT] = [10, 8];
// So few rows stand together in a wide window as well, with every column.
const ONE_LIST = 6;

let data = null;
// The character shown ("" for fights whose character wasn't known), and which places.
let character = null;
let kind = "all";
let lastKey = "";
// All that's still to kill is shown, however many.
let allLeft = false;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const tries = (n) => plural(n, "try", "tries");
// (One wipe in three hundred tries isn't none of them.)
const percent = (n, of) => `${n > 0 && n < of ? Math.min(99, Math.max(1, Math.round((n / of) * 100))) : n ? 100 : 0}%`;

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
if (KINDS.includes(stored("attempts-kind"))) kind = stored("attempts-kind");
// Whose tries were picked, for when the launcher lets the page go meanwhile or it moves to
// another window (carry.js); null for whoever comes first.
const CHARACTER_KEY = "attempts-character";
function keepCharacter(name) {
  try {
    if (name === null) sessionStorage.removeItem(CHARACTER_KEY);
    else sessionStorage.setItem(CHARACTER_KEY, name);
  } catch {
    // Not remembered, then.
  }
}
try {
  character = sessionStorage.getItem(CHARACTER_KEY);
} catch {
  // Nobody picked, then.
}

// ---------------------------------------------------------------- in words

// The HP a boss was left with. (Nearly nothing isn't nothing: it wasn't killed.)
function hp(x) {
  const p = x * 100;
  if (p < 0.1) return "<0.1%";
  return p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
}

// A length of hours: "9h 12m", as the checklist says it, and of very many only those.
function hours(s) {
  const min = Math.round(s / 60);
  if (min >= 6000) return `${Math.round(min / 60)}h`;
  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`;
}

// A date as short as its column wants it: in words where every month of the language has room
// (ten letters), else in figures. One way for all of a column.
const DATES = {
  day: [{ day: "numeric", month: "short" }, { day: "2-digit", month: "2-digit" }],
  month: [{ month: "short", year: "numeric" }, { month: "2-digit", year: "numeric" }],
};
const short = {};
function shortDate(d, which) {
  // (A letter of Chinese, Japanese or Korean is nearly two wide.)
  const wide = (s) => [...s].reduce((n, c) => n + (c > "\u2e80" ? 1.7 : 1), 0);
  const widest = (o) => Math.max(...Array.from({ length: 12 }, (_, m) => wide(new Date(2025, m, 28).toLocaleDateString([], o))));
  if (!(which in short)) short[which] = DATES[which].find((o) => widest(o) <= 10);
  if (short[which]) return d.toLocaleDateString([], short[which]);
  // (Vietnamese has words between its figures as well.)
  return (which === "day" ? [d.getDate(), d.getMonth() + 1] : [d.getMonth() + 1, d.getFullYear()]).join("/");
}

// The day alone (of another year only the month: there's no room for more). Whole, for a title.
function day(ms, whole) {
  const [d, now] = [new Date(ms), new Date()];
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const ago = Math.round((midnight(now) - midnight(d)) / 86400000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  if (ago > 1 && ago < 7) return d.toLocaleDateString([], { weekday: "short" });
  const year = d.getFullYear() !== now.getFullYear();
  if (!whole) return shortDate(d, year ? "month" : "day");
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
}
const when = (ms) => `${day(ms, true)}, ${timeOfDay(ms)}`;

function placeKind(p) {
  if (!p.kind || FIELD_KINDS.includes(p.kind)) return "other";
  if (SEALED_KINDS.includes(p.kind)) return "sealed";
  return p.kind === RAID_KIND ? "raids" : "dungeons";
}
// (The bosses no dungeon has come under a name of the app's own.)
const placeName = (p) => (p.kind || p.mode ? p.name : "Field bosses and others");
// A boss the game's data has no name for comes as its number.
const NUMBERED = /^Mob (\d+)$/;

// ---------------------------------------------------------------- the rows

function cut(text, className = "", title = text) {
  const s = el("span", `gk-cut ${className}`.trim(), text);
  s.title = title;
  return s;
}

function cell(className, text, title) {
  const c = el("span", className, text);
  c.setAttribute("role", "cell");
  if (title) c.title = title;
  return c;
}

function meter(...parts) {
  const m = el("span", "gk-meter");
  for (const [at, colour] of parts) {
    const i = el("i");
    i.style.setProperty("--at", String(Math.max(0, Math.min(1, at)) * 100));
    i.style.setProperty("--m", colour);
    m.append(i);
  }
  return m;
}

function row(className, ...cells) {
  const r = el("div", className);
  r.setAttribute("role", "row");
  r.append(...cells);
  return r;
}

// Every column there is: attempts.css says which there's room for.
const heads = (className) => {
  const both = el("span", "at-both");
  both.append(el("span", "gk-num", "Kills"), el("span"), el("span", "gk-num", "Wipes"));
  const all = [el("span", "", "Boss"), both, el("span", "gk-num", "Best"), el("span", "gk-num", "Tries"), el("span", "gk-num at-time", "In fights"), el("span", "gk-num at-first", "First try"), el("span", "gk-num at-first-kill", "First kill"), el("span", "gk-num", "Last try")];
  all[2].title = "Your fastest kill; with none yet, the least HP the boss was left with";
  for (const h of all) h.setAttribute("role", "columnheader");
  return row(`gk-rhead ${className}`.trim(), ...all);
};

// Kills and wipes: both numbers, and between them the two sides of one bar.
function both(t, bar) {
  const c = cell("at-both", "", `${plural(t.kills, "kill", "kills")} and ${plural(t.wipes, "wipe", "wipes")}: ${percent(t.kills, t.attempts)} of tries were kills`);
  const of = Math.max(1, t.attempts);
  c.append(el("span", `gk-num${t.kills && bar ? " gk-ok" : ""}`, String(t.kills)), bar ? meter([t.kills / of, "var(--ok)"], [t.wipes / of, "var(--bad)"]) : el("span"), el("span", `gk-num${t.wipes && bar ? " gk-bad" : ""}`, String(t.wipes)));
  return c;
}

// The best of it: the fastest kill, else the wipe that got the boss lowest.
function best(b) {
  const c = cell("gk-num at-best main");
  if (b.fastest_kill_s != null) {
    c.append(GCKit.icon("star", "small gk-star"), el("span", "", clock(b.fastest_kill_s)));
    c.title = `Your fastest kill${b.first_kill_ms ? `. First kill: ${when(b.first_kill_ms)}` : ""}`;
  } else if (b.kills) {
    c.append(el("span", "at-none", "Killed"));
    c.title = "How long the kill took wasn't kept";
  } else if (b.best_wipe != null) {
    c.append(meter([b.best_wipe, "var(--bad)"]), el("span", "", `${hp(b.best_wipe)} left`));
    c.title = `Your best wipe: the boss got down to ${(b.best_wipe * 100).toFixed(1)}% (${when(b.best_wipe_ms)})`;
  } else {
    c.append(el("span", "at-none", "HP not read"));
    c.title = "How low the boss got wasn't read";
  }
  return c;
}

// `place`: where it is, on a line under it (a boss still to kill stands apart from its place).
function bossRow(b, place) {
  const numbered = NUMBERED.exec(b.name);
  const name = numbered ? "Unnamed" : b.name;
  const facts = [
    `${numbered ? `Unnamed, number ${numbered[1]}` : b.name}. First try: ${when(b.first_ms)}. Last: ${when(b.last_ms)}`,
    b.first_kill_ms ? `First kill: ${when(b.first_kill_ms)}` : "",
    `${clock(b.fight_s)} in its fights`,
  ].filter(Boolean).join(". ");
  const who = cell("at-boss");
  const line = el("span", "gk-with");
  line.append(cut(name, "who", facts));
  if (numbered) line.append(el("span", "gk-note gk-n", numbered[1]));
  who.append(line);
  if (place) {
    // (The name gives way and the mode doesn't: it's what tells two of one place apart.)
    const where = el("span", "gk-note at-where");
    where.title = [placeName(place), placeSort(place)].filter(Boolean).join(", ");
    where.append(el("span", "gk-cut", `${placeName(place)}${place.mode ? "," : ""}`));
    if (place.mode) where.append(el("span", "gk-cut at-mode", ` ${place.mode}`));
    who.append(where);
  }
  return row(
    `gk-r ${place ? "at-left" : "at-in"}`,
    who,
    both(b, true),
    best(b),
    cell("gk-num", String(b.attempts), tries(b.attempts)),
    cell("gk-num at-time", clock(b.fight_s), `${hours(b.fight_s)} in its fights`),
    cell("gk-num at-first", day(b.first_ms), when(b.first_ms)),
    cell("gk-num at-first-kill", b.first_kill_ms ? day(b.first_kill_ms) : "", b.first_kill_ms ? when(b.first_kill_ms) : ""),
    cell("gk-num", day(b.last_ms), when(b.last_ms)),
  );
}

const placeSort = (p) => [p.kind === RAID_KIND ? "Raid" : p.kind, p.mode].filter(Boolean).join(", ");

// A place over its bosses, with what all of its tries come to (those at the bosses still to
// kill, which stand above, among them).
function placeRow(p, left) {
  const who = cell("at-place");
  const raid = p.kind === RAID_KIND;
  who.append(cut(placeName(p), "who"));
  if (raid) who.append(el("span", "gk-tag", "Raid"));
  const more = [raid ? "" : p.kind, p.mode, left.length ? `${left.length} still to kill` : ""].filter(Boolean).join(", ");
  if (more) who.append(cut(more, "gk-note", left.length ? `${more}: ${left.map((b) => b.name).join(", ")}` : more));
  return row(
    "gk-r gk-over",
    who,
    both(p, false),
    cell("gk-num"),
    cell("gk-num", String(p.attempts), tries(p.attempts)),
    cell("gk-num at-time", clock(p.fight_s), `${hours(p.fight_s)} in its fights`),
    cell("gk-num at-first"),
    cell("gk-num at-first-kill"),
    cell("gk-num", day(p.last_ms), when(p.last_ms)),
  );
}

function moreRow(text) {
  const c = cell("at-label");
  const b = el("button", "gk-btn small", text);
  b.type = "button";
  b.dataset.key = "more";
  b.addEventListener("click", () => {
    allLeft = !allLeft;
    draw(true);
  });
  c.append(b);
  return row("gk-r at-more", c);
}

// The groups of rows, top to bottom: what's still to kill (least HP left first, what wasn't
// read last), then each place with the bosses killed there. A place where none is yet has its
// row too, for what its tries come to; not one with a single boss, whose row says the same.
function groups(places) {
  const left = places.flatMap((place) => place.bosses.filter((b) => !b.kills).map((b) => ({ b, place })));
  left.sort((x, y) => (x.b.best_wipe ?? 2) - (y.b.best_wipe ?? 2) || y.b.last_ms - x.b.last_ms);
  const out = [];
  if (left.length) {
    const said = cell("at-label");
    said.append(el("span", "gk-label", "Still to kill"), el("span", "gk-count", String(left.length)));
    const few = left.length > MANY_LEFT && !allLeft;
    const rows = (few ? left.slice(0, FEW_LEFT) : left).map((x) => bossRow(x.b, x.place));
    if (left.length > MANY_LEFT) rows.push(moreRow(few ? `Show ${left.length - FEW_LEFT} more` : `Only the nearest ${FEW_LEFT}`));
    out.push([row("gk-r gk-group", said), ...rows]);
  }
  for (const p of places) {
    const down = p.bosses.filter((b) => b.kills);
    if (down.length || p.bosses.length > 1) out.push([placeRow(p, p.bosses.filter((b) => !b.kills)), ...down.map((b) => bossRow(b))]);
  }
  return out;
}

// Two halves, about as long as each other: one under the other, and beside each other in a
// window with room for it (attempts.css). In one order, down the first and then the second.
function halves(all) {
  if (all.flat().length <= ONE_LIST) return [all, []];
  // (In rows of one line: those of two are nearly half as tall again.)
  const tall = all.map((g) => g.reduce((n, r) => n + (r.className.includes("at-left") ? 1.4 : 1), 0));
  const middle = tall.reduce((a, b) => a + b, 0) / 2;
  let [at, n] = [0, 0];
  while (at < all.length && (at === 0 || Math.abs(n + tall[at] - middle) <= Math.abs(n - middle))) n += tall[at++];
  return [all.slice(0, at), all.slice(at)];
}

function drawList(places) {
  const [first, second] = halves(groups(places)).map((half) => {
    const box = el("div", "at-half");
    box.setAttribute("role", "rowgroup");
    box.append(...half.flat());
    return box;
  });
  const two = second.children.length > 0;
  $("list").className = `gk-rows at-list${two ? " two" : ""}`;
  GCKit.keep($("list"), () => $("list").replaceChildren(heads(""), ...(two ? [heads("at-again")] : []), first, ...(two ? [second] : [])));
}

// ---------------------------------------------------------------- the page

function pickCharacter(name) {
  character = name;
  keepCharacter(name);
  allLeft = false;
  askClear(false);
  $("scroll").scrollTop = 0;
  draw(true);
}

function pickKind(k) {
  kind = k;
  store("attempts-kind", kind);
  allLeft = false;
  $("scroll").scrollTop = 0;
  draw(true);
}

// One tab per character, or past a few of them a list to open.
let listed = "";
function drawCharacters(chars) {
  const many = chars.length > MAX_TABS;
  const about = (c) => `${tries(c.attempts)}${c.name === data.you ? ", playing now" : ""}${c.name ? "" : ", from fights before the meter knew your character"}`;
  const tabs = $("characters");
  tabs.hidden = many || (chars.length < 2 && !(chars[0] && chars[0].name === ""));
  GCKit.keep(tabs, () =>
    tabs.replaceChildren(
      ...(many ? [] : chars).map((c) => {
        const b = el("button");
        b.type = "button";
        b.dataset.key = `character ${c.name}`;
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", String(c.name === character));
        b.title = `${c.name ? `${c.name}: ` : ""}${about(c)}`;
        b.append(el("span", "gk-cut at-tab", c.name || "Unknown"));
        b.addEventListener("click", () => pickCharacter(c.name));
        return b;
      }),
    ),
  );
  const list = $("character-list");
  list.hidden = !many;
  // (Made anew only as they change: one that's open would close.)
  const names = JSON.stringify(many ? chars.map((c) => [c.name, c.name === data.you]) : []);
  if (names !== listed) {
    listed = names;
    list.replaceChildren(
      ...(many ? chars : []).map((c) => {
        const o = el("option", "", `${c.name || "Unknown"}${c.name === data.you ? ", playing now" : ""}`);
        o.value = c.name;
        return o;
      }),
    );
  }
  if (many) {
    list.value = character;
    list.title = about(chars.find((c) => c.name === character));
  }
}

function drawTotals(c, places) {
  $("totals").hidden = !places.length;
  if (!places.length) return;
  const sum = (key) => places.reduce((n, p) => n + p[key], 0);
  const [n, kills, wipes, fought] = [sum("attempts"), sum("kills"), sum("wipes"), sum("fight_s")];
  const bosses = places.flatMap((p) => p.bosses);
  const down = bosses.filter((b) => b.kills).length;
  const ms = Math.max(...places.map((p) => p.last_ms));
  const last = `last ${day(ms) === "Today" ? timeOfDay(ms) : when(ms).replace("Yesterday", "yesterday")}`;
  const say = (id, text) => {
    $(id).textContent = text;
    $(id).title = text;
  };
  say("tries", String(n));
  say("whose", c.name ? `Tries by ${c.name}` : "Tries, character unknown");
  say("count", kind === "all" ? last : `of ${c.attempts}, ${last}`);
  say("kills", String(kills));
  say("kills-share", `${percent(kills, n)} of tries`);
  say("wipes", String(wipes));
  say("wipes-share", `${percent(wipes, n)} of tries`);
  say("fought", hours(fought));
  say("fought-each", `${clock(fought / Math.max(1, n))} a try`);
  say("down", `${down} of ${bosses.length}`);
  say("left", down < bosses.length ? `${bosses.length - down} still to kill` : "all you've tried");
  $("down").title = "Of the bosses with a try here: the game has more";
}

// Nothing to show, and what that means.
function drawEmpty(c, places) {
  const box = $("empty");
  box.hidden = places.length > 0;
  if (places.length) return;
  const title = !c || kind === "all" ? "No boss kills or wipes yet" : { raids: "No raid tries yet", dungeons: "No dungeon boss tries yet", sealed: "No sealed dungeon or stronghold tries yet", other: "No field boss tries yet" }[kind];
  const said = [el("b", "", title), el("p", "", "Every try at a boss counts here, whether it ends in a kill or a wipe.")];
  if (c && c.attempts && kind !== "all") {
    const b = el("button", "gk-btn", `Show all ${tries(c.attempts)}`);
    b.type = "button";
    b.addEventListener("click", () => {
      pickKind("all");
      // (The button is gone: the keyboard's place goes to the choice it picked.)
      [...document.querySelectorAll("#kinds [data-kind]")].find((k) => k.dataset.kind === "all").focus();
    });
    said.push(b);
  }
  GCKit.keep(box, () => box.replaceChildren(...said));
}

function draw(force) {
  if (!data) return;
  const chars = data.characters;
  // You first; else the one with the most tries (the list is sorted that way).
  if (character == null || !chars.some((c) => c.name === character)) {
    const you = chars.find((c) => c.name === data.you);
    character = you ? you.name : chars.length ? chars[0].name : null;
  }
  // (Today is another day after midnight.)
  const key = JSON.stringify([data, character, kind, new Date().toDateString()]);
  if (!force && key === lastKey) return;
  lastKey = key;
  drawCharacters(chars);
  for (const b of document.querySelectorAll("#kinds [data-kind]")) b.setAttribute("aria-checked", String(b.dataset.kind === kind));

  const c = chars.find((x) => x.name === character);
  const places = c ? c.places.filter((p) => kind === "all" || placeKind(p) === kind) : [];
  $("wait").hidden = true;
  drawTotals(c, places);
  $("list").hidden = !places.length;
  drawList(places);
  drawEmpty(c, places);
  // (Whoever it asked about is gone: so is the question.)
  if (!c && !$("clear-ask").hidden) askClear(false);
  $("foot").hidden = !c || !$("clear-ask").hidden;
  $("clear").hidden = !c || !$("clear-ask").hidden;
  $("clear").title = c ? `Forget ${c.name ? `${c.name}'s tries` : "the tries of fights whose character wasn't known"}. The history keeps its fights` : "";
  $("clear-word").textContent = c && c.name ? `Forget tries by ${c.name}` : "Forget these tries";
}

const drawAgain = () => draw(false);
async function load() {
  try {
    data = await invoke("attempts_list");
  } catch {
    // Next time, then. (What was read before stays; with nothing yet, it says so.)
    if (data) return;
    $("wait").hidden = true;
    $("empty").hidden = false;
    $("empty").replaceChildren(el("b", "", "Your tries can't be read"), el("p", "", "Trying again every few seconds."));
    return;
  }
  GCKit.redraw(drawAgain);
}

for (const b of document.querySelectorAll("#kinds [data-kind]")) {
  b.setAttribute("aria-checked", String(b.dataset.kind === kind));
  b.addEventListener("click", () => pickKind(b.dataset.kind));
}
$("character-list").addEventListener("change", () => pickCharacter($("character-list").value));

// Clearing asks first (it can't be undone), and stops asking after a few seconds.
const CLEAR_ASK_MS = 6000;
let clearAskTimer = null;
// Whose tries it asks about: those go, whoever is shown by then.
let asked = null;
function askClear(on) {
  clearTimeout(clearAskTimer);
  // (The keyboard's place goes over to what stands in the button's stead, and back.)
  const at = document.activeElement;
  const had = !!at && ["clear", "clear-yes", "clear-no"].includes(at.id);
  $("foot").hidden = on;
  $("clear").hidden = on;
  $("hint").hidden = on;
  $("clear-ask").hidden = !on;
  if (on) {
    asked = character;
    const c = data.characters.find((x) => x.name === asked);
    $("clear-what").textContent = `Forget all ${tries(c.attempts)} ${c.name ? `by ${c.name}` : "whose character isn't known"}, in every place? This can't be undone.`;
    clearAskTimer = setTimeout(() => askClear(false), CLEAR_ASK_MS);
  }
  if (had) $(on ? "clear-no" : "clear").focus();
}
$("clear").addEventListener("click", () => askClear(true));
$("clear-no").addEventListener("click", () => askClear(false));
$("clear-yes").addEventListener("click", async () => {
  const who = asked;
  askClear(false);
  await invoke("clear_attempts", { character: who }).catch(() => {});
  character = null;
  keepCharacter(null);
  load();
});

if (!document.hidden) load();
setInterval(() => {
  if (!document.hidden) load();
}, POLL_MS);
// Shown again in the launcher: up to date at once. Left: it stops asking whether to clear.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
  else if (!$("clear-ask").hidden) askClear(false);
});
