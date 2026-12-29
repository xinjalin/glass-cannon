// The timer pins' settings (widgets.rs → timer_pins), beside them while the overlay's
// arranged and in the launcher's Widgets page: pin events and field bosses, the world boss
// train, and the look. Each change shows on the pins at once.

let view = null;
let region = "as";
let alerts = [];
let lead = 5;
let sound = true;
let bosses = [];
let tab = "pins";
// How often the player has changed the pins or the look, and the alerts: what was asked for
// before a change doesn't undo it when it comes after.
let changes = 0;
let rings = 0;

// A setting with no effect as things are: greyed and still, with why in a few words under its
// name (left out where the switch right over it says so), and in a sentence under the pointer.
function grey(line, why, few = "") {
  line.classList.toggle("off", !!why);
  for (const c of line.querySelectorAll("button, input")) c.disabled = !!why;
  const name = line.querySelector(".name");
  let said = name.querySelector(".why");
  if (!said) name.append((said = el("small", "why")));
  setText(said, few);
  said.hidden = !few;
  line.title = why ? `No effect: ${why}` : "";
}

async function setLook(patch, soon) {
  view.look = { ...view.look, ...patch };
  changes++;
  draw();
  clearTimeout(setLook.timer);
  const go = async () => {
    setLook.timer = null;
    // What comes back is taken only if nothing's changed here since it was sent.
    const sent = view.look;
    setLook.saving = (setLook.saving || 0) + 1;
    const saved = await invoke("set_pins_look", { look: sent }).catch(() => sent);
    setLook.saving--;
    if (view.look === sent) view.look = saved;
  };
  if (soon) setLook.timer = setTimeout(go, 150);
  else await go();
}

async function pin(id, on) {
  view.pins = on ? [...view.pins.filter((p) => p !== id), id] : view.pins.filter((p) => p !== id);
  changes++;
  draw();
  await invoke("set_timer_pinned", { id, on }).catch(() => {});
}

async function alert(id, on) {
  alerts = on ? [...alerts.filter((a) => a !== id), id] : alerts.filter((a) => a !== id);
  rings++;
  draw();
  await invoke("set_alert", { id, on }).catch(() => {});
}

// One event or field boss to pin: whether it's pinned, its icon and name (and level and
// place), and its alert (the bell, as in the world timers). `whole`: all that's known of it,
// for the pointer, as the row may cut it.
function choice(id, name, meta = "", whole = name) {
  const on = view.pins.includes(id);
  const b = el("button", "tp-item");
  b.type = "button";
  b.dataset.key = `pin ${id}`;
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? `${whole} is pinned · click to unpin` : `Pin ${whole}`;
  const ring = el("span", "tp-icon");
  ring.append(timerIcon(id));
  const text = el("span", "tp-text");
  text.append(el("span", "tp-name", name));
  if (meta) text.append(el("span", "tp-meta", meta));
  b.append(el("span", "gk-check"), ring, text);
  b.addEventListener("click", () => pin(id, !on));
  const ringing = alerts.includes(id);
  const bell = el("button", "tp-bell gk-btn square row quiet");
  bell.type = "button";
  bell.dataset.key = `bell ${id}`;
  bell.append(GCKit.icon("bell"));
  bell.setAttribute("aria-pressed", String(ringing));
  bell.setAttribute("aria-label", `Alert for ${name}`);
  bell.title = `Alert ${lead} min before ${name}, and as it starts${ringing ? " · click to stop" : ""}`;
  bell.addEventListener("click", () => alert(id, !ringing));
  const row = el("div", "tp-row");
  row.append(b, bell);
  return row;
}

function bossChoice(b) {
  const level = b.level ? `Level ${b.level}` : "";
  const name = b.name || `Field boss ${b.id}`;
  const about = [level, b.place, b.map_name].filter(Boolean).join(", ");
  return choice(`boss:${b.id}`, name, [level, b.place || b.map_name].filter(Boolean).join(", "), about ? `${name} (${about})` : name);
}

const list = (box, rows) => GCKit.keep(box, () => box.replaceChildren(...rows));

