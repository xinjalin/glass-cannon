//! packet-lab: capture and inspect the game's network traffic for reverse-engineering.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand, ValueEnum};
use serde_json::{json, Value};

use meter_core::conns::{self, TcpConn};
use meter_core::live::{self, LiveEvent, LiveOptions};
use meter_core::npcap::Npcap;
use meter_core::pcapfile::PcapReader;
use meter_core::pipeline::{Matcher, Pipeline};
use meter_core::recorder::{Recorder, Side};
use meter_core::session::{self, FlowMessages, TimedMessage};
use meter_core::damage::DamageEvent;
use meter_core::entities::Registry;
use meter_core::meter::{Meter, Scope, Snapshot};
use meter_core::{damage, decode, protocol};

mod gamedata;
mod effects;
mod skill_details;
mod dungeons;
mod item_names;
mod line_shares;
mod npc_names;
mod pets;
mod gear;
mod wings;
mod pantheon;
mod pet_icons;
mod pet_map;
mod gather_map;
mod pet_spawns;
mod boss_skills;
mod item_icons;
mod skill_icons;
mod theostones;
mod shop_items;
mod shop_icons;
mod merge;
mod market_icons;
mod dups;
mod party_uses;
mod first_night;
mod holdup;
mod summon_names;
mod unknown;

