// One area of the scrolling combat text (combattext.rs; which area: combattextid.js): the
// damage you deal, the damage you take, the healing you get or the healing you give, each
// number scrolling through the widget's box as it happens.
//
// A number starts at one edge of the box and goes to the other: along an arc that bows
// left or right, in a straight line, or not at all (a list: each number in the next free
// row, fading where it stands). A critical hit is bigger and pops as it appears; critical
// hits can have a column of their own beside the rest. Hits of one skill landing together
// count up in one number ("×3"), and small amounts can be left out.
//
// Up to a few numbers a second, each waits for the one before it to have moved a row on.
// Faster than that there isn't the room: waiting for it, the numbers of a busy fight came
// up two to four seconds after their hits. They then go side by side, and closer
// together the longer they've waited, so a number is up within a few tenths of a second
// of its hit; what still finds no room by then is counted into the number of the same
// skill that's already up, or left out.
//
// The app sends each event as it reads it (combattext.rs → push), so a number is up as
// soon as its hit is known; the widget asks only as it loads and now and then after, for
// anything that didn't arrive. A number shows whole at once (no fading in).
//
// Only transforms and opacity move, by the browser's own animations: nothing here runs
// each frame. A number is one element with one animation for its way, its arc, its pop and
// its fade: the overlay's widgets share one page, which sorts all its layers again for
// every frame any of them changes, and with an element for each job, three layers a
// number, that took longer than anything else in the overlay. Names come from the game data
// and are set with textContent, never innerHTML.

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
// The most numbers moving at once, and waiting their turn (however many come at once, or
// however long the page is kept from starting them), in a column. One more moving, and the
// oldest fades there and then, in this long (ms): gone at once, it blinked out half way.
const MOST_LIVE = 28;
const MOST_WAITING = 24;
const HURRY_MS = 250;
// The least a number in a list stands before the next takes its row (ms): a burst of more
// than there are rows is shown one listful after another.
const STAND_MS = 200;
// The longest one waits for the one before it to make room (ms).
const MOST_GAP_MS = 1100;
// A column's in a rush when more numbers than this come within a second, or when one has
// waited this long (ms) all the same.
const CALM_A_SECOND = 3;
const CALM_WAIT_MS = 800;
// With more coming than there's room for: what a number may wait at most (ms), and a
// critical hit, or one in a list, for a row. And what any may, with a column of few numbers
// that's slow to make room (large text, a low speed): two that wait for the first both come.
const MOST_WAIT_MS = 350;
const CRIT_WAIT_MS = 500;
// A critical hit is wide, and the rest would take every bit of room before it: one that has
// waited this long (ms) has the next there is.
const CRIT_NEXT_MS = 300;
const LONGEST_WAIT_MS = 1500;
// In a rush: how close together they get, in shares of the usual distance (with a critical
// hit among the rest: it's drawn over what's beside it), and the wait (ms) by which they do; and what starts them, at the clock's own multiples (onTick's, theme.js),
// so that what the areas and the other widgets change lands in one frame.
const CLOSEST = 0.6;
const CLOSEST_CRIT = 0.7;
const CLOSE_BY_MS = 200;
const RUSH_TICK_MS = 50;
// How much of its reckoned width (wideOf, for the widest of the fonts) a number needs.
const BESIDE = 0.86;
// How much bigger a number starts: a critical hit, one in a rush (it would hide its
// neighbours), and any other.
const POP_CRIT = 1.75;
const POP_RUSH = 1.35;
const POP = 1.12;
// From this share of its way a number fades; in a list, from this share of its stay.
const FADE_FROM = 0.78;
const FADE_FROM_LIST = 0.75;
// Finished numbers are taken away together, at this tick (ms). Their animations go on for
// a moment more, unseen: one that ends by itself has the page draw a frame for it.
const SWEEP_MS = 100;
const HOLD_MS = 150;
// How many straight pieces an arc is made of (a third of a pixel off the curve at most).
const ARC_PIECES = 24;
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
// turn and the timer that starts them (and when it's due), when the last few came, since
// when too many have been coming (null: they aren't), what started lately (when, where and
// how tall), and a list's next row. The area is one column, or two when
// critical hits have their own.
const column = () => ({ live: [], waiting: [], pump: null, due: 0, came: [], crowded: null, recent: [], row: 0 });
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

