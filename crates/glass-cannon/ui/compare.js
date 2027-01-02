// The inspect page's Compare tab: the character looked up (A) beside another (B).
//
// B is looked up as anyone is (the official character index, on your click), and the two
// are set side by side from what the window already reads of a character: combat power
// and gear score, each slot's piece, the Daevanion boards, attributes and skills. Nothing
// is asked that a look at B wouldn't ask, and B is only ever looked up on a click, or as
// you come back to a comparison the launcher had let go.
//
// Loaded before inspect.js, whose helpers and state (el, $, invoke, character, pieces…)
// it uses when called: it only declares things here.

// The other character, their pieces as they come (by slot), and the look in flight.
let other = null;
let otherPieces = {};
let otherAsked = 0;
let otherBusy = "";
let otherError = "";
// It's the one compared who's being asked for again: they stay up meanwhile.
let otherAgain = false;
// The slots opened to their pieces' lines.
const cmpOpen = new Set();
let cmpQueued = false;
// Someone else is being picked, with two of them on show.
let cmpPicking = false;

const cmpNum = (n) => Number(n || 0).toLocaleString("en-US");
const cmpSame = (a, b) => a && b && a.server === b.server && a.name.toLowerCase() === b.name.toLowerCase();
// Two of them are on show.
const comparing = () => !!(character && other && !cmpSame(other, character));
const otherDone = () => {
  otherBusy = "";
  otherAgain = false;
};

// Looks B up and reads their pieces (a few at a time, as a look does).
async function compareWith(name, server, fresh = false) {
  name = String(name || "").trim();
  if (!name || !server || !setup || !setup.enabled) return;
  const mine = ++otherAsked;
  otherBusy = name;
  otherAgain = comparing() && cmpSame({ name, server: Number(server) }, other);
  otherError = "";
  drawCompare();
  let c;
  try {
    c = await invoke("inspect_lookup", { name, server, fresh }, { wanted: () => mine === otherAsked });
  } catch (e) {
    if (mine !== otherAsked) return;
    otherDone();
    otherError = String(e);
    drawCompare();
    return;
  }
  // (Its pictures come from the index too: not for a page that was left.)
  await seen();
  if (mine !== otherAsked) return;
  otherDone();
  other = c;
  otherPieces = {};
  cmpOpen.clear();
  cmpPicking = false;
  // The name typed is who's now shown: the box is free for the next.
  if (cmpForm && cmpForm.name.value.trim().toLowerCase() === name.toLowerCase()) cmpForm.name.value = "";
  drawCompare();
  await readPieces(
    c,
    () => mine === otherAsked,
    (p, detail) => {
      otherPieces[p.slot] = detail;
      compareRefresh();
    },
  );
}

function compareClear() {
  otherAsked++;
  other = null;
  otherPieces = {};
  otherDone();
  otherError = "";
  cmpPicking = false;
  cmpOpen.clear();
  drawCompare();
}

// A becomes B and B is looked up as A (their pieces are kept by the app, so it's quick).
function compareSwap() {
  if (!other || !character) return;
  tookStep();
  const was = character;
  const had = pieces;
  const to = other;
  otherAsked++;
  // (What was being asked for of the other is dropped with that.)
  otherDone();
  otherError = "";
  cmpPicking = false;
  other = was;
  otherPieces = had;
  cmpOpen.clear();
  look(to.name, to.server, false, true);
}

// Something a comparison shows changed (a piece came in): draw again, once a frame (and not
// under what's being pressed).
function compareRefresh() {
  if (cmpQueued || typeof tab === "undefined" || tab !== "compare") return;
  cmpQueued = true;
  requestAnimationFrame(() => {
    cmpQueued = false;
    GCKit.redraw(drawCompare);
  });
}

// ---------------------------------------------------------------- what's compared

