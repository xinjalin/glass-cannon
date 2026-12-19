// The checklist window: each character's Odyle energy and its weekly sources (the Kina buy
// at the trade guild from the game; the weekly conversions ticked by hand), how much of
// each is done this week, and when the week starts again. Below, the character's content
// tickets as the game last sent them. Above the week, today's Duty Missions (ticked by
// hand) and when the game last drew the character's Duty board. Character names are set
// with textContent, never innerHTML.

const POLL_MS = 3000;

let data = null;
let character = null;
let lastKey = "";

const label = (name) => name || "unknown";

// "in 3d 4h", "in 5h 10m", "in 12m".
function until(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d) return `in ${d}d ${h}h`;
  if (h) return `in ${h}h ${m % 60}m`;
  return `in ${m}m`;
}

function sourceRow(c, s) {
  const li = el("li", "ck-source" + (s.done != null && s.done >= s.max ? " done" : ""));
  const top = el("div", "ck-top");
  top.append(el("span", "ck-mark", s.done != null && s.done >= s.max ? "✓" : "○"));
  top.append(el("span", "ck-label", s.label));
  const count = el("span", "ck-count", s.done == null ? "?" : `${s.done}/${s.max}`);
  top.append(count);
  if (s.auto) {
    const tag = el("span", "ck-tag", "game");
    tag.title = s.seen_ms ? `Read from the game ${dayAndTime(s.seen_ms)}` : "Read from the game: log in, or open a shop, with the meter open";
    top.append(tag);
  } else {
    // Ticked by hand: − and +.
    for (const [text, delta, title] of [
      ["−", -1, "One fewer"],
      ["+", 1, "One more done"],
    ]) {
      const b = el("button", "ck-step", text);
      b.type = "button";
      b.title = title;
      // Today's count is the server's: only what was ticked on this character comes off.
      b.disabled = delta < 0 ? !(s.own ?? s.done) : s.done >= s.max;
      b.addEventListener("click", async () => {
        await invoke("step_checklist", { character: c.name, key: s.key, delta }).catch(() => {});
        load();
      });
      top.append(b);
    }
  }
  li.append(top);
  const bar = el("div", "ck-bar");
  const fill = el("span", "ck-fill");
  fill.style.width = `${s.done == null ? 0 : Math.min(1, s.done / s.max) * 100}%`;
  bar.append(fill);
  li.append(bar);
  if (s.auto && s.done == null) li.append(el("p", "note ck-note", "not read yet: log in, or open a shop, with the meter open"));
  return li;
}

function draw(force) {
  if (!data) return;
  // The minute too, so the resets' countdowns move on.
  const key = JSON.stringify([data, character, Math.floor(Date.now() / 60000)]);
  if (!force && key === lastKey) return;
  lastKey = key;
  const chars = data.characters;
  if (character == null || !chars.some((c) => c.name === character)) {
    const you = chars.find((c) => c.name === data.you);
    character = you ? you.name : chars.length ? chars[0].name : null;
  }
  $("characters").replaceChildren(
    ...chars.map((c) => {
      const b = el("button", "", `[${label(c.name)}]`);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(c.name === character));
      if (c.name === data.you) b.title = "playing now";
      b.addEventListener("click", () => {
        character = c.name;
        draw(true);
        drawTickets(true);
        loadTickets();
      });
      return b;
    }),
  );
  $("characters").hidden = chars.length < 2;
  const c = chars.find((x) => x.name === character);
  $("empty").hidden = !!c;
  $("empty").textContent = "log in with the meter open: your Odyle energy and weekly buys show here";
  for (const box of document.querySelectorAll(".ck-box")) box.hidden = !c;
  $("week").textContent = `· resets ${until(data.next_reset_ms)} (Wednesday ${timeOfDay(data.next_reset_ms)})`;
  if (!c) {
    $("count").textContent = "";
    return;
  }
  const energy = $("energy");
  if (c.energy) {
    const [basic, charged] = c.energy;
    energy.replaceChildren(
      el("span", "ck-energy-basic", fmt(basic)),
      el("span", "note", " basic · "),
      el("span", "ck-energy-charged", fmt(charged)),
      el("span", "note", ` charged${c.energy_ms ? ` · read ${dayAndTime(c.energy_ms)}` : ""}`),
    );
  } else {
    energy.replaceChildren(el("span", "note", "not read yet: log in with the meter open"));
  }
  drawRefill();
  $("sources").replaceChildren(...c.sources.map((s) => sourceRow(c, s)));
  drawToday(c);
  const done = c.sources.filter((s) => s.done != null && s.done >= s.max).length;
  $("count").textContent = `[${done}/${c.sources.length}]`;
  $("count").title = "Weekly sources done this week";
}

// Today's part (settings can hide it): the Duty Missions, ticked by hand as nothing the
// game sends has been shown to count them, and when the game last drew the Duty board.
function drawToday(c) {
  $("today-box").hidden = !data.daily;
  if (!data.daily) return;
  const next = data.next_daily_reset_ms;
  $("day").textContent = `· resets ${until(next)} (${timeOfDay(next)})`;
  $("day").title = "The game's daily reset: 07:00 UTC (16:00 in Korea)";
  $("today").replaceChildren(
    ...c.today.map((s) => {
      const li = sourceRow(c, s);
      if (s.key === "duty") {
        // Guides say the 5 a day are shared by a server's characters: the count is the
        // server's, the sum of what was ticked on each of them.
        const count = li.querySelector(".ck-count");
        if (c.server != null) {
          const tag = el("span", "ck-tag", "server");
          tag.title = "Guides say the 5 a day are for all your characters on a server together: this is the count for this character's server";
          li.querySelector(".ck-label").after(tag);
          count.title = `${s.own} of these ticked on this character, the rest on others on its server`;
        } else {
          count.title = "This character's server isn't known yet (log it in with the meter open): counted for it alone until then";
        }
      }
      return li;
    }),
  );
  const board = $("duty-board");
  board.title = "When the game last drew this character's Duty board (always at a daily reset), as it said at login or the last zone change. A board keeps its offers, and their date, until the game draws new ones";
  if (c.duty_seen_ms == null) {
    board.textContent = "duty board: not read yet: log in, or change zone, with the meter open";
  } else if (c.duty_refreshed_ms >= data.day_ms) {
    board.textContent = `duty board: refreshed today · read ${dayAndTime(c.duty_seen_ms)}`;
  } else {
    const when = new Date(c.duty_refreshed_ms).toLocaleDateString([], { month: "short", day: "numeric" });
    board.textContent = `duty board: last refreshed ${when} · read ${dayAndTime(c.duty_seen_ms)}`;
  }
}

