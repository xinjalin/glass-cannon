//! The catalog of bosses' usual enrage limits (`gamedata/boss-enrage.json`), for the few
//! seconds of a pull before the game says the boss's own time (see
//! [`meter_core::enrage`]). The game's time always wins: the catalog only fills the gap,
//! and the frame marks it as approximate. A boss not in it, or in it with no limit, shows
//! nothing.

use std::collections::HashMap;

use meter_core::enrage::EnrageView;
use serde::Deserialize;

pub const FILE: &str = "boss-enrage.json";

#[derive(Debug, Default, Clone, Deserialize)]
pub struct Catalog {
    #[serde(default)]
    bosses: HashMap<u32, Entry>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Entry {
    /// Seconds from the into-combat message to the enrage; None: no timed enrage.
    #[serde(default)]
    pub limit_s: Option<u32>,
    /// "recordings" or "guide".
    #[serde(default)]
    pub source: String,
}

impl Catalog {
    pub fn get(&self, mob_type: u32) -> Option<&Entry> {
        self.bosses.get(&mob_type)
    }

    /// The usual limit on a boss's frame while the game hasn't said its time this pull, and
    /// only when the meter saw that pull begin.
    pub fn annotate(&self, mob_type: Option<u32>, view: &mut EnrageView) {
        if view.at_us.is_some() || !view.pull_seen {
            return;
        }
        let entry = mob_type.and_then(|m| self.get(m)).filter(|e| e.limit_s.is_some());
        view.expected_s = entry.and_then(|e| e.limit_s);
        view.expected_from = entry.map(|e| e.source.clone());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Where an entry's limit comes from.
    const SOURCES: [&str; 2] = ["recordings", "guide"];

    fn shipped() -> (Catalog, serde_json::Value, serde_json::Value) {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata");
        let read = |f: &str| std::fs::read_to_string(dir.join(f)).unwrap();
        let text = read(FILE);
        (serde_json::from_str(&text).unwrap(), serde_json::from_str(&text).unwrap(), serde_json::from_str(&read("npcs.json")).unwrap())
    }

    #[test]
    fn every_catalog_boss_is_a_boss_with_a_whole_minute_limit_and_a_source() {
        let (catalog, raw, npcs) = shipped();
        assert!(!catalog.bosses.is_empty());
        for (id, e) in raw["bosses"].as_object().unwrap() {
            let mob: u32 = id.parse().unwrap();
            let npc = &npcs["npcs"][id];
            assert_eq!(npc["boss"].as_bool(), Some(true), "{id} is a boss in npcs.json");
            assert_eq!(npc["name"].as_str(), e["name"].as_str(), "{id}'s name as npcs.json has it");
            let entry = catalog.get(mob).unwrap();
            assert!(entry.limit_s.is_none_or(|s| s > 0 && s % 60 == 0), "{id}: a whole number of minutes, or null");
            assert!(SOURCES.contains(&entry.source.as_str()), "{id}: where it's from");
            assert!(e["note"].as_str().is_some_and(|n| !n.is_empty()), "{id}: a note saying how it's known");
            // A guide's figure says which guide.
            if entry.source == "guide" {
                assert!(e["note"].as_str().unwrap().contains("guide"), "{id}");
            }
        }
    }

    /// A boss in a fight whose pull the meter saw.
    fn pulled() -> EnrageView {
        EnrageView { pull_seen: true, ..Default::default() }
    }

    #[test]
    fn the_catalog_fills_in_only_until_the_game_says() {
        let (catalog, _, _) = shipped();
        // Vakron [Hard]: 4:00, from our recordings.
        let mut v = pulled();
        catalog.annotate(Some(2_320_812), &mut v);
        assert_eq!((v.expected_s, v.expected_from.as_deref()), (Some(240), Some("recordings")));
        // Terminator Bargott: 10:00 since December (8:00 in November, as the guide has it).
        let mut v = pulled();
        catalog.annotate(Some(2_301_208), &mut v);
        assert_eq!((v.expected_s, v.expected_from.as_deref()), (Some(600), Some("recordings")));
        // Eternal Ludra: 10:00 in both modes.
        for ludra in [2_301_014, 2_300_290] {
            let mut v = pulled();
            catalog.annotate(Some(ludra), &mut v);
            assert_eq!((v.expected_s, v.expected_from.as_deref()), (Some(600), Some("recordings")));
        }
        // The game's time came: nothing from the catalog.
        let mut v = EnrageView { at_us: Some(1), ..pulled() };
        catalog.annotate(Some(2_320_812), &mut v);
        assert_eq!((v.expected_s, v.expected_from), (None, None));
        // A middle boss (no timed enrage) and a boss not in the catalog: nothing.
        for mob in [Some(2_300_810), Some(2_400_002), None] {
            let mut v = pulled();
            catalog.annotate(mob, &mut v);
            assert_eq!((v.expected_s, v.expected_from), (None, None));
        }
    }

    #[test]
    fn a_fight_joined_under_way_gets_nothing_from_the_catalog() {
        // The meter didn't see its pull (the app started mid-fight, or the boss was being
        // fought when it came into view): it may be past its limit, and the game's time
        // for it won't come.
        let (catalog, _, _) = shipped();
        let mut v = EnrageView::default();
        catalog.annotate(Some(2_980_177), &mut v);
        assert_eq!((v.expected_s, v.expected_from), (None, None));
    }

    #[test]
    fn a_catalog_missing_or_partial_reads() {
        let c: Catalog = serde_json::from_str("{}").unwrap();
        assert!(c.get(2_300_812).is_none());
        let c: Catalog = serde_json::from_str(r#"{ "bosses": { "2300812": {} } }"#).unwrap();
        assert_eq!(c.get(2_300_812).map(|e| e.limit_s), Some(None));
    }
}
