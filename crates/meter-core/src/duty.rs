//! The Duty Mission board (Journal > Duty): the offers a character can take today, and the
//! game's daily reset at 07:00 UTC.
//!
//! The game sends the board (`0x8d1c`) at login and on every connection to a map server
//! (each zone change):
//!
//! ```text
//! u32 a, u32 b                         unknown (see below)
//! varint n                             missions on the board (15 or 19 in our recordings)
//! n × mission:
//!   u32 slot                           the board's numbering, rising per character
//!   u32 mission                        2302011-2302166 (no names in our game data)
//!   u64 seq                            0, or a small number when the state is 4
//!   u8 state                           1, or 4
//!   u8 k                               rewards (always 5)
//!   k × (u32 item, varint count, u8 0, u64 weight)
//!                                      weights 100, 50, 33, 25 and 10 million, in order
//! u64 refreshed (ms since 1970), u8 0, u64 refreshed again
//! ```
//!
//! Every one of the 43 boards in our recordings (nine sessions, 2026-10-04 to 2026-12-18)
//! reads to its last byte this way, and every refresh stamp is exactly 07:00:00.000 UTC,
//! the game's daily reset. A board keeps its stamp until the game draws new offers: one
//! character's board kept the same 15 offers and the 2026-10-18 stamp in every login up to
//! 2026-12-18. What the header and state 4 mean isn't known: the header was 0, 0 in 42
//! boards and 4, 5 in one, which had five missions in state 4 (the five that login's quest
//! log held, so state 4 may be "accepted" rather than "done"). So the meter reads the
//! stamp and keeps the rest raw, and counts nothing done from it; the checklist's Duty
//! Missions are ticked by hand.
//!
//! Whose board it is: like the ticket list, it comes 3.8 to 8.7 s before the self spawn
//! (`0x3633`) of the character it belongs to (43 of 43), so on a character switch it comes
//! while the meter still knows you as the character before (2026-10-24, four times). A
//! board waits here for the next self spawn and goes to whoever spawned.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::entities::OPCODE_SELF_SPAWN;
use crate::protocol::read_varint;
use crate::tickets::SPAWN_WAIT_US;

/// The Duty Mission board: see the module's notes.
pub const OPCODE_DUTY_BOARD: u16 = 0x8d1c;
/// Duty Missions a day (guides: per server, one character's worth).
pub const DUTY_MAX: u32 = 5;
pub const DAY_MS: u64 = 24 * 3_600_000;
/// The daily reset's time of day: 07:00 UTC (16:00 in Korea).
pub const DAILY_RESET_MS: u64 = 7 * 3_600_000;
/// Boards kept until taken (the app takes them every second).
const BOARDS_KEPT: usize = 8;

/// The latest daily reset (07:00 UTC) at or before `now_ms`.
pub fn last_daily_reset(now_ms: u64) -> u64 {
    if now_ms < DAILY_RESET_MS {
        return 0;
    }
    DAILY_RESET_MS + (now_ms - DAILY_RESET_MS) / DAY_MS * DAY_MS
}

/// One of a mission's rewards: the item, how many, and its weight (100 million down to
/// 10 million; a chance or a tier, not known).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DutyReward {
    pub item: u32,
    pub count: u64,
    pub weight: u64,
}

/// A mission on the board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DutyMission {
    pub slot: u32,
    pub mission: u32,
    /// 0 unless the state is 4.
    pub seq: u64,
    /// 1, or 4 (taken? done? not known).
    pub state: u8,
    pub rewards: Vec<DutyReward>,
}

/// A character's Duty board, as the game sent it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DutyBoard {
    /// The two u32 before the missions, raw (0, 0 or 4, 5 so far: not known).
    pub head: (u32, u32),
    pub missions: Vec<DutyMission>,
    /// When the game last drew the board's offers (a 07:00 UTC reset), ms since 1970.
    pub refreshed_ms: u64,
}

fn u32_at(p: &[u8], i: &mut usize) -> Option<u32> {
    let v = u32::from_le_bytes(p.get(*i..*i + 4)?.try_into().ok()?);
    *i += 4;
    Some(v)
}

fn u64_at(p: &[u8], i: &mut usize) -> Option<u64> {
    let v = u64::from_le_bytes(p.get(*i..*i + 8)?.try_into().ok()?);
    *i += 8;
    Some(v)
}

