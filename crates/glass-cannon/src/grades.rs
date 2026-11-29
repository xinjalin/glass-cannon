//! Gear grades for the inspect window: how close a piece's lines come to what Korea's top
//! players of the class carry on that slot.
//!
//! The method is the one kisk.app describes for its grades, on the counts it uses
//! (cielui.com's, of Korea's ranked players' gear from NC's armory; `line-shares.json`):
//!
//! - a line counts the share of the class's top players who carry it on that slot, times
//!   its roll over the largest roll the slot has of it (a skill line: its share);
//! - a piece's score is its lines' sum over the best piece of its slot: as many of the
//!   most carried lines as top players' pieces carry, at their largest rolls. 100 is that
//!   piece; a line under the eight most carried counts as nothing;
//! - the letters are kisk's bands.
//!
//! An Arcana has no lines, only skills with levels, and cielui doesn't count the skills
//! top players' Arcana carry. So an Arcana is graded by a stand-in of our own (see
//! [`LineShares::grade_arcana`]): each skill counts by how widely the class's top players
//! carry it on their gear, times its level. It isn't kisk's Arcana grade.
//!
//! Nothing is projected: a line that isn't fully bound counts at its size now. The counts
//! come three ways, and the window swaps between them: top players' PvE gear, their PvP
//! gear, or all of it. Our scores can differ a little from kisk's own (its counts are of
//! another day, and how many lines its best piece has isn't published).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Whose gear a piece is held against: top players' PvE gear, PvP gear, or all of it.
pub const MODES: [&str; 3] = ["pve", "pvp", "all"];

/// The letters, by the least score that earns each (kisk's bands).
pub const LETTERS: [(f64, &str); 7] = [(90.0, "BiS"), (55.0, "S+"), (35.0, "S"), (22.0, "A"), (12.0, "B"), (5.0, "C"), (0.0, "D")];

pub fn letter(score: f64) -> &'static str {
    LETTERS.iter().find(|(least, _)| score >= *least).map_or("D", |(_, l)| l)
}

/// `line-shares.json`: who carries what (see `packet-lab line-shares`).
#[derive(Debug, Default, Deserialize)]
pub struct LineShares {
    #[serde(default)]
    source: Source,
    /// How many lines the best piece of each slot has.
    #[serde(default)]
    lines: BTreeMap<String, usize>,
    /// The largest roll of each line (by stat ID) on each slot.
    #[serde(default)]
    largest: BTreeMap<String, BTreeMap<String, f64>>,
    #[serde(default)]
    modes: BTreeMap<String, Mode>,
}

#[derive(Debug, Default, Deserialize)]
struct Source {
    /// The day the counts are of.
    #[serde(default)]
    taken: String,
}

#[derive(Debug, Default, Deserialize)]
struct Mode {
    #[serde(default)]
    classes: BTreeMap<String, Class>,
}

#[derive(Debug, Default, Deserialize)]
struct Class {
    #[serde(default)]
    players: u64,
    #[serde(default)]
    slots: BTreeMap<String, Slot>,
}

#[derive(Debug, Default, Deserialize)]
struct Slot {
    /// How many pieces were counted.
    sample: u64,
    /// How many of them carry each line, by stat ID.
    #[serde(default)]
    stats: BTreeMap<String, u64>,
    /// And each skill, by its ID.
    #[serde(default)]
    skills: BTreeMap<String, u64>,
}

/// A line's part in a grade.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct LineGrade {
    /// The share of the class's top players who carry it on this slot (0 to 1; 0 when it
    /// isn't among the eight most carried).
    pub share: f64,
    /// Its roll over the slot's largest (0 to 1; 1 for a skill).
    pub of_largest: f64,
}

/// A piece's grade.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Grade {
    /// 0 to 100: 100 is the best piece of the slot.
    pub score: f64,
    pub letter: &'static str,
}

/// What a piece was held against, for the window to say.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Against {
    pub mode: String,
    /// How many of the class's players were counted.
    pub players: u64,
}

/// The slot's name in the counts, by the index's slot number (both earrings are
/// "Earring"). None for a slot that isn't graded (belt, amulet, runes, Arcana).
pub fn slot_key(slot: u64) -> Option<&'static str> {
    Some(match slot {
        1 => "MainHand",
        2 => "SubHand",
        3 => "Helmet",
        4 => "Shoulder",
        5 => "Torso",
        6 => "Pants",
        7 => "Gloves",
        8 => "Boots",
        19 => "Cape",
        10 => "Necklace",
        11 | 12 => "Earring",
        13 | 14 => "Ring",
        15 | 16 => "Bracelet",
        _ => return None,
    })
}

