//! Skill names and icons, mob/boss names, class icons and skill details, from the first of
//! these folders that has them: `gamedata` next to the program, `skills` next to the
//! program (older layout), the app's settings folder, then the repository's `gamedata`
//! (for a build in `target/release`).
//!
//! ```text
//! <folder>\
//!   skills.json    { "skills": { "18010340": { "name": "…", "icon": "1801.png" } } }
//!   npcs.json      { "npcs":   { "2400009":  { "name": "…", "boss": true } } }
//!   npc-names.json { "npcs":   { "2950865": "Elvida" } }   NPCs the mob lists don't name
//!   items.json     { "items":  { "930100003": { "name": "Abyss Points", "currency": true } } }  what you farm
//!   boss-skills.json { "skills": { "1801969": "Abyssal Gaze" } }  the game's names for boss and mob skills
//!   1801.png …     skill icons
//!   class_18.webp  class icons, by class code
//!   skill-details.json  { "skills": { "18010000": { "cooldown_s": 15, "specs": […] } } }
//! ```
//!
//! The release ships this folder (the repository's `gamedata`); `packet-lab update-data`
//! and `packet-lab skill-details` build it. Names you type in
//! the overlay are kept apart, in `names.json` in the settings folder, so a new release's
//! data never overwrites them. The app itself never downloads anything.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use meter_core::bossscript::{Script, ScriptFile};
use meter_core::dungeon::{level_mode, parse_event_place};
use meter_core::meter::{EncounterView, Snapshot};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

const SKILLS_FILE: &str = "skills.json";
const NPCS_FILE: &str = "npcs.json";
const DETAILS_FILE: &str = "skill-details.json";
/// Skills the game starts as a charge (`0x381c`) that are a cast of one length: Summon
/// Resurrection went off 2.05 s after in all 11 without its specialty in our captures,
/// whatever the charge speed (1.09 to 1.40), and 1.0 s after with "-1s casting time".
const HELD_CASTS: [(u32, u32); 1] = [(17_390_000, 2000)];
const THEOSTONES_FILE: &str = "theostones.json";
const DUNGEONS_FILE: &str = "dungeons.json";
/// The places the scraped dungeon list doesn't have (Sealed Dungeons, Dimensional
/// Invasions, and a raid's mode the scrape misses), written by hand in the same shape, and
/// the corrections to what it has wrong.
const PLACES_FILE: &str = "places.json";
/// Which dungeon and mode each dungeon map is, as our own recordings have them.
const MAPS_FILE: &str = "maps.json";
const PETS_FILE: &str = "pets.json";
const PET_SPAWNS_FILE: &str = "pet-spawns.json";
const BOSS_SKILLS_FILE: &str = "boss-skills.json";
const PET_MAP_FILE: &str = "pet-map.json";
const GATHER_MAP_FILE: &str = "gather-map.json";
const GEAR_FILE: &str = "gear.json";
/// What the Black Cloud Merchant sells (pets, skins, Theostones), by item ID.
const SHOP_ITEMS_FILE: &str = "shop-items.json";
const WINGS_FILE: &str = "wings.json";
const PANTHEON_FILE: &str = "pantheon.json";
const NPC_NAMES_FILE: &str = "npc-names.json";
/// Materials, consumables and currencies by item ID (`packet-lab item-names`).
const ITEMS_FILE: &str = "items.json";
const ITEM_ICONS_FILE: &str = "item-icons.json";
/// Who of Korea's top players carries which line on which slot (`packet-lab line-shares`).
const LINE_SHARES_FILE: &str = "line-shares.json";
/// The official skill icons, by base skill (`packet-lab skill-icons`).
const SKILL_ICONS_FILE: &str = "skill-icons.json";
/// Each buff's and debuff's own name and icon, by effect (`packet-lab effects`; optional).
const EFFECTS_FILE: &str = "effects.json";
/// What each Arcana card can be, for the arcana window (`scripts/arcana-data.py`).
const ARCANA_FILE: &str = "arcana.json";
/// Marks an icon key as an effect's own icon, not a skill's: the key is the effect's ID
/// with this bit set. Effects and skills share their numbers (a mob skill's effect,
/// 16043901, reads as an Elementalist's skill), so a key says which it means; no effect's
/// ID reaches this bit (they have nine digits at most).
pub const EFFECT_ICON: u32 = 0x8000_0000;
/// What a mob or NPC the data has no name for is called on screen. The meter's core labels
/// it "Mob <type>" (or "#<entity>" when it came into view before the meter started); the
/// number means nothing there, so it's only in the tooltips (to name it by).
pub const UNNAMED: &str = "Unknown";

/// Whether a label is the core's stand-in for a missing name ("Mob 2965923", "#18366").
pub fn is_stand_in(label: &str) -> bool {
    label
        .strip_prefix("Mob ")
        .or_else(|| label.strip_prefix('#'))
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// A stand-in label becomes [`UNNAMED`].
fn tidy(label: &mut String) {
    if is_stand_in(label) {
        *label = UNNAMED.to_string();
    }
}

/// Player skills have 8-digit IDs; mobs' are shorter.
const PLAYER_SKILL_MIN: u32 = 10_000_000;
const FIELD_BOSSES_FILE: &str = "field-bosses.json";
const MECHANICS_FILE: &str = "boss-mechanics.json";
/// When a boss casts what, for the boss timers: HP marks, moves' lengths, follow-ups.
const SCRIPTS_FILE: &str = "boss-scripts.json";
/// Boss casts' names, and whether each warns and has a timer, as the app has them at first
/// (an exported boss cast mapping, made the default): yours from the boss casts window win.
const CAST_DEFAULTS_FILE: &str = "boss-cast-defaults.json";

/// Field bosses by their world-map ID: map, mob type, level and where (field-bosses.json).
#[derive(Debug, Default, Deserialize)]
struct FieldBossFile {
    #[serde(default)]
    maps: BTreeMap<u32, String>,
    #[serde(default)]
    bosses: BTreeMap<u32, FieldBossInfo>,
}

#[derive(Debug, Deserialize)]
struct FieldBossInfo {
    npc: u32,
    level: Option<u32>,
    #[serde(rename = "where")]
    place: Option<String>,
}
const MAX_ICON_BYTES: u64 = 256 * 1024;
/// The pet map's pictures are bigger (a world map is about 2 MB).
const MAX_PICTURE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_NAME_CHARS: usize = 60;
/// Theostone (item) skills as the game sends them: 7 digits starting 30.
const THEOSTONE_SKILLS: std::ops::RangeInclusive<u32> = 3_000_000..=3_099_999;
/// How often an empty catalog tries the files again.
const RELOAD_EVERY: Duration = Duration::from_secs(5);

#[derive(Debug, Default, Serialize, Deserialize)]
struct SkillFile {
    /// Where imported data came from (kept as-is).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<serde_json::Value>,
    #[serde(default)]
    skills: BTreeMap<u32, Entry>,
}

/// The skills (bases) whose description grants a Protective Shield.
fn shield_bases(details: &DetailsFile) -> std::collections::HashSet<u32> {
    details
        .skills
        .iter()
        .filter(|(_, v)| {
            let text = ["desc", "desc_max"].iter().filter_map(|k| v.get(*k).and_then(|d| d.as_str())).collect::<Vec<_>>().join(" ");
            text.contains("Protective Shield") && !text.contains("breaks Protective Shield")
        })
        .map(|(k, _)| *k)
        .collect()
}

/// Skill details by base skill ID, kept as they are in the file (the page shows them).
#[derive(Debug, Default, Deserialize)]
struct DetailsFile {
    #[serde(default)]
    skills: BTreeMap<u32, serde_json::Value>,
}

/// What each Theostone does, by the skill ID the game sends for it.
#[derive(Debug, Default, Deserialize)]
struct TheostoneFile {
    #[serde(default)]
    theostones: BTreeMap<u32, Theostone>,
}

/// Icons for consumables' buffs (scrolls, potions, food), by skill ID; and the official
/// skill icons, by base skill ID (`ccxx0000`), the same shape.
#[derive(Debug, Default, Deserialize)]
struct ItemIconFile {
    #[serde(default)]
    icons: BTreeMap<u32, String>,
}

/// Effects' own names and icons, by effect ID.
#[derive(Debug, Default, Deserialize)]
struct EffectFile {
    #[serde(default)]
    icons: BTreeMap<u32, String>,
    #[serde(default)]
    names: BTreeMap<u32, String>,
    #[serde(default)]
    descriptions: BTreeMap<u32, String>,
}

/// NPCs' names (quest givers, merchants…) by type, for those the mob lists don't name
/// (optional).
#[derive(Debug, Default, Deserialize)]
struct NpcNameFile {
    #[serde(default)]
    npcs: BTreeMap<u32, String>,
}

/// What you gather, loot and spend, by item ID, for the farming widget (optional).
#[derive(Debug, Default, Deserialize)]
struct ItemFile {
    #[serde(default)]
    items: BTreeMap<u32, ItemEntry>,
}

#[derive(Debug, Clone, Deserialize)]
struct ItemEntry {
    name: String,
    /// None for Common.
    #[serde(default)]
    grade: Option<String>,
    /// Kina, Abyss Points and such.
    #[serde(default)]
    currency: bool,
    /// Its icon's name (`<icon>.png` in the data folder; packet-lab market-icons), where
    /// gear.json and shop-items.json give it none.
    #[serde(default)]
    icon: Option<String>,
}

/// An item as the market window lists it: its name and grade, what it is, and what tells
/// items of one name apart (gear's names repeat: its level; a skin's slot). Its ID too.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MarketFind {
    pub item: u32,
    pub name: String,
    /// None for Common, or not known.
    pub grade: Option<String>,
    /// "item" (a material or consumable), "currency", "gear", or the shop's kind ("skin",
    /// "pet", "wings", "theostone", "emote", "skin chest").
    pub kind: String,
    /// A piece of gear's item level.
    pub level: Option<u32>,
    /// A skin's slot.
    pub slot: Option<String>,
}

/// Pets' names, by the ID their souls come with (optional).
#[derive(Debug, Default, Deserialize)]
struct PetFile {
    #[serde(default)]
    pets: BTreeMap<u32, PetEntry>,
}

#[derive(Debug, Deserialize)]
struct PetEntry {
    name: String,
    #[serde(default)]
    genus: Option<String>,
}

/// The Black Cloud Merchant's items (optional; from a scraped item database, made with
/// `packet-lab shop-items`).
#[derive(Debug, Default, Deserialize)]
struct ShopItemFile {
    #[serde(default)]
    items: BTreeMap<u32, ShopItem>,
}

/// One of them: a pet ("pet", with its pet's ID), a skin ("skin", with what it's for) or a
/// Theostone.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct ShopItem {
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub slot: Option<String>,
    #[serde(default)]
    pub pet: Option<u32>,
    /// Its icon's file name (`<icon>.png` in the data folder; packet-lab shop-icons).
    #[serde(default)]
    pub icon: Option<String>,
    /// Its grade (Common, Rare, Epic, Unique, Heroic, Special), where the data knows it.
    #[serde(default)]
    pub grade: Option<String>,
    /// The skin it unlocks, by skin ID, where its icon's name doesn't say
    /// ([`crate::collection::skin_of`]).
    #[serde(default)]
    pub skin: Option<u32>,
    /// A whole outfit's ("Set") six-digit number, where its icon's name doesn't say, and the
    /// skins that are its pieces ([`crate::collection::outfit_of`]; none: not known).
    #[serde(default)]
    pub outfit: Option<u32>,
    #[serde(default)]
    pub pieces: Vec<u32>,
}

/// Which mob types give which pet's souls, and where each pet is found (optional; from
/// SkeeveAN's Aion DPS Meter).
#[derive(Debug, Default, Deserialize)]
struct PetSpawnFile {
    #[serde(default)]
    monsters: BTreeMap<u32, u32>,
    #[serde(default)]
    found_in: BTreeMap<u32, Vec<String>>,
}

/// Names for boss and mob skills the skill data only calls "Attack" (optional; from
/// SkeeveAN's Aion DPS Meter, made with `packet-lab boss-skills`).
#[derive(Debug, Default, Deserialize)]
struct BossSkillFile {
    #[serde(default)]
    skills: BTreeMap<u32, String>,
}

/// Gives a mob skill the game's own name (boss-skills.json has them only where skills.json
/// has none, only "Attack", or another: its names are NOIA2's, and "Purple Bolt" was the
/// game's "Ludra's Trial"). A skill not in the data keeps the icon its base skill would
/// have given it (as [`GameData::resolve_skill`] finds it).
fn name_mob_skill(skills: &mut BTreeMap<u32, Entry>, id: u32, name: String) {
    if id >= PLAYER_SKILL_MIN || name.is_empty() {
        return;
    }
    let icon = [id - id % 100, id - id % 10_000].iter().find_map(|k| skills.get(k)).and_then(|e| e.icon.clone());
    skills.entry(id).or_insert_with(|| Entry { icon, ..Entry::default() }).name = name;
}

/// A training dummy (the Training Scarecrow).
fn dummy_entry(e: &Entry) -> bool {
    e.dummy || e.name.contains("Training Scarecrow")
}

/// Equipment names, grades and item levels (optional).
#[derive(Debug, Default, Deserialize)]
struct GearFile {
    #[serde(default)]
    gear: BTreeMap<u32, GearEntry>,
}

#[derive(Debug, Clone, Deserialize, serde::Serialize)]
pub struct GearEntry {
    pub name: String,
    #[serde(default)]
    pub grade: Option<String>,
    #[serde(default)]
    pub level: Option<u32>,
    /// Its icon's file name (`<icon>.png` in the data folder; packet-lab gear-icons).
    #[serde(default)]
    pub icon: Option<String>,
}

/// Wings by wing ID (optional; from a scraped wing database, made with `packet-lab wings`).
#[derive(Debug, Default, Deserialize)]
struct WingFile {
    #[serde(default)]
    wings: BTreeMap<u32, WingEntry>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct WingEntry {
    pub name: String,
    #[serde(default)]
    pub grade: Option<String>,
    /// Elyos or Asmodians.
    #[serde(default)]
    pub faction: Option<String>,
    /// The game's own tables no longer have it: the collection page leaves it out, unless one
    /// of your characters has it.
    #[serde(default)]
    pub gone: bool,
    #[serde(default)]
    pub icon: Option<String>,
}

/// The Pantheon's decorations by decoration ID (optional; from SkeeveAN's Aion DPS Meter,
/// made with `packet-lab pantheon`).
#[derive(Debug, Default, Deserialize)]
struct PantheonFile {
    #[serde(default)]
    decorations: BTreeMap<u32, Decoration>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Decoration {
    /// frame (an artwork), statue or colossus.
    pub kind: String,
    pub name: String,
    /// Light or Dark.
    #[serde(default)]
    pub side: Option<String>,
    /// As a wing's [`WingEntry::gone`].
    #[serde(default)]
    pub gone: bool,
    #[serde(default)]
    pub icon: Option<String>,
    /// Its stats: (stat, amount).
    #[serde(default)]
    pub effects: Vec<(String, i64)>,
}

/// A pet in the data: its ID, name and genus.
pub struct PetInfo<'a> {
    pub id: u32,
    pub name: &'a str,
    pub genus: Option<&'a str>,
    /// Where it's found ("Altamia Canyon · Verteron").
    pub found_in: &'a [String],
}

/// Which dungeon (and mode) each dungeon mob type is in.
#[derive(Debug, Default, Deserialize)]
struct DungeonFile {
    #[serde(default)]
    dungeons: BTreeMap<String, DungeonEntry>,
    #[serde(default)]
    mobs: BTreeMap<u32, DungeonMob>,
    /// What the scrape has wrong (places.json only): these win over both files' `mobs`.
    #[serde(default)]
    corrections: Corrections,
    /// Filled in on loading: for each block of 100 mob types (the type / 100), the dungeon
    /// and mode every listed mob in it is in, when there are two or more and they agree.
    #[serde(skip)]
    blocks: BTreeMap<u32, (String, Option<String>)>,
}

impl DungeonFile {
    /// Works out this file's blocks, then adds `other`'s dungeons and mobs (never over
    /// this file's own), and last its corrections, over everything. Only the scrape's mobs
    /// make blocks: the hand-kept places list bosses one by one.
    fn merge(&mut self, other: DungeonFile) {
        self.find_blocks();
        for (id, d) in other.dungeons {
            self.dungeons.entry(id).or_insert(d);
        }
        for (id, m) in other.mobs {
            self.mobs.entry(id).or_insert(m);
        }
        self.mobs.extend(other.corrections.mobs);
    }

    /// The scrape misses a few of a dungeon's mobs (Vakron, the last boss of Vakron Sky
    /// Island, among Tiere, Thamon and the island's others). A dungeon's mobs in one mode
    /// are numbered together, so a missing one is where the rest of its block is, when the
    /// rest (two or more) all say the same.
    fn find_blocks(&mut self) {
        // Each block's place (None once two differ) and how many are listed.
        type Seen<'a> = (Option<(&'a str, Option<&'a str>)>, usize);
        let mut seen: BTreeMap<u32, Seen> = BTreeMap::new();
        for (id, m) in &self.mobs {
            let place = (m.dungeon.as_str(), m.mode.as_deref());
            let e = seen.entry(id / 100).or_insert((Some(place), 0));
            if e.0 != Some(place) {
                e.0 = None;
            }
            e.1 += 1;
        }
        self.blocks = seen
            .into_iter()
            .filter_map(|(block, (place, n))| place.filter(|_| n >= 2).map(|(d, m)| (block, (d.to_string(), m.map(str::to_string)))))
            .collect();
    }
}

/// See [`DungeonFile::corrections`].
#[derive(Debug, Default, Deserialize)]
struct Corrections {
    #[serde(default)]
    mobs: BTreeMap<u32, DungeonMob>,
}

/// The dungeon maps somebody has been on, by map number, and the keys our lists have for the
/// dungeons the game names otherwise (`FierceHornCave` is their `HornCave`).
#[derive(Debug, Default, Deserialize)]
struct MapFile {
    #[serde(default)]
    aliases: BTreeMap<String, String>,
    #[serde(default)]
    maps: BTreeMap<u32, DungeonMob>,
}

#[derive(Debug, Deserialize)]
struct DungeonEntry {
    name: String,
    #[serde(rename = "type")]
    kind: Option<String>,
}

/// Where a mob type (or a map) is, as the files have it.
#[derive(Debug, Deserialize)]
struct DungeonMob {
    dungeon: String,
    mode: Option<String>,
}

/// Where a mob type, a map or a fight is: its dungeon (ID and name), the dungeon's type and
/// the mode.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DungeonPlace<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub kind: Option<&'a str>,
    pub mode: Option<&'a str>,
}

#[derive(Debug, Clone, Deserialize)]
struct Theostone {
    #[serde(default)]
    name: String,
    grade: Option<String>,
    effect: String,
    cooldown_s: Option<f64>,
}

