// Party frames: a tile per member, filled by their HP in their class's colour (once
// they've fought, the meter knows their class), with a thin MP strip and their shield. HP
// and MP come from the party's own updates, and from what the game sends as it changes
// for anyone in view; both only come when they change. As set up beside it on the
// overlay (widgets.rs → PartyLook): a grid or a list, how many to a row, their size; one
// colour for every tile in place of the classes' (the HP bars', or the accent); the HP
// as a share, a value or nothing; names; the buffs you put on each and their debuffs;
// HP warning colours and a damage trail; the one your target's attacking outlined; a dead
// member greyed with a skull; who has a debuff a cleanse is known to take off outlined (the
// debuff ringed), a flash when a cleanse takes something off, and the damage each took
// in the last 3 s. In roster order, the lowest HP first, by class, or who needs a cleanse
// first.

const POLL_MS = 250;
// HP warning colours, and the tile's class with them: yellow from half, red from a fifth, or the
// Warning and Danger colours the player picked (theme.js).
const HP_WARN = [
  [0.2, "var(--bad-own, #e5383b)", "low"],
  [0.5, "var(--warn-own, #f5c542)", "half"],
];
// The damage trail: HP lost stays this long before shrinking away.
const TRAIL_HOLD_MS = 600;
// A cleanse's flash on a tile (panel.css's fr-cleansed), and the cleanse mark's pulse.
const FLASH_MS = 600;
const PULSE_MS = 1800;

let look = { layout: "grid", columns: 0, size: 100, fill: "class", hp_text: "percent", names: true, effects: "both", sort: "roster", hp_warn: false, trail: false, target_mark: true, cleanse_mark: "off", cleanse_flash: false, incoming: false };

const pct = (v, max) => (v != null && max ? Math.max(0, Math.min(1, v / max)) : null);

// Each member's trail: the share it's at, and when it was last let down.
const trails = new Map();
function trailOf(name, hp) {
  const now = performance.now();
  let t = trails.get(name);
  if (!t || hp == null || hp >= t.at) {
    t = { at: hp ?? 1, hold: 0 };
    trails.set(name, t);
  } else if (!t.hold) {
    t.hold = now + TRAIL_HOLD_MS;
  } else if (now >= t.hold) {
    t.at = hp;
    t.hold = 0;
  }
  return t.at;
}

// Each member's latest cleanse: when the app said it was (the same for as long as it's
// told), and when this page first saw it. A tile is built again whenever anything on it
// changes, so its flash goes on from where it was rather than starting over.
const flashes = new Map();
function flashAge(f) {
  if (!f.cleansed) return null;
  let seen = flashes.get(f.name);
  if (!seen || seen.at !== f.cleansed) {
    seen = { at: f.cleansed, from: performance.now() };
    flashes.set(f.name, seen);
  }
  const age = performance.now() - seen.from;
  return age < FLASH_MS ? age : null;
}

// Trails and cleanses of members who aren't there to show them any more (who left, or whose
// tile has no trail: dead, their HP not known, the trail turned off) are dropped. Only a
// drawn tile lets its trail down, so one left waiting had every tile built again four times
// a second for as long as the overlay ran.
function forgetGone(frames) {
  const here = new Map(frames.map((f) => [f.name, f]));
  for (const name of flashes.keys()) if (!here.has(name)) flashes.delete(name);
  for (const name of trails.keys()) {
    const f = here.get(name);
    if (!f || !look.trail || !f.hp || !f.hp_max) trails.delete(name);
  }
}

function effectIcon(x) {
  const label = x.name || `#${x.effect}`;
  const box = el("span", `fr-effect${x.debuff ? " debuff" : ""}${x.cleansable ? " cleansable" : ""}`);
  box.append(iconFor(x.icon_key, label, () => {}));
  if (x.remaining_ms != null && x.remaining_ms < 10_000) box.append(el("span", "fr-effect-time", String(Math.ceil(x.remaining_ms / 1000))));
  if (x.stacks > 1) box.append(el("span", "fr-effect-stacks", String(x.stacks)));
  box.title = `${label}${x.cleansable ? " (a cleanse takes it off)" : x.debuff ? " (debuff)" : ""}${x.remaining_ms != null ? ` · ${Math.ceil(x.remaining_ms / 1000)} s left` : ""}`;
  return box;
}

