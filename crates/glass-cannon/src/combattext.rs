//! The scrolling combat text (overlay → combat text): what you deal, what you take, the
//! healing you get and the healing you give, each number scrolling past as it happens, in
//! an area of its own that's
//! placed and sized like any widget and set up from a panel beside it while you arrange
//! the overlay. After the scrolling battle text addons of other games: separate areas, an
//! arc or a straight line or a list, crits that pop, quick hits of one skill merged into
//! one number, small numbers left out. Or one spot instead: the newest number in one place,
//! with your DPS under it if you like.
//!
//! The events are the meter's ([`meter_core::combattext`]); here are each area's settings,
//! and the events with their skills' names and icons for the widgets, which ask for what
//! has come since the last one they saw.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::ops::RangeInclusive;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use meter_core::combattext::{Kind, TextEvent};

use crate::{lock, AppState};

/// The areas: the damage you deal, the damage you take, the healing you get, and the
/// healing you give others.
pub const AREAS: [&str; 4] = ["dealt", "taken", "healed", "heals"];
/// How a number moves: along an arc, in a straight line, not at all (a list), or in one
/// spot, where the newest takes the place of the one before it (see [`SPOT_HITS`]).
pub const MOTIONS: [&str; 4] = ["arc", "straight", "static", "spot"];
/// How the numbers are drawn: as they always were, or a face with an outline, a gradient
/// or a glow of its own.
pub const STYLES: [&str; 8] = ["plain", "outline", "ember", "heavy", "slab", "serif", "console", "neon"];
/// How a number appears in one spot.
pub const POPS: [&str; 9] = ["punch", "rise", "drop", "slam", "slide", "flip", "shake", "fade", "none"];
/// In one spot: how many numbers show at once, the newest and those before it.
pub const SPOT_HITS: RangeInclusive<u16> = 1..=5;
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
        }
    }

    pub fn update(&mut self, c: AreaChange) {
        pick(&MOTIONS, c.motion, &mut self.motion);
        pick(&DIRECTIONS, c.direction, &mut self.direction);
        pick(&SIDES, c.side, &mut self.side);
        pick(&ALIGNS, c.align, &mut self.align);
        pick(&CRIT_PLACES, c.crits, &mut self.crits);
        pick(&BUSY, c.busy, &mut self.busy);
        pick(&STYLES, c.style, &mut self.style);
        pick(&POPS, c.pop, &mut self.pop);
        for (range, v, now) in [
            (&SIZES, c.size, &mut self.size),
            (&SPEEDS, c.speed, &mut self.speed),
            (&OPACITIES, c.opacity, &mut self.opacity),
            (&CRIT_GAPS, c.crit_gap, &mut self.crit_gap),
            (&SPOT_HITS, c.spot_hits, &mut self.spot_hits),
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
        for (v, now) in [(c.colour, &mut self.colour), (c.crit_colour, &mut self.crit_colour)] {
            match v {
                Some(colour) if colour.is_empty() => *now = None,
                Some(colour) if is_hex_colour(&colour) => *now = Some(colour.to_ascii_lowercase()),
                _ => {}
            }
        }
    }

    /// Repairs values from a hand-edited settings file (or someone's setup).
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
        for (range, now, d) in [
            (&SIZES, &mut self.size, fixed.size),
            (&SPEEDS, &mut self.speed, fixed.speed),
            (&OPACITIES, &mut self.opacity, fixed.opacity),
            (&CRIT_GAPS, &mut self.crit_gap, fixed.crit_gap),
            (&SPOT_HITS, &mut self.spot_hits, fixed.spot_hits),
        ] {
            if !range.contains(now) {
                *now = d;
            }
        }
        self.minimum = self.minimum.min(MINIMUM_MOST);
        self.colour = self.colour.filter(|c| is_hex_colour(c)).map(|c| c.to_ascii_lowercase());
        self.crit_colour = self.crit_colour.filter(|c| is_hex_colour(c)).map(|c| c.to_ascii_lowercase());
        self
    }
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

/// Changes an area's settings; saved, and sent to its widget.
#[tauri::command]
pub fn set_combat_text(handle: AppHandle, app: State<'_, Arc<AppState>>, area: String, change: AreaChange) -> Result<AreaView, String> {
    known(&area)?;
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

    #[test]
    fn each_area_starts_its_own_way() {
        let (dealt, taken, healed, heals) = (AreaSetup::of("dealt"), AreaSetup::of("taken"), AreaSetup::of("healed"), AreaSetup::of("heals"));
        assert_eq!((dealt.motion.as_str(), dealt.direction.as_str(), dealt.side.as_str(), dealt.name), ("arc", "up", "right", false));
        assert_eq!((taken.motion.as_str(), taken.direction.as_str(), taken.side.as_str(), taken.name), ("arc", "down", "left", true));
        assert_eq!((healed.motion.as_str(), healed.direction.as_str(), healed.who), ("straight", "up", false));
        assert_eq!((heals.motion.as_str(), heals.side.as_str(), heals.who), ("arc", "left", true));
        assert_eq!([dealt.minimum, taken.minimum, healed.minimum, heals.minimum], [0, 0, 100, 100]);
        assert_eq!(AreaSetup::default(), dealt);
        // Each area is a widget of the overlay ("dealt" the plain one, as its page has it).
        for area in AREAS {
            let widget = if area == "dealt" { "combat-text".to_string() } else { format!("combat-text-{area}") };
            assert!(crate::widgets::WIDGETS.contains(&widget.as_str()), "{widget}");
        }
        assert_eq!([Kind::Dealt, Kind::Taken, Kind::Healed, Kind::Heal].map(area_of), AREAS);
        // The numbers' look and the one spot's settings: the same in every area, and as the
        // numbers always were.
        for a in [dealt, taken, healed, heals] {
            assert_eq!((a.style.as_str(), a.tags, a.spot_hits, a.pop.as_str(), a.dps), ("plain", false, 1, "punch", false));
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
        assert_eq!((a.style.as_str(), a.pop.as_str(), a.motion.as_str()), ("neon", "none", "spot"));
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
    }

    #[test]
    fn a_setup_from_before_the_styles_looks_as_it_did() {
        // Each area as an older version saved it: everything but the new settings.
        let new = ["style", "tags", "spot_hits", "pop", "dps"];
        for area in AREAS {
            let was = AreaSetup { size: 140, ..AreaSetup::of(area) };
            let mut saved = serde_json::to_value(&was).unwrap();
            for key in new {
                assert!(saved.as_object_mut().unwrap().remove(key).is_some(), "{key}");
            }
            let read: AreaSetup = serde_json::from_value(saved).unwrap();
            assert_eq!(read.sanitized(area), was);
        }
        // And as the widget and the panel are given it.
        let view = serde_json::to_value(AreaView { area: "taken".into(), setup: AreaSetup::of("taken") }).unwrap();
        assert_eq!(new.map(|key| view[key].clone()), [serde_json::json!("plain"), false.into(), 1.into(), "punch".into(), false.into()]);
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
