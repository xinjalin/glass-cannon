//! The boss casts window: every boss, by content (expeditions, transcendence, raids…),
//! dungeon and name, with the distinct casts the meter has seen it make. Each cast can be
//! renamed (names.json, as anywhere) and set to show or not in the boss warnings and the
//! boss timers; left on auto, it goes by the general rule (a long cast, or one that marks
//! the ground, or one our data says to warn of), or as the app's defaults have it. A timer
//! left on auto is on for the casts the boss's script has (`gamedata/boss-scripts.json`, but
//! for the few it keeps off), unless you turned the cast's warning off; a boss with a script has
//! no timer for its other casts but those marked to warn.
//!
//! A boss cast mapping (your names and choices) can be exported to a file and imported
//! from one; one made the app's `gamedata/boss-cast-defaults.json` is everyone's start.
//!
//! A cast can have a sound of its own for its warning (the chime, a built-in one, or one of
//! your sound files: sounds.rs), in place of what the boss warnings play. A mapping doesn't carry it.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::gamedata::{CastChoice, CastMapping};

use crate::gamedata::GameData;
use crate::store::{BossCastBook, SeenCast};
use crate::{lock, AppState};

/// Content types, in the order the window's tabs show them. Bosses outside these (field
/// bosses, and any the data doesn't place) go last.
const KINDS: [&str; 8] = ["Expedition", "Transcendence", "Sanctuary", "Arena", "Sealed Dungeon", "Stronghold", "Dimensional Invasion", "Field boss"];
const OTHER: &str = "Other";

