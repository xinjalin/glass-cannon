//! The settings page: appearance, status checks, meter options, tools.

use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use meter_core::meter::Scope;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, State, WebviewWindow};

use crate::layout::{self, Rect, Side};

use crate::shell::{self, Page};
use crate::store::{Appearance, AppearanceChange, BossTimers, NameStylesChange};
use crate::{hud, lock, restyle_windows, AppState, BLACK_MARKET, LAUNCHER};

/// Child processes run without flashing a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Gap between the launcher and a window beside it, in logical pixels.
const GAP: f64 = 10.0;
/// The smallest the black market's window gets to fit beside the launcher (logical pixels);
/// its content scrolls.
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
    boss_timers: BossTimers,
    boss_on_you: bool,
    /// Hidden cubes only with a key, and how many keys you have (when known).
    cubes_need_key: bool,
    cube_keys: Option<u64>,
    /// The world timers' region and how long before an event its alert shows.
    timer_region: String,
    alert_lead_min: u32,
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
    /// Whose prices those are, and the sources there are to pick from.
    market_price_source: String,
    market_price_sources: Vec<crate::prices::SourceInfo>,
    /// GitHub is asked for newer releases (see update.rs).
    update_lookups: bool,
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
    /// What closing the launcher does while the overlay is on: one of [`shell::CLOSES`].
    launcher_close: String,
    /// Start with Windows, as Windows has it now: no setting of ours (see startup.rs).
    start_with_windows: crate::startup::Status,
    /// Your character's name, as last seen (it's remembered between runs): the name styles'
    /// previews are written in it. None until the meter has seen you once.
    own_name: Option<String>,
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
    let widgets = s.shown_widgets();
    // Once: a second lock of the meter in the same expression would wait on the first.
    let (party_size, cube_keys) = {
        let m = app.engine.meter();
        (m.registry().party().len(), m.cube_keys())
    };
    // By itself, after the meter's lock is let go: the tick takes the meter's and then this one.
    let own_name = lock(&app.profile).name.clone();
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
        boss_timers: s.boss_timers,
        boss_on_you: s.boss_on_you,
        cubes_need_key: s.cubes_need_key,
        cube_keys,
        timer_region: if crate::store::TIMER_REGIONS.contains(&s.timer_region.as_str()) {
            s.timer_region.clone()
        } else {
            crate::store::TIMER_REGIONS[0].to_string()
        },
        alert_lead_min: s.alert_lead_min,
        pet_souls: s.pet_souls,
        widgets,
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
        market_price_source: s.market_price_source.clone(),
        market_price_sources: crate::prices::infos(),
        update_lookups: app.updates.on(),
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
        launcher_close: s.launcher_close,
        start_with_windows: crate::startup::status(),
        own_name,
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
    let now = s.appearance.clone();
    drop(s);
    restyle_windows(&handle, &now);
    now
}

/// Gives a widget a glass of its own (one of `store::BACKDROPS`), or none: it follows the
/// overlay's again. One at a time, so that the launcher and the overlay, both there to
/// change them, can't undo each other's.
#[tauri::command]
pub fn set_widget_glass(handle: AppHandle, app: State<'_, Arc<AppState>>, name: String, glass: Option<String>) -> Result<Appearance, String> {
    let mut s = lock(&app.settings);
    s.appearance.set_glass(&name, glass.as_deref())?;
    s.save(&app.config_dir);
    let now = s.appearance.clone();
    drop(s);
    restyle_windows(&handle, &now);
    Ok(now)
}

/// Changes one thing about the names' looks on the meter, or a class's own: one at a time
/// too, for the same reason. A style, a border or a class there isn't is refused, and
/// nothing is saved.
#[tauri::command]
pub fn set_name_styles(handle: AppHandle, app: State<'_, Arc<AppState>>, change: NameStylesChange) -> Result<Appearance, String> {
    let mut s = lock(&app.settings);
    s.appearance.name_styles.update(change)?;
    s.save(&app.config_dir);
    let now = s.appearance.clone();
    drop(s);
    restyle_windows(&handle, &now);
    Ok(now)
}

/// A colour being picked in the settings: saved and shown on every page as it changes. (The
/// launcher's own frame is never restyled: that would close the colour picker.)
#[tauri::command]
pub fn pick_colour(handle: AppHandle, app: State<'_, Arc<AppState>>, change: AppearanceChange) -> Appearance {
    let mut s = lock(&app.settings);
    s.appearance.update(change);
    s.save(&app.config_dir);
    let now = s.appearance.clone();
    drop(s);
    restyle_windows(&handle, &now);
    now
}

