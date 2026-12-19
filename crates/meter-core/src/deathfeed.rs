//! The death popup's feed: each death of you or your party as it happens, numbered, with
//! the effects that were on them as they died.
//!
//! The game tells a player's death (`0x8d04`) in the same bundle as, and after, the
//! killing hit and their HP going to 0; the effects still on them are taken off right
//! after it (one `0x382c` with them all). So what was on them is read as the death comes:
//! a moment later it's gone. So is the rest of its recap (the hits, the HP before), from
//! the fight on then: by the time the popup asks
//! ([`crate::meter::Meter::deaths_after`]), that fight may be over and another on.
//!
//! A death is kept whether or not a fight is on: a mob that kills you while you never hit
//! back starts no fight, nor does a scripted kill, and the popup should still say so.

use std::collections::{HashMap, VecDeque};

use serde::{Deserialize, Serialize};

use crate::buffs::{EffectSpan, NO_END_MS};
use crate::entities::Death;
use crate::meter::DeathView;

/// At most this many effects are kept of a death: the ones from mobs first.
pub const MOST_EFFECTS: usize = 12;
/// An effect with a set length counts as on them until this long after its end, should
/// its removal come a moment late.
pub const END_SLACK_US: u64 = 500_000;
/// An effect with no set end counts only if it came on them this recently: the endless
/// ones that have been on for long (a zone's, a stance) say nothing of the death, and one
/// whose removal was missed would stay on for good.
pub const ENDLESS_FRESH_US: u64 = 15_000_000;
/// Deaths kept for the popup: this many, for this long. Well over a Force's 20, all of
/// whom may die between two of the popup's asks (four a second).
pub const KEPT: usize = 64;
pub const KEPT_US: u64 = 60_000_000;

/// An effect that was on a player as they died. Several of the same effect are one, with
/// their count.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DeathEffect {
    pub effect: u32,
    /// The skill behind it, when the game said.
    #[serde(default)]
    pub skill: Option<u32>,
    /// How many of it were on them.
    pub stacks: u8,
    /// Put on them by something that isn't a player (a mob's debuff, most of the time: a
    /// debuff can come from the player themselves too, so not every debuff is marked).
    pub from_mob: bool,
    /// What it still had to run (None: no set end).
    #[serde(default)]
    pub left_ms: Option<u32>,
    /// How long it had been on them (the newest one of it).
    pub age_ms: u32,
    /// Filled in by the app.
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub icon_key: Option<u32>,
}

/// A duration that is a length of time (not none, and not "no end").
fn timed(duration_ms: u32) -> bool {
    duration_ms != 0 && duration_ms != NO_END_MS
}

/// The effects on a player as they died at `at_us`, from those still open on them: one
/// with a set length unless its end has passed (by its start and length, as the tracker
/// keeps them: a top-up moves its length), one with none only if it came on lately (see
/// [`ENDLESS_FRESH_US`]). Those from mobs first, then the newest; at most
/// [`MOST_EFFECTS`]. `is_player` says whether an effect's source is a player.
pub fn effects_at_death<'a>(spans: impl Iterator<Item = &'a EffectSpan>, at_us: u64, is_player: impl Fn(u64) -> bool) -> Vec<DeathEffect> {
    let mut by_effect: HashMap<u32, DeathEffect> = HashMap::new();
    for s in spans {
        let left_us = if timed(s.duration_ms) {
            let end = s.start_us.saturating_add(u64::from(s.duration_ms) * 1000);
            if end.saturating_add(END_SLACK_US) < at_us {
                continue;
            }
            Some(end.saturating_sub(at_us))
        } else {
            if s.start_us.saturating_add(ENDLESS_FRESH_US) < at_us {
                continue;
            }
            None
        };
        let left_ms = left_us.map(|us| u32::try_from(us / 1000).unwrap_or(u32::MAX));
        let age_ms = u32::try_from(at_us.saturating_sub(s.start_us) / 1000).unwrap_or(u32::MAX);
        // (An unknown source, 0, is nobody's.)
        let from_mob = s.source != 0 && !is_player(s.source);
        let e = by_effect.entry(s.effect).or_insert(DeathEffect {
            effect: s.effect,
            skill: s.skill,
            stacks: 0,
            from_mob,
            left_ms,
            age_ms,
            name: None,
            icon_key: None,
        });
        e.stacks = e.stacks.saturating_add(1);
        e.from_mob |= from_mob;
        e.skill = e.skill.or(s.skill);
        // The one with the most to run, and the newest.
        e.left_ms = match (e.left_ms, left_ms) {
            (Some(a), Some(b)) => Some(a.max(b)),
            _ => None,
        };
        e.age_ms = e.age_ms.min(age_ms);
    }
    let mut out: Vec<DeathEffect> = by_effect.into_values().collect();
    out.sort_by_key(|e| (!e.from_mob, e.age_ms, e.effect));
    out.truncate(MOST_EFFECTS);
    out
}

