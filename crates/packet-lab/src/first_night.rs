//! `packet-lab first-night`: a recording of content our data doesn't have yet, as a draft for
//! whoever adds it: the dungeon maps with the game's own names for them, the mob types met
//! there and what our data lacks of them, each boss's casts, and what killed the players.
//!
//! The maps and the mobs are read from the messages. The fights, and with them every cast,
//! stagger and death, are the meter's own, so the draft says what the app will have. Mobs and
//! dungeons go by our data's names, everything else by number: never a player's name, nor an
//! entity's number. Nothing is written into the game data: what belongs there is printed ready
//! to paste, to be checked first.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde_json::Value;

use meter_core::cast::CastStop;
use meter_core::dungeon::{level_mode, parse_event_place, parse_map_event_join, FIRST_DUNGEON_MAP, OPCODE_MAP_ENTERED, OPCODE_MAP_EVENT_JOIN};
use meter_core::entities::{parse_mob_spawn, parse_summon_owner, parse_summon_owner_name, OPCODE_MOB_SPAWN};
use meter_core::meter::{DeathCast, DeathView, EncounterView, FightEnd, Scope};
use meter_core::state;

use super::{LabData, Recording, BOSS_LIST};

/// A mob type in this range is a boss's copy or helper, which no dungeon list places (the
/// Nightmare bosses come after it).
const COPIES: std::ops::RangeInclusive<u32> = 2_900_000..=2_979_999;

/// A boss met below this much of its HP was fought before we saw it: its first use of a cast
/// isn't the pull's.
const FULL_HP: f32 = 99.0;

const GAUGE: &str = "stagger gauge";
const BERSERK: &str = "berserk time";
const MIDDLE_BOSS: &str = "middle boss";

pub fn run(data: &LabData, path: &Path, out: Option<&Path>) -> Result<()> {
    if let Some(out) = out {
        refuse_gamedata(out)?;
    }
    let text = draft(data, &super::load_recording(path)?)?;
    match out {
        Some(file) => {
            std::fs::write(file, text).with_context(|| format!("writing {}", file.display()))?;
            eprintln!("the draft is in {}", file.display());
        }
        None => print!("{text}"),
    }
    Ok(())
}

/// The draft is no game data: it stays out of any folder that holds some.
fn refuse_gamedata(out: &Path) -> Result<()> {
    let folder = out.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let folder = folder.canonicalize().with_context(|| format!("{} isn't there", folder.display()))?;
    if folder.ancestors().any(|a| a.join(BOSS_LIST).is_file()) {
        bail!("{} is game data: write the draft somewhere else", folder.display());
    }
    Ok(())
}

/// A dungeon's key in our lists, and the mode.
type Place = (String, Option<String>);

/// What our data says of maps and mobs, by the app's rules (its `gamedata.rs`).
#[derive(Debug, Default)]
struct Known {
    /// Mob types with their name ("" when it has none) and whether they're marked a boss.
    npcs: HashMap<u32, (String, bool)>,
    /// Dungeons' names by key.
    dungeons: BTreeMap<String, String>,
    mobs: HashMap<u32, Place>,
    /// Where a mob type no list has is, by its first digits (all but the last two).
    blocks: HashMap<u32, Place>,
    maps: HashMap<u32, Place>,
    aliases: HashMap<String, String>,
    /// The files that couldn't be read.
    missing: Vec<&'static str>,
}

fn place_in(entry: &Value) -> Option<Place> {
    Some((entry["dungeon"].as_str()?.to_string(), entry["mode"].as_str().map(str::to_string)))
}

fn places(list: &Value) -> impl Iterator<Item = (u32, Place)> + '_ {
    list.as_object().into_iter().flatten().filter_map(|(id, e)| Some((id.parse().ok()?, place_in(e)?)))
}

impl Known {
    fn read(dir: Option<&Path>) -> Self {
        let mut known = Self::default();
        let mut file = |name: &'static str| -> Value {
            let text = dir.and_then(|d| std::fs::read_to_string(d.join(name)).ok());
            text.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| {
                known.missing.push(name);
                Value::Null
            })
        };
        let (npcs, scraped, by_hand, maps) = (file(BOSS_LIST), file("dungeons.json"), file("places.json"), file("maps.json"));
        for (id, e) in npcs["npcs"].as_object().into_iter().flatten() {
            if let Ok(id) = id.parse() {
                known.npcs.insert(id, (e["name"].as_str().unwrap_or_default().to_string(), e["boss"] == true));
            }
        }
        // Later ones don't replace earlier ones, but the corrections, which win over both.
        for (key, d) in [&scraped, &by_hand].into_iter().flat_map(|f| f["dungeons"].as_object().into_iter().flatten()) {
            known.dungeons.entry(key.clone()).or_insert_with(|| d["name"].as_str().unwrap_or_default().to_string());
        }
        known.mobs = places(&scraped["mobs"]).collect();
        known.blocks = blocks(&known.mobs);
        for (id, place) in places(&by_hand["mobs"]) {
            known.mobs.entry(id).or_insert(place);
        }
        known.mobs.extend(places(&by_hand["corrections"]["mobs"]));
        known.maps = places(&maps["maps"]).collect();
        known.aliases = maps["aliases"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect();
        known
    }

    /// Where our data has a mob type, and whether only by the others of its block.
    fn mob(&self, kind: u32) -> Option<(&Place, bool)> {
        self.mobs.get(&kind).map(|p| (p, false)).or_else(|| self.blocks.get(&(kind / 100)).map(|p| (p, true)))
    }

    /// The dungeon and level an event's name says, by our key, and the mode if it's known.
    fn event(&self, name: &str) -> Option<(Place, String)> {
        let (key, level) = parse_event_place(name)?;
        let key = self.aliases.get(key).map_or(key, String::as_str);
        Some(((key.to_string(), level_mode(level).map(str::to_string)), level.to_string()))
    }

    fn mob_name(&self, kind: u32) -> &str {
        self.npcs.get(&kind).map(|(name, _)| name.as_str()).filter(|n| !n.is_empty()).unwrap_or("no name")
    }

    /// A mob type as the draft writes it: its number and our name.
    fn mob_label(&self, kind: u32) -> String {
        format!("{kind} {}", self.mob_name(kind))
    }

    fn place_label(&self, (key, mode): &Place) -> String {
        let name = self.dungeons.get(key).filter(|n| !n.is_empty()).unwrap_or(key);
        match mode {
            Some(mode) => format!("{name}, {mode}"),
            None => name.clone(),
        }
    }
}

/// The blocks of a hundred mob types whose listed ones, two or more, are all in one place.
fn blocks(mobs: &HashMap<u32, Place>) -> HashMap<u32, Place> {
    let mut seen: HashMap<u32, (usize, HashSet<&Place>)> = HashMap::new();
    for (id, place) in mobs {
        let block = seen.entry(id / 100).or_default();
        block.0 += 1;
        block.1.insert(place);
    }
    let agreed = seen.into_iter().filter(|(_, (n, places))| *n >= 2 && places.len() == 1);
    agreed.filter_map(|(block, (_, places))| Some((block, places.into_iter().next()?.clone()))).collect()
}

/// A mob that spawned: how it was last seen to leave (None: it never was).
struct Mob {
    map: Option<u32>,
    kind: u32,
    left: Option<u8>,
}

/// What was seen of one map.
#[derive(Default)]
struct MapSeen {
    /// When each stay on it began.
    stays: BTreeSet<u64>,
    events: BTreeMap<String, usize>,
    /// How the traffic gave each mob type away as a boss.
    signs: BTreeMap<u32, BTreeSet<&'static str>>,
}

/// Everything the draft is written from.
#[derive(Default)]
struct Night {
    /// By map (None: the recording began on it, so the game never said which).
    maps: BTreeMap<Option<u32>, MapSeen>,
    mobs: Vec<Mob>,
    fights: Vec<EncounterView>,
    /// The berserk limits the game gave each mob type, in seconds, one a pull.
    limits: BTreeMap<u32, Vec<i64>>,
}

/// A dungeon's map, or one the recording doesn't say.
fn in_scope(map: Option<u32>) -> bool {
    map.is_none_or(|m| m >= FIRST_DUNGEON_MAP)
}

