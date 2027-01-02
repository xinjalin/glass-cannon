// The boss casts page: the bosses at the left, by content and place, and at the right the
// picked one's casts, as the meter has seen it make them. Each cast can be renamed, set to
// show or not in the boss warnings and the boss timers (auto: the general rule), and given a
// sound of its own for its warning (the chime, a built-in one, or a file of yours). A search,
// or the list of what's changed, looks in all content, and every cast it finds is at the
// right, under its boss. Names are set with textContent, never innerHTML.

const POLL_MS = 5000;
// The content types: their name, and what their bosses are called in a sentence.
const KINDS = {
  Sanctuary: ["Raids", "raid"],
  "Field boss": ["Field bosses", "field"],
  "Dimensional Invasion": ["Invasions", "invasion"],
  "Sealed Dungeon": ["Sealed dungeons", "sealed dungeon"],
};
// So many casts are drawn at once, and as many more at a press: a letter searched for may be
// in thousands of them, each with a list of sounds.
const AT_ONCE = 80;
let data = null;
let lastKey = "";
// A page of the launcher (inshell.js), not a window of its own.
const IN_SHELL = document.documentElement.classList.contains("in-shell");
// A cast being renamed (its boss's id and its number: two bosses may have the same skill): its
// input stays put while the list refreshes. `typed` is what its field has, for rename_skill, or
// null when that's the name it has already.
let editing = null;
let typed = () => null;
// The cast a sound file is being picked for.
let soundFor = null;

function stored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered, then.
  }
}
let kind = stored("boss-casts-kind") || "";
let show = stored("boss-casts-show") || "fought";
// What's searched for, should the launcher have let the page go since (for this run of the app).
const SEARCH_KEY = "boss-casts-search";
let query = "";
try {
  $("search").value = sessionStorage.getItem(SEARCH_KEY) || "";
  query = $("search").value.trim().toLowerCase();
} catch {
  // Not remembered, then.
}
// The bosses picked, by content, place and name: the last one of each content (remembered).
let open = [];
try {
  open = [...JSON.parse(stored("boss-casts-open") || "[]")];
} catch {
  // None, then: the first there is.
}
// Among what was found: the boss that was gone to, and how many casts are drawn.
let goneTo = null;
let most = AT_ONCE;
const startOver = () => ([goneTo, most] = [null, AT_ONCE]);

const kindLabel = (k) => (KINDS[k] ? KINDS[k][0] : k);
const kindWord = (k) => (KINDS[k] ? KINDS[k][1] : k.toLowerCase());
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
const changed = (c) => c.renamed || c.warn != null || c.timer != null || !!c.sound;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const fought = (b) => b.casts.length > 0;
// Each skill once: two bosses may share one, and its name and choices are kept by the skill.
const eachSkill = (casts) => [...new Map(casts.map((c) => [c.skill, c])).values()];
// Words that may be cut, with the whole of them in the title.
function cut(text, className = "", title = text) {
  const e = el("span", `gk-cut ${className}`.trim(), text);
  e.title = title;
  return e;
}

// What's said in a line over the casts: of a copy saved, a file taken in, what went wrong.
function shareNote(text, how = "") {
  // (What the app says of an error begins small.)
  $("share-note").textContent = text && text[0].toUpperCase() + text.slice(1);
  $("share-said").className = `gk-said${how === "bad" ? " bad" : ""}`;
  $("share-note").className = `gk-state ${how}`.trim();
  $("share-said").hidden = !text;
}

// ---------------------------------------------------------------- a cast

