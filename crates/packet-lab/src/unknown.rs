//! `packet-lab unknown`: what a recording holds that `gamedata` doesn't: the black market's
//! offers, gear players wear, items in your bags, your skins, wings, pets and Pantheon
//! decorations. It is how we learn that an update of the game brought something new. IDs and
//! counts only, never whose they are.
//!
//! An item is known by `items.json`, `gear.json`, `shop-items.json` or the cards in
//! `arcana.json`. A skin has no item ID: it is known when an item in the data unlocks it, by
//! the rules of the app's `collection.rs` (the skin the data states for the item, else the set
//! number in the icon's name, and the slot; an outfit by its six-digit number).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::Value;

use meter_core::collection::{Collection, CollectionState};
use meter_core::contents::{parse_black_market, OPCODE_BLACK_MARKET};
use meter_core::entities::OPCODE_PLAYER_SPAWN;
use meter_core::gear::parse_gear;
use meter_core::inventory::{Inventory, OPCODE_INVENTORY, OPCODE_INVENTORY_CHANGED};
use meter_core::pets::{PetState, Pets};
use meter_core::recorder::Side;
use meter_core::session;

/// The app's slots, as in its `collection.rs` (a test keeps the two the same).
const WEAPONS: [&str; 9] = ["Greatsword", "Longsword", "Dagger", "Bow", "Spellbook", "Orb", "Mace", "Staff", "Fist"];
const ARMOUR: [&str; 7] = ["Breastplate", "Greaves", "Helm", "Pauldrons", "Gloves", "Boots", "Cloak"];
const ACCESSORIES: [(&str, u32); 2] = [("Earrings", 101), ("Necklace", 103)];

/// The IDs our data has.
#[derive(Debug, Default)]
struct Known {
    items: BTreeSet<u32>,
    skins: BTreeSet<u32>,
    /// Outfits, by the first six digits of their pieces' skin IDs.
    outfits: BTreeSet<u32>,
    wings: BTreeSet<u32>,
    pets: BTreeSet<u32>,
    decorations: BTreeSet<u32>,
}

/// An object's entries by number.
fn entries(list: &Value) -> impl Iterator<Item = (u32, &Value)> {
    list.as_object().into_iter().flatten().filter_map(|(id, e)| Some((id.parse().ok()?, e)))
}

fn ids(list: &Value) -> BTreeSet<u32> {
    entries(list).map(|(id, _)| id).collect()
}

impl Known {
    fn read(dir: &Path) -> Result<Self> {
        let file = |name: &str| -> Result<Value> {
            let path = dir.join(name);
            let text = fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?;
            serde_json::from_str(&text).with_context(|| format!("{} isn't JSON", path.display()))
        };
        let mut known = Self {
            items: ids(&file("items.json")?["items"]),
            wings: ids(&file("wings.json")?["wings"]),
            pets: ids(&file("pets.json")?["pets"]),
            decorations: ids(&file("pantheon.json")?["decorations"]),
            ..Self::default()
        };
        known.add_shop_items(&file("shop-items.json")?["items"]);
        known.add_gear(&file("gear.json")?["gear"]);
        for card in file("arcana.json")?["cards"].as_array().into_iter().flatten() {
            known.items.extend(card["ids"].as_object().into_iter().flatten().filter_map(|(_, id)| u32::try_from(id.as_u64()?).ok()));
        }
        Ok(known)
    }

    fn add_shop_items(&mut self, list: &Value) {
        for (id, e) in entries(list) {
            self.items.insert(id);
            if e["kind"] == "skin" {
                self.outfits.extend(outfit_of(e).map(|o| o.0));
                self.skins.extend(skin_of(e));
            }
        }
    }

    fn add_gear(&mut self, list: &Value) {
        for (id, e) in entries(list) {
            self.items.insert(id);
            self.skins.extend(e["icon"].as_str().and_then(set_of).and_then(|set| skin_of_gear(id, set)));
        }
    }

    fn skin(&self, skin: u32) -> bool {
        self.skins.contains(&skin) || self.outfits.contains(&(skin / 100))
    }
}

/// A number the data states, in a field of an item.
fn stated(e: &Value, field: &str) -> Option<u32> {
    e[field].as_u64().and_then(|n| n.try_into().ok())
}

/// The skin a skin item unlocks: the one the data states, else by its icon and slot.
pub(crate) fn skin_of(e: &Value) -> Option<u32> {
    stated(e, "skin").or_else(|| skin_by_icon(e))
}