// The box's size, read as it changes. (Reading it for a number just after another was put
// in the page has the page laid out there and then.)
let boxW = 0;
let boxH = 0;
function measure() {
  boxW = box.clientWidth;
  boxH = box.clientHeight;
}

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
  measure();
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
  morph(l.line, kids);
  l.wide = wideOf(l);
  l.line.classList.toggle("crit", !!l.crit && !l.miss);
  l.line.classList.toggle("tick", !!l.tick && !l.crit && !l.miss);
  l.line.classList.toggle("miss", !!l.miss);
}

// What merges with what: the same skill, the same kind of thing. A critical hit only with
// critical hits: merged with the rest, nearly every number would be a crit's size and
// colour, and the crits wouldn't stand out.
const keyOf = (e) => `${e.skill}|${e.miss || ""}|${e.tick ? "t" : ""}|${e.crit ? "c" : ""}|${e.fall ? "f" : ""}|${e.who || ""}|${e.reflected ? "r" : ""}`;

function make(e, now) {
  const l = { key: keyOf(e), at: now, line: el("div", "ct-line"), wide: 0, amount: e.amount, hits: e.hits || 1, crit: e.crit, tick: e.tick, miss: e.miss, name: e.name, who: e.who, icon_key: e.icon_key, started: 0, fades: 0, ends: 0, going: null, spot: null, nudge: null, hurried: false, reflected: !!e.reflected };
  fill(l);
  return l;
}

// Counts `amount` in so many `hits` into a number.
function countIn(l, amount, hits) {
  l.amount += amount;
  l.hits += hits;
  fill(l);
  // A nudge, so the count is seen going up.
  const num = l.started && l.line.querySelector(".ct-num");
  if (!num) return;
  if (l.nudge) l.nudge.cancel();
  l.nudge = num.animate([{ transform: "scale(1.22)" }, { transform: "scale(1)" }], { duration: 140, easing: "ease-out" });
}

// Takes an event: left out, counted into a number that's waiting or has just started, or a
// number of its own.
function take(e) {
  if (e.miss ? !setup.misses : e.amount < setup.minimum) return;
  if (e.tick && !setup.ticks) return;
  const now = performance.now();
  if (setup.merge) {
    const key = keyOf(e);
    const into = all().find((l) => l.key === key && (!l.started || now - l.started < MERGE_MS));
    if (into) {
      countIn(into, e.amount, e.hits || 1);
      return;
    }
  }
  const l = make(e, now);
  const c = columnOf(l);
  c.waiting.push(l);
  c.came.push(now);
  if (c.came.length > CALM_A_SECOND + 1) c.came.shift();
  // More than can wait: the oldest that isn't a crit makes way.
  while (c.waiting.length > MOST_WAITING) {
    const i = c.waiting.findIndex((w) => !w.crit);
    noRoom(c, c.waiting.splice(Math.max(0, i), 1)[0], now);
  }
  run(c, false);
}

// A number there was no room for: counted into the newest of its kind on its way, while
// that one's still to be read (its last stretch is its fade); without one, it goes unseen.
function noRoom(c, l, now) {
  if (!setup.merge) return;
  const into = c.live.findLast((o) => o.key === l.key && !o.hurried && now < o.started + (o.ends - o.started) * 0.7);
  if (into) countIn(into, l.amount, l.hits);
}

function gone(c, l) {
  const i = c.live.indexOf(l);
  if (i >= 0) c.live.splice(i, 1);
  l.line.remove();
  // (An animation goes on without its element in the page until it's stopped.)
  if (l.going) l.going.cancel();
  if (l.nudge) l.nudge.cancel();
}

