// The inspect window: a character as the official Aion 2 character index shows them.
// Who they are, what they wear (each piece with its lines, the skills it raises, its
// stones), their stats, titles, Daevanion boards, pet, wings and skills.
//
// A look is asked for here and made by the app (inspect.rs): by a search (a name and a
// server), a click on one of your party, or the eye on a row of the meter's party view,
// which opens this window on them. Nothing is asked until then. The pieces' details come
// one at a time after the character, and fill in as they arrive.
//
// A piece with lines of its own gets a grade (the app's grades.rs): how close its lines
// come to what Korea's top players of the class carry on that slot, as kisk.app grades,
// from cielui.com's counts. Each line shows the share of them carrying it. The grades
// are against their PvE gear, their PvP gear or all of it: [pve] [pvp] [all], kept as a
// setting. Swapping asks the index nothing (the pieces are kept).
//
// Everything from the index is set with textContent, never innerHTML; images are only
// the addresses the app let through (NC's image hosts).

let setup = null;
let character = null;
// Each piece's detail by slot: what the index said, or { error }.
let pieces = {};
// The look in flight: a later one makes an earlier one's answers stale.
let asked = 0;
let busy = false;
let lastLook = null;
// How many of the class's top players the grades are counted over ({ mode, players }).
let against = null;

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

const grade = (g) => (g ? ` grade-${String(g).toLowerCase().replace(/[^a-z]/g, "")}` : "");

function image(url, className) {
  if (!url) return el("span", `${className} blank`);
  const img = el("img", className);
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  // One that doesn't load leaves its frame, not a broken picture.
  img.addEventListener("error", () => img.replaceWith(el("span", `${className} blank`)));
  return img;
}

function section(title, note) {
  const s = el("section", "in-sec");
  const h = el("h2", "in-head", title);
  if (note) h.append(el("span", "note", note));
  s.append(h);
  return s;
}

// ---------------------------------------------------------------- the search

function drawSearch() {
  const select = $("server");
  const now = Number(select.value) || (lastLook && lastLook.server) || setup.your_server || Number(stored("inspect-server")) || 0;
  select.replaceChildren();
  // Your own region first (the region of the server last looked at, or yours), then the rest.
  const mine = (setup.servers.find((s) => s.id === now) || {}).region;
  const groups = new Map();
  for (const s of setup.servers) {
    const key = `${s.region} · ${s.side}`;
    if (!groups.has(key)) groups.set(key, { region: s.region, list: [] });
    groups.get(key).list.push(s);
  }
  const ordered = [...groups.entries()].sort((a, b) => (b[1].region === mine) - (a[1].region === mine));
  if (!now) select.append(new Option("server…", ""));
  for (const [label, g] of ordered) {
    const og = document.createElement("optgroup");
    og.label = label;
    for (const s of g.list) og.append(new Option(s.name, String(s.id)));
    select.append(og);
  }
  if (now) select.value = String(now);

  const party = $("party");
  const others = setup.enabled ? setup.party : [];
  party.hidden = !others.length;
  party.replaceChildren();
  if (others.length) {
    party.append(el("span", "note", "your group"));
    for (const m of others) {
      const b = el("button", "in-chip", m.name);
      b.type = "button";
      b.title = `Look ${m.name} up`;
      b.addEventListener("click", () => look(m.name, m.server));
      party.append(b);
    }
  }
  for (const id of ["name", "server", "go"]) $(id).disabled = !setup.enabled;
  if (!setup.enabled) say("character lookups are off · settings → general → character lookups");
  else if (!character && !busy) say("look a character up by name, or click the eye on a row of the meter's party view");
}

function say(text) {
  const empty = $("empty");
  empty.hidden = !text;
  empty.textContent = text || "";
  $("view").hidden = !!text;
}

// `first`: the page's own load, which looks up whoever the window was opened on.
async function load(first) {
  setup = await invoke("inspect_setup").catch(() => null);
  if (!setup) return;
  if (!setup.enabled) {
    character = null;
    asked++;
  }
  drawSearch();
  const t = setup.target;
  if (first === true && t && setup.enabled && !lastLook) look(t.name, t.server);
}

// ---------------------------------------------------------------- a look

