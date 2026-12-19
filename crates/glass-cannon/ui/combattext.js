// One area of the scrolling combat text (combattext.rs; which area: combattextid.js): the
// damage you deal, the damage you take, the healing you get or the healing you give, each
// number scrolling through the widget's box as it happens.
//
// A number starts at one edge of the box and goes to the other: along an arc that bows
// left or right, in a straight line, or not at all (a list: each number in the next free
// row, fading where it stands). A critical hit is bigger and pops as it appears; critical
// hits can have a column of their own beside the rest. Hits of one skill landing together
// count up in one number ("×3"), small amounts can be left out, and numbers that come
// faster than they can be read wait their turn, a row apart.
//
// The app sends each event as it reads it (combattext.rs → push), so a number is up as
// soon as its hit is known; the widget asks only as it loads and now and then after, for
// anything that didn't arrive. A number shows whole at once (no fading in).
//
// Only transforms and opacity move, by the browser's own animations: nothing here runs
// each frame. Names come from the game data and are set with textContent, never innerHTML.

// How often it asks for what it may have missed (ms); what's sent to it comes by itself.
const POLL_MS = 1000;
// At speed 100: how fast a number goes at a steady speed (px a second), the time it takes
// over its way when every number crosses its area in the same time, and a list row's stay.
const STEADY_PX_S = 95;
const TRAVEL_MS = 2600;
const STAY_MS = 1900;
// A critical hit is this much taller than a row, and, crossing in a set time, slower.
const CRIT_SLOWER = 1.2;
const CRIT_TALLER = 1.4;
// Hits of one skill this close together (ms) are one number.
const MERGE_MS = 450;
// The most numbers moving at once, and waiting their turn, in a column.
const MOST_LIVE = 28;
const MOST_WAITING = 14;
// The text's size at 100 (px), and a row's height in text sizes.
const TEXT_PX = 20;
const ROW = 1.35;
// While the overlay's arranged: a sample number this often (ms).
const SAMPLE_MS = 650;

const MISSES = { evaded: "evaded", resisted: "resisted", immune: "immune" };
const box = $("ct");
box.dataset.area = AREA;

// The area's settings (combattext.rs → AreaSetup), as it is at first until they come.
let setup = { motion: "arc", direction: "up", side: "right", align: "center", crits: "inline", crit_gap: 60, steady: true, size: 100, speed: 100, opacity: 100, icon: true, name: false, short: true, merge: true, ticks: true, misses: true, crit_pop: true, minimum: 0, who: false, colour: null, crit_colour: null };
let editing = false;
// The last event seen (its number); none yet: from now on.
let last = null;
let asking = false;

// A column of numbers: those on their way (or standing, in a list), those waiting their
// turn, when the last one started and how tall it was, and a list's next row. The area is
// one column, or two when critical hits have their own.
const column = () => ({ live: [], waiting: [], lastStart: 0, lastHeight: 0, pump: null, row: 0 });
const columns = { main: column(), crit: column() };
const all = () => [columns.main, columns.crit].flatMap((c) => [...c.live, ...c.waiting]);
const split = () => setup.crits === "left" || setup.crits === "right";
const columnOf = (l) => (split() && l.crit && !l.miss ? columns.crit : columns.main);

// (Whatever Windows' own "show animations" is set to: it used to force the list, so with
// animations off there, as many players have them, choosing arc or straight did nothing.
// How the numbers move is this setting's to say, and the list is its no-motion choice.)
const still = () => setup.motion === "static";
const textPx = () => (TEXT_PX * setup.size) / 100;
const rowPx = () => textPx() * ROW;

function applySetup() {
  box.dataset.align = setup.align;
  const s = box.style;
  s.setProperty("--ct-size", String(setup.size / 100));
  s.setProperty("--ct-opacity", String(setup.opacity / 100));
  for (const [k, v] of [["--ct-colour", setup.colour], ["--ct-crit", setup.crit_colour]]) {
    if (v) s.setProperty(k, v);
    else s.removeProperty(k);
  }
  // What's showing is drawn again as the settings have it now.
  for (const l of all()) fill(l);
  hint();
}

