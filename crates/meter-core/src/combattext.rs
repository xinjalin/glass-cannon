//! What you do and what's done to you, one event at a time, for the scrolling combat text:
//! the damage you deal (your summons' too), the damage you take, the healing you get and
//! the healing you give. Not a fight's totals: each hit as it lands, whether or not a fight
//! is being counted.
//!
//! The meter writes them as it reads the game's messages ([`crate::meter::Meter`]); a
//! widget asks for what has come since the last one it saw ([`Feed::since`]). Only the
//! last [`KEPT`] are kept: a widget that asks ten times a second never falls that far
//! behind, and one that's hidden has nothing to catch up on.

use std::collections::VecDeque;

use serde::Serialize;

/// How many events are kept.
pub const KEPT: usize = 256;

/// What an event is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Damage you (or a summon of yours) did.
    Dealt,
    /// Damage done to you.
    Taken,
    /// Healing you got, from anyone.
    Healed,
    /// Healing you gave someone else.
    Heal,
}

/// A hit that did nothing, as the game says why.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Miss {
    Evaded,
    Resisted,
    Immune,
}

impl Miss {
    /// From a hit's result (see [`crate::damage::DamageEvent::result`]): 1 evaded,
    /// 6 resisted, 4, 5, 7 and 8 immune.
    pub fn of(result: u8) -> Option<Self> {
        match result {
            1 => Some(Miss::Evaded),
            6 => Some(Miss::Resisted),
            4 | 5 | 7 | 8 => Some(Miss::Immune),
            _ => None,
        }
    }
}

/// One event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TextEvent {
    /// Its number: one more than the event before it.
    pub seq: u64,
    pub ts_us: u64,
    pub kind: Kind,
    /// The damage or healing; 0 for a miss.
    pub amount: u64,
    pub skill: u32,
    pub crit: bool,
    /// From behind, and from the front, as the game said of the hit (a summon's: where the
    /// summon stood). Neither: from the side, or the game didn't say.
    pub back: bool,
    pub front: bool,
    pub perfect: bool,
    pub double: bool,
    /// A tick of an effect, not a hit.
    pub tick: bool,
    /// How many hits it stands for (a multi-hit's parts), 1 otherwise.
    pub hits: u32,
    pub miss: Option<Miss>,
    /// Damage from a fall (no skill, nobody else).
    pub fall: bool,
    /// Who else: the one hit or healed for [`Kind::Dealt`] and [`Kind::Heal`], the one who
    /// hit or healed you for the others.
    pub other: u64,
    /// Damage reflected back on whoever landed the hit: yours on you ([`Kind::Taken`]), or
    /// another's reflected by you ([`Kind::Dealt`]). `skill` is what reflected it.
    pub reflected: bool,
    /// Life steal: HP a hit of yours gave back to you ([`Kind::Healed`]), not a heal.
    /// `skill` is the hit's.
    pub drain: bool,
}

/// An event before it has its number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Event {
    pub kind: Kind,
    pub amount: u64,
    pub skill: u32,
    pub crit: bool,
    pub back: bool,
    pub front: bool,
    pub perfect: bool,
    pub double: bool,
    pub tick: bool,
    pub hits: u32,
    pub miss: Option<Miss>,
    pub fall: bool,
    pub other: u64,
    pub reflected: bool,
    pub drain: bool,
}

impl Event {
    /// A plain one: an amount from a skill, nothing else said of it.
    pub fn plain(kind: Kind, amount: u64, skill: u32, other: u64) -> Self {
        Event { kind, amount, skill, crit: false, back: false, front: false, perfect: false, double: false, tick: false, hits: 1, miss: None, fall: false, other, reflected: false, drain: false }
    }
}

/// The last events, numbered from 1.
#[derive(Debug, Default)]
pub struct Feed {
    last: u64,
    events: VecDeque<TextEvent>,
}

