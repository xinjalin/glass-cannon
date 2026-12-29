//! "Your prices": what the player knows of an item's price without asking anybody. Three
//! kinds, never added together, never averaged, and never called a market price:
//! - *paid*: a purchase at the trade broker whose Kina the meter read. The total is exact;
//!   the price each is it over the count, rounded when it doesn't divide (and it says so);
//! - *asked*: a listing whose fee the meter read, worked back from it: the fee is 2 % of the
//!   price rounded down, so the price is one of 50 ([`price_from_fee`]). A range, resting on
//!   the twelve listings seen so far, and for more than one item on the fee being of the
//!   whole price (only one-item listings showed it). Not for a Kina chest: its price isn't in
//!   Kina, as its fee is, so nothing can be worked back;
//! - *typed*: a price the player typed in, with the day and the market they say.
//!
//! Paid and asked are worked out from the trade log each time ([`TradeLog::every`]) and
//! written nowhere else. The typed ones are kept in `own-prices.json` in the settings
//! folder: the player's own, in no shared setup and no export. So nothing of it is lost
//! quietly: the file is read again before each change (another copy of the app may have
//! saved it since), and one with something in it this version doesn't keep (a later
//! version's) is kept whole as `own-prices.json.bak` before it's written over.
//!
//! Nothing a price source gave may get into that file (A2-Tracker's licence bars its data
//! from the disk, and no other site's belongs there either). So an entry has no field for a
//! name, nor for where a figure came from ([`Typed`]); one is only ever made in
//! [`Book::set`], from what [`set_market_own_price`] was called with, which the page fills
//! from the form's boxes alone; and nothing here takes a source's types or asks a source
//! (from `a2tracker` come only the server list, the reading of a day, and which items are
//! Kina chests). A test holds this file to that.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use meter_core::trades::{market_of, price_from_fee, Market, TradeKind};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, State};

use crate::a2tracker::{chest_kinah, epoch_ms, is_world};
use crate::gamedata::MarketFind;
use crate::market::{Trade, TradeLog};
use crate::store::{read_json, with_suffix, write_atomic};
use crate::{lock, AppState};

const FILE: &str = "own-prices.json";
/// Prices typed in at most, for one item and in all.
const TYPED_MOST: usize = 50;
const ALL_MOST: usize = 2000;
/// Purchases and listings an item's view has at most, each (the newest).
const TRADES_MOST: usize = 50;
/// Items asked about by ID at most, and lines given when none are named.
const ITEMS_MOST: usize = 100;
const LINES_MOST: usize = 200;
/// The largest whole number a page's JavaScript holds exactly: a record past it is left out.
const MAX_SAFE: u64 = (1 << 53) - 1;
const DAY_MS: u64 = 86_400_000;
/// The first day a price can have been seen on: 2025-01-01, before the game was out.
const FIRST_DAY_MS: u64 = 1_735_689_600_000;
/// Told to every page with the item's ID when a typed price was added, changed or removed.
const EVENT: &str = "market-own-prices";

const NOT_AN_ITEM: &str = "that isn't an item ID";
const NOT_A_PRICE: &str = "a price is a whole number, 1 or more";
const NOT_A_MARKET: &str = "that isn't a market the app knows";
const NOT_A_DAY: &str = "that isn't a day it could have been seen on";
const ITEM_FULL: &str = "that's 50 prices typed in for this item, the most kept: remove one first";
const ALL_FULL: &str = "that's 2,000 prices typed in, the most kept: remove one first";
const GONE: &str = "that price isn't there any more";
const NOT_SAVED: &str = "couldn't save it: the settings folder can't be written";

// ---------------------------------------------------------------- from your trades

/// The lowest and the highest whole price it can be.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Range {
    lo: u64,
    hi: u64,
}

/// A purchase of yours.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Paid {
    at_ms: u64,
    /// None: not known whose.
    character: Option<String>,
    count: Option<u64>,
    /// What you paid, exactly.
    total: u64,
    /// That over the count, a half rounded up; none when the count wasn't read.
    each: Option<u64>,
    each_exact: bool,
}

/// A listing of yours, its price worked back from its fee.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Asked {
    at_ms: u64,
    character: Option<String>,
    count: Option<u64>,
    /// Where it was listed; none when that wasn't read or isn't a place we know.
    market: Option<Market>,
    fee: u64,
    total: Range,
    /// For one: none when the count wasn't read, or no whole price each fits.
    each: Option<Range>,
    /// When its sale's message came, if one did.
    sold_ms: Option<u64>,
}

/// An item's purchases and listings, the newest first, and how many more had no Kina read.
#[derive(Debug, Clone, Default, PartialEq)]
struct Figures {
    paid: Vec<Paid>,
    paid_unread: usize,
    asked: Vec<Asked>,
    asked_unread: usize,
}

/// The price each, a half rounded up, and whether it divides. None for a count of 0.
fn each_of(total: u64, count: u64) -> Option<(u64, bool)> {
    let over = total.checked_rem(count)?;
    Some((total / count + u64::from(over >= count - over && over > 0), over == 0))
}

/// The whole prices each that give a whole price in `total`; none when none does.
fn each_range(total: Range, count: u64) -> Option<Range> {
    let hi = total.hi.checked_div(count)?;
    let lo = total.lo.div_ceil(count);
    (lo <= hi).then_some(Range { lo, hi })
}

/// A purchase whose Kina was read; none past what a page holds exactly.
fn paid(who: Option<&str>, t: &Trade) -> Option<Paid> {
    let total = t.kina.filter(|k| *k <= MAX_SAFE)?;
    let count = t.count.filter(|c| *c > 0);
    if count.is_some_and(|c| c > MAX_SAFE) {
        return None;
    }
    let each = count.and_then(|c| each_of(total, c));
    Some(Paid { at_ms: t.at_ms, character: who.map(str::to_string), count, total, each: each.map(|e| e.0), each_exact: each.is_some_and(|e| e.1) })
}

/// A listing whose fee was read, with its own sale if one was seen (which may say the count
/// the listing lacks); none past what a page holds exactly.
fn asked(who: Option<&str>, t: &Trade, sale: Option<&Trade>) -> Option<Asked> {
    let fee = t.kina?;
    let (lo, hi) = price_from_fee(fee);
    if hi > MAX_SAFE {
        return None;
    }
    let total = Range { lo: lo.max(1), hi };
    let count = t.count.or_else(|| sale.and_then(|s| s.count)).filter(|c| *c > 0);
    if count.is_some_and(|c| c > MAX_SAFE) {
        return None;
    }
    Some(Asked {
        at_ms: t.at_ms,
        character: who.map(str::to_string),
        count,
        market: t.place.and_then(market_of),
        fee,
        total,
        each: count.and_then(|c| each_range(total, c)),
        sold_ms: sale.map(|s| s.at_ms),
    })
}

/// The figures of every item `want`ed, from all the trades (each with its character).
fn figures(trades: &[(Option<&str>, &Trade)], want: impl Fn(u32) -> bool) -> HashMap<u32, Figures> {
    let mut sales: HashMap<&str, &Trade> = HashMap::new();
    for (_, t) in trades.iter().filter(|(_, t)| t.kind == TradeKind::Sold) {
        sales.entry(t.id.as_str()).or_insert(t);
    }
    let mut out: HashMap<u32, Figures> = HashMap::new();
    for (who, t) in trades {
        match t.kind {
            TradeKind::Bought => {
                let Some(item) = t.item.filter(|i| want(*i)) else { continue };
                let f = out.entry(item).or_default();
                f.paid.extend(paid(*who, t));
                f.paid_unread += usize::from(t.kina.is_none());
            }
            TradeKind::Listed => {
                let sale = sales.get(t.id.as_str()).copied();
                let Some(item) = t.item.or_else(|| sale.and_then(|s| s.item)).filter(|i| want(*i)) else { continue };
                let f = out.entry(item).or_default();
                if t.kina.is_none() || chest_kinah(item).is_some() {
                    f.asked_unread += 1;
                } else {
                    f.asked.extend(asked(*who, t, sale));
                }
            }
            TradeKind::Sold | TradeKind::Collected => {}
        }
    }
    for f in out.values_mut() {
        // (The log is oldest first: of two at one moment the later one kept is the newer.)
        f.paid.reverse();
        f.paid.sort_by_key(|p| std::cmp::Reverse(p.at_ms));
        f.asked.reverse();
        f.asked.sort_by_key(|a| std::cmp::Reverse(a.at_ms));
    }
    out
}

