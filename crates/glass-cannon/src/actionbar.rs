//! The action bars: up to six per class, each a widget of its own (bar 1 is "action-bar",
//! the others "action-bar-2" to "action-bar-6"), each set up from a panel beside it while
//! you arrange the overlay. A bar tracks your skills' cooldowns, the buffs on you, both (a
//! skill shows the buff it gave you while that runs, else its cooldown), or the debuffs on
//! you, and has a look of its own: icons (square, sharp or round, of a size, with spacing, in a
//! row or a column) or timer bars; the countdown, with tenths under 3 s, coloured or not;
//! skills on cooldown in grey or not; a glow when ready; its colours and opacity. It shows
//! always, or only what's running, ready or missing, and can hide out of combat.
//!
//! The skills to choose from are your class's own, as the skill details have them: Active
//! and Stigma (a stigma you haven't equipped can be left off). Buffs are the named effects
//! players (you included) have put on you; debuffs, those anything else has. An effect with
//! no set length (an aura), or one of an hour or more, shows as its icon alone. One that
//! stacks (an Assassin's Insignia) shows your stacks, out of the most there can be.
//!
//! Everything here comes from what the meter already reads: your casts and cooldown
//! changes (`0x3802`, `0x3847`), your skill list (`0x5100`: your loadout's, its stigmas the
//! equipped ones, sent again as you switch loadouts, and changed as you spec or reset a
//! stigma in the skill window: `0x3907`, `0x3844`) and the effects on you
//! (`0x382a`-`0x382c`).

use std::collections::BTreeMap;
use std::ops::RangeInclusive;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::{lock, AppState};

/// The bars a class can have.
pub const BARS: u8 = 6;
/// What a bar tracks.
pub const TRACKS: [&str; 4] = ["cooldowns", "buffs", "both", "debuffs"];
/// What of it shows: all, or only what's running, ready, or missing (a buff not on you).
pub const SHOWS: [&str; 4] = ["always", "running", "ready", "missing"];
pub const LOOKS: [&str; 2] = ["icons", "bars"];
/// An icon's shape: a square with its corners a little rounded, a square with sharp corners
/// (none rounded at all), or round. In the order the settings offer them; the first is the
/// default, and the shape of a bar saved with none (or with one not here).
pub const SHAPES: [&str; 3] = ["square", "sharp", "round"];
/// How long a skill pulses once it's ready again: a moment, 5 or 10 seconds, or for as
/// long as it stays ready.
pub const PULSES: [&str; 4] = ["moment", "5", "10", "always"];
/// The colours a bar can take: a name here, or a colour of your own (`#rrggbb`).
pub const BAR_COLOURS: [&str; 8] = ["green", "blue", "red", "amber", "lavender", "rose", "mono", "theme"];
pub const ICON_SIZES: RangeInclusive<u16> = 20..=96;
pub const SPACINGS: RangeInclusive<u16> = 0..=24;
pub const BAR_WIDTHS: RangeInclusive<u16> = 120..=480;
pub const OPACITIES: RangeInclusive<u16> = 10..=100;
/// How long before an effect ends its "about to end" sound can play, in seconds.
pub const ENDING_S: RangeInclusive<u16> = 1..=30;
/// Marks among a bar's skills: a gap, and the start of a new row (no skill has these IDs).
pub const GAP: u32 = 1;
pub const ROW: u32 = 2;
const MAX_SKILLS: usize = 24;
const MAX_MARKS: usize = 24;
const MAX_EFFECTS: usize = 24;
/// Effects that have been on you this recently can be picked.
const EFFECTS_SEEN_US: u64 = 60 * 60 * 1_000_000;
/// An effect this long or longer shows as endless: its icon, no time.
const ENDLESS_MS: u32 = 60 * 60 * 1000;

fn is_mark(id: u32) -> bool {
    id == GAP || id == ROW
}

/// The widget a bar is.
pub fn widget_of(bar: u8) -> String {
    if bar == 1 {
        "action-bar".into()
    } else {
        format!("action-bar-{bar}")
    }
}

/// The bars a class has, by number: those saved for it, and bar 1 while its widget shows
/// (one of the overlay's own, there before anything's saved for it).
fn bars_of(saved: Option<&BTreeMap<u8, BarSetup>>, widgets: &[String]) -> Vec<u8> {
    let has = |bar: u8| saved.is_some_and(|b| b.contains_key(&bar)) || (bar == 1 && widgets.contains(&widget_of(1)));
    (1..=BARS).filter(|bar| has(*bar)).collect()
}

/// The number a new bar gets: the first the class doesn't have (see [`bars_of`]) that isn't
/// on the overlay either (another class's shows there too, as not set up for this one: taking
/// its number would add nothing to see); with every other one there, the first the class
/// doesn't have; None when it has them all.
fn next_bar(saved: Option<&BTreeMap<u8, BarSetup>>, widgets: &[String]) -> Option<u8> {
    let has = bars_of(saved, widgets);
    let mut free = (1..=BARS).filter(|bar| !has.contains(bar));
    free.clone().find(|bar| !widgets.contains(&widget_of(*bar))).or_else(|| free.next())
}

/// Adds a bar for a class (its code) and shows it; its number.
fn add_bar(s: &mut crate::store::Settings, class: u32) -> Result<u8, String> {
    let class = class.to_string();
    let bar = next_bar(s.bars.get(&class), &s.widgets).ok_or(format!("a class can have {BARS} bars"))?;
    s.bars.entry(class).or_default().insert(bar, BarSetup::default());
    let widget = widget_of(bar);
    if !s.widgets.contains(&widget) {
        s.widgets.push(widget);
    }
    Ok(bar)
}

/// Takes a bar away from a class (its code), its widget off the overlay and its number's
/// volume: a bar added there later starts as any other. Whether it had a volume of its own.
fn remove_bar(s: &mut crate::store::Settings, class: u32, bar: u8) -> bool {
    if let Some(bars) = s.bars.get_mut(&class.to_string()) {
        bars.remove(&bar);
    }
    let widget = widget_of(bar);
    s.widgets.retain(|w| *w != widget);
    s.sound_volumes.remove(&widget).is_some()
}

/// A skill's base: the specialties picked change its last four digits, not its cooldown,
/// and a Brawler's Rampage form is its skill (one button in game, so one slot on a bar).
fn base(skill: u32) -> u32 {
    meter_core::cooldowns::base(skill)
}

/// An effect's family: the effect whatever form of its skill gave it. An effect's ID is
/// its skill's and one more digit, and the skill's last two digits are its form: Guardian's
/// Blessing cast as 18420010 gives 184200101, cast as 18420020 it gives 184200201, and
/// Sprint Mantra's is 181600111, 181600211 or 181600311 by build. Which form you cast
/// changes with your build, and another player's is theirs; a pick kept by its exact ID
/// stopped matching the next session, and the same buff turned up as a new one to pick
/// again. Two effects of one skill that differ further up stay apart (Recuperation's
/// 181200101 and 181201901). Small IDs (Theostones, items) are as they are, and so are
/// effects that stack ([`meter_core::buffs::STACKING`]) and the others of their would-be
/// family: an Assassin's Insignia (130000011), Bloodlust (130000021) and an endless
/// unnamed effect (130000001) come from no one skill in forms, they are three effects.
/// As one family, Insignia's slot counted the other two as stacks, and Bloodlust's took
/// the endless one (put on you once and never taken off) as on for good.
///
/// The rule itself is the meter's (`meter_core::uptime::effect_family`), which the
/// analysis's buff uptime goes by too (with their names). But the game's general effects
/// ([`GENERAL_EFFECTS`]) come from no one skill in forms either: Stun (100000301), Root
/// (100000201) and Slow (100000011) are one family by that rule, and shared a slot. Each is
/// itself alone, as in the status effects widget.
fn family(effect: u32) -> u32 {
    if GENERAL_EFFECTS.contains(&effect) {
        return effect;
    }
    meter_core::uptime::effect_family(effect)
}

/// The effects any skill can give (crowd control, mostly): below the classes' own.
const GENERAL_EFFECTS: std::ops::Range<u32> = 100_000_000..110_000_000;

