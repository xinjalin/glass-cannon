// The arcana page: the levels you want your skills to get from your Arcana, whether the
// game's cards can give them together, and the six cards that give exactly those, held
// against the ones you wear; and what your character's own skill levels become with them.
//
// Loaded while it isn't the page shown, it asks where it stands (arcana_setup: local, quick)
// and no more until it is. Then your own cards are looked up in the official character index
// (arcana_cards: the only ask that goes online, and only with character lookups on), and
// again when you come back to the page on another character.
// Without them the plan starts from nothing, and the page says so.
//
// Every change asks the app for a new plan (arcana_plan), one at a time: a change made while
// one is on its way is asked once that's back. A stepper moves only through the levels the
// app says can be reached; those of the other skills change with every step, so a click on
// another skill waits for the answer first (a few milliseconds).
//
// What's worked out here, and the words, are arcanaplan.js's. Everything from the app is set
// with textContent, never innerHTML.
//
// On the page a skill is one row: what's asked of it at its left, and what your own level of
// it becomes at the end. They are two lists (#skills, and #level-list, which has nothing to
// set) laid beside each other row by row, by arcana.css.

const A = ArcanaPlan;
const SAVE_MS = 400;
const VIEWS = {
  current: "The cards you wear now",
  planned: "The cards that give the levels asked",
  changes: "What to do to get from the cards you wear to the planned ones",
};

let setup = null;
// The class shown (null: pick one), and what's asked for it.
let cls = null;
let plan = A.copy(null);
// The page has been up: it's built.
let started = false;
// The planner's last answer, for the plan and cards it was asked with; and why there's none.
let answer = null;
let planError = "";
// Whose cards that was (`worn` as it was then).
let answerFor = null;
// Your character's cards as looked up, whatever their class; why they couldn't be; and
// whether they're being read.
let worn = null;
let wornError = "";
let reading = false;
// Who they were last asked for, as arcana_setup had them (null: not known, or not asked).
let cardsOf = null;
// The view picked (null: changes once something's asked for, the worn cards before that).
let picked = null;

const button = (className, what, title, click) => {
  const b = el("button", className);
  if (what) b.append(...[what].flat());
  b.type = "button";
  if (title) b.title = title;
  b.addEventListener("click", click);
  return b;
};
// A sign (pagekit.css's) before a word of its size.
const sign = (name) => GCKit.icon(name, "small");
// The first letter of a sentence of the app's as a sentence of the page's has it.
const sentence = (text) => String(text).replace(/^\p{Ll}/u, (c) => c.toUpperCase());
// Texts of the game's as they're drawn: round brackets for its square ones.
const drawn = (text) => String(text).replaceAll("[", "(").replaceAll("]", ")");
// A stat's name: "Time [Siel]" is Time, and Siel standing back beside it.
function statName(name) {
  const n = el("span", "ar-stat-name");
  const [, what, whose] = /^(.*\S)\s*\[([^[\]]+)\]$/.exec(name) || [null, name, ""];
  n.append(drawn(what));
  if (whose) n.append(" ", el("span", "gk-note", whose));
  return n;
}
const gradeClass = (g) => (g ? ` grade-${String(g).toLowerCase().replace(/[^a-z]/g, "")}` : "");
const skillOf = (id) => (setup ? setup.skills.find((s) => s.id === id) : null) || null;
const planned = () => setup.kinds.filter((k) => k.carries === "skills");
// The cards the plan starts from: yours, when they're the class shown's.
const mine = () => (worn && worn.class === cls ? worn.cards : []);
// (Someone who wears none has no cards of any class.)
const cardsKnown = () => !!worn && (worn.class === cls || !worn.cards.length);
const wornBy = () => A.byKind(mine(), setup.kinds);
const targetOf = (id) => plan.targets[id] || 0;
const viewShown = () => picked || (A.anyWish(plan) ? "changes" : "current");
// A skill's name: the class's list has it, or (an odd one on a worn card) the card.
function nameOf(id) {
  const s = skillOf(id);
  if (s) return s.name || "Unnamed";
  for (const c of mine()) for (const on of c.skills) if (on.id === id && on.name) return on.name;
  return `Skill ${id}`;
}

// ---------------------------------------------------------------- asking

// The setup in flight: a later one makes an earlier one's answer stale.
let asked = 0;
let loading = false;
// Your cards are to be read: the page came up, or another character did.
let owed = false;
// The class shown is one whose tab was clicked, not the one the page opened on.
let byHand = false;
// That class, should the launcher have let the page go since (for this run of the app).
const CLASS_KEY = "arcana-class";
let kept = null;
try {
  kept = JSON.parse(sessionStorage.getItem(CLASS_KEY));
  byHand = kept !== null;
} catch {
  // Not remembered, then.
}
// Shows the page as you come to it: on the class you're playing, or on the one whose tab you
// clicked.
const come = () => show(byHand ? (started ? cls : kept) : null, true);

