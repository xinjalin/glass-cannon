// World timers: the events' schedule (schedule.js) for your region, field bosses from the
// world map, and which of them to be alerted about (the bell; the meter shows the alert).
// The region and how long before an alert shows are chosen in the widget's own settings;
// only “★ only” is here. The Dimensional Invasion, once the game says one is on (settings
// → invasions from the game), shows which one where that's known and its entry's time.

let region = "as";
let alerts = new Set();
// Starred events and field bosses, and whether only they show (“★ only”).
let favourites = new Set();
let favouritesOnly = false;
const shown = (id) => !favouritesOnly || favourites.has(id);
let lead = 5;
let bosses = [];
// The world events the game says are on (timer_pins), for the invasion's row, and whether
// the meter hears the game (then the schedule's invasion is only expected until it says).
let worldEvents = [];
let invasionWatch = false;
function every_text(e) {
  const step = e.times[1] - e.times[0];
  // (Korea's and Taiwan's Watcher Kaira comes four times a day, not evenly: "daily".)
  if (e.times.length > 3 && !e.days && e.times.every((t, i) => !i || t - e.times[i - 1] === step)) {
    return step % 60 === 0 ? `every ${step / 60} h` : `every ${step} min`;
  }
  const days = e.days ? e.days.map((d) => DAY_NAMES[d]).join(", ") : "daily";
  return days;
}

// How long it's on, when every start lasts as long ("10 min"); windows of their own
// (Arena of Tactics) say so in the hover instead.
const lengthText = (e) => (Array.isArray(e.minutes) ? "" : e.minutes ? `${e.minutes} min` : "");

