//! The attack direction (overlay → attack direction): a word on the overlay that says where
//! your last hit landed from: behind, the front or the side of your target. Off until it's
//! turned on, like any widget; the words, which of them show, their colours, the text's size,
//! how long a word stays and whether only bosses count are set beside it while arranging.
//!
//! Which hits count is the meter's to say ([`meter_core::direction`]); here are the settings,
//! and the answer for the widget: sent to it as hits are read ([`push`]), and given when it
//! asks (as it loads, and now and then in case something sent didn't arrive).

use std::ops::RangeInclusive;
use std::sync::Arc;

use meter_core::direction::LandedFrom;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::{lock, AppState};

/// The widget's name.
pub const WIDGET: &str = "attack-direction";
/// The colours a word can have, each the theme's own.
pub const TONES: [&str; 5] = ["good", "warn", "bad", "accent", "plain"];
/// The words as they are at first: from behind, the front and the side.
pub const WORDS: [&str; 3] = ["BEHIND", "FRONT", "SIDE"];
/// The most characters a word has.
pub const WORD_MOST: usize = 24;
/// The text's size, in percent of its own.
pub const SIZES: RangeInclusive<u16> = 50..=300;
/// How long a word stays after the last hit, in seconds. (After 2 s without a hit the next
/// one lands from somewhere else about as often as not.)
pub const STAYS: RangeInclusive<u16> = 1..=5;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DirectionSetup {
    /// Whether each shows, its word and its colour (one of [`TONES`]).
    pub back: bool,
    pub back_word: String,
    pub back_tone: String,
    pub front: bool,
    pub front_word: String,
    pub front_tone: String,
    pub side: bool,
    pub side_word: String,
    pub side_tone: String,
    /// See [`SIZES`].
    pub size: u16,
    /// See [`STAYS`].
    pub stays: u16,
    /// Only hits on bosses count.
    pub bosses: bool,
}

impl Default for DirectionSetup {
    fn default() -> Self {
        let [back_word, front_word, side_word] = WORDS.map(String::from);
        Self {
            back: true,
            back_word,
            back_tone: "good".into(),
            front: true,
            front_word,
            front_tone: "bad".into(),
            side: true,
            side_word,
            side_tone: "warn".into(),
            size: 100,
            stays: 2,
            bosses: false,
        }
    }
}

/// A word as it's kept: on one line, without space round it, at most [`WORD_MOST`]
/// characters; none left: `first`, the one it has at first.
fn word(typed: &str, first: &str) -> String {
    let line: String = typed.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let cut: String = line.trim().chars().take(WORD_MOST).collect();
    match cut.trim_end() {
        "" => first.into(),
        kept => kept.into(),
    }
}

impl DirectionSetup {
    pub fn update(&mut self, c: DirectionChange) {
        for (v, now) in [(c.back, &mut self.back), (c.front, &mut self.front), (c.side, &mut self.side), (c.bosses, &mut self.bosses)] {
            if let Some(v) = v {
                *now = v;
            }
        }
        for (v, now) in [(c.back_word, &mut self.back_word), (c.front_word, &mut self.front_word), (c.side_word, &mut self.side_word)] {
            if let Some(v) = v {
                *now = v;
            }
        }
        // (A colour there isn't is ignored, not taken for the first one.)
        for (v, now) in [(c.back_tone, &mut self.back_tone), (c.front_tone, &mut self.front_tone), (c.side_tone, &mut self.side_tone)] {
            if let Some(v) = v.filter(|v| TONES.contains(&v.as_str())) {
                *now = v;
            }
        }
        for (range, v, now) in [(&SIZES, c.size, &mut self.size), (&STAYS, c.stays, &mut self.stays)] {
            if let Some(v) = v {
                *now = v.clamp(i64::from(*range.start()), i64::from(*range.end())) as u16;
            }
        }
        *self = std::mem::take(self).sanitized();
    }

    /// Repairs values from a hand-edited settings file (or someone's setup).
    pub fn sanitized(mut self) -> Self {
        let first = Self::default();
        for (now, first) in [(&mut self.back_word, &first.back_word), (&mut self.front_word, &first.front_word), (&mut self.side_word, &first.side_word)] {
            *now = word(now, first);
        }
        for (now, first) in [(&mut self.back_tone, first.back_tone), (&mut self.front_tone, first.front_tone), (&mut self.side_tone, first.side_tone)] {
            if !TONES.contains(&now.as_str()) {
                *now = first;
            }
        }
        self.size = self.size.clamp(*SIZES.start(), *SIZES.end());
        self.stays = self.stays.clamp(*STAYS.start(), *STAYS.end());
        self
    }
}

