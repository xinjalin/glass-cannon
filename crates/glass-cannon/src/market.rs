//! The market window: the game's items looked up by name or ID, each opened on a market
//! site in your own browser, and your own trades at the trade broker (`trades.json`).
//!
//! Prices: other players' listings, searches and prices never come over the game's
//! connection (they ride the game's HTTPS connections, which a traffic reader can't see),
//! so the meter has none. The window shows A2-Tracker's instead, read under its licence and
//! only when you ask, with their own switch (see [`crate::a2tracker`]); and it links to the
//! market sites. The page makes each address from the one table of sites
//! (`ui/marketdata.js`), and the app opens it in your browser when you click: only on those
//! sites, whose origins it reads from that same file. Nothing here asks any site for
//! anything: only `a2tracker` does.
//!
//! Favourites: the items you star (the settings' `market_favourites`: their IDs only, on
//! this computer, never in a shared setup), seen together in the [favourites] tab: with
//! prices on, one A2-Tracker list asked for them all by ID when you open the tab (or page,
//! sort, refresh, pick a world there); off, the app's own data for them. A star asks nothing.
//!
//! Your trades: what the game sent about your own trades (see `meter_core::trades`), kept
//! per character: listings with their fee and market, sales, the Kina collected, purchases with the
//! price paid. Only what the game's messages prove is kept: a fee or price the meter
//! couldn't read (Kina's count wasn't known yet) stays unknown, never 0. A trade goes to the
//! character the meter knew you as when it came, else to you once this login shows it's
//! you (as the tickets do: [`crate::tickets::you`]); while that isn't sure, it shows for
//! this run as "not known whose", and goes to you (and is saved) when this same login
//! shows who you are. The game sends a trade once, so nothing else would bring it back.
//! One of no known login, or of another, stays this run's only. `trades.json` is yours
//! alone: it isn't in a shared setup.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use meter_core::trades::{market_of, proceeds_fit, Market, TradeEvent, TradeKind};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::gamedata::{GameData, MarketFind};
use crate::store::{read_json, write_atomic};
use crate::{lock, AppState, MARKET};

/// The market window's smallest size (as `tauri.conf.json`'s): tall enough for a few
/// rows of each list under what's above and below it.
const MIN_MARKET: (f64, f64) = (420.0, 480.0);
/// Trades kept per character: the newest; older ones go.
pub const KEPT: usize = 2000;
/// Trades kept for this run while it isn't known whose they are.
const UNFILED_KEPT: usize = 200;
/// Items a search lists at most.
const FOUND: usize = 60;
/// The longest search asked for.
const QUERY_MOST: usize = 48;
/// The longest address opened (ours are far shorter).
const URL_MOST: usize = 600;
/// The page's table of the market sites: the one place each is written down.
const SITES_FILE: &str = include_str!("../ui/marketdata.js");
/// Items kept as favourites at most: as many as one of A2-Tracker's lists takes by ID.
pub const FAVOURITES_MOST: usize = 100;

/// The market sites as `ui/marketdata.js`'s table has them, in its order: (id, origin).
pub fn sites() -> &'static [(String, String)] {
    static SITES: OnceLock<Vec<(String, String)>> = OnceLock::new();
    SITES.get_or_init(|| sites_in(SITES_FILE))
}

/// Each site's `id: "…",` and `origin: "…",` lines in `MARKET_SITES = [ … ];`, paired.
fn sites_in(js: &str) -> Vec<(String, String)> {
    let Some(start) = js.find("const MARKET_SITES = [") else { return Vec::new() };
    let table = &js[start..];
    let table = &table[..table.find("\n];").unwrap_or(table.len())];
    let quoted = |line: &str, key: &str| line.trim().strip_prefix(key)?.strip_prefix(": \"")?.strip_suffix("\",").map(str::to_string);
    let mut found = Vec::new();
    let mut id = None;
    for line in table.lines() {
        if let Some(v) = quoted(line, "id") {
            id = Some(v);
        } else if let (Some(origin), Some(i)) = (quoted(line, "origin"), id.as_ref()) {
            found.push((i.clone(), origin));
            id = None;
        }
    }
    found
}

/// The site the window starts on: the table's first (A2-Tracker).
pub fn source_first() -> String {
    sites().first().map(|s| s.0.clone()).unwrap_or_default()
}

/// Whether `id` is one of the sites.
pub fn is_source(id: &str) -> bool {
    sites().iter().any(|s| s.0 == id)
}

/// Whether `url` is a page of one of the sites: its origin, then a path, in the characters
/// the page's addresses are made of (anything else is encoded there), and not too long.
pub(crate) fn site_page(url: &str) -> bool {
    url.len() <= URL_MOST
        && url.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~:/?=&%".contains(&b))
        && sites().iter().any(|(_, origin)| url.strip_prefix(origin.as_str()).is_some_and(|rest| rest.starts_with('/')))
}

// ---------------------------------------------------------------- your favourites

/// The favourites as kept: item IDs (never 0), each once (its first place), the first
/// [`FAVOURITES_MOST`].
pub fn favourites_clean(ids: Vec<u32>) -> Vec<u32> {
    let mut seen = HashSet::new();
    ids.into_iter().filter(|i| *i > 0 && seen.insert(*i)).take(FAVOURITES_MOST).collect()
}

/// Reads the favourites from the settings file leniently: an entry that isn't an item ID is
/// left out (a hand-edited file loses that entry, not every setting), then as
/// [`favourites_clean`] has them.
pub fn favourites_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<u32>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    let ids = v.as_array().map(|a| a.iter().filter_map(serde_json::Value::as_u64).filter_map(|i| u32::try_from(i).ok()).collect()).unwrap_or_default();
    Ok(favourites_clean(ids))
}

/// Stars an item or takes its star off: one starred again keeps its place; the newest go
/// last; none past [`FAVOURITES_MOST`]. Whether the list changed.
fn favourite(list: &mut Vec<u32>, item: u32, on: bool) -> Result<bool, String> {
    if item == 0 {
        return Err("that isn't an item ID".into());
    }
    let had = list.contains(&item);
    if on && !had {
        if list.len() >= FAVOURITES_MOST {
            return Err(format!("that's {FAVOURITES_MOST} favourites, the most kept: take one off first"));
        }
        list.push(item);
    } else if !on && had {
        list.retain(|i| *i != item);
    }
    Ok(on != had)
}

/// A favourite as the app's own item data has it, for the [favourites] tab with prices off.
/// One the data doesn't have is its ID alone (the window says "item <id>").
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FavouriteFind {
    item: u32,
    name: Option<String>,
    grade: Option<String>,
    kind: Option<String>,
    level: Option<u32>,
    slot: Option<String>,
}

