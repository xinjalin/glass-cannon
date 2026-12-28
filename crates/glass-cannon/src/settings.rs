//! The settings pop-out: appearance, status checks, meter options, tools.

use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use meter_core::meter::Scope;
use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, State, WebviewWindow};

use crate::layout::{self, Rect, Side};

use crate::store::{Appearance, AppearanceChange};
use crate::{hud, lock, restyle_windows, restyle_windows_but, AppState, ATTEMPTS, BLACK_MARKET, BOSS_CASTS, CHECKLIST, COLLECTION, HISTORY, LAUNCHER, PET_MAP, SETTINGS};

/// Child processes run without flashing a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Gap between the launcher and a window beside it, in logical pixels.
const GAP: f64 = 10.0;
/// Space kept free around a window that has to shrink to fit a small screen.
const SCREEN_MARGIN: f64 = 16.0;
/// The smallest the settings window gets to fit beside the launcher (logical pixels); its
/// content scrolls.
const MIN_SETTINGS: (f64, f64) = (420.0, 320.0);
/// The same for the history window.
const MIN_HISTORY: (f64, f64) = (320.0, 240.0);
const MIN_PET_MAP: (f64, f64) = (480.0, 320.0);
const MIN_ATTEMPTS: (f64, f64) = (360.0, 260.0);
const MIN_CHECKLIST: (f64, f64) = (320.0, 240.0);
const MIN_COLLECTION: (f64, f64) = (380.0, 300.0);
const MIN_BOSS_CASTS: (f64, f64) = (420.0, 320.0);
const MIN_BLACK_MARKET: (f64, f64) = (380.0, 300.0);
/// Where a window goes beside the launcher, in order of preference.
pub(crate) const SIDES: [Side; 4] = [Side::Left, Side::Right, Side::Below, Side::Above];

#[derive(Serialize)]
pub struct Check {
    /// "ok", "warn" or "bad".
    level: &'static str,
    text: String,
}

#[derive(Serialize)]
pub struct SettingsStatus {
    version: &'static str,
    npcap: Check,
    data: Check,
    /// Skill details for the analysis window's tooltips.
    details: Check,
    record: bool,
    /// Whether the capture running now is recording (the switch applies on next start).
    recording_now: bool,
    scope: Scope,
    /// The scope follows your party (not chosen by hand).
    auto_scope: bool,
    /// People in your party or group, you included (0 when on your own).
    party_size: usize,
    appearance: Appearance,
    refresh_ms: u32,
    boss_hp: bool,
    boss_casts: bool,
    boss_mechanics: bool,
    boss_on_you: bool,
    /// Hidden cubes only with a key, and how many keys you have (when known).
    cubes_need_key: bool,
    cube_keys: Option<u64>,
    /// The world timers' region and how long before an event its alert shows.
    timer_region: String,
    alert_lead_min: u32,
    party_cooldowns_by_class: bool,
    pet_souls: bool,
    /// The overlay's widgets that show, and whether they're being arranged.
    widgets: Vec<String>,
    arranging: bool,
    alert_sound: bool,
    hide_after_s: u32,
    meter_hide_after_s: Option<u32>,
    close_with_game: bool,
    hide_for_menus: bool,
    hide_for_arena: bool,
    hide_for_loading: bool,
    click_through: bool,
    meter_fit: bool,
    black_market_auto: bool,
    history_keep: usize,
    inspect_lookups: bool,
    inspect_own: bool,
    inspect_ahead: bool,
    inspect_grades: String,
    inspect_grading: String,
    legion_lookups: bool,
    battle_lookups: bool,
    search_lookups: bool,
    market_prices: bool,
    legion_members: String,
    party_sort: String,
    /// The menu check's last results (how X-like and arrow-like the corner was) and their bars.
    menu_checks: Vec<(u8, u8)>,
    menu_share: (u8, u8),
    /// What the menu check last made of the top of the screen, looking for a window.
    window_look: Option<crate::menus::WindowLook>,
    /// The global hotkeys.
    hotkeys: Vec<Hotkey>,
    faction_artifacts: bool,
    checklist_daily: bool,
    invasion_from_game: bool,
}