#[derive(Parser)]
#[command(name = "packet-lab", version, about = "Capture and inspect a game's network traffic (no admin needed)")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// List Npcap capture adapters
    Devices,
    /// List processes with network connections (use this to find the game's exe name)
    Procs {
        /// Only processes whose name contains this (case-insensitive); shows each socket
        name: Option<String>,
    },
    /// Capture a game process's traffic into a session folder (Ctrl+C to stop)
    Capture {
        /// Substring of the game's executable name, e.g. "aion"
        #[arg(short, long)]
        process: String,
        /// Folder that session folders are created in
        #[arg(short, long, default_value = "captures")]
        out: PathBuf,
        /// Adapter index or name substring (repeatable). Default: the adapter the game uses
        #[arg(short, long)]
        device: Vec<String>,
        /// Stop automatically after this many seconds
        #[arg(long)]
        seconds: Option<u64>,
    },
    /// Re-run reassembly on a .pcap file (e.g. a session's raw.pcap)
    Replay {
        pcap: PathBuf,
        #[arg(short, long, default_value = "captures")]
        out: PathBuf,
        /// Our own IP address(es), to tell sent from received. Read from session.json if omitted
        #[arg(long)]
        local_ip: Vec<IpAddr>,
    },
    /// Show a flow's chunks in time order with their first bytes
    Chunks {
        /// A flow folder inside a session's flows/ folder
        flow: PathBuf,
        #[arg(long, value_enum)]
        side: Option<SideArg>,
        /// Maximum lines to print
        #[arg(long, default_value_t = 200)]
        limit: usize,
        /// Bytes of each chunk to show
        #[arg(long, default_value_t = 32)]
        bytes: usize,
    },
    /// Count message types (opcodes) in the game stream, after unpacking bundles
    Opcodes {
        /// A session folder (the game connection is picked automatically) or a flow folder
        path: PathBuf,
        #[arg(long, value_enum, default_value = "in")]
        side: SideArg,
    },
    /// Find messages carrying a text (as UTF-8 or UTF-16LE) in the game stream, and show
    /// each in hex: what a chat line, a name or a label rides in
    FindText {
        /// A session folder or a flow folder
        path: PathBuf,
        /// The text to look for (case as typed)
        text: String,
        #[arg(long, value_enum, default_value = "in")]
        side: SideArg,
    },
    /// List damage events (opcode 0x3804) and total them per attacker
    Damage {
        /// A session folder or a flow folder
        path: PathBuf,
        /// Only your own hits (your character is detected automatically)
        #[arg(long, conflicts_with = "attacker")]
        mine: bool,
        /// Only events from this attacker entity ID
        #[arg(long)]
        attacker: Option<u64>,
        /// Only events on this target entity ID
        #[arg(long)]
        target: Option<u64>,
        #[arg(long)]
        skill: Option<u32>,
        /// Only events an entity aims at itself (left out otherwise: buffs, self-heals)
        #[arg(long)]
        self_target: bool,
        /// Maximum events to list (the per-attacker summary always covers everything)
        #[arg(long, default_value_t = 50)]
        limit: usize,
    },
    /// Live DPS meter in the terminal (Ctrl+C to stop)
    Live {
        /// Substring of the game's executable name
        #[arg(short, long, default_value = "AION2")]
        process: String,
        /// Also save the session to --out
        #[arg(long)]
        record: bool,
        #[arg(short, long, default_value = "captures")]
        out: PathBuf,
        /// Seconds without player damage that end a fight
        #[arg(long, default_value_t = 15)]
        idle: u64,
        /// Count every player fighting nearby, not just your targets
        #[arg(long)]
        everyone: bool,
        /// Count only your party or group (targets any of you hit)
        #[arg(long, conflicts_with = "everyone")]
        party: bool,
        /// Stop automatically after this many seconds
        #[arg(long)]
        seconds: Option<u64>,
        #[command(flatten)]
        data: DataAt,
    },
    /// List buff and debuff spans in a recorded session (who, what, from whom, how long)
    Buffs {
        /// A session folder or a flow folder
        path: PathBuf,
        /// Only effects on this entity
        #[arg(long)]
        on: Option<u64>,
    },
    /// List the scrolling combat text's events in a recorded session: what you dealt, took
    /// and healed, hit by hit, with each kind's count and total
    Text {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        /// How many of the last events to list
        #[arg(long, default_value_t = 30)]
        limit: usize,
        #[command(flatten)]
        data: DataAt,
    },
    /// Run the meter over a recorded session and print each fight
    Meter {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        #[arg(long, default_value_t = 15)]
        idle: u64,
        /// Count every player fighting nearby, not just your targets
        #[arg(long)]
        everyone: bool,
        /// Count only your party or group (targets any of you hit)
        #[arg(long, conflicts_with = "everyone")]
        party: bool,
        /// Print the final snapshot as JSON (what the overlay receives)
        #[arg(long)]
        json: bool,
        /// Print the last fight's analysis as JSON (what the analysis window receives)
        #[arg(long, conflicts_with = "json")]
        analysis: bool,
        /// Also save each finished fight's analysis to this folder (1.json, 2.json, ...),
        /// as the app saves its fights
        #[arg(long, conflicts_with_all = ["json", "analysis"])]
        fights: Option<PathBuf>,
        #[command(flatten)]
        data: DataAt,
    },
    /// Download skill, mob/boss and class data for the overlay (from the GPL-3.0 NOIA2 project)
    #[command(alias = "import-skills")]
    UpdateData {
        /// Language of the names: en, ko, zh-TW or zh-CN
        #[arg(long, default_value = "en")]
        lang: String,
        /// Names only, no icons
        #[arg(long)]
        no_icons: bool,
        /// Where to save (default: a `gamedata` folder next to this program)
        #[arg(long)]
        out: Option<PathBuf>,
        /// Use the upstream commits pinned in this file (scripts/gamedata-pins.json)
        #[arg(long)]
        pins: Option<PathBuf>,
        /// Move the pins to the latest upstream commits first
        #[arg(long, requires = "pins")]
        bump: bool,
    },
    /// Build gamedata/skill-details.json (tooltips: cooldowns, costs, descriptions,
    /// specialties) from a scrape of aion2.app's skill database
    SkillDetails {
        /// The scrape: a JSON object of skills by ID, as aion2.app's pages carry them
        input: PathBuf,
        #[arg(long, default_value = "gamedata/skill-details.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/theostones.json (Theostone tooltips: grade, effect, cooldown) from a
    /// scraped item database
    Theostones {
        /// The scrape: a JSON object of items by ID, each with its in-game description
        items: PathBuf,
        /// Our skill names, to match Theostones to the skill IDs the game sends
        #[arg(long, default_value = "gamedata/skills.json")]
        skills: PathBuf,
        #[arg(long, default_value = "gamedata/theostones.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/dungeons.json (which dungeon and mode each mob type is in, for the
    /// history's dungeon runs) from a scraped monster and dungeon database
    Dungeons {
        /// The scrape's monsters: a JSON object by mob type ID
        monsters: PathBuf,
        /// The scrape's dungeons: a JSON object by dungeon ID
        dungeons: PathBuf,
        #[arg(long, default_value = "gamedata/dungeons.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/items.json (names of materials, consumables and currencies by item
    /// ID, for the farming widget) from a scraped item database
    ItemNames {
        /// The scrape's items: a JSON object by item ID
        items: PathBuf,
        #[arg(long, default_value = "gamedata/items.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/line-shares.json (how many of Korea's top players of each class
    /// carry each soul-binding line and skill on each slot, for the inspect window's gear
    /// grades) from cielui.com's counts (27 requests, a second apart) and the largest roll
    /// of each line from a scraped item database
    LineShares {
        /// The scrape's items: a JSON object by item ID
        items: PathBuf,
        #[arg(long, default_value = "gamedata/line-shares.json")]
        out: PathBuf,
        /// The folder with arcana.json and skills.json (which skills are each class's own)
        #[arg(long, default_value = "gamedata")]
        data: PathBuf,
        /// The day cielui's counts are of (its page says; recorded in the file)
        #[arg(long)]
        taken: String,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/npc-names.json (NPCs' names by type ID: quest givers, merchants and
    /// the like, which the mob lists don't have) from a scraped NPC database
    NpcNames {
        /// The scrape's NPCs: a JSON object by NPC ID
        npcs: PathBuf,
        #[arg(long, default_value = "gamedata/npc-names.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/shop-items.json (the pets, skins and Theostones the Black Cloud Merchant
    /// sells, by item ID, for the black market window) from a scraped item database
    ShopItems {
        /// The scrape's items: a JSON object by item ID
        items: PathBuf,
        /// The pet names, to link each pet item to its pet
        #[arg(long, default_value = "gamedata/pets.json")]
        pets: PathBuf,
        /// The gear (with icon names), for the skins' grades
        #[arg(long, default_value = "gamedata/gear.json")]
        gear: PathBuf,
        /// The Theostones, for their grades
        #[arg(long, default_value = "gamedata/theostones.json")]
        theostones: PathBuf,
        #[arg(long, default_value = "gamedata/shop-items.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Bring gamedata/shop-items.json up to a newer client: names and grades from SkeeveAN's
    /// Aion DPS Meter, and icon names worked out from ours. Nothing of ours is dropped. Then
    /// shop-icons downloads the new pictures
    MergeShopItems {
        /// Its Client/assets/aion2/items/item_names.json
        names: PathBuf,
        #[command(flatten)]
        at: MergeAt,
    },
    /// Put into gamedata/shop-items.json the skins' icon names, and the skin IDs, outfit numbers
    /// and pieces an icon's name doesn't say, from a checked table in which each value has its
    /// sources. Run again with a source switched off, it takes out what rests on that one alone.
    /// Then shop-icons downloads the new pictures
    MergeSkins {
        /// The table: a JSON file with its sources, skins and outfits
        table: PathBuf,
        /// A source not to use, by the table's name for it, or "inference" for our own
        /// reasoning (can be given more than once)
        #[arg(long)]
        without: Vec<String>,
        /// Our data
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
        /// Where to write (another folder, to look at it first)
        #[arg(long, default_value = "gamedata")]
        out: PathBuf,
    },
    /// Bring gamedata/gear.json up to a newer client from SkeeveAN's Aion DPS Meter (only the
    /// pieces the game has a name and a picture for), and download the new pictures
    MergeGear {
        /// Its Backend/src/data/aion2/item_info.json
        info: PathBuf,
        /// Its Client/assets/aion2/items/item_names.json
        #[arg(long)]
        names: PathBuf,
        /// Its Backend/src/data/aion2/item_icons.json
        #[arg(long)]
        icons: PathBuf,
        #[command(flatten)]
        at: MergeAt,
    },
    /// Bring gamedata/wings.json up to a newer client from SkeeveAN's Aion DPS Meter, and
    /// download the new pictures
    MergeWings {
        /// Its Backend/src/data/aion2/wings.json
        wings: PathBuf,
        #[command(flatten)]
        at: MergeAt,
    },
    /// Bring gamedata/pets.json up to a newer client from SkeeveAN's Aion DPS Meter, tie
    /// shop-items.json's pet items to the new pets, and download their portraits
    MergePets {
        /// Its Client/assets/aion2/pets/pets.json
        pets: PathBuf,
        #[command(flatten)]
        at: MergeAt,
    },
    /// Build gamedata/pets.json (pet names and genus by ID, for the pet soul ticker) from a
    /// scraped pet database
    Pets {
        /// The scrape's pets: a JSON object by pet ID
        pets: PathBuf,
        #[arg(long, default_value = "gamedata/pets.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/pet-spawns.json (which mob types give which pet's souls, and where each
    /// pet is found, for the pet tracker) from SkeeveAN's Aion DPS Meter pet data
    PetSpawns {
        /// Its Client/assets/aion2/pets/pets.json
        pets: PathBuf,
        /// Its Client/assets/aion2/pets/regions.json
        regions: PathBuf,
        #[arg(long, default_value = "gamedata/pet-spawns.json")]
        out: PathBuf,
        /// The upstream commit the files are from (recorded in the file)
        #[arg(long)]
        commit: String,
    },
    /// Build gamedata/boss-skills.json (names for the boss and mob skills skills.json only
    /// calls "Attack", for boss cast marks and death recaps) from SkeeveAN's Aion DPS Meter
    BossSkills {
        /// Its Backend/src/data/aion2/skill_names.json
        names: PathBuf,
        /// Our skill names, to leave out the skills they already name
        #[arg(long, default_value = "gamedata/skills.json")]
        skills: PathBuf,
        #[arg(long, default_value = "gamedata/boss-skills.json")]
        out: PathBuf,
        /// The upstream commit the file is from (recorded in the file)
        #[arg(long)]
        commit: String,
    },
    /// Make one map's picture again from Questlog's image of it (as pet-map does), and
    /// set its name in gamedata/pet-map.json: nothing else of the file changes
    PetMapPicture {
        /// The map: World_L_A, World_D_A, World_L_B, World_D_B, Abyss_Reshanta_A, _C or _D
        key: String,
        /// A folder with Questlog's image of it (<key>.webp, or tiles <key>_<x>_<y>.webp)
        #[arg(long)]
        images: PathBuf,
        #[arg(long, default_value = "gamedata/pet-map.json")]
        out: PathBuf,
    },
    /// Build gamedata/pet-map.json (where the mobs that give each pet's souls spawn, on the
    /// world and Abyss maps, for the pet map window) from SkeeveAN's Aion DPS Meter
    PetMap {
        /// Its Client/assets/aion2/pets/spawns.json
        spawns: PathBuf,
        /// Which mob types give which pet (made by pet-spawns)
        #[arg(long, default_value = "gamedata/pet-spawns.json")]
        pet_spawns: PathBuf,
        /// Questlog's map.getRegions (zone outlines), for each map's zones
        #[arg(long)]
        regions: Option<PathBuf>,
        /// A folder with Questlog's map images (<key>.webp, or tiles <key>_<x>_<y>.webp),
        /// for each map's picture (saved next to the output as petmap_<key>.jpg; Lower
        /// Reshanta's whole, as petmap_<key>.webp)
        #[arg(long)]
        images: Option<PathBuf>,
        #[arg(long, default_value = "gamedata/pet-map.json")]
        out: PathBuf,
        /// The upstream commit the file is from (recorded in the file)
        #[arg(long)]
        commit: String,
    },
    /// Build gamedata/gather-map.json (where each material and collectable is on the world
    /// and Abyss maps, for the map window's gathering side) from Questlog's interactive map
    GatherMap {
        /// Questlog's map.getMarkers
        markers: PathBuf,
        /// A folder with Questlog's item icons (<icon name>.webp), for each material's icon
        /// (saved next to the output as gather_<icon name>.png)
        #[arg(long)]
        icons: Option<PathBuf>,
        #[arg(long, default_value = "gamedata/gather-map.json")]
        out: PathBuf,
    },
    /// Build gamedata/gear.json (weapon, armour and accessory names, grades and item levels,
    /// for the gear players wear) from a scraped item database
    Gear {
        /// The scrape's items: a JSON object by item ID
        items: PathBuf,
        #[arg(long, default_value = "gamedata/gear.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/wings.json (wing names, grades and factions by wing ID, for your
    /// collection and the black market's wings) from a scraped wing database, and download
    /// their icons from NCSOFT's asset server (icons already there are kept)
    Wings {
        /// The scrape's wings: a JSON object by wing ID
        wings: PathBuf,
        #[arg(long, default_value = "gamedata/wings.json")]
        out: PathBuf,
        /// When the scrape was made (recorded in the file)
        #[arg(long)]
        scraped: String,
    },
    /// Merge the Pantheon's artworks, statues and colossi (by decoration ID, for your
    /// collection) from SkeeveAN's Aion DPS Meter into gamedata/pantheon.json, and download
    /// their icons from NCSOFT's asset server (icons already there are kept)
    Pantheon {
        /// Its Backend/src/data/aion2/pantheon.json
        pantheon: PathBuf,
        #[arg(long, default_value = "gamedata/pantheon.json")]
        out: PathBuf,
        /// The upstream commit the file is from (recorded in the file)
        #[arg(long)]
        commit: String,
    },
    /// Download each pet's portrait (for the pet tracker) from NCSOFT's asset server into
    /// gamedata as pet_<id>.png, by the icon names in a scraped pet database
    PetIcons {
        /// The scrape's pets: a JSON object by pet ID, each with its icon file name
        pets: PathBuf,
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
    },
    /// Download an icon for each skin, Theostone and other item the Black Cloud Merchant
    /// sells, from NCSOFT's asset server into gamedata as <icon>.png, by the icon names in
    /// gamedata/shop-items.json (icons already there are kept)
    ShopIcons {
        #[arg(long, default_value = "gamedata/shop-items.json")]
        items: PathBuf,
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
    },
    /// Give gamedata/gear.json each piece's icon name from a scraped item database, and
    /// download the icons from NCSOFT's asset server into gamedata as <icon>.png (icons
    /// already there, a skin's with the same artwork among them, are kept)
    GearIcons {
        /// The scrape's items: a JSON object by item ID, each with its icon file name
        items: PathBuf,
        #[arg(long, default_value = "gamedata/gear.json")]
        gear: PathBuf,
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
    },
    /// Give each material, consumable and currency in gamedata/items.json its icon name from
    /// a scraped item database, and put the icons into gamedata as <icon>.png at 48 px (the
    /// market window's), shrunk from folders of icons already downloaded from NCSOFT's asset
    /// server, else downloaded from it one at a time (icons already there are kept). Run it
    /// after item-names, gear-icons, shop-icons, pet-icons, effects, item-icons and
    /// skill-icons: an icon one of the last three lists is theirs, at their size, and only
    /// reused here. Only a 404 (or 410) means an icon is missing; any other answer stops the
    /// run, leaving items.json as it was
    MarketIcons {
        /// The scrape's items: a JSON object by item ID, each with its icon file name
        items: PathBuf,
        #[arg(long, default_value = "gamedata/items.json")]
        list: PathBuf,
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
        /// A folder of full-size icons already downloaded from NCSOFT's asset server, as
        /// <icon>.png (may be given more than once; the first that has an icon wins)
        #[arg(long)]
        from: Vec<PathBuf>,
        /// When the icons were fetched from the asset server (recorded in items.json)
        #[arg(long)]
        fetched: String,
        /// Download nothing: icons that aren't in the folders given are left out
        #[arg(long)]
        offline: bool,
    },
    /// Download the official skill icons from NCSOFT's asset server into gamedata at 96 px,
    /// by the icon names in a scrape of aion2.app's skill database, and write
    /// gamedata/skill-icons.json (which skill uses which; the app prefers them to the icons
    /// that came with the skill names)
    SkillIcons {
        /// The scrape: a JSON object of skills by ID, each with its icon file name
        scrape: PathBuf,
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
        /// When the scrape was made (recorded in skill-icons.json)
        #[arg(long)]
        scraped: String,
    },
    /// Build gamedata/effects.json (each buff's and debuff's own name and icon, often not
    /// its skill's) from a table of the game's effects, and download the icons it names
    /// from NCSOFT's asset server into gamedata
    Effects {
        /// The table: a JSON object of effects by ID, each with its name, kind (BUFF,
        /// DEBUFF, PASSIVE) and icon's name
        table: PathBuf,
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
        /// When the table was read (recorded in effects.json)
        #[arg(long)]
        read: String,
        /// Our own skill names: the effects of a skill family renamed there keep the
        /// skill's name (the table may be as out of date as the lists were)
        #[arg(long, default_value = "scripts/skill-names.json")]
        own: PathBuf,
    },
    /// Download the official icons of the Brawler's Rampage forms and chain attacks (which
    /// the skill database scrape names none for) from NCSOFT's asset server, and add them
    /// to gamedata/skill-icons.json
    BrawlerIcons {
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
    },
    /// Download icons for consumables' buffs (scrolls, potions, food) from NCSOFT's asset
    /// server into gamedata, matched to skills by name through a scraped item database
    ItemIcons {
        /// The scrape's items: a JSON object by item ID, each with its icon file name
        items: PathBuf,
        /// The game data folder (its skills.json is read; icons and item-icons.json go here)
        #[arg(long, default_value = "gamedata")]
        dir: PathBuf,
        /// When this is run (recorded in item-icons.json)
        #[arg(long)]
        fetched: String,
    },
    /// Show who was identified: your character, named players, and mob types
    Entities {
        /// A session folder or a flow folder
        path: PathBuf,
    },
    /// Find which message types contain a number (as varint, u16 or u32)
    Find {
        /// A session folder or a flow folder
        path: PathBuf,
        value: u64,
        #[arg(long, value_enum, default_value = "in")]
        side: SideArg,
    },
    /// Check HP updates (0x8d00) against the damage that lands on each entity
    Hp {
        /// A session folder or a flow folder
        path: PathBuf,
        /// List this entity's HP samples and the hits on it in order
        #[arg(long)]
        on: Option<u64>,
        /// Maximum lines to list with --on
        #[arg(long, default_value_t = 200)]
        limit: usize,
    },
    /// List every message of one type with its time and payload in hex
    Messages {
        /// A session folder or a flow folder
        path: PathBuf,
        /// Opcode in hex, e.g. 8d00, or "all" for every message (with its opcode)
        opcode: String,
        #[arg(long, value_enum, default_value = "in")]
        side: SideArg,
        /// Maximum messages to list
        #[arg(long, default_value_t = 200)]
        limit: usize,
    },
    /// Hex dump part of a flow's reassembled stream
    Dump {
        flow: PathBuf,
        #[arg(long, value_enum)]
        side: SideArg,
        /// File position to start at (the `pos` column from `chunks`)
        #[arg(long, default_value_t = 0)]
        pos: u64,
        #[arg(long, default_value_t = 256)]
        len: usize,
    },
    /// Write every message of recordings (session or flow folders) as JSON lines: the
    /// session, flow, time (us), opcode and payload in hex, for analysis elsewhere
    Export {
        /// Session folders (all their game connections) or flow folders
        paths: Vec<PathBuf>,
        #[arg(long)]
        out: PathBuf,
    },
    /// Count hits that repeat (the same bytes, or the same cast, hit and damage) and check a
    /// session for two game connections at once. Counts only: the meter drops nothing
    Dups {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
    },
    /// How the party cooldowns count your party's skills whose effect says they were used
    /// (`0x920e`): seen cast or not, and whether any use is counted twice. Numbers only
    PartyUses {
        /// Session folders (all their game connections) or flow folders
        paths: Vec<PathBuf>,
    },
    /// Turn a recording of new content into a draft for the game data: the dungeon maps and the
    /// game's names for them, the mob types our data lacks, each boss's casts, staggers and
    /// enrage limit, and what killed players. Numbers and our own names of mobs and dungeons
    /// only, no players' names. Writes nothing into the game data
    FirstNight {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        /// Write the draft to this file (default: print it)
        #[arg(long)]
        out: Option<PathBuf>,
        #[command(flatten)]
        data: DataAt,
    },
    /// List the items, skins, wings, pets and Pantheon decorations in recordings that our
    /// data lacks: what an update of the game brought. IDs and counts only, no names
    Unknown {
        /// Session folders (all their game connections) or flow folders
        #[arg(required = true)]
        paths: Vec<PathBuf>,
        /// The data to check against
        #[arg(long, default_value = "gamedata")]
        gamedata: PathBuf,
    },
    /// How each boss held up against each player in a recording's fights: parried hits from
    /// the front or side, crits outside staggers, crowd control resisted (the [boss] tab)
    Holdup {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        /// Count every player fighting nearby, not just your targets
        #[arg(long)]
        everyone: bool,
        /// Count only your party or group (targets any of you hit)
        #[arg(long, conflicts_with = "everyone")]
        party: bool,
        #[command(flatten)]
        data: DataAt,
    },
    /// Buff and debuff uptime of a fight saved by `meter --fights`: the party's buffs on
    /// each player (players as P1, P2, ... in the meter's order) and the debuffs on the
    /// main target
    Uptime {
        /// A fight's analysis (`<n>.json`)
        fight: PathBuf,
        /// Print it as JSON (what the analysis window receives)
        #[arg(long)]
        json: bool,
    },
    /// Skill intervals of a fight saved by `meter --fights`: each player's presses per button
    /// and the gaps between them, and yours with cooling, ready and idle time (players as P1,
    /// P2, ... in the meter's order)
    Intervals {
        /// A fight's analysis (`<n>.json`)
        fight: PathBuf,
        /// Only from this many seconds after the first hit
        #[arg(long, default_value_t = 0.0)]
        from: f64,
        /// Only up to this many seconds after the first hit (default: the fight's end)
        #[arg(long)]
        to: Option<f64>,
    },
    /// Follow each boss's enrage as the target frame would show it: the game's berserk
    /// times on the PC's clock, the limit, hidden after a wipe, and its Frenzy
    Enrage {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        #[command(flatten)]
        data: DataAt,
    },
    /// List the effects cleanses took off (as the party frames' cleanse marks learn them),
    /// and count every removal by its reason and every skill removal by its skill family
    Cleanses {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        #[command(flatten)]
        data: DataAt,
    },
    /// List each death of you or your party as the death popup is given it (polled every
    /// 0.25 s): when, who (an entity number), by what, in a fight or not, the HP before,
    /// the hits kept and the effects on them
    Deaths {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        #[command(flatten)]
        data: DataAt,
    },
    /// List the summon spawns that name their owner by name (`07 02 01 07`): the names,
    /// the fields between them, who has that name then (class, in view or not) and the
    /// classes of the summon's hits. Prints players' names: keep the output out of the repo
    SummonNames {
        /// A session folder (all its game connections) or a flow folder
        path: PathBuf,
        #[command(flatten)]
        data: DataAt,
    },
    /// List the Duty Mission boards (0x8d1c) in recordings: whether each reads to its end,
    /// when its offers were last drawn (always a 07:00 UTC reset so far), and whose it is
    Duty {
        /// Session folders (all their game connections) or flow folders
        paths: Vec<PathBuf>,
    },
    /// List the world events the game announces (0x6000, 0x6001) in recordings: each
    /// event's states and times, whether every message reads to its end, and the events
    /// the meter holds after each
    Events {
        /// Session folders (all their game connections) or flow folders
        paths: Vec<PathBuf>,
    },
    /// List your own trades at the trade broker in recordings, as the meter reads them:
    /// listings with their fee and market, sales, Kina collected and on which market (with the
    /// listings whose fee it fits there, and the price that works out to), purchases with their
    /// price, and which broker messages didn't read. Item names only, never a player's
    Trades {
        /// Session folders (all their game connections) or flow folders, read as one run in
        /// the order given (a listing in one can be collected in a later one)
        #[arg(required = true)]
        paths: Vec<PathBuf>,
        /// Print the trades as JSON (what the app is given, without whose they are)
        #[arg(long)]
        json: bool,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum SideArg {
    In,
    Out,
}

impl SideArg {
    fn as_str(self) -> &'static str {
        self.side().as_str()
    }

    fn side(self) -> Side {
        match self {
            SideArg::In => Side::In,
            SideArg::Out => Side::Out,
        }
    }
}

/// Where the commands that run a meter find the game's data.
#[derive(clap::Args)]
struct DataAt {
    /// The game data folder, for its boss list (npcs.json) and skills. Default: the
    /// `gamedata` in or above the current folder, else in or above this program's
    #[arg(long, value_name = "FOLDER")]
    gamedata: Option<PathBuf>,
}

/// Where a merge reads our files and writes them, and the commit theirs are from.
#[derive(clap::Args)]
struct MergeAt {
    /// Our data
    #[arg(long, default_value = "gamedata")]
    dir: PathBuf,
    /// Where to write (another folder, to look at a merge before it's made)
    #[arg(long, default_value = "gamedata")]
    out: PathBuf,
    /// The upstream commit the files are from (recorded in ours)
    #[arg(long)]
    commit: String,
}

impl MergeAt {
    fn place(self) -> merge::Place {
        merge::Place { dir: self.dir, out: self.out, commit: self.commit }
    }
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e:#}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<()> {
    match cli.cmd {
        Cmd::Devices => devices(),
        Cmd::Procs { name } => procs(name.as_deref()),
        Cmd::Capture {
            process,
            out,
            device,
            seconds,
        } => capture(LiveOptions {
            process,
            out_dir: out,
            devices: device,
            duration: seconds.map(Duration::from_secs),
            record: true,
            decode: false,
            follow_adapter: false,
        }),
        Cmd::Replay { pcap, out, local_ip } => replay(&pcap, &out, local_ip),
        Cmd::Chunks {
            flow,
            side,
            limit,
            bytes,
        } => chunks(&flow, side, limit, bytes),
        Cmd::Opcodes { path, side } => opcodes(&path, side),
        Cmd::FindText { path, text, side } => find_text(&path, &text, side),
        Cmd::Damage {
            path,
            mine,
            attacker,
            target,
            skill,
            self_target,
            limit,
        } => damage_cmd(
            &path,
            DamageFilter {
                mine,
                attacker,
                target,
                skill,
                self_target,
            },
            limit,
        ),
        Cmd::Entities { path } => entities_cmd(&path),
        Cmd::UpdateData {
            lang,
            no_icons,
            out,
            pins,
            bump,
        } => {
            let dir = match out {
                Some(d) => d,
                None => gamedata::default_dir()?,
            };
            gamedata::run(&dir, &lang, !no_icons, pins.as_deref(), bump)
        }
        Cmd::SkillDetails { input, out, scraped } => skill_details::run(&input, &out, &scraped),
        Cmd::ItemIcons { items, dir, fetched } => item_icons::run(&items, &dir, &fetched),
        Cmd::SkillIcons { scrape, dir, scraped } => skill_icons::run(&scrape, &dir, &scraped),
        Cmd::BrawlerIcons { dir } => skill_icons::run_brawler(&dir),
        Cmd::Effects { table, dir, read, own } => effects::run(&table, &dir, &read, &own),
        Cmd::Dungeons { monsters, dungeons, out, scraped } => dungeons::run(&monsters, &dungeons, &out, &scraped),
        Cmd::Pets { pets, out, scraped } => pets::run(&pets, &out, &scraped),
        Cmd::PetSpawns { pets, regions, out, commit } => pet_spawns::run(&pets, &regions, &out, &commit),
        Cmd::BossSkills { names, skills, out, commit } => boss_skills::run(&names, &skills, &out, &commit),
        Cmd::PetMapPicture { key, images, out } => pet_map::picture(&key, &images, &out),
        Cmd::PetMap { spawns, pet_spawns, regions, images, out, commit } => {
            pet_map::run(&spawns, &pet_spawns, regions.as_deref(), images.as_deref(), &out, &commit)
        }
        Cmd::GatherMap { markers, icons, out } => gather_map::run(&markers, icons.as_deref(), &out),
        Cmd::PetIcons { pets, dir } => pet_icons::run(&pets, &dir),
        Cmd::ShopIcons { items, dir } => shop_icons::run(&items, &dir),
        Cmd::GearIcons { items, gear, dir } => gear::icons(&items, &gear, &dir),
        Cmd::MarketIcons { items, list, dir, from, fetched, offline } => market_icons::run(&items, &list, &dir, &from, &fetched, offline),
        Cmd::Gear { items, out, scraped } => gear::run(&items, &out, &scraped),
        Cmd::Wings { wings, out, scraped } => wings::run(&wings, &out, &scraped),
        Cmd::Pantheon { pantheon, out, commit } => pantheon::run(&pantheon, &out, &commit),
        Cmd::ItemNames { items, out, scraped } => item_names::run(&items, &out, &scraped),
        Cmd::LineShares { items, out, data, taken, scraped } => line_shares::run(&out, &data, &taken, &items, &scraped),
        Cmd::NpcNames { npcs, out, scraped } => npc_names::run(&npcs, &out, &scraped),
        Cmd::ShopItems { items, pets, gear, theostones, out, scraped } => shop_items::run(&items, &pets, &gear, &theostones, &out, &scraped),
        Cmd::MergeShopItems { names, at } => merge::shop_items(&names, &at.place()),
        Cmd::MergeSkins { table, without, dir, out } => merge::skins(&table, &without, &dir, &out),
        Cmd::MergeGear { info, names, icons, at } => merge::gear(&info, &names, &icons, &at.place()),
        Cmd::MergeWings { wings, at } => merge::wings(&wings, &at.place()),
        Cmd::MergePets { pets, at } => merge::pets(&pets, &at.place()),
        Cmd::Theostones { items, skills, out, scraped } => theostones::run(&items, &skills, &out, &scraped),
        Cmd::Live {
            process,
            record,
            out,
            idle,
            everyone,
            party,
            seconds,
            data,
        } => with_data(&data, |d| live_cmd(d, process, record, out, idle, scope(everyone, party), seconds)),
        Cmd::Meter {
            path,
            idle,
            everyone,
            party,
            json,
            analysis,
            fights,
            data,
        } => with_data(&data, |d| meter_cmd(d, &path, idle, scope(everyone, party), json, analysis, fights.as_deref())),
        Cmd::Buffs { path, on } => buffs_cmd(&path, on),
        Cmd::Text { path, limit, data } => with_data(&data, |d| text_cmd(d, &path, limit)),
        Cmd::Find { path, value, side } => find(&path, value, side),
        Cmd::Hp { path, on, limit } => hp_cmd(&path, on, limit),
        Cmd::Messages {
            path,
            opcode,
            side,
            limit,
        } => messages_cmd(&path, &opcode, side, limit),
        Cmd::Dump { flow, side, pos, len } => dump(&flow, side, pos, len),
        Cmd::Export { paths, out } => export(&paths, &out),
        Cmd::Duty { paths } => duty_cmd(&paths),
        Cmd::Events { paths } => events_cmd(&paths),
        Cmd::Trades { paths, json } => trades_cmd(&paths, json),
        Cmd::Dups { path } => dups::run(&path),
        Cmd::PartyUses { paths } => party_uses::run(&paths),
        Cmd::FirstNight { path, out, data } => with_data(&data, |d| first_night::run(d, &path, out.as_deref())),
        Cmd::Unknown { paths, gamedata } => unknown::run(&paths, &gamedata),
        Cmd::Holdup { path, everyone, party, data } => with_data(&data, |d| holdup::run(d, &path, scope(everyone, party))),
        Cmd::Uptime { fight, json } => uptime_cmd(&fight, json),
        Cmd::Intervals { fight, from, to } => intervals_cmd(&fight, from, to),
        Cmd::Enrage { path, data } => with_data(&data, |d| enrage_cmd(d, &path)),
        Cmd::Cleanses { path, data } => with_data(&data, |d| cleanses_cmd(d, &path)),
        Cmd::Deaths { path, data } => with_data(&data, |d| deaths_cmd(d, &path)),
        Cmd::SummonNames { path, data } => with_data(&data, |d| summon_names::run(&path, &mut d.meter(15, Scope::Everyone))),
    }
}

const BOSS_LIST: &str = "npcs.json";
const SKILL_LIST: &str = "skills.json";
const MECHANICS: &str = "boss-mechanics.json";

/// What a command that runs a meter gives it of the game's data, as the app does.
struct LabData {
    /// The folder it's from.
    dir: Option<PathBuf>,
    /// Mob types that are bosses, so a fight ends on a boss's death; and the training dummies,
    /// which the data marks as bosses too but which aren't fought as one.
    bosses: Vec<u32>,
    dummies: Vec<u32>,
    /// Which skill IDs are one skill, so rows are one per skill.
    groups: meter_core::skillgroups::SkillGroups,
    mechanics: meter_core::mechanics::Book,
    /// Said at the start and again at the end: there's no boss list.
    warning: Option<String>,
    /// Said once, at the start: a line for each other file that's missing.
    notes: Vec<String>,
}

/// The game data folder: the one given, else the first `gamedata` with a boss list in or
/// above each place to start from.
fn find_data(given: Option<&Path>, starts: &[PathBuf]) -> Option<PathBuf> {
    if let Some(dir) = given {
        return Some(dir.to_path_buf());
    }
    starts.iter().flat_map(|s| s.ancestors()).map(|a| a.join("gamedata")).find(|d| d.join(BOSS_LIST).is_file())
}

impl LabData {
    /// From the folder given, else from in and above the current folder, else from in and
    /// above this program's own.
    fn load(given: Option<&Path>) -> Self {
        let program = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
        let starts: Vec<PathBuf> = std::env::current_dir().ok().into_iter().chain(program).collect();
        Self::read(find_data(given, &starts))
    }

    fn read(dir: Option<PathBuf>) -> Self {
        let json = |name: &str| -> Result<Value, String> {
            let Some(dir) = &dir else { return Err("no gamedata folder found".into()) };
            let path = dir.join(name);
            let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
        };
        let (mut bosses, mut dummies, mut warning, mut notes) = (Vec::new(), Vec::new(), None, Vec::new());
        match json(BOSS_LIST) {
            Ok(list) => {
                for (id, npc) in list["npcs"].as_object().into_iter().flatten() {
                    let Ok(id) = id.parse::<u32>() else { continue };
                    // The app's own rule for a training dummy.
                    if npc["dummy"].as_bool() == Some(true) || npc["name"].as_str().is_some_and(|n| n.contains("Training Scarecrow")) {
                        dummies.push(id);
                    } else if npc["boss"].as_bool() == Some(true) {
                        bosses.push(id);
                    }
                }
                if bosses.is_empty() {
                    let at = dir.as_ref().map(|d| d.join(BOSS_LIST).display().to_string()).unwrap_or_default();
                    warning = Some(no_bosses(&format!("{at}: no boss in it")));
                }
            }
            Err(why) => warning = Some(no_bosses(&why)),
        }
        let skills = json(SKILL_LIST).unwrap_or_else(|why| {
            notes.push(format!("no skill list ({why}): skills are put together by their IDs alone, so some rows won't be the app's"));
            Value::Null
        });
        let names = skills["skills"].as_object().into_iter().flatten();
        let groups = meter_core::skillgroups::SkillGroups::from_names(
            names.filter_map(|(id, e)| Some((id.parse().ok()?, e["name"].as_str().unwrap_or("")))),
        );
        let mechanics = json(MECHANICS).and_then(|v| serde_json::from_value(v).map_err(|e| format!("{MECHANICS}: {e}"))).unwrap_or_else(|why| {
            notes.push(format!("no boss mechanics ({why}): what the app knows of single bosses' casts is left out"));
            Default::default()
        });
        Self { dir, bosses, dummies, groups, mechanics, warning, notes }
    }

    fn meter(&self, idle_s: u64, scope: Scope) -> Meter {
        let mut m = Meter::new(idle_s * 1_000_000);
        m.set_scope(scope);
        m.set_boss_types(self.bosses.iter().copied());
        m.set_never_bosses(self.dummies.iter().copied());
        m.set_mechanics(self.mechanics.clone());
        m.set_skill_groups(self.groups.clone());
        m
    }
}

/// The warning that there's no boss list, and why, in a box that can't be missed.
fn no_bosses(why: &str) -> String {
    boxed(&[
        "WARNING: NO BOSS LIST, so these may not be the fights the app would show.",
        why,
        "Bosses are then told by the traffic alone. A fight with one it can't tell is",
        "split wherever the hitting stops, and its kill or wipe is missing.",
        "Run packet-lab from the repo, or give it the data: --gamedata <folder>",
    ])
}

fn boxed(lines: &[&str]) -> String {
    let width = lines.iter().map(|l| l.chars().count()).max().unwrap_or(0);
    let edge = format!("+{}+", "=".repeat(width + 2));
    let mut out = edge.clone();
    for l in lines {
        out.push_str(&format!("\n| {l}{} |", " ".repeat(width - l.chars().count())));
    }
    out + "\n" + &edge
}

/// Runs a command that runs a meter with the game's data, saying first what of it is missing,
/// and last, once more, if that's the boss list: what it printed may be wrong then.
fn with_data(at: &DataAt, cmd: impl FnOnce(&LabData) -> Result<()>) -> Result<()> {
    let data = LabData::load(at.gamedata.as_deref());
    if let Some(w) = &data.warning {
        eprintln!("{w}");
    }
    for note in &data.notes {
        eprintln!("{note}");
    }
    let done = cmd(&data);
    if let Some(w) = &data.warning {
        eprintln!("{w}");
    }
    done
}

/// Runs the meter over a recording and polls its death feed every 0.25 s, as the death
/// popup does, printing each death as it's told: seconds from the first message, the
/// entity (you or a number: no names), the skill and the killer's mob type, whether a
/// fight was on, the HP before the killing blow, what it hit for in all and in how many
/// hits (those that landed with the killing one), the last HP above 0, the hits kept,
/// and each effect on them (id, from a mob, stacks, left and age in ms). Then the counts.
fn deaths_cmd(data: &LabData, path: &Path) -> Result<()> {
    let m = load_recording(path)?;
    let Some(t0) = m.messages.first().map(|msg| msg.ts_us) else {
        bail!("no messages in this session");
    };
    let secs = |us: u64| us as f64 / 1e6 - t0 as f64 / 1e6;
    let mut meter = data.meter(15, Scope::Party);
    let (mut seq, mut next_poll) = (0, t0);
    let (mut told, mut fights, mut scripted, mut with_effects, mut mob_effects, mut late_ms) = (0, 0, 0, 0, 0, 0u64);
    for msg in &m.messages {
        meter.tick(msg.ts_us);
        meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        if msg.ts_us < next_poll {
            continue;
        }
        next_poll = msg.ts_us + 250_000;
        let (next, deaths) = meter.deaths_after(seq);
        seq = next;
        for f in deaths {
            let d = &f.death;
            let who = if meter.registry().is_self(d.entity) { "you".to_string() } else { d.entity.to_string() };
            println!(
                "{:9.3}  {who} died to {} (mob type {}){}; hp before {:?}, blow {:?} in {} hits, last hp {:?}, {} hits kept",
                secs(f.at_us),
                d.skill,
                d.killer_type.map_or("-".into(), |t| t.to_string()),
                if f.in_fight { " in a fight" } else { " with no fight on" },
                d.hp_before,
                d.blow,
                d.blow_hits,
                f.hp_last,
                d.hits.len(),
            );
            for e in &d.effects {
                println!("             on them: {} {}x{} left {:?} age {}", e.effect, if e.from_mob { "mob" } else { "player" }, e.stacks, e.left_ms, e.age_ms);
            }
            told += 1;
            fights += usize::from(f.in_fight);
            scripted += usize::from(d.skill == 0);
            with_effects += usize::from(!d.effects.is_empty());
            mob_effects += usize::from(d.effects.iter().any(|e| e.from_mob));
            late_ms = late_ms.max(msg.ts_us.saturating_sub(f.at_us) / 1000);
        }
    }
    println!("\n{told} deaths told ({fights} in a fight, {scripted} with no skill); {with_effects} with effects on them, {mob_effects} with a mob's; told at most {late_ms} ms after");
    Ok(())
}

/// Runs the meter over a recording and prints each effect a cleanse took off as it comes
/// (what the party frames would flash and learn from), then: the removals by reason byte,
/// the skill removals by skill family, and the cleanses by effect. Removals by a cleanse
/// skill that aren't taken for a cleanse are listed too, with why. Times are seconds from
/// the recording's first message; everyone is an entity number. Last, the party frames as
/// polled every 0.25 s with the cleanse mark on (by the game data's `cleansable.json` alone:
/// nothing learned): how often a member was marked, and the incoming damage they showed.
fn cleanses_cmd(data: &LabData, path: &Path) -> Result<()> {
    use meter_core::buffs::{parse_removals, OPCODE_BUFF_REMOVE};
    use meter_core::cleanse::{is_cleanse_skill, teaches};
    use std::collections::{BTreeMap, BTreeSet};
    let m = load_recording(path)?;
    let Some(t0) = m.messages.first().map(|msg| msg.ts_us) else {
        bail!("no messages in this session");
    };
    let secs = |us: u64| us as f64 / 1e6 - t0 as f64 / 1e6;
    let mut meter = data.meter(15, Scope::Everyone);
    let mut seq = 0;
    let mut reasons: BTreeMap<(u8, bool), usize> = BTreeMap::new();
    let mut families: BTreeMap<u32, usize> = BTreeMap::new();
    let mut cleansed: BTreeMap<u32, (usize, BTreeSet<u32>)> = BTreeMap::new();
    let mut casts: BTreeMap<u32, usize> = BTreeMap::new();
    let known: BTreeSet<u32> = data
        .dir
        .as_ref()
        .and_then(|d| std::fs::read_to_string(d.join("cleansable.json")).ok())
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["effects"].as_object().map(|o| o.keys().filter_map(|k| k.parse().ok()).collect()))
        .unwrap_or_default();
    // The polls: how many there were with the party known, with a member marked, the
    // most marked at once, a member's marked time before a cleanse took it off, and the
    // incoming damage shown.
    let (mut polls, mut marked_polls, mut most_marked, mut incoming_polls, mut most_incoming) = (0u64, 0u64, 0usize, 0u64, 0u64);
    let mut marked_since: HashMap<u64, u64> = HashMap::new();
    let mut waited: Vec<u64> = Vec::new();
    let mut next_poll = t0;
    for msg in &m.messages {
        meter.tick(msg.ts_us);
        meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        if msg.ts_us >= next_poll {
            next_poll = msg.ts_us + 250_000;
            let members: Vec<u64> = meter.party_frames().iter().filter(|f| f.hp != Some(0)).filter_map(|f| f.entity).collect();
            if !members.is_empty() {
                polls += 1;
                let marked: Vec<u64> = members.iter().copied().filter(|e| meter.effects_on(*e, msg.ts_us).iter().any(|s| known.contains(&s.effect))).collect();
                marked_polls += u64::from(!marked.is_empty());
                most_marked = most_marked.max(marked.len());
                marked_since.retain(|e, _| marked.contains(e));
                for e in &marked {
                    marked_since.entry(*e).or_insert(msg.ts_us);
                }
                let incoming = members.iter().map(|e| meter.taken_recent(*e, msg.ts_us, 3_000_000)).max().unwrap_or(0);
                incoming_polls += u64::from(incoming > 0);
                most_incoming = most_incoming.max(incoming);
            }
        }
        if msg.opcode != OPCODE_BUFF_REMOVE {
            continue;
        }
        if let Some((_, rs)) = parse_removals(&msg.payload) {
            for r in rs {
                *reasons.entry((r.reason, r.by.is_some())).or_default() += 1;
            }
        }
        let (next, removals) = meter.effects().skill_removals_since(seq);
        seq = next;
        for r in removals {
            *families.entry(r.skill / 10_000).or_default() += 1;
            if !is_cleanse_skill(r.skill) {
                continue;
            }
            let reg = meter.registry();
            let who = |e: u64| if reg.is_self(e) { "you" } else if reg.in_party(e) { "party" } else if meter.is_known_player(e) { "player" } else { "not a player" };
            let ok = teaches(&r, |e| reg.in_party(e));
            let why = if ok {
                String::new()
            } else if r.effect / 100_000 == r.skill / 10_000 {
                "  (not taken: the cleanse's own effect)".into()
            } else if r.effect_source == r.target || r.effect_source == r.by {
                "  (not taken: put on by the one it came off or the caster)".into()
            } else {
                "  (not taken: put on by you or your party)".into()
            };
            println!(
                "{:9.3}  {} off {} ({}), put on by {} ({}); by {} with {}{why}",
                secs(r.ts_us),
                r.effect,
                r.target,
                who(r.target),
                r.effect_source,
                who(r.effect_source),
                r.by,
                r.skill,
            );
            if known.contains(&r.effect) {
                if let Some(since) = marked_since.get(&r.target) {
                    waited.push(r.ts_us.saturating_sub(*since));
                }
            }
            if ok {
                let c = cleansed.entry(r.effect).or_default();
                c.0 += 1;
                c.1.insert(r.skill / 10_000);
                *casts.entry(r.skill / 10_000).or_default() += 1;
            }
        }
    }
    println!("\nremovals by reason (reason, named a skill): {reasons:?}");
    println!("skill removals by skill family: {families:?}");
    println!("cleanses by skill family: {casts:?}");
    println!("cleansed effects (effect: times, by families):");
    for (effect, (n, by)) in &cleansed {
        println!("  {effect}: {n}  {by:?}");
    }
    waited.sort_unstable();
    println!(
        "party frames, polled every 0.25 s with the party known: {polls} polls; a member marked in {marked_polls}, at most {most_marked} at once; \
         {} cleanses of a marked member, marked for {} before (median); incoming damage shown in {incoming_polls}, at most {most_incoming}",
        waited.len(),
        waited.get(waited.len() / 2).map_or("-".into(), |us| format!("{:.2} s", *us as f64 / 1e6)),
    );
    Ok(())
}

/// Runs the meter over a recording as the app does and, for each boss the game gave a
/// berserk time, prints what the target frame's enrage shows whenever that changes (the
/// boss picked as the target, a second at a time, from 30 s before its pull is told so
/// its first hits show too). Times are seconds from the recording's first message.
fn enrage_cmd(data: &LabData, path: &Path) -> Result<()> {
    let m = load_recording(path)?;
    let Some(t0) = m.messages.first().map(|msg| msg.ts_us) else {
        bail!("no messages in this session");
    };
    let secs = |us: u64| us as f64 / 1e6 - t0 as f64 / 1e6;
    let mut meter = data.meter(15, Scope::Everyone);
    // The pulls told with a berserk time, to follow each boss from a little before.
    let pulls: Vec<(u64, u64)> = m
        .messages
        .iter()
        .filter(|msg| msg.opcode == meter_core::state::OPCODE_COMBAT_STATE)
        .filter_map(|msg| meter_core::state::parse_combat_state(&msg.payload).filter(|s| s.berserk_ms.is_some()).map(|s| (msg.ts_us, s.entity)))
        .collect();
    // The boss being followed: the next to be told its time within 30 s, else the last.
    let mut boss: Option<u64> = None;
    let mut shown = String::new();
    let mut next_look = t0;
    for msg in &m.messages {
        meter.tick(msg.ts_us);
        meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        let mut look = msg.ts_us >= next_look;
        if let Some(&(_, next)) = pulls.iter().find(|(at, _)| (msg.ts_us..=msg.ts_us + 30_000_000).contains(at)) {
            look |= boss != Some(next);
            boss = Some(next);
        }
        if msg.opcode == meter_core::state::OPCODE_COMBAT_STATE {
            if let Some(s) = meter_core::state::parse_combat_state(&msg.payload) {
                if s.berserk_ms.is_some() {
                    boss = Some(s.entity);
                    let offset = meter.enrage().offset_ms();
                    println!(
                        "{:9.3}  pull of {} with a berserk time: limit {} · server clock {} the PC's",
                        secs(msg.ts_us),
                        s.entity,
                        meter.enrage().limit_ms(s.entity).map_or("not known (no ping yet)".into(), |ms| format!("{:.2} s", ms as f64 / 1e3)),
                        offset.map_or("not known against".into(), |o| format!("{:+.2} s from", o as f64 / 1e3)),
                    );
                }
                look |= Some(s.entity) == boss;
            }
        }
        look |= matches!(msg.opcode, meter_core::buffs::OPCODE_BUFF_APPLY | meter_core::buffs::OPCODE_BUFF_REMOVE);
        let Some(b) = boss else { continue };
        if !look {
            continue;
        }
        next_look = msg.ts_us + 1_000_000;
        // Picked as your target, as a player watching it would have it.
        let mut select = vec![0, 0, 0];
        select.extend(encode_varint(b));
        meter.feed(msg.ts_us, meter_core::state::OPCODE_YOUR_TARGET, &select);
        let e = meter.target().filter(|t| t.entity == b).and_then(|t| t.enrage);
        let now = match &e {
            None => "hidden".to_string(),
            Some(e) => format!(
                "{}{}{}",
                e.at_us.map_or_else(
                    || format!("in a fight, no time yet ({})", if e.pull_seen { "pull seen: the catalog's limit shows" } else { "joined under way" }),
                    |at| format!("enrage at {:.2}", secs(at))
                ),
                e.limit_s.map_or(String::new(), |l| format!(" (limit {l} s)")),
                if e.enraged { " · ENRAGED (Frenzy on it)" } else { "" },
            ),
        };
        if now != shown {
            println!("{:9.3}  {b}: {now}", secs(msg.ts_us));
            shown = now;
        }
    }
    match meter.enrage().offset_ms() {
        Some(o) => println!("server clock at the end: {:+.2} s from the PC's (the closest of the last pings)", o as f64 / 1e3),
        None => println!("no ping came back: the server's clock isn't known"),
    }
    Ok(())
}

/// A session's game connections (flows that decode into game messages), or the one flow.
fn game_flows(path: &Path) -> Result<Vec<PathBuf>> {
    if path.join("index.jsonl").is_file() {
        return Ok(vec![path.to_path_buf()]);
    }
    let mut flows = tcp_flows(path)?.0;
    flows.retain(|dir| session::read_messages(dir, Side::In).is_ok_and(|m| is_the_games(&m)));
    Ok(flows)
}

/// A session's TCP connections in the order they were opened (by their number: past 999 the
/// names don't sort that way), and how many others it has (UDP, which the game doesn't use).
fn tcp_flows(session: &Path) -> Result<(Vec<PathBuf>, usize)> {
    let (mut tcp, mut others) = (Vec::new(), 0);
    for entry in std::fs::read_dir(session.join("flows")).with_context(|| format!("{} is neither a session nor a flow folder", session.display()))? {
        let dir = entry?.path();
        if flow_name(&dir).contains("-tcp-") {
            tcp.push(dir);
        } else {
            others += 1;
        }
    }
    tcp.sort_by_cached_key(|dir| {
        let name = flow_name(dir);
        (name.split('-').next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(u32::MAX), name)
    });
    Ok((tcp, others))
}

fn flow_name(dir: &Path) -> String {
    dir.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// Fewer messages than this are too few to tell a connection of the game's by: a web
/// connection loses the framing almost at once, but a few "messages" can come of it.
const FEW: usize = 20;

fn is_the_games(m: &FlowMessages) -> bool {
    m.messages.len() >= FEW && m.resyncs * 10 < m.messages.len() as u64
}

/// How cleanly a connection splits into game messages, as `session::find_game_flow` has it.
fn cleanness(m: &FlowMessages) -> i64 {
    m.messages.len() as i64 - 100 * m.resyncs as i64
}

fn told(flow: &Path, m: &FlowMessages) -> String {
    format!(
        "{}: {} messages ({} gaps, {} framing resyncs, {} bad bundles)",
        flow_name(flow),
        m.messages.len(),
        m.gaps,
        m.resyncs,
        m.bad_bundles
    )
}

/// A session's connections, each read once.
struct Survey {
    /// The game's, in the order they were opened. When none is for sure, the one that splits
    /// best, if any does at all.
    game: Vec<(PathBuf, FlowMessages)>,
    /// What was left out and why, a line each.
    left_out: Vec<String>,
}

impl Survey {
    fn of(session: &Path) -> Result<Self> {
        let (flows, not_tcp) = tcp_flows(session)?;
        let (mut game, mut others, mut left_out) = (Vec::new(), Vec::new(), Vec::new());
        for dir in flows {
            match session::read_messages(&dir, Side::In) {
                Ok(m) if is_the_games(&m) => game.push((dir, m)),
                Ok(m) => others.push((dir, m)),
                Err(e) => left_out.push(format!("{}: can't be read ({e:#})", flow_name(&dir))),
            }
        }
        if game.is_empty() {
            let best = (0..others.len()).rev().max_by_key(|i| cleanness(&others[*i].1)).filter(|i| cleanness(&others[*i].1) > 0);
            game.push(others.remove(best.with_context(|| format!("no game connection found in {}", session.display()))?));
        }
        // The many small ones (web and local connections) in one line, the rest each.
        let (few, lost): (Vec<_>, Vec<_>) = others.into_iter().partition(|(_, m)| m.messages.len() < FEW);
        for (dir, m) in &lost {
            left_out.push(format!("{}: not the game's (the framing was lost {} times in {} messages)", flow_name(dir), m.resyncs, m.messages.len()));
        }
        if let Some(most) = few.iter().map(|(_, m)| m.messages.len()).max() {
            left_out.push(format!("{} TCP connection(s) with too little to be the game's (under {FEW} messages; the most: {most})", few.len()));
        }
        if not_tcp > 0 {
            left_out.push(format!("{not_tcp} connection(s) that aren't TCP, as the game's are"));
        }
        Ok(Survey { game, left_out })
    }
}

/// A recording's messages as the app's meter would have been given them: every game
/// connection's (there's a new one at each login and zone change), in time order.
struct Recording {
    messages: Vec<TimedMessage>,
    /// Which of `flows` each message came on.
    from: Vec<usize>,
    flows: Vec<PathBuf>,
    /// What each of `flows` lost.
    lost: Vec<Lost>,
}

/// What's missing of a connection's traffic: gaps in it, times the framing was lost, and
/// bundles that wouldn't unpack.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Lost {
    gaps: u64,
    resyncs: u64,
    bad_bundles: u64,
}

impl Lost {
    fn of(m: &FlowMessages) -> Self {
        Self { gaps: m.gaps, resyncs: m.resyncs, bad_bundles: m.bad_bundles }
    }

    fn is_empty(&self) -> bool {
        self.gaps + self.resyncs + self.bad_bundles == 0
    }
}

/// Reads every game connection of a session, or the one flow given, and says on stderr which
/// were read and which left out.
fn load_recording(path: &Path) -> Result<Recording> {
    if path.join("index.jsonl").is_file() {
        let m = session::read_messages(path, Side::In)?;
        eprintln!("{}", told(path, &m));
        return Ok(Recording { from: vec![0; m.messages.len()], lost: vec![Lost::of(&m)], messages: m.messages, flows: vec![path.to_path_buf()] });
    }
    let survey = Survey::of(path)?;
    eprintln!("{} game connection(s), read as one in time order:", survey.game.len());
    for (dir, m) in &survey.game {
        eprintln!("read      {}", told(dir, m));
    }
    for line in &survey.left_out {
        eprintln!("left out  {line}");
    }
    let lost = survey.game.iter().map(|(_, m)| Lost::of(m)).collect();
    let (flows, read): (Vec<_>, Vec<_>) = survey.game.into_iter().map(|(dir, m)| (dir, m.messages)).unzip();
    let (from, messages) = in_time_order(read).into_iter().unzip();
    Ok(Recording { messages, from, flows, lost })
}

/// Connections' messages as one run, each with its connection's place in the list: by time,
/// each connection's own in the order they came, and at the same time the earlier
/// connection's first.
fn in_time_order(connections: Vec<Vec<TimedMessage>>) -> Vec<(usize, TimedMessage)> {
    let mut out = Vec::with_capacity(connections.iter().map(Vec::len).sum());
    let mut rest: Vec<_> = connections.into_iter().map(|c| c.into_iter().peekable()).collect();
    while let Some((_, i)) = rest.iter_mut().enumerate().filter_map(|(i, c)| Some((c.peek()?.ts_us, i))).min() {
        out.extend(rest[i].next().map(|m| (i, m)));
    }
    out
}

fn export(paths: &[PathBuf], out: &Path) -> Result<()> {
    let mut w = std::io::BufWriter::new(File::create(out)?);
    let mut total = 0usize;
    for path in paths {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        for flow in game_flows(path)? {
            let flow_name = flow.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let m = session::read_messages(&flow, Side::In)?;
            for msg in &m.messages {
                let hex: String = msg.payload.iter().map(|b| format!("{b:02x}")).collect();
                writeln!(w, "{}", serde_json::json!({ "s": name, "f": flow_name, "t": msg.ts_us, "o": msg.opcode, "p": hex }))?;
            }
            total += m.messages.len();
            eprintln!("{name} / {flow_name}: {} messages", m.messages.len());
        }
    }
    w.flush()?;
    println!("done: {total} messages written to {}", out.display());
    Ok(())
}

/// One connection's messages, for the commands that look at them raw: the flow given, or the
/// one of a session's game connections that splits best, naming the others on stderr.
fn load_messages(path: &Path, side: SideArg) -> Result<(PathBuf, FlowMessages)> {
    if path.join("index.jsonl").is_file() {
        let m = session::read_messages(path, side.side())?;
        eprintln!("{}", told(path, &m));
        return Ok((path.to_path_buf(), m));
    }
    let mut game = Survey::of(path)?.game;
    let best = (0..game.len()).rev().max_by_key(|i| cleanness(&game[*i].1)).context("no game connection found")?;
    let (flow, mut m) = game.remove(best);
    if let SideArg::Out = side {
        m = session::read_messages(&flow, Side::Out)?;
    }
    eprintln!("{}", told(&flow, &m));
    if !game.is_empty() {
        eprintln!("only that one is read; this session's other game connections (give one's folder to read it):");
        for (dir, m) in &game {
            eprintln!("  {} ({} messages received)", dir.display(), m.messages.len());
        }
    }
    Ok((flow, m))
}

fn opcodes(path: &Path, side: SideArg) -> Result<()> {
    let (_, m) = load_messages(path, side)?;
    let mut by_op: HashMap<u16, (u64, u64)> = HashMap::new();
    for msg in &m.messages {
        let e = by_op.entry(msg.opcode).or_default();
        e.0 += 1;
        e.1 += msg.payload.len() as u64;
    }
    let mut rows: Vec<_> = by_op.into_iter().collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r.1 .0));
    println!("{:>8} {:>8} {:>9}", "opcode", "count", "avg size");
    for (op, (count, bytes)) in rows {
        println!("{op:#08x} {count:>8} {:>9.1}", bytes as f64 / count as f64);
    }
    Ok(())
}

fn find_text(path: &Path, text: &str, side: SideArg) -> Result<()> {
    let (_, m) = load_messages(path, side)?;
    let utf8 = text.as_bytes().to_vec();
    let utf16: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let at = |hay: &[u8], needle: &[u8]| hay.windows(needle.len()).position(|w| w == needle);
    let mut found = 0;
    for (i, msg) in m.messages.iter().enumerate() {
        let hit = at(&msg.payload, &utf8).map(|p| (p, "utf-8")).or_else(|| at(&msg.payload, &utf16).map(|p| (p, "utf-16le")));
        let Some((pos, enc)) = hit else { continue };
        found += 1;
        println!("#{i} opcode {:#06x}, {} bytes, {enc} at {pos}:", msg.opcode, msg.payload.len());
        for (row, chunk) in msg.payload.chunks(16).enumerate() {
            let hex: Vec<String> = chunk.iter().map(|b| format!("{b:02x}")).collect();
            let ascii: String = chunk.iter().map(|&b| if (0x20..0x7f).contains(&b) { b as char } else { '.' }).collect();
            println!("  {:04x}  {:<47}  {ascii}", row * 16, hex.join(" "));
        }
    }
    println!("{found} message(s) with {text:?}");
    Ok(())
}

struct DamageFilter {
    mine: bool,
    attacker: Option<u64>,
    target: Option<u64>,
    skill: Option<u32>,
    self_target: bool,
}

struct Scan {
    registry: Registry,
    /// (capture time µs, event)
    events: Vec<(u64, DamageEvent)>,
    parsed: u64,
    partial: u64,
    unreadable: u64,
}

/// Runs every message through the entity registry in order and collects damage events.
/// Names often arrive after the first hits, so labels use what's known at the end.
fn scan_session(path: &Path) -> Result<Scan> {
    let (_, m) = load_messages(path, SideArg::In)?;
    let mut s = Scan {
        registry: Registry::default(),
        events: Vec::new(),
        parsed: 0,
        partial: 0,
        unreadable: 0,
    };
    for msg in &m.messages {
        if msg.opcode != protocol::OPCODE_DAMAGE {
            s.registry.observe(msg.opcode, &msg.payload);
            continue;
        }
        match damage::parse(&msg.payload) {
            Some(ev) => {
                s.parsed += 1;
                if !ev.fully_parsed {
                    s.partial += 1;
                }
                s.events.push((msg.ts_us, ev));
            }
            None => s.unreadable += 1,
        }
    }
    Ok(s)
}

fn describe_self(r: &Registry) -> String {
    match (r.self_id(), r.self_name()) {
        (Some(id), Some(name)) => format!("you: {name} (entity {id})"),
        (Some(id), None) => format!("you: entity {id} (name arrives on the next zone change or login)"),
        _ => "you: not identified in this capture".into(),
    }
}

/// Fits a label in a column, counting characters rather than bytes.
fn col(s: &str, width: usize) -> String {
    let n = s.chars().count();
    if n > width {
        let mut t: String = s.chars().take(width - 1).collect();
        t.push('…');
        t
    } else {
        format!("{s}{}", " ".repeat(width - n))
    }
}

fn damage_cmd(path: &Path, filter: DamageFilter, limit: usize) -> Result<()> {
    let Scan {
        registry: reg,
        events,
        parsed,
        partial,
        unreadable: failed,
    } = scan_session(path)?;
    println!("{}\n", describe_self(&reg));
    if filter.mine && reg.self_id().is_none() {
        bail!("--mine needs your character, which wasn't identified in this capture");
    }
    let t0 = events.first().map(|(t, _)| *t).unwrap_or(0);

    struct Totals {
        hits: u64,
        total: u64,
        max: u64,
        first: u64,
        last: u64,
    }
    let mut per_attacker: HashMap<u64, Totals> = HashMap::new();
    let mut listed = 0usize;

    println!(
        "{:>9}  {} -> {} {:>10} {:>4} {:>8}  flags",
        "time (s)",
        col("attacker", 18),
        col("target", 18),
        "skill",
        "hit",
        "damage"
    );
    for (ts, ev) in &events {
        let Some(dmg) = ev.damage else { continue };
        if ev.is_self() != filter.self_target
            || (filter.mine && !reg.is_self(ev.attacker))
            || filter.attacker.is_some_and(|a| a != ev.attacker)
            || filter.target.is_some_and(|t| t != ev.target)
            || filter.skill.is_some_and(|s| s != ev.skill)
        {
            continue;
        }
        let t = per_attacker.entry(ev.attacker).or_insert(Totals {
            hits: 0,
            total: 0,
            max: 0,
            first: *ts,
            last: *ts,
        });
        t.hits += 1;
        t.total += dmg;
        t.max = t.max.max(dmg);
        t.last = *ts;
        if listed < limit {
            listed += 1;
            println!(
                "{:>9.3}  {} -> {} {:>10} {:>4} {:>8}  {:#06x}{}",
                (ts - t0) as f64 / 1e6,
                col(&reg.label(ev.attacker), 18),
                col(&reg.label(ev.target), 18),
                ev.skill,
                ev.hit,
                dmg,
                ev.flags,
                if ev.fully_parsed { "" } else { " (partly decoded)" }
            );
        }
    }
    if listed == limit {
        println!("... (stopped listing at --limit {limit})");
    }

    println!("\n0x3804 messages: {parsed} parsed, {partial} only partly decoded, {failed} unreadable\n");
    let mut rows: Vec<_> = per_attacker.into_iter().collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r.1.total));
    println!(
        "{} {:>8} {:>6} {:>11} {:>8} {:>9} {:>9}",
        col("attacker", 20),
        "entity",
        "hits",
        "total",
        "max",
        "active s",
        "dps"
    );
    for (id, t) in rows.iter().take(15) {
        let secs = ((t.last - t.first) as f64 / 1e6).max(1.0);
        let marker = if reg.is_self(*id) { "▶ " } else { "  " };
        println!(
            "{marker}{} {id:>8} {:>6} {:>11} {:>8} {:>9.1} {:>9.0}",
            col(&reg.label(*id), 18),
            t.hits,
            t.total,
            t.max,
            secs,
            t.total as f64 / secs
        );
    }
    Ok(())
}

fn scope(everyone: bool, party: bool) -> Scope {
    match (everyone, party) {
        (true, _) => Scope::Everyone,
        (_, true) => Scope::Party,
        _ => Scope::Mine,
    }
}

fn render_meter(snap: &Snapshot) -> String {
    let mut out = String::new();
    let you = match (&snap.self_name, snap.self_id) {
        (Some(n), _) => n.clone(),
        (None, Some(id)) => format!("entity {id}"),
        _ => "not identified yet".into(),
    };
    out.push_str(&format!("you: {you}\n"));
    let Some(e) = &snap.encounter else {
        out.push_str("\nno fight yet — hit something\n");
        return out;
    };
    out.push_str(&format!(
        "\n{} {:>5.0}s  {}{}  total {}  ({}/s)\n\n",
        if e.active { "● fighting".to_string() } else { format!("■ ended ({})", e.end.map_or("?".into(), |x| format!("{x:?}").to_lowercase())) },
        e.duration_s,
        e.target.as_deref().unwrap_or("?"),
        if e.target_count > 1 {
            format!(" +{} more", e.target_count - 1)
        } else {
            String::new()
        },
        human_num(e.total_damage),
        human_num(e.total_dps as u64)
    ));
    if let Some(event) = &e.map_event {
        out.push_str(&format!("   in {event}\n"));
    }
    for d in &e.deaths {
        out.push_str(&format!(
            "☠ {} died at {:.0}s (killed by {} with {}): {:.1}s to death, {} direct, {} over time, {} healed
",
            d.name,
            d.at_s,
            d.killer.as_deref().or(d.killer_type.map(|_| "a mob")).unwrap_or("?"),
            d.skill,
            d.time_to_death_s,
            human_num(d.direct),
            human_num(d.over_time),
            human_num(d.healed),
        ));
    }
    out.push_str(&format!(
        "   {} {:>5} {:>9} {:>9} {:>6} {:>5} {:>8}\n",
        col("player", 18),
        "class",
        "dps",
        "damage",
        "share",
        "hits",
        "max hit"
    ));
    for (i, p) in e.players.iter().take(12).enumerate() {
        let class = p.class_code.map(|c| c.to_string()).unwrap_or_default();
        out.push_str(&format!(
            "{:>2}{}{} {:>5} {:>9} {:>9} {:>5.1}% {:>5} {:>8}\n",
            i + 1,
            if p.is_self { "▶" } else { " " },
            col(&p.name, 18),
            class,
            human_num(p.dps as u64),
            human_num(p.damage),
            p.share * 100.0,
            p.hits,
            human_num(p.max_hit)
        ));
    }
    if let Some(me) = e.players.iter().find(|p| p.is_self) {
        let o = &me.outcomes;
        out.push_str(&format!(
            "\nyou: {} casts, {} hits ({} counting multi-hit parts)\n",
            o.casts, me.hits, o.multi_hits
        ));
        out.push_str(&format!("   {}\n", outcome_line(o, me.hits)));
        out.push_str(&format!(
            "\n   {:>10}  {:>9} {:>6} {:>5} {:>5} {:>6} {:>6}  {:>6} {:>6} {:>6} {:>6} {:>6}  {:>7} {:>7}\n",
            "skill", "damage", "share", "casts", "hits", "multi", "crit", "double", "perf", "back", "front", "", "min", "max"
        ));
        for s in me.skills.iter() {
            let o = &s.outcomes;
            let pct = |n: u64| format!("{:5.1}%", n as f64 * 100.0 / s.hits.max(1) as f64);
            out.push_str(&format!(
                "   {:>10}  {:>9} {:>5.1}% {:>5} {:>5} {:>6} {:>6}  {:>6} {:>6} {:>6} {:>6} {:>6}  {:>7} {:>7}\n",
                s.skill,
                human_num(s.damage),
                s.share * 100.0,
                o.casts,
                s.hits,
                pct(o.multi),
                pct(o.crits),
                pct(o.double),
                pct(o.perfect),
                pct(o.back),
                pct(o.front),
                "",
                human_num(s.min),
                human_num(s.max)
            ));
        }
    }
    out
}

/// "crit 46.0%  back 37.7%  front 25.7%  perfect 19.2%  double 4.9%", out of `hits`.
fn outcome_line(o: &meter_core::meter::Outcomes, hits: u64) -> String {
    let pct = |n: u64| n as f64 * 100.0 / hits.max(1) as f64;
    format!(
        "crit {:.1}%  back {:.1}%  front {:.1}%  perfect {:.1}%  double {:.1}%  multi {:.1}%",
        pct(o.crits),
        pct(o.back),
        pct(o.front),
        pct(o.perfect),
        pct(o.double),
        pct(o.multi)
    )
}

fn human_num(n: u64) -> String {
    match n {
        0..10_000 => n.to_string(),
        10_000..1_000_000 => format!("{:.1}K", n as f64 / 1e3),
        _ => format!("{:.2}M", n as f64 / 1e6),
    }
}

fn live_cmd(data: &LabData, process: String, record: bool, out: PathBuf, idle: u64, scope: Scope, seconds: Option<u64>) -> Result<()> {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&stop);
    ctrlc::set_handler(move || flag.store(true, Ordering::Relaxed)).context("installing Ctrl+C handler")?;

    let opts = LiveOptions {
        process,
        out_dir: out,
        devices: Vec::new(),
        duration: seconds.map(Duration::from_secs),
        record,
        decode: true,
        follow_adapter: false,
    };
    let mut meter = data.meter(idle, scope);
    let mut last_render = std::time::Instant::now();
    let mut status = String::from("starting…");
    let mut last_wait = String::new();
    live::run(&opts, &stop, |ev| {
        match ev {
            LiveEvent::Waiting(msg) => {
                if msg != last_wait {
                    println!("{msg}... (Ctrl+C to cancel)");
                    last_wait = msg;
                }
                return;
            }
            LiveEvent::Started { devices, .. } => status = format!("capturing on {}", devices.join(", ")),
            LiveEvent::Warning(msg) => status = format!("warning: {msg}"),
            LiveEvent::Status(s) if s.dropped > 0 => {
                status = format!("capturing — {} packets dropped (numbers may be low)", s.dropped)
            }
            LiveEvent::Status(s) if s.overlapping > 0 => {
                status = format!("capturing — two game connections at once: {} messages (numbers may be high)", s.overlapping)
            }
            LiveEvent::Status(_) => {}
            LiveEvent::Messages(msgs) => {
                for m in &msgs {
                    meter.feed(m.ts_us, m.opcode, &m.payload);
                }
            }
            LiveEvent::Finished { .. } => return,
        }
        meter.tick(live::now_us());
        if last_render.elapsed() >= Duration::from_millis(500) {
            last_render = std::time::Instant::now();
            // Clear the screen and draw from the top.
            print!("\x1b[2J\x1b[H{}\n{status}  (Ctrl+C to stop)\n", render_meter(&meter.snapshot()));
        }
    })?;
    println!("\n{}", render_meter(&meter.snapshot()));
    Ok(())
}

fn meter_cmd(data: &LabData, path: &Path, idle: u64, scope: Scope, json: bool, analysis: bool, fights: Option<&Path>) -> Result<()> {
    let m = load_recording(path)?;
    if let Some(dir) = fights {
        std::fs::create_dir_all(dir)?;
    }
    let mut meter = data.meter(idle, scope);
    let mut seen = 0;
    if analysis {
        for msg in &m.messages {
            meter.tick(msg.ts_us);
            meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        }
        let now = m.messages.last().map_or(0, |msg| msg.ts_us);
        println!("{}", serde_json::to_string_pretty(&meter.analysis(now))?);
        return Ok(());
    }
    if json {
        for msg in &m.messages {
            meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        }
        println!("{}", serde_json::to_string_pretty(&meter.snapshot())?);
        return Ok(());
    }
    let mut cubes = Vec::new();
    for msg in &m.messages {
        meter.tick(msg.ts_us);
        if meter.encounters_completed() > seen {
            seen = meter.encounters_completed();
            println!("── fight {seen} ──\n{}", render_meter(&meter.snapshot()));
            if let (Some(dir), Some(a)) = (fights, meter.analysis(msg.ts_us)) {
                std::fs::write(dir.join(format!("{seen}.json")), serde_json::to_string(&a)?)?;
            }
        }
        meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        // The last fight corrected after it ended (a summon's owner came late), as the app
        // replaces what it saved of it.
        for f in meter.take_finished().into_iter().filter(|f| f.replaces.is_some()) {
            let n = meter.encounters_completed();
            if let (Some(dir), Some(a)) = (fights, &f.analysis) {
                std::fs::write(dir.join(format!("{n}.json")), serde_json::to_string(a)?)?;
            }
            let mut snap = meter.snapshot();
            snap.encounter = Some(f.view);
            println!("── fight {n} corrected after it ended (a summon's owner came after) ──\n{}", render_meter(&snap));
        }
        for i in meter.take_instances() {
            println!("{}", render_stay(&i));
        }
        for g in meter.take_soul_gains() {
            let next = match g.next_level_souls {
                _ if !g.known => "progress not known yet".to_string(),
                Some(n) => format!("{}/{n} to level {}", g.souls, g.level + 1),
                None => "top level".to_string(),
            };
            println!("◆ pet {} soul +{} · {next}", g.pet, g.gained);
        }
        if matches!(msg.opcode, meter_core::cubes::OPCODE_OBJECT_SPAWN | meter_core::cubes::OPCODE_OBJECT_DESPAWN) {
            let now = meter.cubes(msg.ts_us);
            if now != cubes {
                for c in &now {
                    let place = match (c.distance_m, c.bearing, c.rise_m) {
                        (Some(d), Some(b), Some(r)) => format!("{d} m at {b}°, {r:+} m"),
                        _ => "where you are not known".into(),
                    };
                    println!("◇ cube {:?}{} · {place}", c.look, if c.opened { " (opened)" } else { "" });
                }
                if now.is_empty() {
                    println!("◇ no cubes in view");
                }
                cubes = now;
            }
        }
    }
    let snap = meter.snapshot();
    if snap.encounter.as_ref().is_some_and(|e| e.active) {
        println!("── fight {} (still going when the capture ended) ──", seen + 1);
    }
    println!("{}", render_meter(&snap));
    // A reflect's tick with no hit is a form no recording has shown yet: not counted.
    let alone = meter.reflect_ticks_alone();
    if alone > 0 {
        println!("⚠ {alone} reflect tick(s) had no reflected hit (not counted)");
    }
    Ok(())
}

/// A map stay as it changed: when it started and completed, and each stage's start (seconds
/// after you entered).
fn render_stay(i: &meter_core::dungeon::Instance) -> String {
    let after = |t: u64| format!("+{:.0}s", t.saturating_sub(i.entered_us) as f64 / 1e6);
    let stages: Vec<String> = i.stages.iter().take_while(|t| **t != 0).map(|t| after(*t)).collect();
    format!(
        "◆ map {} entered {}  started {}  stages [{}]  completed {}",
        i.map,
        i.entered_us,
        i.started_us.map_or("-".into(), after),
        stages.join(" "),
        i.completed_us.map_or("-".into(), after),
    )
}

/// The combat text's events over a recording: each kind's count and total, and the last
/// `limit` of them; and how many of your hits landed from where (the attack direction).
fn text_cmd(data: &LabData, path: &Path, limit: usize) -> Result<()> {
    use meter_core::combattext::{Kind, TextEvent};
    let m = load_recording(path)?;
    let mut meter = data.meter(15, Scope::Mine);
    let mut seen = 0;
    let mut all: Vec<TextEvent> = Vec::new();
    // The attack direction widget's answers: how many of each, and how often it cleared.
    let (mut turn, mut from) = (0, std::collections::BTreeMap::<String, u32>::new());
    let start = m.messages.first().map_or(0, |msg| msg.ts_us);
    for msg in &m.messages {
        meter.tick(msg.ts_us);
        meter.feed(msg.ts_us, msg.opcode, &msg.payload);
        if meter.combat_text().last() != seen {
            all.extend(meter.combat_text().since(seen, usize::MAX));
            seen = meter.combat_text().last();
        }
        let direction = meter.attack_direction();
        if direction.seq() != turn {
            turn = direction.seq();
            let what = direction.last(false).map_or("cleared".to_string(), |h| format!("{:?}{}", h.from, if h.boss { " (boss)" } else { "" }));
            *from.entry(what).or_default() += 1;
        }
    }
    println!("attack direction: {from:?}");
    for kind in [Kind::Dealt, Kind::Taken, Kind::Healed, Kind::Heal] {
        let of: Vec<&TextEvent> = all.iter().filter(|e| e.kind == kind).collect();
        let misses = of.iter().filter(|e| e.miss.is_some()).count();
        println!(
            "{kind:?}: {} events, total {}, {} crits, {} ticks, {} misses",
            of.len(),
            of.iter().map(|e| e.amount).sum::<u64>(),
            of.iter().filter(|e| e.crit).count(),
            of.iter().filter(|e| e.tick).count(),
            misses
        );
    }
    for e in &all[all.len().saturating_sub(limit)..] {
        let mut marks = Vec::new();
        for (on, mark) in [(e.crit, "crit"), (e.back, "back"), (e.front, "front"), (e.perfect, "perfect"), (e.double, "double"), (e.tick, "tick"), (e.fall, "fall"), (e.drain, "life steal")] {
            if on {
                marks.push(mark.to_string());
            }
        }
        if let Some(miss) = e.miss {
            marks.push(format!("{miss:?}").to_lowercase());
        }
        if e.hits > 1 {
            marks.push(format!("x{}", e.hits));
        }
        println!("{:>9.2}s  {:<6} {:>9}  skill {:<9} other {:<7} {}", (e.ts_us - start) as f64 / 1e6, format!("{:?}", e.kind), e.amount, e.skill, e.other, marks.join(" "));
    }
    Ok(())
}

fn buffs_cmd(path: &Path, on: Option<u64>) -> Result<()> {
    let (_, m) = load_messages(path, SideArg::In)?;
    let mut effects = meter_core::buffs::EffectTracker::default();
    for msg in &m.messages {
        effects.feed(msg.ts_us, msg.opcode, &msg.payload);
    }
    let Some(t0) = m.messages.first().map(|msg| msg.ts_us) else {
        bail!("no messages in this session");
    };
    let t1 = m.messages.last().map_or(t0, |msg| msg.ts_us);
    let spans: Vec<_> = effects
        .spans(t0, t1)
        .into_iter()
        .filter(|s| on.is_none_or(|id| s.target == id))
        .collect();
    println!("{} effect spans{}", spans.len(), on.map(|id| format!(" on {id}")).unwrap_or_default());
    // "said": how long the game's messages said it would last (what a bar counts down),
    // next to how long it did ("length": to its remove).
    println!("{:>8} {:>8} {:>7} {:>8}  {:>8} {:>10} {:>10} {:>8}", "start", "end", "length", "said", "target", "skill", "effect", "source");
    let secs = |us: u64| format!("{:.2}s", us.saturating_sub(t0) as f64 / 1e6);
    for s in spans {
        let (end, len) = match s.end_us {
            Some(e) => (secs(e), format!("{:.2}s", (e - s.start_us) as f64 / 1e6)),
            None => ("(open)".into(), String::new()),
        };
        let said = match s.duration_ms {
            0 => "-".into(),
            meter_core::buffs::NO_END_MS => "no end".into(),
            ms => format!("{:.2}s", f64::from(ms) / 1e3),
        };
        println!(
            "{:>8} {:>8} {:>7} {:>8}  {:>8} {:>10} {:>10} {:>8}",
            secs(s.start_us),
            end,
            len,
            said,
            s.target,
            s.skill.map(|k| k.to_string()).unwrap_or_else(|| "-".into()),
            s.effect,
            s.source
        );
    }
    Ok(())
}

/// A saved fight's uptime as the analysis window shows it, players by number (no names).
fn uptime_cmd(path: &Path, json: bool) -> Result<()> {
    let a: meter_core::meter::Analysis = serde_json::from_slice(&std::fs::read(path)?)?;
    // The game data's names for effects and skills, which tell buffs apart, found as the app
    // finds them (a skill's form by its base), less the names you gave.
    let read = |file: &str| -> serde_json::Value { std::fs::read(format!("gamedata/{file}")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() };
    let (effects, skills) = (read("effects.json"), read("skills.json"));
    let named = |v: &serde_json::Value| v.as_str().filter(|n| !n.trim().is_empty()).map(str::to_string);
    let u = meter_core::uptime::uptime(&a, &[], |id| named(&effects["names"][id.to_string()]), |id| {
        [id, id - id % 100, id - id % 10_000].iter().find_map(|k| named(&skills["skills"][k.to_string()]["name"]))
    });
    if json {
        println!("{}", serde_json::to_string(&u)?);
        return Ok(());
    }
    let pct = |ms: u32, of: u32| if of == 0 { "-".to_string() } else { format!("{:.1}%", f64::from(ms) * 100.0 / f64::from(of)) };
    let who = |id: u64| match u.players.iter().position(|p| p.id == id) {
        Some(i) => format!("P{}", i + 1),
        None => "other".to_string(),
    };
    println!("{:.1} s, {} effects, {} deaths", f64::from(u.end_ms) / 1000.0, a.effects.len(), a.view.deaths.len());
    for (i, p) in u.players.iter().enumerate() {
        let class = a.view.players.iter().chain(&a.view.healing).find(|r| r.id == p.id).and_then(|r| r.class_name.clone()).unwrap_or_default();
        let timed = if p.timed { "" } else { " (deaths not timed)" };
        println!("P{} {class}: alive {:.1} s, {} deaths{timed}", i + 1, f64::from(p.alive_ms) / 1000.0, p.deaths);
    }
    println!("party buffs: % of alive time (% of the fight) per player");
    for row in &u.party {
        let cells: Vec<String> = u
            .players
            .iter()
            .map(|p| match row.cells.iter().find(|c| c.player == p.id) {
                Some(c) => format!("{} {} ({})", who(p.id), pct(c.alive_ms, p.alive_ms), pct(c.fight_ms, u.end_ms)),
                None => format!("{} -", who(p.id)),
            })
            .collect();
        println!("  {} {:?}  {}", row.group, row.effects, cells.join("  "));
    }
    if let Some(target) = a.view.target_id {
        println!("debuffs on the main target: % of the fight, by caster");
        for row in u.debuffs.iter().filter(|r| r.target == target) {
            let by: Vec<String> = row.by.iter().map(|s| format!("{} {}", who(s.source), pct(s.ms, row.of_ms))).collect();
            println!("  {} {:?} {}  {}", row.group, row.effects, pct(row.ms, row.of_ms), by.join(", "));
        }
    }
    Ok(())
}

/// A saved fight's skill intervals as the analysis window shows them, players by number.
fn intervals_cmd(path: &Path, from: f64, to: Option<f64>) -> Result<()> {
    let a: meter_core::meter::Analysis = serde_json::from_slice(&std::fs::read(path)?)?;
    if !a.presses.kept {
        println!("no cast data (saved before presses were kept)");
        return Ok(());
    }
    let skills: serde_json::Value = std::fs::read("gamedata/skills.json").ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let name = |id: u32| {
        [id, id - id % 100, id - id % 10_000]
            .iter()
            .find_map(|k| skills["skills"][k.to_string()]["name"].as_str().filter(|n| !n.trim().is_empty()).map(str::to_string))
            .unwrap_or_else(|| id.to_string())
    };
    let ms = |s: f64| (s * 1000.0).round().max(0.0) as u32;
    let (from_ms, to_ms) = (ms(from), to.map_or_else(|| ms(a.view.duration_s), ms));
    let s = |v: Option<u32>| v.map_or("-".to_string(), |v| format!("{:.1}", f64::from(v) / 1000.0));
    println!("{:.1} s to {:.1} s; {} presses kept, {} cooling spans", f64::from(from_ms) / 1000.0, f64::from(to_ms) / 1000.0, a.presses.casts.len(), a.presses.cooling.len());
    let mut seen = std::collections::HashSet::new();
    for (i, p) in a.view.players.iter().chain(&a.view.healing).filter(|p| seen.insert(p.id)).enumerate() {
        let r = meter_core::intervals::report(&a.presses, p.id, p.is_self, from_ms, to_ms);
        if r.rows.iter().all(|row| row.casts == 0) {
            continue;
        }
        let class = p.class_name.clone().unwrap_or_default();
        println!("P{} {class}{}", i + 1, if p.is_self { " (you)" } else { "" });
        for row in r.rows.iter().filter(|row| row.casts > 0 || row.pressed_before) {
            let charges = row.charges.map_or(String::new(), |c| format!(" charges {c} (out {}x)", row.out_of_charges));
            println!(
                "  {:<28} {:>3} presses  gap avg {:>5} max {:>5}  cd {:>5}  cooling {:>5}  ready {:>5}{charges}",
                name(row.skill).chars().take(28).collect::<String>(),
                if row.pressed_before { "before".to_string() } else { row.casts.to_string() },
                s(row.avg_gap_ms),
                s(row.max_gap_ms),
                s(row.cooldown_ms),
                s(row.cooling_ms),
                s(row.ready_ms)
            );
        }
        if p.is_self {
            let never: Vec<String> = r.rows.iter().filter(|row| row.unpressed).map(|row| name(row.button)).collect();
            println!("  idle {} s in {} gaps of {:.1} s or more; longest gap {} s", s(r.idle_ms), r.idle_gaps.unwrap_or(0), f64::from(meter_core::intervals::IDLE_GAP_MS) / 1000.0, s(r.longest_gap_ms));
            println!("  your skills never pressed (passives too): {}", never.join(", "));
        }
    }
    Ok(())
}

fn entities_cmd(path: &Path) -> Result<()> {
    let Scan {
        registry: reg,
        events,
        ..
    } = scan_session(path)?;
    println!("{}\n", describe_self(&reg));

    let mut damage_by: HashMap<u64, u64> = HashMap::new();
    for (_, ev) in &events {
        if let (Some(d), false) = (ev.damage, ev.is_self()) {
            *damage_by.entry(ev.attacker).or_default() += d;
        }
    }

    let mut players: Vec<_> = reg.players().collect();
    players.sort_by_cached_key(|p| p.1.to_lowercase());
    println!("players named: {}", players.len());
    for (id, name) in &players {
        let dealt = damage_by.get(id).copied().unwrap_or(0);
        println!("  {} entity {id:>6}   damage dealt {dealt:>10}", col(name, 20));
    }

    let mut by_type: HashMap<u32, u32> = HashMap::new();
    for (_, t) in reg.mobs() {
        *by_type.entry(t).or_default() += 1;
    }
    let mut types: Vec<_> = by_type.into_iter().collect();
    types.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    println!("\nmobs seen: {} ({} types)", reg.mobs().count(), types.len());
    for (t, n) in types.iter().take(20) {
        println!("  type {t:>9}  ×{n}");
    }

    let unnamed = damage_by
        .keys()
        .filter(|id| !reg.is_self(**id) && reg.player_name(**id).is_none() && reg.mob_type(**id).is_none())
        .count();
    println!("\nattackers with no spawn seen (were already nearby when capture started): {unnamed}");
    Ok(())
}

fn find(path: &Path, value: u64, side: SideArg) -> Result<()> {
    let (_, m) = load_messages(path, side)?;
    let mut encodings: Vec<(&str, Vec<u8>)> = vec![("varint", encode_varint(value))];
    if value <= u16::MAX as u64 {
        encodings.push(("u16", (value as u16).to_le_bytes().to_vec()));
    }
    if value <= u32::MAX as u64 {
        encodings.push(("u32", (value as u32).to_le_bytes().to_vec()));
    }

    let mut hits: HashMap<(u16, &str, usize), u64> = HashMap::new();
    for msg in &m.messages {
        for (name, pat) in &encodings {
            let mut from = 0;
            while let Some(i) = find_bytes(&msg.payload[from..], pat) {
                *hits.entry((msg.opcode, *name, from + i)).or_default() += 1;
                from += i + 1;
            }
        }
    }
    if hits.is_empty() {
        println!("{value} not found in any message");
        return Ok(());
    }
    let mut rows: Vec<_> = hits.into_iter().collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    println!("{:>8} {:>7} {:>8} {:>6}", "opcode", "as", "offset", "count");
    for ((op, name, off), count) in rows.into_iter().take(25) {
        println!("{op:#08x} {name:>7} {off:>8} {count:>6}");
    }
    println!("(offset = bytes after the opcode)");
    Ok(())
}

fn encode_varint(mut v: u64) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return out;
        }
        out.push(b | 0x80);
    }
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn devices() -> Result<()> {
    let np = Npcap::load()?;
    println!("{}\n", np.version());
    for (i, d) in np.devices()?.iter().enumerate() {
        let tag = if d.loopback { "  (loopback)" } else { "" };
        println!("[{i}] {}{tag}", d.label());
        println!("     {}", d.name);
        if !d.addrs.is_empty() {
            let addrs: Vec<String> = d.addrs.iter().map(|a| a.to_string()).collect();
            println!("     {}", addrs.join(", "));
        }
    }
    Ok(())
}

fn procs(name: Option<&str>) -> Result<()> {
    let all = conns::processes()?;
    let tcp = conns::tcp_connections()?;
    let udp = conns::udp_endpoints()?;
    let internet = |c: &TcpConn| c.state == TcpConn::ESTABLISHED && !c.remote.ip().is_loopback();

    let mut rows: Vec<_> = all
        .iter()
        .filter(|p| p.pid != 0)
        .filter(|p| name.is_none_or(|n| p.name.to_lowercase().contains(&n.to_lowercase())))
        .map(|p| {
            let t: Vec<&TcpConn> = tcp.iter().filter(|c| c.pid == p.pid).collect();
            let u: Vec<_> = udp.iter().filter(|e| e.pid == p.pid).collect();
            let live = t.iter().filter(|c| internet(c)).count();
            (p, t, u, live)
        })
        .filter(|(_, _, _, live)| name.is_some() || *live > 0)
        .collect();
    rows.sort_by(|a, b| b.3.cmp(&a.3).then(a.0.name.cmp(&b.0.name)));

    if rows.is_empty() {
        match name {
            Some(n) => println!("no running process name contains \"{n}\""),
            None => println!("no process has an internet connection right now"),
        }
        return Ok(());
    }
    for (p, t, u, live) in rows {
        println!(
            "{:>7}  {}  ({live} internet TCP, {} TCP total, {} UDP)",
            p.pid,
            p.name,
            t.len(),
            u.len()
        );
        if name.is_some() {
            for c in t {
                println!("           tcp {:<22} -> {:<22} {}", c.local, c.remote, c.state_name());
            }
            for e in u {
                println!("           udp {}", e.local);
            }
        }
    }
    Ok(())
}

fn capture(opts: LiveOptions) -> Result<()> {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&stop);
    ctrlc::set_handler(move || flag.store(true, Ordering::Relaxed)).context("installing Ctrl+C handler")?;

    let mut last_wait = String::new();
    live::run(&opts, &stop, |ev| match ev {
        LiveEvent::Waiting(msg) => {
            if msg != last_wait {
                println!("{msg}... (Ctrl+C to cancel)");
                last_wait = msg;
            }
        }
        LiveEvent::Started {
            session_dir,
            devices,
            processes,
        } => {
            let names: Vec<String> = processes.iter().map(|p| format!("{} ({})", p.name, p.pid)).collect();
            println!("capturing {}", names.join(", "));
            println!("adapter(s): {}", devices.join(", "));
            if let Some(dir) = session_dir {
                println!("saving to {}", dir.display());
            }
            println!("press Ctrl+C to stop\n");
        }
        LiveEvent::Warning(msg) => eprintln!("warning: {msg}"),
        LiveEvent::Messages(_) => {}
        LiveEvent::Status(s) => {
            let drop_note = if s.dropped > 0 {
                format!("  DROPPED {} (expect gaps)", s.dropped)
            } else {
                String::new()
            };
            println!(
                "[{:>5}s] sockets {} tcp/{} udp | flows {} | in {} | out {} | gaps {}{drop_note}",
                s.elapsed.as_secs(),
                s.game_tcp,
                s.game_udp,
                s.stats.flows_opened,
                human(s.stats.bytes_in),
                human(s.stats.bytes_out),
                human(s.stats.gap_bytes),
            );
        }
        LiveEvent::Finished { session_dir, stats } => {
            println!(
                "\nstopped. {} packets, {} flows, {} in, {} out, {} lost to gaps",
                stats.packets_matched,
                stats.flows_opened,
                human(stats.bytes_in),
                human(stats.bytes_out),
                human(stats.gap_bytes)
            );
            if let Some(dir) = session_dir {
                println!("session: {}", dir.display());
                println!("next: packet-lab damage \"{}\" --mine", dir.display());
            }
        }
    })?;
    Ok(())
}

fn replay(pcap: &Path, out: &Path, mut local_ips: Vec<IpAddr>) -> Result<()> {
    if local_ips.is_empty() {
        local_ips = session_local_ips(pcap);
    }
    let file = File::open(pcap).with_context(|| format!("opening {}", pcap.display()))?;
    let mut reader = PcapReader::new(BufReader::new(file))?;
    let linktype = reader.linktype() as i32;

    let stem = pcap
        .parent()
        .and_then(|p| p.file_name())
        .or(pcap.file_stem())
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "pcap".into());
    let dir = out.join(format!(
        "replay-{stem}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_secs()
    ));
    let rec = Recorder::create(
        &dir,
        &json!({ "replay_of": pcap.display().to_string(), "local_ips": local_ips.iter().map(|i| i.to_string()).collect::<Vec<_>>() }),
    )?;
    let mut pipeline = Pipeline::new(
        Matcher::Any {
            local_ips: local_ips.into_iter().collect::<HashSet<_>>(),
        },
        Some(rec),
    );

    let mut last_ts = 0;
    let mut skipped = 0u64;
    while let Some((ts, frame)) = reader.next_packet()? {
        last_ts = ts;
        match decode::link_payload(linktype, &frame) {
            Some(ip) => pipeline.ingest(ts, ip)?,
            None => skipped += 1,
        }
    }
    let stats = pipeline.finish(last_ts + 1)?;
    println!(
        "{} packets ({} non-IP skipped), {} flows, {} in, {} out, {} lost to gaps",
        stats.packets_seen,
        skipped,
        stats.flows_opened,
        human(stats.bytes_in),
        human(stats.bytes_out),
        human(stats.gap_bytes)
    );
    println!("session: {}", dir.display());
    Ok(())
}

/// Our IPs from a session.json next to the pcap, if there is one.
fn session_local_ips(pcap: &Path) -> Vec<IpAddr> {
    let Some(meta) = pcap
        .parent()
        .map(|d| d.join("session.json"))
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
    else {
        return Vec::new();
    };
    meta["local_ips"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str()?.parse().ok()).collect())
        .unwrap_or_default()
}

