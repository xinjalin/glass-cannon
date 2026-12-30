//! The weekly Odyle checklist: each character's Odyle energy and its weekly sources, and
//! how much of each is left this week (`checklist.json`).
//!
//! From the game: the energy itself (ticket [`ODYLE_ENERGY`]) and the weekly buy of Odyle
//! Energy for Kina at the trade guild (shop counter [`ODYLE_PURCHASE`], 20 a week), each
//! read when the game sends them (the energy at login and as it changes, the counter at
//! login and when a shop opens). Ticked by hand: the two weekly conversions into Odyle
//! Energy (16 and 4 a week, as SkeeveAN's Aion DPS Meter lists them), which no meter has
//! found in the game's messages yet. Everything weekly starts again at the game's weekly
//! reset, Wednesday 07:00 UTC (16:00 in Korea).
//!
//! Today's part: the Duty Missions done today, ticked by hand (0 to 5) and cleared at the
//! daily reset, 07:00 UTC; and when the game last drew the character's Duty board, read
//! from the board itself ([`meter_core::duty`]). Nothing in the game's messages has been
//! shown to count the missions done, so the meter doesn't guess it. Guides agree the 5 a
//! day are shared by all of a server's characters, so the count shown is the server's:
//! each tick is kept on the character it was ticked on, and every character of the same
//! server (as its own spawn said) shows the sum. One whose server the meter hasn't seen
//! yet counts alone. Which day a tick is of goes by the game's clock: the PC's, corrected
//! by how far the server's is ahead once the meter has measured it (its pings).
//!
//! Characters are kept by name alone: this assumes your own characters have names of their
//! own. Two of the same name on different servers would share one entry (whose server
//! stays the one first seen, rather than going back and forth).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use meter_core::contents::{ODYLE_ENERGY, ODYLE_PURCHASE, ODYLE_PURCHASE_MAX};
use meter_core::duty::{last_daily_reset, DAY_MS, DUTY_MAX};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{lock, AppState};

const WEEK_MS: u64 = 7 * 24 * 3_600_000;
/// The first weekly reset after 1970: Wednesday 7 January, 07:00 UTC.
const FIRST_RESET_MS: u64 = 6 * 24 * 3_600_000 + 7 * 3_600_000;

/// The weekly sources ticked by hand: key, what it is, how many a week.
pub const MANUAL: [(&str, &str, u32); 2] = [
    ("convert16", "weekly conversion (16 a week)", 16),
    ("convert4", "weekly conversion (4 a week)", 4),
];

/// Today's sources ticked by hand: key, what it is, how many a day for all of a server's
/// characters together.
pub const DAILY: [(&str, &str, u32); 1] = [("duty", "Duty Missions", DUTY_MAX)];

