//! `packet-lab market-icons`: an icon for each material, consumable and currency in
//! `gamedata/items.json` (the market window's items that aren't gear or the Black Cloud
//! Merchant's), by the icon names a scraped item database gives each item ID.
//!
//! Each item's icon name goes into `items.json` (nothing else in it changes but its
//! `source`), and each icon into `gamedata` as `<icon>.png` at [`SIZE`] pixels, the size
//! the shop's and gear's icons are (an icon already there, one of theirs among them, is
//! kept). Items the app finds an icon for before it looks here (in `gear.json`, or in
//! `shop-items.json`: a pet item's portrait, a skin's icon) get none, so nothing is
//! shipped that would never be shown. A pet's soul shows the pet's portrait, the same
//! picture as `pet_<id>.png`: its icon name is that file's, `pet_<id>`, and nothing new is
//! fetched for it. An icon name another command owns, at its own size (a buff's icon:
//! `effects`, 96 px; `item-icons`, 64 px; a skill's: `skill-icons`), is only ever reused:
//! when its file isn't there yet, it isn't made here at 48 px (that command would then keep
//! the small copy for good), and its items are left without an icon name till that command
//! has run. Icons are taken from folders of icons already downloaded from NCSOFT's game
//! asset server at full size, when given; the rest are downloaded from that server one
//! at a time, [`PAUSE`] apart. One it doesn't have (a 404 or a 410) is listed and skipped,
//! and its items are left without an icon name. Any other answer (429 slow down, a 5xx, no
//! answer at all) stops the run there and then, and items.json is left as it was: nothing
//! is taken off an item for an icon that couldn't be asked for. Each file is written under
//! a temporary name and renamed once whole, so a run stopped part way leaves no
//! half-written icon and can be run again to finish.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Map, Value};

use crate::item_icons::ASSETS;
use crate::shop_icons::{file_for, plain};

/// The shop's and gear's icon size: the market window shows them at about two lines' height.
const SIZE: u32 = 48;
/// items.json's word on the icons' sizes: the ones made here are [`SIZE`]; the rest it names
/// are pictures already shipped at their own commands' sizes, reused as they are.
const SIZE_SAID: &str = "48 px for the icons this command makes (<icon>.png in the data folder, from the asset server on the date fetched); an item may instead name a picture already shipped, reused as it is: a pet's portrait (pet_<id>, 64 px, packet-lab pet-icons) or a buff's icon (64 px from packet-lab item-icons, 96 px from packet-lab effects)";
/// Between two downloads: one at a time, politely.
const PAUSE: Duration = Duration::from_secs(1);
/// No icon on the server is anywhere near this.
const MAX_ICON_BYTES: u64 = 512 * 1024;

/// An icon name as the scrape gives it (`Icon_…_001.webp`), without its extension.
fn icon_name(icon: &str) -> &str {
    icon.trim_end_matches(".webp").trim_end_matches(".png")
}

/// The items the app already shows an icon for before it looks in items.json, as it looks
/// (gear's, then the Black Cloud Merchant's: a pet's portrait, else the item's own icon),
/// so none is fetched that wouldn't be shown.
fn shown_already(gear: &Path, shop: &Path, dir: &Path) -> Result<BTreeSet<String>> {
    let there = |icon: Option<&str>| icon.is_some_and(|i| plain(i) && dir.join(file_for(i)).is_file());
    let mut shown = BTreeSet::new();
    for path in [gear, shop] {
        let doc: Value = serde_json::from_str(&fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?)?;
        let Some(all) = doc["gear"].as_object().or_else(|| doc["items"].as_object()) else { bail!("{} has no gear or items", path.display()) };
        for (id, it) in all {
            let portrait = it["pet"].as_u64().is_some_and(|p| dir.join(format!("pet_{p}.png")).is_file());
            if portrait || there(it["icon"].as_str()) {
                shown.insert(id.clone());
            }
        }
    }
    Ok(shown)
}

