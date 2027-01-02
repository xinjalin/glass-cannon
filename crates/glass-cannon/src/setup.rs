//! Sharing a setup: your overlay's layout (where each widget is, which show, which fade),
//! your theme (the appearance, and the launcher's look), and your settings (each widget's, and
//! the app's) saved to a file in the `exports` folder beside the app, and taken in from one,
//! each part or not.
//!
//! What's yours alone never goes in a file: the pets you track (by character), hotkeys,
//! recording, the dummy's label, how the launcher and the app start and stop, and the
//! market window's world, favourites, pins and price alerts, whose prices it shows (a file
//! mustn't have the app ask another site than the one you picked), your Arcana plans, how
//! loud each widget sounds beside the others, the system widgets you turned off, and the shugo
//! companion.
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
    "boss_timers",
    // (An older version's, taken in but not written: see `merged`.)
    "party_cooldowns_by_class",
    "party_cooldowns_look",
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
    "status_effects",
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
    // An older version's setup says only whether the party cooldowns are by class: that goes
    // into your look here, as it isn't saved. In one that has a look, the look says.
    if all.contains_key("party_cooldowns_by_class") && setup.settings.as_ref().is_some_and(|m| m.contains_key("party_cooldowns_look")) {
        all.remove("party_cooldowns_by_class");
    }
    let mut s: Settings = serde_json::from_value(Value::Object(all)).map_err(|_| "that setup's settings don't read".to_string())?;
    s.adopt_party_cooldowns_by_class();
    // The skills picked for the party cooldowns, by class as the bars are: its classes' over
    // yours, your others stay.
    let mut tracked = settings.party_cooldowns_look.tracked.clone();
    tracked.append(&mut s.party_cooldowns_look.tracked);
    s.party_cooldowns_look.tracked = tracked;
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
    fn a_guilds_crest_and_emblem_go_with_the_theme() {
        let both = |s: &Settings| (s.launcher_look.crest, s.launcher_look.emblem);
        // Atreia's sigils too: they have the same two switches.
        for (scene, preset) in [("horizon", "tier1"), ("atreia", "elyos"), ("atreia", "asmodian"), ("atreia", "daeva")] {
            let mut mine = Settings::default();
            mine.launcher_look.scene = scene.into();
            mine.launcher_look.presets.insert(scene.into(), preset.into());
            mine.launcher_look.crest = false;
            let text = serde_json::to_string(&shared(&mine, serde_json::json!({}), &PARTS.map(String::from), None)).unwrap();
            let back: SharedSetup = serde_json::from_str(&text).unwrap();
            // Whoever takes it in has them as its maker does, not as they had them.
            let mut theirs = Settings::default();
            theirs.launcher_look.emblem = false;
            let (s, _, _) = merged(&theirs, &back, &["theme".into()], None).unwrap();
            assert_eq!((s.launcher_look.scene.as_str(), s.launcher_look.presets[scene].as_str(), both(&s)), (scene, preset, (false, true)));
            // Without the theme picked, theirs stay.
            let (s, _, _) = merged(&theirs, &back, &["layout".into(), "settings".into()], None).unwrap();
            assert_eq!(both(&s), (true, false));
            // One from before there were any has both.
            let mut old: SharedSetup = serde_json::from_str(&text).unwrap();
            let look = old.theme.as_mut().unwrap()["launcher_look"].as_object_mut().unwrap();
            assert!(look.remove("crest").is_some() && look.remove("emblem").is_some());
            let (s, _, _) = merged(&theirs, &old, &["theme".into()], None).unwrap();
            assert_eq!((s.launcher_look.scene.as_str(), both(&s)), (scene, (true, true)));
        }
    }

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

    #[test]
    fn the_boss_timers_look_goes_with_the_settings() {
        let parts = ["settings".to_string()];
        let take = |mine: &Settings, file: Value| merged(mine, &serde_json::from_value(file).unwrap(), &parts, None).unwrap().0;
        let mut mine = Settings::default();
        mine.boss_timers.change(Some("ladder".into()), Some(false)).unwrap();
        let file = serde_json::to_value(shared(&mine, Value::Null, &parts, None)).unwrap();
        assert_eq!(file["settings"]["boss_timers"], serde_json::json!({ "look": "ladder", "learnt": false }));
        assert_eq!(take(&Settings::default(), file).boss_timers, mine.boss_timers);
        // One made before there was a look: yours stays. A later version's look is the first.
        assert_eq!(take(&mine, serde_json::json!({ "settings": { "hide_after_s": 30 } })).boss_timers, mine.boss_timers);
        let later = take(&mine, serde_json::json!({ "settings": { "boss_timers": { "look": "spiral", "learnt": true } } }));
        assert_eq!(later.boss_timers, Settings::default().boss_timers);
    }

    fn bar(skills: &[u32], icon_size: u16, hide_idle: bool) -> BarSetup {
        let mut b = BarSetup { skills: skills.to_vec(), hide_idle, ..BarSetup::default() };
        b.style.icon_size = icon_size;
        b.style.spacing = 9;
        b.style.tenths = false;
        b
    }

    #[test]
    fn a_widgets_own_glass_and_the_ledger_go_with_the_theme() {
        let mut mine = Settings::default();
        mine.appearance.set_glass("party", Some("clear")).unwrap();
        mine.appearance.ledger_look = "sheet".into();
        mine.appearance.ledger_columns.clear();
        let text = serde_json::to_string(&shared(&mine, Value::Null, &["theme".into()], None)).unwrap();
        let file: SharedSetup = serde_json::from_str(&text).unwrap();
        let (s, _, _) = merged(&Settings::default(), &file, &["theme".into()], None).unwrap();
        assert_eq!(s.appearance, mine.appearance);
        assert_eq!(s.appearance.glass_of("party"), "clear");
    }

    #[test]
    fn the_status_and_bar_colours_go_with_the_theme_and_an_older_setup_has_the_first() {
        let parts = ["theme".to_string()];
        let mut mine = Settings::default();
        mine.appearance.ok_color = "#5aa9ff".into();
        mine.appearance.warn_color = "#ff9f1c".into();
        mine.appearance.bad_color = "#e667c8".into();
        mine.appearance.hp_color = "#112233".into();
        mine.appearance.mp_color = "#445566".into();
        mine.appearance.line_strength = "strong".into();
        mine.appearance.color_amount = "bold".into();
        let text = serde_json::to_string(&shared(&mine, Value::Null, &parts, None)).unwrap();
        let file: SharedSetup = serde_json::from_str(&text).unwrap();
        assert_eq!(merged(&Settings::default(), &file, &parts, None).unwrap().0.appearance, mine.appearance);
        // One made before there were any: its maker's look, so the theme's colours and not yours.
        let old: SharedSetup = serde_json::from_value(serde_json::json!({ "theme": { "appearance": { "theme": "mint", "accent_color": "#aabbcc" } } })).unwrap();
        let mut its = Settings::default().appearance;
        its.theme = "mint".into();
        its.accent_color = "#aabbcc".into();
        assert_eq!(merged(&mine, &old, &parts, None).unwrap().0.appearance, its);
        // The party frames' fill is a widget's own setting, so it goes with those.
        mine.party_look.fill = "hp".into();
        let parts = ["settings".to_string()];
        let file = shared(&mine, Value::Null, &parts, None);
        assert_eq!(merged(&Settings::default(), &file, &parts, None).unwrap().0.party_look.fill, "hp");
    }

    #[test]
    fn the_name_styles_go_with_the_theme_and_an_older_setup_has_them_off() {
        use crate::store::{NameStyles, NameStylesChange};
        let parts = ["theme".to_string()];
        let mut mine = Settings::default();
        let words = |w: &str| Some(w.to_string());
        let change = NameStylesChange { on: Some(true), party: Some(false), style: words("hearth-flame"), class_code: words("18"), class_frame: words("sun-halo"), ..Default::default() };
        mine.appearance.name_styles.update(change).unwrap();
        let text = serde_json::to_string(&shared(&mine, Value::Null, &parts, None)).unwrap();
        let file: SharedSetup = serde_json::from_str(&text).unwrap();
        assert_eq!(merged(&Settings::default(), &file, &parts, None).unwrap().0.appearance, mine.appearance);
        // One made before there were any: off, as its maker had it. Without the theme, yours stay.
        let old: SharedSetup = serde_json::from_value(serde_json::json!({ "theme": { "appearance": { "theme": "mint" } } })).unwrap();
        assert_eq!(merged(&mine, &old, &parts, None).unwrap().0.appearance.name_styles, NameStyles::default());
        let parts = ["settings".to_string()];
        let others = shared(&Settings::default(), Value::Null, &parts, None);
        assert_eq!(merged(&mine, &others, &parts, None).unwrap().0.appearance, mine.appearance);
    }

    #[test]
    fn the_ornaments_go_with_the_theme_and_an_older_setup_has_the_first() {
        let parts = ["theme".to_string()];
        for theme in ["tier1", "elyos", "asmodian", "daeva"] {
            let mut mine = Settings::default();
            mine.appearance.theme = theme.into();
            for level in ["none", "trim", "regalia"] {
                mine.appearance.ornaments = level.into();
                let text = serde_json::to_string(&shared(&mine, Value::Null, &parts, None)).unwrap();
                let file: SharedSetup = serde_json::from_str(&text).unwrap();
                let its = merged(&Settings::default(), &file, &parts, None).unwrap().0.appearance;
                assert_eq!((its.theme.as_str(), its.ornaments.as_str()), (theme, level));
                assert_eq!(its, mine.appearance);
            }
            // One made before there were any, and one with a word there isn't (as read back once taken in).
            mine.appearance.ornaments = "none".into();
            for appearance in [serde_json::json!({ "theme": theme }), serde_json::json!({ "theme": theme, "ornaments": "loud" })] {
                let file: SharedSetup = serde_json::from_value(serde_json::json!({ "theme": { "appearance": appearance } })).unwrap();
                assert_eq!(merged(&mine, &file, &parts, None).unwrap().0.appearance.sanitized().ornaments, "regalia");
            }
        }
    }

    #[test]
    fn a_setup_keeps_the_font_it_carries() {
        // As v1.0.0 wrote one: its font, the former default or not, is its maker's.
        let mut you = Settings::default();
        you.font_moved = true;
        for font in ["Calibri Light", "Consolas", "Launcher"] {
            let file: SharedSetup = serde_json::from_value(serde_json::json!({ "theme": { "appearance": { "theme": "mint", "font": font } } })).unwrap();
            let (s, _, _) = merged(&you, &file, &["theme".into()], None).unwrap();
            assert_eq!((s.appearance.font.as_str(), s.appearance.theme.as_str()), (font, "mint"));
            // Read back as taking one in does: not moved again.
            static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let dir = std::env::temp_dir().join(format!("gc-setup-font-{}-{}", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
            std::fs::create_dir_all(&dir).unwrap();
            s.save(&dir);
            assert_eq!(Settings::load(&dir).appearance.font, font);
            std::fs::remove_dir_all(dir).ok();
        }
        // Whether yours was looked at isn't shared, and a file can't say it for you.
        let text = serde_json::to_string(&shared(&you, Value::Null, &PARTS.map(String::from), None)).unwrap();
        assert!(!text.contains("font_moved") && text.contains(r#""font":"Launcher""#));
        let forged: SharedSetup = serde_json::from_value(serde_json::json!({ "theme": { "font_moved": false, "appearance": {} }, "settings": { "font_moved": false } })).unwrap();
        assert!(merged(&you, &forged, &PARTS.map(String::from), None).unwrap().0.font_moved);
    }

    #[test]
    fn a_setups_picked_skills_go_over_yours_by_class() {
        let parts = ["settings".to_string()];
        let mut maker = Settings::default();
        maker.party_cooldowns_look.tracked = [("12".to_string(), vec![12_450_000])].into();
        let mut you = Settings::default();
        you.party_cooldowns_look.tracked = [("12".to_string(), vec![12_230_000]), ("17".to_string(), vec![17_390_000])].into();
        let take = |maker: &Settings| {
            let text = serde_json::to_string(&shared(maker, Value::Null, &parts, None)).unwrap();
            merged(&you, &serde_json::from_str(&text).unwrap(), &parts, None).unwrap().0.party_cooldowns_look.tracked
        };
        assert_eq!(take(&maker), [("12".to_string(), vec![12_450_000]), ("17".to_string(), vec![17_390_000])].into());
        // A setup with none leaves yours.
        assert_eq!(take(&Settings::default()), you.party_cooldowns_look.tracked);
    }

    #[test]
    fn the_party_cooldowns_look_is_shared_and_read_from_older_setups() {
        use crate::widgets::PartyCooldownsLook;
        let parts = ["settings".to_string()];
        let mut mine = Settings::default();
        mine.party_cooldowns_look = PartyCooldownsLook { layout: "grid".into(), group: "class".into(), most: 3, ..PartyCooldownsLook::default() };
        let text = serde_json::to_string(&shared(&mine, Value::Null, &parts, None)).unwrap();
        assert!(!text.contains("party_cooldowns_by_class"), "the old name isn't written any more");
        let file: SharedSetup = serde_json::from_str(&text).unwrap();
        assert_eq!(merged(&Settings::default(), &file, &parts, None).unwrap().0.party_cooldowns_look, mine.party_cooldowns_look);
        // An older version's: only the grouping changes, either way; the rest stays yours.
        for (by_class, group) in [(true, "class"), (false, "player")] {
            let old: SharedSetup = serde_json::from_value(serde_json::json!({ "settings": { "party_cooldowns_by_class": by_class } })).unwrap();
            let mut you = Settings::default();
            you.party_cooldowns_look = PartyCooldownsLook { layout: "rows".into(), group: "class".into(), ..PartyCooldownsLook::default() };
            let (s, _, _) = merged(&you, &old, &parts, None).unwrap();
            assert_eq!((s.party_cooldowns_look.layout.as_str(), s.party_cooldowns_look.group.as_str()), ("rows", group));
            // (And it's still so once saved: the old name's gone, the look has it.)
            let again: Settings = serde_json::from_str(&serde_json::to_string(&s).unwrap()).unwrap();
            assert_eq!(again.party_cooldowns_look, s.party_cooldowns_look);
        }
        // One with both goes by its look.
        let both: SharedSetup = serde_json::from_value(serde_json::json!({ "settings": { "party_cooldowns_by_class": true, "party_cooldowns_look": { "group": "player" } } })).unwrap();
        assert_eq!(merged(&mine, &both, &parts, None).unwrap().0.party_cooldowns_look.group, "player");
    }

    #[test]
    fn a_shared_setup_carries_the_widgets_sounds_and_not_the_alerts() {
        // As docs/guide.md has it: the action bars', the Rage alert's, the combat text's, the
        // market pins' and the death popup's sounds go along; what the alerts and the boss
        // casts play doesn't.
        let mut maker = Settings::default();
        let mut b = bar(&[], 40, false);
        b.sounds.ready = "builtin:sound-06".into();
        b.sounds.ending = "builtin:sound-07".into();
        b.sounds.ending_s = 5;
        maker.bars.insert("1".into(), [(1, b)].into());
        maker.vitals.rage_sound = "builtin:sound-02".into();
        maker.status_effects.sound = "builtin:sound-09".into();
        maker.status_effects.whose = "both".into();
        let mut text = crate::combattext::AreaSetup::of("dealt");
        text.sound_crit = "builtin:sound-11".into();
        text.big = vec![crate::combattext::BigRule { kinds: vec!["perfect".into()], from: 50_000, leave: "up".into(), sound: "builtin:sound-12".into() }];
        maker.combat_text.insert("dealt".into(), text);
        maker.market_pins_look.sound_choice = "builtin:sound-03".into();
        maker.death_popup.sound_choice = "builtin:sound-08".into();
        maker.sounds.insert("boss".into(), "builtin:sound-04".into());
        maker.boss_skill_sounds.insert(1_803_010, "builtin:sound-04".into());
        // Nor does how loud each widget is (a mix of your own); the main volume does.
        maker.sound_volume = 50;
        maker.set_volume("vitals", 20).unwrap();
        let text = serde_json::to_string(&shared(&maker, Value::Null, &PARTS.map(String::from), Some(1))).unwrap();
        assert!(!text.contains("builtin:sound-04") && !text.contains("sound_volumes"));
        let mut file: SharedSetup = serde_json::from_str(&text).unwrap();
        // (Nor is it taken in from a file that says so.)
        file.settings.as_mut().unwrap().insert("sound_volumes".into(), serde_json::json!({ "vitals": 20 }));
        let mut you = Settings::default();
        you.set_volume("cubes", 35).unwrap();
        you.sounds.insert("boss".into(), "builtin:sound-10".into());
        you.boss_skill_sounds.insert(1_803_250, "chime".into());
        let (s, _, _) = merged(&you, &file, &["settings".into()], Some(1)).unwrap();
        assert_eq!((s.bars["1"][&1].sounds.ready.as_str(), s.vitals.rage_sound.as_str()), ("builtin:sound-06", "builtin:sound-02"));
        assert_eq!(s.status_effects, maker.status_effects);
        assert_eq!(s.combat_text, maker.combat_text);
        assert_eq!(s.combat_text["dealt"].big[0].sound, "builtin:sound-12");
        // One shared from v1.2.0, with its big hits' sounds by kind: on the rules once it's taken in.
        let old: SharedSetup = serde_json::from_value(serde_json::json!({ "settings": { "combat_text": { "dealt": {
            "big": [{ "kinds": ["normal", "perfect"], "from": 50_000, "leave": "up" }], "sound_big_normal": "chime", "sound_big_perfect": "builtin:sound-12",
        } } } })).unwrap();
        let (taken, _, _) = merged(&you, &old, &["settings".into()], Some(1)).unwrap();
        assert_eq!(taken.combat_text["dealt"].big.iter().map(|r| (r.kinds.join("+"), r.sound.as_str())).collect::<Vec<_>>(), [("normal".to_string(), "chime"), ("perfect".to_string(), "builtin:sound-12")]);
        assert!(!serde_json::to_string(&taken).unwrap().contains("sound_big"));
        assert_eq!((s.bars["1"][&1].sounds.ending.as_str(), s.bars["1"][&1].sounds.ending_s), ("builtin:sound-07", 5));
        assert_eq!((s.market_pins_look.sound_choice.as_str(), s.death_popup.sound_choice.as_str()), ("builtin:sound-03", "builtin:sound-08"));
        assert_eq!((&s.sounds, &s.boss_skill_sounds), (&you.sounds, &you.boss_skill_sounds));
        assert_eq!((s.sound_volume, &s.sound_volumes), (50, &you.sound_volumes));
    }

    #[test]
    fn a_shared_layout_leaves_the_system_widgets_as_you_have_them() {
        let notice = crate::characternotice::WIDGET;
        let shows = |s: &Settings| s.shown_widgets().iter().any(|w| w == notice);
        let (on, mut off) = (Settings::default(), Settings::default());
        off.toggle_widget(notice).unwrap();
        for (maker, you) in [(&on, &off), (&off, &on)] {
            let text = serde_json::to_string(&shared(maker, serde_json::json!({}), &PARTS.map(String::from), None)).unwrap();
            assert!(!text.contains(notice) && !text.contains("system_widgets_off"));
            let file: SharedSetup = serde_json::from_str(&text).unwrap();
            let (s, _, _) = merged(you, &file, &PARTS.map(String::from), None).unwrap();
            assert_eq!(shows(&s), shows(you));
        }
    }

    #[test]
    fn a_shared_setup_neither_has_the_companion_nor_changes_yours() {
        use crate::companion::{CompanionSetup, Place, VOLUME};
        let mut maker = Settings::default();
        maker.companion = CompanionSetup { home: "overlay".into(), at_overlay: Some(Place { ledge: "meter".into(), along: 0.5 }), ..Default::default() };
        maker.set_volume(VOLUME, 20).unwrap();
        let text = serde_json::to_string(&shared(&maker, serde_json::json!({}), &PARTS.map(String::from), None)).unwrap();
        assert!(!text.contains("companion"), "{text}");
        // Nor from a file that someone has put one into by hand, in whichever part.
        let mut forged: SharedSetup = serde_json::from_str(&text).unwrap();
        for part in [&mut forged.layout, &mut forged.theme, &mut forged.settings] {
            part.as_mut().unwrap().insert("companion".into(), serde_json::to_value(&maker.companion).unwrap());
        }
        let mut you = Settings::default();
        you.companion = CompanionSetup { home: "launcher".into(), who: "merchant".into(), ..Default::default() };
        you.set_volume(VOLUME, 70).unwrap();
        let (s, _, taken) = merged(&you, &forged, &PARTS.map(String::from), None).unwrap();
        assert_eq!(taken, PARTS);
        assert_eq!((&s.companion, s.volume_of(VOLUME)), (&you.companion, 70));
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
