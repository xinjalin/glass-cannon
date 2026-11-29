//! `packet-lab line-shares`: asks cielui.com how many of Korea's top players of each class
//! carry each soul-binding line and each skill on each slot, and writes
//! `gamedata/line-shares.json`, which the inspect window grades gear by.
//!
//! cielui counts the gear of Korea's ranked players from NC's own armory, for PvE gear,
//! PvP gear and both together, and lists the eight lines and eight skills each slot
//! carries most. One request a class and mode (27), a second apart.
//!
//! Kept, per mode and class and slot: how many pieces were counted, and how many of them
//! carry each line (by the stat's ID, the same the official character index uses) and
//! each skill (by its ID). Beside them, the largest roll of each line on each slot (the
//! largest cielui shows in any class or mode), and how many lines a top player's piece of
//! the slot carries (the classes' average, rounded; the most of the three modes): the
//! best piece of a slot is that many of the most carried lines at their largest rolls. Manastones, and the slots the global
//! game doesn't have, aren't kept.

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

pub fn run(out: &Path, taken: &str) -> Result<()> {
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
    let file = build(&answers, taken)?;
    fs::write(out, serde_json::to_string(&file)? + "\n").with_context(|| format!("writing {}", out.display()))?;
    println!("wrote {}", out.display());
    Ok(())
}

fn encode(s: &str) -> String {
    s.bytes().map(|b| format!("%{b:02X}")).collect()
}

/// The file, from cielui's answers by mode and class.
fn build(answers: &[(&str, &str, Value)], taken: &str) -> Result<Value> {
    let mut largest: BTreeMap<&str, BTreeMap<String, f64>> = BTreeMap::new();
    let mut modes: BTreeMap<&str, Value> = BTreeMap::new();
    // How many lines the best piece of each slot has: the most any mode's players carry on
    // average (fewer show where a mode's lines are spread past the eight listed).
    let mut lines: BTreeMap<&str, u64> = BTreeMap::new();
    for mode in MODES {
        let mut classes: BTreeMap<&str, Value> = BTreeMap::new();
        // Per slot, each class's average number of lines on a piece.
        let mut carried: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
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
                for e in s["engrave"].as_array().into_iter().flatten() {
                    if let (Some(id), Some(val)) = (e["sid"].as_str(), e["val"].as_f64()) {
                        let now = largest.entry(slot).or_default().entry(id.to_string()).or_insert(0.0);
                        *now = now.max(val);
                    }
                }
                carried.entry(slot).or_default().push((stats.values().sum::<u64>() + skills.values().sum::<u64>()) as f64 / sample as f64);
                slots.insert(slot, json!({ "sample": sample, "stats": stats, "skills": skills }));
            }
            classes.insert(class, json!({ "players": answer["total"], "slots": slots }));
        }
        if classes.is_empty() {
            bail!("no answers for {mode}");
        }
        for (slot, per_class) in &carried {
            let here = (per_class.iter().sum::<f64>() / per_class.len() as f64).round().max(1.0) as u64;
            let most = lines.entry(slot).or_insert(0);
            *most = (*most).max(here);
        }
        modes.insert(mode, json!({ "classes": classes }));
    }
    Ok(json!({
        "source": {
            "site": "https://cielui.com/stats/engrave",
            "taken": taken,
            "what": "How many of Korea's ranked players of each class carry each soul-binding line and skill on each slot (cielui's counts from NC's armory), for PvE gear, PvP gear and all of it. Used without a licence; removed on request.",
            "method": "As kisk.app describes its grades: a line counts the share of the class's top players who carry it on that slot, times its roll over the slot's largest roll; a piece is the sum of its lines over the best piece of the slot (as many of the most carried lines as top players' pieces carry, at their largest rolls).",
        },
        "lines": lines,
        "largest": largest,
        "modes": modes,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(mode: &str, slots: Value) -> Value {
        json!({ "mode": mode, "ready": true, "total": 100, "slots": slots })
    }

    #[test]
    fn shares_largest_rolls_and_line_counts_are_kept() {
        let boots = |speed: f64, n: u64| {
            json!([
                { "slot": "Boots", "sample": 100,
                  "engrave": [{ "sid": "MoveSpeed", "val": speed, "name": "x", "count": 100 }, { "sid": "Perfect", "val": 6.4, "name": "x", "count": n }, { "sid": "Gone", "val": 1, "count": 0 }],
                  "skills": [{ "sid": "18750000", "val": 1, "name": "x", "count": 80 }],
                  "manastone": [{ "sid": "HPMax", "val": 160, "count": 50 }] },
                { "slot": "Seal", "sample": 50, "engrave": [{ "sid": "X", "val": 1, "count": 50 }], "skills": [] },
                { "slot": "Ring", "sample": 0, "engrave": [], "skills": [] }
            ])
        };
        let mut answers = Vec::new();
        for mode in MODES {
            answers.push((mode, "Chanter", answer(mode, boots(29.4, 90))));
            answers.push((mode, "Cleric", answer(mode, boots(27.0, 30))));
        }
        let file = build(&answers, "2026-11-27").unwrap();
        assert_eq!(file["source"]["taken"], "2026-11-27");
        // The largest roll any class shows; a slot we don't grade isn't there.
        assert_eq!(file["largest"]["Boots"]["MoveSpeed"], 29.4);
        assert!(file["largest"].get("Seal").is_none());
        let pve = &file["modes"]["pve"];
        // Chanters' boots carry 2.7 lines, Clerics' 2.1: 2.4, so the best piece has two.
        assert_eq!(file["lines"]["Boots"], 2);
        let chanter = &pve["classes"]["Chanter"]["slots"]["Boots"];
        assert_eq!((chanter["sample"].as_u64(), chanter["stats"]["Perfect"].as_u64(), chanter["skills"]["18750000"].as_u64()), (Some(100), Some(90), Some(80)));
        // A line nobody carries, an empty slot and the manastones aren't kept.
        assert!(chanter["stats"].get("Gone").is_none() && chanter.get("manastone").is_none());
        assert!(pve["classes"]["Chanter"]["slots"].get("Ring").is_none());
        assert_eq!(file["modes"].as_object().unwrap().len(), 3);
    }

    #[test]
    fn a_mode_without_answers_is_an_error() {
        assert!(build(&[("pve", "Chanter", answer("pve", json!([])))], "x").is_err());
    }
}
