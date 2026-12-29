// An action bar's settings (barsettings.html?bar=N), beside the bar while the overlay's
// arranged, and in the launcher's Widgets page (actionbar.rs). Each change is saved and shows
// on the bar at once.

const BAR = Math.min(6, Math.max(1, Math.round(Number(new URLSearchParams(location.search).get("bar"))) || 1));
const widgetOf = (n) => (n === 1 ? "action-bar" : `action-bar-${n}`);
const WIDGET_NAME = widgetOf(BAR);
// The marks among a bar's skills: a gap, and a new row.
const GAP = 1;
const ROW = 2;
// Each colour, and the bars it shows on (by what they track).
const COLOURS = [
  ["ready", "Ready", "A skill that's ready", ["cooldowns", "both"]],
  ["running", "Buffs", "A buff that's running", ["buffs", "both"]],
  ["cooling", "Cooldown", "A skill on cooldown (and a debuff)", ["cooldowns", "both", "debuffs"]],
];

// The bar as last read (its setup, what can go on it), and whether its widget shows.
let view = null;
let shown = false;
// The bars on the overlay.
let onOverlay = [];
let tab = "skills";

// A switch, and one of a choice (pagekit.css draws them by these).
function toggle(b, on) {
  b.setAttribute("aria-pressed", String(!!on));
}
function pickOne(b, on) {
  b.setAttribute("aria-checked", String(!!on));
}
// A setting with no effect as things are: greyed and still, with why in a few words under its
// name (left out where the switch right over it says so), and in a sentence under the pointer.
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

// ---------------------------------------------------------------- saving

let saveTimer = null;
// When it was last changed here: what's read back meanwhile may be from before.
let changedAt = 0;
async function save(setup, soon = false) {
  changedAt = Date.now();
  view.setup = setup;
  draw();
  clearTimeout(saveTimer);
  const go = async () => {
    // What comes back is taken only if nothing's changed here since it was sent: a later
    // change is newer than an earlier save's reply.
    const sent = view.setup;
    try {
      const saved = await invoke("set_action_bar_setup", { bar: BAR, setup: sent });
      if (view.setup === sent) view.setup = saved;
      view.exists = true;
    } catch (e) {
      note(String(e));
    }
  };
  // Sliders: saved as they settle, not on every step.
  if (soon) saveTimer = setTimeout(go, 120);
  else await go();
}
const change = (patch) => save({ ...view.setup, ...patch });
const changeStyle = (patch, soon) => save({ ...view.setup, style: { ...view.setup.style, ...patch } }, soon);

// A line at the top: something gone wrong ("bad"), or how the bar stands ("now").
function note(text, kind = "bad") {
  $("bs-note").replaceChildren(...(text ? [el("span", `gk-state ${kind}`, text)] : []));
  $("bs-note").hidden = !text;
}

// ---------------------------------------------------------------- the skills tab

// A skill's or effect's icon to pick (or one on the bar).
function pick(choice, extra) {
  const b = el("button", `bs-pick${extra ? ` ${extra}` : ""}`);
  b.type = "button";
  b.dataset.key = String(choice.id);
  b.append(iconFor(choice.icon_key, choice.name || "?", redraw));
  // An effect says where it comes from, to tell apart ones that look alike, and, on a
  // line of its own, what it does (the game's words), when that's known.
  b.title = (choice.name || `#${choice.id}`) + (choice.source ? ` · ${choice.source}` : "");
  b.dataset.desc = choice.desc || "";
  describe(b);
  return b;
}

// A pick's tooltip with what it does under it: put on again after the tooltip's first line
// is changed ("· click to add"), so the description stays last.
function describe(b) {
  const head = b.title.split("\n")[0];
  b.title = b.dataset.desc ? `${head}\n${b.dataset.desc}` : head;
}

