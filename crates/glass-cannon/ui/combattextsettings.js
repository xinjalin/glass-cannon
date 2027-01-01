// One combat text area's settings (combattext.rs → combat_text_setup; which area:
// combattextid.js), beside it while the overlay's arranged and in the launcher's Widgets
// page. Each change is saved and shows on the area at once (while it's arranged it runs
// sample numbers, and begins them again), and in the launcher on the stage at the top.

let view = null;
let tab = "motion";
// The stage and the area's page on it: only in the launcher (below).
const stage = $("cs-stage");
const preview = $("cs-preview");
// The built-in sounds, your sound files and whether anything sounds (settings → sound).
let sounds = { on: true, volume: 100, built_in: [], files: [] };

// What the area shows, over what's left out of it.
const WHAT = {
  dealt: "The damage you and your summons deal.",
  taken: "The damage you take.",
  healed: "The healing you get, your own and other players'. A heal counts what it restored: at full HP it shows nothing.",
  heals: "The healing you give other players. A heal counts what it restored: healing someone at full HP shows nothing.",
};
// Whose name goes beside its number. (Only a player's: a mob has none.)
const WHO = { dealt: "Who you hit", taken: "Who hit you", healed: "Who healed you", heals: "Who you healed" };
// The colours to pick from, beside the area's own and one of your choosing.
const NAMED = { White: "#f4f4f4", Gold: "#ffd76a", Amber: "#f1c073", Red: "#ff7a70", Rose: "#f2a8a4", Green: "#8fe9ad", Blue: "#8cc4ff", Lavender: "#c8b4f7" };

// What the path comes to, by the way they move.
const WAY = {
  travel: $("cs-way").textContent,
  spot: "The newest number stands in the middle of the widget. When several land at almost the same moment, a crit goes first, then the biggest; the others are left out, so in a busy fight not every hit is seen.",
};
const NOT_SPOT = ["the numbers stay in one spot", "Not with one spot"];

const press = (b, on) => b.setAttribute("aria-pressed", String(!!on));
// One of a choice.
const pick = (b, on) => b.setAttribute("aria-checked", String(!!on));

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

// The most a big hit's amount can be, and the most rules there can be for them (combattext.rs
// has the same).
const STAY_MOST = 100_000_000;
const BIG_MOST = 8;
// An amount as it's typed: 25000, 25,000, 25k, 1.2m (or 1,2m); nothing: 0. None: null.
function amountOf(text) {
  const typed = text.toLowerCase().replace(/\s/g, "");
  if (!typed) return 0;
  const [, figures, unit] = typed.match(/^([\d.,]+)([km]?)$/) || [];
  if (!figures) return null;
  // (Thousands set apart, by dots too where there's no unit: a hit is a whole number.)
  const apart = /^\d{1,3}(,\d{3})+$/.test(figures) || (!unit && /^\d{1,3}(\.\d{3})+$/.test(figures));
  const n = apart ? figures.replace(/[.,]/g, "") : figures.replace(",", ".");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(n)) return null;
  return Math.min(Math.round(Number(n) * ({ k: 1e3, m: 1e6 }[unit] || 1)), STAY_MOST);
}
// And as it's shown: 25K, 1.2M; one that would lose something by it in full. (Read again, it's
// the same amount.)
function amountText(n) {
  if (!n) return "";
  if (n >= 1e6 && n % 1e4 === 0) return `${n / 1e6}M`;
  if (n >= 1e3 && n < 1e6 && n % 10 === 0) return `${n / 1e3}K`;
  return n.toLocaleString("en-US");
}
// Seconds: a number, with or without an "s".
function secondsOf(text) {
  const [, n] = text.toLowerCase().match(/^\s*(\d+(?:\.\d+)?)\s*s?\s*$/) || [];
  return n ? Math.round(Number(n)) : null;
}

// A setting's name as the app takes a change of it (crit_pop → critPop).
const camel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// Whether the app took it. Refused, it's as it was; `refused` is given why.
async function change(what, refused = () => {}) {
  const args = Object.fromEntries(Object.entries(what).map(([k, v]) => [camel(k), v]));
  let took = true;
  try {
    view = await invoke("set_combat_text", { area: AREA, change: args });
  } catch (e) {
    took = false;
    refused(String(e));
  }
  draw();
  return took;
}