// Asks where things stand and shows it: for a class picked, or (null) the one to open on.
// `opening`: the page was just shown.
async function show(code, opening) {
  const ask = ++asked;
  loading = true;
  if (code === null) byHand = false;
  await flush();
  const s = await invoke("arcana_setup", { class: code }).catch(() => null);
  if (ask !== asked) return;
  loading = false;
  // (Refused as the page opens: nothing's being read. The next answer writes over it.)
  if (!s && !setup) {
    $("empty-what").textContent = "Couldn't read your plan";
    $("empty-why").textContent = "Leave the page and come back to try again.";
  }
  if (!s || !s.showing) {
    if (setup) setup.showing = false;
    return;
  }
  // You're playing another class than before: it's shown, unless another one's tab was picked.
  const yours = setup ? setup.your_class : null;
  if (started && code === cls && code !== null && s.your_class !== null && s.your_class !== yours && s.your_class !== cls && (!byHand || cls === yours)) return show(null, opening);
  const lookups = setup ? setup.lookups : null;
  const other = !started || s.class !== cls;
  setup = s;
  started = true;
  // Another character than the cards were asked for: those are no longer yours.
  const you = youNow();
  const another = you !== null && you !== cardsOf;
  if (another) {
    worn = null;
    wornError = "";
  }
  if (opening || another || lookups === false) owed = true;
  if (other) {
    cls = s.class;
    plan = A.copy(s.plan);
    answer = null;
    planError = "";
    picked = null;
    later.length = 0;
    $("view").scrollTop = 0;
    build();
  }
  if (!s.lookups) {
    cardsAsked++;
    reading = false;
    worn = null;
    wornError = "";
    // (They're read when lookups are on again.)
    owed = false;
    cardsOf = you;
  } else if (owed && (!reading || another)) loadCards(false);
  draw();
  if (other || opening || another || lookups !== s.lookups) replan(null);
}

const youNow = () => (setup && setup.you ? `${setup.you.server} ${setup.you.name}` : null);
let cardsAsked = 0;
// Reads your cards: from the app's memory of the last 5 minutes when it has them, or afresh.
async function loadCards(fresh) {
  const ask = ++cardsAsked;
  cardsOf = youNow();
  owed = false;
  reading = true;
  drawMine();
  let got = null;
  let error = "";
  try {
    // (Refused as the page was left, it isn't asked again as it was, inshell.js's way: the
    // page asks for the rest itself, below or as it's shown.)
    got = await invoke("arcana_cards", { fresh }, { wanted: () => false });
  } catch (e) {
    // (Left meanwhile: no reason to give, it's asked for again as the page is shown.)
    error = setup && setup.showing ? String(e) : "";
  }
  if (ask !== cardsAsked) return;
  reading = false;
  wornError = error;
  // (One that failed leaves the cards it had: they're still the last ones seen.)
  if (got) worn = got;
  // The page was left and shown again meanwhile. Cards read are as good; a read the
  // leaving cut short is made again.
  if (owed && !got && setup.showing) return loadCards(false);
  owed = false;
  draw();
  replan(null);
}

// One plan at a time. `wanted`: something changed since the one on its way was asked.
let wanted = false;
let busy = false;
// The skill whose target alone was changed since the last answer; null for anything else.
let busyWith = null;
// Clicks on other skills meanwhile, for when their reachable levels are known.
const later = [];

async function replan(skill) {
  if (!setup || !setup.showing || cls === null || setup.problem) return;
  busyWith = !busy || busyWith === skill ? skill : null;
  wanted = true;
  if (busy) return;
  busy = true;
  while (wanted) {
    wanted = false;
    let got = null;
    let error = "";
    const from = worn;
    try {
      got = await invoke("arcana_plan", { class: cls, plan: A.ask(plan, wornBy()), cards: mine() });
    } catch (e) {
      error = String(e);
    }
    // (Something changed meanwhile: this one is about what was, and isn't shown.)
    if (wanted) continue;
    answer = got;
    planError = error;
    answerFor = from;
  }
  busy = false;
  if (!answer) later.length = 0;
  draw();
  while (!busy && later.length) later.shift()();
}

// Does `change` to a skill's target now, or once its reachable levels are known.
function touch(skill, change) {
  if (busy && busyWith !== skill) later.push(change);
  else change();
}

// Takes a new plan: shown, saved and asked about.
function take(next, skill = null) {
  // The view goes back to choosing itself when the first wish comes, or the last goes.
  if (A.anyWish(next) !== A.anyWish(plan)) picked = null;
  plan = next;
  save();
  draw();
  replan(skill);
}

// Kept by the app a moment after the last change, or at once when the class changes.
let unsaved = null;
let saving = 0;
function save() {
  // (Another class's last change goes out first: a tab was clicked while it waited.)
  if (unsaved && unsaved.class !== cls) flush();
  unsaved = { class: cls, plan: A.copy(plan) };
  clearTimeout(saving);
  saving = setTimeout(flush, SAVE_MS);
}
async function flush() {
  clearTimeout(saving);
  if (!unsaved) return;
  const what = unsaved;
  unsaved = null;
  await invoke("save_arcana_plan", what).catch(() => {});
}

// ---------------------------------------------------------------- pictures

