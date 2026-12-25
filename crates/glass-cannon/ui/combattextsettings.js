// One combat text area's settings (combattext.rs → combat_text_setup; which area:
// combattextid.js), beside it while the overlay's arranged. Each change is saved and shows
// on the area at once (it runs sample numbers meanwhile, and begins them again).

let view = null;
let tab = "motion";

// What the area shows, in a line under the tabs.
const WHAT = {
  dealt: "The damage you and your summons deal.",
  taken: "The damage you take.",
  healed: "The healing you get, your own and other players'.",
  heals: "The healing you give other players.",
};
// The colours to pick from, beside the area's own and one of your choosing.
const NAMED = { white: "#f4f4f4", gold: "#ffd76a", amber: "#f1c073", red: "#ff7a70", rose: "#f2a8a4", green: "#8fe9ad", blue: "#8cc4ff", lavender: "#c8b4f7" };

function press(b, on) {
  b.setAttribute("aria-pressed", String(!!on));
}
function toggle(b, on) {
  press(b, on);
  b.textContent = on ? "[on]" : "[off]";
}

// A setting's name as the app takes a change of it (crit_pop → critPop).
const camel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

async function change(what) {
  const args = Object.fromEntries(Object.entries(what).map(([k, v]) => [camel(k), v]));
  try {
    view = await invoke("set_combat_text", { area: AREA, change: args });
  } catch {
    // As it was, then.
  }
  draw();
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
    const own = el("button", "", "[own]");
    own.type = "button";
    own.title = "The area's own colour";
    press(own, !now);
    own.addEventListener("click", () => change({ [field]: "" }));
    const kids = [own];
    for (const [name, hex] of Object.entries(NAMED)) {
      const b = el("button", "bs-swatch");
      b.type = "button";
      b.title = name;
      b.style.setProperty("--swatch", hex);
      press(b, now === hex);
      b.addEventListener("click", () => change({ [field]: hex }));
      kids.push(b);
    }
    const picked = !!now && !Object.values(NAMED).includes(now);
    const custom = el("button", `bs-swatch custom${picked ? " picked" : ""}`);
    custom.type = "button";
    if (picked) custom.style.setProperty("--swatch", now);
    custom.title = picked ? `${now} · click to pick another` : "Pick any colour";
    press(custom, picked);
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
    sw.replaceChildren(...kids);
  }
}

function draw() {
  for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll(".bs-tab")) s.hidden = s.dataset.tab !== tab;
  setText($("cs-what"), WHAT[AREA]);
  if (!view) return;
  for (const c of document.querySelectorAll(".bs-choice[data-choice]")) {
    for (const b of c.children) press(b, String(view[c.dataset.choice]) === b.dataset.v);
  }
  for (const t of document.querySelectorAll(".bs-toggle[data-toggle]")) toggle(t, view[t.dataset.toggle]);
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    // (Not while it's being dragged: the answer to an earlier step would pull it back.)
    if (document.activeElement !== r) r.value = view[r.dataset.key];
    setText(document.querySelector(`.bs-value[data-for="${r.dataset.key}"]`), `${view[r.dataset.key]}${r.dataset.unit || "%"}`);
  }
  // A setting with no effect as the area is: greyed.
  // (The arc's side: with crits in a column of their own, each column bows away from the other.)
  for (const line of document.querySelectorAll(".bs-line[data-only]")) line.classList.toggle("off", view.motion !== line.dataset.only || view.crits !== "inline");
  for (const line of document.querySelectorAll(".bs-line[data-split]")) line.classList.toggle("off", view.crits === "inline");
  for (const line of document.querySelectorAll(".bs-line[data-not-motion]")) line.classList.toggle("off", view.motion === line.dataset.notMotion);
  for (const line of document.querySelectorAll(".bs-line[data-not]")) line.hidden = line.dataset.not.split(" ").includes(AREA);
  setText($("cs-who-label"), AREA === "heals" ? "who you healed" : AREA === "healed" ? "who healed you" : AREA === "taken" ? "who hit you (a player)" : "who you hit (a player)");
  setText($("cs-note"), AREA === "healed" || AREA === "heals" ? "A heal counts what it restored: healing someone at full HP shows nothing." : "");
  drawColours();
}

for (const b of document.querySelectorAll(".bs-tabs [data-tab]")) {
  b.addEventListener("click", () => {
    tab = b.dataset.tab;
    draw();
  });
}
for (const c of document.querySelectorAll(".bs-choice[data-choice]")) {
  const key = c.dataset.choice;
  for (const b of c.children) b.addEventListener("click", () => change({ [key]: key === "minimum" ? Number(b.dataset.v) : b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-toggle]")) {
  t.addEventListener("click", () => view && change({ [t.dataset.toggle]: !view[t.dataset.toggle] }));
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => change({ [r.dataset.key]: Number(r.value) }));
}
$("cs-reset").addEventListener("click", async () => {
  try {
    view = await invoke("reset_combat_text", { area: AREA });
  } catch {
    // As it was, then.
  }
  draw();
});
// Changed elsewhere (a setup shared in): as it is now.
tauri.event.listen("combat-text-setup", (e) => {
  if (!e.payload || e.payload.area !== AREA) return;
  view = e.payload;
  draw();
});
invoke("combat_text_setup", { area: AREA })
  .then((v) => {
    view = v;
    draw();
  })
  .catch(() => {});
draw();
