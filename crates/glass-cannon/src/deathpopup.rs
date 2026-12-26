//! The death popup (overlay → death popup): a card for each death of you or your party as
//! it happens, saying what killed them: the killer and its skill, their HP before the
//! killing blow, the last hits they took and the effects that were on them. Off until it's
//! turned on, like any widget; who it tells of, how long a card stays, how many hits it
//! lists, the effects and a sound are set beside it while arranging.
//!
//! The deaths are the meter's ([`meter_core::deathfeed`]); the widget asks for the ones
//! after the last it saw, through the overlay's batch, so a death is built into a card
//! once. Names are the game's, as everywhere on the overlay.

use std::ops::RangeInclusive;
use std::sync::Arc;

use meter_core::deathfeed::FeedDeath;
use meter_core::meter::DeathView;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::{lock, AppState};

/// Whose deaths: you and your party (your Force too), or only yours.
pub const WHO: [&str; 2] = ["party", "me"];
/// How long a card stays, in seconds.
pub const SECONDS: RangeInclusive<u16> = 3..=30;
/// How many of the last hits a card lists.
pub const HITS: RangeInclusive<u8> = 3..=8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DeathPopupLook {
    /// One of [`WHO`].
    pub who: String,
    /// See [`SECONDS`].
    pub seconds: u16,
    /// See [`HITS`].
    pub hits: u8,
    /// The effects on them as they died.
    pub effects: bool,
    /// A sound with each card (under the alert sound's own switch), and which: the chime
    /// (a low one), a built-in sound, or a sound file of yours.
    pub sound: bool,
    pub sound_choice: String,
}

impl Default for DeathPopupLook {
    fn default() -> Self {
        Self { who: WHO[0].into(), seconds: 8, hits: 5, effects: true, sound: false, sound_choice: crate::sounds::CHIME.into() }
    }
}

impl DeathPopupLook {
    pub fn sanitized(mut self) -> Self {
        if !WHO.contains(&self.who.as_str()) {
            self.who = WHO[0].into();
        }
        self.seconds = self.seconds.clamp(*SECONDS.start(), *SECONDS.end());
        self.hits = self.hits.clamp(*HITS.start(), *HITS.end());
        // (Its switch is what turns it off.)
        if self.sound_choice == crate::sounds::NONE || !crate::sounds::is_choice(&self.sound_choice) {
            self.sound_choice = crate::sounds::CHIME.into();
        }
        self
    }
}

/// A death as the widget shows it.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DeathCard {
    pub seq: u64,
    /// When, in ms by the capture's clock (deaths this close together share a card).
    pub at_ms: u64,
    /// It's yours.
    pub you: bool,
    /// A fight was on: else no hits were kept.
    pub in_fight: bool,
    /// Their last HP above 0 (see [`FeedDeath::hp_last`]).
    pub hp_last: Option<u64>,
    pub death: DeathView,
}

/// What the widget is given: the number to ask from next time, its look, and the new deaths.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DeathPopups {
    pub seq: u64,
    pub look: DeathPopupLook,
    pub cards: Vec<DeathCard>,
}

/// The deaths to show of those after the last one seen: whose the look wants, not older
/// than a card stays (the widget away a while, the overlay hidden), with the hits it lists
/// and the effects if they show.
fn cards(deaths: Vec<FeedDeath>, look: &DeathPopupLook, me: Option<u64>, now_us: u64) -> Vec<DeathCard> {
    deaths
        .into_iter()
        .filter(|f| look.who != "me" || Some(f.death.entity) == me)
        .filter(|f| now_us.saturating_sub(f.at_us) <= u64::from(look.seconds) * 1_000_000)
        .map(|f| {
            let mut death = f.death;
            let keep = usize::from(look.hits);
            if death.hits.len() > keep {
                death.hits.drain(..death.hits.len() - keep);
            }
            if !look.effects {
                death.effects.clear();
            }
            // Its timeline is for the analysis: a card doesn't draw it, and the bosses' casts
            // of a minute, for each of a party that wiped, were a hundred kilobytes.
            death.casts.clear();
            death.hp.clear();
            death.shield.clear();
            DeathCard { seq: f.seq, at_ms: f.at_us / 1000, you: Some(death.entity) == me, in_fight: f.in_fight, hp_last: f.hp_last, death }
        })
        .collect()
}

/// The deaths after the one numbered `after`; none at all when not given (the widget just
/// opened: it starts from now, so old deaths don't come up again), only the number.
#[tauri::command]
pub fn death_popup(app: State<'_, Arc<AppState>>, after: Option<u64>) -> DeathPopups {
    let look = lock(&app.settings).death_popup.clone();
    let now = app.engine.now();
    let meter = app.engine.meter();
    let Some(after) = after else {
        return DeathPopups { seq: meter.deaths_after(u64::MAX).0, look, cards: Vec::new() };
    };
    let (seq, mut deaths) = meter.deaths_after(after);
    // A meter started over counts from 1 again: what it has is new.
    if seq < after {
        deaths = meter.deaths_after(0).1;
    }
    let me = meter.self_entity();
    drop(meter);
    let mut cards = cards(deaths, &look, me, now);
    let data = lock(&app.data);
    for c in &mut cards {
        data.annotate_death(&mut c.death);
    }
    DeathPopups { seq, look, cards }
}

