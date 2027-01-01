//! Sounds: what each alert plays. The app has a chime of its own for each (a boss warning,
//! the boss turning to you, a hidden cube, a world timer); any of them can play one of the
//! app's built-in sounds ([`BUILT_IN`]) or a sound file of yours in its place, or nothing.
//! So can a boss cast's warning (the boss casts window), an action bar (a skill ready again,
//! an effect coming on you, about to end or ending), the vitals arcs' Rage alert, the status
//! effects (a crowd control on you), the scrolling combat text (each kind of hit, and a big
//! one of each), the market pins widget's price alerts and the death popup.
//!
//! The built-in sounds are in the program itself (`data/sounds`; whose they are is in
//! THIRD_PARTY.md): everyone has them, so a setup taken in from someone else keeps them.
//!
//! A sound file you pick (settings → sound) is copied to the `sounds` folder beside the
//! settings under a cleaned-up name, and anything that sounds can use it. The files are
//! yours alone: no export carries them. All of it is under one switch (alert sound) and the
//! main volume. Each widget that sounds has a volume of its own too, a share of that one
//! ([`volume_widgets`]: in settings → alerts, all together, and in the widget's own settings),
//! and can be turned off by itself in its own settings beside it on the overlay, where its own
//! sounds are chosen. The shugo companion has such a volume too ([`volume_ids`]), though it's no
//! widget; what it plays is the page's own.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::store::Settings;
use crate::{lock, AppState};

/// A sound choice that plays nothing, and one that plays the app's chime; any other is a
/// built-in sound's ([`BUILT_IN`]) or one of your sound files, by name.
pub const NONE: &str = "none";
pub const CHIME: &str = "chime";
/// The alerts with a sound to choose: a boss warning (a cast with none of its own), the
/// boss turning to you, a hidden cube, and a world timer's alert. Each plays its chime
/// unless set otherwise.
pub const ALERTS: [&str; 4] = ["boss", "on_you", "cube", "timer"];
/// The widgets with alerts of their own, and which: each can be turned off by itself.
/// (An action bar's sounds are its own setup's: `actionbar::BarSounds`.)
pub const SOUND_WIDGETS: [(&str, &[&str]); 3] = [("boss-warnings", &["boss", "on_you"]), ("cubes", &["cube"]), ("timers", &["timer"])];
/// The main volume, in percent of full.
pub const VOLUMES: RangeInclusive<u16> = 5..=100;
/// A widget's own volume, in percent of the main one: 0 is muted (nothing's played at all),
/// 100 what it is until set. It goes in steps.
pub const WIDGET_VOLUMES: RangeInclusive<u16> = 0..=100;
pub const VOLUME_STEP: u16 = 5;
/// The widgets with a volume that aren't in [`SOUND_WIDGETS`], an action bar or a combat text.
const OTHER_VOLUMES: [&str; 4] = ["vitals", "status-effects", "death-popup", crate::marketpins::WIDGET];

/// Every widget that sounds, by its name on the overlay: each has a volume of its own. (An
/// action bar's is its number's, whatever class you're on; the boss warnings' is every boss
/// cast's sound's too, and the market pins' the Market page's own alerts'.)
pub fn volume_widgets() -> impl Iterator<Item = String> {
    let alerts = SOUND_WIDGETS.iter().map(|(widget, _)| widget.to_string());
    let texts = crate::combattext::AREAS.iter().map(|area| crate::combattext::widget_of(area));
    let bars = (1..=crate::actionbar::BARS).map(crate::actionbar::widget_of);
    alerts.chain(texts).chain(bars).chain(OTHER_VOLUMES.map(String::from))
}

/// Everything with a volume of its own: those widgets, and the shugo companion, which isn't
/// one (it lives in the launcher as well).
pub fn volume_ids() -> impl Iterator<Item = String> {
    volume_widgets().chain([crate::companion::VOLUME.to_string()])
}

/// The main volume, whatever the settings file has.
fn main_volume(s: &Settings) -> u16 {
    s.sound_volume.clamp(*VOLUMES.start(), *VOLUMES.end())
}

/// How loud a widget's sounds play, in percent of full: its share of the main volume (0:
/// it's muted, or as good as).
pub fn loudness(s: &Settings, widget: &str) -> u16 {
    (main_volume(s) * s.volume_of(widget) + 50) / 100
}

/// The sound files taken in: what the overlay's browser decodes.
const SOUND_TYPES: [&str; 5] = ["wav", "mp3", "ogg", "flac", "m4a"];
/// The largest sound file taken in (an alert's sound is a second or two).
const MAX_SOUND_BYTES: usize = 2 * 1024 * 1024;
const MAX_SOUND_NAME: usize = 60;

/// A sound the app comes with.
pub struct BuiltIn {
    /// Its choice, as the settings keep it: no file of yours can have it as its name (a
    /// kept name has no colon, see [`sound_name`]).
    pub id: &'static str,
    /// As the lists show it.
    pub name: &'static str,
    /// The file (Ogg Vorbis).
    bytes: &'static [u8],
}

macro_rules! built_in {
    ($($file:literal $name:literal,)*) => {
        [$(BuiltIn { id: concat!("builtin:", $file), name: $name, bytes: include_bytes!(concat!("../data/sounds/", $file, ".ogg")) },)*]
    };
}