// Pictures come one by one: the page is drawn again once for all of a moment's.
let frame = 0;
function soon() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (started) draw();
  });
}
// Card and class pictures by name, asked for once each. Undefined: not here yet.
const arts = new Map();
function picture(key, command, args) {
  if (!arts.has(key)) {
    arts.set(key, undefined);
    invoke(command, args)
      .then((url) => {
        arts.set(key, url || null);
        soon();
      })
      .catch(() => arts.set(key, null));
  }
  return arts.get(key);
}
// Puts a picture (or its first letter) into `holder`, leaving one that's already there.
function put(holder, url, letter) {
  const key = url || `blank ${letter}`;
  if (holder.shows === key) return;
  holder.shows = key;
  if (!url) {
    holder.replaceChildren(el("span", "ar-blank", letter));
    return;
  }
  const img = el("img");
  img.src = url;
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  // One that doesn't load leaves the letter, not a broken picture.
  img.addEventListener("error", () => holder.replaceChildren(el("span", "ar-blank", letter)));
  holder.replaceChildren(img);
}
// A card's picture: the app's own by name, else (a card the data doesn't have) the index's.
function putArt(holder, card, kind) {
  const own = card && card.icon ? picture(card.icon, "collection_icon", { icon: card.icon }) : null;
  put(holder, own || (own === null && card && card.picture) || null, kind.name[0]);
}
const skillIcon = (id) => {
  const s = skillOf(id);
  return iconFor(s ? s.icon : null, nameOf(id), soon);
};

// ---------------------------------------------------------------- the page's parts

// Built once for a class, then only written over: a stepper keeps the cursor through every
// answer, and a list being picked from isn't closed.
const rows = new Map();
const cards = new Map();
const levels = new Map();

// The class tabs, once: the one just pressed keeps the keyboard's focus.
function buildClasses() {
  if ($("classes").children.length) return;
  const tabs = setup.classes.map((c) => {
    const b = button("gk-cell ar-class", undefined, "", () => {
      if (c.code === cls) return;
      byHand = true;
      // (Saved even with nothing asked yet: it's the class to open on when yours isn't known.)
      show(c.code, false).then(() => {
        if (cls === c.code) save();
      });
    });
    b.setAttribute("role", "tab");
    b.dataset.code = c.code;
    b.append(el("span", "ar-class-icon"), el("span", "gk-cut", c.name));
    return b;
  });
  $("classes").replaceChildren(...tabs);
}

function build() {
  buildClasses();
  rows.clear();
  $("skills").replaceChildren(...groups(skillRow, ASK_HEADS));
  levels.clear();
  $("level-list").replaceChildren(...groups(levelRow, LEVEL_HEADS));

  $("views").replaceChildren(
    ...Object.entries(VIEWS).map(([v, title]) => {
      const b = button("", v, title, () => {
        picked = v;
        drawCards();
      });
      b.setAttribute("role", "tab");
      b.dataset.view = v;
      return b;
    }),
  );

  cards.clear();
  $("cards").replaceChildren(...planned().map(cardPlace));
}

// The columns' heads, and what each is in full. (The name's is its group's.)
const ASK_HEADS = [
  ["Worn", "The levels the cards you wear give it"],
  ["Wanted", "The levels it should get from your six cards together: - is no wish"],
  ["Max", "The most it can get with your other targets as they are"],
  ["", ""],
];
const LEVEL_HEADS = [["Your level", "Your character's own level of it, as the character index has it: now, and with the six cards as planned"]];

// The class's skills under the small card that carries them, a `row` each.
function groups(row, heads) {
  return planned()
    .filter((k) => k.pools.length === 1)
    .map((kind) => {
      const own = setup.skills.filter((s) => s.kind === kind.id);
      const group = el("section", "ar-group");
      const name = el("h3", "gk-label ar-group-name", kind.name);
      name.append(el("span", "gk-note", own.some((s) => s.passive) ? "passives" : "actives"));
      const head = el("div", "ar-heads");
      head.append(name, ...heads.map(([word, title]) => {
        const h = el("span", "", word);
        h.title = title;
        return h;
      }));
      const list = el("ol", "list");
      list.append(...own.map(row));
      group.append(head, list);
      return group;
    });
}

