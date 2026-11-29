//! `packet-lab line-shares`: writes `gamedata/line-shares.json`, which the inspect window
//! grades gear by, from two sources.
//!
//! - **Who carries what**: cielui.com counts the gear of Korea's ranked players from NC's
//!   own armory, for PvE gear, PvP gear and both together, and lists the eight
//!   soul-binding lines and eight skills each slot carries most. One request a class and
//!   mode (27), a second apart. Kept, per mode and class and slot: how many pieces were
//!   counted, and how many of them carry each line (by the stat's ID, the same the
//!   official character index uses) and each skill (by its ID).
//! - **The largest rolls**: a scraped item database gives every piece's random lines with
//!   the range each can roll ("Might": "16-25"). Kept, per slot: the largest any item of
//!   the slot can roll of each line. (cielui shows a value beside each line too, but it
//!   is Korea's, several times what the global game's items roll.)
//!
//! Beside them, each stat's name and how many lines the best piece of a slot has: six,
//! which is what brings kisk.app's own grades out (a +15 guard with three of its lines at
//! 47, a pair of boots with move speed and one skill at 33, in November 2026). The best
//! piece of a slot is that many of the most carried lines at their largest rolls.
//! Manastones, and the slots the global game doesn't have, aren't kept.
//!
//! - **The lines only the global game has on a slot** ([`GLOBAL`]): its accessories roll
//!   Might and Precision (and earrings Move Speed, necklaces Combat Speed), its chest
//!   pieces Perfect Chance, and so on, where Korea's gear of the slot doesn't, so
//!   cielui counts nobody carrying them there and they'd count as nothing. kisk.app's
//!   own table of shares (kisk.app/scoring) has each at the share the class carries it
//!   on the slot Korea's gear does roll it; the table here is those lines, slot by
//!   slot, and the app gives each the class's share on the slot that carries it most.
//!   A line the counts do have on the slot keeps its count.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};