fn chunks(flow: &Path, side: Option<SideArg>, limit: usize, bytes: usize) -> Result<()> {
    let index = BufReader::new(
        File::open(flow.join("index.jsonl")).with_context(|| format!("{} is not a flow folder", flow.display()))?,
    );
    let mut files = [
        File::open(flow.join("in.bin"))?,
        File::open(flow.join("out.bin"))?,
    ];
    let mut t0: Option<u64> = None;
    let mut printed = 0;
    println!("{:>11}  {:<4} {:<5} {:>9} {:>7}  first bytes", "time (s)", "side", "kind", "pos", "len");
    for line in index.lines() {
        let rec: Value = serde_json::from_str(&line?)?;
        let rec_side = rec["side"].as_str().unwrap_or("");
        if side.is_some_and(|s| s.as_str() != rec_side) {
            continue;
        }
        let t = rec["t"].as_u64().unwrap_or(0);
        let rel = (t - *t0.get_or_insert(t)) as f64 / 1e6;
        let kind = rec["kind"].as_str().unwrap_or("?");
        match kind {
            "data" | "dgram" => {
                let pos = rec["pos"].as_u64().unwrap_or(0);
                let len = rec["len"].as_u64().unwrap_or(0) as usize;
                let f = &mut files[if rec_side == "in" { 0 } else { 1 }];
                let mut buf = vec![0u8; len.min(bytes)];
                f.seek(SeekFrom::Start(pos))?;
                f.read_exact(&mut buf)?;
                let more = if len > bytes { " …" } else { "" };
                println!(
                    "{rel:>11.3}  {rec_side:<4} {kind:<5} {pos:>9} {len:>7}  {}{more}  |{}|",
                    hex(&buf),
                    ascii(&buf)
                );
            }
            "gap" => println!(
                "{rel:>11.3}  {rec_side:<4} GAP   {} bytes missing at stream offset {}",
                rec["len"],
                rec["off"]
            ),
            other => println!("{rel:>11.3}  {rec_side:<4} {}", other.to_uppercase()),
        }
        printed += 1;
        if printed >= limit {
            println!("... (stopped at --limit {limit})");
            break;
        }
    }
    Ok(())
}

