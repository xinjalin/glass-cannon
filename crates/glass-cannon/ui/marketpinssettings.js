// The market pins widget's settings (marketpins.rs → market_pins_view), beside it while the
// overlay's arranged and in the launcher's Widgets page: what each row shows, the Kina row, how
// many rows, the alerts' flash and sound; the pins in their order (moved, or taken off); where
// the prices come from. Each change shows on the widget at once. Nothing here asks A2-Tracker
// anything.

let view = null;
let builtIn = [];
let files = [];
// Whether any alert sounds at all (Settings, Alerts).
let soundOn = true;
// How loud all of them are, and each widget's share, in percent: the app's last answer.
let loud = { volume: 100 };
let tab = "show";

// The widget's own volume, a share of the main one (theme.js saves it): a sound heard here is as
// loud as both make it, by what the slider says.
const volumes = [...document.querySelectorAll("input[data-volume]")].map((slider) => {
  const widget = slider.dataset.volume;
  const loudness = () => (soundVolume = (loud.volume / 100) * (Number(slider.value) / 100));
  const show = volumeSlider(slider, document.querySelector(`[data-volume-for="${widget}"]`), widget, () => {
    $("mps-unheard").hidden = true;
    loudness();
  });
  const drawVolume = () => {
    show(loud);
    loudness();
  };
  // (Changed elsewhere while it had the focus: as it is now.)
  slider.addEventListener("blur", drawVolume);
  return { slider, drawVolume };
});

async function setLook(part) {
  if (!view) return;
  await invoke("set_market_pins_look", { look: { ...view.look, ...part } }).catch(() => {});
  await load();
}

async function act(cmd, args) {
  await invoke(cmd, args).catch(() => {});
  await load();
}

const alertText = (a) => [a.below != null ? `at or below ${kinaText(a.below)}` : null, a.above != null ? `at or above ${kinaText(a.above)}` : null].filter(Boolean).join(", ");
const kinaText = (n) => Math.round(n).toLocaleString("en-US");

// A button of a pin's row: a sign, with what it does said.
function pinButton(p, sign, says, act) {
  const b = el("button", "gk-btn square row");
  b.type = "button";
  b.title = says;
  b.setAttribute("aria-label", says);
  b.dataset.key = `${sign}-${p.item}`;
  b.append(GCKit.icon(sign));
  b.addEventListener("click", act);
  return b;
}

// A pin: its name, its alert, and buttons to move it or take it off.
function pinRow(p, i, pins) {
  const row = el("div", "tp-row");
  const item = el("div", "tp-item");
  const text = el("span", "tp-text");
  const name = p.name || `Item ${p.item}`;
  const said = el("span", "tp-name" + (p.grade_class ? ` grade-${p.grade_class.toLowerCase()} fs-grade` : ""), name);
  said.title = `${name}, ID ${p.item}`;
  text.append(said);
  // Under it: its number, if another pin is called the same; its alert.
  const a = (view.alerts || []).find((x) => x.item === p.item);
  const twin = pins.some((x) => x !== p && x.name && x.name === p.name);
  if (twin) text.append(el("span", "tp-meta", `ID ${p.item}`));
  if (a) text.append(el("span", "tp-meta whole", `Alert ${alertText(a)}`));
  item.append(text);
  const move = (sign, other, by) => async () => {
    await act("move_market_pin", { item: p.item, by });
    // (At the end of the list the button pressed is off, and can't keep the keys: the other.)
    if (document.activeElement === document.body) $("mps-pins").querySelector(`[data-key="${other}-${p.item}"]`)?.focus({ preventScroll: true });
  };
  const up = pinButton(p, "up", `Move ${name} up`, move("up", "down", -1));
  up.disabled = i === 0;
  const down = pinButton(p, "down", `Move ${name} down`, move("down", "up", 1));
  down.disabled = i === pins.length - 1;
  row.append(item, up, down, pinButton(p, "cross", `Take ${name}'s pin off`, () => act("set_market_pin", { item: p.item, on: false })));
  return row;
}

