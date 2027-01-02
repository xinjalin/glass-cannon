// Your party's long cooldowns (you included): each member's skills of a minute or more, and
// party buffs of 30 s or more, that they've used this session; of a class with skills picked
// for it, just those, used or not, the party's before the player's own blocks and immunities
// (these with a small shield). As set up beside it on the overlay (widgets.rs →
// PartyCooldownsLook; who and what is in it, the app has seen to):
//   list   a line a skill, its name and time over its bar, side by side where there's room
//   rows   a line a member, their skills as icons with the time on them
//   grid   a cell a member
//   auto   a list for up to five, rows from six; the next one where the first is too tall
// each by player, or by class (then skill, then who has it). Never taller than the overlay:
// what doesn't fit gets a little smaller, and then the last ones are left out, and said so.
//
// The page is built again only as who or what is in it changes, and only then measured;
// between, each second changes the times and bars it's about and nothing else.

const POLL_MS = 250;
const LAYOUTS = ["list", "rows", "grid"];
// Auto: a list for this many members at most.
const LIST_MEMBERS = 5;
// Auto goes back to a roomier layout only once it has fitted this long: with what's shown
// coming and going (only what's cooling, say) it would jump each time.
const ROOMIER_MS = 10_000;
// How much smaller it's made to fit, before anyone is left out.
const SMALLER = [0.9, 0.8, 0.7];
// The overlay's height is looked at again every so many polls (2 s).
const ROOM_POLLS = 8;

let look = { layout: "auto", group: "player", columns: 0, size: 100, names: true, class_colours: true, show: "all", party_only: false, most: 0, you: "first", times: true, tracked: {} };

// ---------------------------------------------------------------- times

// Whole seconds, rounded up: nothing says 0 while it's still cooling.
const secondsLeft = (s) => (s.remaining_ms > 0 ? Math.ceil(s.remaining_ms / 1000) : 0);
// On an icon: seconds under a minute, else minutes, rounded up.
const short = (left) => (left < 60 ? String(left) : `${Math.ceil(left / 60)}m`);
// How much of its cooldown is left, 0 to 1, by the whole second (so that what's drawn by it
// changes once a second, not at every poll).
const share = (left, s) => Math.min(1, (left * 1000) / Math.max(1, s.full_ms || s.duration_ms));
// A picked skill its player hasn't been seen using is `unseen`: neither ready nor cooling, as
// they may not have it at all. Dimmed, with this for its time.
const UNSEEN = "–";
const stateOf = (left, s) => (left ? "cooling" : s.unseen ? "unseen" : "ready");
const says = (left, s, ready) => (left ? clock(left) : s.unseen ? UNSEEN : ready);
// A skill with several uses has a cooldown for each that's out: how many are running, after the
// time of the one that's back first ("0:19 x2"), and after "ready" once that one is ("ready x1").
// Nothing for any other skill, nor with all of them back.
const runs = (s) => (s.running ? `x${s.running}` : "");

// All on the page that goes with a cooldown: its key, the seconds last shown, and what puts
// new ones there.
let timed = [];
const keyOf = (m, s) => `${m.entity}/${s.skill}`;
function goes(m, s, node, write) {
  const t = { key: keyOf(m, s), left: null, state: null, runs: null, node, write };
  timed.push(t);
  tick(t, s);
}
function tick(t, s) {
  const left = secondsLeft(s);
  const state = stateOf(left, s);
  const running = runs(s);
  if (t.left === left && t.state === state && t.runs === running) return;
  if (t.state !== state) {
    if (t.state) t.node.classList.remove(t.state);
    t.node.classList.add(state);
    t.state = state;
  }
  t.left = left;
  t.runs = running;
  t.write(left, s);
}

// ---------------------------------------------------------------- parts

// Class icons by code, and one <img> of each used again (panel.js's iconImage).
const classIcons = new Map();
function classIcon(code) {
  if (code != null && !classIcons.has(code)) {
    classIcons.set(code, null);
    invoke("class_icon", { code })
      .then((url) => {
        classIcons.set(code, url);
        if (url) lastSeen.clear();
      })
      .catch(() => {});
  }
  const url = code != null ? classIcons.get(code) : null;
  const box = el("span", "pc-class");
  box.append(url ? iconImage(`class-${code}`, url) : el("span", "icon blank"));
  return box;
}
// (An icon that comes later is drawn at the next poll, all that came till then at once.)
function skillIcon(s) {
  const box = el("span", "pc-icon");
  box.append(iconFor(s.icon_key, s.name, () => {}));
  return box;
}
function skillName(s) {
  const skill = el("span", "pc-skill");
  skill.append(el("span", "pc-name", s.name || `#${s.skill}`));
  if (s.party) skill.append(sign("party", "pc-mark"));
  // (Picked, and a block or immunity of the player's own: partycooldowns.css has its shield.)
  if (s.personal) skill.append(el("span", "w-i pc-mark own"));
  return skill;
}
const ofClass = (code) => (code == null ? "" : ` c${code}`);
const who = (m) => el("span", `pc-who${ofClass(m.class_code)}${m.is_self ? " self" : ""}`, m.name);