// Auto, On, Off for one setting of a cast, and under Auto what it does now.
// (`why`: what Auto goes by, for its title; the timers' has more to it than how the cast looks.)
const LOOKS_SO = [" (a long cast, or one that marks the ground)", " (short, and marks no ground)"];
function choice(key, label, value, auto, words, set, title, why = LOOKS_SO) {
  const box = el("div", "bw-set");
  const seg = el("div", "gk-seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", label);
  seg.title = title;
  for (const [v, text] of [[null, "Auto"], [true, "On"], [false, "Off"]]) {
    const b = el("button", "", text);
    b.type = "button";
    b.dataset.key = `${key} ${label} ${text}`;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(value === v));
    if (v === null) b.title = auto ? `Auto: shown now${why[0]}` : `Auto: not shown now${why[1]}`;
    b.addEventListener("click", async () => {
      await set(v).catch(() => {});
      await load(true);
    });
    seg.append(b);
  }
  box.append(seg, el("span", "gk-note bw-under", value == null ? words[auto ? 0 : 1] : ""));
  return box;
}

// What a sound choice is called.
function soundName(choice) {
  const own = data.built_in.find((b) => b.id === choice);
  return own ? own.name : !choice || choice === "chime" ? "Chime" : choice;
}

function hearButton(key, name) {
  const b = el("button", "gk-btn quiet square row");
  b.type = "button";
  b.dataset.key = `${key} hear`;
  b.title = "Hear it";
  b.setAttribute("aria-label", "Hear it");
  b.append(GCKit.icon("sound", "small"));
  b.addEventListener("click", async () => {
    // With no sound of its own: what the boss warnings play.
    const choice = name() || data.default_sound || "chime";
    if (await hearChoice(choice, CHIMES.boss)) return;
    if (soundVolume > 0) shareNote(`Couldn't play ${soundName(choice)}`, "bad");
    else shareNote("Boss warnings are muted: their volume is at 0");
  });
  return b;
}

// A cast's warning sound: as the boss warnings go, the chime (whatever they play), a
// built-in sound, one of yours, or a file to add.
function soundChoice(key, c) {
  const warns = c.warn ?? c.auto_warn;
  const box = el("div", "bc-sound bw-sound" + (warns ? "" : " idle"));
  box.title = warns
    ? `The sound its warning plays: the boss warnings' (Default: ${data.default_sound === "none" ? "none now" : `${soundName(data.default_sound)} now`}), the chime, a built-in sound, or a sound file of your own`
    : "The sound its warning would play. It isn't warned of now: set Warn to On to hear it";
  const sel = el("select", "gk-select");
  sel.dataset.key = `${key} sound`;
  sel.setAttribute("aria-label", "Its warning's sound");
  const current = c.sound || "";
  fillSounds(sel, current, [["", "Default"], ["chime", "Chime"]], data.built_in, data.sounds, true);
  sel.addEventListener("change", async () => {
    if (sel.value === SOUND_ADD) {
      sel.value = current;
      soundFor = c.skill;
      $("sound-file").click();
      return;
    }
    await invoke("set_boss_skill_sound", { skill: c.skill, sound: sel.value || null }).catch((e) => shareNote(String(e), "bad"));
    await load(true);
  });
  box.append(sel, hearButton(key, () => sel.value), el("span", "gk-note bw-under", warns ? "" : "not warned of"));
  return box;
}

// Its name, a button that has it renamed, or the field while it is.
function castName(key, c) {
  if (editing !== key) {
    // Most boss moves have no name in the game's own text (it calls them "Attack").
    const name = el("button", "bc-name" + (c.name ? "" : " unnamed"));
    name.type = "button";
    name.dataset.key = `${key} name`;
    name.title = `${c.renamed ? `${c.name}: your name for it. Click to change it` : c.name ? `${c.name}: click to rename it` : 'The game only calls this move "Attack". Click to name it'} (skill ${c.skill})`;
    name.append(el("span", "gk-cut", c.name || "Unnamed"), GCKit.icon("pencil", "small"));
    name.addEventListener("click", () => {
      editing = key;
      draw(true);
    });
    return name;
  }
  const input = el("input", "bc-rename gk-field");
  input.dataset.key = `${key} name`;
  input.value = c.name || "";
  input.placeholder = "A name of your own";
  input.setAttribute("aria-label", "A name of your own for it");
  input.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      await invoke("rename_skill", { skill: c.skill, name: input.value.trim() }).catch(() => {});
      editing = null;
      await load(true);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      editing = null;
      draw(true);
    }
  });
  const drop = () => {
    if (editing !== key) return;
    editing = null;
    // (What was clicked elsewhere is clicked first.)
    GCKit.redraw(redraw);
  };
  // In the launcher the keys can go to its menu, or the page be left, with the name half
  // typed: only a click elsewhere on the page drops it.
  input.addEventListener("blur", () => {
    if (!IN_SHELL) drop();
    else setTimeout(() => document.hasFocus() && document.activeElement !== input && drop());
  });
  typed = () => {
    const name = input.value.trim();
    return name === (c.name || "") ? null : { skill: c.skill, name };
  };
  requestAnimationFrame(() => input.focus());
  return input;
}

