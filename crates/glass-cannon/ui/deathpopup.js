// The death popup (deathpopup.rs → death_popup): a card for each death of you or your
// party as it happens, saying what killed them: the killer and its skill, their HP before
// the killing blow and what it hit for (all the hits that landed with the killing one, as
// the meter marks them), the last hits they took, and the effects that were
// on them (mobs' first, edged red, named). Deaths within 2 s of each other share a card
// ("3 died"); each death is its own line in it, so one coming right after a revive isn't
// lost. A card stays as long as set, then fades; it slides in. Only transform and opacity
// move, and nothing runs but the poll (four times a second, through the overlay's batch)
// and a timer per card. While the overlay's being arranged, a sample card shows (made-up
// names). Text is set with textContent only.

const POLL_MS = 250;
// Deaths this close together share a card.
const SAME_MOMENT_MS = 2000;
// How long a card takes to fade away (deathpopup.css: .dp-card.leave).
const LEAVE_MS = 600;
// A card lists each death's hits only while it has this few deaths; more (a wipe) and
// it's a line each.
const HITS_UP_TO = 2;
// At most this many deaths are written out on a card; the rest are counted.
const LINES_UP_TO = 5;

let look = { who: "party", seconds: 8, hits: 5, effects: true, sound: false, sound_choice: "chime" };
// The last death seen (null: not asked yet, so the first answer only says where to start).
let seq = null;
let editing = false;
// The cards up: { box, deaths, first, last, timer }, newest first.
let cards = [];

window.addEventListener("message", (e) => {
  if (e.data && e.data.type === "gc-editing") {
    editing = !!e.data.on;
    drawSample();
  }
});

const secs = (s) => `${s < 10 ? s.toFixed(1) : Math.round(s)}s`;

// The last hit of the killing blow, of those listed.
function killingHit(d) {
  const hits = d.hits || [];
  for (let i = hits.length - 1; i >= 0; i--) if (hits[i].kill) return hits[i];
  return null;
}

// What it was: "Sample skill", else the skill's number.
const skillText = (name, id) => name || (id ? `skill ${id}` : "?");

function effectChip(x) {
  const label = x.name || `#${x.effect}`;
  const chip = el("span", `dp-effect${x.from_mob ? " mob" : ""}`);
  chip.append(iconFor(x.icon_key, label, () => redrawAll()));
  // A mob's is named: it's what most often explains a death (held, slowed, burning).
  if (x.from_mob) chip.append(el("span", "dp-effect-name", label));
  if (x.stacks > 1) chip.append(el("span", "dp-effect-stacks", `×${x.stacks}`));
  chip.title = `${label}${x.from_mob ? " (from a mob)" : ""}${x.left_ms != null ? ` · ${secs(x.left_ms / 1000)} left` : ""} · on for ${secs(x.age_ms / 1000)}`;
  return chip;
}

// One death on a card: who (unless the card's title says, it being alone), by what; their
// HP and the blow; the hits (when `withHits`); the effects on them.
function deathLine(c, withHits, named) {
  const d = c.death;
  const box = el("div", `dp-death${c.you ? " you" : ""}`);
  const head = el("div", "dp-who");
  if (named) head.append(el("span", "dp-name", c.you ? "you" : d.name));
  const kill = killingHit(d);
  if (d.skill) {
    const by = d.killer ? ` · ${d.killer}` : "";
    head.append(el("span", "dp-by", `${skillText(d.skill_name, d.skill)}${by}`));
  } else if (d.blow != null && kill) {
    // The game named no skill, but a hit had just taken all their HP (a tick over time).
    head.append(el("span", "dp-by", `${skillText(kill.skill_name, kill.skill)} · ${kill.from}`));
  } else {
    // Nothing hit them at the end (a scripted kill, most likely); with no fight on,
    // nothing was kept to tell.
    head.append(el("span", "dp-by scripted", c.in_fight ? "no killing hit" : "no skill named"));
  }
  box.append(head);
  // Their HP and the blow: before it, and what it hit for in all; with no killing blow,
  // the last HP they had.
  let hp = null;
  if (d.blow != null && d.hp_before != null) {
    const many = d.blow_hits > 1 ? ` in ${d.blow_hits} hits` : "";
    const over = d.blow > d.hp_before ? ` (${fmt(d.blow - d.hp_before)} over)` : "";
    hp = `${fmt(d.hp_before)} HP, hit for ${fmt(d.blow)}${many}${over}`;
  } else if (c.hp_last != null) {
    hp = `had ${fmt(c.hp_last)} HP`;
  }
  if (hp || !c.in_fight) box.append(el("div", "dp-hp", [hp, c.in_fight ? "" : "no fight on: no hits kept"].filter(Boolean).join(" · ")));
  if (withHits && (d.hits || []).length) {
    const list = el("ol", "dp-hits");
    for (const h of d.hits) {
      const li = el("li", `dp-hit${h.kill ? " kill" : ""}`);
      li.append(
        // Under a twentieth of a second before (the killing blow, as the death's message
        // came a moment after it): "0", not "−0.0s".
        el("span", "dp-hit-at", h.before_s >= 0.05 ? `−${secs(h.before_s)}` : "0"),
        el("span", "dp-hit-skill", `${skillText(h.skill_name, h.skill)}${h.dot ? " ·dot" : ""}`),
        el("span", "dp-hit-amount", fmt(h.amount)),
      );
      list.append(li);
    }
    box.append(list);
  }
  if ((d.effects || []).length) {
    const fx = el("div", "dp-effects");
    for (const x of d.effects) fx.append(effectChip(x));
    box.append(fx);
  }
  return box;
}

