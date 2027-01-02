//! The market window: the game's items looked up by name or ID, each opened on a market
//! site in your own browser, and your own trades at the trade broker (`trades.json`).
//!
//! Prices: other players' listings, searches and prices never come over the game's
//! connection (they ride the game's HTTPS connections, which a traffic reader can't see),
//! so the meter has none. The window shows those of the source you pick instead, only when
//! you ask, with their own switch (see [`crate::prices`]): A2-Tracker's, read under its
//! licence ([`crate::a2tracker`]), or yours alone ([`crate::ownprices`]); and it links to the
//! market sites. The page makes each address from the one table of sites
//! (`ui/marketdata.js`), and the app opens it in your browser when you click: only on those
//! sites, whose origins it reads from that same file. Nothing here asks any site for
//! anything: only a price source does.
//!
//! Favourites: the items you star (the settings' `market_favourites`: their IDs only, on
//! this computer, never in a shared setup), seen together in the [favourites] tab: with
//! prices on, one list asked for them all by ID when you open the tab (or page, sort,
//! refresh, pick a world there); off, the app's own data for them. A star asks nothing.
//!
//! Your trades: what the game sent about your own trades (see `meter_core::trades`), kept
//! per character: listings with their fee and market, sales, the Kina collected and its
//! market, purchases with the price paid. Only what the game's messages prove is kept (which
//! listing a collection is for, and the price, are worked out for the window as a guess,
//! never kept): a fee or price the meter couldn't read (Kina's count wasn't known yet)
//! stays unknown, never 0. A trade goes to the
//! character the meter knew you as when it came, else to you once this login shows it's
//! you (as the tickets do: [`crate::tickets::you`]); while that isn't sure, it shows for
//! this run as "not known whose", and goes to you (and is saved) when this same login
//! shows who you are. The game sends a trade once, so nothing else would bring it back.
//! One of no known login, or of another, stays this run's only. `trades.json` is yours
//! alone: it isn't in a shared setup.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use meter_core::trades::{market_of, sale_prices, Market, TradeEvent, TradeKind};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::gamedata::{GameData, MarketFind};
use crate::shell::{self, Page};
use crate::store::{read_json, write_atomic};
use crate::{lock, AppState};

/// Trades kept per character: the newest; older ones go.
pub const KEPT: usize = 2000;
/// Trades kept for this run while it isn't known whose they are.
const UNFILED_KEPT: usize = 200;
/// Items a search lists at most.
const FOUND: usize = 60;
/// Different names suggested at most while one is typed.
const SUGGESTED: usize = 12;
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

/// The pages the collection page credits for the skins' data (`ui/collection.js`'s `CREDITS`),
/// opened the same way: these two addresses, nothing else of theirs. They're no market sites.
const CREDIT_PAGES: [&str; 2] = ["https://metabot.gg/en/aion-2/skins", "https://aion2data.com/skins"];

/// Whether [`open_market_link`] opens `url`: a market site's page, or one that's credited.
fn opens(url: &str) -> bool {
    site_page(url) || CREDIT_PAGES.contains(&url)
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
    /// A listing: where it went; a collection: the market it paid out on; as the game sent
    /// it (see `meter_core::trades::market_of`). None in a listing v0.61.0 and before kept,
    /// and in a collection v0.61.1 and before kept.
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

    /// Every trade kept, each with its character: each character's, oldest first, then this
    /// run's that aren't known whose.
    pub fn every(&self) -> impl Iterator<Item = (Option<&str>, &Trade)> {
        let filed = self.file.characters.iter().flat_map(|(name, list)| list.iter().map(move |t| (Some(name.as_str()), t)));
        filed.chain(self.unfiled.iter().map(|t| (None, t)))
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

/// A sale's price worked out from its listing's fee and its collection's Kina
/// ([`sale_prices`]): the lowest and the highest whole price that give both (the same when
/// one does). A guess, as the fit it rests on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Price {
    lo: u64,
    hi: u64,
}

/// A collection's Kina fits the fee of this listing on its market, and of no other that
/// could be the one (see [`fit`]).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fits {
    id: String,
    item: Option<u32>,
    name: Option<String>,
    count: Option<u64>,
    listed_ms: u64,
    /// The listing's market: its share gave the fit.
    market: Market,
    /// When its sale came; none when no sale message came (it sold while the game or the
    /// meter wasn't on, as both of 2026-12-21's had).
    sold_ms: Option<u64>,
    price: Price,
}

/// A listing (or its sale) that a later collection's Kina was fitted to: a guess.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Collected {
    at_ms: u64,
    id: String,
    price: Price,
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
    /// the World Market); a collection: the market it paid out on. When the game said, and
    /// the value is one we know.
    market: Option<Market>,
    /// A collection: the one listing its Kina fits (a guess: no message links them).
    fits: Option<Fits>,
    /// A listing, or its sale here: the collection fitted to it, and the price (a guess).
    collected: Option<Collected>,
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

/// Each market's share, for a listing whose market isn't known: it could be on either
/// (the server's ID doesn't change the share).
const EITHER: [Market; 2] = [Market::Server { id: 0 }, Market::World];

/// Whether a listing could be the one a collection's Kina is for.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Could {
    /// No: made after the collection, seen to sell after it, on another market, or its fee
    /// fits no price that gives this Kina.
    Not,
    /// Yes, by its fee on its market ([`sale_prices`]), at this price.
    Fits(Price),
    /// Can't be checked, and could be: its fee wasn't read, or its market isn't known (kept
    /// by v0.61.0 or before, or a place we don't know) and its fee fits by either share.
    Unsure,
}

