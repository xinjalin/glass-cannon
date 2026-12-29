//! The battles window: a server's battles as kisk.app lists them (sieges, Watcher Kaira,
//! Nahma…), and one battle laid out to look into: where its deaths fell, when, which
//! legions and players scored them, and who beat whom, with the inspect window's eye
//! beside every player and a way to the legions window from every legion.
//!
//! Everything shown is kisk's, read from its own pages when you ask: a server's battles
//! (one page), and a battle's coverage page with its list of people (two requests, the
//! second only for each player's damage and assists). Each only when the window shows
//! it, kept for a while so going back and forth asks nothing, and one request at a time,
//! shared with the legions window's. A single kill's own page is never read: kisk asks
//! automated readers to leave those alone, and the battle's page already says who killed
//! whom, where and when.
//!
//! What kisk has is what its users' addons saw and sent in, so a battle is never all of
//! itself: the window says so, says how many addons reported, and can show where they
//! stood. It says the data is kisk.app's, and opens its page for the rest.
//!
//! This is one more thing the app goes online for, with its own switch (settings →
//! general): off, nothing is asked.
//!
//! The pages are read by the marks they are built with. When kisk changes them and
//! nothing can be read, the window says so rather than showing an empty battle.

use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::connection::Still;
use crate::inspect::{region, servers};
use crate::legions::{between, name_of, place, server_at, unescape, Known};
use crate::pages::Miss;
use crate::shell::{self, Page};
use crate::{lock, AppState};

const SITE: &str = "https://kisk.app";

/// The most of each thing a battle is read with. More, and the page isn't what it was.
const MOST_DEATHS: usize = 200_000;
const MOST_PLAYERS: usize = 100_000;
const MOST_LEGIONS: usize = 30_000;
const MOST_ADDONS: usize = 2_000;
const MOST_LAND: usize = 40_000;
const MOST_STOOD: usize = 200_000;

/// A battle in a server's list.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct BattleRow {
    /// The server its address is under at kisk (one of its two sides, not always the server
    /// whose list it's in): the battle is read from there.
    server: u16,
    /// Its day and its name in kisk's addresses: "2026-12-10" and "siege".
    date: String,
    key: String,
    /// What it was: "Artifact Siege", "Watcher Kaira".
    kind: String,
    /// When it began, as the page writes it ("2026-12-10T12:00:00.000Z").
    at: String,
    /// Who fought, the first side and the second.
    sides: [String; 2],
    place: String,
    minutes: u64,
    killmails: u64,
    players: u64,
    /// Each side's kills.
    kills: [u64; 2],
    /// kisk is still counting it: its figures aren't final.
    counting: bool,
}

/// One side of a battle: what it's called by itself, and before what's its ("Triniel
/// kills").
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Side {
    name: String,
    of: String,
}

/// A legion in a battle. `name` is none for the players of a server who have no legion.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Legion {
    server: u16,
    name: Option<String>,
    /// Which side it fought on (0 or 1), where the battle says.
    side: Option<u8>,
    /// Its members' assists together, where kisk's list of people gives them.
    assists: Option<u64>,
}

/// A player in a battle. Their kills and deaths are in the deaths themselves; kisk's
/// list of people adds their damage and assists over the whole battle.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Player {
    name: String,
    /// Their legion's place in `legions`.
    legion: u32,
    assists: Option<u64>,
    damage: Option<u64>,
}

/// Somewhere named on the battle's map.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Landmark {
    name: String,
    x: i32,
    y: i32,
}

/// The picture of the ground a battle was fought on, where the app has one (the map
/// window's, by the place's name): its file, and where it lies in the battle's own
/// metres (the game's x and y, which kisk's are too).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Picture {
    file: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// The map window's picture for a place ("Chaotic Lower Reshanta" is fought on Lower
/// Reshanta's ground): the map whose name the place holds, the longest such name.
fn picture_of(maps: &Value, place: &str) -> Option<Picture> {
    let place = place.to_lowercase();
    maps["maps"]
        .as_array()?
        .iter()
        .filter_map(|m| {
            let name = m["name"].as_str()?.to_lowercase();
            if name.is_empty() || !place.contains(&name) {
                return None;
            }
            let i = &m["image"];
            let (w, h) = (i["w"].as_f64()?, i["h"].as_f64()?);
            (w > 0.0 && h > 0.0).then_some((name.len(), Picture { file: i["file"].as_str()?.to_string(), x: i["x"].as_f64()?, y: i["y"].as_f64()?, w, h }))
        })
        .max_by_key(|(len, _)| *len)
        .map(|(_, p)| p)
}

/// A battle's deaths, a list for each thing known of them (all as long as each other).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Deaths {
    /// Seconds after `start_ms`.
    at: Vec<u32>,
    /// Where, in metres on the battle's map.
    x: Vec<i32>,
    y: Vec<i32>,
    /// Who scored it (a place in `players`), or -1 where nobody is named.
    killer: Vec<i32>,
    victim: Vec<u32>,
    /// The damage that killed each, by legion: for every death a count, then that many
    /// pairs of a legion's place and its damage.
    hurt: Vec<u32>,
    /// Whose addons saw each: for every death a count, then that many places in `addons`.
    seen: Vec<u32>,
}

/// A battle, as kisk's coverage page (and its list of people) has it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Battle {
    date: String,
    key: String,
    kind: String,
    at: String,
    /// The clock the deaths are counted from (ms since 1970).
    start_ms: u64,
    minutes: u64,
    place: String,
    sides: [Side; 2],
    /// The map's edges in metres: west, north, east, south.
    frame: [f32; 4],
    /// Where there's ground: x and y of each spot, and how far a spot reaches.
    land: Vec<i32>,
    land_reach: f32,
    landmarks: Vec<Landmark>,
    legions: Vec<Legion>,
    players: Vec<Player>,
    deaths: Deaths,
    /// The players whose addons reported the battle (places in `players`).
    addons: Vec<u32>,
    /// Where each addon stood, every `step` seconds: x and y, or nothing while it sent
    /// none.
    step: u32,
    stood: Vec<Vec<Option<i32>>>,
    /// Each player's damage and assists were read too.
    people: bool,
    /// The picture of its ground, where the app has one.
    picture: Option<Picture>,
}

