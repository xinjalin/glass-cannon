//! Glass Cannon: a DPS meter for Aion 2, in an overlay over the game.
//!
//! The app opens to a small launcher and starts capturing straight away. A background
//! engine thread captures the game's traffic (or replays a recording) and feeds the meter;
//! the overlay (one window over the game's picture, holding the meter and the other
//! widgets) polls `snapshot` to draw it. Finished fights go to a local history. The
//! launcher starts and stops the overlay and has everything else in pages of its one window
//! (see shell.rs). No admin rights and no network access: the game data ships in the release.
//!
//! Options:
//!   --replay <session folder>   play back a recorded capture
//!   --speed <n>                 replay speed multiplier (default 1)
//!   --process <name>            game executable name to look for (default AION2)
//!   --startup                   start with the launcher minimised (what Windows starts at sign-in)
//!   --hidden                    start without showing the launcher (for scripted checks)
//!   --walk-pages                open every page of the launcher in turn (scripts/start-check.ps1)
//!
//! Started again while it runs, it brings up the launcher that's there and ends (onecopy.rs).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

use meter_core::live::{self, LiveEvent, LiveOptions};
use meter_core::meter::{CastCounts, EncounterView, Glance, LiveBossCast, Meter, Scope, Snapshot, TargetView, DEFAULT_IDLE_TIMEOUT_US};
use meter_core::recorder::Side;
use meter_core::session;

mod a2tracker;
mod actionbar;
mod analysis;
mod batch;
mod attempts;
mod blackmarket;
mod market;
mod bosscasts;
mod collection;
mod checklist;
mod dummy;
mod farm;
mod fonts;
mod game_window;
mod gamedata;
mod grades;
mod hotkeys;
mod hud;
mod inspect;
mod arcana;
mod launcher;
mod launcherlook;
mod battles;
mod legions;
mod connection;
mod onecopy;
mod ownprices;
mod pages;
mod perflog;
mod ranks;
mod menus;
mod layout;
mod ping;
mod placement;
mod popout;
mod prices;
mod runs;
mod settings;
mod shell;
mod sounds;
mod startup;
mod setup;
mod store;
mod style;
mod targetframe;
mod castbar;
mod characternotice;
mod combattext;
mod companion;
mod attackdirection;
mod statuseffects;
mod vitals;
mod walk;
mod widgets;
mod intervals;
mod enrage;
mod cleanse;
mod deathpopup;
mod marketpins;
mod tickets;
mod update;
mod corridor;
mod invasions;

use gamedata::GameData;
use store::{Appearance, Fight, FightDetails, History, Instances, KnownPlayers, Profile, Settings};

const RETRY_AFTER: Duration = Duration::from_secs(5);
const LAUNCHER: &str = "launcher";
/// The black market's small window: it comes up by itself at the merchant (the launcher has
/// the same page, for the rest of the time).
const BLACK_MARKET: &str = "blackmarket";

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Idle,
    Starting,
    Waiting,
    Capturing,
    Replay,
    Error,
}

#[derive(Debug, Clone, Serialize)]
struct Status {
    phase: Phase,
    message: String,
    dropped: u64,
    /// Game messages that came while another game connection was delivering too (two game
    /// clients, or a relay passing the game on twice): counted, never dropped.
    overlapping: u64,
}

struct Engine {
    meter: Mutex<Meter>,
    status: Mutex<Status>,
    started: AtomicBool,
    /// Replays run on the recording's clock instead of the wall clock.
    replay_clock: Option<AtomicU64>,
    /// Set when new game messages reach the meter, for the "as it happens" refresh.
    changed: (Mutex<bool>, Condvar),
}

impl Engine {
    fn now(&self) -> u64 {
        match &self.replay_clock {
            Some(c) => c.load(Ordering::Relaxed),
            None => live::now_us(),
        }
    }

    fn meter(&self) -> MutexGuard<'_, Meter> {
        lock(&self.meter)
    }

    fn set_status(&self, phase: Phase, message: impl Into<String>) {
        let mut s = lock(&self.status);
        s.phase = phase;
        s.message = message.into();
    }

    fn update_status(&self, f: impl FnOnce(&mut Status)) {
        f(&mut lock(&self.status));
    }

    fn mark_changed(&self) {
        *lock(&self.changed.0) = true;
        self.changed.1.notify_one();
    }

    /// Waits up to `timeout` for new messages; true if there were some.
    fn wait_changed(&self, timeout: Duration) -> bool {
        let guard = lock(&self.changed.0);
        let (mut changed, _) = self
            .changed
            .1
            .wait_timeout_while(guard, timeout, |c| !*c)
            .unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut *changed)
    }
}

/// Everything the windows talk to. Built before any window exists, so a page can never
/// ask too early.
pub struct AppState {
    engine: Arc<Engine>,
    data: Mutex<GameData>,
    history: Mutex<History>,
    /// Full analyses of recent fights.
    details: FightDetails,
    /// Dungeon runs' start and completion, as the game reported them.
    instances: Mutex<Instances>,
    /// The page the launcher shows, and what's waiting for each.
    shown: shell::Shown,
    /// What the analysis page shows.
    analysis_selection: Mutex<analysis::Selection>,
    profile: Mutex<Profile>,
    settings: Mutex<Settings>,
    config_dir: PathBuf,
    exe_dir: PathBuf,
    args: Args,
    /// Whether the running capture is saving packets (settings changes apply next start).
    recording_now: AtomicBool,
    /// The overlay's widgets' boxes, and whether they're being arranged.
    hud_rects: Mutex<Vec<hud::HitRect>>,
    hud_panels: Mutex<Vec<hud::HitRect>>,
    /// Black market pages came in (the merchant opened in game), and when its window last
    /// came up by itself.
    black_market_opened: AtomicBool,
    black_market_auto_at: std::sync::atomic::AtomicU64,
    /// The black market window is up because the merchant opened: it goes again when you
    /// leave the merchant (see `hud::watch`), clicked into or not.
    black_market_auto_shown: AtomicBool,
    /// You're at the merchant (its pages came in, and you haven't been seen leaving): its
    /// window comes up once a visit.
    black_market_visit: AtomicBool,
    /// Every widget on screen (the menu check leaves them out of what it reads).
    hud_drawn: Mutex<Vec<hud::HitRect>>,
    /// The meter widget's box, when it shows.
    hud_meter: Mutex<Option<hud::HitRect>>,
    /// The widgets stepped aside for a menu over a party-finder lobby: the meter stays,
    /// showing the party.
    lobby_menu: AtomicBool,
    hud_editing: AtomicBool,
    /// A hotkey is being picked in the settings: none go off meanwhile.
    hotkeys_paused: AtomicBool,
    /// Where each hotkey stands (registered, taken by another app…), for the settings.
    hotkey_states: Mutex<std::collections::BTreeMap<&'static str, &'static str>>,
    /// The overlay's widgets are hidden for now by the hotkey (not saved).
    hud_hidden: AtomicBool,
    /// Why the widgets are stepping aside now: "", "menu" or "hotkey".
    step_aside: Mutex<&'static str>,
    /// The menu check's last results: how X-like and how arrow-like the top-right corner
    /// was (for the setting's tooltip).
    menu_checks: Mutex<std::collections::VecDeque<(u8, u8)>>,
    /// What the menu check last made of the top of the screen (a window's close X).
    window_look: Mutex<Option<menus::WindowLook>>,
    /// The game's window is up, and the overlay is over it (kept by the HUD's watcher).
    game_found: AtomicBool,
    hud_shown: AtomicBool,
    /// Player names saved by an earlier run, until we know whether they're from this login.
    known_players: Mutex<Option<KnownPlayers>>,
    /// How many named players were last saved to `players.json`.
    players_saved: AtomicUsize,
    /// PvP sessions.
    pvp: Mutex<store::PvpLog>,
    /// Field bosses from the world map.
    field_bosses: Mutex<store::FieldBosses>,
    /// Your best against each boss.
    bests: Mutex<store::Bests>,
    /// Every boss kill and wipe, per character (the attempts window).
    attempts: Mutex<store::Attempts>,
    /// Every boss's distinct casts, for the boss casts window.
    boss_casts: Mutex<store::BossCastBook>,
    pets: Mutex<store::PetBook>,
    /// What you've gained since the farming widget was last reset.
    farm: Mutex<farm::Farm>,
    /// Each character's skins and wings.
    collection: Mutex<store::CollectionBook>,
    /// Content tickets and Abyss artifacts, as last sent.
    contents: Mutex<store::KnownContents>,
    /// kisk.app's legion lists, as last read (the legions window).
    legions: legions::Legions,
    /// aion2index's rankings pages, as read (the inspect window's character search).
    ranks: ranks::Ranks,
    /// Characters looked up in the official index (the inspect window).
    inspect: inspect::Inspect,
    /// The black market's small window has been placed once.
    black_market_placed: AtomicBool,
    /// What the Black Cloud Merchant offers each character (the black market window).
    black_market: Mutex<blackmarket::BlackMarket>,
    /// Each character's weekly Odyle sources (the checklist window).
    checklist: Mutex<checklist::Checklist>,
    /// Where every window was last (saved as they move, at most once a second).
    placements: Mutex<placement::Placements>,
    /// Your training dummy runs, and dummy mode's state on the meter.
    dummy: Mutex<dummy::DummyBook>,
    dummy_tracker: Mutex<dummy::DummyTracker>,
    /// The meter showed a fight on a dummy last time: it counts your damage only.
    dummy_active: AtomicBool,
    /// Each character's content tickets (the checklist window).
    tickets: Mutex<tickets::TicketBook>,
    /// Your trades at the trade broker, per character (the market window).
    trades: Mutex<market::TradeLog>,
    /// A2-Tracker's prices, as read (the market window, and the market pins widget).
    a2tracker: Arc<a2tracker::Reader>,
    /// Every source of market prices, that reader among them (the market window).
    prices: prices::Sources,
    /// The prices you typed in yourself (the market window), read when first asked for.
    own_prices: ownprices::Own,
    /// The newer release there is on GitHub, and the switch for looking.
    updates: update::Updates,
    /// The market pins widget's last refresh and the one before (in memory only).
    market_pins: Mutex<marketpins::Memory>,
    /// The world events the timer pins were last told of, and whether the meter heard the game.
    invasions_told: Mutex<(Vec<invasions::WorldEventView>, bool)>,
    /// Since when the game has been heard without the meter knowing which character is yours
    /// (the character notice); None while it knows, or hears nothing.
    character_unknown: Mutex<Option<Instant>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize)]
