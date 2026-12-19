// The [boss] tab's "how the boss held up against you": for each player and boss, the share
// of their hits from the front or side it parried, their crits outside its staggers and
// the crowd control of theirs it resisted (meter_core::holdup works them out). They're
// counts between one player and one boss, never the boss's own stats: on one hard boss a
// player had a third of their hits parried and another none. Loaded before analysis.js,
// whose helpers (el, th, pct, name...) it uses when drawn. Text is set with textContent.

// With fewer hits than these a rate is greyed: its range is too wide to read much into
// (none parried of 100 still allows up to 3.7%; a crit rate of 40% from 150 hits is
// give or take 8 points).
const HOLD_PARRY_MIN = 100;
const HOLD_CRIT_MIN = 150;

function heldUpRows() {
  return (data && data.hold_up && data.hold_up.rows) || [];
}

// "35.9%" then "74/206 · 30–43%": the hits it rests on and where the rate likely lies.
function heldUpRate(r, min, what) {
  const td = el("td", r.n && r.n < min ? "thin" : "");
  if (!r.n) {
    td.textContent = "–";
    return td;
  }
  const low = Math.round(r.low * 100);
  const high = Math.round(r.high * 100);
  td.append(el("span", "", pct(r.k, r.n)), el("span", "muted held-up-n", ` ${r.k}/${r.n} · ${low}–${high}%`));
  td.title = `${r.k} of ${r.n} ${what}: the rate likely lies between ${(r.low * 100).toFixed(1)}% and ${(r.high * 100).toFixed(1)}%${
    r.n < min ? " (too few hits to read much into)" : ""
  }`;
  return td;
}

// What of theirs it resisted, skill by skill, for the cell's tooltip.
function resistedTitle(row) {
  const list = ((data.hold && data.hold.resisted) || [])
    .filter((x) => x.player === row.player && x.target === row.target)
    .sort((a, b) => b.n - a.n)
    .map((x) => `${skillName(x.skill)} ${x.n}`);
  return list.length ? `resisted: ${list.join(" · ")}` : "nothing of theirs resisted";
}

function drawHeldUp() {
  const box = $("held-up-box");
  const table = $("held-up-table");
  table.replaceChildren();
  $("held-up-left-out").textContent = "";
  // A fight saved before these were kept: it would read as nothing parried.
  if (!data.hold_up) {
    box.hidden = !(data.bosses || []).length;
    table.append(el("caption", "note", "not recorded: this fight was saved before parries and staggers were kept"));
    return;
  }
  const rows = heldUpRows();
  box.hidden = rows.length === 0;
  if (!rows.length) return;
  const bosses = new Set(rows.map((r) => r.target));
  const head = el("tr");
  if (bosses.size > 1) head.append(th("boss", null, true));
  head.append(th("player", null, true), th("parried"), th("crit · back"), th("crit · front/side"), th("crit · staggered"), th("cc resisted"));
  table.append(head);
  for (const r of rows) {
    const p = data.view.players.find((x) => x.id === r.player);
    const tr = el("tr", `clickable${r.player === selection.player ? " selected" : ""}`);
    if (bosses.size > 1) tr.append(el("td", "left", name(r.target)));
    const who = el("td", "left");
    const cell = el("div", "cell-name");
    cell.append(iconOrBlank(classIconUrl(p && p.class_code), ""), el("span", "", name(r.player)));
    who.append(cell);
    const resisted = el("td", "", String(r.cc_resisted));
    resisted.title = resistedTitle(r);
    tr.append(
      who,
      heldUpRate(r.parried, HOLD_PARRY_MIN, "hits from the front or side parried"),
      heldUpRate(r.crit_back, HOLD_CRIT_MIN, "hits from behind were crits"),
      heldUpRate(r.crit_front, HOLD_CRIT_MIN, "hits from the front or side were crits"),
      heldUpRate(r.crit_staggered, HOLD_CRIT_MIN, "hits while it was staggered were crits"),
      resisted,
    );
    tr.addEventListener("click", () => selectPlayer(r.player));
    table.append(tr);
  }
  // Skills that crit on every hit of a player's since the meter started: left out of
  // their crits from 30 hits on, named as left in below that.
  const names = (list) => [...new Set((list || []).map(skillName))].join(", ");
  const notes = [];
  if ((data.hold_up.sure_crits || []).length) {
    notes.push(`Left out of crits, as they crit on every hit: ${names(data.hold_up.sure_crits)}.`);
  }
  if ((data.hold_up.maybe_crits || []).length) {
    notes.push(`Left in, as they crit on every hit but too few times to tell: ${names(data.hold_up.maybe_crits)}.`);
  }
  $("held-up-left-out").textContent = notes.join(" ");
}