// Has a number fade from here, before it's come to where it would. One animation in place
// of the other: two at once on one element, and the page itself works both out every frame.
function hurry(l, now) {
  l.hurried = true;
  // (Nearly there: it's as soon gone by itself.)
  if (l.ends - now <= HURRY_MS) return;
  const from = now < l.fades ? 1 : (l.ends - now) / (l.ends - l.fades);
  const there = l.spot(now + HURRY_MS);
  l.going.cancel();
  l.going = l.line.animate([
    { offset: 0, transform: l.spot(now), opacity: from },
    { offset: HURRY_MS / (HURRY_MS + HOLD_MS), transform: there, opacity: 0 },
    { offset: 1, transform: there, opacity: 0 },
  ], { duration: HURRY_MS + HOLD_MS, fill: "forwards" });
  l.ends = now + HURRY_MS;
}

// Takes away the numbers that have finished, at the first tick after the next one does;
// no timer while there's none. (One that's set is set again only for an earlier tick: put
// off at every number, it would never come.)
let sweeper = null;
let sweepAt = 0;
function sweep() {
  const ends = Object.values(columns).flatMap((c) => c.live.map((l) => l.ends));
  if (!ends.length) return;
  const due = Date.now() + Math.max(0, Math.min(...ends) - performance.now());
  const tick = Math.ceil(due / SWEEP_MS) * SWEEP_MS;
  if (sweeper) {
    if (sweepAt <= tick) return;
    clearTimeout(sweeper);
  }
  sweepAt = tick;
  sweeper = setTimeout(() => {
    sweeper = null;
    const now = performance.now();
    for (const c of Object.values(columns)) for (const l of c.live.filter((o) => o.ends <= now)) gone(c, l);
    sweep();
  }, Math.max(1, tick - Date.now()));
}

// A column's place across the area: all of it, or, with critical hits in a column of
// their own, the half on their side for them and the other half for the rest, each moved
// out by half the gap set (past the widget's edge if need be), so one column's numbers and
// their "×3" don't run under the other's.
function spanOf(c) {
  const w = boxW;
  if (!split()) return [0, w];
  const critsLeft = setup.crits === "left";
  const out = (setup.crit_gap || 0) / 2;
  return (c === columns.crit) === critsLeft ? [-out, w / 2 - out] : [w / 2 + out, w + out];
}

// Where a number sits about its start, by the area's justification: its left edge on the
// column's left, its middle on the column's middle, or its right edge on the column's right.
// (With its unit: nothing can be added to a bare 0 in a style.)
const ANCHOR = { left: "0%", center: "-50%", right: "-100%" };
const startX = ([from, to]) => (setup.align === "left" ? from : setup.align === "right" ? to : (from + to) / 2);

// How tall a number is: a row, a crit more, a tick or a miss less.
const heightOf = (l) => rowPx() * (l.crit && !l.miss ? CRIT_TALLER : l.tick || l.miss ? 0.8 : 1);

// How far a number goes (px), and how long it takes (ms): at a steady speed, the same in
// every area and for every number; otherwise the same time whatever the distance (a
// taller area's numbers go faster), and a crit that pops a little longer.
const farOf = (l) => Math.max(0, boxH - heightOf(l));
function travelMs(l) {
  if (setup.steady) return Math.max(400, (farOf(l) / ((STEADY_PX_S * setup.speed) / 100)) * 1000);
  return ((TRAVEL_MS * 100) / setup.speed) * (l.crit && !l.miss && setup.crit_pop ? CRIT_SLOWER : 1);
}

// About how wide a number is (px), from what it says: measuring it would have the page laid
// out for each.
const DIGIT = 0.6;
function wideOf(l) {
  const small = (text) => (text ? 0.3 + Math.min(11, text.length * DIGIT) * 0.62 : 0);
  const said = l.miss ? MISSES[l.miss] || "missed" : amountText(l.amount);
  const em = (setup.icon ? 1.45 : 0) + said.length * DIGIT + (!l.miss && l.hits > 1 ? 0.3 + `×${l.hits}`.length * DIGIT * 0.72 : 0) + (l.reflected ? 4.2 : 0) + small(setup.name && l.name) + small(setup.who && l.who);
  return em * textPx() * (l.miss ? 0.8 : l.crit ? 1.35 : l.tick ? 0.75 : 1);
}

