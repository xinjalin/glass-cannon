// Glass Cannon crit analysis: the maths behind the analysis window's [crits] tab, from
// the fight's hits alone (so the live fight, saved fights and runs all work). No DOM here:
// ui-tests/crits.test.mjs (beside this folder, so it is not shipped) runs it in Node.
//
// What the recordings showed (docs/protocol.md, "Hit outcomes"): DoT ticks never crit, so
// they're left out of every rate here; a crit's multiplier differs from player to player
// (about 1.55 to 2.5) and on some skills, so it's measured, never assumed; a double strike
// doubles whatever the hit was, crit or not; a hit's parts (`n`) aren't pieces of its
// damage, but a skill's hits with the same parts are alike, so hits are compared within
// (skill, parts). A hit that did 1 damage was floored (a shield, a target that took
// nothing), so it says nothing about what a crit adds and is left out of those comparisons;
// some skills land nothing but those when they don't crit. Reflected damage (a skill that
// hits back whoever hits its owner, Wave Armor and the like) is no hit of the player's and
// never crits: like ticks, it counts in the damage (what shares are of) and nowhere else,
// as the boss tab's crit rate and the rotation's casts leave it out too. Small hits aren't much better:
// over every recorded fight, the smaller a group's plain hits, the bigger its crits look
// next to them (a median ×1.85 on plain hits of 1,200 or more, ×2.0 at 200 to 300, ×2.6 at
// 100 to 150, ×4.5 under 50, up to ×17 on theostone procs), so a crit there isn't the
// player's multiplier at work and those groups are left out too.
//
// Hits close together crit together more often than separate rolls would: the hits of one
// cast, and those under one buff. So the range beside a rate isn't worked out as if every
// hit were its own roll: the hits are taken in spans of the fight, and the range is
// widened by how much more the crits per span vary than separate rolls would make them
// vary. Split each recorded fight's hits in half by time: with one roll per hit, the
// second half's rate fell outside the first half's range 39% of the time; with the spans,
// 18% (17% is what a right range gives for halves).