function castRow(id, c) {
  const key = `${id} ${c.skill}`;
  const li = el("li", "bc-cast gk-r bw-cols");
  const what = el("div", "bw-name");
  const line = el("div", "bw-line");
  line.append(castName(key, c));
  // (Its number where that's all there is to know it by, or what was searched for.)
  if (editing !== key && (!c.name || (/^\d+$/.test(query) && String(c.skill).includes(query)))) line.append(el("span", "gk-note bw-skill", `Skill ${c.skill}`));
  if (changed(c) && show !== "changed" && editing !== key) line.append(el("span", "gk-tag", "Changed"));
  what.append(line);
  const time = c.cast_ms ? secs(c.cast_ms) : "instant";
  const seen = `seen ${plural(c.seen, "time")}`;
  const facts = [c.cast_ms ? `${time} cast` : time, c.lands_ms ? `lands ${secs(c.lands_ms)} after` : "", seen].filter(Boolean).join(", ");
  const note = el("div", "gk-note gk-cut bw-facts");
  note.title = `${facts} in ${plural(c.fights, "fight")}, skill ${c.skill}`;
  note.textContent = facts;
  // (Said of its column too: that of the fights is only there where there's most room.)
  const often = el("span", "gk-num bw-wide", c.seen.toLocaleString("en-US"));
  often.title = `Seen ${plural(c.seen, "time")} in ${plural(c.fights, "fight")}`;
  // (Not there where its facts have columns of their own.)
  if (editing !== key) note.className += " bw-narrow";
  else note.textContent = note.title = "Enter saves, Esc cancels, empty resets it";
  what.append(note);
  li.append(
    what,
    el("span", `gk-num bw-wide${c.cast_ms ? " main" : ""}`, time),
    el("span", "gk-num bw-wide", c.lands_ms ? secs(c.lands_ms) : "–"),
    often,
    el("span", "gk-num bw-widest", c.fights.toLocaleString("en-US")),
    choice(key, "Warn", c.warn, c.auto_warn, ["warns", "quiet"], (v) => invoke("set_boss_skill_alert", { skill: c.skill, alert: v }), "In the boss warnings: as it looks (Auto), always, or never"),
    choice(key, "Timer", c.timer, c.auto_timer ?? c.warn ?? c.auto_warn, ["shown", "hidden"], (v) => invoke("set_boss_skill_timer", { skill: c.skill, timer: v }), "In the boss timers, before it comes: by the boss's known timings, else as its warning goes (Auto), always, or never", ["", ""]),
    soundChoice(key, c),
  );
  return li;
}

// ---------------------------------------------------------------- what's listed

function matches(boss, c) {
  if (show === "changed" && !(c && changed(c))) return false;
  if (!query) return true;
  return boss.name.toLowerCase().includes(query) || (c && (c.name || "").toLowerCase().includes(query)) || (c && String(c.skill).includes(query));
}

// The likeliest mechanics first: the longest casts (or marking the ground), then the most seen.
const weight = (c) => Math.max(c.cast_ms, c.lands_ms ? 2500 : 0);
const byWeight = (a, b) => weight(b) - weight(a) || b.seen - a.seen;