// The hover: its next starts in your time, and how long each is on.
const UPCOMING_SHOWN = 3;
function upcomingText(name, e, timeZone, now) {
  const lines = nextStarts(e, timeZone, now, UPCOMING_SHOWN).map((s) => {
    const until = s.minutes ? `-${new Date(s.start + s.minutes * 60_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
    return `  ${dayAndTime(s.start)}${until}`;
  });
  return [`${name}, next:`, ...lines, ...(e.notes || [])].join("\n");
}

// The top line: the region shown (chosen in the settings) and “★ only”.
function drawRegions() {
  const nav = $("regions");
  nav.replaceChildren();
  const r = REGIONS[region];
  const where = el("span", "note region-note", `${r.label} schedule · alerts ${lead}m before`);
  where.title = `${r.timeZone.replace("_", " ")} · change the region and alert time in the world timers' own settings: on the launcher's Widgets page, or arrange the overlay and open them from this widget`;
  nav.append(where);
  const only = el("button", "fav-filter w-switch");
  only.append(sign("star"), "only");
  only.type = "button";
  only.setAttribute("aria-pressed", String(favouritesOnly));
  only.title = favouritesOnly ? "Showing your starred events and bosses · click for all" : "Show only the events and bosses you starred";
  only.addEventListener("click", () => {
    favouritesOnly = !favouritesOnly;
    invoke("set_timer_favourites_only", { on: favouritesOnly }).catch(() => {});
    drawRegions();
    draw();
  });
  nav.append(only);
}

function star(id, name) {
  const on = favourites.has(id);
  const b = el("button", "star" + (on ? " on" : ""));
  b.append(sign(on ? "star" : "star-empty"));
  b.setAttribute("aria-pressed", String(on));
  b.type = "button";
  b.title = on ? `${name} is starred · click to unstar` : `Star ${name} (“★ only” at the top shows just the starred)`;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (on) favourites.delete(id);
    else favourites.add(id);
    invoke("set_timer_favourite", { id, on: !on }).catch(() => {});
    draw();
  });
  return b;
}

function bell(id, name) {
  const on = alerts.has(id);
  const b = el("button", "bell" + (on ? " on" : ""));
  b.append(sign(on ? "bell" : "bell-off"));
  b.setAttribute("aria-pressed", String(on));
  b.type = "button";
  // The world map gives one spawn at a time.
  const once = id.startsWith("boss:") ? " (the spawn shown: after it's killed, open its map in game again for the next)" : "";
  b.title = on ? `Alerting before ${name}${once} · click to stop` : `Alert me before ${name}${once}`;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (on) alerts.delete(id);
    else alerts.add(id);
    invoke("set_alert", { id, on: !on }).catch(() => {});
    draw();
  });
  return b;
}

// Pinned to the timer pins widget (an icon counting down, anywhere on the overlay).
let pins = new Set();
function pinButton(id, name) {
  const on = pins.has(id);
  const b = el("button", "pin-toggle" + (on ? " on" : ""));
  b.append(sign("pin"));
  b.setAttribute("aria-pressed", String(on));
  b.type = "button";
  b.title = on ? `${name} is on the timer pins · click to take it off` : `Pin ${name} to the timer pins (show the timer pins widget to see them)`;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (on) pins.delete(id);
    else pins.add(id);
    invoke("set_timer_pinned", { id, on: !on }).catch(() => {});
    draw();
  });
  return b;
}

function row(name, meta, when, cls, id, title) {
  const li = el("li", "timer " + cls);
  const text = el("div", "timer-text");
  text.append(el("span", "timer-name", name), el("span", "timer-meta", meta));
  const w = el("span", "timer-when", when);
  if (title) w.title = title;
  li.append(star(id, name), bell(id, name), pinButton(id, name), text, w);
  return li;
}

// The dungeon you're in, by its clock: the countdown to its start, its time limit, the
// time after its last boss, then the few seconds before you're sent out.
const DUNGEON_PHASES = { 1: ["starts in", "The countdown before the dungeon starts"], 2: ["time left", "The dungeon's time limit"], 3: ["after the last boss", "Time left after its last boss, before you're sent out"], 4: ["closing", "You're about to be sent out"] };
function drawDungeon(now) {
  const box = $("dungeon");
  box.replaceChildren();
  const d = contents && contents.dungeon;
  if (!d || d.end_ms <= now) return;
  const [what, title] = DUNGEON_PHASES[d.phase] || ["time left", "The dungeon's clock"];
  const left = (d.end_ms - now) / 1000;
  const li = plainRow("This dungeon", what, clock(left), left < 300 ? "soon" : "on", title);
  box.append(li);
}

function draw() {
  const now = Date.now();
  drawDungeon(now);
  const list = $("list");
  list.replaceChildren();
  const events = upcoming(region, now, Infinity, lead * 60_000).filter((x) => shown(x.id));
  $("favourites-empty").hidden = !favouritesOnly || favourites.size > 0;
  const invasion = gameInvasion(worldEvents, now);
  for (const { id, name, e, start, minutes, timeZone } of events) {
    if (id === INVASION_ID && invasion) {
      list.append(invasionRow(invasion, e, timeZone, now));
      continue;
    }
    const on = start <= now;
    const left = on ? start + minutes * 60_000 - now : start - now;
    const how = [every_text(e), lengthText(e)].filter(Boolean).join(" · ");
    // The invasion by the schedule while the meter hears the game and the game hasn't
    // opened one: expected, not on (nor "none": the game may just not have said).
    const expected = on && id === INVASION_ID && invasionWatch;
    const li = row(
      name,
      `${expected ? "expected (schedule)" : on ? "started" : dayAndTime(start)} · ${how}`,
      expected ? `expected · ${clock(left / 1000)}` : on ? `on · ${clock(left / 1000)}` : clock(left / 1000),
      expected ? "" : on ? "on" : left <= SOON_MS ? "soon" : "",
      id,
      expected ? "The schedule's time left: the game hasn't said one opened (it may still be on)" : on ? "Time left" : `Starts ${new Date(start).toLocaleString()}`,
    );
    li.querySelector(".timer-text").title = upcomingText(name, e, timeZone, now);
    list.append(li);
  }
  drawBosses(now);
}

// The invasion the game says is on: its entry's time left, then the fight's.
function invasionRow(g, e, timeZone, now) {
  const entry = g.state === 1;
  const left = (g.to_ms - now) / 1000;
  // Which invasion it is (where that's known) leads the line under the name, which wraps:
  // as "Dimensional Invasion: <which>" in the name it was cut off at the widget's width.
  const which = g.name ? `${g.name} · ` : "";
  const li = row(
    EVENTS[INVASION_ID],
    which + (entry ? `entry open until ${timeOfDay(g.to_ms)} · as the game says` : "on · entry closed · as the game says"),
    `${entry ? "entry" : "on"} · ${clock(left)}`,
    "on",
    INVASION_ID,
    entry ? "Time left to enter, as the game says" : "Time left, as the game says",
  );
  li.querySelector(".timer-text").title = upcomingText(EVENTS[INVASION_ID], e, timeZone, now);
  return li;
}

// Field bosses: from the world map (open it in game to read them). Up ones first, then by
// when they spawn. Double-click a name to name one.
function drawBosses(now) {
  const box = $("bosses");
  box.replaceChildren();
  $("bosses-empty").hidden = bosses.length > 0;
  const sorted = bosses.filter((b) => shown(`boss:${b.id}`)).sort((a, b) => (a.time_ms <= now) - (b.time_ms <= now) || a.time_ms - b.time_ms);
  sorted.sort((a, b) => (b.time_ms <= now) - (a.time_ms <= now));
  for (const b of sorted) {
    const up = b.time_ms <= now;
    const name = (b.name || `Field boss ${b.id}`) + (b.level ? ` · Lv ${b.level}` : "");
    // Up as of the last world map; after a few hours it may well have been killed.
    const seen = b.seen_ms || b.time_ms;
    const stale = bossStale(b, now);
    // The map has a place only for one that's up. The Abyss bosses on set days show their
    // next spawn even while they're up, so this is all that says they were.
    const wasUp = !up && b.pos && b.seen_ms ? `up when read, ${dayAndTime(b.seen_ms)} · ` : "";
    const li = row(
      name,
      `${b.place || b.map_name || `map ${b.map}`} · ${wasUp}${up ? `up since ${dayAndTime(b.time_ms)}` : `spawns ${dayAndTime(b.time_ms)}`}${stale ? ` · as of ${dayAndTime(seen)}` : ""}`,
      up ? (stale ? "up?" : "up") : clock((b.time_ms - now) / 1000),
      up ? (stale ? "stale" : "on") : b.time_ms - now <= SOON_MS ? "soon" : "",
      `boss:${b.id}`,
      !up
        ? `Spawns ${new Date(b.time_ms).toLocaleString()}`
        : seen >= b.time_ms
          ? `Up when you last opened the world map (${new Date(seen).toLocaleString()}); open it again to update`
          : `Its spawn time has passed, by the world map you opened ${new Date(seen).toLocaleString()}; open it again to update`,
    );
    li.querySelector(".timer-name").title = "Double-click to name it";
    li.querySelector(".timer-name").addEventListener("dblclick", () => {
      const given = window.prompt(`Name for field boss ${b.id} (as the world map shows it):`, b.name || "");
      if (given == null) return;
      invoke("rename_field_boss", { id: b.id, name: given }).then(loadBosses).catch(() => {});
    });
    box.append(li);
  }
}

// Odyle energy, the other content tickets (double-click one to name it: the game's messages
// don't; a few are named by the game data, "likely" when not proven), and who holds the
// Abyss artifacts, as the game last sent them. Only named tickets show until you ask for
// all of them (to name some).
let contents = null;
let allTickets = false;

function plainRow(name, meta, when, cls, title) {
  const li = el("li", "timer " + cls);
  const text = el("div", "timer-text");
  text.append(el("span", "timer-name", name), el("span", "timer-meta", meta));
  const w = el("span", "timer-when", when);
  if (title) w.title = title;
  li.append(el("span", "bell-space"), el("span", "bell-space"), el("span", "bell-space"), text, w);
  return li;
}

// How many of each layer's Abyss artifacts your faction holds, and until when, as the game
// last said (none when it's off in the settings). Only that: guides tie the Abyss
// Corridor's keys to these, but no recording shows how, so nothing here says whether you
// can go in. A layer counts as your faction's only if it was read on the server you're on
// (each server's sieges are its own). Once a siege time has passed since it was read, or
// it's a week old, who holds them isn't known until the game says again.
function drawFaction() {
  const f = contents && contents.faction;
  $("faction-block").hidden = !f;
  if (!f) return;
  $("faction-name").textContent = f.faction ? `(${f.faction})` : "";
  const box = $("faction");
  box.replaceChildren();
  const note = $("faction-empty");
  const elsewhere = f.layers.some((l) => l.yours == null && !l.stale);
  note.textContent = !f.layers.length
    ? "Open the Abyss map in game, or enter the Abyss, to read who holds them."
    : !f.faction
      ? "Your server isn't known yet (it says your faction): log in with the meter open."
      : elsewhere
        ? "Not read on your server: open the Abyss map in game to read yours."
        : "";
  note.hidden = !note.textContent;
  for (const l of f.layers) {
    const asOf = `as of ${seenWhen(l.as_of_ms)}`;
    let meta, held, title;
    if (l.stale) {
      const ended = l.until_ms && l.until_ms <= Date.now();
      meta = `${ended ? `ended ${seenWhen(l.until_ms)}` : asOf} · open the Abyss map in game`;
      held = "?";
      title = ended
        ? "The holding's time has passed: who holds them now isn't known until the game says again"
        : "A siege time has passed since (or it's a week old): who holds them now isn't known until the game says again";
    } else if (l.yours != null) {
      meta = l.yours && l.until_ms ? `until ${dayAndTime(l.until_ms)} · ${asOf}` : asOf;
      held = `${l.yours} of ${l.artifacts}`;
      title = `How many of this layer's artifacts the ${f.faction} hold`;
    } else {
      const on = l.seen_on_name || (l.seen_on ? `server ${l.seen_on}` : "a server not known");
      meta = `${asOf} · on ${on}`;
      held = `Elyos ${l.elyos} · Asmodians ${l.asmodians}`;
      title = f.faction
        ? "Who holds this layer's artifacts on the server it was read on: not yours, so not counted as your faction's"
        : "Who holds this layer's artifacts (your faction isn't known yet)";
    }
    box.append(plainRow(`layer ${l.layer}`, meta, held, l.yours && !l.stale ? "held" : "", title));
  }
}