/// The built-in sounds, in the order the lists have them. (A file's name here is in people's
/// settings: it stays.)
pub static BUILT_IN: [BuiltIn; 22] = built_in![
    "sound-01" "sound 1",
    "sound-02" "sound 2",
    "sound-03" "sound 3",
    "sound-04" "sound 4",
    "sound-05" "sound 5",
    "sound-06" "sound 6",
    "sound-07" "sound 7",
    "sound-08" "sound 8",
    "sound-09" "sound 9",
    "sound-10" "sound 10",
    "sound-11" "sound 11",
    "sound-12" "sound 12",
    "sound-13" "sound 13",
    "sound-14" "sound 14",
    "sound-15" "sound 15",
    "sound-16" "sound 16",
    "sound-17" "sound 17",
    "sound-18" "sound 18",
    "sound-19" "sound 19",
    "sound-20" "sound 20",
    "sound-21" "sound 21",
    "sound-22" "sound 22",
];

/// The built-in sound a choice is, if it's one.
pub fn built_in(choice: &str) -> Option<&'static BuiltIn> {
    BUILT_IN.iter().find(|b| b.id == choice)
}

/// A built-in sound as a window's list takes it: its choice and its name.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BuiltInName {
    pub id: &'static str,
    pub name: &'static str,
}

pub fn built_in_names() -> Vec<BuiltInName> {
    BUILT_IN.iter().map(|b| BuiltInName { id: b.id, name: b.name }).collect()
}

fn sounds_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("sounds")
}

/// A sound file's name as it's kept: the file's own name with nothing a path could be made
/// of (letters, digits, spaces, `-`, `_`, `(`, `)` and one `.` before its type), its type
/// one of [`SOUND_TYPES`]. None when nothing is left of it, or it isn't a sound file.
fn sound_name(name: &str) -> Option<String> {
    let file = name.rsplit(['/', '\\']).next()?;
    let (stem, ext) = file.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    if !SOUND_TYPES.contains(&ext.as_str()) {
        return None;
    }
    let stem: String = stem.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '(' | ')')).collect();
    let stem: String = stem.trim().chars().take(MAX_SOUND_NAME).collect();
    let stem = stem.trim_end();
    (!stem.is_empty()).then(|| format!("{stem}.{ext}"))
}

/// Whether `choice` reads as a sound choice: nothing, the chime, a built-in sound, or a
/// sound file's name as kept (whether the file is there is another matter: one that's gone
/// plays the chime).
pub fn is_choice(choice: &str) -> bool {
    choice == NONE || choice == CHIME || built_in(choice).is_some() || sound_name(choice).as_deref() == Some(choice)
}

/// Whether `choice` is a sound there is to play: a built-in one, or a kept file.
pub fn is_sound(config_dir: &Path, choice: &str) -> bool {
    built_in(choice).is_some() || sound_path(config_dir, choice).is_some()
}

/// Whether `choice` is a sound a boss cast can have for its own: the chime (whatever the
/// boss warnings play), or a sound there is.
pub fn is_cast_sound(config_dir: &Path, choice: &str) -> bool {
    choice == CHIME || is_sound(config_dir, choice)
}

/// The sound files in the folder, by name.
pub fn sound_files(config_dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(sounds_dir(config_dir))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| sound_name(n).as_deref() == Some(n.as_str()))
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    names
}

/// Keeps a sound file's bytes in the sounds folder under `name` (cleaned up); the name it
/// has there. The same file again is the one already kept; another file of that name gets
/// a number after it, so a sound something already uses never changes under it.
fn keep_sound(config_dir: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    let clean = sound_name(name).ok_or_else(|| format!("not a sound file this can play ({})", SOUND_TYPES.join(", ")))?;
    if bytes.is_empty() {
        return Err("that file is empty".into());
    }
    if bytes.len() > MAX_SOUND_BYTES {
        return Err(format!("that file is too big: {} MB at most", MAX_SOUND_BYTES / 1024 / 1024));
    }
    let dir = sounds_dir(config_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("couldn't make {}: {e}", dir.display()))?;
    let (stem, ext) = clean.rsplit_once('.').expect("a sound's name has its type");
    for n in 1..100 {
        let name = if n == 1 { clean.clone() } else { format!("{stem} {n}.{ext}") };
        let path = dir.join(&name);
        match std::fs::read(&path) {
            Ok(kept) if kept == bytes => return Ok(name),
            Ok(_) => continue,
            Err(_) => {
                std::fs::write(&path, bytes).map_err(|e| format!("couldn't save {}: {e}", path.display()))?;
                return Ok(name);
            }
        }
    }
    Err("too many sounds of that name".into())
}

/// A kept sound's file, when `name` is one (a name as [`sound_name`] gives it: nothing
/// that leads out of the folder).
pub fn sound_path(config_dir: &Path, name: &str) -> Option<PathBuf> {
    (sound_name(name).as_deref() == Some(name)).then(|| sounds_dir(config_dir).join(name)).filter(|p| p.is_file())
}

/// A choice that can be saved: nothing, the chime, a built-in sound, or a sound file that's
/// there.
pub fn check_choice(config_dir: &Path, choice: &str) -> Result<(), String> {
    if choice == NONE || choice == CHIME || is_sound(config_dir, choice) {
        Ok(())
    } else {
        Err("no such sound".into())
    }
}

/// Every sound choice in the settings that isn't nothing or a chime: the alerts', the boss
/// casts', every class's action bars', the vitals arcs' Rage alert's, the status effects'
/// (a crowd control on you), every combat text area's for its kinds of hit and its big hits'
/// rules, the market pins widget's and the death popup's.
fn sound_choices(s: &Settings) -> impl Iterator<Item = &String> {
    let bars = s.bars.values().flat_map(|bars| bars.values()).flat_map(|b| [&b.sounds.ready, &b.sounds.gained, &b.sounds.ending, &b.sounds.ended]);
    s.sounds
        .values()
        .chain(s.boss_skill_sounds.values())
        .chain(bars)
        .chain(s.combat_text.values().flat_map(|area| area.sounds()))
        .chain([&s.vitals.rage_sound, &s.status_effects.sound, &s.market_pins_look.sound_choice, &s.death_popup.sound_choice])
        .filter(|c| *c != NONE && *c != CHIME)
}

