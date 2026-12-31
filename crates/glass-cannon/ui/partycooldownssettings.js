// The party cooldowns' settings (widgets.rs → PartyCooldownsLook), beside them while the
// overlay's arranged and in the launcher's Widgets page: how they look and which are in them,
// and on the Skills tab the skills picked for a class, to show just those of its players. Each
// change shows on the widget at once.

let look = null;
let tab = "general";
let timer = null;
// Saves on their way: what the app says meanwhile may be from before them.
let saving = 0;

// A setting with no effect as things are: greyed and still, with why in a few words under its
// name, and in a sentence under the pointer.
function grey(line, why, few = "") {
  line.classList.toggle("off", !!why);
  for (const c of line.querySelectorAll("button, input, select")) c.disabled = !!why;
  const name = line.querySelector(".name");
  let said = name.querySelector(".why");
  if (!said) name.append((said = el("small", "why")));
  setText(said, few);
  said.hidden = !few;
  line.title = why ? `No effect: ${why}` : "";
}

async function set(patch, soon) {
  look = { ...look, ...patch };
  draw();
  clearTimeout(timer);
  const go = async () => {
    timer = null;
    // What comes back is taken only if nothing's changed here since it was sent.
    const sent = look;
    saving++;
    const saved = await invoke("set_party_cooldowns_look", { look: sent }).catch(() => sent);
    saving--;
    if (look === sent && saved) look = saved;
    redraw();
  };
  if (soon) timer = setTimeout(go, 150);
  else await go();
}

const LAYOUT_SAYS = {
  auto: "A list for up to five, rows for more",
  list: "A line for each skill",
  rows: { player: "A line for each player", class: "A line for each skill, with who has it" },
  grid: { player: "A cell for each player", class: "A cell for each skill, with who has it" },
};
const YOU_SAY = { first: "Before the others", name: "Among the others, by name", hidden: "Only the others" };
// What a slider's figure is in words, where it isn't the figure.
const FIGURES = { size: (v) => `${v}%`, columns: (v) => (v ? String(v) : "Fit"), most: (v) => (v ? String(v) : "All") };

function draw() {
  if (!look) return;
  for (const c of document.querySelectorAll(".bs-choice[data-key]")) for (const b of c.children) b.setAttribute("aria-checked", String(look[c.dataset.key] === b.dataset.v));
  for (const t of document.querySelectorAll(".bs-toggle[data-key]")) t.setAttribute("aria-pressed", String(!!look[t.dataset.key]));
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    if (document.activeElement !== r) r.value = String(look[r.dataset.key]);
  }
  for (const v of document.querySelectorAll(".bs-value[data-for]")) setText(v, FIGURES[v.dataset.for](look[v.dataset.for]));
  const says = LAYOUT_SAYS[look.layout] || "";
  setText($("pc-layout"), typeof says === "string" ? says : says[look.group] || "");
  setText($("pc-names"), look.group === "class" ? "Off: the skills by their icons alone" : "Off: the players by their class's icon alone");
  setText($("pc-you"), YOU_SAY[look.you] || "");
  // (Picked skills show however many they are, and the personal ones alone go with the first.)
  const some = Object.keys(look.tracked || {}).length > 0;
  setText($("pc-party"), `Those that affect the whole party${some ? "; of picked ones, all but the personal" : ""}`);
  $("pc-most").hidden = !some;
  const line = (key) => document.querySelector(`[data-line="${key}"]`);
  const written = look.group === "class" ? ["by class, the time is beside each name", "By player only"] : look.layout === "list" ? ["a list has the time at the end of each line", "In rows or a grid only"] : [""];
  grey(line("times"), ...written);
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  if (tab === "skills") drawSkills();
}
// What's drawn by itself (an icon come, a look set elsewhere): not while something's being
// pressed or dragged, or the press would be lost with it.
const redraw = () => GCKit.redraw(draw);
// A class's icons come one after another: drawn some at a time, not once for each.
let owing = false;
function iconCame() {
  if (owing) return;
  owing = true;
  setTimeout(() => {
    owing = false;
    redraw();
  }, 30);
}

// ---------------------------------------------------------------- the skills tab

const CLASSES = { 11: "Gladiator", 12: "Templar", 13: "Assassin", 14: "Ranger", 15: "Sorcerer", 16: "Elementalist", 17: "Cleric", 18: "Chanter", 19: "Brawler" };
// The most skills for one class (widgets.rs says the same).
const MOST = 12;

