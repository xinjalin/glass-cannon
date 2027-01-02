//! Small files the app keeps in its settings folder (%APPDATA%\io.github.xinjalin.glass-cannon):
//!
//! - `settings.json`  settings choices (record fights, show everyone)
//! - `profile.json`   your character's last-seen name and class
//! - `history.jsonl`  finished fights, one per line (newest last)
//! - `players.json`   names of players seen this login, for when the meter restarts
//! - `updates.json`   whether GitHub is asked for newer releases (update.rs)

use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use flate2::{read::GzDecoder, write::GzEncoder, Compression};

use meter_core::meter::{Analysis, EncounterView, FightEnd, Scope, Snapshot};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

/// The newest fights kept whole in the history, boss fights and the rest each: with every
/// player's skills, as the meter showed them. Older ones are kept slim (see
/// [`Fight::slim`]).
const HISTORY_LIMIT: usize = 200;
/// How many fights the history can keep, boss fights and the rest each (settings →
/// general → history keeps): the first is the 400 it kept before this was a setting,
/// and 0 is every fight, with no limit (see [`limit_of`]).
pub const HISTORY_KEEPS: [usize; 5] = [200, 1000, 2500, 5000, 0];

/// The setting as a count to keep: 0 (everything) is no limit at all.
fn limit_of(keep: usize) -> usize {
    if keep == 0 {
        usize::MAX
    } else {
        keep
    }
}
/// How many fights the history window asks for at a time.
pub const HISTORY_PAGE: usize = 400;

/// Which of `items` (oldest first) fall outside the newest `limit` boss fights and the
/// newest `limit` other fights, so a run of short fights can't push the boss fights out.
fn beyond_limit<T>(items: &[T], limit: usize, boss: impl Fn(&T) -> bool) -> Vec<bool> {
    let (mut bosses, mut others) = (0, 0);
    let mut drop: Vec<bool> = items
        .iter()
        .rev()
        .map(|i| {
            let seen = if boss(i) { &mut bosses } else { &mut others };
            *seen += 1;
            *seen > limit
        })
        .collect();
    drop.reverse();
    drop
}

/// `path` with `.suffix` after its whole name (`bests.json` -> `bests.json.bad`).
pub(crate) fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".");
    name.push(suffix);
    path.with_file_name(name)
}

/// Writes a file whole or not at all: to a temporary file beside it, then renamed over
/// it. A crash (or the PC losing power) in the middle leaves the file as it was, rather
/// than cut short.
pub(crate) fn write_atomic(path: &Path, bytes: impl AsRef<[u8]>) {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let tmp = with_suffix(path, "tmp");
    if fs::write(&tmp, bytes).is_ok() {
        let _ = fs::rename(&tmp, path);
    }
}

/// Whether this is an address [`open_in_browser`] takes: https, and nothing in it that could
/// be read as more than one argument.
fn web_address(url: &str) -> bool {
    url.strip_prefix("https://").is_some_and(|rest| !rest.is_empty())
        && url.bytes().all(|b| b.is_ascii_graphic() && b != b'"')
}

/// Opens a web address in your browser: one the app made or checked itself. Not through
/// `explorer`, which opens a folder window when the address has a query (`?server=1301`);
/// Windows' own handler for addresses takes the whole of it.
pub(crate) fn open_in_browser(url: &str) -> Result<(), String> {
    if !web_address(url) {
        return Err("that isn't a web address".into());
    }
    std::process::Command::new("rundll32").arg("url.dll,FileProtocolHandler").arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Reads a JSON file. One that's there but can't be read (damaged, or from a version this
/// one doesn't understand) is set aside as `<name>.bad`, so that starting over with
/// nothing doesn't write over it.
pub(crate) fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let bytes = fs::read(path).ok()?;
    match serde_json::from_slice(&bytes) {
        Ok(value) => Some(value),
        Err(_) => {
            set_aside(path);
            None
        }
    }
}

fn set_aside(path: &Path) {
    let _ = fs::rename(path, with_suffix(path, "bad"));
}

fn load<T: DeserializeOwned + Default>(path: &Path) -> T {
    read_json(path).unwrap_or_default()
}

fn save<T: Serialize>(path: &Path, value: &T) {
    if let Ok(json) = serde_json::to_vec_pretty(value) {
        write_atomic(path, json);
    }
}

/// A `.jsonl` log read back: what could be read, and how many lines there were.
fn read_lines<T: DeserializeOwned>(path: &Path) -> (Vec<T>, usize) {
    let text = fs::read_to_string(path).unwrap_or_default();
    let lines = text.lines().filter(|l| !l.trim().is_empty());
    (lines.clone().filter_map(|l| serde_json::from_str(l).ok()).collect(), lines.count())
}

/// Rewrites a `.jsonl` log with just `items`, whole or not at all. The logs are added to
/// a line at a time and only trimmed in memory, so without this they'd grow for ever (and
/// all of it be read at every start). With `keep_old`, the file as it was is kept beside
/// it as `<name>.bak` first: it had lines this version couldn't read.
fn rewrite_lines<'a, T: Serialize + 'a>(path: &Path, items: impl IntoIterator<Item = &'a T>, keep_old: bool) {
    if keep_old {
        let _ = fs::copy(path, with_suffix(path, "bak"));
    }
    let text: String = items.into_iter().filter_map(|i| serde_json::to_string(i).ok()).map(|l| l + "\n").collect();
    write_atomic(path, text);
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    /// Also save each session's packets to `captures/`.
    #[serde(default)]
    pub record: bool,
    /// Whose damage counts when chosen by hand: yours ("mine"), your party's, or
    /// everyone's nearby. Only used with `manual_scope`.
    #[serde(default)]
    pub scope: Scope,
    /// The scope was chosen by hand. Otherwise it follows your party: your party's fight
    /// while you're in one, yours on your own.
    #[serde(default)]
    pub manual_scope: bool,
    /// Older settings files: `true` becomes `scope: "everyone"`.
    #[serde(default, skip_serializing)]
    everyone: bool,
    #[serde(default)]
    pub appearance: Appearance,
    /// The font has been looked at once for the change of the default ([`FORMER_FONT`] is
    /// the app's own now, any other stays): from then on Calibri Light is one you picked.
    #[serde(default)]
    pub font_moved: bool,
    /// How often the overlay redraws, in milliseconds: one of [`REFRESH_RATES`]
    /// ([`REALTIME`]: as soon as new data arrives).
    #[serde(default)]
    pub refresh_ms: u32,
    /// What the meter's rows show.
    #[serde(default)]
    pub meter_view: MeterView,
    /// The overlay's widgets that show (see [`crate::widgets::WIDGETS`]), but for the system
    /// widgets: with those too, [`Settings::shown_widgets`].
    #[serde(default = "default_widgets")]
    pub widgets: Vec<String>,
    /// The system widgets turned off ([`crate::widgets::SYSTEM_WIDGETS`]). They're on for
    /// everyone until then, so that one a later version adds shows for whoever had settings
    /// before it; and they aren't in `widgets`, so a shared setup neither has nor changes them.
    #[serde(default)]
    pub system_widgets_off: std::collections::BTreeSet<String>,
    /// Older settings files: the side windows left open, which are widgets now.
    #[serde(default, skip_serializing)]
    panels: Option<Vec<String>>,
    /// Whose event schedule the timers follow: one of [`TIMER_REGIONS`].
    #[serde(default = "default_timer_region")]
    pub timer_region: String,
    /// Events (their timer IDs) and field bosses ("boss:<id>") to be told about before
    /// they start, and how many minutes before.
    #[serde(default)]
    pub alerts: Vec<String>,
    #[serde(default = "default_alert_lead")]
    pub alert_lead_min: u32,
    /// Events and field bosses you starred in the world timers, and whether only those show.
    #[serde(default)]
    pub timer_favourites: Vec<String>,
    #[serde(default)]
    pub timer_favourites_only: bool,
    /// The overlay's fight widgets fade away this many seconds after combat ends (0: they
    /// don't), and come back in the next fight (the meter under the mouse too).
    #[serde(default)]
    pub hide_after_s: u32,
    /// The meter's own fade: seconds after combat (0: never); None, as the other widgets.
    #[serde(default)]
    pub meter_hide_after_s: Option<u32>,
    /// The boss's HP and enrage timer under the target's name.
    #[serde(default = "default_true")]
    pub boss_hp: bool,
    /// Under that, what the boss is casting, else when it casts again after a stagger, or
    /// what it cast next in an earlier fight.
    #[serde(default = "default_true")]
    pub boss_casts: bool,
    /// A notice for each pet soul from a kill, with the pet's progress.
    #[serde(default = "default_true")]
    pub pet_souls: bool,
    /// The overlay is on (the launcher starts and stops it): it shows over the game
    /// whenever the game is in front.
    #[serde(default = "default_true")]
    pub overlay_on: bool,
    /// Boss skills you marked: true always warns, false never (the rest go by how
    /// dangerous they look).
    #[serde(default)]
    pub boss_skill_alerts: BTreeMap<u32, bool>,
    /// The same for the boss timers (a cast counting down before it comes): true always
    /// shows, false never; the rest go by the warnings'.
    #[serde(default)]
    pub boss_skill_timers: BTreeMap<u32, bool>,
    /// A boss cast's own sound for its warning, in place of the boss warnings': "chime", a
    /// built-in one, or a file in the `sounds` folder beside the settings (the boss casts
    /// window puts them there).
    #[serde(default)]
    pub boss_skill_sounds: BTreeMap<u32, String>,
    /// What each alert plays (`sounds::ALERTS`): "none", a built-in sound ("builtin:…"), or
    /// one of your sound files; one not here plays its chime.
    #[serde(default)]
    pub sounds: BTreeMap<String, String>,
    /// The main volume: how loud everything that sounds is, in percent.
    #[serde(default = "default_volume")]
    pub sound_volume: u16,
    /// How loud each widget's sounds are, and the companion's (`sounds::volume_ids`), in percent
    /// of the main volume: 0 plays nothing, and one not here is at 100 (see
    /// [`Settings::volume_of`]). Yours: not in a shared setup. A value that can't be read is
    /// left out, not the whole file.
    #[serde(default, deserialize_with = "volumes_read")]
    pub sound_volumes: BTreeMap<String, u16>,
    /// The widgets whose own sounds are turned off (`sounds::SOUND_WIDGETS`), with the
    /// alert sound itself on.
    #[serde(default)]
    pub sounds_off: std::collections::BTreeSet<String>,
    /// Dungeon bosses' mechanics in the boss warnings (`gamedata/boss-mechanics.json`).
    #[serde(default = "default_true")]
    pub boss_mechanics: bool,
    /// How the boss timers widget looks, and whether it shows marks learnt from your own
    /// fights.
    #[serde(default, deserialize_with = "boss_timers_read")]
    pub boss_timers: BossTimers,
    /// How the party cooldowns widget looks, and what it shows.
    #[serde(default)]
    pub party_cooldowns_look: crate::widgets::PartyCooldownsLook,
    /// Older settings files, and setups shared from them: it was grouped by class, or not
    /// (see [`Settings::adopt_party_cooldowns_by_class`]).
    #[serde(default, skip_serializing)]
    party_cooldowns_by_class: Option<bool>,
    /// The black market window opens by itself when the merchant is opened in game.
    #[serde(default = "default_true")]
    pub black_market_auto: bool,
    /// Characters can be looked up in the official character index (the inspect window,
    /// the eye on the party view's rows, your own cards in the arcana window): one of the six things the app goes online for, and
    /// only when asked. Off, it asks nothing.
    #[serde(default = "default_true")]
    pub inspect_lookups: bool,
    /// Whose gear the inspect window grades a piece against: one of
    /// [`crate::grades::MODES`] (top players' PvE gear, PvP gear, or all of it).
    #[serde(default = "default_inspect_grades")]
    pub inspect_grades: String,
    /// How the inspect window scores a piece: one of [`crate::grades::SYSTEMS`] (as
    /// kisk.app grades, or as aion2index.com scores).
    #[serde(default = "default_inspect_grading")]
    pub inspect_grading: String,
    /// A character is looked up as the pointer rests on their eye or name, or presses it,
    /// ahead of the click: see `inspect::inspect_look_ahead`.
    #[serde(default = "default_true")]
    pub inspect_ahead: bool,
    /// The inspect window, opened with nobody named (the launcher's eye), looks your own
    /// character up: see `inspect::own`.
    #[serde(default)]
    pub inspect_own: bool,
    /// The characters starred in the inspect window, to look up again with a click.
    #[serde(default)]
    pub inspect_favourites: Vec<crate::inspect::Target>,
    /// Legion lists can be read from kisk.app's census pages (the legions window): the
    /// second thing the app goes online for, and only when that window shows a list.
    #[serde(default = "default_true")]
    pub legion_lookups: bool,
    /// Battles can be read from kisk.app's battle pages (the battles window): one more
    /// thing the app goes online for, and only when that window shows a list or a battle.
    #[serde(default = "default_true")]
    pub battle_lookups: bool,
    /// The inspect window's character search can read aion2index.com's rankings pages:
    /// the third thing the app goes online for, and only on a click of [find] there.
    #[serde(default = "default_true")]
    pub search_lookups: bool,
    /// Where the legions window reads a legion's members from: "aion2index" (its legion
    /// page; the one to begin with) or "kisk" (its census). See `legions::SOURCES`.
    #[serde(default = "default_legion_members")]
    pub legion_members: String,
    /// The site the market window opens items and the market on, in your browser: one of
    /// `ui/marketdata.js`'s (see `market::sites`). Opening a page is your browser's doing: a
    /// site picked here is never asked anything by the app for it. Whose prices are shown,
    /// and so whom the app may ask, is `market_price_source`.
    #[serde(default = "default_market_source")]
    pub market_source: String,
    /// The market window shows prices: those of `market_price_source`. One more thing the
    /// app goes online for (when that one is a site), and only when you search, page, sort,
    /// filter or open an item there. Off, it asks nobody, whichever is picked.
    #[serde(default = "default_true")]
    pub market_prices: bool,
    /// Whose prices those are: one of `prices::SOURCES`, "a2-tracker" (the one to begin
    /// with) or "yours", which asks nobody. Only your pick changes it: it isn't in a shared
    /// setup. One this version doesn't know is read as "yours", never as a site to ask.
    #[serde(default = "default_market_price_source", deserialize_with = "price_source_read")]
    pub market_price_source: String,
    /// The world the market window's prices are for (a server ID); none: your own.
    #[serde(default)]
    pub market_world: Option<u16>,
    /// The items starred in the market window (its [favourites] tab), by item ID, in the
    /// order they were added: each once, at most [`crate::market::FAVOURITES_MOST`]. Only
    /// the IDs are kept (no name or price of A2-Tracker's), on this computer: they aren't
    /// in a shared setup. One that can't be read is left out, not the whole file.
    #[serde(default, deserialize_with = "crate::market::favourites_read")]
    pub market_favourites: Vec<u32>,
    /// The items pinned to the market pins widget (📌 in the market window), by item ID, in
    /// the order pinned: each once, at most [`crate::marketpins::PINS_MOST`]. Their IDs only,
    /// on this computer: not in a shared setup. One that can't be read is left out.
    #[serde(default, deserialize_with = "crate::marketpins::pins_read")]
    pub market_pins: Vec<u32>,
    /// Your price alerts (set in the market window's item view, shown and checked on the
    /// market pins widget): an item's "at or below" and or "at or above", whole Kina; one an
    /// item, at most [`crate::marketpins::ALERTS_MOST`]. Yours: not in a shared setup.
    #[serde(default, deserialize_with = "crate::marketpins::alerts_read")]
    pub market_alerts: Vec<crate::marketpins::PriceAlert>,
    /// What the market pins widget shows (its settings beside it on the overlay).
    #[serde(default)]
    pub market_pins_look: crate::marketpins::PinsLook,
    /// What you've planned in the arcana window, for each class: yours, so not in a shared
    /// setup. A plan that can't be read is left out.
    #[serde(default, deserialize_with = "crate::arcana::saved_read")]
    pub arcana: crate::arcana::Saved,
    /// Your character's server, as a party roster or your own spawn last said it (the
    /// legions window opens on it, and the inspect window's search starts there).
    #[serde(default)]
    pub home_server: Option<u16>,
    /// The meter's height fits what it shows (its rows, boss lines, open skill lists); off,
    /// it's the height you give it while arranging.
    #[serde(default = "default_true")]
    pub meter_fit: bool,
    /// The party view's order: the roster's, or by combat power or gear score, highest or
    /// lowest first (one of [`PARTY_SORTS`]).
    #[serde(default = "default_party_sort")]
    pub party_sort: String,
    /// How many fights the history keeps, boss fights and the rest each: one of
    /// [`HISTORY_KEEPS`].
    #[serde(default = "default_history_keep")]
    pub history_keep: usize,
    /// The widgets that fade outside combat (settings → fade outside combat; the arrange
    /// menu's fade column picks them). The others always show.
    #[serde(default = "default_fading")]
    pub fading: Vec<String>,
    /// The cooldowns widget's look: "list" (a row each) or "timeline" (icons sliding along a
    /// bar to Ready as their cooldowns run down).
    #[serde(default = "default_cooldowns_look")]
    pub cooldowns_look: String,
    /// The timeline's Ready end on the right (else the left).
    #[serde(default)]
    pub cooldowns_ready_right: bool,
    /// The timeline's size, in percent (its icons, times and labels).
    #[serde(default = "default_cooldowns_size")]
    pub cooldowns_size: u16,
    /// The timeline's scale: "percent" (how much of each cooldown is left) or "time" (the
    /// time left, marked 1, 10, 30, 1m, 2m, 5m).
    #[serde(default = "default_cooldowns_scale")]
    pub cooldowns_scale: String,
    /// The cooldown widgets' bars (yours and the party's) in the action bar's colours and
    /// background, not their own.
    #[serde(default)]
    pub cooldowns_bar_look: bool,
    /// How the action bars' bars look (the bars look): their background and colours.
    #[serde(default)]
    pub action_bar_look: crate::actionbar::BarLook,
    /// How the party frames look.
    #[serde(default)]
    pub party_look: crate::widgets::PartyLook,
    /// The timer pins widget: the events and field bosses pinned to it (in order), and how
    /// it looks.
    #[serde(default)]
    pub timer_pins: Vec<String>,
    #[serde(default)]
    pub pins_look: crate::widgets::PinsLook,
    /// Each class's action bar as it was before there were several (carried over to `bars`).
    #[serde(default)]
    pub action_bars: BTreeMap<String, crate::actionbar::ActionBarSetup>,
    /// Each class's action bars (by class code, then bar number): what each tracks, its
    /// skills or effects, its look.
    #[serde(default)]
    pub bars: BTreeMap<String, BTreeMap<u8, crate::actionbar::BarSetup>>,
    /// The skill behind each effect picked for a bar (by the effect's family, see
    /// `actionbar::family`), as the game last said it: an
    /// effect's name and icon are its skill's, and the game only says which skill
    /// while the effect is on you. Without it a picked buff that isn't on you had no
    /// icon, and after a restart no name either.
    #[serde(default)]
    pub effect_skills: BTreeMap<u32, u32>,
    /// How the vitals arcs widget looks.
    #[serde(default)]
    pub vitals: crate::vitals::VitalsSetup,
    /// How the cast bar widget looks.
    #[serde(default)]
    pub cast_bar: crate::castbar::CastBarSetup,
    /// The scrolling combat text's areas, by name (see [`crate::combattext::AREAS`]); one
    /// not here is as it is at first.
    #[serde(default)]
    pub combat_text: std::collections::BTreeMap<String, crate::combattext::AreaSetup>,
    /// The attack direction widget: its words, their colours, how long one stays.
    #[serde(default)]
    pub attack_direction: crate::attackdirection::DirectionSetup,
    /// The status effects widget: whose effects, which, and how it looks.
    #[serde(default)]
    pub status_effects: crate::statuseffects::StatusSetup,
    /// The shugo companion: where it lives, who it is, how it behaves, where you put it down.
    /// Yours: not in a shared setup.
    #[serde(default, deserialize_with = "crate::companion::companion_read")]
    pub companion: crate::companion::CompanionSetup,
    /// The player bars widget shows your cast under your HP and MP.
    #[serde(default = "default_true")]
    pub player_cast: bool,
    /// How the target frame looks.
    #[serde(default)]
    pub target: crate::targetframe::TargetSetup,
    /// A sound with each boss warning in the overlay.
    #[serde(default = "default_true")]
    pub alert_sound: bool,
    /// The boss warnings say when the boss turns to attack you.
    #[serde(default = "default_true")]
    pub boss_on_you: bool,
    /// Hidden cubes are announced (and chime) only while you have a key to open one with:
    /// not while you're known to have none.
    #[serde(default)]
    pub cubes_need_key: bool,
    /// The launcher kept on top of other windows (its pin).
    #[serde(default)]
    pub launcher_on_top: bool,
    /// The launcher's look: its scene, how it's drawn and moves, the colours you've changed.
    #[serde(default, deserialize_with = "crate::launcherlook::look_read")]
    pub launcher_look: crate::launcherlook::LauncherLook,
    /// The page it was last on, to start on next time (but for one that goes online).
    #[serde(default, deserialize_with = "crate::shell::page_read")]
    pub launcher_page: crate::shell::Page,
    /// Its menu is folded to the icons.
    #[serde(default)]
    pub launcher_menu_shut: bool,
    /// What closing it does while the overlay is on: one of [`crate::shell::CLOSES`].
    #[serde(default = "default_launcher_close")]
    pub launcher_close: String,
    /// Dummy mode: hitting a training dummy times a run of `dummy_run_s` seconds.
    #[serde(default = "default_true")]
    pub dummy_mode: bool,
    #[serde(default = "default_dummy_run_s")]
    pub dummy_run_s: u32,
    /// The label new dummy runs get.
    #[serde(default)]
    pub dummy_label: String,
    /// The pets each character tracks (the pet tracker widget).
    #[serde(default)]
    pub tracked_pets: BTreeMap<String, Vec<u32>>,
    /// The pet tracker lists every pet you still need, those in view first.
    #[serde(default)]
    pub pet_tracker_nearest: bool,
    /// The items the farming widget always lists, in order (item IDs; Abyss Points and
    /// both kinds of Kina until you choose).
    #[serde(default = "default_farm_items")]
    pub farm_items: Vec<u32>,
    /// The stretch its rates are measured over, in minutes (one of
    /// [`crate::farm::WINDOWS_MIN`]; 0: since the run began).
    #[serde(default)]
    pub farm_window_min: u32,
    /// What its rates are given per: one of [`crate::farm::PER`].
    #[serde(default = "default_farm_per")]
    pub farm_per: String,
    /// It lists everything gained, not only the items above.
    #[serde(default)]
    pub farm_all: bool,
    /// Which of its parts show: the run's time, the reset button, the amounts gained, the
    /// rates.
    #[serde(default)]
    pub farm_show: crate::farm::Show,
    /// Close the app a few seconds after the game closes.
    #[serde(default)]
    pub close_with_game: bool,
    /// The overlay steps aside while a game menu is open (its close X or back arrow in the
    /// corner while the cursor shows).
    #[serde(default = "default_true")]
    pub hide_for_menus: bool,
    /// The overlay steps aside for an arena match's line-up and result screens (from the
    /// match's own messages).
    #[serde(default = "default_true")]
    pub hide_for_arena: bool,
    /// The overlay steps aside for the game's loading screens (from the game's own
    /// messages of a map being loaded and entered).
    #[serde(default = "default_true")]
    pub hide_for_loading: bool,
    /// No widget takes the mouse while you play, not even the meter, the world timers and
    /// the pet tracker (the others never do); arranging them still does.
    #[serde(default)]
    pub click_through: bool,
    /// The hotkeys' keys (settings → keybinds).
    #[serde(default)]
    pub hotkeys: crate::hotkeys::Bindings,
    /// The death popup: whose deaths, how long a card stays, what it shows.
    #[serde(default)]
    pub death_popup: crate::deathpopup::DeathPopupLook,
    /// The world timers show how many of the Abyss artifacts your faction holds, and until
    /// when.
    #[serde(default = "default_true")]
    pub faction_artifacts: bool,
    /// The checklist window shows today's part (the Duty Missions done today).
    #[serde(default = "default_true")]
    pub checklist_daily: bool,
    /// The Dimensional Invasion's alert as it starts waits for the game's word, and says
    /// which invasion and until when you can enter (see [`crate::invasions`]).
    #[serde(default = "default_true")]
    pub invasion_from_game: bool,
}


/// The boss timers widget's looks: a bar for each cast, one card with the boss's HP marks as
/// rungs, or a short tag before each cast.
pub const BOSS_TIMER_LOOKS: [&str; 3] = ["bars", "ladder", "tags"];

/// The boss timers widget, as you set it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BossTimers {
    /// One of [`BOSS_TIMER_LOOKS`].
    pub look: String,
    /// For a boss we have no marks for, those learnt from your own fights
    /// ([`crate::learntmarks`]).
    pub learnt: bool,
}