struct View {
    status: Status,
    /// The fight without its deaths' recaps and its boss's casts (see [`Glance`]): those are
    /// the analysis window's, through its own command.
    meter: Snapshot,
    /// Who died in the fight shown: a player's entity for each death, in order.
    fallen: Vec<u64>,
    /// How many skill names are loaded (0 = no game data yet).
    skills_loaded: usize,
    /// Why none are loaded, when that's the case.
    skills_problem: Option<String>,
    /// Your name came from memory (the game hasn't said who you are yet this session).
    name_remembered: bool,
    history_count: usize,
    /// Whose damage counts follows your party (not chosen by hand).
    auto_scope: bool,
    appearance: Appearance,
    /// How often the overlay should ask again, in milliseconds.
    refresh_ms: u32,
    meter_view: store::MeterView,
    /// The meter fits its height to what it shows (else the height given while arranging).
    meter_fit: bool,
    /// The party view's order (one of `store::PARTY_SORTS`).
    party_sort: String,
    /// Characters can be looked up (the eye on the party view's rows).
    inspect_lookups: bool,
    /// The game's own ping (live capture only).
    ping_ms: Option<u32>,
    /// For the alerts the overlay shows before events.
    timer_region: String,
    alerts: Vec<String>,
    alert_lead_min: u32,
    hide_after_s: u32,
    meter_hide_after_s: Option<u32>,
    boss_hp: bool,
    boss_casts: bool,
    /// The meter's target line is on (settings → on the meter → target), the target frame
    /// widget, which has it all, being off; and the target for it.
    target_line: bool,
    target: Option<TargetView>,
    /// Your best against the boss being fought.
    best: Option<store::Best>,
    /// What the boss cast next the last time you fought it, from where this fight is.
    boss_next: Option<NextCast>,
    /// The boss's next casts and whether its cast now is dangerous (the overlay's boss
    /// alerts), and whether they sound.
    boss_ahead: BossAhead,
    /// Dungeon bosses' mechanics going on now (settings → boss mechanics), most important
    /// first: the boss warnings show them before the casts.
    boss_mechanics: Vec<meter_core::mechanics::Alert>,
    alert_sound: bool,
    /// What the alerts play (settings → alerts): the main volume and each widget's own, each
    /// alert's and boss cast's sound, and the files to have ready.
    sounds: sounds::SoundSetup,
    /// Hidden cubes in view.
    cubes: Vec<meter_core::cubes::CubeView>,
    /// Pet souls gained since the last snapshot, with each pet's progress.
    souls: Vec<meter_core::pets::SoulGain>,
    /// Dummy mode, while the fight shown is on a training dummy.
    dummy: Option<dummy::DummyLive>,
    /// World PvP: the PvP session going on (fights with players outside your party).
    pvp: Option<meter_core::pvp::PvpSession>,
    /// Your Odyle energy as the game last sent it: basic and charged.
    odyle: Option<(u32, u32)>,
    /// A menu over a party-finder lobby: the meter stays up and shows the party.
    lobby_menu: bool,
    /// The world events the game says are on (settings → invasions from the game; none
    /// when it's off), and whether the invasion's alert waits for the game's word.
    world_events: Vec<invasions::WorldEventView>,
    invasion_watch: bool,
}

/// A boss's next cast, as it came the last time you fought it.
#[derive(Serialize)]
struct NextCast {
    skill: u32,
    skill_name: Option<String>,
    cast_ms: u32,
    /// How long after it went off its marked areas landed (0: none).
    lands_ms: u32,
    /// Worth a warning: see [`dangerous`].
    danger: bool,
    /// Shown by the boss timers: as you set it in the boss casts window, else as the
    /// warning goes.
    timer: bool,
    /// Seconds from now.
    in_s: f64,
}

/// The boss's casts ahead, and the one it's casting now that's dangerous, if any.
#[derive(Serialize, Default)]
struct BossAhead {
    /// The cast to warn of: the dangerous one that comes first. The meter's cast line may be
    /// showing another (a harmless one that comes sooner).
    cast: Option<LiveBossCast>,
    /// There is one: a warning, not just a bar.
    cast_danger: bool,
    /// Its next casts that matter (at most [`UPCOMING`], within [`UPCOMING_S`]).
    upcoming: Vec<NextCast>,
}

/// Bosses cast these this often or more in a fight as routine; they're not worth a warning.
const ROUTINE_CASTS: usize = 8;
const UPCOMING: usize = 5;
const UPCOMING_S: f64 = 60.0;
/// A cast this long (or one that marks the ground) is dangerous, unless you say otherwise.
/// 2.5 s: at 2 s, bosses' short casts of 2.0-2.2 s chimed every few seconds in a fight.
/// (analysis.js's `looksDangerous` says the same for the [boss] tab.)
const DANGER_CAST_MS: u32 = 2500;

/// Whether a boss skill gets a warning: as you marked it (the analysis window's [boss]
/// tab), else when it marks the ground or takes [`DANGER_CAST_MS`] or more to cast.
pub(crate) fn dangerous(marks: &std::collections::BTreeMap<u32, bool>, skill: u32, cast_ms: u32, lands_ms: u32) -> bool {
    marks.get(&skill).copied().unwrap_or(lands_ms > 0 || cast_ms >= DANGER_CAST_MS)
}

/// Which boss casts are warned of, where it's been said: yours (settings, the boss casts
/// window), then the app's defaults (boss-cast-defaults.json), then our data's.
pub(crate) fn cast_marks(app: &AppState, data: &GameData) -> std::collections::BTreeMap<u32, bool> {
    let mut marks = lock(&app.settings).boss_skill_alerts.clone();
    for (skill, on) in data.default_cast_warns() {
        marks.entry(skill).or_insert(on);
    }
    for &skill in data.warn_casts() {
        marks.entry(skill).or_insert(true);
    }
    marks
}

/// Of a boss's casts under way (the one that comes first before the rest): the one the
/// meter's cast line has, the first that's `shown`; and the one to warn of, the first of
/// those that's a `danger`.
fn pick_live(live: Vec<LiveBossCast>, shown: impl Fn(u32) -> bool, danger: impl Fn(&LiveBossCast) -> bool) -> (Option<LiveBossCast>, Option<LiveBossCast>) {
    let mut live = live.into_iter().filter(|c| shown(c.skill)).peekable();
    let line = live.peek().cloned();
    (line, live.find(|c| danger(c)))
}

/// The boss casts the meter shows: not routine (cast [`ROUTINE_CASTS`] times or more in
/// the last fight against it, or in this one so far: `counts`). Picks the live cast to show
/// and the one to warn of (see [`pick_live`]), and gives what it cast next the last time
/// (with a cast time or landing areas: a mechanic), from where this fight is.
fn boss_casts_to_show(
    history: &store::History,
    data: &GameData,
    marks: &std::collections::BTreeMap<u32, bool>,
    timers: &std::collections::BTreeMap<u32, bool>,
    enc: &mut EncounterView,
    counts: &CastCounts,
) -> BossAhead {
    let kind = counts.boss_type.or(enc.target_type);
    let last = kind.and_then(|kind| {
        history.newest_first().find(|f| f.view.start_us != enc.start_us && f.view.boss_casts.iter().any(|c| c.boss_type == Some(kind)))
    });
    let casts = last.map_or(&[][..], |f| &f.view.boss_casts[..]);
    let before = CastCounts::of(casts);
    let routine = |skill: u32| [&before, counts].iter().any(|n| n.times(skill) >= ROUTINE_CASTS);
    // Its landing areas last time, for a cast that hasn't gone off yet.
    let lands_before = |skill: u32| casts.iter().filter(|c| c.skill == skill).map(|c| c.lands_ms).max().unwrap_or(0);
    let (line, cast) = pick_live(
        std::mem::take(&mut enc.boss_live),
        |skill| !routine(skill) || marks.get(&skill) == Some(&true),
        |c| dangerous(marks, c.skill, c.cast_ms, c.lands_ms.max(lands_before(c.skill))),
    );
    enc.boss_cast = line;
    let cast_danger = cast.is_some();
    let Some(now) = enc.boss_now_s else {
        return BossAhead { cast, cast_danger, upcoming: Vec::new() };
    };
    let upcoming = casts
        .iter()
        .filter(|c| c.at_s > now && c.at_s - now <= UPCOMING_S)
        .filter(|c| marks.get(&c.skill) == Some(&true) || timers.get(&c.skill) == Some(&true) || (!routine(c.skill) && (c.cast_ms > 0 || c.lands_ms > 0)))
        .take(UPCOMING)
        .map(|c| {
            let danger = dangerous(marks, c.skill, c.cast_ms, c.lands_ms);
            NextCast {
                skill: c.skill,
                skill_name: data.boss_skill_name(c.skill),
                cast_ms: c.cast_ms,
                lands_ms: c.lands_ms,
                danger,
                timer: timers.get(&c.skill).copied().unwrap_or(danger),
                in_s: c.at_s - now,
            }
        })
        .collect();
    BossAhead { cast, cast_danger, upcoming }
}

