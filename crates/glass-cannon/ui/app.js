// Glass Cannon's meter. Polls the engine (twice a second by default; settings → update
// rate) and redraws, or on "live" redraws whenever the app says new data has arrived.
// Player and mob names come from network traffic, so everything is set with
// textContent, never innerHTML.

// The meter is a widget in the overlay: a frame in the HUD's page, which lends it the app
// (frames don't get it themselves). The HUD places it; the meter tells it how tall it wants
// to be, whether it's faded, what the boss is casting (for the warnings and timers) and
// the hidden cubes in view.
const tauri = window.parent.__TAURI__;
const invoke = tauri.core.invoke;
const toHud = (message) => window.parent.postMessage(message, "*");
// The newer row styles' script (rowstyles.js: how rows move when places change, and each
// style's few lines of its own). None of it runs for blocks or bars, and without it the
// meter draws as it always has.
const rowStyles = typeof RowStyles === "object" ? RowStyles : null;

const DEFAULT_POLL_MS = 500;
// The "live" update rate: redraw when new data arrives (the app says so), and once a
// second anyway for the clock, ping and fights that end by going quiet.
const REALTIME = 100;
const HEARTBEAT_MS = 1000;
const SEGMENTS = 12; // blocks in each meter bar

// Whose damage counts; the button cycles through them in this order. "auto" follows your
// party: your party's fight while you're in one, yours on your own.
const SCOPES = ["auto", "mine", "party", "everyone"];
const SCOPE_LABELS = { mine: "mine", party: "party", everyone: "all" };
const SCOPE_TITLES = {
  mine: "Just you: your damage on the targets you hit",
  party: "Your party: targets any of you hit, and only your party's damage",
  everyone: "Everyone fighting nearby",
};

// What the rows show; the view button cycles through them in this order.
const VIEWS = ["damage", "healing", "taken", "party"];
const VIEW_LABELS = { damage: "dmg", healing: "heal", taken: "taken", party: "party" };
const VIEW_TITLES = {
  damage: "Damage dealt",
  healing: "Healing done (heals over time, self-heals, heals on allies and HP hits drain back)",
  taken: "Damage taken from mobs",
  party: "Your party: combat power and gear score",
};
// How long a "joined" or "left" notice stays.
const NOTICE_MS = 8000;
// The words for a row's amount in each view.
const VIEW_UNITS = { damage: "dmg", healing: "healed", taken: "taken" };

const $ = (id) => document.getElementById(id);
const expanded = new Set(); // player IDs whose skill list is open
let editing = false; // pause redraws while a name is being typed
let lastView = null;
// When it arrived (performance.now()), so countdowns run on between refreshes.
let lastViewAt = 0;

// What the panel shows: the live meter, the list of past fights, or one past fight.
let mode = "live";
let fightIndex = null;
let fightView = null;

const skillIcons = new Map(); // icon key -> data URL (null while loading / missing)
const classIcons = new Map(); // class code -> data URL (null while loading / missing)

// Icons load in the background; one that arrives redraws the panel (refreshes skip
// redrawing while the fight doesn't change, so it wouldn't show up otherwise).
let iconRedraw = false;
// How many icons have arrived: an open skill list is rebuilt when this changes, since a
// list drawn before its icons loaded would otherwise keep the blanks.
let iconsLoaded = 0;
function cached(map, key, command, args) {
  if (!map.has(key)) {
    map.set(key, null);
    invoke(command, args)
      .then((url) => {
        map.set(key, url);
        if (url) iconsLoaded += 1;
        if (url && !iconRedraw) {
          iconRedraw = true;
          requestAnimationFrame(() => {
            iconRedraw = false;
            if (!editing) redraw();
          });
        }
      })
      .catch(() => {});
  }
  return map.get(key);
}

// An amount in seven characters at most ("999.99T"). No one deals more than that, or less than
// nothing: such a number is a fault somewhere, and shows as one that isn't known.
const STEPS = [[999.995e9, 1e12, "T"], [999.995e6, 1e9, "B"], [999.95e3, 1e6, "M"]];
function fmt(n) {
  if (!(n >= 0 && n < 999.995e12)) return "–";
  for (const [from, one, sign] of STEPS) if (n >= from) return (n / one).toFixed(2) + sign;
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return Math.round(n).toLocaleString("en-US");
}

// In a row's own columns, six ("123.4M"): what the narrowest of them has room for. (The last
// figure is left off, not rounded: 999.99M would be 1000.0M.)
const fmtCell = (n) => fmt(n).replace(/(\d{3}\.\d)\d/, "$1");

// Per-second rates: small ones (a little healing) keep a decimal instead of showing 0.
function fmtRate(n) {
  return n > 0 && n < 10 ? n.toFixed(1) : fmtCell(n);
}

// A count in five characters at most, and a part of a whole ("57%") in four, likewise.
const fmtCount = (n) => (n >= 0 && n < 1e5 ? String(n) : fmt(n).replace(/\.\d+/, ""));
const fmtPart = (x, places = 0, unit = "%") => (x >= 0 && x < 9.995 ? (x * 100).toFixed(places) + unit : "–");