/// Those that name one of your files.
fn file_choices(s: &Settings) -> impl Iterator<Item = &String> {
    sound_choices(s).filter(|c| built_in(c).is_none())
}

/// How many things play each sound file.
fn uses(s: &Settings) -> BTreeMap<String, u32> {
    let mut n = BTreeMap::new();
    for name in file_choices(s) {
        *n.entry(name.clone()).or_default() += 1;
    }
    n
}

/// Takes a sound file out of every choice: an alert plays its chime again, a boss cast
/// its warning's sound, and an action bar, the Rage alert, the status effects and the
/// combat text nothing. Whether anything used it.
fn forget(s: &mut Settings, name: &str) -> bool {
    let before = uses(s).get(name).copied().unwrap_or(0);
    s.sounds.retain(|_, c| c != name);
    s.boss_skill_sounds.retain(|_, c| c != name);
    for bar in s.bars.values_mut().flat_map(|bars| bars.values_mut()) {
        for c in [&mut bar.sounds.ready, &mut bar.sounds.gained, &mut bar.sounds.ending, &mut bar.sounds.ended] {
            if c == name {
                *c = NONE.into();
            }
        }
    }
    let areas = s.combat_text.values_mut().flat_map(|area| area.sounds_mut());
    for c in areas.chain([&mut s.vitals.rage_sound, &mut s.status_effects.sound]) {
        if c == name {
            *c = NONE.into();
        }
    }
    // The market pins widget's alert and the death popup have a switch of their own: they
    // play the chime again.
    for c in [&mut s.market_pins_look.sound_choice, &mut s.death_popup.sound_choice] {
        if c == name {
            *c = CHIME.into();
        }
    }
    before > 0
}

/// What a deleted sound file was used by (see [`forget_deleted`]).
#[derive(Debug, Default, PartialEq)]
struct Forgotten {
    /// Anything at all.
    used: bool,
    /// The vitals arcs' setup as it is now, when its Rage alert did.
    vitals: Option<crate::vitals::VitalsSetup>,
    /// The status effects', when theirs did.
    status: Option<crate::statuseffects::StatusSetup>,
    /// Each combat text area's that did.
    combat_text: Vec<crate::combattext::AreaView>,
}

/// Forgets a deleted sound file (see [`forget`]): whether anything used it, and the setups
/// of the vitals arcs, the status effects and the combat text areas that did. Those widgets
/// read their setup as they start and when told, not on every poll as the action bars do
/// theirs: untold, they would go on asking for the deleted file, and the chime would play in
/// its place.
fn forget_deleted(s: &mut Settings, name: &str) -> Forgotten {
    let (rage, status) = (s.vitals.rage_sound == name, s.status_effects.sound == name);
    let areas: Vec<String> = s.combat_text.iter().filter(|(_, a)| a.sounds().into_iter().any(|c| c == name)).map(|(area, _)| area.clone()).collect();
    Forgotten {
        used: forget(s, name),
        vitals: rage.then(|| s.vitals.clone()),
        status: status.then(|| s.status_effects.clone()),
        combat_text: areas.into_iter().map(|area| crate::combattext::AreaView { setup: s.combat_text[&area].clone(), area }).collect(),
    }
}

/// Takes out every choice of a sound file that isn't in the folder (a setup taken in from
/// someone else names theirs). Whether any was.
pub fn drop_missing(s: &mut Settings, config_dir: &Path) -> bool {
    let kept = sound_files(config_dir);
    let gone: Vec<String> = uses(s).into_keys().filter(|name| !kept.contains(name)).collect();
    for name in &gone {
        forget(s, name);
    }
    !gone.is_empty()
}

/// What the overlay needs to sound the alerts.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct SoundSetup {
    /// Alerts sound at all (settings → alert sound).
    pub on: bool,
    /// The main volume, in percent.
    pub volume: u16,
    /// The widgets' own volumes and the companion's, in percent of that one: only those that
    /// aren't at 100.
    pub volumes: BTreeMap<String, u16>,
    /// The alerts set to something other than their chime ([`ALERTS`]).
    pub alerts: BTreeMap<String, String>,
    /// The boss casts with a sound of their own.
    pub casts: BTreeMap<u32, String>,
    /// The alerts whose widget's sound is off.
    pub muted: Vec<String>,
    /// Every sound in use, built-in or a file of yours, to have ready before it's needed.
    pub files: Vec<String>,
}

impl SoundSetup {
    /// Whether an alert sounds: the alert sound on, and its widget's own.
    pub fn sounds(&self, alert: &str) -> bool {
        self.on && !self.muted.iter().any(|m| m == alert)
    }
}

