//! The Dimensional Invasion as the game says it (settings → alerts → invasions from the
//! game): when its entry opens and closes, and which invasion it is where that's known.
//! See `meter_core::worldevents` for the messages and what our recordings prove.
//!
//! The schedule (schedule.js) still gives the alert before it: the game says nothing
//! before the entry opens, so that alert is what's expected, not what will be. With this
//! on, the alert as it starts waits for the game's word while the meter hears the game,
//! and says which invasion and until when you can enter; no word, no alert. Nothing here
//! says there is no invasion: in 4 of the 10 hours our recordings cover, none was
//! announced, and whether none opened is not known. Without the game (the meter not
//! capturing, or nothing heard for a minute), the alerts are the schedule's, as before.
//!
//! The overlay's meter gets the events with each snapshot; the timer pins and the world
//! timers with `timer_pins`, and are told (`timer-pins`) the moment they change. While the
//! meter hears the game and the game hasn't opened one, the invasion's pin and row say the
//! schedule expects it, not that it's on: the same word as the alerts.

use std::sync::Arc;

use meter_core::worldevents::{invasion_place, is_invasion, WorldEvent};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::gamedata::GameData;
use crate::{lock, AppState, Phase};

/// An event whose time ran out this long ago (by this PC's clock) still shows: the
/// server's clock was 2 s ahead of the PC's in our recordings, and a PC's can be off.
const LATE_MS: u64 = 5_000;
/// The meter heard from the game this recently: it would have heard an invasion open.
const HEARD_US: u64 = 60_000_000;

/// An event on now, for the alerts, the timer pins and the world timers.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WorldEventView {
    pub id: u32,
    /// "invasion" (a Dimensional Invasion), or "other" (not named: see
    /// `meter_core::worldevents`).
    pub kind: &'static str,
    /// Which invasion, where that's known (else it's a Dimensional Invasion, no more).
    pub name: Option<String>,
    /// 1 while its entry is open, 2 while it runs.
    pub state: u8,
    /// When this time round's entry opened, and the state's start and end (ms since 1970,
    /// the server's clock).
    pub cycle_ms: u64,
    pub from_ms: u64,
    pub to_ms: u64,
}

/// The events the game says are on, named from the game data's places, leaving out those
/// whose time ran out more than [`LATE_MS`] before `now_ms`.
pub fn views<'a>(events: &[WorldEvent], place_name: impl Fn(&str) -> Option<&'a str>, now_ms: u64) -> Vec<WorldEventView> {
    events
        .iter()
        .filter(|e| e.to_ms + LATE_MS > now_ms)
        .map(|e| WorldEventView {
            id: e.id,
            kind: if is_invasion(e.id) { "invasion" } else { "other" },
            name: invasion_place(e.id).and_then(&place_name).map(str::to_string),
            state: e.state,
            cycle_ms: e.cycle_ms,
            from_ms: e.from_ms,
            to_ms: e.to_ms,
        })
        .collect()
}

/// The events on now, and whether the alerts can wait for the game's word: it's on in the
/// settings, the meter is capturing (not a replay) and heard the game in the last minute.
/// Nothing (and not waiting) when it's off.
pub fn now(app: &AppState, data: &GameData, on: bool) -> (Vec<WorldEventView>, bool) {
    if !on {
        return (Vec::new(), false);
    }
    let capturing = capturing(app);
    let (events, heard_us) = {
        let meter = app.engine.meter();
        (meter.world_events(), meter.latest_us())
    };
    // The app's clock: this PC's, the recording's in a replay (a replay's events had all
    // run out by the PC's clock, so it showed none), as the enrage countdown counts.
    let now_us = app.engine.now();
    (views(&events, |p| data.place_name(p), now_us / 1000), listening(capturing, heard_us, now_us))
}

/// The app is capturing the live game: not a replay, and not waiting for the game to start.
pub(crate) fn capturing(app: &AppState) -> bool {
    matches!(lock(&app.engine.status).phase, Phase::Capturing) && app.args.replay.is_none()
}

/// The meter is capturing and heard the game within [`HEARD_US`] of `now_us`: it would
/// have heard an invasion open.
pub(crate) fn listening(capturing: bool, heard_us: u64, now_us: u64) -> bool {
    capturing && heard_us > 0 && now_us.saturating_sub(heard_us) < HEARD_US
}

/// The events for the timer pins and the world timers (none with it off), and whether the
/// meter hears the game (their invasion is then on only once the game says so).
pub fn for_pins(app: &AppState) -> (Vec<WorldEventView>, bool) {
    let on = lock(&app.settings).invasion_from_game;
    let data = lock(&app.data);
    now(app, &data, on)
}