async function look(name, server, fresh = false) {
  name = String(name || "").trim();
  if (!name || !server) return;
  const mine = ++asked;
  busy = true;
  lastLook = { name, server };
  $("name").value = name;
  $("server").value = String(server);
  store("inspect-server", String(server));
  $("again").hidden = true;
  $("when").textContent = "";
  say(`looking ${name} up…`);
  let c;
  try {
    c = await invoke("inspect_lookup", { name, server, fresh });
  } catch (e) {
    if (mine !== asked) return;
    busy = false;
    character = null;
    say(String(e));
    return;
  }
  if (mine !== asked) return;
  busy = false;
  character = c;
  pieces = {};
  against = null;
  draw();
  loadAgainst(mine);
  await loadPieces(mine);
}

// The pieces' details, one after another (the app asks the index for one at a time; the
// ones it has already come at once, graded as now chosen).
async function loadPieces(mine) {
  const c = character;
  for (const p of c.gear) {
    let detail;
    try {
      detail = await invoke("inspect_piece", { key: c.key, server: c.server, slot: p.slot });
    } catch (e) {
      detail = { error: String(e) };
    }
    if (mine !== asked) return;
    pieces[p.slot] = detail;
    drawPiece(p);
    drawOverall();
  }
}

async function loadAgainst(mine) {
  const a = await invoke("inspect_against", { class: character.class }).catch(() => null);
  if (mine !== asked) return;
  against = a;
  drawGrading();
}

// ---------------------------------------------------------------- grades

const MODE_NAMES = { pve: "the PvE gear", pvp: "the PvP gear", all: "all the gear" };
const pct = (share) => `${Math.round(share * 100)}%`;
const gradeClass = (letter) => ` g-${letter.toLowerCase().replace("+", "plus")}`;
function letterOf(score) {
  const found = setup.grades.letters.find(([least]) => score >= least);
  return found ? found[1] : "D";
}

function badge(grade, title) {
  const b = el("span", "in-grade" + gradeClass(grade.letter));
  b.append(el("span", "in-grade-letter", grade.letter), el("span", "in-grade-score", String(Math.round(grade.score))));
  b.title = title;
  return b;
}

// The line over the columns: whose gear the grades are against, and the switch.
function drawGrading() {
  const g = setup.grades;
  const box = $("grading");
  box.hidden = !g.available || !character;
  if (box.hidden) return;
  $("against").textContent = against
    ? `gear grades: against ${MODE_NAMES[g.mode]} of ${against.players.toLocaleString("en-US")} top ${character.class}s in Korea`
    : `gear grades: no counts for ${character.class || "this class"}`;
  const tabs = $("modes");
  tabs.replaceChildren();
  for (const m of g.modes) {
    const b = el("button", "", `[${m}]`);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(m === g.mode));
    b.title = `Grade each piece against ${MODE_NAMES[m]} of the class's top players`;
    b.addEventListener("click", () => setMode(m));
    tabs.append(b);
  }
}

// The switch saves the choice; the app says so back (as it does when the settings window
// changes it), and the pieces are graded again.
function setMode(mode) {
  if (mode !== setup.grades.mode) invoke("set_inspect_grades", { mode }).catch(() => {});
}

async function modeChanged(mode) {
  if (!setup || mode === setup.grades.mode) return;
  setup.grades.mode = mode;
  if (!character) return;
  const mine = ++asked;
  drawGrading();
  loadAgainst(mine);
  await loadPieces(mine);
}

// Their gear in a word: the graded pieces' scores, averaged.
function drawOverall() {
  const slot = $("overall");
  if (!slot) return;
  // The Arcana are left out: theirs is a stand-in of our own, not the same measure.
  const worn = character.gear.filter((p) => p.group !== "arcana");
  const graded = worn.map((p) => pieces[p.slot]).filter((d) => d && d.grade);
  slot.replaceChildren();
  if (!graded.length) return;
  const score = graded.reduce((s, d) => s + d.grade.score, 0) / graded.length;
  const count = {};
  for (const d of graded) count[d.grade.letter] = (count[d.grade.letter] || 0) + 1;
  const spread = setup.grades.letters.map(([, l]) => (count[l] ? `${count[l]} × ${l}` : "")).filter(Boolean).join(" · ");
  slot.append(el("span", "stat-tag", "gear"), badge({ score, letter: letterOf(score) }, `The graded pieces' scores, averaged (${graded.length} pieces: weapons, armour, necklace, earrings and rings)\n${spread}\nThe Arcana have grades of their own, not counted here`));
}

// ---------------------------------------------------------------- the character