/// A boss cast mapping: boss casts' names, and whether each warns and has a timer, by skill
/// (the boss casts window exports and imports one; `boss-cast-defaults.json` is the app's).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CastMapping {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<serde_json::Value>,
    #[serde(default)]
    pub casts: BTreeMap<u32, CastChoice>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CastChoice {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warn: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timer: Option<bool>,
}

/// Your own names for skills and mob types (`names.json` in the settings folder).
#[derive(Debug, Default, Serialize, Deserialize)]
struct Names {
    #[serde(default)]
    skills: BTreeMap<u32, String>,
    #[serde(default)]
    npcs: BTreeMap<u32, String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct NpcFile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<serde_json::Value>,
    #[serde(default)]
    npcs: BTreeMap<u32, Entry>,
}

/// One skill or one mob type.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Entry {
    #[serde(default)]
    name: String,
    /// File name of an icon in the same folder (skills only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    /// A boss (mobs only).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    boss: bool,
    /// A training dummy (mobs only).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    dummy: bool,
    /// Named by you in the overlay (older data folders kept your names in here).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    custom: bool,
}

pub struct GameData {
    /// How many times it has been read: again whenever a name of yours changes.
    times_read: u64,
    /// Folders to look in, in order.
    candidates: Vec<PathBuf>,
    /// The folder in use.
    dir: PathBuf,
    /// Where your own names are saved.
    names_path: Option<PathBuf>,
    names: Names,
    skills: SkillFile,
    npcs: NpcFile,
    /// Cooldowns, costs, descriptions and specialties by base skill ID (optional).
    details: DetailsFile,
    /// The official skill icons there are, by base skill ID (`skill-icons.json`).
    official_icons: BTreeMap<u32, String>,
    /// The icons there are for whole families of skills ([`Self::family_icon`]), as the
    /// folder had them when it was read: every name asked for looks here, thousands a second
    /// in a long boss fight, and asking the disk each time took a tenth of a second.
    family_icons: std::collections::HashSet<String>,
    /// Effects' own icons: the file, by effect ID.
    effect_icons: BTreeMap<u32, String>,
    /// What the game calls each buff and debuff, by effect ID.
    effect_names: BTreeMap<u32, String>,
    /// What each does, in the game's words, by effect ID.
    effect_descriptions: BTreeMap<u32, String>,
    /// The kind of those that have one ([`crate::statuseffects::kind_of`]), by effect ID.
    effect_kinds: std::collections::HashMap<u32, &'static str>,
    /// Those that help whoever they're on ([`crate::statuseffects::is_boon`]).
    effect_boons: std::collections::HashSet<u32>,
    /// The skills (bases) that give a shield: their description grants a Protective
    /// Shield (and doesn't only break one).
    shield_bases: std::collections::HashSet<u32>,
    /// Which skill IDs are one skill (by the names, yours included).
    groups: meter_core::skillgroups::SkillGroups,
    /// Theostone effects and grades (optional).
    theostones: TheostoneFile,
    /// Dungeon mobs, for the history's dungeon runs (optional).
    dungeons: DungeonFile,
    /// Dungeons by map number (optional).
    maps: MapFile,
    /// Field bosses on the world map (optional).
    field_bosses: FieldBossFile,
    /// Pets' names (optional).
    pets: PetFile,
    pet_spawns: PetSpawnFile,
    gear: GearFile,
    items: ItemFile,
    line_shares: crate::grades::LineShares,
    shop_items: ShopItemFile,
    wings: WingFile,
    pantheon: PantheonFile,
    /// Arcana kinds, pools, families and sets (optional). Shared, so the arcana window's
    /// sums don't hold the data.
    arcana: Arc<crate::arcana::Book>,
    /// Dungeon bosses' mechanics, for the boss warnings (optional).
    mechanics: meter_core::mechanics::Book,
    /// What each boss is known to cast when, by mob type (optional).
    boss_scripts: BTreeMap<u32, Arc<Script>>,
    cast_defaults: CastMapping,
    /// Why no skills are loaded (missing files, unreadable, bad JSON…).
    problem: Option<String>,
    last_attempt: Option<Instant>,
    /// What the meter takes from here (boss types, mechanics, skill groups) has changed
    /// since it was last given it: loaded late, or a skill renamed.
    meter_stale: bool,
    /// Bosses' usual enrage limits (optional).
    enrage: crate::enrage::Catalog,
    /// The debuffs cleanses have been seen to take off (optional; see `cleanse`).
    pub(crate) cleansable: crate::cleanse::Known,
}

impl GameData {
    /// Loads from the first folder whose skills file has skills in it, with your own
    /// names (from `names_path`) on top.
    pub fn load(candidates: Vec<PathBuf>, names_path: Option<PathBuf>) -> Self {
        let mut d = Self {
            times_read: 0,
            dir: candidates.first().cloned().unwrap_or_default(),
            candidates,
            names: names_path.as_deref().and_then(|p| read_json(p).ok()).unwrap_or_default(),
            names_path,
            skills: SkillFile::default(),
            npcs: NpcFile::default(),
            details: DetailsFile::default(),
            official_icons: BTreeMap::new(),
            family_icons: std::collections::HashSet::new(),
            effect_icons: BTreeMap::new(),
            effect_names: BTreeMap::new(),
            effect_descriptions: BTreeMap::new(),
            effect_kinds: std::collections::HashMap::new(),
            effect_boons: std::collections::HashSet::new(),
            shield_bases: std::collections::HashSet::new(),
            groups: meter_core::skillgroups::SkillGroups::default(),
            theostones: TheostoneFile::default(),
            dungeons: DungeonFile::default(),
            maps: MapFile::default(),
            field_bosses: FieldBossFile::default(),
            pets: PetFile::default(),
            pet_spawns: PetSpawnFile::default(),
            gear: GearFile::default(),
            items: ItemFile::default(),
            line_shares: crate::grades::LineShares::default(),
            shop_items: ShopItemFile::default(),
            wings: WingFile::default(),
            pantheon: PantheonFile::default(),
            arcana: Arc::default(),
            mechanics: meter_core::mechanics::Book::default(),
            boss_scripts: BTreeMap::new(),
            cast_defaults: CastMapping::default(),
            problem: None,
            last_attempt: None,
            meter_stale: false,
            enrage: crate::enrage::Catalog::default(),
            cleansable: crate::cleanse::Known::default(),
        };
        d.reload();
        d
    }

    #[cfg(test)]
    fn load_first(candidates: Vec<PathBuf>) -> Self {
        Self::load(candidates, None)
    }

    /// The data in one folder, for other modules' tests.
    #[cfg(test)]
    pub fn load_for_tests(dir: PathBuf) -> Self {
        Self::load(vec![dir], None)
    }

    /// Reads the files again.
    pub fn reload(&mut self) {
        self.times_read += 1;
        self.last_attempt = Some(Instant::now());
        let mut problems = Vec::new();
        for dir in &self.candidates {
            match read_json::<SkillFile>(&dir.join(SKILLS_FILE)) {
                Ok(f) if !f.skills.is_empty() => {
                    self.dir = dir.clone();
                    self.family_icons = family_icons(dir);
                    self.skills = f;
                    // Mob names and skill details are optional (older folders only have skills).
                    self.npcs = read_json::<NpcFile>(&dir.join(NPCS_FILE)).unwrap_or_default();
                    self.details = read_json::<DetailsFile>(&dir.join(DETAILS_FILE)).unwrap_or_default();
                    self.shield_bases = shield_bases(&self.details);
                    self.theostones = read_json::<TheostoneFile>(&dir.join(THEOSTONES_FILE)).unwrap_or_default();
                    self.dungeons = read_json::<DungeonFile>(&dir.join(DUNGEONS_FILE)).unwrap_or_default();
                    self.dungeons.merge(read_json::<DungeonFile>(&dir.join(PLACES_FILE)).unwrap_or_default());
                    self.maps = read_json::<MapFile>(&dir.join(MAPS_FILE)).unwrap_or_default();
                    self.field_bosses = read_json::<FieldBossFile>(&dir.join(FIELD_BOSSES_FILE)).unwrap_or_default();
                    self.pets = read_json::<PetFile>(&dir.join(PETS_FILE)).unwrap_or_default();
                    self.pet_spawns = read_json::<PetSpawnFile>(&dir.join(PET_SPAWNS_FILE)).unwrap_or_default();
                    self.gear = read_json::<GearFile>(&dir.join(GEAR_FILE)).unwrap_or_default();
                    self.items = read_json::<ItemFile>(&dir.join(ITEMS_FILE)).unwrap_or_default();
                    self.line_shares = read_json::<crate::grades::LineShares>(&dir.join(LINE_SHARES_FILE)).unwrap_or_default();
                    self.shop_items = read_json::<ShopItemFile>(&dir.join(SHOP_ITEMS_FILE)).unwrap_or_default();
                    self.wings = read_json::<WingFile>(&dir.join(WINGS_FILE)).unwrap_or_default();
                    self.pantheon = read_json::<PantheonFile>(&dir.join(PANTHEON_FILE)).unwrap_or_default();
                    self.arcana = Arc::new(read_json(&dir.join(ARCANA_FILE)).unwrap_or_default());
                    self.mechanics = read_json(&dir.join(MECHANICS_FILE)).unwrap_or_default();
                    self.boss_scripts = read_json::<ScriptFile>(&dir.join(SCRIPTS_FILE)).unwrap_or_default().scripts();
                    self.cast_defaults = read_json(&dir.join(CAST_DEFAULTS_FILE)).unwrap_or_default();
                    self.enrage = read_json(&dir.join(crate::enrage::FILE)).unwrap_or_default();
                    self.cleansable = read_json(&dir.join(crate::cleanse::FILE)).unwrap_or_default();
                    // NPCs' names fill in the types the mob lists don't name (your own names
                    // still go on top, below).
                    let npc_names = read_json::<NpcNameFile>(&dir.join(NPC_NAMES_FILE)).unwrap_or_default();
                    for (id, name) in npc_names.npcs {
                        let e = self.npcs.npcs.entry(id).or_default();
                        if e.name.is_empty() {
                            e.name = name;
                        }
                    }
                    // The game's own names for boss and mob skills, where the data has none,
                    // only "Attack", or another.
                    let boss_skills = read_json::<BossSkillFile>(&dir.join(BOSS_SKILLS_FILE)).unwrap_or_default();
                    for (id, name) in boss_skills.skills {
                        name_mob_skill(&mut self.skills.skills, id, name);
                    }
                    // Consumables' icons fill in skills that have none.
                    let items = read_json::<ItemIconFile>(&dir.join(ITEM_ICONS_FILE)).unwrap_or_default();
                    for (id, file) in items.icons {
                        if let Some(e) = self.skills.skills.get_mut(&id) {
                            e.icon.get_or_insert(file);
                        }
                    }
                    // The official skill icons, over the ones that came with the names: every
                    // variant of a class skill (its specialties, its parts) takes its base's.
                    // Only files that are there, so a missing one leaves the old icon.
                    self.official_icons = read_json::<ItemIconFile>(&dir.join(SKILL_ICONS_FILE))
                        .unwrap_or_default()
                        .icons
                        .into_iter()
                        .filter(|(id, file)| *id >= PLAYER_SKILL_MIN && !file.contains(['/', '\\', ':']) && dir.join(file).is_file())
                        .collect();
                    for (id, e) in self.skills.skills.iter_mut() {
                        if let Some(file) = (*id >= PLAYER_SKILL_MIN).then(|| self.official_icons.get(&(id - id % 10_000))).flatten() {
                            e.icon = Some(file.clone());
                        }
                    }
                    // Each effect's own icon, the same way (only files that are there), and
                    // what the game calls it.
                    let effects = read_json::<EffectFile>(&dir.join(EFFECTS_FILE)).unwrap_or_default();
                    // (An icon says an effect's kind whether or not its picture is there.)
                    let looks = |id: &u32| (effects.names.get(id).map_or("", String::as_str), effects.icons.get(id).map(String::as_str));
                    let all = || effects.names.keys().chain(effects.icons.keys());
                    let kind = |id: &u32| {
                        let (name, icon) = looks(id);
                        crate::statuseffects::kind_of(name, icon)
                    };
                    let boon = |id: &&u32| {
                        let (name, icon) = looks(id);
                        crate::statuseffects::is_boon(name, icon)
                    };
                    self.effect_kinds = all().filter_map(|id| Some((*id, kind(id)?))).collect();
                    self.effect_boons = all().filter(boon).copied().collect();
                    self.effect_icons = effects
                        .icons
                        .into_iter()
                        .filter(|(id, file)| *id < EFFECT_ICON && !file.contains(['/', '\\', ':']) && dir.join(file).is_file())
                        .collect();
                    self.effect_names = effects.names.into_iter().filter(|(_, name)| !name.trim().is_empty()).collect();
                    self.effect_descriptions = effects.descriptions.into_iter().filter(|(_, text)| !text.trim().is_empty()).collect();
                    self.problem = None;
                    self.adopt_old_custom_names();
                    self.apply_names();
                    return;
                }
                Ok(_) => problems.push(format!("{} has no skills in it", dir.join(SKILLS_FILE).display())),
                Err(e) => problems.push(format!("{e:#}")),
            }
        }
        self.problem = Some(problems.join("; "));
    }

    /// Another number whenever what it says may have changed.
    pub fn times_read(&self) -> u64 {
        self.times_read
    }

    /// Tries again (at most every few seconds) while nothing is loaded.
    pub fn reload_if_empty(&mut self) {
        if !self.skills.skills.is_empty() || self.candidates.is_empty() {
            return;
        }
        if self.last_attempt.is_some_and(|t| t.elapsed() < RELOAD_EVERY) {
            return;
        }
        self.reload();
    }

    /// Skills with details (cooldown, cost, description, specialties) for the tooltips.
    pub fn detail_count(&self) -> usize {
        self.details.skills.len()
    }

