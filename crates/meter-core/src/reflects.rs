//! Reflected damage: a hit that bounces back on whoever landed it.
//!
//! A reflect comes as two messages at the same moment (every one of the 50 in our
//! recordings to 2026-12-18, from a mob's Damage Reflection onto players and their spirits,
//! and from a Gladiator's Wave Armor onto a mob):
//!
//! - a tick (`0x3805`, flags 0x4a) from the reflector on the one whose hit bounced, for
//!   the amount before shields, naming the bounced hit's skill and then the reflecting
//!   skill ([`DamageEvent::is_reflect_tick`]);
//! - then a hit (`0x3804`, result 9) between the same two, with no skill, for the damage
//!   after shields ([`DamageEvent::is_reflected`]).
//!
//! The victim's HP falls once, by the hit's damage (a spirit's by 1,000 with a tick of
//! 1,000 and a hit of 1,000; a player's by 199 with a tick of 1,000, a shield taking 801
//! and a hit of 199). So the hit is the damage, the tick only says what reflected it: the
//! meter counts the hit under the tick's reflecting skill and never the tick. Counted
//! both, a Basic Attack of a spirit bounced twice in damage taken, and a scarecrow's hit
//! bounced by Wave Armor showed as the Gladiator's damage under the scarecrow's skill.
//!
//! What we haven't seen is held to what we have: a hit with no tick keeps its damage
//! (under skill 0), and a tick no hit follows within [`WAIT_US`] isn't counted, as no tick
//! ever is (its amount is before shields, and only the hit moved HP); it is only noted
//! ([`Reflects::alone`], which packet-lab prints) so a recording would show such a form.
//! A tick that follows a hit that had none is that hit's.

use std::collections::VecDeque;

use crate::damage::DamageEvent;

/// How long a tick waits for its hit (they come at the same moment), and a hit that came
/// without one for a late tick.
pub const WAIT_US: u64 = 200_000;
/// At most this many ticks wait; past that the oldest is let go (its hit, if it comes,
/// still counts, under skill 0).
pub const KEPT: usize = 32;

#[derive(Debug, Default)]
pub struct Reflects {
    /// Ticks waiting for their hit: when, and the tick.
    ticks: VecDeque<(u64, DamageEvent)>,
    /// Hits that came with no tick waiting: when, the reflector and the victim.
    unpaired: VecDeque<(u64, u64, u64)>,
    /// Ticks let go with no hit.
    let_go: usize,
}

impl Reflects {
    /// A reflect's tick: it waits for its hit, unless it's a hit's that came first.
    pub fn tick(&mut self, ts_us: u64, ev: &DamageEvent) {
        self.unpaired.retain(|(at, _, _)| ts_us.saturating_sub(*at) <= WAIT_US);
        if let Some(i) = self.unpaired.iter().position(|(_, by, on)| *by == ev.attacker && *on == ev.target) {
            self.unpaired.remove(i);
            return;
        }
        self.ticks.push_back((ts_us, ev.clone()));
        while self.ticks.len() > KEPT {
            self.ticks.pop_front();
            self.let_go += 1;
        }
    }

    /// A reflected hit, named after its tick's reflecting skill: the tick between the same
    /// two with the same amount, else the oldest between them. With none, it keeps skill 0.
    pub fn hit(&mut self, ts_us: u64, ev: &DamageEvent) -> DamageEvent {
        let mut named = ev.clone();
        let same = |(at, t): &(u64, DamageEvent)| {
            t.attacker == ev.attacker && t.target == ev.target && ts_us.saturating_sub(*at) <= WAIT_US
        };
        let found = self
            .ticks
            .iter()
            .position(|w| same(w) && w.1.damage == ev.damage)
            .or_else(|| self.ticks.iter().position(same));
        match found.and_then(|i| self.ticks.remove(i)) {
            Some((_, tick)) => named.skill = tick.reflect_skill.unwrap_or(0),
            None => {
                self.unpaired.push_back((ts_us, ev.attacker, ev.target));
                while self.unpaired.len() > KEPT {
                    self.unpaired.pop_front();
                }
            }
        }
        named
    }

    /// Lets go of ticks that waited too long for a hit.
    pub fn expire(&mut self, now_us: u64) {
        while self.ticks.front().is_some_and(|(at, _)| now_us.saturating_sub(*at) > WAIT_US) {
            self.ticks.pop_front();
            self.let_go += 1;
        }
    }

    /// Ticks no hit has followed (yet): none in any recording to 2026-12-18.
    pub fn alone(&self) -> usize {
        self.let_go + self.ticks.len()
    }