/// Keeps the app's records up with the meter: ends a fight that has gone quiet, moves
/// finished fights into the history (and the bests, attempts and dummy runs), and saves
/// what the game sent since the last time (dungeon runs, PvP sessions, field bosses,
/// tickets, pets, players' names).
///
/// It used to be part of `snapshot`, so it only happened while the overlay's meter was
/// asking: with the overlay off, or hidden behind another program (where the page's timers
/// slow to a crawl), fights waited in memory, and closing the app lost them. Now it also
/// runs once a second ([`keep_records`]) and before the app closes ([`flush`]). Always on
/// the main thread, as the commands are, so it never runs in the middle of one.
fn pump(app: &AppState) {
    let now = app.engine.now();
    let auto_scope = !lock(&app.settings).manual_scope;
    let (finished, known, entered, pvp, field_bosses, contents, trades) = {
        let mut meter = app.engine.meter();
        meter.tick(now);
        let known = remember_players(app, &mut meter);
        // Whose damage counts follows your party, unless chosen by hand: the party now, or
        // the one in the fight shown (it still shows them after the party breaks up).
        // A fight on a training dummy counts your damage only (dummy mode).
        let mut scope = lock(&app.settings).scope_for(party_size(&meter));
        if auto_scope && app.dummy_active.load(Ordering::SeqCst) {
            scope = meter_core::meter::Scope::Mine;
        }
        if meter.scope() != scope {
            meter.set_scope(scope);
        }
        let contents = meter.take_contents();
        // Your pets as last saved, until the game sends its list (and saved as they change).
        let name = meter.registry().self_name().map(str::to_string).or_else(|| lock(&app.profile).name.clone());
        if let Some(name) = name {
            lock(&app.pets).sync(&name, meter.pets());
            lock(&app.collection).sync(&name, meter.collection());
            widgets::untrack_maxed(app, &name, meter.pets());
        }
        // What went into (and out of) your inventory, for the farming widget.
        let gained = meter.take_item_changes();
        if !gained.is_empty() {
            lock(&app.farm).add(hotkeys::now_ms(), &gained);
        }
        // Your trades at the broker: kept (and written) once the meter's lock is let go.
        let trades = meter.take_trades();
        (meter.take_finished(), known, meter.take_instances(), meter.take_pvp(), meter.take_field_bosses(), contents, trades)
    };
    market::take(app, trades);
    lock(&app.field_bosses).update(field_bosses);
    checklist::take(app, &contents);
    tickets::take(app, &contents);
    corridor::take(app, &contents);
    blackmarket::take(app, contents.black_market.clone());
    lock(&app.contents).update(contents);
    if !pvp.is_empty() {
        let mut log = lock(&app.pvp);
        for s in pvp {
            log.record(s);
        }
    }
    if !entered.is_empty() {
        let mut instances = lock(&app.instances);
        for i in entered {
            instances.record(i);
        }
    }
    if let Some(k) = known {
        k.save(&app.config_dir);
    }
    if finished.is_empty() {
        return;
    }
    // Named first, and the data let go again before anything is saved: writing a long fight
    // out takes a tenth of a second and more, and the combat text needs the data for each
    // number it sends.
    let named: Vec<_> = {
        let mut data = lock(&app.data);
        data.reload_if_empty();
        let profile = lock(&app.profile);
        finished
            .into_iter()
            .map(|mut f| {
                data.annotate_view(&mut f.view);
                f.self_name = f.self_name.or_else(|| profile.name.clone());
                if let Some(name) = &f.self_name {
                    profile.name_self_row(&mut f.view, name);
                }
                let on_dummy = f.view.target_type.is_some_and(|t| data.is_dummy(t));
                (f, on_dummy)
            })
            .collect()
    };
    for (f, on_dummy) in named {
        let (view, self_name) = (f.view, f.self_name);
        // A fight saved already, corrected (a summon's owner turned up after it ended): it
        // replaces that one, under the key it was saved by. Its kill or wipe, best and boss
        // casts were counted then.
        if let Some(key_us) = f.replaces {
            let ended_ms = key_us / 1000;
            let boss = view.target_boss;
            let replaced = lock(&app.history).replace(ended_ms, view);
            if replaced {
                if let Some(analysis) = &f.analysis {
                    app.details.replace(ended_ms, analysis, boss);
                }
            }
            continue;
        }
        let ended_ms = view.end_us / 1000;
        if let Some(analysis) = &f.analysis {
            app.details.save(ended_ms, analysis, view.target_boss);
            let dummy_run = {
                let s = lock(&app.settings);
                (on_dummy && s.dummy_mode).then(|| (s.dummy_run_s, s.dummy_label.clone()))
            };
            if let Some((run_s, label)) = dummy_run {
                if let Some(mut run) = dummy::DummyRun::from_fight(analysis, run_s, ended_ms, self_name.clone(), &label) {
                    if let Some(r) = run.intervals.as_mut() {
                        let data = lock(&app.data);
                        intervals::fill_unpressed(r, |b| intervals::data_cooldown(&data, b));
                    }
                    lock(&app.dummy).add(run);
                }
            }
        }
        lock(&app.bests).record(&view, ended_ms, self_name.as_deref());
        lock(&app.attempts).record(&view, ended_ms, self_name.as_deref());
        lock(&app.boss_casts).record(&view, ended_ms);
        lock(&app.history).push(Fight { ended_ms, self_name, view, slim: false });
    }
}

/// Runs [`pump`] on the main thread once a second, whatever the windows are doing.
fn keep_records(handle: AppHandle, app: Arc<AppState>) {
    thread::Builder::new()
        .name("records".into())
        .spawn(move || {
            // One waiting at a time: a busy main thread doesn't get a queue of them.
            let queued = Arc::new(AtomicBool::new(false));
            loop {
                thread::sleep(Duration::from_secs(1));
                if queued.swap(true, Ordering::SeqCst) {
                    continue;
                }
                let (app, flag, h) = (Arc::clone(&app), Arc::clone(&queued), handle.clone());
                let sent = handle.run_on_main_thread(move || {
                    flag.store(false, Ordering::SeqCst);
                    pump(&app);
                    if app.black_market_opened.swap(false, Ordering::SeqCst) {
                        settings::black_market_opened(&h, &app);
                    }
                    shell::tick(&h);
                    invasions::tell_changes(&h, &app);
                });
                if sent.is_err() {
                    queued.store(false, Ordering::SeqCst);
                }
            }
        })
        .expect("starting the records thread");
}

/// Before the app closes: the fight going on ends here, and it and anything else not yet
/// saved goes to the history. On the main thread, as [`pump`].
pub fn flush(app: &AppState) {
    let now = app.engine.now();
    app.engine.meter().end_fight(now);
    pump(app);
    // Trades still waiting for their bag change: kept as they are.
    let trades = app.engine.meter().flush_trades();
    market::take(app, trades);
}

