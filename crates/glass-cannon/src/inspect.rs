//! Inspecting a character: their gear, stats, titles, Daevanion, Arcana, skills, pet and
//! wings, as the official Aion 2 character index (aion2.plaync.com) shows them to anyone.
//!
//! This is one of the parts of the app that go online (legions.rs, battles.rs, ranks.rs and a2tracker.rs are the others), and only when you ask: a lookup (the
//! eye on a party row, or a search in the inspect window) asks the index about that one
//! character. A lookup can start a moment ahead of its click, as the pointer rests on
//! the eye or presses it (`inspect_look_ahead`; its own switch in the settings).
//! Nothing is asked in the background, nothing is sent but the name and server
//! looked up, and nothing is kept but in memory, for a few minutes, so a second look
//! doesn't ask again. Turned off (settings → general), no request is made at all.
//!
//! The arcana window reads your own cards through here too ([`Inspect::arcana`]), when it's
//! up: the same requests, memory and switch.
//!
//! Three kinds of request, all plain GETs answered in JSON:
//! - the search, for the character ID a name has on a server;
//! - a Daevanion board's nodes, when the window's Daevanion tab shows it (one request a
//!   board, as the pieces are asked for);
//! - the character, in two answers: profile, stats, titles and Daevanion, then gear,
//!   skills, pet and wings;
//! - a piece of gear's detail (its lines, stones and skills), asked piece by piece as the
//!   window fills in, a few at a time (see [`AT_ONCE`]).
//!
//! Whether what's asked for is still wanted (its page there to be seen, lookups on) is asked
//! again as each request's turn comes, just before it goes out ([`Still`]): the rest of a
//! lookup whose page was left isn't made.
//!
//! Connections are kept between requests (a new one costs about half a second). A request
//! that fails at once because the index had closed the kept connection under us, unsent,
//! is made once more straight away on a new one, in its own place among the few at a time
//! (see connection.rs). Nothing else is made again here (the HTTP library itself sends a
//! GET once more when a kept connection is reset under it as it asks, as it always has).
//!
//! The answers are read leniently (the index says `null` for what a character lacks, and
//! may add fields) into our own shapes: the pages never see the index's JSON. Icons are
//! addresses on NC's two image hosts (a portrait's sends the page on to a third, which
//! the pages' image sources allow as well); any other address is dropped.

use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::connection::{Connection, Still};
use crate::popout;
use crate::shell::{self, Page, Shown, Word, NOT_SHOWING};
use crate::{hud, lock, AppState, LAUNCHER};

/// The event the page is told by whom to show.
pub(crate) const SELECT: &str = "inspect-select";

const INDEX: &str = "https://aion2.plaync.com/api/character";
const SEARCH: &str = "https://api-search.plaync.com/aion2global/search/v2/character";
/// The only hosts an icon's address may be on (the pages' image sources allow these, and
/// the download host a portrait's address redirects to).
const ICON_HOSTS: [&str; 2] = ["https://assets.playnccdn.com/", "https://profileimg.plaync.com/"];
/// How many requests the index is asked at once. A character is some twenty pieces, a
/// request each: one at a time they took seconds to fill in, and anything else asked
/// meanwhile (someone to compare with, a board) waited behind them. Three is fewer than
/// a browser on the index's own page asks at once, and still not a burst.
const AT_ONCE: usize = 3;
/// How long a character looked up is kept, so looking again doesn't ask again.
const KEEP: Duration = Duration::from_secs(300);
/// How many characters' IDs are remembered for the session (a look at one of them skips
/// the search for it); past this the list starts again.
const KEYS_MOST: usize = 2000;
/// How many Arcana cards of a character are asked about at most (there are ten places).
const ARCANA_MOST: usize = 12;
/// How many characters are kept at most (the oldest goes first).
const KEPT_MOST: usize = 40;
/// No answer is anywhere near this long (a character's gear is about 16 KB).
const ANSWER_LIMIT: u64 = 1 << 20;
/// A name is 2 to 24 characters in game; anything longer isn't asked about.
const NAME_MOST: usize = 32;
/// A line of text from the index is shown as it is, but never longer than this.
const TEXT_MOST: usize = 240;

/// A server's region, as the index names it and as we show it. The game's server IDs say
/// it: the thousands are the side (1 Elyos, 2 Asmodian), the hundreds the region.
pub fn region(server: u16) -> Option<(&'static str, &'static str)> {
    if !(1000..3000).contains(&server) {
        return None;
    }
    match (server / 100) % 10 {
        1 => Some(("nae", "NA East")),
        2 => Some(("naw", "NA West")),
        3 => Some(("eu", "Europe")),
        4 => Some(("la", "Latin America")),
        5 => Some(("as", "Asia")),
        _ => None,
    }
}

/// Every server by its ID (`data/servers.json`, from the index's own list).
pub(crate) fn servers() -> &'static [(u16, String)] {
    static SERVERS: OnceLock<Vec<(u16, String)>> = OnceLock::new();
    SERVERS.get_or_init(|| {
        let file: Value = serde_json::from_str(include_str!("../data/servers.json")).unwrap_or_default();
        let mut all: Vec<(u16, String)> = file["servers"]
            .as_object()
            .map(|m| m.iter().filter_map(|(id, name)| Some((id.parse().ok()?, name.as_str()?.to_string()))).collect())
            .unwrap_or_default();
        all.sort();
        all
    })
}

fn server_name(server: u16) -> Option<&'static str> {
    servers().iter().find(|(id, _)| *id == server).map(|(_, name)| name.as_str())
}

// ---------------------------------------------------------------- what the window shows

/// A character, as the inspect window shows them.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Character {
    /// The index's own ID for them: what a piece's detail is asked by.
    key: String,
    server: u16,
    server_name: String,
    region: String,
    name: String,
    class: String,
    level: u64,
    race: String,
    /// Their legion's name (none: empty).
    legion: String,
    combat_power: u64,
    /// Their gear score (the index calls it the item level).
    gear_score: u64,
    /// The title they show, and its grade.
    title: String,
    title_grade: String,
    portrait: Option<String>,
    stats: Vec<Stat>,
    titles: Titles,
    boards: Vec<Board>,
    gear: Vec<Piece>,
    pet: Option<Pet>,
    wings: Option<Wings>,
    skills: Vec<Skill>,
    /// The skills the index lists as not learned (they aren't shown, but it's not the same
    /// as one it doesn't list).
    #[serde(skip)]
    unlearned: Vec<u64>,
    /// When the index was asked (Unix milliseconds).
    fetched_ms: u64,
}

/// A stat: one of the six main ones, or one of the gods' (kind "main" or "divine"), with
/// what it gives.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Stat {
    name: String,
    value: u64,
    kind: &'static str,
    effects: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Titles {
    owned: u64,
    total: u64,
    /// The three worn: offensive, defensive and other.
    worn: Vec<Title>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Title {
    category: &'static str,
    name: String,
    grade: String,
    owned: u64,
    total: u64,
    effects: Vec<String>,
}

/// A Daevanion board and how much of it is open.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Board {
    /// The index's number for it, to ask for its nodes with.
    id: u64,
    name: String,
    open: u64,
    total: u64,
}

/// A Daevanion board node by node (the window's Daevanion tab).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BoardDetail {
    id: u64,
    /// The nodes there are, each at its row and column (the grid has gaps).
    nodes: Vec<Node>,
    /// What the open nodes give together, as the index sums them: stats, then skill
    /// levels.
    stats: Vec<Effect>,
    skills: Vec<Effect>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Node {
    row: u64,
    col: u64,
    /// "stat", "skill" (a skill's level) or "start".
    kind: &'static str,
    /// Common or Unique for a stat, Rare or Legend for a skill.
    grade: String,
    name: String,
    effects: Vec<String>,
    open: bool,
}

/// What a node or a board gives: "Critical Hit +50" as its name, 50 and whether it's a
/// percentage, for adding the boards up. A line that isn't written so keeps its text
/// and counts nothing.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Effect {
    name: String,
    value: f64,
    percent: bool,
}

fn effect(line: &str) -> Effect {
    let plain = Effect { name: line.to_string(), value: 0.0, percent: false };
    let Some((name, amount)) = line.rsplit_once(" +") else {
        return plain;
    };
    let percent = amount.ends_with('%');
    match amount.trim_end_matches('%').replace(',', "").parse::<f64>() {
        Ok(value) if value.is_finite() && !name.trim().is_empty() => Effect { name: name.trim().to_string(), value, percent },
        _ => plain,
    }
}

/// A board from the index's answer: the nodes that are nodes (its grid is padded out
/// with empty cells), and the sums.
fn board_from(v: &Value, id: u64) -> BoardDetail {
    let nodes = list(v, "nodeList")
        .iter()
        .filter_map(|n| {
            let kind = match n["type"].as_str()? {
                "Stat" => "stat",
                "SkillLevel" => "skill",
                "Start" => "start",
                _ => return None,
            };
            let (row, col) = (number(n, "row"), number(n, "col"));
            (row > 0 && col > 0 && row <= 40 && col <= 40).then(|| Node { row, col, kind, grade: text(n, "grade"), name: text(n, "name"), effects: lines_of(n, "effectList", Some("desc")), open: number(n, "open") == 1 })
        })
        .take(600)
        .collect();
    let sums = |key: &str| lines_of(v, key, Some("desc")).iter().take(80).map(|l| effect(l)).collect();
    BoardDetail { id, nodes, stats: sums("openStatEffectList"), skills: sums("openSkillEffectList") }
}

/// A piece worn: where, what, how far enchanted and exceeded. Its lines come separately
/// (see [`PieceDetail`]).
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Piece {
    slot: u64,
    /// What the slot's called ("helmet", "ring").
    label: String,
    /// "weapons", "armour", "accessories", "arcana", or "other" for a slot we don't know.
    group: &'static str,
    id: u64,
    name: String,
    grade: String,
    enchant: u64,
    exceed: u64,
    icon: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Pet {
    name: String,
    level: u64,
    icon: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Wings {
    name: String,
    grade: String,
    enchant: u64,
    icon: Option<String>,
}

/// A skill they have: "active", "passive" or "stigma", its level, and whether it's
/// equipped.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Skill {
    id: u64,
    name: String,
    level: u64,
    group: &'static str,
    equipped: bool,
    icon: Option<String>,
}

/// What a piece has on it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PieceDetail {
    slot: u64,
    /// The item's level, and what kind of thing it is ("Staff", "Shoes").
    level: u64,
    category: String,
    /// How far its lines are soul-bound, in percent as the index writes it ("90.9").
    soul_bind: String,
    max_enchant: u64,
    max_exceed: u64,
    /// How many lines of its own it can have (none: nothing to reroll, so no grade).
    rerolls: u64,
    /// How its lines compare with what top players of the class carry on the slot (see
    /// `grades.rs`), in the mode chosen. None for a piece that isn't graded.
    grade: Option<crate::grades::Grade>,
    /// What would raise that grade (an Arcana's: the skills to have, and the ones they'd
    /// stand in for).
    plan: Option<Plan>,
    /// The best piece of its slot for the class: what a graded piece's card turns over to.
    ideal: Option<Ideal>,
    /// How many manastones and Theostones it can hold (what it holds is below).
    stone_slots: u64,
    theostone_slots: u64,
    /// What every such piece has: the stat, its value, and what enchanting added.
    main: Vec<MainLine>,
    /// Its own lines (the ones rerolled and soul-bound).
    lines: Vec<Line>,
    /// The skills it raises, and by how much.
    skills: Vec<PieceSkill>,
    /// Manastones (or an accessory's soul stones), in slot order.
    stones: Vec<Stone>,
    theostones: Vec<Theostone>,
    set: Option<Set>,
}

