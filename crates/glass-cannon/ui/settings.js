// Glass Cannon settings, in tabs (appearance, overlay, alerts, keybinds, general), with a fuzzy
// search over all of them. A widget's own settings are in the same page, and show only in its
// frame (framemode.js): in the launcher's Widgets page, and beside the widget on the overlay.

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;

const $ = (id) => document.getElementById(id);
const FONT_MIN = 10;
const FONT_MAX = 18;
const OPACITY_MIN = 0;
const OPACITY_MAX = 100;
const OPACITY_STEP = 5;

const SCOPE_HINTS = {
  mine: "Just you: your damage on the targets you hit",
  party: "Your party's targets, and only your party's damage",
  everyone: "Every player fighting nearby",
};

let state = null;
// The font that's two, and comes first: the launcher's own, one for words and one for figures.
const BOTH_FONTS = "Launcher";
const BUILT_IN_FONT = "Cascadia Mono"; // saved as ""

function setCheck(id, check) {
  const row = $(id);
  row.classList.remove("ok", "warn", "bad");
  row.classList.add(check.level);
  const value = row.querySelector(".value");
  value.textContent = check.text;
  value.title = check.text;
}

// (A switch is drawn by its row's aria-pressed: the word in it isn't seen.)
function setToggle(id, on) {
  $(id).setAttribute("aria-pressed", String(on));
  $(id).querySelector(".state").textContent = on ? "on" : "off";
}

