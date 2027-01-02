//! How a boss held up against each player: the share of their hits from the front or side
//! it parried, how often they crit it outside its staggers, and the crowd control it
//! resisted from them.
//!
//! These are counts of what happened between one player and one boss, not the boss's
//! stats. By the guides a parry is the player's Accuracy against the boss's Block, a crit
//! their Critical Hit against its Critical Hit Resist, and no message we've decoded carries
//! any of those stats: on one hard boss (2026-12-17) one player had 74 of 207 hits from
//! the front or side parried and another none of 437. So it is told per player, with how
//! many hits it rests on and a 95% range, and never as a figure for the boss.
//!
//! What the stream shows (all recordings to 2026-12-19, 119 game connections):
//!
//! - A parried hit carries `special` 0x02 ([`DamageEvent::is_parried`]): never from behind
//!   (0 of 62,519 back hits on bosses), never on a training dummy (0 of 96,266), and it
//!   still lands for about half its damage. It can be a crit too.
//! - A crowd-control effect the target resisted comes as `result` 6 with no damage
//!   ([`DamageEvent::is_cc_resisted`]), nearly always beside a hit of the same cast that
//!   landed. The accuracy column counts it as a miss, as it always has; here it is told
//!   apart.
//! - A staggered boss is crit by nearly every hit (16,650 of 16,841) and hardly ever parries
//!   (2026-12-17, three bosses: 1 of 1,454 hits from the front or side inside staggers,
//!   against 156 of 7,159 outside), so crits and parries are counted outside its staggers.
//!   A hit in the same millisecond as the break or the gauge's return can't be placed on
//!   either side (such hits crit 28 of 52 times in that recording, 52 of 101 in another), so
//!   it is left out. Some specialties make a skill crit on every hit, and which can't be
//!   read from the skill data: 13010450 crit on all 216 of one player's hits on bosses in
//!   October, and on 243 of 448 of another's on a dummy on 2026-12-17. A specialty may be
//!   one player's choice, so a skill is left out of a player's crit counts once someone's
//!   first [`SURE_CRIT_HITS`] or more hits of it on bosses outside staggers (or everyone's
//!   together), in any fight since the meter started, were all crits, and as long as that
//!   player's own were too ([`CritLog`]): the same whatever the scope, and in a short fight
//!   after a long one.
//!   Hits on ordinary mobs aren't counted: one player's skill that crit on all 115 hits on
//!   bosses crit on 72 of 85 on other mobs.
//! - Evasion was never seen on a boss (result 1: none of 184,016 player events on bosses),
//!   so there is none to show.
//!
//! [`DamageEvent::is_parried`]: crate::damage::DamageEvent::is_parried
//! [`DamageEvent::is_cc_resisted`]: crate::damage::DamageEvent::is_cc_resisted

use std::collections::{BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::meter::{Analysis, TimelineHit};
use crate::state::STAGGER_US;

/// A stagger is over this long after it should be, should the message that ends it be missed.
pub const STAGGER_LATE_US: u64 = 1_000_000;
/// The longest a stagger is taken to last when the game didn't say how long it does.
pub const STAGGER_MAX_US: u64 = STAGGER_US + STAGGER_LATE_US;
/// A skill that crit on at least this many hits outside a stagger, and on every one, crits
/// by a specialty, not by chance (at a 50% chance, 30 in a row is one in a billion; at 80%,
/// one in a thousand).
pub const SURE_CRIT_HITS: u64 = 30;
/// A player's skill that crit on every one of at least this many hits of theirs, but that
/// no one has used [`SURE_CRIT_HITS`] times yet, is named as too few to tell (at 50%, 10 in
/// a row is one in a thousand): it is left in, and the user is told.
pub const MAYBE_CRIT_HITS: u64 = 10;

/// A target's stagger during a fight. Milliseconds from the fight's first counted hit.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct StaggerSpan {
    pub target: u64,
    pub start: u32,
    pub end: u32,
}

/// Crowd control a target resisted from one player's skill in a fight.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct ResistedCc {
    pub player: u64,
    pub target: u64,
    pub skill: u32,
    pub n: u64,
}

/// What a fight kept of how its targets held up, beside its hits (whose parries are on
/// each [`TimelineHit`]).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct HoldLog {
    #[serde(default)]
    pub staggers: Vec<StaggerSpan>,
    #[serde(default)]
    pub resisted: Vec<ResistedCc>,
    /// The shown players' skills that crit on every hit of theirs (see [`CritLog`]): left
    /// out of their crit counts.
    #[serde(default)]
    pub sure_crits: Vec<CritSkill>,
    /// Their skills that crit on every hit so far, but on too few to tell: left in.
    #[serde(default)]
    pub maybe_crits: Vec<CritSkill>,
}