/// Walks the stream in order. Between two HP samples of an entity, its HP should fall by
/// the damage (0x3804 and 0x3805, heals excluded) that landed on it in between.
fn hp_cmd(path: &Path, on: Option<u64>, limit: usize) -> Result<()> {
    let (_, m) = load_messages(path, SideArg::In)?;
    let start = m.messages.first().map_or(0, |x| x.ts_us);
    #[derive(Default)]
    struct Track {
        samples: u64,
        last: Option<u64>,
        since: u64,
        hits_since: u64,
        exact: u64,
        rises: u64,
        other: u64,
        min: u64,
        max: u64,
        fell: u64,
        fell_damage: u64,
        at_ratio: u64,
        spawn_max: Option<u64>,
        zero_at: Option<u64>,
    }
    let mut tracks: HashMap<u64, Track> = HashMap::new();
    let mut listed = 0usize;
    for msg in &m.messages {
        let t = msg.ts_us.saturating_sub(start) as f64 / 1e6;
        let hit = match msg.opcode {
            protocol::OPCODE_DAMAGE => damage::parse(&msg.payload),
            protocol::OPCODE_DOT => damage::parse_dot(&msg.payload),
            meter_core::hp::OPCODE_MOB_SPAWN => {
                let Some((e, hp, max)) = meter_core::hp::parse_spawn_hp(&msg.payload) else { continue };
                if on == Some(e) && listed < limit {
                    println!("{t:9.3}  HP {hp:>9}  of {max} (spawn)");
                    listed += 1;
                }
                let tr = tracks.entry(e).or_insert(Track { min: u64::MAX, ..Default::default() });
                tr.spawn_max = Some(max);
                tr.last = Some(hp);
                tr.since = 0;
                tr.hits_since = 0;
                continue;
            }
            meter_core::hp::OPCODE_HP => {
                let Some(u) = meter_core::hp::parse_hp(&msg.payload) else { continue };
                let tr = tracks.entry(u.entity).or_insert(Track { min: u64::MAX, ..Default::default() });
                let verdict = match tr.last {
                    None => "first",
                    Some(prev) if prev.checked_sub(u.hp) == Some(tr.since) && tr.hits_since > 0 => {
                        tr.exact += 1;
                        "= damage"
                    }
                    Some(prev) if u.hp > prev => {
                        tr.rises += 1;
                        "rise"
                    }
                    Some(prev) if prev == u.hp && tr.hits_since == 0 => "same",
                    Some(prev) if u.hp > 1 && tr.hits_since > 0 => {
                        tr.fell += prev - u.hp;
                        tr.fell_damage += tr.since;
                        // Mobs and dummies lose 4.5 HP per point of damage shown.
                        let scaled = tr.since as f64 * 4.5;
                        if ((prev - u.hp) as f64 - scaled).abs() <= scaled * 0.005 {
                            tr.at_ratio += 1;
                        }
                        tr.other += 1;
                        "differs"
                    }
                    Some(_) => {
                        tr.other += 1;
                        "differs"
                    }
                };
                if on == Some(u.entity) && listed < limit {
                    let drop = tr.last.map_or(0, |p| p as i64 - u.hp as i64);
                    println!(
                        "{t:9.3}  HP {:>9}  fell {drop:>8}  damage since {:>8} ({} hits)  {verdict}",
                        u.hp, tr.since, tr.hits_since
                    );
                    listed += 1;
                }
                tr.samples += 1;
                tr.min = tr.min.min(u.hp);
                tr.max = tr.max.max(u.hp);
                if u.hp == 0 && tr.zero_at.is_none() {
                    tr.zero_at = Some(msg.ts_us.saturating_sub(start) / 1000);
                }
                tr.last = Some(u.hp);
                tr.since = 0;
                tr.hits_since = 0;
                continue;
            }
            _ => continue,
        };
        let Some(ev) = hit else { continue };
        let Some(dmg) = ev.damage else { continue };
        if ev.is_heal() {
            continue;
        }
        if let Some(tr) = tracks.get_mut(&ev.target) {
            tr.since += dmg;
            tr.hits_since += 1;
        }
        if on == Some(ev.target) && listed < limit {
            println!("{t:9.3}      {:>9}  hit by #{} skill {} for {dmg}", "", ev.attacker, ev.skill);
            listed += 1;
        }
    }
    if on.is_some() {
        return Ok(());
    }
    let mut rows: Vec<_> = tracks.into_iter().filter(|(_, t)| t.samples > 1).collect();
    rows.sort_by_key(|(_, t)| std::cmp::Reverse(t.samples));
    println!(
        "{:>8} {:>7} {:>9} {:>9} {:>9} {:>8} {:>6} {:>8} {:>6} {:>6}  died",
        "entity", "samples", "min", "max", "spawn max", "=damage", "rises", "differs", "×4.5", "ratio"
    );
    for (e, t) in rows {
        let died = t.zero_at.map_or(String::new(), |ms| format!("at {:.1}s", ms as f64 / 1000.0));
        let ratio = if t.fell_damage > 0 {
            format!("{:.3}", t.fell as f64 / t.fell_damage as f64)
        } else {
            String::new()
        };
        println!(
            "{e:>8} {:>7} {:>9} {:>9} {:>9} {:>8} {:>6} {:>8} {:>6} {ratio:>6}  {died}",
            t.samples,
            t.min,
            t.max,
            t.spawn_max.map_or(String::new(), |m| m.to_string()),
            t.exact, t.rises, t.other, t.at_ratio
        );
    }
    Ok(())
}