/// The pet portraits already in the data folder (`pet_<id>.png`, packet-lab pet-icons), by
/// the asset server's name for the same picture (`UT_Vehicle_Portrait_…`), which the pet's
/// item in `shop-items.json` has: an item with that icon (a pet's soul) shows the file.
fn portraits(shop: &Path, dir: &Path) -> Result<BTreeMap<String, String>> {
    let doc: Value = serde_json::from_str(&fs::read_to_string(shop).with_context(|| format!("reading {}", shop.display()))?)?;
    let Some(all) = doc["items"].as_object() else { bail!("{} has no items", shop.display()) };
    Ok(all
        .values()
        .filter_map(|it| Some((it["icon"].as_str().filter(|i| i.starts_with(PORTRAIT) && plain(i))?, it["pet"].as_u64()?)))
        .map(|(icon, pet)| (icon.to_string(), format!("pet_{pet}")))
        .filter(|(_, file)| dir.join(file_for(file)).is_file())
        .collect())
}

/// The asset server's pet portraits' names begin with this.
const PORTRAIT: &str = "UT_Vehicle_Portrait_";

/// The files other commands make, at their own sizes, by the icon names they list:
/// `effects.json`'s (96 px), `item-icons.json`'s (64 px) and `skill-icons.json`'s (96 px).
/// Reused when there; never made here.
const THEIRS: [&str; 3] = ["effects.json", "item-icons.json", "skill-icons.json"];

/// The icon names those commands list (a file of theirs that isn't there: none).
fn theirs(dir: &Path) -> Result<BTreeSet<String>> {
    let mut names = BTreeSet::new();
    for file in THEIRS {
        let path = dir.join(file);
        if !path.is_file() {
            continue;
        }
        let doc: Value = serde_json::from_str(&fs::read_to_string(&path).with_context(|| format!("reading {}", path.display()))?)?;
        let Some(icons) = doc["icons"].as_object() else { bail!("{} has no icons", path.display()) };
        names.extend(icons.values().filter_map(Value::as_str).map(|i| icon_name(i).to_string()));
    }
    Ok(names)
}

/// Gives each item of `list` (items.json's `items`) the icon name the scrape has for its
/// ID: a plain one (letters, digits and underscores), or none (an icon name it had before
/// is taken off; so is one for an item in `skip`, whose icon the app finds elsewhere), or
/// the file in `same` that holds the same picture. Returns the names given, by icon.
fn name_items(scrape: &Map<String, Value>, list: &mut Map<String, Value>, skip: &BTreeSet<String>, same: &BTreeMap<String, String>) -> BTreeMap<String, Vec<String>> {
    let mut by_icon: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (id, item) in list.iter_mut() {
        let Some(item) = item.as_object_mut() else { continue };
        let icon = scrape.get(id).filter(|_| !skip.contains(id)).and_then(|it| it["icon"].as_str()).map(icon_name).filter(|i| plain(i));
        let icon = icon.map(|i| same.get(i).map_or(i, String::as_str));
        match icon {
            Some(icon) => {
                item.insert("icon".into(), json!(icon));
                by_icon.entry(icon.to_string()).or_default().push(id.clone());
            }
            None => {
                item.remove("icon");
            }
        }
    }
    by_icon
}

/// Where an icon came from, or why it didn't.
#[derive(Debug, PartialEq)]
enum Got {
    There,
    Copied,
    Downloaded,
    /// The asset server hasn't got it: 404 (or 410).
    Refused(u16),
    Failed(String),
    /// Another command's icon (see [`THEIRS`]) whose file isn't there yet: not made here.
    Theirs,
    /// The asset server can't be asked now (429 slow down, a 5xx, any answer but a 404 or
    /// a 410, or no answer at all): the run stops.
    Halt(String),
}

/// One icon's full-size bytes from somewhere (the asset server, or a stand-in in a test).
type Fetch<'a> = &'a dyn Fn(&str) -> std::result::Result<Vec<u8>, Got>;