// How far an arc swings out, to the left (less than 0) or the right. With critical hits in
// a column of their own, each column bows away from the other, whatever the side set:
// bowing the same way, one column's numbers swung through the other's.
function bowOf(c) {
  if (setup.motion !== "arc") return 0;
  const [from, to] = spanOf(c);
  const critsLeft = setup.crits === "left";
  const side = split() ? ((c === columns.crit) === critsLeft ? "left" : "right") : setup.side;
  return Math.min(150, Math.max(36, (to - from) * 0.45)) * (side === "left" ? -1 : 1);
}

// How much of a number is to the left of where it sits, by the justification.
const leftShare = () => (setup.align === "left" ? 0 : setup.align === "right" ? 1 : 0.5);
// The width a number needs (px), and a critical hit's of the usual length.
const needs = (l) => l.wide * BESIDE;
const critNeeds = () => ((setup.icon ? 1.45 : 0) + 5 * DIGIT) * textPx() * 1.35 * BESIDE;

// How far from its column's place `l` can go (px, left and right of it) with all of it, and
// a "×2" it may yet get, on the page (the box and its bleed) wherever its arc takes it. With
// critical hits in a column of their own, they don't go towards the rest, and the rest
// towards them only as far as leaves the two apart.
function reachOf(c, l) {
  const at = startX(spanOf(c));
  const bow = bowOf(c);
  const bleed = box.offsetLeft;
  const share = leftShare();
  const wide = needs(l) + (setup.merge && !l.miss && l.hits < 2 ? 1.16 * textPx() * (l.crit ? 1.35 : 1) * BESIDE : 0);
  let left = at - share * wide + Math.min(0, bow) + bleed;
  let right = boxW + bleed - at - (1 - share) * wide - Math.max(0, bow);
  if (split()) {
    const apart = Math.abs(startX(spanOf(columns.crit)) - startX(spanOf(columns.main)));
    const critsLeft = setup.crits === "left";
    const inward = c === columns.crit ? 0 : apart - (critsLeft ? share : 1 - share) * needs(l) - (critsLeft ? 1 - share : share) * critNeeds();
    if ((c === columns.crit) === critsLeft) right = Math.min(right, inward);
    else left = Math.min(left, inward);
  }
  return [-Math.max(0, left), Math.max(0, right)];
}

// Where `l` would be in the way of one that started before it: anywhere between these two
// (px from the column's place). On an arc that one's ahead, further out at first and further
// back near the end, by as much as it started sooner.
function wayOf(o, l, now, bow) {
  const share = leftShare();
  const ahead = (bow * 4 * (now - o.at)) / travelMs(l);
  const later = -ahead * (2 * FADE_FROM - 1);
  return [
    o.x + Math.min(ahead, later) - (1 - share) * needs(l) - share * needs(o.l),
    o.x + Math.max(ahead, later) + (1 - share) * needs(o.l) + share * needs(l),
  ];
}

// Sends a number along its way, from one height (px) to another `ms` later, swinging out by
// `bow` and back: fastest at the ends, slowest at its furthest. Whole from its first moment
// (no fading in: the number is late enough by the time it's known), popping, a crit from
// bigger, to its size in about 110 ms, however long the whole takes; then away.
function go(l, ms, x, from, to, bow, fadeFrom, rushing) {
  const pop = !(l.crit && !l.miss && setup.crit_pop) ? POP : rushing ? POP_RUSH : POP_CRIT;
  const settled = Math.min(0.2, 110 / ms);
  const at = [0, settled];
  if (bow) for (let i = 1; i < ARC_PIECES; i++) if (i / ARC_PIECES > settled) at.push(i / ARC_PIECES);
  at.push(1);
  const held = ms / (ms + HOLD_MS);
  const ax = ANCHOR[setup.align];
  const spot = (t) => `translate(calc(${ax} + ${(x + bow * 4 * t * (1 - t)).toFixed(2)}px), ${(from + (to - from) * t).toFixed(2)}px) scale(${t ? 1 : pop})`;
  const frames = at.map((t) => ({ offset: t * held, transform: spot(t) }));
  frames.push({ offset: 1, transform: spot(1) });
  // (The fade has moments of its own; the browser wants them all in order.)
  frames.push({ offset: 0, opacity: 1 }, { offset: fadeFrom * held, opacity: 1 }, { offset: held, opacity: 0 }, { offset: 1, opacity: 0 });
  frames.sort((a, b) => a.offset - b.offset);
  // (Where it is at a moment, should it have to go sooner.)
  l.spot = (now) => spot(Math.min(1, (now - l.started) / ms));
  l.going = l.line.animate(frames, { duration: ms + HOLD_MS, fill: "forwards" });
}