impl Default for BossTimers {
    fn default() -> Self {
        Self { look: BOSS_TIMER_LOOKS[0].into(), learnt: true }
    }
}

impl BossTimers {
    /// Changes what's given. A look there isn't is refused, and nothing is changed.
    pub fn change(&mut self, look: Option<String>, learnt: Option<bool>) -> Result<(), String> {
        if let Some(look) = look {
            if !BOSS_TIMER_LOOKS.contains(&look.as_str()) {
                return Err(format!("no such look: {look}"));
            }
            self.look = look;
        }
        self.learnt = learnt.unwrap_or(self.learnt);
        Ok(())
    }
}

/// The boss timers' settings as the file has them. What doesn't read is as at first, and an
/// unknown look (a later version's) is the first one: neither may cost the other settings.
fn boss_timers_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<BossTimers, D::Error> {
    let mut read: BossTimers = serde_json::from_value(serde_json::Value::deserialize(d)?).unwrap_or_default();
    if !BOSS_TIMER_LOOKS.contains(&read.look.as_str()) {
        read.look = BossTimers::default().look;
    }
    Ok(read)
}

/// The party view's orders.
pub const PARTY_SORTS: [&str; 5] = ["roster", "cp_desc", "cp_asc", "gs_desc", "gs_asc"];

fn default_party_sort() -> String {
    PARTY_SORTS[0].into()
}

fn default_launcher_close() -> String {
    crate::shell::CLOSES[0].into()
}

/// The widgets that fade outside combat unless chosen otherwise: those of the fight.
fn default_fading() -> Vec<String> {
    ["meter", "boss-timers", "target", "cooldowns", "party-cooldowns"].map(String::from).to_vec()
}

/// The cooldowns widget's looks.
pub const COOLDOWNS_LOOKS: [&str; 2] = ["list", "timeline"];

fn default_cooldowns_look() -> String {
    COOLDOWNS_LOOKS[0].into()
}

/// The timeline's sizes, in percent.
pub const COOLDOWNS_SIZES: std::ops::RangeInclusive<u16> = 70..=250;

fn default_cooldowns_size() -> u16 {
    100
}

/// The timeline's scales.
pub const COOLDOWNS_SCALES: [&str; 2] = ["percent", "time"];

fn default_cooldowns_scale() -> String {
    COOLDOWNS_SCALES[0].into()
}

fn default_dummy_run_s() -> u32 {
    crate::dummy::DEFAULT_RUN_S
}

fn default_alert_lead() -> u32 {
    5
}
fn default_history_keep() -> usize {
    HISTORY_KEEPS[1]
}
fn default_true() -> bool {
    true
}
fn default_farm_items() -> Vec<u32> {
    crate::farm::DEFAULT_ITEMS.to_vec()
}
fn default_inspect_grades() -> String {
    crate::grades::MODES[0].into()
}
fn default_inspect_grading() -> String {
    crate::grades::SYSTEMS[0].into()
}
fn default_legion_members() -> String {
    crate::legions::SOURCE_FIRST.into()
}
fn default_market_source() -> String {
    crate::market::source_first()
}
fn default_market_price_source() -> String {
    crate::prices::source_first().into()
}
/// The price source as the settings file has it; whatever isn't one is the source that asks
/// nobody (and loses no other setting).
fn price_source_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let said = serde_json::Value::deserialize(d)?;
    Ok(said.as_str().filter(|id| crate::prices::is_source(id)).unwrap_or(crate::prices::NOBODY).to_string())
}
/// The widgets' volumes as the settings file has them, without what isn't a whole number from
/// 0 up (a negative one, a fraction, a word); [`Settings::load`] puts the rest in range.
fn volumes_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<BTreeMap<String, u16>, D::Error> {
    let said = serde_json::Value::deserialize(d)?;
    let volume = |v: &serde_json::Value| v.as_u64().map(|n| u16::try_from(n).unwrap_or(u16::MAX));
    Ok(said.as_object().into_iter().flatten().filter_map(|(w, v)| Some((w.clone(), volume(v)?))).collect())
}
fn default_farm_per() -> String {
    crate::farm::PER[0].into()
}
fn default_volume() -> u16 {
    100
}
fn default_widgets() -> Vec<String> {
    ["meter", "boss-warnings", "boss-timers", "cubes"].map(String::from).to_vec()
}

/// Regions with their own event times (the global client's by time zone, Korea, Taiwan).
pub const TIMER_REGIONS: [&str; 6] = ["as", "naw", "eu", "la", "kr", "tw"];

fn default_timer_region() -> String {
    "as".into()
}

/// No settings file: the same as an empty one, so each setting gets its own default (some
/// are on unless turned off).
impl Default for Settings {
    fn default() -> Self {
        serde_json::from_str("{}").expect("every setting has a default")
    }
}

impl Settings {
    /// Whose damage counts now, for a party of `party` people (you included; 0 alone).
    pub fn scope_for(&self, party: usize) -> Scope {
        match (self.manual_scope, party > 1) {
            (true, _) => self.scope,
            (false, true) => Scope::Party,
            (false, false) => Scope::Mine,
        }
    }

    /// Every widget that shows: those picked, then the system widgets not turned off.
    pub fn shown_widgets(&self) -> Vec<String> {
        let system = crate::widgets::SYSTEM_WIDGETS.iter().filter(|w| !self.system_widgets_off.contains(**w));
        self.widgets.iter().cloned().chain(system.map(|w| w.to_string())).collect()
    }

    /// Shows a widget, or takes it away when it shows.
    pub fn toggle_widget(&mut self, widget: &str) -> Result<(), String> {
        if !crate::widgets::WIDGETS.contains(&widget) {
            return Err(format!("no widget called {widget}"));
        }
        if crate::widgets::SYSTEM_WIDGETS.contains(&widget) {
            if !self.system_widgets_off.remove(widget) {
                self.system_widgets_off.insert(widget.into());
            }
            return Ok(());
        }
        let show = !self.widgets.iter().any(|w| w == widget);
        self.widgets.retain(|w| w != widget);
        if show {
            self.widgets.push(widget.into());
        }
        Ok(())
    }

    /// How loud a widget's sounds are, in percent of the main volume (0: muted).
    pub fn volume_of(&self, widget: &str) -> u16 {
        self.sound_volumes.get(widget).copied().unwrap_or(*crate::sounds::WIDGET_VOLUMES.end())
    }

    /// Sets it: any number, put in range and on the nearest step. At 100 the widget has no
    /// entry, as at first.
    pub fn set_volume(&mut self, widget: &str, volume: i64) -> Result<(), String> {
        use crate::sounds::{volume_ids, VOLUME_STEP, WIDGET_VOLUMES};
        if !volume_ids().any(|w| w == widget) {
            return Err(format!("{widget} has no sounds"));
        }
        let within = volume.clamp(i64::from(*WIDGET_VOLUMES.start()), i64::from(*WIDGET_VOLUMES.end())) as u16;
        let volume = (within + VOLUME_STEP / 2) / VOLUME_STEP * VOLUME_STEP;
        if volume == *WIDGET_VOLUMES.end() {
            self.sound_volumes.remove(widget);
        } else {
            self.sound_volumes.insert(widget.into(), volume);
        }
        Ok(())
    }

    /// Puts how an older version grouped the party cooldowns, when that's been read, into
    /// their look.
    pub(crate) fn adopt_party_cooldowns_by_class(&mut self) {
        if let Some(by_class) = self.party_cooldowns_by_class.take() {
            self.party_cooldowns_look.group = crate::widgets::PARTY_CD_GROUPS[usize::from(by_class)].into();
        }
    }
}

/// What the meter's rows show: damage dealt, healing done or damage taken.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MeterView {
    #[default]
    Damage,
    Healing,
    Taken,
    /// Who's in your party or group, with their combat power and gear score.
    Party,
}

pub const REFRESH_RATES: [u32; 5] = [REALTIME, 200, 500, 1000, 2000];
/// The "as it happens" rate: the overlay redraws when new data arrives instead of on a
/// timer, at most this often (ten times a second).
pub const REALTIME: u32 = 100;
pub const DEFAULT_REFRESH_MS: u32 = 500;

/// The built-in themes, in the settings' order. The last four have ornaments of their own
/// ([`ORNAMENTS`]): a guild's, Atreia's two factions', and those of neither side.
pub const THEMES: [&str; 16] = [
    "night", "rose", "lavender", "mint", "sky", "amber", "mono", "seafoam", "seafoam-light", "scarlet", "teal", "indigo", "tier1", "elyos", "asmodian", "daeva",
];
pub const HIGHLIGHTS: [&str; 3] = ["self", "all", "off"];
pub const BACKDROPS: [&str; 3] = ["frosted", "tinted", "clear"];
/// How the meter's rows show each player's share: a strip of blocks beside the numbers
/// (the first, and what an unknown name falls back to), the row itself filled that far
/// ("fill", shown as "bars"), or one of the newer looks, each a set of rules of its own in
/// `ui/rowstyles.css` with a few lines in `ui/rowstyles.js`.
pub const ROW_STYLES: [&str; 13] = ["blocks", "fill", "cards", "hairline", "tower", "podium", "rival", "tiles", "ladder", "stigma", "pulse", "ledger", "terminal"];
/// The looks a name can have on the meter: none, then the catalogue's in its order (it's in
/// `ui/namestyles.js`, their rules in `ui/namestyles.css`; `namestyles.test.mjs` keeps the
/// three the same).
pub const NAME_STYLES: [&str; 47] = [
    "none", "royal-gold", "moon-silver", "rose-gold", "old-bronze", "tempered-steel",
    "cut-ruby", "deep-sapphire", "step-emerald", "raw-amethyst", "jewel-glint",
    "late-dusk", "polar-aurora", "turning-sky", "moonlit-shimmer", "dawn-glory", "night-eclipse", "crescent-star", "star-chain", "resting-comet",
    "sun-and-sea", "honey-violet", "crimson-cut", "tide-line",
    "hearth-flame", "banked-coals", "rising-embers", "frost-shards", "tide-crest", "storm-bolt", "gale-curl",
    "peach-blossom", "spring-sprig", "harebell-sway", "barred-plume", "breathing-wing", "dusk-fireflies",
    "indigo-brush", "poster-drop", "candy-twist", "arcade-heart",
    "neon-settle", "violet-breath", "orbit-sparks", "ward-rune",
    "tier-one", "tier-one-regalia",
];
/// The borders a class's icon can have there, likewise.
pub const NAME_FRAMES: [&str; 18] = [
    "none", "thin-gold", "double-silver", "notched-bronze", "crowned-rim", "jewelled-diamond", "winged-crest", "star-set-rim",
    "ember-rim", "frost-rim", "leaf-wreath", "thorn-ring", "tier-one-crest", "breath-ring", "corner-sparks", "racing-light", "opening-wings", "sun-halo",
];
/// The ledger row style's own looks: today's table (the first, and what an unknown name
/// falls back to), a spreadsheet, bars behind the figures, or two lines a player.
pub const LEDGER_LOOKS: [&str; 4] = ["table", "sheet", "bars", "lines"];
/// What the ledger's columns can be, by `ui/rowstyles.js`'s names for them.
pub const LEDGER_COLUMNS: [&str; 13] = ["crit", "back", "front", "perfect", "double", "multi", "hits", "casts", "cpm", "avg", "max", "landed", "damage"];
/// What an opened row's skills can show, by `ui/app.js`'s names for them.
pub const SKILL_COLUMNS: [&str; 11] = ["damage", "share", "hits", "crit", "back", "front", "perfect", "double", "avg", "max", "min"];
/// The most columns the ledger or an opened row's skills can have.
pub const COLUMNS_MOST: usize = 8;
/// Bar colours: follow the theme, each player's class, or one of the theme colours.
pub const BAR_COLORS: [&str; 8] = ["theme", "class", "rose", "lavender", "mint", "sky", "amber", "mono"];
pub const FONT_SIZES: std::ops::RangeInclusive<u8> = 10..=18;
pub const OPACITIES: std::ops::RangeInclusive<u8> = 0..=100;

/// How the windows look. Unknown or out-of-range values fall back to the defaults.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Appearance {
    /// Accent colour: one of [`THEMES`], or a colour of your own (`#rrggbb`).
    #[serde(default = "default_theme")]
    pub theme: String,
    /// The colour of the bars and filled rows, independent of the theme: one of
    /// [`BAR_COLORS`], or a colour of your own (`#rrggbb`).
    #[serde(default = "default_bar_color")]
    pub bar_color: String,
    /// Older settings files: `true` becomes `bar_color: "class"`.
    #[serde(default, skip_serializing)]
    class_colors: bool,
    /// "self": only your row is filled; "all": every row is filled in its colour; "off":
    /// no row is filled, and the bars show the bar colour.
    #[serde(default = "default_highlight")]
    pub highlight: String,
    /// Text size in pixels.
    #[serde(default = "default_font_size")]
    pub font_size: u8,
    /// The app's own pair of fonts ([`crate::fonts::LAUNCHER`], unless chosen), or an
    /// installed font family; empty for the built-in monospace (Cascadia Mono).
    #[serde(default = "default_font")]
    pub font: String,
    /// How opaque the dark tint over the background is, in percent.
    #[serde(default = "default_opacity")]
    pub opacity: u8,
    /// "frosted": blurred glass; "tinted": see-through tint, no blur; "clear": nothing at all.
    #[serde(default = "default_backdrop")]
    pub backdrop: String,
    /// A widget's own glass, by the widget's name: one of [`BACKDROPS`]. One not here goes
    /// by `backdrop` (see [`Appearance::glass_of`]).
    #[serde(default)]
    pub glass: BTreeMap<String, String>,
    /// A thin strip at the top with the local time.
    #[serde(default)]
    pub info_bar: bool,
    /// A widget with nothing to show but its note ("not in a party", "all your skills are
    /// ready"…) goes until it has (it shows while you arrange the overlay).
    #[serde(default)]
    pub quiet_notes: bool,
    /// One of [`ROW_STYLES`].
    #[serde(default = "default_row_style")]
    pub row_style: String,
    /// The looks names have on the meter, apart from the rest of the overlay.
    #[serde(default)]
    pub name_styles: NameStyles,
    /// The ledger row style's look: one of [`LEDGER_LOOKS`].
    #[serde(default = "default_ledger_look")]
    pub ledger_look: String,
    /// Its columns, in order: of [`LEDGER_COLUMNS`], each once, at most [`COLUMNS_MOST`].
    /// None at all is a choice too (a file without the list has the first ones).
    #[serde(default = "default_ledger_columns")]
    pub ledger_columns: Vec<String>,
    /// What an opened row's skills show, in every row style: of [`SKILL_COLUMNS`], likewise.
    #[serde(default = "default_skill_columns")]
    pub skill_columns: Vec<String>,
    /// The rows' fill as see-through as the tint (else solid).
    #[serde(default)]
    pub fill_tint: bool,
    /// Rows move to their new places when places change, in the row styles that have it
    /// (off: they change place at once, as blocks and bars always do).
    #[serde(default = "default_true")]
    pub row_motion: bool,
    /// Each player's combat power by their name on the meter.
    #[serde(default = "default_true")]
    pub combat_power: bool,
    /// Your Odyle energy on the meter's top strip.
    #[serde(default = "default_true")]
    pub odyle: bool,
    /// Colours of your own for classes (by class code, "11" to "19": `#rrggbb`), in place of
    /// the built-in ones, wherever class colours show.
    #[serde(default)]
    pub class_palette: BTreeMap<String, String>,
    /// The text's colour: "theme" (the theme's), or a colour of your own (`#rrggbb`).
    #[serde(default = "default_theme_word")]
    pub text_color: String,
    /// How opaque the text is, in percent.
    #[serde(default = "default_text_opacity")]
    pub text_opacity: u8,
    /// The text's edge: one of [`TEXT_EDGES`] ("theme": the theme's soft shadow).
    #[serde(default = "default_theme_word")]
    pub text_edge: String,
    /// The edge's colour (`#rrggbb`).
    #[serde(default = "default_edge_color")]
    pub edge_color: String,
    /// The theme's parts in colours of your own, each "theme" (the theme's) or `#rrggbb`, and
    /// each with one job on every widget: the glass behind everything, the accent (headings,
    /// signs, thin bars, the line under what's picked), the numbers (a widget's main figures),
    /// the lines (edges, dividers, the empty part of bars), and the fills (filled rows and
    /// bars, tags, the meter's mode buttons).
    #[serde(default = "default_theme_word")]
    pub background_color: String,
    #[serde(default = "default_theme_word")]
    pub accent_color: String,
    #[serde(default = "default_theme_word")]
    pub number_color: String,
    #[serde(default = "default_theme_word")]
    pub line_color: String,
    #[serde(default = "default_theme_word")]
    pub fill_color: String,
    /// What a state is drawn in, on every widget: good (ready, up, gained), a warning (soon,
    /// under half) and danger (about to land, a wipe, dead). Each "theme" or `#rrggbb`.
    #[serde(default = "default_theme_word")]
    pub ok_color: String,
    #[serde(default = "default_theme_word")]
    pub warn_color: String,
    #[serde(default = "default_theme_word")]
    pub bad_color: String,
    /// The fills of HP and MP bars, likewise. (HP's is the theme's own danger colour till it's
    /// picked, whatever `bad_color` is.)
    #[serde(default = "default_theme_word")]
    pub hp_color: String,
    #[serde(default = "default_theme_word")]
    pub mp_color: String,
    /// How strong the lines' colour is on edges, dividers and bars' tracks: one of
    /// [`LINE_STRENGTHS`].
    #[serde(default = "default_line_strength")]
    pub line_strength: String,
    /// How much of the widgets takes the player's colours: one of [`COLOR_AMOUNTS`].
    #[serde(default = "default_color_amount")]
    pub color_amount: String,
    /// How much a theme with ornaments wears of them (Tier 1 its guild's crest, Elyos and
    /// Asmodian their faction's sigil, Daeva one of its own): one of [`ORNAMENTS`]. (Kept, and of no effect, in any
    /// other theme.)
    #[serde(default = "default_ornaments")]
    pub ornaments: String,
}

pub const LINE_STRENGTHS: [&str; 3] = ["faint", "normal", "strong"];
/// Figures and lines in the text's colour, the theme's colours on their parts, or more of them.
pub const COLOR_AMOUNTS: [&str; 3] = ["quiet", "themed", "bold"];
/// The theme's colours alone, a few details of the crest or the sigil, or the full dress.
pub const ORNAMENTS: [&str; 3] = ["none", "trim", "regalia"];

fn default_line_strength() -> String {
    "normal".into()
}
fn default_color_amount() -> String {
    "themed".into()
}
fn default_ornaments() -> String {
    "regalia".into()
}

/// The text's edges: the theme's, none, a drop shadow, an outline, raised, depressed.
pub const TEXT_EDGES: [&str; 6] = ["theme", "none", "shadow", "outline", "raised", "depressed"];
pub const TEXT_OPACITIES: std::ops::RangeInclusive<u8> = 40..=100;

fn default_theme_word() -> String {
    "theme".into()
}
fn default_text_opacity() -> u8 {
    100
}
fn default_edge_color() -> String {
    "#000000".into()
}

/// The class codes a colour can be set for.
pub const CLASS_CODES: std::ops::RangeInclusive<u32> = 11..=19;

/// Keeps the class colours that are a class and a colour.
fn valid_palette(p: BTreeMap<String, String>) -> BTreeMap<String, String> {
    p.into_iter()
        .filter(|(k, v)| k.parse::<u32>().is_ok_and(|c| CLASS_CODES.contains(&c)) && is_hex_color(v))
        .map(|(k, v)| (k, v.to_ascii_lowercase()))
        .collect()
}

/// How players' names look on the meter: a lettering and a border round the class icon, for
/// you, your party or both, and each class its own if you like. Off, names are as the rest
/// of the overlay.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct NameStyles {
    pub on: bool,
    /// Your own row.
    pub you: bool,
    /// Your party members' rows (see [`meter_core::meter::PlayerRow::in_party`]).
    pub party: bool,
    /// One of [`NAME_STYLES`], for everyone it goes to.
    pub style: String,
    /// One of [`NAME_FRAMES`], likewise.
    pub frame: String,
    /// A class's own (by class code, "11" to "19", as [`Appearance::class_palette`]).
    pub by_class: BTreeMap<String, ClassNameStyle>,
}

/// A class's own look for its names: each "" (as everyone's) or one there is ("none" too:
/// this class has none, whatever everyone's is).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ClassNameStyle {
    pub style: String,
    pub frame: String,
}

/// One change to the name styles; anything left as `None` stays as it is. The last three go
/// together: a class, and its own style, border or both.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NameStylesChange {
    pub on: Option<bool>,
    pub you: Option<bool>,
    pub party: Option<bool>,
    pub style: Option<String>,
    pub frame: Option<String>,
    pub class_code: Option<String>,
    pub class_style: Option<String>,
    pub class_frame: Option<String>,
}

impl Default for NameStyles {
    fn default() -> Self {
        // (The first is "none": a switch turned on has something to show for it.)
        Self { on: false, you: true, party: true, style: NAME_STYLES[1].into(), frame: NAME_FRAMES[0].into(), by_class: BTreeMap::new() }
    }
}

impl NameStyles {
    /// Applies a change, or refuses it whole: with a style, a border or a class there isn't,
    /// nothing changes.
    pub fn update(&mut self, c: NameStylesChange) -> Result<(), String> {
        let style = |s: &str| NAME_STYLES.contains(&s).then_some(()).ok_or_else(|| format!("no name style called {s}"));
        let frame = |f: &str| NAME_FRAMES.contains(&f).then_some(()).ok_or_else(|| format!("no icon border called {f}"));
        c.style.as_deref().map_or(Ok(()), style)?;
        c.frame.as_deref().map_or(Ok(()), frame)?;
        c.class_style.as_deref().filter(|s| !s.is_empty()).map_or(Ok(()), style)?;
        c.class_frame.as_deref().filter(|f| !f.is_empty()).map_or(Ok(()), frame)?;
        let class = c.class_code.map(|k| class_key(&k).ok_or_else(|| format!("no class with the code {k}"))).transpose()?;
        if class.is_none() && (c.class_style.is_some() || c.class_frame.is_some()) {
            return Err("a class's own look needs the class".into());
        }
        self.on = c.on.unwrap_or(self.on);
        self.you = c.you.unwrap_or(self.you);
        self.party = c.party.unwrap_or(self.party);
        if let Some(s) = c.style {
            self.style = s;
        }
        if let Some(f) = c.frame {
            self.frame = f;
        }
        if let Some(class) = class {
            let mut own = self.by_class.remove(&class).unwrap_or_default();
            own.style = c.class_style.unwrap_or(own.style);
            own.frame = c.class_frame.unwrap_or(own.frame);
            // As everyone in both: no entry, as at first.
            if own != ClassNameStyle::default() {
                self.by_class.insert(class, own);
            }
        }
        Ok(())
    }