/// A hotkey: what it does and the keys it uses ("Ctrl+Shift+F10", "AltRight").
#[derive(Serialize)]
pub struct Hotkey {
    action: &'static str,
    what: &'static str,
    keys: String,
    default: &'static str,
    /// Registered, taken by another app, waiting for the game, or read from the keyboard.
    state: &'static str,
}

#[tauri::command]
pub fn settings_status(app: State<'_, Arc<AppState>>) -> SettingsStatus {
    let npcap = match meter_core::npcap::Npcap::load() {
        Ok(np) => Check {
            level: "ok",
            text: np
                .version()
                .split(',')
                .next()
                .unwrap_or("ready")
                .trim()
                .trim_start_matches("Npcap version ")
                .to_string(),
        },
        Err(_) => Check {
            level: "bad",
            text: "not installed (npcap.com)".into(),
        },
    };
    let (data, details) = {
        let mut d = lock(&app.data);
        d.reload_if_empty();
        let data = match d.skill_count() {
            0 => Check {
                level: "bad",
                text: "missing: reinstall from the release zip".into(),
            },
            n => Check {
                level: "ok",
                text: format!("{} skills · {} mobs & NPCs", thousands(n), thousands(d.named_npc_count())),
            },
        };
        // Cooldowns, descriptions and specialties for the analysis tooltips: the meter
        // works without them, so a missing file is only a warning.
        let details = match (d.detail_count(), d.theostone_count()) {
            (0, _) => Check {
                level: "warn",
                text: "missing: no skill tooltips".into(),
            },
            (n, 0) => Check {
                level: "ok",
                text: format!("{} skills", thousands(n)),
            },
            (n, t) => Check {
                level: "ok",
                text: format!("{} skills · {t} theostones", thousands(n)),
            },
        };
        (data, details)
    };
    let s = lock(&app.settings).clone();
    // Once: a second lock of the meter in the same expression would wait on the first.
    let (party_size, cube_keys) = {
        let m = app.engine.meter();
        (m.registry().party().len(), m.cube_keys())
    };
    SettingsStatus {
        version: env!("CARGO_PKG_VERSION"),
        npcap,
        data,
        details,
        record: s.record,
        recording_now: app.recording_now.load(std::sync::atomic::Ordering::SeqCst),
        scope: s.scope_for(party_size),
        auto_scope: !s.manual_scope,
        party_size,
        appearance: s.appearance,
        refresh_ms: s.refresh_ms,
        boss_hp: s.boss_hp,
        boss_casts: s.boss_casts,
        boss_mechanics: s.boss_mechanics,
        boss_on_you: s.boss_on_you,
        cubes_need_key: s.cubes_need_key,
        cube_keys,
        timer_region: if crate::store::TIMER_REGIONS.contains(&s.timer_region.as_str()) {
            s.timer_region.clone()
        } else {
            crate::store::TIMER_REGIONS[0].to_string()
        },
        alert_lead_min: s.alert_lead_min,
        party_cooldowns_by_class: s.party_cooldowns_by_class,
        pet_souls: s.pet_souls,
        widgets: s.widgets,
        arranging: app.hud_editing.load(Ordering::SeqCst),
        alert_sound: s.alert_sound,
        hide_after_s: s.hide_after_s,
        meter_hide_after_s: s.meter_hide_after_s,
        close_with_game: s.close_with_game,
        hide_for_menus: s.hide_for_menus,
        hide_for_arena: s.hide_for_arena,
        hide_for_loading: s.hide_for_loading,
        click_through: s.click_through,
        meter_fit: s.meter_fit,
        black_market_auto: s.black_market_auto,
        history_keep: s.history_keep,
        inspect_lookups: s.inspect_lookups,
        inspect_own: s.inspect_own,
        inspect_ahead: s.inspect_ahead,
        inspect_grades: s.inspect_grades.clone(),
        inspect_grading: s.inspect_grading.clone(),
        legion_lookups: s.legion_lookups,
        battle_lookups: s.battle_lookups,
        search_lookups: s.search_lookups,
        market_prices: s.market_prices,
        legion_members: s.legion_members.clone(),
        party_sort: s.party_sort.clone(),
        menu_checks: lock(&app.menu_checks).iter().copied().collect(),
        menu_share: (crate::menus::X_SCORE as u8, crate::menus::ARROW_SCORE as u8),
        window_look: *lock(&app.window_look),
        hotkeys: crate::hotkeys::ACTIONS
            .iter()
            .map(|&(action, what, default)| Hotkey {
                action,
                what,
                keys: s.hotkeys.get(action).into(),
                default,
                state: crate::hotkeys::state_of(&app, action),
            })
            .collect(),
        faction_artifacts: s.faction_artifacts,
        checklist_daily: s.checklist_daily,
        invasion_from_game: s.invasion_from_game,
    }
}

