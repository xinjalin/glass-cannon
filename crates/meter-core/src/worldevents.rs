//! World events the game announces: the Dimensional Invasion's entry and fight, the
//! events at the top of the hour, and Season 2's newer ones. The game says when each
//! opens, what state it's in and until when; it doesn't name them, and it never says
//! one is coming before it opens.
//!
//! `0x6001`, one event changed:
//!
//! ```text
//! u8 3, varint event, u8 state, u64 cycle, u64 from, u64 to
//!     on: state 1 while its entry is open, 2 while it runs; the cycle's start, and the
//!     state's start and end (ms since 1970, the server's clock)
//! u8 0, varint event, u8 0, u64 4102412400000
//!     over (the time is 2100-01-01 00:00 in Korea: never)
//! ```
//!
//! `0x6000`, every event on now, sent on each new connection (world and instance
//! servers alike): `u8 n`, then `n` of the "on" shape above. `00` when none is on.
//!
//! Every one of the 326 `0x6001` (221 on, 105 over) and 43 `0x6000` in our recordings (29
//! sessions, 2026-10-18 to 2026-12-18; docs/protocol.md has the details) reads to its last
//! byte in these shapes. The invasions are events 220101, 220201 and 220301: entry
//! (state 1) opens at hh:29:59 to hh:30:01 for exactly 180 s, then the fight (state 2) for
//! 600 s, and it's over at hh:43, as the guides have it (every hour at :30, three minutes
//! to enter, ten to fight). 220301 is Incursion of the Spirits: twice during it the player
//! went to its map (510028) and fought its spirits and its boss, Grandios. Which of the
//! other two is Beritra Air Raid and which Accursed Sword isn't known (nobody entered one
//! in a recording), so they're left unnamed. An invasion came in 6 of the 10 hours at :30
//! those sessions cover; the other 4 had none, while the player was out in the open world
//! or in a dungeon. Whether no invasion opened then for that side or the game didn't say
//! isn't known, so nothing here (or in the app) says there is none.
//!
//! The others: 210101 to 211301 at the top of the hour (180 s, then 150 to 312 s), most
//! likely the Shugo Festival's kinds, and 300002 at :10 and :40 since Season 2 (180 s,
//! then 1200 s): neither named.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::protocol::read_varint;

/// Every event on now (see the module's notes).
pub const OPCODE_EVENTS_NOW: u16 = 0x6000;
/// One event opened, changed state, or is over.
pub const OPCODE_EVENT_STATE: u16 = 0x6001;
/// An "over" message's time: 2100-01-01 00:00 in Korea (UTC+9), in all 105 of ours.
pub const NEVER_MS: u64 = 4_102_412_400_000;
/// Times outside this are not times: 2024-01-01 up to (not at) the "never" above.
const PLAUSIBLE_MS: std::ops::Range<u64> = 1_704_067_200_000..NEVER_MS;
/// The Dimensional Invasions' event numbers.
pub const INVASIONS: std::ops::RangeInclusive<u32> = 220_000..=229_999;
/// An event whose time ran out this long before the newest change is dropped: its
/// "over" was missed (a connection closed first).
const STALE_MS: u64 = 3_600_000;
/// More than any message has held (9).
const MOST: usize = 64;

/// The event's entry is open.
pub const STATE_ENTRY: u8 = 1;
/// It's under way: the entry has closed.
pub const STATE_RUNNING: u8 = 2;

/// An event that's on, as the game last said.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldEvent {
    pub id: u32,
    /// [`STATE_ENTRY`] or [`STATE_RUNNING`] (no other has come).
    pub state: u8,
    /// When this time round began (its entry opening), ms since 1970 (server clock).
    pub cycle_ms: u64,
    /// When the state began and ends.
    pub from_ms: u64,
    pub to_ms: u64,
}

/// What a `0x6001` says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventChange {
    On(WorldEvent),
    Off(u32),
}

fn u8_at(p: &[u8], i: &mut usize) -> Option<u8> {
    let v = *p.get(*i)?;
    *i += 1;
    Some(v)
}