// Which of two pieces of a slot is ahead: by item level when both are read and differ,
// else by enchant and exceed together. 1 for A, -1 for B, 0 for neither.
function cmpPieceAhead(pa, da, pb, db) {
  if (!pa || !pb) return { side: pa ? 1 : pb ? -1 : 0, why: pa || pb ? "nothing worn against it" : "" };
  const la = da && !da.error ? da.level : 0;
  const lb = db && !db.error ? db.level : 0;
  if (la && lb && la !== lb) return { side: Math.sign(la - lb), why: `item level ${la} against ${lb}` };
  const ea = pa.enchant + pa.exceed;
  const eb = pb.enchant + pb.exceed;
  const plus = (p) => `+${p.enchant}` + (p.exceed ? ` exceed ${p.exceed}` : "");
  return { side: Math.sign(ea - eb), why: ea === eb ? "" : `${plus(pa)} against ${plus(pb)}` };
}

// The slots either wears, A's order first.
function cmpSlots(a, b) {
  const rows = a.gear.map((p) => ({ slot: p.slot, label: p.label, group: p.group, a: p, b: b.gear.find((q) => q.slot === p.slot) || null }));
  for (const q of b.gear) if (!rows.some((r) => r.slot === q.slot)) rows.push({ slot: q.slot, label: q.label, group: q.group, a: null, b: q });
  for (const r of rows) r.ahead = cmpPieceAhead(r.a, r.a && pieces[r.slot], r.b, r.b && otherPieces[r.slot]);
  return rows;
}

// Two lists matched by a key: [{ key, a, b }], A's order first.
function cmpPairs(listA, listB, key) {
  const rows = listA.map((x) => ({ key: key(x), a: x, b: listB.find((y) => key(y) === key(x)) || null }));
  for (const y of listB) if (!rows.some((r) => r.key === key(y))) rows.push({ key: key(y), a: null, b: y });
  return rows;
}

function cmpSummary(a, b) {
  const slots = cmpSlots(a, b);
  const stats = cmpPairs(a.stats, b.stats, (s) => s.name);
  const skills = cmpPairs(a.skills, b.skills, (s) => s.id);
  const boards = cmpPairs(a.boards, b.boards, (x) => x.name);
  const count = (rows, value) => [rows.filter((r) => value(r.a) > value(r.b)).length, rows.filter((r) => value(r.b) > value(r.a)).length];
  const nodes = (c) => c.boards.reduce((n, x) => n + x.open, 0);
  const [statsA, statsB] = count(stats, (s) => (s ? s.value : 0));
  const [skillsA, skillsB] = count(skills, (s) => (s ? s.level : 0));
  return {
    slots,
    stats,
    skills,
    boards,
    tiles: [
      { label: "Combat power", a: a.combat_power, b: b.combat_power },
      { label: "Gear score", a: a.gear_score, b: b.gear_score },
      { label: "Slots ahead", a: slots.filter((r) => r.ahead.side > 0).length, b: slots.filter((r) => r.ahead.side < 0).length, title: "Slots where their piece is ahead: by item level, else by enchant and exceed" },
      { label: "Daevanion nodes", a: nodes(a), b: nodes(b), title: "Nodes open on all their boards" },
      { label: "Attributes higher", a: statsA, b: statsB, title: "Attributes in which they're higher" },
      { label: "Skills higher", a: skillsA, b: skillsB, title: "Skills at a higher level (one the other doesn't have counts)" },
    ],
  };
}

