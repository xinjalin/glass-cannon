//! Where the Market page's prices come from: one small interface every source implements
//! ([`PriceSource`]), the one list of them ([`SOURCES`]), the player's pick of one, and the
//! page's price commands, which ask whichever is picked.
//!
//! Two settings, never tied together: `market_source` is the site a *link* opens on, in the
//! player's own browser, and starts no request; `market_price_source` is whose *prices* are
//! shown, and so the only one the app may ask. With `market_prices` (the switch) off nobody
//! is asked, whatever is picked. The rules here:
//! - the pick changes only when the player changes it (or resets every setting). No refusal,
//!   error, wait or shared setup changes it, and two sources are never mixed: a price
//!   command asks the one picked, or answers why not;
//! - every answer says whose it is ([`a2tracker::Meta::price_source`]), so the page can let
//!   go of one that lands after another source was picked;
//! - a source says what it can give ([`Can`]). What it can't is told as `lacks`, "this
//!   source has no ...", and nothing is asked;
//! - a source that isn't picked is off ([`PriceSource::turn`]): what it read is forgotten,
//!   and an ask waiting its turn gives up unsent. What holds it back (a wait it was told, a
//!   refusal) stays: going away and back shortens nothing.
//!
//! "Your prices" ([`Yours`]) is the source that asks nobody. What the player paid, asked and
//! typed in is no market price, so it gives none of the parts here: the page reads it with
//! commands of its own ([`crate::ownprices`]).
//!
//! # Adding a site
//!
//! Not before its owner's yes is in writing. Then (in full in docs/development.md):
//! 1. THIRD_PARTY.md: who said yes, when, to what, on which conditions;
//! 2. one new file, `src/<site>.rs`: its `INFO`, its address, its answers read into the
//!    shapes re-exported below (what it doesn't give is none, never 0 or worked out), limits
//!    of its own (its gap, its memory time, its waits, its own `<site>-hold.json` in
//!    [`Start::dir`]), asking as `glass-cannon/<version>`, and `impl PriceSource`;
//! 3. one line in [`SOURCES`]. That gives it its place in the page's list and in the
//!    settings, its credit line and its off switch;
//! 4. its origin in `MARKET_SITES` (`ui/marketdata.js`), for the link back; its line in the
//!    README's privacy notes and the guide; its tests.
//!
//! The market pins widget isn't part of it: that's A2-Tracker's, by its own yes
//! ([`crate::marketpins`]).

use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

pub use crate::a2tracker::{Board, Drops, ItemHistory, ItemWorlds, ListAsk, PriceError, PriceList, PricesSetup};
use crate::a2tracker::{self, annotate_board, annotate_deals, annotate_rows, days_of, gate, is_world, item_id, market_up, world_for};
use crate::store::Settings;
use crate::{lock, AppState};

/// The source that asks nobody, and the one an unknown pick is read as.
pub const NOBODY: &str = "yours";
/// Told to every page when the pick changed.
const EVENT: &str = "market-price-source";

// ---------------------------------------------------------------- what a source is

/// What a source can be asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// A list or a search, with prices.
    List,
    /// One item on every world.
    Worlds,
    /// One item's price history on a world.
    History,
    /// A world's World Market board.
    Board,
    /// A feed of asks that dropped.
    Drops,
    /// The Kina chests side by side.
    Chests,
}

impl Part {
    /// Its name in [`Can`] and in an error's `code`.
    fn code(self) -> &'static str {
        match self {
            Part::List => "list",
            Part::Worlds => "worlds",
            Part::History => "history",
            Part::Board => "board",
            Part::Drops => "drops",
            Part::Chests => "chests",
        }
    }

    /// What a source without it hasn't got, in words.
    fn words(self) -> &'static str {
        match self {
            Part::List => "list of prices",
            Part::Worlds => "prices on every world",
            Part::History => "price history",
            Part::Board => "World Market board",
            Part::Drops => "drops feed",
            Part::Chests => "comparison of the Kina chests",
        }
    }
}

/// Which parts a source has.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Can {
    pub list: bool,
    pub worlds: bool,
    pub history: bool,
    pub board: bool,
    pub drops: bool,
    pub chests: bool,
}

impl Can {
    fn has(self, part: Part) -> bool {
        match part {
            Part::List => self.list,
            Part::Worlds => self.worlds,
            Part::History => self.history,
            Part::Board => self.board,
            Part::Drops => self.drops,
            Part::Chests => self.chests,
        }
    }
}

/// What a source says of itself, as the pages have it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct SourceInfo {
    /// Kept in the settings, so never changed once released.
    pub id: &'static str,
    pub name: &'static str,
    /// The site asked (none: nobody is).
    pub host: Option<&'static str>,
    pub online: bool,
    /// Whose prices they are and what they are, for the line under them.
    pub credit: &'static str,
    pub can: Can,
}

/// One ask, but for what's asked.
pub struct Call<'a> {
    /// The world it's about (0: every world's drops), and yours.
    pub world: u16,
    pub yours: Option<u16>,
    /// Only if it's still in the source's memory; never sent.
    pub kept: bool,
    /// Whether it's still wanted, asked again when its turn comes.
    pub up: &'a dyn Fn() -> bool,
}

/// Somewhere prices come from. Its queue, its memory, its waits, its address and its words
/// are its own. A part it hasn't got it leaves as it is here: `lacks`.
pub trait PriceSource: Send + Sync {
    fn info(&self) -> &'static SourceInfo;

    /// Whether it may be asked: it's the one picked, and the switch is on. Off, what it read
    /// is forgotten and asks waiting their turn give up.
    fn turn(&self, _on: bool) {}

    /// What holds all asking of it back now, if anything. Asks nothing.
    fn held(&self) -> Option<PriceError> {
        None
    }

    /// Its own page for a part (an item's: `item`), to link before anything was asked.
    fn link(&self, _part: Part, _item: u32) -> Option<String> {
        None
    }