fn u64_at(p: &[u8], i: &mut usize) -> Option<u64> {
    let v = u64::from_le_bytes(p.get(*i..*i + 8)?.try_into().ok()?);
    *i += 8;
    Some(v)
}

fn id_at(p: &[u8], i: &mut usize) -> Option<u32> {
    u32::try_from(read_varint(p, i)?).ok()
}

/// An "on" entry from its event number on (the kind byte read): its times must be times,
/// in order.
fn on_at(p: &[u8], i: &mut usize) -> Option<WorldEvent> {
    let id = id_at(p, i)?;
    let state = u8_at(p, i)?;
    let (cycle_ms, from_ms, to_ms) = (u64_at(p, i)?, u64_at(p, i)?, u64_at(p, i)?);
    let times = [cycle_ms, from_ms, to_ms].iter().all(|t| PLAUSIBLE_MS.contains(t)) && cycle_ms <= from_ms && from_ms <= to_ms;
    (state != 0 && times).then_some(WorldEvent { id, state, cycle_ms, from_ms, to_ms })
}

/// One event's change, only when the message reads exactly to its end in one of the two
/// shapes: one laid out otherwise (after a patch, say) is left unread, not misread.
pub fn parse_event_state(p: &[u8]) -> Option<EventChange> {
    let mut i = 0;
    let change = match u8_at(p, &mut i)? {
        3 => EventChange::On(on_at(p, &mut i)?),
        0 => {
            let id = id_at(p, &mut i)?;
            let ok = u8_at(p, &mut i)? == 0 && u64_at(p, &mut i)? == NEVER_MS;
            ok.then_some(EventChange::Off(id))?
        }
        _ => return None,
    };
    (i == p.len()).then_some(change)
}

/// Every event on now, only when the message reads exactly to its end.
pub fn parse_events_now(p: &[u8]) -> Option<Vec<WorldEvent>> {
    let mut i = 0;
    let n = usize::from(u8_at(p, &mut i)?);
    if n > MOST {
        return None;
    }
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        if u8_at(p, &mut i)? != 3 {
            return None;
        }
        out.push(on_at(p, &mut i)?);
    }
    (i == p.len()).then_some(out)
}

/// A Dimensional Invasion's event.
pub fn is_invasion(id: u32) -> bool {
    INVASIONS.contains(&id)
}

/// Which invasion an event is, as the game data's place (places.json): only the one a
/// recording proves. 220101 and 220201 are Beritra Air Raid and Accursed Sword in some
/// order nobody has seen, so they're not named.
pub fn invasion_place(id: u32) -> Option<&'static str> {
    match id {
        220_301 => Some("Invasion_IncursionoftheSpirits"),
        _ => None,
    }
}

/// The events on now, kept from the game's messages: a `0x6000` replaces them all, a
/// `0x6001` adds, changes or ends one.
#[derive(Debug, Default)]
pub struct WorldEvents {
    on: BTreeMap<u32, WorldEvent>,
}

impl WorldEvents {
    pub fn feed(&mut self, opcode: u16, p: &[u8]) {
        match opcode {
            OPCODE_EVENTS_NOW => {
                if let Some(list) = parse_events_now(p) {
                    self.on = list.into_iter().map(|e| (e.id, e)).collect();
                }
            }
            OPCODE_EVENT_STATE => match parse_event_state(p) {
                Some(EventChange::On(e)) => {
                    self.on.retain(|_, x| x.to_ms + STALE_MS >= e.from_ms);
                    self.on.insert(e.id, e);
                }
                Some(EventChange::Off(id)) => {
                    self.on.remove(&id);
                }
                None => {}
            },
            _ => {}
        }
    }

    /// The events on, as last said, by event number. Their times are the server's: one
    /// whose time has run out may still be here (the game's next word on it was missed).
    pub fn list(&self) -> Vec<WorldEvent> {
        self.on.values().copied().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 2026-10-23 15:29:59.500 UTC, a made-up entry opening at an invasion's time.
    const OPENS: u64 = 1_792_769_399_500;

    fn varint(mut v: u64, out: &mut Vec<u8>) {
        loop {
            let b = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                out.push(b);
                return;
            }
            out.push(b | 0x80);
        }
    }

