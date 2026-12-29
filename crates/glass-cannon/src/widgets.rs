//! The overlay's widgets: which show (settings → overlay), and what the side widgets
//! (cooldowns, world timers, target frame, party cooldowns) and the history window read.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use meter_core::fieldboss::FieldBoss;
use meter_core::meter::TargetView;
use meter_core::pvp::PvpSession;

use crate::store::TIMER_REGIONS;
use crate::{hud, lock, AppState};

/// Every widget the overlay has, in the settings' order.
pub const WIDGETS: [&str; 29] = [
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
];

/// Shows a widget, or takes it away; saved for next time.
#[tauri::command]
pub fn toggle_widget(handle: AppHandle, app: State<'_, Arc<AppState>>, name: String) -> Result<(), String> {
    if !WIDGETS.contains(&name.as_str()) {
        return Err(format!("no widget called {name}"));
    }
    let mut s = lock(&app.settings);
    let show = !s.widgets.contains(&name);
    s.widgets.retain(|w| w != &name);
    if show {
        s.widgets.push(name);
    }
    s.save(&app.config_dir);
    let list = s.widgets.clone();
    drop(s);
    // (To all: the launcher's Widgets page shows them too, and hears only what's said to it.)
    handle.emit("hud-widgets", list).map_err(|e| e.to_string())
}

/// The widgets that show.
#[tauri::command]
pub fn widgets_shown(app: State<'_, Arc<AppState>>) -> Vec<String> {
    lock(&app.settings).widgets.clone()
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
    /// Staggered: how long is left of it (ms), and how long a stagger lasts.
    stagger_left_ms: Option<u32>,
    stagger_ms: u32,
}

/// The stagger gauge to watch: your target's, else the boss's you're fighting.
#[tauri::command]
pub fn stagger(app: State<'_, Arc<AppState>>) -> Option<StaggerBar> {
    let view = app.engine.meter().stagger_view(app.engine.now())?;
    let name = view.mob_type.and_then(|m| lock(&app.data).npc_label(m)).unwrap_or(view.name);
    let s = view.stagger;
    let lasts = meter_core::state::STAGGER_US;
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
pub fn set_party_cooldowns_by_class(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.party_cooldowns_by_class = on;
    s.save(&app.config_dir);
}

#[tauri::command]
pub fn set_boss_mechanics(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.boss_mechanics = on;
    s.save(&app.config_dir);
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

/// The party cooldowns widget: its members, and how it groups them.
#[derive(Serialize)]
pub struct PartyCooldowns {
    /// By class, then skill, then player (else by player).
    pub by_class: bool,
    pub members: Vec<MemberCooldowns>,
}

#[derive(Serialize)]
pub struct MemberCooldowns {
    pub entity: u64,
    pub name: String,
    pub class_code: Option<u32>,
    pub class_name: Option<&'static str>,
    pub is_self: bool,
    pub skills: Vec<PartySkill>,
}

#[derive(Serialize)]
pub struct PartySkill {
    pub skill: u32,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    pub remaining_ms: u32,
    pub duration_ms: u32,
    /// It affects the party (its description says so).
    pub party: bool,
}

/// Your party's long cooldowns (you included), each member's longest first. Your own
/// long-cooldown skills are listed from the game's list of your skills, ready until used.
#[tauri::command]
pub fn party_cooldowns(app: State<'_, Arc<AppState>>) -> PartyCooldowns {
    let by_class = lock(&app.settings).party_cooldowns_by_class;
    let now = app.engine.now();
    let (list, labels, me, yours) = {
        let m = app.engine.meter();
        let list = m.party_cooldowns(now);
        let r = m.registry();
        // A member whose name we haven't seen yet goes by their class.
        let label = |c: &meter_core::cooldowns::CasterCooldown| match r.player_name(c.entity) {
            None if !r.is_self(c.entity) => meter_core::classes::class_code_of_skill(c.skill)
                .and_then(meter_core::classes::class_name)
                .map_or_else(|| r.label(c.entity), String::from),
            _ => r.label(c.entity),
        };
        let mut labels: Vec<(u64, String)> = list.iter().map(|c| (c.entity, label(c))).collect();
        let me = m.registry().self_id();
        if let Some(me) = me {
            labels.push((me, m.registry().label(me)));
        }
        (list, labels, me, m.your_skills().to_vec())
    };
    let data = lock(&app.data);
    let affects_party = |skill: u32| {
        data.skill_details(skill)
            .and_then(|d| d.get("desc").and_then(|v| v.as_str()).map(|s| s.to_lowercase().contains("party")))
            .unwrap_or(false)
    };
    let long = |duration_ms: u32, party: bool| duration_ms >= LONG_MS || (party && duration_ms >= PARTY_SKILL_MS);
    let ready_ones = yours.iter().filter_map(|&skill| {
        let cooldown_s = data.skill_details(skill)?.get("cooldown_s")?.as_f64()?;
        Some(meter_core::cooldowns::CasterCooldown {
            entity: me?,
            skill,
            remaining_ms: 0,
            duration_ms: (cooldown_s * 1000.0) as u32,
        })
    });
    // Skills used this session first, so a used skill isn't listed again as ready.
    let all: Vec<_> = list.into_iter().chain(ready_ones).collect();
    let mut out: Vec<MemberCooldowns> = Vec::new();
    for c in all {
        let party = affects_party(c.skill);
        if !long(c.duration_ms, party) {
            continue;
        }
        let (name, icon_key) = data.skill_meta(c.skill);
        let skill = PartySkill { skill: c.skill, name, icon_key, remaining_ms: c.remaining_ms, duration_ms: c.duration_ms, party };
        match out.iter_mut().find(|m| m.entity == c.entity) {
            Some(m) if m.skills.iter().any(|s| meter_core::cooldowns::base(s.skill) == meter_core::cooldowns::base(c.skill)) => {}
            Some(m) => m.skills.push(skill),
            None => out.push(MemberCooldowns {
                entity: c.entity,
                name: labels.iter().find(|(e, _)| *e == c.entity).map(|(_, n)| n.clone()).unwrap_or_default(),
                class_code: meter_core::classes::class_code_of_skill(c.skill),
                class_name: meter_core::classes::class_code_of_skill(c.skill).and_then(meter_core::classes::class_name),
                is_self: me == Some(c.entity),
                skills: vec![skill],
            }),
        }
    }
    for m in &mut out {
        m.skills.sort_by_key(|s| std::cmp::Reverse(s.duration_ms));
    }
    // You first, then the others by name.
    out.sort_by(|a, b| b.is_self.cmp(&a.is_self).then(a.name.cmp(&b.name)));
    PartyCooldowns { by_class, members: out }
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
    fn the_party_look_stays_valid() {
        let l = PartyLook { layout: "circle".into(), hp_text: "roman".into(), effects: "all".into(), sort: "random".into(), columns: 99, size: 5, ..PartyLook::default() }.sanitized();
        assert_eq!((l.layout.as_str(), l.hp_text.as_str(), l.effects.as_str(), l.sort.as_str(), l.columns, l.size), ("grid", "percent", "both", "roster", 8, 70));
        let old: PartyLook = serde_json::from_str("{}").unwrap();
        assert_eq!(old, PartyLook::default());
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