/// The current meter with names filled in. Skill lists come only for the players in
/// `expanded` (the rows open in the overlay): the rest would only be thrown away, several
/// times a second. Nor do the deaths' recaps and the boss's casts come (see [`Glance`]).
#[tauri::command]
fn snapshot(app: State<'_, Arc<AppState>>, expanded: Option<Vec<u64>>) -> View {
    // Finished fights reach the history before the meter is drawn.
    pump(&app);
    let now = app.engine.now();
    let auto_scope = !lock(&app.settings).manual_scope;
    let mechanics_on = lock(&app.settings).boss_mechanics;
    // The meter's target line: only while the target frame widget's off (it has it all).
    let target_line = {
        let s = lock(&app.settings);
        s.boss_hp && !s.widgets.iter().any(|w| w == "target")
    };
    let cubes_need_key = lock(&app.settings).cubes_need_key;
    let (glance, ping_ms, cubes, mut souls, pvp_now, boss_mechanics, mut target) = {
        let mut meter = app.engine.meter();
        let ping = if app.args.replay.is_none() { ping::game_ping_ms(&meter) } else { None };
        // With "only with a key": none announced while you're known to have no key (not
        // while that isn't known: the meter started after you logged in).
        let cubes = if cubes_need_key && meter.cube_keys() == Some(0) { Vec::new() } else { meter.cubes(now) };
        let souls = meter.take_soul_gains();
        let pvp_now = meter.pvp();
        let mechanics = if mechanics_on { meter.mechanics(now) } else { Vec::new() };
        let target = if target_line { meter.target() } else { None };
        (meter.glance(), ping, cubes, souls, pvp_now, mechanics, target)
    };
    let Glance { snapshot: mut snap, fallen, boss_casts: cast_counts } = glance;
    if let (Some(open), Some(enc)) = (&expanded, snap.encounter.as_mut()) {
        let rows = enc.players.iter_mut().chain(enc.healing.iter_mut()).chain(enc.taken.iter_mut());
        for row in rows.filter(|r| !open.contains(&r.id)) {
            row.skills.clear();
        }
    }
    let mut data = lock(&app.data);
    data.reload_if_empty();
    // Game data that came late (the folder put in place after the start) or changed (a
    // skill renamed): the meter's boss types, mechanics and skill groups from it again,
    // or no mob would be a boss until the next start.
    if data.take_meter_stale() {
        let mut meter = app.engine.meter();
        meter.set_boss_types(data.boss_types());
        meter.set_shield_bases(data.shield_bases());
        meter.set_mechanics(data.mechanics());
        meter.set_skill_groups(data.skill_groups().clone());
    }
    let mut profile = lock(&app.profile);
    let history = lock(&app.history);
    data.annotate(&mut snap);
    if let Some(t) = target.as_mut() {
        data.annotate_target(t);
        // Its enrage counts from the app's clock (the recording's in a replay).
        if let Some(e) = t.enrage.as_mut() {
            e.now_us = now;
        }
    }
    // Your best against the boss you're fighting (a boss once named above).
    let best = snap
        .encounter
        .as_ref()
        .filter(|e| e.target_boss)
        .and_then(|e| e.target_type)
        .and_then(|t| lock(&app.bests).get(profile.name.as_deref(), t));
    if !lock(&app.settings).pet_souls {
        souls.clear();
    }
    for g in &mut souls {
        g.name = data.pet_name(g.pet);
    }
    let mut boss_next = None;
    let mut boss_ahead = BossAhead::default();
    if let Some(enc) = snap.encounter.as_mut().filter(|e| e.active && e.target_boss) {
        let marks = cast_marks(&app, &data);
        let mut timers = lock(&app.settings).boss_skill_timers.clone();
        for (skill, on) in data.default_cast_timers() {
            timers.entry(skill).or_insert(on);
        }
        boss_ahead = boss_casts_to_show(&history, &data, &marks, &timers, enc, &cast_counts);
        boss_next = boss_ahead.upcoming.first().map(|c| NextCast {
            skill: c.skill,
            skill_name: c.skill_name.clone(),
            cast_ms: c.cast_ms,
            lands_ms: c.lands_ms,
            danger: c.danger,
            timer: c.timer,
            in_s: c.in_s,
        });
    }
    let name_remembered = profile.apply(&mut snap);
    let settings = lock(&app.settings).clone();
    let sound_setup = sounds::setup(&settings);
    // The boss turning to you, for the boss warnings (settings → boss on you).
    if let Some(enc) = snap.encounter.as_mut().filter(|_| !settings.boss_on_you) {
        enc.boss_on_you_us = None;
    }
    let dummy = snap
        .encounter
        .as_ref()
        .filter(|e| settings.dummy_mode && e.target_type.is_some_and(|t| data.is_dummy(t)))
        .and_then(|e| {
            let book = lock(&app.dummy);
            lock(&app.dummy_tracker).view(e, now, settings.dummy_run_s, &book, profile.name.as_deref(), &settings.dummy_label)
        });
    app.dummy_active.store(dummy.is_some() && snap.encounter.as_ref().is_some_and(|e| e.active), Ordering::SeqCst);
    // The target frame shows the boss's HP, enrage and cast (and your best): the meter
    // leaves them out while it's on.
    let target_frame = settings.widgets.iter().any(|w| w == "target");
    let (world_events, invasion_watch) = invasions::now(&app, &data, settings.invasion_from_game);
    View {
        status: lock(&app.engine.status).clone(),
        meter: snap,
        fallen,
        skills_loaded: data.skill_count(),
        skills_problem: data.problem().map(str::to_string),
        name_remembered,
        history_count: history.len(),
        auto_scope,
        appearance: settings.appearance,
        refresh_ms: settings.refresh_ms,
        meter_view: settings.meter_view,
        meter_fit: settings.meter_fit,
        party_sort: if store::PARTY_SORTS.contains(&settings.party_sort.as_str()) { settings.party_sort.clone() } else { store::PARTY_SORTS[0].into() },
        inspect_lookups: settings.inspect_lookups,
        ping_ms,
        timer_region: settings.timer_region,
        alerts: settings.alerts,
        alert_lead_min: settings.alert_lead_min,
        hide_after_s: settings.hide_after_s,
        meter_hide_after_s: settings.meter_hide_after_s,
        boss_hp: settings.boss_hp && !target_frame,
        boss_casts: settings.boss_casts && !target_frame,
        target_line,
        target,
        best,
        boss_next,
        boss_ahead,
        boss_mechanics,
        alert_sound: settings.alert_sound,
        sounds: sound_setup,
        cubes,
        souls,
        dummy,
        pvp: pvp_now,
        odyle: widgets::odyle(&app),
        lobby_menu: app.lobby_menu.load(Ordering::SeqCst),
        world_events,
        invasion_watch,
    }
}

/// Names players from the last run of the meter if it was in this login, and returns
/// the names to save when more have been learned. Not for replays: their entity IDs are
/// from another login.
fn remember_players(app: &AppState, meter: &mut Meter) -> Option<KnownPlayers> {
    if app.args.replay.is_some() {
        return None;
    }
    let self_id = meter.registry().self_id()?;
    let now_ms = live::now_us() / 1000;
    let saved = lock(&app.known_players).take();
    if let Some(saved) = saved {
        if let Some(names) = saved.for_login(self_id, now_ms) {
            meter.remember_names(names);
        }
    }
    let count = meter.registry().players().count();
    (app.players_saved.swap(count, Ordering::SeqCst) != count).then(|| KnownPlayers {
        self_id,
        saved_ms: now_ms,
        players: meter.registry().players().map(|(id, n)| (id, n.to_string())).collect(),
    })
}

/// Ends the fight now; the next hit starts a new one.
#[tauri::command]
fn end_fight(app: State<'_, Arc<AppState>>) {
    let now = app.engine.now();
    app.engine.meter().end_fight(now);
}

/// What the meter's rows show (damage, healing or damage taken); saved for next time.
#[tauri::command]
fn set_meter_view(app: State<'_, Arc<AppState>>, view: store::MeterView) {
    let mut s = lock(&app.settings);
    s.meter_view = view;
    s.save(&app.config_dir);
}

/// Whether the meter fits its height to what it shows; saved for next time.
#[tauri::command]
fn set_meter_fit(app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.meter_fit = on;
    s.save(&app.config_dir);
}

/// The party view's order; saved for next time.
#[tauri::command]
fn set_party_sort(app: State<'_, Arc<AppState>>, sort: String) -> Result<(), String> {
    if !store::PARTY_SORTS.contains(&sort.as_str()) {
        return Err(format!("no such order: {sort}"));
    }
    let mut s = lock(&app.settings);
    s.party_sort = sort;
    s.save(&app.config_dir);
    Ok(())
}

/// How often the overlay redraws (one of the set rates); saved for next time.
#[tauri::command]
fn set_refresh(app: State<'_, Arc<AppState>>, ms: u32) -> Result<(), String> {
    if !store::REFRESH_RATES.contains(&ms) {
        return Err(format!("unsupported refresh rate {ms} ms"));
    }
    let mut s = lock(&app.settings);
    s.refresh_ms = ms;
    s.save(&app.config_dir);
    Ok(())
}

/// One skill's icon as a data URL, fetched the first time the overlay shows it.
#[tauri::command]
fn skill_icon(app: State<'_, Arc<AppState>>, skill: u32) -> Option<String> {
    lock(&app.data).skill_icon(skill)
}

/// The icon of an item the Black Cloud Merchant sells.
#[tauri::command]
fn shop_icon(app: State<'_, Arc<AppState>>, item: u32) -> Option<String> {
    lock(&app.data).shop_icon(item)
}

/// The icon of a piece of gear.
#[tauri::command]
fn gear_icon(app: State<'_, Arc<AppState>>, item: u32) -> Option<String> {
    lock(&app.data).gear_icon(item)
}

#[tauri::command]
fn pet_icon(app: State<'_, Arc<AppState>>, pet: u32) -> Option<String> {
    lock(&app.data).pet_icon(pet)
}

#[tauri::command]
fn class_icon(app: State<'_, Arc<AppState>>, code: u32) -> Option<String> {
    lock(&app.data).class_icon(code)
}

/// Names a skill (an empty name clears it). Saved to the local game data.
#[tauri::command]
fn rename_skill(app: State<'_, Arc<AppState>>, skill: u32, name: String) -> Result<(), String> {
    lock(&app.data).rename_skill(skill, &name).map_err(|e| format!("{e:#}"))
}