// A skill as an icon, its time over it and a shade that clears as it comes back. How many of
// its uses are out is in its corner, with the times off as well: nothing else there says it.
function chip(m, s) {
  const c = el("span", `pc-chip${s.party ? " party" : ""}${s.personal ? " own" : ""}`);
  const sweep = el("span", "pc-sweep");
  const time = el("span", "pc-on");
  const count = el("span", "pc-runs");
  c.append(skillIcon(s), sweep, time, count);
  goes(m, s, c, (left, s) => {
    sweep.style.setProperty("--done", `${Math.round(360 * (1 - share(left, s)))}deg`);
    setText(time, !look.times ? "" : left ? short(left) : s.unseen ? UNSEEN : "");
    setText(count, runs(s));
  });
  return c;
}

// A line of the list: over the bar, whatever `parts` are, the time, and how many uses are out.
function line(m, s, icon, ...parts) {
  const row = el("div", "pc-line");
  const bar = el("span", "pc-bar");
  const fill = el("span", "pc-fill");
  const time = el("span", "pc-time");
  bar.append(fill);
  const over = el("span", "pc-over");
  const count = el("span", "pc-runs");
  over.append(...parts, time, count);
  row.append(icon, bar, over);
  goes(m, s, row, (left, s) => {
    // (Ready: empty, or full in the action bar's ready colour. partycooldowns.css)
    fill.style.transform = `scaleX(${share(left, s).toFixed(3)})`;
    setText(time, says(left, s, "ready"));
    setText(count, runs(s));
  });
  return row;
}

// Who has a skill, by class: their name, in green when it's ready, else the time beside it, and
// either way how many of their uses are out.
function owner(m, s) {
  const o = el("span", "pc-owner");
  const time = el("span", "pc-time");
  const count = el("span", "pc-runs");
  o.append(who(m), time, count);
  goes(m, s, o, (left, s) => {
    setText(time, says(left, s, ""));
    setText(count, runs(s));
  });
  return o;
}

// ---------------------------------------------------------------- by player

// One with many more skills than the others (you, all yours being known from the start) has
// a row of the grid to themselves, or the cells beside theirs would be as tall for nothing.
function wide(m, members) {
  return m.skills.length > 4 && members.length > 1 && members.every((o) => o === m || o.skills.length + 2 < m.skills.length);
}

const BY_PLAYER = {
  list: (members) =>
    members.map((m) => {
      const block = el("section", `pc-block${look.names ? "" : " bare"}`);
      const head = el("div", "pc-head");
      head.append(classIcon(m.class_code));
      if (look.names) head.append(who(m));
      const lines = el("div", "pc-lines");
      lines.append(...m.skills.map((s) => line(m, s, skillIcon(s), skillName(s))));
      block.append(head, lines);
      return block;
    }),
  rows: (members, cell = false) =>
    members.map((m) => {
      const row = el("section", `${cell ? "pc-cell" : "pc-row"}${look.names ? "" : " bare"}${cell && wide(m, members) ? " wide" : ""}`);
      const chips = el("span", "pc-chips");
      chips.append(...m.skills.map((s) => chip(m, s)));
      row.append(classIcon(m.class_code));
      if (look.names) row.append(who(m));
      row.append(chips);
      return row;
    }),
  grid: (members) => BY_PLAYER.rows(members, true),
};

// ---------------------------------------------------------------- by class

// Whether anything's been picked, for any class.
const picks = () => Object.values(look.tracked || {}).some((ids) => ids.length);
// By a skill's place among those picked for its class; one that isn't, after them.
const placeOf = (s) => s.place ?? Infinity;
const byPlace = (a, b) => (a === b ? 0 : a - b);

