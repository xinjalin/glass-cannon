// The Boss tab's "how the boss held up against you": for each player and boss, the share
// of their hits from the front or side it parried, their crits outside its staggers and
// the crowd control of theirs it resisted (meter_core::holdup works them out). They're
// counts between one player and one boss, never the boss's own stats: on one hard boss a
// player had a third of their hits parried and another none. Loaded before analysis.js,
// which draws the table (drawHeld) and whose `data` and skillName are used here then.

// With fewer hits than these a rate is greyed: its range is too wide to read much into
// (none parried of 100 still allows up to 3.7%; a crit rate of 40% from 150 hits is
// give or take 8 points).
const HOLD_PARRY_MIN = 100;
const HOLD_CRIT_MIN = 150;

function heldUpRows() {
  return (data && data.hold_up && data.hold_up.rows) || [];
}

// What of theirs it resisted, skill by skill, for the cell's tooltip.
function resistedTitle(row) {
  const list = ((data.hold && data.hold.resisted) || [])
    .filter((x) => x.player === row.player && x.target === row.target)
    .sort((a, b) => b.n - a.n)
    .map((x) => `${skillName(x.skill)} ${x.n}`);
  return list.length ? `resisted: ${list.join(" · ")}` : "nothing of theirs resisted";
}
