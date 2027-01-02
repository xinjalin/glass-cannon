//! The DPS meter: groups player damage into encounters and summarises them.
//!
//! Feed it every game message in order; ask for a [`Snapshot`] whenever the display
//! refreshes. Pure bookkeeping — no threads, no I/O — so it runs the same on live
//! traffic and on recorded sessions.
//!
//! An encounter is *your* fight: the targets you hit, and only your damage on them.
//! [`Scope::Party`] widens it to your party or group (the targets any of you hit, and all
//! of your damage), and [`Scope::Everyone`] to all player damage nearby. Everyone's hits on
//! your targets are kept (including hits from just before you joined), so switching the
//! scope mid-fight shows them.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::buffs::{EffectSpan, EffectTracker};
use crate::classes;
use crate::combattext::{self, Kind, Miss};
use crate::damage::{self, DamageEvent, Position};
use crate::direction::{Directions, Landed, LandedFrom};
use crate::dungeon::{Instance, Maps, OPCODE_MAP_ENTERED};
use crate::entities::{name_fit, parse_death, parse_summon_owner_name, Change, Death, NameFit, OwnerByName, PartyMember, Registry, OPCODE_DEATH};
use crate::cast::{
    parse_cast, parse_cast_end, parse_cast_start, parse_cast_stop, parse_cast_stop_why, parse_charge_start, parse_telegraph, CastStop, CHARGE_FULL_MS, CHARGE_LEAD_MS,
    CHARGE_LEVELS, OPCODE_CAST, OPCODE_CAST_END, OPCODE_CAST_START, OPCODE_CAST_STOP, OPCODE_CHARGE_START, OPCODE_CHARGE_STOP, OPCODE_OWN_CHARGE_END, OPCODE_TELEGRAPH,
};
use crate::cooldowns::{self, CastCooldowns, CasterCooldown, CooldownView, Cooldowns};
use crate::pvp::{PvpSession, PvpTracker};
use crate::skillgroups::SkillGroups;
use crate::fieldboss::{parse_world_map, FieldBoss, OPCODE_WORLD_MAP};
use crate::holdup::{CritLog, HoldLog, ResistedCc, StaggerLog, StaggerSpan, STAGGER_LATE_US};
use crate::state::{self, Stagger, REMOVED_DIED, REMOVED_GONE};
use crate::hp;
use crate::protocol::{OPCODE_DAMAGE, OPCODE_DOT};

/// While a boss in the fight is alive and in combat, quiet this long ends it instead.
const BOSS_IDLE_TIMEOUT_US: u64 = 90_000_000;
/// How long bosses' casts are kept.
const BOSS_LOG_US: u64 = 30 * 60 * 1_000_000;
/// A boss's pull this long before the first hit on it is still that fight's.
const PULL_LEAD_US: u64 = 120_000_000;
/// A boss's first aggro is its pull when it goes into combat this soon after.
const AGGRO_LEAD_US: u64 = 30_000_000;
/// A cast begun this soon before a stagger ends isn't made from inside it: a boss's next cast
/// comes in the same bundle as the gauge's return, before it.
const STAGGER_ENDING_US: u64 = 500_000;
/// A boss is no longer said to be staggered this long after it should be over, should the
/// gauge's return be missed.
const DOWN_LATE_US: u64 = 1_500_000;
/// A cast due after a stagger is taken off this long after it was, when it didn't come.
const FOLLOW_LATE_US: u64 = 1_000_000;
/// A boss with less of its HP than this (in tenths of a percent) as its fight began was
/// fought before you came.
const JOINED_LATE_BELOW: u16 = 990;
/// A cast that went off ends this soon after at most. (Kept long: it only tells it from an
/// older one of the same skill and ID.)
const CAST_END_BACK_US: u64 = 120_000_000;
/// Landing areas belong to the cast with their ID that went off this soon before.
const TELEGRAPH_WINDOW_US: u64 = 5_000_000;
/// How far back a boss's cast can have begun and still be under way (the longest cast seen is
/// 20 s, Ketu's Abyssal Gaze).
const LIVE_CAST_BACK_US: u64 = 60_000_000;
/// An instant cast of a boss's that comes again under this long after the last is a flood (Ludra's
/// Creeping Hellfire, 15 a second): past the first [`FAST_CASTS_KEPT`] only one every
/// [`FAST_CAST_EVERY_US`] is logged. Real repeated moves come 0.5 s apart or more.
const FAST_CAST_US: u64 = 400_000;
const FAST_CASTS_KEPT: u32 = 9;
const FAST_CAST_EVERY_US: u64 = 1_000_000;
/// Hits on something that died this recently don't start a new fight (damage over time
/// still ticking on a corpse).
const AFTER_DEATH_US: u64 = 10_000_000;
/// Deaths remembered this long, then forgotten (entity IDs get reused).
const DEATHS_KEPT_US: u64 = 120_000_000;
/// After a wipe, what still lands on the boss doesn't start another try: a hit already on
/// its way for this long, damage over time still ticking for this long. (In the Ludra raid
/// on 2026-11-13, a tick a second after a wipe on Ketu made a one-hit "fight" that ended as
/// a second wipe, and counted as a try.) Nor does it join a fight already going on another
/// target (an add, a stray mob), which would make that a boss fight and end it as a second
/// wipe on the boss's next full-HP update. The boss back in combat at least
/// [`AFTER_WIPE_HIT_US`] on is the next pull: from then on, its damage counts again.
const AFTER_WIPE_HIT_US: u64 = 5_000_000;
const AFTER_WIPE_TICK_US: u64 = 30_000_000;
/// A boss of the fight that went out of view (`0x3642` reason 1) is waited for this long: 53
/// of the 78 that left so in our recordings came back as the same mob, all but two of those
/// within 90 s. Not seen again by then, the try is over.
const AWAY_US: u64 = 90_000_000;
/// A boss back in view with more HP than it was last known to have, by over this share of
/// its max (one in so many), reset out of sight. (Veltiras, 2026-12-23: out of view at 20%,
/// seen again 53 s later at 77%, the next try under way. None that came back into the same
/// fight had any more than it left with.)
const RESET_RISE: u64 = 20;
/// The mob types of bosses' copies and helpers: many are marked as bosses, but have no
/// stagger gauge (see [`Meter::is_copy`]). From 2,980,000 on they are Nightmare's real bosses.
const COPY_TYPES: std::ops::RangeInclusive<u32> = 2_900_000..=2_979_999;
/// A death recap lists this many of the last hits.
const RECAP_HITS: usize = 12;
/// A death's timeline: from the last full HP, but this far back at least and at most.
const DEATH_WINDOW_MIN_US: u64 = 15_000_000;
const DEATH_WINDOW_MAX_US: u64 = 60_000_000;
/// Boss casts from this long before the timeline starts are on it too (one may still be
/// going on as it starts).
const DEATH_CASTS_LEAD_US: u64 = 10_000_000;
/// Hits of a skill this close to the killing hit are the same move, on whoever it reached.
const SAME_MOVE_US: u64 = 2_000_000;
/// Hits on them this close to the killing hit landed with it, one blow: a move's several
/// hits come in one message bundle, the server's next ones 50 ms on (in the recordings).
const BLOW_US: u64 = 10_000;
/// A death the game names no skill for was still a hit's if the hit came this close before
/// it and took all the HP they had (a damage-over-time tick, 48 ms before, in one recording).
const NAMELESS_BLOW_US: u64 = 1_000_000;
/// The cast a killing hit belongs to began at most this long before it.
const CAUSE_BACK_US: u64 = 20_000_000;
/// A boss's facing, from its last cast, is trusted this long.
const FACING_FRESH_US: u64 = 15_000_000;
/// The most points a death's HP or shield line has.
const DEATH_POINTS: usize = 400;
/// Pings kept for the median.
const PINGS_KEPT: usize = 6;
/// Damage over this long sets how fast a target is going down (its time to kill).
const KILL_RATE_US: u64 = 10_000_000;
/// How long a mob stays on you before it counts as attacking you (the boss warnings' "on you").
/// In the Ludra raid (2026-11-07) Ketu sometimes turned to someone and away in one burst.
const ON_YOU_HOLD_US: u64 = 300_000;

/// The world map counts as closed this long after the game's last request for its contents.
/// It asks every 1.14-1.25 s while it's open (186 gaps in our captures, 99% within
/// 1.25 s), so this is a quarter second past the longest.
pub const WORLD_MAP_GONE_US: u64 = 1_500_000;

/// No activity in your fight for this long ends the encounter.
pub const DEFAULT_IDLE_TIMEOUT_US: u64 = 15_000_000;
/// Hits by others are remembered this long, so joining a fight late still shows
/// what happened to that target before you arrived.
const LOOKBACK_US: u64 = 30_000_000;
const LOOKBACK_MAX_EVENTS: usize = 50_000;
/// Player skill IDs are 8 digits (class prefix + skill); mob skills are 7.
const PLAYER_SKILL_MIN: u32 = 10_000_000;
/// Skills summoned creatures (and some mobs) use: 8 digits like a class skill, but not one.
const CREATURE_SKILLS: std::ops::Range<u32> = 16_990_000..17_000_000;
/// Spirit Communion, an Elementalist's heal on themselves and their spirit: never damage,
/// whether or not the spirit's owner is known.
const SPIRIT_COMMUNION: std::ops::Range<u32> = 16_770_000..16_780_000;
/// How long a self-heal waits for the HP update that shows what it restored. In our
/// captures that update follows it in the same millisecond; anything later is something
/// else (regeneration, a tick).
const SELF_HEAL_WAIT_US: u64 = 50_000;
const MAX_SKILLS_PER_ROW: usize = 12;
/// HP samples are kept this long, so a long boss fight still has its whole HP line.
const HP_KEEP_US: u64 = 60 * 60_000_000;
/// How long after a fight's last hit its target's HP still counts for its lowest.
const LOW_HP_AFTER_US: u64 = 1_000_000;
/// How often (in samples) entities that haven't changed HP for that long are forgotten.
const HP_PRUNE_EVERY: u32 = 4096;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    /// Targets you hit, and only your damage on them.
    #[default]
    Mine,
    /// Targets you or your party hit, and only your party's damage. On your own, just you.
    Party,
    /// All player damage nearby.
    Everyone,
}

/// One player hit, reduced to what the meter needs.
#[derive(Debug, Clone, Copy)]
struct Hit {
    ts_us: u64,
    target: u64,
    attacker: u64,
    /// Who it counts for, decided when it landed: the attacker, or a summon's owner. Never
    /// looked up again later: a summon's ID can be another player's summon a minute on.
    by: u64,
    skill: u32,
    damage: u64,
    /// Which of the attacker's casts it belongs to (0 for ticks).
    cast_id: u8,
    is_dot: bool,
    crit: bool,
    perfect: bool,
    double: bool,
    position: Position,
    /// Hits it stands for: its parts when it's a multi-hit, otherwise 1.
    hit_count: u32,
    /// Damage reflected back on `target` (see [`crate::reflects`]): no cast of its own.
    reflected: bool,
    /// The target parried it (see [`DamageEvent::is_parried`]).
    parried: bool,
}

impl Hit {
    /// A heal or a mob's hit: an amount and who it went from and to, no outcomes.
    fn flow(ts_us: u64, from: u64, to: u64, skill: u32, amount: u64) -> Self {
        Hit {
            ts_us,
            target: to,
            attacker: from,
            by: from,
            skill,
            damage: amount,
            cast_id: 0,
            is_dot: true,
            crit: false,
            perfect: false,
            double: false,
            position: Position::Other(0),
            hit_count: 1,
            reflected: false,
            parried: false,
        }
    }
}

/// How a player's (or one skill's) hits landed. Each count is out of `hits`, except
/// `casts` and `multi_hits`.
#[derive(Debug, Default, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Outcomes {
    /// Casts (direct hits grouped by cast ID; ticks don't count).
    pub casts: u64,
    pub crits: u64,
    pub back: u64,
    pub front: u64,
    pub perfect: u64,
    pub double: u64,
    /// Hits that were multi-hits (two or more parts).
    pub multi: u64,
    /// Hits counting every part of a multi-hit (what the game's own counter shows).
    pub multi_hits: u64,
    /// Hits the target evaded, resisted or was immune to (accuracy: hits / (hits + missed)).
    #[serde(default)]
    pub missed: u64,
    /// Of `missed`, crowd-control effects the target resisted (a stun, a knockdown), most
    /// beside a hit of the same cast that landed. 0 in fights saved before it was counted.
    #[serde(default)]
    pub cc_resisted: u64,
}

impl Outcomes {
    fn add(&mut self, h: &Hit, new_cast: bool) {
        self.casts += u64::from(new_cast);
        self.crits += u64::from(h.crit);
        self.back += u64::from(h.position == Position::Back);
        self.front += u64::from(h.position == Position::Front);
        self.perfect += u64::from(h.perfect);
        self.double += u64::from(h.double);
        self.multi += u64::from(h.hit_count >= 2);
        self.multi_hits += u64::from(h.hit_count);
    }

    pub(crate) fn merge(&mut self, o: &Outcomes) {
        self.casts += o.casts;
        self.crits += o.crits;
        self.back += o.back;
        self.front += o.front;
        self.perfect += o.perfect;
        self.double += o.double;
        self.multi += o.multi;
        self.multi_hits += o.multi_hits;
        self.missed += o.missed;
        self.cc_resisted += o.cc_resisted;
    }
}

#[derive(Debug, Default, Clone)]
struct SkillStats {
    hits: u64,
    damage: u64,
    max: u64,
    min: u64,
    outcomes: Outcomes,
}

impl SkillStats {
    fn add(&mut self, damage: u64, outcomes: &Outcomes, hits: u64, max: u64, min: u64) {
        self.min = if self.hits == 0 { min } else { self.min.min(min) };
        self.hits += hits;
        self.damage += damage;
        self.max = self.max.max(max);
        self.outcomes.merge(outcomes);
    }
}

#[derive(Debug, Default, Clone)]
struct PlayerStats {
    damage: u64,
    hits: u64,
    max_hit: u64,
    outcomes: Outcomes,
    skills: HashMap<u32, SkillStats>,
    /// Their first and last hit.
    span: Option<(u64, u64)>,
}

impl PlayerStats {
    fn add(&mut self, h: &Hit, new_cast: bool) {
        self.span = Some(widen(self.span, (h.ts_us, h.ts_us)));
        let mut one = Outcomes::default();
        one.add(h, new_cast);
        self.damage += h.damage;
        self.hits += 1;
        self.max_hit = self.max_hit.max(h.damage);
        self.outcomes.merge(&one);
        self.skills.entry(h.skill).or_default().add(h.damage, &one, 1, h.damage, h.damage);
    }

    /// A hit the target avoided (`resisted`: a crowd-control effect it resisted).
    fn miss(&mut self, skill: u32, resisted: bool) {
        let one = Outcomes { missed: 1, cc_resisted: u64::from(resisted), ..Outcomes::default() };
        self.outcomes.merge(&one);
        self.skills.entry(skill).or_default().add(0, &one, 0, 0, 0);
    }

    fn merge(&mut self, other: &PlayerStats) {
        if let Some(span) = other.span {
            self.span = Some(widen(self.span, span));
        }
        self.damage += other.damage;
        self.hits += other.hits;
        self.max_hit = self.max_hit.max(other.max_hit);
        self.outcomes.merge(&other.outcomes);
        for (id, s) in &other.skills {
            self.skills.entry(*id).or_default().add(s.damage, &s.outcomes, s.hits, s.max, s.min);
        }
    }
}

fn widen(span: Option<(u64, u64)>, (first, last): (u64, u64)) -> (u64, u64) {
    span.map_or((first, last), |(a, b)| (a.min(first), b.max(last)))
}

/// All player damage on one target during an encounter.
#[derive(Debug, Clone)]
struct TargetLog {
    first_us: u64,
    last_us: u64,
    total: u64,
    players: HashMap<u64, PlayerStats>,
}

impl TargetLog {
    /// The log of these hits, all on one target.
    fn of<'a>(hits: impl Iterator<Item = &'a (Hit, bool)>) -> Self {
        let mut log = TargetLog { first_us: u64::MAX, last_us: 0, total: 0, players: HashMap::new() };
        for (h, new_cast) in hits {
            log.add(h, *new_cast);
        }
        log
    }

    fn add(&mut self, h: &Hit, new_cast: bool) {
        self.first_us = self.first_us.min(h.ts_us);
        self.last_us = self.last_us.max(h.ts_us);
        self.total += h.damage;
        self.players.entry(h.by).or_default().add(h, new_cast);
    }
}

#[derive(Debug, Clone)]
struct Encounter {
    /// Last time something happened in your fight.
    last_activity_us: u64,
    targets: HashMap<u64, TargetLog>,
    /// Targets you have hit.
    engaged: HashSet<u64>,
    /// Each attacker's latest cast ID per skill: a new ID is a new cast.
    last_cast: HashMap<(u64, u32), u8>,
    /// Every recorded hit in order, for the analysis views.
    hits: Vec<(Hit, bool)>,
    /// Heals during the fight: `attacker` is the healer, `target` who was healed.
    heals: Vec<Hit>,
    /// Damage players took from mobs: `attacker` is the mob, `target` the player.
    taken: Vec<Hit>,
    /// Everyone whose damage was recorded, so a mob's hit on them counts as damage taken.
    attackers: HashSet<u64>,
    /// The map it's on and when you entered it.
    instance: Option<(u32, u64)>,
    /// Players who died during it.
    deaths: Vec<(u64, Death)>,
    /// Players who came back to life during it: (when, who).
    revived: Vec<(u64, u64)>,
    /// Mobs' hits players avoided altogether (evaded, resisted, immune): `attacker` is the
    /// mob, `target` the player, no damage.
    avoided: Vec<Hit>,
    /// What only the moment of a death could say, by (when, who).
    death_notes: HashMap<(u64, u64), DeathNote>,
    /// Your party's players (you too) who did something in it, as the party was then: so
    /// it still shows them after the party breaks up.
    party: HashSet<u64>,
    end: Option<FightEnd>,
    /// Staggers in it, and any going on when it began.
    staggers: StaggerLog,
    /// Once it's over: when its targets had been pulled ([`Meter::pulls`] goes on to the next
    /// try's).
    pulls: Option<HashMap<u64, u64>>,
}

impl Encounter {
    fn new(ts_us: u64) -> Self {
        Self {
            last_activity_us: ts_us,
            targets: HashMap::new(),
            engaged: HashSet::new(),
            last_cast: HashMap::new(),
            hits: Vec::new(),
            heals: Vec::new(),
            taken: Vec::new(),
            attackers: HashSet::new(),
            instance: None,
            deaths: Vec::new(),
            revived: Vec::new(),
            avoided: Vec::new(),
            death_notes: HashMap::new(),
            party: HashSet::new(),
            end: None,
            staggers: StaggerLog::default(),
            pulls: None,
        }
    }

    /// When its first hit landed.
    fn start_us(&self) -> u64 {
        self.targets.values().map(|t| t.first_us).min().unwrap_or(self.last_activity_us)
    }

    fn record(&mut self, h: &Hit) {
        // A cast counts once, on the target its first hit landed on. A reflect is no cast.
        let new_cast = !h.is_dot && !h.reflected && self.last_cast.insert((h.attacker, h.skill), h.cast_id) != Some(h.cast_id);
        self.targets.entry(h.target).or_insert_with(|| TargetLog::of(std::iter::empty())).add(h, new_cast);
        self.attackers.insert(h.attacker);
        self.hits.push((*h, new_cast));
    }

    /// Takes out what was hit after `left_us`, when the fight's `bosses` had left for good, as
    /// a fight of its own (and with it what else happened from its first hit on). What still
    /// lands on the bosses stays, and so do the misses on a mob hit both before and after:
    /// they aren't kept one by one. None when nothing else was hit.
    fn split_after(&mut self, left_us: u64, bosses: &HashSet<u64>) -> Option<Encounter> {
        let (later, kept): (Vec<_>, Vec<_>) =
            std::mem::take(&mut self.hits).into_iter().partition(|(h, _)| h.ts_us > left_us && !bosses.contains(&h.target));
        self.hits = kept;
        let from = later.iter().map(|(h, _)| h.ts_us).min()?;
        let mut rest = Encounter { last_activity_us: self.last_activity_us, instance: self.instance, ..Encounter::new(from) };
        rest.staggers = self.staggers.since(from);
        for target in later.iter().map(|(h, _)| h.target).collect::<HashSet<u64>>() {
            let Some(whole) = self.targets.remove(&target) else { continue };
            if whole.first_us <= left_us {
                let mut before = TargetLog::of(self.hits.iter().filter(|(h, _)| h.target == target));
                for (who, p) in &whole.players {
                    for (skill, s) in &p.skills {
                        for i in 0..s.outcomes.missed {
                            before.players.entry(*who).or_default().miss(*skill, i < s.outcomes.cc_resisted);
                        }
                    }
                }
                self.targets.insert(target, before);
                rest.targets.insert(target, TargetLog::of(later.iter().filter(|(h, _)| h.target == target)));
            } else {
                rest.targets.insert(target, whole);
            }
        }
        rest.engaged = self.engaged.iter().copied().filter(|t| rest.targets.contains_key(t)).collect();
        self.engaged.retain(|t| self.targets.contains_key(t));
        rest.attackers = later.iter().map(|(h, _)| h.attacker).collect();
        self.attackers = self.hits.iter().map(|(h, _)| h.attacker).collect();
        rest.party = later.iter().map(|(h, _)| h.by).filter(|by| self.party.contains(by)).collect();
        for (theirs, here) in [(&mut rest.heals, &mut self.heals), (&mut rest.taken, &mut self.taken), (&mut rest.avoided, &mut self.avoided)] {
            (*theirs, *here) = std::mem::take(here).into_iter().partition(|h| h.ts_us >= from);
        }
        (rest.deaths, self.deaths) = std::mem::take(&mut self.deaths).into_iter().partition(|(at, _)| *at >= from);
        (rest.revived, self.revived) = std::mem::take(&mut self.revived).into_iter().partition(|(at, _)| *at >= from);
        (rest.death_notes, self.death_notes) = std::mem::take(&mut self.death_notes).into_iter().partition(|((at, _), _)| *at >= from);
        rest.last_cast = later.iter().map(|(h, _)| ((h.attacker, h.skill), h.cast_id)).collect();
        rest.hits = later;
        self.last_activity_us = self.hits.iter().map(|(h, _)| h).chain(&self.taken).map(|h| h.ts_us).max().unwrap_or(left_us);
        Some(rest)
    }

    /// The last thing that happened before the first time nothing did for longer than
    /// `quiet_us`.
    fn lull(&self, quiet_us: u64) -> Option<u64> {
        let mut at: Vec<u64> = self.hits.iter().map(|(h, _)| h).chain(&self.taken).map(|h| h.ts_us).collect();
        at.sort_unstable();
        at.windows(2).find(|w| w[1] - w[0] > quiet_us).map(|w| w[0])
    }

    /// A summon's owner turned up after some of its hits were kept under its own ID (those
    /// since `since`): they count for the owner now, and the owner's hits on it in that time
    /// (Spirit Communion) were never damage. Misses aren't kept hit by hit, so all of the
    /// summon's on a target it hit go to the owner. Returns the summon's hits that moved
    /// (target, when, whether a tick), and whether the fight changed at all.
    fn rekey(&mut self, id: u64, owner: u64, since: u64) -> (Vec<(u64, u64, bool)>, bool) {
        let mut moved = Vec::new();
        for (h, _) in &mut self.hits {
            if h.by == id && h.ts_us >= since {
                h.by = owner;
                moved.push((h.target, h.ts_us, h.is_dot));
            }
        }
        let before = self.hits.len();
        self.hits.retain(|(h, _)| !(h.target == id && h.by == owner && h.ts_us >= since));
        let mut touched: HashSet<u64> = moved.iter().map(|(target, _, _)| *target).collect();
        let removed = self.hits.len() < before;
        if removed {
            touched.insert(id);
        }
        // Each target's figures for the two again, from its hits.
        for target in touched {
            let Some(log) = self.targets.get_mut(&target) else { continue };
            let (mut theirs, mut summon) = (PlayerStats::default(), PlayerStats::default());
            for p in [log.players.remove(&id), log.players.remove(&owner)].iter().flatten() {
                for (skill, s) in &p.skills {
                    for i in 0..s.outcomes.missed {
                        theirs.miss(*skill, i < s.outcomes.cc_resisted);
                    }
                }
            }
            let (mut total, mut first, mut last) = (0, u64::MAX, 0);
            for (h, new_cast) in self.hits.iter().filter(|(h, _)| h.target == target) {
                total += h.damage;
                first = first.min(h.ts_us);
                last = last.max(h.ts_us);
                if h.by == owner {
                    theirs.add(h, *new_cast);
                } else if h.by == id {
                    summon.add(h, *new_cast);
                }
            }
            if first == u64::MAX {
                self.targets.remove(&target);
                self.engaged.remove(&target);
                continue;
            }
            (log.total, log.first_us, log.last_us) = (total, first, last);
            for (who, p) in [(owner, theirs), (id, summon)] {
                if p.hits > 0 || p.outcomes.missed > 0 {
                    log.players.insert(who, p);
                }
            }
        }
        let changed = removed || !moved.is_empty();
        (moved, changed)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SkillRow {
    pub skill: u32,
    /// Display name, filled in by the app from its skill table (None = unknown).
    pub name: Option<String>,
    /// Which skill ID's icon to show (a variant may share its base skill's icon).
    pub icon_key: Option<u32>,
    /// In damage taken: the mob type that used it (names a mob skill the data doesn't).
    #[serde(default)]
    pub source_type: Option<u32>,
    pub damage: u64,
    pub hits: u64,
    pub max: u64,
    /// Smallest single hit.
    #[serde(default)]
    pub min: u64,
    /// Fraction of this player's damage.
    pub share: f64,
    #[serde(default)]
    pub outcomes: Outcomes,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlayerRow {
    pub id: u64,
    pub name: String,
    pub is_self: bool,
    /// One of your party, group or Force (never you: that's `is_self`), now or when they did
    /// something in this fight: so a fight's rows stay as they were after the party breaks
    /// up. Kept with a saved fight; one saved before this was read has nobody in it.
    #[serde(default)]
    pub in_party: bool,
    /// First two digits of the player's skill IDs, which identify the class.
    pub class_code: Option<u32>,
    /// e.g. "Chanter".
    pub class_name: Option<String>,
    pub damage: u64,
    pub dps: f64,
    /// Fraction of everyone's damage.
    pub share: f64,
    pub hits: u64,
    pub max_hit: u64,
    #[serde(default)]
    pub outcomes: Outcomes,
    pub skills: Vec<SkillRow>,
    /// Their combat power: the party roster's, else their spawn's (players in view).
    #[serde(default)]
    pub combat_power: Option<u32>,
    /// Their server, when the game has said (see [`Registry::said_server`]).
    #[serde(default)]
    pub server: Option<u16>,
}

/// One of your party (or you), with the cooldowns they've been seen using (see
/// [`Meter::party_cooldowns`]).
#[derive(Debug, Clone, PartialEq)]
pub struct PartyCooldowns {
    pub entity: u64,
    /// None: the game hasn't named them yet.
    pub name: Option<String>,
    pub class_code: Option<u32>,
    pub is_self: bool,
    pub skills: Vec<CasterCooldown>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EncounterView {
    /// Still in combat (not yet idle).
    pub active: bool,
    pub duration_s: f64,
    pub total_damage: u64,
    pub total_dps: f64,
    /// The most-damaged target.
    pub target: Option<String>,
    /// Its entity ID, and its mob type when known (for looking up a proper name).
    pub target_id: Option<u64>,
    pub target_type: Option<u32>,
    /// It's a boss: by the app's mob data, or by the traffic.
    #[serde(default)]
    pub target_boss: bool,
    pub target_count: usize,
    /// Capture time of the first and last counted hit (µs since the Unix epoch).
    pub start_us: u64,
    pub end_us: u64,
    /// Highest damage first.
    pub players: Vec<PlayerRow>,
    /// Healing done, per healer (most first). Here `damage`, `dps` and `share` mean
    /// healing, healing per second and share of all healing; the skills are the heals.
    #[serde(default)]
    pub healing: Vec<PlayerRow>,
    /// The map the fight was on, and when you entered it (which stay on that map: a
    /// dungeon run). Unknown in fights saved before this was read.
    #[serde(default)]
    pub map: Option<u32>,
    #[serde(default)]
    pub instance_us: Option<u64>,
    /// Damage taken from mobs, per player (most first); the skills are what hit them.
    #[serde(default)]
    pub taken: Vec<PlayerRow>,
    #[serde(default)]
    pub total_healing: u64,
    #[serde(default)]
    pub total_taken: u64,
    /// How it ended (None while it's going on, and in fights saved before this was read).
    #[serde(default)]
    pub end: Option<FightEnd>,
    /// Deaths of the players shown, in order.
    #[serde(default)]
    pub deaths: Vec<DeathView>,
    /// When the boss goes berserk (µs since the Unix epoch), if the game said: on the PC's
    /// clock, matched to the game's by its pings (fights saved by v0.58.0 have the game's).
    #[serde(default)]
    pub berserk_us: Option<u64>,
    /// `berserk_us` is on the PC's clock. False in fights saved by v0.58.0 and before: theirs
    /// is the server's, which can be over a minute off (so the analysis marks no enrage).
    #[serde(default)]
    pub berserk_corrected: bool,
    /// The main target's HP now and in full, when known (live fights).
    #[serde(default)]
    pub target_hp: Option<u64>,
    #[serde(default)]
    pub target_max_hp: Option<u64>,
    /// Its bosses' casts, in order, timed from the pull.
    #[serde(default)]
    pub boss_casts: Vec<BossCastView>,
    /// Seconds since the boss was pulled (to the fight's last hit, once over).
    #[serde(default)]
    pub boss_now_s: Option<f64>,
    /// What the boss is casting now (live fights): of its casts under way, the one that comes
    /// first.
    #[serde(default)]
    pub boss_cast: Option<LiveBossCast>,
    /// Every cast of the main boss under way (casting, or its marked ground still to land),
    /// the one that comes first before the rest: for the app to pick from. Not saved, not sent.
    #[serde(skip)]
    pub boss_live: Vec<LiveBossCast>,
    /// When the boss turned to attack you, while it's on you (live fights): the boss
    /// warnings' "on you" card, once per turn.
    #[serde(default)]
    pub boss_on_you_us: Option<u64>,
    /// The main target's lowest HP in the fight as a share of its max (0 when killed): how
    /// far a wipe got. Unknown when its HP wasn't seen, and in fights saved before this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_low_hp: Option<f64>,
    /// The game's own name for the dungeon it was in, as sent (`0x922e`; see
    /// [`crate::dungeon::parse_event_place`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_event: Option<String>,
    /// Its bosses' staggers, on `boss_casts`' clock.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub boss_staggers: Vec<BossStagger>,
    /// The main boss's HP as its fight began, in percent to one decimal. None: its max
    /// wasn't known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boss_start_hp: Option<f32>,
    /// When `boss_casts`' clock reads 0 (capture time): it can be after `start_us`, when
    /// other mobs were hit before the boss.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boss_zero_us: Option<u64>,
    /// When a cast of the main boss's was last cut, by a stagger or by its target's death, so
    /// that what showed of it is gone (live fights). Not one that goes on regardless.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boss_cut_us: Option<u64>,
    /// What the main boss is known to cast after the stagger it's in or was just in,
    /// soonest first (live fights). Not saved, not sent.
    #[serde(skip)]
    pub boss_follows: Vec<BossFollow>,
    /// The main boss is staggered now (live fights).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boss_down: Option<BossDown>,
    /// The main boss's HP now, in percent to one decimal (live fights: not saved). None: its
    /// max wasn't known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boss_hp_pct: Option<f32>,
}

/// A stagger of a boss's, in seconds on [`EncounterView::boss_casts`]' clock.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BossStagger {
    pub at_s: f64,
    /// None: the fight ended first, or the game never said it was over.
    pub end_s: Option<f64>,
    pub boss_type: Option<u32>,
}

/// A boss staggered now: since when (capture time), how long it lasts, how long is left.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct BossDown {
    pub since_us: u64,
    pub total_ms: u32,
    pub left_ms: u32,
}

/// A cast a boss is known to make after a stagger, and in how long.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BossFollow {
    pub skill: u32,
    pub in_s: f64,
}

fn is_zero(v: &u32) -> bool {
    *v == 0
}

/// A boss's cast, from its start (or, with no cast time, when it went off).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct BossCast {
    at_us: u64,
    caster: u64,
    skill: u32,
    /// Its cast time (0: none, it went off at once).
    cast_ms: u32,
    /// When it went off, and the ID its hits and landing areas carry.
    fired_us: Option<u64>,
    cast_id: Option<u8>,
    /// Stopped before it went off.
    stopped: bool,
    /// Why it ended early, before or after it went off, and when.
    stop: Option<(CastStop, u64)>,
    /// The longest time until it lands of the areas the game showed for it (0: none), and
    /// how many areas.
    lands_ms: u32,
    areas: u8,
    /// The caster's HP as it began, in tenths of a percent of its spawn's max.
    hp: Option<u16>,
    /// Its own cooldown, as its `0x3802` said.
    cooldown_ms: u32,
    /// Made from inside a stagger.
    down: bool,
}

/// What a fight's view says of its bosses (see [`Meter::boss_timeline`]).
#[derive(Default)]
struct BossTimeline {
    casts: Vec<BossCastView>,
    staggers: Vec<BossStagger>,
    /// When the clock reads 0, and what it reads now (or read at the last hit).
    zero_us: Option<u64>,
    now_s: Option<f64>,
    start_hp: Option<f32>,
    hp: Option<f32>,
    live: Vec<LiveBossCast>,
    cut_us: Option<u64>,
    follows: Vec<BossFollow>,
    down: Option<BossDown>,
}

/// A boss's run of one instant cast, each under [`FAST_CAST_US`] after the last.
#[derive(Debug, Clone, Copy)]
struct FastCast {
    last_us: u64,
    /// How many so far, and when the last one logged came.
    run: u32,
    logged_us: u64,
}

/// A boss's cast, for the cast timeline.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct BossCastView {
    /// Seconds into the fight it began.
    pub at_s: f64,
    pub boss: String,
    pub boss_type: Option<u32>,
    pub skill: u32,
    /// Filled in by the app from its skill table.
    #[serde(default)]
    pub skill_name: Option<String>,
    pub cast_ms: u32,
    /// Stopped before it went off.
    pub stopped: bool,
    /// How long after it went off it landed, from the areas the game showed (0: none).
    #[serde(default)]
    pub lands_ms: u32,
    #[serde(default)]
    pub areas: u8,
    /// The boss's HP as it began, in percent to one decimal. None: its max isn't its spawn's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hp_pct: Option<f32>,
    /// Why it ended early, before or after it went off. None: it didn't, or it's not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop: Option<CastStop>,
    /// When it did, on `at_s`' clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_s: Option<f64>,
    /// Its own cooldown, as the game sent it with the cast.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub cooldown_ms: u32,
    /// Made from inside a stagger (not as it ended): not the boss's next cast.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub down: bool,
}

/// What the boss is doing now, for the meter's cast line: casting (`cast_left_ms` > 0), or
/// cast and about to land (`lands_left_ms` > 0).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LiveBossCast {
    pub skill: u32,
    /// Filled in by the app from its skill table.
    #[serde(default)]
    pub skill_name: Option<String>,
    /// When it began (µs since 1970): tells one cast of a skill from the next.
    #[serde(default)]
    pub started_us: u64,
    pub cast_ms: u32,
    pub cast_left_ms: u32,
    pub lands_ms: u32,
    pub lands_left_ms: u32,
}

/// What you're targeting (or fighting), for the target frame.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct TargetView {
    pub entity: u64,
    /// Its label: a player's name, or a mob's "#id" (the app names mobs by `mob_type`).
    pub name: String,
    pub mob_type: Option<u32>,
    /// By the app's mob data, or by the traffic.
    pub boss: bool,
    pub hp: Option<u64>,
    pub max_hp: Option<u64>,
    /// When it goes berserk (µs since 1970, on the PC's clock), while its pull goes on.
    pub berserk_us: Option<u64>,
    /// Who it's attacking, and whether that's you; a mob's type when that's a mob (the app
    /// names it, as it does the target).
    pub attacking: Option<String>,
    pub attacking_you: bool,
    pub attacking_type: Option<u32>,
    pub stagger: Option<Stagger>,
    /// At the rate it lost HP over the last 10 s.
    pub time_to_kill_s: Option<f64>,
    /// You picked it (otherwise it's the fight's main target).
    pub selected: bool,
    /// What it's casting, if the cast has a cast time and hasn't gone off yet.
    pub cast: Option<CastBar>,
    /// A player: their class (from their spawn, else their skills), rank and combat power.
    pub player: Option<TargetPlayer>,
    /// A mob's enrage while it's in a fight: the game's time, Frenzy on it, and (set by
    /// the app) its catalog's usual limit.
    pub enrage: Option<crate::enrage::EnrageView>,
}

/// An effect that's been on you: which, the skill behind it when the game said, and who
/// put it on you (you, another player by name, or a mob by its type).
#[derive(Debug, Clone, PartialEq)]
pub struct SeenEffect {
    pub effect: u32,
    pub skill: Option<u32>,
    pub from_you: bool,
    /// From you or another player (not a mob, an item or the world).
    pub from_player: bool,
    pub source_name: Option<String>,
    pub source_type: Option<u32>,
}

/// A stagger gauge to watch (the stagger widget): whose it is, and the gauge.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct StaggerView {
    pub entity: u64,
    /// Its label: a mob's "#id" (the app names mobs by `mob_type`).
    pub name: String,
    pub mob_type: Option<u32>,
    pub stagger: Stagger,
    /// Staggered: for how long so far (µs).
    pub staggered_us: Option<u64>,
    /// How long this stagger lasts (µs).
    pub total_us: u64,
    /// Locked: for how long so far (µs). The game doesn't say when it ends.
    pub locked_us: Option<u64>,
}

/// A player you're targeting, as far as the game has said.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TargetPlayer {
    pub class_code: Option<u32>,
    pub class_name: Option<String>,
    /// 1 the highest, 19 the lowest.
    pub rank: Option<u32>,
    pub combat_power: Option<u32>,
}

/// Tickets and Abyss artifacts the game sent (see [`crate::contents`]).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Contents {
    /// `tickets` is every ticket (a login's list), not just those that changed.
    pub full_list: bool,
    pub tickets: Vec<crate::contents::Ticket>,
    pub sieges: Vec<crate::contents::Siege>,
    pub artifacts: Vec<crate::contents::Artifact>,
    /// Shop purchase limits sent (the weekly Odyle Energy buy among them).
    pub shop: Vec<crate::contents::ShopCounter>,
    /// The Black Cloud Merchant's pages opened.
    pub black_market: Vec<crate::contents::BlackMarketPage>,
    /// Whose `tickets` they are (see [`crate::tickets`]): one character's at a time.
    pub owner: Option<String>,
    /// The tickets' updates, each with where you were.
    pub ticket_changes: Vec<crate::tickets::LoggedChange>,
    /// When the newest of the tickets was sent (capture µs; 0 when there are none).
    pub tickets_us: u64,
    /// Duty boards (see [`crate::duty`]), each with whose it is.
    pub duty: Vec<crate::duty::OwnedBoard>,
}

/// A cast under way.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CastBar {
    pub skill: u32,
    /// Filled in by the app from its skill table.
    pub skill_name: Option<String>,
    /// The skill's icon (the app's, as for a cooldown's).
    #[serde(default)]
    pub icon_key: Option<u32>,
    pub cast_ms: u32,
    pub remaining_ms: u32,
    /// A charged skill being held, not a cast with a cast time: `cast_ms` is then how long
    /// to its top level, `remaining_ms` what's left of that (0 at the top, while it's held).
    #[serde(default)]
    pub charge: Option<Charge>,
}

/// A charged skill being held.
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct Charge {
    /// How many levels it has (marks along the bar).
    pub levels: u8,
    /// Since it began. The app shortens `cast_ms` for the skill's speed specialty (which
    /// the game's charge speed leaves out) and works what's left out again from this.
    pub elapsed_ms: u32,
}

/// A charge with no end seen (the skill going off, or it let go) is dropped this long after
/// its top level: held longer than that, or its end missed.
const CHARGE_HELD_US: u64 = 5_000_000;

/// Your HP, MP and the cast you're making, for the player bars. Max HP isn't sent: the
/// highest seen stands in (your max whenever you've been at full HP).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SelfBars {
    pub hp: Option<u64>,
    pub hp_max: Option<u64>,
    pub mp: Option<u32>,
    pub mp_max: Option<u32>,
    /// Stamina and flight power, as the game sends them (hundredths of what's shown).
    pub stamina: Option<u32>,
    pub stamina_max: Option<u32>,
    pub flight: Option<u32>,
    pub flight_max: Option<u32>,
    pub cast: Option<CastBar>,
    /// The damage your shields can still take (filled by the app, which knows which skills
    /// give shields: see [`Meter::shields_on`]).
    #[serde(default)]
    pub shield: Option<u64>,
    /// A Brawler's Rage, once the game has sent it (None for any other class).
    #[serde(default)]
    pub rage: Option<crate::rage::RageView>,
}

/// Why a fight ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FightEnd {
    /// Every boss in it died; or, with no boss, everyone left combat with the targets dead.
    Kill,
    /// A boss healed back to full, or everyone left combat with a boss alive.
    Wipe,
    /// Nobody did anything for a while.
    Idle,
    /// You changed map.
    Zone,
    /// Ended by hand.
    Manual,
}

/// A player's death, with what led to it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct DeathView {
    pub entity: u64,
    pub name: String,
    /// Seconds into the fight.
    pub at_s: f64,
    /// A player killer's name or a mob's label (the app names mobs by `killer_type`).
    pub killer: Option<String>,
    pub killer_type: Option<u32>,
    pub skill: u32,
    /// Filled in by the app from its skill table.
    pub skill_name: Option<String>,
    /// From the last time they were at full HP in this fight (or its start) to the death.
    pub time_to_death_s: f64,
    /// Damage taken in that time: direct hits, and damage over time.
    pub direct: u64,
    pub over_time: u64,
    /// Healing received in that time.
    pub healed: u64,
    /// The last hits taken, oldest first.
    pub hits: Vec<RecapHit>,
    /// The last heal received in the fight.
    pub last_heal: Option<RecapHit>,
    /// How long until they were brought back, if it was during the fight.
    #[serde(default)]
    pub revived_after_s: Option<f64>,
    /// When, on the analysis's timelines: milliseconds from the fight's first counted hit
    /// (`at_s` is from its first hit of all).
    #[serde(default)]
    pub t_ms: Option<u32>,
    /// The time its timeline covers, up to the death: from the last full HP, 15 s at least
    /// and a minute at most (0 in fights saved before this, as all that follows is empty).
    #[serde(default)]
    pub window_s: f64,
    #[serde(default)]
    pub max_hp: Option<u64>,
    /// Their HP over that time, oldest first (the first point is what it was as it began).
    #[serde(default)]
    pub hp: Vec<DeathPoint>,
    /// The damage their shields could still take, the same way (empty: no shield).
    #[serde(default)]
    pub shield: Vec<DeathPoint>,
    /// Their HP before the killing blow (None with no killing blow: see `blow`).
    #[serde(default)]
    pub hp_before: Option<u64>,
    /// The bosses' casts over that time.
    #[serde(default)]
    pub casts: Vec<DeathCast>,
    /// The killing move on everyone else: how many other players it damaged, and how many
    /// it reached for nothing (avoided, or 0 or 1 damage).
    #[serde(default)]
    pub also_hit: u8,
    #[serde(default)]
    pub also_avoided: u8,
    /// Where they stood from the boss.
    #[serde(default)]
    pub place: Option<DeathPlace>,
    /// The mechanic going on (its card's title).
    #[serde(default)]
    pub mechanic: Option<String>,
    /// The boss's HP then, as a share of its max.
    #[serde(default)]
    pub boss_hp: Option<f32>,
    /// The effects on them as they died, mobs' first (none in fights saved by v0.58.0).
    #[serde(default)]
    pub effects: Vec<crate::deathfeed::DeathEffect>,
    /// What the killing blow hit for: the killing hit and the hits that landed with it (a
    /// move's several hits land at once), in all; how many those were (`hits` marks them).
    /// None when nothing hit them at the end (a death the game names no skill for, with no
    /// hit just before that took their HP), and in fights saved by v0.58.0.
    #[serde(default)]
    pub blow: Option<u64>,
    #[serde(default)]
    pub blow_hits: u8,
    /// `blow` was worked out: false in fights saved by v0.58.0, where None means not known
    /// (the analysis works it out from the hits) rather than no killing blow.
    #[serde(default)]
    pub blow_checked: bool,
}

/// A value at a moment before a death (HP, what a shield has left).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct DeathPoint {
    pub before_s: f32,
    pub v: u64,
}

/// A boss's cast on a death's timeline.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DeathCast {
    /// Seconds before the death it began.
    pub before_s: f64,
    pub skill: u32,
    /// Filled in by the app from its skill table, as `warned`.
    #[serde(default)]
    pub skill_name: Option<String>,
    pub cast_ms: u32,
    /// How long after it went off it landed, from the areas the game showed (0: none).
    pub lands_ms: u32,
    pub areas: u8,
    pub stopped: bool,
    /// The overlay warns of this cast (your marks, else its own rule).
    #[serde(default)]
    pub warned: bool,
    /// The killing hit is this cast's.
    #[serde(default)]
    pub killed: bool,
}

/// Where a player stood from the fight's boss as they died.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct DeathPlace {
    pub distance_m: f32,
    /// Off the way the boss was facing, in degrees: 0 straight ahead of it, 180 behind
    /// (None: its facing isn't known, it hadn't cast lately).
    pub angle: Option<f32>,
}

/// What only the moment of a death could say.
#[derive(Debug, Clone, Default)]
struct DeathNote {
    place: Option<DeathPlace>,
    mechanic: Option<String>,
    /// The effects on them (gone a moment later: see [`crate::deathfeed`]).
    effects: Vec<crate::deathfeed::DeathEffect>,
}

/// One hit (or heal) in a death recap.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RecapHit {
    /// Seconds before the death.
    pub before_s: f64,
    pub skill: u32,
    pub skill_name: Option<String>,
    pub from: String,
    pub from_type: Option<u32>,
    pub amount: u64,
    pub dot: bool,
    /// HP right after it, when known.
    pub hp: Option<u64>,
    /// Their own hit, reflected back on them (the app names it after what reflected it).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub reflected: bool,
    /// It's (one of the hits of) the killing blow. (Left out when it isn't, as `reflected`
    /// is, so a recap saved before either reads and saves as it did.)
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub kill: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Snapshot {
    pub self_name: Option<String>,
    pub self_id: Option<u64>,
    pub scope: Scope,
    /// People in your party or group, you included (0 when on your own).
    pub party_size: usize,
    /// Your party or group, you included, in roster order (empty when on your own).
    pub party: Vec<PartyView>,
    /// What you're targeting, or fighting.
    pub target: Option<TargetView>,
    /// You're in combat (the game says so, or a fight is going on).
    pub in_combat: bool,
    /// The current encounter, or the last one once it has ended.
    pub encounter: Option<EncounterView>,
    pub encounters_completed: u32,
}

/// The meter as the overlay and the launcher ask for it, up to ten times a second: a
/// [`Snapshot`] whose fight comes without its two lists that grow all through it, the
/// deaths' recaps and the bosses' casts. In a long boss fight they were 97% of the answer
/// (316 KB of 325), named, sent and read again each time for a count and a mark.
/// In their place, what's asked of them.
#[derive(Debug, Clone, PartialEq)]
pub struct Glance {
    pub snapshot: Snapshot,
    /// Who died in the fight shown: a player's entity for each death, in order.
    pub fallen: Vec<u64>,
    pub boss_casts: CastCounts,
    /// The main target's casts in this fight, in order (told by its mob type): for what it
    /// does next to be worked out from. Empty once the fight's over.
    pub boss_moves: Vec<BossMove>,
}

/// A cast of the boss being fought, as far as working out its next one goes (see
/// [`BossCastView`], which says more of each).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BossMove {
    pub at_s: f64,
    pub skill: u32,
    pub cast_ms: u32,
    pub cooldown_ms: u32,
    pub hp_pct: Option<f32>,
    pub stopped: bool,
    pub stop: Option<CastStop>,
    pub stopped_s: Option<f64>,
    pub down: bool,
}

impl From<&BossCastView> for BossMove {
    fn from(c: &BossCastView) -> Self {
        Self {
            at_s: c.at_s,
            skill: c.skill,
            cast_ms: c.cast_ms,
            cooldown_ms: c.cooldown_ms,
            hp_pct: c.hp_pct,
            stopped: c.stopped,
            stop: c.stop,
            stopped_s: c.stopped_s,
            down: c.down,
        }
    }
}

/// How often a fight's bosses cast each skill, and the first type known of a boss that did.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CastCounts {
    pub boss_type: Option<u32>,
    pub by_skill: HashMap<u32, usize>,
}

impl CastCounts {
    pub fn of(casts: &[BossCastView]) -> Self {
        let mut by_skill: HashMap<u32, usize> = HashMap::new();
        for c in casts {
            *by_skill.entry(c.skill).or_default() += 1;
        }
        Self { boss_type: casts.iter().find_map(|c| c.boss_type), by_skill }
    }

    pub fn times(&self, skill: u32) -> usize {
        self.by_skill.get(&skill).copied().unwrap_or(0)
    }
}

/// A party member as the meter shows them.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PartyView {
    #[serde(flatten)]
    pub member: PartyMember,
    pub is_self: bool,
    /// Everyone here but you, said as a fight's rows say it (see [`PlayerRow::in_party`]).
    pub in_party: bool,
    /// From the skills we've seen them use (unknown until they fight).
    pub class_code: Option<u32>,
}

/// A party member for the party frames.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PartyFrame {
    #[serde(flatten)]
    pub view: PartyView,
    pub hp: Option<u64>,
    pub hp_max: Option<u64>,
    pub mp: Option<u32>,
    pub mp_max: Option<u32>,
    /// How long ago the party's update for them came (ms).
    pub age_ms: Option<u64>,
    /// Their entity, when known (for the app to fill in their shield).
    #[serde(skip)]
    pub entity: Option<u64>,
    /// The damage their shields can still take (filled by the app).
    #[serde(default)]
    pub shield: Option<u64>,
}

/// A fight that has ended, as it looked at the end.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FinishedFight {
    pub view: EncounterView,
    pub self_name: Option<String>,
    /// Everything the analysis views need, kept with the fight's history.
    pub analysis: Option<Analysis>,
    /// This corrects a fight given before (a summon's owner turned up after it ended, and
    /// its hits in it are the owner's now): that one's `view.end_us`, which it keeps as its
    /// key. Its kill or wipe was counted then; this replaces what was saved of it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replaces: Option<u64>,
}

/// A boss of the fight that went out of view alive.
#[derive(Debug, Clone, Copy)]
struct Away {
    left_us: u64,
    /// It's there again, but its HP hasn't come yet to say whether it had reset.
    back: bool,
}

/// The last fight as it was given to be saved: its key, and the scope and enrage time it
/// was saved with (a correction keeps those, whatever has changed since).
#[derive(Debug, Clone, Copy)]
struct SavedFight {
    end_us: u64,
    scope: Scope,
    berserk_us: Option<u64>,
    berserk_corrected: bool,
}

/// One counted hit, for the rotation and buff views. Times are milliseconds from the
/// fight's first counted hit.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct TimelineHit {
    pub t: u32,
    pub player: u64,
    pub target: u64,
    pub skill: u32,
    /// The cast it belongs to (see [`TimelineHit::FIRST`]).
    pub cast: u8,
    pub damage: u64,
    /// [`TimelineHit::CRIT`] and the other bits below.
    pub flags: u8,
    /// Hits it stands for: a multi-hit's parts, otherwise 1.
    pub n: u8,
    /// The target parried it (see [`crate::holdup`]). Kept beside `flags`, whose eight bits
    /// are all taken: an older version skips a field it doesn't know, where a ninth bit
    /// would stop it loading the whole fight. False in fights saved before it was read.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub parried: bool,
}

impl TimelineHit {
    pub const CRIT: u8 = 0x01;
    pub const BACK: u8 = 0x02;
    pub const FRONT: u8 = 0x04;
    pub const PERFECT: u8 = 0x08;
    pub const DOUBLE: u8 = 0x10;
    pub const DOT: u8 = 0x20;
    /// The first hit of a cast (casts are counted on these).
    pub const FIRST: u8 = 0x40;
    /// Damage reflected back on `target`, under the skill that reflected it (0 when the
    /// game didn't say): see [`crate::reflects`]. Fights saved before it have no such hits.
    pub const REFLECTED: u8 = 0x80;
}

/// A buff or debuff during the fight, on a player or a counted target. Times are
/// milliseconds from the fight's first counted hit, clipped to the fight.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TimelineEffect {
    pub start: u32,
    pub end: u32,
    /// Already up when the fight started.
    pub before: bool,
    /// Still up when the fight ended (or now, while it's going).
    pub open: bool,
    pub target: u64,
    pub source: u64,
    pub skill: Option<u32>,
    pub effect: u32,
    /// How long the game said it lasts (0: no set length, or a fight saved before this).
    #[serde(default)]
    pub duration_ms: u32,
}

/// One fight in full: every player's skills (not capped), every counted hit and the
/// effects on the people involved.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Analysis {
    pub view: EncounterView,
    pub hits: Vec<TimelineHit>,
    pub effects: Vec<TimelineEffect>,
    /// Display names for every entity mentioned (players, targets, effect sources).
    pub names: BTreeMap<u64, String>,
    /// Mob types of the targets, for looking up proper names.
    pub mob_types: BTreeMap<u64, u32>,
    /// HP over the fight for each counted target the game sent HP for.
    #[serde(default)]
    pub target_hp: Vec<TargetHp>,
    /// Each heal in the healing rows: `player` healed `target`.
    #[serde(default)]
    pub heals: Vec<TimelineHit>,
    /// Each hit in the damage-taken rows: `player` is the mob, `target` who took it.
    #[serde(default)]
    pub taken: Vec<TimelineHit>,
    /// The counted targets' staggers and the crowd control they resisted from the players
    /// shown (see [`crate::holdup`]). None in fights saved before these were kept, whose
    /// hits don't say what was parried either.
    #[serde(default)]
    pub hold: Option<HoldLog>,
    /// The players' presses and your cooling, for the skill intervals (none kept in fights
    /// saved before them).
    #[serde(default)]
    pub presses: crate::intervals::Presses,
}

/// A target's HP during a fight (from `0x8d00`). Mob and dummy HP isn't in damage units:
/// it falls by 4.5 per point of damage, so only the fraction of `max` is meaningful.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TargetHp {
    pub target: u64,
    /// From the mob's spawn, or the highest HP seen.
    pub max: u64,
    /// Oldest first; the first one is at 0 when the target's HP was known before the fight.
    pub samples: Vec<HpPoint>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct HpPoint {
    /// Milliseconds from the fight's first counted hit.
    pub t: u32,
    pub hp: u64,
}

/// Your stats from `0x8d00` besides HP and MP (see [`hp::STAT_STAMINA`]), with the
/// highest stamina and flight power seen, standing in for their maxes until the game sends
/// them.
#[derive(Debug, Default, Clone, Copy)]
struct SelfStats {
    stamina: Option<u32>,
    stamina_max: Option<u32>,
    stamina_seen: u32,
    flight: Option<u32>,
    flight_max: Option<u32>,
    flight_seen: u32,
    hp_max: Option<u64>,
    rage: crate::rage::Rage,
}

impl SelfStats {
    /// What's kept over a zone change, as entity IDs change: the stamina and flight power
    /// maxes (the new zone sends them again, but only in its first second, which a capture
    /// started late misses). Their values go back to unknown, which reads as full: see
    /// [`gauge`]. Max HP isn't kept: the highest HP seen stands in for it.
    fn carried_over(self) -> SelfStats {
        SelfStats { stamina_max: self.stamina_max, flight_max: self.flight_max, rage: self.rage.carried_over(), ..SelfStats::default() }
    }
}

/// A gauge's value and max for your bars. The game sends stamina and flight power only as
/// they change: a full one isn't sent on entering a zone (checked on our captures,
/// 2026-11-07, the Abyss: the first values after entering are drops from the max,
/// 648,250 of 650,000 and 145,600 of 155,600), so one not sent is full. A value over a max
/// from before a buff ended moves the max up to it; with no max sent, the highest seen
/// stands in.
fn gauge(value: Option<u32>, max: Option<u32>, seen: u32) -> (Option<u32>, Option<u32>) {
    let max = max.map(|m| m.max(value.unwrap_or(0))).or((seen > 0).then_some(seen));
    (value.or(max), max)
}

/// Every entity's HP over time (`0x8d00`), and its max HP when known.
#[derive(Debug, Default)]
struct HpLog {
    entities: HashMap<u64, EntityHp>,
    since_prune: u32,
}

#[derive(Debug, Default)]
struct EntityHp {
    /// From the mob's spawn, or the highest HP seen.
    max: u64,
    /// (capture time µs, HP), oldest first.
    samples: VecDeque<(u64, u64)>,
    /// The max its latest spawn gave, or the highest HP seen since when that's more: Atiel
    /// and one Talisra spawn with one max and have 115% of it a moment later, which is what
    /// they're fought with. (0: it never spawned, so `max` is the highest HP seen standing in.)
    spawn_max: u64,
}

impl EntityHp {
    fn tenths(&self, hp: u64) -> Option<u16> {
        let max = self.spawn_max;
        (max > 0).then(|| (hp.saturating_mul(1000).saturating_add(max / 2) / max).min(1000) as u16)
    }
}

impl HpLog {
    /// The entity's latest HP, if we've had one.
    fn last(&self, entity: u64) -> Option<u64> {
        self.entities.get(&entity)?.samples.back().map(|(_, hp)| *hp)
    }

    /// From the spawn, or the highest HP seen.
    fn max(&self, entity: u64) -> Option<u64> {
        self.entities.get(&entity).map(|e| e.max).filter(|m| *m > 0)
    }

    fn record(&mut self, ts_us: u64, entity: u64, hp: u64, max: Option<u64>) {
        let e = self.entities.entry(entity).or_default();
        e.max = e.max.max(hp).max(max.unwrap_or(0));
        e.spawn_max = max.unwrap_or(e.spawn_max);
        if e.spawn_max > 0 {
            e.spawn_max = e.spawn_max.max(hp);
        }
        e.samples.push_back((ts_us, hp));
        while e.samples.front().is_some_and(|(t, _)| ts_us.saturating_sub(*t) > HP_KEEP_US) {
            e.samples.pop_front();
        }
        self.since_prune += 1;
        if self.since_prune >= HP_PRUNE_EVERY {
            self.since_prune = 0;
            self.entities
                .retain(|_, e| e.samples.back().is_some_and(|(t, _)| ts_us.saturating_sub(*t) <= HP_KEEP_US));
        }
    }

    /// The entity was at full HP just before `at` (its last HP before then, within 1%),
    /// against the max its spawn gave: with the highest HP seen standing in, a meter that
    /// came in mid-fight would take the HP it first saw for full. Before, not at: a hit's
    /// HP can come in the same packet as the hit. False with no HP before then, or none in
    /// the last hour (an idle boss's spawn is let go).
    fn full_at(&self, entity: u64, at: u64) -> bool {
        let Some(e) = self.entities.get(&entity).filter(|e| e.spawn_max > 0) else { return false };
        let i = e.samples.partition_point(|(t, _)| *t < at);
        i.checked_sub(1).and_then(|i| e.samples.get(i)).is_some_and(|(_, hp)| hp.saturating_mul(100) >= e.max.saturating_mul(99))
    }

    /// The entity's HP now in tenths of a percent, against the max its spawn gave only: with
    /// the highest HP seen standing in, it would be points too high.
    fn tenths(&self, entity: u64) -> Option<u16> {
        let e = self.entities.get(&entity)?;
        e.tenths(e.samples.back()?.1)
    }

    /// How much HP the entity had as its fight began at `at`, as [`Self::tenths`]: the higher
    /// of its last HP before then and its first after. (The last before can be what the try
    /// before left it with, its healing never sent.)
    fn tenths_from(&self, entity: u64, at: u64) -> Option<u16> {
        let e = self.entities.get(&entity)?;
        let i = e.samples.partition_point(|(t, _)| *t < at);
        let before = i.checked_sub(1).and_then(|i| e.samples.get(i));
        e.tenths(before.into_iter().chain(e.samples.get(i)).map(|(_, hp)| *hp).max()?)
    }

    /// The entity's lowest HP during `start..=end`, as a share of its max. (The samples
    /// are in time order: the window is found, not every sample looked at.)
    fn lowest(&self, entity: u64, start: u64, end: u64) -> Option<f64> {
        let e = self.entities.get(&entity)?;
        let from = e.samples.partition_point(|(t, _)| *t < start);
        let low = e.samples.range(from..).take_while(|(t, _)| *t <= end).map(|(_, hp)| *hp).min()?;
        (e.max > 0).then(|| low as f64 / e.max as f64)
    }

    /// The entity's HP during `start..=end`, in ms from `start`. The last sample before
    /// the fight is moved to 0, so the line starts where the target stood.
    fn during(&self, entity: u64, start: u64, end: u64) -> Option<TargetHp> {
        let e = self.entities.get(&entity)?;
        let from = e.samples.partition_point(|(t, _)| *t < start);
        let before = from.checked_sub(1).and_then(|i| e.samples.get(i));
        let ms = |us: u64| (us.saturating_sub(start) / 1000).min(u64::from(u32::MAX)) as u32;
        let samples: Vec<HpPoint> = before
            .map(|(_, hp)| HpPoint { t: 0, hp: *hp })
            .into_iter()
            .chain(e.samples.range(from..).take_while(|(t, _)| *t <= end).map(|(t, hp)| HpPoint { t: ms(*t), hp: *hp }))
            .collect();
        (!samples.is_empty()).then_some(TargetHp {
            target: entity,
            max: e.max,
            samples,
        })
    }
}

pub struct Meter {
    registry: Registry,
    /// Fights that ended since the last [`Meter::take_finished`].
    finished: Vec<FinishedFight>,
    scope: Scope,
    idle_timeout_us: u64,
    current: Option<Encounter>,
    last: Option<Encounter>,
    /// `last` as it was given to be saved, if it was.
    last_saved: Option<SavedFight>,
    /// Recent player hits outside any encounter, for late joins.
    lookback: VecDeque<Hit>,
    /// Buffs and debuffs on everything in view.
    effects: EffectTracker,
    hp: HpLog,
    /// Self-heals (or shields: they look the same) waiting for an HP update.
    pending_heals: VecDeque<Hit>,
    /// The scrolling combat text's events.
    text: combattext::Feed,
    /// Where your last hit landed from ([`Meter::direction_of`]).
    directions: Directions,
    /// Hits between you and another player, waiting for the HP of whoever was hit to say
    /// what they were ([`Meter::settle_text`]): when, whose HP, and the event if it falls.
    pending_text: VecDeque<(u64, u64, combattext::Event)>,
    completed: u32,
    /// The map you're on (a dungeon run, when it's a dungeon's).
    maps: Maps,
    /// Stays on a map that started or changed since [`Meter::take_instances`].
    instance_changes: Vec<Instance>,
    /// Each player's class, from their skills.
    classes: HashMap<u64, u32>,
    /// Mob types that are bosses (from the app's mob data).
    bosses: HashSet<u32>,
    /// Mob types the traffic showed to be bosses though the data doesn't say so (see
    /// [`Meter::learn_boss`]), those of them not taken by the app yet, and the types that
    /// are never bosses (training dummies).
    learnt_bosses: HashSet<u32>,
    new_bosses: Vec<u32>,
    never_bosses: HashSet<u32>,
    /// The fight's bosses that went out of view.
    away: HashMap<u64, Away>,
    /// Who's in combat, as the game last said, and when.
    combat: HashMap<u64, (bool, u64)>,
    /// When things died (pruned after [`DEATHS_KEPT_US`]).
    died: HashMap<u64, u64>,
    /// Bosses that just wiped you, and when (kept [`AFTER_WIPE_TICK_US`]).
    wiped: HashMap<u64, u64>,
    /// Which way each boss faced at its last cast, and when.
    facing: HashMap<u64, (f32, u64)>,
    /// What players' shields could still take over time: (when, how much), oldest first.
    shield_log: HashMap<u64, VecDeque<(u64, u64)>>,
    /// The skills that give shields, by base ID (the game data knows).
    shield_bases: HashSet<u32>,
    /// When the last boss fight ended in a kill or a wipe: what began before it (a cast, an
    /// effect) is no mechanic to warn of any more.
    mechanics_from_us: u64,
    /// When bosses go berserk, and how far the server's clock is ahead of the PC's.
    enrage: crate::enrage::Enrage,
    /// The game's pings coming back: (arrival, when the client sent it on its clock).
    pings: VecDeque<(u64, i64)>,
    /// Your skills' cooldowns.
    cooldowns: Cooldowns,
    /// Everyone's long cooldowns, for your party's.
    cast_cooldowns: CastCooldowns,
    /// Fights with players outside your party.
    pvp: PvpTracker,
    /// Your target, what each mob is attacking, and their stagger gauges.
    selected: Option<u64>,
    /// What each mob is attacking, and since when (capture µs).
    aggro: HashMap<u64, (u64, u64)>,
    stagger: HashMap<u64, Stagger>,
    /// When each gauge broke, and when it was locked (capture µs), while it is.
    staggered_at: HashMap<u64, u64>,
    stagger_locked_at: HashMap<u64, u64>,
    /// The newest stagger effect on each boss: when it came, and how long the stagger lasts
    /// by it (see [`state::STAGGER_EFFECTS`]).
    stagger_lasts: HashMap<u64, (u64, u64)>,
    /// Field bosses read from a world map since the last [`Meter::take_field_bosses`].
    field_bosses: Vec<FieldBoss>,
    /// When the game last asked for the world map's contents (it does every ~1.2 s while
    /// the map is open).
    world_map_us: Option<u64>,
    /// Tickets and Abyss artifacts read since the last [`Meter::take_contents`].
    contents: Contents,
    /// Tickets waiting for the spawn that says whose they are.
    tickets: crate::tickets::TicketTracker,
    /// Duty boards waiting for the spawn that says whose they are.
    duty: crate::duty::DutyTracker,
    /// Your trades at the broker (see [`crate::trades`]), until taken.
    trades: crate::trades::TradeTracker,
    /// The world events on now (the Dimensional Invasion…), as the game last said.
    world_events: crate::worldevents::WorldEvents,
    /// Casts under way: caster -> (skill, when it started, cast time in ms).
    casting: HashMap<u64, (u32, u64, u32)>,
    /// Charged skills being held: caster -> (skill, when it started, charge speed).
    charging: HashMap<u64, (u32, u64, f32)>,
    /// Your MP: now, max (when sent), and the highest seen.
    self_mp: (Option<u32>, Option<u32>, u32),
    /// Your other stats from `0x8d00`: stamina, flight power (each with its max), max HP.
    self_stats: SelfStats,
    /// Other players' gear, from their spawns.
    gear: crate::gear::GearBook,
    /// Party members' HP and MP (`0x921b`), and when each was sent.
    party_vitals: HashMap<u64, (hp::Vitals, u64)>,
    /// The shields on everyone in view.
    shields: crate::shields::Shields,
    /// Hidden cubes in view.
    cubes: crate::cubes::Cubes,
    /// The arena match you're in.
    arena: crate::arena::Arena,
    loading: crate::loading::Loading,
    /// Your pets' souls.
    pets: crate::pets::Pets,
    /// What you carry, and how it changes (the farming widget's gains).
    inventory: crate::inventory::Inventory,
    /// Your skins and wings.
    collection: crate::collection::Collection,
    /// Where the mobs and players in view are, and you.
    positions: crate::positions::Positions,
    /// Bosses' casts, oldest first (kept [`BOSS_LOG_US`]): a fight takes its bosses' from
    /// their pull, so the casts before your first hit are in it too.
    boss_log: VecDeque<BossCast>,
    /// Bosses' instant casts as they repeat, by caster and skill (see [`FAST_CAST_US`]).
    fast_casts: HashMap<(u64, u32), FastCast>,
    /// When each boss was pulled (it went into combat, or took aggro).
    pulls: HashMap<u64, u64>,
    /// The newest message's time.
    latest_us: u64,
    /// Dungeon bosses' mechanics (from the app's data), and the stagger gauges and ground
    /// hits they go by.
    mechanics: crate::mechanics::Mechanics,
    /// Which skill IDs are one skill, for one row per skill (from the app's skill data).
    skill_groups: SkillGroups,
    /// Summons whose owner isn't known yet, and which types are summons'.
    summons: crate::summons::Summons,
    /// Reflects' ticks waiting for their hits.
    reflects: crate::reflects::Reflects,
    /// Every mob's staggers over the last [`LOOKBACK_US`]: a fight that begins during one,
    /// or takes in hits from before it began, starts with them.
    stagger_log: StaggerLog,
    /// Which skills crit on every hit of a player's, from every fight since the start.
    crit_log: CritLog,
    /// Everyone's presses and your cooling, for the skill intervals.
    cast_log: crate::intervals::CastLog,
    /// The latest deaths of you and your party, for the death popup.
    death_feed: crate::deathfeed::Feed,
}

impl Default for Meter {
    fn default() -> Self {
        Self::new(DEFAULT_IDLE_TIMEOUT_US)
    }
}

impl Meter {
    pub fn new(idle_timeout_us: u64) -> Self {
        Self {
            registry: Registry::default(),
            finished: Vec::new(),
            scope: Scope::Mine,
            idle_timeout_us,
            current: None,
            last: None,
            last_saved: None,
            lookback: VecDeque::new(),
            effects: EffectTracker::default(),
            hp: HpLog::default(),
            pending_heals: VecDeque::new(),
            text: combattext::Feed::default(),
            directions: Directions::default(),
            pending_text: VecDeque::new(),
            completed: 0,
            maps: Maps::default(),
            instance_changes: Vec::new(),
            classes: HashMap::new(),
            bosses: HashSet::new(),
            learnt_bosses: HashSet::new(),
            new_bosses: Vec::new(),
            never_bosses: HashSet::new(),
            away: HashMap::new(),
            combat: HashMap::new(),
            died: HashMap::new(),
            wiped: HashMap::new(),
            facing: HashMap::new(),
            shield_log: HashMap::new(),
            shield_bases: HashSet::new(),
            mechanics_from_us: 0,
            enrage: crate::enrage::Enrage::default(),
            pings: VecDeque::new(),
            cooldowns: Cooldowns::default(),
            cast_cooldowns: CastCooldowns::default(),
            pvp: PvpTracker::default(),
            selected: None,
            aggro: HashMap::new(),
            stagger: HashMap::new(),
            staggered_at: HashMap::new(),
            stagger_locked_at: HashMap::new(),
            stagger_lasts: HashMap::new(),
            field_bosses: Vec::new(),
            world_map_us: None,
            contents: Contents::default(),
            tickets: crate::tickets::TicketTracker::default(),
            duty: crate::duty::DutyTracker::default(),
            trades: crate::trades::TradeTracker::default(),
            world_events: crate::worldevents::WorldEvents::default(),
            casting: HashMap::new(),
            charging: HashMap::new(),
            self_mp: (None, None, 0),
            self_stats: SelfStats::default(),
            party_vitals: HashMap::new(),
            shields: crate::shields::Shields::default(),
            gear: crate::gear::GearBook::default(),
            cubes: crate::cubes::Cubes::default(),
            arena: crate::arena::Arena::default(),
            loading: crate::loading::Loading::default(),
            pets: crate::pets::Pets::default(),
            inventory: crate::inventory::Inventory::default(),
            collection: crate::collection::Collection::default(),
            positions: crate::positions::Positions::default(),
            boss_log: VecDeque::new(),
            fast_casts: HashMap::new(),
            pulls: HashMap::new(),
            latest_us: 0,
            mechanics: crate::mechanics::Mechanics::default(),
            skill_groups: SkillGroups::default(),
            summons: crate::summons::Summons::default(),
            reflects: crate::reflects::Reflects::default(),
            stagger_log: StaggerLog::default(),
            crit_log: CritLog::default(),
            cast_log: crate::intervals::CastLog::default(),
            death_feed: crate::deathfeed::Feed::default(),
        }
    }

    pub fn registry(&self) -> &Registry {
        &self.registry
    }

    pub fn encounters_completed(&self) -> u32 {
        self.completed
    }

    /// Reflects' ticks no hit followed: never counted (see [`crate::reflects`]), and none in
    /// any recording yet, so packet-lab says when there are some.
    pub fn reflect_ticks_alone(&self) -> usize {
        self.reflects.alone()
    }

    pub fn scope(&self) -> Scope {
        self.scope
    }

    pub fn set_scope(&mut self, scope: Scope) {
        self.scope = scope;
    }

    /// Which mob types are bosses: a boss's death ends the fight, and while one is alive
    /// and in combat the fight waits longer before going idle.
    pub fn set_boss_types(&mut self, types: impl IntoIterator<Item = u32>) {
        self.bosses = types.into_iter().collect();
    }

    /// Mob types that are never bosses, whatever the traffic or the data says: training
    /// dummies, which have a boss's gauge. Given before [`Meter::set_learnt_bosses`].
    pub fn set_never_bosses(&mut self, types: impl IntoIterator<Item = u32>) {
        self.never_bosses = types.into_iter().collect();
        self.learnt_bosses.retain(|t| !self.never_bosses.contains(t));
        self.new_bosses.retain(|t| !self.never_bosses.contains(t));
    }

    /// Bosses learnt from the traffic in an earlier session, added to what this one learns.
    /// New data ([`Meter::set_boss_types`]) doesn't drop them.
    pub fn set_learnt_bosses(&mut self, types: impl IntoIterator<Item = u32>) {
        let never = &self.never_bosses;
        self.learnt_bosses.extend(types.into_iter().filter(|t| !never.contains(t)));
    }

    /// Mob types learnt to be bosses since the last call: for the app to keep.
    pub fn take_learnt_bosses(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.new_bosses)
    }

    /// Which skills give shields, by base ID (a skill's ID less its last four digits): for
    /// the shield on a death's timeline.
    pub fn set_shield_bases(&mut self, bases: impl IntoIterator<Item = u32>) {
        self.shield_bases = bases.into_iter().collect();
    }

    /// Which skill IDs are one skill (see [`crate::skillgroups`]): each player's rows show
    /// one row per skill.
    pub fn set_skill_groups(&mut self, groups: SkillGroups) {
        self.skill_groups = groups;
    }

    /// Dungeon bosses' mechanics to warn of (see [`crate::mechanics`]).
    pub fn set_mechanics(&mut self, book: crate::mechanics::Book) {
        self.mechanics.set_book(book);
    }

    /// The bosses' mechanics going on now, most important first.
    pub fn mechanics(&self, now_us: u64) -> Vec<crate::mechanics::Alert> {
        if self.mechanics.is_empty() {
            return Vec::new();
        }
        // Nothing from before the last kill or wipe: the fight it was part of is over (Ludra's
        // Trial stayed up after a wipe on 2026-11-20, the cast that ends it never coming).
        let from = now_us.saturating_sub(crate::mechanics::LOOK_BACK_US).max(self.mechanics_from_us);
        let mut effects = self.effects.spans(from, now_us);
        effects.retain(|s| s.start_us >= self.mechanics_from_us);
        let casts: Vec<crate::mechanics::CastSeen> = self
            .boss_log
            .iter()
            .filter(|c| c.at_us >= from)
            .map(|c| crate::mechanics::CastSeen {
                at_us: c.at_us,
                fired_us: c.fired_us,
                caster: c.caster,
                caster_type: self.registry.mob_type(c.caster),
                skill: c.skill,
                cast_ms: c.cast_ms,
                cut_us: self.cut_us(c),
            })
            .collect();
        let mob_type = |e: u64| self.registry.mob_type(e);
        let player_name = |e: u64| self.registry.player_name(e).map(str::to_string);
        self.mechanics.alerts(&crate::mechanics::Now {
            now_us,
            effects: &effects,
            casts: &casts,
            you: self.registry.self_id(),
            mob_type: &mob_type,
            player_name: &player_name,
        })
    }

    /// Bosses' berserk times and the server's clock against the PC's (see [`crate::enrage`]).
    pub fn enrage(&self) -> &crate::enrage::Enrage {
        &self.enrage
    }

    /// The game's latest pings: when each came back (capture time, µs) and when the client
    /// sent it, on its clock (see [`state::CLIENT_CLOCK_BASE_MS`]).
    pub fn pings(&self) -> impl Iterator<Item = &(u64, i64)> {
        self.pings.iter()
    }

    /// Your skills that aren't ready at `now_us`, soonest first.
    pub fn cooldowns(&self, now_us: u64) -> Vec<CooldownView> {
        self.cooldowns.active(now_us)
    }

    /// How many of your party (you included) took part in the fight shown (the one going,
    /// or the last): a fight from before the party broke up still counts as a party's.
    pub fn shown_party_size(&self) -> usize {
        self.current.as_ref().or(self.last.as_ref()).map_or(0, |e| e.party.len())
    }

    /// Pet souls gained since the last call: each pet's souls now and its next level's.
    pub fn take_soul_gains(&mut self) -> Vec<crate::pets::SoulGain> {
        self.pets.take_gains()
    }

    /// How what you carry changed since the last call: items and currencies gained and
    /// spent, oldest first.
    pub fn take_item_changes(&mut self) -> Vec<crate::inventory::ItemChange> {
        self.inventory.take_changes()
    }

    /// What you carry.
    pub fn inventory(&self) -> &crate::inventory::Inventory {
        &self.inventory
    }

    /// Your trades at the broker since the last call, oldest first (see [`crate::trades`]):
    /// listings with their fee, sales, Kina collected, purchases with their price. One
    /// waiting for its bag change comes once it has it, or once [`crate::trades::PAIR_WAIT_US`]
    /// has passed without it.
    pub fn take_trades(&mut self) -> Vec<crate::trades::TradeEvent> {
        self.trades.take(self.latest_us)
    }

    /// All the trades not taken, those waiting for a bag change without it: at the end of a
    /// recording, or as the app closes.
    pub fn flush_trades(&mut self) -> Vec<crate::trades::TradeEvent> {
        self.trades.flush()
    }

    /// Your pets' levels and souls, for keeping between runs.
    pub fn pets(&mut self) -> &mut crate::pets::Pets {
        &mut self.pets
    }

    /// Your skins and wings, for keeping between runs.
    pub fn collection(&mut self) -> &mut crate::collection::Collection {
        &mut self.collection
    }

    /// Whether the world map is open: the game asks for its contents (`0x9101`) about
    /// every 1.2 s while it is, and stops when it's closed (checked on our captures: runs
    /// of 2 to 40 s, one message per 1.2 s). So it's open until [`WORLD_MAP_GONE_US`]
    /// passes without one.
    pub fn world_map_open(&self, now_us: u64) -> bool {
        self.world_map_us.is_some_and(|t| now_us.saturating_sub(t) < WORLD_MAP_GONE_US)
    }

    /// The damage an entity's shields can still take; `is_shield` says which skills give
    /// shields (the game data knows).
    pub fn shields_on(&self, entity: u64, is_shield: &dyn Fn(u32) -> bool) -> u64 {
        self.shields.on(entity, is_shield)
    }

    /// The charged skill `entity` is holding, as a cast bar: filling to its top level, then
    /// full for as long as it's held.
    fn charge_bar(&self, entity: u64) -> Option<CastBar> {
        let &(skill, start, speed) = self.charging.get(&entity)?;
        let full_ms = (CHARGE_FULL_MS as f32 / speed).round() as u32;
        let elapsed_us = self.latest_us.saturating_sub(start);
        (elapsed_us < u64::from(full_ms) * 1000 + CHARGE_HELD_US).then(|| {
            let elapsed_ms = ((elapsed_us / 1000) as u32).saturating_sub(CHARGE_LEAD_MS);
            CastBar {
                skill,
                skill_name: None,
                icon_key: None,
                cast_ms: full_ms,
                remaining_ms: full_ms.saturating_sub(elapsed_ms),
                charge: Some(Charge { levels: CHARGE_LEVELS, elapsed_ms }),
            }
        })
    }

    /// Your HP, MP and cast now (the player bars widget).
    pub fn self_bars(&self) -> Option<SelfBars> {
        let me = self.registry.self_id()?;
        let (mp, mp_max, mp_seen) = self.self_mp;
        let s = &self.self_stats;
        let (stamina, stamina_max) = gauge(s.stamina, s.stamina_max, s.stamina_seen);
        let (flight, flight_max) = gauge(s.flight, s.flight_max, s.flight_seen);
        Some(SelfBars {
            hp: self.hp.last(me),
            // The game's max HP once it's sent it, else the highest HP seen.
            hp_max: s.hp_max.map(|m| m.max(self.hp.last(me).unwrap_or(0))).or(self.hp.max(me)),
            mp,
            mp_max: mp_max.or((mp_seen > 0).then_some(mp_seen)),
            stamina,
            stamina_max,
            flight,
            flight_max,
            cast: self
                .casting
                .get(&me)
                .and_then(|&(skill, start, cast_ms)| {
                    let end = start + u64::from(cast_ms) * 1000;
                    (end > self.latest_us).then(|| CastBar { skill, skill_name: None, icon_key: None, cast_ms, remaining_ms: ((end - self.latest_us) / 1000) as u32, charge: None })
                })
                .or_else(|| self.charge_bar(me)),
            shield: None,
            // Only a Brawler's: another class's stat 2 is no Rage (a Chanter's sat at 0).
            rage: (self.your_class() == Some(crate::rage::BRAWLER))
                .then(|| s.rage.view(&self.your_effects(self.latest_us), self.in_combat_now(), self.registry.self_name()))
                .flatten(),
        })
    }

    /// Hidden cubes in view, and how far and which way while your position is known.
    pub fn cubes(&self, now_us: u64) -> Vec<crate::cubes::CubeView> {
        self.cubes.view(now_us)
    }

    /// The full-screen screen of an arena match the game is showing (its line-up, its
    /// result), if it is.
    pub fn arena_screen(&self, now_us: u64) -> Option<crate::arena::ArenaScreen> {
        self.arena.screen(now_us)
    }

    /// The game's loading screen is up (see [`crate::loading`]).
    pub fn loading_screen(&self, now_us: u64) -> bool {
        self.loading.up(now_us)
    }

    /// A character is in the world, and not still at the character screen (see
    /// [`crate::loading`]): true too when it isn't known which one is yours.
    pub fn in_world(&self) -> bool {
        self.loading.in_world()
    }

    /// How many hidden cube keys you have, when known (see [`crate::cubes::Cubes::keys`]).
    pub fn cube_keys(&self) -> Option<u64> {
        self.cubes.keys()
    }

    /// A player's gear, as last seen (they've been in view).
    pub fn gear_of(&self, name: &str) -> Option<&[crate::gear::GearPiece]> {
        self.gear.of(name)
    }

    /// Where the mobs and players in view are, and you.
    pub fn positions(&self) -> &crate::positions::Positions {
        &self.positions
    }

    /// Your class, as the game shows it now: your skill list's (sent as you log in), else
    /// the class of the skills whose cooldowns the game has told you of or that you've
    /// cast (it sends those for you alone), else what your hits said. None until one of
    /// those has come.
    ///
    /// Not from who logged in: started while you're already in game, the meter never sees
    /// your login, only your ID (from your stats) and what you do. An action bar that went
    /// by the last login it saw showed the last character's class, or none: on Season 2's
    /// first days, everyone's new Brawler (a Brawler's recording of 2026-12-18 has no
    /// login for its first 15 minutes, and 112 cooldown messages for Brawler skills).
    pub fn your_class(&self) -> Option<u32> {
        let of = |skill: u32| classes::class_code_of_skill(skill);
        let listed = self.cooldowns.known().first().copied().and_then(of);
        let cast = || self.cooldowns.cast_skills().find_map(of);
        let hit = || self.registry.self_id().and_then(|me| self.classes.get(&me).copied());
        listed.or_else(cast).or_else(hit)
    }

    /// The scrolling combat text's events: what you deal, take and heal, as it happens.
    pub fn combat_text(&self) -> &combattext::Feed {
        &self.text
    }

    /// Where your last hit landed from, as it happens.
    pub fn attack_direction(&self) -> &Directions {
        &self.directions
    }

    /// Your skills (base ids), once the game has sent their list.
    pub fn your_skills(&self) -> &[u32] {
        self.cooldowns.known()
    }

    /// You, your party and your Force, as far as they've been seen, each with the cooldowns
    /// they've been seen using this session: ready or time left. Someone the game has given
    /// another entity since (one name, one class) is one, with the latest use of each skill.
    pub fn party_cooldowns(&self, now_us: u64) -> Vec<PartyCooldowns> {
        let r = &self.registry;
        let ids = r.party_entities();
        let mut casts: HashMap<u64, Vec<CasterCooldown>> = HashMap::new();
        for c in self.cast_cooldowns.of(now_us, |e| ids.contains(&e)) {
            casts.entry(c.entity).or_default().push(c);
        }
        let mut ids: Vec<u64> = ids.into_iter().collect();
        // The entity they have now: the one whose HP came last.
        ids.sort_unstable_by_key(|id| std::cmp::Reverse((self.party_vitals.get(id).map_or(0, |(_, at)| *at), *id)));
        let mut out: Vec<PartyCooldowns> = Vec::new();
        for entity in ids {
            let is_self = r.is_self(entity);
            let skills = casts.remove(&entity).unwrap_or_default();
            let name = r.player_name(entity).map(str::to_string);
            let class_code = if is_self { self.your_class() } else { self.class_of(entity) }.or_else(|| skills.iter().find_map(|c| classes::class_code_of_skill(c.skill)));
            let same = |p: &&mut PartyCooldowns| !p.is_self && !is_self && name.is_some() && p.name == name && (p.class_code == class_code || p.class_code.is_none() || class_code.is_none());
            let Some(p) = out.iter_mut().find(same) else {
                out.push(PartyCooldowns { entity, name, class_code, is_self, skills });
                continue;
            };
            p.class_code = p.class_code.or(class_code);
            for c in skills {
                let base = crate::cooldowns::base(c.skill);
                match p.skills.iter_mut().find(|s| crate::cooldowns::base(s.skill) == base) {
                    Some(s) => *s = CasterCooldown { entity: p.entity, ..s.clone().with(c) },
                    None => p.skills.push(CasterCooldown { entity: p.entity, ..c }),
                }
            }
        }
        out.sort_by_key(|p| (!p.is_self, p.entity));
        out
    }

    /// Another player's class, as far as the game has said: the roster's, their spawn's, else
    /// what they've hit with.
    fn class_of(&self, id: u64) -> Option<u32> {
        let r = &self.registry;
        let rostered = || r.player_name(id).and_then(|n| r.party().iter().find(|m| m.name == n)).and_then(|m| m.roster_class);
        rostered().or_else(|| r.spawn_info(id).class_code).or_else(|| self.classes.get(&id).copied())
    }

    /// The PvP session going on, if any.
    pub fn pvp(&self) -> Option<PvpSession> {
        self.pvp.current()
    }

    /// PvP sessions that ended since the last call.
    pub fn take_pvp(&mut self) -> Vec<PvpSession> {
        self.pvp.take_finished()
    }

    /// Field bosses from world maps opened since the last call.
    pub fn take_field_bosses(&mut self) -> Vec<FieldBoss> {
        std::mem::take(&mut self.field_bosses)
    }

    /// Tickets (a full list replaces what was known) and Abyss artifacts read since the
    /// last call. The tickets are one character's batch at a time, once it's known whose
    /// they are (the next call gives the next batch).
    pub fn take_contents(&mut self) -> Contents {
        let mut c = std::mem::take(&mut self.contents);
        if let Some(b) = self.tickets.take(self.latest_us, self.registry.self_name()) {
            (c.full_list, c.tickets, c.owner, c.ticket_changes, c.tickets_us) = (b.full_list, b.tickets, b.owner, b.changes, b.at_us);
        }
        c.duty = self.duty.take();
        c
    }

    /// The world events on now (see [`crate::worldevents`]), as the game last said: one
    /// whose time has run out by the server's clock may still be here.
    pub fn world_events(&self) -> Vec<crate::worldevents::WorldEvent> {
        self.world_events.list()
    }

    /// When the newest game message came (capture µs; 0 before any).
    pub fn latest_us(&self) -> u64 {
        self.latest_us
    }

    /// Stays on a map (dungeon runs) that began or changed since the last call, oldest
    /// first; the same stay can come more than once as it starts and completes.
    pub fn take_instances(&mut self) -> Vec<Instance> {
        std::mem::take(&mut self.instance_changes)
    }

    /// The map you're on now, if the game has said.
    /// The dungeon you're in's clock (its time limit, or the time after its last boss).
    pub fn dungeon_clock(&self) -> Option<crate::dungeon::DungeonClock> {
        self.maps.clock()
    }

    pub fn instance(&self) -> Option<&Instance> {
        self.maps.current()
    }

    /// Fights that have ended since the last call, oldest first.
    pub fn take_finished(&mut self) -> Vec<FinishedFight> {
        std::mem::take(&mut self.finished)
    }

    /// Buff and debuff spans seen so far.
    pub fn effects(&self) -> &EffectTracker {
        &self.effects
    }

    /// The buffs and debuffs on you now (one with a set length only until it runs out,
    /// should its removal be missed).
    pub fn your_effects(&self, now_us: u64) -> Vec<EffectSpan> {
        let Some(me) = self.registry.self_id() else { return Vec::new() };
        self.effects
            .active_on(me)
            .filter(|s| s.duration_ms == 0 || s.start_us + u64::from(s.duration_ms) * 1000 > now_us)
            .cloned()
            .collect()
    }

    /// Your entity, when known.
    pub fn self_entity(&self) -> Option<u64> {
        self.registry.self_id()
    }

    /// The buffs and debuffs on an entity now (one with a set length only until it runs out).
    pub fn effects_on(&self, entity: u64, now_us: u64) -> Vec<EffectSpan> {
        self.effects
            .active_on(entity)
            .filter(|s| s.duration_ms == 0 || s.start_us + u64::from(s.duration_ms) * 1000 > now_us)
            .cloned()
            .collect()
    }

    /// The damage a player took from mobs in the `window_us` up to `now_us` (the party
    /// frames' incoming damage). Only while a fight is on: hits taken are kept with it.
    pub fn taken_recent(&self, entity: u64, now_us: u64, window_us: u64) -> u64 {
        let from = now_us.saturating_sub(window_us);
        let Some(enc) = self.current.as_ref() else { return 0 };
        // Kept in the order they came: the newest are at the end.
        enc.taken.iter().rev().take_while(|h| h.ts_us > from).filter(|h| h.target == entity && h.ts_us <= now_us).map(|h| h.damage).sum()
    }

    /// Whether an entity is a player (you included), as far as the meter knows: what isn't
    /// is a mob or an NPC.
    /// You count whether or not your name is known: it isn't when the meter started
    /// after you logged in, and your own buffs then read as coming from no player (a
    /// bar of buffs showed none of them until the next login).
    pub fn is_known_player(&self, id: u64) -> bool {
        self.registry.is_self(id) || self.registry.player_name(id).is_some()
    }

    /// Whether you're in combat now: a fight going on, or the game saying you are.
    pub fn in_combat_now(&self) -> bool {
        self.current.is_some() || self.registry.self_id().is_some_and(|me| self.combat.get(&me).is_some_and(|(c, _)| *c))
    }

    /// Every buff and debuff that's been on you in the last `within_us`, each once, with
    /// the skill behind it and who put it on you (yours first, when several did).
    pub fn effects_seen_on_you_by(&self, now_us: u64, within_us: u64) -> Vec<SeenEffect> {
        let Some(me) = self.registry.self_id() else { return Vec::new() };
        let mut seen: Vec<SeenEffect> = self
            .effects
            .spans(now_us.saturating_sub(within_us), now_us)
            .into_iter()
            .filter(|s| s.target == me)
            .map(|s| SeenEffect {
                effect: s.effect,
                skill: s.skill,
                from_you: s.source == me,
                from_player: self.is_known_player(s.source),
                source_name: self.registry.player_name(s.source).map(str::to_string),
                source_type: self.registry.mob_type(s.source),
            })
            .collect();
        seen.sort_by_key(|s| (s.effect, !s.from_you, !s.from_player));
        seen.dedup_by_key(|s| s.effect);
        seen
    }

    /// Every buff and debuff that's been on you in the last `within_us`: (effect, skill
    /// behind it), each once.
    pub fn effects_seen_on_you(&self, now_us: u64, within_us: u64) -> Vec<(u32, Option<u32>)> {
        let Some(me) = self.registry.self_id() else { return Vec::new() };
        let mut seen: Vec<(u32, Option<u32>)> =
            self.effects.spans(now_us.saturating_sub(within_us), now_us).into_iter().filter(|s| s.target == me).map(|s| (s.effect, s.skill)).collect();
        seen.sort_unstable();
        seen.dedup_by_key(|(e, _)| *e);
        seen
    }

    /// The skills you've cast since the meter started (base ids).
    pub fn your_cast_skills(&self) -> Vec<u32> {
        let mut s: Vec<u32> = self.cooldowns.cast_skills().collect();
        s.sort_unstable();
        s
    }

    /// What a message says of the party's cooldowns, besides casts.
    fn party_cooldown(&mut self, ts_us: u64, opcode: u16, payload: &[u8]) {
        match opcode {
            // Yours alone, and only once you're known.
            cooldowns::OPCODE_COOLDOWN => {
                if let Some(me) = self.registry.self_id() {
                    self.cast_cooldowns.changed(ts_us, me, payload);
                }
            }
            cooldowns::OPCODE_USES => {
                if let Some(me) = self.registry.self_id() {
                    self.cast_cooldowns.uses_changed(ts_us, me, payload);
                }
            }
            // A cast stopped, or a charge let go, can start the skill's cooldown.
            crate::cast::OPCODE_CAST_STOP | crate::cast::OPCODE_CHARGE_STOP => {
                if let Some((caster, skill, ms)) = crate::cast::parse_stop_cooldown(payload).filter(|(_, skill, _)| *skill >= PLAYER_SKILL_MIN) {
                    self.cast_cooldowns.cast(ts_us, caster, skill, ms, None);
                }
            }
            // A member's skill put something on them: your own casts are always seen, and an
            // effect of another class's isn't their doing.
            cooldowns::OPCODE_PARTY_EFFECT => {
                let Some((who, effect)) = cooldowns::parse_party_effect(payload) else { return };
                self.cast_cooldowns.put_on(ts_us, who, effect, None);
                if !self.registry.is_self(who) && self.class_of(who).is_none_or(|c| c == effect / 10_000_000) {
                    self.cast_cooldowns.party_effect(ts_us, who, effect);
                }
            }
            // In view, who put it there is said too, just before.
            crate::buffs::OPCODE_BUFF_APPLY => {
                if let Some((on, e)) = crate::buffs::parse_apply(payload) {
                    self.cast_cooldowns.put_on(ts_us, on, e.effect, Some(e.source));
                    self.cast_cooldowns.effect_on(ts_us, on, &e);
                }
            }
            crate::buffs::OPCODE_BUFF_ACTIVE => {
                if let Some((on, e)) = crate::buffs::parse_active(payload) {
                    self.cast_cooldowns.effect_on(ts_us, on, &e);
                }
            }
            crate::buffs::OPCODE_BUFF_REMOVE => {
                if let Some((on, gone)) = crate::buffs::parse_remove(payload) {
                    self.cast_cooldowns.effects_off(ts_us, on, &gone);
                }
            }
            // The one cooldown of a member's the game tells everyone: their resurrection's.
            cooldowns::OPCODE_PARTY_COOLDOWN => {
                if let Some((who, skill, left)) = cooldowns::parse_party_cooldown(payload).filter(|(_, skill, _)| *skill >= PLAYER_SKILL_MIN) {
                    self.cast_cooldowns.told(ts_us, who, skill, left);
                }
            }
            _ => {}
        }
    }

    /// Feeds one game message.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, payload: &[u8]) {
        self.latest_us = self.latest_us.max(ts_us);
        self.end_if_lost(ts_us);
        // A summon named by name whose wait is over (see `summons::NAME_SETTLE_US`).
        if self.summons.names_due(ts_us) {
            self.name_owners(ts_us);
        }
        self.cooldowns.feed(ts_us, opcode, payload, self.registry.self_id());
        self.cast_log.feed(ts_us, opcode, payload, self.registry.self_id());
        self.party_cooldown(ts_us, opcode, payload);
        self.cubes.feed(ts_us, opcode, payload);
        self.arena.feed(ts_us, opcode, payload);
        self.loading.feed(ts_us, opcode);
        self.pets.feed(opcode, payload);
        self.inventory.feed(opcode, payload);
        // Bag changes and the broker's messages only, after the inventory (which says what a
        // bag change changed).
        if crate::trades::wanted(opcode) {
            self.trades.feed(ts_us, opcode, payload, self.inventory.last_changes(), self.registry.self_name());
        }
        self.collection.feed(opcode, payload);
        self.positions.feed(ts_us, opcode, payload, self.registry.self_id());
        self.gear.feed(opcode, payload);
        self.world_events.feed(opcode, payload);
        if opcode == OPCODE_CAST {
            if let Some(c) = parse_cast(payload) {
                // A charge going off is a press (before its charge is forgotten, just below).
                let charging = self.charging.get(&c.caster).is_some_and(|(skill, _, _)| skill / 10 == c.skill / 10);
                self.cast_log.cast(ts_us, &c, charging, self.registry.self_id());
                self.seen_again(ts_us, c.caster, None);
                // The cast went off, so its cast time is over.
                if self.casting.get(&c.caster).is_some_and(|(skill, _, _)| *skill == c.skill) {
                    self.casting.remove(&c.caster);
                }
                // A charged skill goes off as its ID plus the level reached (its last digit).
                if self.charging.get(&c.caster).is_some_and(|(skill, _, _)| skill / 10 == c.skill / 10) {
                    self.charging.remove(&c.caster);
                }
                if c.skill < PLAYER_SKILL_MIN && self.is_boss(c.caster) {
                    let started = self
                        .boss_log
                        .iter_mut()
                        .rev()
                        .find(|b| b.caster == c.caster && b.skill == c.skill && b.cast_ms > 0 && b.fired_us.is_none() && !b.stopped);
                    match started {
                        Some(b) => {
                            b.fired_us = Some(ts_us);
                            b.cast_id = Some(c.cast_id);
                            b.cooldown_ms = c.cooldown_ms;
                        }
                        None => {
                            if self.keep_instant_cast(ts_us, c.caster, c.skill) {
                                let cast = self.boss_cast(ts_us, c.caster, c.skill);
                                self.log_boss_cast(BossCast { fired_us: Some(ts_us), cast_id: Some(c.cast_id), cooldown_ms: c.cooldown_ms, ..cast });
                            }
                        }
                    }
                }
                if c.skill >= PLAYER_SKILL_MIN {
                    if self.registry.is_self(c.caster) || c.cooldown_ms > 0 || c.charges.is_some() {
                        self.cast_cooldowns.cast(ts_us, c.caster, c.skill, c.cooldown_ms, c.charges);
                    } else if crate::intervals::press_kind(c.skill, charging, false) == Some(crate::intervals::CastKind::Button) {
                        // Someone else's says no cooldown, whether or not there is one: a press
                        // of the button, not a later part of the skill (a cast of its own).
                        self.cast_cooldowns.pressed(ts_us, c.caster, c.skill);
                    }
                    // (Of yours the game says what has been taken off.)
                    if !self.registry.is_self(c.caster) {
                        self.cast_cooldowns.hit_with(c.caster, c.skill);
                    }
                }
            }
        }
        if let Some(who) = self.shields.feed(opcode, payload) {
            self.log_shield(ts_us, who);
        }
        if matches!(opcode, OPCODE_CAST | OPCODE_CAST_START) {
            if let Some((caster, facing)) = crate::cast::parse_facing(opcode, payload).filter(|(c, _)| self.is_boss(*c)) {
                self.facing.insert(caster, (facing, ts_us));
            }
        }
        // You appear with the buffs already on you (a mantra turned on before you logged in).
        if opcode == crate::entities::OPCODE_SELF_SPAWN {
            self.effects.self_spawn(ts_us, payload);
        }
        if opcode == crate::buffs::OPCODE_BUFF_APPLY {
            self.stagger_effect(ts_us, payload);
        }
        if self.effects.feed(ts_us, opcode, payload) {
            return;
        }
        if opcode == hp::OPCODE_PARTY_VITALS {
            if let Some((entity, v)) = hp::parse_party_vitals(payload) {
                self.party_vitals.insert(entity, (v, ts_us));
            }
        }
        if opcode == hp::OPCODE_HP {
            // Your MP, from the same message.
            if let Some((_, stats)) = hp::parse_u32_stats(payload).filter(|(e, _)| Some(*e) == self.registry.self_id()) {
                for (stat, value) in stats {
                    match stat {
                        hp::STAT_MP => {
                            self.self_mp.0 = Some(value);
                            self.self_mp.2 = self.self_mp.2.max(value);
                        }
                        hp::STAT_MP_MAX => self.self_mp.1 = Some(value),
                        hp::STAT_STAMINA => {
                            self.self_stats.stamina = Some(value);
                            self.self_stats.stamina_seen = self.self_stats.stamina_seen.max(value);
                        }
                        hp::STAT_STAMINA_MAX => self.self_stats.stamina_max = Some(value),
                        hp::STAT_FLIGHT => {
                            self.self_stats.flight = Some(value);
                            self.self_stats.flight_seen = self.self_stats.flight_seen.max(value);
                        }
                        hp::STAT_FLIGHT_MAX => self.self_stats.flight_max = Some(value),
                        hp::STAT_RAGE | hp::STAT_RAGE_MAX => self.self_stats.rage.stat(ts_us, stat, value, self.registry.self_name()),
                        _ => {}
                    }
                }
            }
            if let Some((_, stats)) = hp::parse_u64_stats(payload).filter(|(e, _)| Some(*e) == self.registry.self_id()) {
                if let Some((_, max)) = stats.iter().find(|(s, _)| *s == hp::STAT_HP_MAX) {
                    self.self_stats.hp_max = Some(*max);
                }
            }
            if let Some(u) = hp::parse_hp(payload) {
                let before = self.hp.last(u.entity);
                self.seen_again(ts_us, u.entity, self.hp.max(u.entity).map(|max| (u.hp, max)));
                self.hp.record(ts_us, u.entity, u.hp, None);
                if let Some(before) = before.filter(|b| *b != u.hp) {
                    self.settle_text(ts_us, u.entity, u.hp < before);
                }
                if let Some(rise) = before.and_then(|b| u.hp.checked_sub(b)).filter(|r| *r > 0) {
                    self.settle_self_heal(ts_us, u.entity, rise);
                    if self.boss_reset(u.entity, u.hp) {
                        self.finish(FightEnd::Wipe, ts_us);
                    }
                }
            }
            return;
        }
        if opcode == hp::OPCODE_MOB_SPAWN {
            // Before its HP and its type are noted: both are held against what was known.
            self.on_mob_spawn(ts_us, payload);
            if let Some((entity, now, max)) = hp::parse_spawn_hp(payload) {
                self.hp.record(ts_us, entity, now, Some(max));
            }
            if let Some((mob, mob_type)) = crate::entities::parse_mob_spawn(payload) {
                self.mechanics.on_spawn(ts_us, mob, mob_type);
            }
        }
        if opcode == damage::OPCODE_FALL {
            // A fall of yours: damage taken, for the combat text (no hit comes with it).
            if let Some((entity, amount)) = damage::parse_fall(payload).filter(|(e, a)| self.registry.is_self(*e) && *a > 0) {
                self.text.push(ts_us, combattext::Event { fall: true, ..combattext::Event::plain(Kind::Taken, amount, 0, entity) });
            }
            return;
        }
        if opcode == OPCODE_DOT {
            if let Some(ev) = damage::parse_dot(payload) {
                self.tick(ts_us);
                self.on_hit_message(ts_us, &ev);
            }
            return;
        }
        if opcode != OPCODE_DAMAGE {
            if opcode == OPCODE_MAP_ENTERED && self.current.is_some() && !self.maps.moving_within(payload) {
                if let Some(left) = self.current.as_ref().and_then(|enc| self.all_away(enc)) {
                    self.finish_from(FightEnd::Wipe, ts_us, left);
                }
                if self.current.is_some() {
                    self.finish(FightEnd::Zone, ts_us);
                }
            }
            if let Some(i) = self.maps.feed(ts_us, opcode, payload) {
                self.instance_changes.push(i);
            }
            match opcode {
                state::OPCODE_COMBAT_STATE => {
                    if let Some(s) = state::parse_combat_state(payload) {
                        // Only a boss's says when it goes berserk. (Before the state is noted:
                        // the one before it was the pull.)
                        if s.berserk_ms.is_some() {
                            self.learn_boss_by(s.entity);
                        }
                        self.away_combat(ts_us, &s);
                        // A boss's pull: into combat (unless it took aggro just before).
                        let was_in = self.combat.get(&s.entity).is_some_and(|(c, _)| *c);
                        if s.in_combat && !was_in && self.is_boss(s.entity) {
                            self.pulled(ts_us, s.entity, false);
                        } else if !s.in_combat && !self.in_the_fight(s.entity) {
                            // Let go before you or your party hit it: that pull came to nothing.
                            self.pulls.remove(&s.entity);
                        }
                        self.combat.insert(s.entity, (s.in_combat, ts_us));
                        // A boss that wiped you, back in combat: the next pull, so its first
                        // tick counts. Not straight after the wipe, in case what still lands
                        // on it is what pulls it in again.
                        if s.in_combat && self.wiped.get(&s.entity).is_some_and(|at| ts_us.saturating_sub(*at) >= AFTER_WIPE_HIT_US) {
                            self.wiped.remove(&s.entity);
                        }
                        self.enrage.on_combat_state(ts_us, &s);
                        self.check_end(ts_us);
                    }
                }
                state::OPCODE_NPC_REMOVED => match state::parse_npc_removed(payload) {
                    Some((entity, REMOVED_DIED)) => {
                        self.died.entry(entity).or_insert(ts_us);
                        self.directions.forget(|t| t == entity);
                        self.check_end(ts_us);
                    }
                    Some((entity, reason)) => self.on_gone(ts_us, entity, reason),
                    None => {}
                },
                state::OPCODE_PING => {
                    self.enrage.on_ping(ts_us, payload);
                    if let Some(sent) = state::parse_ping(payload) {
                        self.pings.push_back((ts_us, sent));
                        if self.pings.len() > PINGS_KEPT {
                            self.pings.pop_front();
                        }
                    }
                }
                OPCODE_DEATH => {
                    if let Some(d) = parse_death(payload) {
                        self.on_death(ts_us, d);
                    }
                }
                state::OPCODE_YOUR_TARGET => {
                    if let Some(t) = state::parse_your_target(payload) {
                        // Another target than the one last hit: that hit says nothing of it.
                        if t != self.selected {
                            self.directions.forget(|hit| Some(hit) != t);
                        }
                        self.selected = t;
                    }
                }
                state::OPCODE_MOB_TARGET => {
                    if let Some((mob, target)) = state::parse_mob_target(payload) {
                        // Since it turned to this target: the same one again keeps its time.
                        let since = self.aggro.get(&mob).filter(|(t, _)| *t == target).map_or(ts_us, |(_, at)| *at);
                        self.aggro.insert(mob, (target, since));
                    }
                }
                state::OPCODE_STAGGER => {
                    if let Some((mob, s)) = state::parse_stagger(payload) {
                        // Only bosses have a gauge (and training dummies, never learnt).
                        self.learn_boss_by(mob);
                        self.mechanics.on_stagger(ts_us, mob, self.registry.mob_type(mob), &s);
                        // A break doesn't say the gauge's size: keep the one it had.
                        let size = if s.size == 0 { self.stagger.get(&mob).map_or(0, |p| p.size) } else { s.size };
                        self.stagger.insert(mob, Stagger { size, ..s });
                        // Since when it's been staggered, or locked: from the first message that says so
                        // (of this stagger: one that should be long over lost its end).
                        if s.state == state::STAGGERED {
                            let on = self.staggered_at.get(&mob).is_some_and(|at| ts_us <= at + self.stagger_length(mob, *at) + STAGGER_LATE_US);
                            if !on {
                                self.staggered_at.insert(mob, ts_us);
                            }
                        } else if self.staggered_at.remove(&mob).is_some() {
                            self.not_down(ts_us, mob);
                        }
                        // And in the fight, for how its targets held up (crits outside staggers),
                        // and for a fight that begins soon (one of your hits in it, a late join).
                        self.stagger_log.note(mob, ts_us, s.state == state::STAGGERED);
                        self.stagger_log.forget_before(ts_us.saturating_sub(LOOKBACK_US));
                        if let Some(enc) = self.current.as_mut() {
                            enc.staggers.note(mob, ts_us, s.state == state::STAGGERED);
                        }
                        self.note_stagger_length(mob);
                        if s.locked && s.state != state::STAGGERED {
                            self.stagger_locked_at.entry(mob).or_insert(ts_us);
                        } else {
                            self.stagger_locked_at.remove(&mob);
                        }
                    }
                }
                OPCODE_WORLD_MAP => {
                    self.world_map_us = Some(ts_us);
                    if let Some(bosses) = parse_world_map(payload) {
                        self.field_bosses.extend(bosses);
                    }
                }
                crate::contents::OPCODE_SHOP_COUNTERS => {
                    if let Some(list) = crate::contents::parse_shop_counters(payload) {
                        for c in list {
                            self.contents.shop.retain(|x| x.id != c.id);
                            self.contents.shop.push(c);
                        }
                    }
                }
                crate::contents::OPCODE_BLACK_MARKET => {
                    if let Some(page) = crate::contents::parse_black_market(payload) {
                        self.contents.black_market.push(page);
                    }
                }
                crate::contents::OPCODE_ABYSS_MAP | crate::contents::OPCODE_ABYSS_ENTERED => {
                    if let Some((sieges, artifacts)) = crate::contents::parse_abyss(opcode, payload) {
                        self.contents.sieges.extend(sieges);
                        self.contents.artifacts.extend(artifacts);
                    }
                }
                OPCODE_CAST_START => {
                    if let Some(c) = parse_cast_start(payload).filter(|c| c.cast_ms > 0) {
                        self.casting.insert(c.caster, (c.skill, ts_us, c.cast_ms));
                        self.seen_again(ts_us, c.caster, None);
                        if c.skill < PLAYER_SKILL_MIN && self.is_boss(c.caster) {
                            let cast = self.boss_cast(ts_us, c.caster, c.skill);
                            self.log_boss_cast(BossCast { cast_ms: c.cast_ms, ..cast });
                        }
                    }
                }
                OPCODE_CHARGE_START => {
                    if let Some(c) = parse_charge_start(payload) {
                        // Those whose end never came (out of sight, say) go as others start.
                        self.charging.retain(|_, (_, at, _)| ts_us.saturating_sub(*at) < 30_000_000);
                        self.charging.insert(c.caster, (c.skill, ts_us, c.speed));
                    }
                }
                OPCODE_CHARGE_STOP => {
                    if let Some((caster, _)) = parse_cast_stop(payload) {
                        self.charging.remove(&caster);
                    }
                }
                OPCODE_OWN_CHARGE_END => {
                    if let Some(me) = self.registry.self_id() {
                        self.charging.remove(&me);
                    }
                }
                OPCODE_CAST_STOP => {
                    if let Some((caster, skill, why)) = parse_cast_stop_why(payload) {
                        if self.casting.get(&caster).is_some_and(|(s, _, _)| *s == skill) {
                            self.casting.remove(&caster);
                        }
                        if let Some(b) = self.boss_log.iter_mut().rev().find(|b| b.caster == caster && b.skill == skill && b.fired_us.is_none() && !b.stopped) {
                            b.stopped = true;
                            b.stop = Some((why, ts_us));
                        }
                    }
                }
                OPCODE_CAST_END => {
                    // (Everybody's casts end: a boss's ending early is all that's kept.)
                    let early = parse_cast_end(payload).and_then(|(caster, skill, id, why)| Some((caster, skill, id, why?)));
                    if let Some((caster, skill, cast_id, why)) = early.filter(|(c, ..)| self.is_boss(*c)) {
                        let ended = self
                            .boss_log
                            .iter_mut()
                            .rev()
                            .take_while(|b| ts_us.saturating_sub(b.at_us) <= CAST_END_BACK_US)
                            .find(|b| b.caster == caster && b.skill == skill && b.cast_id == Some(cast_id));
                        if let Some(b) = ended.filter(|b| b.stop.is_none()) {
                            b.stop = Some((why, ts_us));
                        }
                    }
                }
                OPCODE_TELEGRAPH => {
                    if let Some(t) = parse_telegraph(payload).filter(|t| self.is_boss(t.caster)) {
                        let cast = self.boss_log.iter_mut().rev().find(|b| {
                            b.caster == t.caster
                                && b.cast_id == Some(t.cast_id)
                                && b.fired_us.is_some_and(|f| ts_us.saturating_sub(f) < TELEGRAPH_WINDOW_US)
                        });
                        match cast {
                            Some(b) => {
                                b.lands_ms = b.lands_ms.max(t.lands_ms);
                                b.areas = b.areas.saturating_add(1);
                            }
                            None => {
                                let cast = self.boss_cast(ts_us, t.caster, t.skill);
                                self.log_boss_cast(BossCast { fired_us: Some(ts_us), cast_id: Some(t.cast_id), lands_ms: t.lands_ms, areas: 1, ..cast });
                            }
                        }
                    }
                }
                state::OPCODE_FIRST_AGGRO => {
                    if let Some(entity) = state::parse_first_aggro(payload) {
                        if self.is_boss(entity) && !self.combat.get(&entity).is_some_and(|(c, _)| *c) {
                            self.pulled(ts_us, entity, true);
                        }
                    }
                }
                state::OPCODE_REVIVED => {
                    if let Some(entity) = state::parse_revived(payload) {
                        self.died.remove(&entity);
                        if let Some(enc) = self.current.as_mut() {
                            enc.revived.push((ts_us, entity));
                        }
                    }
                }
                state::OPCODE_MIDBOSS_KILLED => {
                    if let Some(kind) = state::parse_midboss_killed(payload) {
                        self.learn_boss(kind);
                        self.on_boss_killed(ts_us, kind);
                    }
                }
                _ => {}
            }
            self.summons.observe(ts_us, opcode, payload, &self.registry);
            let change = self.registry.observe(opcode, payload);
            if let Some(Change::SummonSeen { id, owner }) = change {
                self.summon_found(id, owner);
            }
            if let Some(Change::Relogin { .. }) = change {
                // Entity IDs from the previous login mean nothing now.
                self.summons.forget();
                self.current = None;
                self.last = None;
                self.last_saved = None;
                self.lookback.clear();
                self.pending_heals.clear();
                self.text.clear();
                self.directions.forget(|_| true);
                self.pending_text.clear();
                self.effects.clear();
                self.hp = HpLog::default();
                self.combat.clear();
                self.died.clear();
                self.wiped.clear();
                self.away.clear();
                self.enrage.clear();
                self.aggro.clear();
                self.stagger.clear();
                self.staggered_at.clear();
                self.stagger_locked_at.clear();
                self.stagger_lasts.clear();
                self.stagger_log = StaggerLog::default();
                self.crit_log.forget();
                self.classes.clear();
                self.selected = None;
                self.cooldowns.clear();
                self.cast_cooldowns.clear();
                self.casting.clear();
                self.charging.clear();
                self.self_mp = (None, None, 0);
                self.self_stats = self.self_stats.carried_over();
                self.party_vitals.clear();
                self.shields.clear();
                self.boss_log.clear();
                self.fast_casts.clear();
                self.pulls.clear();
                self.cubes.clear();
                self.pets.clear();
                self.collection.clear();
                self.positions.clear();
                self.mechanics.clear();
                self.facing.clear();
                self.shield_log.clear();
                self.pvp.end();
                self.reflects.forget();
                self.cast_log.clear();
            }
            // A summon whose spawn names its owner by name: it's theirs once exactly one player
            // in view has that name (now, or when one comes into view or is named).
            if opcode == crate::entities::OPCODE_MOB_SPAWN {
                if let Some(named) = parse_summon_owner_name(payload) {
                    // Not the owner an earlier spawn of its ID gave (a spawn whose type can't be
                    // read leaves that in the registry).
                    self.registry.forget_owner(named.id);
                    self.summons.wait_for_owner(named, ts_us);
                    self.name_owners(ts_us);
                }
            }
            let named = matches!(
                opcode,
                crate::entities::OPCODE_PLAYER_SPAWN | crate::entities::OPCODE_SELF_SPAWN | crate::entities::OPCODE_SELF_STATS | OPCODE_DEATH
            ) || matches!(change, Some(Change::PlayerNamed { .. } | Change::SelfIdentified { .. } | Change::PartyChanged { .. }));
            if named {
                self.name_owners(ts_us);
            }
            // After the registry, so a self spawn has named you.
            self.tickets.feed(ts_us, opcode, payload, self.registry.self_name());
            self.duty.feed(ts_us, opcode, payload, self.registry.self_name());
            return;
        }
        let Some(ev) = damage::parse(payload) else { return };
        self.tick(ts_us);
        self.on_hit_message(ts_us, &ev);
    }

    /// A hit or a tick as the game sent it. A reflect's tick waits for its hit, which is
    /// counted under the tick's reflecting skill (see [`crate::reflects`]); the tick itself
    /// never counts.
    fn on_hit_message(&mut self, ts_us: u64, ev: &DamageEvent) {
        self.reflects.expire(ts_us);
        if ev.is_reflect_tick() {
            self.reflects.tick(ts_us, ev);
        } else if ev.is_reflected() {
            let named = self.reflects.hit(ts_us, ev);
            self.on_damage(ts_us, &named);
        } else {
            self.on_damage(ts_us, ev);
        }
    }

    fn on_damage(&mut self, ts_us: u64, ev: &DamageEvent) {
        // A summon's ID that left view a while ago is something new: not its old owner's
        // (an Elementalist's spirit's ID hit as a Sorcerer's Cold Storm two minutes on, for
        // nearly 9 s before its spawn). Its hits wait under its own ID till its spawn or echo.
        // Unless its hit is plainly the old owner's summon back in view with no spawn: a skill
        // of the owner's class, the owner still in view (a Water Spirit's Discharge Chill 41 s
        // after it left, its owner's, in `20261024-010705`). Every hit in our recordings by an
        // ID some other player's summon had taken was of another class.
        if (self.registry.is_self(ev.attacker) || self.registry.player_name(ev.attacker).is_some()) && self.summons.acting(ev.attacker) {
            // Back in view (or seen on this map for the first time): a summon may name them.
            self.name_owners(ts_us);
        }
        for id in [ev.attacker, ev.target] {
            let Some(left_at) = self.summons.gone(id, ts_us) else { continue };
            let theirs = id == ev.attacker
                && self.registry.owner_of(id).is_some_and(|owner| {
                    let class = self.classes.get(&owner).copied().or(self.registry.spawn_info(owner).class_code);
                    class.is_some() && class == classes::class_code_of_skill(ev.skill) && self.summons.in_view(owner, left_at)
                });
            if !theirs {
                self.registry.forget_owner(id);
            }
        }
        if let Some(Change::SummonSeen { id, owner }) = self.registry.observe_hit(ev.attacker, ev.target, ev.skill) {
            self.summon_found(id, owner);
        }
        // A boss healing from a player's hit, though it names the player (Thamon's).
        if ev.is_mob_effect_tick() {
            return;
        }
        // (A tick may go on with the boss out of sight.)
        if !ev.is_dot {
            self.seen_again(ts_us, ev.attacker, None);
            self.seen_again(ts_us, ev.target, None);
        }
        self.text_of(ts_us, ev);
        self.direction_of(ts_us, ev);
        if ev.is_avoided() {
            // A player's hit on a target of the fight that it avoided: a miss (a summon's
            // counts for its owner, as its hits do).
            let by = self.registry.credited(ev.attacker);
            if by != ev.attacker || self.is_player(ev.attacker, ev.skill) || self.unowned_summon(ev.attacker, ev.skill) {
                if let Some(t) = self.current.as_mut().and_then(|e| e.targets.get_mut(&ev.target)) {
                    t.players.entry(by).or_default().miss(ev.skill, ev.is_cc_resisted());
                }
            } else if self.registry.is_self(ev.target) || self.registry.player_name(ev.target).is_some() {
                // A mob's hit a player avoided: for who else a killing move reached.
                if let Some(enc) = self.current.as_mut() {
                    enc.avoided.push(Hit::flow(ts_us, ev.attacker, ev.target, ev.skill, 0));
                }
            }
            return;
        }
        let Some(dmg) = ev.damage else { return };
        // HP the hit gave back to the player who landed it (a drain): healing, as Questlog
        // counts it.
        if ev.healed > 0 && !ev.is_dot && self.is_player(ev.attacker, ev.skill) {
            if let Some(enc) = self.current.as_mut() {
                enc.heals.push(Hit::flow(ts_us, ev.attacker, ev.attacker, ev.skill, ev.healed));
            }
        }
        // Heal-over-time ticks carry the amount healed, not damage.
        if ev.is_heal() {
            // The tick names the entity the effect sits on (a debuff on a mob can heal
            // whoever hits it), so the healer is whoever applied the effect.
            let healer = ev
                .instance
                .and_then(|i| self.effects.source_of(i, [ev.attacker, ev.target]))
                .unwrap_or(ev.attacker);
            if let Some(enc) = self.current.as_mut() {
                enc.heals.push(Hit::flow(ts_us, healer, ev.target, ev.skill, dmg));
            }
            return;
        }
        if ev.is_self() {
            // A heal a player casts on themselves (Healing Light, Blood Absorption…) comes
            // as a hit on themselves, and so does a shield (Steel Barrier). Only a heal
            // raises HP, so it waits for the HP update and counts what that restored.
            // Natural regeneration (Restore HP, 1010000) and items aren't player skills,
            // and mobs and summoned spirits use the 1699xxxx creature skills on themselves.
            let creature = CREATURE_SKILLS.contains(&ev.skill);
            if ev.skill >= PLAYER_SKILL_MIN && !creature && self.is_player(ev.attacker, ev.skill) {
                self.queue_heal(Hit::flow(ts_us, ev.attacker, ev.target, ev.skill, dmg));
            }
            return;
        }
        let attacker = ev.attacker;
        // A summon's hits count for its owner. Hits between a player and their own
        // summons (a spirit's echo on its owner, Spirit Communion) aren't damage.
        let by = self.registry.credited(attacker);
        let on = self.registry.credited(ev.target);
        if by == on || SPIRIT_COMMUNION.contains(&ev.skill) {
            return;
        }
        // A player's skill on another player may be a heal (a Cleric's on an ally): it is if
        // their HP then rises. In our captures 1,016 of 1,850 such hits were followed by a
        // rise of their amount (less when they were nearly full).
        let on_a_player = self.registry.is_self(ev.target) || self.registry.player_name(ev.target).is_some();
        if on_a_player && ev.skill >= PLAYER_SKILL_MIN && self.is_player(attacker, ev.skill) {
            self.queue_heal(Hit::flow(ts_us, by, ev.target, ev.skill, dmg));
        }
        self.record_pvp(ts_us, by, on, ev.skill, dmg);
        // Between members of your party (a Chanter's effect on an ally, say): not damage.
        if !self.registry.party().is_empty() && self.registry.in_party(by) && self.registry.in_party(on) {
            return;
        }
        // Nor a player's skill on any other player (a heal, a buff), as in Questlog: player
        // fights are the PvP tracker's.
        let on_player_side = on_a_player || self.registry.is_self(on) || self.registry.player_name(on).is_some();
        if on_player_side && self.is_player(attacker, ev.skill) {
            return;
        }
        let me = self.registry.self_id();
        let by_me = me == Some(by);
        let on_me = me == Some(ev.target);
        // In party scope, a party member's hit makes the target yours too.
        let by_party = self.scope == Scope::Party && self.registry.in_party(by);
        let on_party = self.scope == Scope::Party && self.registry.in_party(ev.target);
        // Spirits attack with mob-style skill IDs, so they're players by their owner. A
        // summon whose owner isn't known yet waits under its own ID (see `summon_found`).
        let player = by != attacker || self.is_player(attacker, ev.skill) || self.unowned_summon(attacker, ev.skill);
        if on_me && !player {
            self.mechanics.on_hit_you(ts_us, ev.skill);
        }
        // Without knowing who we are yet, every player hit counts.
        let everyone = self.scope == Scope::Everyone || me.is_none();

        let hit = Hit {
            ts_us,
            target: ev.target,
            attacker,
            by,
            skill: ev.skill,
            damage: dmg,
            cast_id: ev.cast_id,
            is_dot: ev.is_dot,
            crit: ev.is_crit(),
            perfect: ev.is_perfect(),
            double: ev.is_double(),
            position: ev.position(),
            hit_count: ev.hit_count(),
            reflected: ev.is_reflected(),
            parried: ev.is_parried(),
        };

        // Every player's direct hits on bosses outside staggers, fight or not, tell which of
        // their skills crit on every hit (see `holdup::CritLog`).
        if player && !hit.is_dot && !hit.reflected && dmg > 1 && !self.staggered_at.contains_key(&ev.target) && self.is_boss(ev.target) {
            self.crit_log.note(by, ev.skill, hit.crit);
        }

        // What's kept under an ID that may yet turn out to be a summon's: its hits (an entity
        // that isn't a known player), and its owner's on it.
        if player {
            if by == attacker && !self.registry.is_self(by) && self.registry.player_name(by).is_none() {
                self.summons.kept(by, ts_us);
            }
            if self.registry.owner_of(ev.target).is_none()
                && self.registry.mob_type(ev.target).is_none_or(|t| self.summons.is_summon_type(t))
            {
                self.summons.kept(ev.target, ts_us);
            }
        }

        // Does this start or continue your fight?
        let engaged = self.current.as_ref().is_some_and(|e| e.engaged.contains(&ev.target));
        let relevant = by_me || on_me || by_party || on_party || engaged || (everyone && player);
        // A mob's hit on a player: damage taken, when it's someone we know is a player.
        // A player's skill ticking on a player (a shield or mantra) isn't a mob's damage.
        let on_player = !player
            && classes::class_code_of_skill(ev.skill).is_none()
            && (on_me
                || self.registry.player_name(ev.target).is_some()
                || self.current.as_ref().is_some_and(|e| e.attackers.contains(&ev.target)));
        if !relevant {
            if player {
                self.remember(hit);
            } else if on_player {
                if let Some(enc) = self.current.as_mut() {
                    enc.taken.push(hit);
                }
            }
            return;
        }

        if player {
            if let Some(code) = classes::class_code_of_skill(ev.skill) {
                self.classes.insert(by, code);
            }
        }
        // Nor does a 1-damage hit (touching an object in a dungeon), a mob's hit (it counts
        // as damage taken once your side is fighting), or a hit on a corpse. A corpse doesn't
        // join a fight it wasn't in either: in Fire Temple a hit landing just after Black
        // Smoke Murute died made it look alive in the next fight.
        let corpse = self.died.get(&ev.target).is_some_and(|d| ts_us.saturating_sub(*d) < AFTER_DEATH_US);
        // Nor does what still lands on a boss that has just wiped you start another try, or
        // join a fight on something else. What the fight counts decides, not what it keeps:
        // another player's tick on the boss is kept in the fight without making it yours.
        let after_wipe = self
            .wiped
            .get(&ev.target)
            .is_some_and(|at| ts_us.saturating_sub(*at) < if ev.is_dot { AFTER_WIPE_TICK_US } else { AFTER_WIPE_HIT_US });
        // You or your party on another boss while every one of the fight's is out of view: that
        // try is over, and this hit begins the next fight.
        if player && (by_me || by_party || everyone) && dmg > 1 && !corpse && !after_wipe {
            if let Some(left) = self.left_for(ev.target) {
                self.finish_from(FightEnd::Wipe, ts_us, left);
                // (What was hit on the way to it was no part of this one either.)
                if self.current.is_some() {
                    self.finish(FightEnd::Idle, ts_us);
                }
            }
        }
        match &self.current {
            None if dmg <= 1 || corpse || after_wipe || !player => return,
            Some(enc) if corpse && !enc.targets.contains_key(&ev.target) => return,
            Some(enc) if after_wipe && !self.counted_targets(enc).contains(&ev.target) => return,
            _ => {}
        }
        if self.current.is_none() {
            let mut enc = Encounter::new(ts_us);
            enc.instance = self.maps.current().map(|i| (i.map, i.entered_us));
            // With the staggers going on since its first hit: one under way when it begins
            // would otherwise count as outside a stagger, nearly every hit a crit.
            let first = self.lookback.front().map_or(ts_us, |h| h.ts_us);
            enc.staggers = self.stagger_log.since(first);
            // Bring in recent hits so a late join shows the whole fight on its targets.
            for h in self.lookback.drain(..) {
                enc.record(&h);
            }
            self.current = Some(enc);
        }
        let party_member = player && self.registry.in_party(by);
        let enc = self.current.as_mut().expect("encounter exists");
        enc.last_activity_us = enc.last_activity_us.max(ts_us);
        // Only your own hits make a target yours. Before we know who we are, everything
        // is shown, but none of it sticks once we do.
        if by_me || by_party || (self.scope == Scope::Everyone && player) {
            enc.engaged.insert(ev.target);
        }
        if player {
            enc.record(&hit);
            if party_member {
                enc.party.insert(by);
            }
        } else if on_player {
            enc.taken.push(hit);
        }
    }

    /// Where a hit of yours landed from (see [`crate::direction`]), when it's one that says:
    /// a direct hit by you yourself with more than 1 damage, on your target, or with none
    /// picked that you could hit, on any foe. What's left out has no position and would read
    /// as the side (in our recordings to 2026-10-24: every tick, every hit of 0 or 1 damage,
    /// every heal on a player, every ground object's hit), or isn't about where you stand (a
    /// summon's, a reflect).
    fn direction_of(&mut self, ts_us: u64, ev: &DamageEvent) {
        if ev.is_dot || ev.is_reflected() || ev.damage.is_none_or(|d| d <= 1) || !self.registry.is_self(ev.attacker) {
            return;
        }
        let Some(from) = LandedFrom::of(ev.position()) else { return };
        let target = ev.target;
        let corpse = self.died.get(&target).is_some_and(|d| ts_us.saturating_sub(*d) < AFTER_DEATH_US);
        if corpse || !self.could_be_foe(target) {
            return;
        }
        let picked = self.selected.filter(|p| !self.died.contains_key(p) && self.could_be_foe(*p));
        if picked.is_some_and(|p| p != target) {
            return;
        }
        let boss = self.is_boss(target);
        self.directions.landed(Landed { ts_us, from, target, boss });
    }

    /// Not a player or anyone's summon, as far as the meter knows. (A mob whose spawn it
    /// didn't see has no type: a training dummy that was there before the meter.)
    fn could_be_foe(&self, id: u64) -> bool {
        let r = &self.registry;
        !self.is_known_player(id) && !r.in_party(id) && r.owner_of(id).is_none() && !r.mob_type(id).is_some_and(|t| self.summons.is_summon_type(t))
    }

    /// The scrolling combat text's events for a hit or a tick (see [`crate::combattext`]):
    /// what you (or a summon of yours) do to something else, and what's done to you.
    /// Whether a fight is being counted or not.
    ///
    /// A hit between you and another player that isn't in your party may be a heal (a
    /// stranger's Cleric) or damage (an enemy): it waits for the HP of whoever was hit
    /// ([`Meter::settle_text`]). One from your party is never damage. Healing you cast on
    /// yourself, and a player's on another, show when the HP rises
    /// ([`Meter::settle_self_heal`]).
    fn text_of(&mut self, ts_us: u64, ev: &DamageEvent) {
        let Some(me) = self.registry.self_id() else { return };
        if ev.is_heal() {
            // A tick of healing names the entity the effect sits on, not who's healed or
            // who heals: it's from whoever applied the effect (see `on_damage`).
            let Some(amount) = ev.damage else { return };
            let healer = ev.instance.and_then(|i| self.effects.source_of(i, [ev.attacker, ev.target])).unwrap_or(ev.attacker);
            let kind = if ev.target == me { Some((Kind::Healed, healer)) } else if healer == me { Some((Kind::Heal, ev.target)) } else { None };
            if let Some((kind, other)) = kind {
                self.text.push(ts_us, combattext::Event { tick: true, ..combattext::Event::plain(kind, amount, ev.skill, other) });
            }
            return;
        }
        let by = self.registry.credited(ev.attacker);
        let (mine, on_me) = (by == me, ev.target == me);
        // Nothing of yours, or yours on yourself (a heal: it shows when your HP rises).
        if mine == on_me {
            return;
        }
        let event = |kind: Kind, amount: u64, other: u64| combattext::Event {
            kind,
            amount,
            skill: ev.skill,
            crit: ev.is_crit(),
            back: ev.position() == Position::Back,
            front: ev.position() == Position::Front,
            perfect: ev.is_perfect(),
            double: ev.is_double(),
            tick: ev.is_dot,
            hits: ev.hit_count(),
            miss: None,
            fall: false,
            other,
            reflected: ev.is_reflected(),
            drain: false,
        };
        if ev.is_avoided() {
            let (kind, other) = if mine { (Kind::Dealt, ev.target) } else { (Kind::Taken, ev.attacker) };
            self.text.push(ts_us, combattext::Event { miss: Miss::of(ev.result), crit: false, ..event(kind, 0, other) });
            return;
        }
        let Some(amount) = ev.damage else { return };
        // HP a hit of yours gave back to you (a drain).
        if ev.attacker == me && ev.healed > 0 && !ev.is_dot {
            self.text.push(ts_us, combattext::Event { drain: true, ..combattext::Event::plain(Kind::Healed, ev.healed, ev.skill, me) });
        }
        if amount == 0 || self.registry.credited(ev.target) == by {
            return;
        }
        let (kind, other) = if mine { (Kind::Dealt, ev.target) } else { (Kind::Taken, ev.attacker) };
        // Between you and another player: your party's is no damage; anyone else's waits.
        let other_player = if mine {
            self.registry.player_name(ev.target).is_some()
        } else {
            by != ev.attacker || self.is_player(ev.attacker, ev.skill)
        };
        if other_player {
            let them = if mine { ev.target } else { by };
            if !self.registry.in_party(them) {
                while self.pending_text.front().is_some_and(|(at, _, _)| ts_us.saturating_sub(*at) > SELF_HEAL_WAIT_US) {
                    self.pending_text.pop_front();
                }
                self.pending_text.push_back((ts_us, ev.target, event(kind, amount, other)));
            }
            return;
        }
        self.text.push(ts_us, event(kind, amount, other));
    }

    /// `entity`'s HP changed: a hit between you and another player that was waiting on it
    /// was damage if it fell (it's shown), and a heal if it rose (shown, by its amount, in
    /// [`Meter::settle_self_heal`]).
    fn settle_text(&mut self, ts_us: u64, entity: u64, fell: bool) {
        let Some(i) = self.pending_text.iter().position(|(at, e, _)| *e == entity && ts_us.saturating_sub(*at) <= SELF_HEAL_WAIT_US) else {
            return;
        };
        let (_, _, event) = self.pending_text.remove(i).expect("index from position");
        if fell {
            self.text.push(ts_us, event);
        }
    }

    /// A player's skill on a player, waiting for their HP to rise ([`Meter::settle_self_heal`]).
    fn queue_heal(&mut self, heal: Hit) {
        while self.pending_heals.front().is_some_and(|h| heal.ts_us.saturating_sub(h.ts_us) > SELF_HEAL_WAIT_US) {
            self.pending_heals.pop_front();
        }
        self.pending_heals.push_back(heal);
    }

    /// HP rose by `rise`: if `entity` was just healed by a player, that's what the heal did.
    fn settle_self_heal(&mut self, ts_us: u64, entity: u64, rise: u64) {
        let Some(i) = self
            .pending_heals
            .iter()
            .position(|h| h.target == entity && ts_us.saturating_sub(h.ts_us) <= SELF_HEAL_WAIT_US)
        else {
            return;
        };
        let mut heal = self.pending_heals.remove(i).expect("index from position");
        heal.damage = heal.damage.min(rise);
        // The combat text: healing you got (your own too), or gave.
        if let Some(me) = self.registry.self_id() {
            let kind = if heal.target == me { Some((Kind::Healed, heal.attacker)) } else if heal.attacker == me { Some((Kind::Heal, heal.target)) } else { None };
            if let Some((kind, other)) = kind {
                self.text.push(ts_us, combattext::Event::plain(kind, heal.damage, heal.skill, other));
            }
        }
        if let Some(enc) = self.current.as_mut() {
            enc.heals.push(heal);
        }
    }

    fn remember(&mut self, hit: Hit) {
        if let Some(enc) = self.current.as_mut() {
            // During a fight, keep everything: you may hit their target next.
            enc.record(&hit);
            return;
        }
        self.lookback.push_back(hit);
        while self
            .lookback
            .front()
            .is_some_and(|h| hit.ts_us.saturating_sub(h.ts_us) > LOOKBACK_US)
            || self.lookback.len() > LOOKBACK_MAX_EVENTS
        {
            self.lookback.pop_front();
        }
    }

    /// Ends the current encounter if it has been idle too long. Call periodically.
    pub fn tick(&mut self, now_us: u64) {
        self.pvp.tick(now_us);
        self.end_if_lost(now_us);
        let Some(enc) = &self.current else { return };
        let quiet = now_us.saturating_sub(enc.last_activity_us);
        if quiet <= self.idle_timeout_us {
            return;
        }
        // Waiting for its boss to come back into view: that has its own end.
        if self.all_away(enc).is_some() {
            return;
        }
        // A boss fight gets longer (between phases, or out of reach).
        if !self.boss_alive(enc) || quiet > BOSS_IDLE_TIMEOUT_US {
            self.finish(FightEnd::Idle, now_us);
        }
    }

    /// A hit between you and a player outside your party goes in the PvP session.
    fn record_pvp(&mut self, ts_us: u64, by: u64, on: u64, skill: u32, damage: u64) {
        let Some(me) = self.registry.self_id() else { return };
        let enemy = |id: u64| id != me && self.registry.player_name(id).is_some() && !self.registry.in_party(id);
        let (other, outgoing) = match (by == me, on == me) {
            (true, _) if enemy(on) => (on, true),
            (_, true) if enemy(by) => (by, false),
            _ => return,
        };
        let class = self.classes.get(&other).copied().or_else(|| (!outgoing).then(|| classes::class_code_of_skill(skill)).flatten());
        if let Some(code) = class {
            self.classes.insert(other, code);
        }
        let name = self.registry.label(other);
        self.pvp.hit(ts_us, other, name, class, damage, outgoing);
    }

    /// Whether a boss's instant cast goes in the log: not most of a flood of them (see
    /// [`FAST_CAST_US`]), which would push a long fight's first casts out of it.
    fn keep_instant_cast(&mut self, ts_us: u64, caster: u64, skill: u32) -> bool {
        let f = self.fast_casts.entry((caster, skill)).or_insert(FastCast { last_us: ts_us, run: 0, logged_us: ts_us });
        f.run = if ts_us.saturating_sub(f.last_us) < FAST_CAST_US { f.run.saturating_add(1) } else { 1 };
        f.last_us = ts_us;
        let keep = f.run <= FAST_CASTS_KEPT || ts_us.saturating_sub(f.logged_us) >= FAST_CAST_EVERY_US;
        if keep {
            f.logged_us = ts_us;
        }
        keep
    }

    /// A boss's cast beginning now, with what only now can say: its HP, and whether it's
    /// staggered. Not one that begins as the stagger ends: that's its next cast.
    fn boss_cast(&self, ts_us: u64, caster: u64, skill: u32) -> BossCast {
        BossCast {
            at_us: ts_us,
            caster,
            skill,
            cast_ms: 0,
            fired_us: None,
            cast_id: None,
            stopped: false,
            stop: None,
            lands_ms: 0,
            areas: 0,
            hp: self.hp.tenths(caster),
            cooldown_ms: 0,
            down: self.staggered_at.get(&caster).is_some_and(|at| ts_us + STAGGER_ENDING_US <= at + self.stagger_length(caster, *at)),
        }
    }

    /// An effect put on someone: a boss's stagger effect says how long it will be staggered.
    /// It comes with the break, a moment before or after it.
    fn stagger_effect(&mut self, ts_us: u64, payload: &[u8]) {
        let Some((on, e)) = crate::buffs::parse_apply(payload).filter(|(_, e)| state::STAGGER_EFFECTS.contains(&e.effect)) else { return };
        if e.duration_ms == 0 || e.duration_ms == crate::buffs::NO_END_MS {
            return;
        }
        self.stagger_lasts.insert(on, (ts_us, u64::from(e.duration_ms) * 1000 + state::STAGGER_AFTER_EFFECT_US));
        self.note_stagger_length(on);
    }

    /// How long a boss's stagger that began at `broke_us` lasts, as its effect says. (Not one
    /// that comes when that should be over: the next one's.)
    fn stagger_said(&self, boss: u64, broke_us: u64) -> Option<u64> {
        let (at, lasts) = *self.stagger_lasts.get(&boss)?;
        (at + state::STAGGER_EFFECT_LEAD_US >= broke_us && at <= broke_us + state::STAGGER_US).then_some(lasts)
    }

    /// The same, or as long as most do until the effect has come.
    fn stagger_length(&self, boss: u64, broke_us: u64) -> u64 {
        self.stagger_said(boss, broke_us).unwrap_or(state::STAGGER_US)
    }

    /// The length of the stagger a boss is in, for the fight's log of them and the last
    /// seconds', once it's said.
    fn note_stagger_length(&mut self, boss: u64) {
        let Some(lasts) = self.staggered_at.get(&boss).and_then(|at| self.stagger_said(boss, *at)) else { return };
        self.stagger_log.lasts(boss, lasts);
        if let Some(enc) = self.current.as_mut() {
            enc.staggers.lasts(boss, lasts);
        }
    }

    /// When a boss's cast was cut so that nothing more comes of it: by a stagger, or as its
    /// target died. Not one the data says goes on doing damage, if it had gone off.
    fn cut_us(&self, c: &BossCast) -> Option<u64> {
        let (why, at) = c.stop?;
        let cut = matches!(why, CastStop::Stagger | CastStop::Target) && (c.stopped || !self.mechanics.outlasts_a_cut(c.skill));
        cut.then_some(at)
    }

    /// A boss's stagger is over: its casts begun just before weren't made from inside it.
    fn not_down(&mut self, ts_us: u64, boss: u64) {
        for b in self.boss_log.iter_mut().rev().take_while(|b| ts_us.saturating_sub(b.at_us) <= STAGGER_ENDING_US) {
            b.down &= b.caster != boss;
        }
    }

    /// A boss is pulled: its first aggro (`aggro`), or into combat, unless it took aggro just
    /// before. Already in the fight going on, its pull stays what it was.
    fn pulled(&mut self, ts_us: u64, boss: u64, aggro: bool) {
        if self.in_the_fight(boss) {
            self.pulls.entry(boss).or_insert(ts_us);
            return;
        }
        let just_before = self.pulls.get(&boss).is_some_and(|p| ts_us.saturating_sub(*p) < AGGRO_LEAD_US);
        if aggro || !just_before {
            self.pulls.insert(boss, ts_us);
        }
    }

    /// The fight going on counts this target.
    fn in_the_fight(&self, target: u64) -> bool {
        self.current.as_ref().is_some_and(|enc| enc.targets.contains_key(&target) && self.counts(enc, target))
    }

    /// When a boss's own fight began: its pull, if that's within [`PULL_LEAD_US`] of the first
    /// hit on it that counts, else that hit. (Not the first one kept: another player's tick
    /// going on after a wipe would start the next pull's clock with it.)
    fn boss_start(&self, e: &Encounter, boss: u64) -> Option<u64> {
        let t = e.targets.get(&boss)?;
        let hits = t.players.iter().filter(|(by, _)| self.shown(e, **by)).filter_map(|(_, p)| p.span);
        let first = hits.map(|(first, _)| first).min().unwrap_or(t.first_us);
        let pull = e.pulls.as_ref().unwrap_or(&self.pulls).get(&boss).copied();
        Some(pull.filter(|p| p + PULL_LEAD_US >= first).map_or(first, |p| p.min(first)))
    }

    fn log_boss_cast(&mut self, c: BossCast) {
        self.boss_log.push_back(c);
        while self.boss_log.front().is_some_and(|b| c.at_us.saturating_sub(b.at_us) > BOSS_LOG_US) || self.boss_log.len() > 5000 {
            self.boss_log.pop_front();
        }
    }

    /// A fight's boss timeline. Its clock starts as the first of its bosses was pulled (see
    /// [`Self::boss_start`]; their copies don't count, nor does a hit on anything else before).
    fn boss_timeline(&self, e: &Encounter, counted: &HashSet<u64>, main_target: Option<u64>, active: bool) -> BossTimeline {
        let bosses: HashSet<u64> = counted.iter().copied().filter(|t| self.is_boss(*t)).collect();
        let own: Vec<(u64, u64)> =
            bosses.iter().filter(|b| !self.is_copy(counted, **b)).filter_map(|b| Some((*b, self.boss_start(e, *b)?))).collect();
        let Some(zero) = own.iter().map(|(_, at)| *at).min() else { return BossTimeline::default() };
        let end = if active { self.latest_us } else { e.last_activity_us };
        let secs = |at: u64| at.saturating_sub(zero) as f64 / 1e6;
        let percent = |tenths: u16| f32::from(tenths) / 10.0;
        let casts = self
            .boss_log
            .iter()
            .filter(|c| bosses.contains(&c.caster) && c.at_us >= zero && c.at_us <= end)
            .map(|c| BossCastView {
                at_s: secs(c.at_us),
                boss: self.registry.label(c.caster),
                boss_type: self.registry.mob_type(c.caster),
                skill: c.skill,
                skill_name: None,
                cast_ms: c.cast_ms,
                stopped: c.stopped,
                lands_ms: c.lands_ms,
                areas: c.areas,
                hp_pct: c.hp.map(percent),
                stop: c.stop.map(|(why, _)| why),
                stopped_s: c.stop.map(|(_, at)| secs(at)),
                cooldown_ms: c.cooldown_ms,
                down: c.down,
            })
            .collect();
        // (One begun before the clock counts from 0: joined in the middle of it.)
        let staggers = e
            .staggers
            .spans()
            .filter(|s| bosses.contains(&s.target) && s.from_us <= end && s.to_us.unwrap_or(s.from_us) >= zero)
            .map(|s| BossStagger {
                at_s: secs(s.from_us),
                end_s: s.to_us.filter(|t| *t <= end).map(secs),
                boss_type: self.registry.mob_type(s.target),
            })
            .collect();
        let main = own.iter().max_by_key(|(b, _)| (e.targets.get(b).map_or(0, |t| t.total), std::cmp::Reverse(*b)));
        let on_show = active.then(|| main_target.filter(|t| bosses.contains(t)).or_else(|| bosses.iter().copied().min())).flatten();
        // (Gone with the boss, out of view or dead.)
        let here = on_show.filter(|b| !self.died.contains_key(b) && self.away.get(b).is_none_or(|a| a.back));
        BossTimeline {
            casts,
            staggers,
            zero_us: Some(zero),
            now_s: Some(secs(end)),
            start_hp: main.and_then(|(b, at)| self.hp.tenths_from(*b, *at)).map(percent),
            hp: on_show.and_then(|boss| self.hp.tenths(boss)).map(percent),
            live: on_show.map_or_else(Vec::new, |boss| self.live_casts(boss)),
            cut_us: on_show.and_then(|boss| self.last_cut(boss, zero)),
            follows: here.map_or_else(Vec::new, |boss| self.follows(e, boss)),
            down: here.and_then(|boss| self.boss_down(boss)),
        }
    }

    /// When a cast of this boss's was last cut, of those since `from_us` that had something to
    /// show: a cast time, marked ground or a card.
    fn last_cut(&self, boss: u64, from_us: u64) -> Option<u64> {
        self.boss_log
            .iter()
            .filter(|c| c.caster == boss && c.at_us >= from_us)
            .filter_map(|c| Some((c, self.cut_us(c)?)))
            .filter(|(c, _)| c.cast_ms > 0 || c.lands_ms > 0 || self.mechanics.is_cue(c.skill))
            .map(|(_, at)| at)
            .max()
    }

    /// The boss is staggered now: until its gauge is back, or for want of that a moment after
    /// it should be.
    fn boss_down(&self, boss: u64) -> Option<BossDown> {
        let since_us = *self.staggered_at.get(&boss)?;
        let total = self.stagger_length(boss, since_us);
        let ms = |us: u64| u32::try_from(us / 1000).unwrap_or(u32::MAX);
        (self.latest_us < since_us + total + DOWN_LATE_US).then(|| BossDown {
            since_us,
            total_ms: ms(total),
            left_ms: ms((since_us + total).saturating_sub(self.latest_us)),
        })
    }

    /// What the data says this boss casts after its first stagger of a pull, soonest first,
    /// less what it has cast since: nothing once it's staggered again, nor when you joined
    /// late (then it isn't known to be the first).
    fn follows(&self, e: &Encounter, boss: u64) -> Vec<BossFollow> {
        let Some(start) = self.boss_start(e, boss) else { return Vec::new() };
        let mut staggers = e.staggers.spans().filter(|s| s.target == boss && s.to_us.unwrap_or(s.from_us) >= start).map(|s| s.from_us);
        let (Some(broke), None) = (staggers.next(), staggers.next()) else { return Vec::new() };
        if self.hp.tenths_from(boss, start).is_some_and(|hp| hp < JOINED_LATE_BELOW) {
            return Vec::new();
        }
        let Some(kind) = self.registry.mob_type(boss) else { return Vec::new() };
        let cast_since = |skill: u32| self.boss_log.iter().rev().take_while(|c| c.at_us >= broke).any(|c| c.caster == boss && c.skill == skill);
        let mut out: Vec<BossFollow> = self
            .mechanics
            .after_stagger(kind)
            .map(|f| (f.skill, broke + (f.at_s * 1e6) as u64))
            .filter(|(skill, due)| self.latest_us < due + FOLLOW_LATE_US && !cast_since(*skill))
            .map(|(skill, due)| BossFollow { skill, in_s: due.saturating_sub(self.latest_us) as f64 / 1e6 })
            .collect();
        out.sort_by(|a, b| a.in_s.total_cmp(&b.in_s));
        out
    }

    /// A boss's casts under way, the one that comes first before the rest (the newer, at the
    /// same moment). Not just its newest: an instant cast logged 0.1 s later isn't the end of
    /// the one it's casting, nor is its next cast that of the ground still to land. One that was
    /// cut is gone at once, and what it casts from inside a stagger is never what it's casting.
    fn live_casts(&self, boss: u64) -> Vec<LiveBossCast> {
        let now = self.latest_us;
        // (Nothing from before the last kill or wipe.)
        let from = now.saturating_sub(LIVE_CAST_BACK_US).max(self.mechanics_from_us);
        let mut live: Vec<(u64, LiveBossCast)> = Vec::new();
        let mut newer_timed = false;
        for c in self.boss_log.iter().rev().take_while(|c| c.at_us >= from).filter(|c| c.caster == boss && !c.down) {
            let cast_end = c.at_us + u64::from(c.cast_ms) * 1000;
            let lands = c.fired_us.filter(|_| self.cut_us(c).is_none()).map_or(0, |f| f + u64::from(c.lands_ms) * 1000);
            // A boss casts one at a time: a newer one with a cast time means this one's end
            // never came.
            let casting = c.fired_us.is_none() && !c.stopped && cast_end > now && !newer_timed;
            newer_timed |= c.cast_ms > 0;
            let lands_left = lands.saturating_sub(now);
            if casting || lands_left > 0 {
                live.push((
                    if casting { cast_end } else { lands },
                    LiveBossCast {
                        skill: c.skill,
                        skill_name: None,
                        started_us: c.at_us,
                        cast_ms: c.cast_ms,
                        cast_left_ms: if casting { ((cast_end - now) / 1000) as u32 } else { 0 },
                        lands_ms: c.lands_ms,
                        lands_left_ms: (lands_left / 1000) as u32,
                    },
                ));
            }
        }
        // (Newest first already, and this keeps that order among those due together.)
        live.sort_by_key(|(due, _)| *due);
        live.into_iter().map(|(_, c)| c).collect()
    }

    fn is_boss(&self, entity: u64) -> bool {
        match self.registry.mob_type(entity) {
            Some(t) => (self.bosses.contains(&t) || self.learnt_bosses.contains(&t)) && !self.never_bosses.contains(&t),
            None => self.registry.unseen_boss(entity),
        }
    }

    /// The traffic shows that mobs of this type are bosses, whatever the data says (it never
    /// says that a mob is *not* one): one has a stagger gauge or a berserk time, or the game
    /// counted it as a middle boss. In our recordings 23, 8 and 10 types do, every one a boss
    /// in the data. So a dungeon newer than the data has its kills, wipes and casts.
    fn learn_boss(&mut self, kind: u32) {
        if self.bosses.contains(&kind) || self.never_bosses.contains(&kind) || !self.learnt_bosses.insert(kind) {
            return;
        }
        self.new_bosses.push(kind);
        // One in combat already was pulled when it went in.
        for (mob, (in_combat, at)) in &self.combat {
            if *in_combat && self.registry.mob_type(*mob) == Some(kind) {
                self.pulls.insert(*mob, *at);
            }
        }
    }

    fn learn_boss_by(&mut self, mob: u64) {
        if let Some(kind) = self.registry.mob_type(mob) {
            self.learn_boss(kind);
        }
    }

    /// A boss's copy, or a helper marked as a boss: its type is one of theirs, it has shown no
    /// stagger gauge, and another boss among `targets` has. Its damage counts, but it neither
    /// ends a fight nor holds one up.
    fn is_copy(&self, targets: &HashSet<u64>, id: u64) -> bool {
        self.registry.mob_type(id).is_some_and(|t| COPY_TYPES.contains(&t))
            && self.is_boss(id)
            && !self.stagger.contains_key(&id)
            && targets.iter().any(|t| *t != id && self.stagger.contains_key(t) && self.is_boss(*t))
    }

    /// The bosses a fight is about: those it counts, without their copies.
    fn fight_bosses(&self, enc: &Encounter) -> Vec<u64> {
        let targets = self.counted_targets(enc);
        targets.iter().copied().filter(|t| self.is_boss(*t) && !self.is_copy(&targets, *t)).collect()
    }

    /// A boss of the fight out of view counts as dead once another with a stagger gauge, in
    /// the fight since before it left, was hit after that and died: they end together. (Not
    /// one without a gauge, which may be a helper marked as a boss.)
    fn died_unseen(&self, enc: &Encounter, bosses: &[u64], id: u64) -> bool {
        let Some(left) = self.away.get(&id).filter(|a| !a.back).map(|a| a.left_us) else { return false };
        bosses.iter().any(|b| {
            *b != id
                && self.stagger.contains_key(b)
                && self.died.get(b).is_some_and(|d| *d > left)
                && enc.targets.get(b).is_some_and(|t| t.first_us <= left && t.last_us > left)
        })
    }

    /// When the last of the fight's living bosses went out of view, if every one of them has.
    fn all_away(&self, enc: &Encounter) -> Option<u64> {
        if self.away.is_empty() {
            return None;
        }
        let bosses = self.fight_bosses(enc);
        let mut last = None;
        for b in bosses.iter().filter(|b| !self.died.contains_key(b) && !self.died_unseen(enc, &bosses, **b)) {
            let a = self.away.get(b).filter(|a| !a.back)?;
            last = last.max(Some(a.left_us));
        }
        last
    }

    /// An NPC left view alive. A boss of the fight that the game took away (reason 7: none of
    /// 641 came back in our recordings), or that was out of combat as it left, reset: a wipe.
    /// One that only went out of view may come back: the fight waits for it.
    fn on_gone(&mut self, ts_us: u64, entity: u64, reason: u8) {
        let Some(enc) = &self.current else { return };
        let targets = self.counted_targets(enc);
        if !targets.contains(&entity) || !self.is_boss(entity) || self.died.contains_key(&entity) || self.is_copy(&targets, entity) {
            return;
        }
        let first = enc.targets.get(&entity).map_or(0, |t| t.first_us);
        let out = self.combat.get(&entity).is_some_and(|(c, at)| !*c && *at >= first);
        let left = self.away.get(&entity).filter(|a| !a.back).map_or(ts_us, |a| a.left_us);
        if reason == REMOVED_GONE || out {
            self.finish_from(FightEnd::Wipe, ts_us, left);
        } else {
            self.away.insert(entity, Away { left_us: left, back: false });
        }
    }

    /// A sign of a boss that had gone out of view: it's back, and with its HP (now, max) it's
    /// known whether it reset meanwhile. Call before that HP is noted.
    fn seen_again(&mut self, ts_us: u64, entity: u64, hp: Option<(u64, u64)>) {
        let Some(a) = self.away.get_mut(&entity) else { return };
        a.back = true;
        let left = a.left_us;
        let Some((now, max)) = hp else { return };
        self.away.remove(&entity);
        if self.hp.last(entity).is_some_and(|before| now > before + max / RESET_RISE) {
            self.finish_from(FightEnd::Wipe, ts_us, left);
        }
    }

    /// A boss out of view went in or out of combat. Out: it reset out there.
    fn away_combat(&mut self, ts_us: u64, s: &state::CombatState) {
        if !self.away.contains_key(&s.entity) {
            return;
        }
        match self.current.as_ref().and_then(|enc| self.all_away(enc)) {
            Some(left) if !s.in_combat => self.finish_from(FightEnd::Wipe, ts_us, left),
            _ => self.seen_again(ts_us, s.entity, None),
        }
    }

    /// A mob spawned: a boss of the fight back in view, or a sign that it won't be (its ID is
    /// another mob's now, or another of its kind is up, as Silver Blade Rotan's next try).
    fn on_mob_spawn(&mut self, ts_us: u64, payload: &[u8]) {
        let Some((mob, kind)) = crate::entities::parse_mob_spawn(payload) else { return };
        let was = self.registry.mob_type(mob);
        if self.away.contains_key(&mob) && was.is_none_or(|t| t == kind) {
            self.seen_again(ts_us, mob, hp::parse_spawn_hp(payload).map(|(_, now, max)| (now, max)));
            return;
        }
        if self.away.contains_key(&mob) || self.away.keys().any(|a| self.registry.mob_type(*a) == Some(kind)) {
            match self.current.as_ref().and_then(|enc| self.all_away(enc)) {
                Some(left) => self.finish_from(FightEnd::Wipe, ts_us, left),
                None => {
                    self.away.remove(&mob);
                }
            }
        }
        // Another mob has the ID now: the gauge it had isn't this one's.
        if was.is_some_and(|t| t != kind) {
            self.stagger.remove(&mob);
            self.staggered_at.remove(&mob);
        }
    }

    /// Ends the fight as a wipe when its bosses went out of view too long ago.
    fn end_if_lost(&mut self, now_us: u64) {
        let Some(left) = self.current.as_ref().and_then(|enc| self.all_away(enc)) else { return };
        if now_us.saturating_sub(left) >= AWAY_US {
            self.finish_from(FightEnd::Wipe, now_us, left);
        }
    }

    /// A hit on `target` leaves the fight's bosses behind: it's a boss the fight hasn't got
    /// (no copy), and every one it has is out of view. When the last of them left, then.
    fn left_for(&self, target: u64) -> Option<u64> {
        let enc = self.current.as_ref()?;
        let left = self.all_away(enc)?;
        let targets = self.counted_targets(enc);
        (self.is_boss(target) && !targets.contains(&target) && !self.is_copy(&targets, target)).then_some(left)
    }

    /// Something died: a player's death goes in the fight's recap, and it may end the fight.
    fn on_death(&mut self, ts_us: u64, d: Death) {
        let me = self.registry.self_id();
        let by_you = me.is_some() && d.killer.map(|k| self.registry.credited(k)) == me;
        let killer = d.killer_name.clone().or_else(|| d.killer.map(|k| self.registry.label(k)));
        self.pvp.death(ts_us, d.entity, me == Some(d.entity), by_you, killer);
        self.died.insert(d.entity, ts_us);
        self.directions.forget(|t| t == d.entity);
        // Old deaths go, but not those of the fight's own targets: its bosses can die minutes
        // apart, and it's a kill once all of them are dead.
        let current = &self.current;
        self.died.retain(|id, at| ts_us.saturating_sub(*at) < DEATHS_KEPT_US || current.as_ref().is_some_and(|e| e.targets.contains_key(id)));
        // Players the game has named (an unnamed "player" may be a mob we missed the spawn of).
        let named = self.registry.is_self(d.entity) || self.registry.player_name(d.entity).is_some();
        // What's on them now: taken off right after this (see `deathfeed`).
        let effects = if named || self.registry.in_party(d.entity) {
            crate::deathfeed::effects_at_death(self.effects.active_on(d.entity), ts_us, |id| self.is_known_player(id))
        } else {
            Vec::new()
        };
        if named {
            let note = self.current.as_ref().map(|enc| DeathNote {
                place: self.place_from_boss(enc, d.entity, ts_us),
                mechanic: self.mechanics(ts_us).into_iter().find(|a| !a.after).map(|a| a.what),
                effects: effects.clone(),
            });
            if let (Some(enc), Some(note)) = (self.current.as_mut(), note) {
                enc.death_notes.insert((ts_us, d.entity), note);
                enc.deaths.push((ts_us, d.clone()));
            }
        }
        // You and your party, for the death popup: with a fight on or not. Its recap is
        // built now, from the fight on now: by the time the popup asks, the fight may have
        // ended and another begun, or the meter been started over (and a party member the
        // game never named isn't in the fight's deaths).
        if self.registry.in_party(d.entity) {
            let view = self.current.as_ref().map(|enc| DeathView { effects: effects.clone(), ..self.death_view(enc, ts_us, &d) });
            // Their last HP above 0 (the 0 comes with the killing hit, or by itself).
            let hp_last = self.hp.entities.get(&d.entity).and_then(|h| h.samples.iter().rev().find(|(t, v)| *t <= ts_us && *v > 0).map(|(_, v)| *v));
            self.death_feed.push(crate::deathfeed::LiveDeath { seq: 0, at_us: ts_us, death: d, effects, view, hp_last });
        }
        if named {
            return;
        }
        self.check_end(ts_us);
    }

    /// The game says a boss of this type was killed: in case its own death was missed (it
    /// died out of view), it counts as dead for ending the fight.
    fn on_boss_killed(&mut self, ts_us: u64, kind: u32) {
        let Some(enc) = &self.current else { return };
        let killed: Vec<u64> =
            enc.targets.keys().copied().filter(|t| self.registry.mob_type(*t) == Some(kind)).collect();
        for t in killed {
            self.died.entry(t).or_insert(ts_us);
            self.directions.forget(|hit| hit == t);
        }
        self.check_end(ts_us);
    }

    /// Whether you and your party in this fight have all left combat since it started:
    /// None until the game has said for at least one of you.
    fn party_out_of_combat(&self, enc: &Encounter) -> Option<bool> {
        let start = enc.start_us();
        let mut known = false;
        for id in enc.attackers.iter().copied().chain(self.registry.self_id()) {
            if !self.registry.in_party(id) {
                continue;
            }
            match self.combat.get(&id) {
                Some((true, _)) => return Some(false),
                Some((false, at)) if *at >= start => known = true,
                _ => {}
            }
        }
        known.then_some(true)
    }

    /// A boss of the fight is alive.
    fn boss_alive(&self, enc: &Encounter) -> bool {
        let bosses = self.fight_bosses(enc);
        bosses.iter().any(|t| !self.died.contains_key(t) && !self.died_unseen(enc, &bosses, *t))
    }

    /// Ends the fight when the game says it's over, as Questlog does: its bosses died; or
    /// every target is dead or out of combat (a boss out of combat alive: a wipe); or, with
    /// no boss, you and your party left combat. In a boss fight the party leaving combat
    /// counts for nothing: in Fire Temple everyone leaves at Kromede's Desire's phase
    /// changes while it stays in.
    fn check_end(&mut self, ts_us: u64) {
        let Some(enc) = &self.current else { return };
        let targets = self.counted_targets(enc);
        let first = |t: &u64| enc.targets.get(t).map_or(u64::MAX, |l| l.first_us);
        let dead = |t: &u64| self.died.get(t).is_some_and(|d| *d >= first(t));
        let out = |t: &u64| self.combat.get(t).is_some_and(|(c, at)| !*c && *at >= first(t));
        let bosses = self.fight_bosses(enc);
        let party = self.party_out_of_combat(enc);
        // Whether the game has ever said if any of you is in combat (Questlog goes by the
        // mobs alone only then; watching others fight, you're known to be out).
        let unknown = !enc
            .attackers
            .iter()
            .copied()
            .chain(self.registry.self_id())
            .any(|id| self.registry.in_party(id) && self.combat.contains_key(&id));
        // (A boss's copy still up holds nothing up.)
        let settled = !targets.is_empty() && targets.iter().all(|t| dead(t) || out(t) || self.is_copy(&targets, *t));
        let all_dead = targets.iter().all(dead);
        let end = if !bosses.is_empty() && bosses.iter().all(|b| dead(b) || self.died_unseen(enc, &bosses, *b)) {
            Some(FightEnd::Kill)
        } else if !bosses.is_empty() {
            settled.then_some(FightEnd::Wipe)
        } else if party == Some(true) || (unknown && settled) {
            Some(if all_dead { FightEnd::Kill } else { FightEnd::Idle })
        } else {
            None
        };
        if let Some(end) = end {
            self.finish(end, ts_us);
        }
    }

    /// A boss in the fight that took damage is back to full HP: it reset.
    fn boss_reset(&self, entity: u64, hp: u64) -> bool {
        let Some(enc) = &self.current else { return false };
        let max = self.hp.max(entity);
        max.is_some_and(|m| hp >= m)
            && self.is_boss(entity)
            && !self.died.contains_key(&entity)
            && enc.targets.get(&entity).is_some_and(|t| t.total > 0)
            && self.fight_bosses(enc).contains(&entity)
    }

    fn finish(&mut self, end: FightEnd, now_us: u64) {
        self.finish_from(end, now_us, now_us);
    }

    /// Ends the fight now, `over_us` being when it was really over: a wipe told only after its
    /// boss had been out of view for a while was one as the boss left. What counts from the
    /// wipe (the hits that still land on the boss, the warnings of the fight before) counts
    /// from then, or the next try's first hits would be taken for late ones. And what you hit
    /// since is no part of it: it's the fight going on now, unless that's over too.
    fn finish_from(&mut self, end: FightEnd, now_us: u64, over_us: u64) {
        let rest = if over_us < now_us { self.fought_since(over_us) } else { None };
        let Some(enc) = self.current.as_mut() else { return };
        enc.end = Some(end);
        enc.pulls = Some(enc.targets.keys().filter_map(|t| Some((*t, *self.pulls.get(t)?))).collect());
        let Some(enc) = &self.current else { return };
        self.last_saved = None;
        if let Some(view) = self.view(enc, false) {
            self.last_saved = Some(SavedFight {
                end_us: view.end_us,
                scope: self.scope,
                berserk_us: view.berserk_us,
                berserk_corrected: view.berserk_corrected,
            });
            self.finished.push(FinishedFight {
                view,
                self_name: self.registry.self_name().map(str::to_string),
                analysis: self.analyse(enc, false, now_us),
                replaces: None,
            });
        }
        if matches!(end, FightEnd::Kill | FightEnd::Wipe) && self.counted_targets(enc).into_iter().any(|t| self.is_boss(t)) {
            self.mechanics_from_us = over_us;
            self.mechanics.fight_over();
        }
        if matches!(end, FightEnd::Kill | FightEnd::Wipe) {
            // After a kill only the boss's copies still up: what lands on one as the boss dies
            // is no fight of its own.
            let targets = self.counted_targets(enc);
            let late: Vec<u64> = targets
                .iter()
                .copied()
                .filter(|t| if end == FightEnd::Wipe { self.is_boss(*t) } else { !self.died.contains_key(t) && self.is_copy(&targets, *t) })
                .collect();
            if end == FightEnd::Wipe {
                // That pull is over: the next try has its own.
                self.pulls.retain(|b, _| !late.contains(b));
            }
            self.wiped.retain(|_, at| now_us.saturating_sub(*at) < AFTER_WIPE_TICK_US);
            self.wiped.extend(late.into_iter().map(|b| (b, over_us)));
        }
        self.away.clear();
        self.last = self.current.take();
        self.completed += 1;
        // (Each a fight that went idle where there was a lull, as any other.)
        let mut going_on = rest;
        while let Some(mut enc) = going_on {
            let next = enc.lull(self.idle_timeout_us).and_then(|at| enc.split_after(at, &HashSet::new()));
            let idle = next.is_some() || now_us.saturating_sub(enc.last_activity_us) > self.idle_timeout_us;
            self.current = Some(enc);
            self.check_end(now_us);
            if idle && self.current.is_some() {
                self.finish(FightEnd::Idle, now_us);
            }
            going_on = next;
        }
    }

    /// Takes what was fought since the fight's bosses left, at `left_us`, out of it: a fight
    /// of its own, when any of it counts.
    fn fought_since(&mut self, left_us: u64) -> Option<Encounter> {
        let enc = self.current.as_ref()?;
        let bosses: HashSet<u64> =
            enc.targets.iter().filter(|(id, t)| t.first_us <= left_us && self.is_boss(**id)).map(|(id, _)| *id).collect();
        let counts = enc.hits.iter().any(|(h, _)| {
            h.ts_us > left_us && !bosses.contains(&h.target) && self.counts(enc, h.target) && self.shown(enc, h.by)
        });
        // (The bosses were hit before they left, so there's a fight left without it.)
        if !counts {
            return None;
        }
        self.current.as_mut()?.split_after(left_us, &bosses)
    }

    /// Ends the current encounter now, as if it had gone idle: it goes to the finished
    /// fights and stays on show, and the next hit starts a new one.
    pub fn end_fight(&mut self, now_us: u64) {
        self.finish(FightEnd::Manual, now_us);
    }

    /// Names players we were told about earlier (e.g. before the meter restarted, in the
    /// same login). Names the game sends always win over these.
    pub fn remember_names(&mut self, names: impl IntoIterator<Item = (u64, String)>) {
        for (id, name) in names {
            self.registry.remember(id, name);
        }
    }

    /// Clears the display; the next hit starts a fresh encounter.
    /// Which summons left view stays known (see [`crate::summons::Summons::gone`]): their
    /// IDs still mean what they did.
    pub fn reset(&mut self) {
        self.current = None;
        self.last = None;
        self.last_saved = None;
        self.lookback.clear();
        self.away.clear();
    }

    pub fn snapshot(&self) -> Snapshot {
        self.snapshot_with(true)
    }

    /// The meter without the fight's long lists (see [`Glance`]).
    pub fn glance(&self) -> Glance {
        let mut snapshot = self.snapshot_with(false);
        let (mut fallen, mut boss_casts, mut boss_moves) = (Vec::new(), CastCounts::default(), Vec::new());
        if let (Some(view), Some(e)) = (snapshot.encounter.as_mut(), self.current.as_ref().or(self.last.as_ref())) {
            fallen = e.deaths.iter().map(|(_, d)| d.entity).filter(|id| self.shown(e, *id)).collect();
            let casts = std::mem::take(&mut view.boss_casts);
            boss_casts = CastCounts::of(&casts);
            if let Some(boss) = view.target_type.filter(|_| view.active) {
                boss_moves = casts.iter().filter(|c| c.boss_type == Some(boss)).map(BossMove::from).collect();
            }
        }
        Glance { snapshot, fallen, boss_casts, boss_moves }
    }

    fn snapshot_with(&self, recaps: bool) -> Snapshot {
        let (enc, active) = match (&self.current, &self.last) {
            (Some(e), _) => (Some(e), true),
            (None, Some(e)) => (Some(e), false),
            (None, None) => (None, false),
        };
        Snapshot {
            self_name: self.registry.self_name().map(str::to_string),
            self_id: self.registry.self_id(),
            scope: self.scope,
            party_size: self.registry.party().len(),
            party: self.party_view(),
            target: self.target_view(),
            in_combat: self.current.is_some()
                || self.registry.self_id().is_some_and(|me| self.combat.get(&me).is_some_and(|(c, _)| *c)),
            encounter: enc.and_then(|e| self.view_capped(e, active, Some(MAX_SKILLS_PER_ROW), recaps)),
            encounters_completed: self.completed,
        }
    }

    /// Your party as frames: each member with their HP and MP (from the party's own
    /// updates, else their `0x8d00`), and how long ago it was sent.
    pub fn party_frames(&self) -> Vec<PartyFrame> {
        let me = self.registry.self_id();
        self.party_view()
            .into_iter()
            .map(|view| {
                let entity = if view.is_self { me } else { self.registry.entity_named(&view.member.name) };
                let sent = entity.and_then(|e| self.party_vitals.get(&e));
                let mut f = PartyFrame { view, hp: None, hp_max: None, mp: None, mp_max: None, age_ms: None, entity, shield: None };
                if let Some((v, at)) = sent {
                    (f.hp, f.hp_max, f.mp, f.mp_max) = (Some(v.hp), Some(v.hp_max), Some(v.mp), Some(v.mp_max));
                    f.age_ms = Some(self.latest_us.saturating_sub(*at) / 1000);
                }
                // Newer HP from 0x8d00 (sent as it changes, for anyone in view).
                if let Some(e) = entity {
                    if let Some(hp) = self.hp.last(e) {
                        f.hp = Some(hp);
                        f.hp_max = f.hp_max.or(self.hp.max(e));
                    }
                }
                if f.view.is_self {
                    let (mp, mp_max, _) = self.self_mp;
                    f.mp = mp.or(f.mp);
                    f.mp_max = mp_max.or(f.mp_max);
                }
                f
            })
            .collect()
    }

    /// Your party with what we know of each member's class.
    fn party_view(&self) -> Vec<PartyView> {
        let me = self.registry.self_name();
        self.registry
            .party()
            .iter()
            .map(|m| {
                let entity = self.registry.entity_named(&m.name);
                let is_self = me == Some(m.name.as_str());
                PartyView {
                    member: m.clone(),
                    is_self,
                    in_party: !is_self,
                    class_code: m.roster_class.or_else(|| entity.and_then(|id| self.classes.get(&id).copied())),
                }
            })
            .collect()
    }

    fn is_player(&self, id: u64, skill: u32) -> bool {
        let r = &self.registry;
        r.is_self(id)
            || r.player_name(id).is_some()
            || (r.mob_type(id).is_none() && skill >= PLAYER_SKILL_MIN)
    }

    /// A hit by a known mob that is a summon whose owner isn't known yet.
    fn unowned_summon(&self, id: u64, skill: u32) -> bool {
        self.registry.owner_of(id).is_none() && self.registry.mob_type(id).is_some_and(|t| self.summons.unowned_summon_hit(t, skill))
    }

    /// Summons whose spawn named their owner by name and whose owner can be told at `ts_us`:
    /// each is theirs from then on, and what was kept under its ID is theirs (see
    /// [`Meter::summon_found`]).
    fn name_owners(&mut self, ts_us: u64) {
        if !self.summons.waiting_for_names() {
            return;
        }
        let found: Vec<(u64, u64)> = self.summons.named_owners(ts_us).filter_map(|n| Some((n.id, self.owner_by_name(n)?))).collect();
        for (id, owner) in found {
            self.summons.owner_named(id);
            if let Some(Change::SummonSeen { id, owner }) = self.registry.set_owner(id, owner) {
                self.summon_found(id, owner);
            }
        }
    }

    /// The player a summon's spawn names as its owner: the one player (or you) of that name
    /// seen on this map whose spawn fits it (see [`name_fit`]: the 6 bytes after the name,
    /// the legion), in view now. Not when another player of that name seen on this map may
    /// be it too (their spawn fits, or can't be told from it), nor when the one left only
    /// may be. You fit by your class and server instead (see [`Meter::your_name_fit`]). A
    /// server known for the one left (yours, a party member's) that isn't the legion's only
    /// refuses them: it never picks one of two.
    fn owner_by_name(&self, n: &OwnerByName) -> Option<u64> {
        let r = &self.registry;
        let mut fits = r
            .players_named(&n.name)
            .filter(|id| r.is_self(*id) || self.summons.on_map(*id))
            .map(|id| (id, if r.is_self(id) { self.your_name_fit(n) } else { name_fit(n, r.spawn_tail(id)) }))
            .filter(|(_, fit)| *fit != NameFit::No);
        let (owner, fit) = fits.next()?;
        if fits.next().is_some() || fit != NameFit::Yes {
            return None;
        }
        if matches!((n.server, r.server_of(owner)), (Some(a), Some(b)) if a != b) {
            return None;
        }
        (r.is_self(owner) || self.summons.in_view_now(owner)).then_some(owner)
    }

    /// Your entry in the roster (see [`Registry::your_entry`]: the one of your name), but
    /// not one whose class isn't yours when both are known: a party-finder post's roster
    /// is taken as yours by your name alone, and may list another of your name instead.
    fn your_entry(&self) -> Option<&PartyMember> {
        let mine = self.your_class();
        self.registry.your_entry().filter(|m| !matches!((mine, m.roster_class), (Some(a), Some(b)) if a != b))
    }

    /// Your server: your spawn's, else your entry's in the roster (see
    /// [`Meter::your_entry`]).
    fn your_server(&self) -> Option<u16> {
        self.registry.self_server().or_else(|| self.your_entry().map(|m| m.server))
    }

    /// How you fit a summon's spawn that names its owner by your name (your own spawn has
    /// no bytes after your name to match, see [`name_fit`]): by your class (see
    /// [`Meter::your_class`], else your entry in a group's roster, see
    /// [`Meter::your_entry`]) and, when it names a legion, your server (see
    /// [`Meter::your_server`]). Yes only when your class is known and is the one its class
    /// byte reads as, and a legion's server, when it names one, is yours. No when its class
    /// byte reads as another class, or it names a legion on another server than yours: a
    /// name is one character's on a server, so it's a namesake's, and you don't stand in
    /// their way. Maybe otherwise (your class not known yet, a class byte that reads as
    /// none, your server not known): it's never yours then, and waits on.
    /// Started mid-map, the meter may know your name from a kill alone and not the players
    /// in view: a stranger of your name would have been you.
    pub fn your_name_fit(&self, n: &OwnerByName) -> NameFit {
        let rostered = || self.your_entry().and_then(|m| m.roster_class);
        let Some(mine) = self.your_class().or_else(rostered) else { return NameFit::Maybe };
        match n.class_code {
            Some(its) if its != mine => NameFit::No,
            Some(_) => match (n.server, self.your_server()) {
                (None, _) => NameFit::Yes,
                (Some(its), Some(yours)) if its == yours => NameFit::Yes,
                (Some(_), Some(_)) => NameFit::No,
                (Some(_), None) => NameFit::Maybe,
            },
            None => NameFit::Maybe,
        }
    }

    /// `id` is `owner`'s summon (its spawn says so, or its echo on them): what was kept
    /// under its own ID since that ID last left view counts for the owner now, in the
    /// fights and in the lookback, as if the owner had been known when it landed. When the
    /// last fight changes, it's given again to replace what was saved of it.
    fn summon_found(&mut self, id: u64, owner: u64) {
        // Its type is a summon's only if its own spawn said so: one that couldn't be read
        // leaves its ID's earlier life's (an enemy's) in the registry.
        if let Some(t) = self.registry.spawn_type(id) {
            self.summons.learn(t);
        }
        let Some(since) = self.summons.owner_found(id) else { return };
        self.crit_log.rekey(id, owner);
        // A summon's hit makes its target its owner's, as a hit of theirs would.
        let me = self.registry.self_id();
        let party = self.registry.in_party(owner);
        let engage = me == Some(owner) || self.scope == Scope::Everyone || (self.scope == Scope::Party && party);
        let mut corrected = false;
        for is_last in [false, true] {
            let Some(mut enc) = (if is_last { self.last.take() } else { self.current.take() }) else { continue };
            let counted = self.counted_targets(&enc);
            let (moved, changed) = enc.rekey(id, owner, since);
            if !moved.is_empty() {
                if engage {
                    // Not a boss that had just wiped you, or a corpse, that the fight doesn't
                    // count already: a hit of the owner's own there wouldn't have made it theirs
                    // either (see `on_damage`).
                    let fresh: HashSet<u64> =
                        moved.iter().filter(|(t, ts, dot)| counted.contains(t) || self.may_engage(*t, *ts, *dot)).map(|(t, _, _)| *t).collect();
                    enc.engaged.extend(fresh);
                }
                if party {
                    enc.party.insert(owner);
                }
            }
            corrected |= is_last && changed;
            if is_last {
                self.last = Some(enc);
            } else {
                self.current = Some(enc);
            }
        }
        for h in self.lookback.iter_mut().filter(|h| h.by == id && h.ts_us >= since) {
            h.by = owner;
        }
        self.lookback.retain(|h| !(h.target == id && h.by == owner && h.ts_us >= since));
        if corrected {
            self.save_again();
        }
    }

    /// A summon's hit on `target` at `ts_us` may make it its owner's: it isn't a corpse then,
    /// nor a boss that had just wiped you (the guards [`Meter::on_damage`] puts on a hit).
    fn may_engage(&self, target: u64, ts_us: u64, dot: bool) -> bool {
        let within = |at: Option<&u64>, span: u64| at.is_some_and(|at| ts_us >= *at && ts_us - at < span);
        let after_wipe = if dot { AFTER_WIPE_TICK_US } else { AFTER_WIPE_HIT_US };
        !within(self.died.get(&target), AFTER_DEATH_US) && !within(self.wiped.get(&target), after_wipe)
    }

    /// The last fight changed after it was given to be saved: it's given again, as it was
    /// saved (its scope and enrage time) but for what changed, to replace that.
    fn save_again(&mut self) {
        let Some(saved) = self.last_saved else { return };
        let scope = std::mem::replace(&mut self.scope, saved.scope);
        let fight = self.last.as_ref().and_then(|enc| Some((self.view(enc, false)?, self.analyse(enc, false, 0))));
        self.scope = scope;
        let Some((mut view, mut analysis)) = fight else { return };
        for v in std::iter::once(&mut view).chain(analysis.as_mut().map(|a| &mut a.view)) {
            (v.berserk_us, v.berserk_corrected) = (saved.berserk_us, saved.berserk_corrected);
        }
        self.finished.push(FinishedFight {
            view,
            self_name: self.registry.self_name().map(str::to_string),
            analysis,
            replaces: Some(saved.end_us),
        });
    }

    /// Changes whenever the fight shown by [`Meter::analysis`] does: (fights finished, hits
    /// in the current or last fight).
    pub fn analysis_stamp(&self) -> (u32, usize) {
        let events = self
            .current
            .as_ref()
            .or(self.last.as_ref())
            .map_or(0, |e| e.hits.len() + e.heals.len() + e.taken.len());
        (self.completed, events)
    }

    /// The current fight (or the last one) in full, for the analysis window.
    pub fn analysis(&self, now_us: u64) -> Option<Analysis> {
        let (enc, active) = match (&self.current, &self.last) {
            (Some(e), _) => (e, true),
            (None, Some(e)) => (e, false),
            (None, None) => return None,
        };
        self.analyse(enc, active, now_us)
    }

    fn analyse(&self, e: &Encounter, active: bool, now_us: u64) -> Option<Analysis> {
        let view = self.view_capped(e, active, None, true)?;
        let start = view.start_us;
        let end = if active { now_us.max(view.end_us) } else { view.end_us };
        let ms = |us: u64| (us.saturating_sub(start) / 1000).min(u64::from(u32::MAX)) as u32;
        let counted = self.counted_targets(e);
        let players: HashSet<u64> = view.players.iter().map(|p| p.id).collect();

        let hits: Vec<TimelineHit> = e
            .hits
            .iter()
            .filter(|(h, _)| counted.contains(&h.target) && players.contains(&h.by))
            .map(|(h, first)| {
                let mut flags = 0;
                for (on, bit) in [
                    (h.crit, TimelineHit::CRIT),
                    (h.position == Position::Back, TimelineHit::BACK),
                    (h.position == Position::Front, TimelineHit::FRONT),
                    (h.perfect, TimelineHit::PERFECT),
                    (h.double, TimelineHit::DOUBLE),
                    (h.is_dot, TimelineHit::DOT),
                    (*first, TimelineHit::FIRST),
                    (h.reflected, TimelineHit::REFLECTED),
                ] {
                    if on {
                        flags |= bit;
                    }
                }
                TimelineHit {
                    t: ms(h.ts_us),
                    player: h.by,
                    target: h.target,
                    skill: h.skill,
                    cast: h.cast_id,
                    damage: h.damage,
                    flags,
                    n: h.hit_count.min(255) as u8,
                    parried: h.parried,
                }
            })
            .collect();

        // Heals by the healers shown, and hits on the players shown as taking damage.
        let healers: HashSet<u64> = view.healing.iter().map(|p| p.id).collect();
        let takers: HashSet<u64> = view.taken.iter().map(|p| p.id).collect();
        let flow = |h: &Hit| TimelineHit {
            t: ms(h.ts_us),
            player: h.attacker,
            target: h.target,
            skill: h.skill,
            cast: 0,
            damage: h.damage,
            flags: if h.reflected { TimelineHit::REFLECTED } else { 0 },
            n: 1,
            parried: false,
        };
        let heals: Vec<TimelineHit> = e.heals.iter().filter(|h| healers.contains(&h.attacker)).map(flow).collect();
        let taken: Vec<TimelineHit> = e.taken.iter().filter(|h| takers.contains(&h.target)).map(flow).collect();

        // Healers who dealt no damage too: the party's buff uptime has a column for them.
        let involved: HashSet<u64> = players.iter().chain(&healers).chain(counted.iter()).copied().collect();
        let effects: Vec<TimelineEffect> = self
            .effects
            .spans(start, end)
            .into_iter()
            .filter(|s| involved.contains(&s.target))
            .map(|s| TimelineEffect {
                start: ms(s.start_us),
                end: ms(s.end_us.unwrap_or(end).min(end)),
                before: s.start_us < start,
                open: s.end_us.is_none_or(|e| e > end),
                target: s.target,
                source: s.source,
                skill: s.skill,
                effect: s.effect,
                duration_ms: s.duration_ms,
            })
            .collect();

        let mut names = BTreeMap::new();
        let mut mob_types = BTreeMap::new();
        let mentioned = involved
            .iter()
            .chain(effects.iter().map(|e| &e.source))
            .chain(heals.iter().chain(taken.iter()).flat_map(|h| [&h.player, &h.target]));
        for id in mentioned {
            names.insert(*id, self.registry.label(*id));
            if let Some(t) = self.registry.mob_type(*id) {
                mob_types.insert(*id, t);
            }
        }
        let mut target_hp: Vec<TargetHp> = counted.iter().filter_map(|id| self.hp.during(*id, start, end)).collect();
        target_hp.sort_by_key(|h| h.target);
        // The counted targets' staggers, each no longer than a stagger lasts (should its
        // end be missed), and the crowd control they resisted from the players shown. One
        // over before the first counted hit isn't the fight's; one begun before it starts at 0.
        let staggers = e
            .staggers
            .spans()
            .filter(|s| counted.contains(&s.target))
            .filter_map(|s| {
                let to = s.to_us.unwrap_or(end).min(s.latest_end()).min(end.max(s.from_us));
                (to >= start).then(|| StaggerSpan { target: s.target, start: ms(s.from_us), end: ms(to) })
            })
            .collect();
        let mut resisted: Vec<ResistedCc> = e
            .targets
            .iter()
            .filter(|(id, _)| counted.contains(id))
            .flat_map(|(target, t)| {
                t.players.iter().filter(|(by, _)| players.contains(by)).flat_map(move |(by, p)| {
                    p.skills.iter().filter(|(_, s)| s.outcomes.cc_resisted > 0).map(move |(skill, s)| ResistedCc {
                        player: *by,
                        target: *target,
                        skill: *skill,
                        n: s.outcomes.cc_resisted,
                    })
                })
            })
            .collect();
        resisted.sort_by_key(|r| (r.target, r.player, r.skill));
        // The shown players' skills that crit on every hit, by all the meter has seen.
        let (sure_crits, maybe_crits) = self.crit_log.of(&players);
        let presses = self.cast_log.presses(start, end, self.registry.self_id(), |id| players.contains(&id) || healers.contains(&id), self.cooldowns.known());
        Some(Analysis {
            view,
            hits,
            effects,
            names,
            mob_types,
            target_hp,
            heals,
            taken,
            hold: Some(HoldLog { staggers, resisted, sure_crits, maybe_crits }),
            presses,
        })
    }

    /// Whether a fight counts a target: one you engaged, or any in Everyone scope.
    fn counts(&self, e: &Encounter, target: u64) -> bool {
        self.scope == Scope::Everyone || self.registry.self_id().is_none() || e.engaged.contains(&target)
    }

    /// The targets a fight counts.
    fn counted_targets(&self, e: &Encounter) -> HashSet<u64> {
        e.targets.keys().filter(|id| self.counts(e, **id)).copied().collect()
    }

    fn view(&self, e: &Encounter, active: bool) -> Option<EncounterView> {
        self.view_capped(e, active, Some(MAX_SKILLS_PER_ROW), true)
    }

    /// Whose damage counts in a fight: yours in mine scope, your party's in party scope
    /// (just yours when on your own), everyone's in everyone scope or before we know who
    /// we are.
    fn shown(&self, e: &Encounter, id: u64) -> bool {
        let me = self.registry.self_id();
        match self.scope {
            _ if me.is_none() => true,
            Scope::Mine => me == Some(id),
            Scope::Party => self.of_party(e, id),
            Scope::Everyone => true,
        }
    }

    /// You, or a player in your party now, or in it when they did something in this fight.
    fn of_party(&self, e: &Encounter, id: u64) -> bool {
        self.registry.in_party(id) || e.party.contains(&id)
    }

    /// The damage of each player who counts on the fight's counted targets, and the fight's
    /// span: from the first to the last counted hit, so time someone else spent on the
    /// target before you arrived doesn't lower your DPS. None with no counted hit.
    fn damage_by_player(&self, e: &Encounter, counted: &HashSet<u64>) -> Option<(HashMap<u64, PlayerStats>, u64, u64)> {
        let mut per_player: HashMap<u64, PlayerStats> = HashMap::new();
        for (_, t) in e.targets.iter().filter(|(id, _)| counted.contains(id)) {
            // By who each hit counted for when it landed: a summon's are its owner's.
            for (by, p) in &t.players {
                if self.shown(e, *by) {
                    per_player.entry(*by).or_default().merge(p);
                }
            }
        }
        let (first, last) = per_player.values().filter_map(|p| p.span).reduce(|a, b| widen(Some(a), b))?;
        Some((per_player, first, last))
    }

    /// Your DPS in the fight shown (the live one, else the last): the same figure as your
    /// own row in [`Meter::snapshot`], and None when you have no row. Only sums, none of
    /// the row's skills: the target frame and the combat text ask several times a second.
    pub fn my_dps(&self) -> Option<f64> {
        let e = self.current.as_ref().or(self.last.as_ref())?;
        let me = self.registry.self_id()?;
        // As `damage_by_player` counts: your damage, over the time from the first to the
        // last counted hit of everyone shown.
        let (mut mine, mut span) = (None, None);
        for (_, t) in e.targets.iter().filter(|(id, _)| self.counts(e, **id)) {
            for (by, p) in t.players.iter().filter(|(by, _)| self.shown(e, **by)) {
                if let Some(s) = p.span {
                    span = Some(widen(span, s));
                }
                if *by == me {
                    mine = Some(mine.unwrap_or(0) + p.damage);
                }
            }
        }
        let (first, last) = span?;
        mine.map(|damage: u64| damage as f64 / ((last - first) as f64 / 1e6).max(1.0))
    }

    /// Your target, or the live fight's (for the meter's target line).
    pub fn target(&self) -> Option<TargetView> {
        self.target_view()
    }

    /// Your target ([`Snapshot::target`]) and your DPS ([`Meter::my_dps`]), without the
    /// rest of the snapshot: the target frame asks several times a second.
    pub fn target_and_dps(&self) -> (Option<TargetView>, Option<f64>) {
        (self.target_view(), self.my_dps())
    }

    /// The summary of a fight; each player's skill list is cut to `skill_cap` if given, and
    /// the deaths are left out without `recaps`.
    fn view_capped(&self, e: &Encounter, active: bool, skill_cap: Option<usize>, recaps: bool) -> Option<EncounterView> {
        let counted_ids = self.counted_targets(e);
        let counted: Vec<(&u64, &TargetLog)> = e.targets.iter().filter(|(id, _)| counted_ids.contains(id)).collect();
        if counted.is_empty() {
            return None;
        }

        let me = self.registry.self_id();
        let shown = |id: u64| self.shown(e, id);
        let (per_player, first, last) = self.damage_by_player(e, &counted_ids)?;
        let duration_s = ((last - first) as f64 / 1e6).max(1.0);
        let total: u64 = per_player.values().map(|p| p.damage).sum();

        let mut players: Vec<PlayerRow> = per_player
            .iter()
            .map(|(id, p)| self.row(*id, p, total, duration_s, skill_cap))
            .collect();
        players.sort_by(|a, b| b.damage.cmp(&a.damage).then(a.id.cmp(&b.id)));

        let main_target = counted
            .iter()
            .max_by_key(|(id, t)| (t.total, std::cmp::Reverse(**id)))
            .map(|(id, _)| **id);
        let boss = self.boss_timeline(e, &counted_ids, main_target, active);

        // Healing and damage taken for the people whose damage counts: in everyone scope,
        // everyone dealing damage here, and anyone healing them.
        let everyone = self.scope == Scope::Everyone || me.is_none();
        let in_fight = |id: u64| everyone || per_player.contains_key(&id) || self.registry.is_self(id);
        let (mut healing, total_healing) = self.flow_rows(
            e.heals
                .iter()
                .filter(|h| shown(h.attacker) && (in_fight(h.attacker) || in_fight(h.target))),
            |h| h.attacker,
            &per_player,
            duration_s,
            skill_cap,
        );
        let (mut taken, total_taken) = self.flow_rows(
            e.taken.iter().filter(|h| shown(h.target) && in_fight(h.target)),
            |h| h.target,
            &per_player,
            duration_s,
            skill_cap,
        );
        // Which mob used each skill that hit them (for naming skills the data doesn't).
        for row in &mut taken {
            for s in &mut row.skills {
                s.source_type = e
                    .taken
                    .iter()
                    .find(|h| h.target == row.id && h.skill == s.skill)
                    .and_then(|h| self.registry.mob_type(h.attacker));
            }
        }
        // In every scope, whoever else is there: which rows are your party's.
        for row in players.iter_mut().chain(&mut healing).chain(&mut taken) {
            row.in_party = !row.is_self && self.of_party(e, row.id);
        }

        Some(EncounterView {
            active,
            duration_s,
            total_damage: total,
            total_dps: total as f64 / duration_s,
            target: main_target.map(|id| self.registry.label(id)),
            target_id: main_target,
            target_type: main_target.and_then(|id| self.registry.mob_type(id)),
            // (The app's mob data can only add to it.)
            target_boss: main_target.is_some_and(|id| self.is_boss(id)),
            target_count: counted.len(),
            start_us: first,
            end_us: last,
            players,
            map: e.instance.map(|(map, _)| map),
            instance_us: e.instance.map(|(_, at)| at),
            healing,
            taken,
            total_healing,
            total_taken,
            end: e.end,
            deaths: e
                .deaths
                .iter()
                .filter(|(_, d)| recaps && shown(d.entity))
                .map(|(at, d)| DeathView { t_ms: Some((at.saturating_sub(first) / 1000).min(u64::from(u32::MAX)) as u32), ..self.death_view(e, *at, d) })
                .collect(),
            berserk_us: main_target.and_then(|t| self.enrage.berserk_us(t)),
            berserk_corrected: main_target.and_then(|t| self.enrage.berserk_us(t)).is_some() && self.enrage.offset_ms().is_some(),
            target_hp: main_target.filter(|_| active).and_then(|t| self.hp.last(t)),
            target_max_hp: main_target.filter(|_| active).and_then(|t| self.hp.max(t)),
            boss_casts: boss.casts,
            boss_now_s: boss.now_s,
            boss_cast: boss.live.first().cloned(),
            boss_live: boss.live,
            boss_on_you_us: main_target.filter(|_| active).and_then(|t| self.on_you_since(t)),
            // Up to a second after the last hit, for its HP to come in (a wipe's reset to
            // full comes later); a kill is 0 even when its last HP came later still.
            target_low_hp: main_target
                .and_then(|t| self.hp.lowest(t, first, last + LOW_HP_AFTER_US))
                .map(|low| if e.end == Some(FightEnd::Kill) { 0.0 } else { low }),
            map_event: e.instance.and_then(|(_, at)| self.maps.event_of(at)).map(str::to_string),
            boss_staggers: boss.staggers,
            boss_start_hp: boss.start_hp,
            boss_zero_us: boss.zero_us,
            boss_cut_us: boss.cut_us,
            boss_follows: boss.follows,
            boss_down: boss.down,
            boss_hp_pct: boss.hp,
        })
    }

    /// When `mob` turned to attack you, once it has stayed on you [`ON_YOU_HOLD_US`] (it
    /// sometimes points at someone and moves on in the same moment).
    fn on_you_since(&self, mob: u64) -> Option<u64> {
        let (target, since) = *self.aggro.get(&mob)?;
        (Some(target) == self.registry.self_id() && self.latest_us.saturating_sub(since) >= ON_YOU_HOLD_US).then_some(since)
    }

    /// The stagger gauge to watch: your target's when it has one, else the gauge of the
    /// live fight's most damaged target that has one. So it stays on the boss while you
    /// target a party member to heal, or an add with no gauge.
    pub fn stagger_view(&self, now_us: u64) -> Option<StaggerView> {
        let alive = |t: &u64| !self.died.contains_key(t);
        let gauge = |t: &u64| self.stagger.get(t).copied().filter(|s| s.size > 0);
        let picked = self.selected.filter(|t| alive(t) && gauge(t).is_some());
        let fighting = || {
            let e = self.current.as_ref()?;
            e.targets.iter().filter(|(t, _)| alive(t) && gauge(t).is_some()).max_by_key(|(id, t)| (t.total, std::cmp::Reverse(**id))).map(|(id, _)| *id)
        };
        let entity = picked.or_else(fighting)?;
        let since = |at: &HashMap<u64, u64>| at.get(&entity).map(|t| now_us.saturating_sub(*t));
        Some(StaggerView {
            entity,
            name: self.registry.label(entity),
            mob_type: self.registry.mob_type(entity),
            stagger: gauge(&entity)?,
            staggered_us: since(&self.staggered_at),
            total_us: self.staggered_at.get(&entity).map_or(state::STAGGER_US, |at| self.stagger_length(entity, *at)),
            locked_us: since(&self.stagger_locked_at),
        })
    }

    /// Your target if you've picked one that's alive, else the live fight's main target.
    fn target_view(&self) -> Option<TargetView> {
        let alive = |t: &u64| !self.died.contains_key(t) && !self.registry.is_self(*t);
        // Only a mob or a named player: a gathering node or another object you target has
        // nothing to show but its ID.
        let known = |t: &u64| self.registry.mob_type(*t).is_some() || self.registry.player_name(*t).is_some();
        let picked = self.selected.filter(|t| alive(t) && known(t));
        let fighting = self.current.as_ref().and_then(|e| {
            e.targets.iter().filter(|(t, _)| alive(t)).max_by_key(|(id, t)| (t.total, std::cmp::Reverse(**id))).map(|(id, _)| *id)
        });
        let entity = picked.or(fighting)?;
        let hp = self.hp.last(entity);
        // Its time to kill: its HP over the damage it took in the last 10 s.
        let time_to_kill_s = self.current.as_ref().and_then(|e| {
            let last = e.hits.last()?.0.ts_us;
            let recent: u64 = e
                .hits
                .iter()
                .rev()
                .take_while(|(h, _)| last.saturating_sub(h.ts_us) <= KILL_RATE_US)
                .filter(|(h, _)| h.target == entity)
                .map(|(h, _)| h.damage)
                .sum();
            let rate = recent as f64 / (KILL_RATE_US as f64 / 1e6);
            (rate > 0.0).then(|| hp.unwrap_or(0) as f64 / rate).filter(|_| hp.is_some())
        });
        let attacking = self.aggro.get(&entity).map(|(t, _)| *t).filter(|t| *t != 0);
        // Its enrage, while it's in a fight: the game says it's in combat, or it's being
        // hit in the fight going on and hasn't left combat since that began (a wipe's boss
        // hit again before its new pull is told). Since its first hit or its pull.
        let in_fight = self.current.as_ref().and_then(|e| e.targets.get(&entity)).map(|t| t.first_us);
        let fought_since = match self.combat.get(&entity) {
            Some((true, at)) => Some(in_fight.map_or(*at, |first| first.min(*at))),
            Some((false, at)) => in_fight.filter(|first| at < first),
            None => in_fight,
        };
        // The meter saw its pull if it was at full health as its fight began: else it was
        // started, or came along, with the fight under way.
        let enrage = (!self.is_known_player(entity))
            .then(|| self.enrage.view(entity, fought_since, &self.effects_on(entity, self.latest_us), self.latest_us))
            .flatten()
            .map(|v| crate::enrage::EnrageView { pull_seen: self.hp.full_at(entity, v.since_us), ..v });
        Some(TargetView {
            entity,
            name: self.registry.label(entity),
            mob_type: self.registry.mob_type(entity),
            boss: self.is_boss(entity),
            hp,
            max_hp: self.hp.max(entity),
            berserk_us: enrage.as_ref().and_then(|v| v.at_us),
            enrage,
            attacking: attacking.map(|t| self.registry.label(t)),
            attacking_you: attacking.is_some() && attacking == self.registry.self_id(),
            attacking_type: attacking.and_then(|t| self.registry.mob_type(t)),
            stagger: self.stagger.get(&entity).copied(),
            time_to_kill_s,
            selected: picked.is_some(),
            cast: self.casting.get(&entity).and_then(|&(skill, start, cast_ms)| {
                let end = start + u64::from(cast_ms) * 1000;
                (end > self.latest_us).then(|| CastBar {
                    skill,
                    skill_name: None,
                    icon_key: None,
                    cast_ms,
                    remaining_ms: ((end - self.latest_us) / 1000) as u32,
                    charge: None,
                })
            }),
            player: self.registry.player_name(entity).map(|_| {
                let info = self.registry.spawn_info(entity);
                let class_code = info.class_code.or_else(|| self.classes.get(&entity).copied());
                TargetPlayer {
                    class_code,
                    class_name: class_code.and_then(classes::class_name).map(str::to_string),
                    rank: info.rank,
                    combat_power: self.combat_power_of(entity),
                }
            }),
        })
    }

    /// What led to a player's death: the hits and heals since they were last at full HP.
    fn death_view(&self, e: &Encounter, at: u64, d: &Death) -> DeathView {
        let start = e.start_us();
        let hp = self.hp.entities.get(&d.entity);
        let full = hp
            .and_then(|h| h.samples.iter().rev().find(|(t, v)| (start..at).contains(t) && *v >= h.max).map(|(t, _)| *t))
            .unwrap_or(start);
        let hp_after = |ts: u64| hp.and_then(|h| h.samples.iter().find(|(t, _)| *t >= ts && *t <= at).map(|(_, v)| *v));
        let secs = |us: u64| at.saturating_sub(us) as f64 / 1e6;
        let recap = |h: &Hit| RecapHit {
            before_s: secs(h.ts_us),
            skill: h.skill,
            skill_name: None,
            from: self.registry.label(h.attacker),
            from_type: self.registry.mob_type(h.attacker),
            amount: h.damage,
            dot: h.is_dot,
            hp: hp_after(h.ts_us),
            reflected: h.reflected,
            kill: false,
        };
        let taken: Vec<&Hit> = e.taken.iter().filter(|h| h.target == d.entity && (full..=at).contains(&h.ts_us)).collect();
        let healed = e.heals.iter().filter(|h| h.target == d.entity && (full..=at).contains(&h.ts_us)).map(|h| h.damage).sum();
        // The timeline: from the last full HP, 15 s back at least and a minute at most.
        let from = full.max(at.saturating_sub(DEATH_WINDOW_MAX_US)).min(at.saturating_sub(DEATH_WINDOW_MIN_US));
        let line = |samples: Option<&VecDeque<(u64, u64)>>| -> Vec<DeathPoint> {
            let Some(s) = samples else { return Vec::new() };
            // What it was as the timeline starts, then each change.
            let first = s.iter().rev().find(|(t, _)| *t < from).map(|(_, v)| (from, *v));
            let all: Vec<(u64, u64)> = first.into_iter().chain(s.iter().copied().filter(|(t, _)| (from..=at).contains(t))).collect();
            // (A long, busy minute: every nth, the last ones always.)
            let step = all.len().div_ceil(DEATH_POINTS).max(1);
            let n = all.len();
            all.iter()
                .enumerate()
                .filter(|(i, _)| i % step == 0 || n - i <= 20)
                .map(|(_, (t, v))| DeathPoint { before_s: secs(*t) as f32, v: *v })
                .collect()
        };
        // The killing hit: the last one of the skill that did it, else the last one.
        let kill = taken.iter().rev().find(|h| h.skill == d.skill).or(taken.last()).copied();
        let kill_at = kill.map_or(at, |h| h.ts_us);
        // The killing blow: that hit and every hit on them that landed with it, against their
        // HP before the first of them (a move of three hits that land together is a blow of
        // all three, not of its last). One the game names no skill for was a hit's only if
        // the hit came just before and took all the HP they had left; else nothing hit them
        // at the end (a scripted kill) and there's no blow.
        let blow: Vec<&Hit> = kill.map_or_else(Vec::new, |k| taken.iter().copied().filter(|h| h.ts_us.abs_diff(k.ts_us) <= BLOW_US).collect());
        let blow_from = blow.iter().map(|h| h.ts_us).min();
        let hp_before = blow_from.and_then(|from| hp.and_then(|h| h.samples.iter().rev().find(|(t, _)| *t < from).map(|(_, v)| *v)));
        let blow_sum: u64 = blow.iter().map(|h| h.damage).sum();
        let blow_known = d.skill != 0
            || blow_from.is_some_and(|from| at.saturating_sub(from) <= NAMELESS_BLOW_US && hp_before.is_some_and(|hp| blow_sum >= hp));
        let (blow, hp_before) = if blow_known { (blow, hp_before) } else { (Vec::new(), None) };
        // That move on everyone else: per player, the most it did to them.
        let mut reached: HashMap<u64, u64> = HashMap::new();
        if d.skill != 0 {
            // (Players only: a summoned spirit takes hits too.)
            let player = |id: u64| self.registry.is_self(id) || self.registry.player_name(id).is_some();
            let near = |h: &&Hit| h.skill == d.skill && h.target != d.entity && h.ts_us.abs_diff(kill_at) <= SAME_MOVE_US && player(h.target);
            for h in e.taken.iter().filter(near).chain(e.avoided.iter().filter(near)) {
                let most = reached.entry(h.target).or_default();
                *most = (*most).max(h.damage);
            }
        }
        // The fight's bosses, and the one that counts: the one hit hardest.
        let bosses: Vec<u64> = e.targets.keys().copied().filter(|t| self.is_boss(*t)).collect();
        let main_boss = bosses.iter().copied().max_by_key(|b| e.targets.get(b).map_or(0, |t| t.total));
        // The cast the killing hit is of: its own ID, or the ten it's in (a cast's damage
        // comes under its ID or that plus a few), the latest before it.
        let of_kill = |c: &&BossCast| d.skill != 0 && c.skill / 10 == d.skill / 10 && c.at_us <= kill_at && kill_at - c.at_us <= CAUSE_BACK_US;
        let cause = self
            .boss_log
            .iter()
            .rev()
            .filter(|c| bosses.contains(&c.caster))
            .filter(of_kill)
            .max_by_key(|c| (c.skill == d.skill, c.at_us))
            .map(|c| (c.at_us, c.skill));
        let casts = self
            .boss_log
            .iter()
            .filter(|c| bosses.contains(&c.caster) && c.at_us >= from.saturating_sub(DEATH_CASTS_LEAD_US) && c.at_us <= at)
            .map(|c| DeathCast {
                before_s: secs(c.at_us),
                skill: c.skill,
                skill_name: None,
                cast_ms: c.cast_ms,
                lands_ms: c.lands_ms,
                areas: c.areas,
                stopped: c.stopped,
                warned: false,
                killed: cause == Some((c.at_us, c.skill)),
            })
            .collect();
        let note = e.death_notes.get(&(at, d.entity));
        let boss_hp = main_boss.and_then(|b| self.hp.entities.get(&b)).filter(|h| h.max > 0).and_then(|h| {
            let hp = h.samples.iter().rev().find(|(t, _)| *t <= at).map(|(_, v)| *v)?;
            Some((hp as f64 / h.max as f64).min(1.0) as f32)
        });
        DeathView {
            entity: d.entity,
            name: self.registry.label(d.entity),
            at_s: at.saturating_sub(start) as f64 / 1e6,
            killer: d.killer_name.clone().or_else(|| d.killer.map(|k| self.registry.label(k))),
            killer_type: d.killer_type.or_else(|| d.killer.and_then(|k| self.registry.mob_type(k))),
            skill: d.skill,
            skill_name: None,
            time_to_death_s: secs(full),
            direct: taken.iter().filter(|h| !h.is_dot).map(|h| h.damage).sum(),
            over_time: taken.iter().filter(|h| h.is_dot).map(|h| h.damage).sum(),
            healed,
            hits: taken
                .iter()
                .rev()
                .take(RECAP_HITS)
                .rev()
                .map(|h| RecapHit { kill: blow.iter().any(|b| std::ptr::eq(*b, *h)), ..recap(h) })
                .collect(),
            last_heal: e.heals.iter().rev().find(|h| h.target == d.entity && h.ts_us <= at).map(recap),
            revived_after_s: e
                .revived
                .iter()
                .find(|(t, who)| *who == d.entity && *t >= at)
                .map(|(t, _)| (t - at) as f64 / 1e6),
            t_ms: None,
            window_s: secs(from),
            max_hp: hp.map(|h| h.max).filter(|m| *m > 0),
            hp: line(hp.map(|h| &h.samples)),
            shield: line(self.shield_log.get(&d.entity)),
            hp_before,
            casts,
            also_hit: reached.values().filter(|most| **most > 1).count().min(255) as u8,
            also_avoided: reached.values().filter(|most| **most <= 1).count().min(255) as u8,
            place: note.and_then(|n| n.place),
            mechanic: note.and_then(|n| n.mechanic.clone()),
            boss_hp,
            effects: note.map(|n| n.effects.clone()).unwrap_or_default(),
            blow: (!blow.is_empty()).then_some(blow_sum),
            blow_hits: blow.len().min(255) as u8,
            blow_checked: true,
        }
    }

    /// The deaths of you and your party after the one numbered `seq` (see
    /// [`crate::deathfeed`]), oldest first, and the number to ask from next time. One that
    /// came in a fight has its whole recap, as it was when they died; one with none on has
    /// what the moment said (who, by what, the effects on them, their last HP) and no hits,
    /// which only a fight keeps.
    pub fn deaths_after(&self, seq: u64) -> (u64, Vec<crate::deathfeed::FeedDeath>) {
        let views = self
            .death_feed
            .after(seq)
            .map(|l| {
                let d = &l.death;
                let death = match &l.view {
                    Some(v) => v.clone(),
                    None => DeathView {
                        entity: d.entity,
                        name: self.registry.label(d.entity),
                        killer: d.killer_name.clone().or_else(|| d.killer.map(|k| self.registry.label(k))),
                        killer_type: d.killer_type.or_else(|| d.killer.and_then(|k| self.registry.mob_type(k))),
                        skill: d.skill,
                        max_hp: self.hp.entities.get(&d.entity).map(|h| h.max).filter(|m| *m > 0),
                        effects: l.effects.clone(),
                        ..DeathView::default()
                    },
                };
                crate::deathfeed::FeedDeath { seq: l.seq, at_us: l.at_us, in_fight: l.view.is_some(), hp_last: l.hp_last, death }
            })
            .collect();
        (self.death_feed.seq(), views)
    }

    /// Where `who` stands from the fight's boss (the one hit hardest that's still alive),
    /// and off which way it faces: for a death's recap, as it happens.
    fn place_from_boss(&self, e: &Encounter, who: u64, now_us: u64) -> Option<DeathPlace> {
        let boss = e
            .targets
            .iter()
            .filter(|(id, _)| self.is_boss(**id) && !self.died.contains_key(*id))
            .max_by_key(|(_, t)| t.total)
            .map(|(id, _)| *id)?;
        let b = self.positions.of(boss)?;
        let p = match self.registry.is_self(who) {
            // Yours is known from the hits on you: the one that killed you, here.
            true => self.positions.me(now_us).filter(|m| m.exact).map(|m| m.pos),
            false => self.positions.of(who),
        }?;
        let (dx, dy) = (p[0] - b[0], p[1] - b[1]);
        let angle = self.facing.get(&boss).filter(|(_, at)| now_us.saturating_sub(*at) <= FACING_FRESH_US).map(|(facing, _)| {
            let to_them = dy.atan2(dx).to_degrees();
            ((to_them - facing + 540.0).rem_euclid(360.0) - 180.0).abs()
        });
        // (Positions are in centimetres.)
        Some(DeathPlace { distance_m: (dx * dx + dy * dy).sqrt() / 100.0, angle })
    }

    /// Notes what `who`'s shields can still take now, if it changed (players only).
    fn log_shield(&mut self, ts_us: u64, who: u64) {
        if !self.registry.is_self(who) && self.registry.player_name(who).is_none() {
            return;
        }
        let bases = &self.shield_bases;
        let left = self.shields.on(who, &|s| bases.contains(&(s - s % 10_000)));
        let log = self.shield_log.entry(who).or_default();
        if log.back().map(|(_, v)| *v) == Some(left) || (log.is_empty() && left == 0) {
            return;
        }
        log.push_back((ts_us, left));
        while log.front().is_some_and(|(t, _)| ts_us.saturating_sub(*t) > HP_KEEP_US) {
            log.pop_front();
        }
    }

    /// Rows for heals or damage taken, one per `key` (the healer, or who took the hits),
    /// most first, and their total. Classes come from the player's own damage when there
    /// is some: what hits you says nothing about your class.
    fn flow_rows<'a>(
        &self,
        events: impl Iterator<Item = &'a Hit>,
        key: impl Fn(&Hit) -> u64,
        damage: &HashMap<u64, PlayerStats>,
        duration_s: f64,
        skill_cap: Option<usize>,
    ) -> (Vec<PlayerRow>, u64) {
        let mut per: HashMap<u64, PlayerStats> = HashMap::new();
        for h in events {
            per.entry(key(h)).or_default().add(h, false);
        }
        let total: u64 = per.values().map(|p| p.damage).sum();
        let mut rows: Vec<PlayerRow> = per
            .iter()
            .map(|(id, p)| {
                let mut row = self.row(*id, p, total, duration_s, skill_cap);
                let class = damage
                    .get(id)
                    .and_then(|d| d.skills.keys().find_map(|s| classes::class_code_of_skill(*s)));
                if let Some(code) = class {
                    row.class_code = Some(code);
                    row.class_name = classes::class_name(code).map(str::to_string);
                }
                row
            })
            .collect();
        rows.sort_by(|a, b| b.damage.cmp(&a.damage).then(a.id.cmp(&b.id)));
        (rows, total)
    }

    /// A player's skills, one row per skill (see [`SkillGroups::merge_rows`]).
    fn skill_rows(&self, p: &PlayerStats) -> Vec<SkillRow> {
        let rows = p
            .skills
            .iter()
            .map(|(skill, s)| SkillRow {
                skill: *skill,
                name: None,
                icon_key: None,
                source_type: None,
                damage: s.damage,
                hits: s.hits,
                max: s.max,
                min: s.min,
                share: ratio(s.damage, p.damage),
                outcomes: s.outcomes,
            })
            .collect();
        self.skill_groups.merge_rows(rows)
    }

    fn row(&self, id: u64, p: &PlayerStats, total: u64, duration_s: f64, skill_cap: Option<usize>) -> PlayerRow {
        let mut skills = self.skill_rows(p);
        let class_code = skills.iter().find_map(|s| classes::class_code_of_skill(s.skill));
        // Casts as the rows count them (an extra hit a skill triggered is no cast).
        let outcomes = Outcomes { casts: skills.iter().map(|s| s.outcomes.casts).sum(), ..p.outcomes };
        if let Some(cap) = skill_cap {
            skills.truncate(cap);
        }
        PlayerRow {
            id,
            name: self.registry.label(id),
            is_self: self.registry.is_self(id),
            // (The fight's to say, once its rows are there: see `view_capped`.)
            in_party: false,
            class_code,
            class_name: class_code.and_then(classes::class_name).map(str::to_string),
            damage: p.damage,
            dps: p.damage as f64 / duration_s,
            share: ratio(p.damage, total),
            hits: p.hits,
            max_hit: p.max_hit,
            outcomes,
            skills,
            combat_power: self.combat_power_of(id),
            server: if self.registry.is_self(id) { self.your_server() } else { self.registry.said_server(id) },
        }
    }

    /// A player's combat power: the party roster's (the game keeps it current there), else
    /// the one their spawn gave.
    fn combat_power_of(&self, id: u64) -> Option<u32> {
        let name = self.registry.player_name(id);
        let roster = name.and_then(|n| self.registry.party().iter().find(|m| m.name == n)).and_then(|m| m.combat_power);
        roster.or_else(|| self.registry.combat_power(id))
    }
}

fn ratio(part: u64, whole: u64) -> f64 {
    if whole == 0 {
        0.0
    } else {
        part as f64 / whole as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::entities::{OPCODE_PARTY_ROSTER, OPCODE_PLAYER_SPAWN, OPCODE_SELF_SPAWN, OPCODE_SELF_STATS};
    use crate::protocol::tests::encode_varint;

    const S: u64 = 1_000_000;
    const ME: u64 = 3199;
    const DUMMY: u64 = 38937;

    #[test]
    fn the_world_map_is_open_while_the_game_keeps_asking_for_it() {
        let mut m = Meter::default();
        assert!(!m.world_map_open(10 * S));
        // Asked for every 1.2 s while open (any payload counts, even one we can't read).
        for i in 0..5u64 {
            m.feed(10 * S + i * 1_200_000, OPCODE_WORLD_MAP, &[]);
        }
        let last = 10 * S + 4 * 1_200_000;
        assert!(m.world_map_open(last + 1_200_000), "between two requests");
        assert!(m.world_map_open(last + WORLD_MAP_GONE_US - 1));
        assert!(!m.world_map_open(last + WORLD_MAP_GONE_US), "closed: the requests stopped");
    }

    /// A minimal 0x3804 payload with a damage value (flags 0x04).
    fn hit(target: u64, attacker: u64, skill: u32, dmg: u64) -> Vec<u8> {
        let mut p = encode_varint(target);
        p.extend(0x04u16.to_le_bytes());
        p.extend(encode_varint(attacker));
        p.extend(skill.to_le_bytes());
        p.extend(1u16.to_le_bytes()); // seq
        p.extend(0u32.to_le_bytes()); // unknown_a
        p.extend(1u32.to_le_bytes()); // hit
        p.extend(encode_varint(0)); // unknown_b
        p.extend(encode_varint(dmg));
        p.extend(1u16.to_le_bytes());
        p
    }

    /// A 0x3804 payload with a cast ID, result byte, optional outcome block
    /// (special, position) and optional multi-hit parts.
    fn hit_full(skill: u32, dmg: u64, cast_id: u8, result: u8, block: Option<(u8, u8)>, parts: usize) -> Vec<u8> {
        let mut flags = 0x04u16;
        if block.is_some() {
            flags |= 0x02;
        }
        if parts > 0 {
            flags |= 0x20;
        }
        let mut p = encode_varint(DUMMY);
        p.extend(flags.to_le_bytes());
        p.extend(encode_varint(ME));
        p.extend(skill.to_le_bytes());
        p.extend([cast_id, result]);
        if let Some((special, position)) = block {
            p.extend([special, 0, position]);
        }
        p.extend(0u32.to_le_bytes()); // unknown_a
        p.extend(1u32.to_le_bytes()); // hit
        p.extend(encode_varint(0)); // unknown_b
        p.extend(encode_varint(dmg));
        if parts > 0 {
            p.extend(encode_varint(parts as u64));
            for _ in 0..parts {
                p.extend(encode_varint(dmg / parts as u64));
            }
        }
        p.extend(1u16.to_le_bytes());
        p
    }

    #[test]
    fn counts_casts_crits_positions_and_multi_hits() {
        let mut m = meter_as_me();
        // Cast 7: two hits, one a crit from behind. Cast 8: a perfect from the front.
        // Cast 9: a double strike from the side, a multi-hit with 4 parts.
        m.feed(S, OPCODE_DAMAGE, &hit_full(18_010_340, 1000, 7, 2, Some((0, 2)), 0));
        m.feed(S, OPCODE_DAMAGE, &hit_full(18_010_340, 1700, 7, 3, Some((0, 1)), 0));
        m.feed(2 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 1100, 8, 2, Some((0x04, 2)), 0));
        m.feed(3 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 4000, 9, 2, Some((0x08, 0)), 4));
        let e = m.snapshot().encounter.unwrap();
        let me = &e.players[0];
        let want = Outcomes {
            casts: 3,
            crits: 1,
            back: 1,
            front: 2,
            perfect: 1,
            double: 1,
            multi: 1,
            multi_hits: 7,
            missed: 0,
            cc_resisted: 0,
        };
        assert_eq!(me.outcomes, want);
        assert_eq!(me.skills[0].outcomes, want);
        assert_eq!((me.skills[0].hits, me.skills[0].min, me.skills[0].max), (4, 1000, 4000));
    }

    #[test]
    fn analysis_keeps_every_hit_with_its_outcome() {
        let mut m = meter_as_me();
        m.feed(10 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 1000, 7, 2, Some((0, 2)), 0));
        m.feed(10 * S + 300_000, OPCODE_DAMAGE, &hit_full(18_010_340, 1700, 7, 3, Some((0, 1)), 0));
        m.feed(12 * S, OPCODE_DAMAGE, &hit_full(18_020_340, 4000, 8, 2, Some((0x08, 0)), 4));
        // Someone at the next dummy isn't part of your fight.
        m.feed(11 * S, OPCODE_DAMAGE, &hit(55555, 777, 11_010_340, 9000));
        let a = m.analysis(13 * S).unwrap();
        assert_eq!(a.hits.len(), 3);
        assert_eq!((a.hits[0].t, a.hits[1].t, a.hits[2].t), (0, 300, 2000));
        assert_eq!(a.hits[0].flags, TimelineHit::FRONT | TimelineHit::FIRST);
        assert_eq!(a.hits[1].flags, TimelineHit::CRIT | TimelineHit::BACK);
        assert_eq!(a.hits[2].flags, TimelineHit::DOUBLE | TimelineHit::FIRST);
        assert_eq!(a.hits[2].n, 4);
        assert_eq!(a.names.get(&ME).map(String::as_str), Some("Testmainchar"));
        // The view isn't capped: every skill is there.
        assert_eq!(a.view.players[0].skills.len(), 2);
    }

    #[test]
    fn analysis_includes_effects_in_the_fight() {
        let mut m = meter_as_me();
        // An 8 s buff on you, applied before the fight and removed during it.
        let mut apply = encode_varint(ME);
        apply.push(1);
        apply.push(0x13);
        apply.extend(encode_varint(2093));
        apply.extend(181_200_101u32.to_le_bytes());
        apply.extend(8000u64.to_le_bytes());
        apply.extend(0u64.to_le_bytes());
        apply.extend(encode_varint(ME));
        apply.push(0x0d);
        apply.extend(18_120_120u32.to_le_bytes());
        m.feed(9 * S, crate::buffs::OPCODE_BUFF_APPLY, &apply);
        m.feed(10 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 1000, 7, 2, None, 0));
        let mut remove = encode_varint(ME);
        remove.extend([1, 0]);
        remove.extend(encode_varint(2093));
        remove.push(1);
        m.feed(15 * S, crate::buffs::OPCODE_BUFF_REMOVE, &remove);
        m.feed(16 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 1000, 8, 2, None, 0));
        let a = m.analysis(16 * S).unwrap();
        assert_eq!(a.effects.len(), 1);
        let e = &a.effects[0];
        assert_eq!((e.start, e.end, e.before, e.open), (0, 5000, true, false));
        assert_eq!((e.target, e.source, e.skill), (ME, ME, Some(18_120_120)));
    }

    /// A real `0x8d00` for the dummy (38937, from 20261020-184342) with its HP replaced.
    fn dummy_hp(hp: u64) -> Vec<u8> {
        let mut p = vec![0x99, 0xb0, 0x02, 0x02, 0x01, 0x00];
        p.extend(hp.to_le_bytes());
        p
    }

    #[test]
    fn analysis_keeps_target_hp_clipped_to_the_fight() {
        let mut m = meter_as_me();
        m.feed(S, hp::OPCODE_HP, &dummy_hp(119_700));
        m.feed(8 * S, hp::OPCODE_HP, &dummy_hp(110_000));
        m.feed(10 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 1000, 7, 2, None, 0));
        m.feed(10 * S + 100_000, hp::OPCODE_HP, &dummy_hp(105_500));
        m.feed(12 * S, OPCODE_DAMAGE, &hit_full(18_010_340, 1000, 8, 2, None, 0));
        m.feed(12 * S + 100_000, hp::OPCODE_HP, &dummy_hp(101_000));
        // Someone else's mob, never part of the fight.
        m.feed(12 * S, hp::OPCODE_HP, &[0xe1, 0x79, 0x02, 0x01, 0x00, 0xfc, 0x3f, 0, 0, 0, 0, 0, 0]);
        m.tick(40 * S);
        // After the fight.
        m.feed(41 * S, hp::OPCODE_HP, &dummy_hp(119_700));

        let a = m.analysis(41 * S).unwrap();
        assert_eq!(a.target_hp.len(), 1);
        let h = &a.target_hp[0];
        assert_eq!((h.target, h.max), (DUMMY, 119_700));
        let points: Vec<(u32, u64)> = h.samples.iter().map(|p| (p.t, p.hp)).collect();
        // The last value before the fight starts the line; nothing after its last hit.
        assert_eq!(points, [(0, 110_000), (100, 105_500)]);
        let done = m.take_finished();
        assert_eq!(done[0].analysis.as_ref().unwrap().target_hp, a.target_hp);
        // How low it got: the HP just after the last hit counts, the reset after doesn't.
        assert_eq!(done[0].view.target_low_hp, Some(101_000.0 / 119_700.0));
    }

    #[test]
    fn a_charged_skill_held_is_your_cast_bar() {
        // As captured (2026-11-19): Hellfire, charge speed 1.09, at a mob; then let go at its
        // third level, which casts the skill's ID plus 3.
        let mine = |rest: &[u8]| [encode_varint(ME), rest.to_vec()].concat();
        let start = mine(&[
            0x01, 0xac, 0xcc, 0xe5, 0x00, 0x0e, 0x02, 0xe6, 0xa7, 0x01, 0xc5, 0x6c, 0x78, 0x42, 0x9e, 0x14, 0x58, 0x47, 0xbd, 0xc1, 0x25, 0x47,
            0x00, 0x12, 0xb3, 0x47, 0xe3, 0xa5, 0x8b, 0x3f, 0x01,
        ]);
        let let_go = [0x01, 0x00, 0x00, 0xac, 0xcc, 0xe5, 0x00, 0x03, 0x00, 0x00, 0x00, 0xaf, 0xcc, 0xe5, 0x00];
        let cast = mine(&[
            0x00, 0xaf, 0xcc, 0xe5, 0x00, 0x1d, 0x02, 0xe6, 0xa7, 0x01, 0xc5, 0x6c, 0x78, 0x42, 0x9e, 0x14, 0x58, 0x47, 0xbd, 0xc1, 0x25, 0x47,
            0x00, 0x12, 0xb3, 0x47, 0x9e, 0x55, 0x01, 0xa4, 0xd2, 0x02,
        ]);
        let c = crate::cast::parse_charge_start(&start).unwrap();
        assert_eq!((c.caster, c.skill, c.target), (ME, 15_060_140, 21_478));
        assert!((c.speed - 1.0909).abs() < 0.001, "{}", c.speed);
        assert_eq!(parse_cast(&cast).map(|c| (c.caster, c.skill)), Some((ME, 15_060_143)));

        const TICK: u16 = 0x3600;
        let mut m = meter_as_me();
        assert_eq!(m.self_bars().unwrap().cast, None);
        m.feed(10 * S, OPCODE_CHARGE_START, &start);
        // Filling: 1.5 s over the speed to the top level, from a moment after the start.
        m.feed(10 * S + 500_000, TICK, &[]);
        let bar = m.self_bars().unwrap().cast.unwrap();
        assert_eq!((bar.skill, bar.cast_ms, bar.remaining_ms), (15_060_140, 1375, 955));
        assert_eq!(bar.charge, Some(Charge { levels: 3, elapsed_ms: 420 }));
        // At the top and still held: full.
        m.feed(12 * S, TICK, &[]);
        let bar = m.self_bars().unwrap().cast.unwrap();
        assert_eq!((bar.cast_ms, bar.remaining_ms, bar.charge.unwrap().elapsed_ms), (1375, 0, 1920));
        // Let go.
        m.feed(12 * S + 100_000, OPCODE_OWN_CHARGE_END, &let_go);
        assert_eq!(m.self_bars().unwrap().cast, None);

        // The cast alone ends it too (the skill's ID plus the level).
        m.feed(20 * S, OPCODE_CHARGE_START, &start);
        assert!(m.self_bars().unwrap().cast.is_some());
        m.feed(21 * S, OPCODE_CAST, &cast);
        assert_eq!(m.self_bars().unwrap().cast, None);

        // Its end never seen: gone a while after its top level.
        m.feed(30 * S, OPCODE_CHARGE_START, &start);
        m.feed(36 * S, TICK, &[]);
        assert!(m.self_bars().unwrap().cast.is_some());
        m.feed(37 * S, TICK, &[]);
        assert_eq!(m.self_bars().unwrap().cast, None);

        // Someone else's charge isn't yours, and theirs let go (0x3821) doesn't end yours.
        let mut theirs = encode_varint(15_772);
        theirs.extend(&start[2..]);
        m.feed(40 * S, OPCODE_CHARGE_START, &theirs);
        assert_eq!(m.self_bars().unwrap().cast, None);
        m.feed(41 * S, OPCODE_CHARGE_START, &start);
        let mut stop = encode_varint(15_772);
        stop.extend([0, 0, 0xac, 0xcc, 0xe5, 0x00, 0x00]);
        m.feed(41 * S + 100_000, OPCODE_CHARGE_STOP, &stop);
        assert!(m.self_bars().unwrap().cast.is_some());
    }

    #[test]
    fn your_bars_have_stamina_flight_power_and_max_hp() {
        let mut m = meter_as_me();
        // You: u32 stamina, flight power and their maxes; u64 HP and max HP.
        let mut p = encode_varint(ME);
        p.extend([0x03, 4]);
        for (stat, v) in [(3u8, 150_500u32), (10, 155_600), (6, 612_000), (13, 650_000)] {
            p.push(stat);
            p.extend(v.to_le_bytes());
        }
        p.push(2);
        for (stat, v) in [(0u8, 20_000u64), (7, 32_049)] {
            p.push(stat);
            p.extend(v.to_le_bytes());
        }
        assert_eq!(hp::parse_u64_stats(&p), Some((ME, vec![(0, 20_000), (7, 32_049)])));
        m.feed(S, hp::OPCODE_HP, &p);
        let b = m.self_bars().unwrap();
        assert_eq!((b.hp, b.hp_max), (Some(20_000), Some(32_049)), "the game's max HP, not the highest seen");
        assert_eq!((b.stamina, b.stamina_max, b.flight, b.flight_max), (Some(150_500), Some(155_600), Some(612_000), Some(650_000)));
        // Someone else's stats aren't yours.
        let mut other = encode_varint(15772);
        other.extend([0x01, 1, 3]);
        other.extend(1u32.to_le_bytes());
        m.feed(2 * S, hp::OPCODE_HP, &other);
        assert_eq!(m.self_bars().unwrap().stamina, Some(150_500));
    }

    /// Your u32 stats in one `0x8d00`.
    fn self_u32_stats(entity: u64, stats: &[(u8, u32)]) -> Vec<u8> {
        let mut p = encode_varint(entity);
        p.extend([0x01, stats.len() as u8]);
        for &(stat, v) in stats {
            p.push(stat);
            p.extend(v.to_le_bytes());
        }
        p
    }

    #[test]
    fn full_stamina_and_flight_power_show_though_the_game_never_sends_them() {
        let mut m = meter_as_me();
        // Entering a zone: the maxes come, stamina and flight power don't (they're full).
        m.feed(S, hp::OPCODE_HP, &self_u32_stats(ME, &[(8, 1947), (10, 155_600), (11, 150_000), (13, 650_000)]));
        let b = m.self_bars().unwrap();
        assert_eq!((b.stamina, b.stamina_max, b.flight, b.flight_max), (Some(155_600), Some(155_600), Some(650_000), Some(650_000)));
        // Taking off.
        m.feed(2 * S, hp::OPCODE_HP, &self_u32_stats(ME, &[(6, 648_250)]));
        assert_eq!(m.self_bars().unwrap().flight, Some(648_250));

        // A zone whose first second was missed: the maxes carry over, and the values read
        // full again until the game sends them.
        let mut m = meter_as_me();
        m.feed(S, hp::OPCODE_HP, &self_u32_stats(ME, &[(10, 155_600), (13, 650_000), (6, 1_000)]));
        m.feed(2 * S, OPCODE_SELF_STATS, &encode_varint(ME + 1));
        let b = m.self_bars().unwrap();
        assert_eq!((b.flight, b.flight_max, b.stamina_max), (Some(650_000), Some(650_000), Some(155_600)));

        // No max at all: the highest seen stands in.
        let mut m = meter_as_me();
        m.feed(S, hp::OPCODE_HP, &self_u32_stats(ME, &[(3, 120_000)]));
        m.feed(2 * S, hp::OPCODE_HP, &self_u32_stats(ME, &[(3, 100_000)]));
        let b = m.self_bars().unwrap();
        assert_eq!((b.stamina, b.stamina_max, b.flight, b.flight_max), (Some(100_000), Some(120_000), None, None));
    }

    #[test]
    fn spawn_gives_a_mobs_max_hp() {
        let mut m = meter_as_me();
        // Mob 17151 comes into view hurt (from test D): 76,643 of 119,700.
        let spawn = [
            0xff, 0x85, 0x01, 0x05, 0x20, 0x00, 0x02, 0x9f, 0x24, 0x00, 0x40, 0x02, 0xcc, 0x98, 0xa6, 0xc7, 0xd3, 0xef,
            0xaa, 0xc7, 0x00, 0xd4, 0xe1, 0x46, 0x15, 0xdd, 0x3f, 0x43, 0x70, 0x88, 0x01, 0xe3, 0xd6, 0x04, 0x94, 0xa7,
            0x07, 0x64, 0x00, 0x00, 0x00,
        ];
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &spawn);
        assert_eq!(m.registry().mob_type(17151), Some(2_400_002));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(17151, ME, 18_010_340, 7586));
        let a = m.analysis(2 * S).unwrap();
        let h = &a.target_hp[0];
        assert_eq!((h.target, h.max, h.samples[0].hp), (17151, 119_700, 76_643));
    }

    #[test]
    fn heal_ticks_are_not_damage() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        // The dummy "healing" you via your own skill (seen with lifesteal-like effects).
        let mut heal = encode_varint(ME);
        heal.push(0x0b);
        heal.extend(encode_varint(DUMMY));
        heal.extend(encode_varint(42));
        heal.extend(0u32.to_le_bytes());
        heal.extend(encode_varint(1));
        heal.extend(encode_varint(783));
        heal.extend(18_730_002u32.to_le_bytes());
        m.feed(2 * S, OPCODE_DOT, &heal);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 1000);
        assert_eq!(e.players.len(), 1);
    }

    fn spawn(id: u64, name: &str) -> Vec<u8> {
        let mut p = encode_varint(id);
        p.extend([0u8; 5]);
        p.push(name.len() as u8);
        p.extend(name.as_bytes());
        p
    }

    fn meter_as_me() -> Meter {
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_SPAWN, &spawn(ME, "Testmainchar"));
        m
    }

    #[test]
    fn totals_dps_names_and_classes() {
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Other"));
        m.feed(10 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 3000));
        m.feed(12 * S, OPCODE_DAMAGE, &hit(DUMMY, 15772, 12_010_340, 9000));
        m.feed(20 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_040_350, 7000));

        let snap = m.snapshot();
        assert_eq!(snap.self_name.as_deref(), Some("Testmainchar"));
        let e = snap.encounter.unwrap();
        assert!(e.active);
        // Mine: only your damage.
        assert_eq!(e.duration_s, 10.0);
        assert_eq!((e.total_damage, e.players.len()), (10_000, 1));
        let me = &e.players[0];
        assert_eq!(me.name, "Testmainchar");
        assert_eq!((me.damage, me.dps, me.class_code), (10_000, 1000.0, Some(18)));
        assert_eq!(me.class_name.as_deref(), Some("Chanter"));
        // The target frame's shortcut says the same as the whole snapshot.
        assert_eq!(m.target_and_dps(), (m.snapshot().target, Some(1000.0)));
        // Rows go by skill (its base, with no skill data): 18040350 is Chanter skill 18040000.
        assert_eq!(me.skills[0].skill, 18_040_000);

        m.set_scope(Scope::Everyone);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 19_000);
        assert_eq!(e.players[1].name, "Other");
        assert_eq!(e.players[1].class_code, Some(12));
    }

    #[test]
    fn players_on_other_targets_are_left_out() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        // Someone at the next dummy.
        m.feed(2 * S, OPCODE_DAMAGE, &hit(55555, 777, 11_010_340, 50_000));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));

        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert_eq!(e.total_damage, 2000);

        m.set_scope(Scope::Everyone);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 52_000);
    }

    /// A `0x9200` party roster with the given names.
    fn roster(names: &[&str]) -> Vec<u8> {
        let mut p = vec![0x08, 0x50, 0x05, 0x00];
        for (i, name) in names.iter().enumerate() {
            p.extend((100 + i as u32).to_le_bytes());
            p.extend([0, 0, 0xc7, 0x09, name.len() as u8]);
            p.extend(name.as_bytes());
            p.extend([0x24, 0, 0, 0]);
        }
        p
    }

    #[test]
    fn party_scope_counts_only_the_party() {
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(777, "Stranger"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.set_scope(Scope::Party);
        assert_eq!(m.snapshot().party_size, 2);

        // Our party member starts on a target we never touch: it's still our fight.
        m.feed(S, OPCODE_DAMAGE, &hit(55555, 15772, 12_010_340, 4000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(55555, 777, 11_010_340, 9000));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        let e = m.snapshot().encounter.unwrap();
        let names: Vec<_> = e.players.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["Testy", "Testmainchar"]);
        assert_eq!(e.total_damage, 5000);

        // Mine: just yours, on the same targets.
        m.set_scope(Scope::Mine);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players.len(), e.total_damage), (1, 1000));
        // Everyone: all the damage on them.
        m.set_scope(Scope::Everyone);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players.len(), e.total_damage), (3, 14_000));
    }

    #[test]
    fn late_join_keeps_earlier_hits_on_your_target() {
        let mut m = meter_as_me();
        // Another player starts on the boss before we arrive.
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, 777, 11_010_340, 5000));
        m.feed(5 * S, OPCODE_DAMAGE, &hit(DUMMY, 777, 11_010_340, 5000));
        assert_eq!(m.snapshot().encounter, None);
        m.feed(6 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));

        // Mine: just your hit, and their time on it before you came doesn't count.
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.total_damage, e.duration_s), (1000, 1.0));
        // Everyone: their earlier hits are there too.
        m.set_scope(Scope::Everyone);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.total_damage, e.duration_s), (11_000, 5.0));
        // And their later hits on it keep counting.
        m.feed(8 * S, OPCODE_DAMAGE, &hit(DUMMY, 777, 11_010_340, 5000));
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 16_000);
    }

    #[test]
    fn mobs_and_self_effects_are_not_counted() {
        let mut m = meter_as_me();
        // A mob (7-digit skill) hits us: the fight starts, but mobs get no row.
        m.feed(S, OPCODE_DAMAGE, &hit(ME, 18088, 1_216_760, 435));
        m.feed(S, OPCODE_DAMAGE, &hit(ME, ME, 18_160_021, 50));
        assert_eq!(m.snapshot().encounter, None);
        m.feed(2 * S, OPCODE_DAMAGE, &hit(18088, ME, 18_010_340, 900));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert_eq!(e.total_damage, 900);
    }

    #[test]
    fn without_knowing_who_we_are_everything_counts() {
        let mut m = Meter::default();
        m.feed(S, OPCODE_DAMAGE, &hit(1, 10, 18_010_340, 100));
        m.feed(S, OPCODE_DAMAGE, &hit(2, 20, 11_010_340, 200));
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 300);
        // The self tick arrives: from now on it's our fight only.
        m.feed(2 * S, OPCODE_SELF_STATS, &encode_varint(10));
        assert_eq!(m.snapshot().self_id, Some(10));
    }

    #[test]
    fn strangers_fight_is_dropped_once_we_know_who_we_are() {
        let mut m = Meter::default();
        // Others fight while we don't know our ID yet.
        m.feed(S, OPCODE_DAMAGE, &hit(25002, 5788, 14_010_340, 1000));
        assert!(m.snapshot().encounter.is_some());
        m.feed(2 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(25002, 5788, 14_010_340, 1000));
        assert_eq!(m.snapshot().encounter, None);
        // Our own hit starts a real fight.
        m.feed(4 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 500));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 500);
    }

    #[test]
    fn idle_gap_ends_the_encounter_and_next_hit_starts_fresh() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(1, ME, 18_010_340, 100));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(1, ME, 18_010_340, 100));
        m.tick(10 * S);
        assert!(m.snapshot().encounter.unwrap().active);
        m.tick(18 * S);
        let ended = m.snapshot();
        assert!(!ended.encounter.as_ref().unwrap().active);
        assert_eq!(ended.encounter.unwrap().total_damage, 200);
        assert_eq!(ended.encounters_completed, 1);
        let finished = m.take_finished();
        assert_eq!(finished.len(), 1);
        assert_eq!(finished[0].view.total_damage, 200);
        assert_eq!((finished[0].view.start_us, finished[0].view.end_us), (S, 2 * S));
        assert_eq!(finished[0].self_name.as_deref(), Some("Testmainchar"));
        assert!(m.take_finished().is_empty());

        m.feed(30 * S, OPCODE_DAMAGE, &hit(2, ME, 18_010_340, 50));
        let e = m.snapshot().encounter.unwrap();
        assert!(e.active);
        assert_eq!(e.total_damage, 50);
    }

    #[test]
    fn ending_a_fight_now_finishes_it_and_the_next_hit_starts_fresh() {
        let mut m = meter_as_me();
        m.end_fight(S); // nothing to end
        assert!(m.take_finished().is_empty());
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 100));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 100));
        m.end_fight(3 * S);
        let shown = m.snapshot();
        assert!(!shown.encounter.as_ref().unwrap().active);
        assert_eq!(shown.encounters_completed, 1);
        let finished = m.take_finished();
        assert_eq!(finished.len(), 1);
        assert_eq!(finished[0].view.total_damage, 200);
        assert!(finished[0].analysis.is_some());

        // A second later, well inside the idle timeout, the same target starts a new fight.
        m.feed(4 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 50));
        let e = m.snapshot().encounter.unwrap();
        assert!(e.active);
        assert_eq!(e.total_damage, 50);
        assert_eq!(e.start_us, 4 * S);
    }

    #[test]
    fn remembered_names_fill_gaps_but_never_override_the_game() {
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.remember_names([
            (15772, "Old name".to_string()),
            (2787, "Remembered".to_string()),
            (ME, "Not me".to_string()),
        ]);
        let r = m.registry();
        assert_eq!(r.player_name(15772), Some("Testy"));
        assert_eq!(r.player_name(2787), Some("Remembered"));
        assert_eq!(r.player_name(ME), Some("Testmainchar"));
        // A fresh name from the game replaces a remembered one.
        m.feed(S, OPCODE_PLAYER_SPAWN, &spawn(2787, "Renamed"));
        assert_eq!(m.registry().player_name(2787), Some("Renamed"));
    }

    #[test]
    fn dot_ticks_count() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        // A tick from us on the dummy: target, flags 0x0a, attacker, unknown, u32, damage, skill.
        let mut dot = encode_varint(DUMMY);
        dot.push(0x0a);
        dot.extend(encode_varint(ME));
        dot.extend(encode_varint(1));
        dot.extend(0u32.to_le_bytes());
        dot.extend(encode_varint(250));
        dot.extend(18_730_002u32.to_le_bytes());
        m.feed(2 * S, OPCODE_DOT, &dot);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 1250);
        assert!(e.players[0].skills.iter().any(|s| s.skill == 18_730_000));
        // A boss healing from our hit, named after us and our skill but from his effect
        // (Thamon's 1604660, level 11): not our damage.
        let mut heal = encode_varint(DUMMY);
        heal.push(0x0a);
        heal.extend(encode_varint(ME));
        heal.extend(encode_varint(2));
        heal.extend(160_466_011u32.to_le_bytes());
        heal.extend(encode_varint(4000));
        heal.extend(18_010_340u32.to_le_bytes());
        m.feed(3 * S, OPCODE_DOT, &heal);
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 1250);
    }

    #[test]
    fn one_row_per_skill() {
        let mut m = meter_as_me();
        // Judgment with specialties 3·4·5 (12243450), and 50 ms after each cast its extra
        // hit (12240347) with a cast ID of its own; then Punishing Strike's extra hit alone.
        for (i, t) in [S, 3 * S, 5 * S].into_iter().enumerate() {
            let cast = 10 + 2 * i as u8;
            m.feed(t, OPCODE_DAMAGE, &hit_full(12_243_450, 3000 + i as u64, cast, 0, None, 0));
            m.feed(t + 50_000, OPCODE_DAMAGE, &hit_full(12_240_347, 1000, cast + 1, 0, None, 0));
        }
        m.feed(6 * S, OPCODE_DAMAGE, &hit_full(12_060_057, 500, 40, 0, None, 0));
        let e = m.snapshot().encounter.unwrap();
        let me = &e.players[0];
        let judgment = me.skills.iter().find(|s| s.skill == 12_240_000).unwrap();
        assert_eq!((judgment.damage, judgment.hits), (3 * 3000 + 3 + 3 * 1000, 6));
        assert_eq!((judgment.min, judgment.max), (1000, 3002));
        assert_eq!(judgment.outcomes.casts, 3, "the extra hits are part of their casts");
        assert_eq!(me.skills.len(), 2, "{:?}", me.skills);
        // A skill seen only by its extra hits still has those as casts.
        let strike = me.skills.iter().find(|s| s.skill == 12_060_000).unwrap();
        assert_eq!(strike.outcomes.casts, 1);
        assert_eq!(me.outcomes.casts, 4);
        assert!((judgment.share + strike.share - 1.0).abs() < 1e-9);
        // The analysis keeps each hit as it came, for the specialties of each cast.
        let a = m.analysis(7 * S).unwrap();
        assert_eq!(a.hits.iter().filter(|h| h.skill == 12_240_347).count(), 3);
        assert_eq!(a.view.players[0].skills.len(), 2);
    }

    #[test]
    fn rows_follow_the_skill_data() {
        let mut m = meter_as_me();
        m.set_skill_groups(SkillGroups::from_names([
            (11_010_000, "Rending Blow"),
            (11_010_040, "Rending Blow"),
            (11_010_047, "Smashing Blow"),
        ]));
        m.feed(S, OPCODE_DAMAGE, &hit_full(11_010_040, 2000, 1, 0, None, 0));
        m.feed(S + 50_000, OPCODE_DAMAGE, &hit_full(11_010_047, 900, 2, 0, None, 0));
        m.feed(2 * S, OPCODE_DAMAGE, &hit_full(11_013_450, 2500, 3, 0, None, 0));
        let e = m.snapshot().encounter.unwrap();
        let rows: Vec<(u32, u64, u64)> =
            e.players[0].skills.iter().map(|s| (s.skill, s.damage, s.outcomes.casts)).collect();
        // A part the data names apart (Smashing Blow) keeps its row and its cast.
        assert_eq!(rows, [(11_010_000, 4500, 2), (11_010_047, 900, 1)]);
    }

    /// An HP update (0x8d00): entity, mask 0x02, one u64 stat: 0 (HP).
    fn hp_update(entity: u64, hp: u64) -> Vec<u8> {
        let mut p = encode_varint(entity);
        p.extend([0x02, 1, 0]);
        p.extend(hp.to_le_bytes());
        p
    }

    /// A heal-over-time tick (0x3805, flags 0x0b): target, flags, healer, instance, u32,
    /// what's left, amount, skill.
    fn heal(target: u64, healer: u64, skill: u32, amount: u64) -> Vec<u8> {
        let mut p = encode_varint(target);
        p.push(0x0b);
        p.extend(encode_varint(healer));
        p.extend(encode_varint(2093));
        p.extend(0u32.to_le_bytes());
        p.extend(encode_varint(0));
        p.extend(encode_varint(amount));
        p.extend(skill.to_le_bytes());
        p
    }

    #[test]
    fn your_class_is_what_you_are_playing_now() {
        // Started while you're in game: no login, no skill list. Your ID comes from your
        // stats, and nothing says your class yet.
        let mut m = Meter::default();
        let mut stats = encode_varint(ME);
        stats.extend([0, 0]);
        m.feed(0, OPCODE_SELF_STATS, &stats);
        assert_eq!((m.registry().self_id(), m.your_class()), (Some(ME), None));
        // The game tells you (and only you) of a cooldown: Chain Fist, a Brawler's.
        let mut cd = vec![1];
        cd.extend(19_420_000u32.to_le_bytes());
        cd.extend(encode_varint(9_400));
        m.feed(S, crate::cooldowns::OPCODE_COOLDOWN, &cd);
        assert_eq!(m.your_class(), Some(19));
        // Or you hit something, before any cooldown.
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &stats);
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 19_010_140, 1000));
        assert_eq!(m.your_class(), Some(19));
        // Someone else's skills say nothing of you.
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &stats);
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, 15772, 12_010_340, 1000));
        assert_eq!(m.your_class(), None);
        // A skill list (a login, or another character): its class, whatever came before.
        let mut list = vec![2, 0];
        for id in [13_010_000u32, 13_030_000] {
            list.extend(id.to_le_bytes());
            list.push(0);
        }
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 19_010_140, 1000));
        m.feed(3 * S, crate::cooldowns::OPCODE_SKILL_LIST, &list);
        assert_eq!(m.your_class(), Some(13));
    }

    /// A cast (`0x3802`) with a cooldown.
    fn cast_with(caster: u64, skill: u32, cooldown_ms: u32) -> Vec<u8> {
        let mut p = encode_varint(caster);
        p.push(0);
        p.extend(skill.to_le_bytes());
        p.extend([1, 0]);
        p.extend(encode_varint(caster));
        p.extend(0f32.to_le_bytes());
        p.extend([0, 0]);
        p.extend(encode_varint(u64::from(cooldown_ms)));
        p
    }

    /// `0x920e`: an effect put on a party member.
    fn party_effect(who: u64, effect: u32) -> Vec<u8> {
        let mut p = encode_varint(who);
        p.push(1);
        p.extend(effect.to_le_bytes());
        p
    }

    #[test]
    fn the_partys_cooldowns_are_its_members() {
        use crate::cooldowns::{OPCODE_COOLDOWN, OPCODE_PARTY_EFFECT};
        use crate::entities::tests::player_spawn;
        const TEMPLAR: u8 = 9;
        const CLERIC: u8 = 29;
        let mut m = meter_as_me();
        let seen = |m: &Meter, now: u64| {
            m.party_cooldowns(now)
                .into_iter()
                .map(|p| (p.entity, p.name.unwrap_or_default(), p.class_code, p.skills.iter().map(|s| (s.skill, s.remaining_ms)).collect::<Vec<_>>()))
                .collect::<Vec<_>>()
        };
        // Alone: you, and not a stranger.
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(500, "Orrin", TEMPLAR, None));
        m.feed(S, OPCODE_CAST, &cast_with(500, 12_450_030, 80_000));
        assert_eq!(seen(&m, S), [(ME, "Testmainchar".to_string(), None, vec![])]);
        // A party: its members from the start, whether or not they've cast, by class.
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(600, "Myrrine", CLERIC, None));
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(700, "Brannoc", TEMPLAR, None));
        m.feed(S, OPCODE_PARTY_ROSTER, &roster(&["Testmainchar", "Myrrine", "Brannoc"]));
        assert_eq!(seen(&m, S), [(ME, "Testmainchar".to_string(), None, vec![]), (600, "Myrrine".to_string(), Some(17), vec![]), (700, "Brannoc".to_string(), Some(12), vec![])]);
        // Yours: cast, then reset by the game.
        m.feed(2 * S, OPCODE_CAST, &cast_with(ME, 18_250_020, 110_000));
        assert_eq!(seen(&m, 3 * S)[0], (ME, "Testmainchar".to_string(), Some(18), vec![(18_250_020, 109_000)]));
        let mut reset = vec![1];
        reset.extend(18_250_000u32.to_le_bytes());
        reset.push(0);
        m.feed(4 * S, OPCODE_COOLDOWN, &reset);
        assert_eq!(seen(&m, 4 * S)[0].3, [(18_250_020, 0)]);
        // A member's: cast in view, then used again out of it. An effect of a skill that
        // isn't their class's isn't theirs, nor is yours told by one.
        m.feed(5 * S, OPCODE_CAST, &cast_with(700, 12_450_030, 80_000));
        m.feed(5 * S + 50_000, OPCODE_PARTY_EFFECT, &party_effect(700, 124_500_301));
        m.feed(100 * S, OPCODE_PARTY_EFFECT, &party_effect(700, 124_500_301));
        m.feed(100 * S, OPCODE_PARTY_EFFECT, &party_effect(600, 124_500_301));
        m.feed(100 * S, OPCODE_PARTY_EFFECT, &party_effect(ME, 182_500_201));
        let now = seen(&m, 110 * S);
        assert_eq!((&now[0].3[..], &now[1].3[..], &now[2].3[..]), (&[(18_250_020, 0)][..], &[][..], &[(12_450_030, 70_000)][..]));
        // Given another entity (a new map): still one of them, with what they had.
        m.feed(111 * S, OPCODE_PLAYER_SPAWN, &player_spawn(900, "Brannoc", TEMPLAR, None));
        m.feed(111 * S, OPCODE_CAST, &cast_with(900, 12_230_000, 100_000));
        let now = seen(&m, 111 * S);
        assert_eq!(now.len(), 3);
        assert_eq!((now[2].0, &now[2].3[..]), (900, &[(12_230_000, 100_000), (12_450_030, 69_000)][..]));
        assert!(m.party_cooldowns(111 * S)[2].skills.iter().all(|s| s.entity == 900));
        // Used out of view under the new one, once the old one's had run out: cooling, for as
        // long as it was last time, and not ready.
        assert_eq!(seen(&m, 199 * S)[2].3[1], (12_450_030, 0));
        m.feed(200 * S, OPCODE_PARTY_EFFECT, &party_effect(900, 124_500_301));
        assert_eq!(seen(&m, 210 * S)[2].3, [(12_230_000, 1_000), (12_450_030, 70_000)]);
        let banner = &m.party_cooldowns(210 * S)[2].skills[1];
        assert_eq!((banner.entity, banner.duration_ms, banner.since_ms), (900, 80_000, None));
        // Cast under it with a shorter cooldown, while the old one's would still run: its own.
        m.feed(220 * S, OPCODE_PARTY_EFFECT, &party_effect(700, 124_500_301));
        m.feed(230 * S, OPCODE_CAST, &cast_with(900, 12_450_030, 50_000));
        assert_eq!(seen(&m, 240 * S)[2].3[1], (12_450_030, 40_000));
        // Everyone `in_party` lets through, and nobody else.
        let r = m.registry();
        let let_in: HashSet<u64> = [ME, 500, 600, 700, 900].into_iter().filter(|id| r.in_party(*id)).collect();
        assert_eq!(r.party_entities(), let_in);
        assert_eq!(let_in.len(), 4);
    }

    /// The same casts as their caster got them and as another player in view did (two players'
    /// recordings of one party, 2027-01-01; the entities made up): since the evening of
    /// 2026-12-30 everyone else's say no cooldown and no charges. (Focused Defense was recorded
    /// by its caster only: as another player's it's made from that, the way Recuperation's two
    /// differ.)
    #[test]
    fn others_uses_count_though_their_casts_say_no_cooldown() {
        use crate::entities::tests::player_spawn;
        let bytes = |s: &str| s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect::<Vec<u8>>();
        const CLERIC: u8 = 29;
        const CHANTER: u32 = 18;
        // (skill, as another player's, as your own; what your own says)
        let healing_touch = ("09 00 b8 40 15 01 e3 00 09 de 0b d9 be a4 88 01 01 00", "09 00 b8 40 15 01 e3 00 09 de 0b d9 be a4 88 01 01 b6 9d 01");
        let recuperation = ("09 00 b8 7d 14 01 d4 00 09 5b 14 c5 bf d4 78 01 00", "09 0c b8 7d 14 01 d4 00 09 5b 14 c5 bf d4 78 01 00 01 fa 65");
        let focused_defense = ("09 00 74 cb 14 01 6d 00 09 ab f0 b2 42 90 4e 01 00", "09 0c 74 cb 14 01 6d 00 09 ab f0 b2 42 90 4e 01 00 01 f8 87 01");
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(9, "Orrin", CLERIC, None));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testmainchar", "Orrin"]));
        // (Whatever class the spawn says: these are a Chanter's.)
        let uses = |m: &Meter, now: u64| {
            let party = m.party_cooldowns(now);
            let p = party.iter().find(|p| p.entity == 9).unwrap();
            p.skills.iter().map(|s| (s.skill, s.remaining_ms, s.since_ms)).collect::<std::collections::BTreeSet<_>>()
        };
        for (at, (other, _)) in [(10, healing_touch), (12, recuperation), (13, focused_defense)] {
            let c = parse_cast(&bytes(other)).unwrap();
            assert_eq!((c.caster, c.cooldown_ms, c.charges, c.skill / 1_000_000), (9, 0, None, CHANTER));
            m.feed(at * S, OPCODE_CAST, &bytes(other));
        }
        assert_eq!(uses(&m, 15 * S), [(18_120_120, 0, Some(3_000)), (18_140_020, 0, Some(2_000)), (18_170_040, 0, Some(5_000))].into());
        // Again: from there.
        m.feed(33 * S, OPCODE_CAST, &bytes(healing_touch.0));
        assert!(uses(&m, 35 * S).contains(&(18_170_040, 0, Some(2_000))));
        // Benevolence, then one of its later parts (17160046), which come every 2 s as casts of
        // their own: not a use, with the skill cooling or by itself.
        let (press, part) = ("09 00 68 d7 05 01 2e 00 09 29 19 9e 42 f2 7e 01 00", "09 00 6e d7 05 01 2f 00 09 00 00 00 00 f2 7e 01 00");
        m.feed(36 * S, OPCODE_CAST, &bytes(part));
        assert!(uses(&m, 36 * S).iter().all(|(s, _, _)| *s != 17_160_040 && *s != 17_160_046));
        m.feed(40 * S, OPCODE_CAST, &bytes(press));
        m.feed(42 * S, OPCODE_CAST, &bytes(part));
        assert!(uses(&m, 45 * S).contains(&(17_160_040, 0, Some(5_000))));
        // Summon Resurrection charges (0x381c) and goes off as an ID ending in 1; the game then
        // says how long is left (0x9321).
        m.feed(50 * S, crate::cast::OPCODE_CHARGE_START, &bytes("09 00 ce 59 09 01 01 00 09 00 00 00 00 00 00 80 3f 00"));
        m.feed(52 * S, OPCODE_CAST, &bytes("09 00 cf 59 09 01 54 00 09 00 00 00 00 da 86 01 01 00"));
        assert!(uses(&m, 52 * S).contains(&(17_390_031, 0, Some(0))));
        m.feed(52 * S + 700_000, crate::cooldowns::OPCODE_PARTY_COOLDOWN, &bytes("01 09 ce 59 09 01 d4 8a 04"));
        assert!(uses(&m, 62 * S).contains(&(17_390_031, 57_600, None)));

        // Yours, as you get them: with their times, and the charge left.
        let mine = |s: &str| {
            let mut p = encode_varint(ME);
            p.extend(&bytes(s)[1..]);
            p
        };
        let mut m = meter_as_me();
        for (at, (_, own)) in [(10, healing_touch), (12, recuperation), (13, focused_defense)] {
            m.feed(at * S, OPCODE_CAST, &mine(own));
        }
        let yours = |m: &Meter| m.party_cooldowns(15 * S)[0].skills.iter().map(|s| (s.skill, s.remaining_ms, s.running)).collect::<std::collections::BTreeSet<_>>();
        let all = [(18_120_120, 10_050, 1), (18_140_020, 15_400, 1), (18_170_040, 15_150, 0)].into();
        assert_eq!(yours(&m), all);
        // One of yours that says none starts none.
        m.feed(14 * S, OPCODE_CAST, &mine(press));
        assert_eq!(yours(&m), all);
    }

    /// Power of the Storm on a member, and a hit of theirs that takes time off: as the messages
    /// come. None of it is asked of yours, which the game tells.
    #[test]
    fn a_members_storm_and_hits_are_followed() {
        use crate::buffs::{OPCODE_BUFF_APPLY, OPCODE_BUFF_REMOVE};
        let mut m = meter_with_member();
        m.feed(S, OPCODE_BUFF_APPLY, &effect_on(15772, 77, 182_500_411, 20_000, 9));
        for who in [15772, ME] {
            m.feed(2 * S, OPCODE_CAST, &cast_with(who, 11_400_040, 0));
            m.feed(3 * S, OPCODE_CAST, &cast_with(who, 11_400_047, 0));
        }
        let mut gone = encode_varint(15772);
        gone.extend([1, 0, 77, 1]);
        m.feed(4 * S, OPCODE_BUFF_REMOVE, &gone);
        m.feed(5 * S, OPCODE_CAST, &cast_with(15772, 11_250_040, 0));
        let party = m.party_cooldowns(6 * S);
        let member = party.iter().find(|p| p.entity == 15772).unwrap();
        assert_eq!(member.skills.iter().map(|s| (s.skill, s.storm, s.cut_ms)).collect::<std::collections::BTreeSet<_>>(), [(11_250_040, 0, 0), (11_400_040, 100, 1_000)].into());
        assert!(party.iter().filter(|p| p.is_self).all(|p| p.skills.iter().all(|s| s.cut_ms == 0)));
    }

    /// A member's uses, over two entities of theirs (a new map), and yours by the game's word.
    #[test]
    fn each_use_of_a_skill_with_two_runs_a_cooldown() {
        use crate::entities::tests::player_spawn;
        const CHANTER: u8 = 33;
        const DEFENSE: u32 = 18_140_020;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(700, "Orrin", CHANTER, None));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testmainchar", "Orrin"]));
        let theirs = |m: &Meter, now: u64| {
            let c = &m.party_cooldowns(now)[1].skills[0];
            (c.skill, c.uses, c.presses.clone(), crate::cooldowns::uses_running(&c.presses, c.uses.unwrap_or(1), |_| 20_000, &c.storms))
        };
        m.feed(10 * S, OPCODE_CAST, &cast_with(700, DEFENSE, 0));
        assert_eq!(theirs(&m, 13 * S), (DEFENSE, Some(2), vec![3_000], (17_000, 1)));
        // (Its hold's later parts end in 7 and 8: no uses.)
        m.feed(10 * S + 400_000, OPCODE_CAST, &cast_with(700, DEFENSE + 7, 0));
        m.feed(11 * S, OPCODE_CAST, &cast_with(700, DEFENSE + 8, 0));
        m.feed(20 * S, OPCODE_PLAYER_SPAWN, &player_spawn(900, "Orrin", CHANTER, None));
        m.feed(22 * S, crate::cooldowns::OPCODE_PARTY_EFFECT, &party_effect(900, 181_400_001));
        assert_eq!(theirs(&m, 22 * S), (DEFENSE, Some(2), vec![12_000, 0], (8_000, 2)));
        // Yours: both used, then the first back.
        for (at, (left, next)) in [(30, (1, 17_400)), (33, (0, 14_400))] {
            let mut p = cast_with(ME, DEFENSE, 0);
            let flags = encode_varint(ME).len();
            p[flags] = 12;
            p.push(left);
            p.extend(encode_varint(next));
            m.feed(at * S, OPCODE_CAST, &p);
        }
        let yours = |m: &Meter, now: u64| m.party_cooldowns(now)[0].skills.iter().map(|c| (c.remaining_ms, c.running)).collect::<Vec<_>>();
        assert_eq!(yours(&m, 40 * S), [(7_400, 2)]);
        // (Two seconds sooner than the cast had it.)
        m.feed(45 * S + 400_000, crate::cooldowns::OPCODE_USES, &[3, 0x74, 0xcb, 0x14, 1, 1, 0xf8, 0x87, 1]);
        assert_eq!(yours(&m, 46 * S), [(0, 1)]);
        m.feed(62 * S + 800_000, crate::cooldowns::OPCODE_USES, &[1, 0x74, 0xcb, 0x14, 1, 2]);
        assert_eq!(yours(&m, 62 * S + 800_000), [(0, 0)]);
    }

    /// A Cleric's Salvation with its third specialty puts its plain effect (172700001) on
    /// another member too, 50 ms before the Cleric's own (as recorded 2027-01-01): no use of the
    /// other's, though a Cleric without specialties gets that very effect from their own.
    #[test]
    fn a_salvation_given_by_another_is_not_a_use() {
        use crate::buffs::OPCODE_BUFF_APPLY;
        use crate::cooldowns::OPCODE_PARTY_EFFECT;
        use crate::entities::tests::player_spawn;
        const CLERIC: u8 = 29;
        const PLAIN: u32 = 172_700_001;
        const MS: u64 = 1_000;
        let party = || {
            let mut m = meter_as_me();
            m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(600, "Myrrine", CLERIC, None));
            m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(700, "Orrin", CLERIC, None));
            m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testmainchar", "Myrrine", "Orrin"]));
            m
        };
        let tells = |m: &mut Meter, at: u64, who: u64, effect: u32| {
            m.feed(at, OPCODE_PARTY_EFFECT, &party_effect(who, effect));
        };
        let puts = |m: &mut Meter, at: u64, by: u64, on: u64, effect: u32| {
            m.feed(at, OPCODE_BUFF_APPLY, &effect_on(on, at, effect, 3_000, by));
            m.feed(at, OPCODE_PARTY_EFFECT, &party_effect(on, effect));
        };
        // Who's used it, and how long ago.
        let used = |m: &Meter, now: u64| m.party_cooldowns(now).iter().flat_map(|p| p.skills.iter().map(|s| (s.entity, s.skill, s.since_ms.unwrap()))).collect::<Vec<_>>();

        // Both out of view, in either order: the one whose effect has a specialty.
        let mut m = party();
        tells(&mut m, 10 * S, 700, PLAIN);
        tells(&mut m, 10 * S + 50 * MS, 600, 172_700_201);
        assert_eq!(used(&m, 11 * S), [(600, 17_270_020, 950)]);
        let mut m = party();
        tells(&mut m, 10 * S, 600, 172_700_201);
        tells(&mut m, 10 * S + 50 * MS, 700, PLAIN);
        assert_eq!(used(&m, 11 * S), [(600, 17_270_020, 1_000)]);

        // By itself it's a use, and one given later leaves that as it was.
        let mut m = party();
        tells(&mut m, 10 * S, 700, PLAIN);
        assert_eq!(used(&m, 11 * S), [(700, 17_270_000, 1_000)]);
        tells(&mut m, 60 * S, 700, PLAIN);
        tells(&mut m, 60 * S + 50 * MS, 600, 172_700_201);
        assert_eq!(used(&m, 61 * S), [(600, 17_270_020, 950), (700, 17_270_000, 51_000)]);

        // In view the game says who put it there, whatever theirs looks like.
        let mut m = party();
        puts(&mut m, 10 * S, 600, 700, PLAIN);
        puts(&mut m, 10 * S + 50 * MS, 600, 600, PLAIN);
        assert_eq!(used(&m, 11 * S), [(600, 17_270_000, 950)]);

        // Given by you, whose own is never told by an effect.
        let mut m = party();
        tells(&mut m, 10 * S, 700, PLAIN);
        tells(&mut m, 10 * S + 50 * MS, ME, 172_700_201);
        assert_eq!(used(&m, 11 * S), []);

        // Two Clerics' own, a second apart; and one whose cast was seen, just before the other's.
        let mut m = party();
        tells(&mut m, 10 * S, 700, PLAIN);
        tells(&mut m, 11 * S, 600, 172_700_201);
        assert_eq!(used(&m, 11 * S), [(600, 17_270_020, 0), (700, 17_270_000, 1_000)]);
        m.feed(30 * S, OPCODE_CAST, &cast_with(700, 17_270_000, 0));
        puts(&mut m, 30 * S + 50 * MS, 700, 700, PLAIN);
        tells(&mut m, 30 * S + 100 * MS, 600, 172_700_201);
        assert_eq!(used(&m, 31 * S), [(600, 17_270_020, 900), (700, 17_270_000, 1_000)]);
    }

    #[test]
    fn a_players_row_says_their_server() {
        use crate::entities::tests::player_spawn;
        let mut m = meter_as_me();
        m.set_scope(Scope::Everyone);
        // A stranger in a legion, one in none, and one in your party (its roster says 2503).
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(500, "Orrin", 9, Some(2505)));
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(600, "Myrrine", 29, None));
        m.feed(0, OPCODE_PLAYER_SPAWN, &player_spawn(700, "Brannoc", 9, None));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testmainchar", "Brannoc"]));
        let mut vitals = encode_varint(700);
        for v in [1000u32, 2000, 100, 200] {
            vitals.extend(v.to_le_bytes());
        }
        m.feed(0, hp::OPCODE_PARTY_VITALS, &vitals);
        for id in [ME, 500, 600, 700] {
            m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, id, 12_010_340, id));
        }
        let rows = m.snapshot().encounter.unwrap().players;
        let server = |id: u64| rows.iter().find(|p| p.id == id).unwrap().server;
        assert_eq!([ME, 500, 600, 700].map(server), [Some(2503), Some(2505), None, Some(2503)]);
        // Saved with the fight, and a fight saved before it was read still opens.
        let mut json = serde_json::to_value(&rows[0]).unwrap();
        assert_eq!(json["server"], rows[0].server.map_or(serde_json::Value::Null, Into::into));
        json.as_object_mut().unwrap().remove("server");
        assert_eq!(serde_json::from_value::<PlayerRow>(json).unwrap().server, None);
    }

    /// What the combat text has, as (kind, amount, skill) and whatever else is asked.
    fn text(m: &Meter) -> Vec<(Kind, u64, u32)> {
        m.combat_text().since(0, usize::MAX).iter().map(|e| (e.kind, e.amount, e.skill)).collect()
    }

    #[test]
    fn combat_text_has_what_you_deal_take_and_heal() {
        const MOB: u64 = 31865;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        // Your hit, a crit from behind, a multi-hit, and one the mob evaded.
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 1000));
        m.feed(S, OPCODE_DAMAGE, &hit_full(18_040_350, 7000, 5, 3, Some((0, 1)), 0));
        m.feed(S, OPCODE_DAMAGE, &hit_full(18_050_000, 900, 6, 2, None, 3));
        // (No damage flag, result 1: evaded.)
        let mut evaded = encode_varint(DUMMY);
        evaded.extend(0u16.to_le_bytes());
        evaded.extend(encode_varint(ME));
        evaded.extend(18_050_000u32.to_le_bytes());
        evaded.extend([7, 1]);
        evaded.extend(0u32.to_le_bytes());
        evaded.extend(1u32.to_le_bytes());
        evaded.extend(encode_varint(0));
        evaded.extend(1u16.to_le_bytes());
        m.feed(S, OPCODE_DAMAGE, &evaded);
        // Someone else's hit on it isn't yours; the mob's on you is taken, its on them isn't.
        m.feed(2 * S, OPCODE_DAMAGE, &hit(MOB, 15772, 12_010_340, 9000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(ME, MOB, 100_018, 500));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(15772, MOB, 100_018, 999));
        // Your tick on the mob, and a boss's healing named after you (not yours).
        let tick = |effect: u32, amount: u64| {
            let mut p = encode_varint(MOB);
            p.push(0x0a);
            p.extend(encode_varint(ME));
            p.extend(encode_varint(1));
            p.extend(effect.to_le_bytes());
            p.extend(encode_varint(amount));
            p.extend(18_730_002u32.to_le_bytes());
            p
        };
        m.feed(3 * S, OPCODE_DOT, &tick(1_873_000_211, 250));
        m.feed(3 * S, OPCODE_DOT, &tick(160_466_011, 4000));
        let all = m.combat_text().since(0, usize::MAX);
        assert_eq!(
            all.iter().map(|e| (e.kind, e.amount, e.skill, e.other)).collect::<Vec<_>>(),
            [
                (Kind::Dealt, 1000, 18_010_340, MOB),
                (Kind::Dealt, 7000, 18_040_350, DUMMY),
                (Kind::Dealt, 900, 18_050_000, DUMMY),
                (Kind::Dealt, 0, 18_050_000, DUMMY),
                (Kind::Taken, 500, 100_018, MOB),
                (Kind::Dealt, 250, 18_730_002, MOB),
            ]
        );
        assert_eq!(all.iter().map(|e| e.seq).collect::<Vec<_>>(), [1, 2, 3, 4, 5, 6]);
        assert!(all[1].crit && all[1].back && !all[0].crit && !all[0].back);
        assert_eq!((all[2].hits, all[3].miss, all[3].crit), (3, Some(Miss::Evaded), false));
        assert!(all[5].tick && !all[0].tick);
        // A widget that has seen the first four gets the rest.
        assert_eq!(m.combat_text().since(4, 50).len(), 2);
    }

    #[test]
    fn combat_text_says_front_and_life_steal() {
        let mut m = meter_as_me();
        // From the side, from behind, from the front (perfect and double too), and from
        // somewhere we don't know.
        for (n, position) in [0, 1, 2, 3].into_iter().enumerate() {
            m.feed(S + n as u64, OPCODE_DAMAGE, &hit_from(DUMMY, ME, 1000, position));
        }
        m.feed(2 * S, OPCODE_DAMAGE, &hit_full(18_050_000, 900, 6, 2, Some((0x04 | 0x08, 2)), 3));
        // Said nothing of where from: neither.
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        // The mob's on you, from the front (with a skill of its own: a player's would wait
        // for your HP).
        let mut on_me = hit_from(ME, DUMMY, 500, 2);
        let skill = encode_varint(ME).len() + 2 + encode_varint(DUMMY).len();
        on_me[skill..skill + 4].copy_from_slice(&100_018u32.to_le_bytes());
        m.feed(2 * S, OPCODE_DAMAGE, &on_me);
        let all = m.combat_text().since(0, usize::MAX);
        assert_eq!(
            all.iter().map(|e| (e.kind, e.back, e.front)).collect::<Vec<_>>(),
            [
                (Kind::Dealt, false, false),
                (Kind::Dealt, true, false),
                (Kind::Dealt, false, true),
                (Kind::Dealt, false, false),
                (Kind::Dealt, false, true),
                (Kind::Dealt, false, false),
                (Kind::Taken, false, true),
            ]
        );
        assert!(all[4].perfect && all[4].double && !all[4].crit);
        assert!(all.iter().all(|e| !e.drain));

        // A hit that gives you HP back: the HP as life steal, the hit as any other.
        let seen = m.combat_text().last();
        let mut drain = encode_varint(DUMMY);
        drain.extend(0x406u16.to_le_bytes());
        drain.extend(encode_varint(ME));
        drain.extend(18_010_340u32.to_le_bytes());
        drain.extend([1, 2, 0, 0, 1]); // cast, result, then the block: from behind
        drain.extend(0u32.to_le_bytes());
        drain.extend(1u32.to_le_bytes());
        drain.extend(encode_varint(0));
        drain.extend(encode_varint(1352));
        drain.extend(1u16.to_le_bytes());
        drain.extend(encode_varint(497));
        m.feed(3 * S, OPCODE_DAMAGE, &drain);
        // A tick of healing on you is a heal.
        let mut heal = encode_varint(ME);
        heal.push(0x0b);
        heal.extend(encode_varint(ME));
        heal.extend(encode_varint(42));
        heal.extend(0u32.to_le_bytes());
        heal.extend(encode_varint(1));
        heal.extend(encode_varint(783));
        heal.extend(18_730_002u32.to_le_bytes());
        m.feed(4 * S, OPCODE_DOT, &heal);
        let new = m.combat_text().since(seen, usize::MAX);
        assert_eq!(new.iter().map(|e| (e.kind, e.amount, e.back, e.tick, e.drain)).collect::<Vec<_>>(), [
            (Kind::Healed, 497, false, false, true),
            (Kind::Dealt, 1352, true, false, false),
            (Kind::Healed, 783, false, true, false),
        ]);
    }

    /// Your own row's DPS in the whole snapshot, which [`Meter::my_dps`] must equal.
    fn row_dps(m: &Meter) -> Option<f64> {
        m.snapshot().encounter?.players.iter().find(|p| p.is_self).map(|p| p.dps)
    }

    #[test]
    fn my_dps_is_your_own_rows() {
        const ADD: u64 = 31865;
        // Nothing yet, and a fight before the meter knows who you are: no row of yours.
        let mut m = Meter::default();
        assert_eq!(m.my_dps(), None);
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, 777, 11_010_340, 5000));
        assert!(m.snapshot().encounter.is_some());
        assert_eq!((m.my_dps(), row_dps(&m)), (None, None));

        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(777, "Stranger"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        let everywhere = |m: &mut Meter, what: &str| {
            [Scope::Mine, Scope::Party, Scope::Everyone].map(|scope| {
                m.set_scope(scope);
                let dps = m.my_dps();
                assert_eq!(dps, row_dps(m), "{what}, {scope:?}");
                assert_eq!(m.target_and_dps(), (m.snapshot().target, dps), "{what}, {scope:?}");
                dps
            })
        };
        // In party scope from the start, so the party's own targets are the fight's.
        m.set_scope(Scope::Party);
        // Others before you, one of them on a target you never touch.
        m.feed(S, OPCODE_DAMAGE, &hit(55555, 15772, 12_010_340, 4000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(BOSS, 777, 11_010_340, 9000));
        assert_eq!(everywhere(&mut m, "before your first hit"), [None; 3]);
        // One hit: a second at least.
        m.set_scope(Scope::Party);
        m.feed(3 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 1000));
        assert_eq!(everywhere(&mut m, "your first hit"), [Some(1000.0), Some(500.0), Some(500.0)]);
        // On a second target too, a tick, and the others going on after your last hit.
        m.set_scope(Scope::Party);
        m.feed(5 * S, OPCODE_DAMAGE, &hit(ADD, ME, 18_010_340, 2500));
        m.feed(6 * S, OPCODE_DOT, &dot(BOSS, 328));
        m.feed(7 * S + 300_000, OPCODE_DAMAGE, &hit(BOSS, 15772, 12_010_340, 700));
        m.feed(8 * S + 900_000, OPCODE_DAMAGE, &hit(BOSS, 777, 11_010_340, 9000));
        let live = everywhere(&mut m, "a fight");
        // The same damage over yours, the party's and everyone's time.
        assert_eq!(live[0], Some(3828.0 / 3.0));
        assert!(live[0] > live[1] && live[1] > live[2], "{live:?}");
        // Over (you're long out of it): still the last fight's.
        m.tick(100 * S);
        assert!(!m.snapshot().encounter.unwrap().active);
        assert_eq!(everywhere(&mut m, "the last fight"), live);
        // The next fight's from its first hit, not the last one's.
        m.set_scope(Scope::Mine);
        m.feed(200 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 600));
        assert_eq!(everywhere(&mut m, "the next fight")[0], Some(600.0));
    }

    /// Where your last counted hit landed from, and on what.
    fn landed(m: &Meter) -> Option<(LandedFrom, u64)> {
        m.attack_direction().last(false).map(|h| (h.from, h.target))
    }

    /// A hit of yours on `target` landing from `position` (0 side, 1 back, 2 front).
    fn hit_from(target: u64, attacker: u64, dmg: u64, position: u8) -> Vec<u8> {
        let mut p = encode_varint(target);
        p.extend(0x06u16.to_le_bytes());
        p.extend(encode_varint(attacker));
        p.extend(18_010_340u32.to_le_bytes());
        p.extend([1, 2, 0, 0, position]); // cast, result, then the block
        p.extend(0u32.to_le_bytes());
        p.extend(1u32.to_le_bytes());
        p.extend(encode_varint(0));
        p.extend(encode_varint(dmg));
        p.extend(1u16.to_le_bytes());
        p
    }

    /// You picking a target (0: none).
    fn your_target(entity: u64) -> Vec<u8> {
        [vec![0, 0, 0], encode_varint(entity)].concat()
    }

    #[test]
    fn the_attack_direction_is_your_last_direct_hits() {
        let mut m = meter_as_me();
        assert_eq!((landed(&m), m.attack_direction().seq()), (None, 0));
        // The newest at once, whatever was before; a multi-hit is one hit with one position.
        for (n, (position, from)) in [(1, LandedFrom::Back), (2, LandedFrom::Front), (0, LandedFrom::Side), (1, LandedFrom::Back)].into_iter().enumerate() {
            m.feed(S + n as u64, OPCODE_DAMAGE, &hit_from(DUMMY, ME, 1000, position));
            assert_eq!((landed(&m), m.attack_direction().seq()), (Some((from, DUMMY)), n as u64 + 1));
        }
        m.feed(2 * S, OPCODE_DAMAGE, &hit_full(18_050_000, 900, 6, 2, Some((0, 2)), 3));
        assert_eq!(landed(&m), Some((LandedFrom::Front, DUMMY)));
        // The side is told by the block left out.
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        assert_eq!(landed(&m), Some((LandedFrom::Side, DUMMY)));
        assert_eq!(m.attack_direction().last(false).map(|h| (h.ts_us, h.boss)), Some((3 * S, false)));
        // Before the meter knows who you are, nobody's.
        let mut m = Meter::default();
        m.feed(S, OPCODE_DAMAGE, &hit_from(DUMMY, ME, 1000, 1));
        assert_eq!(landed(&m), None);
    }

    #[test]
    fn what_doesnt_say_where_you_stand_leaves_the_attack_direction_alone() {
        const SUMMON: u64 = 52001;
        const GROUND: u64 = 52002;
        const OTHER: u64 = 5502;
        const UNOWNED: u64 = 5503;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_190, Some(ME as u32)));
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(GROUND, 2_920_011, Some(ME as u32)));
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(OTHER, 2_920_190, Some(15772)));
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(UNOWNED, 2_920_190, None));
        assert_eq!(m.registry().credited(SUMMON), ME);
        m.feed(S, OPCODE_DAMAGE, &hit_from(DUMMY, ME, 1000, 1));
        let seq = m.attack_direction().seq();
        let mut nothing_new = |what: &str, opcode: u16, payload: &[u8]| {
            m.feed(2 * S, opcode, payload);
            assert_eq!((landed(&m), m.attack_direction().seq()), (Some((LandedFrom::Back, DUMMY)), seq), "{what}");
        };
        let mut tick = encode_varint(DUMMY);
        tick.push(0x0a);
        tick.extend(encode_varint(ME));
        tick.extend(encode_varint(1));
        tick.extend(1_873_000_211u32.to_le_bytes());
        tick.extend(encode_varint(250));
        tick.extend(18_730_002u32.to_le_bytes());
        nothing_new("a tick", OPCODE_DOT, &tick);
        nothing_new("your summon's hit", OPCODE_DAMAGE, &hit_from(DUMMY, SUMMON, 3000, 2));
        nothing_new("your ground object's hit", OPCODE_DAMAGE, &hit(DUMMY, GROUND, 15_280_142, 3000));
        nothing_new("another player's hit", OPCODE_DAMAGE, &hit_from(DUMMY, 15772, 3000, 2));
        nothing_new("a hit of 1", OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1));
        nothing_new("a hit of 0", OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 0));
        nothing_new("damage you reflect", OPCODE_DAMAGE, &reflected_hit(DUMMY, ME, 500));
        nothing_new("a hit on a player", OPCODE_DAMAGE, &hit_from(15772, ME, 800, 2));
        nothing_new("a hit on yourself", OPCODE_DAMAGE, &hit(ME, ME, 18_170_010, 800));
        nothing_new("a hit on a summon", OPCODE_DAMAGE, &hit_from(OTHER, ME, 800, 2));
        nothing_new("a hit on a summon, whose isn't known", OPCODE_DAMAGE, &hit_from(UNOWNED, ME, 800, 2));
        nothing_new("a hit on you", OPCODE_DAMAGE, &hit_from(ME, DUMMY, 800, 2));
        nothing_new("a position we don't know", OPCODE_DAMAGE, &hit_from(DUMMY, ME, 800, 3));
        // An evaded one: no damage at all.
        let mut evaded = encode_varint(DUMMY);
        evaded.extend(0u16.to_le_bytes());
        evaded.extend(encode_varint(ME));
        evaded.extend(18_050_000u32.to_le_bytes());
        evaded.extend([7, 1]);
        evaded.extend([0; 9]);
        evaded.extend(1u16.to_le_bytes());
        nothing_new("a miss", OPCODE_DAMAGE, &evaded);
    }

    #[test]
    fn the_attack_direction_is_on_the_target_you_picked() {
        const ADD: u64 = 31865;
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        // Hit first, picked a moment later (the game picks what you hit): it stays.
        m.feed(S, OPCODE_DAMAGE, &hit_from(BOSS, ME, 1000, 1));
        m.feed(S + 10, state::OPCODE_YOUR_TARGET, &your_target(BOSS));
        assert_eq!(landed(&m), Some((LandedFrom::Back, BOSS)));
        // The same move reaching an add says nothing of the boss.
        m.feed(S + 20, OPCODE_DAMAGE, &hit_from(ADD, ME, 1000, 2));
        assert_eq!(landed(&m), Some((LandedFrom::Back, BOSS)));
        // Picked again: no change. Another picked: gone at once, and its hits count now.
        m.feed(S + 30, state::OPCODE_YOUR_TARGET, &your_target(BOSS));
        assert_eq!(landed(&m), Some((LandedFrom::Back, BOSS)));
        let seq = m.attack_direction().seq();
        m.feed(S + 40, state::OPCODE_YOUR_TARGET, &your_target(ADD));
        assert_eq!((landed(&m), m.attack_direction().seq()), (None, seq + 1));
        m.feed(S + 50, OPCODE_DAMAGE, &hit_from(BOSS, ME, 1000, 1));
        assert_eq!(landed(&m), None);
        m.feed(S + 60, OPCODE_DAMAGE, &hit_from(ADD, ME, 1000, 2));
        assert_eq!(landed(&m), Some((LandedFrom::Front, ADD)));
        // None picked, or a party member (to heal), or yourself: whatever you hit last.
        for (n, picked) in [0, 15772, ME].into_iter().enumerate() {
            let at = 2 * S + n as u64 * 100;
            m.feed(at, state::OPCODE_YOUR_TARGET, &your_target(picked));
            assert_eq!(landed(&m), None);
            m.feed(at + 1, OPCODE_DAMAGE, &hit_from(BOSS, ME, 1000, 1));
            assert_eq!(landed(&m), Some((LandedFrom::Back, BOSS)));
            m.feed(at + 2, OPCODE_DAMAGE, &hit_from(ADD, ME, 1000, 2));
            assert_eq!(landed(&m), Some((LandedFrom::Front, ADD)));
            // (Only bosses: the add's hit doesn't take the boss's away.)
            assert_eq!(m.attack_direction().last(true).map(|h| (h.from, h.target, h.boss)), Some((LandedFrom::Back, BOSS, true)));
        }
    }

    #[test]
    fn a_death_or_a_new_login_clears_the_attack_direction() {
        let mut m = meter_with_boss();
        m.feed(0, state::OPCODE_YOUR_TARGET, &your_target(BOSS));
        m.feed(S, OPCODE_DAMAGE, &hit_from(BOSS, ME, 1000, 1));
        // Something else's death doesn't.
        m.feed(S + 1, OPCODE_DEATH, &death(31865, 18_010_340, ME));
        assert_eq!(landed(&m), Some((LandedFrom::Back, BOSS)));
        m.feed(S + 2, OPCODE_DEATH, &death(BOSS, 18_010_340, ME));
        assert_eq!((landed(&m), m.attack_direction().last(true)), (None, None));
        // Nor does what still lands on the corpse bring it back, and the dead one, though
        // still picked, doesn't keep the next foe's from showing.
        m.feed(S + 3, OPCODE_DAMAGE, &hit_from(BOSS, ME, 1000, 1));
        assert_eq!(landed(&m), None);
        m.feed(S + 4, OPCODE_DAMAGE, &hit_from(DUMMY, ME, 1000, 2));
        assert_eq!(landed(&m), Some((LandedFrom::Front, DUMMY)));
        // Gone from view as dead, with no death told.
        let mut gone = encode_varint(DUMMY);
        gone.extend([0, REMOVED_DIED]);
        m.feed(S + 5, state::OPCODE_NPC_REMOVED, &gone);
        assert_eq!(landed(&m), None);
        // A boss that died out of view: the game's notice that its kind was killed. (Another
        // kind's says nothing of it.)
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit_from(BOSS, ME, 1000, 1));
        m.feed(S + 1, state::OPCODE_MIDBOSS_KILLED, &2_400_003u32.to_le_bytes());
        assert_eq!(landed(&m), Some((LandedFrom::Back, BOSS)));
        m.feed(S + 2, state::OPCODE_MIDBOSS_KILLED, &2_400_002u32.to_le_bytes());
        assert_eq!((landed(&m), m.attack_direction().last(true)), (None, None));
        // A new login (your entity is another): gone, and the numbering goes on.
        m.feed(2 * S, OPCODE_DAMAGE, &hit_from(31866, ME, 1000, 1));
        let seq = m.attack_direction().seq();
        assert_eq!(landed(&m), Some((LandedFrom::Back, 31866)));
        m.feed(3 * S, OPCODE_SELF_SPAWN, &spawn(3659, "Testmainchar"));
        assert_eq!((landed(&m), m.attack_direction().seq()), (None, seq + 1));
    }

    #[test]
    fn combat_text_has_your_falls() {
        let mut m = meter_as_me();
        let fall = |who: u64, amount: u64| [encode_varint(who), encode_varint(amount)].concat();
        m.feed(S, damage::OPCODE_FALL, &fall(ME, 2520));
        // Someone else's fall isn't yours.
        m.feed(S, damage::OPCODE_FALL, &fall(15772, 900));
        let all = m.combat_text().since(0, usize::MAX);
        assert_eq!(all.iter().map(|e| (e.kind, e.amount, e.skill, e.fall)).collect::<Vec<_>>(), [(Kind::Taken, 2520, 0, true)]);
    }

    #[test]
    fn combat_text_has_healing_by_what_it_restored() {
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        // Your Recuperation's tick on you, Testy's chant on you, yours on Testy; a
        // stranger's on a stranger is nothing of yours.
        m.feed(S, OPCODE_DOT, &heal(ME, ME, 18_120_120, 976));
        m.feed(S, OPCODE_DOT, &heal(ME, 15772, 18_730_002, 200));
        m.feed(S, OPCODE_DOT, &heal(15772, ME, 18_120_120, 300));
        m.feed(S, OPCODE_DOT, &heal(2787, 2787, 17_090_140, 700));
        assert_eq!(text(&m), [(Kind::Healed, 976, 18_120_120), (Kind::Healed, 200, 18_730_002), (Kind::Heal, 300, 18_120_120)]);
        // A heal you cast on yourself: what your HP rose by, not what it said (the rest
        // was overheal). A shield looks the same, and your HP doesn't rise: nothing.
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(ME, 5000));
        m.feed(2 * S + 10, OPCODE_DAMAGE, &hit(ME, ME, 18_170_010, 1000));
        m.feed(2 * S + 10, hp::OPCODE_HP, &hp_update(ME, 5600));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(ME, ME, 18_720_001, 700));
        // Your heal on Testy, when their HP rises.
        m.feed(4 * S, hp::OPCODE_HP, &hp_update(15772, 3000));
        m.feed(4 * S + 10, OPCODE_DAMAGE, &hit(15772, ME, 18_170_010, 800));
        m.feed(4 * S + 10, hp::OPCODE_HP, &hp_update(15772, 3800));
        assert_eq!(text(&m)[3..], [(Kind::Healed, 600, 18_170_010), (Kind::Heal, 800, 18_170_010)]);
    }

    #[test]
    fn combat_text_tells_a_strangers_heal_from_an_enemys_hit() {
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(2787, "Stranger"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.feed(S, hp::OPCODE_HP, &hp_update(ME, 5000));
        // A stranger's skill on you, and your HP falls: damage taken.
        m.feed(2 * S, OPCODE_DAMAGE, &hit(ME, 2787, 13_010_000, 400));
        assert!(text(&m).is_empty(), "not until your HP says which");
        m.feed(2 * S + 10, hp::OPCODE_HP, &hp_update(ME, 4600));
        assert_eq!(text(&m), [(Kind::Taken, 400, 13_010_000)]);
        // A stranger's skill on you, and your HP rises: their heal.
        m.feed(3 * S, OPCODE_DAMAGE, &hit(ME, 2787, 17_100_010, 300));
        m.feed(3 * S + 10, hp::OPCODE_HP, &hp_update(ME, 4900));
        assert_eq!(text(&m)[1..], [(Kind::Healed, 300, 17_100_010)]);
        // Your party's skill on you is never damage, whatever your HP does next.
        m.feed(4 * S, OPCODE_DAMAGE, &hit(ME, 15772, 18_170_010, 250));
        m.feed(4 * S + 10, hp::OPCODE_HP, &hp_update(ME, 4000));
        assert_eq!(text(&m).len(), 2);
        // Yours on a stranger: damage when their HP falls, and nothing if it never says.
        m.feed(5 * S, hp::OPCODE_HP, &hp_update(2787, 9000));
        m.feed(6 * S, OPCODE_DAMAGE, &hit(2787, ME, 18_010_340, 1200));
        m.feed(6 * S + 10, hp::OPCODE_HP, &hp_update(2787, 7800));
        m.feed(7 * S, OPCODE_DAMAGE, &hit(2787, ME, 18_010_340, 1300));
        m.feed(9 * S, hp::OPCODE_HP, &hp_update(2787, 6500));
        assert_eq!(text(&m)[2..], [(Kind::Dealt, 1200, 18_010_340)]);
    }

    #[test]
    fn heals_and_damage_taken_get_their_own_rows() {
        const MOB: u64 = 31865;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(2787, "Stranger"));
        // Before the fight: not counted.
        m.feed(0, OPCODE_DOT, &heal(ME, ME, 18_120_120, 50));
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 1000));
        // The mob hits you twice and Testy once (Testy isn't fighting it: not counted).
        m.feed(2 * S, OPCODE_DAMAGE, &hit(ME, MOB, 100_018, 500));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(ME, MOB, 100_018, 300));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(15772, MOB, 100_018, 999));
        // Your Recuperation, Testy's chant on you, and a stranger healing a stranger.
        m.feed(4 * S, OPCODE_DOT, &heal(ME, ME, 18_120_120, 976));
        // A heal you cast on yourself comes as a hit on yourself, then HP rises: it counts
        // what HP rose by (600 of 1000; the rest was overheal). A shield looks the same but
        // HP doesn't rise. Regeneration and creature skills don't count.
        m.feed(4 * S, hp::OPCODE_HP, &hp_update(ME, 5000));
        m.feed(4 * S + 10, OPCODE_DAMAGE, &hit(ME, ME, 18_170_010, 1000));
        m.feed(4 * S + 10, hp::OPCODE_HP, &hp_update(ME, 5600));
        m.feed(4 * S + 300_000, OPCODE_DAMAGE, &hit(ME, ME, 18_720_001, 700));
        m.feed(4 * S + 600_000, OPCODE_DAMAGE, &hit(ME, ME, 1_010_000, 500));
        m.feed(4 * S + 600_000, hp::OPCODE_HP, &hp_update(ME, 6100));
        m.feed(4 * S + 700_000, OPCODE_DAMAGE, &hit(MOB, MOB, 16_990_004, 9_999));
        m.feed(5 * S, OPCODE_DOT, &heal(ME, 15772, 18_730_002, 200));
        m.feed(5 * S, OPCODE_DOT, &heal(2787, 2787, 17_090_140, 700));

        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 1000, "heals and hits on you aren't damage dealt");
        let healing: Vec<(&str, u64)> = e.healing.iter().map(|p| (p.name.as_str(), p.damage)).collect();
        assert_eq!(healing, [("Testmainchar", 1576)], "mine: only your healing");
        assert_eq!(e.total_healing, 1576);
        let self_heal = e.healing[0].skills.iter().find(|s| s.skill == 18_170_000).unwrap();
        assert_eq!(self_heal.damage, 600, "what HP rose by, not the 1000 the message said");
        assert!(!e.healing[0].skills.iter().any(|s| s.skill == 18_720_000), "a shield isn't a heal");
        assert_eq!(e.taken.len(), 1);
        assert_eq!((e.taken[0].id, e.taken[0].damage, e.total_taken), (ME, 800, 800));
        assert_eq!(e.taken[0].skills[0].skill, 100_018);
        assert_eq!(e.taken[0].class_code, Some(18), "class from your damage, not the mob's skill");

        let a = m.analysis(6 * S).unwrap();
        assert_eq!(a.heals.len(), 2, "mine: your two heals, not Testy's");
        assert_eq!(a.taken.iter().map(|h| (h.t, h.damage)).collect::<Vec<_>>(), [(1000, 500), (2000, 300)]);
        assert!(a.names.contains_key(&MOB));

        // Everyone: Testy's chant on you and the stranger's heal count too.
        m.set_scope(Scope::Everyone);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.healing.len(), 3);
        let healer = e.healing.iter().find(|p| p.name == "Testy").unwrap();
        assert_eq!((healer.damage, healer.skills[0].skill), (200, 18_730_000));
    }

    #[test]
    fn incoming_damage_is_what_was_taken_in_the_window() {
        const MOB: u64 = 31865;
        const MEMBER: u64 = 15772;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(MEMBER, "Testchanter"));
        // No fight yet: nothing.
        assert_eq!(m.taken_recent(ME, S, 3 * S), 0);
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 1000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(ME, MOB, 100_018, 500));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(ME, MOB, 100_018, 300));
        m.feed(5 * S, OPCODE_DAMAGE, &hit(ME, MOB, 100_018, 200));
        // The last 3 s at 5.5 s: the hits at 4 and 5 s; the one at 2 s is out of it.
        assert_eq!(m.taken_recent(ME, 5 * S + S / 2, 3 * S), 500);
        assert_eq!(m.taken_recent(ME, 4 * S + S / 2, 3 * S), 800);
        // Only theirs: nothing was taken by anyone else.
        assert_eq!(m.taken_recent(MEMBER, 5 * S + S / 2, 3 * S), 0);
        assert_eq!(m.taken_recent(ME, 9 * S, 3 * S), 0);
    }

    #[test]
    fn a_players_heal_on_an_ally_counts_when_their_hp_rises() {
        const MOB: u64 = 31865;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.set_scope(Scope::Everyone);
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 1000));
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, 15772, 17_010_340, 1000));
        // Testy (a Cleric) heals you for 956: your HP rises by 956. Then 900 more when
        // you're nearly full: it rises by 34.
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(ME, 5000));
        m.feed(2 * S + 10, OPCODE_DAMAGE, &hit(ME, 15772, 17_800_001, 956));
        m.feed(2 * S + 10, hp::OPCODE_HP, &hp_update(ME, 5956));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(ME, 15772, 17_800_001, 900));
        m.feed(3 * S, hp::OPCODE_HP, &hp_update(ME, 5990));
        // A buff on you that doesn't raise HP isn't a heal.
        m.feed(4 * S, OPCODE_DAMAGE, &hit(ME, 15772, 17_720_001, 500));
        let e = m.snapshot().encounter.unwrap();
        let healer = e.healing.iter().find(|p| p.name == "Testy").unwrap();
        assert_eq!((healer.damage, healer.skills.len()), (990, 1));
        assert_eq!(e.total_damage, 2000, "heals aren't damage");
    }

    /// Mob 17151 (type 2400002) coming into view with 76,643 of 119,700 HP (from test D),
    /// on a meter that takes its type as a boss's.
    fn meter_with_boss() -> Meter {
        let mut m = meter_as_me();
        m.set_boss_types([2_400_002]);
        let spawn = [
            0xff, 0x85, 0x01, 0x05, 0x20, 0x00, 0x02, 0x9f, 0x24, 0x00, 0x40, 0x02, 0xcc, 0x98, 0xa6, 0xc7, 0xd3, 0xef,
            0xaa, 0xc7, 0x00, 0xd4, 0xe1, 0x46, 0x15, 0xdd, 0x3f, 0x43, 0x70, 0x88, 0x01, 0xe3, 0xd6, 0x04, 0x94, 0xa7,
            0x07, 0x64, 0x00, 0x00, 0x00,
        ];
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &spawn);
        m
    }
    const BOSS: u64 = 17151;

    #[test]
    fn a_broken_stagger_gauge_keeps_its_size() {
        let mut m = meter_with_boss();
        // You pick the boss; its gauge, then broken (a break says no size: Draupnir 2026-11-01).
        m.feed(S, state::OPCODE_YOUR_TARGET, &[0, 0, 0, 0xff, 0x85, 0x01]);
        m.feed(S, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 3, 1, 0x2d, 2, 0, 0, 0x31, 0, 0, 0, 2]);
        m.feed(2 * S, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        let s = m.target_view().and_then(|t| t.stagger).unwrap();
        assert_eq!((s.state, s.left, s.size), (state::STAGGERED, 0, 557));
    }

    #[test]
    fn the_stagger_gauge_to_watch_is_your_targets_or_the_fights() {
        let mut m = meter_with_boss();
        let gauge = [0xff, 0x85, 0x01, 3, 1, 0x2d, 2, 0, 0, 0x31, 0, 0, 0, 2];
        // The boss has a gauge, but you neither target it nor fight it: nothing to watch.
        m.feed(S, state::OPCODE_STAGGER, &gauge);
        assert_eq!(m.stagger_view(S), None);
        // In a fight with it, targeting nothing: the fight's.
        m.feed(2 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        let s = m.stagger_view(2 * S).unwrap();
        assert_eq!((s.entity, s.mob_type, s.stagger.left, s.stagger.size, s.stagger.breakable), (BOSS, Some(2_400_002), 49, 557, Some(true)));
        assert_eq!((s.staggered_us, s.locked_us), (None, None));
        // Targeting something with no gauge (a party member to heal, an add): still the boss's.
        m.feed(3 * S, state::OPCODE_YOUR_TARGET, &[0, 0, 0, 0xe4, 0xfb, 0x05]);
        assert_eq!(m.stagger_view(3 * S).map(|s| s.entity), Some(BOSS));
        // Locked (the gauge's last byte 3 for 2): since when, until the bit goes.
        let locked = [0xff, 0x85, 0x01, 3, 1, 0x2d, 2, 0, 0, 0x31, 0, 0, 0, 3];
        m.feed(3 * S, state::OPCODE_STAGGER, &locked);
        m.feed(3 * S + 400_000, state::OPCODE_STAGGER, &locked);
        let s = m.stagger_view(3 * S + 900_000).unwrap();
        assert_eq!((s.stagger.locked, s.locked_us, s.staggered_us), (true, Some(900_000), None));
        m.feed(3 * S + 950_000, state::OPCODE_STAGGER, &gauge);
        assert_eq!(m.stagger_view(3 * S + 960_000).map(|s| (s.stagger.locked, s.locked_us)), Some((false, None)));
        // Broken: it keeps its size, with nothing left, and says for how long it has been.
        m.feed(4 * S, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        let v = m.stagger_view(4 * S + 1_500_000).unwrap();
        let s = v.stagger;
        assert_eq!((s.state, s.left, s.size), (state::STAGGERED, 0, 557));
        assert_eq!((v.staggered_us, v.locked_us), (Some(1_500_000), None));
        // Up again: the gauge back, no longer staggered.
        m.feed(9 * S + 100_000, state::OPCODE_STAGGER, &gauge);
        assert_eq!(m.stagger_view(9 * S + 200_000).and_then(|s| s.staggered_us), None);
        m.feed(9 * S + 300_000, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        // Your target's own gauge comes first, fight or no fight.
        let mut m = meter_with_boss();
        m.feed(S, state::OPCODE_STAGGER, &gauge);
        m.feed(S, state::OPCODE_YOUR_TARGET, &[0, 0, 0, 0xff, 0x85, 0x01]);
        assert_eq!(m.stagger_view(S).map(|s| s.entity), Some(BOSS));
    }

    /// A death (0x8d04): entity, skill, killer, server, no name or legion, then the rest.
    fn death(entity: u64, skill: u32, killer: u64) -> Vec<u8> {
        let mut p = encode_varint(entity);
        p.extend(skill.to_le_bytes());
        p.extend(encode_varint(killer));
        p.extend([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
        p
    }

    /// In or out of combat (0x8d21).
    fn combat(entity: u64, in_combat: bool) -> Vec<u8> {
        let mut p = encode_varint(entity);
        p.extend([0, u8::from(in_combat)]);
        p
    }

    fn ends(m: &mut Meter) -> Vec<FightEnd> {
        m.take_finished().into_iter().filter_map(|f| f.view.end).collect()
    }

    #[test]
    fn a_bosss_death_ends_the_fight() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(3 * S, OPCODE_DEATH, &death(BOSS, 18_010_340, ME));
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
        // Damage still ticking on the corpse doesn't start another fight.
        m.feed(4 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 300));
        assert!(m.snapshot().encounter.is_some_and(|e| !e.active));
    }

    #[test]
    fn two_bosses_dying_minutes_apart_is_still_a_kill() {
        // A fight with two bosses: the first dies, the second well over two minutes later
        // (deaths were forgotten after two, so the first was "alive" again and the fight
        // never ended as a kill).
        const SECOND: u64 = 17150;
        let mut m = meter_with_boss();
        let spawn = [
            0xfe, 0x85, 0x01, 0x05, 0x20, 0x00, 0x02, 0x9f, 0x24, 0x00, 0x40, 0x02, 0xcc, 0x98, 0xa6, 0xc7, 0xd3, 0xef,
            0xaa, 0xc7, 0x00, 0xd4, 0xe1, 0x46, 0x15, 0xdd, 0x3f, 0x43, 0x70, 0x88, 0x01, 0xe3, 0xd6, 0x04, 0x94, 0xa7,
            0x07, 0x64, 0x00, 0x00, 0x00,
        ];
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &spawn);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(SECOND, ME, 18_010_340, 5000));
        m.feed(3 * S, OPCODE_DEATH, &death(BOSS, 18_010_340, ME));
        assert!(ends(&mut m).is_empty(), "one boss is still up");
        // Hits on the second all the while, then it dies 137 s after the first.
        for t in (5..140).step_by(5) {
            m.feed(t * S, OPCODE_DAMAGE, &hit(SECOND, ME, 18_010_340, 1000));
        }
        m.feed(140 * S, OPCODE_DEATH, &death(SECOND, 18_010_340, ME));
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
    }

    #[test]
    fn a_mob_hitting_you_after_a_kill_starts_nothing() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(3 * S, OPCODE_DEATH, &death(BOSS, 18_010_340, ME));
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
        // Fire Temple: a mob hits you, then a late hit lands on the dead boss.
        m.feed(3 * S + 100_000, OPCODE_DAMAGE, &hit(ME, DUMMY, 100_018, 1935));
        m.feed(3 * S + 200_000, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 895));
        assert!(m.snapshot().encounter.is_some_and(|e| !e.active));
        m.tick(60 * S);
        assert!(ends(&mut m).is_empty());
    }

    #[test]
    fn a_boss_back_to_full_hp_is_a_wipe() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(BOSS, 71_643));
        assert!(ends(&mut m).is_empty());
        m.feed(5 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
    }

    #[test]
    fn a_wipe_ends_the_mechanics_going_on() {
        let mut m = meter_with_boss();
        // Ludra's Trial: on until a cast that never comes once everyone's dead.
        let book = r#"{ "mechanics": [{ "id": "trial", "when": { "kind": "cast", "skills": [1803010], "until": [1803000] }, "what": "Trial", "say": "find the safe tile", "max_s": 45 }] }"#;
        m.set_mechanics(serde_json::from_str(book).unwrap());
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(BOSS, 71_643));
        m.feed(3 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_010, ME, 3000));
        assert_eq!(m.mechanics(4 * S).len(), 1);
        m.feed(5 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        assert!(m.mechanics(6 * S).is_empty(), "the warning went with the fight");
        // The next try's own trial warns again.
        m.feed(40 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_010, ME, 3000));
        assert_eq!(m.mechanics(41 * S).len(), 1);
    }

    #[test]
    fn what_still_lands_after_a_wipe_is_not_another_try() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(BOSS, 71_643));
        m.feed(5 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        // A second later: your damage over time ticks on it, and a hit already on its way
        // lands. Then its HP is sent again, still full.
        let mut tick = encode_varint(BOSS);
        tick.push(0x0a);
        tick.extend(encode_varint(ME));
        tick.extend(encode_varint(1));
        tick.extend(0u32.to_le_bytes());
        tick.extend(encode_varint(328));
        tick.extend(18_730_002u32.to_le_bytes());
        m.feed(6 * S, OPCODE_DOT, &tick);
        m.feed(6 * S + 200_000, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 900));
        m.feed(7 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_000));
        m.feed(8 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert!(ends(&mut m).is_empty(), "no one-hit fight, no second wipe");
        // A tick 20 s on still doesn't; the next pull's first hit does.
        m.feed(26 * S, OPCODE_DOT, &tick);
        assert!(m.snapshot().encounter.is_some_and(|e| !e.active));
        m.feed(27 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        assert!(m.snapshot().encounter.is_some_and(|e| e.active && e.total_damage == 5000));
    }

    /// Your tick of damage over time on `target`.
    fn dot(target: u64, amount: u64) -> Vec<u8> {
        dot_by(target, ME, amount)
    }

    /// A tick of damage over time on `target`, from `attacker`.
    fn dot_by(target: u64, attacker: u64, amount: u64) -> Vec<u8> {
        let mut p = encode_varint(target);
        p.push(0x0a);
        p.extend(encode_varint(attacker));
        p.extend(encode_varint(1));
        p.extend(0u32.to_le_bytes());
        p.extend(encode_varint(amount));
        p.extend(18_730_002u32.to_le_bytes());
        p
    }

    /// A boss fight that wiped at 5 s (its HP back to full).
    fn meter_after_a_wipe() -> Meter {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(BOSS, 71_643));
        m.feed(5 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        m
    }

    #[test]
    fn a_late_hit_on_a_wiped_boss_stays_out_of_an_open_fight() {
        const MOB: u64 = 31865;
        let mut m = meter_after_a_wipe();
        // A second on, you hit a stray mob (a fight opens); then your tick and a hit already
        // on its way land on the boss, and its HP is sent again, full.
        m.feed(6 * S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 700));
        m.feed(6 * S + 500_000, OPCODE_DOT, &dot(BOSS, 328));
        m.feed(6 * S + 700_000, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 900));
        m.feed(7 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_000));
        m.feed(8 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert!(ends(&mut m).is_empty(), "no second wipe");
        let enc = m.current.as_ref().expect("the fight on the mob goes on");
        assert!(!enc.targets.contains_key(&BOSS));
        let view = m.snapshot().encounter.unwrap();
        assert_eq!((view.target_count, view.total_damage, view.target_boss), (1, 700, false));
        // The boss's next pull (a hit after the 5 s) joins the fight, and its ticks with it.
        m.feed(12 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(13 * S, OPCODE_DOT, &dot(BOSS, 328));
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 700 + 5000 + 328);
    }

    #[test]
    fn another_players_late_tick_on_a_wiped_boss_doesnt_let_yours_in() {
        const MOB: u64 = 31865;
        const OTHER: u64 = 15772;
        // Another player's tick lands on the boss while a fight is open on a mob (it's kept
        // in that fight), or before it opens (it waits, and comes in with the fight). Either
        // way, your own tick just after is still left out: no second wipe.
        for other_first in [false, true] {
            let mut m = meter_after_a_wipe();
            m.feed(5 * S + 100_000, OPCODE_PLAYER_SPAWN, &spawn(OTHER, "Testchanter"));
            if other_first {
                m.feed(5 * S + 500_000, OPCODE_DOT, &dot_by(BOSS, OTHER, 400));
            }
            m.feed(6 * S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 700));
            if !other_first {
                m.feed(6 * S + 300_000, OPCODE_DOT, &dot_by(BOSS, OTHER, 400));
            }
            assert!(m.current.as_ref().is_some_and(|e| e.targets.contains_key(&BOSS)), "kept in the fight");
            m.feed(6 * S + 500_000, OPCODE_DOT, &dot(BOSS, 328));
            m.feed(7 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_000));
            m.feed(8 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
            assert!(ends(&mut m).is_empty(), "no second wipe (other player's tick first: {other_first})");
            let view = m.snapshot().encounter.unwrap();
            assert_eq!((view.target_count, view.total_damage, view.target_boss), (1, 700, false));
        }
    }

    #[test]
    fn a_boss_back_in_combat_ends_the_after_wipe_window() {
        // Back in combat 15 s after the wipe: the next pull, whose first tick counts.
        let mut m = meter_after_a_wipe();
        m.feed(20 * S, state::OPCODE_COMBAT_STATE, &combat(BOSS, true));
        m.feed(20 * S + 100_000, OPCODE_DOT, &dot(BOSS, 328));
        assert!(m.snapshot().encounter.is_some_and(|e| e.active && e.total_damage == 328));
        // Back in combat straight after the wipe (inside the 5 s): what still lands may be
        // what pulled it in, so the tick is still left out.
        let mut m = meter_after_a_wipe();
        m.feed(7 * S, state::OPCODE_COMBAT_STATE, &combat(BOSS, true));
        m.feed(7 * S + 100_000, OPCODE_DOT, &dot(BOSS, 328));
        assert!(m.snapshot().encounter.is_some_and(|e| !e.active));
        assert!(ends(&mut m).is_empty());
        // Out of combat doesn't end the window either.
        let mut m = meter_after_a_wipe();
        m.feed(20 * S, state::OPCODE_COMBAT_STATE, &combat(BOSS, false));
        m.feed(20 * S + 100_000, OPCODE_DOT, &dot(BOSS, 328));
        assert!(m.snapshot().encounter.is_some_and(|e| !e.active));
    }

    #[test]
    fn a_boss_still_fighting_gets_longer() {
        let mut m = meter_with_boss();
        m.feed(S, state::OPCODE_COMBAT_STATE, &combat(BOSS, true));
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Out of reach for 30 s (a phase change): still the same fight.
        m.tick(31 * S);
        assert!(m.snapshot().encounter.unwrap().active);
        m.tick(100 * S);
        assert_eq!(ends(&mut m), [FightEnd::Idle]);
    }

    #[test]
    fn a_party_out_of_combat_while_the_boss_stays_in_is_no_wipe() {
        let mut m = meter_with_boss();
        m.feed(0, state::OPCODE_COMBAT_STATE, &combat(ME, true));
        m.feed(0, state::OPCODE_COMBAT_STATE, &combat(BOSS, true));
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // A phase change: you're out of combat, the boss isn't.
        m.feed(2 * S, state::OPCODE_COMBAT_STATE, &combat(ME, false));
        assert!(ends(&mut m).is_empty());
        m.feed(8 * S, state::OPCODE_COMBAT_STATE, &combat(ME, true));
        m.feed(9 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // It left combat too: a wipe.
        m.feed(10 * S, state::OPCODE_COMBAT_STATE, &combat(BOSS, false));
        m.feed(10 * S, state::OPCODE_COMBAT_STATE, &combat(ME, false));
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
    }

    #[test]
    fn hits_the_target_avoided_are_misses() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Evaded (hit type 1): no damage flag, result 1.
        let mut evaded = encode_varint(BOSS);
        evaded.extend(0u16.to_le_bytes());
        evaded.extend(encode_varint(ME));
        evaded.extend(18_010_340u32.to_le_bytes());
        evaded.extend([1, 1]); // cast ID, result: evaded
        evaded.extend(0u32.to_le_bytes());
        evaded.extend(1u32.to_le_bytes());
        evaded.extend(encode_varint(0));
        evaded.extend(1u16.to_le_bytes());
        m.feed(2 * S, OPCODE_DAMAGE, &evaded);
        let e = m.snapshot().encounter.unwrap();
        let me = &e.players[0];
        assert_eq!((me.hits, me.outcomes.missed, me.skills[0].outcomes.missed), (1, 1, 1));
        assert_eq!(e.total_damage, 5000);
    }

    #[test]
    fn a_boss_gone_alive_is_a_wipe() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Atiel resetting (2026-10-24): removed with reason 7.
        let mut gone = encode_varint(BOSS);
        gone.extend([0, 7]);
        m.feed(2 * S, state::OPCODE_NPC_REMOVED, &gone);
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
    }

    #[test]
    fn trash_ends_when_its_mobs_are_done_if_your_combat_is_unknown() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5000));
        m.feed(2 * S, OPCODE_DEATH, &death(DUMMY, 18_010_340, ME));
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
    }

    #[test]
    fn trash_ends_when_you_leave_combat() {
        let mut m = meter_as_me();
        m.feed(S, state::OPCODE_COMBAT_STATE, &combat(ME, true));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5000));
        m.feed(2 * S, OPCODE_DEATH, &death(DUMMY, 18_010_340, ME));
        // The mob died, but you're still fighting (more may be coming).
        assert!(ends(&mut m).is_empty());
        m.feed(5 * S, state::OPCODE_COMBAT_STATE, &combat(ME, false));
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
    }

    #[test]
    fn changing_map_ends_the_fight() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5000));
        m.feed(2 * S, OPCODE_MAP_ENTERED, &[0x56, 0x04, 0, 0, 1]);
        assert_eq!(ends(&mut m), [FightEnd::Zone]);
        // Moved on inside a dungeon (Fire Temple sends its map again): the same fight.
        let fire_temple = [0xd6, 0x27, 0x09, 0x00, 0x00, 0x01];
        m.feed(3 * S, OPCODE_MAP_ENTERED, &fire_temple);
        m.feed(4 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5000));
        m.feed(5 * S, OPCODE_MAP_ENTERED, &fire_temple);
        assert!(ends(&mut m).is_empty());
        assert!(m.snapshot().encounter.unwrap().active);
    }

    #[test]
    fn deaths_are_recapped_and_party_hits_on_each_other_dont_count() {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Testy's effect on you isn't damage.
        m.feed(S, OPCODE_DAMAGE, &hit(ME, 15772, 12_010_340, 777));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 9000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_018, 4000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(15772, 5000));
        m.feed(3 * S, OPCODE_DOT, &heal(15772, ME, 18_120_120, 1000));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_019, 6000));
        m.feed(4 * S, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(4 * S, OPCODE_DEATH, &death(15772, 100_019, BOSS));
        let e = m.snapshot().encounter.unwrap();
        assert!(e.active, "a party member's death doesn't end the fight");
        assert_eq!(e.total_damage, 5000);
        let d = &e.deaths[0];
        assert_eq!((d.name.as_str(), d.skill, d.at_s), ("Testy", 100_019, 3.0));
        assert_eq!((d.time_to_death_s, d.direct, d.healed), (3.0, 10_000, 1000));
        let hits: Vec<_> = d.hits.iter().map(|h| (h.before_s, h.amount, h.hp)).collect();
        assert_eq!(hits, [(2.0, 4000, Some(5000)), (0.0, 6000, Some(0))]);
        assert_eq!(d.last_heal.as_ref().map(|h| h.amount), Some(1000));
        assert_eq!(d.revived_after_s, None);
        // Brought back 6 s later: alive again, and the recap says when.
        m.feed(10 * S, state::OPCODE_REVIVED, &encode_varint(15772));
        assert!(!m.died.contains_key(&15772));
        assert_eq!(m.snapshot().encounter.unwrap().deaths[0].revived_after_s, Some(6.0));
    }

    #[test]
    fn a_death_has_its_timeline() {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 9000));
        m.feed(S, hp::OPCODE_HP, &hp_update(BOSS, 59_850));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_018, 4000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(15772, 5000));
        // The boss's cast (facing along x), its hits 1.5 s on under its ID plus a few: on
        // Testy, who dies of it, on you, and one a third player avoids.
        m.feed(2 * S + 500_000, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 100_010, 15772, 1500));
        // Where Testy stood as it landed: 10 m in front of the boss.
        let b = m.positions.of(BOSS).unwrap();
        let mut notice = encode_varint(BOSS);
        notice.push(0);
        notice.extend(encode_varint(15772));
        notice.extend(100_015u32.to_le_bytes());
        notice.extend([0; 5]);
        for v in [b[0] + 1000.0, b[1], b[2]] {
            notice.extend(v.to_le_bytes());
        }
        m.feed(4 * S, 0x3803, &notice);
        m.feed(4 * S, OPCODE_DAMAGE, &hit(ME, BOSS, 100_015, 3000));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_015, 6000));
        m.feed(4 * S, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(4 * S, OPCODE_DEATH, &death(15772, 100_015, BOSS));
        let e = m.snapshot().encounter.unwrap();
        let d = &e.deaths[0];
        // 15 s back at least: here, to before the fight.
        assert_eq!((d.window_s, d.max_hp, d.hp_before), (4.0, Some(9000), Some(5000)));
        let hp: Vec<_> = d.hp.iter().map(|p| (p.before_s, p.v)).collect();
        assert_eq!(hp, [(3.0, 9000), (2.0, 5000), (0.0, 0)]);
        assert!(d.shield.is_empty());
        let casts: Vec<_> = d.casts.iter().map(|c| (c.before_s, c.skill, c.cast_ms, c.killed)).collect();
        assert_eq!(casts, [(1.5, 100_010, 1500, true)]);
        assert_eq!((d.also_hit, d.also_avoided), (1, 0));
        assert_eq!(d.place, Some(DeathPlace { distance_m: 10.0, angle: Some(0.0) }));
        assert_eq!(d.boss_hp, Some(0.5));
        assert_eq!(d.mechanic, None);
        // A fight saved before all this reads, with none of it.
        let old = r#"{"entity":1,"name":"x","at_s":1.0,"killer":null,"killer_type":null,"skill":5,"skill_name":null,"time_to_death_s":1.0,"direct":1,"over_time":0,"healed":0,"hits":[],"last_heal":null}"#;
        let old: DeathView = serde_json::from_str(old).unwrap();
        assert!(old.hp.is_empty() && old.casts.is_empty() && old.window_s == 0.0 && old.place.is_none());
    }

    /// A cast start (0x3809) with a cast time, aimed at `target`.
    fn cast_start(caster: u64, skill: u32, target: u64, cast_ms: u64) -> Vec<u8> {
        let mut p = encode_varint(caster);
        p.push(0);
        p.extend(skill.to_le_bytes());
        p.extend([1, 0]);
        p.extend(encode_varint(target));
        p.extend([0, 0, 0, 0]);
        p.extend(encode_varint(cast_ms));
        p.push(1);
        p
    }

    #[test]
    fn a_targeted_object_is_not_a_target() {
        let mut m = meter_with_boss();
        // You target ore (an object the meter never saw spawn as a mob): no target frame.
        m.feed(S, state::OPCODE_YOUR_TARGET, &[0, 0, 0, 0xe4, 0xfb, 0x05]);
        assert!(m.snapshot().target.is_none());
        // The boss: it shows.
        let mut pick = vec![0, 0, 0];
        pick.extend(encode_varint(BOSS));
        m.feed(2 * S, state::OPCODE_YOUR_TARGET, &pick);
        assert_eq!(m.snapshot().target.map(|t| t.entity), Some(BOSS));
    }

    #[test]
    fn the_target_frame_shows_a_cast_until_it_goes_off() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_604_380, ME, 3000));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        let cast = m.snapshot().target.unwrap().cast.unwrap();
        assert_eq!((cast.skill, cast.cast_ms, cast.remaining_ms), (1_604_380, 3000, 2000));
        // It went off.
        let mut done = encode_varint(BOSS);
        done.push(0);
        done.extend(1_604_380u32.to_le_bytes());
        done.extend([0x40, 0]);
        done.extend(encode_varint(ME));
        m.feed(4 * S, OPCODE_CAST, &done);
        assert_eq!(m.snapshot().target.unwrap().cast, None);
        // Another one, stopped (interrupted) before it finished.
        m.feed(5 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_604_410, ME, 5000));
        assert!(m.snapshot().target.unwrap().cast.is_some());
        let mut stop = encode_varint(BOSS);
        stop.extend([8, 0x18]);
        stop.extend(1_604_410u32.to_le_bytes());
        stop.push(0);
        m.feed(6 * S, crate::cast::OPCODE_CAST_STOP, &stop);
        assert_eq!(m.snapshot().target.unwrap().cast, None);
    }

    #[test]
    fn the_boss_on_you_counts_once_it_stays() {
        let mut m = meter_with_boss();
        let turn = |to: u64| {
            let mut p = encode_varint(BOSS);
            p.push(0);
            p.extend(encode_varint(to));
            p
        };
        let on_you = |m: &mut Meter| m.snapshot().encounter.unwrap().boss_on_you_us;
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, state::OPCODE_MOB_TARGET, &turn(ME));
        // Pointed at you and away in the same moment: not on you.
        m.feed(S, state::OPCODE_MOB_TARGET, &turn(15772));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        assert_eq!(on_you(&mut m), None);
        m.feed(2 * S, state::OPCODE_MOB_TARGET, &turn(ME));
        assert_eq!(on_you(&mut m), None, "not yet held");
        // Told again while it stays on you: still since it turned.
        m.feed(2 * S + 200_000, state::OPCODE_MOB_TARGET, &turn(ME));
        m.feed(2 * S + 400_000, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        assert_eq!(on_you(&mut m), Some(2 * S));
        assert!(m.snapshot().target.unwrap().attacking_you);
        m.feed(3 * S, state::OPCODE_MOB_TARGET, &turn(0));
        assert_eq!(on_you(&mut m), None);
    }

    #[test]
    fn a_fight_keeps_its_party_after_the_party_breaks_up() {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, 15772, 12_010_340, 3000));
        m.feed(3 * S, OPCODE_DEATH, &death(BOSS, 18_010_340, ME));
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
        // The dungeon's done and the party breaks up: you left it.
        m.feed(10 * S, crate::entities::OPCODE_PARTY_LEFT, &[0, 0]);
        assert!(m.registry().party().is_empty());
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players.len(), e.total_damage), (2, 8000), "Testy still shows");
        assert_eq!(e.players.iter().map(|p| (p.is_self, p.in_party)).collect::<Vec<_>>(), [(true, false), (false, true)], "as your party's");
        assert_eq!(m.shown_party_size(), 2);
    }

    #[test]
    fn every_views_rows_say_who_is_in_your_party() {
        const MOB: u64 = 31865;
        const MATE: u64 = 15772;
        const STRANGER: u64 = 777;
        let mut m = meter_as_me();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(MATE, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(STRANGER, "Stranger"));
        for id in [ME, MATE, STRANGER] {
            m.feed(S, OPCODE_DAMAGE, &hit(MOB, id, 12_010_340, 1000));
            m.feed(2 * S, OPCODE_DAMAGE, &hit(id, MOB, 100_018, 500));
            m.feed(3 * S, OPCODE_DOT, &heal(ME, id, 18_120_120, 200));
        }
        // Whether each of the three is said to be, in damage, healing and damage taken.
        let said = |m: &Meter| {
            let e = m.snapshot().encounter.unwrap();
            [&e.players, &e.healing, &e.taken].map(|rows| [ME, MATE, STRANGER].map(|id| rows.iter().find(|p| p.id == id).unwrap().in_party))
        };
        // On your own, nobody; with a party, its members, in a fight already under way too:
        // never you, nor a stranger.
        assert_eq!(said(&m), [[false; 3]; 3]);
        assert!(m.snapshot().party.is_empty());
        m.feed(4 * S, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        assert_eq!(said(&m), [[false, true, false]; 3]);
        let party: Vec<(bool, bool)> = m.snapshot().party.iter().map(|p| (p.is_self, p.in_party)).collect();
        assert_eq!(party, [(false, true), (true, false)]);
        // Your own fight's rows are yours alone.
        m.set_scope(Scope::Mine);
        assert!(m.snapshot().encounter.unwrap().players.iter().all(|p| p.is_self && !p.in_party));
        // Kept with a saved fight; one saved before it was read still opens, with nobody in it.
        m.set_scope(Scope::Party);
        let rows = m.snapshot().encounter.unwrap().players;
        let mut json = serde_json::to_value(rows.iter().find(|p| p.id == MATE).unwrap()).unwrap();
        assert_eq!(json["in_party"], true);
        json.as_object_mut().unwrap().remove("in_party");
        assert!(!serde_json::from_value::<PlayerRow>(json).unwrap().in_party);
    }

    #[test]
    fn force_members_count_as_your_party() {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(777, "Stranger"));
        // A Force roster: members as in a party roster (character ID, 00 00, server,
        // name), among other bytes; a legion's name alone isn't a member.
        let mut force = vec![0, 0x35, 0x29, 0, 0];
        force.extend([0xcf, 0xec, 0x02, 0x00, 0, 0, 0xc7, 0x09, 5]);
        force.extend(b"Testy");
        force.extend([0x0f, 0, 0, 0, 9]);
        force.extend(b"LegionOne");
        m.feed(0, crate::entities::OPCODE_FORCE_INFO, &force);
        assert!(m.registry().in_force());
        assert!(m.registry().in_party(15772) && !m.registry().in_party(777));
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, 15772, 12_010_340, 3000));
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, 777, 11_010_340, 9000));
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 8000, "the Force's damage, not a stranger's");
        assert_eq!(m.registry().force_size(), 1);
        // Removed from it (by character ID, as 0x9622 says), then back, then leaving it.
        let remove = [0xcf, 0xec, 0x02, 0x00, 0, 0, 0xc7, 0x09, 0x3f, 0x28, 0x0a, 0, 0x83, 0x24, 0xd5, 0, 3];
        m.feed(2 * S, crate::entities::OPCODE_FORCE_REMOVE_MEMBER, &remove);
        assert!(!m.registry().in_party(15772));
        m.feed(3 * S, crate::entities::OPCODE_FORCE_INFO, &force);
        m.feed(4 * S, crate::entities::OPCODE_FORCE_LEFT, &[0; 9]);
        assert!(!m.registry().in_force() && !m.registry().in_party(15772));
    }

    #[test]
    fn a_boss_timeline_runs_from_the_pull() {
        let mut m = meter_with_boss();
        // Pulled at 1 s, casting from 2 s, your first hit at 3 s.
        m.feed(S, state::OPCODE_COMBAT_STATE, &combat(BOSS, true));
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_605_616, ME, 3000));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.boss_casts[0].at_s, e.boss_now_s), (1.0, Some(2.0)));
        let live = e.boss_cast.unwrap();
        assert_eq!((live.skill, live.cast_left_ms, live.lands_left_ms), (1_605_616, 2000, 0));
        // It goes off at 5 s and shows two areas, landing 1.9 and 2.7 s later.
        let mut fired = encode_varint(BOSS);
        fired.push(0);
        fired.extend(1_605_616u32.to_le_bytes());
        fired.extend([9, 0]);
        fired.extend(encode_varint(ME));
        m.feed(5 * S, OPCODE_CAST, &fired);
        for lands in [1900u16, 2700] {
            let mut area = encode_varint(BOSS);
            area.extend(1_605_616u32.to_le_bytes());
            area.push(9);
            area.extend([0; 22]);
            area.extend(lands.to_le_bytes());
            m.feed(5 * S, crate::cast::OPCODE_TELEGRAPH, &area);
        }
        m.feed(6 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.boss_casts[0].lands_ms, e.boss_casts[0].areas), (2700, 2));
        let live = e.boss_cast.unwrap();
        assert_eq!((live.cast_left_ms, live.lands_left_ms), (0, 1700));
    }

    /// The boss's cast of `skill` going off (0x3802), its areas to carry `cast_id`.
    fn boss_fires(skill: u32, cast_id: u8) -> Vec<u8> {
        let mut p = encode_varint(BOSS);
        p.push(0);
        p.extend(skill.to_le_bytes());
        p.extend([cast_id, 0]);
        p.extend(encode_varint(ME));
        p
    }

    /// An area of that cast shown on the ground (0x3848), landing `lands` ms on.
    fn boss_marks(skill: u32, cast_id: u8, lands: u16) -> Vec<u8> {
        let mut p = encode_varint(BOSS);
        p.extend(skill.to_le_bytes());
        p.push(cast_id);
        p.extend([0; 22]);
        p.extend(lands.to_le_bytes());
        p
    }

    #[test]
    fn a_bosss_cast_stays_up_past_its_instant_ones() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // A 3 s cast, and an instant one 0.1 s later (Ludra's heavy strike and Hellfire).
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_110, ME, 3000));
        let live = |m: &Meter| {
            let e = m.snapshot().encounter.unwrap();
            assert_eq!(e.boss_cast, e.boss_live.first().cloned());
            e.boss_live.iter().map(|c| (c.skill, c.cast_left_ms, c.lands_left_ms)).collect::<Vec<_>>()
        };
        m.feed(2 * S + 100_000, OPCODE_CAST, &boss_fires(1_806_495, 7));
        assert_eq!(live(&m), [(1_803_110, 2900, 0)]);
        m.feed(4 * S, OPCODE_CAST, &boss_fires(1_806_495, 8));
        assert_eq!(live(&m), [(1_803_110, 1000, 0)]);
        m.feed(5 * S, OPCODE_CAST, &boss_fires(1_803_110, 9));
        assert!(live(&m).is_empty(), "it went off");
        // Not in a saved fight, nor sent to the pages: the app picks from it first.
        let json = serde_json::to_value(m.snapshot().encounter.unwrap()).unwrap();
        assert!(json.get("boss_live").is_none());
    }

    #[test]
    fn marked_ground_still_to_land_comes_before_the_next_cast() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Ludra's marked ground (1803225) lands 4.7 s on; 4 s on she casts again (1803200).
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_225, ME, 1500));
        m.feed(3_500_000, OPCODE_CAST, &boss_fires(1_803_225, 9));
        m.feed(3_500_000, crate::cast::OPCODE_TELEGRAPH, &boss_marks(1_803_225, 9, 4700));
        m.feed(7_500_000, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_200, ME, 2330));
        let live = |m: &Meter| m.snapshot().encounter.unwrap().boss_live.iter().map(|c| (c.skill, c.cast_left_ms, c.lands_left_ms)).collect::<Vec<_>>();
        assert_eq!(live(&m), [(1_803_225, 0, 700), (1_803_200, 2330, 0)]);
        assert_eq!(m.snapshot().encounter.unwrap().boss_cast.map(|c| c.skill), Some(1_803_225));
        // Landed: the cast, with the time it has left.
        m.feed(8_300_000, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        assert_eq!(live(&m), [(1_803_200, 1530, 0)]);
        // One whose end never came gives way to the next with a cast time.
        m.feed(8_500_000, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_110, ME, 3000));
        assert_eq!(live(&m), [(1_803_110, 3000, 0)]);
    }

    #[test]
    fn a_stopped_cast_or_one_from_before_a_wipe_isnt_under_way() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(BOSS, 71_643));
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_604_410, ME, 5000));
        let live = |m: &Meter| m.snapshot().encounter.unwrap().boss_live.iter().map(|c| c.skill).collect::<Vec<_>>();
        assert_eq!(live(&m), [1_604_410]);
        let mut stop = encode_varint(BOSS);
        stop.extend([8, 0x18]);
        stop.extend(1_604_410u32.to_le_bytes());
        stop.push(0);
        m.feed(3 * S, crate::cast::OPCODE_CAST_STOP, &stop);
        assert!(live(&m).is_empty());
        // A 30 s cast, a wipe 2 s into it, and the next pull while it would still run.
        m.feed(4 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_801_969, ME, 30_000));
        assert_eq!(live(&m), [1_801_969]);
        m.feed(6 * S, hp::OPCODE_HP, &hp_update(BOSS, 119_700));
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        assert!(live(&m).is_empty(), "over");
        m.feed(20 * S, state::OPCODE_COMBAT_STATE, &combat(BOSS, true));
        m.feed(21 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        assert!(m.snapshot().encounter.unwrap().active && live(&m).is_empty());
    }

    #[test]
    fn a_flood_of_instant_casts_is_logged_thinly() {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // A cast, 200 instant ones 0.05 s apart (Creeping Hellfire), a cast.
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_110, ME, 1500));
        m.feed(3_500_000, OPCODE_CAST, &boss_fires(1_803_110, 1));
        for i in 0..200u64 {
            m.feed(4 * S + i * 50_000, OPCODE_CAST, &boss_fires(1_806_495, 2));
        }
        m.feed(14 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_803_120, ME, 2330));
        // A pair 0.2 s apart, twice: no flood, all there.
        for at in [15_000, 15_200, 16_000, 16_200] {
            m.feed(at * 1000, OPCODE_CAST, &boss_fires(1_801_851, 3));
        }
        let casts = m.snapshot().encounter.unwrap().boss_casts;
        let of = |skill: u32| casts.iter().filter(|c| c.skill == skill).map(|c| (c.at_s * 1000.0).round() as u64).collect::<Vec<_>>();
        // (Timed from the first hit.) The first nine, then one a second.
        let first = (0..9).map(|i| 3000 + i * 50);
        let then = (0..9).map(|i| 3000 + 1400 + i * 1000);
        assert_eq!(of(1_806_495), first.chain(then).collect::<Vec<_>>());
        assert_eq!((of(1_803_110), of(1_803_120)), (vec![1000], vec![13_000]));
        assert_eq!(of(1_801_851), [14_000, 14_200, 15_000, 15_200]);
        // One killed by it still has its cast named, though that very one wasn't logged.
        m.feed(17 * S, hp::OPCODE_HP, &hp_update(15772, 3000));
        for i in 0..40u64 {
            m.feed(18 * S + i * 50_000, OPCODE_CAST, &boss_fires(1_806_495, 2));
        }
        m.feed(19_950_000, OPCODE_DAMAGE, &hit(15772, BOSS, 1_806_495, 5000));
        m.feed(19_950_000, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(19_950_000, OPCODE_DEATH, &death(15772, 1_806_495, BOSS));
        let e = m.snapshot().encounter.unwrap();
        let killed: Vec<_> = e.deaths[0].casts.iter().filter(|c| c.killed).map(|c| c.skill).collect();
        assert_eq!(killed, [1_806_495]);
    }

    #[test]
    fn a_fight_keeps_its_bosss_casts() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // A cast with a cast time that goes off, one that's stopped, one that's instant.
        m.feed(2 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_604_380, ME, 3000));
        let went_off = |skill: u32| {
            let mut p = encode_varint(BOSS);
            p.push(0);
            p.extend(skill.to_le_bytes());
            p.extend([0x40, 0]);
            p.extend(encode_varint(ME));
            p
        };
        m.feed(5 * S, OPCODE_CAST, &went_off(1_604_380));
        m.feed(6 * S, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, 1_604_410, ME, 5000));
        let mut stop = encode_varint(BOSS);
        stop.extend([8, 0x18]);
        stop.extend(1_604_410u32.to_le_bytes());
        stop.push(0);
        m.feed(7 * S, crate::cast::OPCODE_CAST_STOP, &stop);
        m.feed(9 * S, OPCODE_CAST, &went_off(1_604_100));
        let casts = m.snapshot().encounter.unwrap().boss_casts;
        let got: Vec<_> = casts.iter().map(|c| (c.at_s, c.skill, c.cast_ms, c.stopped)).collect();
        assert_eq!(got, [(1.0, 1_604_380, 3000, false), (5.0, 1_604_410, 5000, true), (8.0, 1_604_100, 0, false)]);
        assert_eq!(casts[0].boss_type, Some(2_400_002));
    }

    #[test]
    fn a_glance_stays_small_however_long_the_boss_fight() {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.set_scope(Scope::Party);
        // Nobody down and nothing cast yet: nothing to leave out.
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        assert_eq!(m.glance(), Glance { snapshot: m.snapshot(), fallen: Vec::new(), boss_casts: CastCounts::default(), boss_moves: Vec::new() });
        // Then a cast every second, two skills in turn, and a party member who dies and is
        // brought back every twenty.
        let bytes = |s: &Snapshot| serde_json::to_string(s).unwrap().len();
        let mut early = 0;
        for i in 0..400u64 {
            let at = (2 + i) * S;
            m.feed(at, crate::cast::OPCODE_CAST_START, &cast_start(BOSS, if i % 4 == 0 { 100_010 } else { 100_020 }, 15772, 900));
            m.feed(at, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
            if i % 20 == 10 {
                m.feed(at, OPCODE_DAMAGE, &hit(15772, BOSS, 100_015, 6000));
                m.feed(at, hp::OPCODE_HP, &hp_update(15772, 0));
                m.feed(at, OPCODE_DEATH, &death(15772, 100_015, BOSS));
                m.feed(at + S / 2, state::OPCODE_REVIVED, &encode_varint(15772));
            }
            if i == 40 {
                early = bytes(&m.glance().snapshot);
            }
        }
        let whole = m.snapshot();
        let glance = m.glance();
        // What it says of the lists is what they come to.
        let enc = whole.encounter.as_ref().unwrap();
        assert_eq!((enc.deaths.len(), enc.boss_casts.len()), (20, 400));
        assert_eq!(glance.fallen, enc.deaths.iter().map(|d| d.entity).collect::<Vec<_>>());
        assert_eq!(glance.boss_casts, CastCounts::of(&enc.boss_casts));
        assert_eq!(glance.boss_moves, enc.boss_casts.iter().map(BossMove::from).collect::<Vec<_>>());
        assert_eq!((glance.boss_casts.boss_type, glance.boss_casts.times(100_010), glance.boss_casts.times(100_020), glance.boss_casts.times(7)), (Some(2_400_002), 100, 300, 0));
        // All the rest is the snapshot's own, to the byte.
        let mut rest = whole.clone();
        let e = rest.encounter.as_mut().unwrap();
        e.deaths.clear();
        e.boss_casts.clear();
        assert_eq!(glance.snapshot, rest);
        // Its size is the players', not the fight's length's (a few digits more).
        let late = bytes(&glance.snapshot);
        assert!(late < early + 100, "{early} bytes after 40 s, {late} after 400 s");
        assert!(bytes(&whole) > 20 * late, "{} bytes with the lists, {late} without", bytes(&whole));
        // In mine scope a party member's death isn't yours to mark.
        m.set_scope(Scope::Mine);
        assert!(m.glance().fallen.is_empty());
    }

    #[test]
    fn the_game_saying_a_middle_boss_was_killed_ends_the_fight() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Its own death went unseen (out of view); the dungeon's notice is enough.
        m.feed(3 * S, state::OPCODE_MIDBOSS_KILLED, &2_400_002u32.to_le_bytes());
        assert_eq!(ends(&mut m), [FightEnd::Kill]);
    }

    #[test]
    fn fighting_a_player_outside_your_party_is_pvp() {
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(777, "Rival"));
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testy", "Testmainchar"]));
        m.feed(S, OPCODE_DAMAGE, &hit(777, ME, 18_010_340, 5000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(ME, 777, 11_010_340, 3000));
        // A party member's hits on the rival aren't yours (Questlog counts only yours too).
        m.feed(2 * S, OPCODE_DAMAGE, &hit(777, 15772, 12_010_340, 9000));
        m.feed(20 * S, OPCODE_DAMAGE, &hit(777, ME, 18_010_340, 4000));
        m.feed(20 * S, OPCODE_DEATH, &death(777, 18_010_340, ME));
        let now = m.pvp().unwrap();
        assert_eq!((now.dealt, now.taken, now.kills), (9000, 3000, 1));
        m.tick(200 * S);
        let s = &m.take_pvp()[0];
        assert_eq!((s.dealt, s.taken, s.kills, s.deaths), (9000, 3000, 1, 0));
        assert_eq!((s.opponents[0].name.as_str(), s.opponents[0].class_code), ("Rival", Some(11)));
    }

    #[test]
    fn reset_clears_display() {
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(1, ME, 18_010_340, 100));
        m.reset();
        assert_eq!(m.snapshot().encounter, None);
    }

    // 20261020-184817: Elementalist 55's spirit 41727 hits the dummy 20644 with 100028,
    // echoes onto 55 with 16990002, and 55 casts Spirit Communion (16770001) on it.
    const SPIRIT_HIT: &str = "a4 a1 01 26 00 ff c5 02 bc 86 01 00 16 03 00 00 02 4f a0 98 00 01 00 00 00 c2 63         ee 35 04 99 01 99 01 99 01 99 01 01 00";
    const SPIRIT_ECHO: &str = "37 04 00 ff c5 02 32 3f 03 01 17 02 93 af 44 65 01 00 00 00 c2 63 14 01 00";
    const COMMUNION: &str = "ff c5 02 04 00 37 d1 e3 ff 00 68 02 af fd f4 63 01 00 00 00 c2 63 af 04 01 00";

    #[test]
    fn spirit_damage_counts_for_its_owner() {
        use crate::entities::tests::hex;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        // A hit by an owner's own big skill, recorded before the spirit's owner is known.
        m.feed(0, OPCODE_DAMAGE, &hit(20644, 41727, 16_110_004, 22_000));
        m.feed(S / 10, OPCODE_DAMAGE, &hex(SPIRIT_ECHO));
        m.feed(S, OPCODE_DAMAGE, &hex(SPIRIT_HIT));
        m.feed(2 * S, OPCODE_DAMAGE, &hex(COMMUNION));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(20644, 55, 16_740_001, 3_000));

        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        let owner = &e.players[0];
        assert_eq!((owner.id, owner.name.as_str()), (55, "#55"));
        assert_eq!(owner.class_name.as_deref(), Some("Elementalist"));
        // The echo (20) and Spirit Communion (559) aren't damage.
        assert_eq!(owner.damage, 22_000 + 6_894 + 3_000);
        let skills: Vec<u32> = owner.skills.iter().map(|s| s.skill).collect();
        assert_eq!(skills, [16_110_000, 100_028, 16_740_000]);
        assert_eq!((e.target_id, e.target_count), (Some(20644), 1));

        let a = m.analysis(4 * S).unwrap();
        assert_eq!(a.hits.len(), 3);
        assert!(a.hits.iter().all(|h| h.player == 55));
    }

    #[test]
    fn your_spirit_makes_its_target_yours() {
        use crate::entities::tests::{hex, SPIRIT_SPAWN};
        let mut m = meter_as_me();
        // Spirit 21466 belongs to 1802; make that us.
        let mut spawn = hex(SPIRIT_SPAWN);
        let at = spawn.windows(2).position(|w| w == [0x8a, 0x0e]).unwrap();
        spawn.splice(at..at + 2, encode_varint(ME));
        let tail = spawn.windows(4).position(|w| w == [0x0a, 0x07, 0x00, 0x00]).unwrap();
        spawn.splice(tail..tail + 4, (ME as u32).to_le_bytes());
        m.feed(0, hp::OPCODE_MOB_SPAWN, &spawn);
        assert_eq!(m.registry().owner_of(21466), Some(ME));

        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, 21466, 100_044, 1_602));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert!(e.players[0].is_self);
        assert_eq!(e.players[0].damage, 1_602);
    }

    /// Summon `id` of `type_id` spawning for `owner` (None: a spawn that names no owner).
    fn summon_spawn(id: u64, type_id: u32, owner: Option<u32>) -> Vec<u8> {
        use crate::entities::tests::{mob_tail, owner_tail, summon_spawn};
        match owner {
            Some(o) => summon_spawn(id, type_id, id, &owner_tail(0x06, o)),
            None => summon_spawn(id, type_id, id, &mob_tail()),
        }
    }

    /// `entity` leaving view (`0x3642`, reason 1).
    fn gone(entity: u64) -> Vec<u8> {
        let mut p = encode_varint(entity);
        p.extend([0, 1]);
        p
    }

    #[test]
    fn a_summons_damage_stays_with_who_owned_it_then() {
        // Season 2 (`20261217-221754`): an Elementalist's Ancient Spirit left view, and 70 s
        // later its ID was a Sorcerer's Bittercold Wind. The spirit's damage showed as the
        // Sorcerer's, with Elementalist skills. It stays the Elementalist's.
        const ELEMENTALIST: u64 = 5501;
        const SORCERER: u64 = 5502;
        const SUMMON: u64 = 52001;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_190, Some(ELEMENTALIST as u32)));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ELEMENTALIST, 16_010_000, 1000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 100_044, 3000));
        m.feed(3 * S, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        m.feed(4 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_011, Some(SORCERER as u32)));
        m.feed(5 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 15_280_000, 2000));
        m.feed(6 * S, OPCODE_DAMAGE, &hit(DUMMY, SORCERER, 15_010_000, 500));
        let e = m.snapshot().encounter.unwrap();
        let row = |id| e.players.iter().find(|p| p.id == id).unwrap();
        assert_eq!(e.players.len(), 2);
        assert_eq!((row(ELEMENTALIST).damage, row(ELEMENTALIST).class_code), (4000, Some(16)));
        assert_eq!((row(SORCERER).damage, row(SORCERER).class_code), (2500, Some(15)));
        assert!(row(SORCERER).skills.iter().all(|s| s.skill != 100_044));
        let a = m.analysis(7 * S).unwrap();
        assert_eq!(a.hits.iter().filter(|h| h.player == ELEMENTALIST).count(), 2);
        assert_eq!(a.hits.iter().filter(|h| h.player == SORCERER).count(), 2);
        // Its ID taken by something whose spawn names no owner: what it did is still theirs.
        m.feed(8 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_011, None));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.iter().find(|p| p.id == SORCERER).unwrap().damage, 2500);
        assert_eq!((e.players.len(), e.total_damage), (2, 6500));
    }

    #[test]
    fn a_spirits_hits_before_its_echo_are_its_owners() {
        // A spirit whose spawn names no owner we can read: its basic attacks (6-digit
        // skills, like a mob's) wait under its own ID until its first echo names the owner,
        // and its owner's Spirit Communion on it is no damage. (Before, a typed spirit
        // with no owner was a mob: 114,480 of Ancient Spirits' basic attacks were dropped in
        // our recordings, from spawns whose owner the parser missed.) A spirit with no spawn
        // at all has no type, so its hits before its echo are still left out (below).
        const OWNER: u64 = 5503;
        const SPIRIT: u64 = 52005;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_190, None));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 100_028, 6_000));
        m.feed(S + 1, OPCODE_DAMAGE, &hit(SPIRIT, OWNER, 16_770_001, 559));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players.len(), e.target_count, e.total_damage), (1, 1, 6_000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(OWNER, SPIRIT, 16_990_002, 20));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 100_028, 7_000));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert_eq!((e.players[0].id, e.players[0].damage, e.players[0].hits), (OWNER, 13_000, 2));
        assert_eq!((e.target_id, e.target_count, e.total_damage), (Some(DUMMY), 1, 13_000));
        let a = m.analysis(4 * S).unwrap();
        assert_eq!(a.hits.len(), 2);
        assert!(a.hits.iter().all(|h| h.player == OWNER && h.target == DUMMY));
        // A mob of a summon's type, but with a mob's skill: no player's hit.
        m.feed(5 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(52003, 2_920_190, None));
        m.feed(5 * S, OPCODE_DAMAGE, &hit(DUMMY, 52003, 1_604_521, 4_000));
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 13_000);
        // A spirit that never spawned (out before the meter started): its basic attack
        // before its first echo can't be told from a mob's, and is left out; after it, its
        // hits are its owner's.
        const UNSEEN: u64 = 52006;
        m.feed(6 * S, OPCODE_DAMAGE, &hit(DUMMY, UNSEEN, 100_028, 5_000));
        m.feed(6 * S + 1, OPCODE_DAMAGE, &hit(OWNER, UNSEEN, 16_990_002, 20));
        m.feed(7 * S, OPCODE_DAMAGE, &hit(DUMMY, UNSEEN, 100_028, 4_000));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players.len(), e.players[0].damage, e.total_damage), (1, 17_000, 17_000));
    }

    #[test]
    fn a_heal_below_zero_is_nobodys_biggest_hit() {
        // 2026-12-31, open world: an Elementalist's heal on a spirit whose owner wasn't known
        // came as -32. It was their biggest hit (18446744073710M), and the spirit the fight's
        // main target. A stranger's heal on you came as -1,313: in the PvP session's sums.
        const OWNER: u64 = 5503;
        const SPIRIT: u64 = 52005;
        let below = |n: i64| (-n) as u64;
        let mut m = meter_as_me();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(OWNER, "Testy"));
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_115, None));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, OWNER, 16_050_250, 6_000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(SPIRIT, OWNER, 16_770_001, below(32)));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(ME, OWNER, 17_800_001, below(1313)));
        m.feed(3 * S, OPCODE_DOT, &heal(ME, OWNER, 17_090_230, below(375)));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert_eq!((e.players[0].damage, e.players[0].max_hit, e.players[0].hits), (6_000, 6_000, 1));
        assert_eq!((e.target_id, e.target_count, e.total_damage), (Some(DUMMY), 1, 6_000));
        assert_eq!((e.healing.len(), e.total_healing), (0, 0));
        assert!(m.combat_text().since(0, usize::MAX).is_empty());
        assert!(m.pvp.current().is_none(), "not a fight between the two of you either");
    }

    #[test]
    fn your_spirits_hits_before_the_fight_come_in_with_it() {
        // Your spirit hits before you do (no fight yet: its hits wait in the lookback), then
        // echoes on you: when your hit opens the fight, they're yours.
        const SPIRIT: u64 = 52004;
        let mut m = meter_as_me();
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_115, None));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 100_044, 1_602));
        assert!(m.snapshot().encounter.is_none());
        m.feed(2 * S, OPCODE_DAMAGE, &hit(ME, SPIRIT, 16_990_003, 20));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5_000));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert!(e.players[0].is_self);
        assert_eq!((e.players[0].damage, e.players[0].hits), (6_602, 2));
    }

    #[test]
    fn a_spawn_after_the_first_hits_still_names_their_owner() {
        // A spirit's first hits can come before its spawn (three spirits in `20261024-010705`,
        // by up to 1.5 s): they're its owner's once the spawn names them. What was kept under
        // an ID that left view in between was something else's.
        const OWNER: u64 = 5100;
        const SPIRIT: u64 = 52001;
        const REUSED: u64 = 52002;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, REUSED, 16_250_000, 900));
        m.feed(2 * S, state::OPCODE_NPC_REMOVED, &gone(REUSED));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 16_100_000, 3_337));
        m.feed(3 * S + 500_000, OPCODE_DAMAGE, &hit(DUMMY, REUSED, 16_100_000, 3_822));
        m.feed(4 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_114, Some(OWNER as u32)));
        m.feed(4 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(REUSED, 2_920_135, Some(OWNER as u32)));
        let e = m.snapshot().encounter.unwrap();
        let damage: Vec<(u64, u64)> = e.players.iter().map(|p| (p.id, p.damage)).collect();
        assert_eq!(damage, [(OWNER, 3_337 + 3_822), (REUSED, 900)]);
        assert_eq!(e.total_damage, 8_059);
    }

    #[test]
    fn a_summons_id_back_in_view_isnt_its_old_owners_before_its_spawn() {
        // Modelled on `20261023-221120`: an Elementalist's Water Spirit left view, and two
        // minutes on its ID hit as a Sorcerer's Cold Storm for 8 s before the spawn that said
        // so. Those hits are the Sorcerer's, not the Elementalist's (whose class they made a
        // Sorcerer's). A tick of the spirit's own just after it left is still its owner's.
        const ELEMENTALIST: u64 = 5601;
        const SORCERER: u64 = 5602;
        const SUMMON: u64 = 52011;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_130, Some(ELEMENTALIST as u32)));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ELEMENTALIST, 16_010_000, 1_000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 16_001_112, 3_000));
        m.feed(3 * S, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        m.feed(5 * S, OPCODE_DOT, &dot_by(DUMMY, SUMMON, 300));
        // The Elementalist goes on hitting (one fight all along).
        for k in 1..=25 {
            m.feed(k * 5 * S + 1, OPCODE_DAMAGE, &hit(DUMMY, ELEMENTALIST, 16_010_000, 100));
        }
        for k in 0..8 {
            m.feed(120 * S + k * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 15_200_022, 787));
        }
        m.feed(128 * S + 700_000, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_735, Some(SORCERER as u32)));
        m.feed(129 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 15_200_022, 787));
        let e = m.snapshot().encounter.unwrap();
        let row = |id| e.players.iter().find(|p| p.id == id).unwrap();
        assert_eq!(e.players.len(), 2);
        assert_eq!((row(ELEMENTALIST).damage, row(ELEMENTALIST).class_code), (6_800, Some(16)));
        assert_eq!((row(SORCERER).damage, row(SORCERER).hits, row(SORCERER).class_code), (9 * 787, 9, Some(15)));
        assert_eq!(e.total_damage, 6_800 + 9 * 787);

        // The same owner's again (it went out of view and came back): its hits before its
        // spawn are theirs as well.
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_130, Some(ELEMENTALIST as u32)));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 16_001_112, 3_000));
        m.feed(2 * S, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        m.feed(12 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 16_001_112, 2_000));
        m.feed(13 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_130, Some(ELEMENTALIST as u32)));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players.len(), e.players[0].id, e.players[0].damage), (1, ELEMENTALIST, 5_000));
    }

    #[test]
    fn what_was_kept_on_the_map_before_stays_there() {
        // You hit a mob we never saw spawn, then change map with it still in view (no
        // `0x3642` for it). On the new map your own summon gets its ID, and its spawn comes
        // after its first hit: that doesn't make your hit on the old mob a hit on your
        // summon, so it stays in the fight it was in.
        const OLD_MOB: u64 = 35652;
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(OLD_MOB, ME, 18_010_340, 5_000));
        m.feed(10 * S, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0x00, 0x00, 0x01]);
        assert!(m.current.is_none());
        m.feed(20 * S, OPCODE_DAMAGE, &hit(DUMMY, OLD_MOB, 15_390_002, 370));
        m.feed(21 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(OLD_MOB, 2_920_551, Some(ME as u32)));
        let last = m.last.as_ref().expect("the fight before the map change");
        assert_eq!(last.targets.get(&OLD_MOB).map(|t| t.total), Some(5_000));
        assert_eq!(last.hits.len(), 1);
    }

    #[test]
    fn a_reset_doesnt_forget_which_summons_left_view() {
        // An Elementalist's spirit leaves view; you reset the meter; a minute on its ID hits
        // as a Sorcerer's Cold Storm before the spawn that says so. Those hits aren't the
        // Elementalist's: the reset doesn't make the meter forget the spirit left.
        const ELEMENTALIST: u64 = 5701;
        const SORCERER: u64 = 5702;
        const SUMMON: u64 = 52021;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_130, Some(ELEMENTALIST as u32)));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 16_001_112, 3_000));
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        m.reset();
        for k in 0..3 {
            m.feed(80 * S + k * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 15_200_022, 787));
        }
        let enc = m.current.as_ref().unwrap();
        assert!(enc.hits.iter().all(|(h, _)| h.by == SUMMON), "kept under its own ID, not the old owner's");
        m.feed(83 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_735, Some(SORCERER as u32)));
        let e = m.snapshot().encounter.unwrap();
        let damage: Vec<(u64, u64)> = e.players.iter().map(|p| (p.id, p.damage)).collect();
        assert_eq!(damage, [(SORCERER, 3 * 787)]);
    }

    #[test]
    fn an_owners_summon_back_in_view_with_no_spawn_is_still_theirs() {
        // Modelled on `20261024-010705`: an Elementalist's Water Spirit left view (and so,
        // a moment before, did they), and 41 s later its ID hit with the spirit's Discharge
        // Chill, no spawn before or after, just after hits of theirs. It's the Elementalist's
        // (their class's skill, and they're in view). Another class's skill on such an ID
        // isn't, nor is theirs once they were seen leaving view and not since.
        const ELEMENTALIST: u64 = 5711;
        const SPIRIT: u64 = 52031;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(ELEMENTALIST, "Testchanter"));
        for spirit in [SPIRIT, SPIRIT + 1, SPIRIT + 2] {
            m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(spirit, 2_920_135, Some(ELEMENTALIST as u32)));
        }
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 16_001_112, 3_000));
        // The Elementalist goes on hitting, every 5 s (one fight all along).
        let theirs = |m: &mut Meter, ks: std::ops::RangeInclusive<u64>| {
            for k in ks {
                m.feed(k * 5 * S + 1, OPCODE_DAMAGE, &hit(DUMMY, ELEMENTALIST, 16_010_000, 100));
            }
        };
        theirs(&mut m, 1..=12);
        m.feed(63 * S, crate::summons::OPCODE_PLAYER_GONE, &encode_varint(ELEMENTALIST));
        for spirit in [SPIRIT, SPIRIT + 1, SPIRIT + 2] {
            m.feed(64 * S, state::OPCODE_NPC_REMOVED, &gone(spirit));
        }
        theirs(&mut m, 13..=20);
        m.feed(105 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 16_110_004, 10_534));
        m.feed(106 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT + 1, 15_200_022, 787));
        m.feed(107 * S, crate::summons::OPCODE_PLAYER_GONE, &encode_varint(ELEMENTALIST));
        m.feed(108 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT + 2, 16_110_004, 900));
        theirs(&mut m, 22..=30);
        let e = m.snapshot().encounter.unwrap();
        let damage: Vec<(u64, u64)> = e.players.iter().map(|p| (p.id, p.damage)).collect();
        assert_eq!(damage, [(ELEMENTALIST, 3_000 + 29 * 100 + 10_534), (SPIRIT + 2, 900), (SPIRIT + 1, 787)]);
        assert_eq!(m.registry().owner_of(SPIRIT), Some(ELEMENTALIST));
    }

    #[test]
    fn a_summons_hits_on_a_boss_that_just_wiped_you_dont_make_it_yours_once_its_owner_is_known() {
        // Your spirit, its owner not known yet, hits the boss a second after it wiped you;
        // then you hit an add (a fight opens, with the spirit's hits in it), and then the
        // spirit's echo says it's yours. The boss isn't one of that fight's: a hit of your own
        // there wouldn't have made it so either.
        const ADD: u64 = 31865;
        const SPIRIT: u64 = 52041;
        let mut m = meter_after_a_wipe();
        m.feed(5 * S + 100_000, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_190, None));
        m.feed(6 * S, OPCODE_DAMAGE, &hit(BOSS, SPIRIT, 100_044, 1_600));
        m.feed(8 * S, OPCODE_DAMAGE, &hit(ADD, ME, 18_010_340, 700));
        m.feed(9 * S, OPCODE_DAMAGE, &hit(ME, SPIRIT, 16_990_002, 20));
        let enc = m.current.as_ref().unwrap();
        assert!(!m.counted_targets(enc).contains(&BOSS));
        assert!(enc.hits.iter().any(|(h, _)| h.target == BOSS && h.by == ME), "kept, and yours");
        let view = m.snapshot().encounter.unwrap();
        assert_eq!((view.target_count, view.total_damage, view.target_boss), (1, 700, false));
        // Its hits on the add do make the add yours (it already is here), and later ones on
        // the boss, after the wipe's window, count.
        m.feed(12 * S, OPCODE_DAMAGE, &hit(BOSS, SPIRIT, 100_044, 1_500));
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 700 + 1_600 + 1_500);
    }

    /// A hit like [`hit`], a crit.
    fn crit_hit(target: u64, attacker: u64, skill: u32, dmg: u64) -> Vec<u8> {
        let mut p = hit(target, attacker, skill, dmg);
        let result = encode_varint(target).len() + 2 + encode_varint(attacker).len() + 4 + 1;
        p[result] = 3;
        p
    }

    #[test]
    fn a_summons_crits_before_its_owner_was_known_count_for_the_owner() {
        // Your spirit, its owner not known yet, crits the boss on all of 30 hits of a skill:
        // once its echo says it's yours, that skill crits on every hit of yours.
        const SPIRIT: u64 = 52061;
        let mut m = meter_with_boss();
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_190, None));
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5_000));
        for k in 0..30 {
            m.feed(2 * S + k * 100_000, OPCODE_DAMAGE, &crit_hit(BOSS, SPIRIT, 100_044, 1_600));
        }
        m.feed(6 * S, OPCODE_DAMAGE, &hit(ME, SPIRIT, 16_990_002, 20));
        let hold = m.analysis(7 * S).unwrap().hold.unwrap();
        assert_eq!(hold.sure_crits, [crate::holdup::CritSkill { player: ME, skill: 100_044, n: 30 }]);
    }

    #[test]
    fn a_fight_changed_after_it_ended_is_given_again_to_replace_what_was_saved() {
        // Your spirit's hits, its owner not known yet, in a fight that ends before its echo
        // says it's yours: what was saved of the fight left them out, and the overlay shows
        // them once they're yours. The fight is given again, under the key it was saved by,
        // so the history shows what the overlay does.
        const SPIRIT: u64 = 52051;
        let mut m = meter_as_me();
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT, 2_920_190, None));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5_000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT, 100_044, 1_600));
        m.end_fight(3 * S);
        let saved = m.take_finished();
        assert_eq!(saved.len(), 1);
        let (key, total) = (saved[0].view.end_us, saved[0].view.total_damage);
        assert_eq!((saved[0].replaces, total), (None, 5_000));
        // The scope changes, then the echo comes.
        m.set_scope(Scope::Everyone);
        m.feed(4 * S, OPCODE_DAMAGE, &hit(ME, SPIRIT, 16_990_002, 20));
        let again = m.take_finished();
        assert_eq!(again.len(), 1);
        let f = &again[0];
        assert_eq!((f.replaces, f.view.end, f.view.total_damage), (Some(key), Some(FightEnd::Manual), 6_600));
        assert_eq!(f.view.players.iter().map(|p| (p.id, p.damage)).collect::<Vec<_>>(), [(ME, 6_600)]);
        assert_eq!(f.analysis.as_ref().map(|a| a.hits.len()), Some(2));
        let shown = m.snapshot().encounter.unwrap();
        assert_eq!((shown.active, shown.total_damage), (false, f.view.total_damage));
        // Nothing changed: nothing given. Nor after a reset.
        m.feed(5 * S, OPCODE_DAMAGE, &hit(ME, SPIRIT, 16_990_002, 20));
        assert!(m.take_finished().is_empty());
        m.feed(6 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SPIRIT + 1, 2_920_190, None));
        m.feed(7 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1_000));
        m.feed(8 * S, OPCODE_DAMAGE, &hit(DUMMY, SPIRIT + 1, 100_044, 1_600));
        m.end_fight(9 * S);
        assert_eq!(m.take_finished().len(), 1);
        m.reset();
        m.feed(10 * S, OPCODE_DAMAGE, &hit(ME, SPIRIT + 1, 16_990_002, 20));
        assert!(m.take_finished().is_empty());
    }

    #[test]
    fn a_summon_spawn_whose_type_cant_be_read_teaches_no_type() {
        // `20261023-221120`: a summon's spawn whose type we can't read named an owner for an
        // ID an Immortal Earth Spirit (an enemy) had had. That enemy's type isn't a summon's:
        // another enemy of it hitting with a spirit's basic attack is no player's hit.
        const OWNER: u64 = 7869;
        const ID: u64 = 25356;
        const ENEMY: u64 = 31002;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(ID, 2_400_823, None));
        let unread = crate::entities::tests::summon_spawn(ID, 0, ID, &crate::entities::tests::owner_tail(0x06, OWNER as u32));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &unread);
        assert_eq!(m.registry().owner_of(ID), Some(OWNER));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(ENEMY, 2_400_823, None));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, ENEMY, 100_044, 900));
        assert!(m.snapshot().encounter.is_none());
        // A spawn that does say its type teaches it, as before.
        m.feed(4 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(ID + 1, 2_400_901, Some(OWNER as u32)));
        m.feed(5 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(ENEMY + 1, 2_400_901, None));
        m.feed(6 * S, OPCODE_DAMAGE, &hit(DUMMY, ENEMY + 1, 100_044, 900));
        assert_eq!(m.snapshot().encounter.map(|e| e.total_damage), Some(900));
    }

    /// A Sorcerer's summon (`id`, a Fire Wall's type) whose spawn names its owner by name:
    /// `name`, class byte `class`, in a legion on `server` when one is given.
    fn summon_named(id: u64, name: &str, class: u8, server: Option<u16>) -> Vec<u8> {
        use crate::entities::tests::{name_tail, summon_spawn};
        summon_spawn(id, 2_920_655, id, &name_tail(name, class, server.map(|s| (0x220, s, "Testlegion"))))
    }

    /// A player's spawn, with their class byte (0x1c a Sorcerer, 0x20 a Cleric), in no
    /// legion.
    fn spawn_as(id: u64, name: &str, class: u8) -> Vec<u8> {
        crate::entities::tests::player_spawn(id, name, class, None)
    }

    /// The same, in the legion [`summon_named`] gives on `server`.
    fn spawn_in(id: u64, name: &str, class: u8, server: u16) -> Vec<u8> {
        crate::entities::tests::player_spawn(id, name, class, Some(server))
    }

    /// The damage each player's row has, and the fight's total.
    fn rows(m: &Meter) -> (Vec<(u64, u64, u64)>, u64) {
        let e = m.snapshot().encounter.unwrap();
        (e.players.iter().map(|p| (p.id, p.damage, p.hits)).collect(), e.total_damage)
    }

    /// A Fire Wall's hit (15280142, the skill of the one name-form summon that hit in our
    /// recordings).
    const FIRE_WALL: u32 = 15_280_142;

    /// How long a summon whose spawn names no legion waits before it's anyone's.
    const SETTLE: u64 = crate::summons::NAME_SETTLE_US;

    #[test]
    fn a_summon_named_by_its_owners_name_is_theirs() {
        // `20261023-221120`: a Sorcerer's Fire Wall hit 18 times for 30,776, then its spawn
        // came, naming its owner by name only (and their legion). The hits showed as an
        // unowned "Mob 2920655"; they're the Sorcerer's, and so are its hits after.
        const SORCERER: u64 = 9074;
        const SUMMON: u64 = 41816;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_in(SORCERER, "Testsorc", 0x1c, 1506));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SORCERER, 15_010_000, 1_000));
        // Before its spawn: nothing says what it is (no type), so it's kept under its ID.
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 2_984));
        assert_eq!(rows(&m), (vec![(SUMMON, 2_984, 1), (SORCERER, 1_000, 1)], 3_984));
        // Its legion is theirs alone: no wait.
        m.feed(3 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, Some(1506)));
        assert_eq!(m.registry().owner_of(SUMMON), Some(SORCERER));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_416));
        assert_eq!(rows(&m), (vec![(SORCERER, 5_400, 3)], 5_400));
        // A spawn whose class byte isn't the player's (a Cleric's, 0x20) names someone else,
        // and so does one naming a legion their spawn doesn't have.
        m.feed(5 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON + 1, "Testsorc", 0x20, None));
        m.feed(5 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON + 2, "Testsorc", 0x1c, Some(2503)));
        m.feed(6 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON + 1, FIRE_WALL, 700));
        m.feed(5 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON + 2, FIRE_WALL, 300));
        assert_eq!(m.registry().owner_of(SUMMON + 1), None);
        assert_eq!(m.registry().owner_of(SUMMON + 2), None);
        assert_eq!(rows(&m), (vec![(SORCERER, 5_400, 3), (SUMMON + 1, 700, 1), (SUMMON + 2, 300, 1)], 6_400));
    }

    #[test]
    fn a_summons_owner_named_after_its_spawn_gets_its_waiting_hits() {
        // `20261024-010705`, `20261217-221754`: the owner's own spawn came 0.6 to 1.5 s after
        // their summon's. Its hits wait under its ID till the wait is over.
        const SORCERER: u64 = 9252;
        const SUMMON: u64 = 39024;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(S / 2, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_400));
        assert_eq!(rows(&m), (vec![(SUMMON, 2_900, 2)], 2_900));
        // Someone else comes into view, then the owner.
        m.feed(S + 1, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER + 1, "Testsorx", 0x1c));
        m.feed(3 * S / 2, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER, "Testsorc", 0x1c));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_000));
        assert_eq!(m.registry().owner_of(SUMMON), Some(SORCERER));
        assert_eq!(rows(&m), (vec![(SORCERER, 3_900, 3)], 3_900));
        let a = m.analysis(3 * S).unwrap();
        assert!(a.hits.iter().all(|h| h.player == SORCERER));
    }

    #[test]
    fn two_players_of_the_same_name_are_no_owner() {
        // Two players in view have the summon's owner's name (two servers' players), and
        // nothing tells them apart: neither gets its hits.
        const SUMMON: u64 = 40368;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(9395, "Testsorc", 0x1c));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(9396, "Testsorc", 0x1c));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        // One of them leaving view doesn't make it the other's: both are on the map.
        m.feed(S + SETTLE, crate::summons::OPCODE_PLAYER_GONE, &encode_varint(9396));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(DUMMY, 9395, 15_010_000, 100));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert_eq!(rows(&m), (vec![(SUMMON, 1_500, 1), (9395, 100, 1)], 1_600));
        // A legion tells a third apart from them: a summon naming it is theirs.
        m.feed(5 * S, OPCODE_PLAYER_SPAWN, &spawn_in(9397, "Testsorc", 0x1c, 2503));
        m.feed(5 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON + 1, "Testsorc", 0x1c, Some(2503)));
        assert_eq!(m.registry().owner_of(SUMMON + 1), Some(9397));
        assert_eq!(m.registry().owner_of(SUMMON), None);
    }

    #[test]
    fn a_summon_waits_for_a_late_owner_of_a_shared_name() {
        // A player of the summon's owner's name is in view (another server's, of the same
        // class, in no legion). The owner's own spawn comes 1 s after their summon's, then
        // its hits. It waited, and by then two fit: neither gets them.
        const B: u64 = 500;
        const A: u64 = 600;
        const SUMMON: u64 = 41900;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(B, "Testsorc", 0x1c));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(2 * S, OPCODE_PLAYER_SPAWN, &spawn_as(A, "Testsorc", 0x1c));
        for k in 0..18 {
            m.feed(2 * S + S / 2 + k * S / 10, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_000));
        }
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert_eq!(rows(&m), (vec![(SUMMON, 18_000, 18)], 18_000));
        // In a legion, the owner is told apart once their spawn comes, wait or not.
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(B, "Testsorc", 0x1c));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, Some(2503)));
        m.feed(3 * S / 2, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_000));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(2 * S, OPCODE_PLAYER_SPAWN, &spawn_in(A, "Testsorc", 0x1c, 2503));
        assert_eq!(m.registry().owner_of(SUMMON), Some(A));
        assert_eq!(rows(&m), (vec![(A, 1_000, 1)], 1_000));
    }

    #[test]
    fn a_server_refuses_an_owner_but_never_picks_one() {
        // You and a stranger share a name and class. Your server is known (your spawn),
        // theirs isn't.
        const OTHER: u64 = 9401;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        let mut me = spawn(ME, "Testsorc");
        me.extend(2503u16.to_le_bytes());
        m.feed(0, OPCODE_SELF_SPAWN, &me);
        assert_eq!(m.registry().self_server(), Some(2503));
        m.feed(0, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
        assert_eq!(m.your_class(), Some(15));
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(OTHER, "Testsorc", 0x1c));
        // A legion their spawn doesn't have, on a server not yours: not theirs, and the
        // server refuses you.
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(41001, "Testsorc", 0x1c, Some(2505)));
        // A legion on your server, not in their spawn: yours.
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(41002, "Testsorc", 0x1c, Some(2503)));
        // No legion: either's.
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(41003, "Testsorc", 0x1c, None));
        m.feed(S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, 41001, FIRE_WALL, 1_000));
        assert_eq!(m.registry().owner_of(41001), None);
        assert_eq!(m.registry().owner_of(41002), Some(ME));
        assert_eq!(m.registry().owner_of(41003), None);
        // Their legion, on a server not yours, and their own spawn carries it: the server
        // rules you out (a name is one character's on a server), and what makes it theirs
        // is their spawn, not the server. You don't stand in their way.
        m.feed(4 * S, OPCODE_PLAYER_SPAWN, &spawn_in(OTHER, "Testsorc", 0x1c, 2505));
        m.feed(4 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(41004, "Testsorc", 0x1c, Some(2505)));
        m.feed(5 * S, OPCODE_DAMAGE, &hit(DUMMY, 41004, FIRE_WALL, 1_000));
        assert_eq!(m.registry().owner_of(41004), Some(OTHER));
        // One with no legion still fits you both: nobody's.
        assert_eq!(m.registry().owner_of(41003), None);
        // The same legion on your own server, in their spawn too, would be two of a name
        // on one server: it fits you both, so nobody's.
        m.feed(6 * S, OPCODE_PLAYER_SPAWN, &spawn_in(OTHER, "Testsorc", 0x1c, 2503));
        m.feed(6 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(41005, "Testsorc", 0x1c, Some(2503)));
        m.feed(7 * S, OPCODE_DAMAGE, &hit(DUMMY, 41005, FIRE_WALL, 1_000));
        assert_eq!(m.registry().owner_of(41005), None);
    }

    #[test]
    fn a_named_owner_who_left_view_is_no_owner() {
        // The owner was seen leaving view and not since: a summon naming them isn't theirs
        // while they're away, and once it has left view it waits no more.
        const SORCERER: u64 = 3813;
        const SUMMON: u64 = 24536;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER, "Testsorc", 0x1c));
        m.feed(S, crate::summons::OPCODE_PLAYER_GONE, &encode_varint(SORCERER));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(2 * S + SETTLE, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        m.feed(5 * S, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER, "Testsorc", 0x1c));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert_eq!(rows(&m), (vec![(SUMMON, 1_500, 1)], 1_500));
        // Back in view before it left (their spawn, or a hit of theirs): it's theirs.
        m.feed(6 * S, crate::summons::OPCODE_PLAYER_GONE, &encode_varint(SORCERER));
        m.feed(7 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON + 1, "Testsorc", 0x1c, None));
        m.feed(8 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON + 1, FIRE_WALL, 900));
        m.feed(7 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SORCERER, 15_010_000, 100));
        assert_eq!(m.registry().owner_of(SUMMON + 1), Some(SORCERER));
        assert_eq!(rows(&m), (vec![(SUMMON, 1_500, 1), (SORCERER, 1_000, 2)], 2_500));
    }

    #[test]
    fn a_summon_that_leaves_view_before_its_wait_is_over_is_nobodys() {
        // Its owner is in view, but it leaves view before the wait is over: it's left with
        // its own row, as before the meter read names.
        const SORCERER: u64 = 6418;
        const SUMMON: u64 = 42276;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER, "Testsorc", 0x1c));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(S + S / 2, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(2 * S, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        m.feed(S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SORCERER, 15_010_000, 100));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert_eq!(rows(&m), (vec![(SUMMON, 1_500, 1), (SORCERER, 100, 1)], 1_600));
    }

    /// A kill of yours (`0x8d04`) that names you `name`: what tells the meter your name when
    /// it started after your spawn.
    fn kill_by(me: u64, name: &str) -> Vec<u8> {
        let mut kill = encode_varint(DUMMY + 1);
        kill.extend(15_010_000u32.to_le_bytes());
        kill.extend(encode_varint(me));
        kill.extend([0xc7, 0x09, name.len() as u8]);
        kill.extend(name.as_bytes());
        kill.extend([0, 0, 0, 0]);
        kill
    }

    /// A `0x9200` party roster with the given names, all on `server`.
    fn roster_on(server: u16, names: &[&str]) -> Vec<u8> {
        let mut p = vec![0x08, 0x50, 0x05, 0x00];
        for (i, name) in names.iter().enumerate() {
            p.extend((100 + i as u32).to_le_bytes());
            p.extend([0, 0]);
            p.extend(server.to_le_bytes());
            p.push(name.len() as u8);
            p.extend(name.as_bytes());
            p.extend([0x24, 0, 0, 0]);
        }
        p
    }

    /// A Cleric's skill (class 17), as your hits or a Cleric's summon's.
    const CLERIC_SKILL: u32 = 17_010_000;

    #[test]
    fn your_own_summon_named_by_your_name_is_yours() {
        // Your entity from your stats and your name from a kill of yours (no self spawn),
        // your class from your hits: a summon naming you is yours once its wait is over.
        const SUMMON: u64 = 31722;
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        let kill = kill_by(ME, "Testsorc");
        m.feed(S, OPCODE_DEATH, &kill);
        assert_eq!(m.registry().self_name(), Some("Testsorc"));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(2 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 500));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players.len(), 1);
        assert!(e.players[0].is_self);
        assert_eq!((e.players[0].id, e.players[0].damage), (ME, 2_100));
        // Before your name is known, it waits for it.
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(4 * S, OPCODE_DEATH, &kill);
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
        assert_eq!(rows(&m), (vec![(ME, 1_600, 2)], 1_600));
        // A kill naming you before your entity was known (as a player's) doesn't make you
        // two players of your name.
        let mut m = Meter::default();
        m.feed(0, OPCODE_DEATH, &kill);
        m.feed(S, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(2 * S, OPCODE_DEATH, &kill);
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
        m.feed(3 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(3 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
    }

    #[test]
    fn a_summon_of_another_class_naming_you_isnt_yours() {
        // Started mid-map: your entity from your stats, your name from a kill, your server
        // unknown, and the players in view never spawned for the meter. A stranger of your
        // name, a Sorcerer (class byte 0x1c), casts a summon; you're a Cleric (your hits say
        // so). It isn't yours, then or later.
        const STRANGER: u64 = 9500;
        const SUMMON: u64 = 31722;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, CLERIC_SKILL, 100));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, STRANGER, 15_010_000, 300));
        assert_eq!((m.your_class(), m.registry().self_server()), (Some(17), None));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x1c, None));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(2 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 500));
        m.feed(5 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(6 * S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert_eq!(rows(&m), (vec![(SUMMON, 2_000, 2), (STRANGER, 300, 1), (ME, 100, 1)], 2_400));
        // Once the stranger's spawn has been seen and fits it, it's theirs: you aren't its
        // owner, so you don't stand in their way.
        m.feed(7 * S, OPCODE_PLAYER_SPAWN, &spawn_as(STRANGER, "Testname", 0x1c));
        assert_eq!(m.registry().owner_of(SUMMON), Some(STRANGER));
    }

    #[test]
    fn a_summon_naming_you_waits_for_your_class() {
        // Your class isn't known yet (no skill list, cast or hit of yours): a summon naming
        // you waits, and is yours once your class is known and is its class byte's.
        const SUMMON: u64 = 31722;
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x20, None));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, CLERIC_SKILL, 1_500));
        m.feed(2 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, CLERIC_SKILL, 500));
        m.feed(5 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.your_class(), None);
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert!(m.summons.waiting_for_names());
        m.feed(6 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, CLERIC_SKILL, 100));
        assert_eq!(m.your_class(), Some(17));
        m.feed(7 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
        assert_eq!(rows(&m), (vec![(ME, 2_100, 3)], 2_100));
        // Your class known and another: not yours.
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x20, None));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
        m.feed(4 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), None);
    }

    #[test]
    fn a_summon_naming_your_legion_needs_your_server() {
        // A summon names you and a legion on server 2503. Your spawn wasn't seen: your
        // server isn't known, so it waits; the roster lists you on 2503 and it's yours.
        const SUMMON: u64 = 31723;
        let start = |m: &mut Meter| {
            m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
            m.feed(S, OPCODE_DEATH, &kill_by(ME, "Testname"));
            m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
            m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x1c, Some(2503)));
            m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
            m.feed(2 * S + SETTLE, OPCODE_SELF_STATS, &encode_varint(ME));
        };
        let mut m = Meter::default();
        start(&mut m);
        assert_eq!(m.registry().self_server(), None);
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(5 * S, OPCODE_PARTY_ROSTER, &roster_on(2503, &["Testy", "Testname"]));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
        assert_eq!(rows(&m), (vec![(ME, 1_600, 2)], 1_600));
        // The roster lists you on another server: refused, whatever comes after.
        let mut m = Meter::default();
        start(&mut m);
        m.feed(5 * S, OPCODE_PARTY_ROSTER, &roster_on(2505, &["Testy", "Testname"]));
        m.feed(6 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(7 * S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        assert_eq!(m.registry().owner_of(SUMMON), None);
    }

    /// A `0x9702` group roster: each member's name, class byte (0x1c a Sorcerer, 0x20 a
    /// Cleric) and server, in slots from 1.
    fn group_roster(members: &[(&str, u8, u16)]) -> Vec<u8> {
        let mut p = vec![0; 6];
        for (i, (name, class, server)) in members.iter().enumerate() {
            p.extend([0x1c, i as u8 + 1]);
            p.extend((200 + i as u32).to_le_bytes());
            p.extend([0, 0]);
            p.extend(server.to_le_bytes());
            p.push(name.len() as u8);
            p.extend(name.as_bytes());
            p.extend([*class, 0, 0, 0, 0, 0, 0, 0]);
        }
        p
    }

    #[test]
    fn a_roster_with_two_of_your_name_doesnt_say_which_is_you() {
        // Started mid-map: your entity from your stats, your name from a kill, no spawn of
        // yours, your class not known yet. A group across servers lists another of your
        // name first (a Sorcerer on 2505) and you second (a Cleric on 2503); the meter has
        // no character ID of yours to tell them apart. Their Fire Wall names your name, a
        // Sorcerer and a legion on 2505: it isn't yours, though their entry would give you
        // their class and server.
        const SUMMON: u64 = 41816;
        let mut m = Meter::default();
        m.set_scope(Scope::Party);
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        let both = group_roster(&[("Testname", 0x1c, 2505), ("Testy", 0x20, 2503), ("Testname", 0x20, 2503)]);
        m.feed(S, crate::entities::OPCODE_GROUP_ROSTER, &both);
        assert_eq!((m.your_class(), m.registry().server_of(ME)), (None, None));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x1c, Some(2505)));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(2 * S + SETTLE, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        // Your class known and theirs: their entry's server still isn't yours.
        m.feed(5 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 15_010_000, 100));
        m.feed(6 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        // A roster with one of your name (a Sorcerer on 2505): that one's yours, and so is
        // the summon.
        m.feed(7 * S, crate::entities::OPCODE_GROUP_ROSTER, &group_roster(&[("Testy", 0x20, 2503), ("Testname", 0x1c, 2505)]));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
    }

    #[test]
    fn a_roster_entry_of_your_name_and_another_class_isnt_yours() {
        // A party-finder post's roster is taken as yours by your name alone. Your class is
        // known (a Cleric, from your hits), your spawn wasn't seen, and the one entry of
        // your name is a Sorcerer's on 2505: another of your name. A Cleric's summon naming
        // you and a legion on 2505 waits: that entry's server isn't known to be yours.
        const SUMMON: u64 = 31724;
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_STATS, &encode_varint(ME));
        m.feed(S, OPCODE_DEATH, &kill_by(ME, "Testname"));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, ME, CLERIC_SKILL, 100));
        m.feed(S, crate::entities::OPCODE_GROUP_ROSTER, &group_roster(&[("Testy", 0x20, 2503), ("Testname", 0x1c, 2505)]));
        m.feed(2 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x20, Some(2505)));
        m.feed(3 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        // The entry a Cleric's: yours (looked at again with your next stats).
        m.feed(4 * S, crate::entities::OPCODE_GROUP_ROSTER, &group_roster(&[("Testy", 0x20, 2503), ("Testname", 0x20, 2505)]));
        m.feed(5 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
    }

    #[test]
    fn a_roster_entry_of_your_name_on_another_server_than_your_spawns_isnt_yours() {
        // Your spawn says 2503; your class isn't known yet. The one entry of your name in a
        // roster is a Sorcerer's on 2505: not you, so its class isn't taken for yours, and
        // a Sorcerer's summon naming you (no legion) waits.
        const SUMMON: u64 = 31725;
        let mut m = Meter::default();
        let mut me = spawn(ME, "Testname");
        me.extend(2503u16.to_le_bytes());
        m.feed(0, OPCODE_SELF_SPAWN, &me);
        m.feed(0, crate::entities::OPCODE_GROUP_ROSTER, &group_roster(&[("Testy", 0x20, 2503), ("Testname", 0x1c, 2505)]));
        assert_eq!((m.your_class(), m.registry().self_server()), (None, Some(2503)));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testname", 0x1c, None));
        m.feed(S + SETTLE, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        // The entry on your server: yours, and its class is (looked at again with your
        // next stats).
        m.feed(4 * S, crate::entities::OPCODE_GROUP_ROSTER, &group_roster(&[("Testy", 0x20, 2503), ("Testname", 0x1c, 2503)]));
        m.feed(5 * S, OPCODE_SELF_STATS, &encode_varint(ME));
        assert_eq!(m.registry().owner_of(SUMMON), Some(ME));
    }

    #[test]
    fn a_legion_lookalike_far_in_a_spawn_doesnt_hold_up_its_summon() {
        // The owner is in no legion, but bytes 200 past the name in their spawn read as a
        // legion's block: their summon naming no legion is still theirs.
        const SORCERER: u64 = 6418;
        const SUMMON: u64 = 42276;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &crate::entities::tests::spawn_with_block_at(SORCERER, "Testsorc", 0x1c, 200, 2503));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 500));
        assert_eq!(m.registry().owner_of(SUMMON), Some(SORCERER));
        assert_eq!(rows(&m), (vec![(SORCERER, 2_000, 2)], 2_000));
    }

    #[test]
    fn a_map_change_ends_a_wait_for_a_name() {
        // The owner's name isn't known when the summon spawns, and you change maps before it
        // is: a player of that name on the next map isn't its owner.
        const SUMMON: u64 = 20668;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(2 * S, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0x00, 0x00, 0x01]);
        m.feed(3 * S, OPCODE_PLAYER_SPAWN, &spawn_as(9252, "Testsorc", 0x1c));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        assert!(!m.summons.waiting_for_names());
        // Nor is one named before the map change, on the next map, before they're seen there.
        m.feed(4 * S, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0x00, 0x00, 0x01]);
        m.feed(5 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(5 * S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        assert_eq!(m.registry().owner_of(SUMMON), None);
        m.feed(8 * S, OPCODE_PLAYER_SPAWN, &spawn_as(9252, "Testsorc", 0x1c));
        assert_eq!(m.registry().owner_of(SUMMON), Some(9252));
    }

    #[test]
    fn a_named_summons_id_taken_by_another_players_summon() {
        // A summon named its owner by name and left view; 20 s on its ID spawned as another
        // player's (the owner by ID). Its hits then are the other player's. And a name still
        // waiting when its ID spawns again by ID is forgotten: that player coming into view
        // later takes nothing.
        const SORCERER: u64 = 6418;
        const OTHER: u64 = 6419;
        const SUMMON: u64 = 42276;
        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER, "Testsorc", 0x1c));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 1_500));
        m.feed(S + SETTLE, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, FIRE_WALL, 500));
        assert_eq!(m.registry().owner_of(SUMMON), Some(SORCERER));
        m.feed(4 * S, state::OPCODE_NPC_REMOVED, &gone(SUMMON));
        for k in 1..=5 {
            m.feed(4 * S + k * 4 * S, OPCODE_DAMAGE, &hit(DUMMY, SORCERER, 15_010_000, 100));
        }
        m.feed(25 * S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_737, Some(OTHER as u32)));
        m.feed(26 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 15_200_022, 787));
        assert_eq!(rows(&m), (vec![(SORCERER, 2_500, 7), (OTHER, 787, 1)], 3_287));

        let mut m = Meter::default();
        m.set_scope(Scope::Everyone);
        m.feed(0, crate::entities::OPCODE_MOB_SPAWN, &summon_named(SUMMON, "Testsorc", 0x1c, None));
        m.feed(S, crate::entities::OPCODE_MOB_SPAWN, &summon_spawn(SUMMON, 2_920_737, Some(OTHER as u32)));
        m.feed(2 * S, OPCODE_PLAYER_SPAWN, &spawn_as(SORCERER, "Testsorc", 0x1c));
        m.feed(3 * S, OPCODE_DAMAGE, &hit(DUMMY, SUMMON, 15_200_022, 787));
        assert_eq!(m.registry().owner_of(SUMMON), Some(OTHER));
    }

    /// A reflect's tick (0x3805, flags 0x4a): `by` reflects `amount` (before shields) of
    /// `on`'s hit of `bounced`, with `reflect`.
    fn reflect_tick(on: u64, by: u64, amount: u64, bounced: u32, reflect: u32) -> Vec<u8> {
        let mut p = encode_varint(on);
        p.push(0x4a);
        p.extend(encode_varint(by));
        p.extend(encode_varint(77)); // the reflect effect's instance
        p.extend((reflect * 100 + 11).to_le_bytes()); // its effect and level
        p.extend(encode_varint(amount));
        p.extend(bounced.to_le_bytes());
        p.extend(reflect.to_le_bytes());
        p
    }

    /// The reflected hit that comes with it (0x3804, result 9, no skill), after shields.
    fn reflected_hit(on: u64, by: u64, damage: u64) -> Vec<u8> {
        let mut p = encode_varint(on);
        p.extend(0x04u16.to_le_bytes());
        p.extend(encode_varint(by));
        p.extend(0u32.to_le_bytes());
        p.extend([0, damage::RESULT_REFLECTED]); // no cast; reflected
        p.extend(10_001_113u32.to_le_bytes()); // the bounced hit's unknown_a
        p.extend(0u32.to_le_bytes());
        p.extend(encode_varint(0));
        p.extend(encode_varint(damage));
        p.extend(0u16.to_le_bytes());
        p
    }

    const REFLECTION: u32 = 1_227_050;
    const WAVE_ARMOR: u32 = 11_410_040;

    #[test]
    fn a_reflected_hit_is_taken_once_under_what_reflected_it() {
        const SPIRIT: u64 = 93_902;
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(SPIRIT, ME, 18_010_340, 2690));
        // 1,000 back on you, then 1,000 of which a shield took 801.
        m.feed(S, OPCODE_DOT, &reflect_tick(ME, SPIRIT, 1000, 18_010_340, REFLECTION));
        m.feed(S, OPCODE_DAMAGE, &reflected_hit(ME, SPIRIT, 1000));
        m.feed(2 * S, OPCODE_DOT, &reflect_tick(ME, SPIRIT, 1000, 18_010_340, REFLECTION));
        m.feed(2 * S, OPCODE_DAMAGE, &reflected_hit(ME, SPIRIT, 199));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 2690, "your hit still landed in full");
        assert_eq!(e.total_taken, 1199, "the hits, not the ticks too");
        let rows: Vec<(u32, u64, u64)> = e.taken[0].skills.iter().map(|s| (s.skill, s.damage, s.hits)).collect();
        assert_eq!(rows, [(REFLECTION, 1199, 2)]);
        let a = m.analysis(3 * S).unwrap();
        assert_eq!(a.taken.iter().map(|h| (h.skill, h.damage, h.flags)).collect::<Vec<_>>(), [(REFLECTION, 1000, TimelineHit::REFLECTED), (REFLECTION, 199, TimelineHit::REFLECTED)]);
        // The combat text: each once, as reflected.
        let taken: Vec<(u64, u32, bool)> = m
            .combat_text()
            .since(0, usize::MAX)
            .iter()
            .filter(|e| e.kind == Kind::Taken)
            .map(|e| (e.amount, e.skill, e.reflected))
            .collect();
        assert_eq!(taken, [(1000, REFLECTION, true), (199, REFLECTION, true)]);
    }

    #[test]
    fn a_reflect_of_a_basic_attack_counts_once() {
        // A Basic Attack (an Elementalist's spirit's, 100014) names no class, so its tick
        // wasn't taken for a mob's effect and was counted besides the hit (5,000 too much
        // in an open-world fight on 2026-10-24).
        const MOB: u64 = 59_839;
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 5000));
        m.feed(S, OPCODE_DAMAGE, &hit(ME, MOB, 1_227_000, 50));
        m.feed(2 * S, OPCODE_DOT, &reflect_tick(ME, MOB, 1000, 100_014, REFLECTION));
        m.feed(2 * S, OPCODE_DAMAGE, &reflected_hit(ME, MOB, 1000));
        let e = m.snapshot().encounter.unwrap();
        let rows: Vec<(u32, u64)> = e.taken[0].skills.iter().map(|s| (s.skill, s.damage)).collect();
        assert_eq!(rows, [(REFLECTION, 1000), (1_227_000, 50)]);
        assert_eq!(e.total_taken, 1050);
    }

    #[test]
    fn a_reflect_of_yours_is_your_damage_under_the_reflecting_skill() {
        const SCARECROW: u64 = 30_710;
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(SCARECROW, ME, 11_010_340, 5000));
        // Its hit of 1 on you comes back to it with Wave Armor, twice.
        for at in [2 * S, 12 * S] {
            m.feed(at, OPCODE_DAMAGE, &hit(ME, SCARECROW, 1_247_410, 1));
            m.feed(at, OPCODE_DOT, &reflect_tick(SCARECROW, ME, 1, 1_247_410, WAVE_ARMOR));
            m.feed(at, OPCODE_DAMAGE, &reflected_hit(SCARECROW, ME, 1));
        }
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_damage, 5002);
        let rows: Vec<(u32, u64, u64, u64)> = e.players[0].skills.iter().map(|s| (s.skill, s.damage, s.hits, s.outcomes.casts)).collect();
        // (Rows go by base skill.)
        assert_eq!(rows, [(11_010_000, 5000, 1, 1), (11_410_000, 2, 2, 0)], "no cast, and nothing under the scarecrow's skill");
        assert_eq!(e.players[0].class_code, Some(11));
        let a = m.analysis(13 * S).unwrap();
        let reflected: Vec<u8> = a.hits.iter().filter(|h| h.skill == WAVE_ARMOR).map(|h| h.flags).collect();
        assert_eq!(reflected, [TimelineHit::REFLECTED; 2]);
        let dealt: Vec<(u64, u32, bool)> = m
            .combat_text()
            .since(0, usize::MAX)
            .iter()
            .filter(|e| e.kind == Kind::Dealt)
            .map(|e| (e.amount, e.skill, e.reflected))
            .collect();
        assert_eq!(dealt, [(5000, 11_010_340, false), (1, WAVE_ARMOR, true), (1, WAVE_ARMOR, true)]);
    }

    #[test]
    fn a_reflect_without_its_tick_keeps_its_damage() {
        const MOB: u64 = 31_865;
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 3000));
        // A hit with no tick: skill 0, still reflected. A tick just after it is its.
        m.feed(2 * S, OPCODE_DAMAGE, &reflected_hit(ME, MOB, 700));
        m.feed(2 * S + 50_000, OPCODE_DOT, &reflect_tick(ME, MOB, 700, 18_010_340, REFLECTION));
        // A tick no hit follows isn't counted (only the hit is ever damage); it is noted.
        m.feed(3 * S, OPCODE_DOT, &reflect_tick(ME, MOB, 400, 18_010_340, REFLECTION));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 3000));
        let e = m.snapshot().encounter.unwrap();
        let rows: Vec<(u32, u64, u64)> = e.taken[0].skills.iter().map(|s| (s.skill, s.damage, s.hits)).collect();
        assert_eq!(rows, [(0, 700, 1)]);
        assert_eq!(e.total_taken, 700);
        assert_eq!(m.reflect_ticks_alone(), 1);
        let a = m.analysis(5 * S).unwrap();
        assert_eq!(a.taken.iter().map(|h| (h.t, h.flags)).collect::<Vec<_>>(), [(1000, TimelineHit::REFLECTED)]);
    }

    #[test]
    fn a_reflect_tick_left_waiting_never_lands_in_another_fight() {
        // A tick as a fight's last message, then the fight goes idle: before, the next
        // fight's first hit counted it, in that fight, timed before it began.
        const MOB: u64 = 31_865;
        let mut m = meter_as_me();
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 3000));
        m.feed(S, OPCODE_DOT, &reflect_tick(ME, MOB, 1000, 18_010_340, REFLECTION));
        m.feed(60 * S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 2000));
        assert_eq!(m.last.as_ref().map(|e| e.taken.len()), Some(0));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.total_damage, e.total_taken), (2000, 0));
        assert_eq!(m.reflect_ticks_alone(), 1);
        // More waiting than are kept: the oldest go, and each one's hit still counts once.
        for n in 0..crate::reflects::KEPT as u64 + 1 {
            m.feed(61 * S, OPCODE_DOT, &reflect_tick(ME, MOB + 1 + n, 500, 18_010_340, REFLECTION));
        }
        m.feed(61 * S, OPCODE_DAMAGE, &reflected_hit(ME, MOB + 1, 500));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.total_taken, 500);
    }

    #[test]
    fn fights_saved_before_reflects_still_load() {
        // A recap hit as 0.58.0 saved it: not reflected.
        let old = r#"{"before_s":1.5,"skill":100018,"skill_name":null,"from":"Mob 2400002","from_type":2400002,"amount":500,"dot":false,"hp":4500}"#;
        let hit: RecapHit = serde_json::from_str(old).unwrap();
        assert!(!hit.reflected);
        // Saved the same way when it isn't one, so older versions read it as they did.
        assert_eq!(serde_json::to_string(&hit).unwrap(), old);
        let reflected = RecapHit { reflected: true, ..hit };
        let json = serde_json::to_string(&reflected).unwrap();
        assert!(json.ends_with(r#","reflected":true}"#));
        assert_eq!(serde_json::from_str::<RecapHit>(&json).unwrap(), reflected);
        // The hit flags' last bit, which no older fight has set.
        let h = TimelineHit { t: 5, player: 1, target: 2, skill: REFLECTION, cast: 0, damage: 9, flags: TimelineHit::REFLECTED, n: 1, parried: false };
        assert_eq!(serde_json::from_str::<TimelineHit>(&serde_json::to_string(&h).unwrap()).unwrap(), h);
    }

    /// A 0x3804 payload of yours on the boss: a hit with `block` (special, position) and
    /// damage, or with `effect` and no damage (a crowd-control effect, result 6 resisted).
    fn on_boss(skill: u32, cast_id: u8, result: u8, block: Option<(u8, u8)>, dmg: Option<u64>, effect: Option<u32>) -> Vec<u8> {
        on_boss_by(ME, skill, cast_id, result, block, dmg, effect)
    }

    /// The same, by `attacker`.
    fn on_boss_by(attacker: u64, skill: u32, cast_id: u8, result: u8, block: Option<(u8, u8)>, dmg: Option<u64>, effect: Option<u32>) -> Vec<u8> {
        let flags = u16::from(block.is_some()) * 0x02 + u16::from(dmg.is_some()) * 0x04 + u16::from(effect.is_some()) * 0x100;
        let mut p = encode_varint(BOSS);
        p.extend(flags.to_le_bytes());
        p.extend(encode_varint(attacker));
        p.extend(skill.to_le_bytes());
        p.extend([cast_id, result]);
        if let Some((special, position)) = block {
            p.extend([special, 0, position]);
        }
        p.extend(0u32.to_le_bytes());
        p.extend(1u32.to_le_bytes());
        p.extend(encode_varint(0));
        if let Some(d) = dmg {
            p.extend(encode_varint(d));
        }
        if let Some(e) = effect {
            p.extend(encode_varint(1));
            p.extend(e.to_le_bytes());
        }
        p.extend(1u16.to_le_bytes());
        p
    }

    #[test]
    fn a_fight_keeps_parries_staggers_and_resisted_crowd_control() {
        let mut m = meter_with_boss();
        // A crit from the front the boss parried, a hit from behind, then a stun of the
        // same cast it resisted.
        m.feed(S, OPCODE_DAMAGE, &on_boss(17_050_240, 1, 3, Some((0x02, 2)), Some(900), None));
        m.feed(2 * S, OPCODE_DAMAGE, &on_boss(17_050_240, 2, 2, Some((0, 1)), Some(1800), None));
        m.feed(2 * S, OPCODE_DAMAGE, &on_boss(17_050_240, 2, 6, Some((0, 1)), None, Some(100_000_311)));
        // Broken (state 3), a crit from behind while staggered, then the gauge back.
        m.feed(3 * S, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        m.feed(3 * S + 400_000, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        m.feed(3 * S + 500_000, OPCODE_DAMAGE, &on_boss(17_050_240, 3, 3, Some((0, 1)), Some(3000), None));
        m.feed(8 * S + 100_000, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 3, 1, 0x2d, 2, 0, 0, 0x31, 0, 0, 0, 2]);

        let a = m.analysis(9 * S).unwrap();
        assert_eq!(a.hits.iter().map(|h| h.parried).collect::<Vec<_>>(), [true, false, false]);
        // The resisted stun is still a miss to accuracy, and counted apart.
        let me = &a.view.players[0];
        assert_eq!((me.hits, me.outcomes.missed, me.outcomes.cc_resisted), (3, 1, 1));
        let hold = a.hold.clone().unwrap();
        assert_eq!(hold.staggers, [StaggerSpan { target: BOSS, start: 2000, end: 7100 }]);
        assert_eq!(hold.resisted, [ResistedCc { player: ME, target: BOSS, skill: 17_050_240, n: 1 }]);

        let h = crate::holdup::hold_up(&a, |t| t == BOSS).unwrap();
        let r = &h.rows[0];
        assert_eq!((r.parried.k, r.parried.n, r.cc_resisted), (1, 1, 1));
        assert_eq!((r.crit_front.k, r.crit_front.n, r.crit_back.k, r.crit_back.n), (1, 1, 0, 1));
        assert_eq!((r.crit_staggered.k, r.crit_staggered.n), (1, 1));

        // Saved and loaded: only the parried hit carries the field.
        let json = serde_json::to_string(&a).unwrap();
        assert_eq!(json.matches("\"parried\"").count(), 1);
        assert_eq!(serde_json::from_str::<Analysis>(&json).unwrap(), a);
    }

    #[test]
    fn a_stagger_whose_end_was_missed_lasts_a_stagger() {
        let mut m = meter_with_boss();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // Broken twice, 20 s apart, with no gauge between: the first ends after a stagger's
        // length, and the second is a stagger of its own, cut at the fight's end.
        m.feed(2 * S, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        m.feed(22 * S, state::OPCODE_STAGGER, &[0xff, 0x85, 0x01, 0, 3, 2]);
        m.feed(24 * S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        let a = m.analysis(24 * S).unwrap();
        let max_ms = (crate::holdup::STAGGER_MAX_US / 1000) as u32;
        let spans: Vec<(u32, u32)> = a.hold.unwrap().staggers.iter().map(|s| (s.start, s.end)).collect();
        assert_eq!(spans, [(1000, 1000 + max_ms), (21_000, 23_000)]);
    }

    const BREAK: [u8; 6] = [0xff, 0x85, 0x01, 0, 3, 2];
    const GAUGE_BACK: [u8; 14] = [0xff, 0x85, 0x01, 3, 1, 0x2d, 2, 0, 0, 0x31, 0, 0, 0, 2];

    #[test]
    fn a_fight_begun_during_a_stagger_keeps_it() {
        let mut m = meter_with_boss();
        // Broken before your first hit, two crits of yours from behind, the gauge back, then
        // a hit that didn't crit.
        m.feed(S, state::OPCODE_STAGGER, &BREAK);
        m.feed(2 * S, OPCODE_DAMAGE, &on_boss(17_050_240, 1, 3, Some((0, 1)), Some(3000), None));
        m.feed(3 * S, OPCODE_DAMAGE, &on_boss(17_050_240, 2, 3, Some((0, 1)), Some(3000), None));
        m.feed(6 * S, state::OPCODE_STAGGER, &GAUGE_BACK);
        m.feed(7 * S, OPCODE_DAMAGE, &on_boss(17_050_240, 3, 2, Some((0, 1)), Some(1000), None));
        let a = m.analysis(8 * S).unwrap();
        // It began before the fight's first hit: from 0, so that hit can't be placed and is
        // left out; the next is inside it.
        assert_eq!(a.hold.clone().unwrap().staggers, [StaggerSpan { target: BOSS, start: 0, end: 4000 }]);
        let h = crate::holdup::hold_up(&a, |t| t == BOSS).unwrap();
        let r = &h.rows[0];
        assert_eq!((r.crit_staggered.k, r.crit_staggered.n, r.crit_back.k, r.crit_back.n), (1, 1, 0, 1));
    }

    #[test]
    fn a_late_join_takes_in_the_staggers_before_it() {
        const OTHER: u64 = 15772;
        let mut m = meter_with_boss();
        // Another player hits the boss, breaks it and crits it while staggered, and a stagger
        // that ended before all that is forgotten; only then your first hit.
        m.feed(S, state::OPCODE_STAGGER, &BREAK);
        m.feed(S + 100_000, state::OPCODE_STAGGER, &GAUGE_BACK);
        m.feed(10 * S, OPCODE_DAMAGE, &on_boss_by(OTHER, 11_020_240, 1, 2, Some((0, 1)), Some(500), None));
        m.feed(11 * S, state::OPCODE_STAGGER, &BREAK);
        m.feed(12 * S, OPCODE_DAMAGE, &on_boss_by(OTHER, 11_020_240, 2, 3, Some((0, 1)), Some(900), None));
        m.feed(16 * S, state::OPCODE_STAGGER, &GAUGE_BACK);
        m.feed(17 * S, OPCODE_DAMAGE, &on_boss(17_050_240, 1, 2, Some((0, 1)), Some(1000), None));
        // The fight took in their hits, and the stagger they fell in.
        let enc = m.current.as_ref().unwrap();
        assert_eq!(enc.hits.len(), 3);
        assert_eq!(enc.staggers.spans().map(|s| (s.target, s.from_us, s.to_us)).collect::<Vec<_>>(), [(BOSS, 11 * S, Some(16 * S))]);
        // Shown here are only your hits, after it: it isn't this fight's.
        assert_eq!(m.analysis(18 * S).unwrap().hold.unwrap().staggers, []);
    }

    #[test]
    fn a_skill_that_always_crit_is_left_out_in_a_short_fight_after() {
        use crate::holdup::CritSkill;
        let mut m = meter_with_boss();
        // A long fight: 30 crits of one skill, 12 of another, from behind, and none of either
        // while the boss is staggered counts.
        m.feed(S / 2, state::OPCODE_STAGGER, &BREAK);
        m.feed(S / 2 + 1000, OPCODE_DAMAGE, &on_boss(17_010_240, 99, 2, Some((0, 1)), Some(100), None));
        m.feed(S / 2 + 2000, state::OPCODE_STAGGER, &GAUGE_BACK);
        for i in 0..30u8 {
            m.feed(S + u64::from(i) * 100_000, OPCODE_DAMAGE, &on_boss(17_050_240, i, 3, Some((0, 1)), Some(100), None));
            if i < 12 {
                m.feed(S + u64::from(i) * 100_000, OPCODE_DAMAGE, &on_boss(17_010_240, i, 3, Some((0, 1)), Some(100), None));
            }
        }
        let a = m.analysis(5 * S).unwrap();
        let hold = a.hold.clone().unwrap();
        assert_eq!(hold.sure_crits, [CritSkill { player: ME, skill: 17_050_240, n: 30 }]);
        assert_eq!(hold.maybe_crits, [CritSkill { player: ME, skill: 17_010_240, n: 12 }]);
        // A short one after: three hits of it, all left out of the crit counts.
        m.end_fight(6 * S);
        for i in 0..3u8 {
            m.feed(10 * S + u64::from(i) * S, OPCODE_DAMAGE, &on_boss(17_050_240, 40 + i, 3, Some((0, 1)), Some(100), None));
        }
        m.feed(14 * S, OPCODE_DAMAGE, &on_boss(17_010_240, 50, 2, Some((0, 1)), Some(100), None));
        let a = m.analysis(15 * S).unwrap();
        assert_eq!(a.hold.clone().unwrap().sure_crits, [CritSkill { player: ME, skill: 17_050_240, n: 33 }]);
        let h = crate::holdup::hold_up(&a, |t| t == BOSS).unwrap();
        assert_eq!((h.sure_crits.as_slice(), h.maybe_crits.as_slice()), ([17_050_240].as_slice(), [].as_slice()));
        assert_eq!((h.rows[0].crit_back.k, h.rows[0].crit_back.n), (0, 1));
    }

    #[test]
    fn a_fight_saved_before_parries_were_kept_still_loads() {
        // As v0.58.0 saved it: no `hold`, hits without `parried` (one using all eight flag
        // bits), outcomes without `cc_resisted`.
        let json = r#"{"view":{"active":false,"duration_s":5.0,"total_damage":10,"total_dps":2.0,"target":"Boss",
            "target_id":7,"target_type":2400002,"target_count":1,"start_us":0,"end_us":5000000,
            "players":[{"id":1,"name":"Testchanter","is_self":true,"class_code":18,"class_name":"Chanter","damage":10,
            "dps":2.0,"share":1.0,"hits":2,"max_hit":6,"outcomes":{"casts":2,"crits":1,"back":1,"front":1,"perfect":0,
            "double":0,"multi":0,"multi_hits":2,"missed":3},"skills":[]}]},
            "hits":[{"t":0,"player":1,"target":7,"skill":18010340,"cast":4,"damage":6,"flags":255,"n":1},
            {"t":900,"player":1,"target":7,"skill":18010340,"cast":5,"damage":4,"flags":68,"n":1}],
            "effects":[],"names":{},"mob_types":{}}"#;
        let a: Analysis = serde_json::from_str(json).unwrap();
        assert_eq!(a.hold, None);
        assert_eq!(a.hits.iter().map(|h| (h.flags, h.parried)).collect::<Vec<_>>(), [(255, false), (68, false)]);
        assert_eq!((a.view.players[0].outcomes.missed, a.view.players[0].outcomes.cc_resisted), (3, 0));
        // Nothing to read out for it: not "none parried".
        assert!(crate::holdup::hold_up(&a, |_| true).is_none());
    }

    #[test]
    fn a_parried_hit_still_loads_in_the_version_before() {
        // Why a parry isn't a ninth flag bit: v0.58.0 reads `flags` as a u8 and skips a
        // field it doesn't know, so a fight saved now still opens there (without parries).
        #[derive(Deserialize)]
        #[allow(dead_code)]
        struct HitBefore {
            t: u32,
            player: u64,
            target: u64,
            skill: u32,
            cast: u8,
            damage: u64,
            flags: u8,
            n: u8,
        }
        let h = TimelineHit { t: 5, player: 1, target: 2, skill: 3, cast: 4, damage: 9, flags: 0xc5, n: 1, parried: true };
        let before: HitBefore = serde_json::from_str(&serde_json::to_string(&h).unwrap()).unwrap();
        assert_eq!((before.flags, before.damage), (0xc5, 9));
        assert!(serde_json::from_str::<HitBefore>(r#"{"t":5,"player":1,"target":2,"skill":3,"cast":4,"damage":9,"flags":256,"n":1}"#).is_err());
    }

    #[test]
    fn analysis_keeps_effects_on_healers_who_dealt_no_damage() {
        // The party's buff uptime has a column for a healer who only healed.
        const MOB: u64 = 31865;
        let mut m = meter_as_me();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testy"));
        m.set_scope(Scope::Everyone);
        m.feed(S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 1000));
        m.feed(2 * S, OPCODE_DOT, &heal(ME, 15772, 18_730_002, 200));
        // Your Undefeated Mantra on Testy.
        let mut apply = encode_varint(15772);
        apply.push(1);
        apply.push(0x13);
        apply.extend(encode_varint(2094));
        apply.extend(181_900_411u32.to_le_bytes());
        apply.extend(8000u64.to_le_bytes());
        apply.extend(0u64.to_le_bytes());
        apply.extend(encode_varint(ME));
        apply.push(0x0d);
        apply.extend(18_190_041u32.to_le_bytes());
        m.feed(3 * S, crate::buffs::OPCODE_BUFF_APPLY, &apply);
        m.feed(4 * S, OPCODE_DAMAGE, &hit(MOB, ME, 18_010_340, 1000));
        let a = m.analysis(4 * S).unwrap();
        assert!(a.view.players.iter().all(|p| p.id != 15772), "Testy dealt no damage");
        assert!(a.view.healing.iter().any(|p| p.id == 15772));
        assert_eq!(a.effects.iter().filter(|e| e.target == 15772).map(|e| (e.effect, e.source)).collect::<Vec<_>>(), [(181_900_411, ME)]);
    }

    #[test]
    fn analysis_keeps_presses_and_your_cooling() {
        use crate::intervals::CastKind;
        // Hellfire charged and let go at its third level (as in the cast bar's test, from a
        // capture of 2026-11-19), just before the first hit.
        let mine = |rest: &[u8]| [encode_varint(ME), rest.to_vec()].concat();
        let start = mine(&[
            0x01, 0xac, 0xcc, 0xe5, 0x00, 0x0e, 0x02, 0xe6, 0xa7, 0x01, 0xc5, 0x6c, 0x78, 0x42, 0x9e, 0x14, 0x58, 0x47, 0xbd, 0xc1, 0x25, 0x47,
            0x00, 0x12, 0xb3, 0x47, 0xe3, 0xa5, 0x8b, 0x3f, 0x01,
        ]);
        let cast = mine(&[
            0x00, 0xaf, 0xcc, 0xe5, 0x00, 0x1d, 0x02, 0xe6, 0xa7, 0x01, 0xc5, 0x6c, 0x78, 0x42, 0x9e, 0x14, 0x58, 0x47, 0xbd, 0xc1, 0x25, 0x47,
            0x00, 0x12, 0xb3, 0x47, 0x9e, 0x55, 0x01, 0xa4, 0xd2, 0x02,
        ]);
        let cooldown = parse_cast(&cast).unwrap().cooldown_ms;
        assert!(cooldown > 2_000, "{cooldown}");
        let mut m = meter_as_me();
        m.feed(9 * S + 500_000, OPCODE_CHARGE_START, &start);
        m.feed(10 * S - 100_000, OPCODE_CAST, &cast);
        m.feed(10 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        m.feed(12 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        let a = m.analysis(12 * S).unwrap();
        assert!(a.presses.kept);
        assert_eq!(a.presses.casts.iter().map(|c| (c.t, c.skill, c.kind)).collect::<Vec<_>>(), [(-500, 15_060_140, CastKind::Charge), (-100, 15_060_143, CastKind::Button)]);
        assert_eq!(a.presses.cooling.iter().map(|s| (s.button, s.start, s.end)).collect::<Vec<_>>(), [(15_060_000, 0, 2_000)]);
        // Saved and read back, as the history keeps it.
        let back: Analysis = serde_json::from_str(&serde_json::to_string(&a).unwrap()).unwrap();
        assert_eq!(back.presses, a.presses);
    }

    #[test]
    fn analyses_saved_before_presses_were_kept_still_load() {
        let a = meter_as_me_with_a_fight();
        let mut json: serde_json::Value = serde_json::to_value(&a).unwrap();
        json.as_object_mut().unwrap().remove("presses");
        let old: Analysis = serde_json::from_value(json).unwrap();
        assert!(!old.presses.kept && old.presses.casts.is_empty());
        assert_eq!(old.hits, a.hits);
    }

    fn meter_as_me_with_a_fight() -> Analysis {
        let mut m = meter_as_me();
        m.feed(10 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        m.analysis(10 * S).unwrap()
    }

    /// A `0x8d00` with one of your u32 stats.
    fn your_stat(stat: u8, value: u32) -> Vec<u8> {
        let mut p = encode_varint(ME);
        p.extend([0x01, 1, stat]);
        p.extend(value.to_le_bytes());
        p
    }

    #[test]
    fn a_brawlers_rage_and_rampage() {
        // Not known to be a Brawler: no Rage, whatever stat 2 says (a Chanter's sat at 0).
        let mut m = meter_as_me();
        m.feed(S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 0));
        assert_eq!(m.self_bars().unwrap().rage, None);
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 1000));
        assert_eq!(m.self_bars().unwrap().rage, None);

        // A Brawler (a cooldown the game tells you of: Chain Fist), before Rage comes.
        let mut m = meter_as_me();
        let mut cd = vec![1];
        cd.extend(19_420_000u32.to_le_bytes());
        cd.extend(encode_varint(9_400));
        m.feed(S, crate::cooldowns::OPCODE_COOLDOWN, &cd);
        assert_eq!(m.your_class(), Some(19));
        assert_eq!(m.self_bars().unwrap().rage, None, "unknown until the game sends it");
        m.feed(2 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 1249));
        let r = m.self_bars().unwrap().rage.unwrap();
        assert_eq!((r.value, r.max, r.max_sent, r.full, r.rampage), (1249, crate::rage::RAGE_FLOOR, false, false, false));
        m.feed(3 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 1250));
        assert!(m.self_bars().unwrap().rage.unwrap().full);
        m.feed(4 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 1275));
        m.feed(5 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 1250));
        let r = m.self_bars().unwrap().rage.unwrap();
        assert_eq!((r.max, r.full), (1275, false));

        // Rampage on you (no set length, as the game sends it): on until it's removed.
        let mut apply = encode_varint(ME);
        apply.push(1);
        apply.push(0x13);
        apply.extend(encode_varint(77));
        apply.extend(191_300_003u32.to_le_bytes());
        apply.extend(0u64.to_le_bytes());
        apply.extend(0u64.to_le_bytes());
        apply.extend(encode_varint(ME));
        apply.push(0x0d);
        apply.extend(19_130_130u32.to_le_bytes());
        m.feed(6 * S, crate::buffs::OPCODE_BUFF_APPLY, &apply);
        m.feed(6 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 1275));
        let r = m.self_bars().unwrap().rage.unwrap();
        assert!(r.full && r.rampage);
        let mut remove = encode_varint(ME);
        remove.extend([1, 0]);
        remove.extend(encode_varint(77));
        remove.push(1);
        m.feed(20 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 0));
        m.feed(20 * S, crate::buffs::OPCODE_BUFF_REMOVE, &remove);
        let r = m.self_bars().unwrap().rage.unwrap();
        assert_eq!((r.value, r.full, r.rampage), (0, false, false));

        // The game's max, once sent, is used.
        m.feed(21 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE_MAX, 1275));
        let r = m.self_bars().unwrap().rage.unwrap();
        assert_eq!((r.max, r.max_sent), (1275, true));
    }

    #[test]
    fn a_brawlers_rage_cap_is_kept_over_a_new_login_of_the_same_character_only() {
        // A Brawler capped at 1,275 (a passive adds 25), then a new login (a new entity ID:
        // a character switch, or a new server) as `name`, a Brawler again, its Rage at 1,250.
        let relogged_as = |name: &str| {
            let mut m = Meter::default();
            m.feed(0, OPCODE_SELF_SPAWN, &spawn(ME, "Testbrawler"));
            let mut cd = vec![1];
            cd.extend(19_420_000u32.to_le_bytes());
            cd.extend(encode_varint(9_400));
            m.feed(S, crate::cooldowns::OPCODE_COOLDOWN, &cd);
            m.feed(2 * S, hp::OPCODE_HP, &your_stat(hp::STAT_RAGE, 1275));
            assert_eq!(m.self_bars().unwrap().rage.unwrap().max, 1275);
            m.feed(10 * S, OPCODE_SELF_SPAWN, &spawn(4242, name));
            assert_eq!(m.registry.self_id(), Some(4242));
            m.feed(11 * S, crate::cooldowns::OPCODE_COOLDOWN, &cd);
            let mut p = encode_varint(4242);
            p.extend([0x01, 1, hp::STAT_RAGE]);
            p.extend(1250u32.to_le_bytes());
            m.feed(12 * S, hp::OPCODE_HP, &p);
            m.self_bars().unwrap().rage.unwrap()
        };
        // The same character: 1,250 isn't its full.
        let r = relogged_as("Testbrawler");
        assert_eq!((r.max, r.full), (1275, false));
        // An alt capped at 1,250: full, not kept under the first one's cap for good.
        let r = relogged_as("Testalt");
        assert_eq!((r.max, r.full), (1250, true));
    }

    /// An effect put on `target` (`0x382a`): no skill, `duration_ms` long (`NO_END_MS`: no
    /// end), by `source`.
    fn effect_on(target: u64, instance: u64, effect: u32, duration_ms: u32, source: u64) -> Vec<u8> {
        let mut p = encode_varint(target);
        p.push(1);
        p.push(0x12);
        p.extend(encode_varint(instance));
        p.extend(effect.to_le_bytes());
        p.extend(u64::from(duration_ms).to_le_bytes());
        p.extend(0u64.to_le_bytes());
        p.extend(encode_varint(source));
        p.push(0x0d);
        p
    }

    /// A meter in a party with "Testchanter" (15772), and a boss.
    fn meter_with_member() -> Meter {
        let mut m = meter_with_boss();
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testchanter"));
        let me = m.registry().self_name().unwrap().to_string();
        m.feed(0, OPCODE_PARTY_ROSTER, &roster(&["Testchanter", &me]));
        m
    }

    #[test]
    fn a_party_members_death_comes_with_the_effects_on_them() {
        let mut m = meter_with_member();
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 9000));
        // The boss's 10 s debuff on them, 2 s before; a 1 s one whose end passed long
        // before (its removal missed); and your 30 s buff on them.
        m.feed(2 * S, crate::buffs::OPCODE_BUFF_APPLY, &effect_on(15772, 501, 16_043_701, 10_000, BOSS));
        m.feed(S, crate::buffs::OPCODE_BUFF_APPLY, &effect_on(15772, 502, 12_000_161, 1_000, BOSS));
        m.feed(2 * S, crate::buffs::OPCODE_BUFF_APPLY, &effect_on(15772, 503, 181_200_101, 30_000, ME));
        m.feed(4 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_015, 9500));
        m.feed(4 * S, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(4 * S, OPCODE_DEATH, &death(15772, 100_015, BOSS));
        // Everything comes off them right after.
        let mut remove = encode_varint(15772);
        remove.extend([3, 0]);
        for i in [501, 502, 503] {
            remove.extend(encode_varint(i));
            remove.push(1);
            if i != 503 {
                remove.push(0);
            }
        }
        m.feed(4 * S, crate::buffs::OPCODE_BUFF_REMOVE, &remove);
        let e = m.snapshot().encounter.unwrap();
        let d = &e.deaths[0];
        let on: Vec<_> = d.effects.iter().map(|x| (x.effect, x.from_mob, x.left_ms, x.age_ms)).collect();
        assert_eq!(on, [(16_043_701, true, Some(8_000), 2_000), (181_200_101, false, Some(28_000), 2_000)]);
        // The popup's feed has it, with the same recap.
        let (seq, feed) = m.deaths_after(0);
        assert_eq!((seq, feed.len()), (1, 1));
        let f = &feed[0];
        assert_eq!((f.seq, f.at_us, f.in_fight, f.hp_last), (1, 4 * S, true, Some(9000)));
        assert_eq!(f.death, DeathView { t_ms: None, ..d.clone() });
        assert_eq!((f.death.hp_before, f.death.hits.last().map(|h| h.amount)), (Some(9000), Some(9500)));
        // Asked again from its number: nothing new.
        assert_eq!(m.deaths_after(seq), (1, Vec::new()));
    }

    #[test]
    fn a_death_with_no_fight_on_is_still_told() {
        let mut m = meter_with_member();
        m.feed(S, hp::OPCODE_HP, &hp_update(ME, 8000));
        m.feed(2 * S, crate::buffs::OPCODE_BUFF_APPLY, &effect_on(ME, 601, 12_000_175, 5_000, BOSS));
        // A scripted kill: HP to 0 and a death with no skill and no killer, no hit at all.
        m.feed(3 * S, hp::OPCODE_HP, &hp_update(ME, 0));
        m.feed(3 * S, OPCODE_DEATH, &death(ME, 0, 0));
        assert!(m.snapshot().encounter.is_none(), "no fight");
        let (seq, feed) = m.deaths_after(0);
        assert_eq!((seq, feed.len()), (1, 1));
        let f = &feed[0];
        assert_eq!((f.in_fight, f.hp_last, f.death.entity, f.death.skill), (false, Some(8000), ME, 0));
        // Their last HP is what it took; there was no killing blow.
        assert_eq!((Some(f.death.name.as_str()), f.death.hp_before, f.death.blow, f.death.max_hp), (m.registry().self_name(), None, None, Some(8000)));
        assert!(f.death.hits.is_empty());
        assert_eq!(f.death.effects.iter().map(|x| (x.effect, x.from_mob)).collect::<Vec<_>>(), [(12_000_175, true)]);
        // A stranger's death isn't yours or your party's.
        m.feed(4 * S, OPCODE_PLAYER_SPAWN, &spawn(15900, "Teststranger"));
        m.feed(5 * S, OPCODE_DEATH, &death(15900, 100_015, BOSS));
        assert_eq!(m.deaths_after(seq).1.len(), 0);
    }

    #[test]
    fn a_death_after_a_revive_is_another_death() {
        let mut m = meter_with_member();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_015, 9500));
        m.feed(2 * S, OPCODE_DEATH, &death(15772, 100_015, BOSS));
        m.feed(5 * S, state::OPCODE_REVIVED, &encode_varint(15772));
        m.feed(5 * S + 650_000, OPCODE_DAMAGE, &hit(15772, BOSS, 100_016, 9500));
        m.feed(5 * S + 650_000, OPCODE_DEATH, &death(15772, 100_016, BOSS));
        let (seq, feed) = m.deaths_after(0);
        assert_eq!(seq, 2);
        // (Each recap as it was when they died: the revive came after.)
        let got: Vec<_> = feed.iter().map(|f| (f.seq, f.at_us, f.death.skill, f.death.revived_after_s)).collect();
        assert_eq!(got, [(1, 2 * S, 100_015, None), (2, 5 * S + 650_000, 100_016, None)]);
        // Only the newer one, asked from the first.
        assert_eq!(m.deaths_after(1).1.iter().map(|f| f.seq).collect::<Vec<_>>(), [2]);
    }

    #[test]
    fn a_death_saved_by_v0_58_0_reads_with_no_effects() {
        let old = r#"{"entity":1,"name":"Testchanter","at_s":1.0,"killer":null,"killer_type":null,"skill":5,"skill_name":null,"time_to_death_s":1.0,"direct":1,"over_time":0,"healed":0,"hits":[],"last_heal":null,"revived_after_s":null,"t_ms":12,"window_s":15.0,"max_hp":9000,"hp":[],"shield":[],"hp_before":800,"casts":[],"also_hit":0,"also_avoided":0,"place":null,"mechanic":null,"boss_hp":0.5}"#;
        let d: DeathView = serde_json::from_str(old).unwrap();
        assert!(d.effects.is_empty());
        assert_eq!((d.hp_before, d.boss_hp), (Some(800), Some(0.5)));
        // And one saved now reads back as it was.
        let mut d = d;
        d.effects.push(crate::deathfeed::DeathEffect { effect: 16_043_701, skill: None, stacks: 2, from_mob: true, left_ms: None, age_ms: 2500, name: Some("Keen Restraint".into()), icon_key: None });
        let back: DeathView = serde_json::from_str(&serde_json::to_string(&d).unwrap()).unwrap();
        assert_eq!(back, d);
        // Its killing blow isn't known (the analysis works it out from the hits), and a
        // hit saved then isn't marked as one of it.
        assert_eq!((d.blow, d.blow_hits, d.blow_checked), (None, 0, false));
        // The page is told so: it gets `blow: null` either way, and only the flag tells a
        // blow not worked out from no blow at all.
        let page = serde_json::to_value(&d).unwrap();
        assert_eq!((&page["blow"], &page["blow_checked"]), (&serde_json::Value::Null, &serde_json::Value::Bool(false)));
        let hit = r#"{"before_s":0.0,"skill":5,"skill_name":null,"from":"Mob","from_type":null,"amount":900,"dot":false,"hp":0}"#;
        let h: RecapHit = serde_json::from_str(hit).unwrap();
        assert_eq!((h.amount, h.kill), (900, false));
    }

    #[test]
    fn a_killing_blow_is_every_hit_that_landed_with_it() {
        // As in the Vakron run of 2026-10-22: a move's three hits land at once on a player
        // with 10,134 HP; another hit of the boss's came the server's frame before.
        let mut m = meter_with_member();
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 20_000));
        let before = 3 * S - 50_000;
        m.feed(before, OPCODE_DAMAGE, &hit(15772, BOSS, 100_020, 9_866));
        m.feed(before, hp::OPCODE_HP, &hp_update(15772, 10_134));
        for dmg in [5_850, 6_642, 5_529] {
            m.feed(3 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_015, dmg));
        }
        m.feed(3 * S, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(3 * S, OPCODE_DEATH, &death(15772, 100_015, BOSS));
        let d = &m.snapshot().encounter.unwrap().deaths[0];
        assert_eq!((d.hp_before, d.blow, d.blow_hits), (Some(10_134), Some(18_021), 3));
        let marked: Vec<(u64, bool)> = d.hits.iter().map(|h| (h.amount, h.kill)).collect();
        assert_eq!(marked, [(9_866, false), (5_850, true), (6_642, true), (5_529, true)]);
        // The popup has it the same.
        let f = &m.deaths_after(0).1[0];
        assert_eq!((f.death.hp_before, f.death.blow, f.death.blow_hits), (Some(10_134), Some(18_021), 3));
    }

    #[test]
    fn a_death_with_no_skill_was_a_hits_if_it_took_the_last_hp() {
        // As in a session of 2026-10-24: a tick over time takes their last 603 HP and the
        // death, 48 ms on, names no skill.
        let mut m = meter_with_member();
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 6_757));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_030, 6_154));
        m.feed(2 * S, hp::OPCODE_HP, &hp_update(15772, 603));
        let tick = 3 * S - 48_000;
        m.feed(tick, OPCODE_DAMAGE, &hit(15772, BOSS, 100_025, 603));
        m.feed(tick, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(3 * S, OPCODE_DEATH, &death(15772, 0, 0));
        let d = &m.snapshot().encounter.unwrap().deaths[0];
        assert_eq!((d.skill, d.hp_before, d.blow, d.blow_hits), (0, Some(603), Some(603), 1));
        assert_eq!(d.hits.iter().map(|h| (h.skill, h.kill)).collect::<Vec<_>>(), [(100_030, false), (100_025, true)]);

        // A scripted kill, as in another: their last hit 2 s before left them 10,091 HP,
        // then the HP went to 0 with nothing hitting them. No blow.
        let mut m = meter_with_member();
        m.set_scope(Scope::Party);
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 16_224));
        m.feed(S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_030, 6_133));
        m.feed(S, hp::OPCODE_HP, &hp_update(15772, 10_091));
        m.feed(3 * S, hp::OPCODE_HP, &hp_update(15772, 0));
        m.feed(3 * S, OPCODE_DEATH, &death(15772, 0, 0));
        let d = &m.snapshot().encounter.unwrap().deaths[0];
        assert_eq!((d.hp_before, d.blow, d.blow_hits), (None, None, 0));
        assert!(d.hits.iter().all(|h| !h.kill));
        // Known to have none, which the analysis mustn't work out again from the hits as it
        // does for a fight saved by v0.58.0.
        assert!(d.blow_checked);
        let f = &m.deaths_after(0).1[0];
        assert_eq!((f.in_fight, f.hp_last, f.death.blow), (true, Some(10_091), None));
    }

    #[test]
    fn a_death_in_a_fight_stays_one_whatever_comes_after() {
        let mut m = meter_with_member();
        m.feed(S, OPCODE_DAMAGE, &hit(BOSS, ME, 18_010_340, 5000));
        // A party member the game never named (their party HP alone came) dies in the fight.
        let mut vitals = encode_varint(15_990);
        vitals.extend(encode_varint(9_000));
        vitals.extend(encode_varint(10_000));
        vitals.extend(500u32.to_le_bytes());
        vitals.extend(1_000u32.to_le_bytes());
        m.feed(S, hp::OPCODE_PARTY_VITALS, &vitals);
        assert!(m.registry().in_party(15_990));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(15_990, BOSS, 100_015, 9_500));
        m.feed(2 * S, OPCODE_DEATH, &death(15_990, 100_015, BOSS));
        // And a named one, after which the meter is started over before the popup asks.
        m.feed(3 * S, OPCODE_DAMAGE, &hit(15772, BOSS, 100_015, 9_500));
        m.feed(3 * S, OPCODE_DEATH, &death(15772, 100_015, BOSS));
        m.reset();
        let (_, feed) = m.deaths_after(0);
        // (The hits on one the game never named aren't kept: the fight doesn't know them
        // for a player. It was in a fight all the same.)
        let got: Vec<_> = feed.iter().map(|f| (f.death.entity, f.in_fight, f.death.blow)).collect();
        assert_eq!(got, [(15_990, true, None), (15772, true, Some(9_500))]);
    }

    #[test]
    fn tickets_go_to_the_character_that_spawns_after_their_list() {
        // A character switch (the order of 2026-10-24's at 33.1 s and 40.7 s): the alt's
        // list comes while you're still the main; the alt spawns 7.6 s later.
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_SPAWN, &spawn(ME, "Testchanter"));
        let mut list = vec![1, 0x04];
        list.extend(crate::contents::ODYLE_ENERGY.to_le_bytes());
        list.push(15);
        m.feed(33 * S, crate::contents::OPCODE_TICKETS, &list);
        assert!(m.take_contents().tickets.is_empty(), "not known whose yet");
        m.feed(40 * S, OPCODE_SELF_SPAWN, &spawn(ME + 1, "Testgladiator"));
        let c = m.take_contents();
        assert_eq!((c.owner.as_deref(), c.full_list, c.tickets_us), (Some("Testgladiator"), true, 33 * S));
        assert_eq!(c.tickets[0].left(), 15);

        // A spend inside a map event carries the event's name.
        let mut join = 7u32.to_le_bytes().to_vec();
        join.push(22);
        join.extend(b"BossChallenge_MapEvent");
        m.feed(50 * S, crate::dungeon::OPCODE_MAP_EVENT_JOIN, &join);
        m.feed(60 * S, crate::contents::OPCODE_TICKET_UPDATE, &[0, 0, 4, 0, 0, 0, crate::contents::REASON_SPENT]);
        m.feed(63 * S, crate::entities::OPCODE_SELF_STATS, &[]);
        let c = m.take_contents();
        assert_eq!(c.owner.as_deref(), Some("Testgladiator"));
        assert_eq!(c.ticket_changes[0].map_event.as_deref(), Some("BossChallenge_MapEvent"));
        assert_eq!(c.tickets[0].left(), 0, "a missing count is 0");
    }

    #[test]
    fn the_world_events_follow_the_game() {
        use crate::worldevents::{OPCODE_EVENTS_NOW, OPCODE_EVENT_STATE, NEVER_MS};
        // 2026-10-23 15:29:59.500 UTC (made up).
        const OPENS: u64 = 1_792_769_399_500;
        let state = |kind_on: bool, state: u8, from: u64, to: u64| {
            // Event 220301 (varint 8d b9 0d).
            let mut p = vec![if kind_on { 3 } else { 0 }, 0x8d, 0xb9, 0x0d];
            if kind_on {
                p.push(state);
                for t in [OPENS, from, to] {
                    p.extend(t.to_le_bytes());
                }
            } else {
                p.push(0);
                p.extend(NEVER_MS.to_le_bytes());
            }
            p
        };
        let mut m = Meter::default();
        m.feed(S, OPCODE_EVENTS_NOW, &[0]);
        assert!(m.world_events().is_empty());
        m.feed(2 * S, OPCODE_EVENT_STATE, &state(true, 1, OPENS, OPENS + 180_000));
        let on = m.world_events();
        assert_eq!((on.len(), on[0].id, on[0].state, on[0].to_ms), (1, 220_301, 1, OPENS + 180_000));
        assert_eq!(m.latest_us(), 2 * S);
        m.feed(182 * S, OPCODE_EVENT_STATE, &state(true, 2, OPENS + 180_000, OPENS + 780_000));
        assert_eq!(m.world_events()[0].state, 2);
        m.feed(782 * S, OPCODE_EVENT_STATE, &state(false, 0, 0, 0));
        assert!(m.world_events().is_empty());
        // A new connection's list of what's on.
        let mut now = vec![1];
        now.extend(state(true, 2, OPENS + 180_000, OPENS + 780_000));
        m.feed(800 * S, OPCODE_EVENTS_NOW, &now);
        assert_eq!(m.world_events().len(), 1);
    }

    // Made-up mobs: two bosses, a helper marked as a boss, a boss's copy, and trash.
    const KING: (u64, u32) = (50_001, 9_100_001);
    const QUEEN: (u64, u32) = (50_002, 9_100_002);
    const HELPER: (u64, u32) = (50_003, 9_100_003);
    const COPY: (u64, u32) = (50_004, 2_900_500);
    const TRASH: (u64, u32) = (50_005, 9_100_005);
    const MAX_HP: u64 = 100_000;

    /// A mob's spawn (`0x3641`), made up: its HP and max are `hp` and [`MAX_HP`].
    fn mob_spawn(id: u64, kind: u32, hp: u64) -> Vec<u8> {
        let mut p = encode_varint(id);
        p.extend([5, 1, 2]);
        p.extend(kind.to_le_bytes());
        p.extend([0x40, 2]);
        p.extend([0; 18]);
        p.push(1);
        p.extend(encode_varint(hp));
        p.extend(encode_varint(MAX_HP));
        p.extend([0x64, 0, 0, 0]);
        p
    }

    /// A stagger gauge (`0xe005`) of 300, not broken.
    fn gauge_of(id: u64) -> Vec<u8> {
        let mut p = encode_varint(id);
        p.extend([3, 1, 0x2c, 1, 0, 0, 0x2c, 1, 0, 0, 2]);
        p
    }

    /// An NPC leaving (`0x3642`) for `reason`.
    fn leaves(id: u64, reason: u8) -> Vec<u8> {
        let mut p = encode_varint(id);
        p.extend([0, reason]);
        p
    }

    /// Messages at their seconds, in order, and what the fights that end do end as.
    fn play(m: &mut Meter, messages: &[(u64, u16, Vec<u8>)]) -> Vec<FightEnd> {
        for (at_s, opcode, p) in messages {
            m.feed(at_s * S, *opcode, p);
        }
        ends(m)
    }

    fn your_hit(at_s: u64, id: u64) -> (u64, u16, Vec<u8>) {
        (at_s, OPCODE_DAMAGE, hit(id, ME, 18_010_340, 5000))
    }

    /// You, the mobs above in view (the king and the queen with a gauge), and a hit on the
    /// king at 1 s that leaves it at 20%.
    fn meter_on_the_king() -> Meter {
        let mut m = meter_as_me();
        m.set_boss_types([KING.1, QUEEN.1, HELPER.1, COPY.1]);
        for (id, kind) in [KING, QUEEN, HELPER, COPY, TRASH] {
            m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(id, kind, MAX_HP));
        }
        for (id, _) in [KING, QUEEN] {
            m.feed(0, state::OPCODE_STAGGER, &gauge_of(id));
        }
        let started = play(&mut m, &[your_hit(1, KING.0), (1, hp::OPCODE_HP, hp_update(KING.0, MAX_HP / 5))]);
        assert!(started.is_empty());
        m
    }

    const OUT_OF_VIEW: u8 = 1;

    #[test]
    fn a_boss_out_of_view_and_back_is_one_fight() {
        let mut m = meter_on_the_king();
        let end = play(
            &mut m,
            &[
                (10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW)),
                // 18 s on it's back, a little lower than it left.
                (28, hp::OPCODE_MOB_SPAWN, mob_spawn(KING.0, KING.1, MAX_HP / 6)),
                your_hit(29, KING.0),
            ],
        );
        assert!(end.is_empty());
        // Nor does being back for good end it later.
        m.tick(40 * S);
        m.feed(140 * S, OPCODE_DEATH, &death(KING.0, 18_010_340, ME));
        let done = m.take_finished();
        assert_eq!(done.len(), 1);
        assert_eq!((done[0].view.end, done[0].view.duration_s, done[0].view.total_damage), (Some(FightEnd::Kill), 28.0, 10_000));
    }

    #[test]
    fn a_boss_back_with_more_hp_had_reset() {
        // At full, and at 77% when it left at 20% (the next try already under way).
        for hp in [MAX_HP, MAX_HP * 77 / 100] {
            let mut m = meter_on_the_king();
            let leaves = leaves(KING.0, OUT_OF_VIEW);
            assert!(play(&mut m, &[(10, state::OPCODE_NPC_REMOVED, leaves)]).is_empty());
            assert_eq!(play(&mut m, &[(28, hp::OPCODE_MOB_SPAWN, mob_spawn(KING.0, KING.1, hp))]), [FightEnd::Wipe]);
            // The next try's first hit counts: the wipe was as the boss left, not just now.
            m.feed(28 * S + 1, OPCODE_DAMAGE, &hit(KING.0, ME, 18_010_340, 700));
            let e = m.snapshot().encounter.unwrap();
            assert!(e.active && e.total_damage == 700, "{hp}");
        }
        // Up by 5% at most: it healed a little. Its HP alone tells too, when that comes first.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert!(play(&mut m, &[(20, hp::OPCODE_MOB_SPAWN, mob_spawn(KING.0, KING.1, MAX_HP / 4))]).is_empty());
        m.feed(30 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert!(play(&mut m, &[your_hit(40, KING.0)]).is_empty());
        assert_eq!(play(&mut m, &[(40, hp::OPCODE_HP, hp_update(KING.0, MAX_HP / 2))]), [FightEnd::Wipe]);
    }

    #[test]
    fn a_boss_out_of_combat_or_taken_away_as_it_leaves_is_a_wipe_at_once() {
        // Trash still up keeps its leaving combat from ending the fight.
        let mut m = meter_on_the_king();
        let end = play(&mut m, &[your_hit(2, TRASH.0), (9, state::OPCODE_COMBAT_STATE, combat(KING.0, false))]);
        assert!(end.is_empty());
        assert_eq!(play(&mut m, &[(10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW))]), [FightEnd::Wipe]);
        // Out of combat before the fight (as every mob is) says nothing.
        let mut m = meter_as_me();
        m.set_boss_types([KING.1]);
        m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(KING.0, KING.1, MAX_HP));
        m.feed(S, state::OPCODE_COMBAT_STATE, &combat(KING.0, false));
        let end = play(&mut m, &[your_hit(2, KING.0), (10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW))]);
        assert!(end.is_empty());
        // Told so while it's out of view: the same.
        assert_eq!(play(&mut m, &[(12, state::OPCODE_COMBAT_STATE, combat(KING.0, false))]), [FightEnd::Wipe]);
        // Reason 7: the game took it away, whether or not it was in view.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert_eq!(play(&mut m, &[(12, state::OPCODE_NPC_REMOVED, leaves(KING.0, state::REMOVED_GONE))]), [FightEnd::Wipe]);
    }

    #[test]
    fn a_boss_never_back_in_view_is_a_wipe() {
        // After 90 s with nothing going on, not sooner (nor idle before), ...
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        m.tick(99 * S);
        assert!(ends(&mut m).is_empty());
        m.tick(100 * S);
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        // ... with trash hit all the while, ...
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        for at in 11..100 {
            m.feed(at * S, OPCODE_DAMAGE, &hit(TRASH.0, ME, 18_010_340, 100));
        }
        assert!(ends(&mut m).is_empty());
        m.feed(100 * S, OPCODE_DAMAGE, &hit(TRASH.0, ME, 18_010_340, 100));
        // (None of which is the wipe's: it's a fight of its own, from its first hit.)
        let wipe = m.take_finished().remove(0).view;
        assert_eq!((wipe.end, wipe.total_damage, wipe.target_count, wipe.end_us), (Some(FightEnd::Wipe), 5000, 1, S));
        let trash = m.snapshot().encounter.unwrap();
        assert_eq!((trash.active, trash.total_damage, trash.start_us, trash.target_id), (true, 9000, 11 * S, Some(TRASH.0)));
        // ... and on another map.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert_eq!(play(&mut m, &[(20, OPCODE_MAP_ENTERED, vec![0x56, 4, 0, 0, 1])]), [FightEnd::Wipe]);
        // By hand it stays that.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        m.end_fight(20 * S);
        assert_eq!(ends(&mut m), [FightEnd::Manual]);
    }

    #[test]
    fn what_was_fought_after_the_boss_left_is_a_fight_of_its_own() {
        const MOB: u64 = 50_020;
        // Trash hit before and after the boss left, a new mob after, you hurt by both, and a
        // tick still on the boss.
        let hurt = |at: u64, dmg: u64| (at, OPCODE_DAMAGE, hit(ME, TRASH.0, 1_234_560, dmg));
        let mut m = meter_on_the_king();
        let end = play(
            &mut m,
            &[
                your_hit(3, TRASH.0),
                hurt(4, 70),
                (10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW)),
                (11, OPCODE_DOT, dot(KING.0, 50)),
                your_hit(20, TRASH.0),
                hurt(21, 30),
                your_hit(22, MOB),
            ],
        );
        assert!(end.is_empty());
        // While it may still come back, it's all one fight.
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 20_050);
        m.tick(100 * S);
        let done: Vec<_> = m.take_finished().into_iter().map(|f| f.view).collect();
        let of = |v: &EncounterView| (v.end, v.start_us / S, v.end_us / S, v.total_damage, v.target_count, v.total_taken);
        assert_eq!(done.iter().map(of).collect::<Vec<_>>(), [(Some(FightEnd::Wipe), 1, 11, 10_050, 2, 70), (Some(FightEnd::Idle), 20, 22, 10_000, 2, 30)]);
        assert_eq!((done[0].players[0].hits, done[1].players[0].hits), (3, 2));
        assert_eq!(done[0].boss_now_s, Some(10.0));

        // Nothing but a tick on the boss: no other fight.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        m.feed(11 * S, OPCODE_DOT, &dot(KING.0, 50));
        m.tick(100 * S);
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        assert!(!m.snapshot().encounter.unwrap().active);

        // With a lull in it, two.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert!(play(&mut m, &[your_hit(20, MOB), your_hit(22, MOB), your_hit(38, MOB), your_hit(98, TRASH.0)]).is_empty());
        m.tick(100 * S);
        let done: Vec<_> = m.take_finished().into_iter().map(|f| f.view).collect();
        let spans: Vec<_> = done.iter().map(|v| (v.end, v.start_us / S, v.end_us / S)).collect();
        assert_eq!(spans, [(Some(FightEnd::Wipe), 1, 1), (Some(FightEnd::Idle), 20, 22), (Some(FightEnd::Idle), 38, 38)]);
        // (The last of it still going on.)
        let on = m.snapshot().encounter.unwrap();
        assert_eq!((on.active, on.start_us / S, on.total_damage), (true, 98, 5000));

        // On another map, both are over.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert_eq!(play(&mut m, &[your_hit(20, MOB), (25, OPCODE_MAP_ENTERED, vec![0x56, 4, 0, 0, 1])]), [FightEnd::Wipe, FightEnd::Zone]);
    }

    #[test]
    fn a_tick_on_a_boss_out_of_view_does_not_bring_it_back() {
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        m.feed(11 * S, OPCODE_DOT, &dot(KING.0, 50));
        m.tick(100 * S);
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
    }

    #[test]
    fn another_boss_after_one_that_left_is_a_new_fight() {
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        // Trash is no such sign.
        assert!(play(&mut m, &[your_hit(20, TRASH.0)]).is_empty());
        // (And it's the trash's own fight, not the king's nor the queen's.)
        assert_eq!(play(&mut m, &[your_hit(30, QUEEN.0)]), [FightEnd::Wipe, FightEnd::Idle]);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.active, e.target_id, e.total_damage), (true, Some(QUEEN.0), 5000));

        // Its own kind under another ID: the next try's.
        let mut m = meter_on_the_king();
        let again = 50_009;
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert_eq!(play(&mut m, &[(83, hp::OPCODE_MOB_SPAWN, mob_spawn(again, KING.1, MAX_HP))]), [FightEnd::Wipe]);
        assert!(play(&mut m, &[your_hit(84, again)]).is_empty());
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 5000);

        // Its ID given to another mob: it won't be back.
        let mut m = meter_on_the_king();
        m.feed(10 * S, state::OPCODE_NPC_REMOVED, &leaves(KING.0, OUT_OF_VIEW));
        assert_eq!(play(&mut m, &[(40, hp::OPCODE_MOB_SPAWN, mob_spawn(KING.0, TRASH.1, MAX_HP))]), [FightEnd::Wipe]);
    }

    #[test]
    fn a_boss_out_of_view_dies_with_the_other() {
        // Both in the fight, the king out of view, then the queen hit and killed.
        let both = |m: &mut Meter| play(m, &[your_hit(2, QUEEN.0), (10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW))]);
        let mut m = meter_on_the_king();
        assert!(both(&mut m).is_empty());
        let end = play(&mut m, &[your_hit(20, QUEEN.0), (30, OPCODE_DEATH, death(QUEEN.0, 18_010_340, ME))]);
        assert_eq!(end, [FightEnd::Kill]);
        // The queen dead before the king left: the king is still to come.
        let mut m = meter_on_the_king();
        let end = play(
            &mut m,
            &[
                your_hit(2, QUEEN.0),
                (5, OPCODE_DEATH, death(QUEEN.0, 18_010_340, ME)),
                (10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW)),
            ],
        );
        assert!(end.is_empty());
        m.tick(100 * S);
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
        // One with no gauge may be a helper marked as a boss: its death says nothing.
        let mut m = meter_on_the_king();
        let end = play(
            &mut m,
            &[
                your_hit(2, HELPER.0),
                (10, state::OPCODE_NPC_REMOVED, leaves(KING.0, OUT_OF_VIEW)),
                your_hit(20, HELPER.0),
                (30, OPCODE_DEATH, death(HELPER.0, 18_010_340, ME)),
            ],
        );
        assert!(end.is_empty(), "no false kill");
        m.tick(100 * S);
        assert_eq!(ends(&mut m), [FightEnd::Wipe]);
    }

    #[test]
    fn a_bosss_copy_neither_ends_a_fight_nor_holds_one_up() {
        let with_copy = || {
            let mut m = meter_on_the_king();
            assert!(play(&mut m, &[your_hit(2, COPY.0), (2, hp::OPCODE_HP, hp_update(COPY.0, MAX_HP / 2))]).is_empty());
            m
        };
        // Gone alive, or back to full.
        let mut m = with_copy();
        assert!(play(&mut m, &[(5, state::OPCODE_NPC_REMOVED, leaves(COPY.0, state::REMOVED_GONE))]).is_empty());
        let mut m = with_copy();
        assert!(play(&mut m, &[(5, hp::OPCODE_HP, hp_update(COPY.0, MAX_HP))]).is_empty());
        assert_eq!(m.snapshot().encounter.unwrap().total_damage, 10_000, "its damage counts");
        // The boss killed with its copy still up; what lands on the copy then is no fight.
        assert_eq!(play(&mut m, &[(9, OPCODE_DEATH, death(KING.0, 18_010_340, ME))]), [FightEnd::Kill]);
        m.feed(10 * S, OPCODE_DAMAGE, &hit(COPY.0, ME, 18_010_340, 5000));
        assert!(!m.snapshot().encounter.unwrap().active);
        // The boss out of combat with its copy still in it.
        let mut m = with_copy();
        assert_eq!(play(&mut m, &[(9, state::OPCODE_COMBAT_STATE, combat(KING.0, false))]), [FightEnd::Wipe]);
        // Alone it's a boss like any other, and so is one with a gauge of its own.
        let mut m = meter_as_me();
        m.set_boss_types([COPY.1]);
        m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(COPY.0, COPY.1, MAX_HP));
        let end = play(&mut m, &[your_hit(1, COPY.0), (5, state::OPCODE_NPC_REMOVED, leaves(COPY.0, state::REMOVED_GONE))]);
        assert_eq!(end, [FightEnd::Wipe]);
        let mut m = with_copy();
        m.feed(3 * S, state::OPCODE_STAGGER, &gauge_of(COPY.0));
        assert_eq!(play(&mut m, &[(5, state::OPCODE_NPC_REMOVED, leaves(COPY.0, state::REMOVED_GONE))]), [FightEnd::Wipe]);
    }

    #[test]
    fn bosses_are_learnt_from_the_traffic() {
        // A mob the data doesn't say is a boss, hit at 2 s, in combat since 1 s.
        let fight = || {
            let mut m = meter_as_me();
            m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(KING.0, KING.1, MAX_HP));
            m.feed(S, state::OPCODE_COMBAT_STATE, &combat(KING.0, true));
            m.feed(2 * S, OPCODE_DAMAGE, &hit(KING.0, ME, 18_010_340, 5000));
            assert!(!m.snapshot().encounter.unwrap().target_boss && m.take_learnt_bosses().is_empty());
            m
        };
        let mut berserk = encode_varint(KING.0);
        berserk.extend([1, 1]);
        berserk.extend(1_800_000_000_000u64.to_le_bytes());
        for sign in [(state::OPCODE_STAGGER, gauge_of(KING.0)), (state::OPCODE_COMBAT_STATE, berserk)] {
            let mut m = fight();
            m.feed(3 * S, sign.0, &sign.1);
            assert_eq!(m.take_learnt_bosses(), [KING.1]);
            assert!(m.take_learnt_bosses().is_empty(), "told once");
            let s = m.snapshot();
            assert!(s.encounter.unwrap().target_boss && s.target.unwrap().boss);
            // Its pull was its going into combat, and its casts are kept from now on.
            m.feed(4 * S, OPCODE_CAST_START, &cast_start(KING.0, 1_234_567, ME, 2000));
            let e = m.snapshot().encounter.unwrap();
            assert_eq!(e.boss_casts.iter().map(|c| c.at_s).collect::<Vec<_>>(), [3.0]);
            // New data that still doesn't know it drops nothing.
            m.set_boss_types([QUEEN.1]);
            assert_eq!(play(&mut m, &[(9, state::OPCODE_NPC_REMOVED, leaves(KING.0, state::REMOVED_GONE))]), [FightEnd::Wipe]);
        }
        // A middle boss killed, before the fight is checked for its end: in case its own
        // death was missed.
        let mut m = fight();
        assert_eq!(play(&mut m, &[(3, state::OPCODE_MIDBOSS_KILLED, KING.1.to_le_bytes().to_vec())]), [FightEnd::Kill]);
        assert_eq!(m.take_learnt_bosses(), [KING.1]);
        // Learnt in an earlier session: a boss from the start, and not news.
        let mut m = meter_as_me();
        m.set_learnt_bosses([KING.1]);
        m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(KING.0, KING.1, MAX_HP));
        m.feed(S, OPCODE_DAMAGE, &hit(KING.0, ME, 18_010_340, 5000));
        m.feed(S, state::OPCODE_STAGGER, &gauge_of(KING.0));
        assert!(m.snapshot().encounter.unwrap().target_boss && m.take_learnt_bosses().is_empty());
        // A training dummy has a gauge too.
        let mut m = fight();
        m.set_never_bosses([KING.1]);
        m.set_learnt_bosses([KING.1]);
        m.feed(3 * S, state::OPCODE_STAGGER, &gauge_of(KING.0));
        assert!(!m.snapshot().encounter.unwrap().target_boss && m.take_learnt_bosses().is_empty());
    }

    /// A mob's cast of `skill` going off (`0x3802`) with a cast ID and a cooldown.
    fn fires(mob: u64, skill: u32, cast_id: u8, cooldown_ms: u64) -> Vec<u8> {
        let mut p = encode_varint(mob);
        p.push(0);
        p.extend(skill.to_le_bytes());
        p.extend([cast_id, 0]);
        p.extend(encode_varint(ME));
        p.extend([0, 0, 0, 0, 0, 0]);
        p.extend(encode_varint(cooldown_ms));
        p
    }

    /// Its cast stopped before going off (`0x380c`).
    fn stops(mob: u64, skill: u32, result: u16) -> Vec<u8> {
        let mut p = encode_varint(mob);
        p.extend(result.to_le_bytes());
        p.extend(skill.to_le_bytes());
        p.push(0);
        p
    }

    /// Its cast that had gone off is over (`0x3806`).
    fn is_over(mob: u64, skill: u32, cast_id: u8, result: u16) -> Vec<u8> {
        let mut p = encode_varint(mob);
        p.extend(skill.to_le_bytes());
        p.push(cast_id);
        p.extend(result.to_le_bytes());
        p
    }

    /// A stagger gauge broken.
    fn broken(id: u64) -> Vec<u8> {
        let mut p = encode_varint(id);
        p.extend([0, state::STAGGERED, 2]);
        p
    }

    /// You, and the king, the copy and trash in view: nobody hit yet.
    fn meter_by_the_king(hp: u64) -> Meter {
        let mut m = meter_as_me();
        m.set_boss_types([KING.1, COPY.1]);
        for (id, kind) in [KING, COPY, TRASH] {
            m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(id, kind, hp));
        }
        m.feed(0, state::OPCODE_STAGGER, &gauge_of(KING.0));
        m
    }

    fn fight(m: &Meter) -> EncounterView {
        m.snapshot().encounter.unwrap()
    }

    #[test]
    fn a_bosss_cast_keeps_why_and_when_it_ended() {
        const A: u32 = 1_234_560;
        let k = KING.0;
        let mut m = meter_on_the_king();
        let end = play(
            &mut m,
            &[
                // Cut by a stagger before it goes off.
                (2, OPCODE_CAST_START, cast_start(k, A, ME, 3000)),
                (3, OPCODE_CAST_STOP, stops(k, A, 0x1808)),
                // Cut after: another cast's end, and a player's with the same numbers, aren't its.
                (10, OPCODE_CAST_START, cast_start(k, A, ME, 1000)),
                (11, OPCODE_CAST, fires(k, A, 7, 20_000)),
                (12, OPCODE_CAST_END, is_over(k, A, 6, 2)),
                (12, OPCODE_CAST_END, is_over(ME, A, 7, 2)),
                (13, OPCODE_CAST_END, is_over(k, A, 7, 3)),
                // Its target died.
                (20, OPCODE_CAST_START, cast_start(k, A, ME, 3000)),
                (21, OPCODE_CAST_STOP, stops(k, A, 0x1813)),
                // An instant one that ends by itself, and one the boss's death ends.
                (30, OPCODE_CAST, fires(k, A + 1, 8, 9_000)),
                (32, OPCODE_CAST_END, is_over(k, A + 1, 8, 0)),
                (40, OPCODE_CAST, fires(k, A + 1, 9, 9_000)),
                your_hit(42, k),
                (42, OPCODE_CAST_END, is_over(k, A + 1, 9, 2)),
                (42, OPCODE_DEATH, death(k, 18_010_340, ME)),
            ],
        );
        assert_eq!(end, [FightEnd::Kill]);
        // (The clock starts at the first hit, at 1 s.)
        let e = fight(&m);
        let got: Vec<_> = e.boss_casts.iter().map(|c| (c.at_s, c.stopped, c.stop, c.stopped_s, c.cooldown_ms)).collect();
        assert_eq!(
            got,
            [
                (1.0, true, Some(CastStop::Stagger), Some(2.0), 0),
                (9.0, false, Some(CastStop::Stagger), Some(12.0), 20_000),
                (19.0, true, Some(CastStop::Target), Some(20.0), 0),
                (29.0, false, None, None, 9_000),
                (39.0, false, Some(CastStop::Over), Some(41.0), 9_000),
            ]
        );
        // Saved and read back, all of it.
        assert_eq!(serde_json::from_value::<EncounterView>(serde_json::to_value(&e).unwrap()).unwrap(), e);
    }

    #[test]
    fn a_bosss_cast_keeps_its_hp_when_the_max_is_known() {
        // Its HP as the cast begins, not as it goes off.
        let casts = |spawn: &[u8]| {
            let mut m = meter_as_me();
            m.set_boss_types([KING.1]);
            m.feed(0, hp::OPCODE_MOB_SPAWN, spawn);
            m.feed(S, OPCODE_DAMAGE, &hit(KING.0, ME, 18_010_340, 5000));
            let end = play(
                &mut m,
                &[
                    (1, hp::OPCODE_HP, hp_update(KING.0, 79_260)),
                    (2, OPCODE_CAST_START, cast_start(KING.0, 1_234_560, ME, 3000)),
                    (3, hp::OPCODE_HP, hp_update(KING.0, 50_000)),
                    (5, OPCODE_CAST, fires(KING.0, 1_234_560, 7, 0)),
                    (6, OPCODE_CAST, fires(KING.0, 1_234_561, 8, 0)),
                ],
            );
            assert!(end.is_empty());
            let e = fight(&m);
            (e.boss_casts.iter().map(|c| c.hp_pct).collect::<Vec<_>>(), e.boss_start_hp)
        };
        let spawn = mob_spawn(KING.0, KING.1, MAX_HP);
        assert_eq!(casts(&spawn), (vec![Some(79.3), Some(50.0)], Some(100.0)));
        // A spawn that doesn't say its HP: the highest seen isn't its max.
        assert_eq!(casts(&spawn[..12]), (vec![None, None], None));
    }

    #[test]
    fn a_bosss_hp_now_is_told_while_its_fought_and_not_saved() {
        let pull = |spawn: &[u8]| {
            let mut m = meter_as_me();
            m.set_boss_types([KING.1]);
            m.feed(0, hp::OPCODE_MOB_SPAWN, spawn);
            m.feed(S, OPCODE_DAMAGE, &hit(KING.0, ME, 18_010_340, 5000));
            m.feed(2 * S, hp::OPCODE_HP, &hp_update(KING.0, 79_260));
            m
        };
        let spawn = mob_spawn(KING.0, KING.1, MAX_HP);
        let mut m = pull(&spawn);
        let live = fight(&m);
        assert_eq!(live.boss_hp_pct, Some(79.3));
        // (To one decimal as it's written, too.)
        assert!(serde_json::to_string(&live).unwrap().contains("\"boss_hp_pct\":79.3"));
        // With nothing but the highest HP seen to go by, its max isn't known.
        let unseen = fight(&pull(&spawn[..12]));
        assert!(unseen.target_hp.is_some() && unseen.boss_hp_pct.is_none());
        // Over: neither shown nor saved, and nothing of its casts is handed on.
        m.feed(3 * S, OPCODE_CAST, &fires(KING.0, 1_234_560, 7, 9_000));
        assert_eq!(m.glance().boss_moves.len(), 1);
        m.feed(4 * S, OPCODE_DAMAGE, &hit(KING.0, ME, 18_010_340, 5000));
        m.feed(4 * S, OPCODE_DEATH, &death(KING.0, 18_010_340, ME));
        let over = fight(&m);
        assert!(!over.active && over.boss_hp_pct.is_none() && over.boss_casts.len() == 1 && m.glance().boss_moves.is_empty());
        let saved = serde_json::to_value(&m.take_finished().remove(0).view).unwrap();
        assert!(saved.get("boss_hp_pct").is_none());
        // (As every fight saved before this was sent.)
        assert!(serde_json::from_value::<EncounterView>(saved).unwrap().boss_hp_pct.is_none());
    }

    #[test]
    fn the_moves_handed_on_are_the_main_bosss_alone() {
        const A: u32 = 1_234_560;
        let (k, q) = (KING.0, QUEEN.0);
        let mut m = meter_as_me();
        m.set_boss_types([KING.1, QUEEN.1]);
        for (id, kind) in [KING, QUEEN] {
            m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(id, kind, MAX_HP));
        }
        let end = play(
            &mut m,
            &[
                your_hit(1, k),
                your_hit(1, k),
                your_hit(1, q),
                (2, OPCODE_CAST_START, cast_start(k, A, ME, 3000)),
                (3, OPCODE_CAST, fires(q, A + 1, 6, 0)),
                (4, OPCODE_CAST_STOP, stops(k, A, 0x1808)),
                (5, hp::OPCODE_HP, hp_update(k, 50_000)),
                (6, OPCODE_CAST, fires(k, A + 2, 7, 9_000)),
            ],
        );
        assert!(end.is_empty());
        let glance = m.glance();
        let cut = BossMove { at_s: 1.0, skill: A, cast_ms: 3000, cooldown_ms: 0, hp_pct: Some(100.0), stopped: true, stop: Some(CastStop::Stagger), stopped_s: Some(3.0), down: false };
        let whole = BossMove { at_s: 5.0, skill: A + 2, cast_ms: 0, cooldown_ms: 9_000, hp_pct: Some(50.0), stopped: false, stop: None, stopped_s: None, down: false };
        assert_eq!(glance.boss_moves, [cut, whole]);
        // The counts are of both bosses', as they were.
        assert_eq!(glance.boss_casts.times(A + 1), 1);
        assert_eq!(glance.snapshot.encounter.unwrap().boss_hp_pct, Some(50.0));
    }

    #[test]
    fn a_boss_whose_max_rises_after_its_spawn_is_measured_against_that() {
        // Full at its spawn's max, at 115% of it a moment later, and that is its full HP.
        let pull = |first_seen: u64| {
            let mut m = meter_as_me();
            m.set_boss_types([KING.1]);
            m.feed(0, hp::OPCODE_MOB_SPAWN, &mob_spawn(KING.0, KING.1, MAX_HP));
            m.feed(150_000, hp::OPCODE_HP, &hp_update(KING.0, MAX_HP * 115 / 100));
            m.feed(S, hp::OPCODE_HP, &hp_update(KING.0, first_seen));
            let end = play(
                &mut m,
                &[
                    your_hit(2, KING.0),
                    (3, OPCODE_CAST, fires(KING.0, 1_234_561, 7, 0)),
                    (4, hp::OPCODE_HP, hp_update(KING.0, MAX_HP * 575 / 1000)),
                    (5, OPCODE_CAST, fires(KING.0, 1_234_562, 8, 0)),
                ],
            );
            assert!(end.is_empty());
            let e = fight(&m);
            (e.boss_casts.iter().map(|c| c.hp_pct).collect::<Vec<_>>(), e.boss_start_hp)
        };
        assert_eq!(pull(MAX_HP * 115 / 100), (vec![Some(100.0), Some(50.0)], Some(100.0)));
        // Joined late, though with more than its spawn's max would be.
        assert_eq!(pull(MAX_HP * 1035 / 1000), (vec![Some(90.0), Some(50.0)], Some(90.0)));
    }

    #[test]
    fn a_cast_from_inside_a_stagger_is_told_from_the_next_one() {
        let down = |messages: &[(u64, u16, Vec<u8>)]| {
            let mut m = meter_on_the_king();
            for (at_ms, opcode, p) in messages {
                m.feed(at_ms * 1000, *opcode, p);
            }
            fight(&m).boss_casts.iter().map(|c| c.down).collect::<Vec<_>>()
        };
        let cast = |at_ms: u64| (at_ms, OPCODE_CAST_START, cast_start(KING.0, 1_234_560, ME, 2000));
        let (falls, rises) = ((10_000, state::OPCODE_STAGGER, broken(KING.0)), |at_ms: u64| (at_ms, state::OPCODE_STAGGER, gauge_of(KING.0)));
        // At 0.2 and 3.3 s of 5.1 s; the next one just before the gauge's return, at the same time.
        assert_eq!(down(&[cast(9_000), falls.clone(), cast(10_200), cast(13_300), cast(15_100), rises(15_100), cast(16_000)]), [false, true, true, false, false]);
        // Also when the gauge is back sooner than it should be: only its last half second.
        assert_eq!(down(&[falls.clone(), cast(12_400), cast(12_600), rises(13_000)]), [true, false]);
        // A return that never came doesn't hold for the rest of the fight.
        assert_eq!(down(&[falls.clone(), cast(14_500), cast(14_700), cast(30_000)]), [true, false, false]);
        // Another boss's stagger is not this one's.
        assert_eq!(down(&[(10_000, state::OPCODE_STAGGER, broken(QUEEN.0)), cast(11_000)]), [false]);
    }

    #[test]
    fn a_fight_keeps_its_bosses_staggers() {
        let mut m = meter_on_the_king();
        let gauge = |at: u64, p: Vec<u8>| (at, state::OPCODE_STAGGER, p);
        // Two of the king's, the last one still going on at the end; the queen isn't in it.
        let end = play(
            &mut m,
            &[
                gauge(11, broken(KING.0)),
                gauge(12, broken(QUEEN.0)),
                gauge(16, gauge_of(KING.0)),
                gauge(20, gauge_of(QUEEN.0)),
                gauge(31, broken(KING.0)),
                your_hit(33, KING.0),
            ],
        );
        assert!(end.is_empty());
        let of_king = |at_s: f64, end_s: Option<f64>| BossStagger { at_s, end_s, boss_type: Some(KING.1) };
        let staggers = [of_king(10.0, Some(15.0)), of_king(30.0, None)];
        assert_eq!(fight(&m).boss_staggers, staggers);
        // The app goes by them: left in when the casts are taken out.
        assert_eq!(m.glance().snapshot.encounter.unwrap().boss_staggers, staggers);
        m.feed(34 * S, OPCODE_DEATH, &death(KING.0, 18_010_340, ME));
        m.feed(36 * S, state::OPCODE_STAGGER, &gauge_of(KING.0));
        assert_eq!(fight(&m).boss_staggers, staggers, "over before the gauge came back");
    }

    /// The stagger effect (`0x382a`) of `ms` a boss puts on itself as its gauge breaks.
    fn stagger_effect_on(id: u64, effect: u32, ms: u32) -> Vec<u8> {
        let mut p = encode_varint(id);
        p.extend([1, 0x11, 5]);
        p.extend(effect.to_le_bytes());
        p.extend(u64::from(ms).to_le_bytes());
        p.extend([0; 8]);
        p.extend(encode_varint(id));
        p.push(1);
        p
    }

    /// Where a cast of the king's lands, `lands` ms on.
    fn marks(skill: u32, cast_id: u8, lands: u16) -> Vec<u8> {
        let mut p = encode_varint(KING.0);
        p.extend(skill.to_le_bytes());
        p.push(cast_id);
        p.extend([0; 22]);
        p.extend(lands.to_le_bytes());
        p
    }

    const TENTH: u64 = S / 10;
    const SKILL: u32 = 1_234_560;
    /// Made up: a cast that goes on after a cut, one that doesn't with a card, and what the
    /// king casts after his first stagger.
    const CUTS: &str = r#"{"lasting_casts":[1234570],"after_stagger":[{"bosses":[9100001],"casts":[{"skill":1234590,"at_s":20.7},{"skill":1234580,"at_s":10.6}]}],
        "mechanics":[{"id":"card","when":{"kind":"cast","skills":[1234560,1234570]},"what":"x","say":"kill it","max_s":30},
        {"id":"bare","when":{"kind":"cast","skills":[1234565]},"what":"x","say":"hide","max_s":30}]}"#;

    /// The king, hit, with [`CUTS`] and these messages at tenths of a second.
    fn king_plays(messages: &[(u64, u16, Vec<u8>)]) -> Meter {
        let mut m = meter_on_the_king();
        m.set_mechanics(serde_json::from_str(CUTS).unwrap());
        for (at, opcode, p) in messages {
            m.feed(at * TENTH, *opcode, p);
        }
        m
    }

    /// (skill, casting for, landing in) of each cast under way, whether a card is up, and when
    /// one was last cut (tenths).
    fn shows(m: &Meter) -> (Vec<(u32, u32, u32)>, bool, Option<u64>) {
        let e = fight(m);
        let live = e.boss_live.iter().map(|c| (c.skill, c.cast_left_ms, c.lands_left_ms)).collect();
        (live, !m.mechanics(m.latest_us).is_empty(), e.boss_cut_us.map(|at| at / TENTH))
    }

    #[test]
    fn a_cut_cast_goes_at_once() {
        let k = KING.0;
        let begins = |skill: u32| (20, OPCODE_CAST_START, cast_start(k, skill, ME, 3000));
        let breaks = (39, state::OPCODE_STAGGER, broken(k));
        // Before it goes off: the break alone says nothing, its stop does. Of a lasting one too,
        // and of one whose target died; not of one stopped for a reason not known.
        for (skill, why) in [(SKILL, 0x1808), (SKILL + 10, 0x1808), (SKILL, 0x1813)] {
            assert_eq!(shows(&king_plays(&[begins(skill), breaks.clone()])), (vec![(skill, 1100, 0)], true, None));
            assert_eq!(shows(&king_plays(&[begins(skill), breaks.clone(), (40, OPCODE_CAST_STOP, stops(k, skill, why))])), (vec![], false, Some(40)));
        }
        let other = [begins(SKILL), (40, OPCODE_CAST_STOP, stops(k, SKILL, 0x1802))];
        assert_eq!(shows(&king_plays(&other)), (vec![], true, None), "its card as before");

        // After: its marked ground and its card, but not a lasting one's.
        let fired = |skill: u32| [begins(skill), (50, OPCODE_CAST, fires(k, skill, 7, 0)), (50, OPCODE_TELEGRAPH, marks(skill, 7, 4000)), (59, state::OPCODE_STAGGER, broken(k))];
        let cut = |skill: u32, result: u16| (60, OPCODE_CAST_END, is_over(k, skill, 7, result));
        for (skill, goes) in [(SKILL, true), (SKILL + 10, false)] {
            let on = vec![(skill, 0, 3100)];
            assert_eq!(shows(&king_plays(&fired(skill))), (on, true, None));
            let after = shows(&king_plays(&[&fired(skill)[..], &[cut(skill, 3)]].concat()));
            assert_eq!(after, if goes { (vec![], false, Some(60)) } else { (vec![(skill, 0, 3000)], true, None) });
        }
        // Ended by itself: what it left is still to land.
        assert_eq!(shows(&king_plays(&[&fired(SKILL)[..], &[cut(SKILL, 0)]].concat())), (vec![(SKILL, 0, 3000)], true, None));

        // One with nothing to show cuts nothing off the screen; a bare one with a card does.
        for (skill, at) in [(SKILL + 1, None), (SKILL + 5, Some(60))] {
            assert_eq!(shows(&king_plays(&[(50, OPCODE_CAST, fires(k, skill, 7, 0)), cut(skill, 3)])), (vec![], false, at));
        }
        // Another boss's isn't the main one's; over with the fight.
        let queens = [(20, OPCODE_CAST_START, cast_start(QUEEN.0, SKILL, ME, 3000)), (40, OPCODE_CAST_STOP, stops(QUEEN.0, SKILL, 0x1808))];
        assert_eq!(shows(&king_plays(&queens)).2, None);
        let killed = [begins(SKILL), (40, OPCODE_CAST_STOP, stops(k, SKILL, 0x1808)), (50, OPCODE_DEATH, death(k, 18_010_340, ME))];
        assert_eq!(shows(&king_plays(&killed)), (vec![], false, None));
    }

    #[test]
    fn what_it_casts_while_down_is_never_what_it_is_casting() {
        let k = KING.0;
        let begins = |at: u64, skill: u32, ms: u64| (at, OPCODE_CAST_START, cast_start(k, skill, ME, ms));
        let live = |messages: &[(u64, u16, Vec<u8>)]| shows(&king_plays(messages)).0.iter().map(|c| c.0).collect::<Vec<_>>();
        // A lasting one goes on beside it; the next cast shows from its own message on, before
        // the gauge's return at the same time.
        let (fire, mark) = ((90, OPCODE_CAST, fires(k, SKILL + 10, 7, 0)), (90, OPCODE_TELEGRAPH, marks(SKILL + 10, 7, 9500)));
        let down = [fire, mark, (100, state::OPCODE_STAGGER, broken(k)), begins(102, SKILL + 1, 30_000)];
        assert_eq!(live(&down), [SKILL + 10]);
        let next = [&down[..], &[begins(151, SKILL + 2, 3000)]].concat();
        assert_eq!(live(&next), [SKILL + 2, SKILL + 10]);
        assert_eq!(live(&[&next[..], &[(151, state::OPCODE_STAGGER, gauge_of(k))]].concat()), [SKILL + 2, SKILL + 10]);
        // Nor does it end the one before it, whose cut hasn't been told.
        assert_eq!(live(&[begins(95, SKILL, 3000), (100, state::OPCODE_STAGGER, broken(k)), begins(102, SKILL + 1, 2000)]), [SKILL]);
        // In a stagger of 10 s it's made from inside for longer.
        let long = [(99, crate::buffs::OPCODE_BUFF_APPLY, stagger_effect_on(k, 10_000_002, 10_000)), (100, state::OPCODE_STAGGER, broken(k)), begins(180, SKILL, 3000)];
        assert!(live(&long).is_empty());
        assert_eq!(live(&[&long[..], &[begins(201, SKILL + 1, 3000)]].concat()), [SKILL + 1]);
    }

    #[test]
    fn a_stagger_says_how_long_it_lasts() {
        use crate::buffs::OPCODE_BUFF_APPLY;
        let k = KING.0;
        let at = |at: u64, messages: &[(u64, u16, Vec<u8>)]| {
            let mut m = king_plays(messages);
            m.latest_us = m.latest_us.max(at * TENTH);
            let down = fight(&m).boss_down.map(|d| (d.since_us / TENTH, d.total_ms, d.left_ms));
            (down, m.stagger_view(m.latest_us).unwrap().total_us / 1000)
        };
        let breaks = (100, state::OPCODE_STAGGER, broken(k));
        let effect = |at: u64, id: u32, ms: u32| (at, OPCODE_BUFF_APPLY, stagger_effect_on(k, id, ms));
        // No effect yet, or none: as most last.
        assert_eq!(at(100, std::slice::from_ref(&breaks)), (Some((100, 5100, 5100)), 5100));
        // Either of them, just before the break or just after it.
        for (id, when) in [(10_000_002, 98), (10_000_002, 101), (10_000_052, 99), (10_000_052, 101)] {
            let mut messages = [breaks.clone(), effect(when, id, 10_000)];
            messages.sort_by_key(|m| m.0);
            assert_eq!(at(140, &messages), (Some((100, 10_100, 6100)), 10_100), "{id} at {when}");
        }
        assert_eq!(at(140, &[effect(99, 10_000_002, 5000), breaks.clone()]), (Some((100, 5100, 1100)), 5100));
        // Not another effect, one from before, one of no length, nor another boss's.
        let queens = (101, OPCODE_BUFF_APPLY, stagger_effect_on(QUEEN.0, 10_000_002, 10_000));
        for other in [effect(99, 10_000_003, 10_000), effect(96, 10_000_002, 10_000), effect(99, 10_000_002, 0), effect(99, 10_000_002, u32::MAX)] {
            assert_eq!(at(110, &[other, breaks.clone()]).1, 5100);
        }
        assert_eq!(at(110, &[breaks.clone(), queens]).1, 5100);

        // Over with the gauge's return, which can come late; gone 1.5 s after it should be.
        let back = |at: u64| (at, state::OPCODE_STAGGER, gauge_of(k));
        assert_eq!(at(155, std::slice::from_ref(&breaks)).0, Some((100, 5100, 0)));
        assert_eq!(at(152, &[breaks.clone(), back(152)]), (None, 5100));
        assert_eq!(at(165, std::slice::from_ref(&breaks)).0.map(|d| d.2), Some(0));
        assert_eq!(at(166, std::slice::from_ref(&breaks)).0, None);
        // Broken again with the first's return lost: a stagger of its own.
        assert_eq!(at(310, &[breaks.clone(), (300, state::OPCODE_STAGGER, broken(k))]).0, Some((300, 5100, 4100)));
        // Said again while it lasts: the same one.
        assert_eq!(at(130, &[breaks.clone(), (120, state::OPCODE_STAGGER, broken(k))]).0, Some((100, 5100, 2100)));
        // Gone with the boss out of view, or dead; another boss's isn't the main one's.
        assert_eq!(at(120, &[breaks.clone(), (110, state::OPCODE_NPC_REMOVED, leaves(k, OUT_OF_VIEW))]).0, None);
        assert_eq!(king_plays(&[breaks.clone(), (110, OPCODE_DEATH, death(k, 18_010_340, ME))]).snapshot().encounter.unwrap().boss_down, None);
        assert_eq!(at(120, &[(100, state::OPCODE_STAGGER, broken(QUEEN.0))]).0, None);
    }

    #[test]
    fn a_long_stagger_is_kept_whole() {
        // 10.2 s, with its effect just after the break; one whose end is missed is over a second
        // after it should be.
        let long = (101, crate::buffs::OPCODE_BUFF_APPLY, stagger_effect_on(KING.0, 10_000_052, 10_000));
        let breaks = (100, state::OPCODE_STAGGER, broken(KING.0));
        let last = |at: u64| (at, OPCODE_DAMAGE, hit(KING.0, ME, 18_010_340, 100));
        let spans = |messages: &[(u64, u16, Vec<u8>)]| {
            let m = king_plays(messages);
            let a = m.analysis(m.latest_us).unwrap();
            a.hold.unwrap().staggers.iter().map(|s| (s.start, s.end)).collect::<Vec<_>>()
        };
        let back = (202, state::OPCODE_STAGGER, gauge_of(KING.0));
        assert_eq!(spans(&[breaks.clone(), long.clone(), back.clone(), last(250)]), [(9_000, 19_200)]);
        assert_eq!(spans(&[breaks.clone(), long.clone(), last(250)]), [(9_000, 20_100)]);
        assert_eq!(spans(&[breaks.clone(), last(250)]), [(9_000, 15_100)]);
        // Begun before the fight on it did: the same.
        let mut m = meter_by_the_king(MAX_HP);
        for (at, opcode, p) in [breaks, long, last(190), back, last(250)] {
            m.feed(at * TENTH, opcode, &p);
        }
        assert_eq!(m.analysis(m.latest_us).unwrap().hold.unwrap().staggers, [StaggerSpan { target: KING.0, start: 0, end: 1_200 }]);
    }

    #[test]
    fn what_a_boss_casts_after_its_first_stagger() {
        let k = KING.0;
        let (first, second) = (SKILL + 20, SKILL + 30);
        let at = |at: u64, messages: &[(u64, u16, Vec<u8>)]| {
            let mut m = king_plays(messages);
            m.latest_us = m.latest_us.max(at * TENTH);
            fight(&m).boss_follows.iter().map(|f| (f.skill, (f.in_s * 10.0).round() as i64)).collect::<Vec<_>>()
        };
        let (breaks, back) = (|at: u64| (at, state::OPCODE_STAGGER, broken(k)), |at: u64| (at, state::OPCODE_STAGGER, gauge_of(k)));
        assert!(at(100, &[]).is_empty());
        // From the break on, soonest first, and after the gauge is back.
        assert_eq!(at(100, &[breaks(100)]), [(first, 106), (second, 207)]);
        let up = [breaks(100), back(201)];
        assert_eq!(at(203, &up), [(first, 3), (second, 104)]);
        // Each goes once cast, early or not, or a second after it was due.
        let cast = |at: u64, skill: u32| (at, OPCODE_CAST_START, cast_start(k, skill, ME, 2000));
        assert_eq!(at(204, &[&up[..], &[cast(204, first)]].concat()), [(second, 103)]);
        assert_eq!(at(215, &up), [(first, 0), (second, 92)]);
        assert_eq!(at(216, &up), [(second, 91)]);
        assert!(at(317, &up).is_empty());
        // One it made before the break says nothing.
        assert_eq!(at(100, &[cast(90, first), breaks(100)]).len(), 2);
        // Staggered again: nothing more, then or for the rest of the pull.
        assert!(at(250, &[&up[..], &[breaks(250)]].concat()).is_empty());
        assert!(at(500, &[&up[..], &[breaks(450), back(501)]].concat()).is_empty());
        // Another boss's stagger; gone with the boss out of view.
        assert!(at(100, &[(100, state::OPCODE_STAGGER, broken(QUEEN.0))]).is_empty());
        assert!(at(120, &[breaks(100), (110, state::OPCODE_NPC_REMOVED, leaves(k, OUT_OF_VIEW))]).is_empty());
        // The next pull's first stagger has them again; one joined late may not be at its first.
        let pull = |hp: u64| {
            let mut m = meter_by_the_king(hp);
            m.set_mechanics(serde_json::from_str(CUTS).unwrap());
            assert!(play(&mut m, &[your_hit(5, k), (10, state::OPCODE_STAGGER, broken(k))]).is_empty());
            m
        };
        assert!(fight(&pull(MAX_HP * 64 / 100)).boss_follows.is_empty());
        let mut m = pull(MAX_HP);
        assert_eq!(fight(&m).boss_follows.len(), 2);
        m.feed(15 * S, state::OPCODE_STAGGER, &gauge_of(k));
        assert_eq!(play(&mut m, &[(16, state::OPCODE_COMBAT_STATE, combat(k, false))]), [FightEnd::Wipe]);
        assert!(fight(&m).boss_follows.is_empty(), "over");
        assert!(play(&mut m, &[(40, state::OPCODE_COMBAT_STATE, combat(k, true)), your_hit(41, k)]).is_empty());
        assert!(fight(&m).boss_follows.is_empty());
        m.feed(50 * S, state::OPCODE_STAGGER, &broken(k));
        assert_eq!(fight(&m).boss_follows.len(), 2);
    }

    #[test]
    fn a_boss_starts_at_the_higher_of_its_hp_before_and_after() {
        let start = |spawned: u64, before: Option<u64>, after: u64| {
            let mut m = meter_by_the_king(spawned);
            if let Some(hp) = before {
                m.feed(S, hp::OPCODE_HP, &hp_update(KING.0, hp));
            }
            let end = play(&mut m, &[your_hit(5, KING.0), (5, hp::OPCODE_HP, hp_update(KING.0, after)), (9, hp::OPCODE_HP, hp_update(KING.0, 1000))]);
            assert!(end.is_empty());
            fight(&m).boss_start_hp
        };
        // Left at 60% by the try before, its healing never sent: started full.
        assert_eq!(start(MAX_HP, Some(60_000), 99_600), Some(99.6));
        // Full, and a first hit that took a lot.
        assert_eq!(start(MAX_HP, None, 90_000), Some(100.0));
        // First seen at 64%: joined late.
        assert_eq!(start(64_000, None, 63_500), Some(64.0));
    }

    #[test]
    fn the_boss_clock_starts_with_the_boss() {
        let cast = |at: u64| (at, OPCODE_CAST_START, cast_start(KING.0, 1_234_560, ME, 2000));
        let goes = |at: u64, in_combat: bool| (at, state::OPCODE_COMBAT_STATE, combat(KING.0, in_combat));
        let clock = |messages: &[(u64, u16, Vec<u8>)]| {
            let mut m = meter_by_the_king(MAX_HP);
            assert!(play(&mut m, messages).is_empty());
            let e = fight(&m);
            (e.start_us / S, e.boss_zero_us.map(|z| z / S), e.boss_casts.iter().map(|c| c.at_s).collect::<Vec<_>>(), e.boss_now_s)
        };
        // Trash from 10 s before the pull: the first cast is at its own second.
        let pull = [your_hit(10, TRASH.0), goes(20, true), cast(22), your_hit(24, KING.0)];
        assert_eq!(clock(&pull), (10, Some(20), vec![2.0], Some(4.0)));
        // Never said to be in combat: the first hit on it.
        assert_eq!(clock(&[your_hit(10, TRASH.0), your_hit(20, KING.0), cast(22)]), (10, Some(20), vec![2.0], Some(2.0)));
        // Out of combat and in again with the trash still up: the same fight, the same clock.
        let again = [&pull[..], &[goes(30, false), goes(31, true), cast(33), your_hit(34, KING.0)]].concat();
        assert_eq!(clock(&again), (10, Some(20), vec![2.0, 13.0], Some(14.0)));
        // Its pull more than two minutes before anyone hit it says nothing.
        assert_eq!(clock(&[goes(1, true), your_hit(130, KING.0), cast(132)]), (130, Some(130), vec![2.0], Some(2.0)));
        // Its copy hit first doesn't start it.
        assert_eq!(clock(&[your_hit(10, COPY.0), your_hit(20, KING.0), cast(22)]), (10, Some(20), vec![2.0], Some(2.0)));
        // No boss, no clock.
        assert_eq!(clock(&[your_hit(10, TRASH.0)]), (10, None, vec![], None));
    }

    #[test]
    fn a_wiped_bosss_next_pull_has_its_own_clock() {
        // A 10 s try, and the next pull within half a minute of the first.
        let goes = |at: u64, in_combat: bool| (at, state::OPCODE_COMBAT_STATE, combat(KING.0, in_combat));
        let mut m = meter_by_the_king(MAX_HP);
        assert_eq!(play(&mut m, &[goes(10, true), your_hit(12, KING.0), goes(20, false)]), [FightEnd::Wipe]);
        assert!(play(&mut m, &[goes(28, true)]).is_empty());
        // The try that's over, still on show, keeps the clock it had.
        let over = fight(&m);
        assert_eq!((over.active, over.boss_zero_us, over.boss_now_s), (false, Some(10 * S), Some(2.0)));
        assert!(play(&mut m, &[your_hit(30, KING.0)]).is_empty());
        let next = fight(&m);
        assert_eq!((next.active, next.boss_zero_us, next.boss_now_s), (true, Some(28 * S), Some(2.0)));
        // Pulled, let go before anyone hit it, and pulled again: the second one.
        let mut m = meter_by_the_king(MAX_HP);
        assert!(play(&mut m, &[goes(10, true), goes(15, false), goes(20, true), your_hit(22, KING.0)]).is_empty());
        assert_eq!(fight(&m).boss_zero_us, Some(20 * S));
        // The same with your hit before the game says it's in combat: that hit.
        let mut m = meter_by_the_king(MAX_HP);
        assert!(play(&mut m, &[goes(10, true), goes(15, false), your_hit(60, KING.0), goes(60, true)]).is_empty());
        assert_eq!(fight(&m).boss_zero_us, Some(60 * S));
        // Another player's tick on it after a wipe, kept in the fight on trash going on, isn't
        // the next pull's start.
        let mut m = meter_by_the_king(MAX_HP);
        m.feed(0, OPCODE_PLAYER_SPAWN, &spawn(15772, "Testchanter"));
        assert_eq!(play(&mut m, &[goes(10, true), your_hit(12, KING.0), goes(20, false)]), [FightEnd::Wipe]);
        let end = play(&mut m, &[your_hit(21, TRASH.0), (22, OPCODE_DOT, dot_by(KING.0, 15772, 400)), goes(30, true), your_hit(31, KING.0)]);
        assert!(end.is_empty());
        assert_eq!(fight(&m).boss_zero_us, Some(30 * S));
    }

    #[test]
    fn a_fight_carries_the_games_name_for_its_dungeon() {
        let enter = |map: u32| [&map.to_le_bytes()[..], &[0, 1]].concat();
        let join = |name: &str| [&7u32.to_le_bytes()[..], &[name.len() as u8], name.as_bytes(), &[2, 1, 1]].concat();
        let mut m = meter_as_me();
        m.feed(S, OPCODE_MAP_ENTERED, &enter(699_001));
        m.feed(2 * S, OPCODE_DAMAGE, &hit(DUMMY, ME, 18_010_340, 5000));
        assert_eq!(m.snapshot().encounter.unwrap().map_event, None, "not sent yet");
        // It comes after the fight began, and the next part's doesn't take its place.
        m.feed(9 * S, crate::dungeon::OPCODE_MAP_EVENT_JOIN, &join("MadeUpKeep_Hard_MapEvent"));
        m.feed(10 * S, crate::dungeon::OPCODE_MAP_EVENT_JOIN, &join("MadeUpKeep_Hard_BossRoom_MapEvent"));
        m.feed(20 * S, OPCODE_MAP_ENTERED, &enter(699_002));
        let fight = m.take_finished().remove(0);
        assert_eq!(fight.view.map_event.as_deref(), Some("MadeUpKeep_Hard_MapEvent"));
        // Still its own once you're somewhere else with a name of its own.
        m.feed(21 * S, crate::dungeon::OPCODE_MAP_EVENT_JOIN, &join("OtherKeep_Normal_MapEvent"));
        assert_eq!(m.snapshot().encounter.unwrap().map_event.as_deref(), Some("MadeUpKeep_Hard_MapEvent"));
        // A fight saved before this was read loads, and is saved without any of the new keys.
        let new = ["map_event", "boss_staggers", "boss_start_hp", "boss_zero_us", "boss_down", "boss_cut_us", "boss_follows"];
        let mut old = serde_json::to_value(&fight.view).unwrap();
        for key in new {
            old.as_object_mut().unwrap().remove(key);
        }
        old["boss_casts"] = serde_json::json!([{
            "at_s": 1.5, "boss": "Madeup", "boss_type": 9_100_001, "skill": 1_234_567, "skill_name": null, "cast_ms": 2000, "stopped": false, "lands_ms": 0, "areas": 0
        }]);
        let back: EncounterView = serde_json::from_value(old.clone()).unwrap();
        assert!(back.map_event.is_none() && back.boss_staggers.is_empty() && back.boss_casts[0].stop.is_none());
        assert_eq!(serde_json::to_value(&back).unwrap(), old);
    }
}
