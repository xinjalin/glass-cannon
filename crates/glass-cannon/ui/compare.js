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

// The differences that stand out: attributes, boards and skills, by how far apart the
// two are for their size.
function cmpBiggest(s, most) {
  const out = [];
  const add = (kind, name, a, b, unit, detail) => {
    if (a === b) return;
    out.push({ kind, name, a, b, unit, detail, weight: Math.abs(a - b) / Math.max(a, b, 1), gap: Math.abs(a - b) });
  };
  for (const r of s.stats) {
    const ahead = (r.a ? r.a.value : 0) >= (r.b ? r.b.value : 0) ? r.a : r.b;
    add("attribute", r.key, r.a ? r.a.value : 0, r.b ? r.b.value : 0, "", ahead && ahead.effects.length ? ahead.effects.join(" · ") : "");
  }
  for (const r of s.boards) add("board", `${r.key} board`, r.a ? r.a.open : 0, r.b ? r.b.open : 0, "nodes", "");
  for (const r of s.skills) add("skill", (r.a || r.b).name, r.a ? r.a.level : 0, r.b ? r.b.level : 0, "lv", "");
  // A few of each kind at most, so one kind doesn't fill the list.
  const kept = [];
  for (const kind of ["attribute", "board", "skill"]) kept.push(...out.filter((x) => x.kind === kind).sort((x, y) => y.weight - x.weight || y.gap - x.gap).slice(0, kind === "board" ? 2 : 3));
  return kept.sort((x, y) => y.weight - x.weight || y.gap - x.gap).slice(0, most);
}

// ---------------------------------------------------------------- drawing

function cmpSide(side) {
  const s = el("span", "cmp-side " + (side > 0 ? "a" : side < 0 ? "b" : "even"), side > 0 ? "A" : side < 0 ? "B" : "=");
  return s;
}

// Two bars from the middle outwards, each as long as its value against the larger.
function cmpBars(a, b) {
  const max = Math.max(a, b, 1);
  const bars = el("span", "cmp-bars");
  const left = el("span", "cmp-bar a");
  const right = el("span", "cmp-bar b");
  const fa = el("span", "cmp-fill");
  const fb = el("span", "cmp-fill");
  fa.style.width = `${Math.round((a / max) * 100)}%`;
  fb.style.width = `${Math.round((b / max) * 100)}%`;
  left.append(fa);
  right.append(fb);
  bars.append(left, right);
  return bars;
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
    b.addEventListener("click", () => compareWith(t.name, t.server));
    chips.append(b);
  }
  if (chips.children.length) {
    chips.prepend(el("span", "note", "with"));
    wrap.append(chips);
  }
  return wrap;
}

function cmpWho(c, side) {
  const who = el("div", "cmp-who " + side);
  const name = el("div", "cmp-name");
  name.append(cmpSide(side === "a" ? 1 : -1), el("span", "cmp-name-text", c.name));
  const sub = el("div", "cmp-sub note", [c.class, c.level ? `level ${c.level}` : "", c.legion, c.server_name].filter(Boolean).join(" · "));
  who.append(name, sub);
  return who;
}

function cmpHead(a, b) {
  const head = el("div", "cmp-head");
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
  mid.append(el("span", "cmp-vs", "vs"), swap, again, clear);
  names.append(cmpWho(a, "a"), mid, cmpWho(b, "b"));
  head.append(names);
  for (const [label, va, vb] of [
    ["combat power", a.combat_power, b.combat_power],
    ["gear score", a.gear_score, b.gear_score],
  ]) {
    const row = el("div", "cmp-total");
    row.append(el("span", "cmp-value a" + (va > vb ? " ahead" : ""), cmpNum(va)), cmpBars(va, vb), el("span", "cmp-value b" + (vb > va ? " ahead" : ""), cmpNum(vb)));
    const cap = el("div", "cmp-cap note", label);
    head.append(cap, row);
  }
  return head;
}