// Starts a number on its way, `lane` px from its column's place.
function start(c, l, now, lane) {
  const staying = c.live.filter((o) => !o.hurried);
  if (staying.length >= MOST_LIVE) hurry(staying[0], now);
  const x = startX(spanOf(c)) + lane;
  const up = setup.direction === "up";
  box.append(l.line);
  c.live.push(l);
  l.started = now;
  let whole;
  let fadeFrom;
  if (still()) {
    // A list: the next row, from the edge the list grows from.
    const at = nextRow(c);
    c.row = at + 1;
    // Whatever still stands in that row makes way.
    for (const other of c.live.filter((o) => o !== l && o.row === at)) gone(c, other);
    l.row = at;
    const y = up ? boxH - rowPx() * (at + 1) : rowPx() * at;
    whole = (STAY_MS * 100) / setup.speed;
    fadeFrom = FADE_FROM_LIST;
    go(l, whole, x, y, y, 0, fadeFrom, c.crowded != null);
  } else {
    const far = farOf(l);
    whole = travelMs(l);
    fadeFrom = FADE_FROM;
    go(l, whole, x, up ? far : 0, up ? 0 : far, bowOf(c), fadeFrom, c.crowded != null);
  }
  l.fades = now + whole * fadeFrom;
  l.ends = now + whole;
  c.recent = c.recent.filter((o) => now - o.at < MOST_GAP_MS);
  // (With the number itself: it gets wider as it's counted into.)
  c.recent.push({ at: now, x: lane, tall: heightOf(l), l });
  sweep();
}

// The row a list's next number goes in.
const nextRow = (c) => c.row % Math.max(1, Math.floor(boxH / rowPx()));

// How long after a number `tall` px high `l` may start: the time that one takes to make
// room for it, half of each one's height.
function gapMs(tall, l) {
  const room = (tall + heightOf(l)) / 2;
  const far = Math.max(rowPx(), farOf(l));
  return Math.min(MOST_GAP_MS, travelMs(l) * (room / far));
}

// When there's room for `l` at `lane` px from the column's place: once whatever started in
// its way has made it, `rushing` (0 to 1) saying how near the closest they may get will do.
// In a list, once the next row's number has stood long enough to be read.
function roomAt(c, l, lane, rushing, now) {
  if (still()) {
    const there = c.live.find((o) => o.row === nextRow(c));
    return there ? there.started + STAND_MS : 0;
  }
  const bow = bowOf(c);
  let at = 0;
  for (const o of c.recent) {
    const clear = clearAt(o, l, rushing);
    if (clear <= at) continue;
    const [from, to] = wayOf(o, l, now, bow);
    if (lane > from + 0.01 && lane < to - 0.01) at = clear;
  }
  return at;
}

// When one that started before `l` is far enough on for `l` to come behind it.
function clearAt(o, l, rushing) {
  const crit = (n) => n.crit && !n.miss;
  const closest = !split() && (crit(o.l) || crit(l)) ? CLOSEST_CRIT : CLOSEST;
  return o.at + gapMs(o.tall, l) * (1 - (1 - closest) * rushing);
}