/// Changes to make, by the settings' own names; `None` leaves a setting as it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct DirectionChange {
    pub back: Option<bool>,
    /// An empty word: the one it has at first.
    pub back_word: Option<String>,
    pub back_tone: Option<String>,
    pub front: Option<bool>,
    pub front_word: Option<String>,
    pub front_tone: Option<String>,
    pub side: Option<bool>,
    pub side_word: Option<String>,
    pub side_tone: Option<String>,
    /// Any number: clamped.
    pub size: Option<i64>,
    pub stays: Option<i64>,
    pub bosses: Option<bool>,
}

#[tauri::command]
pub fn attack_direction_setup(app: State<'_, Arc<AppState>>) -> DirectionSetup {
    lock(&app.settings).attack_direction.clone()
}

fn save(handle: &AppHandle, app: &AppState, change: impl FnOnce(&mut DirectionSetup)) -> DirectionSetup {
    let mut s = lock(&app.settings);
    change(&mut s.attack_direction);
    let setup = s.attack_direction.clone();
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("attack-direction-setup", &setup);
    setup
}

/// Changes the widget's settings; saved, and sent to it.
#[tauri::command]
pub fn set_attack_direction(handle: AppHandle, app: State<'_, Arc<AppState>>, change: DirectionChange) -> DirectionSetup {
    save(&handle, &app, |s| s.update(change))
}

/// Puts the widget's settings back as they were at first.
#[tauri::command]
pub fn reset_attack_direction(handle: AppHandle, app: State<'_, Arc<AppState>>) -> DirectionSetup {
    save(&handle, &app, |s| *s = DirectionSetup::default())
}

/// Where your last hit landed from, as the widget is told.
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct Direction {
    /// Goes up with every hit counted and every clearing: an answer with a lower one is old.
    pub seq: u64,
    /// None: no hit yet, or the last one's target is another now, dead or of another login.
    pub from: Option<LandedFrom>,
    /// How long ago it landed.
    pub age_ms: u64,
    /// Its target is a boss.
    pub boss: bool,
}

fn direction(app: &AppState, only_bosses: bool) -> Direction {
    let now = app.engine.now();
    let (seq, last) = {
        let meter = app.engine.meter();
        let d = meter.attack_direction();
        (d.seq(), d.last(only_bosses))
    };
    Direction { seq, from: last.map(|h| h.from), age_ms: last.map_or(0, |h| now.saturating_sub(h.ts_us) / 1000), boss: last.is_some_and(|h| h.boss) }
}

/// Where your last hit landed from: what the widget asks as it loads and now and then after.
#[tauri::command]
pub fn attack_direction(app: State<'_, Arc<AppState>>) -> Direction {
    let only_bosses = lock(&app.settings).attack_direction.bosses;
    direction(&app, only_bosses)
}