    /// Repairs values from a hand-edited file, or one from a version with other styles.
    fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        if !NAME_STYLES.contains(&self.style.as_str()) {
            self.style = fixed.style;
        }
        if !NAME_FRAMES.contains(&self.frame.as_str()) {
            self.frame = fixed.frame;
        }
        self.by_class = std::mem::take(&mut self.by_class)
            .into_iter()
            .filter_map(|(class, mut own)| {
                if !NAME_STYLES.contains(&own.style.as_str()) {
                    own.style.clear();
                }
                if !NAME_FRAMES.contains(&own.frame.as_str()) {
                    own.frame.clear();
                }
                Some((class_key(&class)?, own)).filter(|(_, own)| *own != ClassNameStyle::default())
            })
            .collect();
        self
    }
}

/// A class's code as settings are keyed by it ("11" to "19"), if it's a class.
fn class_key(code: &str) -> Option<String> {
    code.trim().parse::<u32>().ok().filter(|c| CLASS_CODES.contains(c)).map(|c| c.to_string())
}

/// A colour picked by hand: `#` and six hex digits.
pub(crate) fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn default_theme() -> String {
    "night".into()
}
fn default_bar_color() -> String {
    "theme".into()
}
fn default_highlight() -> String {
    "self".into()
}
fn default_font_size() -> u8 {
    14
}
fn default_font() -> String {
    crate::fonts::LAUNCHER.into()
}
/// The default font up to v1.0.0.
const FORMER_FONT: &str = "Calibri Light";
fn default_opacity() -> u8 {
    62
}
fn default_backdrop() -> String {
    "frosted".into()
}
fn default_row_style() -> String {
    ROW_STYLES[0].into()
}
fn default_ledger_look() -> String {
    LEDGER_LOOKS[0].into()
}
fn default_ledger_columns() -> Vec<String> {
    ["crit", "back", "max"].map(String::from).to_vec()
}
fn default_skill_columns() -> Vec<String> {
    ["damage", "share", "hits"].map(String::from).to_vec()
}

/// The columns there are among `picked`, in its order: each once, at most [`COLUMNS_MOST`].
fn valid_columns(picked: Vec<String>, known: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for c in picked {
        if known.contains(&c.as_str()) && !out.contains(&c) && out.len() < COLUMNS_MOST {
            out.push(c);
        }
    }
    out
}

/// A name of a glass there is.
fn is_backdrop(name: &str) -> bool {
    BACKDROPS.contains(&name)
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            bar_color: default_bar_color(),
            class_colors: false,
            highlight: default_highlight(),
            font_size: default_font_size(),
            font: default_font(),
            opacity: default_opacity(),
            backdrop: default_backdrop(),
            glass: BTreeMap::new(),
            info_bar: false,
            quiet_notes: false,
            row_style: default_row_style(),
            name_styles: NameStyles::default(),
            ledger_look: default_ledger_look(),
            ledger_columns: default_ledger_columns(),
            skill_columns: default_skill_columns(),
            fill_tint: false,
            row_motion: true,
            combat_power: true,
            odyle: true,
            class_palette: BTreeMap::new(),
            text_color: default_theme_word(),
            text_opacity: default_text_opacity(),
            text_edge: default_theme_word(),
            edge_color: default_edge_color(),
            background_color: default_theme_word(),
            accent_color: default_theme_word(),
            number_color: default_theme_word(),
            line_color: default_theme_word(),
            fill_color: default_theme_word(),
            ok_color: default_theme_word(),
            warn_color: default_theme_word(),
            bad_color: default_theme_word(),
            hp_color: default_theme_word(),
            mp_color: default_theme_word(),
            line_strength: default_line_strength(),
            color_amount: default_color_amount(),
            ornaments: default_ornaments(),
        }
    }
}

/// Changes to apply; anything left as `None` stays as it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceChange {
    pub theme: Option<String>,
    pub bar_color: Option<String>,
    pub highlight: Option<String>,
    /// Any number: out-of-range sizes are clamped rather than refused.
    pub font_size: Option<i64>,
    pub font: Option<String>,
    /// Any number: clamped to 0-100.
    pub opacity: Option<i64>,
    pub backdrop: Option<String>,
    pub info_bar: Option<bool>,
    pub quiet_notes: Option<bool>,
    pub row_style: Option<String>,
    pub ledger_look: Option<String>,
    /// The whole list each, in order (an empty one: no columns).
    pub ledger_columns: Option<Vec<String>>,
    pub skill_columns: Option<Vec<String>>,
    pub fill_tint: Option<bool>,
    pub row_motion: Option<bool>,
    pub combat_power: Option<bool>,
    pub odyle: Option<bool>,
    /// The whole set of class colours of your own (an empty one: the built-in colours).
    pub class_palette: Option<BTreeMap<String, String>>,
    pub text_color: Option<String>,
    /// Any number: clamped.
    pub text_opacity: Option<i64>,
    pub text_edge: Option<String>,
    pub edge_color: Option<String>,
    /// Each "theme" or `#rrggbb`.
    pub background_color: Option<String>,
    pub accent_color: Option<String>,
    pub number_color: Option<String>,
    pub line_color: Option<String>,
    pub fill_color: Option<String>,
    pub ok_color: Option<String>,
    pub warn_color: Option<String>,
    pub bad_color: Option<String>,
    pub hp_color: Option<String>,
    pub mp_color: Option<String>,
    pub line_strength: Option<String>,
    pub color_amount: Option<String>,
    pub ornaments: Option<String>,
}

/// "theme" or a colour of your own, lowercased; anything else: `None`.
fn theme_or_hex(c: Option<String>) -> Option<String> {
    c.filter(|c| c == "theme" || is_hex_color(c)).map(|c| c.to_ascii_lowercase())
}

impl Appearance {
    /// A widget's glass: its own, else the overlay's.
    pub fn glass_of(&self, widget: &str) -> &str {
        self.glass.get(widget).unwrap_or(&self.backdrop)
    }

    /// Gives a widget a glass of its own, or (None) has it follow the overlay's again.
    pub fn set_glass(&mut self, widget: &str, glass: Option<&str>) -> Result<(), String> {
        if !crate::widgets::WIDGETS.contains(&widget) {
            return Err(format!("no widget called {widget}"));
        }
        match glass {
            None => {
                self.glass.remove(widget);
            }
            Some(g) if is_backdrop(g) => {
                self.glass.insert(widget.into(), g.into());
            }
            Some(g) => return Err(format!("no glass called {g}")),
        }
        Ok(())
    }

    /// Applies the given changes, keeping every value valid.
    pub fn update(&mut self, c: AppearanceChange) {
        if let Some(t) = c.theme.filter(|t| THEMES.contains(&t.as_str()) || is_hex_color(t)) {
            self.theme = t.to_ascii_lowercase();
        }
        if let Some(b) = c.bar_color.filter(|b| BAR_COLORS.contains(&b.as_str()) || is_hex_color(b)) {
            self.bar_color = b.to_ascii_lowercase();
        }
        if let Some(h) = c.highlight.filter(|h| HIGHLIGHTS.contains(&h.as_str())) {
            self.highlight = h;
        }
        if let Some(f) = c.font.filter(|f| f.is_empty() || crate::fonts::usable_name(f)) {
            self.font = f;
        }
        if let Some(f) = c.font_size {
            self.font_size = f.clamp(i64::from(*FONT_SIZES.start()), i64::from(*FONT_SIZES.end())) as u8;
        }
        if let Some(o) = c.opacity {
            self.opacity = o.clamp(i64::from(*OPACITIES.start()), i64::from(*OPACITIES.end())) as u8;
        }
        if let Some(b) = c.backdrop.filter(|b| BACKDROPS.contains(&b.as_str())) {
            self.backdrop = b;
        }
        if let Some(v) = c.info_bar {
            self.info_bar = v;
        }
        if let Some(v) = c.quiet_notes {
            self.quiet_notes = v;
        }
        if let Some(r) = c.row_style.filter(|r| ROW_STYLES.contains(&r.as_str())) {
            self.row_style = r;
        }
        if let Some(l) = c.ledger_look.filter(|l| LEDGER_LOOKS.contains(&l.as_str())) {
            self.ledger_look = l;
        }
        if let Some(list) = c.ledger_columns {
            self.ledger_columns = valid_columns(list, &LEDGER_COLUMNS);
        }
        if let Some(list) = c.skill_columns {
            self.skill_columns = valid_columns(list, &SKILL_COLUMNS);
        }
        if let Some(v) = c.fill_tint {
            self.fill_tint = v;
        }
        if let Some(v) = c.row_motion {
            self.row_motion = v;
        }
        if let Some(v) = c.combat_power {
            self.combat_power = v;
        }
        if let Some(v) = c.odyle {
            self.odyle = v;
        }
        if let Some(p) = c.class_palette {
            self.class_palette = valid_palette(p);
        }
        if let Some(t) = c.text_color.filter(|t| t == "theme" || is_hex_color(t)) {
            self.text_color = t.to_ascii_lowercase();
        }
        if let Some(o) = c.text_opacity {
            self.text_opacity = o.clamp(i64::from(*TEXT_OPACITIES.start()), i64::from(*TEXT_OPACITIES.end())) as u8;
        }
        if let Some(e) = c.text_edge.filter(|e| TEXT_EDGES.contains(&e.as_str())) {
            self.text_edge = e;
        }
        if let Some(e) = c.edge_color.filter(|e| is_hex_color(e)) {
            self.edge_color = e.to_ascii_lowercase();
        }
        for (change, now) in [
            (c.background_color, &mut self.background_color),
            (c.accent_color, &mut self.accent_color),
            (c.number_color, &mut self.number_color),
            (c.line_color, &mut self.line_color),
            (c.fill_color, &mut self.fill_color),
            (c.ok_color, &mut self.ok_color),
            (c.warn_color, &mut self.warn_color),
            (c.bad_color, &mut self.bad_color),
            (c.hp_color, &mut self.hp_color),
            (c.mp_color, &mut self.mp_color),
        ] {
            if let Some(v) = theme_or_hex(change) {
                *now = v;
            }
        }
        if let Some(l) = c.line_strength.filter(|l| LINE_STRENGTHS.contains(&l.as_str())) {
            self.line_strength = l;
        }
        if let Some(m) = c.color_amount.filter(|m| COLOR_AMOUNTS.contains(&m.as_str())) {
            self.color_amount = m;
        }
        if let Some(o) = c.ornaments.filter(|o| ORNAMENTS.contains(&o.as_str())) {
            self.ornaments = o;
        }
    }

    /// Repairs values from a hand-edited or older settings file.
    pub fn sanitized(mut self) -> Self {
        let fixed = Self::default();
        if !self.font.is_empty() && !crate::fonts::usable_name(&self.font) {
            self.font = fixed.font.clone();
        }
        if !THEMES.contains(&self.theme.as_str()) && !is_hex_color(&self.theme) {
            self.theme = fixed.theme;
        }
        if std::mem::take(&mut self.class_colors) && self.bar_color == "theme" {
            self.bar_color = "class".into();
        }
        if !BAR_COLORS.contains(&self.bar_color.as_str()) && !is_hex_color(&self.bar_color) {
            self.bar_color = fixed.bar_color;
        }
        if !HIGHLIGHTS.contains(&self.highlight.as_str()) {
            self.highlight = fixed.highlight;
        }
        if !FONT_SIZES.contains(&self.font_size) {
            self.font_size = fixed.font_size;
        }
        if !OPACITIES.contains(&self.opacity) {
            self.opacity = fixed.opacity;
        }
        if !is_backdrop(&self.backdrop) {
            self.backdrop = fixed.backdrop;
        }
        self.glass.retain(|widget, g| crate::widgets::WIDGETS.contains(&widget.as_str()) && is_backdrop(g));
        if !ROW_STYLES.contains(&self.row_style.as_str()) {
            self.row_style = fixed.row_style;
        }
        self.name_styles = std::mem::take(&mut self.name_styles).sanitized();
        if !LEDGER_LOOKS.contains(&self.ledger_look.as_str()) {
            self.ledger_look = fixed.ledger_look;
        }
        self.ledger_columns = valid_columns(std::mem::take(&mut self.ledger_columns), &LEDGER_COLUMNS);
        self.skill_columns = valid_columns(std::mem::take(&mut self.skill_columns), &SKILL_COLUMNS);
        self.class_palette = valid_palette(std::mem::take(&mut self.class_palette));
        if self.text_color != "theme" && !is_hex_color(&self.text_color) {
            self.text_color = fixed.text_color.clone();
        }
        if !TEXT_OPACITIES.contains(&self.text_opacity) {
            self.text_opacity = fixed.text_opacity;
        }
        if !TEXT_EDGES.contains(&self.text_edge.as_str()) {
            self.text_edge = fixed.text_edge.clone();
        }
        if !is_hex_color(&self.edge_color) {
            self.edge_color = fixed.edge_color.clone();
        }
        for part in [
            &mut self.background_color,
            &mut self.accent_color,
            &mut self.number_color,
            &mut self.line_color,
            &mut self.fill_color,
            &mut self.ok_color,
            &mut self.warn_color,
            &mut self.bad_color,
            &mut self.hp_color,
            &mut self.mp_color,
        ] {
            if part != "theme" && !is_hex_color(part) {
                *part = "theme".into();
            }
        }
        if !LINE_STRENGTHS.contains(&self.line_strength.as_str()) {
            self.line_strength = fixed.line_strength;
        }
        if !COLOR_AMOUNTS.contains(&self.color_amount.as_str()) {
            self.color_amount = fixed.color_amount;
        }
        if !ORNAMENTS.contains(&self.ornaments.as_str()) {
            self.ornaments = fixed.ornaments;
        }
        self
    }
}

impl Settings {
    pub fn load(dir: &Path) -> Self {
        let mut s: Settings = load(&dir.join("settings.json"));
        s.appearance = s.appearance.sanitized();
        // Once a settings file: the old default can't be told from Calibri Light picked by
        // hand, so either becomes the new one. (Unsaved, it's done again next time, which is
        // the same: nothing's been picked since.)
        if !std::mem::replace(&mut s.font_moved, true) && s.appearance.font == FORMER_FONT {
            s.appearance.font = default_font();
        }
        s.launcher_look = std::mem::take(&mut s.launcher_look).sanitized();
        if !crate::shell::CLOSES.contains(&s.launcher_close.as_str()) {
            s.launcher_close = default_launcher_close();
        }
        s.vitals = std::mem::take(&mut s.vitals).sanitized();
        s.cast_bar = std::mem::take(&mut s.cast_bar).sanitized();
        s.combat_text = crate::combattext::sanitized(std::mem::take(&mut s.combat_text));
        s.attack_direction = std::mem::take(&mut s.attack_direction).sanitized();
        s.status_effects = std::mem::take(&mut s.status_effects).sanitized();
        s.companion = std::mem::take(&mut s.companion).sanitized();
        s.target = std::mem::take(&mut s.target).sanitized();
        s.action_bar_look = std::mem::take(&mut s.action_bar_look).sanitized();
        s.pins_look = std::mem::take(&mut s.pins_look).sanitized();
        s.party_look = std::mem::take(&mut s.party_look).sanitized();
        s.adopt_party_cooldowns_by_class();
        s.party_cooldowns_look = std::mem::take(&mut s.party_cooldowns_look).sanitized();
        s.timer_pins = crate::widgets::clean_pins(std::mem::take(&mut s.timer_pins));
        // The one bar each class had, carried over to its bars once.
        if s.bars.is_empty() && !s.action_bars.is_empty() {
            s.bars = crate::actionbar::carried_over(&s.action_bars, &s.action_bar_look);
        }
        for bars in s.bars.values_mut() {
            bars.retain(|b, _| (1..=crate::actionbar::BARS).contains(b));
            for setup in bars.values_mut() {
                *setup = std::mem::take(setup).sanitized();
            }
        }
        if std::mem::take(&mut s.everyone) && s.scope == Scope::Mine {
            s.scope = Scope::Everyone;
        }
        if !REFRESH_RATES.contains(&s.refresh_ms) {
            s.refresh_ms = DEFAULT_REFRESH_MS;
        }
        // Side windows left open are widgets now (the history stays a window).
        for name in s.panels.take().unwrap_or_default() {
            if crate::widgets::WIDGETS.contains(&name.as_str()) && !s.widgets.contains(&name) {
                s.widgets.push(name);
            }
        }
        // (A system widget is on or off by a list of its own.)
        let system = |w: &String| crate::widgets::SYSTEM_WIDGETS.contains(&w.as_str());
        s.widgets.retain(|w| crate::widgets::WIDGETS.contains(&w.as_str()) && !system(w));
        s.system_widgets_off.retain(system);
        // Only what sounds has a volume; at 100 it's as one not set.
        let loudest = *crate::sounds::WIDGET_VOLUMES.end();
        s.sound_volumes.retain(|w, v| *v < loudest && crate::sounds::volume_ids().any(|x| x == *w));
        if !crate::farm::WINDOWS_MIN.contains(&s.farm_window_min) {
            s.farm_window_min = 0;
        }
        if !crate::grades::MODES.contains(&s.inspect_grades.as_str()) {
            s.inspect_grades = default_inspect_grades();
        }
        if !crate::grades::SYSTEMS.contains(&s.inspect_grading.as_str()) {
            s.inspect_grading = default_inspect_grading();
        }
        if !crate::legions::SOURCES.contains(&s.legion_members.as_str()) {
            s.legion_members = default_legion_members();
        }
        if !crate::market::is_source(&s.market_source) {
            s.market_source = default_market_source();
        }
        if s.market_world.is_some_and(|w| !crate::a2tracker::is_world(w)) {
            s.market_world = None;
        }
        s.market_favourites = crate::market::favourites_clean(std::mem::take(&mut s.market_favourites));
        s.market_pins = crate::marketpins::pins_clean(std::mem::take(&mut s.market_pins));
        s.market_alerts = crate::marketpins::alerts_clean(std::mem::take(&mut s.market_alerts));
        s.market_pins_look = std::mem::take(&mut s.market_pins_look).sanitized();
        if !HISTORY_KEEPS.contains(&s.history_keep) {
            s.history_keep = default_history_keep();
        }
        if !crate::farm::PER.contains(&s.farm_per.as_str()) {
            s.farm_per = default_farm_per();
        }
        // The rest that a hand-edited file or someone's setup can have out of range: each
        // as its own setting allows (a dummy run's length sizes what's kept of it).
        if !crate::dummy::RUN_LENGTHS.contains(&s.dummy_run_s) {
            s.dummy_run_s = default_dummy_run_s();
        }
        s.alert_lead_min = s.alert_lead_min.clamp(1, 60);
        s.hide_after_s = s.hide_after_s.min(600);
        s.meter_hide_after_s = s.meter_hide_after_s.map(|v| v.min(600));
        s.fading.retain(|w| crate::widgets::WIDGETS.contains(&w.as_str()));
        s.alerts = crate::widgets::clean_timer_ids(std::mem::take(&mut s.alerts), crate::widgets::MAX_TIMER_PICKS);
        s.timer_favourites = crate::widgets::clean_timer_ids(std::mem::take(&mut s.timer_favourites), crate::widgets::MAX_TIMER_PICKS);
        // Bars are by class code.
        s.bars.retain(|class, _| class.parse::<u32>().is_ok());
        s.death_popup = std::mem::take(&mut s.death_popup).sanitized();
        s
    }

    pub fn save(&self, dir: &Path) {
        save(&dir.join("settings.json"), self);
    }
}

/// How long remembered player names stay usable. Entity IDs only last a login; this
/// just stops a very old file from being trusted if your own ID ever came round again.
const KNOWN_PLAYERS_MAX_AGE_MS: u64 = 12 * 60 * 60 * 1000;

/// Players named during this login. The game names a player only when they come into
/// view (or you change zone), so without this a restarted meter would show everyone
/// already around you as a number.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct KnownPlayers {
    /// Your entity ID when these were seen: entity IDs only hold within one login.
    pub self_id: u64,
    pub saved_ms: u64,
    pub players: std::collections::BTreeMap<u64, String>,
}

impl KnownPlayers {
    pub fn load(dir: &Path) -> Self {
        load(&dir.join("players.json"))
    }

    pub fn save(&self, dir: &Path) {
        save(&dir.join("players.json"), self);
    }

    /// The names, if they're from the login you're in (same entity ID, not too old).
    pub fn for_login(self, self_id: u64, now_ms: u64) -> Option<std::collections::BTreeMap<u64, String>> {
        let fresh = now_ms.saturating_sub(self.saved_ms) <= KNOWN_PLAYERS_MAX_AGE_MS;
        (self.self_id == self_id && fresh && !self.players.is_empty()).then_some(self.players)
    }
}

/// Your character as last seen, so the meter can name you before the game says who you
/// are (it only does that at login, on a zone change, or when you first hit a real mob).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Profile {
    pub name: Option<String>,
    pub class_code: Option<u32>,
    #[serde(skip)]
    path: PathBuf,
    /// The login (your entity ID) this run has shown the name is yours on: the game named
    /// you so, or your class in a fight matched the one remembered. Not saved.
    #[serde(skip)]
    confirmed_for: Option<u64>,
}

impl Profile {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("profile.json");
        Profile { path: path.clone(), ..load(&path) }
    }

    /// Learns from a snapshot that knows your name, or fills in the remembered name when
    /// it doesn't (only if your class matches, so another character isn't mislabelled).
    /// Returns true when the remembered name was used.
    pub fn apply(&mut self, snap: &mut Snapshot) -> bool {
        let my_class = snap
            .encounter
            .as_ref()
            .and_then(|e| e.players.iter().find(|p| p.is_self))
            .and_then(|p| p.class_code);
        match &snap.self_name {
            Some(name) => {
                self.confirmed_for = snap.self_id;
                let class_code = my_class.or(if self.name.as_ref() == Some(name) { self.class_code } else { None });
                if self.name.as_ref() != Some(name) || self.class_code != class_code {
                    self.name = Some(name.clone());
                    self.class_code = class_code;
                    save(&self.path, self);
                }
                false
            }
            None => {
                let Some(name) = self.name.clone() else { return false };
                if snap.self_id.is_none() {
                    return false;
                }
                if my_class.is_some() && self.class_code.is_some() && my_class != self.class_code {
                    self.confirmed_for = None;
                    return false;
                }
                if my_class.is_some() && my_class == self.class_code {
                    self.confirmed_for = snap.self_id;
                }
                snap.self_name = Some(name.clone());
                if let Some(enc) = snap.encounter.as_mut() {
                    self.name_self_row(enc, &name);
                }
                true
            }
        }
    }

    /// The remembered name, if this login has shown it's yours (see `confirmed_for`): what
    /// is saved for a character by name when the game didn't say whose it was. A name that
    /// is only remembered may be the character before (the app started after you logged in
    /// on another), and is shown as yours till a fight says otherwise, but nothing is saved
    /// under it.
    pub fn confirmed_name(&self, self_id: Option<u64>) -> Option<&str> {
        self.name.as_deref().filter(|_| self_id.is_some() && self.confirmed_for == self_id)
    }

    /// Puts the remembered name on your row in a fight view, if it has no name yet.
    pub fn name_self_row(&self, enc: &mut EncounterView, name: &str) {
        for p in enc.players.iter_mut().filter(|p| p.is_self) {
            if p.name.starts_with("You (#") {
                p.name = name.to_string();
            }
        }
    }
}

/// Fights kept with their full analysis, boss fights and the rest each: every fight in the
/// history list. It was the newest 50 until 0.42.0, which left a fight in the list with
/// nothing to open (a raid night's pulls pushed the night before's out); they're saved
/// compressed now, about a ninth of the size, so all 200 take less room than 50 did.
const DETAILS_LIMIT: usize = HISTORY_LIMIT;

const INSTANCES_LIMIT: usize = 5000;
/// PvP sessions kept.
const PVP_LIMIT: usize = 300;

/// Field bosses as world maps last showed them, and names you gave them
/// (`fieldbosses.json`).
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct FieldBosses {
    #[serde(skip)]
    path: PathBuf,
    #[serde(default)]
    pub names: BTreeMap<u32, String>,
    #[serde(default)]
    pub bosses: BTreeMap<u32, meter_core::fieldboss::FieldBoss>,
    /// When each was last read from a world map (ms since 1970).
    #[serde(default)]
    pub seen_ms: BTreeMap<u32, u64>,
}

