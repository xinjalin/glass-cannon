//! Other players' equipped gear, from their appearance (`0x3645`).
//!
//! The spawn holds the player's equipment as entries of a byte ([`leads`]), the item ID
//! (u32), its enhancement level (u8) and its slot (u8: 1 the weapon, 2 helm, 3 pauldrons,
//! 4 chest, 5 greaves, 6 gloves, 7 boots, 8 cloak, 9 necklace, 10 and 11 earrings, 17 the
//! guard, since Season 2), slots in order. Worked out on our captures
//! (2026-10-30): e.g. "Enraged Kromede Sword" +19 in slot 1, then Nuakum and Vakron armour
//! +11 to +13. So a player's gear is known once they've been in view.
//!
//! What comes before the entries isn't read, and since Season 2 (2026-12-17) some of it
//! often looks like one: an item of no kind, in slot 1. So an entry counts only when its
//! item is of its slot's kind ([`fits`]). On our captures since, that reads the weapon in all
//! but 4 of 37,374 spawns and the helm in all but 56, and nothing else in their slots.

use std::collections::HashMap;

use serde::Serialize;

use crate::entities::{parse_named_spawn, OPCODE_PLAYER_SPAWN};

/// One equipped item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct GearPiece {
    pub slot: u8,
    pub item: u32,
    pub enhance: u8,
}

/// Equipment IDs: weapons 1xx, armour 2xx, accessories 3xx (nine digits).
const ITEM_IDS: std::ops::RangeInclusive<u32> = 100_000_000..=399_999_999;
/// An entry: its lead byte, item, enhancement and slot.
const ENTRY_LEN: usize = 7;
const WEAPON_SLOT: u8 = 1;
const HELM_SLOT: u8 = 2;
const MAX_ENHANCE: u8 = 40;

/// Whether an entry for this slot can begin with this byte: `0x0e`; for the weapon `0x10`
/// (`0x0f` before Season 2); for the helm any even number up to `0x0e` (some of its three bits
/// missing, on about one in five: what they say isn't worked out).
fn leads(byte: u8, slot: u8) -> bool {
    match slot {
        WEAPON_SLOT => matches!(byte, 0x0e..=0x10),
        HELM_SLOT => byte <= 0x0e && byte.is_multiple_of(2),
        _ => matches!(byte, 0x0e | 0x0f),
    }
}

/// Whether an item can be worn in a slot, by the first four digits of its ID: its kind
/// (weapons 10, 11 and 15; armour 20, 21 and 25; accessories 30 and 31) and which weapon or
/// piece it is. No other slot is in a spawn: what reads as one (12 to 16 and 18 to 24, on 1 in
/// 400) has an item number no kind of gear has.
fn fits(slot: u8, item: u32) -> bool {
    let (kind, piece) = (item / 10_000_000, item / 100_000 % 100);
    let armour = |p: u32| matches!(kind, 20 | 21 | 25) && piece == p;
    let accessory = |p: u32| matches!(kind, 30 | 31) && piece == p;
    match slot {
        WEAPON_SLOT => matches!(kind, 10 | 11 | 15) && (1..=9).contains(&piece),
        2 => armour(3),
        3 => armour(4),
        4 => armour(1),
        5 => armour(2),
        6 => armour(5),
        7 => armour(6),
        8 => armour(7),
        9 => accessory(1),
        10 | 11 => accessory(2),
        17 => matches!(kind, 10 | 11 | 15) && piece == 50,
        _ => false,
    }
}

/// The gear in a player's spawn, slots in order.
pub fn parse_gear(p: &[u8]) -> Vec<GearPiece> {
    let mut out: Vec<GearPiece> = Vec::new();
    let (mut i, mut next) = (0, WEAPON_SLOT);
    while let Some(e) = p.get(i..i + ENTRY_LEN) {
        let item = u32::from_le_bytes([e[1], e[2], e[3], e[4]]);
        let (enhance, slot) = (e[5], e[6]);
        if slot >= next && leads(e[0], slot) && ITEM_IDS.contains(&item) && enhance <= MAX_ENHANCE && fits(slot, item) {
            out.push(GearPiece { slot, item, enhance });
            next = slot + 1;
            i += ENTRY_LEN;
        } else {
            i += 1;
        }
    }
    out
}

/// Players' gear by name, as last seen.
#[derive(Debug, Default)]
pub struct GearBook {
    by_name: HashMap<String, Vec<GearPiece>>,
}

impl GearBook {
    pub fn feed(&mut self, opcode: u16, p: &[u8]) {
        if opcode != OPCODE_PLAYER_SPAWN {
            return;
        }
        let Some((_, name)) = parse_named_spawn(p) else { return };
        let gear = parse_gear(p);
        if !gear.is_empty() {
            self.by_name.insert(name, gear);
        }
    }

