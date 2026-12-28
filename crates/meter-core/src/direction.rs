//! Where your last hit landed from: the side, the back or the front of your target, for
//! the overlay's attack direction widget.
//!
//! Only hits that really say so are written here ([`crate::meter::Meter`] picks them): the
//! game leaves the position out when it's the side, so a tick, a hit of 0 or 1 damage or a
//! ground object's hit, which have none, would read as the side whatever was true. The
//! newest hit is the answer as it is: of your own hits less than 0.1 s apart 98.8% agree, so
//! there's nothing to smooth.

use serde::Serialize;

use crate::damage::Position;

/// Where a hit landed from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LandedFrom {
    Side,
    Back,
    Front,
}

impl LandedFrom {
    /// From a hit's position; none for a value that isn't known.
    pub fn of(position: Position) -> Option<Self> {
        match position {
            Position::Side => Some(LandedFrom::Side),
            Position::Back => Some(LandedFrom::Back),
            Position::Front => Some(LandedFrom::Front),
            Position::Other(_) => None,
        }
    }
}

/// A hit of yours that said where it landed from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Landed {
    /// When, by the capture's clock.
    pub ts_us: u64,
    pub from: LandedFrom,
    pub target: u64,
    /// The target is a boss.
    pub boss: bool,
}

/// Your last such hit, and the last one on a boss: whoever only wants bosses isn't left
/// with nothing when a hit on an add comes between two on the boss.
#[derive(Debug, Default)]
pub struct Directions {
    seq: u64,
    last: Option<Landed>,
    last_on_boss: Option<Landed>,
}

impl Directions {
    pub fn landed(&mut self, hit: Landed) {
        self.seq += 1;
        self.last = Some(hit);
        if hit.boss {
            self.last_on_boss = Some(hit);
        }
    }

    /// Forgets the hits whose target `gone` says is over.
    pub fn forget(&mut self, gone: impl Fn(u64) -> bool) {
        let mut changed = false;
        for hit in [&mut self.last, &mut self.last_on_boss] {
            if hit.is_some_and(|h| gone(h.target)) {
                *hit = None;
                changed = true;
            }
        }
        if changed {
            self.seq += 1;
        }
    }

    /// One more with every hit written and every one forgotten: changed, there's something
    /// new to show (or nothing any more). It only ever goes up.
    pub fn seq(&self) -> u64 {
        self.seq
    }

    /// Your last hit that said where it landed from, on anything or only on a boss.
    pub fn last(&self, only_bosses: bool) -> Option<Landed> {
        if only_bosses {
            self.last_on_boss
        } else {
            self.last
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_hit_and_the_last_on_a_boss() {
        let hit = |ts_us, from, target, boss| Landed { ts_us, from, target, boss };
        let mut d = Directions::default();
        assert_eq!((d.seq(), d.last(false), d.last(true)), (0, None, None));
        d.landed(hit(1, LandedFrom::Back, 7, true));
        d.landed(hit(2, LandedFrom::Front, 8, false));
        assert_eq!((d.seq(), d.last(false).map(|h| h.target), d.last(true).map(|h| h.target)), (2, Some(8), Some(7)));
        // Something else gone: nothing changes. The add gone: the boss's hit stays.
        d.forget(|t| t == 9);
        assert_eq!(d.seq(), 2);
        d.forget(|t| t == 8);
        assert_eq!((d.seq(), d.last(false), d.last(true).map(|h| h.target)), (3, None, Some(7)));
        // All of it: the numbering goes on.
        d.forget(|_| true);
        d.forget(|_| true);
        assert_eq!((d.seq(), d.last(true)), (4, None));
    }

    #[test]
    fn a_position_we_dont_know_is_none() {
        assert_eq!([0, 1, 2].map(|b| LandedFrom::of([Position::Side, Position::Back, Position::Front][b])), [Some(LandedFrom::Side), Some(LandedFrom::Back), Some(LandedFrom::Front)]);
        assert_eq!(LandedFrom::of(Position::Other(3)), None);
    }
}