/// A player's skill that crit on every one of their `n` hits of it on bosses, outside
/// staggers, by the time the fight was read.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct CritSkill {
    pub player: u64,
    pub skill: u32,
    pub n: u64,
}

/// Each player's hits of each skill on bosses outside staggers, and how many crit, over
/// every fight (and every player nearby) since the meter started: which of their skills
/// crit on every hit. Kept apart from the fights, so it doesn't change with the scope or
/// the fight, and a skill seen to crit on every hit in one fight is still left out in a
/// short one after.
///
/// A skill crits on every hit once one player's first [`SURE_CRIT_HITS`] or more hits of
/// it all crit, or everyone's together did (not only those of the players whose all
/// crit: among enough players some crit on their few hits by chance); then it's left out
/// for every player whose hits of it so far all crit too.
/// A player without the specialty soon has one that didn't, which settles it for them for
/// good: until then only their first few crits of it are left out (at a 40% chance, two
/// thirds of a hit on average).
///
/// It grows with the players and skills seen in a login, and is read at every fight's end
/// under the meter's lock: so it's kept by player, with everyone's together and which
/// skills a player's hits alone show crit on every hit kept as it goes, and reading it
/// looks only at the players asked about.
#[derive(Debug, Default)]
pub struct CritLog {
    /// Player -> skill -> (hits, crits).
    hits: HashMap<u64, HashMap<u32, (u64, u64)>>,
    /// Skill -> everyone's (hits, crits) together.
    everyone: HashMap<u32, (u64, u64)>,
    /// Skill -> how many players' hits of it alone show it crits on every hit.
    shown_by: HashMap<u32, u32>,
}

/// Enough hits, every one a crit.
fn all_crit((n, k): (u64, u64)) -> bool {
    n >= SURE_CRIT_HITS && k == n
}

impl CritLog {
    pub fn note(&mut self, player: u64, skill: u32, crit: bool) {
        self.add(player, skill, (1, u64::from(crit)));
        let all = self.everyone.entry(skill).or_default();
        all.0 += 1;
        all.1 += u64::from(crit);
    }

    /// Adds hits to one player's count of a skill.
    fn add(&mut self, player: u64, skill: u32, (n, k): (u64, u64)) {
        let c = self.hits.entry(player).or_default().entry(skill).or_default();
        let before = all_crit(*c);
        (c.0, c.1) = (c.0 + n, c.1 + k);
        match (before, all_crit(*c)) {
            (false, true) => *self.shown_by.entry(skill).or_default() += 1,
            (true, false) => self.unshown(skill),
            _ => {}
        }
    }

    /// One player's hits of `skill` no longer show it crits on every hit.
    fn unshown(&mut self, skill: u32) {
        if let Some(by) = self.shown_by.get_mut(&skill) {
            *by -= 1;
            if *by == 0 {
                self.shown_by.remove(&skill);
            }
        }
    }

    /// `id` is `owner`'s summon, whose hits were noted under its own ID until its owner was
    /// known: they're the owner's (as the fight's hits are, see [`crate::meter`]).
    pub fn rekey(&mut self, id: u64, owner: u64) {
        if id == owner {
            return;
        }
        let Some(skills) = self.hits.remove(&id) else { return };
        for (skill, c) in skills {
            if all_crit(c) {
                self.unshown(skill);
            }
            self.add(owner, skill, c);
        }
    }

    /// Entity IDs from the previous login mean nothing now.
    pub fn forget(&mut self) {
        self.hits.clear();
        self.everyone.clear();
        self.shown_by.clear();
    }

    /// The skills of `players` that crit on every hit: sure ones, and ones with too few hits
    /// to tell, each sorted.
    pub fn of(&self, players: &HashSet<u64>) -> (Vec<CritSkill>, Vec<CritSkill>) {
        let proven = |skill: u32| self.shown_by.contains_key(&skill) || self.everyone.get(&skill).is_some_and(|c| all_crit(*c));
        let (mut sure, mut maybe) = (Vec::new(), Vec::new());
        for &player in players {
            for (&skill, &(n, k)) in self.hits.get(&player).into_iter().flatten() {
                if k != n {
                    continue;
                }
                if proven(skill) {
                    sure.push(CritSkill { player, skill, n });
                } else if n >= MAYBE_CRIT_HITS {
                    maybe.push(CritSkill { player, skill, n });
                }
            }
        }
        sure.sort_by_key(|c| (c.player, c.skill));
        maybe.sort_by_key(|c| (c.player, c.skill));
        (sure, maybe)
    }
}