// A tab with nothing left but widget settings (those are on the overlay now) has no button.
function hideEmptyTabs() {
  if (typeof FRAME !== "undefined" && FRAME) return;
  for (const b of document.querySelectorAll("#tabs [data-tab]")) {
    const panel = document.getElementById(`tab-${b.dataset.tab}`);
    const boxes = panel ? [...panel.querySelectorAll(".box")] : [];
    b.hidden = boxes.length > 0 && boxes.every((x) => x.hasAttribute("data-for"));
  }
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// (What the app says of itself begins small, and may be all of a line here.)
const cap = (text) => String(text ?? "").replace(/^./, (c) => c.toUpperCase());

// A line at the foot of the page. `kind`: "ok", "error", or neither.
function say(text, kind = "") {
  const how = { ok: " gk-state ok", error: " bad gk-state bad" }[kind] || "";
  $("message").className = `message gk-said${how}`;
  $("message").textContent = cap(text);
}

// What the picked one of a box of tiles is, under it: its title.
function sayPicked(box) {
  const on = box.querySelector('[aria-checked="true"]');
  const line = box.parentElement.querySelector(".st-picked");
  if (line) setText(line, on ? on.title : "");
}

// The meter's look on the box beside the themes, as it's saved: its colours, its glass (its own, or
// the overall one), font, edge and bars, by the same sums as the overlay's own pages (theme.js),
// which put them on the page and here on the box alone. (The page itself has the launcher's.) Its
// rows are always blocks: with another row style it says so.
let previewed = "";
const PREVIEW_VARS = [...PART_VARS, "--bar", "--bar-ink"];
function drawPreview(a) {
  const key = JSON.stringify(a);
  if (key === previewed) return;
  previewed = key;
  const box = $("preview");
  const own = isHexColor(a.theme);
  const glass = glassOf(a, "meter");
  // (The light theme on clear glass turns to its dark side, as the widgets do.)
  const theme = turnsDark(a, glass) ? DARK_SIDE[a.theme] : a.theme;
  box.dataset.theme = own ? "custom" : theme;
  box.dataset.own = ownParts(a, box.dataset.theme);
  box.dataset.backdrop = glass;
  box.dataset.highlight = a.highlight;
  box.classList.toggle("fill-tint", !!a.fill_tint);
  box.classList.toggle("thin-fill", !!a.fill_tint && a.opacity < 50);
  box.dataset.bars = isHexColor(a.bar_color) ? "custom" : a.bar_color;
  for (const v of PREVIEW_VARS) box.style.removeProperty(v);
  if (own) customTheme(box, a.theme);
  applyParts(box, a);
  if (isHexColor(a.bar_color)) {
    box.style.setProperty("--bar", a.bar_color);
    box.style.setProperty("--bar-ink", inkOn(a.bar_color));
  }
  box.style.setProperty("--alpha", (a.opacity / 100).toFixed(2));
  // The launcher's two are this page's own (settings.css has which is where). Any other is one
  // font for all of it. (A name with anything of CSS in it isn't a font's: as theme.js has it.)
  const both = a.font === BOTH_FONTS;
  box.dataset.font = both ? "launcher" : "own";
  box.style.setProperty("--mono", both ? "var(--sans)" : `${a.font && !/["'\\;{}<>]/.test(a.font) ? `"${a.font}", ` : ""}"Cascadia Mono", "Cascadia Code", Consolas, monospace`);
  applyText(box, a);
  const style = a.row_style || "blocks";
  const other = style === "blocks" ? null : document.querySelector(`[data-row-style-choice="${style}"]`);
  $("preview-note").hidden = !other;
  setText($("preview-note"), other ? `Drawn as Blocks. Your rows: ${other.textContent.trim()}` : "");
  // What says "the theme's" beside a colour has this theme's now.
  if (vitals) drawArcColours(vitals.colours || {});
  if (castBar) drawCastColour(castBar.colour);
}
// The overlay theme's own fill, which a cast has till it's given a colour (castbar.js, panel.css).
// Off the preview: the page's own colours are the launcher's, and not even set at first.
function themeFill() {
  const css = getComputedStyle($("preview"));
  return ["--accent-fill", "--accent"].map((v) => css.getPropertyValue(v).trim()).find(isHexColor) || "#f2a8a4";
}

function drawAppearance(a) {
  // While a colour is being picked, what's saved may be a moment behind the picker.
  if (picking && picking.changed) a = { ...a, [picking.field]: pickedValue() };
  applyAppearance(a);
  drawPreview(a);
  for (const b of document.querySelectorAll("[data-theme-choice]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.themeChoice === a.theme));
  }
  for (const b of document.querySelectorAll("[data-highlight-choice]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.highlightChoice === a.highlight));
  }
  for (const b of document.querySelectorAll("[data-bar-choice]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.barChoice === a.bar_color));
  }
  drawCustom(document.querySelector("[data-theme-custom]"), a.theme);
  drawParts(a);
  drawCustom(document.querySelector("[data-bar-custom]"), a.bar_color);
  for (const b of document.querySelectorAll("[data-backdrop-choice]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.backdropChoice === a.backdrop));
  }
  $("font-value").textContent = `${a.font_size} px`;
  $("font-name").textContent = a.font || BUILT_IN_FONT;
  $("font-down").disabled = a.font_size <= FONT_MIN;
  $("font-up").disabled = a.font_size >= FONT_MAX;
  // "clear" has no tint to adjust, unless a widget has a glass of its own that does.
  const clear = a.backdrop === "clear" && Object.values(a.glass || {}).every((g) => g === "clear");
  $("opacity-value").textContent = clear ? "None" : `${a.opacity}%`;
  $("opacity-down").disabled = clear || a.opacity <= OPACITY_MIN;
  $("opacity-up").disabled = clear || a.opacity >= OPACITY_MAX;
  drawClassColours(a.class_palette || {});
  drawTextStyle(a);
  setToggle("info-bar", a.info_bar);
  setToggle("quiet-notes", a.quiet_notes);
  setToggle("show-cp", a.combat_power !== false);
  setToggle("show-odyle", a.odyle !== false);
  setToggle("fill-tint", !!a.fill_tint);
  setToggle("row-motion", a.row_motion !== false);
  for (const b of document.querySelectorAll("[data-row-style-choice]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.rowStyleChoice === (a.row_style || "blocks")));
  }
  sayPicked(document.querySelector("[data-row-style-choice]").parentElement);
  drawOwnGlass(a);
  drawColumns(a);
  drawNames(a);
}

// How many widgets have a glass of their own (each beside its settings), and one button that
// has them all follow the overall one again.
const ownGlass = (a) => Object.keys((a && a.glass) || {});
function drawOwnGlass(a) {
  const n = ownGlass(a).length;
  $("own-glass").hidden = !n;
  // (The meter's own is said: it's the one the preview has.)
  const meter = !!(a.glass && a.glass.meter);
  if (n) setText($("own-glass-count"), n === 1 ? `${meter ? "The meter" : "1 widget"} has its own glass${meter ? ", as in the picture" : ""}` : `${n} widgets have their own glass${meter ? ", the meter among them" : ""}`);
}

function drawScope(scope, partySize, auto) {
  for (const b of document.querySelectorAll("[data-scope-choice]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(auto ? b.dataset.scopeChoice === "auto" : b.dataset.scopeChoice === scope));
  }
  let hint = SCOPE_HINTS[scope] || "";
  if (auto) {
    hint = partySize > 1 ? `Follows your party: now your party of ${partySize}` : "Follows your party: now just you, as you're not in one";
  } else if (scope === "party") {
    hint += partySize > 1 ? ` (${partySize} in it now)` : " (you're not in one now)";
  }
  $("scope-hint").textContent = hint;
}

// What the message line says of the settings that couldn't be read: it goes once they are (what
// was said since stays).
let unread = "";
async function refresh() {
  try {
    state = await invoke("settings_status");
    if (unread && $("message").textContent === unread) say("");
    unread = "";
    $("version").textContent = `v${state.version}`;
    setCheck("check-npcap", state.npcap);
    setCheck("check-data", state.data);
    setCheck("check-details", state.details);
    markGeneral();
    drawAppearance(state.appearance);
    drawScope(state.scope, state.party_size, state.auto_scope);
    for (const b of document.querySelectorAll("[data-refresh-choice]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(Number(b.dataset.refreshChoice) === state.refresh_ms));
    }
    setToggle("record", state.record);
    setToggle("boss-hp", state.boss_hp);
    setToggle("boss-casts", state.boss_casts);
    setToggle("boss-mechanics", state.boss_mechanics);
    setToggle("boss-on-you", state.boss_on_you);
    drawBossTimers(state.boss_timers);
    setToggle("cubes-need-key", state.cubes_need_key);
    // How many keys the game has said you have; not known when you logged in before
    // Glass Cannon started.
    $("cube-keys-note").textContent =
        state.cube_keys == null
          ? "Your keys aren't known yet: the game lists your bag as you log in, so log in with Glass Cannon running. Until then cubes are announced as usual."
          : state.cube_keys === 0
            ? `You have no keys.${state.cubes_need_key ? " Cubes aren't announced until you have one." : ""}`
            : `You have ${state.cube_keys} ${state.cube_keys === 1 ? "key" : "keys"}.`;
    setToggle("pet-souls", state.pet_souls);
    setToggle("alert-sound", state.alert_sound);
    setToggle("close-with-game", state.close_with_game);
    drawStart();
    setToggle("hide-for-menus", state.hide_for_menus);
    setToggle("hide-for-arena", state.hide_for_arena);
    setToggle("hide-for-loading", state.hide_for_loading);
    setToggle("click-through", state.click_through);
    setToggle("meter-fit", state.meter_fit);
    setToggle("black-market-auto", state.black_market_auto);
    setToggle("inspect-lookups", state.inspect_lookups);
    setToggle("inspect-own", state.inspect_own);
    setToggle("inspect-ahead", state.inspect_ahead);
    setToggle("legion-lookups", state.legion_lookups);
    setToggle("battle-lookups", state.battle_lookups);
    setToggle("search-lookups", state.search_lookups);
    setToggle("market-prices", state.market_prices);
    setToggle("update-lookups", state.update_lookups);
    setToggle("faction-artifacts", state.faction_artifacts);
    setToggle("checklist-daily", state.checklist_daily);
    setToggle("invasion-from-game", state.invasion_from_game);
    for (const b of document.querySelectorAll("[data-legion-members]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset.legionMembers === state.legion_members));
    }
    drawMarketFrom();
    for (const b of document.querySelectorAll("[data-inspect-grades]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset.inspectGrades === state.inspect_grades));
    }
    for (const b of document.querySelectorAll("[data-inspect-grading]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset.inspectGrading === state.inspect_grading));
    }
    for (const b of document.querySelectorAll("[data-history-keep]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(Number(b.dataset.historyKeep) === state.history_keep));
    }
    for (const b of document.querySelectorAll("[data-party-sort]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset.partySort === state.party_sort));
    }
    // The last checks, on hover: how X-like and arrow-like the top-right corner was with the
    // cursor up.
    const menuBtn = $("hide-for-menus");
    if (!menuBtn.dataset.text) menuBtn.dataset.text = menuBtn.title;
    // And what the last look for a window (Attendance…) made of the top of the screen.
    const win = state.window_look;
    const winText = !win
      ? ""
      : win.found
        ? "a window's close X on its title bar"
        : win.ran_out
          ? "ran out of time"
          : !win.marks
            ? "no X-like mark"
            : `${win.marks} X-like ${win.marks === 1 ? "mark" : "marks"}, none on a title bar` +
              (win.edges ? ` (the nearest: edges ${win.edges[0]}% and ${win.edges[1]}% straight, ${win.edges[2]}% of it under our widgets; needs 90% and 70%)` : " (no edge long enough could be seen)");
    menuBtn.title =
      menuBtn.dataset.text +
      (state.menu_checks && state.menu_checks.length
        ? `\n\nLast checks (X from ${state.menu_share[0]}, arrow from ${state.menu_share[1]}): ${state.menu_checks.map(([x, a]) => `X ${x} / arrow ${a}`).join(" · ")}`
        : "") +
      (winText ? `\n\nLast look for a window: ${winText}` : "");
    drawHotkeys();
    $("arrange-overlay").querySelector(".state").textContent = state.arranging ? "Done" : "Arrange";
    $("arrange-overlay").setAttribute("aria-pressed", String(state.arranging));
    for (const b of document.querySelectorAll("[data-widget]")) {
      const on = state.widgets.includes(b.dataset.widget);
      b.setAttribute("aria-pressed", String(on));
      b.querySelector(".state").textContent = on ? "on" : "off";
    }
    for (const b of document.querySelectorAll("[data-region-choice]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset.regionChoice === state.timer_region));
    }
    for (const b of document.querySelectorAll("[data-lead-choice]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(Number(b.dataset.leadChoice) === state.alert_lead_min));
    }
    for (const b of document.querySelectorAll("[data-fade-choice]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(Number(b.dataset.fadeChoice) === state.hide_after_s));
    }
    for (const b of document.querySelectorAll("[data-launcher-close]")) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset.launcherClose === state.launcher_close));
    }
    for (const b of document.querySelectorAll("[data-meter-fade]")) {
      b.setAttribute("role", "radio");
      const own = state.meter_hide_after_s;
      b.setAttribute("aria-checked", String(b.dataset.meterFade === "same" ? own == null : Number(b.dataset.meterFade) === own));
    }
    // Capture is already running, so a changed choice applies next time.
    const pending = state.record !== state.recording_now;
    $("record-hint").textContent = pending
      ? `Applies next time you open the meter (now ${state.recording_now ? "recording" : "not recording"})`
      : "Saves packets to the captures folder";
    $("record-hint").className = pending ? "hint gk-note warn" : "hint gk-note";
  } catch (e) {
    unread = cap(String(e));
    say(unread, "error");
  }
}

// Appearance changes are sent one after another, so a later one is never overtaken by an
// earlier one still on its way (the app may run two at once).
let appearanceQueue = Promise.resolve();
const queueAppearance = (command, change) => queueLook(command, { change });
function queueLook(command, args) {
  appearanceQueue = appearanceQueue.then(async () => {
    try {
      const a = await invoke(command, args);
      if (state) state.appearance = a;
      drawAppearance(a);
    } catch (e) {
      say(String(e), "error");
    }
  });
  return appearanceQueue;
}

// Changes apply at once here; the overlay picks them up on its next refresh.
function setAppearance(change) {
  return queueAppearance("set_appearance", change);
}

for (const b of document.querySelectorAll("[data-theme-choice]")) {
  b.addEventListener("click", () => setAppearance({ theme: b.dataset.themeChoice }));
}
$("parts-reset").addEventListener("click", () => setAppearance(Object.fromEntries(PARTS.map(([, , key]) => [key, "theme"]))));
for (const b of document.querySelectorAll("[data-highlight-choice]")) {
  b.addEventListener("click", () => setAppearance({ highlight: b.dataset.highlightChoice }));
}
for (const b of document.querySelectorAll("[data-backdrop-choice]")) {
  b.addEventListener("click", () => setAppearance({ backdrop: b.dataset.backdropChoice }));
}
$("own-glass-reset").addEventListener("click", () => {
  for (const name of ownGlass(state && state.appearance)) queueLook("set_widget_glass", { name, glass: null });
});
$("font-down").addEventListener("click", () => setAppearance({ fontSize: state.appearance.font_size - 1 }));
$("font-up").addEventListener("click", () => setAppearance({ fontSize: state.appearance.font_size + 1 }));
// The tint moves in steps of 5, snapping to them first (the default is 62), within 0-100.
$("opacity-down").addEventListener("click", () => {
  const o = state.appearance.opacity;
  setAppearance({ opacity: Math.max(OPACITY_MIN, Math.ceil(o / OPACITY_STEP) * OPACITY_STEP - OPACITY_STEP) });
});
$("opacity-up").addEventListener("click", () => {
  const o = state.appearance.opacity;
  setAppearance({ opacity: Math.min(OPACITY_MAX, Math.floor(o / OPACITY_STEP) * OPACITY_STEP + OPACITY_STEP) });
});
// The last swatch of each row: a colour of your own, picked in the system's colour dialog.
// Each class's colour (wherever class colours show: the meter's rows with class bars, the
// party frames…): the built-in one, or one picked; Reset puts the built-in ones back.
const CLASSES = [
  [11, "Gladiator", "#f2b27c"],
  [12, "Templar", "#f2908a"],
  [13, "Assassin", "#c6a9f4"],
  [14, "Ranger", "#8fd0f2"],
  [15, "Sorcerer", "#8fe0c4"],
  [16, "Elementalist", "#f3a6d1"],
  [17, "Cleric", "#e8dd8c"],
  [18, "Chanter", "#abe39c"],
  [19, "Brawler", "#f6aa6e"],
];

// A colour picker's colour, saved as it's picked: the picker's "change" doesn't always come
// when it's closed, so each pick ("input") is saved a moment after it's made, and on
// "change" at once. While it's being picked the page's redraws leave it be (`picking`):
// putting the saved colour back into it lost the pick.
function savePicks(input, save) {
  let timer = null;
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    save(input.value);
  };
  input.addEventListener("input", () => {
    input.dataset.picking = "1";
    clearTimeout(timer);
    timer = setTimeout(flush, PICK_SAVE_MS);
  });
  input.addEventListener("change", () => {
    flush();
    delete input.dataset.picking;
  });
  input.addEventListener("blur", () => delete input.dataset.picking);
}

// Sets a picker's colour, unless it's being picked.
function showPicked(input, colour) {
  if (input.value !== colour && !input.dataset.picking) input.value = colour;
}

// The swatches are made once and then only updated in place: making them again replaces
// the colour inputs, which closes a picker that's open (and the settings refresh every
// few seconds).
let classPalette = {};
let classSwatches = null;

// A colour with its name beside it, the whole of it a button that opens the picker.
function makeNamed(name, label, save) {
  const b = el("button", "st-colour");
  b.type = "button";
  const input = el("input");
  input.type = "color";
  input.tabIndex = -1;
  input.setAttribute("aria-label", label);
  // Picked (the picker closes with it): saved.
  savePicks(input, save);
  b.append(el("span", "st-colour-face"), el("span", "gk-cut", name), input);
  b.addEventListener("click", () => {
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  });
  return { b, input };
}
// The button after them that takes yours away again.
function makeReset(text, title, act) {
  const reset = el("button", "gk-btn small st-colours-reset", text);
  reset.type = "button";
  reset.title = title;
  reset.addEventListener("click", act);
  return reset;
}

function makeClassColours() {
  const items = CLASSES.map(([code, name]) => ({ code, name, ...makeNamed(name, `${name}'s colour`, (colour) => setAppearance({ classPalette: { ...classPalette, [code]: colour } })) }));
  const reset = makeReset("Reset", "Every class back to its built-in colour", () => setAppearance({ classPalette: {} }));
  $("class-colours").replaceChildren(...items.map((i) => i.b), reset);
  return { items, reset };
}

function drawClassColours(palette) {
  classPalette = palette;
  if (!classSwatches) classSwatches = makeClassColours();
  for (const { code, name, b, input } of classSwatches.items) {
    const builtIn = CLASSES.find(([c]) => c === code)[2];
    const own = isHexColor(palette[code]);
    const colour = own ? palette[code] : builtIn;
    b.style.setProperty("--swatch", colour);
    b.classList.toggle("yours", own);
    b.title = `${name}: ${colour}${own ? " (yours)" : ""} · click to pick another colour`;
    showPicked(input, colour);
  }
  classSwatches.reset.hidden = !Object.keys(palette).length;
}

// The text's colour and its edge's colour: preset swatches and one to pick. Made once and
// updated in place (making them again closes a picker that's open).
const TEXT_COLOURS = [
  ["white", "#ffffff"],
  ["yellow", "#ffe066"],
  ["cyan", "#7fe3ff"],
  ["green", "#9be89b"],
  ["rose", "#f7b6b0"],
  ["grey", "#c8c8c8"],
];
const EDGE_COLOURS = [
  ["black", "#000000"],
  ["dark grey", "#333333"],
  ["white", "#ffffff"],
  ["navy", "#10204a"],
];
const TEXT_OP = { min: 40, max: 100, step: 10 };
// The theme's parts (settings → colours), each with a few colours from the palettes.
const PARTS = [
  ["background", "background_color", "backgroundColor", [["carbon black", "#191716"], ["ink black", "#01161e"], ["space indigo", "#1e2749"], ["jet black", "#30343f"], ["deep navy", "#0c1821"], ["midnight", "#070b18"]]],
  ["accent", "accent_color", "accentColor", [["mint", "#aee7d2"], ["scarlet", "#ff4d3d"], ["ash grey", "#aec3b0"], ["periwinkle", "#e4d9ff"], ["teal", "#76ada3"], ["crest gold", "#e9bf55"]]],
  ["numbers", "number_color", "numberColor", [["powder petal", "#ecded5"], ["beige", "#eff6e0"], ["ghost white", "#fafaff"], ["light teal", "#bbe4df"], ["sky", "#9fc3dd"], ["crystal blue", "#7fc4ff"]]],
  ["lines", "line_color", "lineColor", [["charcoal", "#7d8186"], ["air force blue", "#598392"], ["teal", "#76ada3"], ["indigo", "#8e94d6"], ["grey", "#707175"], ["old gold", "#b08d3c"]]],
  ["fills", "fill_color", "fillColor", [["mint", "#aee7d2"], ["scarlet", "#ff311f"], ["dark teal", "#124559"], ["periwinkle", "#e4d9ff"], ["twilight indigo", "#273469"], ["gold", "#e0b043"]]],
  // What a state is drawn in. (The first of each: a set of three that stay apart with red-green
  // colour blindness, the blue deep enough not to be Tier 1's or Seafoam's Numbers. All of them are
  // light enough to be drawn as they are on dark glass.)
  ["good", "ok_color", "okColor", [["blue, for colour blindness", "#4490ff"], ["green", "#5fe08a"], ["mint", "#8ff0c8"], ["lime", "#b9f05e"], ["teal", "#5ee1d2"], ["white", "#ffffff"]]],
  ["warning", "warn_color", "warnColor", [["orange, for colour blindness", "#ffae3d"], ["yellow", "#ffe14d"], ["gold", "#f1c34f"], ["peach", "#ffc09a"], ["citron", "#d9ee5a"], ["pink", "#ffa8c5"]]],
  ["danger", "bad_color", "badColor", [["magenta, for colour blindness", "#f14ba1"], ["red", "#ff5c5c"], ["scarlet", "#ff6a45"], ["crimson", "#ee4f63"], ["coral", "#ff9380"], ["violet", "#b98cff"]]],
  // Fills, with figures on them.
  ["hp", "hp_color", "hpColor", [["red", "#e0474c"], ["crimson", "#a82a3c"], ["green", "#4fb46a"], ["teal", "#3fb3a2"], ["amber", "#e0a13c"], ["rose", "#f08aa0"]]],
  ["mp", "mp_color", "mpColor", [["blue", "#4a90e2"], ["sky", "#5fc3ee"], ["indigo", "#5560d8"], ["violet", "#9171e8"], ["teal", "#35a9a4"], ["silver", "#a9b6c6"]]],
];
// The choices beside them: the buttons' data name and the change's, the buttons, the setting, and
// what it is till the app says.
const PART_CHOICES = [
  ["colorAmount", "[data-color-amount]", "color_amount", "themed"],
  ["lineStrength", "[data-line-strength]", "line_strength", "normal"],
  // (The buttons by their tag: a widget's page has the same name on its root, for the sheet.)
  ["ornaments", "button[data-ornaments]", "ornaments", "regalia"],
];
const partRows = {};
// What the ornaments are, in the words of each theme that has them (theme.js, ORNAMENTS): the row's
// tip and the line under its name, and the tips of the two levels.
const ORNAMENT_WORDS = {
  tier1: {
    tip: "How much of Tier 1's dress, the guild's crest, the widgets wear. None: the theme's colours alone. Trim: a few small details, as cut gems and fine gold corners. Regalia: the full dress, with crowns, frames, swords and the crest itself. The picture here doesn't show them",
    line: "The guild's crest, on the widgets",
    trim: "A few small details: cut gems, fine gold corners, a light on what's filled",
    regalia: "The full dress: crowns, frames, swords and the crest itself (the default)",
  },
  elyos: {
    tip: "How much of the Elyos' dress the widgets wear. None: the theme's colours alone. Trim: a few small details, as plumes and fine gold corners. Regalia: the full dress, with frames, plates, quills, and the winged sword faint in the glass of the meter and the target. The picture here doesn't show them",
    line: "The Elyos' plumes and winged sword, on the widgets",
    trim: "A few small details: a plume for your place, fine gold corners, a light on what's filled",
    regalia: "The full dress: frames, plates, quills and the winged sword itself, faint in the glass (the default)",
  },
  asmodian: {
    tip: "How much of the Asmodians' dress the widgets wear. None: the theme's colours alone. Trim: a few small details, as barbed shards and fine corners. Regalia: the full dress, with frames, plates, spears, and their sign, the crossed spears, faint in the glass of the meter and the target. The picture here doesn't show them",
    line: "The Asmodians' shards and crossed spears, on the widgets",
    trim: "A few small details: a barbed shard for your place, fine corners, a light on what's filled",
    regalia: "The full dress: frames, plates, spears and the crossed spears themselves, faint in the glass (the default)",
  },
  daeva: {
    tip: "How much of the Daevas' dress, one half light and the other dark, the widgets wear. None: the theme's colours alone. Trim: a few small details, as half a plume beside half a shard, and fine corners. Regalia: the full dress, with frames, plates, quills, and their sign, the tower in its ring, faint in the glass of the meter and the target. The picture here doesn't show them",
    line: "Pale plumes and dark blades, on the widgets",
    trim: "A few small details: half a plume and half a shard for your place, fine corners, a light on what's filled",
    regalia: "The full dress: frames, plates, quills and the tower in its ring, faint in the glass (the default)",
  },
};
let ornamentsOf = "";

// The ornaments' row, there only with a theme that has them, and in its words.
function drawOrnaments(theme) {
  const now = ORNAMENTS[theme] ? theme : "";
  if (now === ornamentsOf) return;
  ornamentsOf = now;
  const row = $("ornaments-row");
  row.hidden = !now;
  const words = ORNAMENT_WORDS[now];
  if (words) {
    row.querySelector(".name").title = words.tip;
    row.querySelector("small").textContent = words.line;
    for (const level of ["trim", "regalia"]) row.querySelector(`[data-ornaments="${level}"]`).title = words[level];
  }
  // (A theme picked among a search's results: the row is found, or not, from now on.)
  if (searching()) runSearch();
}

function drawParts(a) {
  for (const [name, field, key, presets] of PARTS) {
    if (!partRows[name]) partRows[name] = makeColourRow(`part-${name}`, presets, true, (v) => setAppearance({ [key]: v }));
    markColourRow(partRows[name], a[field] || "theme");
  }
  for (const [key, all, field, first] of PART_CHOICES) {
    for (const b of document.querySelectorAll(all)) {
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(b.dataset[key] === (a[field] || first)));
    }
  }
  drawOrnaments(a.theme);
}
for (const [key, all] of PART_CHOICES) {
  for (const b of document.querySelectorAll(all)) b.addEventListener("click", () => setAppearance({ [key]: b.dataset[key] }));
}
const colourRows = {};

// A row of colour swatches (with the theme's own first when `theme` is given) and a picker.
function makeColourRow(boxId, presets, theme, set) {
  const items = [];
  if (theme) {
    const t = el("button", "gk-chip", "Theme");
    t.type = "button";
    t.title = "The theme's own colour";
    t.dataset.value = "theme";
    t.addEventListener("click", () => set("theme"));
    items.push(t);
  }
  for (const [name, hex] of presets) {
    const b = el("button", "gk-swatch");
    b.type = "button";
    b.title = cap(name);
    b.setAttribute("aria-label", b.title);
    b.dataset.value = hex;
    b.style.setProperty("--swatch", hex);
    b.addEventListener("click", () => set(hex));
    items.push(b);
  }
  const custom = el("button", "gk-swatch own");
  custom.type = "button";
  const input = el("input");
  input.type = "color";
  input.tabIndex = -1;
  input.setAttribute("aria-label", "A colour of your own");
  savePicks(input, set);
  custom.append(input);
  custom.addEventListener("click", () => {
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  });
  items.push(custom);
  $(boxId).replaceChildren(...items);
  return { items, custom, input, presets: presets.map(([, h]) => h) };
}

function markColourRow(row, value) {
  const preset = value === "theme" || row.presets.includes(value);
  for (const b of row.items) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b === row.custom ? !preset : b.dataset.value === value));
  }
  if (!preset && isHexColor(value)) {
    row.custom.style.setProperty("--swatch", value);
    showPicked(row.input, value);
    row.custom.title = `${value} · click to pick another colour`;
  } else {
    row.custom.style.removeProperty("--swatch");
    row.custom.title = "Pick any colour";
  }
}

function drawTextStyle(a) {
  if (!colourRows.text) {
    colourRows.text = makeColourRow("text-colours", TEXT_COLOURS, true, (v) => setAppearance({ textColor: v }));
    // With no edge, a colour brings the theme's shadow back in it (or the click would do
    // nothing you could see).
    colourRows.edge = makeColourRow("edge-colours", EDGE_COLOURS, false, (v) =>
      setAppearance(state.appearance && state.appearance.text_edge === "none" ? { edgeColor: v, textEdge: "theme" } : { edgeColor: v }),
    );
  }
  markColourRow(colourRows.text, a.text_color || "theme");
  markColourRow(colourRows.edge, a.edge_color || "#000000");
  const op = a.text_opacity || 100;
  $("text-op-value").textContent = `${op}%`;
  $("text-op-down").disabled = op <= TEXT_OP.min;
  $("text-op-up").disabled = op >= TEXT_OP.max;
  for (const b of document.querySelectorAll("[data-text-edge]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.textEdge === (a.text_edge || "theme")));
  }
}

$("open-boss-casts").addEventListener("click", () => invoke("open_boss_casts").catch(() => {}));
$("text-op-down").addEventListener("click", () => setAppearance({ textOpacity: (state.appearance.text_opacity || 100) - TEXT_OP.step }));
$("text-op-up").addEventListener("click", () => setAppearance({ textOpacity: (state.appearance.text_opacity || 100) + TEXT_OP.step }));
for (const b of document.querySelectorAll("[data-text-edge]")) {
  b.addEventListener("click", () => setAppearance({ textEdge: b.dataset.textEdge }));
}

function drawCustom(button, value) {
  const picked = isHexColor(value);
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", String(picked));
  const input = button.querySelector("input");
  if (picked) {
    button.style.setProperty("--swatch", value);
    // Not while its picker is open: setting it would move or close the picker.
    if (!picking || picking.input !== input) input.value = value;
  } else button.style.removeProperty("--swatch");
  button.title = picked ? `${value} · click to pick another colour` : "Pick any colour";
}
// The custom colour picker that's open, if one is: { input, field, key, start, before,
// changed }. Its colour is saved and shown in every window as it changes (a few times a
// second at most); this window's frame is restyled once it closes, since restyling it
// closes the picker. The picker doesn't always say when it closes (clicking another window
// may not), so a click or key here, or this window losing focus, also counts. Closing it
// without picking anything changes nothing; cancelling it (back to the colour it opened
// with) puts back what was set before, a preset included.
let picking = null;
let pickTimer = null;
let pickChange = null;
const PICK_SAVE_MS = 120;

// The open picker's colour as a setting: back at the colour it opened with (cancelled),
// what was set before, a preset included.
function pickedValue() {
  const { input, start, before } = picking;
  return input.value === start && before ? before : input.value;
}

function savePick() {
  clearTimeout(pickTimer);
  pickTimer = null;
  const change = pickChange;
  pickChange = null;
  if (change) queueAppearance("pick_colour", change);
}

async function donePicking() {
  if (!picking) return;
  const { key, changed } = picking;
  const value = pickedValue();
  picking = null;
  clearTimeout(pickTimer);
  pickTimer = null;
  pickChange = null;
  if (!changed) return;
  // The picker's last colour, with every window (this one too) restyled.
  await setAppearance({ [key]: value });
}

for (const [kind, key] of [["theme", "theme"], ["bar", "barColor"]]) {
  const button = document.querySelector(`[data-${kind}-custom]`);
  const input = button.querySelector("input");
  const field = kind === "theme" ? "theme" : "bar_color";
  const open = () => ({ input, field, key, start: input.value, before: state && state.appearance[field], changed: false });
  button.addEventListener("click", () => {
    picking = open();
    input.click();
  });
  input.addEventListener("input", () => {
    if (!picking) picking = open();
    picking.changed = true;
    if (state) drawAppearance(state.appearance);
    button.style.setProperty("--swatch", input.value);
    pickChange = { [key]: pickedValue() };
    if (!pickTimer) pickTimer = setTimeout(savePick, PICK_SAVE_MS);
  });
  input.addEventListener("change", donePicking);
}
window.addEventListener("blur", donePicking);
document.addEventListener("pointerdown", donePicking, true);
document.addEventListener("keydown", donePicking, true);
for (const b of document.querySelectorAll("[data-bar-choice]")) {
  b.addEventListener("click", () => setAppearance({ barColor: b.dataset.barChoice }));
}
$("info-bar").addEventListener("click", () => setAppearance({ infoBar: !state.appearance.info_bar }));
$("quiet-notes").addEventListener("click", () => setAppearance({ quietNotes: !state.appearance.quiet_notes }));
$("show-cp").addEventListener("click", () => setAppearance({ combatPower: state.appearance.combat_power === false }));
$("show-odyle").addEventListener("click", () => setAppearance({ odyle: state.appearance.odyle === false }));
$("fill-tint").addEventListener("click", () => setAppearance({ fillTint: !state.appearance.fill_tint }));
$("row-motion").addEventListener("click", () => setAppearance({ rowMotion: state.appearance.row_motion === false }));
for (const b of document.querySelectorAll("[data-row-style-choice]")) {
  b.addEventListener("click", () => setAppearance({ rowStyle: b.dataset.rowStyleChoice }));
}

// ---------------------------------------------------------------- the meter's tabs

// The meter's settings, a tab each; the last one chosen remembered.
const MT_TAB_KEY = "settings-meter-tab";
function showMeterTab(name) {
  const panels = [...document.querySelectorAll("[data-mt-panel]")];
  if (!panels.some((p) => p.dataset.mtPanel === name)) name = panels[0].dataset.mtPanel;
  for (const b of document.querySelectorAll("[data-mt-tab]")) b.setAttribute("aria-selected", String(b.dataset.mtTab === name));
  for (const p of panels) p.hidden = p.dataset.mtPanel !== name;
  if (name === "columns") askMeterWidth();
  if (name === "names") openNames();
  try {
    localStorage.setItem(MT_TAB_KEY, name);
  } catch {
    // Not remembered, then.
  }
}

// ---------------------------------------------------------------- the meter's name styles

// A look of their own for the names on the meter, and a border round the class icons. What there
// is to pick from is namestyles.js's, each one drawn by namestyles.css; what's picked is in the
// appearance (NameStyles in store.rs), changed one thing at a time by set_name_styles.
const NO_STYLE = "none";
const SAMPLE = { code: 15 };
// Whose name the samples are written in: yours, as the meter last saw it (the app remembers it
// between runs); till it has seen you once, the app's own.
const sampleName = () => (state && state.own_name) || "Glass Cannon";
// The two boxes of tiles: what's picked is `field`, of `all`. `only`: what's listed.
const NAME_PICKS = [
  { id: "ns-styles", field: "style", all: NAME_STYLES, none: "The meter's own look", only: "all" },
  { id: "ns-frames", field: "frame", all: NAME_FRAMES, none: "The class icon as it is", only: "all" },
];
const namesOf = (a) => ({ on: false, you: true, party: true, style: NAME_STYLES[0].id, frame: NO_STYLE, by_class: {}, ...(a && a.name_styles) });
// (One that couldn't be saved isn't shown as if it was: a list has it already by then. But the
// answer to an earlier one doesn't put a list back that's been changed again since, as by the
// arrow keys: the lists are left be till every change of them is through.)
let namesWaiting = 0;
const setNames = (change) => {
  namesWaiting += 1;
  return queueLook("set_name_styles", { change }).then(() => {
    namesWaiting -= 1;
    namesDrawn = "";
    if (state) drawNames(state.appearance);
  });
};

// (The attributes go with the style: namestyles.css goes by their being there.)
function wear(e, name, value) {
  if (value && value !== NO_STYLE) e.setAttribute(name, value);
  else e.removeAttribute(name);
}
function styledName(text) {
  const e = el("span", "name", text);
  e.dataset.n = text;
  return e;
}
// A class's icon in the place of its border. The icons are asked for as the tab is opened, once
// each; till one has come there's a plain disc.
const classPictures = new Map();
function borderedIcon(code) {
  const icon = el("img", "class-icon");
  icon.alt = "";
  icon.dataset.classPicture = code;
  if (classPictures.get(code)) icon.src = classPictures.get(code);
  const e = el("span", "cf");
  e.append(icon);
  return e;
}
function askClassPictures() {
  for (const [code] of CLASSES) {
    if (classPictures.has(code)) continue;
    classPictures.set(code, null);
    invoke("class_icon", { code })
      .then((url) => {
        if (!url) return;
        classPictures.set(code, url);
        for (const icon of $("mt-panel-names").querySelectorAll(`[data-class-picture="${code}"]`)) icon.src = url;
      })
      // (Asked again the next time the tab's opened.)
      .catch(() => classPictures.delete(code));
  }
}

// One to pick: what it looks like, with its name under it.
function nameTile(pick, { id, label, kind, says }) {
  const b = el("button", "gk-tile ns-tile");
  b.type = "button";
  b.dataset.value = id;
  if (kind) b.dataset.kind = kind;
  b.setAttribute("role", "radio");
  b.setAttribute("aria-label", kind === "animated" ? `${label}, animated` : label);
  b.title = says;
  const face = el("span", "ns-face");
  const worn = pick.field === "style" ? styledName(sampleName()) : borderedIcon(SAMPLE.code);
  wear(worn, pick.field === "style" ? "data-name-style" : "data-frame", id);
  face.append(worn);
  b.append(face, el("span", "gk-cut", label));
  b.addEventListener("click", () => setNames({ [pick.field]: id }));
  return b;
}
// The catalogue in its groups, in its order. (The borders have none: those that move are one.)
function inGroups(all) {
  const groups = new Map();
  for (const one of all) {
    const name = one.group || (one.kind === "animated" ? "Animated" : "Still");
    groups.set(name, [...(groups.get(name) || []), one]);
  }
  return [...groups];
}
function nameChoice(pick, label, save) {
  const s = el("select", "gk-select");
  s.setAttribute("aria-label", label);
  const option = (value, text) => Object.assign(el("option", "", text), { value });
  s.append(option("", "As above"), option(NO_STYLE, "None"));
  for (const [name, some] of inGroups(pick.all)) {
    const group = el("optgroup");
    group.label = name;
    group.append(...some.map((x) => option(x.id, x.label)));
    s.append(group);
  }
  s.addEventListener("change", () => save(s.value));
  return s;
}

// All of it made once, as the tab is first opened, and then only marked: on the meter's own
// panel alone, as the rest of the page has no use for sixty small drawings.
let nameParts = null;
function makeNames() {
  for (const pick of NAME_PICKS) {
    pick.tiles = [nameTile(pick, { id: NO_STYLE, label: "None", says: pick.none })];
    const grid = [...pick.tiles];
    for (const [name, some] of pick.field === "style" ? inGroups(pick.all) : [["", pick.all]]) {
      const tiles = some.map((x) => nameTile(pick, x));
      if (name) grid.push(Object.assign(el("span", "gk-label ns-group", name), { tiles }));
      pick.tiles.push(...tiles);
      grid.push(...tiles);
    }
    pick.heads = grid.filter((e) => e.tiles);
    $(pick.id).replaceChildren(...grid);
  }
  const icon = borderedIcon(SAMPLE.code);
  const name = styledName(sampleName());
  $("ns-sample").replaceChildren(el("span", "ns-place", "1"), icon, name, el("span", "ns-damage", "48.2K"), el("span", "ns-share", "31%"));
  const classes = CLASSES.map(([code, text]) => {
    const row = el("div", "line gk-row ns-own ns-class");
    const who = el("span", "ns-who");
    const parts = { code, icon: borderedIcon(code), name: styledName(text), row };
    who.append(parts.icon, parts.name);
    // (A class's code as the app keys what it has by class: as a word.)
    parts.style = nameChoice(NAME_PICKS[0], `${text}'s name style`, (v) => setNames({ classCode: String(code), classStyle: v }));
    parts.frame = nameChoice(NAME_PICKS[1], `${text}'s icon border`, (v) => setNames({ classCode: String(code), classFrame: v }));
    row.append(who, parts.style, parts.frame);
    return parts;
  });
  $("ns-classes").replaceChildren(...classes.map((c) => c.row));
  nameParts = { icon, name, classes, written: sampleName() };
  // What's scrolled out of sight, in its box or with it, stands still meanwhile.
  if (typeof IntersectionObserver !== "function") return;
  const sight = new IntersectionObserver((all) => {
    for (const { target, isIntersecting } of all) target.classList.toggle("ns-away", !isIntersecting);
  });
  for (const e of [...NAME_PICKS.flatMap((p) => p.tiles.filter((t) => t.dataset.kind === "animated")), ...classes.map((c) => c.row)]) sight.observe(e);
}

// What's listed of a box: all of them, those that keep still, or those that move (None always).
function listNames(pick) {
  for (const b of document.querySelectorAll(`[data-ns-only="${pick.field}"]`)) b.setAttribute("aria-checked", String(b.dataset.value === pick.only));
  if (!pick.tiles) return;
  for (const t of pick.tiles) t.hidden = pick.only !== "all" && !!t.dataset.kind && t.dataset.kind !== pick.only;
  for (const h of pick.heads) h.hidden = h.tiles.every((t) => t.hidden);
  // The Tab key stops at a box once, at the picked one: from there it's the arrows.
  const at = pick.tiles.find((t) => !t.hidden && t.getAttribute("aria-checked") === "true") || pick.tiles[0];
  for (const t of pick.tiles) t.tabIndex = t === at ? 0 : -1;
}
// The picked one of each box in sight. (By how the box itself is scrolled: the page stays.)
function showPickedNames() {
  for (const pick of NAME_PICKS) {
    const at = pick.tiles && pick.tiles.find((t) => t.getAttribute("aria-checked") === "true");
    if (at && !at.hidden) GCKit.show($(pick.id), at);
  }
}

let namesDrawn = "";
function drawNames(a) {
  const now = namesOf(a);
  // (The settings are read again every few seconds.)
  const key = JSON.stringify([now, a.row_motion, !!nameParts, sampleName()]);
  if (key === namesDrawn) return;
  namesDrawn = key;
  // The meter has seen you meanwhile, or another character of yours: the samples are written anew.
  // (Both the words and data-n, which a style's coloured layer is drawn from.)
  if (nameParts && nameParts.written !== sampleName()) {
    nameParts.written = sampleName();
    for (const e of [nameParts.name, ...NAME_PICKS[0].tiles.map((t) => t.querySelector(".name"))]) {
      e.textContent = nameParts.written;
      e.dataset.n = nameParts.written;
    }
  }
  setToggle("ns-on", now.on);
  setToggle("ns-you", now.you);
  setToggle("ns-party", now.party);
  $("ns-nobody").hidden = !now.on || now.you || now.party;
  $("ns-still").hidden = a.row_motion !== false;
  if (nameParts) {
    for (const pick of NAME_PICKS) {
      for (const t of pick.tiles) t.setAttribute("aria-checked", String(t.dataset.value === now[pick.field]));
      listNames(pick);
    }
    wear(nameParts.name, "data-name-style", now.style);
    wear(nameParts.icon, "data-frame", now.frame);
    // Each class as it will look: its own, or what's picked above.
    for (const c of nameParts.classes) {
      const own = (now.by_class || {})[c.code] || {};
      for (const field of ["style", "frame"]) {
        const list = c[field];
        if (!namesWaiting && list.value !== (own[field] || "")) list.value = own[field] || "";
        // (Beside the overlay there isn't room for the longest.)
        const at = [...list.querySelectorAll("option")].find((o) => o.value === list.value);
        list.title = at ? at.textContent : "";
      }
      wear(c.name, "data-name-style", own.style || now.style);
      wear(c.icon, "data-frame", own.frame || now.frame);
    }
    if (!nameParts.placed) showPickedNames();
    nameParts.placed = true;
  }
  // Off, none of it does anything. (The two boxes can still be scrolled through.)
  for (const e of document.querySelectorAll(".ns-own")) {
    e.classList.toggle("off", !now.on);
    for (const x of e.tagName === "BUTTON" ? [e] : e.querySelectorAll("button, select")) x.disabled = !now.on;
  }
}
function openNames() {
  if (typeof FRAME === "undefined" || FRAME !== "meter") return;
  askClassPictures();
  if (!nameParts) makeNames();
  nameParts.placed = false;
  namesDrawn = "";
  if (state) drawNames(state.appearance);
}
for (const pick of NAME_PICKS) {
  for (const b of document.querySelectorAll(`[data-ns-only="${pick.field}"]`)) {
    b.addEventListener("click", () => {
      pick.only = b.dataset.value;
      listNames(pick);
      $(pick.id).scrollTop = 0;
      showPickedNames();
    });
  }
}
$("ns-on").addEventListener("click", () => setNames({ on: !namesOf(state && state.appearance).on }));
$("ns-you").addEventListener("click", () => setNames({ you: !namesOf(state && state.appearance).you }));
$("ns-party").addEventListener("click", () => setNames({ party: !namesOf(state && state.appearance).party }));

// What the ledger's columns and an open row's can be: each one's name in the app
// (LEDGER_COLUMNS and SKILL_COLUMNS in store.rs), its name here, and what it is.
const OF_HITS = {
  crit: ["Crit %", "How many of the hits were crits (damage over time counts as hits)"],
  back: ["Back %", "How many of the hits landed from behind"],
  front: ["Front %", "How many of the hits landed from the front"],
  perfect: ["Perfect %", "How many of the hits were perfect"],
  double: ["Double %", "How many of the hits were doubles"],
  avg: ["Average hit", "The damage of a hit, on average"],
  max: ["Biggest hit", "The most damage in one hit"],
};
const LEDGER_COLUMNS = {
  crit: OF_HITS.crit,
  back: OF_HITS.back,
  front: OF_HITS.front,
  perfect: OF_HITS.perfect,
  double: OF_HITS.double,
  multi: ["Multi-hit %", "How many of the hits struck more than once"],
  hits: ["Hits", "How many hits landed"],
  casts: ["Casts", "How many times a skill was used"],
  cpm: ["Casts a minute", "How many times a minute a skill was used"],
  avg: OF_HITS.avg,
  max: OF_HITS.max,
  landed: ["Landed %", "How many of the hits landed: the rest missed"],
  damage: ["Damage", "All the damage in the fight"],
};
const SKILL_COLUMNS = {
  damage: ["Damage", "The skill's damage in the fight"],
  share: ["Share", "The skill's part of the player's damage"],
  hits: ["Hits", "How many times the skill hit"],
  crit: OF_HITS.crit,
  back: OF_HITS.back,
  front: OF_HITS.front,
  perfect: OF_HITS.perfect,
  double: OF_HITS.double,
  avg: OF_HITS.avg,
  max: OF_HITS.max,
  min: ["Smallest hit", "The least damage in one hit"],
};
const COLUMNS_MOST = 8;
// The two lists. `field` and `change`: as the look has it, and as a change to it names it.
// `wanted`: what was just picked, shown (and added to) till every change of it is saved.
const COLUMN_LISTS = [
  { id: "lg", field: "ledger_columns", change: "ledgerColumns", first: ["crit", "back", "max"], all: LEDGER_COLUMNS, none: "None: the name, the damage a second and the share.", wanted: null, waiting: 0 },
  { id: "sk", field: "skill_columns", change: "skillColumns", first: ["damage", "share", "hits"], all: SKILL_COLUMNS, none: "None: each skill's name alone.", wanted: null, waiting: 0 },
];
const isLedger = () => !!state && (state.appearance.row_style || "blocks") === "ledger";

// The columns a list has now. (One this page doesn't know isn't shown.)
function columnsOf(list) {
  const saved = state && state.appearance[list.field];
  return (list.wanted || (Array.isArray(saved) ? saved : list.first)).filter((c) => Object.hasOwn(list.all, c));
}

async function setColumns(list, columns) {
  list.wanted = columns;
  list.waiting += 1;
  drawList(list);
  await setAppearance({ [list.change]: columns });
  list.waiting -= 1;
  if (list.waiting) return;
  list.wanted = null;
  GCKit.redraw(list.draw);
}

// A column that's shown: a click takes it off, a drag puts it before or after the one it's
// let go on, and with the keys on it Left and Right move it a place. (By the pointer, as an
// action bar's skills: the app's window takes the page's own drag and drop for files.)
function shownColumn(list, ids, i) {
  const [name, what] = list.all[ids[i]];
  const b = el("button", "gk-chip st-column-chip", name);
  b.type = "button";
  b.dataset.key = ids[i];
  b.title = `${what} · drag to move it · click to take it off`;
  b.setAttribute("aria-label", `${name}, ${i + 1} of ${ids.length}`);
  const takeOff = () => setColumns(list, ids.filter((_, j) => j !== i));
  // To before the one that's at `to` now (the length: to the end).
  const moveTo = (to) => {
    if (to < 0 || to > ids.length || to === i || to === i + 1) return;
    const next = [...ids];
    const [one] = next.splice(i, 1);
    next.splice(to > i ? to - 1 : to, 0, one);
    setColumns(list, next);
  };
  b.addEventListener("keydown", (e) => {
    const to = { ArrowLeft: i - 1, ArrowRight: i + 2, Home: 0, End: ids.length }[e.key];
    if (to === undefined || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    moveTo(to);
  });
  // (A click by the pointer has been one already, as it was let go.)
  b.addEventListener("click", (e) => !e.detail && takeOff());
  b.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || b.disabled) return;
    e.preventDefault();
    b.focus({ preventScroll: true });
    const start = { x: e.clientX, y: e.clientY };
    const items = [...b.parentElement.children];
    let moved = false;
    let to = i;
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
      b.classList.add("dragging");
      clear();
      to = i;
      // The nearest in the row the pointer's in: before it on its left half, after it on
      // its right.
      let best = null;
      for (const [j, x] of items.entries()) {
        const r = x.getBoundingClientRect();
        if (m.clientY < r.top - 4 || m.clientY > r.bottom + 4) continue;
        const d = m.clientX < r.left ? r.left - m.clientX : Math.max(0, m.clientX - r.right);
        if (!best || d < best.d) best = { j, x, r, d };
      }
      if (!best) return;
      const after = m.clientX > (best.r.left + best.r.right) / 2;
      to = best.j + (after ? 1 : 0);
      if (to !== i && to !== i + 1) best.x.classList.add(after ? "drop-after" : "drop-before");
    };
    const over = () => {
      b.removeEventListener("pointermove", move);
      b.removeEventListener("pointerup", up);
      b.removeEventListener("pointercancel", over);
      b.classList.remove("dragging");
      clear();
    };
    const up = () => {
      over();
      if (moved) moveTo(to);
      else takeOff();
    };
    b.addEventListener("pointermove", move);
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", over);
  });
  return b;
}

function drawList(list) {
  const ids = columnsOf(list);
  const off = list.id === "lg" && !isLedger();
  drawFit();
  // (The settings are read again every few seconds: made anew only when it's another list, or
  // what's under the pointer or has the keys would go.)
  const key = JSON.stringify([ids, off]);
  if (list.drawn === key) return;
  list.drawn = key;
  const full = ids.length >= COLUMNS_MOST;
  const shown = ids.map((_, i) => shownColumn(list, ids, i));
  const more = Object.keys(list.all).filter((c) => !ids.includes(c)).map((c) => {
    const [name, what] = list.all[c];
    const b = el("button", "gk-chip st-add-column");
    b.type = "button";
    b.dataset.key = c;
    b.append(GCKit.icon("plus", "small"), el("span", "", name));
    b.title = full ? `${what} · ${COLUMNS_MOST} at most: take one off first` : `${what} · click to add it`;
    b.disabled = off || full;
    b.addEventListener("click", () => setColumns(list, [...ids, c]));
    return b;
  });
  for (const b of shown) b.disabled = off;
  const [on, rest, reset] = [$(`${list.id}-on`), $(`${list.id}-more`), $(`${list.id}-reset`)];
  // The keys stay on the one that was moved; from one taken off or added they go to what now
  // has its place. Where that can't have them (the eighth added: the rest wait; Reset, with
  // nothing left to put back), to the last one shown, or with none shown the first to add.
  const has = (n) => !!n && (on.contains(n) || rest.contains(n) || n === reset);
  const hadKeys = has(document.activeElement);
  GCKit.keep(on, () => on.replaceChildren(...(shown.length ? shown : [el("span", "gk-note", list.none)])));
  GCKit.keep(rest, () => rest.replaceChildren(...more));
  reset.disabled = off || String(ids) === String(list.first);
  const now = document.activeElement;
  if (hadKeys && (!has(now) || now.disabled)) {
    const next = shown.at(-1) || more[0];
    if (next) next.focus({ preventScroll: true });
  }
}
// (Each once, for what waits while something's pressed.)
for (const list of COLUMN_LISTS) {
  list.draw = () => drawList(list);
  $(`${list.id}-reset`).addEventListener("click", () => setColumns(list, [...list.first]));
}

function drawColumns(a) {
  const ledger = (a.row_style || "blocks") === "ledger";
  $("to-columns").hidden = !ledger;
  // (The button that picks the Ledger goes once it's picked: the keys on it go to its looks.)
  const picked = ledger && document.activeElement === $("lg-use");
  $("lg-other").hidden = ledger;
  for (const row of document.querySelectorAll(".lg-own")) row.classList.toggle("off", !ledger);
  for (const b of document.querySelectorAll("[data-ledger-look]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.ledgerLook === (a.ledger_look || "table")));
    b.disabled = !ledger;
    if (picked && b.getAttribute("aria-checked") === "true") b.focus({ preventScroll: true });
  }
  sayPicked(document.querySelector("[data-ledger-look]").parentElement);
  for (const list of COLUMN_LISTS) GCKit.redraw(list.draw);
}

// How many of the ledger's columns the meter has room for, about, and a line that says so when
// that isn't all of them. In the meter's letters, as rowstyles.css has each look: what the
// place, the name, the damage and the share take (and combat power, when it shows), what a
// column takes, one with a wide figure, and what's before each. (Lines wraps: room for any.)
const METER_WIDE = 420;
const METER_SIDES = 0.9;
const LEDGER_ROOM = {
  table: { rest: 16.28, power: 3.3, column: 1.96, wide: 2.44, gap: 0.4 },
  sheet: { rest: 15.1, power: 3.5, column: 2.68, wide: 3.16, gap: 0 },
  bars: { rest: 16.53, power: 3.3, column: 2.36, wide: 2.72, gap: 0.4 },
};
const WIDE_COLUMNS = ["avg", "max", "damage"];
// Narrower than this the rows leave combat power out.
const POWER_FROM = 20;
// The table with its first three columns: how wide the rows are as each one shows, with
// combat power and without.
const FIRST_THREE = { power: [21.6, 23.9, 26.8], none: [18.3, 20.7, 23.5] };
// An open row's columns, in its own letters (a part of the meter's: widgets.css's --f-text,
// smaller with the launcher's fonts): how wide each is (app.js's SKILL_COLUMNS), the room the
// skill's name keeps (style.css), and what's to the sides of the list in each row style, in the
// meter's letters, with the launcher's fonts and with any other. (The first three have a table
// of their own, where the name gives way.)
const SKILL_ROOM = { damage: 5.3, share: 3.9, hits: 3.4, crit: 3.4, back: 3.4, front: 3.6, perfect: 3.4, double: 3.4, avg: 4.4, max: 4.4, min: 4.4 };
const SKILL_NAME = 9;
const SKILL_LETTERS = [0.857, 0.943];
const SKILL_SIDES = { cards: [3.74, 3.99], hairline: [3.77, 4], tower: [3.81, 3.87], podium: [4.57, 4.86], tiles: [4, 4.14], ladder: [6.78, 6.78], ledger: [3.7, 4], terminal: [4.18, 3.55] };
const SKILL_SIDES_MOST = [4.14, 4.14];
let meterWide = 0;
// How many of the columns fit in the room, one after another.
function fitIn(room, ids, width) {
  let fits = 0;
  for (const c of ids) {
    room -= width(c);
    if (room < 0) break;
    fits += 1;
  }
  return fits;
}
function ledgerFits(ids, a) {
  const look = a.ledger_look || "table";
  const need = isLedger() ? LEDGER_ROOM[look] : null;
  if (!need) return ids.length;
  const rows = meterWide / a.font_size - METER_SIDES;
  const power = a.combat_power !== false;
  if (look === "table" && String(ids) === String(COLUMN_LISTS[0].first)) return FIRST_THREE[power ? "power" : "none"].filter((from) => rows >= from).length;
  return fitIn(rows - need.rest - (power && rows >= POWER_FROM ? need.power : 0), ids, (c) => (WIDE_COLUMNS.includes(c) ? need.wide : need.column) + need.gap);
}
function skillFits(ids, a) {
  if (String(ids) === String(COLUMN_LISTS[1].first)) return ids.length;
  const f = a.font === BOTH_FONTS ? 0 : 1;
  const list = (meterWide / a.font_size - (SKILL_SIDES[a.row_style] || SKILL_SIDES_MOST)[f]) / SKILL_LETTERS[f];
  return fitIn(list - SKILL_NAME, ids, (c) => SKILL_ROOM[c]);
}
function drawFit() {
  if (!state) return;
  for (const [list, count, what] of [[COLUMN_LISTS[0], ledgerFits, "Make it wider, or pick Lines."], [COLUMN_LISTS[1], skillFits, "Make it wider."]]) {
    const line = $(`${list.id}-fit`);
    const ids = columnsOf(list);
    const fits = meterWide ? count(ids, state.appearance) : ids.length;
    line.hidden = fits >= ids.length;
    if (!line.hidden) setText(line, `Your meter is ${Math.round(meterWide)} px wide: ${fits ? `about ${fits}` : "none"} of these ${ids.length} ${fits === 1 ? "fits" : "fit"}. ${what}`);
  }
}
// (Only where these settings show. It may be made wider meanwhile: asked again as the pointer
// comes in.)
function askMeterWidth() {
  if (typeof FRAME === "undefined" || FRAME !== "meter") return;
  invoke("hud_layout")
    .then((layout) => {
      meterWide = Number(layout && layout.meter && layout.meter.w) || METER_WIDE;
      drawFit();
    })
    .catch(() => {});
}
$("mt-panel-columns").addEventListener("pointerenter", askMeterWidth);

for (const b of document.querySelectorAll("[data-ledger-look]")) b.addEventListener("click", () => setAppearance({ ledgerLook: b.dataset.ledgerLook }));
$("lg-use").addEventListener("click", () => setAppearance({ rowStyle: "ledger" }));
$("to-columns").addEventListener("click", () => {
  showMeterTab("columns");
  $("mt-tab-columns").focus();
});
for (const b of document.querySelectorAll("[data-mt-tab]")) b.addEventListener("click", () => showMeterTab(b.dataset.mtTab));
{
  let last = "meter";
  try {
    last = localStorage.getItem(MT_TAB_KEY) || last;
  } catch {
    // The first, then.
  }
  showMeterTab(last);
}

for (const b of document.querySelectorAll("[data-scope-choice]")) {
  b.addEventListener("click", async () => {
    const choice = b.dataset.scopeChoice;
    await invoke("set_scope", { scope: choice === "auto" ? null : choice });
    refresh();
  });
}

for (const b of document.querySelectorAll("[data-refresh-choice]")) {
  b.addEventListener("click", async () => {
    await invoke("set_refresh", { ms: Number(b.dataset.refreshChoice) }).catch((e) => say(String(e), "error"));
    refresh();
  });
}

$("boss-hp").addEventListener("click", async () => {
  await invoke("set_boss_hp", { on: !(state && state.boss_hp) });
  refresh();
});

$("boss-casts").addEventListener("click", async () => {
  await invoke("set_boss_casts", { on: !(state && state.boss_casts) });
  refresh();
});

$("boss-mechanics").addEventListener("click", async () => {
  await invoke("set_boss_mechanics", { on: !(state && state.boss_mechanics) });
  refresh();
});

// The boss timers' look, and the health marks learnt from your own fights. (An app that says
// nothing of them has the bars, and learns. A look there isn't is drawn as bars: hud.js.)
const timerLooks = [...document.querySelectorAll("[data-boss-timers-look]")];
function drawBossTimers(now) {
  const { look, learnt = true } = now || {};
  const picked = timerLooks.find((b) => b.dataset.bossTimersLook === look) || timerLooks[0];
  for (const b of timerLooks) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b === picked));
  }
  sayPicked(picked.parentElement);
  setToggle("boss-timers-learnt", learnt);
}
async function setBossTimers(change) {
  await invoke("set_boss_timers", change).catch((e) => say(String(e), "error"));
  refresh();
}
for (const b of timerLooks) b.addEventListener("click", () => setBossTimers({ look: b.dataset.bossTimersLook }));
$("boss-timers-learnt").addEventListener("click", () => setBossTimers({ learnt: $("boss-timers-learnt").getAttribute("aria-pressed") !== "true" }));

for (const b of document.querySelectorAll("[data-widget]")) {
  b.addEventListener("click", async () => {
    await invoke("toggle_widget", { name: b.dataset.widget }).catch((e) => say(String(e), "error"));
    refresh();
  });
}
// Or turned on or off on the Widgets page, or on the overlay: at once here too.
tauri.event.listen("hud-widgets", () => whenShown(refresh));

// Arrange the overlay; again (or Done on the overlay) saves the layout and stops.
$("arrange-overlay").addEventListener("click", async () => {
  await invoke("hud_edit", { on: !(state && state.arranging) }).catch((e) => say(String(e), "error"));
  refresh();
});

$("hide-for-menus").addEventListener("click", async () => {
  await invoke("set_hide_for_menus", { on: !(state && state.hide_for_menus) });
  refresh();
});

$("hide-for-arena").addEventListener("click", async () => {
  await invoke("set_hide_for_arena", { on: !(state && state.hide_for_arena) });
  refresh();
});

$("hide-for-loading").addEventListener("click", async () => {
  await invoke("set_hide_for_loading", { on: !(state && state.hide_for_loading) });
  refresh();
});


for (const b of document.querySelectorAll("[data-inspect-grading]")) {
  b.addEventListener("click", async () => {
    await invoke("set_inspect_grading", { system: b.dataset.inspectGrading }).catch(() => {});
    refresh();
  });
}
for (const b of document.querySelectorAll("[data-inspect-grades]")) {
  b.addEventListener("click", async () => {
    await invoke("set_inspect_grades", { mode: b.dataset.inspectGrades }).catch(() => {});
    refresh();
  });
}

$("legion-lookups").addEventListener("click", async () => {
  await invoke("set_legion_lookups", { on: !(state && state.legion_lookups) });
  refresh();
});

$("battle-lookups").addEventListener("click", async () => {
  await invoke("set_battle_lookups", { on: !(state && state.battle_lookups) });
  refresh();
});

for (const b of document.querySelectorAll("[data-legion-members]")) {
  b.addEventListener("click", async () => {
    await invoke("set_legion_members", { source: b.dataset.legionMembers }).catch(() => {});
    refresh();
  });
}

$("search-lookups").addEventListener("click", async () => {
  await invoke("set_search_lookups", { on: !(state && state.search_lookups) });
  refresh();
});

$("market-prices").addEventListener("click", async () => {
  await invoke("set_market_prices", { on: !(state && state.market_prices) });
  refresh();
});
// Whose prices the Market page shows: a button for each source the app has (none told: no row).
// Picking one doesn't touch the switch, and asks nobody anything.
let marketFromDrawn = "";
function drawMarketFrom() {
  const sources = Array.isArray(state.market_price_sources) ? state.market_price_sources : [];
  $("market-from-row").hidden = !sources.length;
  const picked = sources.find((s) => s.id === state.market_price_source);
  // (Beside the switch: who may be asked while it's on.)
  $("market-site").textContent = !picked ? "A2-Tracker" : picked.online ? picked.name : "Your prices: no site";
  const key = JSON.stringify(sources.map((s) => [s.id, s.name, s.credit]));
  if (key !== marketFromDrawn) {
    marketFromDrawn = key;
    $("market-from").replaceChildren(
      ...sources.map((s) => {
        const b = el("button", "", s.name);
        b.type = "button";
        b.dataset.marketFrom = s.id;
        b.title = s.online ? s.credit : `${cap(s.credit)}. Nobody is asked`;
        b.setAttribute("role", "radio");
        b.addEventListener("click", async () => {
          await invoke("set_market_price_source", { source: s.id, on: null }).catch((e) => say(String(e), "error"));
          refresh();
        });
        return b;
      }),
    );
  }
  for (const b of $("market-from").children) b.setAttribute("aria-checked", String(b.dataset.marketFrom === state.market_price_source));
}
// (The Market page can change both.)
for (const event of ["market-prices", "market-price-source"]) tauri.event.listen(event, () => whenShown(refresh));

$("update-lookups").addEventListener("click", async () => {
  await invoke("set_update_lookups", { on: !(state && state.update_lookups) });
  refresh();
});

$("inspect-ahead").addEventListener("click", async () => {
  await invoke("set_inspect_ahead", { on: !(state && state.inspect_ahead) });
  refresh();
});

$("inspect-own").addEventListener("click", async () => {
  await invoke("set_inspect_own", { on: !(state && state.inspect_own) });
  refresh();
});

$("inspect-lookups").addEventListener("click", async () => {
  await invoke("set_inspect_lookups", { on: !(state && state.inspect_lookups) });
  refresh();
});

$("black-market-auto").addEventListener("click", async () => {
  await invoke("set_black_market_auto", { on: !(state && state.black_market_auto) });
  refresh();
});

$("meter-fit").addEventListener("click", async () => {
  await invoke("set_meter_fit", { on: !(state && state.meter_fit) });
  refresh();
});

for (const b of document.querySelectorAll("[data-history-keep]")) {
  b.addEventListener("click", async () => {
    await invoke("set_history_keep", { keep: Number(b.dataset.historyKeep) }).catch(() => {});
    refresh();
  });
}

for (const b of document.querySelectorAll("[data-party-sort]")) {
  b.addEventListener("click", async () => {
    await invoke("set_party_sort", { sort: b.dataset.partySort }).catch(() => {});
    refresh();
  });
}

$("click-through").addEventListener("click", async () => {
  await invoke("set_click_through", { on: !(state && state.click_through) });
  refresh();
});

// Keybinds: click one, then press its new keys (as the app names them: modifiers, then
// the key's code, "Ctrl+Shift+F10"; or one modifier alone, tapped, "AltRight"). Esc
// keeps the old ones, Delete puts back the default. The hotkeys pause meanwhile.
let bindingAction = null;
const modsDown = new Set();
const MODIFIERS = ["ControlLeft", "ControlRight", "ShiftLeft", "ShiftRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"];

function prettyKeys(keys) {
  const side = { Left: "Left", Right: "Right" };
  const names = { Control: "Ctrl", Shift: "Shift", Alt: "Alt", Meta: "Win" };
  return keys
    .split("+")
    .map((k) => {
      const m = /^(Control|Shift|Alt|Meta)(Left|Right)$/.exec(k);
      if (m) return `${side[m[2]]} ${names[m[1]]}`;
      return k.replace(/^Key(.)$/, "$1").replace(/^Digit(.)$/, "$1").replace(/^Numpad(.)$/, "Num $1").replace(/^Arrow/, "");
    })
    .join("+");
}

// (Made anew only when they've changed: read every 2 s, one being clicked or with the keys on
// it is to stay.)
let hotkeysDrawn = "";
function drawHotkeys() {
  const now = JSON.stringify([state.hotkeys, bindingAction]);
  if (now === hotkeysDrawn) return;
  hotkeysDrawn = now;
  const rows = state.hotkeys.map((h) => {
    const b = el("button", "opt gk-row");
    b.type = "button";
    b.dataset.key = h.action;
    b.setAttribute("aria-pressed", String(bindingAction === h.action));
    b.title = `Works while the game is up · click, then press new keys: with Ctrl, Shift, Alt or Win, or an F key (default: ${prettyKeys(h.default)}) · now: ${h.state}`;
    const taken = h.state.startsWith("taken");
    const name = el("span", "name");
    name.append(el("span", "key", cap(h.what)));
    if (taken) name.append(el("small", "gk-warn", cap(h.state)));
    const keys = el("span", "state st-keycaps");
    if (bindingAction === h.action) keys.append(el("span", "gk-tag fill", "Press the new keys"));
    else keys.append(...prettyKeys(h.keys).split("+").map((k) => el("span", "gk-key", k)));
    b.append(name, keys);
    b.addEventListener("click", () => (bindingAction === h.action ? stopPicking() : startPicking(h.action)));
    return b;
  });
  GCKit.keep($("hotkeys"), () => $("hotkeys").replaceChildren(...rows));
  // New rows: filter them like the rest while searching.
  if (searching()) runSearch();
}

function startPicking(action) {
  bindingAction = action;
  modsDown.clear();
  invoke("pause_hotkeys", { on: true }).catch(() => {});
  // How it's done stands beside them, but for a search, which shows the rows alone.
  $("hotkeys-hint").textContent = "A key with Ctrl, Shift, Alt or Win, an F key by itself, or one of those four alone. Esc keeps the old ones, Delete puts back the default.";
  $("hotkeys-hint").hidden = !searching();
  drawHotkeys();
}

function stopPicking(error) {
  bindingAction = null;
  modsDown.clear();
  invoke("pause_hotkeys", { on: false }).catch(() => {});
  // Only shown while picking from a search, or to say why keys weren't taken.
  $("hotkeys-hint").textContent = error ? cap(error) : "";
  $("hotkeys-hint").hidden = !error;
  if (!document.hidden) refresh();
}

async function pickKeys(keys) {
  const action = bindingAction;
  try {
    await invoke("set_hotkey", { action, keys });
    stopPicking();
  } catch (e) {
    stopPicking(String(e));
  }
}

window.addEventListener(
  "keydown",
  (e) => {
    if (!bindingAction) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (MODIFIERS.includes(e.code)) {
      modsDown.add(e.code);
      return;
    }
    const mods = [e.ctrlKey && "Ctrl", e.shiftKey && "Shift", e.altKey && "Alt", e.metaKey && "Win"].filter(Boolean);
    if (!mods.length && e.code === "Escape") return stopPicking();
    if (!mods.length && e.code === "Delete") return pickKeys("");
    pickKeys([...mods, e.code].join("+"));
  },
  true,
);
window.addEventListener(
  "keyup",
  (e) => {
    if (!bindingAction) return;
    e.preventDefault();
    e.stopPropagation();
    // One modifier alone, pressed and let go (Right Alt brings a Left Ctrl with it on
    // some keyboards).
    const alone = [...modsDown].filter((c) => !(c === "ControlLeft" && modsDown.has("AltRight")));
    if (alone.length === 1 && alone[0] === e.code) pickKeys(e.code);
  },
  true,
);
window.addEventListener("blur", () => {
  if (bindingAction) stopPicking();
});

// Start with Windows, as Windows has it: the app reads it for each settings_status and keeps none of
// it. What's said under the switch, by how that is (on and off need no words).
const START_SAYS = {
  on: "",
  off: "",
  disabled: "Turned off in Windows' startup settings",
  // (The path stands under it. Its exe may be gone as well: this is true of both.)
  elsewhere: "Windows' startup entry is for another copy",
  too_long: "Windows takes no startup entry over 260 characters, and this copy's path is too long for one. Move Glass Cannon to a folder with a shorter path",
  unreadable: "Couldn't read Windows' startup entry, so whether this is on isn't known",
};
const startNow = () => {
  const now = state && state.start_with_windows;
  return now && now.state in START_SAYS ? now : { state: "unreadable" };
};

function drawStart() {
  const { state: now, path } = startNow();
  const row = $("start-with-windows");
  // (Not known: neither on nor off.)
  if (now === "unreadable") row.removeAttribute("aria-pressed");
  else setToggle("start-with-windows", now === "on");
  // Where a click here could change nothing. (Another copy's entry it can: it's this one's then.)
  const stuck = ["disabled", "too_long", "unreadable"].includes(now);
  row.disabled = stuck;
  row.classList.toggle("off", stuck);
  $("start-with-game").hidden = !(now === "on" && state.close_with_game);
  const where = ["elsewhere", "too_long"].includes(now) && path ? path : "";
  setText($("start-trouble"), `${START_SAYS[now]}${where && ":"}`);
  $("start-trouble").hidden = !START_SAYS[now];
  setText($("start-path"), where);
  $("start-path").hidden = !where;
  const ways = [...document.querySelectorAll("[data-start-when]")];
  for (const b of ways) b.hidden = b.dataset.startWhen !== now;
  $("start-ways").hidden = ways.every((b) => b.hidden);
}

// A try of this row's. What Windows refused is said at the foot of the page till a later try works
// (what was said since by anything else stays).
let startRefused = "";
async function tryStart(command, args) {
  try {
    await invoke(command, args);
    if (startRefused && $("message").textContent === startRefused) say("");
    startRefused = "";
  } catch (e) {
    startRefused = cap(String(e));
    say(startRefused, "error");
  }
}

async function setStart(on) {
  const from = document.activeElement;
  await tryStart("set_start_with_windows", { on });
  await refresh();
  // (A button that did its work is gone, and the page may have let go of it by now: the keys go on
  // from the switch, unless they're somewhere else already.)
  const loose = [from, document.body, null].includes(document.activeElement);
  if (from && from.closest("#start-ways") && from.hidden && loose) $("start-with-windows").focus();
}
$("start-with-windows").addEventListener("click", () => setStart(startNow().state !== "on"));
$("start-use").addEventListener("click", () => setStart(true));
$("start-remove").addEventListener("click", () => setStart(false));
$("start-open").addEventListener("click", () => tryStart("open_windows_startup_settings"));

$("close-with-game").addEventListener("click", async () => {
  await invoke("set_close_with_game", { on: !(state && state.close_with_game) });
  refresh();
});

for (const b of document.querySelectorAll("[data-region-choice]")) {
  b.addEventListener("click", async () => {
    await invoke("set_timer_region", { region: b.dataset.regionChoice }).catch((e) => say(String(e), "error"));
    refresh();
  });
}
for (const b of document.querySelectorAll("[data-lead-choice]")) {
  b.addEventListener("click", async () => {
    await invoke("set_alert_lead", { minutes: Number(b.dataset.leadChoice) });
    refresh();
  });
}

$("cubes-need-key").addEventListener("click", async () => {
  await invoke("set_cubes_need_key", { on: !(state && state.cubes_need_key) });
  refresh();
});

$("boss-on-you").addEventListener("click", async () => {
  await invoke("set_boss_on_you", { on: !(state && state.boss_on_you) });
  refresh();
});

$("alert-sound").addEventListener("click", async () => {
  await invoke("set_alert_sound", { on: !(state && state.alert_sound) });
  refresh();
  refreshSounds();
});

// ---------------------------------------------------------------- sound

// How loud everything and each widget is, what each alert plays, the built-in sounds and your
// sound files (sounds.rs).
let soundsView = null;
// The alert a sound file is being picked for (none: just added to your sounds), and the
// sound about to be deleted (it asks once more).
let soundFor = null;
let soundDeleting = null;
let soundAskTimer = null;
// The widgets with a sound of their own to turn off, and their alerts (sounds.rs).
const SOUND_WIDGETS = { "boss-warnings": ["boss", "on_you"], cubes: ["cube"], timers: ["timer"] };
// What came of a sound being added or chosen: said in every sound box (the window's, and
// the widget's own in its panel).
function soundNote(text) {
  for (const p of document.querySelectorAll("[data-sound-note]")) p.textContent = cap(text);
}
// The widget an alert is of.
const widgetOfAlert = (alert) => Object.keys(SOUND_WIDGETS).find((w) => SOUND_WIDGETS[w].includes(alert));
// An alert, or a volume, whose widget's own sound is off: said so, and where that is.
const OWN_SOUND_OFF = "its widget's own sound is off (in its settings, on the Widgets page or beside it on the overlay)";
function sayOwnSoundOff(line, muted, why = OWN_SOUND_OFF) {
  line.classList.toggle("muted", muted);
  const key = line.querySelector(".key");
  // (Not `text`: that's the name, for the search.)
  if (!key.dataset.tip) key.dataset.tip = key.title;
  const under = line.querySelector(".name small");
  if (under) {
    if (!under.dataset.tip) under.dataset.tip = under.textContent;
    setText(under, muted ? "Its widget's own sound is off" : under.dataset.tip);
  }
  key.title = key.dataset.tip + (muted ? ` · ${why}` : "");
}

// The main volume: everything's. Saved as the widgets' own are (volumeSlider, in theme.js),
// and heard once it's let go.
let mainVolumeTimer = 0;
let mainVolumeSaving = 0;
const showMainVolume = (percent) => setText($("main-volume-value"), `${percent}%`);
async function saveMainVolume() {
  clearTimeout(mainVolumeTimer);
  mainVolumeTimer = 0;
  mainVolumeSaving += 1;
  await invoke("set_sound_volume", { volume: Number($("main-volume").value) }).catch(() => {});
  mainVolumeSaving -= 1;
}
$("main-volume").addEventListener("input", () => {
  const percent = Number($("main-volume").value);
  soundVolume = percent / 100;
  if (soundsView) soundsView.volume = percent;
  showMainVolume(percent);
  clearTimeout(mainVolumeTimer);
  mainVolumeTimer = setTimeout(saveMainVolume, VOLUME_SAVE_MS);
});
$("main-volume").addEventListener("change", () => {
  saveMainVolume();
  chime();
});
function drawMainVolume() {
  if (mainVolumeTimer || mainVolumeSaving) return;
  soundVolume = soundsView.volume / 100;
  if (document.activeElement === $("main-volume")) return;
  $("main-volume").value = String(soundsView.volume);
  showMainVolume(soundsView.volume);
}
// Each widget's own volume, a share of the main one: all of them in the alerts tab, and one in
// the widget's own sound box.
const volumeLines = [...document.querySelectorAll("[data-volume-line]")].map((line) => {
  const input = line.querySelector("[data-volume]");
  const widget = input.dataset.volume;
  const draw = volumeSlider(input, line.querySelector("[data-volume-for]"), widget, (percent) => {
    // (Its hear button plays at it from now on; and what that said of the one before is over.)
    if (soundsView) soundsView.volumes = { ...soundsView.volumes, [widget]: percent };
    soundNote("");
  });
  return { line, input, widget, draw };
});
function drawVolumes() {
  if (!soundsView) return;
  drawMainVolume();
  for (const v of volumeLines) {
    v.draw(soundsView);
    // (The companion is no widget: its switch is in Appearance.)
    if (v.widget === "companion") {
      sayOwnSoundOff(v.line, !!mate && !mate.sound, "its own sound is off (in Appearance, under Shugo companion)");
      continue;
    }
    // (The death popup's own switch is in its look.)
    const off = v.widget === "death-popup" ? !!deathLook && !deathLook.sound : (soundsView.off || []).includes(v.widget);
    sayOwnSoundOff(v.line, off);
  }
}
// (One changed elsewhere while it had the focus here is drawn as it loses it.)
for (const input of [$("main-volume"), ...volumeLines.map((v) => v.input)]) input.addEventListener("blur", drawVolumes);
// A hear button: the choice as its widget plays it.
async function hearFor(widget, choice, notes) {
  const share = volumeOf(soundsView, widget) / 100;
  if (await hearChoice(choice, notes, share)) return;
  soundNote(share ? `couldn't play ${choice}` : "it's muted: its volume is at 0");
}

function drawSounds() {
  if (!soundsView) return;
  drawVolumes();
  const files = soundsView.files.map((f) => f.name);
  const off = soundsView.off || [];
  for (const sel of document.querySelectorAll("select[data-sound-alert]")) {
    // (Not under an open list: it would close.)
    if (document.activeElement !== sel) fillSounds(sel, soundsView.alerts[sel.dataset.soundAlert] || "chime", [["chime", "Chime"], ["none", "None"]], soundsView.built_in, files, true);
    sayOwnSoundOff(sel.closest(".line"), off.includes(widgetOfAlert(sel.dataset.soundAlert)));
  }
  // Each widget's own sound, in its panel.
  for (const b of document.querySelectorAll("[data-sound-widget]")) {
    const on = !off.includes(b.dataset.soundWidget);
    b.setAttribute("aria-pressed", String(on));
    b.querySelector(".state").textContent = on ? "on" : "off";
  }
  for (const p of document.querySelectorAll("[data-sound-master]")) p.hidden = soundsView.on !== false;
  GCKit.keep($("sound-files"), drawSoundFiles);
  drawRageSound();
  drawDeathSound();
}
// Your sound files, a row each: what plays it, hear it, delete it (which asks once more).
const SOUND_ASK_MS = 4000;
function askSound(name) {
  clearTimeout(soundAskTimer);
  soundDeleting = name;
  soundAskTimer = name === null ? null : setTimeout(() => askSound(null), SOUND_ASK_MS);
  drawSounds();
}
function soundButton(name, key, cls, title, icon, act, text) {
  const b = el("button", `gk-btn small ${cls}`);
  b.type = "button";
  b.dataset.key = `${key} ${name}`;
  b.title = title;
  if (icon) b.append(GCKit.icon(icon, "small"));
  if (text) b.append(text);
  else b.setAttribute("aria-label", `${title}: ${name}`);
  b.addEventListener("click", act);
  return b;
}
function drawSoundFiles() {
  const rows = soundsView.files.map((f) => {
    const row = el("span", "st-file");
    const name = el("span", "st-file-name");
    const called = el("span", "gk-cut", f.name);
    called.title = f.name;
    name.append(called, el("small", "gk-note", f.uses ? `Played by ${f.uses} ${f.uses === 1 ? "thing" : "things"}` : "Nothing plays it yet"));
    row.append(
      name,
      soundButton(f.name, "hear", "square", "Hear it", "sound", async () => {
        if (!(await hearChoice(f.name))) soundNote(`couldn't play ${f.name}`);
      }),
    );
    if (soundDeleting === f.name) {
      row.append(
        soundButton(f.name, "delete", "danger sure", "Click again to delete it", "", async () => {
          clearTimeout(soundAskTimer);
          soundDeleting = null;
          heardSounds.delete(f.name);
          await invoke("delete_sound", { name: f.name }).catch((e) => soundNote(String(e)));
          refreshSounds();
        }, "Delete"),
        soundButton(f.name, "keep", "", "Keep it", "", () => askSound(null), "Keep"),
      );
    } else {
      row.append(
        soundButton(f.name, "delete", "square danger", f.uses ? `Delete it: what plays it (${f.uses}) goes back to its chime, or to nothing where it had none at first` : "Delete it", "bin", () => askSound(f.name)),
      );
    }
    return row;
  });
  const add = el("button", "gk-btn st-add");
  add.type = "button";
  add.dataset.key = "add";
  add.append(GCKit.icon("plus", "small"), "Add a sound");
  add.title = "Pick a sound file (wav, mp3, ogg, flac or m4a, 2 MB at most): a copy is kept with your settings";
  add.addEventListener("click", () => {
    soundFor = null;
    $("sound-file").click();
  });
  $("sound-files").replaceChildren(...(rows.length ? rows : [el("span", "gk-note", "None yet: wav, mp3, ogg, flac or m4a, 2 MB at most.")]), add);
}
async function refreshSounds() {
  try {
    soundsView = await invoke("sounds");
    drawSounds();
  } catch {
    // Next time, then.
  }
}
for (const b of document.querySelectorAll("[data-sound-widget]")) {
  b.addEventListener("click", async () => {
    const widget = b.dataset.soundWidget;
    const on = !!(soundsView && (soundsView.off || []).includes(widget));
    await invoke("set_widget_sound", { widget, on }).catch((e) => soundNote(String(e)));
    refreshSounds();
  });
}
for (const sel of document.querySelectorAll("select[data-sound-alert]")) {
  sel.addEventListener("change", async () => {
    const alert = sel.dataset.soundAlert;
    if (sel.value === SOUND_ADD) {
      soundFor = alert;
      sel.blur();
      drawSounds();
      $("sound-file").click();
      return;
    }
    await invoke("set_sound_choice", { alert, sound: sel.value }).catch((e) => soundNote(String(e)));
    sel.blur();
    refreshSounds();
  });
}
for (const b of document.querySelectorAll("button[data-hear-alert]")) {
  b.addEventListener("click", async () => {
    const alert = b.dataset.hearAlert;
    await hearFor(widgetOfAlert(alert), (soundsView && soundsView.alerts[alert]) || "chime", CHIMES[alert]);
  });
}
$("sound-file").addEventListener("change", async () => {
  const file = $("sound-file").files[0];
  $("sound-file").value = "";
  const alert = soundFor;
  soundFor = null;
  if (!file) return;
  try {
    const name = await addSoundFile(file);
    if (alert) await invoke("set_sound_choice", { alert, sound: name });
    soundNote(`added ${name}`);
  } catch (e) {
    soundNote(e instanceof Error ? e.message : String(e));
  }
  refreshSounds();
});
// What the app says while the page isn't shown (another page of the launcher's is, or the
// launcher's hidden) is taken in as it's shown again: till then it asks nothing.
const missed = new Set();
const whenShown = (f) => void (document.hidden ? missed.add(f) : f());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  const now = [...missed];
  missed.clear();
  for (const f of now) f();
});
tauri.event.listen("sounds-changed", () => whenShown(refreshSounds));
// A deleted sound file the Rage alert played is taken out of the vitals setup too.
const refreshRageSound = () =>
  invoke("vitals_setup")
    .then((v) => {
      if (v) vitals = v;
      drawRageSound();
    })
    .catch(() => {});
tauri.event.listen("sounds-changed", () => whenShown(refreshRageSound));
// And one the death popup played out of its look.
tauri.event.listen("sounds-changed", () => whenShown(loadDeathLook));
refreshSounds();

$("pet-souls").addEventListener("click", async () => {
  await invoke("set_pet_souls", { on: !(state && state.pet_souls) });
  refresh();
});

// ---------------------------------------------------------------- action bars

// Each bar is set up beside it on the overlay (barsettings.js): this only starts arranging.
$("ab-arrange").addEventListener("click", () => $("arrange-overlay").click());

// ---------------------------------------------------------------- cooldowns look

// The cooldowns widget: a list, or a timeline with Ready on the left or the right, and its
// size.
let cdLook = null;
const CD_SIZE = { min: 70, max: 250, step: 10 };

function drawCdLook() {
  if (!cdLook) return;
  for (const b of document.querySelectorAll("[data-cd-look]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.cdLook === cdLook.look));
  }
  for (const b of document.querySelectorAll("[data-cd-ready]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String((b.dataset.cdReady === "right") === cdLook.ready_right));
    // Only the timeline has a Ready end.
    b.disabled = cdLook.look !== "timeline";
  }
  const timeline = cdLook.look === "timeline";
  for (const b of document.querySelectorAll("[data-cd-scale]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.cdScale === cdLook.scale));
    b.disabled = !timeline;
  }
  for (const line of document.querySelectorAll(".cd-timeline")) line.classList.toggle("off", !timeline);
  setToggle("cd-bar-look", !!cdLook.bar);
  $("cd-size-value").textContent = `${cdLook.size}%`;
  $("cd-size-down").disabled = !timeline || cdLook.size <= CD_SIZE.min;
  $("cd-size-up").disabled = !timeline || cdLook.size >= CD_SIZE.max;
}

async function setCdLook(next) {
  try {
    cdLook = await invoke("set_cooldowns_look", { look: next.look, readyRight: next.ready_right, size: next.size, scale: next.scale, barLook: next.barLook });
  } catch {
    // Unchanged, then.
  }
  drawCdLook();
}

for (const b of document.querySelectorAll("[data-cd-look]")) {
  b.addEventListener("click", () => cdLook && setCdLook({ ...cdLook, look: b.dataset.cdLook }));
}
for (const b of document.querySelectorAll("[data-cd-ready]")) {
  b.addEventListener("click", () => cdLook && setCdLook({ ...cdLook, ready_right: b.dataset.cdReady === "right" }));
}
for (const b of document.querySelectorAll("[data-cd-scale]")) {
  b.addEventListener("click", () => cdLook && setCdLook({ ...cdLook, scale: b.dataset.cdScale }));
}
$("cd-bar-look").addEventListener("click", () => cdLook && setCdLook({ ...cdLook, barLook: !cdLook.bar }));
$("cd-size-down").addEventListener("click", () => cdLook && setCdLook({ ...cdLook, size: cdLook.size - CD_SIZE.step }));
$("cd-size-up").addEventListener("click", () => cdLook && setCdLook({ ...cdLook, size: cdLook.size + CD_SIZE.step }));
invoke("cooldowns_look")
  .then((l) => {
    cdLook = l;
    drawCdLook();
  })
  .catch(() => {});

// ---------------------------------------------------------------- target frame

// How the target frame looks (targetframe.rs); the widget follows each change at once.
let targetSetup = null;

function drawTargetSetup() {
  const t = targetSetup;
  if (!t) return;
  for (const b of document.querySelectorAll("[data-tf]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(t[b.dataset.tf] === b.dataset.tfValue));
  }
  const hidden = new Set(t.hidden || []);
  for (const b of document.querySelectorAll("[data-tf-part]")) {
    const on = !hidden.has(b.dataset.tfPart);
    b.setAttribute("aria-pressed", String(on));
    b.querySelector(".state").textContent = on ? "on" : "off";
  }
}

async function setTargetSetup(change) {
  try {
    targetSetup = await invoke("set_target_setup", { change });
  } catch {
    // Unchanged, then.
  }
  drawTargetSetup();
}

for (const b of document.querySelectorAll("[data-tf]")) {
  const key = { class_look: "classLook", rank_style: "rankStyle" }[b.dataset.tf];
  b.addEventListener("click", () => setTargetSetup({ [key]: b.dataset.tfValue }));
}
for (const b of document.querySelectorAll("[data-tf-part]")) {
  b.addEventListener("click", () => setTargetSetup({ part: b.dataset.tfPart, shown: b.getAttribute("aria-pressed") !== "true" }));
}
$("tf-reset").addEventListener("click", async () => {
  try {
    targetSetup = await invoke("reset_target_setup");
  } catch {
    // Unchanged, then.
  }
  drawTargetSetup();
});
invoke("target_setup")
  .then((t) => {
    targetSetup = t;
    drawTargetSetup();
  })
  .catch(() => {});

// ---------------------------------------------------------------- vitals arcs

// How the vitals arcs look (vitals.rs); the widget follows each change at once.
let vitals = null;
const VT_ROUND_STEP = 10;
const VT_TEXT = { min: 50, max: 200, step: 10 };
const VT_WIDTH = { min: 50, max: 300, step: 25 };
// An effect's own settings (vitals.rs: EFFECT_STRENGTHS, EFFECT_BRIGHTNESSES, EFFECT_SIZES,
// EFFECT_SPEEDS).
const VT_FX = {
  strength: { key: "effect_strength", change: "effectStrength", min: 25, max: 300, step: 25 },
  brightness: { key: "effect_brightness", change: "effectBrightness", min: 25, max: 300, step: 25 },
  size: { key: "effect_size", change: "effectSize", min: 50, max: 200, step: 25 },
  speed: { key: "effect_speed", change: "effectSpeed", min: 25, max: 300, step: 25 },
};

// The vitals arcs' settings, a tab each; the last one chosen remembered.
const VT_TAB_KEY = "settings-vitals-tab";
function showVitalsTab(name) {
  const panels = [...document.querySelectorAll("[data-vt-panel]")];
  if (!panels.some((p) => p.dataset.vtPanel === name)) name = panels[0].dataset.vtPanel;
  for (const b of document.querySelectorAll("[data-vt-tab]")) b.setAttribute("aria-selected", String(b.dataset.vtTab === name));
  for (const p of panels) p.hidden = p.dataset.vtPanel !== name;
  try {
    localStorage.setItem(VT_TAB_KEY, name);
  } catch {
    // Not remembered, then.
  }
}
for (const b of document.querySelectorAll("[data-vt-tab]")) b.addEventListener("click", () => showVitalsTab(b.dataset.vtTab));
{
  let last = "look";
  try {
    last = localStorage.getItem(VT_TAB_KEY) || last;
  } catch {
    // The first, then.
  }
  showVitalsTab(last);
}

function drawVitals() {
  const v = vitals;
  if (!v) return;
  for (const b of document.querySelectorAll("[data-vt]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(v[b.dataset.vt] === b.dataset.vtValue));
  }
  sayPicked(document.querySelector('[data-vt="effect"]').parentElement);
  $("vt-round-value").textContent = v.roundness === 0 ? "Straight" : `${v.roundness}%`;
  $("vt-round-down").disabled = v.roundness <= 0;
  $("vt-round-up").disabled = v.roundness >= 100;
  $("vt-text-value").textContent = `${v.text_size}%`;
  $("vt-text-down").disabled = v.text_size <= VT_TEXT.min;
  $("vt-text-up").disabled = v.text_size >= VT_TEXT.max;
  $("vt-width-value").textContent = `${v.width}%`;
  $("vt-width-down").disabled = v.width <= VT_WIDTH.min;
  $("vt-width-up").disabled = v.width >= VT_WIDTH.max;
  // An effect's own settings: nothing to change with none chosen.
  const noEffect = !v.effect || v.effect === "none";
  for (const [name, f] of Object.entries(VT_FX)) {
    const now = v[f.key] || 100;
    $(`vt-fx-${name}-value`).textContent = `${now}%`;
    $(`vt-fx-${name}-down`).disabled = noEffect || now <= f.min;
    $(`vt-fx-${name}-up`).disabled = noEffect || now >= f.max;
  }
  for (const line of document.querySelectorAll(".vt-fx")) line.classList.toggle("off", noEffect);
  $("vt-fx-note").textContent = noEffect
    ? "Pick an effect to set its strength, brightness, size and speed. The arcs stay where they are: an effect only draws over and around them."
    : "Each arc keeps its own colour, and the arcs stay where they are: an effect only draws over and around them.";
  drawArcColours(v.colours || {});
  setToggle("vt-always", v.always_show);
  setToggle("vt-hide-full", v.hide_full);
  setToggle("vt-trail", v.trail);
  setToggle("vt-hp-warn", v.hp_warn);
  setToggle("vt-cast", v.show_cast);
  setToggle("cb-vitals-cast", v.show_cast);
  setToggle("vt-rage", v.rage_arc !== false);
  setToggle("vt-rage-pulse", v.rage_pulse !== false);
  setToggle("vt-rage-fight", v.rage_in_fight !== false);
  drawRageSound();
  const hiddenArcs = new Set(v.hidden_arcs || []);
  for (const b of document.querySelectorAll("[data-vt-arc]")) {
    const on = !hiddenArcs.has(b.dataset.vtArc);
    b.setAttribute("aria-checked", String(on));
    b.textContent = on ? "on" : "off";
  }
  for (const b of document.querySelectorAll("[data-vt-spot]")) {
    const [side, layer] = (v.arc_spots || {})[b.dataset.vtSpot]?.split("-") || [];
    b.setAttribute("aria-checked", String(b.dataset.vtSide ? b.dataset.vtSide === side : b.dataset.vtLayer === layer));
  }
  // Its look only matters while it shows.
  for (const b of document.querySelectorAll('[data-vt="cast"]')) b.disabled = !v.show_cast;
}

// The arcs' colours: a swatch each to pick another, made once and updated in place
// (making them again closes a picker that's open). The built-in ones are panel.css's.
const ARC_COLOURS = [
  ["hp", "HP", "#ef6b4f"],
  ["stamina", "Stamina", "#6dd37b"],
  ["mp", "MP", "#4ea2e6"],
  ["flight", "Flight power", "#f2c84b"],
  ["cast", "Cast", null],
  ["shield", "Shield", "#ffffff"],
  ["rage", "Rage", "#ff8c2e"],
];
let arcSwatches = null;

function makeArcColours() {
  const items = ARC_COLOURS.map(([key, name]) => ({ key, name, ...makeNamed(name, `${name}: the arc's colour`, (colour) => vitals && setVitals({ colours: { ...(vitals.colours || {}), [key]: colour } })) }));
  const reset = makeReset("Reset", "Every arc back to its built-in colour", () => setVitals({ colours: {} }));
  $("vt-colours").replaceChildren(...items.map((i) => i.b), reset);
  return { items, reset };
}

function drawArcColours(colours) {
  if (!arcSwatches) arcSwatches = makeArcColours();
  // The cast's built-in colour is the theme's.
  const theme = themeFill();
  for (const { key, name, b, input } of arcSwatches.items) {
    const builtIn = ARC_COLOURS.find(([k]) => k === key)[2] || theme;
    const own = isHexColor(colours[key]);
    const colour = own ? colours[key] : builtIn;
    b.style.setProperty("--swatch", colour);
    b.classList.toggle("yours", own);
    b.title = `${name}: ${colour}${own ? " (yours)" : key === "cast" ? " (the theme's)" : ""} · click to pick another colour`;
    showPicked(input, colour);
  }
  arcSwatches.reset.hidden = !Object.keys(colours).length;
}

async function setVitals(change) {
  try {
    vitals = await invoke("set_vitals", { change });
  } catch {
    // Unchanged, then.
  }
  drawVitals();
}

for (const b of document.querySelectorAll("[data-vt]")) {
  const key = { style: "style", effect: "effect", numbers: "numbers", text_backing: "textBacking", text_at: "textAt", cast: "cast" }[b.dataset.vt];
  b.addEventListener("click", () => setVitals({ [key]: b.dataset.vtValue }));
}
$("vt-round-down").addEventListener("click", () => vitals && setVitals({ roundness: vitals.roundness - VT_ROUND_STEP }));
$("vt-round-up").addEventListener("click", () => vitals && setVitals({ roundness: vitals.roundness + VT_ROUND_STEP }));
$("vt-text-down").addEventListener("click", () => vitals && setVitals({ textSize: vitals.text_size - VT_TEXT.step }));
$("vt-text-up").addEventListener("click", () => vitals && setVitals({ textSize: vitals.text_size + VT_TEXT.step }));
$("vt-width-down").addEventListener("click", () => vitals && setVitals({ width: vitals.width - VT_WIDTH.step }));
$("vt-width-up").addEventListener("click", () => vitals && setVitals({ width: vitals.width + VT_WIDTH.step }));
for (const [name, f] of Object.entries(VT_FX)) {
  $(`vt-fx-${name}-down`).addEventListener("click", () => vitals && setVitals({ [f.change]: (vitals[f.key] || 100) - f.step }));
  $(`vt-fx-${name}-up`).addEventListener("click", () => vitals && setVitals({ [f.change]: (vitals[f.key] || 100) + f.step }));
}
$("vt-always").addEventListener("click", () => vitals && setVitals({ alwaysShow: !vitals.always_show }));
$("vt-hide-full").addEventListener("click", () => vitals && setVitals({ hideFull: !vitals.hide_full }));
$("vt-trail").addEventListener("click", () => vitals && setVitals({ trail: !vitals.trail }));
$("vt-hp-warn").addEventListener("click", () => vitals && setVitals({ hpWarn: !vitals.hp_warn }));
$("vt-cast").addEventListener("click", () => vitals && setVitals({ showCast: !vitals.show_cast }));
$("vt-rage").addEventListener("click", () => vitals && setVitals({ rageArc: vitals.rage_arc === false }));
$("vt-rage-pulse").addEventListener("click", () => vitals && setVitals({ ragePulse: vitals.rage_pulse === false }));
$("vt-rage-fight").addEventListener("click", () => vitals && setVitals({ rageInFight: vitals.rage_in_fight === false }));
// The Rage alert's sound: nothing (as at first), the chime, a built-in sound or one of your
// sound files (added in settings → alerts → sound).
function drawRageSound() {
  const sel = $("vt-rage-sound");
  if (!vitals || document.activeElement === sel) return;
  fillSounds(sel, vitals.rage_sound || "none", [["none", "None"], ["chime", "Chime"]], soundsView ? soundsView.built_in : [], soundsView ? soundsView.files.map((f) => f.name) : [], false);
}
$("vt-rage-sound").addEventListener("change", () => {
  const sel = $("vt-rage-sound");
  sel.blur();
  if (vitals) setVitals({ rageSound: sel.value });
});
$("vt-rage-hear").addEventListener("click", () => hearFor("vitals", (vitals && vitals.rage_sound) || "none", CHIMES.rage));
for (const b of document.querySelectorAll("[data-vt-arc]")) {
  b.addEventListener("click", () => vitals && setVitals({ arc: b.dataset.vtArc, arcShown: b.getAttribute("aria-checked") !== "true" }));
}
// A side or outer/inner: the other half of the spot kept.
for (const b of document.querySelectorAll("[data-vt-spot]")) {
  b.addEventListener("click", () => {
    const arc = b.dataset.vtSpot;
    const [side, layer] = (vitals?.arc_spots?.[arc] || "left-outer").split("-");
    if (vitals) setVitals({ arc, spot: `${b.dataset.vtSide || side}-${b.dataset.vtLayer || layer}` });
  });
}
$("vt-reset").addEventListener("click", async () => {
  try {
    vitals = await invoke("reset_vitals");
  } catch {
    // Unchanged, then.
  }
  drawVitals();
});
invoke("vitals_setup")
  .then((v) => {
    vitals = v;
    drawVitals();
  })
  .catch(() => {});

// ---------------------------------------------------------------- cast bar

// How the cast bar widget looks (castbar.rs), and where else your cast shows; the widget
// follows each change at once.
let castBar = null;
const CB_STEPS = {
  thick: { key: "thickness", change: "thickness", min: 25, max: 400, step: 25 },
  text: { key: "text_size", change: "textSize", min: 50, max: 300, step: 10 },
  "fx-strength": { key: "effect_strength", change: "effectStrength", min: 25, max: 300, step: 25, fx: true },
  "fx-brightness": { key: "effect_brightness", change: "effectBrightness", min: 25, max: 300, step: 25, fx: true },
  "fx-size": { key: "effect_size", change: "effectSize", min: 50, max: 200, step: 25, fx: true },
  "fx-speed": { key: "effect_speed", change: "effectSpeed", min: 25, max: 300, step: 25, fx: true },
};
const CB_TOGGLES = { "cb-icon": ["icon", "icon"], "cb-name": ["name", "name"], "cb-marks": ["marks", "marks"], "cb-always": ["always_show", "alwaysShow"], "cb-fx-always": ["effect_always", "effectAlways"] };

// Its settings, a tab each; the last one chosen remembered.
const CB_TAB_KEY = "settings-cast-bar-tab";
function showCastBarTab(name) {
  const panels = [...document.querySelectorAll("[data-cb-panel]")];
  if (!panels.some((p) => p.dataset.cbPanel === name)) name = panels[0].dataset.cbPanel;
  for (const b of document.querySelectorAll("[data-cb-tab]")) b.setAttribute("aria-selected", String(b.dataset.cbTab === name));
  for (const p of panels) p.hidden = p.dataset.cbPanel !== name;
  try {
    localStorage.setItem(CB_TAB_KEY, name);
  } catch {
    // Not remembered, then.
  }
}
for (const b of document.querySelectorAll("[data-cb-tab]")) b.addEventListener("click", () => showCastBarTab(b.dataset.cbTab));
{
  let last = "look";
  try {
    last = localStorage.getItem(CB_TAB_KEY) || last;
  } catch {
    // The first, then.
  }
  showCastBarTab(last);
}

// Its colour: one swatch (made once, see the class colours), and the theme's to drop yours.
let castSwatch = null;
function drawCastColour(own) {
  if (!castSwatch) {
    const { b, input } = makeNamed("", "The cast bar's colour", (colour) => setCastBar({ colour }));
    const reset = makeReset("The theme's", "The theme's colour again", () => setCastBar({ colour: "" }));
    $("cb-colour").replaceChildren(reset, b);
    castSwatch = { b, input, reset };
  }
  const mine = isHexColor(own);
  const colour = mine ? own : themeFill();
  castSwatch.b.style.setProperty("--swatch", colour);
  castSwatch.b.classList.toggle("yours", mine);
  castSwatch.b.children[1].textContent = mine ? "Yours" : "The theme's";
  castSwatch.b.title = `${colour}${mine ? " (yours)" : " (the theme's)"} · click to pick another colour`;
  showPicked(castSwatch.input, colour);
  castSwatch.reset.hidden = !mine;
}

function drawCastBar() {
  const c = castBar;
  if (!c) return;
  for (const b of document.querySelectorAll("[data-cb]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(c[b.dataset.cb] === b.dataset.cbValue));
  }
  sayPicked(document.querySelector('[data-cb="effect"]').parentElement);
  // The effect's own settings: the vitals arcs' with "as the vitals arcs", none with none.
  const own = c.effect !== "match" && c.effect !== "none";
  for (const [name, f] of Object.entries(CB_STEPS)) {
    const now = c[f.key] || 100;
    const off = f.fx && !own;
    $(`cb-${name}-value`).textContent = `${now}%`;
    $(`cb-${name}-down`).disabled = off || now <= f.min;
    $(`cb-${name}-up`).disabled = off || now >= f.max;
  }
  for (const line of document.querySelectorAll(".cb-fx")) line.classList.toggle("off", !own);
  $("cb-fx-note").textContent =
    c.effect === "match"
      ? "The bar has the vitals arcs' effect, as strong, bright, big and fast as theirs (set there), in its own colour. Pick one here for the bar to have its own."
      : c.effect === "none"
        ? "No effect on the bar. An effect only draws around the bar: it never moves or resizes it."
        : "The bar's own effect, in its colour. It only draws around the bar: it never moves or resizes it.";
  for (const [id, [key]] of Object.entries(CB_TOGGLES)) setToggle(id, !!c[key]);
  // The effect between casts: only with the bar showing then.
  $("cb-fx-always").disabled = !c.always_show;
  $("cb-fx-always").classList.toggle("off", !c.always_show);
  setToggle("cb-player-cast", c.player_cast !== false);
  drawCastColour(c.colour);
}

async function setCastBar(change) {
  try {
    castBar = await invoke("set_cast_bar", { change });
  } catch {
    // Unchanged, then.
  }
  drawCastBar();
}

for (const b of document.querySelectorAll("[data-cb]")) {
  const key = { style: "style", effect: "effect", ends: "ends", time: "time", text_at: "textAt" }[b.dataset.cb];
  b.addEventListener("click", () => setCastBar({ [key]: b.dataset.cbValue }));
}
for (const [name, f] of Object.entries(CB_STEPS)) {
  $(`cb-${name}-down`).addEventListener("click", () => castBar && setCastBar({ [f.change]: (castBar[f.key] || 100) - f.step }));
  $(`cb-${name}-up`).addEventListener("click", () => castBar && setCastBar({ [f.change]: (castBar[f.key] || 100) + f.step }));
}
for (const [id, [key, change]] of Object.entries(CB_TOGGLES)) $(id).addEventListener("click", () => castBar && setCastBar({ [change]: !castBar[key] }));
$("cb-player-cast").addEventListener("click", async () => {
  if (!castBar) return;
  try {
    castBar = await invoke("set_player_cast", { on: castBar.player_cast === false });
  } catch {
    // Unchanged, then.
  }
  drawCastBar();
});
// The vitals arcs' own cast: their setting, from here too.
$("cb-vitals-cast").addEventListener("click", () => vitals && setVitals({ showCast: !vitals.show_cast }));
$("cb-reset").addEventListener("click", async () => {
  try {
    castBar = await invoke("reset_cast_bar");
  } catch {
    // Unchanged, then.
  }
  drawCastBar();
});
invoke("cast_bar_setup")
  .then((c) => {
    castBar = c;
    drawCastBar();
  })
  .catch(() => {});

// Changed somewhere else (a widget's settings can be open on the overlay and in the launcher
// at once): each comes as it's read above. The newest is taken in.
function follow(event, take) {
  let last = null;
  const now = () => take(last);
  tauri.event.listen(event, (e) => {
    last = e.payload;
    if (last) whenShown(now);
  });
}
follow("cooldowns-look", (l) => {
  cdLook = l;
  drawCdLook();
});
follow("target-setup", (t) => {
  targetSetup = t;
  drawTargetSetup();
});
follow("vitals-setup", (v) => {
  vitals = v;
  drawVitals();
});
follow("cast-bar-setup", (c) => {
  castBar = c;
  drawCastBar();
});

// The launcher's own: its Themes page (there only in the launcher), and what its x does.
$("to-themes").hidden = !document.documentElement.classList.contains("in-shell");
$("open-themes").addEventListener("click", () => invoke("visit_page", { page: "themes" }).catch(() => {}));
for (const b of document.querySelectorAll("[data-launcher-close]")) {
  b.addEventListener("click", async () => {
    await invoke("set_launcher_close", { close: b.dataset.launcherClose }).catch((e) => say(String(e), "error"));
    refresh();
  });
}

for (const b of document.querySelectorAll("[data-fade-choice]")) {
  b.addEventListener("click", async () => {
    await invoke("set_hide_after", { seconds: Number(b.dataset.fadeChoice) });
    refresh();
  });
}

for (const b of document.querySelectorAll("[data-meter-fade]")) {
  b.addEventListener("click", async () => {
    const v = b.dataset.meterFade;
    await invoke("set_meter_hide_after", { seconds: v === "same" ? null : Number(v) });
    refresh();
  });
}

$("record").addEventListener("click", async () => {
  await invoke("set_record", { record: !(state && state.record) });
  refresh();
});

// ---------------------------------------------------------------- font picker

let fonts = null; // installed families, loaded when the menu first opens
let menuItems = []; // the options shown, in order
let activeIndex = -1;

async function openFontMenu() {
  if (!fonts) fonts = await invoke("list_fonts").catch(() => []);
  $("font-menu").hidden = false;
  $("font-button").setAttribute("aria-expanded", "true");
  $("font-filter").value = "";
  drawFontList("");
  placeFontMenu();
  // (Its list has its height by now: the one chosen is brought into it.)
  setActive(activeIndex, true);
  $("font-filter").focus();
}

function closeFontMenu() {
  if ($("font-menu").hidden) return;
  $("font-menu").hidden = true;
  $("font-button").setAttribute("aria-expanded", "false");
  $("font-button").focus();
}

// Under the button (or above it if there's more room there), right-aligned with it and
// inside the window.
function placeFontMenu() {
  const menu = $("font-menu");
  const b = $("font-button").getBoundingClientRect();
  const margin = 8;
  const below = innerHeight - b.bottom - margin;
  const above = b.top - margin;
  const down = below >= 200 || below >= above;
  menu.style.maxHeight = `${Math.max(120, (down ? below : above) - 4)}px`;
  menu.style.top = down ? `${b.bottom + 4}px` : "";
  menu.style.bottom = down ? "" : `${innerHeight - b.top + 4}px`;
  const left = Math.min(b.right - menu.offsetWidth, innerWidth - menu.offsetWidth - margin);
  menu.style.left = `${Math.max(margin, left)}px`;
}

function drawFontList(filter) {
  const list = $("font-list");
  list.replaceChildren();
  menuItems = [];
  const q = filter.trim().toLowerCase();
  const current = state ? state.appearance.font : "";
  const add = (name, label) => {
    const item = el("li", "st-font gk-cut", label);
    item.title = label;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(name === current));
    // Each font shows in itself (names come from Windows and are checked by the app).
    // (The launcher's two are this page's own: its name is in the one, and what they're for
    // in both.)
    if (name === BOTH_FONTS) {
      const what = el("small", "gk-note", "The launcher's own: Sora for words, ");
      what.append(el("span", "gk-n", "JetBrains Mono for figures 0123"));
      item.append(what);
      item.title = "The launcher's own fonts: Sora for words, JetBrains Mono for figures";
    } else item.style.fontFamily = `"${name || BUILT_IN_FONT}", monospace`;
    item.addEventListener("click", () => chooseFont(name));
    item.addEventListener("mousemove", () => setActive(menuItems.indexOf(item), false));
    list.append(item);
    menuItems.push(item);
  };
  const group = (title) => list.append(el("li", "gk-label", title));
  // (Found by its two fonts' names as well.)
  if ([BOTH_FONTS, "Sora", "JetBrains Mono"].some((n) => n.toLowerCase().startsWith(q))) {
    group("Default");
    add(BOTH_FONTS, BOTH_FONTS);
  }
  // (Both of these are listed once: the app has "Launcher" in its list too, and the built-in one
  // may be installed.)
  const builtIn = BUILT_IN_FONT.toLowerCase().includes(q);
  const matches = (fonts || []).filter(
    (f) => f.name !== BUILT_IN_FONT && f.name !== BOTH_FONTS && (!q || f.name.toLowerCase().includes(q)),
  );
  const mono = matches.filter((f) => f.mono);
  const other = matches.filter((f) => !f.mono);
  if (builtIn || mono.length) {
    group("Monospace");
    if (builtIn) add("", `${BUILT_IN_FONT} (built in)`);
    for (const f of mono) add(f.name, f.name);
  }
  if (other.length) {
    group("Other fonts");
    for (const f of other) add(f.name, f.name);
  }
  if (!menuItems.length) list.append(el("li", "gk-note", "No fonts match"));
  const selected = menuItems.findIndex((i) => i.getAttribute("aria-selected") === "true");
  setActive(selected >= 0 ? selected : 0, true);
}

function setActive(index, scroll) {
  activeIndex = index;
  menuItems.forEach((item, i) => item.classList.toggle("active", i === index));
  if (scroll && menuItems[index]) GCKit.show($("font-list"), menuItems[index]);
}

function chooseFont(name) {
  closeFontMenu();
  setAppearance({ font: name });
}

$("font-button").addEventListener("click", () => ($("font-menu").hidden ? openFontMenu() : closeFontMenu()));
$("font-filter").addEventListener("input", (e) => drawFontList(e.target.value));
$("font-filter").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!menuItems.length) return;
    const step = e.key === "ArrowDown" ? 1 : -1;
    setActive((activeIndex + step + menuItems.length) % menuItems.length, true);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (menuItems[activeIndex]) menuItems[activeIndex].click();
  } else if (e.key === "Escape") {
    // Only the menu closes, not the settings window.
    e.preventDefault();
    e.stopPropagation();
    closeFontMenu();
  } else if (e.key === "Tab") {
    closeFontMenu();
  }
});
document.addEventListener("mousedown", (e) => {
  if (!$("font-menu").hidden && !e.target.closest("#font-menu, #font-button")) closeFontMenu();
});
window.addEventListener("resize", () => {
  if (!$("font-menu").hidden) placeFontMenu();
});

// ---------------------------------------------------------------- reset

// Two clicks: the first asks, the second (within a few seconds) resets.
function askAgain(id, sure) {
  const word = $(id).querySelector(".state");
  word.textContent = sure ? "Sure? Reset" : "Reset";
  word.classList.toggle("sure", sure);
}
let resetArmed = null;
function disarmReset() {
  clearTimeout(resetArmed);
  resetArmed = null;
  askAgain("reset", false);
}
$("reset").addEventListener("click", async () => {
  if (!resetArmed) {
    askAgain("reset", true);
    resetArmed = setTimeout(disarmReset, 3000);
    return;
  }
  disarmReset();
  try {
    const a = await invoke("reset_appearance");
    if (state) state.appearance = a;
    drawAppearance(a);
    say("The appearance is back to the defaults", "ok");
  } catch (e) {
    say(String(e), "error");
  }
});

// The same two clicks for every setting and keybind.
let resetAllArmed = null;
function disarmResetAll() {
  clearTimeout(resetAllArmed);
  resetAllArmed = null;
  askAgain("reset-all", false);
}
$("reset-all").addEventListener("click", async () => {
  if (!resetAllArmed) {
    askAgain("reset-all", true);
    resetAllArmed = setTimeout(disarmResetAll, 3000);
    return;
  }
  disarmResetAll();
  try {
    await invoke("reset_settings");
    await refresh();
    say("Settings and keybinds are back to the defaults", "ok");
  } catch (e) {
    say(String(e), "error");
  }
});

$("shortcut").addEventListener("click", async () => {
  try {
    say(await invoke("create_shortcuts"), "ok");
  } catch (e) {
    say(`couldn't add the shortcut: ${e}`, "error");
  }
});

$("close").addEventListener("click", () => invoke("hide_settings"));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  // (The font menu open with the keys elsewhere: it closes, nothing else.)
  if (!$("font-menu").hidden) return closeFontMenu();
  // A search first: Esc clears it, the next one closes.
  if (searching()) {
    e.preventDefault();
    clearSearch();
    return;
  }
  invoke("hide_settings");
});

// A change from another window (or "reset appearance") shows here too.
tauri.event.listen("appearance", (e) => {
  if (state) state.appearance = e.payload;
  drawAppearance(e.payload);
});
// Sent here for one of the tabs (Home's tiles, a page that says what's switched off): it, and
// not what a search left in the box finds. (Not a widget's panel: it has no tabs.)
if (!(typeof FRAME !== "undefined" && FRAME)) {
  tauri.event.listen("settings-tab", (e) => {
    clearSearch(false);
    showTab(e.payload);
  });
}

// ---------------------------------------------------------------- tabs

const TAB_KEY = "settings-tab";
const tabButtons = [...document.querySelectorAll("#tabs [role=tab]")];
const panels = [...document.querySelectorAll(".tab-panel")];

function storedTab() {
  try {
    return localStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
}

// (A tab with nothing of its own but widgets' settings isn't one to go to.)
const tabsShown = () => tabButtons.filter((b) => !b.hidden);

function showTab(name, focus = false) {
  if (!tabsShown().some((b) => b.dataset.tab === name)) name = panels[0].dataset.tab;
  // What was said is of the tab it was said on.
  if (name !== currentTab()) say("");
  for (const b of tabButtons) {
    const on = b.dataset.tab === name;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  for (const p of panels) p.classList.toggle("active", p.dataset.tab === name);
  try {
    localStorage.setItem(TAB_KEY, name);
  } catch {
    // Not remembered, then.
  }
}

// The overlay tab's widget settings: a tab each (cooldowns, action bar, vitals arcs…), the
// last one chosen remembered.
const SUBTAB_KEY = "settings-subtab";
const subtabButtons = [...document.querySelectorAll("#subtabs [role=tab]")];
const subpanels = [...document.querySelectorAll(".subpanel")];

function showSubtab(name, focus = false) {
  if (!subpanels.some((p) => p.dataset.subtab === name)) name = subpanels[0].dataset.subtab;
  for (const b of subtabButtons) {
    const on = b.dataset.subtab === name;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  for (const p of subpanels) p.classList.toggle("active", p.dataset.subtab === name);
  try {
    localStorage.setItem(SUBTAB_KEY, name);
  } catch {
    // Not remembered, then.
  }
}

for (const b of subtabButtons) {
  b.addEventListener("click", () => showSubtab(b.dataset.subtab));
  // Arrow keys move along them, as along the tabs.
  b.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const i = subtabButtons.indexOf(b);
    const next = subtabButtons[(i + (e.key === "ArrowRight" ? 1 : -1) + subtabButtons.length) % subtabButtons.length];
    showSubtab(next.dataset.subtab, true);
  });
}
try {
  showSubtab(localStorage.getItem(SUBTAB_KEY));
} catch {
  showSubtab(null);
}

function currentTab() {
  const b = tabButtons.find((x) => x.getAttribute("aria-selected") === "true");
  return b ? b.dataset.tab : panels[0].dataset.tab;
}

function stepTab(step, focus) {
  const all = tabsShown();
  const i = all.findIndex((b) => b.dataset.tab === currentTab());
  showTab(all[(i + step + all.length) % all.length].dataset.tab, focus);
}

for (const b of tabButtons) {
  b.addEventListener("click", () => {
    // A tab picked while searching: back to that tab's settings.
    if (searching()) clearSearch(false);
    showTab(b.dataset.tab);
  });
}
$("tabs").addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    stepTab(e.key === "ArrowRight" ? 1 : -1, true);
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault();
    showTab(tabsShown().at(e.key === "Home" ? 0 : -1).dataset.tab, true);
  }
});