/// Puts `icon` into `dir` at [`SIZE`]: kept if it's there, shrunk from the first of `from`
/// that has it, else fetched (when `fetch` is given).
fn get_icon(icon: &str, dir: &Path, from: &[PathBuf], fetch: Option<Fetch>) -> Got {
    let out = dir.join(file_for(icon));
    if out.is_file() {
        return Got::There;
    }
    let part = dir.join(format!("{}.part", file_for(icon)));
    let local = from.iter().map(|f| f.join(file_for(icon))).find(|p| p.is_file());
    let (bytes, got) = match (local, fetch) {
        (Some(path), _) => match fs::read(&path) {
            Ok(b) => (b, Got::Copied),
            Err(e) => return Got::Failed(format!("reading {}: {e}", path.display())),
        },
        (None, Some(fetch)) => match fetch(icon) {
            Ok(b) => (b, Got::Downloaded),
            Err(got) => return got,
        },
        (None, None) => return Got::Failed("not in the folders given".into()),
    };
    match crate::item_icons::shrink(&bytes, &part, SIZE).and_then(|()| fs::rename(&part, &out).with_context(|| format!("naming {}", out.display()))) {
        Ok(()) => got,
        Err(e) => {
            let _ = fs::remove_file(&part);
            Got::Failed(format!("{e:#}"))
        }
    }
}

/// One icon from NCSOFT's asset server, full size.
fn download(agent: &ureq::Agent, icon: &str) -> std::result::Result<Vec<u8>, Got> {
    let url = format!("{ASSETS}/{}", file_for(icon));
    match agent.get(&url).call() {
        Ok(resp) => {
            let mut bytes = Vec::new();
            resp.into_reader().take(MAX_ICON_BYTES + 1).read_to_end(&mut bytes).map_err(|e| Got::Failed(format!("reading {url}: {e}")))?;
            if bytes.len() as u64 > MAX_ICON_BYTES {
                return Err(Got::Failed(format!("{url} is larger than expected")));
            }
            Ok(bytes)
        }
        Err(ureq::Error::Status(code, _)) => Err(answered(code, &url)),
        Err(e) => Err(Got::Halt(format!("downloading {url}: {e}"))),
    }
}

/// What an error status from the asset server means: only a 404 (or 410) is an icon it
/// hasn't got; any other (429 slow down, a 5xx, …) says nothing of the icon, and stops the
/// run.
fn answered(code: u16, url: &str) -> Got {
    if matches!(code, 404 | 410) {
        Got::Refused(code)
    } else {
        Got::Halt(format!("the asset server answered {code} for {url}"))
    }
}

/// What came of the icons: how many each way, and the ones that couldn't be had (why).
struct Fetched {
    count: BTreeMap<&'static str, usize>,
    missing: BTreeMap<String, String>,
}

/// Puts each of `icons` into `dir` (see [`get_icon`]), [`PAUSE`] (`pause`) between two
/// fetches; an icon of [`THEIRS`] (`theirs`) is only reused. A [`Got::Halt`] stops it: an
/// error, so that nothing is written to items.json.
fn fetch_icons<'i>(icons: impl Iterator<Item = &'i String>, dir: &Path, from: &[PathBuf], theirs: &BTreeSet<String>, fetch: Option<Fetch>, pause: Duration) -> Result<Fetched> {
    let mut f = Fetched { count: BTreeMap::new(), missing: BTreeMap::new() };
    let mut asked = false;
    for icon in icons {
        let there = dir.join(file_for(icon)).is_file();
        let got = if theirs.contains(icon) && !there {
            Got::Theirs
        } else {
            let fetches = !there && !from.iter().any(|f| f.join(file_for(icon)).is_file()) && fetch.is_some();
            if fetches && asked {
                std::thread::sleep(pause);
            }
            asked |= fetches;
            get_icon(icon, dir, from, fetch)
        };
        let key = match got {
            Got::There => "there already",
            Got::Copied => "shrunk from the folders given",
            Got::Downloaded => "downloaded",
            Got::Refused(code) => {
                f.missing.insert(icon.clone(), format!("the asset server answered {code}"));
                "not on the asset server"
            }
            Got::Failed(why) => {
                f.missing.insert(icon.clone(), why);
                "failed"
            }
            Got::Theirs => {
                f.missing.insert(icon.clone(), "another command's icon (effects, item-icons or skill-icons), not made yet: run that one first".into());
                "left to the command that owns them"
            }
            Got::Halt(why) => bail!(
                "stopped at {icon}: {why}. Nothing was written to the item list; the {} icons made so far are kept, so a later run carries on from here",
                f.count.get("downloaded").copied().unwrap_or(0) + f.count.get("shrunk from the folders given").copied().unwrap_or(0)
            ),
        };
        *f.count.entry(key).or_default() += 1;
    }
    Ok(f)
}