/// The latest weekly reset at or before `now_ms`.
pub fn last_reset(now_ms: u64) -> u64 {
    if now_ms < FIRST_RESET_MS {
        return 0;
    }
    FIRST_RESET_MS + (now_ms - FIRST_RESET_MS) / WEEK_MS * WEEK_MS
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// `now_ms` on the game's clock: moved by how far the server's clock is ahead of the PC's,
/// when that's known (else the PC's).
fn on_server_clock(now_ms: u64, offset_ms: Option<i64>) -> u64 {
    now_ms.saturating_add_signed(offset_ms.unwrap_or(0))
}

/// Now on the game's clock, as far as the meter knows it (see [`on_server_clock`]).
fn server_now_ms(app: &AppState) -> u64 {
    let offset = app.engine.meter().enrage().offset_ms();
    on_server_clock(now_ms(), offset)
}

/// One character's week.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Week {
    /// Odyle energy as last sent: basic and charged, and when.
    #[serde(default)]
    pub energy: Option<(u32, u32)>,
    #[serde(default)]
    pub energy_ms: u64,
    /// The weekly Kina buy: how many bought, when that count resets (the game's), when read.
    #[serde(default)]
    pub bought: Option<u32>,
    #[serde(default)]
    pub bought_reset_ms: u64,
    #[serde(default)]
    pub bought_ms: u64,
    /// The sources ticked by hand ([`MANUAL`]'s keys), and the week they count for (its
    /// reset).
    #[serde(default)]
    pub manual: BTreeMap<String, u32>,
    #[serde(default)]
    pub manual_week_ms: u64,
    /// Today's sources ticked by hand ([`DAILY`]'s keys), and the day they count for (its
    /// reset).
    #[serde(default)]
    pub daily: BTreeMap<String, u32>,
    #[serde(default)]
    pub daily_day_ms: u64,
    /// The Duty board as last sent: when the game drew its offers, when it was read, and
    /// its first two numbers, kept raw until a recording shows what they mean.
    #[serde(default)]
    pub duty_refreshed_ms: u64,
    #[serde(default)]
    pub duty_seen_ms: u64,
    #[serde(default)]
    pub duty_head: Option<(u32, u32)>,
    /// The character's server, as its own spawn first said (today's counts are shared by a
    /// server's characters).
    #[serde(default)]
    pub server: Option<u16>,
    /// The one a character of this name was last seen on: where to look yours up.
    #[serde(default)]
    pub last_server: Option<u16>,
}

impl Week {
    /// How many of today's `key` were ticked on this character (none if last ticked on
    /// another day: before today's reset, or after it by a clock that was ahead).
    fn today(&self, key: &str, day: u64) -> u32 {
        if self.daily_day_ms == day {
            self.daily.get(key).copied().unwrap_or(0)
        } else {
            0
        }
    }
}

pub struct Checklist {
    path: PathBuf,
    /// Character name -> its week (by name alone: see the module's notes).
    by_character: BTreeMap<String, Week>,
}

