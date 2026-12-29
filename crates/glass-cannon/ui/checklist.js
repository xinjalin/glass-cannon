// The checklist page: how long today and this week still last; every character with their
// Odyle energy and how far they are; and of the one picked, what's still to do (the Duty
// Missions and the weekly conversions, ticked by hand, and the Kina buy at the trade guild,
// from the game) beside their content tickets as the game last sent them. Names are set with
// textContent, never innerHTML.

const POLL_MS = 3000;

let data = null;
// Who was picked, for when the launcher lets the page go meanwhile or it moves to another
// window (carry.js); null for whoever plays.
const CHARACTER_KEY = "checklist-character";
let character = null;
try {
  character = sessionStorage.getItem(CHARACTER_KEY);
} catch {
  // Nobody picked, then.
}
let lastKey = "";

const label = (name) => name || "Unnamed";
const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const isDone = (s) => s.done != null && s.done >= s.max;

// "6h 32m", "45m".
function span(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

// How long until `ms`: "3d 4h", "5h 10m", "12m".
function until(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  const d = Math.floor(m / 1440);
  return d ? `${d}d ${Math.floor((m % 1440) / 60)}h` : span(m * 60000);
}

// Words that give way where there's no room, whole (or with more to say) in their title.
function cut(text, className, title = text) {
  const e = el("span", `gk-cut${className ? ` ${className}` : ""}`, text);
  e.title = title;
  return e;
}

// What a list shows, only what changed made anew: `rows` are [its key, what it shows, how it's
// made]. (What's under the pointer, or has the keys, isn't taken away by what's read again.)
function fill(list, rows) {
  GCKit.keep(list, () => {
    const old = [...list.children];
    const had = new Map(old.map((n) => [n.dataset.key, n]));
    const now = rows.map(([key, shows, make]) => {
      const was = had.get(key);
      if (was && was.shows === shows) return was;
      const n = make();
      n.dataset.key = key;
      n.shows = shows;
      return n;
    });
    if (old.length === now.length && old.every((n, i) => n.dataset.key === now[i].dataset.key)) {
      old.forEach((n, i) => n !== now[i] && n.replaceWith(now[i]));
    } else list.replaceChildren(...now);
  });
}

// ---------------------------------------------------------------- the characters

// One of them: the name, the energy, the day and the week. The page's tabs, side by side; in a
// wide window rows of a table (checklist.css), whose heads then say what `.cq-word` says here.
function characterCell(c) {
  const b = el("button", "gk-cell cq-character");
  b.type = "button";
  b.setAttribute("role", "tab");
  b.setAttribute("aria-selected", String(c.name === character));
  const you = c.name === data.you;
  const about = [you ? `${label(c.name)}, playing now` : label(c.name)];
  const name = el("span", "gk-with cq-character-name");
  name.append(el("span", "gk-cut", label(c.name)));
  if (you) name.append(el("span", "gk-tag", "Playing"));
  const nums = el("span", "nums");
  if (c.energy) {
    const [basic, charged] = c.energy;
    const extra = el("span", "cq-charged");
    extra.append(el("span", "cq-word", "+ "), fmt(charged));
    nums.append(el("b", "cq-basic", fmt(basic)), extra);
    about.push(`Odyle energy ${fmt(basic)} basic and ${fmt(charged)} charged${c.energy_ms ? `, read ${dayAndTime(c.energy_ms)}` : ""}`);
  } else {
    nums.append(el("span", "cq-no-energy", "No energy yet"));
    about.push("Odyle energy not read yet");
  }
  const share = (word, className, done, max) => {
    const e = el("span", `${className}${done >= max ? " gk-ok" : ""}`);
    e.append(el("span", "cq-word", `${word} `), `${done}/${max}`);
    nums.append(e);
  };
  // (With today's part off there's no `today`.)
  if (data.daily) {
    const [done, max] = [c.today.reduce((n, s) => n + (s.done ?? 0), 0), c.today.reduce((n, s) => n + s.max, 0)];
    share("Day", "cq-day", done, max);
    about.push(`${done} of ${max} done today`);
  }
  const done = c.sources.filter(isDone).length;
  share("Week", "cq-week", done, c.sources.length);
  about.push(`${done} of ${c.sources.length} weekly sources done`);
  b.title = about.join(". ");
  b.append(name, nums);
  b.addEventListener("click", () => {
    character = c.name;
    try {
      sessionStorage.setItem(CHARACTER_KEY, c.name);
    } catch {
      // Not remembered, then.
    }
    draw(true);
    drawTickets(true);
    loadTickets();
  });
  return b;
}

// ---------------------------------------------------------------- what's to do

// "weekly conversion (16 a week)": its name, and what tells it from the other.
function named(s) {
  const [, name, more] = s.label.match(/^(.+?) \((.+)\)$/) || [null, s.label, ""];
  return [sentence(name), more];
}

// The quiet line under a source's name, and the whole of it: where its count is from.
function about(c, s) {
  if (s.key === "duty") {
    // Guides say the 5 a day are shared by a server's characters: the count is the
    // server's, the sum of what was ticked on each of them.
    if (c.server == null) return ["Counted for this character alone", "This character's server isn't known yet (log it in with the meter open): counted for it alone until then"];
    return [`One count for the server, ${s.own} here`, `Guides say the ${s.max} a day are for all your characters on a server together: ${s.own} of these ticked on this character, the rest on others on its server`];
  }
  if (s.auto) {
    const how = "log in, or open a shop, with the meter open";
    if (s.done == null) return [`Not read yet: ${how}`, `Read from the game: ${how}`];
    return [`Read from the game${s.seen_ms ? ` ${dayAndTime(s.seen_ms)}` : ""}`, `Nothing to tick here, the game says it itself: ${how}`];
  }
  const more = named(s)[1];
  return [more ? `${more}, ticked by hand` : "Ticked by hand", ""];
}

// A row is made once and written over, so that a second press of its + isn't lost to what the
// first one brought.
function sourceRow(c, key, auto) {
  const li = el("li", "gk-r cq-source");
  li.dataset.key = key;
  const mark = el("span", "cq-mark");
  const what = el("div");
  const name = cut("", "who");
  const note = cut("", "gk-note");
  what.append(name, note);
  const bar = el("div", "gk-meter");
  const at = el("i");
  bar.append(at);
  const count = el("span", "cq-count");
  let less = null;
  let more = null;
  li.append(mark, what, bar);
  if (auto) li.append(count);
  else {
    // Ticked by hand.
    const step = (sign, delta, title) => {
      const b = el("button");
      b.type = "button";
      b.title = title;
      b.append(GCKit.icon(sign, "small"));
      b.addEventListener("click", async () => {
        await invoke("step_checklist", { character: c.name, key, delta }).catch(() => {});
        load();
      });
      return b;
    };
    less = step("minus", -1, "One fewer");
    more = step("plus", 1, "One more done");
    const stepper = el("div", "gk-stepper small");
    stepper.append(less, count, more);
    li.append(stepper);
  }
  let was = null;
  li.show = (who, s) => {
    const done = isDone(s);
    if (was !== done) {
      was = done;
      mark.replaceChildren(done ? GCKit.icon("check") : el("span", "gk-state"));
      mark.className = `cq-mark${done ? " gk-ok" : ""}`;
      mark.title = done ? "Done" : "Still to do";
      li.classList.toggle("gk-low", done);
    }
    [name.textContent] = named(s);
    name.title = s.label;
    const [short, whole] = about(who, s);
    note.textContent = short;
    note.title = whole || short;
    note.classList.toggle("cq-unread", s.auto && s.done == null);
    at.style.setProperty("--at", s.done == null ? 0 : Math.min(1, s.done / s.max) * 100);
    count.textContent = s.done == null ? `? of ${s.max}` : `${s.done} of ${s.max}`;
    if (!less) return;
    const [no, nor] = [!(s.own ?? s.done), s.done >= s.max];
    // (The one with the keys can go no further: they go to the other, not to the page's top.)
    if (no && !nor && document.activeElement === less) more.focus();
    if (nor && !no && document.activeElement === more) less.focus();
    // Today's count is the server's: only what was ticked on this character comes off.
    less.disabled = no;
    more.disabled = nor;
    // (By the whole of its name: two are a "Weekly conversion".)
    less.setAttribute("aria-label", `${sentence(s.label)}: one fewer`);
    more.setAttribute("aria-label", `${sentence(s.label)}: one more done`);
  };
  return li;
}

function drawSources(list, c, sources) {
  const of = JSON.stringify([c.name, sources.map((s) => [s.key, s.auto])]);
  if (list.dataset.of !== of) {
    list.dataset.of = of;
    list.replaceChildren(...sources.map((s) => sourceRow(c, s.key, s.auto)));
  }
  [...list.children].forEach((li, i) => li.show(c, sources[i]));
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
  const c = chars.find((x) => x.name === character);
  // Several beside each other; one alone needs no choosing.
  const panel = $("panel");
  panel.classList.toggle("cq-several", chars.length > 1);
  panel.classList.toggle("cq-weekly", !data.daily);
  $("characters").hidden = chars.length < 2;
  const day = new Date().toDateString();
  fill($("characters"), chars.map((x) => [x.name, JSON.stringify([x, x.name === character, x.name === data.you, data.daily, day]), () => characterCell(x)]));
  $("who").textContent = c ? `${label(c.name)}${c.name === data.you ? ", playing now" : ""}` : "";
  $("who").title = $("who").textContent;
  const [today, week] = [data.next_daily_reset_ms, data.next_reset_ms];
  $("day-left").hidden = !data.daily;
  if (data.daily) {
    $("day").textContent = until(today);
    $("day-until").textContent = `Left today, until ${timeOfDay(today)}`;
  }
  $("week-left").hidden = false;
  $("week").textContent = until(week);
  // (Its day by your clock: in the west of America it's still Tuesday.)
  $("week-until").textContent = `Left this week, until ${new Date(week).toLocaleDateString([], { weekday: "long" })} ${timeOfDay(week)}`;
  $("empty").hidden = !!c;
  $("boxes").hidden = !c;
  if (!c) return;
  const energy = $("energy");
  if (c.energy) {
    const figs = el("div", "gk-figs few");
    figs.append(
      ...["Basic", "Charged"].map((word, i) => {
        const fig = el("div", "gk-fig");
        fig.append(el("b", "", fmt(c.energy[i])), el("span", "", word));
        return fig;
      }),
    );
    energy.replaceChildren(figs, el("span", "gk-note", c.energy_ms ? `Read ${dayAndTime(c.energy_ms)}` : "As last read"));
  } else {
    energy.replaceChildren(el("span", "gk-note", "Not read yet: log in with the meter open"));
  }
  drawRefill();
  drawSources($("sources"), c, c.sources);
  drawToday(c);
  $("count").textContent = `${c.sources.filter(isDone).length} of ${c.sources.length} done`;
}

// Today's part (settings can hide it): the Duty Missions, ticked by hand as nothing the
// game sends has been shown to count them, and when the game last drew the Duty board.
function drawToday(c) {
  $("today-box").hidden = !data.daily;
  if (!data.daily) return;
  drawSources($("today"), c, c.today);
  const board = $("duty-board");
  board.title = "When the game last drew this character's Duty board (always at a daily reset), as it said at login or the last zone change. A board keeps its offers, and their date, until the game draws new ones";
  if (c.duty_seen_ms == null) {
    board.textContent = "Duty board not read yet: log in, or change zone, with the meter open";
  } else if (c.duty_refreshed_ms >= data.day_ms) {
    board.textContent = `Duty board refreshed today, read ${dayAndTime(c.duty_seen_ms)}`;
  } else {
    const when = new Date(c.duty_refreshed_ms).toLocaleDateString([], { month: "short", day: "numeric" });
    board.textContent = `Duty board last refreshed ${when}, read ${dayAndTime(c.duty_seen_ms)}`;
  }
}

// ---------------------------------------------------------------- tickets

// Content tickets: the game's messages don't name them, so a name is yours, or the game
// data's (a "likely" one says so, and why, in its tag's tooltip), or none. Unnamed ones show
// when asked for, to name them (the pencil, or a double click on the name).
let tickets = null;
let showUnnamed = false;
let ticketsKey = "";
// The ticket being named: its box stays put while the list refreshes.
let naming = null;

function ticketRow(t) {
  const likely = t.known === "likely";
  const tr = el("tr", (t.timed ? t.time_ms || t.charged_time_ms : t.left || t.charged) ? "" : "gk-low");
  // (Two lines in every form of the page, named or being named: the rows below stay put.)
  tr.classList.toggle("cq-tall", !t.name);
  tr.classList.toggle("cq-tagged", !!t.name && likely && t.per_server);
  const place = t.spent_in ? `used in ${t.spent_in}` : "";
  const calls = t.spent_in_game && t.spent_in_game !== t.spent_in ? `. The game calls where it was used ${t.spent_in_game}` : "";
  const used = t.last_spent_ms ? `Last used${t.spent_in ? ` in ${t.spent_in}` : ""} ${dayAndTime(t.last_spent_ms)}${calls}` : "";
  // What there is to know an unnamed one by, also while it's being named.
  const number = () => cut(`Number ${t.id}${place ? `, ${place}` : ""}`, "gk-note", used || undefined);
  const who = el("td", "who");
  const line = el("div", "gk-with cq-ticket");
  if (naming === t.id) {
    const box = nameBox(t);
    box.dataset.key = `name-${t.id}`;
    const words = el("div", "cq-words cq-naming");
    words.append(box);
    if (!t.name) words.append(number());
    line.append(words);
  } else {
    const start = () => {
      naming = t.id;
      drawTickets(true);
    };
    const words = el("div", "cq-words");
    const name = cut(t.name || "Unnamed", `ck-label${t.name ? "" : " cq-unnamed"}`, `Ticket ${t.id}. ${used ? `${used}. ` : ""}Double-click to name it`);
    name.addEventListener("dblclick", start);
    words.append(name);
    // (Where a named one was used only where there's room. One tag stands beside the name; two
    // leave it none there, so they go under it.)
    let under = words;
    let tags = line;
    if (t.name && likely && t.per_server) words.append((under = tags = el("div", "gk-with cq-under")));
    if (!t.name) words.append(number());
    else if (place) under.append(cut(sentence(place), "gk-note cq-roomy", used));
    line.append(words);
    const tag = (text, title, className = "") => {
      const e = el("span", `gk-tag${className}`, text);
      e.title = title;
      tags.append(e);
    };
    if (likely) tag("Likely", `Not proven: ${t.evidence || "the game data names it"}`, " cq-likely");
    if (t.per_server) tag("Server", "Likely one count for all your characters on this server");
    const pencil = el("button", "gk-btn square row cq-pencil");
    pencil.type = "button";
    pencil.title = t.name ? "Name it yourself" : "Name it";
    pencil.setAttribute("aria-label", `Name ${t.name || `ticket ${t.id}`}`);
    pencil.dataset.key = `name-${t.id}`;
    pencil.append(GCKit.icon("pencil", "small"));
    pencil.addEventListener("click", start);
    line.append(pencil);
  }
  who.append(line);
  const cell = (text, className, title) => {
    const td = el("td", className, text);
    if (title) td.title = title;
    return td;
  };
  const asOf = t.seen_ms ? `, as of ${dayAndTime(t.seen_ms)}` : "";
  const extra = t.timed ? (t.charged_time_ms ? span(t.charged_time_ms) : "") : t.charged ? fmt(t.charged) : "";
  tr.append(
    who,
    cell(t.timed ? span(t.time_ms || 0) : fmt(t.left), "main", t.timed ? `Time left as the game last sent it${asOf} (not counted down here)` : `Entries left${asOf}`),
    cell(extra ? `+${extra}` : "–", extra ? "" : "cq-none", extra ? "Charged, over what's left" : ""),
    t.timed ? cell("–", "cq-none") : cell(fmt(t.max_seen), "cq-most", "The most of it you have been seen with"),
    cell(t.last_spent_ms ? dayAndTime(t.last_spent_ms) : "–", `cq-last${t.last_spent_ms ? "" : " cq-none"}`, used),
  );
  return tr;
}

// Names a ticket in its place, as the boss casts are named: Enter keeps it (empty: no name
// of yours), Esc or a click elsewhere drops it.
function nameBox(t) {
  const box = el("input", "gk-field cq-name-box");
  box.type = "text";
  box.maxLength = 40;
  box.spellcheck = false;
  box.value = t.known === "yours" ? t.name : "";
  box.placeholder = "What it's for in the game";
  box.title = `Ticket ${t.id}`;
  box.setAttribute("aria-label", `Name for ticket ${t.id}`);
  const done = () => {
    // (Another may be being named by now.)
    if (naming === t.id) naming = null;
    drawTickets(true);
  };
  box.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      await invoke("rename_ticket", { id: t.id, name: box.value }).catch(() => {});
      done();
      loadTickets();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      done();
    }
  });
  box.addEventListener("blur", () => naming === t.id && done());
  requestAnimationFrame(() => {
    box.focus();
    box.select();
  });
  return box;
}

