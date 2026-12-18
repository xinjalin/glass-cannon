//! `packet-lab effect-icons`: each buff's and debuff's own icon.
//!
//! The game shows an effect with a picture of its own, which is often not its skill's: the
//! Brawler's Martial Spirit comes from Ground Smash and shows a figure in green flame
//! (`ICON_TE_SKILL_026`, which no skill uses), and a stun or a silence has the status's
//! own (`ICON_Abnormal_…`). Going by the skill, an action bar's buff wore the skill's icon
//! and couldn't be told from it, or from the game's.
//!
//! A table of the game's effects (each with its icon's name) says which; each icon is
//! downloaded from NCSOFT's own game asset server, shrunk to the official skill icons'
//! size and saved in `gamedata` under its own name, and `gamedata/effect-icons.json` says
//! which effect uses which file. Icons already there are kept; an effect whose icon the
//! server doesn't have is left out (it keeps its skill's).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};

/// The effects in the table and their icon names, by effect ID. An icon is named by the
/// last part of its path (`Item/ETC/Icon_Item_Usable_Godstone_WP_r_001`), without `.png`.
pub fn icon_names(table: &Map<String, Value>) -> BTreeMap<u32, String> {
    table
        .iter()
        .filter_map(|(id, e)| {
            // (An ID with its top bit set would be read as an icon key's mark in the app.)
            let id: u32 = id.parse().ok().filter(|id| *id < 0x8000_0000)?;
            let icon = e.get("icon")?.as_str()?;
            let name = icon.rsplit('/').next()?.trim_end_matches(".png").trim_end_matches(".webp");
            crate::shop_icons::plain(name).then(|| (id, name.to_string()))
        })
        .collect()
}

pub fn run(table: &Path, dir: &Path, read: &str) -> Result<()> {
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
    let doc = json!({
        "source": {
            "icons": crate::item_icons::ASSETS,
            "which": "which effect shows which icon: the table of the game's effects packed inside NotMeter (another Aion 2 meter, closed source, no licence), which it compiled from the game. Only each effect's ID and its icon's name are taken. Used at the maintainer's own decision; removed on request.",
            "read": read,
            "size": crate::skill_icons::SIZE,
            "note": "Aion 2 artwork, belonging to NCSOFT. Not covered by Glass Cannon's MIT licence. Made with packet-lab effect-icons.",
        },
        "icons": icons,
    });
    let out = dir.join("effect-icons.json");
    fs::write(&out, serde_json::to_string_pretty(&doc)? + "\n").with_context(|| format!("writing {}", out.display()))?;
    println!("done: icons for {} effects ({} files) in {}", icons.len(), icons.values().collect::<BTreeSet<_>>().len(), dir.display());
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
                "100": { "icon": "ICON_Abnormal_Stun.png" },
                "30010151": { "icon": "Item/ETC/Icon_Item_Usable_Godstone_WP_r_001" },
                "190900311": { "icon": "" },
                "5": { "name": "No icon" },
                "6": { "icon": "../x y" },
                "4000000000": { "icon": "ICON_TOO_BIG" },
                "notanid": { "icon": "ICON_X" }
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
}