// Over a search's results, each tab's name opens it.
for (const b of document.querySelectorAll("[data-to-tab]")) {
  b.title = "Open this tab";
  b.addEventListener("click", () => {
    clearSearch(false);
    showTab(b.dataset.toTab, true);
  });
}

// A sign on General when one of its status checks isn't ok.
function markGeneral() {
  const levels = [...document.querySelectorAll("#tab-general .check")].map((c) => c.className);
  const bad = levels.some((l) => l.includes("bad"));
  const warn = levels.some((l) => l.includes("warn"));
  const dot = $("tab-button-general").querySelector(".tab-dot");
  dot.hidden = !bad && !warn;
  dot.classList.toggle("bad", bad);
  $("tab-button-general").title = bad || warn ? "A status check needs a look" : "";
}

// ---------------------------------------------------------------- search

// Fuzzy: each word typed must match a setting. In its name the letters only need to come
// in order, from the start of a word ("alrt snd" finds "alert sound"; one or two letters
// must be a word's start); in its description, keywords and section a word must start with
// what's typed. A word of 4 letters or more may also be one slip off a word of its name,
// keywords or section (a letter missing, extra, wrong or swapped: "aletr", "soudn").

const norm = (t) => (t || "").toLowerCase().replace(/\s+/g, " ").trim();
const isWordStart = (t, i) => i === 0 || !/[a-z0-9]/.test(t[i - 1]);