// Content tickets: the game's messages don't name them, so a name is yours, or the game
// data's (a "likely" one says so, and why, in its tag's tooltip), or "unknown". Unnamed
// ones show when asked for, to name them (double-click).
let tickets = null;
let showUnnamed = false;
let ticketsKey = "";

// "6h 32m", "45m".
function span(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

function ticketRow(t) {
  const li = el("li", "ck-source ck-ticket");
  const top = el("div", "ck-top");
  const name = el("span", "ck-label" + (t.name ? "" : " unnamed"), t.name || `unknown ticket #${t.id}`);
  name.title = `ticket #${t.id} · double-click to name it`;
  name.addEventListener("dblclick", () => {
    const given = window.prompt(`Name for ticket #${t.id} (what it's for in game):`, t.known === "yours" ? t.name : "");
    if (given == null) return;
    invoke("rename_ticket", { id: t.id, name: given }).then(loadTickets).catch(() => {});
  });
  top.append(name);
  if (t.known === "likely") {
    const tag = el("span", "ck-tag likely", "likely");
    tag.title = `Not proven: ${t.evidence || "the game data names it"}`;
    top.append(tag);
  }
  if (t.per_server) {
    const tag = el("span", "ck-tag", "server");
    tag.title = "Likely one count for all your characters on this server";
    top.append(tag);
  }
  let left;
  if (t.timed) {
    left = `${span(t.time_ms || 0)} left`;
    if (t.charged_time_ms) left += ` (+${span(t.charged_time_ms)} extra)`;
  } else {
    left = fmt(t.left);
    if (t.charged) left += ` + ${fmt(t.charged)}`;
  }
  const count = el("span", "ck-count", left);
  count.title = t.timed ? "Time left as the game last sent it (not counted down here)" : "Entries left (+ charged)";
  top.append(count);
  li.append(top);
  const notes = [];
  if (!t.timed) notes.push(`max seen ${fmt(t.max_seen)}`);
  if (t.last_spent_ms) notes.push(`last used${t.spent_in ? ` in ${t.spent_in}` : ""} ${dayAndTime(t.last_spent_ms)}`);
  if (t.seen_ms) notes.push(`as of ${dayAndTime(t.seen_ms)}`);
  const note = el("p", "note ck-note", notes.join(" · "));
  if (t.spent_in_game && t.spent_in_game !== t.spent_in) note.title = `The game calls where it was used ${t.spent_in_game}`;
  li.append(note);
  return li;
}

// Odyle energy's next refill, after its numbers: only if it isn't full, which nothing here
// can tell (the game never says the cap, and membership changes it), so it says so.
// (ui-tests/checklist.test.mjs runs this.)
function drawRefill() {
  const energy = $("energy");
  const old = energy.querySelector(".ck-refill");
  if (old) old.remove();
  if (!tickets || tickets.character !== character || !tickets.odyle_next_ms) return;
  const s = el("span", "note ck-refill", ` · next +${tickets.odyle_refill} at ${timeOfDay(tickets.odyle_next_ms)} if not full`);
  s.title = "Odyle energy comes back every 3 hours from 07:00 UTC while it isn't full (the game doesn't say how much is full: membership raises it)";
  energy.append(s);
}

function drawTickets(force) {
  const key = JSON.stringify([tickets, showUnnamed]);
  if (!force && key === ticketsKey) return;
  ticketsKey = key;
  const list = $("tickets");
  const rows = (tickets && tickets.character === character && tickets.tickets) || [];
  const named = rows.filter((t) => t.name);
  const shown = showUnnamed ? rows : named;
  list.replaceChildren(...shown.map(ticketRow));
  $("tickets-when").textContent = tickets && tickets.list_ms ? `· list ${dayAndTime(tickets.list_ms)}` : "";
  // Another character's, still loading: nothing to say yet.
  $("tickets-none").hidden = rows.length > 0 || !tickets || tickets.character !== character;
  $("tickets-none").textContent = "not read yet: log in, or change zone, with the meter open";
  const unnamed = rows.length - named.length;
  const more = $("unnamed-tickets");
  more.hidden = unnamed === 0;
  more.textContent = showUnnamed ? "[hide unnamed tickets]" : `[show ${unnamed} unnamed tickets]`;
  drawRefill();
}

$("unnamed-tickets").addEventListener("click", () => {
  showUnnamed = !showUnnamed;
  drawTickets(true);
});

async function loadTickets() {
  if (character == null) return;
  try {
    tickets = await invoke("tickets_view", { character });
    drawTickets(false);
  } catch {
    // Next time, then.
  }
}

async function load() {
  try {
    data = await invoke("checklist");
    draw(false);
  } catch {
    // Next time, then.
  }
  loadTickets();
}

load();
setInterval(() => {
  if (!document.hidden) load();
}, POLL_MS);