/// Sets a hotkey's keys ("" for its default); saved for next time.
#[tauri::command]
pub fn set_hotkey(app: State<'_, Arc<AppState>>, action: String, keys: String) -> Result<(), String> {
    let mut s = lock(&app.settings);
    s.hotkeys.set(&action, &keys)?;
    s.save(&app.config_dir);
    Ok(())
}

/// While a hotkey is being picked in the settings, none go off.
#[tauri::command]
pub fn pause_hotkeys(app: State<'_, Arc<AppState>>, on: bool) {
    app.hotkeys_paused.store(on, Ordering::SeqCst);
}

/// Changes how the windows look; saved for next time. Missing values stay as they are.
#[tauri::command]
pub fn set_appearance(handle: AppHandle, app: State<'_, Arc<AppState>>, change: AppearanceChange) -> Appearance {
    let mut s = lock(&app.settings);
    s.appearance.update(change);
    s.save(&app.config_dir);
    restyle_windows(&handle, &s.appearance);
    s.appearance.clone()
}

/// A colour being picked in the settings window: saved and shown in every window as it
/// changes. The settings window's own frame isn't restyled, since that closes its colour
/// picker; [`set_appearance`] does it once the picker is closed.
#[tauri::command]
pub fn pick_colour(handle: AppHandle, app: State<'_, Arc<AppState>>, change: AppearanceChange) -> Appearance {
    let mut s = lock(&app.settings);
    s.appearance.update(change);
    s.save(&app.config_dir);
    restyle_windows_but(&handle, &s.appearance, Some(SETTINGS));
    s.appearance.clone()
}