// The gaps that stand out, a list for each of the two: the attributes, boards and skills
// where they're ahead, the widest for their size first. A few of each kind at most, so one
// kind doesn't fill a list.
function cmpGaps(s, most) {
  const out = [];
  const add = (kind, name, a, b, unit, detail) => {
    if (a === b) return;
    out.push({ kind, name, a, b, unit, detail, side: Math.sign(a - b), weight: Math.abs(a - b) / Math.max(a, b, 1), gap: Math.abs(a - b) });
  };
  for (const r of s.stats) {
    const ahead = (r.a ? r.a.value : 0) >= (r.b ? r.b.value : 0) ? r.a : r.b;
    add("Attribute", r.key, r.a ? r.a.value : 0, r.b ? r.b.value : 0, "", ahead && ahead.effects.length ? ahead.effects.join(", ") : "");
  }
  for (const r of s.boards) add("Board", `${r.key} board`, r.a ? r.a.open : 0, r.b ? r.b.open : 0, "node", "");
  for (const r of s.skills) add("Skill", (r.a || r.b).name || "Unnamed", r.a ? r.a.level : 0, r.b ? r.b.level : 0, "level", "");
  const of = (side) => {
    const kept = [];
    for (const kind of ["Attribute", "Board", "Skill"]) kept.push(...out.filter((x) => x.side === side && x.kind === kind).sort((x, y) => y.weight - x.weight || y.gap - x.gap).slice(0, kind === "Board" ? 2 : 3));
    return kept.sort((x, y) => y.weight - x.weight || y.gap - x.gap).slice(0, most);
  };
  return { a: of(1), b: of(-1) };
}

// A character's gear in a word, as the sheet's own (drawOverall): their graded pieces'
// scores, averaged, the Arcana left out. None until a piece of theirs is graded.
function cmpOverall(c, got) {
  const graded = c.gear.filter((p) => p.group !== "arcana").map((p) => got[p.slot]).filter((d) => d && !d.error && d.grade);
  if (!graded.length) return null;
  const score = graded.reduce((n, d) => n + d.grade.score, 0) / graded.length;
  return { score, letter: letterOf(score), pieces: graded.length };
}

// The compared character's pieces again, graded as now chosen (the app has them: nothing
// is asked of anyone). Without this they kept the grades of the system they were read
// under, beside the other's in the new one.
function compareRegrade() {
  if (!other) return;
  const mine = ++otherAsked;
  // (A look in flight is dropped with that, so nothing's to go on saying it's being made.)
  otherDone();
  readPieces(
    other,
    () => mine === otherAsked,
    (p, detail) => {
      otherPieces[p.slot] = detail;
      compareRefresh();
    },
  );
}

// ---------------------------------------------------------------- drawing
//
// Everything is the same way round: A on the left in one colour, B on the right in the
// other, what's compared named down the middle, and a bar for each from the middle
// outwards. The one ahead has the brighter number and the full-strength bar.

// Only what differs shows (the switch over the lists); kept for next time.
let cmpDiffOnly = null;
// Which of its parts shows; a wide window shows them two at a time.
let cmpView = chosenView();
function chosenView() {
  try {
    return sessionStorage.getItem("inspect-compare-view") || "summary";
  } catch {
    return "summary";
  }
}

function cmpSide(side) {
  return el("span", "cmp-side " + (side > 0 ? "a" : side < 0 ? "b" : "even"), side > 0 ? "A" : side < 0 ? "B" : "=");
}

// One thing compared. `o`: label (text, or a node), a and b (the numbers: who's ahead, and
// the bars), textA and textB (what's written: text or a node), max (what a full bar is:
// the larger of the two when it isn't said), delta (a line under the label), tip, big.
function cmpDuel(o) {
  const side = Math.sign(o.a - o.b);
  const max = Math.max(o.max || 0, o.a, o.b, 1);
  const row = el("div", "cmp-duel" + (side ? "" : " same") + (o.big ? " big" : ""));
  const value = (what, who, ahead) => {
    const v = el("span", `cmp-v gk-num ${who}` + (ahead ? " ahead" : ""));
    v.append(what);
    return v;
  };
  const bar = (n, who, ahead) => {
    const track = el("span", `cmp-track ${who}` + (ahead ? " ahead" : ""));
    const fill = el("span", "cmp-fill");
    fill.style.width = `${Math.round((n / max) * 100)}%`;
    track.append(fill);
    return track;
  };
  const what = el("span", "cmp-what");
  what.append(typeof o.label === "string" ? cut(o.label, "cmp-what-name", o.tip ? `${o.label}\n${o.tip}` : o.label) : o.label);
  if (o.delta) {
    const by = el("span", "cmp-delta " + (side > 0 ? "a" : side < 0 ? "b" : "even"));
    if (side > 0) by.append(GCKit.icon("left", "small"), o.delta);
    else if (side < 0) by.append(o.delta, GCKit.icon("right", "small"));
    else by.append("Even");
    what.append(by);
  }
  row.append(value(o.textA, "a", side > 0), bar(o.a, "a", side > 0), what, bar(o.b, "b", side < 0), value(o.textB, "b", side < 0));
  if (o.tip) row.title = o.tip;
  return row;
}

