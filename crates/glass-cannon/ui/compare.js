// The inspect window's [compare] tab: the character looked up (A) beside another (B).
//
// B is looked up as anyone is (the official character index, on your click), and the two
// are set side by side from what the window already reads of a character: combat power
// and gear score, each slot's piece, the Daevanion boards, attributes and skills. Nothing
// is asked that a look at B wouldn't ask, and B is only ever looked up on a click: who
// was compared with last is kept for the session, not looked up again by itself.
//
// Loaded before inspect.js, whose helpers and state (el, $, invoke, character, pieces…)
// it uses when called: it only declares things here.

// The other character, their pieces as they come (by slot), and the look in flight.
let other = null;
let otherPieces = {};
let otherAsked = 0;
let otherBusy = "";
let otherError = "";
// The slots opened to their pieces' lines.
const cmpOpen = new Set();
let cmpQueued = false;

const cmpNum = (n) => Number(n || 0).toLocaleString("en-US");
const cmpSame = (a, b) => a && b && a.server === b.server && a.name.toLowerCase() === b.name.toLowerCase();

// Looks B up and reads their pieces (a few at a time, as a look does).
async function compareWith(name, server, fresh = false) {
  name = String(name || "").trim();
  if (!name || !server || !setup || !setup.enabled) return;
  const mine = ++otherAsked;
  otherBusy = name;
  otherError = "";
  drawCompare();
  let c;
  try {
    c = await invoke("inspect_lookup", { name, server, fresh });
  } catch (e) {
    if (mine !== otherAsked) return;
    otherBusy = "";
    otherError = String(e);
    drawCompare();
    return;
  }
  if (mine !== otherAsked) return;
  otherBusy = "";
  other = c;
  otherPieces = {};
  cmpOpen.clear();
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
  otherBusy = otherError = "";
  cmpOpen.clear();
  drawCompare();
}

// A becomes B and B is looked up as A (their pieces are kept by the app, so it's quick).
function compareSwap() {
  if (!other || !character) return;
  const was = character;
  const had = pieces;
  const to = other;
  otherAsked++;
  other = was;
  otherPieces = had;
  cmpOpen.clear();
  look(to.name, to.server, false, true);
}

// Something a comparison shows changed (a piece came in): draw again, once a frame.
function compareRefresh() {
  if (cmpQueued || typeof tab === "undefined" || tab !== "compare") return;
  cmpQueued = true;
  requestAnimationFrame(() => {
    cmpQueued = false;
    drawCompare();
  });
}

// ---------------------------------------------------------------- what's compared