/// A death in the feed.
#[derive(Debug, Clone)]
pub struct LiveDeath {
    /// Its number (given by [`Feed::push`]).
    pub seq: u64,
    pub at_us: u64,
    pub death: Death,
    pub effects: Vec<DeathEffect>,
    /// Its recap from the fight on as they died (None: no fight was on, nothing kept).
    pub view: Option<DeathView>,
    /// Their last HP above 0 as they died, when known.
    pub hp_last: Option<u64>,
}

/// The latest deaths of you and your party, numbered from 1 as they come.
#[derive(Debug, Default, Clone)]
pub struct Feed {
    deaths: VecDeque<LiveDeath>,
    seq: u64,
}

impl Feed {
    /// Adds a death, numbering it; its number.
    pub fn push(&mut self, mut d: LiveDeath) -> u64 {
        self.seq += 1;
        d.seq = self.seq;
        let at_us = d.at_us;
        self.deaths.push_back(d);
        while self.deaths.len() > KEPT || self.deaths.front().is_some_and(|d| at_us.saturating_sub(d.at_us) > KEPT_US) {
            self.deaths.pop_front();
        }
        self.seq
    }

    /// The last number given (0: none yet).
    pub fn seq(&self) -> u64 {
        self.seq
    }

    /// The deaths kept after the one numbered `seq`, oldest first.
    pub fn after(&self, seq: u64) -> impl Iterator<Item = &LiveDeath> {
        self.deaths.iter().filter(move |d| d.seq > seq)
    }
}