// Each class, then its skills, as picked or the longest first, then who has them: ready
// first, then soonest back, then those not seen using it.
function classesOf(members) {
  const classes = new Map();
  for (const m of members) {
    const key = m.class_code ?? -1;
    if (!classes.has(key)) classes.set(key, { code: m.class_code, name: m.class_name || "other", skills: new Map() });
    const c = classes.get(key);
    for (const s of m.skills) {
      const base = s.skill - (s.skill % 10_000);
      if (!c.skills.has(base)) c.skills.set(base, { skill: s, place: placeOf(s), who: [] });
      const g = c.skills.get(base);
      if (s.duration_ms > g.skill.duration_ms) g.skill = s;
      g.who.push({ m, s });
    }
  }
  const out = [...classes.values()].filter((c) => c.skills.size).sort((a, b) => a.name.localeCompare(b.name));
  for (const c of out) {
    c.skills = [...c.skills.values()].sort((a, b) => byPlace(a.place, b.place) || b.skill.duration_ms - a.skill.duration_ms || a.skill.skill - b.skill.skill);
    for (const g of c.skills) g.who.sort((a, b) => !!a.s.unseen - !!b.s.unseen || a.s.remaining_ms - b.s.remaining_ms || a.m.name.localeCompare(b.m.name));
  }
  return out;
}

const BY_CLASS = {
  // (The skill's icon and name once, on the first of those who have it.)
  list: (classes) =>
    classes.map((c) => {
      const block = el("section", "pc-block");
      const head = el("div", "pc-head");
      head.append(classIcon(c.code), el("span", `pc-who${ofClass(c.code)}`, c.name));
      const lines = el("div", "pc-lines");
      for (const g of c.skills) {
        const group = el("div", "pc-group");
        group.append(...g.who.map(({ m, s }, i) => line(m, s, i ? el("span", "pc-icon") : skillIcon(g.skill), i || !look.names ? el("span", "pc-skill") : skillName(g.skill), who(m))));
        lines.append(group);
      }
      block.append(head, lines);
      return block;
    }),
  rows: (classes, cell = false) =>
    classes.flatMap((c) =>
      c.skills.map((g, i) => {
        const row = el("section", `${cell ? "pc-cell" : "pc-row"} by-skill${i ? "" : " first"}${look.names ? "" : " bare"}`);
        const owners = el("span", "pc-owners");
        owners.append(...g.who.map(({ m, s }) => owner(m, s)));
        row.append(skillIcon(g.skill));
        if (look.names) row.append(skillName(g.skill));
        row.append(owners);
        return row;
      }),
    ),
  grid: (classes) => BY_CLASS.rows(classes, true),
};

// What's left out for want of room, in words.
function leftOut(n, layout) {
  const what = look.group !== "class" ? ["player", "players"] : layout === "list" ? ["class", "classes"] : ["skill", "skills"];
  return `+${n} more ${what[n === 1 ? 0 : 1]}: no room on the screen`;
}

// ---------------------------------------------------------------- drawing, and fitting

// How tall it may be: as tall as the overlay (the widget moves up as it grows; hud.js).
let room = Infinity;
let polls = 0;
function seeRoom() {
  if (polls++ % ROOM_POLLS) return;
  try {
    // (A pixel less: the box is given one to spare. panel.js)
    room = window.parent.innerHeight - 1;
  } catch {
    room = Infinity;
  }
}
// How wide it is: kept, and not asked for at every poll (that has the page laid out).
let width = innerWidth;
window.addEventListener("resize", () => (width = innerWidth));
// How tall it wants to be, whatever box it has now (as panel.js tells the overlay).
function tall() {
  const scroll = $("panel").querySelector(".scroll");
  return Math.ceil($("panel").scrollHeight + scroll.scrollHeight - scroll.clientHeight);
}
const sized = (k) => ($("panel").style.fontSize = `${(look.size / 100) * k}em`);

let blocks = [];
function put(layout, members) {
  timed = [];
  blocks = look.group === "class" ? BY_CLASS[layout](classesOf(members)) : BY_PLAYER[layout](members);
  const list = $("members");
  list.dataset.layout = layout;
  list.dataset.group = look.group;
  keep(blocks.length, layout);
}
function keep(n, layout) {
  $("members").replaceChildren(...blocks.slice(0, n));
  $("more").hidden = n === blocks.length;
  setText($("more"), n === blocks.length ? "" : leftOut(blocks.length - n, layout));
}

