//! Sharing a setup: your overlay's layout (where each widget is, which show, which fade),
//! your theme (the appearance, and the launcher's look), and your settings (each widget's, and
//! the app's) saved to a file in the `exports` folder beside the app, and taken in from one,
//! each part or not.
//!
//! What's yours alone never goes in a file: the pets you track (by character), hotkeys,
//! recording, the dummy's label, how the launcher and the app start and stop, and the
//! market window's world, favourites, pins and price alerts, whose prices it shows (a file
//! mustn't have the app ask another site than the one you picked), and your Arcana plans.
//! Nor do the files kept by character (tickets, checklist, your trades at the broker) or the
//! prices you typed in: they aren't settings.
//!
//! The action bars are each class's own. A file has every class's bars its maker set up,
//! and names the class they were on (the bars they saw). Taken in, the file's classes'
//! bars replace yours and your other classes' stay; and when you're on another class than
//! its maker was, your class's bars take the look of theirs (what each bar tracks, what
//! shows, when it hides, its style) with your own skills on them.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, State};

use crate::actionbar::BarSetup;
use crate::store::Settings;
use crate::{lock, AppState};

/// The parts of a setup.
pub const PARTS: [&str; 3] = ["layout", "theme", "settings"];

/// The settings that go with the layout: which widgets show, and which fade.
const LAYOUT_KEYS: [&str; 2] = ["widgets", "fading"];
/// The theme: the appearance, and the launcher's look. (Not the launcher's other settings:
/// a file mustn't change what closing it does.)
const THEME_KEYS: [&str; 2] = ["appearance", "launcher_look"];
/// The settings shared: each widget's, and the app's, not what's yours alone.
const SETTINGS_KEYS: &[&str] = &[
    "scope",
    "manual_scope",
    "refresh_ms",
    "meter_view",
    "timer_region",
    "alerts",
    "alert_lead_min",
    "timer_favourites",
    "timer_favourites_only",
    "hide_after_s",
    "meter_hide_after_s",
    "boss_hp",
    "boss_casts",
    "pet_souls",
    "boss_skill_alerts",
    "boss_skill_timers",
    "boss_mechanics",
    "party_cooldowns_by_class",
    "black_market_auto",
    "history_keep",
    "inspect_lookups",
    "inspect_own",
    "inspect_ahead",
    "inspect_grades",
    "inspect_grading",
    "legion_lookups",
    "battle_lookups",
    "search_lookups",
    "legion_members",
    "market_source",
    "market_prices",
    "meter_fit",
    "party_sort",
    "cooldowns_look",
    "cooldowns_ready_right",
    "cooldowns_size",
    "cooldowns_scale",
    "cooldowns_bar_look",
    "action_bar_look",
    "party_look",
    "timer_pins",
    "pins_look",
    "bars",
    "vitals",
    "cast_bar",
    "combat_text",
    "attack_direction",
    "player_cast",
    "target",
    "alert_sound",
    "sound_volume",
    "boss_on_you",
    "cubes_need_key",
    "hide_for_menus",
    "hide_for_arena",
    "hide_for_loading",
    "click_through",
    "dummy_mode",
    "dummy_run_s",
    "pet_tracker_nearest",
    "farm_items",
    "farm_window_min",
    "farm_per",
    "farm_all",
    "farm_show",
    "death_popup",
    "market_pins_look",
    "faction_artifacts",
    "checklist_daily",
    "invasion_from_game",
];

/// A shared setup, as the file has it: each part there or not.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct SharedSetup {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Value>,
    /// `hud`: the widgets' places and sizes (hud.json); `widgets` and `fading`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<Map<String, Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<Map<String, Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<Map<String, Value>>,
}

fn pick(all: &Map<String, Value>, keys: &[&str]) -> Map<String, Value> {
    keys.iter().filter_map(|k| all.get(*k).map(|v| ((*k).to_string(), v.clone()))).collect()
}