function clock(s) {
  const t = Math.floor(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function timeOfDay(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// Green for a normal connection, amber when it's getting laggy, red when it's bad.
function pingClass(ms) {
  return ms < 200 ? "good" : ms < 300 ? "high" : "bad";
}

// Meter blocks, row heights and the gaps between them are whole device pixels, so they're
// the same size at any font size or display scaling (fractional sizes rounded unevenly).
let meterKey = "";
function snapSizes() {
  const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const dpr = window.devicePixelRatio || 1;
  const key = `${fs}@${dpr}`;
  if (key === meterKey) return;
  meterKey = key;
  const px = (em, min) => Math.max(min, Math.round(em * fs * dpr)) / dpr;
  const seg = px(0.26, 2);
  const gap = px(0.14, 1);
  const style = document.documentElement.style;
  style.setProperty("--seg", `${seg}px`);
  style.setProperty("--seg-gap", `${gap}px`);
  style.setProperty("--seg-h", `${px(0.65, 4)}px`);
  style.setProperty("--meter-w", `${SEGMENTS * seg + (SEGMENTS - 1) * gap}px`);
  style.setProperty("--row-h", `${px(1.95, 16)}px`);
  style.setProperty("--row-gap", `${px(0.15, 1)}px`);
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function showError(err) {
  $("status").hidden = false;
  $("status").className = "error";
  $("status").textContent = String(err);
}

// ---------------------------------------------------------------- skills

// What the ledger row style shows: its look, and which figures a row has, in order (the
// settings' Columns). Without them (an older app's answer): as it was before there was a
// choice.
const ledgerOf = (a) => ({ look: (a && a.ledger_look) || "table", columns: (a && a.ledger_columns) || ["crit", "back", "max"] });

// An open row's columns, whatever the row style: the head, the figure, and its width in em
// (the gap before it with it) where the columns aren't the usual three. The rates count hits, ticks among them, as the
// ledger's do.
const SKILL_FIGURES = ["damage", "share", "hits"];
const ofHits = (key) => (s) => {
  // (A fight saved before outcomes were kept has hits, but not one outcome.)
  const { missed, ...o } = s.outcomes || {};
  return s.hits > 0 && Object.values(o).some(Boolean) ? fmtPart((o[key] || 0) / s.hits) : "–";
};
const SKILL_COLUMNS = {
  damage: ["damage", (s) => fmt(s.damage), 5.3],
  share: ["%", (s) => fmtPart(s.share, 1, ""), 3.9],
  hits: ["hits", (s) => fmtCount(s.hits), 3.4],
  crit: ["crit", ofHits("crits"), 3.4, true],
  back: ["back", ofHits("back"), 3.4, true],
  front: ["front", ofHits("front"), 3.6, true],
  perfect: ["perf", ofHits("perfect"), 3.4, true],
  double: ["dbl", ofHits("double"), 3.4, true],
  // (Six characters: a seventh would leave no gap to the column before.)
  avg: ["avg", (s) => (s.hits > 0 ? fmtCell(s.damage / s.hits) : "–"), 4.4],
  max: ["max", (s) => (s.max ? fmtCell(s.max) : "–"), 4.4],
  min: ["min", (s) => (s.min ? fmtCell(s.min) : "–"), 4.4],
};

// The columns to draw. Healing and damage taken carry no crits or positions, so there the
// rates are left out (all that was chosen were rates: the usual three).
function skillColumns() {
  const chosen = ((lastView && lastView.appearance && lastView.appearance.skill_columns) || SKILL_FIGURES).filter((id) => Object.hasOwn(SKILL_COLUMNS, id));
  if (rowView() === "damage") return chosen;
  const kept = chosen.filter((id) => !SKILL_COLUMNS[id][3]);
  return kept.length || !chosen.length ? kept : SKILL_FIGURES;
}

function skillList(p) {
  const columns = skillColumns();
  if (columns.join() !== SKILL_FIGURES.join()) return pickedSkillList(p, columns);
  const box = el("div", "skills");
  box.append(skillStats(p));
  const head = el("div", "skill head");
  const amount = { damage: "damage", healing: "healing", taken: "taken" }[rowView()];
  head.append(el("span", "", rowView() === "taken" ? "hit by" : "skill"), el("span", "", amount), el("span", "", "%"), el("span", "", "hits"));
  box.append(head);
  for (const s of p.skills) {
    const r = el("div", "skill");
    r.append(
      skillLabel(s),
      el("span", "", fmt(s.damage)),
      el("span", "", fmtPart(s.share, 1, "")),
      el("span", "", fmtCount(s.hits)),
    );
    box.append(r);
  }
  return box;
}

// The line over the skills: the row's amount, how many hits, the biggest.
function skillStats(p) {
  const stats = el("div", "stats");
  stats.append(
    el("span", "", `${fmt(p.damage)} ${VIEW_UNITS[rowView()]}`),
    el("span", "", `${p.hits} ${rowView() === "healing" ? "ticks" : "hits"}`),
    el("span", "", `max ${fmt(p.max_hit)}`),
  );
  return stats;
}

// The list with columns of the player's choosing: each skill's figures in a strip of its
// own, where those that don't fit the meter's width drop off the end (style.css: each has
// its width, and where it ends).
function pickedSkillList(p, columns) {
  const box = el("div", "skills picked");
  box.append(skillStats(p));
  // (The head's words are smaller than the figures, each in a box of its own in its cell: the
  // cell's width is in the figures' letters in every line.)
  const line = (label, className, say, head) => {
    const r = el("div", className);
    const strip = el("span", "skill-figures");
    let end = 0;
    for (const id of columns) {
      const cell = el("span", id === "damage" ? "amount" : "", head ? undefined : say(id));
      if (head) cell.append(el("small", "", say(id)));
      const width = SKILL_COLUMNS[id][2];
      end += width;
      cell.style.setProperty("--w", `${width}em`);
      cell.style.setProperty("--end", `${end.toFixed(1)}em`);
      strip.append(cell);
    }
    r.append(label, strip);
    box.append(r);
  };
  const amount = { damage: "damage", healing: "healing", taken: "taken" }[rowView()];
  line(el("span", "", rowView() === "taken" ? "hit by" : "skill"), "skill head", (id) => (id === "damage" ? amount : SKILL_COLUMNS[id][0]), true);
  for (const s of p.skills) line(skillLabel(s), "skill", (id) => SKILL_COLUMNS[id][1](s));
  return box;
}

// Icon + name (or the bare code when unnamed). Hover shows the code; double-click renames.
function skillLabel(s) {
  const label = el("span", "skill-label");
  const url = s.icon_key ? cached(skillIcons, s.icon_key, "skill_icon", { skill: s.icon_key }) : null;
  if (url) {
    const img = el("img", "skill-icon");
    img.src = url;
    img.alt = "";
    label.append(img);
  } else {
    // No icon in the game data: its first letter instead.
    label.append(el("span", "skill-icon blank", s.name ? s.name[0] : ""));
  }
  const name = el("span", "skill-name" + (s.name ? "" : " code"), s.name || String(s.skill));
  label.append(name);
  label.title = `skill ${s.skill} · max hit ${fmt(s.max)}\nDouble-click to ${s.name ? "rename" : "name"} it`;
  label.addEventListener("click", (e) => e.stopPropagation());
  label.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    startRename(name, String(s.skill), s.name || "", (value) =>
      invoke("rename_skill", { skill: s.skill, name: value }),
    );
  });
  return label;
}

function startRename(nameEl, placeholder, current, save) {
  editing = true;
  const input = el("input", "name-input");
  input.value = current;
  input.placeholder = placeholder;
  input.maxLength = 60;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    if (input.isConnected) input.replaceWith(nameEl);
    if (commit && input.value.trim() !== current) {
      try {
        await save(input.value);
      } catch (err) {
        showError(err);
      }
    }
    editing = false;
    if (mode === "fight") await openFight(fightIndex);
    refresh();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", (e) => e.stopPropagation());
}

// ---------------------------------------------------------------- players

function classBadge(p) {
  const url = p.class_code ? cached(classIcons, p.class_code, "class_icon", { code: p.class_code }) : null;
  if (url) {
    const img = el("img", "class-icon");
    img.src = url;
    img.alt = "";
    return img;
  }
  return el("span", "class-icon blank");
}

// Name styles (settings → damage meter → name styles): a look of their own for the names of
// you and your party, and a border round their class icons. Their rules are in namestyles.css
// and their list in namestyles.js. A row they don't apply to has nothing of them at all.
const STYLE_IDS = new Set(NAME_STYLES.map((s) => s.id));
const FRAME_IDS = new Set(NAME_FRAMES.map((f) => f.id));
const MOVING_IDS = new Set([...NAME_STYLES, ...NAME_FRAMES].filter((s) => s.kind === "animated").map((s) => s.id));
const PLAIN = { style: "", frame: "" };
const nameStyles = () => (lastView && lastView.appearance && lastView.appearance.name_styles) || null;

// A player's name style and icon border ("" for none): their class's own where it has one,
// else everyone's.
function nameLook(p, inParty) {
  const s = nameStyles();
  if (!s || !s.on || !(p.is_self ? s.you : inParty && s.party)) return PLAIN;
  const own = (s.by_class && s.by_class[p.class_code]) || PLAIN;
  const [style, frame] = [own.style || s.style, own.frame || s.frame];
  return { style: STYLE_IDS.has(style) ? style : "", frame: FRAME_IDS.has(frame) ? frame : "" };
}

// A class icon in its border. (One that isn't there yet has nothing to put a border round.)
function framed(badge, frame) {
  if (!frame || !badge.src) return badge;
  const box = el("span", "cf");
  box.dataset.frame = frame;
  box.append(badge);
  return box;
}

// Writes an attribute of a row's, or takes it off: the styles' rules go by its being there.
function setData(e, key, value) {
  if (value) e.dataset[key] = value;
  else delete e.dataset[key];
}

// Whether any style chosen is one that moves.
function namesMove() {
  const s = nameStyles();
  if (!s || !s.on || document.documentElement.classList.contains("row-still")) return false;
  return [s, ...Object.values(s.by_class || {})].some((x) => MOVING_IDS.has(x.style) || MOVING_IDS.has(x.frame));
}

// A style that moves goes by the page's clock, not by when its row was put there: rows that
// change places, or are made again (the party's are, at every redraw), go on where they were
// instead of starting over each time.
function keepMoving(list) {
  if (!namesMove()) return;
  for (const a of list.getAnimations({ subtree: true })) if (/^(ns|cf)-/.test(a.animationName) && a.startTime !== 0) a.startTime = 0;
}

// And none moves while nobody sees it: with the overlay hidden (its window still says it's
// visible to the page, so the window is asked), or its widgets out of sight for the map or a
// game menu (hud.css).
async function restUnseen() {
  const root = document.documentElement;
  let unseen = false;
  if (namesMove()) {
    const frame = window.frameElement;
    unseen = !!frame && getComputedStyle(frame).visibility === "hidden";
    if (!unseen) unseen = (await tauri.window.getCurrentWindow().isVisible().catch(() => true)) === false;
  }
  if (root.classList.contains("names-unseen") !== unseen) root.classList.toggle("names-unseen", unseen);
}

// The rows for the chosen view (older saved fights have no healing or taken rows).
function rowsOf(enc) {
  const view = rowView();
  return (view === "damage" ? enc.players : enc[view]) || [];
}

// Rows are kept between redraws (one per player) and only their changed parts updated,
// so a live fight redrawing ten times a second doesn't rebuild the list each time.
const rowCache = new Map(); // player ID -> the row's elements and what they show

function rowFor(id) {
  let r = rowCache.get(id);
  if (r) return r;
  const row = el("li", "row");
  const line = el("div", "line");
  const rank = el("span", "rank");
  const who = el("span", "who");
  const badge = el("span", "class-icon blank");
  const name = el("span", "name");
  const cp = el("span", "cp");
  cp.title = "Combat power";
  // The name and its combat power on one baseline, together centred beside the class icon.
  const label = el("span", "who-text");
  label.append(name, cp);
  who.append(badge, label);
  const meter = el("span", "meter");
  const segs = Array.from({ length: SEGMENTS }, () => el("span", "seg"));
  meter.append(...segs);
  const dps = el("span", "dps");
  const share = el("span", "share");
  line.append(rank, who, meter, dps, share);
  row.append(line);
  row.addEventListener("click", () => toggleRow(id));
  // Right-click: the full analysis of this fight, on this player (again: closes it).
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openAnalysis(id);
  });
  r = { row, line, rank, who, badge, name, cp, meter, segs, dps, share, skills: null, shown: {} };
  rowCache.set(id, r);
  return r;
}

// Sets r.shown[key] = value, calling `apply` only when it changed.
function update(r, key, value, apply) {
  if (r.shown[key] === value) return;
  r.shown[key] = value;
  apply(value);
}

// Who died in a fight, a player's entity for each death: beside the live one (it comes
// without the deaths themselves, which only the analysis shows), in a saved one its deaths'.
const fallenIn = (enc) => (mode === "live" && lastView && lastView.fallen) || (enc.deaths || []).map((d) => d.entity);