// Which of two pieces of a slot is ahead: by item level when both are read and differ,
// else by enchant and exceed together. 1 for A, -1 for B, 0 for neither.
function cmpPieceAhead(pa, da, pb, db) {
  if (!pa || !pb) return { side: pa ? 1 : pb ? -1 : 0, why: pa || pb ? "nothing worn against it" : "" };
  const la = da && !da.error ? da.level : 0;
  const lb = db && !db.error ? db.level : 0;
  if (la && lb && la !== lb) return { side: Math.sign(la - lb), why: `item level ${la} vs ${lb}` };
  const ea = pa.enchant + pa.exceed;
  const eb = pb.enchant + pb.exceed;
  const plus = (p) => `+${p.enchant}` + (p.exceed ? ` ◆${p.exceed}` : "");
  return { side: Math.sign(ea - eb), why: ea === eb ? "" : `${plus(pa)} vs ${plus(pb)}` };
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
      { label: "combat power", a: a.combat_power, b: b.combat_power, unit: "" },
      { label: "gear score", a: a.gear_score, b: b.gear_score, unit: "" },
      { label: "equipment", a: slots.filter((r) => r.ahead.side > 0).length, b: slots.filter((r) => r.ahead.side < 0).length, unit: "slots ahead", title: "Slots where their piece is ahead: by item level, else by enchant and exceed" },
      { label: "daevanion", a: nodes(a), b: nodes(b), unit: "nodes open" },
      { label: "attributes", a: statsA, b: statsB, unit: "higher" },
      { label: "skills", a: skillsA, b: skillsB, unit: "higher", title: "Skills at a higher level (one the other doesn't have counts)" },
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
    add("attribute", r.key, r.a ? r.a.value : 0, r.b ? r.b.value : 0, "", ahead && ahead.effects.length ? ahead.effects.join(" · ") : "");
  }
  for (const r of s.boards) add("board", `${r.key} board`, r.a ? r.a.open : 0, r.b ? r.b.open : 0, "nodes", "");
  for (const r of s.skills) add("skill", (r.a || r.b).name, r.a ? r.a.level : 0, r.b ? r.b.level : 0, "lv", "");
  const of = (side) => {
    const kept = [];
    for (const kind of ["attribute", "board", "skill"]) kept.push(...out.filter((x) => x.side === side && x.kind === kind).sort((x, y) => y.weight - x.weight || y.gap - x.gap).slice(0, kind === "board" ? 2 : 3));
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

function cmpSide(side) {
  const s = el("span", "cmp-side " + (side > 0 ? "a" : side < 0 ? "b" : "even"), side > 0 ? "A" : side < 0 ? "B" : "=");
  return s;
}

// One thing compared. `o`: label (text, or a node), a and b (the numbers: who's ahead, and
// the bars), textA and textB (what's written: text or a node), max (what a full bar is:
// the larger of the two when it isn't said), delta (a line under the label), tip, big.
function cmpDuel(o) {
  const side = Math.sign(o.a - o.b);
  const max = Math.max(o.max || 0, o.a, o.b, 1);
  const row = el("div", "cmp-duel" + (side ? "" : " same") + (o.big ? " big" : ""));
  const value = (what, who, ahead) => {
    const v = el("span", `cmp-v ${who}` + (ahead ? " ahead" : ""));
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
  if (typeof o.label === "string") what.append(el("span", "cmp-what-name", o.label));
  else what.append(o.label);
  if (o.delta) what.append(el("span", "cmp-delta " + (side > 0 ? "a" : side < 0 ? "b" : "even"), side > 0 ? `◂ ${o.delta}` : side < 0 ? `${o.delta} ▸` : "even"));
  row.append(value(o.textA, "a", side > 0), bar(o.a, "a", side > 0), what, bar(o.b, "b", side < 0), value(o.textB, "b", side < 0));
  if (o.tip) row.title = o.tip;
  return row;
}

// A list of duels; with only the differences wanted and none to show, it says so.
function cmpDuels(rows, extra) {
  const list = el("div", "cmp-duels" + (extra ? ` ${extra}` : ""));
  list.append(...rows);
  if (cmpDiffOnly && !rows.some((r) => !r.classList.contains("same"))) list.append(el("p", "note cmp-none", "no difference"));
  return list;
}

// The name and server to compare with: { wrap, form, name, server, go }. Made once and
// left in the page through every redraw (a piece arriving draws the tab again): made
// anew each time, the box lost what was being typed in it, and the caret.
let cmpForm = null;

function cmpPicker() {
  if (!cmpForm) {
    const form = el("form", "cmp-pick");
    form.autocomplete = "off";
    const name = el("input", "side-search");
    name.type = "search";
    name.placeholder = "compare with…";
    name.title = "Another character's exact name";
    name.maxLength = 32;
    name.spellcheck = false;
    const server = $("server").cloneNode(true);
    server.removeAttribute("id");
    server.className = "in-server";
    server.title = "Their server";
    server.value = String((other && other.server) || (character && character.server) || $("server").value);
    const go = el("button", "in-go", "[compare]");
    go.type = "submit";
    form.append(name, server, go);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      compareWith(name.value, Number(server.value));
    });
    const wrap = el("div", "cmp-picker");
    wrap.append(form);
    cmpForm = { wrap, form, name, server, go };
  }
  const { wrap, form, name, server, go } = cmpForm;
  for (const e of [name, server, go]) e.disabled = !setup.enabled;
  for (const k of [...wrap.children]) if (k !== form) k.remove();
  // Your group and your favourites, a click each (not the character already shown).
  const seen = [];
  const chips = el("div", "in-party");
  for (const t of [...(setup.party || []), ...[...(setup.favourites || [])].reverse()]) {
    if (cmpSame(t, character) || seen.some((s) => cmpSame(s, t))) continue;
    seen.push(t);
    const b = el("button", "in-chip" + (cmpSame(t, other) ? " on" : ""), t.name);
    b.type = "button";
    b.title = `Compare with ${t.name}`;
    b.dataset.look = t.name;
    b.dataset.lookServer = String(t.server);
    b.addEventListener("click", () => compareWith(t.name, t.server));
    chips.append(b);
  }
  if (chips.children.length) {
    chips.prepend(el("span", "note", "with"));
    wrap.append(chips);
  }
  return wrap;
}