/// Your setup's parts, as a file has them; `class`, the class you're on (its bars the ones
/// you see).
pub fn shared(settings: &Settings, layout: Value, parts: &[String], class: Option<u32>) -> SharedSetup {
    let all = match serde_json::to_value(settings) {
        Ok(Value::Object(m)) => m,
        _ => Map::new(),
    };
    let want = |p: &str| parts.iter().any(|x| x == p);
    let made = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    SharedSetup {
        source: Some(serde_json::json!({ "made_by": "Glass Cannon", "version": env!("CARGO_PKG_VERSION"), "unix_time": made, "class": class })),
        layout: want("layout").then(|| {
            let mut m = pick(&all, &LAYOUT_KEYS);
            m.insert("hud".into(), layout);
            m
        }),
        theme: want("theme").then(|| pick(&all, &THEME_KEYS)),
        settings: want("settings").then(|| pick(&all, SETTINGS_KEYS)),
    }
}

/// Your settings with a setup's parts over them (only the keys each part may have);
/// the layout's places, when it has them. Which parts were taken. `class`, the class
/// you're on.
pub fn merged(settings: &Settings, setup: &SharedSetup, parts: &[String], class: Option<u32>) -> Result<(Settings, Option<Value>, Vec<String>), String> {
    let mut all = match serde_json::to_value(settings) {
        Ok(Value::Object(m)) => m,
        _ => return Err("couldn't read your settings".into()),
    };
    let want = |p: &str| parts.iter().any(|x| x == p);
    let mut taken = Vec::new();
    let mut hud = None;
    let mut take = |part: &str, from: &Option<Map<String, Value>>, keys: &[&str]| {
        if let (true, Some(m)) = (want(part), from) {
            for k in keys {
                if let Some(v) = m.get(*k) {
                    all.insert((*k).to_string(), v.clone());
                }
            }
            taken.push(part.to_string());
        }
    };
    take("layout", &setup.layout, &LAYOUT_KEYS);
    take("theme", &setup.theme, &THEME_KEYS);
    take("settings", &setup.settings, SETTINGS_KEYS);
    if want("layout") {
        hud = setup.layout.as_ref().and_then(|m| m.get("hud")).filter(|v| v.is_object()).cloned();
    }
    if taken.is_empty() {
        return Err("none of the parts picked are in that file".into());
    }
    let mut s: Settings = serde_json::from_value(Value::Object(all)).map_err(|_| "that setup's settings don't read".to_string())?;
    if taken.iter().any(|p| p == "settings") && setup.settings.as_ref().is_some_and(|m| m.contains_key("bars")) {
        let maker = setup.source.as_ref().and_then(|v| v.get("class")).and_then(Value::as_u64).and_then(|c| u32::try_from(c).ok());
        s.bars = bars_merged(&settings.bars, std::mem::take(&mut s.bars), maker, class);
    }
    Ok((s, hud, taken))
}

type ClassBars = BTreeMap<String, BTreeMap<u8, BarSetup>>;

/// Your bars with a file's over them: its classes' replace yours, your others stay; and on
/// another class than the file's maker, yours take the look of theirs (all but the skills,
/// each class's own), a bar of theirs you haven't got added with no skills.
fn bars_merged(mine: &ClassBars, theirs: ClassBars, maker: Option<u32>, class: Option<u32>) -> ClassBars {
    let looks = match (maker, class) {
        (Some(m), Some(c)) if m != c => theirs.get(&m.to_string()).cloned().map(|b| (c.to_string(), b)),
        _ => None,
    };
    let mut out = mine.clone();
    out.extend(theirs);
    if let Some((c, looks)) = looks {
        let yours = out.entry(c).or_default();
        for (n, look) in looks {
            let skills = yours.get(&n).map(|b| b.skills.clone()).unwrap_or_default();
            yours.insert(n, BarSetup { skills, ..look });
        }
    }
    out
}

/// Saves your setup's parts (`layout`, `theme`, `settings`) to the exports folder beside the
/// app, and shows the file in Explorer; its path.
#[tauri::command]
pub fn export_setup(app: State<'_, Arc<AppState>>, parts: Vec<String>) -> Result<String, String> {
    let parts: Vec<String> = parts.into_iter().filter(|p| PARTS.contains(&p.as_str())).collect();
    if parts.is_empty() {
        return Err("pick something to export".into());
    }
    let class = crate::actionbar::class(&app);
    let setup = shared(&lock(&app.settings), crate::hud::read_layout(&app.config_dir), &parts, class);
    let dir = app.exe_dir.join("exports");
    std::fs::create_dir_all(&dir).map_err(|e| format!("couldn't make {}: {e}", dir.display()))?;
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let path = dir.join(format!("glass-cannon-setup-{secs}.json"));
    let json = serde_json::to_vec_pretty(&setup).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("couldn't save {}: {e}", path.display()))?;
    let _ = std::process::Command::new("explorer").arg(format!("/select,{}", path.display())).spawn();
    Ok(path.display().to_string())
}