    /// What the page starts from: the worlds, the orders, the delay. Asks nothing.
    fn setup(&self, enabled: bool, picked: Option<u16>, yours: Option<u16>) -> PricesSetup {
        a2tracker::prices_setup(enabled, picked, yours)
    }

    /// A page of the list; `favourites`: the items starred, for the list of them.
    fn read_list(&self, _ask: &ListAsk, _favourites: &[u32], _c: &Call) -> Result<PriceList, PriceError> {
        Err(lacks(Part::List))
    }

    fn read_worlds(&self, _item: u32, _c: &Call) -> Result<ItemWorlds, PriceError> {
        Err(lacks(Part::Worlds))
    }

    fn read_history(&self, _item: u32, _days: u32, _c: &Call) -> Result<ItemHistory, PriceError> {
        Err(lacks(Part::History))
    }

    fn read_board(&self, _c: &Call) -> Result<Board, PriceError> {
        Err(lacks(Part::Board))
    }

    /// One world's drops, or (none) every world's.
    fn read_drops(&self, _world: Option<u16>, _c: &Call) -> Result<Drops, PriceError> {
        Err(lacks(Part::Drops))
    }
}

/// The picked source hasn't got this part. Nothing to wait for and no page to link.
fn lacks(part: Part) -> PriceError {
    PriceError { code: Some(part.code().into()), ..PriceError::new("lacks", format!("this source has no {}", part.words())) }
}

/// "Your prices": nobody is asked, and none of the market's parts are there.
struct Yours;

static YOURS: SourceInfo = SourceInfo {
    id: NOBODY,
    name: "Your prices",
    host: None,
    online: false,
    credit: "what you paid, asked or typed in yourself. Not market prices",
    can: Can { list: false, worlds: false, history: false, board: false, drops: false, chests: false },
};

impl PriceSource for Yours {
    fn info(&self) -> &'static SourceInfo {
        &YOURS
    }
}

// ---------------------------------------------------------------- the list of them

/// What the makers in [`SOURCES`] are given.
pub struct Start<'a> {
    /// The app's settings folder, for a source's own hold file. (A2-Tracker's reader has its
    /// already; the next site's will need it.)
    #[allow(dead_code)]
    pub dir: &'a Path,
    /// A2-Tracker's reader, made before: the market pins widget asks through the same one.
    pub a2tracker: Arc<a2tracker::Reader>,
}

type Make = fn(&Start) -> Arc<dyn PriceSource>;

/// Every source, in the order offered; the first is the one to begin with. A new one is one
/// line here (see "Adding a site" above).
static SOURCES: &[(&SourceInfo, Make)] = &[
    (&a2tracker::INFO, |s| s.a2tracker.clone()),
    (&YOURS, |_| Arc::new(Yours)),
];

/// The source a new player's prices come from.
pub fn source_first() -> &'static str {
    SOURCES[0].0.id
}

/// Whether `id` is one of the sources.
pub fn is_source(id: &str) -> bool {
    SOURCES.iter().any(|s| s.0.id == id)
}

/// What each says of itself, for the pages' lists.
pub fn infos() -> Vec<SourceInfo> {
    SOURCES.iter().map(|s| *s.0).collect()
}

/// The source these settings pick (an unknown one: the one that asks nobody).
pub fn picked(s: &Settings) -> &'static SourceInfo {
    SOURCES.iter().map(|x| x.0).find(|i| i.id == s.market_price_source).unwrap_or(&YOURS)
}

/// Whether the app may ask the source `id` anything, by these settings: the switch on, that
/// one picked, and it's one that's asked at all. "The switch is on" alone doesn't say that.
pub fn may_ask(s: &Settings, id: &str) -> bool {
    let picked = picked(s);
    s.market_prices && picked.online && picked.id == id
}

/// The sources, made.
pub struct Sources {
    all: Vec<Arc<dyn PriceSource>>,
}

impl Sources {
    pub fn new(start: &Start) -> Self {
        Self { all: SOURCES.iter().map(|(_, make)| make(start)).collect() }
    }

    /// The source `id`; an unknown one is the one that asks nobody.
    pub fn by_id(&self, id: &str) -> Arc<dyn PriceSource> {
        self.all.iter().find(|s| s.info().id == id).cloned().unwrap_or_else(|| Arc::new(Yours))
    }

    /// Each source on or off as these settings have it: at most the one picked is on.
    pub fn turn(&self, s: &Settings) {
        for source in &self.all {
            source.turn(may_ask(s, source.info().id));
        }
    }
}

/// The switch and the pick as they are now, given to every source, and to the market pins
/// widget, which is A2-Tracker's (off for it when another is picked: its figures are
/// forgotten too, and every page told). After whatever changed either: the switch, the pick,
/// a setup taken in, a reset. (Those are all commands on the main thread, so two never
/// cross here.)
pub fn settle(handle: &AppHandle, app: &AppState) {
    let now = lock(&app.settings).clone();
    app.prices.turn(&now);
    crate::marketpins::prices_switched(handle, app, may_ask(&now, a2tracker::INFO.id));
}

// ---------------------------------------------------------------- the page's commands

/// The source picked now.
fn picked_now(app: &AppState) -> Arc<dyn PriceSource> {
    let id = picked(&lock(&app.settings)).id;
    app.prices.by_id(id)
}

/// `e`, with the source's page for what was asked, if it has one. (Not on a `lacks`: there's
/// no page of theirs for what they haven't got.)
fn linked(e: PriceError, source: &dyn PriceSource, part: Part, item: u32) -> PriceError {
    match source.link(part, item) {
        Some(link) if e.kind != "lacks" => e.with_link(&link),
        _ => e,
    }
}

/// Whether `source` may be asked for `part` now, by these settings: the switch on and it
/// still the one picked, the page up, then that it has the part at all. Else why not.
fn allowed(s: &Settings, source: &SourceInfo, part: Part, up: impl FnOnce() -> bool) -> Result<(), PriceError> {
    gate(s.market_prices && picked(s).id == source.id, up)?;
    if source.can.has(part) {
        Ok(())
    } else {
        Err(lacks(part))
    }
}