// A card's contents: its title, then each death (the first few written out).
function fill(card) {
  const ds = card.deaths;
  const title = el("div", "dp-title");
  if (ds.length === 1) {
    title.append(el("span", "dp-skull", "☠"), el("span", "", `${ds[0].you ? "you" : ds[0].death.name} died`));
  } else {
    // "3 died", and to what when it was one move.
    const skills = new Set(ds.map((c) => c.death.skill));
    const one = skills.size === 1 && ds[0].death.skill ? ` to ${skillText(ds[0].death.skill_name, ds[0].death.skill)}` : "";
    title.append(el("span", "dp-skull", "☠"), el("span", "", `${ds.length} died${one}`));
  }
  const kids = [title];
  for (const c of ds.slice(0, LINES_UP_TO)) kids.push(deathLine(c, ds.length <= HITS_UP_TO, ds.length > 1));
  if (ds.length > LINES_UP_TO) kids.push(el("div", "dp-more", `+${ds.length - LINES_UP_TO} more`));
  card.box.replaceChildren(...kids);
}

// A card goes once its time is up: it fades, then it's taken away.
function keep(card) {
  clearTimeout(card.timer);
  card.box.classList.remove("leave");
  card.timer = setTimeout(() => {
    card.box.classList.add("leave");
    card.timer = setTimeout(() => {
      card.box.remove();
      cards = cards.filter((c) => c !== card);
      drawSample();
    }, LEAVE_MS);
  }, look.seconds * 1000);
}

function add(c) {
  // Close enough to the newest card's last death: on that card (its time starts again).
  const near = cards.find((k) => !k.sample && c.at_ms - k.last <= SAME_MOMENT_MS && c.at_ms >= k.first);
  if (near) {
    near.deaths.push(c);
    near.last = Math.max(near.last, c.at_ms);
    fill(near);
    keep(near);
    return;
  }
  const card = { box: el("section", "dp-card enter"), deaths: [c], first: c.at_ms, last: c.at_ms, timer: 0 };
  fill(card);
  cards.unshift(card);
  $("panel").prepend(card.box);
  // In from where it starts on the next frame: a transition, not a frame loop.
  requestAnimationFrame(() => requestAnimationFrame(() => card.box.classList.remove("enter")));
  keep(card);
  if (look.sound) window.parent.postMessage({ type: "gc-sound", choice: look.sound_choice || "chime", chime: "death" }, "*");
}

function redrawAll() {
  for (const card of cards) fill(card);
}

// The sample card while arranging, made up: so the widget can be placed and its look seen.
const SAMPLE = {
  seq: 0,
  at_ms: 0,
  you: false,
  in_fight: true,
  hp_last: 4210,
  death: {
    name: "Testchanter",
    skill: 1,
    skill_name: "Sample skill",
    killer: "Sample boss",
    hp_before: 4210,
    blow: 9800,
    blow_hits: 1,
    hits: [
      { before_s: 2.4, skill: 2, skill_name: "Sample strike", from: "Sample boss", amount: 3900, dot: false },
      { before_s: 1.1, skill: 3, skill_name: "Sample burn", from: "Sample boss", amount: 1250, dot: true },
      { before_s: 0, skill: 1, skill_name: "Sample skill", from: "Sample boss", amount: 9800, dot: false, kill: true },
    ],
    effects: [
      { effect: 1, name: "Sample debuff", icon_key: null, stacks: 1, from_mob: true, left_ms: 3000, age_ms: 2500 },
      { effect: 2, name: "Sample buff", icon_key: null, stacks: 2, from_mob: false, left_ms: 8000, age_ms: 4000 },
    ],
  },
};
function drawSample() {
  const shown = cards.find((c) => c.sample);
  const want = editing && !cards.some((c) => !c.sample);
  if (shown && !want) {
    shown.box.remove();
    cards = cards.filter((c) => c !== shown);
  } else if (!shown && want) {
    const hits = SAMPLE.death.hits.slice(-look.hits);
    const sample = { ...SAMPLE, death: { ...SAMPLE.death, hits, effects: look.effects ? SAMPLE.death.effects : [] } };
    const card = { box: el("section", "dp-card sample"), deaths: [sample], first: 0, last: 0, timer: 0, sample: true };
    fill(card);
    cards.push(card);
    $("panel").append(card.box);
  }
}

let asking = false;
async function poll() {
  if (asking || document.hidden) return;
  asking = true;
  try {
    const r = await invoke("death_popup", { after: seq });
    const lookChanged = JSON.stringify(r.look) !== JSON.stringify(look);
    look = r.look;
    seq = r.seq;
    for (const c of r.cards) add(c);
    // A real card takes the sample's place.
    if (r.cards.length) drawSample();
    if (lookChanged && cards.some((c) => c.sample)) {
      // The sample in the new look.
      cards.filter((c) => c.sample).forEach((c) => c.box.remove());
      cards = cards.filter((c) => !c.sample);
      drawSample();
    }
  } catch {
    // Next time, then.
  }
  asking = false;
}

// On the clock's ticks, with the other widgets (theme.js).
onTick(POLL_MS, poll);
poll();