function cmpWho(c, side, wins, of) {
  const who = el("div", "cmp-who " + side);
  const text = el("div", "cmp-who-text");
  const name = el("div", "cmp-name");
  name.append(cmpSide(side === "a" ? 1 : -1), el("span", "cmp-name-text", c.name));
  const tally = el("span", "cmp-tally", `ahead in ${wins} of ${of}`);
  const sub = el("div", "cmp-sub note", [c.class, c.level ? `level ${c.level}` : "", c.legion].filter(Boolean).join(" · "));
  text.append(name, sub, tally);
  who.append(image(c.portrait, "in-portrait cmp-face"), text);
  return who;
}

// The two of them, and the count: each thing compared a duel, the totals first.
function cmpHead(a, b, s) {
  const head = el("div", "cmp-head");
  const rows = s.tiles.map((t) => ({ big: true, label: t.unit ? `${t.label} · ${t.unit}` : t.label, a: t.a, b: t.b, textA: cmpNum(t.a), textB: cmpNum(t.b), delta: `+${cmpNum(Math.abs(t.a - t.b))}`, tip: t.title }));
  // Their gear's grade, once pieces of both are graded: after the gear score.
  const [ga, gb] = [cmpOverall(a, pieces), cmpOverall(b, otherPieces)];
  if (ga && gb) {
    const tip = (c, g) => `${c.name}: ${g.pieces} graded pieces, averaged`;
    rows.splice(2, 0, { big: true, label: "gear grade", a: Math.round(ga.score), b: Math.round(gb.score), textA: badge(ga, tip(a, ga)), textB: badge(gb, tip(b, gb)), delta: `+${Math.abs(Math.round(ga.score) - Math.round(gb.score))}`, tip: "Each one's graded pieces' scores, averaged (the Arcana left out), graded as chosen above" });
  }
  const wins = (side) => rows.filter((r) => Math.sign(r.a - r.b) === side).length;
  const names = el("div", "cmp-names");
  const mid = el("div", "cmp-mid");
  const swap = el("button", "in-go", "[swap]");
  swap.type = "button";
  swap.title = `Look ${b.name} up, with ${a.name} to compare`;
  swap.addEventListener("click", compareSwap);
  const again = el("button", "in-go", "↻");
  again.type = "button";
  again.title = `Ask the index for ${b.name} again`;
  again.addEventListener("click", () => compareWith(b.name, b.server, true));
  const clear = el("button", "in-go", "[×]");
  clear.type = "button";
  clear.title = "Stop comparing";
  clear.addEventListener("click", compareClear);
  const tools = el("span", "cmp-tools");
  tools.append(swap, again, clear);
  mid.append(el("span", "cmp-vs", "vs"), tools);
  names.append(cmpWho(a, "a", wins(1), rows.length), mid, cmpWho(b, "b", wins(-1), rows.length));
  head.append(names, cmpDuels(rows.map(cmpDuel), "board"));
  return head;
}

// Everything, or only what differs.
function cmpFilter() {
  const bar = el("div", "cmp-filter");
  const nav = el("nav", "tabs");
  nav.setAttribute("aria-label", "Show");
  for (const [only, label, title] of [
    [false, "[everything]", "Every board, attribute and skill, the ones they're level on dimmed"],
    [true, "[differences]", "Only the boards, attributes and skills where one is ahead"],
  ]) {
    const b = el("button", "", label);
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-selected", String(cmpDiffOnly === only));
    b.addEventListener("click", () => {
      cmpDiffOnly = only;
      store("inspect-cmp-diff", only ? "1" : "");
      drawCompare();
    });
    nav.append(b);
  }
  bar.append(el("span", "note", "show"), nav);
  return bar;
}