/// [`allowed`], as the app is now.
fn open(handle: &AppHandle, app: &AppState, source: &dyn PriceSource, part: Part) -> Result<Option<u16>, PriceError> {
    let now = lock(&app.settings).clone();
    allowed(&now, source.info(), part, || market_up(handle))?;
    Ok(now.market_world)
}

/// What every price command checks first ([`allowed`]: nothing is asked while the page is
/// hidden, nor of a source not picked); then the world to ask about. Returns it and yours.
fn ready(handle: &AppHandle, app: &AppState, source: &dyn PriceSource, part: Part, asked: Option<i64>) -> Result<(u16, Option<u16>), PriceError> {
    let picked = open(handle, app, source, part)?;
    // (Locks the meter, then the settings, one after the other.)
    let yours = crate::inspect::your_server(app);
    Ok((world_for(asked, picked, yours)?, yours))
}

/// A read that ended without an answer (it panicked).
fn unfinished(source: &SourceInfo) -> PriceError {
    PriceError::new("failed", format!("the request to {} didn't finish", source.name))
}

/// The app's own name and grade for an item, if it has it.
fn own_item(app: &AppState, item: u32) -> Option<(String, Option<String>)> {
    let data = lock(&app.data);
    data.market_item(item).map(|f| (f.name, f.grade))
}

/// A page of the picked source's list for a world.
#[tauri::command]
pub async fn market_prices(handle: AppHandle, app: State<'_, Arc<AppState>>, ask: ListAsk) -> Result<PriceList, PriceError> {
    let app = Arc::clone(&app);
    let source = picked_now(&app);
    let part = if ask.chests { Part::Chests } else { Part::List };
    let (world, yours) = ready(&handle, &app, &*source, part, ask.world).map_err(|e| linked(e, &*source, part, 0))?;
    // The favourites' list asks for the items the settings keep (never IDs from the page).
    let favourites = if ask.favourites { lock(&app.settings).market_favourites.clone() } else { Vec::new() };
    let asked = Arc::clone(&source);
    let h = handle.clone();
    let read = move || asked.read_list(&ask, &favourites, &Call { world, yours, kept: ask.kept, up: &|| market_up(&h) });
    let mut list = tauri::async_runtime::spawn_blocking(read).await.map_err(|_| linked(unfinished(source.info()), &*source, part, 0))??;
    let data = lock(&app.data);
    annotate_rows(&mut list.items, |i| data.market_item(i).map(|f| (f.name, f.grade)));
    Ok(list)
}

/// An item's ask on every world (the one shown and yours marked). `kept`: as [`ListAsk`]'s.
#[tauri::command]
pub async fn market_item_prices(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, world: Option<i64>, kept: Option<bool>) -> Result<ItemWorlds, PriceError> {
    let app = Arc::clone(&app);
    let source = picked_now(&app);
    let item = item_id(item).map_err(|e| linked(e, &*source, Part::List, 0))?;
    let (world, yours) = ready(&handle, &app, &*source, Part::Worlds, world).map_err(|e| linked(e, &*source, Part::Worlds, item))?;
    let asked = Arc::clone(&source);
    let h = handle.clone();
    let read = move || asked.read_worlds(item, &Call { world, yours, kept: kept.unwrap_or(false), up: &|| market_up(&h) });
    let mut answer = tauri::async_runtime::spawn_blocking(read).await.map_err(|_| linked(unfinished(source.info()), &*source, Part::Worlds, item))??;
    let own = own_item(&app, item);
    answer.known = own.is_some();
    (answer.app_name, answer.app_grade) = own.map_or((None, None), |(n, g)| (Some(n), g));
    Ok(answer)
}

/// An item's price history on a world over 1, 7 or 30 days. `kept`: as [`ListAsk`]'s.
#[tauri::command]
pub async fn market_item_history(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, world: Option<i64>, days: i64, kept: Option<bool>) -> Result<ItemHistory, PriceError> {
    let app = Arc::clone(&app);
    let source = picked_now(&app);
    let item = item_id(item).map_err(|e| linked(e, &*source, Part::List, 0))?;
    let days = days_of(days).map_err(|e| linked(e, &*source, Part::History, item))?;
    let (world, yours) = ready(&handle, &app, &*source, Part::History, world).map_err(|e| linked(e, &*source, Part::History, item))?;
    let asked = Arc::clone(&source);
    let h = handle.clone();
    let read = move || asked.read_history(item, days, &Call { world, yours, kept: kept.unwrap_or(false), up: &|| market_up(&h) });
    let mut answer = tauri::async_runtime::spawn_blocking(read).await.map_err(|_| linked(unfinished(source.info()), &*source, Part::History, item))??;
    let own = own_item(&app, item);
    answer.known = own.is_some();
    (answer.app_name, answer.app_grade) = own.map_or((None, None), |(n, g)| (Some(n), g));
    Ok(answer)
}

/// A world's World Market board (the world picked, else yours): the whole board at once.
#[tauri::command]
pub async fn market_board(handle: AppHandle, app: State<'_, Arc<AppState>>, world: Option<i64>) -> Result<Board, PriceError> {
    let app = Arc::clone(&app);
    let source = picked_now(&app);
    let (world, yours) = ready(&handle, &app, &*source, Part::Board, world).map_err(|e| linked(e, &*source, Part::Board, 0))?;
    let asked = Arc::clone(&source);
    let h = handle.clone();
    let read = move || asked.read_board(&Call { world, yours, kept: false, up: &|| market_up(&h) });
    let mut board = tauri::async_runtime::spawn_blocking(read).await.map_err(|_| linked(unfinished(source.info()), &*source, Part::Board, 0))??;
    let data = lock(&app.data);
    annotate_board(&mut board.rows, |i| data.market_item(i).map(|f| (f.name, f.grade)));
    Ok(board)
}