// ---------------------------------------------------------------- reading kisk's pages

/// A count as the pages write them: exact in a `<data value="3104">3.1k</data>`, else
/// its digits ("1,204"). A short form with nothing exact beside it ("3.1k") isn't one.
fn number_in(text: &str) -> Option<u64> {
    if let Some(exact) = between(text, "<data value=\"", "\"") {
        return exact.parse().ok();
    }
    let text = text.trim();
    if text.is_empty() || !text.chars().all(|c| c.is_ascii_digit() || c == ',') {
        return None;
    }
    text.chars().filter(char::is_ascii_digit).collect::<String>().parse().ok()
}

/// One of a row's figures: the number in the `<b>` just before its unit.
fn figure(row: &str, unit: &str) -> u64 {
    let Some(end) = row.find(&format!("</b> {unit}")) else { return 0 };
    let head = &row[..end];
    head.rfind("<b>").and_then(|b| number_in(&head[b + 3..])).unwrap_or(0)
}

/// What a battle was, from "Artifact Siege at <time…".
fn kind_of(text: &str) -> Option<String> {
    let text = text.trim();
    name_of(text.strip_suffix(" at").unwrap_or(text))
}

/// A battle's day, as an address has it: 2026-12-10.
fn date_ok(date: &str) -> bool {
    date.len() == 10 && date.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() })
}