function tile(f) {
  const hp = pct(f.hp, f.hp_max);
  const mp = pct(f.mp, f.mp_max);
  const dead = f.hp === 0;
  const unknown = f.hp == null;
  const needs = look.cleanse_mark !== "off" && f.cleanse_need && !dead;
  const li = el(
    "li",
    ["frame", f.class_code ? `c${f.class_code}` : "", f.is_self ? "self" : "", dead ? "dead" : "", unknown ? "unknown" : "", f.targeted && look.target_mark ? "targeted" : "", needs ? "needs-cleanse" : ""].filter(Boolean).join(" "),
  );
  // Every tile's pulse in step, whenever it was built.
  if (needs) li.style.setProperty("--pulse-at", `${-(performance.now() % PULSE_MS)}ms`);
  // The trail under the fill: HP just lost, held a moment, then let go.
  if (look.trail && !dead && hp != null) {
    const trail = el("span", "fr-trail");
    trail.style.width = `${trailOf(f.name, hp) * 100}%`;
    li.append(trail);
  }
  const fill = el("span", "fr-hp");
  fill.style.width = `${(dead ? 0 : (hp ?? 1)) * 100}%`;
  const warn = look.hp_warn && hp != null && !dead ? HP_WARN.find(([at]) => hp <= at) : null;
  if (warn) {
    fill.style.background = `color-mix(in srgb, ${warn[1]} 70%, transparent)`;
    li.classList.add(warn[2]);
  }
  li.append(fill);
  const span = dead ? null : shieldSpan(f.hp, f.hp_max, f.shield);
  if (span) {
    const sh = el("span", "fr-shield");
    sh.style.left = `${span[0] * 100}%`;
    sh.style.width = `${span[1] * 100}%`;
    li.append(sh);
  }
  if (look.names) {
    const name = el("span", "fr-name", f.name);
    if (f.leader) name.prepend(sign("star"));
    li.append(name);
  }
  const value = dead ? "dead" : hp == null || look.hp_text === "none" ? "" : look.hp_text === "value" ? fmt(f.hp) : `${Math.round(hp * 100)}%`;
  const val = el("span", "fr-value", value);
  if (dead) val.prepend(sign("skull"));
  li.append(val);
  const mpBar = el("span", "fr-mp");
  mpBar.style.width = `${(mp ?? 0) * 100}%`;
  li.append(mpBar);
  if (f.effects && f.effects.length && !dead) {
    li.classList.add("has-effects");
    const row = el("span", "fr-effects");
    row.append(...f.effects.map(effectIcon));
    li.append(row);
  }
  if (f.targeted && look.target_mark) li.append(sign("aim", "fr-target"));
  const incoming = look.incoming && f.incoming && !dead ? f.incoming : null;
  if (incoming) {
    li.classList.add("has-incoming");
    li.append(el("span", "fr-incoming", `−${fmt(incoming)}`));
  }
  const flash = look.cleanse_flash ? flashAge(f) : null;
  if (flash != null) {
    const fl = el("span", "fr-cleansed");
    fl.style.setProperty("--flash-at", `${-flash}ms`);
    li.append(fl);
  }
  li.title = [
    f.name + (f.is_self ? " (you)" : ""),
    f.hp != null ? `HP ${fmt(f.hp)} / ${fmt(f.hp_max || f.hp)}` : "HP not sent yet",
    f.shield ? `shield ${fmt(f.shield)}` : "",
    f.mp != null ? `MP ${fmt(f.mp)} / ${fmt(f.mp_max || f.mp)}` : "",
    f.targeted ? "your target is attacking them" : "",
    needs ? "has a debuff a cleanse takes off" : "",
    incoming ? `took ${fmt(incoming)} in the last 3 s` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return li;
}

function sorted(frames) {
  if (look.sort === "hp") {
    const share = (f) => (f.hp === 0 ? 2 : (pct(f.hp, f.hp_max) ?? 3));
    return [...frames].sort((a, b) => share(a) - share(b));
  }
  if (look.sort === "class") return [...frames].sort((a, b) => (a.class_code || 99) - (b.class_code || 99));
  if (look.sort === "need") {
    // Who needs a cleanse first, then the lowest HP; the dead last.
    const share = (f) => pct(f.hp, f.hp_max) ?? 3;
    const rank = (f) => (f.hp === 0 ? 2 : look.cleanse_mark !== "off" && f.cleanse_need ? 0 : 1);
    return [...frames].sort((a, b) => rank(a) - rank(b) || share(a) - share(b));
  }
  return frames;
}

function applyLook() {
  const list = $("frames");
  list.dataset.layout = look.layout;
  list.dataset.fill = look.fill || "class";
  list.style.setProperty("--cols", look.columns ? `repeat(${look.columns}, minmax(0, 1fr))` : "repeat(auto-fill, minmax(7.5em, 1fr))");
  $("panel").style.fontSize = `${look.size / 100}em`;
}

async function refresh() {
  let frames = [];
  try {
    frames = await invoke("party_frames");
  } catch {
    return;
  }
  forgetGone(frames);
  // Nothing new, and no trail waiting to come down: the frames stay as they are.
  const trailing = [...trails.values()].some((t) => t.hold);
  if (unchanged("frames", [frames, look]) && !trailing) return;
  applyLook();
  $("frames").replaceChildren(...sorted(frames).map(tile));
  $("empty").hidden = frames.length > 0;
}

invoke("party_look")
  .then((l) => {
    if (l) look = l;
    refresh();
  })
  .catch(() => {});
tauri.event.listen("party-look", (e) => {
  if (e.payload) look = e.payload;
  refresh();
});
onTick(POLL_MS, () => {
  if (!document.hidden) return refresh();
});
refresh();