function cmpTiles(s) {
  const grid = el("div", "cmp-tiles");
  for (const t of s.tiles) {
    const side = Math.sign(t.a - t.b);
    const tile = el("div", "cmp-tile");
    const top = el("div", "cmp-tile-top");
    top.append(el("span", "note", t.label));
    if (side) {
      const by = el("span", "cmp-by " + (side > 0 ? "a" : "b"));
      by.append(cmpSide(side), ` +${cmpNum(Math.abs(t.a - t.b))}`);
      top.append(by);
    } else top.append(el("span", "cmp-by even", "even"));
    const nums = el("div", "cmp-tile-nums");
    nums.append(el("span", "cmp-value a" + (side > 0 ? " ahead" : ""), cmpNum(t.a)), el("span", "note", t.unit), el("span", "cmp-value b" + (side < 0 ? " ahead" : ""), cmpNum(t.b)));
    tile.append(top, nums, cmpBars(t.a, t.b));
    if (t.title) tile.title = t.title;
    grid.append(tile);
  }
  return grid;
}

function cmpDifferences(s, a, b) {
  const sec = section("biggest differences", "what sets them apart");
  const list = el("div", "cmp-list");
  const rows = cmpBiggest(s, 8);
  if (!rows.length) list.append(el("p", "note", "nothing between them"));
  for (const d of rows) {
    const side = Math.sign(d.a - d.b);
    const row = el("div", "cmp-diff");
    const text = el("div", "cmp-diff-text");
    text.append(el("span", "cmp-diff-name", d.kind === "skill" ? `skill · ${d.name}` : d.name), el("span", "note", `${cmpNum(d.a)} vs ${cmpNum(d.b)}` + (d.detail ? ` · ${d.detail}` : "")));
    row.append(cmpSide(side), text, el("span", "cmp-diff-gap " + (side > 0 ? "a" : "b"), `+${cmpNum(d.gap)}${d.unit ? ` ${d.unit}` : ""}`));
    row.title = `${side > 0 ? a.name : b.name} is ahead`;
    list.append(row);
  }
  sec.append(list);
  return sec;
}