pub fn run(items: &Path, list: &Path, dir: &Path, from: &[PathBuf], fetched: &str, offline: bool) -> Result<()> {
    let text = fs::read_to_string(items).with_context(|| format!("reading {}", items.display()))?;
    let Value::Object(scrape) = serde_json::from_str(&text)? else { bail!("{} isn't a JSON object by item ID", items.display()) };
    let mut doc: Value = serde_json::from_str(&fs::read_to_string(list).with_context(|| format!("reading {}", list.display()))?)?;
    for f in from {
        if !f.is_dir() {
            bail!("{} isn't a folder", f.display());
        }
    }
    let Some(listed) = doc["items"].as_object_mut() else { bail!("{} has no items", list.display()) };
    let total = listed.len();
    let shown = shown_already(&dir.join("gear.json"), &dir.join("shop-items.json"), dir)?;
    let same = portraits(&dir.join("shop-items.json"), dir)?;
    let by_icon = name_items(&scrape, listed, &shown, &same);
    let agent = (!offline).then(|| {
        ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(30))
            .user_agent(crate::gamedata::USER_AGENT)
            .build()
    });
    let from_server = |icon: &str| download(agent.as_ref().expect("an agent when online"), icon);
    let fetch: Option<Fetch> = if agent.is_some() { Some(&from_server) } else { None };
    let Fetched { count, missing } = fetch_icons(by_icon.keys(), dir, from, &theirs(dir)?, fetch, PAUSE)?;
    // Items whose icon couldn't be had keep no name for it.
    let mut unnamed = 0;
    for (icon, ids) in &by_icon {
        if missing.contains_key(icon) {
            for id in ids {
                if let Some(item) = listed.get_mut(id).and_then(Value::as_object_mut) {
                    item.remove("icon");
                    unnamed += 1;
                }
            }
        }
    }
    let named = by_icon.values().map(Vec::len).sum::<usize>() - unnamed;
    let source = doc["source"].as_object_mut().context("no source in the list")?;
    source.insert(
        "kept".into(),
        json!("materials, consumables and currencies: name, grade when not Common, whether it is a currency, and its icon's name (when gear.json and shop-items.json give it none)"),
    );
    source.insert(
        "icons".into(),
        json!({
            "from": ASSETS,
            "names": "each item's icon name from the same scraped item database, by item ID",
            "fetched": fetched,
            "size": SIZE_SAID,
            "note": "Aion 2 artwork, belonging to NCSOFT. Not covered by Glass Cannon's MIT licence. Made with packet-lab market-icons.",
        }),
    );
    fs::write(list, serde_json::to_string(&doc)? + "\n").with_context(|| format!("writing {}", list.display()))?;
    let elsewhere = listed_ids(&doc).filter(|id| shown.contains(*id)).count();
    println!("{named} of {total} items given their icon in {} ({elsewhere} have theirs in gear.json or shop-items.json)", list.display());
    for (what, n) in &count {
        println!("  {n} icons {what}");
    }
    for (icon, why) in &missing {
        println!("  without: {icon} ({why}; {} items)", by_icon[icon].len());
    }
    Ok(())
}