/// The skin its icon's number and its slot say.
pub(crate) fn skin_by_icon(e: &Value) -> Option<u32> {
    skin_of_slot(set_of(e["icon"].as_str()?)?, e["slot"].as_str()?)
}

/// The outfit a "Set" item unlocks: its number, and its pieces' skins (none: not known).
pub(crate) fn outfit_of(e: &Value) -> Option<(u32, Vec<u32>)> {
    if e["slot"] != "Set" {
        return None;
    }
    // Numbered art is 3 0SSS 1, with a piece in each armour slot.
    let number = stated(e, "outfit").or_else(|| Some(300_001 + set_of(e["icon"].as_str()?)? * 10))?;
    let pieces: Vec<u32> = e["pieces"].as_array().into_iter().flatten().filter_map(|p| p.as_u64()?.try_into().ok()).collect();
    let all = || (1..=ARMOUR.len() as u32).map(|n| number * 100 + n).collect();
    Some((number, if pieces.is_empty() && number / 100_000 == 3 { all() } else { pieces }))
}

/// The art's set number in an icon's name: four digits before its tier and slot, if any.
fn set_of(icon: &str) -> Option<u32> {
    let mut parts = icon.rsplit('_').peekable();
    for _ in 0..2 {
        let p = parts.peek()?;
        let tier = p.len() > 1 && p.starts_with('T') && p[1..].bytes().all(|b| b.is_ascii_digit());
        if !tier && !p.bytes().all(|b| b.is_ascii_alphabetic()) {
            break;
        }
        parts.next();
    }
    let p = parts.next()?;
    (p.len() == 4 && p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse().ok()).flatten()
}

fn skin_of_slot(set: u32, slot: &str) -> Option<u32> {
    let at = |list: &[&str]| list.iter().position(|s| *s == slot).map(|i| i as u32 + 101);
    let (kind, n) = if let Some(n) = at(&WEAPONS) {
        (1, n)
    } else if let Some(n) = at(&ARMOUR) {
        (3, n)
    } else if slot == "Eyewear" {
        (7, 101)
    } else {
        (5, ACCESSORIES.iter().find(|(s, _)| *s == slot)?.1)
    };
    Some(kind * 10_000_000 + set * 1000 + n)
}

fn skin_of_gear(item: u32, set: u32) -> Option<u32> {
    let (kind, n) = (item / 10_000_000, (item / 100_000 % 100) as usize);
    let slot = match kind {
        10 | 11 | 15 => WEAPONS.get(n.checked_sub(1)?)?,
        20 | 21 | 25 => ARMOUR.get(n.checked_sub(1)?)?,
        30 | 31 if n == 1 => "Necklace",
        30 | 31 if n == 2 => "Earrings",
        _ => return None,
    };
    skin_of_slot(set, slot)
}

/// How often each ID was seen: in how many messages, or on how many spawns.
type Counts = BTreeMap<u32, u32>;

/// What a recording holds.
#[derive(Debug, Default)]
struct Seen {
    offers: Counts,
    worn: Counts,
    bags: Counts,
    skins: Counts,
    wings: Counts,
    pets: Counts,
    decorations: Counts,
}

fn count(into: &mut Counts, ids: impl IntoIterator<Item = u32>) {
    for id in ids {
        *into.entry(id).or_default() += 1;
    }
}

impl Seen {
    fn feed(&mut self, opcode: u16, p: &[u8]) {
        match opcode {
            OPCODE_BLACK_MARKET => count(&mut self.offers, parse_black_market(p).into_iter().flat_map(|page| page.offers).map(|o| o.item)),
            OPCODE_PLAYER_SPAWN => count(&mut self.worn, parse_gear(p).into_iter().map(|g| g.item)),
            OPCODE_INVENTORY | OPCODE_INVENTORY_CHANGED => count(&mut self.bags, carried(opcode, p)),
            _ => {
                // Each message on its own: as if the lists had come before it, all empty.
                let mut c = Collection::default();
                c.seed(&CollectionState { skins_known: true, wings_known: true, decorations_known: true, ..CollectionState::default() });
                c.feed(opcode, p);
                let c = c.state().unwrap_or_default();
                count(&mut self.skins, c.skins.into_keys());
                count(&mut self.wings, c.wings.into_keys());
                count(&mut self.decorations, c.decorations.into_keys());
                let mut pets = Pets::default();
                pets.seed(&PetState::default());
                pets.feed(opcode, p);
                let pets = pets.state().unwrap_or_default();
                count(&mut self.pets, pets.levels.into_keys().chain(pets.souls.into_keys()).collect::<BTreeSet<_>>());
            }
        }
    }