/// A death as the popup is given it: its number, when (capture time, µs), whether it was
/// in a fight (else nothing was kept of the hits before it), and its recap.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FeedDeath {
    pub seq: u64,
    pub at_us: u64,
    pub in_fight: bool,
    /// Their last HP above 0 as they died, when known: what a death with no killing blow
    /// (a scripted kill, most likely) took.
    pub hp_last: Option<u64>,
    pub death: DeathView,
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: u64 = 1_000_000;
    const MOB: u64 = 40_001;
    const ALLY: u64 = 3_001;
    const VICTIM: u64 = 3_002;

    fn span(instance: u64, effect: u32, source: u64, duration_ms: u32, start_us: u64) -> EffectSpan {
        EffectSpan { target: VICTIM, instance, effect, skill: None, source, duration_ms, start_us, end_us: None, renewed_us: start_us }
    }

    #[test]
    fn the_effects_on_them_as_they_died_mob_debuffs_first() {
        let at = 1000 * S;
        let spans = [
            // A mob's 5 s slow, 0.1 s old.
            span(1, 12_000_175, MOB, 5_000, at - S / 10),
            // An ally's 20 s buff, 3 s old, and two of a stacking buff of theirs.
            span(2, 140_900_071, ALLY, 20_000, at - 3 * S),
            span(3, 181_200_101, ALLY, 8_000, at - 2 * S),
            span(4, 181_200_101, ALLY, 8_000, at - S),
            // A mob's endless hold, 2.5 s old: it counts.
            span(5, 16_043_701, MOB, NO_END_MS, at - 5 * S / 2),
            // An endless zone effect on for minutes: not.
            span(6, 19_000_001, VICTIM, 0, at - 300 * S),
            // A timed one whose end passed 2 s ago (its removal missed): not.
            span(7, 12_000_161, MOB, 1_000, at - 3 * S),
            // One that ended 0.3 s ago, its removal not here yet: it counts.
            span(8, 12_000_200, MOB, 1_000, at - 1_300_000),
        ];
        let got = effects_at_death(spans.iter(), at, |id| id == ALLY || id == VICTIM);
        let ids: Vec<(u32, bool, u8)> = got.iter().map(|e| (e.effect, e.from_mob, e.stacks)).collect();
        assert_eq!(
            ids,
            [(12_000_175, true, 1), (12_000_200, true, 1), (16_043_701, true, 1), (181_200_101, false, 2), (140_900_071, false, 1)]
        );
        let slow = &got[0];
        assert_eq!((slow.left_ms, slow.age_ms), (Some(4_900), 100));
        assert_eq!((got[1].left_ms, got[1].age_ms), (Some(0), 1_300));
        assert_eq!((got[2].left_ms, got[2].age_ms), (None, 2_500));
        // Two of one: the newest's age, the longest's time left.
        assert_eq!((got[3].left_ms, got[3].age_ms), (Some(7_000), 1_000));
    }

    #[test]
    fn at_most_twelve_effects_and_an_unknown_source_is_no_mob() {
        let at = 50 * S;
        let spans: Vec<EffectSpan> = (0..20).map(|i| span(i, 100_000_000 + i as u32, if i == 0 { 0 } else { ALLY }, 10_000, at - S)).collect();
        let got = effects_at_death(spans.iter(), at, |id| id == ALLY);
        assert_eq!(got.len(), MOST_EFFECTS);
        assert!(got.iter().all(|e| !e.from_mob));
    }

    fn death(at_us: u64, entity: u64) -> LiveDeath {
        let death = Death { entity, skill: 0, killer: None, killer_name: None, killer_type: None };
        LiveDeath { seq: 0, at_us, death, effects: Vec::new(), view: None, hp_last: None }
    }

    #[test]
    fn the_feed_numbers_deaths_and_keeps_the_latest() {
        let mut f = Feed::default();
        assert_eq!((f.seq(), f.after(0).count()), (0, 0));
        assert_eq!(f.push(death(S, VICTIM)), 1);
        assert_eq!(f.push(death(2 * S, ALLY)), 2);
        assert_eq!(f.after(1).map(|d| d.death.entity).collect::<Vec<_>>(), [ALLY]);
        // A minute on, the first two go as a third comes; so do the oldest past KEPT.
        f.push(death(63 * S, VICTIM));
        assert_eq!(f.after(0).map(|d| d.seq).collect::<Vec<_>>(), [3]);
        for i in 0..KEPT as u64 + 4 {
            f.push(death(64 * S + i, ALLY));
        }
        assert_eq!(f.after(0).count(), KEPT);
        assert_eq!(f.seq(), KEPT as u64 + 7);
        assert_eq!(f.after(0).next().map(|d| d.seq), Some(8));
    }

    #[test]
    fn a_whole_force_dying_at_once_is_all_kept() {
        // A Force of 20 (and one more) dying in one moment, all before the popup's next ask.
        let mut f = Feed::default();
        f.push(death(S, VICTIM));
        for i in 0..21 {
            f.push(death(10 * S, ALLY + i));
        }
        let told: Vec<u64> = f.after(1).map(|d| d.death.entity).collect();
        assert_eq!(told, (0..21).map(|i| ALLY + i).collect::<Vec<_>>());
    }
}
