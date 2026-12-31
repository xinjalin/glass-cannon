//! The shugo companion: a small character that lives in the launcher or on the overlay, walks
//! about on the edges of what's there, and nyerks when it's clicked. Off until you give it a
//! home (settings → appearance).
//!
//! All it does is the pages' own (`ui/mate.js`); here is only what's kept of it: where it
//! lives, who it is, how it behaves, and where you last put it down in each place. It isn't a
//! widget of the overlay (it's in none of `widgets::WIDGETS`), but it sounds, so it has a
//! volume beside theirs ([`VOLUME`]).
//!
//! It's yours: a shared setup neither has it nor changes it.

use std::ops::RangeInclusive;
use std::sync::Arc;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::{lock, AppState};

/// Where it lives: nowhere, in the launcher, or on the overlay with the widgets.
pub const HOMES: [&str; 3] = ["off", "launcher", "overlay"];
/// Who it is.
pub const WHO: [&str; 2] = ["scholar", "merchant"];
/// How big it is: 96, 128 or 176 pixels wide.
pub const SIZES: [&str; 3] = ["small", "medium", "large"];
/// When it makes a sound: only when it's clicked or picked up, or by itself as well, from now
/// and then to often.
pub const SPEAKS: [&str; 4] = ["touch", "rarely", "sometimes", "often"];
/// How far it wanders, from its own edge and the ones beside it to all over.
pub const ROAMS: [&str; 3] = ["little", "some", "much"];
/// How far along a ledge it can be: from its left end to its right one.
const ALONG: RangeInclusive<f64> = 0.0..=1.0;
/// The longest name of a ledge that's kept, in characters.
const MAX_LEDGE: usize = 200;
/// Its volume's key among the widgets' own ([`crate::sounds::volume_ids`]).
pub const VOLUME: &str = "companion";

/// Where you put it down: on which edge (the page's own name for it), and how far along.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Place {
    pub ledge: String,
    /// See [`ALONG`].
    pub along: f64,
}

impl Place {
    /// Whether it's one a page would give.
    fn valid(&self) -> bool {
        let name = !self.ledge.is_empty() && self.ledge.chars().count() <= MAX_LEDGE && !self.ledge.chars().any(char::is_control);
        name && ALONG.contains(&self.along)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct CompanionSetup {
    /// One of [`HOMES`].
    pub home: String,
    /// One of [`WHO`].
    pub who: String,
    /// One of [`SIZES`].
    pub size: String,
    /// It's heard at all.
    pub sound: bool,
    /// When it's heard: one of [`SPEAKS`]. (Of no effect without its sound.)
    pub speaks: String,
    /// It stays where it's put: no wandering.
    pub quiet: bool,
    /// How far it wanders: one of [`ROAMS`]. (Of no effect while it stays where it's put.)
    pub roams: String,
    /// On the overlay: it can be clicked and picked up while you play, not only while
    /// arranging. (It can then take a click meant for the game.)
    pub play_touch: bool,
    /// Where it was last put in each; None: it picks a place itself.
    pub at_launcher: Option<Place>,
    pub at_overlay: Option<Place>,
}

impl Default for CompanionSetup {
    fn default() -> Self {
        Self {
            home: HOMES[0].into(),
            who: WHO[0].into(),
            size: SIZES[1].into(),
            sound: true,
            speaks: SPEAKS[0].into(),
            quiet: false,
            roams: ROAMS[1].into(),
            play_touch: false,
            at_launcher: None,
            at_overlay: None,
        }
    }
}

/// Changes to make; `None` leaves a setting as it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionChange {
    pub home: Option<String>,
    pub who: Option<String>,
    pub size: Option<String>,
    pub sound: Option<bool>,
    pub speaks: Option<String>,
    pub quiet: Option<bool>,
    pub roams: Option<String>,
    pub play_touch: Option<bool>,
    pub at_launcher: Option<Place>,
    pub at_overlay: Option<Place>,
}

impl CompanionSetup {
    /// Applies a change, or refuses it whole: with a word there isn't (a home, a character, a
    /// size, a way of speaking or of roaming), or a place there can't be, nothing changes.
    pub fn update(&mut self, c: CompanionChange) -> Result<(), String> {
        for (what, new, choices) in [
            ("home", &c.home, &HOMES[..]),
            ("character", &c.who, &WHO),
            ("size", &c.size, &SIZES),
            ("way of speaking", &c.speaks, &SPEAKS),
            ("way of roaming", &c.roams, &ROAMS),
        ] {
            if let Some(v) = new.as_deref().filter(|v| !choices.contains(v)) {
                return Err(format!("the companion has no {what} called {v}"));
            }
        }
        if [&c.at_launcher, &c.at_overlay].into_iter().flatten().any(|p| !p.valid()) {
            return Err("the companion can't be put there".into());
        }
        for (now, new) in [
            (&mut self.home, c.home),
            (&mut self.who, c.who),
            (&mut self.size, c.size),
            (&mut self.speaks, c.speaks),
            (&mut self.roams, c.roams),
        ] {
            if let Some(v) = new {
                *now = v;
            }
        }
        for (now, new) in [(&mut self.sound, c.sound), (&mut self.quiet, c.quiet), (&mut self.play_touch, c.play_touch)] {
            *now = new.unwrap_or(*now);
        }
        for (now, new) in [(&mut self.at_launcher, c.at_launcher), (&mut self.at_overlay, c.at_overlay)] {
            if new.is_some() {
                *now = new;
            }
        }
        Ok(())
    }

