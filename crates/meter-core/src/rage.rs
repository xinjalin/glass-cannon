//! A Brawler's Rage (Season 2): the resource Rampage runs on, for the vitals arcs' Rage arc
//! and its alert when Rage is full.
//!
//! Rage is your u32 stat 2 in `0x8d00` (see [`hp::STAT_RAGE`]), sent only for you and only
//! as it changes. Its max should be stat 9 (the stat-plus-7 rule), but no recording has
//! one: the game sends the maxes as you enter a zone, and none of our Brawlers' recordings
//! has that. So the max is estimated: the highest Rage seen, and never less than
//! [`RAGE_FLOOR`], the cap both Brawlers' Rage stopped at but one (1,275 there, likely
//! with a passive that adds 25). Too high an estimate only makes the alert late, never
//! early, apart from the last 25 of a 1,275 cap before it has been reached once. A stat 9
//! is taken as the max only when it could be one (see [`MAX_PLAUSIBLE`]), and as it has
//! never been seen, the max is never shown as a number, the game's or the estimate.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::ops::RangeInclusive;

use serde::Serialize;

use crate::buffs::EffectSpan;
use crate::hp;

/// The class code of a Brawler (see [`crate::classes::class_name`]).
pub const BRAWLER: u32 = 19;

/// The least the max can be: the cap Rage regenerated to on one Brawler's recording
/// (2026-12-18). The other's stopped at 1,275.
pub const RAGE_FLOOR: u32 = 1250;

/// What a stat 9 can be and still be taken for the max: around the caps seen (1,250 and
/// 1,275, a passive adding 25), with room for a lower level's or more passives'. Stat 9
/// as the max is inferred, never seen: a value far from them (stat 4's max is 150,000,
/// stat 5's 100,000) would be something else, and read as the max it would have the arc
/// always full, or never.
pub const MAX_PLAUSIBLE: RangeInclusive<u32> = 1000..=2000;

/// Rampage's skill family (a skill ID's first four digits, an effect's too): its effects
/// on you (191301301, 191301501, 191300003 on our recordings) last until Rage runs out.
const RAMPAGE_FAMILY: u32 = 1913;

/// Whether an effect is Rampage's: its ID's first four digits are Rampage's family.
pub fn is_rampage(effect: u32) -> bool {
    effect / 100_000 == RAMPAGE_FAMILY
}

/// Who a character is, to tell a new login of the same one from another's: its name,
/// hashed (keeps [`Rage`] a plain copy); never 0, which is "not known".
fn character(name: &str) -> u64 {
    let mut h = DefaultHasher::new();
    name.hash(&mut h);
    h.finish().max(1)
}

/// Your Rage as the game has sent it.
#[derive(Debug, Default, Clone, Copy)]
pub struct Rage {
    value: Option<u32>,
    max: Option<u32>,
    seen: u32,
    /// When Rage was last 0 (capture time, µs): a Rampage on you from before then is over,
    /// should its removal have been missed (Rage reaches 0 as it ends).
    empty_us: u64,
    /// Whose Rage this is ([`character`]), once your name was known as it came; 0 if not.
    who: u64,
    /// The cap and max of the login before, used once this one is known to be the same
    /// character: an alt's cap may be lower, and with another's its Rage would never read
    /// full.
    before: Option<Kept>,
}

/// A login's character, the highest Rage seen and the max the game sent.
#[derive(Debug, Clone, Copy)]
struct Kept {
    who: u64,
    seen: u32,
    max: Option<u32>,
}

impl Rage {
    /// Takes one of your u32 stats (Rage or its max; anything else is left alone), with your
    /// name if it's known yet.
    pub fn stat(&mut self, ts_us: u64, stat: u8, value: u32, you: Option<&str>) {
        if self.who == 0 {
            self.who = you.map_or(0, character);
        }
        match stat {
            hp::STAT_RAGE => {
                self.value = Some(value);
                self.seen = self.seen.max(value);
                if value == 0 {
                    self.empty_us = ts_us;
                }
            }
            hp::STAT_RAGE_MAX => self.max = Some(value),
            _ => {}
        }
    }

    /// The highest Rage seen and the max sent, the login before's too when it was the same
    /// character's.
    fn cap(&self, who: u64) -> (u32, Option<u32>) {
        match self.before.filter(|b| who != 0 && b.who == who) {
            Some(b) => (self.seen.max(b.seen), self.max.or(b.max)),
            None => (self.seen, self.max),
        }
    }

