//! Whose content tickets a list is, and where each ticket was spent.
//!
//! The game sends the whole list (`0x610b`) at login and on every connection to a map
//! server (each zone change), and an update (`0x610c`) as a ticket changes. A list comes
//! before the spawn of the character it belongs to (`0x3633`): 7.5 s before at a login
//! (2026-12-17), and on a character switch the new character's list came 7.5 s before its
//! spawn, while the meter still knew you as the character before (2026-10-24, twice). The
//! login's catch-up updates come 0.17 s before its list and just after it. So a list, and
//! the updates around it, wait here for the next self spawn and then go to whoever spawned;
//! updates on their own wait [`UPDATE_WAIT_US`] in case a list follows, then go to whoever
//! you are. A list is never handed to whoever you are on a timer: on a character switch
//! that is still the character before until the spawn comes, however long the loading
//! takes. One no spawn follows within [`SPAWN_WAIT_US`] is dropped (whose it was can't be
//! known; the next zone change sends the list again).
//!
//! Each update is logged with the map event you were in (`0x922e` joined and not left):
//! that's what says which content used a ticket. Ticket 1 fell inside
//! `FE_JumpJump_S2_D_MapEvent`, ticket 8 inside `IN_SpiritAttack_01_D_MapEvent`, ticket 80000001 as
//! `Dungeon_Awaken_001_03_Sub_MapEvent` was joined, ticket 4 inside `BossChallenge_MapEvent`.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::contents::{parse_ticket_update, parse_tickets, Ticket, TicketChange, OPCODE_TICKETS, OPCODE_TICKET_UPDATE};
use crate::dungeon::{parse_map_event_join, parse_map_event_leave, OPCODE_MAP_ENTERED, OPCODE_MAP_EVENT_JOIN, OPCODE_MAP_EVENT_LEAVE};
use crate::entities::OPCODE_SELF_SPAWN;

/// How long a list waits for its character's spawn (capture time) before it's dropped.
/// Every list recorded was followed by its spawn 3.8 to 8.7 s later (42 lists); this is
/// for a game closed while loading or a spawn the capture lost, not a slow load.
pub const SPAWN_WAIT_US: u64 = 300_000_000;
/// How long updates on their own wait for a list that may follow them.
pub const UPDATE_WAIT_US: u64 = 2_000_000;
/// Map events kept open at once (a dungeon has two: its main and a sub event).
const EVENTS_KEPT: usize = 8;
/// Batches kept until taken (the app takes them every second; a tool that never does
/// keeps the latest).
const BATCHES_KEPT: usize = 64;

/// A ticket's update, when it came, and the map event you were in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoggedChange {
    pub change: TicketChange,
    /// Capture time, µs since 1970.
    pub at_us: u64,
    /// The game's name of the map event joined last and not left, if any.
    pub map_event: Option<String>,
}

/// One character's tickets, as the game sent them together.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TicketBatch {
    /// Whose they are: the character that spawned after the list, else who you were.
    pub owner: Option<String>,
    /// `tickets` is the whole list (with the updates after it on top), not only the
    /// tickets updated.
    pub full_list: bool,
    pub tickets: Vec<Ticket>,
    pub changes: Vec<LoggedChange>,
    /// When the newest of it came (capture µs).
    pub at_us: u64,
}

#[derive(Debug)]
struct Held {
    batch: TicketBatch,
    /// When the wait began: the list's time, or the first update's.
    since_us: u64,
}

/// Follows the ticket messages; see the module's notes.
#[derive(Debug, Default)]
pub struct TicketTracker {
    /// Map events joined and not left, oldest first.
    events: Vec<(u32, String)>,
    /// The map you're on (`0x4002`): events end with a move to another map.
    map: Option<u32>,
    held: Option<Held>,
    ready: VecDeque<TicketBatch>,
    /// Who you were at the last self spawn.
    spawned: Option<String>,
}

