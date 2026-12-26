//! How the vitals arcs widget looks (settings → overlay → vitals arcs): the arcs' look,
//! roundness and thickness, whether they always show, their numbers (what, how big, on what, at which end) and the cast's look.
//! A Brawler's Rage arc and its alert when full are set here too.
//! Each change is saved and sent to the widget at once.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::RangeInclusive;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::{lock, AppState};

/// The arcs' looks: thick with a dark track; thin lines with a glow; cut into cells; thick,
/// dark at the bottom and bright at the fill's end; a light frame with the fill inside it;
/// thin with notches outside them at a quarter, half and three quarters.
pub const STYLES: [&str; 6] = ["solid", "thin", "segmented", "gradient", "framed", "ticks"];
/// An effect over any look: none, or an element along each side arc in its own colour (an
/// outer arc's outward, an inner arc's inward): flames; lightning bolts; holy light, a halo
/// with rays; darkness, smoky wisps; blood, drops running down and dripping off; earth,
/// stone crumbling off; nature, vines and leaves; void, dark motes pulled in; wind, streaks
/// rushing up; frost, shards of ice and snowflakes; feathers, a wing's plumes and loose ones
/// floating down; pulse, the arc's glow breathing with a wave of light running up it.
pub const EFFECTS: [&str; 13] = ["none", "flames", "lightning", "holy", "darkness", "blood", "earth", "nature", "void", "wind", "frost", "feathers", "pulse"];
/// What's behind the numbers: a dark outline, a soft shadow, a dark plate, nothing.
pub const TEXT_BACKINGS: [&str; 4] = ["outline", "shadow", "plate", "none"];
/// Which end of the arcs the numbers go by.
pub const TEXT_PLACES: [&str; 2] = ["top", "bottom"];
/// The numbers: value and max, the share in percent, or the share by each arc's end with
/// the values under them.
pub const NUMBERS: [&str; 3] = ["value", "percent", "both"];
/// The cast: along an arc under your feet, or a straight bar with its time at each end.
pub const CASTS: [&str; 2] = ["arc", "bar"];
/// Where a side arc can go: a side, and outside (the thicker line) or inside it.
pub const SPOTS: [&str; 4] = ["left-outer", "left-inner", "right-outer", "right-inner"];
/// The numbers' size, in percent of the overlay's text.
pub const TEXT_SIZES: RangeInclusive<u16> = 50..=200;
/// How round the arcs are, in percent: 0 straight, 50 as they were, 100 the roundest.
pub const ROUNDNESS: RangeInclusive<u16> = 0..=100;
/// The side arcs, each of which can be turned off (only HP and stamina, say).
pub const SIDE_ARCS: [&str; 4] = ["hp", "stamina", "mp", "flight"];
/// The arcs (and the shield over the HP arc) that can have a colour of their own.
pub const COLOURED: [&str; 7] = ["hp", "stamina", "mp", "flight", "cast", "shield", "rage"];
/// How thick the arcs are, in percent of each look's own.
pub const WIDTHS: RangeInclusive<u16> = 50..=300;
/// An effect's strength (how much of it), brightness (how clearly it shows), size (how far
/// it reaches off the arcs) and speed, each in percent of its own.
pub const EFFECT_STRENGTHS: RangeInclusive<u16> = 25..=300;
pub const EFFECT_BRIGHTNESSES: RangeInclusive<u16> = 25..=300;
pub const EFFECT_SIZES: RangeInclusive<u16> = 50..=200;
pub const EFFECT_SPEEDS: RangeInclusive<u16> = 25..=300;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct VitalsSetup {
    pub style: String,
    /// See [`EFFECTS`].
    pub effect: String,
    /// See [`EFFECT_STRENGTHS`], [`EFFECT_BRIGHTNESSES`], [`EFFECT_SIZES`],
    /// [`EFFECT_SPEEDS`].
    pub effect_strength: u16,
    pub effect_brightness: u16,
    pub effect_size: u16,
    pub effect_speed: u16,
    pub roundness: u16,
    pub text_size: u16,
    pub text_backing: String,
    pub text_at: String,
    pub numbers: String,
    pub cast: String,
    /// Each side arc's spot (see [`SPOTS`]): one arc to a spot, all four placed.
    pub arc_spots: BTreeMap<String, String>,
    pub width: u16,
    /// The arcs' tracks show even with nothing to fill them (no value yet, no cast).
    pub always_show: bool,
    /// An arc hides while it's full (HP with no shield on it), and comes back as it drops.
    pub hide_full: bool,
    /// Your cast shows under your feet.
    pub show_cast: bool,
    /// Colours of your own ("#rrggbb"), by arc (see [`COLOURED`]); the rest keep theirs.
    pub colours: BTreeMap<String, String>,
    /// HP lost stays as a pale trail for a moment, then shrinks away.
    pub trail: bool,
    /// The HP arc turns yellow at half HP and red at a fifth.
    pub hp_warn: bool,
    /// The side arcs turned off (see [`SIDE_ARCS`]); the others show.
    pub hidden_arcs: BTreeSet<String>,
    /// A Brawler's Rage on an arc of its own over your head (a spot no side arc takes, so
    /// nothing else moves for it); only a Brawler's Rage ever fills it.
    pub rage_arc: bool,
    /// The Rage arc pulses while Rage is full (and you're not in Rampage).
    pub rage_pulse: bool,
    /// ...and only in a fight: out of one Rage fills up by itself.
    pub rage_in_fight: bool,
    /// What plays as Rage becomes full: nothing (as at first), the chime, a built-in sound,
    /// or one of your sound files (see [`crate::sounds`]).
    pub rage_sound: String,
}

