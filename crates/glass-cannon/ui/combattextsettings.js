// One combat text area's settings (combattext.rs → combat_text_setup; which area:
// combattextid.js), beside it while the overlay's arranged and in the launcher's Widgets
// page. Each change is saved and shows on the area at once (while it's arranged it runs
// sample numbers, and begins them again), and in the launcher on the stage at the top.

let view = null;
let tab = "motion";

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
    setText(document.querySelector(`.bs-value[data-for="${r.dataset.key}"]`), `${view[r.dataset.key]}${r.dataset.unit || "%"}`);
  }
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
for (const line of document.querySelectorAll(".bs-line[data-not]")) line.hidden = line.dataset.not.split(" ").includes(AREA);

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
$("cs-reset").addEventListener("click", async () => {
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
const stage = $("cs-stage");
const root = document.documentElement;
if (root.classList.contains("in-shell") && !root.classList.contains("popped")) {
  const preview = $("cs-preview");
  const tell = () => preview.contentWindow && preview.contentWindow.postMessage({ type: "gc-editing", on: !document.hidden }, "*");
  stage.hidden = false;
  preview.addEventListener("load", tell);
  document.addEventListener("visibilitychange", tell);
  preview.src = `combattext.html?area=${AREA}&bleed=120&preview=1`;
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