// A list of duels; with only the differences wanted and none to show, it says so.
function cmpDuels(rows, extra) {
  const list = el("div", "cmp-duels" + (extra ? ` ${extra}` : ""));
  list.append(...rows);
  if (cmpDiffOnly && !rows.some((r) => !r.classList.contains("same"))) list.append(el("p", "gk-note cmp-none", "No difference"));
  return list;
}

// The name and server to compare with: { form, name, server, go, head, chips, said }. Made
// once and left in the page through every redraw (a piece arriving draws the tab again): made
// anew each time, the box lost what was being typed in it, and the caret.
let cmpForm = null;

function cmpPicker() {
  if (!cmpForm) {
    const form = el("form", "cmp-pick");
    form.autocomplete = "off";
    const field = el("label", "gk-search ip-name");
    const name = el("input");
    name.type = "search";
    name.placeholder = "Compare with…";
    name.title = "Another character's exact name";
    name.setAttribute("aria-label", "Name to compare with");
    name.maxLength = 32;
    name.spellcheck = false;
    field.append(GCKit.icon("search"), name);
    const server = $("server").cloneNode(true);
    server.removeAttribute("id");
    server.className = "gk-select ip-server";
    server.title = "Their server";
    server.value = String((other && other.server) || (character && character.server) || $("server").value);
    const go = el("button", "gk-btn", "Compare");
    go.type = "submit";
    form.append(field, server, go);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      compareWith(name.value, Number(server.value));
    });
    const head = el("h2", "gk-title");
    const chips = el("div", "gk-chips cmp-chips");
    const said = el("p", "gk-text cmp-say");
    said.setAttribute("role", "status");
    $("cmp-picker").append(head, form, chips, said);
    cmpForm = { form, name, server, go, head, chips, said };
  }
  const { name, server, go, head, chips } = cmpForm;
  for (const e of [name, server, go]) e.disabled = !setup.enabled;
  head.textContent = `Compare ${character.name} with`;
  head.title = head.textContent;
  // Your group and your favourites, a click each (not the character already shown).
  const seen = [];
  GCKit.keep(chips, () => {
    chips.replaceChildren();
    for (const t of [...(setup.party || []), ...[...(setup.favourites || [])].reverse()]) {
      if (cmpSame(t, character) || seen.some((s) => cmpSame(s, t))) continue;
      seen.push(t);
      const b = nameChip(t, `Compare with ${t.name}`, () => compareWith(t.name, t.server));
      if (cmpSame(t, other)) b.setAttribute("aria-pressed", "true");
      chips.append(b);
    }
  });
  chips.hidden = !chips.children.length;
}

function cmpWho(c, side, said) {
  const who = el("div", "cmp-who " + side);
  const text = el("div", "cmp-who-text");
  const name = el("div", "cmp-name");
  name.append(cmpSide(side === "a" ? 1 : -1), cut(c.name, "cmp-name-text"));
  const sub = [[classWord(c.class), c.level || ""].filter(Boolean).join(" "), c.legion].filter(Boolean).join(", ");
  text.append(name, cut(sub, "gk-note"), cut(said, "cmp-tally"));
  who.append(image(c.portrait, "gk-face in-portrait cmp-face", c.name), text);
  return who;
}

// The picker over two of them is open: for someone else, or for what went wrong with one.
const pickerOpen = () => cmpPicking || !!otherError;
function pickerShut() {
  cmpPicking = false;
  otherError = "";
  drawCompare();
}