// Your class (null: not known), the one being set up, and each class's skills, asked for once:
// a list, null while on its way, or in words why there's none.
let yours = null;
let picking = null;
const skillsOf = new Map();
const classIcons = new Map();
let query = "";

const picked = () => (look.tracked || {})[picking] || [];
// The party's before the player's own, each in the order they're in: as the widget has them
// (and widgets.rs saves them).
function inOrder(ids) {
  const got = skillsOf.get(Number(picking));
  const own = new Set((Array.isArray(got) ? got : []).filter((c) => c.personal).map((c) => c.id));
  return [...ids.filter((id) => !own.has(id)), ...ids.filter((id) => own.has(id))];
}
// A class with none picked has no list at all: it's on automatic.
function pickAll(next) {
  const ids = inOrder(next);
  // (A personal one dragged in among the party's, say: it's back where it was.)
  if (String(ids) === String(picked())) return;
  const tracked = { ...look.tracked };
  if (ids.length) tracked[picking] = ids;
  else delete tracked[picking];
  return set({ tracked });
}

function askSkills(code) {
  if (Array.isArray(skillsOf.get(code)) || skillsOf.get(code) === null) return;
  skillsOf.set(code, null);
  invoke("class_skills", { class: code })
    .then((list) => skillsOf.set(code, list || []))
    .catch((e) => skillsOf.set(code, `Its skills couldn't be read: ${e}`))
    .then(redraw);
}
function askIcons() {
  for (const code of Object.keys(CLASSES)) {
    if (classIcons.has(code)) continue;
    classIcons.set(code, null);
    invoke("class_icon", { code: Number(code) })
      .then((url) => {
        classIcons.set(code, url);
        if (!url) return;
        lastSeen.delete("picks");
        iconCame();
      })
      .catch(() => {});
  }
}
// The class to begin with: yours, else the first with skills picked, else the first of all.
// Asked again each time the tab's opened: another character may be another class.
async function openSkills() {
  askIcons();
  const bar = await invoke("action_bar_setup", { bar: 1 }).catch(() => null);
  const now = bar && CLASSES[bar.class] ? String(bar.class) : null;
  if (picking === null || (now && now !== yours)) picking = now || Object.keys((look && look.tracked) || {})[0] || "11";
  yours = now;
  askSkills(Number(picking));
  redraw();
}

// A list drawn anew, the keyboard's place in it kept.
const fill = (id, kids) => GCKit.keep($(id), () => $(id).replaceChildren(...kids));

function classChip(code) {
  const n = ((look.tracked || {})[code] || []).length;
  const b = el("button", "gk-chip");
  b.type = "button";
  b.dataset.key = code;
  b.setAttribute("aria-pressed", String(code === picking));
  const url = classIcons.get(code);
  if (url) b.append(iconImage(`class-${code}`, url));
  b.append(el("span", "", CLASSES[code]));
  if (n) b.append(el("span", "pc-count", String(n)));
  b.title = `${CLASSES[code]}${code === yours ? ", your class" : ""}: ${n ? `${n} picked` : "automatic"}`;
  b.addEventListener("click", () => {
    if (picking !== code) $("pc-search").value = query = "";
    picking = code;
    askSkills(Number(code));
    draw();
  });
  return b;
}

// How long a skill takes to come back, as the game data has it (a specialty can make it less).
const cooldownOf = (c) => (c.cooldown_s > 0 ? (c.cooldown_s >= 60 && c.cooldown_s % 60 === 0 ? `${c.cooldown_s / 60} min` : `${Math.round(c.cooldown_s)} s`) : "");

// A skill to tick: its icon, its name, how long it takes.
function tile(c, ids) {
  const on = ids.includes(c.id);
  const full = !on && ids.length >= MOST;
  const b = el("button", "pc-tile");
  b.type = "button";
  b.dataset.key = String(c.id);
  b.setAttribute("aria-pressed", String(on));
  b.disabled = full;
  const text = el("span", "pc-text");
  const name = c.name || `#${c.id}`;
  // (With none picked, those the automatic choice takes say so. A personal one is the player's
  // own as it is; what a specialty adds is another party member.)
  const more = [cooldownOf(c), c.stigma ? "stigma" : "", c.by_specialty ? (c.personal ? "party by specialty" : "by specialty") : "", c.auto && !ids.length ? "auto" : ""].filter(Boolean).join(", ");
  text.append(el("span", "pc-tile-name", name));
  if (more) text.append(el("small", "", more));
  b.append(iconFor(c.icon_key, c.name || "?", iconCame), text, el("span", "gk-check"));
  b.title = `${name}${more ? ` · ${more}` : ""} · ${on ? "click to take it off" : full ? `${MOST} are picked: take one off first` : "click to add"}${!c.by_specialty ? "" : c.personal ? "\nWith one of its specialties it reaches another party member too" : "\nIt reaches the party only with one of its specialties"}`;
  b.addEventListener("click", () => pickAll(on ? ids.filter((id) => id !== c.id) : [...ids, c.id]));
  return b;
}

