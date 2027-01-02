//! Your collection: every skin, wing and Pantheon decoration in the data, which your
//! characters have, and which the black market's offers would add.
//!
//! The game lists skins by skin ID (see `meter_core::collection`): its kind, the art's set
//! number and its slot. Where the data states a skin item's ID (`skin`), that's it
//! ([`skin_of`]). Else it's worked out: the set number is in the item's icon name
//! (`Icon_GM_0063_T03_Helmet`: 63), the slot in a skin item's name ("(Skin: Helm)") or a piece
//! of gear's item ID (2103…: armour, slot 03; Season 2's Leaping Daeva gear is 2003…). Icons
//! named otherwise (`Icon_GM_DebGuard_01_Torso`) say nothing, and such a skin with no ID stated
//! stays unknown. Every weapon, armour and accessory skin one of our characters had in Season 1
//! (201 of them) came out named this way. How many skins your characters have that come out as
//! nothing in the data is said in one number.
//!
//! An outfit ("Set") has no skin ID of its own: it's the skins of its pieces, whose first six
//! digits are its number ([`outfit_of`]). You have it when you have every piece. Where the data
//! doesn't know how many there are, that's only sure with one for every armour slot.
//!
//! Some wings and decorations in the data are no longer in the game's own tables (`gone`):
//! they're left out, and not missing, unless one of your characters has them.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::gamedata::{GameData, ShopItem};
use crate::store::CollectionBook;
use crate::{lock, AppState};

/// Weapon slots, numbered as in their gear's item IDs (1101…: greatsword) and skin IDs, in
/// the words the game's skin items use. The ninth is the Brawler's, since Season 2.
pub const WEAPONS: [&str; 9] = ["Greatsword", "Longsword", "Dagger", "Bow", "Spellbook", "Orb", "Mace", "Staff", "Fist"];
/// Armour slots, the same way (2101…: breastplate).
pub const ARMOUR: [&str; 7] = ["Breastplate", "Greaves", "Helm", "Pauldrons", "Gloves", "Boots", "Cloak"];
/// Accessory slots with skins, and their numbers in skin IDs (from our characters' skins;
/// the gear's IDs number them otherwise: 3101… necklace, 3102… earrings).
const ACCESSORIES: [(&str, u32); 2] = [("Earrings", 101), ("Necklace", 103)];

const WEAPON: u32 = 10_000_000;
const ARMOUR_KIND: u32 = 30_000_000;
/// The kinds an outfit's pieces are of, by a skin ID's first digit: numbered art, and named.
const OUTFITS: [u32; 2] = [3, 4];
const ACCESSORY: u32 = 50_000_000;
/// Decorations: eyewear (`Icon_DECO_EW_0007`, Pixel Glasses: 70007101, one of our
/// characters' skins).
const DECORATION: u32 = 70_000_000;
const EYEWEAR: u32 = 101;

/// The art's set number in an icon's name: four digits, before its tier ("T03") and slot
/// ("Torso"), if any.
pub fn set_of(icon: &str) -> Option<u32> {
    let mut parts = icon.rsplit('_').peekable();
    for _ in 0..2 {
        let p = parts.peek()?;
        let tier = p.len() > 1 && p.starts_with('T') && p[1..].bytes().all(|b| b.is_ascii_digit());
        let slot = p.bytes().all(|b| b.is_ascii_alphabetic());
        if !(tier || slot) {
            break;
        }
        parts.next();
    }
    let p = parts.next()?;
    (p.len() == 4 && p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse().ok()).flatten()
}

/// A skin's ID from its set and slot name ("Helm", "Greatsword", "Earrings").
pub fn skin_of_slot(set: u32, slot: &str) -> Option<u32> {
    let at = |list: &[&str], s: &str| list.iter().position(|x| *x == s).map(|i| i as u32 + 101);
    let (kind, n) = if let Some(n) = at(&WEAPONS, slot) {
        (WEAPON, n)
    } else if let Some(n) = at(&ARMOUR, slot) {
        (ARMOUR_KIND, n)
    } else if slot == "Eyewear" {
        (DECORATION, EYEWEAR)
    } else {
        (ACCESSORY, ACCESSORIES.iter().find(|(s, _)| *s == slot)?.1)
    };
    Some(kind + set * 1000 + n)
}

/// The skin a skin item unlocks: the one the data states, else by its icon and slot. (A stated
/// one wins: some pieces have another set's picture for a stand-in.)
pub fn skin_of(item: &ShopItem) -> Option<u32> {
    item.skin.or_else(|| skin_of_slot(set_of(item.icon.as_deref()?)?, item.slot.as_deref()?))
}