    /// Prints each kind's IDs that the data lacks, and returns how many there were.
    fn report(&self, known: &Known) -> usize {
        let item = |id: u32| known.items.contains(&id);
        [
            list("black market offers", &self.offers, item),
            list("gear worn by players", &self.worn, item),
            list("items in your bags", &self.bags, item),
            list("your skins (no item in the data unlocks them)", &self.skins, |id| known.skin(id)),
            list("your wings", &self.wings, |id| known.wings.contains(&id)),
            list("pets", &self.pets, |id| known.pets.contains(&id)),
            list("Pantheon decorations", &self.decorations, |id| known.decorations.contains(&id)),
        ]
        .into_iter()
        .sum()
    }
}

/// The items in an inventory message. The meter finds its stacks by their shape and only
/// tells how many there are of an item, so every number in the message is asked for.
fn carried(opcode: u16, p: &[u8]) -> BTreeSet<u32> {
    let mut bags = Inventory::default();
    bags.feed(opcode, p);
    p.windows(4).map(|w| u32::from_le_bytes([w[0], w[1], w[2], w[3]])).filter(|item| bags.total(*item) > 0).collect()
}

fn lacking(seen: &Counts, known: impl Fn(u32) -> bool) -> Vec<(u32, u32)> {
    seen.iter().filter(|(id, _)| !known(**id)).map(|(id, n)| (*id, *n)).collect()
}

fn list(what: &str, seen: &Counts, known: impl Fn(u32) -> bool) -> usize {
    let lacking = lacking(seen, known);
    println!("{what}: {} different, {} not in the data", seen.len(), lacking.len());
    for (id, n) in &lacking {
        println!("  {id}  seen {n} time{}", if *n == 1 { "" } else { "s" });
    }
    lacking.len()
}

