// The market pins widget's settings (marketpins.rs → market_pins_view), beside it while the
// overlay's arranged: what each row shows, the Kina row, how many rows, the alerts' flash
// and sound; the pins in their order (moved, or taken off); where the prices come from.
// Each change shows on the widget at once. Nothing here asks A2-Tracker anything.

let view = null;
let files = [];
let tab = "show";

function press(b, on) {
  b.setAttribute("aria-pressed", String(!!on));
}
function toggle(b, on) {
  press(b, on);
  b.textContent = on ? "[on]" : "[off]";
}

async function setLook(part) {
  if (!view) return;
  await invoke("set_market_pins_look", { look: { ...view.look, ...part } }).catch(() => {});
  await load();
}

async function act(cmd, args) {
  await invoke(cmd, args).catch(() => {});
  await load();
}

const alertText = (a) => [a.below != null ? `at or below ${kinaText(a.below)}` : null, a.above != null ? `at or above ${kinaText(a.above)}` : null].filter(Boolean).join(" · ");
const kinaText = (n) => Math.round(n).toLocaleString("en-US");

// A pin: its name, its alert, and buttons to move it or take it off.
function pinRow(p, i, n) {
  const row = el("div", "tp-row");
  const item = el("div", "tp-item on");
  const text = el("span", "tp-text");
  const name = p.name || `item ${p.item}`;
  text.append(el("span", "tp-name" + (p.grade_class ? ` grade-${p.grade_class.toLowerCase()} fs-grade` : ""), name));
  const a = (view.alerts || []).find((x) => x.item === p.item);
  text.append(el("span", "tp-meta", [`ID ${p.item}`, a ? `alert ${alertText(a)}` : null].filter(Boolean).join(" · ")));
  item.append(text);
  const up = el("button", "tp-bell on", "↑");
  up.type = "button";
  up.title = `Move ${name} up`;
  up.setAttribute("aria-label", `Move ${name} up`);
  up.disabled = i === 0;
  up.addEventListener("click", () => act("move_market_pin", { item: p.item, by: -1 }));
  const down = el("button", "tp-bell on", "↓");
  down.type = "button";
  down.title = `Move ${name} down`;
  down.setAttribute("aria-label", `Move ${name} down`);
  down.disabled = i === n - 1;
  down.addEventListener("click", () => act("move_market_pin", { item: p.item, by: 1 }));
  const off = el("button", "tp-bell on", "✕");
  off.type = "button";
  off.title = `Take ${name}'s pin off`;
  off.setAttribute("aria-label", `Take ${name}'s pin off`);
  off.addEventListener("click", () => act("set_market_pin", { item: p.item, on: false }));
  row.append(item, up, down, off);
  return row;
}

function fillSounds() {
  const sel = $("mps-sound");
  const choice = (view && view.look.sound_choice) || "chime";
  const options = [["chime", "chime"], ...files.map((f) => [f, f])];
  if (!options.some(([v]) => v === choice)) options.push([choice, choice]);
  const key = JSON.stringify(options);
  if (sel.dataset.key !== key) {
    sel.replaceChildren(
      ...options.map(([v, label]) => {
        const o = el("option", "", label);
        o.value = v;
        return o;
      }),
    );
    sel.dataset.key = key;
  }
  sel.value = choice;
}

function draw() {
  if (!view) return;
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  for (const t of document.querySelectorAll(".bs-toggle[data-look]")) toggle(t, view.look[t.dataset.look]);
  for (const b of $("mps-rows").children) press(b, String(view.look.rows) === b.dataset.v);
  fillSounds();
  $("mps-sound").closest(".bs-line").classList.toggle("off", !view.look.sound);
  const pins = view.pins || [];
  $("mps-pins").replaceChildren(...(pins.length ? pins.map((p, i) => pinRow(p, i, pins.length)) : [el("span", "bs-note", "nothing pinned yet")]));
  setText($("mps-pins-note"), `${pins.length} of ${view.pins_most} pinned. Pin an item with 📌 beside its star in the market window (its rows and an item's view); a pin asks nothing.`);
  setText($("mps-state"), !view.enabled ? "Market prices are off: the widget shows your pins by name only." : view.widget_on ? `↻ asks about ${view.world_name || (view.world != null ? `world ${view.world}` : "your world (not known yet)")}, the market window's world.` : "The widget is off (settings → overlay).");
}

async function load() {
  try {
    const [v, snd] = await Promise.all([invoke("market_pins_view"), invoke("sounds").catch(() => null)]);
    view = v;
    if (snd && Array.isArray(snd.files)) files = snd.files.map((f) => f.name);
  } catch {
    // Next time, then.
  }
  draw();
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
$("mps-sound").addEventListener("change", () => setLook({ sound_choice: $("mps-sound").value }));
$("mps-hear").addEventListener("click", () => hearChoice((view && view.look.sound_choice) || "chime", CHIMES.price));
$("mps-link").addEventListener("click", () => view && invoke("open_market_link", { url: view.link }).catch(() => {}));

// A pin or an alert changed in the market window, or the world: as it is now.
tauri.event.listen("market-pins", load);
tauri.event.listen("sounds-changed", load);
load();