function skillRow(s) {
  const li = el("li", "ar-skill");
  const r = { id: s.id, li, typing: false };
  r.icon = el("span", "ar-skill-icon");
  const name = nameOf(s.id);
  r.name = el("span", "ar-skill-name gk-cut", name);
  r.name.title = s.name || `Unnamed, skill ${s.id}`;
  // (The word is for who reads a row by itself: the columns' heads say it to the eye.)
  r.now = el("span", "ar-now gk-num");
  r.nowIs = el("b");
  r.now.append(el("span", "ar-word", "now"), " ", r.nowIs);
  const move = (dir) =>
    touch(s.id, () => {
      const to = reachableOf(s.id) && A.step(reachableOf(s.id), targetOf(s.id), dir);
      if (to !== null) take(A.withTarget(plan, s.id, to), s.id);
    });
  r.less = button("ar-step", sign("minus"), "", () => move(-1));
  r.less.setAttribute("aria-label", `${name}: fewer levels`);
  r.more = button("ar-step", sign("plus"), "", () => move(1));
  r.more.setAttribute("aria-label", `${name}: more levels`);
  r.box = el("input", "ar-target");
  r.box.type = "text";
  r.box.inputMode = "numeric";
  r.box.maxLength = 3;
  r.box.autocomplete = "off";
  r.box.setAttribute("role", "spinbutton");
  r.box.setAttribute("aria-label", `${name}: levels wanted`);
  r.box.addEventListener("focus", () => r.box.select());
  r.box.addEventListener("input", () => (r.typing = true));
  const typed = () => {
    if (!r.typing) return;
    r.typing = false;
    const text = r.box.value;
    touch(s.id, () => {
      const to = reachableOf(s.id) && A.snap(reachableOf(s.id), text);
      if (to === null || to === targetOf(s.id)) drawSkill(r);
      else take(A.withTarget(plan, s.id, to), s.id);
    });
  };
  r.box.addEventListener("change", typed);
  r.box.addEventListener("keydown", (e) => {
    // (What's shown is a whole level: the first key of another takes its place, wherever the
    // cursor is after an Enter, an arrow or a second click.)
    if (!r.typing && /^[\d-]$/.test(e.key)) r.box.select();
    if (e.key === "Enter") typed();
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      typed();
      move(e.key === "ArrowUp" ? 1 : -1);
    } else if (e.key === "Escape" && r.typing) {
      // (Esc takes back what was typed; the next one leaves the page.)
      e.stopPropagation();
      r.typing = false;
      drawSkill(r);
    }
  });
  r.max = el("span", "ar-max gk-num");
  r.maxWord = el("span", "ar-word");
  r.maxIs = el("b");
  r.met = el("span", "ar-met");
  const stepper = el("span", "gk-stepper small ar-stepper");
  stepper.append(r.less, r.box, r.more);
  li.append(r.icon, r.name, r.now, stepper, r.max, r.met);
  rows.set(s.id, r);
  return li;
}
function levelRow(s) {
  const li = el("li", "ar-own");
  const r = { id: s.id, li };
  r.icon = el("span", "ar-skill-icon");
  r.name = el("span", "ar-own-name", nameOf(s.id));
  r.now = el("span", "ar-own-now gk-num");
  r.to = el("span", "ar-own-to gk-num");
  r.mark = el("span", "ar-mark");
  li.append(r.icon, r.name, r.now, r.to, r.mark);
  levels.set(s.id, r);
  return li;
}
// The app's word on a skill (its levels now and those it can reach); null with no answer.
const said = (id) => (answer && answer.skills.find((s) => s.id === id)) || null;
const reachableOf = (id) => (said(id) ? said(id).reachable : null);

// A card's face, laid out as the game's own tooltip: the head in its grade's colour (its
// enchant and name, its grade and kind, its item level, its enchants and its picture), and
// the stat lines under it.
function cardFace(kind) {
  const f = { kind, head: el("div", "ar-band"), stats: el("div", "ar-main") };
  f.name = el("div", "ar-card-name");
  f.art = el("span", "ar-art");
  f.sub = el("div", "ar-card-sub");
  f.level = el("div", "ar-card-level");
  f.marks = el("div", "ar-dots");
  f.marks.setAttribute("role", "img");
  f.head.append(f.name, f.art, f.sub, f.level, f.marks);
  return f;
}

function cardPlace(kind) {
  const li = el("li", "ar-card");
  const c = { kind, li, face: cardFace(kind) };
  c.act = el("div", "ar-act");
  c.list = el("ol", "list ar-rows");
  c.family = el("select", "gk-select ar-family");
  c.family.setAttribute("aria-label", `${kind.name}: family`);
  c.family.addEventListener("change", () => {
    const on = wornBy().get(kind.id);
    take(A.withFamily(plan, kind.id, Number(c.family.value) || null, on ? on.family : null));
  });
  const flag = (name, text) => {
    const b = button("gk-chip ar-flag", text, "", () => take(A.withFlag(plan, name, kind.id, !plan[name].includes(kind.id))));
    b.setAttribute("aria-label", `${kind.name}: ${text}`);
    return b;
  };
  c.keep = flag("keep", "Keep");
  c.fresh = flag("new_card", "New card");
  c.flags = el("div", "ar-flags");
  c.flags.append(c.keep, c.fresh);
  const foot = el("div", "ar-card-foot");
  foot.append(c.family, c.flags);
  const body = el("div", "ar-body");
  body.append(c.face.stats, c.list);
  li.append(c.face.head, c.act, body, foot);
  cards.set(kind.id, c);
  return li;
}

// ---------------------------------------------------------------- drawing

function draw() {
  if (!started) return;
  const why = setup.problem ? ["The Arcana data is missing", sentence(setup.problem)] : cls === null ? ["Pick your class", "The plan is for one class at a time. Yours is picked by itself once the meter knows your character."] : null;
  $("empty").hidden = !why;
  setText($("empty-what"), why ? why[0] : "");
  setText($("empty-why"), why ? why[1] : "");
  $("view").hidden = !!why;
  $("plan").hidden = !!why;
  drawClasses();
  drawMine();
  drawCredit();
  if (why) return;
  drawAsked();
  for (const r of rows.values()) drawSkill(r);
  drawCards();
  drawLevels();
  drawStats();
  drawSets();
}

function drawClasses() {
  for (const b of $("classes").children) {
    const code = Number(b.dataset.code);
    const yours = code === setup.your_class;
    b.setAttribute("aria-selected", String(code === cls));
    b.title = yours ? "The class you're playing" : "";
    const said = b.children[2];
    if (yours && !said) b.append(el("span", "gk-tag", "You"));
    else if (!yours && said) said.remove();
    put(b.children[0], picture(`class ${code}`, "class_icon", { code }), "");
  }
}