// Every boss there is, in the app's order.
const everyBoss = () => data.kinds.flatMap((k) => k.places.flatMap((p) => p.bosses.map((boss) => ({ id: `${k.kind}/${p.name}/${boss.name}`, kind: k.kind, place: p.name, boss }))));

// A search, or the list of what's changed: every cast it finds, in all content.
const finding = () => !!query || show === "changed";

function listBosses(all) {
  if (!finding()) return all.filter((x) => x.kind === kind && (show === "all" || fought(x.boss))).map((x) => ({ ...x, casts: [...x.boss.casts].sort(byWeight) }));
  return all
    .filter((x) => show === "all" || fought(x.boss))
    .map((x) => ({ ...x, casts: x.boss.casts.filter((c) => matches(x.boss, c)).sort(byWeight) }))
    .filter((x) => x.casts.length || (show === "all" && matches(x.boss, null)));
}

function drawKinds() {
  const options = data.kinds.map((k) => {
    const n = k.places.reduce((s, p) => s + p.bosses.filter(fought).length, 0);
    return [k.kind, `${kindLabel(k.kind)}${n ? `, ${n.toLocaleString("en-US")} fought` : ""}`];
  });
  const sel = $("kinds");
  // (Made anew only when it's another list: it may be open.)
  const now = JSON.stringify(options);
  if (sel.dataset.is !== now) {
    sel.dataset.is = now;
    sel.replaceChildren(
      ...options.map(([value, text]) => {
        const o = el("option", "", text);
        o.value = value;
        return o;
      }),
    );
  }
  sel.value = kind;
  sel.hidden = finding() || !options.length;
  $("found").hidden = !finding();
  $("found").textContent = "Looking in all content";
}

function drawBosses(listed, picked) {
  const rows = [];
  let over = null;
  for (const x of listed) {
    if (over !== `${x.kind}/${x.place}`) {
      over = `${x.kind}/${x.place}`;
      rows.push(cut(x.place, "gk-label bw-place"));
    }
    const b = el("button", "gk-item");
    b.type = "button";
    b.dataset.key = x.id;
    b.setAttribute("aria-current", String(x.id === picked));
    const name = el("span", "main");
    name.append(cut(x.boss.name));
    const set = x.boss.casts.filter(changed).length;
    const under = !fought(x.boss) ? "No casts yet" : finding() ? kindLabel(x.kind) : set ? `${set} changed` : "";
    if (under) name.append(el("small", "", under));
    b.append(name);
    if (x.casts.length) {
      const n = el("span", "gk-count", x.casts.length.toLocaleString("en-US"));
      n.title = finding() ? `${plural(x.casts.length, "cast")} found` : plural(x.casts.length, "cast");
      b.append(n);
    }
    b.addEventListener("click", () => pick(x));
    rows.push(b);
  }
  GCKit.keep($("bosses"), () => $("bosses").replaceChildren(...rows));
  $("bosses").hidden = !rows.length;
}

// A boss picked: its casts, or, among what was found, where they begin.
function pick(x) {
  editing = null;
  if (finding()) {
    goneTo = x.id;
    // (As many drawn as it takes to have it at the top.)
    let n = 0;
    for (const y of listBosses(everyBoss())) {
      n += y.casts.length;
      if (y.id === x.id) break;
    }
    most = Math.max(most, n + AT_ONCE);
    draw(true);
    const at = [...$("list").children].find((n) => n.dataset.boss === x.id);
    const box = $("casts");
    // (Measured from the top: further down, the row of a boss that's been passed stays there.)
    box.scrollTop = 0;
    if (at) box.scrollTop = at.getBoundingClientRect().top - box.getBoundingClientRect().top - $("heads").getBoundingClientRect().height;
    return;
  }
  open = [x.id, ...open.filter((id) => String(id).split("/")[0] !== x.kind)];
  store("boss-casts-open", JSON.stringify(open));
  draw(true);
}