/// Whether an effect from `from` is the buff casting `skill` gives you (for a bar that
/// tracks both): the skill itself in one of its forms (its levels and specialties are
/// its last digits, under 1000). A summon's own skills share its first digits (Summon:
/// Ancient Spirit is 16250000, what the spirit does to you 16257000): their effects come
/// and go for a second every ten, and the bar flickered between them and the cooldown.
fn own_buff(from: u32, skill: u32) -> bool {
    base(from) == skill && from % 10_000 < 1_000
}

#[cfg(test)]
mod form_tests {
    use super::*;

    #[test]
    fn a_rampage_cast_is_its_skills_slot() {
        // Ascending Blow on a bar (19160000): its cooldown comes as the Rampage form's.
        assert_eq!(base(19_150_240), 19_160_000);
        assert_eq!(base(19_160_240), 19_160_000);
        assert!(own_buff(19_150_240, 19_160_000));
        assert_eq!(base(18_120_120), 18_120_000);
    }
}

fn is_colour(c: &str) -> bool {
    BAR_COLOURS.contains(&c) || (c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|h| h.is_ascii_hexdigit()))
}

fn clamp(range: &RangeInclusive<u16>, v: u16) -> u16 {
    v.clamp(*range.start(), *range.end())
}

/// The colours and background of the bars before they each had their own (the cooldown
/// widgets fall back to these).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BarLook {
    pub background: bool,
    pub ready: String,
    pub running: String,
    pub cooling: String,
}

impl Default for BarLook {
    fn default() -> Self {
        Self { background: true, ready: "green".into(), running: "blue".into(), cooling: "red".into() }
    }
}

impl BarLook {
    /// Repairs a hand-edited settings file.
    pub fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        for (now, d) in [(&mut self.ready, fixed.ready), (&mut self.running, fixed.running), (&mut self.cooling, fixed.cooling)] {
            if !is_colour(now) {
                *now = d;
            }
        }
        self
    }
}

/// One class's action bar as it was before there were several (read to carry it over).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ActionBarSetup {
    #[serde(default)]
    pub skills: Vec<u32>,
    #[serde(default)]
    pub buffs: Vec<u32>,
    #[serde(default)]
    pub style: String,
}

/// How a bar looks.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BarStyle {
    /// One of [`LOOKS`].
    pub look: String,
    /// Icons' size and the space between them, in CSS pixels.
    pub icon_size: u16,
    pub spacing: u16,
    /// A column, not a row.
    pub vertical: bool,
    /// One of [`SHAPES`].
    pub shape: String,
    /// The time left on each icon.
    pub countdown: bool,
    /// Tenths of a second in the last 3 s.
    pub tenths: bool,
    /// The countdown coloured: amber in its last 10 s, red in its last 3.
    pub colours: bool,
    /// A skill on cooldown in grey.
    pub grey: bool,
    /// A skill pulses when it's ready again, for this long (one of [`PULSES`]).
    pub glow: bool,
    pub pulse: String,
    /// The bars look: each bar's width (CSS pixels) and the track behind it.
    pub bar_width: u16,
    pub background: bool,
    /// The bars' colours: a ready skill, a buff running, a skill on cooldown (see
    /// [`BAR_COLOURS`]).
    pub ready: String,
    pub running: String,
    pub cooling: String,
    /// In percent.
    pub opacity: u16,
}

impl Default for BarStyle {
    fn default() -> Self {
        Self {
            look: LOOKS[0].into(),
            icon_size: 40,
            spacing: 3,
            vertical: false,
            shape: SHAPES[0].into(),
            countdown: true,
            tenths: true,
            colours: true,
            grey: false,
            glow: true,
            pulse: PULSES[0].into(),
            bar_width: 240,
            background: true,
            ready: "green".into(),
            running: "blue".into(),
            cooling: "red".into(),
            opacity: 100,
        }
    }
}

impl BarStyle {
    fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        if !LOOKS.contains(&self.look.as_str()) {
            self.look = fixed.look;
        }
        if !SHAPES.contains(&self.shape.as_str()) {
            self.shape = fixed.shape;
        }
        if !PULSES.contains(&self.pulse.as_str()) {
            self.pulse = fixed.pulse;
        }
        self.icon_size = clamp(&ICON_SIZES, self.icon_size);
        self.spacing = clamp(&SPACINGS, self.spacing);
        self.bar_width = clamp(&BAR_WIDTHS, self.bar_width);
        self.opacity = clamp(&OPACITIES, self.opacity);
        for (now, d) in [(&mut self.ready, fixed.ready), (&mut self.running, fixed.running), (&mut self.cooling, fixed.cooling)] {
            if !is_colour(now) {
                *now = d;
            } else {
                *now = now.to_ascii_lowercase();
            }
        }
        self
    }

    /// Its colours, as the cooldown widgets take them.
    pub fn look(&self) -> BarLook {
        BarLook { background: self.background, ready: self.ready.clone(), running: self.running.clone(), cooling: self.cooling.clone() }
    }
}

/// What a bar sounds, each "none", "chime", a built-in sound or one of your sound files
/// (settings → sound): when a skill on it is ready again, when an effect on it comes on
/// you, when one is about to end, and when one ends.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BarSounds {
    pub ready: String,
    pub gained: String,
    /// An effect has `ending_s` left.
    pub ending: String,
    pub ended: String,
    /// How long before the end `ending` plays, in seconds ([`ENDING_S`]).
    pub ending_s: u16,
    /// The bar's sounds turned off, as chosen.
    pub off: bool,
}

impl Default for BarSounds {
    fn default() -> Self {
        let none = || crate::sounds::NONE.to_string();
        Self { ready: none(), gained: none(), ending: none(), ended: none(), ending_s: 2, off: false }
    }
}

impl BarSounds {
    fn sanitized(mut self) -> Self {
        for choice in [&mut self.ready, &mut self.gained, &mut self.ending, &mut self.ended] {
            if !crate::sounds::is_choice(choice) {
                *choice = crate::sounds::NONE.into();
            }
        }
        self.ending_s = clamp(&ENDING_S, self.ending_s);
        self
    }
}

/// One bar.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BarSetup {
    /// One of [`TRACKS`].
    pub tracks: String,
    /// Base skill IDs (`xxyy0000`), in the bar's order, with [`GAP`]s and [`ROW`]s among
    /// them (cooldowns and both).
    pub skills: Vec<u32>,
    /// Effect IDs, in order (buffs and debuffs), unless `all_effects`.
    pub effects: Vec<u32>,
    /// Every buff (or debuff) on you, not only those picked.
    pub all_effects: bool,
    /// One of [`SHOWS`].
    pub show: String,
    /// Out of combat, it hides.
    pub hide_idle: bool,
    /// A stigma you haven't equipped stays off it.
    pub hide_unequipped: bool,
    pub style: BarStyle,
    pub sounds: BarSounds,
}

impl Default for BarSetup {
    fn default() -> Self {
        Self {
            tracks: TRACKS[0].into(),
            skills: Vec::new(),
            effects: Vec::new(),
            all_effects: false,
            show: SHOWS[0].into(),
            hide_idle: false,
            hide_unequipped: false,
            style: BarStyle::default(),
            sounds: BarSounds::default(),
        }
    }
}

impl BarSetup {
    pub fn sanitized(mut self) -> Self {
        if !TRACKS.contains(&self.tracks.as_str()) {
            self.tracks = TRACKS[0].into();
        }
        if !SHOWS.contains(&self.show.as_str()) {
            self.show = SHOWS[0].into();
        }
        self.skills = dedup(self.skills.into_iter().map(|s| if is_mark(s) { s } else { base(s) }).collect());
        let mut effects: Vec<u32> = Vec::new();
        for e in self.effects {
            // One of a family: the same buff picked again in another form is one pick.
            if !is_mark(e) && !effects.iter().any(|x| family(*x) == family(e)) && effects.len() < MAX_EFFECTS {
                effects.push(e);
            }
        }
        self.effects = effects;
        self.style = self.style.sanitized();
        self.sounds = self.sounds.sanitized();
        self
    }
}

