// The game's recurring events on a fixed schedule in each region's time, shared by the
// timers window and the meter's alerts. Argo, the sieges, the siege bosses and Nahma, and
// Korea's and Taiwan's Watcher Kaira, follow NCSOFT's patch notes (global: 4 November and
// 30 December 2026; Korea and Taiwan: 28 October, 11 November and 23 December 2026), the
// rest Questlog's list (2026-10). Times are minutes after midnight in the region's time
// zone, days 0 = Sunday. `minutes` is how long it's on: one length for every start, or one
// per start; none where it isn't known. `notes`: more to say of it, in its hover (a region's
// own after the schedule's).
//
// The global times of the sieges, their bosses and Nahma are Lower Reshanta's (4 November:
// 21:00 and 21:30). Middle Reshanta's are the same in Asia, by our recordings, but the notes
// of 30 December have them an hour before, 20:00 and 20:30 "PST/CET". No recording from NA or
// EU says which it is there, so their hovers tell of it and the times stay. The notes name no
// clock for Latin America, and none at all for Argo: both take the region's own.

// Arena of Tactics (10v10) opens 11:00-14:00 and 19:00-21:00 in the region's time (as
// LOXIN's timers have it, 2026-10); its Asian times aren't known.
const ARENA = { "arena-tactics": { times: [11 * 60, 19 * 60], minutes: [180, 120] } };

const NAHMAS = "Enraged Guardian Lord Nahma, in Middle Reshanta, comes at the same time";
const earlier = (what) => [`${what} an hour before these times, by the game's notes (not seen in game yet): no alert for that`];
const MIDDLE_EARLIER = {
  "artifact-siege": earlier("Middle Reshanta's siege starts"),
  "siege-bosses": earlier("Middle Reshanta's come"),
  "guardian-lord-nahma": earlier("Enraged Guardian Lord Nahma, in Middle Reshanta, comes"),
};
const LA_UNSURE = ["Not confirmed for LA: the game's notes name only the NA and EU clocks"];
const LA_NOTES = { "artifact-siege": LA_UNSURE, "siege-bosses": LA_UNSURE, "guardian-lord-nahma": LA_UNSURE };

const REGIONS = {
  as: { label: "Asia", schedule: "global", timeZone: "Asia/Tokyo", notes: { "guardian-lord-nahma": [NAHMAS] } },
  naw: { label: "NA", schedule: "global", timeZone: "America/Los_Angeles", extra: ARENA, notes: MIDDLE_EARLIER },
  eu: { label: "EU", schedule: "global", timeZone: "Europe/Berlin", extra: ARENA, notes: MIDDLE_EARLIER },
  la: { label: "LA", schedule: "global", timeZone: "America/Sao_Paulo", extra: ARENA, notes: LA_NOTES },
  kr: { label: "Korea", schedule: "kr", timeZone: "Asia/Seoul" },
  tw: { label: "Taiwan", schedule: "tw", timeZone: "Asia/Taipei" },
};

const at = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
// From `first`, every `step` minutes until midnight.
const every = (first, step) => {
  const out = [];
  for (let t = at(first); t < 1440; t += step) out.push(t);
  return out;
};
const THU_SAT = [4, 6];
const WED_SAT = [3, 6];
const SUN_FRI = [0, 5];
// Watcher Kaira in Korea and Taiwan. (Their siege bosses were taken out on 11 November 2026.)
const KAIRA_FOUR = [at("01:00"), at("09:00"), at("13:00"), at("21:00")];

const EVENTS = {
  "spacetime-rift": "Spacetime Rift",
  "shugo-festival": "Shugo Festival",
  "dimensional-invasion": "Dimensional Invasion",
  "watcher-kaira": "Watcher Kaira",
  "argo-spirit-king": "Argo, the Spirit King",
  "artifact-siege": "Artifact Siege",
  "siege-bosses": "Siege Bosses",
  "guardian-lord-nahma": "Guardian Lord Nahma",
  "arena-tactics": "Arena of Tactics (10v10)",
  "daily-reset": "Daily reset",
  "weekly-reset": "Weekly reset",
};