/// Whether listing `l` (its sale seen at `sold_ms`, if it was) could be the one collection
/// `c` (`kina` its Kina) paid out for. A listing can sell with no sale message (2026-12-21's
/// two did), so one not seen to sell could. The collection's market, when it says one, must
/// be the listing's; one whose place wasn't read (kept by v0.61.1 or before), or isn't a value
/// we know, is checked by the listing's own market's share: its Kina is a listing's on that
/// listing's market, whatever the collection says.
fn could_be(l: &Trade, sold_ms: Option<u64>, c: &Trade, kina: u64) -> Could {
    if l.at_ms > c.at_ms || sold_ms.is_some_and(|s| s > c.at_ms) {
        return Could::Not;
    }
    let on = c.place.and_then(market_of);
    let market = l.place.and_then(market_of);
    if on.is_some() && market.is_some() && on != market {
        return Could::Not;
    }
    let Some(fee) = l.kina else { return Could::Unsure };
    match market {
        Some(m) => sale_prices(fee, kina, m).map_or(Could::Not, |(lo, hi)| Could::Fits(Price { lo, hi })),
        None => {
            let shares = on.as_ref().map_or(&EITHER[..], std::slice::from_ref);
            if shares.iter().any(|m| sale_prices(fee, kina, *m).is_some()) {
                Could::Unsure
            } else {
                Could::Not
            }
        }
    }
}

/// The one listing of `mine` (a character's listings, oldest first, each with when its sale
/// came, if it did) that collection `c` (one of `collections`, each with its Kina) is
/// probably for, and the price: when its fee fits this collection's Kina on its market
/// ([`could_be`]), no other listing not yet `given` to an earlier collection fits, none the
/// meter can't check could be the one, and no other collection could be only that listing's
/// (of those not yet given): then one of the two would be another listing's, and which
/// can't be told. Another collection that could also be a different listing's doesn't stop
/// it (the same item listed again at the same price and collected again: the first
/// collection came before the second listing, so it is the first's). A collection whose
/// place is a value we don't know is fitted to nothing (its market's share isn't known).
fn fit(c: &Trade, kina: u64, mine: &[(&Trade, Option<u64>)], given: &HashSet<usize>, collections: &[(&Trade, u64)]) -> Option<(usize, Price)> {
    if c.place.is_some_and(|p| market_of(p).is_none()) {
        return None;
    }
    let mut found = None;
    for (i, &(l, sold_ms)) in mine.iter().enumerate() {
        if given.contains(&i) {
            continue;
        }
        match could_be(l, sold_ms, c, kina) {
            Could::Not => {}
            Could::Unsure => return None,
            Could::Fits(price) => {
                if found.is_some() {
                    return None;
                }
                found = Some((i, price));
            }
        }
    }
    let (i, price) = found?;
    let (l, sold_ms) = mine[i];
    // Whether `other` could be no listing (not yet given) but this one.
    let only_this = |other: &Trade, k: u64| mine.iter().enumerate().all(|(j, &(o, s))| j == i || given.contains(&j) || could_be(o, s, other, k) == Could::Not);
    let alone = collections.iter().all(|&(other, k)| std::ptr::eq(other, c) || !matches!(could_be(l, sold_ms, other, k), Could::Fits(_)) || !only_this(other, k));
    alone.then_some((i, price))
}

fn named(data: &GameData, item: Option<u32>) -> (Option<String>, Option<String>) {
    match item.and_then(|i| data.market_item(i)) {
        Some(f) => (Some(f.name), f.grade),
        None => (None, None),
    }
}

/// The window's view of the log: each character's trades the newest first, a sale with its
/// listing (from any character's), a listing with its sale, and a collection with the one
/// listing of this character's whose fee its Kina fits on its market ([`fit`]), sold or not
/// as far as the meter saw, the price that works out to, and the listing (and its sale)
/// with that collection. Collections are taken in time order, each listing given once, and
/// none is fitted after a sale whose listing isn't this character's (its fee isn't known,
/// so the Kina could be its). A listing the meter never saw could be the one too (made and
/// sold while it wasn't on): that is why it stays a guess.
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
            // This character's listings, oldest first, each with when its sale came (if it
            // did); and when the first sale whose listing isn't here came.
            let here: HashSet<&str> = list.iter().filter(|t| t.kind == TradeKind::Listed).map(|t| t.id.as_str()).collect();
            let mine: Vec<(&Trade, Option<u64>)> = list.iter().filter(|t| t.kind == TradeKind::Listed).map(|t| (t, sales.get(t.id.as_str()).map(|s| s.at_ms))).collect();
            let unchecked = list.iter().filter(|t| t.kind == TradeKind::Sold && !here.contains(t.id.as_str())).map(|t| t.at_ms).min();
            let collections: Vec<(&Trade, u64)> = list.iter().filter(|t| t.kind == TradeKind::Collected).filter_map(|t| Some((t, t.kina?))).collect();
            // Each collection's one fitting listing, oldest collection first, each listing
            // once; none from the first sale that can't be checked on.
            let mut given = HashSet::new();
            let mut fits: HashMap<usize, (&Trade, Option<u64>, Price)> = HashMap::new();
            let mut collected: HashMap<&str, Collected> = HashMap::new();
            for (k, c) in list.iter().enumerate().filter(|(_, t)| t.kind == TradeKind::Collected) {
                let Some(kina) = c.kina else { continue };
                if unchecked.is_some_and(|at| at <= c.at_ms) {
                    continue;
                }
                if let Some((i, price)) = fit(c, kina, &mine, &given, &collections) {
                    given.insert(i);
                    let (l, sold_ms) = mine[i];
                    fits.insert(k, (l, sold_ms, price));
                    collected.insert(l.id.as_str(), Collected { at_ms: c.at_ms, id: c.id.clone(), price });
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
                            TradeKind::Listed | TradeKind::Collected => t.place,
                            TradeKind::Sold => listing.and_then(|(_, l)| l.place),
                            TradeKind::Bought => None,
                        }
                        .and_then(market_of),
                        fits: fits.get(&k).and_then(|&(l, sold_ms, price)| {
                            let item = l.item.or_else(|| sales.get(l.id.as_str()).and_then(|s| s.item));
                            let count = l.count.or_else(|| sales.get(l.id.as_str()).and_then(|s| s.count));
                            let market = l.place.and_then(market_of)?;
                            Some(Fits { id: l.id.clone(), item, name: named(data, item).0, count, listed_ms: l.at_ms, market, sold_ms, price })
                        }),
                        collected: matches!(t.kind, TradeKind::Listed | TradeKind::Sold).then(|| collected.get(t.id.as_str()).cloned()).flatten(),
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
    /// Whose prices are picked (one of `price_sources`'s IDs), and the switch alone.
    price_source: &'static str,
    prices_on: bool,
    /// The sources there are to pick from, with what each can give.
    price_sources: Vec<crate::prices::SourceInfo>,
    /// The picked source's prices: whether it may be asked (the switch on, and it's one
    /// that is), the world they're for, the worlds to pick from.
    prices: crate::prices::PricesSetup,
    /// What holds back all asking of the picked source now (A2-Tracker: a 429's wait, a
    /// 403's refusal), if anything: known before anything is clicked.
    held: Option<crate::prices::PriceError>,
    /// The items starred (the [favourites] tab), in the order added; and how many may be.
    favourites: Vec<u32>,
    favourites_most: usize,
    /// The items pinned to the market pins widget (📌), in the order pinned; how many may
    /// be; and your price alerts (shown and checked on that widget).
    pins: Vec<u32>,
    pins_most: usize,
    alerts: Vec<crate::marketpins::PriceAlert>,
    /// The widget's settings, for the sound a met alert plays (its switch and its choice):
    /// [favourites] plays the same, once for a list read that meets an alert.
    pins_look: crate::marketpins::PinsLook,
    /// The alert sound's switch and volume (settings → alerts), which the overlay heeds for
    /// the widget and the window heeds for itself.
    sound: AlertSound,
}

