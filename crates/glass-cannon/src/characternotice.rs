//! The character notice: a small widget that shows while the app is reading the game but
//! doesn't know which character is yours, and says what to do about it.
//!
//! The game names your character's entity in two messages (see `meter_core::entities`): your
//! own appearance, sent at login and with every map load (another zone, a dungeon, a
//! teleport, one within the same map too), and your stats, sent when they change. The app
//! started after you're in the game has heard neither, and standing still in town the stats
//! can stay away for minutes (194 s in our recording of 2026-12-30). Until one comes, all
//! that's about you (your row, the vitals, the action bars, the cooldowns, the combat text)
//! has nothing to show. A teleport by a Kibelisk, or entering the game again from the
//! character screen, brings your appearance at once: that's what the notice says to do.
//!
//! At the character screen itself no character is yours yet, however long you stay there, and
//! the game is heard all the same (its clock). So it waits until something of the world has
//! come (see `meter_core::loading`): in a login that's with the message that names you.
//!
//! It's a system widget (`widgets::SYSTEM_WIDGETS`): on until you turn it off.

use std::sync::Arc;
use std::time::{Duration, Instant};

use meter_core::meter::Meter;
use serde::Serialize;
use tauri::State;

use crate::{invasions, lock, AppState};

/// The widget, by its name on the overlay.
pub const WIDGET: &str = "character-notice";
/// It shows once this has passed with the game's world heard and your character not known: as
/// you enter the game or a map loads, they're known in a moment.
const WAIT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct Notice {
    show: bool,
}

/// The notice, given whether the game's world is `heard` and your character `known`; `since`, when
/// it was first so that it's heard and not known, is kept from one asking to the next.
fn notice(since: &mut Option<Instant>, heard: bool, known: bool, now: Instant) -> Notice {
    if !heard || known {
        *since = None;
        return Notice { show: false };
    }
    let began = *since.get_or_insert(now);
    Notice { show: now.saturating_duration_since(began) >= WAIT }
}

/// The app is capturing the live game, heard it in the last minute (as the invasion alerts have
/// it: see `invasions::listening`), and what it hears is the world, not the character screen.
fn heard(capturing: bool, meter: &Meter, now_us: u64) -> bool {
    invasions::listening(capturing, meter.latest_us(), now_us) && meter.in_world()
}