// A time the game sent: its weekday and time, with the date once it's six days old or more
// (a weekday alone would read as this week's).
function seenWhen(ms) {
  if (Date.now() - ms < 6 * 86_400_000) return dayAndTime(ms);
  return `${new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" })} ${timeOfDay(ms)}`;
}

function drawContents() {
  const c = contents;
  drawFaction();
  const abyss = $("abyss");
  abyss.replaceChildren();
  $("abyss-empty").hidden = !!(c && c.abyss.length);
  for (const a of (c && c.abyss) || []) {
    const until = a.until_ms ? ` · resets ${dayAndTime(a.until_ms)}` : "";
    abyss.append(
      plainRow(a.name, `layer ${a.layer}${until} · as of ${dayAndTime(c.abyss_ms)}`, a.owner || "nobody", a.owner ? "held" : "", "Who held it when the game last said"),
    );
  }
  const list = $("tickets");
  list.replaceChildren();
  const any = c && (c.odyle || c.tickets.length);
  $("tickets-empty").hidden = !!any;
  if (!any) return;
  $("tickets-when").textContent = `as of ${dayAndTime(c.tickets_ms)}`;
  if (c.odyle) {
    const [basic, charged] = c.odyle;
    list.append(plainRow("Odyle energy", `charged ${fmt(charged)}`, fmt(basic), "odyle", "Basic energy (charged energy below)"));
  }
  const unnamed = c.tickets.filter((t) => !t.name).length;
  const more = $("all-tickets");
  more.hidden = unnamed === 0;
  more.textContent = allTickets ? "hide unnamed tickets" : `show all ${c.tickets.length} tickets to name them`;
  for (const t of c.tickets.filter((t) => allTickets || t.name)) {
    let left = fmt(t.count) + (t.charged ? ` + ${fmt(t.charged)}` : "");
    if (t.time_ms != null) left = `${Math.floor(t.time_ms / 3600000)}h ${Math.floor((t.time_ms % 3600000) / 60000)}m`;
    const meta = t.name ? `#${t.id}${t.known === "likely" ? " · likely" : ""}` : "double-click to name it";
    const li = plainRow(t.name || `ticket #${t.id}`, meta, left, "", t.time_ms != null ? "Time left, as last sent" : "Entries left (+ charged)");
    const name = li.querySelector(".timer-name");
    name.title = t.known === "likely" ? "Likely, not proven (the checklist says why) · double-click to name it" : "Double-click to name it";
    name.addEventListener("dblclick", () => {
      const given = window.prompt(`Name for ticket #${t.id} (what it's for in game):`, t.known === "yours" ? t.name : "");
      if (given == null) return;
      invoke("rename_ticket", { id: t.id, name: given }).then(loadContents).catch(() => {});
    });
    list.append(li);
  }
}