    /// What's kept over a new login (entity IDs change, as on a character switch): this
    /// character's cap and max, to be used if the next login is the same character's.
    /// Nothing if whose it was isn't known. Rage itself goes back to unknown until the game
    /// sends it again.
    pub fn carried_over(self) -> Rage {
        let before = (self.who != 0).then(|| {
            let (seen, max) = self.cap(self.who);
            Kept { who: self.who, seen, max }
        });
        Rage { before, ..Rage::default() }
    }

    /// Your Rage for the vitals arcs, with Rampage on or not from the effects on you now;
    /// None until the game has sent it. `you` is your name if it's known.
    pub fn view(&self, effects: &[EffectSpan], in_combat: bool, you: Option<&str>) -> Option<RageView> {
        let value = self.value?;
        let who = you.map_or(self.who, character);
        let (seen, max) = self.cap(who);
        // The game's max when it could be one (Rage is never over its max), else the
        // estimate.
        let sent = max.filter(|m| MAX_PLAUSIBLE.contains(m) && *m >= seen.max(value));
        let (max, max_sent) = match sent {
            Some(m) => (m, true),
            None => (seen.max(value).max(RAGE_FLOOR), false),
        };
        let rampage = effects.iter().any(|e| is_rampage(e.effect) && e.start_us > self.empty_us);
        Some(RageView { value, max, max_sent, full: value >= max, rampage, in_combat })
    }
}