impl Night {
    fn read(data: &LabData, rec: &Recording) -> Self {
        let mut night = Self::default();
        let mut meter = data.meter(15, Scope::Party);
        // Each connection's map, and the mobs in view on it (their place in `mobs`).
        let mut on: Vec<Option<u32>> = vec![None; rec.flows.len()];
        let mut view: HashMap<(usize, u64), usize> = HashMap::new();
        // Each berserk time told: whose, when it is, when it was told, how far ahead the
        // server's clock was (not known before the first ping).
        let mut berserk: Vec<(u32, u64, u64, Option<i64>)> = Vec::new();
        let mut told: HashSet<(usize, u64, u64)> = HashSet::new();
        for (msg, from) in rec.messages.iter().zip(&rec.from).map(|(m, f)| (m, *f)) {
            meter.tick(msg.ts_us);
            meter.feed(msg.ts_us, msg.opcode, &msg.payload);
            for f in meter.take_finished() {
                // A correction takes the place of the fight it corrects.
                match f.replaces.and_then(|end| night.fights.iter_mut().rev().find(|v| v.end_us == end)) {
                    Some(old) => *old = f.view,
                    None => night.fights.push(f.view),
                }
            }
            for i in meter.take_instances() {
                night.maps.entry(Some(i.map)).or_default().stays.insert(i.entered_us);
            }
            let p = &msg.payload[..];
            let map = on[from];
            let kind_of = |mobs: &[Mob], entity: u64| view.get(&(from, entity)).map(|i| mobs[*i].kind);
            match msg.opcode {
                OPCODE_MAP_ENTERED => {
                    let entered = p.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
                    if entered.is_some() && entered != map {
                        on[from] = entered;
                        view.retain(|(connection, _), _| *connection != from);
                    }
                }
                OPCODE_MAP_EVENT_JOIN => {
                    // (The game's names are plain letters and digits: anything else is no name.)
                    let plain = |name: &str| name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
                    if let Some((_, name)) = parse_map_event_join(p).filter(|(_, name)| plain(name)) {
                        *night.maps.entry(map).or_default().events.entry(name).or_default() += 1;
                    }
                }
                OPCODE_MOB_SPAWN => {
                    let Some((entity, kind)) = parse_mob_spawn(p) else { continue };
                    // A player's summon is no mob of the dungeon's; a mob's own is.
                    let of_a_mob = |owner: u64| view.contains_key(&(from, owner));
                    if parse_summon_owner_name(p).is_some() || parse_summon_owner(p).is_some_and(|(_, owner)| !of_a_mob(owner)) {
                        view.remove(&(from, entity));
                        continue;
                    }
                    match view.get(&(from, entity)).copied().filter(|i| night.mobs[*i].kind == kind) {
                        // Back in view.
                        Some(i) => night.mobs[i].left = None,
                        None => {
                            view.insert((from, entity), night.mobs.len());
                            night.mobs.push(Mob { map, kind, left: None });
                        }
                    }
                }
                state::OPCODE_NPC_REMOVED => {
                    if let Some((i, reason)) = state::parse_npc_removed(p).and_then(|(e, reason)| Some((*view.get(&(from, e))?, reason))) {
                        night.mobs[i].left = Some(reason);
                    }
                }
                state::OPCODE_STAGGER => {
                    if let Some(kind) = state::parse_stagger(p).and_then(|(e, _)| kind_of(&night.mobs, e)) {
                        night.sign(map, kind, GAUGE);
                    }
                }
                state::OPCODE_COMBAT_STATE => {
                    let Some(s) = state::parse_combat_state(p).filter(|s| s.in_combat) else { continue };
                    let (Some(at_ms), Some(kind)) = (s.berserk_ms, kind_of(&night.mobs, s.entity)) else { continue };
                    night.sign(map, kind, BERSERK);
                    if told.insert((from, s.entity, at_ms)) {
                        berserk.push((kind, at_ms, msg.ts_us / 1000, meter.enrage().offset_ms()));
                    }
                }
                state::OPCODE_MIDBOSS_KILLED => {
                    if let Some(kind) = state::parse_midboss_killed(p) {
                        night.sign(map, kind, MIDDLE_BOSS);
                    }
                }
                _ => {}
            }
        }
        // A fight still going as the recording stops is kept as far as it got.
        if meter.snapshot().encounter.is_some_and(|e| e.active) {
            meter.end_fight(meter.latest_us());
            night.fights.extend(meter.take_finished().into_iter().map(|f| f.view));
        }
        let now = meter.enrage().offset_ms();
        for (kind, at_ms, told_ms, offset) in berserk {
            let Some(offset) = offset.or(now) else { continue };
            let limit = at_ms as i64 - told_ms as i64 - offset;
            if limit > 0 {
                night.limits.entry(kind).or_default().push((limit + 500) / 1000);
            }
        }
        night
    }

    fn sign(&mut self, map: Option<u32>, kind: u32, sign: &'static str) {
        self.maps.entry(map).or_default().signs.entry(kind).or_default().insert(sign);
    }

    /// The maps the draft is about, lowest number first, the unknown one last.
    fn dungeons(&self) -> Vec<Option<u32>> {
        let seen: BTreeSet<Option<u32>> = self.maps.keys().chain(self.mobs.iter().map(|m| &m.map)).chain(self.fights.iter().map(|f| &f.map)).copied().collect();
        let (known, unknown): (Vec<_>, Vec<_>) = seen.into_iter().filter(|m| in_scope(*m)).partition(Option::is_some);
        known.into_iter().chain(unknown).collect()
    }

    fn signs(&self, map: Option<u32>, kind: u32) -> Vec<&'static str> {
        self.maps.get(&map).and_then(|m| m.signs.get(&kind)).into_iter().flatten().copied().collect()
    }
}

fn draft(data: &LabData, rec: &Recording) -> Result<String> {
    let (Some(first), Some(last)) = (rec.messages.first(), rec.messages.last()) else { bail!("no messages in this recording") };
    let known = Known::read(data.dir.as_deref());
    let night = Night::read(data, rec);
    let mut out = String::new();
    let mut say = |line: &str| {
        out.push_str(line);
        out.push('\n');
    };
    say("FIRST NIGHT: a draft for the game data, from one recording (packet-lab first-night)");
    say("");
    say(&format!("Recorded {} to {}.", to_the_minute(first.ts_us), to_the_minute(last.ts_us)));
    say(&format!("Connections read: {}, as one in time order, {} messages. Fights: your party's.", rec.flows.len(), rec.messages.len()));
    let lossy: Vec<_> = rec.lost.iter().enumerate().filter(|(_, l)| !l.is_empty()).collect();
    if lossy.is_empty() {
        say("Gaps in the traffic: none.");
    }
    for (i, lost) in lossy {
        say(&format!(
            "GAPS in connection {}: gaps {}, place lost {}, bundles not read {}. Spawns, casts and deaths may be missing.",
            i + 1,
            lost.gaps,
            lost.resyncs,
            lost.bad_bundles
        ));
    }
    if data.warning.is_some() {
        say("WARNING: no boss list. The fights below may not be the ones the app would show.");
    }
    if !known.missing.is_empty() {
        say(&format!("NOT READ, so everything in it counts as missing: {}", known.missing.join(", ")));
    }
    say("Mobs and dungeons by our data's names, all else by number. No player's name or entity number.");
    say("Nothing was written to gamedata. Check each line under \"to paste\" before it goes in.");
    // The dungeons first, those the game named before the rest: whatever else has a map of its
    // own comes after them.
    let mut there: Vec<(Option<u32>, Option<Place>)> = night.dungeons().into_iter().map(|m| (m, whereabouts(&known, &night, m))).collect();
    there.sort_by_key(|(map, _)| (map.is_none(), !is_dungeon(&known, &night, *map), named(&known, &night, *map).is_none()));
    maps_part(&mut out, &known, &night, &there);
    mobs_part(&mut out, &known, &night, &there);
    bosses_part(&mut out, &known, &night, &there);
    deaths_part(&mut out, &known, &night, &there);
    Ok(out)
}

fn to_the_minute(us: u64) -> String {
    format!("{} UTC", super::utc(us / 1000).split(':').take(2).collect::<Vec<_>>().join(":"))
}

fn heading(out: &mut String, text: &str) {
    out.push_str(&format!("\n\n{text}\n{}\n", "=".repeat(text.chars().count())));
}

/// A map's own heading within a part.
fn map_heading(out: &mut String, known: &Known, map: Option<u32>, place: Option<&Place>) {
    let name = map.map_or("map not known (the recording began on it)".to_string(), |m| format!("map {m}"));
    let at = place.map_or("not in our data".to_string(), |p| known.place_label(p));
    let at = if map.is_none() && place.is_none() { String::new() } else { format!(": {at}") };
    out.push_str(&format!("\n{name}{at}\n"));
}

/// Columns under their titles, two spaces in.
fn table(out: &mut String, titles: &[&str], rows: &[Vec<String>]) {
    let all = || std::iter::once(titles.iter().map(|t| t.to_string()).collect::<Vec<_>>()).chain(rows.iter().cloned());
    let widths: Vec<usize> = (0..titles.len()).map(|i| all().map(|r| r[i].chars().count()).max().unwrap_or(0)).collect();
    for row in all() {
        let line: String = row.iter().zip(&widths).map(|(cell, w)| format!("  {cell:<w$}")).collect();
        out.push_str(line.trim_end());
        out.push('\n');
    }
}

