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
// Up to three numbers a second, each waits for the one before it to have moved a row on (so
// with three at once, the third is up after about 0.7 s, whichever way a busy fight goes).
// Faster than that there isn't the room: waiting for it, the numbers of a busy fight came
// up two to four seconds after their hits. What's done then is the area's to choose ("when
// busy"); in both ways they go closer together as well, so at the usual size and speed a
// number is up within a few tenths of a second of its hit (very large text or a low speed
// takes longer to make room: up to a second and a half), and what still finds no room by then
// is counted into the number of the same skill that's already up, or left out.
//
// In a column (as it is at first) every number keeps to its column's own line, and one that
// has to wait in a busy fight pushes the whole column on: at once as fast as it takes to make
// room for it, up to two and a half times its speed, for as long as any waits. In a slow fight
// it's then soon back at its own speed; in one that stays busy it slows down a step at a time.
// All of its numbers go faster together, so none comes nearer another than it started (but for
// an area lower than two rows, or so low that they're through it in 0.4 s: travelMs). In a low
// area it's not as much faster, or a number would be gone before it's read; so one leaves out
// more. In a cluster they keep their speed and go side by side: each to its own place, or the
// nearest free one beside those in its way. When very many come at once that shows a little
// more of them with critical hits in line and text of the usual size; with a column for
// critical hits, or large text, a column does.
//
// Or none of that: in one spot, the newest number stands in the middle of the box, the ones
// before it a step along, smaller and fainter, as many as are set, and then away together.
// That's a way of its own, beside the columns (toSpot and what follows it). How they go is the
// area's to choose (goes), and a big hit (setup.big: a list of rules, bigRule) sets off at once,
// the way its rule says, and takes some seconds over it, to be read as it goes (setOff).
//
// A kind of hit, and each rule for big ones, can have a sound (sound): none has at first.
//
// The app sends each event as it reads it (combattext.rs → push), so a number is up as
// soon as its hit is known; the widget asks only as it loads and now and then after, for
// anything that didn't arrive. A number shows whole at once (no fading in).
//
// Only transforms and opacity move, by the browser's own animations: nothing here runs
// each frame. (A column that goes faster has each of its animations told so, once a change;
// the browser goes on with them by itself.) A number is one element with one animation for
// its way, its arc, its pop and its fade: the overlay's widgets share one page, which sorts
// all its layers again for every frame any of them changes, and with an element for each
// job, three layers a number, that took longer than anything else in the overlay. (One more
// thing moves by itself, for half a second: the streaks behind a double hit in the pixel
// style, burst.) That style's figures are drawings (combatpixel.js), a canvas a number, shown at
// whole multiples of their own pixels: there a number at rest is at its own size and on whole
// pixels of the screen, and one that's smaller has smaller cells, not a scale. Names come from the
// game data and are set with textContent, never innerHTML.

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
// hit among the rest: it's drawn over what's beside it), and the wait (ms) by which they do
// (in one column at once: there's nowhere else for them); and what starts them, at the clock's
// own multiples (onTick's, theme.js), so that what the areas and the other widgets change
// lands in one frame.
const CLOSEST = 0.6;
const CLOSEST_CRIT = 0.7;
// (On one line a critical hit is behind another number, not beside it, and this bit more keeps
// its digits off a plain one's. It costs nothing: at the column's fastest it's as many ticks.)
const CLOSEST_CRIT_LINE = 0.73;
// (In the pixel style, wherever they go: its star would be over the figures next to it. And any
// other there: its figures fill their row, where a font's leave a third of it empty.)
const CLOSEST_CRIT_PIXEL = 0.85;
const CLOSEST_PIXEL = 0.95;
const CLOSE_BY_MS = 200;
const RUSH_TICK_MS = 50;
// In one column, twice as often (every other one of its ticks is one of those): with one line
// for all, a number that has just missed its room has the next waiting behind it. In 50 ms
// steps that left out near twice as many at fifteen a second.
const COLUMN_TICK_MS = 25;
// In one column: the speeds it goes at, in times its own, and how soon (ms) there's to be room
// for every number waiting, which says how fast that is (so with more than a few px to go it's
// near its fastest, and briefly). Then how long none has needed it before it slows down (ms):
// in a fight that has been busy for LONG_MS a step at a time, or it would be up and down at
// every number; otherwise to its own speed at once. And the least time a plain number takes
// over its way (ms), however many wait: any less, in a low area, and it couldn't be read. (An
// area 160 px high, the lowest there is at first, just has all of its speed.)
const RATES = [1, 1.25, 1.5, 2, 2.5];
const PUSH_MS = 50;
const LONG_MS = 1000;
const SLOWER_MS = 1000;
const SLOWER_CALM_MS = 200;
const READ_MS = 550;
// How much of its reckoned width (wideOf, for the widest of the fonts) a number needs.
const BESIDE = 0.86;
// How much bigger a number starts: a critical hit, one in a rush (it would hide its
// neighbours), and any other, with a critical hit that's close behind another on one line; and
// how soon it's its own size (ms).
const POP_CRIT = 1.75;
const POP_RUSH = 1.35;
const POP = 1.12;
const POP_MS = 110;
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
// In the pixel style (cells of its drawings): a row, and one of a list, where a star takes two; how
// far up a star is reckoned to go from a number's middle (but for its highest points) with the number
// not known yet, and a number without one; how many of the screen's pixels a cell is at size 100 (at
// a scale of 1); and how far to the side each older number of a trail is.
const ROW_CELLS = 19;
const LIST_ROW_CELLS = 21.5;
const STAR_UP = 22;
const FIGURES_UP = 12;
const CELL_PX = 2;
const ASIDE_CELLS = 11;
// …and how much taller than a row a critical hit is there, where numbers scroll.
const CRIT_TALLER_PIXEL = 1.8;
// While the overlay's arranged: a sample number this often (ms), and in a busy spell; and how
// long an area has kept its size before they begin again (dragged by a corner, it has another
// at every frame).
const SAMPLE_MS = 650;
const SAMPLE_BUSY_MS = 100;
const RESIZED_MS = 150;

// In one spot: how big and how solid the newest number is and each one before it (one more
// than can be kept: where the last goes as it fades); how long a number takes over a step
// (ms), and one that has to go over fading.
const SLOT_SIZES = [1, 0.8, 0.7, 0.62, 0.56, 0.5];
const SLOT_OPACITIES = [1, 0.85, 0.72, 0.6, 0.5, 0];
const STEP_MS = 110;
const LEAVE_MS = 180;
// The other ways a number goes (setup.leave) take longer (ms): they're to be seen. Each as the
// moments of its way: [share of the time, rows across, rows down, its size, how solid].
const LEAVING_MS = 480;
const TOSS_MS = 720;
const leavingMs = () => (setup.leave.startsWith("arc") ? TOSS_MS : LEAVING_MS);
const drift = (x, y) => [[0.25, 0.44 * x, 0.44 * y, 1, 1], [0.5, 0.75 * x, 0.75 * y, 1, 0.75], [0.75, 0.94 * x, 0.94 * y, 1, 0.35], [1, x, y, 1, 0]];
// (Tossed: up by two rows at its highest, over to the side, and just turning down as it's gone;
// smaller all the way, and solid for the first of it.)
const TOSS_ACROSS = 3;
const thrown = (t) => 4.1 * t * t - 5.75 * t;
const toss = (x) => Array.from({ length: 12 }, (_, i) => (i + 1) / 12).map((t) => [t, x * t, thrown(t), 1 - 0.55 * t, Math.min(1, (1 - t) / 0.6)]);
const LEAVES = {
  up: drift(0, -2.4),
  down: drift(0, 2.4),
  left: drift(-3.2, 0),
  right: drift(3.2, 0),
  "arc-left": toss(-TOSS_ACROSS),
  "arc-right": toss(TOSS_ACROSS),
  shrink: [[0.6, 0, 0, 0.4, 1], [1, 0, 0, 0.02, 0]],
};
// A big hit goes the same ways, further and for seconds (setup.stay_s): the path of each, as
// shares of how far it goes. (The fade and the shrink have none: it stands still till its end.)
const PATHS = {
  up: (u) => [0, -u],
  down: (u) => [0, u],
  left: (u) => [-u, 0],
  right: (u) => [u, 0],
  "arc-left": (u) => [-u, thrown(u) / TOSS_ACROSS],
  "arc-right": (u) => [u, thrown(u) / TOSS_ACROSS],
};
// How far that is at most: so many rows, and no more than this far (px) past the box's edge with
// all of it, which is as far as there's anything to see on the overlay (hud.js, bleed; the settings'
// preview has more round it, and shows the same way). It's soon out of the newest number's way
// (SET_OFF_MS: how soon, two thirds of it by then), on no more than this share of its path nor less
// than the next one, and
// has the rest of its time for the rest of it, at one speed. From this share of its time on it
// fades, or shrinks.
const FAR_ROWS = 9;
const PAST_BOX = 120;
const SET_OFF_MS = 130;
const SET_OFF_MOST = 0.75;
const SET_OFF_LEAST = 0.4;
const LAST_FROM = 0.75;
// The most of them on their way at once: one more, and the oldest fades there and then.
const MOST_BIG = 12;
// The kinds of hit that can have a sound (setup.sound_perfect and the like), the first that's set
// before the rest; and how soon after its last start (ms) the same sound may start again: closer
// than that, a busy fight's would run into one noise.
const SOUND_KINDS = ["perfect", "double", "crit", "back"];
const SOUND_GAP_MS = 200;
// How tall a number, its tags and the DPS line are there, in rows.
const SPOT_ROW = 1.2;
const TAG_ROW = 0.5;
const DPS_ROW = 0.68;

// The share of the text's size a digit is reckoned at, by style (combatstyles.css; measured:
// BESIDE of all that's reckoned, the icon's part too, is no less than a number like 137,905 or
// 888.8K takes in its face with its icon; the pixel style's is only for words, its figures being
// known to the cell: wideOf), and for the fonts the overlay's text is likely to be in; and a letter
// of a tag.
const DIGIT = 0.6;
const FIGURES = { outline: 0.67, ember: 0.65, heavy: 0.72, slab: 0.66, serif: 0.79, console: 0.74, neon: 0.65, pixel: 0.94 };
const digit = () => FIGURES[setup.style] || DIGIT;
const TAG_LETTER = 0.36;
const pixel = () => setup.style === "pixel";
const starry = (l) => pixel() && !!l.crit && !l.miss;
// The size of the pixel style's cells, in the screen's own pixels: always a whole number. A number
// is `share` as big as set, at least a cell a pixel. And one of its px rounded to the screen's.
const ratio = () => window.devicePixelRatio || 1;
const cellAt = (share = 1) => Math.max(1, share === 1 ? Math.round((CELL_PX * setup.size * ratio()) / 100) : Math.floor(cellAt() * share + 1e-6));
const cells = (n, share) => (n * cellAt(share)) / ratio();
const whole = (px) => (pixel() ? Math.round(px * ratio()) / ratio() : px);
// Has a number's cells that size: once as it starts, and as it goes a step along. One that would be
// wider than the frame is a share of it, `fit` (fitOf).
function sized(l, share) {
  l.share = share;
  if (pixel()) l.line.style.setProperty("--p", `${cells(1, share * l.fit)}px`);
}
const setShare = (l) => (l.tick && !l.crit && !l.miss ? 0.75 : 1);
const shareOf = (l) => setShare(l) * l.fit;