const API: &str = "https://cielui.com/api/item-stats";
pub const MODES: [&str; 3] = ["pve", "pvp", "all"];
/// The classes, as the official index names them in English and as cielui asks for them.
const CLASSES: [(&str, &str); 9] = [
    ("Gladiator", "검성"),
    ("Templar", "수호성"),
    ("Assassin", "살성"),
    ("Ranger", "궁성"),
    ("Sorcerer", "마도성"),
    ("Spiritmaster", "정령성"),
    ("Cleric", "치유성"),
    ("Chanter", "호법성"),
    ("Fighter", "권성"),
];
/// The slots graded (cielui's names for them, which are the index's without the number).
const SLOTS: [&str; 13] = ["MainHand", "SubHand", "Helmet", "Shoulder", "Torso", "Pants", "Gloves", "Boots", "Cape", "Necklace", "Earring", "Ring", "Bracelet"];
/// How many lines the best piece of a slot has (see the top of this file).
const BEST_LINES: u64 = 6;
/// The lines (by stat ID) the global game's gear rolls on a slot that Korea's doesn't:
/// the ones kisk.app's table of shares has on a slot that cielui's counts never do, for
/// any class or mode (November 2026). Perfect Chance, Weapon Damage Tolerance, Double
/// Chance, Combat Speed, Might, Precision, Move Speed.
const GLOBAL: [(&str, &[&str]); 6] = [
    ("Torso", &["Perfect", "DecreaseWeaponDamage"]),
    ("Helmet", &["DecreaseWeaponDamage"]),
    ("Shoulder", &["HardHit"]),
    ("Necklace", &["CombatSpeed", "STR", "AGI"]),
    ("Earring", &["MoveSpeed", "STR", "AGI"]),
    ("Ring", &["STR", "AGI"]),
];
/// The item database's kinds of gear, and the slot each is worn in.
const KINDS: [(&str, &str); 20] = [
    ("Greatsword", "MainHand"),
    ("Longsword", "MainHand"),
    ("Dagger", "MainHand"),
    ("Bow", "MainHand"),
    ("Spellbook", "MainHand"),
    ("Orb", "MainHand"),
    ("Mace", "MainHand"),
    ("Staff", "MainHand"),
    ("Guard", "SubHand"),
    ("Helm", "Helmet"),
    ("Pauldrons", "Shoulder"),
    ("Top", "Torso"),
    ("Legs", "Pants"),
    ("Gloves", "Gloves"),
    ("Shoes", "Boots"),
    ("Cloak", "Cape"),
    ("Necklace", "Necklace"),
    ("Earrings", "Earring"),
    ("Ring", "Ring"),
    ("Bracelet", "Bracelet"),
];
/// The stats a line can be: the ID the index and cielui use, the name the index shows, and
/// the item database's name for it where that differs.
const STATS: [(&str, &str, &str); 50] = [
    ("AGI", "Precision", ""),
    ("AbnormalAccuracy", "Status Effect Accuracy", "Status Effect Chance"),
    ("AbnormalResistance", "Status Effect Resist", ""),
    ("AdditionalHitRate", "Multi-hit Chance", ""),
    ("AmplifyAllDamage", "Damage Boost", ""),
    ("AmplifyCriticalDamage", "Critical Damage Boost", ""),
    ("AmplifyHpHealGet", "Incoming Heal", ""),
    ("AmplifyWeaponDamage", "Weapon Damage Boost", ""),
    ("ArmorDefense", "Defense", ""),
    ("ArmorEvasion", "Evasion", ""),
    ("BackAttackDamage", "Back Attack", ""),
    ("Block", "Block", ""),
    ("CON", "Constitution", ""),
    ("CombatSpeed", "Combat Speed", ""),
    ("Critical", "Critical Hit", ""),
    ("CriticalResist", "Critical Hit Resist", ""),
    ("DEX", "Dexterity", ""),
    ("DamageRatio", "Attack increase", ""),
    ("Death", "Death [Triniel]", ""),
    ("DecreaseCriticalDamage", "Critical Damage Tolerance", ""),
    ("DecreaseDamage", "Damage Tolerance", ""),
    ("DecreaseWeaponDamage", "Weapon Damage Tolerance", ""),
    ("DefenseRatio", "Defense increase", ""),
    ("Destiny", "Destiny [Marchutan]", ""),
    ("Destruction", "Destruction [Zikel]", ""),
    ("FPMax", "Flight Power", ""),
    ("Freedom", "Freedom [Vaizel]", ""),
    ("FrontAttackDamage", "Front Attack", ""),
    ("HPMax", "HP", ""),
    ("HPRegen", "Natural HP Regen", ""),
    ("HardHit", "Double Chance", ""),
    ("HardHitResist", "Double Resist", ""),
    ("INT", "Intelligence", ""),
    ("IgnoreIronWall", "Endurance Penetration", ""),
    ("Illusion", "Illusion [Kaisinel]", ""),
    ("IronWall", "Endurance", ""),
    ("Justice", "Justice [Nezekan]", ""),
    ("Life", "Life [Yustiel]", ""),
    ("MPMax", "MP", ""),
    ("MPRegen", "Natural MP Regen", ""),
    ("MoveSpeed", "Move Speed", ""),
    ("Perfect", "Perfect Chance", ""),
    ("Restoration", "Regeneration", ""),
    ("STR", "Might", ""),
    ("Space", "Space [Israphel]", ""),
    ("Time", "Time [Siel]", ""),
    ("WIS", "Willpower", ""),
    ("WeaponAccuracy", "Accuracy", ""),
    ("WeaponFixingDamage", "Attack", ""),
    ("Wisdom", "Wisdom [Lumiel]", ""),
];