/// [`figures`] from the log as it is now.
fn from_log(trades: &Mutex<TradeLog>, want: impl Fn(u32) -> bool) -> HashMap<u32, Figures> {
    let log = lock(trades);
    let all: Vec<_> = log.every().collect();
    figures(&all, want)
}

// ---------------------------------------------------------------- typed by you

/// A price typed in by the player, as `own-prices.json` keeps it: these fields and no more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Typed {
    id: u64,
    item: u32,
    /// The price for one, in the item's own currency.
    each: u64,
    /// Where it was seen, if they said.
    market: Option<Market>,
    /// The day it was seen on, "YYYY-MM-DD", the player's own.
    day: String,
    /// When it was typed in or last changed (Unix ms).
    written_ms: u64,
}

/// The file as it's read: each entry by itself, so that one that can't be is left out alone.
/// Anything but an object with a list in it isn't this file (and is set aside, not taken for
/// one with nothing in it and written over).
#[derive(Deserialize)]
#[serde(try_from = "Map<String, Value>")]
struct FileRead {
    prices: Vec<Value>,
    /// There's more in it than the list (a later version's).
    more: bool,
}

impl TryFrom<Map<String, Value>> for FileRead {
    type Error = &'static str;

    fn try_from(mut file: Map<String, Value>) -> Result<Self, Self::Error> {
        let prices = match file.remove("prices") {
            Some(Value::Array(prices)) => prices,
            None => Vec::new(),
            Some(_) => return Err("no list of prices"),
        };
        Ok(Self { prices, more: !file.is_empty() })
    }
}

#[derive(Serialize)]
struct FileWritten<'a> {
    prices: &'a [Typed],
}

/// A typed price as the page has it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TypedRow {
    id: u64,
    each: u64,
    market: Option<Market>,
    day: String,
    /// Noon UTC of its day: for ordering only, it isn't when it was seen.
    seen_ms: u64,
    written_ms: u64,
}

impl Typed {
    fn row(&self) -> TypedRow {
        TypedRow { id: self.id, each: self.each, market: self.market, day: self.day.clone(), seen_ms: day_start(&self.day).unwrap_or(0) + DAY_MS / 2, written_ms: self.written_ms }
    }

    /// An entry of the file, if it can be one. (Not refused for a day still to come, or a
    /// server this version doesn't know: a clock put back, or a server list that changed,
    /// mustn't lose what the player typed.)
    fn read(v: Value) -> Option<Self> {
        let t: Self = serde_json::from_value(v).ok()?;
        let fits = (1..=u64::from(u32::MAX)).contains(&t.id) && t.item > 0 && price_ok(t.each) && t.written_ms <= MAX_SAFE && day_start(&t.day).is_some();
        fits.then_some(t)
    }
}

fn price_ok(n: u64) -> bool {
    (1..=MAX_SAFE).contains(&n)
}

/// When a day begins (UTC, Unix ms), if it's a real one ("YYYY-MM-DD") from 2025 on.
fn day_start(day: &str) -> Option<u64> {
    (day.len() == 10).then(|| epoch_ms(&format!("{day}T00:00:00Z"))).flatten().filter(|ms| *ms >= FIRST_DAY_MS)
}

/// Whether a price typed in now can have been seen that day: up to tomorrow in UTC, as the
/// player's own day can be ahead of it.
fn day_ok(day: &str, now_ms: u64) -> bool {
    day_start(day).is_some_and(|start| start <= (now_ms / DAY_MS + 1) * DAY_MS)
}

/// A market the player can name: the World Market, or a server the app knows.
fn market_ok(market: Option<Market>) -> bool {
    match market {
        Some(Market::Server { id }) => is_world(id),
        Some(Market::World) | None => true,
    }
}

/// The prices typed in.
#[derive(Debug, Default)]
struct Book {
    prices: Vec<Typed>,
    /// The highest ID given out this run or found in the file: none is given twice.
    last: u64,
    /// The file is there but couldn't be read (nor set aside): it isn't written over.
    unread: bool,
    /// The file was there, and read.
    found: bool,
    /// It has something this version doesn't keep (an entry left out, a later version's
    /// field): it's kept beside, whole, before it's written over.
    more: bool,
}

impl Book {
    fn read(path: &Path) -> Self {
        let file = read_json::<FileRead>(path);
        // (One that isn't what it should be was set aside, so it's no longer there.)
        let unread = file.is_none() && path.try_exists().unwrap_or(true);
        let mut book = Self { unread, found: file.is_some(), more: file.as_ref().is_some_and(|f| f.more), ..Self::default() };
        for v in file.map(|f| f.prices).unwrap_or_default() {
            let read = Typed::read(v.clone()).filter(|t| book.prices.len() < ALL_MOST && book.of(t.item).count() < TYPED_MOST && book.prices.iter().all(|x| x.id != t.id));
            book.more |= read.as_ref().and_then(|t| serde_json::to_value(t).ok()) != Some(v);
            if let Some(t) = read {
                book.last = book.last.max(t.id);
                book.prices.push(t);
            }
        }
        book
    }

    /// The file read again before a change: another copy of the app may have saved it since,
    /// and its prices mustn't be written over. One that's gone, or was damaged and is now set
    /// aside, takes nothing from what's here.
    fn read_again(&mut self, path: &Path) {
        let now = Self::read(path);
        (self.unread, self.more) = (now.unread, now.more);
        if now.found {
            *self = Self { last: self.last.max(now.last), ..now };
        }
    }

    fn of(&self, item: u32) -> impl Iterator<Item = &Typed> {
        self.prices.iter().filter(move |t| t.item == item)
    }

    /// Adds a price (`id` none) or changes that one, which must be this item's. An error
    /// changes nothing. (A market or a day the one changed has already may stay, though it'd be
    /// refused if typed in now: see [`Typed::read`].)
    fn set(&mut self, id: Option<u64>, item: u32, each: u64, market: Option<Market>, day: &str, now_ms: u64) -> Result<(), &'static str> {
        if item == 0 {
            return Err(NOT_AN_ITEM);
        }
        if !price_ok(each) {
            return Err(NOT_A_PRICE);
        }
        let had = id.and_then(|id| self.of(item).find(|t| t.id == id));
        if !market_ok(market) && had.is_none_or(|t| t.market != market) {
            return Err(NOT_A_MARKET);
        }
        if !day_ok(day, now_ms) && had.is_none_or(|t| t.day != day) {
            return Err(NOT_A_DAY);
        }
        let typed = |id| Typed { id, item, each, market, day: day.to_string(), written_ms: now_ms };
        if let Some(id) = id {
            let there = self.prices.iter_mut().find(|t| t.id == id && t.item == item).ok_or(GONE)?;
            *there = typed(id);
            return Ok(());
        }
        if self.of(item).count() >= TYPED_MOST {
            return Err(ITEM_FULL);
        }
        if self.prices.len() >= ALL_MOST {
            return Err(ALL_FULL);
        }
        self.last += 1;
        self.prices.push(typed(self.last));
        Ok(())
    }

    /// Removes a price; the item it was for.
    fn remove(&mut self, id: u64) -> Result<u32, &'static str> {
        let at = self.prices.iter().position(|t| t.id == id).ok_or(GONE)?;
        Ok(self.prices.remove(at).item)
    }

    /// An item's, the newest day first, then the newest written.
    fn rows(&self, item: u32) -> Vec<TypedRow> {
        let mut list: Vec<&Typed> = self.of(item).collect();
        list.sort_by(|a, b| b.order().cmp(&a.order()));
        list.into_iter().map(Typed::row).collect()
    }

    /// The newest of each item `want`ed.
    fn newest(&self, want: impl Fn(u32) -> bool) -> HashMap<u32, TypedRow> {
        let mut out: HashMap<u32, &Typed> = HashMap::new();
        for t in self.prices.iter().filter(|t| want(t.item)) {
            let kept = out.entry(t.item).or_insert(t);
            if t.order() > kept.order() {
                *kept = t;
            }
        }
        out.into_iter().map(|(item, t)| (item, t.row())).collect()
    }
}