/// The best piece of a slot for the class, as the grades take it (see
/// `grades::LineShares::ideal`; an Arcana's is the best card of its own kind and grade, see
/// `grades::LineShares::grade_arcana`).
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Ideal {
    lines: Vec<IdealRow>,
    /// How many of them this piece has.
    have: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct IdealRow {
    name: String,
    /// A stat's largest roll on the slot ("9.6%", "32"), a skill's level ("+1"); empty
    /// where no roll is known.
    value: String,
    skill: bool,
    /// The share of the class's top players carrying it.
    share: f64,
    /// As `grades::LineGrade::elsewhere`.
    elsewhere: bool,
    /// This piece has the line (whatever it rolled).
    have: bool,
}

impl Ideal {
    fn of(lines: Vec<IdealRow>) -> Self {
        Self { have: lines.iter().filter(|l| l.have).count(), lines }
    }
}

/// What would raise a piece's grade, with names for the window (see `grades::Plan`).
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Plan {
    /// The lines worth rerolling, the one that counts least first, and what each counts
    /// toward the score now.
    rerolls: Vec<Worth>,
    /// Every line is: start the piece's lines over.
    reset_all: bool,
    /// What to hope for in their place, the most valuable first.
    hopes: Vec<Hope>,
    /// Where the piece ends with the rerolls landed on the best lines left (an Arcana:
    /// none).
    potential: Option<crate::grades::Grade>,
    /// How many more lines it could be given, and what the best ones left would add.
    room: usize,
    room_adds: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Worth {
    name: String,
    now: f64,
}

/// A line to hope for: its name, whether it's a skill, the share of top players who
/// carry it, and what it would add to the piece's score.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Hope {
    name: String,
    skill: bool,
    share: f64,
    adds: f64,
    /// The share is of the slot the class carries it most: Korea's gear doesn't roll it
    /// on this one.
    elsewhere: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct MainLine {
    name: String,
    value: String,
    /// What enchanting adds on top ("" when nothing).
    extra: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Line {
    /// The stat's ID, as the index (and the counts graded by) name it.
    id: String,
    name: String,
    value: String,
    /// Its part in the grade (none on a piece that isn't graded).
    part: Option<crate::grades::LineGrade>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct PieceSkill {
    id: u64,
    name: String,
    level: u64,
    icon: Option<String>,
    part: Option<crate::grades::LineGrade>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Stone {
    name: String,
    value: String,
    grade: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Theostone {
    name: String,
    text: String,
    grade: String,
}

/// The set a piece belongs to: how many of it are worn, and what each count gives.
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Set {
    name: String,
    worn: u64,
    bonuses: Vec<Bonus>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Bonus {
    pieces: u64,
    text: String,
}

// ---------------------------------------------------------------- reading the answers

/// A field as text: a string as it is (trimmed, and no longer than a line), a number
/// written out, anything else nothing.
fn text(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(s) => clip(s),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

fn clip(s: &str) -> String {
    let s = s.trim();
    match s.char_indices().nth(TEXT_MOST) {
        Some((end, _)) => format!("{}…", &s[..end]),
        None => s.to_string(),
    }
}

/// A field as a count: a number, or one written as text ("86"); anything else 0.
fn number(v: &Value, key: &str) -> u64 {
    match &v[key] {
        Value::Number(n) => n.as_u64().or_else(|| n.as_f64().filter(|f| *f > 0.0).map(|f| f as u64)).unwrap_or(0),
        Value::String(s) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

/// A field's list, or none (the index writes `null` for an empty one).
fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key].as_array().map_or(&[], Vec::as_slice)
}

/// A field's lines of text.
fn lines_of(v: &Value, key: &str, field: Option<&str>) -> Vec<String> {
    list(v, key)
        .iter()
        .map(|l| match field {
            Some(f) => text(l, f),
            None => l.as_str().map(clip).unwrap_or_default(),
        })
        .filter(|l| !l.is_empty())
        .collect()
}

/// An icon's address, if it's on one of NC's image hosts.
fn icon(v: &Value, key: &str) -> Option<String> {
    let url = v[key].as_str()?;
    (ICON_HOSTS.iter().any(|host| url.starts_with(host)) && url.len() < 400 && !url.contains(['"', '\'', ' ', '<', '\\'])).then(|| url.to_string())
}

/// The slots in the order they're shown: the index's number, our name, the group.
const SLOTS: [(u64, &str, &str); 26] = [
    (1, "weapon", "weapons"),
    (2, "guard", "weapons"),
    (3, "helmet", "armour"),
    (4, "shoulders", "armour"),
    (5, "torso", "armour"),
    (6, "pants", "armour"),
    (7, "gloves", "armour"),
    (8, "boots", "armour"),
    (19, "cape", "armour"),
    (17, "belt", "armour"),
    (10, "necklace", "accessories"),
    (11, "earring", "accessories"),
    (12, "earring", "accessories"),
    (13, "ring", "accessories"),
    (14, "ring", "accessories"),
    (15, "bracelet", "accessories"),
    (16, "bracelet", "accessories"),
    (22, "amulet", "accessories"),
    (23, "rune", "accessories"),
    (24, "rune", "accessories"),
    (41, "arcana", "arcana"),
    (42, "arcana", "arcana"),
    (43, "arcana", "arcana"),
    (44, "arcana", "arcana"),
    (45, "arcana", "arcana"),
    // Season 2's sixth card (the Scales, "Arcana6": 2026-12-16).
    (46, "arcana", "arcana"),
];

/// The slot's name and group: by its number, else, for an Arcana card, by what the index
/// calls it ("Arcana6"). Season 2 added a sixth card, and it was filed under "other" for
/// being a number we didn't know; a seventh, or one numbered out of line, is an Arcana
/// card by its name all the same.
fn slot_of(slot: u64, name: &str) -> (String, &'static str) {
    match SLOTS.iter().find(|(n, ..)| *n == slot) {
        Some((_, label, group)) => ((*label).to_string(), group),
        None if name.starts_with("Arcana") => ("arcana".to_string(), "arcana"),
        None => (name.to_lowercase(), "other"),
    }
}

/// The character in the index's two answers, or none when the first names nobody.
fn character_from(info: &Value, equipment: &Value, fetched_ms: u64) -> Option<Character> {
    let profile = &info["profile"];
    let name = text(profile, "characterName");
    let key = profile["characterId"].as_str().filter(|k| !k.is_empty())?.to_string();
    if name.is_empty() {
        return None;
    }
    let server = u16::try_from(number(profile, "serverId")).unwrap_or(0);

    let mut gear_score = 0;
    let mut stats = Vec::new();
    for (i, s) in list(&info["stat"], "statList").iter().enumerate() {
        // The last of the list is the gear score ("ItemLevel"), under a name the index
        // doesn't translate.
        if s["type"].as_str() == Some("ItemLevel") {
            gear_score = number(s, "value");
            continue;
        }
        stats.push(Stat { name: text(s, "name"), value: number(s, "value"), kind: if i < 6 { "main" } else { "divine" }, effects: lines_of(s, "statSecondList", None) });
    }

    let titles = &info["title"];
    let worn = list(titles, "titleList")
        .iter()
        .map(|t| Title {
            category: match t["equipCategory"].as_str() {
                Some("Attack") => "offensive",
                Some("Defense") => "defensive",
                _ => "other",
            },
            name: text(t, "name"),
            grade: text(t, "grade"),
            owned: number(t, "ownedCount"),
            total: number(t, "totalCount"),
            effects: lines_of(t, "equipStatList", Some("desc")),
        })
        .collect::<Vec<_>>();
    let order = |c: &str| ["offensive", "defensive", "other"].iter().position(|o| *o == c);
    let mut worn = worn;
    worn.sort_by_key(|t| order(t.category));

    let boards = list(&info["daevanion"], "boardList").iter().map(|b| Board { id: number(b, "id"), name: text(b, "name"), open: number(b, "openNodeCount"), total: number(b, "totalNodeCount") }).collect();

    let mut gear: Vec<Piece> = list(&equipment["equipment"], "equipmentList")
        .iter()
        .map(|e| {
            let slot = number(e, "slotPos");
            let (label, group) = slot_of(slot, &text(e, "slotPosName"));
            Piece {
                slot,
                label,
                group,
                id: number(e, "id"),
                name: text(e, "name"),
                grade: text(e, "grade"),
                enchant: number(e, "enchantLevel"),
                exceed: number(e, "exceedLevel"),
                icon: icon(e, "icon"),
            }
        })
        .filter(|p| !p.name.is_empty())
        .collect();
    // In the slots' order; one we don't know by number after the rest, an Arcana card
    // among those with its fellows.
    gear.sort_by_key(|p| (SLOTS.iter().position(|(n, ..)| *n == p.slot).unwrap_or(SLOTS.len()), p.slot));

    let petwing = &equipment["petwing"];
    let pet = &petwing["pet"];
    let wing = &petwing["wing"];
    let skill_list = list(&equipment["skill"], "skillList");
    let unlearned = skill_list.iter().filter(|s| s["acquired"].is_number() && number(s, "acquired") == 0).map(|s| number(s, "id")).collect();
    let skills = skill_list
        .iter()
        .filter(|s| number(s, "acquired") == 1 && number(s, "skillLevel") > 0)
        .map(|s| Skill {
            id: number(s, "id"),
            name: text(s, "name"),
            level: number(s, "skillLevel"),
            group: match s["category"].as_str() {
                Some("Passive") => "passive",
                Some("Dp") => "stigma",
                _ => "active",
            },
            equipped: number(s, "equip") == 1,
            icon: icon(s, "icon"),
        })
        .collect();

    Some(Character {
        key,
        server,
        server_name: Some(text(profile, "serverName")).filter(|n| !n.is_empty()).or_else(|| server_name(server).map(str::to_string)).unwrap_or_default(),
        region: region(server).map_or("", |(_, label)| label).to_string(),
        name,
        class: text(profile, "className"),
        level: number(profile, "characterLevel"),
        race: text(profile, "raceName"),
        // (The index's name for the legion's field is its own.)
        legion: text(profile, "regionName"),
        combat_power: number(profile, "combatPower"),
        gear_score,
        title: text(profile, "titleName"),
        title_grade: text(profile, "titleGrade"),
        portrait: icon(profile, "profileImage"),
        stats,
        titles: Titles { owned: number(titles, "ownedCount"), total: number(titles, "totalCount"), worn },
        boards,
        gear,
        pet: Some(Pet { name: text(pet, "name"), level: number(pet, "level"), icon: icon(pet, "icon") }).filter(|p| !p.name.is_empty()),
        wings: Some(Wings { name: text(wing, "name"), grade: text(wing, "grade"), enchant: number(wing, "enchantLevel"), icon: icon(wing, "icon") }).filter(|w| !w.name.is_empty()),
        skills,
        unlearned,
        fetched_ms,
    })
}

/// A piece's detail in the index's answer.
fn piece_from(v: &Value, slot: u64) -> PieceDetail {
    let set = &v["set"];
    PieceDetail {
        slot,
        level: number(v, "level"),
        category: text(v, "categoryName"),
        soul_bind: text(v, "soulBindRate"),
        max_enchant: number(v, "maxEnchantLevel"),
        max_exceed: number(v, "maxExceedEnchantLevel"),
        rerolls: number(v, "subStatCount"),
        grade: None,
        plan: None,
        ideal: None,
        stone_slots: number(v, "magicStoneSlotCount"),
        theostone_slots: number(v, "godStoneSlotCount"),
        main: list(v, "mainStats")
            .iter()
            .map(|s| MainLine { name: text(s, "name"), value: text(s, "value"), extra: Some(text(s, "extra")).filter(|e| !matches!(e.as_str(), "0" | "0%")).unwrap_or_default() })
            .filter(|s| !s.name.is_empty())
            .collect(),
        lines: list(v, "subStats").iter().map(|s| Line { id: text(s, "id"), name: text(s, "name"), value: text(s, "value"), part: None }).filter(|s| !s.name.is_empty()).collect(),
        skills: list(v, "subSkills").iter().map(|s| PieceSkill { id: number(s, "id"), name: text(s, "name"), level: number(s, "level"), icon: icon(s, "icon"), part: None }).filter(|s| !s.name.is_empty()).collect(),
        stones: list(v, "magicStoneStat").iter().map(|s| Stone { name: text(s, "name"), value: text(s, "value"), grade: text(s, "grade") }).filter(|s| !s.name.is_empty()).collect(),
        theostones: list(v, "godStoneStat").iter().map(|s| Theostone { name: text(s, "name"), text: text(s, "desc"), grade: text(s, "grade") }).filter(|s| !s.name.is_empty()).collect(),
        set: Some(Set {
            name: text(set, "name"),
            worn: number(set, "equippedCount"),
            bonuses: list(set, "bonuses").iter().map(|b| Bonus { pieces: number(b, "degree"), text: lines_of(b, "descriptions", None).join(" · ") }).filter(|b| !b.text.is_empty()).collect(),
        })
        .filter(|s| !s.name.is_empty()),
    }
}

/// The piece with its grade, each line's part in it, and what would raise it: for a
/// piece with lines of its own to reroll, or an Arcana, of a class and slot there are
/// counts for (else as it came). `cards` says what an Arcana can be; `skill_name` names a
/// skill it could have instead.
fn graded(mut piece: PieceDetail, shares: &crate::grades::LineShares, cards: &crate::arcana::Book, system: &str, mode: &str, class: &str, skill_name: &dyn Fn(u64) -> String) -> PieceDetail {
    // An Arcana: by its skills and their levels, against the best card of its kind and grade
    // (our own stand-in, see `grades.rs`). One the rules don't know has no grade.
    if crate::grades::is_arcana(piece.slot) {
        let skills: Vec<(u64, u64)> = piece.skills.iter().map(|s| (s.id, s.level)).collect();
        let Some(said) = cards.makeup(piece.slot, class, piece.max_enchant).and_then(|makeup| shares.grade_arcana(mode, class, &makeup, &skills)) else {
            return piece;
        };
        let row = |l: &crate::grades::ArcanaLine| IdealRow { name: skill_name(l.id.into()), value: format!("+{}", l.level), skill: true, share: l.share, elsewhere: false, have: skills.iter().any(|(id, _)| *id == u64::from(l.id)) };
        piece.ideal = Some(Ideal::of(said.best.iter().map(row).collect()));
        piece.plan = Some(Plan {
            rerolls: said.weakest.iter().map(|r| Worth { name: piece.skills[r.line].name.clone(), now: r.now }).collect(),
            reset_all: false,
            hopes: said.wanted.iter().map(|l| Hope { name: skill_name(l.id.into()), skill: true, share: l.share, adds: 0.0, elsewhere: false }).collect(),
            potential: None,
            room: 0,
            room_adds: 0.0,
        });
        for (skill, part) in piece.skills.iter_mut().zip(said.parts) {
            skill.part = Some(part);
        }
        // (The same sum in either system: only its word is the system's.)
        piece.grade = Some(crate::grades::Grade { letter: crate::grades::letter_in(system, said.grade.score), ..said.grade });
        return piece;
    }
    if piece.rerolls == 0 || (piece.lines.is_empty() && piece.skills.is_empty()) {
        return piece;
    }
    let stats: Vec<(&str, &str)> = piece.lines.iter().map(|l| (l.id.as_str(), l.value.as_str())).collect();
    let skills: Vec<u64> = piece.skills.iter().map(|s| s.id).collect();
    let Some((grade, parts)) = shares.grade_by(system, mode, class, piece.slot, &stats, &skills) else {
        return piece;
    };
    // It holds the lines it's made with and the one a Philosopher's Stone adds.
    let holds = usize::try_from(piece.rerolls).unwrap_or(0) + 1;
    let plan = if system == crate::grades::SYSTEMS[1] { shares.plan_held(mode, class, piece.slot, &stats, &skills) } else { shares.plan(mode, class, piece.slot, &stats, &skills, holds) };
    // The best piece of the slot, and which of its lines this one has.
    let ideal = shares.ideal(system, mode, class, piece.slot, &stats, &skills).map(|best| {
        Ideal::of(
            best.iter()
                .map(|l| IdealRow {
                    name: if l.skill { l.id.parse().map_or_else(|_| l.id.clone(), skill_name) } else { shares.name(&l.id) },
                    value: match l.largest {
                        _ if l.skill => "+1".to_string(),
                        Some(v) if shares.percent(&l.id) => format!("{v:.1}%"),
                        Some(v) => format!("{v:.0}"),
                        None => String::new(),
                    },
                    skill: l.skill,
                    share: l.share,
                    elsewhere: l.elsewhere,
                    have: if l.skill { skills.iter().any(|s| s.to_string() == l.id) } else { stats.iter().any(|(id, _)| *id == l.id) },
                })
                .collect(),
        )
    });
    let mut parts = parts.into_iter();
    for line in &mut piece.lines {
        line.part = parts.next();
    }
    for skill in &mut piece.skills {
        skill.part = parts.next();
    }
    piece.grade = Some(grade);
    piece.ideal = ideal;
    if let Some(plan) = plan {
        let line_name = |i: usize| match piece.lines.get(i) {
            Some(l) => l.name.clone(),
            None => piece.skills.get(i - piece.lines.len()).map(|s| s.name.clone()).unwrap_or_default(),
        };
        let plan = Plan {
            rerolls: plan.rerolls.iter().map(|r| Worth { name: line_name(r.line), now: r.now }).collect(),
            reset_all: plan.reset_all,
            hopes: plan.hopes.iter().map(|h| Hope { name: if h.skill { h.id.parse().map_or_else(|_| h.id.clone(), skill_name) } else { shares.name(&h.id) }, skill: h.skill, share: h.share, adds: h.adds, elsewhere: h.elsewhere }).collect(),
            potential: Some(plan.potential),
            room: plan.room,
            room_adds: plan.room_adds,
        };
        piece.plan = Some(plan);
    }
    piece
}

/// Of a search's answer, the ID of the character with exactly this name on this server
/// (the search also finds names that only begin alike, and marks the match in tags).
fn pick(found: &Value, name: &str, server: u16) -> Option<String> {
    let want = name.to_lowercase();
    list(found, "list").iter().find(|c| number(c, "serverId") == u64::from(server) && untagged(c["name"].as_str().unwrap_or_default()).to_lowercase() == want).and_then(|c| c["characterId"].as_str()).map(decode).filter(|id| !id.is_empty())
}

/// A name without the search's markup (`<strong>Na</strong>me`).
fn untagged(s: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in s.chars() {
        match c {
            '<' => tag = true,
            '>' => tag = false,
            c if !tag => out.push(c),
            _ => {}
        }
    }
    out
}

/// For a query's value: everything but letters, digits and `-_.~` as %XX.
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The search gives a character's ID already encoded (`…%3D`): back to what it is.
fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| bytes.get(i + 1..i + 3)).flatten().and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(b) => {
                out.push(b);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

/// The name as it's asked about: trimmed, or why it can't be one.
fn asked_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("type a character's name".into());
    }
    if name.chars().count() > NAME_MOST || name.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("that isn't a character's name".into());
    }
    Ok(name)
}

fn search_url(name: &str, server: u16, region: &str) -> String {
    format!("{SEARCH}?keyword={}&serverId={server}&page=1&size=30&region={region}&localeInfo=en-US", encode(name))
}

fn character_url(part: &str, key: &str, server: u16, region: &str) -> String {
    format!("{INDEX}/{part}?region={region}&lang=en-US&characterId={}&serverId={server}", encode(key))
}

fn board_url(key: &str, server: u16, region: &str, board: u64) -> String {
    format!("{INDEX}/daevanion/detail?lang=en-US&characterId={}&serverId={server}&boardId={board}&region={region}", encode(key))
}

fn piece_url(key: &str, server: u16, region: &str, piece: &Piece) -> String {
    format!("{INDEX}/equipment/item?id={}&enchantLevel={}&characterId={}&serverId={server}&slotPos={}&lang=en-US&region={region}", piece.id, piece.enchant, encode(key), piece.slot)
}

// ---------------------------------------------------------------- asking the index

/// Why an answer didn't come.
#[derive(Debug, Clone, PartialEq)]
enum Failed {
    /// The index knows no such thing (a 404).
    Missing,
    /// It wasn't asked: whoever wanted it no longer may, in the words of that check.
    Held(String),
    Other(String),
}

impl Failed {
    /// In words: `missing` where the index knows no such thing.
    fn said(self, missing: &str) -> String {
        match self {
            Failed::Missing => missing.to_string(),
            Failed::Held(why) | Failed::Other(why) => why,
        }
    }
}

struct Kept {
    at: Instant,
    character: Character,
    pieces: HashMap<u64, PieceDetail>,
    boards: HashMap<u64, BoardDetail>,
}

/// Lets so many through at a time; the rest wait their turn.
struct Gate {
    free: Mutex<usize>,
    turn: Condvar,
}

/// A place through the gate, given back when dropped.
struct Pass<'a>(&'a Gate);

impl Gate {
    fn new(at_once: usize) -> Self {
        Self { free: Mutex::new(at_once), turn: Condvar::new() }
    }

    fn enter(&self) -> Pass<'_> {
        let mut free = lock(&self.free);
        while *free == 0 {
            free = self.turn.wait(free).unwrap_or_else(|e| e.into_inner());
        }
        *free -= 1;
        Pass(self)
    }
}

impl Drop for Pass<'_> {
    fn drop(&mut self) {
        *lock(&self.0.free) += 1;
        self.0.turn.notify_one();
    }
}

/// A lookup under way, for the others who want the same character to wait on.
#[derive(Default)]
struct Flight {
    said: Mutex<Option<Result<Character, Failed>>>,
    landed: Condvar,
}

impl Flight {
    fn wait(&self) -> Result<Character, Failed> {
        let mut said = lock(&self.said);
        loop {
            if let Some(answer) = said.as_ref() {
                return answer.clone();
            }
            said = self.landed.wait(said).unwrap_or_else(|e| e.into_inner());
        }
    }
}

/// Ends a lookup under way: with its answer, or if it's dropped without one (a panic)
/// with an error, so nobody waits for ever.
struct Landing<'a> {
    inspect: &'a Inspect,
    who: &'a (String, u16),
    flight: &'a Flight,
}

impl Landing<'_> {
    fn land(self, answer: Result<Character, Failed>) {
        *lock(&self.flight.said) = Some(answer);
    }
}

