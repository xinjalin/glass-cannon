// A boss's enrage line, for the target frame and the meter's boss line: what it says, its
// look and its tooltip, from the target's `enrage` (meter-core's enrage.rs) and its time
// to kill. Null: nothing to show (no fight, or no timed enrage known).
//
// - The game's own time: "enrage m:ss", on this PC's clock and counted from the app's now
//   (the recording's in a replay). Red under 30 s, and red ("late") whenever the boss
//   would outlive it at the damage it's taking.
// - Its Frenzy on it: "ENRAGED", for as long as it lasts.
// - Before the game says (about 6.5 s into a pull): the catalog's usual limit, dimmed and
//   marked "~", and only for a boss whose limit is known and only early in its fight:
//   past that the game's time was missed (the meter started mid-fight), and a guess
//   standing still all fight would mislead. The app gives no limit for a fight whose pull
//   the meter didn't see (the boss wasn't at full health as it began).

// How long into a fight the catalog's limit shows: the game's time came 6.3 to 7.3 s
// after the first hit in most of our pulls.
const ENRAGE_EXPECTED_FOR_S = 30;

function enrageClock(s) {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function enrageLine(e, ttkS) {
  if (!e) return null;
  if (e.enraged) return { text: "ENRAGED", cls: ["enraged"], title: "Its Frenzy is on: it enraged" };
  if (e.at_us != null) {
    const left = (e.at_us - e.now_us) / 1e6;
    // Gone by with no Frenzy seen: said for a minute, as the game's time was.
    if (left <= 0) return left < -60 ? null : { text: "enraged", cls: ["soon"], title: "Its enrage time has come" };
    if (left > 3600) return null;
    const late = ttkS != null && ttkS > left;
    let title = "When it enrages, by the game's own time";
    if (e.limit_s) title += ` (${enrageClock(e.limit_s)} after its pull)`;
    if (!e.corrected) title += ". The game's clock isn't known yet: it may be off by as much as this PC's clock is";
    if (late) title += `\nAt this DPS it outlives its enrage by ${enrageClock(ttkS - left)}`;
    const cls = [];
    if (left < 30) cls.push("soon");
    if (late) cls.push("late");
    return { text: `enrage ${enrageClock(Math.ceil(left))}`, cls, title };
  }
  if (e.expected_s && (e.now_us - e.since_us) / 1e6 < ENRAGE_EXPECTED_FOR_S) {
    const from = e.expected_from === "guide" ? "a guide's figure" : "from our recordings";
    return {
      text: `enrage ~${enrageClock(e.expected_s)}`,
      cls: ["expected"],
      title: `Its usual limit (${from}): the game says its own time a few seconds into the pull`,
    };
  }
  return null;
}

// Puts a line on an element: hidden when there's nothing to show.
function drawEnrage(el, line) {
  el.hidden = !line;
  el.textContent = line ? line.text : "";
  el.title = line ? line.title : "";
  for (const c of ["soon", "late", "enraged", "expected"]) el.classList.toggle(c, !!line && line.cls.includes(c));
}