// The list on the bar, drawn to drag about: `ids` in order, `meta` by ID; `key` is the
// setup's list ("skills" or "effects"). Dragged with the pointer (the app's window takes
// the page's own drag and drop for files): a click takes one off, a drag puts it before or
// after the one it's dropped on.
let dragging = false;
function onBar(ids, meta, key, marks) {
  const out = ids.map((id, i) => {
    const mark = id === GAP || id === ROW;
    const b = mark ? el("button", `bs-pick bs-mark ${id === ROW ? "row" : "gap"}`, id === ROW ? "Row" : "Gap") : pick(meta.get(id) || { id, name: null, icon_key: null });
    b.type = "button";
    b.dataset.key = `${id}-${ids.slice(0, i).filter((other) => other === id).length}`;
    const what = mark ? (id === ROW ? "A new row" : "A gap") : b.title.split("\n")[0];
    b.title = `${what} · drag to move it · click to take it off`;
    if (!mark) describe(b);
    const takeOff = () => change({ [key]: ids.filter((_, j) => j !== i) });
    // From the keyboard (Enter or Space): off.
    b.addEventListener("click", (e) => e.detail === 0 && takeOff());
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const start = { x: e.clientX, y: e.clientY };
      const items = [...b.parentElement.querySelectorAll(".bs-pick")];
      let moved = false;
      let to = null;
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        // Moves still come while the pointer's over it.
      }
      const clear = () => {
        for (const x of items) x.classList.remove("drop-before", "drop-after");
      };
      const move = (m) => {
        if (!moved && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 5) return;
        moved = true;
        dragging = true;
        b.classList.add("dragging");
        clear();
        to = null;
        // The one under the pointer (or the nearest in its row): before it on its left
        // half, after it on its right.
        let best = null;
        for (const [j, x] of items.entries()) {
          const r = x.getBoundingClientRect();
          if (m.clientY < r.top - 4 || m.clientY > r.bottom + 4) continue;
          const d = Math.abs(m.clientX - (r.left + r.width / 2));
          if (!best || d < best.d) best = { j, x, r, d };
        }
        if (!best) return;
        const after = m.clientX > best.r.left + best.r.width / 2;
        to = best.j + (after ? 1 : 0);
        if (to === i || to === i + 1) {
          to = null;
          return;
        }
        best.x.classList.add(after ? "drop-after" : "drop-before");
      };
      const up = () => {
        b.removeEventListener("pointermove", move);
        b.removeEventListener("pointerup", up);
        b.removeEventListener("pointercancel", cancel);
        b.classList.remove("dragging");
        clear();
        dragging = false;
        if (!moved) return takeOff();
        if (to == null) return;
        const next = [...ids];
        const [one] = next.splice(i, 1);
        next.splice(to > i ? to - 1 : to, 0, one);
        change({ [key]: next });
      };
      const cancel = () => {
        moved = true;
        to = null;
        up();
      };
      b.addEventListener("pointermove", move);
      b.addEventListener("pointerup", up);
      b.addEventListener("pointercancel", cancel);
    });
    return b;
  });
  if (marks) {
    const more = el("span", "bs-add-marks");
    for (const [id, text, title] of [
      [GAP, "Gap", "A gap, as between your hotbar's groups (drag it where you want it)"],
      [ROW, "Row", "Start a new row (drag it where you want it)"],
    ]) {
      const b = el("button", "bs-add-mark gk-btn small quiet");
      b.type = "button";
      b.dataset.key = `add-${text}`;
      b.append(GCKit.icon("plus", "small"), el("span", "", text));
      b.title = title;
      b.addEventListener("click", () => change({ [key]: [...ids, id] }));
      more.append(b);
    }
    out.push(more);
  }
  if (!ids.length) out.unshift(el("span", "gk-note", "Nothing yet: click one below."));
  return out;
}

// A list drawn anew, the keyboard's place in it kept.
const fill = (id, kids) => GCKit.keep($(id), () => $(id).replaceChildren(...kids));