impl Drop for Landing<'_> {
    fn drop(&mut self) {
        lock(&self.flight.said).get_or_insert_with(|| Err(Failed::Other("the lookup didn't finish".into())));
        lock(&self.inspect.flying).remove(self.who);
        self.flight.landed.notify_all();
    }
}

/// The lookups: the connection to the index and what it last said of each character.
pub struct Inspect {
    line: Connection,
    kept: Mutex<Vec<Kept>>,
    /// Each character's ID by their name (lowercase) and server, as the search gave it:
    /// for the session, so a later look at them asks one thing less.
    keys: Mutex<HashMap<(String, u16), String>>,
    /// The lookups under way, by name (lowercase) and server.
    flying: Mutex<HashMap<(String, u16), Arc<Flight>>>,
    /// A look ahead is under way (one at a time).
    ahead: AtomicBool,
    /// A few requests at a time ([`AT_ONCE`]): a party looked through piece by piece is
    /// a trickle, not a burst.
    gate: Gate,
    /// Who the page is on, whatever way they came to be: for a page that loads late or again,
    /// and to tell a second click on the same eye from one on someone else's. By the window
    /// it's in: the launcher, and each of its own (popout.rs), every one on its own character.
    targets: Mutex<BTreeMap<String, OnPage>>,
}

/// Who the inspect page is on.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct OnPage {
    who: Target,
    /// They were your own character as they were looked up.
    yours: bool,
}

/// What the list someone was clicked in already says of them (a legion's members, the
/// party view, the character search): the window shows it at once, while the index is
/// asked. Only ever shown until the index's own answer comes.
#[derive(Debug, Clone, Default, Serialize, serde::Deserialize)]
pub struct Hint {
    #[serde(default)]
    class: Option<String>,
    #[serde(default)]
    level: Option<u32>,
    #[serde(default)]
    gear_score: Option<u64>,
    #[serde(default)]
    combat_power: Option<u64>,
    #[serde(default)]
    legion: Option<String>,
}

impl Hint {
    /// As it's passed on: its words short and plain (they come from a page).
    fn tidied(self) -> Self {
        let plain = |s: Option<String>| s.map(|s| s.chars().filter(|c| !c.is_control()).take(48).collect::<String>()).filter(|s| !s.trim().is_empty());
        Self { class: plain(self.class), legion: plain(self.legion), ..self }
    }
}

/// Who the window is to show, as it's told: with what's already known of them, if anything.
fn selected(target: &Target, hint: Option<Hint>) -> Value {
    serde_json::json!({ "name": target.name, "server": target.server, "hint": hint.map(Hint::tidied) })
}

/// A character to look up (one of your party, a favourite).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct Target {
    name: String,
    server: u16,
}

impl Target {
    /// Your own rows in a fight told of no server (the meter started after you logged in,
    /// and you're in no party) get this character's, when they're under its name: a fight on
    /// another character of yours stays without.
    pub(crate) fn server_yours(&self, view: &mut meter_core::meter::EncounterView) {
        let rows = view.players.iter_mut().chain(&mut view.healing).chain(&mut view.taken);
        for p in rows.filter(|p| p.is_self && p.server.is_none() && p.name == self.name) {
            p.server = Some(self.server);
        }
    }

    /// The same character, whatever the letters' case (a name typed isn't always as the index
    /// writes it).
    fn is(&self, other: &Target) -> bool {
        self.server == other.server && self.name.to_lowercase() == other.name.to_lowercase()
    }
}

/// The index's connections' agent: its time limits, how many connections it keeps, and the
/// app's own name.
fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout(Duration::from_secs(12))
        // (A connection kept for each request made at once: fewer, and the others
        // each cost a new handshake.)
        .max_idle_connections_per_host(AT_ONCE)
        .user_agent(concat!("glass-cannon/", env!("CARGO_PKG_VERSION")))
        .build()
}

impl Default for Inspect {
    fn default() -> Self {
        Self { line: Connection::new(agent), kept: Mutex::new(Vec::new()), keys: Mutex::new(HashMap::new()), flying: Mutex::new(HashMap::new()), ahead: AtomicBool::new(false), gate: Gate::new(AT_ONCE), targets: Mutex::new(BTreeMap::new()) }
    }
}

impl Inspect {
    fn get(&self, url: &str, still: Still) -> Result<Value, Failed> {
        let _pass = self.gate.enter();
        still().map_err(Failed::Held)?;
        // Uncompressed (the answers are a few kilobytes): a compressed one's connection
        // wasn't kept for the next request, and each piece then cost a new handshake. Made
        // once more, at once and still inside this pass, only if it failed on a kept
        // connection the index had closed (see connection.rs).
        let answer = match self.line.get(url).map_err(|e| *e) {
            Ok(a) => a,
            Err(ureq::Error::Status(404, _)) => return Err(Failed::Missing),
            Err(ureq::Error::Status(429, _)) => return Err(Failed::Other("the character index is asking us to slow down: try again in a minute".into())),
            Err(ureq::Error::Status(code, _)) => return Err(Failed::Other(format!("the character index answered with an error ({code})"))),
            Err(_) => return Err(Failed::Other("couldn't reach the character index (aion2.plaync.com)".into())),
        };
        let mut body = Vec::new();
        answer.into_reader().take(ANSWER_LIMIT).read_to_end(&mut body).map_err(|_| Failed::Other("the character index's answer was cut short".into()))?;
        serde_json::from_slice(&body).map_err(|_| Failed::Other("the character index's answer wasn't what we expected".into()))
    }

    /// The character of this name on this server: as last asked, if that was a moment ago
    /// (and `fresh` isn't wanted), else from the index, if they're `still` wanted as each
    /// request's turn comes.
    pub(crate) fn lookup(&self, name: &str, server: u16, fresh: bool, still: Still) -> Result<Character, String> {
        let name = asked_name(name)?;
        let Some((code, _)) = region(server) else {
            return Err("pick a server".into());
        };
        let who = (name.to_lowercase(), server);
        loop {
            if !fresh {
                let kept = lock(&self.kept);
                if let Some(k) = kept.iter().find(|k| k.character.server == server && k.character.name.to_lowercase() == who.0 && k.at.elapsed() < KEEP) {
                    return Ok(k.character.clone());
                }
            }
            // Someone already being asked about (a look ahead, a click straight after another)
            // is waited for, not asked about twice.
            let (flight, ours) = {
                let mut flying = lock(&self.flying);
                match flying.get(&who) {
                    Some(f) => (Arc::clone(f), false),
                    None => {
                        let f = Arc::new(Flight::default());
                        flying.insert(who.clone(), Arc::clone(&f));
                        (f, true)
                    }
                }
            };
            let said = if ours {
                // (Landed whatever happens, a panic included: nobody is left waiting.)
                let landing = Landing { inspect: self, who: &who, flight: &flight };
                let said = self.ask(name, server, code, still);
                landing.land(said.clone());
                said
            } else {
                flight.wait()
            };
            // Held back by the page of whoever began it (a look ahead, another page that was
            // left), and still wanted here: then it's this one's to ask.
            if !ours && matches!(said, Err(Failed::Held(_))) && still().is_ok() {
                continue;
            }
            return said.map_err(|f| f.said("the index knows no such character"));
        }
    }

    /// Asks the index about a character: the search for their ID (skipped when a look
    /// earlier this session found it), then their two answers.
    fn ask(&self, name: &str, server: u16, code: &str, still: Still) -> Result<Character, Failed> {
        let nobody = || Failed::Other(format!("no character named {name} on {}", server_name(server).unwrap_or("that server")));
        let say = |f: Failed| match f {
            Failed::Missing => nobody(),
            f => f,
        };
        let who = (name.to_lowercase(), server);
        let known = lock(&self.keys).get(&who).cloned();
        let character = match known.map(|key| self.character(&key, server, code, still)) {
            Some(Ok(Some(c))) if c.name.to_lowercase() == who.0 => c,
            // Couldn't be reached, or no longer wanted: the search wouldn't be either.
            Some(Err(f @ (Failed::Other(_) | Failed::Held(_)))) => return Err(f),
            // No ID known, or it's no longer theirs (deleted, renamed, moved): the search.
            _ => {
                lock(&self.keys).remove(&who);
                let found = self.get(&search_url(name, server, code), still).map_err(say)?;
                let key = pick(&found, name, server).ok_or_else(nobody)?;
                let c = self.character(&key, server, code, still).map_err(say)?.ok_or_else(nobody)?;
                let mut keys = lock(&self.keys);
                if keys.len() >= KEYS_MOST {
                    keys.clear();
                }
                keys.insert(who, key);
                c
            }
        };
        let mut kept = lock(&self.kept);
        kept.retain(|k| k.at.elapsed() < KEEP && !(k.character.server == character.server && k.character.key == character.key));
        if kept.len() >= KEPT_MOST {
            kept.remove(0);
        }
        kept.push(Kept { at: Instant::now(), character: character.clone(), pieces: HashMap::new(), boards: HashMap::new() });
        Ok(character)
    }

    /// The character with this ID: their two answers, asked for together (neither waits on
    /// the other). `None`: the answers aren't a character's.
    fn character(&self, key: &str, server: u16, code: &str, still: Still) -> Result<Option<Character>, Failed> {
        let (info, equipment) = std::thread::scope(|s| {
            let worn = s.spawn(|| self.get(&character_url("equipment", key, server, code), still));
            let info = self.get(&character_url("info", key, server, code), still);
            (info, worn.join().unwrap_or_else(|_| Err(Failed::Other("couldn't read the character index's answer".into()))))
        });
        Ok(character_from(&info?, &equipment?, crate::hotkeys::now_ms()))
    }

    /// What's on a piece a character looked up is wearing (the page only names the
    /// character and the slot: what's asked of the index comes from what it said).
    pub(crate) fn piece(&self, key: &str, server: u16, slot: u64, still: Still) -> Result<(String, PieceDetail), String> {
        let (url, code_slot, class) = {
            let kept = lock(&self.kept);
            let k = kept.iter().find(|k| k.character.server == server && k.character.key == key).ok_or("look the character up again")?;
            if let Some(detail) = k.pieces.get(&slot) {
                return Ok((k.character.class.clone(), detail.clone()));
            }
            let piece = k.character.gear.iter().find(|p| p.slot == slot).ok_or("they wear nothing there")?;
            let (code, _) = region(server).ok_or("pick a server")?;
            (piece_url(key, server, code, piece), slot, k.character.class.clone())
        };
        let detail = piece_from(
            &self.get(&url, still).map_err(|f| f.said("the index has no detail for this piece"))?,
            code_slot,
        );
        if let Some(k) = lock(&self.kept).iter_mut().find(|k| k.character.server == server && k.character.key == key) {
            k.pieces.insert(slot, detail.clone());
        }
        Ok((class, detail))
    }

    /// A character's Arcana with what's on each, for the arcana window: a lookup as any,
    /// then the Arcana pieces only, a few at a time. All of them, or why one couldn't be
    /// read: those that could are kept, so asking again (not `fresh`) asks only for the
    /// rest. `still`: whether they're still wanted, or why not; asked before every request,
    /// so that nothing more goes out once lookups are turned off or the page is left.
    pub(crate) fn arcana(&self, who: &Target, fresh: bool, still: Still) -> Result<crate::arcana::Worn, String> {
        use crate::arcana::{class_of, Bonus, Card, CardSet, CardSkill, CardStat, Worn};
        let c = self.lookup(&who.name, who.server, fresh, still)?;
        let pieces: Vec<&Piece> = c.gear.iter().filter(|p| p.group == "arcana").take(ARCANA_MOST).collect();
        // (No more threads than the gate lets through: the others would only wait there.)
        let next = AtomicUsize::new(0);
        let read_on = || {
            let mut read = Vec::new();
            while let Some(p) = pieces.get(next.fetch_add(1, Ordering::Relaxed)) {
                let detail = self.piece(&c.key, c.server, p.slot, still);
                read.push((p.slot, detail.map(|(_, d)| d)));
            }
            read
        };
        let mut details: HashMap<u64, Result<PieceDetail, String>> = std::thread::scope(|s| {
            let asked: Vec<_> = (0..AT_ONCE).map(|_| s.spawn(read_on)).collect();
            asked.into_iter().flat_map(|t| t.join().unwrap_or_default()).collect()
        });
        still()?;
        let mut cards = Vec::with_capacity(pieces.len());
        for p in pieces {
            let detail = details.remove(&p.slot).unwrap_or_else(|| Err("couldn't read the character index's answer".into()));
            // (Not asked for as the page was left, and it's there again by now: in those words,
            // which have the page ask once more.)
            let d = detail.map_err(|why| if why == NOT_SHOWING { why } else { format!("couldn't read your {}: {why}", p.name) })?;
            let lines = d.lines.into_iter().map(|l| CardStat { name: l.name, value: l.value, extra: String::new() });
            cards.push(Card {
                slot: p.slot,
                id: p.id,
                name: p.name.clone(),
                grade: p.grade.clone(),
                enchant: p.enchant,
                max_enchant: d.max_enchant,
                picture: p.icon.clone(),
                skills: d.skills.into_iter().map(|s| CardSkill { id: u32::try_from(s.id).unwrap_or(0), name: s.name, level: u8::try_from(s.level).unwrap_or(u8::MAX) }).collect(),
                stats: d.main.into_iter().map(|m| CardStat { name: m.name, value: m.value, extra: m.extra }).chain(lines).collect(),
                set: d.set.map(|s| CardSet { name: s.name, worn: s.worn, bonuses: s.bonuses.into_iter().map(|b| Bonus { pieces: b.pieces, text: b.text }).collect() }),
                ..Card::default()
            });
        }
        // (In the slots' order: one the list above doesn't know by number comes after gear.)
        cards.sort_by_key(|card| card.slot);
        let on_cards = cards.iter().flat_map(|card| &card.skills).map(|s| u64::from(s.id));
        let class = class_of(c.skills.iter().map(|s| s.id).chain(on_cards), &c.class);
        // (A number that can't be one is left out: not known.)
        let levels = c.skills.iter().map(|s| (s.id, s.level)).chain(c.unlearned.iter().map(|id| (*id, 0))).filter_map(|(id, level)| Some((u32::try_from(id).ok()?, u16::try_from(level).ok()?))).collect();
        Ok(Worn { name: c.name.clone(), server_name: c.server_name.clone(), class, fetched_ms: c.fetched_ms, cards, levels })
    }