// The two of them, and the count: each thing compared a duel, the totals first.
function cmpHead(a, b, s) {
  const rows = s.tiles.map((t) => ({ big: true, label: t.label, a: t.a, b: t.b, textA: cmpNum(t.a), textB: cmpNum(t.b), delta: `+${cmpNum(Math.abs(t.a - t.b))}`, tip: t.title }));
  // Their gear's grade, once pieces of both are graded: after the gear score.
  const [ga, gb] = [cmpOverall(a, pieces), cmpOverall(b, otherPieces)];
  if (ga && gb) {
    const tip = (c, g) => `${c.name}: ${g.pieces} graded pieces, averaged`;
    rows.splice(2, 0, { big: true, label: "Gear grade", a: Math.round(ga.score), b: Math.round(gb.score), textA: badge(ga, tip(a, ga)), textB: badge(gb, tip(b, gb)), delta: `+${Math.abs(Math.round(ga.score) - Math.round(gb.score))}`, tip: "Each one's graded pieces' scores, averaged (the Arcana left out), graded as chosen above" });
  }
  const wins = (side) => rows.filter((r) => Math.sign(r.a - r.b) === side).length;
  const names = el("div", "cmp-names");
  const ahead = (side) => `Ahead in ${wins(side)} of ${rows.length}`;
  names.append(cmpWho(a, "a", ahead(1)), cmpWho(b, "b", otherAgain ? "Asking again…" : ahead(-1)));
  const tools = el("div", "gk-foot cmp-tools");
  const tool = (key, sign, text, title, act) => {
    const t = button("gk-btn small" + (text ? "" : " square quiet"), "", title);
    t.dataset.key = key;
    t.append(GCKit.icon(sign, "small"));
    if (text) t.append(el("span", "", text));
    else t.setAttribute("aria-label", title);
    t.addEventListener("click", act);
    return t;
  };
  const someone = tool("someone", "search", "Someone else", `Set ${a.name} beside another character`, () => {
    if (pickerOpen()) return pickerShut();
    cmpPicking = true;
    drawCompare();
    cmpForm.name.focus();
  });
  someone.setAttribute("aria-expanded", String(pickerOpen()));
  const end = el("span", "end");
  const again = tool("again", "again", "", `Ask the index for ${b.name} again`, () => {
    if (!otherAgain) compareWith(b.name, b.server, true);
  });
  // (Not disabled: the keys would be lost with it.)
  if (otherAgain) again.setAttribute("aria-disabled", "true");
  end.append(again, tool("stop", "cross", "", "Stop comparing", compareClear));
  tools.append(tool("swap", "swap", "Swap", `Look ${b.name} up, with ${a.name} to compare`, compareSwap), someone, end);
  return [names, cmpDuels(rows.map(cmpDuel), "board"), tools];
}

// Where each is ahead by the most: a list a side, both numbers with it.
function cmpDifferences(s, a, b) {
  const sec = section("What sets them apart", "Where each is furthest ahead");
  const gaps = cmpGaps(s, 5);
  const t = el("div", "gk-rows cmp-gaps");
  const head = el("div", "gk-rhead");
  const letter = (side) => {
    const h = el("span", "gk-num");
    h.append(cmpSide(side));
    return h;
  };
  head.append(el("span", "", "What"), letter(1), letter(-1), el("span", "gk-num", "Ahead by"));
  t.append(head);
  for (const [side, c, rows] of [
    ["a", a, gaps.a],
    ["b", b, gaps.b],
  ]) {
    const over = el("div", "gk-r gk-group cmp-gap-head");
    const words = el("span", "gk-with");
    words.append(cmpSide(side === "a" ? 1 : -1), cut(`${c.name} ahead`, "who"));
    over.append(words);
    t.append(over);
    if (!rows.length) t.append(el("p", "gk-note cmp-none", "Nowhere that stands out"));
    for (const d of rows) {
      const row = el("div", "gk-r cmp-gap " + side);
      const title = [`${plainName(d.name)} (${d.kind === "Board" ? "Daevanion board" : d.kind.toLowerCase()})`, d.detail].filter(Boolean).join("\n");
      const name = statName(d.name);
      name.title = title;
      row.append(name, el("span", "gk-num" + (side === "a" ? " main" : ""), cmpNum(d.a)), el("span", "gk-num" + (side === "b" ? " main" : ""), cmpNum(d.b)), el("span", "gk-num cmp-gap-by", `+${cmpNum(d.gap)}${d.unit ? ` ${plural(d.gap, d.unit).replace(/^\S+ /, "")}` : ""}`));
      row.title = title;
      t.append(row);
    }
  }
  sec.append(t);
  return sec;
}