/// A Brawler's Rage, for the vitals arcs.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct RageView {
    pub value: u32,
    /// What fills the arc and makes Rage full; not shown as a number. The game's stat 9
    /// when `max_sent`, else an estimate (the highest seen, at least [`RAGE_FLOOR`]).
    pub max: u32,
    /// The max is the game's stat 9 (inferred to be the max: never seen yet).
    pub max_sent: bool,
    /// At the max (the alert's moment, unless in Rampage).
    pub full: bool,
    /// Rampage is on you: Rage is draining, and full means nothing.
    pub rampage: bool,
    /// You're in a fight (the alert can be kept to fights: Rage fills up out of them too).
    pub in_combat: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    const ME: Option<&str> = Some("Testbrawler");

    fn rampage_on(start_us: u64) -> EffectSpan {
        EffectSpan { target: 1, instance: 1, effect: 191_300_003, skill: Some(19_130_130), source: 1, duration_ms: 0, start_us, end_us: None, renewed_us: start_us }
    }

    #[test]
    fn the_max_is_the_floor_until_more_is_seen_and_the_games_once_sent() {
        let mut r = Rage::default();
        assert_eq!(r.view(&[], false, ME), None, "unknown Rage doesn't read as full");
        r.stat(1, hp::STAT_RAGE, 600, ME);
        let v = r.view(&[], true, ME).unwrap();
        assert_eq!((v.value, v.max, v.max_sent, v.full, v.in_combat), (600, 1250, false, false, true));
        r.stat(2, hp::STAT_RAGE, 1249, ME);
        assert!(!r.view(&[], false, ME).unwrap().full);
        r.stat(3, hp::STAT_RAGE, 1250, ME);
        assert!(r.view(&[], false, ME).unwrap().full);
        // A higher cap seen: the estimate follows it, and 1,250 is no longer full.
        r.stat(4, hp::STAT_RAGE, 1275, ME);
        r.stat(5, hp::STAT_RAGE, 1250, ME);
        let v = r.view(&[], false, ME).unwrap();
        assert_eq!((v.max, v.full), (1275, false));
        // The game's own max overrides the estimate.
        r.stat(6, hp::STAT_RAGE_MAX, 1300, ME);
        let v = r.view(&[], false, ME).unwrap();
        assert_eq!((v.max, v.max_sent, v.full), (1300, true, false));
        r.stat(7, hp::STAT_RAGE, 1300, ME);
        assert!(r.view(&[], false, ME).unwrap().full);
        // Other stats are left alone.
        r.stat(8, hp::STAT_MP, 5, ME);
        assert_eq!(r.view(&[], false, ME).unwrap().value, 1300);
    }

    #[test]
    fn a_lower_max_from_the_game_still_reads_full_at_it() {
        // A low-level Brawler's max under the floor: once the game sends it, it's used.
        let mut r = Rage::default();
        r.stat(1, hp::STAT_RAGE_MAX, 1000, ME);
        r.stat(2, hp::STAT_RAGE, 1000, ME);
        let v = r.view(&[], false, ME).unwrap();
        assert_eq!((v.max, v.max_sent, v.full), (1000, true, true));
    }

    #[test]
    fn a_stat_9_that_cant_be_the_max_is_left_alone() {
        // Stat 9 as the max is inferred. One that can't be it is something else: as the max,
        // a small one would have every Rage read full, a large one none.
        for odd in [100, 830, 150_000] {
            let mut r = Rage::default();
            r.stat(1, hp::STAT_RAGE, 830, ME);
            r.stat(2, hp::STAT_RAGE_MAX, odd, ME);
            let v = r.view(&[], true, ME).unwrap();
            assert_eq!((v.max, v.max_sent, v.full), (1250, false, false), "stat 9 at {odd}");
        }
        // Under a Rage already seen: not the max either (Rage is never over it).
        let mut r = Rage::default();
        r.stat(1, hp::STAT_RAGE, 1275, ME);
        r.stat(2, hp::STAT_RAGE, 1200, ME);
        r.stat(3, hp::STAT_RAGE_MAX, 1250, ME);
        let v = r.view(&[], true, ME).unwrap();
        assert_eq!((v.max, v.max_sent, v.full), (1275, false, false));
    }

    #[test]
    fn rampage_is_on_while_its_effect_is_and_over_once_rage_runs_out() {
        let mut r = Rage::default();
        r.stat(1_000, hp::STAT_RAGE, 1250, ME);
        let on = [rampage_on(2_000)];
        assert!(r.view(&on, true, ME).unwrap().rampage);
        // Another family's effect isn't Rampage (a Rampage form's skill, 1915).
        let other = [EffectSpan { effect: 191_500_001, ..rampage_on(2_000) }];
        assert!(!r.view(&other, true, ME).unwrap().rampage);
        assert!(is_rampage(191_301_301) && is_rampage(191_301_501) && !is_rampage(192_800_002));
        // Rage at 0: Rampage is over, even if its effect's removal was missed.
        r.stat(9_000, hp::STAT_RAGE, 0, ME);
        assert!(!r.view(&on, true, ME).unwrap().rampage);
        // A Rampage started after that is on again.
        r.stat(10_000, hp::STAT_RAGE, 1150, ME);
        assert!(r.view(&[rampage_on(10_500)], true, ME).unwrap().rampage);
    }

    #[test]
    fn a_new_login_keeps_the_cap_for_the_same_character_only() {
        // Capped at 1,275, then a new login: Rage is unknown again.
        let mut first = Rage::default();
        first.stat(1, hp::STAT_RAGE, 1275, ME);
        let next = first.carried_over();
        assert_eq!(next.view(&[], false, ME), None);

        // The same character: its cap stands.
        let mut r = next;
        r.stat(2, hp::STAT_RAGE, 1250, ME);
        assert_eq!(r.view(&[], false, ME).unwrap().max, 1275);
        // And over another login after that.
        let mut r = r.carried_over();
        r.stat(3, hp::STAT_RAGE, 1250, ME);
        assert_eq!(r.view(&[], false, ME).unwrap().max, 1275);

        // An alt capped at 1,250: full at its own cap, not kept under the first one's.
        let alt = Some("Testalt");
        let mut r = next;
        r.stat(2, hp::STAT_RAGE, 1250, alt);
        let v = r.view(&[], true, alt).unwrap();
        assert_eq!((v.max, v.full), (1250, true));

        // This login's name not known yet: not taken as the same, until it is.
        let mut r = next;
        r.stat(2, hp::STAT_RAGE, 1250, None);
        assert_eq!(r.view(&[], false, None).unwrap().max, 1250);
        assert_eq!(r.view(&[], false, ME).unwrap().max, 1275);

        // Whose the first login's was never known: nothing kept.
        let mut unnamed = Rage::default();
        unnamed.stat(1, hp::STAT_RAGE, 1275, None);
        let mut r = unnamed.carried_over();
        r.stat(2, hp::STAT_RAGE, 1250, ME);
        assert_eq!(r.view(&[], false, ME).unwrap().max, 1250);

        // A max the game sent is kept the same way.
        let mut first = Rage::default();
        first.stat(1, hp::STAT_RAGE_MAX, 1300, ME);
        first.stat(2, hp::STAT_RAGE, 900, ME);
        let mut r = first.carried_over();
        r.stat(3, hp::STAT_RAGE, 1000, ME);
        assert_eq!(r.view(&[], false, ME).unwrap().max, 1300);
        let mut r = first.carried_over();
        r.stat(3, hp::STAT_RAGE, 1000, alt);
        assert_eq!(r.view(&[], false, alt).unwrap().max, 1250);
    }
}