/// Whether the notice shows (the widget asks once a second): the app hears the live game's
/// world ([`heard`]) and hasn't known your character for [`WAIT`].
#[tauri::command]
pub fn character_notice(app: State<'_, Arc<AppState>>) -> Notice {
    let capturing = invasions::capturing(&app);
    let now_us = app.engine.now();
    let (known, heard) = {
        let meter = app.engine.meter();
        (meter.registry().self_id().is_some(), heard(capturing, &meter, now_us))
    };
    let mut since = lock(&app.character_unknown);
    notice(&mut since, heard, known, Instant::now())
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::entities::{OPCODE_SELF_SPAWN, OPCODE_SELF_STATS};
    use meter_core::hp::OPCODE_HP;
    use meter_core::loading::OPCODE_LOGIN;

    #[test]
    fn it_shows_after_five_seconds_of_hearing_the_game_and_not_knowing_you() {
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut since = None;
        let mut ask = |heard, known, ms| notice(&mut since, heard, known, at(ms)).show;
        assert!(!ask(true, false, 0));
        assert!(!ask(true, false, 4_999), "a login may be under way");
        assert!(ask(true, false, 5_000) && ask(true, false, 60_000));
        // Known: it goes at once.
        assert!(!ask(true, true, 61_000));
        // Five seconds from the start again, whichever broke them.
        assert!(!ask(true, false, 62_000) && !ask(true, false, 66_000));
        assert!(!ask(false, false, 66_500), "the game isn't heard");
        assert!(!ask(true, false, 67_000) && !ask(true, false, 71_999));
        assert!(ask(true, false, 72_000));
    }

    #[test]
    fn nothing_shows_without_the_live_game() {
        let start = Instant::now();
        let heard_us = 1_792_769_401_725_000;
        // The last thing heard: someone's HP.
        let shows = |capturing, heard_us, now_us| {
            let mut meter = Meter::default();
            if heard_us > 0 {
                meter.feed(heard_us, OPCODE_HP, &[]);
            }
            let heard = heard(capturing, &meter, now_us);
            let mut since = None;
            notice(&mut since, heard, false, start);
            notice(&mut since, heard, false, start + WAIT * 10).show
        };
        assert!(shows(true, heard_us, heard_us + 1_000_000));
        assert!(!shows(false, heard_us, heard_us), "a replay, idle, or waiting for the game");
        assert!(!shows(true, 0, heard_us), "capturing, but nothing of the game's seen yet");
        assert!(!shows(true, heard_us, heard_us + 120_000_000), "the game is gone");
    }

    #[test]
    fn an_ordinary_login_never_shows_it_however_long_the_character_screen() {
        const S: u64 = 1_000_000;
        const CLOCK: u16 = 0x3600;
        let (start, began_us) = (Instant::now(), 1_797_628_282_000_000);
        // Asked once a second, as the widget does; what came by then: (second, opcode, payload).
        let shown = |heard_then: &[(u64, u16, &[u8])], seconds: u64| -> Vec<u64> {
            let (mut meter, mut since) = (Meter::default(), None);
            (0..seconds)
                .filter(|s| {
                    let now_us = began_us + s * S;
                    meter.feed(now_us, CLOCK, &[0; 8]);
                    for (_, opcode, payload) in heard_then.iter().filter(|(at, ..)| at == s) {
                        meter.feed(now_us, *opcode, payload);
                    }
                    let known = meter.registry().self_id().is_some();
                    let heard = heard(true, &meter, now_us);
                    notice(&mut since, heard, known, start + Duration::from_secs(*s)).show
                })
                .collect()
        };
        // As recorded on 2026-12-18: 37 s at the character screen, then in, named with the first
        // of the world.
        let stats: &[u8] = &[0xff, 0x18, 0, 0];
        assert!(shown(&[(1, OPCODE_LOGIN, &[]), (38, OPCODE_HP, &[]), (38, OPCODE_SELF_STATS, stats)], 60).is_empty());
        // The app started once you're there: five seconds after the first of the world, until
        // you're named.
        assert_eq!(shown(&[(0, OPCODE_HP, &[]), (20, OPCODE_SELF_STATS, stats)], 60), (5..20).collect::<Vec<_>>());
        // You do what it says, by the character screen: it goes there, and doesn't come back.
        assert_eq!(shown(&[(0, OPCODE_HP, &[]), (10, OPCODE_LOGIN, &[]), (40, OPCODE_HP, &[]), (40, OPCODE_SELF_STATS, stats)], 60), (5..10).collect::<Vec<_>>());
    }

    #[test]
    fn the_page_is_told_only_whether_it_shows() {
        assert_eq!(serde_json::to_value(Notice { show: true }).unwrap(), serde_json::json!({ "show": true }));
    }

    #[test]
    fn a_map_load_or_your_stats_tell_who_you_are() {
        // What the notice advises has to work: your own appearance names you, with no login
        // seen before it; so do your stats when they change.
        use meter_core::entities::Registry;
        // Entity 3199, 5 bytes, a name's length and the name.
        let spawn = [&[0xff, 0x18, 0, 0, 0, 0, 0, 12][..], b"Testmainchar"].concat();
        for (opcode, payload) in [(OPCODE_SELF_SPAWN, spawn), (OPCODE_SELF_STATS, vec![0xff, 0x18, 0, 0])] {
            let mut r = Registry::default();
            assert_eq!(r.self_id(), None);
            r.observe(opcode, &payload);
            assert_eq!(r.self_id(), Some(3199), "{opcode:#x}");
        }
    }
}