    /// Forgets everything (entity IDs mean nothing after a relog).
    pub fn forget(&mut self) {
        self.let_go += self.ticks.len();
        self.ticks.clear();
        self.unpaired.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::damage::RESULT_REFLECTED;

    const MOB: u64 = 59_839;
    const PLAYER: u64 = 15_845;
    const REFLECTION: u32 = 1_227_050;

    fn tick(by: u64, on: u64, amount: u64, bounced: u32, reflect: u32) -> DamageEvent {
        DamageEvent {
            target: on,
            attacker: by,
            flags: 0x4a,
            skill: bounced,
            cast_id: 0,
            result: 0,
            special: 0,
            position_byte: 0,
            hit: 0,
            damage: Some(amount),
            parts: Vec::new(),
            unknown_a: reflect * 10 + 1,
            unknown_b: 0,
            fully_parsed: true,
            is_dot: true,
            instance: Some(7),
            healed: 0,
            reflect_skill: Some(reflect),
        }
    }

    fn hit(by: u64, on: u64, damage: u64) -> DamageEvent {
        DamageEvent {
            flags: 0x04,
            skill: 0,
            result: RESULT_REFLECTED,
            is_dot: false,
            instance: None,
            reflect_skill: None,
            ..tick(by, on, damage, 0, 0)
        }
    }

    #[test]
    fn a_hit_takes_its_ticks_skill() {
        let mut r = Reflects::default();
        r.tick(10, &tick(MOB, PLAYER, 1000, 14_340_230, REFLECTION));
        let named = r.hit(10, &hit(MOB, PLAYER, 199));
        assert_eq!((named.skill, named.damage), (REFLECTION, Some(199)));
        assert!(named.is_reflected());
        r.expire(10 * WAIT_US);
        assert_eq!(r.alone(), 0, "the tick went with its hit");
    }

    #[test]
    fn the_same_amount_goes_first() {
        let mut r = Reflects::default();
        r.tick(10, &tick(MOB, PLAYER, 1000, 14_340_230, REFLECTION));
        r.tick(10, &tick(MOB, PLAYER, 400, 14_340_230, 1_218_160));
        assert_eq!(r.hit(10, &hit(MOB, PLAYER, 400)).skill, 1_218_160);
        assert_eq!(r.hit(10, &hit(MOB, PLAYER, 1000)).skill, REFLECTION);
        // Another pair's tick isn't theirs.
        r.tick(20, &tick(MOB, 4242, 1000, 100_014, REFLECTION));
        assert_eq!(r.hit(20, &hit(MOB, PLAYER, 1000)).skill, 0);
    }

    #[test]
    fn a_hit_without_a_tick_keeps_skill_0_and_a_late_tick_is_its() {
        let mut r = Reflects::default();
        let named = r.hit(10, &hit(MOB, PLAYER, 300));
        assert_eq!(named.skill, 0);
        assert!(named.is_reflected());
        r.tick(20, &tick(MOB, PLAYER, 300, 14_340_230, REFLECTION));
        assert_eq!(r.alone(), 0, "the hit's, not one alone");
    }

    #[test]
    fn a_tick_no_hit_follows_is_only_noted() {
        let mut r = Reflects::default();
        r.tick(10, &tick(MOB, PLAYER, 1000, 14_340_230, REFLECTION));
        r.expire(10 + WAIT_US);
        assert_eq!(r.ticks.len(), 1, "still waiting");
        r.expire(11 + WAIT_US);
        assert_eq!((r.ticks.len(), r.alone()), (0, 1));
        // Its hit, coming too late, keeps skill 0.
        assert_eq!(r.hit(12 + WAIT_US, &hit(MOB, PLAYER, 1000)).skill, 0);
    }

    #[test]
    fn too_many_waiting_lets_the_oldest_go_and_its_hit_counts_once() {
        let mut r = Reflects::default();
        for n in 0..KEPT as u64 + 3 {
            r.tick(100, &tick(MOB, 1000 + n, 5, 100_014, REFLECTION));
        }
        assert_eq!((r.ticks.len(), r.alone()), (KEPT, KEPT + 3));
        // The first's hit, within its window: no tick for it any more, so skill 0, and
        // nothing else stands for it (a tick is never counted).
        assert_eq!(r.hit(150, &hit(MOB, 1000, 5)).skill, 0);
        // The newest still pair.
        assert_eq!(r.hit(150, &hit(MOB, 1000 + KEPT as u64 + 2, 5)).skill, REFLECTION);
        r.expire(100 + 2 * WAIT_US);
        assert_eq!(r.alone(), KEPT + 2);
    }
}