// Odyle energy's next refill, after its numbers: only if it isn't full, which nothing here
// can tell (the game never says the cap, and membership changes it), so it says so.
// (ui-tests/checklist.test.mjs runs this.)
function drawRefill() {
  const energy = $("energy");
  const old = energy.querySelector(".cq-refill");
  if (old) old.remove();
  if (!tickets || tickets.character !== character || !tickets.odyle_next_ms) return;
  const s = el("span", "gk-note cq-refill", ` · next +${tickets.odyle_refill} at ${timeOfDay(tickets.odyle_next_ms)} if not full`);
  s.title = "Odyle energy comes back every 3 hours from 07:00 UTC while it isn't full (the game doesn't say how much is full: membership raises it)";
  energy.append(s);
}

function drawTickets(force) {
  if (naming !== null && !force) return;
  const day = new Date().toDateString();
  const key = JSON.stringify([tickets, showUnnamed, day]);
  if (!force && key === ticketsKey) return;
  ticketsKey = key;
  // (Another character's, still loading: nothing to say yet.)
  const come = !!tickets && tickets.character === character;
  const rows = (come && tickets.tickets) || [];
  const shown = showUnnamed ? rows : rows.filter((t) => t.name);
  // (Till they come the panel stays as tall as it was, not shut and opened again.)
  const panel = $("tickets-table").closest(".cq-tickets");
  panel.style.minHeight = come ? "" : `${panel.offsetHeight}px`;
  fill($("tickets"), shown.map((t) => [String(t.id), JSON.stringify([t, naming === t.id, day]), () => ticketRow(t)]));
  $("tickets-table").hidden = !shown.length;
  $("tickets-wait").hidden = come;
  $("tickets-when").textContent = come && tickets.list_ms ? `List of ${dayAndTime(tickets.list_ms)}` : "";
  $("tickets-none").hidden = !come || shown.length > 0;
  $("tickets-none-head").textContent = rows.length ? (rows.length > 1 ? `${rows.length} tickets, none with a name yet` : "One ticket, without a name yet") : "No tickets read yet";
  $("tickets-none-what").textContent = rows.length ? "The game doesn't name them. Show them to see what's left, and to name them yourself." : "Log in, or change zone, with the meter open.";
  const unnamed = rows.filter((t) => !t.name).length;
  $("tickets-foot").hidden = unnamed === 0;
  $("unnamed-tickets").textContent = showUnnamed ? "Hide unnamed tickets" : `Show ${unnamed} unnamed ticket${unnamed === 1 ? "" : "s"}`;
  drawRefill();
}

$("unnamed-tickets").addEventListener("click", () => {
  showUnnamed = !showUnnamed;
  drawTickets(true);
});

// ---------------------------------------------------------------- reading

// (What was read again by itself waits while something is pressed: GCKit.redraw wants the same
// function each time.)
const readAgain = () => draw(false);
const ticketsAgain = () => drawTickets(false);

async function loadTickets() {
  if (character == null) return;
  try {
    tickets = await invoke("tickets_view", { character });
    GCKit.redraw(ticketsAgain);
  } catch {
    // Next time, then.
  }
}

async function load() {
  try {
    data = await invoke("checklist");
    GCKit.redraw(readAgain);
  } catch {
    // Next time, then.
  }
  loadTickets();
}

load();
setInterval(() => {
  if (!document.hidden) load();
}, POLL_MS);
// Shown again in the launcher (inshell.js): as it is now, not in a moment.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