/// Puts every appearance setting back to its default (the overlay's layout has its own
/// reset, while arranging it).
#[tauri::command]
pub fn reset_appearance(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Appearance {
    let mut s = lock(&app.settings);
    s.appearance = Appearance::default();
    s.save(&app.config_dir);
    let now = s.appearance.clone();
    drop(s);
    restyle_windows(&handle, &now);
    now
}

/// Every setting and keybind back to its default, the appearance too. Kept: what you've
/// picked rather than set (the pets each character tracks, starred, alerted and pinned
/// events, the market's starred and pinned items and your price alerts, each class's action
/// bars, skills for the party cooldowns and Arcana plan, boss skills you marked, the dummy
/// label), and whether the overlay and the launcher's keep-on-top are on, with the page the launcher starts on
/// and its menu folded or not. The overlay's layout and the history aren't settings. The
/// overlay and the settings start again with what's left. Market
/// prices come back on, from the source to begin with (their defaults): the readers, the
/// market window and the market pins widget are set as the switch and the pick would set
/// them. So does the notice of newer releases. The shugo companion is off again, and so is
/// Start with Windows, which is Windows' to keep: this copy's entry is taken out there.
#[tauri::command]
pub fn reset_settings(handle: AppHandle, app: State<'_, Arc<AppState>>) {
    let mut s = lock(&app.settings);
    let old = std::mem::take(&mut *s);
    let (prices_were_on, prices_were_from) = (old.market_prices, old.market_price_source.clone());
    *s = reset_from(old);
    s.save(&app.config_dir);
    let now = s.clone();
    drop(s);
    let (appearance, look, prices_on) = (now.appearance.clone(), now.launcher_look.clone(), now.market_prices);
    restyle_windows(&handle, &appearance);
    let _ = handle.emit("launcher-look", look);
    app.hud_hidden.store(false, Ordering::SeqCst);
    // The price sources and the market pins widget as prices are now (off, what each read is
    // forgotten), and the market window told if they changed.
    crate::prices::settle(&handle, &app);
    if now.market_price_source != prices_were_from {
        crate::prices::tell_pick(&handle, &now);
    }
    if prices_on != prices_were_on {
        let _ = handle.emit("market-prices", prices_on);
    }
    crate::update::switch(&handle, &app, crate::update::Switch::default().update_lookups);
    crate::startup::reset();
    // The companion goes at once, wherever it lives.
    let _ = handle.emit("companion-setup", &now.companion);
    // The overlay's widgets and their looks, and the settings pages, read again (as after
    // a setup's taken in): they'd show what was until the next start otherwise.
    let _ = handle.emit("setup-imported", ["theme", "settings"]);
}

/// The settings after a reset ([`reset_settings`]): the defaults, with what's kept of `old`.
fn reset_from(old: crate::store::Settings) -> crate::store::Settings {
    let mut s = crate::store::Settings::default();
    s.font_moved = old.font_moved;
    s.tracked_pets = old.tracked_pets;
    s.timer_favourites = old.timer_favourites;
    s.market_favourites = old.market_favourites;
    s.market_pins = old.market_pins;
    s.market_alerts = old.market_alerts;
    s.arcana = old.arcana;
    s.alerts = old.alerts;
    s.timer_pins = old.timer_pins;
    s.bars = old.bars;
    // (Only the skills picked for each class: the rest of its look is set.)
    s.party_cooldowns_look.tracked = old.party_cooldowns_look.tracked;
    s.boss_skill_alerts = old.boss_skill_alerts;
    s.boss_skill_timers = old.boss_skill_timers;
    s.boss_skill_sounds = old.boss_skill_sounds;
    s.dummy_label = old.dummy_label;
    s.overlay_on = old.overlay_on;
    s.launcher_on_top = old.launcher_on_top;
    s.launcher_page = old.launcher_page;
    s.launcher_menu_shut = old.launcher_menu_shut;
    s
}

/// The fonts for the font picker: the app's own, then the installed ones.
#[tauri::command]
pub fn list_fonts() -> Vec<crate::fonts::FontFamily> {
    crate::fonts::choices()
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

/// A visit to the merchant with no page opened for this long is taken to be over, should
/// leaving it not have been seen.
const BLACK_MARKET_VISIT_MS: u64 = 300_000;

/// The merchant's pages came in: on a visit's first, shows the black market's small window
/// (settings → general), without taking the focus from the game. Once a visit: closed
/// while you go through the pages, it stays closed. Not with the launcher's black market
/// page there to be seen (behind the game, it isn't).
pub fn black_market_opened(handle: &AppHandle, app: &AppState) {
    let now = crate::hotkeys::now_ms();
    let last = app.black_market_auto_at.swap(now, Ordering::SeqCst);
    let stale = last != 0 && now.saturating_sub(last) >= BLACK_MARKET_VISIT_MS;
    let visiting = app.black_market_visit.swap(true, Ordering::SeqCst) && !stale;
    if visiting || !lock(&app.settings).black_market_auto {
        return;
    }
    let Some(w) = handle.get_webview_window(BLACK_MARKET) else { return };
    if showing(&w) || shell::seen(handle, app, Page::BlackMarket) {
        return;
    }
    let first = !app.black_market_placed.swap(true, Ordering::SeqCst);
    // (Read first: the places aren't held while the window is moved.)
    let saved = lock(&app.placements).get(BLACK_MARKET);
    let restored = first && saved.is_some_and(|p| crate::placement::restore(&w, p, true));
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

/// The history page, from the overlay's button or another page (as every `open_*` here: see
/// [`shell::open`]; from the overlay, again puts the launcher away).
#[tauri::command]
pub fn open_history(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::History, None, true)
}

#[tauri::command]
pub fn open_pet_map(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::PetMap, None, true)
}

#[tauri::command]
pub fn open_attempts(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Attempts, None, true)
}

