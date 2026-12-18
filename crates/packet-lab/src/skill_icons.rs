//! `packet-lab skill-icons`: the official skill icons, for the action bars, cooldowns and the
//! rest, sharper than the icon sets that came with the skill names.
//!
//! A scrape of aion2.app's skill database names each class skill's icon (Onslaught
//! 18010000 has `ICON_CH_SKILL_001`); each is downloaded from NCSOFT's own game asset
//! server (256 px there), shrunk to [`SIZE`] pixels and saved in `gamedata` under its own
//! name, and `gamedata/skill-icons.json` says which skill (by its base ID, `ccxx0000`: every
//! variant of a skill shares its icon) uses which file. Icons already there are kept.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};

/// Shown at up to about 3em (big action bar icons): sharp on a 2× screen, and still about
/// the size on disk of the 100 px icons they stand in for.
pub(crate) const SIZE: u32 = 96;

/// The class skills in the scrape and their icon names, by base skill ID.
pub fn icon_names(scrape: &Map<String, Value>) -> BTreeMap<u32, String> {
    scrape
        .iter()
        .filter_map(|(id, s)| {
            let id: u32 = id.parse().ok()?;
            // Class skills' bases (11 to 19, then the skill, then 0000); the rest (gliding,
            // the system's) aren't cast in fights.
            if !(11_000_000..20_000_000).contains(&id) || !id.is_multiple_of(10_000) {
                return None;
            }
            // The skill's own icon (its specialties have theirs further in).
            let icon = s.get("icon")?.as_str()?;
            let name = icon.rsplit('/').next()?.trim_end_matches(".webp").trim_end_matches(".png");
            crate::shop_icons::plain(name).then(|| (id, name.to_string()))
        })
        .collect()
}

pub fn run(scrape: &Path, dir: &Path, scraped: &str) -> Result<()> {
    let bytes = fs::read(scrape).with_context(|| format!("can't read {}", scrape.display()))?;
    let Value::Object(scrape) = serde_json::from_slice(&bytes)? else { bail!("{} isn't a JSON object", scrape.display()) };
    let names = icon_names(&scrape);
    if names.is_empty() {
        bail!("no class skill in the scrape names an icon");
    }
    let wanted: BTreeSet<String> = names.values().cloned().collect();
    crate::shop_icons::fetch_all_sized(&wanted, dir, SIZE)?;
    // Only those that came: a skill whose icon didn't keeps the one it had.
    let icons: BTreeMap<u32, String> = names
        .into_iter()
        .map(|(id, name)| (id, crate::shop_icons::file_for(&name)))
        .filter(|(_, file)| dir.join(file).is_file())
        .collect();
    let doc = json!({
        "source": {
            "icons": crate::item_icons::ASSETS,
            "names": "each class skill's icon name, from a scrape of aion2.app's skill database",
            "scraped": scraped,
            "size": SIZE,
            "note": "Aion 2 artwork, belonging to NCSOFT. Not covered by Glass Cannon's MIT licence. Made with packet-lab skill-icons.",
        },
        "icons": icons,
    });
    let out = dir.join("skill-icons.json");
    fs::write(&out, serde_json::to_string_pretty(&doc)? + "\n").with_context(|| format!("writing {}", out.display()))?;
    println!("done: icons for {} skills ({} files) in {}", icons.len(), icons.values().collect::<BTreeSet<_>>().len(), dir.display());
    Ok(())
}

/// The Brawler's skill families and the official icon each has by its own number: for the
/// Brawler, icon `ICON_GT_SKILL_0NN` is family 19NN's. Of the 35 Brawler skills the scrape
/// names an icon for, 33 have the one of their number (the other two share a common
/// icon), and the server has icons the scrape names no skill for at just the numbers of
/// families it leaves out: 011 (Relentless Kick), 018 and 043 (Sweeping Kick's and Chain
/// Fist's Rampage forms), 008, 010, 015, 019, 022 (other Rampage forms), 002, 003, 005,
/// 006 (the basic chains' later parts). Checked 2026-12-19.
fn brawler_own_icon(family: u32) -> String {
    format!("ICON_GT_SKILL_{:03}", family % 100)
}

/// The Brawler families (19NN) the names list that have no official icon yet, by base ID.
fn brawler_missing(names: &Map<String, Value>, icons: &BTreeMap<u32, String>) -> BTreeSet<u32> {
    names
        .keys()
        .filter_map(|id| id.parse::<u32>().ok())
        .filter(|id| (19_010_000..20_000_000).contains(id))
        .map(|id| id - id % 10_000)
        .filter(|base| !icons.contains_key(base))
        .collect()
}