fn messages_cmd(path: &Path, opcode: &str, side: SideArg, limit: usize) -> Result<()> {
    let op = match opcode {
        "all" => None,
        _ => Some(
            u16::from_str_radix(opcode.trim_start_matches("0x"), 16)
                .with_context(|| format!("{opcode} is not a hex opcode"))?,
        ),
    };
    let (_, m) = load_messages(path, side)?;
    let start = m.messages.first().map_or(0, |x| x.ts_us);
    for (shown, msg) in m.messages.iter().filter(|x| op.is_none_or(|op| x.opcode == op)).enumerate() {
        if shown == limit {
            println!("…");
            break;
        }
        let t = msg.ts_us.saturating_sub(start) as f64 / 1e6;
        let tag = if op.is_none() { format!("{:04x}  ", msg.opcode) } else { String::new() };
        println!("{t:9.3}  {tag}{:>4}  {}", msg.payload.len(), hex(&msg.payload));
    }
    Ok(())
}

fn dump(flow: &Path, side: SideArg, pos: u64, len: usize) -> Result<()> {
    let path = flow.join(format!("{}.bin", side.as_str()));
    let mut f = File::open(&path).with_context(|| format!("opening {}", path.display()))?;
    let size = f.metadata()?.len();
    if pos >= size {
        bail!("position {pos} is past the end of {} ({size} bytes)", path.display());
    }
    f.seek(SeekFrom::Start(pos))?;
    let mut buf = vec![0u8; len.min((size - pos) as usize)];
    f.read_exact(&mut buf)?;
    for (i, row) in buf.chunks(16).enumerate() {
        println!("{:08x}  {:<48}  |{}|", pos + i as u64 * 16, hex(row), ascii(row));
    }
    Ok(())
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(" ")
}