const shared = {
  "spacetime-rift": { times: every("02:00", 180), minutes: 60 },
  "shugo-festival": { times: every("00:00", 60), minutes: 10 },
  "dimensional-invasion": { times: every("00:30", 60), minutes: 13 },
};
// The global client's sieges and Nahma: servers are matched in groups, and some groups start
// later. Seen in recordings from Asia only: 5 minutes, and for the siege, before the servers
// were matched anew on 30 December, 10.
const LATER = "Some servers start 5 minutes later (seen in Asia)";
const SIEGE_LATER = "Some servers start 5 or 10 minutes later (seen in Asia)";
const ARGO_CLOCK = "The game's notes name no time zone for it: this takes the region's own (not seen in game yet)";
const SIEGE_BOSSES = "Lower Reshanta: Executors Kaira, Argo and Tamasa (not Argo, the Spirit King)\nMiddle Reshanta: Turncoat Ducal, Executioner Dramos, Ravager Marakha";
const SCHEDULES = {
  global: {
    ...shared,
    "watcher-kaira": { times: every("01:00", 180) },
    "argo-spirit-king": { times: [at("10:30"), at("22:30")], notes: [ARGO_CLOCK] },
    "artifact-siege": { days: THU_SAT, times: [at("21:00")], minutes: 30, notes: [SIEGE_LATER] },
    "siege-bosses": { days: THU_SAT, times: [at("21:30")], minutes: 30, notes: [SIEGE_BOSSES, LATER] },
    "guardian-lord-nahma": { days: SUN_FRI, times: [at("21:00")], minutes: 30, notes: [LATER] },
    "daily-reset": { times: [at("16:00")], timeZone: "Asia/Seoul" },
    "weekly-reset": { days: [3], times: [at("16:00")], timeZone: "Asia/Seoul" },
  },
  kr: {
    ...shared,
    "watcher-kaira": { times: KAIRA_FOUR },
    "argo-spirit-king": { times: [at("09:00"), at("21:00")] },
    // One start for each group of matched servers, 20 minutes apart.
    "artifact-siege": { days: WED_SAT, times: [at("21:20"), at("21:40"), at("22:00")], minutes: 30 },
    "guardian-lord-nahma": { days: SUN_FRI, times: [at("21:20"), at("21:40"), at("22:00")], minutes: 30, notes: [NAHMAS] },
    "daily-reset": { times: [at("05:00")] },
    "weekly-reset": { days: [3], times: [at("05:00")] },
  },
  tw: {
    ...shared,
    "watcher-kaira": { times: KAIRA_FOUR },
    "argo-spirit-king": { times: [at("09:00"), at("21:00")] },
    "artifact-siege": { days: WED_SAT, times: [at("21:20")], minutes: 30 },
    "guardian-lord-nahma": { days: SUN_FRI, times: [at("21:20")], minutes: 30, notes: [NAHMAS] },
    "daily-reset": { times: [at("05:00")] },
    "weekly-reset": { days: [3], times: [at("05:00")] },
  },
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Soon: highlighted in the list.
const SOON_MS = 15 * 60_000;

// The wall clock in a time zone: its date, minutes after midnight, weekday, and how far
// ahead of UTC it is (minutes).
const zoneFormats = new Map();
function zoned(now, timeZone) {
  if (!zoneFormats.has(timeZone)) {
    zoneFormats.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
        weekday: "short",
      }),
    );
  }
  const p = Object.fromEntries(zoneFormats.get(timeZone).formatToParts(now).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return {
    y: +p.year,
    m: +p.month - 1,
    d: +p.day,
    weekday: DAY_NAMES.indexOf(p.weekday),
    offsetMin: Math.round((asUtc - now) / 60_000),
  };
}

// How long an event's `i`th start of the day is on (minutes).
const lastsMin = (event, i) => (Array.isArray(event.minutes) ? event.minutes[i] : event.minutes) || 0;

// How far ahead of UTC a zone is at a moment (minutes), kept by the hour: clocks change on
// the hour, and the pages ask every second.
const offsets = new Map();
function offsetAt(ms, timeZone) {
  const key = `${timeZone} ${Math.floor(ms / 3_600_000)}`;
  if (!offsets.has(key)) {
    if (offsets.size > 5000) offsets.clear();
    offsets.set(key, zoned(ms, timeZone).offsetMin);
  }
  return offsets.get(key);
}

// How far ahead of UTC a zone is over some days: one offset, or two where its clocks change.
function offsetsOver(from, to, timeZone) {
  const before = offsetAt(from, timeZone);
  const after = offsetAt(to, timeZone);
  return before === after ? [before] : [before, after];
}

// When a zone's clocks show a date and time (`wall`, written as if it were UTC), given its
// offsets then: one moment, but as the clocks change, none for an hour they skip and two for
// one they show twice.
function momentsAt(wall, timeZone, over) {
  if (over.length === 1) return [wall - over[0] * 60_000];
  return over.filter((o) => offsetAt(wall - o * 60_000, timeZone) === o).map((o) => wall - o * 60_000);
}