impl FieldBosses {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("fieldbosses.json");
        let mut f: Self = read_json(&path).unwrap_or_default();
        f.path = path;
        f
    }

    fn save(&self) {
        if let Ok(s) = serde_json::to_string_pretty(self) {
            write_atomic(&self.path, s);
        }
    }

    pub fn update(&mut self, seen: Vec<meter_core::fieldboss::FieldBoss>) {
        if seen.is_empty() {
            return;
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        for b in seen {
            self.seen_ms.insert(b.id, now);
            self.bosses.insert(b.id, b);
        }
        self.save();
    }

    pub fn rename(&mut self, id: u32, name: &str) {
        let name = name.trim();
        if name.is_empty() {
            self.names.remove(&id);
        } else {
            self.names.insert(id, name.chars().take(40).collect());
        }
        self.save();
    }
}

/// Content tickets and Abyss artifacts as the game last sent them, and the names you gave
/// tickets (`contents.json`). Kept so the world timers show them after a restart, until the
/// game sends them again (at login, entering the Abyss, opening its map).
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct KnownContents {
    #[serde(skip)]
    path: PathBuf,
    #[serde(default)]
    pub tickets: BTreeMap<u32, meter_core::contents::Ticket>,
    /// The names you gave tickets until v0.58.0: they're in `tickets.json` now, which takes
    /// them from here the first time.
    #[serde(default)]
    pub ticket_names: BTreeMap<u32, String>,
    /// When the tickets were last sent (ms since 1970).
    #[serde(default)]
    pub tickets_ms: u64,
    #[serde(default)]
    pub sieges: BTreeMap<u32, meter_core::contents::Siege>,
    #[serde(default)]
    pub artifacts: BTreeMap<u32, meter_core::contents::Artifact>,
    #[serde(default)]
    pub abyss_ms: u64,
    /// When and on which server each layer's artifacts were last sent (none for those kept
    /// before it was noted).
    #[serde(default)]
    pub abyss_seen: BTreeMap<u32, crate::corridor::LayerSeen>,
}

impl KnownContents {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("contents.json");
        let mut c: Self = read_json(&path).unwrap_or_default();
        c.path = path;
        c
    }

    fn save(&self) {
        if let Ok(s) = serde_json::to_string_pretty(self) {
            write_atomic(&self.path, s);
        }
    }

    pub fn update(&mut self, c: meter_core::meter::Contents) {
        if c == meter_core::meter::Contents::default() {
            return;
        }
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        if c.full_list {
            self.tickets.clear();
        }
        if !c.tickets.is_empty() {
            self.tickets.extend(c.tickets.into_iter().map(|t| (t.id, t)));
            self.tickets_ms = now;
        }
        if !c.sieges.is_empty() || !c.artifacts.is_empty() {
            self.sieges.extend(c.sieges.into_iter().map(|s| (s.event, s)));
            self.artifacts.extend(c.artifacts.into_iter().map(|a| (a.id, a)));
            self.abyss_ms = now;
        }
        self.save();
    }
}

/// PvP sessions, oldest first (`pvp.jsonl`).
pub struct PvpLog {
    path: PathBuf,
    sessions: Vec<meter_core::pvp::PvpSession>,
}

impl PvpLog {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("pvp.jsonl");
        let (mut sessions, lines): (Vec<meter_core::pvp::PvpSession>, usize) = read_lines(&path);
        let extra = sessions.len().saturating_sub(PVP_LIMIT);
        sessions.drain(..extra);
        // Older sessions than are kept: off the file too.
        if extra > 0 {
            rewrite_lines(&path, &sessions, lines > sessions.len() + extra);
        }
        Self { path, sessions }
    }

    pub fn record(&mut self, s: meter_core::pvp::PvpSession) {
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let (Ok(line), Ok(mut f)) = (serde_json::to_string(&s), OpenOptions::new().create(true).append(true).open(&self.path)) {
            let _ = writeln!(f, "{line}");
        }
        self.sessions.push(s);
        let extra = self.sessions.len().saturating_sub(2 * PVP_LIMIT);
        if extra > 0 {
            self.sessions.drain(..extra + PVP_LIMIT);
            rewrite_lines(&self.path, &self.sessions, false);
        }
    }

    /// Newest first.
    pub fn list(&self) -> Vec<meter_core::pvp::PvpSession> {
        self.sessions.iter().rev().cloned().collect()
    }

    pub fn clear(&mut self) {
        self.sessions.clear();
        let _ = fs::remove_file(&self.path);
    }
}

/// Dungeon runs as the game reported them: when you entered, when the countdown ended and
/// when it was completed. Kept in `instances.jsonl`, one line per change (the last line for
/// an entry wins).
pub struct Instances {
    path: PathBuf,
    by_entered: BTreeMap<u64, meter_core::dungeon::Instance>,
}

impl Instances {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("instances.jsonl");
        let (changes, lines): (Vec<meter_core::dungeon::Instance>, usize) = read_lines(&path);
        let read = changes.len();
        let mut by_entered: BTreeMap<u64, meter_core::dungeon::Instance> = changes.into_iter().map(|i| (i.entered_us, i)).collect();
        while by_entered.len() > INSTANCES_LIMIT {
            by_entered.pop_first();
        }
        // A line per change: once the file is mostly superseded lines, just the runs.
        if read > 2 * by_entered.len() + 50 {
            rewrite_lines(&path, by_entered.values(), lines > read);
        }
        Self { path, by_entered }
    }

    /// Saves a dungeon run's progress (stays without a countdown aren't dungeons).
    pub fn record(&mut self, i: meter_core::dungeon::Instance) {
        if i.started_us.is_none() || self.by_entered.get(&i.entered_us) == Some(&i) {
            return;
        }
        self.by_entered.insert(i.entered_us, i);
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let (Ok(line), Ok(mut f)) = (serde_json::to_string(&i), OpenOptions::new().create(true).append(true).open(&self.path)) {
            let _ = writeln!(f, "{line}");
        }
    }

    pub fn get(&self, entered_us: u64) -> Option<&meter_core::dungeon::Instance> {
        self.by_entered.get(&entered_us)
    }

    /// Forgets every dungeon run but the one entered at `keep` (the one you're in).
    pub fn clear_except(&mut self, keep: Option<u64>) {
        self.by_entered.retain(|entered, _| Some(*entered) == keep);
        let lines: String = self
            .by_entered
            .values()
            .filter_map(|i| serde_json::to_string(i).ok())
            .map(|l| l + "
")
            .collect();
        if lines.is_empty() {
            let _ = fs::remove_file(&self.path);
        } else {
            write_atomic(&self.path, lines);
        }
    }
}

/// Full analyses of the fights in the history, one file each in `fights/`, named by when
/// they ended: `<ms>.boss.json.gz` for a boss fight, `<ms>.json.gz` for the rest (gzipped
/// JSON). Ones saved before 0.42.0 are plain `.json`, and still read.
pub struct FightDetails {
    dir: PathBuf,
    /// How many are kept, boss fights and the rest each: as many as the history keeps.
    keep: std::sync::atomic::AtomicUsize,
    /// The fights saved (when each ended, and whether it was a boss fight), read from the
    /// folder once and kept up from then on. The history's list asks of every fight
    /// whether it has one, every couple of seconds: with thousands of fights that was
    /// thousands of looks at the disk, and each fight saved read the whole folder.
    saved: std::sync::Mutex<Option<std::collections::BTreeSet<(u64, bool)>>>,
}

/// A saved analysis's file name, taken apart: when the fight ended and whether it was a
/// boss fight. None for anything else in the folder.
fn saved_fight(name: &str) -> Option<(u64, bool)> {
    let stem = name.strip_suffix(".gz").unwrap_or(name).strip_suffix(".json")?;
    let (stamp, boss) = stem.strip_suffix(".boss").map_or((stem, false), |s| (s, true));
    Some((stamp.parse().ok()?, boss))
}

impl FightDetails {
    pub fn new(config_dir: &Path) -> Self {
        Self {
            dir: config_dir.join("fights"),
            keep: std::sync::atomic::AtomicUsize::new(DETAILS_LIMIT),
            saved: std::sync::Mutex::new(None),
        }
    }

    /// The fights saved, read from the folder the first time.
    fn saved(&self) -> std::sync::MutexGuard<'_, Option<std::collections::BTreeSet<(u64, bool)>>> {
        let mut saved = self.saved.lock().unwrap_or_else(|e| e.into_inner());
        if saved.is_none() {
            let listed = fs::read_dir(&self.dir).map(|entries| entries.flatten().filter_map(|e| saved_fight(e.file_name().to_str()?)).collect()).unwrap_or_default();
            *saved = Some(listed);
        }
        saved
    }

    /// Keeps this many from now on (and drops what's beyond them now); 0 keeps them all.
    pub fn set_keep(&self, keep: usize) {
        self.keep.store(limit_of(keep), std::sync::atomic::Ordering::Relaxed);
        self.prune();
    }

    fn file(&self, ended_ms: u64, boss: bool) -> PathBuf {
        self.dir.join(if boss { format!("{ended_ms}.boss.json.gz") } else { format!("{ended_ms}.json.gz") })
    }

    /// The fight's file, whichever kind it was saved as (compressed or, by an older
    /// version, plain).
    fn path(&self, ended_ms: u64) -> Option<PathBuf> {
        [true, false]
            .into_iter()
            .flat_map(|boss| {
                let gz = self.file(ended_ms, boss);
                let plain = gz.with_extension("");
                [gz, plain]
            })
            .find(|p| p.is_file())
    }

    /// `boss`: the fight was against a boss, kept apart from the rest.
    pub fn save(&self, ended_ms: u64, analysis: &Analysis, boss: bool) {
        if fs::create_dir_all(&self.dir).is_err() {
            return;
        }
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        if serde_json::to_writer(&mut gz, analysis).is_ok() {
            if let Ok(bytes) = gz.finish() {
                // Not a name `clear` or `prune` take for a fight, should it be left behind.
                let tmp = self.dir.join(format!("{ended_ms}.tmp"));
                if fs::write(&tmp, bytes).is_ok() && fs::rename(&tmp, self.file(ended_ms, boss)).is_ok() {
                    if let Some(saved) = self.saved().as_mut() {
                        saved.insert((ended_ms, boss));
                    }
                }
            }
        }
        self.prune();
    }

    /// A saved fight's analysis, corrected: replaces the one saved under `ended_ms` (if it's
    /// still kept), whichever kind that was saved as.
    pub fn replace(&self, ended_ms: u64, analysis: &Analysis, boss: bool) {
        if !self.has(ended_ms) {
            return;
        }
        let other = self.file(ended_ms, !boss);
        let _ = fs::remove_file(other.with_extension(""));
        let _ = fs::remove_file(other);
        if let Some(saved) = self.saved().as_mut() {
            saved.remove(&(ended_ms, !boss));
        }
        self.save(ended_ms, analysis, boss);
    }

    pub fn load(&self, ended_ms: u64) -> Option<Analysis> {
        let path = self.path(ended_ms)?;
        let mut bytes = fs::read(&path).ok()?;
        if path.extension().is_some_and(|e| e == "gz") {
            let mut json = Vec::new();
            GzDecoder::new(bytes.as_slice()).read_to_end(&mut json).ok()?;
            bytes = json;
        }
        serde_json::from_slice(&bytes).ok()
    }

    pub fn has(&self, ended_ms: u64) -> bool {
        self.saved().as_ref().is_some_and(|s| s.contains(&(ended_ms, false)) || s.contains(&(ended_ms, true)))
    }

    /// Deletes every saved analysis.
    pub fn clear(&self) {
        let Ok(entries) = fs::read_dir(&self.dir) else { return };
        for e in entries.flatten() {
            if e.file_name().to_str().is_some_and(|n| saved_fight(n).is_some()) {
                let _ = fs::remove_file(e.path());
            }
        }
        // Read again when next asked (nothing, unless a file couldn't be deleted).
        *self.saved.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// Keeps the newest boss fights and as many others, as many as the history keeps.
    /// From the list kept of them: the folder is only read when there's one to delete.
    fn prune(&self) {
        let gone: Vec<(u64, bool)> = {
            let mut guard = self.saved();
            let Some(saved) = guard.as_mut() else { return };
            let listed: Vec<(u64, bool)> = saved.iter().copied().collect();
            let drop = beyond_limit(&listed, self.keep.load(std::sync::atomic::Ordering::Relaxed), |(_, boss)| *boss);
            let gone: Vec<(u64, bool)> = listed.into_iter().zip(drop).filter(|(_, d)| *d).map(|(f, _)| f).collect();
            for f in &gone {
                saved.remove(f);
            }
            gone
        };
        // Whichever way each was saved (compressed or, by an older version, plain).
        for (ended_ms, boss) in gone {
            let gz = self.file(ended_ms, boss);
            let _ = fs::remove_file(gz.with_extension(""));
            let _ = fs::remove_file(gz);
        }
    }
}

/// A finished fight, as saved.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fight {
    /// When it ended (ms since the Unix epoch).
    pub ended_ms: u64,
    pub self_name: Option<String>,
    pub view: EncounterView,
    /// An older fight, kept without each player's skills (most of a fight's size): the
    /// history's line for it, its deaths and its boss's casts are all there, and its
    /// saved analysis has the rest.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub slim: bool,
}

impl Fight {
    fn make_slim(&mut self) {
        for row in self.view.players.iter_mut().chain(&mut self.view.healing).chain(&mut self.view.taken) {
            row.skills = Vec::new();
        }
        self.slim = true;
    }
}

/// Your best against one boss.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Best {
    /// Your highest DPS in a kill, and when that fight ended (ms since 1970).
    pub dps: f64,
    pub dps_ms: u64,
    /// The fastest kill (the fight's length), and when it ended.
    pub kill_s: f64,
    pub kill_ms: u64,
    pub kills: u32,
}

/// Your bests against each boss, per character as Questlog keeps them (`bests.json`), from
/// every kill you were in. Kept apart from the history, which only keeps the last fights.
pub struct Bests {
    path: PathBuf,
    /// Character name -> mob type -> best. Bests saved before they were per character
    /// are under "" and count for any character without its own.
    by_character: BTreeMap<String, BTreeMap<u32, Best>>,
}

#[derive(Serialize, Deserialize)]
struct BestsFile {
    characters: BTreeMap<String, BTreeMap<u32, Best>>,
}

impl Bests {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("bests.json");
        let text = fs::read_to_string(&path).unwrap_or_default();
        let by_character = match serde_json::from_str::<BestsFile>(&text) {
            Ok(f) => f.characters,
            // The first version: one map by mob type.
            Err(_) => match serde_json::from_str::<BTreeMap<u32, Best>>(&text) {
                Ok(old) => BTreeMap::from([(String::new(), old)]),
                Err(_) => {
                    if !text.is_empty() {
                        set_aside(&path);
                    }
                    BTreeMap::new()
                }
            },
        };
        Self { path, by_character }
    }

    fn save(&self) {
        let file = BestsFile { characters: self.by_character.clone() };
        if let Ok(s) = serde_json::to_string_pretty(&file) {
            write_atomic(&self.path, s);
        }
    }

    /// Your best against `boss` as `character` (or from before bests were per character).
    pub fn get(&self, character: Option<&str>, boss: u32) -> Option<Best> {
        [character.unwrap_or(""), ""].iter().find_map(|c| self.by_character.get(*c)?.get(&boss).copied())
    }

    /// Counts a finished fight if it was a boss kill you were in.
    pub fn record(&mut self, view: &EncounterView, ended_ms: u64, character: Option<&str>) {
        let (Some(boss), true, Some(FightEnd::Kill)) = (view.target_type, view.target_boss, view.end) else { return };
        let Some(me) = view.players.iter().find(|p| p.is_self).filter(|p| p.dps > 0.0) else { return };
        let b = self
            .by_character
            .entry(character.unwrap_or("").to_string())
            .or_default()
            .entry(boss)
            .or_insert(Best { dps: 0.0, dps_ms: 0, kill_s: f64::INFINITY, kill_ms: 0, kills: 0 });
        b.kills += 1;
        if me.dps > b.dps {
            (b.dps, b.dps_ms) = (me.dps, ended_ms);
        }
        if view.duration_s < b.kill_s {
            (b.kill_s, b.kill_ms) = (view.duration_s, ended_ms);
        }
        self.save();
    }

    pub fn clear(&mut self) {
        self.by_character.clear();
        let _ = fs::remove_file(&self.path);
    }
}

/// One boss's attempts as one character.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Tally {
    pub kills: u32,
    pub wipes: u32,
    /// When the first and the latest attempt ended (ms since 1970).
    pub first_ms: u64,
    pub last_ms: u64,
    /// The first kill, when.
    #[serde(default)]
    pub first_kill_ms: Option<u64>,
    /// The fastest kill (the fight's length).
    #[serde(default)]
    pub fastest_kill_s: Option<f64>,
    /// The best wipe: the lowest the boss got (a share of its HP), and when it ended.
    #[serde(default)]
    pub best_wipe: Option<f64>,
    #[serde(default)]
    pub best_wipe_ms: u64,
    /// Time in its fights, seconds.
    #[serde(default)]
    pub fight_s: f64,
    /// Where the latest try that says so was: its map, and the game's name for the dungeon.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_event: Option<String>,
}

impl Tally {
    pub fn attempts(&self) -> u32 {
        self.kills + self.wipes
    }
}

/// Every boss kill and wipe, per character and boss (`attempts.json`): how many tries a
/// boss took, and the best of the wipes. Kept apart from the history, which only keeps the
/// last fights, and not cleared with it.
pub struct Attempts {
    path: PathBuf,
    /// Character name ("" when it wasn't known) -> boss mob type -> its attempts.
    by_character: BTreeMap<String, BTreeMap<u32, Tally>>,
}

#[derive(Serialize, Deserialize)]
struct AttemptsFile {
    characters: BTreeMap<String, BTreeMap<u32, Tally>>,
}

/// One cast a boss has been seen to make, as the meter saw it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SeenCast {
    /// Its longest cast time, and the longest from going off to landing (the areas it
    /// marked on the ground), in ms.
    pub cast_ms: u32,
    pub lands_ms: u32,
    /// How many times, in how many fights, and when last (ms since 1970).
    pub seen: u32,
    pub fights: u32,
    pub last_ms: u64,
}

/// Every boss's distinct casts, from the fights the meter has seen (`boss-casts.json`): the
/// game data doesn't say which skills a boss has, so this is what the boss casts window
/// lists to set up.
pub struct BossCastBook {
    path: PathBuf,
    /// Boss mob type -> skill -> what's been seen of it.
    pub bosses: BTreeMap<u32, BTreeMap<u32, SeenCast>>,
}

impl BossCastBook {
    /// Loads `boss-casts.json`; with none yet, goes over the fights in `history` (so the
    /// bosses fought before this was kept are there too) and saves them.
    pub fn load(dir: &Path, history: &History) -> Self {
        let path = dir.join("boss-casts.json");
        let saved = read_json::<BTreeMap<u32, BTreeMap<u32, SeenCast>>>(&path);
        let mut b = Self { path, bosses: saved.clone().unwrap_or_default() };
        if saved.is_none() {
            for f in &history.fights {
                b.count(&f.view, f.ended_ms);
            }
            if !b.bosses.is_empty() {
                b.save();
            }
        }
        b
    }

    fn save(&self) {
        if let Ok(s) = serde_json::to_string(&self.bosses) {
            write_atomic(&self.path, s);
        }
    }

    fn count(&mut self, view: &EncounterView, ended_ms: u64) -> bool {
        let mut fight: BTreeMap<(u32, u32), ()> = BTreeMap::new();
        for c in &view.boss_casts {
            let Some(boss) = c.boss_type else { continue };
            let seen = self.bosses.entry(boss).or_default().entry(c.skill).or_default();
            seen.cast_ms = seen.cast_ms.max(c.cast_ms);
            seen.lands_ms = seen.lands_ms.max(c.lands_ms);
            seen.seen += 1;
            seen.last_ms = seen.last_ms.max(ended_ms);
            if fight.insert((boss, c.skill), ()).is_none() {
                seen.fights += 1;
            }
        }
        !fight.is_empty()
    }

    /// Adds a finished fight's boss casts, and saves if it had any.
    pub fn record(&mut self, view: &EncounterView, ended_ms: u64) {
        if self.count(view, ended_ms) {
            self.save();
        }
    }
}

impl Attempts {
    /// Loads `attempts.json`; with none yet, counts the fights in `history` (so the tries
    /// before this was kept count too) and saves them.
    pub fn load(dir: &Path, history: &History) -> Self {
        let path = dir.join("attempts.json");
        let saved = read_json::<AttemptsFile>(&path);
        let mut a = Self { path, by_character: saved.as_ref().map(|f| f.characters.clone()).unwrap_or_default() };
        if saved.is_none() {
            for f in &history.fights {
                a.count(&f.view, f.ended_ms, f.self_name.as_deref());
            }
            if !a.by_character.is_empty() {
                a.save();
            }
        }
        a
    }

    fn save(&self) {
        let file = AttemptsFile { characters: self.by_character.clone() };
        if let Ok(s) = serde_json::to_string_pretty(&file) {
            write_atomic(&self.path, s);
        }
    }

    /// Counts a finished fight if it was a boss kill or wipe; true if it counted.
    fn count(&mut self, view: &EncounterView, ended_ms: u64, character: Option<&str>) -> bool {
        let (Some(boss), true) = (view.target_type, view.target_boss) else { return false };
        let kill = match view.end {
            Some(FightEnd::Kill) => true,
            Some(FightEnd::Wipe) => false,
            _ => return false,
        };
        let t = self.by_character.entry(character.unwrap_or("").to_string()).or_default().entry(boss).or_default();
        if t.attempts() == 0 || ended_ms < t.first_ms {
            t.first_ms = ended_ms;
        }
        if ended_ms >= t.last_ms && (view.map.is_some() || view.map_event.is_some()) {
            // (Without a name on the map it was on already, the name it had is still right.)
            if view.map_event.is_some() || view.map != t.map {
                t.map_event.clone_from(&view.map_event);
            }
            t.map = view.map;
        }
        t.last_ms = t.last_ms.max(ended_ms);
        t.fight_s += view.duration_s;
        if kill {
            t.kills += 1;
            if t.first_kill_ms.is_none_or(|ms| ended_ms < ms) {
                t.first_kill_ms = Some(ended_ms);
            }
            if t.fastest_kill_s.is_none_or(|s| view.duration_s < s) {
                t.fastest_kill_s = Some(view.duration_s);
            }
        } else {
            t.wipes += 1;
            if let Some(low) = view.target_low_hp {
                if t.best_wipe.is_none_or(|b| low < b) {
                    (t.best_wipe, t.best_wipe_ms) = (Some(low), ended_ms);
                }
            }
        }
        true
    }

    /// Counts a finished fight if it was a boss kill or wipe, and saves.
    pub fn record(&mut self, view: &EncounterView, ended_ms: u64, character: Option<&str>) {
        if self.count(view, ended_ms, character) {
            self.save();
        }
    }

    /// `character`'s attempts at `boss`.
    pub fn get(&self, character: Option<&str>, boss: u32) -> Option<&Tally> {
        self.by_character.get(character.unwrap_or(""))?.get(&boss)
    }

    /// Every character's attempts: name ("" when it wasn't known) -> boss -> attempts.
    pub fn all(&self) -> &BTreeMap<String, BTreeMap<u32, Tally>> {
        &self.by_character
    }

    /// Forgets `character`'s attempts.
    pub fn clear(&mut self, character: &str) {
        if self.by_character.remove(character).is_some() {
            self.save();
        }
    }
}

/// Each character's pets: level and souls toward the next one (`pets.json`), so a meter
/// started after the game sent its pet list (at login, entering or leaving a dungeon, and
/// some other moves) still knows them.
pub struct PetBook {
    path: PathBuf,
    by_character: BTreeMap<String, meter_core::pets::PetState>,
    /// The meter's pet revision last saved.
    saved: u64,
}