// With what had the focus gone, the keys go on from the class.
function focusClass() {
  const chip = $("pc-classes").querySelector('[aria-pressed="true"]');
  if (chip) chip.focus();
}

function drawSkills() {
  if (picking === null) return;
  const got = skillsOf.get(Number(picking));
  const ids = picked();
  if (unchanged("picks", [picking, yours, query, look.tracked, look.party_only, got])) return;
  const all = Array.isArray(got) ? got : [];
  // (Few classes have as many as can be picked.)
  const most = all.length ? Math.min(MOST, all.length) : MOST;
  const name = CLASSES[picking];
  // Yours first, the rest as the game has them.
  const codes = Object.keys(CLASSES);
  fill("pc-classes", (yours ? [yours, ...codes.filter((c) => c !== yours)] : codes).map(classChip));

  setText($("pc-on-head"), `Shown for a ${name}`.replace(/ a ([AE])/, " an $1"));
  setText($("pc-state"), ids.length ? `${ids.length} of ${most} picked` : "Automatic");
  const wasIn = $("pc-on").contains(document.activeElement);
  fill("pc-on", SkillPicks.list(ids, new Map(all.map((c) => [c.id, c])), { change: pickAll, redraw: iconCame, keys: true, empty: "Cooldowns of a minute or more, and party buffs of 30 seconds or more." }));
  // (The last one's gone from under the keys, with no other to go to.)
  if (wasIn && !ids.length) focusClass();
  setText($("pc-hint"), !ids.length ? `Click skills below to show just those instead${all.length > MOST ? `, up to ${MOST}` : ""}.` : ids.length >= MOST ? `${MOST} is the most for one class: take one off to add another.` : "Drag or use the arrow keys to move, click to take off.");
  $("pc-hint").classList.toggle("warn", ids.length >= MOST);
  $("pc-auto").hidden = !ids.length;

  const words = query.trim().toLowerCase();
  const found = all.filter((c) => !words || (c.name || `#${c.id}`).toLowerCase().includes(words));
  // A class with nothing for the party says so, or its list would look cut short.
  const none = all.length > 0 && !words && all.every((c) => c.personal);
  for (const [part, personal] of [["for-party", false], ["personal", true]]) {
    const some = found.filter((c) => !!c.personal === personal);
    fill(`pc-${part}`, some.map((c) => tile(c, ids)));
    $(`pc-${part}-part`).hidden = !some.length && (personal || !none);
  }
  $("pc-no-party").hidden = !none;
  setText($("pc-no-party"), none ? `None of a ${name}'s skills is known to reach the party.`.replace(/ a ([AE])/, " an $1") : "");
  setText($("pc-personal-says"), look.party_only ? "Hidden now: Only party skills is on" : "The player's own blocks and immunities");
  $("pc-search").disabled = !all.length;
  setText($("pc-none"), typeof got === "string" ? got : !got ? "Reading its skills" : !all.length ? "No skills known for this class." : `No skill of a ${name}'s has that in its name.`.replace(/ a ([AE])/, " an $1"));
  $("pc-none").hidden = !!found.length;
}

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    if (tab === b.dataset.tab) return;
    tab = b.dataset.tab;
    draw();
    if (tab === "skills") openSkills();
  });
}
$("pc-search").addEventListener("input", () => {
  query = $("pc-search").value;
  draw();
});
$("pc-auto").addEventListener("click", () => {
  if (!look) return;
  pickAll([]);
  // (The button's gone with the list.)
  focusClass();
});

// ---------------------------------------------------------------- the rest

for (const c of document.querySelectorAll(".bs-choice[data-key]")) {
  for (const b of c.children) b.addEventListener("click", () => look && set({ [c.dataset.key]: b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-key]")) {
  t.addEventListener("click", () => look && set({ [t.dataset.key]: !look[t.dataset.key] }));
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => look && set({ [r.dataset.key]: Number(r.value) }, true));
}
invoke("party_cooldowns_look")
  .then((l) => {
    look = l;
    draw();
  })
  .catch(() => {});
tauri.event.listen("party-cooldowns-look", (e) => {
  if (!e.payload || timer || saving) return;
  look = e.payload;
  redraw();
});