impl TicketTracker {
    /// Takes one message; `me` is who the meter knows you as after it.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, p: &[u8], me: Option<&str>) {
        self.expire(ts_us, me);
        match opcode {
            OPCODE_MAP_ENTERED => {
                let map = p.get(..4).and_then(|b| b.try_into().ok()).map(u32::from_le_bytes);
                // Moving on inside the same map keeps its events (Fire Temple does, mid-run).
                if map.is_some() && map != self.map {
                    self.events.clear();
                }
                self.map = map.or(self.map);
            }
            OPCODE_MAP_EVENT_JOIN => {
                if let Some((id, name)) = parse_map_event_join(p) {
                    self.events.retain(|(e, _)| *e != id);
                    self.events.push((id, name));
                    if self.events.len() > EVENTS_KEPT {
                        self.events.remove(0);
                    }
                }
            }
            OPCODE_MAP_EVENT_LEAVE => {
                if let Some(id) = parse_map_event_leave(p) {
                    self.events.retain(|(e, _)| *e != id);
                }
            }
            OPCODE_TICKETS => {
                if let Some(list) = parse_tickets(p) {
                    let held = self.held.get_or_insert(Held { batch: TicketBatch::default(), since_us: ts_us });
                    // The newest list is the whole truth: updates before it are in it.
                    held.batch.full_list = true;
                    held.batch.tickets = list;
                    held.batch.at_us = ts_us;
                    held.since_us = ts_us;
                }
            }
            OPCODE_TICKET_UPDATE => {
                if let Some(change) = parse_ticket_update(p) {
                    let map_event = self.events.last().map(|(_, name)| name.clone());
                    let held = self.held.get_or_insert(Held { batch: TicketBatch::default(), since_us: ts_us });
                    held.batch.tickets.retain(|t| t.id != change.ticket.id);
                    held.batch.tickets.push(change.ticket);
                    held.batch.changes.push(LoggedChange { change, at_us: ts_us, map_event });
                    held.batch.at_us = ts_us;
                }
            }
            OPCODE_SELF_SPAWN => {
                if let Some(held) = self.held.take() {
                    // A list is the spawning character's; updates alone were whoever
                    // spawned before (the zone changes in between are the same character).
                    let owner = if held.batch.full_list { me } else { self.spawned.as_deref().or(me) };
                    let owner = owner.map(str::to_string);
                    self.release(held.batch, owner);
                }
                self.spawned = me.map(str::to_string);
            }
            _ => {}
        }
    }

    /// Lets go of what waited too long: updates alone to whoever you are now, a list (and
    /// the updates with it) nowhere, as giving it to you could give an alt's tickets to the
    /// character before.
    fn expire(&mut self, now_us: u64, me: Option<&str>) {
        let due = self.held.as_ref().is_some_and(|h| {
            let wait = if h.batch.full_list { SPAWN_WAIT_US } else { UPDATE_WAIT_US };
            now_us.saturating_sub(h.since_us) >= wait
        });
        if due {
            let held = self.held.take().expect("checked");
            if !held.batch.full_list {
                self.release(held.batch, me.map(str::to_string));
            }
        }
    }

    fn release(&mut self, mut batch: TicketBatch, owner: Option<String>) {
        batch.owner = owner;
        self.ready.push_back(batch);
        if self.ready.len() > BATCHES_KEPT {
            self.ready.pop_front();
        }
    }

    /// The oldest batch ready (one at a time, as each can be another character's), after
    /// letting go of what waited too long by `now_us`.
    pub fn take(&mut self, now_us: u64, me: Option<&str>) -> Option<TicketBatch> {
        self.expire(now_us, me);
        self.ready.pop_front()
    }

    /// The map event you're in now (its game name), if any.
    pub fn map_event(&self) -> Option<&str> {
        self.events.last().map(|(_, name)| name.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contents::{ODYLE_ENERGY, REASON_SPENT};

    const S: u64 = 1_000_000;

    /// A list of two tickets: Odyle energy (basic, charged) and ticket 8 (count).
    fn list(odyle: (u8, u8), eight: u8) -> Vec<u8> {
        let mut p = vec![2, 0x0c];
        p.extend(ODYLE_ENERGY.to_le_bytes());
        p.extend([odyle.0, odyle.1]);
        p.push(0x04);
        p.extend(8u32.to_le_bytes());
        p.push(eight);
        p
    }

    fn spent(id: u32, left: u8) -> Vec<u8> {
        let mut p = vec![0, 0x04];
        p.extend(id.to_le_bytes());
        p.extend([left, REASON_SPENT]);
        p
    }

    fn join(id: u32, name: &str) -> Vec<u8> {
        let mut p = id.to_le_bytes().to_vec();
        p.push(name.len() as u8);
        p.extend(name.as_bytes());
        p.extend([2, 1, 1]);
        p
    }

    #[test]
    fn a_list_belongs_to_the_character_that_spawns_after_it() {
        // A character switch: the alt's list comes while the meter still knows you as the
        // main, and the alt spawns 7.6 s later.
        let mut t = TicketTracker::default();
        t.feed(0, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        t.feed(33 * S, OPCODE_TICKETS, &list((100, 50), 7), Some("Testchanter"));
        assert_eq!(t.take(34 * S, Some("Testchanter")), None, "held until the spawn");
        t.feed(40 * S, OPCODE_SELF_SPAWN, &[], Some("Testgladiator"));
        let b = t.take(41 * S, Some("Testgladiator")).unwrap();
        assert_eq!((b.owner.as_deref(), b.full_list, b.tickets.len()), (Some("Testgladiator"), true, 2));
        assert_eq!(b.at_us, 33 * S);
        assert_eq!(t.take(42 * S, Some("Testgladiator")), None);
    }

    #[test]
    fn updates_just_before_a_list_go_with_it() {
        // A login's catch-up: updates, the list 0.17 s later, an update after it, the spawn.
        let mut t = TicketTracker::default();
        t.feed(0, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        t.feed(8_573_000, OPCODE_TICKET_UPDATE, &spent(8, 6), Some("Testchanter"));
        t.feed(8_742_000, OPCODE_TICKETS, &list((100, 50), 7), Some("Testchanter"));
        t.feed(8_923_000, OPCODE_TICKET_UPDATE, &spent(8, 5), Some("Testchanter"));
        t.feed(16_224_000, OPCODE_SELF_SPAWN, &[], Some("Testgladiator"));
        let b = t.take(17 * S, Some("Testgladiator")).unwrap();
        assert_eq!(b.owner.as_deref(), Some("Testgladiator"));
        assert_eq!(b.changes.len(), 2);
        // The list replaced the update before it; the one after it is on top.
        assert_eq!(b.tickets.iter().find(|x| x.id == 8).unwrap().count, Some(5));
    }

    #[test]
    fn a_slow_switch_still_gives_the_list_to_the_alt() {
        // A character switch whose loading lasts 45 s after the alt's list: the meter knows
        // you as the main all that time, and the app takes every second.
        let mut t = TicketTracker::default();
        t.feed(0, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        t.feed(10 * S, OPCODE_TICKETS, &list((100, 50), 7), Some("Testchanter"));
        for s in 11..55 {
            assert_eq!(t.take(s * S, Some("Testchanter")), None, "still the main's at {s} s");
        }
        t.feed(55 * S, OPCODE_SELF_SPAWN, &[], Some("Testgladiator"));
        assert_eq!(t.take(56 * S, Some("Testgladiator")).unwrap().owner.as_deref(), Some("Testgladiator"));
    }

    #[test]
    fn a_list_no_spawn_follows_goes_to_no_one() {
        // The game closed while loading: whose the list was can't be known, so it's dropped
        // with the update that came with it, and the next one is filed as usual.
        let mut t = TicketTracker::default();
        t.feed(0, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        t.feed(S, OPCODE_TICKETS, &list((100, 50), 7), Some("Testchanter"));
        t.feed(2 * S, OPCODE_TICKET_UPDATE, &spent(8, 6), Some("Testchanter"));
        assert_eq!(t.take(S + SPAWN_WAIT_US - 1, Some("Testchanter")), None);
        assert_eq!(t.take(S + SPAWN_WAIT_US, Some("Testchanter")), None, "dropped, not given to you");
        t.feed(400 * S, OPCODE_TICKETS, &list((90, 50), 5), Some("Testchanter"));
        t.feed(407 * S, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        let b = t.take(408 * S, Some("Testchanter")).unwrap();
        assert_eq!((b.owner.as_deref(), b.changes.len()), (Some("Testchanter"), 0));
        assert_eq!(t.take(409 * S, Some("Testchanter")), None);
    }

    #[test]
    fn a_spend_says_which_map_event_it_was_in() {
        let mut t = TicketTracker::default();
        t.feed(0, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        t.feed(S, OPCODE_MAP_ENTERED, &[0x43, 0x0d, 0x03, 0, 0, 1], Some("Testchanter"));
        t.feed(S, OPCODE_MAP_EVENT_JOIN, &join(7, "IN_SpiritAttack_01_D_MapEvent"), Some("Testchanter"));
        t.feed(5 * S, OPCODE_TICKET_UPDATE, &spent(8, 4), Some("Testchanter"));
        // Updates alone wait 2 s for a list, then go to you.
        assert_eq!(t.take(6 * S, Some("Testchanter")), None);
        let b = t.take(7 * S, Some("Testchanter")).unwrap();
        assert_eq!((b.owner.as_deref(), b.full_list), (Some("Testchanter"), false));
        assert_eq!(b.changes[0].map_event.as_deref(), Some("IN_SpiritAttack_01_D_MapEvent"));
        assert_eq!((b.changes[0].change.reason, b.changes[0].at_us), (REASON_SPENT, 5 * S));
        // Left: no event any more.
        t.feed(8 * S, OPCODE_MAP_EVENT_LEAVE, &7u32.to_le_bytes(), Some("Testchanter"));
        assert_eq!(t.map_event(), None);
        // A move to another map ends an event whose leave never came.
        t.feed(9 * S, OPCODE_MAP_EVENT_JOIN, &join(9, "BossChallenge_MapEvent"), Some("Testchanter"));
        t.feed(10 * S, OPCODE_MAP_ENTERED, &[0x43, 0x0d, 0x03, 0, 0, 1], Some("Testchanter"));
        assert_eq!(t.map_event(), Some("BossChallenge_MapEvent"), "the same map: still in it");
        t.feed(11 * S, OPCODE_MAP_ENTERED, &[0x56, 0x04, 0, 0, 0, 1], Some("Testchanter"));
        assert_eq!(t.map_event(), None);
    }

    #[test]
    fn updates_alone_at_a_spawn_are_the_character_before() {
        // A spend, then a zone change's spawn within 2 s: still the same character's.
        let mut t = TicketTracker::default();
        t.feed(0, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        t.feed(S, OPCODE_TICKET_UPDATE, &spent(80_000_001, 2), Some("Testchanter"));
        t.feed(S + 50_000, OPCODE_SELF_SPAWN, &[], Some("Testchanter"));
        assert_eq!(t.take(2 * S, Some("Testchanter")).unwrap().owner.as_deref(), Some("Testchanter"));
    }
}