/// A battle's name in an address: lowercase letters, digits and dashes ("kaira-2200").
fn key_ok(key: &str) -> bool {
    !key.is_empty() && key.len() <= 40 && key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A time as the pages write it, if it could be one.
fn stamp(text: &str) -> Option<String> {
    (text.len() >= 10 && text.len() <= 32 && text.bytes().all(|b| b.is_ascii_digit() || b"-:.TZ+".contains(&b))).then(|| text.to_string())
}

/// A server's battles, from its battles page: every battle its players were in. A battle's
/// address is under ONE of its two servers (the first side's), which for half of them isn't
/// the page's own: each row says whose (`server`), and the battle is asked for there. A row
/// at a server we don't know isn't read.
fn battles_from(page: &str) -> Vec<BattleRow> {
    page.split("<a class=\"row battle\"")
        .skip(1)
        .filter_map(|chunk| {
            let row = chunk.split("</a>").next()?;
            let mut path = between(row, "href=\"", "\"")?.strip_prefix("/battles/")?.split('/');
            let (code, name, date, key) = (path.next()?, path.next()?, path.next()?, path.next()?);
            if path.next().is_some() || !date_ok(date) || !key_ok(key) {
                return None;
            }
            let server = server_at(code, name)?;
            let side = |which: &str| between(row, &format!("<span class=\"facet {which}\">"), "</span>").and_then(name_of).unwrap_or_default();
            let kills = |which: &str| between(row, &format!("<b class=\"{which}\">"), "</b>").and_then(number_in).unwrap_or(0);
            Some(BattleRow {
                server,
                date: date.to_string(),
                key: key.to_string(),
                kind: between(row, "<b>", "<time").and_then(kind_of)?,
                at: between(row, "<time datetime=\"", "\"").and_then(stamp)?,
                sides: [side("elyos"), side("asmodian")],
                place: between(row, "<span class=\"facet\">", "</span>").and_then(name_of).unwrap_or_default(),
                minutes: figure(row, "min"),
                killmails: figure(row, "killmails"),
                players: figure(row, "players"),
                kills: [kills("elyos"), kills("asmodian")],
                counting: row.contains(">Being counted<"),
            })
        })
        .collect()
}

/// The coverage page's own account of a battle (the part of it this window reads).
#[derive(Deserialize)]
struct RawCoverage {
    start: f64,
    #[serde(default)]
    step: f64,
    frame: [f64; 4],
    legions: Vec<Value>,
    players: Vec<Value>,
    #[serde(default)]
    addons: Vec<u64>,
    deaths: RawDeaths,
    #[serde(default)]
    stood: Vec<Vec<Option<f64>>>,
    #[serde(default)]
    sides: RawSides,
}

#[derive(Deserialize)]
struct RawDeaths {
    after: Vec<f64>,
    x: Vec<f64>,
    y: Vec<f64>,
    killer: Vec<i64>,
    victim: Vec<i64>,
    #[serde(default)]
    damage: Vec<f64>,
    #[serde(default)]
    seen: Vec<u64>,
}

#[derive(Default, Deserialize)]
struct RawSides {
    /// The two servers of a battle between servers of one faction; none where the
    /// sides are the factions.
    #[serde(default)]
    servers: Option<[u32; 2]>,
    #[serde(default)]
    names: Vec<Vec<String>>,
}

/// Someone in kisk's list of a battle's people: a player, or a legion.
#[derive(Deserialize)]
struct Person {
    kind: String,
    name: String,
    side: String,
    #[serde(default)]
    legion: Option<String>,
    #[serde(default)]
    server: Option<String>,
    #[serde(default)]
    assists: f64,
    #[serde(default)]
    damage: f64,
}

/// A whole number out of a page's, kept within what a battle could hold.
fn whole(n: f64, most: f64) -> u64 {
    if n.is_finite() {
        n.clamp(0.0, most).round() as u64
    } else {
        0
    }
}

fn metres(n: f64) -> i32 {
    if n.is_finite() {
        n.clamp(-1e7, 1e7).round() as i32
    } else {
        0
    }
}

/// Where there's ground: the page draws it as a path of dots on a grid over the map
/// ("M87 136h.1M101 101h.1…", in the drawing's own units), each as wide as the path's
/// stroke. Here they're the dots' places in metres, and how far each reaches.
fn land_from(page: &str, frame: [f64; 4]) -> Option<(Vec<i32>, f32)> {
    let at = page.find("<path class=\"land\"")?;
    let view: Vec<f64> = page[..at].rsplit("viewBox=\"").next()?.split('"').next()?.split_whitespace().filter_map(|n| n.parse().ok()).collect();
    let (wide, tall) = match view[..] {
        [_, _, w, h] if w > 0.0 && h > 0.0 => (w, h),
        _ => return None,
    };
    let tag = page[at..].split('>').next()?;
    let across = (frame[2] - frame[0]) / wide;
    let down = (frame[3] - frame[1]) / tall;
    let mut land = Vec::new();
    for dot in between(tag, " d=\"", "\"")?.split('M').skip(1).take(MOST_LAND) {
        let mut xy = dot.split('h').next().unwrap_or(dot).split([' ', ',']).filter_map(|n| n.parse::<f64>().ok());
        if let (Some(x), Some(y)) = (xy.next(), xy.next()) {
            land.push(metres(frame[0] + x * across));
            land.push(metres(frame[1] + y * down));
        }
    }
    let stroke: f64 = between(tag, "stroke-width=\"", "\"").and_then(|w| w.parse().ok()).unwrap_or(0.0);
    Some((land, (stroke.clamp(0.0, wide) / 2.0 * across) as f32))
}

/// The places named on the map: each a mark set so far across and down it, in percent.
fn landmarks_from(page: &str, frame: [f64; 4]) -> Vec<Landmark> {
    page.split("<i class=\"landmark\" style=\"left:")
        .skip(1)
        .take(64)
        .filter_map(|chunk| {
            let tag = chunk.split('>').next()?;
            let left: f64 = tag.split('%').next()?.parse().ok()?;
            let top: f64 = between(tag, "top:", "%")?.parse().ok()?;
            let name = unescape(between(tag, "title=\"", "\"")?);
            if name.is_empty() || name.chars().count() > 80 || name.contains(['<', '>']) || name.chars().any(char::is_control) {
                return None;
            }
            Some(Landmark { name, x: metres(frame[0] + left / 100.0 * (frame[2] - frame[0])), y: metres(frame[1] + top / 100.0 * (frame[3] - frame[1])) })
        })
        .collect()
}

/// A battle, from its coverage page, with each player's damage and assists from its
/// list of people where that was read too. An error where the page isn't laid out as
/// it was.
fn battle_from(page: &str, people: Option<&str>, date: &str, key: &str) -> Result<Battle, String> {
    let raw: RawCoverage = between(page, "id=\"coverage-data\">", "</script>").and_then(|json| serde_json::from_str(json).ok()).ok_or_else(changed)?;
    let frame = raw.frame;
    if !frame.iter().all(|f| f.is_finite() && f.abs() < 1e7) || frame[2] <= frame[0] || frame[3] <= frame[1] {
        return Err(changed());
    }
    let n = raw.deaths.victim.len();
    if n > MOST_DEATHS || raw.players.len() > MOST_PLAYERS || raw.legions.len() > MOST_LEGIONS || raw.addons.len() > MOST_ADDONS {
        return Err(changed());
    }
    if [raw.deaths.after.len(), raw.deaths.x.len(), raw.deaths.y.len(), raw.deaths.killer.len()].iter().any(|len| *len != n) {
        return Err(changed());
    }

    // The sides: two servers of one faction, else the factions (the game's server IDs
    // say which: 1xxx Elyos, 2xxx Asmodian).
    let pair = raw.sides.servers;
    let side_of = |server: u16| -> Option<u8> {
        match pair {
            Some([a, b]) => [a, b].iter().position(|s| *s == u32::from(server)).map(|i| i as u8),
            None => region(server).map(|_| u8::from(server >= 2000)),
        }
    };
    let called = |i: usize, which: usize| raw.sides.names.get(i).and_then(|n| n.get(which)).and_then(|n| name_of(n));
    let fallback = |i: usize| match pair {
        Some(p) => servers().iter().find(|(id, _)| u32::from(*id) == p[i]).map_or_else(|| format!("side {}", i + 1), |(_, name)| name.clone()),
        None => ["Elyos", "Asmodians"][i].to_string(),
    };
    let side = |i: usize| {
        let name = called(i, 0).unwrap_or_else(|| fallback(i));
        Side { of: called(i, 1).unwrap_or_else(|| name.clone()), name }
    };

    let mut legions: Vec<Legion> = raw
        .legions
        .iter()
        .map(|l| {
            let server = l.get(0).and_then(Value::as_u64).and_then(|s| u16::try_from(s).ok()).unwrap_or(0);
            Legion { server, name: l.get(1).and_then(Value::as_str).and_then(name_of), side: side_of(server), assists: None }
        })
        .collect();
    let mut players = Vec::with_capacity(raw.players.len());
    for p in &raw.players {
        let legion = p.get(1).and_then(Value::as_u64).map(|l| l as usize).filter(|l| *l < legions.len()).ok_or_else(changed)?;
        // (A name that couldn't be one keeps its place: the deaths count by place.)
        players.push(Player { name: p.get(0).and_then(Value::as_str).and_then(name_of).unwrap_or_else(|| "?".into()), legion: legion as u32, assists: None, damage: None });
    }

    let mut deaths = Deaths { at: Vec::with_capacity(n), x: Vec::with_capacity(n), y: Vec::with_capacity(n), killer: Vec::with_capacity(n), victim: Vec::with_capacity(n), hurt: Vec::new(), seen: Vec::new() };
    let mut clock = 0u64;
    let (mut h, mut s) = (0usize, 0usize);
    let (damage, seen) = (&raw.deaths.damage, &raw.deaths.seen);
    for i in 0..n {
        clock = clock.saturating_add(whole(raw.deaths.after[i], 1e7));
        deaths.at.push(u32::try_from(clock).unwrap_or(u32::MAX));
        deaths.x.push(metres(raw.deaths.x[i]));
        deaths.y.push(metres(raw.deaths.y[i]));
        deaths.killer.push(usize::try_from(raw.deaths.killer[i]).ok().filter(|k| *k < players.len()).map_or(-1, |k| k as i32));
        deaths.victim.push(usize::try_from(raw.deaths.victim[i]).ok().filter(|v| *v < players.len()).ok_or_else(changed)? as u32);
        // The damage that killed them, by legion: a count, then that many pairs. A page
        // with none at all has none for anyone.
        let pairs = if damage.is_empty() { 0 } else { whole(*damage.get(h).ok_or_else(changed)?, 1e6) as usize };
        if !damage.is_empty() && h + 1 + 2 * pairs > damage.len() {
            return Err(changed());
        }
        deaths.hurt.push(pairs as u32);
        for j in 0..pairs {
            let legion = whole(damage[h + 1 + 2 * j], 1e9) as usize;
            if legion >= legions.len() {
                return Err(changed());
            }
            deaths.hurt.push(legion as u32);
            deaths.hurt.push(whole(damage[h + 2 + 2 * j], f64::from(u32::MAX)) as u32);
        }
        h += 1 + 2 * pairs;
        // The addons that saw it: a count, then that many of them.
        let saw = if seen.is_empty() { 0 } else { usize::try_from(*seen.get(s).ok_or_else(changed)?).map_err(|_| changed())? };
        if !seen.is_empty() && (saw > raw.addons.len() || s + 1 + saw > seen.len()) {
            return Err(changed());
        }
        deaths.seen.push(saw as u32);
        for j in 0..saw {
            let addon = seen[s + 1 + j];
            if addon >= raw.addons.len() as u64 {
                return Err(changed());
            }
            deaths.seen.push(addon as u32);
        }
        s += 1 + saw;
    }

    let addons = raw.addons.iter().map(|a| usize::try_from(*a).ok().filter(|a| *a < players.len()).map(|a| a as u32).ok_or_else(changed)).collect::<Result<Vec<u32>, String>>()?;
    // Where each addon stood: one list an addon, or none of it.
    let stood: Vec<Vec<Option<i32>>> = if raw.stood.len() == addons.len() && raw.stood.iter().all(|s| s.len() % 2 == 0 && s.len() <= MOST_STOOD) {
        raw.stood.iter().map(|s| s.iter().map(|v| v.map(metres)).collect()).collect()
    } else {
        Vec::new()
    };

    // The page's own words for the battle, over its figures.
    let head = between(page, "<section class=\"headline\">", "</section>").unwrap_or_default();
    let pills: Vec<String> = head.split("<span class=\"pill\">").skip(1).filter_map(|p| p.split("</span>").next()).map(unescape).collect();
    let minutes = pills.iter().find_map(|p| p.strip_suffix(" min").and_then(|m| m.trim().parse().ok())).unwrap_or(0);
    let place = pills.iter().find(|p| !p.ends_with(" min") && !p.contains(" vs ") && !p.ends_with("killmails") && !p.ends_with("players")).and_then(|p| name_of(p)).unwrap_or_default();

    // Each player's damage and assists, and each legion's assists, from the list of
    // people: found by side and name (and, for two of a name, by legion or server).
    let mut read = false;
    if let Some(list) = people.and_then(|p| serde_json::from_str::<Vec<Value>>(p).ok()) {
        let list: Vec<Person> = list.into_iter().take(MOST_PLAYERS + MOST_LEGIONS).filter_map(|v| serde_json::from_value(v).ok()).collect();
        let which = |side: &str| match side {
            "elyos" => Some(0u8),
            "asmodian" => Some(1u8),
            _ => None,
        };
        let mut by_name: HashMap<(bool, u8, &str), Vec<&Person>> = HashMap::new();
        for p in &list {
            if let Some(side) = which(&p.side) {
                by_name.entry((p.kind == "legion", side, p.name.as_str())).or_default().push(p);
            }
        }
        let server_name = |id: u16| servers().iter().find(|(s, _)| *s == id).map(|(_, name)| name.as_str());
        for l in &mut legions {
            let (Some(side), Some(name)) = (l.side, l.name.as_deref()) else { continue };
            let Some(found) = by_name.get(&(true, side, name)) else { continue };
            let one = found.iter().find(|p| p.server.as_deref() == server_name(l.server)).or_else(|| found.first());
            l.assists = one.map(|p| whole(p.assists, 1e12));
        }
        for p in &mut players {
            let legion = &legions[p.legion as usize];
            let Some(side) = legion.side else { continue };
            let Some(found) = by_name.get(&(false, side, p.name.as_str())) else { continue };
            let Some(one) = found.iter().find(|x| x.legion.as_deref().filter(|l| !l.is_empty()) == legion.name.as_deref()).or_else(|| found.first()) else { continue };
            p.assists = Some(whole(one.assists, 1e12));
            p.damage = Some(whole(one.damage, 1e15));
            read = true;
        }
    }

    let (land, land_reach) = land_from(page, frame).unwrap_or_default();
    Ok(Battle {
        date: date.to_string(),
        key: key.to_string(),
        kind: between(head, "<h1>", "<time").and_then(kind_of).unwrap_or_default(),
        at: between(head, "<time datetime=\"", "\"").and_then(stamp).unwrap_or_default(),
        start_ms: whole(raw.start, 1e14),
        minutes,
        place,
        sides: [side(0), side(1)],
        frame: frame.map(|f| f as f32),
        land,
        land_reach,
        landmarks: landmarks_from(page, frame),
        legions,
        players,
        deaths,
        addons,
        step: whole(raw.step, 3600.0).max(1) as u32,
        stood,
        people: read,
        picture: None,
    })
}

/// The address of a server's battles, or of one battle's page (`part`: "" for the
/// battle itself, "/coverage", "/people").
fn address(server: u16, battle: Option<(&str, &str)>, part: &str) -> Option<String> {
    let place = place(server)?;
    Some(match battle {
        None => format!("{SITE}/battles/{place}"),
        Some((date, key)) if date_ok(date) && key_ok(key) => format!("{SITE}/battles/{place}/{date}/{key}{part}"),
        Some(_) => return None,
    })
}

fn changed() -> String {
    "kisk.app's page isn't laid out as it was: the app needs an update to read it".into()
}

// ---------------------------------------------------------------- asking kisk

/// A page of kisk's, through the legions window's reader: one request at a time to
/// kisk.app for the whole app, and a page kept for a while.
fn page(app: &AppState, url: &str, fresh: bool, still: Still) -> Result<Arc<str>, Miss> {
    app.legions.pages.page(url, fresh, still)
}

/// Why a page couldn't be read, in words: `missing` where the site has no such page.
fn said(miss: Miss, missing: &str) -> String {
    match miss {
        Miss::Missing => missing.to_string(),
        Miss::Held(why) | Miss::Other(why) => why,
    }
}

fn list(app: &AppState, server: u16, fresh: bool, still: Still) -> Result<Vec<BattleRow>, String> {
    let page = page(app, &address(server, None, "").ok_or("pick a server")?, fresh, still).map_err(|miss| said(miss, "kisk.app has no battles for this server"))?;
    let rows = battles_from(&page);
    // A server with no battles lately has a page with no rows: that's none, not a change.
    if rows.is_empty() && page.contains("<a class=\"row battle\"") {
        return Err(changed());
    }
    Ok(rows)
}

fn read(app: &AppState, server: u16, date: &str, key: &str, fresh: bool, still: Still) -> Result<Battle, String> {
    let at = Some((date, key));
    let nothing = "kisk.app has nothing on this battle yet (none of its users' addons has sent it in, or it's still being counted)";
    let coverage = page(app, &address(server, at, "/coverage").ok_or("no such battle")?, fresh, still).map_err(|miss| said(miss, nothing))?;
    // Each player's damage and assists: the battle shows without them. (Not one that was left
    // before they were asked for, though: it's asked for again, whole, once it's looked at.)
    let people = match address(server, at, "/people").map(|url| page(app, &url, fresh, still)) {
        Some(Err(Miss::Held(why))) => return Err(why),
        read => read.and_then(Result::ok),
    };
    battle_from(&coverage, people.as_deref(), date, key)
}

// ---------------------------------------------------------------- the window's commands

/// What the window starts from.
#[derive(Serialize)]
pub struct Setup {
    /// Battles are on (settings → general).
    enabled: bool,
    /// The window is up. Its page loads with the app, hidden, and asks kisk.app for
    /// nothing until this says someone is looking.
    showing: bool,
    /// Players can be looked up (the eye; the inspect window's own switch).
    inspect: bool,
    /// A legion can be opened in the legions window (its own switch).
    legions: bool,
    /// Your character's server, when the meter has seen it (now, or before).
    your_server: Option<u16>,
    servers: Vec<Known>,
}

#[tauri::command]
pub fn battles_setup(app: State<'_, Arc<AppState>>) -> Setup {
    let your_server = crate::inspect::your_server(&app);
    let showing = app.shown.page_showing(Page::Battles);
    let (enabled, inspect, legions) = {
        let s = lock(&app.settings);
        (s.battle_lookups, s.inspect_lookups, s.legion_lookups)
    };
    Setup { enabled, showing, inspect, legions, your_server, servers: crate::legions::known() }
}

/// Shows the battles page.
#[tauri::command]
pub fn open_battles(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Battles, None, true)
}