/// The skills without repeats, first kept, at most [`MAX_SKILLS`]; gaps and rows (marks) as
/// many as given, up to [`MAX_MARKS`].
fn dedup(list: Vec<u32>) -> Vec<u32> {
    let mut out: Vec<u32> = Vec::new();
    let (mut skills, mut marks) = (0, 0);
    for id in list {
        if is_mark(id) {
            if marks < MAX_MARKS {
                marks += 1;
                out.push(id);
            }
        } else if !out.contains(&id) && skills < MAX_SKILLS {
            skills += 1;
            out.push(id);
        }
    }
    out
}

/// Each class's bars (by class code, then bar), carried over from the one bar each class had
/// before: its skills on bar 1, and its buffs on bar 2 (bar 1 with no skills), in its look
/// and colours.
pub fn carried_over(old: &BTreeMap<String, ActionBarSetup>, look: &BarLook) -> BTreeMap<String, BTreeMap<u8, BarSetup>> {
    let mut out = BTreeMap::new();
    for (class, o) in old {
        let style = BarStyle {
            look: if o.style == "bars" { "bars".into() } else { "icons".into() },
            shape: if o.style == "round" { "round".into() } else { "square".into() },
            background: look.background,
            ready: look.ready.clone(),
            running: look.running.clone(),
            cooling: look.cooling.clone(),
            ..BarStyle::default()
        };
        let mut bars = BTreeMap::new();
        if !o.skills.is_empty() {
            bars.insert(1, BarSetup { skills: o.skills.clone(), style: style.clone(), ..BarSetup::default() }.sanitized());
        }
        if !o.buffs.is_empty() {
            let at = if bars.is_empty() { 1 } else { 2 };
            bars.insert(at, BarSetup { tracks: "buffs".into(), effects: o.buffs.clone(), style, ..BarSetup::default() }.sanitized());
        }
        if !bars.is_empty() {
            out.insert(class.clone(), bars);
        }
    }
    out
}

// ---------------------------------------------------------------- views

/// One thing on a bar as it stands now.
#[derive(Debug, Serialize, PartialEq)]
pub struct Slot {
    /// "skill", "gap", "row", "buff" or "debuff".
    pub kind: &'static str,
    pub id: u32,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    /// A skill's cooldown left (0 when ready), or an effect's time left.
    pub remaining_ms: u32,
    pub duration_ms: u32,
    /// Charges left, for skills that have them (when known: after a cast).
    pub charges: Option<u8>,
    /// How many of an effect are on you (from different casts or casters).
    pub stacks: u32,
    /// An effect with no set length (or an hour or more): its icon, no time.
    pub endless: bool,
    /// On cooldown, or an effect on you (a skill on the both bar: its buff running).
    pub running: bool,
    /// A skill on the both bar showing its buff, not its cooldown.
    pub buff: bool,
    /// An effect picked that isn't on you.
    pub missing: bool,
    /// An effect that stacks (Insignia): the most stacks there can be. `stacks` is then
    /// yours, from 0.
    pub max_stacks: Option<u32>,
}

impl Slot {
    fn mark(id: u32) -> Self {
        Slot {
            kind: if id == ROW { "row" } else { "gap" },
            id,
            name: None,
            icon_key: None,
            remaining_ms: 0,
            duration_ms: 0,
            charges: None,
            stacks: 0,
            endless: false,
            running: false,
            buff: false,
            missing: false,
            max_stacks: None,
        }
    }

    /// Whether it shows with the bar's `show` (gaps and rows always).
    fn shown(&self, show: &str) -> bool {
        if self.kind == "gap" || self.kind == "row" {
            return true;
        }
        match show {
            "running" => self.running,
            "ready" => self.kind == "skill" && !self.running,
            "missing" => self.missing || (self.kind == "skill" && !self.running),
            _ => true,
        }
    }
}

#[derive(Debug, Serialize, PartialEq)]
pub struct BarView {
    pub bar: u8,
    /// Your class, when known (each has its own bars).
    pub class: Option<u32>,
    /// This bar is set up for your class.
    pub exists: bool,
    pub tracks: String,
    pub hide_idle: bool,
    pub in_combat: bool,
    pub style: BarStyle,
    pub sounds: BarSounds,
    /// Every buff (or debuff) on you is on it, not only those picked.
    pub all_effects: bool,
    pub slots: Vec<Slot>,
    /// Everything on the bar, shown or not, for its sounds.
    pub watch: Vec<Watch>,
}

/// One thing on a bar as its sounds go by it: a skill on cooldown, or an effect on you (a
/// skill on the both bar: its buff running). The bar hears a skill stop cooling (ready),
/// an effect come on or go, and one get near its end.
#[derive(Debug, Serialize, PartialEq)]
pub struct Watch {
    pub id: u32,
    /// What stays the same while an effect does: its [`family`] (with every effect on you
    /// on the bar, `id` is whichever form of it was found first); a skill's own ID.
    pub family: u32,
    pub cooling: bool,
    pub on: bool,
    /// An effect on you: its time left. None without an end to warn of (an endless one).
    pub left_ms: Option<u32>,
}

impl Watch {
    fn of(s: &Slot) -> Option<Self> {
        let skill = s.kind == "skill";
        let on = if skill { s.buff } else { s.running };
        (s.kind != "gap" && s.kind != "row").then_some(Watch {
            id: s.id,
            family: if skill { s.id } else { family(s.id) },
            cooling: skill && !s.buff && s.remaining_ms > 0,
            on,
            left_ms: (on && !s.endless && s.remaining_ms > 0).then_some(s.remaining_ms),
        })
    }
}

/// Your class: what you're playing now, as far as the game has shown it
/// ([`meter_core::meter::Meter::your_class`]), else as last seen at a login (your
/// profile). Going by the profile alone, the bars of someone who started the app while
/// already in game were their last character's, or none: no Brawler's skills to pick.
pub fn class(app: &AppState) -> Option<u32> {
    let now = app.engine.meter().your_class();
    now.or_else(|| lock(&app.profile).class_code)
}

fn setup_of(app: &AppState, class: Option<u32>, bar: u8) -> Option<BarSetup> {
    let class = class?;
    // (Cleaned as it's read: a bar saved before picks went by family may hold the same
    // buff several times over, once for each session it was picked in.)
    lock(&app.settings).bars.get(&class.to_string())?.get(&bar).cloned().map(BarSetup::sanitized)
}

/// An effect's time left and what that's out of, in milliseconds: its length as last
/// cast. Topped up (cast again while it was on), it's out of the time from then to its
/// end, so the slot fills again.
fn left_of(s: &meter_core::buffs::EffectSpan, now: u64) -> (u32, u32) {
    let ends = s.start_us + u64::from(s.duration_ms) * 1000;
    let ms = |us: u64| u32::try_from(us / 1000).unwrap_or(u32::MAX);
    (ms(ends.saturating_sub(now)), ms(ends.saturating_sub(s.renewed_us)))
}

/// Whether an effect said to last this long shows as endless: it has no set length, or an
/// hour or more.
pub(crate) fn is_endless(duration_ms: u32) -> bool {
    duration_ms == 0 || duration_ms >= ENDLESS_MS
}

/// Of an effect's instances, the one that lasts the longest.
pub(crate) fn longest<'a>(on: &[&'a meter_core::buffs::EffectSpan]) -> Option<&'a meter_core::buffs::EffectSpan> {
    on.iter().copied().max_by_key(|s| s.start_us + u64::from(s.duration_ms) * 1000)
}