// The streaks behind a double hit in the pixel style: the look they have (setup.line_look), and the
// most numbers with them at once where numbers scroll (each is a layer more for half a second).
const streaks = () => LINE_LOOKS[lineLook(setup.line_look)];
const MOST_LINED = 3;

const MISSES = { evaded: "evaded", resisted: "resisted", immune: "immune" };
// What a hit can be, in the order it's said. (Only what the game said: a hit it gave no side
// for has no tag for that. Life drained by a hit comes as healing, and is told from a heal's.)
const TAGS = [["crit", "Crit"], ["double", "Double"], ["perfect", "Perfect"], ["back", "Back"], ["front", "Front"], ["drain", "Life steal"]];
const FLAGS = TAGS.map(([k]) => k);
// Shown in the settings (combattextsettings.js), with nothing but the samples.
const PREVIEW = new URLSearchParams(window.location ? window.location.search : "").has("preview");
const box = $("ct");
box.dataset.area = AREA;

// The area's settings (combattext.rs → AreaSetup), as it is at first until they come.
let setup = { motion: "arc", direction: "up", side: "right", align: "center", crits: "inline", crit_gap: 60, busy: "column", steady: true, size: 100, speed: 100, opacity: 100, icon: true, name: false, short: true, merge: true, ticks: true, misses: true, crit_pop: true, minimum: 0, who: false, colour: null, crit_colour: null, style: "plain", tags: false, spot_hits: 1, pop: "punch", dps: false, lines: 60, line_look: "fine", leave: "fade", big: [], stay_s: 4, sound_crit: "none", sound_perfect: "none", sound_double: "none", sound_back: "none" };
let editing = false;
// The last event seen (its number); none yet: from now on.
let last = null;
let asking = false;

// A column of numbers: those on their way (or standing, in a list), those waiting their
// turn and the timer that starts them (and when it's due), when the last few came, since
// when too many have been coming (null: they aren't), what started lately (when, where and
// how tall), and a list's next row; and its clock (clockOf): how many times their own speed
// its numbers go, what the clock said when that last changed and when that was, and when that
// speed was last needed (pace). The area is one column, or two when critical hits have their
// own.
const column = () => ({ live: [], waiting: [], pump: null, due: 0, came: [], crowded: null, recent: [], row: 0, rate: 1, clock: 0, since: 0, asked: 0 });
const columns = { main: column(), crit: column() };
const all = () => [columns.main, columns.crit].flatMap((c) => [...c.live, ...c.waiting]);
const split = () => setup.crits === "left" || setup.crits === "right";
const columnOf = (l) => (split() && l.crit && !l.miss ? columns.crit : columns.main);

// A column's clock (ms): where its numbers' animations are. What's to do with a number's
// way goes by it (`from`, `fades`, `ends`, and what started lately); what's to do with its
// hit goes by the time (when it came, how long it waits, what it's counted together with).
// At their own speed the two are the same.
const clockOf = (c, now) => c.clock + (now - c.since) * c.rate;

// (Whatever Windows' own "show animations" is set to: it used to force the list, so with
// animations off there, as many players have them, choosing arc or straight did nothing.
// How the numbers move is this setting's to say, and the list is its no-motion choice.)
const still = () => setup.motion === "static";
const oneSpot = () => setup.motion === "spot";
// Whether every number keeps to its column's own line, however many come. (A list has a row
// for each and puts none beside another: there's nothing to choose there.)
const inLine = () => setup.busy === "column" && !still();
const textPx = () => (TEXT_PX * setup.size) / 100;
const rowPx = () => (pixel() ? cells(ROW_CELLS) : textPx() * ROW);

// The box's size, read as it changes. (Reading it for a number just after another was put
// in the page has the page laid out there and then.)
// (And how far the frame goes past it all round.)
let boxW = 0;
let boxH = 0;
let bleed = 0;
function measure() {
  boxW = box.clientWidth;
  boxH = box.clientHeight;
  bleed = box.offsetLeft;
}

function applySetup() {
  sounding = SOUNDS.some((k) => soundSet(k)) || (setup.big || []).some((r) => heardAs(r.sound));
  box.dataset.align = setup.align;
  box.dataset.style = setup.style;
  if (oneSpot()) box.dataset.spot = setup.direction;
  else delete box.dataset.spot;
  const s = box.style;
  s.setProperty("--ct-size", String(setup.size / 100));
  s.setProperty("--ct-opacity", String(setup.opacity / 100));
  for (const [k, v] of [["--ct-colour", setup.colour], ["--ct-crit", setup.crit_colour]]) {
    if (v) s.setProperty(k, v);
    else s.removeProperty(k);
  }
  if (pixel()) {
    // (What's up is drawn again in a new colour: a drawing doesn't take it from the sheet.)
    const css = getComputedStyle(box);
    colours = { plain: css.getPropertyValue("--ct-colour").trim(), crit: css.getPropertyValue("--ct-crit").trim() };
    for (const l of [...all(), ...spotted.live]) fill(l);
  }
  measure();
  hint();
}

// The pixel style's two colours, the area's or one's own, and a number's: a perfect hit's yellow is
// over both.
let colours = { plain: "#ffffff", crit: "#ffffff" };
const inkOf = (l) => (l.perfect ? YELLOW : l.crit ? colours.crit : colours.plain);
// Text as the pixel style's drawing of it, in `span`.
function figures(span, text, l, star) {
  span.classList.add("ct-figs");
  span.style.setProperty("--wide", String(figuresWide(text)));
  span.append(pixelNumber(text, inkOf(l), star));
  return span;
}

// The settings that only colour what shows, or are only heard; any other changes where a number
// goes, how wide it is or whether it's there at all.
const SOUNDS = Object.keys(setup).filter((k) => k.startsWith("sound_"));
const LOOKS = ["opacity", "colour", "crit_colour", ...SOUNDS];

// The settings changed. What's up takes a new colour as it is; with any other change it's
// taken away, so that no number goes the old way among those going the new one, and while
// arranging the sample numbers begin again, with their busy spell.
function change(to) {
  const was = setup;
  setup = { ...setup, ...to };
  // (The big hits' rules come as another list every time: it's what they say that counts, and
  // what they play is only heard.)
  const said = (rules) => JSON.stringify((rules || []).map((r) => [r.kinds, r.from, r.leave]));
  const same = (k) => setup[k] === was[k] || (k === "big" && said(setup[k]) === said(was[k]));
  const anew = Object.keys(was).some((k) => !same(k) && !LOOKS.includes(k));
  if (anew) clear();
  applySetup();
  if (anew) preview();
}

