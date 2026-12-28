// The attack direction widget's settings (attackdirection.rs → attack_direction_setup),
// beside it while the overlay's arranged. Each change is saved and shows on the widget at
// once; a word a moment after you stop typing it.

// The colours a word can have: the theme's own (attackdirection.css has what each is).
const TONES = { good: "good (the theme's green)", warn: "warning (the theme's yellow)", bad: "bad (the theme's red)", accent: "the theme's accent", plain: "plain text" };
const TYPED_MS = 300;

let view = null;
// Words typed and not saved yet, by setting.
let typed = {};
let typing = 0;

async function change(what) {
  try {
    view = await invoke("set_attack_direction", { change: what });
  } catch {
    // As it was, then.
  }
  draw();
}

function saveTyped() {
  clearTimeout(typing);
  typing = 0;
  if (!Object.keys(typed).length) return;
  const words = typed;
  typed = {};
  change(words);
}

function draw() {
  if (!view) return;
  for (const line of document.querySelectorAll(".ad-line")) line.classList.toggle("off", !view[line.dataset.direction]);
  for (const i of document.querySelectorAll("input[data-word]")) {
    // (Not one being typed in, or with something typed on its way.)
    if (document.activeElement !== i && !(i.dataset.word in typed)) i.value = view[i.dataset.word];
  }
  for (const s of document.querySelectorAll("[data-tone-of]")) {
    for (const b of s.children) b.setAttribute("aria-pressed", String(view[s.dataset.toneOf] === b.dataset.tone));
  }
  for (const b of document.querySelectorAll("[data-toggle]")) {
    const on = !!view[b.dataset.toggle];
    b.setAttribute("aria-pressed", String(on));
    setText(b, on ? "[on]" : "[off]");
  }
  for (const r of document.querySelectorAll("input[data-key]")) {
    // (Not while it's being dragged: the answer to an earlier step would pull it back.)
    if (document.activeElement !== r) r.value = view[r.dataset.key];
    setText(document.querySelector(`.bs-value[data-for="${r.dataset.key}"]`), `${view[r.dataset.key]}${r.dataset.unit}`);
  }
}

for (const s of document.querySelectorAll("[data-tone-of]")) {
  s.append(
    ...Object.entries(TONES).map(([tone, name]) => {
      const b = el("button", "bs-swatch");
      b.type = "button";
      b.dataset.tone = tone;
      b.title = name;
      b.setAttribute("aria-label", name);
      b.addEventListener("click", () => change({ [s.dataset.toneOf]: tone }));
      return b;
    }),
  );
}
for (const i of document.querySelectorAll("input[data-word]")) {
  i.addEventListener("input", () => {
    typed[i.dataset.word] = i.value;
    clearTimeout(typing);
    typing = setTimeout(saveTyped, TYPED_MS);
  });
  // Done with it (Enter, or gone to something else): saved now, and shown as it was kept.
  i.addEventListener("keydown", (e) => {
    if (e.key === "Enter") i.blur();
  });
  i.addEventListener("blur", () => {
    // (With something to save, the answer to it is drawn: until then it'd be the old word.)
    if (Object.keys(typed).length) saveTyped();
    else draw();
  });
}
for (const b of document.querySelectorAll("[data-toggle]")) {
  b.addEventListener("click", () => view && change({ [b.dataset.toggle]: !view[b.dataset.toggle] }));
}
for (const r of document.querySelectorAll("input[data-key]")) {
  r.addEventListener("input", () => change({ [r.dataset.key]: Number(r.value) }));
}
$("ad-reset").addEventListener("click", async () => {
  clearTimeout(typing);
  typed = {};
  try {
    view = await invoke("reset_attack_direction");
  } catch {
    // As it was, then.
  }
  draw();
});
// Changed elsewhere (a setup shared in): as it is now.
tauri.event.listen("attack-direction-setup", (e) => {
  if (!e.payload) return;
  view = e.payload;
  draw();
});
invoke("attack_direction_setup")
  .then((v) => {
    view = v;
    draw();
  })
  .catch(() => {});