// A piece on one side of its slot's row: its picture (where there's room), enchant and name in
// its rarity's colour, and under it its gear grade once its lines are read, its level and how
// far it's exceeded.
function cmpPiece(p, d, side) {
  const cell = el("span", "cmp-piece " + side + (p ? grade(p.grade) : ""));
  if (!p) {
    cell.append(el("span", "gk-note cmp-item", "Nothing worn"));
    return cell;
  }
  const title = [`${called(p)}, ${p.grade}`, d && !d.error && d.level ? `Item level ${d.level}` : ""].filter(Boolean).join("\n");
  const words = el("span", "cmp-item");
  const name = cut("", "cmp-item-name", title);
  if (p.enchant) name.append(el("span", "in-plus", `+${p.enchant} `));
  name.append(called(p));
  const under = el("span", "cmp-item-under");
  const scale = ownScale(p);
  const of100 = p.group === "arcana" ? `, our own estimate\n100 is the best ${kindOf(p, d)} there can be${scale}` : "";
  if (d && !d.error && d.grade) under.append(badge(d.grade, `${of100 ? "Grade" : "Gear grade"} ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100${of100}`));
  const facts = [d && !d.error && d.level ? `Level ${d.level}` : "", p.exceed ? `exceed ${p.exceed}` : "", scale && d && d.grade ? `scored as a ${p.grade}` : ""].filter(Boolean).join(", ");
  if (facts) under.append(cut(facts, "gk-note"));
  if (!d) under.append(el("span", "gk-note", "…"));
  if (d && d.error) under.append(cut(sentence(d.error), "gk-note"));
  words.append(name, under);
  cell.append(image(p.icon, "gk-face in-icon", p.name), words);
  return cell;
}