#[tauri::command]
pub fn open_checklist(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Checklist, None, true)
}

#[tauri::command]
pub fn open_collection(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Collection, None, true)
}

#[tauri::command]
pub fn open_boss_casts(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::BossCasts, None, true)
}

/// The settings page, from the overlay's button; again puts the launcher away.
#[tauri::command]
pub fn toggle_settings(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Settings, None, true)
}

/// A tab of the settings page by its name, as one can be asked for: a short plain word.
fn tab_name(tab: &str) -> Result<&str, String> {
    let plain = (1..=24).contains(&tab.len()) && tab.bytes().all(|b| b.is_ascii_lowercase() || b == b'-');
    Some(tab).filter(|_| plain).ok_or_else(|| "that isn't one of the settings' tabs".into())
}

/// The settings page on one of its tabs, wherever it is: a page says what's switched off there.
#[tauri::command]
pub fn open_settings(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow, tab: String) -> Result<(), String> {
    let word = shell::Word::new("settings-tab", tab_name(&tab)?);
    shell::open(&handle, &app, &from, Page::Settings, Some(word), false)
}

/// The window is up where you can see it: visible, and not minimised.
pub(crate) fn showing<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false)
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

/// Whether all of `w` is on one of the screens (not left off them, nor on one unplugged).
pub(crate) fn fully_on_screen<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    outer_rect(w).is_some_and(|now| w.available_monitors().unwrap_or_default().iter().any(|m| now.inside(&work_area(m))))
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
    let r = beside_or_middle(area, mon.scale_factor(), launcher.filter(|_| !in_game(handle)), size, min, sides);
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