/// An effect on you, as a slot: its longest-lasting instance, and how many there are.
/// `remembered` is the skill it last came from, for its name and icon while it isn't on
/// you (the game says the skill only with the effect). An effect that stacks, counted for
/// `you` (Some on a buffs or debuffs bar): your stacks of it, 0 to its most, and their
/// time. (The status effects widget's rows are made of these too.)
pub(crate) fn effect_slot(data: &crate::gamedata::GameData, kind: &'static str, effect: u32, on: &[&meter_core::buffs::EffectSpan], now: u64, remembered: Option<u32>, you: Option<u64>) -> Slot {
    let (name, icon_key) = data.effect_meta(effect);
    let longest = longest(on);
    let skill = longest.and_then(|s| s.skill).or(remembered).map(|s| data.skill_meta(s));
    if let (Some(max), Some(you)) = (meter_core::buffs::stacking_max(effect), you) {
        let stacks = meter_core::buffs::stack_count(on, effect, you, now);
        let ms = |us: u64| u32::try_from(us / 1000).unwrap_or(u32::MAX);
        let (remaining_ms, duration_ms) = stacks.map_or((0, 0), |s| (ms(s.ends_us.saturating_sub(now)), ms(s.ends_us.saturating_sub(s.renewed_us))));
        let count = stacks.map_or(0, |s| s.stacks);
        return Slot {
            kind,
            id: effect,
            name: name.or_else(|| skill.as_ref().and_then(|s| s.0.clone())),
            icon_key: icon_key.or_else(|| skill.and_then(|s| s.1)),
            remaining_ms,
            duration_ms,
            charges: None,
            stacks: count,
            endless: false,
            running: count > 0,
            buff: false,
            missing: count == 0,
            max_stacks: Some(max),
        };
    }
    let (remaining_ms, duration_ms) = longest.map_or((0, 0), |s| left_of(s, now));
    Slot {
        kind,
        id: effect,
        name: name.or_else(|| skill.as_ref().and_then(|s| s.0.clone())),
        icon_key: icon_key.or_else(|| skill.and_then(|s| s.1)),
        remaining_ms,
        duration_ms,
        charges: None,
        stacks: on.len() as u32,
        endless: !on.is_empty() && is_endless(duration_ms),
        running: !on.is_empty(),
        buff: false,
        missing: on.is_empty(),
        max_stacks: None,
    }
}

/// A bar as it stands now (the widget polls it).
#[tauri::command]
pub fn action_bar(app: State<'_, Arc<AppState>>, bar: u8) -> BarView {
    let class = class(&app);
    let Some(setup) = setup_of(&app, class, bar) else {
        return BarView { bar, class, exists: false, tracks: TRACKS[0].into(), hide_idle: false, in_combat: false, style: BarStyle::default(), sounds: BarSounds::default(), all_effects: false, slots: Vec::new(), watch: Vec::new() };
    };
    let now = app.engine.now();
    let (cooldowns, effects, from_player, in_combat, equipped, you) = {
        let m = app.engine.meter();
        let effects = m.your_effects(now);
        let from_player: Vec<bool> = effects.iter().map(|s| m.is_known_player(s.source)).collect();
        // Your skill list is your loadout's (the game sends it again as you switch), its
        // equipped stigmas the only ones in it; until it comes, none is taken to be off.
        let equipped: Option<Vec<u32>> = (!m.your_skills().is_empty()).then(|| m.your_skills().iter().map(|id| base(*id)).collect());
        (m.cooldowns(now), effects, from_player, m.in_combat_now(), equipped, m.self_entity())
    };
    // The skills the picked effects came from, as last seen, and any learned just now.
    let effects_bar = matches!(setup.tracks.as_str(), "buffs" | "debuffs") && !setup.all_effects;
    let remembered = if effects_bar { lock(&app.settings).effect_skills.clone() } else { Default::default() };
    let learned: Vec<(u32, u32)> = setup.effects.iter().filter(|_| effects_bar).filter_map(|id| Some((family(*id), effects.iter().find(|s| family(s.effect) == family(*id))?.skill?))).filter(|(id, skill)| remembered.get(id) != Some(skill)).collect();
    if !learned.is_empty() {
        let mut s = lock(&app.settings);
        s.effect_skills.extend(learned);
        s.save(&app.config_dir);
    }
    let data = lock(&app.data);
    let mut slots = Vec::new();
    match setup.tracks.as_str() {
        "buffs" | "debuffs" => {
            let kind = if setup.tracks == "buffs" { "buff" } else { "debuff" };
            let wanted = setup.tracks == "buffs";
            let mine: Vec<&meter_core::buffs::EffectSpan> = effects.iter().zip(&from_player).filter(|(_, p)| **p == wanted).map(|(s, _)| s).collect();
            let ids: Vec<u32> = if setup.all_effects {
                let mut ids: Vec<u32> = Vec::new();
                for s in &mine {
                    if !ids.iter().any(|id| family(*id) == family(s.effect)) {
                        ids.push(s.effect);
                    }
                }
                ids
            } else {
                setup.effects.clone()
            };
            for id in ids {
                // The pick in whatever form it's on you (see `family`).
                let on: Vec<&meter_core::buffs::EffectSpan> = mine.iter().copied().filter(|s| family(s.effect) == family(id)).collect();
                slots.push(effect_slot(&data, kind, id, &on, now, remembered.get(&family(id)).copied(), you));
            }
            if setup.all_effects {
                // The soonest out first; endless ones last.
                slots.sort_by_key(|s| if s.endless { u32::MAX } else { s.remaining_ms });
            }
        }
        _ => {
            let both = setup.tracks == "both";
            for &skill in &setup.skills {
                if is_mark(skill) {
                    slots.push(Slot::mark(skill));
                    continue;
                }
                if setup.hide_unequipped && data.is_stigma(skill) && equipped.as_ref().is_some_and(|e| !e.contains(&skill)) {
                    continue;
                }
                let cd = cooldowns.iter().find(|c| base(c.skill) == skill);
                let (name, icon_key) = data.skill_meta(cd.map_or(skill, |c| c.skill));
                let remaining_ms = cd.map_or(0, |c| c.remaining_ms);
                let mut slot = Slot {
                    kind: "skill",
                    id: skill,
                    name,
                    icon_key,
                    remaining_ms,
                    duration_ms: cd.map_or(0, |c| c.duration_ms),
                    charges: cd.and_then(|c| c.charges),
                    stacks: 0,
                    endless: false,
                    running: remaining_ms > 0,
                    buff: false,
                    missing: false,
                    max_stacks: None,
                };
                // Both: the buff the skill gave you, while it runs.
                if both {
                    let on: Vec<&meter_core::buffs::EffectSpan> = effects.iter().filter(|s| s.skill.is_some_and(|k| own_buff(k, skill))).collect();
                    if let Some(first) = on.first() {
                        let e = effect_slot(&data, "skill", first.effect, &on, now, None, None);
                        slot.remaining_ms = e.remaining_ms;
                        slot.duration_ms = e.duration_ms;
                        slot.stacks = e.stacks;
                        slot.endless = e.endless;
                        slot.running = true;
                        slot.buff = true;
                    }
                }
                slots.push(slot);
            }
        }
    }
    let watch = slots.iter().filter_map(Watch::of).collect();
    slots.retain(|s| s.shown(&setup.show));
    BarView { bar, class, exists: true, tracks: setup.tracks.clone(), hide_idle: setup.hide_idle, in_combat, style: setup.style, sounds: setup.sounds, all_effects: setup.all_effects, slots, watch }
}

// ---------------------------------------------------------------- setting a bar up