    /// The dungeon (or Sealed Dungeon, Dimensional Invasion…) a mob type belongs to, if any:
    /// the data's word for it (a correction first), else its block's (see
    /// [`DungeonFile::find_blocks`]).
    pub fn dungeon(&self, mob_type: u32) -> Option<DungeonPlace<'_>> {
        let (dungeon, mode) = match self.dungeons.mobs.get(&mob_type) {
            Some(m) => (&m.dungeon, m.mode.as_deref()),
            None => self.dungeons.blocks.get(&(mob_type / 100)).map(|(d, m)| (d, m.as_deref()))?,
        };
        self.place(dungeon, mode)
    }

    /// The dungeon with this key, in this mode; none when no list has it.
    fn place<'a>(&'a self, key: &str, mode: Option<&'a str>) -> Option<DungeonPlace<'a>> {
        let (id, d) = self.dungeons.dungeons.get_key_value(key)?;
        Some(DungeonPlace { id, name: &d.name, kind: d.kind.as_deref(), mode })
    }

    /// Where a fight was: by the game's own name for the dungeon it was in (`event`, a map
    /// event's: `DeadDramataNest_Hard_MapEvent`), else by the map's number, else by the mob's
    /// type ([`Self::dungeon`]). So a dungeon's mobs the lists lack, or have in another mode,
    /// are where the game said you were.
    ///
    /// A name whose level no mode is known for (`G_01`, something new) still says which
    /// dungeon: the mode is then the mob's, if the lists have it there, else the map's, else
    /// none. A name no list has a dungeon for says nothing.
    pub fn place_of(&self, event: Option<&str>, map: Option<u32>, mob: Option<u32>) -> Option<DungeonPlace<'_>> {
        let by_name = event.and_then(parse_event_place).and_then(|(key, level)| {
            let key = self.maps.aliases.get(key).map_or(key, String::as_str);
            self.place(key, level_mode(level))
        });
        let by_map = map.and_then(|m| self.maps.maps.get(&m)).and_then(|m| self.place(&m.dungeon, m.mode.as_deref()));
        let by_mob = mob.and_then(|m| self.dungeon(m));
        let mut place = by_name.or_else(|| by_map.clone()).or_else(|| by_mob.clone())?;
        if place.mode.is_none() {
            place.mode = [by_mob, by_map].into_iter().flatten().filter(|p| p.id == place.id).find_map(|p| p.mode);
        }
        Some(place)
    }

    /// Every boss the dungeon lists place (dungeons, raids, strongholds…), with where.
    pub fn dungeon_bosses(&self) -> impl Iterator<Item = (u32, DungeonPlace<'_>)> {
        self.dungeons.mobs.keys().filter(|t| self.npc(**t).is_some_and(|(_, boss)| boss)).filter_map(|&t| Some((t, self.dungeon(t)?)))
    }

    /// The field bosses' mob types, with where each is.
    pub fn field_boss_types(&self) -> impl Iterator<Item = (u32, Option<String>)> + '_ {
        self.field_bosses.bosses.values().map(|b| (b.npc, b.place.clone()))
    }

    /// You gave this skill a name of your own.
    pub fn skill_renamed(&self, skill: u32) -> bool {
        self.names.skills.contains_key(&skill)
    }

    pub fn dungeon_mob_count(&self) -> usize {
        self.dungeons.mobs.len()
    }

    /// A place's name by its key (a dungeon's, or a Dimensional Invasion's from
    /// places.json).
    pub fn place_name(&self, key: &str) -> Option<&str> {
        self.dungeons.dungeons.get(key).map(|d| d.name.as_str())
    }

    /// How many Theostones (by name) have their effect in the data.
    pub fn theostone_count(&self) -> usize {
        let effects: std::collections::HashSet<&str> = self.theostones.theostones.values().map(|t| t.effect.as_str()).collect();
        effects.len()
    }

    pub fn skill_count(&self) -> usize {
        self.skills.skills.len()
    }

    /// Mob types with an English (or your own) name.
    pub fn named_npc_count(&self) -> usize {
        self.npcs.npcs.values().filter(|e| !e.name.is_empty()).count()
    }

    pub fn problem(&self) -> Option<&str> {
        self.problem.as_deref()
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// A skill's entry: its exact ID first, then, for a player's skill, its base skill
    /// (variants differ in the last digits, e.g. 11100048 -> 11100000). Theostones come in
    /// as 7 digits (3001015) but the data lists them by their effect ID, one digit longer
    /// (30010151).
    ///
    /// A mob's skill is only ever its own entry: its neighbours are other moves, not
    /// variants. Going by the base, every cast of the Central Abyss Fusion Reactor (1802510
    /// to 1802580, none in the data) was named after 1802500, "Shatter Ground", and Eternal
    /// Ludra's 1803050 to 1803090 "Supply Eldritch Energy" (1803000), in the boss warnings
    /// and death recaps of the Ludra raid (2026-11-13).
    fn resolve_skill(&self, id: u32) -> Option<(u32, &Entry)> {
        let theostone = THEOSTONE_SKILLS.contains(&id).then(|| id * 10 + 1);
        let bases = (id >= PLAYER_SKILL_MIN).then_some([id - id % 100, id - id % 10_000]);
        std::iter::once(id)
            .chain(bases.into_iter().flatten())
            .chain(theostone)
            .find_map(|k| self.skills.skills.get(&k).map(|e| (k, e)))
    }

    /// Whether the names' entry under an effect's number is about the effect. Skills and
    /// effects are numbered apart, and a few numbers are both: skill 12000001 is a "Basic
    /// Attack", effect 12000001 the commonest stun there is. So where the game names the
    /// effect itself, the entry is the skill's, unless it's a name you gave, a Theostone's,
    /// or has more digits than a skill can.
    fn names_effect(&self, effect: u32, entry: &Entry) -> bool {
        entry.custom || effect >= 100_000_000 || THEOSTONE_SKILLS.contains(&(effect / 10)) || !self.effect_names.contains_key(&effect)
    }

    /// An effect's name and icon key, for buffs and debuffs that don't say which skill
    /// they came from. Effect IDs are a skill ID and one more digit (Recuperation 18120010
    /// → 181200101), and some are in the data as they are (Theostones).
    ///
    /// The name and the icon are the effect's own when the game has them for it
    /// (`effects.json`: a buff's are often not its skill's, as Lifestealing Blade's
    /// Predation), the icon given as a key marked [`EFFECT_ICON`]. What this very effect
    /// has in the names (a name you gave it, a Theostone's, a scroll's icon, one of ours)
    /// comes first, and its skill's last.
    pub fn effect_meta(&self, effect: u32) -> (Option<String>, Option<u32>) {
        let found = self
            .skills
            .skills
            .get(&effect)
            .filter(|e| self.names_effect(effect, e))
            .map(|e| (effect, e))
            .or_else(|| (effect >= 10_000_000).then(|| self.resolve_skill(effect / 10)).flatten());
        let own = self.effect_icons.contains_key(&effect).then_some(EFFECT_ICON | effect);
        let game_name = || self.effect_names.get(&effect).cloned();
        match found {
            Some((key, e)) => {
                let exact = key == effect;
                let icon = (exact && e.icon.is_some()).then_some(key);
                let name = (!e.name.is_empty()).then(|| e.name.clone());
                let name = if exact { name.or_else(game_name) } else { game_name().or(name) };
                (name, icon.or(own).or(e.icon.is_some().then_some(key)))
            }
            None => (game_name(), own),
        }
    }

    /// An effect's name to tell it from others by: as [`Self::effect_meta`] has it, but not
    /// the bare "Attack" of most mob skills, which says nothing (yours still does). For
    /// those, what else the skill is called ([`Self::boss_skill_name`]), if anything.
    pub fn effect_label(&self, effect: u32) -> Option<String> {
        let telling = |n: &String| n != "Attack" || self.names.skills.contains_key(&effect);
        self.effect_meta(effect).0.filter(telling).or_else(|| (effect >= 10_000_000).then(|| self.boss_skill_name(effect / 10)).flatten())
    }

    /// What a buff or debuff does, in the game's words (`effects.json`), when it's known.
    pub fn effect_desc(&self, effect: u32) -> Option<String> {
        self.effect_descriptions.get(&effect).cloned()
    }

    /// An effect's kind, one of [`crate::statuseffects::KINDS`] ("other": there's no telling).
    pub fn effect_kind(&self, effect: u32) -> &'static str {
        self.effect_kinds.get(&effect).copied().unwrap_or(crate::statuseffects::OTHER)
    }

    /// Whether an effect helps whoever it's on, by its name and icon (false: there's no
    /// telling).
    pub fn effect_is_boon(&self, effect: u32) -> bool {
        self.effect_boons.contains(&effect)
    }

    /// A name for this exact effect ID (one you gave it, or a Theostone's; the game's, where
    /// a skill has the same number), not its skill's, and whether you gave it.
    pub fn effect_name(&self, effect: u32) -> Option<(String, bool)> {
        let e = self.skills.skills.get(&effect)?;
        if !self.names_effect(effect, e) {
            return self.effect_names.get(&effect).map(|n| (n.clone(), false));
        }
        (!e.name.is_empty()).then(|| (e.name.clone(), e.custom))
    }

    /// This very effect's name, never its skill's: one you gave it, else the game's
    /// (`effects.json`). One buff's builds have the same; a skill's other effects don't.
    pub fn effect_own_name(&self, effect: u32) -> Option<String> {
        self.effect_name(effect).map(|(n, _)| n).or_else(|| self.effect_names.get(&effect).cloned())
    }

    /// Fills in skill names and icon keys, and the target's name and boss flag.
    pub fn annotate(&self, snap: &mut Snapshot) {
        if let Some(enc) = snap.encounter.as_mut() {
            self.annotate_view(enc);
        }
        if let Some(t) = snap.target.as_mut() {
            self.annotate_target(t);
        }
    }

    /// Names a target, says whether it's a boss, and names what it's casting.
    pub fn annotate_target(&self, t: &mut meter_core::meter::TargetView) {
        if let Some((name, boss)) = t.mob_type.and_then(|m| self.npc(m)) {
            t.name = name;
            t.boss |= boss;
        }
        // (A boss the meter learnt from the traffic is one, though the data doesn't say so.)
        t.boss &= !t.mob_type.is_some_and(|m| self.is_dummy(m));
        tidy(&mut t.name);
        // Its target, when that's a mob, by name too (not "Mob 2400123").
        if let Some(a) = t.attacking.as_mut() {
            if let Some((name, _)) = t.attacking_type.and_then(|m| self.npc(m)) {
                *a = name;
            }
            tidy(a);
        }
        // A mob's cast: most mob skills are only "Attack" in the data, which says nothing.
        if let Some(c) = t.cast.as_mut() {
            c.skill_name = self.boss_skill_name(c.skill);
        }
        // Its usual enrage limit, until the game says this pull's.
        if let Some(e) = t.enrage.as_mut() {
            self.enrage.annotate(t.mob_type, e);
        }
    }

    /// Which skill IDs are one skill, by base and name, for one row per skill (see
    /// [`meter_core::skillgroups`]).
    pub fn skill_groups(&self) -> &meter_core::skillgroups::SkillGroups {
        &self.groups
    }

    /// A skill's name and icon key (for skills outside a view, e.g. the timelines).
    pub fn skill_meta(&self, skill: u32) -> (Option<String>, Option<u32>) {
        let resolved = self.resolve_skill(skill);
        let name = resolved.and_then(|(_, e)| (!e.name.is_empty()).then(|| e.name.clone()));
        (name, self.icon_key(skill, resolved))
    }

    /// What the data says about a player skill (cooldown, cost, description, its
    /// specialties), with the specialties this ID shows were chosen. A class skill's ID is
    /// its base skill plus the chosen specialties' numbers in its thousands, hundreds and
    /// tens digits, smallest first: Onslaught 18010000 with specialties 3 and 4 is
    /// 18010340. The last digit tells apart parts of one skill (chains, extra hits).
    /// A Theostone gets its grade and effect instead.
    /// Whether a skill gives a shield (by its base's description).
    pub fn is_shield_skill(&self, skill: u32) -> bool {
        self.shield_bases.contains(&(skill - skill % 10_000))
    }

    /// A class's skills that can go on an action bar, as the skill details have them: its
    /// Active and Stigma skills (bases, `ccxx0000`, not `cc00xxxx`: dodging, weapons), each
    /// with whether it's a stigma, by ID.
    pub fn class_skills(&self, class: u32) -> Vec<(u32, bool)> {
        self.details
            .skills
            .iter()
            .filter(|(id, _)| **id / 1_000_000 == class && **id % 10_000 == 0 && **id % 1_000_000 >= 10_000)
            .filter_map(|(id, v)| match v.get("type").and_then(|t| t.as_str()) {
                Some("Active") => Some((*id, false)),
                Some("Stigma") => Some((*id, true)),
                _ => None,
            })
            .collect()
    }

    /// Whether a skill (any variant) is a stigma.
    pub fn is_stigma(&self, skill: u32) -> bool {
        let skill = meter_core::classes::normal_form(skill);
        self.details.skills.get(&(skill - skill % 10_000)).and_then(|v| v.get("type")).and_then(|t| t.as_str()) == Some("Stigma")
    }

    /// How much of a charged skill's time to its top level is left by the specialties this
    /// ID shows were chosen: 0.7 with a "+30% Skill Speed" one (as the charges in our
    /// captures took; the game's charge speed doesn't count it), else 1.
    pub fn charge_time_factor(&self, skill: u32) -> f32 {
        let faster: f32 = self.chosen_specs(skill).filter_map(|d| d.strip_prefix('+')?.strip_suffix("% Skill Speed")?.parse::<f32>().ok()).sum();
        (1.0 - faster / 100.0).clamp(0.3, 1.0)
    }

    /// A skill the game starts as a charge that is a plain cast: no levels, and as long at
    /// any speed (see [`HELD_CASTS`]). Its length in ms, less a "-1s casting time"
    /// specialty this ID shows was chosen.
    pub fn held_cast_ms(&self, skill: u32) -> Option<u32> {
        let (_, ms) = HELD_CASTS.iter().find(|(base, _)| *base == skill - skill % 10_000)?;
        let less: f32 = self.chosen_specs(skill).filter_map(|d| d.strip_prefix('-')?.strip_suffix("s casting time")?.parse::<f32>().ok()).sum();
        Some((*ms as f32 - less * 1000.0).max(200.0) as u32)
    }

    /// What the specialties this ID shows were chosen say (see [`GameData::skill_details`]).
    fn chosen_specs(&self, skill: u32) -> impl Iterator<Item = &str> {
        let base = skill - skill % 10_000;
        let tail = skill % 10_000;
        let specs = self.details.skills.get(&base).and_then(|v| v.get("specs")).and_then(|s| s.as_array());
        [tail / 1000, tail / 100 % 10, tail / 10 % 10]
            .into_iter()
            .filter(|d| *d > 0)
            .filter_map(move |d| specs?.iter().find(|s| s.get("id").and_then(|i| i.as_u64()) == Some(u64::from(base + d * 10))))
            .filter_map(|s| s.get("desc")?.as_str())
    }

    pub fn skill_details(&self, skill: u32) -> Option<serde_json::Value> {
        // A Theostone: its grade and effect, in the shape the tooltips read (no specialties).
        if THEOSTONE_SKILLS.contains(&skill) {
            let t = self.theostones.theostones.get(&skill)?;
            let mut info = serde_json::json!({ "class": "Theostone", "desc": t.effect });
            if let Some(grade) = &t.grade {
                info["type"] = serde_json::json!(grade);
            }
            if let Some(s) = t.cooldown_s {
                info["cooldown_s"] = serde_json::json!(s);
            }
            return Some(info);
        }
        if !(10_000_000..100_000_000).contains(&skill) {
            return None;
        }
        // A Brawler's Rampage form: its skill's details (the data has one entry a button).
        let skill = meter_core::classes::normal_form(skill);
        let base = skill - skill % 10_000;
        let mut info = self.details.skills.get(&base)?.clone();
        let tail = skill % 10_000;
        let chosen: Vec<u32> = [tail / 1000, tail / 100 % 10, tail / 10 % 10]
            .into_iter()
            .filter(|d| *d > 0)
            .collect();
        info["base"] = serde_json::json!(base);
        info["chosen"] = serde_json::json!(chosen);
        Some(info)
    }

    /// A field boss's name, level, where it is and its map's name, by world-map ID.
    pub fn field_boss(&self, id: u32, map: u32) -> (Option<String>, Option<u32>, Option<String>, Option<String>) {
        let info = self.field_bosses.bosses.get(&id);
        let name = info.and_then(|b| self.npc(b.npc)).map(|(n, _)| n);
        let map_name = self.field_bosses.maps.get(&map).cloned();
        (name, info.and_then(|b| b.level), info.and_then(|b| b.place.clone()), map_name)
    }

    /// Dungeon bosses' mechanics, for the meter's boss warnings.
    pub fn mechanics(&self) -> meter_core::mechanics::Book {
        self.mechanics.clone()
    }

    /// What each boss is known to cast when, by mob type: a boss in one mode (none without
    /// the file, or for a boss nobody has worked out).
    pub fn boss_scripts(&self) -> &BTreeMap<u32, Arc<Script>> {
        &self.boss_scripts
    }

    /// Boss skills the data says always to warn about.
    /// The app's default warn and timer choices for boss casts (boss-cast-defaults.json).
    pub fn default_cast_warns(&self) -> BTreeMap<u32, bool> {
        self.cast_defaults.casts.iter().filter_map(|(id, c)| Some((*id, c.warn?))).collect()
    }

    pub fn default_cast_timers(&self) -> BTreeMap<u32, bool> {
        self.cast_defaults.casts.iter().filter_map(|(id, c)| Some((*id, c.timer?))).collect()
    }

    /// Your own names for boss and mob skills (not players' skills, `11xxxxxx` up), for a
    /// boss cast mapping.
    pub fn boss_skill_renames(&self) -> BTreeMap<u32, String> {
        self.names.skills.iter().filter(|(id, _)| **id < 10_000_000).map(|(id, n)| (*id, n.clone())).collect()
    }

    /// Takes your names off every boss skill: each goes back to the data's name (players'
    /// skills you named keep theirs). Saved to names.json. How many there were.
    pub fn clear_boss_skill_renames(&mut self) -> Result<usize> {
        let before = self.names.skills.len();
        self.names.skills.retain(|id, _| *id >= 10_000_000);
        let cleared = before - self.names.skills.len();
        if cleared > 0 {
            self.save_names()?;
        }
        Ok(cleared)
    }

    /// Names boss skills (a mapping's), all at once; a name that won't do is skipped. Saved
    /// to names.json. How many were named.
    pub fn rename_skills(&mut self, names: &BTreeMap<u32, String>) -> Result<usize> {
        let mut n = 0;
        for (id, name) in names {
            if *id >= 10_000_000 {
                continue;
            }
            if let Ok(name) = check_name(name) {
                if !name.is_empty() {
                    set_or_clear(&mut self.names.skills, *id, name);
                    n += 1;
                }
            }
        }
        self.save_names()?;
        Ok(n)
    }

    pub fn warn_casts(&self) -> &[u32] {
        &self.mechanics.warn_casts
    }

    /// The mob types that are bosses: their death ends a fight, and HP back to full is a
    /// wipe. Training dummies are marked as bosses in the data but reset all the time.
    pub fn boss_types(&self) -> Vec<u32> {
        self.npcs
            .npcs
            .iter()
            .filter(|(_, e)| e.boss && !dummy_entry(e))
            .map(|(id, _)| *id)
            .collect()
    }

    /// The mob types that are training dummies: never to be taken for a boss, whatever the
    /// traffic says of them.
    pub fn dummy_types(&self) -> Vec<u32> {
        self.npcs.npcs.iter().filter(|(_, e)| dummy_entry(e)).map(|(id, _)| *id).collect()
    }

    /// A training dummy (the Training Scarecrow): dummy mode's target.
    pub fn is_dummy(&self, type_id: u32) -> bool {
        self.npcs.npcs.get(&type_id).is_some_and(dummy_entry)
    }

    /// A mob type's name and boss flag (training dummies are marked as bosses in the data,
    /// but aren't).
    pub fn npc(&self, type_id: u32) -> Option<(String, bool)> {
        let e = self.npcs.npcs.get(&type_id)?;
        (!e.name.is_empty()).then(|| (e.name.clone(), e.boss && !dummy_entry(e)))
    }

    /// A mob type's name as the lists show it (tidied), when the data has one.
    pub fn npc_label(&self, type_id: u32) -> Option<String> {
        let (mut name, _) = self.npc(type_id)?;
        tidy(&mut name);
        Some(name)
    }

    pub fn annotate_view(&self, enc: &mut EncounterView) {
        // One row per skill (fights saved before rows went by skill have one per ID).
        for p in enc.players.iter_mut().chain(enc.healing.iter_mut()) {
            p.skills = self.groups.merge_rows(std::mem::take(&mut p.skills));
        }
        let rows = enc.players.iter_mut().chain(enc.healing.iter_mut()).chain(enc.taken.iter_mut());
        for row in rows.flat_map(|p| p.skills.iter_mut()) {
            let resolved = self.resolve_skill(row.skill);
            row.icon_key = self.icon_key(row.skill, resolved).or(row.icon_key);
            if row.name.is_none() {
                // A mob's skill the data has no name for: after the mob that used it.
                row.name = row.source_type.and_then(|t| self.npc(t)).map(|(mob, _)| format!("{mob}'s attack"));
            }
            if let Some((_, e)) = resolved {
                if !e.name.is_empty() {
                    row.name = Some(e.name.clone());
                }
            }
        }
        if let Some(e) = enc.target_type.and_then(|t| self.npcs.npcs.get(&t)) {
            if !e.name.is_empty() {
                enc.target = Some(e.name.clone());
            }
            // (One the meter learnt is a boss stays one, though the data doesn't say so.)
            enc.target_boss = (e.boss || enc.target_boss) && !dummy_entry(e);
        }
        if let Some(t) = enc.target.as_mut() {
            tidy(t);
        }
        // Boss casts and death recaps: skills and mobs by name.
        let mob_name = |t: Option<u32>| t.and_then(|t| self.npc(t)).map(|(name, _)| name);
        for c in &mut enc.boss_casts {
            c.skill_name = self.boss_skill_name(c.skill);
            if let Some(name) = mob_name(c.boss_type) {
                c.boss = name;
            }
            tidy(&mut c.boss);
        }
        for c in enc.boss_cast.iter_mut().chain(&mut enc.boss_live) {
            c.skill_name = self.boss_skill_name(c.skill);
        }
        for d in &mut enc.deaths {
            self.annotate_death(d);
        }
    }

    /// Names a death's recap (the analysis's, the death popup's): its skills, the mobs, and
    /// the effects that were on them.
    pub fn annotate_death(&self, d: &mut meter_core::meter::DeathView) {
        let skill_name = |id: u32| self.resolve_skill(id).map(|(_, e)| e.name.clone()).filter(|n| !n.is_empty());
        let mob_name = |t: Option<u32>| t.and_then(|t| self.npc(t)).map(|(name, _)| name);
        d.skill_name = self.move_name(d.skill);
        for c in &mut d.casts {
            c.skill_name = self.boss_skill_name(c.skill);
        }
        if let Some(name) = mob_name(d.killer_type) {
            d.killer = Some(name);
        }
        if let Some(k) = d.killer.as_mut() {
            tidy(k);
        }
        for h in d.hits.iter_mut().chain(d.last_heal.as_mut()) {
            h.skill_name = if h.from_type.is_some() { self.move_name(h.skill) } else { skill_name(h.skill) };
            if h.reflected {
                h.skill_name = Some(self.reflect_name(h.skill));
            }
            if let Some(name) = mob_name(h.from_type) {
                h.from = name;
            }
        }
        // The hits came from mobs (the last heal, from a player, keeps its label).
        for h in &mut d.hits {
            tidy(&mut h.from);
        }
        for e in &mut d.effects {
            (e.name, e.icon_key) = self.effect_meta(e.effect);
        }
    }

    /// A pet's name, by the ID its souls come with.
    pub fn pet_name(&self, pet: u32) -> Option<String> {
        self.pets.pets.get(&pet).map(|p| p.name.clone())
    }

    /// A pet's genus (Fera, Natura…).
    pub fn pet_genus(&self, pet: u32) -> Option<String> {
        self.pets.pets.get(&pet)?.genus.clone()
    }

    /// An item the Black Cloud Merchant sells, when the data has it.
    pub fn shop_item(&self, item: u32) -> Option<&ShopItem> {
        self.shop_items.items.get(&item)
    }

    /// A Theostone item's effect and cooldown, by its name ("Theostone: Fregion's Schemes",
    /// bound or not): "Has a 3% chance to … (5 s cooldown)".
    pub fn theostone_effect(&self, name: &str) -> Option<String> {
        let name = name.strip_suffix(" (Bound)").unwrap_or(name);
        let t = self.theostones.theostones.values().find(|t| t.name.eq_ignore_ascii_case(name))?;
        Some(match t.cooldown_s.filter(|s| *s > 0.0) {
            Some(s) => format!("{} ({s} s cooldown)", t.effect),
            None => t.effect.clone(),
        })
    }

    /// Every item the Black Cloud Merchant sells, by item ID.
    pub fn shop_items(&self) -> impl Iterator<Item = (u32, &ShopItem)> {
        self.shop_items.items.iter().map(|(id, i)| (*id, i))
    }

    /// Every piece of gear, by item ID.
    pub fn all_gear(&self) -> impl Iterator<Item = (u32, &GearEntry)> {
        self.gear.gear.iter().map(|(id, g)| (*id, g))
    }

    /// Every wing, by wing ID (the ones the game's tables dropped too).
    pub fn wings(&self) -> impl Iterator<Item = (u32, &WingEntry)> {
        self.wings.wings.iter().map(|(id, w)| (*id, w))
    }

    /// Every Pantheon decoration, by decoration ID (the ones the game's tables dropped too).
    pub fn decorations(&self) -> impl Iterator<Item = (u32, &Decoration)> {
        self.pantheon.decorations.iter().map(|(id, d)| (*id, d))
    }

    /// The wings with this name (one per faction, or grade), for a wing item: also one the
    /// game's tables dropped, as the merchant may still offer it.
    pub fn wings_named(&self, name: &str) -> Vec<u32> {
        self.wings.wings.iter().filter(|(_, w)| w.name.eq_ignore_ascii_case(name)).map(|(id, _)| *id).collect()
    }

    /// Every pet in the data, by ID.
    pub fn all_pets(&self) -> impl Iterator<Item = PetInfo<'_>> {
        self.pets.pets.iter().map(|(id, p)| PetInfo {
            id: *id,
            name: &p.name,
            genus: p.genus.as_deref(),
            found_in: self.pet_spawns.found_in.get(id).map_or(&[][..], |v| &v[..]),
        })
    }

    /// A piece of gear's name, grade and item level.
    pub fn gear(&self, item: u32) -> Option<&GearEntry> {
        self.gear.gear.get(&item)
    }

    /// What the inspect window grades gear by (empty without the file: no grades).
    pub fn line_shares(&self) -> &crate::grades::LineShares {
        &self.line_shares
    }

    /// An item's name and grade (None for Common, or not known): a material, consumable
    /// or currency, else a piece of gear, else "Item" and its ID.
    pub fn item_name(&self, item: u32) -> (String, Option<String>) {
        if let Some(i) = self.items.items.get(&item) {
            return (i.name.clone(), i.grade.clone());
        }
        match self.gear.gear.get(&item) {
            Some(g) => (g.name.clone(), g.grade.clone()),
            None => (format!("Item {item}"), None),
        }
    }

    /// Items whose name has `query` in it (two letters or more; any case), `limit` at
    /// most: those that begin with it first, then by name. Materials, consumables and
    /// currencies, then gear.
    pub fn find_items(&self, query: &str, limit: usize) -> Vec<(u32, String, Option<String>)> {
        let q = query.trim().to_lowercase();
        if q.chars().count() < 2 {
            return Vec::new();
        }
        let items = self.items.items.iter().map(|(id, i)| (*id, &i.name, &i.grade));
        let gear = self.gear.gear.iter().filter(|(id, _)| !self.items.items.contains_key(id)).map(|(id, g)| (*id, &g.name, &g.grade));
        let mut found: Vec<(bool, u32, &String, &Option<String>)> = items
            .chain(gear)
            .filter_map(|(id, name, grade)| {
                let lower = name.to_lowercase();
                lower.contains(&q).then(|| (!lower.starts_with(&q), id, name, grade))
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.2.cmp(b.2)).then_with(|| a.1.cmp(&b.1)));
        found.into_iter().take(limit).map(|(_, id, name, grade)| (id, name.clone(), grade.clone())).collect()
    }

    /// One item, as the market window lists it: from the materials' list, else gear, else
    /// the shop's (a shop item's kind wins over "item" for one both lists have).
    pub fn market_item(&self, item: u32) -> Option<MarketFind> {
        let shop = self.shop_items.items.get(&item);
        if let Some(i) = self.items.items.get(&item) {
            let kind = match shop {
                Some(s) => s.kind.clone(),
                None if i.currency => "currency".into(),
                None => "item".into(),
            };
            return Some(MarketFind { item, name: i.name.clone(), grade: i.grade.clone(), kind, level: None, slot: shop.and_then(|s| s.slot.clone()) });
        }
        if let Some(g) = self.gear.gear.get(&item) {
            return Some(MarketFind { item, name: g.name.clone(), grade: g.grade.clone(), kind: "gear".into(), level: g.level, slot: None });
        }
        shop.map(|s| MarketFind { item, name: s.name.clone(), grade: s.grade.clone(), kind: s.kind.clone(), level: None, slot: s.slot.clone() })
    }

    /// Items for the market window, `limit` at most, from every list the app has
    /// (materials, consumables and currencies, gear, and the shop's): by name as
    /// [`Self::find_items`] finds them (two letters or more, any case, those that begin
    /// with it first, then by name), or by ID: digits find the item with that ID first,
    /// then (four digits or more) those whose ID begins with them, then names with them.
    pub fn find_market_items(&self, query: &str, limit: usize) -> Vec<MarketFind> {
        let q = query.trim().to_lowercase();
        let digits = !q.is_empty() && q.bytes().all(|b| b.is_ascii_digit());
        if !digits && q.chars().count() < 2 {
            return Vec::new();
        }
        let items = self.items.items.iter().map(|(id, i)| (*id, &i.name));
        let gear = self.gear.gear.iter().filter(|(id, _)| !self.items.items.contains_key(id)).map(|(id, g)| (*id, &g.name));
        let shop = self
            .shop_items
            .items
            .iter()
            .filter(|(id, _)| !self.items.items.contains_key(id) && !self.gear.gear.contains_key(id))
            .map(|(id, s)| (*id, &s.name));
        let mut found: Vec<(u8, &String, u32)> = items
            .chain(gear)
            .chain(shop)
            .filter_map(|(id, name)| {
                let lower = name.to_lowercase();
                let rank = if digits {
                    let text = id.to_string();
                    if text == q {
                        0
                    } else if q.len() >= 4 && text.starts_with(&q) {
                        1
                    } else if lower.contains(&q) {
                        2
                    } else {
                        return None;
                    }
                } else if lower.starts_with(&q) {
                    0
                } else if lower.contains(&q) {
                    1
                } else {
                    return None;
                };
                Some((rank, name, id))
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(b.1)).then_with(|| a.2.cmp(&b.2)));
        found.into_iter().take(limit).filter_map(|(_, _, id)| self.market_item(id)).collect()
    }

    /// Items to suggest while a name is typed: the best `names` different names (any case)
    /// that hold every word typed, each with all its items by ID. ([`Self::find_market_items`]
    /// counts items, so the 60 it gives can all be of a few names: every "Ticket" that isn't
    /// bound was lost behind the bound ones.) In the order [`name_rank`] gives, then by name.
    /// Digits alone find by ID as well, as `find_market_items` does: the item with that ID,
    /// then (four digits or more) those whose ID begins with them, each counted as one name;
    /// then the names with those digits in them. Under two characters: none.
    pub fn suggest_market_items(&self, typed: &str, names: usize) -> Vec<MarketFind> {
        let q = typed.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        if q.chars().count() < 2 {
            return Vec::new();
        }
        let digits = q.bytes().all(|b| b.is_ascii_digit());
        let items = self.items.items.iter().map(|(id, i)| (*id, &i.name));
        let gear = self.gear.gear.iter().filter(|(id, _)| !self.items.items.contains_key(id)).map(|(id, g)| (*id, &g.name));
        let shop = self
            .shop_items
            .items
            .iter()
            .filter(|(id, _)| !self.items.items.contains_key(id) && !self.gear.gear.contains_key(id))
            .map(|(id, s)| (*id, &s.name));
        // Each: (by ID or by name, how good, the name, the ID), so that sorted they're in the
        // order given and the items of one name stand together.
        let mut found: Vec<(u8, (bool, u8), String, u32)> = items
            .chain(gear)
            .chain(shop)
            .filter_map(|(id, name)| {
                let lower = name.to_lowercase();
                if digits {
                    let text = id.to_string();
                    if text == q {
                        return Some((0, (false, 0), lower, id));
                    }
                    if q.len() >= 4 && text.starts_with(&q) {
                        return Some((1, (false, 0), lower, id));
                    }
                }
                name_rank(&lower, &q).map(|rank| (2, rank, lower, id))
            })
            .collect();
        found.sort_unstable();
        let mut kept = 0;
        let mut last: Option<&str> = None;
        let mut ids = Vec::new();
        for (how, _, name, id) in &found {
            if *how < 2 || last != Some(name) {
                if kept == names {
                    break;
                }
                kept += 1;
                last = (*how == 2).then_some(name);
            }
            ids.push(*id);
        }
        ids.into_iter().filter_map(|id| self.market_item(id)).collect()
    }

    /// The pet whose souls a mob type gives.
    pub fn pet_of_mob(&self, mob_type: u32) -> Option<u32> {
        self.pet_spawns.monsters.get(&mob_type).copied()
    }

    /// A boss skill's name: the data names most mob skills only "Attack", which says
    /// nothing, so that counts as no name (yours from names.json still does). For those,
    /// our own label for the move when we have one (boss-mechanics.json's `labels`).
    pub fn boss_skill_name(&self, skill: u32) -> Option<String> {
        self.resolve_skill(skill)
            .map(|(_, e)| &e.name)
            .filter(|n| !n.is_empty() && (*n != "Attack" || self.names.skills.contains_key(&skill)))
            .or_else(|| self.mechanics.labels.get(&skill))
            .cloned()
    }

    /// What a hit taken is called: a player's skill by its name; a mob's as its cast is
    /// ([`Self::boss_skill_name`]: never the bare "Attack"), and failing that as the cast
    /// it's of (a cast's damage comes under its own ID or that plus a few: 1803215 is
    /// 1803210's, and so "orbs + tornado lanes").
    pub fn move_name(&self, skill: u32) -> Option<String> {
        if skill >= PLAYER_SKILL_MIN {
            return self.resolve_skill(skill).map(|(_, e)| e.name.clone()).filter(|n| !n.is_empty());
        }
        self.boss_skill_name(skill).or_else(|| self.boss_skill_name(skill - skill % 10))
    }

    /// What reflected damage is called, by the skill that reflected it: the skill's name,
    /// unless the data only says "Attack" (Lakshmi's 1605910), then its effect's (the
    /// skill's ID and a 1: 16059101 "Damage Reflection", as for 1227050's 12270501), and
    /// with no skill or no name, "reflected damage".
    pub fn reflect_name(&self, skill: u32) -> String {
        let named = || {
            let effect = skill.checked_mul(10).map(|e| e + 1);
            self.boss_skill_name(skill).or_else(|| effect.and_then(|e| self.effect_names.get(&e)).cloned())
        };
        (skill != 0).then(named).flatten().unwrap_or_else(|| "reflected damage".to_string())
    }

    /// The skills that give shields, by base ID.
    pub fn shield_bases(&self) -> impl Iterator<Item = u32> + '_ {
        self.shield_bases.iter().copied()
    }

    /// Names a skill (an empty name goes back to the data's name). Saved to names.json.
    pub fn rename_skill(&mut self, skill: u32, name: &str) -> Result<()> {
        let name = check_name(name)?;
        set_or_clear(&mut self.names.skills, skill, name);
        self.save_names()
    }

    /// Names a mob type. Saved to names.json.
    pub fn rename_npc(&mut self, type_id: u32, name: &str) -> Result<()> {
        let name = check_name(name)?;
        set_or_clear(&mut self.names.npcs, type_id, name);
        self.save_names()
    }

    fn save_names(&mut self) -> Result<()> {
        let Some(path) = &self.names_path else {
            bail!("no settings folder to save names in");
        };
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
        }
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&self.names)?)?;
        fs::rename(&tmp, path)?;
        // Re-read the data so a cleared name falls back to the original.
        self.reload();
        Ok(())
    }

    /// Older versions saved your names inside the data files (marked `custom`). The first
    /// time there's no names.json, move them over so a new release's data can't lose them.
    fn adopt_old_custom_names(&mut self) {
        let Some(path) = &self.names_path else { return };
        if path.exists() {
            return;
        }
        let custom = |m: &BTreeMap<u32, Entry>| -> BTreeMap<u32, String> {
            m.iter()
                .filter(|(_, e)| e.custom && !e.name.is_empty())
                .map(|(id, e)| (*id, e.name.clone()))
                .collect()
        };
        let (skills, npcs) = (custom(&self.skills.skills), custom(&self.npcs.npcs));
        if skills.is_empty() && npcs.is_empty() {
            return;
        }
        self.names.skills.extend(skills);
        self.names.npcs.extend(npcs);
        if let Ok(json) = serde_json::to_vec_pretty(&self.names) {
            let _ = fs::write(path, json);
        }
    }

    /// Puts the app's boss cast names (boss-cast-defaults.json) over the data's, then yours
    /// over both.
    fn apply_names(&mut self) {
        for (id, c) in &self.cast_defaults.casts {
            if let Some(name) = c.name.as_ref().filter(|n| check_name(n).is_ok_and(|n| !n.is_empty())) {
                self.skills.skills.entry(*id).or_default().name = name.clone();
            }
        }
        for (id, name) in &self.names.skills {
            let e = self.skills.skills.entry(*id).or_default();
            e.name = name.clone();
            e.custom = true;
        }
        for (id, name) in &self.names.npcs {
            let e = self.npcs.npcs.entry(*id).or_default();
            e.name = name.clone();
            e.custom = true;
        }
        self.groups = meter_core::skillgroups::SkillGroups::from_names(
            self.skills.skills.iter().map(|(id, e)| (*id, e.name.as_str())),
        );
        self.meter_stale = true;
    }

    /// Whether the meter needs what it takes from here again (once: asking clears it).
    pub fn take_meter_stale(&mut self) -> bool {
        std::mem::take(&mut self.meter_stale)
    }

    /// A skill's icon as a `data:` URL, so the page needs no file access.
    pub fn skill_icon(&self, skill: u32) -> Option<String> {
        // An effect's own icon (see [`EFFECT_ICON`]).
        if skill & EFFECT_ICON != 0 {
            return self.effect_icons.get(&(skill & !EFFECT_ICON)).and_then(|file| self.icon_data_url(file));
        }
        match self.skills.skills.get(&skill).and_then(|e| e.icon.as_deref()) {
            Some(file) => self.icon_data_url(file),
            None => self.family_icon(skill).and_then(|f| self.icon_data_url(&f)),
        }
    }

    /// A skill without an icon of its own: its family's. Mob skills' icons are named after
    /// their ID's first four digits (1,782 of the 1,789 with icons in skills.json: Surging
    /// Thorn 1604390 has 1604.png), so 1604420 gets 1604.png too. A class's skill the data
    /// has no icon for (each class's Dodge, a Spiritmaster's spirits' attacks, basic
    /// attacks: 14 of the 771 player skills in our captures) gets its class's icon.
    fn family_icon(&self, skill: u32) -> Option<String> {
        // A class skill the names don't have, with an official icon: its base's.
        if let Some(file) = (skill >= PLAYER_SKILL_MIN).then(|| self.official_icons.get(&(skill - skill % 10_000))).flatten() {
            return Some(file.clone());
        }
        if (1000..PLAYER_SKILL_MIN).contains(&skill) {
            let file = format!("{}.png", skill / 1000);
            return self.family_icons.contains(&file).then_some(file);
        }
        let code = meter_core::classes::class_code_of_skill(skill)?;
        ["webp", "png"].iter().map(|ext| format!("class_{code}.{ext}")).find(|f| self.family_icons.contains(f))
    }

    /// Which skill's icon to show for `skill`, given the entry it resolved to.
    fn icon_key(&self, skill: u32, resolved: Option<(u32, &Entry)>) -> Option<u32> {
        match resolved {
            Some((key, e)) if e.icon.is_some() => Some(key),
            _ => self.family_icon(skill).map(|_| skill),
        }
    }

    /// A class icon (class_<code>.webp or .png) as a `data:` URL.
    /// A pet's portrait (`pet_<id>.png`, from `packet-lab pet-icons`).
    /// The pet map's data (`pet-map.json`): where each pet's mobs spawn, per map; as read.
    pub fn pet_map(&self) -> Option<serde_json::Value> {
        read_json(&self.dir.join(PET_MAP_FILE)).ok()
    }

    /// A pet map picture (`petmap_<key>.jpg`, or `.webp` for one kept whole), as a data URL.
    pub fn pet_map_image(&self, file: &str) -> Option<String> {
        file.starts_with("petmap_").then(|| self.data_url(file, MAX_PICTURE_BYTES)).flatten()
    }

    /// The map's gathering data (`gather-map.json`): where each material is, per map; as read.
    pub fn gather_map(&self) -> Option<serde_json::Value> {
        read_json(&self.dir.join(GATHER_MAP_FILE)).ok()
    }

    /// A material's icon (`gather_<icon>.png`, its `icon`), as a data URL.
    pub fn gather_icon(&self, file: &str) -> Option<String> {
        file.starts_with("gather_").then(|| self.icon_data_url(file)).flatten()
    }

    pub fn pet_icon(&self, pet: u32) -> Option<String> {
        self.icon_data_url(&format!("pet_{pet}.png"))
    }

    /// An item the Black Cloud Merchant sells: its icon (a pet's portrait for a pet).
    pub fn shop_icon(&self, item: u32) -> Option<String> {
        let info = self.shop_item(item)?;
        if let Some(url) = info.pet.and_then(|p| self.pet_icon(p)) {
            return Some(url);
        }
        self.icon_data_url(&format!("{}.png", info.icon.as_deref()?))
    }

    /// What the arcana window plans with (empty without its file).
    pub fn arcana(&self) -> Arc<crate::arcana::Book> {
        Arc::clone(&self.arcana)
    }

    /// An icon by its name (`<icon>.png` in the data folder, or `.webp` as the Arcana cards'
    /// are), as a data URL: letters, digits and underscores only.
    pub fn icon_named(&self, icon: &str) -> Option<String> {
        let plain = !icon.is_empty() && icon.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        plain.then(|| ["png", "webp"].iter().find_map(|ext| self.icon_data_url(&format!("{icon}.{ext}")))).flatten()
    }

    /// A piece of gear's icon (`<icon>.png`; packet-lab gear-icons).
    pub fn gear_icon(&self, item: u32) -> Option<String> {
        self.icon_data_url(&format!("{}.png", self.gear(item)?.icon.as_deref()?))
    }

    /// A material's, consumable's or currency's icon (`<icon>.png`, its name in items.json;
    /// packet-lab market-icons), by the same plain names as [`Self::icon_named`].
    pub fn item_icon(&self, item: u32) -> Option<String> {
        self.icon_named(self.items.items.get(&item)?.icon.as_deref()?)
    }

    /// Any item's icon, as the market window shows it: gear's, else the Black Cloud
    /// Merchant's (a pet's portrait, a skin's icon), else a material's, consumable's or
    /// currency's.
    pub fn market_icon(&self, item: u32) -> Option<String> {
        self.gear_icon(item).or_else(|| self.shop_icon(item)).or_else(|| self.item_icon(item))
    }

    pub fn class_icon(&self, code: u32) -> Option<String> {
        ["webp", "png"]
            .iter()
            .find_map(|ext| self.icon_data_url(&format!("class_{code}.{ext}")))
    }

    fn icon_data_url(&self, file: &str) -> Option<String> {
        self.data_url(file, MAX_ICON_BYTES)
    }

    fn data_url(&self, file: &str, max_bytes: u64) -> Option<String> {
        // Only plain file names inside the data folder.
        if file.contains(['/', '\\', ':']) || file.starts_with('.') {
            return None;
        }
        let mime = match Path::new(file).extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "png" => "image/png",
            "webp" => "image/webp",
            "jpg" | "jpeg" => "image/jpeg",
            _ => return None,
        };
        let path = self.dir.join(file);
        if fs::metadata(&path).ok()?.len() > max_bytes {
            return None;
        }
        Some(format!("data:{mime};base64,{}", base64(&fs::read(path).ok()?)))
    }

    /// The dungeon a map event is part of, by the game's name for the event: the dungeon
    /// lists' key it starts with (`BakronIsland_Normal_MapEvent` is Vakron Sky Island's),
    /// the longest when two do. Events the lists don't key (invasions, trials) have none.
    pub fn map_event_place(&self, event: &str) -> Option<&str> {
        self.dungeons
            .dungeons
            .iter()
            .filter(|(key, _)| event.strip_prefix(key.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('_')))
            .max_by_key(|(key, _)| key.len())
            .map(|(_, d)| d.name.as_str())
    }
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T> {
    let bytes = fs::read(path).with_context(|| format!("can't read {}", path.display()))?;
    serde_json::from_slice(&bytes).with_context(|| format!("{} is not valid", path.display()))
}

