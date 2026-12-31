//! How the launcher looks: the scene behind it, how it's drawn, how much it moves, and the
//! colours you've changed. Its own setting beside the appearance, which stays the overlay's:
//! "reset appearance" leaves this alone, and this leaves the overlay alone.
//!
//! Which scenes and presets there are is the page's to know (ui/scene.js lists them, and
//! ui/looks.js makes a saved look whole by that list). Here a look is only kept, and only
//! what can be one: names that are plain words, colours that are colours, and not too many of
//! either. A shared setup's theme carries it, so that's checked whoever wrote it. A scene
//! this version hasn't got is kept as it is, and the page shows its first.
//!
//! What's the launcher's but not its look (kept on top, the page to start on, the menu folded,
//! what closing does) is yours alone, and is kept apart in the settings (`launcher_*`).

use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::store::is_hex_color;
use crate::{lock, AppState};

pub const STYLES: [&str; 2] = ["dither", "clean"];
pub const SCALES: [&str; 3] = ["fine", "medium", "chunky"];
pub const MOTIONS: [&str; 3] = ["full", "subtle", "still"];
/// The most scenes or presets anything is kept for, and the most colours of one preset.
const MOST: usize = 64;
const COLOURS_MOST: usize = 12;

/// How the scenes are drawn, each one of [`STYLES`]: the pictures, everything drawn from
/// colours, and the pond, which is too finely drawn for Dither to be its first. A file from
/// before the pond had its own has none for it, and reads as that first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Styles {
    pub artwork: String,
    pub colour: String,
    pub pond: String,
}

impl Default for Styles {
    fn default() -> Self {
        Self { artwork: "clean".into(), colour: "dither".into(), pond: "clean".into() }
    }
}

/// (ui/looks.js has the same first values, as `DEFAULT`.)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LauncherLook {
    pub scene: String,
    /// The preset picked last in each scene that has some. (And, as "horizon-before", the one a
    /// scene had before one with a tile of its own in Themes: ui/looks.js.)
    pub presets: BTreeMap<String, String>,
    pub styles: Styles,
    /// The size of Dither's cells, and how much the scene moves.
    pub scale: String,
    pub motion: String,
    /// A guild's preset has ornaments: its crest on Home, and its emblem by the app's name. So
    /// do Atreia's three, each its sigil in both places. Each is on until you leave it out, and kept
    /// whatever scene is on.
    pub crest: bool,
    pub emblem: bool,
    /// The colours you've changed, by preset: one for each of its palette, None where it's
    /// still the preset's own.
    pub colours: BTreeMap<String, Vec<Option<String>>>,
}

impl Default for LauncherLook {
    fn default() -> Self {
        Self {
            scene: "flare".into(),
            presets: BTreeMap::new(),
            styles: Styles::default(),
            scale: SCALES[0].into(),
            motion: MOTIONS[0].into(),
            crest: true,
            emblem: true,
            colours: BTreeMap::new(),
        }
    }
}