/// Puts every appearance setting back to its default (the overlay's layout has its own
/// reset, while arranging it).
#[tauri::command]
pub fn reset_appearance(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Appearance {
    let mut s = lock(&app.settings);
    s.appearance = Appearance::default();
    s.save(&app.config_dir);
    restyle_windows(&handle, &s.appearance);
    s.appearance.clone()
}

/// Every setting and keybind back to its default, the appearance too. Kept: what you've
/// picked rather than set (the pets each character tracks, starred, alerted and pinned
/// events, the market's starred and pinned items and your price alerts, each class's action
/// bars and Arcana plan, boss skills you marked, the dummy label), and whether
/// the overlay and the launcher's keep-on-top are on. The overlay's layout and the history
/// aren't settings. The overlay and the settings start again with what's left. Market
/// prices come back on (their default): the reader, the market window and the market pins
/// widget are set as the switch would set them.
#[tauri::command]
pub fn reset_settings(handle: AppHandle, app: State<'_, Arc<AppState>>) {
    let mut s = lock(&app.settings);
    let old = std::mem::take(&mut *s);
    let prices_were_on = old.market_prices;
    *s = reset_from(old);
    s.save(&app.config_dir);
    restyle_windows(&handle, &s.appearance);
    let prices_on = s.market_prices;
    drop(s);
    app.hud_hidden.store(false, Ordering::SeqCst);
    // The reader and the market pins widget as prices are now (off, what each read is
    // forgotten), and the market window told if they changed.
    crate::marketpins::prices_switched(&handle, &app, prices_on);
    if prices_on != prices_were_on {
        let _ = handle.emit("market-prices", prices_on);
    }
    // The overlay's widgets and their looks, and the settings pages, read again (as after
    // a setup's taken in): they'd show what was until the next start otherwise.
    let _ = handle.emit("setup-imported", ["theme", "settings"]);
}

/// The settings after a reset ([`reset_settings`]): the defaults, with what's kept of `old`.
fn reset_from(old: crate::store::Settings) -> crate::store::Settings {
    let mut s = crate::store::Settings::default();
    s.tracked_pets = old.tracked_pets;
    s.timer_favourites = old.timer_favourites;
    s.market_favourites = old.market_favourites;
    s.market_pins = old.market_pins;
    s.market_alerts = old.market_alerts;
    s.arcana = old.arcana;
    s.alerts = old.alerts;
    s.timer_pins = old.timer_pins;
    s.bars = old.bars;
    s.boss_skill_alerts = old.boss_skill_alerts;
    s.boss_skill_timers = old.boss_skill_timers;
    s.boss_skill_sounds = old.boss_skill_sounds;
    s.dummy_label = old.dummy_label;
    s.overlay_on = old.overlay_on;
    s.launcher_on_top = old.launcher_on_top;
    s
}

/// Installed font families for the font picker.
#[tauri::command]
pub fn list_fonts() -> Vec<crate::fonts::FontFamily> {
    crate::fonts::installed()
}

/// Saves the "record fights" choice. Capture is already running, so it applies the next
/// time the meter starts.
#[tauri::command]
pub fn set_record(app: State<'_, Arc<AppState>>, record: bool) {
    let mut s = lock(&app.settings);
    s.record = record;
    s.save(&app.config_dir);
}

/// Windows' own PowerShell by its full path: never one that happens to sit beside the
/// program, in the folder it was started from, or earlier on the PATH.
fn powershell() -> PathBuf {
    let windows = std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from);
    windows.join(r"System32\WindowsPowerShell\v1.0\powershell.exe")
}