fn check_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.chars().count() > MAX_NAME_CHARS || name.chars().any(char::is_control) {
        bail!("names are up to {MAX_NAME_CHARS} characters, without line breaks");
    }
    Ok(name)
}

/// How well a name fits what was typed (both in small letters, `typed` its words with one
/// space between), the lowest first; none when it lacks a word typed. First whether it's a
/// bound item's ("... (Bound)": it can't be sold, so it comes after every other), then: 0 it
/// begins with the text, 1 a word in it does, 2 the text is inside a word, 3 it only has the
/// words, apart. A word begins at the start and after anything but a letter or a digit.
fn name_rank(name: &str, typed: &str) -> Option<(bool, u8)> {
    if !typed.split(' ').all(|word| name.contains(word)) {
        return None;
    }
    let how = if name.starts_with(typed) {
        0
    } else if name.match_indices(typed).any(|(at, _)| name[..at].chars().next_back().is_some_and(|c| !c.is_alphanumeric())) {
        1
    } else if name.contains(typed) {
        2
    } else {
        3
    };
    Some((name.trim_end().ends_with("(bound)"), how))
}

fn set_or_clear(map: &mut BTreeMap<u32, String>, id: u32, name: &str) {
    if name.is_empty() {
        map.remove(&id);
    } else {
        map.insert(id, name.to_string());
    }
}