/// The alert sound as the market window plays it: on or off (settings → alerts; off too while
/// the market pins widget is muted, as this is its sound), and how loud in percent: that
/// widget's share of the main volume.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct AlertSound {
    on: bool,
    volume: u16,
}

fn alert_sound(s: &crate::store::Settings) -> AlertSound {
    let widget = crate::marketpins::WIDGET;
    AlertSound { on: s.alert_sound && s.volume_of(widget) > 0, volume: crate::sounds::loudness(s, widget) }
}

#[tauri::command]
pub fn market_setup(app: State<'_, Arc<AppState>>) -> Setup {
    let your_server = crate::inspect::your_server(&app);
    let showing = app.shown.page_showing(Page::Market);
    let (source, from, may_ask, prices_on, picked, favourites, pins, alerts, pins_look, sound) = {
        let s = lock(&app.settings);
        let from = crate::prices::picked(&s);
        (s.market_source.clone(), from, crate::prices::may_ask(&s, from.id), s.market_prices, s.market_world, s.market_favourites.clone(), s.market_pins.clone(), s.market_alerts.clone(), s.market_pins_look.clone(), alert_sound(&s))
    };
    let server_name = your_server.and_then(|id| crate::inspect::servers().iter().find(|(s, _)| *s == id).map(|(_, n)| n.clone()));
    let asked = app.prices.by_id(from.id);
    let prices = asked.setup(may_ask, picked, your_server);
    let held = asked.held();
    let price_sources = crate::prices::infos();
    Setup { showing, your_server, server_name, source, price_source: from.id, prices_on, price_sources, prices, held, favourites, favourites_most: FAVOURITES_MOST, pins, pins_most: crate::marketpins::PINS_MOST, alerts, pins_look, sound }
}

/// Stars an item in the market window or takes its star off (kept in the settings, on this
/// computer only: not in a shared setup). Nothing is asked of anyone: the [favourites] tab
/// asks the picked source when it's next opened or its list asked for. Answers with the
/// favourites now, and tells the market window (`market-favourites`).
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
    let _ = handle.emit("market-favourites", &list);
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

/// Shows the market page.
#[tauri::command]
pub fn open_market(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Market, None, true)
}

/// Items by name or ID, from the app's own item data.
#[tauri::command]
pub fn market_search(app: State<'_, Arc<AppState>>, query: String) -> Vec<MarketFind> {
    let query: String = query.chars().take(QUERY_MOST).collect();
    lock(&app.data).find_market_items(&query, FOUND)
}