pub fn run(paths: &[PathBuf], dir: &Path) -> Result<()> {
    let known = Known::read(dir)?;
    let mut seen = Seen::default();
    let mut flows = 0;
    for path in paths {
        for flow in super::game_flows(path)? {
            for m in &session::read_messages(&flow, Side::In)?.messages {
                seen.feed(m.opcode, &m.payload);
            }
            flows += 1;
        }
    }
    println!("{flows} game connection{} read", if flows == 1 { "" } else { "s" });
    let n = seen.report(&known);
    println!("{n} IDs in all that {} doesn't have", dir.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::collection::{OPCODE_DECORATION_LIST, OPCODE_SKIN_ADDED, OPCODE_SKIN_LIST, OPCODE_WING_LIST};
    use meter_core::pets::{OPCODE_PET_LIST, OPCODE_SOULS_GAINED};
    use serde_json::json;

    fn numbers(head: &[u8], rows: &[&[u32]]) -> Vec<u8> {
        let mut p = head.to_vec();
        for n in rows.iter().copied().flatten() {
            p.extend(n.to_le_bytes());
        }
        p
    }

    #[test]
    fn each_kind_of_id_is_read_from_its_messages() {
        let mut seen = Seen::default();
        // A page with one offer, seen twice.
        let mut page = vec![203, 1];
        page.extend(230_908u32.to_le_bytes());
        page.extend(535_711_133u32.to_le_bytes());
        page.extend(1i64.to_le_bytes());
        page.extend([0, 93]);
        page.extend(96_000i64.to_le_bytes());
        page.extend(86_400i64.to_le_bytes());
        page.push(1);
        page.extend(1_798_794_000_000i64.to_le_bytes());
        page.extend(0u32.to_le_bytes());
        seen.feed(OPCODE_BLACK_MARKET, &page);
        seen.feed(OPCODE_BLACK_MARKET, &page);
        assert_eq!(seen.offers, Counts::from([(535_711_133, 2)]));
        // A made-up player's fists.
        let mut spawn = vec![5, 0, 0, 0, 0, 0, 6];
        spawn.extend(b"Madeup");
        spawn.push(0x10);
        spawn.extend(110_930_120u32.to_le_bytes());
        spawn.extend([15, 1]);
        seen.feed(OPCODE_PLAYER_SPAWN, &spawn);
        assert_eq!(seen.worn, Counts::from([(110_930_120, 1)]));
        // Two skins (an ID, its count twice), then one unlocked.
        seen.feed(OPCODE_SKIN_LIST, &numbers(&[2], &[&[10_001_109, 1], &[30_063_103, 1]]));
        seen.feed(OPCODE_SKIN_ADDED, &numbers(&[1], &[&[10_001_109, 2]]));
        assert_eq!(seen.skins, Counts::from([(10_001_109, 2), (30_063_103, 1)]));
        seen.feed(OPCODE_WING_LIST, &[&numbers(&[1], &[&[40_401_600]])[..], &[0]].concat());
        seen.feed(OPCODE_DECORATION_LIST, &[&numbers(&[1], &[&[199]])[..], &[2]].concat());
        assert_eq!((seen.wings.len(), seen.decorations.len()), (1, 1));
        // A pet summoned, with souls too: one sighting. Another's soul gained.
        seen.feed(OPCODE_PET_LIST, &[numbers(&[0, 0, 0, 0, 1], &[&[7, 1004, 1]]), numbers(&[1], &[&[1004, 3]])].concat());
        seen.feed(OPCODE_SOULS_GAINED, &numbers(&[1], &[&[1091, 1]]));
        assert_eq!(seen.pets, Counts::from([(1004, 1), (1091, 1)]));
        // Everything carried: one stack.
        let mut bag = vec![0; 5];
        bag.extend(0x77u64.to_le_bytes());
        bag.extend(535_711_162u32.to_le_bytes());
        bag.extend(3u64.to_le_bytes());
        bag.extend([1, 2, 0, 0, 0]);
        seen.feed(OPCODE_INVENTORY, &bag);
        assert_eq!(seen.bags, Counts::from([(535_711_162, 1)]));
    }

    #[test]
    fn a_skin_is_known_by_the_items_that_unlock_it() {
        let mut known = Known::default();
        known.add_shop_items(&json!({
            "535711133": { "kind": "skin", "slot": "Fist", "icon": "Icon_WP_GT_0006_T03", "name": "A" },
            "535799999": { "kind": "skin", "slot": "Set", "icon": "Icon_GM_0063_T03", "name": "B" },
            "535799998": { "kind": "skin", "slot": "Helm", "name": "C" },
            // Stated by the data: it beats the icon's number.
            "535799997": { "kind": "skin", "slot": "Greaves", "icon": "Icon_GM_0903_T02_Pants", "skin": 40902302, "name": "F" },
            "535799996": { "kind": "skin", "slot": "Set", "icon": "Icon_GM_MadeUp_07_Torso", "outfit": 409015, "pieces": [40901501], "name": "G" },
            "535799995": { "kind": "pet", "slot": "Helm", "icon": "Icon_GM_0101_T03_Helmet", "name": "H" },
        }));
        known.add_gear(&json!({
            "210360027": { "icon": "Icon_GM_0063_T03_Helmet", "name": "D" },
            "310130001": { "icon": "Icon_AC_NE_0103_T04", "name": "E" },
        }));
        assert_eq!(known.items.len(), 8);
        for (skin, have) in [(10_006_109, true), (30_063_103, true), (50_103_103, true), (30_063_101, true), (40_063_101, false), (40_064_101, false), (10_006_101, false), (80_006_109, false)] {
            assert_eq!(known.skin(skin), have, "{skin}");
        }
        for (skin, have) in [(40_902_302, true), (30_903_102, false), (40_901_501, true), (40_901_503, true), (40_901_401, false), (30_101_103, false)] {
            assert_eq!(known.skin(skin), have, "{skin}");
        }
        assert_eq!(lacking(&Counts::from([(10_006_109, 1), (10_043_109, 4)]), |id| known.skin(id)), [(10_043_109, 4)]);
    }

    #[test]
    fn the_slots_are_the_apps() {
        let app = include_str!("../../glass-cannon/src/collection.rs");
        let named = |list: &str| -> Vec<String> {
            let from = app.find(&format!("const {list}: ")).unwrap_or_else(|| panic!("no {list} in collection.rs"));
            let line = app[from..].split(';').nth(1).unwrap();
            line.split('"').skip(1).step_by(2).map(str::to_string).collect()
        };
        assert_eq!(named("WEAPONS"), WEAPONS);
        assert_eq!(named("ARMOUR"), ARMOUR);
        assert_eq!(named("ACCESSORIES"), ACCESSORIES.map(|(s, _)| s));
    }

    #[test]
    fn the_shipped_data_reads() {
        let known = Known::read(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata")).unwrap();
        for (what, have) in [("items", &known.items), ("skins", &known.skins), ("outfits", &known.outfits), ("wings", &known.wings), ("pets", &known.pets), ("decorations", &known.decorations)] {
            assert!(!have.is_empty(), "no {what}");
        }
    }
}