fn lines_to_paste(out: &mut String, file: &str, note: &str, lines: &BTreeSet<String>) {
    if !lines.is_empty() {
        out.push_str(&format!("\nTo paste into {file} ({note}):\n"));
        for l in lines {
            out.push_str(&format!("    {l}\n"));
        }
    }
}

fn entry(id: impl std::fmt::Display, (key, mode): &Place) -> String {
    let mode = mode.as_ref().map_or(String::new(), |m| format!(", \"mode\": {}", Value::from(m.as_str())));
    format!("\"{id}\": {{ \"dungeon\": {}{mode} }},", Value::from(key.as_str()))
}

/// The dungeon and mode a map's event names say: None when they say nothing or disagree.
fn named(known: &Known, night: &Night, map: Option<u32>) -> Option<Place> {
    let events = night.maps.get(&map)?.events.keys();
    let mut places: BTreeSet<Place> = events.filter_map(|e| Some(known.event(e)?.0)).collect();
    if places.len() == 1 { places.pop_first() } else { None }
}

/// Where most of a map's placed mob types are, with how many of them are and how many types
/// our data places at all.
fn by_mobs<'a>(known: &'a Known, night: &Night, map: Option<u32>) -> Option<(&'a Place, usize, usize)> {
    let kinds: BTreeSet<u32> = night.mobs.iter().filter(|m| m.map == map).map(|m| m.kind).collect();
    let mut counts: BTreeMap<&Place, usize> = BTreeMap::new();
    for (place, _) in kinds.iter().filter_map(|k| known.mob(*k)) {
        *counts.entry(place).or_default() += 1;
    }
    let all = counts.values().sum();
    counts.into_iter().max_by_key(|(_, n)| *n).map(|(place, n)| (place, n, all))
}

/// A map's dungeon and mode, as the app goes about it: by the game's name for it, else by our
/// list of maps, else by its mobs. A name whose level has no mode yet takes the mobs', else
/// the map's, if they're in the same dungeon.
fn whereabouts(known: &Known, night: &Night, map: Option<u32>) -> Option<Place> {
    let listed = map.and_then(|m| known.maps.get(&m));
    let mobs = by_mobs(known, night, map).map(|(place, ..)| place);
    let mut place = named(known, night, map).or_else(|| listed.cloned()).or_else(|| mobs.cloned())?;
    if place.1.is_none() {
        place.1 = [mobs, listed].into_iter().flatten().find(|p| p.0 == place.0 && p.1.is_some()).and_then(|p| p.1.clone());
    }
    Some(place)
}

/// The map is a dungeon's with a mode, by the game's name for it or our list, or may be one
/// (the game named nothing). The others with a map of their own are the sealed dungeons, the
/// strongholds and the solo events, whose names say no level.
fn is_dungeon(known: &Known, night: &Night, map: Option<u32>) -> bool {
    let events = night.maps.get(&map).map_or(0, |m| m.events.len());
    events == 0 || named(known, night, map).is_some() || map.is_some_and(|m| known.maps.contains_key(&m))
}

fn maps_part(out: &mut String, known: &Known, night: &Night, maps: &[(Option<u32>, Option<Place>)]) {
    heading(out, "1. Dungeon maps");
    if maps.is_empty() {
        out.push_str("\nNo dungeon in this recording.\n");
    }
    let (mut to_maps, mut to_dungeons) = (BTreeSet::new(), BTreeSet::new());
    let mut others = Vec::new();
    for (map, place) in maps {
        let seen = night.maps.get(map);
        if let Some(seen) = seen.filter(|_| !is_dungeon(known, night, *map)) {
            let names = seen.events.keys().cloned().collect::<Vec<_>>().join(", ");
            let at = place.as_ref().map_or("-".to_string(), |p| known.place_label(p));
            others.push(vec![map.map_or(String::new(), |m| m.to_string()), seen.stays.len().to_string(), at, names]);
            continue;
        }
        map_heading(out, known, *map, place.as_ref());
        let mut say = |line: String| out.push_str(&format!("  {line}\n"));
        if map.is_some() {
            say(format!("stays: {}", seen.map_or(0, |s| s.stays.len())));
        }
        let events = seen.map(|s| &s.events).into_iter().flatten();
        let mut any = false;
        for (name, times) in events {
            any = true;
            say(match known.event(name) {
                None => format!("event {name} x{times}: says no dungeon and level"),
                Some(((key, mode), level)) => {
                    let key_known = if known.dungeons.contains_key(&key) { "" } else { ", NOT IN OUR DATA" };
                    let mode = mode.map_or(format!("level {level}, NO MODE PROVEN FOR IT"), |m| format!("mode {m} (level {level})"));
                    format!("event {name} x{times}: key {key}{key_known}, {mode}")
                }
            });
        }
        if !any {
            say("no event name: the recording began inside, or this map has none".to_string());
        }
        let Some(number) = map else { continue };
        let name = named(known, night, *map);
        let listed = known.maps.get(number);
        say(match (listed, &name) {
            (Some(l), Some(n)) if l.0 != n.0 || (n.1.is_some() && l.1 != n.1) => format!("maps.json: has it as {}, NOT WHAT THE NAME SAYS", known.place_label(l)),
            (Some(l), _) => format!("maps.json: has it, {}", known.place_label(l)),
            (None, _) => "maps.json: NOT IN IT".to_string(),
        });
        if name.is_none() && listed.is_none() {
            if let Some((p, n, of)) = by_mobs(known, night, *map) {
                say(format!("by its mobs: {} ({n} of the {of} types our data places)", known.place_label(p)));
            }
        }
        if let Some(n) = name {
            if !known.dungeons.contains_key(&n.0) {
                to_dungeons.insert(format!("{}: {{ \"name\": \"?\", \"type\": \"?\" }},", Value::from(n.0.as_str())));
            }
            if listed.is_none() && n.1.is_some() {
                to_maps.insert(entry(number, &n));
            }
        }
    }
    if !others.is_empty() {
        out.push_str("\nOther places with a map of their own: the game's name says no dungeon and level.\n");
        table(out, &["map", "stays", "by its mobs", "event names"], &others);
    }
    lines_to_paste(out, "maps.json, \"maps\"", "by the game's own name for the place", &to_maps);
    lines_to_paste(out, "places.json, \"dungeons\"", "its name as the game shows it, and its type, as Expedition; or an alias in maps.json if we have it by another key", &to_dungeons);
}