    fn on(id: u32, state: u8, cycle: u64, from: u64, to: u64) -> Vec<u8> {
        let mut p = vec![3];
        varint(id.into(), &mut p);
        p.push(state);
        for t in [cycle, from, to] {
            p.extend(t.to_le_bytes());
        }
        p
    }

    fn off(id: u32) -> Vec<u8> {
        let mut p = vec![0];
        varint(id.into(), &mut p);
        p.push(0);
        p.extend(NEVER_MS.to_le_bytes());
        p
    }

    fn now_list(events: &[Vec<u8>]) -> Vec<u8> {
        let mut p = vec![events.len() as u8];
        for e in events {
            p.extend(e);
        }
        p
    }

    #[test]
    fn an_event_opening_running_and_over_reads() {
        let entry = on(220_301, 1, OPENS, OPENS, OPENS + 180_000);
        // 220301 as a varint is three bytes, as in the recordings' `8d b9 0d`.
        assert_eq!(&entry[..5], &[3, 0x8d, 0xb9, 0x0d, 1]);
        assert_eq!(entry.len(), 1 + 3 + 1 + 24);
        let e = WorldEvent { id: 220_301, state: STATE_ENTRY, cycle_ms: OPENS, from_ms: OPENS, to_ms: OPENS + 180_000 };
        assert_eq!(parse_event_state(&entry), Some(EventChange::On(e)));
        let running = on(220_301, 2, OPENS, OPENS + 180_000, OPENS + 780_000);
        let Some(EventChange::On(r)) = parse_event_state(&running) else { panic!("running") };
        assert_eq!((r.state, r.cycle_ms, r.to_ms - r.from_ms), (STATE_RUNNING, OPENS, 600_000));
        assert_eq!(parse_event_state(&off(220_301)), Some(EventChange::Off(220_301)));
    }

    #[test]
    fn a_message_laid_out_otherwise_is_left_unread() {
        let entry = on(220_101, 1, OPENS, OPENS, OPENS + 180_000);
        let mut long = entry.clone();
        long.push(0);
        assert_eq!(parse_event_state(&long), None, "a byte left over");
        assert_eq!(parse_event_state(&entry[..entry.len() - 1]), None, "a byte short");
        assert_eq!(parse_event_state(&[]), None);
        let mut kind = entry.clone();
        kind[0] = 2;
        assert_eq!(parse_event_state(&kind), None, "a kind not seen");
        // Times that aren't (zero, past 2100, out of order), and a state of 0.
        assert_eq!(parse_event_state(&on(220_101, 1, 0, OPENS, OPENS + 1)), None);
        assert_eq!(parse_event_state(&on(220_101, 1, OPENS, OPENS, NEVER_MS)), None);
        assert_eq!(parse_event_state(&on(220_101, 1, OPENS, OPENS + 5, OPENS)), None);
        assert_eq!(parse_event_state(&on(220_101, 1, OPENS + 5, OPENS, OPENS + 9)), None);
        assert_eq!(parse_event_state(&on(220_101, 0, OPENS, OPENS, OPENS + 9)), None);
        // An "over" must carry the 2100 time.
        let mut over = off(220_101);
        let last = over.len() - 1;
        over[last] ^= 1;
        assert_eq!(parse_event_state(&over), None);
        // An event number past u32.
        let mut big = vec![0];
        varint(u64::from(u32::MAX) + 1, &mut big);
        big.push(0);
        big.extend(NEVER_MS.to_le_bytes());
        assert_eq!(parse_event_state(&big), None);
    }