// The sound a met alert plays: the chime, a built-in sound or one of your sound files.
function drawSound() {
  const sel = $("mps-sound");
  // (Not under an open list: it would close.)
  if (document.activeElement !== sel) fillSounds(sel, view.look.sound_choice || "chime", [["chime", "Chime"]], builtIn, files, false);
  sel.title = soundName();
  // Without the sound, which one and how loud do nothing.
  const off = !view.look.sound;
  sel.disabled = off;
  $("mps-hear").disabled = off;
  for (const { slider } of volumes) slider.disabled = off;
  for (const line of [sel, ...volumes.map((v) => v.slider)].map((c) => c.closest(".bs-line"))) {
    line.classList.toggle("off", off);
    line.title = off ? "No effect: the alerts' sound is off" : "";
  }
  $("mps-sound-off").hidden = soundOn;
}

// The name of the sound that's picked, whole.
function soundName() {
  const one = [...($("mps-sound").selectedOptions || [])][0];
  return one ? one.textContent : "";
}

function draw() {
  if (!view) return;
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  for (const t of document.querySelectorAll(".bs-toggle[data-look]")) t.setAttribute("aria-pressed", String(!!view.look[t.dataset.look]));
  for (const b of $("mps-rows").children) b.setAttribute("aria-checked", String(String(view.look.rows) === b.dataset.v));
  drawSound();
  const pins = view.pins || [];
  GCKit.keep($("mps-pins"), () => $("mps-pins").replaceChildren(...(pins.length ? pins.map(pinRow) : [el("p", "gk-note", "Nothing pinned yet.")])));
  setText($("mps-pins-note"), !pins.length ? "" : `${pins.length} of ${view.pins_most}, in the widget's order`);
  drawState();
}

// What the widget asks about as things are: with Prices; and that prices are off, in every tab.
function drawState() {
  const said = $("mps-state");
  said.className = `gk-state ${!view.enabled ? "warn" : view.widget_on ? "now" : ""}`;
  // (Prices on, but from another source than A2-Tracker, whose asks alone the widget shows.)
  const elsewhere = !view.enabled && view.switch_on === true;
  setText(said, elsewhere ? `This widget shows A2-Tracker's asks, and the Market page's prices are set to come from ${view.price_source_name || "elsewhere"}: your pins by name only.` : !view.enabled ? "Market prices are off in Settings, General: the widget shows your pins by name only." : view.widget_on ? `Its refresh button asks about ${view.world_name || (view.world != null ? `world ${view.world}` : "your world (not known yet)")}, the Market page's world.` : "The widget is off. Its switch is on the launcher's Widgets page and in the arrange menu.");
  $("mps-state-line").hidden = view.enabled && tab !== "about";
}

async function load() {
  try {
    const [v, snd] = await Promise.all([invoke("market_pins_view"), invoke("sounds").catch(() => null)]);
    view = v;
    if (snd && Array.isArray(snd.files)) {
      builtIn = snd.built_in || [];
      files = snd.files.map((f) => f.name);
      loud = snd;
      soundVolume = snd.volume / 100;
      for (const v of volumes) v.drawVolume();
      soundOn = snd.on !== false;
    }
  } catch {
    // Next time, then.
  }
  // (Not under a press: the pin's button would be another by the time it's let go.)
  GCKit.redraw(draw);
}

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    draw();
  });
}
for (const t of document.querySelectorAll(".bs-toggle[data-look]")) {
  t.addEventListener("click", () => view && setLook({ [t.dataset.look]: !view.look[t.dataset.look] }));
}
for (const b of $("mps-rows").children) b.addEventListener("click", () => setLook({ rows: Number(b.dataset.v) }));
$("mps-sound").addEventListener("change", () => {
  $("mps-sound").blur();
  $("mps-unheard").hidden = true;
  setLook({ sound_choice: $("mps-sound").value });
});
$("mps-hear").addEventListener("click", async () => {
  const heard = await hearChoice((view && view.look.sound_choice) || "chime", CHIMES.price);
  $("mps-unheard").hidden = !!heard;
  if (!heard) setText($("mps-unheard-said"), soundVolume ? `Couldn't play ${soundName() || "it"}.` : "This widget is muted: its volume is at 0.");
});
$("mps-link").addEventListener("click", () => view && invoke("open_market_link", { url: view.link }).catch(() => {}));

// A pin or an alert changed in the market window, or the world: as it is now.
tauri.event.listen("market-pins", load);
tauri.event.listen("sounds-changed", load);
// The widget's switch (the arrange menu, the Widgets page) is beside this page: it says so too.
tauri.event.listen("hud-widgets", load);
load();