// Whose cards the plan starts from, or that it starts from nothing and why.
function drawMine() {
  const className = (code) => (setup.classes.find((c) => c.code === code) || {}).name;
  const who = worn ? [worn.name, worn.server_name].filter(Boolean).join(", ") : "";
  let text;
  let warn = false;
  if (!setup.lookups) {
    text = "Character lookups are off (Settings, General), so your cards can't be read: planning from nothing";
    warn = true;
  } else if (reading && !worn) text = "Reading your cards… Planning from nothing until they're here";
  else if (!worn) {
    text = wornError ? `Couldn't read your cards: ${wornError}. Planning from nothing` : "Your cards haven't been read: planning from nothing";
    warn = true;
  } else {
    if (cls !== null && worn.class !== cls && worn.cards.length) {
      const of = className(worn.class);
      text = of ? `${worn.name} is ${/^[AEIOU]/.test(of) ? "an" : "a"} ${of}, so those cards don't count here: planning from nothing` : `The index doesn't say which class ${worn.name}'s cards are for: planning from nothing`;
    } else if (!worn.cards.length) text = `${worn.name} wears no Arcana: planning from nothing`;
    else text = `Your cards: ${who}. Read at ${timeOfDay(worn.fetched_ms)}`;
    if (reading) text += ". Reading them again…";
    else if (wornError) {
      text += `. Couldn't read them again: ${wornError}`;
      warn = true;
    }
  }
  setText($("mine-said"), text);
  $("mine").className = `gk-state ${warn ? "warn" : reading ? "now" : worn && worn.class === cls && worn.cards.length ? "ok" : ""}`;
  $("reload").disabled = !setup.lookups || reading;
  // (Only where the launcher has a way to its settings.)
  $("open-settings").hidden = setup.lookups || !(window.GCInShell && window.GCInShell.settings);
}

function drawCredit() {
  const from = `Which skills a card can carry is from NCSOFT's published Arcana table (the Korean one${setup.table_date ? `, ${setup.table_date}` : ""}).`;
  setText($("credit-from"), `Which skill an enchant raises, or refining gives, is random in the game: the plan is where your cards should end up. ${from}`);
}

function drawAsked() {
  const total = Object.values(plan.targets).reduce((n, v) => n + v, 0);
  const most = setup.rules.levels_most;
  const less = answer && answer.levels_fit < most ? `, ${answer.levels_fit} fit with the cards you keep` : "";
  setText($("asked-levels"), String(total));
  setText($("asked-of"), `of ${most} levels asked${less}`);
  $("asked").title = `${total} of ${most} levels asked${less}`;
  $("asked-bar").style.setProperty("--at", String(Math.min(100, (100 * total) / most)));
  $("clear").disabled = !A.anyTarget(plan);
  $("use-mine").disabled = !answer || !cardsKnown() || !answer.skills.some((s) => s.now > 0);
  const box = $("reasons");
  const lines = planError ? [planError] : answer && !answer.feasible ? answer.reasons.map((r) => r.text) : [];
  box.hidden = !lines.length;
  $("asked").classList.toggle("warn", !!lines.length);
  const hint = lines.length && !planError ? wayOut() : "";
  // (Read out when it changes, so not written again when it hasn't.)
  const key = [...lines, hint].join("\n");
  if (box.shows === key) return;
  box.shows = key;
  const head = el("p", "ar-reasons-head");
  head.append(sign("warning"), planError ? "No plan could be made" : "These levels can't all be reached");
  box.replaceChildren(...(lines.length ? [head, ...lines.map((t) => el("p", "ar-reason", drawn(sentence(t))))] : []));
  if (hint) box.append(el("p", "gk-note", hint));
}
// What to do about targets that don't work, under the reasons.
function wayOut() {
  if (answer.skills.some((s) => A.reach(s, false).text)) return "Any one level marked \"try\" below would make them work";
  // (Past what six cards hold, letting a card go is not enough.)
  const kept = A.ask(plan, wornBy()).keep.length > 0 && answer.levels_asked <= answer.levels_most;
  return `No change to one level makes them work: take some targets off${kept ? ", or let a kept card go" : ""}`;
}

// (An icon that's there stays: it's the same one.)
function drawIcon(r) {
  if (r.drawn) return;
  const icon = skillIcon(r.id);
  r.drawn = icon.iconKey !== undefined;
  r.icon.replaceChildren(icon);
}