    #[test]
    fn the_events_on_now_read_none_one_or_nine() {
        assert_eq!(parse_events_now(&[0]), Some(vec![]));
        let one = now_list(&[on(211_001, 2, OPENS, OPENS + 180_000, OPENS + 330_000)]);
        assert_eq!(parse_events_now(&one).map(|l| (l.len(), l[0].id, l[0].state)), Some((1, 211_001, 2)));
        let nine: Vec<Vec<u8>> = (0..9).map(|k| on(210_101 + 100 * k, 1, OPENS, OPENS, OPENS + 180_000)).collect();
        let list = parse_events_now(&now_list(&nine)).expect("nine");
        assert_eq!((list.len(), list[8].id), (9, 210_901));
        // Short, long, a count with too few, an "over" inside: unread.
        assert_eq!(parse_events_now(&one[..one.len() - 1]), None);
        let mut long = one.clone();
        long.push(7);
        assert_eq!(parse_events_now(&long), None);
        let mut more = one.clone();
        more[0] = 2;
        assert_eq!(parse_events_now(&more), None);
        assert_eq!(parse_events_now(&now_list(&[off(211_001)])), None);
        assert_eq!(parse_events_now(&[]), None);
    }

    #[test]
    fn only_the_proven_invasion_is_named() {
        assert_eq!(invasion_place(220_301), Some("Invasion_IncursionoftheSpirits"));
        assert_eq!((invasion_place(220_101), invasion_place(220_201)), (None, None));
        assert!(is_invasion(220_101) && is_invasion(220_301));
        assert!(!is_invasion(211_001) && !is_invasion(300_002));
    }

    #[test]
    fn the_list_follows_the_messages() {
        let mut w = WorldEvents::default();
        let festival = on(211_001, 1, OPENS - 1_799_000, OPENS - 1_799_000, OPENS - 1_619_000);
        w.feed(OPCODE_EVENTS_NOW, &now_list(&[festival]));
        assert_eq!(w.list().iter().map(|e| e.id).collect::<Vec<_>>(), [211_001]);
        // The invasion opens, then its entry closes.
        w.feed(OPCODE_EVENT_STATE, &on(220_301, 1, OPENS, OPENS, OPENS + 180_000));
        assert_eq!(w.list().iter().map(|e| (e.id, e.state)).collect::<Vec<_>>(), [(211_001, 1), (220_301, 1)]);
        w.feed(OPCODE_EVENT_STATE, &on(220_301, 2, OPENS, OPENS + 180_000, OPENS + 780_000));
        assert_eq!(w.list().iter().map(|e| (e.id, e.state)).collect::<Vec<_>>(), [(211_001, 1), (220_301, 2)]);
        // Two hours on, the festival's "over" was missed (a connection closed first): it goes.
        let later = OPENS + 7_200_000;
        w.feed(OPCODE_EVENT_STATE, &on(220_301, 1, later, later, later + 180_000));
        assert_eq!(w.list().iter().map(|e| (e.id, e.state)).collect::<Vec<_>>(), [(220_301, 1)]);
        w.feed(OPCODE_EVENT_STATE, &off(220_301));
        assert!(w.list().is_empty());
        // A message not read changes nothing; a new connection's list replaces what was.
        w.feed(OPCODE_EVENT_STATE, &on(220_301, 1, OPENS, OPENS, OPENS + 180_000));
        w.feed(OPCODE_EVENTS_NOW, &[1, 3]);
        assert_eq!(w.list().len(), 1);
        w.feed(OPCODE_EVENTS_NOW, &[0]);
        assert!(w.list().is_empty());
    }

    /// The counts from "Every one of the" to "sessions" (in this module's notes and in
    /// protocol.md).
    fn counts_told(text: &str) -> Vec<u32> {
        let from = text.find("Every one of the ").expect("the evidence line") + "Every one of the ".len();
        let line = text[from..].split("sessions").next().unwrap();
        line.split(|c: char| !c.is_ascii_digit() && c != 'x').filter_map(|w| w.parse().ok()).collect()
    }

    #[test]
    fn the_notes_and_protocol_md_count_the_same_messages() {
        let notes = include_str!("worldevents.rs");
        let doc = include_str!("../../../docs/protocol.md");
        let doc = &doc[doc.find("### World events").unwrap()..];
        assert_eq!(counts_told(notes), [326, 221, 105, 43, 29]);
        assert_eq!(counts_told(notes), counts_told(doc));
    }
}
