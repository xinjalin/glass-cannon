//! The overlay's widgets: which show (settings → overlay), and what the side widgets
//! (cooldowns, world timers, target frame, party cooldowns) and the history window read.

use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use meter_core::cooldowns::{data_cooldowns_ms, DataLength};
use meter_core::fieldboss::FieldBoss;
use meter_core::meter::TargetView;
use meter_core::pvp::PvpSession;

use crate::store::{BossTimers, Settings, TIMER_REGIONS};
use crate::{hud, lock, AppState};

/// Every widget the overlay has, in the settings' order.
pub const WIDGETS: [&str; 31] = [
    "meter",
    "boss-warnings",
    "boss-timers",
    "cubes",
    "target",
    "stagger",
    "attack-direction",
    "player",
    "vitals",
    "cast-bar",
    "combat-text",
    "combat-text-taken",
    "combat-text-healed",
    "combat-text-heals",
    "party",
    "cooldowns",
    "status-effects",
    "action-bar",
    "action-bar-2",
    "action-bar-3",
    "action-bar-4",
    "action-bar-5",
    "action-bar-6",
    "party-cooldowns",
    "timer-pins",
    "timers",
    "pets",
    "farm",
    "death-popup",
    "market-pins",
    "character-notice",
];

/// Those that are the app's own word to you, not a widget you pick: on for everyone, new or
/// not, until turned off (see `Settings::system_widgets_off`).
pub const SYSTEM_WIDGETS: [&str; 1] = [crate::characternotice::WIDGET];

/// Shows a widget, or takes it away; saved for next time.
#[tauri::command]
pub fn toggle_widget(handle: AppHandle, app: State<'_, Arc<AppState>>, name: String) -> Result<(), String> {
    let mut s = lock(&app.settings);
    s.toggle_widget(&name)?;
    s.save(&app.config_dir);
    let list = s.shown_widgets();
    drop(s);
    // (To all: the launcher's Widgets page shows them too, and hears only what's said to it.)
    handle.emit("hud-widgets", list).map_err(|e| e.to_string())
}

/// The widgets that show.
#[tauri::command]
pub fn widgets_shown(app: State<'_, Arc<AppState>>) -> Vec<String> {
    lock(&app.settings).shown_widgets()
}

/// The widgets that fade outside combat.
#[tauri::command]
pub fn widgets_fading(app: State<'_, Arc<AppState>>) -> Vec<String> {
    lock(&app.settings).fading.clone()
}

/// Makes a widget fade outside combat, or always show (the arrange menu's fade column).
#[tauri::command]
pub fn toggle_widget_fade(handle: AppHandle, app: State<'_, Arc<AppState>>, name: String) -> Result<(), String> {
    if !WIDGETS.contains(&name.as_str()) {
        return Err(format!("no widget called {name}"));
    }
    let mut s = lock(&app.settings);
    let fade = !s.fading.contains(&name);
    s.fading.retain(|w| w != &name);
    if fade {
        s.fading.push(name);
    }
    s.save(&app.config_dir);
    let list = s.fading.clone();
    drop(s);
    handle.emit("hud-fading", list).map_err(|e| e.to_string())
}