/// Takes in a setup (a file's text): the parts picked that it has go over yours, then the
/// overlay and the windows start again with them. Which parts it took.
#[tauri::command]
pub fn import_setup(handle: AppHandle, app: State<'_, Arc<AppState>>, json: String, parts: Vec<String>) -> Result<Vec<String>, String> {
    let setup: SharedSetup = serde_json::from_str(&json).map_err(|_| "that isn't a setup (a file exported from Glass Cannon)".to_string())?;
    let class = crate::actionbar::class(&app);
    let (merged, hud, taken) = merged(&lock(&app.settings), &setup, &parts, class)?;
    merged.save(&app.config_dir);
    // Read back as a start would, so anything out of range is put right.
    let mut loaded = Settings::load(&app.config_dir);
    // Its maker's sound files aren't here: what would have played them is as it was made.
    if crate::sounds::drop_missing(&mut loaded, &app.config_dir) {
        loaded.save(&app.config_dir);
    }
    let appearance = loaded.appearance.clone();
    let look = loaded.launcher_look.clone();
    // Market prices may come on or off with it (never whose: that stays your pick): as the
    // switch does (off, what was read is forgotten and asks waiting give up), and the market
    // window told.
    let prices_on = loaded.market_prices;
    let prices_were_on = lock(&app.settings).market_prices;
    *lock(&app.settings) = loaded;
    // The price sources, and the market pins widget (its look may have come with it; its pins
    // and alerts never do): prices off, what each read is forgotten.
    crate::prices::settle(&handle, &app);
    if prices_on != prices_were_on {
        let _ = handle.emit("market-prices", prices_on);
    }
    // The windows' frames and every page's look, at once.
    crate::restyle_windows(&handle, &appearance);
    let _ = handle.emit("launcher-look", look);
    if let Some(hud) = hud {
        crate::hud::write_layout(&app.config_dir, &crate::hud::clean_layout(&hud));
    }
    let _ = handle.emit("setup-imported", &taken);
    Ok(taken)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_setup_shares_its_parts_and_not_whats_yours() {
        let mut mine = Settings::default();
        mine.appearance.theme = "mint".into();
        mine.launcher_look.scene = "horizon".into();
        mine.launcher_close = "end".into();
        mine.launcher_page = crate::shell::Page::History;
        mine.launcher_on_top = true;
        mine.launcher_menu_shut = true;
        mine.widgets = vec!["meter".into(), "vitals".into()];
        mine.vitals.hp_warn = true;
        mine.hide_after_s = 30;
        mine.tracked_pets.insert("Testmainchar".into(), vec![1002]);
        mine.market_source = "aion2.market".into();
        mine.market_prices = false;
        mine.market_world = Some(2503);
        mine.market_favourites = vec![610511014];
        mine.arcana = serde_json::from_value::<Settings>(serde_json::json!({ "arcana": { "class": 18, "plans": { "18": { "targets": { "18010000": 9 } } } } })).unwrap().arcana;
        let file = shared(&mine, serde_json::json!({ "meter": { "x": 0.5 } }), &PARTS.map(String::from), None);
        let text = serde_json::to_string(&file).unwrap();
        // Never the characters' pets, nor the world your prices are for, nor the items you
        // starred in the market window.
        assert!(!text.contains("Testmainchar"));
        assert!(!text.contains("market_world"));
        assert!(!text.contains("market_favourites") && !text.contains("610511014"));
        // Nor how your launcher closes, starts and stands.
        for own in ["launcher_close", "launcher_page", "launcher_on_top", "launcher_menu_shut"] {
            assert!(!text.contains(own), "{own}");
        }
        // Nor what you planned in the arcana window.
        assert!(!text.contains("arcana") && !text.contains("18010000"));
        assert_eq!(file.layout.as_ref().unwrap()["hud"]["meter"]["x"], 0.5);
        // Taken in by someone else, the parts picked only.
        let back: SharedSetup = serde_json::from_str(&text).unwrap();
        let theirs = Settings::default();
        let (s, hud, taken) = merged(&theirs, &back, &["theme".into(), "layout".into()], None).unwrap();
        assert_eq!(taken, ["layout", "theme"]);
        assert_eq!(s.appearance.theme, "mint");
        // The launcher's look comes with the theme.
        assert_eq!((s.launcher_look.scene.as_str(), s.launcher_close.as_str()), ("horizon", "ask"));
        assert_eq!(s.widgets, ["meter", "vitals"]);
        assert!(hud.is_some());
        assert!(!s.vitals.hp_warn, "settings weren't picked");
        assert_eq!(s.hide_after_s, theirs.hide_after_s);
        let (s, _, _) = merged(&theirs, &back, &["settings".into()], None).unwrap();
        assert!(s.vitals.hp_warn);
        assert!(s.tracked_pets.is_empty());
        // The market window's site is shared, and its prices switch.
        assert_eq!(s.market_source, "aion2.market");
        assert!(!s.market_prices);
        assert_eq!(s.market_world, None);
        // Whoever takes a setup in keeps the items they starred: theirs stay, none come
        // with it (not even from a file someone has put them into by hand).
        let mut starred = Settings::default();
        starred.market_favourites = vec![100000001, 100000002];
        let (s, _, _) = merged(&starred, &back, &["settings".into()], None).unwrap();
        assert_eq!(s.market_favourites, [100000001, 100000002]);
        let mut forged: SharedSetup = serde_json::from_str(&text).unwrap();
        forged.settings.as_mut().unwrap().insert("market_favourites".into(), serde_json::json!([610511014]));
        let (s, _, _) = merged(&starred, &forged, &["settings".into()], None).unwrap();
        assert_eq!(s.market_favourites, [100000001, 100000002]);
        let (s, _, _) = merged(&theirs, &forged, &["settings".into()], None).unwrap();
        assert!(s.market_favourites.is_empty());
        // Nor does whose prices the market window shows, forged in or not: each keeps their
        // own pick, with the switch the file does carry.
        assert!(!text.contains("price_source"));
        let mut picked = Settings::default();
        picked.market_price_source = crate::prices::NOBODY.into();
        let theirs_text = serde_json::to_string(&shared(&picked, serde_json::json!({}), &PARTS.map(String::from), None)).unwrap();
        assert!(!theirs_text.contains("price_source"), "{theirs_text}");
        for (own, forged_in) in [(crate::prices::NOBODY, "a2-tracker"), ("a2-tracker", crate::prices::NOBODY), ("a2-tracker", "made-up")] {
            let mut forged: SharedSetup = serde_json::from_str(&text).unwrap();
            forged.settings.as_mut().unwrap().insert("market_price_source".into(), serde_json::json!(forged_in));
            let mut mine = Settings::default();
            mine.market_price_source = own.into();
            let (s, _, _) = merged(&mine, &forged, &["settings".into()], None).unwrap();
            assert_eq!((s.market_price_source.as_str(), s.market_prices), (own, false));
        }
        // A file without what's picked.
        let only_theme = SharedSetup { theme: back.theme, ..SharedSetup::default() };
        assert!(merged(&theirs, &only_theme, &["layout".into()], None).is_err());
    }

    fn bar(skills: &[u32], icon_size: u16, hide_idle: bool) -> BarSetup {
        let mut b = BarSetup { skills: skills.to_vec(), hide_idle, ..BarSetup::default() };
        b.style.icon_size = icon_size;
        b.style.spacing = 9;
        b.style.tenths = false;
        b
    }

    #[test]
    fn a_shared_setup_carries_the_widgets_sounds_and_not_the_alerts() {
        // As docs/guide.md has it: the action bars', the Rage alert's, the market pins' and
        // the death popup's sounds go along; what the alerts and the boss casts play doesn't.
        let mut maker = Settings::default();
        let mut b = bar(&[], 40, false);
        b.sounds.ready = "builtin:sound-06".into();
        b.sounds.ending = "builtin:sound-07".into();
        b.sounds.ending_s = 5;
        maker.bars.insert("1".into(), [(1, b)].into());
        maker.vitals.rage_sound = "builtin:sound-02".into();
        maker.market_pins_look.sound_choice = "builtin:sound-03".into();
        maker.death_popup.sound_choice = "builtin:sound-08".into();
        maker.sounds.insert("boss".into(), "builtin:sound-04".into());
        maker.boss_skill_sounds.insert(1_803_010, "builtin:sound-04".into());
        let text = serde_json::to_string(&shared(&maker, Value::Null, &PARTS.map(String::from), Some(1))).unwrap();
        assert!(!text.contains("builtin:sound-04"));
        let file: SharedSetup = serde_json::from_str(&text).unwrap();
        let mut you = Settings::default();
        you.sounds.insert("boss".into(), "builtin:sound-10".into());
        you.boss_skill_sounds.insert(1_803_250, "chime".into());
        let (s, _, _) = merged(&you, &file, &["settings".into()], Some(1)).unwrap();
        assert_eq!((s.bars["1"][&1].sounds.ready.as_str(), s.vitals.rage_sound.as_str()), ("builtin:sound-06", "builtin:sound-02"));
        assert_eq!((s.bars["1"][&1].sounds.ending.as_str(), s.bars["1"][&1].sounds.ending_s), ("builtin:sound-07", 5));
        assert_eq!((s.market_pins_look.sound_choice.as_str(), s.death_popup.sound_choice.as_str()), ("builtin:sound-03", "builtin:sound-08"));
        assert_eq!((&s.sounds, &s.boss_skill_sounds), (&you.sounds, &you.boss_skill_sounds));
    }

    #[test]
    fn bars_go_by_class_and_take_the_makers_look_on_another() {
        // The maker: on class 1 with two bars; class 9 with one.
        let mut maker = Settings::default();
        maker.bars.insert("1".into(), [(1, bar(&[11_010_000], 64, true)), (2, bar(&[], 30, false))].into());
        maker.bars.insert("9".into(), [(1, bar(&[91_010_000], 50, false))].into());
        maker.timer_pins = vec!["shugo-festival".into()];
        maker.pins_look.train = true;
        maker.pins_look.within_min = 60;
        maker.party_look.columns = 2;
        let text = serde_json::to_string(&shared(&maker, Value::Null, &["settings".into()], Some(1))).unwrap();
        let file: SharedSetup = serde_json::from_str(&text).unwrap();

        // You: class 5 with a bar of your own, and class 3.
        let mut you = Settings::default();
        you.bars.insert("5".into(), [(1, BarSetup { skills: vec![51_010_000], ..BarSetup::default() })].into());
        you.bars.insert("3".into(), [(1, BarSetup { skills: vec![31_010_000], ..BarSetup::default() })].into());
        let (s, _, _) = merged(&you, &file, &["settings".into()], Some(5)).unwrap();
        // The class you're on: their look, your skills; their second bar too, empty.
        let b1 = &s.bars["5"][&1];
        assert_eq!(b1.skills, [51_010_000]);
        assert_eq!((b1.style.icon_size, b1.style.spacing, b1.style.tenths, b1.hide_idle), (64, 9, false, true));
        assert!(s.bars["5"][&2].skills.is_empty());
        assert_eq!(s.bars["5"][&2].style.icon_size, 30);
        // Their classes as they have them; your other classes kept.
        assert_eq!(s.bars["1"], maker.bars["1"]);
        assert_eq!(s.bars["9"], maker.bars["9"]);
        assert_eq!(s.bars["3"], you.bars["3"]);
        // The rest of the settings.
        assert_eq!(s.timer_pins, ["shugo-festival"]);
        assert!(s.pins_look.train);
        assert_eq!(s.pins_look.within_min, 60);
        assert_eq!(s.party_look.columns, 2);

        // On another class the file has: its skills for that class, in the maker's look.
        let (s, _, _) = merged(&you, &file, &["settings".into()], Some(9)).unwrap();
        assert_eq!(s.bars["9"][&1].skills, [91_010_000]);
        assert_eq!((s.bars["9"][&1].style.icon_size, s.bars["9"][&1].hide_idle), (64, true));
        assert_eq!(s.bars["5"], you.bars["5"]);
        // On the maker's own class: theirs as they are.
        let (s, _, _) = merged(&you, &file, &["settings".into()], Some(1)).unwrap();
        assert_eq!(s.bars["1"], maker.bars["1"]);
        assert_eq!(s.bars["9"], maker.bars["9"]);
        // A file without a class (or you not logged in): by class only.
        let (s, _, _) = merged(&you, &file, &["settings".into()], None).unwrap();
        assert_eq!(s.bars["9"], maker.bars["9"]);
        assert_eq!(s.bars["5"], you.bars["5"]);
    }
}