// An event's starts from today on, as { start (ms since 1970), minutes }, in order: a week of
// them, or three for one on set days, so that the hover has three of a weekly one too.
function starts(event, timeZone, now) {
  const z = zoned(now, timeZone);
  const days = event.days ? 21 : 7;
  const over = offsetsOver(now - 2 * 86_400_000, now + (days + 2) * 86_400_000, timeZone);
  const out = [];
  for (let k = 0; k <= days; k++) {
    if (event.days && !event.days.includes((z.weekday + k) % 7)) continue;
    event.times.forEach((t, i) => {
      for (const start of momentsAt(Date.UTC(z.y, z.m, z.d + k) + t * 60_000, timeZone, over)) out.push({ start, minutes: lastsMin(event, i) });
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

// An event's start to show: { start, minutes }, or null. The one going on, or else the next.
// Where one comes while another is on (Korea's sieges, by server group), it's the one that
// began last, and the next once that's within `lead` (ms): when its alert is due.
function next(event, timeZone, now, lead = 0) {
  const all = starts(event, timeZone, now);
  const on = all.filter((s) => s.start <= now && s.start + s.minutes * 60_000 > now).at(-1);
  const coming = all.find((s) => s.start > now);
  const overlaps = on && coming && coming.start < on.start + on.minutes * 60_000;
  return (overlaps && coming.start - now <= lead ? coming : on || coming) || null;
}

// The next `n` starts after now (not the one going on), for the timers' hover.
function nextStarts(event, timeZone, now, n) {
  return starts(event, timeZone, now)
    .filter((s) => s.start > now)
    .slice(0, n);
}

// A region's events: its schedule and its own extras, each with the region's own notes.
function regionEvents(regionKey) {
  const r = REGIONS[regionKey] || REGIONS.as;
  const events = { ...SCHEDULES[r.schedule], ...(r.extra || {}) };
  for (const [id, notes] of Object.entries(r.notes || {})) events[id] = { ...events[id], notes: [...(events[id].notes || []), ...notes] };
  return { r, events };
}

// Upcoming starts in a region within `withinMs`: [{ id, name, e, start, minutes, timeZone }],
// soonest first. `lead`: as `next` has it.
function upcoming(regionKey, now, withinMs, lead = 0) {
  const { r, events } = regionEvents(regionKey);
  return Object.entries(events)
    .map(([id, e]) => {
      const timeZone = e.timeZone || r.timeZone;
      const n = next(e, timeZone, now, lead);
      return { id, name: EVENTS[id] || id, e, timeZone, start: n && n.start, minutes: n ? n.minutes : 0 };
    })
    .filter((x) => x.start != null && x.start - now <= withinMs)
    .sort((a, b) => a.start - b.start);
}

// Every start in a region from `from` to `to` (ms since 1970): [{ id, name, start }]. For the
// alerts: where servers start in turns (Korea's sieges) the next one comes while the one
// before is still on, and `upcoming` has one of them at a time.
function startsBetween(regionKey, from, to) {
  const { r, events } = regionEvents(regionKey);
  return Object.entries(events).flatMap(([id, e]) =>
    starts(e, e.timeZone || r.timeZone, from)
      .filter((s) => s.start >= from && s.start <= to)
      .map((s) => ({ id, name: EVENTS[id] || id, start: s.start })),
  );
}

// A field boss whose time passed this long ago may have been killed since: counted from when
// it spawned, or from the last world map that showed it up, whichever is later. Middle
// Reshanta's (map 22) come on set days, for the half hour the schedule gives them.
const BOSS_STALE_MS = 3 * 3_600_000;
const MIDDLE_RESHANTA = 22;
const MIDDLE_STALE_MS = 30 * 60_000;
const bossStale = (b, now) => b.time_ms <= now && now - Math.max(b.time_ms, b.seen_ms || 0) > (b.map === MIDDLE_RESHANTA ? MIDDLE_STALE_MS : BOSS_STALE_MS);

// The Dimensional Invasion as the game says it (settings → alerts → invasions from the
// game; invasions.rs gives `world_events`): the invasion on now, the one with its entry
// open first, or null. Only one of the three invasions is known by its number; the others
// are a Dimensional Invasion, no more. The game says nothing before an entry opens, and
// an hour it says nothing about isn't an hour with no invasion.
const INVASION_ID = "dimensional-invasion";
function gameInvasion(events, now) {
  const on = (events || []).filter((e) => e.kind === "invasion" && e.to_ms > now);
  on.sort((a, b) => a.state - b.state || b.from_ms - a.from_ms);
  return on[0] || null;
}
// Its name: which invasion, where that's known.
const invasionName = (e) => (e && e.name ? `${EVENTS[INVASION_ID]}: ${e.name}` : EVENTS[INVASION_ID]);