impl Checklist {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("checklist.json");
        let by_character = crate::store::read_json(&path).unwrap_or_default();
        Self { path, by_character }
    }

    fn save(&self) {
        if let Ok(s) = serde_json::to_string_pretty(&self.by_character) {
            crate::store::write_atomic(&self.path, s);
        }
    }

    /// Takes what the game sent about Odyle energy (whose the meter says the tickets are,
    /// else `character`'s) and `character`'s weekly buy. `character`: you, when that's sure
    /// ([`crate::tickets::you`]); None keeps what doesn't say whose it is for no one.
    pub fn update(&mut self, character: Option<&str>, c: &meter_core::meter::Contents, now_ms: u64) {
        let odyle = c.tickets.iter().find(|t| t.id == ODYLE_ENERGY);
        let buy = c.shop.iter().find(|s| s.id == ODYLE_PURCHASE);
        let mut changed = false;
        if let (Some(t), Some(owner)) = (odyle, c.owner.as_deref().or(character)) {
            // A count the game leaves out is 0 (it does, once the energy is spent).
            let w = self.by_character.entry(owner.to_string()).or_default();
            w.energy = Some((t.left(), t.charged_left()));
            w.energy_ms = now_ms;
            changed = true;
        }
        if let (Some(s), Some(character)) = (buy, character) {
            let w = self.by_character.entry(character.to_string()).or_default();
            (w.bought, w.bought_reset_ms, w.bought_ms) = (Some(s.bought), s.reset_ms, now_ms);
            changed = true;
        }
        // The Duty board: whose the meter says it is (the character that spawned after it).
        for d in &c.duty {
            let Some(owner) = d.owner.as_deref().or(character) else { continue };
            let w = self.by_character.entry(owner.to_string()).or_default();
            (w.duty_refreshed_ms, w.duty_seen_ms, w.duty_head) = (d.board.refreshed_ms, now_ms, Some(d.board.head));
            changed = true;
        }
        if changed {
            self.save();
        }
    }

    /// Notes `character`'s server, as its own spawn said, the first time it's said: a
    /// character of the same name on another server shares the entry (see the module's
    /// notes), and moves only where that name was last seen.
    pub fn set_server(&mut self, character: &str, server: u16) {
        let w = self.by_character.entry(character.to_string()).or_default();
        if w.server.is_none() || w.last_server != Some(server) {
            w.server.get_or_insert(server);
            w.last_server = Some(server);
            self.save();
        }
    }

    /// The server a character named so was last seen on, if any was.
    pub fn server_of(&self, character: &str) -> Option<u16> {
        self.by_character.get(character).and_then(|w| w.last_server.or(w.server))
    }

    /// What the other characters of `character`'s server ticked of today's `key` (none
    /// while its server isn't known).
    fn others_today(&self, character: &str, key: &str, day: u64) -> u32 {
        let Some(server) = self.by_character.get(character).and_then(|w| w.server) else { return 0 };
        self.by_character.iter().filter(|(name, w)| name.as_str() != character && w.server == Some(server)).map(|(_, w)| w.today(key, day)).sum()
    }

    /// Counts a hand-ticked source up or down (0 to its weekly amount), for this week; one
    /// of today's for today, so that the server's characters together don't go past its
    /// daily amount.
    pub fn step(&mut self, character: &str, key: &str, delta: i32, now_ms: u64) -> Result<(), String> {
        if let Some((_, _, max)) = DAILY.iter().find(|(k, _, _)| *k == key) {
            let day = last_daily_reset(now_ms);
            let others = self.others_today(character, key, day);
            let w = self.by_character.entry(character.to_string()).or_default();
            if w.daily_day_ms != day {
                w.daily.clear();
                w.daily_day_ms = day;
            }
            let n = w.daily.entry(key.to_string()).or_insert(0);
            // Never more than the server has left; a count already past it (two characters
            // ticked before their server was known) only goes down.
            let cap = max.saturating_sub(others).max(*n);
            *n = (i64::from(*n) + i64::from(delta)).clamp(0, i64::from(cap)) as u32;
            self.save();
            return Ok(());
        }
        let (_, _, max) = MANUAL.iter().find(|(k, _, _)| *k == key).ok_or_else(|| format!("no source called {key}"))?;
        let w = self.by_character.entry(character.to_string()).or_default();
        let week = last_reset(now_ms);
        if w.manual_week_ms < week {
            w.manual.clear();
            w.manual_week_ms = week;
        }
        let n = w.manual.entry(key.to_string()).or_insert(0);
        *n = (i64::from(*n) + i64::from(delta)).clamp(0, i64::from(*max)) as u32;
        self.save();
        Ok(())
    }
}