pub fn run(out: &Path, taken: &str, items: &Path, scraped: &str) -> Result<()> {
    let text = fs::read_to_string(items).with_context(|| format!("reading {}", items.display()))?;
    let largest = largest_rolls(&serde_json::from_str(&text).with_context(|| format!("{} isn't JSON", items.display()))?);
    if largest.len() < SLOTS.len() {
        bail!("{} has gear for only {} of the {} slots", items.display(), largest.len(), SLOTS.len());
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(30)).user_agent("glass-cannon-data").build();
    let mut answers = Vec::new();
    for mode in MODES {
        for (class, asked) in CLASSES {
            let url = format!("{API}?mode={mode}&job={}", encode(asked));
            let mut body = Vec::new();
            agent.get(&url).call().with_context(|| format!("asking for {class} ({mode})"))?.into_reader().take(4 << 20).read_to_end(&mut body)?;
            let answer: Value = serde_json::from_slice(&body).with_context(|| format!("{class} ({mode}) isn't JSON"))?;
            if answer["mode"].as_str() != Some(mode) || answer["ready"].as_bool() != Some(true) {
                bail!("{class} ({mode}): not the answer asked for");
            }
            println!("{mode} {class}: {} players", answer["total"]);
            answers.push((mode, class, answer));
            std::thread::sleep(Duration::from_secs(1));
        }
    }
    let (file, unknown) = build(&answers, taken, &largest, scraped)?;
    for line in &unknown {
        println!("note: {line}");
    }
    fs::write(out, serde_json::to_string(&file)? + "\n").with_context(|| format!("writing {}", out.display()))?;
    println!("wrote {}", out.display());
    Ok(())
}

fn encode(s: &str) -> String {
    s.bytes().map(|b| format!("%{b:02X}")).collect()
}

/// The upper end of a random line's range ("16–25", "8.3%–9.6%"), or a single value.
fn most(value: &str) -> Option<f64> {
    let top = value.rsplit(['–', '-']).next()?;
    let cleaned: String = top.chars().filter(|c| c.is_ascii_digit() || *c == '.').collect();
    cleaned.parse().ok().filter(|v: &f64| v.is_finite() && *v > 0.0)
}

/// Per slot and stat ID, the largest roll any item of the slot has of that line, from the
/// item database: each piece of gear says its kind as a key with no value ("Guard": null)
/// beside "Random Effects", and each random line as a range.
fn largest_rolls(items: &Value) -> BTreeMap<&'static str, BTreeMap<&'static str, f64>> {
    let mut largest: BTreeMap<&'static str, BTreeMap<&'static str, f64>> = BTreeMap::new();
    for item in items.as_object().into_iter().flat_map(|all| all.values()) {
        let Some(details) = item["details"].as_object().filter(|d| d.contains_key("Random Effects")) else {
            continue;
        };
        let Some(slot) = KINDS.iter().find(|(kind, _)| details.get(*kind).is_some_and(Value::is_null)).map(|(_, slot)| *slot) else {
            continue;
        };
        for (id, name, theirs) in STATS {
            let key = if theirs.is_empty() { name } else { theirs };
            if let Some(roll) = details.get(key).and_then(Value::as_str).and_then(most) {
                let now = largest.entry(slot).or_default().entry(id).or_insert(0.0);
                *now = now.max(roll);
            }
        }
    }
    largest
}