impl Typed {
    /// The greater, the newer.
    fn order(&self) -> (&str, u64, u64) {
        (&self.day, self.written_ms, self.id)
    }
}

/// The book and its file. Nothing is read as the app starts: only when it's first wanted.
pub struct Own {
    path: PathBuf,
    book: OnceLock<Mutex<Book>>,
}

impl Own {
    pub fn new(dir: &Path) -> Self {
        Self { path: dir.join(FILE), book: OnceLock::new() }
    }

    fn book(&self) -> &Mutex<Book> {
        self.book.get_or_init(|| Mutex::new(Book::read(&self.path)))
    }

    /// Makes a change and saves it, both or neither: the file is read back, and if it isn't
    /// what was written the change is undone. (Saved under the book's own lock, which only
    /// these commands take, off the main thread, so that two changes can't be saved in the
    /// wrong order.)
    fn change<T>(&self, change: impl FnOnce(&mut Book) -> Result<T, &'static str>) -> Result<T, String> {
        let mut book = lock(self.book());
        // (Also when it couldn't be read: another program may have held it only then.)
        book.read_again(&self.path);
        if book.unread {
            return Err(NOT_SAVED.into());
        }
        let before = book.prices.clone();
        let said = change(&mut book)?;
        let kept_whole = !book.more || std::fs::copy(&self.path, with_suffix(&self.path, "bak")).is_ok();
        if !kept_whole || !self.save(&book.prices) {
            book.prices = before;
            return Err(NOT_SAVED.into());
        }
        Ok(said)
    }

    fn save(&self, prices: &[Typed]) -> bool {
        let Ok(bytes) = serde_json::to_vec_pretty(&FileWritten { prices }) else { return false };
        write_atomic(&self.path, &bytes);
        std::fs::read(&self.path).is_ok_and(|back| back == bytes)
    }
}

// ---------------------------------------------------------------- what the page is given

/// All that's yours for one item.
#[derive(Debug, Serialize)]
pub struct OwnItem {
    item: u32,
    /// The item in the app's own data; none when it hasn't it.
    known: Option<MarketFind>,
    /// A Kina chest: the Kina in it.
    chest_kinah: Option<u64>,
    /// The newest [`TRADES_MOST`] of each, how many there are, and how many more have no
    /// Kina read (a Kina chest's listings among them: see the note at the top).
    paid: Vec<Paid>,
    paid_count: usize,
    paid_unread: usize,
    asked: Vec<Asked>,
    asked_count: usize,
    asked_unread: usize,
    typed: Vec<TypedRow>,
    typed_most: usize,
}

fn item_view(item: u32, known: Option<MarketFind>, mut f: Figures, typed: Vec<TypedRow>) -> OwnItem {
    let (paid_count, asked_count) = (f.paid.len(), f.asked.len());
    f.paid.truncate(TRADES_MOST);
    f.asked.truncate(TRADES_MOST);
    OwnItem { item, known, chest_kinah: chest_kinah(item), paid: f.paid, paid_count, paid_unread: f.paid_unread, asked: f.asked, asked_count, asked_unread: f.asked_unread, typed, typed_most: TYPED_MOST }
}

