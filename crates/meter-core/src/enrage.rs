//! A boss's enrage: when it goes berserk, by the game's own time, on this PC's clock.
//!
//! The game says it itself. A final boss's into-combat message (`0x8d21` with flag 1, see
//! [`crate::state::parse_combat_state`]) carries the time it goes berserk, in ms since 1970
//! on the SERVER's clock: once a pull, never again mid-fight, and anew when the same boss
//! is pulled again after a wipe. Over our recordings (October to December 2026) that time
//! was 300 s after the message for every boss that had one (Kromede's Desire, Atiel,
//! Vakron, Fortress Guardian Notun), and 240 s for Season 2's Vakron [Hard]. Middle bosses,
//! adds and scarecrows never get one: they have no timed enrage to show.
//!
//! The server's clock isn't the PC's: it was 0.3 to 2.8 s ahead on the maintainer's PC
//! (drifting within a night) and 83.7 s ahead on a guild mate's. Compared with the PC's
//! clock as it was, the countdown ran out over a minute after the boss enraged on that PC.
//! So the game's pings coming back (`0x3603`, which carry the server's clock: see
//! [`parse_ping_clock`]) set how far ahead it is, and the time is moved by that.
//!
//! The enrage itself is an effect the boss puts on itself: Frenzy (10000008, "Frenzied
//! Boss"), 0.04 s after its berserk time on the one pull of ours that ran past it (Atiel,
//! 2026-10-24). The game's effect table has two more of that icon, never seen yet (see
//! [`EFFECT_FRENZY`]).

use std::collections::{HashMap, VecDeque};

use serde::Serialize;

use crate::buffs::EffectSpan;
use crate::state::CombatState;

/// The enrage effects: Frenzy ("Frenzied Boss", seen on Atiel as it enraged), "Frenzy after
/// 10 minutes" and "Accelerates boss and damage increase" (both with the same BossEnrage
/// icon in the game's effect table; neither seen in our recordings).
pub const EFFECT_FRENZY: [u32; 3] = [10_000_008, 10_000_015, 10_000_016];

/// Pings the clock correction is taken from: about a minute's (one comes every 10 s), so
/// it follows the drift over a night.
const CLOCK_PINGS_KEPT: usize = 6;

/// A server time (ms since 1970) that can be one: from 2020 to 2100. A zero or garbage
/// clock is no clock, and a berserk time out of it would overflow the sums on it.
const PLAUSIBLE_SERVER_MS: std::ops::Range<u64> = 1_577_836_800_000..4_102_444_800_000;

/// A ping coming back (`0x3603`): u16 result, u64 when the client sent it (its clock), u64
/// the server's clock (ms since 1970). The two as read.
pub fn parse_ping_clock(p: &[u8]) -> Option<(i64, u64)> {
    let sent = crate::state::parse_ping(p)?;
    let server = u64::from_le_bytes(p.get(10..18)?.try_into().ok()?);
    Some((sent, server))
}

/// One boss's berserk time, as the game last said it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Berserk {
    /// When it goes berserk, by the server's clock (ms since 1970).
    server_ms: u64,
    /// When the message came (capture time, µs since 1970).
    told_us: u64,
    /// Its pull is going on: false once it left combat (a wipe, a reset), until it's
    /// pulled again.
    live: bool,
}

/// What the target frame shows of a boss's enrage. There is one while the boss is in a
/// fight; with nothing in it (no time, no catalog limit) nothing shows.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct EnrageView {
    /// When it goes berserk on this PC's clock (µs since 1970), if the game said this pull.
    pub at_us: Option<u64>,
    /// How long the game gave it from its into-combat message, in whole seconds: only once
    /// the clock correction is known (uncorrected it could be a minute out).
    pub limit_s: Option<u32>,
    /// The time is corrected for the server's clock (false: no ping has come back yet, and
    /// the PC's clock is taken as the server's).
    pub corrected: bool,
    /// Its enrage effect (Frenzy) is on it now.
    pub enraged: bool,
    /// When its fight began: its first hit or its pull, whichever came first (capture
    /// time, µs). The catalog's limit shows only early in a fight.
    pub since_us: u64,
    /// The meter saw its pull: it was at full health as its fight began (set by the meter).
    /// Only then can the catalog's limit stand in for the game's time: a fight joined under
    /// way (the app started mid-fight, or a boss others are already fighting) may be past
    /// its enrage, and the game's time for it won't come.
    pub pull_seen: bool,
    /// Set by the app while the game hasn't said this pull: the usual limit from its
    /// catalog (`gamedata/boss-enrage.json`), and where the catalog has it from
    /// ("recordings" or "guide").
    pub expected_s: Option<u32>,
    pub expected_from: Option<String>,
    /// Now, to count from: the meter's latest message time (the app puts its own clock
    /// here, the recording's in a replay).
    pub now_us: u64,
}