// The layout auto has, and since when a roomier one would do.
let had = null;
let roomier = 0;
function draw(members, people) {
  const auto = !LAYOUTS.includes(look.layout);
  $("panel").classList.toggle("class-colours", !!look.class_colours);
  $("members").style.setProperty("--pc-cols", look.columns ? `repeat(${look.columns}, minmax(0, 1fr))` : "repeat(auto-fill, minmax(min(8.5em, 100%), 1fr))");
  // (By class a line has two names on it, the skill's and who has it: wider.)
  $("members").style.setProperty("--pc-list", look.columns ? `auto ${look.columns}` : look.group === "class" && look.names ? "19em auto" : "13em auto");
  $("members").style.setProperty("--pc-rows", look.columns ? `auto ${look.columns}` : "19em auto");
  sized(1);
  let best = null;
  let on = null;
  const height = (layout) => {
    put(layout, members);
    on = layout;
    return tall();
  };
  for (const layout of auto ? LAYOUTS.slice(people > LIST_MEMBERS ? 1 : 0) : [look.layout]) {
    const h = height(layout);
    if (!best || h < best.h) best = { layout, h };
    if (h <= room) break;
  }
  if (auto && members.length) {
    const now = performance.now();
    if (had && LAYOUTS.indexOf(best.layout) < LAYOUTS.indexOf(had)) {
      roomier ||= now;
      if (now - roomier < ROOMIER_MS) best = { layout: had, h: height(had) };
      else roomier = 0;
    } else roomier = 0;
    had = best.layout;
  } else {
    had = null;
    roomier = 0;
  }
  if (on !== best.layout) best.h = height(best.layout);
  if (best.h > room) squeeze(best.layout);
}
// Too tall as it is: a little smaller, then without the last ones, and with one alone that's
// still too tall, as small as it takes.
function squeeze(layout) {
  for (const k of SMALLER) {
    sized(k);
    if (tall() <= room) return;
  }
  let fits = 1;
  let most = blocks.length;
  while (fits < most) {
    const n = Math.ceil((fits + most) / 2);
    keep(n, layout);
    if (tall() <= room) fits = n;
    else most = n - 1;
  }
  keep(fits, layout);
  const h = tall();
  if (h > room) sized((SMALLER.at(-1) * room) / h);
}

// What the page is built from, all but the time: the same, and only the times change. By
// class, who comes first and how long the times are written goes by the time left as well.
function shapeOf(members) {
  const all = members.map((m) => [m.entity, m.name, m.class_code, m.class_name, m.is_self, m.skills.map((s) => [s.skill, s.name, s.icon_key, s.party, s.personal])]);
  if (look.group !== "class") return all;
  return [all, classesOf(members).map((c) => c.skills.map((g) => g.who.map(({ m, s }) => [m.entity, says(secondsLeft(s), s, "").length + runs(s).length])))];
}

const EMPTY = {
  all: "Your party's long cooldowns show here once they've used them: 60 s or more, and party buffs of 30 s or more.",
  picked: "Nothing to show yet. The skills you picked show here as soon as a player of that class is in your party; the other classes' long cooldowns once they've used them.",
  cooling: "None of your party's long cooldowns is running.",
  ready: "None of your party's long cooldowns is ready.",
};

async function refresh() {
  let party;
  try {
    party = await invoke("party_cooldowns");
  } catch {
    return;
  }
  // (One with nothing to show, by what's chosen to show, isn't among them; `people` counts
  // them all, so that auto doesn't change its layout as cooldowns run out.)
  const members = (party && party.members) || [];
  const people = (party && party.people) || members.length;
  seeRoom();
  if (roomier && performance.now() - roomier >= ROOMIER_MS) lastSeen.delete("party");
  // (The appearance too: its font and text size make it another height.)
  if (!unchanged("party", [look, room, width, appliedAppearance, people > LIST_MEMBERS, people > 0, shapeOf(members)])) {
    setText($("empty"), (people > 0 && EMPTY[look.show]) || (picks() ? EMPTY.picked : EMPTY.all));
    $("empty").hidden = members.length > 0;
    draw(members, people);
    return;
  }
  const now = new Map(members.flatMap((m) => m.skills.map((s) => [keyOf(m, s), s])));
  for (const t of timed) {
    const s = now.get(t.key);
    if (s) tick(t, s);
  }
}

function newLook(l) {
  if (!l) return;
  look = { ...look, ...l };
  // (A layout picked is there at once.)
  had = null;
  roomier = 0;
  refresh();
}
invoke("party_cooldowns_look").then(newLook).catch(() => {});
tauri.event.listen("party-cooldowns-look", (e) => newLook(e.payload));
onTick(POLL_MS, () => {
  if (!document.hidden) return refresh();
});
refresh();

// The bars in the action bar's colours, when the settings say so (cooldowns → action bar's
// colours).
invoke("cooldowns_look")
  .then((l) => applyCooldownBars(l && l.bar))
  .catch(() => {});
tauri.event.listen("cooldowns-look", (e) => applyCooldownBars(e.payload && e.payload.bar));