fn mobs_part(out: &mut String, known: &Known, night: &Night, maps: &[(Option<u32>, Option<Place>)]) {
    heading(out, "2. Mob types");
    out.push_str("\nSpawned: how many, each counted once a stay. Left: 7 the game took it away, 1 out of view and not back.\n");
    out.push_str("Players' summons are left out, where their spawn names an owner. Helpers (29xxxxx) are never placed.\n");
    let fought: HashSet<(Option<u32>, u32)> = night.fights.iter().flat_map(|f| bosses_of(f).into_iter().map(|b| (f.map, b))).collect();
    let (mut to_npcs, mut to_mobs, mut to_correct) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    for (map, place) in maps {
        let mut kinds: BTreeMap<u32, Vec<Option<u8>>> = BTreeMap::new();
        for m in night.mobs.iter().filter(|m| m.map == *map) {
            kinds.entry(m.kind).or_default().push(m.left);
        }
        // A boss can be named without having been in view.
        for kind in night.maps.get(map).into_iter().flat_map(|m| m.signs.keys()) {
            kinds.entry(*kind).or_default();
        }
        let mut rows = Vec::new();
        for (kind, left) in &kinds {
            let signs = night.signs(*map, *kind);
            let flagged = known.npcs.get(kind).is_some_and(|(_, boss)| *boss);
            // (Where the recording began may be the open world, with every mob in it.)
            if map.is_none() && !flagged && signs.is_empty() {
                continue;
            }
            let at = known.mob(*kind);
            let (placed, here) = match (at, place) {
                (None, _) => (if COPIES.contains(kind) { "-" } else { "NOT PLACED" }.to_string(), false),
                (Some((p, by_block)), here) => {
                    let same = here.as_ref() == Some(p);
                    let p = if same { "as the map".to_string() } else { known.place_label(p) };
                    (if by_block { format!("{p} (by its block)") } else { p }, same)
                }
            };
            let boss = match (flagged, signs.is_empty()) {
                (true, true) => "boss, no sign seen".to_string(),
                (true, false) => format!("boss ({})", signs.join(", ")),
                (false, false) => format!("NOT MARKED A BOSS, BUT: {}", signs.join(", ")),
                (false, true) => String::new(),
            };
            let count = |reason: u8| left.iter().filter(|l| **l == Some(reason)).count();
            let (gone, unseen) = (count(state::REMOVED_GONE), count(1));
            let other: BTreeSet<u8> = left.iter().flatten().copied().filter(|r| ![state::REMOVED_DIED, state::REMOVED_GONE, 1].contains(r)).collect();
            let other = other.into_iter().map(|r| format!("{} for {r}", count(r))).collect::<Vec<_>>().join(", ");
            let number = |n: usize| if n == 0 { "-".to_string() } else { n.to_string() };
            rows.push(vec![
                kind.to_string(),
                known.mob_name(*kind).to_string(),
                number(left.len()),
                number(count(state::REMOVED_DIED)),
                number(gone),
                number(unseen),
                if other.is_empty() { "-".to_string() } else { other },
                placed,
                boss,
            ]);
            // What to paste is about bosses alone: the others our data needs only for a name.
            let real = !signs.is_empty() || (fought.contains(&(*map, *kind)) && !COPIES.contains(kind));
            if !real {
                continue;
            }
            if !flagged || known.npcs.get(kind).is_none_or(|(name, _)| name.is_empty()) {
                let name = known.npcs.get(kind).map(|(n, _)| n.as_str()).filter(|n| !n.is_empty()).unwrap_or("?");
                to_npcs.insert(format!("\"{kind}\": {{ \"name\": {}, \"boss\": true, \"custom\": true }},", Value::from(name)));
            }
            let Some(place) = place.as_ref().filter(|_| !here && map.is_some()) else { continue };
            match at {
                None => {
                    to_mobs.insert(entry(kind, place));
                }
                Some((p, _)) if p.0 == place.0 && place.1.is_some() => {
                    to_correct.insert(entry(kind, place));
                }
                Some(_) => {}
            }
        }
        if rows.is_empty() {
            continue;
        }
        map_heading(out, known, *map, place.as_ref());
        table(out, &["type", "name", "spawned", "died", "left: 7", "left: 1", "left: other", "in our data", "boss"], &rows);
    }
    lines_to_paste(out, "npcs.json, \"npcs\"", "first see if update-data brings them; \"custom\" keeps a line through it", &to_npcs);
    lines_to_paste(out, "places.json, \"mobs\"", "bosses our data doesn't place", &to_mobs);
    lines_to_paste(out, "places.json, \"corrections\", \"mobs\"", "bosses it has in another mode of the same dungeon; not if that mode has them too", &to_correct);
}

/// The mob types of a fight's bosses: its main target if that's one, and whatever cast or was
/// staggered as one.
fn bosses_of(f: &EncounterView) -> BTreeSet<u32> {
    let main = f.target_type.filter(|_| f.target_boss);
    f.boss_casts.iter().filter_map(|c| c.boss_type).chain(f.boss_staggers.iter().filter_map(|s| s.boss_type)).chain(main).collect()
}

/// How long it was fought, in seconds.
fn length(f: &EncounterView) -> f64 {
    f.boss_now_s.unwrap_or(f.duration_s)
}

/// The smallest and the largest of some numbers, as one when they read the same.
fn span(values: impl IntoIterator<Item = f64>, decimals: usize) -> Option<String> {
    let (low, high) = values.into_iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), v| (l.min(v), h.max(v)));
    if low > high {
        return None;
    }
    let (low, high) = (format!("{low:.decimals$}"), format!("{high:.decimals$}"));
    Some(if low == high { low } else { format!("{low} to {high}") })
}

/// The same for milliseconds, in seconds, those that are 0 (none) left out.
fn seconds(ms: impl IntoIterator<Item = u32>, decimals: usize) -> String {
    span(ms.into_iter().filter(|ms| *ms > 0).map(|ms| f64::from(ms) / 1000.0), decimals).unwrap_or_else(|| "-".to_string())
}

/// What was seen of one cast of a boss's.
#[derive(Default)]
struct Cast {
    times: usize,
    pulls: BTreeSet<usize>,
    cast_ms: Vec<u32>,
    lands_ms: Vec<u32>,
    cooldown_ms: Vec<u32>,
    /// The boss's HP at its first use in each pull seen from the start.
    first_hp: Vec<f64>,
    /// Cut by a stagger, before and after it went off; stopped before it went off otherwise.
    cut_before: usize,
    cut_after: usize,
    stopped: usize,
    /// Made from inside a stagger.
    down: usize,
}

fn bosses_part(out: &mut String, known: &Known, night: &Night, maps: &[(Option<u32>, Option<Place>)]) {
    heading(out, "3. Bosses and their casts");
    out.push_str("\nTimes in seconds. HP %: the boss's at the first use in each pull, highest and lowest, and in how many pulls.\n");
    out.push_str("Cut: by a stagger, before and after the cast went off. Stopped: before it went off, for another reason.\n");
    let (kept, open): (Vec<&EncounterView>, Vec<&EncounterView>) = night.fights.iter().filter(|f| !bosses_of(f).is_empty()).partition(|f| in_scope(f.map));
    for (map, place) in maps {
        let fights: Vec<&EncounterView> = kept.iter().copied().filter(|f| f.map == *map).collect();
        // In the order they were met.
        let mut bosses: Vec<u32> = Vec::new();
        for kind in fights.iter().flat_map(|f| bosses_of(f)) {
            if !bosses.contains(&kind) {
                bosses.push(kind);
            }
        }
        if bosses.is_empty() {
            continue;
        }
        map_heading(out, known, *map, place.as_ref());
        for kind in bosses {
            let pulls: Vec<&EncounterView> = fights.iter().copied().filter(|f| bosses_of(f).contains(&kind)).collect();
            one_boss(out, known, night, kind, &pulls);
        }
    }
    if kept.is_empty() {
        out.push_str("\nNo fight with a boss.\n");
    }
    if !open.is_empty() {
        out.push_str(&format!("\nLeft out, on open maps: fights with a boss {}.\n", open.len()));
    }
}