function draw() {
  if (!view) return;
  $("tp-error").hidden = true;
  document.querySelector(".bs-tabs").hidden = false;
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  const look = view.look;
  $("tp-train").setAttribute("aria-pressed", String(!!look.train));
  grey($("tp-train-line"), look.train ? "" : "the world boss train is off");
  if (document.activeElement !== $("tp-train-min")) $("tp-train-min").value = String(look.train_min);
  setText($("tp-train-value"), withinText(look.train_min));
  if (document.activeElement !== $("tp-within")) $("tp-within").value = String(look.within_min || 0);
  setText($("tp-within-value"), look.within_min ? withinText(look.within_min) : "Always");
  setText($("tp-alerts-note"), `The bell sets an alert on the meter, ${lead} min before and as it starts, ${sound ? "with a chime" : "without a sound (it's off)"}. Change that in the world timers' own settings.`);
  const { events } = regionEvents(region);
  list($("tp-events"), Object.keys(events).map((id) => choice(id, EVENTS[id] || id)));
  const known = [...bosses].sort((a, b) => (a.map_name || "").localeCompare(b.map_name || "") || (a.name || "").localeCompare(b.name || ""));
  list($("tp-bosses"), known.length ? known.map(bossChoice) : [el("p", "gk-note", "None yet: open the world map in game.")]);
  for (const c of document.querySelectorAll(".bs-choice[data-key]")) for (const b of c.children) b.setAttribute("aria-checked", String(look[c.dataset.key] === b.dataset.v));
  for (const t of document.querySelectorAll(".bs-toggle[data-key]")) t.setAttribute("aria-pressed", String(!!look[t.dataset.key]));
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    if (document.activeElement !== r) r.value = String(look[r.dataset.key]);
  }
  for (const v of document.querySelectorAll(".bs-value[data-for]")) setText(v, v.dataset.for === "icon_size" ? `${look.icon_size} px` : String(look[v.dataset.for]));
  // A setting the layout doesn't use.
  for (const line of document.querySelectorAll("[data-only]")) grey(line, ...(line.dataset.only === look.layout ? [""] : ["not with the pins as a list", "As icons only"]));
}

async function load() {
  const [asked, rung] = [changes, rings];
  try {
    const [v, s, b] = await Promise.all([invoke("timer_pins"), invoke("timer_settings"), invoke("field_bosses")]);
    if (!view || (asked === changes && !setLook.timer && !setLook.saving)) view = v;
    if (s) {
      region = s.region || region;
      if (rung === rings) alerts = s.alerts || alerts;
      lead = s.alert_lead_min || lead;
      sound = s.alert_sound !== false;
    }
    bosses = b || [];
  } catch {
    // Next time, then. With nothing read yet there's nothing to show but that.
    if (!view) {
      $("tp-error").hidden = false;
      for (const part of document.querySelectorAll(".bs-tabs, .bs-tab")) part.hidden = true;
    }
  }
  GCKit.redraw(draw);
}

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    draw();
  });
}
$("tp-train").addEventListener("click", () => view && setLook({ train: !view.look.train }));
$("tp-train-min").addEventListener("input", () => view && setLook({ train_min: Number($("tp-train-min").value) }, true));
$("tp-within").addEventListener("input", () => view && setLook({ within_min: Number($("tp-within").value) }, true));
for (const c of document.querySelectorAll(".bs-choice[data-key]")) {
  for (const b of c.children) b.addEventListener("click", () => view && setLook({ [c.dataset.key]: b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-key]")) {
  t.addEventListener("click", () => view && setLook({ [t.dataset.key]: !view.look[t.dataset.key] }));
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => view && setLook({ [r.dataset.key]: Number(r.value) }, true));
}
tauri.event.listen("timer-settings", () => load());
tauri.event.listen("timer-pins", (e) => {
  if (e.payload && view && !setLook.timer && !setLook.saving) {
    view = e.payload;
    GCKit.redraw(draw);
  }
});
load();
setInterval(() => {
  if (!document.hidden) load();
}, 30_000);