// Where each is ahead by the most: a list a side.
function cmpDifferences(s, a, b) {
  const sec = section("what sets them apart", "where each is furthest ahead");
  const gaps = cmpGaps(s, 5);
  const both = el("div", "cmp-gaps");
  for (const [side, c, rows] of [
    ["a", a, gaps.a],
    ["b", b, gaps.b],
  ]) {
    const col = el("div", "cmp-gap-col " + side);
    const head = el("div", "cmp-gap-head");
    head.append(cmpSide(side === "a" ? 1 : -1), el("span", "", `${c.name} ahead`));
    col.append(head);
    if (!rows.length) col.append(el("p", "note", "nowhere that stands out"));
    for (const d of rows) {
      const row = el("div", "cmp-gap");
      const [mine, theirs] = side === "a" ? [d.a, d.b] : [d.b, d.a];
      row.append(el("span", "cmp-gap-name", d.name), el("span", "note cmp-gap-nums", `${cmpNum(mine)} vs ${cmpNum(theirs)}`), el("span", "cmp-gap-by", `+${cmpNum(d.gap)}${d.unit ? ` ${d.unit}` : ""}`));
      row.title = [d.kind === "skill" ? "skill" : d.kind === "board" ? "Daevanion board" : "attribute", d.detail].filter(Boolean).join(" · ");
      col.append(row);
    }
    both.append(col);
  }
  sec.append(both);
  return sec;
}

// A piece on one side of its slot's row: enchant, name in its grade's colour, exceed, and
// its gear grade once its lines are read (the grade at the row's outer end).
function cmpPiece(p, d, side) {
  const cell = el("div", "cmp-piece " + side);
  if (!p) {
    cell.append(el("span", "note cmp-item", "nothing"));
    return cell;
  }
  const name = el("span", "cmp-item" + grade(p.grade));
  if (p.enchant) name.append(el("span", "in-plus", `+${p.enchant} `));
  name.append(p.name);
  // (How far it's exceeded goes with the name, not out at the row's end with the grade.)
  if (p.exceed) name.append(" ", el("span", "in-exceed", `◆${p.exceed}`));
  cell.append(name);
  if (d && !d.error && d.grade) cell.append(badge(d.grade, `Gear grade ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100`));
  cell.title = [p.name, p.grade, d && !d.error && d.level ? `item level ${d.level}` : ""].filter(Boolean).join(" · ");
  return cell;
}

// What a piece has, for the row opened: what every such piece gives, its own lines, the
// skills it raises and its stones.
function cmpPieceLines(p, d) {
  const box = el("div", "cmp-lines");
  if (!p) return box;
  if (!d) {
    box.append(el("span", "note", "…"));
    return box;
  }
  if (d.error) {
    box.append(el("span", "note", d.error));
    return box;
  }
  const add = (label, kids) => {
    if (kids.length) box.append(row(label, kids, label === "stones" || label === "gives" ? "faint" : ""));
  };
  add("gives", d.main.map((m) => pair(m.name, m.extra ? `${m.value} (+${m.extra})` : m.value)));
  add("lines", d.lines.map((l) => pair(l.name, l.value)));
  add("skills", d.skills.map((s) => pair(s.name, `+${s.level}`)));
  add("stones", d.stones.map((s) => pair(s.name, s.value)));
  if (!box.children.length) box.append(el("span", "note", "nothing on it"));
  return box;
}

function cmpEquipment(s, a, b) {
  const waiting = b.gear.filter((p) => !otherPieces[p.slot]).length + a.gear.filter((p) => !pieces[p.slot]).length;
  const sec = section("equipment", waiting ? `reading their pieces… ${waiting} to go` : "the arrow points at the piece that's ahead · click a slot for both pieces' lines");
  const list = el("div", "cmp-slots");
  for (const r of s.slots) {
    const item = el("div", "cmp-slot" + (cmpOpen.has(r.slot) ? " open" : ""));
    const line = el("button", "cmp-slot-row");
    line.type = "button";
    line.setAttribute("aria-expanded", String(cmpOpen.has(r.slot)));
    const mid = el("span", "cmp-slot-mid");
    mid.append(el("span", "cmp-lead a", r.ahead.side > 0 ? "◂" : ""), el("span", "cmp-slot-name", r.label), el("span", "cmp-lead b", r.ahead.side < 0 ? "▸" : ""));
    line.append(cmpPiece(r.a, pieces[r.slot], "a"), mid, cmpPiece(r.b, otherPieces[r.slot], "b"));
    line.title = r.ahead.side ? `${r.ahead.side > 0 ? a.name : b.name} is ahead` + (r.ahead.why ? `: ${r.ahead.why}` : "") : "Level with each other";
    line.addEventListener("click", () => {
      if (cmpOpen.has(r.slot)) cmpOpen.delete(r.slot);
      else cmpOpen.add(r.slot);
      drawCompare();
    });
    item.append(line);
    if (cmpOpen.has(r.slot)) {
      const both = el("div", "cmp-both");
      both.append(cmpPieceLines(r.a, pieces[r.slot]), cmpPieceLines(r.b, otherPieces[r.slot]));
      item.append(both);
    }
    list.append(item);
  }
  sec.append(list);
  return sec;
}