fn one_boss(out: &mut String, known: &Known, night: &Night, kind: u32, pulls: &[&EncounterView]) {
    let ended = |ends: &[FightEnd]| pulls.iter().copied().filter(|f| f.end.is_some_and(|e| ends.contains(&e))).collect::<Vec<_>>();
    let (kills, wipes) = (ended(&[FightEnd::Kill]), ended(&[FightEnd::Wipe]));
    out.push_str(&format!("\n  {}\n", known.mob_label(kind)));
    let mut say = |line: String| out.push_str(&format!("    {line}\n"));
    let lengths = |fights: &[&EncounterView]| span(fights.iter().map(|f| length(f)), 1).map_or(String::new(), |s| format!(" ({s} s)"));
    let lowest = wipes.iter().filter_map(|f| f.target_low_hp).min_by(f64::total_cmp).map_or(String::new(), |hp| format!(", the best to {:.1} % HP", hp * 100.0));
    let other = ended(&[FightEnd::Idle, FightEnd::Zone, FightEnd::Manual]);
    let other = if other.is_empty() { String::new() } else { format!(", ended otherwise {}{}", other.len(), lengths(&other)) };
    say(format!("pulls {}: kills {}{}, wipes {}{}{lowest}{other}", pulls.len(), kills.len(), lengths(&kills), wipes.len(), lengths(&wipes)));
    let main = |f: &EncounterView| f.target_boss && f.target_type == Some(kind);
    let others: BTreeSet<u32> = pulls.iter().filter(|f| !main(f)).filter_map(|f| f.target_type).collect();
    if !others.is_empty() {
        let with = others.iter().map(|k| known.mob_label(*k)).collect::<Vec<_>>().join(", ");
        say(format!("not the main target in {} of them (that was {with})", pulls.iter().filter(|f| !main(f)).count()));
    }
    let late = |f: &EncounterView| main(f) && f.boss_start_hp.is_some_and(|hp| hp < FULL_HP);
    let joined: Vec<f64> = pulls.iter().filter(|f| late(f)).filter_map(|f| f.boss_start_hp).map(f64::from).collect();
    if let Some(at) = span(joined.iter().copied(), 1) {
        say(format!("joined late in {} of them (at {at} % HP): those don't count for the HP below", joined.len()));
    }
    // The limits, the one told most often first.
    let mut limits: BTreeMap<i64, usize> = BTreeMap::new();
    for l in night.limits.get(&kind).into_iter().flatten() {
        *limits.entry(*l).or_default() += 1;
    }
    let mut limits: Vec<(i64, usize)> = limits.into_iter().collect();
    limits.sort_by_key(|(l, n)| (std::cmp::Reverse(*n), *l));
    say(if limits.is_empty() {
        "enrage limit: the game gave none".to_string()
    } else {
        format!("enrage limit: {}", limits.iter().map(|(l, n)| format!("{l} s (told x{n})")).collect::<Vec<_>>().join(", "))
    });
    let staggers: Vec<_> = pulls.iter().flat_map(|f| &f.boss_staggers).filter(|s| s.boss_type == Some(kind)).collect();
    let lasted = span(staggers.iter().filter_map(|s| Some(s.end_s? - s.at_s)), 2).map_or(String::new(), |s| format!(", {s} s long"));
    let open = staggers.iter().filter(|s| s.end_s.is_none()).count();
    let open = if open == 0 { String::new() } else { format!(" ({open} not over when the fight was)") };
    say(format!("staggers: {}{lasted}{open}", staggers.len()));
    let mut casts: BTreeMap<u32, Cast> = BTreeMap::new();
    for (n, f) in pulls.iter().enumerate() {
        for c in f.boss_casts.iter().filter(|c| c.boss_type == Some(kind)) {
            let seen = casts.entry(c.skill).or_default();
            seen.times += 1;
            if seen.pulls.insert(n) && !late(f) {
                seen.first_hp.extend(c.hp_pct.map(f64::from));
            }
            seen.cast_ms.push(c.cast_ms);
            seen.lands_ms.push(c.lands_ms);
            seen.cooldown_ms.push(c.cooldown_ms);
            match (c.stop, c.stopped) {
                (Some(CastStop::Stagger), true) => seen.cut_before += 1,
                (Some(CastStop::Stagger), false) => seen.cut_after += 1,
                (_, true) => seen.stopped += 1,
                (_, false) => {}
            }
            seen.down += usize::from(c.down);
        }
    }
    if casts.is_empty() {
        say("no cast seen".to_string());
        return;
    }
    let count = |n: usize| if n == 0 { "-".to_string() } else { n.to_string() };
    let rows: Vec<Vec<String>> = casts
        .iter()
        .map(|(skill, c)| {
            // (The highest first: that's the earliest.)
            let hp = span(c.first_hp.iter().copied(), 1).map(|s| s.split_once(" to ").map_or(s.clone(), |(low, high)| format!("{high} to {low}")));
            vec![
                skill.to_string(),
                c.times.to_string(),
                c.pulls.len().to_string(),
                seconds(c.cast_ms.iter().copied(), 2),
                seconds(c.lands_ms.iter().copied(), 2),
                seconds(c.cooldown_ms.iter().copied(), 1),
                hp.map_or("-".to_string(), |s| format!("{s} in {}", c.first_hp.len())),
                count(c.cut_before),
                count(c.cut_after),
                count(c.stopped),
                count(c.down),
            ]
        })
        .collect();
    table(out, &["cast", "times", "pulls", "cast time", "lands in", "cooldown", "HP % at first use", "cut before", "cut after", "stopped", "while staggered"], &rows);
}

/// The boss's cast a death came after: the one that killed, if the meter tells; else the last
/// of the killing skill (its ID, or the ten it's in: a cast's hits come under those); else the
/// last with a cast time or marked ground; else the last of any kind. One that was stopped is
/// none.
fn cast_before(d: &DeathView) -> Option<&DeathCast> {
    let last = |of: &dyn Fn(&&DeathCast) -> bool| d.casts.iter().filter(|c| !c.stopped).filter(of).min_by(|a, b| a.before_s.total_cmp(&b.before_s));
    let own = |c: &&DeathCast| d.skill != 0 && c.skill / 10 == d.skill / 10;
    last(&|c| c.killed).or_else(|| last(&own)).or_else(|| last(&|c| c.cast_ms > 0 || c.areas > 0)).or_else(|| last(&|_| true))
}

/// One way to die: how often, in which pulls, and the seconds since each boss cast before it.
#[derive(Default)]
struct Killer {
    deaths: usize,
    pulls: BTreeSet<usize>,
    before: BTreeMap<u32, Vec<f64>>,
}

/// The deaths in the fights with one boss (None: fights without one), by what killed: the skill
/// and whose it was.
struct Deaths {
    boss: Option<u32>,
    all: usize,
    killers: BTreeMap<(u32, String), Killer>,
}

