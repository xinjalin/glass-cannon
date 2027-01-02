//! `packet-lab pantheon`: takes the Pantheon decorations (artworks, statues, colossi) from
//! SkeeveAN's Aion DPS Meter (read from the game's own tables) and merges them into
//! `gamedata/pantheon.json`, which names the decorations in your collection: the game's
//! decoration list (`0x8aaf`) gives their IDs, the same as this file's.
//!
//! One of ours that a newer table no longer has stays (December 2026's dropped 124, and a
//! player may own one), marked `gone`; for the rest the newer table's words and stats win, and
//! our icon.
//!
//! Kept: each one's kind, English name, side, icon name and stat effects ("Destiny +3");
//! its icon is fetched when it isn't in the data folder yet.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};

use crate::merge::{mark_gone, Ours};

/// Merges the newer decorations into ours, and gives how many were added, changed, and only
/// ours. `held` is every ID their table has (one with no English name has nothing to merge).
fn merge(ours: &mut Map<String, Value>, theirs: BTreeMap<u32, Value>, held: &BTreeSet<&str>) -> (usize, usize, usize) {
    let (mut added, mut changed) = (0, 0);
    for (id, mut new) in theirs {
        let id = id.to_string();
        match ours.get(&id) {
            Some(old) => {
                if let Some(icon) = old.get("icon") {
                    new["icon"] = icon.clone();
                }
                changed += usize::from(*old != new);
            }
            None => added += 1,
        }
        ours.insert(id, new);
    }
    let only_ours = ours.iter_mut().filter(|(id, _)| !held.contains(id.as_str())).map(|(_, e)| mark_gone(e, false)).count();
    for (_, e) in ours.iter_mut().filter(|(id, _)| held.contains(id.as_str())) {
        mark_gone(e, true);
    }
    (added, changed, only_ours)
}

pub fn run(pantheon: &Path, out: &Path, commit: &str) -> Result<()> {
    let text = fs::read_to_string(pantheon).with_context(|| format!("reading {}", pantheon.display()))?;
    let doc: Value = serde_json::from_str(&text)?;
    let Some(decorations) = doc["decorations"].as_object() else { bail!("{} has no decorations", pantheon.display()) };
    // Stats by key, in English ("Death" -> "Death [Triniel]").
    let stat = |k: &str| doc["stats"][k]["en"].as_str().unwrap_or(k).to_string();
    let mut theirs: BTreeMap<u32, Value> = BTreeMap::new();
    let mut icons = BTreeSet::new();
    for (id, d) in decorations {
        let (Ok(id), Some(name)) = (id.parse::<u32>(), d["n"]["en"].as_str()) else { continue };
        let mut e = Map::new();
        e.insert("kind".into(), json!(d["k"].as_str().unwrap_or("frame")));
        e.insert("name".into(), json!(name));
        if let Some(side) = d["r"].as_str() {
            e.insert("side".into(), json!(side));
        }
        if let Some(icon) = d["i"].as_str().filter(|i| crate::shop_icons::plain(i)) {
            e.insert("icon".into(), json!(icon));
            icons.insert(icon.to_string());
        }
        let effects: Vec<Value> = d["e"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|x| Some(json!([stat(x[0].as_str()?), x[1].as_i64()?])))
            .collect();
        if !effects.is_empty() {
            e.insert("effects".into(), json!(effects));
        }
        theirs.insert(id, Value::Object(e));
    }
    if theirs.is_empty() {
        bail!("no decorations in {}", pantheon.display());
    }
    // (The first time there's nothing to merge into.)
    let mut ours = if out.exists() { Ours::read(out)? } else { Ours { doc: json!({ "decorations": {} }), crlf: false, pretty: false } };
    let Some(mine) = ours.doc["decorations"].as_object_mut() else { bail!("{} has no decorations", out.display()) };
    let held = decorations.keys().map(String::as_str).collect();
    let (added, changed, only_ours) = merge(mine, theirs, &held);
    let total = mine.len();
    // The commit what's only ours came from, once.
    let before = ours.doc["source"]["before"].as_str().or(ours.doc["source"]["commit"].as_str()).filter(|c| only_ours > 0 && *c != commit).map(str::to_string);
    ours.doc["source"] = json!({
        "from": "SkeeveAN's Aion DPS Meter, Backend/src/data/aion2/pantheon.json (https://github.com/SkeeveAN/Aion-DPS-Meter)",
        "commit": commit,
        "note": "Read from the game's own tables: Aion 2 game data, belonging to NCSOFT, and not under that project's MIT licence. Entries this commit no longer has (`gone`) are from the one in `before`. Made with packet-lab pantheon.",
    });
    if let Some(before) = before {
        ours.doc["source"]["before"] = json!(before);
    }
    ours.write(out)?;
    println!("added {added}, changed {changed}; {only_ours} only ours, kept and marked gone");
    println!("done: {total} decorations saved to {}", out.display());
    crate::shop_icons::fetch_all(&icons, out.parent().unwrap_or(Path::new(".")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_merge_drops_nothing() {
        let entry = |name: &str, icon: &str| json!({ "kind": "frame", "name": name, "icon": icon });
        let Value::Object(mut ours) = json!({ "58": entry("Artwork: Old Words", "icon_a"), "77": entry("Artwork: Only Ours", "icon_b"), "90": entry("Artwork: Same", "icon_c") }) else {
            unreachable!()
        };
        let theirs = BTreeMap::from([(58, entry("Artwork: New Words", "icon_other")), (90, entry("Artwork: Same", "icon_c")), (199, entry("Artwork: Wrathful Draupnir", "icon_d"))]);
        ours["90"]["gone"] = json!(true);
        let held = BTreeSet::from(["58", "90", "199"]);
        assert_eq!(merge(&mut ours, theirs.clone(), &held), (1, 2, 1));
        assert_eq!(ours.len(), 4);
        assert_eq!(ours["58"], entry("Artwork: New Words", "icon_a"), "their words, our icon");
        // Only what their table no longer has is marked, and one that's back isn't.
        let mut gone = entry("Artwork: Only Ours", "icon_b");
        gone["gone"] = json!(true);
        assert_eq!(ours["77"], gone);
        assert_eq!(ours["90"], entry("Artwork: Same", "icon_c"));
        let once = ours.clone();
        assert_eq!(merge(&mut ours, theirs, &held), (0, 0, 1));
        assert_eq!(ours, once, "a second run changes nothing");
    }
}