/// An item's newest figure of each kind, for its row in a list.
#[derive(Debug, PartialEq, Serialize)]
pub struct OwnLine {
    item: u32,
    /// As the app's own data has it; none when it hasn't it.
    name: Option<String>,
    grade: Option<String>,
    kind: Option<String>,
    level: Option<u32>,
    slot: Option<String>,
    paid: Option<Paid>,
    asked: Option<Asked>,
    typed: Option<TypedRow>,
    last_ms: u64,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct OwnLines {
    lines: Vec<OwnLine>,
    /// How many there are, given or not.
    total: usize,
}

/// A line for each item with a figure: `items`, in their order, or (none named) all of them,
/// the newest first, the first [`LINES_MOST`]. Without the items' names yet.
fn lines(items: Option<&[u32]>, mut figures: HashMap<u32, Figures>, mut typed: HashMap<u32, TypedRow>) -> OwnLines {
    let every: BTreeSet<u32> = figures.keys().chain(typed.keys()).copied().collect();
    // (An item named twice has its line once: its figures are gone by then.)
    let mut line = |item: u32| {
        let f = figures.remove(&item).unwrap_or_default();
        let (paid, asked, typed) = (f.paid.into_iter().next(), f.asked.into_iter().next(), typed.remove(&item));
        let last_ms = [paid.as_ref().map(|p| p.at_ms), asked.as_ref().map(|a| a.at_ms), typed.as_ref().map(|t| t.seen_ms)].into_iter().flatten().max()?;
        Some(OwnLine { item, name: None, grade: None, kind: None, level: None, slot: None, paid, asked, typed, last_ms })
    };
    if let Some(items) = items {
        let lines: Vec<OwnLine> = items.iter().filter_map(|i| line(*i)).collect();
        return OwnLines { total: lines.len(), lines };
    }
    let mut lines: Vec<OwnLine> = every.into_iter().filter_map(line).collect();
    lines.sort_by_key(|l| std::cmp::Reverse(l.last_ms));
    let total = lines.len();
    lines.truncate(LINES_MOST);
    OwnLines { lines, total }
}

fn own_item(app: &AppState, item: u32) -> OwnItem {
    // Three locks, each let go before the next.
    let figures = from_log(&app.trades, |i| i == item).remove(&item).unwrap_or_default();
    let typed = lock(app.own_prices.book()).rows(item);
    let known = lock(&app.data).market_item(item);
    item_view(item, known, figures, typed)
}

// ---------------------------------------------------------------- the page's commands

fn item_of(item: i64) -> Result<u32, String> {
    u32::try_from(item).ok().filter(|i| *i > 0).ok_or_else(|| NOT_AN_ITEM.to_string())
}

/// All that's yours for one item. Asks nobody.
#[tauri::command(async)]
pub fn market_own_item(app: State<'_, Arc<AppState>>, item: i64) -> Result<OwnItem, String> {
    Ok(own_item(&app, item_of(item)?))
}

/// The newest figures of these items, or (none named) of every item you have one for. Asks
/// nobody.
#[tauri::command(async)]
pub fn market_own_items(app: State<'_, Arc<AppState>>, items: Option<Vec<i64>>) -> OwnLines {
    let items: Option<Vec<u32>> = items.map(|list| list.into_iter().take(ITEMS_MOST).filter_map(|i| item_of(i).ok()).collect());
    let want = |i: u32| items.as_ref().is_none_or(|list| list.contains(&i));
    let figures = from_log(&app.trades, want);
    let typed = lock(app.own_prices.book()).newest(want);
    let mut out = lines(items.as_deref(), figures, typed);
    let data = lock(&app.data);
    for line in &mut out.lines {
        if let Some(f) = data.market_item(line.item) {
            (line.name, line.grade, line.kind, line.level, line.slot) = (Some(f.name), f.grade, Some(f.kind), f.level, f.slot);
        }
    }
    out
}

/// What the page gives for a typed price, read: every figure checked again in [`Book::set`].
/// (A number JavaScript has can be a fraction or past every limit, and a market anything.)
fn typed_in(item: i64, each: f64, market: Option<Value>) -> Result<(u32, u64, Option<Market>), String> {
    let item = item_of(item)?;
    let each = Some(each).filter(|n| n.fract() == 0.0 && (1.0..=MAX_SAFE as f64).contains(n)).ok_or(NOT_A_PRICE)? as u64;
    let market = market.map(|m| serde_json::from_value::<Market>(m).map_err(|_| NOT_A_MARKET)).transpose()?;
    Ok((item, each, market))
}

/// Keeps a price you typed in (`id` none: a new one; else that one changed). Answers with
/// all that's yours for the item now, and tells every page.
#[tauri::command(async)]
pub fn set_market_own_price(handle: AppHandle, app: State<'_, Arc<AppState>>, id: Option<i64>, item: i64, each: f64, market: Option<Value>, day: String) -> Result<OwnItem, String> {
    let (item, each, market) = typed_in(item, each, market)?;
    // (An ID that can't be one is none that's there.)
    let id = id.map(|id| u64::try_from(id).unwrap_or(0));
    app.own_prices.change(|book| book.set(id, item, each, market, &day, crate::hotkeys::now_ms()))?;
    let _ = handle.emit(EVENT, item);
    Ok(own_item(&app, item))
}

/// Removes a price you typed in. Answers with what's yours for the item it was for, and
/// tells every page.
#[tauri::command(async)]
pub fn remove_market_own_price(handle: AppHandle, app: State<'_, Arc<AppState>>, id: i64) -> Result<OwnItem, String> {
    let item = app.own_prices.change(|book| book.remove(u64::try_from(id).unwrap_or(0)))?;
    let _ = handle.emit(EVENT, item);
    Ok(own_item(&app, item))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use meter_core::trades::TradeEvent;
    use serde_json::json;

    const BLADE: u32 = 100_000_001;
    const LEAF: u32 = 100_000_002;
    /// 2026-01-02T03:00:00Z.
    const T0: u64 = 1_767_322_800_000;
    /// 2026-12-29T16:00:00Z, and that day.
    const NOW: u64 = 1_798_560_000_000;
    const TODAY: &str = "2026-12-29";
    const SERVER: Option<Market> = Some(Market::Server { id: 1301 });

    fn scratch(what: &str) -> PathBuf {
        static MADE: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("glass-cannon-own-{what}-{}-{}-{}", std::process::id(), crate::hotkeys::now_ms(), MADE.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn trade(kind: TradeKind, at: u64, id: &str, item: Option<u32>, count: Option<u64>, kina: Option<u64>) -> Trade {
        Trade { kind, at_ms: T0 + at, id: id.into(), item, count, kina, place: None, login: None }
    }

    fn bought(at: u64, item: Option<u32>, count: Option<u64>, kina: Option<u64>) -> Trade {
        trade(TradeKind::Bought, at, &format!("B{at}"), item, count, kina)
    }

    fn listed(at: u64, id: &str, item: Option<u32>, count: Option<u64>, fee: Option<u64>, place: Option<u16>) -> Trade {
        Trade { place, ..trade(TradeKind::Listed, at, id, item, count, fee) }
    }

    fn of(trades: &[Trade], item: u32) -> Figures {
        let all: Vec<(Option<&str>, &Trade)> = trades.iter().map(|t| (Some("Player-A"), t)).collect();
        figures(&all, |i| i == item).remove(&item).unwrap_or_default()
    }

    fn range(lo: u64, hi: u64) -> Range {
        Range { lo, hi }
    }

    #[test]
    fn what_you_paid_is_exact_and_the_price_each_says_when_it_is_not() {
        assert_eq!([each_of(7000, 2), each_of(7000, 3), each_of(5, 2), each_of(7, 3), each_of(1, 3), each_of(9, 1)], [Some((3500, true)), Some((2333, false)), Some((3, false)), Some((2, false)), Some((0, false)), Some((9, true))]);
        // A half goes up, just under one down.
        assert_eq!((each_of(10, 4), each_of(14, 10), each_of(15, 10)), (Some((3, false)), Some((1, false)), Some((2, false))));
        assert_eq!((each_of(5, 0), each_of(MAX_SAFE, 2)), (None, Some((MAX_SAFE / 2 + 1, false))));

        let f = of(
            &[
                bought(1, Some(BLADE), Some(2), Some(7000)),
                bought(3, Some(BLADE), Some(3), Some(7000)),
                bought(2, Some(BLADE), None, Some(500)),
                // No Kina read: counted, not listed. No item: nobody's. Another item's: not here.
                bought(4, Some(BLADE), Some(1), None),
                bought(5, None, Some(1), Some(9)),
                bought(6, Some(LEAF), Some(1), Some(9)),
                // Past what a page holds exactly: left out altogether.
                bought(7, Some(BLADE), Some(1), Some(MAX_SAFE + 1)),
                bought(8, Some(BLADE), Some(MAX_SAFE + 1), Some(1)),
                bought(9, Some(BLADE), Some(1), Some(MAX_SAFE)),
            ],
            BLADE,
        );
        let seen: Vec<_> = f.paid.iter().map(|p| (p.at_ms - T0, p.count, p.total, p.each, p.each_exact)).collect();
        assert_eq!(
            seen,
            [(9, Some(1), MAX_SAFE, Some(MAX_SAFE), true), (3, Some(3), 7000, Some(2333), false), (2, None, 500, None, false), (1, Some(2), 7000, Some(3500), true)],
            "the newest first"
        );
        assert_eq!((f.paid_unread, f.asked.len(), f.asked_unread), (1, 0, 0));
    }

    #[test]
    fn what_you_asked_is_the_range_its_fee_allows() {
        let one = |fee, count| {
            let f = of(&[listed(1, "L1", Some(BLADE), count, Some(fee), Some(12_503))], BLADE);
            let a = f.asked[0].clone();
            (a.total, a.each)
        };
        // The one seen: a fee of 79 is a price of 3,950 to 3,999 (it was 3,990).
        assert_eq!(one(79, Some(1)), (range(3950, 3999), Some(range(3950, 3999))));
        // No fee: a price of 1 to 49, never 0.
        assert_eq!(one(0, Some(1)), (range(1, 49), Some(range(1, 49))));
        // Of three: the whole prices each whose total fits (3 x 1,317 is 3,951; 3 x 1,333 is
        // 3,999), and none outside.
        assert_eq!(one(79, Some(3)), (range(3950, 3999), Some(range(1317, 1333))));
        for (lo, hi, count) in [(3950, 3999, 3), (3950, 3999, 7), (1, 49, 5), (50, 99, 49)] {
            let each = each_range(range(lo, hi), count).unwrap();
            assert!((each.lo..=each.hi).all(|p| (lo..=hi).contains(&(p * count))) && (each.lo - 1) * count < lo && (each.hi + 1) * count > hi, "{lo}-{hi} of {count}");
        }
        // No whole price each gives one of the fifty: the total alone. So with no count.
        assert_eq!(one(79, Some(3000)), (range(3950, 3999), None));
        assert_eq!(one(79, None), (range(3950, 3999), None));
        assert_eq!(one(79, Some(0)), (range(3950, 3999), None));
        // Past what a page holds exactly: left out.
        assert!(of(&[listed(1, "L1", Some(BLADE), Some(1), Some(MAX_SAFE / 50 + 1), None)], BLADE).asked.is_empty());
        assert!(of(&[listed(1, "L1", Some(BLADE), Some(1), Some(u64::MAX), None)], BLADE).asked.is_empty());
    }

    #[test]
    fn a_listing_says_its_market_and_its_sale_what_it_lacks() {
        let sale = |at, id, item, count| trade(TradeKind::Sold, at, id, item, count, None);
        let trades = [
            listed(1, "server", Some(BLADE), Some(1), Some(79), Some(12_503)),
            listed(2, "world", Some(BLADE), Some(1), Some(79), Some(70)),
            listed(3, "odd", Some(BLADE), Some(1), Some(79), Some(3)),
            listed(4, "old", Some(BLADE), Some(1), Some(79), None),
            // The item and the count only its own sale says.
            listed(5, "bare", None, None, Some(100), Some(12_503)),
            sale(9, "bare", Some(BLADE), Some(2)),
            // Neither says the item, or nobody read the fee, or there's a sale alone.
            listed(6, "nameless", None, Some(1), Some(100), None),
            listed(7, "unread", Some(BLADE), Some(1), None, None),
            sale(8, "unseen", Some(BLADE), Some(1)),
            trade(TradeKind::Collected, 10, "c", None, None, Some(3591)),
        ];
        let f = of(&trades, BLADE);
        assert_eq!(f.asked.iter().map(|a| (a.at_ms - T0, a.market)).collect::<Vec<_>>(), [(5, Some(Market::Server { id: 2503 })), (4, None), (3, None), (2, Some(Market::World)), (1, Some(Market::Server { id: 2503 }))]);
        let bare = &f.asked[0];
        assert_eq!((bare.count, bare.total, bare.each, bare.sold_ms), (Some(2), range(5000, 5049), Some(range(2500, 2524)), Some(T0 + 9)));
        assert_eq!((f.asked[1].sold_ms, f.asked_unread, f.paid.len()), (None, 1, 0));
        // A Kina chest's price isn't in Kina: nothing is worked back from its fee, and it's
        // counted as one that can't be. What was paid in Kina is what was paid.
        let chest = 516_130_001;
        let f = of(&[listed(1, "chest", Some(chest), Some(1), Some(79), Some(70)), bought(2, Some(chest), Some(1), Some(900))], chest);
        assert_eq!((f.asked.len(), f.asked_unread, f.paid.len()), (0, 1, 1));
    }

    #[test]
    fn every_character_is_in_it_and_no_more_than_so_many() {
        // Three characters, one of them this run's, not known whose; from the log itself.
        let dir = scratch("log");
        let mut log = TradeLog::load(&dir);
        let buy = |s: u64, owner: Option<&str>| TradeEvent { kind: TradeKind::Bought, at_us: (T0 + s) * 1000, id: format!("P{s}"), item: Some(BLADE), count: Some(1), kina: Some(s), owner: owner.map(str::to_string), place: None };
        log.add(&[buy(10, Some("Player-B")), buy(30, Some("Player-A")), buy(20, None), buy(40, Some("Player-B"))], None, None);
        let who: Vec<_> = log.every().map(|(who, t)| (who.map(str::to_string), t.at_ms - T0)).collect();
        let named = |n: &str| Some(n.to_string());
        assert_eq!(who, [(named("Player-A"), 30), (named("Player-B"), 10), (named("Player-B"), 40), (None, 20)]);
        let log = Mutex::new(log);
        let f = from_log(&log, |_| true).remove(&BLADE).unwrap();
        assert_eq!(f.paid.iter().map(|p| (p.character.clone(), p.total)).collect::<Vec<_>>(), [(named("Player-B"), 40), (named("Player-A"), 30), (None, 20), (named("Player-B"), 10)]);
        fs::remove_dir_all(dir).ok();

        // The newest 50 of each, and how many there are.
        let mut many: Vec<Trade> = (0..70).map(|n| bought(n, Some(BLADE), Some(1), Some(n + 1))).collect();
        many.extend((0..60).map(|n| listed(n, &format!("L{n}"), Some(BLADE), Some(1), Some(n), None)));
        let view = item_view(BLADE, None, of(&many, BLADE), Vec::new());
        assert_eq!((view.paid.len(), view.paid_count, view.paid[0].total), (50, 70, 70));
        assert_eq!((view.asked.len(), view.asked_count, view.asked[0].fee), (50, 60, 59));
    }

    #[test]
    fn the_lines_have_the_newest_of_each_kind() {
        let day = |book: &mut Book, item, each, day: &str, at| book.set(None, item, each, None, day, at).unwrap();
        let mut book = Book::default();
        day(&mut book, BLADE, 5, "2026-12-20", NOW + 5);
        day(&mut book, BLADE, 6, "2026-12-28", NOW);
        day(&mut book, BLADE, 7, "2026-12-28", NOW + 1);
        let trades = [bought(1, Some(BLADE), Some(1), Some(10)), bought(5, Some(BLADE), Some(1), Some(20)), listed(3, "L", Some(LEAF), Some(1), Some(79), None), bought(9, Some(103), Some(1), None)];
        let all: Vec<_> = trades.iter().map(|t| (None, t)).collect();
        let get = |items: Option<&[u32]>| lines(items, figures(&all, |_| true), book.newest(|_| true));
        // All of them, the newest first; an item whose Kina was never read has nothing to show.
        let every = get(None);
        assert_eq!(every.lines.iter().map(|l| l.item).collect::<Vec<_>>(), [BLADE, LEAF]);
        let blade = &every.lines[0];
        assert_eq!((every.total, blade.paid.as_ref().unwrap().total, blade.asked.is_none(), blade.typed.as_ref().unwrap().each), (2, 20, true, 7));
        assert_eq!(blade.last_ms, blade.typed.as_ref().unwrap().seen_ms);
        assert_eq!(every.lines[1].last_ms, T0 + 3);
        // Named ones in the order named, once each; those with nothing have no line.
        let some = get(Some(&[LEAF, 77, 103, BLADE, LEAF]));
        assert_eq!((some.lines.iter().map(|l| l.item).collect::<Vec<_>>(), some.total), (vec![LEAF, BLADE], 2));
        // No more than 200 when none are named, with how many there are.
        let many: Vec<Trade> = (0..250).map(|n| bought(n, Some(1000 + n as u32), Some(1), Some(1))).collect();
        let all: Vec<_> = many.iter().map(|t| (None, t)).collect();
        let most = lines(None, figures(&all, |_| true), HashMap::new());
        assert_eq!((most.lines.len(), most.total, most.lines[0].item, most.lines[199].item), (200, 250, 1249, 1050));
    }

    #[test]
    fn a_price_typed_in_is_added_changed_and_removed_and_kept() {
        let dir = scratch("typed");
        let own = Own::new(&dir);
        assert!(own.book.get().is_none() && !dir.join(FILE).exists(), "nothing read or written at the start");
        own.change(|b| b.set(None, BLADE, 1200, SERVER, TODAY, NOW)).unwrap();
        own.change(|b| b.set(None, BLADE, 1300, Some(Market::World), "2026-12-30", NOW + 1)).unwrap();
        own.change(|b| b.set(None, LEAF, 5, None, "2025-01-01", NOW + 2)).unwrap();
        let rows = |own: &Own, item| lock(own.book()).rows(item).iter().map(|r| (r.id, r.each)).collect::<Vec<_>>();
        assert_eq!(rows(&own, BLADE), [(2, 1300), (1, 1200)], "the newest day first");
        // Changed: it keeps its ID; the same day now, the newest written first.
        own.change(|b| b.set(Some(1), BLADE, 1250, None, "2026-12-30", NOW + 3)).unwrap();
        assert_eq!(rows(&own, BLADE), [(1, 1250), (2, 1300)]);
        // Another run has it all.
        let own = Own::new(&dir);
        assert_eq!((rows(&own, BLADE), rows(&own, LEAF)), (vec![(1, 1250), (2, 1300)], vec![(3, 5)]));
        assert_eq!(own.change(|b| b.remove(3)), Ok(LEAF));
        assert_eq!(own.change(|b| b.remove(3)), Err(GONE.to_string()));
        // An ID isn't given twice, so a form still open on the one removed changes no other.
        own.change(|b| b.set(None, LEAF, 6, None, TODAY, NOW)).unwrap();
        assert_eq!(rows(&own, LEAF), [(4, 6)]);
        assert_eq!(rows(&Own::new(&dir), LEAF), [(4, 6)]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn what_cant_be_a_price_seen_is_refused_in_words() {
        let mut book = Book::default();
        book.set(None, BLADE, 1, None, TODAY, NOW).unwrap();
        let before = book.prices.clone();
        let mut no = |id, item, each, market, day: &str| {
            let e = book.set(id, item, each, market, day, NOW).unwrap_err();
            assert_eq!(book.prices, before, "refused, nothing changed");
            e
        };
        assert_eq!(no(None, 0, 1, None, TODAY), "that isn't an item ID");
        assert_eq!(no(None, BLADE, 0, None, TODAY), "a price is a whole number, 1 or more");
        assert_eq!(no(None, BLADE, MAX_SAFE + 1, None, TODAY), "a price is a whole number, 1 or more");
        assert_eq!(no(None, BLADE, 1, Some(Market::Server { id: 9999 }), TODAY), "that isn't a market the app knows");
        for day in ["", "2026-02-30", "2024-12-31", "2026-12-31", "2027-01-01", "2026-1-05", "29-12-2026", "2026-12-29T", "2026-12-\u{663}", "+026-12-29", "today"] {
            assert_eq!(no(None, BLADE, 1, None, day), "that isn't a day it could have been seen on", "{day}");
        }
        // Not there, or another item's.
        assert_eq!(no(Some(9), BLADE, 1, None, TODAY), "that price isn't there any more");
        assert_eq!(no(Some(1), LEAF, 1, None, TODAY), "that price isn't there any more");
        // The first and the last day there can be: tomorrow in UTC, to its last moment today.
        for (day, now) in [("2025-01-01", NOW), ("2026-12-30", NOW), ("2026-12-30", 1_798_502_400_000), ("2026-12-30", 1_798_502_400_000 + DAY_MS - 1)] {
            assert!(day_ok(day, now), "{day}");
        }
        assert!(!day_ok("2026-12-30", 1_798_502_400_000 - 1));

        // As the page gives them: a fraction, nothing like a number, a market made up.
        let typed = |item, each, market: Value| typed_in(item, each, Some(market));
        assert_eq!(typed(i64::from(BLADE), 1200.0, json!({ "kind": "server", "id": 1301 })), Ok((BLADE, 1200, SERVER)));
        assert_eq!(typed_in(i64::from(BLADE), MAX_SAFE as f64, None), Ok((BLADE, MAX_SAFE, None)));
        for each in [0.0, -1.0, 1.5, f64::NAN, f64::INFINITY, MAX_SAFE as f64 + 1.0] {
            assert_eq!(typed_in(i64::from(BLADE), each, None), Err("a price is a whole number, 1 or more".into()), "{each}");
        }
        for item in [0, -1, 4_294_967_296] {
            assert_eq!(typed_in(item, 1.0, None), Err("that isn't an item ID".into()));
        }
        for market in [json!({ "kind": "moon" }), json!({ "kind": "server" }), json!({ "kind": "server", "id": 99_999 }), json!("world")] {
            assert_eq!(typed(1, 1.0, market), Err("that isn't a market the app knows".into()));
        }
    }

    #[test]
    fn so_many_are_kept_and_no_more() {
        let mut book = Book::default();
        for n in 0..TYPED_MOST as u64 {
            book.set(None, BLADE, n + 1, None, TODAY, NOW).unwrap();
        }
        assert_eq!(book.set(None, BLADE, 1, None, TODAY, NOW), Err("that's 50 prices typed in for this item, the most kept: remove one first"));
        book.set(Some(7), BLADE, 999, None, TODAY, NOW).expect("one that's there can change");
        for n in 0..(ALL_MOST - TYPED_MOST) as u32 {
            book.set(None, 1000 + n, 1, None, TODAY, NOW).unwrap();
        }
        assert_eq!(book.set(None, LEAF, 1, None, TODAY, NOW), Err("that's 2,000 prices typed in, the most kept: remove one first"));
        assert_eq!(book.remove(7), Ok(BLADE));
        book.set(None, LEAF, 1, None, TODAY, NOW).expect("one removed makes room");
        assert_eq!(book.prices.len(), ALL_MOST);
    }

    #[test]
    fn the_file_is_these_fields_and_no_more() {
        let dir = scratch("file");
        let own = Own::new(&dir);
        own.change(|b| b.set(None, BLADE, 1200, SERVER, TODAY, NOW)).unwrap();
        own.change(|b| b.set(None, LEAF, 7, None, TODAY, NOW)).unwrap();
        let file: Value = serde_json::from_slice(&fs::read(dir.join(FILE)).unwrap()).unwrap();
        // Whole, so a field added (a name, whose price it was) has to be added here too, and
        // may not be: see the note at the top.
        assert_eq!(
            file,
            json!({ "prices": [
                { "id": 1, "item": BLADE, "each": 1200, "market": { "kind": "server", "id": 1301 }, "day": TODAY, "written_ms": NOW },
                { "id": 2, "item": LEAF, "each": 7, "market": null, "day": TODAY, "written_ms": NOW }
            ] })
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "nothing else written");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_bad_entry_is_left_out_and_the_rest_kept() {
        let dir = scratch("bad");
        let path = dir.join(FILE);
        let good = |id: u64, item: u32| json!({ "id": id, "item": item, "each": 5, "market": null, "day": TODAY, "written_ms": NOW });
        let with = |key: &str, v: Value| {
            let mut e = good(50, BLADE);
            e[key] = v;
            e
        };
        let mut list = vec![good(3, BLADE), json!("no entry"), good(3, LEAF), good(9, LEAF)];
        list.extend([with("id", json!(0)), with("id", json!(-4)), with("item", json!(0)), with("item", json!("x")), with("each", json!(0)), with("each", json!(1.5)), with("each", json!(MAX_SAFE + 1))]);
        list.extend([with("market", json!({ "kind": "moon" })), with("day", json!("2026-02-30")), with("day", json!("2020-01-01")), with("written_ms", json!(null))]);
        // Kept, though typing it in now would be refused: a server this version doesn't know,
        // a day still to come by a clock put back, what a later version adds.
        let mut later = with("market", json!({ "kind": "server", "id": 1999 }));
        (later["day"], later["note"]) = (json!("2031-01-01"), json!("made up"));
        list.push(later);
        fs::write(&path, json!({ "prices": list, "later": 1 }).to_string()).unwrap();
        let own = Own::new(&dir);
        assert_eq!(lock(own.book()).prices.iter().map(|t| (t.id, t.item)).collect::<Vec<_>>(), [(3, BLADE), (9, LEAF), (50, BLADE)]);
        own.change(|b| b.set(None, LEAF, 1, None, TODAY, NOW)).unwrap();
        assert_eq!(lock(own.book()).prices.last().unwrap().id, 51);
        // The one with that server and day can change and keep them; nothing else can have them.
        let odd = Some(Market::Server { id: 1999 });
        own.change(|b| b.set(Some(50), BLADE, 8, odd, "2031-01-01", NOW)).unwrap();
        assert_eq!(own.change(|b| b.set(Some(50), BLADE, 8, odd, "2031-01-02", NOW)), Err(NOT_A_DAY.to_string()));
        assert_eq!(own.change(|b| b.set(Some(3), BLADE, 8, odd, TODAY, NOW)), Err(NOT_A_MARKET.to_string()));
        assert_eq!(own.change(|b| b.set(None, BLADE, 8, odd, TODAY, NOW)), Err(NOT_A_MARKET.to_string()));

        // No more than the limits from a file either.
        let many: Vec<Value> = (1..=60).map(|n| good(n, BLADE)).chain((61..=2100).map(|n| good(n, n as u32))).collect();
        fs::write(&path, json!({ "prices": many }).to_string()).unwrap();
        let book = Book::read(&path);
        assert_eq!((book.of(BLADE).count(), book.prices.len()), (TYPED_MOST, ALL_MOST));

        // Not what the file should be at all: set aside, none of it lost, and started afresh.
        for text in ["not JSON", "[]", r#"{"prices":7}"#] {
            fs::remove_file(dir.join("own-prices.json.bad")).ok();
            fs::write(&path, text).unwrap();
            let own = Own::new(&dir);
            assert!(lock(own.book()).prices.is_empty());
            own.change(|b| b.set(None, LEAF, 1, None, TODAY, NOW)).unwrap();
            assert_eq!(fs::read_to_string(dir.join("own-prices.json.bad")).unwrap(), text);
        }
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn two_copies_of_the_app_lose_nothing_of_each_others() {
        let dir = scratch("two");
        let path = dir.join(FILE);
        let ids = |own: &Own| lock(own.book()).prices.iter().map(|t| (t.id, t.each)).collect::<Vec<_>>();
        let (one, other) = (Own::new(&dir), Own::new(&dir));
        assert!(ids(&one).is_empty() && ids(&other).is_empty(), "both have read it: nothing there");
        one.change(|b| b.set(None, BLADE, 10, None, TODAY, NOW)).unwrap();
        other.change(|b| b.set(None, BLADE, 20, None, TODAY, NOW)).unwrap();
        one.change(|b| b.set(None, LEAF, 30, None, TODAY, NOW)).unwrap();
        assert_eq!(ids(&one), [(1, 10), (2, 20), (3, 30)]);
        assert_eq!(ids(&Own::new(&dir)), [(1, 10), (2, 20), (3, 30)]);
        // One the other copy removed isn't there to change, and doesn't come back by it.
        other.change(|b| b.remove(1)).unwrap();
        assert_eq!(one.change(|b| b.set(Some(1), BLADE, 11, None, TODAY, NOW)), Err(GONE.to_string()));
        assert_eq!((ids(&one), ids(&Own::new(&dir))), (vec![(2, 20), (3, 30)], vec![(2, 20), (3, 30)]));
        // The file damaged, or gone, while the app has it: what it has is saved again.
        fs::write(&path, "damaged").unwrap();
        one.change(|b| b.set(None, LEAF, 40, None, TODAY, NOW)).unwrap();
        assert_eq!(ids(&Own::new(&dir)), [(2, 20), (3, 30), (4, 40)]);
        assert_eq!(fs::read_to_string(dir.join("own-prices.json.bad")).unwrap(), "damaged");
        fs::remove_file(&path).unwrap();
        one.change(|b| b.remove(4)).unwrap();
        assert_eq!(ids(&Own::new(&dir)), [(2, 20), (3, 30)]);
        assert!(!dir.join("own-prices.json.bak").exists(), "nothing of theirs was left out");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_later_versions_file_is_kept_whole_before_its_written_over() {
        let dir = scratch("later");
        let (path, beside) = (dir.join(FILE), dir.join("own-prices.json.bak"));
        let entry = |id: u64| json!({ "id": id, "item": BLADE, "each": 5, "market": null, "day": TODAY, "written_ms": NOW });
        let (mut note, mut moon) = (entry(2), entry(3));
        note["note"] = json!("made up");
        moon["market"] = json!({ "kind": "moon" });
        for (file, left) in [
            (json!({ "prices": [entry(1), note] }), vec![1, 2, 3]),
            (json!({ "prices": [entry(1), moon] }), vec![1, 2]),
            (json!({ "prices": [entry(1)], "later": 1 }), vec![1, 2]),
        ] {
            fs::remove_file(&beside).ok();
            fs::write(&path, file.to_string()).unwrap();
            let own = Own::new(&dir);
            let _ = lock(own.book()).rows(BLADE);
            assert!(!beside.exists(), "looking changes nothing");
            assert_eq!(fs::read_to_string(&path).unwrap(), file.to_string());
            // Written over with what this version keeps; as it was, beside it. The next change
            // writes over this version's own file, so it stays.
            own.change(|b| b.set(None, BLADE, 6, None, TODAY, NOW)).unwrap();
            assert_eq!(lock(own.book()).prices.iter().map(|t| t.id).collect::<Vec<_>>(), left);
            own.change(|b| b.set(None, BLADE, 7, None, TODAY, NOW)).unwrap();
            assert_eq!(fs::read_to_string(&beside).unwrap(), file.to_string());
        }
        // It can't be kept beside (a folder of that name): then it isn't written over either.
        fs::remove_file(&beside).unwrap();
        fs::create_dir(&beside).unwrap();
        let file = json!({ "prices": [entry(1)], "later": 1 }).to_string();
        fs::write(&path, &file).unwrap();
        let own = Own::new(&dir);
        assert_eq!(own.change(|b| b.set(None, BLADE, 6, None, TODAY, NOW)), Err(NOT_SAVED.to_string()));
        assert_eq!((fs::read_to_string(&path).unwrap(), lock(own.book()).prices.len()), (file, 1));
        // Gone since it was read: there's nothing to keep beside, and it's saved as ever.
        fs::remove_file(&path).unwrap();
        own.change(|b| b.set(None, BLADE, 6, None, TODAY, NOW)).unwrap();
        assert_eq!(lock(Own::new(&dir).book()).prices.len(), 2);
        fs::remove_dir_all(dir).ok();
    }

    /// Five made-up trades as the meter hands them over, each figure worked out by hand: two
    /// characters, and a sale seen on another one than its listing.
    #[test]
    fn five_trades_worked_out_by_hand() {
        let dir = scratch("five");
        let mut log = TradeLog::load(&dir);
        let event = |kind, s: u64, id: &str, item, count, kina, owner: &str, place| TradeEvent { kind, at_us: (T0 + s) * 1000 + 999, id: id.into(), item, count, kina, owner: Some(owner.into()), place };
        log.add(
            &[
                // 7 for 1,000: 142.86 each, so about 143.
                event(TradeKind::Bought, 1, "p", Some(BLADE), Some(7), Some(1000), "Player-A", None),
                // A fee of 151 is a price of 7,550 to 7,599; 4 each: 1,888 (7,552) to 1,899 (7,596).
                event(TradeKind::Listed, 2, "s", Some(BLADE), Some(4), Some(151), "Player-A", Some(12_503)),
                // A fee of 1 is 50 to 99.
                event(TradeKind::Listed, 3, "w", Some(BLADE), Some(1), Some(1), "Player-B", Some(70)),
                event(TradeKind::Sold, 4, "s", Some(BLADE), Some(4), None, "Player-B", None),
                // 90 % of 7,590, if it's the first listing's: a guess made on My trades, never here.
                event(TradeKind::Collected, 5, "c", None, None, Some(6831), "Player-A", Some(12_503)),
            ],
            None,
            None,
        );
        let log = Mutex::new(log);
        let view = serde_json::to_value(item_view(BLADE, None, from_log(&log, |i| i == BLADE).remove(&BLADE).unwrap(), Vec::new())).unwrap();
        assert_eq!(view["paid"], json!([{ "at_ms": T0 + 1, "character": "Player-A", "count": 7, "total": 1000, "each": 143, "each_exact": false }]));
        assert_eq!(
            view["asked"],
            json!([
                { "at_ms": T0 + 3, "character": "Player-B", "count": 1, "market": { "kind": "world" }, "fee": 1, "total": { "lo": 50, "hi": 99 }, "each": { "lo": 50, "hi": 99 }, "sold_ms": null },
                { "at_ms": T0 + 2, "character": "Player-A", "count": 4, "market": { "kind": "server", "id": 2503 }, "fee": 151, "total": { "lo": 7550, "hi": 7599 }, "each": { "lo": 1888, "hi": 1899 }, "sold_ms": T0 + 4 }
            ])
        );
        assert_eq!((view["paid_unread"].as_u64(), view["asked_unread"].as_u64()), (Some(0), Some(0)));
        assert!(!view.to_string().contains("6831"), "what was collected is nobody's price here");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn what_cant_be_saved_is_said_and_changes_nothing() {
        let said = Err("couldn't save it: the settings folder can't be written".to_string());
        // The file can't be written (a folder stands where it's written first).
        let dir = scratch("unwritable");
        let own = Own::new(&dir);
        own.change(|b| b.set(None, BLADE, 5, None, TODAY, NOW)).unwrap();
        let on_disk = fs::read(dir.join(FILE)).unwrap();
        let before = lock(own.book()).prices.clone();
        fs::create_dir(dir.join("own-prices.json.tmp")).unwrap();
        assert_eq!(own.change(|b| b.set(None, BLADE, 6, None, TODAY, NOW)), said);
        assert_eq!(own.change(|b| b.set(Some(1), BLADE, 6, None, TODAY, NOW)), said);
        assert_eq!(own.change(|b| b.remove(1)).map(|_| ()), said);
        assert_eq!(lock(own.book()).prices, before);
        assert_eq!(fs::read(dir.join(FILE)).unwrap(), on_disk);
        // It can again: so it does.
        fs::remove_dir(dir.join("own-prices.json.tmp")).unwrap();
        own.change(|b| b.set(None, BLADE, 6, None, TODAY, NOW)).unwrap();
        assert_eq!(lock(Own::new(&dir).book()).prices.len(), 2);
        fs::remove_dir_all(dir).ok();

        // The file is there and can't be read or set aside: it's never written over, and read
        // again once it can be.
        let dir = scratch("unreadable");
        let path = dir.join(FILE);
        fs::write(&path, json!({ "prices": [{ "id": 8, "item": BLADE, "each": 5, "market": null, "day": TODAY, "written_ms": NOW }] }).to_string()).unwrap();
        let own = Own::new(&dir);
        {
            use std::os::windows::fs::OpenOptionsExt;
            let _held = fs::OpenOptions::new().read(true).share_mode(0).open(&path).unwrap();
            assert_eq!(own.change(|b| b.set(None, LEAF, 6, None, TODAY, NOW)), said);
        }
        own.change(|b| b.set(None, LEAF, 6, None, TODAY, NOW)).unwrap();
        assert_eq!(lock(Own::new(&dir).book()).prices.iter().map(|t| (t.id, t.item)).collect::<Vec<_>>(), [(8, BLADE), (9, LEAF)]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_page_gets_an_item_and_a_line_as_agreed() {
        let known = |name: &str| MarketFind { item: BLADE, name: name.into(), grade: Some("Rare".into()), kind: "gear".into(), level: Some(20), slot: None };
        let trades = [bought(0, Some(BLADE), Some(2), Some(7000)), listed(0, "L", Some(BLADE), Some(1), Some(79), Some(70))];
        let mut book = Book { last: 2, ..Book::default() };
        book.set(None, BLADE, 1200, SERVER, TODAY, NOW).unwrap();
        let paid = json!({ "at_ms": T0, "character": "Player-A", "count": 2, "total": 7000, "each": 3500, "each_exact": true });
        let asked = json!({ "at_ms": T0, "character": "Player-A", "count": 1, "market": { "kind": "world" }, "fee": 79, "total": { "lo": 3950, "hi": 3999 }, "each": { "lo": 3950, "hi": 3999 }, "sold_ms": null });
        let typed = json!({ "id": 3, "each": 1200, "market": { "kind": "server", "id": 1301 }, "day": "2026-12-29", "seen_ms": 1_798_545_600_000_u64, "written_ms": 1_798_560_000_000_u64 });
        let view = item_view(BLADE, Some(known("Testblade")), of(&trades, BLADE), book.rows(BLADE));
        assert_eq!(
            serde_json::to_value(view).unwrap(),
            json!({
                "item": BLADE,
                "known": { "item": BLADE, "name": "Testblade", "grade": "Rare", "kind": "gear", "level": 20, "slot": null },
                "chest_kinah": null,
                "paid": [paid], "paid_count": 1, "paid_unread": 0,
                "asked": [asked], "asked_count": 1, "asked_unread": 0,
                "typed": [typed], "typed_most": 50
            })
        );
        // Nothing of yours, not in the app's data: every field all the same.
        let view = item_view(516_140_001, None, Figures::default(), Vec::new());
        assert_eq!(
            serde_json::to_value(view).unwrap(),
            json!({ "item": 516_140_001, "known": null, "chest_kinah": 2_000_000, "paid": [], "paid_count": 0, "paid_unread": 0, "asked": [], "asked_count": 0, "asked_unread": 0, "typed": [], "typed_most": 50 })
        );
        let all: Vec<_> = trades.iter().map(|t| (Some("Player-A"), t)).collect();
        let out = lines(Some(&[BLADE]), figures(&all, |_| true), book.newest(|_| true));
        assert_eq!(
            serde_json::to_value(out).unwrap(),
            json!({ "lines": [{ "item": BLADE, "name": null, "grade": null, "kind": null, "level": null, "slot": null, "paid": paid, "asked": asked, "typed": typed, "last_ms": 1_798_545_600_000_u64 }], "total": 1 })
        );
    }

    /// Nothing a price source gave can get into the player's file. The fields say so (the
    /// test above), and here that this file knows no source's answers: from `a2tracker` it
    /// has the server list, the reading of a day and the chests' IDs, and nothing of
    /// `prices`; that a price is made in one place; and that nobody else writes the file or
    /// changes the book.
    #[test]
    fn nothing_of_a_price_sources_can_reach_the_file() {
        let src = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
        let code = |path: &Path| {
            let text = fs::read_to_string(path).unwrap().replace("\r\n", "\n");
            let code = text.split("#[cfg(test)]\nmod tests").next().unwrap().to_string();
            code.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
        };
        let own = code(&Path::new(src).join("ownprices.rs"));
        let from_a2t: Vec<&str> = own.lines().filter(|l| l.contains("a2tracker")).collect();
        assert_eq!(from_a2t, ["use crate::a2tracker::{chest_kinah, epoch_ms, is_world};"]);
        for source in ["prices::", "PriceList", "PriceSource", "Reader", "marketpins", ".fetch", "market_pins"] {
            assert!(!own.contains(source), "{source}");
        }
        assert_eq!(own.matches("Typed { id, item").count(), 1, "made in Book::set, and read from its own file");
        let mut looked = 0;
        for file in fs::read_dir(src).unwrap() {
            let path = file.unwrap().path();
            if path.file_name().unwrap() == "ownprices.rs" {
                continue;
            }
            let other = code(&path);
            assert!(!other.contains("own-prices.json"), "{} names the file", path.display());
            assert!(!other.contains(".own_prices"), "{} uses the book", path.display());
            looked += 1;
        }
        assert!(looked > 50);
    }
}