// ---- the big hits: a rule put together in the box, and the list of those there are

const KIND_WORDS = { normal: "Normal", crit: "Critical", perfect: "Perfect", double: "Double" };
// How a rule's hits leave, in the list's words.
const LEAVE_WORDS = { same: "leaves as the others do", fade: "fades", up: "goes up", down: "goes down", left: "goes left", right: "goes right", "arc-left": "arcs left", "arc-right": "arcs right", shrink: "shrinks" };
const rulesNow = () => (view && view.big) || [];
// (All of its kinds together: a hit has to be each of them.)
const ruleWords = (r) => [r.kinds.map((k) => KIND_WORDS[k]).join(" + "), amountText(r.from), LEAVE_WORDS[r.leave]].join(" | ");
// (Not what it plays: with that changed it's the same rule.)
const ruleKey = (r) => JSON.stringify([r.kinds, r.from, r.leave]);

const kindTicks = [...document.querySelectorAll(".cs-kinds [data-kind]")];
const ticked = () => kindTicks.filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.kind);
const bigFrom = $("cs-big-from");
const bigLeave = $("cs-big-leave");
const bigAdd = $("cs-big-add");

// (Just under the box, and brought into sight: of a rule taken away far down the list, too.)
function bigNote(text) {
  const note = $("cs-big-note");
  setText(note.querySelector("span"), text);
  note.hidden = !text;
  if (text) GCKit.show($("bs"), note);
}

// Why what's in the box can't be added; "": it can.
function notYet() {
  if (rulesNow().length >= BIG_MOST) return `There are ${BIG_MOST} rules, the most there can be: remove one first`;
  const from = amountOf(bigFrom.value);
  if (from === null) return "That's no amount: 25000, 25k or 1.2m";
  const needs = [!from && "give an amount", !ticked().length && "tick a kind of hit"].filter(Boolean).join(" and ");
  return needs && `${needs[0].toUpperCase()}${needs.slice(1)} first`;
}
// (Greyed, the + keeps the keyboard's place, so that why is read out there too.)
function drawAdd() {
  const why = notYet();
  bigAdd.setAttribute("aria-disabled", String(!!why));
  bigAdd.title = why || "Add this rule";
}

// One change of the list after another, each to the list as the one before it left it: two rules
// removed quickly would else bring the first one back. The whole list is sent each time.
let bigTurn = Promise.resolve(true);
function changeBig(to) {
  bigNote("");
  return (bigTurn = bigTurn.then(() => change({ big: to(rulesNow()) }, (why) => bigNote(`${why[0].toUpperCase()}${why.slice(1)}.`))));
}

async function addRule() {
  if (!view || notYet()) return;
  const rule = { kinds: ticked(), from: amountOf(bigFrom.value), leave: bigLeave.value, sound: "none" };
  if (rulesNow().some((r) => ruleKey(r) === ruleKey(rule))) return bigNote("That rule is in the list already.");
  if (!(await changeBig((now) => [...now, rule]))) return;
  // The box is empty for the next one, and the keyboard back at its start.
  bigFrom.value = "";
  startKinds();
  drawAdd();
  bigFrom.focus();
}
// (A heal is only ever a normal one: there that's ticked already.)
function startKinds() {
  const only = kindTicks.filter((b) => !b.hidden).length === 1;
  for (const b of kindTicks) pick(b, only && !b.hidden);
}

// Where the sounds of big hits are. They play however the numbers move, but the list they're in is
// one spot's: with any other way to move, how to come by it.
function whereBigSounds() {
  const where = "Big hits have their own sounds, set on each rule under Motion, Big hits.";
  return view.motion === "spot" ? where : `${where} The list is there with One spot picked; its sounds play with any way to move.`;
}