impl PetBook {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("pets.json");
        let by_character = read_json(&path).unwrap_or_default();
        Self { path, by_character, saved: 0 }
    }

    /// A pet's level as your characters last had it, the highest of them (pets are a
    /// collection your characters share): 0 when none has it.
    pub fn level(&self, pet: u32) -> u32 {
        self.by_character.values().filter_map(|s| s.levels.get(&pet).copied()).max().unwrap_or(0)
    }

    /// A pet's souls toward its next level, as the character with it highest last had them.
    pub fn souls(&self, pet: u32) -> u32 {
        self.by_character
            .values()
            .max_by_key(|s| s.levels.get(&pet).copied().unwrap_or(0))
            .and_then(|s| s.souls.get(&pet).copied())
            .unwrap_or(0)
    }

    /// Hands a saved state to a meter that doesn't know your pets yet, and saves its state
    /// when it has changed.
    pub fn sync(&mut self, character: &str, pets: &mut meter_core::pets::Pets) {
        if !pets.known() {
            if let Some(state) = self.by_character.get(character) {
                pets.seed(state);
                self.saved = pets.revision();
            }
            return;
        }
        if pets.revision() == self.saved {
            return;
        }
        if let Some(state) = pets.state() {
            self.by_character.insert(character.to_string(), state);
            self.saved = pets.revision();
            if let Ok(s) = serde_json::to_string(&self.by_character) {
                write_atomic(&self.path, s);
            }
        }
    }
}

/// Each character's skins and wings (`collection.json`), so a meter started after the game
/// sent its lists (at login) still knows them.
pub struct CollectionBook {
    path: PathBuf,
    by_character: BTreeMap<String, meter_core::collection::CollectionState>,
    /// The meter's collection revision last saved.
    saved: u64,
}

impl CollectionBook {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("collection.json");
        let by_character = read_json(&path).unwrap_or_default();
        Self { path, by_character, saved: 0 }
    }

    /// Whether any character's skins (or wings) are known.
    pub fn skins_known(&self) -> bool {
        self.by_character.values().any(|s| s.skins_known)
    }

    pub fn wings_known(&self) -> bool {
        self.by_character.values().any(|s| s.wings_known)
    }

    pub fn decorations_known(&self) -> bool {
        self.by_character.values().any(|s| s.decorations_known)
    }

    /// A Pantheon decoration one of your characters has: the slot it's placed in (0: not
    /// placed; the highest, if more than one has it).
    pub fn decoration(&self, id: u32) -> Option<u8> {
        self.by_character.values().filter_map(|s| s.decorations.get(&id).copied()).max()
    }

    /// A skin is yours when any of your characters has it (as pets, a collection they share
    /// as far as the black market goes), and the most the game has counted of it.
    pub fn skin(&self, skin: u32) -> Option<u16> {
        self.by_character.values().filter_map(|s| s.skins.get(&skin).copied()).max()
    }

    /// A wing's highest enchant level among your characters, when one has it.
    pub fn wing(&self, wing: u32) -> Option<u8> {
        self.by_character.values().filter_map(|s| s.wings.get(&wing).copied()).max()
    }

    /// Every skin any character has.
    pub fn skins(&self) -> BTreeMap<u32, u16> {
        let mut all = BTreeMap::new();
        for s in self.by_character.values() {
            for (k, n) in &s.skins {
                let e = all.entry(*k).or_insert(0);
                *e = (*e).max(*n);
            }
        }
        all
    }

    /// The characters whose collection is known, and which.
    pub fn characters(&self) -> Vec<String> {
        self.by_character.keys().cloned().collect()
    }

    /// Hands a saved state to a meter that doesn't know your collection yet, and saves its
    /// state when it has changed.
    pub fn sync(&mut self, character: &str, c: &mut meter_core::collection::Collection) {
        if !c.known() {
            if let Some(state) = self.by_character.get(character) {
                c.seed(state);
                self.saved = c.revision();
            }
            return;
        }
        if c.revision() == self.saved {
            return;
        }
        if let Some(state) = c.state() {
            self.by_character.insert(character.to_string(), state);
            self.saved = c.revision();
            if let Ok(s) = serde_json::to_string(&self.by_character) {
                write_atomic(&self.path, s);
            }
        }
    }
}

/// One line of the history list.
#[derive(Debug, Clone, Serialize)]
pub struct FightSummary {
    /// The fight's number (pass to `history_fight`): its own for as long as the app runs,
    /// whatever older fights are dropped meanwhile (it used to be its place in the list,
    /// which moved once the history was full).
    pub index: usize,
    pub started_ms: u64,
    pub ended_ms: u64,
    pub target: Option<String>,
    /// The main target's mob type.
    pub target_type: Option<u32>,
    /// When you entered the map it was on (the same for a dungeon run's fights).
    pub instance_us: Option<u64>,
    /// That map, and the game's name for the dungeon it is: what says where the fight was
    /// (see [`crate::gamedata::GameData::place_of`]). The page has no use for them.
    #[serde(skip)]
    pub map: Option<u32>,
    #[serde(skip)]
    pub map_event: Option<String>,
    pub target_boss: bool,
    pub duration_s: f64,
    pub total_damage: u64,
    pub total_dps: f64,
    pub players: usize,
    pub my_dps: Option<f64>,
    #[serde(skip)]
    pub my_damage: Option<u64>,
    /// A full analysis is saved for it (the newest fights only).
    pub has_details: bool,
    /// Where it was, when that's a dungeon (filled in by [`crate::runs`]).
    pub dungeon: Option<crate::runs::Place>,
    /// The dungeon run it's part of: a position in the list's runs.
    pub run: Option<usize>,
    /// How it ended (unknown for fights saved before this was read).
    pub end: Option<FightEnd>,
    /// Deaths of the players shown.
    pub deaths: usize,
    /// Your best DPS against its boss, or its fastest kill (filled in for the list).
    pub best_dps: bool,
    pub fastest: bool,
    /// How low its target got (a share of its HP; 0 when killed), when known.
    pub low_hp: Option<f64>,
    /// Your best wipe against its boss: it got lowest (filled in for the list).
    pub best_try: bool,
}

pub struct History {
    path: PathBuf,
    fights: Vec<Fight>,
    /// Each fight's number, beside it: given as it's loaded or saved, rising, never used
    /// again while the app runs. What the windows name a fight by (see [`FightSummary`]).
    numbers: Vec<usize>,
    next_number: usize,
    /// Lines in the file, and whether some couldn't be read (by this version).
    on_disk: usize,
    unread: bool,
    /// How many fights are kept, boss fights and the rest each.
    keep: usize,
    /// Fights made slim since the file was last rewritten (it still has them whole).
    stale: usize,
}

impl History {
    /// The history as it was before how much it keeps was a setting: the newest
    /// [`HISTORY_LIMIT`] of each kind, all whole.
    #[cfg(test)]
    pub fn load(dir: &Path) -> Self {
        Self::load_keeping(dir, HISTORY_LIMIT)
    }

    /// Loads the history, keeping the newest `keep` boss fights and as many others (0:
    /// every fight).
    pub fn load_keeping(dir: &Path, keep: usize) -> Self {
        let path = dir.join("history.jsonl");
        let (fights, lines): (Vec<Fight>, usize) = read_lines(&path);
        let read = fights.len();
        let mut history = Self { path, fights, numbers: (0..read).collect(), next_number: read, on_disk: lines, unread: lines > read, keep: limit_of(keep), stale: 0 };
        history.trim();
        // Fights older than are kept, and ones kept slim now: off the file too.
        if read > history.fights.len() || history.stale > 0 {
            history.compact();
        }
        history
    }

    /// Keeps this many from now on, boss fights and the rest each (0: every fight): fewer
    /// drops the oldest now, from the file too.
    pub fn set_keep(&mut self, keep: usize) {
        self.keep = limit_of(keep);
        let before = self.fights.len();
        self.trim();
        if self.fights.len() < before {
            self.compact();
        }
    }

    /// Rewrites the file with the fights kept (see [`rewrite_lines`]).
    fn compact(&mut self) {
        rewrite_lines(&self.path, &self.fights, self.unread);
        self.on_disk = self.fights.len();
        self.unread = false;
        self.stale = 0;
    }

    /// Keeps the newest boss fights and as many others, as many as it's set to (their
    /// numbers with them), the newest [`HISTORY_LIMIT`] of each whole and the rest slim.
    fn trim(&mut self) {
        let drop = beyond_limit(&self.fights, self.keep, |f| f.view.target_boss);
        let mut d = drop.iter();
        self.fights.retain(|_| !d.next().copied().unwrap_or(false));
        let mut d = drop.iter();
        self.numbers.retain(|_| !d.next().copied().unwrap_or(false));
        let old = beyond_limit(&self.fights, HISTORY_LIMIT, |f| f.view.target_boss);
        for (f, _) in self.fights.iter_mut().zip(old).filter(|(f, old)| *old && !f.slim) {
            f.make_slim();
            self.stale += 1;
        }
    }

