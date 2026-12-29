// The pet tracker: the pets you track (map → track; where each is found shows
// there), with their level and souls toward the next one, and how many of their mobs are
// in view now. With “nearest” on, every pet you still need whose mobs are in view, the most
// first. Right-click a tracked pet to stop tracking it; one that reaches max level stops
// by itself.

// Rows are updated in place, so a tooltip being read stays put.
const POLL_MS = 1000;
let state = null;

// Portraits, by pet (asked for once each; asked again at the next update if that failed).
const portraits = new Map();
function portrait(p) {
  if (!portraits.has(p.id)) {
    portraits.set(p.id, null);
    invoke("pet_icon", { pet: p.id })
      .then((url) => {
        if (!url) return portraits.delete(p.id);
        portraits.set(p.id, url);
        draw();
      })
      .catch(() => portraits.delete(p.id));
  }
  const url = portraits.get(p.id);
  if (url) {
    const img = el("img", "pet-icon");
    img.src = url;
    img.alt = "";
    return img;
  }
  return el("span", "pet-icon blank", p.name[0]);
}

// Three pips, one per level reached.
function pips(level) {
  const box = el("span", "pet-pips");
  for (let i = 1; i <= 3; i++) box.append(el("span", "pip" + (level != null && level >= i ? " on" : ""), ""));
  box.title = level == null ? "Level not known yet" : level === 0 ? "Not summoned yet" : `Level ${level}`;
  return box;
}

const needs = (p) => p.level == null || p.need != null;

// Its mobs in view: how many.
function near(p) {
  const box = el("span", "pet-near", `×${p.in_view}`);
  box.title = `${p.in_view} of its mobs in view`;
  return box;
}

// What a row shows (a row is only redrawn when that changes), its portrait having come in too.
const rowKey = (p) => [p.id, p.name, p.level, p.souls, p.need, p.in_view, needs(p), p.tracked, !!portraits.get(p.id)].join("|");

const UNTRACK_HINT = "right-click: stop tracking";

function row(p) {
  const li = el("li", "pet" + (p.in_view ? " here" : "") + (needs(p) ? "" : " done"));
  const top = el("div", "pet-top");
  const name = el("span", "pet-name", p.name);
  name.title = [p.genus, p.tracked && UNTRACK_HINT].filter(Boolean).join("\n");
  // Right-click a tracked pet: stop tracking it.
  if (p.tracked) {
    li.title = UNTRACK_HINT;
    li.addEventListener("contextmenu", async (e) => {
      e.preventDefault();
      await invoke("set_pet_tracked", { id: p.id, on: false }).catch(() => {});
      refresh();
    });
  }
  const progress = el("span", "pet-souls", p.level == null ? "?" : p.need == null ? "max" : `${p.souls}/${p.need}`);
  progress.title = p.level == null ? "Your pets come when you log in or enter a dungeon" : p.need == null ? "Top level" : `Souls toward level ${p.level + 1}`;
  top.append(name, pips(p.level), progress);
  if (p.in_view) top.append(near(p));
  li.append(portrait(p), top);
  return li;
}

function draw() {
  if (!state) return;
  const nearest = state.nearest;
  $("nearest").setAttribute("aria-pressed", String(nearest));
  $("pets-sync").textContent = state.synced ? "" : "· levels after login";
  const tracked = state.pets.filter((p) => p.tracked);
  const shown = nearest
    ? state.pets.filter((p) => needs(p) && p.in_view).sort((a, b) => b.in_view - a.in_view || a.name.localeCompare(b.name))
    : tracked.sort((a, b) => needs(b) - needs(a) || (b.in_view > 0) - (a.in_view > 0) || a.name.localeCompare(b.name));
  const list = $("list");
  const old = new Map([...list.children].map((li) => [li.dataset.key, li]));
  const items = shown.map((p) => {
    const key = rowKey(p);
    const li = old.get(key) || row(p);
    li.dataset.key = key;
    return li;
  });
  // Only re-order when the list changed (moving a row would drop its tooltip).
  if (items.length !== list.children.length || items.some((li, k) => list.children[k] !== li)) list.replaceChildren(...items);
  const empty = $("empty");
  empty.hidden = shown.length > 0;
  empty.textContent = nearest
    ? "none of the mobs in view give souls you still need"
    : !state.character
      ? "log in to a character to track its pets"
      : !tracked.length
        ? "pick pets to track on the launcher's map, or switch on “nearest” for the pets around you"
        : "every pet you track is maxed ✓";
}

async function refresh() {
  try {
    state = await invoke("pet_tracker");
  } catch {
    return;
  }
  draw();
}

$("nearest").addEventListener("click", async () => {
  await invoke("set_pet_tracker_nearest", { on: !(state && state.nearest) }).catch(() => {});
  refresh();
});

onTick(POLL_MS, () => {
  if (!document.hidden) return refresh();
});
refresh();