    /// One of the Daevanion boards of a character looked up, node by node (only a board
    /// the index listed for them is asked for).
    pub(crate) fn board(&self, key: &str, server: u16, board: u64, still: Still) -> Result<BoardDetail, String> {
        let url = {
            let kept = lock(&self.kept);
            let k = kept.iter().find(|k| k.character.server == server && k.character.key == key).ok_or("look the character up again")?;
            if let Some(detail) = k.boards.get(&board) {
                return Ok(detail.clone());
            }
            if !k.character.boards.iter().any(|b| b.id == board && b.id != 0) {
                return Err("they have no such board".into());
            }
            let (code, _) = region(server).ok_or("pick a server")?;
            board_url(key, server, code, board)
        };
        let detail = board_from(
            &self.get(&url, still).map_err(|f| f.said("the index has no detail for this board"))?,
            board,
        );
        if let Some(k) = lock(&self.kept).iter_mut().find(|k| k.character.server == server && k.character.key == key) {
            k.boards.insert(board, detail.clone());
        }
        Ok(detail)
    }

    /// The page in the window `at` is on this character now (`yours`: your own). True if it was
    /// already.
    fn turn_to(&self, at: &str, who: &Target, yours: bool) -> bool {
        let mut all = lock(&self.targets);
        match all.get_mut(at).filter(|on| on.who.is(who)) {
            Some(on) => {
                on.yours |= yours;
                true
            }
            None => {
                all.insert(at.into(), OnPage { who: who.clone(), yours });
                false
            }
        }
    }

    /// What came of looking them up for the page at `at`: under the name the index has for
    /// them, or nobody, if there was no such character to show. (Only put off as the page was
    /// left, they're still who it's on.)
    fn looked_up(&self, at: &str, who: &Target, said: &Result<Character, String>) {
        let mut all = lock(&self.targets);
        // (Someone else has been asked for since: the page is on them. Or its window is gone.)
        let Some(on) = all.get_mut(at).filter(|on| on.who.is(who)) else { return };
        match said {
            Ok(c) => on.who.name.clone_from(&c.name),
            Err(why) if why == NOT_SHOWING => {}
            Err(_) => {
                all.remove(at);
            }
        }
    }

    /// Who the page at `at` is on.
    fn on_page(&self, at: &str) -> Option<OnPage> {
        lock(&self.targets).get(at).cloned()
    }

    /// The page at `at` is on them now, or on nobody.
    pub(crate) fn put_back(&self, at: &str, on: Option<OnPage>) {
        let mut all = lock(&self.targets);
        match on {
            Some(on) => all.insert(at.into(), on),
            None => all.remove(at),
        };
    }

    /// The window is gone: who it was on.
    pub(crate) fn forget(&self, at: &str) -> Option<OnPage> {
        lock(&self.targets).remove(at)
    }

    /// The page's own window that's on this character, if one is (the launcher doesn't count,
    /// nor does a window that went as the character was being asked for, or is on its way out).
    fn window_on(&self, shown: &Shown, who: &Target) -> Option<String> {
        let on: Vec<String> = lock(&self.targets).iter().filter(|(_, on)| on.who.is(who)).map(|(at, _)| at.clone()).collect();
        on.into_iter().find(|at| shown.outs.stays(at))
    }
}

// ---------------------------------------------------------------- the window's commands