impl Default for VitalsSetup {
    fn default() -> Self {
        Self {
            style: STYLES[0].into(),
            effect: EFFECTS[0].into(),
            effect_strength: 100,
            effect_brightness: 100,
            effect_size: 100,
            effect_speed: 100,
            roundness: 50,
            text_size: 100,
            text_backing: TEXT_BACKINGS[0].into(),
            text_at: TEXT_PLACES[0].into(),
            numbers: NUMBERS[0].into(),
            cast: CASTS[0].into(),
            arc_spots: default_spots(),
            width: 100,
            always_show: false,
            hide_full: false,
            show_cast: true,
            colours: BTreeMap::new(),
            trail: false,
            hp_warn: false,
            hidden_arcs: BTreeSet::new(),
            rage_arc: true,
            rage_pulse: true,
            rage_in_fight: true,
            rage_sound: crate::sounds::NONE.into(),
        }
    }
}

/// Changes to make; `None` leaves a setting as it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VitalsChange {
    pub style: Option<String>,
    pub effect: Option<String>,
    /// Any number: clamped.
    pub effect_strength: Option<i64>,
    pub effect_brightness: Option<i64>,
    pub effect_size: Option<i64>,
    pub effect_speed: Option<i64>,
    pub roundness: Option<i64>,
    pub text_size: Option<i64>,
    pub text_backing: Option<String>,
    pub text_at: Option<String>,
    pub numbers: Option<String>,
    pub cast: Option<String>,

    pub width: Option<i64>,
    pub always_show: Option<bool>,
    pub hide_full: Option<bool>,
    pub show_cast: Option<bool>,
    /// The colours of your own, all of them (an empty map: the built-in ones).
    pub colours: Option<BTreeMap<String, String>>,
    pub trail: Option<bool>,
    pub hp_warn: Option<bool>,
    /// A side arc to show or hide, with `arc_shown`, or to move, with `spot` (the arc there
    /// moves to where this one was).
    pub arc: Option<String>,
    pub arc_shown: Option<bool>,
    pub spot: Option<String>,
    pub rage_arc: Option<bool>,
    pub rage_pulse: Option<bool>,
    pub rage_in_fight: Option<bool>,
    /// A sound choice (see [`crate::sounds::is_choice`]); anything else is ignored.
    pub rage_sound: Option<String>,
}

/// As at first: HP and stamina on the left, MP and flight power on the right.
fn default_spots() -> BTreeMap<String, String> {
    SIDE_ARCS.iter().zip(SPOTS).map(|(a, s)| ((*a).into(), s.into())).collect()
}

/// Each side arc in a spot of its own.
fn valid_spots(s: &BTreeMap<String, String>) -> bool {
    let arcs: BTreeSet<&str> = s.keys().map(String::as_str).collect();
    let spots: BTreeSet<&str> = s.values().map(String::as_str).collect();
    arcs == SIDE_ARCS.into_iter().collect() && spots == SPOTS.into_iter().collect()
}