// Where in a rush there's room for `l` now (px from the column's place; null: nowhere): at
// its own place, or else the nearest to it that's just beside those in the way.
function placeFor(c, l, rushing, now) {
  const free = (x) => roomAt(c, l, x, rushing, now) <= now + 4;
  if (still()) return free(0) ? 0 : null;
  const [least, most] = reachOf(c, l);
  // In half the area there may be room for two only with neither in the middle.
  const wide = needs(l);
  const home = split() && c === columns.main && -least < wide && most < wide && most - least >= wide ? (setup.crits === "left" ? most : least) : 0;
  if (free(home)) return home;
  const bow = bowOf(c);
  return c.recent
    .filter((o) => clearAt(o, l, rushing) > now + 4)
    .flatMap((o) => wayOf(o, l, now, bow))
    .filter((x) => x >= least && x <= most)
    .sort((a, b) => Math.abs(a - home) - Math.abs(b - home))
    .find(free) ?? null;
}

// Whether a column's numbers can't go a row apart: more are coming than that leaves room
// for, or the first has waited too long for it.
const rushed = (c, now) => c.crowded != null || now - c.waiting[0].at >= CALM_WAIT_MS;

// Whether a number has waited as long as it may. What it waited before too many came was
// for its row's sake, and isn't held against it.
function late(c, l, now) {
  if (now - l.at >= LONGEST_WAIT_MS) return true;
  return c.crowded != null && now - Math.max(l.at, c.crowded) >= (still() || (l.crit && !l.miss) ? CRIT_WAIT_MS : MOST_WAIT_MS);
}

// Has a column's waiting numbers looked at again in `ms`, or sooner when that's set.
function later(c, ms) {
  const due = performance.now() + ms;
  if (c.pump) {
    if (c.due <= due) return;
    clearTimeout(c.pump);
  }
  c.due = due;
  c.pump = setTimeout(() => {
    c.pump = null;
    run(c, true);
  }, ms);
}

// Starts a column's waiting numbers: each a row behind the one before, the first, with
// nothing just ahead of it, at once; or, in a rush (at its ticks only), wherever there's
// room.
function run(c, ticked) {
  if (!c.waiting.length) return;
  // (The box can have had no size when it was last read: the page starts hidden.)
  if (!boxH) measure();
  const now = performance.now();
  if (c.came.length <= CALM_A_SECOND || now - c.came[0] >= 1000) c.crowded = null;
  else if (c.crowded == null) c.crowded = now;
  if (rushed(c, now)) {
    if (ticked) rush(c, now);
    if (c.waiting.length) later(c, RUSH_TICK_MS - (Date.now() % RUSH_TICK_MS));
    return;
  }
  const wait = roomAt(c, c.waiting[0], 0, 0, now) - now;
  // (Looked at again when it's waited too long for that, if that's sooner.)
  if (wait > 4) return later(c, Math.min(wait, c.waiting[0].at + CALM_WAIT_MS - now));
  start(c, c.waiting.shift(), now, 0);
  run(c, false);
}

function rush(c, now) {
  // In turn, but the critical hits whose turn is getting late first of all.
  const pressing = (l) => l.crit && !l.miss && now - l.at > CLOSE_BY_MS;
  for (const l of [...c.waiting.filter(pressing), ...c.waiting.filter((w) => !pressing(w))]) {
    // The nearer the most it may wait, the closer to the one before will do.
    const lane = placeFor(c, l, Math.min(1, (now - l.at) / CLOSE_BY_MS), now);
    if (lane == null && l.crit && !l.miss && now - l.at > CRIT_NEXT_MS) break;
    if (lane == null) continue;
    c.waiting.splice(c.waiting.indexOf(l), 1);
    start(c, l, now, lane);
  }
  // What has waited its longest without room.
  const without = c.waiting.filter((l) => late(c, l, now));
  c.waiting = c.waiting.filter((l) => !without.includes(l));
  for (const l of without) noRoom(c, l, now);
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
new ResizeObserver(measure).observe(box);
onTick(POLL_MS, ask);
// The sample numbers, on a tick of their own while arranging.
onTick(SAMPLE_MS, () => {
  if (editing && !document.hidden) sample();
});
ask();