    pub fn push(&mut self, fight: Fight) {
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(line) = serde_json::to_string(&fight) {
            if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.path) {
                let _ = writeln!(f, "{line}");
                self.on_disk += 1;
            }
        }
        self.fights.push(fight);
        self.numbers.push(self.next_number);
        self.next_number += 1;
        self.trim();
        // Rewritten now and then: without the fights dropped, and with the ones that
        // have grown old slim.
        if self.on_disk > self.fights.len() + HISTORY_LIMIT || self.stale >= HISTORY_LIMIT {
            self.compact();
        }
    }

    /// A saved fight, corrected: the one fight saved as ended at `ended_ms` gets `view`
    /// (and keeps its key, number and name), on disk too. None or more than one such fight:
    /// nothing changes. True if it was replaced. No other fight is dropped for it (the next
    /// fight trims as ever).
    pub fn replace(&mut self, ended_ms: u64, view: EncounterView) -> bool {
        let mut at = self.fights.iter().enumerate().filter(|(_, f)| f.ended_ms == ended_ms).map(|(i, _)| i);
        let (Some(i), None) = (at.next(), at.next()) else { return false };
        let f = &mut self.fights[i];
        f.view = view;
        if f.slim {
            f.make_slim();
        }
        self.compact();
        true
    }

    pub fn len(&self) -> usize {
        self.fights.len()
    }

    /// How many boss fights and how many other fights it has, and how many of each it
    /// keeps (0: every one, so it's never full): at that many, the oldest of the kind
    /// goes with each new one.
    pub fn filled(&self) -> (usize, usize, usize) {
        let bosses = self.fights.iter().filter(|f| f.view.target_boss).count();
        (bosses, self.fights.len() - bosses, if self.keep == usize::MAX { 0 } else { self.keep })
    }

    /// The newest `most` fights, newest first, and the rest of the dungeon run the last
    /// of them is in (a page that ended inside a run showed the run short of its older
    /// fights). `details` says which have a saved analysis.
    pub fn summaries(&self, details: &FightDetails, most: usize) -> Vec<FightSummary> {
        let mut run: Option<u64> = None;
        self.fights
            .iter()
            .zip(&self.numbers)
            .rev()
            .enumerate()
            .take_while(|(i, (f, _))| {
                let same_run = f.view.instance_us.is_some() && f.view.instance_us == run;
                run = f.view.instance_us;
                *i < most || same_run
            })
            .map(|(_, (f, &index))| FightSummary {
                index,
                started_ms: f.view.start_us / 1000,
                ended_ms: f.ended_ms,
                target: f.view.target.clone(),
                target_type: f.view.target_type,
                instance_us: f.view.instance_us,
                map: f.view.map,
                map_event: f.view.map_event.clone(),
                target_boss: f.view.target_boss,
                duration_s: f.view.duration_s,
                total_damage: f.view.total_damage,
                total_dps: f.view.total_dps,
                players: f.view.players.len(),
                my_dps: f.view.players.iter().find(|p| p.is_self).map(|p| p.dps),
                my_damage: f.view.players.iter().find(|p| p.is_self).map(|p| p.damage),
                has_details: details.has(f.ended_ms),
                dungeon: None,
                run: None,
                end: f.view.end,
                deaths: f.view.deaths.len(),
                best_dps: false,
                fastest: false,
                low_hp: f.view.target_low_hp,
                best_try: false,
            })
            .collect()
    }

    /// Fills in how low each boss got, for boss fights saved before that was kept, from
    /// their saved analysis (the newest fights have one).
    pub fn fill_low_hp(&mut self, details: &FightDetails) {
        // Only the fights kept whole: an older one had its turn, and reading thousands of
        // analyses at every start for the ones whose HP was never seen would be slow.
        for f in self.fights.iter_mut().filter(|f| !f.slim && f.view.target_boss && f.view.target_low_hp.is_none()) {
            let Some(a) = details.load(f.ended_ms) else { continue };
            let Some(hp) = a.target_hp.iter().find(|h| Some(h.target) == f.view.target_id && h.max > 0) else { continue };
            let Some(low) = hp.samples.iter().map(|p| p.hp).min() else { continue };
            f.view.target_low_hp = Some(if f.view.end == Some(FightEnd::Kill) { 0.0 } else { low as f64 / hp.max as f64 });
        }
    }

    /// The fight with this number (a summary's `index`); none once it's been dropped.
    pub fn fight(&self, index: usize) -> Option<&Fight> {
        let at = self.numbers.binary_search(&index).ok()?;
        self.fights.get(at)
    }

    pub fn newest_first(&self) -> impl Iterator<Item = &Fight> {
        self.fights.iter().rev()
    }

    pub fn clear(&mut self) {
        self.fights.clear();
        self.numbers.clear();
        let _ = fs::remove_file(&self.path);
        (self.on_disk, self.unread) = (0, false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_whole_https_address_is_opened() {
        // With a query too: the reason it isn't handed to `explorer`.
        assert!(web_address("https://a2-tracker.com/item/100000001?server=1301&tab=history"));
        assert!(web_address("https://daevaos.com/market?server=GLOBAL_EU%3A1301&q=Wrathful%20Will"));
        for no in ["", "https://", "http://a2-tracker.com/", "C:\\Windows", "file:///C:/x", "https://a.example/ b", "https://a.example/\"x", "https://a.example/\n"] {
            assert!(!web_address(no), "{no:?}");
            assert!(open_in_browser(no).is_err(), "{no:?}");
        }
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let d = std::env::temp_dir().join(format!("meter-store-{tag}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn snap(self_name: Option<&str>, class: Option<u32>) -> Snapshot {
        serde_json::from_value::<EncounterView>(serde_json::json!({
            "active": true, "duration_s": 10.0, "total_damage": 100, "total_dps": 10.0,
            "target": null, "target_id": null, "target_type": null, "target_count": 1,
            "start_us": 0, "end_us": 10_000_000,
            "players": [{ "id": 3199, "name": "You (#3199)", "is_self": true, "class_code": class,
                "class_name": null, "damage": 100, "dps": 10.0, "share": 1.0, "hits": 1, "max_hit": 100,
                "skills": [] }]
        }))
        .map(|view| Snapshot {
            self_name: self_name.map(str::to_string),
            self_id: Some(3199),
            scope: Scope::Mine,
            party_size: 0,
            party: Vec::new(),
            target: None,
            in_combat: false,
            encounter: Some(view),
            encounters_completed: 0,
        })
        .unwrap()
    }

    #[test]
    fn known_players_only_come_back_for_the_same_login() {
        let dir = temp_dir("players");
        assert_eq!(KnownPlayers::load(&dir).for_login(3199, 0), None);
        let k = KnownPlayers {
            self_id: 3199,
            saved_ms: 1_000_000,
            players: [(15772, "Testy".to_string())].into(),
        };
        k.save(&dir);
        let names = KnownPlayers::load(&dir).for_login(3199, 1_000_000 + 60_000).unwrap();
        assert_eq!(names.get(&15772).map(String::as_str), Some("Testy"));
        // A new login gives you a new entity ID; their IDs changed too.
        assert_eq!(KnownPlayers::load(&dir).for_login(4100, 1_060_000), None);
        // Too old to trust.
        assert_eq!(KnownPlayers::load(&dir).for_login(3199, 1_000_000 + KNOWN_PLAYERS_MAX_AGE_MS + 1), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn open_side_windows_become_widgets() {
        let dir = temp_dir("widgets");
        assert_eq!(Settings::load(&dir).widgets, ["meter", "boss-warnings", "boss-timers", "cubes"]);
        fs::write(dir.join("settings.json"), r#"{ "panels": ["history", "timers", "target"] }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!(s.widgets, ["meter", "boss-warnings", "boss-timers", "cubes", "timers", "target"]);
        assert!(s.overlay_on, "the overlay is on unless turned off");
        s.save(&dir);
        let saved = fs::read_to_string(dir.join("settings.json")).unwrap();
        assert!(!saved.contains("panels") && saved.contains("widgets"));
        fs::write(dir.join("settings.json"), r#"{ "widgets": ["target", "nonsense"], "overlay_on": false }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!((s.widgets, s.overlay_on), (vec!["target".to_string()], false));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn settings_out_of_range_in_a_file_are_put_right() {
        // As a hand-edited file or someone's setup could have them.
        let dir = temp_dir("ranges");
        fs::write(
            dir.join("settings.json"),
            r#"{
                "dummy_run_s": 4000000000, "alert_lead_min": 0, "hide_after_s": 99999, "meter_hide_after_s": 99999,
                "fading": ["meter", "not-a-widget"],
                "alerts": ["shugo-festival", "", "boss:101003", "<b>", "shugo-festival"],
                "timer_favourites": ["daily-reset", "a b"],
                "bars": { "18": {}, "chanter": {} }
            }"#,
        )
        .unwrap();
        let s = Settings::load(&dir);
        assert_eq!(s.dummy_run_s, crate::dummy::DEFAULT_RUN_S);
        assert_eq!((s.alert_lead_min, s.hide_after_s, s.meter_hide_after_s), (1, 600, Some(600)));
        assert_eq!(s.fading, ["meter"]);
        assert_eq!(s.alerts, ["shugo-festival", "boss:101003"]);
        assert_eq!(s.timer_favourites, ["daily-reset"]);
        assert_eq!(s.bars.keys().collect::<Vec<_>>(), ["18"]);
        // A dummy run of no length would divide by nothing.
        fs::write(dir.join("settings.json"), r#"{ "dummy_run_s": 0, "alert_lead_min": 500 }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!((s.dummy_run_s, s.alert_lead_min), (crate::dummy::DEFAULT_RUN_S, 60));
        // What's in range stays.
        fs::write(dir.join("settings.json"), r#"{ "dummy_run_s": 120, "alert_lead_min": 10, "hide_after_s": 30 }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!((s.dummy_run_s, s.alert_lead_min, s.hide_after_s, s.meter_hide_after_s), (120, 10, 30, None));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_widgets_volume_in_a_file_costs_no_other_setting() {
        let dir = temp_dir("volumes");
        let load = |json: &str| {
            fs::write(dir.join("settings.json"), json).unwrap();
            let s = Settings::load(&dir);
            // Whatever was there, the rest of the file was read.
            assert_eq!(s.hide_after_s, 30, "{json}");
            assert!(!dir.join("settings.json.bad").exists(), "{json}");
            s
        };
        // A file from before there were any, and one with nothing readable there: all at 100.
        for json in [r#"{ "hide_after_s": 30 }"#, r#"{ "sound_volumes": [40], "hide_after_s": 30 }"#, r#"{ "sound_volumes": null, "hide_after_s": 30 }"#, r#"{ "sound_volumes": "loud", "hide_after_s": 30 }"#] {
            assert!(load(json).sound_volumes.is_empty());
        }
        // What can't be read is left out, what isn't a widget that sounds too; one too loud
        // is at 100, which has no entry.
        let s = load(
            r#"{ "sound_volumes": {
                "vitals": 40, "cubes": 0, "timers": -20, "boss-warnings": 12.5, "action-bar": 100, "action-bar-2": 70000, "action-bar-3": 1e300,
                "action-bar-4": 99999999999999999999999, "combat-text": "50", "death-popup": null, "market-pins": [5], "status-effects": { "a": 1 },
                "stagger": 50, "nonsense": 50
            }, "hide_after_s": 30 }"#,
        );
        assert_eq!(s.sound_volumes, [("cubes".to_string(), 0), ("vitals".to_string(), 40)].into());
        // Saved and read again, the same.
        s.save(&dir);
        assert_eq!(Settings::load(&dir).sound_volumes, s.sound_volumes);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_system_widget_shows_until_its_turned_off() {
        const NOTICE: &str = crate::characternotice::WIDGET;
        let dir = temp_dir("system-widgets");
        let shows = |s: &Settings| s.shown_widgets().iter().any(|w| w == NOTICE);
        // New here, and with settings from before there was one, whatever they showed.
        assert_eq!(Settings::load(&dir).shown_widgets(), ["meter", "boss-warnings", "boss-timers", "cubes", NOTICE]);
        fs::write(dir.join("settings.json"), r#"{ "widgets": ["target"] }"#).unwrap();
        let mut s = Settings::load(&dir);
        assert_eq!(s.shown_widgets(), ["target", NOTICE]);
        // Turned off, it stays so; the others are as they were.
        s.toggle_widget(NOTICE).unwrap();
        s.save(&dir);
        let mut s = Settings::load(&dir);
        assert_eq!(s.shown_widgets(), ["target"]);
        // Any other widget goes on and off as ever, and neither touches the other's.
        s.toggle_widget("vitals").unwrap();
        assert_eq!(s.shown_widgets(), ["target", "vitals"]);
        s.toggle_widget(NOTICE).unwrap();
        s.toggle_widget("target").unwrap();
        s.save(&dir);
        assert_eq!(Settings::load(&dir).shown_widgets(), ["vitals", NOTICE]);
        assert!(s.toggle_widget("nonsense").is_err());
        // A list that names it (a file edited by hand, or a shared one) has no say in it, and
        // no other widget can be turned off by the system widgets' list.
        fs::write(dir.join("settings.json"), format!(r#"{{ "widgets": ["meter", "{NOTICE}"], "system_widgets_off": ["{NOTICE}", "meter"] }}"#)).unwrap();
        let s = Settings::load(&dir);
        assert!(!shows(&s));
        assert_eq!((s.widgets.len(), s.system_widgets_off.len(), s.shown_widgets().len()), (1, 1, 1));
        // Every system widget is one of the overlay's.
        assert!(crate::widgets::SYSTEM_WIDGETS.iter().all(|w| crate::widgets::WIDGETS.contains(w)));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_boss_timers_settings_load_whatever_is_in_the_file() {
        let dir = temp_dir("boss-timers");
        let load = |text: &str| {
            fs::write(dir.join("settings.json"), text).unwrap();
            let s = Settings::load(&dir);
            // Nothing else in the file is lost to them.
            assert_eq!(s.hide_after_s, 30, "{text}");
            assert!(!dir.join("settings.json.bad").exists(), "{text}");
            (s.boss_timers.look, s.boss_timers.learnt)
        };
        let first = ("bars".to_string(), true);
        // From before there were any.
        assert_eq!(load(r#"{ "hide_after_s": 30 }"#), first);
        // Half of them, and all.
        assert_eq!(load(r#"{ "hide_after_s": 30, "boss_timers": { "learnt": false } }"#), ("bars".into(), false));
        assert_eq!(load(r#"{ "hide_after_s": 30, "boss_timers": { "look": "tags" } }"#), ("tags".into(), true));
        assert_eq!(load(r#"{ "hide_after_s": 30, "boss_timers": { "look": "ladder", "learnt": false } }"#), ("ladder".into(), false));
        // A look there isn't is the first; the rest of them stays.
        assert_eq!(load(r#"{ "hide_after_s": 30, "boss_timers": { "look": "spiral", "learnt": false } }"#), ("bars".into(), false));
        // Junk.
        for junk in ["[1]", r#"{ "look": 5 }"#, r#"{ "learnt": "no" }"#, "null", r#""bars""#] {
            assert_eq!(load(&format!(r#"{{ "hide_after_s": 30, "boss_timers": {junk} }}"#)), first, "{junk}");
        }
        // Saved and read again.
        let mut s = Settings { hide_after_s: 30, ..Settings::default() };
        s.boss_timers.change(Some("tags".into()), Some(false)).unwrap();
        s.save(&dir);
        assert_eq!(Settings::load(&dir).boss_timers, s.boss_timers);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_launchers_settings_load_whatever_is_in_the_file() {
        let dir = temp_dir("launcher");
        // From before the launcher had any: its first look, home, and closing asks.
        fs::write(dir.join("settings.json"), r#"{ "launcher_on_top": true, "hide_after_s": 30 }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!((s.launcher_page, s.launcher_close.as_str(), s.launcher_menu_shut), (crate::shell::Page::Home, "ask", false));
        assert_eq!(s.launcher_look, crate::launcherlook::LauncherLook::default());
        // Junk (or a later version's words) in them costs nothing else in the file.
        fs::write(dir.join("settings.json"), r#"{ "launcher_look": [1], "launcher_page": "garden", "launcher_close": "explode", "hide_after_s": 30 }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!((s.launcher_page, s.launcher_close.as_str(), s.hide_after_s), (crate::shell::Page::Home, "ask", 30));
        assert!(!dir.join("settings.json.bad").exists());
        // Saved and read again.
        let mut s = Settings { launcher_page: crate::shell::Page::BossCasts, launcher_close: "minimise".into(), ..Settings::default() };
        s.launcher_look.motion = "still".into();
        s.launcher_look.crest = false;
        s.save(&dir);
        let again = Settings::load(&dir);
        assert_eq!((again.launcher_page, again.launcher_close.as_str(), again.launcher_look.motion.as_str()), (crate::shell::Page::BossCasts, "minimise", "still"));
        assert_eq!((again.launcher_look.crest, again.launcher_look.emblem), (false, true));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn an_action_bars_icon_shape_loads_and_saves_as_it_was() {
        // Bars saved square (rounded corners), round, sharp, with no shape, and with one no
        // app has: each keeps its own, the unknown one becomes the square, and saving and
        // loading again changes nothing.
        let dir = temp_dir("bar-shapes");
        fs::write(
            dir.join("settings.json"),
            r#"{ "bars": { "18": {
                "1": { "skills": [18010000], "style": { "shape": "square" } },
                "2": { "skills": [18020000], "style": { "shape": "round" } },
                "3": { "skills": [18030000], "style": { "shape": "sharp", "icon_size": 36 } },
                "4": { "skills": [18040000], "style": {} },
                "5": { "skills": [18050000], "style": { "shape": "hexagon" } }
            } } }"#,
        )
        .unwrap();
        let shapes = |s: &Settings| s.bars["18"].values().map(|b| b.style.shape.clone()).collect::<Vec<_>>();
        let s = Settings::load(&dir);
        assert_eq!(shapes(&s), ["square", "round", "sharp", "square", "square"]);
        assert_eq!(s.bars["18"][&3].style.icon_size, 36);
        s.save(&dir);
        assert_eq!(shapes(&Settings::load(&dir)), ["square", "round", "sharp", "square", "square"]);
        // The one bar each class had before there were several carries over as it looked.
        fs::write(dir.join("settings.json"), r#"{ "action_bars": { "18": { "skills": [18010000], "style": "round" }, "12": { "skills": [12010000], "style": "icons" } } }"#).unwrap();
        let s = Settings::load(&dir);
        assert_eq!((s.bars["18"][&1].style.shape.as_str(), s.bars["12"][&1].style.shape.as_str()), ("round", "square"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn missing_or_odd_refresh_rates_become_the_default() {
        let dir = temp_dir("refresh");
        assert_eq!(Settings::load(&dir).refresh_ms, DEFAULT_REFRESH_MS);
        fs::write(dir.join("settings.json"), r#"{ "refresh_ms": 7, "locked": true }"#).unwrap();
        assert_eq!(Settings::load(&dir).refresh_ms, DEFAULT_REFRESH_MS);
        fs::write(dir.join("settings.json"), r#"{ "refresh_ms": 2000 }"#).unwrap();
        assert_eq!(Settings::load(&dir).refresh_ms, 2000);
        fs::write(dir.join("settings.json"), format!(r#"{{ "refresh_ms": {REALTIME} }}"#)).unwrap();
        assert_eq!(Settings::load(&dir).refresh_ms, REALTIME);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn profile_learns_and_fills_in_your_name() {
        let dir = temp_dir("profile");
        let mut p = Profile::load(&dir);
        assert!(!p.apply(&mut snap(Some("Testmainchar"), Some(18))));

        let mut p = Profile::load(&dir); // reloaded from disk
        let mut s = snap(None, Some(18));
        assert!(p.apply(&mut s));
        assert_eq!(s.self_name.as_deref(), Some("Testmainchar"));
        assert_eq!(s.encounter.unwrap().players[0].name, "Testmainchar");

        // A different class: probably another character, so don't guess.
        let mut other = snap(None, Some(11));
        assert!(!p.apply(&mut other));
        assert_eq!(other.self_name, None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_remembered_name_is_only_saved_under_once_this_login_shows_its_yours() {
        let dir = temp_dir("confirmed");
        let mut p = Profile::load(&dir);
        p.apply(&mut snap(Some("Testchanter"), Some(18)));
        assert_eq!(p.confirmed_name(Some(3199)), Some("Testchanter"), "the game named you");
        assert_eq!(p.confirmed_name(Some(4000)), None, "another login");
        assert_eq!(p.confirmed_name(None), None);

        // Started again after logging in (maybe on an alt): the name is shown as yours with
        // no fight to say otherwise, but nothing is saved under it.
        let mut p = Profile::load(&dir);
        let mut quiet = snap(None, None);
        quiet.encounter = None;
        assert!(p.apply(&mut quiet));
        assert_eq!(p.confirmed_name(Some(3199)), None);
        // Your class in a fight is the one remembered: it's you.
        assert!(p.apply(&mut snap(None, Some(18))));
        assert_eq!(p.confirmed_name(Some(3199)), Some("Testchanter"));
        // Another class: it isn't.
        assert!(!p.apply(&mut snap(None, Some(11))));
        assert_eq!(p.confirmed_name(Some(3199)), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn history_appends_and_reloads_newest_first() {
        let dir = temp_dir("history");
        let mut h = History::load(&dir);
        for i in 0..3u64 {
            let mut view = snap(None, Some(18)).encounter.unwrap();
            view.total_dps = i as f64;
            h.push(Fight { ended_ms: i, self_name: None, view, slim: false });
        }
        let again = History::load(&dir);
        assert_eq!(again.len(), 3);
        let list = again.summaries(&FightDetails::new(&dir), usize::MAX);
        assert_eq!(list[0].ended_ms, 2);
        assert_eq!(list[0].index, 2);
        assert_eq!(list[0].my_dps, Some(10.0));
        assert_eq!(again.fight(0).unwrap().view.total_dps, 0.0);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_corrected_fight_replaces_only_its_own_entry() {
        let dir = temp_dir("history-replace");
        let mut h = History::load(&dir);
        for i in 0..3u64 {
            let mut view = snap(None, Some(18)).encounter.unwrap();
            view.total_damage = 100 + i;
            h.push(Fight { ended_ms: 1000 + i, self_name: Some("Testchanter".into()), view, slim: false });
        }
        let before: Vec<String> = h.fights.iter().map(|f| serde_json::to_string(f).unwrap()).collect();
        // The middle one, corrected: its damage and its end, under the key it was saved by.
        let mut view = snap(None, Some(18)).encounter.unwrap();
        (view.total_damage, view.end_us) = (161, 1_001_500_000);
        assert!(h.replace(1001, view));
        for again in [&h, &History::load(&dir)] {
            let after: Vec<String> = again.fights.iter().map(|f| serde_json::to_string(f).unwrap()).collect();
            assert_eq!((after.len(), &after[0], &after[2]), (3, &before[0], &before[2]), "the others as they were");
            let f = again.fight(1).unwrap();
            assert_eq!((f.ended_ms, f.self_name.as_deref(), f.view.total_damage), (1001, Some("Testchanter"), 161));
        }
        // No fight by that key, or two: nothing changes.
        let view = snap(None, Some(18)).encounter.unwrap();
        assert!(!h.replace(999, view.clone()));
        h.push(Fight { ended_ms: 1002, self_name: None, view: view.clone(), slim: false });
        assert!(!h.replace(1002, view));
        assert_eq!(History::load(&dir).fights.iter().filter(|f| f.view.total_damage == 102).count(), 1);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_corrected_fights_analysis_replaces_the_saved_one() {
        let dir = temp_dir("details-replace");
        let details = FightDetails::new(&dir);
        let analysis = |total: u64| {
            let mut view = snap(None, Some(18)).encounter.unwrap();
            view.total_damage = total;
            serde_json::from_value::<Analysis>(serde_json::json!({ "view": view, "hits": [], "effects": [], "names": {}, "mob_types": {} })).unwrap()
        };
        // Not saved (or no longer kept): it isn't brought back.
        details.replace(5, &analysis(1), false);
        assert!(!details.has(5));
        details.save(7, &analysis(100), true);
        details.save(8, &analysis(200), false);
        // Corrected, and no longer against a boss: one file, the new one.
        details.replace(7, &analysis(150), false);
        assert_eq!(details.load(7).map(|a| a.view.total_damage), Some(150));
        assert!(!details.file(7, true).exists());
        assert_eq!(details.load(8).map(|a| a.view.total_damage), Some(200));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn pets_kept_per_character() {
        use meter_core::pets::{Pets, OPCODE_PET_LIST, OPCODE_SOULS_GAINED};
        let dir = temp_dir("pets");
        let mut book = PetBook::load(&dir);
        // The game's list: Vivel (1188) at level 1 with 8 souls.
        let mut list = vec![0x24, 0x04, 0, 0, 1];
        for v in [1188u32, 1188, 1] {
            list.extend(v.to_le_bytes());
        }
        list.push(1);
        for v in [1188u32, 8] {
            list.extend(v.to_le_bytes());
        }
        let mut pets = Pets::default();
        pets.feed(OPCODE_PET_LIST, &list);
        book.sync("Testmainchar", &mut pets);
        // Next run, started after the list: the saved state, then a soul on top.
        let mut book = PetBook::load(&dir);
        let mut later = Pets::default();
        book.sync("Testmainchar", &mut later);
        let soul = [1, 0xa4, 0x04, 0, 0, 1, 0, 0, 0];
        later.feed(OPCODE_SOULS_GAINED, &soul);
        let g = later.take_gains();
        assert_eq!((g[0].known, g[0].souls, g[0].next_level_souls), (true, 9, Some(25)));
        // Another character knows nothing of them.
        let mut other = Pets::default();
        book.sync("Alt", &mut other);
        assert!(!other.known());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn collections_kept_per_character_and_shared_for_owning() {
        use meter_core::collection::{Collection, OPCODE_SKIN_LIST, OPCODE_WING_LIST};
        let dir = temp_dir("collection");
        let mut book = CollectionBook::load(&dir);
        assert!(!book.skins_known());
        // One character's lists: a skin (10001101, 6 of it) and a wing at +2.
        let mut c = Collection::default();
        c.feed(OPCODE_SKIN_LIST, &[1, 0xcd, 0x9a, 0x98, 0, 6, 0, 0, 0]);
        c.feed(OPCODE_WING_LIST, &[1, 0xa4, 0x67, 0x65, 2, 2]);
        book.sync("Alpha", &mut c);
        // Another with a different skin.
        let mut alt = Collection::default();
        alt.feed(OPCODE_SKIN_LIST, &[1, 0x3f, 0xb2, 0x98, 0, 1, 0, 0, 0]);
        book.sync("Beta", &mut alt);
        // Next run: saved, and either character's skins count as yours.
        let mut book = CollectionBook::load(&dir);
        assert!(book.skins_known() && book.wings_known());
        assert_eq!((book.skin(10_001_101), book.skin(10_007_103), book.skin(1)), (Some(6), Some(1), None));
        assert_eq!(book.wing(40_200_100), Some(2));
        let mut later = Collection::default();
        book.sync("Alpha", &mut later);
        assert_eq!(later.state().unwrap().skins.keys().copied().collect::<Vec<_>>(), [10_001_101]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn boss_casts_are_kept_per_boss_and_skill() {
        use meter_core::meter::BossCastView;
        let dir = temp_dir("boss-casts");
        let cast = |skill, cast_ms, lands_ms| BossCastView { at_s: 1.0, boss: "Ludra".into(), boss_type: Some(7), skill, skill_name: None, cast_ms, stopped: false, lands_ms, areas: 0, ..Default::default() };
        let mut view = snap(None, Some(18)).encounter.unwrap();
        view.boss_casts = vec![cast(1, 1500, 0), cast(1, 2500, 4000), cast(2, 0, 0)];
        let mut book = BossCastBook::load(&dir, &History::load(&dir));
        book.record(&view, 100);
        book.record(&view, 200);
        let book = BossCastBook::load(&dir, &History::load(&dir));
        let one = &book.bosses[&7][&1];
        assert_eq!((one.cast_ms, one.lands_ms, one.seen, one.fights, one.last_ms), (2500, 4000, 4, 2, 200));
        assert_eq!(book.bosses[&7][&2].seen, 2);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn bests_per_boss() {
        let dir = temp_dir("bests");
        let mut b = Bests::load(&dir);
        let kill = |dps: f64, secs: f64, end| {
            let mut view = snap(None, Some(18)).encounter.unwrap();
            (view.target_type, view.target_boss, view.end, view.duration_s) = (Some(2_300_812), true, end, secs);
            view.players[0].is_self = true;
            view.players[0].dps = dps;
            view
        };
        let me = Some("Testmainchar");
        b.record(&kill(20_000.0, 120.0, Some(FightEnd::Kill)), 1, me);
        b.record(&kill(25_000.0, 130.0, Some(FightEnd::Kill)), 2, me);
        b.record(&kill(90_000.0, 30.0, Some(FightEnd::Wipe)), 3, me); // a wipe isn't a best
        let best = Bests::load(&dir).get(me, 2_300_812).unwrap();
        assert_eq!((best.dps, best.dps_ms, best.kill_s, best.kill_ms, best.kills), (25_000.0, 2, 120.0, 1, 2));
        // Another character has its own.
        assert!(Bests::load(&dir).get(Some("Alt"), 2_300_812).is_none());
        b.record(&kill(10_000.0, 200.0, Some(FightEnd::Kill)), 4, Some("Alt"));
        assert_eq!(Bests::load(&dir).get(Some("Alt"), 2_300_812).unwrap().dps, 10_000.0);
        assert_eq!(Bests::load(&dir).get(me, 2_300_812).unwrap().dps, 25_000.0);
        b.clear();
        assert!(Bests::load(&dir).get(me, 2_300_812).is_none());
        // A file from before bests were per character counts for anyone.
        fs::write(dir.join("bests.json"), r#"{"2300812":{"dps":5.0,"dps_ms":1,"kill_s":9.0,"kill_ms":1,"kills":1}}"#).unwrap();
        assert_eq!(Bests::load(&dir).get(me, 2_300_812).unwrap().dps, 5.0);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn clearing_the_history_forgets_the_fights_and_their_analyses() {
        let dir = temp_dir("clear");
        let mut h = History::load(&dir);
        h.push(Fight { ended_ms: 7, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false });
        let details = FightDetails::new(&dir);
        fs::create_dir_all(dir.join("fights")).unwrap();
        fs::write(dir.join("fights/7.json"), "{}").unwrap();
        fs::write(dir.join("fights/8.boss.json.gz"), "").unwrap();
        fs::write(dir.join("fights/notes.txt"), "not ours").unwrap();
        assert!(details.has(7) && details.has(8));
        h.clear();
        details.clear();
        assert_eq!(h.len(), 0);
        assert_eq!(History::load(&dir).len(), 0, "gone from disk too");
        assert!(!details.has(7) && !details.has(8));
        assert!(dir.join("fights/notes.txt").exists(), "only analyses are deleted");

        // Dungeon runs: the past ones go, the one you're in stays.
        let run = |entered_us| meter_core::dungeon::Instance { map: 600_072, entered_us, started_us: Some(entered_us + 1), completed_us: None, stages: [0; meter_core::dungeon::MAX_STAGES] };
        let mut instances = Instances::load(&dir);
        instances.record(run(100));
        instances.record(run(200));
        instances.clear_except(Some(200));
        let again = Instances::load(&dir);
        assert!(again.get(100).is_none() && again.get(200).is_some());
        Instances::load(&dir).clear_except(None);
        assert!(Instances::load(&dir).get(200).is_none());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn settings_round_trip() {
        let dir = temp_dir("settings");
        let mut s = Settings { record: true, ..Settings::default() };
        s.appearance.update(AppearanceChange {
            theme: Some("mint".into()),
            bar_color: Some("amber".into()),
            highlight: Some("all".into()),
            font_size: Some(16),
            font: Some("Consolas".into()),
            opacity: Some(0),
            backdrop: Some("clear".into()),
            info_bar: Some(true),
            quiet_notes: Some(true),
            row_style: Some("fill".into()),
            ledger_look: Some("lines".into()),
            ledger_columns: Some(["max", "crit"].map(String::from).to_vec()),
            skill_columns: Some(Vec::new()),
            fill_tint: Some(true),
            row_motion: Some(false),
            combat_power: Some(false),
            odyle: Some(false),
            class_palette: None,
            text_color: Some("#AABBCC".into()),
            text_opacity: Some(10),
            text_edge: Some("outline".into()),
            edge_color: Some("not a colour".into()),
            background_color: Some("#01161E".into()),
            accent_color: Some("red".into()),
            number_color: None,
            line_color: Some("theme".into()),
            fill_color: Some("#AEE7D2".into()),
            ok_color: Some("#5AA9FF".into()),
            warn_color: Some("orange".into()),
            bad_color: Some("#E667C8".into()),
            hp_color: None,
            mp_color: Some("#3366CC".into()),
            line_strength: Some("strong".into()),
            color_amount: Some("bold".into()),
            ornaments: Some("trim".into()),
        });
        // The theme's parts: colours kept (lowercased), "theme" kept, anything else ignored.
        let a = &s.appearance;
        assert_eq!(
            [&a.background_color, &a.accent_color, &a.number_color, &a.line_color, &a.fill_color].map(String::as_str),
            ["#01161e", "theme", "theme", "theme", "#aee7d2"]
        );
        assert_eq!([&a.ok_color, &a.warn_color, &a.bad_color, &a.hp_color, &a.mp_color].map(String::as_str), ["#5aa9ff", "theme", "#e667c8", "theme", "#3366cc"]);
        assert_eq!((a.line_strength.as_str(), a.color_amount.as_str(), a.ornaments.as_str()), ("strong", "bold", "trim"));
        assert_eq!((s.appearance.text_color.as_str(), s.appearance.text_opacity, s.appearance.text_edge.as_str(), s.appearance.edge_color.as_str()), ("#aabbcc", 40, "outline", "#000000"));
        assert_eq!((s.appearance.row_style.as_str(), s.appearance.fill_tint, s.appearance.combat_power, s.appearance.odyle), ("fill", true, false, false));
        assert!(!s.appearance.row_motion);
        assert_eq!((s.appearance.ledger_look.as_str(), s.appearance.ledger_columns.clone(), s.appearance.skill_columns.len()), ("lines", vec!["max".to_string(), "crit".into()], 0));
        s.appearance.set_glass("party", Some("tinted")).unwrap();
        // Class colours: only real classes and colours are kept.
        s.appearance.update(AppearanceChange {
            class_palette: Some([("12", "#FF0000"), ("99", "#00ff00"), ("13", "blue")].map(|(k, v)| (k.to_string(), v.to_string())).into()),
            ..Default::default()
        });
        assert_eq!(s.appearance.class_palette, [("12".to_string(), "#ff0000".to_string())].into());
        // An unknown row style is ignored ("bars" is fill's label, not a name).
        for unknown in ["wavy", "bars", "Cards", ""] {
            s.appearance.update(AppearanceChange { row_style: Some(unknown.into()), ..Default::default() });
            assert_eq!(s.appearance.row_style, "fill", "{unknown}");
        }
        // Every row style there is can be chosen, and blocks is the first (what a file
        // without one, or with one this version doesn't know, gets).
        assert_eq!(ROW_STYLES[0], "blocks");
        for name in ROW_STYLES {
            s.appearance.update(AppearanceChange { row_style: Some(name.into()), ..Default::default() });
            assert_eq!(s.appearance.row_style, name);
        }
        s.appearance.update(AppearanceChange { row_style: Some("fill".into()), ..Default::default() });
        // A row style from a newer version, in a saved file: blocks, the rest kept.
        let newer: Appearance = serde_json::from_str(r#"{"row_style":"hologram","fill_tint":true}"#).unwrap();
        let fixed = newer.sanitized();
        assert_eq!((fixed.row_style.as_str(), fixed.fill_tint), ("blocks", true));
        s.save(&dir);
        let again = Settings::load(&dir);
        assert!(again.record);
        assert_eq!(again.appearance, s.appearance);
        // Older settings files: combat power and Odyle energy on, rows as blocks.
        let old: Appearance = serde_json::from_str("{}").unwrap();
        assert_eq!((old.row_style.as_str(), old.fill_tint, old.combat_power, old.odyle), ("blocks", false, true, true));
        assert!(old.row_motion);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn older_settings_keep_how_the_party_cooldowns_were_grouped() {
        let dir = temp_dir("party-cooldowns");
        let write = |text: &str| fs::write(dir.join("settings.json"), text).unwrap();
        write(r#"{"party_cooldowns_by_class":true}"#);
        let s = Settings::load(&dir);
        assert_eq!(s.party_cooldowns_look.group, "class");
        // Saved, it's the look's alone, and stays as picked from then on.
        s.save(&dir);
        assert!(!fs::read_to_string(dir.join("settings.json")).unwrap().contains("party_cooldowns_by_class"));
        assert_eq!(Settings::load(&dir).party_cooldowns_look, s.party_cooldowns_look);
        for old in [r#"{"party_cooldowns_by_class":false}"#, "{}"] {
            write(old);
            assert_eq!(Settings::load(&dir).party_cooldowns_look, crate::widgets::PartyCooldownsLook::default());
        }
        // Out of range by hand: put right as it's read.
        write(r#"{"party_cooldowns_look":{"layout":"spiral","columns":40,"times":false}}"#);
        let look = Settings::load(&dir).party_cooldowns_look;
        assert_eq!((look.layout.as_str(), look.columns, look.times, look.names), ("auto", 8, false, true));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_party_cooldowns_picked_skills_are_kept() {
        let dir = temp_dir("party-cooldown-picks");
        // A look from before there were any (this branch's first): none picked.
        fs::write(dir.join("settings.json"), r#"{"party_cooldowns_look":{"layout":"rows","most":3}}"#).unwrap();
        let mut s = Settings::load(&dir);
        assert_eq!((s.party_cooldowns_look.layout.as_str(), s.party_cooldowns_look.most, s.party_cooldowns_look.tracked.len()), ("rows", 3, 0));
        s.party_cooldowns_look.tracked.insert("12".into(), vec![12_320_000, 12_260_000]);
        s.save(&dir);
        assert_eq!(Settings::load(&dir).party_cooldowns_look, s.party_cooldowns_look);
        // Put right by hand: what can't be one goes, as it's read.
        fs::write(dir.join("settings.json"), r#"{"party_cooldowns_look":{"tracked":{"12":[12320040,17390000],"77":[1]}}}"#).unwrap();
        assert_eq!(Settings::load(&dir).party_cooldowns_look.tracked, [("12".to_string(), vec![12_320_000])].into());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_former_default_font_moves_to_the_apps_own_once() {
        let dir = temp_dir("font-moved");
        let write = |text: &str| fs::write(dir.join("settings.json"), text).unwrap();
        let font = || Settings::load(&dir).appearance.font;
        // No settings yet: the app's own, and Calibri Light picked by hand stays.
        let mut s = Settings::load(&dir);
        assert_eq!((s.appearance.font.as_str(), s.font_moved), ("Launcher", true));
        s.appearance.update(AppearanceChange { font: Some("Calibri Light".into()), ..Default::default() });
        s.save(&dir);
        assert_eq!(font(), "Calibri Light");
        // As v1.0.0 saved it: the default moves, the rest of the look stays.
        write(r#"{"record":false,"appearance":{"theme":"mint","bar_color":"theme","highlight":"self","font_size":16,"font":"Calibri Light","opacity":40,"backdrop":"tinted"},"refresh_ms":100}"#);
        let mut s = Settings::load(&dir);
        assert_eq!((s.appearance.font.as_str(), s.font_moved), ("Launcher", true));
        assert_eq!((s.appearance.theme.as_str(), s.appearance.font_size, s.appearance.opacity, s.appearance.backdrop.as_str()), ("mint", 16, 40, "tinted"));
        // Not saved, it's the same the next time; saved, it's read back as it is.
        assert_eq!(font(), "Launcher");
        s.save(&dir);
        assert_eq!(font(), "Launcher");
        // Then Calibri Light is one you picked.
        s.appearance.update(AppearanceChange { font: Some("Calibri Light".into()), ..Default::default() });
        s.save(&dir);
        assert_eq!(font(), "Calibri Light");
        assert_eq!(font(), "Calibri Light");
        // Any other font of an older file stays, the built-in monospace (none) too.
        for own in ["Consolas", "Calibri", "Segoe UI", ""] {
            write(&format!(r#"{{"appearance":{{"font":"{own}"}}}}"#));
            assert_eq!(font(), own);
        }
        // "Reset appearance" gives this, an appearance as at first.
        assert_eq!(Appearance::default().font, "Launcher");
        fs::remove_dir_all(dir).ok();
    }


    #[test]
    fn the_name_styles_are_off_till_turned_on_and_change_one_thing_at_a_time() {
        // A file from before them: off, and set up for when they're turned on.
        let old: Appearance = serde_json::from_str("{}").unwrap();
        let n = &old.name_styles;
        assert_eq!((n.on, n.you, n.party, n.style.as_str(), n.frame.as_str(), n.by_class.len()), (false, true, true, "royal-gold", "none", 0));
        assert_eq!(old.name_styles, Appearance::default().name_styles);
        // Each change alone, as a page sends it, and what it leaves.
        let mut a = Appearance::default();
        let send = |a: &mut Appearance, json: serde_json::Value| a.name_styles.update(serde_json::from_value(json).unwrap());
        let mut then = NameStyles::default();
        send(&mut a, serde_json::json!({ "on": true })).unwrap();
        then.on = true;
        assert_eq!(a.name_styles, then);
        send(&mut a, serde_json::json!({ "you": false })).unwrap();
        then.you = false;
        assert_eq!(a.name_styles, then);
        send(&mut a, serde_json::json!({ "party": false })).unwrap();
        then.party = false;
        assert_eq!(a.name_styles, then);
        for style in NAME_STYLES {
            send(&mut a, serde_json::json!({ "style": style })).unwrap();
            then.style = style.into();
            assert_eq!(a.name_styles, then);
        }
        for frame in NAME_FRAMES {
            send(&mut a, serde_json::json!({ "frame": frame })).unwrap();
            then.frame = frame.into();
            assert_eq!(a.name_styles, then);
        }
        // A class's own: either alone, or both; as everyone again in both, it has none.
        let own = |a: &Appearance, class: &str| a.name_styles.by_class.get(class).map(|o| (o.style.clone(), o.frame.clone()));
        let is = |style: &str, frame: &str| Some((style.to_string(), frame.to_string()));
        send(&mut a, serde_json::json!({ "classCode": "18", "classStyle": "none" })).unwrap();
        assert_eq!(own(&a, "18"), is("none", ""));
        send(&mut a, serde_json::json!({ "classCode": "18", "classFrame": "thorn-ring" })).unwrap();
        send(&mut a, serde_json::json!({ "classCode": "12", "classStyle": "tide-line", "classFrame": "none" })).unwrap();
        assert_eq!((own(&a, "18"), own(&a, "12")), (is("none", "thorn-ring"), is("tide-line", "none")));
        send(&mut a, serde_json::json!({ "classCode": "18", "classStyle": "" })).unwrap();
        assert_eq!(own(&a, "18"), is("", "thorn-ring"));
        send(&mut a, serde_json::json!({ "classCode": "18", "classFrame": "" })).unwrap();
        assert_eq!((own(&a, "18"), a.name_styles.by_class.len()), (None, 1));
        // A style, a border or a class there isn't, or a class's look without the class: refused,
        // with whatever came along.
        let before = a.clone();
        for bad in [
            serde_json::json!({ "style": "wavy", "on": false }),
            serde_json::json!({ "style": "" }),
            serde_json::json!({ "style": "thin-gold" }),
            serde_json::json!({ "frame": "royal-gold" }),
            serde_json::json!({ "frame": "", "you": true }),
            serde_json::json!({ "classCode": "20", "classStyle": "tide-line" }),
            serde_json::json!({ "classCode": "Chanter", "classStyle": "tide-line" }),
            serde_json::json!({ "classCode": "18", "classStyle": "wavy" }),
            serde_json::json!({ "classCode": "18", "classStyle": "tide-line", "classFrame": "wavy" }),
            serde_json::json!({ "classStyle": "tide-line" }),
            serde_json::json!({ "classFrame": "", "on": false }),
        ] {
            assert!(send(&mut a, bad.clone()).is_err(), "{bad}");
            assert_eq!(a, before, "{bad}");
        }
        // The rest of the appearance changes without touching them.
        a.update(AppearanceChange { row_style: Some("cards".into()), ..Default::default() });
        assert_eq!(a.name_styles, before.name_styles);
    }

    #[test]
    fn the_name_styles_are_kept_and_put_right_when_read() {
        let dir = temp_dir("name-styles");
        let mut s = Settings::default();
        let words = |w: &str| Some(w.to_string());
        let change = NameStylesChange { on: Some(true), style: words("none"), frame: words("ember-rim"), class_code: words("19"), class_style: words("neon-settle"), ..Default::default() };
        s.appearance.name_styles.update(change).unwrap();
        s.save(&dir);
        assert_eq!(Settings::load(&dir).appearance, s.appearance);
        fs::remove_dir_all(dir).ok();
        // Edited by hand, or from a version with others: what there isn't goes, the rest stays.
        let edited: Appearance = serde_json::from_str(
            r#"{"name_styles":{"on":true,"party":false,"style":"wavy","frame":"wavy","by_class":{
                "11":{"style":"tide-line","frame":"wavy"},"12":{"style":"wavy","frame":"none"},"13":{"frame":"sun-halo"},
                "14":{"style":"wavy","frame":"wavy"},"15":{},"20":{"style":"tide-line"},"Cleric":{"style":"tide-line"}}}}"#,
        )
        .unwrap();
        let fixed = edited.sanitized();
        let n = &fixed.name_styles;
        assert_eq!((n.on, n.you, n.party, n.style.as_str(), n.frame.as_str()), (true, true, false, "royal-gold", "none"));
        let own: Vec<(&str, &str, &str)> = n.by_class.iter().map(|(c, o)| (c.as_str(), o.style.as_str(), o.frame.as_str())).collect();
        assert_eq!(own, [("11", "tide-line", ""), ("12", "", "none"), ("13", "", "sun-halo")]);
        assert_eq!(fixed.clone().sanitized(), fixed);
    }

    #[test]
    fn a_widget_has_the_overlays_glass_or_its_own() {
        // A file from before it: every widget as the overlay.
        let mut a: Appearance = serde_json::from_str(r#"{"backdrop":"tinted"}"#).unwrap();
        assert!(a.glass.is_empty());
        assert_eq!((a.glass_of("meter"), a.glass_of("party")), ("tinted", "tinted"));
        // One of its own stays when the overlay's changes; None has it follow again.
        a.set_glass("party", Some("clear")).unwrap();
        a.set_glass("meter", Some("frosted")).unwrap();
        a.update(AppearanceChange { backdrop: Some("frosted".into()), ..Default::default() });
        assert_eq!((a.glass_of("meter"), a.glass_of("party"), a.glass_of("target")), ("frosted", "clear", "frosted"));
        a.set_glass("party", None).unwrap();
        assert_eq!((a.glass_of("party"), a.glass.len()), ("frosted", 1));
        // A widget or a glass there isn't is refused, and changes nothing.
        let before = a.clone();
        assert!(a.set_glass("launcher", Some("clear")).is_err() && a.set_glass("launcher", None).is_err());
        assert!(a.set_glass("meter", Some("overall")).is_err() && a.set_glass("meter", Some("")).is_err());
        assert_eq!(a, before);
        // Saved and read back, it's the same; what isn't a widget or a glass is dropped.
        let again: Appearance = serde_json::from_value(serde_json::to_value(&a).unwrap()).unwrap();
        assert_eq!(again.sanitized(), a);
        let edited: Appearance = serde_json::from_str(r#"{"glass":{"party":"wavy","nothing":"clear","target":"clear"}}"#).unwrap();
        assert_eq!(edited.sanitized().glass, [("target".to_string(), "clear".to_string())].into());
    }

    #[test]
    fn the_ledgers_look_and_columns_stay_valid() {
        let words = |list: &[&str]| list.iter().map(|w| w.to_string()).collect::<Vec<_>>();
        // A file without them: the ledger as it was.
        let old: Appearance = serde_json::from_str("{}").unwrap();
        assert_eq!((old.ledger_look.as_str(), &old.ledger_columns, &old.skill_columns), ("table", &words(&["crit", "back", "max"]), &words(&["damage", "share", "hits"])));
        assert_eq!(old.clone().sanitized(), Appearance::default());
        // None picked isn't the same as none said.
        let none: Appearance = serde_json::from_str(r#"{"ledger_columns":[],"skill_columns":[]}"#).unwrap();
        let none = none.sanitized();
        assert!(none.ledger_columns.is_empty() && none.skill_columns.is_empty());
        // Every look and column there is can be picked; the order is yours.
        let mut a = Appearance::default();
        for look in LEDGER_LOOKS {
            a.update(AppearanceChange { ledger_look: Some(look.into()), ..Default::default() });
            assert_eq!(a.ledger_look, look);
        }
        a.update(AppearanceChange { ledger_look: Some("wavy".into()), ..Default::default() });
        assert_eq!(a.ledger_look, LEDGER_LOOKS[3], "one there isn't is ignored");
        for c in LEDGER_COLUMNS {
            a.update(AppearanceChange { ledger_columns: Some(words(&[c])), ..Default::default() });
            assert_eq!(a.ledger_columns, [c]);
        }
        for c in SKILL_COLUMNS {
            a.update(AppearanceChange { skill_columns: Some(words(&[c])), ..Default::default() });
            assert_eq!(a.skill_columns, [c]);
        }
        // Unknown ones and doubles are dropped (a rate only one list has, too), and the rest cut to eight.
        let change: AppearanceChange = serde_json::from_str(r#"{"ledgerLook":"bars","ledgerColumns":["max","min","crit","max","hats"],"skillColumns":["min","multi","crit","min"]}"#).unwrap();
        a.update(change);
        assert_eq!((a.ledger_look.as_str(), &a.ledger_columns, &a.skill_columns), ("bars", &words(&["max", "crit"]), &words(&["min", "crit"])));
        a.update(AppearanceChange { ledger_columns: Some(words(&LEDGER_COLUMNS)), skill_columns: Some(words(&SKILL_COLUMNS)), ..Default::default() });
        assert_eq!((&a.ledger_columns[..], &a.skill_columns[..]), (&words(&LEDGER_COLUMNS[..COLUMNS_MOST])[..], &words(&SKILL_COLUMNS[..COLUMNS_MOST])[..]));
        // The same from a file edited by hand, or a newer version's.
        let edited: Appearance = serde_json::from_str(r#"{"ledger_look":"hologram","ledger_columns":["hits","hits","luck"],"skill_columns":["share"],"fill_tint":true}"#).unwrap();
        let fixed = edited.sanitized();
        assert_eq!((fixed.ledger_look.as_str(), &fixed.ledger_columns, &fixed.skill_columns, fixed.fill_tint), ("table", &words(&["hits"]), &words(&["share"]), true));
    }

    #[test]
    fn fight_details_are_saved_and_pruned() {
        let dir = temp_dir("details");
        let details = FightDetails::new(&dir);
        let view: EncounterView = serde_json::from_value(serde_json::json!({
            "active": false, "duration_s": 10.0, "total_damage": 5, "total_dps": 0.5,
            "target": null, "target_id": null, "target_type": null, "target_count": 1,
            "start_us": 0, "end_us": 10, "players": []
        }))
        .unwrap();
        let analysis = Analysis {
            view,
            hits: Vec::new(),
            effects: Vec::new(),
            names: Default::default(),
            mob_types: Default::default(),
            target_hp: Vec::new(),
            heals: Vec::new(),
            taken: Vec::new(),
            hold: None,
            presses: Default::default(),
        };
        // A raid's boss pulls, then more short fights than are kept (as on 2026-11-07, when
        // PvP fights pushed the raid's out).
        details.save(1, &analysis, true);
        details.save(2, &analysis, true);
        for ended_ms in 3..=(DETAILS_LIMIT as u64 + 4) {
            details.save(ended_ms, &analysis, false);
        }
        assert!(details.has(1) && details.has(2), "the boss fights stay");
        assert!(!details.has(3) && !details.has(4));
        assert!(details.has(5));
        assert_eq!(details.load(DETAILS_LIMIT as u64 + 4), Some(analysis.clone()));
        assert_eq!(details.load(1), Some(analysis.clone()));
        assert!(dir.join("fights/1.boss.json.gz").is_file() && dir.join("fights/5.json.gz").is_file(), "saved compressed");
        assert!(fs::read_dir(dir.join("fights")).unwrap().flatten().all(|e| saved_fight(e.file_name().to_str().unwrap()).is_some()), "nothing else left behind");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn analyses_saved_plain_by_older_versions_still_load_and_count() {
        let dir = temp_dir("details-plain");
        let details = FightDetails::new(&dir);
        let analysis = Analysis {
            view: snap(None, Some(18)).encounter.unwrap(),
            hits: Vec::new(),
            effects: Vec::new(),
            names: Default::default(),
            mob_types: Default::default(),
            target_hp: Vec::new(),
            heals: Vec::new(),
            taken: Vec::new(),
            hold: None,
            presses: Default::default(),
        };
        fs::create_dir_all(dir.join("fights")).unwrap();
        let json = serde_json::to_vec(&analysis).unwrap();
        // As saved before 0.42.0, a boss fight and another, and one from before boss fights
        // were kept apart.
        fs::write(dir.join("fights/1.boss.json"), &json).unwrap();
        fs::write(dir.join("fights/2.json"), &json).unwrap();
        assert_eq!(details.load(1), Some(analysis.clone()));
        assert_eq!(details.load(2), Some(analysis.clone()));
        assert_eq!(details.load(3), None);
        // They count toward what's kept, oldest dropped first, whichever way they're saved.
        for ended_ms in 3..=(DETAILS_LIMIT as u64 + 2) {
            details.save(ended_ms, &analysis, false);
        }
        assert!(details.has(1), "the boss fight stays");
        assert!(!details.has(2), "the oldest of the rest went");
        assert!(details.has(3));
        // A file that isn't an analysis is no fight.
        fs::write(dir.join("fights/9.json.gz"), "not gzip").unwrap();
        assert_eq!(details.load(9), None);
        assert_eq!(saved_fight("12.boss.json.gz"), Some((12, true)));
        assert_eq!(saved_fight("12.json"), Some((12, false)));
        assert_eq!(saved_fight("12.tmp"), None);
        assert_eq!(saved_fight("notes.txt"), None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_boss_fight_outlasts_the_short_fights_in_the_history() {
        let dir = temp_dir("history-bosses");
        let mut h = History::load(&dir);
        let mut boss = snap(None, Some(18)).encounter.unwrap();
        boss.target_boss = true;
        h.push(Fight { ended_ms: 0, self_name: None, view: boss, slim: false });
        for i in 1..=(HISTORY_LIMIT as u64 + 1) {
            h.push(Fight { ended_ms: i, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false });
        }
        assert_eq!(h.len(), HISTORY_LIMIT + 1);
        assert_eq!(h.fight(0).map(|f| f.ended_ms), Some(0), "the boss fight stays");
        assert!(h.fight(1).is_none(), "the oldest other fight goes");
        // The fights after it keep their numbers: a window showing fight 2 still gets
        // fight 2, not the one that moved into its place.
        assert_eq!(h.fight(2).map(|f| f.ended_ms), Some(2));
        let newest = HISTORY_LIMIT + 1;
        assert_eq!(h.fight(newest).map(|f| f.ended_ms), Some(newest as u64));
        let list = h.summaries(&FightDetails::new(&dir), usize::MAX);
        assert_eq!((list[0].index, list[0].ended_ms), (newest, newest as u64), "newest first, by its number");
        assert_eq!(list.last().map(|s| s.index), Some(0));
        // One more: another goes, and no number's used twice.
        h.push(Fight { ended_ms: 999, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false });
        assert!(h.fight(2).is_none());
        assert_eq!(h.fight(3).map(|f| f.ended_ms), Some(3));
        assert_eq!(h.fight(newest + 1).map(|f| f.ended_ms), Some(999));
        // Cleared: old numbers name nothing, and the next fight gets a new one.
        h.clear();
        assert!(h.fight(3).is_none());
        h.push(Fight { ended_ms: 5, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false });
        assert!(h.fight(0).is_none());
        assert_eq!(h.fight(newest + 2).map(|f| f.ended_ms), Some(5));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_boss_fight_is_still_there_after_a_reload() {
        let dir = temp_dir("history-bosses-again");
        let mut h = History::load(&dir);
        let mut boss = snap(None, Some(18)).encounter.unwrap();
        boss.target_boss = true;
        h.push(Fight { ended_ms: 0, self_name: None, view: boss, slim: false });
        for i in 1..=(HISTORY_LIMIT as u64 + 1) {
            h.push(Fight { ended_ms: i, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false });
        }
        let again = History::load(&dir);
        assert_eq!((again.len(), again.fight(0).map(|f| f.ended_ms)), (HISTORY_LIMIT + 1, Some(0)));
        fs::remove_dir_all(dir).ok();
    }

    fn lines(path: &Path) -> usize {
        fs::read_to_string(path).unwrap_or_default().lines().count()
    }

    /// A fight with a player who used a skill (most of a saved fight's size).
    fn with_skills(ended_ms: u64, boss: bool) -> Fight {
        let mut view = snap(None, Some(18)).encounter.unwrap();
        view.target_boss = boss;
        view.players[0].skills = serde_json::from_value(serde_json::json!([{ "skill": 18_010_000, "name": "Onslaught", "icon_key": null, "damage": 100, "hits": 1, "max": 100, "share": 1.0 }])).unwrap();
        Fight { ended_ms, self_name: None, view, slim: false }
    }

    /// With more kept than are kept whole, the older fights stay, slim: without their
    /// players' skills, in memory and (once the file's rewritten) on disk.
    #[test]
    fn a_longer_history_keeps_its_older_fights_slim() {
        let dir = temp_dir("history-longer");
        let file = dir.join("history.jsonl");
        let keep = HISTORY_LIMIT + 50;
        let mut h = History::load_keeping(&dir, keep);
        h.push(with_skills(0, true));
        for i in 1..=(HISTORY_LIMIT as u64 + 20) {
            h.push(with_skills(i, false));
        }
        // Nothing dropped: the boss fight (one of its kind) whole, the 20 oldest others slim.
        assert_eq!(h.len(), HISTORY_LIMIT + 21);
        let slim = |h: &History| h.newest_first().filter(|f| f.slim).map(|f| f.ended_ms).collect::<Vec<_>>();
        assert_eq!(slim(&h), (1..=20).rev().collect::<Vec<u64>>());
        let old = h.fight(1).unwrap();
        assert!(old.view.players.len() == 1 && old.view.players[0].skills.is_empty() && old.view.players[0].damage == 100);
        assert!(!h.fight(0).unwrap().slim && !h.fight(21).unwrap().slim);
        // The list asks for its newest only.
        let details = FightDetails::new(&dir);
        assert_eq!(h.summaries(&details, 5).iter().map(|f| f.ended_ms).collect::<Vec<_>>(), [220, 219, 218, 217, 216]);
        // One boss fight of the 250 of a kind it keeps, 220 others: neither kind is full.
        assert_eq!(h.filled(), (1, HISTORY_LIMIT + 20, keep));
        assert_eq!(h.summaries(&details, usize::MAX).len(), HISTORY_LIMIT + 21);
        // Loaded again: the same fights, and the file now has the old ones slim.
        let again = History::load_keeping(&dir, keep);
        assert_eq!((again.len(), slim(&again).len(), lines(&file)), (HISTORY_LIMIT + 21, 20, HISTORY_LIMIT + 21));
        let text = fs::read_to_string(&file).unwrap();
        let line = |ended: u64| text.lines().find(|l| l.starts_with(&format!("{{\"ended_ms\":{ended},"))).unwrap().to_string();
        assert!(line(5).contains("\"slim\":true") && !line(100).contains("slim") && line(5).len() < line(100).len());
        // More than it keeps: the oldest of that kind goes, the boss fight stays.
        let mut h = again;
        for i in 300..340 {
            h.push(with_skills(i, false));
        }
        assert_eq!((h.len(), h.fight(0).map(|f| f.ended_ms), h.newest_first().last().map(|f| f.ended_ms)), (keep + 1, Some(0), Some(0)));
        assert!(h.newest_first().all(|f| f.ended_ms == 0 || f.ended_ms > 10));
        // Set to keep fewer: the oldest go at once, from the file too, and what's left of
        // the newest is whole.
        h.set_keep(HISTORY_LIMIT);
        assert_eq!((h.len(), lines(&file), slim(&h).len()), (HISTORY_LIMIT + 1, HISTORY_LIMIT + 1, 0));
        fs::remove_dir_all(dir).ok();
    }

    /// Set to keep everything, nothing is ever dropped: not a fight, not its analysis.
    #[test]
    fn a_history_set_to_keep_everything_drops_nothing() {
        let dir = temp_dir("history-everything");
        let mut h = History::load_keeping(&dir, 0);
        let details = FightDetails::new(&dir);
        details.set_keep(0);
        let analysis = Analysis { view: snap(None, Some(18)).encounter.unwrap(), hits: Vec::new(), effects: Vec::new(), names: Default::default(), mob_types: Default::default(), target_hp: Vec::new(), heals: Vec::new(), taken: Vec::new(), hold: None, presses: Default::default() };
        let many = 2 * HISTORY_LIMIT as u64 + 30;
        for i in 1..=many {
            h.push(with_skills(i, false));
            if i <= 5 || i > many - 5 {
                details.save(i, &analysis, false);
            }
        }
        // All there, the oldest slim, and it never reads as full.
        assert_eq!((h.len(), h.filled()), (many as usize, (0, many as usize, 0)));
        assert!(h.fight(0).is_some_and(|f| f.slim && f.ended_ms == 1));
        assert!((1..=5).chain(many - 4..=many).all(|i| details.has(i)));
        // Loaded again the same way: still all of them.
        assert_eq!(History::load_keeping(&dir, 0).len(), many as usize);
        // Set to a size after all, the oldest go.
        h.set_keep(HISTORY_LIMIT);
        details.set_keep(3);
        assert_eq!((h.len(), details.has(1), details.has(many)), (HISTORY_LIMIT, false, true));
        assert!(HISTORY_KEEPS.contains(&0) && limit_of(0) == usize::MAX && limit_of(200) == 200);
        fs::remove_dir_all(dir).ok();
    }

    /// A page of the list doesn't end inside a dungeon run: the run's older fights come
    /// with it (the run showed 5 of its 8 fights until the older ones were asked for).
    #[test]
    fn a_page_of_the_list_takes_the_whole_of_its_last_run() {
        let dir = temp_dir("history-page");
        let mut h = History::load_keeping(&dir, 1000);
        // Oldest first: a fight on its own, a run of four (entered at 7), two more on their own.
        for (ended_ms, instance) in [(1, None), (2, Some(7)), (3, Some(7)), (4, Some(7)), (5, Some(7)), (6, None), (7, Some(9))] {
            let mut f = with_skills(ended_ms, false);
            f.view.instance_us = instance;
            h.push(f);
        }
        let details = FightDetails::new(&dir);
        let page = |most: usize| h.summaries(&details, most).iter().map(|f| f.ended_ms).collect::<Vec<_>>();
        // Ending on a fight outside a run, or on a run's oldest fight: just that many.
        assert_eq!((page(1), page(2), page(6)), (vec![7], vec![7, 6], vec![7, 6, 5, 4, 3, 2]));
        // Ending inside the run: the rest of it too, and nothing past it.
        assert_eq!((page(3), page(4)), (vec![7, 6, 5, 4, 3, 2], vec![7, 6, 5, 4, 3, 2]));
        assert_eq!(page(usize::MAX).len(), 7);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn saved_analyses_follow_how_much_the_history_keeps() {
        let dir = temp_dir("details-keep");
        let details = FightDetails::new(&dir);
        details.set_keep(3);
        let view: EncounterView = snap(None, Some(18)).encounter.unwrap();
        let analysis = Analysis { view, hits: Vec::new(), effects: Vec::new(), names: Default::default(), mob_types: Default::default(), target_hp: Vec::new(), heals: Vec::new(), taken: Vec::new(), hold: None, presses: Default::default() };
        for ended_ms in 1..=6 {
            details.save(ended_ms, &analysis, ended_ms == 1);
        }
        // The newest three of the others, and the one boss fight.
        assert_eq!([1, 2, 3, 4, 5, 6].map(|i| details.has(i)), [true, false, false, true, true, true]);
        details.set_keep(1);
        assert_eq!([1, 4, 5, 6].map(|i| details.has(i)), [true, false, false, true]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_history_file_is_trimmed_too() {
        let dir = temp_dir("history-file");
        let file = dir.join("history.jsonl");
        let plain = |i: u64| Fight { ended_ms: i, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false };
        // A file from before it was trimmed: three times what's kept.
        let old: String = (0..3 * HISTORY_LIMIT as u64).map(|i| serde_json::to_string(&plain(i)).unwrap() + "\n").collect();
        fs::write(&file, old).unwrap();
        let mut h = History::load(&dir);
        assert_eq!((h.len(), lines(&file)), (HISTORY_LIMIT, HISTORY_LIMIT), "loading drops the old fights from the file");
        assert!(!dir.join("history.jsonl.bak").exists(), "nothing was unreadable: no copy kept");
        // While running: it grows by a line a fight, and is cut back before it doubles.
        for i in 0..2 * HISTORY_LIMIT as u64 {
            h.push(plain(10_000 + i));
            assert!(lines(&file) <= 2 * HISTORY_LIMIT, "{} lines", lines(&file));
        }
        let again = History::load(&dir);
        assert_eq!(again.len(), HISTORY_LIMIT);
        assert_eq!(again.newest_first().next().map(|f| f.ended_ms), Some(10_000 + 2 * HISTORY_LIMIT as u64 - 1));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn lines_this_version_cannot_read_are_kept_in_a_copy_before_a_trim() {
        let dir = temp_dir("history-bak");
        let file = dir.join("history.jsonl");
        let plain = |i: u64| serde_json::to_string(&Fight { ended_ms: i, self_name: None, view: snap(None, Some(18)).encounter.unwrap(), slim: false }).unwrap();
        let mut old: String = (0..HISTORY_LIMIT as u64 + 5).map(|i| plain(i) + "\n").collect();
        old.push_str("{\"from\":\"a newer version\"}\n");
        fs::write(&file, &old).unwrap();
        let h = History::load(&dir);
        assert_eq!((h.len(), lines(&file)), (HISTORY_LIMIT, HISTORY_LIMIT));
        assert_eq!(fs::read_to_string(dir.join("history.jsonl.bak")).unwrap(), old);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_file_that_cannot_be_read_is_set_aside_not_written_over() {
        let dir = temp_dir("bad-file");
        // Cut short, as by a crash in the middle of an old (not atomic) save.
        let cut = r#"{"characters":{"Nene":{"7":{"kills":3,"wipes":"#;
        fs::write(dir.join("attempts.json"), cut).unwrap();
        fs::write(dir.join("bests.json"), cut).unwrap();
        fs::write(dir.join("settings.json"), "not json").unwrap();
        let history = History::load(&dir);
        let mut attempts = Attempts::load(&dir, &history);
        let bests = Bests::load(&dir);
        let settings = Settings::load(&dir);
        assert!(attempts.all().is_empty() && bests.by_character.is_empty());
        assert_eq!(settings.refresh_ms, DEFAULT_REFRESH_MS, "the defaults, then");
        for name in ["attempts.json", "bests.json", "settings.json"] {
            assert!(!dir.join(name).exists(), "{name} is out of the way");
        }
        assert_eq!(fs::read_to_string(dir.join("attempts.json.bad")).unwrap(), cut, "and kept as it was");
        assert_eq!(fs::read_to_string(dir.join("settings.json.bad")).unwrap(), "not json");
        // The next save starts a new file; the old one is still there.
        attempts.record(&boss_try(FightEnd::Kill, None, 60.0), 1, Some("Nene"));
        assert!(dir.join("attempts.json").exists() && dir.join("attempts.json.bad").exists());
        assert!(!dir.join("attempts.json.tmp").exists(), "written whole, under its own name");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_pvp_log_and_the_dungeon_runs_are_trimmed_on_the_file_too() {
        let dir = temp_dir("logs");
        let run = |entered_us: u64, stage: u64| meter_core::dungeon::Instance {
            map: 600_072,
            entered_us,
            started_us: Some(entered_us + 1),
            completed_us: None,
            stages: [stage, 0, 0, 0, 0, 0],
        };
        // One run, saved again at each of 200 changes.
        let mut i = Instances::load(&dir);
        for stage in 1..=200 {
            i.record(run(5, stage));
        }
        let file = dir.join("instances.jsonl");
        assert_eq!(lines(&file), 200);
        let again = Instances::load(&dir);
        assert_eq!((lines(&file), again.get(5).map(|r| r.stages[0])), (1, Some(200)), "just the run as it ended");
        fs::remove_dir_all(dir).ok();
    }

    /// A boss fight against mob type 7: how it ended, how low the boss got, how long.
    fn boss_try(end: FightEnd, low: Option<f64>, secs: f64) -> EncounterView {
        let mut v = snap(None, Some(18)).encounter.unwrap();
        (v.target_boss, v.target_type, v.end, v.target_low_hp, v.duration_s) = (true, Some(7), Some(end), low, secs);
        v
    }

    #[test]
    fn attempts_count_each_characters_kills_and_wipes() {
        let dir = temp_dir("attempts");
        let mut a = Attempts::load(&dir, &History::load(&dir));
        a.record(&boss_try(FightEnd::Wipe, Some(0.8), 60.0), 1000, Some("Nene"));
        a.record(&boss_try(FightEnd::Wipe, Some(0.6), 90.0), 2000, Some("Nene"));
        a.record(&boss_try(FightEnd::Wipe, Some(0.7), 80.0), 3000, Some("Nene"));
        a.record(&boss_try(FightEnd::Kill, Some(0.0), 200.0), 4000, Some("Nene"));
        a.record(&boss_try(FightEnd::Kill, Some(0.0), 150.0), 5000, Some("Nene"));
        // Another character's, and fights that aren't tries: idle, or not a boss.
        a.record(&boss_try(FightEnd::Wipe, Some(0.9), 30.0), 6000, Some("Alt"));
        a.record(&boss_try(FightEnd::Idle, Some(0.5), 30.0), 7000, Some("Nene"));
        let mut trash = boss_try(FightEnd::Kill, None, 10.0);
        trash.target_boss = false;
        a.record(&trash, 8000, Some("Nene"));

        let t = a.get(Some("Nene"), 7).unwrap().clone();
        assert_eq!((t.kills, t.wipes, t.attempts()), (2, 3, 5));
        assert_eq!((t.best_wipe, t.best_wipe_ms), (Some(0.6), 2000), "the wipe that got lowest");
        assert_eq!((t.fastest_kill_s, t.first_kill_ms), (Some(150.0), Some(4000)));
        assert_eq!((t.first_ms, t.last_ms, t.fight_s), (1000, 5000, 580.0));
        assert_eq!(a.get(Some("Alt"), 7).map(Tally::attempts), Some(1));
        // Kept, and kept apart from the history.
        let again = Attempts::load(&dir, &History::load(&dir));
        assert_eq!(again.get(Some("Nene"), 7), Some(&t));
        let mut again = again;
        again.clear("Alt");
        assert!(Attempts::load(&dir, &History::load(&dir)).get(Some("Alt"), 7).is_none());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn attempts_keep_where_the_latest_try_was() {
        let dir = temp_dir("attempts-place");
        let mut a = Attempts::load(&dir, &History::load(&dir));
        let mut add = |at: u64, map: Option<u32>, event: Option<&str>| {
            let mut v = boss_try(FightEnd::Wipe, None, 60.0);
            (v.map, v.map_event) = (map, event.map(str::to_string));
            a.record(&v, at, Some("Nene"));
            let t = a.get(Some("Nene"), 7).unwrap();
            (t.map, t.map_event.clone())
        };
        let hard = Some("MadeUpKeep_Hard_MapEvent".to_string());
        assert_eq!(add(1000, None, None), (None, None));
        assert_eq!(add(2000, Some(700_001), hard.as_deref()), (Some(700_001), hard.clone()));
        // A try nothing is known of, or on the same map before its name came: as it was.
        assert_eq!(add(3000, None, None), (Some(700_001), hard.clone()));
        assert_eq!(add(4000, Some(700_001), None), (Some(700_001), hard.clone()));
        // One counted late doesn't win over the latest; another map takes the name with it.
        assert_eq!(add(500, Some(700_009), None), (Some(700_001), hard));
        assert_eq!(add(5000, Some(700_002), None), (Some(700_002), None));
        // Kept in the file, and what isn't known is left out of it.
        let again = Attempts::load(&dir, &History::load(&dir));
        assert_eq!(again.get(Some("Nene"), 7).map(|t| (t.map, t.attempts())), Some((Some(700_002), 6)));
        let text = fs::read_to_string(dir.join("attempts.json")).unwrap();
        assert!(text.contains("\"map\": 700002") && !text.contains("map_event"), "{text}");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn attempts_and_fights_saved_before_the_place_was_kept_load() {
        let dir = temp_dir("place-before");
        let old = r#"{ "characters": { "Nene": { "7": { "kills": 2, "wipes": 1, "first_ms": 10, "last_ms": 30, "first_kill_ms": 20, "fastest_kill_s": 61.5, "best_wipe": 0.25, "best_wipe_ms": 10, "fight_s": 200.0 } } } }"#;
        fs::write(dir.join("attempts.json"), old).unwrap();
        let line = r#"{"ended_ms":10000,"self_name":"Nene","view":{"active":false,"duration_s":10.0,"total_damage":100,"total_dps":10.0,"target":null,"target_id":1,"target_type":7,"target_count":1,"start_us":0,"end_us":10000000,"players":[]}}"#;
        let on_a_map = line.replace("\"players\"", "\"map\":700001,\"instance_us\":5,\"players\"").replace("\"ended_ms\":10000", "\"ended_ms\":20000");
        fs::write(dir.join("history.jsonl"), format!("{line}\n{on_a_map}\n")).unwrap();
        let history = History::load(&dir);
        let t = Attempts::load(&dir, &history).get(Some("Nene"), 7).unwrap().clone();
        assert_eq!((t.kills, t.wipes, t.fastest_kill_s, t.map, t.map_event), (2, 1, Some(61.5), None, None));
        let fights = history.summaries(&FightDetails::new(&dir), usize::MAX);
        let places: Vec<_> = fights.iter().map(|f| (f.ended_ms, f.instance_us, f.map, f.map_event.clone())).collect();
        assert_eq!(places, [(20_000, Some(5), Some(700_001), None), (10_000, None, None, None)]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_fights_line_has_its_place_but_doesnt_send_it_to_the_page() {
        let dir = temp_dir("line-place");
        let mut h = History::load(&dir);
        let mut view = boss_try(FightEnd::Kill, None, 60.0);
        (view.map, view.map_event) = (Some(700_001), Some("MadeUpKeep_Hard_MapEvent".into()));
        h.push(Fight { ended_ms: 7, self_name: None, view, slim: false });
        // (From the file, so what it says is kept there.)
        let line = History::load(&dir).summaries(&FightDetails::new(&dir), 1).remove(0);
        assert_eq!((line.map, line.map_event.as_deref()), (Some(700_001), Some("MadeUpKeep_Hard_MapEvent")));
        let sent = serde_json::to_value(&line).unwrap();
        assert!(sent.get("map").is_none() && sent.get("map_event").is_none() && sent.get("dungeon").is_some());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn attempts_start_from_the_history() {
        let dir = temp_dir("attempts-seed");
        let mut h = History::load(&dir);
        h.push(Fight { ended_ms: 10, self_name: Some("Nene".into()), view: boss_try(FightEnd::Wipe, Some(0.5), 60.0), slim: false });
        h.push(Fight { ended_ms: 20, self_name: Some("Nene".into()), view: boss_try(FightEnd::Kill, Some(0.0), 60.0), slim: false });
        let a = Attempts::load(&dir, &h);
        assert_eq!(a.get(Some("Nene"), 7).map(|t| (t.kills, t.wipes)), Some((1, 1)));
        // Only the first time: the next start reads the file, not the history again.
        h.push(Fight { ended_ms: 30, self_name: Some("Nene".into()), view: boss_try(FightEnd::Wipe, Some(0.4), 60.0), slim: false });
        assert_eq!(Attempts::load(&dir, &h).get(Some("Nene"), 7).map(|t| t.wipes), Some(1));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_new_install_gets_the_defaults() {
        let s = Settings::load(&temp_dir("no-settings"));
        assert!(s.boss_hp);
        assert_eq!((s.alert_lead_min, s.timer_region.as_str(), s.hide_after_s), (5, "as", 0));
    }

    #[test]
    fn the_scope_follows_your_party_unless_chosen() {
        let mut s = Settings::default();
        assert_eq!((s.scope_for(0), s.scope_for(1), s.scope_for(5)), (Scope::Mine, Scope::Mine, Scope::Party));
        s.manual_scope = true;
        s.scope = Scope::Everyone;
        assert_eq!(s.scope_for(5), Scope::Everyone);
        // Settings from before this follow the party.
        let dir = temp_dir("auto-scope");
        fs::write(dir.join("settings.json"), r#"{ "scope": "everyone" }"#).unwrap();
        assert_eq!(Settings::load(&dir).scope_for(5), Scope::Party);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn dungeon_runs_are_kept() {
        use meter_core::dungeon::Instance;
        let dir = temp_dir("instances");
        let mut i = Instances::load(&dir);
        let entered = Instance { map: 600_072, entered_us: 1, started_us: None, completed_us: None, stages: [0; meter_core::dungeon::MAX_STAGES] };
        i.record(entered);
        assert!(i.get(1).is_none(), "no countdown: not a dungeon");
        i.record(Instance { started_us: Some(2), ..entered });
        i.record(Instance { started_us: Some(2), completed_us: Some(9), ..entered });
        let again = Instances::load(&dir);
        assert_eq!(again.get(1).and_then(|i| i.completed_us), Some(9));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn old_show_everyone_becomes_the_everyone_scope() {
        let dir = temp_dir("scope");
        fs::write(dir.join("settings.json"), r#"{ "everyone": true }"#).unwrap();
        assert_eq!(Settings::load(&dir).scope, Scope::Everyone);
        fs::write(dir.join("settings.json"), r#"{ "scope": "party" }"#).unwrap();
        assert_eq!(Settings::load(&dir).scope, Scope::Party);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn colours_of_your_own() {
        let mut a = Appearance::default();
        a.update(AppearanceChange {
            theme: Some("#3A7BD5".into()),
            bar_color: Some("#00ff88".into()),
            highlight: Some("off".into()),
            ..AppearanceChange::default()
        });
        assert_eq!((a.theme.as_str(), a.bar_color.as_str(), a.highlight.as_str()), ("#3a7bd5", "#00ff88", "off"));
        // Not quite a colour: kept as it was.
        for bad in ["#12345", "#1234567", "3a7bd5x", "#ggg000", "red"] {
            a.update(AppearanceChange { theme: Some(bad.into()), ..AppearanceChange::default() });
        }
        assert_eq!(a.theme, "#3a7bd5");
        assert_eq!(a.clone().sanitized(), a);
    }

    #[test]
    fn status_and_bar_colours_line_strength_and_colour_amount() {
        let of = |a: &Appearance| [&a.ok_color, &a.warn_color, &a.bad_color, &a.hp_color, &a.mp_color, &a.line_strength, &a.color_amount].map(Clone::clone);
        let first = ["theme", "theme", "theme", "theme", "theme", "normal", "themed"].map(String::from);
        assert_eq!(of(&Appearance::default()), first);
        // A save from before there were any: as it was, with these at their first.
        let old = r##"{ "theme": "teal", "accent_color": "#aabbcc", "fill_color": "theme", "opacity": 40, "backdrop": "tinted" }"##;
        let a = serde_json::from_str::<Appearance>(old).unwrap().sanitized();
        assert_eq!(of(&a), first);
        assert_eq!(a, Appearance { theme: "teal".into(), accent_color: "#aabbcc".into(), opacity: 40, backdrop: "tinted".into(), ..Appearance::default() });
        // As the pages send them.
        let mut a = Appearance::default();
        let change = r##"{ "okColor": "#5AA9FF", "warnColor": "#ff9f1c", "badColor": "#E667C8", "hpColor": "#112233", "mpColor": "#445566", "lineStrength": "faint", "colorAmount": "quiet" }"##;
        a.update(serde_json::from_str(change).unwrap());
        let picked = ["#5aa9ff", "#ff9f1c", "#e667c8", "#112233", "#445566", "faint", "quiet"].map(String::from);
        assert_eq!(of(&a), picked);
        assert_eq!(a.clone().sanitized(), a);
        // What isn't a colour, or a name there is, changes nothing.
        a.update(serde_json::from_str(r##"{ "okColor": "green", "warnColor": "#12345", "badColor": "", "hpColor": "#ggg000", "mpColor": "Theme", "lineStrength": "Strong", "colorAmount": "loud" }"##).unwrap());
        assert_eq!(of(&a), picked);
        // One of them is put back alone.
        a.update(AppearanceChange { bad_color: Some("theme".into()), line_strength: Some("normal".into()), ..AppearanceChange::default() });
        assert_eq!((a.bad_color.as_str(), a.line_strength.as_str(), a.ok_color.as_str()), ("theme", "normal", "#5aa9ff"));
        // In a file edited by hand it goes back to the first.
        let broken = r##"{ "ok_color": "green", "warn_color": "#12", "bad_color": "", "hp_color": "#zzzzzz", "mp_color": "red", "line_strength": "thick", "color_amount": "" }"##;
        assert_eq!(serde_json::from_str::<Appearance>(broken).unwrap().sanitized(), Appearance::default());
    }

    #[test]
    fn a_themes_ornaments_are_kept_as_picked() {
        assert_eq!(Appearance::default().ornaments, "regalia");
        // A save from before there were any, in a theme that has them or another.
        for theme in ["tier1", "elyos", "asmodian", "daeva", "teal"] {
            let old = serde_json::json!({ "theme": theme, "line_strength": "strong", "color_amount": "bold" });
            let a = serde_json::from_value::<Appearance>(old).unwrap().sanitized();
            assert_eq!((a.theme.as_str(), a.ornaments.as_str(), a.line_strength.as_str()), (theme, "regalia", "strong"));
        }
        // As the pages send them, saved and read back; a word there isn't changes nothing.
        let mut a = Appearance::default();
        for level in ORNAMENTS {
            a.update(serde_json::from_value(serde_json::json!({ "ornaments": level })).unwrap());
            for bad in ["Trim", "crest", ""] {
                a.update(serde_json::from_value(serde_json::json!({ "ornaments": bad })).unwrap());
            }
            let saved = serde_json::to_value(&a).unwrap();
            assert_eq!(saved["ornaments"], level);
            assert_eq!(serde_json::from_value::<Appearance>(saved).unwrap().sanitized(), a);
        }
        // One pick for all the themes that have them: it goes from one to the next.
        a.update(AppearanceChange { ornaments: Some("trim".into()), ..AppearanceChange::default() });
        for theme in ["tier1", "elyos", "asmodian", "daeva"] {
            a.update(AppearanceChange { theme: Some(theme.into()), ..AppearanceChange::default() });
            assert_eq!((a.theme.as_str(), a.ornaments.as_str()), (theme, "trim"));
        }
        // Another change, another theme too, leaves the pick.
        a.update(AppearanceChange { theme: Some("teal".into()), line_strength: Some("faint".into()), ..AppearanceChange::default() });
        assert_eq!((a.theme.as_str(), a.ornaments.as_str()), ("teal", "trim"));
        // In a file edited by hand it goes back to the first.
        assert_eq!(serde_json::from_str::<Appearance>(r#"{ "ornaments": "loud" }"#).unwrap().sanitized(), Appearance::default());
    }

    #[test]
    fn every_theme_is_kept_as_picked() {
        // Those with ornaments come last, a guild's and then Atreia's: the factions', and neither's.
        assert!(THEMES.ends_with(&["tier1", "elyos", "asmodian", "daeva"]));
        for theme in THEMES {
            let mut a = Appearance::default();
            a.update(AppearanceChange { theme: Some(theme.into()), ..AppearanceChange::default() });
            assert_eq!(a.theme, theme);
            // And read back from the settings file.
            assert_eq!(a.clone().sanitized(), a);
        }
        // One only a later version has is the first here, and costs nothing else that was picked.
        let later = serde_json::json!({ "theme": "balaur", "ornaments": "trim", "line_strength": "strong", "opacity": 40 });
        let a = serde_json::from_value::<Appearance>(later).unwrap().sanitized();
        assert_eq!(a, Appearance { ornaments: "trim".into(), line_strength: "strong".into(), opacity: 40, ..Appearance::default() });
    }

    #[test]
    fn appearance_stays_valid() {
        let mut a = Appearance::default();
        a.update(AppearanceChange {
            theme: Some("neon".into()),
            bar_color: Some("plaid".into()),
            highlight: Some("rainbow".into()),
            font_size: Some(99),
            font: Some("x\"; }".into()),
            opacity: Some(250),
            backdrop: Some("fog".into()),
            ..AppearanceChange::default()
        });
        assert_eq!(a.theme, "night");
        assert_eq!(a.bar_color, "theme");
        assert_eq!(a.highlight, "self");
        assert_eq!(a.font_size, 18);
        // An unusable font name is refused: the default stays.
        assert_eq!(a.font, "Launcher");
        assert_eq!(a.opacity, 100);
        // A stepper that overshoots below zero (the old 62% default, minus 5s) clamps.
        a.update(AppearanceChange {
            opacity: Some(-3),
            font_size: Some(-1),
            ..AppearanceChange::default()
        });
        assert_eq!((a.opacity, a.font_size), (0, 10));
        assert_eq!(a.backdrop, "frosted");
        // An older settings file without appearance gets the defaults.
        let old: Settings = serde_json::from_str(r#"{ "record": true }"#).unwrap();
        assert_eq!(old.appearance, Appearance::default());
        let broken: Appearance =
            serde_json::from_str(r#"{ "theme": "x", "font_size": 40, "opacity": 101, "backdrop": "x" }"#).unwrap();
        assert_eq!(broken.sanitized(), Appearance::default());
        // The old class-colours switch carries over.
        let old: Appearance = serde_json::from_str(r#"{ "class_colors": true }"#).unwrap();
        assert_eq!(old.sanitized().bar_color, "class");
    }
}