/// A weekly source, as the window shows it.
#[derive(Debug, Serialize, PartialEq)]
pub struct Source {
    pub key: String,
    pub label: String,
    /// How many done this week (None: not known yet), of how many.
    pub done: Option<u32>,
    pub max: u32,
    /// Read from the game (else ticked by hand).
    pub auto: bool,
    /// When the game last said (ms since 1970).
    pub seen_ms: Option<u64>,
    /// Of today's `done` (the server's), how many were ticked on this character; None for
    /// the weekly ones.
    pub own: Option<u32>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct CharacterWeek {
    pub name: String,
    pub energy: Option<(u32, u32)>,
    pub energy_ms: Option<u64>,
    pub sources: Vec<Source>,
    /// Today's sources (ticked by hand).
    pub today: Vec<Source>,
    /// When the game last drew the Duty board's offers (a 07:00 UTC reset), and when the
    /// board was read; None until it has been.
    pub duty_refreshed_ms: Option<u64>,
    pub duty_seen_ms: Option<u64>,
    /// The character's server, once its own spawn has said it (today's counts are the
    /// server's); None: counted for this character alone.
    pub server: Option<u16>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct ChecklistView {
    /// The character you're playing, when known (shown first).
    pub you: Option<String>,
    pub characters: Vec<CharacterWeek>,
    /// When this week started and when the next reset is.
    pub week_ms: u64,
    pub next_reset_ms: u64,
    /// When today started (07:00 UTC) and when the next daily reset is.
    pub day_ms: u64,
    pub next_daily_reset_ms: u64,
    /// Whether the window shows today's part (settings).
    pub daily: bool,
}

pub fn view(c: &Checklist, you: Option<String>, now_ms: u64) -> ChecklistView {
    let week = last_reset(now_ms);
    let day = last_daily_reset(now_ms);
    let mut names: Vec<&String> = c.by_character.keys().collect();
    // You first, even before the game has sent anything about you.
    if let Some(me) = you.as_ref().filter(|me| !c.by_character.contains_key(*me)) {
        names.insert(0, me);
    }
    let empty = Week::default();
    let characters = names
        .into_iter()
        .map(|name| {
            let w = c.by_character.get(name).unwrap_or(&empty);
            // A count from before this week's reset is over: none bought yet this week.
            let bought = w.bought.map(|b| if w.bought_reset_ms <= now_ms { 0 } else { b });
            let mut sources = vec![Source {
                key: "buy".into(),
                label: "Kina buy at the trade guild".into(),
                done: bought,
                max: ODYLE_PURCHASE_MAX,
                auto: true,
                seen_ms: (w.bought_ms > 0).then_some(w.bought_ms),
                own: None,
            }];
            let this_week = w.manual_week_ms >= week;
            for (key, label, max) in MANUAL {
                sources.push(Source {
                    key: key.into(),
                    label: label.into(),
                    done: Some(if this_week { w.manual.get(key).copied().unwrap_or(0) } else { 0 }),
                    max,
                    auto: false,
                    seen_ms: None,
                    own: None,
                });
            }
            // A count from before today's reset is over: none done yet today. The day's
            // count is the server's: this character's ticks and its server's others'.
            let today = DAILY
                .iter()
                .map(|&(key, label, max)| {
                    let own = w.today(key, day);
                    Source {
                        key: key.into(),
                        label: label.into(),
                        done: Some((own + c.others_today(name, key, day)).min(max)),
                        max,
                        auto: false,
                        seen_ms: None,
                        own: Some(own),
                    }
                })
                .collect();
            CharacterWeek {
                name: name.clone(),
                energy: w.energy,
                energy_ms: (w.energy_ms > 0).then_some(w.energy_ms),
                sources,
                today,
                duty_refreshed_ms: (w.duty_seen_ms > 0).then_some(w.duty_refreshed_ms),
                duty_seen_ms: (w.duty_seen_ms > 0).then_some(w.duty_seen_ms),
                server: w.server,
            }
        })
        .collect::<Vec<_>>();
    let mut characters = characters;
    if let Some(me) = &you {
        characters.sort_by_key(|ch| &ch.name != me);
    }
    ChecklistView { you, characters, week_ms: week, next_reset_ms: week + WEEK_MS, day_ms: day, next_daily_reset_ms: day + DAY_MS, daily: true }
}

#[tauri::command]
pub fn checklist(app: State<'_, Arc<AppState>>) -> ChecklistView {
    let now = server_now_ms(&app);
    let you = lock(&app.profile).name.clone();
    let mut v = view(&lock(&app.checklist), you, now);
    v.daily = lock(&app.settings).checklist_daily;
    v
}

/// Ticks a hand-counted weekly source up (1) or down (-1) for a character.
#[tauri::command]
pub fn step_checklist(app: State<'_, Arc<AppState>>, character: String, key: String, delta: i32) -> Result<(), String> {
    let now = server_now_ms(&app);
    lock(&app.checklist).step(&character, &key, delta.clamp(-100, 100), now)
}

/// The checklist's part for today (Duty Missions), shown or not; the window reads it at
/// its next poll.
#[tauri::command]
pub fn set_checklist_daily(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.checklist_daily = on;
    s.save(&app.config_dir);
}

/// Called with what the meter read since its last snapshot.
pub fn take(app: &AppState, c: &meter_core::meter::Contents) {
    let me = crate::tickets::you(app);
    // Whose server: your own spawn says both name and server, so they're taken together,
    // as the faction artifacts take your server (the roster's, else the spawn's; a real
    // server's only), and none is saved while it isn't sure.
    let server = {
        let meter = app.engine.meter();
        let registry = meter.registry();
        registry.self_name().zip(crate::inspect::your_server_now(registry)).map(|(name, server)| (name.to_string(), server))
    };
    let mut checklist = lock(&app.checklist);
    checklist.update(me.as_deref(), c, now_ms());
    if let Some((name, server)) = server {
        checklist.set_server(&name, server);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use meter_core::contents::{ShopCounter, Ticket};

    const HOUR: u64 = 3_600_000;
    /// Wednesday 2026-10-28 07:00 UTC (a reset, from our capture).
    const RESET: u64 = 1_793_170_800_000;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("meter-checklist-{tag}-{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn the_week_starts_wednesday_at_seven_utc() {
        assert_eq!(last_reset(RESET), RESET);
        assert_eq!(last_reset(RESET - 1), RESET - WEEK_MS);
        assert_eq!(last_reset(RESET + 3 * 24 * HOUR), RESET);
    }

    #[test]
    fn a_characters_week() {
        let dir = temp_dir("week");
        let mut c = Checklist::load(&dir);
        let now = RESET - 24 * HOUR;
        let sent = meter_core::meter::Contents {
            tickets: vec![Ticket { id: ODYLE_ENERGY, count: Some(355), charged: Some(1345), time_ms: None, charged_time_ms: None }],
            shop: vec![ShopCounter { id: ODYLE_PURCHASE, bought: 12, reset_ms: RESET }, ShopCounter { id: 1169, bought: 3, reset_ms: RESET }],
            ..Default::default()
        };
        c.update(Some("Nene"), &sent, now);
        c.step("Nene", "convert16", 5, now).unwrap();
        c.step("Nene", "convert4", 9, now).unwrap();
        assert!(c.step("Nene", "nothing", 1, now).is_err());

        let v = view(&Checklist::load(&dir), Some("Nene".into()), now);
        let me = &v.characters[0];
        assert_eq!((me.name.as_str(), me.energy), ("Nene", Some((355, 1345))));
        let done: Vec<Option<u32>> = me.sources.iter().map(|s| s.done).collect();
        assert_eq!(done, [Some(12), Some(5), Some(4)], "the buy from the game; by hand, never past the week's amount");
        assert_eq!(v.next_reset_ms, RESET);

        // After the reset: a new week, nothing done yet.
        let v = view(&Checklist::load(&dir), Some("Nene".into()), RESET + HOUR);
        let done: Vec<Option<u32>> = v.characters[0].sources.iter().map(|s| s.done).collect();
        assert_eq!(done, [Some(0), Some(0), Some(0)]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn you_show_first_before_the_game_says_anything() {
        let dir = temp_dir("you");
        let mut c = Checklist::load(&dir);
        let sent = meter_core::meter::Contents { shop: vec![ShopCounter { id: ODYLE_PURCHASE, bought: 20, reset_ms: RESET }], ..Default::default() };
        c.update(Some("Alt"), &sent, RESET - HOUR);
        let v = view(&c, Some("Nene".into()), RESET - HOUR);
        let names: Vec<&str> = v.characters.iter().map(|ch| ch.name.as_str()).collect();
        assert_eq!(names, ["Nene", "Alt"]);
        assert_eq!(v.characters[0].sources[0].done, None, "not known yet");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn an_alts_energy_goes_to_the_alt_and_a_missing_count_is_zero() {
        let dir = temp_dir("owner");
        let mut c = Checklist::load(&dir);
        let odyle = |count: Option<u32>, charged: Option<u32>| Ticket { id: ODYLE_ENERGY, count, charged, time_ms: None, charged_time_ms: None };
        c.update(Some("Testchanter"), &meter_core::meter::Contents { tickets: vec![odyle(Some(80), Some(500))], ..Default::default() }, RESET - HOUR);
        // The alt's list, read while you were still the main: the meter says it's the alt's.
        let alt = meter_core::meter::Contents { tickets: vec![odyle(Some(840), Some(215))], owner: Some("Testgladiator".into()), ..Default::default() };
        c.update(Some("Testchanter"), &alt, RESET - HOUR);
        // The main spends its last 80: the update leaves the basic count out.
        let spent = meter_core::meter::Contents { tickets: vec![odyle(None, Some(500))], owner: Some("Testchanter".into()), ..Default::default() };
        c.update(Some("Testgladiator"), &spent, RESET - HOUR);
        let v = view(&c, None, RESET - HOUR);
        let energy: Vec<(&str, Option<(u32, u32)>)> = v.characters.iter().map(|ch| (ch.name.as_str(), ch.energy)).collect();
        assert_eq!(energy, [("Testchanter", Some((0, 500))), ("Testgladiator", Some((840, 215)))]);
        fs::remove_dir_all(dir).ok();
    }

    fn duty_done(c: &Checklist, who: &str, now: u64) -> Option<u32> {
        let v = view(c, Some(who.into()), now);
        v.characters.iter().find(|ch| ch.name == who).map(|ch| ch.today[0].done.unwrap())
    }

    #[test]
    fn duty_missions_count_for_the_day() {
        let dir = temp_dir("daily");
        let mut c = Checklist::load(&dir);
        // RESET is a daily reset too (07:00 UTC). Ticked at 06:59:59.999: yesterday's.
        c.step("Testchanter", "duty", 2, RESET - 1).unwrap();
        assert_eq!(duty_done(&c, "Testchanter", RESET - 1), Some(2));
        assert_eq!(duty_done(&c, "Testchanter", RESET), Some(0), "a count from before the reset is over at 07:00");
        // Ticked today, it stays all day, and never goes past 5 or under 0.
        c.step("Testchanter", "duty", 9, RESET + HOUR).unwrap();
        assert_eq!(duty_done(&Checklist::load(&dir), "Testchanter", RESET + 24 * HOUR - 1), Some(5));
        c.step("Testchanter", "duty", -1, RESET + 2 * HOUR).unwrap();
        assert_eq!(duty_done(&c, "Testchanter", RESET + 2 * HOUR), Some(4));
        c.step("Testchanter", "duty", -9, RESET + 2 * HOUR).unwrap();
        assert_eq!(duty_done(&c, "Testchanter", RESET + 2 * HOUR), Some(0));
        // The day's count is the day's alone: the week's hand counts carry on.
        c.step("Testchanter", "convert4", 3, RESET + 2 * HOUR).unwrap();
        c.step("Testchanter", "duty", 1, RESET + 25 * HOUR).unwrap();
        let v = view(&c, None, RESET + 25 * HOUR);
        assert_eq!((v.characters[0].sources[2].done, v.characters[0].today[0].done), (Some(3), Some(1)));
        assert_eq!((v.day_ms, v.next_daily_reset_ms), (RESET + 24 * HOUR, RESET + 48 * HOUR));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn duty_missions_are_the_servers_not_each_characters() {
        let dir = temp_dir("server");
        let mut c = Checklist::load(&dir);
        let now = RESET + HOUR;
        // Two characters on one server, one on another, one whose server isn't known yet.
        c.set_server("Testchanter", 2503);
        c.set_server("Testgladiator", 2503);
        c.set_server("Testcleric", 1203);
        assert_eq!((c.server_of("Testcleric"), c.server_of("Testranger")), (Some(1203), None));
        c.step("Testchanter", "duty", 3, now).unwrap();
        c.step("Testranger", "duty", 4, now).unwrap();
        let today = |c: &Checklist, who: &str| {
            let v = view(c, None, now);
            let ch = v.characters.iter().find(|ch| ch.name == who).unwrap();
            (ch.today[0].done, ch.today[0].own, ch.server)
        };
        assert_eq!(today(&c, "Testchanter"), (Some(3), Some(3), Some(2503)));
        assert_eq!(today(&c, "Testgladiator"), (Some(3), Some(0), Some(2503)), "the main's 3 are gone from the alt's 5 too");
        assert_eq!(today(&c, "Testcleric"), (Some(0), Some(0), Some(1203)), "another server's are its own");
        assert_eq!(today(&c, "Testranger"), (Some(4), Some(4), None), "a character whose server isn't known counts alone");
        // The alt can only tick what the server has left; taking one back is the alt's own.
        c.step("Testgladiator", "duty", 9, now).unwrap();
        assert_eq!(today(&Checklist::load(&dir), "Testgladiator"), (Some(5), Some(2), Some(2503)));
        assert_eq!(today(&c, "Testchanter"), (Some(5), Some(3), Some(2503)));
        c.step("Testchanter", "duty", 1, now).unwrap();
        assert_eq!(today(&c, "Testchanter"), (Some(5), Some(3), Some(2503)), "none left on the server");
        c.step("Testgladiator", "duty", -9, now).unwrap();
        assert_eq!(today(&c, "Testchanter"), (Some(3), Some(3), Some(2503)));
        // A count ticked before its server was known, on top of the server's: shown no
        // further than 5, and only going down until there's room again.
        c.set_server("Testranger", 2503);
        assert_eq!(today(&c, "Testranger"), (Some(5), Some(4), Some(2503)));
        c.step("Testranger", "duty", 1, now).unwrap();
        assert_eq!(today(&c, "Testranger").1, Some(4));
        c.step("Testranger", "duty", -1, now).unwrap();
        assert_eq!(today(&c, "Testranger").1, Some(3));
        // After the reset, the whole server starts again.
        assert_eq!(view(&c, None, RESET + 24 * HOUR).characters.iter().map(|ch| ch.today[0].done).collect::<Vec<_>>(), [Some(0); 4]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_day_goes_by_the_games_clock() {
        let dir = temp_dir("clock");
        let mut c = Checklist::load(&dir);
        // A PC 113 s slow: a mission done at 07:01:00 by the server, after its reset, is
        // ticked at 06:59:07 by the PC. By the game's clock it's today's...
        let slow = Some(113_000);
        let pc = |real: u64| real - 113_000;
        c.step("Testchanter", "duty", 1, on_server_clock(pc(RESET + 60_000), slow)).unwrap();
        // ... and still is once the PC's clock reaches 07:00 too.
        assert_eq!(duty_done(&c, "Testchanter", on_server_clock(pc(RESET + 113_000), slow)), Some(1));
        assert_eq!(view(&c, None, on_server_clock(pc(RESET + 60_000), slow)).day_ms, RESET);
        // With no ping back yet it's the PC's clock; a clock ahead never goes past 0.
        assert_eq!(on_server_clock(pc(RESET), None), RESET - 113_000);
        assert_eq!(on_server_clock(5, Some(-10)), 0);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn ticks_from_a_clock_a_day_ahead_are_over_when_it_comes_back() {
        let dir = temp_dir("ahead");
        let mut c = Checklist::load(&dir);
        // Ticked with the clock a day ahead: tomorrow's day.
        c.step("Testchanter", "duty", 3, RESET + 25 * HOUR).unwrap();
        // The clock put right: those aren't today's, and today's count starts from none.
        assert_eq!(duty_done(&c, "Testchanter", RESET + HOUR), Some(0));
        c.step("Testchanter", "duty", 1, RESET + HOUR).unwrap();
        assert_eq!(duty_done(&c, "Testchanter", RESET + HOUR), Some(1));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_characters_server_is_the_first_seen() {
        let dir = temp_dir("first-server");
        let mut c = Checklist::load(&dir);
        c.set_server("Testchanter", 2503);
        // One of the same name on another server shares the entry: it doesn't move it, but is
        // the one to look up by that name, and after them the first again.
        c.set_server("Testchanter", 1203);
        let kept = Checklist::load(&dir);
        assert_eq!((view(&kept, None, RESET).characters[0].server, kept.server_of("Testchanter")), (Some(2503), Some(1203)));
        c.set_server("Testchanter", 2503);
        assert_eq!(Checklist::load(&dir).server_of("Testchanter"), Some(2503));
        // (Kept by a version before this, there's only the first.)
        c.by_character.get_mut("Testchanter").unwrap().last_server = None;
        assert_eq!(c.server_of("Testchanter"), Some(2503));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_duty_board_goes_to_whose_it_is() {
        let dir = temp_dir("board");
        let mut c = Checklist::load(&dir);
        let board = |refreshed_ms| meter_core::duty::DutyBoard { head: (0, 0), missions: Vec::new(), refreshed_ms };
        let sent = meter_core::meter::Contents {
            duty: vec![meter_core::duty::OwnedBoard { owner: Some("Testgladiator".into()), board: board(RESET - 10 * 24 * HOUR), at_us: 0 }],
            ..Default::default()
        };
        // Read while the meter still knew you as the character before.
        c.update(Some("Testchanter"), &sent, RESET + HOUR);
        // One whose owner the meter couldn't name is yours.
        let unnamed = meter_core::meter::Contents {
            duty: vec![meter_core::duty::OwnedBoard { owner: None, board: board(RESET), at_us: 0 }],
            ..Default::default()
        };
        c.update(Some("Testchanter"), &unnamed, RESET + 2 * HOUR);
        let v = view(&Checklist::load(&dir), None, RESET + 3 * HOUR);
        let boards: Vec<(&str, Option<u64>, Option<u64>)> = v.characters.iter().map(|ch| (ch.name.as_str(), ch.duty_refreshed_ms, ch.duty_seen_ms)).collect();
        assert_eq!(
            boards,
            [("Testchanter", Some(RESET), Some(RESET + 2 * HOUR)), ("Testgladiator", Some(RESET - 10 * 24 * HOUR), Some(RESET + HOUR))]
        );
        // Nothing about the board counts a mission done.
        assert!(v.characters.iter().all(|ch| ch.today[0].done == Some(0)));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_checklist_saved_before_the_daily_part_still_loads() {
        let dir = temp_dir("old");
        // As v0.58.0 writes checklist.json.
        let old = r#"{
  "Testchanter": {
    "energy": [355, 1345],
    "energy_ms": 1793084400000,
    "bought": 12,
    "bought_reset_ms": 1793170800000,
    "bought_ms": 1793084400000,
    "manual": { "convert16": 5 },
    "manual_week_ms": 1792566000000
  }
}"#;
        fs::write(dir.join("checklist.json"), old).unwrap();
        let v = view(&Checklist::load(&dir), Some("Testchanter".into()), RESET - 24 * HOUR);
        let me = &v.characters[0];
        assert_eq!((me.energy, me.sources[0].done, me.sources[1].done), (Some((355, 1345)), Some(12), Some(5)));
        assert_eq!((me.today[0].done, me.duty_refreshed_ms, me.duty_seen_ms, me.server), (Some(0), None, None, None));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_daily_part_shows_unless_switched_off() {
        assert!(crate::store::Settings::default().checklist_daily);
        let old: crate::store::Settings = serde_json::from_str(r#"{ "faction_artifacts": false }"#).unwrap();
        assert!(old.checklist_daily, "settings saved before the switch show it");
        let off: crate::store::Settings = serde_json::from_str(r#"{ "checklist_daily": false }"#).unwrap();
        assert!(!off.checklist_daily);
        let saved = serde_json::to_value(&off).unwrap();
        assert_eq!(saved["checklist_daily"], false);
    }
}