// Over a boss's casts, among what was found.
function bossRow(x) {
  const li = el("li", "gk-r gk-group bw-boss");
  li.dataset.boss = x.id;
  const line = el("div", "bw-group");
  line.append(cut(x.boss.name, "who"), cut([kindLabel(x.kind), x.place, ...x.boss.modes].join(", "), "gk-note"), el("span", "gk-count", x.casts.length ? plural(x.casts.length, "cast") : "No casts yet"));
  li.append(line);
  return li;
}

function drawCasts(listed, picked) {
  const rows = [];
  let left = most;
  let rest = 0;
  for (const x of finding() ? listed : listed.filter((x) => x.id === picked)) {
    const here = x.casts.slice(0, left);
    rest += x.casts.length - here.length;
    if (!left && x.casts.length) continue;
    left -= here.length;
    if (finding()) rows.push(bossRow(x));
    rows.push(...here.map((c) => castRow(x.id, c)));
  }
  GCKit.keep($("list"), () => $("list").replaceChildren(...rows));
  const any = rows.length > 0;
  $("list").hidden = !any;
  $("heads").hidden = !any;
  $("help").hidden = !any;
  $("more").hidden = !rest;
  $("show-more").textContent = `Show ${Math.min(rest, AT_ONCE).toLocaleString("en-US")} more of ${plural(rest, "cast")}`;
}

// Nothing to show: what that means, and the one thing to do about it.
let instead = null;
function sayEmpty(title, text, button = "", act = null) {
  $("empty").hidden = !title;
  $("empty-title").textContent = title || "";
  $("empty-text").textContent = text || "";
  $("empty-do").hidden = !button;
  $("empty-do").textContent = button;
  instead = act;
}
$("empty-do").addEventListener("click", () => instead && instead());

function drawEmpty(listed, picked) {
  const said = $("search").value.trim();
  const everyone = () => showOnly("all");
  if (listed.length) {
    if (finding() || listed.find((x) => x.id === picked).casts.length) return sayEmpty();
    return sayEmpty("No casts seen yet", "Fight it with the meter running, and what it casts is listed here.");
  }
  if (query && show !== "all") return sayEmpty("Nothing matches", `${show === "changed" ? "None of the casts you've changed, or their bosses," : "None of the bosses you've fought, or their casts,"} has “${said}” in its name.`, "Look in all bosses", everyone);
  if (query) return sayEmpty("Nothing matches", `No boss and no cast seen has “${said}” in its name.`, "Empty the search", emptySearch);
  if (show === "changed") return sayEmpty("Nothing changed yet", "Name a cast, or set its warning, timer or sound, and it's listed here.", "Show the bosses fought", () => showOnly("fought"));
  if (show === "fought" && data.kinds.length) return sayEmpty(`No ${kindWord(kind)} bosses fought yet`, "Their casts come from your fights with the meter running.", "Show all bosses", everyone);
  sayEmpty("No bosses here", "The app has none to list.");
}