/// Adds "Glass Cannon" to the Desktop and the Start menu.
#[tauri::command]
pub async fn create_shortcuts() -> Result<String, String> {
    let exe: PathBuf = std::env::current_exe().map_err(|e| e.to_string())?;
    // The path goes in through an environment variable, never spliced into the script.
    const SCRIPT: &str = r#"
$exe = $env:GLASS_CANNON_EXE
$shell = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  $link = $shell.CreateShortcut((Join-Path $dir 'Glass Cannon.lnk'))
  $link.TargetPath = $exe
  $link.WorkingDirectory = Split-Path $exe
  $link.IconLocation = "$exe,0"
  $link.Description = 'Glass Cannon: DPS meter for Aion 2'
  $link.Save()
}
"#;
    let output = tauri::async_runtime::spawn_blocking(move || {
        Command::new(powershell())
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
            .env("GLASS_CANNON_EXE", &exe)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("couldn't run PowerShell: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok("added to Desktop and Start menu".into())
}

/// Shows one of the side windows (the history, the map, the attempts, the checklist), or
/// hides it if it's showing. The first time it goes where you last left it, else beside the
/// launcher; and beside the launcher again whenever it's off every screen.
pub(crate) fn toggle_window(handle: &AppHandle, app: &AppState, label: &str, placed: &AtomicBool, min: (f64, f64)) -> Result<(), String> {
    let w = handle.get_webview_window(label).ok_or_else(|| format!("no {label} window"))?;
    if showing(&w) {
        return w.hide().map_err(|e| e.to_string());
    }
    show_window(handle, app, label, placed, min)
}

/// Whether a window about to be shown is put beside the launcher. One coming up is, the
/// first time unless it went back where it was last left, and whenever part of it is off
/// the screens. One that's up already stays where you put it (across two screens, or over
/// an edge), unless none of it is on any screen.
fn moves_when_shown(up: bool, first: bool, restored: bool, fully_on: bool, on_any: bool) -> bool {
    if up {
        !on_any
    } else {
        (first && !restored) || !fully_on
    }
}

/// Shows a window (placed as a toggled one is), whether or not it's showing already: one
/// that is stays where it is (the inspect window, as you look at one character after
/// another).
pub(crate) fn show_window(handle: &AppHandle, app: &AppState, label: &str, placed: &AtomicBool, min: (f64, f64)) -> Result<(), String> {
    let w = handle.get_webview_window(label).ok_or_else(|| format!("no {label} window"))?;
    let up = showing(&w);
    let first = !placed.swap(true, Ordering::SeqCst);
    let restored = !up && first && lock(&app.placements).get(label).is_some_and(|p| crate::placement::restore(&w, p, true));
    if moves_when_shown(up, first, restored, fully_on_screen(&w), on_a_screen(&w)) {
        if let Ok(size) = w.outer_size() {
            place_beside(handle, &w, (size.width as i32, size.height as i32), min, &SIDES);
        }
    }
    w.show().map_err(|e| e.to_string())?;
    let _ = w.unminimize();
    w.set_focus().map_err(|e| e.to_string())
}

/// A visit to the merchant with no page opened for this long is taken to be over, should
/// leaving it not have been seen.
const BLACK_MARKET_VISIT_MS: u64 = 300_000;

/// The merchant's pages came in: on a visit's first, shows the black market window
/// (settings → general), without taking the focus from the game. Once a visit: closed
/// while you go through the pages, it stays closed.
pub fn black_market_opened(handle: &AppHandle, app: &AppState) {
    let now = crate::hotkeys::now_ms();
    let last = app.black_market_auto_at.swap(now, Ordering::SeqCst);
    let stale = last != 0 && now.saturating_sub(last) >= BLACK_MARKET_VISIT_MS;
    let visiting = app.black_market_visit.swap(true, Ordering::SeqCst) && !stale;
    if visiting || !lock(&app.settings).black_market_auto {
        return;
    }
    let Some(w) = handle.get_webview_window(BLACK_MARKET) else { return };
    let _ = w.unmaximize();
    if showing(&w) {
        return;
    }
    let first = !app.black_market_placed.swap(true, Ordering::SeqCst);
    let restored = first && lock(&app.placements).get(BLACK_MARKET).is_some_and(|p| crate::placement::restore(&w, p, true));
    if (first && !restored) || !fully_on_screen(&w) {
        if let Ok(size) = w.outer_size() {
            place_beside(handle, &w, (size.width as i32, size.height as i32), MIN_BLACK_MARKET, &SIDES);
        }
    }
    crate::style::show_quietly(&w);
    app.black_market_auto_shown.store(true, Ordering::SeqCst);
}

/// Whether you're at the merchant, as far as the overlay knows (see `hud::watch`).
pub fn at_black_market(app: &AppState) -> bool {
    app.black_market_visit.load(Ordering::SeqCst)
}

/// Leaving the merchant (see `hud::watch`): the visit's over, and the black market window
/// goes if it came up by itself (clicked into or not: it stayed up after you'd scrolled it).
pub fn black_market_left<R: Runtime>(handle: &AppHandle<R>, app: &AppState) {
    app.black_market_visit.store(false, Ordering::SeqCst);
    if app.black_market_auto_shown.swap(false, Ordering::SeqCst) {
        if let Some(w) = handle.get_webview_window(BLACK_MARKET) {
            let _ = w.hide();
        }
    }
}

/// Shows the fight history, or hides it if it's showing.
#[tauri::command]
pub fn open_history(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    toggle_window(&handle, &app, HISTORY, &app.history_placed, MIN_HISTORY)
}

/// Shows the pet map, or hides it if it's already showing (as the history).
#[tauri::command]
pub fn open_pet_map(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    toggle_window(&handle, &app, PET_MAP, &app.pet_map_placed, MIN_PET_MAP)
}

/// Shows the attempts window, or hides it if it's already showing (as the history).
#[tauri::command]
pub fn open_attempts(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    toggle_window(&handle, &app, ATTEMPTS, &app.attempts_placed, MIN_ATTEMPTS)
}

/// Shows the checklist window, or hides it if it's already showing (as the history).
#[tauri::command]
pub fn open_checklist(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    toggle_window(&handle, &app, CHECKLIST, &app.checklist_placed, MIN_CHECKLIST)
}

/// Shows the collection window, or hides it if it's already showing (as the history).
#[tauri::command]
pub fn open_collection(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    toggle_window(&handle, &app, COLLECTION, &app.collection_placed, MIN_COLLECTION)
}

/// Shows the boss casts window, or hides it if it's already showing (as the history).
#[tauri::command]
pub fn open_boss_casts(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    toggle_window(&handle, &app, BOSS_CASTS, &app.boss_casts_placed, MIN_BOSS_CASTS)
}

/// Shows the black market window, or hides it if it's already showing (as the history).
#[tauri::command]
pub fn open_black_market(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    // It can't be maximized (it hid the game, with no way back), but it may have been
    // before.
    if let Some(w) = handle.get_webview_window(BLACK_MARKET) {
        let _ = w.unmaximize();
    }
    // Opened or closed by you: it doesn't go by itself.
    app.black_market_auto_shown.store(false, Ordering::SeqCst);
    toggle_window(&handle, &app, BLACK_MARKET, &app.black_market_placed, MIN_BLACK_MARKET)
}

/// Shows the settings beside the launcher, or hides them if they're already open.
#[tauri::command]
pub fn toggle_settings(handle: AppHandle) -> Result<(), String> {
    let s = handle.get_webview_window(SETTINGS).ok_or("no settings window")?;
    // Minimised counts as visible to Windows, but you can't see it: and with no taskbar
    // button there's nothing else to bring it back with. So only a window you can see is
    // hidden; a minimised one comes back (it used to be hidden, minimised, for good).
    if showing(&s) {
        return s.hide().map_err(|e| e.to_string());
    }
    place_settings(&handle, &s);
    s.show().map_err(|e| e.to_string())?;
    let _ = s.unminimize();
    s.set_focus().map_err(|e| e.to_string())
}

/// The window is up where you can see it: visible, and not minimised.
pub(crate) fn showing<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false)
}

