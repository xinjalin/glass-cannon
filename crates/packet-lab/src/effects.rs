//! `packet-lab effects`: each buff's and debuff's own name and icon.
//!
//! The game shows an effect under a name and a picture of its own, which are often not
//! its skill's: the Brawler's Martial Spirit comes from Ground Smash and shows a figure in
//! green flame (`ICON_TE_SKILL_026`, which no skill uses), Lifestealing Blade's buff is
//! Predation, and a stun or a silence has the status's own icon (`ICON_Abnormal_…`). Going
//! by the skill, an action bar's buff wore the skill's name and icon: a player looking
//! for Martial Spirit among a bar's buffs didn't find it.
//!
//! A table of the game's effects (each with its name, its kind and its icon's name) says
//! which. Each icon is downloaded from NCSOFT's own game asset server, shrunk to the
//! official skill icons' size and saved in `gamedata` under its own name, and
//! `gamedata/effects.json` says which effect uses which file, and what each buff and
//! debuff is called. Icons already there are kept; an effect whose icon the server doesn't
//! have is left out of the icons (it keeps its skill's).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};

/// A buff or debuff a player sees, by its ID and name; nothing of the table's else is
/// taken. Not a passive (the table's third kind: titles, frame decorations, what a skill
/// does under the hood), nor the developers' test entries ("Test_Knockdown", "For Testing
/// ImmuneSkill (…)", "Provoke <DNT>"), nor anything too long to be a name. With only
/// their icons taken (v0.58.0), such an effect on you showed on your party frame as a
/// picture with no name.
fn shown<'a>(id: &str, e: &'a Value) -> Option<(u32, &'a str)> {
    // (An ID with its top bit set would be read as an icon key's mark in the app.)
    let id: u32 = id.parse().ok().filter(|id| *id < 0x8000_0000)?;
    let kind = e.get("type")?.as_str()?;
    let name = e.get("name")?.as_str()?.trim();
    let lower = name.to_lowercase();
    let test = lower.contains("test") || lower.contains("<dnt>") || lower.contains("not used");
    let plain = !name.is_empty() && name.chars().count() <= 40 && name.chars().all(|c| !c.is_control());
    (matches!(kind, "BUFF" | "DEBUFF") && plain && !test).then_some((id, name))
}

/// The buffs' and debuffs' icon names, by effect ID. An icon is named by the last part of
/// its path (`Item/ETC/Icon_Item_Usable_Godstone_WP_r_001`), without `.png`.
pub fn icon_names(table: &Map<String, Value>) -> BTreeMap<u32, String> {
    table
        .iter()
        .filter_map(|(id, e)| {
            let (id, _) = shown(id, e)?;
            let icon = e.get("icon")?.as_str()?;
            let name = icon.rsplit('/').next()?.trim_end_matches(".png").trim_end_matches(".webp");
            crate::shop_icons::plain(name).then(|| (id, name.to_string()))
        })
        .collect()
}

/// The buffs' and debuffs' names, by effect ID.
pub fn effect_names(table: &Map<String, Value>) -> BTreeMap<u32, String> {
    table.iter().filter_map(|(id, e)| shown(id, e)).map(|(id, name)| (id, name.to_string())).collect()
}

/// What each buff and debuff does, in the game's words, by effect ID: the ones that say
/// more than the name does ("Stun" is all Stun's says), on one line, of a tooltip's length.
pub fn effect_descriptions(table: &Map<String, Value>) -> BTreeMap<u32, String> {
    table
        .iter()
        .filter_map(|(id, e)| {
            let (id, name) = shown(id, e)?;
            let text = e.get("description")?.as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
            let says_more = !text.is_empty() && !text.eq_ignore_ascii_case(name) && text.chars().count() <= 300;
            says_more.then_some((id, text))
        })
        .collect()
}

