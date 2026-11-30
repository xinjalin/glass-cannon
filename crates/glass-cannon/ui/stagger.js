// The stagger bar: a boss's stagger gauge by itself, so you needn't watch the boss's own
// bars to know how close a stagger is. It shows your target's gauge, else the gauge of
// the boss you're fighting (it stays while you target a party member or an add), and
// nothing between fights.
//
// The bar empties as the boss is hit. In its last fifth it turns red; broken, it fills
// in the accent and says "staggered!". A stagger check's gauge that can't be broken yet
// (the game says when) is grey.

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

async function refresh() {
  let s = null;
  try {
    s = await invoke("stagger");
  } catch {
    return;
  }
  // While the overlay's arranged, a sample to place and size when there's no boss.
  if (!s && editing) s = { name: "stagger bar", left: 62, size: 100, staggered: false, breakable: true };
  if (unchanged("stagger", s)) return;
  $("line").hidden = $("bar").hidden = !s;
  const panel = $("panel");
  if (!s) {
    panel.classList.remove("idle", "close", "broken");
    return;
  }
  const share = s.size ? Math.max(0, Math.min(1, s.left / s.size)) : 0;
  const idle = !s.staggered && s.breakable === false;
  panel.classList.toggle("broken", s.staggered);
  panel.classList.toggle("idle", idle);
  panel.classList.toggle("close", !s.staggered && !idle && share <= CLOSE);
  $("fill").style.width = `${s.staggered ? 100 : share * 100}%`;
  $("name").textContent = s.name;
  $("text").textContent = s.staggered ? "staggered!" : `${Math.round(share * 100)}%`;
  $("text").title = `Stagger gauge: ${fmt(s.left)} / ${fmt(s.size)}`;
}

onTick(POLL_MS, () => {
  if (!document.hidden) refresh();
});
refresh();