/// What to suggest while a name is typed, from the app's own item data: the best
/// [`SUGGESTED`] different names, each with all its items (see
/// [`GameData::suggest_market_items`]). Asks nothing of anyone.
#[tauri::command(async)]
pub fn market_suggest(app: State<'_, Arc<AppState>>, query: String) -> Vec<MarketFind> {
    let query: String = query.chars().take(QUERY_MOST).collect();
    lock(&app.data).suggest_market_items(&query, SUGGESTED)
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
/// sites' pages only, as the window made it from an item's ID and name and your server. Or one
/// of the two pages the collection page credits ([`CREDIT_PAGES`]).
#[tauri::command]
pub fn open_market_link(url: String) -> Result<(), String> {
    if !opens(&url) {
        return Err("that isn't a page the app opens".into());
    }
    crate::store::open_in_browser(&url)
}

/// Your trades, per character; None when nothing changed since `rev` and `you` (what the
/// window has), or when the page can't be seen.
#[tauri::command]
pub fn market_trades(app: State<'_, Arc<AppState>>, rev: Option<u64>, you: Option<String>) -> Option<TradesView> {
    if !app.shown.page_showing(Page::Market) {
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
    let _ = handle.emit("market-trades", ());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::a2tracker::{PriceError, Refusal};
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
    fn the_page_is_told_of_a_hold_as_it_starts() {
        let setup = |held| {
            let s = crate::store::Settings::default();
            let prices = crate::a2tracker::prices_setup(true, None, None);
            let all = Setup { showing: true, your_server: None, server_name: None, source: source_first(), price_source: "a2-tracker", prices_on: true, price_sources: crate::prices::infos(), prices, held, favourites: vec![], favourites_most: FAVOURITES_MOST, pins: vec![], pins_most: 0, alerts: vec![], pins_look: s.market_pins_look.clone(), sound: alert_sound(&s) };
            serde_json::to_value(all).unwrap()["held"].clone()
        };
        assert!(setup(None).is_null());
        let held = PriceError { wait_s: Some(110), reference: Some("0000-made-up".into()), refusal: Some(Box::new(Refusal { step: 2, route: Some("board"), at_ms: Some(1000) })), ..PriceError::new("refused", "made up") };
        let said = setup(Some(held));
        assert_eq!((said["kind"].as_str(), said["wait_s"].as_u64(), said["step"].as_u64(), said["reference"].as_str()), (Some("refused"), Some(110), Some(2), Some("0000-made-up")));
        assert_eq!((said["route"].as_str(), said["at_ms"].as_u64()), (Some("board"), Some(1000)));
    }

    #[test]
    fn the_page_is_told_whose_prices_and_whose_there_are_to_pick() {
        // By the names the page reads them by (what's in the list: `prices`' own test).
        let mut s = crate::store::Settings::default();
        s.market_price_source = crate::prices::NOBODY.into();
        let from = crate::prices::picked(&s);
        let prices = crate::a2tracker::prices_setup(crate::prices::may_ask(&s, from.id), Some(1301), None);
        let all = Setup { showing: true, your_server: None, server_name: None, source: source_first(), price_source: from.id, prices_on: s.market_prices, price_sources: crate::prices::infos(), prices, held: None, favourites: vec![], favourites_most: FAVOURITES_MOST, pins: vec![], pins_most: 0, alerts: vec![], pins_look: s.market_pins_look.clone(), sound: alert_sound(&s) };
        let v = serde_json::to_value(all).unwrap();
        // The switch is on, and nobody may be asked; the site links open on is another matter.
        assert_eq!((v["price_source"].as_str(), v["prices_on"].as_bool(), v["prices"]["enabled"].as_bool(), v["source"].as_str()), (Some("yours"), Some(true), Some(false), Some("a2-tracker")));
        assert_eq!(v["price_sources"], serde_json::to_value(crate::prices::infos()).unwrap());
        // The rest of the prices' setup as ever: the worlds, the orders, the days.
        assert_eq!((v["prices"]["world"].as_u64(), v["prices"]["worlds"].as_array().map(|w| !w.is_empty())), (Some(1301), Some(true)));
        assert_eq!(v["prices"]["sorts"], serde_json::json!(["name", "price", "listings", "observed", "grade", "level", "rarity", "type"]));
        assert_eq!((&v["prices"]["dirs"], &v["prices"]["priced"], &v["prices"]["days"]), (&serde_json::json!(["asc", "desc"]), &serde_json::json!(["current", "all"]), &serde_json::json!([1, 7, 30])));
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

    #[test]
    fn the_credited_pages_are_opened_and_nothing_else_of_theirs() {
        let page = include_str!("../ui/collection.js");
        for url in CREDIT_PAGES {
            assert!(opens(url) && !site_page(url), "{url}");
            assert!(page.contains(&format!("url: \"{url}\"")), "{url} is the page's");
            for other in [format!("{url}/1"), format!("{url}?x=1"), format!("{url}@example.com"), url.replace("https", "http")] {
                assert!(!opens(&other), "{other}");
            }
        }
        assert!(opens("https://a2-tracker.com/item/610511014"));
        for url in ["", "https://metabot.gg/", "https://aion2data.com/", "https://example.com/skins"] {
            assert!(!opens(url), "{url}");
        }
    }

    /// A folder of its own for each call: tests run side by side, and two that asked in the
    /// same millisecond were once given the same one (one read the other's trades).
    fn temp_dir(tag: &str) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let d = std::env::temp_dir().join(format!("glass-cannon-market-{tag}-{}-{}-{n}", std::process::id(), crate::hotkeys::now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn data(dir: &Path) -> GameData {
        let dir = dir.join("gamedata");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("skills.json"), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(
            dir.join("items.json"),
            r#"{ "items": { "610511014": { "name": "Wrathful Will", "grade": "Unique" }, "610511013": { "name": "Wrathful Mind", "grade": "Unique" }, "610610013": { "name": "Odyle" }, "610660026": { "name": "Diamond Gemstone" }, "610670044": { "name": "Calendula" } } }"#,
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

    /// A trade as the meter reads it now: a listing or a collection on the server's own
    /// market (12503, as every October one was).
    fn event(kind: TradeKind, s: u64, id: &str, item: Option<u32>, count: Option<u64>, kina: Option<u64>, owner: Option<&str>) -> TradeEvent {
        let place = matches!(kind, TradeKind::Listed | TradeKind::Collected).then_some(12_503);
        TradeEvent { kind, at_us: T0 + s * 1_000_000, id: id.into(), item, count, kina, owner: owner.map(str::to_string), place }
    }

    /// A listing with its place (the `0xe265`'s last u16) read.
    fn listing_at(s: u64, id: &str, fee: Option<u64>, place: u16) -> TradeEvent {
        TradeEvent { place: Some(place), ..event(TradeKind::Listed, s, id, Some(610511013), Some(2), fee, Some("Testtemplar")) }
    }

    /// A collection of `kina` at second `s` (its ID made from `s`), paid out at `place` (None:
    /// not read).
    fn collection_at(s: u64, kina: u64, place: Option<u16>) -> TradeEvent {
        TradeEvent { place, ..event(TradeKind::Collected, s, &collection_id(s), None, None, Some(kina), Some("Testtemplar")) }
    }

    fn collection_id(s: u64) -> String {
        format!("C0000000-0000-4000-8000-{s:012}")
    }

    /// Testtemplar's view of these trades.
    fn view_of(data: &GameData, events: &[TradeEvent]) -> TradesView {
        let mut log = TradeLog::load(&temp_dir("view"));
        log.add(events, None, None);
        fs::remove_dir_all(log.path.parent().unwrap()).ok();
        view(&log.file.characters, &[], Some("Testtemplar"), data, 1)
    }

    /// Each collection's guess, the newest first: the listing's ID and the price.
    fn guesses(v: &TradesView) -> Vec<Option<(String, u64, u64)>> {
        v.characters[0].rows.iter().filter(|r| r.kind == TradeKind::Collected).map(|r| r.fits.as_ref().map(|f| (f.id.clone(), f.price.lo, f.price.hi))).collect()
    }

    fn guess(id: &str, lo: u64, hi: u64) -> Option<(String, u64, u64)> {
        Some((id.to_string(), lo, hi))
    }

    fn row_of(v: &TradesView, id: &str, kind: TradeKind) -> TradeRow {
        v.characters[0].rows.iter().find(|r| r.id == id && r.kind == kind).cloned().unwrap()
    }

    #[test]
    fn a_collection_is_fitted_on_its_own_market_by_its_share() {
        let data = data(&temp_dir("markets"));
        let me = Some("Testtemplar");
        let world = "11111111-2222-4333-8444-555555555555";
        let odd = "11111111-2222-4333-8444-666666666666";
        let sold = |s, id| event(TradeKind::Sold, s, id, Some(610511013), Some(2), None, me);
        let server = Market::Server { id: 2503 };

        // On the server's own market (2503): 90 % of 4,200,000 (or 4,200,001) is 3,780,000,
        // and its fee 84,000. The market said on the listing, its sale and the collection; the
        // listing and its sale say the collection and the price.
        let v = view_of(&data, &[listing_at(0, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(12_503))]);
        assert_eq!(row_of(&v, MIND, TradeKind::Listed).market, Some(server));
        assert_eq!(row_of(&v, MIND, TradeKind::Sold).market, Some(server), "a sale: its listing's");
        let c = row_of(&v, &collection_id(20), TradeKind::Collected);
        assert_eq!(c.market, Some(server));
        assert_eq!(guesses(&v), [guess(MIND, 4_200_000, 4_200_001)]);
        let f = c.fits.unwrap();
        assert_eq!((f.market, f.sold_ms, f.name.as_deref()), (server, Some(T0 / 1000 + 10_000), Some("Wrathful Mind")));
        let back = Some(Collected { at_ms: T0 / 1000 + 20_000, id: collection_id(20), price: Price { lo: 4_200_000, hi: 4_200_001 } });
        assert_eq!((row_of(&v, MIND, TradeKind::Listed).collected, row_of(&v, MIND, TradeKind::Sold).collected), (back.clone(), back));

        // The same fee on the World Market pays 80 %: 3,780,000 doesn't fit it, 3,360,000 does
        // (4,200,000 or 4,200,001).
        let v = view_of(&data, &[listing_at(0, world, Some(84_000), 70), sold(10, world), collection_at(20, 3_780_000, Some(70))]);
        assert_eq!(row_of(&v, world, TradeKind::Listed).market, Some(Market::World));
        assert_eq!(guesses(&v), [None]);
        let v = view_of(&data, &[listing_at(0, world, Some(84_000), 70), sold(10, world), collection_at(20, 3_360_000, Some(70))]);
        assert_eq!(guesses(&v), [guess(world, 4_200_000, 4_200_001)]);
        // Never to a listing on the other market, though its Kina fits there.
        let v = view_of(&data, &[listing_at(0, world, Some(84_000), 70), sold(10, world), collection_at(20, 3_360_000, Some(12_503))]);
        assert_eq!(guesses(&v), [None]);
        let v = view_of(&data, &[listing_at(0, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(70))]);
        assert_eq!(guesses(&v), [None]);
        // One on each market at the same fee: each collection to its own market's.
        let both = [listing_at(0, MIND, Some(84_000), 12_503), listing_at(1, world, Some(84_000), 70), sold(10, MIND), sold(11, world)];
        let v = view_of(&data, &[&both[..], &[collection_at(20, 3_360_000, Some(70)), collection_at(21, 3_780_000, Some(12_503))]].concat());
        assert_eq!(guesses(&v), [guess(MIND, 4_200_000, 4_200_001), guess(world, 4_200_000, 4_200_001)], "the newest first");

        // A collection whose place isn't a value we know: no market said, and no guess.
        let v = view_of(&data, &[listing_at(0, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(3))]);
        assert_eq!((row_of(&v, &collection_id(20), TradeKind::Collected).market, guesses(&v)), (None, vec![None]));
        // A listing whose place we don't know, its fee fitting by either share: it could be
        // the one. One whose fee fits by neither can't.
        let v = view_of(&data, &[listing_at(0, odd, Some(84_000), 3), listing_at(1, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(12_503))]);
        assert_eq!((row_of(&v, odd, TradeKind::Listed).market, guesses(&v)), (None, vec![None]));
        let v = view_of(&data, &[listing_at(0, odd, Some(4_324), 3), listing_at(1, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(12_503))]);
        assert_eq!(guesses(&v), [guess(MIND, 4_200_000, 4_200_001)]);
        // A fee not read: on the collection's market it could be the one; on the other, not.
        let v = view_of(&data, &[listing_at(0, WILL, None, 12_503), listing_at(1, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(12_503))]);
        assert_eq!(guesses(&v), [None]);
        let v = view_of(&data, &[listing_at(0, WILL, None, 70), listing_at(1, MIND, Some(84_000), 12_503), sold(10, MIND), collection_at(20, 3_780_000, Some(12_503))]);
        assert_eq!(guesses(&v), [guess(MIND, 4_200_000, 4_200_001)]);
        // Made after the collection, or seen to sell after it: not the one.
        let v = view_of(&data, &[listing_at(0, MIND, Some(84_000), 12_503), collection_at(20, 3_780_000, Some(12_503)), sold(30, MIND), listing_at(40, WILL, Some(84_000), 12_503)]);
        assert_eq!(guesses(&v), [None]);
        fs::remove_dir_all(data.dir().parent().unwrap()).ok();
    }

    const CALENDULA: u32 = 610_670_044;
    /// Made-up listing IDs for the December trades: on server 2503's market, and on the World
    /// Market.
    const ON_SERVER: &str = "A0000000-0000-4000-8000-000000000001";
    const ON_WORLD: &str = "A0000000-0000-4000-8000-000000000002";
    /// A day after the listings, in s.
    const DAY: u64 = 86_400;

    /// One Calendula listed at second `s` for `fee` at `place`.
    fn calendula(s: u64, id: &str, fee: Option<u64>, place: Option<u16>) -> TradeEvent {
        TradeEvent { place, ..event(TradeKind::Listed, s, id, Some(CALENDULA), Some(1), fee, Some("Testtemplar")) }
    }

    /// The trades of 2026-12-20 and 21 as the meter reads them now (the IDs made up): one
    /// Calendula listed on server 2503's market at 3,990 (fee 79), one on the World Market
    /// 215 s later at 7,490 (fee 149); a day later both collected, the World Market's first
    /// (5,992), the server's 17 s after (3,591); no sale message for either.
    fn december() -> Vec<TradeEvent> {
        vec![
            calendula(100, ON_SERVER, Some(79), Some(12_503)),
            calendula(315, ON_WORLD, Some(149), Some(70)),
            collection_at(DAY, 5_992, Some(70)),
            collection_at(DAY + 17, 3_591, Some(12_503)),
        ]
    }

    #[test]
    fn the_december_trades_each_collection_fitted_to_its_own_listing_unsold_as_far_as_the_meter_saw() {
        let data = data(&temp_dir("december"));
        let v = view_of(&data, &december());
        let server = Market::Server { id: 2503 };
        // Each to its own listing, at the price worked back from its fee and Kina: the true
        // 3,990 and 7,490, with the one above and below each (rounding the share down, or up,
        // would give the same Kina: how the game rounds isn't shown).
        assert_eq!(guesses(&v), [guess(ON_SERVER, 3_989, 3_991), guess(ON_WORLD, 7_489, 7_491)]);
        let w = row_of(&v, &collection_id(DAY), TradeKind::Collected);
        assert_eq!(w.market, Some(Market::World));
        assert_eq!(
            w.fits,
            Some(Fits { id: ON_WORLD.into(), item: Some(CALENDULA), name: Some("Calendula".into()), count: Some(1), listed_ms: T0 / 1000 + 315_000, market: Market::World, sold_ms: None, price: Price { lo: 7_489, hi: 7_491 } })
        );
        let s = row_of(&v, &collection_id(DAY + 17), TradeKind::Collected);
        assert_eq!((s.market, s.fits.as_ref().map(|f| (f.market, f.sold_ms))), (Some(server), Some((server, None))));
        // The listings: no sale seen, the collection and its price.
        let l = row_of(&v, ON_SERVER, TradeKind::Listed);
        assert_eq!((l.sold_ms, l.market), (None, Some(server)));
        assert_eq!(l.collected, Some(Collected { at_ms: T0 / 1000 + (DAY + 17) * 1000, id: collection_id(DAY + 17), price: Price { lo: 3_989, hi: 3_991 } }));
        assert_eq!(row_of(&v, ON_WORLD, TradeKind::Listed).collected.map(|c| c.price), Some(Price { lo: 7_489, hi: 7_491 }));
        // The totals' Kina is the collections' own: the guess adds nothing to it.
        assert_eq!(v.characters[0].rows.iter().filter(|r| r.kind == TradeKind::Collected).filter_map(|r| r.kina).sum::<u64>(), 9_583);

        // Collected the other way round, or with a sale message seen before: the same.
        let mut swapped = december();
        swapped[2].place = Some(12_503);
        swapped[2].kina = Some(3_591);
        swapped[3].place = Some(70);
        swapped[3].kina = Some(5_992);
        assert_eq!(guesses(&view_of(&data, &swapped)), [guess(ON_WORLD, 7_489, 7_491), guess(ON_SERVER, 3_989, 3_991)]);
        let mut seen = december();
        seen.push(event(TradeKind::Sold, DAY - 600, ON_SERVER, Some(CALENDULA), Some(1), None, Some("Testtemplar")));
        let v = view_of(&data, &seen);
        assert_eq!(guesses(&v), [guess(ON_SERVER, 3_989, 3_991), guess(ON_WORLD, 7_489, 7_491)]);
        assert_eq!(row_of(&v, &collection_id(DAY + 17), TradeKind::Collected).fits.unwrap().sold_ms, Some(T0 / 1000 + (DAY - 600) * 1000));
        fs::remove_dir_all(data.dir().parent().unwrap()).ok();
    }

    #[test]
    fn no_guess_when_one_listing_fits_two_collections_two_fit_one_or_one_unread_came_first() {
        let data = data(&temp_dir("december-no"));
        let third = "A0000000-0000-4000-8000-000000000003";
        // One listing, two collections it fits (3,591 twice on the server's market): one of
        // them is another listing's, and which can't be told. The World Market's still fits.
        let mut events = december();
        events.push(collection_at(DAY + 30, 3_591, Some(12_503)));
        assert_eq!(guesses(&view_of(&data, &events)), [None, None, guess(ON_WORLD, 7_489, 7_491)]);
        // Two listings that fit one collection: another Calendula on the server's market at the
        // same fee.
        let mut events = december();
        events.push(calendula(400, third, Some(79), Some(12_503)));
        assert_eq!(guesses(&view_of(&data, &events)), [None, guess(ON_WORLD, 7_489, 7_491)]);
        // ...but one listed after the collection isn't offered.
        let mut events = december();
        events.push(calendula(DAY + 60, third, Some(79), Some(12_503)));
        assert_eq!(guesses(&view_of(&data, &events)), [guess(ON_SERVER, 3_989, 3_991), guess(ON_WORLD, 7_489, 7_491)]);
        // An unread listing before them on the server's market (its fee not read): no guess on
        // that market; the World Market's still fits.
        let mut events = december();
        events.insert(0, calendula(10, third, None, Some(12_503)));
        assert_eq!(guesses(&view_of(&data, &events)), [None, guess(ON_WORLD, 7_489, 7_491)]);
        // One whose place wasn't read either (as v0.61.0 kept it): no guess on either market.
        let mut events = december();
        events.insert(0, calendula(10, third, None, None));
        assert_eq!(guesses(&view_of(&data, &events)), [None, None]);
        // A sale of a listing the meter never saw, before them: none either.
        let mut events = december();
        events.push(event(TradeKind::Sold, 500, "B0000000-0000-4000-8000-000000000009", Some(CALENDULA), Some(1), None, Some("Testtemplar")));
        assert_eq!(guesses(&view_of(&data, &events)), [None, None]);
        // Two collections of the World Market's Kina: the same, neither is guessed.
        let mut events = december();
        events.push(collection_at(DAY + 60, 5_992, Some(70)));
        assert_eq!(guesses(&view_of(&data, &events)), [None, guess(ON_SERVER, 3_989, 3_991), None]);
        fs::remove_dir_all(data.dir().parent().unwrap()).ok();
    }

    #[test]
    fn the_same_item_listed_again_at_the_same_price_each_collection_to_its_own() {
        // On the server's market (the IDs made up): one Calendula listed at 3,990 (fee 79),
        // sold, collected (3,591); then listed again at the same price, sold, collected. The
        // first collection came before the second listing, so it is the first's, and the
        // second is the second's.
        let data = data(&temp_dir("relist"));
        let again = "A0000000-0000-4000-8000-000000000003";
        let sold = |s, id| event(TradeKind::Sold, s, id, Some(CALENDULA), Some(1), None, Some("Testtemplar"));
        let first = [calendula(0, ON_SERVER, Some(79), Some(12_503)), sold(100, ON_SERVER), collection_at(200, 3_591, Some(12_503))];
        let second = [calendula(300, again, Some(79), Some(12_503)), sold(400, again), collection_at(500, 3_591, Some(12_503))];
        let both = [&first[..], &second[..]].concat();
        assert_eq!(guesses(&view_of(&data, &both)), [guess(again, 3_989, 3_991), guess(ON_SERVER, 3_989, 3_991)], "the newest first");
        // With no sale message for either: the same.
        let unseen: Vec<TradeEvent> = both.iter().filter(|e| e.kind != TradeKind::Sold).cloned().collect();
        assert_eq!(guesses(&view_of(&data, &unseen)), [guess(again, 3_989, 3_991), guess(ON_SERVER, 3_989, 3_991)]);
        // The second listed but not collected yet: the first's guess, kept once it is.
        assert_eq!(guesses(&view_of(&data, &[&first[..], &second[..1]].concat())), [guess(ON_SERVER, 3_989, 3_991)]);
        // Both listed before either collection: either could be either's, so no guess.
        let early = [calendula(0, ON_SERVER, Some(79), Some(12_503)), calendula(50, again, Some(79), Some(12_503)), collection_at(200, 3_591, Some(12_503)), collection_at(500, 3_591, Some(12_503))];
        assert_eq!(guesses(&view_of(&data, &early)), [None, None]);
        fs::remove_dir_all(data.dir().parent().unwrap()).ok();
    }

    /// trades.json with these rows for Testtemplar, each `(kind, s, id, the rest of its JSON)`.
    fn old_log(dir: &Path, rows: &[(&str, u64, &str, &str)]) -> TradeLog {
        let rows: Vec<String> = rows.iter().map(|(kind, s, id, rest)| format!(r#"{{"kind":"{kind}","at_ms":{},"id":"{id}"{rest}}}"#, T0 / 1000 + s * 1000)).collect();
        fs::write(dir.join("trades.json"), format!(r#"{{"characters":{{"Testtemplar":[{}]}}}}"#, rows.join(","))).unwrap();
        TradeLog::load(dir)
    }

    #[test]
    fn a_log_kept_before_the_market_was_read_loads_and_is_never_guessed() {
        // trades.json as v0.61.0 wrote it: no place. It loads, but its listing could have
        // gone to either market (the log began in Season 2), and its fee fits this Kina by
        // the server's share, so no collection is fitted to it.
        let dir = temp_dir("old-log");
        let data = data(&dir);
        let log = old_log(
            &dir,
            &[
                ("listed", 0, MIND, r#","item":610511013,"count":2,"kina":84000"#),
                ("sold", 10, MIND, r#","item":610511013,"count":2,"kina":null"#),
                ("collected", 20, "C0000000-0000-4000-8000-000000000020", r#","item":null,"count":null,"kina":3780000"#),
            ],
        );
        let list = &log.file.characters["Testtemplar"];
        assert_eq!((list.len(), list[0].kina, list[0].place, list[2].place), (3, Some(84_000), None, None));
        let v = view(&log.file.characters, &[], Some("Testtemplar"), &data, 1);
        let rows = &v.characters[0].rows;
        assert!(rows.iter().all(|r| r.market.is_none()), "no market said");
        assert_eq!((rows[0].kind, rows[0].fits.is_some()), (TradeKind::Collected, false), "not guessed");
        assert_eq!((rows[1].kind, rows[1].listed_fee, rows[1].collected.is_some()), (TradeKind::Sold, Some(84_000), false), "the sale with its listing, as before");
        assert_eq!((rows[2].kind, rows[2].kina, rows[2].collected.is_some()), (TradeKind::Listed, Some(84_000), false), "its fee still shown");
        // Nor by the World Market's share (3,360,000 for that fee).
        let log = old_log(&dir, &[("listed", 0, MIND, r#","item":610511013,"count":2,"kina":84000"#), ("collected", 20, "C0000000-0000-4000-8000-000000000020", r#","kina":3360000"#)]);
        assert_eq!(guesses(&view(&log.file.characters, &[], Some("Testtemplar"), &data, 1)), [None]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_log_kept_by_v0_61_1_its_collections_without_a_market_is_fitted_by_each_listings_share() {
        // As v0.61.1 wrote it: listings with their place, collections without. A collection's
        // Kina is a listing's on that listing's market, so each listing is checked by its own
        // market's share: the December pair is fitted as when the collections say their market.
        let dir = temp_dir("v0611-log");
        let data = data(&dir);
        let c1 = collection_id(DAY);
        let c2 = collection_id(DAY + 17);
        let log = old_log(
            &dir,
            &[
                ("listed", 100, ON_SERVER, r#","item":610670044,"count":1,"kina":79,"place":12503"#),
                ("listed", 315, ON_WORLD, r#","item":610670044,"count":1,"kina":149,"place":70"#),
                ("collected", DAY, c1.as_str(), r#","item":null,"count":null,"kina":5992"#),
                ("collected", DAY + 17, c2.as_str(), r#","item":null,"count":null,"kina":3591"#),
            ],
        );
        let v = view(&log.file.characters, &[], Some("Testtemplar"), &data, 1);
        assert_eq!(guesses(&v), [guess(ON_SERVER, 3_989, 3_991), guess(ON_WORLD, 7_489, 7_491)]);
        assert_eq!((row_of(&v, &c1, TradeKind::Collected).market, row_of(&v, &c1, TradeKind::Collected).fits.map(|f| f.market)), (None, Some(Market::World)), "no market said for the collection; its listing's is");

        // Files with both: a v0.61.0 listing (no place) whose fee (79) fits 3,591 by the
        // server's share keeps that collection unguessed; 5,992 fits it by neither share
        // (79 is a price of 3,950 to 3,999), so the World Market's is still guessed. And the
        // new collections, with their place, the same.
        let log = old_log(
            &dir,
            &[
                ("listed", 10, "A0000000-0000-4000-8000-000000000003", r#","item":610670044,"count":1,"kina":79"#),
                ("listed", 100, ON_SERVER, r#","item":610670044,"count":1,"kina":79,"place":12503"#),
                ("listed", 315, ON_WORLD, r#","item":610670044,"count":1,"kina":149,"place":70"#),
                ("collected", DAY, c1.as_str(), r#","item":null,"count":null,"kina":5992"#),
                ("collected", DAY + 17, c2.as_str(), r#","item":null,"count":null,"kina":3591,"place":12503"#),
            ],
        );
        let v = view(&log.file.characters, &[], Some("Testtemplar"), &data, 1);
        assert_eq!(guesses(&v), [None, guess(ON_WORLD, 7_489, 7_491)]);
        assert_eq!(row_of(&v, &c2, TradeKind::Collected).market, Some(Market::Server { id: 2503 }));
        // Saved again as it is now: the collection's place kept, the old rows' none added.
        let mut log = log;
        log.add(&[collection_at(DAY + 99, 1, Some(70))], None, None);
        let back = TradeLog::load(&dir);
        let list = &back.file.characters["Testtemplar"];
        assert_eq!(list.iter().map(|t| t.place).collect::<Vec<_>>(), [None, Some(12_503), Some(70), None, Some(12_503), Some(70)]);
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
        // Without it, the guess; and one before such a sale keeps its guess, while the one
        // after it has none, though its Kina (665,998) fits a listing of its own (fee 14,799)
        // and fits it without that sale.
        assert_eq!(guesses(&[&listings[1..2], &[listings[3].clone(), collection(40)]].concat()), [Some(other.to_string())]);
        let late = event(TradeKind::Sold, 45, WILL, Some(610511014), Some(2), None, me);
        let own = "22222222-2222-4333-8444-555555555555";
        let its = event(TradeKind::Listed, 12, own, Some(610511014), Some(2), Some(14_799), me);
        let after = TradeEvent { kina: Some(665_998), ..collection(50) };
        let with = |sale: &[TradeEvent]| [&listings[1..2], &[its.clone(), listings[3].clone(), collection(40)], sale, std::slice::from_ref(&after)].concat();
        assert_eq!(guesses(&with(std::slice::from_ref(&late))), [None, Some(other.to_string())], "the newest first");
        assert_eq!(guesses(&with(&[])), [Some(own.to_string()), Some(other.to_string())]);
        // One after it of the same Kina: two collections fit that listing, so neither is
        // guessed (one of the two is another listing's).
        assert_eq!(guesses(&[&listings[1..2], &[listings[3].clone(), collection(40), late, collection(50)]].concat()), [None, None]);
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

    #[test]
    fn the_window_hears_the_alert_sound_as_set() {
        let mut s = crate::store::Settings::default();
        assert_eq!(alert_sound(&s), AlertSound { on: s.alert_sound, volume: 100 });
        s.alert_sound = false;
        s.sound_volume = 250;
        assert_eq!(alert_sound(&s), AlertSound { on: false, volume: 100 });
        s.alert_sound = true;
        s.sound_volume = 0;
        assert_eq!(alert_sound(&s), AlertSound { on: true, volume: 5 });
        // The window's setup carries it with the widget's own switch and choice.
        let json = serde_json::to_value(alert_sound(&s)).unwrap();
        assert_eq!(json, serde_json::json!({ "on": true, "volume": 5 }));
        let look = serde_json::to_value(&s.market_pins_look).unwrap();
        assert_eq!((look["sound"].as_bool(), look["sound_choice"].as_str()), (Some(false), Some("chime")));
        // As loud as that widget: its share of the main volume, to the nearest percent.
        s.sound_volume = 75;
        s.set_volume(crate::marketpins::WIDGET, 50).unwrap();
        assert_eq!(alert_sound(&s), AlertSound { on: true, volume: 38 });
        // Another widget's is nothing to it; muted, it's off.
        s.set_volume("vitals", 0).unwrap();
        assert_eq!(alert_sound(&s), AlertSound { on: true, volume: 38 });
        s.set_volume(crate::marketpins::WIDGET, 0).unwrap();
        assert_eq!(alert_sound(&s), AlertSound { on: false, volume: 0 });
    }
}