fn ascii(b: &[u8]) -> String {
    b.iter()
        .map(|&c| if c.is_ascii_graphic() || c == b' ' { c as char } else { '.' })
        .collect()
}

fn human(n: u64) -> String {
    match n {
        0..1024 => format!("{n} B"),
        1024..1_048_576 => format!("{:.1} KB", n as f64 / 1024.0),
        _ => format!("{:.1} MB", n as f64 / 1_048_576.0),
    }
}

/// A time as `2026-12-11 07:00:00.000 UTC` (ms since 1970).
fn utc(ms: u64) -> String {
    // Days to a civil date (Howard Hinnant's days_from_civil, backwards).
    let z = (ms / 86_400_000) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let t = ms % 86_400_000;
    format!("{year}-{month:02}-{day:02} {:02}:{:02}:{:02}.{:03} UTC", t / 3_600_000, t / 60_000 % 60, t / 1000 % 60, t % 1000)
}

fn duty_cmd(paths: &[PathBuf]) -> Result<()> {
    use meter_core::duty::{parse_duty_board, DAILY_RESET_MS, DAY_MS, OPCODE_DUTY_BOARD};
    let (mut boards, mut read, mut at_reset, mut owned) = (0, 0, 0, 0);
    for path in paths {
        for flow in game_flows(path)? {
            let name = flow.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let m = session::read_messages(&flow, Side::In)?;
            let start = m.messages.first().map_or(0, |x| x.ts_us);
            let mut meter = Meter::default();
            for msg in &m.messages {
                meter.feed(msg.ts_us, msg.opcode, &msg.payload);
                let t = |us: u64| us.saturating_sub(start) as f64 / 1e6;
                if msg.opcode == OPCODE_DUTY_BOARD {
                    boards += 1;
                    match parse_duty_board(&msg.payload) {
                        Some(b) => {
                            read += 1;
                            at_reset += usize::from(b.refreshed_ms % DAY_MS == DAILY_RESET_MS);
                            let state4 = b.missions.iter().filter(|x| x.state == 4).count();
                            println!(
                                "{name} {:9.3}  read  head {},{}  {} missions ({state4} in state 4)  refreshed {}",
                                t(msg.ts_us),
                                b.head.0,
                                b.head.1,
                                b.missions.len(),
                                utc(b.refreshed_ms)
                            );
                        }
                        None => println!("{name} {:9.3}  NOT READ ({} bytes)", t(msg.ts_us), msg.payload.len()),
                    }
                }
                for o in meter.take_contents().duty {
                    owned += usize::from(o.owner.is_some());
                    println!(
                        "{name} {:9.3}  the board of {:.3} goes to {}",
                        t(msg.ts_us),
                        t(o.at_us),
                        o.owner.as_deref().unwrap_or("nobody known")
                    );
                }
            }
        }
    }
    println!("{boards} boards: {read} read to the end, {at_reset} refreshed at 07:00 UTC, {owned} given to a character");
    Ok(())
}