let shownLast = null;
let pickedLast = null;
function draw(force) {
  if (!data) return;
  const all = everyBoss();
  // (Never chosen: the first with something in it.)
  if (!data.kinds.some((k) => k.kind === kind)) kind = (all.find((x) => fought(x.boss)) || all[0] || { kind: "" }).kind;
  const key = JSON.stringify([data, kind, show, query, editing, open, goneTo, most]);
  if (!force && key === lastKey) return;
  lastKey = key;
  const listed = listBosses(all);
  const here = (id) => listed.some((x) => x.id === id);
  const picked = finding() ? (here(goneTo) ? goneTo : null) : (open.find(here) ?? (listed.length ? listed[0].id : null));

  markShow();
  $("search-clear").hidden = !$("search").value;
  drawKinds();
  drawBosses(listed, picked);
  const casts = all.flatMap((x) => x.boss.casts);
  $("count").textContent = `${plural(all.filter((x) => fought(x.boss)).length, "boss", "bosses")} fought, ${plural(casts.length, "cast")}, ${casts.filter(changed).length.toLocaleString("en-US")} changed`;

  const one = !finding() && listed.find((x) => x.id === picked);
  const found = listed.reduce((n, x) => n + x.casts.length, 0);
  const said = $("search").value.trim();
  const title = one ? one.boss.name : finding() ? `${show === "changed" ? "Changed casts" : "Casts"}${query ? ` with “${said}”` : ""}` : "Boss casts";
  $("title").textContent = $("title").title = title;
  let about = "";
  if (one) {
    const set = one.boss.casts.filter(changed).length;
    // (The figures first: what's cut is the end.)
    about = `${fought(one.boss) ? `${plural(one.casts.length, "cast")}${set ? `, ${set} changed` : ""}. ` : ""}${[one.place, ...one.boss.modes].join(", ")}`;
  } else if (finding() && listed.length) about = `${plural(found, "cast")} of ${plural(listed.length, "boss", "bosses")}, in all content`;
  $("about").textContent = $("about").title = about;
  $("about").hidden = !about;

  $("wait").hidden = true;
  drawCasts(listed, picked);
  drawEmpty(listed, picked);
  $("sound-off").hidden = data.alert_sound !== false;
  $("sound-settings").hidden = !toSettings();

  // Something else at the right: from its top. And what's picked is in sight, once.
  const shown = finding() ? `${show} ${query}` : picked;
  if (shown !== shownLast) $("casts").scrollTop = 0;
  shownLast = shown;
  if (picked !== pickedLast) {
    const item = [...$("bosses").children].find((n) => n.dataset.key === picked);
    if (item) GCKit.show($("bosses"), item);
  }
  pickedLast = picked;
}

// Its list of sounds, open: it'd close if the list were drawn again.
function choosing() {
  const at = document.activeElement;
  try {
    return !!(at && at.matches && at.matches("select:open"));
  } catch {
    // (A browser that can't tell.)
    return false;
  }
}
// What was read again: by itself, or after a change (what couldn't be set goes back, then).
// Not while a name is being typed: the input would be redrawn under you.
const redraw = () => editing === null && !choosing() && draw();
const drawAnew = () => editing === null && draw(true);

async function load(force) {
  let got;
  try {
    got = await invoke("boss_casts_setup");
  } catch {
    // Next time, then.
    if (data) return;
    for (const id of ["wait", "bosses", "kinds"]) $(id).hidden = true;
    sayEmpty("Couldn't read the boss casts", "It tries again every few seconds.");
    return;
  }
  data = got;
  // (The boss warnings' own volume is in it already: 0 is muted.)
  soundVolume = (data.volume ?? 100) / 100;
  GCKit.redraw(force ? drawAnew : redraw);
}

// ---------------------------------------------------------------- what's done with all of them

// The launcher's settings, where it has a way there.
const toSettings = () => window.GCInShell && window.GCInShell.settings;
$("sound-settings").addEventListener("click", () => toSettings() && toSettings()("alerts"));
$("share-close").addEventListener("click", () => shareNote(""));
$("show-more").addEventListener("click", () => {
  most += AT_ONCE;
  draw(true);
});

// A sound file picked: checked that it plays, kept by the app, and set for the cast it was
// picked for (when it was picked from a cast's list).
$("sound-file").addEventListener("change", async () => {
  const file = $("sound-file").files[0];
  $("sound-file").value = "";
  const skill = soundFor;
  soundFor = null;
  if (!file) return;
  try {
    const name = await addSoundFile(file);
    if (skill != null) await invoke("set_boss_skill_sound", { skill, sound: name });
    shareNote(`Added ${name}`, "ok");
    await load(true);
  } catch (e) {
    shareNote(e instanceof Error ? e.message : String(e), "bad");
  }
});

