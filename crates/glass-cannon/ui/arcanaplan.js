// What the arcana page works out by itself: where a stepper goes in the levels that can be
// reached, what's asked of the planner, and the words and marks for what it answers. Only
// values in and out: arcana.js draws them, and the planning itself is the app's (arcana.rs).
//
// A plan is { targets: { skill: levels }, keep: [kind], new_card: [kind], families: { kind:
// family } }, as the app keeps it. Nothing here changes one: each change gives a new one.
//
// Every mark is a sign or a word (or both), so none is told by its colour alone. A sign is
// one of pagekit.css's, by its name.

const ArcanaPlan = (() => {
  const EMPTY = Object.freeze({ targets: {}, keep: [], new_card: [], families: {} });
  const copy = (plan) => ({
    targets: { ...((plan && plan.targets) || {}) },
    keep: [...((plan && plan.keep) || [])],
    new_card: [...((plan && plan.new_card) || [])],
    families: { ...((plan && plan.families) || {}) },
  });
  const anyTarget = (plan) => Object.values(plan.targets).some((v) => v > 0);
  // Whether it asks for anything to change: a kept card alone doesn't.
  const anyWish = (plan) => anyTarget(plan) || plan.new_card.length > 0 || Object.keys(plan.families).length > 0;

  // ---- the steppers

  // Where a stepper goes from `target`: the next of the reachable levels up (1) or down
  // (-1), past any gap; null at the end. Down to no wish (0) always works: taking a wish
  // off never makes the others harder (and when the targets don't work, it's the way out).
  function step(reachable, target, dir) {
    if (dir > 0) {
      const up = reachable.filter((v) => v > target);
      return up.length ? Math.min(...up) : null;
    }
    if (target <= 0) return null;
    return Math.max(0, ...reachable.filter((v) => v < target));
  }

  // What a typed text asks for: nothing, "-" or 0 is no wish; a number is the nearest level
  // that can be reached (of two as near, the higher). Null: nothing to go to, leave it. A 1
  // never becomes "no wish" for want of anything nearer.
  function snap(reachable, text) {
    const t = String(text).trim();
    if (t === "" || /^[-–]$/.test(t)) return 0;
    if (!/^\d{1,3}$/.test(t)) return null;
    const n = Number(t);
    if (n === 0) return 0;
    let best = null;
    for (const v of reachable) if (v > 0 && (best === null || Math.abs(v - n) < Math.abs(best - n) || (Math.abs(v - n) === Math.abs(best - n) && v > best))) best = v;
    return best;
  }

  // "1–4, 6" for 1, 2, 3, 4 and 6 (0, no wish, isn't a level).
  function ranges(reachable) {
    const out = [];
    for (const v of [...reachable].filter((n) => n > 0).sort((a, b) => a - b)) {
      const last = out[out.length - 1];
      if (last && v === last[1] + 1) last[1] = v;
      else out.push([v, v]);
    }
    return out.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)).join(", ");
  }

  // Beside a stepper: the most that can be asked; or, while the targets don't work, the
  // levels of this skill that would make them.
  function reach(skill, feasible) {
    const all = ranges(skill.reachable);
    if (feasible) return { text: `max ${skill.max}`, title: all ? `Can be ${all} with your other targets as they are` : "No level can be reached with your other targets as they are" };
    if (all) return { text: `try ${all}`, title: `${all} here would make the targets work` };
    return skill.reachable.includes(0) && skill.target > 0 ? { text: "try -", title: "Taking this target off would make the others work" } : { text: "", title: "" };
  }

  // ---- changing a plan

  function withTarget(plan, skill, levels) {
    const p = copy(plan);
    if (levels > 0) p.targets[skill] = levels;
    else delete p.targets[skill];
    return p;
  }
  // What the worn cards give, as the targets.
  function withMine(plan, skills) {
    const p = copy(plan);
    p.targets = {};
    for (const s of skills) if (s.now > 0) p.targets[s.id] = s.now;
    return p;
  }
  // Keep and new card are one or the other for a card.
  function withFlag(plan, flag, kind, on) {
    const p = copy(plan);
    p.keep = p.keep.filter((k) => k !== kind);
    p.new_card = p.new_card.filter((k) => k !== kind);
    if (on) p[flag].push(kind);
    p[flag].sort((a, b) => a - b);
    return p;
  }
  // The worn card's own family is what a plan has without a pick.
  function withFamily(plan, kind, family, wornFamily) {
    const p = copy(plan);
    if (family && family !== wornFamily) p.families[kind] = family;
    else delete p.families[kind];
    return p;
  }

  // The cards worn, by kind (a card the data doesn't know, by its slot).
  function byKind(cards, kinds) {
    const out = new Map();
    for (const c of cards) {
      const kind = kinds.find((k) => (c.kind != null ? k.id === c.kind : k.slot === c.slot));
      if (kind && !out.has(kind.id)) out.set(kind.id, c);
    }
    return out;
  }

  // What the planner is asked: the plan, with keep and new card only where a card is
  // worn. A mark left from another day, with your cards not read, would otherwise keep a
  // place empty. (What's saved has them all.)
  function ask(plan, worn) {
    const p = copy(plan);
    p.keep = p.keep.filter((k) => worn.has(k));
    p.new_card = p.new_card.filter((k) => worn.has(k));
    return p;
  }

  // ---- words and marks

  const count = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;

  // A number and what it was: { now, was, cls }. `was` is null, and the class none, when it
  // doesn't change or there is no before; else it goes "up" or "down".
  function move(was, now) {
    if (was === null || was === now) return { now, was: null, cls: "" };
    return { now, was, cls: now > was ? "up" : "down" };
  }
  // "+3 → +5", or "+5" when it stays.
  const signed = (m) => (m.was === null ? `+${m.now}` : `+${m.was} → +${m.now}`);

  const ROW_MARKS = {
    up: { sign: "up", word: "goes up" },
    down: { sign: "down", word: "goes down" },
    changed: { short: "new", word: "comes onto the card" },
    added: { short: "new", word: "comes onto the card" },
    gone: { short: "gone", word: "goes off the card" },
  };
  // A planned row's mark: { sign or short, word, cls }: a sign or a short word beside the
  // level, and the word for when it's hovered or read out; null for one that stays as it is, and on a card that's kept or all new (the card says so:
  // a new card starts from nothing, so "up" and "down" against the one it replaces would mean
  // nothing).
  function rowMark(row, action) {
    if (action === "add" || action === "new_card" || action === "kept") return null;
    const mark = ROW_MARKS[row.change];
    return mark ? { ...mark, cls: row.change } : null;
  }
  // A planned row's level on the card, and what it was.
  const levels = (row) => move(row.old && row.new && row.old.id === row.new.id ? row.old.level : null, (row.new || row.old).level);

  // ---- a card's face, laid out as the game's own tooltip

  // Its enchants as marks, `most` of them: "on" for one it has, "add" for one the plan adds,
  // "off" for one that's open. `was`: how many it has now, when that's to be told apart.
  function enchants(most, now, was = null) {
    const has = was === null ? now : Math.min(was, now);
    return Array.from({ length: Math.max(most, now) }, (_, i) => (i < has ? "on" : i < now ? "add" : "off"));
  }
  function enchantsSaid(marks) {
    const of = (what) => marks.filter((m) => m === what).length;
    const done = `${of("on")} of ${count(marks.length, "enchant")} done`;
    return of("add") ? `${done}, ${of("add")} more in the plan` : done;
  }

  // A worn card's stats, as the index has them.
  const wornStats = (card, note = "") => card.stats.map((s) => ({ name: s.name, value: s.value, extra: s.extra ? `+${s.extra}` : "", cls: "", note }));
  // The stats a planned card has. `on`: the worn card it is (null: a new one). `row`: what the
  // data has of the planned card. `before`: what enchanting gave until now is told too.
  //
  // What an enchant adds is only said where the data has it, and where it agrees with what the
  // worn card shows; else the worn card's stats stay, said to be the ones now. A card that
  // isn't worn has stats only if the data has them.
  function plannedStats(on, row, enchant, before) {
    const each = row && row.stat_per_enchant;
    if (!on) return each ? row.stats.map((s) => ({ name: s.name, value: String(s.base), extra: enchant ? `+${each * enchant}` : "", cls: "", note: "" })) : [];
    if (on.enchant === enchant) return wornStats(on);
    const grown = (s) => String(s.extra || 0) === String(each * on.enchant);
    if (!each || !on.stats.every(grown)) return wornStats(on, "now");
    return on.stats.map((s) => {
      const extra = move(before ? each * on.enchant : null, each * enchant);
      return { name: s.name, value: s.value, extra: signed(extra), cls: extra.cls, note: "" };
    });
  }

  // What a card's head and stat lines say: { name, grade, enchant (a move), marks, level (the
  // item level at +0; null: not known), stats }; null without a card. `view`: the worn card
  // `on` ("current"), or the planned one `to`, with what changes ("changes") or without.
  // `data`: the setup's families, cards and rules.
  function face(view, on, to, data) {
    const family = (id) => data.families.find((f) => f.id === id);
    const levelOf = (id, grade) => (family(id) && (family(id).item_levels || {})[grade]) || null;
    if (view === "current" || !to) {
      if (!on) return null;
      return { name: on.name, grade: on.grade, enchant: move(null, on.enchant), marks: enchants(on.max_enchant, on.enchant), level: levelOf(on.family, on.grade), stats: wornStats(on) };
    }
    if (!to.grade) return null;
    const same = on && to.action !== "new_card" && to.action !== "add" ? on : null;
    const before = view === "changes";
    const row = data.cards.find((c) => c.kind === to.kind && c.family === to.family) || null;
    return {
      name: to.name,
      grade: to.grade,
      // (A new card is shown as it should end up; its enchants are all still to do.)
      enchant: move(before && same ? same.enchant : null, to.enchant),
      marks: enchants(to.action === "kept" && same ? same.max_enchant : data.rules.max_enchant, to.enchant, before ? (same ? same.enchant : 0) : null),
      level: levelOf(to.family, to.grade),
      stats: plannedStats(same, row, to.enchant, before),
    };
  }

  const BECAUSE = {
    asked: "you asked for a new one",
    family: "another family is picked",
    grade: "the worn one isn't Unique",
    skills: "the worn one doesn't have four of its skills",
    rules: "the worn one has levels past the table's",
  };
  // What to do with a card, in words: { sign, text, why, cls }; null without a plan.
  // `cardsKnown`: what's worn is known, so an empty place is one.
  function action(card, cardsKnown = true) {
    const more = card.enchants_to_do > 0 ? `, enchant +${card.enchants_to_do}` : "";
    switch (card.action) {
      case "kept":
        return { sign: "pin", text: "Kept", why: "as you wear it", cls: "kept" };
      case "unchanged":
        return { sign: "check", text: "No change", why: "", cls: "same" };
      case "enchant":
        return { sign: "up", text: `Enchant +${card.enchants_to_do}`, why: "same skills", cls: "up" };
      case "redistribute":
        return { sign: "swap", text: `Move levels${more}`, why: "same skills", cls: "changed" };
      case "change_skills": {
        const n = card.rows.filter((r) => r.change === "changed" || r.change === "added").length;
        return { sign: "swap", text: `Change ${count(n, "skill")}${more}`, why: "on the same card", cls: "changed" };
      }
      case "new_card":
        return { sign: "plus", text: `New card${more}`, why: BECAUSE[card.new_because] || "", cls: "added" };
      case "add":
        return { sign: "plus", text: `${cardsKnown ? "Add a card" : "A card"}${more}`, why: cardsKnown ? "nothing worn here" : "", cls: "added" };
      default:
        return null;
    }
  }

  // The whole plan's work in figures, each { n, word }: none of them when the worn cards
  // already give what's asked, null without a plan that works.
  function todo(plan) {
    if (!plan.feasible) return null;
    const work = plan.cards.filter((c) => c.action !== "kept" && c.action !== "unchanged").length;
    if (!work) return [];
    const one = (n, what, rest) => ({ n, word: `${n === 1 ? what : `${what}s`} ${rest}` });
    const parts = [one(work, "card", "to work on")];
    if (plan.cost && plan.cost.skill_changes) parts.push(one(plan.cost.skill_changes, "skill", "to change"));
    if (plan.cost && plan.cost.enchants) parts.push(one(plan.cost.enchants, "enchant", "to do"));
    return parts;
  }

  // Whether a set's effect is on now, and in the plan (`planned`: there is one to speak of;
  // `cardsKnown`: what's worn is known, so there is a now to speak of).
  function effectMark(effect, planned, cardsKnown = true) {
    if (!cardsKnown) {
      if (!planned) return { sign: "info", word: "Not known", cls: "off" };
      return effect.planned ? { sign: "up", word: "Active in the plan", cls: "won" } : { sign: "minus", word: "Not active in the plan", cls: "off" };
    }
    if (!planned) return effect.now ? { sign: "check", word: "Active now", cls: "on" } : { sign: "minus", word: "Not active", cls: "off" };
    if (effect.now && effect.planned) return { sign: "check", word: "Active now and in the plan", cls: "on" };
    if (effect.now) return { sign: "down", word: "Active now, lost in the plan", cls: "lost" };
    if (effect.planned) return { sign: "up", word: "Active in the plan", cls: "won" };
    return { sign: "minus", word: "Not active", cls: "off" };
  }

  // Whether the worn cards already give a target; nothing to say without one, or without
  // knowing what's worn.
  function metMark(skill, target, cardsKnown) {
    if (!target || !cardsKnown) return null;
    return skill.now === target ? { sign: "check", word: "Met", cls: "met", title: "The cards you wear give exactly this" } : { sign: "clock", word: "Not yet", cls: "unmet", title: `The cards you wear give ${skill.now}` };
  }

  // ---- the character's own skill levels

  // What the planned cards give each skill, over all six: kept cards and the skills that only
  // fill a card too, as they count in the game all the same. Null without a plan that works.
  function fromCards(answer) {
    if (!answer || !answer.feasible) return null;
    const out = new Map();
    for (const c of answer.cards) for (const r of c.rows) if (r.new) out.set(r.new.id, (out.get(r.new.id) || 0) + r.new.level);
    return out;
  }

  // A skill's level on the character, now and with the plan: { now, to, mark, title, cls }.
  // `level`: the index's, which has the worn cards' levels in it already (and gear and
  // boards, which a plan leaves alone); 0 is not learned, undefined not known. `worn`: what
  // the worn cards give; `planned`: what the planned ones do (null: no plan). No largest
  // level is known, so none is set here.
  function ownLevel(level, worn, planned) {
    if (level === undefined || level === null) return { now: "–", to: "", mark: null, title: "The character index doesn't say this skill's level", cls: "unknown" };
    if (level === 0) return { now: "Not learned", to: "", mark: null, title: "Your character hasn't learned this skill", cls: "unlearned" };
    const now = String(level);
    if (planned === null) return { now, to: "", mark: null, title: `Level ${level}`, cls: "" };
    // (Every learned skill has a level of its own under what the cards give.)
    if (level - worn < 1) return { now, to: "→ ?", mark: null, title: `The cards read give ${worn}, more than fits in a level of ${level}: they and the level are from different moments, so the new level can't be told`, cls: "unknown" };
    const by = planned - worn;
    const title = `${worn} from the cards you wear, ${planned} from the planned ones`;
    if (!by) return { now, to: "", mark: null, title, cls: "same" };
    const mark = by > 0 ? { sign: "up", word: `+${by}`, cls: "up" } : { sign: "down", word: `−${-by}`, cls: "down" };
    return { now, to: `→ ${level + by}`, mark, title, cls: mark.cls };
  }

  // How many go up and down, in a line.
  function levelsSaid(all) {
    const of = (cls) => all.filter((l) => l.cls === cls).length;
    const [up, down] = [of("up"), of("down")];
    if (!up && !down) return "No skill's level changes";
    const goes = (n) => `${count(n, "skill")} ${n === 1 ? "goes" : "go"}`;
    if (!down) return `${goes(up)} up`;
    return up ? `${goes(up)} up, ${down} ${down === 1 ? "goes" : "go"} down` : `${goes(down)} down`;
  }

  return { EMPTY, copy, anyTarget, anyWish, step, snap, ranges, reach, withTarget, withMine, withFlag, withFamily, byKind, ask, count, move, signed, rowMark, levels, enchants, enchantsSaid, face, action, todo, effectMark, metMark, fromCards, ownLevel, levelsSaid };
})();