function drawRows(enc) {
  const list = $("rows");
  const rows = rowsOf(enc);
  // (A newer row style: where the rows are, before they're put in their new order.)
  const motion = rowStyles ? rowStyles.before(list, rowCache, rows, `${mode}/${fightIndex}/${rowView()}/${enc.start_us}`) : null;
  // Deaths per player, marked after their name.
  const died = new Map();
  for (const id of fallenIn(enc)) died.set(id, (died.get(id) || 0) + 1);
  const top = rows.length ? rows[0].dps || 1 : 1;
  const ids = new Set();
  let renewed = false; // a row put somewhere, or dressed otherwise
  rows.forEach((p, i) => {
    ids.add(p.id);
    const r = rowFor(p.id);
    update(r, "class", "row" + (p.is_self ? " self" : "") + (p.class_code ? ` c${p.class_code}` : ""), (v) => (r.row.className = v));
    update(r, "title", [p.class_name, `entity ${p.id}`].filter(Boolean).join(" · "), (v) => (r.row.title = v));
    update(r, "rank", String(i + 1), (v) => (r.rank.textContent = v));
    const look = nameLook(p, p.in_party);
    const badge = classBadge(p);
    update(r, "badge", `${badge.src || ""}|${look.frame}`, () => {
      const icon = framed(badge, look.frame);
      r.badge.replaceWith(icon);
      r.badge = icon;
      renewed = true;
    });
    update(r, "name", p.name, (v) => (r.name.textContent = v));
    // (A styled name is drawn from its words as an attribute too.)
    update(r, "name-n", look.style ? p.name : "", (v) => setData(r.name, "n", v));
    update(r, "name-style", look.style, (v) => {
      setData(r.name, "nameStyle", v);
      renewed = true;
    });
    const deaths = died.get(p.id) || 0;
    update(r, "deaths", look.style ? 0 : deaths, (n) => {
      if (n) r.name.dataset.deaths = n > 1 ? String(n) : "";
      else delete r.name.dataset.deaths;
    });
    // (A styled name draws with what the mark is drawn with: there it's beside the name.)
    update(r, "name-deaths", look.style ? deaths : 0, (n) => {
      if (r.mark) r.mark.remove();
      r.mark = n ? el("span", "name-deaths", `☠${n > 1 ? n : ""}`) : null;
      if (n > 1) r.mark.dataset.digits = String(n).length; // (its width: style.css)
      if (r.mark) r.name.parentElement.insertBefore(r.mark, r.cp);
    });
    update(r, "cp", p.combat_power ? fmtCell(p.combat_power) : "", (v) => (r.cp.textContent = v));
    const lit = Math.max(1, Math.round((p.dps / top) * SEGMENTS));
    update(r, "lit", lit, (v) => r.segs.forEach((seg, s) => seg.classList.toggle("on", s < v)));
    // How far the row fills, with rows as bars.
    update(r, "pct", `${Math.min(100, (p.dps / top) * 100).toFixed(1)}%`, (v) => r.row.style.setProperty("--pct", v));
    update(r, "dps", fmtRate(p.dps), (v) => (r.dps.textContent = v));
    update(r, "share", fmtPart(p.share), (v) => (r.share.textContent = v));
    // The skill list, when open: rebuilt only when something in it changed.
    const open = expanded.has(p.id);
    const skillsKey = open ? `${rowView()}|${skillColumns()}|${iconsLoaded}|${p.damage}|${p.hits}|${p.max_hit}|${JSON.stringify(p.skills)}` : "";
    update(r, "skills", skillsKey, () => {
      if (r.skills) r.skills.remove();
      r.skills = open ? skillList(p) : null;
      if (r.skills) r.row.append(r.skills);
    });
    if (list.children[i] !== r.row) {
      list.insertBefore(r.row, list.children[i] || null);
      renewed = true;
    }
  });
  if (renewed) keepMoving(list);
  for (const [id, r] of rowCache) {
    if (ids.has(id)) continue;
    r.row.remove();
    rowCache.delete(id);
  }
  // Rows another view left behind (the party's) aren't in the cache.
  const kept = new Set([...rowCache.values()].map((r) => r.row));
  for (const child of [...list.children]) if (!kept.has(child)) child.remove();
  // (A newer row style: its own few lines on the rows, and the rows' move to their places.)
  if (motion) {
    rowStyles.after(motion, {
      enc,
      rows,
      list,
      top,
      view: rowView(),
      live: mode === "live" && !!enc.active,
      clock: enc.duration_s || 0,
      interval: (lastView && lastView.refresh_ms) || DEFAULT_POLL_MS,
      self: rows.find((p) => p.is_self) || null,
      row: (id) => rowCache.get(id),
      update,
      fmt: fmtRate,
      SEGMENTS,
      ledger: ledgerOf(lastView && lastView.appearance),
    });
  }
}

// Opens or closes a player's skill list. The live meter only sends the skills of open
// rows, so opening one asks for them.
function toggleRow(id) {
  if (expanded.has(id)) {
    expanded.delete(id);
    redraw();
  } else {
    expanded.add(id);
    if (mode === "live") refreshSoon();
    else redraw();
  }
}

// ---------------------------------------------------------------- party

// The party as rows: slot, class, name, combat power as a bar against the strongest, and
// gear score. Members' stats arrive a moment after they join; until then they show "–".
// Party members' gear (those who've been in view), for the party rows' tooltips: asked
// for every few seconds while the party shows.
const GEAR_POLL_MS = 3000;
const SLOTS = { 1: "weapon", 2: "helm", 3: "pauldrons", 4: "chest", 5: "legs", 6: "gloves", 7: "boots", 8: "cloak", 9: "necklace", 10: "earring", 11: "earring", 17: "guard" };
let partyGear = {};
let partyGearAt = 0;
function gearText(name) {
  const g = partyGear[name];
  if (!g || !g.length) return "gear: not seen yet (they need to have been in view)";
  return g
    .map((p) => `${(SLOTS[p.slot] || `slot ${p.slot}`).padEnd(10)}${p.enhance ? `+${p.enhance} ` : ""}${p.name || `item ${p.item}`}${p.level ? ` (iLv ${p.level})` : ""}`)
    .join("\n");
}
function loadPartyGear() {
  if (performance.now() - partyGearAt < GEAR_POLL_MS) return;
  partyGearAt = performance.now();
  invoke("party_gear")
    .then((g) => {
      const changed = JSON.stringify(g) !== JSON.stringify(partyGear);
      partyGear = g;
      if (changed) redraw();
    })
    .catch(() => {});
}

// The party view's order (settings → meter → party order, or a click on the cp or gs
// column): the roster's, or by combat power or gear score, highest or lowest first. Those
// not known yet go last.
const PARTY_SORT_NEXT = { cp: { cp_desc: "cp_asc", cp_asc: "roster" }, gs: { gs_desc: "gs_asc", gs_asc: "roster" } };
function sortedParty(party) {
  const sort = (lastView && lastView.party_sort) || "roster";
  if (sort === "roster") return party;
  const field = sort.startsWith("cp") ? "combat_power" : "gear_score";
  const sign = sort.endsWith("asc") ? 1 : -1;
  return [...party].sort((a, b) => {
    const x = a[field] || 0, y = b[field] || 0;
    if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
    return sign * (x - y);
  });
}

// A click on the cp or gs column: highest first, then lowest first, then the roster's.
function cyclePartySort(col) {
  const now = (lastView && lastView.party_sort) || "roster";
  const next = PARTY_SORT_NEXT[col][now] || `${col}_desc`;
  if (lastView) lastView.party_sort = next;
  invoke("set_party_sort", { sort: next }).catch(() => {});
  redraw();
}

// A party-finder group's slots per party: a Sanctuary's room of ten is two parties of
// five (slots 1-5 and 6-10), as the game's room list shows them.
const PARTY_SLOTS = 5;

// The group split into its parties, when it has more than one (a raid's room); else one
// list, unlabelled.
function partiesOf(party) {
  if (!party.some((m) => m.slot > PARTY_SLOTS)) return [{ n: 0, members: party }];
  const by = new Map();
  for (const m of party) {
    const n = m.slot ? Math.ceil(m.slot / PARTY_SLOTS) : 1;
    if (!by.has(n)) by.set(n, []);
    by.get(n).push(m);
  }
  return [...by.entries()].sort(([a], [b]) => a - b).map(([n, members]) => ({ n, members }));
}

function drawParty(party) {
  loadPartyGear();
  const list = $("rows");
  list.replaceChildren();
  rowCache.clear();
  const top = Math.max(1, ...party.map((m) => m.combat_power || 0));
  const sort = (lastView && lastView.party_sort) || "roster";
  for (const { n, members } of partiesOf(party)) {
    if (n) {
      // Its line: the party, how full, its average combat power, who's ready.
      const cps = members.map((m) => m.combat_power).filter(Boolean);
      const head = el("li", "party-head");
      head.append(el("span", "party-head-name", `party ${n}`), el("span", "party-head-count", `${members.length}/${PARTY_SLOTS}`));
      if (cps.length) head.append(el("span", "party-head-cp", `avg cp ${fmt(cps.reduce((s, v) => s + v, 0) / cps.length)}`));
      const ready = readyCount(members);
      if (ready) head.append(el("span", "party-head-ready", `ready ${ready}`));
      list.append(head);
    }
    drawPartyRows(list, members, top, sort);
  }
  keepMoving(list);
}