/// One stagger as the gauge tells it, in capture µs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StaggerTime {
    pub target: u64,
    pub from_us: u64,
    /// None while it lasts.
    pub to_us: Option<u64>,
    /// How long it lasts, as far as the game has said.
    pub lasts_us: u64,
}

impl StaggerTime {
    /// When it's over at the latest, should the message that ends it be missed.
    pub fn latest_end(&self) -> u64 {
        self.from_us + self.lasts_us + STAGGER_LATE_US
    }
}

/// Staggers as the gauge tells them, oldest first.
#[derive(Debug, Clone, Default)]
pub struct StaggerLog(Vec<StaggerTime>);

impl StaggerLog {
    /// A target's stagger gauge said whether it's staggered: a stagger starts or ends. One
    /// open for longer than a stagger lasts lost its end, and ends there.
    pub fn note(&mut self, target: u64, ts_us: u64, staggered: bool) {
        let began = StaggerTime { target, from_us: ts_us, to_us: None, lasts_us: STAGGER_US };
        match self.open(target) {
            Some(s) if !staggered => s.to_us = Some(ts_us),
            Some(s) if ts_us > s.latest_end() => {
                s.to_us = Some(s.latest_end());
                self.0.push(began);
            }
            None if staggered => self.0.push(began),
            _ => {}
        }
    }

    /// How long the stagger going on lasts.
    pub fn lasts(&mut self, target: u64, lasts_us: u64) {
        if let Some(s) = self.open(target) {
            s.lasts_us = lasts_us;
        }
    }

    fn open(&mut self, target: u64) -> Option<&mut StaggerTime> {
        self.0.iter_mut().rev().find(|s| s.target == target && s.to_us.is_none())
    }

    /// Whether a stagger may still be going on at `at_us` or after.
    fn lasts_to(s: &StaggerTime, at_us: u64) -> bool {
        s.to_us.unwrap_or(s.latest_end()) >= at_us
    }

    /// Forgets the staggers over before `at_us`.
    pub fn forget_before(&mut self, at_us: u64) {
        self.0.retain(|s| Self::lasts_to(s, at_us));
    }

    /// The staggers going on at `at_us` or after: what a fight that takes in hits from then
    /// on starts with.
    pub fn since(&self, at_us: u64) -> StaggerLog {
        StaggerLog(self.0.iter().filter(|s| Self::lasts_to(s, at_us)).copied().collect())
    }

    pub fn spans(&self) -> impl Iterator<Item = &StaggerTime> {
        self.0.iter()
    }
}

impl HoldLog {
    /// Moved along by `ms` (a fight placed after others in a dungeon run).
    pub fn shifted(mut self, ms: u32) -> Self {
        for s in &mut self.staggers {
            s.start = s.start.saturating_add(ms);
            s.end = s.end.saturating_add(ms);
        }
        self
    }
}

/// `k` of `n`, with the 95% range of the rate it suggests (Wilson's).
#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq)]
pub struct Rate {
    pub k: u64,
    pub n: u64,
    pub low: f64,
    pub high: f64,
}

impl Rate {
    pub fn new(k: u64, n: u64) -> Self {
        if n == 0 {
            return Rate { k, n, low: 0.0, high: 1.0 };
        }
        let (z, nf) = (1.96f64, n as f64);
        let p = k as f64 / nf;
        let z2 = z * z;
        let mid = p + z2 / (2.0 * nf);
        let spread = z * (p * (1.0 - p) / nf + z2 / (4.0 * nf * nf)).sqrt();
        let d = 1.0 + z2 / nf;
        Rate { k, n, low: ((mid - spread) / d).max(0.0), high: ((mid + spread) / d).min(1.0) }
    }
}

/// How one boss held up against one player.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct HeldUp {
    pub player: u64,
    pub target: u64,
    /// Their direct hits from the front or side outside its staggers, and how many it
    /// parried.
    pub parried: Rate,
    /// Their crits outside its staggers, from behind and from the front or side (skills
    /// that crit on every hit left out).
    pub crit_back: Rate,
    pub crit_front: Rate,
    /// Their crits while it was staggered.
    pub crit_staggered: Rate,
    /// Crowd-control effects of theirs it resisted.
    pub cc_resisted: u64,
}