let rulesDrawn = "";
function drawRules() {
  drawAdd();
  const rules = rulesNow();
  $("cs-no-rules").hidden = rules.length > 0;
  $("cs-big-sounds").hidden = !rules.length;
  // (Not for another sound picked in one: its list would lose its place. drawSounds shows that.)
  const key = rules.map(ruleKey).join();
  if (key === rulesDrawn) return;
  rulesDrawn = key;
  const box = $("cs-rules");
  const had = box.contains(document.activeElement);
  const button = (cls, sign, name, words, press) => {
    const b = el("button", `gk-btn square ${cls}`);
    b.type = "button";
    b.title = name;
    b.setAttribute("aria-label", `${name}: ${words}`);
    b.append(GCKit.icon(sign));
    if (press) b.addEventListener("click", press);
    return b;
  };
  const lines = rules.map((r, i) => {
    const words = ruleWords(r);
    const said = el("span", "cs-rule");
    said.append(el("span", "cs-words", words));
    if (!stage.hidden) said.append(button("quiet small", "play", "Show one above", words, () => playRule(i)));
    // (A sound's list as the kinds of hit have theirs: wireSound, and drawSounds fills it.)
    const sound = el("span", "bs-sound");
    const list = el("select", "sound-select gk-select");
    const hear = button("", "sound", "Hear it", words);
    list.dataset.sound = hear.dataset.hear = `big-${i}`;
    list.setAttribute("aria-label", `The sound of this rule: ${words}`);
    wireSound(list, hear, (v) => changeBig((now) => now.map((o) => (ruleKey(o) === ruleKey(r) ? { ...o, sound: v } : o))), bigNote);
    sound.append(list, hear);
    const line = el("li");
    line.append(said, sound, button("danger", "cross", "Remove this rule", words, () => changeBig((now) => now.filter((o) => ruleKey(o) !== ruleKey(r)))));
    return line;
  });
  GCKit.keep(box, () => box.replaceChildren(...lines));
  // (The last one's gone, and the keyboard was on it.)
  if (had && !rules.length) bigFrom.focus();
}

// One made-up hit of a rule on the stage, by its place in the list, which the stage's page has
// too (combattext.js).
function playRule(i) {
  if (preview.contentWindow) preview.contentWindow.postMessage({ type: "gc-sample-big", rule: i }, "*");
}

let coloursDrawn = "";
function drawColours() {
  const key = JSON.stringify([view.colour, view.crit_colour]);
  // Drawn again only when they change (it would close a picker that's open).
  if (key === coloursDrawn) return;
  coloursDrawn = key;
  for (const sw of document.querySelectorAll(".bs-swatches[data-colour]")) {
    const field = sw.dataset.colour;
    const now = view[field];
    const one = (cls, name, title, on, text) => {
      const b = el("button", cls, text);
      b.type = "button";
      b.dataset.key = name;
      b.setAttribute("role", "radio");
      b.title = title;
      b.setAttribute("aria-label", title);
      pick(b, on);
      return b;
    };
    const own = one("gk-chip", "area", "The area's own colour", !now, "Own");
    own.addEventListener("click", () => change({ [field]: "" }));
    const kids = [own];
    for (const [name, hex] of Object.entries(NAMED)) {
      const b = one("bs-swatch gk-swatch", name, name, now === hex);
      b.style.setProperty("--swatch", hex);
      b.addEventListener("click", () => change({ [field]: hex }));
      kids.push(b);
    }
    const picked = !!now && !Object.values(NAMED).includes(now);
    const custom = one("bs-swatch gk-swatch own", "custom", picked ? `${now} · click to pick another` : "Pick any colour", picked);
    if (picked) custom.style.setProperty("--swatch", now);
    const input = el("input");
    input.type = "color";
    input.tabIndex = -1;
    input.value = now || "#ffffff";
    input.addEventListener("change", () => change({ [field]: input.value }));
    custom.append(input);
    custom.addEventListener("click", () => {
      try {
        input.showPicker();
      } catch {
        input.click();
      }
    });
    kids.push(custom);
    GCKit.keep(sw, () => sw.replaceChildren(...kids));
  }
}

// (A rule's by its place in the list: "big-0".)
const soundOf = (key) => (key.startsWith("big-") ? (rulesNow()[key.slice(4)] || {}).sound : view && view[key]) || "none";
const soundList = (key) => document.querySelector(`select[data-sound="${key}"]`);
// A sound's name as its list has it.
const soundName = (key) => {
  const o = [...soundList(key).querySelectorAll("option")].find((one) => one.value === soundOf(key));
  return o ? o.textContent : "";
};