function drawSkill(r) {
  const s = said(r.id);
  const target = targetOf(r.id);
  const known = cardsKnown();
  drawIcon(r);
  setText(r.nowIs, String(s && known ? s.now : "?"));
  r.now.title = known ? "Levels from the cards you wear" : "Your cards aren't known";
  const can = s ? s.reachable : [];
  // (A stepper waits for its first answer: until then what can be reached isn't known.)
  r.less.disabled = !s || A.step(can, target, -1) === null;
  r.more.disabled = !s || A.step(can, target, 1) === null;
  r.box.disabled = !s;
  if (!r.typing) {
    const text = target ? String(target) : "-";
    if (r.box.value !== text) r.box.value = text;
  }
  r.box.setAttribute("aria-valuenow", String(target));
  r.box.setAttribute("aria-valuetext", target ? String(target) : "no wish");
  const reach = s ? A.reach({ ...s, target }, answer.feasible) : { text: "", title: "" };
  const [word, ...is] = reach.text.split(" ");
  setText(r.maxWord, word);
  setText(r.maxIs, is.join(" "));
  if (!!word !== r.max.children.length > 0) r.max.replaceChildren(...(word ? [r.maxWord, " ", r.maxIs] : []));
  r.max.title = s && s.kept ? `${reach.title}${reach.title ? ". " : ""}The cards you keep give ${s.kept}` : reach.title;
  r.max.classList.toggle("try", !!s && !answer.feasible && !!reach.text);
  r.box.title = r.max.title;
  const met = s ? A.metMark(s, target, known) : null;
  r.met.className = `ar-met${met ? ` ${met.cls}` : ""}`;
  if (r.met.shows !== (met ? met.word : "")) {
    r.met.shows = met ? met.word : "";
    r.met.replaceChildren(...(met ? [sign(met.sign), el("span", "ar-word", met.word)] : []));
  }
  r.met.title = met ? met.title : "";
  r.li.classList.toggle("asked", target > 0);
}

// Writes a card's face (null: no card), or `none` under the kind's name when there is none.
function drawFace(f, face, none, card) {
  putArt(f.art, card, f.kind);
  const plus = face ? el("span", `ar-plus${face.enchant.cls ? ` ${face.enchant.cls}` : ""}`, A.signed(face.enchant)) : null;
  f.name.replaceChildren(...(plus ? [plus, " "] : []), (face && face.name) || f.kind.name);
  f.name.title = f.name.textContent;
  f.sub.replaceChildren(...(face ? [el("span", "ar-grade", face.grade), ` ${f.kind.name}`] : [none]));
  f.level.hidden = !face || face.level === null;
  const extra = face && face.enchant.now ? el("span", `ar-item-plus${face.enchant.cls ? ` ${face.enchant.cls}` : ""}`, `(+${face.enchant.now})`) : null;
  f.level.title = face && face.enchant.was !== null ? `Item level ${face.level}${face.enchant.was ? ` (+${face.enchant.was})` : ""} now` : "";
  f.level.replaceChildren(...(f.level.hidden ? [] : ["Item level ", el("b", undefined, String(face.level)), ...(extra ? [" ", extra] : [])]));
  f.marks.hidden = !face || !face.marks.length;
  f.marks.replaceChildren(...(face ? face.marks.map((m) => el("i", m)) : []));
  f.marks.title = face ? A.enchantsSaid(face.marks) : "";
  f.marks.setAttribute("aria-label", f.marks.title);
  f.stats.hidden = !face || !face.stats.length;
  f.stats.replaceChildren(
    ...(face ? face.stats : []).map((s) => {
      const p = el("div", "ar-stat-line");
      const value = el("span", "ar-stat-value", s.value);
      if (s.extra) value.append(" ", el("span", `ar-stat-extra${s.cls ? ` ${s.cls}` : ""}`, `(${s.extra})`));
      if (s.note) {
        value.append(" ", el("span", "ar-stat-note", s.note));
        p.title = "What it gives now: what the enchants to come add to this card's stat isn't known";
      }
      p.append(statName(s.name), value);
      return p;
    }),
  );
}

// A line of a card: a skill, its level (a move), and (in the changes) what becomes of it.
function line(id, level, more = {}) {
  const li = el("li", `ar-row${more.cls ? ` ${more.cls}` : ""}${more.mark ? ` moved ${more.mark.cls}` : ""}`);
  const name = nameOf(id);
  const word = el("span", "ar-row-name", name);
  const said = [more.mark ? more.mark.word : "", more.title].filter(Boolean).join("; ");
  li.title = said ? `${name}: ${said}` : name;
  const num = el("span", "ar-row-level");
  num.append(el("span", "ar-word", "Lv"), " ", el("span", "ar-level", A.signed(level)));
  if (more.mark) {
    const mark = el("span", `ar-mark ${more.mark.cls}`, more.mark.short);
    if (more.mark.sign) mark.append(sign(more.mark.sign));
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", more.mark.word);
    num.append(" ", mark);
  }
  li.append(skillIcon(id), word, num);
  return li;
}
const FILLER = "no target, it only fills the card";