/// The Arcana slots, by the index's slot number.
pub fn is_arcana(slot: u64) -> bool {
    (41..=45).contains(&slot)
}

/// A roll as a number: "9.7%", "+31", "1,204".
pub fn roll(value: &str) -> Option<f64> {
    let cleaned: String = value.chars().filter(|c| c.is_ascii_digit() || matches!(c, '.' | '-')).collect();
    cleaned.parse().ok().filter(|v: &f64| v.is_finite())
}

impl LineShares {
    pub fn taken(&self) -> &str {
        &self.source.taken
    }

    /// There are counts to grade by.
    pub fn any(&self) -> bool {
        self.modes.values().any(|m| !m.classes.is_empty())
    }

    fn class(&self, mode: &str, class: &str) -> Option<&Class> {
        self.modes.get(mode)?.classes.iter().find(|(name, _)| name.eq_ignore_ascii_case(class.trim())).map(|(_, c)| c)
    }

    /// Whose gear a class is held against in this mode, if there are counts for it.
    pub fn against(&self, mode: &str, class: &str) -> Option<Against> {
        self.class(mode, class).map(|c| Against { mode: mode.to_string(), players: c.players })
    }

    /// How widely a class's top players carry each skill on their gear: its share on the
    /// slot that carries it most.
    fn skill_shares(&self, mode: &str, class: &str) -> Option<BTreeMap<&str, f64>> {
        let c = self.class(mode, class)?;
        let mut most: BTreeMap<&str, f64> = BTreeMap::new();
        for slot in c.slots.values().filter(|s| s.sample > 0) {
            for (id, count) in &slot.skills {
                let share = (*count as f64 / slot.sample as f64).min(1.0);
                let now = most.entry(id.as_str()).or_insert(0.0);
                *now = now.max(share);
            }
        }
        Some(most)
    }

    /// Grades an Arcana by its skills (ID and level) and how far it can be enchanted. A
    /// stand-in, since nobody counts the skills top players' Arcana carry:
    ///
    /// - a skill counts how widely the class's top players carry it on their gear (its
    ///   share on the slot that carries it most), times its level;
    /// - the best Arcana has the class's four most carried skills, each at level 1, and
    ///   every level enchanting adds on the most carried of them (an Arcana's skills
    ///   start at 1 and each enchant raises one of them: every +5 seen has nine levels
    ///   over its four skills).
    ///
    /// Each skill's part: its share, and its level over the most a skill could have.
    pub fn grade_arcana(&self, mode: &str, class: &str, skills: &[(u64, u64)], max_enchant: u64) -> Option<(Grade, Vec<LineGrade>)> {
        let shares = self.skill_shares(mode, class)?;
        let mut most: Vec<f64> = shares.values().copied().collect();
        most.sort_by(|a, b| b.total_cmp(a));
        let top = (1 + max_enchant) as f64;
        let best: f64 = most.iter().take(4).enumerate().map(|(i, s)| if i == 0 { *s } else { s / top }).sum();
        if best <= 0.0 || skills.is_empty() {
            return None;
        }
        let parts: Vec<LineGrade> = skills.iter().map(|(id, level)| LineGrade { share: shares.get(id.to_string().as_str()).copied().unwrap_or(0.0), of_largest: (*level as f64 / top).min(1.0) }).collect();
        let score = (100.0 * parts.iter().map(|p| p.share * p.of_largest).sum::<f64>() / best).clamp(0.0, 100.0);
        Some((Grade { score, letter: letter(score) }, parts))
    }

