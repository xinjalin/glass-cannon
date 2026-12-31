// The Widgets page (shell.html's #page-widgets): which of the overlay's widgets show, which
// fade outside combat and when, arranging them, and beside the list the settings of the one
// picked: the very page its ⚙ on the overlay opens (hud.js), in a frame.
//
// It asks as it's shown, and hears of changes made elsewhere from the app's own events;
// left or hidden it asks nothing, and the frame goes.

// The widgets in the arrange menu's groups and words (hud.js's MENU_GROUPS, SHORT_LABELS and
// settingsOf; ui-tests/widgetspage.test.mjs holds this to them). Each: its name to the app,
// its name here, what it is, and its settings' page, if it has one.
const WIDGET_LIST = [
  ["Meter and fight", [
    ["meter", "Meter", "Each player's damage, healing or damage taken", "settings.html?frame=meter"],
    ["target", "Target frame", "Your target: HP, time to kill, enrage, who it attacks", "settings.html?frame=target"],
    ["stagger", "Stagger bar", "How much of the boss's stagger gauge is left"],
    ["attack-direction", "Attack direction", "Where your last hit landed from", "attackdirectionsettings.html"],
    ["death-popup", "Death popup", "What killed you or a party member", "settings.html?frame=death-popup"],
  ]],
  ["Your character", [
    ["player", "Player bars", "Your HP and MP as two thin bars"],
    ["vitals", "Vitals arcs", "HP, stamina, MP and flight round your character", "settings.html?frame=vitals"],
    ["cast-bar", "Cast bar", "Your cast on a bar of its own", "settings.html?frame=cast-bar"],
    ["cooldowns", "Cooldowns", "Your skills' cooldowns", "settings.html?frame=cooldowns"],
    ["status-effects", "Status effects", "Stuns, slows and more on you, with their time left", "statuseffectssettings.html"],
  ]],
  ["Combat text", [
    ["combat-text", "Damage dealt", "Each hit you deal, scrolling past", "combattextsettings.html?area=dealt"],
    ["combat-text-taken", "Damage taken", "Each hit you take", "combattextsettings.html?area=taken"],
    ["combat-text-healed", "Healing received", "The healing you get", "combattextsettings.html?area=healed"],
    ["combat-text-heals", "Healing done", "The healing you give", "combattextsettings.html?area=heals"],
  ]],
  ["Action bars", [1, 2, 3, 4, 5, 6].map((n) => [n === 1 ? "action-bar" : `action-bar-${n}`, `Bar ${n}`, n === 1 ? "Skills and effects you pick; add bars in its settings" : "A bar you added", `barsettings.html?bar=${n}`])],
  ["Party", [
    ["party", "Frames", "Each member's HP and MP as a tile", "partysettings.html"],
    ["party-cooldowns", "Cooldowns", "Your party's long cooldowns and buffs", "partycooldownssettings.html"],
  ]],
  ["Bosses", [
    ["boss-warnings", "Warnings", "A boss's dangerous cast, large", "settings.html?frame=boss-warnings"],
    ["boss-timers", "Timers", "The boss's next casts, counting down", "settings.html?frame=boss-timers"],
  ]],
  ["World", [
    ["timers", "World timers", "When events and field bosses start", "settings.html?frame=timers"],
    ["timer-pins", "Timer pins", "The events you pin, counting down", "timerpinsettings.html"],
    ["cubes", "Hidden cubes", "An alert when a hidden cube is near", "settings.html?frame=cubes"],
    ["pets", "Pet tracker", "The pets you track and their souls"],
    ["farm", "Farming", "What you've gained, and how fast", "farmsettings.html"],
    ["market-pins", "Market pins", "The market items you pin, with their asks", "marketpinssettings.html"],
  ]],
  ["System", [
    ["character-notice", "Character notice", "What to do while the app doesn't know your character"],
  ]],
];
// The widgets with a panel, which can have a glass of their own (hud.js's hasGlass), and those
// of them that are never frosted (its DRAWN_HERE; ui-tests/glass.test.mjs holds both to it).
const GLASS_WIDGETS = ["meter", "target", "player", "cooldowns", "party", "party-cooldowns", "boss-warnings", "boss-timers", "timers", "cubes", "pets", "farm", "market-pins", "character-notice"];
const NEVER_FROSTED = ["boss-warnings", "boss-timers", "cubes"];