function draw() {
  const c = character;
  say("");
  $("again").hidden = false;
  const at = new Date(c.fetched_ms);
  $("when").textContent = `as of ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  const who = $("who");
  who.replaceChildren();
  const text = el("div", "in-who-text");
  if (c.title) text.append(el("span", "in-title" + grade(c.title_grade), `[${c.title}]`));
  text.append(el("span", "in-name", c.name));
  text.append(el("span", "in-sub", [c.class, c.level ? `level ${c.level}` : "", c.race, [c.server_name, c.region].filter(Boolean).join(" · ")].filter(Boolean).join(" · ")));
  const nums = el("div", "in-nums");
  const num = (label, value, title) => {
    const n = el("span", "in-num");
    n.append(el("span", "stat-tag", label), value);
    n.title = title;
    return n;
  };
  if (c.combat_power) nums.append(num("cp", c.combat_power.toLocaleString("en-US"), "Combat power"));
  if (c.gear_score) nums.append(num("gs", c.gear_score.toLocaleString("en-US"), "Gear score"));
  const overall = el("span", "in-num");
  overall.id = "overall";
  nums.append(overall);
  who.append(image(c.portrait, "in-portrait"), text, nums);
  drawGrading();
  const g = setup.grades;
  $("credit").textContent = g.available ? ` · grades: as kisk.app grades, from cielui.com's counts of Korea's top players (${g.taken})` : "";

  const gear = $("gear");
  gear.replaceChildren();
  // A group of pieces as cards (none: no section).
  const cardsOf = (key, title) => {
    const list = c.gear.filter((p) => p.group === key);
    if (!list.length) return [];
    const s = section(title);
    const cards = el("div", "in-cards");
    for (const p of list) cards.append(card(p));
    s.append(cards);
    return [s];
  };
  for (const key of ["weapons", "armour", "accessories", "other"]) gear.append(...cardsOf(key, key));
  if (!c.gear.length) gear.append(el("p", "note", "nothing worn, as far as the index says"));

  // The Arcana go under the rest: the left column is long enough with twenty pieces.
  const rest = $("rest");
  rest.replaceChildren();
  rest.append(statsSection(c), titlesSection(c), boardsSection(c), companionsSection(c), ...skillSections(c), ...cardsOf("arcana", "arcana"));
  $("view").scrollTop = 0;
}

// A piece's card: its icon in its grade's colour, enchant and name, then its lines once
// they've come.
function card(p) {
  const li = el("article", "in-card" + grade(p.grade));
  li.dataset.slot = String(p.slot);
  const head = el("div", "in-card-head");
  const title = el("div", "in-card-title");
  const name = el("span", "in-card-name");
  if (p.enchant) name.append(el("span", "in-plus", `+${p.enchant} `));
  name.append(p.name);
  title.append(name);
  if (p.exceed) {
    const ex = el("span", "in-exceed", `◆${p.exceed}`);
    ex.title = `Exceeded ${p.exceed} times`;
    title.append(ex);
  }
  const sub = el("div", "in-card-sub", p.label);
  const words = el("div", "in-card-words");
  words.append(title, sub);
  head.append(image(p.icon, "in-icon"), words);
  const body = el("div", "in-card-body");
  body.append(el("span", "note", "…"));
  li.append(head, body);
  li.title = [p.grade, p.label].filter(Boolean).join(" ");
  return li;
}

function pair(name, value) {
  const s = el("span", "in-pair");
  s.append(el("span", "in-pair-name", name));
  if (value) s.append(" ", el("span", "in-pair-value", value));
  return s;
}

// A line of a graded piece: after it, the share of the class's top players who carry it
// on this slot (a dash under the eight most carried, which counts as nothing).
function gradedPair(name, value, part, slotLabel, skill) {
  const s = pair(name, value);
  if (!part) return s;
  const who = `top ${character.class}s`;
  if (slotLabel === "arcana") {
    s.append(" ", el("span", "in-share" + (part.share >= 0.75 ? " high" : part.share >= 0.25 ? " mid" : " low"), part.share > 0 ? pct(part.share) : "–"));
    s.title = part.share > 0 ? `${pct(part.share)} of ${who} carry ${name} on their gear (on the slot that carries it most)\nCounts that share times its level` : `${who} don't carry ${name} on their gear: it counts as nothing`;
    return s;
  }
  const share = el("span", "in-share" + (part.share >= 0.75 ? " high" : part.share >= 0.25 ? " mid" : " low"), part.share > 0 ? pct(part.share) : "–");
  s.append(" ", share);
  s.title =
    part.share > 0
      ? `${pct(part.share)} of ${who} carry ${name} on their ${slotLabel}` + (skill ? "" : `\nThis roll is ${pct(part.of_largest)} of the largest the slot has`) + `\nCounts ${(part.share * part.of_largest * 100).toFixed(0)} toward the piece`
      : `${name} isn't among the eight ${skill ? "skills" : "lines"} ${who} carry most on their ${slotLabel}: it counts as nothing`;
  return s;
}