/// The skin a piece of gear gives, from its item ID and icon, and its slot's name.
pub fn skin_of_gear(item: u32, icon: &str) -> Option<(u32, &'static str)> {
    let set = set_of(icon)?;
    let prefix = item / 100_000;
    let (kind, n) = (prefix / 100, prefix % 100);
    let slot = match kind {
        10 | 11 | 15 if (1..=9).contains(&n) => WEAPONS[n as usize - 1],
        20 | 21 | 25 if (1..=7).contains(&n) => ARMOUR[n as usize - 1],
        30 | 31 if n == 1 => "Necklace",
        30 | 31 if n == 2 => "Earrings",
        _ => return None,
    };
    Some((skin_of_slot(set, slot)?, slot))
}

/// An outfit, as the skins it's made of.
#[derive(Debug, Clone, PartialEq)]
pub struct Outfit {
    /// The first six digits of its pieces' skin IDs (300631: 30063101 …). Not its art's set
    /// number, which several outfits may share: the sixth digit tells them apart.
    pub number: u32,
    /// Its pieces' skins. None: the data doesn't say which there are.
    pub pieces: Vec<u32>,
}

impl Outfit {
    /// How many of its pieces are among these skins.
    fn had(&self, skins: &BTreeMap<u32, u16>) -> usize {
        if self.pieces.is_empty() {
            return skins.range(self.number * 100..(self.number + 1) * 100).count();
        }
        self.pieces.iter().filter(|p| skins.contains_key(p)).count()
    }

    /// (Where its pieces aren't known: a piece for every armour slot is all there can be.)
    fn whole(&self, had: usize) -> bool {
        had == if self.pieces.is_empty() { ARMOUR.len() } else { self.pieces.len() }
    }
}

/// The outfit a "Set" item unlocks: as the data states it, else by the number in its icon's
/// name. One with numbered art is 3 0SSS 1, and has a piece in each of the seven armour slots:
/// so are all 99 whose pieces have items of their own in our data.
pub fn outfit_of(item: &ShopItem) -> Option<Outfit> {
    let number = item.outfit.or_else(|| Some((ARMOUR_KIND + set_of(item.icon.as_deref()?)? * 1000) / 100 + 1))?;
    let pieces = if !item.pieces.is_empty() {
        item.pieces.clone()
    } else if number / 100_000 == ARMOUR_KIND / 10_000_000 {
        (1..=ARMOUR.len() as u32).map(|n| number * 100 + n).collect()
    } else {
        Vec::new()
    };
    Some(Outfit { number, pieces })
}

/// What an item unlocks.
#[derive(Debug, Clone, PartialEq)]
pub enum Look {
    Skin(u32),
    /// A whole outfit ("Set").
    Outfit(Outfit),
    /// Wings: any of these (one per faction, or grade).
    Wings(Vec<u32>),
}

pub fn look_of(data: &GameData, item: &ShopItem) -> Option<Look> {
    match item.kind.as_str() {
        "skin" if item.slot.as_deref() == Some("Set") => outfit_of(item).map(Look::Outfit),
        "skin" => skin_of(item).map(Look::Skin),
        "wings" => Some(Look::Wings(data.wings_named(&item.name))).filter(|l| !matches!(l, Look::Wings(w) if w.is_empty())),
        _ => None,
    }
}

/// Whether one of your characters has it: unknown until the game has sent a list, and for an
/// outfit you have some of, when the data doesn't say how many pieces there are.
pub fn owned(book: &CollectionBook, look: &Look) -> Option<bool> {
    match look {
        Look::Skin(id) => book.skins_known().then(|| book.skin(*id).is_some()),
        Look::Outfit(o) => {
            let had = book.skins_known().then(|| o.had(&book.skins()))?;
            (had == 0 || o.whole(had) || !o.pieces.is_empty()).then(|| o.whole(had))
        }
        Look::Wings(ids) => book.wings_known().then(|| ids.iter().any(|w| book.wing(*w).is_some())),
    }
}

/// One thing to collect.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Entry {
    /// weapon, armour, accessory, outfit, wings or pantheon. Skins you have that no item in
    /// the data looks like aren't listed, only counted ([`CollectionView::untied_skins`]).
    pub kind: &'static str,
    pub slot: Option<String>,
    /// Its skin ID (an outfit's: its six-digit number), or wing ID.
    pub id: u32,
    pub name: Option<String>,
    /// Gear that looks like it (a skin): other names it goes by.
    pub also: Vec<String>,
    pub grade: Option<String>,
    pub icon: Option<String>,
    pub faction: Option<String>,
    pub owned: bool,
    /// The game's count of a skin, a wing's enchant level, or the Pantheon slot a
    /// decoration is placed in (0: not placed).
    pub count: u16,
    /// What else there is to say: a decoration's stats ("Destiny +3 · Life +3").
    pub detail: Option<String>,
    /// An outfit's pieces: how many your characters have, of how many (0: the data doesn't say).
    pub pieces: Option<(usize, usize)>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct CollectionView {
    pub skins_known: bool,
    pub wings_known: bool,
    pub decorations_known: bool,
    /// The characters whose collection is known.
    pub characters: Vec<String>,
    pub entries: Vec<Entry>,
    /// Skins your characters have that no entry stands for, each once: the data has no name for
    /// them. An outfit is one here too, however many of its pieces they have.
    pub untied_skins: usize,
}