fn u8_at(p: &[u8], i: &mut usize) -> Option<u8> {
    let v = *p.get(*i)?;
    *i += 1;
    Some(v)
}

/// The board, only when the message reads exactly to its end and its two refresh stamps
/// agree: a board laid out otherwise (after a patch, say) is left unread, not misread.
pub fn parse_duty_board(p: &[u8]) -> Option<DutyBoard> {
    let mut i = 0;
    let head = (u32_at(p, &mut i)?, u32_at(p, &mut i)?);
    let n = read_varint(p, &mut i)?;
    let mut missions = Vec::new();
    for _ in 0..n.min(256) {
        let (slot, mission, seq) = (u32_at(p, &mut i)?, u32_at(p, &mut i)?, u64_at(p, &mut i)?);
        let (state, k) = (u8_at(p, &mut i)?, u8_at(p, &mut i)?);
        let mut rewards = Vec::new();
        for _ in 0..k {
            let item = u32_at(p, &mut i)?;
            let count = read_varint(p, &mut i)?;
            u8_at(p, &mut i)?;
            let weight = u64_at(p, &mut i)?;
            rewards.push(DutyReward { item, count, weight });
        }
        missions.push(DutyMission { slot, mission, seq, state, rewards });
    }
    if n > 256 {
        return None;
    }
    let refreshed_ms = u64_at(p, &mut i)?;
    u8_at(p, &mut i)?;
    let again = u64_at(p, &mut i)?;
    (i == p.len() && again == refreshed_ms).then_some(DutyBoard { head, missions, refreshed_ms })
}

/// A board and whose it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnedBoard {
    /// The character that spawned after it (None when the meter didn't know your name).
    pub owner: Option<String>,
    pub board: DutyBoard,
    /// When it was sent (capture µs).
    pub at_us: u64,
}

/// Holds each board until the self spawn that says whose it is; see the module's notes.
#[derive(Debug, Default)]
pub struct DutyTracker {
    held: Option<(u64, DutyBoard)>,
    ready: VecDeque<OwnedBoard>,
}