// The area's own volume, a share of the main one (theme.js saves it): a sound heard here is as
// loud as both make it, by what the slider says.
const volume = document.querySelector("input[data-volume]");
const volumeSaid = document.querySelector(".bs-value[data-volume-for]");
volume.dataset.volume = volumeSaid.dataset.volumeFor = AREA_WIDGET;
const setLoudness = () => (soundVolume = (sounds.volume / 100) * (Number(volume.value) / 100));
const showVolume = volumeSlider(volume, volumeSaid, AREA_WIDGET, () => {
  soundNote("");
  bigNote("");
  setLoudness();
});
function drawVolume() {
  showVolume(sounds);
  setLoudness();
}

// How loud the area is, and what each kind of hit and each rule for big ones plays. With alert
// sound off nothing sounds: the slider and the lists are still, and a line says why, at the top of
// the tab and under the rules.
function drawSounds() {
  const off = sounds.on === false;
  $("cs-sound-off").hidden = !off;
  setText($("cs-big-sounds"), off ? "Alert sound is off in Settings, Alerts: no rule's sound plays." : "Add sound files in Settings, Alerts");
  drawVolume();
  volume.disabled = off;
  volume.title = off ? "No effect: alert sound is off in Settings, Alerts" : "";
  for (const s of document.querySelectorAll("select[data-sound]")) {
    const key = s.dataset.sound;
    // (Not under an open list: it would close. The one last used may be, while this window is
    // the one in front; it's filled once it's left. One just made has nothing in it yet.)
    if (!s.children.length || document.activeElement !== s || !document.hasFocus()) fillSounds(s, soundOf(key), [["none", "None"], ["chime", "Chime"]], sounds.built_in, sounds.files.map((f) => f.name), false);
    else if (s.value !== soundOf(key)) s.value = soundOf(key);
    // (A long name is cut in it.)
    s.title = off ? "No effect: alert sound is off in Settings, Alerts" : soundName(key);
    s.disabled = off;
  }
  for (const b of document.querySelectorAll("button[data-hear]")) b.disabled = off || soundOf(b.dataset.hear) === "none";
}
function soundNote(text) {
  setText($("cs-sound-note").querySelector("span"), text);
  $("cs-sound-note").hidden = !text;
}

function drawTabs() {
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
}

function draw() {
  if (!view) return;
  for (const c of document.querySelectorAll(".bs-choice[data-choice]")) {
    for (const b of c.children) pick(b, String(view[c.dataset.choice]) === b.dataset.v);
  }
  for (const t of document.querySelectorAll(".bs-toggle[data-toggle]")) press(t, view[t.dataset.toggle]);
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    // (Not while it's being dragged: the answer to an earlier step would pull it back.)
    if (document.activeElement !== r) r.value = view[r.dataset.key];
    setText(document.querySelector(`.bs-value[data-for="${r.dataset.key}"]`), (!view[r.dataset.key] && r.dataset.none) || `${view[r.dataset.key]}${r.dataset.unit || "%"}`);
  }
  for (const i of document.querySelectorAll("input[type='text'][data-key]")) {
    // (Not one being typed in.)
    if (document.activeElement === i) continue;
    i.value = String(view[i.dataset.key]);
    i.removeAttribute("aria-invalid");
  }
  // What only one style has: not there with another.
  for (const line of document.querySelectorAll(".bs-line[data-style-only]")) line.hidden = line.dataset.styleOnly !== view.style;
  // A setting with no effect as the area is: greyed.
  // (The arc's side: with crits in a column of their own, each column bows away from the other.)
  const how = { static: "stand in a list", spot: "stay in one spot" }[view.motion] || "go straight";
  const bows = view.motion !== "arc" ? [`the numbers ${how}`, "With an arc only"] : view.crits !== "inline" ? ["with crits in a column of their own, each column bows away from the other", "Away from the crit column"] : [""];
  for (const line of document.querySelectorAll(".bs-line[data-only]")) grey(line, ...bows);
  for (const line of document.querySelectorAll(".bs-line[data-split]")) grey(line, ...(view.motion === "spot" ? NOT_SPOT : view.crits === "inline" ? ["crits go in line with the other numbers", "Needs a crit column"] : [""]));
  for (const line of document.querySelectorAll(".bs-line[data-not-motion]")) grey(line, ...(!line.dataset.notMotion.split(" ").includes(view.motion) ? [""] : view.motion === "spot" ? NOT_SPOT : ["a list's numbers stand still, each in a row of its own", "Not for a list"]));
  // One spot's own, and what only numbers that travel have.
  const spot = view.motion === "spot";
  for (const line of document.querySelectorAll(".bs-line[data-spot-only]")) grey(line, ...(spot ? [""] : ["the numbers don't stay in one spot", "With one spot only"]));
  for (const line of document.querySelectorAll(".bs-line[data-pops]")) grey(line, ...(spot && ["fade", "none"].includes(view.pop) ? ["there's nothing to make more of in how the numbers appear", "Not with this way to appear"] : [""]));
  setText($("cs-way"), WAY[spot ? "spot" : "travel"]);
  $("cs-bigs").hidden = !spot;
  setText($("cs-big-which"), whereBigSounds());
  drawRules();
  fitStage();
  drawSounds();
  drawColours();
  drawTiles();
}

