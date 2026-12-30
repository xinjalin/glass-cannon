// The attack direction: a word that says where your last hit landed from, behind, the front
// or the side of your target. Which hits count is the app's to say (attackdirection.rs, the
// meter's direction.rs): only your own direct hits on your target carry it. The newest wins
// at once. The word stays a moment after it (the settings' "stays for") and goes; it goes at
// once when your target is another or dies, and when a hit comes from a direction that's
// turned off (the last word would no longer be true).
//
// The app sends each change as it reads the hit; asked now and then too, in case one didn't
// arrive. Between hits there's one timer, for the word to go, and with no word none.

const POLL_MS = 1000;
// While the overlay's arranged: each word this long, one after another.
const SAMPLE_MS = 1200;
const DIRECTIONS = ["back", "front", "side"];

const box = $("ad");
const word = $("word");
document.documentElement.style.setProperty("--bleed", `${Math.max(0, Number(new URLSearchParams(location.search).get("bleed")) || 0)}px`);

// The settings (none until the app has given them: nothing shows before).
let setup = null;
// The last answer's number, and the hit it told of: where from, on a boss or not, and when
// it landed on this page's clock.
let last = null;
let hit = null;
// For the word to go.
let going = 0;
// The overlay's being arranged; the sample's next word, and which it's at.
let editing = false;
let sampling = 0;
let at = 0;

// A long or large word is made as small as it takes to stay in the box.
function fit() {
  const room = box.clientWidth;
  const wide = word.offsetWidth;
  word.style.transform = wide > room && room > 0 ? `scale(${(room / wide).toFixed(3)})` : "";
}

// Writes a word in its colour ("" for none), only when it's another than what's there: with
// seven hits a second, most say what the last one did.
function write(text, tone) {
  const size = setup ? setup.size / 100 : 1;
  if (unchanged("word", [text, tone, size])) return;
  word.textContent = text;
  word.dataset.tone = tone;
  word.style.setProperty("--ad-size", String(size));
  if (text) fit();
}
const say = (from) => write(setup[`${from}_word`], setup[`${from}_tone`]);

// What shows now: the last hit's word for as long as it stays.
function draw() {
  if (editing) return;
  clearTimeout(going);
  going = 0;
  if (hit && setup) {
    const left = setup.stays * 1000 - (performance.now() - hit.at);
    if (left > 0 && setup[hit.from] && (hit.boss || !setup.bosses)) {
      say(hit.from);
      going = setTimeout(draw, left);
      return;
    }
    if (left <= 0) hit = null;
  }
  write("", "plain");
}

// An answer of the app's, sent or asked for. `asked`: the last number there was as it was
// asked for. (An answer can't be older than that, so a lower number then means the meter
// has begun again.)
function take(a, asked = null) {
  if (!a) return;
  const again = asked != null && a.seq < asked;
  if (last != null && a.seq <= last && !again) return;
  last = a.seq;
  hit = a.from ? { from: a.from, boss: a.boss, at: performance.now() - a.age_ms } : null;
  draw();
}

async function ask() {
  if (document.hidden) return;
  const asked = last;
  try {
    take(await invoke("attack_direction"), asked);
  } catch {
    // Next time, then.
  }
}

// ---- while the overlay's arranged: the words that show, in turn, as they're set

function sample() {
  clearTimeout(sampling);
  sampling = 0;
  if (!editing || !setup) return;
  const on = DIRECTIONS.filter((d) => setup[d]);
  if (!on.length) {
    write("all off", "plain");
    return;
  }
  while (!setup[DIRECTIONS[at]]) at = (at + 1) % DIRECTIONS.length;
  say(DIRECTIONS[at]);
  if (on.length === 1) return;
  sampling = setTimeout(() => {
    at = (at + 1) % DIRECTIONS.length;
    sample();
  }, SAMPLE_MS);
}

function arrange(on) {
  if (on === editing) return;
  editing = on;
  clearTimeout(going);
  going = 0;
  at = 0;
  sample();
  draw();
}

function change(next) {
  if (!next) return;
  const was = setup;
  setup = next;
  // The sample goes to the word just changed.
  const changed = DIRECTIONS.findIndex((d) => was && next[d] && ["", "_word", "_tone"].some((k) => next[d + k] !== was[d + k]));
  if (changed >= 0) at = changed;
  sample();
  draw();
  // Another choice of what counts may have another answer to the same hits.
  if (was && was.bosses !== next.bosses) {
    last = null;
    ask();
  }
}

window.addEventListener("message", (e) => {
  if (e.data && e.data.type === "gc-editing") arrange(!!e.data.on);
});
tauri.event.listen("attack-direction", (e) => {
  // (Hidden, nothing's watched: the next question has where things stand.)
  if (!document.hidden) take(e.payload);
});
tauri.event.listen("attack-direction-setup", (e) => change(e.payload));
invoke("attack_direction_setup")
  .then(change)
  .catch(() => {});
new ResizeObserver(fit).observe(box);
// (The overlay's own font comes a moment after the first word in it, and is another width.)
if (document.fonts) document.fonts.addEventListener("loadingdone", fit);
onTick(POLL_MS, ask);
ask();
