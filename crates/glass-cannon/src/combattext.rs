//! The scrolling combat text (overlay → combat text): what you deal, what you take, the
//! healing you get and the healing you give, each number scrolling past as it happens, in
//! an area of its own that's
//! placed and sized like any widget and set up from a panel beside it while you arrange
//! the overlay. After the scrolling battle text addons of other games: separate areas, an
//! arc or a straight line or a list, crits that pop, quick hits of one skill merged into
//! one number, small numbers left out. Or one spot instead: the newest number in one place,
//! with your DPS under it if you like. Each kind of hit, and each rule for big ones, can
//! have a sound of its own.
//!
//! The events are the meter's ([`meter_core::combattext`]); here are each area's settings,
//! and the events with their skills' names and icons for the widgets, which ask for what
//! has come since the last one they saw.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::ops::RangeInclusive;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use meter_core::combattext::{Kind, TextEvent};

use crate::sounds::{check_choice, is_choice, NONE};
use crate::{lock, AppState};

/// The areas: the damage you deal, the damage you take, the healing you get, and the
/// healing you give others.
pub const AREAS: [&str; 4] = ["dealt", "taken", "healed", "heals"];
/// The widget an area is ("dealt" the plain one, as its page has it).
pub fn widget_of(area: &str) -> String {
    if area == AREAS[0] {
        "combat-text".into()
    } else {
        format!("combat-text-{area}")
    }
}
/// How a number moves: along an arc, in a straight line, not at all (a list), or in one
/// spot, where the newest takes the place of the one before it (see [`SPOT_HITS`]).
pub const MOTIONS: [&str; 4] = ["arc", "straight", "static", "spot"];
/// How the numbers are drawn: as they always were, or a face with an outline, a gradient
/// or a glow of its own, or chunky pixels.
pub const STYLES: [&str; 9] = ["plain", "outline", "ember", "heavy", "slab", "serif", "console", "neon", "pixel"];
/// How a number appears in one spot.
pub const POPS: [&str; 9] = ["punch", "rise", "drop", "slam", "slide", "flip", "shake", "fade", "none"];
/// In one spot: how many numbers show at once, the newest and those before it.
pub const SPOT_HITS: RangeInclusive<u16> = 1..=5;
/// How a number goes from the one spot: fading where it stands, drifting off to a side,
/// thrown up and to a side and falling, or shrinking to nothing.
pub const LEAVES: [&str; 8] = ["fade", "up", "down", "left", "right", "arc-left", "arc-right", "shrink"];
/// How a big hit goes: as the others do, or one of [`LEAVES`] of its own.
pub const BIG_LEAVES: [&str; 9] = ["same", "fade", "up", "down", "left", "right", "arc-left", "arc-right", "shrink"];
/// In the pixel style: how many, long and strong the streaks behind a double hit are; 0:
/// none.
pub const LINES: RangeInclusive<u16> = 0..=100;
/// What those streaks look like: thin ones, ones in the digits' own pixels, or brush strokes.
pub const LINE_LOOKS: [&str; 3] = ["fine", "blocky", "smooth"];
/// In one spot: how long (s) a big hit takes to go, and the most the amount that makes a
/// hit a big one can be.
pub const STAYS: RangeInclusive<u16> = 2..=15;
pub const STAY_MOST: u32 = 100_000_000;
/// The kinds of hit a big hits' rule can be for, in the order it keeps them: one that's
/// neither critical, perfect nor double, and one that's each of those.
pub const BIG_KINDS: [&str; 4] = ["normal", "crit", "perfect", "double"];
/// How many big hits' rules an area has, at most.
pub const BIG_MOST: usize = 8;
/// Which way it goes (a list: which way it grows).
pub const DIRECTIONS: [&str; 2] = ["up", "down"];
/// Which way an arc bows.
pub const SIDES: [&str; 2] = ["left", "right"];
/// Where across its area a number starts, and which of its edges that is.
pub const ALIGNS: [&str; 3] = ["left", "center", "right"];
/// Where critical hits go: in line with the rest, or in a column of their own to the
/// left or the right of them.
pub const CRIT_PLACES: [&str; 3] = ["inline", "left", "right"];
/// What a column does with more numbers than there's room for one behind the other: they
/// keep to its line and it scrolls faster, or they go side by side at their own speed. (A
/// list has a row for each either way.)
pub const BUSY: [&str; 2] = ["column", "cluster"];
/// The text's size and the scrolling's speed, in percent of their own; how solid it is.
pub const SIZES: RangeInclusive<u16> = 50..=300;
pub const SPEEDS: RangeInclusive<u16> = 50..=200;
pub const OPACITIES: RangeInclusive<u16> = 20..=100;
/// With critical hits in a column of their own: how far apart the two columns are moved
/// (px), so one's numbers (and their "×3") don't run under the other's.
pub const CRIT_GAPS: RangeInclusive<u16> = 0..=400;
/// The smallest amount shown, at most.
pub const MINIMUM_MOST: u32 = 1_000_000;
/// How many events a widget is given at once: more have come than it could show.
const MOST: usize = 40;
/// How often your DPS is worked out for the line under the numbers, at most.
const DPS_EVERY: Duration = Duration::from_millis(250);

/// Which hits are big ones, how those go and what they play: a hit that's all of `kinds` at
/// once, of at least `from`.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BigRule {
    /// One or more of [`BIG_KINDS`], each once and in that order: normal by itself (it's a hit
    /// that's none of the others), or any of the others together.
    pub kinds: Vec<String>,
    /// 1 to [`STAY_MOST`].
    pub from: u32,
    /// See [`BIG_LEAVES`].
    pub leave: String,
    /// What plays for one, in place of what its kinds have: a sound choice ([`is_choice`]).
    pub sound: String,
}

/// Those of [`BIG_KINDS`] that are named, each once and in their order.
fn big_kinds(named: &[&str]) -> Vec<String> {
    BIG_KINDS.iter().filter(|k| named.contains(k)).map(|k| (*k).to_string()).collect()
}

impl BigRule {
    /// A rule from a file, repaired: kinds there aren't are left out, an amount too large is
    /// the most, a way to go there isn't is as the others go. None without a kind or an
    /// amount.
    fn read(kinds: &[&str], from: &Value, leave: &Value) -> Option<Self> {
        let kinds = big_kinds(kinds);
        let from = from.as_u64().filter(|from| *from > 0)?.min(u64::from(STAY_MOST)) as u32;
        let leave = leave.as_str().filter(|l| BIG_LEAVES.contains(l)).unwrap_or(BIG_LEAVES[0]).into();
        (!kinds.is_empty()).then_some(BigRule { kinds, from, leave, sound: NONE.into() })
    }

    /// Whether the two are for the same hits and go the same way. (Whatever each plays: of two
    /// like that only the first would ever count.)
    fn same(&self, other: &Self) -> bool {
        self.kinds == other.kinds && self.from == other.from && self.leave == other.leave
    }
}

/// A saved sound choice, when it's one that plays something.
fn sound_read(saved: &Value) -> Option<&str> {
    saved.as_str().filter(|c| *c != NONE && is_choice(c))
}

/// Reads an area's big hits' rules leniently: one that can't be repaired is left out (a
/// hand-edited file loses that rule, not every setting), as is one that's there already and
/// what's past [`BIG_MOST`].
///
/// An area saved before there were rules has an amount and a way to go for each kind
/// instead: a rule for each kind with an amount. And one saved by v1.2.0 has its big hits'
/// sounds by kind, beside the rules: a rule that names no sound takes that of the first of its
/// kinds that had one. A rule there could be for normal hits and others too, which no hit is at
/// once: it's two rules, where there's room, else the one for the others. All that's done here,
/// not in [`AreaSetup::sanitized`]: a setup taken in is saved before it's repaired, and only
/// the rules are written.
fn rules_read<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<BigRule>, D::Error> {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct Saved {
        big: Option<Value>,
        stay_normal: Value,
        stay_crit: Value,
        stay_perfect: Value,
        stay_double: Value,
        leave_normal: Value,
        leave_crit: Value,
        leave_perfect: Value,
        leave_double: Value,
        sound_big_normal: Value,
        sound_big_crit: Value,
        sound_big_perfect: Value,
        sound_big_double: Value,
    }
    let s = Saved::deserialize(d)?;
    // Each with the sound it names; None: it's from before a rule had one.
    let read: Vec<(BigRule, Option<String>)> = match &s.big {
        Some(big) => big
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                let kinds: Vec<&str> = r["kinds"].as_array()?.iter().filter_map(Value::as_str).collect();
                let sound = r.get("sound").map(|c| sound_read(c).unwrap_or(NONE).to_string());
                Some((BigRule::read(&kinds, &r["from"], &r["leave"])?, sound))
            })
            .collect(),
        None => {
            let each = [(&s.stay_normal, &s.leave_normal), (&s.stay_crit, &s.leave_crit), (&s.stay_perfect, &s.leave_perfect), (&s.stay_double, &s.leave_double)];
            BIG_KINDS.iter().zip(each).filter_map(|(kind, (from, leave))| Some((BigRule::read(&[kind], from, leave)?, None))).collect()
        }
    };
    let mut saved: Vec<(BigRule, Option<String>)> = Vec::new();
    for (rule, sound) in read {
        if saved.len() < BIG_MOST && !saved.iter().any(|(r, _)| r.same(&rule)) {
            saved.push((rule, sound));
        }
    }
    let by_kind = [&s.sound_big_normal, &s.sound_big_crit, &s.sound_big_perfect, &s.sound_big_double];
    let sound_of = |kinds: &[String]| BIG_KINDS.iter().zip(by_kind).filter(|(k, _)| kinds.iter().any(|o| o == *k)).find_map(|(_, c)| sound_read(c)).unwrap_or(NONE).to_string();
    // Each with whether it's the normal hits' part of a rule that was for others too.
    let mut big: Vec<(BigRule, bool)> = Vec::new();
    for (rule, sound) in saved {
        let (normal, others): (Vec<String>, Vec<String>) = rule.kinds.iter().cloned().partition(|k| k == BIG_KINDS[0]);
        let parted = !normal.is_empty() && !others.is_empty();
        for (kinds, part) in [(normal, parted), (others, false)] {
            if kinds.is_empty() {
                continue;
            }
            let sound = sound.clone().unwrap_or_else(|| sound_of(&kinds));
            let rule = BigRule { kinds, sound, ..rule.clone() };
            match big.iter_mut().find(|(r, _)| r.same(&rule)) {
                Some((_, was)) => *was &= part,
                None => big.push((rule, part)),
            }
        }
    }
    // (Without those parts there are never more than there were.)
    while big.len() > BIG_MOST {
        let Some(last) = big.iter().rposition(|(_, part)| *part) else { break };
        big.remove(last);
    }
    Ok(big.into_iter().map(|(rule, _)| rule).collect())
}