    pub fn of(&self, name: &str) -> Option<&[GearPiece]> {
        self.by_name.get(name).map(|g| &g[..])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_equipment_in_slot_order() {
        // Bytes around the gear in a real spawn: a weapon +19 in slot 1, a helm +12 in 2,
        // then a stray 0x0e that isn't an entry, and pauldrons +12 in 3.
        let mut p = vec![0x48, 0x00, 0x92, 0xa7, 0x46];
        p.extend([0x0f]);
        p.extend(110_230_051u32.to_le_bytes());
        p.extend([0x13, 0x01, 0, 0, 0, 0, 0x9d]);
        p.extend([0x0e]);
        p.extend(210_330_053u32.to_le_bytes());
        p.extend([0x0c, 0x02, 0x0e, 0x01, 0x02]);
        p.extend([0x0e]);
        p.extend(210_430_053u32.to_le_bytes());
        p.extend([0x0c, 0x03, 0, 0]);
        let g = parse_gear(&p);
        assert_eq!(g.iter().map(|g| (g.slot, g.item, g.enhance)).collect::<Vec<_>>(), [(1, 110_230_051, 19), (2, 210_330_053, 12), (3, 210_430_053, 12)]);
    }

    fn entry(lead: u8, item: u32, enhance: u8, slot: u8) -> Vec<u8> {
        let mut e = vec![lead];
        e.extend(item.to_le_bytes());
        e.extend([enhance, slot]);
        e
    }

    /// A made-up spawn: an entity, five bytes, a made-up name, then these entries with a few
    /// bytes after each.
    fn spawn(entries: &[Vec<u8>]) -> Vec<u8> {
        let mut p = vec![0x85, 0x20, 0, 0, 0, 0, 0, 6];
        p.extend(b"Madeup");
        for e in entries {
            p.extend(e);
            p.extend([0, 0, 0, 0x01]);
        }
        p
    }

    fn read(p: &[u8]) -> Vec<(u8, u32, u8)> {
        parse_gear(p).iter().map(|g| (g.slot, g.item, g.enhance)).collect()
    }

    #[test]
    fn a_season_2_weapon_is_read_past_what_only_looks_like_one() {
        // Since Season 2 the weapon's entry leads with 0x10. Before it, bytes that read as
        // items: one in slot 1, one in slot 2 and one in slot 17.
        let p = spawn(&[
            entry(0x0e, 238_000_000, 0, 1),
            entry(0x0e, 243_200_000, 0, 2),
            entry(0x0f, 361_600_000, 0, 17),
            entry(0x10, 110_930_120, 15, 1),
            entry(0x0e, 210_330_053, 12, 2),
            entry(0x0e, 310_130_001, 10, 9),
            entry(0x0e, 310_230_001, 9, 10),
            entry(0x0e, 310_230_001, 8, 11),
            entry(0x0e, 115_000_001, 0, 17),
        ]);
        let gear = [(1, 110_930_120, 15), (2, 210_330_053, 12), (9, 310_130_001, 10), (10, 310_230_001, 9), (11, 310_230_001, 8), (17, 115_000_001, 0)];
        assert_eq!(read(&p), gear);
        // The same by name, as the party view asks for it.
        let mut book = GearBook::default();
        book.feed(OPCODE_PLAYER_SPAWN, &p);
        assert_eq!(book.of("Madeup").map(|g| (g[0].slot, g[0].item)), Some((1, 110_930_120)));
    }

    #[test]
    fn only_the_weapon_leads_with_0x10() {
        let p = spawn(&[entry(0x0f, 110_230_051, 19, 1), entry(0x10, 210_330_053, 12, 2), entry(0x0e, 210_430_053, 12, 3)]);
        assert_eq!(read(&p), [(1, 110_230_051, 19), (3, 210_430_053, 12)]);
        // Nothing but strays is no gear, rather than a wrong one.
        assert!(read(&spawn(&[entry(0x0e, 238_000_000, 0, 1), entry(0x0e, 361_600_000, 0, 17)])).is_empty());
    }

    #[test]
    fn a_helm_is_read_whichever_even_byte_leads_it() {
        // 0x00 to 0x0e: on about one spawn in five since Season 2, and a few before it.
        for lead in (0x00..=0x0e).step_by(2) {
            let p = spawn(&[
                // Before the weapon: what only looks like a helm, with an item no helm has.
                entry(lead, 243_200_000, 0, 2),
                entry(0x10, 110_930_120, 15, 1),
                entry(lead, 210_330_053, 12, 2),
                entry(0x0e, 210_430_053, 11, 3),
                // After it: a slot no spawn has, with an item no gear has, and the guard.
                entry(0x0f, 304_000_000, 0, 18),
                entry(0x0e, 115_030_053, 10, 17),
            ]);
            assert_eq!(read(&p), [(1, 110_930_120, 15), (2, 210_330_053, 12), (3, 210_430_053, 11), (17, 115_030_053, 10)], "lead {lead:#04x}");
        }
        // No other slot may lead with less, nor a helm with an odd byte or a higher one.
        let p = spawn(&[entry(0x08, 110_230_051, 19, 1), entry(0x05, 210_330_053, 12, 2), entry(0x10, 210_330_053, 12, 2), entry(0x08, 210_430_053, 12, 3), entry(0x0e, 210_130_053, 9, 4)]);
        assert_eq!(read(&p), [(4, 210_130_053, 9)]);
    }

    #[test]
    fn each_slot_takes_its_own_kind_of_item() {
        let own = [(1, 1109), (2, 2103), (3, 2104), (4, 2101), (5, 2102), (6, 2105), (7, 2106), (8, 2107), (9, 3101), (10, 3102), (11, 3102), (17, 1150)];
        for (slot, prefix) in own {
            for (other, p) in own {
                assert_eq!(fits(slot, p * 100_000 + 1), p == prefix, "slot {slot}, an item of slot {other}");
            }
        }
        // The starter set, and the second number each kind of item has.
        for (slot, prefix) in [(1, 1001), (1, 1508), (4, 2001), (2, 2503), (9, 3001), (10, 3002), (17, 1050)] {
            assert!(fits(slot, prefix * 100_000 + 1), "slot {slot}, {prefix}");
        }
        assert!(!fits(1, 110_000_001) && !fits(1, 111_000_001));
        // No spawn has another slot.
        assert!((12..=24).filter(|s| *s != 17).all(|s| own.iter().all(|(_, p)| !fits(s, p * 100_000 + 1))));
    }
}