// The letters of `q` in order in `t`, starting at a word start: their positions and a
// score (a run of letters and word starts count most), or null.
function inOrder(q, t) {
  let best = null;
  for (let start = 0; start < t.length; start++) {
    if (t[start] !== q[0] || !isWordStart(t, start)) continue;
    const pos = [start];
    let score = 3;
    let i = start + 1;
    for (const ch of q.slice(1)) {
      // Prefer the next letter right after, then at a word start, then anywhere.
      let k = t[i] === ch ? i : -1;
      if (k < 0) {
        for (let j = i; j < t.length; j++) {
          if (t[j] === ch && isWordStart(t, j)) {
            k = j;
            break;
          }
        }
      }
      if (k < 0) k = t.indexOf(ch, i);
      if (k < 0) break;
      score += k === pos[pos.length - 1] + 1 ? 3 : isWordStart(t, k) ? 2 : 0;
      score -= Math.min(3, (k - pos[pos.length - 1] - 1) * 0.15);
      pos.push(k);
      i = k + 1;
    }
    if (pos.length === q.length && (!best || score > best.score)) best = { pos, score };
  }
  return best;
}

// Damerau-Levenshtein distance (with swaps), stopping early past `max`.
function slips(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

// A word of `words` that `token` is one slip from (the word whole, or its start as long as
// the token), or false.
function nearWord(token, words) {
  if (token.length < 4) return false;
  const max = token.length >= 7 ? 2 : 1;
  return words.some((w) => w.length >= 3 && (slips(token, w, max) <= max || (w.length > token.length && slips(token, w.slice(0, token.length), max) <= max)));
}

// How well one word typed matches a setting: a score, and the name's letters it matched.
function matchToken(token, item) {
  const exact = item.name.indexOf(token);
  if (exact >= 0 && isWordStart(item.name, exact)) {
    return { score: 12 + token.length, pos: [...Array(token.length).keys()].map((k) => exact + k) };
  }
  const order = token.length > 2 && inOrder(token, item.name);
  if (order) return { score: order.score, pos: order.pos };
  if (item.moreWords.some((w) => w.startsWith(token))) return { score: 4, pos: [] };
  if (token.length >= 3 && item.more.includes(token)) return { score: 2, pos: [] };
  if (nearWord(token, item.nameWords)) return { score: 3, pos: [] };
  if (nearWord(token, item.tagWords)) return { score: 1, pos: [] };
  return null;
}

// A widget's own settings are found in its frame, not here: they don't show here, so they
// aren't looked in or counted.
const elsewhere = (e) => !(typeof FRAME !== "undefined" && FRAME) && !!e.closest(".st-framed");

// Every setting's row, with what's searched: its name, then its description, keywords,
// choices and where it is (section and tab). Read again each search, so the keybinds'
// rows (redrawn every refresh) and changed descriptions count.
function searchItems() {
  const items = [];
  for (const panel of panels) {
    for (const row of panel.querySelectorAll(".line, .opt, .check")) {
      const key = row.querySelector(".key");
      if (!key || elsewhere(row)) continue;
      if (!key.dataset.text) key.dataset.text = key.textContent;
      const box = row.closest(".box");
      const legend = box ? box.querySelector("legend").textContent : "";
      const extra = [...row.querySelectorAll("[title]")].map((b) => `${b.textContent} ${b.title}`).join(" ");
      const name = norm(key.dataset.text);
      const tags = norm(`${row.dataset.keywords || ""} ${legend} ${panel.dataset.tab}`);
      const line = [...row.querySelectorAll("small, .st-site")].map((e) => e.textContent).join(" ");
      const more = norm(`${row.title || ""} ${key.title || ""} ${line} ${extra} ${tags}`);
      items.push({
        row,
        key,
        panel,
        // The words it's asked for by, if there are any: without one of them it counts for half, and
        // another setting is the better match (Alert sound for "sound", not the companion's own).
        askedBy: ((row.closest("[data-asked-by]") || { dataset: {} }).dataset.askedBy || "").split(" ").filter(Boolean),
        name,
        nameWords: name.split(/[^a-z0-9]+/).filter(Boolean),
        more,
        moreWords: more.split(/[^a-z0-9]+/).filter(Boolean),
        tagWords: tags.split(/[^a-z0-9]+/).filter(Boolean),
      });
    }
  }
  return items;
}

// The name with the matched letters marked (built from text nodes: names are our own, but
// never set as HTML anyway).
function markKey(key, positions) {
  const text = key.dataset.text;
  if (!positions.length) {
    key.textContent = text;
    return;
  }
  // Positions are in the normalised name; it keeps the original's length unless it had runs
  // of spaces, which names don't.
  const at = new Set(positions);
  const parts = [];
  let run = "";
  let marked = false;
  for (let i = 0; i < text.length; i++) {
    const m = at.has(i);
    if (m !== marked && run) {
      parts.push(marked ? Object.assign(document.createElement("mark"), { textContent: run }) : document.createTextNode(run));
      run = "";
    }
    marked = m;
    run += text[i];
  }
  if (run) parts.push(marked ? Object.assign(document.createElement("mark"), { textContent: run }) : document.createTextNode(run));
  key.replaceChildren(...parts);
}

let bestRow = null;

function searching() {
  return norm($("search").value).length > 0;
}

function runSearch() {
  const tokens = norm($("search").value).split(" ").filter(Boolean);
  const box = $("panels");
  const on = tokens.length > 0;
  box.classList.toggle("searching", on);
  document.body.classList.toggle("searching", on);
  // What's found, of every tab, stands in one panel.
  $("scroll").classList.toggle("gk-panel", on);
  $("scroll").classList.toggle("gk-pad", on);
  $("search-clear").hidden = !on;
  if (bestRow) bestRow.classList.remove("found");
  bestRow = null;
  let shown = 0;
  let bestScore = -Infinity;
  for (const item of searchItems()) {
    let score = 0;
    let pos = [];
    for (const t of tokens) {
      const m = matchToken(t, item);
      if (!m) {
        score = null;
        break;
      }
      score += m.score;
      pos = pos.concat(m.pos);
    }
    // (A row that isn't there now isn't found.)
    const hit = !on || (score !== null && !item.row.hidden);
    item.row.toggleAttribute("data-miss", !hit);
    markKey(item.key, on && hit ? pos : []);
    if (on && hit) {
      shown++;
      if (item.askedBy.length && !tokens.some((t) => item.askedBy.some((w) => w.startsWith(t)))) score /= 2;
      if (score > bestScore) {
        bestScore = score;
        bestRow = item.row;
      }
    }
  }
  // Hints show under a setting that matched; sections and tabs with nothing left go. (The one that
  // says which colours are for colour blindness shows where that's what is looked for.)
  const blind = norm($("states-hint").dataset.keywords).split(" ");
  const forStates = tokens.every((t) => blind.some((w) => w.startsWith(t)));
  for (const hint of document.querySelectorAll(".tab-panel .hint")) {
    const prev = hint.previousElementSibling;
    const keep = !on || hint.id === "hotkeys-hint" || (hint.id === "states-hint" && forStates) || (prev && prev.matches(".line, .opt") && !prev.hasAttribute("data-miss"));
    hint.toggleAttribute("data-miss", !keep);
  }
  for (const b of document.querySelectorAll(".tab-panel .box")) {
    b.toggleAttribute("data-miss", on && (elsewhere(b) || !b.querySelector(".line:not([data-miss]), .opt:not([data-miss]), .check:not([data-miss])")));
  }
  for (const p of panels) p.toggleAttribute("data-miss", on && !p.querySelector(".box:not([data-miss])"));
  if (bestRow && on) bestRow.classList.add("found");
  $("no-results").hidden = !on || shown > 0;
  $("search-count").textContent = on ? (shown === 1 ? "1 setting" : `${shown} settings`) : "";
}

// Clears the search. With a setting focused in the results, its tab opens, so it stays in
// view.
function clearSearch(followFocus = true) {
  const focused = document.activeElement && document.activeElement.closest(".tab-panel");
  const sub = document.activeElement && document.activeElement.closest(".subpanel");
  $("search").value = "";
  runSearch();
  if (followFocus && focused) showTab(focused.dataset.tab);
  if (followFocus && sub) showSubtab(sub.dataset.subtab);
}

// The control to go to for a row: the row itself when it's a button, else its first one.
function controlOf(row) {
  return row.matches("button") ? row : row.querySelector("select, button, input");
}

$("search").addEventListener("input", () => {
  runSearch();
  $("scroll").scrollTop = 0;
});
$("search-clear").addEventListener("click", () => {
  clearSearch();
  $("search").focus();
});
$("search").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === "ArrowDown") && bestRow) {
    // To the best match (Enter doesn't switch anything: Space or Enter again does).
    e.preventDefault();
    const c = controlOf(bestRow);
    if (c) {
      c.focus({ preventScroll: true });
      GCKit.show($("scroll"), bestRow);
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (bindingAction) return;
  const typing = e.target.matches && e.target.matches("input, textarea");
  if ((e.ctrlKey && e.key.toLowerCase() === "f") || (e.key === "/" && !typing)) {
    e.preventDefault();
    $("search").focus();
    $("search").select();
  } else if (e.ctrlKey && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) {
    e.preventDefault();
    if (searching()) clearSearch(false);
    stepTab(e.key === "PageUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1, false);
  }
});

showTab(storedTab() || "appearance");
refresh();
setInterval(() => {
  if (!document.hidden) refresh();
}, 2000);
// The launcher's page left (or the launcher hidden): what waits for a key or a second click
// is let go, as when a window loses the focus.
// (The font menu is put away without the focus going to its button: it's another page's now.)
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return void refresh();
  donePicking();
  if (bindingAction) stopPicking();
  $("font-menu").hidden = true;
  $("font-button").setAttribute("aria-expanded", "false");
  if (resetArmed) disarmReset();
  if (resetAllArmed) disarmResetAll();
});

