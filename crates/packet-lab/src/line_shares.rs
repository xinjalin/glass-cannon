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
//! cielui files some skills that several classes have by the same name (Impact Hit, Survival
//! Willpower, Revitalization Contract) under another class's ID, and the game and the index
//! give each class its own. So a skill that isn't one of the class's 22 (`arcana.json`) is
//! kept under the class's own of that name, or left out when it has none ([`Own::put`]).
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
//!   A line the counts do have on the slot keeps its count. (The reverse, a line counted
//!   in Korea that no item in the database rolls on the slot, is kept here as counted,
//!   and the app recommends it to nobody.)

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
/// What the file says of its skills' IDs.
const SKILLS_NOTE: &str = "Each skill is under the class's own ID. cielui files some that several classes have by the same name under another class's; those were put under the class's own of that name, and the few of a class that has none left out (packet-lab line-shares).";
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

/// Which skills are each class's own: the 22 its gear and its Arcana raise, by name.
struct Own {
    /// By class (as the counts name it), its skills' IDs by their names.
    classes: BTreeMap<&'static str, BTreeMap<String, String>>,
    /// Every skill's name, by its ID.
    names: BTreeMap<String, String>,
}

impl Own {
    /// From `arcana.json` (the 22) and `skills.json` (the names).
    fn from(arcana: &Value, skills: &Value) -> Result<Self> {
        let names: BTreeMap<String, String> = skills["skills"].as_object().into_iter().flatten().filter_map(|(id, s)| Some((id.clone(), s["name"].as_str()?.to_string()))).collect();
        let mut classes = BTreeMap::new();
        for (class, _) in CLASSES {
            // (Two go by another name there.)
            let called = match class {
                "Spiritmaster" => "Elementalist",
                "Fighter" => "Brawler",
                other => other,
            };
            let row = arcana["classes"].as_object().into_iter().flat_map(|c| c.values()).find(|c| c["name"] == called).with_context(|| format!("arcana.json has no {called}"))?;
            let ids: Vec<String> = row["pools"].as_object().into_iter().flat_map(|p| p.values()).flat_map(|ids| ids.as_array().into_iter().flatten()).map(ToString::to_string).collect();
            let own: BTreeMap<String, String> = ids.iter().filter_map(|id| Some((names.get(id)?.clone(), id.clone()))).collect();
            if own.is_empty() || own.len() != ids.len() {
                bail!("{called}: {} skills with {} names between them", ids.len(), own.len());
            }
            classes.insert(class, own);
        }
        Ok(Self { classes, names })
    }

    fn read(data: &Path) -> Result<Self> {
        let json = |name: &str| -> Result<Value> {
            let path = data.join(name);
            let text = fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?;
            serde_json::from_str(&text).with_context(|| format!("{} isn't JSON", path.display()))
        };
        Self::from(&json("arcana.json")?, &json("skills.json")?)
    }

    /// A slot's skills as counted for a class, each under the class's own ID: one filed under
    /// another class's goes to the class's own of the same name, and one the class has none
    /// of is left out. What was done comes back in words.
    fn put(&self, class: &str, counted: BTreeMap<String, u64>, sample: u64) -> (BTreeMap<String, u64>, Vec<String>) {
        let Some(own) = self.classes.get(class) else { return (counted, Vec::new()) };
        let (mut kept, mut said) = (BTreeMap::new(), Vec::new());
        for (id, count) in counted {
            let name = self.names.get(&id).map_or("no skill we know", String::as_str);
            let to = if own.values().any(|o| *o == id) {
                id
            } else if let Some(mine) = own.get(name) {
                said.push(format!("{class}: {name} was filed under {id}, now under its own {mine}"));
                mine.clone()
            } else {
                said.push(format!("{class}: left out {id} ({name}), not a skill of theirs"));
                continue;
            };
            let all = kept.entry(to).or_insert(0);
            *all = (*all + count).min(sample);
        }
        (kept, said)
    }
}