/// A skill or effect that can go on a bar.
#[derive(Debug, Serialize, PartialEq)]
pub struct Choice {
    pub id: u32,
    pub name: Option<String>,
    pub icon_key: Option<u32>,
    /// On the bar.
    pub chosen: bool,
    /// A skill in your skill list (a stigma: equipped).
    pub learned: bool,
    /// An effect: where it comes from, as far as the game has said (the skill behind
    /// it, and who put it on you), to tell apart effects that look alike.
    pub source: Option<String>,
    /// An effect: what it does, in the game's words, when the data has it.
    pub desc: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct BarSetupView {
    pub bar: u8,
    pub class: Option<u32>,
    /// The bars your class has, by number (see [`bars_of`]).
    pub bars: Vec<u8>,
    pub exists: bool,
    pub setup: BarSetup,
    /// Which stigmas you have equipped is known (your skill list: at login, and as you switch
    /// loadouts).
    pub stigmas_known: bool,
    /// Your class's Active and Stigma skills.
    pub active: Vec<Choice>,
    pub stigma: Vec<Choice>,
    /// Named effects on you in the last hour: from players, and from anything else.
    pub buffs: Vec<Choice>,
    pub debuffs: Vec<Choice>,
}

/// What a bar is and can have, for its settings panel.
#[tauri::command]
pub fn action_bar_setup(app: State<'_, Arc<AppState>>, bar: u8) -> BarSetupView {
    let class = class(&app);
    let saved = setup_of(&app, class, bar);
    let exists = saved.is_some();
    let setup = saved.unwrap_or_default();
    let bars = class.map_or_else(Vec::new, |c| {
        let s = lock(&app.settings);
        bars_of(s.bars.get(&c.to_string()), &s.widgets)
    });
    let now = app.engine.now();
    let (learned, equipped, seen) = {
        let m = app.engine.meter();
        let learned: Vec<u32> = m.your_skills().iter().copied().chain(m.your_cast_skills()).map(base).collect();
        let equipped: Option<Vec<u32>> = (!m.your_skills().is_empty()).then(|| m.your_skills().iter().map(|id| base(*id)).collect());
        (learned, equipped, m.effects_seen_on_you_by(now, EFFECTS_SEEN_US))
    };
    let data = lock(&app.data);
    let (mut active, mut stigma) = (Vec::new(), Vec::new());
    if let Some(c) = class {
        for (id, is_stigma) in data.class_skills(c) {
            let (name, icon_key) = data.skill_meta(id);
            // A stigma: equipped (once that's known), else learned.
            let has = if is_stigma { equipped.as_ref().map_or(learned.contains(&id), |e| e.contains(&id)) } else { learned.contains(&id) };
            let choice = Choice { id, name, icon_key, chosen: setup.skills.contains(&id), learned: has, source: None, desc: None };
            if is_stigma {
                stigma.push(choice);
            } else {
                active.push(choice);
            }
        }
    }
    // Effects with a name or an icon (the rest can't be told apart), the picked first.
    let remembered = lock(&app.settings).effect_skills.clone();
    let effect_choice = |id: u32, seen: Option<&meter_core::meter::SeenEffect>| {
        let (name, icon_key) = data.effect_meta(id);
        // The skill behind it: as the game says now, else as it last did.
        let skill = seen.and_then(|s| s.skill).or_else(|| remembered.get(&family(id)).copied()).map(|s| data.skill_meta(s));
        let source = source_text(&data, name.as_deref(), skill.as_ref().and_then(|s| s.0.as_deref()), seen);
        let name = name.or_else(|| skill.as_ref().and_then(|s| s.0.clone()));
        let icon_key = icon_key.or_else(|| skill.and_then(|s| s.1));
        // One picked stays in the list even with nothing known of it: it's on the bar.
        let chosen = setup.effects.contains(&id);
        // (An effect's own icon alone doesn't list it: the game's effects include tests and
        // inner workings with a picture and nothing a player would know them by.)
        let skills_icon = icon_key.is_some_and(|k| k & crate::gamedata::EFFECT_ICON == 0);
        (name.is_some() || skills_icon || chosen).then_some(Choice { id, name, icon_key, chosen, learned: true, source, desc: data.effect_desc(id) })
    };
    let mut buffs = Vec::new();
    let mut debuffs = Vec::new();
    for &id in &setup.effects {
        if let Some(c) = effect_choice(id, seen.iter().find(|s| family(s.effect) == family(id))) {
            if setup.tracks == "debuffs" {
                debuffs.push(c);
            } else {
                buffs.push(c);
            }
        }
    }
    // What else has been on you: each buff once, whatever forms it came in, and not the
    // ones picked already.
    let mut listed: Vec<u32> = setup.effects.iter().map(|e| family(*e)).collect();
    for s in &seen {
        if listed.contains(&family(s.effect)) {
            continue;
        }
        // (Only one that is listed: one of a family with no name, seen first, kept its
        // named kin off the list.)
        if let Some(c) = effect_choice(s.effect, Some(s)) {
            listed.push(family(s.effect));
            if s.from_player {
                buffs.push(c);
            } else {
                debuffs.push(c);
            }
        }
    }
    let stigmas_known = equipped.is_some();
    BarSetupView { bar, class, bars, exists, setup, stigmas_known, active, stigma, buffs, debuffs }
}

/// Where an effect comes from, in words: the skill behind it when that says more than
/// its own name, and who put it on you.
fn source_text(data: &crate::gamedata::GameData, name: Option<&str>, skill: Option<&str>, seen: Option<&meter_core::meter::SeenEffect>) -> Option<String> {
    let from = skill.filter(|s| Some(*s) != name).map(|s| format!("from {s}"));
    let by = seen.and_then(|s| match (s.from_you, &s.source_name, s.source_type) {
        (true, _, _) => Some("put on you by yourself".to_string()),
        (_, Some(player), _) => Some(format!("put on you by {player}")),
        (_, _, Some(mob)) => Some(format!("put on you by {}", data.npc_label(mob).unwrap_or_else(|| "a mob".into()))),
        _ => None,
    });
    let parts: Vec<String> = from.into_iter().chain(by).collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

/// Tells the bar widgets (and the cooldown widgets, which can take bar 1's colours) that
/// the bars changed.
fn changed(handle: &AppHandle, app: &AppState) {
    let class = class(app);
    let cooldowns = crate::widgets::cooldowns_look_of(&lock(&app.settings), class);
    let _ = handle.emit("cooldowns-look", cooldowns);
    let _ = handle.emit("action-bars", ());
}

/// Saves a bar for your class.
#[tauri::command]
pub fn set_action_bar_setup(handle: AppHandle, app: State<'_, Arc<AppState>>, bar: u8, setup: BarSetup) -> Result<BarSetup, String> {
    let class = class(&app).ok_or("the meter doesn't know your class yet: use a skill in game first")?;
    if !(1..=BARS).contains(&bar) {
        return Err(format!("no bar {bar}"));
    }
    let setup = setup.sanitized();
    // The skills behind the effects picked, while the game's saying them (see `effect_skills`).
    let behind: Vec<(u32, u32)> = {
        let seen = app.engine.meter().effects_seen_on_you_by(app.engine.now(), EFFECTS_SEEN_US);
        setup.effects.iter().filter_map(|id| Some((family(*id), seen.iter().find(|s| family(s.effect) == family(*id))?.skill?))).collect()
    };
    let mut s = lock(&app.settings);
    s.effect_skills.extend(behind);
    s.bars.entry(class.to_string()).or_default().insert(bar, setup.clone());
    s.save(&app.config_dir);
    drop(s);
    changed(&handle, &app);
    Ok(setup)
}

/// A new bar for your class (see [`add_bar`]); its number.
#[tauri::command]
pub fn add_action_bar(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<u8, String> {
    let class = class(&app).ok_or("the meter doesn't know your class yet: use a skill in game first")?;
    let mut s = lock(&app.settings);
    let bar = add_bar(&mut s, class)?;
    s.save(&app.config_dir);
    let list = s.shown_widgets();
    drop(s);
    let _ = handle.emit("hud-widgets", list);
    changed(&handle, &app);
    Ok(bar)
}

/// Takes a bar away from your class (see [`remove_bar`]).
#[tauri::command]
pub fn remove_action_bar(handle: AppHandle, app: State<'_, Arc<AppState>>, bar: u8) -> Result<(), String> {
    let class = class(&app).ok_or("the meter doesn't know your class yet")?;
    let mut s = lock(&app.settings);
    let had_volume = remove_bar(&mut s, class, bar);
    s.save(&app.config_dir);
    let list = s.shown_widgets();
    drop(s);
    let _ = handle.emit("hud-widgets", list);
    if had_volume {
        let _ = handle.emit("sounds-changed", ());
    }
    changed(&handle, &app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_setup_stays_valid() {
        let s = BarSetup {
            tracks: "everything".into(),
            show: "sometimes".into(),
            skills: vec![18_010_340, GAP, 18_010_000, ROW, GAP, 18_020_000],
            effects: vec![5, GAP, 5, 7],
            style: BarStyle { look: "hexagons".into(), icon_size: 900, spacing: 99, opacity: 0, ready: "#A0FF10".into(), cooling: "purple-ish".into(), pulse: "forever".into(), ..BarStyle::default() },
            sounds: BarSounds { ready: "Air Horn.wav".into(), gained: "../settings.json".into(), ending: "beep.exe".into(), ended: "chime".into(), ending_s: 0, off: true },
            ..BarSetup::default()
        }
        .sanitized();
        // A sound: nothing, the chime, a built-in one, or a sound file's name as kept; anything
        // else is none.
        let built_in = BarSounds { ready: "builtin:sound-01".into(), gained: "builtin:no-such".into(), ..BarSounds::default() }.sanitized();
        assert_eq!((built_in.ready.as_str(), built_in.gained.as_str()), ("builtin:sound-01", "none"));
        assert_eq!((s.sounds.ready.as_str(), s.sounds.gained.as_str(), s.sounds.ended.as_str(), s.sounds.off), ("Air Horn.wav", "none", "chime", true));
        assert_eq!((s.sounds.ending.as_str(), s.sounds.ending_s), ("none", 1));
        assert_eq!((s.tracks.as_str(), s.show.as_str()), ("cooldowns", "always"));
        // Variants share a slot; gaps and rows stay, as many as put there.
        assert_eq!(s.skills, [18_010_000, GAP, ROW, GAP, 18_020_000]);
        assert_eq!(s.effects, [5, 7]);
        assert_eq!((s.style.look.as_str(), s.style.icon_size, s.style.spacing, s.style.opacity), ("icons", 96, 24, 10));
        assert_eq!((s.style.ready.as_str(), s.style.cooling.as_str()), ("#a0ff10", "red"));
        // How long a ready skill pulses: one of the choices, a moment unless chosen; a bar
        // saved before there was a choice pulses as it glowed.
        assert_eq!(s.style.pulse, "moment");
        assert_eq!(BarStyle { pulse: "always".into(), ..BarStyle::default() }.sanitized().pulse, "always");
        let before: BarStyle = serde_json::from_str(r#"{ "glow": false, "look": "bars" }"#).unwrap();
        assert_eq!((before.glow, before.pulse.as_str(), before.look.as_str()), (false, "moment", "bars"));
        let old: BarSetup = serde_json::from_str("{}").unwrap();
        assert_eq!(old, BarSetup::default());
    }

    #[test]
    fn the_sound_before_an_effect_ends_is_off_at_first_and_stays_in_its_limits() {
        // A bar saved before there was one: nothing plays, at 2 s once chosen, and its other
        // sounds stay.
        let old: BarSetup = serde_json::from_str(r#"{ "sounds": { "ready": "none", "gained": "chime", "ended": "builtin:sound-01", "off": false } }"#).unwrap();
        let old = old.sanitized().sounds;
        assert_eq!((old.ending.as_str(), old.ending_s), ("none", 2));
        assert_eq!((old.gained.as_str(), old.ended.as_str()), ("chime", "builtin:sound-01"));
        // Chosen, it's kept as any other sound is; anything that isn't one is none.
        for (choice, kept) in [("chime", "chime"), ("builtin:sound-06", "builtin:sound-06"), ("Air Horn.wav", "Air Horn.wav"), ("builtin:no-such", "none"), ("../settings.json", "none")] {
            assert_eq!(BarSounds { ending: choice.into(), ..BarSounds::default() }.sanitized().ending, kept, "{choice}");
        }
        // 1 to 30 seconds.
        for (seconds, kept) in [(0, 1), (1, 1), (5, 5), (30, 30), (31, 30), (900, 30)] {
            assert_eq!(BarSounds { ending_s: seconds, ..BarSounds::default() }.sanitized().ending_s, kept, "{seconds}");
        }
        // Written and read back, it's the same.
        let bar = BarSetup { sounds: BarSounds { ending: "chime".into(), ending_s: 7, ..BarSounds::default() }, ..BarSetup::default() };
        assert_eq!(serde_json::from_str::<BarSetup>(&serde_json::to_string(&bar).unwrap()).unwrap(), bar);
    }

    #[test]
    fn an_icons_shape_is_one_of_three() {
        // Each shape stays as chosen; anything else is the square with rounded corners.
        for shape in SHAPES {
            assert_eq!(BarStyle { shape: shape.into(), ..BarStyle::default() }.sanitized().shape, shape);
        }
        assert_eq!(BarStyle { shape: "hexagon".into(), ..BarStyle::default() }.sanitized().shape, "square");
        assert_eq!(BarStyle { shape: "Sharp".into(), ..BarStyle::default() }.sanitized().shape, "square");
        // A bar saved before sharp corners were a choice keeps its shape (none saved: the
        // square), and one saved sharp comes back sharp.
        for (saved, shape) in [(r#"{ "style": { "shape": "round" } }"#, "round"), (r#"{ "style": { "shape": "square" } }"#, "square"), (r#"{ "style": {} }"#, "square"), (r#"{ "style": { "shape": "sharp", "icon_size": 48 } }"#, "sharp")] {
            let bar: BarSetup = serde_json::from_str(saved).unwrap();
            assert_eq!(bar.sanitized().style.shape, shape, "{saved}");
        }
        // It's written as it's kept.
        let sharp = BarStyle { shape: "sharp".into(), ..BarStyle::default() };
        assert!(serde_json::to_string(&sharp).unwrap().contains(r#""shape":"sharp""#));
    }

    #[test]
    fn repeats_go_and_limits_hold() {
        assert_eq!(dedup(vec![30, 10, 30, 20, 10]), [30, 10, 20]);
        assert_eq!(dedup((10..60).collect()).len(), MAX_SKILLS);
        assert_eq!(dedup(vec![GAP; 40]).len(), MAX_MARKS);
    }

    #[test]
    fn the_one_bar_carries_over() {
        let look = BarLook { ready: "amber".into(), ..BarLook::default() };
        let old = BTreeMap::from([
            ("18".to_string(), ActionBarSetup { skills: vec![18_010_000, 18_020_000], buffs: vec![700], style: "round".into() }),
            ("12".to_string(), ActionBarSetup { skills: vec![], buffs: vec![800], style: "bars".into() }),
            ("14".to_string(), ActionBarSetup::default()),
        ]);
        let bars = carried_over(&old, &look);
        let chanter = &bars["18"];
        assert_eq!((chanter[&1].tracks.as_str(), chanter[&1].skills.len(), chanter[&1].style.shape.as_str(), chanter[&1].style.ready.as_str()), ("cooldowns", 2, "round", "amber"));
        assert_eq!((chanter[&2].tracks.as_str(), chanter[&2].effects.as_slice()), ("buffs", &[700][..]));
        assert_eq!((bars["12"][&1].tracks.as_str(), bars["12"][&1].style.look.as_str()), ("buffs", "bars"));
        assert!(!bars.contains_key("14"), "nothing to carry over");
    }

    #[test]
    fn what_shows() {
        let slot = |kind, id, running, missing| Slot { kind, id, running, missing, ..Slot::mark(GAP) };
        let ready = slot("skill", 18_010_000, false, false);
        let cooling = slot("skill", 18_020_000, true, false);
        let buff = slot("buff", 700, true, false);
        let gone = slot("buff", 701, false, true);
        // For the bar's sounds: a skill cooling (not one showing its buff), an effect on you.
        let watch = |s: &Slot| Watch::of(s).map(|w| (w.cooling, w.on));
        let cooling_for = Slot { remaining_ms: 4000, ..slot("skill", 18_020_000, true, false) };
        let buffed = Slot { remaining_ms: 4000, buff: true, ..slot("skill", 18_030_000, true, false) };
        assert_eq!((watch(&ready), watch(&cooling_for), watch(&buffed)), (Some((false, false)), Some((true, false)), Some((false, true))));
        assert_eq!((watch(&buff), watch(&gone), watch(&Slot::mark(GAP))), (Some((false, true)), Some((false, false)), None));
        // And an effect's time left, to hear it near its end: none for a skill cooling, one
        // that isn't on you, or one with no end to tell.
        let left = |s: &Slot| Watch::of(s).unwrap().left_ms;
        let timed = Slot { remaining_ms: 2500, duration_ms: 10_000, ..slot("buff", 700, true, false) };
        let endless = Slot { remaining_ms: 5_000_000, endless: true, ..slot("buff", 702, true, false) };
        assert_eq!((left(&timed), left(&buffed)), (Some(2500), Some(4000)));
        assert_eq!((left(&ready), left(&cooling_for), left(&gone), left(&endless)), (None, None, None, None));
        assert_eq!(left(&Slot { remaining_ms: 4000, buff: true, endless: true, ..slot("skill", 18_030_000, true, false) }), None);
        // It goes by the effect's family: two forms of one buff are one. A skill by itself.
        let kin = |id| Watch::of(&slot("buff", id, true, false)).unwrap().family;
        assert_eq!(kin(184_200_101), kin(184_200_201));
        assert_ne!(kin(184_200_101), kin(182_500_101));
        assert_eq!(Watch::of(&buffed).map(|w| (w.id, w.family)), Some((18_030_000, 18_030_000)));
        let shown = |show: &str| [&ready, &cooling, &buff, &gone].iter().filter(|s| s.shown(show)).map(|s| s.id).collect::<Vec<_>>();
        assert_eq!(shown("always"), [18_010_000, 18_020_000, 700, 701]);
        assert_eq!(shown("running"), [18_020_000, 700]);
        assert_eq!(shown("ready"), [18_010_000]);
        assert_eq!(shown("missing"), [18_010_000, 701]);
        assert!(Slot::mark(ROW).shown("running"), "rows and gaps stay");
    }

    /// Effect IDs from recordings of one Chanter on different days (October 2026).
    #[test]
    fn a_buff_is_the_same_buff_whatever_form_of_its_skill_gave_it() {
        // Guardian's Blessing, cast as 18420010 one day and 18420020 the next.
        assert_eq!(family(184_200_101), family(184_200_201));
        // Sprint Mantra and Undefeated Mantra across three builds.
        assert!([181_600_211, 181_600_311, 181_600_301].iter().all(|e| family(*e) == family(181_600_111)));
        assert_eq!(family(181_900_211), family(181_900_311));
        // Two effects of one skill stay two (Recuperation's), and so do two skills' and a
        // skill's first and second effect.
        assert_ne!(family(181_200_101), family(181_201_901));
        assert_ne!(family(184_200_101), family(182_500_101));
        assert_ne!(family(161_900_002), family(161_900_001));
        // The game's general ones (Stun, Root, Slow, Seal) are each their own.
        let general = [100_000_301, 100_000_201, 100_000_011, 100_000_801];
        assert_eq!(general.map(family), general);
        // Theostones' and items' are as they are.
        assert_eq!((family(12_011), family(80_001), family(20_100)), (12_011, 80_001, 20_100));
        // A bar's picks: the same buff picked again in another form is one pick, the first.
        let s = BarSetup { tracks: "buffs".into(), effects: vec![184_200_101, 181_200_101, 184_200_201, 181_201_901, 184_200_301], ..BarSetup::default() }.sanitized();
        assert_eq!(s.effects, [184_200_101, 181_200_101, 181_201_901]);
    }

    #[test]
    fn a_skills_buff_is_from_the_skill_itself_not_what_it_summons() {
        // Enhance: Spirit's Benediction, cast as 16190020: its own buff.
        assert!(own_buff(16_190_020, 16_190_000));
        // A charged skill's levels and a specialty's form are the skill too.
        assert!(own_buff(16_240_013, 16_240_000) && own_buff(15_060_123, 15_060_000) && own_buff(16_250_000, 16_250_000));
        // Summon: Ancient Spirit (16250000): what the spirit does (16257000) isn't its buff.
        assert!(!own_buff(16_257_000, 16_250_000));
        // Another skill's isn't either.
        assert!(!own_buff(16_190_020, 16_250_000));
    }

    #[test]
    fn a_buff_cast_again_fills_its_slot_again() {
        use meter_core::buffs::{EffectTracker, OPCODE_BUFF_ACTIVE, OPCODE_BUFF_APPLY};
        // A 15 s buff, cast again 9 s in (a still-active message that ends 9 s later).
        let mut apply = vec![0x9b, 0x46, 1, 0x13, 0x50];
        apply.extend(140_900_171u32.to_le_bytes());
        apply.extend(15_000u64.to_le_bytes());
        apply.extend(1_000_015_000u64.to_le_bytes());
        apply.extend([0x9b, 0x46, 1]);
        apply.extend(14_090_137u32.to_le_bytes());
        let mut active = apply.clone();
        active.remove(2);
        active[16..24].copy_from_slice(&1_000_024_000u64.to_le_bytes());
        let mut t = EffectTracker::default();
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply);
        let at = |t: &EffectTracker, now: u64| left_of(t.active_on(8987).next().unwrap(), now);
        assert_eq!(at(&t, 1_000_000), (15_000, 15_000));
        assert_eq!(at(&t, 9_000_000), (7_000, 15_000));
        t.feed(10_000_000, OPCODE_BUFF_ACTIVE, &active);
        // 15 s left of 15 s again, not 15 of the 24 since it was first cast, and not 6.
        assert_eq!(at(&t, 10_000_000), (15_000, 15_000));
        assert_eq!(at(&t, 20_000_000), (5_000, 15_000));
        assert_eq!(at(&t, 26_000_000), (0, 15_000));
    }

    #[test]
    fn widgets_by_bar() {
        assert_eq!(widget_of(1), "action-bar");
        assert_eq!(widget_of(4), "action-bar-4");
    }

    fn saved(bars: &[u8]) -> BTreeMap<u8, BarSetup> {
        bars.iter().map(|b| (*b, BarSetup::default())).collect()
    }

    #[test]
    fn a_new_bar_is_one_not_there_yet() {
        let shown = ["meter".to_string(), widget_of(1)];
        // Bar 1 is there with nothing saved for the class: the first press adds bar 2.
        assert_eq!(next_bar(None, &shown), Some(2));
        assert_eq!(next_bar(Some(&saved(&[])), &shown), Some(2));
        // Press after press, each adds the next, to as many as a class can have.
        let mut bars = saved(&[]);
        let mut added = Vec::new();
        while let Some(bar) = next_bar(Some(&bars), &shown) {
            assert!(bars.insert(bar, BarSetup::default()).is_none(), "bar {bar} was there");
            added.push(bar);
        }
        assert_eq!(added, [2, 3, 4, 5, 6]);
        assert_eq!(bars_of(Some(&bars), &shown).len(), usize::from(BARS));
        // Only some saved: the first that isn't there, bar 1 saved or not.
        assert_eq!(next_bar(Some(&saved(&[1])), &shown), Some(2));
        assert_eq!(next_bar(Some(&saved(&[2])), &shown), Some(3));
        assert_eq!(next_bar(Some(&saved(&[1, 3])), &shown), Some(2));
        // Saved by the first of two presses, before: as it was.
        assert_eq!(next_bar(Some(&saved(&[1, 2])), &shown), Some(3));
        assert_eq!(next_bar(Some(&saved(&[1, 2, 3, 4, 5, 6])), &shown), None);
    }

    #[test]
    fn bar_one_removed_can_be_added_again() {
        // Taken away, it's neither saved nor shown: the first bar not there is bar 1.
        let shown = [widget_of(2)];
        assert_eq!(bars_of(Some(&saved(&[2])), &shown), [2]);
        assert_eq!(next_bar(Some(&saved(&[2])), &shown), Some(1));
        assert_eq!(next_bar(Some(&saved(&[2, 3, 4, 5, 6])), &shown), Some(1));
        // Only hidden, it's still the class's.
        assert_eq!(next_bar(Some(&saved(&[1])), &[]), Some(2));
    }

    #[test]
    fn a_class_has_bar_one_before_its_saved() {
        // The settings panel lists bar 1 beside a first bar 2, to go back to.
        let shown = [widget_of(1), widget_of(2)];
        assert_eq!(bars_of(None, &shown), [1]);
        assert_eq!(bars_of(Some(&saved(&[2])), &shown), [1, 2]);
        assert_eq!(bars_of(Some(&saved(&[1, 2])), &shown), [1, 2]);
        // Another class's bar 2 on the overlay isn't this one's.
        assert_eq!(bars_of(Some(&saved(&[1])), &shown), [1]);
    }

    #[test]
    fn a_new_bar_isnt_another_classs_already_on_the_overlay() {
        // Bar 2 shows there, not set up for this class: a press that took it would add nothing.
        let shown = [widget_of(1), widget_of(2)];
        assert_eq!(next_bar(None, &shown), Some(3));
        assert_eq!(next_bar(Some(&saved(&[1])), &shown), Some(3));
        // Once every other one's there, those are the ones left, up to as many as there can be.
        let all: Vec<String> = (1..=BARS).map(widget_of).collect();
        assert_eq!(next_bar(None, &all), Some(2));
        assert_eq!(next_bar(Some(&saved(&[2, 3, 4, 6])), &all), Some(5));
        assert_eq!(next_bar(Some(&saved(&[2, 3, 4, 5, 6])), &all), None);
    }

    #[test]
    fn every_press_puts_one_more_bar_on_the_overlay() {
        let bars = |s: &crate::store::Settings| s.widgets.iter().filter(|w| w.starts_with("action-bar")).cloned().collect::<Vec<_>>();
        let mut s = crate::store::Settings::default();
        s.widgets = vec!["meter".into(), widget_of(1)];
        // The first press for a class with nothing saved: bar 2, saved and shown.
        assert_eq!(add_bar(&mut s, 7), Ok(2));
        assert_eq!(bars(&s), ["action-bar", "action-bar-2"]);
        assert_eq!(s.bars["7"].keys().copied().collect::<Vec<_>>(), [2]);
        // The next class's first: one more on the overlay, and the other's left alone.
        assert_eq!(add_bar(&mut s, 8), Ok(3));
        assert_eq!(bars(&s), ["action-bar", "action-bar-2", "action-bar-3"]);
        assert_eq!((s.bars["7"].len(), s.bars["8"].keys().copied().collect::<Vec<_>>()), (1, vec![3]));
        // To as many as a class can have, bar 1 among them; then it says so, and changes nothing.
        for n in 2..usize::from(BARS) {
            assert!(add_bar(&mut s, 8).is_ok(), "press {n}");
        }
        let full = (s.bars.clone(), s.widgets.clone());
        assert_eq!(add_bar(&mut s, 8), Err("a class can have 6 bars".into()));
        assert_eq!((s.bars, s.widgets), full);
    }

    #[test]
    fn a_bar_taken_away_takes_its_volume_along() {
        let mut s = crate::store::Settings::default();
        assert_eq!((add_bar(&mut s, 7), add_bar(&mut s, 7)), (Ok(1), Ok(2)));
        s.set_volume("action-bar", 40).unwrap();
        s.set_volume("action-bar-2", 60).unwrap();
        assert!(remove_bar(&mut s, 7, 2));
        assert_eq!((s.volume_of("action-bar"), s.volume_of("action-bar-2")), (40, 100));
        assert_eq!(s.bars["7"].keys().copied().collect::<Vec<_>>(), [1]);
        assert!(!s.widgets.contains(&widget_of(2)));
        // Added again, it sounds as any other; one with no volume of its own had none to take.
        assert_eq!((add_bar(&mut s, 7), s.volume_of("action-bar-2")), (Ok(2), 100));
        assert!(!remove_bar(&mut s, 7, 2));
    }
}

#[cfg(test)]
mod stack_tests {
    use super::*;
    use meter_core::buffs::{EffectSpan, NO_END_MS};

    const INSIGNIA: u32 = 130_000_011;
    const BLOODLUST: u32 = 130_000_021;
    const MARKER: u32 = 130_000_001;
    /// A made-up Assassin.
    const YOU: u64 = 9_001;

    fn span(instance: u64, effect: u32, duration_ms: u32, start_us: u64, renewed_us: u64) -> EffectSpan {
        EffectSpan { target: YOU, instance, effect, skill: Some(13_720_005), source: YOU, duration_ms, start_us, end_us: None, renewed_us }
    }

    #[test]
    fn insignia_is_its_own_family() {
        assert_ne!(family(INSIGNIA), family(BLOODLUST));
        assert_ne!(family(INSIGNIA), family(MARKER));
        assert_eq!(family(INSIGNIA), INSIGNIA);
        // Nor are Bloodlust and the endless marker kin of each other.
        assert_ne!(family(BLOODLUST), family(MARKER));
        assert_eq!((family(BLOODLUST), family(MARKER)), (BLOODLUST, MARKER));
        // Forms of one skill still are one family.
        assert_eq!(family(184_200_101), family(184_200_201));
        // A bar saved before (as v0.58.0 writes it) with Insignia and Bloodlust picked keeps
        // both now; Bloodlust was dropped as Insignia's kin.
        let saved: BarSetup = serde_json::from_str(r#"{ "tracks": "buffs", "effects": [130000011, 130000021] }"#).unwrap();
        assert_eq!(saved.sanitized().effects, [INSIGNIA, BLOODLUST]);
        // One with the marker picked too (in v0.58.0 the three were one family) loads, and
        // keeps it as the effect of its own it is.
        let saved: BarSetup = serde_json::from_str(r#"{ "tracks": "buffs", "effects": [130000011, 130000021, 130000001] }"#).unwrap();
        assert_eq!(saved.sanitized().effects, [INSIGNIA, BLOODLUST, MARKER]);
    }

    #[test]
    fn an_insignia_slot_counts_your_stacks_only() {
        let data = crate::gamedata::GameData::load(Vec::new(), None);
        // Three hits a second apart, each renewing the ones before to its end; Bloodlust
        // twice and the endless marker with them.
        let s = 1_000_000_000;
        let spans = [
            span(1, INSIGNIA, 17_000, s, s + 2_000_000),
            span(2, INSIGNIA, 16_000, s + 1_000_000, s + 2_000_000),
            span(3, INSIGNIA, 15_000, s + 2_000_000, s + 2_000_000),
            span(4, BLOODLUST, 7_000, s + 2_000_000, s + 2_000_000),
            span(5, BLOODLUST, 7_000, s + 2_000_000, s + 2_000_000),
            span(6, MARKER, NO_END_MS, s, s),
        ];
        let now = s + 5_000_000;
        let on: Vec<&EffectSpan> = spans.iter().filter(|x| family(x.effect) == family(INSIGNIA)).collect();
        assert_eq!(on.len(), 3);
        let slot = effect_slot(&data, "buff", INSIGNIA, &on, now, None, Some(YOU));
        assert_eq!((slot.stacks, slot.max_stacks, slot.endless, slot.running, slot.missing), (3, Some(5), false, true, false));
        // 12 s left of the 15 since the last hit.
        assert_eq!((slot.remaining_ms, slot.duration_ms), (12_000, 15_000));
        // Even handed them all (as a bar that groups by family did): still three.
        let all: Vec<&EffectSpan> = spans.iter().collect();
        assert_eq!(effect_slot(&data, "buff", INSIGNIA, &all, now, None, Some(YOU)).stacks, 3);
        // None on you: missing, with its most still said.
        let gone = effect_slot(&data, "buff", INSIGNIA, &[], now, None, Some(YOU));
        assert_eq!((gone.stacks, gone.max_stacks, gone.running, gone.missing), (0, Some(5), false, true));
        // For the bar's sounds: the same 12 s left while they're on, none once gone.
        assert_eq!(Watch::of(&slot).map(|w| (w.on, w.left_ms)), Some((true, Some(12_000))));
        assert_eq!(Watch::of(&gone).map(|w| (w.on, w.left_ms)), Some((false, None)));
        // The marker, endless, has none to tell.
        let marker = effect_slot(&data, "buff", MARKER, &[&spans[5]], now, None, Some(YOU));
        assert_eq!(Watch::of(&marker).map(|w| (w.on, w.left_ms)), Some((true, None)));
        // Run out: missing too.
        assert!(effect_slot(&data, "buff", INSIGNIA, &on, s + 17_000_000, None, Some(YOU)).missing);
        // Bloodlust is a buff as any other: two on, 4 s left, not the endless marker's
        // forever (picked as the bar picks it, by family).
        let blood: Vec<&EffectSpan> = spans.iter().filter(|x| family(x.effect) == family(BLOODLUST)).collect();
        let slot = effect_slot(&data, "buff", BLOODLUST, &blood, now, None, Some(YOU));
        assert_eq!((slot.stacks, slot.max_stacks, slot.remaining_ms, slot.endless), (2, None, 4_000, false));
        // And with none on, missing, the marker still on or not.
        let none: Vec<&EffectSpan> = spans.iter().filter(|x| x.effect != BLOODLUST).filter(|x| family(x.effect) == family(BLOODLUST)).collect();
        assert!(effect_slot(&data, "buff", BLOODLUST, &none, now, None, Some(YOU)).missing);
    }
}
