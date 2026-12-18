// One area of the scrolling combat text (combattext.rs; which area: combattextid.js): the
// damage you deal, the damage you take, the healing you get or the healing you give, each
// number scrolling through the widget's box as it happens.
//
// A number starts at one edge of the box and goes to the other: along an arc that bows
// left or right, in a straight line, or not at all (a list: each number in the next free
// row, fading where it stands). A critical hit is bigger, pops as it appears and takes a
// little longer over its way. Hits of one skill landing together count up in one number
// ("×3"), small amounts can be left out, and numbers that come faster than they can be
// read wait their turn, a row apart.
//
// Only transforms and opacity move, by the browser's own animations: nothing here runs
// each frame. Names come from the game data and are set with textContent, never innerHTML.

const POLL_MS = 100;
// A number's way from edge to edge, and a list row's stay, at speed 100 (ms).
const TRAVEL_MS = 2600;
const STAY_MS = 1900;
// A critical hit takes this much longer, and is this much taller than a row.
const CRIT_SLOWER = 1.2;
const CRIT_TALLER = 1.4;
// Hits of one skill this close together (ms) are one number.
const MERGE_MS = 450;
// The most numbers moving at once, and waiting their turn.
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
let setup = { motion: "arc", direction: "up", side: "right", align: "center", size: 100, speed: 100, opacity: 100, icon: true, name: false, short: true, merge: true, ticks: true, misses: true, crit_pop: true, minimum: 0, who: false, colour: null, crit_colour: null };
let editing = false;
// The last event seen (its number); none yet: from now on.
let last = null;
let asking = false;

// Numbers on their way (or standing, in a list), and those waiting their turn.
const live = [];
const waiting = [];
let lastStart = 0;
let pump = null;
// A list's next row.
let row = 0;

const still = () => setup.motion === "static" || matchMedia("(prefers-reduced-motion: reduce)").matches;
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
  for (const l of [...live, ...waiting]) fill(l);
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
const keyOf = (e) => `${e.skill}|${e.miss || ""}|${e.tick ? "t" : ""}|${e.crit ? "c" : ""}|${e.who || ""}`;

function make(e, now) {
  const line = el("div", "ct-line");
  const bow = el("div", "ct-bow");
  const pop = el("div", "ct-pop");
  bow.append(pop);
  line.append(bow);
  const l = { key: keyOf(e), at: now, line, pop, bow, amount: e.amount, hits: e.hits || 1, crit: e.crit, tick: e.tick, miss: e.miss, name: e.name, who: e.who, icon_key: e.icon_key, started: 0 };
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
    const into = [...waiting, ...live].find((l) => l.key === key && now - l.at < MERGE_MS);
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
  waiting.push(make(e, now));
  // More than can wait: the oldest that isn't a crit goes unseen.
  while (waiting.length > MOST_WAITING) {
    const i = waiting.findIndex((l) => !l.crit);
    waiting.splice(i < 0 ? 0 : i, 1);
  }
  run();
}

function gone(l) {
  const i = live.indexOf(l);
  if (i >= 0) live.splice(i, 1);
  l.line.remove();
}

// Where a number sits about its start, by the area's alignment.
const ANCHOR = { left: "0", center: "-50%", right: "-100%" };
const startX = (w) => (setup.align === "left" ? 0 : setup.align === "right" ? w : w / 2);