(() => {
  const $ = (id) => document.getElementById(id);
  const make = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  // A frame gone from is kept this long: a change made in it just before is saved within a
  // few tenths of a second (hud.js's PANEL_GONE_MS).
  const GONE_MS = 2000;
  // Bars 2 to 6 are listed once they've been added, as in the arrange menu.
  const ADDED = /^action-bar-\d$/;
  const byId = new Map(WIDGET_LIST.flatMap(([, list]) => list.map((w) => [w[0], w])));
  // A widget's whole name: with its group's, where its own leaves that out.
  const IN_GROUP = { "Combat text": "Combat text: ", "Action bars": "Action ", Party: "Party ", Bosses: "Boss " };
  const fullName = new Map(WIDGET_LIST.flatMap(([group, list]) => list.map(([id, name]) => [id, IN_GROUP[group] ? `${IN_GROUP[group]}${name.toLowerCase()}` : name])));

  let seen = false;
  let shown = new Set();
  let fading = new Set();
  let fade = null;
  // The overlay's appearance as saved: its overall glass and each widget's own.
  let looks = null;
  let picked = null;
  let frame = null;
  let going = 0;

  // ---- the list

  const rows = new Map();
  const heads = [];
  function pressed(b, on, cls = "aria-checked") {
    const v = String(on);
    if (b.getAttribute(cls) !== v) b.setAttribute(cls, v);
  }
  for (const [name, list] of WIDGET_LIST) {
    const head = make("h3", "wd-group k", name);
    const count = make("span", "wd-count n");
    head.append(count);
    const ul = make("ul", "wd-list");
    ul.setAttribute("aria-label", name);
    for (const [id, label, what] of list) {
      const li = make("li", "wd-row");
      const pick = make("button", "wd-pick");
      pick.type = "button";
      pick.append(make("span", "wd-name", label), make("span", "wd-what", what));
      pick.addEventListener("click", () => choose(id));
      const fades = make("button", "wd-fade");
      fades.type = "button";
      fades.setAttribute("aria-label", `${fullName.get(id)} fades outside combat`);
      fades.addEventListener("click", () => ask("toggle_widget_fade", { name: id }));
      const sw = make("button", "switch");
      sw.type = "button";
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-label", `${fullName.get(id)} on the overlay`);
      sw.append(make("span", "switch-knob"));
      sw.addEventListener("click", () => ask("toggle_widget", { name: id }));
      li.append(pick, fades, sw);
      ul.append(li);
      rows.set(id, { li, pick, fades, sw });
    }
    heads.push({ count, ids: list.map((w) => w[0]) });
    $("wd-list").append(head, ul);
  }
  // Up and down go from one widget to the next.
  $("wd-list").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const of = [...rows.values()].filter((r) => !r.li.hidden);
    const at = of.findIndex((r) => r.li.contains(document.activeElement));
    if (at < 0) return;
    e.preventDefault();
    const col = ["pick", "fades", "sw"].find((k) => of[at][k] === document.activeElement);
    const next = of[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) next[col].focus();
  });

  const listed = (id) => !ADDED.test(id) || shown.has(id) || picked === id;
  function draw() {
    if (!seen) return;
    for (const [id, r] of rows) {
      r.li.hidden = !listed(id);
      pressed(r.sw, shown.has(id));
      pressed(r.fades, fading.has(id), "aria-pressed");
      const word = fading.has(id) ? "Fades" : "Stays";
      if (r.fades.textContent !== word) r.fades.textContent = word;
      r.fades.title = fading.has(id) ? "Fades outside combat: click to keep it shown" : "Always shown: click to have it fade outside combat";
      r.li.classList.toggle("off", !shown.has(id));
      if (picked === id) r.pick.setAttribute("aria-current", "true");
      else r.pick.removeAttribute("aria-current");
    }
    for (const h of heads) {
      const here = h.ids.filter(listed);
      const on = here.filter((id) => shown.has(id)).length;
      h.count.textContent = on ? `${on} of ${here.length} on` : "None on";
    }
    mark($("wd-after"), fade && String(fade.after));
    mark($("wd-meter-after"), fade && String(fade.meter ?? "same"));
    // (With fading off altogether, "fades" by a widget does nothing.)
    $("wd-list").classList.toggle("no-fade", !!fade && !fade.after);
    drawPanel();
  }

  // The app tells the overlay, and so this page, what each of these came to.
  async function ask(cmd, args) {
    try {
      await tauri.core.invoke(cmd, args);
      say("");
    } catch (e) {
      say(String(e));
    }
  }
  function say(text) {
    $("wd-said").textContent = text;
    $("wd-said").hidden = !text;
  }

  // ---- the settings beside it

  function drawPanel() {
    const w = picked && byId.get(picked);
    $("wd-hint").hidden = !!w;
    $("wd-panel-head").hidden = !w;
    if (!w) return;
    $("wd-title").textContent = fullName.get(picked);
    $("wd-off").hidden = shown.has(picked);
    $("wd-none").hidden = !!w[3];
    $("wd-none-pets").hidden = picked !== "pets";
    drawGlass();
  }
  // (Its appearance not known yet: no row, rather than one with nothing chosen.)
  function drawGlass() {
    const has = !!looks && GLASS_WIDGETS.includes(picked);
    $("wd-glass").hidden = !has;
    if (!has) return;
    const own = (looks.glass && looks.glass[picked]) || "overall";
    const frosted = $("wd-glass-of").querySelector("[data-value=frosted]");
    frosted.hidden = frosted.disabled = NEVER_FROSTED.includes(picked);
    mark($("wd-glass-of"), own);
    // (Frosted overall, one that's never frosted has a stronger tint: hud.css.)
    const now = frosted.hidden && looks.backdrop === "frosted" ? "a stronger tint" : looks.backdrop;
    $("wd-glass-now").textContent = own === "overall" && now ? `Now ${now}` : "";
  }
  function letGo(f) {
    f.classList.add("gone");
    setTimeout(() => f.remove(), GONE_MS);
  }
  function open(id) {
    clearTimeout(going);
    const page = byId.get(id)[3];
    if (frame && frame.dataset.page === page) return;
    if (frame) letGo(frame);
    frame = null;
    if (!page) return;
    frame = make("iframe", "wd-frame loading");
    frame.dataset.page = page;
    frame.title = `${fullName.get(id)}: its settings`;
    $("wd-settings").append(frame);
    // (Its page joins the launcher by its frame: see inshell.js.)
    shellFrame(frame, () => seen && frame && frame.dataset.page === page);
    frame.src = page;
  }
  function choose(id) {
    picked = id;
    open(id);
    draw();
  }

  // What the frame's page says to its host (on the overlay, hud.js).
  window.addEventListener("message", (e) => {
    const m = e.data || {};
    if (!frame || e.source !== frame.contentWindow) return;
    if (m.type === "gc-open-settings" && byId.has(m.widget)) choose(m.widget);
    else if (m.type === "gc-close-settings") {
      letGo(frame);
      frame = null;
      picked = null;
      draw();
    }
    // (gc-panel-height: here the panel is as tall as the page.)
  });

  // ---- fades and arranging

  function choices(id, send) {
    roving($(id));
    for (const b of $(id).querySelectorAll("[role=radio]")) b.addEventListener("click", () => send(b.dataset.value));
  }
  choices("wd-after", async (v) => {
    await ask("set_hide_after", { seconds: Number(v) });
    load();
  });
  choices("wd-meter-after", async (v) => {
    await ask("set_meter_hide_after", { seconds: v === "same" ? null : Number(v) });
    load();
  });
  choices("wd-glass-of", (v) => ask("set_widget_glass", { name: picked, glass: v === "overall" ? null : v }));
  $("wd-arrange").addEventListener("click", arrangeWidgets);
  $("wd-to-map").addEventListener("click", () => tauri.core.invoke("open_pet_map").catch(() => {}));

  // ---- what there is

  async function load() {
    const { invoke } = tauri.core;
    const [on, fades, s] = await Promise.all([
      invoke("widgets_shown").catch(() => null),
      invoke("widgets_fading").catch(() => null),
      invoke("settings_status").catch(() => null),
    ]);
    if (on) shown = new Set(on);
    if (fades) fading = new Set(fades);
    if (s) fade = { after: s.hide_after_s, meter: s.meter_hide_after_s };
    if (s && s.appearance) looks = s.appearance;
    draw();
  }
  // (`listen` is shell.js's: as the launcher, not as any window.)
  listen("hud-widgets", (e) => {
    shown = new Set(e.payload);
    draw();
  });
  listen("hud-fading", (e) => {
    fading = new Set(e.payload);
    draw();
  });
  // (Its own changes too: the app tells every page.)
  listen("appearance", (e) => {
    looks = e.payload;
    draw();
  });
  // A setup taken in, or everything reset: read again, the settings beside it too (a change
  // made in them would save what they had before).
  listen("setup-imported", () => {
    if (frame) {
      letGo(frame);
      frame = null;
    }
    if (!seen) return;
    load();
    if (picked) open(picked);
  });

  shellPage("widgets", (on, left) => {
    seen = on;
    clearTimeout(going);
    if (on) {
      load();
      if (picked) open(picked);
      draw();
    } else if (left && frame) {
      // (Only when the page is left: a launcher minimised and brought back has it as it was.)
      const f = frame;
      going = setTimeout(() => {
        if (frame === f) frame = null;
        f.remove();
      }, GONE_MS);
    }
  });
})();