fn allowed(app: &AppState) -> Result<(), String> {
    if lock(&app.settings).battle_lookups {
        Ok(())
    } else {
        Err("battles are off (settings → general)".into())
    }
}

/// Whether kisk.app may be asked: battles on, and their page there to be seen.
fn may_ask(app: &AppState) -> Result<(), String> {
    allowed(app)?;
    app.shown.must_show(Page::Battles)
}

/// A server's battles, the latest first.
#[tauri::command]
pub async fn battles_list(app: State<'_, Arc<AppState>>, server: u16, fresh: bool) -> Result<Vec<BattleRow>, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    tauri::async_runtime::spawn_blocking(move || list(&app, server, fresh, &|| may_ask(&app))).await.map_err(|e| e.to_string())?
}

/// One battle.
#[tauri::command]
pub async fn battle_read(app: State<'_, Arc<AppState>>, server: u16, date: String, key: String, fresh: bool) -> Result<Battle, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    if !date_ok(&date) || !key_ok(&key) {
        return Err("no such battle".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut battle = read(&app, server, &date, &key, fresh, &|| may_ask(&app))?;
        // (The game data is read once the battle is, never while anything else is held.)
        let maps = lock(&app.data).pet_map();
        battle.picture = maps.and_then(|m| picture_of(&m, &battle.place));
        Ok(battle)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens kisk.app's own page for what the window shows (a server's battles, or one
/// battle) in your browser: the address is made here, from a server we know.
#[tauri::command]
pub fn open_kisk_battle(server: u16, date: Option<String>, key: Option<String>) -> Result<(), String> {
    let url = match (&date, &key) {
        (Some(date), Some(key)) => address(server, Some((date, key)), ""),
        _ => address(server, None, ""),
    }
    .ok_or("no such page")?;
    crate::store::open_in_browser(&url)
}

/// Whether battles can be asked for at all.
#[tauri::command]
pub fn set_battle_lookups(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    {
        let mut s = lock(&app.settings);
        s.battle_lookups = on;
        s.save(&app.config_dir);
    }
    let _ = handle.emit("battles-changed", on);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A server's battles page, cut to what its list is made of (made-up legions): one
    /// still being counted, one with its figures written short, one of another server's.
    const LIST_PAGE: &str = r#"<div class="chips"><span class="note">3 battles</span></div><div class="rows"><a class="row battle" href="/battles/as/triniel/2026-12-11/kaira-1600"><div class="what"><b>Watcher Kaira at <time datetime="2026-12-11T07:00:00.000Z" data-format="stamp">2026-12-11 07:00 UTC</time></b><span class="note"><span class="facets"><span class="facet elyos">Triniel</span> vs <span class="facet asmodian">Ereshkigal</span> <span class="facet">Chaotic Lower Reshanta</span></span> <span class="figures"><span><b>25</b> min</span> <span><b>87</b> killmails</span></span></span><span class="note">Being counted</span></div></a><a class="row battle" id="bb0e1a4ecd439" href="/battles/as/triniel/2026-12-10/siege"><div class="what"><b>Artifact Siege at <time datetime="2026-12-10T12:00:00.000Z" data-format="stamp">2026-12-10 12:00 UTC</time></b><span class="note"><span class="facets"><span class="facet elyos">Triniel</span> vs <span class="facet asmodian">Ereshkigal</span> <span class="facet">Chaotic Lower Reshanta</span></span> <span class="figures"><span><b>120</b> min</span> <span><b><data value="3104" title="3,104">3.1k</data></b> killmails</span> <span><b><data value="1807" title="1,807">1.8k</data></b> players</span></span></span><span class="note">Most damage <span class="facets"><span class="facet elyos">Pancake<span class="hidden"> of Triniel</span></span> <span class="facet asmodian">Tom &amp; Co<span class="hidden"> of Ereshkigal</span></span></span></span></div><div class="kills" role="img" aria-label="1.8k Triniel kills, 1.3k Ereshkigal kills"><div class="nums"><b class="elyos"><data value="1831" title="1,831">1.8k</data></b><span class="note">kills</span><b class="asmodian"><data value="1272" title="1,272">1.3k</data></b></div><div class="split"><i class="elyos" style="flex:1831"></i><i class="asmodian" style="flex:1272"></i></div></div></a><a class="row battle" href="/battles/as/lumiel/2026-12-10/siege"><div class="what"><b>Artifact Siege at <time datetime="2026-12-10T12:00:00.000Z">x</time></b></div></a><a class="row battle" href="/battles/as/triniel/2026-12-09/nahma"><div class="what"><b>Nahma at <time datetime="2026-12-09T13:00:00.000Z" data-format="stamp">2026-12-09 13:00 UTC</time></b><span class="note"><span class="facets"><span class="facet elyos">Elyos</span> vs <span class="facet asmodian">Asmodians</span> <span class="facet">Nahma</span></span> <span class="figures"><span><b>29</b> min</span> <span><b>441</b> killmails</span> <span><b>1,305</b> players</span></span></span></div><div class="kills"><div class="nums"><b class="elyos">268</b><span class="note">kills</span><b class="asmodian">173</b></div></div></a></div>"#;

    /// A coverage page, cut to what a battle is read from (made-up players and legions):
    /// three deaths, the last with no killer named and no damage listed.
    const COVERAGE_PAGE: &str = r#"<section class="headline"><h1>Artifact Siege at <time datetime="2026-12-10T12:00:00.000Z" data-format="stamp">2026-12-10 12:00 UTC</time></h1><div class="pills"><span class="pill">120 min</span><span class="pill">Triniel vs Ereshkigal (Asia)</span><span class="pill">Chaotic Lower Reshanta</span><span class="pill">3 killmails</span><span class="pill">4 players</span></div></section><div class="map" style="aspect-ratio:2.000"><svg viewBox="0 0 1000 500.0" aria-hidden="true"><filter id="land-7.0-500"></filter><path class="land" d="M500 250h.1M0 0h.1M1000 500h.1" stroke-width="20" filter="url(#land-7.0-500)"></path></svg><div class="world"><i class="landmark" style="left:50.00%;top:25.00%" title="Reshanta&#39;s Root Artifact"></i><span class="label" style="left:50.00%;top:25.00%">Reshanta's Root Artifact</span></div></div><script type="application/json" id="coverage-data">{"start":1796900400620,"step":20,"frame":[-800,-400,800,400],"legions":[[2503,"Pancake"],[2507,"Tom & Co"],[2503,null],[2507,null]],"players":[["Testsorc",0],["Testchanter",1],["Testranger",2],["Testcleric",1]],"addons":[0],"deaths":{"after":[0,5,60],"x":[100,-50,110.4],"y":[-20,30,-25],"killer":[0,1,-1],"victim":[1,2,3],"damage":[2,0,5000,2,1200,1,1,9000,0],"seen":[1,0,1,0,0]},"stood":[[90,-10,null,null,100,-20]],"sides":{"servers":[2503,2507],"names":[["Triniel","Triniel"],["Ereshkigal","Ereshkigal"]]}}</script></div>"#;

    const PEOPLE: &str = r#"[{"kind":"legion","name":"Pancake","side":"elyos","server":"Triniel","players":1,"kills":1,"deaths":0,"assists":3,"damage":5000},{"kind":"player","name":"Testsorc","side":"elyos","legion":"Pancake","kills":1,"deaths":0,"assists":2,"damage":5000},{"kind":"player","name":"Testranger","side":"elyos","legion":null,"kills":0,"deaths":1,"assists":1,"damage":1200},{"kind":"player","name":"Testchanter","side":"asmodian","legion":"Someone else's","kills":9,"deaths":9,"assists":9,"damage":9},{"kind":"player","name":"Testchanter","side":"asmodian","legion":"Tom & Co","kills":1,"deaths":1,"assists":0,"damage":9000},{"kind":"player","name":"Testsorc","side":"asmodian","legion":"Tom & Co","kills":0,"deaths":0,"assists":7,"damage":7},{"kind":"nonsense"}]"#;

    #[test]
    fn a_servers_battles_are_read_from_its_page() {
        let rows = battles_from(LIST_PAGE);
        // A battle's address is under its first side's server: one under another server than
        // the page's is in the list all the same, and says where it's read from.
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().map(|r| r.server).collect::<Vec<_>>(), [2503, 2503, 2504, 2503]);
        assert_eq!((rows[2].kind.as_str(), rows[2].date.as_str(), rows[2].key.as_str()), ("Artifact Siege", "2026-12-10", "siege"));
        // Still being counted: no players or kills yet.
        assert_eq!(
            rows[0],
            BattleRow { server: 2503, date: "2026-12-11".into(), key: "kaira-1600".into(), kind: "Watcher Kaira".into(), at: "2026-12-11T07:00:00.000Z".into(), sides: ["Triniel".into(), "Ereshkigal".into()], place: "Chaotic Lower Reshanta".into(), minutes: 25, killmails: 87, players: 0, kills: [0, 0], counting: true }
        );
        // Figures written short have the exact number beside them; the side is the first
        // of its colour in the row, not the legion that did most damage for it.
        assert_eq!((rows[1].kind.as_str(), rows[1].key.as_str(), rows[1].minutes, rows[1].killmails, rows[1].players, rows[1].kills, rows[1].counting), ("Artifact Siege", "siege", 120, 3104, 1807, [1831, 1272], false));
        assert_eq!(rows[1].sides, ["Triniel".to_string(), "Ereshkigal".to_string()]);
        // Written out, with a comma.
        assert_eq!((rows[3].kind.as_str(), rows[3].players, rows[3].kills, rows[3].place.as_str()), ("Nahma", 1305, [268, 173], "Nahma"));
        assert!(battles_from("<main>something else entirely</main>").is_empty());
        // A row at a server we don't know, in a region there isn't, or with more to its
        // address than a day and a name, isn't read.
        assert_eq!(battles_from(&LIST_PAGE.replace("/battles/as/lumiel/", "/battles/as/nowhere/")).len(), 3);
        assert_eq!(battles_from(&LIST_PAGE.replace("/battles/as/lumiel/", "/battles/xx/lumiel/")).len(), 3);
        assert_eq!(battles_from(&LIST_PAGE.replace("/battles/as/lumiel/2026-12-10/siege", "/battles/as/lumiel/2026-12-10/siege/coverage")).len(), 3);
        // The same server in another region is another server.
        assert!(battles_from(&LIST_PAGE.replace("/battles/as/", "/battles/eu/")).iter().all(|r| r.server / 100 % 10 == 3));
    }

    /// The list of a server that's the second side of all its battles: every address is under
    /// the other server. (As kisk.app's pages were on 2026-12-29, when this read as "the page
    /// isn't laid out as it was" and no battle could be opened.)
    #[test]
    fn a_list_whose_battles_are_all_under_the_other_server_is_read() {
        let page = LIST_PAGE.replace("/battles/as/triniel/", "/battles/as/zikel/").replace("/battles/as/lumiel/", "/battles/as/zikel/");
        let rows = battles_from(&page);
        assert_eq!(rows.len(), 4);
        assert!(rows.iter().all(|r| r.server == 2502));
        assert_eq!(address(rows[1].server, Some((&rows[1].date, &rows[1].key)), "/coverage").as_deref(), Some("https://kisk.app/battles/as/zikel/2026-12-10/siege/coverage"));
        assert_eq!(server_at("as", "triniel"), Some(2503));
        assert_eq!((server_at("as", "nowhere"), server_at("xx", "triniel"), server_at("", "")), (None, None, None));
    }

    #[test]
    fn counts_are_read_as_the_pages_write_them() {
        assert_eq!(number_in("<data value=\"3104\" title=\"3,104\">3.1k</data>"), Some(3104));
        assert_eq!((number_in("1,204"), number_in(" 87 "), number_in("0")), (Some(1204), Some(87), Some(0)));
        // A short form alone isn't exact, and words aren't a number.
        assert_eq!((number_in("3.1k"), number_in("many"), number_in("")), (None, None, None));
        assert_eq!((figure("<span><b>25</b> min</span>", "min"), figure("<span><b>25</b> min</span>", "players")), (25, 0));
    }

    #[test]
    fn a_battle_is_read_from_its_coverage_page() {
        let b = battle_from(COVERAGE_PAGE, Some(PEOPLE), "2026-12-10", "siege").unwrap();
        assert_eq!((b.kind.as_str(), b.at.as_str(), b.minutes, b.place.as_str(), b.start_ms, b.step), ("Artifact Siege", "2026-12-10T12:00:00.000Z", 120, "Chaotic Lower Reshanta", 1_796_900_400_620, 20));
        assert_eq!(b.sides, [Side { name: "Triniel".into(), of: "Triniel".into() }, Side { name: "Ereshkigal".into(), of: "Ereshkigal".into() }]);
        assert_eq!(b.frame, [-800.0, -400.0, 800.0, 400.0]);
        // The legions, each on its server's side; a server's players of no legion are one
        // without a name. A legion's assists are its own in the list of people.
        assert_eq!(b.legions[0], Legion { server: 2503, name: Some("Pancake".into()), side: Some(0), assists: Some(3) });
        assert_eq!(b.legions[1], Legion { server: 2507, name: Some("Tom & Co".into()), side: Some(1), assists: None });
        assert_eq!((b.legions[2].name.as_deref(), b.legions[2].side, b.legions[3].side), (None, Some(0), Some(1)));
        // The deaths: seconds from the start, added up; where; who, with nobody for -1.
        assert_eq!(b.deaths.at, [0, 5, 65]);
        assert_eq!((b.deaths.x.as_slice(), b.deaths.y.as_slice()), ([100, -50, 110].as_slice(), [-20, 30, -25].as_slice()));
        assert_eq!((b.deaths.killer.as_slice(), b.deaths.victim.as_slice()), ([0, 1, -1].as_slice(), [1, 2, 3].as_slice()));
        assert_eq!(b.deaths.hurt, [2, 0, 5000, 2, 1200, 1, 1, 9000, 0]);
        assert_eq!(b.deaths.seen, [1, 0, 1, 0, 0]);
        // Who reported it, and where they stood.
        assert_eq!((b.addons.as_slice(), b.stood.as_slice()), ([0].as_slice(), [vec![Some(90), Some(-10), None, None, Some(100), Some(-20)]].as_slice()));
        // Each player's damage and assists: found by side and name, and by legion where
        // two on a side share a name; nothing for someone the list doesn't have.
        assert!(b.people);
        assert_eq!(b.players[0], Player { name: "Testsorc".into(), legion: 0, assists: Some(2), damage: Some(5000) });
        assert_eq!(b.players[1], Player { name: "Testchanter".into(), legion: 1, assists: Some(0), damage: Some(9000) });
        assert_eq!(b.players[2], Player { name: "Testranger".into(), legion: 2, assists: Some(1), damage: Some(1200) });
        assert_eq!(b.players[3], Player { name: "Testcleric".into(), legion: 1, assists: None, damage: None });
        // The ground's dots and the map's names, in metres: the drawing is 1000 by 500
        // over a map 1600 m by 800 m.
        assert_eq!((b.land.as_slice(), b.land_reach), ([0, 0, -800, -400, 800, 400].as_slice(), 16.0));
        assert_eq!(b.landmarks, [Landmark { name: "Reshanta's Root Artifact".into(), x: 0, y: -200 }]);
    }

    #[test]
    fn a_battle_shows_without_its_list_of_people() {
        let b = battle_from(COVERAGE_PAGE, None, "2026-12-10", "siege").unwrap();
        assert!(!b.people && b.players.iter().all(|p| p.damage.is_none() && p.assists.is_none()));
        // And with one that isn't a list.
        let b = battle_from(COVERAGE_PAGE, Some("<html>busy</html>"), "2026-12-10", "siege").unwrap();
        assert!(!b.people && b.deaths.at.len() == 3);
    }

    #[test]
    fn the_sides_are_the_factions_where_the_battle_names_no_servers() {
        let page = COVERAGE_PAGE.replace(r#""sides":{"servers":[2503,2507],"names":[["Triniel","Triniel"],["Ereshkigal","Ereshkigal"]]}"#, r#""sides":{"servers":null,"names":[["the Elyos","Elyos"],["the Asmodians","Asmodian"]]}"#).replace("[2503,\"Pancake\"]", "[1501,\"Pancake\"]");
        let b = battle_from(&page, None, "2026-12-10", "siege").unwrap();
        assert_eq!(b.sides[1], Side { name: "the Asmodians".into(), of: "Asmodian".into() });
        assert_eq!((b.legions[0].side, b.legions[1].side, b.legions[2].side), (Some(0), Some(1), Some(1)));
        // With no names for them either, the factions' own.
        let b = battle_from(&page.replace(r#""names":[["the Elyos","Elyos"],["the Asmodians","Asmodian"]]"#, r#""names":[]"#), None, "2026-12-10", "siege").unwrap();
        assert_eq!((b.sides[0].name.as_str(), b.sides[1].of.as_str()), ("Elyos", "Asmodians"));
    }

    #[test]
    fn a_page_that_isnt_what_it_was_is_said_to_be() {
        let broken = |from: &str, to: &str| battle_from(&COVERAGE_PAGE.replace(from, to), None, "2026-12-10", "siege");
        assert!(battle_from("<main>something else entirely</main>", None, "2026-12-10", "siege").is_err());
        // A victim, a legion or an addon that isn't in the lists; lists of different lengths.
        assert!(broken(r#""victim":[1,2,3]"#, r#""victim":[1,2,4]"#).is_err());
        assert!(broken(r#"["Testcleric",1]"#, r#"["Testcleric",9]"#).is_err());
        assert!(broken(r#""damage":[2,0,5000,2,1200,1,1,9000,0]"#, r#""damage":[2,0,5000,7,1200,1,1,9000,0]"#).is_err());
        assert!(broken(r#""damage":[2,0,5000,2,1200,1,1,9000,0]"#, r#""damage":[2,0,5000,2,1200,1,1,9000]"#).is_err());
        assert!(broken(r#""seen":[1,0,1,0,0]"#, r#""seen":[1,3,1,0,0]"#).is_err());
        assert!(broken(r#""x":[100,-50,110.4]"#, r#""x":[100,-50]"#).is_err());
        assert!(broken(r#""frame":[-800,-400,800,400]"#, r#""frame":[800,-400,-800,400]"#).is_err());
        // A killer who isn't in the list is nobody; damage and sightings left out are none.
        let b = broken(r#""killer":[0,1,-1]"#, r#""killer":[0,99,-1]"#).unwrap();
        assert_eq!(b.deaths.killer, [0, -1, -1]);
        let b = broken(r#""damage":[2,0,5000,2,1200,1,1,9000,0],"seen":[1,0,1,0,0]"#, r#""other":1"#).unwrap();
        assert_eq!((b.deaths.hurt.as_slice(), b.deaths.seen.as_slice()), ([0, 0, 0].as_slice(), [0, 0, 0].as_slice()));
        // Where they stood, for another number of addons than reported: left out.
        assert!(broken(r#""stood":[[90,-10,null,null,100,-20]]"#, r#""stood":[[1,2],[3,4]]"#).unwrap().stood.is_empty());
        // No ground drawn: the battle without it.
        let b = broken("<path class=\"land\"", "<path class=\"sea\"").unwrap();
        assert!(b.land.is_empty() && b.deaths.at.len() == 3);
    }

    #[test]
    fn a_battles_ground_is_the_map_its_place_names() {
        let maps = serde_json::json!({ "maps": [
            { "name": "Reshanta", "image": { "file": "petmap_r.jpg", "x": -1.0, "y": -1.0, "w": 2.0, "h": 2.0 } },
            { "name": "Lower Reshanta", "image": { "file": "petmap_a.jpg", "x": -2040.0, "y": -2040.0, "w": 4080.0, "h": 4080.0 } },
            { "name": "Upper Reshanta", "image": { "file": "petmap_d.jpg", "x": -1020.0, "y": -1020.0, "w": 2040.0, "h": 2040.0 } },
            { "name": "Altgard" },
        ] });
        let p = picture_of(&maps, "Chaotic Lower Reshanta").unwrap();
        assert_eq!((p.file.as_str(), p.x, p.w), ("petmap_a.jpg", -2040.0, 4080.0));
        // A place the app has no picture of, or a map without one, has none.
        assert_eq!(picture_of(&maps, "Nahma's Lair"), None);
        assert_eq!(picture_of(&maps, "Altgard"), None);
        assert_eq!(picture_of(&serde_json::json!({}), "Lower Reshanta"), None);
    }

    #[test]
    fn addresses_are_made_from_servers_and_battles_we_know() {
        assert_eq!(address(2503, None, "").as_deref(), Some("https://kisk.app/battles/as/triniel"));
        assert_eq!(address(2503, Some(("2026-12-10", "siege")), "/coverage").as_deref(), Some("https://kisk.app/battles/as/triniel/2026-12-10/siege/coverage"));
        assert_eq!(address(1203, Some(("2026-12-10", "kaira-2200")), "").as_deref(), Some("https://kisk.app/battles/naw/vaizel/2026-12-10/kaira-2200"));
        // Nothing that isn't a day and a battle's name gets into an address.
        for (date, key) in [("2026-12-10", "../../me"), ("2026-12-10", "siege?find=x"), ("2026-12-10", ""), ("2026-12-1", "siege"), ("2026/12/10", "siege"), ("2026-12-10", "Siege")] {
            assert_eq!(address(2503, Some((date, key)), ""), None, "{date} {key}");
        }
        assert_eq!(address(9999, None, ""), None);
        assert!(stamp("2026-12-10T12:00:00.000Z").is_some() && stamp("\"><script>").is_none() && stamp("").is_none());
    }
}