pub fn run(out: &Path, data: &Path, taken: &str, items: &Path, scraped: &str) -> Result<()> {
    let own = Own::read(data)?;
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
    let (file, unknown) = build(&answers, &own, taken, &largest, scraped)?;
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
/// carry, which the app then recommends to nobody), and which skills were filed wrong.
fn build(answers: &[(&str, &str, Value)], own: &Own, taken: &str, largest: &BTreeMap<&'static str, BTreeMap<&'static str, f64>>, scraped: &str) -> Result<(Value, Vec<String>)> {
    let mut modes: BTreeMap<&str, Value> = BTreeMap::new();
    let mut unknown: BTreeMap<String, f64> = BTreeMap::new();
    let mut notes: Vec<String> = Vec::new();
    let mut misfiled: BTreeMap<String, usize> = BTreeMap::new();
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
                let stats = counts("engrave");
                let (skills, said) = own.put(class, counts("skills"), sample);
                for line in said {
                    *misfiled.entry(line).or_default() += 1;
                }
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
            "skills": SKILLS_NOTE,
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
    notes.extend(unknown.into_iter().filter(|(_, share)| *share >= 0.05).map(|(what, share)| format!("no largest roll for {what} ({:.0}% carry it): the app recommends it to nobody", share * 100.0)));
    notes.extend(misfiled.into_iter().map(|(what, n)| format!("{what} ({n} times)")));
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

    /// Every class with two skills of its own, and all of them one called Impact Hit.
    fn own() -> Own {
        let codes = ["Gladiator", "Templar", "Assassin", "Ranger", "Sorcerer", "Elementalist", "Cleric", "Chanter", "Brawler"].into_iter().zip(11u64..);
        let (mut classes, mut skills) = (serde_json::Map::new(), serde_json::Map::new());
        for (name, code) in codes {
            let id = |n: u64| code * 1_000_000 + n * 10_000;
            classes.insert(code.to_string(), json!({ "name": name, "pools": { "2": [id(75)], "5": [id(76)] } }));
            skills.insert(id(75).to_string(), json!({ "name": format!("{name}'s own") }));
            skills.insert(id(76).to_string(), json!({ "name": "Impact Hit" }));
        }
        Own::from(&json!({ "classes": classes }), &json!({ "skills": skills })).unwrap()
    }

    #[test]
    fn a_skill_filed_under_another_classs_id_is_put_under_the_classs_own() {
        let own = own();
        let of = |list: &[(&str, u64)]| list.iter().map(|(id, n)| (id.to_string(), *n)).collect::<BTreeMap<_, _>>();
        // The Templar's Impact Hit is the Chanter's; the Templar's own, and one nobody has, go.
        let (kept, said) = own.put("Chanter", of(&[("12760000", 40), ("12750000", 1), ("18750000", 80), ("99", 1)]), 100);
        assert_eq!(kept, of(&[("18760000", 40), ("18750000", 80)]));
        assert!(said.len() == 3 && said.iter().any(|l| l.contains("Impact Hit") && l.contains("18760000")), "{said:?}");
        // Under both: added up, and never more than were counted.
        assert_eq!(own.put("Fighter", of(&[("19760000", 30), ("11760000", 20)]), 100).0, of(&[("19760000", 50)]));
        assert_eq!(own.put("Spiritmaster", of(&[("16760000", 70), ("11760000", 60)]), 100).0, of(&[("16760000", 100)]));
        // Data that doesn't know a class, or a skill's name, is no data to go by.
        assert!(Own::from(&json!({ "classes": {} }), &json!({ "skills": {} })).is_err());
    }

    /// The shipped file: nothing left in it to put right, and it says what was.
    #[test]
    fn the_shipped_counts_have_every_skill_under_its_own_id() {
        let data = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata"));
        let own = Own::read(data).unwrap();
        assert!(own.classes.values().all(|c| c.len() == 22));
        let file: Value = serde_json::from_str(&fs::read_to_string(data.join("line-shares.json")).unwrap()).unwrap();
        for mode in MODES {
            for (class, _) in CLASSES {
                for (slot, s) in file["modes"][mode]["classes"][class]["slots"].as_object().unwrap() {
                    let counted: BTreeMap<String, u64> = serde_json::from_value(s["skills"].clone()).unwrap();
                    assert_eq!(own.put(class, counted.clone(), s["sample"].as_u64().unwrap()), (counted, Vec::new()), "{mode} {class} {slot}");
                }
            }
        }
        assert_eq!(file["source"]["skills"].as_str(), Some(SKILLS_NOTE));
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
                  "skills": [{ "sid": "18750000", "val": 1, "name": "x", "count": 80 }, { "sid": "11760000", "val": 1, "name": "x", "count": 30 }],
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
        let (file, unknown) = build(&answers, &own(), "2026-11-27", &largest_rolls(&items()), "2026-10-21").unwrap();
        assert_eq!((file["source"]["taken"].as_str(), file["names"]["STR"].as_str(), file["names"]["AbnormalAccuracy"].as_str()), (Some("2026-11-27"), Some("Might"), Some("Status Effect Accuracy")));
        // The item database's largest roll, not the value cielui shows; six lines to a best piece.
        assert_eq!((file["largest"]["Boots"]["MoveSpeed"].as_f64(), file["lines"]["Boots"].as_u64()), (Some(10.3), Some(6)));
        assert!(file["largest"].get("Seal").is_none());
        // The lines only the global game has on a slot, for the app to fill in.
        assert_eq!(file["global"]["Earring"], json!(["MoveSpeed", "STR", "AGI"]));
        assert_eq!(file["global"].as_object().unwrap().len(), 6);
        let chanter = &file["modes"]["pve"]["classes"]["Chanter"]["slots"]["Boots"];
        assert_eq!((chanter["sample"].as_u64(), chanter["stats"]["Perfect"].as_u64(), chanter["skills"]["18750000"].as_u64()), (Some(100), Some(90), Some(80)));
        // Filed under the Gladiator's ID: the Chanter's own here, and the Cleric's there.
        assert_eq!(chanter["skills"], json!({ "18750000": 80, "18760000": 30 }));
        assert_eq!(file["modes"]["all"]["classes"]["Cleric"]["slots"]["Boots"]["skills"], json!({ "17760000": 30 }));
        // A line nobody carries, an empty slot and the manastones aren't kept.
        assert!(chanter["stats"].get("Gone").is_none() && chanter.get("manastone").is_none());
        assert!(file["modes"]["pve"]["classes"]["Chanter"]["slots"].get("Ring").is_none());
        assert_eq!(file["modes"].as_object().unwrap().len(), 3);
        // A line many carry that no item's range covers is said; a rare one isn't. So is what
        // was done to each skill filed wrong.
        assert_eq!(unknown.len(), 4, "{unknown:?}");
        assert!(unknown[1..].iter().all(|l| l.ends_with("(3 times)")));
        assert!(unknown[0].contains("Boots IronWall") && unknown[0].contains("40%"));
    }

    #[test]
    fn a_mode_without_answers_is_an_error() {
        assert!(build(&[("pve", "Chanter", answer("pve", json!([])))], &own(), "x", &BTreeMap::new(), "y").is_err());
    }
}
