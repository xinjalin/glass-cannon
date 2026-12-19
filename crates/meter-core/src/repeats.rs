//! Hits the game seems to send twice: looked for, never dropped.
//!
//! A meter that counted one hit twice would be wrong, so we looked (2026-12-19, every
//! recording to then: 800,647 hits on 60 game connections). TCP can't do it: reassembly
//! delivers each byte of a connection once, whatever is sent again. Two game connections
//! at once could, and [`crate::game::GameStreams::overlapping`] counts that, but no
//! recording has had it. And the hits themselves: wherever the target's HP shows it, a hit
//! with damage that came again was a second real hit. A 1-damage hit sent again 198 ms
//! later with the same bytes took HP from 1 to 0; reflects of 1,000 with the same bytes
//! took 1,000 each; of 37 pairs with the same cast, hit and damage that differ in a byte
//! or two (a Sorcerer's, mostly), HP fell by both (5,440 + 5,440 + 3,254 = an HP fall of
//! exactly 14,134). Damage over time is worse: a tick is usually byte for byte the one a
//! second before.
//!
//! So nothing is dropped. What repeats is counted here, for `packet-lab dups`, so a
//! recording can be checked; the tests below pin the meter counting every one of these.
//! (What does come twice, with no damage: mobs' effects on themselves at once, and an
//! Assassin's effects about 150 ms apart. Five of those were resists, a miss each.)

use std::collections::{HashMap, VecDeque};

use crate::damage;
use crate::protocol::OPCODE_DAMAGE;
use crate::session::TimedMessage;

/// A hit with the same bytes as one of this many hits before it is a repeat.
pub const WINDOW_HITS: usize = 6;
/// Same bytes with damage within this long of each other.
pub const SAME_BYTES_US: u64 = 2_000_000;
/// The same target, attacker, skill, cast, hit and damage within this long.
pub const SAME_HIT_US: u64 = 1_000_000;

/// What repeats among a connection's hits (opcode 0x3804).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Repeats {
    pub hits: u64,
    /// Hits with the same bytes as one of the [`WINDOW_HITS`] before.
    pub same_bytes: u64,
    /// Of those, the ones with damage, and how much.
    pub same_bytes_damage: u64,
    pub same_bytes_damage_sum: u64,
    /// Of those, the ones the meter counts as a miss (no damage, evaded, resisted or immune).
    pub same_bytes_missed: u64,
    /// Hits with damage with the same bytes as any hit up to [`SAME_BYTES_US`] before.
    pub same_bytes_2s_damage: u64,
    /// Hits with damage whose target, attacker, skill, cast, hit and damage are a hit's up
    /// to [`SAME_HIT_US`] before, with other bytes.
    pub same_hit_other_bytes: u64,
}

/// A hit's target, attacker, skill, cast, hit and damage.
type HitKey = (u64, u64, u32, u8, u32, u64);