// What a piece has, for the row opened: what every such piece gives, its own lines, the
// skills it raises and its stones.
function cmpPieceLines(p, d) {
  const box = el("div", "cmp-lines");
  if (!p) return box;
  if (!d) {
    box.append(el("span", "gk-note", "Reading it…"));
    return box;
  }
  if (d.error) {
    box.append(el("span", "gk-note", sentence(d.error)));
    return box;
  }
  const add = (label, kids) => {
    if (kids.length) box.append(row(label, kids));
  };
  add("Lines", d.lines.map((l) => pair(l.name, l.value)));
  add("Skills", d.skills.map((s) => pair(s.name, `+${s.level}`)));
  add("Gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value)));
  add("Stones", d.stones.map((s) => pair(s.name, s.value)));
  if (!box.children.length) box.append(el("span", "gk-note", "Nothing on it"));
  return box;
}

function cmpEquipment(s, a, b) {
  const waiting = b.gear.filter((p) => !otherPieces[p.slot]).length + a.gear.filter((p) => !pieces[p.slot]).length;
  const sec = section("Equipment", waiting ? `Reading their pieces, ${waiting} to go…` : "Click a slot for both pieces' lines");
  const list = el("div", "gk-rows cmp-slots");
  for (const r of s.slots) {
    const open = cmpOpen.has(r.slot);
    const line = button("cmp-slot-row");
    line.dataset.key = `slot-${r.slot}`;
    line.setAttribute("aria-expanded", String(open));
    const mid = el("span", "cmp-slot-mid");
    const lead = (side, sign) => {
      const l = el("span", `cmp-lead ${side}`);
      if ((side === "a" ? 1 : -1) === r.ahead.side) l.append(GCKit.icon(sign, "small"));
      return l;
    };
    mid.append(lead("a", "left"), el("span", "gk-cut", capital(r.label)), lead("b", "right"));
    line.append(cmpPiece(r.a, pieces[r.slot], "a"), mid, cmpPiece(r.b, otherPieces[r.slot], "b"));
    line.title = r.ahead.side ? `${r.ahead.side > 0 ? a.name : b.name} is ahead` + (r.ahead.why ? `: ${r.ahead.why}` : "") : "Level with each other";
    mid.title = line.title;
    line.addEventListener("click", () => {
      if (cmpOpen.has(r.slot)) cmpOpen.delete(r.slot);
      else cmpOpen.add(r.slot);
      drawCompare();
    });
    list.append(line);
    if (open) {
      const both = el("div", "cmp-both");
      both.append(cmpPieceLines(r.a, pieces[r.slot]), cmpPieceLines(r.b, otherPieces[r.slot]));
      list.append(both);
    }
  }
  sec.append(list);
  return sec;
}

function cmpDaevanion(s, a, b) {
  const total = (c) => c.boards.reduce((n, x) => n + x.open, 0);
  const sec = section("Daevanion", `Nodes open, ${cmpNum(total(a))} and ${cmpNum(total(b))} in all`);
  const of = (x) => (x ? `${x.open} of ${x.total}` : "–");
  sec.append(cmpDuels(s.boards.map((r) => cmpDuel({ label: r.key, a: r.a ? r.a.open : 0, b: r.b ? r.b.open : 0, max: Math.max(r.a ? r.a.total : 0, r.b ? r.b.total : 0), textA: of(r.a), textB: of(r.b) })), "wide"));
  return sec;
}

function cmpAttributes(s, a, b) {
  const sec = section("Attributes", "Rest on one for what it gives");
  const most = Math.max(1, ...s.stats.map((r) => Math.max(r.a ? r.a.value : 0, r.b ? r.b.value : 0)));
  sec.append(
    cmpDuels(
      s.stats.map((r) => {
        const tip = [r.a && r.a.effects.length ? `${a.name}: ${r.a.effects.join(", ")}` : "", r.b && r.b.effects.length ? `${b.name}: ${r.b.effects.join(", ")}` : ""].filter(Boolean).join("\n");
        const label = statName(r.key);
        label.className += " cmp-what-name";
        label.title = [plainName(r.key), tip].filter(Boolean).join("\n");
        return cmpDuel({ label, a: r.a ? r.a.value : 0, b: r.b ? r.b.value : 0, max: most, textA: r.a ? String(r.a.value) : "–", textB: r.b ? String(r.b.value) : "–", tip });
      }),
    ),
  );
  return sec;
}

function cmpSkills(s) {
  const out = [];
  const level = (x) => (x ? x.level : 0);
  for (const [key, title] of [
    ["active", "Skills"],
    ["passive", "Passives"],
    ["stigma", "Stigma"],
  ]) {
    const rows = s.skills.filter((r) => (r.a || r.b).group === key);
    if (!rows.length) continue;
    rows.sort((x, y) => Math.max(level(y.a), level(y.b)) - Math.max(level(x.a), level(x.b)));
    const differ = rows.filter((r) => level(r.a) !== level(r.b)).length;
    const most = Math.max(1, ...rows.map((r) => Math.max(level(r.a), level(r.b))));
    const sec = section(title, `Levels of ${rows.length}, ${differ} differ`);
    sec.append(
      cmpDuels(
        rows.map((r) => {
          const known = r.a || r.b;
          const label = el("span", "gk-with cmp-what-skill");
          label.append(image(known.icon, "gk-face", known.name), cut(known.name || "Unnamed", "cmp-what-name"));
          const lv = (x) => (x ? String(x.level) : "–");
          return cmpDuel({ label, a: level(r.a), b: level(r.b), max: most, textA: lv(r.a), textB: lv(r.b), tip: known.name });
        }),
        "skills",
      ),
    );
    out.push(sec);
  }
  return out;
}

function drawCompare() {
  const box = $("compare");
  if (!box || !setup) return;
  if (cmpDiffOnly === null) cmpDiffOnly = stored("inspect-cmp-diff") === "1";
  const two = comparing();
  // (With two of them on show, the head's own lines on the first give way.)
  document.body.classList.toggle("ip-two", two && tab === "compare");
  if (!character) return;
  cmpPicker();
  const said = otherBusy
    ? `Looking ${otherBusy} up…`
    : otherError
      ? sentence(otherError)
      : other && !two
        ? `That's ${character.name} too: pick someone else.`
        : two
          ? ""
          : "A name and server, or one of your group or favourites.";
  cmpForm.said.textContent = said;
  cmpForm.said.hidden = !said;
  $("cmp-picker").hidden = two && !pickerOpen() && (!otherBusy || otherAgain);
  box.classList.toggle("cmp-two", two);
  $("cmp-board").hidden = $("cmp-detail").hidden = !two;
  if (!two) return;
  const a = character;
  const b = other;
  const s = cmpSummary(a, b);
  const board = $("cmp-board");
  GCKit.keep(board, () => board.replaceChildren(...cmpHead(a, b, s)));
  $("cmp-detail").dataset.view = cmpView;
  pickView();
  $("cmp-diff").setAttribute("aria-checked", String(cmpDiffOnly));
  const list = $("cmp-list");
  const scroll = list.scrollTop;
  list.classList.toggle("cmp-diff-only", cmpDiffOnly);
  const part = (name, ...kids) => {
    const p = el("div", "cmp-part");
    p.dataset.part = name;
    p.append(...kids);
    return p;
  };
  GCKit.keep(list, () =>
    list.replaceChildren(
      part("summary", cmpDifferences(s, a, b)),
      part("equipment", cmpEquipment(s, a, b)),
      part("attributes", cmpAttributes(s, a, b), cmpDaevanion(s, a, b)),
      part("skills", ...cmpSkills(s)),
    ),
  );
  list.scrollTop = scroll;
}

// The choice that's picked, marked. A wide window has two choices for four (inspect.css): the
// one that stands for the one picked, where that isn't there.
const STANDS_FOR = { equipment: "summary", skills: "attributes" };
function pickView() {
  const box = $("cmp-views");
  const there = (view) => {
    const b = box.querySelector(`[data-value="${view}"]`);
    return !b.checkVisibility || b.checkVisibility();
  };
  const stands = STANDS_FOR[cmpView];
  GCKit.pick(box, stands && !there(cmpView) && there(stands) ? stands : cmpView);
}

// The choices over the lists (inspect.js, as it's made).
function compareWire() {
  // (The window made wide, or narrow again.)
  new ResizeObserver(() => pickView()).observe($("cmp-detail"));
  // Esc takes back the picker open over the two first (what's typed in it before that: see
  // inspect.js), and only then leaves the page.
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || tab !== "compare" || findOpen || !comparing() || !pickerOpen()) return;
      // (Someone new is being looked up: it stays open till they've come.)
      if (otherBusy && !otherAgain) return;
      const box = e.target.type === "search" ? e.target : null;
      if (box && box.value && !(lastLook && box.id === "name" && box.value === lastLook.name)) return;
      e.stopPropagation();
      e.preventDefault();
      const had = $("cmp-picker").contains(document.activeElement);
      pickerShut();
      if (had) $("cmp-board").querySelector('[data-key="someone"]').focus();
    },
    true,
  );
  for (const b of $("cmp-views").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      cmpView = b.dataset.value;
      choose("inspect-compare-view", cmpView);
      $("cmp-list").scrollTop = 0;
      drawCompare();
    });
  }
  $("cmp-diff").addEventListener("click", () => {
    cmpDiffOnly = !cmpDiffOnly;
    store("inspect-cmp-diff", cmpDiffOnly ? "1" : "");
    drawCompare();
  });
}