fn is_hex_colour(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// The colours kept: known arcs, real colours.
fn valid_colours(c: BTreeMap<String, String>) -> BTreeMap<String, String> {
    c.into_iter().filter(|(k, v)| COLOURED.contains(&k.as_str()) && is_hex_colour(v)).map(|(k, v)| (k, v.to_ascii_lowercase())).collect()
}

fn pick(choices: &[&str], v: Option<String>, now: &mut String) {
    if let Some(v) = v.filter(|v| choices.contains(&v.as_str())) {
        *now = v;
    }
}

fn clamp(range: &RangeInclusive<u16>, v: i64) -> u16 {
    v.clamp(i64::from(*range.start()), i64::from(*range.end())) as u16
}

impl VitalsSetup {
    pub fn update(&mut self, c: VitalsChange) {
        pick(&STYLES, c.style, &mut self.style);
        pick(&EFFECTS, c.effect, &mut self.effect);
        pick(&TEXT_BACKINGS, c.text_backing, &mut self.text_backing);
        pick(&TEXT_PLACES, c.text_at, &mut self.text_at);
        pick(&NUMBERS, c.numbers, &mut self.numbers);
        pick(&CASTS, c.cast, &mut self.cast);
        if let Some(r) = c.roundness {
            self.roundness = clamp(&ROUNDNESS, r);
        }
        if let Some(t) = c.text_size {
            self.text_size = clamp(&TEXT_SIZES, t);
        }
        if let Some(w) = c.width {
            self.width = clamp(&WIDTHS, w);
        }
        if let Some(v) = c.effect_strength {
            self.effect_strength = clamp(&EFFECT_STRENGTHS, v);
        }
        if let Some(v) = c.effect_brightness {
            self.effect_brightness = clamp(&EFFECT_BRIGHTNESSES, v);
        }
        if let Some(v) = c.effect_size {
            self.effect_size = clamp(&EFFECT_SIZES, v);
        }
        if let Some(v) = c.effect_speed {
            self.effect_speed = clamp(&EFFECT_SPEEDS, v);
        }
        if let Some(a) = c.always_show {
            self.always_show = a;
        }
        if let Some(h) = c.hide_full {
            self.hide_full = h;
        }
        if let Some(s) = c.show_cast {
            self.show_cast = s;
        }
        if let Some(c) = c.colours {
            self.colours = valid_colours(c);
        }
        if let Some(t) = c.trail {
            self.trail = t;
        }
        if let Some(w) = c.hp_warn {
            self.hp_warn = w;
        }
        let arc = c.arc.filter(|a| SIDE_ARCS.contains(&a.as_str()));
        if let (Some(arc), Some(spot)) = (&arc, c.spot.filter(|s| SPOTS.contains(&s.as_str()))) {
            // Swapped with the arc there.
            let was = self.arc_spots.get(arc).cloned().unwrap_or_default();
            if let Some(other) = self.arc_spots.iter().find(|(_, s)| **s == spot).map(|(a, _)| a.clone()) {
                self.arc_spots.insert(other, was);
            }
            self.arc_spots.insert(arc.clone(), spot);
        }
        if let (Some(arc), Some(shown)) = (arc, c.arc_shown) {
            if shown {
                self.hidden_arcs.remove(&arc);
            } else {
                self.hidden_arcs.insert(arc);
            }
        }
        if let Some(r) = c.rage_arc {
            self.rage_arc = r;
        }
        if let Some(r) = c.rage_pulse {
            self.rage_pulse = r;
        }
        if let Some(r) = c.rage_in_fight {
            self.rage_in_fight = r;
        }
        if let Some(r) = c.rage_sound.filter(|r| crate::sounds::is_choice(r)) {
            self.rage_sound = r;
        }
    }

    /// Repairs values from a hand-edited settings file.
    pub fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        let keep = |choices: &[&str], v: String, d: String| if choices.contains(&v.as_str()) { v } else { d };
        self.style = keep(&STYLES, self.style, fixed.style);
        self.effect = keep(&EFFECTS, self.effect, fixed.effect);
        self.text_backing = keep(&TEXT_BACKINGS, self.text_backing, fixed.text_backing);
        self.text_at = keep(&TEXT_PLACES, self.text_at, fixed.text_at);
        self.numbers = keep(&NUMBERS, self.numbers, fixed.numbers);
        self.cast = keep(&CASTS, self.cast, fixed.cast);
        self.roundness = self.roundness.min(*ROUNDNESS.end());
        if !TEXT_SIZES.contains(&self.text_size) {
            self.text_size = fixed.text_size;
        }
        if !WIDTHS.contains(&self.width) {
            self.width = fixed.width;
        }
        if !EFFECT_STRENGTHS.contains(&self.effect_strength) {
            self.effect_strength = fixed.effect_strength;
        }
        if !EFFECT_BRIGHTNESSES.contains(&self.effect_brightness) {
            self.effect_brightness = fixed.effect_brightness;
        }
        if !EFFECT_SIZES.contains(&self.effect_size) {
            self.effect_size = fixed.effect_size;
        }
        if !EFFECT_SPEEDS.contains(&self.effect_speed) {
            self.effect_speed = fixed.effect_speed;
        }
        self.colours = valid_colours(self.colours);
        self.hidden_arcs.retain(|a| SIDE_ARCS.contains(&a.as_str()));
        if !valid_spots(&self.arc_spots) {
            self.arc_spots = fixed.arc_spots;
        }
        if !crate::sounds::is_choice(&self.rage_sound) {
            self.rage_sound = fixed.rage_sound;
        }
        self
    }
}

