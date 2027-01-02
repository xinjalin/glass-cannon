// The stagger bar: a boss's stagger gauge by itself, so you needn't watch the boss's own
// bars to know how close a stagger is. It shows your target's gauge, else the gauge of
// the boss you're fighting (it stays while you target a party member or an add), and
// nothing between fights.
//
// The bar empties as the boss is hit. In its last fifth it turns red. Broken, it turns to
// the accent and counts the stagger down: full when it breaks, empty when the boss is up
// again (as long as the game says this stagger lasts: 5 s for most bosses, 10 s for some).
// Locked (nothing takes from it for now: the game says when, not for how long) it's striped and
// says so. A stagger check's gauge that can't be broken yet is grey.

const POLL_MS = 100;
// How much of the gauge is "nearly broken".
const CLOSE = 0.2;

// The overlay says when it's being arranged.
let editing = false;
window.addEventListener("message", (e) => {
  if (e.data && e.data.type === "gc-editing") {
    editing = !!e.data.on;
    refresh();
  }
});

// How full the bar is: the fill is as wide as the bar, slid out of it to the left by what's
// gone. (Slid, not squeezed: its rounded end and its stripes stay as they are.)
const slide = (share) => ($("fill").style.transform = `translateX(${(share - 1) * 100}%)`);

async function refresh() {
  let s = null;
  try {
    s = await invoke("stagger");
  } catch {
    return;
  }
  // While the overlay's arranged, a sample to place and size when there's no boss.
  if (!s && editing) s = { name: "stagger bar", left: 62, size: 100, staggered: false, breakable: true, locked: false };
  if (unchanged("stagger", s)) return;
  $("line").hidden = $("bar").hidden = !s;
  const panel = $("panel");
  if (!s) {
    panel.classList.remove("idle", "close", "broken", "locked");
    return;
  }
  const share = s.size ? Math.max(0, Math.min(1, s.left / s.size)) : 0;
  const idle = !s.staggered && s.breakable === false;
  const locked = !s.staggered && !idle && !!s.locked;
  panel.classList.toggle("broken", s.staggered);
  panel.classList.toggle("idle", idle);
  panel.classList.toggle("locked", locked);
  panel.classList.toggle("close", !s.staggered && !idle && !locked && share <= CLOSE);
  $("name").textContent = s.name;
  if (s.staggered) {
    // What's left of the stagger, running out.
    const left = s.stagger_left_ms ?? 0;
    slide(s.stagger_ms ? Math.max(0, Math.min(1, left / s.stagger_ms)) : 1);
    $("text").textContent = left > 0 ? `staggered ${(left / 1000).toFixed(1)}` : "staggered!";
    $("text").title = "Staggered: about how long is left of it" + (s.stagger_ms ? ` (this one lasts about ${Math.round(s.stagger_ms / 1000)} seconds)` : "");
    return;
  }
  slide(share);
  const pct = `${Math.round(share * 100)}%`;
  $("text").textContent = locked ? `locked · ${pct}` : pct;
  $("text").title = `Stagger gauge: ${fmt(s.left)} / ${fmt(s.size)}` + (locked ? " · locked: nothing takes from it for now" : "");
}

onTick(POLL_MS, () => {
  if (!document.hidden) return refresh();
});
refresh();