function drawPartyRows(list, members, top, sort) {
  sortedParty(members).forEach((m, i) => {
    const row = el("li", "row party-row" + (m.is_self ? " self" : "") + (m.class_code ? ` c${m.class_code}` : ""));
    row.title = [m.legion, m.level ? `level ${m.level}` : null, `server ${m.server}`].filter(Boolean).join(" · ") + "\n\n" + gearText(m.name);
    const line = el("div", "line");
    const meter = el("span", "meter");
    const lit = m.combat_power ? Math.max(1, Math.round((m.combat_power / top) * SEGMENTS)) : 0;
    for (let s = 0; s < SEGMENTS; s++) meter.append(el("span", s < lit ? "seg on" : "seg"));
    row.style.setProperty("--pct", `${m.combat_power ? ((m.combat_power / top) * 100).toFixed(1) : 0}%`);
    const who = el("span", "who");
    const look = nameLook(m, true);
    const name = el("span", "name", m.name);
    if (look.style) {
      name.dataset.n = m.name;
      name.dataset.nameStyle = look.style;
    }
    who.append(framed(classBadge(m), look.frame), name);
    if (m.leader) {
      const lead = sign("star", "leader-mark");
      lead.title = "Leader";
      who.append(lead);
    }
    // In a party-finder group before the start: who has readied up.
    if (m.ready != null) {
      const mark = sign(m.ready ? "check" : "wait", "ready-mark" + (m.ready ? " ready" : ""));
      mark.title = m.ready ? "Ready" : "Not ready yet";
      who.append(mark);
    }
    const arrow = (col) => (sort === `${col}_desc` ? "▾" : sort === `${col}_asc` ? "▴" : "");
    const cp = statCell("dps", `cp${arrow("cp")}`, m.combat_power ? fmtCell(m.combat_power) : "–", "Combat power · click to sort by it (highest, lowest, then the roster's order)");
    const gs = statCell("share", `gs${arrow("gs")}`, m.gear_score ? (m.gear_score < 1e5 ? m.gear_score.toLocaleString("en-US") : fmtCell(m.gear_score)) : "–", "Gear score · click to sort by it (highest, lowest, then the roster's order)");
    for (const [cell, col] of [[cp, "cp"], [gs, "gs"]]) {
      cell.classList.add("sortable");
      cell.addEventListener("click", (e) => {
        e.stopPropagation();
        cyclePartySort(col);
      });
    }
    line.append(el("span", "rank", String(i + 1)), who, meter, cp, gs);
    // Their gear, stats and skills in the inspect window, looked up in the official
    // character index (on this click, or a moment ahead of it: eager.js; settings →
    // general turns lookups off).
    if (lastView && lastView.inspect_lookups && m.server) {
      const eye = el("button", "inspect-eye");
      eye.type = "button";
      eye.title = `Inspect ${m.name}: gear, stats, titles and skills, from the official character index. Ctrl+click: in a new window`;
      eye.setAttribute("aria-label", `Inspect ${m.name}`);
      eye.append(eyeIcon());
      // (What the roster says of them goes along: the inspect window shows it at once.)
      const hint = { level: m.level || null, gear_score: m.gear_score || null, combat_power: m.combat_power || null, legion: m.legion || null };
      // (eager.js: looked up as the pointer rests on the eye, ahead of the click; and Ctrl+click.)
      eye.dataset.look = m.name;
      eye.dataset.lookServer = String(m.server);
      eye.dataset.lookHint = JSON.stringify(hint);
      eye.addEventListener("click", (e) => {
        e.stopPropagation();
        invoke("open_inspect", { name: m.name, server: m.server, hint }).catch(() => {});
      });
      line.classList.add("with-eye");
      line.append(eye);
    }
    row.append(line);
    list.append(row);
  });
}

// An eye, drawn (no icon file): the inspect button on a party row.
function eyeIcon() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const lid = document.createElementNS(NS, "path");
  lid.setAttribute("d", "M1.5 8c1.6-2.8 3.8-4.2 6.5-4.2s4.9 1.4 6.5 4.2c-1.6 2.8-3.8 4.2-6.5 4.2S3.1 10.8 1.5 8z");
  const pupil = document.createElementNS(NS, "circle");
  pupil.setAttribute("cx", "8");
  pupil.setAttribute("cy", "8");
  pupil.setAttribute("r", "1.9");
  svg.append(lid, pupil);
  return svg;
}

// A number with a small label in front ("cp 88.3K"), so it reads without the tooltip.
function statCell(className, label, value, title) {
  const cell = el("span", className);
  cell.append(el("span", "stat-tag", label), value);
  cell.title = title;
  return cell;
}

// Who's ready of those who need to be ("2/4"), or "" when nobody has a ready mark.
function readyCount(party) {
  const marked = party.filter((m) => m.ready != null);
  return marked.length ? `${marked.filter((m) => m.ready).length}/${marked.length}` : "";
}

// Joins, leaves and ready-ups since the last roster, as notices; the first roster after
// starting isn't news. Returns whether anything changed.
let lastParty = null;
let lastReady = "";
function noticePartyChanges(party) {
  const names = party.map((m) => m.name);
  const before = lastParty;
  lastParty = names;
  const ready = readyCount(party);
  const readyChanged = ready !== lastReady;
  lastReady = ready;
  if (!before) return false;
  if (readyChanged && ready) {
    const [n, of] = ready.split("/");
    if (n === of) notice("everyone's ready");
  }
  if (names.length === 0 && before.length > 0) {
    notice("you left the party");
    return true;
  }
  // You joining a party (or an expedition): one notice, not one per member.
  if (before.length === 0 && names.length > 0) {
    notice(`joined a party of ${names.length}`);
    return true;
  }
  const me = lastView && lastView.meter.self_name;
  const joined = party.filter((m) => !before.includes(m.name) && !m.is_self && m.name !== me);
  const left = before.filter((n) => !names.includes(n));
  for (const m of joined) {
    const stats = [m.combat_power ? `cp ${fmt(m.combat_power)}` : "", m.gear_score ? `gs ${m.gear_score.toLocaleString("en-US")}` : ""].filter(Boolean).join(" · ");
    notice(`+ ${m.name} joined${stats ? ` · ${stats}` : ""}`);
  }
  for (const n of left) notice(`− ${n} left`);
  return joined.length > 0 || left.length > 0 || (before.length === 0 && names.length > 0) || (readyChanged && !!ready);
}

// Notices show on one line, the newest first; several at once take turns, a few seconds
// each, until each one's time is up. The line sits under the last row, so it never moves
// or covers a row.
const NOTICE_TURN_MS = 3000;
let notices = [];
let noticeTurn = 0;

function notice(text, ms = NOTICE_MS, kind = "") {
  notices.push({ text, kind, until: Date.now() + ms });
  noticeTurn = notices.length - 1;
  drawNotice();
}

// A notice kept up to date while what it's about lasts (renewed for `ms` each time): it
// takes the line when it first shows.
function keyedNotice(key, text, ms, kind = "") {
  const n = notices.find((x) => x.key === key);
  if (n) {
    Object.assign(n, { text, kind, until: Date.now() + ms });
  } else {
    notices.push({ key, text, kind, until: Date.now() + ms });
    noticeTurn = notices.length - 1;
  }
  drawNotice();
}

// ---------------------------------------------------------------- to the overlay

// As a widget: the boss's cast and what's ahead go up to the overlay, which draws the boss
// warnings and timers (and the theme, so its own text matches), with the bosses' mechanics
// going on (a debuff on you, a pool you're in: not only while a boss is the target).
function sendBoss(view) {
  const enc = view.meter.encounter;
  const fighting = enc && enc.active && enc.target_boss;
  // The cast to warn of: the meter's own line may have another (a harmless one that comes sooner).
  const cast = (view.boss_ahead && view.boss_ahead.cast) || null;
  const boss = fighting
    ? {
        cast,
        castKey: cast ? cast.started_us : 0,
        // For casts with no name: whose they are.
        name: enc.target || "",
        ahead: view.boss_ahead,
        // When it turned to attack you, while it's on you (settings → boss on you).
        onYou: enc.boss_on_you_us || 0,
        // When a stagger last cut a cast of its (by the capture's clock).
        cut: enc.boss_cut_us || 0,
        sound: view.alert_sound,
      }
    : null;
  // (With the look picked for the timers: theirs is the overlay's own default without one.)
  toHud({ type: "gc-boss", boss: boss && { ...boss, appearance: view.appearance }, look: view.boss_timers ? view.boss_timers.look : undefined, mechanics: view.boss_mechanics || [], sound: view.alert_sound, sounds: view.sounds });
}

// ---------------------------------------------------------------- pet souls

// A pet's soul from a kill: how many it has toward its next level (summoning is level 1).
const SOUL_NOTICE_MS = 8000;

