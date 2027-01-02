//! `packet-lab merge-shop-items`, `merge-gear`, `merge-wings` and `merge-pets`: bring
//! `gamedata`'s files up to a newer client with the tables SkeeveAN's Aion DPS Meter reads
//! from the game (its `item_names.json`, `item_info.json`, `item_icons.json`, `wings.json` and
//! `pets.json`, at one commit), by ID.
//!
//! What's here is added to, never replaced: an entry of ours the newer tables don't have
//! stays (a title or statue once taken for wings goes to `items.json`). For one both have, their name, grade (and a piece of gear's item level) win; our
//! icon stays, except a piece of gear's, whose icon they have too. They have no icon name for
//! a skin, so a new one gets one only where our own data gives it away (see [`icons`]); the
//! rest show a letter until `packet-lab merge-skins` gives them one, and the skin IDs that no
//! icon's name says, from a checked table of its own ([`skins`]).
//!
//! Each reads from `--dir` and writes to `--out` (both `gamedata` unless said), so a merge
//! can be looked at in a folder of its own first.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use crate::shop_icons::{file_for, plain};
use crate::unknown::{outfit_of, skin_by_icon, skin_of};

/// The eight weapons there were before the Brawler's, as skin items call them.
const WEAPONS: [&str; 8] = ["Greatsword", "Longsword", "Dagger", "Bow", "Spellbook", "Orb", "Mace", "Staff"];
/// The Brawler's weapon, as skin items call it ("Abandoned Legacy (Skin: Fist)").
const FIST: &str = "Fist";
/// Fists whose set has named art, not a number: each picture was looked at beside its set's
/// other weapons before it went in (2027-01-01).
const FISTS_BY_HAND: [(&str, &str); 2] = [("Crown Chess", "Icon_WP_GT_Chess_01"), ("Eternal Sun", "Icon_WP_GT_Sun_01")];

/// A pet's portrait, as `packet-lab pet-icons` keeps them.
const PORTRAIT: u32 = 64;

/// Marks an entry of ours that the newer table no longer holds, and takes the mark off one it
/// does (the Collection page hides those you don't own). Says whether it's gone.
pub fn mark_gone(e: &mut Value, held: bool) -> bool {
    if let Some(e) = e.as_object_mut() {
        if held {
            e.remove("gone");
        } else {
            e.insert("gone".into(), json!(true));
        }
    }
    !held
}

/// Where the files are, where to write them, and the commit theirs are from.
pub struct Place {
    pub dir: PathBuf,
    pub out: PathBuf,
    pub commit: String,
}

/// A JSON file of ours, with how it's laid out (one line or many, and whether its lines end as
/// Windows' do), which is kept when it's written.
pub struct Ours {
    pub doc: Value,
    pub crlf: bool,
    pub pretty: bool,
}

impl Ours {
    pub fn read(path: &Path) -> Result<Self> {
        let text = read_text(path)?;
        Ok(Self {
            doc: serde_json::from_str(&text).with_context(|| format!("reading {}", path.display()))?,
            crlf: text.contains("\r\n"),
            pretty: text.starts_with("{\n") || text.starts_with("{\r\n"),
        })
    }

    pub fn write(&self, out: &Path) -> Result<()> {
        if let Some(dir) = out.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut text = if self.pretty { serde_json::to_string_pretty(&self.doc)? } else { serde_json::to_string(&self.doc)? } + "\n";
        if self.crlf {
            text = text.replace('\n', "\r\n");
        }
        fs::write(out, text).with_context(|| format!("writing {}", out.display()))
    }
}

impl Place {
    fn read(&self, file: &str) -> Result<Ours> {
        Ours::read(&self.dir.join(file))
    }

    fn write(&self, file: &str, ours: &Ours) -> Result<()> {
        ours.write(&self.out.join(file))
    }

    /// The pictures not in `dir` yet, fetched into `out`.
    fn fetch(&self, icons: BTreeSet<String>) -> Result<()> {
        let missing = icons.into_iter().filter(|i| plain(i) && !self.dir.join(crate::shop_icons::file_for(i)).exists()).collect();
        crate::shop_icons::fetch_all(&missing, &self.out)
    }

    /// Says in a file's `source` what was merged into it.
    fn credit(&self, doc: &mut Value, from: &str, note: &str) {
        doc["source"]["merged"] = json!({
            "from": format!("SkeeveAN's Aion DPS Meter, {from} (https://github.com/SkeeveAN/Aion-DPS-Meter)"),
            "commit": self.commit,
            "note": format!("{note} Read from the game's own tables: Aion 2 game data, belonging to NCSOFT, and not under that project's MIT licence."),
        });
    }
}

fn read_text(path: &Path) -> Result<String> {
    fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))
}

fn read_object(path: &Path) -> Result<Map<String, Value>> {
    match serde_json::from_str(&read_text(path)?).with_context(|| format!("reading {}", path.display()))? {
        Value::Object(m) => Ok(m),
        _ => bail!("{} isn't a JSON object by ID", path.display()),
    }
}

fn entries<'a>(doc: &'a mut Value, key: &str) -> Result<&'a mut Map<String, Value>> {
    doc[key].as_object_mut().with_context(|| format!("no {key} in our file"))
}

/// Their grade numbers (the character window's scale). Any other stops the merge: it's one
/// the app has no colour for.
fn grade(n: &Value) -> Result<&'static str> {
    Ok(match n.as_u64() {
        Some(1) => "Common",
        Some(2) => "Rare",
        Some(3) => "Epic",
        Some(4) => "Unique",
        Some(5) => "Heroic",
        Some(7) => "Special",
        _ => bail!("grade {n} isn't one we know"),
    })
}

/// The grades' names in the game's files, which aren't what the English game calls them.
fn grade_word(word: &str) -> Result<&'static str> {
    Ok(match word {
        "Common" => "Common",
        "Rare" => "Rare",
        "Legend" => "Epic",
        "Unique" => "Unique",
        "Epic" => "Heroic",
        "Special" => "Special",
        _ => bail!("grade {word} isn't one we know"),
    })
}

/// Sets a field, and says whether that changed it.
fn set(e: &mut Value, key: &str, to: Value) -> bool {
    let changed = e[key] != to;
    e[key] = to;
    changed
}

// ---------------------------------------------------------------- the merchant's items

#[derive(Debug, Default, PartialEq)]
struct ShopCounts {
    /// New items, by kind.
    added: BTreeMap<String, usize>,
    renamed: usize,
    graded: usize,
    regraded: usize,
    /// Titles and statues once taken for wings: they go to `items.json`.
    removed: BTreeMap<String, Value>,
    fists: usize,
    by_hand: usize,
    twins: usize,
}

/// `merge-shop-items`: names and grades from `item_names.json` (`id -> [grade, English, …]`).
pub fn shop_items(names: &Path, at: &Place) -> Result<()> {
    let theirs = read_object(names)?;
    let mut ours = at.read("shop-items.json")?;
    let pets = at.read("pets.json")?;
    let pets = crate::shop_items::pets_by_name(&pets.doc);
    let lent = lent_icons(&ours.doc);
    let items = entries(&mut ours.doc, "items")?;
    let c = merge_shop_items(items, &theirs, &pets, &lent)?;
    let total = items.len();
    let without = items.values().filter(|i| i.get("icon").is_none()).count();
    at.credit(
        &mut ours.doc,
        "Client/assets/aion2/items/item_names.json",
        "Names and grades, and the items the scrape didn't have; their icon names are worked out from ours. Made with packet-lab merge-shop-items.",
    );
    at.write("shop-items.json", &ours)?;
    println!("added {}: {:?}", c.added.values().sum::<usize>(), c.added);
    println!("{} renamed, {} given a grade, {} given another", c.renamed, c.graded, c.regraded);
    if !c.removed.is_empty() {
        let mut list = at.read("items.json")?;
        let new = to_items(entries(&mut list.doc, "items")?, &c.removed, &theirs)?;
        at.credit(
            &mut list.doc,
            "Client/assets/aion2/items/item_names.json",
            "Only the names and grades of the titles and statues that were in shop-items.json as wings. Made with packet-lab merge-shop-items.",
        );
        at.write("items.json", &list)?;
        println!("{} titles and statues weren't wings: moved to items.json, {new} of them new there", c.removed.len());
    }
    println!("icon names: {} Fists by their Greatsword's, {} by hand, {} by another item of the same look", c.fists, c.by_hand, c.twins);
    println!("done: {total} shop items ({without} without an icon name) saved to {}", at.out.display());
    Ok(())
}