/// Bosses' berserk times and how far the server's clock is ahead of the PC's.
#[derive(Debug, Default, Clone)]
pub struct Enrage {
    /// Server clock minus capture time (ms), from the last pings: each is the true offset
    /// less that ping's trip from the server, so the largest is the closest.
    offsets: VecDeque<i64>,
    berserk: HashMap<u64, Berserk>,
}

impl Enrage {
    /// A ping came back at `ts_us`.
    pub fn on_ping(&mut self, ts_us: u64, payload: &[u8]) {
        let Some((_, server_ms)) = parse_ping_clock(payload) else { return };
        if !PLAUSIBLE_SERVER_MS.contains(&server_ms) {
            return;
        }
        self.offsets.push_back(server_ms as i64 - (ts_us / 1000) as i64);
        if self.offsets.len() > CLOCK_PINGS_KEPT {
            self.offsets.pop_front();
        }
    }

    /// An entity went in or out of combat at `ts_us`.
    pub fn on_combat_state(&mut self, ts_us: u64, s: &CombatState) {
        match (s.in_combat, s.berserk_ms) {
            (true, Some(server_ms)) if PLAUSIBLE_SERVER_MS.contains(&server_ms) => {
                self.berserk.insert(s.entity, Berserk { server_ms, told_us: ts_us, live: true });
            }
            // A time that can't be one is none: back in combat, as below.
            // Back in combat with no new time: the old one holds if it's still ahead (a
            // boss that stepped out of combat and back); one gone by belonged to a wipe.
            (true, _) => {
                let ahead = self.berserk.get(&s.entity).and_then(|b| self.pc_us(b.server_ms)).is_some_and(|at| at > ts_us);
                if let Some(b) = self.berserk.get_mut(&s.entity) {
                    b.live = ahead;
                }
            }
            (false, _) => {
                if let Some(b) = self.berserk.get_mut(&s.entity) {
                    b.live = false;
                }
            }
        }
    }

    /// Entity IDs mean nothing after a relogin.
    pub fn clear(&mut self) {
        self.berserk.clear();
    }

    /// How far the server's clock is ahead of the PC's (ms), once a ping has come back.
    pub fn offset_ms(&self) -> Option<i64> {
        self.offsets.iter().copied().max()
    }

    /// A server time (ms) on the PC's clock (µs), corrected when that's known.
    fn pc_us(&self, server_ms: u64) -> Option<u64> {
        let ms = i64::try_from(server_ms).ok()?.checked_sub(self.offset_ms().unwrap_or(0))?;
        u64::try_from(ms).ok()?.checked_mul(1000)
    }

    /// When a boss goes (or went) berserk on the PC's clock, its last pull's, live or not:
    /// what a fight keeps.
    pub fn berserk_us(&self, entity: u64) -> Option<u64> {
        self.pc_us(self.berserk.get(&entity)?.server_ms)
    }

    /// The limit the game gave its last pull (ms from the message), once corrected.
    pub fn limit_ms(&self, entity: u64) -> Option<i64> {
        let b = self.berserk.get(&entity)?;
        let offset = self.offset_ms()?;
        Some(b.server_ms as i64 - ((b.told_us / 1000) as i64 + offset))
    }