$("all-tickets").addEventListener("click", () => {
  allTickets = !allTickets;
  drawContents();
});

async function loadContents() {
  try {
    contents = await invoke("contents");
  } catch {
    contents = null;
  }
  drawContents();
}

async function loadBosses() {
  try {
    bosses = await invoke("field_bosses");
  } catch {
    bosses = [];
  }
  draw();
}

function loadSettings() {
  return invoke("timer_settings")
    .then((s) => {
      if (REGIONS[s.region]) region = s.region;
      alerts = new Set(s.alerts);
      lead = s.alert_lead_min;
      favourites = new Set(s.favourites || []);
      favouritesOnly = !!s.favourites_only;
    })
    .catch(() => {})
    .finally(() => {
      drawRegions();
      draw();
    });
}

loadSettings().then(() => {
  loadBosses();
  loadContents();
});
// The region or alert time changed in the settings.
tauri.event.listen("timer-settings", loadSettings);
// Your faction's artifacts turned on or off in the settings.
tauri.event.listen("timer-settings", loadContents);
setInterval(() => {
  if (!document.hidden) draw();
}, 1000);
setInterval(() => {
  if (!document.hidden) {
    loadBosses();
    loadContents();
  }
}, 15_000);

// The pins, as the timer pins widget has them, and the world events the game says are on
// (with them: the app tells both when they change).
function loadPins() {
  invoke("timer_pins")
    .then((v) => {
      pins = new Set((v && v.pins) || []);
      worldEvents = (v && v.world_events) || [];
      invasionWatch = !!(v && v.invasion_watch);
      draw();
    })
    .catch(() => {});
}
tauri.event.listen("timer-pins", (e) => {
  pins = new Set((e.payload && e.payload.pins) || []);
  worldEvents = (e.payload && e.payload.world_events) || [];
  invasionWatch = !!(e.payload && e.payload.invasion_watch);
  draw();
});
loadPins();