/// A skin's entry while the list is built: names from skin items first, then gear.
#[derive(Default)]
struct Draft {
    kind: &'static str,
    slot: String,
    names: Vec<String>,
    grade: Option<String>,
    icon: Option<String>,
}

impl Draft {
    fn add(&mut self, name: &str, grade: Option<&String>, icon: Option<&String>) {
        if !self.names.iter().any(|n| n == name) {
            self.names.push(name.to_string());
        }
        if self.grade.is_none() {
            self.grade = grade.cloned();
        }
        if self.icon.is_none() {
            self.icon = icon.cloned();
        }
    }
}

/// Which shelf a slot is on. (Not by the skin's ID: there are weapons of two kinds, helms of
/// three.)
fn kind_of(slot: &str) -> &'static str {
    if WEAPONS.contains(&slot) {
        "weapon"
    } else if ARMOUR.contains(&slot) {
        "armour"
    } else {
        "accessory"
    }
}

pub fn view(data: &GameData, book: &CollectionBook) -> CollectionView {
    let mut skins: BTreeMap<u32, Draft> = BTreeMap::new();
    let mut outfits: BTreeMap<u32, (Draft, Vec<u32>)> = BTreeMap::new();
    let draft = |slot: &str| Draft { kind: kind_of(slot), slot: slot.to_string(), ..Draft::default() };
    // Skin items first: their names are the looks' own.
    for (_, item) in data.shop_items().filter(|(_, i)| i.kind == "skin") {
        let look = match look_of(data, item) {
            Some(Look::Skin(id)) => skins.entry(id).or_insert_with(|| draft(item.slot.as_deref().unwrap_or_default())),
            Some(Look::Outfit(o)) => {
                let (look, pieces) = outfits.entry(o.number).or_insert_with(|| (Draft { kind: "outfit", ..Draft::default() }, Vec::new()));
                if pieces.is_empty() {
                    *pieces = o.pieces;
                }
                look
            }
            _ => continue,
        };
        look.add(&item.name, item.grade.as_ref(), item.icon.as_ref());
    }
    for (id, g) in data.all_gear() {
        let Some((skin, slot)) = g.icon.as_deref().and_then(|icon| skin_of_gear(id, icon)) else { continue };
        skins.entry(skin).or_insert_with(|| draft(slot)).add(&g.name, g.grade.as_ref(), g.icon.as_ref());
    }
    let owned_skins = book.skins();
    // What you have that none of these is, in their own unit: any pieces of one outfit are one.
    let untied: BTreeSet<u32> = owned_skins
        .keys()
        .filter(|id| !skins.contains_key(id) && !outfits.contains_key(&(*id / 100)))
        .map(|id| if OUTFITS.contains(&(id / 10_000_000)) { id / 100 } else { *id })
        .collect();
    let untied_skins = if book.skins_known() { untied.len() } else { 0 };
    let mut entries: Vec<Entry> = skins
        .into_iter()
        .map(|(id, d)| {
            let count = owned_skins.get(&id).copied();
            let mut names = d.names.into_iter();
            Entry {
                kind: d.kind,
                slot: Some(d.slot),
                id,
                name: names.next(),
                also: names.collect(),
                grade: d.grade,
                icon: d.icon,
                faction: None,
                owned: count.is_some(),
                count: count.unwrap_or(0),
                detail: None,
                pieces: None,
            }
        })
        .collect();
    for (number, (d, pieces)) in outfits {
        let outfit = Outfit { number, pieces };
        let had = outfit.had(&owned_skins);
        let mut names = d.names.into_iter();
        entries.push(Entry {
            kind: "outfit",
            slot: None,
            id: number,
            name: names.next(),
            also: names.collect(),
            grade: d.grade,
            icon: d.icon,
            faction: None,
            owned: outfit.whole(had),
            count: 0,
            detail: None,
            pieces: Some((had, outfit.pieces.len())),
        });
    }
    for (id, w) in data.wings() {
        let level = book.wing(id);
        if w.gone && level.is_none() {
            continue;
        }
        entries.push(Entry {
            kind: "wings",
            slot: None,
            id,
            name: Some(w.name.clone()),
            also: Vec::new(),
            grade: w.grade.clone(),
            icon: w.icon.clone(),
            faction: w.faction.clone(),
            owned: level.is_some(),
            count: level.unwrap_or(0).into(),
            detail: None,
            pieces: None,
        });
    }
    for (id, d) in data.decorations() {
        let slot = book.decoration(id);
        if d.gone && slot.is_none() {
            continue;
        }
        let (kind, prefix) = match d.kind.as_str() {
            "statue" => ("Statue", "Statue: "),
            "colossus" => ("Colossus", "Colossus: "),
            _ => ("Artwork", "Artwork: "),
        };
        let effects: Vec<String> = d.effects.iter().map(|(stat, n)| format!("{stat} {n:+}")).collect();
        entries.push(Entry {
            kind: "pantheon",
            slot: Some(kind.to_string()),
            id,
            name: Some(d.name.strip_prefix(prefix).unwrap_or(&d.name).to_string()),
            also: Vec::new(),
            grade: None,
            icon: d.icon.clone(),
            faction: d.side.clone(),
            owned: slot.is_some(),
            count: slot.unwrap_or(0).into(),
            detail: (!effects.is_empty()).then(|| effects.join(" · ")),
            pieces: None,
        });
    }
    CollectionView {
        skins_known: book.skins_known(),
        wings_known: book.wings_known(),
        decorations_known: book.decorations_known(),
        characters: book.characters(),
        entries,
        untied_skins,
    }
}