/// Shows a saved fight on the meter (picked in the history window).
#[tauri::command]
pub fn show_fight(handle: AppHandle, index: usize) -> Result<(), String> {
    handle.emit_to(hud::HUD, "show-fight", index).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct CooldownRow {
    pub skill: u32,
    pub name: Option<String>,
    /// Which skill's icon to show.
    pub icon_key: Option<u32>,
    pub remaining_ms: u32,
    pub duration_ms: u32,
    pub charges: Option<u8>,
}

/// The cooldowns widget's look, as the settings have it.
#[derive(Serialize, Clone)]
pub struct CooldownsLook {
    pub look: String,
    pub ready_right: bool,
    /// The timeline's size, in percent.
    pub size: u16,
    /// "percent" or "time".
    pub scale: String,
    /// Action bar 1's colours and background (your class's), for the cooldown widgets'
    /// bars (yours and the party's), when they take them (else their own).
    pub bar: Option<crate::actionbar::BarLook>,
}

pub fn cooldowns_look_of(s: &crate::store::Settings, class: Option<u32>) -> CooldownsLook {
    let look = if crate::store::COOLDOWNS_LOOKS.contains(&s.cooldowns_look.as_str()) { s.cooldowns_look.clone() } else { "list".into() };
    let sizes = crate::store::COOLDOWNS_SIZES;
    let scales = crate::store::COOLDOWNS_SCALES;
    let scale = if scales.contains(&s.cooldowns_scale.as_str()) { s.cooldowns_scale.clone() } else { scales[0].to_string() };
    let bar = s.cooldowns_bar_look.then(|| {
        class.and_then(|c| s.bars.get(&c.to_string())).and_then(|b| b.get(&1)).map_or_else(|| s.action_bar_look.clone(), |b| b.style.look())
    });
    CooldownsLook { look, ready_right: s.cooldowns_ready_right, size: s.cooldowns_size.clamp(*sizes.start(), *sizes.end()), scale, bar }
}

#[tauri::command]
pub fn cooldowns_look(app: State<'_, Arc<AppState>>) -> CooldownsLook {
    let class = crate::actionbar::class(&app);
    cooldowns_look_of(&lock(&app.settings), class)
}

/// Sets the cooldowns widget's look ("list" or "timeline"), which end of the timeline is
/// Ready, its size (percent, clamped) and its scale ("percent" or "time"); saved, and sent
/// to the widget.
#[tauri::command]
pub fn set_cooldowns_look(
    handle: tauri::AppHandle,
    app: State<'_, Arc<AppState>>,
    look: String,
    ready_right: bool,
    size: Option<i64>,
    scale: Option<String>,
    bar_look: Option<bool>,
) -> Result<CooldownsLook, String> {
    if !crate::store::COOLDOWNS_LOOKS.contains(&look.as_str()) {
        return Err(format!("no such look: {look}"));
    }
    let mut s = lock(&app.settings);
    if let Some(scale) = scale.filter(|v| crate::store::COOLDOWNS_SCALES.contains(&v.as_str())) {
        s.cooldowns_scale = scale;
    }
    if let Some(size) = size {
        let sizes = crate::store::COOLDOWNS_SIZES;
        s.cooldowns_size = size.clamp(i64::from(*sizes.start()), i64::from(*sizes.end())) as u16;
    }
    if let Some(b) = bar_look {
        s.cooldowns_bar_look = b;
    }
    s.cooldowns_look = look;
    s.cooldowns_ready_right = ready_right;
    s.save(&app.config_dir);
    let class = crate::actionbar::class(&app);
    let out = cooldowns_look_of(&s, class);
    drop(s);
    let _ = tauri::Emitter::emit(&handle, "cooldowns-look", out.clone());
    Ok(out)
}

/// Your skills that aren't ready, soonest first, with names and icons.
#[tauri::command]
pub fn cooldowns(app: State<'_, Arc<AppState>>) -> Vec<CooldownRow> {
    let now = app.engine.now();
    let list = app.engine.meter().cooldowns(now);
    let data = lock(&app.data);
    list.into_iter()
        .map(|c| {
            let (name, icon_key) = data.skill_meta(c.skill);
            CooldownRow {
                skill: c.skill,
                name,
                icon_key,
                remaining_ms: c.remaining_ms,
                duration_ms: c.duration_ms,
                charges: c.charges,
            }
        })
        .collect()
}

#[derive(Serialize)]
pub struct PvpList {
    pub current: Option<PvpSession>,
    /// Newest first.
    pub sessions: Vec<PvpSession>,
}

#[tauri::command]
pub fn pvp_list(app: State<'_, Arc<AppState>>) -> PvpList {
    let current = app.engine.meter().pvp();
    PvpList { current, sessions: lock(&app.pvp).list() }
}

/// The region whose event times the timers show.
#[tauri::command]
pub fn timer_region(app: State<'_, Arc<AppState>>) -> String {
    let r = lock(&app.settings).timer_region.clone();
    if TIMER_REGIONS.contains(&r.as_str()) { r } else { TIMER_REGIONS[0].to_string() }
}

/// Chosen in the settings; the world timers widget is told (`timer-settings`).
#[tauri::command]
pub fn set_timer_region(handle: AppHandle, app: State<'_, Arc<AppState>>, region: String) -> Result<(), String> {
    if !TIMER_REGIONS.contains(&region.as_str()) {
        return Err(format!("unknown region {region}"));
    }
    let mut s = lock(&app.settings);
    s.timer_region = region;
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("timer-settings", ());
    Ok(())
}

/// The target frame: the target, with your best against it (a boss) and your DPS now.
#[derive(Serialize)]
pub struct TargetFrame {
    #[serde(flatten)]
    target: TargetView,
    best: Option<crate::store::Best>,
    my_dps: Option<f64>,
}

/// What you're targeting (or fighting), named, with your best against it.
#[tauri::command]
pub fn target(app: State<'_, Arc<AppState>>) -> Option<TargetFrame> {
    // Just the target and your DPS: the whole snapshot is the meter's, four times a second
    // here was most of the app's work in a long fight.
    let (target, my_dps) = app.engine.meter().target_and_dps();
    let mut target = target?;
    lock(&app.data).annotate_target(&mut target);
    // Its enrage counts from the app's clock (the recording's in a replay).
    if let Some(e) = target.enrage.as_mut() {
        e.now_us = app.engine.now();
    }
    let best = match (target.boss, target.mob_type) {
        (true, Some(kind)) => {
            let profile = lock(&app.profile);
            lock(&app.bests).get(profile.name.as_deref(), kind)
        }
        _ => None,
    };
    Some(TargetFrame { target, best, my_dps })
}

/// The stagger widget: whose gauge, how much of it is left, and where it stands.
#[derive(Serialize)]
pub struct StaggerBar {
    name: String,
    left: u32,
    size: u32,
    /// Broken: the boss is staggered.
    staggered: bool,
    /// It can be broken now, when the game says (false while a stagger check's gauge
    /// idles; most bosses' can always be).
    breakable: Option<bool>,
    /// Locked: nothing takes from it for now. For how long so far (ms): the game
    /// doesn't say when it ends.
    locked: bool,
    locked_ms: Option<u32>,
    /// Staggered: how long is left of it (ms), and how long this one lasts (most bosses' 5 s,
    /// Ludra's 10 s).
    stagger_left_ms: Option<u32>,
    stagger_ms: u32,
}

/// The stagger gauge to watch: your target's, else the boss's you're fighting.
#[tauri::command]
pub fn stagger(app: State<'_, Arc<AppState>>) -> Option<StaggerBar> {
    let view = app.engine.meter().stagger_view(app.engine.now())?;
    let name = view.mob_type.and_then(|m| lock(&app.data).npc_label(m)).unwrap_or(view.name);
    let s = view.stagger;
    let lasts = view.total_us;
    let ms = |us: u64| u32::try_from(us / 1000).unwrap_or(u32::MAX);
    Some(StaggerBar {
        name,
        left: s.left.min(s.size),
        size: s.size,
        staggered: s.state == meter_core::state::STAGGERED,
        breakable: s.breakable,
        locked: s.locked,
        locked_ms: view.locked_us.map(ms),
        stagger_left_ms: view.staggered_us.map(|gone| ms(lasts.saturating_sub(gone))),
        stagger_ms: ms(lasts),
    })
}

#[derive(Serialize)]
pub struct FieldBossRow {
    #[serde(flatten)]
    pub boss: FieldBoss,
    /// The name you gave it, else the game data's.
    pub name: Option<String>,
    pub level: Option<u32>,
    /// Where it is ("Altgard · Sanctum Outpost"), and the map's name.
    pub place: Option<String>,
    pub map_name: Option<String>,
    /// When the world map last showed it.
    pub seen_ms: Option<u64>,
}

/// Field bosses as world maps last showed them.
#[tauri::command]
pub fn field_bosses(app: State<'_, Arc<AppState>>) -> Vec<FieldBossRow> {
    let f = lock(&app.field_bosses);
    let data = lock(&app.data);
    f.bosses
        .values()
        .map(|b| {
            let (name, level, place, map_name) = data.field_boss(b.id, b.map);
            FieldBossRow {
                boss: b.clone(),
                name: f.names.get(&b.id).cloned().or(name),
                level,
                place,
                map_name,
                seen_ms: f.seen_ms.get(&b.id).copied(),
            }
        })
        .collect()
}

#[tauri::command]
pub fn rename_field_boss(app: State<'_, Arc<AppState>>, id: u32, name: String) {
    lock(&app.field_bosses).rename(id, &name);
}

/// Be told (or not) before an event or field boss starts.
#[tauri::command]
pub fn set_alert(handle: AppHandle, app: State<'_, Arc<AppState>>, id: String, on: bool) {
    let mut s = lock(&app.settings);
    s.alerts.retain(|a| a != &id);
    if on {
        s.alerts.push(id);
    }
    s.save(&app.config_dir);
    drop(s);
    // The world timers and the timer pins show the bell (set in either).
    let _ = handle.emit("timer-settings", ());
}

/// How long before an event its alert shows; chosen in the settings, and the world timers
/// widget is told (`timer-settings`).
#[tauri::command]
pub fn set_alert_lead(handle: AppHandle, app: State<'_, Arc<AppState>>, minutes: u32) {
    let mut s = lock(&app.settings);
    s.alert_lead_min = minutes.clamp(1, 60);
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("timer-settings", ());
}

/// Seconds after combat before the fading widgets fade (0: never).
#[tauri::command]
pub fn set_hide_after(app: State<'_, Arc<AppState>>, seconds: u32) {
    let mut s = lock(&app.settings);
    s.hide_after_s = seconds.min(600);
    s.save(&app.config_dir);
}

/// Seconds after combat before the meter fades, apart from the other widgets (0: never;
/// none: as they do).
#[tauri::command]
pub fn set_meter_hide_after(app: State<'_, Arc<AppState>>, seconds: Option<u32>) {
    let mut s = lock(&app.settings);
    s.meter_hide_after_s = seconds.map(|v| v.min(600));
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_boss_hp(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.boss_hp = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_boss_casts(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.boss_casts = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_boss_mechanics(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.boss_mechanics = on;
    s.save(&app.config_dir);
}

/// The boss timers widget's look (one of `store::BOSS_TIMER_LOOKS`), and whether it shows
/// marks learnt from your own fights; what isn't given stays. The overlay has them with its
/// next look.
#[tauri::command]
pub fn set_boss_timers(app: State<'_, Arc<AppState>>, look: Option<String>, learnt: Option<bool>) -> Result<BossTimers, String> {
    change_boss_timers(&mut lock(&app.settings), &app.config_dir, look, learnt)
}

fn change_boss_timers(s: &mut Settings, dir: &Path, look: Option<String>, learnt: Option<bool>) -> Result<BossTimers, String> {
    s.boss_timers.change(look, learnt)?;
    s.save(dir);
    Ok(s.boss_timers.clone())
}

/// Marks a boss skill: always warn (true), never (false), or as it looks (None).
#[tauri::command]
pub fn set_boss_skill_alert(app: State<'_, Arc<AppState>>, skill: u32, alert: Option<bool>) {
    let mut s = lock(&app.settings);
    match alert {
        Some(on) => s.boss_skill_alerts.insert(skill, on),
        None => s.boss_skill_alerts.remove(&skill),
    };
    s.save(&app.config_dir);
}

/// Your marks on boss skills, for the analysis window's [boss] tab.
#[tauri::command]
pub fn boss_skill_alerts(app: State<'_, Arc<AppState>>) -> std::collections::BTreeMap<u32, bool> {
    lock(&app.settings).boss_skill_alerts.clone()
}

/// Hidden cubes announced only while you have a key (settings → hidden cubes).
#[tauri::command]
pub fn set_cubes_need_key(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.cubes_need_key = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_boss_on_you(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.boss_on_you = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_alert_sound(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.alert_sound = on;
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("timer-settings", ());
}

/// Whether the overlay steps aside for game menus (from the cursor).
#[tauri::command]
pub fn set_hide_for_menus(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.hide_for_menus = on;
    s.save(&app.config_dir);
}

/// Whether the overlay steps aside for an arena match's line-up and result screens.
#[tauri::command]
pub fn set_hide_for_arena(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.hide_for_arena = on;
    s.save(&app.config_dir);
}

/// Whether the overlay steps aside for the game's loading screens.
#[tauri::command]
pub fn set_hide_for_loading(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.hide_for_loading = on;
    s.save(&app.config_dir);
}

/// Whether the black market window comes up when the merchant is opened in game.
#[tauri::command]
pub fn set_black_market_auto(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.black_market_auto = on;
    s.save(&app.config_dir);
}

/// Whether the widgets let every click through to the game (but while arranging).
#[tauri::command]
pub fn set_click_through(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.click_through = on;
    s.save(&app.config_dir);
}

/// Whether the app closes when the game does.
#[tauri::command]
pub fn set_close_with_game(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.close_with_game = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_pet_souls(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.pet_souls = on;
    s.save(&app.config_dir);
}

#[derive(Serialize)]
pub struct TimerSettings {
    pub region: String,
    pub alerts: Vec<String>,
    pub alert_lead_min: u32,
    pub favourites: Vec<String>,
    pub favourites_only: bool,
    /// Alerts chime (the alert sound, and the world timers' own).
    pub alert_sound: bool,
}

#[tauri::command]
pub fn timer_settings(app: State<'_, Arc<AppState>>) -> TimerSettings {
    let s = lock(&app.settings);
    let region = if TIMER_REGIONS.contains(&s.timer_region.as_str()) { s.timer_region.clone() } else { TIMER_REGIONS[0].into() };
    TimerSettings {
        region,
        alerts: s.alerts.clone(),
        alert_lead_min: s.alert_lead_min,
        favourites: s.timer_favourites.clone(),
        favourites_only: s.timer_favourites_only,
        alert_sound: crate::sounds::setup(&s).sounds("timer"),
    }
}

// ---------------------------------------------------------------- timer pins

/// The timer pins' layouts: a grid of icons, or a slim row each.
pub const PIN_LAYOUTS: [&str; 2] = ["icons", "list"];
/// How they're ordered: by time, or as pinned.
pub const PIN_SORTS: [&str; 2] = ["time", "pinned"];
pub const PIN_ICON_SIZES: std::ops::RangeInclusive<u16> = 24..=72;
pub const PIN_COLUMNS: std::ops::RangeInclusive<u16> = 1..=12;
/// How far ahead the world boss train looks, in minutes.
pub const TRAIN_MINUTES: std::ops::RangeInclusive<u16> = 5..=180;
/// How far ahead a pin shows, in minutes (0: always).
pub const PIN_WITHIN_MINUTES: std::ops::RangeInclusive<u16> = 0..=360;
const MAX_PINS: usize = 40;

/// How the timer pins widget looks, and whether the world boss train adds every field
/// boss up or spawning soon.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PinsLook {
    /// One of [`PIN_LAYOUTS`].
    pub layout: String,
    /// Icons' size (CSS pixels), and how many to a row.
    pub icon_size: u16,
    pub columns: u16,
    /// Each one's name under its icon.
    pub names: bool,
    /// One of [`PIN_SORTS`].
    pub sort: String,
    /// The world boss train: every field boss up, or spawning within `train_min`.
    pub train: bool,
    pub train_min: u16,
    /// A pin shows only while on (or up), or starting within this many minutes; 0, always.
    pub within_min: u16,
}

impl Default for PinsLook {
    fn default() -> Self {
        Self { layout: PIN_LAYOUTS[0].into(), icon_size: 40, columns: 6, names: true, sort: PIN_SORTS[0].into(), train: false, train_min: 30, within_min: 0 }
    }
}

impl PinsLook {
    pub fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        if !PIN_LAYOUTS.contains(&self.layout.as_str()) {
            self.layout = fixed.layout;
        }
        if !PIN_SORTS.contains(&self.sort.as_str()) {
            self.sort = fixed.sort;
        }
        self.icon_size = self.icon_size.clamp(*PIN_ICON_SIZES.start(), *PIN_ICON_SIZES.end());
        self.columns = self.columns.clamp(*PIN_COLUMNS.start(), *PIN_COLUMNS.end());
        self.train_min = self.train_min.clamp(*TRAIN_MINUTES.start(), *TRAIN_MINUTES.end());
        self.within_min = self.within_min.clamp(*PIN_WITHIN_MINUTES.start(), *PIN_WITHIN_MINUTES.end());
        self
    }
}

/// Pins as kept: an event's ID or `boss:<id>`, each once, at most [`MAX_PINS`].
pub fn clean_pins(pins: Vec<String>) -> Vec<String> {
    clean_timer_ids(pins, MAX_PINS)
}

/// The most events and field bosses starred, or with an alert.
pub const MAX_TIMER_PICKS: usize = 400;

/// Events and field bosses picked (pinned, starred, alerted) as kept: an event's ID or
/// `boss:<id>`, each once, at most `most`. What a hand-edited file or someone's setup
/// has that isn't one is dropped.
pub fn clean_timer_ids(ids: Vec<String>, most: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in ids {
        let ok = !p.is_empty() && p.len() <= 64 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ':' || c == '_');
        if ok && !out.contains(&p) && out.len() < most {
            out.push(p);
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PinsView {
    pub pins: Vec<String>,
    pub look: PinsLook,
    /// The world events the game says are on (settings → invasions from the game; none
    /// when it's off): the invasion's pin and row show its entry from them.
    pub world_events: Vec<crate::invasions::WorldEventView>,
    /// The meter hears the game (see [`crate::invasions::now`]): an invasion the game hasn't
    /// opened is shown as the schedule expects it, not as on.
    pub invasion_watch: bool,
}

fn pins_view(app: &AppState) -> PinsView {
    let s = lock(&app.settings);
    let (pins, look) = (s.timer_pins.clone(), s.pins_look.clone());
    drop(s);
    let (world_events, invasion_watch) = crate::invasions::for_pins(app);
    PinsView { pins, look, world_events, invasion_watch }
}

#[tauri::command]
pub fn timer_pins(app: State<'_, Arc<AppState>>) -> PinsView {
    pins_view(&app)
}

pub(crate) fn pins_changed(handle: &AppHandle, app: &AppState) {
    let _ = handle.emit("timer-pins", pins_view(app));
}

/// Pins (or unpins) an event or field boss to the timer pins widget.
#[tauri::command]
pub fn set_timer_pinned(handle: AppHandle, app: State<'_, Arc<AppState>>, id: String, on: bool) {
    let mut s = lock(&app.settings);
    let mut pins = std::mem::take(&mut s.timer_pins);
    pins.retain(|p| p != &id);
    if on {
        pins.push(id);
    }
    s.timer_pins = clean_pins(pins);
    s.save(&app.config_dir);
    drop(s);
    pins_changed(&handle, &app);
}

/// The pins in a new order (or some taken off).
#[tauri::command]
pub fn set_timer_pins(handle: AppHandle, app: State<'_, Arc<AppState>>, pins: Vec<String>) {
    let mut s = lock(&app.settings);
    s.timer_pins = clean_pins(pins);
    s.save(&app.config_dir);
    drop(s);
    pins_changed(&handle, &app);
}

#[tauri::command]
pub fn set_pins_look(handle: AppHandle, app: State<'_, Arc<AppState>>, look: PinsLook) -> PinsLook {
    let mut s = lock(&app.settings);
    s.pins_look = look.sanitized();
    let out = s.pins_look.clone();
    s.save(&app.config_dir);
    drop(s);
    pins_changed(&handle, &app);
    out
}

/// Stars (or unstars) an event or field boss in the world timers.
#[tauri::command]
pub fn set_timer_favourite(app: State<'_, Arc<AppState>>, id: String, on: bool) {
    let mut s = lock(&app.settings);
    s.timer_favourites.retain(|f| f != &id);
    if on {
        s.timer_favourites.push(id);
    }
    s.save(&app.config_dir);
}

/// Shows only the starred events and field bosses, or all of them.
#[tauri::command]
pub fn set_timer_favourites_only(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.timer_favourites_only = on;
    s.save(&app.config_dir);
}

/// Party cooldowns worth watching: 60 s or more, or a party-wide skill of 30 s or more.
const LONG_MS: u32 = 60_000;
const PARTY_SKILL_MS: u32 = 30_000;

/// Whether the party cooldowns list a skill by themselves: by the longer of its cooldown as
/// cast and as the data has it. As cast alone, a specialty or cooldown reduction took a skill
/// under the limit, and the cast was dropped while your own list still said "ready"
/// (Battlefield Banner: 90 s in the data, 48 to 57 s with "-30s cooldown").
fn worth_watching(cast_ms: u32, data_ms: Option<u32>, party: bool) -> bool {
    let ms = cast_ms.max(data_ms.unwrap_or(0));
    ms >= LONG_MS || (party && ms >= PARTY_SKILL_MS)
}

/// How the party cooldowns are laid out: by how many members there are, one line a skill,
/// one line a member, or a cell a member.
pub const PARTY_CD_LAYOUTS: [&str; 4] = ["auto", "list", "rows", "grid"];
/// By player, or by class, then skill, then player.
pub const PARTY_CD_GROUPS: [&str; 2] = ["player", "class"];
/// Which cooldowns show: all, those running, or those ready.
pub const PARTY_CD_SHOWS: [&str; 3] = ["all", "cooling", "ready"];
/// Where you are among them.
pub const PARTY_CD_YOU: [&str; 3] = ["first", "name", "hidden"];
/// Columns (0: as many as fit).
pub const PARTY_CD_COLUMNS: std::ops::RangeInclusive<u16> = 0..=8;
pub const PARTY_CD_SIZES: std::ops::RangeInclusive<u16> = 70..=200;
/// The most cooldowns a member shows (0: all of them).
pub const PARTY_CD_MOST: std::ops::RangeInclusive<u16> = 0..=12;
/// The most skills picked for a class.
pub const PARTY_CD_PICKS: usize = 12;
/// The shortest cooldown (by the data) a skill can be picked with: under it there's none
/// worth watching, and with none it could only ever say "ready".
const PARTY_CD_PICK_MS: u32 = 10_000;

/// The skills that can be picked: those that reach other party members, and a class's own
/// blocks and immunities. Any other's is no business of the party's.
///
/// These three lists are read off the game's data (`skill-details.json`, `effects.json`) by the
/// rule in the tests below, which hold them to it: new data that says otherwise fails there.
/// They're written out here as the settings are read before the data is, and a pick saved by an
/// older version that can't be one now goes as they are.
///
/// Whose description says "party member(s)": the effect lands on them.
const PARTY_CD_PARTY: [u32; 15] = [
    12_250_000, // Comrade in Arms
    12_320_000, // Nezekan's Shield
    13_150_000, // Frenzied Accord
    15_380_000, // Lumiel's Authority
    17_090_000, // Light of Regeneration
    17_120_000, // Radiant Recovery
    17_160_000, // Benevolence
    17_290_000, // Absolution
    17_390_000, // Summon Resurrection
    17_420_000, // Yustiel's Power
    18_120_000, // Recuperation
    18_170_000, // Healing Touch
    18_240_000, // Impeding Authority
    18_250_000, // Power of the Storm
    18_440_000, // Barrier Spell
];
/// Those that reach the party only with one of their specialties, as its description says.
const PARTY_CD_BY_SPECIALTY: [u32; 3] = [
    11_340_000, // Lifestealing Blade
    12_350_000, // Warding Strike
    17_400_000, // Earth Punishment
];
/// A guaranteed block, parry or evasion, immunity to damage, or to status effects, for the
/// caster alone; and only those seen used in our recordings, by a cast that said a cooldown or
/// charges while everyone's did (each ended in 0, which is how another player's use is told
/// now). The rest are named in the tests: no use of them has been seen in view, so nothing's
/// known of them either way, and one recorded use settles it.
const PARTY_CD_PERSONAL: [u32; 15] = [
    11_110_000, // Focused Block
    11_260_000, // Defiance
    11_380_000, // Tenaciousness
    12_110_000, // Shield of Protection
    12_260_000, // Defiance
    13_080_000, // Evasion Stance
    13_260_000, // Defiance
    14_260_000, // Defiance
    15_240_000, // Defiance
    16_200_000, // Defiance
    17_240_000, // Defiance
    17_270_000, // Salvation
    18_140_000, // Focused Defense
    18_200_000, // Defiance
    19_350_000, // Focused Block
];
/// The one of [`PARTY_CD_PERSONAL`] that reaches another party member too with one of its
/// specialties. It's still the caster's own block or immunity first, so it's listed there.
const PARTY_CD_PERSONAL_BY_SPECIALTY: u32 = 17_270_000; // Salvation

/// Whether a skill (its base ID) can be picked for the party cooldowns.
fn can_be_picked(skill: u32) -> bool {
    PARTY_CD_PARTY.contains(&skill) || PARTY_CD_BY_SPECIALTY.contains(&skill) || PARTY_CD_PERSONAL.contains(&skill)
}

/// How the party cooldowns widget looks, and what it shows (settings beside it on the
/// overlay).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PartyCooldownsLook {
    /// One of [`PARTY_CD_LAYOUTS`].
    pub layout: String,
    /// One of [`PARTY_CD_GROUPS`].
    pub group: String,
    /// List and grid: how many columns ([`PARTY_CD_COLUMNS`]).
    pub columns: u16,
    /// In percent.
    pub size: u16,
    pub names: bool,
    /// Names in their class's colour.
    pub class_colours: bool,
    /// One of [`PARTY_CD_SHOWS`].
    pub show: String,
    /// Only the skills that affect the party: of picked ones, all but the personal
    /// ([`PARTY_CD_PERSONAL`]).
    pub party_only: bool,
    /// The longest so many of each member ([`PARTY_CD_MOST`]).
    pub most: u16,
    /// One of [`PARTY_CD_YOU`].
    pub you: String,
    /// The time left on the icons.
    pub times: bool,
    /// The skills picked for each class (its code as text), in order, the personal ones last:
    /// base IDs. A class with none here has them chosen by themselves (see
    /// [`worth_watching`]).
    pub tracked: std::collections::BTreeMap<String, Vec<u32>>,
}

impl Default for PartyCooldownsLook {
    fn default() -> Self {
        Self {
            layout: PARTY_CD_LAYOUTS[0].into(),
            group: PARTY_CD_GROUPS[0].into(),
            columns: 0,
            size: 100,
            names: true,
            class_colours: true,
            show: PARTY_CD_SHOWS[0].into(),
            party_only: false,
            most: 0,
            you: PARTY_CD_YOU[0].into(),
            times: true,
            tracked: Default::default(),
        }
    }
}

/// The skills picked for each class as they can be: a class there is, its own skills (each
/// button's base ID, once) that can be picked, at most [`PARTY_CD_PICKS`] of both kinds
/// together, the personal ones after the party's. A class left with none has no picks.
fn picks_clean(picked: std::collections::BTreeMap<String, Vec<u32>>) -> std::collections::BTreeMap<String, Vec<u32>> {
    let mut out = std::collections::BTreeMap::new();
    for (class, skills) in picked {
        let Some(code) = class.trim().parse::<u32>().ok().filter(|c| meter_core::classes::class_name(*c).is_some()) else { continue };
        let mut kept: Vec<u32> = Vec::new();
        for s in skills.into_iter().map(meter_core::cooldowns::base).filter(|s| s / 1_000_000 == code && can_be_picked(*s)) {
            if !kept.contains(&s) && kept.len() < PARTY_CD_PICKS {
                kept.push(s);
            }
        }
        kept.sort_by_key(|s| PARTY_CD_PERSONAL.contains(s));
        if !kept.is_empty() {
            out.insert(code.to_string(), kept);
        }
    }
    out
}

impl PartyCooldownsLook {
    pub fn sanitized(mut self) -> Self {
        for (now, choices) in [(&mut self.layout, &PARTY_CD_LAYOUTS[..]), (&mut self.group, &PARTY_CD_GROUPS), (&mut self.show, &PARTY_CD_SHOWS), (&mut self.you, &PARTY_CD_YOU)] {
            if !choices.contains(&now.as_str()) {
                *now = choices[0].into();
            }
        }
        for (now, range) in [(&mut self.columns, PARTY_CD_COLUMNS), (&mut self.size, PARTY_CD_SIZES), (&mut self.most, PARTY_CD_MOST)] {
            *now = (*now).clamp(*range.start(), *range.end());
        }
        self.tracked = picks_clean(std::mem::take(&mut self.tracked));
        self
    }

    /// The skills picked for a class, if any.
    fn picks(&self, class: Option<u32>) -> Option<&[u32]> {
        self.tracked.get(&class?.to_string()).filter(|p| !p.is_empty()).map(Vec::as_slice)
    }

    fn by_class(&self) -> bool {
        self.group == PARTY_CD_GROUPS[1]
    }
}

#[tauri::command]
pub fn party_cooldowns_look(app: State<'_, Arc<AppState>>) -> PartyCooldownsLook {
    lock(&app.settings).party_cooldowns_look.clone()
}

#[tauri::command]
pub fn set_party_cooldowns_look(handle: AppHandle, app: State<'_, Arc<AppState>>, look: PartyCooldownsLook) -> PartyCooldownsLook {
    let mut s = lock(&app.settings);
    s.party_cooldowns_look = look.sanitized();
    let out = s.party_cooldowns_look.clone();
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("party-cooldowns-look", out.clone());
    out
}

/// The party cooldowns widget: its members, and how it groups them.
#[derive(Serialize)]
pub struct PartyCooldowns {
    /// By class, then skill, then player (else by player).
    pub by_class: bool,
    /// How many members there are to list, those with nothing to show now too: what the
    /// auto layout goes by, so that it doesn't change as cooldowns run out.
    pub people: u32,
    pub members: Vec<MemberCooldowns>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MemberCooldowns {
    pub entity: u64,
    pub name: String,
    pub class_code: Option<u32>,
    pub class_name: Option<&'static str>,
    pub is_self: bool,
    /// Of their cooldowns (party skills only, when that's picked), how many are ready and
    /// how many there are: `skills` can leave some out.
    pub ready: u32,
    pub total: u32,
    pub skills: Vec<PartySkill>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PartySkill {
    pub skill: u32,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    pub remaining_ms: u32,
    /// How long its cooldown is: as the data has it, or yours as cast. What they're ordered by,
    /// so it's the same whatever takes off it now.
    pub duration_ms: u32,
    /// How long the one running is in all, for the bar: a member's less than that by what's off
    /// it ([`meter_core::cooldowns::CasterCooldown::timed`]).
    pub full_ms: u32,
    /// Of one its player has several uses of, how many are still to come back. The first of
    /// them has (`remaining_ms` 0), or that's its time. 0 for any other, cooling or not.
    pub running: u8,
    /// It affects the party (its description says so).
    pub party: bool,
    /// Picked, and a block or immunity of their own ([`PARTY_CD_PERSONAL`]). (One chosen by
    /// itself isn't told apart.)
    pub personal: bool,
    /// Picked for their class, and they haven't been seen using it: they may not have it, or
    /// it may be cooling, so it isn't said to be ready (`remaining_ms` is 0 all the same).
    pub unseen: bool,
    /// Its place among the skills picked for their class (None: chosen by itself).
    pub place: Option<u32>,
}

impl PartySkill {
    /// It reads "ready": it isn't cooling, or of several uses one has come back since the last.
    fn ready(&self) -> bool {
        !self.unseen && self.remaining_ms == 0
    }
}

/// What the game's data says of a skill, for the party cooldowns.
#[derive(Debug, Clone, Default)]
struct SkillFacts {
    name: Option<String>,
    icon_key: Option<u32>,
    party: bool,
    stigma: bool,
    length: Option<DataLength>,
}

impl SkillFacts {
    fn of(data: &crate::gamedata::GameData, skill: u32) -> Self {
        let (name, icon_key) = data.skill_meta(skill);
        let details = data.skill_details(skill);
        let says = |key: &str| details.as_ref().and_then(|d| d.get(key)?.as_str());
        let party = says("desc").is_some_and(|s| s.to_lowercase().contains("party"));
        // (A few Elementalist skills are named only there.)
        let name = name.or_else(|| says("name").map(str::to_string));
        Self { name, icon_key, party, stigma: data.is_stigma(skill), length: details.as_ref().and_then(DataLength::of) }
    }

    /// The one a skill is judged long enough by: the last level's.
    fn last_ms(&self) -> Option<u32> {
        self.length.as_ref().map(|l| l.last_ms)
    }
}

/// A cooldown as the widget has it.
struct Timed {
    remaining_ms: u32,
    duration_ms: u32,
    full_ms: u32,
    running: u8,
}

/// A cooldown's time left ([`meter_core::cooldowns::CasterCooldown::timed`]), `less` what its
/// player has less of every cooldown. Its length is the data's, with none of that off.
fn timed(c: &meter_core::cooldowns::CasterCooldown, facts: &SkillFacts, less: u32) -> Option<Timed> {
    let (remaining_ms, full_ms, running) = c.timed(facts.length.as_ref(), less)?;
    let data = facts.length.as_ref().filter(|_| c.since_ms.is_some());
    Some(Timed { remaining_ms, duration_ms: data.map_or(full_ms, |l| l.as_cast(c.skill)), full_ms, running })
}

/// Everyone's cooldowns: for a class with skills picked, those, in order; for the others,
/// the ones worth watching. `yours`: your skill list (empty: not known yet), and `ready`
/// those of it that are ready until used ([`ready_from_the_start`]).
fn cooldowns_of(people: &[meter_core::meter::PartyCooldowns], yours: &[u32], ready: &[meter_core::cooldowns::CasterCooldown], look: &PartyCooldownsLook, facts: impl Fn(u32) -> SkillFacts) -> Vec<MemberCooldowns> {
    use meter_core::cooldowns::{base, less_of};
    let mut out = Vec::new();
    for p in people {
        let mut skills: Vec<PartySkill> = Vec::new();
        // (Yours are told, with everything off.)
        let less = if p.is_self { 0 } else { less_of(&p.skills, |skill| facts(skill).length) };
        if let Some(picks) = look.picks(p.class_code) {
            for (place, &pick) in picks.iter().enumerate() {
                let f = facts(pick);
                let seen = p.skills.iter().find(|c| base(c.skill) == pick);
                let used = seen.and_then(|c| timed(c, &f, less));
                // Yours, by your skill list: a stigma that isn't in it isn't equipped, so not
                // yours to use now.
                let have = p.is_self && yours.iter().any(|s| base(*s) == pick);
                if p.is_self && !yours.is_empty() && !have && f.stigma && used.as_ref().is_none_or(|t| t.remaining_ms == 0) {
                    continue;
                }
                let unseen = used.is_none() && !have;
                let first = f.length.as_ref().map_or(0, |l| l.first_ms);
                let Timed { remaining_ms, duration_ms, full_ms, running } = used.unwrap_or(Timed { remaining_ms: 0, duration_ms: first, full_ms: first, running: 0 });
                skills.push(PartySkill { skill: pick, name: f.name, icon_key: f.icon_key, remaining_ms, duration_ms, full_ms, running, party: f.party, personal: PARTY_CD_PERSONAL.contains(&pick), unseen, place: Some(place as u32) });
            }
        } else {
            // The skills used this session, then yours not used yet: one that was, and isn't
            // worth watching, isn't told as ready either.
            let not_used = ready.iter().filter(|r| p.is_self && !p.skills.iter().any(|c| base(c.skill) == base(r.skill)));
            for c in p.skills.iter().chain(not_used) {
                let f = facts(c.skill);
                // (By the cooldown it was cast with, or the data's alone where that wasn't said.)
                let Some(Timed { remaining_ms, duration_ms, full_ms, running }) = timed(c, &f, less).filter(|_| worth_watching(c.duration_ms, f.last_ms(), f.party)) else { continue };
                skills.push(PartySkill { skill: c.skill, name: f.name, icon_key: f.icon_key, remaining_ms, duration_ms, full_ms, running, party: f.party, personal: false, unseen: false, place: None });
            }
        }
        if skills.is_empty() {
            continue;
        }
        let class_name = p.class_code.and_then(meter_core::classes::class_name);
        // A member whose name we haven't seen yet goes by their class.
        let name = p.name.clone().unwrap_or_else(|| match class_name {
            _ if p.is_self => format!("You (#{})", p.entity),
            Some(class) => class.into(),
            None => format!("#{}", p.entity),
        });
        out.push(MemberCooldowns { entity: p.entity, name, class_code: p.class_code, class_name, is_self: p.is_self, ready: 0, total: 0, skills });
    }
    out
}

/// The members as the look has them: which cooldowns of each (longest first, or as they were
/// picked), in what order, and without those who have none to show. With how many there were
/// to list. Picked skills show however many they are, and with only the party's asked for, all
/// but the personal ones.
fn cooldowns_arranged(mut members: Vec<MemberCooldowns>, look: &PartyCooldownsLook) -> (u32, Vec<MemberCooldowns>) {
    members.retain(|m| !(m.is_self && look.you == "hidden"));
    for m in &mut members {
        m.skills.retain(|s| !look.party_only || if s.place.is_some() { !s.personal } else { s.party });
        (m.ready, m.total) = (m.skills.iter().filter(|s| s.ready()).count() as u32, m.skills.len() as u32);
    }
    members.retain(|m| m.total > 0);
    let people = members.len() as u32;
    for m in &mut members {
        m.skills.retain(|s| match look.show.as_str() {
            "cooling" => s.remaining_ms > 0,
            "ready" => s.ready(),
            _ => true,
        });
        if m.skills.iter().any(|s| s.place.is_some()) {
            continue;
        }
        m.skills.sort_by_key(|s| std::cmp::Reverse(s.duration_ms));
        if look.most > 0 {
            m.skills.truncate(look.most.into());
        }
    }
    members.retain(|m| !m.skills.is_empty());
    let first = |m: &MemberCooldowns| m.is_self && look.you == "first";
    members.sort_by(|a, b| first(b).cmp(&first(a)).then_with(|| a.name.cmp(&b.name)));
    (people, members)
}

/// Your own skills, as ready ones, from the game's list of them, with the data's cooldowns.
/// One that gets shorter with the skill's level is a list there (level 1's, the top one's);
/// the app doesn't know your levels, so level 1's stands in until you've cast it: from then
/// on the cast's own counts, long enough to be listed or not.
fn ready_from_the_start(data: &crate::gamedata::GameData, me: Option<u64>, yours: &[u32], cast: &[u32]) -> Vec<meter_core::cooldowns::CasterCooldown> {
    let of = |&skill: &u32| {
        let (first, last) = data_cooldowns_ms(&data.skill_details(skill)?)?;
        if first != last && cast.contains(&meter_core::cooldowns::base(skill)) {
            return None;
        }
        Some(meter_core::cooldowns::CasterCooldown { entity: me?, skill, duration_ms: first, ..Default::default() })
    };
    yours.iter().filter_map(of).collect()
}

/// Your party's cooldowns (you included), as the widget's look has them: the skills picked for
/// a class, else the long ones. Your own long-cooldown skills are listed from the game's list
/// of your skills, ready until used.
#[tauri::command]
pub fn party_cooldowns(app: State<'_, Arc<AppState>>) -> PartyCooldowns {
    let look = lock(&app.settings).party_cooldowns_look.clone();
    let now = app.engine.now();
    let (people, me, yours, cast) = {
        let m = app.engine.meter();
        (m.party_cooldowns(now), m.self_entity(), m.your_skills().to_vec(), m.your_cast_skills())
    };
    let all = {
        let data = lock(&app.data);
        let ready = ready_from_the_start(&data, me, &yours, &cast);
        cooldowns_of(&people, &yours, &ready, &look, |skill| SkillFacts::of(&data, skill))
    };
    let (people, members) = cooldowns_arranged(all, &look);
    PartyCooldowns { by_class: look.by_class(), people, members }
}

/// A skill that can be picked for the party cooldowns.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ClassSkill {
    pub id: u32,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    pub stigma: bool,
    /// By the data, at its first level (its longest).
    pub cooldown_s: f64,
    /// A block or immunity of the player's own ([`PARTY_CD_PERSONAL`]); else it reaches the
    /// party.
    pub personal: bool,
    /// It reaches the party only with one of its specialties (a personal one: another party
    /// member too).
    pub by_specialty: bool,
    /// Shown when none are picked.
    pub auto: bool,
}

/// A class's skills that can be picked ([`can_be_picked`]), by ID.
fn class_skills_of(data: &crate::gamedata::GameData, class: u32) -> Vec<ClassSkill> {
    let skills = data.class_skills(class).into_iter().filter(|(id, _)| can_be_picked(*id)).map(|(id, _)| (id, SkillFacts::of(data, id)));
    skills
        .filter_map(|(id, f)| {
            let first = f.length.as_ref().map(|l| l.first_ms).filter(|first| *first >= PARTY_CD_PICK_MS)?;
            let auto = worth_watching(0, f.last_ms(), f.party);
            Some(ClassSkill { id, name: f.name, icon_key: f.icon_key, stigma: f.stigma, cooldown_s: f64::from(first) / 1000.0, personal: PARTY_CD_PERSONAL.contains(&id), by_specialty: PARTY_CD_BY_SPECIALTY.contains(&id) || id == PARTY_CD_PERSONAL_BY_SPECIALTY, auto })
        })
        .collect()
}

/// A class's skills that can be picked for the party cooldowns, any class's (the action bars'
/// are yours alone).
#[tauri::command]
pub fn class_skills(app: State<'_, Arc<AppState>>, class: u32) -> Vec<ClassSkill> {
    class_skills_of(&lock(&app.data), class)
}

/// Odyle energy, the other content tickets and who holds the Abyss artifacts, for the world
/// timers window.
#[derive(Serialize)]
pub struct ContentsView {
    /// Basic and charged Odyle energy.
    pub odyle: Option<(u32, u32)>,
    pub tickets: Vec<TicketRow>,
    /// When the tickets were last sent (ms since 1970; 0 never).
    pub tickets_ms: u64,
    pub abyss: Vec<ArtifactRow>,
    pub abyss_ms: u64,
    /// The dungeon you're in: its time limit, or the time after its last boss.
    pub dungeon: Option<meter_core::dungeon::DungeonClock>,
    /// How many of the artifacts your faction holds, and until when (None: turned off).
    pub faction: Option<crate::corridor::FactionArtifacts>,
}

#[derive(Serialize)]
pub struct TicketRow {
    pub id: u32,
    /// The name you gave it, else the game data's (the game's messages don't name them).
    pub name: Option<String>,
    /// How the name is known: "yours", "confirmed" or "likely".
    pub known: Option<&'static str>,
    /// Entries left and charged (a count the game leaves out is 0).
    pub count: u32,
    pub charged: u32,
    /// A time ticket's time left (ms), as sent.
    pub time_ms: Option<u64>,
}

#[derive(Serialize)]
pub struct ArtifactRow {
    pub id: u32,
    pub name: &'static str,
    /// 1 or 2.
    pub layer: u32,
    /// "Elyos", "Asmodians" or None (nobody).
    pub owner: Option<&'static str>,
    /// When the layer's holding resets (ms since 1970).
    pub until_ms: Option<u64>,
}

/// The artifacts by id (A2Tools' notes, from the game's AbyssArtifact table).
fn artifact_name(id: u32) -> &'static str {
    match id % 1000 {
        1 => "Reshanta's Root",
        2 => "Sulfur Tree Island",
        3 => "Archipelago of Siel's Wings",
        _ => "artifact",
    }
}

/// Your Odyle energy as the game last sent it: basic and charged.
pub fn odyle(app: &AppState) -> Option<(u32, u32)> {
    let c = lock(&app.contents);
    c.tickets.get(&meter_core::contents::ODYLE_ENERGY).map(|t| (t.count.unwrap_or(0), t.charged.unwrap_or(0)))
}

#[tauri::command]
pub fn contents(app: State<'_, Arc<AppState>>) -> ContentsView {
    use meter_core::contents::{ASMODIANS, ELYOS, ODYLE_ENERGY};
    let dungeon = app.engine.meter().dungeon_clock();
    let odyle = odyle(&app);
    let mut names = crate::tickets::names(&app);
    // Your server, and so your faction, unless the block is off (a statement of its own:
    // your_server takes the settings' lock too).
    let shown = lock(&app.settings).faction_artifacts;
    let server = shown.then(|| crate::inspect::your_server(&app));
    let c = lock(&app.contents);
    let tickets = c
        .tickets
        .values()
        .filter(|t| t.id != ODYLE_ENERGY)
        .map(|t| {
            let (name, known) = names.remove(&t.id).map_or((None, None), |(n, k)| (Some(n), Some(k)));
            TicketRow { id: t.id, name, known, count: t.left(), charged: t.charged_left(), time_ms: t.time_ms }
        })
        .collect();
    let abyss = c
        .artifacts
        .values()
        .map(|a| {
            let layer = a.id / 1000;
            ArtifactRow {
                id: a.id,
                name: artifact_name(a.id),
                layer,
                owner: match a.owner {
                    ELYOS => Some("Elyos"),
                    ASMODIANS => Some("Asmodians"),
                    _ => None,
                },
                until_ms: c.sieges.get(&(layer * 1000 + 1)).and_then(|s| s.until_ms),
            }
        })
        .collect();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let faction = server.map(|server| crate::corridor::faction_artifacts(&c.sieges, &c.artifacts, &c.abyss_seen, c.abyss_ms, server, now));
    ContentsView { odyle, tickets, tickets_ms: c.tickets_ms, abyss, abyss_ms: c.abyss_ms, dungeon, faction }
}

#[tauri::command]
pub fn rename_ticket(app: State<'_, Arc<AppState>>, id: u32, name: String) {
    lock(&app.tickets).rename(id, &name);
}

/// A dummy run for the history window, its skills named.
#[derive(Serialize)]
pub struct DummyRunRow {
    #[serde(flatten)]
    run: crate::dummy::DummyRun,
    skill_names: Vec<Option<String>>,
    /// The names of its skill intervals' rows, in their order.
    interval_names: Vec<Option<String>>,
}

/// Your training dummy runs (newest first), and dummy mode's settings.
#[derive(Serialize)]
pub struct DummyRuns {
    runs: Vec<DummyRunRow>,
    on: bool,
    run_s: u32,
    lengths: &'static [u32],
    label: String,
}

#[tauri::command]
pub fn dummy_runs(app: State<'_, Arc<AppState>>) -> DummyRuns {
    let data = lock(&app.data);
    let runs = lock(&app.dummy)
        .runs()
        .iter()
        .map(|r| DummyRunRow {
            skill_names: r.skills.iter().map(|s| data.skill_meta(s.skill).0).collect(),
            interval_names: r.intervals.iter().flat_map(|i| &i.rows).map(|row| data.skill_meta(row.skill).0).collect(),
            run: r.clone(),
        })
        .collect();
    let s = lock(&app.settings);
    DummyRuns { runs, on: s.dummy_mode, run_s: s.dummy_run_s, lengths: &crate::dummy::RUN_LENGTHS, label: s.dummy_label.clone() }
}

/// Two runs compared (`a` the earlier), with skill names.
#[derive(Serialize)]
pub struct DummyComparison {
    #[serde(flatten)]
    comparison: crate::dummy::Comparison,
    skill_names: Vec<Option<String>>,
    /// The names of its buttons, in their order.
    button_names: Vec<Option<String>>,
}

#[tauri::command]
pub fn compare_dummy_runs(app: State<'_, Arc<AppState>>, a: u64, b: u64) -> Result<DummyComparison, String> {
    let book = lock(&app.dummy);
    let find = |id: u64| book.runs().iter().find(|r| r.ended_ms == id).ok_or("no such run");
    let (mut x, mut y) = (find(a)?, find(b)?);
    if x.ended_ms > y.ended_ms {
        std::mem::swap(&mut x, &mut y);
    }
    let comparison = crate::dummy::compare(x, y);
    let data = lock(&app.data);
    let skill_names = comparison.skills.iter().map(|(s, _, _)| data.skill_meta(*s).0).collect();
    let button_names = comparison.buttons.iter().map(|b| data.skill_meta(b.skill).0).collect();
    Ok(DummyComparison { comparison, skill_names, button_names })
}

#[tauri::command]
pub fn label_dummy_run(app: State<'_, Arc<AppState>>, id: u64, label: String) -> bool {
    lock(&app.dummy).label(id, &label)
}

#[tauri::command]
pub fn delete_dummy_run(app: State<'_, Arc<AppState>>, id: u64) {
    lock(&app.dummy).remove(id);
}

#[tauri::command]
pub fn set_dummy_mode(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.dummy_mode = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_dummy_run_length(app: State<'_, Arc<AppState>>, seconds: u32) -> Result<(), String> {
    if !crate::dummy::RUN_LENGTHS.contains(&seconds) {
        return Err(format!("{seconds} s isn't one of the run lengths"));
    }
    let mut s = lock(&app.settings);
    s.dummy_run_s = seconds;
    s.save(&app.config_dir);
    Ok(())
}

/// The label new dummy runs get (empty: none).
#[tauri::command]
pub fn set_dummy_label(app: State<'_, Arc<AppState>>, label: String) {
    let mut s = lock(&app.settings);
    s.dummy_label = label.trim().chars().take(40).collect();
    s.save(&app.config_dir);
}

/// A pet for the pet tracker: its progress, where it's found, and its mobs in view.
#[derive(Serialize)]
pub struct PetRow {
    id: u32,
    name: String,
    genus: Option<String>,
    /// 0: not summoned yet; None until the game has sent your pets.
    level: Option<u32>,
    /// Toward its next level.
    souls: Option<u32>,
    /// Souls its next level takes (None at the top level).
    need: Option<u32>,
    found_in: Vec<String>,
    tracked: bool,
    /// Its mobs in view now.
    in_view: u32,
}

#[derive(Serialize)]
pub struct PetTracker {
    /// The game has sent this character's pets (at login, or saved from before).
    synced: bool,
    character: Option<String>,
    nearest: bool,
    pets: Vec<PetRow>,
}

/// Every pet (the map lists them all).
#[tauri::command]
pub fn pet_tracker(app: State<'_, Arc<AppState>>) -> PetTracker {
    pets_view(&app, false)
}

/// The pets the overlay's widget can show, for its question every second: the ones you
/// track, and the ones whose mobs are in view. (All two hundred and where each is found came
/// to 41 KB a second.)
pub fn pets_shown(app: &AppState) -> PetTracker {
    pets_view(app, true)
}

fn pets_view(app: &AppState, shown_only: bool) -> PetTracker {
    // Each pet's mobs in view: how many.
    let (state, mobs) = {
        let mut meter = app.engine.meter();
        let state = meter.pets().state();
        let positions = meter.positions();
        // Mobs in view (the registry keeps those that left, to name past fights), wild ones
        // only: players' summons give no souls.
        let registry = meter.registry();
        let mobs: Vec<u32> =
            registry.mobs().filter(|(id, _)| registry.owner_of(*id).is_none() && positions.of(*id).is_some()).map(|(_, kind)| kind).collect();
        (state, mobs)
    };
    let data = lock(&app.data);
    let mut near: std::collections::HashMap<u32, u32> = std::collections::HashMap::new();
    for kind in mobs {
        if let Some(pet) = data.pet_of_mob(kind) {
            *near.entry(pet).or_insert(0) += 1;
        }
    }
    let character = lock(&app.profile).name.clone();
    let s = lock(&app.settings);
    let tracked = character.as_ref().and_then(|c| s.tracked_pets.get(c)).cloned().unwrap_or_default();
    let pets = data
        .all_pets()
        .filter(|p| !shown_only || tracked.contains(&p.id) || near.contains_key(&p.id))
        .map(|p| {
            let level = state.as_ref().map(|st| st.levels.get(&p.id).copied().unwrap_or(0));
            let souls = state.as_ref().map(|st| st.souls.get(&p.id).copied().unwrap_or(0));
            let need = level.and_then(|l| meter_core::pets::SOULS_PER_LEVEL.get(l as usize).copied());
            let in_view = near.get(&p.id).copied().unwrap_or(0);
            PetRow {
                id: p.id,
                name: p.name.to_string(),
                genus: p.genus.map(str::to_string),
                level,
                souls,
                need,
                found_in: p.found_in.to_vec(),
                tracked: tracked.contains(&p.id),
                in_view,
            }
        })
        .collect();
    PetTracker { synced: state.is_some(), character, nearest: s.pet_tracker_nearest, pets }
}

/// The pet map window's data: where each pet's mobs spawn, per map (`pet-map.json`).
#[tauri::command]
pub fn pet_map(app: State<'_, Arc<AppState>>) -> Option<serde_json::Value> {
    lock(&app.data).pet_map()
}

/// A pet map's picture (its `image.file`), as a data URL.
#[tauri::command]
pub fn pet_map_image(app: State<'_, Arc<AppState>>, file: String) -> Option<String> {
    lock(&app.data).pet_map_image(&file)
}

/// The map window's gathering side: where each material is, per map (`gather-map.json`).
#[tauri::command]
pub fn gather_map(app: State<'_, Arc<AppState>>) -> Option<serde_json::Value> {
    lock(&app.data).gather_map()
}

/// A material's icon (its `icon`), as a data URL.
#[tauri::command]
pub fn gather_icon(app: State<'_, Arc<AppState>>, file: String) -> Option<String> {
    lock(&app.data).gather_icon(&file)
}

/// Where you are for the pet map: the map (the game's ID) and x, y in metres.
#[derive(Serialize)]
pub struct PetMapMe {
    map: Option<u32>,
    at: Option<[f32; 2]>,
    exact: bool,
}

#[tauri::command]
pub fn pet_map_me(app: State<'_, Arc<AppState>>) -> PetMapMe {
    let now = app.engine.now();
    let meter = app.engine.meter();
    let positions = meter.positions();
    let me = positions.me(now);
    PetMapMe {
        map: positions.map(),
        at: me.map(|m| [m.pos[0] / 100.0, m.pos[1] / 100.0]),
        exact: me.is_some_and(|m| m.exact),
    }
}

/// Tracks a pet for your character, or stops.
#[tauri::command]
pub fn set_pet_tracked(app: State<'_, Arc<AppState>>, id: u32, on: bool) -> Result<(), String> {
    let character = lock(&app.profile).name.clone().ok_or("log in to a character first")?;
    if on && app.engine.meter().pets().maxed(id) {
        return Err("it's at max level already".into());
    }
    let mut s = lock(&app.settings);
    let list = s.tracked_pets.entry(character).or_default();
    list.retain(|p| *p != id);
    if on {
        list.push(id);
    }
    s.save(&app.config_dir);
    Ok(())
}

/// A tracked pet that reaches the top level stops being tracked: there's nothing left to
/// get for it.
pub fn untrack_maxed(app: &AppState, character: &str, pets: &meter_core::pets::Pets) {
    let mut s = lock(&app.settings);
    let Some(list) = s.tracked_pets.get_mut(character) else { return };
    let before = list.len();
    list.retain(|&p| !pets.maxed(p));
    if list.len() != before {
        s.save(&app.config_dir);
    }
}

#[tauri::command]
pub fn set_pet_tracker_nearest(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.pet_tracker_nearest = on;
    s.save(&app.config_dir);
}

/// Your HP, MP and cast now (the player bars widget), the cast's skill named.
#[tauri::command]
pub fn self_bars(app: State<'_, Arc<AppState>>) -> Option<meter_core::meter::SelfBars> {
    let meter = app.engine.meter();
    let mut bars = meter.self_bars()?;
    let data = lock(&app.data);
    if let Some(c) = bars.cast.as_mut() {
        (c.skill_name, c.icon_key) = data.skill_meta(c.skill);
        // A charge: sooner at its top level with the skill's speed specialty.
        // (A cast the game starts as one has its own length and no levels.)
        if let Some(charge) = c.charge.as_mut() {
            match data.held_cast_ms(c.skill) {
                Some(ms) => (c.cast_ms, charge.levels) = (ms, 1),
                None => c.cast_ms = (c.cast_ms as f32 * data.charge_time_factor(c.skill)).round() as u32,
            }
            c.remaining_ms = c.cast_ms.saturating_sub(charge.elapsed_ms);
        }
    }
    // Your shields: the skills the game data says give one.
    let me = meter.registry().self_id();
    bars.shield = me.map(|e| meter.shields_on(e, &|s| data.is_shield_skill(s))).filter(|s| *s > 0);
    Some(bars)
}

// ---------------------------------------------------------------- party frames

pub const PARTY_LAYOUTS: [&str; 2] = ["grid", "list"];
/// What a tile's HP says: the share, the value, or nothing.
pub const PARTY_HP_TEXTS: [&str; 3] = ["percent", "value", "none"];
/// What a tile's HP is filled in: the member's class colour, the HP bars' colour or the
/// accent (both of the appearance's).
pub const PARTY_FILLS: [&str; 3] = ["class", "hp", "accent"];
/// The effects on each tile: none, the buffs you put on them, their debuffs, or both.
pub const PARTY_EFFECTS: [&str; 4] = ["none", "mine", "debuffs", "both"];
/// Their order: as the party has them, the lowest HP first, by class, or who needs a
/// cleanse first and then the lowest HP.
pub const PARTY_SORTS: [&str; 4] = ["roster", "hp", "class", "need"];
/// Whether a tile marks a debuff a cleanse can take off: never, or one known to (seen in
/// our recordings, or by the app itself: see `cleanse`).
pub const PARTY_CLEANSE_MARKS: [&str; 2] = ["off", "known"];
/// Incoming damage: what a member took from mobs in this long, up to now.
const INCOMING_US: u64 = 3_000_000;
pub const PARTY_COLUMNS: std::ops::RangeInclusive<u16> = 0..=8;
pub const PARTY_SIZES: std::ops::RangeInclusive<u16> = 70..=200;
/// At most this many effects on a tile.
const PARTY_EFFECTS_MAX: usize = 6;
/// An effect this long or longer shows with no time.
const ENDLESS_MS: u32 = 60 * 60 * 1000;

/// How the party frames look (settings beside them on the overlay).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PartyLook {
    /// One of [`PARTY_LAYOUTS`].
    pub layout: String,
    /// Tiles to a row (grid; 0: as many as fit).
    pub columns: u16,
    /// In percent.
    pub size: u16,
    /// One of [`PARTY_FILLS`].
    pub fill: String,
    /// One of [`PARTY_HP_TEXTS`].
    pub hp_text: String,
    pub names: bool,
    /// One of [`PARTY_EFFECTS`].
    pub effects: String,
    /// One of [`PARTY_SORTS`].
    pub sort: String,
    /// A member's HP yellow from half, red from a fifth.
    pub hp_warn: bool,
    /// HP lost stays a moment as a pale trail.
    pub trail: bool,
    /// The one your target is attacking, outlined.
    pub target_mark: bool,
    /// One of [`PARTY_CLEANSE_MARKS`]: a member with a debuff a cleanse can take off,
    /// outlined, and the debuff ringed.
    pub cleanse_mark: String,
    /// A tile flashes when a cleanse takes something off them.
    pub cleanse_flash: bool,
    /// The damage each took from mobs in the last 3 s, in red.
    pub incoming: bool,
}

impl Default for PartyLook {
    fn default() -> Self {
        Self {
            layout: PARTY_LAYOUTS[0].into(),
            columns: 0,
            size: 100,
            fill: PARTY_FILLS[0].into(),
            hp_text: PARTY_HP_TEXTS[0].into(),
            names: true,
            effects: "both".into(),
            sort: PARTY_SORTS[0].into(),
            hp_warn: false,
            trail: false,
            target_mark: true,
            cleanse_mark: PARTY_CLEANSE_MARKS[0].into(),
            cleanse_flash: false,
            incoming: false,
        }
    }
}

impl PartyLook {
    pub fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        let keep = |choices: &[&str], v: String, d: String| if choices.contains(&v.as_str()) { v } else { d };
        self.layout = keep(&PARTY_LAYOUTS, self.layout, fixed.layout);
        self.fill = keep(&PARTY_FILLS, self.fill, fixed.fill);
        self.hp_text = keep(&PARTY_HP_TEXTS, self.hp_text, fixed.hp_text);
        self.effects = keep(&PARTY_EFFECTS, self.effects, fixed.effects);
        self.sort = keep(&PARTY_SORTS, self.sort, fixed.sort);
        self.cleanse_mark = keep(&PARTY_CLEANSE_MARKS, self.cleanse_mark, fixed.cleanse_mark);
        self.columns = self.columns.clamp(*PARTY_COLUMNS.start(), *PARTY_COLUMNS.end());
        self.size = self.size.clamp(*PARTY_SIZES.start(), *PARTY_SIZES.end());
        self
    }
}

#[tauri::command]
pub fn party_look(app: State<'_, Arc<AppState>>) -> PartyLook {
    lock(&app.settings).party_look.clone()
}

#[tauri::command]
pub fn set_party_look(handle: AppHandle, app: State<'_, Arc<AppState>>, look: PartyLook) -> PartyLook {
    let mut s = lock(&app.settings);
    s.party_look = look.sanitized();
    let out = s.party_look.clone();
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("party-look", out.clone());
    out
}

/// A buff or debuff on a party member's tile.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FrameEffect {
    pub effect: u32,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    /// None: no set length (or an hour or more).
    pub remaining_ms: Option<u32>,
    pub duration_ms: u32,
    pub stacks: u32,
    /// Put on them by something that isn't a player (or one a cleanse can take off).
    pub debuff: bool,
    /// A cleanse can take it off (with the cleanse mark on).
    pub cleansable: bool,
}

/// A party member's frame: what the meter knows of them, the effects to show, and whether
/// your target is attacking them.
#[derive(Debug, Serialize)]
pub struct FrameView {
    #[serde(flatten)]
    pub frame: meter_core::meter::PartyFrame,
    pub effects: Vec<FrameEffect>,
    pub targeted: bool,
    /// Something a cleanse can take off is on them (with the cleanse mark on).
    pub cleanse_need: bool,
    /// When a cleanse last took something off them, in the last couple of seconds (ms by
    /// the capture's clock: the same for as long as it's told, so the page flashes once).
    pub cleansed: Option<u64>,
    /// The damage they took from mobs in the last 3 s (with incoming damage on).
    pub incoming: Option<u64>,
}

/// Your party as frames (the party frames widget).
#[tauri::command]
pub fn party_frames(app: State<'_, Arc<AppState>>) -> Vec<FrameView> {
    let now = app.engine.now();
    let look = lock(&app.settings).party_look.clone();
    let which = look.effects;
    // What cleanses can take off: only with the mark on, when what it sees cleansed is
    // learned too. Taken before the meter: the first time, it reads its file, and the
    // capture mustn't wait on the meter for a disk. (Nothing takes it with the meter held.)
    let mut learner = (look.cleanse_mark != PARTY_CLEANSE_MARKS[0]).then(|| crate::cleanse::learner(&app.config_dir));
    let meter = app.engine.meter();
    let data = lock(&app.data);
    let me = meter.self_entity();
    if let Some(l) = learner.as_mut() {
        l.learn(meter.effects(), &data.cleansable, |e| meter.registry().in_party(e));
    }
    let cleansable = |effect: u32| learner.as_ref().is_some_and(|l| l.knows(&data.cleansable, effect));
    let cleansed = if look.cleanse_flash { crate::cleanse::cleansed(&meter.effects().skill_removals_since(0).1, now) } else { Default::default() };
    // Who your target's attacking, by name.
    let attacked = meter.target().and_then(|t| t.attacking);
    let mut frames = meter.party_frames();
    for f in &mut frames {
        f.shield = f.entity.map(|e| meter.shields_on(e, &|s| data.is_shield_skill(s))).filter(|s| *s > 0);
    }
    let frames: Vec<FrameView> = frames
        .into_iter()
        .map(|frame| {
            let mut effects: Vec<FrameEffect> = Vec::new();
            let mut cleanse_need = false;
            if let (Some(e), true) = (frame.entity, which != "none" || learner.is_some()) {
                let spans = meter.effects_on(e, now);
                cleanse_need = spans.iter().any(|s| cleansable(s.effect));
                // A debuff: put on by something that isn't a player, or one a cleanse can
                // take off (an enemy player's, in PvP).
                let debuff_of = |s: &meter_core::buffs::EffectSpan| !meter.is_known_player(s.source) || cleansable(s.effect);
                for s in spans.iter().filter(|_| which != "none") {
                    let mine = me.is_some_and(|m| s.source == m);
                    let debuff = debuff_of(s);
                    let wanted = match which.as_str() {
                        "mine" => mine,
                        "debuffs" => debuff,
                        _ => mine || debuff,
                    };
                    if !wanted || effects.iter().any(|x| x.effect == s.effect) {
                        continue;
                    }
                    let same: Vec<_> = spans.iter().filter(|x| x.effect == s.effect && (me.is_some_and(|m| x.source == m) || debuff_of(x))).collect();
                    let longest = same.iter().max_by_key(|x| x.start_us + u64::from(x.duration_ms) * 1000).copied().unwrap_or(s);
                    let (name, icon_key) = data.effect_meta(s.effect);
                    let skill = longest.skill.map(|k| data.skill_meta(k));
                    let name = name.or_else(|| skill.as_ref().and_then(|k| k.0.clone()));
                    let icon_key = icon_key.or_else(|| skill.and_then(|k| k.1));
                    // Only the ones that can be told apart.
                    if name.is_none() && icon_key.is_none() {
                        continue;
                    }
                    let ends = longest.start_us + u64::from(longest.duration_ms) * 1000;
                    let endless = longest.duration_ms == 0 || longest.duration_ms >= ENDLESS_MS;
                    effects.push(FrameEffect {
                        effect: s.effect,
                        name,
                        icon_key,
                        remaining_ms: (!endless).then(|| (ends.saturating_sub(now) / 1000) as u32),
                        duration_ms: longest.duration_ms,
                        stacks: same.len() as u32,
                        debuff,
                        cleansable: cleansable(s.effect),
                    });
                }
                // Debuffs first (those a cleanse can take off before the rest), then the
                // soonest out.
                effects.sort_by_key(|x| (!x.debuff, !x.cleansable, x.remaining_ms.unwrap_or(u32::MAX)));
                effects.truncate(PARTY_EFFECTS_MAX);
            }
            let targeted = attacked.as_deref().is_some_and(|a| a == frame.view.member.name);
            let cleansed = frame.entity.and_then(|e| cleansed.get(&e).copied());
            let incoming = frame.entity.filter(|_| look.incoming).map(|e| meter.taken_recent(e, now, INCOMING_US)).filter(|d| *d > 0);
            FrameView { frame, effects, targeted, cleanse_need, cleansed, incoming }
        })
        .collect();
    // Saved with nothing else held, as soon as something new is learned.
    drop(meter);
    drop(data);
    if let Some(l) = learner.as_mut() {
        l.save_new(&app.config_dir);
    }
    frames
}

/// A piece of a player's gear, named.
#[derive(Serialize)]
pub struct GearRow {
    slot: u8,
    enhance: u8,
    item: u32,
    #[serde(flatten)]
    info: Option<crate::gamedata::GearEntry>,
}

/// Your party's members' gear, by name (those who've been in view; the party view's
/// tooltips).
#[tauri::command]
pub fn party_gear(app: State<'_, Arc<AppState>>) -> std::collections::BTreeMap<String, Vec<GearRow>> {
    let meter = app.engine.meter();
    let data = lock(&app.data);
    meter
        .registry()
        .party()
        .iter()
        .filter_map(|m| {
            let gear = meter.gear_of(&m.name)?;
            let rows = gear.iter().map(|g| GearRow { slot: g.slot, enhance: g.enhance, item: g.item, info: data.gear(g.item).cloned() }).collect();
            Some((m.name.clone(), rows))
        })
        .collect()
}

#[cfg(test)]
mod pin_tests {
    use super::*;

    #[test]
    fn the_party_frames_read_no_file_with_the_meter_held() {
        // The cleanse learner reads its file the first time it's taken: before the meter.
        let src = include_str!("widgets.rs").replace("\r\n", "\n");
        let from = src.find("pub fn party_frames(").unwrap();
        let body = &src[from..from + src[from..].find("\n}\n").unwrap()];
        let (learner, meter, data) = (body.find("crate::cleanse::learner(").unwrap(), body.find("app.engine.meter()").unwrap(), body.find("lock(&app.data)").unwrap());
        assert!(learner < meter && learner < data);
    }

    #[test]
    fn a_boss_timers_look_there_isnt_is_refused_and_nothing_saved() {
        static MADE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = MADE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("glass-cannon-boss-timers-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut s = Settings::default();
        let mut set = |look: Option<&str>, learnt| {
            let now = change_boss_timers(&mut s, &dir, look.map(String::from), learnt);
            (now.map(|b| (b.look, b.learnt)), s.boss_timers.clone())
        };
        let (now, kept) = set(Some("spiral"), Some(false));
        assert_eq!((now, kept), (Err("no such look: spiral".into()), BossTimers::default()));
        assert!(!dir.join("settings.json").exists());
        // What's left out stays.
        assert_eq!(set(Some("ladder"), None).0, Ok(("ladder".into(), true)));
        assert_eq!(set(None, Some(false)).0, Ok(("ladder".into(), false)));
        assert_eq!(set(Some("tags"), Some(true)).0, Ok(("tags".into(), true)));
        assert_eq!(set(None, None).0, Ok(("tags".into(), true)));
        assert_eq!(Settings::load(&dir).boss_timers.look, "tags");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_party_look_stays_valid() {
        let l = PartyLook { layout: "circle".into(), hp_text: "roman".into(), effects: "all".into(), sort: "random".into(), columns: 99, size: 5, ..PartyLook::default() }.sanitized();
        assert_eq!((l.layout.as_str(), l.hp_text.as_str(), l.effects.as_str(), l.sort.as_str(), l.columns, l.size), ("grid", "percent", "both", "roster", 8, 70));
        let old: PartyLook = serde_json::from_str("{}").unwrap();
        assert_eq!(old, PartyLook::default());
        // What fills the tiles: the class colours, as before there was a choice.
        assert_eq!(old.fill, "class");
        for (said, fill) in [("hp", "hp"), ("accent", "accent"), ("class", "class"), ("Class", "class"), ("rainbow", "class"), ("", "class")] {
            assert_eq!(PartyLook { fill: said.into(), ..PartyLook::default() }.sanitized().fill, fill, "{said}");
        }
    }

    #[test]
    fn the_cleanse_mark_flash_and_incoming_damage_start_off_and_stay_valid() {
        // The look as v0.58.0 saved it: the new ones come in off.
        let saved = r#"{ "layout": "list", "columns": 0, "size": 120, "hp_text": "value", "names": true, "effects": "debuffs", "sort": "hp", "hp_warn": true, "trail": true, "target_mark": false }"#;
        let old: PartyLook = serde_json::from_str(saved).unwrap();
        assert_eq!((old.layout.as_str(), old.size, old.sort.as_str(), old.target_mark), ("list", 120, "hp", false));
        assert_eq!((old.cleanse_mark.as_str(), old.cleanse_flash, old.incoming), ("off", false, false));
        let l = PartyLook { cleanse_mark: "likely".into(), sort: "need".into(), ..PartyLook::default() }.sanitized();
        assert_eq!((l.cleanse_mark.as_str(), l.sort.as_str()), ("off", "need"));
        let l = PartyLook { cleanse_mark: "known".into(), ..PartyLook::default() }.sanitized();
        assert_eq!(l.cleanse_mark, "known");
    }

    #[test]
    fn the_party_cooldowns_look_stays_valid() {
        let old: PartyCooldownsLook = serde_json::from_str("{}").unwrap();
        assert_eq!(old, PartyCooldownsLook::default());
        assert_eq!(old.clone().sanitized(), old);
        assert_eq!((old.layout.as_str(), old.group.as_str(), old.show.as_str(), old.you.as_str()), ("auto", "player", "all", "first"));
        let junk = PartyCooldownsLook { layout: "circle".into(), group: "guild".into(), show: "some".into(), you: "last".into(), columns: 99, size: 5, most: 40, ..old.clone() }.sanitized();
        assert_eq!(junk, PartyCooldownsLook { columns: 8, size: 70, most: 12, ..old.clone() });
        for layout in PARTY_CD_LAYOUTS {
            assert_eq!(PartyCooldownsLook { layout: layout.into(), ..old.clone() }.sanitized().layout, layout);
        }
    }

    #[test]
    fn the_party_cooldowns_show_what_the_look_picks() {
        let skill = |skill, remaining_ms, duration_ms, party| PartySkill { skill, name: None, icon_key: None, remaining_ms, duration_ms, full_ms: duration_ms, running: 0, party, personal: false, unseen: false, place: None };
        let member = |entity, name: &str, is_self, skills| MemberCooldowns { entity, name: name.into(), class_code: None, class_name: None, is_self, ready: 0, total: 0, skills };
        let party = vec![
            member(3, "Seliane", false, vec![skill(31, 0, 60_000, false), skill(32, 9_000, 30_000, true)]),
            member(1, "Orrin", true, vec![skill(11, 0, 90_000, true), skill(12, 5_000, 120_000, false), skill(13, 0, 60_000, false)]),
            member(2, "Brannoc", false, vec![skill(21, 0, 60_000, false)]),
        ];
        let look = PartyCooldownsLook::default();
        // (Each member shown, with their skills' IDs.)
        let of = |look: PartyCooldownsLook| {
            let (people, members) = cooldowns_arranged(party.clone(), &look);
            (people, members.iter().map(|m| (m.name.clone(), m.skills.iter().map(|s| s.skill).collect::<Vec<_>>())).collect::<Vec<_>>())
        };
        let list = |of: &[(&str, &[u32])]| of.iter().map(|(n, s)| (n.to_string(), s.to_vec())).collect::<Vec<_>>();
        // At first: you, then the others by name; the longest first.
        assert_eq!(of(look.clone()), (3, list(&[("Orrin", &[12, 11, 13]), ("Brannoc", &[21]), ("Seliane", &[31, 32])])));
        assert_eq!(of(PartyCooldownsLook { you: "name".into(), ..look.clone() }).1[1].0, "Orrin");
        assert_eq!(of(PartyCooldownsLook { you: "hidden".into(), ..look.clone() }), (2, list(&[("Brannoc", &[21]), ("Seliane", &[31, 32])])));
        // Running or ready ones only: who has none goes, but still counts as there.
        assert_eq!(of(PartyCooldownsLook { show: "cooling".into(), ..look.clone() }), (3, list(&[("Orrin", &[12]), ("Seliane", &[32])])));
        assert_eq!(of(PartyCooldownsLook { show: "ready".into(), ..look.clone() }), (3, list(&[("Orrin", &[11, 13]), ("Brannoc", &[21]), ("Seliane", &[31])])));
        // The party's skills only: who has none isn't there to list.
        assert_eq!(of(PartyCooldownsLook { party_only: true, ..look.clone() }), (2, list(&[("Orrin", &[11]), ("Seliane", &[32])])));
        // At most so many, of those that show.
        assert_eq!(of(PartyCooldownsLook { most: 1, ..look.clone() }).1, list(&[("Orrin", &[12]), ("Brannoc", &[21]), ("Seliane", &[31])]));
        assert_eq!(of(PartyCooldownsLook { most: 1, show: "ready".into(), ..look.clone() }).1[0].1, [11]);
        // How many are ready, out of all of theirs, whatever shows.
        let (_, members) = cooldowns_arranged(party.clone(), &PartyCooldownsLook { show: "cooling".into(), most: 1, ..look });
        assert_eq!((members[0].ready, members[0].total, members[1].ready, members[1].total), (2, 3, 1, 2));
    }

    #[test]
    fn a_shortened_cooldown_is_still_worth_watching() {
        let ms = |v: serde_json::Value| data_cooldowns_ms(&serde_json::json!({ "cooldown_s": v }));
        assert_eq!(ms(serde_json::json!(90.0)), Some((90_000, 90_000)));
        assert_eq!(ms(serde_json::json!([120.0, 72.0])), Some((120_000, 72_000))); // Summon Resurrection
        assert_eq!([serde_json::json!(0), serde_json::json!(null), serde_json::json!([]), serde_json::json!([120.0, 0])].map(ms), [None; 4]);
        assert!(worth_watching(56_700, Some(90_000), false)); // Battlefield Banner, "-30s cooldown"
        assert!(worth_watching(57_750, Some(60_000), false)); // a 60 s skill with cooldown reduction
        assert!(!worth_watching(55_850, Some(21_000), false)); // Defiance: not listed, as before
        assert!(worth_watching(28_950, Some(30_000), true)); // Healing Touch
        assert!(!worth_watching(28_950, Some(30_000), false) && !worth_watching(10_000, None, true));
    }

    const BANNER: u32 = 12_450_000;
    const NOBLE_ARMOR: u32 = 12_230_000;
    const DOOM_SHIELD: u32 = 12_070_000;
    const DEFIANCE: u32 = 12_260_000;

    /// A cooldown of `skill`: `left` of `of` ms.
    fn cd(skill: u32, left: u32, of: u32) -> meter_core::cooldowns::CasterCooldown {
        meter_core::cooldowns::CasterCooldown { skill, remaining_ms: left, duration_ms: of, used_us: 1, last_ms: of, ..Default::default() }
    }

    /// One used `ago` ms ago whose cooldown was never said: anyone's but yours.
    fn only_its_effect(skill: u32, ago: u32) -> meter_core::cooldowns::CasterCooldown {
        meter_core::cooldowns::CasterCooldown { since_ms: Some(ago), presses: vec![ago], ..cd(skill, 0, 0) }
    }

    fn person(entity: u64, name: &str, class: u32, skills: Vec<meter_core::cooldowns::CasterCooldown>) -> meter_core::meter::PartyCooldowns {
        meter_core::meter::PartyCooldowns { entity, name: Some(name.into()), class_code: Some(class), is_self: entity == 1, skills }
    }

    /// Each member's skills as shown: (skill, left, out of, unseen).
    type Shown = Vec<(String, Vec<(u32, u32, u32, bool)>)>;

    /// As the command puts it together, `yours` your skill list.
    fn shown(people: &[meter_core::meter::PartyCooldowns], yours: &[u32], look: &PartyCooldownsLook) -> (u32, Shown) {
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let ready = ready_from_the_start(&data, Some(1), yours, &[]);
        let (n, members) = cooldowns_arranged(cooldowns_of(people, yours, &ready, look, |s| SkillFacts::of(&data, s)), look);
        (n, members.into_iter().map(|m| (m.name, m.skills.iter().map(|s| (s.skill, s.remaining_ms, s.duration_ms, s.unseen)).collect())).collect())
    }

    #[test]
    fn a_banner_cast_with_a_shorter_cooldown_counts_down() {
        // Cast with "-30s cooldown" by you and by a member: listed once each, and cooling.
        let people = [person(1, "Orrin", 12, vec![cd(BANNER + 40, 45_000, 55_000)]), person(2, "Brannoc", 12, vec![cd(BANNER + 40, 30_000, 48_000), cd(DOOM_SHIELD, 9_000, 40_000)])];
        let look = PartyCooldownsLook::default();
        let (_, all) = shown(&people, &[BANNER, NOBLE_ARMOR], &look);
        assert_eq!(all, [("Orrin".to_string(), vec![(NOBLE_ARMOR, 0, 120_000, false), (BANNER + 40, 45_000, 55_000, false)]), ("Brannoc".to_string(), vec![(BANNER + 40, 30_000, 48_000, false)])]);
        // Out of view and never seen cast: as long as the data says, then ready.
        let far = |ago| shown(&[person(2, "Brannoc", 12, vec![only_its_effect(BANNER + 30, ago)])], &[], &look).1[0].1.clone();
        assert_eq!((far(10_000), far(95_000)), (vec![(BANNER + 30, 80_000, 90_000, false)], vec![(BANNER + 30, 0, 90_000, false)]));
        // One of yours that shortens by level (Defiance), used: not worth watching, and not
        // told as ready.
        let defiance = DEFIANCE;
        let (_, all) = shown(&[person(1, "Orrin", 12, vec![cd(defiance, 9_000, 30_000)])], &[defiance, BANNER], &look);
        assert_eq!(all[0].1, [(BANNER, 0, 90_000, false)]);
    }

    const HEALING_TOUCH: u32 = 18_170_000;
    const RECUPERATION: u32 = 18_120_000;
    const FOCUSED_DEFENSE: u32 = 18_140_000;

    #[test]
    fn a_members_uses_are_timed_by_the_data() {
        // Three uses that say no cooldown, as anyone's but yours: picked, each cools for as long
        // as the data has it, then is ready, and none is dashed as never seen used.
        let tracked = [("18".to_string(), vec![HEALING_TOUCH, RECUPERATION, FOCUSED_DEFENSE])].into();
        let look = PartyCooldownsLook { tracked, ..PartyCooldownsLook::default() };
        let used = |ago| person(2, "Myrrine", 18, vec![only_its_effect(HEALING_TOUCH + 40, ago), only_its_effect(RECUPERATION + 120, ago), only_its_effect(FOCUSED_DEFENSE + 20, ago)]);
        assert_eq!(shown(&[used(5_000)], &[], &look).1[0].1, [(HEALING_TOUCH, 25_000, 30_000, false), (RECUPERATION, 10_000, 15_000, false), (FOCUSED_DEFENSE, 15_000, 20_000, false)]);
        assert_eq!(shown(&[used(31_000)], &[], &look).1[0].1, [(HEALING_TOUCH, 0, 30_000, false), (RECUPERATION, 0, 15_000, false), (FOCUSED_DEFENSE, 0, 20_000, false)]);
        // By itself the list has the party's of 30 s and more, as before.
        assert_eq!(shown(&[used(5_000)], &[], &PartyCooldownsLook::default()).1[0].1, [(HEALING_TOUCH + 40, 25_000, 30_000, false)]);
        // One that shortens by level goes by its first, so it's never called ready while it may
        // be cooling; and Defiance isn't listed by itself for that.
        let defiance = |look: &PartyCooldownsLook| shown(&[person(2, "Brannoc", 12, vec![only_its_effect(DEFIANCE + 30, 25_000)])], &[], look).1;
        let picked = PartyCooldownsLook { tracked: [("12".to_string(), vec![DEFIANCE])].into(), ..PartyCooldownsLook::default() };
        assert_eq!(defiance(&picked)[0].1, [(DEFIANCE, 35_000, 60_000, false)]);
        assert_eq!(defiance(&PartyCooldownsLook::default()), []);
    }

    #[test]
    fn a_use_of_yours_is_a_cooldown_running_and_the_first_back_makes_it_ready() {
        // Your Recuperation: 13.05 s to the first one back, and so many out.
        let out = |left, running| meter_core::cooldowns::CasterCooldown { running, ..cd(RECUPERATION + 120, left, 13_050) };
        let look = |show: &str| PartyCooldownsLook { tracked: [("18".to_string(), vec![RECUPERATION])].into(), show: show.into(), ..PartyCooldownsLook::default() };
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let of = |left, running, show: &str| {
            let look = look(show);
            let (_, m) = cooldowns_arranged(cooldowns_of(&[person(1, "Orrin", 18, vec![out(left, running)])], &[RECUPERATION], &[], &look, |s| SkillFacts::of(&data, s)), &look);
            m.first().map(|m| (m.ready, m.skills[0].remaining_ms, m.skills[0].running))
        };
        // Cooling after the first press as after the second; ready with the first one back.
        for running in [1, 2] {
            assert_eq!(PARTY_CD_SHOWS.map(|show| of(13_050, running, show)), [Some((0, 13_050, running)), Some((0, 13_050, running)), None]);
        }
        assert_eq!(PARTY_CD_SHOWS.map(|show| of(0, 1, show)), [Some((1, 0, 1)), None, Some((1, 0, 1))]);
        // The same in the list as it is by itself, with nothing picked.
        let two_out = meter_core::cooldowns::CasterCooldown { running: 2, ..cd(BANNER, 40_000, 90_000) };
        let look = PartyCooldownsLook::default();
        let (_, m) = cooldowns_arranged(cooldowns_of(&[person(1, "Orrin", 12, vec![two_out])], &[], &[], &look, |s| SkillFacts::of(&data, s)), &look);
        assert_eq!((m[0].ready, m[0].skills[0].running), (0, 2));
    }

    #[test]
    fn a_members_presses_each_run_a_cooldown() {
        // Focused Defense, 20 s in the data, pressed so long ago: one picked, by a Chanter whose
        // casts' ID says so many uses (None: only its plain effect was ever seen).
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let of = |skill: u32, uses: Option<u8>, presses: &[u32]| {
            let pick = meter_core::cooldowns::base(skill);
            let look = PartyCooldownsLook { tracked: [((skill / 1_000_000).to_string(), vec![pick])].into(), ..PartyCooldownsLook::default() };
            let c = meter_core::cooldowns::CasterCooldown { uses, presses: presses.to_vec(), ..only_its_effect(skill, *presses.last().unwrap()) };
            let (_, m) = cooldowns_arranged(cooldowns_of(&[person(2, "Myrrine", skill / 1_000_000, vec![c])], &[], &[], &look, |s| SkillFacts::of(&data, s)), &look);
            (m[0].ready, m[0].skills[0].remaining_ms, m[0].skills[0].duration_ms, m[0].skills[0].running)
        };
        const TWO: u32 = FOCUSED_DEFENSE + 20;
        // One press: cooling, and one running. Another within it: the same time, and two.
        assert_eq!(of(TWO, Some(2), &[5_000]), (0, 15_000, 20_000, 1));
        assert_eq!(of(TWO, Some(2), &[8_000, 5_000]), (0, 12_000, 20_000, 2));
        // The first back: ready, one running, for a whole cooldown from then.
        assert_eq!(of(TWO, Some(2), &[23_000, 20_000]), (1, 0, 20_000, 1));
        assert_eq!(of(TWO, Some(2), &[39_000, 36_000]), (1, 0, 20_000, 1));
        assert_eq!(of(TWO, Some(2), &[40_000, 37_000]), (1, 0, 20_000, 0));
        // Not seen cast, so nobody knows how many they have: cooling from the last, and no count.
        assert_eq!(of(FOCUSED_DEFENSE, None, &[8_000, 5_000]), (0, 15_000, 20_000, 0));
        assert_eq!(of(12_110_000, None, &[20_100, 15_100, 2_100]), (0, 17_900, 20_000, 0));
        assert_eq!(of(FOCUSED_DEFENSE, None, &[20_000, 2_400]), (0, 17_600, 20_000, 0));
        // One use, by their cast: the same.
        assert_eq!(of(FOCUSED_DEFENSE, Some(1), &[8_000, 5_000]), (0, 15_000, 20_000, 0));
        // With Recuperation's "-4s cooldown" it's back in 11 s, and a Brawler's Focused Block
        // in 10.
        assert_eq!(of(RECUPERATION + 150, Some(2), &[5_000]), (0, 6_000, 11_000, 1));
        assert_eq!(of(19_350_040, Some(3), &[4_000, 1_000]), (0, 6_000, 10_000, 2));
    }

    #[test]
    fn a_specialty_their_cast_shows_shortens_it() {
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let of = |skill: u32| SkillFacts::of(&data, meter_core::cooldowns::base(skill)).length.unwrap().as_cast(skill) / 1000;
        // A stigma's first specialty is there with any of them, its third with the third on.
        assert_eq!([18_250_000, 18_250_010, 18_250_040, 17_290_020].map(of), [120, 90, 90, 60]);
        assert_eq!([11_340_020, 11_340_030, 11_340_040, 12_450_030, 12_450_040].map(of), [90, 60, 60, 90, 60]);
        // Read off our recordings (Season 2): the site had 300 s and 90 s, and no specialties.
        assert_eq!([18_420_040, 12_230_030, 13_310_040, 16_250_040].map(of), [120, 120, 60, 60]);
        assert_eq!([19_370_000, 19_370_020, 19_370_030, 19_280_030, 19_280_040, 19_330_030, 19_330_040].map(of), [60, 60, 30, 90, 60, 90, 60]);
        // Any other skill's only if it's among those shown.
        assert_eq!([12_350_230, 12_350_140, 17_120_240, 17_120_230, 18_120_140, 18_120_150].map(of), [45, 40, 12, 8, 15, 11]);
        // Power of the Storm in the list as it is by itself: 30 s less, and there all the same
        // once that takes one under the limit.
        let listed = |c| shown(&[person(2, "Myrrine", c / 1_000_000, vec![only_its_effect(c, 10_000)])], &[], &PartyCooldownsLook::default()).1[0].1.clone();
        assert_eq!(listed(18_250_040), [(18_250_040, 80_000, 90_000, false)]);
        assert_eq!(listed(15_160_040), [(15_160_040, 35_000, 45_000, false)]);
    }

    /// A member's cooldowns with off what their presses, the storm and their hits show is off. Yours
    /// are as told.
    #[test]
    fn a_members_cooldowns_are_as_short_as_theirs_are() {
        use meter_core::cooldowns::{CasterCooldown, Gap, StormSpan};
        const BLESSING: u32 = 18_420_040;
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let gap = |skill, ms, from_us| vec![Gap { skill, storm: 0, ms, from_us, at_us: 0 }];
        let touch = CasterCooldown { gaps: gap(HEALING_TOUCH + 40, 26_150, 0), ..only_its_effect(HEALING_TOUCH + 40, 5_000) };
        let blessing = CasterCooldown { gaps: gap(BLESSING, 104_600, 20_000_000), storm: 100, cut_ms: 2_000, ..only_its_effect(BLESSING, 10_000) };
        let defense = CasterCooldown { uses: Some(2), storms: vec![StormSpan { takes: 100, from_ms: 6_000, to_ms: None }], ..only_its_effect(FOCUSED_DEFENSE + 20, 5_000) };
        let rows = |skills: Vec<CasterCooldown>, tracked: &[u32]| {
            let look = PartyCooldownsLook { tracked: [("18".to_string(), tracked.to_vec())].into_iter().filter(|(_, t)| !t.is_empty()).collect(), ..PartyCooldownsLook::default() };
            let (_, m) = cooldowns_arranged(cooldowns_of(&[person(2, "Myrrine", 18, skills)], &[], &[], &look, |s| SkillFacts::of(&data, s)), &look);
            m[0].skills.iter().map(|s| (s.skill, s.remaining_ms, s.full_ms, s.duration_ms)).collect::<Vec<_>>()
        };
        // 12.5 % less, and the storm's tenth of the whole: the bar is out of that, and they're still
        // ordered by the data's.
        assert_eq!(rows(vec![touch.clone(), blessing.clone()], &[]), [(BLESSING, 81_000, 93_000, 120_000), (HEALING_TOUCH + 40, 21_250, 26_250, 30_000)]);
        assert_eq!(rows(vec![touch.clone(), blessing, defense], &[HEALING_TOUCH, FOCUSED_DEFENSE]), [(HEALING_TOUCH, 21_250, 26_250, 30_000), (FOCUSED_DEFENSE, 10_500, 15_500, 20_000)]);
        // One skill alone shows nothing of the rest, nor of itself.
        assert_eq!(rows(vec![touch], &[]), [(HEALING_TOUCH + 40, 25_000, 30_000, 30_000)]);
    }

    /// The skills counted as having several uses are those the data gives some to, of the ones
    /// that can be picked, and none is listed by itself. (Radiant Recovery's second specialty
    /// isn't in its text: our recordings have it.)
    #[test]
    fn the_skills_with_several_uses_are_the_datas() {
        use meter_core::cooldowns::{most_uses, uses_of};
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        for id in (11..=19).flat_map(|class| data.class_skills(class)).map(|(id, _)| id) {
            let d = data.skill_details(id).unwrap();
            let more: Vec<u32> = d["specs"].as_array().into_iter().flatten().filter(|s| s["desc"].as_str().is_some_and(|d| d.contains("consecutive use"))).map(|s| s["id"].as_u64().unwrap() as u32).collect();
            let f = SkillFacts::of(&data, id);
            if !can_be_picked(id) {
                assert!(more.is_empty() || !worth_watching(0, f.last_ms(), f.party), "{id} is listed by itself");
                continue;
            }
            let more = if id == 17_120_000 { vec![17_120_020] } else { more };
            assert_eq!((uses_of(id), most_uses(id) > 1), ((!more.is_empty()).then_some(1), !more.is_empty()), "{id}");
            assert!(more.iter().all(|spec| uses_of(*spec) == Some(2)), "{id}");
            // All back within a minute, which is how long their presses are kept for.
            assert!(more.is_empty() || f.length.unwrap().first_ms * u32::from(most_uses(id)) <= 60_000, "{id}");
        }
    }

    #[test]
    fn a_class_with_skills_picked_shows_those() {
        let picks = |list: &[u32]| PartyCooldownsLook { tracked: [("12".to_string(), list.to_vec())].into(), ..PartyCooldownsLook::default() };
        let look = picks(&[BANNER, DOOM_SHIELD, NOBLE_ARMOR]);
        let people = [
            person(1, "Orrin", 12, vec![cd(DOOM_SHIELD + 20, 9_000, 40_000)]),
            person(2, "Brannoc", 12, vec![cd(BANNER + 40, 30_000, 48_000), cd(12_310_000, 5_000, 60_000)]),
            person(3, "Seliane", 17, vec![cd(17_390_000, 1_000, 112_000)]),
            person(4, "Ysolde", 12, vec![]),
        ];
        let (n, all) = shown(&people, &[BANNER, DOOM_SHIELD], &look);
        assert_eq!(n, 4);
        assert_eq!(all, [
            // Yours: ready or cooling; Noble Armor, a stigma you haven't equipped, isn't there.
            ("Orrin".to_string(), vec![(BANNER, 0, 90_000, false), (DOOM_SHIELD, 9_000, 40_000, false)]),
            // A member's: in the order picked, those never seen used said to be so.
            ("Brannoc".to_string(), vec![(BANNER, 30_000, 48_000, false), (DOOM_SHIELD, 0, 45_000, true), (NOBLE_ARMOR, 0, 120_000, true)]),
            // Another class is as it was.
            ("Seliane".to_string(), vec![(17_390_000, 1_000, 112_000, false)]),
            ("Ysolde".to_string(), vec![(BANNER, 0, 90_000, true), (DOOM_SHIELD, 0, 45_000, true), (NOBLE_ARMOR, 0, 120_000, true)]),
        ]);
        // Your skill list not known yet: what you have isn't either.
        assert_eq!(shown(&people[..1], &[], &look).1[0].1, [(BANNER, 0, 90_000, true), (DOOM_SHIELD, 9_000, 40_000, false), (NOBLE_ARMOR, 0, 120_000, true)]);
        // Neither so many a player nor, but for the personal ones, the party's only: a pick is a pick.
        assert_eq!(shown(&people, &[BANNER, DOOM_SHIELD], &PartyCooldownsLook { party_only: true, most: 1, ..look.clone() }).1[1].1.len(), 3);
        // An unseen one is neither ready nor cooling.
        assert_eq!(shown(&people, &[BANNER], &PartyCooldownsLook { show: "ready".into(), ..look.clone() }).1, [("Orrin".to_string(), vec![(BANNER, 0, 90_000, false)])]);
        assert_eq!(shown(&people, &[], &PartyCooldownsLook { show: "cooling".into(), ..look }).1.iter().map(|m| m.1.len()).collect::<Vec<_>>(), [1, 1, 1]);
        // How many are ready doesn't count it either.
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let look = picks(&[BANNER, NOBLE_ARMOR]);
        let (_, m) = cooldowns_arranged(cooldowns_of(&people[1..2], &[], &[], &look, |s| SkillFacts::of(&data, s)), &look);
        assert_eq!((m[0].ready, m[0].total), (0, 2));
        assert_eq!(m[0].skills.iter().map(|s| (s.name.as_deref(), s.place)).collect::<Vec<_>>(), [(Some("Battlefield Banner"), Some(0)), (Some("Noble Armor"), Some(1))]);
    }

    const NEZEKANS_SHIELD: u32 = 12_320_000;
    const WARDING_STRIKE: u32 = 12_350_000;
    const SHIELD_OF_PROTECTION: u32 = 12_110_000;

    #[test]
    fn personal_picks_come_after_the_partys_and_go_with_party_skills_only() {
        let tracked = [("12".to_string(), vec![SHIELD_OF_PROTECTION, WARDING_STRIKE, DEFIANCE, NEZEKANS_SHIELD])].into();
        let look = PartyCooldownsLook { tracked, ..PartyCooldownsLook::default() }.sanitized();
        // A member seen using three of them, one by its charges: its one left, so ready.
        let people = [person(2, "Brannoc", 12, vec![cd(DEFIANCE + 30, 30_000, 46_000), cd(NEZEKANS_SHIELD, 20_000, 55_000), cd(SHIELD_OF_PROTECTION, 0, 17_000)])];
        let party = [(WARDING_STRIKE, 0, 45_000, true), (NEZEKANS_SHIELD, 20_000, 55_000, false)];
        let own = [(SHIELD_OF_PROTECTION, 0, 17_000, false), (DEFIANCE, 30_000, 46_000, false)];
        assert_eq!(shown(&people, &[], &look).1, [("Brannoc".to_string(), [party, own].concat())]);
        assert_eq!(shown(&people, &[], &PartyCooldownsLook { party_only: true, ..look.clone() }).1, [("Brannoc".to_string(), party.to_vec())]);
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let marks = |look: &PartyCooldownsLook, yours: &[u32]| {
            let ready = ready_from_the_start(&data, Some(1), yours, &[]);
            let all = cooldowns_of(&[person(1, "Orrin", 12, vec![cd(DEFIANCE, 0, 60_000)])], yours, &ready, look, |s| SkillFacts::of(&data, s));
            all[0].skills.iter().map(|s| (s.skill, s.party, s.personal)).collect::<Vec<_>>()
        };
        assert_eq!(marks(&look, &[]), [(WARDING_STRIKE, false, false), (NEZEKANS_SHIELD, true, false), (SHIELD_OF_PROTECTION, false, true), (DEFIANCE, false, true)]);
        // With none picked nothing's told apart that wasn't before.
        assert_eq!(marks(&PartyCooldownsLook::default(), &[NEZEKANS_SHIELD]), [(DEFIANCE, false, false), (NEZEKANS_SHIELD, true, false)]);
        // Personal ones alone, and only the party's asked for: nobody to list.
        let own = PartyCooldownsLook { party_only: true, tracked: [("12".to_string(), vec![DEFIANCE])].into(), ..PartyCooldownsLook::default() };
        assert_eq!(shown(&people, &[], &own), (0, vec![]));
    }

    #[test]
    fn the_picked_skills_stay_valid() {
        let tracked = |v: serde_json::Value| serde_json::from_value::<PartyCooldownsLook>(serde_json::json!({ "tracked": v })).unwrap().sanitized().tracked;
        let as_json = |t: &std::collections::BTreeMap<String, Vec<u32>>| serde_json::to_value(t).unwrap();
        // Variants become the skill, each once; other classes' go; the personal ones last.
        let some = tracked(serde_json::json!({ "12": [12_260_030, 12_320_020, 12_320_000, 17_390_000, 12_350_000], "17": [], "99": [99_010_000], "x": [1], "18": [12_320_000] }));
        assert_eq!(as_json(&some), serde_json::json!({ "12": [12_320_000, 12_350_000, 12_260_000] }));
        // What an older version offered and this one doesn't goes, and a class left with none
        // is on automatic again: Battlefield Banner and Noble Armor, a Ranger's Bow of Blessing,
        // a Brawler's Rampage form, Dimensional Control.
        let old = tracked(serde_json::json!({ "12": [BANNER, NEZEKANS_SHIELD, NOBLE_ARMOR], "14": [14_220_000], "19": [19_150_240], "16": [16_330_020] }));
        assert_eq!(as_json(&old), serde_json::json!({ "12": [NEZEKANS_SHIELD] }));
        assert_eq!(PartyCooldownsLook { tracked: old, ..PartyCooldownsLook::default() }.picks(Some(14)), None);
        // All that a class has fit within the most there can be.
        for class in 11..=19 {
            let all: Vec<u32> = PARTY_CD_PARTY.into_iter().chain(PARTY_CD_BY_SPECIALTY).chain(PARTY_CD_PERSONAL).filter(|s| s / 1_000_000 == class).collect();
            assert!((1..=PARTY_CD_PICKS).contains(&all.len()), "{class}");
            assert_eq!(tracked(serde_json::json!({ class.to_string(): all }))[&class.to_string()], all);
        }
        assert!(PartyCooldownsLook::default().tracked.is_empty());
        assert_eq!(PartyCooldownsLook::default().picks(Some(12)), None);
    }

    /// The rule the lists of skills to pick are made by, from the game's data alone: what a
    /// skill's description says of whom it lands on, then of its caster ("personal"), its own
    /// effects' descriptions with it (all there is of a Brawler's skills), then what its
    /// specialties say.
    fn reach(id: u32, skill: &serde_json::Value, effects: &serde_json::Map<String, serde_json::Value>) -> Option<&'static str> {
        const BLOCKS_AND_IMMUNITIES: [&str; 13] = [
            "guarantees block",
            "guarantees parry",
            "guaranteed block",
            "guaranteed parry",
            "guaranteed evasion",
            "immune to damage",
            "nullifies damage",
            "grants status effect immunity",
            "slow and root immunity",
            "immortal when",
            "resist one skill attack",
            "resists 1 skill attack",
            "evades 1 attack",
        ];
        let words = |v: &serde_json::Value| v["desc"].as_str().unwrap_or_default().to_lowercase();
        let of_specialties: Vec<String> = skill["specs"].as_array().into_iter().flatten().map(words).collect();
        let mut said = words(skill);
        if said.contains("party member") {
            return Some("party");
        }
        // (An effect's ID is its skill's family, then the specialties it was cast with, here
        // none, and which of the skill's effects it is.)
        for (effect, text) in effects {
            if effect.parse::<u32>().is_ok_and(|e| e / 100 == id / 10) {
                said += "\n";
                said += &text.as_str().unwrap_or_default().to_lowercase();
            }
        }
        // Tenacity is Defiance's: status effect immunity. A Brawler's says it only there.
        if BLOCKS_AND_IMMUNITIES.iter().any(|w| said.contains(w)) || of_specialties.iter().any(|s| s.contains("tenacity duration")) {
            return Some("personal");
        }
        of_specialties.iter().any(|s| s.contains("party member")).then_some("specialty")
    }

    #[test]
    fn the_skills_to_pick_are_what_the_games_data_says() {
        let file = |name: &str| serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("../../gamedata/{name}")).unwrap()).unwrap();
        let (details, effects) = (file("skill-details.json"), file("effects.json"));
        let effects = effects["descriptions"].as_object().unwrap();
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let of = |id: u32| reach(id, &details["skills"][id.to_string()], effects);
        // A buff on the whole party is in, one on its caster alone isn't, nor is a hit on many
        // enemies "nearby", nor one that does more to those with an immunity.
        for (id, says) in [(18_250_000, Some("party")), (17_390_000, Some("party")), (17_270_000, Some("personal")), (19_350_000, Some("personal")), (17_400_000, Some("specialty")), (BANNER, None), (14_310_000, None), (11_300_000, None), (12_310_000, None)] {
            assert_eq!(of(id), says, "{id}");
        }
        // Personal by the rule, and no use seen in view in any recording. (Hibernation has 8
        // casts, all of variants ..058 and ..068: with no cooldown, no effect put on anyone, and
        // two of them 16 s apart, they aren't uses of it. Salvation and Tenaciousness have such
        // casts too, beside their real ones.)
        let not_followed = [13_370_000, 14_240_000, 15_290_000, 15_410_000, 16_160_000, 19_360_000, 19_450_000];
        let mut found: std::collections::BTreeMap<&str, Vec<u32>> = Default::default();
        for id in (11..=19).flat_map(|class| data.class_skills(class)).map(|(id, _)| id) {
            let long = data.skill_details(id).as_ref().and_then(data_cooldowns_ms).is_some_and(|(first, _)| first >= PARTY_CD_PICK_MS);
            if let Some(says) = of(id).filter(|_| long) {
                found.entry(if not_followed.contains(&id) { "not followed" } else { says }).or_default().push(id);
            }
        }
        for ids in found.values_mut() {
            ids.sort_unstable();
        }
        assert_eq!(found["party"], PARTY_CD_PARTY);
        assert_eq!(found["specialty"], PARTY_CD_BY_SPECIALTY);
        assert_eq!(found["personal"], PARTY_CD_PERSONAL);
        assert_eq!(found["not followed"], not_followed);
        // Of the personal ones, those with a specialty for another party member say so.
        let too: Vec<u32> = PARTY_CD_PERSONAL.into_iter().filter(|id| details["skills"][id.to_string()]["specs"].as_array().is_some_and(|s| s.iter().any(|s| s["desc"].as_str().is_some_and(|d| d.contains("party member"))))).collect();
        assert_eq!(too, [PARTY_CD_PERSONAL_BY_SPECIALTY]);
    }

    #[test]
    fn any_classs_party_and_personal_skills_can_be_picked() {
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        let templar = class_skills_of(&data, 12);
        let one = |id: u32| templar.iter().find(|s| s.id == id).unwrap();
        assert_eq!(templar.iter().map(|s| (s.id, s.personal, s.by_specialty)).collect::<Vec<_>>(), [
            (SHIELD_OF_PROTECTION, true, false),
            (12_250_000, false, false),
            (DEFIANCE, true, false),
            (NEZEKANS_SHIELD, false, false),
            (WARDING_STRIKE, false, true),
        ]);
        assert_eq!((one(NEZEKANS_SHIELD).name.as_deref(), one(NEZEKANS_SHIELD).stigma, one(NEZEKANS_SHIELD).cooldown_s, one(NEZEKANS_SHIELD).auto), (Some("Nezekan's Shield"), true, 60.0, true));
        // One that shortens by level is there, by its longest.
        assert_eq!((one(DEFIANCE).cooldown_s, one(DEFIANCE).auto, one(DEFIANCE).stigma), (60.0, false, false));
        // A personal one that a specialty gives to another party member says that too.
        let cleric = class_skills_of(&data, 17);
        assert_eq!(cleric.iter().filter(|s| s.by_specialty).map(|s| (s.id, s.personal)).collect::<Vec<_>>(), [(17_270_000, true), (17_400_000, false)]);
        let how_many = |class: u32| {
            let all = class_skills_of(&data, class);
            assert!(all.iter().all(|s| s.cooldown_s >= 10.0 && s.id / 1_000_000 == class));
            let bare: Vec<_> = all.iter().filter(|s| s.name.is_none() || s.icon_key.is_none()).collect();
            assert!(bare.is_empty(), "{bare:?}");
            // Each can be picked as it is.
            assert!(all.iter().all(|s| meter_core::cooldowns::base(s.id) == s.id));
            let own = all.iter().filter(|s| s.personal).count();
            (all.len() - own, own)
        };
        assert_eq!((11..=19).map(how_many).collect::<Vec<_>>(), [(1, 3), (3, 2), (1, 2), (0, 1), (1, 1), (0, 1), (7, 2), (5, 2), (0, 1)]);
        assert!(class_skills_of(&data, 99).is_empty());
    }

    #[test]
    fn your_skills_are_ready_from_the_start_whatever_shape_their_cooldown_has() {
        let data = crate::gamedata::GameData::load_for_tests("../../gamedata".into());
        // Benevolence, with one cooldown, and Salvation's, which gets shorter by level.
        let (one, by_level) = (17_160_000, 17_270_000);
        let details = |s: u32| data.skill_details(s).unwrap()["cooldown_s"].clone();
        assert!(details(one).is_number());
        assert_eq!(details(by_level), serde_json::json!([150.0, 102.0]));
        let of = |yours: &[u32], cast: &[u32]| ready_from_the_start(&data, Some(7), yours, cast).iter().map(|c| (c.skill, c.remaining_ms, c.duration_ms)).collect::<Vec<_>>();
        let ms = |s: f64| (s * 1000.0) as u32;
        assert_eq!(of(&[one, by_level], &[]), [(one, 0, ms(details(one).as_f64().unwrap())), (by_level, 0, 150_000)]);
        // Cast: what it was cast with is known now. Defiance's 21 s at the top level isn't a
        // long one, and mustn't be told as ready while it's cooling.
        assert_eq!(of(&[one, by_level, 17_240_000], &[one, by_level, 17_240_000]).iter().map(|c| c.0).collect::<Vec<_>>(), [one]);
        // A skill with no cooldown isn't one; nor is any before you're known.
        assert!(ready_from_the_start(&data, None, &[one, by_level], &[]).is_empty());
        // Every skill the data has a list for: the first is its longest, and is told.
        let lists: Vec<u32> = (11..=19).flat_map(|c| data.class_skills(c)).map(|(id, _)| id).filter(|id| data.skill_details(*id).is_some_and(|d| d["cooldown_s"].is_array())).collect();
        assert_eq!(of(&lists, &[]).len(), lists.len());
        assert!(lists.len() >= 27 && of(&lists, &[]).iter().all(|c| c.2 >= LONG_MS));
    }

    #[test]
    fn pins_and_their_look_stay_valid() {
        let pins = clean_pins(vec!["spacetime-rift".into(), "boss:2100040".into(), "spacetime-rift".into(), "".into(), "bad id!".into()]);
        assert_eq!(pins, ["spacetime-rift", "boss:2100040"]);
        assert_eq!(clean_pins((0..60).map(|i| format!("boss:{i}")).collect()).len(), MAX_PINS);
        let l = PinsLook { layout: "hexes".into(), sort: "random".into(), icon_size: 900, columns: 0, train_min: 1, ..PinsLook::default() }.sanitized();
        assert_eq!((l.layout.as_str(), l.sort.as_str(), l.icon_size, l.columns, l.train_min), ("icons", "time", 72, 1, 5));
        let old: PinsLook = serde_json::from_str("{}").unwrap();
        assert_eq!(old, PinsLook::default());
    }
}