const Crits = (() => {
  const F = { CRIT: 0x01, BACK: 0x02, FRONT: 0x04, PERFECT: 0x08, DOUBLE: 0x10, DOT: 0x20, REFLECTED: 0x80 };

  // Crits and non-crits a (skill, parts) group needs, each, for its own ratio (the player's
  // multiplier is the median of those).
  const MIN_GROUP = 5;
  // Crits and non-crits a skill needs, each, for its multiplier.
  const MIN_SKILL = 10;
  // ... and each of its (skill, parts) groups that count towards it.
  const MIN_SKILL_GROUP = 3;
  // A group whose plain hits average less damage than this makes no multiplier (see above).
  const SMALL_HIT = 200;
  // The spans of the fight (ms) a rate's hits are taken in for its range: long enough to
  // hold a cast's hits and the first seconds of a buff. 10 s spans gave the same 18%.
  const SPAN_MS = 5000;
  // No skill is marked as one that can't crit: over every recorded fight, each skill that
  // went a whole fight without one crit did crit in others (the target and the build
  // decide), so a skill's 0% stands with its range like any other rate.
  // 95% confidence.
  const Z = 1.96;

  // The Wilson score interval for k successes in n tries: unlike p ± z·se, it stays inside
  // 0..1 and doesn't shrink to nothing at 0% or 100% on a few hits. null for no tries.
  function wilson(k, n, z = Z) {
    if (!(n > 0)) return null;
    const p = k / n;
    const z2 = z * z;
    const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
    const half = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
    return { lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
  }

  // How many times the binomial variance the crit rate's variance is, with the row's spans
  // as the samples (the cluster-robust variance), never less than 1. null when it can't be
  // measured: a rate of 0 or 100% has no spread to measure, and one span is no spread.
  function designEffect(r) {
    const m = r.spans.size;
    const p = r.direct ? r.crits / r.direct : 0;
    if (m < 2 || p <= 0 || p >= 1) return null;
    let ss = 0;
    for (const [k, n] of r.spans.values()) ss += (k - p * n) ** 2;
    return Math.max(1, ((m / (m - 1)) * ss) / (r.direct * p * (1 - p)));
  }

  // The range on the hits the rate is worth: k of n with that design effect, as k/deff of
  // n/deff separate rolls. `hits` is that count, for the tooltip.
  function rateRange(k, n, deff) {
    const w = wilson(k / deff, n / deff);
    return w && { ...w, hits: n / deff };
  }

  function emptyRow() {
    return {
      damage: 0, // every hit's, ticks and reflected damage too (what shares are of)
      ticks: 0,
      reflected: 0, // reflected hits: damage only, like ticks
      direct: 0,
      crits: 0,
      critDamage: 0,
      nonCrits: 0,
      nonCritDamage: 0,
      maxCrit: 0,
      maxNonCrit: 0,
      doubles: 0,
      doubleDamage: 0,
      perfects: 0,
      back: 0,
      front: 0,
      spans: new Map(), // span of the fight -> [crits, direct hits], for the range
    };
  }

  function addHit(r, h) {
    r.damage += h.damage;
    if (h.flags & F.DOT) {
      r.ticks += 1;
      return;
    }
    if (h.flags & F.REFLECTED) {
      r.reflected += 1;
      return;
    }
    r.direct += 1;
    const span = Math.floor(h.t / SPAN_MS);
    const counts = r.spans.get(span) || [0, 0];
    if (h.flags & F.CRIT) counts[0] += 1;
    counts[1] += 1;
    r.spans.set(span, counts);
    if (h.flags & F.CRIT) {
      r.crits += 1;
      r.critDamage += h.damage;
      r.maxCrit = Math.max(r.maxCrit, h.damage);
    } else {
      r.nonCrits += 1;
      r.nonCritDamage += h.damage;
      r.maxNonCrit = Math.max(r.maxNonCrit, h.damage);
    }
    if (h.flags & F.DOUBLE) {
      r.doubles += 1;
      r.doubleDamage += h.damage;
    }
    if (h.flags & F.PERFECT) r.perfects += 1;
    if (h.flags & F.BACK) r.back += 1;
    if (h.flags & F.FRONT) r.front += 1;
  }

  // A (skill, parts) group's plain and crit hits, double strikes left out.
  function emptyGroup() {
    return { crits: 0, critDamage: 0, nonCrits: 0, nonCritDamage: 0 };
  }

  // The median of values weighted by weights: the first value where the running weight
  // reaches half of the total.
  function weightedMedian(pairs) {
    const sorted = [...pairs].sort((a, b) => a.value - b.value);
    const half = sorted.reduce((t, p) => t + p.weight, 0) / 2;
    let run = 0;
    for (const p of sorted) {
      run += p.weight;
      if (run >= half) return p.value;
    }
    return sorted.length ? sorted[sorted.length - 1].value : null;
  }

  // A skill's multiplier: its crits' damage over what the same hits would have done
  // without the crit (each (skill, parts) group's average plain hit). Comparing within
  // the groups keeps a skill's big and small hits from mixing. `small`: the plain average a
  // group needs (SMALL_HIT; 0 to ask whether small hits were all that was missing).
  function skillMultiplier(groups, small = SMALL_HIT) {
    let crits = 0;
    let nonCrits = 0;
    let critDamage = 0;
    let expected = 0;
    for (const g of groups) {
      if (g.crits < MIN_SKILL_GROUP || g.nonCrits < MIN_SKILL_GROUP || g.nonCritDamage <= 0) continue;
      if (g.nonCritDamage / g.nonCrits < small) continue;
      crits += g.crits;
      nonCrits += g.nonCrits;
      critDamage += g.critDamage;
      expected += g.crits * (g.nonCritDamage / g.nonCrits);
    }
    if (crits < MIN_SKILL || nonCrits < MIN_SKILL) return null;
    return { value: critDamage / expected, crits, nonCrits };
  }

  // The player's multiplier: the median (by damage) of their (skill, parts) groups' ratios,
  // with the lowest and highest, or null when no group has enough of both. `small` as above.
  function playerMultiplier(groups, small = SMALL_HIT) {
    const ratios = [];
    for (const g of groups) {
      if (g.crits < MIN_GROUP || g.nonCrits < MIN_GROUP || g.nonCritDamage <= 0) continue;
      if (g.nonCritDamage / g.nonCrits < small) continue;
      const value = g.critDamage / g.crits / (g.nonCritDamage / g.nonCrits);
      ratios.push({ value, weight: g.critDamage + g.nonCritDamage });
    }
    if (!ratios.length) return null;
    return {
      value: weightedMedian(ratios),
      min: Math.min(...ratios.map((r) => r.value)),
      max: Math.max(...ratios.map((r) => r.value)),
      groups: ratios.length,
    };
  }

  // Every player's crit figures from hits (TimelineHit: player, skill, damage, flags, n).
  // `groupOf` maps a skill ID to its row (the skills table's grouping). Returns a Map of
  // player ID to:
  //   the totals of emptyRow() over all their hits;
  //   skills: Map of skill row to its totals, `rate`, `interval`, `mult` and `small`;
  //   rate, interval: crit rate of the direct hits and its range ({ lo, hi, hits }, hits
  //   being the separate rolls it's worth; null with none);
  //   mult: { value, min, max, groups } or null; small: true when the only groups with
  //   enough hits for a multiplier were too small to tell (SMALL_HIT); added: damage crits
  //   added (null without a multiplier); doubleAdded: damage double strikes added.
  function analyse(hits, groupOf = (id) => id) {
    const players = new Map();
    for (const h of hits) {
      let p = players.get(h.player);
      if (!p) {
        p = { ...emptyRow(), skills: new Map(), groups: new Map() };
        players.set(h.player, p);
      }
      addHit(p, h);
      const row = groupOf(h.skill);
      let s = p.skills.get(row);
      if (!s) {
        s = { ...emptyRow(), groups: new Map() };
        p.skills.set(row, s);
      }
      addHit(s, h);
      if (h.flags & (F.DOT | F.REFLECTED | F.DOUBLE) || h.damage <= 1) continue;
      const key = `${h.skill}/${h.n}`;
      let g = p.groups.get(key);
      if (!g) {
        g = { ...emptyGroup(), row };
        p.groups.set(key, g);
        s.groups.set(key, g);
      }
      if (h.flags & F.CRIT) {
        g.crits += 1;
        g.critDamage += h.damage;
      } else {
        g.nonCrits += 1;
        g.nonCritDamage += h.damage;
      }
    }
    for (const p of players.values()) {
      // The player's design effect, or when it can't be measured, the spans taken as the
      // rolls (as if each span's hits all crit or all didn't).
      const deff = designEffect(p) ?? (p.spans.size ? p.direct / p.spans.size : 1);
      for (const s of p.skills.values()) {
        s.rate = s.direct ? s.crits / s.direct : null;
        // A skill's own spread, or the player's when its own can't be measured, but never
        // less than one roll a span of its own.
        const own = s.spans.size ? s.direct / s.spans.size : 1;
        s.interval = rateRange(s.crits, s.direct, designEffect(s) ?? Math.min(deff, own));
        const groups = [...s.groups.values()];
        s.mult = skillMultiplier(groups);
        s.small = !s.mult && !!skillMultiplier(groups, 0);
        delete s.groups;
        delete s.spans;
      }
      p.rate = p.direct ? p.crits / p.direct : null;
      p.interval = rateRange(p.crits, p.direct, deff);
      const groups = [...p.groups.values()];
      p.mult = playerMultiplier(groups);
      p.small = !p.mult && !!playerMultiplier(groups, 0);
      delete p.groups;
      delete p.spans;
      p.added = p.mult ? p.critDamage * (1 - 1 / p.mult.value) : null;
      // A double strike is twice the hit: half its damage is the double's.
      p.doubleAdded = p.doubleDamage / 2;
    }
    return players;
  }

  return { analyse, wilson, weightedMedian, F, MIN_GROUP, MIN_SKILL, MIN_SKILL_GROUP, SMALL_HIT, SPAN_MS };
})();

if (typeof module === "object" && module.exports) module.exports = Crits;