/// Writes them, under the one name they have now.
fn rules_written<S: Serializer>(big: &[BigRule], s: S) -> Result<S::Ok, S::Error> {
    #[derive(Serialize)]
    struct Saved<'a> {
        big: &'a [BigRule],
    }
    Saved { big }.serialize(s)
}

/// One area's settings.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AreaSetup {
    pub motion: String,
    pub direction: String,
    pub side: String,
    pub align: String,
    /// See [`CRIT_PLACES`].
    pub crits: String,
    /// See [`CRIT_GAPS`].
    pub crit_gap: u16,
    /// See [`BUSY`].
    pub busy: String,
    /// Numbers move at one speed whatever the area's height, critical hits too; off: every
    /// number crosses its area in the same time (a taller area's go faster), a crit slower
    /// (but in a column that keeps to its line, where the next would run through it).
    pub steady: bool,
    pub size: u16,
    pub speed: u16,
    pub opacity: u16,
    /// The skill's icon, and its name, beside the number.
    pub icon: bool,
    pub name: bool,
    /// 12.3K for 12,345.
    pub short: bool,
    /// Hits of one skill landing together count up in one number.
    pub merge: bool,
    /// Ticks of effects over time.
    pub ticks: bool,
    /// What was evaded, resisted or had no effect.
    pub misses: bool,
    /// A critical hit is bigger, pops and stays a moment longer.
    pub crit_pop: bool,
    /// Amounts under this aren't shown.
    pub minimum: u32,
    /// The other player's name beside the number: who you healed, who healed you, who
    /// hit you or who you hit (a mob has none here).
    pub who: bool,
    /// Colours of your own ("#rrggbb") for a number and for a critical one; none: the
    /// area's own.
    pub colour: Option<String>,
    pub crit_colour: Option<String>,
    // The settings from here on start the same in every area: a file from before them
    // gets the first area's, whichever area it is.
    /// See [`STYLES`].
    pub style: String,
    /// Small words for what a hit was: critical, double, perfect, from behind, from the
    /// front.
    pub tags: bool,
    /// See [`SPOT_HITS`].
    pub spot_hits: u16,
    /// See [`POPS`].
    pub pop: String,
    /// In one spot, for the damage you deal: your DPS under the number.
    pub dps: bool,
    /// See [`LINES`].
    pub lines: u16,
    /// See [`LINE_LOOKS`].
    pub line_look: String,
    /// See [`LEAVES`].
    pub leave: String,
    /// The big hits: in one spot, a hit one of these fits sets off at once, the way the rule
    /// has it, and takes `stay_s` seconds over it. Of the rules that fit a hit, the one for the
    /// most kinds says; of two for as many, the one with the largest amount, and then the
    /// first. Its sound plays however the numbers move, in place of those below. (Flattened so
    /// that what was saved by older versions is read too: see [`rules_read`].)
    #[serde(flatten, deserialize_with = "rules_read", serialize_with = "rules_written")]
    pub big: Vec<BigRule>,
    /// See [`STAYS`].
    pub stay_s: u16,
    /// What plays for each kind of hit, as it comes in: "none", "chime", a built-in sound or
    /// one of your sound files.
    pub sound_crit: String,
    pub sound_perfect: String,
    pub sound_double: String,
    pub sound_back: String,
}

impl Default for AreaSetup {
    fn default() -> Self {
        Self::of(AREAS[0])
    }
}

impl AreaSetup {
    /// An area as it is at first: what you deal arcs up to the right, what you take arcs
    /// down to the left with the skill's name (what hit you), healing you get rises
    /// straight, and healing you give arcs up to the left with who got it.
    pub fn of(area: &str) -> Self {
        let taken = area == AREAS[1];
        let healed = area == AREAS[2];
        let heals = area == AREAS[3];
        AreaSetup {
            motion: if healed { MOTIONS[1] } else { MOTIONS[0] }.into(),
            direction: if taken { DIRECTIONS[1] } else { DIRECTIONS[0] }.into(),
            side: if taken || heals { SIDES[0] } else { SIDES[1] }.into(),
            align: ALIGNS[1].into(),
            crits: CRIT_PLACES[0].into(),
            crit_gap: 60,
            busy: BUSY[0].into(),
            steady: true,
            size: 100,
            speed: 100,
            opacity: 100,
            icon: true,
            name: taken,
            short: true,
            merge: true,
            ticks: true,
            misses: true,
            crit_pop: true,
            // (A tick of healing on someone all but full restores 1 or 2.)
            minimum: if healed || heals { 100 } else { 0 },
            who: heals,
            colour: None,
            crit_colour: None,
            style: STYLES[0].into(),
            tags: false,
            spot_hits: 1,
            pop: POPS[0].into(),
            dps: false,
            lines: 60,
            line_look: LINE_LOOKS[0].into(),
            leave: LEAVES[0].into(),
            big: Vec::new(),
            stay_s: 4,
            sound_crit: NONE.into(),
            sound_perfect: NONE.into(),
            sound_double: NONE.into(),
            sound_back: NONE.into(),
        }
    }

    /// Every sound choice of the area: its kinds of hit's four, then each big hits' rule's.
    pub fn sounds(&self) -> Vec<&String> {
        let kinds = [&self.sound_crit, &self.sound_perfect, &self.sound_double, &self.sound_back];
        kinds.into_iter().chain(self.big.iter().map(|r| &r.sound)).collect()
    }

    /// The same, to change.
    pub fn sounds_mut(&mut self) -> Vec<&mut String> {
        let kinds = [&mut self.sound_crit, &mut self.sound_perfect, &mut self.sound_double, &mut self.sound_back];
        kinds.into_iter().chain(self.big.iter_mut().map(|r| &mut r.sound)).collect()
    }

    pub fn update(&mut self, c: AreaChange) {
        // (The kinds' four, which come first in both: a rule's comes with the rule.)
        for (v, now) in c.sounds().into_iter().zip(self.sounds_mut()) {
            if let Some(v) = v.as_ref().filter(|v| is_choice(v)) {
                now.clone_from(v);
            }
        }
        pick(&MOTIONS, c.motion, &mut self.motion);
        pick(&DIRECTIONS, c.direction, &mut self.direction);
        pick(&SIDES, c.side, &mut self.side);
        pick(&ALIGNS, c.align, &mut self.align);
        pick(&CRIT_PLACES, c.crits, &mut self.crits);
        pick(&BUSY, c.busy, &mut self.busy);
        pick(&STYLES, c.style, &mut self.style);
        pick(&POPS, c.pop, &mut self.pop);
        pick(&LINE_LOOKS, c.line_look, &mut self.line_look);
        pick(&LEAVES, c.leave, &mut self.leave);
        for (range, v, now) in [
            (&SIZES, c.size, &mut self.size),
            (&SPEEDS, c.speed, &mut self.speed),
            (&OPACITIES, c.opacity, &mut self.opacity),
            (&CRIT_GAPS, c.crit_gap, &mut self.crit_gap),
            (&SPOT_HITS, c.spot_hits, &mut self.spot_hits),
            (&LINES, c.lines, &mut self.lines),
            (&STAYS, c.stay_s, &mut self.stay_s),
        ] {
            if let Some(v) = v {
                *now = v.clamp(i64::from(*range.start()), i64::from(*range.end())) as u16;
            }
        }
        for (v, now) in [
            (c.icon, &mut self.icon),
            (c.name, &mut self.name),
            (c.short, &mut self.short),
            (c.merge, &mut self.merge),
            (c.ticks, &mut self.ticks),
            (c.misses, &mut self.misses),
            (c.crit_pop, &mut self.crit_pop),
            (c.who, &mut self.who),
            (c.steady, &mut self.steady),
            (c.tags, &mut self.tags),
            (c.dps, &mut self.dps),
        ] {
            if let Some(v) = v {
                *now = v;
            }
        }
        if let Some(v) = c.minimum {
            self.minimum = v.clamp(0, i64::from(MINIMUM_MOST)) as u32;
        }
        if let Some(Ok(big)) = c.big.as_deref().map(rules_checked) {
            self.big = big;
        }
        for (v, now) in [(c.colour, &mut self.colour), (c.crit_colour, &mut self.crit_colour)] {
            match v {
                Some(colour) if colour.is_empty() => *now = None,
                Some(colour) if is_hex_colour(&colour) => *now = Some(colour.to_ascii_lowercase()),
                _ => {}
            }
        }
    }