// The style's tiles, drawn by the numbers' own sheets: in this area's colours, or yours, with
// the tags if they show, and the first in the overlay's own font (this page has another).
function drawTiles() {
  for (const ct of document.querySelectorAll(".cs-art .ct")) {
    ct.dataset.area = AREA;
    // (None: "" takes it away, and it's the area's or the style's.)
    for (const [name, v] of [["--ct-colour", view.colour], ["--ct-crit", view.crit_colour]]) ct.style.setProperty(name, v || "");
  }
  // (The pixel style's figures are drawings, not letters: combatpixel.js.)
  for (const num of document.querySelectorAll('.cs-art .ct[data-style="pixel"] .ct-num')) {
    const crit = num.parentElement.classList.contains("crit");
    const text = num.dataset.n;
    num.classList.add("ct-figs");
    num.style.setProperty("--wide", String(figuresWide(text)));
    num.style.setProperty("--p", `${Math.max(1, Math.round(window.devicePixelRatio)) / window.devicePixelRatio}px`);
    const colour = getComputedStyle(num).getPropertyValue(crit ? "--ct-crit" : "--ct-colour").trim();
    num.replaceChildren(text, pixelNumber(text, colour, crit));
  }
  document.querySelector(".cs-styles").classList.toggle("tagged", !!view.tags);
}
function overlayFont(a) {
  // (The launcher's two are no font's name: numbers are in the second, which this page has whole.)
  const font = a && a.font === LAUNCHER_FONT ? '"JetBrains Mono", ' : a && a.font && !/["'\\;{}<>]/.test(a.font) ? `"${a.font}", ` : "";
  document.querySelector(".cs-styles").style.setProperty("--overlay-font", `${font}"Cascadia Mono", "Cascadia Code", Consolas, monospace`);
}

// What goes by the area alone, and never changes.
setText($("cs-what"), WHAT[AREA]);
setText($("cs-who-label"), WHO[AREA]);
$("cs-who-note").hidden = AREA === "heals" || AREA === "healed";
// (A line, a group or a few words. A heal is never critical, perfect, double or from behind:
// the healing areas have no sounds for those.)
for (const part of document.querySelectorAll("[data-not]")) part.hidden = part.dataset.not.split(" ").includes(AREA);

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    drawTabs();
  });
}
for (const c of document.querySelectorAll(".bs-choice[data-choice]")) {
  const key = c.dataset.choice;
  for (const b of c.children) b.addEventListener("click", () => change({ [key]: ["minimum", "spot_hits"].includes(key) ? Number(b.dataset.v) : b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-toggle]")) {
  t.addEventListener("click", () => view && change({ [t.dataset.toggle]: !view[t.dataset.toggle] }));
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => change({ [r.dataset.key]: Number(r.value) }));
}
for (const i of document.querySelectorAll("input[type='text'][data-key]")) {
  marksWrong(i, secondsOf);
  // Saved once you're done with it (Enter, or gone to something else): half of a number is
  // another number. What can't be read is as it was before.
  i.addEventListener("keydown", (e) => {
    if (e.key === "Enter") i.blur();
  });
  i.addEventListener("blur", () => {
    if (!view) return;
    const v = secondsOf(i.value);
    if (v === null || v === view[i.dataset.key]) draw();
    else change({ [i.dataset.key]: v });
  });
}
// What's typed, said to be wrong while it can't be read.
function marksWrong(i, read) {
  i.addEventListener("input", () => (read(i.value) === null ? i.setAttribute("aria-invalid", "true") : i.removeAttribute("aria-invalid")));
}

// The box a rule's put together in: nothing of it is sent before it's added (+, or Enter in the
// amount).
marksWrong(bigFrom, amountOf);
bigFrom.addEventListener("input", () => (bigNote(""), drawAdd()));
bigFrom.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addRule();
});
bigFrom.addEventListener("blur", () => {
  const from = amountOf(bigFrom.value);
  if (from !== null) bigFrom.value = amountText(from);
});
bigLeave.addEventListener("change", () => bigNote(""));
for (const b of kindTicks) {
  b.addEventListener("click", () => {
    const on = b.getAttribute("aria-checked") !== "true";
    pick(b, on);
    // (A normal hit is none of the others: it and they take each other's tick away.)
    if (on) for (const o of kindTicks) if ((o.dataset.kind === "normal") !== (b.dataset.kind === "normal")) pick(o, false);
    bigNote("");
    drawAdd();
  });
}
bigAdd.addEventListener("click", addRule);
startKinds();
drawAdd();