function drawSkills() {
  const s = view.setup;
  const effects = s.tracks === "buffs" || s.tracks === "debuffs";
  $("bs-skills").hidden = effects;
  $("bs-effects").hidden = !effects;
  $("bs-on").hidden = effects;
  $("bs-effects-on").hidden = !effects;
  $("bs-all-line").hidden = !effects;
  setText($("bs-on-hint"), effects && s.all_effects ? "" : "Drag to move, click to take off");
  for (const b of $("bs-tracks").children) pickOne(b, b.dataset.v === s.tracks);
  toggle($("bs-shown"), shown);
  if (!effects) {
    const meta = new Map([...view.active, ...view.stigma].map((c) => [c.id, c]));
    fill("bs-on", onBar(s.skills, meta, "skills", true));
    const choices = (list) =>
      list.length
        ? list.map((c) => {
            const b = pick(c, `${s.skills.includes(c.id) ? "chosen" : ""}${c.learned ? "" : " unlearned"}`);
            b.title = `${c.name || `#${c.id}`}${c.learned ? "" : " · not in your skill list"}${s.skills.includes(c.id) ? " · on the bar" : " · click to add"}`;
            b.addEventListener("click", () => !s.skills.includes(c.id) && change({ skills: [...s.skills, c.id] }));
            return b;
          })
        : [el("span", "gk-note", "None known.")];
    fill("bs-active", choices(view.active));
    // Hide unequipped stigmas: only those you have equipped to pick from too (once known).
    const hiding = s.hide_unequipped && view.stigmas_known;
    const stigmas = hiding ? view.stigma.filter((c) => c.learned) : view.stigma;
    fill("bs-stigma", choices(stigmas));
    const left = view.stigma.length - stigmas.length;
    setText($("bs-stigma-head"), hiding && left ? `Click to add. ${left} not equipped ${left === 1 ? "is" : "are"} hidden` : "Click to add");
    toggle($("bs-unequipped"), s.hide_unequipped);
    $("bs-stigmas-unknown").hidden = !s.hide_unequipped || view.stigmas_known;
  } else {
    const debuffs = s.tracks === "debuffs";
    const seen = debuffs ? view.debuffs : view.buffs;
    setText($("bs-all-label"), debuffs ? "Every debuff on you" : "Every buff on you");
    toggle($("bs-all"), s.all_effects);
    // (With every one there's nothing to pick.)
    $("bs-effects").hidden = s.all_effects;
    setText($("bs-effects-head"), `${debuffs ? "Debuffs" : "Buffs"} on you in the last hour`);
    const meta = new Map(seen.map((c) => [c.id, c]));
    fill("bs-effects-on", s.all_effects ? [el("span", "gk-note", `Every ${debuffs ? "debuff" : "buff"} on you, as it comes.`)] : onBar(s.effects, meta, "effects", false));
    const left = seen.filter((c) => !s.effects.includes(c.id));
    fill(
      "bs-effects-seen",
      left.length
        ? left.map((c) => {
            const b = pick(c);
            b.title = `${b.title.split("\n")[0]} · click to add`;
            describe(b);
            b.addEventListener("click", () => change({ effects: [...s.effects, c.id] }));
            return b;
          })
        : [el("span", "gk-note", seen.length ? "All of them are on the bar." : "None yet. Only those with a name show.")],
    );
  }
  $("bs-add").hidden = view.bars.length >= 6;
}

// ---------------------------------------------------------------- the style tab

const NAMED = { green: "#79dcaa", blue: "#6aa8f0", red: "#f87070", amber: "#f1c073", lavender: "#c8b4f7", rose: "#f2a8a4", mono: "#dcdcdc" };