/// Tells the timer pins and the world timers when the events change, or the meter starts
/// or stops hearing the game (once a second, with the records): they ask only every half
/// minute, and an invasion's entry is open three.
pub fn tell_changes(handle: &AppHandle, app: &AppState) {
    let events = for_pins(app);
    let mut told = lock(&app.invasions_told);
    if *told == events {
        return;
    }
    *told = events;
    drop(told);
    crate::widgets::pins_changed(handle, app);
}

/// Invasions from the game, on or off; the alerts, timer pins and world timers follow.
#[tauri::command]
pub fn set_invasion_from_game(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.invasion_from_game = on;
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("timer-settings", ());
    crate::widgets::pins_changed(&handle, &app);
}

#[cfg(test)]
mod tests {
    use super::*;

    // 2026-10-23 15:30:01.725 UTC: an entry opening (made-up times at an invasion's).
    const OPENS: u64 = 1_792_769_401_725;

    fn event(id: u32, state: u8, from: u64, secs: u64) -> WorldEvent {
        WorldEvent { id, state, cycle_ms: OPENS, from_ms: from, to_ms: from + secs * 1000 }
    }

    fn places(p: &str) -> Option<&'static str> {
        (p == "Invasion_IncursionoftheSpirits").then_some("Incursion of the Spirits")
    }

    #[test]
    fn only_the_proven_invasion_is_named_and_the_others_are_kept_apart() {
        let list = [event(220_301, 1, OPENS, 180), event(220_101, 1, OPENS, 180), event(300_002, 2, OPENS, 1200)];
        let v = views(&list, places, OPENS + 1000);
        assert_eq!(v[0].name.as_deref(), Some("Incursion of the Spirits"));
        assert_eq!((v[1].kind, v[1].name.as_deref()), ("invasion", None), "220101 isn't known to be which");
        assert_eq!((v[2].kind, v[2].name.as_deref()), ("other", None));
        // Without the game data, no name.
        assert_eq!(views(&list, |_| None, OPENS)[0].name, None);
    }

    #[test]
    fn an_event_shows_until_its_time_is_up_by_this_pc() {
        let list = [event(220_301, 1, OPENS, 180)];
        let end = OPENS + 180_000;
        assert_eq!(views(&list, places, end + LATE_MS - 1).len(), 1, "a PC's clock a little behind the server's");
        assert!(views(&list, places, end + LATE_MS).is_empty());
        // A replay's events, hours ago.
        assert!(views(&list, places, end + 3_600_000).is_empty());
    }

    #[test]
    fn it_hears_the_game_while_capturing_and_heard_within_a_minute() {
        let now = 1_792_769_401_725_000;
        assert!(listening(true, now - HEARD_US + 1, now));
        assert!(!listening(true, now - HEARD_US, now), "a minute of nothing: not hearing");
        assert!(!listening(false, now, now), "a replay, or not capturing");
        assert!(!listening(true, 0, now), "nothing heard yet");
    }

    #[test]
    fn the_pins_are_told_whether_the_meter_hears_the_game() {
        // The timer pins and the world timers show the invasion as expected, not on, while
        // the meter hears the game and the game hasn't opened one: they need to know.
        let look = crate::widgets::PinsLook::default();
        let view = crate::widgets::PinsView { pins: vec![], look, world_events: vec![], invasion_watch: true };
        assert_eq!(serde_json::to_value(&view).unwrap()["invasion_watch"], true);
    }

    #[test]
    fn the_places_file_names_the_proven_invasion() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/places.json")).unwrap();
        let places: serde_json::Value = serde_json::from_str(&text).unwrap();
        let key = invasion_place(220_301).unwrap();
        assert_eq!(places["dungeons"][key]["name"], "Incursion of the Spirits");
        assert_eq!(places["dungeons"][key]["type"], "Dimensional Invasion");
    }

    #[test]
    fn it_is_on_unless_turned_off_and_old_settings_have_it_on() {
        assert!(crate::store::Settings::default().invasion_from_game);
        // Settings saved by v0.58.0 (without it).
        let old: crate::store::Settings = serde_json::from_str(r#"{ "alerts": ["dimensional-invasion"], "alert_lead_min": 5 }"#).unwrap();
        assert!(old.invasion_from_game && old.alerts == ["dimensional-invasion"]);
        let off: crate::store::Settings = serde_json::from_str(r#"{ "invasion_from_game": false }"#).unwrap();
        assert!(!off.invasion_from_game);
        let saved = serde_json::to_value(&off).unwrap();
        assert_eq!(saved["invasion_from_game"], false);
    }
}