function drawCards() {
  const view = viewShown();
  for (const b of $("views").children) b.setAttribute("aria-selected", String(b.dataset.view === view));
  const by = wornBy();
  drawTodo(view);
  let filler = false;
  for (const c of cards.values()) {
    const on = by.get(c.kind.id) || null;
    const to = answer ? answer.cards.find((p) => p.kind === c.kind.id) || null : null;
    const works = !!to && answer.feasible;
    const shown = view === "current" ? on : to;
    const face = view === "current" ? A.face(view, on, null, setup) : works ? A.face(view, on, to, setup) : null;
    c.li.className = `ar-card ${view}${gradeClass(face && face.grade)}`;
    const lines = [];
    let none = "Nothing worn";
    let act = null;
    if (view === "current") {
      if (on) for (const s of on.skills) lines.push(line(s.id, A.move(null, s.level)));
      else none = reading && !worn ? "Reading…" : cardsKnown() ? "Nothing worn" : worn ? "None for this class" : "Not known";
    } else if (!works) none = answer ? "No plan while the levels don't work" : planError ? "No plan" : "…";
    else {
      const kept = to.action === "kept";
      for (const row of to.rows) {
        const free = row.filler && !!row.new && !kept;
        filler = filler || free;
        const cls = free ? "filler" : "";
        const title = free ? FILLER : "";
        // A new card is shown as it should end up: it has no "before" of its own.
        if (view === "planned" || to.action === "new_card") {
          if (row.new) lines.push(line(row.new.id, A.move(null, row.new.level), { cls, title }));
          continue;
        }
        const mark = A.rowMark(row, to.action);
        // Another skill in its place: the old one struck out, the new one under it.
        if (row.change === "changed") lines.push(line(row.old.id, A.move(null, row.old.level), { cls: "out", title: `goes off the card, for ${nameOf(row.new.id)}` }));
        lines.push(line((row.new || row.old).id, A.levels(row), { cls: `${cls}${row.change === "gone" ? " out" : ""}`, title, mark }));
      }
      if (view === "changes") act = A.action(to, cardsKnown() && answer.cards_used);
    }
    drawFace(c.face, face, none, shown);
    c.act.hidden = !act;
    c.act.className = `ar-act${act ? ` ${act.cls}` : ""}`;
    c.act.replaceChildren(...(act ? [sign(act.sign), el("span", "ar-act-what", act.text), ...(act.why ? [el("span", "gk-note", act.why)] : [])] : []));
    c.list.replaceChildren(...lines);
    drawPicks(c, on);
  }
  setText($("cards-note"), filler ? "In italics: no target, it only fills its card" : "");
  $("cards-note").hidden = !filler;
}

// What there is to do for the plan, in the head; or, with nothing asked yet, what to do here.
function drawTodo(view) {
  const wish = A.anyWish(plan);
  // (With nothing asked the planner still fills every place: nobody's plan, so not told of
  // beside the cards you wear.)
  const work = answer && (wish || view !== "current") ? A.todo(answer) : null;
  $("how").hidden = wish || !!work || !$("reasons").hidden;
  const key = JSON.stringify(work);
  if ($("todo").shows === key) return;
  $("todo").shows = key;
  if (work && !work.length) {
    $("todo").replaceChildren(el("span", "gk-state ok", "Nothing to do: your cards already give this"));
    return;
  }
  $("todo").replaceChildren(
    ...(work || []).map(({ n, word }) => {
      const f = el("div", "gk-fig");
      f.append(el("b", undefined, String(n)), " ", el("span", undefined, word));
      return f;
    }),
  );
}

// (The global game's characters had it, not only Korea's.)
const seenEverywhere = (row) => !row.confirmed || row.confirmed === "global index";

// A card's family and its two switches.
function drawPicks(c, on) {
  const id = c.kind.id;
  const kept = !!on && plan.keep.includes(id);
  const fresh = !!on && plan.new_card.includes(id);
  const own = on ? on.family : null;
  const families = setup.families.filter((f) => f.kinds.includes(id));
  const key = `${own} ${families.length}`;
  if (c.family.shows !== key) {
    c.family.shows = key;
    c.family.replaceChildren(...(own ? [] : [new Option("Any family", "")]), ...families.map((f) => new Option(`${f.name}${f.id === own ? " (worn)" : seenEverywhere(f) ? "" : " (seen only in Korea so far)"}`, String(f.id))));
  }
  const value = String((!kept && plan.families[id]) || own || "");
  if (c.family.value !== value) c.family.value = value;
  c.family.disabled = kept;
  c.family.title = kept ? "The card is kept as it is" : on ? "The planned card's family: another than the worn card's means a new card" : "The planned card's family";
  c.flags.hidden = !on;
  c.keep.setAttribute("aria-pressed", String(kept));
  setText(c.keep, kept ? "✓ Keep" : "Keep");
  c.keep.title = kept ? "Kept exactly as you wear it. Click to let the plan change it" : "Keep this card exactly as you wear it";
  c.fresh.setAttribute("aria-pressed", String(fresh));
  setText(c.fresh, fresh ? "✓ New card" : "New card");
  c.fresh.title = fresh ? "Planned as a new card. Click to work on the worn one" : "Plan a new card here instead of working on the worn one";
}

// Why there are no levels to show; "" when there are.
function noLevels() {
  if (!setup.lookups) return "Your character's own levels aren't here while character lookups are off";
  if (!worn) return reading ? "Reading your character's skill levels…" : "Your character's skill levels haven't been read";
  if (worn.class === null) return `The index doesn't say which class ${worn.name} is, so there are no levels to show`;
  if (worn.class !== cls) return `${worn.name}'s skill levels are shown only under their own class`;
  return Object.keys(worn.levels || {}).length ? "" : `The index gave no skill levels for ${worn.name}`;
}

