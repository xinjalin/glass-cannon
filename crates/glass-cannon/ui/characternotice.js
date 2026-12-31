// The character notice (characternotice.rs → character_notice): says what to do while the app
// is reading the game but doesn't know which character is yours. It learns that as you log in
// and with every map load, so started after you're in the game it can't tell which player is
// you until one of those, and all that's about you has nothing to show.
//
// When it's so is the app's to say (it waits out a login or a map's load); this page only
// asks, once a second while it can be seen, and shows its one box or nothing. While the
// overlay's being arranged the box is there as a sample, to place and size.

const POLL_MS = 1000;

// The app's last answer, and whether the overlay's being arranged.
let show = false;
let editing = false;
// What the overlay was last told.
let toldEmpty = null;

window.addEventListener("message", (e) => {
  if (e.data && e.data.type === "gc-editing") {
    editing = !!e.data.on;
    draw();
  }
});

function draw() {
  const panel = $("panel");
  const empty = !show && !editing;
  if (panel.hidden !== empty) panel.hidden = empty;
  panel.classList.toggle("sample", editing && !show);
  // The overlay has no frosted plate behind it while it's empty (hud.js: a quiet widget).
  if (empty === toldEmpty) return;
  toldEmpty = empty;
  window.parent.postMessage({ type: "gc-empty", widget: "character-notice", empty }, "*");
}

async function poll() {
  if (document.hidden) return;
  try {
    show = !!(await invoke("character_notice")).show;
  } catch {
    // Next time, then.
    return;
  }
  draw();
}

// On the clock's ticks, with the other widgets (theme.js).
onTick(POLL_MS, poll);
draw();
poll();