/// (`lent`: the items whose icon is `merge-skins`', which can be taken back.)
fn merge_shop_items(items: &mut Map<String, Value>, theirs: &Map<String, Value>, pets: &BTreeMap<String, u32>, lent: &BTreeSet<String>) -> Result<ShopCounts> {
    let mut c = ShopCounts::default();
    items.retain(|id, e| {
        let wrong = e["kind"] == "wings" && e["name"].as_str().is_some_and(crate::shop_items::not_wings);
        if wrong {
            c.removed.insert(id.clone(), e.take());
        }
        !wrong
    });
    for (id, t) in theirs {
        let Some(mut new) = t[1].as_str().and_then(|name| crate::shop_items::kind(name, pets)) else { continue };
        let grade = grade(&t[0]).with_context(|| format!("item {id}"))?;
        let Some(e) = items.get_mut(id) else {
            *c.added.entry(new["kind"].as_str().unwrap_or_default().to_string()).or_default() += 1;
            new.insert("grade".into(), json!(grade));
            items.insert(id.clone(), Value::Object(new));
            continue;
        };
        match e.get("grade") {
            None => c.graded += 1,
            Some(g) if g != grade => c.regraded += 1,
            Some(_) => {}
        }
        c.renamed += usize::from(e["name"] != new["name"]);
        for (k, v) in new {
            e[k] = v;
        }
        e["grade"] = json!(grade);
    }
    icons(items, lent, &mut c);
    Ok(c)
}

/// Puts the titles and statues taken out of the shop's items into `items.json`'s, where the
/// other titles are, so each still has its name, grade and picture. One that's there already
/// only gets the picture it lacks. Says how many are new.
fn to_items(list: &mut Map<String, Value>, taken: &BTreeMap<String, Value>, theirs: &Map<String, Value>) -> Result<usize> {
    let mut added = 0;
    for (id, was) in taken {
        if !list.contains_key(id) {
            let t = theirs.get(id);
            let mut new = json!({ "name": t.and_then(|t| t[1].as_str()).or(was["name"].as_str()).unwrap_or_default() });
            // As the rest of that file: a grade only when it isn't Common.
            if let Some(g) = t.map(|t| grade(&t[0])).transpose().with_context(|| format!("item {id}"))?.filter(|g| *g != "Common") {
                new["grade"] = json!(g);
            }
            list.insert(id.clone(), new);
            added += 1;
        }
        let e = &mut list[id];
        if let (None, Some(icon)) = (e.get("icon"), was.get("icon")) {
            e["icon"] = icon.clone();
        }
    }
    Ok(added)
}

/// Icon names for the items that have none, from those that do:
///
/// - a Fist's is its set's: the art's number and tier as the Greatsword of the same name has
///   them (`Icon_WP_GS_0043_T03` -> `Icon_WP_GT_0043_T03`), where all eight other weapons of
///   that name agree on the number. (Every one of our 60 weapon sets does, and its gear's
///   Fists are numbered so.)
/// - a second item for a look we have (same kind, name and slot, one icon among them) has
///   that icon.
///
/// Nothing is worked out from a `lent` icon: it would stay when that one is taken back.
fn icons(items: &mut Map<String, Value>, lent: &BTreeSet<String>, c: &mut ShopCounts) {
    let mut looks: Looks = BTreeMap::new();
    for (_, e) in items.iter().filter(|(id, _)| !lent.contains(*id)) {
        let Some(icon) = e["icon"].as_str() else { continue };
        looks.entry(look_of(e)).or_default().insert(icon.to_string());
    }
    for e in items.values_mut().filter(|e| e.get("icon").is_none()) {
        let look = look_of(e);
        let (icon, count) = if let Some(one) = looks.get(&look).filter(|i| i.len() == 1).and_then(|i| i.first()) {
            (one.clone(), &mut c.twins)
        } else if look.0 == "skin" && look.2 == FIST {
            if let Some(icon) = fist_icon(&looks, &look.1) {
                (icon, &mut c.fists)
            } else if let Some((_, icon)) = FISTS_BY_HAND.iter().find(|(name, _)| *name == look.1) {
                (icon.to_string(), &mut c.by_hand)
            } else {
                continue;
            }
        } else {
            continue;
        };
        e["icon"] = json!(icon);
        *count += 1;
    }
}

/// What an item looks like, as far as its words go: its kind, name and slot.
type Look = (String, String, String);
/// The icons the items of each look have.
type Looks = BTreeMap<Look, BTreeSet<String>>;

fn look_of(e: &Value) -> Look {
    let word = |k: &str| e[k].as_str().unwrap_or_default();
    (word("kind").into(), word("name").trim_end_matches(" (Bound)").into(), word("slot").into())
}

/// A set's Fist's icon name, from its other weapons'.
fn fist_icon(looks: &Looks, set: &str) -> Option<String> {
    let of = |weapon: &str| looks.get(&("skin".into(), set.into(), weapon.into()));
    let (number, tier) = number_and_tier(of(WEAPONS[0])?.first()?)?;
    WEAPONS
        .iter()
        .all(|w| of(w).is_some_and(|icons| icons.iter().all(|i| number_and_tier(i).is_some_and(|(n, _)| n == number))))
        .then(|| format!("Icon_WP_GT_{number}_{tier}"))
}

/// The art's number and tier at the end of a weapon's icon name: `0043`, `T03`.
fn number_and_tier(icon: &str) -> Option<(&str, &str)> {
    let (rest, tier) = icon.rsplit_once('_')?;
    let number = rest.rsplit_once('_')?.1;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    (tier.strip_prefix('T').is_some_and(digits) && number.len() == 4 && digits(number)).then_some((number, tier))
}

// ---------------------------------------------------------------- the skins' icon names and IDs

/// A checked table of the skins' icon names and IDs: a row an item, and each value with the
/// list of sources that state it. (What else a row says, such as leads and names with no
/// picture, isn't for loading, and isn't read.)
#[derive(Debug, Deserialize)]
struct SkinTable {
    made: String,
    /// What each source is, by name.
    sources: BTreeMap<String, Value>,
    skins: Vec<SkinRow>,
    outfits: Vec<OutfitRow>,
}

#[derive(Debug, Deserialize)]
struct SkinRow {
    item: u32,
    name: String,
    slot: String,
    icon: IconCell,
    /// (None on an outfit's.)
    #[serde(default)]
    skin: Option<SkinCell>,
}