/// `packet-lab brawler-icons`: official icons for the Brawler's skill families the scrape
/// has none for, added to `skill-icons.json`. They are its Rampage forms (in Rampage each
/// skill casts as another family, with a button icon of its own) and the later parts of
/// its basic chains; they showed the icon set that came with the skill names, beside the
/// official ones of the skills they belong to. Each takes the icon of its own number from
/// NCSOFT's server (see [`brawler_own_icon`]); one the server has none for takes its
/// normal form's (Shoulder Tackle's and Typhoon Flurry's Rampage forms, the basic attacks
/// in Rampage).
pub fn run_brawler(dir: &Path) -> Result<()> {
    let file = dir.join("skill-icons.json");
    let mut doc: Value = serde_json::from_slice(&fs::read(&file).with_context(|| format!("can't read {}", file.display()))?)?;
    let mut icons: BTreeMap<u32, String> = serde_json::from_value(doc["icons"].clone()).context("skill-icons.json has no icons")?;
    let names: Value = serde_json::from_slice(&fs::read(dir.join("skills.json")).context("can't read skills.json")?)?;
    let Some(names) = names["skills"].as_object() else { bail!("skills.json has no skills") };
    let missing = brawler_missing(names, &icons);
    let wanted: BTreeSet<String> = missing.iter().map(|base| brawler_own_icon(base / 10_000)).collect();
    // (One the server doesn't have fails here and is passed over below.)
    crate::shop_icons::fetch_all_sized(&wanted, dir, SIZE)?;
    let (mut own, mut borrowed) = (0, 0);
    for base in &missing {
        let file = crate::shop_icons::file_for(&brawler_own_icon(base / 10_000));
        if dir.join(&file).is_file() {
            icons.insert(*base, file);
            own += 1;
        }
    }
    for base in &missing {
        let normal = meter_core::classes::normal_form(*base);
        if let (false, Some(file)) = (icons.contains_key(base), icons.get(&normal).cloned()) {
            icons.insert(*base, file);
            borrowed += 1;
        }
    }
    doc["icons"] = json!(icons);
    doc["source"]["brawler"] = json!(
        "the Brawler's Rampage forms and chain parts, which the scrape names no icon for: each the icon of its own number on NCSOFT's server (ICON_GT_SKILL_0NN is family 19NN's), else its normal form's. Made with packet-lab brawler-icons."
    );
    fs::write(&file, serde_json::to_string_pretty(&doc)? + "\n").with_context(|| format!("writing {}", file.display()))?;
    println!("done: {own} Brawler families with their own icon, {borrowed} with their normal form's, {} still without", missing.len() - own - borrowed);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_brawlers_families_without_an_icon() {
        let names: Map<String, Value> = serde_json::from_str(
            r#"{ "19090000": {}, "19090230": {}, "19100000": {}, "19100250": {}, "19150240": {}, "19000100": {},
                 "18010000": {}, "190900001": {}, "1604390": {}, "odd": {} }"#,
        )
        .unwrap();
        let icons = BTreeMap::from([(19_090_000, "ICON_GT_SKILL_009.png".to_string())]);
        // Ground Smash has one; its Rampage form and Ascending Blow's don't. Not Dodge's
        // family (1900), other classes, effects or mobs' skills.
        assert_eq!(brawler_missing(&names, &icons).into_iter().collect::<Vec<_>>(), [19_100_000, 19_150_000]);
        assert_eq!(brawler_own_icon(1910), "ICON_GT_SKILL_010");
        assert_eq!(brawler_own_icon(1943), "ICON_GT_SKILL_043");
    }

    #[test]
    fn class_skills_and_their_own_icons() {
        let scrape: Map<String, Value> = serde_json::from_str(
            r#"{
                "18010000": { "name": "Onslaught", "icon": "ICON_CH_SKILL_001.webp",
                              "specs": [ { "id": 18010010, "icon": "Item/ETC/Icon_Item_Usable_Stigma_CH_A_c_002" } ] },
                "18010010": { "name": "Onslaught spec", "icon": "ICON_CH_SKILL_002.webp" },
                "17300000": { "name": "Passive", "icon": "Skill/ICON_CL_SKILL_Passive_003.png" },
                "1001": { "name": "Glide", "icon": "ICON_CO_SKILL_004.webp" },
                "15060000": { "name": "Hellfire" },
                "15070000": { "name": "Odd", "icon": "../x y.webp" },
                "notanid": { "icon": "ICON_X.webp" }
            }"#,
        )
        .unwrap();
        let got = icon_names(&scrape);
        assert_eq!(
            got.into_iter().collect::<Vec<_>>(),
            [(17_300_000, "ICON_CL_SKILL_Passive_003".to_string()), (18_010_000, "ICON_CH_SKILL_001".to_string())]
        );
    }
}