/// The item IDs of items.json.
fn listed_ids(doc: &Value) -> impl Iterator<Item = &String> {
    doc["items"].as_object().into_iter().flat_map(|m| m.keys())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("market-icons-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn items_take_their_icon_names_from_the_scrape() {
        let scrape: Value = serde_json::from_str(
            r#"{ "1": { "icon": "Icon_Item_A_001.webp" }, "2": { "icon": "Icon_Item_A_001.webp" },
                 "3": { "icon": "../x.webp" }, "4": { "icon": null, "error": "404" }, "9": { "icon": "Icon_Other.webp" } }"#,
        )
        .unwrap();
        let mut list: Value = serde_json::from_str(
            r#"{ "1": { "name": "One" }, "2": { "name": "Two", "grade": "Rare" }, "3": { "name": "Odd" },
                 "4": { "name": "Stub", "icon": "Icon_Old" }, "5": { "name": "Not scraped" } }"#,
        )
        .unwrap();
        let by_icon = name_items(scrape.as_object().unwrap(), list.as_object_mut().unwrap(), &BTreeSet::from(["9".to_string()]), &BTreeMap::new());
        // One icon shared by two items; a name that isn't a plain file name, a stub and an
        // item the scrape hasn't got: none (an old one taken off).
        assert_eq!(by_icon, BTreeMap::from([("Icon_Item_A_001".to_string(), vec!["1".to_string(), "2".to_string()])]));
        assert_eq!(list["1"]["icon"], "Icon_Item_A_001");
        assert_eq!(list["2"], json!({ "name": "Two", "grade": "Rare", "icon": "Icon_Item_A_001" }));
        assert!(list["3"].get("icon").is_none() && list["4"].get("icon").is_none() && list["5"].get("icon").is_none());
        // An item the app finds its icon for elsewhere: none.
        let mut nine: Value = serde_json::from_str(r#"{ "9": { "name": "Nine", "icon": "Icon_Other" } }"#).unwrap();
        assert!(name_items(scrape.as_object().unwrap(), nine.as_object_mut().unwrap(), &BTreeSet::from(["9".to_string()]), &BTreeMap::new()).is_empty());
        assert!(nine["9"].get("icon").is_none());
        // The same picture under another file's name: that file.
        let same = BTreeMap::from([("Icon_Other".to_string(), "pet_1001".to_string())]);
        assert_eq!(name_items(scrape.as_object().unwrap(), nine.as_object_mut().unwrap(), &BTreeSet::new(), &same).keys().collect::<Vec<_>>(), ["pet_1001"]);
        assert_eq!(nine["9"]["icon"], "pet_1001");
    }

    #[test]
    fn gear_and_shop_icons_and_pet_portraits_are_shown_already() {
        let dir = temp("shown");
        fs::write(dir.join("gear.json"), r#"{ "gear": { "11": { "name": "Blade", "icon": "Icon_Blade" }, "12": { "name": "Bow", "icon": "Icon_Missing" } } }"#).unwrap();
        fs::write(
            dir.join("shop-items.json"),
            r#"{ "items": { "21": { "kind": "pet", "name": "Fungie", "pet": 1001, "icon": "Icon_Pet" }, "22": { "kind": "skin", "name": "Robe", "icon": "Icon_Robe" },
                "23": { "kind": "pet", "name": "No portrait", "pet": 1002, "icon": "Icon_Pet2" }, "24": { "kind": "skin", "name": "Odd", "icon": "../Icon_Robe" } } }"#,
        )
        .unwrap();
        for f in ["Icon_Blade.png", "Icon_Robe.png", "pet_1001.png"] {
            fs::write(dir.join(f), b"PNG").unwrap();
        }
        let shown = shown_already(&dir.join("gear.json"), &dir.join("shop-items.json"), &dir).unwrap();
        // Gear with its file; a pet with its portrait; a skin with its file. Not: a file not
        // there, a pet with no portrait or icon file, a name that isn't a plain one.
        assert_eq!(shown, BTreeSet::from(["11", "21", "22"].map(String::from)));
        // A pet's portrait stands in for the same picture by the server's name; a pet with no
        // portrait file, or whose item's icon isn't the portrait, gives none.
        fs::write(
            dir.join("shop-items.json"),
            r#"{ "items": { "21": { "kind": "pet", "name": "Fungie", "pet": 1001, "icon": "UT_Vehicle_Portrait_Fungie_01" },
                "23": { "kind": "pet", "name": "No portrait", "pet": 1002, "icon": "UT_Vehicle_Portrait_Krall_01" },
                "25": { "kind": "pet", "name": "Item art", "pet": 1001, "icon": "Icon_Item_Vehicle_A_Fungie_001" } } }"#,
        )
        .unwrap();
        let same = portraits(&dir.join("shop-items.json"), &dir).unwrap();
        assert_eq!(same, BTreeMap::from([("UT_Vehicle_Portrait_Fungie_01".to_string(), "pet_1001".to_string())]));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn icons_are_shrunk_from_a_folder_and_kept() {
        let (from, dir) = (temp("from"), temp("dir"));
        image::RgbaImage::from_pixel(128, 128, image::Rgba([200, 10, 10, 255])).save(from.join("Icon_A.png")).unwrap();
        fs::write(dir.join("Icon_B.png"), b"KEPT").unwrap();
        assert_eq!(get_icon("Icon_A", &dir, std::slice::from_ref(&from), None), Got::Copied);
        let shrunk = image::open(dir.join("Icon_A.png")).unwrap();
        assert_eq!((shrunk.width(), shrunk.height()), (SIZE, SIZE));
        assert!(!dir.join("Icon_A.png.part").exists());
        // Already there: not touched.
        assert_eq!(get_icon("Icon_B", &dir, std::slice::from_ref(&from), None), Got::There);
        assert_eq!(fs::read(dir.join("Icon_B.png")).unwrap(), b"KEPT");
        // Nowhere, and nothing asked of the server.
        assert!(matches!(get_icon("Icon_C", &dir, std::slice::from_ref(&from), None), Got::Failed(_)));
        assert!(!dir.join("Icon_C.png").exists());
        // Not a PNG: nothing left behind.
        fs::write(from.join("Icon_D.png"), b"not a picture").unwrap();
        assert!(matches!(get_icon("Icon_D", &dir, std::slice::from_ref(&from), None), Got::Failed(_)));
        assert!(!dir.join("Icon_D.png").exists() && !dir.join("Icon_D.png.part").exists());
        fs::remove_dir_all(from).ok();
        fs::remove_dir_all(dir).ok();
    }

    fn png(path: &Path, px: u32) {
        image::RgbaImage::from_pixel(px, px, image::Rgba([10, 200, 10, 255])).save(path).unwrap();
    }

    #[test]
    fn another_commands_icons_are_reused_never_made_at_48_px() {
        let (from, dir) = (temp("theirs-from"), temp("theirs-dir"));
        // effects' buff icon (96 px) not made yet, item-icons' (64 px) there; both, and a
        // material's, in the folder of full-size icons.
        fs::write(dir.join("effects.json"), r#"{ "icons": { "1": "Icon_Fire.png" }, "names": {} }"#).unwrap();
        fs::write(dir.join("item-icons.json"), r#"{ "icons": { "2": "Icon_Food.png" } }"#).unwrap();
        fs::write(dir.join("gear.json"), r#"{ "gear": {} }"#).unwrap();
        fs::write(dir.join("shop-items.json"), r#"{ "items": {} }"#).unwrap();
        for f in ["Icon_Fire", "Icon_Food", "Icon_Mat"] {
            png(&from.join(file_for(f)), 128);
        }
        png(&dir.join("Icon_Food.png"), 64);
        assert_eq!(theirs(&dir).unwrap(), BTreeSet::from(["Icon_Fire".to_string(), "Icon_Food".to_string()]));
        let scrape = dir.join("scrape.json");
        fs::write(&scrape, r#"{ "11": { "icon": "Icon_Fire.webp" }, "12": { "icon": "Icon_Food.webp" }, "13": { "icon": "Icon_Mat.webp" } }"#).unwrap();
        let list = dir.join("items.json");
        fs::write(&list, r#"{ "items": { "11": { "name": "Firework" }, "12": { "name": "Stew" }, "13": { "name": "Ore" } }, "source": {} }"#).unwrap();
        run(&scrape, &list, &dir, std::slice::from_ref(&from), "2026-11-19", true).unwrap();
        // Not made at 48 px (effects would then keep it so): left for effects, its item
        // unnamed till then. Theirs that's there: reused as it is. The material's: made.
        assert!(!dir.join("Icon_Fire.png").exists());
        assert_eq!(image::open(dir.join("Icon_Food.png")).unwrap().width(), 64);
        assert_eq!(image::open(dir.join("Icon_Mat.png")).unwrap().width(), SIZE);
        let doc: Value = serde_json::from_str(&fs::read_to_string(&list).unwrap()).unwrap();
        assert!(doc["items"]["11"].get("icon").is_none());
        assert_eq!(doc["items"]["12"]["icon"], "Icon_Food");
        assert_eq!(doc["items"]["13"]["icon"], "Icon_Mat");
        // What items.json says of the sizes: the ones made here, and the reused ones'.
        assert!(SIZE_SAID.starts_with(&format!("{SIZE} px for the icons this command makes")));
        assert_eq!(doc["source"]["icons"]["size"], SIZE_SAID);
        fs::remove_dir_all(from).ok();
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn only_a_404_is_an_icon_missing_and_anything_else_stops_the_run() {
        let url = "https://example.invalid/Icon.png";
        assert_eq!(answered(404, url), Got::Refused(404));
        assert_eq!(answered(410, url), Got::Refused(410));
        for code in [429, 500, 502, 503, 403] {
            assert!(matches!(answered(code, url), Got::Halt(_)), "{code}");
        }
        let dir = temp("halt");
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(96, 96, image::Rgba([1, 2, 3, 255])).write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        let bytes = bytes.into_inner();
        let asked = std::cell::RefCell::new(Vec::new());
        // A stand-in server: has A, hasn't B, then says slow down.
        let server = |icon: &str| {
            asked.borrow_mut().push(icon.to_string());
            match icon {
                "Icon_A" => Ok(bytes.clone()),
                "Icon_B" => Err(answered(404, url)),
                _ => Err(answered(429, url)),
            }
        };
        let icons: Vec<String> = ["Icon_A", "Icon_B", "Icon_C", "Icon_D"].map(String::from).to_vec();
        let f = fetch_icons(icons[..2].iter(), &dir, &[], &BTreeSet::new(), Some(&server), Duration::ZERO).unwrap();
        assert_eq!(f.count.get("downloaded"), Some(&1));
        assert_eq!(f.missing.keys().collect::<Vec<_>>(), ["Icon_B"]);
        // 429: stopped there, D never asked (run() then writes nothing to items.json).
        asked.borrow_mut().clear();
        let e = fetch_icons(icons.iter(), &dir, &[], &BTreeSet::new(), Some(&server), Duration::ZERO).err().expect("a 429 stops the run");
        assert!(format!("{e:#}").contains("stopped at Icon_C") && format!("{e:#}").contains("429"), "{e:#}");
        assert_eq!(*asked.borrow(), ["Icon_B", "Icon_C"]);
        assert!(dir.join("Icon_A.png").is_file() && !dir.join("Icon_C.png").exists());
        fs::remove_dir_all(dir).ok();
    }
}