/// Keeps the pet map at least as big as its content needs at the font size (its list and
/// search box are sized in the font's units): sets its smallest size, and grows it if it's
/// smaller, within the screen.
#[tauri::command]
pub fn fit_pet_map(handle: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let w = handle.get_webview_window(PET_MAP).ok_or("no pet map window")?;
    let (width, height) = match w.current_monitor().ok().flatten() {
        Some(m) => {
            let area = m.work_area().size.to_logical::<f64>(m.scale_factor());
            (width.min(area.width - 2.0 * SCREEN_MARGIN), height.min(area.height - 2.0 * SCREEN_MARGIN))
        }
        None => (width, height),
    };
    w.set_min_size(Some(LogicalSize::new(width, height))).map_err(|e| e.to_string())?;
    let scale = w.scale_factor().map_err(|e| e.to_string())?;
    let now = w.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(scale);
    if now.width < width || now.height < height {
        w.set_size(LogicalSize::new(now.width.max(width), now.height.max(height))).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Sizes the settings window to its content. The page asks whenever the font size
/// changes; on a small screen the window shrinks to fit and its content scrolls.
#[tauri::command]
pub fn fit_settings(handle: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let s = handle.get_webview_window(SETTINGS).ok_or("no settings window")?;
    let (width, height) = match anchor_monitor(&handle) {
        Some(m) => {
            let area = m.work_area().size.to_logical::<f64>(m.scale_factor());
            (
                width.min(area.width - 2.0 * SCREEN_MARGIN),
                height.min(area.height - 2.0 * SCREEN_MARGIN),
            )
        }
        None => (width, height),
    };
    s.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    // Not while minimised: it would be placed from where Windows parks it.
    if showing(&s) {
        place_settings(&handle, &s);
    }
    Ok(())
}

/// Whether the overlay is over the game now (then windows open on the game's screen).
fn in_game<R: Runtime>(handle: &AppHandle<R>) -> bool {
    handle.state::<Arc<AppState>>().hud_shown.load(Ordering::SeqCst)
}

/// The screen windows open on: the game's while the overlay is over it, else the
/// launcher's (or the primary one, the launcher being minimised).
pub(crate) fn anchor_monitor<R: Runtime>(handle: &AppHandle<R>) -> Option<Monitor> {
    let o = handle.get_webview_window(if in_game(handle) { hud::HUD } else { LAUNCHER })?;
    let current = o.current_monitor().ok().flatten().filter(|_| !o.is_minimized().unwrap_or(false));
    current.or_else(|| o.primary_monitor().ok().flatten())
}

/// Where you left it, else beside the launcher (its left if there's room, else its right,
/// below or above; in game, in the middle of the game's screen), entirely within that
/// screen, leaving out the taskbar. On a screen too small for that it shrinks (its content
/// scrolls) before it would cover the launcher.
fn place_settings<R: Runtime>(handle: &AppHandle<R>, s: &WebviewWindow<R>) {
    // Where you left it (its size follows its content), else beside the meter.
    let saved = lock(&handle.state::<Arc<AppState>>().placements).get(SETTINGS);
    if saved.is_some_and(|p| crate::placement::restore(s, p, false)) {
        return;
    }
    let Some(size) = s.outer_size().ok() else { return };
    let size = (size.width as i32, size.height as i32);
    place_beside(handle, s, size, MIN_SETTINGS, &SIDES);
}

/// Whether all of `w` is on one of the screens (not left off them, nor on one unplugged).
pub(crate) fn fully_on_screen<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    outer_rect(w).is_some_and(|now| w.available_monitors().unwrap_or_default().iter().any(|m| now.inside(&work_area(m))))
}

/// Whether any of `w` is on one of the screens.
fn on_a_screen<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    outer_rect(w).is_some_and(|now| w.available_monitors().unwrap_or_default().iter().any(|m| now.overlap(&work_area(m)) > 0))
}