impl Feed {
    pub fn push(&mut self, ts_us: u64, e: Event) {
        self.last += 1;
        self.events.push_back(TextEvent {
            seq: self.last,
            ts_us,
            kind: e.kind,
            amount: e.amount,
            skill: e.skill,
            crit: e.crit,
            back: e.back,
            front: e.front,
            perfect: e.perfect,
            double: e.double,
            tick: e.tick,
            hits: e.hits.max(1),
            miss: e.miss,
            fall: e.fall,
            other: e.other,
            reflected: e.reflected,
            drain: e.drain,
        });
        while self.events.len() > KEPT {
            self.events.pop_front();
        }
    }

    /// The number of the last event (0 before the first).
    pub fn last(&self) -> u64 {
        self.last
    }

    /// The events after number `seq`, oldest first, at most `most` of them (the newest,
    /// when there are more: someone who fell behind sees what's happening now).
    pub fn since(&self, seq: u64, most: usize) -> Vec<TextEvent> {
        let new: Vec<&TextEvent> = self.events.iter().filter(|e| e.seq > seq).collect();
        new[new.len().saturating_sub(most)..].iter().map(|e| (*e).clone()).collect()
    }

    /// Forgets the events, not the numbering: a widget's "since" stays good.
    pub fn clear(&mut self) {
        self.events.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_are_numbered_and_read_from_where_you_were() {
        let mut f = Feed::default();
        assert_eq!((f.last(), f.since(0, 10).len()), (0, 0));
        for n in 1..=5 {
            f.push(n * 1000, Event::plain(Kind::Dealt, n * 10, 18_010_340, 7));
        }
        assert_eq!(f.last(), 5);
        assert_eq!(f.since(3, 10).iter().map(|e| (e.seq, e.amount)).collect::<Vec<_>>(), [(4, 40), (5, 50)]);
        assert!(f.since(5, 10).is_empty());
        // Fallen behind: the newest.
        assert_eq!(f.since(0, 2).iter().map(|e| e.seq).collect::<Vec<_>>(), [4, 5]);
        // Only so many are kept.
        for n in 0..(KEPT as u64 + 20) {
            f.push(n, Event::plain(Kind::Taken, 1, 0, 9));
        }
        assert_eq!(f.since(0, usize::MAX).len(), KEPT);
        assert_eq!(f.since(0, usize::MAX)[0].seq, f.last() - KEPT as u64 + 1);
        // Cleared, the numbering goes on.
        let last = f.last();
        f.clear();
        f.push(1, Event::plain(Kind::Healed, 5, 0, 1));
        assert_eq!(f.since(last, 10).iter().map(|e| e.seq).collect::<Vec<_>>(), [last + 1]);
    }

    #[test]
    fn an_event_is_kept_with_all_its_marks() {
        let mut f = Feed::default();
        f.push(1, Event { front: true, perfect: true, ..Event::plain(Kind::Dealt, 900, 18_010_340, 7) });
        f.push(2, Event { back: true, double: true, crit: true, ..Event::plain(Kind::Dealt, 1800, 18_010_340, 7) });
        f.push(3, Event { drain: true, ..Event::plain(Kind::Healed, 50, 18_010_340, 1) });
        f.push(4, Event::plain(Kind::Healed, 60, 0, 1));
        let e = f.since(0, 10);
        assert_eq!(e.iter().map(|e| [e.crit, e.back, e.front, e.perfect, e.double, e.drain]).collect::<Vec<_>>(), [
            [false, false, true, true, false, false],
            [true, true, false, false, true, false],
            [false, false, false, false, false, true],
            [false; 6],
        ]);
        // As the widgets are given them.
        let json = serde_json::to_value(&e[0]).unwrap();
        assert_eq!((json["front"].as_bool(), json["back"].as_bool(), json["drain"].as_bool()), (Some(true), Some(false), Some(false)));
    }

    #[test]
    fn a_miss_by_the_hits_result() {
        assert_eq!([1, 6, 4, 5, 7, 8].map(Miss::of), [Some(Miss::Evaded), Some(Miss::Resisted), Some(Miss::Immune), Some(Miss::Immune), Some(Miss::Immune), Some(Miss::Immune)]);
        assert_eq!([0, 2, 3, 9].map(Miss::of), [None; 4]);
    }
}