fn favourite_finds(ids: &[u32], data: &GameData) -> Vec<FavouriteFind> {
    ids.iter()
        .map(|&item| match data.market_item(item) {
            Some(f) => FavouriteFind { item, name: Some(f.name), grade: f.grade, kind: Some(f.kind), level: f.level, slot: f.slot },
            None => FavouriteFind { item, name: None, grade: None, kind: None, level: None, slot: None },
        })
        .collect()
}

// ---------------------------------------------------------------- your trades

/// One of your trades, as kept: what the game's messages proved, nothing more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Trade {
    pub kind: TradeKind,
    /// When it came (ms since 1970).
    pub at_ms: u64,
    /// The ID the game gave it: a listing's (its sale has the same), a purchase's, a
    /// collection's own.
    pub id: String,
    #[serde(default)]
    pub item: Option<u32>,
    #[serde(default)]
    pub count: Option<u64>,
    /// The fee (listed), Kina collected, or price paid (bought); none for a sale.
    #[serde(default)]
    pub kina: Option<u64>,
    /// A listing: where it went, as the game sent it (see `meter_core::trades::market_of`);
    /// none in what v0.61.0 and before kept.
    #[serde(default)]
    pub place: Option<u16>,
    /// Not known whose: the login (your entity ID, the same till you log in again) it came
    /// in, when the meter had it. Never saved.
    #[serde(skip)]
    pub login: Option<u64>,
}

impl From<&TradeEvent> for Trade {
    fn from(e: &TradeEvent) -> Self {
        Self { kind: e.kind, at_ms: e.at_us / 1000, id: e.id.clone(), item: e.item, count: e.count, kina: e.kina, place: e.place, login: None }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct LogFile {
    /// Character name -> their trades, oldest first. By name alone, as `tickets.json`.
    #[serde(default)]
    characters: BTreeMap<String, Vec<Trade>>,
}

/// Your trades, per character (`trades.json`), and this run's that aren't known whose.
pub struct TradeLog {
    path: PathBuf,
    file: LogFile,
    unfiled: Vec<Trade>,
    /// Goes up with every change, so the window asks for the log only when it changed.
    rev: u64,
}

/// Adds a trade not in `list` yet (the same kind and ID: one the meter read twice, a
/// recording played again), in time order, keeping the newest `most`.
fn add_new(list: &mut Vec<Trade>, t: Trade, most: usize) -> bool {
    if list.iter().any(|x| x.kind == t.kind && x.id == t.id) {
        return false;
    }
    let late = list.last().is_some_and(|x| x.at_ms > t.at_ms);
    list.push(t);
    if late {
        list.sort_by_key(|x| x.at_ms);
    }
    if list.len() > most {
        list.drain(..list.len() - most);
    }
    true
}

impl TradeLog {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("trades.json");
        let file = read_json(&path).unwrap_or_default();
        Self { path, file, unfiled: Vec::new(), rev: 1 }
    }

    fn save(&self) {
        if let Ok(s) = serde_json::to_string(&self.file) {
            write_atomic(&self.path, s);
        }
    }

    /// Whether trades not known whose wait for their login to show who you are.
    pub fn waiting(&self) -> bool {
        self.unfiled.iter().any(|t| t.login.is_some())
    }

    /// Takes the meter's trades: each to the character the meter knew you as when it came,
    /// else to `you` (sure to be you: see [`crate::tickets::you`]), else for this run only,
    /// noting `login` (this login's entity ID). Once `you` is sure, this login's trades
    /// that came before go to you too.
    pub fn add(&mut self, events: &[TradeEvent], you: Option<&str>, login: Option<u64>) {
        let (mut filed, mut changed) = (false, false);
        for e in events {
            let t = Trade::from(e);
            match e.owner.as_deref().or(you) {
                Some(name) => filed |= add_new(self.file.characters.entry(name.to_string()).or_default(), t, KEPT),
                None => changed |= add_new(&mut self.unfiled, Trade { login, ..t }, UNFILED_KEPT),
            }
        }
        if let (Some(name), Some(id)) = (you, login) {
            if self.unfiled.iter().any(|t| t.login == Some(id)) {
                let (mine, rest): (Vec<Trade>, Vec<Trade>) = std::mem::take(&mut self.unfiled).into_iter().partition(|t| t.login == Some(id));
                self.unfiled = rest;
                let list = self.file.characters.entry(name.to_string()).or_default();
                for t in mine {
                    filed |= add_new(list, Trade { login: None, ..t }, KEPT);
                }
                changed = true;
            }
        }
        if filed {
            self.save();
        }
        if filed || changed {
            self.rev += 1;
        }
    }

    /// Forgets a character's trades (None: this run's not known whose).
    pub fn clear(&mut self, character: Option<&str>) {
        match character {
            Some(name) => {
                if self.file.characters.remove(name).is_some() {
                    self.save();
                }
            }
            None => self.unfiled.clear(),
        }
        self.rev += 1;
    }
}

/// A collection's Kina fits the fee of this sold listing, and of no other open one.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fits {
    id: String,
    item: Option<u32>,
    name: Option<String>,
    count: Option<u64>,
    listed_ms: u64,
}