let coloursDrawn = "";
function drawColours(st) {
  const key = JSON.stringify([st.ready, st.running, st.cooling]);
  // Drawn again only when they change (it would close a picker that's open).
  if (key === coloursDrawn) return;
  coloursDrawn = key;
  fill(
    "bs-colours",
    COLOURS.map(([field, label, what, on]) => {
      const line = el("div", "bs-line gk-row");
      line.dataset.tracks = on.join(" ");
      const said = el("span", "name");
      said.title = what;
      said.append(el("span", "", label));
      line.append(said);
      // (The arrows only go from one to the next: the last opens a picker as it's picked.)
      const sw = el("span", "bs-swatches gk-swatches");
      sw.dataset.arrows = "go";
      sw.setAttribute("role", "radiogroup");
      sw.setAttribute("aria-label", `${label}: its colour`);
      const one = (cls, name, title, now, text) => {
        const b = el("button", cls, text);
        b.type = "button";
        b.dataset.key = `${field}-${name}`;
        b.setAttribute("role", "radio");
        b.title = title;
        b.setAttribute("aria-label", title);
        pickOne(b, now);
        return b;
      };
      const theme = one("gk-chip", "theme", "The overlay's bar colour (in the meter's own settings, on the Widgets page)", st[field] === "theme", "Theme");
      theme.addEventListener("click", () => changeStyle({ [field]: "theme" }));
      sw.append(theme);
      for (const [name, hex] of Object.entries(NAMED)) {
        const b = one("bs-swatch gk-swatch", name, `${what}: ${name}`, st[field] === name);
        b.style.setProperty("--swatch", hex);
        b.addEventListener("click", () => changeStyle({ [field]: name }));
        sw.append(b);
      }
      const picked = /^#[0-9a-f]{6}$/i.test(st[field]);
      const custom = one("bs-swatch gk-swatch own", "own", picked ? `${st[field]} · click to pick another` : "Pick any colour", picked);
      if (picked) custom.style.setProperty("--swatch", st[field]);
      const input = el("input");
      input.type = "color";
      input.tabIndex = -1;
      input.value = picked ? st[field] : "#79dcaa";
      input.addEventListener("change", () => changeStyle({ [field]: input.value }));
      custom.append(input);
      custom.addEventListener("click", () => {
        try {
          input.showPicker();
        } catch {
          input.click();
        }
      });
      sw.append(custom);
      line.append(sw);
      return line;
    }),
  );
}

function drawStyle() {
  const st = view.setup.style;
  for (const c of document.querySelectorAll(".bs-tab[data-tab='style'] .bs-choice[data-key]")) for (const b of c.children) pickOne(b, st[c.dataset.key] === b.dataset.v);
  for (const t of document.querySelectorAll(".bs-tab[data-tab='style'] .bs-toggle[data-key]")) toggle(t, st[t.dataset.key]);
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    if (document.activeElement !== r) r.value = String(st[r.dataset.key]);
  }
  for (const v of document.querySelectorAll(".bs-value[data-for]")) {
    const k = v.dataset.for;
    setText(v, k === "opacity" ? `${st[k]}%` : `${st[k]} px`);
  }
  drawColours(st);
  // A setting with no effect as the bar is (another look's, the countdown's with it off, a
  // skill's on an effects bar): greyed.
  const skills = view.setup.tracks === "cooldowns" || view.setup.tracks === "both";
  for (const line of document.querySelectorAll(".bs-tab[data-tab='style'] .bs-line")) {
    let [why, few] = ["", ""];
    if (line.dataset.only && line.dataset.only !== st.look) [why, few] = [`not with the ${st.look === "bars" ? "Bars" : "Icons"} look`, `${st.look === "bars" ? "Icons" : "Bars"} look only`];
    else if (line.dataset.needs === "countdown" && !st.countdown) [why, few] = ["the time left isn't shown", "Needs the time left shown"];
    else if (line.dataset.needs === "glow" && !st.glow) [why, few] = ["the pulse is off", "Needs the pulse on"];
    else if (line.dataset.skills !== undefined && !skills) [why, few] = ["only for skills, and this bar tracks effects", "For skills only"];
    else if (line.dataset.tracks && !line.dataset.tracks.split(" ").includes(view.setup.tracks)) [why, few] = [`nothing on a bar of ${view.setup.tracks} takes it`, "Not on this bar"];
    grey(line, why, few);
  }
}

// ---------------------------------------------------------------- the rest

// The built-in sounds, your sound files and whether anything sounds (settings → sound), as
// last read.
let soundsView = { on: true, volume: 100, built_in: [], files: [] };
// Each sound, and what the bar must track to have it.
const BAR_SOUNDS = { ready: ["cooldowns", "both"], gained: ["buffs", "both", "debuffs"], ending: ["buffs", "both", "debuffs"], ended: ["buffs", "both", "debuffs"] };