function noticeSouls(souls) {
  for (const g of souls || []) {
    const name = g.name || `pet ${g.pet}`;
    let progress;
    if (!g.known) {
      // The meter started after the game sent your pets (and has none saved): they come
      // with your next dungeon or login, and are kept from then on.
      keyedNotice(`soul:${g.pet}`, `◆ ${name} soul +${g.gained} · progress after your next dungeon or login`, SOUL_NOTICE_MS, "soul");
      continue;
    }
    if (g.next_level_souls == null) {
      progress = "top level";
    } else {
      // The game spends the souls at once when there are enough: the pet goes up.
      const goal = g.level === 0 ? "to summon" : `to level ${g.level + 1}`;
      const done = g.level === 0 ? "summoned!" : `level ${g.level + 1}!`;
      progress = g.souls >= g.next_level_souls ? done : `${g.souls}/${g.next_level_souls} ${goal}`;
    }
    keyedNotice(`soul:${g.pet}`, `◆ ${name} soul +${g.gained} · ${progress}`, SOUL_NOTICE_MS, "soul");
  }
}

const NOTICE_SIGNS = { "🔔": "bell", "◆": "star" };
function drawNotice() {
  const now = Date.now();
  notices = notices.filter((n) => n.until > now);
  const line = $("notice");
  line.hidden = notices.length === 0;
  if (line.hidden) return;
  const n = notices[noticeTurn % notices.length];
  // (The sign a notice begins with is drawn; its text, and the title, keep the letter.)
  const said = NOTICE_SIGNS[[...n.text][0]];
  line.replaceChildren(...(said ? [sign(said)] : []), el("span", "", said ? [...n.text].slice(1).join("").trim() : n.text));
  line.className = n.kind;
  line.title = notices.map((x) => x.text).join("\n");
  placeNotice();
}

function placeNotice() {
  const panel = $("panel").getBoundingClientRect();
  const box = $("box").getBoundingClientRect();
  $("notice").style.top = `${box.bottom - panel.top + 2}px`;
}
// It follows the rows' bottom edge the moment it moves (the meter fitted to a new height),
// not at the notices' next turn: it floated over the rows meanwhile.
new ResizeObserver(() => {
  if (!$("notice").hidden) placeNotice();
}).observe($("box"));

setInterval(() => {
  if (!notices.length) return;
  noticeTurn++;
  drawNotice();
}, NOTICE_TURN_MS);

// ---------------------------------------------------------------- alerts

// Events and field bosses you've rung the bell for (in the timers window): a notice when
// they're `alert_lead_min` away, and another as they start. Each once per start.
const ALERT_MS = 60_000;
const alerted = new Set();
// When the game last opened an invasion's entry (its time round), and how near a
// schedule start is the same one.
let invasionOpened = 0;
const INVASION_NEAR_MS = 10 * 60_000;
let fieldBosses = [];
let bossesAt = 0;

async function checkAlerts() {
  const v = lastView;
  if (!v || !v.alerts || !v.alerts.length) return;
  const now = Date.now();
  if (now - bossesAt > 60_000 && v.alerts.some((a) => a.startsWith("boss:"))) {
    bossesAt = now;
    fieldBosses = await invoke("field_bosses").catch(() => []);
  }
  const lead = v.alert_lead_min * 60_000;
  // Every start from a few seconds ago on: one just begun counts as starting, and one that
  // comes while the one before is still on (Korea's sieges, by server group) has its own.
  const soon = startsBetween(v.timer_region, now - 10_000, now + lead);
  for (const b of fieldBosses) {
    if (b.time_ms >= now - 10_000 && b.time_ms - now <= lead) soon.push({ id: `boss:${b.id}`, name: b.name || `Field boss ${b.id}`, start: b.time_ms });
  }
  // The game opened an invasion's entry (settings → invasions from the game): which one,
  // where that's known, and until when you can enter. Once a time round, whenever it's
  // heard (a login in the middle of it too). First, so the schedule's start below knows.
  for (const e of v.alerts.includes(INVASION_ID) ? v.world_events || [] : []) {
    if (e.kind !== "invasion" || e.state !== 1 || e.to_ms <= now) continue;
    const key = `${INVASION_ID}@game:${e.id}:${e.cycle_ms}`;
    if (alerted.has(key)) continue;
    alerted.add(key);
    invasionOpened = e.cycle_ms;
    notice(`🔔 ${invasionName(e)} · entry open until ${timeOfDay(e.to_ms)}`, ALERT_MS, "alert");
    if (v.alert_sound) toHud({ type: "gc-timer-alert", starting: true });
  }
  for (const x of soon) {
    if (!v.alerts.includes(x.id)) continue;
    const left = x.start - now;
    const key = `${x.id}@${x.start}/${left <= 0 ? "now" : "soon"}`;
    if (alerted.has(key) || left < -10_000) continue;
    // The Dimensional Invasion's start, while the meter hears the game: the game's word
    // says it (above), or nothing does. Not once the game has opened one near this time.
    const invasion = x.id === INVASION_ID;
    if (invasion && left <= 0 && (v.invasion_watch || Math.abs(x.start - invasionOpened) < INVASION_NEAR_MS)) continue;
    alerted.add(key);
    // The schedule's word on an invasion is what's expected: the game doesn't say ahead.
    if (left <= 0) notice(invasion ? `🔔 ${x.name} expected now (schedule)` : `🔔 ${x.name} is starting`, ALERT_MS, "alert");
    else if (invasion) notice(`🔔 ${x.name} expected in ${Math.ceil(left / 60_000)} min (${timeOfDay(x.start)}, schedule)`, ALERT_MS, "alert");
    else notice(`🔔 ${x.name} in ${Math.ceil(left / 60_000)} min (${timeOfDay(x.start)})`, ALERT_MS, "alert");
    // And a chime (settings → alert sound): the HUD plays it.
    if (v.alert_sound) toHud({ type: "gc-timer-alert", starting: left <= 0 });
  }
}
setInterval(checkAlerts, 5000);

// ---------------------------------------------------------------- fading outside combat

// With "fade outside combat" set, the overlay's fight widgets fade away that long after the
// last fight and come back with the next one (the meter under the mouse too): the HUD
// fades them, as the meter says.
let lastCombatAt = Date.now();
let fadedSent = null;
// The meter's own fade (settings → meter fades), or, with none, the others'.
function fadeOutsideCombat(view) {
  const enc = view.meter.encounter;
  // Over a party-finder lobby the meter is there to be read: not faded.
  if (view.meter.in_combat || (enc && enc.active) || mode !== "live" || view.lobby_menu) lastCombatAt = Date.now();
  const idle = Date.now() - lastCombatAt;
  const after = (view.hide_after_s || 0) * 1000;
  const meterAfter = view.meter_hide_after_s == null ? after : view.meter_hide_after_s * 1000;
  const faded = after > 0 && idle > after;
  const meter = meterAfter > 0 && idle > meterAfter;
  // A fade of its own: the meter fades whether or not it's in the arrange menu's fade
  // column.
  const own = view.meter_hide_after_s != null;
  const key = `${faded}/${meter}/${own}`;
  if (key === fadedSent) return;
  fadedSent = key;
  toHud({ type: "gc-fade", faded, meter, own });
}

function drawTotals(enc) {
  $("totals").hidden = false;
  const target = $("target");
  target.replaceChildren();
  if (enc.target_boss) target.append(el("span", "boss", "BOSS"));
  const more = enc.target_count > 1 ? ` +${enc.target_count - 1}` : "";
  const name = el("span", "target-name", (enc.target || "") + more);
  target.append(name);
  const end = !enc.active && endTag(enc.end, fallenIn(enc).length);
  if (end) target.append(end);
  target.title = enc.target_type ? `mob type ${enc.target_type} · double-click to name it` : "";
  // An unnamed target ("Unknown") has no name to start the rename from.
  const current = enc.target && enc.target !== "Unknown" ? enc.target : "";
  target.ondblclick = enc.target_type
    ? () =>
        startRename(name, `mob ${enc.target_type}`, current, (value) =>
          invoke("rename_npc", { typeId: enc.target_type, name: value }),
        )
    : null;
  const view = rowView();
  const total = view === "damage" ? enc.total_damage : (view === "healing" ? enc.total_healing : enc.total_taken) || 0;
  // The fight's total under the mouse (the line has no room for it beside the switches).
  const sum = `total ${fmtRate(total / Math.max(1, enc.duration_s))}/s · ${fmt(total)}${view === "damage" ? "" : ` ${VIEW_UNITS[view]}`}`;
  target.title = [target.title, sum].filter(Boolean).join("\n");
  drawBossBar(enc);
  drawDummy();
  drawPvp();
}