#[tauri::command]
pub fn vitals_setup(app: State<'_, Arc<AppState>>) -> VitalsSetup {
    lock(&app.settings).vitals.clone()
}

/// Changes the vitals arcs' look; saved, and sent to the widget.
#[tauri::command]
pub fn set_vitals(handle: AppHandle, app: State<'_, Arc<AppState>>, change: VitalsChange) -> VitalsSetup {
    let mut s = lock(&app.settings);
    s.vitals.update(change);
    s.save(&app.config_dir);
    let setup = s.vitals.clone();
    drop(s);
    let _ = handle.emit("vitals-setup", &setup);
    setup
}

/// Puts the vitals arcs' look back as it was at first.
#[tauri::command]
pub fn reset_vitals(handle: AppHandle, app: State<'_, Arc<AppState>>) -> VitalsSetup {
    let mut s = lock(&app.settings);
    s.vitals = VitalsSetup::default();
    s.save(&app.config_dir);
    let setup = s.vitals.clone();
    drop(s);
    let _ = handle.emit("vitals-setup", &setup);
    setup
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_stay_valid() {
        let mut v = VitalsSetup::default();
        v.update(VitalsChange { style: Some("thin".into()), roundness: Some(250), text_size: Some(5), text_at: Some("bottom".into()), ..Default::default() });
        assert_eq!((v.style.as_str(), v.roundness, v.text_size, v.text_at.as_str()), ("thin", 100, 50, "bottom"));
        // Unknown choices are ignored.
        v.update(VitalsChange { style: Some("wavy".into()), numbers: Some("roman".into()), cast: Some("bar".into()), ..Default::default() });
        assert_eq!((v.style.as_str(), v.numbers.as_str(), v.cast.as_str()), ("thin", "value", "bar"));
        v.update(VitalsChange { width: Some(1000), always_show: Some(true), ..Default::default() });
        assert_eq!((v.width, v.always_show), (300, true));
        assert!(!v.hide_full);
        v.update(VitalsChange { hide_full: Some(true), ..Default::default() });
        assert!(v.hide_full);
        assert!(v.show_cast, "the cast shows unless turned off");
        v.update(VitalsChange { show_cast: Some(false), ..Default::default() });
        assert!(!v.show_cast);
        // Colours: known arcs and real colours only, all at once.
        let colours = [("hp", "#FF0000"), ("shield", "#ffffff"), ("wings", "#00ff00"), ("mp", "blue")];
        v.update(VitalsChange { colours: Some(colours.iter().map(|(k, c)| ((*k).into(), (*c).into())).collect()), ..Default::default() });
        assert_eq!(v.colours.iter().map(|(k, c)| (k.as_str(), c.as_str())).collect::<Vec<_>>(), [("hp", "#ff0000"), ("shield", "#ffffff")]);
        v.update(VitalsChange { colours: Some(BTreeMap::new()), ..Default::default() });
        assert!(v.colours.is_empty());
        // The newer looks, and the trail.
        v.update(VitalsChange { style: Some("framed".into()), trail: Some(true), ..Default::default() });
        assert_eq!((v.style.as_str(), v.trail), ("framed", true));
        // Flames, over any look; an unknown effect ignored.
        assert_eq!(v.effect, "none");
        v.update(VitalsChange { effect: Some("flames".into()), ..Default::default() });
        v.update(VitalsChange { effect: Some("plasma".into()), ..Default::default() });
        assert_eq!((v.style.as_str(), v.effect.as_str()), ("framed", "flames"));
        assert!(!v.hp_warn);
        v.update(VitalsChange { hp_warn: Some(true), ..Default::default() });
        assert!(v.hp_warn);
        // Only HP and stamina: MP and flight power off; an unknown arc ignored.
        for arc in ["mp", "flight", "wings"] {
            v.update(VitalsChange { arc: Some(arc.into()), arc_shown: Some(false), ..Default::default() });
        }
        assert_eq!(v.hidden_arcs.iter().map(String::as_str).collect::<Vec<_>>(), ["flight", "mp"]);
        v.update(VitalsChange { arc: Some("mp".into()), arc_shown: Some(true), ..Default::default() });
        // HP to the right, outside: MP, there before, takes HP's spot; stamina to the left,
        // outside, in HP's old spot again (MP inside it now); a spot that isn't one ignored.
        let spots = |v: &VitalsSetup| SIDE_ARCS.map(|a| v.arc_spots[a].clone());
        assert_eq!(spots(&v), ["left-outer", "left-inner", "right-outer", "right-inner"]);
        let to = |arc: &str, spot: &str| VitalsChange { arc: Some(arc.into()), spot: Some(spot.into()), ..Default::default() };
        v.update(to("hp", "right-outer"));
        assert_eq!(spots(&v), ["right-outer", "left-inner", "left-outer", "right-inner"]);
        v.update(to("stamina", "left-outer"));
        v.update(to("stamina", "up"));
        assert_eq!(spots(&v), ["right-outer", "left-outer", "left-inner", "right-inner"]);
        assert_eq!(v.hidden_arcs.iter().map(String::as_str).collect::<Vec<_>>(), ["flight"]);
    }

    #[test]
    fn an_effects_strength_size_and_speed_stay_in_range() {
        let mut v = VitalsSetup::default();
        assert_eq!(v.effect_brightness, 100);
        v.update(VitalsChange { effect_brightness: Some(175), ..Default::default() });
        assert_eq!((v.effect_brightness, v.effect_strength), (175, 100));
        v.update(VitalsChange { effect_brightness: Some(-40), ..Default::default() });
        assert_eq!(v.effect_brightness, 25);
        let read: VitalsSetup = serde_json::from_str(r#"{ "effect_brightness": 4000 }"#).unwrap();
        assert_eq!(read.sanitized().effect_brightness, 100);
        assert_eq!((v.effect_strength, v.effect_size, v.effect_speed), (100, 100, 100));
        v.update(VitalsChange { effect_strength: Some(250), effect_size: Some(150), effect_speed: Some(50), ..Default::default() });
        assert_eq!((v.effect_strength, v.effect_size, v.effect_speed), (250, 150, 50));
        v.update(VitalsChange { effect_strength: Some(9000), effect_size: Some(-5), effect_speed: Some(0), ..Default::default() });
        assert_eq!((v.effect_strength, v.effect_size, v.effect_speed), (300, 50, 25));
        // From a settings file: out of range, as at first; and a file from before them.
        let read: VitalsSetup = serde_json::from_str(r#"{ "effect_strength": 5, "effect_size": 999, "effect_speed": 1000 }"#).unwrap();
        let read = read.sanitized();
        assert_eq!((read.effect_strength, read.effect_size, read.effect_speed), (100, 100, 100));
        let old: VitalsSetup = serde_json::from_str(r#"{ "effect": "flames" }"#).unwrap();
        assert_eq!((old.effect_strength, old.effect_size, old.effect_speed), (100, 100, 100));
    }

    #[test]
    fn every_effect_is_kept_and_unknown_ones_fall_back_to_none() {
        for effect in EFFECTS {
            let mut v = VitalsSetup::default();
            v.update(VitalsChange { effect: Some(effect.into()), ..Default::default() });
            assert_eq!(v.effect, effect);
            let read: VitalsSetup = serde_json::from_str(&format!(r#"{{ "effect": "{effect}" }}"#)).unwrap();
            assert_eq!(read.sanitized().effect, effect);
        }
        // Unknown ones: ignored as a change, put back to none from a settings file (a name's
        // case matters too).
        let mut v = VitalsSetup::default();
        v.update(VitalsChange { effect: Some("void".into()), ..Default::default() });
        for junk in ["plasma", "Lightning", "", " wind"] {
            v.update(VitalsChange { effect: Some(junk.into()), ..Default::default() });
            assert_eq!(v.effect, "void");
            let read: VitalsSetup = serde_json::from_str(&format!(r#"{{ "effect": "{junk}" }}"#)).unwrap();
            assert_eq!(read.sanitized().effect, "none");
        }
    }

    #[test]
    fn spots_that_dont_place_each_arc_once_are_put_back() {
        let mut v = VitalsSetup::default();
        v.arc_spots.insert("mp".into(), "left-outer".into());
        assert_eq!(v.sanitized().arc_spots, default_spots());
    }

    #[test]
    fn a_settings_file_without_it_or_with_junk_reads_as_the_defaults() {
        let v: VitalsSetup = serde_json::from_str("{}").unwrap();
        assert_eq!(v, VitalsSetup::default());
        let v: VitalsSetup = serde_json::from_str(r#"{ "style": "wavy", "effect": "smoke", "text_size": 7, "roundness": 30, "width": 9 }"#).unwrap();
        let v = v.sanitized();
        assert_eq!((v.style.as_str(), v.effect.as_str(), v.text_size, v.roundness, v.width), ("solid", "none", 100, 30, 100));
    }

    #[test]
    fn the_rage_arc_and_its_alert() {
        // At first: the arc and its pulse on, kept to fights, and no sound (that's chosen).
        let mut v = VitalsSetup::default();
        assert_eq!((v.rage_arc, v.rage_pulse, v.rage_in_fight, v.rage_sound.as_str()), (true, true, true, "none"));
        v.update(VitalsChange { rage_arc: Some(false), rage_pulse: Some(false), rage_in_fight: Some(false), rage_sound: Some("chime".into()), ..Default::default() });
        assert_eq!((v.rage_arc, v.rage_pulse, v.rage_in_fight, v.rage_sound.as_str()), (false, false, false, "chime"));
        v.update(VitalsChange { rage_sound: Some("Air Horn.wav".into()), ..Default::default() });
        assert_eq!(v.rage_sound, "Air Horn.wav");
        // A built-in sound is one, and stays from a settings file.
        let built_in: VitalsSetup = serde_json::from_str(r#"{ "rage_sound": "builtin:sound-02" }"#).unwrap();
        assert_eq!(built_in.sanitized().rage_sound, "builtin:sound-02");
        // Not a sound choice: ignored as a change, put back to none from a settings file.
        v.update(VitalsChange { rage_sound: Some("../settings.json".into()), ..Default::default() });
        assert_eq!(v.rage_sound, "Air Horn.wav");
        let read: VitalsSetup = serde_json::from_str(r#"{ "rage_sound": "..\\evil.mp3", "rage_pulse": false }"#).unwrap();
        let read = read.sanitized();
        assert_eq!((read.rage_sound.as_str(), read.rage_pulse, read.rage_arc), ("none", false, true));
        // Its own colour, as the other arcs have.
        v.update(VitalsChange { colours: Some([("rage".to_string(), "#FF8800".to_string())].into()), ..Default::default() });
        assert_eq!(v.colours["rage"], "#ff8800");
        // The side arcs' spots are as they were: the Rage arc takes none of them.
        assert_eq!(v.arc_spots, default_spots());
    }

    #[test]
    fn a_settings_file_from_before_the_rage_arc_keeps_its_arcs_where_they_were() {
        // As v0.58.0 saved it: arcs moved and one hidden, no Rage settings.
        let old = r##"{ "style": "thin", "arc_spots": { "hp": "right-outer", "stamina": "left-inner", "mp": "left-outer", "flight": "right-inner" },
                       "hidden_arcs": ["flight"], "colours": { "hp": "#ff0000" } }"##;
        let v: VitalsSetup = serde_json::from_str(old).unwrap();
        let v = v.sanitized();
        assert_eq!(v.arc_spots["hp"], "right-outer");
        assert_eq!(v.arc_spots["mp"], "left-outer");
        assert_eq!(v.hidden_arcs.iter().map(String::as_str).collect::<Vec<_>>(), ["flight"]);
        assert_eq!((v.rage_arc, v.rage_pulse, v.rage_in_fight, v.rage_sound.as_str()), (true, true, true, "none"));
    }
}