function drawPrefs() {
  for (const b of $("bs-show").children) pickOne(b, b.dataset.v === view.setup.show);
  toggle($("bs-idle"), view.setup.hide_idle);
  const files = soundsView.files.map((f) => f.name);
  const mine = view.setup.sounds || {};
  toggle($("bs-sounds-on"), !mine.off);
  // Why a sound has no effect as the bar is; "" when it has.
  const whyNot = (k) => (mine.off ? ["this bar's sounds are off"] : BAR_SOUNDS[k].includes(view.setup.tracks) ? [""] : k === "ready" ? ["this bar tracks effects, not skills", "For skills only"] : ["this bar tracks skills' cooldowns, not effects", "For effects only"]);
  for (const sel of document.querySelectorAll("select[data-sound]")) {
    const k = sel.dataset.sound;
    // (Not under an open list: it would close.)
    if (document.activeElement !== sel) fillSounds(sel, mine[k] || "none", [["none", "None"], ["chime", "Chime"]], soundsView.built_in, files, false);
    // (A long name is cut in it.)
    sel.title = sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "";
    grey(sel.closest(".bs-line"), ...whyNot(k));
  }
  // How long before the end "about to end" sounds.
  const seconds = mine.ending_s ?? 2;
  if (document.activeElement !== $("bs-ending-s")) $("bs-ending-s").value = String(seconds);
  $("bs-ending-value").textContent = `${seconds} s`;
  const still = whyNot("ending");
  grey($("bs-ending-line"), ...(still[0] || (mine.ending || "none") !== "none" ? still : ["no sound is chosen for it", "Needs a sound"]));
  $("bs-sound-off").hidden = soundsView.on !== false;
}

function draw() {
  if (!view) return;
  $("bs-empty").hidden = view.class != null;
  $("bs-body").hidden = view.class == null;
  if (view.class == null) return note("");
  note(view.exists ? "" : `Bar ${BAR} isn't set up for this class yet: pick what it shows to start it.`, "now");
  // Your class's bars, to go between. (The launcher's list has them beside this page, but for
  // one that's not on the overlay: without these there'd be no way to that. Beside a bar on the
  // overlay, where it's `popped`, nothing lists them.)
  const nums = [...new Set([...view.bars, BAR])].sort();
  const at = document.documentElement.classList;
  const listed = at.contains("in-shell") && !at.contains("popped") && nums.every((n) => n === BAR || onOverlay.includes(widgetOf(n)));
  $("bs-bars").hidden = nums.length < 2 || listed;
  fill(
    "bs-bars",
    nums.map((n) => {
      const b = el("button", "gk-chip", `Bar ${n}`);
      b.type = "button";
      b.dataset.key = `bar-${n}`;
      // (Each opens another bar's settings: a button by itself, not one of a choice here.)
      toggle(b, n === BAR);
      b.addEventListener("click", () => n !== BAR && window.parent.postMessage({ type: "gc-open-settings", widget: widgetOf(n) }, "*"));
      return b;
    }),
  );
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  drawSkills();
  drawStyle();
  drawPrefs();
}
// What's drawn by itself (an icon come, what's on you read again): not while something's being
// pressed or dragged, or the press would be lost with it.
const redraw = () => GCKit.redraw(draw);

async function load() {
  try {
    const [v, widgets, snd] = await Promise.all([invoke("action_bar_setup", { bar: BAR }), invoke("widgets_shown"), invoke("sounds").catch(() => null)]);
    onOverlay = (widgets || []).filter((w) => w.startsWith("action-bar"));
    shown = onOverlay.includes(WIDGET_NAME);
    // (Its switch at once: the rest waits a moment after a change.)
    if (view) toggle($("bs-shown"), shown);
    if (snd && JSON.stringify(snd) !== JSON.stringify(soundsView)) {
      soundsView = snd;
      soundVolume = snd.volume / 100;
      lastLoaded = "";
    }
    // Not while a list's being dragged, or just after a change.
    if (dragging || Date.now() - changedAt < 1500) return;
    const key = JSON.stringify([v, onOverlay]);
    if (key === lastLoaded) return;
    lastLoaded = key;
    view = v;
    redraw();
  } catch (e) {
    // (Nothing to set until it's been read; and what's read next is drawn, and this is gone.)
    if (!view) $("bs-body").hidden = true;
    lastLoaded = "";
    note(String(e));
  }
}
let lastLoaded = "";