/// Names a mob type (e.g. one NOIA2 has no English name for).
#[tauri::command]
fn rename_npc(app: State<'_, Arc<AppState>>, type_id: u32, name: String) -> Result<(), String> {
    lock(&app.data).rename_npc(type_id, &name).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn reset(app: State<'_, Arc<AppState>>) {
    app.engine.meter().reset();
}

/// Whose damage counts (mine, party or everyone); saved for next time.
/// Whose damage counts: a scope chosen by hand, or `None` to follow your party.
#[tauri::command]
fn set_scope(app: State<'_, Arc<AppState>>, scope: Option<Scope>) {
    let mut s = lock(&app.settings);
    s.manual_scope = scope.is_some();
    if let Some(scope) = scope {
        s.scope = scope;
    }
    s.save(&app.config_dir);
    let settings = s.clone();
    drop(s);
    // Settings released before the meter: the snapshot takes them the other way round.
    let mut meter = app.engine.meter();
    let scope = settings.scope_for(party_size(&meter));
    meter.set_scope(scope);
}

/// The party size the auto scope follows: your party now, or the party that was in the
/// fight shown, whichever is larger (in a Force, at least a party's).
fn party_size(meter: &Meter) -> usize {
    let force = if meter.registry().in_force() { 2 } else { 0 };
    meter.registry().party().len().max(meter.shown_party_size()).max(force)
}

/// The history's newest fights (`limit` of them, a page when not said) and the dungeon
/// runs they make up, with how many fights there are in all.
#[tauri::command]
fn history_list(app: State<'_, Arc<AppState>>, limit: Option<usize>) -> runs::HistoryList {
    let history = lock(&app.history);
    let total = history.len();
    let (bosses, others, keep) = history.filled();
    let mut fights = history.summaries(&app.details, limit.unwrap_or(store::HISTORY_PAGE).max(1));
    let bests = lock(&app.bests);
    for f in &mut fights {
        let character = history.fight(f.index).and_then(|x| x.self_name.as_deref());
        if let Some(b) = f.target_type.and_then(|t| bests.get(character, t)) {
            f.best_dps = b.dps_ms == f.ended_ms;
            f.fastest = b.kill_ms == f.ended_ms;
        }
    }
    drop(bests);
    let attempts = lock(&app.attempts);
    for f in fights.iter_mut().filter(|f| f.end == Some(meter_core::meter::FightEnd::Wipe)) {
        let character = history.fight(f.index).and_then(|x| x.self_name.as_deref());
        f.best_try = f.target_type.and_then(|t| attempts.get(character, t)).is_some_and(|a| a.best_wipe_ms == f.ended_ms);
    }
    drop(attempts);
    drop(history);
    let mut list = runs::history_list(fights, &lock(&app.data), &lock(&app.instances));
    list.total = total;
    (list.bosses, list.others, list.keep) = (bosses, others, keep);
    list
}

/// How many fights the history keeps, boss fights and the rest each (one of the set
/// sizes; 0 is every fight). Fewer drops the oldest fights and their analyses now.
#[tauri::command]
fn set_history_keep(app: State<'_, Arc<AppState>>, keep: usize) -> Result<(), String> {
    if !store::HISTORY_KEEPS.contains(&keep) {
        return Err(format!("no such history size: {keep}"));
    }
    {
        let mut s = lock(&app.settings);
        s.history_keep = keep;
        s.save(&app.config_dir);
    }
    lock(&app.history).set_keep(keep);
    app.details.set_keep(keep);
    Ok(())
}

/// Forgets every finished fight, dungeon run and PvP session: the history, the fights'
/// saved analyses, the dungeon runs' records and the PvP log. Only the dungeon you're in
/// now, if you are, is kept, so its fights still to come are still grouped as a run.
#[tauri::command]
fn clear_history(handle: AppHandle, app: State<'_, Arc<AppState>>) {
    let here = app.engine.meter().instance().map(|i| i.entered_us);
    lock(&app.history).clear();
    app.details.clear();
    lock(&app.bests).clear();
    lock(&app.instances).clear_except(here);
    lock(&app.pvp).clear();
    // An analysis of a saved fight (or run) goes back to the live fight: its history index
    // would otherwise point at whatever fight takes that place next.
    let selection = {
        let mut s = lock(&app.analysis_selection);
        let saved = s.fight.is_some() || s.run.is_some();
        s.fight = None;
        s.run = None;
        saved.then_some(*s)
    };
    if let Some(selection) = selection {
        shell::say(&handle, &app, shell::Page::Analysis, shell::Word::new("analysis-select", selection));
    }
    let _ = handle.emit("history-cleared", ());
}

#[tauri::command]
fn history_fight(app: State<'_, Arc<AppState>>, index: usize) -> Option<EncounterView> {
    let (ended_ms, self_name, view, slim) = {
        let history = lock(&app.history);
        let f = history.fight(index)?;
        (f.ended_ms, f.self_name.clone(), f.view.clone(), f.slim)
    };
    if !slim {
        return Some(view);
    }
    // An older fight is kept without its players' skills: its saved analysis has the
    // view whole (named and marked as fights are when they're saved). Without one, the
    // rows show without skills.
    let Some(analysis) = app.details.load(ended_ms) else {
        return Some(view);
    };
    let mut whole = analysis.view;
    lock(&app.data).annotate_view(&mut whole);
    if let Some(name) = self_name.or_else(|| lock(&app.profile).name.clone()) {
        lock(&app.profile).name_self_row(&mut whole, &name);
    }
    whole.target_low_hp = view.target_low_hp;
    Some(whole)
}

#[derive(Clone)]
struct Args {
    replay: Option<PathBuf>,
    speed: f64,
    process: String,
    /// Windows started it, as you signed in: the launcher comes up minimised.
    startup: bool,
    hidden: bool,
    walk: bool,
    /// Started for a check: beside the copy that's running, if one is (see onecopy.rs).
    beside: bool,
}

/// The options it was started with. (One it doesn't know is let be: an entry in Windows'
/// startup list may start an older copy than the one that wrote it.)
fn parse_args(given: impl IntoIterator<Item = String>) -> Args {
    let mut args = Args {
        replay: None,
        speed: 1.0,
        process: "AION2".into(),
        startup: false,
        hidden: false,
        walk: false,
        beside: false,
    };
    let mut it = given.into_iter();
    while let Some(a) = it.next() {
        args.beside |= ["--replay", "--walk-pages", "--hidden", "--process"].contains(&a.as_str());
        match a.as_str() {
            "--replay" => args.replay = it.next().map(PathBuf::from),
            "--speed" => {
                args.speed = it
                    .next()
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(1.0)
                    .max(0.01)
            }
            "--process" => args.process = it.next().unwrap_or(args.process),
            startup::FLAG => args.startup = true,
            "--hidden" => args.hidden = true,
            "--walk-pages" => args.walk = true,
            _ => {}
        }
    }
    args
}

impl Args {
    /// How the launcher comes up.
    fn comes(&self) -> shell::Comes {
        match (self.hidden, self.startup) {
            (true, _) => shell::Comes::Not,
            (_, true) => shell::Comes::Minimised,
            _ => shell::Comes::InFront,
        }
    }
}

/// Starts capturing (or replaying), once. Safe to call again.
fn start_engine(app: &Arc<AppState>) {
    if app.engine.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let settings = lock(&app.settings).clone();
    app.engine.meter().set_scope(settings.scope_for(0));
    app.recording_now.store(settings.record && app.args.replay.is_none(), Ordering::SeqCst);
    app.engine.set_status(Phase::Starting, "starting…");
    let state = Arc::clone(app);
    thread::Builder::new()
        .name("engine".into())
        .spawn(move || match &state.args.replay {
            Some(path) => run_replay(&state.engine, path, state.args.speed),
            None => run_live(&state, settings.record),
        })
        .expect("starting the engine thread");
}

fn run_live(app: &AppState, record: bool) {
    let engine = &app.engine;
    let opts = LiveOptions {
        process: app.args.process.clone(),
        // Next to the program, never wherever Windows happened to start it.
        out_dir: app.exe_dir.join("captures"),
        devices: Vec::new(),
        duration: None,
        record,
        decode: true,
        follow_adapter: true,
    };
    let stop = AtomicBool::new(false);
    loop {
        let result = live::run(&opts, &stop, |ev| match ev {
            LiveEvent::Waiting(msg) => engine.set_status(Phase::Waiting, msg),
            LiveEvent::Started { devices, .. } => {
                engine.set_status(Phase::Capturing, format!("capturing on {}", devices.join(", ")))
            }
            LiveEvent::Warning(msg) => engine.update_status(|s| s.message = msg),
            LiveEvent::Status(st) => engine.update_status(|s| {
                s.dropped = st.dropped;
                s.overlapping = st.overlapping;
            }),
            LiveEvent::Messages(msgs) => {
                let mut meter = engine.meter();
                for m in &msgs {
                    meter.feed(m.ts_us, m.opcode, &m.payload);
                }
                drop(meter);
                engine.mark_changed();
            }
            LiveEvent::Finished { .. } => {}
        });
        match result {
            // The game moved to another network adapter: start again on that one.
            Ok(_) => {
                engine.set_status(Phase::Starting, "starting again…");
                thread::sleep(Duration::from_secs(1));
            }
            Err(e) => {
                engine.set_status(Phase::Error, format!("{e:#}"));
                thread::sleep(RETRY_AFTER);
            }
        }
    }
}

fn run_replay(engine: &Engine, path: &Path, speed: f64) {
    let loaded = session::resolve_flow(path).and_then(|flow| session::read_messages(&flow, Side::In));
    let messages = match loaded {
        Ok(m) => m.messages,
        Err(e) => {
            engine.set_status(Phase::Error, format!("replay: {e:#}"));
            return;
        }
    };
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    engine.set_status(Phase::Replay, format!("replaying {name} at {speed}×"));
    let clock = engine.replay_clock.as_ref().expect("replay mode has a clock");
    let Some(t0) = messages.first().map(|m| m.ts_us) else {
        engine.set_status(Phase::Error, "replay: no game messages in that session");
        return;
    };
    let started = Instant::now();
    let mut last = t0;
    for m in &messages {
        let due = Duration::from_secs_f64((m.ts_us - t0) as f64 / 1e6 / speed);
        if let Some(wait) = due.checked_sub(started.elapsed()) {
            thread::sleep(wait);
        }
        clock.store(m.ts_us, Ordering::Relaxed);
        engine.meter().feed(m.ts_us, m.opcode, &m.payload);
        engine.mark_changed();
        last = m.ts_us;
    }
    // Let the last fight end (and reach the history).
    clock.store(last + DEFAULT_IDLE_TIMEOUT_US + 1, Ordering::Relaxed);
    engine.set_status(Phase::Replay, format!("replay of {name} finished"));
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_default()
}

/// %APPDATA%\io.github.xinjalin.glass-cannon (the folder Tauri uses for this app's
/// identifier). Settings from before the rename (when the app was "Aion Meter") move over.
fn config_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(exe_dir);
    let dir = base.join("io.github.xinjalin.glass-cannon");
    let old = base.join("local.aion-meter");
    if !dir.exists() && old.is_dir() {
        let _ = std::fs::rename(&old, &dir);
    }
    dir
}