// A list of sounds and the button that plays what's picked in it, a kind of hit's or a rule's:
// `set` is given what's picked, `note` what there's to say ("": nothing).
function wireSound(s, hear, set, note) {
  const key = s.dataset.sound;
  s.addEventListener("change", () => {
    note("");
    if (view) set(s.value);
  });
  s.addEventListener("blur", drawSounds);
  hear.addEventListener("click", async () => {
    // (The chime as the area plays it: ui/combattext.js.)
    const heard = await hearChoice(soundOf(key), CHIMES.gained);
    note(heard ? "" : soundVolume ? `Couldn't play ${soundName(key) || "it"}.` : "This widget is muted: its volume is at 0.");
  });
}
for (const s of document.querySelectorAll("select[data-sound]")) {
  const key = s.dataset.sound;
  wireSound(s, document.querySelector(`button[data-hear="${key}"]`), (v) => change({ [key]: v }), soundNote);
}
// (Changed elsewhere while it had the focus: as it is now.)
volume.addEventListener("blur", drawVolume);
$("cs-reset").addEventListener("click", async () => {
  bigNote("");
  try {
    view = await invoke("reset_combat_text", { area: AREA });
  } catch {
    // As it was, then.
  }
  draw();
});
// The stage: the area's own page with its samples running (combattext.js, preview), which
// hears of each change as the area on the overlay does. Only in the launcher: on the overlay
// the area itself is beside this panel. It stands still while this page can't be seen.
const root = document.documentElement;
if (root.classList.contains("in-shell") && !root.classList.contains("popped")) {
  const tell = () => preview.contentWindow && preview.contentWindow.postMessage({ type: "gc-editing", on: !document.hidden }, "*");
  stage.hidden = false;
  preview.addEventListener("load", tell);
  document.addEventListener("visibilitychange", tell);
  new ResizeObserver(fitStage).observe(stage);
}