    /// Repairs values from a hand-edited settings file (or someone's setup); the big hits'
    /// rules were as they were read ([`rules_read`]).
    pub fn sanitized(mut self, area: &str) -> Self {
        let fixed = Self::of(area);
        let keep = |choices: &[&str], v: String, d: String| if choices.contains(&v.as_str()) { v } else { d };
        self.motion = keep(&MOTIONS, self.motion, fixed.motion);
        self.direction = keep(&DIRECTIONS, self.direction, fixed.direction);
        self.side = keep(&SIDES, self.side, fixed.side);
        self.align = keep(&ALIGNS, self.align, fixed.align);
        self.crits = keep(&CRIT_PLACES, self.crits, fixed.crits);
        self.busy = keep(&BUSY, self.busy, fixed.busy);
        self.style = keep(&STYLES, self.style, fixed.style);
        self.pop = keep(&POPS, self.pop, fixed.pop);
        self.line_look = keep(&LINE_LOOKS, self.line_look, fixed.line_look);
        self.leave = keep(&LEAVES, self.leave, fixed.leave);
        for (range, now, d) in [
            (&SIZES, &mut self.size, fixed.size),
            (&SPEEDS, &mut self.speed, fixed.speed),
            (&OPACITIES, &mut self.opacity, fixed.opacity),
            (&CRIT_GAPS, &mut self.crit_gap, fixed.crit_gap),
            (&SPOT_HITS, &mut self.spot_hits, fixed.spot_hits),
            (&LINES, &mut self.lines, fixed.lines),
            (&STAYS, &mut self.stay_s, fixed.stay_s),
        ] {
            if !range.contains(now) {
                *now = d;
            }
        }
        self.minimum = self.minimum.min(MINIMUM_MOST);
        for sound in self.sounds_mut() {
            if !is_choice(sound) {
                *sound = NONE.into();
            }
        }
        self.colour = self.colour.filter(|c| is_hex_colour(c)).map(|c| c.to_ascii_lowercase());
        self.crit_colour = self.crit_colour.filter(|c| is_hex_colour(c)).map(|c| c.to_ascii_lowercase());
        self
    }
}

/// A big hits' rule as the panel sends it, to be checked ([`rules_checked`]).
#[derive(Debug, Clone, Deserialize)]
pub struct RuleChange {
    pub kinds: Vec<String>,
    pub from: i64,
    pub leave: String,
    /// Not said: none.
    #[serde(default = "silent")]
    pub sound: String,
}

fn silent() -> String {
    NONE.into()
}

impl RuleChange {
    fn checked(&self) -> Result<BigRule, String> {
        let named: Vec<&str> = self.kinds.iter().map(String::as_str).collect();
        if let Some(kind) = named.iter().find(|k| !BIG_KINDS.contains(k)) {
            return Err(format!("no kind of hit called {kind}"));
        }
        if named.is_empty() {
            return Err("pick at least one kind of hit for a big hit".into());
        }
        if named.contains(&BIG_KINDS[0]) && named.iter().any(|k| *k != BIG_KINDS[0]) {
            return Err("a normal hit is none of the other kinds, so normal goes by itself".into());
        }
        if !(1..=i64::from(STAY_MOST)).contains(&self.from) {
            return Err(format!("a big hit's amount is from 1 to {STAY_MOST}"));
        }
        if !BIG_LEAVES.contains(&self.leave.as_str()) {
            return Err(format!("no way for a big hit to leave called {}", self.leave));
        }
        if !is_choice(&self.sound) {
            return Err("no such sound".into());
        }
        Ok(BigRule { kinds: big_kinds(&named), from: self.from as u32, leave: self.leave.clone(), sound: self.sound.clone() })
    }
}

/// The big hits' rules as they'd be kept: one that's there already (whatever it plays) isn't
/// added again. A bad one, or more than [`BIG_MOST`], and none of them are taken.
fn rules_checked(sent: &[RuleChange]) -> Result<Vec<BigRule>, String> {
    let mut big: Vec<BigRule> = Vec::new();
    for rule in sent {
        let rule = rule.checked()?;
        if big.iter().any(|r| r.same(&rule)) {
            continue;
        }
        if big.len() == BIG_MOST {
            return Err(format!("that's more than {BIG_MOST} big hits, the most an area has: take one off first"));
        }
        big.push(rule);
    }
    Ok(big)
}

/// Changes to make; `None` leaves a setting as it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaChange {
    pub motion: Option<String>,
    pub direction: Option<String>,
    pub side: Option<String>,
    pub align: Option<String>,
    pub crits: Option<String>,
    pub crit_gap: Option<i64>,
    pub busy: Option<String>,
    pub steady: Option<bool>,
    /// Any number: clamped.
    pub size: Option<i64>,
    pub speed: Option<i64>,
    pub opacity: Option<i64>,
    pub icon: Option<bool>,
    pub name: Option<bool>,
    pub short: Option<bool>,
    pub merge: Option<bool>,
    pub ticks: Option<bool>,
    pub misses: Option<bool>,
    pub crit_pop: Option<bool>,
    pub minimum: Option<i64>,
    pub who: Option<bool>,
    /// A colour of your own; an empty one: the area's own again.
    pub colour: Option<String>,
    pub crit_colour: Option<String>,
    pub style: Option<String>,
    pub tags: Option<bool>,
    pub spot_hits: Option<i64>,
    pub pop: Option<String>,
    pub dps: Option<bool>,
    pub lines: Option<i64>,
    pub line_look: Option<String>,
    pub leave: Option<String>,
    /// The whole list as it should be now; one that isn't good is ignored.
    pub big: Option<Vec<RuleChange>>,
    pub stay_s: Option<i64>,
    /// Sound choices (see [`is_choice`]); anything else is ignored.
    pub sound_crit: Option<String>,
    pub sound_perfect: Option<String>,
    pub sound_double: Option<String>,
    pub sound_back: Option<String>,
}

impl AreaChange {
    /// The kinds of hit's sounds named, in the order [`AreaSetup::sounds`] has them.
    fn sounds(&self) -> [&Option<String>; 4] {
        [&self.sound_crit, &self.sound_perfect, &self.sound_double, &self.sound_back]
    }

    /// Whether every sound it names is there to play (or is none, or the chime). A rule's that's
    /// one of `had`, those the area's rules have, is fine as it is: its file may be gone by now,
    /// and the whole list comes with any change to it.
    fn check_sounds(&self, config_dir: &Path, had: &[String]) -> Result<(), String> {
        let rules = self.big.iter().flatten().map(|r| &r.sound).filter(|sound| !had.contains(sound));
        self.sounds().into_iter().flatten().chain(rules).try_for_each(|sound| check_choice(config_dir, sound))
    }

    /// Whether the big hits' rules it has, if any, can be kept.
    fn check_big(&self) -> Result<(), String> {
        self.big.as_deref().map_or(Ok(()), |big| rules_checked(big).map(|_| ()))
    }
}

fn is_hex_colour(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn pick(choices: &[&str], v: Option<String>, now: &mut String) {
    if let Some(v) = v.filter(|v| choices.contains(&v.as_str())) {
        *now = v;
    }
}

/// Every area's settings as saved: only the known areas, each repaired.
pub fn sanitized(saved: BTreeMap<String, AreaSetup>) -> BTreeMap<String, AreaSetup> {
    saved.into_iter().filter(|(area, _)| AREAS.contains(&area.as_str())).map(|(area, s)| (area.clone(), s.sanitized(&area))).collect()
}

fn setup_of(s: &crate::store::Settings, area: &str) -> AreaSetup {
    s.combat_text.get(area).cloned().unwrap_or_else(|| AreaSetup::of(area))
}

/// An area's settings, for its widget and its panel.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AreaView {
    pub area: String,
    #[serde(flatten)]
    pub setup: AreaSetup,
}

fn known(area: &str) -> Result<(), String> {
    if AREAS.contains(&area) {
        Ok(())
    } else {
        Err(format!("no combat text area called {area}"))
    }
}

#[tauri::command]
pub fn combat_text_setup(app: State<'_, Arc<AppState>>, area: String) -> Result<AreaView, String> {
    known(&area)?;
    let setup = setup_of(&lock(&app.settings), &area);
    Ok(AreaView { area, setup })
}

fn save(handle: &AppHandle, app: &AppState, area: String, change: impl FnOnce(&mut AreaSetup)) -> AreaView {
    let mut s = lock(&app.settings);
    let mut setup = setup_of(&s, &area);
    change(&mut setup);
    s.combat_text.insert(area.clone(), setup.clone());
    s.save(&app.config_dir);
    drop(s);
    let v = AreaView { area, setup };
    let _ = handle.emit("combat-text-setup", &v);
    v
}