/// Sends the overlay where your last hit landed from, when that has changed since the last
/// time (`sent`: its number then) and the widget is showing. Called as game messages arrive:
/// one answer however many hits they held, the newest.
pub fn push(handle: &AppHandle, app: &AppState, sent: &mut u64) {
    let seq = app.engine.meter().attack_direction().seq();
    if seq == *sent {
        return;
    }
    *sent = seq;
    let (showing, only_bosses) = {
        let s = lock(&app.settings);
        (s.overlay_on && s.widgets.iter().any(|w| w == WIDGET), s.attack_direction.bosses)
    };
    if showing {
        let _ = handle.emit_to(crate::hud::HUD, "attack-direction", direction(app, only_bosses));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Settings;

    #[test]
    fn it_starts_off_with_its_own_words() {
        // Settings from before it: as at first, and the widget off.
        let s: Settings = serde_json::from_str("{}").unwrap();
        assert_eq!(s.attack_direction, DirectionSetup::default());
        assert!(crate::widgets::WIDGETS.contains(&WIDGET));
        assert!(!s.widgets.contains(&WIDGET.to_string()), "off until turned on");
        let d = s.attack_direction;
        assert_eq!((d.back, d.back_word.as_str(), d.back_tone.as_str()), (true, "BEHIND", "good"));
        assert_eq!((d.front, d.front_word.as_str(), d.front_tone.as_str()), (true, "FRONT", "bad"));
        assert_eq!((d.side, d.side_word.as_str(), d.side_tone.as_str()), (true, "SIDE", "warn"));
        assert_eq!((d.size, d.stays, d.bosses), (100, 2, false));
        // As it starts, nothing needs repair.
        assert_eq!(DirectionSetup::default().sanitized(), DirectionSetup::default());
        // Half a setup: the rest as at first.
        let half: DirectionSetup = serde_json::from_str(r#"{ "side": false, "back_word": "yes" }"#).unwrap();
        assert_eq!(half, DirectionSetup { side: false, back_word: "yes".into(), ..DirectionSetup::default() });
    }

    #[test]
    fn a_word_is_short_and_on_one_line() {
        for (typed, kept) in [
            ("  back  ", "back"),
            ("", "BEHIND"),
            (" \t\r\n ", "BEHIND"),
            ("two\nlines", "two lines"),
            ("<b>bold</b>", "<b>bold</b>"),
            ("abcdefghijklmnopqrstuvwxyz", "abcdefghijklmnopqrstuvwx"),
            // Cut at a space: none left at its end. Counted in characters, not bytes.
            ("abcdefghijklmnopqrstuvw xyz", "abcdefghijklmnopqrstuvw"),
            ("ééééééééééééééééééééééééé", "éééééééééééééééééééééééé"),
        ] {
            assert_eq!(word(typed, "BEHIND"), kept, "{typed:?}");
        }
    }

    #[test]
    fn changes_stay_valid() {
        let mut d = DirectionSetup::default();
        // As the panel sends one.
        d.update(serde_json::from_str(r#"{ "back_word": "  IN THE BACK ", "back_tone": "accent", "front": false, "size": 9000, "stays": 0, "bosses": true }"#).unwrap());
        assert_eq!(
            d,
            DirectionSetup { back_word: "IN THE BACK".into(), back_tone: "accent".into(), front: false, size: 300, stays: 1, bosses: true, ..DirectionSetup::default() }
        );
        // A colour there isn't is ignored; an emptied word is the first one again.
        d.update(DirectionChange { back_tone: Some("#ff0000".into()), back_word: Some(" ".into()), size: Some(-4), stays: Some(60), ..Default::default() });
        assert_eq!((d.back_tone.as_str(), d.back_word.as_str(), d.size, d.stays), ("accent", "BEHIND", 50, 5));
        // Nothing named: nothing changed.
        let was = d.clone();
        d.update(DirectionChange::default());
        assert_eq!(d, was);
    }

    #[test]
    fn a_hand_edited_file_is_repaired() {
        let saved = r##"{ "back_word": "   ", "front_word": "a word far longer than any that fits", "side_word": "left\u0000 or right", "back_tone": "url(x)", "front_tone": "plain", "side": false, "size": 4, "stays": 900 }"##;
        let fixed = serde_json::from_str::<DirectionSetup>(saved).unwrap().sanitized();
        assert_eq!((fixed.back_word.as_str(), fixed.front_word.as_str(), fixed.side_word.as_str()), ("BEHIND", "a word far longer than a", "left  or right"));
        assert_eq!((fixed.back_tone.as_str(), fixed.front_tone.as_str(), fixed.side_tone.as_str()), ("good", "plain", "warn"));
        assert_eq!((fixed.side, fixed.size, fixed.stays), (false, 50, 5));
        // And as the settings are read at a start, or from someone's setup.
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-attack-direction-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("settings.json"), format!(r#"{{ "attack_direction": {saved} }}"#)).unwrap();
        let read = Settings::load(&dir).attack_direction;
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(read, fixed);
    }

    #[test]
    fn it_goes_with_a_shared_setup() {
        let mut mine = Settings::default();
        mine.attack_direction.back_word = "good spot".into();
        mine.attack_direction.stays = 4;
        let parts = ["settings".to_string()];
        let file = crate::setup::shared(&mine, serde_json::json!({}), &parts, None);
        let (theirs, _, _) = crate::setup::merged(&Settings::default(), &file, &parts, None).unwrap();
        assert_eq!(theirs.attack_direction, mine.attack_direction);
    }

    #[test]
    fn the_widget_is_told_in_its_own_words() {
        let d = Direction { seq: 812, from: Some(LandedFrom::Back), age_ms: 14, boss: true };
        assert_eq!(serde_json::to_value(d).unwrap(), serde_json::json!({ "seq": 812, "from": "back", "age_ms": 14, "boss": true }));
        let none = Direction { seq: 813, from: None, age_ms: 0, boss: false };
        assert_eq!(serde_json::to_value(none).unwrap()["from"], serde_json::Value::Null);
    }
}