// World PvP: while a PvP session is going on (players outside your party, as in the
// Abyss), its kills and deaths and the damage dealt and taken; the opponents on hover.
function drawPvp() {
  const p = mode === "live" && lastView ? lastView.pvp : null;
  $("pvp-bar").hidden = !p;
  if (!p) return;
  $("pvp-kd").textContent = `PvP ${p.kills} / ${p.deaths}`;
  $("pvp-dmg").textContent = `dealt ${fmt(p.dealt)} · taken ${fmt(p.taken)}`;
  $("pvp-bar").title = [
    "World PvP: kills / deaths, and damage with players outside your party (history → PvP)",
    ...p.opponents.slice(0, 6).map((o) => `${o.name}: dealt ${fmt(o.dealt)} · taken ${fmt(o.taken)}${o.deaths ? ` · ☠${o.deaths}` : ""}`),
    p.last_killer ? `last killed by ${p.last_killer}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// Dummy mode (on a training dummy): the run's time against its length, and your pace
// against your best clean run of that length (or how it went, once it's over).
const pctText = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
function drawDummy() {
  const d = mode === "live" && lastView ? lastView.dummy : null;
  const bar = $("dummy-bar");
  bar.hidden = !d;
  if (!d) return;
  bar.className = d.cancelled ? "cancelled" : d.done ? "done" : "";
  $("dm-fill").style.width = `${Math.min(1, d.elapsed_s / d.run_s) * 100}%`;
  $("dm-time").textContent = d.cancelled ? "stopped" : d.done ? `done ${clock(d.run_s)}` : `${clock(d.elapsed_s)} / ${clock(d.run_s)}`;
  const pace = $("dm-pace");
  const label = d.label ? ` · ${d.label}` : "";
  if (d.vs_best != null) {
    pace.textContent = `${pctText(d.vs_best)} vs best${label}`;
    pace.className = d.vs_best >= 0 ? "ahead" : "behind";
  } else {
    pace.textContent = `dummy run${label}`;
    pace.className = "";
  }
  pace.title = [
    `Dummy mode: your damage over a ${d.run_s} s run from your first hit (history → Dummy to change it)`,
    `${fmt(d.dps)} DPS so far`,
    d.best_dps != null ? `best clean run: ${fmt(d.best_dps)} DPS` : "no clean run of this length yet",
    d.vs_last != null ? `${pctText(d.vs_last)} against your last run` : "",
    d.cancelled ? "Stopped before the time was up: not saved" : d.done ? "Saved to the history's Dummy tab when the fight ends" : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// The target line, in a live fight while the target frame widget is off (settings → on
// the meter → target): its HP, time to kill, stagger and enrage, and its name when it isn't
// the fight's (one you picked); your best against a boss.
//
// It keeps its place, and the cast line under it, for the whole fight (empty while there's
// nothing to say): the meter isn't fitted to a new height each time a cast starts or ends.
function drawBossBar(enc) {
  const bar = $("boss-bar");
  const show = !!(mode === "live" && enc.active && lastView && lastView.target_line);
  bar.hidden = !show;
  const known = lastView && lastView.target;
  const t = known && known.max_hp ? known : null;
  drawBossCast(show ? enc : null, t);
  if (!show) return;
  const name = $("boss-name");
  name.hidden = !t || t.name === enc.target;
  name.textContent = t ? t.name : "";
  name.title = t && t.selected ? "Your target" : "";
  const pct = t ? Math.max(0, Math.min(1, (t.hp ?? t.max_hp) / t.max_hp)) : 0;
  $("boss-hp-fill").style.width = `${pct * 100}%`;
  $("boss-hp-text").textContent = t ? `${(pct * 100).toFixed(1)}%` : "–";
  $("boss-hp-text").title = t ? `${fmt(t.hp ?? 0)} / ${fmt(t.max_hp)} HP` : "Its HP isn't known yet";
  const ttk = $("boss-ttk");
  ttk.textContent = t && t.time_to_kill_s != null ? `~${clock(t.time_to_kill_s)}` : "";
  ttk.title = "How long until it dies, at the damage it took in the last 10 seconds";
  const s = t && t.stagger;
  const stagger = $("boss-stagger");
  stagger.hidden = !s || !s.size;
  if (s && s.size) {
    const broken = s.state === 3;
    stagger.textContent = broken ? "staggered!" : `stagger ${Math.round((s.left / s.size) * 100)}%` + (s.locked ? " (locked)" : "");
    stagger.classList.toggle("broken", broken);
    stagger.title = `Stagger gauge: ${fmt(s.left)} / ${fmt(s.size)}`;
  }
  drawEnrage($("enrage"), known ? enrageLine(known.enrage, known.time_to_kill_s) : null);
  // Your best against this boss: green while you're doing better.
  const b = enc.target_boss ? lastView.best : null;
  const best = $("best");
  best.hidden = !b;
  if (b) {
    const me = enc.players.find((p) => p.is_self);
    best.textContent = `best ${fmt(b.dps)} · ${clock(b.kill_s)}`;
    best.className = me && me.dps > b.dps ? "beating" : "";
    best.title = `Your best DPS against it, and its fastest kill (${b.kills} ${b.kills === 1 ? "kill" : "kills"})`;
  }
}

// The boss cast line: casting (the bar fills), cast and about to land (the bar empties,
// in the warning colour), staggered (the bar empties until it casts again), else what comes
// next: a countdown, or the boss's health it waits for. It runs on between refreshes, from
// when the snapshot came.
let castLine = null;
const CAST_TITLES = {
  casting: "Casting",
  landing: "Cast: when it lands",
  staggered: "Staggered: about when it casts again",
  next: "What it casts next and when: by its own timing where that's known, else as it came in an earlier fight",
  waits: "What it casts next: as soon as it can once its health is down to this",
};

// `t`: the target, whose own cast shows when it isn't a boss with its casts followed
// (settings → on the meter → boss casts).
function drawBossCast(enc, t) {
  const line = $("boss-cast");
  // Always there with the target line (empty between casts), so the meter's height holds.
  line.hidden = !enc;
  castLine = null;
  if (!enc) return;
  const boss = !!(enc.target_boss && lastView.boss_casts);
  const own = !boss && t && t.cast ? t.cast : null;
  const c = boss ? enc.boss_cast : null;
  const down = boss ? enc.boss_down : null;
  const next = boss ? lastView.boss_next : null;
  // Most boss skills have no name in the game data: then the cast time says what it is
  // (name them on Analysis's Boss tab).
  const name = (x) => x.skill_name || (x.cast_ms ? `${(x.cast_ms / 1000).toFixed(1)} s cast` : "a cast");
  if (own) {
    castLine = { kind: "casting", name: name(own), total: own.cast_ms, left: own.remaining_ms };
  } else if (c && c.cast_left_ms > 0) {
    castLine = { kind: "casting", name: name(c), total: c.cast_ms, left: c.cast_left_ms };
  } else if (c && c.lands_left_ms > 0) {
    castLine = { kind: "landing", name: name(c), total: c.lands_ms, left: c.lands_left_ms };
  } else if (down) {
    castLine = { kind: "staggered", name: "staggered · casts again", total: down.total_ms, left: down.left_ms };
  } else if (next) {
    // (At a health mark there's nothing to count down: no seconds, and never red.)
    castLine = { kind: "next", name: name(next), total: 0, left: next.at_pct == null ? next.in_s * 1000 : 0, at: next.at_pct };
  }
  if (!castLine) {
    line.className = "idle";
    sayCast("", "");
    $("bc-time").textContent = "";
    $("bc-fill").style.width = "0";
    return;
  }
  line.className = castLine.kind;
  sayCast(castLine.kind, castLine.name);
  line.title = CAST_TITLES[castLine.at == null ? castLine.kind : "waits"];
  tickCastLine();
}

// The cast's name, written as it changes: with "next:" before it while it's only coming,
// and a drawn sign once it's about to land.
let castSaid = "";
function sayCast(kind, name) {
  const key = `${kind}|${name}`;
  if (key === castSaid) return;
  castSaid = key;
  $("bc-name").replaceChildren(...(kind === "landing" ? [sign("warning")] : []), kind === "next" ? `next: ${name}` : name);
}

// One loop, however often the line's redrawn: each redraw starts it again, so the one
// running is stopped first (they used to pile up, hundreds to a boss fight). Twenty times
// a second (four for what's only coming, shown to the second), not with every frame of the
// screen: the overlay's page goes through each frame asked for.
let castLineTimer = 0;
function tickCastLine() {
  clearTimeout(castLineTimer);
  castLineTimer = 0;
  const c = castLine;
  if (!c || $("boss-cast").hidden) return;
  const left = Math.max(0, c.left - (performance.now() - lastViewAt));
  // Written only as it changes (the bar by half a percent): this runs every frame, and a
  // text set to what it was still has the page drawn again.
  if (c.kind === "next") {
    setText($("bc-time"), c.at == null ? `in ${clock(left / 1000)}` : `at ${Math.ceil(c.at)}%`);
  } else {
    const done = c.total > 0 ? 1 - left / c.total : 1;
    const width = `${Math.round(Math.max(0, Math.min(1, c.kind === "casting" ? done : 1 - done)) * 200) / 2}%`;
    if ($("bc-fill").style.width !== width) $("bc-fill").style.width = width;
    const secs = `${(left / 1000).toFixed(1)}s`;
    setText($("bc-time"), c.kind === "landing" ? `lands ${secs}` : c.kind === "casting" ? secs : left > 0 ? `in ${secs}` : "any moment");
  }
  // (Red as it's about to land, or to be cast: a boss that's getting up is no alarm.)
  $("boss-cast").classList.toggle("soon", (c.kind === "landing" && left <= 1000) || (c.kind === "next" && c.at == null && left <= 5000));
  if (left > 0) castLineTimer = setTimeout(tickCastLine, c.kind === "next" ? 250 : 50);
}

const meterView = () => (lastView && lastView.meter_view) || "damage";
// What the rows of a fight show: the party view has no fight rows, so damage.
const rowView = () => (meterView() === "party" ? "damage" : meterView());

function drawViewSwitch() {
  const view = meterView();
  const next = VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length];
  const b = $("view");
  setText(b, VIEW_LABELS[view]);
  b.classList.toggle("on", view !== "damage");
  sayMode(b, `Rows show: ${VIEW_LABELS[view]}, ${VIEW_TITLES[view].split(" (")[0].toLowerCase()}`, `${VIEW_TITLES[view]}\nClick for ${VIEW_TITLES[next].split(" (")[0].toLowerCase()}`);
}

// What a mode button is called (its mode, for a screen reader) and its tip; each written only as
// it changes: this runs with every refresh.
function sayMode(button, name, tip) {
  if (button.getAttribute("aria-label") !== name) button.setAttribute("aria-label", name);
  if (button.title !== tip) button.title = tip;
}

// ---------------------------------------------------------------- history

// How a fight ended, for kills and wipes (and its deaths): null for the rest.
function endTag(end, deaths) {
  const parts = [];
  if (end === "kill" || end === "wipe") parts.push(end);
  if (deaths) parts.push(sign("skull"), ...(deaths > 1 ? [String(deaths)] : []));
  if (!parts.length) return null;
  const tag = el("span", `end-tag ${end || ""}`);
  tag.append(...parts);
  tag.title = [end === "kill" ? "Ended on the kill" : end === "wipe" ? "The boss reset (a wipe)" : "", deaths ? `${deaths} death${deaths > 1 ? "s" : ""}` : ""]
    .filter(Boolean)
    .join(" · ");
  return tag;
}

// A saved fight on the meter (picked in the history window); back goes live again.
async function openFight(index) {
  fightView = await invoke("history_fight", { index });
  if (!fightView) {
    mode = "live";
    return redraw();
  }
  mode = "fight";
  fightIndex = index;
  redraw();
}

// ---------------------------------------------------------------- drawing

function drawScope(meter, auto) {
  const scope = meter.scope;
  const choice = auto ? "auto" : scope;
  const next = SCOPES[(SCOPES.indexOf(choice) + 1) % SCOPES.length];
  let title = SCOPE_TITLES[scope] || "";
  if (scope === "party") {
    title += meter.party_size > 1 ? ` (${meter.party_size} people)` : " (not in a party: just you)";
  }
  if (auto) title = `Auto: follows your party (your party's fight in a party or expedition, yours on your own)\nNow: ${title}`;
  // On auto it says so, and smaller what that comes to now (widgets.css leaves that out where
  // the meter's too narrow for both; the tip and the name always have it).
  const label = SCOPE_LABELS[scope] || scope;
  const b = $("scope");
  setText($("scope-mode"), auto ? "auto" : label);
  setText($("scope-now"), auto ? label : "");
  $("scope-now").hidden = !auto;
  b.classList.toggle("on", scope !== "mine");
  sayMode(b, `Whose damage counts: ${auto ? `auto, now ${label}` : label}`, `${title}\nClick for ${SCOPE_LABELS[next] || next}`);
}

// The pills sit on the target's line (or the top line when there's no fight), and the
// target's name stops short of them.
function placeFloat() {
  const float = $("float");
  const totals = $("totals");
  const box = $("box");
  // No target line (the party view, no fight yet): the pills get a line of their own
  // above the rows, so they never sit on one.
  box.style.paddingTop = totals.hidden ? `${$("view").offsetHeight + 4}px` : "";
  const panel = $("panel").getBoundingClientRect();
  const line = !totals.hidden ? totals : box;
  const r = line.getBoundingClientRect();
  const pills = $("scope").offsetWidth + $("view").offsetWidth + 8;
  float.style.top = `${r.top - panel.top + (!totals.hidden ? (r.height - $("view").offsetHeight) / 2 - 1 : 0)}px`;
  totals.style.paddingRight = `${pills}px`;
}

// The meter's height: fitted to what it shows (settings → meter → fit height, the
// default): its rows, open skill lists, the lines over them, the strip on top; else the
// height given it while arranging. Measured on a hidden copy of the panel at its natural
// height, whenever what it shows changes (not as its numbers tick).
const FIT_MAX_SHARE = 0.7; // never taller than this share of the screen
let fitFor = null;

function naturalHeight() {
  const panel = $("panel");
  const copy = panel.cloneNode(true);
  Object.assign(copy.style, {
    position: "absolute",
    visibility: "hidden",
    left: "0",
    top: "0",
    width: `${panel.offsetWidth}px`,
    height: "auto",
  });
  copy.querySelector("#box").style.flex = "none";
  Object.assign(copy.querySelector("#rows").style, { flex: "none", overflow: "visible" });
  document.body.append(copy);
  const height = Math.ceil(copy.getBoundingClientRect().height);
  copy.remove();
  return height;
}

// The boss's figures stand under its HP, on a second line where the meter's too narrow for
// one. Once a fight has taken it the room is kept until the fight's over (or the meter's made
// wider, or looks different): figures get longer and shorter, and the rows would jump up and
// down with them. Read where the height is worked out, which has the page laid out anyway.
let bossRoom = { key: "", height: 0 };
function bossBarHeight() {
  const bar = $("boss-bar");
  if (bar.hidden) return 0;
  const enc = lastView && lastView.meter.encounter;
  const key = [$("panel").offsetWidth, appliedAppearance, enc ? enc.start_us : 0].join("|");
  if (key !== bossRoom.key) {
    bossRoom = { key, height: 0 };
    bar.style.minHeight = "";
  }
  const height = bar.offsetHeight;
  if (height > bossRoom.height) {
    bossRoom.height = height;
    bar.style.minHeight = `${height}px`;
  }
  return bossRoom.height;
}

function fitHeight() {
  const v = lastView;
  if (!v) return;
  if (v.meter_fit === false) {
    // The height given while arranging: the HUD stops fitting it.
    if (fitFor !== "off") {
      fitFor = "off";
      toHud({ type: "gc-fit", widget: "meter", height: null });
    }
    return;
  }
  requestAnimationFrame(() => {
    const panel = $("panel");
    // A hidden meter (its widget turned off) has no width to measure at: it fits once shown.
    if (!panel.offsetWidth) {
      fitFor = null;
      return;
    }
    const shown = ["info", "totals", "boss-bar", "boss-cast", "dummy-bar", "pvp-bar", "empty", "status"].map((id) => ($(id).offsetParent ? 1 : 0)).join("");
    const skills = [...$("rows").querySelectorAll(".skills")].map((s) => s.children.length).join(",");
    // (The ledger's "lines" look: a row is as tall as its figures need, which the view decides.)
    const figures = document.documentElement.dataset.ledger === "lines" ? rowView() : "";
    const key = [panel.offsetWidth, appliedAppearance, $("rows").children.length, shown, skills, figures, bossBarHeight()].join("|");
    if (key === fitFor) return;
    fitFor = key;
    const most = Math.round((window.parent.innerHeight || innerHeight) * FIT_MAX_SHARE);
    toHud({ type: "gc-fit", widget: "meter", height: Math.min(naturalHeight(), most) });
  });
}

// Dropped packets: the capture's count is since it started, so the warning goes by the
// drops since it last had none for a while: shown from a drop until this long without
// another, with how many came in that time.
const DROPS_SHOWN_MS = 60_000;
let drops = { seen: null, from: 0, at: 0 };
function recentDrops(total) {
  const now = Date.now();
  if (drops.seen == null || total < drops.seen) drops = { seen: total, from: total, at: 0 };
  if (total > drops.seen) {
    // A new run of drops counts from where the last one ended.
    if (now - drops.at >= DROPS_SHOWN_MS) drops.from = drops.seen;
    drops.at = now;
    drops.seen = total;
  }
  return now - drops.at < DROPS_SHOWN_MS ? total - drops.from : 0;
}
// Checked again now and then, so the warning goes even while nothing else redraws.
setInterval(() => {
  if (!lastView) return;
  drawStatus(lastView);
  // The line coming or going changes a fitted meter's height.
  fitHeight();
}, 5000);

function drawStatus(view) {
  const { status, meter } = view;
  drawScope(meter, view.auto_scope);

  // Your Odyle energy on the strip (shown for it even with the time & ping bar off).
  const od = view.appearance.odyle !== false ? view.odyle : null;
  document.documentElement.classList.toggle("odyle-strip", !!od);
  const odyle = $("info-odyle");
  const odKey = od ? od.join("/") : "";
  if (odyle.dataset.shown !== odKey) {
    odyle.dataset.shown = odKey;
    odyle.replaceChildren();
    if (od) odyle.append(el("span", "stat-tag", "odyle"), fmt(od[0]), " ", el("span", "charged", `(+${fmt(od[1])})`));
  }

  const ms = view.ping_ms;
  const infoPing = $("info-ping");
  infoPing.textContent = ms == null ? "ping –" : `ping ${ms}ms`;
  infoPing.className = ms == null ? "" : pingClass(ms);

  // The bottom line only appears when something needs attention.
  let problem = "";
  let kind = "";
  if (status.phase === "error") {
    problem = status.message;
    kind = "error";
  } else if (view.skills_loaded === 0) {
    problem = "no game data: extract the whole release zip (the gamedata folder goes next to the exe)";
  } else {
    const recent = recentDrops(status.dropped || 0);
    if (recent > 0) problem = `${recent} packets dropped just now: numbers may be low`;
  }
  const line = $("status");
  line.hidden = !problem;
  line.className = kind;
  line.textContent = problem;
  line.title = problem;
}

// An open analysis window shows the fight shown here: a saved one, or the live one.
let followed = null;
function followFight() {
  const fight = mode === "fight" ? fightIndex : mode === "live" ? null : undefined;
  if (fight === undefined || fight === followed) return;
  followed = fight;
  invoke("follow_fight", { fight }).catch(() => {});
}

function redraw() {
  requestAnimationFrame(placeFloat);
  // Measured once drawn (it waits a frame): the height for what this shows.
  fitHeight();
  followFight();
  drawViewSwitch();
  const live = mode === "live";
  $("back").hidden = live;
  $("history").classList.toggle("on", !live);
  if (lastView) drawStatus(lastView);

  const party = (lastView && lastView.meter.party) || [];
  // The party view as chosen, or over a party-finder lobby's menu (the other widgets step
  // aside then; the meter stays to show everyone's combat power and gear score).
  if (live && (meterView() === "party" || (lastView && lastView.lobby_menu && party.length))) {
    $("totals").hidden = true;
    $("boss-bar").hidden = true;
    $("boss-cast").hidden = true;
    $("dummy-bar").hidden = true;
    $("pvp-bar").hidden = true;
    drawParty(party);
    $("empty").hidden = party.length > 0;
    $("empty").textContent = "not in a party: join one (or an expedition) to see who's in it";
    return;
  }
  const enc = live ? lastView && lastView.meter.encounter : fightView;
  if (!enc) {
    $("totals").hidden = true;
    $("boss-bar").hidden = true;
    $("boss-cast").hidden = true;
    $("dummy-bar").hidden = true;
    $("pvp-bar").hidden = true;
    $("rows").replaceChildren();
    rowCache.clear();
    $("empty").hidden = false;
    const phase = lastView ? lastView.status.phase : "starting";
    $("empty").textContent =
      phase === "capturing" || phase === "replay"
        ? "waiting for a fight…"
        : phase === "error"
          ? "not capturing (see below)"
          : phase === "waiting"
            ? "start the game to begin"
            : "starting…";
    return;
  }
  drawTotals(enc);
  drawRows(enc);
  const none = rowsOf(enc).length === 0;
  $("empty").hidden = !none;
  if (none) $("empty").textContent = rowView() === "healing" ? "no healing in this fight" : "no damage taken in this fight";
}

// The last snapshot as text: when a new one is the same (no fight going on), the panel
// isn't rebuilt.
let lastKey = "";
let drawnMode = "";

async function refresh() {
  if (editing) return;
  try {
    const view = await invoke("snapshot", { expanded: [...expanded] });
    lastViewAt = performance.now();
    sendBoss(view);
    // Hidden cubes have their own widget in the overlay.
    toHud({ type: "gc-cubes", cubes: view.cubes || [], sound: view.alert_sound });
    noticeSouls(view.souls);
    const key = JSON.stringify(view);
    const same = key === lastKey && drawnMode === `${mode}/${fightIndex}`;
    lastKey = key;
    drawnMode = `${mode}/${fightIndex}`;
    lastView = view;
    if (same) return;
    // Joins, leaves and readies are said on the line under the meter; the rows stay as
    // they are (switching to the party on its own was in the way when joining an
    // expedition).
    noticePartyChanges(view.meter.party || []);
    restyle(lastView.appearance);
    fadeOutsideCombat(lastView);
    snapSizes();
    redraw();
  } catch (e) {
    showError(e);
  }
}

// One refresh at a time: a request while one is running runs once it's done.
let refreshing = false;
let refreshAgain = false;
async function refreshSoon() {
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = true;
  await refresh();
  refreshing = false;
  if (refreshAgain) {
    refreshAgain = false;
    refreshSoon();
  }
}

// Polls at the rate chosen in the settings, read from each snapshot.
async function poll() {
  await refreshSoon();
  restUnseen();
  const ms = (lastView && lastView.refresh_ms) || DEFAULT_POLL_MS;
  setTimeout(poll, ms === REALTIME ? HEARTBEAT_MS : ms);
}

// "live": the app says when new data has arrived.
tauri.event.listen("meter-changed", () => {
  if (lastView && lastView.refresh_ms === REALTIME) refreshSoon();
});

// Applies the appearance. Going to or from one of the newer row styles, the fight's rows
// are made again (what such a style wrote on them goes with them): true then. Between
// blocks and bars nothing is remade, as ever; nor while a name is being typed.
// Another look or other columns for the ledger, or for the open rows' skills, and other name
// styles, only need the rows drawn again (the ledger tidies up after its last columns itself):
// true as well.
let columnsShown = null;
function restyle(appearance) {
  const root = document.documentElement;
  const was = root.dataset.rowStyle;
  applyAppearance(appearance);
  const now = root.dataset.rowStyle;
  // (The ledger's look is on the root, by theme.js. The table is the style as it always was
  // and has no rule of its own: its page stays as it was too.)
  const { look, columns } = ledgerOf(appearance);
  if (look === "table") delete root.dataset.ledger;
  const shown = `${now === "ledger" ? `${look}|${columns}` : ""}/${(appearance && appearance.skill_columns) || SKILL_FIGURES}/${JSON.stringify((appearance && appearance.name_styles) || null)}`;
  const other = columnsShown !== null && columnsShown !== shown;
  columnsShown = shown;
  if (editing) return false;
  if (was === now || !rowStyles || !rowStyles.switched(was, now)) return other;
  $("rows").replaceChildren();
  rowCache.clear();
  return true;
}

// A theme or font change in the settings shows straight away, not on the next refresh.
tauri.event.listen("appearance", (e) => {
  if (lastView) lastView.appearance = e.payload;
  const remade = restyle(e.payload);
  snapSizes();
  fitFor = null;
  // (Rows made again are drawn at once, not at the next change in the fight.)
  if (remade) redraw();
  else fitHeight();
});

// The newer row styles' stylesheet is only on while one of them is chosen, and arrives a
// moment after it's turned on: the height that fits is measured again with it.
if ($("row-styles")) {
  $("row-styles").addEventListener("load", () => {
    fitFor = null;
    fitHeight();
  });
}

// The name styles' too: what moves in them goes by the page's clock from the start.
if ($("name-styles-sheet")) $("name-styles-sheet").addEventListener("load", () => keepMoving($("rows")));

// The launcher's fonts (widgets.css) arrive a moment after the first words, in a stand-in
// until then: the switches' place and the height go by how wide the words are.
if (document.fonts) {
  document.fonts.addEventListener("loadingdone", () => {
    bossRoom.key = "";
    fitFor = null;
    requestAnimationFrame(placeFloat);
    fitHeight();
  });
}

// ---------------------------------------------------------------- controls

function goBack() {
  mode = "live";
  fightView = null;
  fightIndex = null;
  redraw();
}
$("back").addEventListener("click", goBack);

// The analysis window, on the fight shown here (a saved one in history mode).
function openAnalysis(player) {
  const fight = mode === "fight" ? fightIndex : null;
  invoke("open_analysis", { fight, run: null, player }).catch(showError);
}
$("analysis").addEventListener("click", () => openAnalysis(null));

// The history has its own window.
$("history").addEventListener("click", () => invoke("open_history").catch(showError));
// Arrange the overlay (its menu there saves and finishes).
$("arrange").addEventListener("click", () => invoke("hud_edit", { on: true }).catch(showError));

// Damage → healing → taken → party.
async function cycleView() {
  const next = VIEWS[(VIEWS.indexOf(meterView()) + 1) % VIEWS.length];
  await invoke("set_meter_view", { view: next });
  if (lastView) lastView.meter_view = next;
  expanded.clear();
  redraw();
}
$("view").addEventListener("click", cycleView);

// Ends the live fight now instead of waiting for it to go quiet.
async function endFight() {
  expanded.clear();
  mode = "live";
  await invoke("end_fight");
  refresh();
}
$("end-fight").addEventListener("click", endFight);

async function cycleScope() {
  const now = !lastView || lastView.auto_scope ? "auto" : lastView.meter.scope;
  const next = SCOPES[(SCOPES.indexOf(now) + 1) % SCOPES.length];
  await invoke("set_scope", { scope: next === "auto" ? null : next });
  refresh();
}
$("scope").addEventListener("click", cycleScope);

$("settings").addEventListener("click", () => invoke("toggle_settings"));

function tick() {
  $("info-time").textContent = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
tick();
setInterval(tick, 1000);

// A fight picked in the history window.
tauri.event.listen("show-fight", (e) => openFight(e.payload));
// The history was cleared: a saved fight shown here is gone with it.
tauri.event.listen("history-cleared", () => {
  if (mode === "fight") goBack();
});

poll();

// A new width (the meter shown, or resized while arranging) changes how tall the rows make
// it: fit again.
let fitWidth = 0;
window.addEventListener("resize", () => {
  requestAnimationFrame(placeFloat);
  if (innerWidth === fitWidth || !lastView) return;
  fitWidth = innerWidth;
  fitFor = null;
  fitHeight();
});