/// A scene's or a preset's name: a short plain word.
fn is_name(s: &str) -> bool {
    (1..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn one_of(now: String, choices: &[&str], first: String) -> String {
    if choices.contains(&now.as_str()) {
        now
    } else {
        first
    }
}

impl LauncherLook {
    /// Keeps what can be a look; anything else is as at first.
    pub fn sanitized(self) -> Self {
        let first = Self::default();
        let colour = |c: Option<String>| c.filter(|c| is_hex_color(c)).map(|c| c.to_ascii_lowercase());
        Self {
            scene: if is_name(&self.scene) { self.scene } else { first.scene },
            presets: self.presets.into_iter().filter(|(scene, preset)| is_name(scene) && is_name(preset)).take(MOST).collect(),
            styles: Styles {
                artwork: one_of(self.styles.artwork, &STYLES, first.styles.artwork),
                colour: one_of(self.styles.colour, &STYLES, first.styles.colour),
                pond: one_of(self.styles.pond, &STYLES, first.styles.pond),
            },
            scale: one_of(self.scale, &SCALES, first.scale),
            motion: one_of(self.motion, &MOTIONS, first.motion),
            crest: self.crest,
            emblem: self.emblem,
            colours: self
                .colours
                .into_iter()
                .filter(|(preset, _)| is_name(preset))
                .map(|(preset, own)| (preset, own.into_iter().take(COLOURS_MOST).map(colour).collect::<Vec<_>>()))
                .filter(|(_, own)| own.iter().any(Option::is_some))
                .take(MOST)
                .collect(),
        }
    }
}

/// The look as the settings have it. One that isn't a look at all is the first one: it
/// mustn't lose every other setting in the file.
pub fn look_read<'de, D: Deserializer<'de>>(from: D) -> Result<LauncherLook, D::Error> {
    Ok(serde_json::from_value(Value::deserialize(from)?).unwrap_or_default())
}

#[tauri::command]
pub fn launcher_look(app: State<'_, Arc<AppState>>) -> LauncherLook {
    lock(&app.settings).launcher_look.clone()
}

/// The launcher's look as its page has it now; saved, and told to the pages in windows of
/// their own, as "launcher-look", and to the overlay while it's arranged. (Not to the launcher:
/// only that changes it here. A reset or a setup taken in is told to all of them. Nothing about
/// the window's frame is touched, which would close a colour picker that's open.)
#[tauri::command]
pub fn set_launcher_look(handle: AppHandle, app: State<'_, Arc<AppState>>, look: LauncherLook) {
    let look = look.sanitized();
    {
        let mut s = lock(&app.settings);
        s.launcher_look = look.clone();
        s.save(&app.config_dir);
    }
    // The overlay has the launcher's look only while it's arranged (hud.js); it reads it anew each time.
    if app.hud_editing.load(Ordering::SeqCst) {
        let overlay = crate::hud::HUD;
        let _ = handle.emit_to(overlay, "launcher-look", look.clone());
    }
    crate::popout::tell_all(&handle, &app, "launcher-look", look);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Deserialize)]
    struct File {
        #[serde(default, deserialize_with = "look_read")]
        launcher_look: LauncherLook,
    }

    fn read(v: Value) -> LauncherLook {
        serde_json::from_value::<File>(v).unwrap().launcher_look.sanitized()
    }

    #[test]
    fn a_file_without_it_or_with_junk_reads_as_the_first_look() {
        for junk in [
            json!({}),
            json!({ "launcher_look": null }),
            json!({ "launcher_look": "eclipse" }),
            json!({ "launcher_look": { "scene": 4 } }),
            json!({ "launcher_look": { "crest": "off", "emblem": false } }),
            json!({ "launcher_look": { "crest": null } }),
            json!({ "launcher_look": { "emblem": 0 } }),
            json!({ "launcher_look": { "scene": "../x", "scale": "", "motion": "fast", "styles": { "artwork": "pixel" }, "presets": { "horizon": "<b>" }, "colours": { "rose": ["red", null], "a b": ["#112233"] } } }),
        ] {
            assert_eq!(read(junk.clone()), LauncherLook::default(), "{junk}");
        }
        // Which is Flare, dithered finely and moving; the pictures and the pond start clean, and
        // a guild's preset would have its crest and its emblem.
        let first = json!({
            "scene": "flare", "presets": {}, "styles": { "artwork": "clean", "colour": "dither", "pond": "clean" },
            "scale": "fine", "motion": "full", "crest": true, "emblem": true, "colours": {}
        });
        assert_eq!(serde_json::to_value(LauncherLook::default()).unwrap(), first);
    }

    #[test]
    fn a_look_saved_with_the_scene_that_was_first_before_keeps_it() {
        let saved = json!({
            "scene": "eclipse", "presets": {}, "styles": { "artwork": "clean", "colour": "dither", "pond": "clean" },
            "scale": "fine", "motion": "full", "crest": true, "emblem": true, "colours": {}
        });
        let l = read(json!({ "launcher_look": saved.clone() }));
        assert_eq!(serde_json::to_value(&l).unwrap(), saved);
    }

    #[test]
    fn a_look_is_kept_as_the_page_has_it() {
        let saved = json!({
            "scene": "horizon", "presets": { "horizon": "aurora", "current": "ash" }, "styles": { "artwork": "dither", "colour": "clean", "pond": "dither" },
            "scale": "medium", "motion": "still", "crest": false, "emblem": true, "colours": { "aurora": [null, "#62dbb2", null, null, null] }
        });
        let l = read(json!({ "launcher_look": saved.clone() }));
        assert_eq!(serde_json::to_value(&l).unwrap(), saved);
        assert_eq!(l.clone().sanitized(), l);
        // Saved before the pond had a style of its own: that one as at first, the others as kept.
        let before = read(json!({ "launcher_look": { "scene": "pond", "styles": { "artwork": "dither", "colour": "dither" } } }));
        assert_eq!(before.styles, Styles { artwork: "dither".into(), colour: "dither".into(), pond: "clean".into() });
        // A scene and a preset only a later version has stay too.
        let later = read(json!({ "launcher_look": { "scene": "garden-2", "presets": { "garden-2": "dusk" } } }));
        assert_eq!((later.scene.as_str(), later.presets["garden-2"].as_str()), ("garden-2", "dusk"));
        // Colours are kept in small letters; one that isn't a colour is the preset's own.
        let l = read(json!({ "launcher_look": { "colours": { "koi": ["#F6EFE4", "blue"] } } }));
        assert_eq!(l.colours["koi"], [Some("#f6efe4".to_string()), None]);
    }

    #[test]
    fn a_guilds_crest_and_emblem_are_on_until_left_out_and_each_is_kept_alone() {
        // From before there were any: both, and the rest as it was saved.
        let before = read(json!({ "launcher_look": { "scene": "horizon", "presets": { "horizon": "tier1" }, "motion": "still" } }));
        assert_eq!((before.crest, before.emblem), (true, true));
        assert_eq!((before.presets["horizon"].as_str(), before.motion.as_str()), ("tier1", "still"));
        // Atreia's sigils have the same two.
        for (scene, preset) in [("horizon", "tier1"), ("atreia", "elyos"), ("atreia", "asmodian"), ("atreia", "daeva")] {
            for (crest, emblem) in [(true, true), (false, true), (true, false), (false, false)] {
                let l = read(json!({ "launcher_look": { "scene": scene, "presets": { scene: preset }, "crest": crest, "emblem": emblem } }));
                assert_eq!((l.scene.as_str(), l.presets[scene].as_str(), l.crest, l.emblem), (scene, preset, crest, emblem));
                // Written and read again, and with another scene on: the preset too.
                let again = read(json!({ "launcher_look": LauncherLook { scene: "flare".into(), ..l } }));
                assert_eq!((again.scene.as_str(), again.presets[scene].as_str(), again.crest, again.emblem), ("flare", preset, crest, emblem));
            }
        }
        // Only one of them said: the other's on.
        let one = read(json!({ "launcher_look": { "emblem": false } }));
        assert_eq!((one.crest, one.emblem), (true, false));
    }

    #[test]
    fn a_file_cant_fill_the_settings_with_it() {
        let many: BTreeMap<String, Vec<Option<String>>> = (0..1000).map(|n| (format!("p{n}"), vec![Some("#112233".into()); 1000])).collect();
        let l = LauncherLook { colours: many, presets: (0..1000).map(|n| (format!("s{n}"), "p".into())).collect(), ..LauncherLook::default() }.sanitized();
        assert_eq!((l.colours.len(), l.presets.len()), (MOST, MOST));
        assert!(l.colours.values().all(|own| own.len() == COLOURS_MOST));
    }

    /// Read out of the source, as there's no window to tell in a test. The overlay asks for
    /// the look when it's told it's being arranged, and is told a new one only while it is. So
    /// a look is kept before it's asked whether it's arranged, and it's known to be arranged
    /// before the overlay is told: then one picked at that very moment is never missed.
    #[test]
    fn the_overlay_is_told_a_new_look_only_while_arranged_and_misses_none() {
        fn body<'a>(code: &'a str, name: &str) -> &'a str {
            code.split(&format!("pub fn {name}")).nth(1).unwrap().split("\n}\n").next().unwrap()
        }
        fn at(code: &str, what: &str) -> usize {
            assert_eq!(code.matches(what).count(), 1, "{what}");
            code.find(what).unwrap()
        }
        let own = include_str!("launcherlook.rs").replace("\r\n", "\n");
        let set = body(&own, "set_launcher_look(");
        // Kept, and the settings let go of; then asked, and the overlay told inside that alone.
        let order = ["lock(&app.settings)", "s.save(", "\n    }\n    // The overlay", "if app.hud_editing.load(", ".emit_to(overlay, \"launcher-look\"", "\n    }\n    crate::popout::tell_all("];
        assert!(order.map(|what| at(set, what)).is_sorted(), "{set}");
        assert_eq!(set.matches("emit").count(), 1, "{set}");
        let hud = include_str!("hud.rs").replace("\r\n", "\n");
        let edit = body(&hud, "hud_edit<");
        assert!(at(edit, "app.hud_editing.store(on, ") < at(edit, ".emit(\"hud-edit\", on)"), "{edit}");
    }
}