// Starts a number on its way.
function start(l, now) {
  const w = box.clientWidth;
  const h = box.clientHeight;
  const rowH = heightOf(l);
  const slow = (100 / setup.speed) * (l.crit && setup.crit_pop ? CRIT_SLOWER : 1);
  const up = setup.direction === "up";
  const ax = ANCHOR[setup.align];
  l.line.style.left = `${startX(w)}px`;
  box.append(l.line);
  live.push(l);
  l.started = now;
  const grow = l.crit && setup.crit_pop ? "scale(1.75)" : "scale(0.82)";
  let whole;
  if (still()) {
    // A list: the next row, from the edge the list grows from.
    const rows = Math.max(1, Math.floor(h / rowPx()));
    const at = row % rows;
    row = at + 1;
    // Whatever still stands in that row makes way.
    for (const other of live.filter((o) => o !== l && o.row === at)) gone(other);
    l.row = at;
    const y = up ? h - rowPx() * (at + 1) : rowPx() * at;
    l.line.style.transform = `translate(${ax}, ${y}px)`;
    whole = STAY_MS * slow;
    l.pop.animate([{ opacity: 0, transform: grow }, { offset: 0.08, opacity: 1, transform: "scale(1)" }, { offset: 0.75, opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1)" }], { duration: whole, fill: "forwards" });
  } else {
    const far = Math.max(0, h - rowH);
    const [from, to] = up ? [far, 0] : [0, far];
    whole = TRAVEL_MS * slow;
    l.line.animate([{ transform: `translate(${ax}, ${from}px)` }, { transform: `translate(${ax}, ${to}px)` }], { duration: whole, fill: "forwards", easing: "linear" });
    if (setup.motion === "arc") {
      // Out and back: fastest at the ends, slowest at its furthest.
      const reach = Math.min(150, Math.max(36, w * 0.45)) * (setup.side === "left" ? -1 : 1);
      l.bow.animate(
        [
          { transform: "translateX(0)", easing: "cubic-bezier(0.33, 0.66, 0.66, 1)" },
          { transform: `translateX(${reach}px)`, easing: "cubic-bezier(0.33, 0, 0.66, 0.33)" },
          { transform: "translateX(0)" },
        ],
        { duration: whole, fill: "forwards" },
      );
    }
    l.pop.animate([{ opacity: 0, transform: grow }, { offset: 0.07, opacity: 1, transform: "scale(1)" }, { offset: 0.78, opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1)" }], { duration: whole, fill: "forwards" });
  }
  l.timer = setTimeout(() => gone(l), whole + 40);
}

// How tall a number is: a row, a crit more, a tick or a miss less.
const heightOf = (l) => rowPx() * (l.crit && !l.miss ? CRIT_TALLER : l.tick || l.miss ? 0.8 : 1);

// How long after the number before it `l` may start: the time it takes that one to make
// room for it, half of each one's height (a list has rows of its own: at once).
let lastHeight = 0;
function gapMs(l) {
  if (still()) return 60;
  const room = (lastHeight + heightOf(l)) / 2;
  const far = Math.max(rowPx(), box.clientHeight - rowPx());
  return Math.min(1100, ((TRAVEL_MS * 100) / setup.speed) * (room / far));
}

// Starts the numbers that are waiting, each a row behind the one before.
function run() {
  if (pump) return;
  const next = () => {
    pump = null;
    if (!waiting.length) return;
    const now = performance.now();
    const wait = lastStart + gapMs(waiting[0]) - now;
    if (wait > 4) {
      pump = setTimeout(next, wait);
      return;
    }
    while (live.length >= MOST_LIVE) gone(live[0]);
    const l = waiting.shift();
    lastStart = now;
    start(l, now);
    lastHeight = heightOf(l);
    if (waiting.length) pump = setTimeout(next, gapMs(waiting[0]));
  };
  next();
}

// While arranging: made-up numbers, so the area's place, size and settings can be seen.
let sampleAt = 0;
function sample(now) {
  if (now - sampleAt < SAMPLE_MS) return;
  sampleAt = now;
  const roll = Math.random();
  const heal = AREA === "healed" || AREA === "heals";
  const big = AREA === "taken" ? 9000 : heal ? 6000 : 48000;
  take({
    amount: Math.round(big * (0.15 + Math.random())),
    skill: 1 + Math.floor(Math.random() * 4),
    crit: !heal && roll > 0.78,
    tick: roll < 0.12,
    miss: !heal && roll > 0.12 && roll < 0.17 ? "evaded" : null,
    hits: roll > 0.6 && roll < 0.68 ? 3 : 1,
    name: "Sample skill",
    who: AREA === "heals" || AREA === "healed" ? "Player" : null,
    icon_key: null,
  });
}

async function refresh() {
  if (document.hidden) {
    // Hidden, nothing's watched: what comes meanwhile isn't played back afterwards.
    last = null;
    return;
  }
  if (editing) sample(performance.now());
  if (asking) return;
  asking = true;
  try {
    const got = await invoke("combat_text", { area: AREA, after: last });
    const first = last == null;
    last = got.last;
    if (!first && !editing) for (const e of got.events) take(e);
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
onTick(POLL_MS, refresh);
refresh();