fn deaths_part(out: &mut String, known: &Known, night: &Night, maps: &[(Option<u32>, Option<Place>)]) {
    heading(out, "4. What killed players");
    out.push_str("\nYour party's deaths in the fights. Cast before: the boss's cast most of them came after (the one that killed,\n");
    out.push_str("if it can be told, else the last with a cast time or marked ground), and the seconds from its start to the death.\n");
    let mut any = false;
    for (map, place) in maps {
        // In the order the bosses were met.
        let mut bosses: Vec<Deaths> = Vec::new();
        for (n, f) in night.fights.iter().enumerate().filter(|(_, f)| f.map == *map && !f.deaths.is_empty()) {
            let boss = f.target_type.filter(|_| f.target_boss).or_else(|| bosses_of(f).into_iter().next());
            let i = bosses.iter().position(|b| b.boss == boss).unwrap_or_else(|| {
                bosses.push(Deaths { boss, all: 0, killers: BTreeMap::new() });
                bosses.len() - 1
            });
            bosses[i].all += f.deaths.len();
            for d in &f.deaths {
                let by = match (d.killer_type, &d.killer) {
                    (Some(kind), _) => known.mob_label(kind),
                    (None, Some(_)) => "not a mob we know the type of".to_string(),
                    (None, None) => "nobody named".to_string(),
                };
                let k = bosses[i].killers.entry((d.skill, by)).or_default();
                k.deaths += 1;
                k.pulls.insert(n);
                if let Some(c) = cast_before(d) {
                    k.before.entry(c.skill).or_default().push(c.before_s);
                }
            }
        }
        if bosses.is_empty() {
            continue;
        }
        any = true;
        map_heading(out, known, *map, place.as_ref());
        bosses.sort_by_key(|b| b.boss.is_none());
        for Deaths { boss, all, killers } in bosses {
            let fight = boss.map_or("fights with no boss".to_string(), |b| known.mob_label(b));
            out.push_str(&format!("\n  {fight}: deaths {all}\n"));
            // A cast's own hits, its areas' and its helpers' come under several skills.
            let mut after: BTreeMap<u32, usize> = BTreeMap::new();
            for (skill, secs) in killers.values().flat_map(|k| &k.before) {
                *after.entry(*skill).or_default() += secs.len();
            }
            let mut after: Vec<(u32, usize)> = after.into_iter().collect();
            after.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
            if !after.is_empty() {
                out.push_str(&format!("    by the cast before: {}\n", after.iter().map(|(skill, n)| format!("{skill} {n}")).collect::<Vec<_>>().join(", ")));
            }
            let mut killers: Vec<_> = killers.into_iter().collect();
            killers.sort_by_key(|(_, k)| std::cmp::Reverse(k.deaths));
            let rows: Vec<Vec<String>> = killers
                .into_iter()
                .map(|((skill, by), k)| {
                    let most = k.before.iter().max_by_key(|(skill, secs)| (secs.len(), std::cmp::Reverse(**skill)));
                    let (cast, times, secs) = most.map_or(("-".to_string(), "-".to_string(), "-".to_string()), |(skill, secs)| {
                        (skill.to_string(), format!("{} of {}", secs.len(), k.deaths), span(secs.iter().copied(), 1).unwrap_or_default())
                    });
                    vec![if skill == 0 { "none given".to_string() } else { skill.to_string() }, by, k.deaths.to_string(), k.pulls.len().to_string(), cast, times, secs]
                })
                .collect();
            table(out, &["killed by", "of", "deaths", "pulls", "cast before", "in", "seconds"], &rows);
        }
    }
    if !any {
        out.push_str("\nNobody died in a dungeon.\n");
    }
    let open: usize = night.fights.iter().filter(|f| !in_scope(f.map)).map(|f| f.deaths.len()).sum();
    if open > 0 {
        out.push_str(&format!("\nLeft out, on open maps: deaths {open}.\n"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::Scratch;
    use crate::{encode_varint, find_data, Lost};
    use meter_core::cast::{OPCODE_CAST, OPCODE_CAST_START, OPCODE_CAST_STOP};
    use meter_core::protocol::OPCODE_DAMAGE;
    use meter_core::entities::{OPCODE_DEATH, OPCODE_PARTY_ROSTER, OPCODE_PLAYER_SPAWN, OPCODE_SELF_SPAWN};
    use meter_core::hp::OPCODE_HP;
    use meter_core::session::TimedMessage;
    use serde_json::json;
    use std::path::PathBuf;

    // Everything here is made up: the players, the place, the mobs and every number.
    const YOU: (u64, &str) = (7_310_001, "Madeupone");
    const PAL: (u64, &str) = (7_310_002, "Madeuptwo");
    const BOSS: u64 = 7_320_001;
    const TRASH: u64 = 7_320_005;
    const PET: u64 = 7_320_009;
    const KEEP: u32 = 699_501;
    const BOSS_TYPE: u32 = 2_388_801;
    const TRASH_TYPE: u32 = 2_388_802;
    const PET_TYPE: u32 = 2_388_899;
    const SLAM: u32 = 1_777_010;
    const STORM: u32 = 1_777_020;
    const MAX_HP: u64 = 1_000_000;
    /// When it began, in ms since 1970.
    const START_MS: u64 = 1_790_000_000_000;

    fn player(id: u64, name: &str) -> Vec<u8> {
        [&encode_varint(id)[..], &[0; 5], &[name.len() as u8], name.as_bytes()].concat()
    }

    fn roster(names: [&str; 2]) -> Vec<u8> {
        let mut p = vec![0x08, 0x50, 0x05, 0x00];
        for (i, name) in names.iter().enumerate() {
            p.extend((100 + i as u32).to_le_bytes());
            p.extend([0, 0, 0xc7, 0x09, name.len() as u8]);
            p.extend(name.as_bytes());
            p.extend([0x24, 0, 0, 0]);
        }
        p
    }

    fn event(name: &str) -> Vec<u8> {
        [&77u32.to_le_bytes()[..], &[name.len() as u8], name.as_bytes(), &[2, 1, 1]].concat()
    }

    fn mob(id: u64, kind: u32) -> Vec<u8> {
        let hp = encode_varint(MAX_HP);
        [&encode_varint(id)[..], &[5, 1, 2], &kind.to_le_bytes(), &[0x40, 2], &[0; 18], &[1], &hp, &hp, &[0x64, 0, 0, 0]].concat()
    }

    /// A summon whose spawn names its owner (twice, as a spirit's does).
    fn summon(id: u64, kind: u32, owner: u64) -> Vec<u8> {
        let mark = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x80, 0x75, 0xd5, 0x2a, 0xbb, 0x03, 0x00, 0x00];
        let owner_again = (owner as u32).to_le_bytes();
        [&encode_varint(id)[..], &[0x1f, 0, 0, 0, 0], &kind.to_le_bytes(), &mark, &encode_varint(owner), &[1, 0], &owner_again].concat()
    }

    fn hit(from: u64, to: u64, skill: u32) -> Vec<u8> {
        let mut p = encode_varint(to);
        p.extend(4u16.to_le_bytes());
        p.extend(encode_varint(from));
        p.extend(skill.to_le_bytes());
        p.extend([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
        p.extend(encode_varint(5000));
        p.extend([1, 0]);
        p
    }

    fn hp(id: u64, hp: u64) -> Vec<u8> {
        [&encode_varint(id)[..], &[2, 1, 0], &hp.to_le_bytes()].concat()
    }

    /// In or out of combat; a boss with when it goes berserk (the server's clock, ms).
    fn combat(id: u64, on: bool, berserk_ms: Option<u64>) -> Vec<u8> {
        let when = berserk_ms.map(u64::to_le_bytes);
        [&encode_varint(id)[..], &[u8::from(when.is_some()), u8::from(on)], when.as_ref().map_or(&[], |b| &b[..])].concat()
    }

    fn gauge(id: u64, state: u8) -> Vec<u8> {
        [&encode_varint(id)[..], &[3, state], &300u32.to_le_bytes(), &300u32.to_le_bytes(), &[2]].concat()
    }

    fn cast_start(skill: u32, cast_ms: u64) -> Vec<u8> {
        [&encode_varint(BOSS)[..], &[0], &skill.to_le_bytes(), &[1, 0], &encode_varint(YOU.0), &[0; 4], &encode_varint(cast_ms), &[1]].concat()
    }

    fn goes_off(skill: u32, cast_id: u8, cooldown_ms: u64) -> Vec<u8> {
        [&encode_varint(BOSS)[..], &[0], &skill.to_le_bytes(), &[cast_id, 0], &encode_varint(YOU.0), &[0; 4], &[0, 0], &encode_varint(cooldown_ms)].concat()
    }

    fn cut(skill: u32) -> Vec<u8> {
        [&encode_varint(BOSS)[..], &0x1808u16.to_le_bytes(), &skill.to_le_bytes(), &[0]].concat()
    }

    fn death(id: u64, skill: u32, killer: u64) -> Vec<u8> {
        [&encode_varint(id)[..], &skill.to_le_bytes(), &encode_varint(killer), &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]].concat()
    }

    /// A night in a dungeon no list has, on a boss no list has: a wipe, with a cast cut by a
    /// stagger and a death, then a kill. By ms from the start.
    fn night() -> Recording {
        let ping = [&[0, 0][..], &16_779_119_544i64.to_le_bytes(), &(START_MS + 3_000 + 2_000).to_le_bytes()].concat();
        // (The server's clock is 2 s ahead.)
        let berserk = |pull: u64| Some(START_MS + pull + 2_000 + 240_000);
        let mut all: Vec<(u64, u16, Vec<u8>)> = vec![
            (0, OPCODE_MAP_ENTERED, [&KEEP.to_le_bytes()[..], &[0, 1]].concat()),
            (1, OPCODE_SELF_SPAWN, player(YOU.0, YOU.1)),
            (1, OPCODE_PLAYER_SPAWN, player(PAL.0, PAL.1)),
            (1, OPCODE_PARTY_ROSTER, roster([YOU.1, PAL.1])),
            (2_000, OPCODE_MAP_EVENT_JOIN, event("MadeupKeep_Hard_MapEvent")),
            (3_000, state::OPCODE_PING, ping),
            (4_000, OPCODE_MOB_SPAWN, mob(BOSS, BOSS_TYPE)),
            (4_000, OPCODE_MOB_SPAWN, mob(TRASH, TRASH_TYPE)),
            (4_000, OPCODE_MOB_SPAWN, summon(PET, PET_TYPE, PAL.0)),
            (4_100, state::OPCODE_STAGGER, gauge(BOSS, 1)),
            (5_000, state::OPCODE_NPC_REMOVED, [&encode_varint(TRASH)[..], &[0, 7]].concat()),
        ];
        for (pull, last) in [(10_000, 40_000), (60_000, 90_000)] {
            all.push((pull, state::OPCODE_COMBAT_STATE, combat(BOSS, true, berserk(pull))));
            for who in [YOU.0, PAL.0] {
                all.push((pull, state::OPCODE_COMBAT_STATE, combat(who, true, None)));
                all.extend((pull + 100..last).step_by(3_000).filter(|at| who == YOU.0 || *at < 30_000).map(|at| (at, OPCODE_DAMAGE, hit(who, BOSS, 18_010_340))));
            }
            all.push((pull + 2_000, OPCODE_CAST_START, cast_start(SLAM, 2_000)));
            all.push((pull + 4_000, OPCODE_CAST, goes_off(SLAM, 5, 12_000)));
        }
        all.extend([
            (18_000, OPCODE_HP, hp(BOSS, MAX_HP * 4 / 5)),
            (20_000, OPCODE_CAST_START, cast_start(STORM, 3_000)),
            (21_000, state::OPCODE_STAGGER, gauge(BOSS, state::STAGGERED)),
            (21_100, OPCODE_CAST_STOP, cut(STORM)),
            (26_100, state::OPCODE_STAGGER, gauge(BOSS, 1)),
            (29_000, OPCODE_CAST_START, cast_start(SLAM, 2_000)),
            (31_000, OPCODE_CAST, goes_off(SLAM, 6, 12_000)),
            (31_500, OPCODE_DAMAGE, hit(BOSS, PAL.0, SLAM)),
            (31_500, OPCODE_DEATH, death(PAL.0, SLAM, BOSS)),
            (40_000, state::OPCODE_COMBAT_STATE, combat(YOU.0, false, None)),
            (40_000, state::OPCODE_COMBAT_STATE, combat(PAL.0, false, None)),
            (40_000, state::OPCODE_COMBAT_STATE, combat(BOSS, false, None)),
            (40_100, OPCODE_HP, hp(BOSS, MAX_HP)),
            (90_000, OPCODE_DEATH, death(BOSS, 18_010_340, YOU.0)),
            (90_000, state::OPCODE_NPC_REMOVED, [&encode_varint(BOSS)[..], &[0, 3]].concat()),
        ]);
        all.sort_by_key(|(at, ..)| *at);
        let messages: Vec<TimedMessage> = all.into_iter().map(|(at, opcode, payload)| TimedMessage { ts_us: (START_MS + at) * 1000, opcode, payload }).collect();
        let lost = vec![Lost { gaps: 0, resyncs: 0, bad_bundles: 0 }];
        Recording { from: vec![0; messages.len()], messages, flows: vec![PathBuf::from("Madeupfolder")], lost }
    }

    /// Made-up data with a boss in it, and a dungeon and a map of its own.
    fn data(s: &Scratch) -> LabData {
        let dir = s.folder("data", Some(json!({ "2999001": { "name": "Madeup King", "boss": true }, "2388802": { "name": "Madeup Rat" } })));
        let write = |name: &str, v: Value| std::fs::write(dir.join("gamedata").join(name), v.to_string()).unwrap();
        write(
            "dungeons.json",
            json!({ "dungeons": { "Old_Mill": { "name": "The Old Mill", "type": "Expedition" } },
                    "mobs": { "2990001": { "dungeon": "Old_Mill", "mode": "Conquest" }, "2990002": { "dungeon": "Old_Mill", "mode": "Conquest" },
                              "2980001": { "dungeon": "Old_Mill", "mode": "Conquest" }, "2980002": { "dungeon": "Old_Mill" } } }),
        );
        write(
            "places.json",
            json!({ "dungeons": { "Cellar": { "name": "Cellar" } }, "mobs": { "2990001": { "dungeon": "Cellar" }, "2970001": { "dungeon": "Cellar" } },
                    "corrections": { "mobs": { "2990002": { "dungeon": "Old_Mill", "mode": "Conquest [Hard]" } } } }),
        );
        write(
            "maps.json",
            json!({ "aliases": { "DustyMill": "Old_Mill" }, "maps": { "699001": { "dungeon": "Old_Mill", "mode": "Conquest" }, "699002": { "dungeon": "Cellar", "mode": "Conquest" } } }),
        );
        LabData::read(find_data(None, &[dir]))
    }

    /// A table's row that starts with these cells, as single-spaced text.
    fn row(text: &str, start: &str) -> String {
        let rows = text.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "));
        rows.into_iter().find(|l| l.starts_with(start)).unwrap_or_else(|| panic!("no row {start:?} in\n{text}"))
    }

    #[test]
    fn a_made_up_night_becomes_a_draft() {
        let s = Scratch::new();
        let text = draft(&data(&s), &night()).unwrap();
        for line in [
            "Gaps in the traffic: none.",
            "map 699501: MadeupKeep, Conquest [Hard]",
            "  event MadeupKeep_Hard_MapEvent x1: key MadeupKeep, NOT IN OUR DATA, mode Conquest [Hard] (level Hard)",
            "  maps.json: NOT IN IT",
            "    \"699501\": { \"dungeon\": \"MadeupKeep\", \"mode\": \"Conquest [Hard]\" },",
            "    \"MadeupKeep\": { \"name\": \"?\", \"type\": \"?\" },",
            "    \"2388801\": { \"name\": \"?\", \"boss\": true, \"custom\": true },",
            "    \"2388801\": { \"dungeon\": \"MadeupKeep\", \"mode\": \"Conquest [Hard]\" },",
            "    pulls 2: kills 1 (27.1 s), wipes 1 (27.1 s), the best to 80.0 % HP",
            "    enrage limit: 240 s (told x2)",
            "    staggers: 1, 5.10 s long",
            "    by the cast before: 1777010 1",
        ] {
            assert!(text.lines().any(|l| l == line), "no line {line:?} in\n{text}");
        }
        assert_eq!(row(&text, "2388801 no name 1 "), "2388801 no name 1 1 - - - NOT PLACED NOT MARKED A BOSS, BUT: berserk time, stagger gauge");
        assert_eq!(row(&text, "2388802 "), "2388802 Madeup Rat 1 - 1 - - NOT PLACED");
        assert_eq!(row(&text, "1777010 3 "), "1777010 3 2 2.00 - 12.0 100.0 in 2 - - - -");
        assert_eq!(row(&text, "1777020 "), "1777020 1 1 3.00 - - 80.0 in 1 1 - - -");
        assert_eq!(row(&text, "1777010 2388801 "), "1777010 2388801 no name 1 1 1777010 1 of 1 2.5");
        // Nobody's name, nobody's number, no summon of a player's, nor whose folder it was.
        for name in [YOU.1, PAL.1, "Madeupfolder"] {
            assert!(!text.contains(name), "{name} in\n{text}");
        }
        for number in [YOU.0, PAL.0, BOSS, TRASH, PET, u64::from(PET_TYPE)] {
            assert!(!text.contains(&number.to_string()), "{number} in\n{text}");
        }
        assert!(!text.contains('#'), "an entity's label in\n{text}");
    }

    #[test]
    fn a_draft_says_what_it_was_made_without() {
        let s = Scratch::new();
        let mut rec = night();
        rec.lost[0] = Lost { gaps: 3, resyncs: 1, bad_bundles: 0 };
        let text = draft(&LabData::read(Some(s.folder("bare", None))), &rec).unwrap();
        assert!(text.contains("GAPS in connection 1: gaps 3, place lost 1, bundles not read 0."));
        assert!(text.contains("WARNING: no boss list"));
        assert!(text.contains("NOT READ, so everything in it counts as missing: npcs.json, dungeons.json, places.json, maps.json"));
        // The boss is still found, by its gauge.
        assert!(text.contains("pulls 2: kills 1"), "{text}");
        rec.messages.clear();
        assert!(draft(&LabData::read(None), &rec).is_err());
    }

    #[test]
    fn the_draft_stays_out_of_the_game_data() {
        let s = Scratch::new();
        let dir = s.folder("repo", Some(json!({})));
        let inside = dir.join("gamedata/sub");
        std::fs::create_dir_all(&inside).unwrap();
        for bad in [dir.join("gamedata/places.json"), inside.join("draft.txt"), dir.join("nowhere/draft.txt")] {
            assert!(refuse_gamedata(&bad).is_err(), "{}", bad.display());
        }
        assert!(refuse_gamedata(&dir.join("draft.txt")).is_ok());
    }

    /// A map with these event names and mobs on it.
    fn seen(map: u32, events: &[&str], mobs: &[u32]) -> Night {
        let events = events.iter().map(|e| (e.to_string(), 1)).collect();
        let maps = BTreeMap::from([(Some(map), MapSeen { events, ..MapSeen::default() })]);
        Night { maps, mobs: mobs.iter().map(|k| Mob { map: Some(map), kind: *k, left: None }).collect(), ..Night::default() }
    }

    #[test]
    fn a_map_is_placed_by_its_name_then_the_list_then_its_mobs() {
        let s = Scratch::new();
        let known = Known::read(data(&s).dir.as_deref());
        assert!(known.missing.is_empty());
        let at = |map, events: &[&str], mobs: &[u32]| whereabouts(&known, &seen(map, events, mobs), Some(map)).map(|p| known.place_label(&p));
        assert_eq!(at(699_001, &["DustyMill_Hard_MapEvent"], &[2_970_001]).as_deref(), Some("The Old Mill, Conquest [Hard]"));
        assert_eq!(at(699_001, &["BossChallenge_MapEvent"], &[2_970_001]).as_deref(), Some("The Old Mill, Conquest"));
        assert_eq!(at(5, &[], &[2_970_001]).as_deref(), Some("Cellar"));
        // A level with no mode yet: its mobs', else the list's, if that's the same dungeon.
        assert_eq!(at(5, &["Old_Mill_G_01_MapEvent"], &[2_990_009]).as_deref(), Some("The Old Mill, Conquest"));
        assert_eq!(at(699_001, &["Old_Mill_G_01_MapEvent"], &[2_970_001]).as_deref(), Some("The Old Mill, Conquest"));
        assert_eq!(at(699_002, &["Old_Mill_G_01_MapEvent"], &[2_970_001]).as_deref(), Some("The Old Mill"));
        // Two names that disagree say nothing.
        assert_eq!(at(5, &["Old_Mill_Hard_MapEvent", "Old_Mill_Normal_MapEvent"], &[]), None);
        // The lists as the app reads them: the first has it, a correction wins, a block fills in
        // when it's of one mind.
        let mob = |kind| known.mob(kind).map(|((key, mode), by_block)| (key.as_str(), mode.as_deref(), by_block));
        assert_eq!(mob(2_990_001), Some(("Old_Mill", Some("Conquest"), false)));
        assert_eq!(mob(2_990_002), Some(("Old_Mill", Some("Conquest [Hard]"), false)));
        assert_eq!(mob(2_990_050), Some(("Old_Mill", Some("Conquest"), true)));
        assert_eq!((mob(2_980_050), mob(2_970_050)), (None, None));
    }

    #[test]
    fn what_our_data_has_wrong_is_said_and_offered() {
        let s = Scratch::new();
        let known = Known::read(data(&s).dir.as_deref());
        // The list has the map as Conquest, and a boss too; the name says hard.
        let mut night = seen(699_001, &["Old_Mill_Hard_MapEvent"], &[2_990_001, 2_990_002, 2_900_001]);
        night.sign(Some(699_001), 2_990_001, GAUGE);
        // And a solo place, which comes after, in one line.
        night.maps.insert(Some(600_001), seen(600_001, &["Seal_Madeup_001_MapEvent"], &[]).maps.remove(&Some(600_001)).unwrap());
        night.mobs.push(Mob { map: Some(600_001), kind: 2_970_001, left: None });
        let there: Vec<_> = [699_001, 600_001].map(|m| (Some(m), whereabouts(&known, &night, Some(m)))).into();
        assert_eq!(there.iter().map(|(m, _)| is_dungeon(&known, &night, *m)).collect::<Vec<_>>(), [true, false]);
        let mut text = String::new();
        maps_part(&mut text, &known, &night, &there);
        mobs_part(&mut text, &known, &night, &there);
        assert!(text.contains("maps.json: has it as The Old Mill, Conquest, NOT WHAT THE NAME SAYS"), "{text}");
        assert!(text.contains("600001  0      Cellar       Seal_Madeup_001_MapEvent\n"), "{text}");
        assert_eq!(row(&text, "2990001"), "2990001 no name 1 - - - - The Old Mill, Conquest NOT MARKED A BOSS, BUT: stagger gauge");
        assert_eq!(row(&text, "2990002"), "2990002 no name 1 - - - - as the map");
        assert_eq!(row(&text, "2900001"), "2900001 no name 1 - - - - -");
        let corrections = text.split("\"corrections\", \"mobs\"").nth(1).unwrap();
        assert!(corrections.contains("\"2990001\": { \"dungeon\": \"Old_Mill\", \"mode\": \"Conquest [Hard]\" },"), "{text}");
        assert!(!text.contains("places.json, \"mobs\"") && !text.contains("To paste into maps.json"), "{text}");
    }

    /// A finished fight on `BOSS_TYPE`, made up, with these of its fields.
    fn fight(fields: Value) -> EncounterView {
        let mut v = json!({ "active": false, "duration_s": 50.0, "total_damage": 1, "total_dps": 1.0, "target": null, "target_id": BOSS, "target_type": BOSS_TYPE,
            "target_boss": true, "target_count": 1, "start_us": 1, "end_us": 2, "players": [], "map": KEEP, "end": "kill" });
        v.as_object_mut().unwrap().extend(fields.as_object().unwrap().clone());
        serde_json::from_value(v).unwrap()
    }

    fn cast(at_s: f64, hp_pct: f32, more: Value) -> Value {
        let mut v = json!({ "at_s": at_s, "boss": "#7320001", "boss_type": BOSS_TYPE, "skill": SLAM, "cast_ms": 1500, "stopped": false, "hp_pct": hp_pct });
        v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        v
    }

    #[test]
    fn a_bosss_casts_over_several_pulls() {
        let first = json!({ "boss_start_hp": 100.0, "boss_casts": [
            cast(1.0, 90.5, json!({ "lands_ms": 2500, "areas": 1 })),
            cast(9.0, 70.0, json!({ "stop": "stagger", "stopped_s": 10.0 })),
            cast(10.5, 69.0, json!({ "down": true })),
            cast(20.0, 50.0, json!({ "stop": "target", "stopped": true })),
        ], "boss_staggers": [{ "at_s": 9.9, "end_s": 15.0, "boss_type": BOSS_TYPE }, { "at_s": 49.0, "end_s": null, "boss_type": BOSS_TYPE }] });
        // Joined at 64 %: its first use counts as a cast, not as the pull's first.
        let late = json!({ "boss_start_hp": 64.0, "boss_casts": [cast(1.0, 60.0, json!({}))], "end": "wipe", "target_low_hp": 0.125 });
        let second = json!({ "boss_start_hp": 99.8, "boss_now_s": 61.0, "boss_casts": [cast(2.0, 88.0, json!({ "cast_ms": 1700 }))] });
        // Another boss's fight it took part in, left by changing map.
        let other = json!({ "target_type": 2_999_001, "end": "zone", "boss_casts": [cast(2.0, 87.0, json!({}))] });
        let night = Night { fights: [first, late, second, other].map(fight).into(), ..Night::default() };
        let s = Scratch::new();
        let mut text = String::new();
        bosses_part(&mut text, &Known::read(data(&s).dir.as_deref()), &night, &[(Some(KEEP), None)]);
        for line in [
            "    pulls 4: kills 2 (50.0 to 61.0 s), wipes 1 (50.0 s), the best to 12.5 % HP, ended otherwise 1 (50.0 s)",
            "    not the main target in 1 of them (that was 2999001 Madeup King)",
            "    joined late in 1 of them (at 64.0 % HP): those don't count for the HP below",
            "    enrage limit: the game gave none",
            "    staggers: 2, 5.10 s long (1 not over when the fight was)",
        ] {
            assert!(text.lines().any(|l| l == line), "no line {line:?} in\n{text}");
        }
        assert_eq!(row(&text, "1777010"), "1777010 7 4 1.50 to 1.70 2.50 - 90.5 to 87.0 in 3 - 1 1 1");
        assert!(text.contains("2999001 Madeup King\n    pulls 1: kills 0, wipes 0, ended otherwise 1"), "{text}");
    }

    #[test]
    fn a_death_is_put_down_to_the_cast_before_it() {
        let death = |skill: u32, casts: Value| json!({ "entity": PAL.0, "name": PAL.1, "at_s": 5.0, "killer": "#7320001", "killer_type": BOSS_TYPE, "skill": skill,
            "time_to_death_s": 1.0, "direct": 1, "over_time": 0, "healed": 0, "hits": [], "last_heal": null, "casts": casts });
        let c = |before_s: f64, skill: u32, cast_ms: u32, more: Value| {
            let mut v = json!({ "before_s": before_s, "skill": skill, "cast_ms": cast_ms, "lands_ms": 0, "areas": 0, "stopped": false });
            v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            v
        };
        let before = |skill, casts| {
            let f = fight(json!({ "deaths": [death(skill, casts)] }));
            cast_before(&f.deaths[0]).map(|c| (c.skill, c.before_s))
        };
        let constant = c(0.2, 1_999_126, 0, json!({}));
        // The one that killed, whatever came since.
        assert_eq!(before(SLAM, json!([c(9.0, SLAM, 2000, json!({ "killed": true })), c(3.0, STORM, 2000, json!({})), constant])), Some((SLAM, 9.0)));
        // Not told: the last of the same move; else the last with a cast time or an area.
        assert_eq!(before(SLAM + 1, json!([c(9.0, SLAM, 2000, json!({})), c(3.0, STORM, 2000, json!({})), constant])), Some((SLAM, 9.0)));
        assert_eq!(before(5, json!([c(9.0, SLAM, 2000, json!({})), c(3.0, STORM, 0, json!({ "areas": 2 })), constant])), Some((STORM, 3.0)));
        // A stopped one is none; else whatever there is.
        assert_eq!(before(5, json!([c(3.0, STORM, 2000, json!({ "stopped": true })), constant])), Some((1_999_126, 0.2)));
        assert_eq!(before(0, json!([])), None);
        // Two kills of one skill, in one pull, and one with no boss.
        let slams = json!([c(3.0, SLAM, 2000, json!({}))]);
        let boss = fight(json!({ "deaths": [death(SLAM, slams.clone()), death(SLAM, json!([c(4.5, SLAM, 2000, json!({}))])), death(0, json!([]))] }));
        let trash = fight(json!({ "target_boss": false, "deaths": [death(7, json!([]))] }));
        let open = fight(json!({ "map": 21, "deaths": [death(7, json!([]))] }));
        let s = Scratch::new();
        let mut text = String::new();
        deaths_part(&mut text, &Known::read(data(&s).dir.as_deref()), &Night { fights: vec![trash, boss, open], ..Night::default() }, &[(Some(KEEP), None)]);
        assert_eq!(row(&text, "1777010"), "1777010 2388801 no name 2 1 1777010 2 of 2 3.0 to 4.5");
        assert_eq!(row(&text, "none given"), "none given 2388801 no name 1 1 - - -");
        assert!(text.find("no name: deaths 3").unwrap() < text.find("fights with no boss: deaths 1").unwrap(), "{text}");
        assert!(text.contains("Left out, on open maps: deaths 1.") && !text.contains(PAL.1) && !text.contains("7320001"), "{text}");
    }
}