/// The market drops feed: every world's (`all`), else a world's (the one given, else the
/// one picked, else yours).
#[tauri::command]
pub async fn market_drops(handle: AppHandle, app: State<'_, Arc<AppState>>, world: Option<i64>, all: Option<bool>) -> Result<Drops, PriceError> {
    let app = Arc::clone(&app);
    let source = picked_now(&app);
    let world = if all.unwrap_or(false) {
        open(&handle, &app, &*source, Part::Drops).map(|_| None)
    } else {
        ready(&handle, &app, &*source, Part::Drops, world).map(|(world, _)| Some(world))
    }
    .map_err(|e| linked(e, &*source, Part::Drops, 0))?;
    let asked = Arc::clone(&source);
    let h = handle.clone();
    let read = move || asked.read_drops(world, &Call { world: world.unwrap_or(0), yours: None, kept: false, up: &|| market_up(&h) });
    let mut drops = tauri::async_runtime::spawn_blocking(read).await.map_err(|_| linked(unfinished(source.info()), &*source, Part::Drops, 0))??;
    let data = lock(&app.data);
    annotate_deals(&mut drops.deals, |i| data.market_item(i).map(|f| (f.name, f.grade)));
    Ok(drops)
}

// ---------------------------------------------------------------- the switch and the pick

/// Prices on or off (settings → general). Off, nothing is asked of any source and what was
/// read is forgotten.
#[tauri::command]
pub fn set_market_prices(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    {
        let mut s = lock(&app.settings);
        s.market_prices = on;
        s.save(&app.config_dir);
    }
    // The sources as they are now, and the market pins widget too: off, what each read is
    // forgotten. Then the market window told.
    settle(&handle, &app);
    let _ = handle.emit("market-prices", on);
}

/// What changed when a source was picked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Changed {
    source: bool,
    switch: bool,
}

/// Picks a source, and (with `on`) sets the switch.
fn pick(s: &mut Settings, source: &str, on: Option<bool>) -> Result<Changed, String> {
    if !is_source(source) {
        return Err(format!("no such price source: {source}"));
    }
    let changed = Changed { source: s.market_price_source != source, switch: on.is_some_and(|on| on != s.market_prices) };
    s.market_price_source = source.to_string();
    s.market_prices = on.unwrap_or(s.market_prices);
    Ok(changed)
}

/// Every page told which source is picked, and whether the switch is on.
pub fn tell_pick(handle: &AppHandle, s: &Settings) {
    let _ = handle.emit(EVENT, serde_json::json!({ "source": s.market_price_source, "on": s.market_prices }));
}

/// Whose prices the Market page shows, kept in the settings; `on` sets the switch with it
/// (left out: it stays). Asks nothing. The source left is turned off, what it read
/// forgotten. The same pick again changes nothing at all.
#[tauri::command]
pub fn set_market_price_source(handle: AppHandle, app: State<'_, Arc<AppState>>, source: String, on: Option<bool>) -> Result<(), String> {
    let (changed, now) = {
        let mut s = lock(&app.settings);
        let changed = pick(&mut s, &source, on)?;
        if changed.source || changed.switch {
            s.save(&app.config_dir);
        }
        (changed, s.clone())
    };
    if !changed.source && !changed.switch {
        return Ok(());
    }
    settle(&handle, &app);
    if changed.source {
        tell_pick(&handle, &now);
    }
    if changed.switch {
        let _ = handle.emit("market-prices", now.market_prices);
    }
    Ok(())
}