function row(label, kids, className) {
  const r = el("div", "in-row" + (className ? ` ${className}` : ""));
  r.append(el("span", "in-row-label", label));
  const v = el("span", "in-row-values");
  v.append(...kids);
  r.append(v);
  return r;
}

function drawPiece(p) {
  const li = $("view").querySelector(`.in-card[data-slot="${p.slot}"]`);
  if (!li) return;
  const d = pieces[p.slot];
  const body = li.querySelector(".in-card-body");
  body.replaceChildren();
  if (!d || d.error) {
    body.append(el("span", "note", d ? d.error : "…"));
    return;
  }
  // What kind of weapon it is (a slot of armour says it already), and the item's level.
  const sub = [p.label, p.group === "weapons" ? d.category : "", d.level ? `level ${d.level}` : ""].filter(Boolean);
  // How far its lines are bound, only when it has lines to bind and they aren't all.
  if ((d.lines.length || d.skills.length) && d.soul_bind && Number(d.soul_bind) < 100) sub.push(`bound ${d.soul_bind}%`);
  li.querySelector(".in-card-sub").textContent = sub.join(" · ");
  const tip = [`${p.grade} ${d.category || p.label}`.trim()];
  if (d.max_enchant) tip.push(`enchant ${p.enchant}/${d.max_enchant}` + (d.max_exceed ? ` · exceed ${p.exceed}/${d.max_exceed}` : ""));
  if (d.main.length) tip.push("", ...d.main.map((m) => `${m.name} ${m.value}${m.extra ? ` (+${m.extra})` : ""}`));
  li.title = tip.join("\n");
  const title = li.querySelector(".in-card-title");
  for (const old of title.querySelectorAll(".in-grade")) old.remove();
  if (d.grade && p.group === "arcana")
    title.append(
      badge(
        d.grade,
        `Grade ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100 (our own estimate, not kisk's Arcana grade)\nEach skill counts how widely top ${character.class}s carry it on their gear, times its level\n100 is their four most carried skills, with every enchant on the first`,
      ),
    );
  else if (d.grade) title.append(badge(d.grade, `Grade ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100: its lines against the best ${p.label} top ${character.class}s could wear\n(100 is the lines they carry most, all at the largest roll)`));

  if (d.lines.length) body.append(row("lines", d.lines.map((l) => gradedPair(l.name, l.value, d.grade && l.part, p.label, false))));
  if (d.skills.length) body.append(row("skills", d.skills.map((s) => gradedPair(s.name, `+${s.level}`, d.grade && s.part, p.label, true))));
  // An Arcana, a rune, an amulet, a belt: no lines of its own, so what it gives.
  if (!d.lines.length && !d.skills.length && d.main.length) body.append(row("gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value))));
  else if (p.group === "arcana" && d.main.length) body.append(row("gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value))));
  if (d.stones.length) {
    const stones = d.stones.map((s) => {
      const e = pair(s.name, s.value);
      e.className += grade(s.grade) + " in-stone";
      e.title = s.grade;
      return e;
    });
    body.append(row("stones", stones, "faint"));
  }
  for (const t of d.theostones) {
    const e = el("span", "in-pair" + grade(t.grade) + " in-stone", t.name.replace(/^Theostone:\s*/, ""));
    e.title = t.text;
    body.append(row("theostone", [e], "faint"));
  }
  if (d.set) {
    const e = el("span", "in-pair", `${d.set.name} (${d.set.worn})`);
    e.title = d.set.bonuses.map((b) => `${b.pieces} pieces: ${b.text}`).join("\n");
    body.append(row("set", [e], "faint"));
  }
  if (!body.children.length) body.append(el("span", "note", "nothing on it"));
}

function statsSection(c) {
  const s = section("stats");
  const main = el("div", "in-stats");
  for (const st of c.stats.filter((x) => x.kind === "main")) {
    const t = el("div", "in-stat");
    t.append(el("span", "in-stat-value", String(st.value)), el("span", "in-stat-name", st.name));
    t.title = st.effects.join("\n");
    main.append(t);
  }
  s.append(main);
  const divine = c.stats.filter((x) => x.kind === "divine");
  if (divine.length) {
    const list = el("div", "in-divine");
    for (const st of divine) {
      const r = el("div", "in-kv");
      r.append(el("span", "in-kv-name", st.name), el("span", "in-kv-value", String(st.value)));
      r.title = st.effects.join("\n");
      list.append(r);
    }
    s.append(list);
  }
  return s;
}

function titlesSection(c) {
  const s = section("titles", c.titles.total ? `${c.titles.owned}/${c.titles.total}` : "");
  for (const t of c.titles.worn) {
    const r = el("div", "in-title-row");
    const head = el("div", "in-title-head");
    head.append(el("span", "in-row-label", t.category), el("span", "in-title-name" + grade(t.grade), t.name), el("span", "note", t.total ? `${t.owned}/${t.total}` : ""));
    r.append(head);
    if (t.effects.length) {
      // A cell an effect, on the same columns for every title.
      const effects = el("div", "in-title-effects");
      for (const e of t.effects) {
        const cell = el("span", "in-effect", e);
        cell.title = e;
        effects.append(cell);
      }
      r.append(effects);
    }
    s.append(r);
  }
  if (!c.titles.worn.length) s.append(el("p", "note", "none worn"));
  return s;
}

function boardsSection(c) {
  const s = section("daevanion");
  const list = el("div", "in-boards");
  for (const b of c.boards) {
    const r = el("div", "in-board");
    const bar = el("span", "in-board-bar");
    bar.style.setProperty("--pct", `${b.total ? Math.min(100, (b.open / b.total) * 100).toFixed(1) : 0}%`);
    r.append(el("span", "in-kv-name", b.name), bar, el("span", "in-kv-value", `${b.open}/${b.total}`));
    list.append(r);
  }
  if (!c.boards.length) list.append(el("p", "note", "none open"));
  s.append(list);
  return s;
}

function companionsSection(c) {
  const s = section("pet & wings");
  const line = (icon, name, note, g) => {
    const r = el("div", "in-comp");
    r.append(image(icon, "in-icon small"), el("span", "in-comp-name" + grade(g), name), el("span", "note", note));
    return r;
  };
  if (c.pet) s.append(line(c.pet.icon, c.pet.name, c.pet.level ? `level ${c.pet.level}` : ""));
  if (c.wings) s.append(line(c.wings.icon, (c.wings.enchant ? `+${c.wings.enchant} ` : "") + c.wings.name, "wings", c.wings.grade));
  if (!c.pet && !c.wings) s.append(el("p", "note", "none out"));
  return s;
}

function skillSections(c) {
  const out = [];
  for (const [key, title] of [
    ["active", "skills"],
    ["passive", "passives"],
    ["stigma", "stigma"],
  ]) {
    const list = c.skills.filter((sk) => sk.group === key);
    if (!list.length) continue;
    // The ones on their bars first, then by level.
    list.sort((a, b) => b.equipped - a.equipped || b.level - a.level);
    const s = section(title, String(list.length));
    const grid = el("div", "in-skills");
    for (const sk of list) {
      const chip = el("div", "in-skill" + (sk.equipped || key === "passive" ? "" : " off"));
      chip.append(image(sk.icon, "in-icon small"), el("span", "in-skill-name", sk.name), el("span", "in-skill-level", String(sk.level)));
      chip.title = `${sk.name} · level ${sk.level}` + (key !== "passive" && !sk.equipped ? " · not on their bars" : "");
      grid.append(chip);
    }
    s.append(grid);
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- wiring

$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  look($("name").value, Number($("server").value));
});
$("again").addEventListener("click", () => {
  if (lastLook) look(lastLook.name, lastLook.server, true);
});
tauri.event.listen("inspect-select", (e) => {
  if (e.payload) look(e.payload.name, e.payload.server);
});
tauri.event.listen("inspect-changed", () => load(false));
tauri.event.listen("inspect-grades", (e) => modeChanged(e.payload));
// Your group may have changed since the window was last up.
window.addEventListener("focus", () => {
  invoke("inspect_setup")
    .then((s) => {
      setup = s;
      drawSearch();
    })
    .catch(() => {});
});

load(true);