// ---------------------------------------------------------------- wiring

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    draw();
  });
}
for (const b of $("bs-tracks").children) b.addEventListener("click", () => view && change({ tracks: b.dataset.v }));
for (const b of $("bs-show").children) b.addEventListener("click", () => view && change({ show: b.dataset.v }));
$("bs-idle").addEventListener("click", () => view && change({ hide_idle: !view.setup.hide_idle }));
$("bs-sounds-on").addEventListener("click", () => view && change({ sounds: { ...view.setup.sounds, off: !(view.setup.sounds && view.setup.sounds.off) } }));
for (const sel of document.querySelectorAll("select[data-sound]")) {
  sel.addEventListener("change", () => view && change({ sounds: { ...view.setup.sounds, [sel.dataset.sound]: sel.value } }));
}
// (The bar's sounds' own, not its style's: no data-key.)
$("bs-ending-s").addEventListener("input", () => view && save({ ...view.setup, sounds: { ...view.setup.sounds, ending_s: Number($("bs-ending-s").value) } }, true));
for (const b of document.querySelectorAll("button[data-hear]")) {
  b.addEventListener("click", async () => {
    const k = b.dataset.hear;
    const choice = (view && view.setup.sounds && view.setup.sounds[k]) || "none";
    if (!(await hearChoice(choice, CHIMES[k]))) note(`Couldn't play ${choice}.`, "warn");
  });
}
$("bs-unequipped").addEventListener("click", () => view && change({ hide_unequipped: !view.setup.hide_unequipped }));
$("bs-all").addEventListener("click", () => view && change({ all_effects: !view.setup.all_effects }));
$("bs-shown").addEventListener("click", async () => {
  if (!view) return;
  // Shown with nothing set up: set up as it is, so it has something to be.
  if (!view.exists) await save(view.setup);
  await invoke("toggle_widget", { name: WIDGET_NAME }).catch(() => {});
  lastLoaded = "";
  load();
});
for (const c of document.querySelectorAll(".bs-tab[data-tab='style'] .bs-choice[data-key]")) {
  for (const b of c.children) b.addEventListener("click", () => view && changeStyle({ [c.dataset.key]: b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-tab[data-tab='style'] .bs-toggle[data-key]")) {
  t.addEventListener("click", () => view && changeStyle({ [t.dataset.key]: !view.setup.style[t.dataset.key] }));
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => view && changeStyle({ [r.dataset.key]: Number(r.value) }, true));
}
$("bs-add").addEventListener("click", async () => {
  try {
    const n = await invoke("add_action_bar");
    window.parent.postMessage({ type: "gc-open-settings", widget: widgetOf(n) }, "*");
  } catch (e) {
    note(String(e));
  }
});
// Removing takes a second click, within a few seconds; "Keep" stands beside it meanwhile.
let removeArmed = null;
function armRemove(on) {
  clearTimeout(removeArmed);
  removeArmed = on ? setTimeout(() => armRemove(false), 3000) : null;
  $("bs-remove").classList.toggle("sure", on);
  setText($("bs-remove"), on ? "Remove it for good" : "Remove this bar");
  $("bs-keep").hidden = !on;
}
$("bs-keep").addEventListener("click", () => {
  armRemove(false);
  $("bs-remove").focus();
});
$("bs-remove").addEventListener("click", async () => {
  if (!removeArmed) return armRemove(true);
  armRemove(false);
  await invoke("remove_action_bar", { bar: BAR }).catch((e) => note(String(e)));
  window.parent.postMessage({ type: "gc-close-settings" }, "*");
});

load();
// What's been on you lately changes the choices.
setInterval(() => {
  if (!document.hidden) load();
}, 2000);