    /// Grades a piece: its stat lines (stat ID and roll as written) and the skills it
    /// raises (by ID), for a class, on a slot. Each line's part comes back in the order
    /// given (stats, then skills). None when there are no counts for the class or slot.
    pub fn grade(&self, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64]) -> Option<(Grade, Vec<LineGrade>)> {
        let key = slot_key(slot)?;
        let c = self.class(mode, class)?;
        let counted = c.slots.get(key).filter(|s| s.sample > 0)?;
        let share = |count: u64| (count as f64 / counted.sample as f64).min(1.0);
        // The best piece: the most carried lines, stats and skills alike, as many as top
        // players' pieces carry, each at its largest roll.
        let mut shares: Vec<f64> = counted.stats.values().chain(counted.skills.values()).map(|c| share(*c)).collect();
        shares.sort_by(|a, b| b.total_cmp(a));
        let best: f64 = shares.iter().take(self.lines.get(key).copied().unwrap_or(shares.len()).max(1)).sum();
        if best <= 0.0 {
            return None;
        }
        let largest = self.largest.get(key);
        let mut parts = Vec::with_capacity(stats.len() + skills.len());
        for (id, value) in stats {
            let most = largest.and_then(|l| l.get(*id)).copied().filter(|v| *v > 0.0);
            let of_largest = match (roll(value), most) {
                (Some(v), Some(most)) => (v / most).clamp(0.0, 1.0),
                _ => 0.0,
            };
            parts.push(LineGrade { share: counted.stats.get(*id).map_or(0.0, |c| share(*c)), of_largest });
        }
        for id in skills {
            parts.push(LineGrade { share: counted.skills.get(&id.to_string()).map_or(0.0, |c| share(*c)), of_largest: 1.0 });
        }
        let score = (100.0 * parts.iter().map(|p| p.share * p.of_largest).sum::<f64>() / best).clamp(0.0, 100.0);
        Some((Grade { score, letter: letter(score) }, parts))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Chanters' boots, as the counts have them, with a best piece of three lines.
    fn shares() -> LineShares {
        serde_json::from_value(serde_json::json!({
            "source": { "taken": "2026-11-27" },
            "lines": { "Boots": 3 },
            "largest": { "Boots": { "MoveSpeed": 29.4, "Perfect": 6.4, "WeaponFixingDamage": 23.0, "Critical": 25.0 } },
            "modes": {
                "pve": { "classes": { "Chanter": { "players": 758, "slots": { "Boots": {
                    "sample": 700, "stats": { "MoveSpeed": 700, "Perfect": 630, "WeaponFixingDamage": 560, "Critical": 70 }, "skills": { "18760000": 560, "18750000": 350 } } } } } },
                "pvp": { "classes": { "Chanter": { "players": 300, "slots": { "Boots": { "sample": 100, "stats": { "MoveSpeed": 100, "Critical": 50 }, "skills": {} } } } } }
            }
        }))
        .unwrap()
    }

    #[test]
    fn a_piece_is_scored_against_the_best_of_its_slot() {
        let s = shares();
        // The best piece: move speed (100%), perfect (90%) and attack or the skill (80%).
        let best = 1.0 + 0.9 + 0.8;
        // Move speed a third of the largest roll, a line nobody carries, a skill 80% carry
        // and one nobody does.
        let (grade, parts) = s.grade("pve", "Chanter", 8, &[("MoveSpeed", "9.8%"), ("Block", "26")], &[18_760_000, 18_730_000]).unwrap();
        assert_eq!(parts.len(), 4);
        assert!((parts[0].share - 1.0).abs() < 1e-9 && (parts[0].of_largest - 9.8 / 29.4).abs() < 1e-9);
        assert_eq!((parts[1].share, parts[1].of_largest), (0.0, 0.0));
        assert_eq!((parts[2].share, parts[2].of_largest, parts[3].share), (0.8, 1.0, 0.0));
        let want = 100.0 * (9.8 / 29.4 + 0.8) / best;
        assert!((grade.score - want).abs() < 1e-9, "{} vs {want}", grade.score);
        assert_eq!(grade.letter, "S");
        // The best piece itself is 100; a roll past the largest doesn't count for more.
        let (top, _) = s.grade("pve", "chanter", 8, &[("MoveSpeed", "29.4%"), ("Perfect", "7"), ("WeaponFixingDamage", "+23")], &[]).unwrap();
        assert_eq!((top.score, top.letter), (100.0, "BiS"));
        // Nothing anyone carries: 0, a D.
        let (none, _) = s.grade("pve", "Chanter", 8, &[("Block", "26")], &[]).unwrap();
        assert_eq!((none.score, none.letter), (0.0, "D"));
    }

    #[test]
    fn an_arcana_is_graded_by_its_skills_and_their_levels() {
        let s = shares();
        // On Chanters' gear: one skill 80% carry, one 50%; a +5 Arcana's best is the first at
        // level 6 and the second at 1.
        let best = 0.8 + 0.5 / 6.0;
        let (grade, parts) = s.grade_arcana("pve", "Chanter", &[(18_760_000, 4), (18_750_000, 2), (18_730_000, 3)], 5).unwrap();
        assert_eq!(parts.iter().map(|p| p.share).collect::<Vec<_>>(), [0.8, 0.5, 0.0]);
        assert!((parts[0].of_largest - 4.0 / 6.0).abs() < 1e-9);
        let want = 100.0 * (0.8 * 4.0 + 0.5 * 2.0) / 6.0 / best;
        assert!((grade.score - want).abs() < 1e-9 && grade.letter == "S+", "{} vs {want}", grade.score);
        // The best one is 100; one with skills nobody carries is 0.
        assert_eq!(s.grade_arcana("pve", "Chanter", &[(18_760_000, 6), (18_750_000, 1)], 5).unwrap().0.score, 100.0);
        assert_eq!(s.grade_arcana("pve", "Chanter", &[(1, 9)], 5).unwrap().0.letter, "D");
        // No skills, a class without counts, a mode with no skills on gear: no grade.
        assert!(s.grade_arcana("pve", "Chanter", &[], 5).is_none());
        assert!(s.grade_arcana("pve", "Templar", &[(18_760_000, 1)], 5).is_none());
        assert!(s.grade_arcana("pvp", "Chanter", &[(18_760_000, 1)], 5).is_none());
        assert!(is_arcana(41) && is_arcana(45) && !is_arcana(8) && !is_arcana(46));
    }

    #[test]
    fn the_same_piece_grades_differently_by_mode() {
        let s = shares();
        let piece: [(&str, &str); 1] = [("Critical", "25")];
        let pve = s.grade("pve", "Chanter", 8, &piece, &[]).unwrap().0.score;
        let pvp = s.grade("pvp", "Chanter", 8, &piece, &[]).unwrap().0.score;
        assert!((pve - 100.0 * 0.1 / 2.7).abs() < 1e-9 && (pvp - 100.0 * 0.5 / 1.5).abs() < 1e-9);
        assert_eq!(s.against("pvp", "Chanter"), Some(Against { mode: "pvp".into(), players: 300 }));
    }

    #[test]
    fn what_has_no_counts_isnt_graded() {
        let s = shares();
        assert!(s.grade("pve", "Templar", 8, &[], &[]).is_none());
        assert!(s.grade("all", "Chanter", 8, &[], &[]).is_none());
        // Gloves aren't in these counts; a belt and an Arcana are never graded.
        assert!(s.grade("pve", "Chanter", 7, &[], &[]).is_none());
        assert_eq!((slot_key(17), slot_key(41), slot_key(22), slot_key(12), slot_key(14)), (None, None, None, Some("Earring"), Some("Ring")));
        assert!(!LineShares::default().any() && s.any());
        assert_eq!(s.taken(), "2026-11-27");
    }

    /// The file the app ships: every mode has every class, each graded slot has its count
    /// of lines and largest rolls, and a piece comes out with a score.
    #[test]
    fn the_shipped_counts_grade_every_class_in_every_mode() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/line-shares.json")).unwrap();
        let s: LineShares = serde_json::from_str(&text).unwrap();
        assert!(s.any() && s.taken().len() == 10);
        for mode in MODES {
            for class in ["Gladiator", "Templar", "Assassin", "Ranger", "Sorcerer", "Spiritmaster", "Cleric", "Chanter", "Fighter"] {
                assert!(s.against(mode, class).is_some_and(|a| a.players > 100), "{mode} {class}");
                for slot in [1, 2, 3, 4, 5, 6, 7, 8, 19, 10, 11, 13] {
                    let key = slot_key(slot).unwrap();
                    assert!(s.lines.get(key).is_some_and(|n| (5..=8).contains(n)) && s.largest.contains_key(key), "{key}");
                    let (grade, _) = s.grade(mode, class, slot, &[("WeaponFixingDamage", "10")], &[]).unwrap_or_else(|| panic!("{mode} {class} {key}"));
                    assert!((0.0..=100.0).contains(&grade.score));
                }
            }
        }
        // Every top Chanter has move speed on their PvE boots.
        let (_, parts) = s.grade("pve", "Chanter", 8, &[("MoveSpeed", "29.4%")], &[]).unwrap();
        assert!(parts[0].share > 0.95 && parts[0].of_largest == 1.0);
    }

    #[test]
    fn letters_and_rolls() {
        assert_eq!([95.0, 90.0, 60.0, 40.0, 22.0, 21.9, 5.0, 0.0].map(letter), ["BiS", "BiS", "S+", "S", "A", "B", "C", "D"]);
        assert_eq!((roll("9.7%"), roll("+31"), roll("1,204"), roll(""), roll("n/a")), (Some(9.7), Some(31.0), Some(1204.0), None, None));
    }
}