/// A trade as the window shows it, with what other trades say about it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TradeRow {
    kind: TradeKind,
    at_ms: u64,
    id: String,
    item: Option<u32>,
    /// The item's name and grade, when the item data has it.
    name: Option<String>,
    grade: Option<String>,
    count: Option<u64>,
    kina: Option<u64>,
    /// A sale: when its listing was made and the fee it cost, when the listing was seen,
    /// and the character it was seen on, when that's another.
    listed_ms: Option<u64>,
    listed_fee: Option<u64>,
    listed_on: Option<String>,
    /// A listing: when it sold, when that was seen.
    sold_ms: Option<u64>,
    /// A listing, or a sale whose listing was seen: where it went (a server's own market or
    /// the World Market), when the game said and the value is one we know.
    market: Option<Market>,
    /// A collection: the one sold listing its Kina fits (a guess: no message links them).
    fits: Option<Fits>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CharacterTrades {
    /// None: this run's trades that aren't known whose.
    name: Option<String>,
    /// The newest first.
    rows: Vec<TradeRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TradesView {
    rev: u64,
    /// Who you are, when it's sure.
    you: Option<String>,
    /// You first, then by name; then this run's not known whose, if any.
    characters: Vec<CharacterTrades>,
    /// How many trades are kept per character.
    kept: usize,
}

/// Whether a listing's fee may be read by the 90 % rule ([`proceeds_fit`]), which rests on
/// sales on a server's own market only: one the game said went there. Not one on the World
/// Market (a 20 % tax by the game's screen, and none of its collections recorded), nor one
/// whose place isn't a value we know, nor one kept before its place was read (by v0.61.0 or
/// before: the log began with v0.60.0, in Season 2, and nothing in such a row says it
/// didn't go to the World Market).
fn on_server_market(t: &Trade) -> bool {
    matches!(t.place.and_then(market_of), Some(Market::Server { .. }))
}

fn named(data: &GameData, item: Option<u32>) -> (Option<String>, Option<String>) {
    match item.and_then(|i| data.market_item(i)) {
        Some(f) => (Some(f.name), f.grade),
        None => (None, None),
    }
}

/// The window's view of the log: each character's trades the newest first, a sale with its
/// listing (from any character's), a listing with its sale, and a collection with the one
/// sold listing whose fee its Kina fits ([`proceeds_fit`]), taken in time order, each
/// listing once, and only when exactly one fits and no sale the meter can't check came
/// before it (a listing of this character's whose fee wasn't read, or that isn't known to
/// be on a server's own market, or a sale whose listing isn't this character's): its Kina
/// could be that one's.
fn view(characters: &BTreeMap<String, Vec<Trade>>, unfiled: &[Trade], you: Option<&str>, data: &GameData, rev: u64) -> TradesView {
    let lists: Vec<(Option<&str>, &[Trade])> = characters
        .iter()
        .map(|(n, l)| (Some(n.as_str()), &l[..]))
        .chain((!unfiled.is_empty()).then_some((None, unfiled)))
        .collect();
    let mut listings: HashMap<&str, (Option<&str>, &Trade)> = HashMap::new();
    let mut sales: HashMap<&str, &Trade> = HashMap::new();
    for (who, list) in &lists {
        for t in list.iter() {
            match t.kind {
                TradeKind::Listed => {
                    listings.entry(t.id.as_str()).or_insert((*who, t));
                }
                TradeKind::Sold => {
                    sales.entry(t.id.as_str()).or_insert(t);
                }
                _ => {}
            }
        }
    }
    let mut out: Vec<CharacterTrades> = lists
        .iter()
        .map(|(who, list)| {
            // The sales a collection here could be for, as they sold: this character's
            // listings that sold, with the listing when its fee is known and the 90 % reading
            // holds for its market; and None for one the meter can't check (its fee not read,
            // a listing not known to be on a server's own market, or a sale whose listing
            // isn't here).
            let here: HashSet<&str> = list.iter().filter(|t| t.kind == TradeKind::Listed).map(|t| t.id.as_str()).collect();
            let mut sold: Vec<(u64, Option<&Trade>)> = list
                .iter()
                .filter_map(|t| match t.kind {
                    TradeKind::Listed => sales.get(t.id.as_str()).map(|s| (s.at_ms, t.kina.filter(|_| on_server_market(t)).map(|_| t))),
                    TradeKind::Sold if !here.contains(t.id.as_str()) => Some((t.at_ms, None)),
                    _ => None,
                })
                .collect();
            sold.sort_by_key(|s| s.0);
            // Each collection's one fitting listing, oldest collection first, each listing
            // once; none from the first sale that can't be checked on.
            let (mut next, mut open, mut unchecked) = (0, Vec::new(), false);
            let mut fits: HashMap<usize, &Trade> = HashMap::new();
            for (k, c) in list.iter().enumerate().filter(|(_, t)| t.kind == TradeKind::Collected) {
                while let Some(&(_, l)) = sold.get(next).filter(|s| s.0 <= c.at_ms) {
                    match l {
                        Some(l) => open.push(l),
                        None => unchecked = true,
                    }
                    next += 1;
                }
                let Some(kina) = c.kina else { continue };
                if unchecked {
                    continue;
                }
                let one = {
                    let mut fit = open.iter().enumerate().filter(|(_, l)| l.kina.is_some_and(|fee| proceeds_fit(fee, kina)));
                    match (fit.next(), fit.next()) {
                        (Some((i, _)), None) => Some(i),
                        _ => None,
                    }
                };
                if let Some(i) = one {
                    fits.insert(k, open.swap_remove(i));
                }
            }
            let mut rows: Vec<TradeRow> = list
                .iter()
                .enumerate()
                .map(|(k, t)| {
                    let sale = (t.kind == TradeKind::Listed).then(|| sales.get(t.id.as_str())).flatten();
                    let listing = (t.kind == TradeKind::Sold).then(|| listings.get(t.id.as_str())).flatten();
                    // A listing's item is its sale's, when only the sale said it.
                    let item = t.item.or_else(|| sale.and_then(|s| s.item));
                    let (name, grade) = named(data, item);
                    TradeRow {
                        kind: t.kind,
                        at_ms: t.at_ms,
                        id: t.id.clone(),
                        item,
                        name,
                        grade,
                        count: t.count.or_else(|| sale.and_then(|s| s.count)),
                        kina: t.kina,
                        listed_ms: listing.map(|(_, l)| l.at_ms),
                        listed_fee: listing.and_then(|(_, l)| l.kina),
                        listed_on: listing.and_then(|(on, _)| *on).filter(|on| Some(*on) != *who).map(str::to_string),
                        sold_ms: sale.map(|s| s.at_ms),
                        market: match t.kind {
                            TradeKind::Listed => t.place,
                            TradeKind::Sold => listing.and_then(|(_, l)| l.place),
                            _ => None,
                        }
                        .and_then(market_of),
                        fits: fits.get(&k).map(|l| {
                            let item = l.item.or_else(|| sales.get(l.id.as_str()).and_then(|s| s.item));
                            Fits { id: l.id.clone(), item, name: named(data, item).0, count: l.count, listed_ms: l.at_ms }
                        }),
                    }
                })
                .collect();
            rows.reverse();
            rows.sort_by(|a, b| b.at_ms.cmp(&a.at_ms));
            CharacterTrades { name: who.map(str::to_string), rows }
        })
        .collect();
    out.sort_by_key(|c| (c.name.is_none(), c.name.as_deref() != you, c.name.clone()));
    TradesView { rev, you: you.map(str::to_string), characters: out, kept: KEPT }
}

/// Called with the trades the meter read since its last snapshot, after its lock is let
/// go: each goes to its character (see [`TradeLog::add`]).
pub fn take(app: &AppState, events: Vec<TradeEvent>) {
    // Trades not known whose wait for this login to show who you are.
    let waiting = lock(&app.trades).waiting();
    if events.is_empty() && !waiting {
        return;
    }
    // Who you are and this login, asked before the log is locked (it locks the meter, then
    // the profile).
    let (you, login) = if waiting || events.iter().any(|e| e.owner.is_none()) { crate::tickets::you_and_login(app) } else { (None, None) };
    lock(&app.trades).add(&events, you.as_deref(), login);
}

// ---------------------------------------------------------------- the window's commands

/// What the window starts from.
#[derive(Serialize)]
pub struct Setup {
    /// The window is up (its page loads with the app, hidden).
    showing: bool,
    /// Your character's server, when the meter has seen it (now, or before), and its name.
    your_server: Option<u16>,
    server_name: Option<String>,
    /// The site chosen (one of `ui/marketdata.js`'s).
    source: String,
    /// A2-Tracker's prices: on or off, the world they're for, the worlds to pick from.
    prices: crate::a2tracker::PricesSetup,
    /// The items starred (the [favourites] tab), in the order added; and how many may be.
    favourites: Vec<u32>,
    favourites_most: usize,
    /// The items pinned to the market pins widget (📌), in the order pinned; how many may
    /// be; and your price alerts (shown and checked on that widget).
    pins: Vec<u32>,
    pins_most: usize,
    alerts: Vec<crate::marketpins::PriceAlert>,
}

#[tauri::command]
pub fn market_setup(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Setup {
    let your_server = crate::inspect::your_server(&app);
    // Asked of the window before the settings are locked, not while.
    let showing = handle.get_webview_window(MARKET).is_some_and(|w| crate::settings::showing(&w));
    let (source, prices_on, picked, favourites, pins, alerts) = {
        let s = lock(&app.settings);
        (s.market_source.clone(), s.market_prices, s.market_world, s.market_favourites.clone(), s.market_pins.clone(), s.market_alerts.clone())
    };
    let server_name = your_server.and_then(|id| crate::inspect::servers().iter().find(|(s, _)| *s == id).map(|(_, n)| n.clone()));
    let prices = crate::a2tracker::prices_setup(prices_on, picked, your_server);
    Setup { showing, your_server, server_name, source, prices, favourites, favourites_most: FAVOURITES_MOST, pins, pins_most: crate::marketpins::PINS_MOST, alerts }
}

/// Stars an item in the market window or takes its star off (kept in the settings, on this
/// computer only: not in a shared setup). Nothing is asked of anyone: the [favourites] tab
/// asks A2-Tracker when it's next opened or its list asked for. Answers with the favourites
/// now, and tells the market window (`market-favourites`).
#[tauri::command]
pub fn set_market_favourite(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, on: bool) -> Result<Vec<u32>, String> {
    let item = u32::try_from(item).map_err(|_| "that isn't an item ID".to_string())?;
    let list = {
        let mut s = lock(&app.settings);
        if favourite(&mut s.market_favourites, item, on)? {
            s.save(&app.config_dir);
        }
        s.market_favourites.clone()
    };
    let _ = handle.emit_to(MARKET, "market-favourites", &list);
    Ok(list)
}

/// The favourites as the app's own item data has them (the [favourites] tab with prices
/// off), in the order added. Asks nothing of anyone.
#[tauri::command]
pub fn market_favourite_items(app: State<'_, Arc<AppState>>) -> Vec<FavouriteFind> {
    let ids = lock(&app.settings).market_favourites.clone();
    let data = lock(&app.data);
    favourite_finds(&ids, &data)
}

/// Shows the market window, or hides it if it's showing (as the history).
#[tauri::command]
pub fn open_market(handle: AppHandle, app: State<'_, Arc<AppState>>) -> Result<(), String> {
    crate::settings::toggle_window(&handle, &app, MARKET, &app.market_placed, MIN_MARKET)?;
    let _ = handle.emit_to(MARKET, "market-shown", ());
    Ok(())
}

/// Items by name or ID, from the app's own item data.
#[tauri::command]
pub fn market_search(app: State<'_, Arc<AppState>>, query: String) -> Vec<MarketFind> {
    let query: String = query.chars().take(QUERY_MOST).collect();
    lock(&app.data).find_market_items(&query, FOUND)
}

/// An item's icon, where the app has one (gear's, a shop item's, else a material's,
/// consumable's or currency's from items.json); a few newer items have none.
#[tauri::command]
pub fn market_icon(app: State<'_, Arc<AppState>>, item: u32) -> Option<String> {
    let data = lock(&app.data);
    data.market_icon(item)
}

/// The site items open on (one of `ui/marketdata.js`'s), kept in the settings.
#[tauri::command]
pub fn set_market_source(handle: AppHandle, app: State<'_, Arc<AppState>>, source: String) -> Result<(), String> {
    if !is_source(&source) {
        return Err(format!("no such site: {source}"));
    }
    {
        let mut s = lock(&app.settings);
        s.market_source.clone_from(&source);
        s.save(&app.config_dir);
    }
    let _ = handle.emit("market-source", source);
    Ok(())
}

/// Opens a market site's page in your browser (never in a window of the app's): one of the
/// sites' pages only, as the window made it from an item's ID and name and your server.
#[tauri::command]
pub fn open_market_link(url: String) -> Result<(), String> {
    if !site_page(&url) {
        return Err("that isn't a market site's page".into());
    }
    std::process::Command::new("explorer").arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Your trades, per character; None when nothing changed since `rev` and `you` (what the
/// window has), or when the window isn't showing (hidden by Alt+F4, say, which its page
/// isn't told of).
#[tauri::command]
pub fn market_trades(handle: AppHandle, app: State<'_, Arc<AppState>>, rev: Option<u64>, you: Option<String>) -> Option<TradesView> {
    if !handle.get_webview_window(MARKET).is_some_and(|w| crate::settings::showing(&w)) {
        return None;
    }
    let me = crate::tickets::you(&app);
    let (now, characters, unfiled) = {
        let log = lock(&app.trades);
        if rev == Some(log.rev) && you == me {
            return None;
        }
        (log.rev, log.file.characters.clone(), log.unfiled.clone())
    };
    let data = lock(&app.data);
    Some(view(&characters, &unfiled, me.as_deref(), &data, now))
}

/// Forgets a character's trades (none named: this run's not known whose).
#[tauri::command]
pub fn clear_market_trades(handle: AppHandle, app: State<'_, Arc<AppState>>, character: Option<String>) {
    lock(&app.trades).clear(character.as_deref());
    let _ = handle.emit_to(MARKET, "market-trades", ());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn the_sites_are_the_pages_table() {
        let ids: Vec<&str> = sites().iter().map(|s| s.0.as_str()).collect();
        assert_eq!(ids, ["a2-tracker", "aion2.exchange", "questlog", "daevaos", "aion2.market"]);
        let origins: Vec<&str> = sites().iter().map(|s| s.1.as_str()).collect();
        assert_eq!(origins, ["https://a2-tracker.com", "https://aion2.exchange", "https://questlog.gg", "https://daevaos.com", "https://aion2.market"]);
        assert_eq!(source_first(), "a2-tracker");
        assert!(is_source("questlog") && !is_source("kisk") && !is_source(""));
        // Read the same from a table with CRLF line ends.
        assert_eq!(sites_in(&SITES_FILE.replace("\r\n", "\n").replace('\n', "\r\n")), sites());
        assert!(sites_in("const OTHER = [];").is_empty());
    }

    #[test]
    fn only_the_sites_pages_are_opened() {
        for url in [
            "https://a2-tracker.com/item/610511014",
            "https://a2-tracker.com/database",
            // The [kina], [world market] and [drops] tabs' pages.
            "https://a2-tracker.com/kina-pricing",
            "https://a2-tracker.com/world-market",
            "https://a2-tracker.com/market-deals",
            "https://aion2.exchange/items/610511014",
            "https://questlog.gg/aion-2/en/auction-house?server=1301",
            "https://daevaos.com/market?server=GLOBAL_EU%3A1301&q=Wrathful%20Will",
            "https://daevaos.com/market",
            "https://aion2.market/en/objetos/610511014/",
        ] {
            assert!(site_page(url), "{url}");
        }
        for url in [
            "",
            "http://a2-tracker.com/item/1",
            "https://a2-tracker.com",
            "https://a2-tracker.com.example.com/item/1",
            "https://a2-tracker.com@example.com/",
            "https://example.com/?https://a2-tracker.com/",
            "https://a2-tracker.com/item/1 /c calc",
            "https://a2-tracker.com/item/\"1\"",
            "https://a2-tracker.com/item/1,2",
            "https://a2-tracker.com/kina-pricing#x",
            "https://a2-tracker.com/world-market@example.com",
            "https://a2-tracker.com/market-deals#latest",
            "https://a2-tracker.com/market-deals\\..\\x",
            "https://a2-tracker.com./market-deals",
            "file:///C:/Windows",
        ] {
            assert!(!site_page(url), "{url}");
        }
        assert!(!site_page(&format!("https://a2-tracker.com/{}", "a".repeat(URL_MOST))));
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("glass-cannon-market-{tag}-{}-{}", std::process::id(), crate::hotkeys::now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn data(dir: &Path) -> GameData {
        let dir = dir.join("gamedata");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("skills.json"), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join("items.json"),
            r#"{ "items": { "610511014": { "name": "Wrathful Will", "grade": "Unique" }, "610511013": { "name": "Wrathful Mind", "grade": "Unique" }, "610610013": { "name": "Odyle" }, "610660026": { "name": "Diamond Gemstone" } } }"#,
        )
        .unwrap();
        GameData::load_for_tests(dir)
    }

    #[test]
    fn favourites_are_kept_once_each_in_the_order_added_up_to_the_most() {
        let mut list = Vec::new();
        assert_eq!(favourite(&mut list, 610511014, true), Ok(true));
        assert_eq!(favourite(&mut list, 100000001, true), Ok(true));
        assert_eq!(favourite(&mut list, 610511014, true), Ok(false), "starred again: it keeps its place");
        assert_eq!(list, [610511014, 100000001]);
        assert_eq!(favourite(&mut list, 610511014, false), Ok(true));
        assert_eq!(favourite(&mut list, 610511014, false), Ok(false));
        assert_eq!(list, [100000001]);
        assert!(favourite(&mut list, 0, true).is_err());
        // The most: one more is refused, saying so; one taken off makes room, at the end.
        let mut full: Vec<u32> = (1..=FAVOURITES_MOST as u32).collect();
        let said = favourite(&mut full, 999, true).unwrap_err();
        assert!(said.contains("100 favourites"), "{said}");
        assert_eq!(full.len(), FAVOURITES_MOST);
        assert_eq!(favourite(&mut full, 5, true), Ok(false), "one already in is no more");
        favourite(&mut full, 5, false).unwrap();
        assert_eq!(favourite(&mut full, 999, true), Ok(true));
        assert_eq!((full.len(), full.last()), (FAVOURITES_MOST, Some(&999)));
    }

    #[test]
    fn favourites_load_from_an_old_or_hand_edited_settings_file() {
        let dir = temp_dir("favourites");
        let load = |json: &str| {
            fs::write(dir.join("settings.json"), json).unwrap();
            crate::store::Settings::load(&dir)
        };
        // A file from before them: none, and the rest as it was.
        let s = load(r#"{"market_source":"questlog","market_world":1301,"market_prices":false,"hide_after_s":30}"#);
        assert!(s.market_favourites.is_empty());
        assert_eq!((s.market_source.as_str(), s.market_world, s.market_prices, s.hide_after_s), ("questlog", Some(1301), false, 30));
        // Hand-edited: what isn't an item ID is left out (not the whole file), each once.
        let s = load(r#"{"market_favourites":[610511014,"x",0,-5,4294967296,1.5,null,100000001,610511014],"hide_after_s":30}"#);
        assert_eq!(s.market_favourites, [610511014, 100000001]);
        assert_eq!(s.hide_after_s, 30);
        assert!(load(r#"{"market_favourites":"610511014","hide_after_s":30}"#).market_favourites.is_empty());
        // No more than the most: the first kept.
        let s = load(&format!(r#"{{"market_favourites":{}}}"#, serde_json::to_string(&(1..=150).collect::<Vec<u32>>()).unwrap()));
        assert_eq!(s.market_favourites, (1..=FAVOURITES_MOST as u32).collect::<Vec<_>>());
        // Saved and read back the same, in their order.
        s.save(&dir);
        assert_eq!(crate::store::Settings::load(&dir).market_favourites, s.market_favourites);
        assert_eq!(favourites_clean(vec![3, 0, 1, 3, 2]), [3, 1, 2]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn favourites_without_prices_are_the_apps_own_items() {
        let dir = temp_dir("finds");
        let data = data(&dir);
        let finds = favourite_finds(&[610511014, 123], &data);
        assert_eq!(finds[0], FavouriteFind { item: 610511014, name: Some("Wrathful Will".into()), grade: Some("Unique".into()), kind: Some("item".into()), level: None, slot: None });
        // One the app doesn't know: its ID alone.
        assert_eq!(finds[1], FavouriteFind { item: 123, name: None, grade: None, kind: None, level: None, slot: None });
        fs::remove_dir_all(dir).ok();
    }

    // Listing IDs, items, counts, fees and Kina as recorded (2026-10-24, connection 292).
    const WILL: &str = "2B59F7B2-7C5B-4728-9919-C59BA8FAF550";
    const MIND: &str = "434C2623-E4F0-486C-AB07-40E9B67F6596";
    const T0: u64 = 1_792_775_551_000_000;

    /// A trade as the meter reads it now: a listing on the server's own market (12503, as
    /// every October listing was).
    fn event(kind: TradeKind, s: u64, id: &str, item: Option<u32>, count: Option<u64>, kina: Option<u64>, owner: Option<&str>) -> TradeEvent {
        let place = (kind == TradeKind::Listed).then_some(12_503);
        TradeEvent { kind, at_us: T0 + s * 1_000_000, id: id.into(), item, count, kina, owner: owner.map(str::to_string), place }
    }

    /// A listing with its place (the `0xe265`'s last u16) read.
    fn listing_at(s: u64, id: &str, fee: Option<u64>, place: u16) -> TradeEvent {
        TradeEvent { place: Some(place), ..event(TradeKind::Listed, s, id, Some(610511013), Some(2), fee, Some("Testtemplar")) }
    }

    #[test]
    fn a_listing_says_its_market_and_the_world_markets_are_never_guessed() {
        let data = data(&temp_dir("world"));
        let me = Some("Testtemplar");
        let world = "11111111-2222-4333-8444-555555555555";
        let odd = "11111111-2222-4333-8444-666666666666";
        let collection = |s| event(TradeKind::Collected, s, &format!("C0000000-0000-4000-8000-{s:012}"), None, None, Some(3_780_000), me);
        let sold = |s, id| event(TradeKind::Sold, s, id, Some(610511013), Some(2), None, me);
        let view_of = |events: &[TradeEvent]| {
            let mut log = TradeLog::load(&temp_dir("world-log"));
            log.add(events, None, None);
            fs::remove_dir_all(log.path.parent().unwrap()).ok();
            view(&log.file.characters, &[], me, &data, 1)
        };
        let guesses = |v: &TradesView| v.characters[0].rows.iter().filter(|r| r.kind == TradeKind::Collected).map(|r| r.fits.as_ref().map(|f| f.id.clone())).collect::<Vec<_>>();

        // On the server's own market (2503): its market said, and its collection guessed.
        let v = view_of(&[listing_at(0, MIND, Some(84_000), 12_503), sold(10, MIND), collection(20)]);
        let row = |v: &TradesView, id: &str, kind| v.characters[0].rows.iter().find(|r| r.id == id && r.kind == kind).cloned().unwrap();
        assert_eq!(row(&v, MIND, TradeKind::Listed).market, Some(Market::Server { id: 2503 }));
        assert_eq!(row(&v, MIND, TradeKind::Sold).market, Some(Market::Server { id: 2503 }), "a sale: its listing's");
        assert_eq!(guesses(&v), [Some(MIND.to_string())]);

        // The same fee on the World Market: never offered, though its Kina would fit.
        let v = view_of(&[listing_at(0, world, Some(84_000), 70), sold(10, world), collection(20)]);
        assert_eq!(row(&v, world, TradeKind::Listed).market, Some(Market::World));
        assert_eq!(guesses(&v), [None]);
        // And once it has sold, nothing after is guessed: that Kina could be its. A
        // collection before it keeps its guess.
        let v = view_of(&[listing_at(0, MIND, Some(84_000), 12_503), sold(10, MIND), listing_at(1, world, Some(84_000), 70), sold(30, world), collection(40)]);
        assert_eq!(guesses(&v), [None]);
        let v = view_of(&[listing_at(0, MIND, Some(84_000), 12_503), sold(10, MIND), collection(20), listing_at(1, world, Some(84_000), 70), sold(30, world), collection(40)]);
        assert_eq!(guesses(&v), [None, Some(MIND.to_string())], "the newest first");
        // Unsold, it changes nothing.
        let v = view_of(&[listing_at(0, MIND, Some(84_000), 12_503), listing_at(1, world, Some(84_000), 70), sold(10, MIND), collection(20)]);
        assert_eq!(guesses(&v), [Some(MIND.to_string())]);
        // A place we don't know: no market said, and taken as the World Market's.
        let v = view_of(&[listing_at(0, odd, Some(84_000), 3), sold(10, odd), collection(20)]);
        assert_eq!((row(&v, odd, TradeKind::Listed).market, guesses(&v)), (None, vec![None]));
        fs::remove_dir_all(data.dir().parent().unwrap()).ok();
    }

    #[test]
    fn a_log_kept_before_the_market_was_read_loads_and_is_never_guessed() {
        // trades.json as v0.61.0 wrote it: no place. It loads, but its listing could have
        // gone to the World Market (the log began in Season 2), so no collection is fitted
        // to it.
        let dir = temp_dir("old-log");
        let data = data(&dir);
        let row = |kind: &str, s: u64, id: &str, rest: &str| format!(r#"{{"kind":"{kind}","at_ms":{},"id":"{id}"{rest}}}"#, T0 / 1000 + s * 1000);
        let rows = [
            row("listed", 0, MIND, r#","item":610511013,"count":2,"kina":84000"#),
            row("sold", 10, MIND, r#","item":610511013,"count":2,"kina":null"#),
            row("collected", 20, "C0000000-0000-4000-8000-000000000020", r#","item":null,"count":null,"kina":3780000"#),
        ];
        fs::write(dir.join("trades.json"), format!(r#"{{"characters":{{"Testtemplar":[{}]}}}}"#, rows.join(","))).unwrap();
        let log = TradeLog::load(&dir);
        let list = &log.file.characters["Testtemplar"];
        assert_eq!((list.len(), list[0].kina, list[0].place), (3, Some(84_000), None));
        let v = view(&log.file.characters, &[], Some("Testtemplar"), &data, 1);
        let rows = &v.characters[0].rows;
        assert!(rows.iter().all(|r| r.market.is_none()), "no market said");
        assert_eq!((rows[0].kind, rows[0].fits.is_some()), (TradeKind::Collected, false), "not guessed");
        assert_eq!((rows[1].kind, rows[1].listed_fee), (TradeKind::Sold, Some(84_000)), "the sale with its listing, as before");
        assert_eq!((rows[2].kind, rows[2].kina), (TradeKind::Listed, Some(84_000)), "its fee still shown");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn trades_are_kept_per_character_once_and_joined_across_runs() {
        let dir = temp_dir("log");
        let data = data(&dir);
        let me = Some("Testtemplar");
        // A first run: two listings with their fees, then the app closed.
        let mut log = TradeLog::load(&dir);
        log.add(
            &[
                event(TradeKind::Listed, 0, WILL, Some(610511014), Some(2), Some(14_799), me),
                event(TradeKind::Listed, 10, MIND, Some(610511013), Some(2), Some(84_000), me),
            ],
            None,
            None,
        );
        // The next run: the sales, the Kina collected (no owner from the meter: to you, as
        // sure), a sale of a listing never seen, and a purchase whose price wasn't known.
        let mut log = TradeLog::load(&dir);
        let rev = log.rev;
        log.add(
            &[
                event(TradeKind::Sold, 100, WILL, Some(610511014), Some(2), None, me),
                event(TradeKind::Sold, 200, MIND, Some(610511013), Some(2), None, me),
                event(TradeKind::Collected, 300, "F1790F07-DFCF-4D2A-A824-D1BA7868ED4B", None, None, Some(3_780_000), None),
                event(TradeKind::Collected, 301, "31B66E54-52FB-4040-AB42-6DC64FB0265E", None, None, Some(665_998), None),
                event(TradeKind::Collected, 302, "41FF776B-6DFE-47EB-947D-F9E8D0A8952F", None, None, None, None),
                event(TradeKind::Sold, 350, "DAD60D2A-EE6F-4A35-AA43-86AEB7A66B24", Some(610660026), Some(307), None, me),
                event(TradeKind::Bought, 400, "B0000000-0000-4000-8000-000000000001", Some(610610013), Some(178), None, me),
            ],
            Some("Testtemplar"),
            None,
        );
        assert!(log.rev > rev);
        // The same again (a recording played twice): nothing new.
        let rev = log.rev;
        log.add(&[event(TradeKind::Sold, 100, WILL, Some(610511014), Some(2), None, me)], None, None);
        assert_eq!(log.rev, rev);
        // Nobody sure: this run only, never saved.
        log.add(&[event(TradeKind::Bought, 500, "B0000000-0000-4000-8000-000000000002", Some(610610013), Some(5), Some(9_000), None)], None, None);
        assert_eq!(log.unfiled.len(), 1);

        let saved = TradeLog::load(&dir);
        assert!(saved.unfiled.is_empty());
        let list = &saved.file.characters["Testtemplar"];
        assert_eq!(list.len(), 9);
        let v = view(&saved.file.characters, &log.unfiled, Some("Testtemplar"), &data, 7);
        // Yours, then this run's not known whose.
        assert_eq!(v.characters.iter().map(|c| c.name.as_deref()).collect::<Vec<_>>(), [Some("Testtemplar"), None]);
        assert_eq!(v.characters[1].rows[0].kina, Some(9_000));
        let rows = &v.characters[0].rows;
        assert_eq!(rows.iter().map(|r| r.at_ms).collect::<Vec<_>>(), (0..9).rev().map(|k| list[k].at_ms).collect::<Vec<_>>(), "the newest first");
        let row = |id: &str, kind| rows.iter().find(|r| r.id == id && r.kind == kind).unwrap();
        // A listing with its sale; a sale with its listing (from the run before).
        let will = row(WILL, TradeKind::Listed);
        assert_eq!((will.name.as_deref(), will.grade.as_deref(), will.kina, will.sold_ms), (Some("Wrathful Will"), Some("Unique"), Some(14_799), Some(T0 / 1000 + 100_000)));
        let sold = row(MIND, TradeKind::Sold);
        assert_eq!((sold.listed_ms, sold.listed_fee, sold.listed_on.as_deref(), sold.kina), (Some(T0 / 1000 + 10_000), Some(84_000), None, None));
        // A sale whose listing wasn't seen: what the sale says, nothing more.
        let gems = row("DAD60D2A-EE6F-4A35-AA43-86AEB7A66B24", TradeKind::Sold);
        assert_eq!((gems.name.as_deref(), gems.count, gems.listed_ms, gems.listed_fee), (Some("Diamond Gemstone"), Some(307), None, None));
        // Each collection's Kina fits one sold listing's fee; one whose Kina wasn't read, none.
        let fits = |id: &str| row(id, TradeKind::Collected).fits.as_ref().map(|f| f.id.clone());
        assert_eq!(fits("F1790F07-DFCF-4D2A-A824-D1BA7868ED4B").as_deref(), Some(MIND));
        assert_eq!(fits("31B66E54-52FB-4040-AB42-6DC64FB0265E").as_deref(), Some(WILL));
        assert_eq!(fits("41FF776B-6DFE-47EB-947D-F9E8D0A8952F"), None);
        assert_eq!(row("F1790F07-DFCF-4D2A-A824-D1BA7868ED4B", TradeKind::Collected).fits.as_ref().unwrap().name.as_deref(), Some("Wrathful Mind"));
        // A price not known stays unknown.
        assert_eq!(row("B0000000-0000-4000-8000-000000000001", TradeKind::Bought).kina, None);
        // This run's not known whose: after yours.
        let v = view(&saved.file.characters, &log.unfiled, None, &data, 8);
        assert_eq!(v.characters.iter().map(|c| c.name.clone()).collect::<Vec<_>>(), [Some("Testtemplar".to_string()), None]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_collection_two_listings_fit_is_left_unpaired() {
        let dir = temp_dir("guess");
        let data = data(&dir);
        let me = Some("Testtemplar");
        let other = "11111111-2222-4333-8444-555555555555";
        let mut log = TradeLog::load(&dir);
        log.add(
            &[
                event(TradeKind::Listed, 0, MIND, Some(610511013), Some(2), Some(84_000), me),
                event(TradeKind::Listed, 1, other, Some(610511013), Some(2), Some(84_000), me),
                event(TradeKind::Sold, 5, MIND, Some(610511013), Some(2), None, me),
                event(TradeKind::Sold, 6, other, Some(610511013), Some(2), None, me),
                event(TradeKind::Collected, 9, "F1790F07-DFCF-4D2A-A824-D1BA7868ED4B", None, None, Some(3_780_000), me),
            ],
            None,
            None,
        );
        let v = view(&log.file.characters, &[], Some("Testtemplar"), &data, 1);
        assert!(v.characters[0].rows.iter().all(|r| r.fits.is_none()));
        // One unsold yet: the other fits alone.
        let mut log = TradeLog::load(&temp_dir("guess-2"));
        log.add(
            &[
                event(TradeKind::Listed, 0, MIND, Some(610511013), Some(2), Some(84_000), me),
                event(TradeKind::Listed, 1, other, Some(610511013), Some(2), Some(84_000), me),
                event(TradeKind::Sold, 5, MIND, Some(610511013), Some(2), None, me),
                event(TradeKind::Collected, 9, "F1790F07-DFCF-4D2A-A824-D1BA7868ED4B", None, None, Some(3_780_000), me),
                event(TradeKind::Sold, 20, other, Some(610511013), Some(2), None, me),
            ],
            None,
            None,
        );
        let v = view(&log.file.characters, &[], Some("Testtemplar"), &data, 1);
        let c = v.characters[0].rows.iter().find(|r| r.kind == TradeKind::Collected).unwrap();
        assert_eq!(c.fits.as_ref().map(|f| f.id.as_str()), Some(MIND));
        fs::remove_dir_all(dir).ok();
        fs::remove_dir_all(log.path.parent().unwrap()).ok();
    }

    #[test]
    fn a_sale_seen_on_another_character_names_where_it_was_listed() {
        let dir = temp_dir("other");
        let data = data(&dir);
        let mut log = TradeLog::load(&dir);
        log.add(&[event(TradeKind::Listed, 0, WILL, Some(610511014), Some(2), Some(14_799), Some("Testtemplar"))], None, None);
        log.add(&[event(TradeKind::Sold, 60, WILL, Some(610511014), Some(2), None, Some("Testranger"))], None, None);
        let v = view(&log.file.characters, &[], Some("Testranger"), &data, 1);
        assert_eq!(v.characters.iter().map(|c| c.name.as_deref()).collect::<Vec<_>>(), [Some("Testranger"), Some("Testtemplar")], "you first");
        let sold = &v.characters[0].rows[0];
        assert_eq!((sold.listed_on.as_deref(), sold.listed_fee), (Some("Testtemplar"), Some(14_799)));
        assert_eq!(v.characters[1].rows[0].sold_ms, Some(T0 / 1000 + 60_000));
        // Cleared: that character's trades only.
        log.clear(Some("Testranger"));
        assert_eq!(TradeLog::load(&dir).file.characters.keys().collect::<Vec<_>>(), ["Testtemplar"]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn no_guess_after_a_sale_the_meter_cant_check() {
        let data = data(&temp_dir("unchecked"));
        let me = Some("Testtemplar");
        let other = "11111111-2222-4333-8444-555555555555";
        let collection = |s| event(TradeKind::Collected, s, &format!("C0000000-0000-4000-8000-{s:012}"), None, None, Some(3_780_000), me);
        let guesses = |events: &[TradeEvent]| {
            let mut log = TradeLog::load(&temp_dir("unchecked-log"));
            log.add(events, None, None);
            fs::remove_dir_all(log.path.parent().unwrap()).ok();
            let v = view(&log.file.characters, &[], me, &data, 1);
            v.characters[0].rows.iter().filter(|r| r.kind == TradeKind::Collected).map(|r| r.fits.as_ref().map(|f| f.id.clone())).collect::<Vec<_>>()
        };
        // The same listing twice, the first's fee not read (Kina wasn't known yet): the
        // Kina fits the second's fee, but could be the first's.
        let listings = [
            event(TradeKind::Listed, 0, MIND, Some(610511013), Some(2), None, me),
            event(TradeKind::Listed, 10, other, Some(610511013), Some(2), Some(84_000), me),
            event(TradeKind::Sold, 20, MIND, Some(610511013), Some(2), None, me),
            event(TradeKind::Sold, 30, other, Some(610511013), Some(2), None, me),
        ];
        assert_eq!(guesses(&[&listings[..], &[collection(40)]].concat()), [None]);
        // A sale of a listing made while the meter was closed: the same.
        let unseen = event(TradeKind::Sold, 5, WILL, Some(610511014), Some(2), None, me);
        assert_eq!(guesses(&[&listings[1..2], &[unseen.clone(), listings[3].clone(), collection(40)]].concat()), [None]);
        // Without it, the guess; and one before such a sale keeps its guess.
        assert_eq!(guesses(&[&listings[1..2], &[listings[3].clone(), collection(40)]].concat()), [Some(other.to_string())]);
        let late = event(TradeKind::Sold, 45, WILL, Some(610511014), Some(2), None, me);
        assert_eq!(guesses(&[&listings[1..2], &[listings[3].clone(), collection(40), late, collection(50)]].concat()), [None, Some(other.to_string())], "the newest first");
        fs::remove_dir_all(data.dir().parent().unwrap()).ok();
    }

    #[test]
    fn trades_before_you_were_sure_go_to_you_once_this_login_shows_it() {
        let dir = temp_dir("login");
        let mut log = TradeLog::load(&dir);
        // The app started at the broker: whose these are isn't sure yet.
        log.add(&[event(TradeKind::Sold, 0, WILL, Some(610511014), Some(2), None, None)], None, Some(7));
        log.add(&[event(TradeKind::Collected, 5, "31B66E54-52FB-4040-AB42-6DC64FB0265E", None, None, Some(665_998), None)], None, Some(7));
        // One with no login known, and one of another login: never filed.
        log.add(&[event(TradeKind::Bought, 6, "B0000000-0000-4000-8000-000000000001", None, None, Some(9_000), None)], None, None);
        log.add(&[event(TradeKind::Bought, 7, "B0000000-0000-4000-8000-000000000002", None, None, Some(9_000), None)], None, Some(8));
        assert!(log.waiting() && TradeLog::load(&dir).file.characters.is_empty());
        // The name known a minute later (a zone change), with no new trade: this login's go
        // to you, and are saved.
        let rev = log.rev;
        log.add(&[], Some("Testtemplar"), Some(7));
        assert!(log.rev > rev);
        let saved = TradeLog::load(&dir);
        let ids: Vec<&str> = saved.file.characters["Testtemplar"].iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, [WILL, "31B66E54-52FB-4040-AB42-6DC64FB0265E"]);
        assert!(saved.file.characters["Testtemplar"].iter().all(|t| t.login.is_none()));
        assert_eq!(log.unfiled.iter().map(|t| t.login).collect::<Vec<_>>(), [None, Some(8)]);
        // Nothing more of this login waits.
        let rev = log.rev;
        log.add(&[], Some("Testtemplar"), Some(7));
        assert_eq!(log.rev, rev);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_log_keeps_the_newest_in_time_order() {
        let mut list = Vec::new();
        let t = |at_ms: u64, id: &str| Trade { kind: TradeKind::Bought, at_ms, id: id.into(), item: None, count: None, kina: None, place: None, login: None };
        assert!(add_new(&mut list, t(5, "a"), 3));
        assert!(add_new(&mut list, t(9, "b"), 3));
        assert!(add_new(&mut list, t(7, "c"), 3), "late: in its place");
        assert!(!add_new(&mut list, t(7, "c"), 3));
        assert!(add_new(&mut list, t(11, "d"), 3));
        assert_eq!(list.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["c", "b", "d"]);
        // A sale and its listing share an ID: both kept.
        let mut list = vec![Trade { kind: TradeKind::Listed, ..t(1, "x") }];
        assert!(add_new(&mut list, Trade { kind: TradeKind::Sold, ..t(2, "x") }, 3));
    }
}