#[tauri::command]
pub fn death_popup_look(app: State<'_, Arc<AppState>>) -> DeathPopupLook {
    lock(&app.settings).death_popup.clone()
}

/// The widget's look (its settings beside it); a sound file that isn't there plays the chime.
#[tauri::command]
pub fn set_death_popup_look(handle: AppHandle, app: State<'_, Arc<AppState>>, look: DeathPopupLook) -> DeathPopupLook {
    let mut look = look.sanitized();
    if !crate::sounds::is_sound(&app.config_dir, &look.sound_choice) {
        look.sound_choice = crate::sounds::CHIME.into();
    }
    let mut s = lock(&app.settings);
    s.death_popup = look;
    let out = s.death_popup.clone();
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("death-popup-look", out.clone());
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::meter::RecapHit;

    const S: u64 = 1_000_000;
    const ME: u64 = 3199;
    const MEMBER: u64 = 15772;

    fn feed(seq: u64, entity: u64, at_us: u64, hits: usize) -> FeedDeath {
        let hit = |i: usize| RecapHit { reflected: false, before_s: i as f64, skill: 100_015, skill_name: None, from: "Mob".into(), from_type: None, amount: 1000 + i as u64, dot: false, hp: None, kill: false };
        let effect = meter_core::deathfeed::DeathEffect { effect: 16_043_701, skill: None, stacks: 1, from_mob: true, left_ms: None, age_ms: 2500, name: None, icon_key: None };
        let death = DeathView { entity, name: "Testchanter".into(), skill: 100_015, hits: (0..hits).rev().map(hit).collect(), effects: vec![effect], ..DeathView::default() };
        FeedDeath { seq, at_us, in_fight: true, hp_last: Some(900), death }
    }

    #[test]
    fn cards_follow_the_look() {
        let deaths = || vec![feed(1, MEMBER, 10 * S, 12), feed(2, ME, 11 * S, 2), feed(3, MEMBER, 2 * S, 1)];
        let look = DeathPopupLook::default();
        // The party's, but the one older than a card stays; the last five hits, the newest kept.
        let got = cards(deaths(), &look, Some(ME), 12 * S);
        assert_eq!(got.iter().map(|c| (c.seq, c.you, c.death.hits.len())).collect::<Vec<_>>(), [(1, false, 5), (2, true, 2)]);
        assert_eq!(got[0].death.hits.last().map(|h| h.amount), Some(1000));
        assert_eq!((got[0].at_ms, got[0].death.effects.len()), (10_000, 1));
        // Only yours, with no effects.
        let look = DeathPopupLook { who: "me".into(), effects: false, ..look };
        let got = cards(deaths(), &look, Some(ME), 12 * S);
        assert_eq!(got.iter().map(|c| (c.seq, c.death.effects.len())).collect::<Vec<_>>(), [(2, 0)]);
        // Yours unknown: none of them is.
        assert!(cards(deaths(), &look, None, 12 * S).is_empty());
    }

    #[test]
    fn the_look_starts_off_quiet_and_stays_valid() {
        // Settings saved by v0.58.0 have none: as at first.
        let s: crate::store::Settings = serde_json::from_str("{}").unwrap();
        assert_eq!(s.death_popup, DeathPopupLook::default());
        assert_eq!((s.death_popup.who.as_str(), s.death_popup.seconds, s.death_popup.hits, s.death_popup.effects, s.death_popup.sound), ("party", 8, 5, true, false));
        assert!(!s.widgets.contains(&"death-popup".to_string()), "off until turned on");
        // Half a look: the rest as at first.
        let l: DeathPopupLook = serde_json::from_str(r#"{ "who": "me", "seconds": 20 }"#).unwrap();
        assert_eq!(l, DeathPopupLook { who: "me".into(), seconds: 20, ..DeathPopupLook::default() });
        // Settings from before it had a sound to choose: on or off as it was, with its chime.
        let l: DeathPopupLook = serde_json::from_str(r#"{ "who": "party", "seconds": 8, "hits": 5, "effects": true, "sound": true }"#).unwrap();
        assert_eq!(l.clone().sanitized(), DeathPopupLook { sound: true, ..DeathPopupLook::default() });
        assert_eq!(l.sound_choice, "chime");
        let l = DeathPopupLook { who: "everyone".into(), seconds: 300, hits: 0, effects: false, sound: true, sound_choice: "../evil.wav".into() }.sanitized();
        assert_eq!(l, DeathPopupLook { who: "party".into(), seconds: 30, hits: 3, effects: false, sound: true, sound_choice: "chime".into() });
        // A built-in sound or a file of yours stays; nothing isn't one of its choices.
        for (choice, kept) in [("builtin:sound-08", "builtin:sound-08"), ("Air Horn.wav", "Air Horn.wav"), ("none", "chime"), ("builtin:no-such", "chime")] {
            assert_eq!(DeathPopupLook { sound_choice: choice.into(), ..DeathPopupLook::default() }.sanitized().sound_choice, kept);
        }
        assert!(crate::widgets::WIDGETS.contains(&"death-popup"));
    }
}