/// Where [`place_beside`] puts a window on a screen with this work area and scale: beside the
/// launcher, if there's one to sit beside, else in the middle.
pub(crate) fn beside_or_middle(area: Rect, scale: f64, launcher: Option<Rect>, size: (i32, i32), min: (f64, f64), sides: &[Side]) -> Rect {
    match launcher {
        Some(launcher) => {
            let gap = (GAP * scale) as i32;
            let min = ((min.0 * scale) as i32, (min.1 * scale) as i32);
            layout::beside(area, launcher, size, min, gap, sides)
        }
        None => {
            let middle = Rect::new(area.x + (area.w - size.0) / 2, area.y + (area.h - size.1) / 2, size.0, size.1);
            layout::keep_inside(middle, area)
        }
    }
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

/// The settings page's own close and Esc: back to where you came from. (The page also runs
/// on the overlay, in a widget's panel, and in a window of its own: there this does nothing.)
#[tauri::command]
pub fn hide_settings(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    if from.label() != LAUNCHER || app.shown.current() != Page::Settings {
        return Ok(());
    }
    shell::page_back(handle, app)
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
    fn only_a_plain_word_is_a_tab() {
        for tab in ["general", "on-the-meter"] {
            assert_eq!(super::tab_name(tab), Ok(tab));
        }
        for not in ["", "General", "a b", "<b>", "tab1", "\u{7}", "abcdefghijklmnopqrstuvwxy"] {
            assert!(super::tab_name(not).is_err(), "{not}");
        }
    }

    #[test]
    fn a_reset_keeps_the_pins_and_alerts_and_turns_prices_on() {
        use crate::marketpins::{PinsLook, PriceAlert};
        let mut old = crate::store::Settings::default();
        old.market_prices = false;
        old.market_price_source = crate::prices::NOBODY.into();
        old.market_pins = vec![100_000_001, 100_000_002];
        old.market_alerts = vec![PriceAlert { item: 100_000_001, below: Some(900), above: None }];
        old.market_favourites = vec![100_000_003];
        old.market_world = Some(1301);
        old.market_pins_look.rows = 3;
        old.hide_after_s = 77;
        old.set_volume("vitals", 0).unwrap();
        old.set_volume(crate::companion::VOLUME, 30).unwrap();
        old.companion = crate::companion::CompanionSetup {
            home: "launcher".into(),
            who: "merchant".into(),
            speaks: "often".into(),
            quiet: true,
            roams: "much".into(),
            at_launcher: Some(crate::companion::Place { ledge: "floor".into(), along: 0.5 }),
            ..Default::default()
        };
        old.toggle_widget(crate::characternotice::WIDGET).unwrap();
        old.launcher_look.scene = "horizon".into();
        old.launcher_close = "end".into();
        old.launcher_page = crate::shell::Page::History;
        old.launcher_menu_shut = true;
        old.appearance.font = "Consolas".into();
        old.font_moved = true;
        old.arcana = serde_json::from_value::<crate::store::Settings>(serde_json::json!({ "arcana": { "class": 18, "plans": { "18": { "targets": { "18010000": 9 } } } } })).unwrap().arcana;
        let planned = old.arcana.clone();
        old.party_cooldowns_look.tracked = [("12".to_string(), vec![12_450_000, 12_230_000])].into();
        old.party_cooldowns_look.size = 150;
        let picked = old.party_cooldowns_look.tracked.clone();
        let s = super::reset_from(old);
        assert_eq!(s.arcana, planned);
        // The party cooldowns' look is a setting, the skills picked for it aren't.
        assert_eq!(s.party_cooldowns_look, crate::widgets::PartyCooldownsLook { tracked: picked, ..Default::default() });
        // The app's own font, and one picked after this isn't taken for the former default.
        assert_eq!((s.appearance.font.as_str(), s.font_moved), ("Launcher", true));
        // The launcher: its look and what closing does are settings; where you were isn't.
        assert_eq!((&s.launcher_look, s.launcher_close.as_str()), (&crate::launcherlook::LauncherLook::default(), "ask"));
        assert_eq!((s.launcher_page, s.launcher_menu_shut), (crate::shell::Page::History, true));
        assert_ne!(s.arcana, crate::arcana::Saved::default());
        // Picked, so kept: the pins, the alerts, the stars.
        assert_eq!(s.market_pins, [100_000_001, 100_000_002]);
        assert_eq!(s.market_alerts, [PriceAlert { item: 100_000_001, below: Some(900), above: None }]);
        assert_eq!(s.market_favourites, [100_000_003]);
        // Set, so back to the defaults: prices on, from the source to begin with (the caller
        // sets the readers so), the world, the widget's look.
        assert!(s.market_prices);
        assert_eq!(s.market_price_source, "a2-tracker");
        assert_eq!((s.market_world, s.market_pins_look.clone(), s.hide_after_s), (None, PinsLook::default(), crate::store::Settings::default().hide_after_s));
        // Every widget as loud as the main volume again, and the system widgets on.
        assert_eq!((s.sound_volumes.len(), s.volume_of("vitals")), (0, 100));
        assert!(s.shown_widgets().iter().any(|w| w == crate::characternotice::WIDGET));
        // The companion is off, and as it was at first.
        assert_eq!((s.companion.home.as_str(), &s.companion), ("off", &crate::companion::CompanionSetup::default()));
    }
}