/// The skill families our own names rename (`scripts/skill-names.json`), if the file is
/// there. A skill we renamed is one the lists had wrong since a patch, and the table may
/// be as old: it still calls the effect of the Chanter's Tempest's Call (family 1816)
/// Sprint Mantra, the skill Season 2 took away. Such a family's effects keep its skill's
/// name.
fn renamed_families(own: &Path) -> BTreeSet<u32> {
    let Ok(bytes) = fs::read(own) else { return BTreeSet::new() };
    let doc: Value = serde_json::from_slice(&bytes).unwrap_or_default();
    doc["families"].as_object().into_iter().flatten().filter_map(|(family, _)| family.parse().ok()).collect()
}

/// The family of the skill an effect comes from (an effect's ID is its skill's and one
/// more digit), for a class skill's.
fn family_of(effect: u32) -> Option<u32> {
    (110_000_000..200_000_000).contains(&effect).then_some(effect / 100_000)
}

pub fn run(table: &Path, dir: &Path, read: &str, own: &Path) -> Result<()> {
    let bytes = fs::read(table).with_context(|| format!("can't read {}", table.display()))?;
    let Value::Object(table) = serde_json::from_slice(&bytes)? else { bail!("{} isn't a JSON object", table.display()) };
    let names = icon_names(&table);
    if names.is_empty() {
        bail!("no effect in the table names an icon");
    }
    let wanted: BTreeSet<String> = names.values().cloned().collect();
    crate::shop_icons::fetch_all_sized(&wanted, dir, crate::skill_icons::SIZE)?;
    // Only those that came: an effect whose icon didn't keeps its skill's.
    let icons: BTreeMap<u32, String> = names
        .into_iter()
        .map(|(id, name)| (id, crate::shop_icons::file_for(&name)))
        .filter(|(_, file)| dir.join(file).is_file())
        .collect();
    let renamed = renamed_families(own);
    let mut names = effect_names(&table);
    names.retain(|id, _| !family_of(*id).is_some_and(|f| renamed.contains(&f)));
    let mut descriptions = effect_descriptions(&table);
    descriptions.retain(|id, _| !family_of(*id).is_some_and(|f| renamed.contains(&f)));
    let doc = json!({
        "source": {
            "icons": crate::item_icons::ASSETS,
            "which": "which effect shows which icon, what each buff and debuff is called and what it does: the table of the game's effects packed inside NotMeter (another Aion 2 meter, closed source, no licence), which it compiled from the game. Only each buff's and debuff's ID, its icon's name and its English name and description are taken. Used at the maintainer's own decision; removed on request.",
            "read": read,
            "size": crate::skill_icons::SIZE,
            "note": "Aion 2 names and artwork, belonging to NCSOFT. Not covered by Glass Cannon's MIT licence. Made with packet-lab effects.",
        },
        "icons": icons,
        "names": names,
        "descriptions": descriptions,
    });
    let out = dir.join("effects.json");
    fs::write(&out, serde_json::to_string_pretty(&doc)? + "\n").with_context(|| format!("writing {}", out.display()))?;
    println!(
        "done: icons for {} effects ({} files), names for {} and descriptions for {} in {}",
        icons.len(),
        icons.values().collect::<BTreeSet<_>>().len(),
        names.len(),
        descriptions.len(),
        dir.display()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn effects_and_their_icon_names() {
        let table: Map<String, Value> = serde_json::from_str(
            r#"{
                "190900001": { "icon": "ICON_TE_SKILL_026", "name": "Martial Spirit", "type": "BUFF" },
                "100": { "icon": "ICON_Abnormal_Stun.png", "name": "Stun", "type": "DEBUFF" },
                "30010151": { "icon": "Item/ETC/Icon_Item_Usable_Godstone_WP_r_001", "name": "Poison", "type": "DEBUFF" },
                "190900311": { "icon": "", "name": "Pull", "type": "DEBUFF" },
                "5": { "name": "No icon", "type": "BUFF" },
                "6": { "icon": "../x y", "name": "Odd", "type": "BUFF" },
                "315": { "icon": "ICON_Abnormal_Pet", "name": "Frame Decor: Enraged Reda", "type": "PASSIVE" },
                "231": { "icon": "ICON_Abnormal_DotMp", "name": "For Testing Abnormal status", "type": "BUFF" },
                "232": { "icon": "ICON_Abnormal_DotMp" },
                "4000000000": { "icon": "ICON_TOO_BIG", "name": "Too big", "type": "BUFF" },
                "notanid": { "icon": "ICON_X", "name": "x", "type": "BUFF" }
            }"#,
        )
        .unwrap();
        assert_eq!(
            icon_names(&table).into_iter().collect::<Vec<_>>(),
            [
                (100, "ICON_Abnormal_Stun".to_string()),
                (30_010_151, "Icon_Item_Usable_Godstone_WP_r_001".to_string()),
                (190_900_001, "ICON_TE_SKILL_026".to_string())
            ]
        );
    }

    #[test]
    fn an_effects_skill_family() {
        assert_eq!(family_of(181_600_401), Some(1816));
        assert_eq!(family_of(190_900_001), Some(1909));
        // A mob skill's effect, a status, an item's: no class skill's.
        assert_eq!([16_043_901, 100, 22_101_051, 1_000_000_001].map(family_of), [None; 4]);
        // (No file of our own names: nothing is renamed.)
        assert!(renamed_families(Path::new("no such file.json")).is_empty());
    }

    #[test]
    fn buffs_and_debuffs_by_the_games_names() {
        let table: Map<String, Value> = serde_json::from_str(
            r#"{
                "190900001": { "icon": "ICON_TE_SKILL_026", "name": "Martial Spirit", "type": "BUFF" },
                "113400271": { "icon": "", "name": "Predation", "type": "BUFF" },
                "100": { "name": " Stun ", "type": "DEBUFF" },
                "315": { "name": "Frame Decor: Enraged Reda", "type": "PASSIVE" },
                "222": { "name": "Test_Knockdown", "type": "DEBUFF" },
                "231": { "name": "For Testing Abnormal status inflicted by OnLanding", "type": "BUFF" },
                "120800001": { "name": "Provoke <DNT>", "type": "DEBUFF" },
                "7": { "name": "", "type": "BUFF" },
                "8": { "name": "A name much too long to be the name of anything a player sees", "type": "BUFF" },
                "9": { "name": "No kind" },
                "4000000000": { "name": "Too big", "type": "BUFF" }
            }"#,
        )
        .unwrap();
        assert_eq!(
            effect_names(&table).into_iter().collect::<Vec<_>>(),
            [(100, "Stun".to_string()), (113_400_271, "Predation".to_string()), (190_900_001, "Martial Spirit".to_string())]
        );
    }

    #[test]
    fn what_a_buff_does_when_it_says_more_than_its_name() {
        let table: Map<String, Value> = serde_json::from_str(
            r#"{
                "190900001": { "name": "Martial Spirit", "type": "BUFF", "description": "Increases the damage of [Ascending Blow]\n and [Exploding Fist] by 150%" },
                "100": { "name": "Stun", "type": "DEBUFF", "description": "stun" },
                "101": { "name": "Bind", "type": "DEBUFF", "description": "" },
                "102": { "name": "Slow", "type": "DEBUFF" },
                "315": { "name": "Frame Decor", "type": "PASSIVE", "description": "Shows a frame" },
                "222": { "name": "Test_Knockdown", "type": "DEBUFF", "description": "Knocks down" }
            }"#,
        )
        .unwrap();
        assert_eq!(
            effect_descriptions(&table).into_iter().collect::<Vec<_>>(),
            [(190_900_001, "Increases the damage of [Ascending Blow] and [Exploding Fist] by 150%".to_string())]
        );
    }
}