    /// The target frame's enrage for `entity`, while it's in a fight (`fought_since`, when
    /// that began; None otherwise: after a wipe or a reset nothing shows). `effects` are
    /// those on it now.
    pub fn view(&self, entity: u64, fought_since: Option<u64>, effects: &[EffectSpan], now_us: u64) -> Option<EnrageView> {
        let since_us = fought_since?;
        let live = self.berserk.get(&entity).filter(|b| b.live);
        Some(EnrageView {
            at_us: live.and_then(|b| self.pc_us(b.server_ms)),
            limit_s: live.and_then(|_| self.limit_ms(entity)).map(|ms| u32::try_from((ms.max(0) + 500) / 1000).unwrap_or(u32::MAX)),
            corrected: self.offset_ms().is_some(),
            enraged: effects.iter().any(|s| s.target == entity && EFFECT_FRENZY.contains(&s.effect)),
            since_us,
            pull_seen: false,
            expected_s: None,
            expected_from: None,
            now_us,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
    }

    /// A ping coming back whose server clock reads `server_ms`.
    fn ping(server_ms: u64) -> Vec<u8> {
        let mut p = vec![0, 0];
        p.extend(16_779_119_544i64.to_le_bytes());
        p.extend(server_ms.to_le_bytes());
        p
    }

    fn pull(entity: u64, server_ms: Option<u64>) -> CombatState {
        CombatState { entity, in_combat: true, berserk_ms: server_ms }
    }

    fn frenzy(entity: u64) -> EffectSpan {
        EffectSpan {
            target: entity,
            instance: 1,
            effect: 10_000_008,
            skill: None,
            source: entity,
            duration_ms: 0,
            start_us: 0,
            end_us: None,
            renewed_us: 0,
        }
    }

    #[test]
    fn the_server_clock_in_a_ping() {
        // The ping of 2026-10-22 (state.rs's test): sent by the client's clock, then the
        // server's, a little after 19:19 that evening.
        let p = hex("00 00 b8 0b 1d e8 03 00 00 00 9c 31 c4 62 a1 01 00 00");
        assert_eq!(parse_ping_clock(&p), Some((16_779_119_544, 1_792_658_387_356)));
        assert_eq!(parse_ping_clock(&p[..17]), None);
    }

    #[test]
    fn the_berserk_time_moves_by_how_far_the_servers_clock_is_ahead() {
        // PC clock: a pull at 1000 s; the server's clock 84 s ahead (as a guild mate's
        // was), its pings 20 to 60 ms on the way: the closest one counts.
        const T: u64 = 1_800_000_000_000; // ms, the PC's
        let mut e = Enrage::default();
        assert_eq!(e.offset_ms(), None);
        e.on_ping(T * 1000, &ping(T + 84_000 - 60));
        e.on_ping((T + 10_000) * 1000, &ping(T + 10_000 + 84_000 - 20));
        assert_eq!(e.offset_ms(), Some(83_980));
        // A garbage clock is left out.
        e.on_ping((T + 20_000) * 1000, &ping(0));
        assert_eq!(e.offset_ms(), Some(83_980));
        // The boss is pulled at T + 30 s (PC) and goes berserk 300 s later by the server.
        let told = T + 30_000;
        e.on_combat_state(told * 1000, &pull(7, Some(told + 84_000 + 300_000)));
        let v = e.view(7, Some(0), &[], told * 1000).unwrap();
        assert_eq!(v.at_us, Some((told + 300_000 + 20) * 1000), "moved back by 84 s, not shown 84 s late");
        assert_eq!((v.limit_s, v.corrected, v.enraged), (Some(300), true, false));
        assert_eq!(e.limit_ms(7), Some(300_020));
    }

    #[test]
    fn with_no_ping_yet_the_time_is_the_games_and_no_limit_is_claimed() {
        let mut e = Enrage::default();
        const T: u64 = 1_800_000_000_000; // ms
        e.on_combat_state((T + 1_000_000) * 1000, &pull(7, Some(T + 1_302_000)));
        let v = e.view(7, Some(0), &[], (T + 1_000_000) * 1000).unwrap();
        assert_eq!((v.at_us, v.limit_s, v.corrected), (Some((T + 1_302_000) * 1000), None, false));
    }

    #[test]
    fn a_wipe_hides_it_and_a_new_pull_brings_a_new_time() {
        let mut e = Enrage::default();
        let s = 1_000_000u64;
        // The PC's clock and the server's agree here.
        let base = 1_800_000_000_000u64 * 1000;
        e.on_ping(base, &ping(1_800_000_000_000));
        // Season 2's Vakron [Hard]: 240 s from the pull; out of combat 17 s before it ran out.
        e.on_combat_state(base + 468 * s, &pull(91, Some(1_800_000_000_000 + 708_000)));
        assert_eq!(e.view(91, Some(0), &[], base + 500 * s).and_then(|v| v.limit_s), Some(240));
        e.on_combat_state(base + 691 * s, &CombatState { entity: 91, in_combat: false, berserk_ms: None });
        // Hit again before the new time comes: engaged, but the old time is gone.
        let v = e.view(91, Some(0), &[], base + 720 * s).unwrap();
        assert_eq!((v.at_us, v.limit_s), (None, None));
        assert_eq!(e.view(91, None, &[], base + 720 * s), None, "not in a fight: nothing");
        // A fight keeps its pull's time.
        assert_eq!(e.berserk_us(91), Some(base + 708 * s));
        // Pulled again: the new time.
        e.on_combat_state(base + 722 * s, &pull(91, Some(1_800_000_000_000 + 962_000)));
        let v = e.view(91, Some(0), &[], base + 722 * s).unwrap();
        assert_eq!((v.at_us, v.limit_s), (Some(base + 962 * s), Some(240)));
    }

    #[test]
    fn back_in_combat_with_no_new_time_keeps_one_still_ahead() {
        let mut e = Enrage::default();
        let s = 1_000_000u64;
        const T: u64 = 1_800_000_000_000; // ms
        let t0 = T * 1000;
        e.on_combat_state(t0 + 100 * s, &pull(5, Some(T + 400_000)));
        e.on_combat_state(t0 + 150 * s, &CombatState { entity: 5, in_combat: false, berserk_ms: None });
        e.on_combat_state(t0 + 160 * s, &pull(5, None));
        assert_eq!(e.view(5, Some(0), &[], t0 + 160 * s).and_then(|v| v.at_us), Some(t0 + 400 * s));
        // One gone by is a wipe's.
        e.on_combat_state(t0 + 450 * s, &CombatState { entity: 5, in_combat: false, berserk_ms: None });
        e.on_combat_state(t0 + 460 * s, &pull(5, None));
        assert_eq!(e.view(5, Some(0), &[], t0 + 460 * s).and_then(|v| v.at_us), None);
    }

    #[test]
    fn a_berserk_time_that_cant_be_one_is_none() {
        let mut e = Enrage::default();
        let s = 1_000_000u64;
        e.on_ping(1_800_000_000_000 * 1000, &ping(1_800_000_000_000));
        e.on_combat_state(100 * s, &pull(5, Some(1_800_000_400_000)));
        // Garbage in the field: the time before holds, as with none.
        for garbage in [0, 0x0100_0000_0000_0000, u64::MAX, 1 << 63] {
            e.on_combat_state(110 * s, &pull(5, Some(garbage)));
            assert_eq!(e.berserk_us(5), Some(1_800_000_400_000 * 1000));
        }
        // None before it: nothing, and nothing overflows.
        e.on_combat_state(120 * s, &pull(6, Some(u64::MAX)));
        assert_eq!((e.berserk_us(6), e.limit_ms(6)), (None, None));
        assert_eq!(e.view(6, Some(0), &[], 120 * s).map(|v| (v.at_us, v.limit_s)), Some((None, None)));
    }

    #[test]
    fn frenzy_on_the_boss_is_its_enrage() {
        let mut e = Enrage::default();
        e.on_combat_state(0, &pull(3, Some(300_000)));
        assert!(e.view(3, Some(0), &[frenzy(3)], 300_100_000).unwrap().enraged);
        assert!(!e.view(3, Some(0), &[frenzy(4)], 300_100_000).unwrap().enraged, "another's");
        let mut other = frenzy(3);
        other.effect = 10_000_002;
        assert!(!e.view(3, Some(0), &[other], 300_100_000).unwrap().enraged, "a stagger isn't");
    }

    // Through the meter: what the target frame gets.

    use crate::meter::Meter;
    use crate::protocol::tests::encode_varint;
    use crate::state::{OPCODE_COMBAT_STATE, OPCODE_PING, OPCODE_YOUR_TARGET};

    const S: u64 = 1_000_000;
    /// Mob 17151 of type 2400002 (meter.rs's test boss).
    const BOSS: u64 = 17151;
    /// The PC's clock at the start of these tests (ms), and the server's 84 s ahead.
    const PC_MS: u64 = 1_800_000_000_000;
    const AHEAD_MS: u64 = 84_000;

    /// A meter that has seen the boss spawn, takes its type for a boss's, and has you
    /// targeting it.
    fn meter_targeting_boss() -> Meter {
        let mut m = Meter::default();
        m.set_boss_types([2_400_002]);
        let spawn = [
            0xff, 0x85, 0x01, 0x05, 0x20, 0x00, 0x02, 0x9f, 0x24, 0x00, 0x40, 0x02, 0xcc, 0x98, 0xa6, 0xc7, 0xd3, 0xef,
            0xaa, 0xc7, 0x00, 0xd4, 0xe1, 0x46, 0x15, 0xdd, 0x3f, 0x43, 0x70, 0x88, 0x01, 0xe3, 0xd6, 0x04, 0x94, 0xa7,
            0x07, 0x64, 0x00, 0x00, 0x00,
        ];
        let t0 = PC_MS * 1000;
        m.feed(t0, crate::entities::OPCODE_MOB_SPAWN, &spawn);
        m.feed(t0, OPCODE_YOUR_TARGET, &[0, 0, 0, 0xff, 0x85, 0x01]);
        m.feed(t0, OPCODE_PING, &ping(PC_MS + AHEAD_MS));
        m
    }

    /// `0x8d21`: the boss in or out of combat, with a berserk time (server ms) or none.
    fn combat(in_combat: bool, berserk_ms: Option<u64>) -> Vec<u8> {
        let mut p = encode_varint(BOSS);
        p.extend([u8::from(berserk_ms.is_some()), u8::from(in_combat)]);
        if let Some(b) = berserk_ms {
            p.extend(b.to_le_bytes());
        }
        p
    }

    /// `0x382a`: an effect with no set length put on the boss by itself.
    fn applied(effect: u32) -> Vec<u8> {
        let mut p = encode_varint(BOSS);
        p.push(1);
        p.push(0x11);
        p.extend(encode_varint(42));
        p.extend(effect.to_le_bytes());
        p.extend([0u8; 8]);
        p.extend((PC_MS + AHEAD_MS + 300_000).to_le_bytes());
        p.extend(encode_varint(BOSS));
        p.push(0);
        p
    }

    #[test]
    fn the_target_frame_gets_the_games_time_on_the_pcs_clock() {
        let mut m = meter_targeting_boss();
        let t0 = PC_MS * 1000;
        // Pulled 10 s in; it goes berserk 300 s after that, by the server's clock.
        m.feed(t0 + 10 * S, OPCODE_COMBAT_STATE, &combat(true, Some(PC_MS + AHEAD_MS + 310_000)));
        let t = m.target().unwrap();
        let e = t.enrage.unwrap();
        assert_eq!(t.berserk_us, Some(t0 + 310 * S), "84 s earlier than the server's clock reads");
        assert_eq!((e.at_us, e.limit_s, e.corrected, e.enraged), (Some(t0 + 310 * S), Some(300), true, false));
        assert_eq!(e.now_us, t0 + 10 * S);
        // Frenzy on it: enraged. Something else on it isn't.
        m.feed(t0 + 310 * S, crate::buffs::OPCODE_BUFF_APPLY, &applied(10_000_002));
        assert!(!m.target().unwrap().enrage.unwrap().enraged);
        m.feed(t0 + 310 * S, crate::buffs::OPCODE_BUFF_APPLY, &applied(10_000_008));
        assert!(m.target().unwrap().enrage.unwrap().enraged);
    }

    #[test]
    fn a_wipe_hides_it_from_the_target_frame_but_the_fight_keeps_it() {
        let mut m = meter_targeting_boss();
        let t0 = PC_MS * 1000;
        m.feed(t0 + 10 * S, OPCODE_COMBAT_STATE, &combat(true, Some(PC_MS + AHEAD_MS + 250_000)));
        assert!(m.target().unwrap().berserk_us.is_some());
        m.feed(t0 + 20 * S, crate::protocol::OPCODE_DAMAGE, &hit(5000));
        // Out of combat: a wipe. Nothing shows on the target frame.
        m.feed(t0 + 200 * S, OPCODE_COMBAT_STATE, &combat(false, None));
        let t = m.target().unwrap();
        assert_eq!((t.berserk_us, t.enrage), (None, None));
        // The fight keeps its pull's time: did we wipe to the enrage?
        let fight = m.snapshot().encounter.unwrap();
        assert_eq!((fight.active, fight.berserk_us, fight.berserk_corrected), (false, Some(t0 + 250 * S), true));
        let saved: Vec<_> = m.take_finished().into_iter().map(|f| (f.view.end, f.view.berserk_us)).collect();
        assert_eq!(saved, [(Some(crate::meter::FightEnd::Wipe), Some(t0 + 250 * S))]);
        // Pulled again: the new time replaces the old.
        m.feed(t0 + 230 * S, OPCODE_COMBAT_STATE, &combat(true, Some(PC_MS + AHEAD_MS + 470_000)));
        let t = m.target().unwrap();
        assert_eq!(t.berserk_us, Some(t0 + 470 * S));
        assert_eq!(t.enrage.and_then(|e| e.limit_s), Some(240));
    }

    /// `0x3804`: someone hits the boss for `dmg`.
    fn hit(dmg: u64) -> Vec<u8> {
        let mut p = encode_varint(BOSS);
        p.extend(0x04u16.to_le_bytes());
        p.extend(encode_varint(3199));
        p.extend(18_010_340u32.to_le_bytes());
        p.extend(1u16.to_le_bytes());
        p.extend(0u32.to_le_bytes());
        p.extend(1u32.to_le_bytes());
        p.extend(encode_varint(0));
        p.extend(encode_varint(dmg));
        p.extend(1u16.to_le_bytes());
        p
    }

    #[test]
    fn hit_before_its_time_comes_it_is_in_a_fight_with_no_time_yet() {
        let mut m = meter_targeting_boss();
        let t0 = PC_MS * 1000;
        // Not fought yet: nothing.
        assert_eq!(m.target().unwrap().enrage, None);
        // The first hits come about 6.5 s before the into-combat message with the time:
        // in a fight, no time yet (the app shows its catalog's limit here).
        m.feed(t0 + 3 * S, crate::protocol::OPCODE_DAMAGE, &hit(5000));
        let e = m.target().unwrap().enrage.unwrap();
        assert_eq!((e.at_us, e.limit_s, e.enraged, e.since_us), (None, None, false, t0 + 3 * S));
        m.feed(t0 + 9 * S, OPCODE_COMBAT_STATE, &combat(true, Some(PC_MS + AHEAD_MS + 309_000)));
        assert_eq!(m.target().unwrap().enrage.and_then(|e| e.at_us), Some(t0 + 309 * S));
    }

    /// `0x8d00`: the boss's HP.
    fn hp(hp: u64) -> Vec<u8> {
        let mut p = encode_varint(BOSS);
        p.extend([0x02, 1, 0]);
        p.extend(hp.to_le_bytes());
        p
    }

    #[test]
    fn its_pull_is_seen_only_when_it_was_at_full_health_as_its_fight_began() {
        let t0 = PC_MS * 1000;
        let seen = |m: &Meter| m.target().unwrap().enrage.unwrap().pull_seen;
        // The test boss's spawn has it at 76,643 of 119,700 HP: a fight under way when it
        // came into view. Its pull wasn't seen.
        let mut m = meter_targeting_boss();
        m.feed(t0 + 3 * S, crate::protocol::OPCODE_DAMAGE, &hit(5000));
        assert!(!seen(&m));
        // Back to full (a reset) and hit again later, in a new fight: seen, the HP the hit
        // took coming at the same time as the hit.
        m.feed(t0 + 100 * S, crate::hp::OPCODE_HP, &hp(119_700));
        m.feed(t0 + 200 * S, crate::protocol::OPCODE_DAMAGE, &hit(5000));
        m.feed(t0 + 200 * S, crate::hp::OPCODE_HP, &hp(119_700 - 22_500));
        assert!(seen(&m));
        // A meter that never saw it spawn has no max to tell full by: the first HP it sees
        // would be the highest. Not seen.
        let mut m = Meter::default();
        m.set_boss_types([2_400_002]);
        m.feed(t0, OPCODE_YOUR_TARGET, &[0, 0, 0, 0xff, 0x85, 0x01]);
        m.feed(t0, crate::hp::OPCODE_HP, &hp(50_000));
        m.feed(t0 + 3 * S, crate::protocol::OPCODE_DAMAGE, &hit(5000));
        assert_eq!(m.target().unwrap().enrage.map(|e| e.pull_seen), Some(false));
    }

    #[test]
    fn a_fight_says_its_time_is_on_the_pcs_clock_and_one_saved_before_doesnt() {
        let mut m = meter_targeting_boss();
        let t0 = PC_MS * 1000;
        m.feed(t0 + 3 * S, crate::protocol::OPCODE_DAMAGE, &hit(5000));
        m.feed(t0 + 9 * S, OPCODE_COMBAT_STATE, &combat(true, Some(PC_MS + AHEAD_MS + 309_000)));
        let view = m.snapshot().encounter.unwrap();
        assert_eq!((view.berserk_us, view.berserk_corrected), (Some(t0 + 309 * S), true));
        // A fight saved by v0.58.0 has no such field: it reads, its time the server's.
        let mut old = serde_json::to_value(&view).unwrap();
        old.as_object_mut().unwrap().remove("berserk_corrected");
        let old: crate::meter::EncounterView = serde_json::from_value(old).unwrap();
        assert_eq!((old.berserk_us, old.berserk_corrected), (Some(t0 + 309 * S), false));
    }
}