/// The world the window's prices are for (none: yours), kept in the settings.
#[tauri::command]
pub fn set_market_world(handle: AppHandle, app: State<'_, Arc<AppState>>, world: Option<i64>) -> Result<Option<u16>, String> {
    let world = match world {
        None => None,
        Some(w) => Some(u16::try_from(w).ok().filter(|w| is_world(*w)).ok_or("that isn't a world the app knows")?),
    };
    {
        let mut s = lock(&app.settings);
        s.market_world = world;
        s.save(&app.config_dir);
    }
    let _ = handle.emit("market-world", world);
    // The market pins widget asks about the same world: it says which.
    crate::marketpins::world_changed(&handle, &app);
    Ok(world)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Barrier, Mutex};
    use std::time::Duration;

    use serde_json::{json, Value};

    use crate::a2tracker::{Reader, Reply, Transport};

    const WORLD: u16 = 1301;
    const ITEM: u32 = 100_000_001;
    const FIRST_PAGE: &str = "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current";

    /// Answers every route (made up).
    const BODY: &str = r#"{"ok":true,"total":1,"page":1,"pages":1,
        "items":[{"itemId":100000001,"name":"Testblade","price":"5.0000","listings":"2","priceObservedAt":"2026-01-02T03:00:00Z"}],
        "prices":[{"serverId":"1301","serverName":"Made up","price":"5.0000","observedAt":"2026-01-02T03:00:00Z"},{"serverId":"2503","serverName":"Made up","price":"7.0000"}],
        "observations":[{"observedAt":"2026-01-02T03:00:00Z","price":"5.0000","listings":"2"}],
        "deals":[{"id":"aa01","itemId":"100000001","name":"Testblade","price":"5","sentAt":"2026-01-02T03:00:00Z","serverId":"1301"}]}"#;

    fn reply(status: u16, body: &str) -> Reply {
        Reply { status, body: body.as_bytes().to_vec(), ..Reply::default() }
    }

    /// A stand-in for the network: the replies queued, else [`BODY`]; each address noted.
    #[derive(Default)]
    struct Fake {
        replies: Mutex<VecDeque<Result<Reply, PriceError>>>,
        asked: Mutex<Vec<String>>,
        /// Met twice by each request, if set: as it goes out, and before it answers.
        out: Option<Arc<Barrier>>,
    }

    impl Fake {
        fn urls(&self) -> Vec<String> {
            lock(&self.asked).clone()
        }
    }

    impl Transport for Arc<Fake> {
        fn get(&self, url: &str) -> Result<Reply, PriceError> {
            lock(&self.asked).push(url.to_string());
            if let Some(out) = &self.out {
                out.wait();
                out.wait();
            }
            let queued = lock(&self.replies).pop_front();
            queued.unwrap_or_else(|| Ok(reply(200, BODY)))
        }
    }

    fn reader(fake: &Arc<Fake>) -> Arc<Reader> {
        Arc::new(Reader::for_tests(Box::new(Arc::clone(fake)), Duration::from_secs(300), None))
    }

    fn sources(reader: &Arc<Reader>) -> Sources {
        Sources::new(&Start { dir: Path::new("."), a2tracker: Arc::clone(reader) })
    }

    fn scratch(what: &str) -> PathBuf {
        static MADE: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("glass-cannon-prices-{what}-{}-{}-{}", std::process::id(), crate::hotkeys::now_ms(), MADE.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn settings(source: &str, on: bool) -> Settings {
        let mut s = Settings::default();
        s.market_price_source = source.into();
        s.market_prices = on;
        s
    }

    fn yes() -> bool {
        true
    }

    fn call(up: &dyn Fn() -> bool, kept: bool) -> Call<'_> {
        Call { world: WORLD, yours: Some(2503), kept, up }
    }

    /// Everything a source can be asked, one after the other: a name for each, and what came
    /// (an answer's JSON, or the error).
    fn ask_all(s: &dyn PriceSource, up: &dyn Fn() -> bool, kept: bool) -> Vec<(&'static str, Result<Value, PriceError>)> {
        fn told<T: Serialize>(r: Result<T, PriceError>) -> Result<Value, PriceError> {
            r.map(|a| serde_json::to_value(a).unwrap())
        }
        let c = || call(up, kept);
        let search = ListAsk { q: Some("test  blade".into()), sort: Some("price".into()), dir: Some("desc".into()), page: Some(2), minlevel: Some(10), ..ListAsk::default() };
        vec![
            ("search", told(s.read_list(&search, &[], &c()))),
            ("favourites", told(s.read_list(&ListAsk { favourites: true, ..ListAsk::default() }, &[7, 3], &c()))),
            ("no favourites", told(s.read_list(&ListAsk { favourites: true, ..ListAsk::default() }, &[], &c()))),
            ("chests", told(s.read_list(&ListAsk { chests: true, ..ListAsk::default() }, &[], &c()))),
            ("bad page", told(s.read_list(&ListAsk { page: Some(0), ..ListAsk::default() }, &[], &c()))),
            ("worlds", told(s.read_worlds(ITEM, &c()))),
            ("history", told(s.read_history(ITEM, 7, &c()))),
            ("board", told(s.read_board(&c()))),
            ("drops", told(s.read_drops(Some(WORLD), &c()))),
            ("all drops", told(s.read_drops(None, &c()))),
        ]
    }

    /// The same asks by the reader's own methods, as the commands made them before there was
    /// a choice of source.
    fn ask_reader(r: &Reader, up: &dyn Fn() -> bool) -> Vec<Result<Value, PriceError>> {
        fn told<T: Serialize>(r: Result<T, PriceError>) -> Result<Value, PriceError> {
            r.map(|a| serde_json::to_value(a).unwrap())
        }
        let list = |ask: ListAsk, favourites: &[u32], first: &str| {
            let asked = r.asked(WORLD, &ask, favourites).map_err(|e| e.with_link(first))?;
            told(r.list(&asked, up))
        };
        let search = ListAsk { q: Some("test  blade".into()), sort: Some("price".into()), dir: Some("desc".into()), page: Some(2), minlevel: Some(10), ..ListAsk::default() };
        vec![
            list(search, &[], FIRST_PAGE),
            list(ListAsk { favourites: true, ..ListAsk::default() }, &[7, 3], FIRST_PAGE),
            list(ListAsk { favourites: true, ..ListAsk::default() }, &[], FIRST_PAGE),
            list(ListAsk { chests: true, ..ListAsk::default() }, &[], "https://a2-tracker.com/kina-pricing"),
            list(ListAsk { page: Some(0), ..ListAsk::default() }, &[], FIRST_PAGE),
            told(r.worlds(ITEM, WORLD, Some(2503), up)),
            told(r.history(ITEM, WORLD, 7, up)),
            told(r.board(WORLD, up)),
            told(r.drops(Some(WORLD), up)),
            told(r.drops(None, up)),
        ]
    }

    /// What was told without the clock's part of it.
    fn timeless(told: Result<Value, PriceError>) -> Result<Value, PriceError> {
        told.map(|mut v| {
            for key in ["fetched_ms", "now_ms", "age_s"] {
                v.as_object_mut().unwrap().remove(key).unwrap();
            }
            v
        })
        .map_err(|mut e| {
            if let Some(r) = e.refusal.as_mut() {
                r.at_ms = None;
            }
            e
        })
    }

    /// The eight addresses [`ask_all`] stands for (two of its asks are refused before any).
    const ADDRESSES: [&str; 8] = [
        "https://a2-tracker.com/api.database.ashx?server=1301&page=2&limit=50&locale=en-US&sort=price&dir=desc&priced=current&q=test%20blade&minlevel=10",
        "https://a2-tracker.com/api.database.ashx?server=1301&page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=all&ids=3,7",
        "https://a2-tracker.com/api.database.ashx?server=1301&page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=all&ids=516130001,516140001,516150001",
        "https://a2-tracker.com/api.serverprices.ashx?item=100000001&server=1301",
        "https://a2-tracker.com/api.history.ashx?item=100000001&server=1301&days=7",
        "https://a2-tracker.com/api.servercompare.ashx?server=1301",
        "https://a2-tracker.com/api.a2market.ashx?server=1301",
        "https://a2-tracker.com/api.a2market.ashx",
    ];
    const ITEM_PAGE: &str = "https://a2-tracker.com/item/100000001";
    /// The page each of [`ask_all`]'s asks links.
    const LINKS: [&str; 10] = [
        "https://a2-tracker.com/database?page=2&limit=50&locale=en-US&sort=price&dir=desc&priced=current",
        "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=all",
        FIRST_PAGE,
        "https://a2-tracker.com/kina-pricing",
        FIRST_PAGE,
        ITEM_PAGE,
        ITEM_PAGE,
        "https://a2-tracker.com/world-market",
        "https://a2-tracker.com/market-deals",
        "https://a2-tracker.com/market-deals",
    ];

    #[test]
    fn a2_tracker_is_asked_the_same_through_the_switch_as_by_its_reader() {
        // What can come back, for every request of a run: a good answer, no connection, a
        // busy history, an answer that isn't one, a wait, a refusal.
        let down = || Err(PriceError::new("unreachable", "made up: no connection"));
        let cases: [(&str, Vec<Result<Reply, PriceError>>); 6] = [
            ("answered", vec![]),
            ("unreachable", (0..8).map(|_| down()).collect()),
            ("busy", (0..8).map(|_| Ok(reply(503, r#"{"ok":false,"error":"history_busy"}"#))).collect()),
            ("nonsense", (0..8).map(|_| Ok(reply(200, "[]"))).collect()),
            ("told to wait", vec![Ok(Reply { retry_after: Some("120".into()), ..reply(429, "{}") })]),
            ("refused", vec![Ok(reply(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-made-up"}"#))]),
        ];
        for (case, replies) in cases {
            let (a, b) = (Arc::new(Fake::default()), Arc::new(Fake::default()));
            for f in [&a, &b] {
                lock(&f.replies).extend(replies.iter().cloned());
            }
            let (through, by_itself) = (sources(&reader(&a)).by_id("a2-tracker"), reader(&b));
            // Twice: the second time from memory, or held back, or asked again as it would be.
            for round in 0..2 {
                let one = ask_all(&*through, &yes, false);
                let other = ask_reader(&by_itself, &yes);
                assert_eq!(one.len(), other.len());
                for (((what, x), y), link) in one.into_iter().zip(other).zip(LINKS) {
                    let (x, y) = (timeless(x), timeless(y));
                    assert_eq!(x, y, "{case}, {round}: {what}");
                    match x {
                        Ok(v) => assert_eq!((v["link"].as_str(), v["price_source"].as_str(), v["cached"].as_bool()), (Some(link), Some("a2-tracker"), Some(case == "answered" && round == 1)),"{case}: {what}"),
                        Err(e) => assert_eq!(e.link.as_deref(), Some(link), "{case}, {round}: {what}"),
                    }
                }
                assert_eq!(through.held().map(|e| e.kind), by_itself.hold().map(|e| e.kind));
            }
            assert_eq!(a.urls(), b.urls(), "{case}");
            match case {
                "answered" => assert_eq!(a.urls(), ADDRESSES),
                "told to wait" | "refused" => assert_eq!(a.urls(), ADDRESSES[..1], "held back after the first"),
                _ => assert_eq!(a.urls()[..8], ADDRESSES),
            }
        }
    }

    #[test]
    fn a_page_made_again_never_asks() {
        let fake = Arc::new(Fake::default());
        let source = sources(&reader(&fake)).by_id("a2-tracker");
        // Nothing in memory: nothing asked. (The board and the drops aren't asked for this
        // way: the page takes no such ask up again.)
        let taken_up = |source: &dyn PriceSource| {
            let c = call(&yes, true);
            [
                source.read_list(&ListAsk::default(), &[], &c).map(|a| a.meta.cached),
                source.read_worlds(ITEM, &c).map(|a| a.meta.cached),
                source.read_history(ITEM, 7, &c).map(|a| a.meta.cached),
            ]
        };
        for (said, link) in taken_up(&*source).into_iter().zip([FIRST_PAGE, ITEM_PAGE, ITEM_PAGE]) {
            let e = said.unwrap_err();
            assert_eq!((e.kind, e.link.as_deref()), ("hidden", Some(link)));
        }
        assert!(fake.urls().is_empty());
        // Read by you before: served from memory, and nothing more is asked.
        let c = call(&yes, false);
        source.read_list(&ListAsk::default(), &[], &c).unwrap();
        source.read_worlds(ITEM, &c).unwrap();
        source.read_history(ITEM, 7, &c).unwrap();
        assert_eq!(taken_up(&*source), [Ok(true), Ok(true), Ok(true)]);
        assert_eq!(fake.urls().len(), 3);
    }

    #[test]
    fn nothing_is_asked_of_a_source_that_is_off_or_a_page_that_is_hidden() {
        let fake = Arc::new(Fake::default());
        let all = sources(&reader(&fake));
        let source = all.by_id("a2-tracker");
        let no = || false;
        for (what, said) in ask_all(&*source, &no, false) {
            let kind = said.unwrap_err().kind;
            assert!(["hidden", "invalid", "no_favourites"].contains(&kind), "{what}: {kind}");
        }
        // The switch off, or another picked: off either way.
        for s in [settings("a2-tracker", false), settings(NOBODY, true), settings(NOBODY, false), settings("made-up", true)] {
            all.turn(&s);
            for (what, said) in ask_all(&*source, &yes, false) {
                let kind = said.unwrap_err().kind;
                assert!(["off", "invalid", "no_favourites"].contains(&kind), "{what}: {kind}");
            }
        }
        assert!(fake.urls().is_empty());
        all.turn(&settings("a2-tracker", true));
        source.read_board(&call(&yes, false)).unwrap();
        assert_eq!(fake.urls().len(), 1);
    }

    #[test]
    fn with_your_prices_picked_every_ask_there_is_reaches_nobody() {
        let fake = Arc::new(Fake::default());
        let a2t = reader(&fake);
        let all = sources(&a2t);
        let s = settings(NOBODY, true);
        all.turn(&s);
        // The one a command takes for these settings, past every check before it.
        let picked = all.by_id(picked(&s).id);
        for (what, said) in ask_all(&*picked, &yes, false).into_iter().chain(ask_all(&*picked, &yes, true)) {
            assert_eq!(said.unwrap_err().kind, "lacks", "{what}");
        }
        // And the reader itself, as the pins widget has it, or a command that began before.
        for said in ask_reader(&a2t, &yes) {
            assert!(said.is_err());
        }
        assert!(fake.urls().is_empty() && picked.held().is_none());
    }

    #[test]
    fn switched_while_one_ask_is_out_and_one_waits() {
        let out = Arc::new(Barrier::new(2));
        let fake = Arc::new(Fake { out: Some(Arc::clone(&out)), ..Fake::default() });
        let all = sources(&reader(&fake));
        let source = all.by_id("a2-tracker");
        let (landed, waited) = std::thread::scope(|scope| {
            let first = scope.spawn(|| source.read_board(&call(&yes, false)));
            out.wait();
            let second = scope.spawn(|| source.read_drops(None, &call(&yes, false)));
            // (Whether the second is in the queue by now or comes to a source already off,
            // it's told the same.)
            std::thread::sleep(Duration::from_millis(60));
            all.turn(&settings(NOBODY, true));
            let waited = second.join().unwrap();
            out.wait();
            (first.join().unwrap(), waited)
        });
        // The one waiting gave up, unsent; the one out says whose it is, for the page to let
        // go of, and isn't kept: asked for again after coming back, it's a new request.
        assert_eq!(waited.unwrap_err().kind, "off");
        assert_eq!(landed.unwrap().meta.price_source, "a2-tracker");
        assert_eq!(fake.urls().len(), 1);
        all.turn(&settings("a2-tracker", true));
        std::thread::scope(|scope| {
            let again = scope.spawn(|| source.read_board(&call(&yes, false)));
            out.wait();
            out.wait();
            assert!(!again.join().unwrap().unwrap().meta.cached);
        });
        assert_eq!(fake.urls().len(), 2);
    }

    #[test]
    fn going_away_and_back_shortens_no_wait_and_the_same_pick_keeps_what_was_read() {
        let fake = Arc::new(Fake::default());
        let all = sources(&reader(&fake));
        let source = all.by_id("a2-tracker");
        let mut s = settings("a2-tracker", true);
        source.read_board(&call(&yes, false)).unwrap();
        // The same picked again: nothing changed, so nothing is turned, and it's all there.
        assert_eq!(pick(&mut s, "a2-tracker", Some(true)), Ok(Changed { source: false, switch: false }));
        assert_eq!(pick(&mut s, "a2-tracker", None), Ok(Changed { source: false, switch: false }));
        assert!(source.read_board(&call(&yes, false)).unwrap().meta.cached);
        // Refused, then off to the other and back.
        lock(&fake.replies).push_back(Ok(reply(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-made-up"}"#)));
        assert_eq!(source.read_drops(None, &call(&yes, false)).unwrap_err().kind, "refused");
        assert_eq!(pick(&mut s, NOBODY, Some(true)), Ok(Changed { source: true, switch: false }));
        all.turn(&s);
        assert!(all.by_id(&s.market_price_source).held().is_none(), "nothing holds back the one that asks nobody");
        assert_eq!(pick(&mut s, "a2-tracker", None), Ok(Changed { source: true, switch: false }));
        all.turn(&s);
        let held = source.held().unwrap();
        assert_eq!((held.kind, held.reference.as_deref()), ("refused", Some("0000-made-up")));
        assert!((1..=60).contains(&held.wait_s.unwrap()));
        // What was read before is gone, and the refusal still stands: nothing asked.
        assert_eq!(source.read_board(&call(&yes, false)).unwrap_err().kind, "refused");
        assert_eq!(fake.urls().len(), 2);
    }

    #[test]
    fn the_sources_are_each_made_once_with_an_id_of_their_own() {
        let ids: Vec<&str> = infos().iter().map(|i| i.id).collect();
        assert_eq!(ids, ["a2-tracker", "yours"], "no other site is here without its owner's yes");
        assert_eq!(source_first(), "a2-tracker");
        assert!(is_source("yours") && !is_source("aion2.exchange") && !is_source(""));
        let all = sources(&reader(&Arc::new(Fake::default())));
        assert_eq!(all.all.iter().map(|s| *s.info()).collect::<Vec<_>>(), infos(), "each maker makes its own");
        assert_eq!(all.by_id("made-up").info().id, NOBODY);
        // As the pages have them.
        let every = |can: bool| json!({ "list": can, "worlds": can, "history": can, "board": can, "drops": can, "chests": can });
        assert_eq!(
            serde_json::to_value(infos()).unwrap(),
            json!([
                { "id": "a2-tracker", "name": "A2-Tracker", "host": "a2-tracker.com", "online": true, "credit": "A2-Tracker's public view. Lowest asks, not sales", "can": every(true) },
                { "id": "yours", "name": "Your prices", "host": null, "online": false, "credit": "what you paid, asked or typed in yourself. Not market prices", "can": every(false) }
            ])
        );
    }

    /// The parts, each with its name in an error and in what a source says of itself.
    const PARTS: [(Part, &str); 6] = [(Part::List, "list"), (Part::Worlds, "worlds"), (Part::History, "history"), (Part::Board, "board"), (Part::Drops, "drops"), (Part::Chests, "chests")];

    #[test]
    fn what_a_source_has_not_got_is_said_plainly() {
        // The one that asks nobody hasn't any of them, asked past the gate.
        let c = call(&yes, false);
        let said = [
            Yours.read_list(&ListAsk::default(), &[], &c).unwrap_err(),
            Yours.read_worlds(ITEM, &c).unwrap_err(),
            Yours.read_history(ITEM, 7, &c).unwrap_err(),
            Yours.read_board(&c).unwrap_err(),
            Yours.read_drops(None, &c).unwrap_err(),
        ];
        for (e, (part, code)) in said.iter().zip(PARTS) {
            assert_eq!((e.kind, e.code.as_deref()), ("lacks", Some(code)));
            assert_eq!(*e, lacks(part));
        }
        let none = json!({ "kind": "lacks", "message": "this source has no World Market board", "wait_s": null, "ref": null, "reference": null, "step": null, "route": null, "at_ms": null, "code": "board", "status": null, "link": null });
        assert_eq!(serde_json::to_value(&said[3]).unwrap(), none);
        assert!(Yours.held().is_none() && Yours.link(Part::List, 0).is_none());
        // Its setup is the page's as ever, off: the worlds to pick from among it.
        let setup = Yours.setup(false, Some(WORLD), None);
        assert!(!setup.enabled && setup.shown == Some(WORLD) && !setup.worlds.is_empty());
        // No page is linked for what isn't there; for everything else the source's own.
        let r = reader(&Arc::new(Fake::default()));
        assert_eq!(linked(lacks(Part::Board), &*r, Part::Board, 0).link, None);
        assert_eq!(linked(PriceError::new("off", "made up"), &*r, Part::Worlds, ITEM).link.as_deref(), Some(ITEM_PAGE));
        assert_eq!(linked(PriceError::new("off", "made up"), &Yours, Part::Worlds, ITEM).link, None);
    }

    #[test]
    fn why_not_is_told_in_order_the_switch_the_page_then_the_part() {
        // A made-up site that has one item on every world and nothing else.
        let less = SourceInfo { can: Can { worlds: true, ..YOURS.can }, ..a2tracker::INFO };
        let on = settings("a2-tracker", true);
        for (part, code) in PARTS {
            assert!(allowed(&on, &a2tracker::INFO, part, yes).is_ok(), "A2-Tracker has them all");
            let said = allowed(&on, &less, part, yes);
            if part == Part::Worlds {
                assert!(said.is_ok());
            } else {
                assert_eq!(said, Err(lacks(part)), "{code}");
            }
            assert_eq!(allowed(&on, &less, part, || false).unwrap_err().kind, "hidden", "hidden before lacks");
            assert_eq!(allowed(&settings("a2-tracker", false), &less, part, || panic!("not looked at when off")).unwrap_err().kind, "off");
            assert_eq!(allowed(&settings(NOBODY, true), &YOURS, part, yes), Err(lacks(part)));
            assert_eq!(allowed(&settings(NOBODY, false), &YOURS, part, yes).unwrap_err().kind, "off");
            // Another was picked since the command began: this one isn't asked.
            assert_eq!(allowed(&settings(NOBODY, true), &a2tracker::INFO, part, yes).unwrap_err().kind, "off");
        }
    }

    #[test]
    fn the_pick_is_kept_and_only_ever_a_source_there_is() {
        let dir = scratch("pick");
        let load = |json: &str| {
            std::fs::write(dir.join("settings.json"), json).unwrap();
            let s = Settings::load(&dir);
            assert_eq!(s.hide_after_s, 30, "the rest of the file is read all the same");
            s
        };
        let first = load(r#"{"hide_after_s":30}"#);
        assert_eq!((first.market_price_source.as_str(), may_ask(&first, "a2-tracker"), may_ask(&first, NOBODY)), ("a2-tracker", true, false));
        // The site links open on is another question.
        let links = load(r#"{"hide_after_s":30,"market_source":"questlog"}"#);
        assert_eq!((links.market_price_source.as_str(), links.market_source.as_str()), ("a2-tracker", "questlog"));
        // One this version doesn't know, or that isn't one at all: nobody is asked.
        for said in [r#""aion2.exchange""#, r#""""#, r#""A2-Tracker""#, "null", "7", r#"{"id":"a2-tracker"}"#, r#""yours""#] {
            let s = load(&format!(r#"{{"hide_after_s":30,"market_price_source":{said}}}"#));
            assert_eq!(s.market_price_source, NOBODY, "{said}");
            assert_eq!(picked(&s).id, NOBODY);
            assert!(!infos().iter().any(|i| may_ask(&s, i.id)), "{said}");
        }
        // Picked, saved, read back; the switch only when it's said.
        let mut s = load(r#"{"hide_after_s":30,"market_prices":false}"#);
        assert_eq!(pick(&mut s, NOBODY, None), Ok(Changed { source: true, switch: false }));
        assert!(!s.market_prices);
        assert_eq!(pick(&mut s, NOBODY, Some(true)), Ok(Changed { source: false, switch: true }));
        assert_eq!(pick(&mut s, "a2-tracker", Some(false)), Ok(Changed { source: true, switch: true }));
        assert_eq!(pick(&mut s, NOBODY, Some(true)), Ok(Changed { source: true, switch: true }));
        let before = (s.market_price_source.clone(), s.market_prices);
        assert_eq!(pick(&mut s, "made-up", Some(false)), Err("no such price source: made-up".into()));
        assert_eq!((s.market_price_source.clone(), s.market_prices), before, "refused, nothing changed");
        s.save(&dir);
        let back = Settings::load(&dir);
        assert_eq!((back.market_price_source.as_str(), back.market_prices, back.market_source), (NOBODY, true, s.market_source));
        std::fs::remove_dir_all(dir).ok();
    }

    /// Nobody but the switch, the reset and a setup taken in turns a source on or off, and
    /// they do it in one place; and no code but [`pick`] and the settings' own reading and
    /// default says which is picked.
    #[test]
    fn sources_are_turned_in_one_place_and_picked_only_by_the_player() {
        for file in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap() {
            let path = file.unwrap().path();
            let name = path.file_name().unwrap().to_str().unwrap().to_string();
            let text = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            let code = text.split("#[cfg(test)]\nmod tests").next().unwrap();
            let has = |what: &str| code.contains(what);
            assert!(!["prices_switched(handle,", "prices_switched(&handle,"].into_iter().any(has) || name == "prices.rs", "{name}");
            assert!(!has(".set_enabled(") || ["a2tracker.rs", "marketpins.rs"].contains(&name.as_str()), "{name}");
            assert!(!has("market_price_source = ") || name == "prices.rs", "{name} picks a source");
            // The widget and A2-Tracker's reader go by whether A2-Tracker may be asked, never by
            // the switch alone (that would turn it on again with another source picked).
            assert!(name != "prices.rs" || has("prices_switched(handle, app, may_ask(&now, a2tracker::INFO.id));"));
        }
    }
}