pub fn setup(s: &Settings) -> SoundSetup {
    SoundSetup {
        on: s.alert_sound,
        volume: main_volume(s),
        volumes: s.sound_volumes.clone(),
        alerts: s.sounds.iter().filter(|(k, _)| ALERTS.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect(),
        casts: s.boss_skill_sounds.clone(),
        muted: SOUND_WIDGETS.iter().filter(|(widget, _)| s.sounds_off.contains(*widget)).flat_map(|(_, alerts)| alerts.iter().map(|a| a.to_string())).collect(),
        files: sound_choices(s).collect::<BTreeSet<_>>().into_iter().cloned().collect(),
    }
}

/// One of your sound files, and how many things play it.
#[derive(Debug, Serialize, PartialEq)]
pub struct SoundFile {
    pub name: String,
    pub uses: u32,
}

/// The settings window's sound section.
#[derive(Debug, Serialize, PartialEq)]
pub struct SoundsView {
    pub on: bool,
    /// The main volume, and the widgets' own that aren't at 100 (as [`SoundSetup`] has them).
    pub volume: u16,
    pub volumes: BTreeMap<String, u16>,
    pub alerts: BTreeMap<String, String>,
    /// The widgets whose own sounds are off.
    pub off: Vec<String>,
    /// The sounds the app comes with, as every list offers them.
    pub built_in: Vec<BuiltInName>,
    /// Yours.
    pub files: Vec<SoundFile>,
}

#[tauri::command]
pub fn sounds(app: State<'_, Arc<AppState>>) -> SoundsView {
    let s = lock(&app.settings);
    let used = uses(&s);
    let setup = setup(&s);
    SoundsView {
        on: setup.on,
        volume: setup.volume,
        volumes: setup.volumes,
        alerts: setup.alerts,
        off: SOUND_WIDGETS.iter().map(|(widget, _)| widget.to_string()).filter(|w| s.sounds_off.contains(w)).collect(),
        built_in: built_in_names(),
        files: sound_files(&app.config_dir).into_iter().map(|name| SoundFile { uses: used.get(&name).copied().unwrap_or(0), name }).collect(),
    }
}

/// Takes in a sound file you picked (its name and bytes): kept in the sounds folder, for
/// anything that sounds to use. Its name there.
#[tauri::command]
pub fn add_sound(handle: AppHandle, app: State<'_, Arc<AppState>>, name: String, bytes: Vec<u8>) -> Result<String, String> {
    let kept = keep_sound(&app.config_dir, &name, &bytes)?;
    let _ = handle.emit("sounds-changed", ());
    Ok(kept)
}

/// Deletes a sound you added; what used it goes back to its chime (an action bar, the
/// combat text: to nothing; see [`forget`]).
#[tauri::command]
pub fn delete_sound(handle: AppHandle, app: State<'_, Arc<AppState>>, name: String) -> Result<(), String> {
    let path = sound_path(&app.config_dir, &name).ok_or("no such sound")?;
    std::fs::remove_file(&path).map_err(|e| format!("couldn't delete {}: {e}", path.display()))?;
    let mut s = lock(&app.settings);
    let forgotten = forget_deleted(&mut s, &name);
    if forgotten.used {
        s.save(&app.config_dir);
    }
    drop(s);
    let _ = handle.emit("sounds-changed", ());
    if let Some(vitals) = forgotten.vitals {
        let _ = handle.emit("vitals-setup", &vitals);
    }
    if let Some(status) = forgotten.status {
        let _ = handle.emit("status-effects-setup", &status);
    }
    for area in &forgotten.combat_text {
        let _ = handle.emit("combat-text-setup", area);
    }
    Ok(())
}

/// A sound's bytes: a built-in one's, or a kept file's.
fn bytes_of(config_dir: &Path, choice: &str) -> Result<Vec<u8>, String> {
    if let Some(b) = built_in(choice) {
        return Ok(b.bytes.to_vec());
    }
    let path = sound_path(config_dir, choice).ok_or("no such sound")?;
    std::fs::read(&path).map_err(|e| format!("couldn't read {}: {e}", path.display()))
}

/// A sound's bytes, to play (the overlay, and a window's ▶).
#[tauri::command]
pub fn sound_bytes(app: State<'_, Arc<AppState>>, name: String) -> Result<tauri::ipc::Response, String> {
    bytes_of(&app.config_dir, &name).map(tauri::ipc::Response::new)
}

/// Sets what an alert plays: nothing, its chime, a built-in sound, or one of yours.
#[tauri::command]
pub fn set_sound_choice(handle: AppHandle, app: State<'_, Arc<AppState>>, alert: String, sound: String) -> Result<(), String> {
    if !ALERTS.contains(&alert.as_str()) {
        return Err(format!("no alert called {alert}"));
    }
    check_choice(&app.config_dir, &sound)?;
    let mut s = lock(&app.settings);
    if sound == CHIME {
        s.sounds.remove(&alert);
    } else {
        s.sounds.insert(alert, sound);
    }
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("sounds-changed", ());
    Ok(())
}

/// Turns a widget's own sounds on or off (the alert sound itself stays as it is).
#[tauri::command]
pub fn set_widget_sound(handle: AppHandle, app: State<'_, Arc<AppState>>, widget: String, on: bool) -> Result<(), String> {
    if !SOUND_WIDGETS.iter().any(|(w, _)| *w == widget) {
        return Err(format!("{widget} has no sound of its own"));
    }
    let mut s = lock(&app.settings);
    if on {
        s.sounds_off.remove(&widget);
    } else {
        s.sounds_off.insert(widget);
    }
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("sounds-changed", ());
    // The world timers' pages say whether their alerts chime.
    let _ = handle.emit("timer-settings", ());
    Ok(())
}

/// Sets the main volume, in percent.
#[tauri::command]
pub fn set_sound_volume(handle: AppHandle, app: State<'_, Arc<AppState>>, volume: u16) {
    let mut s = lock(&app.settings);
    s.sound_volume = volume.clamp(*VOLUMES.start(), *VOLUMES.end());
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("sounds-changed", ());
}

/// Sets how loud a widget's sounds are, or the companion's ([`volume_ids`]), in percent of the
/// main volume. One at a time, so that the launcher and the overlay, both there to change them, can't undo
/// each other's.
#[tauri::command]
pub fn set_widget_volume(handle: AppHandle, app: State<'_, Arc<AppState>>, widget: String, volume: i64) -> Result<(), String> {
    let mut s = lock(&app.settings);
    s.set_volume(&widget, volume)?;
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("sounds-changed", ());
    Ok(())
}

/// Sets a boss cast's warning sound: the chime, a built-in one, one of yours, or as the boss
/// warnings go (None).
#[tauri::command]
pub fn set_boss_skill_sound(handle: AppHandle, app: State<'_, Arc<AppState>>, skill: u32, sound: Option<String>) -> Result<(), String> {
    if sound.as_ref().is_some_and(|name| !is_cast_sound(&app.config_dir, name)) {
        return Err("no such sound".into());
    }
    let mut s = lock(&app.settings);
    match sound {
        Some(name) => s.boss_skill_sounds.insert(skill, name),
        None => s.boss_skill_sounds.remove(&skill),
    };
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("sounds-changed", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::actionbar::BarSetup;
    use std::fs;

    #[test]
    fn your_sounds_are_kept_by_a_safe_name() {
        // The file's own name, whatever folder it came from; only sound files.
        assert_eq!(sound_name("C:\\Users\\me\\Sounds\\Air Horn (loud).WAV").as_deref(), Some("Air Horn (loud).wav"));
        assert_eq!(sound_name("../../settings.json"), None);
        assert_eq!(sound_name("..\\..\\evil.mp3").as_deref(), Some("evil.mp3"));
        assert_eq!(sound_name("a/b:c*?.ogg").as_deref(), Some("bc.ogg"));
        assert_eq!(sound_name("...mp3"), None);
        assert_eq!(sound_name("notes.txt"), None);
        assert_eq!(sound_name("noext"), None);
        // A choice: nothing, the chime, or a name as kept.
        assert!(is_choice(NONE) && is_choice(CHIME) && is_choice("Air Horn (loud).wav"));
        assert!(!is_choice("") && !is_choice("../horn.wav") && !is_choice("HORN.WAV") && !is_choice("horn"));

        let dir = std::env::temp_dir().join(format!("gc-sounds-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(keep_sound(&dir, "C:\\x\\horn.wav", b"RIFFone").as_deref(), Ok("horn.wav"));
        // The same file again is the one kept; another of that name gets a number.
        assert_eq!(keep_sound(&dir, "horn.wav", b"RIFFone").as_deref(), Ok("horn.wav"));
        assert_eq!(keep_sound(&dir, "horn.wav", b"RIFFtwo").as_deref(), Ok("horn 2.wav"));
        assert_eq!(fs::read(dir.join("sounds/horn.wav")).unwrap(), b"RIFFone");
        assert!(keep_sound(&dir, "big.wav", &vec![0; MAX_SOUND_BYTES + 1]).is_err());
        assert!(keep_sound(&dir, "empty.wav", b"").is_err());
        assert!(keep_sound(&dir, "readme.txt", b"hello").is_err());
        // Only names of kept sounds lead to a file: nothing outside the folder.
        fs::write(dir.join("settings.json"), "{}").unwrap();
        fs::write(dir.join("sounds/notes.txt"), "not a sound").unwrap();
        assert_eq!(sound_files(&dir), ["horn 2.wav", "horn.wav"]);
        assert!(sound_path(&dir, "horn.wav").is_some());
        assert_eq!(sound_path(&dir, "../settings.json"), None);
        assert_eq!(sound_path(&dir, "..\\settings.json"), None);
        assert_eq!(sound_path(&dir, "notes.txt"), None);
        assert_eq!(sound_path(&dir, "gone.wav"), None);
        assert!(check_choice(&dir, "horn.wav").is_ok() && check_choice(&dir, NONE).is_ok() && check_choice(&dir, CHIME).is_ok());
        assert!(check_choice(&dir, "gone.wav").is_err());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn what_the_overlay_sounds_and_a_deleted_file_forgotten() {
        let mut s = Settings::default();
        assert_eq!(setup(&s), SoundSetup { on: s.alert_sound, volume: 100, ..Default::default() });
        s.sounds = [("cube".to_string(), "horn.wav".to_string()), ("timer".to_string(), NONE.to_string()), ("made up".to_string(), "x.wav".to_string())].into();
        s.boss_skill_sounds = [(1_803_010, "horn.wav".to_string()), (1_803_250, "run.mp3".to_string())].into();
        let mut bar = BarSetup::default();
        bar.sounds.ready = "horn.wav".into();
        bar.sounds.gained = CHIME.into();
        s.bars.entry("18".into()).or_default().insert(1, bar);
        s.sound_volume = 250;
        let v = setup(&s);
        assert_eq!(v.volume, 100);
        assert_eq!(v.alerts, [("cube".to_string(), "horn.wav".to_string()), ("timer".to_string(), NONE.to_string())].into());
        // A widget's own sounds off: its alerts are muted, the others sound.
        assert!(v.muted.is_empty() && v.sounds("boss") == v.on);
        s.sounds_off = ["boss-warnings".to_string(), "no such widget".to_string()].into();
        let off = SoundSetup { on: true, ..setup(&s) };
        assert_eq!(off.muted, ["boss", "on_you"]);
        assert!(!off.sounds("boss") && !off.sounds("on_you") && off.sounds("cube") && off.sounds("timer"));
        assert!(!SoundSetup { on: false, ..off.clone() }.sounds("cube"));
        s.sounds_off.clear();
        assert_eq!(v.casts.len(), 2);
        // Each file once, whatever uses it; "none" and the chime aren't files.
        assert_eq!(v.files, ["horn.wav", "run.mp3", "x.wav"]);
        assert_eq!(uses(&s)["horn.wav"], 3);
        // Deleted: the alert chimes again, the cast goes by the boss warnings, the bar is quiet.
        assert!(forget(&mut s, "horn.wav"));
        assert!(!s.sounds.contains_key("cube") && s.sounds["timer"] == NONE);
        assert_eq!(s.boss_skill_sounds.keys().copied().collect::<Vec<_>>(), [1_803_250]);
        assert_eq!((s.bars["18"][&1].sounds.ready.as_str(), s.bars["18"][&1].sounds.gained.as_str()), (NONE, CHIME));
        assert!(!forget(&mut s, "horn.wav"));
        // A bar's sound for an effect about to end: a file to have ready, and nothing once
        // it's deleted; how long before stays.
        let sounds = |s: &mut Settings| s.bars.get_mut("18").unwrap().get_mut(&1).unwrap().sounds.clone();
        s.bars.get_mut("18").unwrap().get_mut(&1).unwrap().sounds.ending = "soon.ogg".into();
        s.bars.get_mut("18").unwrap().get_mut(&1).unwrap().sounds.ending_s = 5;
        assert!(setup(&s).files.contains(&"soon.ogg".to_string()) && uses(&s)["soon.ogg"] == 1);
        assert!(forget(&mut s, "soon.ogg"));
        assert_eq!((sounds(&mut s).ending.as_str(), sounds(&mut s).ending_s), (NONE, 5));
        assert!(!setup(&s).files.contains(&"soon.ogg".to_string()));
        // The Rage alert's sound: a file in use, and nothing once it's deleted.
        s.vitals.rage_sound = "run.mp3".into();
        assert_eq!(uses(&s)["run.mp3"], 2);
        assert!(setup(&s).files.contains(&"run.mp3".to_string()));
        // A setup taken in: choices of files that aren't here go; the rest stay.
        let dir = std::env::temp_dir().join(format!("gc-sounds-missing-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        keep_sound(&dir, "run.mp3", b"ID3").unwrap();
        assert!(drop_missing(&mut s, &dir));
        assert_eq!(uses(&s).into_keys().collect::<Vec<_>>(), ["run.mp3"]);
        assert!(!drop_missing(&mut s, &dir));
        fs::remove_dir_all(dir).ok();
        // Deleted, the vitals widget is sent its setup with the Rage alert's sound gone (it
        // doesn't read it again by itself); a file it doesn't play sends nothing.
        s.boss_skill_sounds.insert(1_803_010, "horn.wav".into());
        let only_used = || Forgotten { used: true, ..Default::default() };
        assert_eq!(forget_deleted(&mut s, "horn.wav"), only_used());
        let gone = forget_deleted(&mut s, "run.mp3");
        assert!(gone.used && gone.status.is_none() && gone.combat_text.is_empty());
        assert_eq!(gone.vitals.map(|v| v.rage_sound), Some(NONE.to_string()));
        assert_eq!(s.vitals.rage_sound, NONE);
        assert_eq!(forget_deleted(&mut s, "run.mp3"), Forgotten::default());
        // The status effects' the same.
        s.status_effects.sound = "held.ogg".into();
        assert_eq!(uses(&s)["held.ogg"], 1);
        assert!(setup(&s).files.contains(&"held.ogg".to_string()));
        let gone = forget_deleted(&mut s, "held.ogg");
        assert!(gone.used && gone.vitals.is_none() && gone.combat_text.is_empty());
        assert_eq!((gone.status.map(|v| v.sound), s.status_effects.sound.as_str()), (Some(NONE.to_string()), NONE));
        // The market pins widget's alert sound: a file in use, and the chime again once it's
        // deleted (the widget has a switch of its own for no sound).
        s.market_pins_look.sound_choice = "bell.ogg".into();
        assert_eq!(uses(&s)["bell.ogg"], 1);
        assert!(setup(&s).files.contains(&"bell.ogg".to_string()));
        assert_eq!(forget_deleted(&mut s, "bell.ogg"), only_used());
        assert_eq!(s.market_pins_look.sound_choice, CHIME);
        assert!(!uses(&s).contains_key("bell.ogg"));
        // The death popup's the same way; its switch stays as it was.
        s.death_popup.sound = true;
        s.death_popup.sound_choice = "bell.ogg".into();
        assert_eq!(uses(&s)["bell.ogg"], 1);
        assert!(setup(&s).files.contains(&"bell.ogg".to_string()));
        assert_eq!(forget_deleted(&mut s, "bell.ogg"), only_used());
        assert_eq!((s.death_popup.sound, s.death_popup.sound_choice.as_str()), (true, CHIME));
    }

    #[test]
    fn each_widget_that_sounds_has_a_share_of_the_main_volume() {
        // Each a widget of the overlay, once.
        let all: Vec<String> = volume_widgets().collect();
        assert_eq!(
            all,
            [
                "boss-warnings", "cubes", "timers", "combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals", "action-bar", "action-bar-2",
                "action-bar-3", "action-bar-4", "action-bar-5", "action-bar-6", "vitals", "status-effects", "death-popup", "market-pins"
            ]
        );
        for w in &all {
            assert!(crate::widgets::WIDGETS.contains(&w.as_str()), "{w}");
        }
        // At 100 until set, and then with nothing kept: a player's settings from before it
        // sound as they did.
        let mut s = Settings::default();
        assert!(all.iter().all(|w| s.volume_of(w) == 100 && loudness(&s, w) == 100) && s.sound_volumes.is_empty());
        // Put in range, on the nearest step; 100 is as not set.
        for (set, kept) in [(50, 50), (52, 50), (53, 55), (0, 0), (2, 0), (3, 5), (-40, 0), (97, 95), (98, 100), (100, 100), (i64::MAX, 100), (i64::MIN, 0)] {
            s.set_volume("vitals", set).unwrap();
            assert_eq!((s.volume_of("vitals"), s.sound_volumes.contains_key("vitals")), (kept, kept != 100), "{set}");
        }
        // One with no sounds (or that isn't there) has none, and changes nothing.
        let before = s.sound_volumes.clone();
        assert!(s.set_volume("stagger", 50).is_err() && s.set_volume("nonsense", 50).is_err() && s.set_volume("", 50).is_err());
        assert_eq!(s.sound_volumes, before);
        // They multiply, to the nearest percent, below the main volume's least too; the main
        // volume alone is kept to its range.
        for (main, own, heard) in [(100, 40, 40), (50, 50, 25), (75, 50, 38), (5, 10, 1), (250, 40, 40), (0, 100, 5), (100, 0, 0)] {
            s.sound_volume = main;
            s.set_volume("cubes", own).unwrap();
            assert_eq!(loudness(&s, "cubes"), heard, "{main} x {own}");
        }
        // The overlay and the settings pages are sent the main volume and only those set.
        s.sound_volume = 60;
        s.sound_volumes.clear();
        s.set_volume("cubes", 35).unwrap();
        s.set_volume("action-bar-3", 0).unwrap();
        let sent = serde_json::to_value(setup(&s)).unwrap();
        assert_eq!((&sent["volume"], &sent["volumes"]), (&serde_json::json!(60), &serde_json::json!({ "action-bar-3": 0, "cubes": 35 })));
        assert_eq!(serde_json::to_value(setup(&Settings::default())).unwrap()["volumes"], serde_json::json!({}));
    }

    #[test]
    fn the_companion_has_a_volume_and_is_no_widget() {
        use crate::companion::VOLUME;
        // One more than the widgets that sound, at the end.
        assert!(volume_ids().eq(volume_widgets().chain(["companion".to_string()])));
        assert!(!crate::widgets::WIDGETS.contains(&VOLUME) && !volume_widgets().any(|w| w == VOLUME));
        // Kept, sent and heard as theirs are; at 100 it has no entry.
        let mut s = Settings::default();
        assert_eq!((s.volume_of(VOLUME), loudness(&s, VOLUME)), (100, 100));
        s.sound_volume = 50;
        s.set_volume(VOLUME, 42).unwrap();
        assert_eq!((s.volume_of(VOLUME), loudness(&s, VOLUME)), (40, 20));
        assert_eq!(serde_json::to_value(setup(&s)).unwrap()["volumes"], serde_json::json!({ "companion": 40 }));
        // Read back as a start does, it's still there.
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-sounds-companion-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        s.save(&dir);
        assert_eq!(Settings::load(&dir).sound_volumes, s.sound_volumes);
        fs::remove_dir_all(dir).ok();
        s.set_volume(VOLUME, 100).unwrap();
        assert!(s.sound_volumes.is_empty());
    }

    #[test]
    fn every_combat_text_sound_is_counted_and_forgotten() {
        use crate::combattext::{AreaSetup, BigRule, AREAS};
        let mut s = Settings::default();
        s.combat_text = AREAS.map(|area| (area.to_string(), AreaSetup::of(area))).into();
        assert!(setup(&s).files.is_empty() && uses(&s).is_empty());
        let silent = |kinds: &[&str]| BigRule { kinds: kinds.iter().map(|k| (*k).to_string()).collect(), from: 50_000, leave: "up".into(), sound: NONE.into() };
        for area in s.combat_text.values_mut() {
            area.big = vec![silent(&["normal"]), silent(&["crit", "perfect"])];
        }
        assert!(setup(&s).files.is_empty() && uses(&s).is_empty());
        // Each of an area's four and of its two rules', in every area: a file to have ready, and
        // nothing once it's deleted. That area alone is sent its setup, with only that sound gone.
        for area in AREAS {
            for i in 0..6 {
                let was = s.combat_text.clone();
                *s.combat_text.get_mut(area).unwrap().sounds_mut()[i] = "smash.ogg".into();
                assert_eq!((setup(&s).files, uses(&s)["smash.ogg"]), (vec!["smash.ogg".to_string()], 1), "{area} {i}");
                let gone = forget_deleted(&mut s, "smash.ogg");
                assert!(gone.used && gone.vitals.is_none() && gone.status.is_none());
                assert_eq!(gone.combat_text.iter().map(|v| (v.area.as_str(), &v.setup)).collect::<Vec<_>>(), [(area, &was[area])], "{area} {i}");
                assert_eq!(s.combat_text, was);
            }
        }
        // One file for several things: each counts, and each area that had it is told. The
        // others' sounds stay.
        let dealt = s.combat_text.get_mut("dealt").unwrap();
        dealt.sound_crit = "smash.ogg".into();
        dealt.big[1].sound = "smash.ogg".into();
        dealt.sound_back = CHIME.into();
        dealt.sound_perfect = "builtin:sound-05".into();
        s.combat_text.get_mut("taken").unwrap().big[0].sound = "smash.ogg".into();
        s.combat_text.get_mut("heals").unwrap().big[0].sound = "soft.ogg".into();
        assert_eq!(uses(&s), [("smash.ogg".to_string(), 3), ("soft.ogg".to_string(), 1)].into());
        assert_eq!(setup(&s).files, ["builtin:sound-05", "smash.ogg", "soft.ogg"]);
        let gone = forget_deleted(&mut s, "smash.ogg");
        assert_eq!(gone.combat_text.iter().map(|v| v.area.as_str()).collect::<Vec<_>>(), ["dealt", "taken"]);
        assert_eq!(s.combat_text["dealt"].sounds(), [NONE, "builtin:sound-05", NONE, CHIME, NONE, NONE]);
        // A setup taken in: a file that isn't here goes, a built-in sound stays.
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-sounds-combat-text-{}-{n}", std::process::id()));
        assert!(drop_missing(&mut s, &dir) && !drop_missing(&mut s, &dir));
        assert_eq!((s.combat_text["heals"].big[0].sound.as_str(), s.combat_text["dealt"].sound_perfect.as_str()), (NONE, "builtin:sound-05"));
    }

    #[test]
    fn the_built_in_sounds_are_a_table_of_their_own() {
        let ids: BTreeSet<_> = BUILT_IN.iter().map(|b| b.id).collect();
        let names: BTreeSet<_> = BUILT_IN.iter().map(|b| b.name).collect();
        assert_eq!((BUILT_IN.len(), ids.len(), names.len()), (22, 22, 22));
        for b in &BUILT_IN {
            assert!(is_choice(b.id), "{}", b.id);
            // Never a file of yours: no name is kept as one of these, whatever it's made from.
            assert_eq!(sound_name(b.id), None);
            assert_ne!(sound_name(&format!("{}.ogg", b.id)).as_deref(), Some(b.id));
            assert!(!b.id.contains(char::is_whitespace) && b.name == b.name.to_lowercase());
            // An Ogg page that starts a stream, its first packet Vorbis's (two channels).
            assert!(b.bytes.starts_with(b"OggS") && b.bytes[5] == 2 && b.bytes[28..].starts_with(b"\x01vorbis"), "{}", b.id);
            assert_eq!(b.bytes[39], 2, "{}", b.id);
        }
        // All of them in the program: 400 KB at most.
        let total: usize = BUILT_IN.iter().map(|b| b.bytes.len()).sum();
        assert!(total <= 400 * 1024, "{total}");
        assert!(!is_choice("builtin:") && !is_choice("builtin:no-such") && !is_choice("sound-01") && built_in("no-such").is_none());
    }

    #[test]
    fn a_built_in_sound_goes_everywhere_and_is_never_a_file() {
        const PING: &str = "builtin:sound-01";
        const ERROR: &str = "builtin:sound-06";
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-sounds-built-in-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        // Its bytes come from the program, with no sounds folder; nothing of it is there to
        // delete. A file of yours of a like name is its own.
        assert_eq!(bytes_of(&dir, PING).unwrap(), built_in(PING).unwrap().bytes);
        assert!(bytes_of(&dir, "builtin:no-such").is_err() && bytes_of(&dir, "gone.wav").is_err());
        assert!(check_choice(&dir, PING).is_ok() && check_choice(&dir, "builtin:no-such").is_err());
        assert_eq!(sound_path(&dir, PING), None);
        assert_eq!(keep_sound(&dir, "builtin:sound-06.ogg", b"mine").as_deref(), Ok("builtinsound-06.ogg"));
        assert_eq!(bytes_of(&dir, "builtinsound-06.ogg").unwrap(), b"mine");
        assert_eq!(sound_files(&dir), ["builtinsound-06.ogg"]);
        // A boss cast's own: the chime too, but not "none" (its warning's switch is for that).
        assert!([CHIME, PING, "builtinsound-06.ogg"].iter().all(|c| is_cast_sound(&dir, c)));
        assert!(["", NONE, "builtin:no-such", "gone.wav"].iter().all(|c| !is_cast_sound(&dir, c)));

        // In use everywhere: ready for the overlay, each once; counted as no file's use, and
        // kept by a setup taken in, which still loses the files that aren't here.
        let mut s = Settings::default();
        s.sounds = [("boss".to_string(), PING.to_string()), ("cube".to_string(), "theirs.wav".to_string())].into();
        s.boss_skill_sounds = [(1_803_010, ERROR.to_string()), (1_803_250, CHIME.to_string())].into();
        let mut bar = BarSetup::default();
        bar.sounds.ready = PING.into();
        s.bars.entry("18".into()).or_default().insert(1, bar);
        s.vitals.rage_sound = "builtin:sound-02".into();
        s.market_pins_look.sound_choice = "builtin:sound-03".into();
        s.death_popup.sound_choice = "builtin:sound-08".into();
        assert_eq!(setup(&s).files, [PING, "builtin:sound-02", "builtin:sound-03", ERROR, "builtin:sound-08", "theirs.wav"]);
        assert_eq!(uses(&s).into_keys().collect::<Vec<_>>(), ["theirs.wav"]);
        assert!(drop_missing(&mut s, &dir));
        assert!(!drop_missing(&mut s, &dir));
        assert_eq!(s.sounds, [("boss".to_string(), PING.to_string())].into());
        assert_eq!((s.boss_skill_sounds[&1_803_010].as_str(), s.boss_skill_sounds[&1_803_250].as_str()), (ERROR, CHIME));
        // A cast's chime is sent to the overlay, but isn't a sound to fetch.
        assert_eq!(setup(&s).casts[&1_803_250], CHIME);
        assert_eq!((s.bars["18"][&1].sounds.ready.as_str(), s.vitals.rage_sound.as_str()), (PING, "builtin:sound-02"));
        assert_eq!((s.market_pins_look.sound_choice.as_str(), s.death_popup.sound_choice.as_str()), ("builtin:sound-03", "builtin:sound-08"));
        // One this version doesn't have (a later one's setup) goes as a missing file does.
        s.sounds.insert("timer".into(), "builtin:from-a-later-version".into());
        assert!(drop_missing(&mut s, &dir) && !s.sounds.contains_key("timer"));
        // Saved and read back, they stay.
        s.save(&dir);
        let back = Settings::load(&dir);
        assert_eq!(setup(&back).files, setup(&s).files);
        fs::remove_dir_all(dir).ok();
    }
}