// While arranging: the area's name in its box, so an empty one can be told from the rest.
function hint() {
  let h = box.querySelector(".ct-hint");
  if (!editing) {
    if (h) h.remove();
    return;
  }
  if (!h) {
    h = el("div", "ct-hint");
    box.prepend(h);
  }
  setText(h, `combat text · ${AREA_LABELS[AREA]}`);
}

function amountText(n) {
  const text = setup.short ? fmt(n) : Math.round(n).toLocaleString("en-US");
  return AREA === "taken" ? `−${text}` : AREA === "dealt" ? text : `+${text}`;
}

// A number's content: the icon, the amount (or what the miss was), how many hits it
// stands for, the skill's name, and who.
function fill(l) {
  const kids = [];
  if (setup.icon && l.icon_key != null) {
    const url = icons.get(l.icon_key);
    if (url) {
      const img = el("img", "ct-icon");
      img.src = url;
      img.alt = "";
      kids.push(img);
    } else if (!icons.has(l.icon_key)) {
      // Asked for once; numbers after it have it.
      iconFor(l.icon_key);
    }
  }
  kids.push(el("span", "ct-num", l.miss ? MISSES[l.miss] || "missed" : amountText(l.amount)));
  if (!l.miss && l.hits > 1) kids.push(el("span", "ct-x", `×${l.hits}`));
  // Damage that bounced back: yours on you, or another's off you.
  if (l.reflected) kids.push(el("span", "ct-x", "reflected"));
  if (setup.name && l.name) kids.push(el("span", "ct-name", l.name));
  if (setup.who && l.who) kids.push(el("span", "ct-who", l.who));
  morph(l.pop, kids);
  l.line.classList.toggle("crit", !!l.crit && !l.miss);
  l.line.classList.toggle("tick", !!l.tick && !l.crit && !l.miss);
  l.line.classList.toggle("miss", !!l.miss);
}

// What merges with what: the same skill, the same kind of thing. A critical hit only with
// critical hits: merged with the rest, nearly every number would be a crit's size and
// colour, and the crits wouldn't stand out.
const keyOf = (e) => `${e.skill}|${e.miss || ""}|${e.tick ? "t" : ""}|${e.crit ? "c" : ""}|${e.fall ? "f" : ""}|${e.who || ""}|${e.reflected ? "r" : ""}`;

function make(e, now) {
  const line = el("div", "ct-line");
  const bow = el("div", "ct-bow");
  const pop = el("div", "ct-pop");
  bow.append(pop);
  line.append(bow);
  const l = { key: keyOf(e), at: now, line, pop, bow, amount: e.amount, hits: e.hits || 1, crit: e.crit, tick: e.tick, miss: e.miss, name: e.name, who: e.who, icon_key: e.icon_key, started: 0, reflected: !!e.reflected };
  fill(l);
  return l;
}

// Takes an event: left out, counted into a number that's just come, or a number of its own.
function take(e) {
  if (e.miss ? !setup.misses : e.amount < setup.minimum) return;
  if (e.tick && !setup.ticks) return;
  const now = performance.now();
  if (setup.merge) {
    const key = keyOf(e);
    const into = all().find((l) => l.key === key && now - l.at < MERGE_MS);
    if (into) {
      into.amount += e.amount;
      into.hits += e.hits || 1;
      fill(into);
      // A nudge, so the count is seen going up.
      const num = into.pop.querySelector(".ct-num");
      if (into.started && num) num.animate([{ transform: "scale(1.22)" }, { transform: "scale(1)" }], { duration: 140, easing: "ease-out" });
      return;
    }
  }
  const l = make(e, now);
  const c = columnOf(l);
  c.waiting.push(l);
  // More than can wait: the oldest that isn't a crit goes unseen.
  while (c.waiting.length > MOST_WAITING) {
    const i = c.waiting.findIndex((w) => !w.crit);
    c.waiting.splice(i < 0 ? 0 : i, 1);
  }
  run(c);
}

function gone(c, l) {
  const i = c.live.indexOf(l);
  if (i >= 0) c.live.splice(i, 1);
  clearTimeout(l.timer);
  l.line.remove();
}