// A piece on one side of its slot's row: enchant, name in its grade's colour, exceed, and
// its gear grade once its lines are read.
function cmpPiece(p, d, side) {
  const cell = el("div", "cmp-piece " + side);
  if (!p) {
    cell.append(el("span", "note", "nothing"));
    return cell;
  }
  const name = el("span", "cmp-item" + grade(p.grade));
  if (p.enchant) name.append(el("span", "in-plus", `+${p.enchant} `));
  name.append(p.name);
  cell.append(name);
  if (p.exceed) cell.append(el("span", "in-exceed", `◆${p.exceed}`));
  if (d && !d.error && d.grade) cell.append(badge(d.grade, `Gear grade ${d.grade.letter}, ${d.grade.score.toFixed(1)} of 100`));
  cell.title = [p.grade, d && !d.error && d.level ? `item level ${d.level}` : ""].filter(Boolean).join(" · ");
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
  const [aheadA, aheadB] = [s.slots.filter((r) => r.ahead.side > 0).length, s.slots.filter((r) => r.ahead.side < 0).length];
  const waiting = b.gear.filter((p) => !otherPieces[p.slot]).length + a.gear.filter((p) => !pieces[p.slot]).length;
  const sec = section("equipment", waiting ? `reading their pieces… ${waiting} to go` : `${a.name} ahead in ${aheadA} · ${b.name} in ${aheadB} · click a slot for its lines`);
  const list = el("div", "cmp-list");
  for (const r of s.slots) {
    const item = el("div", "cmp-slot" + (cmpOpen.has(r.slot) ? " open" : ""));
    const line = el("button", "cmp-slot-row");
    line.type = "button";
    line.setAttribute("aria-expanded", String(cmpOpen.has(r.slot)));
    const mid = el("span", "cmp-slot-mid");
    mid.append(el("span", "note", r.label), cmpSide(r.ahead.side));
    line.append(cmpPiece(r.a, pieces[r.slot], "a"), mid, cmpPiece(r.b, otherPieces[r.slot], "b"));
    line.title = r.ahead.side ? `${r.ahead.side > 0 ? a.name : b.name} is ahead` + (r.ahead.why ? `: ${r.ahead.why}` : "") : "Even";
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

// A row of two numbers with a name between and bars under: boards, attributes, skills.
function cmpRow(name, va, vb, textA, textB, tips) {
  const side = Math.sign(va - vb);
  const r = el("div", "cmp-row");
  const top = el("div", "cmp-row-top");
  top.append(el("span", "cmp-value a" + (side > 0 ? " ahead" : ""), textA), el("span", "cmp-row-name", name), el("span", "cmp-value b" + (side < 0 ? " ahead" : ""), textB));
  r.append(top, cmpBars(va, vb));
  if (tips) r.title = tips;
  return r;
}

function cmpDaevanion(s, a, b) {
  const total = (c) => c.boards.reduce((n, x) => n + x.open, 0);
  const sec = section("daevanion", `${cmpNum(total(a))} nodes open · ${cmpNum(total(b))}`);
  const list = el("div", "cmp-rows");
  for (const r of s.boards) {
    const of = (x) => (x ? `${x.open} / ${x.total}` : "–");
    list.append(cmpRow(r.key, r.a ? r.a.open : 0, r.b ? r.b.open : 0, of(r.a), of(r.b)));
  }
  sec.append(list);
  return sec;
}

function cmpAttributes(s, a, b) {
  const sec = section("attributes", "each value, and what it gives in the tip");
  const list = el("div", "cmp-rows two");
  for (const r of s.stats) {
    const tip = [r.a && r.a.effects.length ? `${a.name}: ${r.a.effects.join(" · ")}` : "", r.b && r.b.effects.length ? `${b.name}: ${r.b.effects.join(" · ")}` : ""].filter(Boolean).join("\n");
    list.append(cmpRow(r.key, r.a ? r.a.value : 0, r.b ? r.b.value : 0, r.a ? String(r.a.value) : "–", r.b ? String(r.b.value) : "–", tip));
  }
  sec.append(list);
  return sec;
}

function cmpSkills(s) {
  const out = [];
  for (const [key, title] of [
    ["active", "skills"],
    ["passive", "passives"],
    ["stigma", "stigma"],
  ]) {
    const rows = s.skills.filter((r) => (r.a || r.b).group === key);
    if (!rows.length) continue;
    const level = (x) => (x ? x.level : 0);
    rows.sort((x, y) => Math.max(level(y.a), level(y.b)) - Math.max(level(x.a), level(x.b)));
    const differ = rows.filter((r) => level(r.a) !== level(r.b)).length;
    const sec = section(title, `${rows.length} · ${differ} differ`);
    const list = el("div", "cmp-skills");
    for (const r of rows) {
      const side = Math.sign(level(r.a) - level(r.b));
      const row = el("div", "cmp-skill" + (side ? "" : " same"));
      const lv = (x) => (x ? `lv ${x.level}` : "–");
      row.append(el("span", "cmp-value a" + (side > 0 ? " ahead" : ""), lv(r.a)), image((r.a || r.b).icon, "in-icon small"), el("span", "cmp-skill-name", (r.a || r.b).name), el("span", "cmp-value b" + (side < 0 ? " ahead" : ""), lv(r.b)));
      list.append(row);
    }
    sec.append(list);
    out.push(sec);
  }
  return out;
}

function drawCompare() {
  const box = $("compare");
  if (!box || !setup) return;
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
  box.append(cmpHead(a, b), cmpTiles(s));
  const cols = el("div", "cmp-cols");
  const left = el("div", "in-col");
  const right = el("div", "in-col");
  left.append(cmpDifferences(s, a, b), cmpEquipment(s, a, b));
  right.append(cmpDaevanion(s, a, b), cmpAttributes(s, a, b), ...cmpSkills(s));
  cols.append(left, right);
  box.append(cols);
  $("view").scrollTop = scroll;
}