#[derive(Debug, Serialize, PartialEq)]
pub struct CastSetup {
    pub skill: u32,
    /// Its name (yours, the game's, or our label), when there's one.
    pub name: Option<String>,
    /// Your name for it, when you gave one.
    pub renamed: bool,
    pub cast_ms: u32,
    pub lands_ms: u32,
    pub seen: u32,
    pub fights: u32,
    pub last_ms: u64,
    /// Your choices (None: auto), and what auto does for each (the app's default, else the
    /// rule; for the timer, before the rule, your warning turned off, then the boss's script).
    pub warn: Option<bool>,
    pub timer: Option<bool>,
    pub auto_warn: bool,
    pub auto_timer: bool,
    /// Its warning's own sound (the chime, a built-in one, or a file in the sounds folder),
    /// when you chose one.
    pub sound: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct BossSetup {
    pub name: String,
    /// Its mob types (one per mode) and the modes.
    pub types: Vec<u32>,
    pub modes: Vec<String>,
    pub casts: Vec<CastSetup>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct PlaceSetup {
    pub name: String,
    pub bosses: Vec<BossSetup>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct KindSetup {
    pub kind: String,
    pub places: Vec<PlaceSetup>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct BossCastsView {
    pub kinds: Vec<KindSetup>,
    /// The app's built-in sounds, and the sound files you've added, by name.
    pub built_in: Vec<crate::sounds::BuiltInName>,
    pub sounds: Vec<String>,
    /// Warnings sound at all (the alert sound, and the boss warnings' own).
    pub alert_sound: bool,
    /// What a cast with no sound of its own plays (the boss warnings' sound: "chime",
    /// "none", a built-in one or one of your files), and how loud every cast's is, in percent:
    /// the boss warnings' share of the main volume (0: muted).
    pub default_sound: String,
    pub volume: u16,
}

/// One boss being gathered: its types and modes, and its casts over every mode.
#[derive(Default)]
struct Gather {
    types: BTreeSet<u32>,
    modes: BTreeSet<String>,
    casts: BTreeMap<u32, SeenCast>,
}

pub fn view(data: &GameData, book: &BossCastBook, warn: &BTreeMap<u32, bool>, timer: &BTreeMap<u32, bool>, sound: &BTreeMap<u32, String>) -> BossCastsView {
    // kind -> place -> boss name -> gathered.
    let mut tree: BTreeMap<String, BTreeMap<String, BTreeMap<String, Gather>>> = BTreeMap::new();
    let mut add = |kind: &str, place: &str, mode: Option<&str>, boss: u32| {
        let name = data.npc_label(boss).unwrap_or_else(|| format!("Mob {boss}"));
        let g = tree.entry(kind.to_string()).or_default().entry(place.to_string()).or_default().entry(name).or_default();
        g.types.insert(boss);
        if let Some(m) = mode {
            g.modes.insert(m.to_string());
        }
        if let Some(casts) = book.bosses.get(&boss) {
            for (skill, s) in casts {
                let e = g.casts.entry(*skill).or_default();
                e.cast_ms = e.cast_ms.max(s.cast_ms);
                e.lands_ms = e.lands_ms.max(s.lands_ms);
                e.seen += s.seen;
                e.fights += s.fights;
                e.last_ms = e.last_ms.max(s.last_ms);
            }
        }
    };
    let mut placed = BTreeSet::new();
    for (boss, place) in data.dungeon_bosses() {
        add(place.kind.unwrap_or(OTHER), place.name, place.mode, boss);
        placed.insert(boss);
    }
    for (boss, place) in data.field_boss_types() {
        if placed.insert(boss) {
            add("Field boss", place.as_deref().unwrap_or("Field bosses"), None, boss);
        }
    }
    // Bosses the meter saw casting that the data doesn't place.
    for &boss in book.bosses.keys() {
        if placed.contains(&boss) {
            continue;
        }
        match data.dungeon(boss) {
            Some(p) => add(p.kind.unwrap_or(OTHER), p.name, p.mode, boss),
            None => add(OTHER, "Elsewhere", None, boss),
        }
    }
    let warn_casts: BTreeSet<u32> = data.warn_casts().iter().copied().collect();
    let (default_warns, default_timers) = (data.default_cast_warns(), data.default_cast_timers());
    let mut kinds: Vec<KindSetup> = tree
        .into_iter()
        .map(|(kind, places)| KindSetup {
            kind,
            places: places
                .into_iter()
                .map(|(name, bosses)| PlaceSetup {
                    name,
                    bosses: bosses
                        .into_iter()
                        .map(|(name, g)| (name, scripted_timers(data, &g.types), g))
                        .map(|(name, scripted, g)| BossSetup {
                            name,
                            types: g.types.into_iter().collect(),
                            modes: g.modes.into_iter().collect(),
                            casts: g
                                .casts
                                .into_iter()
                                .map(|(skill, s)| CastSetup {
                                    skill,
                                    name: data.boss_skill_name(skill),
                                    renamed: data.skill_renamed(skill),
                                    cast_ms: s.cast_ms,
                                    lands_ms: s.lands_ms,
                                    seen: s.seen,
                                    fights: s.fights,
                                    last_ms: s.last_ms,
                                    warn: warn.get(&skill).copied(),
                                    timer: timer.get(&skill).copied(),
                                    auto_warn: default_warns
                                        .get(&skill)
                                        .copied()
                                        .unwrap_or_else(|| warn_casts.contains(&skill) || crate::dangerous(&BTreeMap::new(), skill, s.cast_ms, s.lands_ms)),
                                    auto_timer: default_timers
                                        .get(&skill)
                                        .copied()
                                        .or_else(|| warn.get(&skill).copied().filter(|on| !on))
                                        .or_else(|| scripted.as_ref().and_then(|s| s.get(&skill).copied()))
                                        .or_else(|| warn.get(&skill).copied())
                                        .or_else(|| default_warns.get(&skill).copied())
                                        .unwrap_or_else(|| {
                                            warn_casts.contains(&skill) || scripted.is_none() && crate::dangerous(&BTreeMap::new(), skill, s.cast_ms, s.lands_ms)
                                        }),
                                    sound: sound.get(&skill).cloned(),
                                })
                                .collect(),
                        })
                        .collect(),
                })
                .collect(),
        })
        .collect();
    let order = |k: &str| KINDS.iter().position(|x| *x == k).unwrap_or(KINDS.len());
    kinds.sort_by_key(|k| order(&k.kind));
    BossCastsView { kinds, built_in: crate::sounds::built_in_names(), sounds: Vec::new(), alert_sound: true, default_sound: crate::sounds::CHIME.into(), volume: 100 }
}

/// The casts the scripts of these mob types (one boss's, a mode each) have a timer for, and
/// whether it's on by itself: off only where every entry with the cast is. None: none of them
/// has a script.
fn scripted_timers(data: &GameData, types: &BTreeSet<u32>) -> Option<BTreeMap<u32, bool>> {
    let mut scripts = types.iter().filter_map(|t| data.boss_scripts().get(t)).peekable();
    scripts.peek()?;
    let mut on = BTreeMap::new();
    for cast in scripts.flat_map(|s| &s.casts) {
        for skill in &cast.skills {
            *on.entry(*skill).or_insert(false) |= !cast.off;
        }
    }
    Some(on)
}

/// Your boss cast mapping: your names for boss skills, and your warn and timer choices.
fn mapping(data: &GameData, warn: &BTreeMap<u32, bool>, timer: &BTreeMap<u32, bool>) -> CastMapping {
    let mut casts: BTreeMap<u32, CastChoice> = BTreeMap::new();
    for (id, name) in data.boss_skill_renames() {
        casts.entry(id).or_default().name = Some(name);
    }
    for (id, on) in warn {
        casts.entry(*id).or_default().warn = Some(*on);
    }
    for (id, on) in timer {
        casts.entry(*id).or_default().timer = Some(*on);
    }
    let made = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    CastMapping { source: Some(serde_json::json!({ "made_by": "Glass Cannon's boss casts window", "version": env!("CARGO_PKG_VERSION"), "unix_time": made })), casts }
}

/// Your mapping as it is now (your names and choices).
fn your_mapping(app: &AppState) -> CastMapping {
    let (warn, timer) = {
        let s = lock(&app.settings);
        (s.boss_skill_alerts.clone(), s.boss_skill_timers.clone())
    };
    mapping(&lock(&app.data), &warn, &timer)
}

/// Saves a mapping to a file in `dir`, named `stem` and the time; the file.
fn save_mapping(dir: &Path, stem: &str, m: &CastMapping) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("couldn't make {}: {e}", dir.display()))?;
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let path = dir.join(format!("{stem}-{secs}.json"));
    let json = serde_json::to_vec_pretty(m).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("couldn't save {}: {e}", path.display()))?;
    Ok(path)
}

/// Saves your boss cast mapping to a file in the `exports` folder beside the app (as
/// recordings go to `captures`), named for the time, and shows it in Explorer; its path.
#[tauri::command]
pub fn export_boss_casts(app: State<'_, Arc<AppState>>) -> Result<String, String> {
    let m = your_mapping(&app);
    if m.casts.is_empty() {
        return Err("nothing to export yet: name a cast, or set one to warn or not".into());
    }
    let path = save_mapping(&app.exe_dir.join("exports"), "glass-cannon-boss-casts", &m)?;
    let _ = std::process::Command::new("explorer").arg(format!("/select,{}", path.display())).spawn();
    Ok(path.display().to_string())
}

/// What a reset took off, and the copy of it saved first.
#[derive(Debug, Serialize, PartialEq)]
pub struct ResetDone {
    pub names: usize,
    pub warns: usize,
    pub timers: usize,
    pub saved: String,
}

/// Puts every boss cast back to the defaults: your names for them and your warning and
/// timer choices go (the app's defaults and the general rule decide again). Your mapping
/// is saved to the `exports` folder first, as Export would, so Import brings it back.
/// The sounds you gave casts aren't part of a mapping: they stay.
#[tauri::command]
pub fn reset_boss_casts(app: State<'_, Arc<AppState>>) -> Result<ResetDone, String> {
    let m = your_mapping(&app);
    if m.casts.is_empty() {
        return Err("nothing to reset: no cast is named or set".into());
    }
    let saved = save_mapping(&app.exe_dir.join("exports"), "glass-cannon-boss-casts-before-reset", &m)?;
    let names = lock(&app.data).clear_boss_skill_renames().map_err(|e| format!("{e:#}"))?;
    let mut s = lock(&app.settings);
    let (warns, timers) = (s.boss_skill_alerts.len(), s.boss_skill_timers.len());
    s.boss_skill_alerts.clear();
    s.boss_skill_timers.clear();
    s.save(&app.config_dir);
    Ok(ResetDone { names, warns, timers, saved: saved.display().to_string() })
}

/// What an import changed.
#[derive(Debug, Serialize, PartialEq)]
pub struct Imported {
    pub names: usize,
    pub warns: usize,
    pub timers: usize,
}

/// Takes in a boss cast mapping (a file's text): its names and choices go over yours.
#[tauri::command]
pub fn import_boss_casts(app: State<'_, Arc<AppState>>, json: String) -> Result<Imported, String> {
    let m: CastMapping = serde_json::from_str(&json).map_err(|_| "that isn't a boss cast mapping (a file exported from this page)".to_string())?;
    // Boss and mob skills only (players' skills are 11xxxxxx and up).
    let casts: Vec<(u32, CastChoice)> = m.casts.into_iter().filter(|(id, _)| *id < 10_000_000).collect();
    if casts.is_empty() {
        return Err("no boss casts in that file".into());
    }
    let names: BTreeMap<u32, String> = casts.iter().filter_map(|(id, c)| Some((*id, c.name.clone()?))).collect();
    let named = if names.is_empty() { 0 } else { lock(&app.data).rename_skills(&names).map_err(|e| format!("{e:#}"))? };
    let mut s = lock(&app.settings);
    let (mut warns, mut timers) = (0, 0);
    for (id, c) in &casts {
        if let Some(on) = c.warn {
            s.boss_skill_alerts.insert(*id, on);
            warns += 1;
        }
        if let Some(on) = c.timer {
            s.boss_skill_timers.insert(*id, on);
            timers += 1;
        }
    }
    s.save(&app.config_dir);
    Ok(Imported { names: named, warns, timers })
}

#[tauri::command]
pub fn boss_casts_setup(app: State<'_, Arc<AppState>>) -> BossCastsView {
    let (warn, timer, mut sound, setup, volume) = {
        let s = lock(&app.settings);
        (s.boss_skill_alerts.clone(), s.boss_skill_timers.clone(), s.boss_skill_sounds.clone(), crate::sounds::setup(&s), crate::sounds::loudness(&s, "boss-warnings"))
    };
    // A sound whose file is gone (deleted from the folder by hand) shows as none of its own.
    let sounds = crate::sounds::sound_files(&app.config_dir);
    sound.retain(|_, choice| crate::sounds::is_cast_sound(&app.config_dir, choice));
    let default_sound = setup.alerts.get("boss").cloned().unwrap_or_else(|| crate::sounds::CHIME.into());
    BossCastsView { sounds, alert_sound: setup.sounds("boss"), default_sound, volume, ..view(&lock(&app.data), &lock(&app.boss_casts), &warn, &timer, &sound) }
}

/// Sets a boss skill for the boss timers: always (true), never (false), or as its warning
/// goes (None).
#[tauri::command]
pub fn set_boss_skill_timer(app: State<'_, Arc<AppState>>, skill: u32, timer: Option<bool>) {
    let mut s = lock(&app.settings);
    match timer {
        Some(on) => s.boss_skill_timers.insert(skill, on),
        None => s.boss_skill_timers.remove(&skill),
    };
    s.save(&app.config_dir);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn bosses_by_content_dungeon_and_name_with_their_casts() {
        let dir = std::env::temp_dir().join(format!("gc-bosscasts-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("skills.json"), r#"{ "skills": { "1803010": { "name": "Ludra's Trial" }, "1803200": { "name": "Attack" } } }"#).unwrap();
        fs::write(
            dir.join("npcs.json"),
            r#"{ "npcs": { "2301014": { "name": "Eternal Ludra", "boss": true }, "2311014": { "name": "Eternal Ludra", "boss": true }, "2301006": { "name": "Rahu", "boss": true }, "2300100": { "name": "A Mob" } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join("dungeons.json"),
            r#"{ "dungeons": { "ReforgedAbyss": { "name": "Abyssal Forge: Ludra", "type": "Sanctuary" } },
                 "mobs": { "2301014": { "dungeon": "ReforgedAbyss", "mode": "Conquest" }, "2311014": { "dungeon": "ReforgedAbyss", "mode": "Exploration" },
                           "2301006": { "dungeon": "ReforgedAbyss", "mode": "Conquest" }, "2300100": { "dungeon": "ReforgedAbyss", "mode": "Conquest" } } }"#,
        )
        .unwrap();
        let data = GameData::load_for_tests(dir.clone());
        let mut book = BossCastBook::load(&dir, &crate::store::History::load(&dir));
        let seen = |cast_ms, lands_ms| SeenCast { cast_ms, lands_ms, seen: 1, fights: 1, last_ms: 5 };
        // Ludra in two modes: her casts together.
        book.bosses.insert(2_301_014, [(1_803_010, seen(4000, 0))].into());
        book.bosses.insert(2_311_014, [(1_803_200, seen(1000, 0)), (1_803_010, seen(3000, 1200))].into());
        let v = view(&data, &book, &[(1_803_200, false)].into(), &[(1_803_010, true)].into(), &[(1_803_010, "horn.wav".to_string())].into());
        assert_eq!(v.kinds.len(), 1);
        let place = &v.kinds[0].places[0];
        assert_eq!((v.kinds[0].kind.as_str(), place.name.as_str()), ("Sanctuary", "Abyssal Forge: Ludra"));
        // Bosses only (not "A Mob"), by name.
        assert_eq!(place.bosses.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(), ["Eternal Ludra", "Rahu"]);
        let ludra = &place.bosses[0];
        assert_eq!((ludra.types.clone(), ludra.modes.clone()), (vec![2_301_014, 2_311_014], vec!["Conquest".to_string(), "Exploration".to_string()]));
        let trial = &ludra.casts[0];
        assert_eq!((trial.skill, trial.name.as_deref(), trial.cast_ms, trial.lands_ms, trial.seen), (1_803_010, Some("Ludra's Trial"), 4000, 1200, 2));
        assert_eq!((trial.warn, trial.timer, trial.auto_warn), (None, Some(true), true));
        assert_eq!(trial.sound.as_deref(), Some("horn.wav"));
        // A short cast the game calls "Attack": no name, auto quiet, your "never" kept.
        let attack = &ludra.casts[1];
        assert_eq!((attack.name.as_deref(), attack.warn, attack.auto_warn, attack.sound.as_deref()), (None, Some(false), false, None));
        // Rahu, never fought: listed with no casts.
        assert!(place.bosses[1].casts.is_empty());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_raids_hard_mode_stands_with_its_normal_one() {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-bosscasts-hard-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        // The shipped data: a cast seen in hard mode is under the raid, not "Elsewhere".
        let data = GameData::load_for_tests(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata").into());
        let mut book = BossCastBook::load(&dir, &crate::store::History::load(&dir));
        let seen = SeenCast { cast_ms: 1500, lands_ms: 0, seen: 1, fights: 1, last_ms: 5 };
        book.bosses.insert(2_300_290, [(1_803_110, seen)].into());
        let none = BTreeMap::new();
        let v = view(&data, &book, &none, &none, &BTreeMap::new());
        let places: Vec<&PlaceSetup> = v.kinds.iter().flat_map(|k| &k.places).filter(|p| p.bosses.iter().any(|b| b.types.contains(&2_300_290))).collect();
        assert_eq!(places.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["Abyssal Forge: Ludra"]);
        let ludra = places[0].bosses.iter().find(|b| b.name == "Eternal Ludra").unwrap();
        assert!(ludra.types.contains(&2_301_014));
        assert!(["Conquest", "Conquest [Hard]"].iter().all(|m| ludra.modes.iter().any(|x| x == m)), "{:?}", ludra.modes);
        assert_eq!(ludra.casts.iter().map(|c| (c.skill, c.auto_warn)).collect::<Vec<_>>(), [(1_803_110, true)]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_timer_on_auto_goes_by_the_bosss_script() {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-bosscasts-script-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("skills.json"), r#"{ "skills": { "1990010": { "name": "Attack" } } }"#).unwrap();
        fs::write(
            dir.join("npcs.json"),
            r#"{ "npcs": { "2990001": { "name": "Made-up Boss", "boss": true }, "2990002": { "name": "Made-up Boss", "boss": true }, "2990003": { "name": "Another", "boss": true } } }"#,
        )
        .unwrap();
        fs::write(
            dir.join("dungeons.json"),
            r#"{ "dungeons": { "Mill": { "name": "Made-up Mill", "type": "Expedition" } },
                 "mobs": { "2990001": { "dungeon": "Mill", "mode": "Low" }, "2990002": { "dungeon": "Mill", "mode": "High" }, "2990003": { "dungeon": "Mill", "mode": "Low" } } }"#,
        )
        .unwrap();
        fs::write(dir.join("boss-cast-defaults.json"), r#"{ "casts": { "1990050": { "timer": false }, "1990060": { "warn": false } } }"#).unwrap();
        fs::write(
            dir.join("boss-scripts.json"),
            r#"{ "bosses": [ { "boss": "Made-up Boss", "modes": [{ "type": 2990001 }, { "type": 2990002 }], "casts": [
                { "skills": [1990010, 1990011], "nth": 1, "at_hp": 80 }, { "skills": [1990020], "at_hp": 60, "off": true },
                { "skills": [1990030], "at_hp": 50, "off": true }, { "skills": [1990030], "again": { "s": 30, "pick": "any" } },
                { "skills": [1990040], "at_hp": 15, "types": [2990002] }, { "skills": [1990050], "at_hp": 10 }, { "skills": [1990060], "at_hp": 5 } ] } ] }"#,
        )
        .unwrap();
        let data = GameData::load_for_tests(dir.clone());
        let mut book = BossCastBook::load(&dir, &crate::store::History::load(&dir));
        let seen = |cast_ms| SeenCast { cast_ms, lands_ms: 0, seen: 1, fights: 1, last_ms: 5 };
        // Short casts and long ones: the rule alone would have only the long ones on.
        let casts: BTreeMap<u32, SeenCast> = [(1_990_010, 500), (1_990_011, 500), (1_990_020, 4000), (1_990_030, 500), (1_990_040, 500), (1_990_050, 500), (1_990_060, 500), (1_990_070, 500), (1_990_080, 4000)]
            .map(|(skill, ms)| (skill, seen(ms)))
            .into();
        book.bosses.insert(2_990_001, casts.clone().into_iter().collect());
        book.bosses.insert(2_990_003, casts.into_iter().collect());
        let autos = |warn: &BTreeMap<u32, bool>, boss: &str| -> BTreeMap<u32, bool> {
            let v = view(&data, &book, warn, &BTreeMap::new(), &BTreeMap::new());
            let b = v.kinds.iter().flat_map(|k| &k.places).flat_map(|p| &p.bosses).find(|b| b.name == boss).unwrap();
            b.casts.iter().map(|c| (c.skill, c.auto_timer)).collect()
        };
        let auto = autos(&BTreeMap::new(), "Made-up Boss");
        // In the script: on, either of two IDs, and one only its other mode casts.
        assert!(auto[&1_990_010] && auto[&1_990_011] && auto[&1_990_040]);
        // Kept off there: off, though it's long; on when another entry has it.
        assert!(!auto[&1_990_020] && auto[&1_990_030]);
        // The app's own default comes first; its default for the warning doesn't.
        assert!(!auto[&1_990_050] && auto[&1_990_060]);
        // Not in it: none, however long it is (bosstimers.rs has no row for it), unless it's marked to warn.
        assert!(!auto[&1_990_070] && !auto[&1_990_080]);
        // Your warning off takes the timer off; on, it doesn't bring one the script keeps off.
        // One not in it has a timer as you mark it to warn.
        let auto = autos(&[(1_990_010, false), (1_990_020, true), (1_990_070, true), (1_990_080, false)].into(), "Made-up Boss");
        assert_eq!([1_990_010, 1_990_011, 1_990_020, 1_990_070, 1_990_080].map(|s| auto[&s]), [false, true, false, true, false]);
        // A boss without a script: the rule, for the same casts.
        let auto = autos(&BTreeMap::new(), "Another");
        assert_eq!(auto.iter().filter(|(_, on)| **on).map(|(s, _)| *s).collect::<Vec<_>>(), [1_990_020, 1_990_080]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_apps_mapping_names_and_sets_casts_and_yours_wins() {
        let dir = std::env::temp_dir().join(format!("gc-castmap-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("skills.json"), r#"{ "skills": { "1803200": { "name": "Attack" }, "1803010": { "name": "Ludra's Trial" } } }"#).unwrap();
        fs::write(dir.join("npcs.json"), r#"{ "npcs": { "2301014": { "name": "Eternal Ludra", "boss": true } } }"#).unwrap();
        fs::write(
            dir.join("boss-cast-defaults.json"),
            r#"{ "casts": { "1803200": { "name": "tail swipe", "warn": true }, "1803010": { "timer": false }, "1803300": { "name": "bad\nname" } } }"#,
        )
        .unwrap();
        let data = GameData::load_for_tests(dir.clone());
        // Its name over the game's "Attack"; one that won't do left out.
        assert_eq!(data.boss_skill_name(1_803_200).as_deref(), Some("tail swipe"));
        assert_eq!(data.boss_skill_name(1_803_300), None);
        assert_eq!(data.default_cast_warns(), [(1_803_200, true)].into());
        assert_eq!(data.default_cast_timers(), [(1_803_010, false)].into());
        let mut book = BossCastBook::load(&dir, &crate::store::History::load(&dir));
        let seen = |cast_ms| SeenCast { cast_ms, lands_ms: 0, seen: 1, fights: 1, last_ms: 0 };
        book.bosses.insert(2_301_014, [(1_803_200, seen(1000)), (1_803_010, seen(4000))].into());
        // Auto is the app's choice where it has one; yours over it.
        let v = view(&data, &book, &BTreeMap::new(), &[(1_803_010, true)].into(), &BTreeMap::new());
        let casts = &v.kinds[0].places[0].bosses[0].casts;
        let swipe = casts.iter().find(|c| c.skill == 1_803_200).unwrap();
        assert_eq!((swipe.auto_warn, swipe.auto_timer, swipe.renamed), (true, true, false));
        let trial = casts.iter().find(|c| c.skill == 1_803_010).unwrap();
        assert_eq!((trial.auto_timer, trial.timer), (false, Some(true)));
        // Your mapping: your names and choices only.
        let m = mapping(&data, &[(1_803_200, false)].into(), &BTreeMap::new());
        assert_eq!(m.casts.keys().copied().collect::<Vec<_>>(), [1_803_200]);
        assert_eq!(m.casts[&1_803_200], CastChoice { name: None, warn: Some(false), timer: None });
        // Saved to a file that reads back as the same mapping (a reset's copy, an export).
        let path = save_mapping(&dir.join("exports"), "before-reset", &m).unwrap();
        assert!(path.file_name().unwrap().to_string_lossy().starts_with("before-reset-"));
        let back: CastMapping = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(back.casts, m.casts);
        fs::remove_dir_all(dir).ok();
    }
}