fn events_cmd(paths: &[PathBuf]) -> Result<()> {
    use meter_core::worldevents::{invasion_place, is_invasion, parse_event_state, parse_events_now, EventChange, OPCODE_EVENTS_NOW, OPCODE_EVENT_STATE};
    let (mut lists, mut changes, mut unread, mut invasions) = (0, 0, 0, 0);
    let show = |e: &meter_core::worldevents::WorldEvent| {
        let what = if is_invasion(e.id) { invasion_place(e.id).unwrap_or("invasion, not named") } else { "" };
        format!(
            "{} state {} from {} for {} s (cycle {}) {what}",
            e.id,
            e.state,
            utc(e.from_ms),
            (e.to_ms - e.from_ms) / 1000,
            utc(e.cycle_ms)
        )
    };
    for path in paths {
        for flow in game_flows(path)? {
            let name = flow.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let m = session::read_messages(&flow, Side::In)?;
            let mut meter = Meter::default();
            for msg in &m.messages {
                meter.feed(msg.ts_us, msg.opcode, &msg.payload);
                let at = utc(msg.ts_us / 1000);
                match msg.opcode {
                    OPCODE_EVENTS_NOW => match parse_events_now(&msg.payload) {
                        Some(list) => {
                            lists += 1;
                            println!("{name} {at}  on now: {}", list.len());
                            for e in &list {
                                println!("{name} {at}    {}", show(e));
                            }
                        }
                        None => {
                            unread += 1;
                            println!("{name} {at}  on now: NOT READ ({} bytes)", msg.payload.len());
                        }
                    },
                    OPCODE_EVENT_STATE => match parse_event_state(&msg.payload) {
                        Some(EventChange::On(e)) => {
                            changes += 1;
                            invasions += usize::from(is_invasion(e.id) && e.state == 1);
                            println!("{name} {at}  on: {}", show(&e));
                        }
                        Some(EventChange::Off(id)) => {
                            changes += 1;
                            println!("{name} {at}  over: {id}");
                        }
                        None => {
                            unread += 1;
                            println!("{name} {at}  change: NOT READ ({} bytes)", msg.payload.len());
                        }
                    },
                    _ => continue,
                }
                let held: Vec<String> = meter.world_events().iter().map(|e| format!("{}/{}", e.id, e.state)).collect();
                println!("{name} {at}  the meter holds [{}]", held.join(", "));
            }
        }
    }
    println!("{lists} lists of events on and {changes} changes read, {unread} not read; {invasions} invasion entries opened");
    Ok(())
}