#[derive(Debug, Deserialize)]
struct IconCell {
    name: Option<String>,
    #[serde(default)]
    source: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct SkinCell {
    id: Option<u32>,
    #[serde(default)]
    source: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct OutfitRow {
    item: u32,
    name: String,
    /// The first six digits of its pieces' skin IDs.
    number: Option<u32>,
    #[serde(default)]
    pieces: Vec<u32>,
    /// Whether that's all of them.
    #[serde(default)]
    pieces_complete: bool,
    #[serde(default)]
    source: Vec<String>,
}

/// What the table calls our own reasoning (`--without inference`).
const INFERENCE: &str = "our inference";
/// Its name for values our file had before it.
const OURS: &str = "glass cannon data";
/// An outfit's source that is no source by itself: it holds as far as its pieces' IDs do.
const BY_PIECES: &str = "the pieces' own items";

#[derive(Debug, Default, PartialEq)]
struct SkinCounts {
    icons: usize,
    skins: usize,
    outfits: usize,
    /// Outfits whose pieces are stated too.
    pieces: usize,
    /// Icons left out because the ID that corrects what their name says is switched off.
    held: Vec<u32>,
    /// Rows for an item we don't have, or under another name.
    strangers: Vec<u32>,
}

/// What a run put in.
#[derive(Debug, Default, PartialEq)]
struct SkinsIn {
    counts: SkinCounts,
    /// How many values rest on each source (on more than one: each).
    sources: BTreeMap<String, usize>,
    /// The items whose icon is the table's.
    icons: BTreeSet<String>,
}

/// The items whose icon name `merge-skins` put in.
fn lent_icons(doc: &Value) -> BTreeSet<String> {
    doc["source"]["skins"]["icons"].as_array().into_iter().flatten().filter_map(|id| Some(id.as_u64()?.to_string())).collect()
}

/// `merge-skins`: icon names for the skins without one, and the skin IDs, outfit numbers and
/// pieces that an icon's name doesn't say, from a checked table. Each run first takes out what
/// the last one put in, so a value whose sources are all switched off goes, and the same run
/// twice changes nothing.
pub fn skins(table: &Path, without: &[String], dir: &Path, out: &Path) -> Result<()> {
    let table: SkinTable = serde_json::from_str(&read_text(table)?).with_context(|| format!("reading {}", table.display()))?;
    let off = switched_off(&table, without)?;
    let mut ours = Ours::read(&dir.join("shop-items.json"))?;
    let lent = lent_icons(&ours.doc);
    let items = entries(&mut ours.doc, "items")?;
    let named: BTreeSet<String> = lent.iter().filter_map(|id| items.get(id)?["icon"].as_str()).chain(table.skins.iter().filter_map(|r| r.icon.name.as_deref())).filter(|i| plain(i)).map(str::to_string).collect();
    let done = merge_skins(items, &table, &off, &lent);
    credit_skins(&mut ours.doc, &table, &done);
    ours.write(&out.join("shop-items.json"))?;
    let c = &done.counts;
    println!("icon names {}, skin IDs {}, outfit numbers {} ({} with their pieces)", c.icons, c.skins, c.outfits, c.pieces);
    println!("by source (a value may have more than one): {:?}", done.sources);
    if !c.held.is_empty() {
        println!("icon names left out, as they'd say another skin with no ID to correct them: {:?}", c.held);
    }
    if !c.strangers.is_empty() {
        println!("not an item of ours by that name: {:?}", c.strangers);
    }
    let left = unused_pictures(&named, out)?;
    if !left.is_empty() {
        println!("{} pictures there that no data file names any more, for you to delete: {}", left.len(), left.join(" "));
    }
    println!("done: saved to {}; shop-icons fetches the new pictures", out.display());
    Ok(())
}

/// The pictures of these icons that are in `dir` though none of its data files names them: what
/// a source switched off leaves behind. (A skin's picture may be a piece of gear's or an effect's
/// too. Names are compared without case, as Windows' files are.)
fn unused_pictures(icons: &BTreeSet<String>, dir: &Path) -> Result<Vec<String>> {
    let mut left: Vec<&String> = icons.iter().filter(|i| dir.join(file_for(i)).exists()).collect();
    for entry in fs::read_dir(dir).with_context(|| format!("reading {}", dir.display()))? {
        let path = entry?.path();
        if left.is_empty() || path.extension().is_none_or(|e| e != "json") {
            continue;
        }
        let text = read_text(&path)?.to_lowercase();
        left.retain(|i| {
            let i = i.to_lowercase();
            !text.contains(&format!("\"{i}\"")) && !text.contains(&format!("\"{i}.png\""))
        });
    }
    Ok(left.into_iter().map(|i| file_for(i)).collect())
}

/// The sources not to use, as the table names them.
fn switched_off(table: &SkinTable, without: &[String]) -> Result<BTreeSet<String>> {
    without
        .iter()
        .map(|w| {
            let name = if w == "inference" { INFERENCE } else { w };
            if !table.sources.contains_key(name) {
                bail!("the table has no source {w}; it has {:?}", table.sources.keys().collect::<Vec<_>>());
            }
            Ok(name.to_string())
        })
        .collect()
}

fn merge_skins(items: &mut Map<String, Value>, table: &SkinTable, off: &BTreeSet<String>, lent: &BTreeSet<String>) -> SkinsIn {
    for (id, e) in items.iter_mut() {
        let Some(e) = e.as_object_mut() else { continue };
        for field in ["skin", "outfit", "pieces"] {
            e.remove(field);
        }
        if lent.contains(id) {
            e.remove("icon");
        }
    }
    let mut done = SkinsIn::default();
    let on = |source: &[String]| source.iter().any(|s| !off.contains(s));
    let rests = |done: &mut SkinsIn, source: &[String]| {
        for s in source.iter().filter(|s| table.sources.contains_key(*s) && !off.contains(*s) && *s != OURS) {
            *done.sources.entry(s.clone()).or_default() += 1;
        }
    };
    for row in &table.skins {
        let id = row.item.to_string();
        let Some(e) = items.get_mut(&id).filter(|e| e["kind"] == "skin" && e["name"] == *row.name && e["slot"] == *row.slot) else {
            done.counts.strangers.push(row.item);
            continue;
        };
        let (said, source) = row.skin.as_ref().map_or((None, &[][..]), |s| (s.id, &s.source));
        let skin = said.filter(|_| on(source));
        if let (None, Some(icon)) = (e.get("icon"), row.icon.name.as_deref().filter(|i| plain(i) && on(&row.icon.source))) {
            e["icon"] = json!(icon);
            // A stand-in picture: its number is another set's.
            if skin.is_none() && said.is_some() && skin_by_icon(e).is_some_and(|by| Some(by) != said) {
                e.as_object_mut().expect("an item is an object").remove("icon");
                done.counts.held.push(row.item);
            } else {
                rests(&mut done, &row.icon.source);
                done.icons.insert(id);
                done.counts.icons += 1;
            }
        }
        // (Only what the icon's name doesn't say.)
        if let Some(skin) = skin.filter(|s| skin_by_icon(e) != Some(*s)) {
            e["skin"] = json!(skin);
            rests(&mut done, source);
            done.counts.skins += 1;
        }
    }
    let known: BTreeSet<u32> = items.values().filter(|e| e["kind"] == "skin").filter_map(skin_of).collect();
    for row in &table.outfits {
        let Some(e) = items.get_mut(&row.item.to_string()).filter(|e| e["slot"] == "Set" && e["name"] == *row.name) else {
            done.counts.strangers.push(row.item);
            continue;
        };
        let Some(number) = row.number else { continue };
        let named: Vec<String> = row.source.iter().filter(|s| *s != BY_PIECES).cloned().collect();
        let by_pieces = named.len() < row.source.len() && known.iter().any(|s| s / 100 == number);
        if !on(&named) && !by_pieces {
            continue;
        }
        // Its pieces hold when items of ours that still have their IDs give each of them, or when
        // no source of theirs is switched off: the table doesn't say which of them gave which.
        let whole = row.pieces_complete && (row.pieces.iter().all(|p| known.contains(p)) || (!named.is_empty() && named.iter().all(|s| !off.contains(s))));
        let pieces = if whole { row.pieces.clone() } else { Vec::new() };
        if outfit_of(e).is_some_and(|(n, by_icon)| n == number && (pieces.is_empty() || pieces == by_icon)) {
            continue;
        }
        e["outfit"] = json!(number);
        rests(&mut done, &named);
        done.counts.outfits += 1;
        if !pieces.is_empty() {
            e["pieces"] = json!(pieces);
            done.counts.pieces += 1;
        }
    }
    done
}

/// Says in the file's `source` what `merge-skins` put in, and from where; nothing when it's
/// nothing.
fn credit_skins(doc: &mut Value, table: &SkinTable, done: &SkinsIn) {
    let Some(source) = doc["source"].as_object_mut() else { return };
    source.remove("skins");
    if done.sources.is_empty() {
        return;
    }
    let from: Map<String, Value> = done.sources.keys().filter_map(|s| Some((s.clone(), table.sources.get(s)?.clone()))).collect();
    source.insert(
        "skins".into(),
        json!({
            "from": from,
            "table": format!("the checked table of {}", table.made),
            // (As numbers, in order.)
            "icons": done.icons.iter().filter_map(|id| id.parse::<u32>().ok()).collect::<BTreeSet<_>>(),
            "note": "`skin`, `outfit` and `pieces`, where an icon's name doesn't say them, and the icon names of the items in `icons`. Made with packet-lab merge-skins, which can take them out again. Aion 2 game data, belonging to NCSOFT, and not under Glass Cannon's MIT licence.",
        }),
    );
}

// ---------------------------------------------------------------- gear

#[derive(Debug, Default, PartialEq)]
struct GearCounts {
    added: usize,
    renamed: usize,
    regraded: usize,
    levels: usize,
    icons: usize,
    /// Ours that the client has no name for: left as they were.
    unnamed: usize,
}

/// `merge-gear`: `item_info.json` (`id -> [English, slot, grade, tier, item level]`), only the
/// pieces the client has a name and we an icon for (the rest aren't in the game yet), and no
/// Arcana (`arcana.json`'s).
///
/// One of ours that the client no longer names stays as it was: the table still has such rows,
/// but with Korea's item levels. Checked 2027-01-01 against our older scrape, which has both
/// regions' levels: where they differ, all 122 such rows have Korea's, and none of the 3,202
/// named ones do (2,965 have the global game's, and 237 a newer one).
pub fn gear(info: &Path, names: &Path, icon_names: &Path, at: &Place) -> Result<()> {
    let (info, names, icon_names) = (read_object(info)?, read_object(names)?, read_object(icon_names)?);
    let mut ours = at.read("gear.json")?;
    let gear = entries(&mut ours.doc, "gear")?;
    let (c, wanted) = merge_gear(gear, &info, &names, &icon_names)?;
    let total = gear.len();
    at.credit(
        &mut ours.doc,
        "Backend/src/data/aion2/item_info.json and item_icons.json",
        "Names, grades, item levels and icon names, and the pieces the scrape didn't have. Made with packet-lab merge-gear.",
    );
    at.write("gear.json", &ours)?;
    println!("added {}; {} renamed, {} of another grade, {} of another item level, {} with another icon", c.added, c.renamed, c.regraded, c.levels, c.icons);
    println!("{} the client no longer names, left as they were", c.unnamed);
    println!("done: {total} pieces of gear saved to {}", at.out.display());
    at.fetch(wanted)
}

fn merge_gear(
    gear: &mut Map<String, Value>,
    info: &Map<String, Value>,
    names: &Map<String, Value>,
    icon_names: &Map<String, Value>,
) -> Result<(GearCounts, BTreeSet<String>)> {
    let mut c = GearCounts::default();
    let mut wanted = BTreeSet::new();
    for (id, t) in info {
        let Some(name) = t[0].as_str() else { continue };
        let icon = icon_names.get(id).and_then(Value::as_str).filter(|i| plain(i));
        let (known, named) = (gear.contains_key(id), names.contains_key(id));
        if known && !named {
            c.unnamed += 1;
            continue;
        }
        if !known && (!named || icon.is_none() || t[1] == "Arcana") {
            continue;
        }
        let grade = grade(&t[2]).with_context(|| format!("item {id}"))?;
        let e = gear.entry(id.clone()).or_insert_with(|| json!({}));
        let renamed = set(e, "name", json!(name));
        let regraded = set(e, "grade", json!(grade));
        let level = t[4].as_u64().is_some_and(|l| set(e, "level", json!(l)));
        let looks = icon.is_some_and(|i| set(e, "icon", json!(i)));
        if looks {
            wanted.extend(icon.map(str::to_string));
        }
        if known {
            c.renamed += usize::from(renamed);
            c.regraded += usize::from(regraded);
            c.levels += usize::from(level);
            c.icons += usize::from(looks);
        } else {
            c.added += 1;
        }
    }
    Ok((c, wanted))
}

// ---------------------------------------------------------------- wings

#[derive(Debug, Default, PartialEq)]
struct WingCounts {
    added: usize,
    renamed: usize,
    regraded: usize,
    /// Only ours: no longer in the game's table.
    gone: usize,
}

/// `merge-wings`: `wings.json` (`id -> { names, icon, grade }`).
pub fn wings(wings: &Path, at: &Place) -> Result<()> {
    let theirs = read_object(wings)?;
    let mut ours = at.read("wings.json")?;
    let mine = entries(&mut ours.doc, "wings")?;
    let (c, wanted) = merge_wings(mine, &theirs)?;
    let names: BTreeSet<String> = mine.values().filter_map(|w| Some(w["name"].as_str()?.to_lowercase())).collect();
    let total = mine.len();
    at.credit(
        &mut ours.doc,
        "Backend/src/data/aion2/wings.json",
        "Names and grades, and the wings the scrape didn't have with their icon names. `gone`: this commit no longer has it. Made with packet-lab merge-wings.",
    );
    at.write("wings.json", &ours)?;
    println!("added {}; {} renamed, {} of another grade; {} only ours, kept and marked gone", c.added, c.renamed, c.regraded, c.gone);
    // How many of the merchant's wing items have a wing to tie to.
    let shop = at.read("shop-items.json")?;
    let items: Vec<&str> = shop.doc["items"].as_object().into_iter().flatten().filter(|(_, i)| i["kind"] == "wings").filter_map(|(_, i)| i["name"].as_str()).collect();
    let untied = items.iter().filter(|n| !names.contains(&n.to_lowercase())).count();
    println!("done: {total} wings saved to {}; {untied} of {} wing items have none of that name", at.out.display(), items.len());
    at.fetch(wanted)
}

fn merge_wings(mine: &mut Map<String, Value>, theirs: &Map<String, Value>) -> Result<(WingCounts, BTreeSet<String>)> {
    let mut c = WingCounts::default();
    let mut wanted = BTreeSet::new();
    for (id, t) in theirs {
        let Some(name) = t["names"]["en"].as_str() else { continue };
        let grade = grade_word(t["grade"].as_str().unwrap_or_default()).with_context(|| format!("wing {id}"))?;
        let known = mine.contains_key(id);
        let e = mine.entry(id.clone()).or_insert_with(|| json!({}));
        let renamed = set(e, "name", json!(name));
        let regraded = set(e, "grade", json!(grade));
        if known {
            c.renamed += usize::from(renamed);
            c.regraded += usize::from(regraded);
        } else {
            c.added += 1;
        }
        // A wing's side is its ID's first two digits, as all we had before say.
        if e.get("faction").is_none() {
            e["faction"] = match &id.get(..2) {
                Some("30") => json!("Elyos"),
                Some("40") => json!("Asmodians"),
                _ => bail!("wing {id} is neither side's"),
            };
        }
        if let (None, Some(icon)) = (e.get("icon"), t["icon"].as_str().filter(|i| plain(i))) {
            e["icon"] = json!(icon);
            wanted.insert(icon.to_string());
        }
    }
    for (id, e) in mine.iter_mut() {
        c.gone += usize::from(mark_gone(e, theirs.contains_key(id)));
    }
    Ok((c, wanted))
}

// ---------------------------------------------------------------- pets

#[derive(Debug, Default, PartialEq)]
struct PetCounts {
    added: usize,
    renamed: usize,
    linked: usize,
}

/// `merge-pets`: the client's `pets.json` (`pets: id -> { key, category, names }`, `shop:
/// item -> pet`), each new pet's portrait, and the merchant's pet items tied to their pets.
pub fn pets(pets: &Path, at: &Place) -> Result<()> {
    let theirs = Value::Object(read_object(pets)?);
    let mut ours = at.read("pets.json")?;
    let mut shop = at.read("shop-items.json")?;
    let mine = entries(&mut ours.doc, "pets")?;
    let (c, portraits) = merge_pets(mine, entries(&mut shop.doc, "items")?, &theirs)?;
    let total = mine.len();
    at.credit(
        &mut ours.doc,
        "Client/assets/aion2/pets/pets.json",
        "Names and genus, and the pets the scrape didn't have. Made with packet-lab merge-pets.",
    );
    at.write("pets.json", &ours)?;
    if c.linked > 0 {
        at.write("shop-items.json", &shop)?;
    }
    println!("added {}; {} renamed; {} pet items tied to their pet", c.added, c.renamed, c.linked);
    println!("done: {total} pets saved to {}", at.out.display());
    let missing: BTreeMap<String, String> = portraits.into_iter().filter(|(file, _)| !at.dir.join(file).exists()).collect();
    crate::shop_icons::fetch_as(&missing, &at.out, PORTRAIT)
}

/// Their pets and the portraits to fetch (file -> icon name).
fn merge_pets(mine: &mut Map<String, Value>, items: &mut Map<String, Value>, theirs: &Value) -> Result<(PetCounts, BTreeMap<String, String>)> {
    let mut c = PetCounts::default();
    let mut portraits = BTreeMap::new();
    for (id, t) in theirs["pets"].as_object().context("their file has no pets")? {
        let Some(name) = t["names"]["en"].as_str() else { continue };
        let genus = match t["category"].as_str().unwrap_or_default() {
            "Intellect" => "Cogni",
            "Feral" => "Fera",
            "Nature" => "Natura",
            "Trans" => "Varian",
            "Special" => "Special",
            other => bail!("pet {id}: genus {other} isn't one we know"),
        };
        let known = mine.contains_key(id);
        let e = mine.entry(id.clone()).or_insert_with(|| json!({}));
        let renamed = set(e, "name", json!(name));
        e["genus"] = json!(genus);
        if known {
            c.renamed += usize::from(renamed);
            continue;
        }
        c.added += 1;
        if let (Ok(id), Some(icon)) = (id.parse::<u32>(), t["key"].as_str().map(|k| format!("UT_Vehicle_Portrait_{k}")).filter(|i| plain(i))) {
            portraits.insert(format!("pet_{id}.png"), icon);
        }
    }
    for (item, pet) in theirs["shop"].as_object().into_iter().flatten() {
        let Some(pet) = pet.as_u64().filter(|p| mine.contains_key(&p.to_string())) else { continue };
        if let Some(e) = items.get_mut(item).filter(|e| e["kind"] == "pet" && e.get("pet").is_none()) {
            e["pet"] = json!(pet);
            c.linked += 1;
        }
    }
    Ok((c, portraits))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(v: Value) -> Map<String, Value> {
        match v {
            Value::Object(m) => m,
            _ => panic!("not an object"),
        }
    }

    /// The eight weapons of a set, from item `first`, with their icons' number (the last's
    /// another when `odd`).
    fn set_of_eight(items: &mut Map<String, Value>, first: u32, name: &str, number: &str, odd: Option<&str>) {
        for (i, (slot, art)) in WEAPONS.iter().zip(["GS", "SW", "DA", "BW", "MB", "OR", "MA", "ST"]).enumerate() {
            let number = odd.filter(|_| i == 7).unwrap_or(number);
            // The Dagger's tier is another: only the Greatsword's counts.
            let tier = if i == 2 { "T05" } else { "T04" };
            items.insert((first + i as u32).to_string(), json!({ "kind": "skin", "name": name, "slot": slot, "icon": format!("Icon_WP_{art}_{number}_{tier}"), "grade": "Rare" }));
        }
    }

    #[test]
    fn nothing_of_ours_is_dropped_and_our_icon_stays() {
        let mut items = object(json!({
            "1": { "kind": "skin", "name": "Dusk Vow", "slot": "Greatsword", "icon": "Icon_WP_GS_0009_T04" },
            "2": { "kind": "pet", "name": "Void", "icon": "Icon_Pet" },
            "3": { "kind": "skin", "name": "Blue Dawn", "slot": "Helm", "icon": "Icon_GM_0063_T03_Helmet", "grade": "Common" },
            "4": { "kind": "wings", "name": "Statue: Glorious Wings", "icon": "Icon_S" },
            "5": { "kind": "wings", "name": "Warrior Wings", "icon": "Icon_WingA_003A" },
        }));
        let theirs = object(json!({
            "1": [3, "Decanus Greatsword (Skin: Greatsword) (Bound)", "Zweihänder"],
            "3": [2, "Blue Dawn (Skin: Helm)"],
            "4": [3, "Statue: Glorious Wings (Bound)"],
            "6": [7, "Pet: Moon"],
            // A second item for a look we have: its icon. Neither name nor slot alone will do.
            "7": [2, "Blue Dawn (Skin: Helm) (Bound)"],
            "8": [2, "Blue Dawn (Skin: Boots) (Bound)"],
            "9": [1, "Elder Greatsword"],
        }));
        let c = merge_shop_items(&mut items, &theirs, &BTreeMap::from([("moon".to_string(), 1242)]), &BTreeSet::new()).unwrap();
        assert_eq!(items["1"], json!({ "kind": "skin", "name": "Decanus Greatsword", "slot": "Greatsword", "icon": "Icon_WP_GS_0009_T04", "grade": "Epic" }));
        assert_eq!(items["2"], json!({ "kind": "pet", "name": "Void", "icon": "Icon_Pet" }), "not in theirs: as it was");
        assert_eq!((&items["3"]["grade"], &items["3"]["icon"]), (&json!("Rare"), &json!("Icon_GM_0063_T03_Helmet")));
        assert!(!items.contains_key("4"), "a statue, not wings");
        assert!(items.contains_key("5"));
        assert_eq!(items["6"], json!({ "kind": "pet", "name": "Moon", "pet": 1242, "grade": "Special" }));
        assert_eq!(items["7"]["icon"], "Icon_GM_0063_T03_Helmet");
        assert!(items["8"].get("icon").is_none());
        assert!(!items.contains_key("9"), "nothing the merchant sells");
        assert_eq!(c.added, BTreeMap::from([("pet".to_string(), 1), ("skin".to_string(), 2)]));
        assert_eq!((c.renamed, c.graded, c.regraded, c.removed.len(), c.twins, c.fists), (1, 1, 1, 1, 1, 0));
        // Again: nothing more to do.
        let once = items.clone();
        let again = merge_shop_items(&mut items, &theirs, &BTreeMap::from([("moon".to_string(), 1242)]), &BTreeSet::new()).unwrap();
        assert_eq!((items, again), (once, ShopCounts::default()));
    }

    #[test]
    fn titles_and_statues_taken_for_wings_keep_their_name_grade_and_picture() {
        let wings = |name: &str, icon: &str| json!({ "kind": "wings", "name": name, "icon": icon });
        let mut items = object(json!({
            "1": wings("Title: Test Wings", "Icon_T"), "2": wings("Statue: Test Wings", "Icon_S"), "3": wings("Statue Scrap: Test Wings", "Icon_P"),
            "4": wings("Title: Gone Wings", "Icon_G"), "5": wings("Warrior Wings", "Icon_W"),
        }));
        let theirs = object(json!({ "1": [4, "Title: Test Wings"], "2": [1, "Statue: Test Wings (Bound)"], "3": [2, "Statue Scrap: Test Wings (Bound)"] }));
        let c = merge_shop_items(&mut items, &theirs, &BTreeMap::new(), &BTreeSet::new()).unwrap();
        assert_eq!(items.keys().collect::<Vec<_>>(), ["5"]);
        let mut list = object(json!({ "3": { "name": "Ours (Bound)", "grade": "Rare" }, "9": { "name": "Odyle" } }));
        assert_eq!(to_items(&mut list, &c.removed, &theirs).unwrap(), 3);
        assert_eq!(list["1"], json!({ "name": "Title: Test Wings", "grade": "Unique", "icon": "Icon_T" }));
        assert_eq!(list["2"], json!({ "name": "Statue: Test Wings (Bound)", "icon": "Icon_S" }), "Common isn't said");
        assert_eq!(list["3"], json!({ "name": "Ours (Bound)", "grade": "Rare", "icon": "Icon_P" }), "there already: only the picture");
        assert_eq!(list["4"], json!({ "name": "Title: Gone Wings", "icon": "Icon_G" }), "not in theirs: as it was");
        assert_eq!(list["9"], json!({ "name": "Odyle" }));
    }

    #[test]
    fn a_fist_has_its_sets_art_when_all_eight_weapons_agree() {
        let mut items = Map::new();
        set_of_eight(&mut items, 100, "Abandoned Legacy", "0006", None);
        set_of_eight(&mut items, 200, "Split Set", "0007", Some("0008"));
        set_of_eight(&mut items, 300, "Seven Only", "0009", None);
        items.remove("307");
        set_of_eight(&mut items, 400, "Crown Chess", "Chess", None);
        let fist = |name: &str| json!([1, format!("{name} (Skin: Fist) (Bound)")]);
        let theirs = object(json!({
            "901": fist("Abandoned Legacy"), "902": fist("Split Set"), "903": fist("Seven Only"), "904": fist("Crown Chess"), "905": fist("Night Cat Claw"),
        }));
        let c = merge_shop_items(&mut items, &theirs, &BTreeMap::new(), &BTreeSet::new()).unwrap();
        let icon = |id: &str| items[id].get("icon").and_then(Value::as_str);
        assert_eq!(icon("901"), Some("Icon_WP_GT_0006_T04"));
        assert_eq!((icon("902"), icon("903"), icon("905")), (None, None, None), "no guess");
        assert_eq!(icon("904"), Some("Icon_WP_GT_Chess_01"), "by hand");
        assert_eq!((c.fists, c.by_hand, c.twins), (1, 1, 0));
        assert_eq!(number_and_tier("Icon_Equip_WP_L_GS_0028_T05"), Some(("0028", "T05")));
        assert_eq!(number_and_tier("Icon_WP_GS_009_T01"), None, "a starter weapon's three digits");
        assert_eq!(number_and_tier("Icon_WP_GS_Orient_01"), None);
    }

    /// Made-up skin items, and a table for them from two made-up sites.
    fn skins_and_their_table() -> (Map<String, Value>, SkinTable) {
        let skin = |name: &str, slot: &str, icon: Option<&str>| {
            let mut e = json!({ "kind": "skin", "name": name, "slot": slot, "grade": "Rare" });
            if let Some(icon) = icon {
                e["icon"] = json!(icon);
            }
            e
        };
        let items = object(json!({
            "1": skin("Odd", "Bow", Some("Icon_WP_BW_Odd_01")),
            "2": skin("Odd", "Fist", None),
            "3": skin("Dusk", "Bow", None),
            "4": skin("Skeleton", "Greaves", None),
            "5": skin("Hat", "Helm", None),
            "6": skin("Snow", "Breastplate", Some("Icon_GM_Snow_01_Torso")),
            "7": skin("Snow", "Boots", Some("Icon_GM_Snow_01_Boots")),
            "8": skin("Snow", "Set", Some("Icon_GM_Snow_01_Torso")),
            "9": skin("Meteor", "Set", Some("Icon_GM_0002_T04_Torso")),
            "10": skin("Fox", "Set", None),
            "11": skin("Other Name", "Helm", None),
            "12": { "kind": "pet", "name": "Moon", "pet": 1242 },
        }));
        let (ours, one, two, both, guess) = (json!([OURS]), json!(["one.test"]), json!(["two.test"]), json!(["one.test", "two.test"]), json!([INFERENCE]));
        let row = |item: u32, name: &str, slot: &str, icon: Value, skin: Value| json!({ "item": item, "name": name, "slot": slot, "grade": "Rare", "list": "new", "icon": icon, "skin": skin });
        let table = json!({
            "made": "2027-01-01", "what": "A test's",
            "sources": { OURS: "ours", "one.test": { "client": "1" }, "two.test": { "client": "2" }, "saved answers": "saved", INFERENCE: "reasoned" },
            "skins": [
                row(1, "Odd", "Bow", json!({ "name": "Icon_WP_BW_Odd_01", "source": ours }), json!({ "id": 20_904_104, "source": ["one.test", "saved answers"], "sure": "stated" })),
                row(2, "Odd", "Fist", json!({ "name": "Icon_WP_GT_Odd_01", "source": both }), json!({ "id": 20_904_109, "source": two })),
                // Its number says it all.
                row(3, "Dusk", "Bow", json!({ "name": "Icon_WP_BW_0009_T04", "source": two }), json!({ "id": 10_009_104, "source": two, "sure": "rule" })),
                // A stand-in: set 903's picture.
                row(4, "Skeleton", "Greaves", json!({ "name": "Icon_GM_0903_T02_Pants", "source": both, "stand_in": "set 903's" }), json!({ "id": 40_902_302, "source": one, "rule_gives_wrong": 30_903_102 })),
                row(5, "Hat", "Helm", json!({ "name": null, "source": [], "stated_but_404": "Icon_Gone", "stated_by": two, "rejected": ["Icon_Wrong"] }), json!({ "id": null, "source": [], "lead_not_to_ship": 80_000_001 })),
                row(6, "Snow", "Breastplate", json!({ "name": "Icon_GM_Snow_01_Torso", "source": ours }), json!({ "id": 40_901_101, "source": both })),
                row(7, "Snow", "Boots", json!({ "name": "Icon_GM_Snow_01_Boots", "source": ours }), json!({ "id": 40_901_106, "source": guess, "sure": "inferred" })),
                row(11, "Hood", "Helm", json!({ "name": "Icon_X", "source": both }), json!({ "id": 80_000_101, "source": both })),
            ],
            "outfits": [
                { "item": 8, "name": "Snow", "number": 409_011, "pieces": [40_901_101, 40_901_106], "pieces_complete": true, "source": ["two.test", BY_PIECES] },
                { "item": 9, "name": "Meteor", "number": 300_021, "pieces": [], "pieces_complete": false, "source": ["rule: numbered art"] },
                { "item": 10, "name": "Fox", "number": 409_052, "pieces": [40_905_201], "pieces_complete": true, "source": both },
            ],
        });
        (items, serde_json::from_value(table).unwrap())
    }

    /// A run with these switched off, over what the run before left.
    fn run_skins(items: &mut Map<String, Value>, table: &SkinTable, lent: &BTreeSet<String>, without: &[&str]) -> SkinsIn {
        let without: Vec<String> = without.iter().map(|s| s.to_string()).collect();
        merge_skins(items, table, &switched_off(table, &without).unwrap(), lent)
    }

    #[test]
    fn skins_take_what_their_icons_name_doesnt_say_from_the_table() {
        let (mut items, table) = skins_and_their_table();
        let before = items.clone();
        let done = run_skins(&mut items, &table, &BTreeSet::new(), &[]);
        let say = |id: &str, field: &str| items[id].get(field).cloned().unwrap_or_default();
        assert_eq!((say("1", "icon"), say("1", "skin")), (json!("Icon_WP_BW_Odd_01"), json!(20_904_104)));
        assert_eq!((say("2", "icon"), say("2", "skin")), (json!("Icon_WP_GT_Odd_01"), json!(20_904_109)));
        assert_eq!((say("3", "icon"), say("3", "skin")), (json!("Icon_WP_BW_0009_T04"), Value::Null), "its icon's number says it");
        assert_eq!((say("4", "icon"), say("4", "skin")), (json!("Icon_GM_0903_T02_Pants"), json!(40_902_302)));
        assert_eq!((say("8", "outfit"), say("8", "pieces")), (json!(409_011), json!([40_901_101, 40_901_106])));
        assert_eq!((say("10", "outfit"), say("10", "pieces")), (json!(409_052), json!([40_905_201])));
        // What isn't for loading isn't; nor is anything of an item that's not what the row says.
        for id in ["5", "9", "11", "12"] {
            assert_eq!(items[id], before[id], "{id}");
        }
        let text = serde_json::to_string(&items).unwrap();
        for not in ["Icon_Gone", "Icon_Wrong", "80000001", "lead", "404", "rejected"] {
            assert!(!text.contains(not), "{not}");
        }
        assert_eq!(done.counts, SkinCounts { icons: 3, skins: 5, outfits: 2, pieces: 2, held: vec![], strangers: vec![11] });
        assert_eq!(done.sources, BTreeMap::from([("one.test".to_string(), 6), ("two.test".to_string(), 7), ("saved answers".to_string(), 1), (INFERENCE.to_string(), 1)]));
        // Again: the same.
        let once = items.clone();
        let again = run_skins(&mut items, &table, &done.icons, &[]);
        assert_eq!((&items, &again), (&once, &done));
        // Everything off: as it was before any of it, but for what the saved answers say.
        run_skins(&mut items, &table, &done.icons, &["one.test", "two.test", "inference"]);
        let mut left = before.clone();
        left["1"]["skin"] = json!(20_904_104);
        assert_eq!(items, left);
        run_skins(&mut items, &table, &BTreeSet::new(), &["one.test", "two.test", "inference", "saved answers"]);
        assert_eq!(items, before);
    }

    #[test]
    fn a_source_switched_off_takes_what_rests_on_it_alone() {
        let (mut items, table) = skins_and_their_table();
        let all = run_skins(&mut items, &table, &BTreeSet::new(), &[]);
        let say = |items: &Map<String, Value>, id: &str, field: &str| items[id].get(field).cloned().unwrap_or_default();
        // Without the first: the stand-in's ID is gone, so its picture goes too, or it would
        // pass for set 903's.
        let done = run_skins(&mut items, &table, &all.icons, &["one.test"]);
        assert_eq!((say(&items, "4", "icon"), say(&items, "4", "skin")), (Value::Null, Value::Null));
        assert_eq!(done.counts.held, [4]);
        assert_eq!((say(&items, "1", "skin"), say(&items, "2", "icon"), say(&items, "6", "skin")), (json!(20_904_104), json!("Icon_WP_GT_Odd_01"), json!(40_901_101)));
        // (Both state the outfit, and which gave its pieces isn't said: only its number.)
        assert_eq!((say(&items, "10", "outfit"), say(&items, "10", "pieces")), (json!(409_052), Value::Null));
        // Without the second: what it alone had is gone. The outfit's number still has its
        // pieces' items to stand on, and they give all of them.
        let done = run_skins(&mut items, &table, &done.icons, &["two.test"]);
        assert_eq!((say(&items, "2", "icon"), say(&items, "2", "skin"), say(&items, "3", "icon")), (json!("Icon_WP_GT_Odd_01"), Value::Null, Value::Null));
        assert_eq!((say(&items, "8", "outfit"), say(&items, "8", "pieces")), (json!(409_011), json!([40_901_101, 40_901_106])));
        // Nor by inference, which gave one: its number, and no list.
        let done = run_skins(&mut items, &table, &done.icons, &["two.test", "inference"]);
        assert_eq!((say(&items, "7", "skin"), say(&items, "8", "outfit"), say(&items, "8", "pieces")), (Value::Null, json!(409_011), Value::Null));
        // Nor the first: no piece of it has an ID, and "its pieces' items" say nothing then.
        run_skins(&mut items, &table, &done.icons, &["two.test", "inference", "one.test"]);
        assert_eq!(say(&items, "8", "outfit"), Value::Null);
        let off = switched_off(&table, &["three.test".to_string()]);
        assert!(off.is_err(), "a name the table doesn't have");
    }

    #[test]
    fn a_later_merge_of_the_shops_items_keeps_the_skins_and_learns_nothing_from_their_icons() {
        let (mut items, table) = skins_and_their_table();
        let done = run_skins(&mut items, &table, &BTreeSet::new(), &[]);
        let was = items.clone();
        let theirs = object(json!({
            "2": [3, "Odd (Skin: Fist) (Bound)"], "4": [2, "Skeleton (Skin: Greaves) (Bound)"], "8": [2, "Snow (Skin: Set) (Bound)"],
            // A second item of the stand-in's look, and one of a picture of ours.
            "21": [2, "Skeleton (Skin: Greaves)"], "22": [2, "Odd (Skin: Bow)"],
        }));
        merge_shop_items(&mut items, &theirs, &BTreeMap::new(), &done.icons).unwrap();
        assert_eq!(items["2"]["grade"], "Epic");
        for (id, e) in &was {
            for field in ["icon", "skin", "outfit", "pieces"] {
                assert_eq!(items[id].get(field), e.get(field), "{id} {field}");
            }
        }
        assert!(items["21"].get("icon").is_none(), "it can be taken back");
        assert_eq!(items["22"]["icon"], "Icon_WP_BW_Odd_01");
    }

    #[test]
    fn the_file_says_which_sources_its_skins_rest_on_and_keeps_its_layout() {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("packet-lab-skins-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let (items, table) = skins_and_their_table();
        let ours = Ours { doc: json!({ "items": items, "source": { "from": "a scrape" } }), crlf: true, pretty: true };
        ours.write(&dir.join("shop-items.json")).unwrap();
        let text = || fs::read_to_string(dir.join("shop-items.json")).unwrap();
        let first = text();
        let source = || -> Value { serde_json::from_str::<Value>(&text()).unwrap()["source"].clone() };
        // (The table as a file: only the parts that count, a value with no source as it may be.)
        let cell = |icon: &str, by: &str| json!({ "name": icon, "source": [by] });
        let rows = json!({
            "made": table.made, "sources": table.sources, "outfits": [],
            "skins": [
                { "item": 2, "name": "Odd", "slot": "Fist", "icon": cell("Icon_WP_GT_Odd_01", "one.test"), "skin": { "id": 20_904_109, "source": ["two.test"] } },
                { "item": 10, "name": "Fox", "slot": "Set", "icon": cell("Icon_GM_Fox_01_Torso", "two.test") },
            ],
        });
        fs::write(dir.join("table.json"), rows.to_string()).unwrap();
        let run = |without: &[&str]| skins(&dir.join("table.json"), &without.iter().map(|s| s.to_string()).collect::<Vec<_>>(), &dir, &dir);
        run(&[]).unwrap();
        assert_eq!(source()["from"], "a scrape");
        assert_eq!(source()["skins"]["from"], json!({ "one.test": { "client": "1" }, "two.test": { "client": "2" } }));
        assert_eq!(source()["skins"]["icons"], json!([2, 10]));
        assert!(text().contains("\r\n") && !text().replace("\r\n", "").contains('\n'));
        let once = text();
        run(&[]).unwrap();
        assert_eq!(text(), once, "a second run changes nothing");
        // One taken back: not named any more.
        run(&["two.test"]).unwrap();
        assert_eq!((source()["skins"]["from"].clone(), source()["skins"]["icons"].clone()), (json!({ "one.test": { "client": "1" } }), json!([2])));
        assert!(!text().contains("two.test") && !text().contains("Icon_GM_Fox"));
        assert!(run(&["three.test"]).is_err());
        run(&["one.test", "two.test"]).unwrap();
        assert_eq!(text(), first, "and nothing of it left");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_source_switched_off_says_which_pictures_it_leaves() {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("packet-lab-pictures-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let icons: BTreeSet<String> = ["Icon_Kept", "Icon_Gear", "Icon_Effect", "Icon_Left", "Icon_Never_Fetched"].map(str::to_string).into();
        for i in icons.iter().filter(|i| *i != "Icon_Never_Fetched") {
            fs::write(dir.join(file_for(i)), "a picture").unwrap();
        }
        fs::write(dir.join("Icon_Another.png"), "not of the table").unwrap();
        fs::write(dir.join("shop-items.json"), r#"{ "items": { "1": { "icon": "Icon_Kept" } } }"#).unwrap();
        // (Its name with other capitals is the same file.)
        fs::write(dir.join("gear.json"), r#"{ "gear": { "2": { "icon": "ICON_Gear" } } }"#).unwrap();
        fs::write(dir.join("effects.json"), r#"{ "icons": { "3": "Icon_Effect.png" }, "text": "Icon_Left is no name here" }"#).unwrap();
        assert_eq!(unused_pictures(&icons, &dir).unwrap(), ["Icon_Left.png"]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_grade_we_dont_know_stops_the_merge() {
        let mut items = Map::new();
        for n in [0, 6, 8] {
            let theirs = object(json!({ "1": [n, "Blue Dawn (Skin: Helm)"] }));
            assert!(merge_shop_items(&mut items, &theirs, &BTreeMap::new(), &BTreeSet::new()).is_err(), "{n}");
        }
        // One on something we don't keep is none of ours.
        assert!(merge_shop_items(&mut items, &object(json!({ "1": [6, "Elder Greatsword"] })), &BTreeMap::new(), &BTreeSet::new()).is_ok());
        assert!(items.is_empty());
        assert!(merge_wings(&mut Map::new(), &object(json!({ "30100300": { "names": { "en": "Odd Wings" }, "grade": "Mythic" } }))).is_err());
    }

    #[test]
    fn gear_needs_a_name_and_an_icon_and_keeps_what_we_had() {
        let mut gear = object(json!({
            "110120003": { "name": "Ludra's Blade of Extinction", "grade": "Unique", "level": 102, "icon": "Icon_WP_GS_0108_T06" },
            "110230001": { "name": "Ours Only", "grade": "Rare", "level": 10 },
            "210140012": { "name": "Expert's Greatsword", "grade": "Epic", "level": 33, "icon": "Icon_Kept" },
            "110130026": { "name": "Guardian Greatsword", "grade": "Unique", "level": 62, "icon": "Icon_Old" },
        }));
        let info = object(json!({
            "110120003": ["Ludra's Blade of Extinction", "MainHand", 4, 4, 102],
            "210140012": ["Expert's Greatsword", "MainHand", 3, 1, 35],
            "110130026": ["Guardian Greatsword", "MainHand", 4, 3, 67],
            "110930120": ["Fist of Tests", "MainHand", 5, 2, 118],
            "110930121": ["Not Named", "MainHand", 5, 2, 118],
            "110930122": ["No Icon", "MainHand", 5, 2, 118],
            "810130005": ["Chalice", "Arcana", 4, 1, 90],
        }));
        let names = object(json!({ "110120003": [4, "Ludra's Blade of Extinction"], "210140012": [3, "Expert's Greatsword"], "110930120": [5, "Fist of Tests"], "110930122": [5, "No Icon"], "810130005": [4, "Chalice"] }));
        let icon_names = object(json!({ "110120003": "Icon_WP_GS_0108_T06", "110930120": "Icon_WP_GT_0006_T04", "110930121": "Icon_X", "810130005": "Icon_Y" }));
        let (c, wanted) = merge_gear(&mut gear, &info, &names, &icon_names).unwrap();
        assert_eq!(c, GearCounts { added: 1, levels: 1, unnamed: 1, ..GearCounts::default() });
        assert_eq!(gear.keys().map(String::as_str).collect::<Vec<_>>(), ["110120003", "110130026", "110230001", "110930120", "210140012"]);
        assert_eq!(gear["110130026"], json!({ "name": "Guardian Greatsword", "grade": "Unique", "level": 62, "icon": "Icon_Old" }), "a piece their client doesn't name");
        assert_eq!(gear["110930120"], json!({ "name": "Fist of Tests", "grade": "Heroic", "level": 118, "icon": "Icon_WP_GT_0006_T04" }));
        assert_eq!(gear["210140012"], json!({ "name": "Expert's Greatsword", "grade": "Epic", "level": 35, "icon": "Icon_Kept" }));
        assert_eq!(wanted, BTreeSet::from(["Icon_WP_GT_0006_T04".to_string()]));
        let once = gear.clone();
        assert_eq!(merge_gear(&mut gear, &info, &names, &icon_names).unwrap().0, GearCounts { unnamed: 1, ..GearCounts::default() });
        assert_eq!(gear, once, "a second run changes nothing");
    }

    #[test]
    fn wings_take_their_side_from_their_id_and_the_games_grade_words() {
        let mut mine = object(json!({
            "30100301": { "name": "Warrior Wings", "grade": "Epic", "icon": "Icon_WingA_003A", "faction": "Elyos" },
            "30700300": { "name": "Woodland Bunny Bag Wings", "grade": "Special", "icon": "Icon_WingZ_003", "faction": "Elyos" },
            "30700400": { "name": "Back Again Wings", "grade": "Special", "icon": "Icon_WingZ_004", "faction": "Elyos", "gone": true },
        }));
        let theirs = object(json!({
            "30100301": { "names": { "en": "Warrior Wings" }, "icon": "Icon_Other", "grade": "Legend" },
            "30700400": { "names": { "en": "Back Again Wings" }, "icon": "Icon_WingZ_004", "grade": "Special" },
            "40401600": { "names": { "en": "Ornate Golden Motif Wings" }, "icon": "Icon_WingD_016", "grade": "Unique" },
        }));
        let (c, wanted) = merge_wings(&mut mine, &theirs).unwrap();
        assert_eq!(c, WingCounts { added: 1, gone: 1, ..WingCounts::default() });
        assert_eq!(mine.len(), 4);
        // The mark is on what their table doesn't have, and comes off what it has again.
        assert_eq!(mine.iter().filter(|(_, w)| w.get("gone").is_some()).map(|(id, _)| id.as_str()).collect::<Vec<_>>(), ["30700300"]);
        assert_eq!(mine["30700300"]["gone"], true);
        assert_eq!(mine["30100301"]["icon"], "Icon_WingA_003A");
        assert_eq!(mine["40401600"], json!({ "name": "Ornate Golden Motif Wings", "grade": "Unique", "icon": "Icon_WingD_016", "faction": "Asmodians" }));
        assert_eq!(wanted.len(), 1);
        let once = mine.clone();
        assert_eq!(merge_wings(&mut mine, &theirs).unwrap().0, WingCounts { gone: 1, ..WingCounts::default() });
        assert_eq!(mine, once, "a second run changes nothing");
        assert!(merge_wings(&mut mine, &object(json!({ "50100300": { "names": { "en": "Nobody's" }, "grade": "Rare" } }))).is_err());
    }

    #[test]
    fn pets_take_our_genus_words_and_their_items_are_tied() {
        let mut mine = object(json!({ "1113": { "name": "White Dragon", "genus": "Special" }, "1004": { "name": "Fossa", "genus": "Fera" } }));
        let mut items = object(json!({ "534760246": { "kind": "pet", "name": "Moon" }, "534760999": { "kind": "pet", "name": "Later" }, "1": { "kind": "skin", "name": "Moon" } }));
        let theirs = json!({
            "pets": { "1004": { "key": "Fossa_01", "category": "Feral", "names": { "en": "Fossa" } }, "1242": { "key": "Moon_01", "category": "Special", "names": { "en": "Moon" } } },
            "shop": { "534760246": 1242, "534760999": 9999, "1": 1242 },
        });
        let (c, portraits) = merge_pets(&mut mine, &mut items, &theirs).unwrap();
        assert_eq!(c, PetCounts { added: 1, linked: 1, renamed: 0 });
        assert_eq!(mine.len(), 3);
        assert_eq!(mine["1242"], json!({ "name": "Moon", "genus": "Special" }));
        assert_eq!(portraits, BTreeMap::from([("pet_1242.png".to_string(), "UT_Vehicle_Portrait_Moon_01".to_string())]));
        assert_eq!(items["534760246"]["pet"], 1242);
        assert!(items["534760999"].get("pet").is_none() && items["1"].get("pet").is_none());
        assert!(merge_pets(&mut mine, &mut items, &json!({ "pets": { "1": { "category": "Odd", "names": { "en": "X" } } } })).is_err());
    }

    #[test]
    fn a_file_keeps_its_line_ends_and_layout() {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("packet-lab-merge-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let at = Place { dir: dir.clone(), out: dir.join("out"), commit: "abc".into() };
        for text in ["{\r\n  \"a\": {\r\n    \"b\": 1\r\n  }\r\n}\r\n", "{\"a\":{\"b\":1}}\n"] {
            fs::write(dir.join("x.json"), text).unwrap();
            at.write("x.json", &at.read("x.json").unwrap()).unwrap();
            assert_eq!(fs::read_to_string(dir.join("out").join("x.json")).unwrap(), text);
        }
        fs::remove_dir_all(dir).ok();
    }
}