/// Changes an area's settings; saved, and sent to its widget. (One that names a sound there
/// isn't, or has a bad rule for the big hits, changes nothing.)
#[tauri::command]
pub fn set_combat_text(handle: AppHandle, app: State<'_, Arc<AppState>>, area: String, change: AreaChange) -> Result<AreaView, String> {
    known(&area)?;
    let setup = setup_of(&lock(&app.settings), &area);
    let had: Vec<String> = setup.big.into_iter().map(|r| r.sound).collect();
    change.check_sounds(&app.config_dir, &had)?;
    change.check_big()?;
    Ok(save(&handle, &app, area, |s| s.update(change)))
}

/// Puts an area back as it was at first.
#[tauri::command]
pub fn reset_combat_text(handle: AppHandle, app: State<'_, Arc<AppState>>, area: String) -> Result<AreaView, String> {
    known(&area)?;
    let fresh = AreaSetup::of(&area);
    Ok(save(&handle, &app, area, |s| *s = fresh))
}

/// An event for a widget: the meter's, with its skill's name and icon.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Line {
    /// Which area it's for (see [`area_of`]).
    pub area: &'static str,
    #[serde(flatten)]
    pub event: TextEvent,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    /// The other one's name, when they're a player.
    pub who: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Lines {
    /// The last event's number: what to ask after next time.
    pub last: u64,
    pub events: Vec<Line>,
    /// Your DPS ([`meter_core::meter::Meter::my_dps`]), for the line under the damage you
    /// deal: only in what's sent ([`push`]), and only with that line on.
    pub dps: Option<f64>,
}

/// Which area an event is for.
pub fn area_of(kind: Kind) -> &'static str {
    match kind {
        Kind::Dealt => AREAS[0],
        Kind::Taken => AREAS[1],
        Kind::Healed => AREAS[2],
        Kind::Heal => AREAS[3],
    }
}

/// The events after number `after`, of one area or (with none named) of all, with their
/// skills' names and icons, and where the numbering stands. A number ahead of the feed's
/// means the meter began again: from its start.
fn lines(app: &AppState, area: Option<&str>, after: Option<u64>) -> Lines {
    let (last, events) = {
        let m = app.engine.meter();
        let feed = m.combat_text();
        let mut events: Vec<TextEvent> = match after {
            Some(seen) => feed.since(if seen > feed.last() { 0 } else { seen }, usize::MAX),
            None => Vec::new(),
        };
        events.retain(|e| area.is_none_or(|a| area_of(e.kind) == a));
        events.drain(..events.len().saturating_sub(MOST));
        // Who else, when they're a player other than you (a heal of your own on you has
        // nobody to name).
        let r = m.registry();
        let events: Vec<(TextEvent, Option<String>)> = events
            .into_iter()
            .map(|e| {
                let who = (!r.is_self(e.other)).then(|| r.player_name(e.other).map(str::to_string)).flatten();
                (e, who)
            })
            .collect();
        (feed.last(), events)
    };
    let data = lock(&app.data);
    let events = events
        .into_iter()
        .map(|(event, who)| {
            let (name, icon_key) = if event.fall {
                (Some("Fall".to_string()), None)
            } else if event.reflected {
                // Named after what reflected it, with its picture when it has one.
                (Some(data.reflect_name(event.skill)), (event.skill != 0).then(|| data.skill_meta(event.skill).1).flatten())
            } else if event.skill == 0 {
                (None, None)
            } else {
                data.skill_meta(event.skill)
            };
            Line { area: area_of(event.kind), event, name, icon_key, who }
        })
        .collect();
    Lines { last, events, dps: None }
}

/// An area's events after number `after`: what a widget asks as it loads (without
/// `after`: none, only where the numbering stands, so it starts from now) and now and
/// then after, in case something sent to it ([`push`]) didn't arrive.
#[tauri::command]
pub fn combat_text(app: State<'_, Arc<AppState>>, area: String, after: Option<u64>) -> Lines {
    lines(&app, Some(&area), after)
}

/// Whether the damage you deal shows your DPS under it: its area is on the overlay, in one
/// spot, with the line on.
fn shows_dps(s: &crate::store::Settings) -> bool {
    let line_on = |a: &AreaSetup| a.motion == "spot" && a.dps;
    s.overlay_on && s.widgets.iter().any(|w| w == "combat-text") && s.combat_text.get(AREAS[0]).is_some_and(line_on)
}

/// Your DPS as last worked out for the line under the damage you deal.
#[derive(Default)]
struct DpsLine {
    at: Option<Instant>,
    value: Option<f64>,
    /// Numbers have been sent with an older figure since: a newer one is to follow.
    behind: bool,
}

impl DpsLine {
    fn due(&self, now: Instant) -> bool {
        self.at.is_none_or(|at| now.saturating_duration_since(at) >= DPS_EVERY)
    }

    /// The figure to send: worked out anew at most every [`DPS_EVERY`], else the last one.
    fn figure(&mut self, now: Instant, work_out: impl FnOnce() -> Option<f64>) -> Option<f64> {
        let due = self.due(now);
        if due {
            (self.at, self.value) = (Some(now), work_out());
        }
        self.behind = !due;
        self.value
    }
}

thread_local! {
    /// Kept by the one thread that sends ([`push`]).
    static DPS_LINE: RefCell<DpsLine> = RefCell::default();
}