/// The file, from cielui's answers by mode and class and the largest rolls; and what in
/// the counts has no largest roll to be measured against (a line more than one in twenty
/// carry, which would count as nothing).
fn build(answers: &[(&str, &str, Value)], taken: &str, largest: &BTreeMap<&'static str, BTreeMap<&'static str, f64>>, scraped: &str) -> Result<(Value, Vec<String>)> {
    let mut modes: BTreeMap<&str, Value> = BTreeMap::new();
    let mut unknown: BTreeMap<String, f64> = BTreeMap::new();
    let mut notes: Vec<String> = Vec::new();
    for mode in MODES {
        let mut classes: BTreeMap<&str, Value> = BTreeMap::new();
        for (_, class, answer) in answers.iter().filter(|(m, ..)| *m == mode) {
            let mut slots: BTreeMap<&str, Value> = BTreeMap::new();
            for slot in SLOTS {
                let Some(s) = answer["slots"].as_array().and_then(|all| all.iter().find(|s| s["slot"].as_str() == Some(slot))) else {
                    continue;
                };
                let sample = s["sample"].as_u64().unwrap_or(0);
                if sample == 0 {
                    continue;
                }
                let counts = |key: &str| -> BTreeMap<String, u64> {
                    s[key].as_array().map(|l| l.iter().filter_map(|e| Some((e["sid"].as_str()?.to_string(), e["count"].as_u64().filter(|c| *c > 0)?))).collect()).unwrap_or_default()
                };
                let (stats, skills) = (counts("engrave"), counts("skills"));
                for (id, count) in &stats {
                    let share = *count as f64 / sample as f64;
                    if !largest.get(slot).is_some_and(|l| l.contains_key(id.as_str())) {
                        let most = unknown.entry(format!("{slot} {id}")).or_insert(0.0);
                        *most = most.max(share);
                    }
                }
                slots.insert(slot, json!({ "sample": sample, "stats": stats, "skills": skills }));
            }
            classes.insert(class, json!({ "players": answer["total"], "slots": slots }));
        }
        if classes.is_empty() {
            bail!("no answers for {mode}");
        }
        modes.insert(mode, json!({ "classes": classes }));
    }
    let lines: BTreeMap<&str, u64> = SLOTS.iter().map(|slot| (*slot, BEST_LINES)).collect();
    let names: BTreeMap<&str, &str> = STATS.iter().map(|(id, name, _)| (*id, *name)).collect();
    let global: BTreeMap<&str, &[&str]> = GLOBAL.into_iter().collect();
    // One of them the counts now have on its slot: Korea's gear rolls it there after all.
    for (slot, lines) in GLOBAL {
        for id in lines {
            let carried = modes.values().flat_map(|m| m["classes"].as_object().into_iter().flat_map(|c| c.values())).any(|c| c["slots"][slot]["stats"].get(*id).is_some());
            if carried {
                notes.push(format!("{slot} {id} is counted on Korea's gear now: it no longer needs to be in GLOBAL"));
            }
        }
    }
    let file = json!({
        "source": {
            "site": "https://cielui.com/stats/engrave",
            "taken": taken,
            "what": "How many of Korea's ranked players of each class carry each soul-binding line and skill on each slot (cielui's counts from NC's armory), for PvE gear, PvP gear and all of it. Used without a licence; removed on request.",
            "rolls": format!("The largest roll of each line on each slot: from a scraped item database ({scraped}), each item's random lines and their ranges. Used without a licence; removed on request."),
            "global": "The lines the global game's gear rolls on a slot that Korea's doesn't, so that the counts have none of them there: each counts the share the class carries it at on the slot that carries it most, as kisk.app's own table (https://kisk.app/scoring) has them.",
            "method": "As kisk.app describes its grades: a line counts the share of the class's top players who carry it on that slot, times its roll over the slot's largest roll; a piece is the sum of its lines over the best piece of the slot (six of the most carried lines, at their largest rolls).",
        },
        "names": names,
        "lines": lines,
        "largest": largest,
        "global": global,
        "modes": modes,
    });
    notes.extend(unknown.into_iter().filter(|(_, share)| *share >= 0.05).map(|(what, share)| format!("no largest roll for {what} ({:.0}% carry it): it counts at its full share", share * 100.0)));
    Ok((file, notes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(mode: &str, slots: Value) -> Value {
        json!({ "mode": mode, "ready": true, "total": 100, "slots": slots })
    }

    fn items() -> Value {
        json!({
            "1": { "name": "Old Boots", "details": { "Shoes": null, "Random Effects": null, "Move Speed": "8.4%–9.7%", "Perfect Chance": "3.5%–4.1%", "Item Level": 86 } },
            "2": { "name": "New Boots", "details": { "Shoes": null, "Random Effects": null, "Move Speed": "9.0%–10.3%", "Attack": "18-27", "Item Level": 102 } },
            "3": { "name": "A Guard", "details": { "Guard": null, "Random Effects": null, "Might": "16–27", "Status Effect Chance": "16.8%–19.4%" } },
            "4": { "name": "A Bracelet", "details": { "Bracelet": null, "Random Effects": null, "MP": "26" } },
            "5": { "name": "A Potion", "details": { "Type": "Consumable", "Move Speed": "1–99" } },
            "6": { "name": "A Hat of no kind", "details": { "Random Effects": null, "Might": "1–99" } }
        })
    }

    #[test]
    fn the_largest_rolls_come_from_the_items_ranges() {
        let largest = largest_rolls(&items());
        assert_eq!(largest["Boots"], BTreeMap::from([("MoveSpeed", 10.3), ("Perfect", 4.1), ("WeaponFixingDamage", 27.0)]));
        // The item database's own name for a stat; a single value; nothing from what isn't gear.
        assert_eq!(largest["SubHand"], BTreeMap::from([("STR", 27.0), ("AbnormalAccuracy", 19.4)]));
        assert_eq!(largest["Bracelet"]["MPMax"], 26.0);
        assert_eq!(largest.len(), 3);
        assert_eq!((most("8.3%–9.6%"), most("16-25"), most("1,204"), most("n/a")), (Some(9.6), Some(25.0), Some(1204.0), None));
    }

    #[test]
    fn shares_names_and_line_counts_are_kept() {
        let boots = |n: u64| {
            json!([
                { "slot": "Boots", "sample": 100,
                  "engrave": [{ "sid": "MoveSpeed", "val": 29.4, "name": "x", "count": 100 }, { "sid": "Perfect", "val": 6.4, "name": "x", "count": n }, { "sid": "Gone", "val": 1, "count": 0 }, { "sid": "IronWall", "val": 1, "count": 40 }, { "sid": "FPMax", "val": 1, "count": 2 }],
                  "skills": [{ "sid": "18750000", "val": 1, "name": "x", "count": 80 }],
                  "manastone": [{ "sid": "HPMax", "val": 160, "count": 50 }] },
                { "slot": "Seal", "sample": 50, "engrave": [{ "sid": "X", "val": 1, "count": 50 }], "skills": [] },
                { "slot": "Ring", "sample": 0, "engrave": [], "skills": [] }
            ])
        };
        let mut answers = Vec::new();
        for mode in MODES {
            answers.push((mode, "Chanter", answer(mode, boots(90))));
            answers.push((mode, "Cleric", answer(mode, boots(30))));
        }
        let (file, unknown) = build(&answers, "2026-11-27", &largest_rolls(&items()), "2026-10-21").unwrap();
        assert_eq!((file["source"]["taken"].as_str(), file["names"]["STR"].as_str(), file["names"]["AbnormalAccuracy"].as_str()), (Some("2026-11-27"), Some("Might"), Some("Status Effect Accuracy")));
        // The item database's largest roll, not the value cielui shows; six lines to a best piece.
        assert_eq!((file["largest"]["Boots"]["MoveSpeed"].as_f64(), file["lines"]["Boots"].as_u64()), (Some(10.3), Some(6)));
        assert!(file["largest"].get("Seal").is_none());
        // The lines only the global game has on a slot, for the app to fill in.
        assert_eq!(file["global"]["Earring"], json!(["MoveSpeed", "STR", "AGI"]));
        assert_eq!(file["global"].as_object().unwrap().len(), 6);
        let chanter = &file["modes"]["pve"]["classes"]["Chanter"]["slots"]["Boots"];
        assert_eq!((chanter["sample"].as_u64(), chanter["stats"]["Perfect"].as_u64(), chanter["skills"]["18750000"].as_u64()), (Some(100), Some(90), Some(80)));
        // A line nobody carries, an empty slot and the manastones aren't kept.
        assert!(chanter["stats"].get("Gone").is_none() && chanter.get("manastone").is_none());
        assert!(file["modes"]["pve"]["classes"]["Chanter"]["slots"].get("Ring").is_none());
        assert_eq!(file["modes"].as_object().unwrap().len(), 3);
        // A line many carry that no item's range covers is said; a rare one isn't.
        assert_eq!(unknown.len(), 1);
        assert!(unknown[0].contains("Boots IronWall") && unknown[0].contains("40%"));
    }

    #[test]
    fn a_mode_without_answers_is_an_error() {
        assert!(build(&[("pve", "Chanter", answer("pve", json!([])))], "x", &BTreeMap::new(), "y").is_err());
    }
}