// Sharing a mapping: your names and choices to a file, or someone's file over yours.
$("export").addEventListener("click", async () => {
  try {
    const path = await invoke("export_boss_casts");
    shareNote(`Saved to ${path}`, "ok");
  } catch (e) {
    shareNote(String(e), "bad");
  }
});
$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files[0];
  $("import-file").value = "";
  if (!file) return;
  try {
    const got = await invoke("import_boss_casts", { json: await file.text() });
    shareNote(`Took in ${plural(got.names, "name")}, ${got.warns} warning and ${plural(got.timers, "timer choice")}`, "ok");
    await load(true);
  } catch (e) {
    shareNote(String(e), "bad");
  }
});

// Back to the defaults: asks first, saying what goes, for a moment.
const ASKS_MS = 6000;
let resetAsked = 0;
function stopAsking() {
  clearTimeout(resetAsked);
  resetAsked = 0;
  const had = $("reset-ask").contains(document.activeElement);
  $("reset-ask").hidden = true;
  if (had) $("reset").focus();
}
$("reset").addEventListener("click", () => {
  if (!data) return;
  clearTimeout(resetAsked);
  shareNote("");
  const casts = eachSkill(everyBoss().flatMap((x) => x.boss.casts));
  const names = casts.filter((c) => c.renamed).length;
  const choices = casts.filter((c) => c.warn != null).length + casts.filter((c) => c.timer != null).length;
  if (!names && !choices) {
    stopAsking();
    shareNote("Nothing to reset: no cast is named or set");
    return;
  }
  $("reset-what").textContent = `This takes off ${plural(names, "name")} and ${plural(choices, "warning and timer choice")}, in all content. A copy is saved to the exports folder first. Your sounds stay.`;
  $("reset-ask").hidden = false;
  // (The keys go to what does nothing.)
  $("reset-keep").focus({ preventScroll: true });
  resetAsked = setTimeout(stopAsking, ASKS_MS);
});
$("reset-keep").addEventListener("click", stopAsking);
$("reset-sure").addEventListener("click", async () => {
  if (!resetAsked) return;
  stopAsking();
  try {
    const done = await invoke("reset_boss_casts");
    shareNote(`Reset ${plural(done.names, "name")} and ${plural(done.warns + done.timers, "choice")}. Your mapping as it was is in ${done.saved}`, "ok");
    editing = null;
    await load(true);
  } catch (e) {
    shareNote(String(e), "bad");
  }
});

// ---------------------------------------------------------------- what's shown

function markShow() {
  for (const b of document.querySelectorAll("#show [data-show]")) b.setAttribute("aria-checked", String(b.dataset.show === show));
}
function showOnly(what) {
  show = what;
  store("boss-casts-show", show);
  editing = null;
  startOver();
  draw(true);
}
for (const b of document.querySelectorAll("#show [data-show]")) b.addEventListener("click", () => showOnly(b.dataset.show));
$("kinds").addEventListener("change", () => {
  kind = $("kinds").value;
  store("boss-casts-kind", kind);
  editing = null;
  startOver();
  draw(true);
});
function searched() {
  query = $("search").value.trim().toLowerCase();
  try {
    sessionStorage.setItem(SEARCH_KEY, $("search").value);
  } catch {
    // Not remembered, then.
  }
  startOver();
  draw(true);
}
$("search").addEventListener("input", searched);
// Esc empties the search first (the field does that itself); only then is it the page's.
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("search").value) e.stopPropagation();
});
function emptySearch() {
  $("search").value = "";
  searched();
  $("search").focus();
}
$("search-clear").addEventListener("click", emptySearch);

markShow();
if (!document.hidden) load();
setInterval(() => {
  if (!document.hidden && editing === null) load();
}, POLL_MS);
// Shown again in the launcher: up to date at once. Left: a name being typed is kept, as
// Enter would, and it stops asking whether to reset.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    if (editing === null) load();
    return;
  }
  if (editing !== null) {
    const name = typed();
    if (name) invoke("rename_skill", name).catch(() => {});
    editing = null;
    draw(true);
  }
  if (resetAsked) stopAsking();
});