/// Puts `w` (wanting `size` physical pixels, shrinkable to `min` logical ones) beside the
/// launcher on its monitor, in the order of `sides`; in game, or while the launcher is
/// minimised or hidden, in the middle of the screen. Returns false when there's none.
pub(crate) fn place_beside<R: Runtime>(
    handle: &AppHandle<R>,
    w: &WebviewWindow<R>,
    size: (i32, i32),
    min: (f64, f64),
    sides: &[Side],
) -> bool {
    let Some(mon) = anchor_monitor(handle) else { return false };
    let area = work_area(&mon);
    // A minimised launcher reports a place far off every screen: nothing to sit beside.
    let launcher = handle
        .get_webview_window(LAUNCHER)
        .filter(|l| l.is_visible().unwrap_or(false) && !l.is_minimized().unwrap_or(false))
        .and_then(|l| outer_rect(&l));
    let r = match launcher.filter(|_| !in_game(handle)) {
        Some(launcher) => {
            let scale = mon.scale_factor();
            let gap = (GAP * scale) as i32;
            let min = ((min.0 * scale) as i32, (min.1 * scale) as i32);
            layout::beside(area, launcher, size, min, gap, sides)
        }
        None => {
            let middle = Rect::new(area.x + (area.w - size.0) / 2, area.y + (area.h - size.1) / 2, size.0, size.1);
            layout::keep_inside(middle, area)
        }
    };
    let (Ok(outer), Ok(inner)) = (w.outer_size(), w.inner_size()) else { return false };
    if (r.w, r.h) != (outer.width as i32, outer.height as i32) {
        // Sizes here are the window's outside; set_size takes the inside, so take off the
        // frame (or every placement would grow the window by it).
        let frame = (outer.width as i32 - inner.width as i32, outer.height as i32 - inner.height as i32);
        let _ = w.set_size(PhysicalSize::new((r.w - frame.0).max(1) as u32, (r.h - frame.1).max(1) as u32));
    }
    let _ = w.set_position(PhysicalPosition::new(r.x, r.y));
    true
}