/// Sends the overlay the events that have come since the last time (`sent`: the last
/// event's number then), if a combat text area is showing. Called as game messages arrive,
/// so a number shows as soon as its hit is read: asked for on the widgets' tick, it came
/// up to a tenth of a second later, and felt late beside the game's own.
///
/// With the DPS line on, your DPS goes along; when the last of a burst of hits went with
/// an older figure, the newer one follows by itself (with no events) once it's due.
pub fn push(handle: &AppHandle, app: &AppState, sent: &mut u64) {
    let last = app.engine.meter().combat_text().last();
    let now = Instant::now();
    let follows = DPS_LINE.with_borrow(|d| d.behind && d.due(now));
    if last == *sent && !follows {
        return;
    }
    let (showing, with_dps) = {
        let s = lock(&app.settings);
        (s.overlay_on && s.widgets.iter().any(|w| w.starts_with("combat-text")), shows_dps(&s))
    };
    if !with_dps {
        DPS_LINE.set(DpsLine::default());
    }
    if showing {
        let mut new = lines(app, None, Some(*sent));
        if with_dps && (follows || !new.events.is_empty()) {
            new.dps = DPS_LINE.with_borrow_mut(|d| d.figure(now, || app.engine.meter().my_dps()));
        }
        if !new.events.is_empty() || new.dps.is_some() {
            let _ = handle.emit_to(crate::hud::HUD, "combat-text", &new);
        }
    }
    *sent = last;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(kinds: &[&str], from: u32, leave: &str) -> BigRule {
        sounding(kinds, from, leave, NONE)
    }
    fn sounding(kinds: &[&str], from: u32, leave: &str, sound: &str) -> BigRule {
        BigRule { kinds: kinds.iter().map(|k| (*k).to_string()).collect(), from, leave: leave.into(), sound: sound.into() }
    }

    /// The names an area's big hits were saved under before there were rules.
    const BEFORE_RULES: [&str; 8] = ["stay_normal", "stay_crit", "stay_perfect", "stay_double", "leave_normal", "leave_crit", "leave_perfect", "leave_double"];

    #[test]
    fn each_area_starts_its_own_way() {
        let (dealt, taken, healed, heals) = (AreaSetup::of("dealt"), AreaSetup::of("taken"), AreaSetup::of("healed"), AreaSetup::of("heals"));
        assert_eq!((dealt.motion.as_str(), dealt.direction.as_str(), dealt.side.as_str(), dealt.name), ("arc", "up", "right", false));
        assert_eq!((taken.motion.as_str(), taken.direction.as_str(), taken.side.as_str(), taken.name), ("arc", "down", "left", true));
        assert_eq!((healed.motion.as_str(), healed.direction.as_str(), healed.who), ("straight", "up", false));
        assert_eq!((heals.motion.as_str(), heals.side.as_str(), heals.who), ("arc", "left", true));
        assert_eq!([dealt.minimum, taken.minimum, healed.minimum, heals.minimum], [0, 0, 100, 100]);
        assert_eq!(AreaSetup::default(), dealt);
        // Each area is a widget of the overlay.
        for area in AREAS {
            let widget = widget_of(area);
            assert!(crate::widgets::WIDGETS.contains(&widget.as_str()), "{widget}");
        }
        assert_eq!([Kind::Dealt, Kind::Taken, Kind::Healed, Kind::Heal].map(area_of), AREAS);
        // The numbers' look and the one spot's settings: the same in every area, and as the
        // numbers always were.
        for a in [dealt, taken, healed, heals] {
            assert_eq!((a.style.as_str(), a.tags, a.spot_hits, a.pop.as_str(), a.dps), ("plain", false, 1, "punch", false));
            assert_eq!((a.lines, a.line_look.as_str(), a.leave.as_str(), a.big.len(), a.stay_s), (60, "fine", "fade", 0, 4));
            // Silent until a sound is picked.
            assert_eq!(a.sounds(), ["none"; 4]);
        }
    }

    #[test]
    fn changes_stay_valid() {
        let mut a = AreaSetup::of("dealt");
        a.update(AreaChange { motion: Some("static".into()), direction: Some("down".into()), size: Some(9000), speed: Some(1), opacity: Some(-5), minimum: Some(5_000_000), ..Default::default() });
        assert_eq!((a.motion.as_str(), a.direction.as_str(), a.size, a.speed, a.opacity, a.minimum), ("static", "down", 300, 50, 20, 1_000_000));
        // Unknown choices are ignored; what isn't named stays.
        a.update(AreaChange { motion: Some("spiral".into()), side: Some("up".into()), align: Some("left".into()), icon: Some(false), merge: Some(false), ..Default::default() });
        assert_eq!((a.motion.as_str(), a.side.as_str(), a.align.as_str(), a.icon, a.merge, a.short, a.crit_pop), ("static", "right", "left", false, false, true, true));
        // Crits in a column of their own, and each number crossing in the same time.
        assert_eq!((a.crits.as_str(), a.steady), ("inline", true));
        a.update(AreaChange { crits: Some("left".into()), steady: Some(false), ..Default::default() });
        a.update(AreaChange { crits: Some("above".into()), ..Default::default() });
        assert_eq!((a.crits.as_str(), a.steady), ("left", false));
        // In a busy fight: one line, or side by side.
        assert_eq!(a.busy, "column");
        a.update(AreaChange { busy: Some("cluster".into()), ..Default::default() });
        a.update(AreaChange { busy: Some("heap".into()), ..Default::default() });
        assert_eq!(a.busy, "cluster");
        // The two columns moved apart, by any number: clamped.
        assert_eq!(a.crit_gap, 60);
        a.update(AreaChange { crit_gap: Some(9000), ..Default::default() });
        assert_eq!(a.crit_gap, 400);
        a.update(AreaChange { crit_gap: Some(-3), ..Default::default() });
        assert_eq!(a.crit_gap, 0);
        // Colours of your own, a bad one ignored, an empty one the area's again.
        a.update(AreaChange { colour: Some("#FFAA00".into()), crit_colour: Some("red".into()), ..Default::default() });
        assert_eq!((a.colour.as_deref(), a.crit_colour.as_deref()), (Some("#ffaa00"), None));
        a.update(AreaChange { colour: Some(String::new()), crit_colour: Some("#112233".into()), ..Default::default() });
        assert_eq!((a.colour.as_deref(), a.crit_colour.as_deref()), (None, Some("#112233")));
        // Every style, motion and way to appear can be picked; one there isn't changes nothing.
        for (style, pop, motion) in STYLES.iter().zip(POPS.iter().cycle()).zip(MOTIONS.iter().cycle()).map(|((s, p), m)| (s, p, m)) {
            a.update(AreaChange { style: Some((*style).into()), pop: Some((*pop).into()), motion: Some((*motion).into()), ..Default::default() });
            assert_eq!((a.style.as_str(), a.pop.as_str(), a.motion.as_str()), (*style, *pop, *motion));
        }
        a.update(AreaChange { pop: Some("none".into()), motion: Some("spot".into()), ..Default::default() });
        a.update(AreaChange { style: Some("comic".into()), pop: Some("explode".into()), ..Default::default() });
        assert_eq!((a.style.as_str(), a.pop.as_str(), a.motion.as_str()), ("pixel", "none", "spot"));
        // One to five numbers in the one spot; the words and the DPS line, as the panel
        // sends them.
        for (hits, kept) in [(3, 3), (0, 1), (-7, 1), (9000, 5)] {
            a.update(AreaChange { spot_hits: Some(hits), ..Default::default() });
            assert_eq!(a.spot_hits, kept);
        }
        a.update(serde_json::from_str(r#"{ "spotHits": 2, "tags": true, "dps": true }"#).unwrap());
        assert_eq!((a.spot_hits, a.tags, a.dps), (2, true, true));
    }

    #[test]
    fn the_streaks_and_the_way_out_stay_valid() {
        let mut a = AreaSetup::of("dealt");
        for leave in LEAVES {
            a.update(AreaChange { leave: Some(leave.into()), ..Default::default() });
            assert_eq!(a.leave, leave);
        }
        a.update(AreaChange { leave: Some("explode".into()), ..Default::default() });
        assert_eq!(a.leave, "shrink");
        for look in LINE_LOOKS {
            a.update(AreaChange { line_look: Some(look.into()), ..Default::default() });
            assert_eq!(a.line_look, look);
        }
        a.update(AreaChange { line_look: Some("scribble".into()), ..Default::default() });
        assert_eq!(a.line_look, "smooth");
        for (v, lines, stay_s) in [(35, 35, 15), (0, 0, 2), (-7, 0, 2), (9000, 100, 15), (8, 8, 8)] {
            a.update(AreaChange { lines: Some(v), stay_s: Some(v), ..Default::default() });
            assert_eq!((a.lines, a.stay_s), (lines, stay_s), "{v}");
        }
        // As the panel sends them, and nothing else with them.
        let was = AreaSetup::of("dealt");
        let mut a = was.clone();
        a.update(serde_json::from_str(r#"{ "stayS": 7, "lines": 20, "lineLook": "blocky", "leave": "arc-left" }"#).unwrap());
        assert_eq!(a, AreaSetup { stay_s: 7, lines: 20, line_look: "blocky".into(), leave: "arc-left".into(), ..was });
        // A big hit can go any of the ways, or as the others go.
        assert_eq!(BIG_LEAVES[1..], LEAVES);
    }

    #[test]
    fn the_big_hits_are_a_list_of_rules() {
        let send = |big: Value| serde_json::from_value::<AreaChange>(serde_json::json!({ "big": big }));
        let was = AreaSetup::of("dealt");
        let mut a = was.clone();
        // The whole list as the panel sends it, one kind or several; the kinds are put in order,
        // one named twice is there once.
        let sent = serde_json::json!([
            { "kinds": ["perfect", "crit"], "from": 150_000, "leave": "arc-right" },
            { "kinds": ["double", "perfect", "double", "crit"], "from": 1, "leave": "same" },
            { "kinds": ["normal"], "from": 100_000_000, "leave": "shrink" },
        ]);
        let change = send(sent).unwrap();
        assert_eq!(change.check_big(), Ok(()));
        a.update(change);
        let three = vec![rule(&["crit", "perfect"], 150_000, "arc-right"), rule(&["crit", "perfect", "double"], 1, "same"), rule(&["normal"], 100_000_000, "shrink")];
        assert_eq!(a, AreaSetup { big: three.clone(), ..was.clone() });
        // As the pages are given it, and read back.
        let view = serde_json::to_value(AreaView { area: "dealt".into(), setup: a.clone() }).unwrap();
        assert_eq!(view["big"][0], serde_json::json!({ "kinds": ["crit", "perfect"], "from": 150_000, "leave": "arc-right", "sound": "none" }));
        assert_eq!((view["big"].as_array().unwrap().len(), view["stay_s"].as_u64()), (3, Some(4)));
        for name in BEFORE_RULES {
            assert!(view.get(name).is_none(), "{name}");
        }
        assert_eq!(serde_json::from_value::<AreaSetup>(serde_json::to_value(&a).unwrap()).unwrap().sanitized("dealt"), a);
        // Another setting changed leaves the list as it is, and an empty list is one.
        a.update(AreaChange { size: Some(120), ..Default::default() });
        assert_eq!(a.big, three);
        assert_eq!(AreaChange { size: Some(120), ..Default::default() }.check_big(), Ok(()));
        a.update(send(serde_json::json!([])).unwrap());
        assert_eq!(a, AreaSetup { size: 120, ..was });

        // One bad rule and none of the list is taken, the good one beside it neither.
        a.big = three.clone();
        let good = serde_json::json!({ "kinds": ["crit"], "from": 5, "leave": "up" });
        for (bad, why) in [
            (serde_json::json!({ "kinds": ["crit", "back"], "from": 5, "leave": "up" }), "no kind of hit called back"),
            (serde_json::json!({ "kinds": [], "from": 5, "leave": "up" }), "at least one kind"),
            (serde_json::json!({ "kinds": ["crit"], "from": 0, "leave": "up" }), "from 1 to 100000000"),
            (serde_json::json!({ "kinds": ["crit"], "from": -5, "leave": "up" }), "from 1 to 100000000"),
            (serde_json::json!({ "kinds": ["crit"], "from": 100_000_001, "leave": "up" }), "from 1 to 100000000"),
            (serde_json::json!({ "kinds": ["crit"], "from": 5, "leave": "explode" }), "leave called explode"),
            (serde_json::json!({ "kinds": ["crit"], "from": 5, "leave": "" }), "leave called "),
        ] {
            let change = send(serde_json::json!([good, bad])).unwrap();
            let said = change.check_big().unwrap_err();
            assert!(said.contains(why), "{said}");
            a.update(change);
            assert_eq!(a.big, three, "{bad}");
        }
        // What isn't a rule at all doesn't get as far.
        for not in [serde_json::json!([{ "kinds": ["crit"], "from": 5 }]), serde_json::json!(["crit"]), serde_json::json!([{ "kinds": "crit", "from": 5, "leave": "up" }]), serde_json::json!("crit")] {
            assert!(send(not.clone()).is_err(), "{not}");
        }
        // The same rule again (its kinds in whatever order) isn't added; one that differs in
        // any of the three is.
        let again = serde_json::json!([
            { "kinds": ["crit", "double"], "from": 5, "leave": "up" },
            { "kinds": ["double", "crit"], "from": 5, "leave": "up" },
            { "kinds": ["crit", "double"], "from": 5, "leave": "down" },
            { "kinds": ["crit", "double"], "from": 6, "leave": "up" },
            { "kinds": ["crit"], "from": 5, "leave": "up" },
        ]);
        a.update(send(again).unwrap());
        assert_eq!(a.big, [rule(&["crit", "double"], 5, "up"), rule(&["crit", "double"], 5, "down"), rule(&["crit", "double"], 6, "up"), rule(&["crit"], 5, "up")]);
        // Eight at most: a ninth is refused, the eighth said twice isn't a ninth.
        let some = |from: std::ops::RangeInclusive<u32>| from.map(|from| serde_json::json!({ "kinds": ["crit"], "from": from, "leave": "same" })).collect::<Vec<_>>();
        let mut eight = some(1..=8);
        eight.push(eight[7].clone());
        a.update(send(eight.into()).unwrap());
        assert_eq!(a.big.iter().map(|r| r.from).collect::<Vec<_>>(), (1..=8).collect::<Vec<_>>());
        let nine = send(some(11..=19).into()).unwrap();
        assert!(nine.check_big().unwrap_err().contains("more than 8"));
        a.update(nine);
        assert_eq!((a.big.len(), a.big[0].from), (8, 1));
    }

    #[test]
    fn big_hits_saved_before_the_rules_open_as_rules() {
        let read = |saved: Value| serde_json::from_value::<AreaSetup>(saved).unwrap().sanitized("dealt").big;
        let kept = |saved: Value| read(saved).into_iter().map(|r| (r.kinds.join(" "), r.from, r.leave)).collect::<Vec<_>>();
        // Each kind by itself: with an amount it's a rule, with none (however it goes) it isn't.
        for kind in BIG_KINDS {
            let (stay, leave) = (format!("stay_{kind}"), format!("leave_{kind}"));
            assert_eq!(read(serde_json::json!({ &stay: 25_000, &leave: "arc-left" })), [rule(&[kind], 25_000, "arc-left")]);
            assert_eq!(read(serde_json::json!({ &stay: 25_000 })), [rule(&[kind], 25_000, "same")]);
            assert_eq!(read(serde_json::json!({ &stay: 0, &leave: "arc-left" })), []);
            assert_eq!(read(serde_json::json!({ &leave: "arc-left" })), []);
        }
        // All four, in the kinds' order whatever the file's; and none.
        let all = serde_json::json!({
            "stay_double": 40, "stay_perfect": 30, "stay_crit": 20, "stay_normal": 10,
            "leave_double": "shrink", "leave_perfect": "same", "leave_crit": "up", "leave_normal": "fade",
        });
        let four = [("normal", 10, "fade"), ("crit", 20, "up"), ("perfect", 30, "same"), ("double", 40, "shrink")].map(|(k, from, leave)| (k.to_string(), from, leave.to_string()));
        assert_eq!(kept(all.clone()), four);
        assert_eq!(read(serde_json::json!({ "stay_normal": 0, "stay_crit": 0, "stay_perfect": 0, "stay_double": 0, "leave_crit": "up" })), []);
        assert_eq!(read(serde_json::json!({})), []);
        // The rest of the area is as it was saved.
        let area: AreaSetup = serde_json::from_value(serde_json::json!({ "motion": "spot", "stay_s": 9, "leave": "down", "stay_crit": 20, "icon": false })).unwrap();
        assert_eq!(area, AreaSetup { motion: "spot".into(), stay_s: 9, leave: "down".into(), icon: false, big: vec![rule(&["crit"], 20, "same")], ..AreaSetup::of("dealt") });
        // Where there's a list the list says, an empty one too.
        for (big, want) in [(serde_json::json!([]), vec![]), (serde_json::json!([{ "kinds": ["double"], "from": 7, "leave": "up" }]), vec![rule(&["double"], 7, "up")])] {
            let mut both = all.clone();
            both["big"] = big;
            assert_eq!(read(both), want);
        }
        // A setup someone shared from then: rules as soon as it's taken in, and the old names
        // aren't written again.
        let file: crate::setup::SharedSetup = serde_json::from_value(serde_json::json!({ "settings": { "combat_text": { "dealt": all } } })).unwrap();
        let (s, _, _) = crate::setup::merged(&crate::store::Settings::default(), &file, &["settings".into()], None).unwrap();
        assert_eq!(s.combat_text["dealt"].big.len(), 4);
        let text = serde_json::to_string(&s).unwrap();
        for name in BEFORE_RULES {
            assert!(!text.contains(&format!("\"{name}\"")), "{name}");
        }
        assert_eq!(serde_json::from_str::<crate::store::Settings>(&text).unwrap().combat_text, s.combat_text);
    }

    #[test]
    fn the_big_hits_sounds_by_kind_move_onto_the_rules() {
        let read = |saved: Value| serde_json::from_value::<AreaSetup>(saved).unwrap().sanitized("dealt");
        // As v1.2.0 saved it: each rule takes its own kind's; one whose kind had none is silent.
        let old = serde_json::json!({
            "motion": "spot", "sound_perfect": "chime",
            "big": [{ "kinds": ["perfect"], "from": 50_000, "leave": "up" }, { "kinds": ["double"], "from": 50_000, "leave": "up" }, { "kinds": ["crit", "perfect"], "from": 90_000, "leave": "same" }],
            "sound_big_normal": "builtin:sound-01", "sound_big_crit": "none", "sound_big_perfect": "builtin:sound-12", "sound_big_double": "none",
        });
        let a = read(old.clone());
        assert_eq!(a.big, [sounding(&["perfect"], 50_000, "up", "builtin:sound-12"), rule(&["double"], 50_000, "up"), sounding(&["crit", "perfect"], 90_000, "same", "builtin:sound-12")]);
        assert_eq!(a.sound_perfect, "chime");
        // Saved, the old names are gone and the rules have it; read again, it's the same.
        let saved = serde_json::to_value(&a).unwrap();
        assert!(!saved.to_string().contains("sound_big"));
        assert_eq!(saved["big"][0], serde_json::json!({ "kinds": ["perfect"], "from": 50_000, "leave": "up", "sound": "builtin:sound-12" }));
        assert_eq!(read(saved), a);
        // Of several kinds with one, critical's first, then perfect's, then double's.
        let of = |sounds: [&str; 3]| read(serde_json::json!({ "big": [{ "kinds": ["double", "perfect", "crit"], "from": 1, "leave": "up" }], "sound_big_crit": sounds[0], "sound_big_perfect": sounds[1], "sound_big_double": sounds[2] })).big[0].sound.clone();
        for (sounds, kept) in [(["a.wav", "b.wav", "c.wav"], "a.wav"), (["none", "b.wav", "c.wav"], "b.wav"), (["../x.wav", "none", "c.wav"], "c.wav"), (["none"; 3], "none")] {
            assert_eq!(of(sounds), kept, "{sounds:?}");
        }
        // A rule that names its own, none too, keeps it, whatever's beside it.
        let mut both = old;
        both["big"][0]["sound"] = "none".into();
        both["big"][1]["sound"] = "chime".into();
        both["big"][2]["sound"] = 7.into();
        assert_eq!(read(both).big.iter().map(|r| r.sound.as_str()).collect::<Vec<_>>(), ["none", "chime", "none"]);
        // And from before the rules: each kind's rule with its kind's sound.
        assert_eq!(read(serde_json::json!({ "stay_crit": 20, "leave_crit": "up", "sound_big_crit": "chime", "sound_big_double": "chime" })).big, [sounding(&["crit"], 20, "up", "chime")]);
    }

    #[test]
    fn a_rule_for_normal_hits_and_others_becomes_two() {
        let read = |big: Value| serde_json::from_value::<AreaSetup>(serde_json::json!({ "big": big, "sound_big_normal": "chime", "sound_big_crit": "builtin:sound-02" })).unwrap().big;
        let one = |kinds: &[&str], from: u32| serde_json::json!({ "kinds": kinds, "from": from, "leave": "up" });
        assert_eq!(read(serde_json::json!([one(&["normal", "crit"], 50)])), [sounding(&["normal"], 50, "up", "chime"), sounding(&["crit"], 50, "up", "builtin:sound-02")]);
        assert_eq!(read(serde_json::json!([one(&BIG_KINDS, 50)])), [sounding(&["normal"], 50, "up", "chime"), sounding(&["crit", "perfect", "double"], 50, "up", "builtin:sound-02")]);
        // One with a sound of its own: both have it.
        assert_eq!(read(serde_json::json!([{ "kinds": ["normal", "crit"], "from": 50, "leave": "up", "sound": "a.wav" }])), [sounding(&["normal"], 50, "up", "a.wav"), sounding(&["crit"], 50, "up", "a.wav")]);
        // What's there already isn't there twice.
        assert_eq!(read(serde_json::json!([one(&["normal", "crit"], 50), one(&["crit"], 50), one(&["normal"], 50)])).len(), 2);
        // Seven, two of them for both: the first has room for two, the other is for its others.
        let some = |n: u32| (1..=n).map(|i| if i <= 2 { one(&["normal", "crit"], i) } else { one(&["double"], i) }).collect::<Vec<_>>();
        let kept = |n: u32| read(some(n).into()).iter().map(|r| format!("{} {}", r.kinds.join("+"), r.from)).collect::<Vec<_>>();
        assert_eq!(kept(7), ["normal 1", "crit 1", "crit 2", "double 3", "double 4", "double 5", "double 6", "double 7"]);
        assert_eq!(kept(8), ["crit 1", "crit 2", "double 3", "double 4", "double 5", "double 6", "double 7", "double 8"]);
        // Room that's there only as two are one is used.
        let mut eight = some(7);
        eight.push(one(&["normal"], 1));
        assert_eq!(read(eight.into()).len(), 8);
    }

    #[test]
    fn a_rule_has_a_sound_of_its_own() {
        let send = |big: Value| serde_json::from_value::<AreaChange>(serde_json::json!({ "big": big })).unwrap();
        let of = |sound: &str| send(serde_json::json!([{ "kinds": ["crit"], "from": 5, "leave": "up", "sound": sound }]));
        let mut a = AreaSetup::of("dealt");
        a.update(send(serde_json::json!([{ "kinds": ["perfect", "crit"], "from": 5, "leave": "up" }, { "kinds": ["crit"], "from": 5, "leave": "up", "sound": "chime" }, { "kinds": ["crit"], "from": 5, "leave": "up", "sound": "a.wav" }])));
        assert_eq!(a.big, [rule(&["crit", "perfect"], 5, "up"), sounding(&["crit"], 5, "up", "chime")]);
        assert_eq!(a.sounds(), ["none", "none", "none", "none", "none", "chime"]);
        // Not a sound at all, and normal with another: none of the list is taken.
        assert_eq!(of("../evil.wav").check_big().unwrap_err(), "no such sound");
        let both = send(serde_json::json!([{ "kinds": ["normal", "crit"], "from": 5, "leave": "up" }]));
        assert!(both.check_big().unwrap_err().contains("goes by itself"));
        a.update(both);
        assert_eq!(a.big.len(), 2);
        // One whose file isn't there is refused, but not where the area has it already.
        let nowhere = Path::new("nowhere");
        assert!(of("gone.wav").check_sounds(nowhere, &[]).is_err());
        assert_eq!(of("gone.wav").check_sounds(nowhere, &["gone.wav".to_string()]), Ok(()));
        assert_eq!(of("chime").check_sounds(nowhere, &[]), Ok(()));
        // A kind's own sound changed leaves the rules' as they are.
        a.update(AreaChange { sound_back: Some("chime".into()), ..Default::default() });
        assert_eq!(a.sounds(), ["none", "none", "none", "chime", "none", "chime"]);
    }

    #[test]
    fn a_file_of_1_2_0_opens_with_the_sounds_on_the_rules_and_saves_without_the_old_names() {
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-combat-text-big-sounds-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let old = serde_json::json!({ "combat_text": { "dealt": {
            "motion": "spot", "big": [{ "kinds": ["perfect"], "from": 50_000, "leave": "up" }, { "kinds": ["normal", "crit"], "from": 90_000, "leave": "same" }],
            "sound_big_normal": "none", "sound_big_crit": "chime", "sound_big_perfect": "builtin:sound-12", "sound_big_double": "none",
        } } });
        std::fs::write(&path, serde_json::to_vec(&old).unwrap()).unwrap();
        let s = crate::store::Settings::load(&dir);
        let want = [sounding(&["perfect"], 50_000, "up", "builtin:sound-12"), rule(&["normal"], 90_000, "same"), sounding(&["crit"], 90_000, "same", "chime")];
        assert_eq!(s.combat_text["dealt"].big, want);
        s.save(&dir);
        assert!(!std::fs::read_to_string(&path).unwrap().contains("sound_big"));
        assert_eq!(crate::store::Settings::load(&dir).combat_text["dealt"].big, want);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_bad_big_hits_list_loses_its_bad_rules_and_no_other_setting() {
        let dir = std::env::temp_dir().join(format!("gc-combat-text-big-hits-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let load = |big: &Value| {
            let saved = serde_json::json!({ "refresh_ms": 2000, "combat_text": { "taken": { "size": 140, "big": big }, "dealt": { "big": [{ "kinds": ["crit"], "from": 9, "leave": "up" }] } } });
            std::fs::write(&path, serde_json::to_vec(&saved).unwrap()).unwrap();
            let s = crate::store::Settings::load(&dir);
            assert!(path.exists() && !dir.join("settings.json.bad").exists(), "{big}");
            assert_eq!((s.refresh_ms, s.combat_text["taken"].size), (2000, 140), "{big}");
            assert_eq!(s.combat_text["dealt"].big, [rule(&["crit"], 9, "up")]);
            s.combat_text["taken"].big.clone()
        };
        // Not a list, and entries that aren't rules or can't be made one.
        for not in [serde_json::json!("crit"), 7.into(), Value::Null, serde_json::json!({ "kinds": ["crit"], "from": 5, "leave": "up" })] {
            assert_eq!(load(&not), [], "{not}");
        }
        let mixed = serde_json::json!([
            5, null, "crit", [], {},
            { "kinds": [], "from": 5, "leave": "up" },
            { "kinds": ["back"], "from": 5, "leave": "up" },
            { "kinds": "crit", "from": 5, "leave": "up" },
            { "kinds": ["crit"], "from": 0, "leave": "up" },
            { "kinds": ["crit"], "from": -5, "leave": "up" },
            { "kinds": ["crit"], "from": "5", "leave": "up" },
            { "kinds": ["crit"], "leave": "up" },
            // And what can be put right: the kinds, an amount too large, a way there isn't.
            { "kinds": ["double", "back", 3, "normal", "double"], "from": 5, "leave": "up" },
            { "kinds": ["crit"], "from": 5_000_000_000u64, "leave": "explode" },
            { "kinds": ["perfect"], "from": 5 },
            // There already, as repaired.
            { "kinds": ["normal", "double"], "from": 5, "leave": "up" },
        ]);
        assert_eq!(load(&mixed), [rule(&["normal"], 5, "up"), rule(&["double"], 5, "up"), rule(&["crit"], 100_000_000, "same"), rule(&["perfect"], 5, "same")]);
        // More than there can be: the first eight.
        let many: Vec<Value> = (1..=12).map(|from| serde_json::json!({ "kinds": ["crit"], "from": from, "leave": "same" })).collect();
        assert_eq!(load(&many.into()).iter().map(|r| r.from).collect::<Vec<_>>(), (1..=8).collect::<Vec<_>>());
        std::fs::remove_dir_all(dir).ok();
    }

    /// The kinds of hit's sounds' settings, as the panel sends them and as they're saved, in
    /// the order [`AreaSetup::sounds`] has them.
    const SOUND_KEYS: [(&str, &str); 4] = [
        ("soundCrit", "sound_crit"),
        ("soundPerfect", "sound_perfect"),
        ("soundDouble", "sound_double"),
        ("soundBack", "sound_back"),
    ];

    #[test]
    fn a_sound_for_each_kind_of_hit() {
        let sounds = |a: &AreaSetup| a.sounds().into_iter().cloned().collect::<Vec<_>>();
        let mut a = AreaSetup::of("dealt");
        for (i, (sent, saved)) in SOUND_KEYS.into_iter().enumerate() {
            // Any sound choice, each its own; what doesn't read as one changes nothing.
            let mut now = sounds(&a);
            for (choice, taken) in [("chime", true), ("builtin:sound-07", true), ("none", true), ("Air Horn.wav", true), ("", false), ("../settings.json", false), ("builtin:no-such", false)] {
                a.update(serde_json::from_value(serde_json::json!({ sent: choice })).unwrap());
                if taken {
                    now[i] = choice.into();
                }
                assert_eq!(sounds(&a), now, "{sent}: {choice}");
            }
            assert_eq!(serde_json::to_value(&a).unwrap()[saved], "Air Horn.wav");
            // A sound there isn't is refused before anything is saved, whichever setting
            // names it; no sound, the chime and the built-in ones are always there.
            let nowhere = std::env::temp_dir().join("gc-combat-text-no-sounds-here");
            let check = |choice: &str| serde_json::from_value::<AreaChange>(serde_json::json!({ "size": 120, sent: choice })).unwrap().check_sounds(&nowhere, &[]);
            for there in ["none", "chime", "builtin:sound-07"] {
                assert_eq!(check(there), Ok(()), "{sent}: {there}");
            }
            for not in ["gone.wav", "", "../settings.json", "builtin:no-such"] {
                assert!(check(not).is_err(), "{sent}: {not}");
            }
        }
        // Nothing else changed with them, and a change that names none is fine as it is.
        let mut silent = a.clone();
        silent.sounds_mut().into_iter().for_each(|c| *c = NONE.into());
        assert_eq!(silent, AreaSetup::of("dealt"));
        assert_eq!(AreaChange { size: Some(120), ..Default::default() }.check_sounds(Path::new("nowhere"), &[]), Ok(()));
        // From a file: what isn't a sound choice is none, the rest stay.
        for (i, (_, key)) in SOUND_KEYS.into_iter().enumerate() {
            for (saved, kept) in [("..\\evil.mp3", "none"), ("builtin:no-such", "none"), ("chime", "chime"), ("builtin:sound-07", "builtin:sound-07"), ("Air Horn.wav", "Air Horn.wav")] {
                let read: AreaSetup = serde_json::from_value(serde_json::json!({ key: saved })).unwrap();
                let mut want = ["none"; 4];
                want[i] = kept;
                assert_eq!(read.sanitized("taken").sounds(), want, "{key}: {saved}");
            }
        }
    }

    #[test]
    fn a_hand_edited_file_is_repaired() {
        let saved: BTreeMap<String, AreaSetup> = serde_json::from_str(
            r##"{ "taken": { "motion": "wobble", "crits": "behind", "side": "top", "size": 4, "speed": 9000, "minimum": 4000000000, "colour": "url(x)", "name": false, "ticks": false },
                 "mystery": { "motion": "arc" } }"##,
        )
        .unwrap();
        let fixed = sanitized(saved);
        assert_eq!(fixed.keys().collect::<Vec<_>>(), ["taken"]);
        let t = &fixed["taken"];
        let d = AreaSetup::of("taken");
        assert_eq!((t.motion.as_str(), t.side.as_str(), t.size, t.speed, t.minimum, t.colour.as_deref()), (d.motion.as_str(), d.side.as_str(), 100, 100, 1_000_000, None));
        // What's fine stays, and what the file left out is as an area has it at first...
        assert!(!t.name && !t.ticks && t.merge);
        assert_eq!(t.crits, "inline");
        // ...which for the fields a file can't know the area of is the first area's.
        let fine = AreaSetup { motion: "straight".into(), busy: "cluster".into(), size: 180, colour: Some("#12abef".into()), ..AreaSetup::of("healed") };
        assert_eq!(fine.clone().sanitized("healed"), fine);
        // The look and the one spot, the same way.
        let saved = r#"{ "heals": { "motion": "spot", "style": "comic", "pop": "explode", "spot_hits": 0, "tags": true, "dps": true },
                          "dealt": { "motion": "spot", "style": "ember", "pop": "slam", "spot_hits": 5 }, "taken": { "spot_hits": 6 } }"#;
        let fixed = sanitized(serde_json::from_str(saved).unwrap());
        let look = |area: &str| (fixed[area].motion.as_str(), fixed[area].style.as_str(), fixed[area].pop.as_str(), fixed[area].spot_hits);
        assert_eq!(look("heals"), ("spot", "plain", "punch", 1));
        assert!(fixed["heals"].tags && fixed["heals"].dps);
        assert_eq!(look("dealt"), ("spot", "ember", "slam", 5));
        assert_eq!(fixed["taken"].spot_hits, 1);
        // The streaks, the way out and the big hits too (as saved before the rules): what's
        // fine stays as it is.
        let saved = r#"{ "dealt": { "style": "pixel", "lines": 0, "line_look": "smooth", "leave": "arc-right", "stay_normal": 25000, "stay_double": 100000000, "stay_s": 15, "leave_crit": "up", "leave_double": "same" },
                          "taken": { "lines": 101, "line_look": "scribble", "leave": "explode", "stay_crit": 4000000000, "stay_perfect": 1200000, "stay_s": 1, "leave_normal": "explode", "leave_perfect": "shrink" }, "heals": { "stay_s": 16 } }"#;
        let fixed = sanitized(serde_json::from_str(saved).unwrap());
        let of = |area: &str| (fixed[area].style.as_str(), fixed[area].lines, fixed[area].line_look.as_str(), fixed[area].leave.as_str(), fixed[area].stay_s);
        assert_eq!(of("dealt"), ("pixel", 0, "smooth", "arc-right", 15));
        assert_eq!(of("taken"), ("plain", 60, "fine", "fade", 4));
        assert_eq!(of("heals"), ("plain", 60, "fine", "fade", 4));
        assert_eq!(fixed["dealt"].big, [rule(&["normal"], 25_000, "same"), rule(&["double"], 100_000_000, "same")]);
        assert_eq!(fixed["taken"].big, [rule(&["crit"], 100_000_000, "same"), rule(&["perfect"], 1_200_000, "shrink")]);
        assert_eq!(fixed["heals"].big, []);
        let again: BTreeMap<String, AreaSetup> = serde_json::from_str(&serde_json::to_string(&fixed).unwrap()).unwrap();
        assert_eq!(sanitized(again), fixed);
    }

    #[test]
    fn a_setup_from_before_the_styles_looks_as_it_did() {
        // Each area as an older version saved it: everything but the new settings.
        let new = ["style", "tags", "spot_hits", "pop", "dps"];
        // And as v1.1.1 did, which had those.
        let newer = ["lines", "line_look", "leave", "big", "stay_s"];
        // And as one did before the sounds.
        let newest = SOUND_KEYS.map(|(_, saved)| saved);
        for area in AREAS {
            let was = AreaSetup { size: 140, ..AreaSetup::of(area) };
            let mut saved = serde_json::to_value(&was).unwrap();
            for keys in [&newest[..], &newer[..], &new[..]] {
                for key in keys {
                    assert!(saved.as_object_mut().unwrap().remove(*key).is_some(), "{key}");
                }
                let read: AreaSetup = serde_json::from_value(saved.clone()).unwrap();
                assert_eq!(read.sanitized(area), was);
            }
        }
        // And as the widget and the panel are given it.
        let view = serde_json::to_value(AreaView { area: "taken".into(), setup: AreaSetup::of("taken") }).unwrap();
        assert_eq!(new.map(|key| view[key].clone()), [serde_json::json!("plain"), false.into(), 1.into(), "punch".into(), false.into()]);
        assert_eq!(newer.map(|key| view[key].clone()), [serde_json::json!(60), "fine".into(), "fade".into(), serde_json::json!([]), 4.into()]);
        assert_eq!(newest.map(|key| view[key].clone()), ["none"; 4].map(serde_json::Value::from));
    }

    #[test]
    fn the_dps_line_shows_only_where_its_asked_for() {
        let on = r#"{ "overlay_on": true, "widgets": ["meter", "combat-text"], "combat_text": { "dealt": { "motion": "spot", "dps": true } } }"#;
        let shows = |s: &str| shows_dps(&serde_json::from_str(s).unwrap());
        assert!(shows(on));
        assert!(!shows("{}"));
        for (from, to) in [
            (r#""overlay_on": true"#, r#""overlay_on": false"#),
            (r#""combat-text""#, r#""combat-text-taken""#),
            (r#""spot""#, r#""arc""#),
            (r#""dps": true"#, r#""dps": false"#),
            // Another area's: it's the damage you deal.
            (r#""dealt""#, r#""taken""#),
        ] {
            let other = on.replace(from, to);
            assert_ne!(other, on);
            assert!(!shows(&other), "{to}");
        }
    }

    #[test]
    fn the_dps_is_worked_out_four_times_a_second_at_most() {
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut line = DpsLine::default();
        assert!(line.due(start) && !line.behind);
        assert_eq!(line.figure(start, || Some(1000.0)), Some(1000.0));
        assert!(!line.behind);
        // Hits soon after go with the same figure, and a newer one is to follow.
        assert_eq!(line.figure(at(100), || panic!("too soon")), Some(1000.0));
        assert_eq!(line.figure(at(249), || panic!("too soon")), Some(1000.0));
        assert!(line.behind && !line.due(at(249)) && line.due(at(250)));
        assert_eq!(line.figure(at(250), || Some(1200.0)), Some(1200.0));
        assert!(!line.behind);
        // No fight of yours: none, asked no more often.
        assert_eq!(line.figure(at(600), || None), None);
        assert_eq!(line.figure(at(700), || panic!("too soon")), None);
    }

    #[test]
    fn the_widgets_get_the_marks_and_the_dps() {
        let mut feed = meter_core::combattext::Feed::default();
        use meter_core::combattext::Event;
        feed.push(1000, Event { front: true, ..Event::plain(Kind::Dealt, 900, 18_010_340, 7) });
        feed.push(1000, Event { drain: true, ..Event::plain(Kind::Healed, 90, 18_010_340, 1) });
        let events = feed.since(0, 10).into_iter().map(|event| Line { area: area_of(event.kind), event, name: None, icon_key: None, who: None }).collect();
        let sent = serde_json::to_value(Lines { last: 2, events, dps: Some(1234.5) }).unwrap();
        assert_eq!((sent["last"].as_u64(), sent["dps"].as_f64()), (Some(2), Some(1234.5)));
        let marks = |n: usize| ["area", "front", "back", "drain"].map(|key| sent["events"][n][key].clone());
        assert_eq!(marks(0), [serde_json::json!("dealt"), true.into(), false.into(), false.into()]);
        assert_eq!(marks(1), [serde_json::json!("healed"), false.into(), false.into(), true.into()]);
    }

    #[test]
    fn a_setup_from_before_the_busy_setting_keeps_one_column() {
        // Every area at first, one saved without the field, one with a choice there isn't,
        // and one with the other choice, there and back.
        for area in AREAS {
            assert_eq!(AreaSetup::of(area).busy, "column");
        }
        let saved = r#"{ "dealt": { "motion": "arc", "crits": "left", "crit_gap": 30 }, "taken": { "busy": "heap" }, "heals": { "busy": "cluster" } }"#;
        let fixed = sanitized(serde_json::from_str(saved).unwrap());
        assert_eq!((fixed["dealt"].busy.as_str(), fixed["dealt"].crits.as_str(), fixed["dealt"].crit_gap), ("column", "left", 30));
        assert_eq!((fixed["taken"].busy.as_str(), fixed["heals"].busy.as_str()), ("column", "cluster"));
        let again: BTreeMap<String, AreaSetup> = serde_json::from_str(&serde_json::to_string(&fixed).unwrap()).unwrap();
        assert_eq!(sanitized(again), fixed);
        // As the panel sends a change of it, and as the widget is given it.
        let change: AreaChange = serde_json::from_str(r#"{ "busy": "cluster" }"#).unwrap();
        let mut a = AreaSetup::of("dealt");
        a.update(change);
        let view = serde_json::to_value(AreaView { area: "dealt".into(), setup: a }).unwrap();
        assert_eq!(view["busy"], "cluster");
    }
}