/// The read-out for a fight.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct HoldUp {
    /// One row per player and boss: bosses in the order first hit, players as the fight's
    /// rows list them (most damage first).
    pub rows: Vec<HeldUp>,
    /// Skills left out of the crit counts of a player shown: they crit on every hit of
    /// theirs (by a specialty).
    pub sure_crits: Vec<u32>,
    /// Skills that crit on every hit of a player shown, but on too few to tell: left in.
    pub maybe_crits: Vec<u32>,
}

/// How the targets `is_boss` picks held up against each player in the fight, or None for
/// a fight saved before parries were kept (it would read as none parried).
pub fn hold_up(a: &Analysis, is_boss: impl Fn(u64) -> bool) -> Option<HoldUp> {
    let log = a.hold.as_ref()?;
    let mut spans: HashMap<u64, Vec<(u32, u32)>> = HashMap::new();
    for s in &log.staggers {
        spans.entry(s.target).or_default().push((s.start, s.end));
    }
    // Inside a stagger, or on its first or last millisecond: then it can't be told whether
    // the hit came before or after (the one that breaks the gauge comes with the break).
    let staggered = |h: &TimelineHit| spans.get(&h.target).is_some_and(|v| v.iter().any(|(a, b)| h.t > *a && h.t < *b));
    let on_edge = |h: &TimelineHit| spans.get(&h.target).is_some_and(|v| v.iter().any(|(a, b)| h.t == *a || h.t == *b));
    let direct = |h: &&TimelineHit| h.flags & (TimelineHit::DOT | TimelineHit::REFLECTED) == 0;

    // Each player's skills that crit on every hit of theirs (see `CritLog`).
    let sure: HashSet<(u64, u32)> = log.sure_crits.iter().map(|c| (c.player, c.skill)).collect();

    #[derive(Default)]
    struct Tally {
        exposed: u64,
        parried: u64,
        back: (u64, u64),
        front: (u64, u64),
        staggered: (u64, u64),
        resisted: u64,
    }
    let mut tallies: HashMap<(u64, u64), Tally> = HashMap::new();
    let mut bosses: Vec<u64> = Vec::new();
    let mut boss = |target: u64| {
        if !bosses.contains(&target) && is_boss(target) {
            bosses.push(target);
        }
        bosses.contains(&target)
    };
    for h in a.hits.iter().filter(direct) {
        if !boss(h.target) || on_edge(h) {
            continue;
        }
        let t = tallies.entry((h.player, h.target)).or_default();
        let crit = u64::from(h.flags & TimelineHit::CRIT != 0);
        let back = h.flags & TimelineHit::BACK != 0;
        if staggered(h) {
            t.staggered.0 += 1;
            t.staggered.1 += crit;
            continue;
        }
        if !back {
            t.exposed += 1;
            t.parried += u64::from(h.parried);
        }
        if sure.contains(&(h.player, h.skill)) {
            continue;
        }
        let into = if back { &mut t.back } else { &mut t.front };
        into.0 += 1;
        into.1 += crit;
    }
    for r in &log.resisted {
        if boss(r.target) {
            tallies.entry((r.player, r.target)).or_default().resisted += r.n;
        }
    }

    let order: Vec<u64> = a.view.players.iter().map(|p| p.id).collect();
    let rank = |p: u64| order.iter().position(|x| *x == p).unwrap_or(usize::MAX);
    let mut rows: Vec<HeldUp> = tallies
        .into_iter()
        .map(|((player, target), t)| HeldUp {
            player,
            target,
            parried: Rate::new(t.parried, t.exposed),
            crit_back: Rate::new(t.back.1, t.back.0),
            crit_front: Rate::new(t.front.1, t.front.0),
            crit_staggered: Rate::new(t.staggered.1, t.staggered.0),
            cc_resisted: t.resisted,
        })
        .collect();
    rows.sort_by_key(|r| (bosses.iter().position(|b| *b == r.target), rank(r.player), r.player));
    // Named under the table: the skills of the players in it.
    let shown: HashSet<u64> = rows.iter().map(|r| r.player).collect();
    let skills = |list: &[CritSkill]| -> BTreeSet<u32> { list.iter().filter(|c| shown.contains(&c.player)).map(|c| c.skill).collect() };
    let sure_crits = skills(&log.sure_crits);
    let maybe_crits = skills(&log.maybe_crits).difference(&sure_crits).copied().collect();
    Some(HoldUp { rows, sure_crits: sure_crits.into_iter().collect(), maybe_crits })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meter::{EncounterView, PlayerRow};

    const BOSS: u64 = 50;
    const MOB: u64 = 60;

    fn hit(t: u32, player: u64, target: u64, skill: u32, flags: u8, parried: bool) -> TimelineHit {
        TimelineHit { t, player, target, skill, cast: 0, damage: 100, flags, n: 1, parried }
    }

    fn row(id: u64) -> PlayerRow {
        serde_json::from_str(&format!(
            r#"{{"id":{id},"name":"Testchanter","is_self":false,"class_code":18,"class_name":null,"damage":1,"dps":1.0,"share":1.0,"hits":1,"max_hit":1,"skills":[]}}"#
        ))
        .unwrap()
    }

    fn analysis(hits: Vec<TimelineHit>, hold: Option<HoldLog>) -> Analysis {
        let view: EncounterView = serde_json::from_str(
            r#"{"active":false,"duration_s":60.0,"total_damage":1,"total_dps":1.0,"target":null,"target_id":null,"target_type":null,"target_count":1,"start_us":0,"end_us":0,"players":[]}"#,
        )
        .unwrap();
        let mut a: Analysis = serde_json::from_value(serde_json::json!({
            "view": view, "hits": [], "effects": [], "names": {}, "mob_types": {}
        }))
        .unwrap();
        a.view.players = vec![row(2), row(1)];
        a.hits = hits;
        a.hold = hold;
        a
    }

    #[test]
    fn parries_count_only_hits_from_the_front_or_side() {
        let (front, back) = (TimelineHit::FRONT, TimelineHit::BACK);
        let hits = vec![
            hit(100, 1, BOSS, 11, front, true),
            hit(200, 1, BOSS, 11, 0, false), // the side
            hit(300, 1, BOSS, 11, back, false),
            hit(400, 1, BOSS, 11, front | TimelineHit::DOT, false), // a tick isn't a hit
            hit(500, 1, MOB, 11, front, true),                      // not a boss
        ];
        let h = hold_up(&analysis(hits, Some(HoldLog::default())), |t| t == BOSS).unwrap();
        assert_eq!(h.rows.len(), 1);
        let r = &h.rows[0];
        assert_eq!((r.player, r.target, r.parried.k, r.parried.n), (1, BOSS, 1, 2));
        assert_eq!((r.crit_back.n, r.crit_front.n, r.crit_staggered.n), (1, 2, 0));
    }

    #[test]
    fn a_reflected_hit_is_no_hit_of_theirs() {
        // Damage the boss took from its own hit on a player bounced back (Wave Armor) has no
        // position, so it would count as one more hit from the front or side, not parried
        // and no crit. It isn't one of the player's hits.
        let front = TimelineHit::FRONT;
        let hits = vec![hit(100, 1, BOSS, 11, front, true), hit(200, 1, BOSS, 11, front | TimelineHit::CRIT, false)];
        let mut with = hits.clone();
        with.push(hit(300, 1, BOSS, 11_270_500, TimelineHit::REFLECTED, false));
        with.push(hit(400, 1, BOSS, 11_270_500, front | TimelineHit::REFLECTED, false));
        let read = |hits: Vec<TimelineHit>| {
            let h = hold_up(&analysis(hits, Some(HoldLog::default())), |t| t == BOSS).unwrap();
            h.rows.iter().map(|r| (r.parried.k, r.parried.n, r.crit_front.k, r.crit_front.n, r.crit_back.n)).collect::<Vec<_>>()
        };
        assert_eq!(read(with), read(hits));
        assert_eq!(read(vec![hit(300, 1, BOSS, 11_270_500, TimelineHit::REFLECTED, false)]), []);
    }

    #[test]
    fn crits_inside_a_stagger_are_counted_apart() {
        let crit = TimelineHit::CRIT;
        let hold = HoldLog { staggers: vec![StaggerSpan { target: BOSS, start: 1000, end: 6000 }], ..Default::default() };
        let hits = vec![
            hit(500, 1, BOSS, 11, 0, false),
            hit(1000, 1, BOSS, 11, 0, false), // with the break: left out
            hit(1500, 1, BOSS, 11, crit, false),
            hit(5999, 1, BOSS, 11, crit | TimelineHit::BACK, false),
            hit(6000, 1, BOSS, 11, crit, true), // with the gauge's return: left out
            hit(3000, 1, BOSS, 11, crit | TimelineHit::FRONT, true), // nor are parries inside
            hit(6500, 1, BOSS, 11, crit, false),
        ];
        let h = hold_up(&analysis(hits, Some(hold)), |t| t == BOSS).unwrap();
        let r = &h.rows[0];
        assert_eq!((r.crit_staggered.k, r.crit_staggered.n), (3, 3));
        assert_eq!((r.crit_front.k, r.crit_front.n), (1, 2));
        assert_eq!(r.crit_back.n, 0);
        assert_eq!((r.parried.k, r.parried.n), (0, 2));
    }

    #[test]
    fn a_skill_that_always_crits_is_left_out_of_that_players_crits() {
        let crit = TimelineHit::CRIT;
        // Player 1's skill 7 crit on every hit of theirs so far; so did player 2's skill 9,
        // on too few to tell. Player 2's skill 7 is counted: it's player 1's that always crits.
        let mut hits: Vec<TimelineHit> = (0..5).map(|i| hit(i * 10, 1, BOSS, 7, crit, false)).collect();
        hits.extend((0..4).map(|i| hit(100 + i * 10, 1, BOSS, 8, if i == 0 { 0 } else { crit }, false)));
        hits.extend((0..3).map(|i| hit(200 + i * 10, 2, BOSS, 7, if i == 0 { 0 } else { crit }, false)));
        hits.push(hit(300, 2, BOSS, 9, crit, false));
        let hold = HoldLog {
            sure_crits: vec![CritSkill { player: 1, skill: 7, n: 30 }],
            maybe_crits: vec![CritSkill { player: 2, skill: 9, n: 12 }, CritSkill { player: 3, skill: 11, n: 12 }],
            ..Default::default()
        };
        let h = hold_up(&analysis(hits, Some(hold)), |t| t == BOSS).unwrap();
        // Named under the table: player 3 isn't in it.
        assert_eq!((h.sure_crits.as_slice(), h.maybe_crits.as_slice()), ([7].as_slice(), [9].as_slice()));
        let crits: Vec<(u64, u64, u64, u64)> = h.rows.iter().map(|r| (r.player, r.crit_front.k, r.crit_front.n, r.parried.n)).collect();
        // Still counted for parries.
        assert_eq!(crits, [(2, 3, 4, 4), (1, 3, 4, 9)]);
    }

    #[test]
    fn whether_a_skill_always_crits_rests_on_every_hit_seen() {
        let mut log = CritLog::default();
        for i in 0..40 {
            log.note(1, 7, true); // 40 of 40
            log.note(1, 8, i != 39); // 39 of 40: one that didn't settles it
            if i < 29 {
                log.note(1, 9, true); // 29 of 29: too few
            }
            if i < 9 {
                log.note(1, 10, true); // 9 of 9: not even named
            }
        }
        // Player 2's skill 7: 3 of 3, and player 1's 40 of 40 show it always crits. Player
        // 3's didn't once, so theirs count.
        for crit in [true, true, true] {
            log.note(2, 7, crit);
        }
        for crit in [true, false, true] {
            log.note(3, 7, crit);
        }
        let (sure, maybe) = log.of(&HashSet::from([1, 2, 3]));
        assert_eq!(sure, [CritSkill { player: 1, skill: 7, n: 40 }, CritSkill { player: 2, skill: 7, n: 3 }]);
        assert_eq!(maybe, [CritSkill { player: 1, skill: 9, n: 29 }]);
        // One more crit and it's sure; only the players asked about.
        log.note(1, 9, true);
        assert_eq!(log.of(&HashSet::from([1])).0.len(), 2);
        assert_eq!(log.of(&HashSet::from([2])), (vec![CritSkill { player: 2, skill: 7, n: 3 }], Vec::new()));
        // Three players' 10 hits each, all crits: it always crits for all three. Not when a
        // fourth player's didn't once: then each is too few to tell.
        for (player, crit) in [(4, true), (5, true), (6, true), (7, false)] {
            for _ in 0..10 {
                log.note(player, 12, true);
            }
            log.note(player, 12, crit);
        }
        let shown = HashSet::from([4, 5, 6]);
        assert_eq!(log.of(&shown).1.len(), 3);
        let mut three = CritLog::default();
        for player in [4, 5, 6] {
            for _ in 0..11 {
                three.note(player, 12, true);
            }
        }
        assert_eq!(three.of(&shown).0.iter().map(|c| (c.player, c.skill, c.n)).collect::<Vec<_>>(), [(4, 12, 11), (5, 12, 11), (6, 12, 11)]);
        log.forget();
        assert_eq!(log.of(&HashSet::from([1, 2])), (Vec::new(), Vec::new()));
    }

    /// What [`CritLog::of`] gives, worked out from every (player, skill) count at once, as
    /// it was before the log kept its sums as it went.
    fn crits_from_scratch(counts: &HashMap<(u64, u32), (u64, u64)>, players: &HashSet<u64>) -> (Vec<CritSkill>, Vec<CritSkill>) {
        let mut everyone: HashMap<u32, (u64, u64)> = HashMap::new();
        let mut proven: HashSet<u32> = HashSet::new();
        for (&(_, skill), &(n, k)) in counts {
            let all = everyone.entry(skill).or_default();
            all.0 += n;
            all.1 += k;
            if n >= SURE_CRIT_HITS && k == n {
                proven.insert(skill);
            }
        }
        proven.extend(everyone.iter().filter(|(_, (n, k))| *n >= SURE_CRIT_HITS && k == n).map(|(s, _)| *s));
        let (mut sure, mut maybe) = (Vec::new(), Vec::new());
        for (&(player, skill), &(n, k)) in counts {
            if k != n || !players.contains(&player) {
                continue;
            }
            if proven.contains(&skill) {
                sure.push(CritSkill { player, skill, n });
            } else if n >= MAYBE_CRIT_HITS {
                maybe.push(CritSkill { player, skill, n });
            }
        }
        sure.sort_by_key(|c| (c.player, c.skill));
        maybe.sort_by_key(|c| (c.player, c.skill));
        (sure, maybe)
    }

    #[test]
    fn the_log_reads_as_every_count_at_once_would() {
        // Eight players' hits of five skills, most crits (some always), a summon's moving
        // to its owner now and then: after each, what the log says is what all the counts
        // say. Player 5's skill 6 crits every time, on too few hits to tell.
        let mut log = CritLog::default();
        let mut counts: HashMap<(u64, u32), (u64, u64)> = HashMap::new();
        log.note(6, 6, false);
        counts.insert((6, 6), (1, 0));
        let mut seed = 0x2545_f491_u64;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let everyone: HashSet<u64> = (1..=8).collect();
        for i in 0..4000 {
            let (player, skill) = (1 + next() % 8, 1 + (next() % 5) as u32);
            // Skills 1 and 2 always crit for players 1 to 4; the rest one time in eight.
            let crit = (skill <= 2 && player <= 4) || next() % 8 != 0;
            log.note(player, skill, crit);
            let c = counts.entry((player, skill)).or_default();
            (c.0, c.1) = (c.0 + 1, c.1 + u64::from(crit));
            if i % 200 == 0 {
                log.note(5, 6, true);
                let c = counts.entry((5, 6)).or_default();
                (c.0, c.1) = (c.0 + 1, c.1 + 1);
            }
            if i % 500 == 499 {
                // Player 8 was a summon of player 3's (or 7's).
                let owner = if i % 1000 == 999 { 3 } else { 7 };
                log.rekey(8, owner);
                for skill in 1..=5 {
                    if let Some((n, k)) = counts.remove(&(8, skill)) {
                        let c = counts.entry((owner, skill)).or_default();
                        (c.0, c.1) = (c.0 + n, c.1 + k);
                    }
                }
            }
            if i % 97 == 0 || i % 500 == 499 {
                for shown in [everyone.clone(), HashSet::from([1, 3, 7]), HashSet::from([8])] {
                    assert_eq!(log.of(&shown), crits_from_scratch(&counts, &shown), "after {i} notes");
                }
            }
        }
        assert!(!log.of(&everyone).0.is_empty() && !log.of(&everyone).1.is_empty(), "both kinds came up");
    }

    #[test]
    fn a_summons_crits_before_its_owner_was_known_are_the_owners() {
        // Its 30 hits of a skill, all crits, noted under its own ID: once its owner is
        // known they're theirs, with the owner's own.
        let mut log = CritLog::default();
        for _ in 0..30 {
            log.note(52001, 100_044, true);
        }
        log.note(5503, 100_044, true);
        let owner = HashSet::from([5503]);
        assert_eq!(log.of(&owner).0, [CritSkill { player: 5503, skill: 100_044, n: 1 }]);
        log.rekey(52001, 5503);
        assert_eq!(log.of(&owner).0, [CritSkill { player: 5503, skill: 100_044, n: 31 }]);
        assert_eq!(log.of(&HashSet::from([52001])), (Vec::new(), Vec::new()));
        // One that didn't crit, moved over, settles it for the owner.
        log.note(52002, 100_044, false);
        log.rekey(52002, 5503);
        assert_eq!(log.of(&owner).0, []);
    }

    #[test]
    fn a_fight_starts_with_the_staggers_going_on() {
        const S: u64 = 1_000_000;
        let mut log = StaggerLog::default();
        log.note(BOSS, 2 * S, true);
        log.note(BOSS, 7 * S, false);
        log.note(MOB, 10 * S, true);
        log.note(MOB, 10 * S + 500_000, true); // still the same stagger
        let spans = |l: &StaggerLog| l.spans().map(|s| (s.target, s.from_us, s.to_us)).collect::<Vec<_>>();
        // From 5 s: both; from 8 s: only the one still going.
        assert_eq!(spans(&log.since(5 * S)), [(BOSS, 2 * S, Some(7 * S)), (MOB, 10 * S, None)]);
        assert_eq!(spans(&log.since(8 * S)), [(MOB, 10 * S, None)]);
        // One whose end was missed is over a stagger's length after it began.
        assert!(spans(&log.since(10 * S + STAGGER_MAX_US + 1)).is_empty());
        log.forget_before(8 * S);
        assert_eq!(spans(&log), [(MOB, 10 * S, None)]);
    }

    #[test]
    fn a_stagger_lasts_as_long_as_the_game_says() {
        const S: u64 = 1_000_000;
        let mut log = StaggerLog::default();
        log.note(BOSS, 10 * S, true);
        log.note(MOB, 10 * S, true);
        log.lasts(BOSS, 10 * S + 100_000);
        // Still staggered 8 s on, and no end yet: one of 10 s goes on, one of 5 s lost its
        // end and the message opens the next.
        log.note(BOSS, 18 * S, true);
        log.note(MOB, 18 * S, true);
        let spans = |l: &StaggerLog| l.spans().map(|s| (s.target, s.from_us, s.to_us)).collect::<Vec<_>>();
        assert_eq!(spans(&log), [(BOSS, 10 * S, None), (MOB, 10 * S, Some(10 * S + STAGGER_MAX_US)), (MOB, 18 * S, None)]);
        // Its own end is a second after it should be over.
        assert_eq!(spans(&log.since(21 * S)), [(BOSS, 10 * S, None), (MOB, 18 * S, None)]);
        assert!(spans(&log.since(25 * S)).is_empty());
        log.note(BOSS, 20 * S + 150_000, false);
        // One that's over keeps its length, and the next has its own.
        log.note(BOSS, 40 * S, true);
        log.lasts(BOSS, 5 * S);
        let lengths: Vec<u64> = log.spans().filter(|s| s.target == BOSS).map(|s| s.lasts_us).collect();
        assert_eq!(lengths, [10 * S + 100_000, 5 * S]);
    }

    #[test]
    fn resisted_crowd_control_and_row_order() {
        let hold = HoldLog {
            staggers: Vec::new(),
            resisted: vec![
                ResistedCc { player: 1, target: BOSS, skill: 17_050_240, n: 3 },
                ResistedCc { player: 1, target: BOSS, skill: 17_010_240, n: 2 },
                ResistedCc { player: 2, target: MOB, skill: 17_050_240, n: 9 },
            ],
            ..Default::default()
        };
        // Player 2 hit the boss, player 1 only had effects resisted: both get a row, in the
        // fight's order (2 first).
        let h = hold_up(&analysis(vec![hit(100, 2, BOSS, 11, 0, false)], Some(hold)), |t| t == BOSS).unwrap();
        let rows: Vec<_> = h.rows.iter().map(|r| (r.player, r.cc_resisted, r.parried.n)).collect();
        assert_eq!(rows, [(2, 0, 1), (1, 5, 0)]);
    }

    #[test]
    fn a_fight_saved_before_has_no_read_out() {
        assert!(hold_up(&analysis(vec![hit(100, 1, BOSS, 11, 0, false)], None), |_| true).is_none());
    }

    #[test]
    fn the_range_of_a_rate() {
        // 74 of 206 parried: 35.9%, 29.7% to 42.7%.
        let r = Rate::new(74, 206);
        assert!((r.low - 0.297).abs() < 0.001 && (r.high - 0.427).abs() < 0.001, "{r:?}");
        // None of 100 still allows up to 3.7%.
        let r = Rate::new(0, 100);
        assert_eq!(r.low, 0.0);
        assert!((r.high - 0.037).abs() < 0.001);
        assert_eq!(Rate::new(0, 0), Rate { k: 0, n: 0, low: 0.0, high: 1.0 });
    }

    #[test]
    fn a_run_moves_its_staggers_along() {
        let log = HoldLog { staggers: vec![StaggerSpan { target: 1, start: 10, end: 20 }], ..Default::default() };
        assert_eq!(log.shifted(1000).staggers, vec![StaggerSpan { target: 1, start: 1010, end: 1020 }]);
    }
}