hideEmptyTabs();
if ([...document.querySelectorAll("#tabs [data-tab]")].some((b) => b.hidden && b.getAttribute("aria-selected") === "true")) showTab("appearance");

// ---------------------------------------------------------------- sharing a setup

// What goes in a setup file (remembered), and its export and import (setup.rs).
const SHARE_KEY = "settings-share-parts";
let shareParts = ["layout", "theme", "settings"];
try {
  const kept = JSON.parse(localStorage.getItem(SHARE_KEY));
  if (Array.isArray(kept)) shareParts = kept;
} catch {
  // As at first, then.
}
function drawShare() {
  for (const b of document.querySelectorAll("[data-share]")) b.setAttribute("aria-checked", String(shareParts.includes(b.dataset.share)));
}
for (const b of document.querySelectorAll("[data-share]")) {
  b.addEventListener("click", () => {
    const p = b.dataset.share;
    shareParts = shareParts.includes(p) ? shareParts.filter((x) => x !== p) : [...shareParts, p];
    try {
      localStorage.setItem(SHARE_KEY, JSON.stringify(shareParts));
    } catch {
      // Not remembered, then.
    }
    drawShare();
  });
}
drawShare();
$("setup-export").addEventListener("click", async () => {
  try {
    const path = await invoke("export_setup", { parts: shareParts });
    $("setup-note").textContent = `Saved to ${path}`;
  } catch (e) {
    $("setup-note").textContent = cap(String(e));
  }
});
$("setup-import").addEventListener("click", () => $("setup-file").click());
$("setup-file").addEventListener("change", async () => {
  const file = $("setup-file").files[0];
  $("setup-file").value = "";
  if (!file) return;
  try {
    const took = await invoke("import_setup", { json: await file.text(), parts: shareParts });
    $("setup-note").textContent = `Took in its ${took.join(", ")}`;
  } catch (e) {
    $("setup-note").textContent = cap(String(e));
  }
});
// A setup taken in (here or from the arrange menu): the page again, with it.
const startAgain = () => location.reload();
tauri.event.listen("setup-imported", () => setTimeout(() => whenShown(startAgain), 300));