#[tauri::command]
pub fn collection(app: State<'_, Arc<AppState>>) -> CollectionView {
    view(&lock(&app.data), &lock(&app.collection))
}

/// An icon for the collection window, by its name.
#[tauri::command]
pub fn collection_icon(app: State<'_, Arc<AppState>>, icon: String) -> Option<String> {
    lock(&app.data).icon_named(&icon)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pantheon_decorations_owned_and_placed() {
        let dir = std::env::temp_dir().join(format!("gc-pantheon-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("skills.json"), r#"{ "skills": { "1": { "name": "Glide" } } }"#).unwrap();
        std::fs::write(
            dir.join("pantheon.json"),
            r#"{ "decorations": { "58": { "kind": "frame", "name": "Artwork: Artisan Blacksmith", "side": "Light", "effects": [["Destiny", 3], ["Life", 3]] },
                                  "1023": { "kind": "statue", "name": "Statue: Asahr's Mirror" },
                                  "5014": { "kind": "colossus", "name": "Colossus: Warden Santras" } } }"#,
        )
        .unwrap();
        let data = GameData::load_for_tests(dir.clone());
        let mut book = CollectionBook::load(&dir);
        let mut c = meter_core::collection::Collection::default();
        // The statue in slot 13, the artwork not placed.
        c.feed(meter_core::collection::OPCODE_DECORATION_LIST, &[2, 0xff, 3, 0, 0, 13, 58, 0, 0, 0, 0]);
        book.sync("Alpha", &mut c);
        let v = view(&data, &book);
        assert!(v.decorations_known);
        let decos: Vec<_> = v.entries.iter().filter(|e| e.kind == "pantheon").map(|e| (e.id, e.slot.as_deref(), e.name.as_deref(), e.owned, e.count, e.detail.as_deref())).collect();
        assert_eq!(
            decos,
            [
                (58, Some("Artwork"), Some("Artisan Blacksmith"), true, 0, Some("Destiny +3 · Life +3")),
                (1023, Some("Statue"), Some("Asahr's Mirror"), true, 13, None),
                (5014, Some("Colossus"), Some("Warden Santras"), false, 0, None),
            ]
        );
        std::fs::remove_dir_all(dir).ok();
    }

    /// A folder for a test's data, its own each time, with the one file the data can't do without.
    fn data_dir(files: &[(&str, &str)]) -> std::path::PathBuf {
        static MADE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = MADE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-collection-{}-{n}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("skills.json"), r#"{ "skills": { "1": { "name": "Glide" } } }"#).unwrap();
        for (name, text) in files {
            std::fs::write(dir.join(name), text).unwrap();
        }
        dir
    }

    /// The game's lists at login: skins (with a count of 1), wings (at +2), decorations (not placed).
    fn lists(skins: &[u32], wings: &[u32], decorations: &[u32]) -> meter_core::collection::Collection {
        use meter_core::collection::{Collection, OPCODE_DECORATION_LIST, OPCODE_SKIN_LIST, OPCODE_WING_LIST};
        let list = |ids: &[u32], after: &[u8]| {
            assert!(ids.len() < 128, "a count of one byte");
            let mut p = vec![ids.len() as u8];
            ids.iter().for_each(|id| p.extend(id.to_le_bytes().iter().chain(after)));
            p
        };
        let mut c = Collection::default();
        c.feed(OPCODE_SKIN_LIST, &list(skins, &[1, 0, 0, 0]));
        c.feed(OPCODE_WING_LIST, &list(wings, &[2]));
        c.feed(OPCODE_DECORATION_LIST, &list(decorations, &[0]));
        c
    }

    /// The book of a run of the app in which this character signed in (and it was kept).
    fn signed_in(dir: &std::path::Path, character: &str, mut c: meter_core::collection::Collection) -> CollectionBook {
        let mut book = CollectionBook::load(dir);
        book.sync(character, &mut c);
        CollectionBook::load(dir)
    }

    #[test]
    fn what_the_games_tables_dropped_is_left_out_unless_its_yours() {
        let dir = data_dir(&[
            (
                "wings.json",
                r#"{ "wings": { "1": { "name": "Kept Wings", "faction": "Elyos" }, "2": { "name": "Dropped Wings", "faction": "Elyos", "gone": true },
                                "3": { "name": "Dropped Wings", "faction": "Asmodians", "gone": true } } }"#,
            ),
            (
                "pantheon.json",
                r#"{ "decorations": { "11": { "kind": "frame", "name": "Artwork: Kept" }, "12": { "kind": "frame", "name": "Artwork: Dropped", "gone": true },
                                      "13": { "kind": "statue", "name": "Statue: Dropped", "gone": true } } }"#,
            ),
        ]);
        let data = GameData::load_for_tests(dir.clone());
        // (ID, yours) of each kind, in the list's order.
        let of = |book: &CollectionBook, kind: &str| -> Vec<(u32, bool)> { view(&data, book).entries.iter().filter(|e| e.kind == kind).map(|e| (e.id, e.owned)).collect() };
        let mut book = CollectionBook::load(&dir);
        // Before the game has said what you have: none of them.
        assert_eq!((of(&book, "wings"), of(&book, "pantheon")), (vec![(1, false)], vec![(11, false)]));
        // A character with none of them: they're not among what's missing.
        book = signed_in(&dir, "Alpha", lists(&[], &[1], &[]));
        assert_eq!((of(&book, "wings"), of(&book, "pantheon")), (vec![(1, true)], vec![(11, false)]));
        // Another has some: those stand with the rest, and count; the others stay out.
        book = signed_in(&dir, "Beta", lists(&[], &[3], &[11, 13]));
        assert_eq!((of(&book, "wings"), of(&book, "pantheon")), (vec![(1, true), (3, true)], vec![(11, true), (13, true)]));
        let v = view(&data, &book);
        let wing = v.entries.iter().find(|e| e.id == 3).unwrap();
        assert_eq!((wing.name.as_deref(), wing.faction.as_deref(), wing.count), (Some("Dropped Wings"), Some("Asmodians"), 2));
        // The merchant's item of that name is still those wings.
        assert_eq!(data.wings_named("Dropped Wings"), [2, 3]);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn nothing_you_have_of_our_data_is_left_out() {
        let data = GameData::load_for_tests("../../gamedata".into());
        let dir = data_dir(&[]);
        let shown = |book: &CollectionBook, kind: &str| -> Vec<u32> { view(&data, book).entries.iter().filter(|e| e.kind == kind).map(|e| e.id).collect() };
        let wings: Vec<(u32, bool)> = data.wings().map(|(id, w)| (id, w.gone)).collect();
        let decorations: Vec<(u32, bool)> = data.decorations().map(|(id, d)| (id, d.gone)).collect();
        let (all, kept) = (|l: &[(u32, bool)]| l.iter().map(|(id, _)| *id).collect::<Vec<_>>(), |l: &[(u32, bool)]| l.iter().filter(|(_, gone)| !gone).map(|(id, _)| *id).collect::<Vec<_>>());
        // None of them yours: those the game still has.
        let mut book = signed_in(&dir, "Alpha", lists(&[], &[], &[]));
        assert_eq!((shown(&book, "wings"), shown(&book, "pantheon")), (kept(&wings), kept(&decorations)));
        // All of them yours (in parts: a character each): every one.
        for (n, part) in all(&wings).chunks(100).enumerate() {
            book = signed_in(&dir, &format!("W{n}"), lists(&[], part, &[]));
        }
        for (n, part) in all(&decorations).chunks(100).enumerate() {
            book = signed_in(&dir, &format!("D{n}"), lists(&[], &[], part));
        }
        assert_eq!((shown(&book, "wings"), shown(&book, "pantheon")), (all(&wings), all(&decorations)));
        assert!(view(&data, &book).entries.iter().filter(|e| ["wings", "pantheon"].contains(&e.kind)).all(|e| e.owned));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn skins_the_data_has_no_name_for_are_counted_once_each() {
        let dir = data_dir(&[
            (
                "shop-items.json",
                r#"{ "items": { "1": { "kind": "skin", "name": "Blue Dawn", "slot": "Greatsword", "icon": "Icon_WP_GS_0014_T03" },
                                "2": { "kind": "skin", "name": "Night Out", "slot": "Set", "icon": "Icon_GM_0071_T03_Torso" },
                                "3": { "kind": "skin", "name": "Snow Day", "slot": "Set", "icon": "Icon_GM_Snow_01_Torso", "outfit": 409015 } } }"#,
            ),
            ("gear.json", r#"{ "gear": { "210360027": { "name": "Strange Karma Helm", "icon": "Icon_GM_0063_T03_Helmet" } } }"#),
        ]);
        let data = GameData::load_for_tests(dir.clone());
        let mut book = CollectionBook::load(&dir);
        let count = |book: &CollectionBook| view(&data, book).untied_skins;
        assert_eq!(count(&book), 0, "nothing known yet");
        // A skin item's, a piece of gear's, and two pieces each of two outfits: all have a name.
        book = signed_in(&dir, "Alpha", lists(&[10_014_101, 30_063_103, 30_071_101, 30_071_107, 40_901_501, 40_901_502], &[], &[]));
        assert_eq!(count(&book), 0);
        // Named art (2…, 8…), an outfit and a helm we've no item for.
        book = signed_in(&dir, "Beta", lists(&[10_014_101, 20_008_108, 80_903_101, 40_901_401, 30_064_103], &[], &[]));
        assert_eq!(count(&book), 4);
        // Another character with one of them, and one more: each once.
        book = signed_in(&dir, "Gamma", lists(&[20_008_108, 70_901_102], &[], &[]));
        assert_eq!(count(&book), 5);
        // More pieces of that outfit, whoever has them, are still the one outfit, as on the page;
        // another outfit is another, of the same set number too.
        book = signed_in(&dir, "Delta", lists(&[40_901_402, 40_901_403], &[], &[]));
        assert_eq!(count(&book), 5);
        book = signed_in(&dir, "Epsilon", lists(&[40_901_406, 40_901_301, 40_901_302], &[], &[]));
        let v = view(&data, &book);
        assert_eq!(v.untied_skins, 6);
        // They're no entries, and don't count among them. (Two pieces aren't an outfit.)
        assert_eq!(
            v.entries.iter().map(|e| (e.kind, e.id, e.owned, e.pieces)).collect::<Vec<_>>(),
            [("weapon", 10_014_101, true, None), ("armour", 30_063_103, true, None), ("outfit", 300_711, false, Some((2, 7))), ("outfit", 409_015, false, Some((2, 0)))]
        );
        std::fs::remove_dir_all(dir).ok();
    }

    /// An outfit ("Set") item.
    fn outfit_item(icon: &str, outfit: Option<u32>, pieces: &[u32]) -> ShopItem {
        ShopItem { kind: "skin".into(), name: "Made Up".into(), slot: Some("Set".into()), icon: Some(icon.into()), grade: None, pet: None, skin: None, outfit, pieces: pieces.to_vec() }
    }

    #[test]
    fn an_outfit_is_yours_with_every_piece_of_it_and_never_by_another_s() {
        let dir = data_dir(&[]);
        let data = GameData::load_for_tests(dir.clone());
        let has = |item: &ShopItem, skins: &[u32]| {
            let mut c = lists(skins, &[], &[]);
            let mut book = CollectionBook::load(&dir);
            book.sync("Alpha", &mut c);
            owned(&book, &look_of(&data, item).unwrap())
        };
        // Numbered art (Meteor's Benediction's): kind 3, its seven slots.
        let meteor = outfit_item("Icon_Equip_AR_L_0002_T04_Torso", None, &[]);
        let all: Vec<u32> = (30_002_101..=30_002_107).collect();
        assert_eq!(look_of(&data, &meteor), Some(Look::Outfit(Outfit { number: 300_021, pieces: all.clone() })));
        assert_eq!(owned(&CollectionBook::load(&dir.join("none")), &look_of(&data, &meteor).unwrap()), None, "nothing known yet");
        assert_eq!((has(&meteor, &all), has(&meteor, &all[..6]), has(&meteor, &[])), (Some(true), Some(false), Some(false)));
        // (Kind 4 numbers its sets on its own: these are another outfit.)
        assert_eq!(has(&meteor, &[40_002_103]), Some(false));
        assert_eq!(has(&meteor, &(40_002_101..=40_002_107).collect::<Vec<_>>()), Some(false));
        // Outfits of one set number (a made-up 901): each has its own pieces.
        let first = outfit_item("Icon_GM_MadeUp_03_Torso", Some(409_011), &[40_901_101, 40_901_102, 40_901_105, 40_901_106]);
        let fifth = outfit_item("Icon_GM_MadeUp_07_Torso", Some(409_015), &[40_901_501, 40_901_502, 40_901_503, 40_901_505, 40_901_506]);
        assert_eq!((has(&first, &fifth.pieces), has(&fifth, &fifth.pieces)), (Some(false), Some(true)));
        assert_eq!((has(&first, &first.pieces), has(&fifth, &first.pieces)), (Some(true), Some(false)));
        // Its number alone: none of them is none; with some, it can't be told, but one for every
        // armour slot is all there can be.
        let bare = outfit_item("Icon_GM_MadeUp_07_Torso", Some(409_015), &[]);
        assert_eq!((has(&bare, &first.pieces), has(&bare, &[40_901_501]), has(&bare, &fifth.pieces)), (Some(false), None, None));
        assert_eq!((has(&bare, &(40_901_501..=40_901_507).collect::<Vec<_>>()), has(&bare, &(40_901_401..=40_901_407).collect::<Vec<_>>())), (Some(true), Some(false)));
        // Named art and no number stated: nothing to tell it by.
        assert_eq!(look_of(&data, &outfit_item("Icon_GM_MadeUp_07_Torso", None, &[])), None);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_stated_skin_beats_the_icons_and_stands_by_its_items_slot() {
        // Made-up looks: the skeleton's greaves have set 903's picture for a stand-in.
        let dir = data_dir(&[
            (
                "shop-items.json",
                r#"{ "items": { "7": { "kind": "skin", "name": "Skeleton", "slot": "Greaves", "icon": "Icon_GM_0903_T02_Pants", "skin": 40902302 },
                                "1": { "kind": "skin", "name": "Chess", "slot": "Fist", "icon": "Icon_WP_GT_MadeUp_01", "skin": 20904109 },
                                "2": { "kind": "skin", "name": "Mask", "slot": "Helm", "skin": 80925101 },
                                "3": { "kind": "skin", "name": "Cherries", "slot": "Necklace", "icon": "Icon_ACC_NL_MadeUp_01", "skin": 60912103 },
                                "4": { "kind": "skin", "name": "Squirrel", "slot": "Shoulder", "skin": 70901103 },
                                "5": { "kind": "skin", "name": "Beard", "slot": "Facewear", "icon": "Icon_DECO_MW_0917", "skin": 70917102 },
                                "6": { "kind": "skin", "name": "Untied", "slot": "Facewear", "icon": "Icon_DECO_MW_Odd" } } }"#,
            ),
            ("gear.json", r#"{ "gear": { "210260001": { "name": "Journey Greaves", "icon": "Icon_GM_0903_T02_Pants" } } }"#),
        ]);
        let data = GameData::load_for_tests(dir.clone());
        assert_eq!(skin_of(data.shop_item(7).unwrap()), Some(40_902_302));
        let book = signed_in(&dir, "Alpha", lists(&[30_903_102, 20_904_109, 70_901_103], &[], &[]));
        assert_eq!(owned(&book, &look_of(&data, data.shop_item(7).unwrap()).unwrap()), Some(false), "set 903's own greaves aren't the skeleton's");
        let v = view(&data, &book);
        assert_eq!(v.untied_skins, 0);
        let shelves: Vec<_> = v.entries.iter().map(|e| (e.id, e.kind, e.slot.as_deref().unwrap(), e.name.as_deref().unwrap(), e.owned)).collect();
        assert_eq!(
            shelves,
            [
                (20_904_109, "weapon", "Fist", "Chess", true),
                (30_903_102, "armour", "Greaves", "Journey Greaves", true),
                (40_902_302, "armour", "Greaves", "Skeleton", false),
                (60_912_103, "accessory", "Necklace", "Cherries", false),
                (70_901_103, "accessory", "Shoulder", "Squirrel", true),
                (70_917_102, "accessory", "Facewear", "Beard", false),
                (80_925_101, "armour", "Helm", "Mask", false),
            ]
        );
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn no_outfit_we_ship_is_had_by_another_s_pieces() {
        let data = GameData::load_for_tests("../../gamedata".into());
        let mut outfits: BTreeMap<u32, (String, Vec<u32>)> = BTreeMap::new();
        // A Set's pieces that have items of their own, by name.
        let mut named: BTreeMap<&str, BTreeSet<u32>> = BTreeMap::new();
        for (_, item) in data.shop_items().filter(|(_, i)| i.slot.as_deref().is_some_and(|s| ARMOUR.contains(&s))) {
            named.entry(&item.name).or_default().extend(skin_of(item).filter(|s| OUTFITS.contains(&(s / 10_000_000))));
        }
        let mut checked = 0;
        for (id, item) in data.shop_items().filter(|(_, i)| i.slot.as_deref() == Some("Set")) {
            let Some(o) = outfit_of(item) else { continue };
            assert!(o.pieces.iter().all(|p| p / 100 == o.number), "{id}: a piece of another outfit's number");
            if let Some(mine) = named.get(item.name.as_str()).filter(|m| !m.is_empty() && !o.pieces.is_empty()) {
                assert!(mine.iter().all(|p| o.pieces.contains(p)), "{id}: {} isn't what its pieces' items say: {mine:?}", item.name);
                checked += 1;
            }
            let was = outfits.insert(o.number, (item.name.clone(), o.pieces.clone()));
            assert!(was.as_ref().is_none_or(|(name, _)| *name == item.name), "{id}: {was:?} has its number");
        }
        assert!(outfits.len() >= 102 && checked >= 99, "{} outfits, {checked} with items for their pieces", outfits.len());
        // With every skin there can be but one of its own pieces, it isn't had, and all the rest are.
        let every: BTreeMap<u32, u16> = outfits.values().flat_map(|(_, p)| p).copied().chain((1..700).flat_map(|set| (40_000_101 + set * 1000)..(40_000_108 + set * 1000))).map(|s| (s, 1)).collect();
        for (number, (name, pieces)) in outfits.iter().filter(|(_, (_, p))| !p.is_empty()) {
            let outfit = Outfit { number: *number, pieces: pieces.clone() };
            let mut but_one = every.clone();
            but_one.remove(&pieces[0]);
            assert!(!outfit.whole(outfit.had(&but_one)), "{name} without {}", pieces[0]);
            assert!(outfit.whole(outfit.had(&every)), "{name}");
        }
    }

    #[test]
    fn no_skin_we_ship_is_two_names() {
        let data = GameData::load_for_tests("../../gamedata".into());
        let mut names: BTreeMap<u32, (u32, &ShopItem)> = BTreeMap::new();
        for (id, item) in data.shop_items().filter(|(_, i)| i.kind == "skin" && i.slot.as_deref() != Some("Set")) {
            let Some(skin) = skin_of(item) else { continue };
            let (first, one) = *names.entry(skin).or_insert((id, item));
            assert_eq!((&one.name, &one.slot), (&item.name, &item.slot), "{skin} is items {first} and {id}");
        }
        assert!(names.len() > 1_300, "{}", names.len());
    }

    #[test]
    fn set_numbers_come_from_icon_names() {
        assert_eq!(set_of("Icon_GM_0067_T05_Torso"), Some(67));
        assert_eq!(set_of("Icon_Equip_AR_L_0001_T04_Cape"), Some(1));
        assert_eq!(set_of("Icon_WP_SW_0001_T03"), Some(1));
        assert_eq!(set_of("Icon_Equip_WP_L_GS_0108_T06"), Some(108));
        assert_eq!(set_of("Icon_ACC_ER_0005"), Some(5));
        // Named, not numbered: unknown.
        assert_eq!(set_of("Icon_GM_DebGuard_01_Torso"), None);
        assert_eq!(set_of("Icon_AR_Part_GM_ZikelS1_01"), None);
        assert_eq!(set_of("Icon_Item_Currency_Box_Weapon"), None);
    }

    #[test]
    fn skins_as_the_game_numbered_them_when_looted() {
        // The Strange Karma Bow and Helm, looted 2026-10-26: skins 10014104 and 30063103.
        assert_eq!(skin_of_gear(110_450_035, "Icon_WP_BW_0014_T03"), Some((10_014_104, "Bow")));
        assert_eq!(skin_of_gear(210_360_027, "Icon_GM_0063_T03_Helmet"), Some((30_063_103, "Helm")));
        // A skin item for the same looks.
        assert_eq!(skin_of_slot(14, "Bow"), Some(10_014_104));
        assert_eq!(skin_of_slot(63, "Helm"), Some(30_063_103));
        // Verdant Leaf: its necklace (103), its earrings (101).
        assert_eq!(skin_of_slot(5, "Necklace"), Some(50_005_103));
        assert_eq!(skin_of_slot(5, "Earrings"), Some(50_005_101));
        assert_eq!(skin_of_gear(310_100_001, "Icon_ACC_NL_0005"), Some((50_005_103, "Necklace")));
        // A ring has no skin; nor a shield.
        assert_eq!(skin_of_gear(310_300_001, "Icon_ACC_Ring_0005"), None);
        assert_eq!(skin_of_slot(7, "Eyewear"), Some(70_007_101));
        assert_eq!(skin_of_slot(5, "Shoulder"), None);
        // The Brawler's weapon: a skin item's (Abandoned Legacy), and the gear of its art.
        assert_eq!(skin_of_slot(6, "Fist"), Some(10_006_109));
        assert_eq!(skin_of_gear(110_930_120, "Icon_WP_GT_0006_T04"), Some((10_006_109, "Fist")));
        // Season 2's Leaping Daeva gear numbers its kinds otherwise: 10, 20 and 30.
        assert_eq!(skin_of_gear(100_930_001, "Icon_WP_GT_0028_T05"), Some((10_028_109, "Fist")));
        assert_eq!(skin_of_gear(200_330_001, "Icon_GM_0063_T03_Helmet"), Some((30_063_103, "Helm")));
        assert_eq!(skin_of_gear(300_130_001, "Icon_ACC_NL_0005"), Some((50_005_103, "Necklace")));
        assert_eq!(skin_of_gear(300_230_001, "Icon_ACC_ER_0005"), Some((50_005_101, "Earrings")));
        // Neither is a guard, nor a tenth weapon.
        assert_eq!(skin_of_gear(105_030_001, "Icon_Weapon_Guarder_U_0003"), None);
        assert_eq!(skin_of_gear(111_030_001, "Icon_WP_XX_0006_T04"), None);
    }

    #[test]
    fn every_numbered_skin_we_ship_ties_to_a_skin() {
        let data = GameData::load_for_tests("../../gamedata".into());
        let mut slots: std::collections::BTreeSet<&str> = Default::default();
        for (id, item) in data.shop_items().filter(|(_, i)| i.kind == "skin") {
            let slot = item.slot.as_deref().unwrap_or_default();
            slots.insert(slot);
            // (These two are only tied where the data states their skin.)
            if item.icon.as_deref().and_then(set_of).is_none() || ["Facewear", "Shoulder"].contains(&slot) {
                continue;
            }
            assert!(look_of(&data, item).is_some(), "{id}: {} ({slot})", item.name);
        }
        // A slot the game adds (as it did the Fist) is missed here, not by a player.
        for slot in slots {
            assert!(["Set", "Facewear", "Shoulder"].contains(&slot) || skin_of_slot(1, slot).is_some(), "no skin slot for {slot}");
        }
    }
}