function cmpDaevanion(s, a, b) {
  const total = (c) => c.boards.reduce((n, x) => n + x.open, 0);
  const sec = section("daevanion", `nodes open: ${cmpNum(total(a))} · ${cmpNum(total(b))}`);
  const of = (x) => (x ? `${x.open} / ${x.total}` : "–");
  sec.append(cmpDuels(s.boards.map((r) => cmpDuel({ label: r.key, a: r.a ? r.a.open : 0, b: r.b ? r.b.open : 0, max: Math.max(r.a ? r.a.total : 0, r.b ? r.b.total : 0), textA: of(r.a), textB: of(r.b) })), "wide"));
  return sec;
}

function cmpAttributes(s, a, b) {
  const sec = section("attributes", "what each gives is in its tip");
  const most = Math.max(1, ...s.stats.map((r) => Math.max(r.a ? r.a.value : 0, r.b ? r.b.value : 0)));
  sec.append(
    cmpDuels(
      s.stats.map((r) => {
        const tip = [r.a && r.a.effects.length ? `${a.name}: ${r.a.effects.join(" · ")}` : "", r.b && r.b.effects.length ? `${b.name}: ${r.b.effects.join(" · ")}` : ""].filter(Boolean).join("\n");
        return cmpDuel({ label: r.key, a: r.a ? r.a.value : 0, b: r.b ? r.b.value : 0, max: most, textA: r.a ? String(r.a.value) : "–", textB: r.b ? String(r.b.value) : "–", tip });
      }),
    ),
  );
  return sec;
}

function cmpSkills(s) {
  const out = [];
  const level = (x) => (x ? x.level : 0);
  for (const [key, title] of [
    ["active", "skills"],
    ["passive", "passives"],
    ["stigma", "stigma"],
  ]) {
    const rows = s.skills.filter((r) => (r.a || r.b).group === key);
    if (!rows.length) continue;
    rows.sort((x, y) => Math.max(level(y.a), level(y.b)) - Math.max(level(x.a), level(x.b)));
    const differ = rows.filter((r) => level(r.a) !== level(r.b)).length;
    const most = Math.max(1, ...rows.map((r) => Math.max(level(r.a), level(r.b))));
    const sec = section(title, `${rows.length} · ${differ} differ`);
    sec.append(
      cmpDuels(
        rows.map((r) => {
          const known = r.a || r.b;
          const label = el("span", "cmp-what-skill");
          label.append(image(known.icon, "in-icon small"), el("span", "cmp-what-name", known.name));
          const lv = (x) => (x ? `lv ${x.level}` : "–");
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
  const scroll = $("view").scrollTop;
  // All but the picker goes and is drawn again: the picker stays where it is (taken
  // out and put back, its box would lose the caret mid-word).
  const picker = character ? cmpPicker() : null;
  for (const k of [...box.children]) if (k !== picker) k.remove();
  if (!character) return;
  if (picker.parentNode !== box) box.prepend(picker);
  if (otherBusy) box.append(el("p", "note cmp-say", `looking ${otherBusy} up…`));
  else if (otherError) box.append(el("p", "note cmp-say", otherError));
  if (!other) {
    if (!otherBusy && !otherError) box.append(el("p", "note cmp-say", `pick someone to set beside ${character.name}: a name and server, or one of your group or favourites`));
    return;
  }
  if (cmpSame(other, character)) {
    box.append(el("p", "note cmp-say", `that's ${character.name} too: pick someone else`));
    return;
  }
  const a = character;
  const b = other;
  const s = cmpSummary(a, b);
  box.classList.toggle("cmp-diff-only", cmpDiffOnly);
  box.append(cmpHead(a, b, s), cmpDifferences(s, a, b), cmpEquipment(s, a, b), cmpFilter());
  const cols = el("div", "cmp-cols");
  const left = el("div", "in-col");
  const right = el("div", "in-col");
  left.append(cmpDaevanion(s, a, b), cmpAttributes(s, a, b));
  right.append(...cmpSkills(s));
  cols.append(left, right);
  box.append(cols);
  $("view").scrollTop = scroll;
}