/// A window's outer rectangle in physical pixels.
pub(crate) fn outer_rect<R: Runtime>(w: &WebviewWindow<R>) -> Option<Rect> {
    let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
    Some(Rect::new(p.x, p.y, s.width as i32, s.height as i32))
}

/// A monitor's work area (the screen less the taskbar) in physical pixels.
pub(crate) fn work_area(m: &Monitor) -> Rect {
    let a = m.work_area();
    Rect::new(a.position.x, a.position.y, a.size.width as i32, a.size.height as i32)
}

#[tauri::command]
pub fn hide_settings(handle: AppHandle) {
    if let Some(s) = handle.get_webview_window(SETTINGS) {
        let _ = s.hide();
    }
}

fn thousands(n: usize) -> String {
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

#[cfg(test)]
mod tests {
    #[test]
    fn thousands_separators() {
        assert_eq!(super::thousands(7105), "7,105");
        assert_eq!(super::thousands(923), "923");
        assert_eq!(super::thousands(1_234_567), "1,234,567");
    }

    #[test]
    fn a_window_thats_up_stays_where_it_is() {
        use super::moves_when_shown;
        // Up, and across two screens or over an edge (not wholly on one): it stays.
        assert!(!moves_when_shown(true, false, false, false, true));
        assert!(!moves_when_shown(true, false, false, true, true));
        // Up, but with none of it on any screen: brought back.
        assert!(moves_when_shown(true, false, false, false, false));
        // Coming up: beside the launcher the first time, unless it went back where it was
        // left; and whenever part of it is off the screens.
        assert!(moves_when_shown(false, true, false, true, true));
        assert!(!moves_when_shown(false, true, true, true, true));
        assert!(!moves_when_shown(false, false, false, true, true));
        assert!(moves_when_shown(false, false, false, false, true));
        assert!(moves_when_shown(false, true, true, false, true));
    }

    #[test]
    fn a_reset_keeps_the_pins_and_alerts_and_turns_prices_on() {
        use crate::marketpins::{PinsLook, PriceAlert};
        let mut old = crate::store::Settings::default();
        old.market_prices = false;
        old.market_pins = vec![100_000_001, 100_000_002];
        old.market_alerts = vec![PriceAlert { item: 100_000_001, below: Some(900), above: None }];
        old.market_favourites = vec![100_000_003];
        old.market_world = Some(1301);
        old.market_pins_look.rows = 3;
        old.hide_after_s = 77;
        old.arcana = serde_json::from_value::<crate::store::Settings>(serde_json::json!({ "arcana": { "class": 18, "plans": { "18": { "targets": { "18010000": 9 } } } } })).unwrap().arcana;
        let planned = old.arcana.clone();
        let s = super::reset_from(old);
        assert_eq!(s.arcana, planned);
        assert_ne!(s.arcana, crate::arcana::Saved::default());
        // Picked, so kept: the pins, the alerts, the stars.
        assert_eq!(s.market_pins, [100_000_001, 100_000_002]);
        assert_eq!(s.market_alerts, [PriceAlert { item: 100_000_001, below: Some(900), above: None }]);
        assert_eq!(s.market_favourites, [100_000_003]);
        // Set, so back to the defaults: prices on (the caller sets the reader so), the world,
        // the widget's look.
        assert!(s.market_prices);
        assert_eq!((s.market_world, s.market_pins_look.clone(), s.hide_after_s), (None, PinsLook::default(), crate::store::Settings::default().hide_after_s));
    }
}