// ---------------------------------------------------------------- death popup

// The death popup's look (deathpopup.rs); the widget takes each change on its next poll.
let deathLook = null;
const DP_SECONDS = { min: 3, max: 30, step: 1 };
const DP_HITS = { min: 3, max: 8, step: 1 };

function drawDeathLook() {
  const l = deathLook;
  if (!l) return;
  for (const b of document.querySelectorAll("[data-dp-who]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(b.dataset.dpWho === l.who));
  }
  $("dp-seconds-value").textContent = `${l.seconds} s`;
  $("dp-seconds-down").disabled = l.seconds <= DP_SECONDS.min;
  $("dp-seconds-up").disabled = l.seconds >= DP_SECONDS.max;
  $("dp-hits-value").textContent = String(l.hits);
  $("dp-hits-down").disabled = l.hits <= DP_HITS.min;
  $("dp-hits-up").disabled = l.hits >= DP_HITS.max;
  setToggle("dp-effects", l.effects);
  setToggle("dp-sound", l.sound);
  drawDeathSound();
  drawVolumes();
}

// The sound its cards play: the chime (a low one of its own), a built-in sound or one of
// your sound files.
function drawDeathSound() {
  const sel = $("dp-sound-choice");
  if (!deathLook) return;
  sel.closest(".line").classList.toggle("muted", !deathLook.sound);
  // (Not under an open list: it would close.)
  if (document.activeElement === sel) return;
  fillSounds(sel, deathLook.sound_choice || "chime", [["chime", "Chime"]], soundsView ? soundsView.built_in : [], soundsView ? soundsView.files.map((f) => f.name) : [], false);
}

async function setDeathLook(change) {
  if (!deathLook) return;
  try {
    deathLook = await invoke("set_death_popup_look", { look: { ...deathLook, ...change } });
  } catch {
    // Unchanged, then.
  }
  drawDeathLook();
}

for (const b of document.querySelectorAll("[data-dp-who]")) b.addEventListener("click", () => setDeathLook({ who: b.dataset.dpWho }));
$("dp-seconds-down").addEventListener("click", () => deathLook && setDeathLook({ seconds: deathLook.seconds - DP_SECONDS.step }));
$("dp-seconds-up").addEventListener("click", () => deathLook && setDeathLook({ seconds: deathLook.seconds + DP_SECONDS.step }));
$("dp-hits-down").addEventListener("click", () => deathLook && setDeathLook({ hits: deathLook.hits - DP_HITS.step }));
$("dp-hits-up").addEventListener("click", () => deathLook && setDeathLook({ hits: deathLook.hits + DP_HITS.step }));
$("dp-effects").addEventListener("click", () => deathLook && setDeathLook({ effects: !deathLook.effects }));
$("dp-sound").addEventListener("click", () => deathLook && setDeathLook({ sound: !deathLook.sound }));
$("dp-sound-choice").addEventListener("change", () => {
  const sel = $("dp-sound-choice");
  sel.blur();
  setDeathLook({ sound_choice: sel.value });
});
$("dp-hear").addEventListener("click", () => hearFor("death-popup", (deathLook && deathLook.sound_choice) || "chime", CHIMES.death));
tauri.event.listen("death-popup-look", (e) => {
  if (e.payload) deathLook = e.payload;
  drawDeathLook();
});
const loadDeathLook = () =>
  invoke("death_popup_look")
    .then((l) => {
      deathLook = l;
      drawDeathLook();
    })
    .catch(() => {});
loadDeathLook();

// ---------------------------------------------------------------- the shugo companion

// Where it lives, who it is and how it behaves (companion.rs). The launcher and the overlay take
// each change at once; so does this page what's changed by its own menu, there.
let mate = null;
const MATE_SWITCHES = { "mate-sound": ["sound", "sound"], "mate-quiet": ["quiet", "quiet"], "mate-play": ["play_touch", "playTouch"] };

function drawMate() {
  if (!mate) return;
  for (const b of document.querySelectorAll("[data-mate]")) {
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(mate[b.dataset.mate] === b.dataset.mateValue));
  }
  for (const [id, [key]] of Object.entries(MATE_SWITCHES)) setToggle(id, !!mate[key]);
  // In the launcher it can always be clicked.
  const elsewhere = mate.home !== "overlay";
  $("mate-play").disabled = elsewhere;
  $("mate-play").classList.toggle("off", elsewhere);
  // Silent, it never speaks; put to stay, it roams nowhere.
  for (const [what, off] of [["speaks", !mate.sound], ["roams", mate.quiet]]) {
    const row = document.querySelector(`[data-mate-row="${what}"]`);
    row.classList.toggle("off", off);
    for (const b of row.querySelectorAll("button")) b.disabled = off;
  }
  drawVolumes();
}