// A column's place across the area: all of it, or, with critical hits in a column of
// their own, the half on their side for them and the other half for the rest, each moved
// out by half the gap set (past the widget's edge if need be), so one column's numbers and
// their "×3" don't run under the other's.
function spanOf(c) {
  const w = box.clientWidth;
  if (!split()) return [0, w];
  const critsLeft = setup.crits === "left";
  const out = (setup.crit_gap || 0) / 2;
  return (c === columns.crit) === critsLeft ? [-out, w / 2 - out] : [w / 2 + out, w + out];
}

// Where a number sits about its start, by the area's justification: its left edge on the
// column's left, its middle on the column's middle, or its right edge on the column's right.
const ANCHOR = { left: "0", center: "-50%", right: "-100%" };
const startX = ([from, to]) => (setup.align === "left" ? from : setup.align === "right" ? to : (from + to) / 2);

// How tall a number is: a row, a crit more, a tick or a miss less.
const heightOf = (l) => rowPx() * (l.crit && !l.miss ? CRIT_TALLER : l.tick || l.miss ? 0.8 : 1);

// How far a number goes (px), and how long it takes (ms): at a steady speed, the same in
// every area and for every number; otherwise the same time whatever the distance (a
// taller area's numbers go faster), and a crit that pops a little longer.
const farOf = (l) => Math.max(0, box.clientHeight - heightOf(l));
function travelMs(l) {
  if (setup.steady) return Math.max(400, (farOf(l) / ((STEADY_PX_S * setup.speed) / 100)) * 1000);
  return ((TRAVEL_MS * 100) / setup.speed) * (l.crit && !l.miss && setup.crit_pop ? CRIT_SLOWER : 1);
}