impl DutyTracker {
    /// Takes one message; `me` is who the meter knows you as after it.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, p: &[u8], me: Option<&str>) {
        // One no spawn followed is dropped: whose it was can't be known, and the next zone
        // change sends it again.
        if self.held.as_ref().is_some_and(|(at, _)| ts_us.saturating_sub(*at) >= SPAWN_WAIT_US) {
            self.held = None;
        }
        match opcode {
            OPCODE_DUTY_BOARD => {
                if let Some(board) = parse_duty_board(p) {
                    self.held = Some((ts_us, board));
                }
            }
            OPCODE_SELF_SPAWN => {
                if let Some((at_us, board)) = self.held.take() {
                    self.ready.push_back(OwnedBoard { owner: me.map(str::to_string), board, at_us });
                    if self.ready.len() > BOARDS_KEPT {
                        self.ready.pop_front();
                    }
                }
            }
            _ => {}
        }
    }

    /// The boards whose owner is known, oldest first.
    pub fn take(&mut self) -> Vec<OwnedBoard> {
        self.ready.drain(..).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: u64 = 1_000_000;
    /// 2026-12-11 07:00:00.000 UTC.
    const DEC_11_RESET: u64 = 1_796_972_400_000;

    /// A made-up board: two missions, the second in state 4, each with `k` rewards.
    fn board(head: (u32, u32), stamps: (u64, u64)) -> Vec<u8> {
        let mut p = Vec::new();
        p.extend(head.0.to_le_bytes());
        p.extend(head.1.to_le_bytes());
        p.push(2);
        for (slot, mission, seq, state) in [(16u32, 2_302_011u32, 0u64, 1u8), (17, 2_302_100, 370, 4)] {
            p.extend(slot.to_le_bytes());
            p.extend(mission.to_le_bytes());
            p.extend(seq.to_le_bytes());
            p.extend([state, 2]);
            for (item, count, weight) in [(930_100_001u32, 300u16, 100_000_000u64), (630_900_003, 1, 50_000_000)] {
                p.extend(item.to_le_bytes());
                // 300 as a varint is two bytes.
                if count >= 0x80 {
                    p.extend([(count & 0x7f) as u8 | 0x80, (count >> 7) as u8]);
                } else {
                    p.push(count as u8);
                }
                p.push(0);
                p.extend(weight.to_le_bytes());
            }
        }
        p.extend(stamps.0.to_le_bytes());
        p.push(0);
        p.extend(stamps.1.to_le_bytes());
        p
    }

    #[test]
    fn a_board_reads_to_its_end() {
        let b = parse_duty_board(&board((4, 5), (DEC_11_RESET, DEC_11_RESET))).unwrap();
        assert_eq!(b.head, (4, 5));
        assert_eq!(b.refreshed_ms, DEC_11_RESET);
        let states: Vec<(u32, u64, u8)> = b.missions.iter().map(|m| (m.mission, m.seq, m.state)).collect();
        assert_eq!(states, [(2_302_011, 0, 1), (2_302_100, 370, 4)]);
        assert_eq!(b.missions[0].rewards[0], DutyReward { item: 930_100_001, count: 300, weight: 100_000_000 });
        assert_eq!(b.missions[1].rewards.len(), 2);
    }

    #[test]
    fn a_board_that_doesnt_read_exactly_is_left_unread() {
        let good = board((0, 0), (DEC_11_RESET, DEC_11_RESET));
        let mut longer = good.clone();
        longer.push(0);
        assert_eq!(parse_duty_board(&longer), None, "one byte too many");
        assert_eq!(parse_duty_board(&good[..good.len() - 1]), None, "one byte too few");
        assert_eq!(parse_duty_board(&board((0, 0), (DEC_11_RESET, DEC_11_RESET + DAY_MS))), None, "the stamps differ");
        assert_eq!(parse_duty_board(&[]), None);
    }

    #[test]
    fn the_day_starts_at_seven_utc() {
        assert_eq!(DEC_11_RESET % DAY_MS, DAILY_RESET_MS);
        assert_eq!(last_daily_reset(DEC_11_RESET), DEC_11_RESET);
        assert_eq!(last_daily_reset(DEC_11_RESET - 1), DEC_11_RESET - DAY_MS, "06:59:59.999 is still the day before");
        assert_eq!(last_daily_reset(DEC_11_RESET + DAY_MS - 1), DEC_11_RESET);
        assert_eq!(last_daily_reset(0), 0);
    }

    #[test]
    fn a_board_goes_to_the_character_that_spawns_after_it() {
        let mut t = DutyTracker::default();
        let p = board((0, 0), (DEC_11_RESET, DEC_11_RESET));
        // A character switch: the alt's board comes while you're still the main.
        t.feed(10 * S, OPCODE_DUTY_BOARD, &p, Some("Testchanter"));
        assert!(t.take().is_empty(), "not known whose yet");
        t.feed(17 * S, OPCODE_SELF_SPAWN, &[], Some("Testgladiator"));
        let got = t.take();
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].owner.as_deref(), got[0].at_us), (Some("Testgladiator"), 10 * S));

        // One no spawn follows within the wait is dropped, not given to whoever you are.
        t.feed(100 * S, OPCODE_DUTY_BOARD, &p, Some("Testgladiator"));
        t.feed(100 * S + SPAWN_WAIT_US, OPCODE_SELF_SPAWN, &[], Some("Testgladiator"));
        assert!(t.take().is_empty());
        // A spawn with no board before it gives nothing.
        t.feed(900 * S, OPCODE_SELF_SPAWN, &[], Some("Testgladiator"));
        assert!(t.take().is_empty());
    }

    #[test]
    fn the_meter_hands_a_board_over_once_its_owner_spawns() {
        // A self spawn: varint ID (100), 5 bytes, the name.
        let spawn = |name: &str| {
            let mut p = vec![100, 0, 0, 0, 0, 0, name.len() as u8];
            p.extend(name.as_bytes());
            p
        };
        let mut m = crate::meter::Meter::default();
        m.feed(0, OPCODE_SELF_SPAWN, &spawn("Testchanter"));
        m.feed(30 * S, OPCODE_DUTY_BOARD, &board((0, 0), (DEC_11_RESET, DEC_11_RESET)));
        assert!(m.take_contents().duty.is_empty(), "not known whose yet");
        m.feed(37 * S, OPCODE_SELF_SPAWN, &spawn("Testgladiator"));
        let c = m.take_contents();
        assert_eq!(c.duty.len(), 1);
        assert_eq!((c.duty[0].owner.as_deref(), c.duty[0].board.refreshed_ms), (Some("Testgladiator"), DEC_11_RESET));
        assert!(m.take_contents().duty.is_empty(), "taken once");
    }
}