fn main() {
    perflog::started();
    let mut args = parse_args(std::env::args().skip(1));
    // (Whether or not the walk may run.)
    let quiet = args.walk || args.replay.is_some();
    let exe_dir = exe_dir();
    let config_dir = config_dir();
    // Before anything is read, captured or shown: the one that's running does all of that.
    let call = match args.beside {
        true => None,
        false => match onecopy::start(&config_dir, !args.startup) {
            onecopy::Start::Go(call) => call,
            onecopy::Start::Leave => return,
        },
    };
    // Before anything is written there: only on an empty folder (see walk.rs).
    args.walk &= walk::may_run(&config_dir);
    let data = GameData::load(
        vec![
            exe_dir.join("gamedata"),
            exe_dir.join("skills"),
            config_dir.join("gamedata"),
            // A build from the repository (target/release): the repository's own copy.
            exe_dir.join("../../gamedata"),
        ],
        Some(config_dir.join("names.json")),
    );
    write_startup_log(&config_dir, &data);

    let replay = args.replay.is_some();
    let known_players = KnownPlayers::load(&config_dir);
    let placements = placement::Placements::load(&config_dir);
    let config_dir_for_pvp = config_dir.clone();
    // Boss fights from before their lowest HP was kept get it from their saved analysis,
    // before their tries are first counted.
    let history_keep = Settings::load(&config_dir).history_keep;
    let mut history = History::load_keeping(&config_dir, history_keep);
    history.fill_low_hp(&FightDetails::new(&config_dir));
    let attempts = store::Attempts::load(&config_dir, &history);
    let boss_casts = store::BossCastBook::load(&config_dir, &history);
    let settings = Settings::load(&config_dir);
    let updates = update::Switch::load(&config_dir);
    let (settings, updates) = if args.walk { walk::offline(settings, updates) } else { (settings, updates) };
    let a2tracker = Arc::new(a2tracker::Reader::new(&config_dir));
    let state = Arc::new(AppState {
        engine: Arc::new(Engine {
            meter: Mutex::new({
                let mut m = Meter::default();
                m.set_boss_types(data.boss_types());
                m.set_shield_bases(data.shield_bases());
                m.set_mechanics(data.mechanics());
                m.set_skill_groups(data.skill_groups().clone());
                m
            }),
            status: Mutex::new(Status {
                phase: Phase::Idle,
                message: "not started".into(),
                dropped: 0,
                overlapping: 0,
            }),
            started: AtomicBool::new(false),
            replay_clock: replay.then(|| AtomicU64::new(0)),
            changed: (Mutex::new(false), Condvar::new()),
        }),
        data: Mutex::new(data),
        history: Mutex::new(history),
        details: FightDetails::new(&config_dir),
        instances: Mutex::new(Instances::load(&config_dir)),
        analysis_selection: Mutex::new(analysis::Selection::default()),
        shown: shell::Shown::default(),
        profile: Mutex::new(Profile::load(&config_dir)),
        settings: Mutex::new(settings),
        config_dir,
        exe_dir,
        args,
        recording_now: AtomicBool::new(false),
        hud_rects: Mutex::new(Vec::new()),
        hud_panels: Mutex::new(Vec::new()),
        hud_drawn: Mutex::new(Vec::new()),
        black_market_opened: AtomicBool::new(false),
        black_market_auto_at: std::sync::atomic::AtomicU64::new(0),
        black_market_auto_shown: AtomicBool::new(false),
        black_market_visit: AtomicBool::new(false),
        hud_meter: Mutex::new(None),
        lobby_menu: AtomicBool::new(false),
        hud_editing: AtomicBool::new(false),
        hotkeys_paused: AtomicBool::new(false),
        hotkey_states: Mutex::new(std::collections::BTreeMap::new()),
        hud_hidden: AtomicBool::new(false),
        step_aside: Mutex::new(""),
        menu_checks: Mutex::new(std::collections::VecDeque::new()),
        window_look: Mutex::new(None),
        game_found: AtomicBool::new(false),
        hud_shown: AtomicBool::new(false),
        known_players: Mutex::new(Some(known_players)),
        players_saved: AtomicUsize::new(0),
        pvp: Mutex::new(store::PvpLog::load(&config_dir_for_pvp)),
        field_bosses: Mutex::new(store::FieldBosses::load(&config_dir_for_pvp)),
        contents: Mutex::new(store::KnownContents::load(&config_dir_for_pvp)),
        bests: Mutex::new(store::Bests::load(&config_dir_for_pvp)),
        attempts: Mutex::new(attempts),
        boss_casts: Mutex::new(boss_casts),
        pets: Mutex::new(store::PetBook::load(&config_dir_for_pvp)),
        farm: Mutex::new(farm::Farm::default()),
        collection: Mutex::new(store::CollectionBook::load(&config_dir_for_pvp)),
        legions: legions::Legions::default(),
        ranks: ranks::Ranks::default(),
        inspect: inspect::Inspect::default(),
        black_market_placed: AtomicBool::new(false),
        black_market: Mutex::new(blackmarket::BlackMarket::load(&config_dir_for_pvp)),
        checklist: Mutex::new(checklist::Checklist::load(&config_dir_for_pvp)),
        placements: Mutex::new(placements),
        dummy: Mutex::new(dummy::DummyBook::load(&config_dir_for_pvp)),
        dummy_tracker: Mutex::new(dummy::DummyTracker::default()),
        dummy_active: AtomicBool::new(false),
        tickets: Mutex::new(tickets::TicketBook::load(&config_dir_for_pvp)),
        trades: Mutex::new(market::TradeLog::load(&config_dir_for_pvp)),
        prices: prices::Sources::new(&prices::Start { dir: &config_dir_for_pvp, a2tracker: Arc::clone(&a2tracker) }),
        a2tracker,
        own_prices: ownprices::Own::new(&config_dir_for_pvp),
        updates: update::Updates::new(&config_dir_for_pvp, updates, quiet),
        market_pins: Mutex::new(marketpins::Memory::default()),
        invasions_told: Mutex::new((Vec::new(), false)),
        character_unknown: Mutex::new(None),
    });
    // The price sources on or off as saved (the one picked, with the switch on), before any
    // window can ask.
    state.prices.turn(&lock(&state.settings));

    // Started with Windows it takes the keys from nothing: each window's browser part would ask
    // for them as it's made, before the window is ever shown. (Brought up later, they come to it
    // as they always do.)
    let mut context: tauri::Context = tauri::generate_context!();
    if state.args.startup {
        for window in &mut context.config_mut().app.windows {
            window.focus = false;
        }
    }
    tauri::Builder::default()
        .manage(Arc::clone(&state))
        .invoke_handler(tauri::generate_handler![
            snapshot,
            reset,
            end_fight,
            set_meter_view,
            set_meter_fit,
            set_party_sort,
            set_refresh,
            set_scope,
            skill_icon,
            class_icon,
            pet_icon,
            shop_icon,
            gear_icon,
            rename_skill,
            rename_npc,
            history_list,
            set_history_keep,
            clear_history,
            history_fight,
            settings::settings_status,
            settings::set_record,
            settings::set_appearance,
            settings::set_widget_glass,
            settings::set_name_styles,
            settings::pick_colour,
            analysis::open_analysis,
            analysis::follow_fight,
            analysis::analysis_pick,
            appearance,
            analysis::analysis_selection,
            analysis::analysis_stamp,
            analysis::analysis_data,
            settings::reset_appearance,
            settings::list_fonts,
            settings::create_shortcuts,
            startup::set_start_with_windows,
            startup::open_windows_startup_settings,
            settings::open_history,
            settings::toggle_settings,
            settings::open_settings,
            settings::hide_settings,
            widgets::toggle_widget,
            widgets::widgets_shown,
            widgets::show_fight,
            widgets::cooldowns,
            widgets::cooldowns_look,
            widgets::widgets_fading,
            widgets::toggle_widget_fade,
            widgets::set_cooldowns_look,
            widgets::pvp_list,
            widgets::timer_region,
            widgets::set_timer_region,
            widgets::target,
            widgets::stagger,
            batch::hud_batchable,
            batch::hud_batch,
            widgets::field_bosses,
            widgets::contents,
            widgets::rename_ticket,
            widgets::rename_field_boss,
            widgets::set_alert,
            widgets::set_alert_lead,
            widgets::set_hide_after,
            widgets::set_meter_hide_after,
            widgets::set_boss_hp,
            widgets::set_boss_casts,
            widgets::set_boss_mechanics,
            widgets::set_boss_on_you,
            widgets::set_cubes_need_key,
            widgets::set_pet_souls,
            widgets::dummy_runs,
            widgets::pet_tracker,
            widgets::set_pet_tracked,
            widgets::set_pet_tracker_nearest,
            farm::farm_view,
            farm::farm_setup,
            farm::set_farm_show,
            farm::farm_search,
            farm::farm_reset,
            farm::set_farm_pinned,
            farm::set_farm_window,
            farm::set_farm_per,
            farm::set_farm_all,
            widgets::compare_dummy_runs,
            widgets::label_dummy_run,
            widgets::delete_dummy_run,
            widgets::set_dummy_mode,
            widgets::set_dummy_run_length,
            widgets::set_dummy_label,
            widgets::set_boss_skill_alert,
            widgets::boss_skill_alerts,
            widgets::set_alert_sound,
            widgets::set_close_with_game,
            widgets::set_hide_for_menus,
            widgets::set_hide_for_arena,
            widgets::set_hide_for_loading,
            widgets::set_click_through,
            widgets::set_black_market_auto,
            widgets::pet_map,
            widgets::pet_map_me,
            widgets::pet_map_image,
            widgets::gather_map,
            widgets::gather_icon,
            settings::open_pet_map,
            settings::open_attempts,
            attempts::attempts_list,
            attempts::clear_attempts,
            settings::open_checklist,
            settings::open_collection,
            collection::collection,
            bosscasts::boss_casts_setup,
            bosscasts::set_boss_skill_timer,
            bosscasts::export_boss_casts,
            bosscasts::import_boss_casts,
            bosscasts::reset_boss_casts,
            sounds::sounds,
            sounds::add_sound,
            sounds::delete_sound,
            sounds::sound_bytes,
            sounds::set_sound_choice,
            sounds::set_sound_volume,
            sounds::set_widget_volume,
            sounds::set_widget_sound,
            sounds::set_boss_skill_sound,
            settings::open_boss_casts,
            inspect::open_inspect,
            inspect::inspect_setup,
            inspect::inspect_lookup,
            inspect::inspect_stepped,
            inspect::inspect_piece,
            inspect::inspect_board,
            inspect::set_inspect_lookups,
            inspect::set_inspect_own,
            inspect::inspect_look_ahead,
            inspect::set_inspect_ahead,
            inspect::set_inspect_grades,
            inspect::set_inspect_grading,
            inspect::set_inspect_favourite,
            inspect::order_inspect_favourites,
            inspect::inspect_against,
            arcana::open_arcana,
            arcana::arcana_setup,
            arcana::arcana_cards,
            arcana::arcana_plan,
            arcana::save_arcana_plan,
            legions::open_legions,
            legions::legions_setup,
            legions::legions_servers,
            legions::legions_list,
            legions::legions_members,
            legions::open_kisk,
            legions::set_legion_lookups,
            legions::set_legion_members,
            battles::open_battles,
            battles::battles_setup,
            battles::battles_list,
            battles::battle_read,
            battles::open_kisk_battle,
            battles::set_battle_lookups,
            ranks::find_ranked,
            ranks::open_aion2index,
            ranks::set_search_lookups,
            ranks::open_aion2index_servers,
            market::open_market,
            market::market_setup,
            market::market_search,
            market::market_suggest,
            market::market_icon,
            market::set_market_source,
            market::open_market_link,
            market::market_trades,
            market::clear_market_trades,
            market::set_market_favourite,
            market::market_favourite_items,
            prices::market_prices,
            prices::market_item_prices,
            prices::market_item_history,
            prices::market_board,
            prices::market_drops,
            prices::set_market_prices,
            prices::set_market_price_source,
            prices::set_market_world,
            ownprices::market_own_item,
            ownprices::market_own_items,
            ownprices::set_market_own_price,
            ownprices::remove_market_own_price,
            marketpins::market_pins_view,
            marketpins::market_pins_refresh,
            marketpins::set_market_pin,
            marketpins::move_market_pin,
            marketpins::set_market_alert,
            marketpins::set_market_pins_look,
            collection::collection_icon,
            checklist::checklist,
            checklist::step_checklist,
            actionbar::action_bar,
            actionbar::action_bar_setup,
            actionbar::set_action_bar_setup,
            actionbar::add_action_bar,
            actionbar::remove_action_bar,
            vitals::vitals_setup,
            vitals::set_vitals,
            vitals::reset_vitals,
            castbar::cast_bar_setup,
            castbar::set_cast_bar,
            castbar::reset_cast_bar,
            castbar::set_player_cast,
            combattext::combat_text,
            combattext::combat_text_setup,
            combattext::set_combat_text,
            combattext::reset_combat_text,
            attackdirection::attack_direction,
            attackdirection::attack_direction_setup,
            attackdirection::set_attack_direction,
            attackdirection::reset_attack_direction,
            statuseffects::status_effects,
            statuseffects::status_effects_setup,
            statuseffects::set_status_effects,
            statuseffects::reset_status_effects,
            companion::companion_setup,
            companion::set_companion,
            targetframe::target_setup,
            targetframe::set_target_setup,
            targetframe::reset_target_setup,
            blackmarket::black_market,
            settings::reset_settings,
            settings::set_hotkey,
            settings::pause_hotkeys,
            widgets::self_bars,
            widgets::party_frames,
            widgets::party_gear,
            widgets::timer_settings,
            widgets::set_timer_favourite,
            widgets::timer_pins,
            setup::export_setup,
            setup::import_setup,
            widgets::party_look,
            widgets::set_party_look,
            widgets::set_timer_pinned,
            widgets::set_timer_pins,
            widgets::set_pins_look,
            widgets::set_timer_favourites_only,
            widgets::party_cooldowns,
            widgets::class_skills,
            widgets::party_cooldowns_look,
            widgets::set_party_cooldowns_look,
            launcher::launcher_state,
            launcher::set_launcher_on_top,
            launcherlook::launcher_look,
            launcherlook::set_launcher_look,
            hud::hud_rects,
            hud::hud_showing,
            hud::hud_edit,
            hud::set_overlay,
            hud::hud_layout,
            hud::set_hud_layout,
            cleanse::learned_cleanses,
            cleanse::forget_learned_cleanses,
            characternotice::character_notice,
            deathpopup::death_popup,
            deathpopup::death_popup_look,
            deathpopup::set_death_popup_look,
            tickets::tickets_view,
            corridor::set_faction_artifacts,
            checklist::set_checklist_daily,
            invasions::set_invasion_from_game,
            perflog::perf_note,
            update::update_release,
            update::open_update_page,
            update::set_update_lookups,
            shell::shell_state,
            shell::visit_page,
            shell::page_back,
            shell::page_ready,
            shell::close_answer,
            shell::set_launcher_close,
            shell::set_launcher_menu,
            popout::pop_out,
            popout::put_page_back,
            popout::popout_state,
            popout::popout_drawn,
            popout::put_back,
        ])
        .setup(move |app| {
            let appearance = lock(&state.settings).appearance.clone();
            restyle_windows(app.handle(), &appearance);
            // Capturing starts straight away, with the launcher.
            start_engine(&state);
            shell::start(app.handle(), &state, state.args.comes())?;
            // The overlay never takes the focus from the game (but while being arranged).
            if let Some(h) = app.get_webview_window(hud::HUD) {
                let _ = h.set_focusable(false);
            }
            hud::watch(app.handle().clone(), Arc::clone(&state));
            hotkeys::start(app.handle().clone(), Arc::clone(&state));
            hotkeys::close_with_game(app.handle().clone(), Arc::clone(&state));
            notify_changes(app.handle().clone(), Arc::clone(&state));
            keep_records(app.handle().clone(), Arc::clone(&state));
            save_placements(Arc::clone(&state));
            // Another copy was started: this one's launcher is what the player was after.
            if let Some(call) = call {
                let handle = app.handle().clone();
                call.listen(move || shell::called_up(&handle));
            }
            if state.args.walk {
                walk::start(app.handle().clone(), Arc::clone(&state));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.state::<Arc<AppState>>();
            let launcher = window.label() == LAUNCHER;
            // A page in a window of its own.
            let popped = popout::is(window.label());
            match event {
                // Every window is put back where you leave it next time.
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    // (Filling the screen isn't where you left it.)
                    let filling = (launcher || popped) && shell::filling(window);
                    let place = placement::current(window);
                    if let Some(p) = place.filter(|_| !filling) {
                        lock(&app.placements).set(window.label(), p);
                    }
                    if launcher {
                        app.shown.moved(place.and_then(|_| shell::covers(window)));
                    } else if popped {
                        popout::moved(&app, window.label(), place.and_then(|_| shell::covers(window)));
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    // Closing the launcher closes the app, asked about first while the
                    // overlay is on; closing a page's own window gives the page back to the
                    // launcher; closing any other window only tucks it away.
                    if launcher && shell::may_end(window.app_handle(), &app) {
                        shell::end(window.app_handle(), &app);
                    } else {
                        api.prevent_close();
                        if popped {
                            popout::ask_to_go(window.app_handle(), &app, window.label(), false);
                        } else if !launcher {
                            let _ = window.hide();
                        }
                    }
                }
                _ => {}
            }
            if launcher {
                shell::heard(window.app_handle(), event);
            } else if popped {
                popout::heard(window.app_handle(), window.label(), event);
            }
        })
        .run(context)
        .expect("running Glass Cannon");
}

/// Writes the windows' placements once a second when one moved.
fn save_placements(app: Arc<AppState>) {
    thread::Builder::new()
        .name("placements".into())
        .spawn(move || loop {
            thread::sleep(Duration::from_secs(1));
            placement::save(&app.placements);
        })
        .expect("starting the placements thread");
}

/// Gives the black market's small window its corners and border, and tells every page, so
/// the theme and font change everywhere at once. (The launcher keeps its own look, styled
/// once, as it first comes up; so do the pages' own windows, whose smallest size goes by the
/// text's.)
fn restyle_windows(handle: &AppHandle, appearance: &Appearance) {
    if let Some(w) = handle.get_webview_window(BLACK_MARKET) {
        style::apply(&w, appearance);
    }
    popout::least_again(handle);
    let _ = handle.emit("appearance", appearance);
}

/// The saved appearance, for a page as it loads.
#[tauri::command]
fn appearance(app: State<'_, Arc<AppState>>) -> Appearance {
    lock(&app.settings).appearance.clone()
}

/// As new game messages arrive: sends the overlay the combat text's new events at once
/// ([`combattext::push`]) and where your last hit landed from ([`attackdirection::push`]),
/// and, with the update rate on "as it happens", tells the meter
/// (at most every [`store::REALTIME`] ms), instead of it asking on a timer.
fn notify_changes(handle: AppHandle, app: Arc<AppState>) {
    thread::Builder::new()
        .name("notify".into())
        .spawn(move || {
            let pace = Duration::from_millis(store::REALTIME.into());
            // The combat text's last event sent, the attack direction's, and the meter's last
            // telling and next (a change that came sooner than the pace allows waits for its
            // turn).
            let mut sent = 0;
            let mut turned = 0;
            let mut told = Instant::now();
            let mut due: Option<Instant> = None;
            loop {
                let wait = due.map_or(Duration::from_secs(1), |d| d.saturating_duration_since(Instant::now()));
                if app.engine.wait_changed(wait) {
                    combattext::push(&handle, &app, &mut sent);
                    attackdirection::push(&handle, &app, &mut turned);
                    if lock(&app.settings).refresh_ms == store::REALTIME {
                        due.get_or_insert((told + pace).max(Instant::now()));
                    }
                }
                if due.is_some_and(|d| Instant::now() >= d) {
                    let _ = handle.emit_to(hud::HUD, "meter-changed", ());
                    told = Instant::now();
                    due = None;
                }
            }
        })
        .expect("starting the notify thread");
}

/// The app has no console, so record what it found at startup in `meter.log`.
fn write_startup_log(config_dir: &Path, data: &GameData) {
    let line = |k: &str, v: String| format!("{k:<14} {v}\n");
    let mut log = String::new();
    log += &line("version", env!("CARGO_PKG_VERSION").to_string());
    log += &line("started", format!("{} (unix us)", live::now_us()));
    log += &line("exe", std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default());
    log += &line("working dir", std::env::current_dir().map(|p| p.display().to_string()).unwrap_or_default());
    log += &line("config dir", config_dir.display().to_string());
    log += &line("data dir", data.dir().display().to_string());
    log += &line("skills loaded", data.skill_count().to_string());
    log += &line("mob names", data.named_npc_count().to_string());
    log += &line("skill details", data.detail_count().to_string());
    log += &line("theostones", data.theostone_count().to_string());
    log += &line("dungeon mobs", data.dungeon_mob_count().to_string());
    if let Some(p) = data.problem() {
        log += &line("data problem", p.to_string());
    }
    let _ = std::fs::create_dir_all(config_dir);
    let _ = std::fs::write(config_dir.join("meter.log"), log);
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_options_say_how_it_comes_up_and_whether_its_the_only_copy() {
        use shell::Comes;
        let started = |with: &str| parse_args(with.split_whitespace().map(String::from));
        let of = |with: &str| (started(with).comes(), started(with).beside);
        assert_eq!(of(""), (Comes::InFront, false));
        // As the entry in Windows' startup list has it: a normal start but for the launcher.
        assert_eq!(startup::FLAG, "--startup");
        assert_eq!(of("--startup"), (Comes::Minimised, false));
        let a = started("--startup");
        assert_eq!((a.replay, a.speed, a.process.as_str(), a.walk), (None, 1.0, "AION2", false));
        // For a check: beside the copy that's running. Hidden is hidden, however started.
        assert_eq!(of("--hidden"), (Comes::Not, true));
        assert_eq!(of("--startup --hidden"), (Comes::Not, true));
        for check in ["--walk-pages", "--process TEST", "--replay folder --speed 10"] {
            assert_eq!(of(check), (Comes::InFront, true), "{check}");
        }
        // One it doesn't know, and one that only looks like another's name.
        assert_eq!(of("--later-version --hide replay"), (Comes::InFront, false));
    }

    /// Read out of the source: the look for another copy comes before a file is read or written,
    /// the game's data is loaded or a window is made; and nothing in it waits but a copy that's
    /// about to end.
    #[test]
    fn another_copy_is_looked_for_before_anything_is_begun() {
        let own = include_str!("main.rs").replace("\r\n", "\n");
        let main = own.split("\nfn main() {").nth(1).unwrap().split("\n}\n").next().unwrap();
        let at = |what: &str| main.find(what).unwrap_or_else(|| panic!("{what}"));
        let look = at("onecopy::start(");
        for after in ["walk::may_run(", "GameData::load(", "write_startup_log(", "::load(&config_dir)", "tauri::Builder", "start_engine("] {
            assert!(look < at(after), "{after}");
        }
        // It's heard once the launcher is there to come up.
        assert!(at("shell::start(") < at("call.listen("));
    }

    #[test]
    fn a_boss_cast_warns_when_long_or_marking_the_ground_unless_marked() {
        let none = std::collections::BTreeMap::new();
        // Short casts (the 2.0-2.2 s ones that chimed all fight) don't; 2.5 s and more do.
        assert!(!dangerous(&none, 1, 2000, 0));
        assert!(!dangerous(&none, 1, 2167, 0));
        assert!(dangerous(&none, 1, 2500, 0));
        assert!(dangerous(&none, 1, 4500, 0));
        // Marking the ground does, however short.
        assert!(dangerous(&none, 1, 700, 2150));
        // What you marked in the [boss] tab wins.
        let marks = std::collections::BTreeMap::from([(1, true), (2, false)]);
        assert!(dangerous(&marks, 1, 500, 0));
        assert!(!dangerous(&marks, 2, 4500, 1000));
    }

    #[test]
    fn the_cast_shown_and_the_cast_warned_of_are_picked_each_on_its_own() {
        let cast = |skill: u32, cast_ms: u32| LiveBossCast {
            skill,
            skill_name: None,
            started_us: u64::from(skill),
            cast_ms,
            cast_left_ms: cast_ms,
            lands_ms: 0,
            lands_left_ms: 0,
        };
        let pick = |live: &[(u32, u32)]| {
            let live = live.iter().map(|&(skill, ms)| cast(skill, ms)).collect();
            let (line, warn) = pick_live(live, |skill| skill != 9, |c| c.cast_ms >= DANGER_CAST_MS);
            (line.map(|c| c.skill), warn.map(|c| c.skill))
        };
        // One that matters: both.
        assert_eq!(pick(&[(1, 3000)]), (Some(1), Some(1)));
        // A routine one is passed over, for the line and the warning, dangerous or not.
        assert_eq!(pick(&[(9, 3000), (1, 3000)]), (Some(1), Some(1)));
        // A harmless one that comes first has the line; the warning stays on the dangerous one.
        assert_eq!(pick(&[(2, 1000), (1, 3000), (3, 4000)]), (Some(2), Some(1)));
        assert_eq!(pick(&[(2, 1000)]), (Some(2), None));
        assert_eq!(pick(&[(9, 3000)]), (None, None));
        assert_eq!(pick(&[]), (None, None));
    }
}