// The pop and the fade: whole from its first moment (no fading in: the number is late
// enough by the time it's known), a crit shrinking to its size from bigger, then away.
function popOf(l, ms, fadeFrom) {
  const grow = l.crit && !l.miss && setup.crit_pop ? "scale(1.75)" : "scale(1.12)";
  // (About 110 ms, however long the whole takes.)
  const settled = Math.min(0.2, 110 / ms);
  return l.pop.animate([{ opacity: 1, transform: grow }, { offset: settled, opacity: 1, transform: "scale(1)" }, { offset: fadeFrom, opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1)" }], { duration: ms, fill: "forwards" });
}

// Starts a number on its way.
function start(c, l, now) {
  const span = spanOf(c);
  const h = box.clientHeight;
  const up = setup.direction === "up";
  const ax = ANCHOR[setup.align];
  l.line.style.left = `${startX(span)}px`;
  box.append(l.line);
  c.live.push(l);
  l.started = now;
  let whole;
  if (still()) {
    // A list: the next row, from the edge the list grows from.
    const rows = Math.max(1, Math.floor(h / rowPx()));
    const at = c.row % rows;
    c.row = at + 1;
    // Whatever still stands in that row makes way.
    for (const other of c.live.filter((o) => o !== l && o.row === at)) gone(c, other);
    l.row = at;
    const y = up ? h - rowPx() * (at + 1) : rowPx() * at;
    l.line.style.transform = `translate(${ax}, ${y}px)`;
    whole = (STAY_MS * 100) / setup.speed;
    popOf(l, whole, 0.75);
  } else {
    const far = farOf(l);
    const [from, to] = up ? [far, 0] : [0, far];
    whole = travelMs(l);
    l.line.animate([{ transform: `translate(${ax}, ${from}px)` }, { transform: `translate(${ax}, ${to}px)` }], { duration: whole, fill: "forwards", easing: "linear" });
    if (setup.motion === "arc") {
      // Out and back: fastest at the ends, slowest at its furthest. With critical hits in
      // a column of their own, each column bows away from the other, whatever the side
      // set: bowing the same way, one column's numbers swung through the other's.
      const critsLeft = setup.crits === "left";
      const side = split() ? ((c === columns.crit) === critsLeft ? "left" : "right") : setup.side;
      const reach = Math.min(150, Math.max(36, (span[1] - span[0]) * 0.45)) * (side === "left" ? -1 : 1);
      l.bow.animate(
        [
          { transform: "translateX(0)", easing: "cubic-bezier(0.33, 0.66, 0.66, 1)" },
          { transform: `translateX(${reach}px)`, easing: "cubic-bezier(0.33, 0, 0.66, 0.33)" },
          { transform: "translateX(0)" },
        ],
        { duration: whole, fill: "forwards" },
      );
    }
    popOf(l, whole, 0.78);
  }
  l.timer = setTimeout(() => gone(c, l), whole + 40);
}

// How long after the number before it `l` may start: the time that one takes to make room
// for it, half of each one's height (a list has rows of its own: at once).
function gapMs(c, l) {
  if (still()) return 40;
  const room = (c.lastHeight + heightOf(l)) / 2;
  const far = Math.max(rowPx(), farOf(l));
  return Math.min(1100, travelMs(l) * (room / far));
}

// Starts a column's waiting numbers, each a row behind the one before. The first, with
// nothing just ahead of it, starts at once.
function run(c) {
  if (c.pump) return;
  const next = () => {
    c.pump = null;
    if (!c.waiting.length) return;
    const now = performance.now();
    const wait = c.lastStart + gapMs(c, c.waiting[0]) - now;
    if (wait > 4) {
      c.pump = setTimeout(next, wait);
      return;
    }
    while (c.live.length >= MOST_LIVE) gone(c, c.live[0]);
    const l = c.waiting.shift();
    c.lastStart = now;
    start(c, l, now);
    c.lastHeight = heightOf(l);
    if (c.waiting.length) c.pump = setTimeout(next, gapMs(c, c.waiting[0]));
  };
  next();
}

// While arranging: made-up numbers, so the area's place, size and settings can be seen.
function sample() {
  const roll = Math.random();
  const heal = AREA === "healed" || AREA === "heals";
  const big = AREA === "taken" ? 9000 : heal ? 6000 : 48000;
  take({
    amount: Math.round(big * (0.15 + Math.random())),
    skill: 1 + Math.floor(Math.random() * 4),
    crit: !heal && roll > 0.7,
    tick: roll < 0.12,
    miss: !heal && roll > 0.12 && roll < 0.17 ? "evaded" : null,
    hits: roll > 0.6 && roll < 0.68 ? 3 : 1,
    name: "Sample skill",
    who: AREA === "heals" || AREA === "healed" ? "Player" : null,
    icon_key: null,
  });
}

// Events from the app, sent or asked for: each once, by its number.
function taken(events) {
  for (const e of events) {
    if (e.area && e.area !== AREA) continue;
    if (last != null && e.seq <= last) continue;
    last = e.seq;
    if (!editing && !document.hidden) take(e);
  }
}

// Asks for what may have been missed (and, the first time, where the numbering stands).
async function ask() {
  if (document.hidden) {
    // Hidden, nothing's watched: what comes meanwhile isn't played back afterwards.
    last = null;
    return;
  }
  if (asking) return;
  asking = true;
  try {
    const got = await invoke("combat_text", { area: AREA, after: last });
    if (last == null) last = got.last;
    else taken(got.events);
  } catch {
    // Next time, then.
  } finally {
    asking = false;
  }
}

window.addEventListener("message", (e) => {
  if (e.data && e.data.type === "gc-editing") {
    editing = !!e.data.on;
    hint();
  }
});
tauri.event.listen("combat-text", (e) => {
  // (Before the first answer there's no numbering to go by: from this one on.)
  if (!e.payload || document.hidden) return;
  if (last == null) last = e.payload.events.length ? e.payload.events[0].seq - 1 : e.payload.last;
  taken(e.payload.events);
});
tauri.event.listen("combat-text-setup", (e) => {
  if (!e.payload || e.payload.area !== AREA) return;
  setup = { ...setup, ...e.payload };
  applySetup();
});
invoke("combat_text_setup", { area: AREA })
  .then((v) => {
    setup = { ...setup, ...v };
    applySetup();
  })
  .catch(() => {});
applySetup();
onTick(POLL_MS, ask);
// The sample numbers, on a tick of their own while arranging.
onTick(SAMPLE_MS, () => {
  if (editing && !document.hidden) sample();
});
ask();