// While arranging: the area's name in its box, so an empty one can be told from the rest.
function hint() {
  let h = box.querySelector(".ct-hint");
  // (In the settings it's plain which area it is.)
  if (!editing || PREVIEW) {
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

// The words beside a number, if they're to show.
const tagsOf = (l) => (setup.tags && !l.miss ? TAGS.filter(([k]) => l[k]) : []);

// A number's content: the icon, the amount (or what the miss was), how many hits it
// stands for, the skill's name, who, and its tags.
function fill(l) {
  const kids = [];
  // (Counted into, it can get wider than the frame while it's up.)
  l.fit = Math.min(l.fit, fitOf(l));
  l.wide = wideOf(l);
  if (l.share) sized(l, l.share);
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
  const num = el("span", "ct-num", l.miss ? MISSES[l.miss] || "missed" : amountText(l.amount));
  // (Once more for the styles that shade it: combatstyles.css.)
  if (setup.style !== "plain") num.dataset.n = num.textContent;
  if (pixel() && !l.miss) figures(num, num.textContent, l, starry(l));
  if (lined(l)) num.append(pixelLines(lineLook(setup.line_look), Math.min(1, setup.lines / 100), figuresWide(num.dataset.n), starry(l), cellAt(shareOf(l)), roomRound(l)));
  kids.push(num);
  if (!l.miss && l.hits > 1) {
    const x = el("span", "ct-x", `×${l.hits}`);
    // (A figure, as the number is; the words in its place aren't.)
    if (pixel()) figures(x, x.textContent, l, false);
    kids.push(x);
  }
  // Damage that bounced back: yours on you, or another's off you.
  if (l.reflected) kids.push(el("span", "ct-x", "reflected"));
  if (setup.name && l.name) kids.push(el("span", "ct-name", l.name));
  if (setup.who && l.who) kids.push(el("span", "ct-who", l.who));
  const tags = tagsOf(l);
  if (tags.length) {
    const t = el("span", "ct-tags");
    t.append(...tags.map(([k, word]) => el("span", `ct-tag ${k}`, word)));
    kids.push(t);
  }
  morph(l.line, kids);
  l.line.classList.toggle("crit", !!l.crit && !l.miss);
  l.line.classList.toggle("tick", !!l.tick && !l.crit && !l.miss);
  l.line.classList.toggle("miss", !!l.miss);
  if (pixel()) l.line.classList.toggle("perfect", !!l.perfect && !l.miss);
}

// Whether a number has streaks behind it; and has them burst out from under it as it appears:
// drawn already, they only grow and fade.
const lined = (l) => pixel() && setup.lines > 0 && l.double && !l.miss;
function burst(l, now) {
  if (!lined(l)) return;
  const lines = l.line.querySelector(".ct-num").querySelector(".ct-lines");
  const { most, ms, way } = streaks();
  const solid = most(Math.min(1, setup.lines / 100));
  l.burst = lines.animate(way.map(([offset, size, share]) => ({ offset, transform: `scale(${size})`, opacity: solid * share })), { duration: ms });
  l.burst.startTime = now;
}

// What merges with what: the same skill, the same kind of thing. A critical hit only with
// critical hits: merged with the rest, nearly every number would be a crit's size and
// colour, and the crits wouldn't stand out.
const keyOf = (e) => `${e.skill}|${e.miss || ""}|${e.tick ? "t" : ""}|${e.crit ? "c" : ""}|${e.fall ? "f" : ""}|${e.who || ""}|${e.reflected ? "r" : ""}`;

function make(e, now) {
  const l = { key: keyOf(e), at: now, line: el("div", "ct-line"), wide: 0, fit: 1, share: null, amount: e.amount, hits: e.hits || 1, crit: e.crit, tick: e.tick, miss: e.miss, name: e.name, who: e.who, icon_key: e.icon_key, started: 0, from: 0, fades: 0, ends: 0, going: null, zero: 0, spot: null, nudge: null, hush: null, burst: null, hurried: false, reflected: !!e.reflected, big: bigOf(e) };
  for (const k of FLAGS) l[k] = !!e[k];
  fill(l);
  return l;
}

// Counts `amount` in so many `hits` into a number: those of `from` (an event, or a number
// there was no room for). A tag stays only while every hit in the number has it.
function countIn(l, amount, hits, from) {
  l.amount += amount;
  l.hits += hits;
  for (const k of FLAGS) l[k] = l[k] && !!from[k];
  // (A big hit counted in makes it one: by that hit's rule, or, still waiting, the one of the two
  // that goes before the other.)
  const its = from.line ? from.big : bigOf(from);
  const grown = its && (!l.big || (!l.started && outranks(its, l.big)));
  if (grown) l.big = its;
  fill(l);
  if (grown && l.started && oneSpot()) growBig(l);
  // A nudge, so the count is seen going up.
  const num = l.started && l.line.querySelector(".ct-num");
  if (!num) return;
  if (l.nudge) l.nudge.cancel();
  l.nudge = num.animate([{ transform: "scale(1.22)" }, { transform: "scale(1)" }], { duration: 140, easing: "ease-out" });
}

// What makes a hit a big one, in the area's settings `setup`: one of its rules (setup.big) fits,
// which a rule does when the hit is all of the rule's kinds at once (it may be another besides) and
// comes to its amount. Of several, the one for the most kinds, then the one with the highest
// amount, then the first; null: none does. Each hit by itself: small ones counted together aren't
// a big one. (The settings page asks for a hit of a rule, sampleBig, and has none of this itself.)
const bigKinds = (hit) => {
  const kinds = AREA === "healed" || AREA === "heals" ? [] : ["crit", "perfect", "double"].filter((k) => hit[k]);
  return kinds.length ? kinds : ["normal"];
};
// (Whether rule `a` goes before rule `b`, wherever each is in the list.)
const outranks = (a, b) => (a.kinds.length - b.kinds.length || a.from - b.from) > 0;
function bigRule(setup, hit) {
  if (hit.miss) return null;
  const kinds = bigKinds(hit);
  const fit = (setup.big || []).filter((r) => hit.amount >= r.from && r.kinds.every((k) => kinds.includes(k)));
  return fit.reduce((best, r) => (best && !outranks(r, best) ? best : r), null);
}
// (A sample has the rule it's to show.)
const bigOf = (e) => e.rule || bigRule(setup, e);

// The sound a hit has: for a big one (however the numbers move) its rule's; without one, the first
// that's set of the kinds it's of; null: none.
const heardAs = (choice) => (choice && choice !== "none" ? choice : null);
const soundSet = (k) => heardAs(setup[k]);
function soundOf(e) {
  if (e.miss) return null;
  const rule = bigRule(setup, e);
  if (rule && heardAs(rule.sound)) return rule.sound;
  for (const k of SOUND_KINDS) {
    const choice = e[k] && soundSet(`sound_${k}`);
    if (choice) return choice;
  }
  return null;
}
// Whether any is set at all (applySetup), and when each choice last started. Played by the
// overlay (hud.js), as the status effects' is.
let sounding = false;
const soundedAt = new Map();
function sound(e, now) {
  const choice = soundOf(e);
  if (!choice || now - (soundedAt.get(choice) ?? -Infinity) < SOUND_GAP_MS) return;
  soundedAt.set(choice, now);
  window.parent.postMessage({ type: "gc-sound", choice, chime: "gained" }, "*");
}

// Takes an event: left out, counted into a number that's waiting or has just started, or a
// number of its own. A hit of the app's (`real`; a sample isn't) has its sound here, whatever
// becomes of its number.
function take(e, real = false) {
  if (e.miss ? !setup.misses : e.amount < setup.minimum) return;
  if (e.tick && !setup.ticks) return;
  const now = performance.now();
  if (real && sounding) sound(e, now);
  if (oneSpot()) return toSpot(e, now);
  if (setup.merge) {
    const key = keyOf(e);
    const into = all().find((l) => l.key === key && (!l.started || now - l.started < MERGE_MS));
    if (into) {
      countIn(into, e.amount, e.hits || 1, e);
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
  const at = clockOf(c, now);
  const into = c.live.findLast((o) => o.key === l.key && !o.hurried && at < o.from + (o.ends - o.from) * 0.7);
  if (into) countIn(into, l.amount, l.hits, l);
}

function gone(c, l) {
  const i = c.live.indexOf(l);
  if (i >= 0) c.live.splice(i, 1);
  l.line.remove();
  // (An animation goes on without its element in the page until it's stopped.)
  if (l.going) l.going.cancel();
  if (l.nudge) l.nudge.cancel();
  if (l.hush) l.hush.cancel();
  if (l.burst) l.burst.cancel();
}

// Takes away every number, on its way or waiting, with whatever was to come of it.
function clear() {
  for (const [which, c] of Object.entries(columns)) {
    for (const l of [...c.live]) gone(c, l);
    clearTimeout(c.pump);
    columns[which] = column();
  }
  clearTimeout(sweeper);
  sweeper = null;
  clearSpot();
}

// Has a number fade from here, before it's come to where it would. One animation in place
// of the other: two at once on one element, and the page itself works both out every frame.
function hurry(c, l, now) {
  l.hurried = true;
  const at = clockOf(c, now);
  const ms = HURRY_MS * c.rate;
  // (Nearly there: it's as soon gone by itself.)
  if (l.ends - at <= ms) return;
  const from = at < l.fades ? 1 : (l.ends - at) / (l.ends - l.fades);
  const there = l.spot(at + ms);
  l.going.cancel();
  l.going = l.line.animate([
    { offset: 0, transform: l.spot(at), opacity: from },
    { offset: ms / (ms + HOLD_MS), transform: there, opacity: 0 },
    { offset: 1, transform: there, opacity: 0 },
  ], { duration: ms + HOLD_MS, fill: "both" });
  l.zero = at;
  inTime(c, l);
  l.ends = at + ms;
}

// Takes away the numbers that have finished, at the first tick after the next one does;
// no timer while there's none. (One that's set is set again only for an earlier tick: put
// off at every number, it would never come.) In a column that's going faster that moment
// more is over sooner, and the ticks are closer.
let sweeper = null;
let sweepAt = 0;
function sweep() {
  const at = performance.now();
  const left = Object.values(columns).flatMap((c) => c.live.map((l) => (l.ends - clockOf(c, at)) / c.rate));
  if (!left.length) return;
  const every = Object.values(columns).some((c) => c.rate > 1) ? RUSH_TICK_MS : SWEEP_MS;
  const due = Date.now() + Math.max(0, Math.min(...left));
  const tick = Math.ceil(due / every) * every;
  if (sweeper) {
    if (sweepAt <= tick) return;
    clearTimeout(sweeper);
  }
  sweepAt = tick;
  sweeper = setTimeout(() => {
    sweeper = null;
    takeAway(performance.now());
    sweep();
  }, Math.max(1, tick - Date.now()));
}

function takeAway(now) {
  for (const c of Object.values(columns)) for (const l of c.live.filter((o) => o.ends <= clockOf(c, now))) gone(c, l);
}

// Has a number's animation go by its column's clock: as fast as it, and begun when the clock
// was at the animation's own beginning (`zero`). Left to the browser it would begin with the
// first frame that shows it: after a slow one that was up to a sixth of a second late, and the
// next number, whose place goes by the clock, ran into it. (That moment can be a little after
// the frame's own: the animations fill "both" ways, or it wouldn't be in its place yet.) It's
// worked out from the clock every time, not from where the animation is, so nothing adds up
// however often the speed changes.
function inTime(c, l) {
  if (l.going.playbackRate !== c.rate) l.going.playbackRate = c.rate;
  l.going.startTime = c.since + (l.zero - c.clock) / c.rate;
}

// Has all of a column's numbers go at `rate` times their own speed from now on: each one's
// animation told once, together, so they stay as far apart as they are. (The browser goes on
// with them by itself, from where they are, as before.)
function setRate(c, rate, now) {
  if (rate === c.rate) return;
  c.clock = clockOf(c, now);
  c.since = now;
  c.rate = rate;
  for (const l of c.live) inTime(c, l);
  sweep();
}

// How fast a column that keeps to its line goes: pushed on by a number that has to wait, at
// once as fast as that one needs, for as long as any does. Then, in a slow fight, back at its
// own speed, once the newest has popped (it would stay big for twice as long) and where that
// speed has room for three a second (with large text it hasn't, and the column would only have
// to go faster again); in a busy one a step slower, each time the one below has been
// enough for a while.
function pace(c, now) {
  if (!c.live.length) return setRate(c, 1, now);
  const most = Math.max(1, Math.min(RATES.at(-1), travelMs({}) / READ_MS));
  const need = c.waiting.length && rushed(c, now) ? Math.min(most, needed(c, now)) : 0;
  const slow = (c.crowded == null || now - c.crowded < LONG_MS) && gapMs(rowPx(), {}) * CALM_A_SECOND <= 1000;
  const below = slow ? 1 : RATES.findLast((r) => r < c.rate) ?? 1;
  if (need > below) c.asked = now;
  if (need > c.rate) {
    setRate(c, Math.min(most, RATES.find((r) => r >= need)), now);
  } else if (now - c.asked >= (slow ? SLOWER_CALM_MS : SLOWER_MS) && !(slow && now - c.live.at(-1).started < POP_MS)) {
    c.asked = now;
    setRate(c, below, now);
  }
}

// How many times its own speed a column needs to have room for every number waiting in
// PUSH_MS, each as close behind the one before as they may get.
function needed(c, now) {
  const clock = clockOf(c, now);
  let before = c.recent.at(-1);
  let at = clock;
  for (const l of c.waiting) {
    if (before) at = Math.max(at, clearAt(before, l, 1));
    before = { at, tall: heightOf(l), l };
  }
  return (at - clock) / PUSH_MS;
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
const critTaller = () => (pixel() ? CRIT_TALLER_PIXEL : CRIT_TALLER);
const heightOf = (l) => rowPx() * (l.crit && !l.miss ? critTaller() : l.tick || l.miss ? 0.8 : 1);

// How far a number goes (px), and how long it takes (ms): at a steady speed, the same in
// every area and for every number; otherwise the same time whatever the distance (a
// taller area's numbers go faster), and a crit that pops a little longer. (Not where all
// keep to one line: the numbers after it would run through it. They all go as fast as a
// plain one does. At a steady speed they do anyway, but where the way takes the least time
// there is: in an area 90 px high at speed 200, a crit is slower, and what follows gains on it
// by a few px.)
const farOf = (l) => Math.max(0, boxH - heightOf(l));
function travelMs(l) {
  if (setup.steady) return Math.max(400, (farOf(l) / ((STEADY_PX_S * setup.speed) / 100)) * 1000);
  if (inLine()) return Math.max(400, ((TRAVEL_MS * 100) / setup.speed) * (farOf(l) / Math.max(1, farOf({}))));
  return ((TRAVEL_MS * 100) / setup.speed) * (l.crit && !l.miss && setup.crit_pop ? CRIT_SLOWER : 1);
}

// About how wide a number is (px), from what it says: measuring it would have the page laid
// out for each.
function wideOf(l) {
  const small = (text) => (text ? 0.3 + Math.min(11, text.length * DIGIT) * 0.62 : 0);
  const said = l.miss ? MISSES[l.miss] || "missed" : amountText(l.amount);
  if (pixel() && !l.miss) {
    const [figs, star, after, words] = drawnOf(l);
    return cells(Math.max(figs, star) + (setup.icon ? 22 : 0) + after, shareOf(l)) / BESIDE + words;
  }
  const em = (setup.icon ? 1.45 : 0) + said.length * digit() + (!l.miss && l.hits > 1 ? 0.3 + `×${l.hits}`.length * digit() * 0.72 : 0) + (l.reflected ? 4.2 : 0) + small(setup.name && l.name) + small(setup.who && l.who);
  return em * textPx() * (l.miss ? 0.8 : l.crit ? 1.35 : l.tick ? 0.75 : 1) + tagsWide(l);
}
// (The tags are one size, whatever the number's.)
function tagsWide(l) {
  const tags = tagsOf(l).reduce((sum, [, word]) => sum + 0.2 + word.length * TAG_LETTER, 0);
  return tags && (tags + 0.3) * textPx();
}

// …in the pixel style, where it's known to the cell: its figures and its star (either may be the
// wider), what's after them, and the words there (px).
function drawnOf(l) {
  const small = (text) => (text ? 0.3 + Math.min(11, text.length * DIGIT) * 0.62 : 0);
  const figs = figuresWide(amountText(l.amount));
  // (In one spot the tags are under it.)
  const tags = oneSpot() ? [] : tagsOf(l);
  const after = (l.hits > 1 ? 4 + figuresWide(`×${l.hits}`) : 0) + 4 * [l.reflected, setup.name && l.name, setup.who && l.who, tags.length].filter(Boolean).length;
  const words = (l.reflected ? 4.2 : 0) + small(setup.name && l.name) + small(setup.who && l.who) + tags.reduce((sum, [, word]) => sum + 0.2 + word.length * TAG_LETTER, 0);
  return [figs, starry(l) ? starFor(figs)[0] : 0, after, words * textPx()];
}

// The share of its size a number has to be there for its ends to be in the frame: the largest whole
// cell with which they are, and no less than half of it (what the words beside it take isn't its own).
function fitOf(l) {
  if (!pixel() || l.miss || !boxW) return 1;
  const [figs, star, after, words] = drawnOf(l);
  const n = Math.max(figs, star) + (setup.icon ? 22 : 0) + after;
  const room = boxW + (setup.align === "center" ? 2 : 1) * bleed;
  const set = cellAt(setShare(l));
  let cell = set;
  while (cell > 1 && cell > set / 2 && (n * cell) / ratio() + words * BESIDE > room) cell -= 1;
  return cell / set;
}

// How many of its cells there are from the middle of a number's figures to the nearest edge of the
// frame, across and down, where it starts: its streaks burst there.
function roomRound(l) {
  if (!boxW) return [Infinity, Infinity];
  const cell = cells(1, shareOf(l));
  const [figs, , after, words] = drawnOf(l);
  const before = (setup.icon && icons.get(l.icon_key) ? 22 : 0) + figs / 2;
  const long = (before + figs / 2 + after) * cell + words * BESIDE;
  const x = startX(oneSpot() ? [0, boxW] : spanOf(columnOf(l))) - leftShare() * long + before * cell;
  const y = oneSpot() ? boxH / 2 : Math.min(boxH, still() ? listRow() : heightOf(l)) / 2;
  return [(Math.min(x, boxW - x) + bleed) / cell, (y + bleed) / cell];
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
const critNeeds = () => (pixel() ? cells(72 + (setup.icon ? 22 : 0)) : ((setup.icon ? 1.45 : 0) + 5 * digit()) * textPx() * 1.35 * BESIDE);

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
function wayOf(o, l, at, bow) {
  const share = leftShare();
  const ahead = (bow * 4 * (at - o.at)) / travelMs(l);
  const later = -ahead * (2 * FADE_FROM - 1);
  return [
    o.x + Math.min(ahead, later) - (1 - share) * needs(l) - share * needs(o.l),
    o.x + Math.max(ahead, later) + (1 - share) * needs(o.l) + share * needs(l),
  ];
}

// Sends a number along its way, from one height (px) to another `ms` later, swinging out by
// `bow` and back: fastest at the ends, slowest at its furthest. Whole from its first moment
// (no fading in: the number is late enough by the time it's known), popping, a crit from
// bigger, to its size in about 110 ms, however long the whole takes; then away. (On one line, a
// crit less than a row behind another pops as the rest do: from bigger, its digits were on
// that one's.)
function go(c, l, ms, x, from, to, bow, fadeFrom) {
  const rushing = c.crowded != null;
  const before = c.recent.at(-1);
  const close = inLine() && before && clearAt(before, l, 0) > l.from + 4;
  const usual = !(l.crit && !l.miss && setup.crit_pop) || close ? POP : rushing ? POP_RUSH : POP_CRIT;
  // (Drawn cell by cell: twice its size or its own, and from there on whole pixels.)
  const pop = pixel() ? (usual === POP_CRIT ? 2 : 1) : usual;
  // (Its figures in the middle of the room it's reckoned to take, as a star is.)
  const sink = pixel() && !l.miss ? ((still() ? l.rows * listRow() : heightOf(l)) - cells(FIGURE_TALL, shareOf(l))) / 2 : 0;
  [x, from, to] = [x, from + sink, to + sink].map(whole);
  const settled = Math.min(0.2, (POP_MS * c.rate) / ms);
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
  // (Where it is at a moment of its column's clock, should it have to go sooner.)
  l.spot = (now) => spot(Math.min(1, (now - l.from) / ms));
  l.going = l.line.animate(frames, { duration: ms + HOLD_MS, fill: "both" });
  l.zero = l.from;
  inTime(c, l);
}

// Starts a number on its way, `lane` px from its column's place.
function start(c, l, now, lane) {
  // (In a column, whose starts go by closer ticks than the sweep: with what's finished taken
  // away in the same frame, there's often none left for it to change.)
  if (inLine()) takeAway(now);
  const staying = c.live.filter((o) => !o.hurried);
  if (staying.length >= MOST_LIVE) hurry(c, staying[0], now);
  const x = startX(spanOf(c)) + lane;
  const up = setup.direction === "up";
  sized(l, setShare(l));
  box.append(l.line);
  c.live.push(l);
  l.started = now;
  const clock = clockOf(c, now);
  l.from = clock;
  let whole;
  let fadeFrom;
  if (still()) {
    // A list: the next row, from the edge the list grows from.
    const at = nextRow(c, l);
    // Whatever still stands in that row makes way.
    for (const other of standing(c, l).filter((o) => o !== l)) gone(c, other);
    l.row = at;
    l.rows = rowsOf(l);
    c.row = at + l.rows;
    const y = up ? boxH - listRow() * c.row : listRow() * at;
    whole = (STAY_MS * 100) / setup.speed;
    fadeFrom = FADE_FROM_LIST;
    go(c, l, whole, x, y, y, 0, fadeFrom);
  } else {
    const far = farOf(l);
    whole = travelMs(l);
    fadeFrom = FADE_FROM;
    go(c, l, whole, x, up ? far : 0, up ? 0 : far, bowOf(c), fadeFrom);
  }
  if (c.live.filter((o) => o.burst && now - o.started < streaks().ms).length < MOST_LINED) burst(l, now);
  l.fades = clock + whole * fadeFrom;
  l.ends = clock + whole;
  c.recent = c.recent.filter((o) => clock - o.at < MOST_GAP_MS);
  // (With the number itself: it gets wider as it's counted into.)
  c.recent.push({ at: clock, x: lane, tall: heightOf(l), l });
  sweep();
}

// A list's rows: how high, how many there are, and how many a number takes: two with a star, which
// is over what's beside it in one (and one that's as high as the list has no more).
const listRow = () => (pixel() ? cells(LIST_ROW_CELLS) : rowPx());
const listRows = () => Math.max(1, Math.floor(boxH / listRow() + 1e-6));
const rowsOf = (l) => Math.min(listRows(), starry(l) ? 2 : 1);
// The row a list's next number goes in (the first of them), and what stands there still.
function nextRow(c, l) {
  const at = c.row % listRows();
  return at + rowsOf(l) > listRows() ? 0 : at;
}
function standing(c, l) {
  const at = nextRow(c, l);
  return c.live.filter((o) => o.row < at + rowsOf(l) && o.row + o.rows > at);
}

// How long `l` takes over so many px of its way, by its column's clock.
function gapMs(room, l) {
  const far = Math.max(rowPx(), farOf(l));
  return travelMs(l) * (room / far);
}

// When, by the column's clock, there's room for `l` at `lane` px from the column's place:
// once whatever started in its way has made it, `rushing` (0 to 1) saying how near the
// closest they may get will do. In a list, once the next row's number has stood long enough
// to be read.
function roomAt(c, l, lane, rushing, clock) {
  if (still()) {
    return Math.max(0, ...standing(c, l).map((o) => o.from + STAND_MS));
  }
  const bow = bowOf(c);
  let at = 0;
  for (const o of c.recent) {
    const clear = clearAt(o, l, rushing);
    if (clear <= at) continue;
    const [from, to] = wayOf(o, l, clock, bow);
    if (lane > from + 0.01 && lane < to - 0.01) at = clear;
  }
  return at;
}

// When one that started before `l` is far enough on for `l` to come behind it: half of each
// one's height, or, in a rush, down to the closest share of it.
function clearAt(o, l, rushing) {
  const crit = (n) => n.crit && !n.miss;
  const beside = crit(o.l) || crit(l);
  const plain = pixel() ? CLOSEST_PIXEL : CLOSEST;
  const closest = beside && pixel() ? CLOSEST_CRIT_PIXEL : beside && !split() ? (inLine() ? CLOSEST_CRIT_LINE : CLOSEST_CRIT) : plain;
  const gap = Math.min(MOST_GAP_MS, gapMs((o.tall + heightOf(l)) / 2, l)) * (1 - (1 - closest) * rushing);
  if (!inLine()) return o.at + gap;
  // On one line there's no more to it than that they never get closer: neither when a gap
  // would take longer than the most (large text, a low speed), nor, their middles, than the
  // closest share of a plain row (a taller one's middle is further on as it starts).
  const tall = heightOf(l);
  return o.at + Math.max(gap, gapMs(((o.tall + tall) / 2) * closest, l), gapMs(plain * rowPx() + (tall - o.tall) / 2, l));
}

// Where in a rush there's room for `l` now (px from the column's place; null: nowhere): at
// its own place, or else, in a cluster, the nearest to it that's just beside those in its way.
function placeFor(c, l, rushing, now) {
  const clock = clockOf(c, now);
  const free = (x) => roomAt(c, l, x, rushing, clock) <= clock + 4;
  if (still() || inLine()) return free(0) ? 0 : null;
  const [least, most] = reachOf(c, l);
  // In half the area there may be room for two only with neither in the middle.
  const wide = needs(l);
  const home = split() && c === columns.main && -least < wide && most < wide && most - least >= wide ? (setup.crits === "left" ? most : least) : 0;
  if (free(home)) return home;
  const bow = bowOf(c);
  return c.recent
    .filter((o) => clearAt(o, l, rushing) > clock + 4)
    .flatMap((o) => wayOf(o, l, clock, bow))
    .filter((x) => x >= least && x <= most)
    .sort((a, b) => Math.abs(a - home) - Math.abs(b - home))
    .find(free) ?? null;
}

// Whether a column's numbers can't go a row apart: more are coming than that leaves room
// for, or the first has waited too long for it. (On one line, will have: there's no room
// beside to be had then, only what going faster makes until then.)
function rushed(c, now) {
  if (c.crowded != null || now - c.waiting[0].at >= CALM_WAIT_MS) return true;
  return inLine() && now + waitFor(c, now) - c.waiting[0].at >= CALM_WAIT_MS;
}
// How long until the first in a column has its row (ms).
function waitFor(c, now) {
  const clock = clockOf(c, now);
  return (roomAt(c, c.waiting[0], 0, 0, clock) - clock) / c.rate;
}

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
  if (!c.waiting.length && c.rate === 1) return;
  // (The box can have had no size when it was last read: the page starts hidden.)
  if (!boxH) measure();
  const now = performance.now();
  if (c.came.length <= CALM_A_SECOND || now - c.came[0] >= 1000) c.crowded = null;
  else if (c.crowded == null) c.crowded = now;
  if (ticked && inLine()) pace(c, now);
  const every = inLine() ? COLUMN_TICK_MS : RUSH_TICK_MS;
  const tick = every - (Date.now() % every);
  // (Until it's back to its own speed it's looked at again, with none waiting too.)
  if (c.rate !== 1) later(c, tick);
  if (!c.waiting.length) return;
  if (rushed(c, now)) {
    if (ticked) rush(c, now);
    if (c.waiting.length) later(c, tick);
    return;
  }
  const wait = waitFor(c, now);
  // (Looked at again when it's waited too long for that, if that's sooner.)
  if (wait > 4) return later(c, Math.min(wait, c.waiting[0].at + CALM_WAIT_MS - now));
  start(c, c.waiting.shift(), now, 0);
  run(c, false);
}

function rush(c, now) {
  // In turn, but the critical hits whose turn is getting late first of all.
  const pressing = (l) => l.crit && !l.miss && now - l.at > CLOSE_BY_MS;
  for (const l of [...c.waiting.filter(pressing), ...c.waiting.filter((w) => !pressing(w))]) {
    // The nearer the most it may wait, the closer to the one before will do. (In one column
    // the closest at once.)
    const lane = placeFor(c, l, inLine() ? 1 : Math.min(1, (now - l.at) / CLOSE_BY_MS), now);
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

// ---- one spot

// The numbers up, the newest first, those fading out of it and the big hits on their way; the
// one that's next, the big hits that are, and the timer that has them start; when the last one
// did; the timer that takes away what's done, and when; and the DPS line and its figure (what the
// meter has on your row).
const place = () => ({ live: [], next: null, big: [], pump: null, last: -Infinity, sweeper: null, sweepAt: 0, dps: null, figure: null });
let spotted = place();

function clearSpot() {
  for (const l of [...spotted.live]) gone(spotted, l);
  clearTimeout(spotted.pump);
  clearTimeout(spotted.sweeper);
  if (spotted.dps) spotted.dps.remove();
  spotted = place();
}

// Takes an event for the spot: counted into a number of its kind that's next or up, or next
// itself. At most one starts a tick: of several, a critical hit before the rest, then the
// biggest. (There's one place to be read in: the others are counted into their kind's number
// if that's still up, or go unseen.) Not the big hits: they don't stay in it, and all of them go.
function toSpot(e, now) {
  if (setup.merge) {
    const key = keyOf(e);
    const next = [spotted.next, ...spotted.big].find((l) => l && l.key === key);
    // (Nor a big hit into one that's on its way by a rule that its own goes before.)
    const its = bigOf(e);
    const into = next || spotted.live.find((l) => l.key === key && !l.leaving && now - l.started < MERGE_MS && !(l.big && its && outranks(its, l.big)));
    if (into) {
      countIn(into, e.amount, e.hits || 1, e);
      if (into === spotted.next && into.big) {
        spotted.next = null;
        spotted.big.push(into);
      }
      return;
    }
  }
  const l = make(e, now);
  // (With nothing just before it, as soon as what came together with it has been taken.)
  spotted.pump ??= setTimeout(nextUp, spotWait(now));
  if (l.big) {
    spotted.big.push(l);
    if (spotted.big.length > MOST_BIG) spotted.big.shift();
    return;
  }
  if (!spotted.next) {
    spotted.next = l;
    return;
  }
  const weight = (n) => (n.miss ? -1 : n.amount) + (n.crit && !n.miss ? 1e12 : 0);
  const without = weight(l) >= weight(spotted.next) ? spotted.next : l;
  if (without !== l) spotted.next = l;
  // (Not into a big hit: it's there for the hit it was.)
  const into = setup.merge && spotted.live.find((o) => o.key === without.key && !o.leaving && !o.big);
  if (into) countIn(into, without.amount, without.hits, without);
}

// How long until the next may start (ms): at once with none started within a tick, else the
// first of the shared ticks that isn't on that one's heels.
function spotWait(now) {
  const since = now - spotted.last;
  if (since >= RUSH_TICK_MS) return 0;
  const at = Date.now();
  return Math.ceil((at + Math.max(1, RUSH_TICK_MS / 2 - since)) / RUSH_TICK_MS) * RUSH_TICK_MS - at;
}

// Where a number is and how it looks: px from its place, its size each way, its opacity.
// Between two moments of a way it's worked out in a straight line, as the browser does.
const pose = (x, y, w, h, o) => [x, y, w, h, o];
const between = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function poseAt(l, now) {
  const at = now - l.zero;
  const i = l.way.findIndex(([ms]) => ms > at);
  if (i < 0) return l.way.at(-1)[1];
  if (!i) return l.way[0][1];
  const [from, a] = l.way[i - 1];
  const [to, b] = l.way[i];
  return between(a, b, (at - from) / (to - from));
}

// The place of the number `slot` steps from the newest. They go up from it or down; down,
// past its tags and the DPS line, which are under it whichever way.
function slotPose(slot) {
  const row = rowPx();
  const tags = setup.tags ? TAG_ROW : 0;
  let y = 0;
  if (slot && pixel()) return pixelSlot(slot, tags * row);
  if (slot) {
    const up = setup.direction === "up";
    // (From the middle of the newest, a critical hit's height, to the edge the first begins at.)
    y = CRIT_TALLER / 2 + (up ? 0 : tags + (showsDps() ? DPS_ROW : 0));
    for (let i = 1; i < slot; i++) y += (SPOT_ROW + tags) * SLOT_SIZES[i];
    y += (SPOT_ROW / 2 + (up ? tags : 0)) * SLOT_SIZES[slot];
    if (up) y = -y;
  }
  return pose(0, y * row, SLOT_SIZES[slot], SLOT_SIZES[slot], slot && setup.spot_hits > 1 ? SLOT_OPACITIES[slot] : 1);
}

// …in the pixel style: over the newest's star if it has one, each a little more to the side they
// leave by. Smaller by its cells (sized), not by a scale.
const aside = () => (["left", "arc-left"].includes(setup.leave) ? -1 : 1);
function pixelSlot(slot, tags, past = pastPx) {
  const up = setup.direction === "up";
  // (Clear of the star of the one before it, if that has one; and, going down, of its tags and the
  // DPS line, which are over that star.)
  const clear = (i) => (up ? past(i) + tags : Math.max(past(i), cells(FIGURE_TALL / 2, SLOT_SIZES[i]) + tags, i || !showsDps() ? 0 : (CRIT_TALLER / 2 + DPS_ROW) * rowPx() + tags));
  let y = clear(0) + cells(ROW_CELLS / 2, SLOT_SIZES[1]);
  let x = cells(ASIDE_CELLS);
  for (let i = 2; i <= slot; i++) {
    y += clear(i - 1) + cells(FIGURE_TALL / 2, SLOT_SIZES[i]);
    x += cells(ASIDE_CELLS, SLOT_SIZES[i]);
  }
  return pose(aside() * x, up ? -y : y, 1, 1, setup.spot_hits > 1 ? SLOT_OPACITIES[slot] : 1);
}
// From the middle of the trail's number `i` (0: the newest) to what's past it: its star's end, if it
// has one. (That goes further down than up, by its thickness.)
function pastPx(i) {
  const l = spotted.live.find((o) => o.slot === i && !o.big && !o.leaving);
  const far = l && starry(l) ? starFor(figuresWide(amountText(l.amount)))[1] / 2 + (setup.direction === "up" ? 0 : DEEP) : FIGURES_UP;
  return cells(far, SLOT_SIZES[i] * (l ? l.fit : 1));
}
// Whether a trail's number would be cut through by the frame's edge there, or be past it (its tags
// too, under it).
const cutOff = (l, [, y]) => Math.abs(y) + cells(FIGURE_TALL / 2, SLOT_SIZES[l.slot] * l.fit) + (y > 0 && tagsOf(l).length ? cells(1) + 0.7 * textPx() : 0) > boxH / 2 + bleed;

// How a number goes (setup.leave) from where it is, in `ms`, `after` so long: the moments of it.
function goes(how, ms, after = 0) {
  const steps = LEAVES[setup.leave];
  if (!steps) return [[after + ms, [...how.slice(0, 4), 0]]];
  const [x, y, w, h, o] = how;
  // (One that's still popping goes at its own size.)
  const size = Math.min(1, Math.max(w, h));
  const row = rowPx();
  return steps.map(([t, across, down, share, solid]) => [after + ms * t, pose(x + across * row, y + down * row, size * share, size * share, o * solid)]);
}

// How a big hit goes: its rule's way, or ("same") the area's.
const bigLeave = (l) => (l.big.leave === "same" ? setup.leave : l.big.leave);

// What's drawn of a number, from the point it's placed by (px): how far left and right of it, up
// and down, with its star, or its tags where they reach further; what of that hides whatever is
// under it (between a star's points there's more to see than star: so much of it); and its figures
// and icon alone. (In one spot its tags are under it, and count for its width only where they're
// the wider.)
const STAR_SOLID = 0.75;
const figuresHalf = () => cells(setup.icon ? 10 : FIGURE_TALL / 2);
function boundsOf(l) {
  const tags = tagsWide(l) * BESIDE;
  const under = tags && TAG_ROW * rowPx();
  const own = heightOf(l) / 2;
  let [wide, up, down, half, solid] = [Math.max(needs(l) - tags, tags), own, own + under, own, 1];
  if (pixel() && !l.miss) {
    const [figs, points] = drawnOf(l);
    const tall = (n) => cells(n, shareOf(l));
    half = figuresHalf() * shareOf(l);
    // (Without an icon, none of its room.)
    wide = Math.max(needs(l) - (setup.icon && l.icon_key == null ? tall(22) : 0), tags);
    up = tall(points ? starFor(figs)[1] / 2 : FIGURES_UP);
    down = Math.max(up + (points ? tall(DEEP) : 0), under && half + under);
    if (points) solid = STAR_SOLID;
  }
  const share = leftShare();
  const across = [-share * wide, (1 - share) * wide];
  return { all: [...across, -up, down], cover: [...across, -Math.max(half, up * solid), Math.max(half + under, down * solid)], figures: [...across, -half, half] };
}
// Rectangles, as [left, right, top, bottom] (px from the spot): one of those where a number is at
// a moment (`how`: its pose), how much of two is on each other, and the room big hits have.
const boxAt = ([left, right, top, bottom], [x, y, w, h]) => [x + left * w, x + right * w, y + top * h, y + bottom * h];
const areaOf = ([left, right, top, bottom]) => Math.max(0, right - left) * Math.max(0, bottom - top);
const shared = (a, b) => areaOf([Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])]);
function frameRound() {
  const at = startX([0, boxW]);
  const past = Math.min(bleed, PAST_BOX);
  return [-at - past, boxW - at + past, -boxH / 2 - past, boxH / 2 + past];
}

// Where the spot's other numbers are: the newest, as large as a critical hit, with its tags and the
// DPS line, and those before it, each as boundsOf has it; and the figures of all of these on
// their way out.
function spotRooms() {
  const row = rowPx();
  const tags = setup.tags ? TAG_ROW * row : 0;
  const share = leftShare();
  const across = [-share * critNeeds(), (1 - share) * critNeeds()];
  const half = pixel() ? figuresHalf() : (CRIT_TALLER / 2) * row;
  const figures = [...across, -half, half + tags];
  const cover = pixel() ? [...across, -cells(STAR_UP * STAR_SOLID), Math.max(half + tags, cells((STAR_UP + DEEP) * STAR_SOLID))] : figures;
  const small = pixel() ? { figures, cover } : { figures: [...across, (-SPOT_ROW / 2) * row, (SPOT_ROW / 2) * row + tags] };
  small.cover ??= small.figures;
  // (In the pixel style a number's smaller by its cells, and there may be a star on each.)
  const past = (i) => cells(STAR_UP + (setup.direction === "up" ? 0 : DEEP), SLOT_SIZES[i]);
  const slotAt = (i) => {
    if (!i) return slotPose(0);
    const at = pixel() ? pixelSlot(i, tags, past) : slotPose(i);
    return pose(at[0], at[1], SLOT_SIZES[i], SLOT_SIZES[i], 1);
  };
  const slots = Array.from({ length: setup.spot_hits }, (_, i) => slotAt(i));
  const there = (its, at) => ({ figures: boxAt(its.figures, at), cover: boxAt(its.cover, at) });
  const newest = there({ figures, cover }, slots[0]);
  if (showsDps()) for (const its of [newest.figures, newest.cover]) its[3] = Math.max(its[3], (CRIT_TALLER / 2 + DPS_ROW) * row + tags);
  const older = slots.slice(1).map((at) => there(small, at));
  // (Fading, the last of them goes a step further.)
  const steps = LEAVES[setup.leave];
  const leaving = steps ? [slots[0], slots.at(-1)].flatMap((at) => steps.map(([, x, y]) => boxAt((at === slots[0] ? { figures } : small).figures, pose(at[0] + x * row, at[1] + y * row, at[2], at[3], 1)))) : [boxAt(small.figures, slotAt(setup.spot_hits))];
  return { newest, older, leaving };
}

// How far a big hit goes along `path` from its lane (px): FAR_ROWS, or as far as all of it is
// in the frame.
function farFor(path, [left, right, top, bottom], frame, [x, y]) {
  let far = FAR_ROWS * rowPx();
  for (let i = 1; i <= 12; i++) {
    const [across, down] = path(i / 12);
    const room = [across < 0 ? (frame[0] - left - x) / across : across > 0 ? (frame[1] - right - x) / across : Infinity, down < 0 ? (frame[2] - top - y) / down : down > 0 ? (frame[3] - bottom - y) / down : Infinity];
    far = Math.min(far, ...room);
  }
  return Math.max(0, far);
}

// The places a big hit may take: where its lane is (px from the spot), how far along its path it
// goes from there, and what it costs to take it (in shares of the number itself being hidden). One
// with a path has the way straight from the spot first; then, where that's taken or a number in the
// spot would be in it, others beside it, over and under it. One without stands still, and so has a
// place clear of the spot, where the next numbers come: the nearest first. (All with the figures
// within `frame`, as far as it's large enough.)
const LEAST_ROWS = 3;
function placesFor(l, { all, cover, figures }, { newest, older }, frame) {
  const row = rowPx();
  const how = bigLeave(l);
  const path = PATHS[how];
  const wide = Math.max(all[1] - all[0], critNeeds()) + 0.2 * row;
  const half = figures[3];
  // (Two over each other: what's drawn of the one is off the other's figures.)
  const tall = Math.max(-cover[2], cover[3]) + half;
  const inside = ([x, y]) => [Math.max(Math.min(0, frame[0] - all[0]), Math.min(Math.max(0, frame[1] - all[1]), x)), Math.max(Math.min(0, frame[2] + half), Math.min(Math.max(0, frame[3] - half), y))];
  const up = Math.min(newest.cover[2] - half, newest.figures[2] - cover[3]);
  const down = Math.max(newest.cover[3] + half, newest.figures[3] - cover[2]);
  const over = Math.min(up, ...older.map((r) => r.cover[2] - cover[3]));
  const under = Math.max(down, ...older.map((r) => r.cover[3] - cover[2]));
  const ups = [0, 1, 2].flatMap((n) => [up - n * tall, over - n * tall]);
  const downs = [0, 1, 2].flatMap((n) => [down + n * tall, under + n * tall]);
  if (!path) {
    const off = ([x, y]) => Math.abs(x) + Math.abs(y);
    const at = [...[...ups, ...downs].flatMap((y) => [0, -wide, wide].map((x) => [x, y])), [-wide, 0], [wide, 0]].map(inside);
    return { up, down, places: at.sort((a, b) => Math.round(off(a)) - Math.round(off(b))).map((lane, i) => ({ lane, far: 0, price: 0.01 * i })) };
  }
  const places = [];
  // (How high its way takes it, in shares of how far it goes: tossed, up and down again.)
  const climb = how.startsWith("arc") ? -Math.min(...Array.from({ length: 13 }, (_, i) => path(i / 12)[1])) : 0;
  const add = (x, y, price, most = Infinity) => {
    const lane = inside([x, y]);
    let far = farFor(path, all, frame, lane);
    // (Hardly any way to the side: it begins further back, as far as there's room for.)
    const [side] = path(1);
    const more = side ? Math.max(0, Math.min(LEAST_ROWS * row - far, side > 0 ? lane[0] + all[0] - frame[0] : frame[1] - lane[0] - all[1])) : 0;
    // (It's to be seen to go, however little room.)
    far = Math.max(Math.min(far + more, most), 0.5 * row);
    // (At its highest its figures are in the frame still.)
    places.push({ lane: [lane[0] - side * more, climb ? Math.max(lane[1], Math.min(0, frame[2] + half + climb * far)) : lane[1]], far, price });
  };
  if (how === "up" || how === "down") {
    const way = path(1)[1];
    const far = farFor(path, all, frame, [0, 0]);
    // The other side of the spot, as near as it may come: from the frame's edge, or, with room for
    // two there, from as far as leaves the other its place.
    const [edge, to] = way < 0 ? [frame[3] - half, down] : [frame[2] + half, up];
    const room = Math.max(0, (to - edge) * way);
    for (const [i, x] of [0, wide, -wide, 2 * wide, -2 * wide].entries()) {
      const aside = 0.05 * Math.ceil(i / 2);
      for (const n of [0, 1, 2]) if (!n || far - n * tall > Math.abs(way < 0 ? up : down)) add(x, 0, aside + 0.1 * n, far - n * tall);
      add(x, room > tall ? edge + way * tall : edge, 0.9 + aside, room > tall ? room - tall : room);
      if (room > tall) add(x, edge, 0.95 + aside, tall / 2);
    }
  } else {
    add(0, 0, 0);
    ups.forEach((y, i) => add(0, y, 0.1 + 0.03 * i));
    // (Tossed, it's to come no higher than that.)
    downs.forEach((y, i) => add(0, y + climb * Math.max(LEAST_ROWS * row, farFor(path, all, frame, [0, 0])), (climb ? 0.6 : 0.12) + 0.03 * i));
    // (…and one may be over another that's in the same arc.)
    if (climb) for (const n of [1, 2, 3]) add(0, -n * tall, 0.1 + 0.05 * n);
  }
  return { up, down, places };
}

// Where a big hit is `t` ms after it has set off from `start`, on its way over to `place` and on
// along its path: out of the newest number's way at once, and then slowly.
function courseOf(l, { all }, { lane, far }, { up, down }, start, ms) {
  const path = PATHS[bigLeave(l)];
  const over = (t) => Math.exp(-t / SET_OFF_MS);
  if (!path) return (t) => [0, 1].map((i) => lane[i] + (start[i] - lane[i]) * over(t));
  // (Clear of a number in the spot, to the side of it or above or below.)
  const aside = (all[1] - all[0] + critNeeds()) / 2;
  const clear = ([x, y]) => Math.abs(lane[0] + x * far) >= aside || lane[1] + y * far <= up || lane[1] + y * far >= down;
  let off = SET_OFF_LEAST;
  while (off < SET_OFF_MOST && !clear(path(off))) off += 0.02;
  return (t) => {
    const at = path(Math.min(1, off * (1 - over(t)) + ((1 - off) * t) / ms));
    return [0, 1].map((i) => lane[i] + (start[i] - lane[i]) * over(t) + at[i] * far);
  };
}

// The whole of a big hit's way, `ms` long: where its course has it, at its full strength till the
// last quarter. `pop` is how it appears on the way.
function bigWay(l, course, ms, pop) {
  const how = bigLeave(l);
  // How it ends: as the short way does, but in the last quarter.
  const last = (t) => ms * (LAST_FROM + (1 - LAST_FROM) * t);
  const steps = how === "shrink" ? LEAVES.shrink : LEAVES[how] ? LEAVES[how].slice(-1) : [[1, 0, 0, 1, 0]];
  const end = { zero: 0, way: [[last(0), pose(0, 0, 1, 1, 1)], ...steps.map(([t, , , size, solid]) => [last(t), pose(0, 0, size, size, solid)])] };
  const popping = { zero: 0, way: [...pop, [pop.length ? pop.at(-1)[0] + 0.01 : 0, pose(0, 0, 1, 1, 1)]] };
  // (Straight on at one speed there's nothing between: only an arc has more to say.)
  const moments = [0, ms, ...pop.map(([t]) => t), ...end.way.map(([t]) => t)];
  if (course(0).some((v, i) => v !== course(ms)[i])) moments.push(40, 80, 130, 190, 260, 350, 480, 700);
  if (how.startsWith("arc")) for (let i = 1; i < ARC_PIECES; i++) moments.push((ms * i) / ARC_PIECES);
  return [...new Set(moments)].sort((a, b) => a - b).filter((t, i, list) => !i || t - list[i - 1] > 1).map((t) => {
    const [x, y] = course(t);
    const [px, py, pw, ph, po] = poseAt(popping, t);
    const [, , size, , solid] = poseAt(end, t);
    return [t, pose(x + px, y + py, size * pw, size * ph, solid * po)];
  });
}

// How much of two numbers is lost with `a` and `b` where they are: figures on figures most of all,
// and what the one has round its own on the other's.
const lost = (a, b) => 2 * shared(a.figures, b.figures) + shared(a.cover, b.figures) + shared(a.figures, b.cover);
// Sends a big hit off, at once, for all of its time (setup.stay_s), to the place where the least of
// it is lost to another that's on its way, to the numbers in the spot and those leaving it, or past
// the frame: over all of the time till it fades, and at the worst moment of it, or two that cross
// would count for little. Of those as good, the first. (Whatever's still in its way passes under
// it: combattext.css, big. `from`: it's up already, and goes from there.)
const BIG_LOOKS = [250, 450, 700];
function setOff(l, now, pop, from = null) {
  const ms = setup.stay_s * 1000;
  const stands = !PATHS[bigLeave(l)];
  const rooms = spotRooms();
  // (One that only fades is soon behind a big hit on its way.)
  const leaving = stands || LEAVES[setup.leave] ? rooms.leaving : [];
  const frame = frameRound();
  const others = spotted.live.filter((o) => o !== l && o.big && o.fades > now).map((o) => [o, boundsOf(o)]);
  const placed = (its, at) => ({ figures: boxAt(its.figures, at), cover: boxAt(its.cover, at) });
  // (Where those are at each moment that's looked at.)
  const looks = [...BIG_LOOKS, ...Array.from({ length: 12 }, (_, i) => 800 + ((ms * 0.8 - 800) * (i + 1)) / 12)]
    .map((t) => [t, others.filter(([o]) => now + t < o.fades + 200).map(([o, its]) => placed(its, poseAt(o, now + t)))]);
  const choose = () => {
    const bounds = boundsOf(l);
    const size = areaOf(bounds.figures);
    const whole = areaOf(bounds.all);
    const { places, ...clear } = placesFor(l, bounds, rooms, frame);
    let best = null;
    for (const place of places) {
      if (best && place.price >= best.cost) continue;
      const course = courseOf(l, bounds, place, clear, from || (stands ? place.lane : [0, 0]), ms);
      let [sum, worst] = [0, 0];
      for (const [t, there] of looks) {
        const at = [...course(t), 1, 1];
        const its = placed(bounds, at);
        const all = boxAt(bounds.all, at);
        // (It's still on its way out of the spot at first.)
        const spot = t < 400 && !stands ? [] : [rooms.newest, ...rooms.older];
        const gone = 1.5 * Math.max(0, ...leaving.map((r) => shared(its.figures, r)));
        const cost = ([...spot, ...there].reduce((n, r) => n + lost(its, r), gone) + 2 * (size - shared(its.figures, frame))) / size + (0.5 * (whole - shared(all, frame))) / whole;
        sum += cost;
        worst = Math.max(worst, cost);
        // (Worse than the best already: no need to look on.)
        if (best && place.price + worst + sum / looks.length > best.cost) break;
      }
      const cost = place.price + worst + sum / looks.length;
      if (!best || cost < best.cost - 0.001) best = { course, cost, lane: place.lane };
    }
    const figures = boxAt(bounds.figures, [...best.lane, 1, 1]);
    return { ...best, cut: stands && areaOf(figures) - shared(figures, frame) > 0.05 * areaOf(figures) };
  };
  let best = choose();
  // (In the pixel style one that's cut off wherever it stands, very large in a low area, is
  // smaller, by up to half.)
  for (let cell = cellAt(l.fit); pixel() && best.cut && cell > 1 && cell > cellAt() / 2; best = choose()) {
    l.fit = (cell -= 1) / cellAt();
    l.wide = wideOf(l);
  }
  sized(l, setShare(l));
  l.slot = null;
  l.line.classList.add("big");
  send(l, bigWay(l, best.course, ms, pop), now);
  l.fades = now + ms * LAST_FROM;
}

// A number that's up turned out big (a big hit was counted into it): it sets off from where it is.
function growBig(l) {
  const now = performance.now();
  const from = poseAt(l, now);
  if (l.leaving || now > l.fades) return;
  setOff(l, now, pixel() ? [] : [[0, pose(0, 0, ...from.slice(2))], [STEP_MS, pose(0, 0, 1, 1, 1)]], from);
  sweepSpot();
}

// How a number appears (setup.pop): the moments before it stands still, as [ms, how it is].
// `k` is how much is made of it: more of a critical hit.
const POPS = {
  punch: (k) => [[0, pose(0, 0, 1 + 0.5 * k, 1 + 0.5 * k, 1)], [90, pose(0, 0, 0.94, 0.94, 1)], [150, pose(0, 0, 1, 1, 1)]],
  rise: (k, row) => [[0, pose(0, 0.8 * k * row, 0.9, 0.9, 0.2)], [90, pose(0, -0.1 * k * row, 1, 1, 1)], [160, pose(0, 0, 1, 1, 1)]],
  drop: (k, row) => [[0, pose(0, -0.9 * k * row, 1, 1, 0.2)], [90, pose(0, 0.08 * row, 1.05, 0.88, 1)], [170, pose(0, 0, 1, 1, 1)]],
  slam: (k) => [[0, pose(0, 0, 1 + 1.1 * k, 1 + 1.1 * k, 0.15)], [100, pose(0, 0, 1.08, 0.86, 1)], [190, pose(0, 0, 1, 1, 1)]],
  slide: (k, row) => [[0, pose(-1.6 * k * row, 0, 1, 1, 0.1)], [100, pose(0.12 * k * row, 0, 1, 1, 1)], [170, pose(0, 0, 1, 1, 1)]],
  flip: (k) => [[0, pose(0, 0, 1, 0.02, 1)], [110, pose(0, 0, 1, 1 + 0.18 * k, 1)], [190, pose(0, 0, 1, 1, 1)]],
  shake: (k, row) => [[0, pose(0, 0, 1.1, 1.1, 1)], ...[-1, 0.9, -0.7, 0.5, -0.25].map((x, i) => [35 * (i + 1), pose(0.16 * k * x * row, 0, 1.06, 1.06, 1)]), [215, pose(0, 0, 1, 1, 1)]],
  fade: () => [[0, pose(0, 0, 1, 1, 0)], [140, pose(0, 0, 1, 1, 1)]],
  none: () => [],
};
const POP_MORE = 1.5;
// In the pixel style a number that starts bigger starts a whole number of times its size (at least
// twice), and one that hardly does, doesn't: the browser draws a layer for the biggest it will be,
// and shown at a part of that which isn't a whole one, its cells were blurred for as long as it was up.
function wholePop(pop) {
  const most = Math.max(1, ...pop.map(([, [, , w, h]]) => Math.max(w, h)));
  if (!pixel() || most === 1) return pop;
  const to = most < 1.3 ? 1 : Math.max(2, Math.round(most));
  const size = (s) => (s > 1 ? 1 + ((s - 1) * (to - 1)) / (most - 1) : s);
  return pop.map(([ms, [x, y, w, h, o]]) => [ms, pose(x, y, size(w), size(h), o)]);
}
// …and a critical hit stands on its star this much longer (ms) before it's tossed or drifts away.
const STAR_HOLD_MS = 250;
// A number's tags are as much bigger as it is while it pops, and so further down: over the DPS
// line, for some. How long they aren't shown for it (ms): until the first moment of its `pop`
// from which they stay clear of its letters (OVER of a row, with their own foot's room).
const OVER = 0.35;
function tagsWait(l, pop) {
  const row = rowPx();
  const foot = heightOf(l) / 2 + TAG_ROW * row;
  const clear = (CRIT_TALLER / 2 + TAG_ROW + OVER) * row;
  const last = pop.findLastIndex(([, [, y, , h]]) => y + foot * h > clear);
  return last < 0 ? 0 : pop[last + 1][0];
}

// Sends a number along `way` ([ms from now, how it is then]…) in one animation in place of
// the one it had, and out of the page's sight at its end.
function send(l, way, now) {
  l.way = way;
  l.zero = now;
  const ms = way.at(-1)[0];
  l.ends = now + ms;
  const across = `calc(${ANCHOR[setup.align]} + `;
  const at = startX([0, boxW]);
  const looks = ([x, y, w, h, o]) => ({ transform: `translate(${across}${whole(at + x).toFixed(2)}px), calc(-50% + ${whole(boxH / 2 + y).toFixed(2)}px)) scale(${w.toFixed(3)}, ${h.toFixed(3)})`, opacity: Number(o.toFixed(3)) });
  const frames = way.map(([t, how]) => ({ offset: t / (ms + HOLD_MS), ...looks(how) }));
  frames.push({ offset: 1, ...looks(way.at(-1)[1]) });
  if (l.going) l.going.cancel();
  l.going = l.line.animate(frames, { duration: ms + HOLD_MS, fill: "both" });
  // (By the clock, not by the first frame that shows it: as for the columns, inTime.)
  l.going.startTime = now;
}

// The next number's turn: the big hits that are waiting set off, and it's the newest.
function nextUp() {
  const { next: l, big } = spotted;
  spotted.next = spotted.pump = null;
  spotted.big = [];
  if (!l && !big.length) return;
  // (The box can have had no size when it was last read: the page starts hidden.)
  if (!boxH) measure();
  const now = performance.now();
  spotAway(now);
  spotted.last = now;
  // (One that sets off from the spot sends the others along as any number does; one that stands
  // beside it is nothing to them.)
  for (const b of big) {
    const pop = appear(b, now);
    setOff(b, now, pop);
    burst(b, now);
    hushTags(b, now, pop);
    // (The one after it keeps clear of it.)
    spotted.live.unshift(b);
  }
  if (l) {
    l.slot = 0;
    l.leaving = false;
  }
  if (l || big.some((b) => PATHS[bigLeave(b)])) moveOn(l, now);
  const going = spotted.live.filter((o) => o.big && !o.leaving);
  for (const o of going.sort((a, b) => b.started - a.started).slice(MOST_BIG)) {
    const from = poseAt(o, now);
    o.leaving = true;
    o.fades = now;
    send(o, [[0, from], [HURRY_MS, [...from.slice(0, 4), 0]]], now);
  }
  if (l) {
    const { fades, then } = spotTimes();
    const pop = appear(l, now);
    const longer = LEAVES[setup.leave] && starry(l) ? STAR_HOLD_MS : 0;
    l.fades = now + fades + longer;
    send(l, [...(pop.length ? pop : [[0, slotPose(0)]]), ...then(slotPose(0)).map(([ms, how]) => [ms + longer, how])], now);
    burst(l, now);
    hushTags(l, now, pop);
  }
  drawDps(now);
  sweepSpot();
}

// How long the spot's numbers are up before they go, and what's then: they all stay as long as
// the newest does, and fade together.
function spotTimes() {
  const stay = (STAY_MS * 100) / setup.speed;
  const fades = stay * FADE_FROM_LIST;
  const then = (how) => [[fades, how], ...(LEAVES[setup.leave] ? goes(how, leavingMs(), fades) : [[stay, [...how.slice(0, 4), 0]]])];
  return { fades, then };
}

// Puts a number in the page, and says how it appears: the moments of it.
function appear(l, now) {
  sized(l, setShare(l));
  box.append(l.line);
  l.started = now;
  l.leaving = false;
  const more = l.crit && !l.miss && setup.crit_pop ? POP_MORE : 1;
  return wholePop((POPS[setup.pop] || POPS.punch)(more, rowPx()));
}
function hushTags(l, now, pop) {
  const tags = showsDps() && l.line.querySelector(".ct-tags");
  const wait = tags ? tagsWait(l, pop) : 0;
  if (!wait) return;
  l.hush = tags.animate([{ opacity: 0 }, { opacity: 0 }], { duration: wait });
  l.hush.startTime = now;
}

// Each number before the newest (`l`; none: a big hit came and went) goes a step along, or, past
// as many as are kept, away.
function moveOn(l, now) {
  const { fades, then } = spotTimes();
  const fading = !LEAVES[setup.leave];
  let slot = 0;
  // (The newest already, for how far off the others keep.)
  const older = [...spotted.live];
  if (l) spotted.live.unshift(l);
  for (const o of older) {
    // A big hit is on its own way, for its own time, and so has no place among these.
    if (o.big) continue;
    // (The streaks are the newest one's.)
    if (o.burst) o.burst.cancel();
    if (o.leaving) continue;
    const from = poseAt(o, now);
    // (Its own size at once, if it was still popping: see wholePop.)
    if (pixel()) from[2] = from[3] = 1;
    o.slot = slot += 1;
    const to = slotPose(o.slot);
    // (One that has begun to fade doesn't come back.)
    const going = now > o.fades;
    o.leaving = o.slot >= setup.spot_hits || going || (pixel() && cutOff(o, to));
    if (!o.leaving) sized(o, SLOT_SIZES[o.slot]);
    if (!o.leaving) send(o, [[0, from], [STEP_MS * 0.4, between(from, to, 0.7)], [STEP_MS, to], ...then(to)], now);
    else if (fading) send(o, [[0, from], [LEAVE_MS, [...to.slice(0, 4), 0]]], now);
    // (Or it's on its way already.)
    else if (!going) send(o, [[0, from], ...goes(from, leavingMs())], now);
    o.fades = now + fades;
  }
}

function spotAway(now) {
  for (const l of spotted.live.filter((o) => o.ends <= now)) gone(spotted, l);
}

// Takes away what has finished, and has the DPS line fade as the last numbers do: at the
// tick after, with no timer while there's nothing up.
function sweepSpot() {
  if (!spotted.live.length) return;
  const now = performance.now();
  const at = spotted.live.map((l) => l.ends);
  if (showsDps() && now < lastFades()) at.push(lastFades());
  const tick = Math.ceil((Date.now() + Math.max(0, Math.min(...at) - now)) / SWEEP_MS) * SWEEP_MS;
  if (spotted.sweeper) {
    if (spotted.sweepAt <= tick) return;
    clearTimeout(spotted.sweeper);
  }
  spotted.sweepAt = tick;
  spotted.sweeper = setTimeout(() => {
    spotted.sweeper = null;
    const then = performance.now();
    spotAway(then);
    drawDps(then);
    sweepSpot();
  }, Math.max(1, tick - Date.now()));
}

// Your DPS under the number, for as long as one's up.
const showsDps = () => setup.dps && oneSpot() && AREA === "dealt";
// When the last of the numbers up begins to fade: the newest, or a big hit on its long way.
const lastFades = () => Math.max(...spotted.live.map((l) => l.fades));
function drawDps(now) {
  const up = showsDps() && spotted.figure != null && now < lastFades();
  if (!spotted.dps) {
    if (!up) return;
    spotted.dps = el("div", "ct-dps");
    spotted.dps.style.top = `calc(50% + ${((CRIT_TALLER / 2 + (setup.tags ? TAG_ROW : 0)) * rowPx()).toFixed(2)}px)`;
    box.append(spotted.dps);
  }
  if (up) setText(spotted.dps, `DPS ${Math.round(spotted.figure).toLocaleString("en-US")}`);
  spotted.dps.classList.toggle("on", up);
}
// The figure, sent with the numbers now and then (combattext.rs → push).
function tellDps(figure) {
  if (figure == null || !showsDps()) return;
  spotted.figure = figure;
  drawDps(performance.now());
}

// ---- the samples

// While arranging: made-up numbers, so the area can be seen as it'll be with its settings.
// They're taken as the app's are (take), so what happens to them is what would in play: a
// busy spell, as in a pull with everything ready, then a few seconds of a slow fight, a
// number now and then, and three hits of one skill landing together, and again. Each is a
// kind (c: a critical hit, h: a hit, d: one that hits twice at once, t: a tick, m: a miss,
// s: the same skill's next hit) and how long after it the next one comes (ms).
const SPELL = [
  ..."chhcthchmhchhtchhc".split("").map((kind) => [kind, SAMPLE_BUSY_MS]),
  ...[["d", 2], ["c", 1], ["h", 1], ["t", 2], ["h", 0], ["s", 0], ["s", 2], ["c", 1], ["m", 1]].map(([kind, n]) => [kind, n * SAMPLE_MS || SAMPLE_BUSY_MS]),
];
// Made-up skills, and about what each does: from too little for most of the least amounts
// that can be set to more than any but the last.
const SAMPLE_SKILLS = [["Spark", 1_500], ["Quick Jab", 4_000], ["Low Sweep", 9_000], ["Twin Cut", 16_000], ["Heavy Strike", 26_000], ["Long Rushing Blow", 40_000], ["Falling Star", 62_000], ["Last Word", 90_000]];
// A plain picture in the place, and of the size, of a skill's own.
const SAMPLE_ICON = "sample";
// What the hits among them are, one after another (a skill's next hit is as the one before
// it): for the tags. And about what the made-up DPS is.
const SAMPLE_TAGS = [["back"], ["front"], ["back", "perfect"], [], ["back", "double"], ["perfect"], [], ["front", "double"], ["back"]];
const SAMPLE_DPS = 1_234_567;
icons.set(SAMPLE_ICON, `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#5b6472"/><path d="M32 14 50 32 32 50 14 32z" fill="#aeb6c2"/></svg>')}`);

// With big hits (setup.big), a sample of one of them beside the rest at these of the spell's
// steps: as it begins, and twice in the slow fight. Each rule in turn, the last of the list first,
// so that one just added is seen at once.
const BIG_STEPS = [0, 19, 23];

let sampler = null;
let step = 0;
let skill = 0;
let hitsShown = 0;
let bigTurn = 0;
let bigShown = 0;

// Has the sample numbers begin (again), at once or in `ms`, or, when it isn't being
// arranged, end.
function preview(ms = 0) {
  clearTimeout(sampler);
  sampler = null;
  step = 0;
  hitsShown = 0;
  bigTurn = 0;
  if (!editing) return;
  if (ms) sampler = setTimeout(samples, ms);
  else samples();
}

// The box has another size. While arranging, the numbers that are up go: their way was the
// old box's, and they'd run past the new one's edge and through the new numbers.
function resized() {
  const [w, h] = [boxW, boxH];
  measure();
  if (!editing || (boxW === w && boxH === h)) return;
  clear();
  preview(RESIZED_MS);
}

function samples() {
  sampler = null;
  // (Hidden, nothing runs; the poll's tick has them begin again.)
  if (document.hidden) return;
  const [kind, ms] = SPELL[step];
  const rules = (setup.big || []).length;
  if (rules && BIG_STEPS.includes(step)) sampleBig((rules - 1 + bigTurn++) % rules);
  step = (step + 1) % SPELL.length;
  sample(kind);
  // (At one of the ticks a rush goes by, so what the two change lands in one frame.)
  sampler = setTimeout(samples, Math.round((Date.now() + ms) / RUSH_TICK_MS) * RUSH_TICK_MS - Date.now());
}

function sample(kind) {
  const heal = AREA === "healed" || AREA === "heals";
  // Ticks are of the lesser skills.
  if (kind !== "s") hitsShown += 1;
  if (kind !== "s") skill = Math.floor(Math.random() * (kind === "t" ? 4 : SAMPLE_SKILLS.length));
  const [name, usual] = SAMPLE_SKILLS[skill];
  // (No heal is a critical hit or misses.)
  const crit = !heal && kind === "c";
  const share = (AREA === "dealt" ? 1 : heal ? 0.3 : 0.4) * (crit ? 2 : kind === "t" ? 0.03 : 1);
  // Who, as the app has it: every heal of yours on another has one; of those you get, not
  // your own; and of what you hit or are hit by, only another player.
  const is = (tag) => !heal && kind !== "t" && kind !== "m" && SAMPLE_TAGS[hitsShown % SAMPLE_TAGS.length].includes(tag);
  if (showsDps()) spotted.figure = SAMPLE_DPS + ((step * 7919) % 9000);
  const who = AREA === "heals" || (AREA === "healed" ? skill % 3 !== 0 : skill % 3 === 0);
  take({
    amount: Math.round(usual * share * (0.7 + 0.6 * Math.random())),
    skill,
    crit,
    tick: kind === "t",
    miss: !heal && kind === "m" ? "evaded" : null,
    // (A skill's hits at once come as one, counted, whether or not quick hits are merged;
    // a heal has none.)
    hits: !heal && kind === "d" ? 2 : 1,
    name,
    who: who ? "Player" : null,
    icon_key: SAMPLE_ICON,
    back: is("back"),
    front: is("front"),
    perfect: is("perfect"),
    double: is("double"),
    // (Of the healing you get, some is life your own hits drained.)
    drain: AREA === "healed" && !who && kind !== "t",
  });
}

// A made-up big hit of the rule at `index` of the list, going its way: among the samples now and
// then, and when the settings page asks for one (the play button beside the rule). All of the
// rule's kinds at once; a little over its amount, and, where it can be, under that of a higher rule
// for the same kinds, by which it would go in play.
function sampleBig(index) {
  const rule = (setup.big || [])[index];
  if (!editing || !oneSpot() || !rule) return;
  const is = (kind) => rule.kinds.includes(kind);
  const least = Math.max(rule.from, setup.minimum);
  const higher = setup.big.filter((r) => r.from > least && r.kinds.join() === rule.kinds.join()).map((r) => r.from - 1);
  bigShown += 1;
  take({
    amount: Math.min(Math.round(least * (1 + 0.15 * Math.random())), ...higher),
    // (A skill of its own each time, or two soon after each other would be counted together.)
    skill: `big ${bigShown}`,
    rule,
    crit: is("crit"),
    perfect: is("perfect"),
    double: is("double"),
    tick: false,
    miss: null,
    hits: 1,
    name: SAMPLE_SKILLS.at(-1)[0],
    who: AREA === "heals" ? "Player" : null,
    icon_key: SAMPLE_ICON,
  });
}

// Arranging the overlay, or done with it: the numbers of the one don't go on into the other.
function arrange(on) {
  if (on === editing) return;
  editing = on;
  clear();
  hint();
  preview();
}

// Events from the app, sent or asked for: each once, by its number.
function taken(events) {
  for (const e of events) {
    if (e.area && e.area !== AREA) continue;
    if (last != null && e.seq <= last) continue;
    last = e.seq;
    if (!editing && !document.hidden) take(e, true);
  }
}

// Asks for what may have been missed (and, the first time, where the numbering stands).
async function ask() {
  if (PREVIEW) return;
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
    if (!editing) tellDps(got.dps);
  } catch {
    // Next time, then.
  } finally {
    asking = false;
  }
}

window.addEventListener("message", (e) => {
  if (e.data && e.data.type === "gc-editing") arrange(!!e.data.on);
  // (The settings page's: ui/combattextsettings.js.)
  if (e.data && e.data.type === "gc-sample-big") sampleBig(e.data.rule);
});
tauri.event.listen("combat-text", (e) => {
  // (Before the first answer there's no numbering to go by: from this one on.)
  if (!e.payload || document.hidden || PREVIEW) return;
  if (last == null) last = e.payload.events.length ? e.payload.events[0].seq - 1 : e.payload.last;
  taken(e.payload.events);
  if (!editing) tellDps(e.payload.dps);
});
tauri.event.listen("combat-text-setup", (e) => {
  if (!e.payload || e.payload.area !== AREA) return;
  change(e.payload);
});
invoke("combat_text_setup", { area: AREA })
  .then(change)
  .catch(() => {});
applySetup();
new ResizeObserver(resized).observe(box);
onTick(POLL_MS, () => {
  if (editing && !sampler) preview();
  return ask();
});
ask();