// The area's page is laid on the stage so that all of a number's way is in sight. In one spot
// what there is of the page is what the stage shows: a big hit goes as far as that has room for
// (combattext.js, farFor), and there's to be room for the short way of the rest, however large
// the text is set, with what's beside a number and those before it. At its own size where there
// is, else as much smaller as it takes, and no smaller: the numbers are to be read on it.
// (Elsewhere the numbers go through the box, which is as high as the stage: at their own size.)
//
// How far they go the short way at most, in rows, across and down (combattext.js, LEAVES); how far
// a big hit has to have (its placesFor: a way to the side to go, and a row over or under the
// spot's); what's left beside a number that goes nowhere, for how it pops; and how much of the
// page there is round the box at least (px): past its edge nothing's drawn.
const REACH = [3.2, 2.4];
const BIG_REACH = [1.5, 1.7];
const POP_REACH = 0.8;
const SIDEWAYS = ["left", "right", "arc-left", "arc-right"];
const BLEED = 120;
const BOX_LEAST = [220, 20];
function fitStage() {
  if (stage.hidden || !view) return;
  const spot = view.motion === "spot";
  const need = spotNeeds();
  // (From the box's edge a number goes out over what's round it: more, for large text. By steps,
  // as its page is loaded again for it.)
  const bleed = spot && view.align !== "center" ? Math.max(BLEED, Math.ceil(need.across / 60) * 60) : BLEED;
  const src = `combattext.html?area=${AREA}&bleed=${bleed}&preview=1`;
  if (preview.getAttribute("src") !== src) preview.setAttribute("src", src);
  const [w, h] = [stage.clientWidth, stage.clientHeight];
  if (!w || !h) return;
  let [wide, tall, fit] = [Math.max(BOX_LEAST[0] + 2 * bleed, w), h - 20 + 2 * bleed, 1];
  if (spot) {
    const across = need.wide + need.across + (view.align === "center" ? need.across : bleed);
    fit = Math.min(1, w / across, h / (2 * need.down), h / (2 * bleed + BOX_LEAST[1]));
    [wide, tall] = [w / fit, h / fit];
  }
  for (const [name, v] of [["--wide", `${Math.round(wide)}px`], ["--tall", `${Math.round(tall)}px`], ["--fit", fit.toFixed(3)]]) preview.style.setProperty(name, v);
}
// What a number in one spot takes (px): how far it goes to a side; how wide it is; and how far up
// or down of the middle it gets, from the last of those before it. Reckoned for a wide one, a
// critical hit's, with a little to spare.
function spotNeeds() {
  const pixel = view.style === "pixel";
  const text = (20 * view.size) / 100;
  const row = text * (pixel ? 1.9 : 1.35);
  const digits = (view.short ? 7 : 11) + (AREA === "dealt" ? 0 : 1);
  const words = (view.name ? 7 : 0) + (view.who ? 2.6 : 0);
  // (In rows: half a number with its tags, and, with those before it, the last one's place.)
  const tags = view.tags ? 1 : 0;
  const n = view.spot_hits - 1;
  const half = (pixel ? 1.8 : 0.7) + 0.5 * tags;
  const last = n ? 0.8 + n * (pixel ? 1.5 : 0.84) + tags * (0.5 + 0.36 * n) + (view.dps && AREA === "dealt" ? 0.7 : 0) : 0;
  const rules = rulesNow();
  const ways = [view.leave, ...rules.map((r) => r.leave)].filter((way) => SIDEWAYS.includes(way));
  const across = SIDEWAYS.includes(view.leave) ? REACH[0] : ways.length ? BIG_REACH[0] : POP_REACH;
  const down = Math.max(["fade", "shrink"].includes(view.leave) ? 0 : REACH[1], rules.length ? BIG_REACH[1] : 0);
  return {
    across: across * row,
    wide: text * (1.35 * ((view.icon ? 1.45 : 0) + 0.75 * digits + words) + (pixel ? 2 : 0)),
    down: (down + Math.max(half, last)) * row,
  };
}
for (const b of stage.querySelectorAll(".cs-grounds button")) {
  b.addEventListener("click", () => {
    stage.dataset.ground = b.dataset.ground;
    for (const o of stage.querySelectorAll(".cs-grounds button")) pick(o, o === b);
  });
}

if (AREA === "healed") setText($("cs-tags-note"), "Life steal, and the rest where a heal has them");
overlayFont(null);
invoke("appearance").then(overlayFont).catch(() => {});
tauri.event.listen("appearance", (e) => overlayFont(e.payload));

// The sounds there are, how loud, and whether they're on: again when a sound file is added or
// deleted or a volume changes, and (timer-settings) when alert sound is turned on or off.
async function loadSounds() {
  const heard = await invoke("sounds").catch(() => null);
  if (!heard) return;
  sounds = heard;
  drawVolume();
  GCKit.redraw(draw);
}
for (const event of ["sounds-changed", "timer-settings"]) tauri.event.listen(event, loadSounds);
loadSounds();

// Changed elsewhere (a setup shared in): as it is now.
tauri.event.listen("combat-text-setup", (e) => {
  if (!e.payload || e.payload.area !== AREA) return;
  view = e.payload;
  GCKit.redraw(draw);
});
invoke("combat_text_setup", { area: AREA })
  .then((v) => {
    view = v;
    draw();
  })
  .catch(() => {});