/// Counts the repeats among `messages` (one connection's, in order).
pub fn scan(messages: &[TimedMessage]) -> Repeats {
    let mut r = Repeats::default();
    let mut recent: VecDeque<&[u8]> = VecDeque::with_capacity(WINDOW_HITS);
    let mut by_bytes: HashMap<&[u8], u64> = HashMap::new();
    let mut by_hit: HashMap<HitKey, (u64, &[u8])> = HashMap::new();
    for m in messages.iter().filter(|m| m.opcode == OPCODE_DAMAGE) {
        r.hits += 1;
        let p = m.payload.as_slice();
        let ev = damage::parse(p);
        let dmg = ev.as_ref().and_then(|e| e.damage);
        if recent.contains(&p) {
            r.same_bytes += 1;
            match dmg {
                Some(d) => {
                    r.same_bytes_damage += 1;
                    r.same_bytes_damage_sum += d;
                }
                None if ev.as_ref().is_some_and(|e| e.is_avoided()) => r.same_bytes_missed += 1,
                None => {}
            }
        }
        if recent.len() == WINDOW_HITS {
            recent.pop_front();
        }
        recent.push_back(p);
        if let Some(d) = dmg {
            if by_bytes.get(p).is_some_and(|&t| m.ts_us.saturating_sub(t) <= SAME_BYTES_US) {
                r.same_bytes_2s_damage += 1;
            }
            let e = ev.as_ref().expect("damage comes from a parsed hit");
            let key = (e.target, e.attacker, e.skill, e.cast_id, e.hit, d);
            if by_hit.get(&key).is_some_and(|&(t, bytes)| bytes != p && m.ts_us.saturating_sub(t) <= SAME_HIT_US) {
                r.same_hit_other_bytes += 1;
            }
            by_hit.insert(key, (m.ts_us, p));
        }
        by_bytes.insert(p, m.ts_us);
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::entities::OPCODE_SELF_SPAWN;
    use crate::meter::Meter;
    use crate::protocol::tests::encode_varint;
    use crate::protocol::OPCODE_DOT;

    const S: u64 = 1_000_000;
    const ME: u64 = 3199;
    const TARGET: u64 = 143_640;
    /// An Assassin skill (the 1-damage hit that came twice).
    const SKILL: u32 = 13_100_240;

    fn meter_as_me() -> Meter {
        let mut p = encode_varint(ME);
        p.extend([0u8; 5]);
        let name = b"Testassassin";
        p.push(name.len() as u8);
        p.extend(name);
        let mut m = Meter::default();
        m.feed(0, OPCODE_SELF_SPAWN, &p);
        m
    }

    /// A 0x3804 hit of mine on [`TARGET`], without the outcome block.
    fn hit(cast_id: u8, result: u8, unknown_a: u32, hit: u32, dmg: Option<u64>) -> Vec<u8> {
        let mut p = encode_varint(TARGET);
        p.extend((if dmg.is_some() { 0x04u16 } else { 0 }).to_le_bytes());
        p.extend(encode_varint(ME));
        p.extend(SKILL.to_le_bytes());
        p.extend([cast_id, result]);
        p.extend(unknown_a.to_le_bytes());
        p.extend(hit.to_le_bytes());
        p.extend(encode_varint(0)); // unknown_b
        if let Some(d) = dmg {
            p.extend(encode_varint(d));
        }
        p.extend((hit as u16).to_le_bytes());
        p
    }

    fn msg(ts_us: u64, opcode: u16, payload: &[u8]) -> TimedMessage {
        TimedMessage { ts_us, opcode, payload: payload.to_vec() }
    }

    #[test]
    fn a_hit_sent_again_with_the_same_bytes_counts_twice() {
        // A recording's 1-damage hit, sent twice 198 ms apart with every byte the same:
        // the target's HP went 1, then 0. Both were real.
        // (A 1-damage hit doesn't start a fight, so one is under way.)
        let mut m = meter_as_me();
        m.feed(10 * S, OPCODE_DAMAGE, &hit(214, 2, 1_310_024_001, 1, Some(500)));
        let p = hit(215, 2, 1_310_024_001, 1, Some(1));
        m.feed(11 * S, OPCODE_DAMAGE, &p);
        m.feed(11 * S + 198_000, OPCODE_DAMAGE, &p);
        let e = m.snapshot().encounter.unwrap();
        let me = &e.players[0];
        assert_eq!((me.damage, me.skills[0].hits), (502, 3));
    }

    #[test]
    fn the_same_cast_hit_and_damage_with_other_bytes_counts_twice() {
        // A pair that differs only in `unknown_a` (by 1): on a dummy, HP fell 4.5 × both.
        let mut m = meter_as_me();
        m.feed(10 * S, OPCODE_DAMAGE, &hit(40, 2, 1_528_000_100, 1, Some(7600)));
        m.feed(10 * S, OPCODE_DAMAGE, &hit(40, 2, 1_528_000_101, 1, Some(7600)));
        let e = m.snapshot().encounter.unwrap();
        assert_eq!((e.players[0].damage, e.players[0].skills[0].hits), (15_200, 2));
    }

    #[test]
    fn a_resist_sent_again_is_a_second_miss() {
        // Whether the game resisted twice can't be told (no HP moves): both are counted,
        // as the game sent them.
        let mut m = meter_as_me();
        m.feed(10 * S, OPCODE_DAMAGE, &hit(7, 2, 1_310_024_001, 1, Some(500)));
        let resist = hit(8, 6, 1_310_024_001, 1, None);
        m.feed(11 * S, OPCODE_DAMAGE, &resist);
        m.feed(11 * S + 150_000, OPCODE_DAMAGE, &resist);
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players[0].outcomes.missed, 2);
    }

    #[test]
    fn a_tick_the_same_as_the_last_counts_again() {
        // Damage over time: a tick is usually byte for byte the one a second before.
        let mut m = meter_as_me();
        m.feed(10 * S, OPCODE_DAMAGE, &hit(7, 2, 1_310_024_001, 1, Some(500)));
        let mut tick = encode_varint(TARGET);
        tick.push(0x0a);
        tick.extend(encode_varint(ME));
        tick.extend(encode_varint(2093)); // instance
        tick.extend(1_310_024_001u32.to_le_bytes());
        tick.extend(encode_varint(120));
        tick.extend(SKILL.to_le_bytes());
        for i in 1..=3 {
            m.feed(10 * S + i * S, OPCODE_DOT, &tick);
        }
        let e = m.snapshot().encounter.unwrap();
        assert_eq!(e.players[0].damage, 500 + 3 * 120);
    }

    #[test]
    fn repeats_are_counted_by_kind() {
        let same = hit(215, 2, 1_310_024_001, 1, Some(1));
        let effect = hit(9, 2, 1_310_024_001, 1, None);
        let resist = hit(10, 6, 1_310_024_001, 1, None);
        let other = |n: u8| hit(100 + n, 2, 1_310_024_001, 1, Some(1000 + n as u64));
        let mut msgs = vec![
            msg(0, OPCODE_DAMAGE, &same),
            msg(198_000, OPCODE_DAMAGE, &same),
            msg(200_000, OPCODE_DAMAGE, &effect),
            msg(350_000, OPCODE_DAMAGE, &effect),
            msg(400_000, OPCODE_DAMAGE, &resist),
            msg(550_000, OPCODE_DAMAGE, &resist),
            // Not a hit: never counted.
            msg(560_000, 0x8d00, &same),
            // The same cast, hit and damage, another `unknown_a`.
            msg(600_000, OPCODE_DAMAGE, &hit(40, 2, 1_528_000_100, 1, Some(7600))),
            msg(600_000, OPCODE_DAMAGE, &hit(40, 2, 1_528_000_101, 1, Some(7600))),
        ];
        // Six other hits push `same` out of the window; within 2 s it's still seen.
        for n in 0..6 {
            msgs.push(msg(700_000 + n as u64, OPCODE_DAMAGE, &other(n)));
        }
        msgs.push(msg(1_500_000, OPCODE_DAMAGE, &same));
        // More than 2 s after the last, but no hit came between: the window sees it.
        msgs.push(msg(3_600_000, OPCODE_DAMAGE, &same));
        let r = scan(&msgs);
        assert_eq!(
            r,
            Repeats {
                hits: 16,
                same_bytes: 4,
                same_bytes_damage: 2,
                same_bytes_damage_sum: 2,
                same_bytes_missed: 1,
                same_bytes_2s_damage: 2,
                same_hit_other_bytes: 1,
            }
        );
    }
}