/// What the window needs before anyone's looked up.
#[derive(Serialize)]
pub struct Setup {
    /// Lookups are on (settings → general).
    enabled: bool,
    /// Who the page is on, if anyone.
    target: Option<Target>,
    /// Your own character, as far as the meter knows them (the button that looks them up).
    you: Option<Target>,
    /// The page opens on them, as chosen (settings → inspect opens on your own character),
    /// and whom it's to open on now for that, if anyone (see [`opens_on`]).
    own: bool,
    opens_on: Option<Target>,
    /// Your own server, when you're in a party (the search starts there).
    your_server: Option<u16>,
    /// Your party or group, to look up with a click.
    party: Vec<Target>,
    /// Your favourites (the star by a character's name), to look up with a click.
    favourites: Vec<Target>,
    /// Legion lists are on (the legions window's own switch): a character's legion is
    /// a click that opens it there.
    legions: bool,
    /// The character search is on (its own switch): [find] lists a server's characters.
    search: bool,
    /// The classes a search can be of.
    classes: [&'static str; 9],
    servers: Vec<ServerRow>,
    grades: GradeSetup,
}

/// The gear grades: whose gear a piece is held against now, the choices, the day the
/// counts are of, and the letters by the least score that earns each.
#[derive(Serialize)]
struct GradeSetup {
    /// There are counts to grade by (the data file is there).
    available: bool,
    mode: String,
    modes: [&'static str; 3],
    taken: String,
    /// How a piece is scored (kisk's way or aion2index's), the choices, and the system's
    /// letters or bands.
    system: String,
    systems: [&'static str; 2],
    letters: &'static [(f64, &'static str)],
}

#[derive(Serialize)]
struct ServerRow {
    id: u16,
    name: &'static str,
    region: &'static str,
    side: &'static str,
}

/// Your character's server as this login says it: your party's roster's, else your own
/// latest spawn's; a real server's only. (The checklist's shared Duty count takes it from
/// here too, with no fallback: it saves no server it isn't sure of.)
pub(crate) fn your_server_now(registry: &meter_core::entities::Registry) -> Option<u16> {
    let rostered = registry.self_name().and_then(|me| registry.party().iter().find(|m| m.name == me)).map(|m| m.server).filter(|s| region(*s).is_some());
    rostered.or_else(|| registry.self_server().filter(|s| region(*s).is_some()))
}

/// Your character's server: as your party's roster says it now, else as your own spawn
/// did (any login or load since the meter started), else as last known (kept in the
/// settings, for when the meter starts after you're already in).
pub(crate) fn your_server(app: &AppState) -> Option<u16> {
    let now = your_server_now(app.engine.meter().registry());
    let mut s = lock(&app.settings);
    match now {
        Some(server) => {
            if s.home_server != Some(server) {
                s.home_server = Some(server);
                s.save(&app.config_dir);
            }
            Some(server)
        }
        None => s.home_server.filter(|s| region(*s).is_some()),
    }
}

/// Your own character, as the meter knows them: the name it sees you under now (else
/// the one it last did, kept from one start to the next), on that character's server.
/// None until it knows both.
pub(crate) fn own(app: &AppState) -> Option<Target> {
    let (seen, now) = {
        let meter = app.engine.meter();
        let registry = meter.registry();
        (registry.self_name().map(str::to_string), your_server_now(registry))
    };
    let name = match seen {
        Some(name) => name,
        None => {
            let kept = lock(&app.profile).name.clone();
            kept?
        }
    };
    let name = asked_name(&name).ok()?.to_string();
    let theirs = lock(&app.checklist).server_of(&name);
    let server = server_for(now, theirs, your_server(app))?;
    Some(Target { name, server })
}

/// The server to look your character up on: as this login says it, else the one the checklist
/// last saw that very name on, else the last one known. (That last one is whichever character's
/// was seen last: with characters on two servers, it may not be this one's.)
fn server_for(now: Option<u16>, theirs: Option<u16>, last: Option<u16>) -> Option<u16> {
    now.or(theirs.filter(|s| region(*s).is_some())).or(last)
}

/// Whom the page in the window `at` is to open on with that setting on: your own character
/// (`you`, as far as the meter knows them) while it's on nobody, and in the launcher again when
/// you play another one by now; but someone you looked up since is who it was on, and stays, as
/// does anyone a window of its own was opened on (none: as it is).
///
/// The page is told with its setup, and goes by it whenever it's come to: made or kept, from
/// the menu or by the way back, before the meter knew you or after (openOnYou in inspect.js).
fn opens_on(at: &str, on: Option<&OnPage>, you: Option<&Target>) -> Option<Target> {
    let you = you?;
    let theirs = on.is_none_or(|on| at == LAUNCHER && on.yours && !on.who.is(you));
    theirs.then(|| you.clone())
}

#[tauri::command]
pub fn inspect_setup(app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Setup {
    let your_server = your_server(&app);
    let party: Vec<Target> = {
        let meter = app.engine.meter();
        meter.registry().party().iter().filter(|m| region(m.server).is_some()).map(|m| Target { name: m.name.clone(), server: m.server }).collect()
    };
    let grades = {
        let (mode, system) = {
            let s = lock(&app.settings);
            (s.inspect_grades.clone(), s.inspect_grading.clone())
        };
        let data = lock(&app.data);
        let shares = data.line_shares();
        GradeSetup { available: shares.any(), mode, modes: crate::grades::MODES, taken: shares.taken().to_string(), letters: crate::grades::letters_of(&system), system, systems: crate::grades::SYSTEMS }
    };
    // The settings are read under one lock, let go before the answer is put together: a
    // lock taken inside the `Setup { .. }` below is held until the whole of it is built,
    // and taking the settings there twice froze the app as it started (v0.48.0: this runs
    // on the main thread, when the inspect window's page loads).
    let (enabled, own_first, legions, search, favourites) = {
        let s = lock(&app.settings);
        (s.inspect_lookups, s.inspect_own, s.legion_lookups, s.search_lookups, s.inspect_favourites.clone())
    };
    let you = own(&app);
    // (Someone it's about to be told of is left to that, which says more of them.)
    let told = app.shown.waits_at(from.label(), Page::Inspect, SELECT);
    let on_page = app.inspect.on_page(from.label());
    let opens_on = if enabled && own_first && !told { opens_on(from.label(), on_page.as_ref(), you.as_ref()) } else { None };
    let target = on_page.map(|on| on.who).filter(|_| !told);
    Setup {
        grades,
        enabled,
        target,
        you,
        own: own_first,
        opens_on,
        your_server,
        party,
        favourites,
        legions,
        search,
        classes: crate::ranks::CLASSES,
        servers: servers().iter().filter_map(|(id, name)| Some(ServerRow { id: *id, name: name.as_str(), region: region(*id)?.1, side: if *id < 2000 { "Elyos" } else { "Asmodian" } })).collect(),
    }
}

/// Shows the inspect page on a character (a party row's eye, a legion's or a battle's), or
/// with nobody named shows it as it is (on your own character, with that setting on: see
/// [`opens_on`]). From the overlay, the same character again puts the launcher away.
///
/// `hint`: what the list they were clicked in says of them, for the page to show at once.
///
/// `window`: in a window of their own beside the launcher's page. Someone who has one already
/// is shown there, asked for or not.
#[tauri::command]
pub fn open_inspect(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow, name: Option<String>, server: Option<u16>, hint: Option<Hint>, window: Option<bool>) -> Result<(), String> {
    let window = window == Some(true);
    let (Some(name), Some(server)) = (name, server) else {
        if window {
            return open_window(&handle, &app, None, popout::Keys::new());
        }
        return shell::open(&handle, &app, &from, Page::Inspect, None, true);
    };
    let target = Target { name: asked_name(&name)?.to_string(), server };
    if window {
        return open_window(&handle, &app, Some((target, hint)), popout::Keys::new());
    }
    if let Some(at) = app.inspect.window_on(&app.shown, &target) {
        return popout::open(&handle, &app, from.label(), &at, None, true);
    }
    let same = app.inspect.turn_to(LAUNCHER, &target, false);
    shell::open(&handle, &app, &from, Page::Inspect, Some(Word::new(SELECT, selected(&target, hint))), same)
}

/// Why there's no window more (as many as `popout::INSPECTS`).
const SIX_OPEN: &str = "six Inspect windows are open: close one first";

/// The inspect page in one more window of its own: on `who`, or with nobody named on whoever
/// the launcher's page is on, with how that shows them (`carried`), or on nobody. The
/// launcher's stays as it is. Someone who has a window already: that one comes forward.
pub(crate) fn open_window(handle: &AppHandle, app: &AppState, who: Option<(Target, Option<Hint>)>, carried: popout::Keys) -> Result<(), String> {
    let (on, words) = match who {
        Some((who, hint)) => {
            let word = Word::new(SELECT, selected(&who, hint));
            (Some(OnPage { who, yours: false }), vec![word])
        }
        None => (app.inspect.on_page(LAUNCHER), Vec::new()),
    };
    if let Some(at) = on.as_ref().and_then(|on| app.inspect.window_on(&app.shown, &on.who)) {
        popout::forward(handle, app, &at);
        return Ok(());
    }
    let full = || SIX_OPEN.to_string();
    let slot = app.shown.outs.free_slot().ok_or_else(full)?;
    let id = app.shown.outs.claim(Page::Inspect, slot, carried, words, None).ok_or_else(full)?;
    let at = popout::label(Page::Inspect, slot);
    app.inspect.put_back(&at, on);
    shell::tell(handle);
    popout::make(handle, app, at, id);
    Ok(())
}

/// The asking window's page went back a step without a look: it's on them again under its list
/// (read when they show), or on nobody.
#[tauri::command]
pub fn inspect_stepped(app: State<'_, Arc<AppState>>, from: WebviewWindow, who: Option<Target>) {
    let you = own(&app);
    let on = who.map(|who| OnPage { yours: you.is_some_and(|you| you.is(&who)), who });
    app.inspect.put_back(from.label(), on);
}

/// Whether the index may be asked for the page: lookups on, and the page there to be seen.
/// Asked by each command as it starts, and again just before a request of its goes out.
fn may_ask(app: &AppState) -> Result<(), String> {
    if !lock(&app.settings).inspect_lookups {
        return Err("character lookups are off (settings → general)".into());
    }
    app.shown.must_show(Page::Inspect)
}

/// Looks a character up. `fresh` asks the index even if it was asked a moment ago. `shown`:
/// they're who the asking window's page is on from now, not someone to compare with (left out:
/// not said).
#[tauri::command]
pub async fn inspect_lookup(app: State<'_, Arc<AppState>>, from: WebviewWindow, name: String, server: u16, fresh: bool, shown: Option<bool>) -> Result<Character, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    let who = Target { name: asked_name(&name)?.to_string(), server };
    let at = Some(from.label().to_string()).filter(|_| shown == Some(true));
    if let Some(at) = &at {
        let yours = own(&app).is_some_and(|you| you.is(&who));
        app.inspect.turn_to(at, &who, yours);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let said = app.inspect.lookup(&who.name, who.server, fresh, &|| may_ask(&app));
        if let Some(at) = &at {
            app.inspect.looked_up(at, &who, &said);
        }
        said
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What's on one piece of a character already looked up.
#[tauri::command]
pub async fn inspect_piece(app: State<'_, Arc<AppState>>, key: String, server: u16, slot: u64) -> Result<PieceDetail, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    let asked = Arc::clone(&app);
    let (class, piece) = tauri::async_runtime::spawn_blocking(move || asked.inspect.piece(&key, server, slot, &|| may_ask(&asked))).await.map_err(|e| e.to_string())??;
    let (mode, system) = {
        let s = lock(&app.settings);
        (s.inspect_grades.clone(), s.inspect_grading.clone())
    };
    let data = lock(&app.data);
    let skill_name = |id: u64| u32::try_from(id).ok().and_then(|id| data.skill_meta(id).0).unwrap_or_else(|| format!("Skill {id}"));
    Ok(graded(piece, data.line_shares(), &data.arcana(), &system, &mode, &class, &skill_name))
}

/// One of the Daevanion boards of a character already looked up, node by node.
#[tauri::command]
pub async fn inspect_board(app: State<'_, Arc<AppState>>, key: String, server: u16, board: u64) -> Result<BoardDetail, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    tauri::async_runtime::spawn_blocking(move || app.inspect.board(&key, server, board, &|| may_ask(&app))).await.map_err(|e| e.to_string())?
}

/// How many favourites the inspect window keeps.
const FAVOURITES_MOST: usize = 60;

/// Puts a character among the favourites, or takes them off: by name (as the index
/// writes it) and server, each once whatever the letters' case, the newest last.
fn favourite(list: &mut Vec<Target>, name: &str, server: u16, on: bool) -> Result<(), String> {
    let name = asked_name(name)?;
    if region(server).is_none() {
        return Err("pick a server".into());
    }
    list.retain(|f| !(f.server == server && f.name.to_lowercase() == name.to_lowercase()));
    if on {
        if list.len() >= FAVOURITES_MOST {
            return Err(format!("that's {FAVOURITES_MOST} favourites: take one off first"));
        }
        list.push(Target { name: name.to_string(), server });
    }
    Ok(())
}

/// Puts the favourites in the order given (dragged into it in the window): the same
/// characters, each once. Anything else is a list from before one was added or taken
/// off, and is refused.
fn reorder(list: &mut Vec<Target>, order: &[Target]) -> Result<(), String> {
    let changed = || "the favourites changed since: try again".to_string();
    let mut left = list.clone();
    let mut next = Vec::with_capacity(list.len());
    for o in order {
        let at = left.iter().position(|f| f.server == o.server && f.name.to_lowercase() == o.name.to_lowercase()).ok_or_else(changed)?;
        next.push(left.remove(at));
    }
    if !left.is_empty() {
        return Err(changed());
    }
    *list = next;
    Ok(())
}

/// Keeps the favourites in the order they were dragged into. Answers with them.
#[tauri::command]
pub fn order_inspect_favourites(app: State<'_, Arc<AppState>>, order: Vec<Target>) -> Result<Vec<Target>, String> {
    let mut s = lock(&app.settings);
    reorder(&mut s.inspect_favourites, &order)?;
    s.save(&app.config_dir);
    Ok(s.inspect_favourites.clone())
}

/// Stars a character, or takes the star off (kept in the settings, on this computer
/// only: it isn't part of an exported setup). Answers with the favourites now.
#[tauri::command]
pub fn set_inspect_favourite(app: State<'_, Arc<AppState>>, name: String, server: u16, on: bool) -> Result<Vec<Target>, String> {
    let mut s = lock(&app.settings);
    favourite(&mut s.inspect_favourites, &name, server, on)?;
    s.save(&app.config_dir);
    Ok(s.inspect_favourites.clone())
}

/// Whose gear the grades hold pieces against: top players' PvE gear, PvP gear, or all.
#[tauri::command]
pub fn set_inspect_grades(handle: AppHandle, app: State<'_, Arc<AppState>>, mode: String) -> Result<(), String> {
    if !crate::grades::MODES.contains(&mode.as_str()) {
        return Err(format!("no such grades: {mode}"));
    }
    {
        let mut s = lock(&app.settings);
        s.inspect_grades.clone_from(&mode);
        s.save(&app.config_dir);
    }
    // The inspect window grades again (set from the settings, or from its own switch).
    let _ = handle.emit("inspect-grades", mode);
    Ok(())
}

/// How a piece is scored: as kisk.app grades, or as aion2index.com scores.
#[tauri::command]
pub fn set_inspect_grading(handle: AppHandle, app: State<'_, Arc<AppState>>, system: String) -> Result<(), String> {
    if !crate::grades::SYSTEMS.contains(&system.as_str()) {
        return Err(format!("no such grading: {system}"));
    }
    {
        let mut s = lock(&app.settings);
        s.inspect_grading.clone_from(&system);
        s.save(&app.config_dir);
    }
    // The inspect window grades again, with the system's letters.
    let _ = handle.emit("inspect-grading", system);
    Ok(())
}

/// How many of a class's top players the grades are counted over, in the mode chosen
/// (none: no counts for the class).
#[tauri::command]
pub fn inspect_against(app: State<'_, Arc<AppState>>, class: String) -> Option<crate::grades::Against> {
    let mode = lock(&app.settings).inspect_grades.clone();
    lock(&app.data).line_shares().against(&mode, &class)
}

/// Whether a look ahead may be made: lookups and looking ahead on, and for one from a page
/// (`page`: in the launcher or a window of its own), a page with characters in it to click to
/// be seen. (The overlay's are on the overlay, whatever else shows.)
fn may_look_ahead(on: bool, shown: &Shown, page: bool) -> Result<(), String> {
    if !on {
        return Err("looking ahead is off (settings → general)".into());
    }
    if page && ![Page::Inspect, Page::Legions, Page::Battles, Page::Analysis].into_iter().any(|p| shown.page_showing(p)) {
        return Err(NOT_SHOWING.into());
    }
    Ok(())
}

/// Looks a character up ahead of a click: the pointer rested on their eye or name, or
/// pressed it (the pages' eager.js). Nothing is asked with lookups off, or with looking
/// ahead off, or for a page nobody can see.
#[tauri::command]
pub fn inspect_look_ahead(app: State<'_, Arc<AppState>>, from: WebviewWindow, name: String, server: u16) {
    let page = from.label() != hud::HUD;
    let may = move |app: &AppState| {
        let on = {
            let s = lock(&app.settings);
            s.inspect_lookups && s.inspect_ahead
        };
        may_look_ahead(on, &app.shown, page)
    };
    if may(&app).is_err() {
        return;
    }
    let target = match asked_name(&name) {
        Ok(name) if region(server).is_some() => Target { name: name.to_string(), server },
        _ => return,
    };
    // Kept as any look is, so the click finds them here or on their way. One at a time: a
    // pointer run down a list starts one lookup, not one a row.
    if app.inspect.ahead.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = Arc::clone(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _ = app.inspect.lookup(&target.name, target.server, false, &|| may(&app));
        app.inspect.ahead.store(false, Ordering::SeqCst);
    });
}

/// Whether a character is looked up ahead of a click (see `inspect_look_ahead`).
#[tauri::command]
pub fn set_inspect_ahead(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.inspect_ahead = on;
    s.save(&app.config_dir);
}

/// Whether the window, opened with nobody named, looks your own character up.
#[tauri::command]
pub fn set_inspect_own(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.inspect_own = on;
    s.save(&app.config_dir);
}

/// Whether characters can be looked up at all: off, the app asks nothing of anyone.
#[tauri::command]
pub fn set_inspect_lookups(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    {
        let mut s = lock(&app.settings);
        s.inspect_lookups = on;
        s.save(&app.config_dir);
    }
    if !on {
        lock(&app.inspect.kept).clear();
        lock(&app.inspect.targets).clear();
    }
    let _ = handle.emit("inspect-changed", on);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The index's two answers for a made-up character, shaped as it writes them: nulls
    /// for what's missing, numbers as numbers, the gear score last among the stats.
    fn answers() -> (Value, Value) {
        let info = json!({
            "profile": {
                "characterId": "AbC_dEf-123=", "characterName": "Testchanter", "characterLevel": 45, "className": "Chanter",
                "combatPower": 186_815, "raceName": "Asmodians", "serverId": 2503, "serverName": "Triniel", "regionName": "Teapot",
                "titleName": "Vanguard of Atreia", "titleGrade": "Special",
                "profileImage": "https://profileimg.plaync.com/game_profile_images/aion2global/images?gameServerKey=2503&charKey=1"
            },
            "stat": { "statList": [
                { "name": "Might", "type": "STR", "value": 97, "statSecondList": ["Attack increase +9.7%"] },
                { "name": "Dexterity", "type": "DEX", "value": 40, "statSecondList": ["Evasion increase +4%", "Block increase +4%"] },
                { "name": "Intelligence", "type": "INT", "value": 0, "statSecondList": null },
                { "name": "Constitution", "type": "CON", "value": 32, "statSecondList": ["HP increase +3.2%"] },
                { "name": "Precision", "type": "AGI", "value": 51, "statSecondList": [] },
                { "name": "Willpower", "type": "WIS", "value": 16, "statSecondList": [] },
                { "name": "Time [Siel]", "type": "Time", "value": 76, "statSecondList": ["Combat Speed +7.6%"] },
                { "name": "아이템레벨", "type": "ItemLevel", "value": 2896, "statSecondList": null }
            ] },
            "title": { "ownedCount": 228, "totalCount": 307, "titleList": [
                { "equipCategory": "Etc", "name": "Through Hell and Back", "grade": "Unique", "ownedCount": 70, "totalCount": 102, "equipStatList": [{ "desc": "Cooldown Reduction +3%" }], "statList": [{ "desc": "Block +10" }] },
                { "equipCategory": "Attack", "name": "Unbound by Genus", "grade": "Unique", "ownedCount": 75, "totalCount": 106, "equipStatList": [{ "desc": "PvE Damage Boost +4.5%" }, { "desc": "Attack Bonus +34" }] },
                { "equipCategory": "Defense", "name": "Rule All Creation", "grade": "Unique", "ownedCount": 83, "totalCount": 99, "equipStatList": null }
            ] },
            "ranking": { "rankingList": null },
            "daevanion": { "boardList": [{ "id": 81, "name": "Nezekan", "openNodeCount": 63, "totalNodeCount": 88, "icon": "https://assets.playnccdn.com/x.png" }] }
        });
        let equipment = json!({
            "equipment": { "equipmentList": [
                { "id": 210_630_053, "name": "Nuakum Boots", "grade": "Unique", "enchantLevel": 12, "exceedLevel": 0, "slotPos": 8, "slotPosName": "Boots", "icon": "https://assets.playnccdn.com/static-aion2-gamedata/resources/b.png" },
                { "id": 110_830_051, "name": "Enraged Kromede Rod", "grade": "Unique", "enchantLevel": 15, "exceedLevel": 3, "slotPos": 1, "slotPosName": "MainHand", "icon": "https://evil.example/x.png" },
                { "id": 810_130_001, "name": "Chalice of Vigor", "grade": "Unique", "enchantLevel": 5, "exceedLevel": 0, "slotPos": 41, "slotPosName": "Arcana1", "icon": null },
                { "id": 1, "name": "Something New", "grade": "Rare", "enchantLevel": 0, "exceedLevel": 0, "slotPos": 77, "slotPosName": "NewSlot" },
                { "id": 810_630_005, "name": "Scales of Vigor", "grade": "Unique", "enchantLevel": 5, "exceedLevel": 0, "slotPos": 46, "slotPosName": "Arcana6", "icon": null },
                { "id": 810_730_005, "name": "A Seventh", "grade": "Unique", "enchantLevel": 0, "exceedLevel": 0, "slotPos": 90, "slotPosName": "Arcana7", "icon": null }
            ], "skinList": [] },
            "petwing": { "pet": { "id": 1245, "level": 3, "name": "Azure Flame Kumiho", "icon": "https://assets.playnccdn.com/p.png" }, "wing": null },
            "skill": { "skillList": [
                { "id": 18_010_000, "name": "Onslaught", "category": "Active", "acquired": 1, "equip": 1, "skillLevel": 16, "icon": "https://assets.playnccdn.com/s.png" },
                { "id": 18_730_000, "name": "Protection Circle", "category": "Passive", "acquired": 1, "equip": 0, "skillLevel": 12 },
                { "id": 18_420_000, "name": "Guardian Blessing", "category": "Dp", "acquired": 1, "equip": 1, "skillLevel": 15 },
                { "id": 18_440_000, "name": "Barrier Spell", "category": "Dp", "acquired": 0, "equip": 0, "skillLevel": 0 }
            ] }
        });
        (info, equipment)
    }

    #[test]
    fn a_character_is_read_from_the_indexs_two_answers() {
        let (info, equipment) = answers();
        let c = character_from(&info, &equipment, 7).unwrap();
        assert_eq!((c.name.as_str(), c.class.as_str(), c.level, c.server, c.region.as_str()), ("Testchanter", "Chanter", 45, 2503, "Asia"));
        assert_eq!((c.combat_power, c.gear_score, c.key.as_str(), c.fetched_ms), (186_815, 2896, "AbC_dEf-123=", 7));
        // Their legion (the index's field for it is "regionName"); none when they have none.
        assert_eq!(c.legion, "Teapot");
        assert_eq!(character_from(&json!({ "profile": { "characterId": "x", "characterName": "Solo", "serverId": 2503 } }), &json!(null), 0).map(|c| c.legion), Some(String::new()));
        // The gear score isn't a stat; the first six are the main ones; a null list is none.
        assert_eq!(c.stats.len(), 7);
        assert_eq!((c.stats[2].name.as_str(), c.stats[2].kind, c.stats[2].effects.len()), ("Intelligence", "main", 0));
        assert_eq!((c.stats[6].kind, c.stats[6].effects[0].as_str()), ("divine", "Combat Speed +7.6%"));
        // Titles in our order, with what wearing them gives.
        assert_eq!(c.titles.worn.iter().map(|t| t.category).collect::<Vec<_>>(), ["offensive", "defensive", "other"]);
        assert_eq!((c.titles.owned, c.titles.total, c.titles.worn[0].effects.len(), c.titles.worn[1].effects.len()), (228, 307, 2, 0));
        assert_eq!((c.boards[0].id, c.boards[0].name.as_str(), c.boards[0].open, c.boards[0].total), (81, "Nezekan", 63, 88));
        // Gear in our order, a slot we don't know last; an icon from elsewhere is dropped.
        // Season 2's sixth Arcana card is one of the Arcana, and so is one we don't know
        // the number of yet, by its name; anything else unknown is "other".
        assert_eq!(
            c.gear.iter().map(|p| (p.label.as_str(), p.group, p.slot)).collect::<Vec<_>>(),
            [("weapon", "weapons", 1), ("boots", "armour", 8), ("arcana", "arcana", 41), ("arcana", "arcana", 46), ("newslot", "other", 77), ("arcana", "arcana", 90)]
        );
        assert_eq!((c.gear[0].enchant, c.gear[0].exceed, c.gear[0].icon.as_deref()), (15, 3, None));
        assert!(c.gear[1].icon.as_deref().is_some_and(|i| i.ends_with("/b.png")));
        assert_eq!((c.pet.as_ref().map(|p| p.level), c.wings.is_none()), (Some(3), true));
        // Only skills they have: a stigma never learned isn't listed.
        assert_eq!(c.skills.iter().map(|s| (s.group, s.level, s.equipped)).collect::<Vec<_>>(), [("active", 16, true), ("passive", 12, false), ("stigma", 15, true)]);
        assert!(c.portrait.is_some());
    }

    #[test]
    fn an_answer_that_names_nobody_is_no_character() {
        assert_eq!(character_from(&json!({}), &json!({}), 0), None);
        assert_eq!(character_from(&json!({ "profile": { "characterId": "x" } }), &json!(null), 0), None);
        assert_eq!(character_from(&json!({ "detail": "Resource not found", "status": 404 }), &json!([]), 0), None);
    }

    #[test]
    fn a_pieces_lines_stones_and_set_are_read() {
        let v = json!({
            "level": 86, "categoryName": "Shoes", "soulBindRate": "90.9", "subStatCount": 4, "subSkillCountMax": 4, "magicStoneSlotCount": 4, "godStoneSlotCount": 1, "maxEnchantLevel": 15, "maxExceedEnchantLevel": 5,
            "mainStats": [{ "name": "Defense", "value": "424", "extra": "300" }, { "name": "Combat Speed", "value": "1%", "extra": "0%" }, { "name": "HP", "value": "172", "extra": "0" }],
            "subStats": [{ "id": "MoveSpeed", "name": "Move Speed", "value": "9.7%" }, { "id": "Block", "name": "Block", "value": "26" }],
            "subSkills": [{ "id": 18_730_000, "level": 1, "name": "Protection Circle", "icon": "https://assets.playnccdn.com/k.png" }],
            "magicStoneStat": [{ "name": "Critical Hit", "value": "+10", "grade": "Legend", "slotPos": 0 }],
            "godStoneStat": [{ "name": "Theostone: Rathman's Greed", "desc": "Has a 20% chance to deal 125 AoE Wind damage", "grade": "Rare" }],
            "set": { "name": "Primal Vigor", "equippedCount": 2, "bonuses": [{ "degree": 2, "descriptions": ["+60 PvE Attack when HP is 70% or more"] }, { "degree": 4, "descriptions": [] }] }
        });
        let d = piece_from(&v, 8);
        assert_eq!((d.slot, d.level, d.category.as_str(), d.soul_bind.as_str(), d.max_enchant, d.max_exceed), (8, 86, "Shoes", "90.9", 15, 5));
        assert_eq!(d.main.iter().map(|m| m.extra.as_str()).collect::<Vec<_>>(), ["300", "", ""]);
        assert_eq!((d.lines[0].id.as_str(), d.skills[0].id, d.rerolls, d.grade.is_none()), ("MoveSpeed", 18_730_000, 4, true));
        assert_eq!((d.stone_slots, d.theostone_slots, d.plan.is_none()), (4, 1, true));
        // Graded against the shipped counts: a plan comes with it, its skills named.
        let data = gamedata();
        let (shares, cards) = (data.line_shares(), data.arcana());
        let g = graded(d.clone(), shares, &cards, "kisk", "pve", "Chanter", &|id| format!("skill {id}"));
        // The other system: its own score and bands, and each line a whole, three quarters or nothing.
        let held = graded(d.clone(), shares, &cards, "aion2index", "pve", "Chanter", &|id| format!("skill {id}"));
        let held_grade = held.grade.clone().unwrap();
        assert!(crate::grades::BANDS.iter().any(|(_, band)| *band == held_grade.letter) && held_grade.score >= g.grade.as_ref().unwrap().score);
        assert!(held.lines.iter().all(|l| l.part.is_some_and(|p| [0.0, 0.75, 1.0].contains(&p.weight))));
        // kisk's best boots have six lines, the most any piece holds; aion2index's 100 is the
        // three this one has.
        assert_eq!((g.ideal.as_ref().unwrap().lines.len(), held.ideal.as_ref().unwrap().lines.len()), (6, 3));
        let plan = g.plan.unwrap();
        assert!(g.grade.is_some() && g.lines[0].part.is_some());
        assert_eq!(plan.rerolls.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["Block", "Protection Circle"]);
        assert!(plan.hopes.iter().all(|h| !h.name.is_empty() && h.adds > 0.0) && plan.hopes.iter().any(|h| h.skill && h.name.starts_with("skill ")));
        // Three lines here of the four it's made with, and the one a Philosopher's Stone adds.
        assert!(plan.room == 2 && plan.room_adds > 0.0 && plan.potential.unwrap().score > g.grade.unwrap().score);
        assert_eq!((d.lines.len(), d.lines[0].value.as_str(), d.skills[0].level, d.stones[0].grade.as_str(), d.theostones.len()), (2, "9.7%", 1, "Legend", 1));
        let set = d.set.unwrap();
        assert_eq!((set.name.as_str(), set.worn, set.bonuses.len(), set.bonuses[0].pieces), ("Primal Vigor", 2, 1, 2));
        // A rune has none of it, and says `null` or nothing.
        let bare = piece_from(&json!({ "level": 40, "subStats": null }), 23);
        assert!(bare.lines.is_empty() && bare.set.is_none() && bare.soul_bind.is_empty());
    }

    fn gamedata() -> crate::gamedata::GameData {
        crate::gamedata::GameData::load_for_tests(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata").into())
    }

    /// The classes, as the character index names them, each with its number, and the other
    /// name two of them go by.
    const CLASSES: [(&str, u32); 11] = [("Elementalist", 16), ("Fighter", 19), ("Gladiator", 11), ("Templar", 12), ("Assassin", 13), ("Ranger", 14), ("Sorcerer", 15), ("Spiritmaster", 16), ("Cleric", 17), ("Chanter", 18), ("Brawler", 19)];

    /// An Arcana worn, as the index answers.
    fn card(slot: u64, max_enchant: u64, skills: &[(u64, u64)]) -> PieceDetail {
        piece_from(&json!({ "level": 90, "maxEnchantLevel": max_enchant, "subSkills": skills.iter().map(|(id, level)| json!({ "id": id, "level": level, "name": id.to_string() })).collect::<Vec<_>>() }), slot)
    }

    /// The Chanter's Bell a player showed us (January 2027): three of its "best" skills were a
    /// Mirror's and a Parchment's, and the fourth stood at a level no skill has.
    #[test]
    fn a_bells_best_is_a_bell() {
        let data = gamedata();
        let name = |id: u64| data.skill_meta(id as u32).0.unwrap_or_default();
        let as_shown = |slot, max_enchant, class: &str, skills: &[(u64, u64)]| graded(card(slot, max_enchant, skills), data.line_shares(), &data.arcana(), "aion2index", "pve", class, &name);
        let bell = as_shown(44, 5, "Chanter", &[(18_750_000, 2), (18_790_000, 3), (18_710_000, 2), (18_770_000, 2)]);
        let rows = |p: &PieceDetail| p.ideal.as_ref().unwrap().lines.iter().map(|l| format!("{} {}{}", l.name, l.value, if l.have { " has" } else { "" })).collect::<Vec<_>>();
        assert_eq!(rows(&bell), ["Attack Preparation +4 has", "Blessing of Life +3 has", "Protection Circle +1", "Raging Spell +1 has"]);
        // Survival Willpower, which hardly anyone carries, for Protection Circle, which hardly
        // more do: not worth saying.
        let plan = bell.plan.as_ref().unwrap();
        assert!(plan.hopes.is_empty() && plan.rerolls.is_empty() && plan.potential.is_none());
        assert!(bell.skills.iter().all(|s| s.part.is_some()));
        // Without its most carried skill: that one, for the one fewest carry.
        let bell = as_shown(44, 5, "Chanter", &[(18_790_000, 3), (18_710_000, 2), (18_770_000, 2), (18_730_000, 2)]);
        let plan = bell.plan.as_ref().unwrap();
        assert_eq!((plan.hopes.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), plan.rerolls.iter().map(|r| r.name.as_str()).collect::<Vec<_>>()), (vec!["Attack Preparation"], vec!["18790000"]));
        // The best there is: 100, in the system's own word.
        let best = as_shown(44, 5, "Chanter", &[(18_750_000, 4), (18_710_000, 3), (18_770_000, 1), (18_730_000, 1)]).grade.unwrap();
        assert!((best.score - 100.0).abs() < 1e-9 && best.letter == "Radiant");

        // What the rules don't know isn't graded, and nothing is called its best: a Mirror's
        // skill on a Bell, a level no skill gets, a card of another class, a grade or a class
        // there's no data of, a stat Arcana, and every card when the data isn't there.
        for (slot, max_enchant, class, skills) in [
            (44, 5, "Chanter", &[(18_760_000, 1), (18_710_000, 1), (18_770_000, 1), (18_730_000, 1)][..]),
            (44, 5, "Chanter", &[(18_750_000, 6), (18_710_000, 1), (18_770_000, 1), (18_730_000, 1)]),
            (44, 5, "Cleric", &[(18_750_000, 1), (18_710_000, 1), (18_770_000, 1), (18_730_000, 1)]),
            (44, 7, "Chanter", &[(18_750_000, 1), (18_710_000, 1), (18_770_000, 1), (18_730_000, 1)]),
            (44, 5, "Bard", &[(18_750_000, 1), (18_710_000, 1), (18_770_000, 1), (18_730_000, 1)]),
            (47, 5, "Chanter", &[]),
        ] {
            let p = as_shown(slot, max_enchant, class, skills);
            assert!(p.grade.is_none() && p.plan.is_none() && p.ideal.is_none() && p.skills.len() == skills.len(), "{slot} {max_enchant} {class} {skills:?}");
        }
        let bare = graded(card(44, 5, &[(18_750_000, 4), (18_710_000, 3), (18_770_000, 1), (18_730_000, 1)]), data.line_shares(), &crate::arcana::Book::default(), "kisk", "pve", "Chanter", &name);
        assert!(bare.grade.is_none() && bare.plan.is_none() && bare.ideal.is_none());
    }

    /// The guard on everything the page calls best or says to hope for, over the shipped data
    /// for each class, kind of card, grade and mode: an Arcana's skills are of its kind's
    /// pools, at levels and in a number such a card can have; the best card scores 100 and
    /// none scores more. (Checked against the data file itself, not by the code under test.)
    #[test]
    fn no_arcana_is_held_against_a_card_there_cant_be() {
        let data = gamedata();
        let (shares, cards) = (data.line_shares(), data.arcana());
        let file: Value = serde_json::from_str(&std::fs::read_to_string(data.dir().join("arcana.json")).unwrap()).unwrap();
        let ids = |v: &Value| v.as_array().unwrap().iter().map(|n| n.as_u64().unwrap()).collect::<Vec<_>>();
        let (slots, max_level) = (file["rules"]["slots"].as_u64().unwrap() as usize, file["rules"]["max_level"].as_u64().unwrap());
        let mut seen = 0;
        // (Which of a pool's skills, by the size of the pool and of the card.)
        let mut sets: BTreeMap<(usize, usize), Vec<u32>> = BTreeMap::new();
        for (class, code) in CLASSES {
            for kind in file["kinds"].as_array().unwrap().iter().filter(|k| k["carries"] == "skills") {
                let slot = kind["slot"].as_u64().unwrap();
                let pool: Vec<u64> = ids(&kind["pools"]).iter().flat_map(|p| ids(&file["classes"][code.to_string()]["pools"][p.to_string()])).collect();
                for (grade, rule) in file["rules"]["grades"].as_object().unwrap() {
                    let (at_first, max_enchant) = (rule["skills"].as_u64().unwrap() as usize, rule["max_enchant"].as_u64().unwrap());
                    let levels = at_first as u64 + max_enchant;
                    for mode in crate::grades::MODES {
                        let at = format!("{class} {slot} {grade} {mode}");
                        let show = |skills: &[(u64, u64)]| graded(card(slot, max_enchant, skills), shares, &cards, "kisk", mode, class, &|id| id.to_string());
                        // What's said of a card, held to what such a card can be.
                        let check = |skills: &[(u64, u64)]| {
                            let p = show(skills);
                            let (ideal, plan, score) = (p.ideal.unwrap(), p.plan.unwrap(), p.grade.unwrap().score);
                            let best: Vec<(u64, u64, f64)> = ideal.lines.iter().map(|l| (l.name.parse().unwrap(), l.value[1..].parse().unwrap(), l.share)).collect();
                            assert!(!best.is_empty() && best.len() <= slots.min(levels as usize), "{at}: {best:?}");
                            assert!(best.iter().enumerate().all(|(i, (id, level, share))| pool.contains(id) && (1..=max_level).contains(level) && *share > 0.0 && !best[..i].iter().any(|b| b.0 == *id)), "{at}: {best:?}");
                            assert!(best.iter().map(|b| b.1).sum::<u64>() <= levels, "{at}: {best:?}");
                            for h in &plan.hopes {
                                let id: u64 = h.name.parse().unwrap();
                                assert!(best.iter().any(|b| b.0 == id) && !skills.iter().any(|(have, _)| *have == id), "{at}: hopes for {id}");
                            }
                            assert!(plan.rerolls.len() <= plan.hopes.len() && plan.rerolls.iter().all(|r| skills.iter().any(|(id, _)| id.to_string() == r.name) && !best.iter().any(|b| b.0.to_string() == r.name)), "{at}");
                            // What it's worth against the best one, without the 100 it's held to.
                            let worth: f64 = p.skills.iter().map(|s| s.part.unwrap().share * s.level as f64).sum();
                            (best.clone(), score, worth / best.iter().map(|b| b.1 as f64 * b.2).sum::<f64>(), plan.hopes.len())
                        };
                        // Plain cards at +0, from either end of the pool.
                        let plain: Vec<(u64, u64)> = pool[..at_first].iter().map(|id| (*id, 1)).collect();
                        let (best, ..) = check(&plain);
                        check(&pool[pool.len() - at_first..].iter().map(|id| (*id, 1)).collect::<Vec<_>>());
                        // The best card (whatever isn't counted fills it up): 100, and nothing to want.
                        let mut skills: Vec<(u64, u64)> = best.iter().map(|b| (b.0, b.1)).collect();
                        let rest: Vec<u64> = pool.iter().copied().filter(|id| !best.iter().any(|b| b.0 == *id)).collect();
                        let fill = slots.min(levels as usize) - skills.len();
                        skills.extend(rest.iter().take(fill).map(|id| (*id, 1)));
                        let (_, score, _, hopes) = check(&skills);
                        assert!((score - 100.0).abs() < 1e-9 && hopes == 0, "{at}: the best card is {score}");
                        seen += 1;
                        // No card of its grade that gets a score beats it: every set of as many
                        // skills as it can have (of the large pools, some), its levels laid on
                        // the most carried first.
                        let n = pool.len();
                        let most = slots.min(levels as usize);
                        let mut share: BTreeMap<u64, f64> = BTreeMap::new();
                        for some in pool.chunks_exact(at_first).chain([&pool[n - at_first..]]) {
                            let p = show(&some.iter().map(|id| (*id, 1)).collect::<Vec<_>>());
                            share.extend(p.skills.iter().map(|s| (s.id, s.part.unwrap().share)));
                        }
                        for count in at_first..=most {
                            let sets = sets.entry((n, count)).or_insert_with(|| (0..1u32 << n).filter(|m| m.count_ones() as usize == count).step_by(if n > 6 { 211 } else { 1 }).collect::<Vec<_>>());
                            for set in sets.iter() {
                                let mut skills: Vec<(u64, u64)> = (0..n).filter(|i| set >> i & 1 == 1).map(|i| (pool[i], 1)).collect();
                                skills.sort_by(|a, b| share[&b.0].total_cmp(&share[&a.0]));
                                if count < most {
                                    let (_, _, against, _) = check(&skills);
                                    assert!(against <= 1.0 + 1e-9, "{at}: {skills:?} beats the best");
                                }
                                let mut left = levels - count as u64;
                                for skill in &mut skills {
                                    let more = left.min(max_level - 1);
                                    skill.1 += more;
                                    left -= more;
                                }
                                if count < most {
                                    // Raised with a place still empty: no card the rules know,
                                    // and nothing is said of it.
                                    let p = show(&skills);
                                    assert!(p.grade.is_none() && p.plan.is_none() && p.ideal.is_none(), "{at}: {skills:?}");
                                    continue;
                                }
                                let (_, _, against, _) = check(&skills);
                                assert!(against <= 1.0 + 1e-9, "{at}: {skills:?} beats the best");
                            }
                        }
                    }
                }
            }
        }
        assert_eq!(seen, CLASSES.len() * 6 * 4 * 3);
    }

    /// The same guard for gear: each line called best or hoped for is one some item we know of
    /// rolls on the slot, or a skill of the class's own of the sort the slot carries; there
    /// are never more than the piece can hold; and the best piece scores 100, in both systems.
    #[test]
    fn no_piece_is_told_to_have_a_line_it_cant_roll() {
        let data = gamedata();
        let (shares, cards) = (data.line_shares(), data.arcana());
        let file: Value = serde_json::from_str(&std::fs::read_to_string(data.dir().join("arcana.json")).unwrap()).unwrap();
        for (class, code) in CLASSES {
            let pools = &file["classes"][code.to_string()]["pools"];
            // (The small cards' pools: two of actives, two of passives.)
            let of = |kinds: [&str; 2]| kinds.iter().flat_map(|k| pools[*k].as_array().unwrap()).map(ToString::to_string).collect::<Vec<_>>();
            let (actives, passives) = (of(["2", "3"]), of(["4", "5"]));
            for slot in [1, 2, 3, 4, 5, 6, 7, 8, 19, 10, 11, 12, 13, 14, 15, 16] {
                let rolls = shares.rolls_on(slot);
                let own: &[String] = match slot {
                    1 | 2 | 13 | 14 => &actives,
                    15 | 16 => &[],
                    _ => &passives,
                };
                let can = |name: &str, skill: bool| if skill { own.iter().any(|id| id == name) } else { rolls.contains_key(name) };
                for mode in crate::grades::MODES {
                    for system in crate::grades::SYSTEMS {
                        let at = format!("{class} {slot} {mode} {system}");
                        let show = |stats: &[(String, String)], skills: &[String], made_with: usize| {
                            let p = piece_from(
                                &json!({
                                    "subStatCount": made_with,
                                    "subStats": stats.iter().map(|(id, value)| json!({ "id": id, "name": id, "value": value })).collect::<Vec<_>>(),
                                    "subSkills": skills.iter().map(|id| json!({ "id": id.parse::<u64>().unwrap(), "level": 1, "name": id })).collect::<Vec<_>>(),
                                }),
                                slot,
                            );
                            let p = graded(p, shares, &cards, system, mode, class, &|id| id.to_string());
                            let (ideal, plan) = (p.ideal.unwrap(), p.plan.unwrap());
                            let held = stats.len() + skills.len();
                            assert!(ideal.lines.len() <= if system == "kisk" { 6 } else { held }, "{at}: {} lines", ideal.lines.len());
                            for (i, l) in ideal.lines.iter().enumerate() {
                                assert!(can(&l.name, l.skill) && (l.skill || !l.value.is_empty()), "{at}: the best has {}", l.name);
                                assert!(!ideal.lines[..i].iter().any(|o| o.name == l.name), "{at}: {} twice", l.name);
                            }
                            for h in &plan.hopes {
                                assert!(can(&h.name, h.skill), "{at}: hopes for {}", h.name);
                            }
                            assert!(plan.rerolls.iter().all(|r| stats.iter().any(|(id, _)| *id == r.name) || skills.contains(&r.name)), "{at}");
                            (ideal, plan.hopes.len(), p.grade.unwrap().score)
                        };
                        // Lines nobody wants: everything there is to hope for.
                        let poor: Vec<(String, String)> = (0..4).map(|n| (format!("Nothing{n}"), "1".to_string())).collect();
                        let (best, hopes, _) = show(&poor, &[], 4);
                        assert!(hopes > 0, "{at}");
                        // The best piece itself, its skills under the IDs a worn piece has.
                        let stats: Vec<(String, String)> = best.lines.iter().filter(|l| !l.skill).map(|l| rolls[&l.name].clone()).map(|(id, v)| (id, v.to_string())).collect();
                        let skills: Vec<String> = best.lines.iter().filter(|l| l.skill).map(|l| l.name.clone()).collect();
                        let (again, _, score) = show(&stats, &skills, best.lines.len() - 1);
                        assert!((score - 100.0).abs() < 1e-9 && again.have == again.lines.len(), "{at}: the best piece is {score}, with {} of {}", again.have, again.lines.len());
                    }
                }
            }
        }
    }

    /// The arcana window's cards: the character and their Arcana pieces as last looked up,
    /// asking nothing again; the gear isn't among them.
    #[test]
    fn the_arcana_windows_cards_come_from_whats_kept() {
        let (info, equipment) = answers();
        let character = character_from(&info, &equipment, 7).unwrap();
        let piece = |slot: u64, skill: u64| {
            let answer = json!({
                "maxEnchantLevel": 5, "mainStats": [{ "name": "Time [Siel]", "value": "20", "extra": "5" }], "subStats": [{ "id": "Block", "name": "Block", "value": "26" }],
                "subSkills": [{ "id": skill, "level": 3, "name": "Onslaught" }, { "id": u64::MAX, "level": 900, "name": "Odd" }],
                "set": { "name": "Primal Vigor", "equippedCount": 2, "bonuses": [{ "degree": 2, "descriptions": ["a", "b"] }] }
            });
            (slot, piece_from(&answer, slot))
        };
        let inspect = Inspect::default();
        let pieces = HashMap::from([piece(41, 18_010_000), piece(46, 18_010_000), piece(90, 18_010_000)]);
        lock(&inspect.kept).push(Kept { at: Instant::now(), character, pieces, boards: HashMap::new() });
        let you = Target { name: "testchanter".into(), server: 2503 };
        let worn = inspect.arcana(&you, false, &|| Ok(())).unwrap();
        assert_eq!((worn.name.as_str(), worn.server_name.as_str(), worn.class, worn.fetched_ms), ("Testchanter", "Triniel", Some(18), 7));
        assert_eq!(worn.cards.iter().map(|c| (c.slot, c.id, c.grade.as_str(), c.enchant, c.max_enchant)).collect::<Vec<_>>(), [(41, 810_130_001, "Unique", 5, 5), (46, 810_630_005, "Unique", 5, 5), (90, 810_730_005, "Unique", 0, 5)]);
        let first = &worn.cards[0];
        assert_eq!(first.stats.iter().map(|s| (s.name.as_str(), s.value.as_str(), s.extra.as_str())).collect::<Vec<_>>(), [("Time [Siel]", "20", "5"), ("Block", "26", "")]);
        // A number that couldn't be one is kept as a skill nobody knows, not dropped.
        assert_eq!(first.skills.iter().map(|s| (s.id, s.level)).collect::<Vec<_>>(), [(18_010_000, 3), (0, 255)]);
        // The character's own levels, 0 for the one not learned (the window leaves the ones no
        // card carries).
        assert_eq!(worn.levels, std::collections::BTreeMap::from([(18_010_000, 16), (18_420_000, 15), (18_440_000, 0), (18_730_000, 12)]));
        assert_eq!(first.set.as_ref().map(|s| (s.worn, s.bonuses[0].pieces, s.bonuses[0].text.as_str())), Some((2, 2, "a · b")));
        // No longer wanted: that is the answer, and no piece still missing is asked for.
        lock(&inspect.kept)[0].pieces.clear();
        assert_eq!(inspect.arcana(&you, false, &|| Err("closed".into())).err().as_deref(), Some("closed"));
        assert!(lock(&inspect.kept)[0].pieces.is_empty());
    }

    /// Whether they're still wanted is asked before every request, whichever it is: a page
    /// that was left gets nothing more, in the words that have it ask again once it shows.
    /// (Were one of these asked for, the test would be asking the index.)
    #[test]
    fn nothing_is_asked_of_the_index_for_a_page_that_was_left() {
        let times = AtomicUsize::new(0);
        let left = || {
            times.fetch_add(1, Ordering::SeqCst);
            Err(NOT_SHOWING.to_string())
        };
        let asks = |n: usize| assert_eq!(times.swap(0, Ordering::SeqCst), n);
        let inspect = Inspect::default();
        // Never looked up: the search.
        assert_eq!(inspect.lookup("Testchanter", 2503, false, &left).err().as_deref(), Some(NOT_SHOWING));
        asks(1);
        // Their ID known: the two answers, neither of them asked for, nor the search instead.
        lock(&inspect.keys).insert(("testchanter".into(), 2503), "AbC_dEf-123=".into());
        assert_eq!(inspect.lookup("Testchanter", 2503, false, &left).err().as_deref(), Some(NOT_SHOWING));
        asks(2);
        assert!(lock(&inspect.keys).len() == 1 && lock(&inspect.flying).is_empty());
        let you = Target { name: "Testchanter".into(), server: 2503 };
        assert_eq!(inspect.arcana(&you, false, &left).err().as_deref(), Some(NOT_SHOWING));
        asks(2);
        // A piece and a board of someone who's kept; what was read of them is there all the same.
        let (info, equipment) = answers();
        let character = character_from(&info, &equipment, 7).unwrap();
        let piece = piece_from(&json!({ "level": 86 }), 1);
        lock(&inspect.kept).push(Kept { at: Instant::now(), character, pieces: HashMap::from([(1, piece)]), boards: HashMap::new() });
        assert_eq!(inspect.piece("AbC_dEf-123=", 2503, 8, &left).err().as_deref(), Some(NOT_SHOWING));
        assert_eq!(inspect.board("AbC_dEf-123=", 2503, 81, &left).err().as_deref(), Some(NOT_SHOWING));
        asks(2);
        assert!(inspect.lookup("Testchanter", 2503, false, &left).is_ok() && inspect.piece("AbC_dEf-123=", 2503, 1, &left).is_ok());
        asks(0);
        // Wanted again by the time the cards are put together, it's still in those words.
        let turns = AtomicUsize::new(0);
        let back_soon = || if turns.fetch_add(1, Ordering::SeqCst) < 3 { Err(NOT_SHOWING.to_string()) } else { Ok(()) };
        assert_eq!(inspect.arcana(&you, false, &back_soon).err().as_deref(), Some(NOT_SHOWING));
    }

    /// A request that waited its turn while its page was left isn't made: only the ones
    /// already on their way are.
    #[test]
    fn what_waits_at_the_gate_isnt_asked_for_once_its_page_is_left() {
        use std::io::Write;
        let site = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = site.local_addr().unwrap();
        let inspect = Inspect::default();
        let shown = AtomicBool::new(true);
        let still = || if shown.load(Ordering::SeqCst) { Ok(()) } else { Err(NOT_SHOWING.to_string()) };
        let ask = || inspect.get(&format!("http://{at}/piece"), &still);
        std::thread::scope(|s| {
            let gone: Vec<_> = (0..AT_ONCE).map(|_| s.spawn(ask)).collect();
            let doors: Vec<_> = (0..AT_ONCE).map(|_| site.accept().unwrap().0).collect();
            let waiting: Vec<_> = (0..2).map(|_| s.spawn(ask)).collect();
            shown.store(false, Ordering::SeqCst);
            for mut to in doors {
                let _ = to.read(&mut [0; 4096]).unwrap();
                to.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}").unwrap();
            }
            assert!(gone.into_iter().all(|t| t.join().unwrap() == Ok(json!({}))));
            assert!(waiting.into_iter().all(|t| t.join().unwrap() == Err(Failed::Held(NOT_SHOWING.into()))));
        });
        site.set_nonblocking(true).unwrap();
        assert!(site.accept().is_err(), "one more came");
    }

    /// A look ahead given up as its page was left isn't the answer for a click that was
    /// waiting on it: that one asks for itself, by its own page.
    #[test]
    fn a_click_isnt_refused_for_the_look_ahead_it_waited_on() {
        let inspect = Inspect::default();
        let who = ("testchanter".to_string(), 2503u16);
        let asked = AtomicUsize::new(0);
        // (Still wanted when it's told the look ahead was given up; then not, or this would
        // ask the index.)
        let still = || if asked.fetch_add(1, Ordering::SeqCst) == 0 { Ok(()) } else { Err("its own page was left".to_string()) };
        let refused = |still: Still| {
            let ahead = Arc::new(Flight::default());
            lock(&inspect.flying).insert(who.clone(), Arc::clone(&ahead));
            std::thread::scope(|s| {
                let click = s.spawn(|| inspect.lookup("Testchanter", 2503, false, still));
                // (Till it has found the look ahead under way: here, in the list, and there.)
                while Arc::strong_count(&ahead) < 3 {
                    std::thread::sleep(Duration::from_millis(1));
                }
                Landing { inspect: &inspect, who: &who, flight: &ahead }.land(Err(Failed::Held("the look ahead's was left".into())));
                click.join().unwrap().err()
            })
        };
        assert_eq!(refused(&still).as_deref(), Some("its own page was left"));
        assert_eq!(asked.load(Ordering::SeqCst), 2);
        // Not wanted any more either: that's the end of it.
        assert_eq!(refused(&|| Err("left too".into())).as_deref(), Some("the look ahead's was left"));
        assert!(lock(&inspect.flying).is_empty());
    }

    /// The overlay's eye puts the launcher away only when the page is on that character: not
    /// after someone else was looked up in the page itself.
    #[test]
    fn the_app_knows_who_the_page_is_on() {
        let t = |name: &str, server: u16| Target { name: name.into(), server };
        let on = |i: &Inspect| i.on_page(LAUNCHER).map(|on| (on.who.name.clone(), on.yours));
        let (info, equipment) = answers();
        let found = Ok(character_from(&info, &equipment, 7).unwrap());
        let inspect = Inspect::default();
        let turn_to = |who: &Target| inspect.turn_to(LAUNCHER, who, false);
        let looked_up = |who: &Target, said: &Result<Character, String>| inspect.looked_up(LAUNCHER, who, said);
        // An eye, someone else typed in the page, and the first eye again: shown again.
        assert!(!turn_to(&t("Testsorc", 2503)));
        assert!(!turn_to(&t("testchanter", 2503)));
        looked_up(&t("testchanter", 2503), &found);
        assert_eq!(on(&inspect), Some(("Testchanter".into(), false)));
        assert!(!turn_to(&t("Testsorc", 2503)));
        assert!(turn_to(&t("Testsorc", 2503)) && !turn_to(&t("Testsorc", 1203)));
        // An answer for someone the page has turned from changes nothing.
        looked_up(&t("testchanter", 2503), &Err("no such character".into()));
        assert_eq!(on(&inspect), Some(("Testsorc".into(), false)));
        // Put off as the page was left, it's still on them; found to be nobody, it's on nobody.
        looked_up(&t("Testsorc", 1203), &Err(NOT_SHOWING.into()));
        assert!(on(&inspect).is_some());
        looked_up(&t("Testsorc", 1203), &Err("no such character".into()));
        assert_eq!(on(&inspect), None);
        // Your own character is that however they were looked up, and still is once you play
        // another; someone else after them isn't.
        assert!(!inspect.turn_to(LAUNCHER, &t("Testchanter", 2503), true));
        assert!(turn_to(&t("Testchanter", 2503)));
        looked_up(&t("Testchanter", 2503), &found);
        assert_eq!(on(&inspect), Some(("Testchanter".into(), true)));
        assert!(!turn_to(&t("Testsorc", 2503)));
        assert_eq!(on(&inspect), Some(("Testsorc".into(), false)));
        assert!(inspect.turn_to(LAUNCHER, &t("testsorc", 2503), true));
        assert_eq!(on(&inspect), Some(("Testsorc".into(), true)));
    }

    /// The launcher's page and each window of its own are on a character each: what's looked up
    /// in one is nothing to the others.
    #[test]
    fn every_inspect_window_keeps_its_own_character() {
        let t = |name: &str| Target { name: name.into(), server: 2503 };
        let inspect = Inspect::default();
        let shown = Shown::default();
        let open = |slot: u8| {
            shown.outs.claim(Page::Inspect, slot, popout::Keys::new(), Vec::new(), None).unwrap();
            popout::label(Page::Inspect, slot)
        };
        let (first, second) = (open(1), open(2));
        for (at, name) in [(LAUNCHER, "Testchanter"), (first.as_str(), "Testsorc"), (second.as_str(), "Testranger")] {
            assert!(!inspect.turn_to(at, &t(name), false));
        }
        let on = |at: &str| inspect.on_page(at).map(|on| on.who.name);
        inspect.turn_to(LAUNCHER, &t("Testcleric"), false);
        inspect.looked_up(&second, &t("Testranger"), &Err("no such character".into()));
        assert_eq!((on(LAUNCHER), on(&first), on(&second)), (Some("Testcleric".into()), Some("Testsorc".into()), None));
        // Whose window someone has already: never the launcher's, nor one that's gone.
        assert_eq!(inspect.window_on(&shown, &t("testsorc")), Some(first.clone()));
        assert_eq!((inspect.window_on(&shown, &t("Testcleric")), inspect.window_on(&shown, &t("Testranger"))), (None, None));
        assert_eq!(inspect.forget(&first).map(|on| on.who), Some(t("Testsorc")));
        assert_eq!((on(&first), on(LAUNCHER)), (None, Some("Testcleric".into())));
        shown.outs.close(&first);
        inspect.turn_to(&first, &t("Testsorc"), false);
        assert_eq!(inspect.window_on(&shown, &t("Testsorc")), None);
        // Put back into the launcher's page, or with nobody on it.
        inspect.put_back(LAUNCHER, Some(OnPage { who: t("Testsorc"), yours: false }));
        assert_eq!(on(LAUNCHER), Some("Testsorc".into()));
        inspect.put_back(LAUNCHER, None);
        assert_eq!(on(LAUNCHER), None);
        // (What it says at the limit names it.)
        assert!(SIX_OPEN.starts_with("six ") && popout::INSPECTS == 6);
    }

    #[test]
    fn the_page_opens_on_the_character_youre_playing() {
        let t = |name: &str| Target { name: name.into(), server: 2503 };
        let on = |name: &str, yours: bool| OnPage { who: t(name), yours };
        let you = |name: &str| Some(t(name));
        let opens_on = |on: Option<&OnPage>, you: Option<&Target>| super::opens_on(LAUNCHER, on, you);
        assert_eq!(opens_on(None, you("Testchanter").as_ref()), you("Testchanter"));
        assert_eq!(opens_on(None, None), None);
        // The same one: the page has them. Another by now: on that one.
        assert_eq!(opens_on(Some(&on("Testchanter", true)), you("Testchanter").as_ref()), None);
        assert_eq!(opens_on(Some(&on("Testchanter", true)), you("Testsorc").as_ref()), you("Testsorc"));
        assert_eq!(opens_on(Some(&on("Testchanter", true)), None), None);
        // Someone you looked up isn't taken from you.
        assert_eq!(opens_on(Some(&on("Testranger", false)), you("Testchanter").as_ref()), None);
        // A window of its own stays on whom it was opened on; on nobody it's as the launcher's.
        let own_window = |on: Option<&OnPage>| super::opens_on("pop-inspect-1", on, you("Testsorc").as_ref());
        assert_eq!((own_window(Some(&on("Testchanter", true))), own_window(None)), (None, you("Testsorc")));
        // A page that's kept goes by the same: what it's on is asked, not whether it was just
        // made. Opened before the meter knew you, or found to be on nobody, it's on nobody.
        let inspect = Inspect::default();
        let opens = |you: Option<&Target>| opens_on(inspect.on_page(LAUNCHER).as_ref(), you);
        assert_eq!((opens(None), opens(you("Testchanter").as_ref())), (None, you("Testchanter")));
        inspect.turn_to(LAUNCHER, &t("Testchanter"), true);
        assert_eq!(opens(you("Testchanter").as_ref()), None);
        inspect.looked_up(LAUNCHER, &t("Testchanter"), &Err("couldn't reach the character index".into()));
        assert_eq!(opens(you("Testchanter").as_ref()), you("Testchanter"));
    }

    /// The meter started after you logged in: the name is the one it last saw, and the server is
    /// that character's own, not that of whichever was seen last.
    #[test]
    fn your_character_is_looked_up_on_their_own_server() {
        assert_eq!(server_for(Some(2503), Some(1203), Some(2504)), Some(2503));
        assert_eq!(server_for(None, Some(1203), Some(2504)), Some(1203));
        assert_eq!(server_for(None, None, Some(2504)), Some(2504));
        assert_eq!(server_for(None, None, None), None);
        // (A number that's no server's.)
        assert_eq!(server_for(None, Some(7), Some(2504)), Some(2504));
    }

    #[test]
    fn your_own_row_gets_your_server_when_the_fight_has_none() {
        let row = |name: &str, is_self: bool, server: Option<u16>| {
            json!({ "id": 1, "name": name, "is_self": is_self, "class_code": 12, "class_name": "Templar", "damage": 1, "dps": 1.0, "share": 1.0, "hits": 1, "max_hit": 1, "skills": [], "server": server })
        };
        let mut view: meter_core::meter::EncounterView = serde_json::from_value(json!({
            "active": false, "duration_s": 1.0, "total_damage": 1, "total_dps": 1.0, "target": null, "target_id": null, "target_type": null,
            "target_count": 1, "start_us": 0, "end_us": 1,
            "players": [row("Orrin", true, None), row("Myrrine", true, None), row("Orrin", false, None), row("Orrin", true, Some(1301)), row("You (#7)", true, None)],
            "taken": [row("Orrin", true, None)],
        }))
        .unwrap();
        Target { name: "Orrin".into(), server: 2503 }.server_yours(&mut view);
        // Not another character of yours, nobody else, and never over what the game said.
        assert_eq!(view.players.iter().map(|p| p.server).collect::<Vec<_>>(), [Some(2503), None, None, Some(1301), None]);
        assert_eq!(view.taken[0].server, Some(2503));
    }

    #[test]
    fn a_look_ahead_is_only_for_what_can_be_seen() {
        let shown = Shown::default();
        let may = |on, launcher| may_look_ahead(on, &shown, launcher).is_ok();
        // The launcher out of sight: only the overlay's.
        assert!(!may(true, true) && may(true, false));
        // Up: on the pages that have characters in them.
        for page in Page::ALL {
            shown.see(page);
            assert_eq!(may(true, true), matches!(page, Page::Inspect | Page::Legions | Page::Battles | Page::Analysis), "{page:?}");
            assert!(may(true, false) && !may(false, true) && !may(false, false));
        }
        // On a page in a window of its own, whatever the launcher shows.
        shown.see(Page::Home);
        let id = shown.outs.claim(Page::Battles, 0, popout::Keys::new(), Vec::new(), None).unwrap();
        assert!(!may(true, true));
        shown.outs.see("pop-battles", id);
        assert!(may(true, true));
    }

    #[test]
    fn a_boards_nodes_and_sums_are_read() {
        let answer = json!({
            "nodeList": [
                { "boardId": 81, "row": 1, "col": 12, "type": "None", "grade": "None", "name": "", "effectList": [], "open": 0, "nodeId": 810012 },
                { "boardId": 81, "row": 3, "col": 12, "type": "Stat", "grade": "Common", "name": "Critical Hit", "effectList": [{ "desc": "Critical Hit +5" }], "open": 1, "icon": "https://assets.playnccdn.com/x.png" },
                { "boardId": 81, "row": 3, "col": 11, "type": "SkillLevel", "grade": "Rare", "name": "Skill Level Up - Protection Circle", "effectList": [{ "desc": "Protection Circle +1" }], "open": 0 },
                { "boardId": 81, "row": 8, "col": 8, "type": "Start", "grade": "None", "name": "Nezekan - Start", "effectList": [{ "desc": "" }], "open": 0 },
                { "boardId": 81, "row": 0, "col": 3, "type": "Stat", "grade": "Common", "name": "Off the grid", "effectList": [], "open": 1 },
                { "boardId": 81, "row": 2, "col": 3, "type": "Mystery", "grade": "Common", "name": "A kind we don't know", "effectList": [], "open": 1 }
            ],
            "openStatEffectList": [{ "desc": "HP +1,500" }, { "desc": "Cooldown Reduction +3%" }, { "desc": "Multi-hit Chance +4.5%" }, { "desc": "Something unusual" }],
            "openSkillEffectList": [{ "desc": "Inspiring Spell +2" }]
        });
        let b = board_from(&answer, 81);
        // The grid's padding, a node off it and a kind we don't know aren't nodes.
        assert_eq!(b.nodes.len(), 3);
        assert_eq!((b.nodes[0].row, b.nodes[0].col, b.nodes[0].kind, b.nodes[0].grade.as_str(), b.nodes[0].open), (3, 12, "stat", "Common", true));
        assert_eq!((b.nodes[1].kind, b.nodes[1].name.as_str(), b.nodes[1].effects.as_slice(), b.nodes[1].open), ("skill", "Skill Level Up - Protection Circle", &["Protection Circle +1".to_string()][..], false));
        assert_eq!((b.nodes[2].kind, b.nodes[2].effects.len()), ("start", 0));
        // Sums as names and amounts, for adding boards up; an odd line keeps its text.
        assert_eq!(b.stats[0], Effect { name: "HP".into(), value: 1500.0, percent: false });
        assert_eq!(b.stats[1], Effect { name: "Cooldown Reduction".into(), value: 3.0, percent: true });
        assert_eq!((b.stats[2].value, b.stats[2].percent), (4.5, true));
        assert_eq!(b.stats[3], Effect { name: "Something unusual".into(), value: 0.0, percent: false });
        assert_eq!(b.skills, [Effect { name: "Inspiring Spell".into(), value: 2.0, percent: false }]);
        assert_eq!(effect("+5").value, 0.0);
        assert_eq!(board_url("k=", 2503, "as", 81), "https://aion2.plaync.com/api/character/daevanion/detail?lang=en-US&characterId=k%3D&serverId=2503&boardId=81&region=as");
        assert!(board_from(&json!({ "nodeList": null }), 81).nodes.is_empty());
    }

    #[test]
    fn favourites_go_in_the_order_they_are_dragged_into() {
        let t = |name: &str, server: u16| Target { name: name.into(), server };
        let mut list = vec![t("Testchanter", 2503), t("Testsorc", 2503), t("Testsorc", 1203)];
        reorder(&mut list, &[t("Testsorc", 1203), t("testchanter", 2503), t("Testsorc", 2503)]).unwrap();
        // In the order asked for, each as it was kept (its own spelling).
        assert_eq!(list, [t("Testsorc", 1203), t("Testchanter", 2503), t("Testsorc", 2503)]);
        // One missing, one twice, or one that isn't a favourite: refused, nothing changed.
        let kept = list.clone();
        assert!(reorder(&mut list, &[t("Testsorc", 1203), t("Testchanter", 2503)]).is_err());
        assert!(reorder(&mut list, &[t("Testsorc", 1203), t("Testsorc", 1203), t("Testchanter", 2503)]).is_err());
        assert!(reorder(&mut list, &[t("Testsorc", 1203), t("Testchanter", 2503), t("Nobody", 2503)]).is_err());
        assert!(reorder(&mut list, &[t("Testsorc", 1203), t("Testchanter", 2503), t("Testsorc", 2503), t("Nobody", 2503)]).is_err());
        assert_eq!(list, kept);
        let mut none: Vec<Target> = Vec::new();
        assert!(reorder(&mut none, &[]).is_ok());
    }

    #[test]
    fn favourites_are_kept_once_each_and_come_off() {
        let mut list = Vec::new();
        favourite(&mut list, " Testchanter ", 2503, true).unwrap();
        favourite(&mut list, "Testsorc", 2503, true).unwrap();
        // The same character again, in other letters' case: once, and now the newest.
        favourite(&mut list, "testchanter", 2503, true).unwrap();
        // The same name on another server is someone else.
        favourite(&mut list, "Testsorc", 1203, true).unwrap();
        assert_eq!(list.iter().map(|f| (f.name.as_str(), f.server)).collect::<Vec<_>>(), [("Testsorc", 2503), ("testchanter", 2503), ("Testsorc", 1203)]);
        favourite(&mut list, "TESTSORC", 2503, false).unwrap();
        assert_eq!(list.len(), 2);
        // Taking off someone who isn't there changes nothing; a name that couldn't be one,
        // or a server we don't know, is refused.
        favourite(&mut list, "Nobody", 2503, false).unwrap();
        assert!(favourite(&mut list, "two words", 2503, true).is_err() && favourite(&mut list, "Fine", 9999, true).is_err());
        assert_eq!(list.len(), 2);
        // Up to a limit, and one can still come off at it.
        for i in 0..FAVOURITES_MOST {
            let _ = favourite(&mut list, &format!("Name{i}"), 2503, true);
        }
        assert_eq!(list.len(), FAVOURITES_MOST);
        assert!(favourite(&mut list, "OneMore", 2503, true).is_err());
        favourite(&mut list, "Name3", 2503, false).unwrap();
        assert_eq!(list.len(), FAVOURITES_MOST - 1);
        // As the settings keep them.
        let kept: Vec<Target> = serde_json::from_value(json!([{ "name": "Testchanter", "server": 2503 }])).unwrap();
        assert_eq!(kept, [Target { name: "Testchanter".into(), server: 2503 }]);
    }

    #[test]
    fn the_search_picks_the_exact_name_on_the_server() {
        let found = json!({ "list": [
            { "characterId": "aaa%3D", "name": "<strong>Nene</strong>mori", "serverId": 2503 },
            { "characterId": "bbb%3D", "name": "<strong>Nene</strong>", "serverId": 2504 },
            { "characterId": "ccc_-%3D", "name": "<strong>Nene</strong>", "serverId": 2503 }
        ], "pagination": { "total": 3 } });
        assert_eq!(pick(&found, "nene", 2503).as_deref(), Some("ccc_-="));
        assert_eq!(pick(&found, "Nenemori", 2503).as_deref(), Some("aaa="));
        assert_eq!(pick(&found, "Nen", 2503), None);
        assert_eq!(pick(&json!({ "list": null }), "Nene", 2503), None);
    }

    #[test]
    fn regions_come_from_the_servers_id() {
        assert_eq!(region(2503), Some(("as", "Asia")));
        assert_eq!(region(1101), Some(("nae", "NA East")));
        assert_eq!(region(1203).map(|r| r.0), Some("naw"));
        assert_eq!(region(2301).map(|r| r.0), Some("eu"));
        assert_eq!(region(1402).map(|r| r.0), Some("la"));
        assert_eq!((region(0), region(1903), region(3101)), (None, None, None));
        // Every server in the list has a region and a name.
        assert!(servers().len() > 50);
        assert!(servers().iter().all(|(id, name)| region(*id).is_some() && !name.is_empty()));
        assert_eq!(server_name(2503), Some("Triniel"));
    }

    #[test]
    fn what_is_asked_is_encoded_and_nothing_odd_is_asked() {
        assert_eq!(asked_name("  Nene "), Ok("Nene"));
        assert!(asked_name("").is_err() && asked_name("two words").is_err() && asked_name(&"x".repeat(40)).is_err() && asked_name("a\u{7}b").is_err());
        assert_eq!(search_url("Né&ne", 2503, "as"), "https://api-search.plaync.com/aion2global/search/v2/character?keyword=N%C3%A9%26ne&serverId=2503&page=1&size=30&region=as&localeInfo=en-US");
        assert_eq!(character_url("info", "a/b+c=", 1203, "naw"), "https://aion2.plaync.com/api/character/info?region=naw&lang=en-US&characterId=a%2Fb%2Bc%3D&serverId=1203");
        let piece = Piece { slot: 8, label: "boots".into(), group: "armour", id: 210_630_053, name: "Boots".into(), grade: "Unique".into(), enchant: 12, exceed: 0, icon: None };
        assert_eq!(piece_url("k=", 2503, "as", &piece), "https://aion2.plaync.com/api/character/equipment/item?id=210630053&enchantLevel=12&characterId=k%3D&serverId=2503&slotPos=8&lang=en-US&region=as");
        assert_eq!(decode("a%2Fb%3D%zz%"), "a/b=%zz%");
        // Text is clipped to a line; icons only from NC's hosts.
        assert_eq!(clip(&"x".repeat(300)).chars().count(), TEXT_MOST + 1);
        assert_eq!(icon(&json!({ "icon": "https://assets.playnccdn.com.evil.example/x.png" }), "icon"), None);
        assert_eq!(icon(&json!({ "icon": "https://assets.playnccdn.com/a b.png" }), "icon"), None);
    }
    /// The gate lets its number through at a time and no more, and everyone gets a turn.
    #[test]
    fn the_gate_lets_a_few_through_at_a_time() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let gate = Gate::new(3);
        let inside = AtomicUsize::new(0);
        let most = AtomicUsize::new(0);
        let done = AtomicUsize::new(0);
        std::thread::scope(|s| {
            for _ in 0..12 {
                s.spawn(|| {
                    let _pass = gate.enter();
                    let now = inside.fetch_add(1, Ordering::SeqCst) + 1;
                    most.fetch_max(now, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(15));
                    inside.fetch_sub(1, Ordering::SeqCst);
                    done.fetch_add(1, Ordering::SeqCst);
                });
            }
        });
        assert_eq!(done.load(Ordering::SeqCst), 12);
        assert_eq!(most.load(Ordering::SeqCst), 3);
        assert_eq!(*lock(&gate.free), 3);
    }
    /// A lookup that ends without an answer (a panic) still ends for those waiting on it,
    /// and isn't left in the list of the ones under way.
    #[test]
    fn a_lookup_dropped_midway_lets_its_waiters_go() {
        let inspect = Inspect::default();
        let who = ("someone".to_string(), 2503u16);
        let flight = Arc::new(Flight::default());
        lock(&inspect.flying).insert(who.clone(), Arc::clone(&flight));
        std::thread::scope(|s| {
            let waiter = s.spawn(|| flight.wait());
            std::thread::sleep(Duration::from_millis(30));
            drop(Landing { inspect: &inspect, who: &who, flight: &flight });
            assert_eq!(waiter.join().unwrap().err(), Some(Failed::Other("the lookup didn't finish".into())));
        });
        assert!(lock(&inspect.flying).is_empty());
        // Landed with an answer, that's what a late waiter hears too.
        let flight = Flight::default();
        Landing { inspect: &inspect, who: &who, flight: &flight }.land(Err(Failed::Other("no such character".into())));
        assert_eq!(flight.wait().err(), Some(Failed::Other("no such character".into())));
    }
}