// The character's level of each skill, and what it becomes with the planned cards.
function drawLevels() {
  const why = noLevels();
  // (The answer is about the cards from before these: the next one is on its way, and two
  // that don't belong together would add up to a level that never was.)
  if (!why && answer && answerFor !== worn) return;
  $("level-list").hidden = !!why;
  setText($("levels-why"), why);
  $("levels-why").hidden = !why;
  if (why) {
    setText($("levels-said"), "");
    $("levels-note").hidden = true;
    return;
  }
  // With nothing asked the planner still fills every place: nobody's plan, so not shown.
  const wish = A.anyWish(plan);
  // (Cards the app couldn't plan from aren't in the plan's levels now.)
  const works = !!answer && answer.feasible && answer.cards_used;
  const given = wish && works ? A.fromCards(answer) : null;
  let other = false;
  const all = [...levels.values()].map((r) => {
    const s = said(r.id);
    const l = A.ownLevel(worn.levels[r.id], s ? s.now : 0, given && (given.get(r.id) || 0));
    // One nobody asked for that changes all the same: in italics, as on the cards.
    const aside = !!l.mark && !targetOf(r.id);
    other = other || aside;
    drawIcon(r);
    r.li.className = `ar-own${l.cls ? ` ${l.cls}` : ""}${aside ? " aside" : ""}`;
    r.li.title = `${nameOf(r.id)}: ${l.title}`;
    setText(r.now, l.now);
    setText(r.to, l.to);
    r.mark.className = `ar-mark${l.mark ? ` ${l.mark.cls}` : ""}`;
    r.mark.replaceChildren(...(l.mark ? [sign(l.mark.sign), l.mark.word] : []));
    return l;
  });
  let text = "";
  if (!wish) text = "Nothing asked yet: these are the levels now";
  else if (given) text = A.levelsSaid(all);
  // (There is a plan, but not from your cards: what they give can't be taken off your levels.)
  else if (answer && answer.feasible) text = "The plan doesn't start from the cards you wear: these are the levels now";
  else if (answer || planError) text = "No plan for the levels asked: these are the levels now";
  setText($("levels-said"), text);
  setText($("levels-note"), other ? "A level in italics has no target: it changes only because its cards do" : "");
  $("levels-note").hidden = !other;
}

// Stat Arcana (Korea has them): only as worn.
function drawStats() {
  const by = wornBy();
  const kinds = setup.kinds.filter((k) => k.carries === "stats" && by.has(k.id));
  $("stats").hidden = !kinds.length;
  $("stat-cards").replaceChildren(
    ...kinds.map((k) => {
      const c = by.get(k.id);
      const li = el("li", `ar-card current${gradeClass(c.grade)}`);
      const f = cardFace(k);
      drawFace(f, A.face("current", c, null, setup), "", c);
      const body = el("div", "ar-body");
      body.append(f.stats);
      li.append(f.head, body);
      return li;
    }),
  );
}

function drawSets() {
  const sets = answer ? answer.sets : [];
  const works = !!answer && answer.feasible;
  $("sets").hidden = !sets.length;
  $("set-list").replaceChildren(
    ...sets.map((s) => {
      const li = el("li", "ar-set");
      const family = setup.families.find((f) => f.id === s.family);
      const head = el("div", "ar-set-head");
      head.append(el("span", "ar-set-name", s.name));
      if (family) head.append(el("span", "gk-note", family.name));
      const known = cardsKnown();
      const pieces = !works ? `${known ? s.now : "?"} worn` : `${known ? s.now : "?"} worn → ${s.planned} planned`;
      const num = el("span", "ar-set-count gk-n", pieces);
      if (s.stat_cards) num.title = `${A.count(s.stat_cards, "stat Arcana", "stat Arcana")} counted`;
      head.append(num);
      li.append(head);
      for (const e of s.effects) {
        const mark = A.effectMark(e, works, known);
        const p = el("div", `ar-effect ${mark.cls}`);
        const words = el("div", "ar-effect-words");
        const state = el("div", `ar-mark ${mark.cls}`);
        state.append(sign(mark.sign), mark.word);
        words.append(el("div", undefined, drawn(e.text)), state);
        p.append(el("span", "ar-pieces", `${e.pieces} cards`), words);
        li.append(p);
      }
      if (!seenEverywhere(s)) li.append(el("div", "gk-note", "Seen only on Korean characters so far"));
      return li;
    }),
  );
}

// ---------------------------------------------------------------- listening

// (With none held the last read failed: what it did get is still in the app's memory, and
// only the rest is asked for.)
$("reload").addEventListener("click", () => loadCards(!!worn));
$("open-settings").addEventListener("click", () => window.GCInShell.settings("general"));
$("use-mine").addEventListener("click", () => {
  if (answer) take(A.withMine(plan, answer.skills));
});
$("clear").addEventListener("click", () => {
  later.length = 0;
  take({ ...A.copy(plan), targets: {} });
});
// Character lookups switched on or off. (Left, the page asks as it's shown again.)
tauri.event.listen("inspect-changed", () => {
  if (started && !document.hidden) show(cls, false);
});
// You, or your class, may have become known or changed since the page was last looked at.
window.addEventListener("focus", () => {
  if (!loading) show(cls, !started);
});
window.addEventListener("blur", flush);
// The page shown or left in the launcher (inshell.js). Left, nothing more is planned (nor by
// an answer still on its way), and what isn't saved yet is.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    come();
    return;
  }
  if (started) {
    try {
      sessionStorage.setItem(CLASS_KEY, JSON.stringify(byHand ? cls : null));
    } catch {
      // Not remembered, then.
    }
  }
  asked++;
  loading = false;
  if (setup) setup.showing = false;
  flush();
});

come();