    /// Repairs values from a hand-edited settings file.
    pub fn sanitized(mut self) -> Self {
        let first = Self::default();
        for (now, choices, first) in [
            (&mut self.home, &HOMES[..], first.home),
            (&mut self.who, &WHO, first.who),
            (&mut self.size, &SIZES, first.size),
            (&mut self.speaks, &SPEAKS, first.speaks),
            (&mut self.roams, &ROAMS, first.roams),
        ] {
            if !choices.contains(&now.as_str()) {
                *now = first;
            }
        }
        for at in [&mut self.at_launcher, &mut self.at_overlay] {
            *at = at.take().filter(Place::valid);
        }
        self
    }
}

/// The companion as the settings have it. One that can't be read is as at first: it mustn't
/// lose every other setting in the file.
pub fn companion_read<'de, D: Deserializer<'de>>(from: D) -> Result<CompanionSetup, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).unwrap_or_default())
}

#[tauri::command]
pub fn companion_setup(app: State<'_, Arc<AppState>>) -> CompanionSetup {
    lock(&app.settings).companion.clone()
}

/// Changes the companion; saved, and told to every window (it may move from one to another).
#[tauri::command]
pub fn set_companion(handle: AppHandle, app: State<'_, Arc<AppState>>, change: CompanionChange) -> Result<CompanionSetup, String> {
    let mut s = lock(&app.settings);
    s.companion.update(change)?;
    s.save(&app.config_dir);
    let out = s.companion.clone();
    drop(s);
    let _ = handle.emit("companion-setup", &out);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Settings;
    use serde_json::json;

    fn change(v: Value) -> CompanionChange {
        serde_json::from_value(v).unwrap()
    }

    /// The settings as a start reads them from a file with `json` in it.
    fn load(json: &Value) -> Settings {
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-companion-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("settings.json"), json.to_string()).unwrap();
        let s = Settings::load(&dir);
        assert!(!dir.join("settings.json.bad").exists(), "{json}");
        // Saved and read again, the same.
        s.save(&dir);
        assert_eq!(Settings::load(&dir).companion, s.companion, "{json}");
        std::fs::remove_dir_all(dir).ok();
        s
    }

    #[test]
    fn it_is_off_at_first_and_with_a_file_from_before_it() {
        let first = json!({
            "home": "off", "who": "scholar", "size": "medium", "sound": true, "speaks": "touch", "quiet": false, "roams": "some",
            "play_touch": false, "at_launcher": null, "at_overlay": null
        });
        assert_eq!(serde_json::to_value(CompanionSetup::default()).unwrap(), first);
        assert_eq!(CompanionSetup::default().sanitized(), CompanionSetup::default());
        assert_eq!(Settings::default().companion, CompanionSetup::default());
        assert_eq!(load(&json!({ "hide_after_s": 30 })).companion, CompanionSetup::default());
        // Half of one: the rest as at first.
        let half = load(&json!({ "companion": { "home": "overlay", "at_overlay": { "ledge": "meter", "along": 0.25 } } })).companion;
        assert_eq!(half, CompanionSetup { home: "overlay".into(), at_overlay: Some(Place { ledge: "meter".into(), along: 0.25 }), ..Default::default() });
        // One saved before it spoke by itself or roamed further: what you'd set stays, and it's
        // heard only when it's touched.
        let before = load(&json!({ "companion": {
            "home": "launcher", "who": "merchant", "size": "large", "sound": false, "quiet": true, "play_touch": true, "at_launcher": null, "at_overlay": null
        } }));
        let want = CompanionSetup { home: "launcher".into(), who: "merchant".into(), size: "large".into(), sound: false, quiet: true, play_touch: true, ..Default::default() };
        assert_eq!((want.speaks.as_str(), want.roams.as_str()), ("touch", "some"));
        assert_eq!(before.companion, want);
    }

    #[test]
    fn a_file_with_junk_for_it_costs_no_other_setting() {
        for junk in [json!(null), json!("launcher"), json!([1]), json!({ "home": 4 }), json!({ "sound": "loud" }), json!({ "speaks": true }), json!({ "roams": 2 }), json!({ "home": "overlay", "at_overlay": { "ledge": "meter" } })] {
            let s = load(&json!({ "companion": junk, "hide_after_s": 30 }));
            assert_eq!((&s.companion, s.hide_after_s), (&CompanionSetup::default(), 30), "{junk}");
        }
        // What there isn't goes back to what it is at first, a place there can't be is none; the
        // rest stays.
        let s = load(&json!({ "companion": {
            "home": "desktop", "who": "guard", "size": "huge", "speaks": "always", "roams": "", "sound": false, "quiet": true, "play_touch": true,
            "at_launcher": { "ledge": "", "along": 0.5 }, "at_overlay": { "ledge": "meter", "along": 1.5 }
        } }));
        assert_eq!(s.companion, CompanionSetup { sound: false, quiet: true, play_touch: true, ..Default::default() });
    }

    #[test]
    fn each_change_changes_that_alone() {
        let first = serde_json::to_value(CompanionSetup::default()).unwrap();
        let place = json!({ "ledge": "home/tile-1", "along": 0.5 });
        for (sent, kept, value) in [
            ("home", "home", json!("launcher")),
            ("home", "home", json!("overlay")),
            ("who", "who", json!("merchant")),
            ("size", "size", json!("small")),
            ("size", "size", json!("large")),
            ("sound", "sound", json!(false)),
            ("speaks", "speaks", json!("touch")),
            ("speaks", "speaks", json!("rarely")),
            ("speaks", "speaks", json!("sometimes")),
            ("speaks", "speaks", json!("often")),
            ("roams", "roams", json!("little")),
            ("roams", "roams", json!("some")),
            ("roams", "roams", json!("much")),
            ("quiet", "quiet", json!(true)),
            ("playTouch", "play_touch", json!(true)),
            ("atLauncher", "at_launcher", place.clone()),
            ("atOverlay", "at_overlay", place.clone()),
        ] {
            let mut c = CompanionSetup::default();
            c.update(change(json!({ sent: value }))).unwrap();
            let mut want = first.clone();
            want[kept] = value;
            assert_eq!(serde_json::to_value(&c).unwrap(), want, "{sent}");
            assert_eq!(c.clone().sanitized(), c);
            // Nothing in a change, or null: as it is.
            let was = c.clone();
            c.update(change(json!({}))).unwrap();
            c.update(change(json!({ sent: null }))).unwrap();
            assert_eq!(c, was, "{sent}");
        }
        // Either end of a ledge is on it.
        for along in [0.0, 1.0] {
            let mut c = CompanionSetup::default();
            c.update(change(json!({ "atLauncher": { "ledge": "floor", "along": along } }))).unwrap();
            assert_eq!(c.at_launcher, Some(Place { ledge: "floor".into(), along }));
        }
        // Several at once; and sent away, it's remembered as it was.
        let mut c = CompanionSetup::default();
        c.update(change(json!({ "home": "launcher", "who": "merchant", "atLauncher": place }))).unwrap();
        c.update(change(json!({ "home": "off" }))).unwrap();
        assert_eq!((c.home.as_str(), c.who.as_str(), c.at_launcher.is_some()), ("off", "merchant", true));
    }

    #[test]
    fn a_change_with_a_bad_value_changes_nothing() {
        let was = CompanionSetup { home: "launcher".into(), at_launcher: Some(Place { ledge: "floor".into(), along: 0.5 }), ..Default::default() };
        for bad in [
            json!({ "home": "desktop" }),
            json!({ "home": "" }),
            json!({ "who": "Scholar" }),
            json!({ "size": "huge" }),
            json!({ "speaks": "always" }),
            json!({ "speaks": "Often" }),
            json!({ "roams": "a lot" }),
            json!({ "roams": "" }),
            json!({ "atLauncher": { "ledge": "", "along": 0.5 } }),
            json!({ "atLauncher": { "ledge": "a\nb", "along": 0.5 } }),
            json!({ "atLauncher": { "ledge": "x".repeat(MAX_LEDGE + 1), "along": 0.5 } }),
            json!({ "atOverlay": { "ledge": "meter", "along": -0.01 } }),
            json!({ "atOverlay": { "ledge": "meter", "along": 1.01 } }),
        ] {
            // Not even what's good beside it.
            let mut sent = json!({ "quiet": true, "sound": false, "who": "merchant" });
            sent.as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
            let mut c = was.clone();
            assert!(c.update(change(sent)).is_err(), "{bad}");
            assert_eq!(c, was, "{bad}");
        }
        for along in [f64::NAN, f64::INFINITY] {
            assert!(was.clone().update(CompanionChange { at_overlay: Some(Place { ledge: "meter".into(), along }), ..Default::default() }).is_err());
        }
        // What isn't even of its kind never gets that far.
        for not in [json!({ "sound": "yes" }), json!({ "home": 1 }), json!({ "speaks": false }), json!({ "roams": 1 }), json!({ "atLauncher": { "ledge": "floor" } }), json!({ "atLauncher": { "ledge": 2, "along": 0.5 } })] {
            assert!(serde_json::from_value::<CompanionChange>(not.clone()).is_err(), "{not}");
        }
    }
}