fn base64(data: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The pictures in a data folder that stand for a family of skills: a mob family's
/// ("1604.png") and a class's ("class_18.webp"). Names in lower case, as they're asked for.
fn family_icons(dir: &Path) -> std::collections::HashSet<String> {
    let Ok(entries) = fs::read_dir(dir) else { return Default::default() };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| !t.is_dir()))
        .filter_map(|e| e.file_name().to_str().map(str::to_ascii_lowercase))
        .filter(|f| f.starts_with("class_") || f.starts_with(|c: char| c.is_ascii_digit()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let d = std::env::temp_dir().join(format!("glass-cannon-{tag}-{}-{nanos}-{n}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn view_with(target_type: Option<u32>, skills: &[u32]) -> EncounterView {
        serde_json::from_value(serde_json::json!({
            "active": true, "duration_s": 1.0, "total_damage": 0, "total_dps": 0.0,
            "target": "Mob 2400009", "target_id": 1, "target_type": target_type, "target_count": 1,
            "start_us": 0, "end_us": 0,
            "players": [{
                "id": 1, "name": "x", "is_self": true, "class_code": 18, "class_name": "Chanter",
                "damage": 0, "dps": 0.0, "share": 0.0, "hits": 0, "max_hit": 0,
                "skills": skills.iter().map(|s| serde_json::json!({
                    "skill": s, "name": null, "icon_key": null, "damage": 0, "hits": 0, "max": 0, "share": 0.0
                })).collect::<Vec<_>>()
            }]
        }))
        .unwrap()
    }

    #[test]
    fn the_targets_target_is_named_like_the_target() {
        let dir = temp_dir("tot");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        fs::write(dir.join(NPCS_FILE), r#"{ "npcs": { "2400009": { "name": "Hardened Drana", "boss": true } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let target = |attacking: &str, attacking_type: Option<u32>| meter_core::meter::TargetView {
            name: "Someone".into(),
            attacking: Some(attacking.into()),
            attacking_type,
            ..Default::default()
        };
        // A mob the data names; one it doesn't ("Unknown", not numbers); a player as they are.
        for (label, kind, shown) in [("Mob 2400009", Some(2_400_009), "Hardened Drana"), ("Mob 2965923", Some(2_965_923), UNNAMED), ("Elvida", None, "Elvida")] {
            let mut t = target(label, kind);
            d.annotate_target(&mut t);
            assert_eq!(t.attacking.as_deref(), Some(shown));
        }
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn base64_matches_known_values() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn unnamed_mobs_show_as_unknown_not_numbers() {
        assert!(is_stand_in("Mob 2965923") && is_stand_in("#18366"));
        assert!(!is_stand_in("Mob") && !is_stand_in("#") && !is_stand_in("Mob Boss") && !is_stand_in("Elvida"));
        let dir = temp_dir("unnamed");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // A type no list names: "Unknown", its type still in the view for the tooltip.
        let mut v = view_with(Some(2_965_923), &[]);
        d.annotate_view(&mut v);
        assert_eq!((v.target.as_deref(), v.target_type), (Some(UNNAMED), Some(2_965_923)));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn items_are_named_and_found_by_name() {
        let dir = temp_dir("items");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        fs::write(dir.join(ITEMS_FILE), r#"{ "items": { "930100003": { "name": "Abyss Points", "currency": true }, "930100001": { "name": "Kina (Bound)" }, "930100031": { "name": "Kina" }, "510000001": { "name": "Refining Stone", "grade": "Unique" } } }"#).unwrap();
        fs::write(dir.join(GEAR_FILE), r#"{ "gear": { "110120003": { "name": "Kinah Collector's Blade", "grade": "Epic" } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        assert_eq!(d.item_name(930100003), ("Abyss Points".to_string(), None));
        assert_eq!(d.item_name(510000001), ("Refining Stone".to_string(), Some("Unique".to_string())));
        // Gear is named by its own list; anything else by its number.
        assert_eq!(d.item_name(110120003).0, "Kinah Collector's Blade");
        assert_eq!(d.item_name(7), ("Item 7".to_string(), None));
        // By name, any case: those that begin with it first, then by name.
        let names = |q: &str| d.find_items(q, 10).into_iter().map(|(_, n, _)| n).collect::<Vec<_>>();
        assert_eq!(names("KIN"), ["Kina", "Kina (Bound)", "Kinah Collector's Blade"]);
        assert_eq!(names("stone"), ["Refining Stone"]);
        assert_eq!(d.find_items("kin", 2).len(), 2);
        assert!(names("k").is_empty() && names("  ").is_empty() && names("zzz").is_empty());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_market_finds_items_gear_and_shop_items_by_name_or_id() {
        let dir = temp_dir("market-items");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        fs::write(dir.join(ITEMS_FILE), r#"{ "items": { "610610013": { "name": "Odyle" }, "930100031": { "name": "Kina", "currency": true }, "610511014": { "name": "Wrathful Will", "grade": "Unique" }, "503700005": { "name": "Weapon Skin Chest: Eternal Sun" } } }"#).unwrap();
        fs::write(dir.join(GEAR_FILE), r#"{ "gear": { "110120003": { "name": "Ludra's Blade", "grade": "Unique", "level": 102 }, "110120014": { "name": "Ludra's Blade", "grade": "Unique", "level": 102 }, "110120020": { "name": "Ludra's Blade", "grade": "Epic", "level": 95 } } }"#).unwrap();
        fs::write(dir.join(SHOP_ITEMS_FILE), r#"{ "items": { "503700005": { "kind": "skin chest", "name": "Not this name" }, "200000001": { "kind": "skin", "name": "Odyle Robe", "slot": "chest", "grade": "Epic" } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let ids = |q: &str| d.find_market_items(q, 10).into_iter().map(|f| f.item).collect::<Vec<_>>();
        // By name: those that begin with it first, then by name and ID; every list.
        assert_eq!(ids("ODYLE"), [610610013, 200000001]);
        // Gear of one name: each piece, told apart by grade and level (and its ID).
        let blades = d.find_market_items("blade", 10);
        assert_eq!(blades.iter().map(|f| (f.item, f.grade.as_deref(), f.level)).collect::<Vec<_>>(), [(110120003, Some("Unique"), Some(102)), (110120014, Some("Unique"), Some(102)), (110120020, Some("Epic"), Some(95))]);
        assert!(blades.iter().all(|f| f.kind == "gear"));
        // By ID: the one with it, then (four digits or more) those it begins.
        assert_eq!(ids("610610013"), [610610013]);
        assert_eq!(ids("1101200"), [110120003, 110120014, 110120020]);
        assert!(ids("61").is_empty() && ids("x").is_empty() && ids("  ").is_empty());
        // What each is: a currency, a shop item's kind over "item", its name from the items.
        let kina = d.market_item(930100031).unwrap();
        assert_eq!((kina.kind.as_str(), kina.grade), ("currency", None));
        let chest = d.market_item(503700005).unwrap();
        assert_eq!((chest.name.as_str(), chest.kind.as_str()), ("Weapon Skin Chest: Eternal Sun", "skin chest"));
        let robe = d.market_item(200000001).unwrap();
        assert_eq!((robe.kind.as_str(), robe.slot.as_deref(), robe.grade.as_deref()), ("skin", Some("chest"), Some("Epic")));
        assert_eq!(d.market_item(7), None);
        assert_eq!(d.find_market_items("o", 1).len(), 0);
        assert_eq!(d.find_market_items("od", 1).len(), 1);
        fs::remove_dir_all(dir).ok();
    }

    /// Item data with these materials (made up), and nothing else.
    fn with_items(tag: &str, items: &[(u32, &str)]) -> GameData {
        let dir = temp_dir(tag);
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        let named: BTreeMap<String, serde_json::Value> = items.iter().map(|(id, name)| (id.to_string(), serde_json::json!({ "name": name }))).collect();
        fs::write(dir.join(ITEMS_FILE), serde_json::json!({ "items": named }).to_string()).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        fs::remove_dir_all(dir).ok();
        d
    }

    #[test]
    fn a_suggestion_is_not_lost_behind_many_bound_names() {
        // 70 made-up names that are bound, each of two items, and one that isn't, last by
        // name and by ID: the list of the first 60 items hasn't got it, the suggestions do.
        let bound: Vec<(u32, String)> = (0..140).map(|n| (100_000_000 + n, format!("Ticket {:02} (Bound)", n / 2))).collect();
        let mut items: Vec<(u32, &str)> = bound.iter().map(|(id, name)| (*id, name.as_str())).collect();
        items.push((900_000_001, "Zz Made-up Ticket"));
        let d = with_items("suggest-bound", &items);
        assert!(!d.find_market_items("ticket", 60).iter().any(|f| f.item == 900_000_001), "the fault this is for");
        let said = d.suggest_market_items("ticket", 12);
        assert_eq!(said[0].item, 900_000_001);
        // 12 different names, each with all its items, by ID.
        let names: Vec<&str> = said.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names.len(), 1 + 11 * 2);
        assert_eq!(names.iter().collect::<std::collections::HashSet<_>>().len(), 12);
        assert_eq!((said[1].item, said[2].item, names[1], names[2]), (100_000_000, 100_000_001, "Ticket 00 (Bound)", "Ticket 00 (Bound)"));
        // The search itself is as it was: its first items by name, that begin with it.
        assert_eq!(d.find_market_items("ticket", 60).iter().map(|f| f.item).collect::<Vec<_>>(), (100_000_000..100_000_060).collect::<Vec<_>>());
    }

    #[test]
    fn suggestions_hold_every_word_and_come_in_their_order() {
        let d = with_items(
            "suggest-order",
            &[
                (100_000_001, "Leaf Blade of Gold"),
                (100_000_002, "Golden Leaf"),
                (100_000_003, "Cleaf Dust"),
                (100_000_004, "Old-Leaf Tea"),
                (100_000_005, "Leaf (Bound)"),
                (100_000_006, "A Leaf"),
                (100_000_007, "leaf blade of gold"),
                (100_000_008, "Pebble"),
                (100_000_009, "Leaf2 Gold"),
            ],
        );
        let ids = |q: &str, names| d.suggest_market_items(q, names).iter().map(|f| f.item - 100_000_000).collect::<Vec<_>>();
        // Begins with it (one name, two items, whatever its letters' size), then a word does
        // (after a space or a hyphen), then inside a word; the bound one last though it begins
        // with it.
        assert_eq!(ids("LEAF", 12), [1, 7, 9, 6, 2, 4, 3, 5]);
        // The limit counts names, never items.
        assert_eq!(ids("leaf", 1), [1, 7]);
        assert_eq!(ids("leaf", 2), [1, 7, 9]);
        assert!(ids("leaf", 0).is_empty());
        // Every word, in either order: together first, then only apart.
        assert_eq!(ids("  leaf   gold ", 12), [2, 1, 7, 9]);
        assert_eq!(ids("golden leaf", 12), [2]);
        assert_eq!(ids("gold leaf", 12), [2, 1, 7, 9]);
        assert_eq!(ids("leaf pebble", 12), [] as [u32; 0]);
        // One letter, none, only spaces: nothing.
        assert!(ids("l", 12).is_empty() && ids("", 12).is_empty() && ids("   ", 12).is_empty());
        // The four ranks, and bound after them all.
        assert_eq!(["leaf tea", "old-leaf tea", "cleaf tea", "tea leaf"].map(|n| name_rank(n, "leaf tea")), [Some((false, 0)), Some((false, 1)), Some((false, 2)), Some((false, 3))]);
        assert_eq!((name_rank("leaf (bound)", "leaf"), name_rank("leaf", "leaf tea")), (Some((true, 0)), None));
        assert_eq!(name_rank("cleaf leaf", "leaf"), Some((false, 1)), "the best place counts");
    }

    #[test]
    fn digits_suggest_by_id_as_the_search_does_and_by_name() {
        let d = with_items("suggest-digits", &[(110_120_003, "Blade"), (110_120_014, "Blade"), (110_120_020, "Club"), (200_000_001, "Box 1101 (Bound)"), (200_000_002, "Chest 1101"), (200_000_003, "Chest 1101"), (200_000_004, "Zither 1101")]);
        let ids = |q: &str, names| d.suggest_market_items(q, names).iter().map(|f| f.item).collect::<Vec<_>>();
        assert_eq!(ids("110120003", 12), [110_120_003]);
        // Those it begins, each one of the count though two share a name; then by name, those
        // of one name as one.
        assert_eq!(ids("1101", 12), [110_120_003, 110_120_014, 110_120_020, 200_000_002, 200_000_003, 200_000_004, 200_000_001]);
        assert_eq!(ids("1101", 2), [110_120_003, 110_120_014]);
        assert_eq!(ids("1101", 4), [110_120_003, 110_120_014, 110_120_020, 200_000_002, 200_000_003]);
        // Under four digits only names; under two, nothing.
        assert_eq!(ids("110", 12), [200_000_002, 200_000_003, 200_000_004, 200_000_001]);
        assert!(ids("1", 12).is_empty());
    }

    #[test]
    fn the_shipped_items_suggest_more_than_bound_tickets() {
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let said = d.suggest_market_items("ticket", 12);
        let names: std::collections::HashSet<&str> = said.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names.len(), 12);
        let sellable = |list: &[MarketFind]| list.iter().filter(|f| !f.name.ends_with("(Bound)")).count();
        assert!(sellable(&said) >= 1, "{names:?}");
        assert_eq!(sellable(&d.find_market_items("ticket", 60)), 0, "the fault this is for");
    }

    #[test]
    fn npc_names_fill_in_what_the_mob_lists_dont_name() {
        let dir = temp_dir("npc-names");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        fs::write(dir.join(NPCS_FILE), r#"{ "npcs": { "2400009": { "name": "Hardened Drana", "boss": true } } }"#).unwrap();
        fs::write(dir.join(NPC_NAMES_FILE), r#"{ "npcs": { "2950865": "Elvida", "2400009": "Not this" } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        assert_eq!(d.npc(2_950_865), Some(("Elvida".to_string(), false)));
        // A mob's own name stays, and it's still a boss.
        assert_eq!(d.npc(2_400_009), Some(("Hardened Drana".to_string(), true)));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn boss_skills_take_the_games_names() {
        let dir = temp_dir("boss-skills");
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": { "11100000": { "name": "Ruinous Blow" }, "1801900": { "name": "Attack", "icon": "1801.png" },
                 "1801840": { "name": "Attack" }, "1218170": { "name": "Claw Swipe" }, "1803010": { "name": "Purple Bolt" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(BOSS_SKILLS_FILE),
            r#"{ "skills": { "1801969": "Abyssal Gaze", "1801840": "Smash", "1218170": "Rake", "1803010": "Ludra's Trial",
                             "11100000": "Not this" } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // Ketu's gaze (as seen 2026-11-07): not in the skill data, named now, with its base skill's icon.
        assert_eq!(d.boss_skill_name(1_801_969).as_deref(), Some("Abyssal Gaze"));
        assert_eq!(d.skill_meta(1_801_969).1, Some(1_801_969));
        assert_eq!(d.boss_skill_name(1_801_840).as_deref(), Some("Smash"));
        // Where the skill data had another name, the game's (NCSOFT's notes say "Ludra's Trial").
        assert_eq!(d.boss_skill_name(1_218_170).as_deref(), Some("Rake"));
        assert_eq!(d.boss_skill_name(1_803_010).as_deref(), Some("Ludra's Trial"));
        // Player skills are never renamed.
        assert_eq!(d.skill_meta(11_100_000).0.as_deref(), Some("Ruinous Blow"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_boss_skill_is_never_named_after_its_neighbour() {
        let dir = temp_dir("boss-neighbours");
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": { "1802500": { "name": "Shatter Ground", "icon": "1802.png" }, "1803000": { "name": "Supply Eldritch Energy" },
                 "11100000": { "name": "Ruinous Blow" } } }"#,
        )
        .unwrap();
        fs::write(dir.join("1802.png"), b"png").unwrap();
        fs::write(
            dir.join(MECHANICS_FILE),
            r#"{ "labels": { "1803200": "raid-wide blast", "1802500": "not this: the game names it" } }"#,
        )
        .unwrap();
        let mut d = GameData::load_first(vec![dir.clone()]);
        // The Fusion Reactor's casts and Eternal Ludra's (2026-11-13): none in the data. They
        // were "Shatter Ground" and "Supply Eldritch Energy", after 1802500 and 1803000.
        for skill in [1_802_510, 1_802_555, 1_802_580, 1_803_050, 1_803_080] {
            assert_eq!((d.skill_meta(skill).0, d.boss_skill_name(skill)), (None, None), "{skill}");
        }
        // They still get their family's icon.
        assert!(d.skill_icon(1_802_510).is_some());
        // The ones the data does name keep their names; a player skill's variant its base's.
        assert_eq!(d.boss_skill_name(1_802_500).as_deref(), Some("Shatter Ground"));
        assert_eq!(d.skill_meta(11_100_048).0.as_deref(), Some("Ruinous Blow"));
        // A move the game doesn't name takes our label, until you name it yourself.
        assert_eq!(d.boss_skill_name(1_803_200).as_deref(), Some("raid-wide blast"));
        assert_eq!(d.skill_meta(1_803_200).0, None, "a label is for the boss's casts only");
        // A hit taken is called as its cast is: its damage comes under the cast's ID plus a
        // few. One with no cast named has no name (never the bare "Attack").
        assert_eq!(d.move_name(1_803_204).as_deref(), Some("raid-wide blast"));
        assert_eq!((d.move_name(1_803_055), d.move_name(1_803_210)), (None, None));
        assert_eq!(d.move_name(11_100_048).as_deref(), Some("Ruinous Blow"));
        d.names_path = Some(dir.join("names.json"));
        let before = d.times_read();
        d.rename_skill(1_803_200, "Big Boom").unwrap();
        assert_eq!(d.boss_skill_name(1_803_200).as_deref(), Some("Big Boom"));
        assert!(d.times_read() > before, "what's shown of a fight goes by it");
        // Your names taken off the boss skills: the label again; a player's skill keeps yours.
        d.rename_skill(11_100_000, "My Blow").unwrap();
        let before = d.times_read();
        assert_eq!(d.clear_boss_skill_renames().unwrap(), 1);
        assert!(d.times_read() > before);
        assert_eq!(d.boss_skill_name(1_803_200).as_deref(), Some("raid-wide blast"));
        assert_eq!(d.skill_meta(11_100_000).0.as_deref(), Some("My Blow"));
        assert!(d.boss_skill_renames().is_empty());
        assert_eq!(d.clear_boss_skill_renames().unwrap(), 0);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn annotates_skills_target_and_boss() {
        let dir = temp_dir("annotate");
        fs::write(dir.join("1110.png"), b"png").unwrap();
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": { "11100000": { "name": "Ruinous Blow", "icon": "1110.png" } } }"#,
        )
        .unwrap();
        fs::write(dir.join(NPCS_FILE), r#"{ "npcs": { "2400009": { "name": "Hardened Drana", "boss": true } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let mut v = view_with(Some(2_400_009), &[11_100_048, 3_000_021]);
        d.annotate_view(&mut v);
        // The variant's row is its skill's.
        let row = |id: u32| v.players[0].skills.iter().find(|s| s.skill == id).unwrap();
        assert_eq!(row(11_100_000).name.as_deref(), Some("Ruinous Blow"));
        assert_eq!(row(11_100_000).icon_key, Some(11_100_000));
        assert_eq!(row(3_000_021).name, None);
        assert_eq!(v.target.as_deref(), Some("Hardened Drana"));
        assert!(v.target_boss);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_saved_fight_shows_one_row_per_skill() {
        let dir = temp_dir("one-row");
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": {
                "12240000": { "name": "Judgment" }, "12243450": { "name": "Judgment" },
                "11010000": { "name": "Rending Blow" }, "11010047": { "name": "Smashing Blow" }
            } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // Saved before rows went by skill: Judgment 3·4·5, its extra hit, and Smashing Blow.
        let mut v = view_with(None, &[12_243_450, 12_240_347, 11_010_047]);
        for (s, (damage, casts)) in v.players[0].skills.iter_mut().zip([(5000, 2), (2000, 2), (900, 1)]) {
            (s.damage, s.hits, s.min, s.max, s.share) = (damage, casts, damage / 4, damage / 2, damage as f64 / 7900.0);
            s.outcomes.casts = casts;
        }
        d.annotate_view(&mut v);
        let rows: Vec<(u32, Option<&str>, u64, u64, u64)> = v.players[0]
            .skills
            .iter()
            .map(|s| (s.skill, s.name.as_deref(), s.damage, s.hits, s.outcomes.casts))
            .collect();
        assert_eq!(
            rows,
            [(12_240_000, Some("Judgment"), 7000, 4, 2), (11_010_047, Some("Smashing Blow"), 900, 1, 1)]
        );
        let judgment = &v.players[0].skills[0];
        assert_eq!((judgment.min, judgment.max), (500, 2500));
        assert!((judgment.share - 7000.0 / 7900.0).abs() < 1e-9);
        // Again: rows already by skill stay as they are.
        let before = v.players[0].skills.clone();
        d.annotate_view(&mut v);
        assert_eq!(v.players[0].skills, before);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn theostones_and_effects_are_named_from_the_data() {
        let dir = temp_dir("effects");
        fs::write(dir.join("3001.png"), b"png").unwrap();
        fs::write(dir.join("ICON_Abnormal_HpHealUp.png"), b"png").unwrap();
        fs::write(
            dir.join(EFFECTS_FILE),
            r#"{ "icons": { "181200101": "ICON_Abnormal_HpHealUp.png", "190900011": "ICON_Abnormal_HpHealUp.png", "16043901": "ICON_Abnormal_HpHealUp.png",
                            "183300071": "ICON_Not_There.png", "5": "../up.png", "12000001": "ICON_Abnormal_HpHealUp.png" },
                 "names": { "12000001": "Stun", "183300072": "Dark Mark", "190900011": "Not this", "16043901": "Metastasis", "231": " " },
                 "descriptions": { "183300072": "Takes more damage", "231": "" } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": {
                "30010151": { "name": "Theostone: Santras's Secret", "icon": "3001.png" },
                "12000001": { "name": "Basic Attack" },
                "12000009": { "name": "Glide" },
                "1801400": { "name": "Attack" },
                "1811011": { "name": "Rain" },
                "18330000": { "name": "Marchutan's Wrath" },
                "18120010": { "name": "Recuperation" },
                "19090000": { "name": "Ground Smash" },
                "190900001": { "name": "Martial Spirit" },
                "190900011": { "name": "Own picture", "icon": "3001.png" }
            } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // A buff the game calls something else than its skill (scripts/skill-names.json):
        // the buff's own name, and no icon of its own (an action bar takes its skill's).
        // Its skill, and that skill's other effects, are as they were.
        assert_eq!(d.effect_meta(190_900_001), (Some("Martial Spirit".to_string()), None));
        assert_eq!(d.skill_meta(19_090_001).0.as_deref(), Some("Ground Smash"));
        assert_eq!(d.effect_meta(190_900_021).0.as_deref(), Some("Ground Smash"));
        // One with a picture of its own (the game shows Martial Spirit with another than
        // Ground Smash's): its own, asked for by the effect's ID.
        assert_eq!(d.effect_meta(190_900_011), (Some("Own picture".to_string()), Some(190_900_011)));
        assert!(d.skill_icon(190_900_011).is_some());
        // The game's own icons for effects (effects.json): the effect's, by a marked
        // key, over its skill's; one named with an icon of its own keeps that; an effect
        // nobody names still has its picture; one whose file isn't there is as before.
        assert_eq!(d.effect_meta(181_200_101), (Some("Recuperation".to_string()), Some(EFFECT_ICON | 181_200_101)));
        assert!(d.skill_icon(EFFECT_ICON | 181_200_101).is_some_and(|url| url.starts_with("data:image/png")));
        assert_eq!(d.effect_meta(190_900_011).1, Some(190_900_011));
        assert_eq!(d.effect_meta(16_043_901).1, Some(EFFECT_ICON | 16_043_901));
        assert_eq!(d.effect_meta(183_300_071), (Some("Marchutan's Wrath".to_string()), None));
        assert_eq!(d.skill_icon(EFFECT_ICON | 183_300_071), None);
        // A skill with an effect's number isn't given the effect's icon.
        assert_eq!(d.skill_icon(16_043_901), None);
        // What the game calls a buff or debuff, over its skill's name; a name this very
        // effect has in the names (yours, ours) stays; an effect only the game names has
        // its name; an empty one is no name.
        assert_eq!(d.effect_meta(183_300_072).0.as_deref(), Some("Dark Mark"));
        assert_eq!(d.effect_meta(183_300_071).0.as_deref(), Some("Marchutan's Wrath"));
        assert_eq!(d.effect_meta(190_900_011).0.as_deref(), Some("Own picture"));
        assert_eq!(d.effect_meta(16_043_901).0.as_deref(), Some("Metastasis"));
        assert_eq!(d.effect_meta(231), (None, None));
        // A skill that only has the same number isn't the effect; the name you give it is.
        assert_eq!(d.effect_meta(12_000_001), (Some("Stun".to_string()), Some(EFFECT_ICON | 12_000_001)));
        assert_eq!(d.effect_name(12_000_001), Some(("Stun".to_string(), false)));
        assert_eq!(d.effect_own_name(12_000_001).as_deref(), Some("Stun"));
        assert_eq!(d.skill_meta(12_000_001).0.as_deref(), Some("Basic Attack"));
        let mut mine = GameData::load(vec![dir.clone()], Some(dir.join("names.json")));
        mine.rename_skill(12_000_001, "Bonk").unwrap();
        assert_eq!((mine.effect_meta(12_000_001).0, mine.effect_name(12_000_001)), (Some("Bonk".to_string()), Some(("Bonk".to_string(), true))));
        // With no name of the game's for the effect, the entry is all there is to go by.
        assert_eq!(d.effect_meta(12_000_009).0.as_deref(), Some("Glide"));
        // A mob skill's bare "Attack" names the skill, but tells nobody which effect it is,
        // unless you called it that.
        assert_eq!((d.effect_meta(18_014_001).0.as_deref(), d.effect_label(18_014_001)), (Some("Attack"), None));
        assert_eq!(d.effect_label(18_110_111).as_deref(), Some("Rain"));
        assert_eq!((d.effect_label(12_000_001).as_deref(), d.effect_label(181_200_101).as_deref()), (Some("Stun"), Some("Recuperation")));
        mine.rename_skill(18_014_001, "Attack").unwrap();
        assert_eq!(mine.effect_label(18_014_001).as_deref(), Some("Attack"));
        // What it does, where the game says.
        assert_eq!(d.effect_desc(183_300_072).as_deref(), Some("Takes more damage"));
        assert_eq!((d.effect_desc(183_300_071), d.effect_desc(231)), (None, None));
        let theostone = (Some("Theostone: Santras's Secret".to_string()), Some(30_010_151));
        // From our captures: skill 3001015 applies effect 30010151.
        assert_eq!(d.skill_meta(3_001_015), theostone);
        assert_eq!(d.effect_meta(30_010_151), theostone);
        // Effects without a skill: the effect ID less its last digit is the skill.
        assert_eq!(d.effect_meta(183_300_071).0.as_deref(), Some("Marchutan's Wrath"));
        assert_eq!(d.effect_meta(181_200_101).0.as_deref(), Some("Recuperation"));
        // System effects have short IDs and no name.
        assert_eq!(d.effect_meta(231), (None, None));
        // Only Theostone-range skills get the extra digit.
        assert_eq!(d.skill_meta(1_833_000), (None, None));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn official_skill_icons_come_first() {
        let dir = temp_dir("official-icons");
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": {
                "18010000": { "name": "Onslaught", "icon": "1801.png" },
                "18010340": { "name": "Onslaught", "icon": "1801.png" },
                "1801900": { "name": "Attack", "icon": "1801.png" },
                "18020000": { "name": "Wind Spear", "icon": "1802.png" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(SKILL_ICONS_FILE),
            r#"{ "icons": { "18010000": "ICON_CH_SKILL_001.png", "18020000": "ICON_CH_SKILL_002.png", "18030000": "ICON_CH_SKILL_003.png", "1801900": "Mob.png" } }"#,
        )
        .unwrap();
        for f in ["1801.png", "1802.png", "ICON_CH_SKILL_001.png", "ICON_CH_SKILL_003.png", "Mob.png"] {
            fs::write(dir.join(f), b"png").unwrap();
        }
        let d = GameData::load_first(vec![dir.clone()]);
        let icon = |id: u32| d.skills.skills.get(&id).and_then(|e| e.icon.clone());
        // A class skill and its variants: the official icon.
        assert_eq!((icon(18_010_000), icon(18_010_340)), (Some("ICON_CH_SKILL_001.png".into()), Some("ICON_CH_SKILL_001.png".into())));
        // A mob's skill sharing the old file keeps it (official icons are class skills').
        assert_eq!(icon(1_801_900).as_deref(), Some("1801.png"));
        // An official icon that isn't there: the old one stays.
        assert_eq!(icon(18_020_000).as_deref(), Some("1802.png"));
        // A class skill the names don't have: its official icon all the same.
        assert_eq!(d.skill_meta(18_030_120).1, Some(18_030_120));
        assert!(d.skill_icon(18_030_120).is_some());
        assert_eq!(d.family_icon(18_030_120).as_deref(), Some("ICON_CH_SKILL_003.png"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn naming_a_skill_never_asks_the_disk() {
        let dir = temp_dir("family-icons");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "1604380": { "name": "Attack" }, "1604390": { "name": "Surging Thorn", "icon": "1604.png" } } }"#).unwrap();
        for f in ["1604.png", "class_18.webp", "CLASS_11.PNG"] {
            fs::write(dir.join(f), b"png").unwrap();
        }
        fs::create_dir(dir.join("1605.png")).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // The folder gone: what was in it is still known, so nothing below looks there.
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(d.skill_meta(1_604_420), (None, Some(1_604_420)));
        assert_eq!(d.skill_meta(1_604_390), (Some("Surging Thorn".into()), Some(1_604_390)));
        // Class skills the data doesn't have: their class's, whatever case it's written in.
        assert_eq!((d.family_icon(18_990_000).as_deref(), d.family_icon(11_990_000).as_deref()), (Some("class_18.webp"), Some("class_11.png")));
        assert_eq!(d.family_icon(12_990_000), None);
        // A family with no picture (a folder of that name isn't one).
        assert_eq!((d.skill_meta(1_605_616), d.skill_meta(1_606_000)), ((None, None), (None, None)));
        // Boss casts are named as ever: "Attack" says nothing, unnamed is unnamed.
        assert_eq!([1_604_390, 1_604_380, 1_604_420].map(|s| d.boss_skill_name(s)), [Some("Surging Thorn".into()), None, None]);
    }

    #[test]
    fn consumables_get_their_icons() {
        let dir = temp_dir("item-icons");
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": { "2210105": { "name": "Courage Scroll" }, "18010000": { "name": "Onslaught", "icon": "1801.png" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(ITEM_ICONS_FILE),
            r#"{ "icons": { "2210105": "Scroll.png", "18010000": "Other.png", "1": "Nothing.png" } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // A scroll's buff: the effect is the skill and one more digit.
        assert_eq!(d.effect_meta(22_101_051), (Some("Courage Scroll".to_string()), Some(2_210_105)));
        assert_eq!(d.skills.skills[&2_210_105].icon.as_deref(), Some("Scroll.png"));
        // A skill that has an icon keeps it.
        assert_eq!(d.skills.skills[&18_010_000].icon.as_deref(), Some("1801.png"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn class_skills_without_an_icon_get_their_classs() {
        let dir = temp_dir("class-icons");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "18000100": { "name": "Dodge" } } }"#).unwrap();
        fs::write(dir.join("class_18.webp"), b"RIFF").unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        assert_eq!(d.skill_meta(18_000_100).1, Some(18_000_100));
        assert!(d.skill_icon(18_000_100).is_some_and(|u| u.starts_with("data:image/webp;base64,")));
        // No icon for a class we have none for.
        assert!(d.skill_icon(17_000_100).is_none());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn dungeon_mobs_know_where_they_are() {
        let dir = temp_dir("dungeons");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join(DUNGEONS_FILE),
            r#"{ "dungeons": { "DeusCenter": { "name": "Deus Research Base", "type": "Transcendence" } },
                 "mobs": { "2340601": { "dungeon": "DeusCenter", "mode": "Stage 2" }, "1": { "dungeon": "Gone" } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let place = DungeonPlace { id: "DeusCenter", name: "Deus Research Base", kind: Some("Transcendence"), mode: Some("Stage 2") };
        assert_eq!(d.dungeon(2_340_601), Some(place));
        assert_eq!(d.dungeon(2_400_010), None);
        assert_eq!(d.dungeon(1), None, "a mob in a dungeon the file doesn't list");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_mob_the_scrape_missed_is_where_its_block_is_and_the_hand_kept_places_count() {
        let dir = temp_dir("blocks");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join(DUNGEONS_FILE),
            r#"{ "dungeons": { "BakronIsland": { "name": "Vakron Sky Island", "type": "Expedition" },
                               "DeusCenter": { "name": "Deus Research Base", "type": "Transcendence" } },
                 "mobs": { "2320810": { "dungeon": "BakronIsland", "mode": "Conquest [Hard]" },
                           "2320811": { "dungeon": "BakronIsland", "mode": "Conquest [Hard]" },
                           "2340601": { "dungeon": "DeusCenter", "mode": "Stage 2" },
                           "2340602": { "dungeon": "DeusCenter", "mode": "Ordeal" },
                           "2350601": { "dungeon": "DeusCenter", "mode": "Ordeal" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(PLACES_FILE),
            r#"{ "dungeons": { "Sealed_ChillyHideout": { "name": "Chilly Hideout", "type": "Sealed Dungeon" },
                               "BakronIsland": { "name": "Not this", "type": "Nothing" } },
                 "mobs": { "2700914": { "dungeon": "Sealed_ChillyHideout" },
                           "2700916": { "dungeon": "Sealed_ChillyHideout" },
                           "2320810": { "dungeon": "Sealed_ChillyHideout" } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let vakron = DungeonPlace { id: "BakronIsland", name: "Vakron Sky Island", kind: Some("Expedition"), mode: Some("Conquest [Hard]") };
        assert_eq!(d.dungeon(2_320_812), Some(vakron.clone()), "missing, among two of the island's");
        assert_eq!(d.dungeon(2_320_810), Some(vakron), "the scrape's own word stays");
        assert_eq!(d.dungeon(2_340_603), None, "its block is in two modes");
        assert_eq!(d.dungeon(2_350_602), None, "one is too few to go by");
        let sealed = DungeonPlace { id: "Sealed_ChillyHideout", name: "Chilly Hideout", kind: Some("Sealed Dungeon"), mode: None };
        assert_eq!(d.dungeon(2_700_914), Some(sealed));
        assert_eq!(d.dungeon(2_700_915), None, "hand-kept bosses don't make a block");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_shipped_files_place_the_raids_hard_mode() {
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let raid = |mode| DungeonPlace { id: "ReforgedAbyss", name: "Abyssal Forge: Ludra", kind: Some("Sanctuary"), mode: Some(mode) };
        for mob in 2_300_277..=2_300_290 {
            assert_eq!(d.dungeon(mob), Some(raid("Conquest [Hard]")), "{mob}");
        }
        assert_eq!(d.dungeon(2_301_014), Some(raid("Conquest")));
        // Its neighbours are another dungeon's.
        for mob in [2_300_276, 2_300_299] {
            assert_eq!(d.dungeon(mob).map(|p| p.name), Some("Mirror of Scarlet Desire"), "{mob}");
        }
        // Every mob placed or put right by hand names a dungeon one of the two files has.
        let places: DungeonFile = read_json(&PathBuf::from("../../gamedata").join(PLACES_FILE)).unwrap();
        for (mob, m) in places.mobs.iter().chain(&places.corrections.mobs) {
            assert!(d.place_name(&m.dungeon).is_some(), "{mob}: {}", m.dungeon);
        }
    }

    #[test]
    fn the_shipped_files_put_right_what_the_scrape_has_wrong() {
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let at = |mob| d.dungeon(mob).map(|p| (p.id, p.mode.unwrap_or_default()));
        // Dying Dramata's Nest: its hard mode's mobs, which the scrape has as the normal one's.
        let hard: Vec<u32> = [2_300_146, 2_300_147].into_iter().chain(2_300_149..=2_300_160).collect();
        for mob in &hard {
            assert_eq!(at(*mob), Some(("DeadDramataNest", "Conquest [Hard]")), "{mob}");
        }
        // The normal one's are as they were, and the two among the hard ones' numbers that
        // belong to the Mirror of Scarlet Desire.
        assert_eq!(at(2_310_507), Some(("DeadDramataNest", "Conquest")));
        assert_eq!(at(2_300_507), Some(("DeadDramataNest", "Conquest")));
        for mob in [2_300_148, 2_300_161] {
            assert_eq!(d.dungeon(mob).map(|p| p.name), Some("Mirror of Scarlet Desire"), "{mob}");
        }
        // The Submerged Life Temple: one stage of it.
        for mob in 2_300_015..=2_300_029 {
            assert_eq!(at(mob), Some(("SunkenTemple", "Stage 2")), "{mob}");
        }
        for mob in [2_300_014, 2_300_030, 2_301_501] {
            assert_eq!(at(mob), Some(("SunkenTemple", "Ordeal")), "{mob}");
        }
        // Nothing else is put right, and each is a mob the scrape has in that dungeon.
        let dir = PathBuf::from("../../gamedata");
        let places: DungeonFile = read_json(&dir.join(PLACES_FILE)).unwrap();
        let scrape: DungeonFile = read_json(&dir.join(DUNGEONS_FILE)).unwrap();
        assert_eq!(places.corrections.mobs.len(), hard.len() + 15);
        for (mob, m) in &places.corrections.mobs {
            let was = &scrape.mobs[mob];
            assert!(was.dungeon == m.dungeon && was.mode != m.mode, "{mob}");
        }
    }

    #[test]
    fn the_shipped_maps_are_dungeons_the_lists_have() {
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        assert_eq!(d.maps.maps.len(), 18);
        for (map, m) in &d.maps.maps {
            let place = d.place_of(None, Some(*map), None).unwrap_or_else(|| panic!("{map}: no dungeon {}", m.dungeon));
            assert!(*map >= meter_core::dungeon::FIRST_DUNGEON_MAP && place.mode.is_some(), "{map}");
            // A mode the app shows today: a level's.
            assert!(["Easy", "Normal", "Hard", "G_03", "G_09"].iter().any(|l| level_mode(l) == place.mode), "{map}: {:?}", place.mode);
        }
        for (name, key) in &d.maps.aliases {
            assert!(d.place_name(key).is_some() && d.place_name(name).is_none(), "{name}: {key}");
        }
        let at = |event, map, mob| d.place_of(event, map, mob).map(|p| (p.id, p.mode.unwrap_or_default()));
        // The Nest by its two maps, whatever the mob.
        assert_eq!(at(None, Some(610_044), None), Some(("DeadDramataNest", "Conquest [Hard]")));
        assert_eq!(at(None, Some(600_042), Some(1)), Some(("DeadDramataNest", "Conquest")));
        // Horn Den, which the game calls something else, and writes its own way.
        assert_eq!(at(Some("FierceHornCave_Hard_Mapevent"), None, None), Some(("HornCave", "Conquest [Hard]")));
        // Ludra's hard mode on mobs no list has.
        assert_eq!(at(Some("ReforgedAbyss_Hard_Ketu_MapEvent"), None, Some(9_999_999)), Some(("ReforgedAbyss", "Conquest [Hard]")));
        // A stage nobody has proven reads as it did: by the mob.
        assert_eq!(at(Some("DeusCenter_G_01_MapEvent"), None, Some(2_320_601)), Some(("DeusCenter", "Stage 1")));
        assert_eq!(at(Some("SunkenTemple_G_06_MapEvent"), None, Some(2_300_060)), Some(("SunkenTemple", "Ordeal")));
        assert_eq!(at(Some("SunkenTemple_G_03_BossRoom_MapEvent"), Some(610_012), None), Some(("SunkenTemple", "Stage 2")));
    }

    /// A made-up data folder with three dungeons, a few mobs, corrections and maps.
    fn with_places(tag: &str, maps: Option<&str>) -> GameData {
        let dir = temp_dir(tag);
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join(DUNGEONS_FILE),
            r#"{ "dungeons": { "Old_Mill": { "name": "The Old Mill", "type": "Expedition" }, "Tower": { "name": "Tower", "type": "Transcendence" } },
                 "mobs": { "2990001": { "dungeon": "Old_Mill", "mode": "Conquest" }, "2990002": { "dungeon": "Old_Mill", "mode": "Conquest" },
                           "2990003": { "dungeon": "Old_Mill", "mode": "Conquest" },
                           "2980001": { "dungeon": "Tower", "mode": "Ordeal" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(PLACES_FILE),
            r#"{ "dungeons": { "Cellar": { "name": "Cellar", "type": "Sealed Dungeon" } },
                 "mobs": { "2970001": { "dungeon": "Cellar" }, "2990001": { "dungeon": "Cellar" } },
                 "corrections": { "mobs": { "2990002": { "dungeon": "Old_Mill", "mode": "Conquest [Hard]" }, "2970001": { "dungeon": "Tower", "mode": "Stage 1" },
                                            "2960001": { "dungeon": "Tower", "mode": "Stage 1" }, "2960002": { "dungeon": "Tower", "mode": "Stage 1" } } } }"#,
        )
        .unwrap();
        if let Some(text) = maps {
            fs::write(dir.join(MAPS_FILE), text).unwrap();
        }
        let d = GameData::load_first(vec![dir.clone()]);
        assert!(d.problem().is_none());
        fs::remove_dir_all(dir).ok();
        d
    }

    const MADE_UP_MAPS: &str = r#"{ "source": { "note": "made up" }, "aliases": { "DustyMill": "Old_Mill" },
        "maps": { "700001": { "dungeon": "Old_Mill", "mode": "Exploration" }, "700002": { "dungeon": "Tower", "mode": "Stage 4" },
                  "700003": { "dungeon": "Cellar" }, "700004": { "dungeon": "Gone", "mode": "Conquest" }, "700005": { "dungeon": "Tower" } } }"#;

    #[test]
    fn corrections_win_over_the_scrape_and_make_no_block() {
        let d = with_places("corrections", None);
        let at = |mob| d.dungeon(mob).map(|p| (p.id, p.mode));
        assert_eq!(at(2_990_001), Some(("Old_Mill", Some("Conquest"))), "not put right: the scrape's, over the places'");
        assert_eq!(at(2_990_002), Some(("Old_Mill", Some("Conquest [Hard]"))), "over the scrape");
        assert_eq!(at(2_970_001), Some(("Tower", Some("Stage 1"))), "over the places' own");
        assert_eq!(at(2_960_001), Some(("Tower", Some("Stage 1"))), "one neither has");
        // Two corrected mobs of one block say nothing of a third; and the scrape's block is
        // as the scrape has it.
        assert_eq!(at(2_960_003), None);
        assert_eq!(at(2_990_009), Some(("Old_Mill", Some("Conquest"))));
    }

    #[test]
    fn a_fight_is_placed_by_the_games_name_then_the_map_then_the_mob() {
        let d = with_places("place-of", Some(MADE_UP_MAPS));
        let at = |event, map, mob| d.place_of(event, map, mob).map(|p| (p.id, p.mode));
        let mill = |mode| Some(("Old_Mill", Some(mode)));
        // The game's name, over a map and a mob that say otherwise.
        assert_eq!(at(Some("Old_Mill_Hard_MapEvent"), Some(700_002), Some(2_980_001)), mill("Conquest [Hard]"));
        assert_eq!(at(Some("DustyMill_Normal_Attic_Mapevent"), None, None), mill("Conquest"), "by another name of it");
        // No name, none that says a place, or one no list has: the map, over the mob.
        for event in [None, Some("BossChallenge_MapEvent"), Some("Old_Mill_Hard"), Some("Nowhere_Hard_MapEvent"), Some("")] {
            assert_eq!(at(event, Some(700_001), Some(2_990_002)), mill("Exploration"), "{event:?}");
        }
        // Nor a map: the mob, as ever.
        assert_eq!(at(None, None, Some(2_990_002)), mill("Conquest [Hard]"));
        assert_eq!(at(Some("Nowhere_Hard_MapEvent"), Some(21), Some(2_990_001)), mill("Conquest"));
        assert_eq!(at(None, Some(700_004), Some(2_990_001)), mill("Conquest"), "a map in a dungeon no list has");
        assert_eq!(at(None, Some(700_003), Some(2_990_001)), Some(("Cellar", None)), "a place without modes");
        assert_eq!(at(None, Some(21), Some(5)), None);
        assert_eq!(at(None, None, None), None);
        // All of the place, not only its key.
        let whole = DungeonPlace { id: "Old_Mill", name: "The Old Mill", kind: Some("Expedition"), mode: Some("Exploration") };
        assert_eq!(d.place_of(Some("Old_Mill_Easy_MapEvent"), None, None), Some(whole));
    }

    #[test]
    fn a_level_with_no_mode_takes_the_mobs_then_the_maps() {
        let d = with_places("no-mode", Some(MADE_UP_MAPS));
        let at = |event, map, mob| d.place_of(event, map, mob).map(|p| (p.id, p.mode));
        let first = Some("Tower_G_01_MapEvent");
        assert_eq!(at(first, Some(700_002), Some(2_980_001)), Some(("Tower", Some("Ordeal"))), "the mob's");
        assert_eq!(at(first, Some(700_002), Some(2_990_001)), Some(("Tower", Some("Stage 4"))), "a mob of another dungeon: the map's");
        assert_eq!(at(first, Some(700_001), Some(2_990_001)), Some(("Tower", None)), "neither is there");
        assert_eq!(at(first, None, None), Some(("Tower", None)));
        // A level that has one keeps it.
        assert_eq!(at(Some("Tower_G_09_MapEvent"), None, Some(2_980_001)), Some(("Tower", Some("Stage 4"))));
        // A map with no mode of its own: the mob's.
        assert_eq!(at(None, Some(700_005), Some(2_980_001)), Some(("Tower", Some("Ordeal"))));
    }

    #[test]
    fn maps_missing_or_unreadable_are_none() {
        for (tag, maps) in [("no-maps", None), ("bad-maps", Some("{ not json")), ("odd-maps", Some(r#"{ "maps": { "x": 1 } }"#))] {
            let d = with_places(tag, maps);
            assert!(d.maps.maps.is_empty() && d.maps.aliases.is_empty(), "{tag}");
            // Everything else is there, and the name and the mob still place a fight.
            assert_eq!(d.place_of(None, Some(700_001), Some(2_990_001)).and_then(|p| p.mode), Some("Conquest"), "{tag}");
            assert_eq!(d.place_of(Some("Tower_G_03_MapEvent"), None, None).and_then(|p| p.mode), Some("Stage 2"), "{tag}");
        }
    }

    #[test]
    fn boss_scripts_are_read_with_the_rest_and_again_with_it() {
        let dir = temp_dir("boss-scripts");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        // No file, or one that doesn't read: no scripts, and everything else as ever.
        let mut d = GameData::load_first(vec![dir.clone()]);
        assert!(d.boss_scripts().is_empty() && d.problem().is_none());
        let file = dir.join(SCRIPTS_FILE);
        for broken in ["{ not json", r#"{ "bosses": 5 }"#, "[]"] {
            fs::write(&file, broken).unwrap();
            d.reload();
            assert!(d.boss_scripts().is_empty() && d.problem().is_none() && d.skill_count() == 1, "{broken}");
        }
        fs::write(&file, r#"{ "bosses": [ { "modes": [{ "type": 2990001 }, { "type": 2990002 }], "casts": [{ "skills": [1990010], "at_hp": 80 }] } ] }"#).unwrap();
        d.reload();
        assert_eq!(d.boss_scripts().keys().copied().collect::<Vec<_>>(), [2_990_001, 2_990_002]);
        assert_eq!(d.boss_scripts()[&2_990_002].casts[0].at_hp, Some(80.0));
        fs::remove_file(&file).unwrap();
        d.reload();
        assert!(d.boss_scripts().is_empty());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_shipped_boss_scripts_hold_together() {
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let raw: serde_json::Value = read_json(&PathBuf::from("../../gamedata").join(SCRIPTS_FILE)).unwrap();
        let scripts = d.boss_scripts();
        assert_eq!(scripts.len(), 15);
        for boss in raw["bosses"].as_array().unwrap() {
            let name = boss["boss"].as_str().unwrap();
            let types: Vec<u32> = boss["modes"].as_array().unwrap().iter().map(|m| m["type"].as_u64().unwrap() as u32).collect();
            for (kind, mode) in types.iter().zip(boss["modes"].as_array().unwrap()) {
                // A boss the lists have, by this name, in this mode; recorded, not taken over.
                assert_eq!(d.npc(*kind), Some((name.to_string(), true)), "{kind}");
                assert_eq!(d.dungeon(*kind).and_then(|p| p.mode), mode["mode"].as_str(), "{kind}");
                assert!(mode["pulls"].as_u64().unwrap() > 0 && !scripts[kind].taken_over, "{kind}");
            }
            // Nothing in the file was left out in reading it, and `types` name its own.
            let is_for = |e: &serde_json::Value, kind: u32| {
                let Some(only) = e.get("types") else { return true };
                let only: Vec<u32> = only.as_array().unwrap().iter().map(|t| t.as_u64().unwrap() as u32).collect();
                assert!(!only.is_empty() && only.iter().all(|t| types.contains(t)), "{name}: {e}");
                only.contains(&kind)
            };
            let none = Vec::new();
            let list = |v: &'static str| boss.get(v).and_then(|l| l.as_array()).unwrap_or(&none);
            let count = |v: &'static str| boss.get(v).and_then(|l| l.as_object()).map_or(0, |l| l.len());
            for kind in &types {
                let s = &scripts[kind];
                assert_eq!(s.casts.len(), list("casts").iter().filter(|e| is_for(e, *kind)).count(), "{name}");
                assert_eq!(s.blocks.len(), list("blocks").iter().filter(|e| is_for(e, *kind)).count(), "{name}");
                assert_eq!((s.lengths.len(), s.chains.len(), s.forks.len(), s.repeats.len()), (count("lengths"), count("chains"), count("forks"), count("repeats")), "{name}");
                let leads: usize = list("casts").iter().filter(|e| is_for(e, *kind)).flat_map(|e| e.get("lead").and_then(|l| l.as_array()).unwrap_or(&none)).filter(|l| is_for(l, *kind)).count();
                assert_eq!(s.casts.iter().map(|c| c.lead.len()).sum::<usize>(), leads, "{name}");
            }
        }
        for (kind, s) in scripts {
            let has_length = |skill: &u32| assert!(s.lengths.contains_key(skill), "{kind}: {skill} has no length");
            // What always follows, or may, is a move; and nothing follows itself round.
            for start in s.chains.keys() {
                has_length(start);
                let (mut at, mut steps) = (*start, 0);
                while let Some(next) = s.chains.get(&at) {
                    has_length(next);
                    (at, steps) = (*next, steps + 1);
                    assert!(steps <= s.chains.len(), "{kind}: {start} goes round");
                }
            }
            for (skill, f) in &s.forks {
                assert!(!s.chains.contains_key(skill), "{kind}: {skill} is both");
                [skill, &f.then, &f.other].into_iter().chain(&f.skills).for_each(has_length);
            }
            for skill in s.repeats.keys() {
                has_length(skill);
                assert!(s.chains.values().any(|then| then == skill) && !s.chains.contains_key(skill), "{kind}: {skill}");
            }
            for b in &s.blocks {
                assert!(s.lengths[&b.skill] < b.s, "{kind}");
            }
            assert!(!s.casts.is_empty() && s.casts.iter().any(|c| c.at_hp.is_some()), "{kind}");
            let mut seen = std::collections::HashSet::new();
            for c in &s.casts {
                // A row's name on the page: one a cast.
                assert!(seen.insert((c.skills[0], c.nth, c.again.is_some())), "{kind}: {c:?}");
                if let Some(mark) = c.at_hp {
                    assert!((1.0..=100.0).contains(&mark) && c.nth.is_some(), "{kind}: {c:?}");
                    c.skills.iter().for_each(has_length);
                }
                c.after.iter().flat_map(|a| &a.skills).chain(c.from.iter().flat_map(|f| f.skills.iter().chain(f.via.iter().flatten()))).for_each(has_length);
                // What a lead announces begins as the lead's own move ends.
                for l in &c.lead {
                    for skill in &l.skills {
                        has_length(skill);
                        assert!((s.lengths[skill] - l.s).abs() < 0.01, "{kind}: {skill}");
                    }
                }
            }
        }
        // Durvati's two modes: the last swamp under another ID, and in hard mode his first
        // 1604230 isn't counted from 1604140. Nothing else.
        let (normal, hard) = (&scripts[&2_310_509], &scripts[&2_300_155]);
        let marks = |s: &Script| s.casts.iter().filter_map(|c| Some((c.skills[0], c.nth?, c.at_hp?))).collect::<Vec<_>>();
        assert_eq!(marks(normal), [(1_805_110, 1, 66.0), (1_604_330, 1, 30.0), (1_805_110, 2, 15.0)]);
        assert_eq!(marks(hard), [(1_805_110, 1, 66.0), (1_604_330, 1, 30.0), (1_805_120, 1, 15.0)]);
        let rest = |s: &Script| s.casts.iter().filter(|c| c.at_hp != Some(15.0) && !c.opening).cloned().collect::<Vec<_>>();
        assert_eq!(rest(normal), rest(hard));
        let opening = |s: &Script| s.casts.iter().find(|c| c.opening).unwrap().lead.iter().map(|l| l.skills.clone()).collect::<Vec<_>>();
        assert_eq!(opening(normal), [vec![1_604_140], vec![1_805_125, 1_805_126]]);
        assert_eq!(opening(hard), [vec![1_805_125, 1_805_126]]);
        assert!(normal.lengths == hard.lengths && normal.chains == hard.chains);
        // What didn't come often enough to count down to: Veltiras' last blast, and in hard
        // mode the one after Valkan's first pillars.
        let brings = |kind: u32, skill: u32| scripts[&kind].casts.iter().filter(|c| c.skills.contains(&skill)).filter_map(|c| c.nth).collect::<Vec<_>>();
        assert!([2_311_302, 2_321_302].iter().all(|k| scripts[k].casts.iter().all(|c| !c.skills.contains(&1_802_235))));
        assert_eq!((brings(2_311_303, 1_804_120), brings(2_321_303, 1_804_120)), (vec![1], vec![2]));
    }

    #[test]
    fn a_boss_the_meter_learnt_stays_one_but_never_a_dummy() {
        let dir = temp_dir("learnt");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "11100000": { "name": "Ruinous Blow" } } }"#).unwrap();
        fs::write(
            dir.join(NPCS_FILE),
            r#"{ "npcs": { "2400009": { "name": "Made-up Boss", "boss": true }, "2400010": { "name": "Made-up Mob" }, "2400011": { "name": "" },
                           "2400012": { "name": "Training Scarecrow", "boss": true }, "2400013": { "name": "", "dummy": true, "boss": true } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // (type, the mark it came with) and the mark it should have.
        for (kind, marked, boss) in [
            (2_400_009, false, true),
            (2_400_009, true, true),
            (2_400_010, false, false),
            (2_400_010, true, true), // learnt from the traffic
            (2_400_011, true, true), // one without a name
            (2_999_999, true, true), // one the data lacks
            (2_999_999, false, false),
            (2_400_012, true, false), // dummies
            (2_400_012, false, false),
            (2_400_013, true, false),
        ] {
            let mut v = view_with(Some(kind), &[]);
            v.target_boss = marked;
            d.annotate_view(&mut v);
            assert_eq!(v.target_boss, boss, "a fight: {kind} {marked}");
            let mut t = meter_core::meter::TargetView { name: "Someone".into(), mob_type: Some(kind), boss: marked, ..Default::default() };
            d.annotate_target(&mut t);
            assert_eq!(t.boss, boss, "a target: {kind} {marked}");
        }
        assert_eq!(d.dummy_types(), [2_400_012, 2_400_013]);
        assert!(d.dummy_types().iter().all(|t| d.is_dummy(*t) && !d.boss_types().contains(t)));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn theostones_have_their_effect() {
        let dir = temp_dir("theostones");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join(THEOSTONES_FILE),
            r#"{ "theostones": {
                "3000015": { "name": "Theostone: Santras's Secret", "grade": "Rare", "effect": "Poison", "cooldown_s": 1.0 },
                "3001015": { "name": "Theostone: Santras's Secret", "grade": "Rare", "effect": "Poison", "cooldown_s": 1.0 }
            } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let info = d.skill_details(3_001_015).unwrap();
        assert_eq!((info["class"].as_str(), info["type"].as_str()), (Some("Theostone"), Some("Rare")));
        assert_eq!((info["desc"].as_str(), info["cooldown_s"].as_f64()), (Some("Poison"), Some(1.0)));
        assert!(info.get("chosen").is_none(), "Theostones have no specialties");
        assert!(d.skill_details(3_000_016).is_none());
        // Two IDs, one Theostone.
        assert_eq!(d.theostone_count(), 1);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_skill_speed_specialty_shortens_a_charge() {
        let dir = temp_dir("charge");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "15060000": { "name": "Hellfire" } } }"#).unwrap();
        fs::write(
            dir.join(DETAILS_FILE),
            r#"{ "skills": { "15060000": { "name": "Hellfire", "specs": [
                { "id": 15060010, "desc": "+30% Skill Speed" }, { "id": 15060020, "desc": "Fire Damage over Time for 10s on hit" },
                { "id": 15060050, "desc": "-15s cooldown" } ] },
                "17390000": { "name": "Summon Resurrection", "specs": [ { "id": 17390010, "desc": "-1s casting time" } ] } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // Specialties 1 and 4, as captured; at any level of the charge.
        assert_eq!(d.charge_time_factor(15_060_140), 0.7);
        assert_eq!(d.charge_time_factor(15_060_143), 0.7);
        // Without it; with none; a skill the data doesn't have.
        assert_eq!(d.charge_time_factor(15_060_250), 1.0);
        assert_eq!(d.charge_time_factor(15_060_000), 1.0);
        assert_eq!(d.charge_time_factor(14_010_230), 1.0);
        // A cast the game starts as a charge: one length, a second less with its specialty.
        assert_eq!((d.held_cast_ms(17_390_000), d.held_cast_ms(17_390_010), d.held_cast_ms(15_060_140)), (Some(2000), Some(1000), None));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn skill_ids_carry_their_specialties() {
        let dir = temp_dir("details");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join(DETAILS_FILE),
            r#"{ "skills": { "18010000": { "name": "Onslaught", "specs": [ { "id": 18010030 } ] } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // Captured as cast: specialties 3 and 4.
        let info = d.skill_details(18_010_340).unwrap();
        assert_eq!(info["base"], 18_010_000);
        assert_eq!(info["chosen"], serde_json::json!([3, 4]));
        assert_eq!(d.skill_details(18_010_000).unwrap()["chosen"], serde_json::json!([]));
        assert!(d.skill_details(18_020_340).is_none(), "no details for that skill");
        assert!(d.skill_details(3_001_015).is_none(), "not a class skill");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn first_folder_with_skills_wins_and_problems_are_reported() {
        let missing = std::env::temp_dir().join("glass-cannon-definitely-missing");
        let good = temp_dir("good");
        fs::write(good.join(SKILLS_FILE), r#"{ "skills": { "7": { "name": "Seven" } } }"#).unwrap();
        let d = GameData::load_first(vec![missing.clone(), good.clone()]);
        assert_eq!(d.skill_count(), 1);
        assert_eq!(d.dir(), good.as_path());
        assert!(d.problem().is_none());
        let none = GameData::load_first(vec![missing]);
        assert!(none.problem().unwrap().contains("can't read"));
        fs::remove_dir_all(good).ok();
    }

    #[test]
    fn your_names_live_apart_from_the_data() {
        let dir = temp_dir("rename");
        let names = dir.join("settings").join("names.json");
        let skills = r#"{ "source": { "x": 1 }, "skills": { "5": { "name": "Imported" } } }"#;
        fs::write(dir.join(SKILLS_FILE), skills).unwrap();
        let mut d = GameData::load(vec![dir.clone()], Some(names.clone()));
        d.rename_skill(5, "Mine").unwrap();
        d.rename_npc(2_400_009, "Drana").unwrap();
        // The data file is untouched; the names survive a fresh copy of it.
        assert_eq!(fs::read_to_string(dir.join(SKILLS_FILE)).unwrap(), skills);
        let again = GameData::load(vec![dir.clone()], Some(names.clone()));
        assert_eq!(again.named_npc_count(), 1);
        assert_eq!(again.skills.skills[&5].name, "Mine");
        // Clearing goes back to the data's name.
        d.rename_skill(5, "").unwrap();
        assert_eq!(d.skills.skills[&5].name, "Imported");
        assert!(d.rename_skill(1, "line\nbreak").is_err());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn old_custom_names_move_to_names_json() {
        let dir = temp_dir("adopt");
        let names = dir.join("names.json");
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": { "5": { "name": "Typed", "custom": true }, "6": { "name": "Data" } } }"#,
        )
        .unwrap();
        GameData::load(vec![dir.clone()], Some(names.clone()));
        let saved: Names = read_json(&names).unwrap();
        assert_eq!(saved.skills.get(&5).map(String::as_str), Some("Typed"));
        assert!(!saved.skills.contains_key(&6));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn icon_paths_are_confined() {
        let dir = temp_dir("icons");
        fs::write(dir.join("class_18.webp"), b"RIFF").unwrap();
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "1": { "name": "One", "icon": "..\\x.png" } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        assert_eq!(d.skill_icon(1), None);
        assert_eq!(d.class_icon(18).as_deref(), Some("data:image/webp;base64,UklGRg=="));
        assert_eq!(d.class_icon(11), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn shop_items_have_their_icons() {
        let dir = temp_dir("shop");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "1": { "name": "One" } } }"#).unwrap();
        fs::write(dir.join("pet_1001.png"), b"PET").unwrap();
        fs::write(dir.join("Icon_GM_0067_T05_Torso.png"), b"SKIN").unwrap();
        fs::write(
            dir.join(SHOP_ITEMS_FILE),
            r#"{ "items": { "1": { "kind": "pet", "name": "Fungie", "pet": 1001, "icon": "Icon_Vehicle" },
                "2": { "kind": "skin", "name": "Restored Recon Team", "icon": "Icon_GM_0067_T05_Torso" },
                "3": { "kind": "skin", "name": "Odd", "icon": "../x" } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        // A pet: its portrait. A skin: its own icon. A name reaching out of the folder: none.
        assert_eq!(d.shop_icon(1).as_deref(), Some("data:image/png;base64,UEVU"));
        assert_eq!(d.shop_icon(2).as_deref(), Some("data:image/png;base64,U0tJTg=="));
        assert_eq!(d.shop_icon(3), None);
        assert_eq!(d.shop_icon(4), None);
        // Gear: the same file as the skin that looks like it.
        fs::write(dir.join(GEAR_FILE), r#"{ "gear": { "110120003": { "name": "Breastplate", "icon": "Icon_GM_0067_T05_Torso" } } }"#).unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        assert_eq!(d.gear_icon(110120003).as_deref(), Some("data:image/png;base64,U0tJTg=="));
        assert_eq!(d.gear_icon(1), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_market_finds_an_icon_for_gear_then_the_shop_then_items() {
        let dir = temp_dir("market-icons");
        fs::write(dir.join(SKILLS_FILE), r#"{ "skills": { "1": { "name": "One" } } }"#).unwrap();
        for (file, bytes) in [("Icon_Gear.png", b"GEAR"), ("Icon_Shop.png", b"SHOP"), ("Icon_Item.png", b"ITEM"), ("pet_1001.png", b"PETS")] {
            fs::write(dir.join(file), bytes).unwrap();
        }
        fs::write(dir.join(GEAR_FILE), r#"{ "gear": { "11": { "name": "Blade", "icon": "Icon_Gear" } } }"#).unwrap();
        fs::write(
            dir.join(SHOP_ITEMS_FILE),
            r#"{ "items": { "11": { "kind": "skin", "name": "Not this", "icon": "Icon_Shop" }, "21": { "kind": "skin", "name": "Robe", "icon": "Icon_Shop" },
                "22": { "kind": "pet", "name": "Fungie", "pet": 1001 }, "23": { "kind": "skin", "name": "No file", "icon": "Icon_None" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join(ITEMS_FILE),
            r#"{ "items": { "11": { "name": "Not this", "icon": "Icon_Item" }, "21": { "name": "Not this", "icon": "Icon_Item" },
                "23": { "name": "Odd Robe", "icon": "Icon_Item" }, "31": { "name": "Odyle", "icon": "Icon_Item" },
                "32": { "name": "Fungie's Soul", "icon": "pet_1001" }, "33": { "name": "Up", "icon": "..\\Icon_Item" },
                "34": { "name": "Dotted", "icon": "Icon.Item" }, "35": { "name": "No such file", "icon": "Icon_Gone" },
                "36": { "name": "No icon" } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        let url = |item: u32| d.market_icon(item).map(|u| u.trim_start_matches("data:image/png;base64,").to_string());
        // Gear first, then the shop (a pet's portrait too), then the items' own.
        assert_eq!(url(11).as_deref(), Some("R0VBUg=="), "gear's");
        assert_eq!(url(21).as_deref(), Some("U0hPUA=="), "the shop's");
        assert_eq!(url(22).as_deref(), Some("UEVUUw=="), "a pet's portrait");
        assert_eq!(url(23).as_deref(), Some("SVRFTQ=="), "the shop's file isn't there: the item's");
        assert_eq!(url(31).as_deref(), Some("SVRFTQ=="), "a material's");
        assert_eq!(d.item_icon(32), d.pet_icon(1001), "a soul shows its pet's portrait");
        // Names that aren't plain file names are refused; no file, no icon, or not listed: none.
        assert_eq!(d.item_icon(33), None);
        assert_eq!(d.item_icon(34), None);
        assert_eq!(d.item_icon(35), None);
        assert_eq!(d.item_icon(36), None);
        assert_eq!(d.market_icon(36), None);
        assert_eq!(d.market_icon(7), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_listed_items_have_their_icons() {
        // The shipped data: every icon items.json names is there, and the market window has
        // an icon for nearly every material, consumable and currency (the scrape lacks 4).
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let named: Vec<(u32, &str)> = d.items.items.iter().filter_map(|(id, i)| Some((*id, i.icon.as_deref()?))).collect();
        assert!(named.len() > 1_900, "{} named", named.len());
        for (id, icon) in &named {
            assert!(d.item_icon(*id).is_some(), "{id}: {icon}.png");
        }
        let without = d.items.items.keys().filter(|id| d.market_icon(**id).is_none()).count();
        assert!(without <= 4, "{without} items without an icon");
        // Wrathful Will, a material: neither gear nor the shop's (its first letter before),
        // now its own icon.
        let will = 610_511_014;
        assert!(d.gear_icon(will).is_none() && d.shop_icon(will).is_none());
        assert_eq!(d.market_icon(will), d.item_icon(will));
        assert!(d.market_icon(will).is_some_and(|u| u.starts_with("data:image/png;base64,")));
    }

    #[test]
    fn the_titles_and_statues_named_after_wings_are_items_not_wings() {
        // They were among the merchant's wings; the market window still finds each by name and
        // by ID, with its grade and picture.
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        for (id, name, grade) in [
            (532_530_057, "Title: Treading on Black Wings", "Unique"),
            (532_530_066, "Title: Treading on White Wings", "Unique"),
            (532_540_290, "Title: Overtaking Black Wings", "Epic"),
            (532_540_327, "Title: Overtaking White Wings", "Epic"),
            (534_320_003, "Statue: Sealing Wings (Bound)", "Rare"),
            (534_320_006, "Statue: Glorious Wings (Bound)", "Rare"),
            (632_520_087, "Statue Scrap: Day Illusion Wings (Bound)", "Rare"),
            (632_520_088, "Statue Scrap: Night Illusion Wings (Bound)", "Rare"),
        ] {
            let found = d.market_item(id).unwrap_or_else(|| panic!("{id} has no name"));
            assert_eq!((found.name.as_str(), found.grade.as_deref(), found.kind.as_str()), (name, Some(grade), "item"), "{id}");
            assert!(d.find_market_items(name, 5).iter().any(|f| f.item == id), "{id} by name");
            assert_eq!(d.find_market_items(&id.to_string(), 5).first().map(|f| f.item), Some(id), "by ID");
            assert!(d.market_icon(id).is_some(), "{id} has no picture");
        }
        assert!(!d.shop_items().any(|(_, i)| i.kind == "wings" && i.name.contains(": ")));
    }

    #[test]
    fn the_fists_have_their_pictures() {
        // The Brawler's weapon skins get their icon names from their set's other weapons (the
        // tables we merge them from have none), so each must be one the asset server had.
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let fists: Vec<(u32, &ShopItem)> = d.shop_items().filter(|(_, i)| i.slot.as_deref() == Some("Fist")).collect();
        let named: Vec<(u32, &str)> = fists.iter().filter_map(|(id, i)| Some((*id, i.icon.as_deref()?))).collect();
        assert!(fists.len() >= 64 && named.len() >= 54, "{} of {} have an icon", named.len(), fists.len());
        for (id, icon) in named {
            assert!(icon.starts_with("Icon_WP_GT_") && d.shop_icon(id).is_some(), "{id}: {icon}.png");
        }
    }

    #[test]
    fn a_classs_bar_skills_are_its_active_and_stigma_ones() {
        let d = GameData::load_for_tests(PathBuf::from("../../gamedata"));
        let chanter = d.class_skills(18);
        let has = |id: u32| chanter.iter().find(|(s, _)| *s == id).map(|(_, stigma)| *stigma);
        assert_eq!(has(18_010_000), Some(false), "Onslaught: active");
        assert_eq!(has(18_140_000), Some(true), "Focused Defense: a stigma");
        assert_eq!(has(18_000_100), None, "dodging is no bar skill");
        assert_eq!(has(18_710_000), None, "a passive");
        assert!(chanter.iter().all(|(s, _)| s / 1_000_000 == 18 && s % 10_000 == 0));
        assert!(d.is_stigma(18_140_340) && !d.is_stigma(18_010_000));
    }

    #[test]
    fn reflected_damage_is_named_after_what_reflected_it() {
        let dir = temp_dir("reflects");
        fs::write(dir.join(EFFECTS_FILE), r#"{ "names": { "16059101": "Damage Reflection", "12270501": "Not this" } }"#).unwrap();
        fs::write(
            dir.join(SKILLS_FILE),
            r#"{ "skills": { "1227050": { "name": "Damage Reflection" }, "1605910": { "name": "Attack" }, "11410000": { "name": "Wave Armor" } } }"#,
        )
        .unwrap();
        let d = GameData::load_first(vec![dir.clone()]);
        assert_eq!(d.reflect_name(1_227_050), "Damage Reflection");
        assert_eq!(d.reflect_name(11_410_040), "Wave Armor");
        // Lakshmi's is only "Attack" in the skill data: its effect's name.
        assert_eq!(d.reflect_name(1_605_910), "Damage Reflection");
        // The game didn't say, or nothing names it.
        assert_eq!(d.reflect_name(0), "reflected damage");
        assert_eq!(d.reflect_name(1_999_990), "reflected damage");
        fs::remove_dir_all(dir).ok();
    }
}
