// The status effects' settings (statuseffects.rs → StatusSetup), beside them while the
// overlay's arranged and in the launcher's Widgets page. Each change is sent with the whole
// setup and shows on the widget at once (while it's arranged, on its made-up effects).

let setup = null;
let tab = "effects";
let timer = null;
// Saves on their way: what the app says meanwhile may be from before them.
let saving = 0;
// The built-in sounds, your sound files and whether anything sounds (settings → sound).
let sounds = { on: true, volume: 100, built_in: [], files: [] };
// This widget's own volume, a share of the one everything plays at: kept by the app beside
// that one, not with the setup (no data-key). What's heard here plays as loud as on the overlay.
const volume = document.querySelector("input[data-volume]");
const hearAt = (percent) => (soundVolume = (sounds.volume / 100) * (percent / 100));
const volumeFrom = volumeSlider(volume, document.querySelector("[data-volume-for]"), volume.dataset.volume, (percent) => {
  note("");
  hearAt(percent);
});

const CONTROL = ["stun", "root", "knock", "silence", "fear"];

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
  setup = { ...setup, ...patch };
  draw();
  clearTimeout(timer);
  const go = async () => {
    timer = null;
    // What comes back is taken only if nothing's changed here since it was sent.
    const sent = setup;
    saving++;
    const saved = await invoke("set_status_effects", { look: sent }).catch(() => null);
    saving--;
    if (saved && setup === sent) {
      setup = saved;
      draw();
    }
  };
  if (soon) timer = setTimeout(go, 150);
  else await go();
}

const VALUES = {
  most: (v) => String(v),
  min_ms: (v) => (v ? `${(v / 1000).toFixed(1)} s` : "Off"),
  size: (v) => `${v}%`,
  opacity: (v) => `${v}%`,
};

function draw() {
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  if (!setup) return;
  for (const c of document.querySelectorAll(".bs-choice[data-key]")) for (const b of c.children) b.setAttribute("aria-checked", String(setup[c.dataset.key] === b.dataset.v));
  for (const t of document.querySelectorAll(".bs-toggle[data-key]")) t.setAttribute("aria-pressed", String(!!setup[t.dataset.key]));
  for (const t of document.querySelectorAll(".bs-toggle[data-kind]")) t.setAttribute("aria-pressed", String(!setup.hidden_kinds.includes(t.dataset.kind)));
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    // (Not while it's being dragged: the answer to an earlier step would pull it back.)
    if (document.activeElement !== r) r.value = String(setup[r.dataset.key]);
    setText(document.querySelector(`.bs-value[data-for="${r.dataset.key}"]`), VALUES[r.dataset.key](setup[r.dataset.key]));
  }
  // What has no effect as the rest is set.
  const needs = {
    names: setup.rows === "icons" ? ["icons alone have no room for names", "Not with icons alone"] : [""],
    bar: setup.rows === "icons" || setup.rows === "chips" ? ["only large rows have a bar", "Large rows only"] : [""],
    endless: setup.whose === "party" ? ["a party member's effect with no end never shows: once they're out of view, the game may not say it's gone", "For your own effects only"] : [""],
    member: setup.whose === "me" ? ["only your own effects show", "Needs your party's effects"] : [""],
  };
  for (const line of document.querySelectorAll(".bs-line[data-needs]")) grey(line, ...needs[line.dataset.needs]);
  for (const line of document.querySelectorAll(".bs-line[data-lesser]")) grey(line, ...(setup.show === "control" ? ["only crowd control shows", "Only crowd control shows"] : [""]));
  drawSound();
}

function drawSound() {
  const sel = $("se-sound");
  // (Not under an open list: it would close.)
  if (document.activeElement !== sel) fillSounds(sel, setup.sound || "none", [["none", "None"], ["chime", "Chime"]], sounds.built_in, sounds.files.map((f) => f.name), false);
  // (A long name is cut in it.)
  sel.title = sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : "";
  const why = CONTROL.every((k) => setup.hidden_kinds.includes(k)) ? ["every kind of crowd control is turned off", "Every kind of it is off"] : [""];
  grey(volume.closest(".bs-line"), ...why);
  grey($("se-sound-line"), ...why);
  if (!why[0]) $("se-hear").disabled = (setup.sound || "none") === "none";
  $("se-sound-off").hidden = sounds.on !== false;
}

function note(text) {
  setText($("se-note").querySelector("span"), text);
  $("se-note").hidden = !text;
}

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    draw();
  });
}
for (const c of document.querySelectorAll(".bs-choice[data-key]")) {
  for (const b of c.children) b.addEventListener("click", () => setup && set({ [c.dataset.key]: b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-key]")) {
  t.addEventListener("click", () => setup && set({ [t.dataset.key]: !setup[t.dataset.key] }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-kind]")) {
  const kind = t.dataset.kind;
  t.addEventListener("click", () => {
    if (!setup) return;
    const hidden = setup.hidden_kinds;
    set({ hidden_kinds: hidden.includes(kind) ? hidden.filter((k) => k !== kind) : [...hidden, kind] });
  });
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => setup && set({ [r.dataset.key]: Number(r.value) }, true));
}
$("se-sound").addEventListener("change", () => {
  note("");
  if (setup) set({ sound: $("se-sound").value });
});
$("se-hear").addEventListener("click", async () => {
  const choice = (setup && setup.sound) || "none";
  if (await hearChoice(choice, CHIMES.gained)) note("");
  else note(soundVolume > 0 ? `Couldn't play ${choice}.` : "This widget is muted: its volume is at 0.");
});
$("se-reset").addEventListener("click", async () => {
  clearTimeout(timer);
  timer = null;
  const first = await invoke("reset_status_effects").catch(() => null);
  if (!first) return;
  setup = first;
  draw();
});

// Changed elsewhere (a setup shared in): as it is now.
tauri.event.listen("status-effects-setup", (e) => {
  if (!e.payload || timer || saving) return;
  setup = e.payload;
  GCKit.redraw(draw);
});
// The sounds there are, how loud, and whether they're on: again when a sound file is added or
// deleted or a volume changes, and (timer-settings) when alert sound is turned on or off.
function takeSounds(heard) {
  if (heard) sounds = heard;
  volumeFrom(sounds);
  // (By the slider: while it's in hand, it's newer than what was read.)
  hearAt(Number(volume.value));
}
async function loadSounds() {
  const heard = await invoke("sounds").catch(() => null);
  if (!heard) return;
  takeSounds(heard);
  GCKit.redraw(draw);
}
for (const event of ["sounds-changed", "timer-settings"]) tauri.event.listen(event, loadSounds);
// (The slider's left be while it's in hand: what changed elsewhere meanwhile, once it's let go.)
volume.addEventListener("blur", loadSounds);
Promise.all([invoke("status_effects_setup"), invoke("sounds").catch(() => null)])
  .then(([s, heard]) => {
    takeSounds(heard);
    setup = s;
    draw();
  })
  .catch(() => {});