/// Item names by item ID from `gamedata` (in or above the current folder): items.json, then
/// gear.json, then shop-items.json. Empty when it isn't there.
fn item_names() -> HashMap<u32, String> {
    let mut names = HashMap::new();
    let Some(dir) = std::env::current_dir().ok().and_then(|d| d.ancestors().map(|a| a.join("gamedata")).find(|p| p.join("items.json").exists()))
    else {
        return names;
    };
    for (file, key) in [("items.json", "items"), ("gear.json", "gear"), ("shop-items.json", "items")] {
        let Some(json) = std::fs::read_to_string(dir.join(file)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
        for (id, e) in json[key].as_object().into_iter().flatten() {
            if let (Ok(id), Some(name)) = (id.parse::<u32>(), e["name"].as_str()) {
                names.entry(id).or_insert_with(|| name.to_string());
            }
        }
    }
    names
}

/// A number with thousands separators: 1,979,988.
fn grouped(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn trades_cmd(paths: &[PathBuf], json: bool) -> Result<()> {
    use meter_core::trades::{market_of, parse_status, sale_prices, Market, TradeEvent, TradeKind, OPCODE_BOUGHT, OPCODE_COLLECTED, OPCODE_LISTED, OPCODE_SOLD, OPCODE_STATUS};
    let names = item_names();
    let (mut messages, mut statuses, mut unread_statuses, mut moved, mut apart) = (0usize, 0usize, 0usize, 0usize, 0usize);
    let mut all: Vec<(String, TradeEvent)> = Vec::new();
    let mut flows = Vec::new();
    for path in paths {
        flows.extend(game_flows(path)?);
    }
    for flow in flows {
        let name = flow.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let m = session::read_messages(&flow, Side::In)?;
        let mut meter = Meter::default();
        for msg in &m.messages {
            meter.feed(msg.ts_us, msg.opcode, &msg.payload);
            match msg.opcode {
                OPCODE_LISTED | OPCODE_BOUGHT | OPCODE_SOLD | OPCODE_COLLECTED => messages += 1,
                OPCODE_STATUS => match parse_status(&msg.payload) {
                    Some(s) => {
                        statuses += 1;
                        moved += usize::from(s.entries.iter().any(|e| e.value != 0));
                        // Entries' times that differ: some stop at your first trade of a kind.
                        apart += usize::from(s.entries.windows(2).any(|w| w[0].at_ms != w[1].at_ms));
                    }
                    None => unread_statuses += 1,
                },
                _ => continue,
            }
            all.extend(meter.take_trades().into_iter().map(|e| (name.clone(), e)));
        }
        all.extend(meter.flush_trades().into_iter().map(|e| (name.clone(), e)));
    }
    if json {
        // Without `owner`: whose a trade was is a character's name.
        let rows: Vec<Value> = all
            .iter()
            .map(|(flow, e)| {
                json!({ "flow": flow, "kind": e.kind, "at_us": e.at_us, "id": e.id, "item": e.item,
                        "item_name": e.item.and_then(|i| names.get(&i)), "count": e.count, "kina": e.kina,
                        "place": e.place, "market": e.place.and_then(market_of) })
            })
            .collect();
        println!("{}", serde_json::to_string_pretty(&rows)?);
        return Ok(());
    }
    let item = |e: &TradeEvent| match (e.item, e.count) {
        (Some(i), count) => format!(
            "{} ({i}) x{}",
            names.get(&i).map_or("not in our item data", String::as_str),
            count.map_or("?".to_string(), |c| c.to_string())
        ),
        (None, _) => "item not known".to_string(),
    };
    let kina = |k: Option<u64>| k.map_or("not known".to_string(), |k| format!("{} Kina", grouped(k)));
    // Where a listing went, or a collection paid out: its `0xe265`'s or `0xe270`'s last u16.
    let place = |p: Option<u16>| match (p, p.and_then(market_of)) {
        (_, Some(Market::Server { id })) => format!("on server {id}"),
        (_, Some(Market::World)) => "on the World Market".to_string(),
        (Some(p), None) => format!("place {p} (not known)"),
        (None, None) => "place not read".to_string(),
    };
    // The listings a collection can be fitted to: those whose fee was read and whose market
    // is one we know (each market pays out its own share), with when they were made.
    let fees: Vec<(&str, u64, Market, u64)> = all
        .iter()
        .filter(|(_, e)| e.kind == TradeKind::Listed)
        .filter_map(|(_, e)| Some((e.id.as_str(), e.kina?, e.place.and_then(market_of)?, e.at_us)))
        .collect();
    let price = |(lo, hi): (u64, u64)| if lo == hi { grouped(lo) } else { format!("{} to {}", grouped(lo), grouped(hi)) };
    let mut count = HashMap::new();
    for (flow, e) in &all {
        *count.entry(e.kind).or_insert(0usize) += 1;
        let at = utc(e.at_us / 1000);
        let what = match e.kind {
            TradeKind::Listed => format!("listed     {}  fee {}  {}", item(e), kina(e.kina), place(e.place)),
            TradeKind::Sold => format!("sold       {}  (no price is sent)", item(e)),
            TradeKind::Bought => format!("bought     {}  paid {}", item(e), kina(e.kina)),
            TradeKind::Collected => {
                // Which earlier listings' fees this Kina fits, at 2 % and the market's share,
                // on the collection's market (on each listing's own when the collection's
                // isn't known), and the price that works out to: a lead, not the game's word.
                let on = e.place.and_then(market_of);
                let fits: Vec<String> = e
                    .kina
                    .map(|k| {
                        fees.iter()
                            .filter(|(_, _, m, at)| *at <= e.at_us && (e.place.is_none() || on == Some(*m)))
                            .filter_map(|(id, f, m, _)| Some(format!("{id}: a price of {}", price(sale_prices(*f, k, *m)?))))
                            .collect()
                    })
                    .unwrap_or_default();
                let lead = if fits.is_empty() { String::new() } else { format!("  (fits the fee of {})", fits.join(", ")) };
                format!("collected  {}  {}{lead}", kina(e.kina), place(e.place))
            }
        };
        println!("{flow} {at}  {what}  [{}]", e.id);
    }
    let n = |k| count.get(&k).copied().unwrap_or(0);
    let with = |k, f: fn(&TradeEvent) -> bool| all.iter().filter(|(_, e)| e.kind == k && f(e)).count();
    println!(
        "{messages} trade messages: {} listed ({} with item, count and fee), {} sold, {} collected ({} with their Kina), {} bought ({} with price, {} with item and count); {} not read",
        n(TradeKind::Listed),
        with(TradeKind::Listed, |e| e.item.is_some() && e.count.is_some() && e.kina.is_some()),
        n(TradeKind::Sold),
        n(TradeKind::Collected),
        with(TradeKind::Collected, |e| e.kina.is_some()),
        n(TradeKind::Bought),
        with(TradeKind::Bought, |e| e.kina.is_some()),
        with(TradeKind::Bought, |e| e.item.is_some() && e.count.is_some()),
        messages - all.len()
    );
    println!("{statuses} broker status blocks (0xe262) read, {unread_statuses} not; {moved} with a value other than 0, {apart} whose entries' times differ");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::SocketAddr;
    use std::sync::atomic::AtomicUsize;

    /// A folder of a test's own (the process's number and a counter), gone when it ends.
    pub(crate) struct Scratch(PathBuf);

    impl Scratch {
        pub(crate) fn new() -> Self {
            static MADE: AtomicUsize = AtomicUsize::new(0);
            let n = MADE.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("packet-lab-{}-{n}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        /// A folder in it, with a `gamedata` holding this boss list if there's one.
        pub(crate) fn folder(&self, name: &str, npcs: Option<Value>) -> PathBuf {
            let dir = self.0.join(name);
            std::fs::create_dir_all(&dir).unwrap();
            if let Some(npcs) = npcs {
                std::fs::create_dir_all(dir.join("gamedata")).unwrap();
                std::fs::write(dir.join("gamedata").join(BOSS_LIST), json!({ "npcs": npcs }).to_string()).unwrap();
            }
            dir
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    fn one_boss(id: u32) -> Option<Value> {
        Some(json!({ id.to_string(): { "name": "Madeup the Boss", "boss": true }, "5": { "name": "Madeup Rat" } }))
    }

    #[test]
    fn the_boss_list_is_looked_for_from_the_current_folder_then_from_the_programs() {
        let s = Scratch::new();
        let (repo, program) = (s.folder("repo", one_boss(7)), s.folder("program", one_boss(8)));
        let deep = s.folder("repo/a/b", None);
        let bin = s.folder("program/target/release", None);
        let bare = s.folder("bare", None);
        // In and above the current folder first.
        let data = LabData::read(find_data(None, &[deep, bin.clone()]));
        assert_eq!((data.dir, data.bosses, data.warning), (Some(repo.join("gamedata")), vec![7], None));
        // Nothing there: in and above the program's own.
        let data = LabData::read(find_data(None, &[bare.clone(), bin]));
        assert_eq!((data.dir, data.bosses, data.warning), (Some(program.join("gamedata")), vec![8], None));
        // The one given is the one used, whatever else there is; and with no list in it, that's said.
        let data = LabData::read(find_data(Some(&program.join("gamedata")), std::slice::from_ref(&repo)));
        assert_eq!(data.bosses, [8]);
        let data = LabData::read(find_data(Some(&bare), &[repo]));
        assert!(data.bosses.is_empty() && data.warning.is_some());
    }

    #[test]
    fn no_boss_list_at_all_is_said_in_a_box() {
        let data = LabData::read(None);
        assert!(data.bosses.is_empty());
        let warning = data.warning.unwrap();
        assert!(warning.contains("NO BOSS LIST") && warning.contains("--gamedata <folder>"));
        let widths: HashSet<usize> = warning.lines().map(|l| l.chars().count()).collect();
        assert_eq!(widths.len(), 1, "{warning}");
        // A line for the skills, one for the mechanics.
        assert_eq!(data.notes.len(), 2);
        assert!(data.notes.iter().all(|n| !n.contains('\n')));
    }

    #[test]
    fn a_list_with_no_boss_in_it_is_no_boss_list_and_dummies_are_never_bosses() {
        let s = Scratch::new();
        let dummies = json!({
            "1": { "name": "Madeup Bag", "dummy": true },
            "2": { "name": "Training Scarecrow (Madeup)", "boss": true },
            "3": { "name": "Madeup Rat" },
        });
        let dir = s.folder("x", Some(dummies));
        let data = LabData::read(find_data(None, &[dir]));
        assert!(data.bosses.is_empty());
        assert_eq!(data.dummies, [1, 2]);
        assert!(data.warning.unwrap().contains("no boss in it"));
    }

    /// The repo's own data has every file these commands use, and reads.
    #[test]
    fn the_repos_own_data_has_nothing_missing() {
        let data = LabData::read(Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata")));
        assert_eq!((data.warning, data.notes), (None, vec![]));
        assert!(data.bosses.len() > 1000 && data.bosses.iter().all(|b| !data.dummies.contains(b)));
    }

    fn message(ts_us: u64, opcode: u16) -> TimedMessage {
        TimedMessage { ts_us, opcode, payload: Vec::new() }
    }

    #[test]
    fn connections_are_put_in_time_order_each_keeping_its_own() {
        // The second has a message whose time is before the one it came after: it stays after.
        let first = vec![message(10, 1), message(30, 2), message(30, 3)];
        let second = vec![message(5, 4), message(30, 5), message(20, 6), message(40, 7)];
        let got: Vec<(usize, u16)> = in_time_order(vec![first, Vec::new(), second]).iter().map(|(i, m)| (*i, m.opcode)).collect();
        assert_eq!(got, [(2, 4), (0, 1), (0, 2), (0, 3), (2, 5), (2, 6), (2, 7)]);
        assert!(in_time_order(Vec::new()).is_empty());
    }

    /// One short message as the server frames it.
    fn framed(opcode: u16, payload: &[u8]) -> Vec<u8> {
        let mut out = encode_varint(payload.len() as u64 + 2 + 4);
        out.extend(opcode.to_le_bytes());
        out.extend(payload);
        out
    }

    /// A made-up session: two game connections, the second opened while the first still talks,
    /// one with too little to tell by, one with nothing in it, and a UDP one.
    fn session(at: &Path) {
        let mut rec = Recorder::create(at, &json!({})).unwrap();
        let local: SocketAddr = "10.0.0.2:50000".parse().unwrap();
        let remote: SocketAddr = "192.0.2.1:13328".parse().unwrap();
        for (id, proto, messages, from_us, every_us) in [(2, "tcp", 30u64, 1_000, 10), (1000, "tcp", 40, 1_205, 10), (101, "tcp", 3, 0, 1), (4, "tcp", 0, 0, 1), (5, "udp", 0, 0, 1)] {
            let mut flow = rec.open_flow(id, proto, local, remote).unwrap();
            for n in 0..messages {
                flow.data(from_us + n * every_us, Side::In, "data", Some(0), &framed(0x3600, &[id as u8, n as u8])).unwrap();
            }
            flow.flush().unwrap();
        }
        rec.flush().unwrap();
    }

    #[test]
    fn a_session_is_read_whole_and_a_flow_alone() {
        let s = Scratch::new();
        session(&s.0);
        let m = load_recording(&s.0).unwrap();
        // By their numbers, not their names: 1000 came after 101.
        let names: Vec<String> = m.flows.iter().map(|f| flow_name(f)[..4].to_string()).collect();
        assert_eq!(names, ["002-", "1000"]);
        assert_eq!((m.messages.len(), m.from.len()), (70, 70));
        assert!(m.messages.windows(2).all(|w| w[0].ts_us <= w[1].ts_us));
        for (i, id) in [(0, 2u8), (1, 1000u32 as u8)] {
            let own: Vec<&TimedMessage> = m.messages.iter().zip(&m.from).filter(|(_, f)| **f == i).map(|(m, _)| m).collect();
            assert!(own.iter().enumerate().all(|(n, m)| m.payload == [id, n as u8]), "connection {i}");
        }
        // They overlap, so they're mixed.
        assert!(m.from.windows(2).filter(|w| w[0] != w[1]).count() > 2);
        let left_out = Survey::of(&s.0).unwrap().left_out;
        assert_eq!(left_out.len(), 2, "{left_out:?}");
        assert!(left_out[0].starts_with("2 TCP") && left_out[0].contains("the most: 3"));
        assert!(left_out[1].starts_with("1 connection(s) that aren't TCP"));
        // One flow: that one.
        let one = load_recording(&m.flows[0]).unwrap();
        assert_eq!((one.messages.len(), one.flows.len()), (30, 1));
        // The raw commands read one, the longer, as before.
        let (flow, raw) = load_messages(&s.0, SideArg::In).unwrap();
        assert_eq!((flow_name(&flow), raw.messages.len()), (flow_name(&m.flows[1]), 40));
        assert_eq!(flow, session::resolve_flow(&s.0).unwrap());
        assert_eq!(game_flows(&s.0).unwrap(), m.flows);
    }

    /// A recording too short to be sure of still reads, as it did.
    #[test]
    fn with_no_sure_connection_the_best_is_read() {
        let s = Scratch::new();
        session(&s.0);
        for name in ["002-", "1000-"] {
            for dir in std::fs::read_dir(s.0.join("flows")).unwrap().map(|d| d.unwrap().path()).filter(|d| flow_name(d).starts_with(name)) {
                std::fs::remove_dir_all(dir).unwrap();
            }
        }
        assert_eq!(load_recording(&s.0).unwrap().messages.len(), 3);
        assert!(game_flows(&s.0).unwrap().is_empty());
        assert!(load_recording(&s.0.join("flows")).is_err());
    }
}