async function setMate(change) {
  try {
    mate = await invoke("set_companion", { change });
  } catch (e) {
    say(String(e), "error");
  }
  drawMate();
}

for (const b of document.querySelectorAll("[data-mate]")) b.addEventListener("click", () => setMate({ [b.dataset.mate]: b.dataset.mateValue }));
for (const [id, [key, change]] of Object.entries(MATE_SWITCHES)) $(id).addEventListener("click", () => mate && setMate({ [change]: !mate[key] }));

// (None of it in a widget's panel.)
if (!(typeof FRAME !== "undefined" && FRAME)) {
  follow("companion-setup", (m) => {
    mate = m;
    drawMate();
  });
  invoke("companion_setup")
    .then((m) => {
      mate = m;
      drawMate();
    })
    .catch(() => {});
}

// The world timers' block of your faction's Abyss artifacts.
$("faction-artifacts").addEventListener("click", async () => {
  await invoke("set_faction_artifacts", { on: !(state && state.faction_artifacts) });
  refresh();
});

// The checklist window's part for today (Duty Missions).
$("checklist-daily").addEventListener("click", async () => {
  await invoke("set_checklist_daily", { on: !(state && state.checklist_daily) });
  refresh();
});

// The Dimensional Invasion confirmed by the game (alerts, timer pins, world timers).
$("invasion-from-game").addEventListener("click", async () => {
  await invoke("set_invasion_from_game", { on: !(state && state.invasion_from_game) });
  refresh();
});
