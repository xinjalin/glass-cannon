//! The market pins widget (overlay → market pins): the items you pin in the market window
//! (📌 beside an item's star), each with A2-Tracker's asks on the world shown as of your
//! last click on the widget's refresh, and how they moved since the click before; the Kina
//! chests' best deal as of that click, if you want it; and your own price alerts on them.
//!
//! A2-Tracker approved the widget as "the market window in a different place" (the licence's
//! addendum of 2026-12-20, see THIRD_PARTY.md): the same limits, without the link back. So:
//! - it asks ONLY when you click its refresh, never as its page loads, on a timer, while the
//!   overlay is hidden or the widget is off, nor because the market window opened. That
//!   gate is here ([`may_ask`]: prices on and A2-Tracker the source picked for them, the
//!   overlay up and showing, this widget on), in place of the market window's
//!   (`a2tracker::gate`, which stays as it was for the window); with another source picked
//!   it shows the pins by name only, as with prices off, for that yes is A2-Tracker's alone;
//!   an ask still waiting its turn is dropped if the overlay is hidden meanwhile;
//! - one request a click, through the app's one reader (`a2tracker::Reader`) and its
//!   limits: one request in flight, each answer kept 5 minutes, its waits and refusals
//!   honoured. By default the list by item ID (the pins, and the three Kina chests with
//!   them when the Kina row is on): each pin's ask and its World Market pool's figures. With
//!   the "world" column on, the world's World Market board instead (it has your server's
//!   ask, the pool's and the World Market's own for every item on it: the same kept answer
//!   as the window's [world market] tab), never both; the chests ride on it when it has
//!   them, else one more request (a list of the three), and only with the Kina row on: so
//!   two requests a click with the "world" column and the Kina row both on, when the board
//!   doesn't carry the chests (A2-Tracker's boards haven't so far). The 5 minutes are the
//!   reader's, by address: a click asks nothing while the answer for the same ask (the same
//!   world, pins and choices) is under 5 minutes old, and the widget shows how old its
//!   figures are; a pin added or taken off, or the "world" column or the Kina row switched,
//!   is another address, so the next click asks.
//!
//! What it shows is kept in memory only ([`Memory`]: the last refresh's figures and the
//! ones before), never on disk nor in a setting: after a restart it says "not read yet".
//! The market window reading the same address shares the reader's memory, so the widget
//! may show that answer; but only a refresh of the widget moves its "before" figures, so a
//! change is always between two of its own refreshes, and an answer older than the one it
//! shows never becomes its newest. Prices turned off, it forgets them, and a refresh still
//! under way then lands nothing.
//!
//! The pins (`market_pins`) and the alerts (`market_alerts`: your own thresholds, an item's
//! "at or below" and "at or above", the first under the second when both are set) are kept
//! in the settings, on this computer only: they aren't in a shared setup. An alert is
//! checked by the widget's page when a refresh lands, against the item's current ask on the
//! world the refresh read (the market window's: the one picked there, else yours; never a
//! stale ask, never "no data"), and costs no request (the market window's [favourites]
//! checks them on its own list's read by the same rule, `ui/marketdata.js`
//! `priceAlertMet`, and plays this widget's alert sound); the widget's look (its columns, the
//! change, the Kina row, the flash and sound, how many rows) is shared like any widget's.

use std::collections::HashSet;
use std::ops::RangeInclusive;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::a2tracker::{self, BoardRow, ItemPool, KinaChest, PriceError, Reader, Row, KINA_CHESTS};
use crate::{lock, AppState};

/// The widget's name on the overlay.
pub const WIDGET: &str = "market-pins";
/// Items pinned at most.
pub const PINS_MOST: usize = 20;
/// Price alerts kept at most (one an item).
pub const ALERTS_MOST: usize = 100;
/// Rows the widget shows at most, as you can set it.
pub const ROWS: RangeInclusive<u8> = 1..=20;
/// The most an alert's price can be: the largest whole number the page holds exactly.
const PRICE_MOST: u64 = (1 << 53) - 1;
/// A2-Tracker's site, for the widget's settings and its heading's tooltip.
pub const LINK: &str = "https://a2-tracker.com/";
/// Told to every page when the pins, the alerts or the widget's look change.
pub const EVENT: &str = "market-pins";

// ---------------------------------------------------------------- the settings

/// What the widget shows (its settings beside it while the overlay's arranged).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct PinsLook {
    /// The figures: the ask on the world shown (the market window's), the World Market's own ask
    /// (this one has the board asked for instead of the list), the pool's median, the
    /// cheapest ask in the pool.
    pub server: bool,
    pub world: bool,
    pub median: bool,
    pub cheapest: bool,
    /// The change since the refresh before: an arrow, the amount, the percentage.
    pub arrow: bool,
    pub amount: bool,
    pub percent: bool,
    /// The Kina chests' row: which is cheapest per million Kina as of the last refresh.
    pub kina: bool,
    /// A row whose alert is met flashes a few seconds; a sound plays once (one of the
    /// app's: the chime or a built-in one, or a sound file of yours), under the alert
    /// sound's own switch.
    pub flash: bool,
    pub sound: bool,
    pub sound_choice: String,
    /// Rows shown at most (see [`ROWS`]).
    pub rows: u8,
}

impl Default for PinsLook {
    fn default() -> Self {
        Self { server: true, world: false, median: false, cheapest: false, arrow: true, amount: false, percent: true, kina: false, flash: true, sound: false, sound_choice: crate::sounds::CHIME.into(), rows: 10 }
    }
}

impl PinsLook {
    pub fn sanitized(mut self) -> Self {
        self.rows = self.rows.clamp(*ROWS.start(), *ROWS.end());
        if self.sound_choice == crate::sounds::NONE || !crate::sounds::is_choice(&self.sound_choice) {
            self.sound_choice = crate::sounds::CHIME.into();
        }
        self
    }
}

/// The pins as kept: item IDs (never 0), each once (its first place), the first
/// [`PINS_MOST`].
pub fn pins_clean(ids: Vec<u32>) -> Vec<u32> {
    let mut seen = HashSet::new();
    ids.into_iter().filter(|i| *i > 0 && seen.insert(*i)).take(PINS_MOST).collect()
}

/// Reads the pins from the settings file leniently: an entry that isn't an item ID is left
/// out (not every setting), then as [`pins_clean`] has them.
pub fn pins_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<u32>, D::Error> {
    let v = Value::deserialize(d)?;
    let ids = v.as_array().map(|a| a.iter().filter_map(Value::as_u64).filter_map(|i| u32::try_from(i).ok()).collect()).unwrap_or_default();
    Ok(pins_clean(ids))
}

/// Pins an item or takes its pin off: one pinned again keeps its place; the newest go last;
/// none past [`PINS_MOST`]. Whether the list changed.
fn pin(list: &mut Vec<u32>, item: u32, on: bool) -> Result<bool, String> {
    if item == 0 {
        return Err("that isn't an item ID".into());
    }
    let had = list.contains(&item);
    if on && !had {
        if list.len() >= PINS_MOST {
            return Err(format!("that's {PINS_MOST} pins, the most the widget takes: take one off first"));
        }
        list.push(item);
    } else if !on && had {
        list.retain(|i| *i != item);
    }
    Ok(on != had)
}

/// Moves a pin `by` places (up is negative), within the list. Whether it moved.
fn move_pin(list: &mut [u32], item: u32, by: i64) -> bool {
    let Some(at) = list.iter().position(|i| *i == item) else { return false };
    let to = (at as i64 + by).clamp(0, list.len() as i64 - 1) as usize;
    if to == at {
        return false;
    }
    let moved = list[at];
    if to < at {
        list.copy_within(to..at, to + 1);
    } else {
        list.copy_within(at + 1..=to, at);
    }
    list[to] = moved;
    true
}

/// Your price alert on an item: its ask on the world the widget reads (the market window's)
/// at or below `below`, and or at or above `above` (whole numbers in the item's own
/// currency: Kina, or a Kina chest's), `below` under `above` when both are set. Yours: kept
/// in the settings, never shared.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct PriceAlert {
    pub item: u32,
    #[serde(default)]
    pub below: Option<u64>,
    #[serde(default)]
    pub above: Option<u64>,
}

/// A price an alert can hold: a whole number, 1 or more.
fn price_ok(n: Option<u64>) -> Option<u64> {
    n.filter(|n| (1..=PRICE_MOST).contains(n))
}

/// "At or below" and "at or above" both set make a band only with the first under the
/// second: else every price meets one of them, and the alert would go off at every refresh.
fn band_ok(below: Option<u64>, above: Option<u64>) -> bool {
    !matches!((below, above), (Some(b), Some(a)) if b >= a)
}

const NOT_A_BAND: &str = "'at or below' must be under 'at or above' (else every price meets one of them)";
const NOT_A_PRICE: &str = "a price is a whole number, 1 or more";

/// The alerts as kept: a price that can't be one left out, an alert with neither gone, one
/// whose "at or below" isn't under its "at or above" gone, one an item (its first), the
/// first [`ALERTS_MOST`].
pub fn alerts_clean(list: Vec<PriceAlert>) -> Vec<PriceAlert> {
    let mut seen = HashSet::new();
    list.into_iter()
        .map(|a| PriceAlert { item: a.item, below: price_ok(a.below), above: price_ok(a.above) })
        .filter(|a| a.item > 0 && (a.below.is_some() || a.above.is_some()) && band_ok(a.below, a.above) && seen.insert(a.item))
        .take(ALERTS_MOST)
        .collect()
}

/// Reads the alerts from the settings file leniently (an entry that can't be read is left
/// out, not every setting), then as [`alerts_clean`] has them.
pub fn alerts_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<PriceAlert>, D::Error> {
    let v = Value::deserialize(d)?;
    let list = v
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|e| {
                    let item = u32::try_from(e.get("item")?.as_u64()?).ok()?;
                    Some(PriceAlert { item, below: e.get("below").and_then(Value::as_u64), above: e.get("above").and_then(Value::as_u64) })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(alerts_clean(list))
}

/// Sets an item's alert (both none: takes it away). Whether the alerts changed.
fn alert_set(list: &mut Vec<PriceAlert>, item: u32, below: Option<u64>, above: Option<u64>) -> Result<bool, String> {
    if item == 0 {
        return Err("that isn't an item ID".into());
    }
    let check = |n: Option<u64>| match n {
        None => Ok(None),
        Some(n) if price_ok(Some(n)).is_some() => Ok(Some(n)),
        Some(_) => Err(NOT_A_PRICE.to_string()),
    };
    let wanted = match (check(below)?, check(above)?) {
        (None, None) => None,
        (below, above) if !band_ok(below, above) => return Err(NOT_A_BAND.to_string()),
        (below, above) => Some(PriceAlert { item, below, above }),
    };
    let at = list.iter().position(|a| a.item == item);
    match (at, wanted) {
        (Some(i), Some(a)) if list[i] == a => return Ok(false),
        (Some(i), Some(a)) => list[i] = a,
        (Some(i), None) => {
            list.remove(i);
        }
        (None, Some(a)) => {
            if list.len() >= ALERTS_MOST {
                return Err(format!("that's {ALERTS_MOST} alerts, the most kept: clear one first"));
            }
            list.push(a);
        }
        (None, None) => return Ok(false),
    }
    Ok(true)
}

// ---------------------------------------------------------------- what a refresh read

/// A pin's figures as a refresh read them. Each is none when the answer has none ("no data"
/// in words on the widget, never 0).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PinFigures {
    pub item: u32,
    /// A2-Tracker's name and grade for it.
    pub name: String,
    pub grade: Option<String>,
    /// "items" or "kina-chests" (a market of its own), and what the price is in.
    pub market_kind: Option<String>,
    pub currency: Option<String>,
    /// Its lowest ask on the world asked about ("server"), its listings, when it was seen.
    pub server: Option<u64>,
    pub listings: Option<u64>,
    pub observed_ms: Option<u64>,
    /// The World Market's own lowest ask, and when it was seen (the board has it; the list
    /// doesn't).
    pub world: Option<u64>,
    pub world_observed_ms: Option<u64>,
    /// Its World Market pool's median ask, its cheapest, and how many of its worlds have one.
    pub median: Option<u64>,
    pub cheapest: Option<u64>,
    pub pool_servers: Option<u64>,
}

fn list_figures(r: &Row) -> PinFigures {
    let pool = r.pool.as_ref();
    PinFigures {
        item: r.item,
        name: r.name.clone(),
        grade: r.grade.clone(),
        market_kind: r.market_kind.clone(),
        currency: r.currency.clone(),
        server: r.price,
        listings: r.listings,
        observed_ms: r.observed_ms,
        world: None,
        world_observed_ms: None,
        median: pool.and_then(|p| p.median),
        cheapest: pool.and_then(|p| p.min),
        pool_servers: pool.and_then(|p| p.servers),
    }
}

fn board_figures(r: &BoardRow) -> PinFigures {
    let (yours, world, group) = (r.yours.as_ref(), r.world.as_ref(), r.group.as_ref());
    PinFigures {
        item: r.item,
        name: r.name.clone(),
        grade: r.grade.clone(),
        market_kind: r.market_kind.clone(),
        currency: r.currency.clone(),
        server: yours.and_then(|a| a.price),
        listings: yours.and_then(|a| a.listings),
        observed_ms: yours.and_then(|a| a.observed_ms),
        world: world.and_then(|a| a.price),
        world_observed_ms: world.and_then(|a| a.observed_ms),
        median: group.and_then(|p| p.median),
        cheapest: group.and_then(|p| p.min),
        pool_servers: group.and_then(|p| p.servers),
    }
}

/// A Kina chest as the page's Kina arithmetic takes it (`kinaPricing` in
/// `ui/marketdata.js`, as a list's row): its ask on the world asked about, what it holds, its pool.
/// A chest's price is in its own currency, never Kina.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChestFigures {
    pub item: u32,
    pub name: String,
    pub price: Option<u64>,
    pub listings: Option<u64>,
    pub observed_ms: Option<u64>,
    pub currency: Option<String>,
    pub market_kind: Option<String>,
    pub chest_kinah: Option<u64>,
    pub pool: Option<ItemPool>,
}

fn list_chest(r: &Row) -> ChestFigures {
    ChestFigures { item: r.item, name: r.name.clone(), price: r.price, listings: r.listings, observed_ms: r.observed_ms, currency: r.currency.clone(), market_kind: r.market_kind.clone(), chest_kinah: a2tracker::chest_kinah(r.item), pool: r.pool.clone() }
}

fn board_chest(r: &BoardRow) -> ChestFigures {
    let yours = r.yours.as_ref();
    let pool = r.group.as_ref().map(|g| ItemPool { median: g.median, min: g.min, max: g.max, servers: g.servers });
    ChestFigures {
        item: r.item,
        name: r.name.clone(),
        price: yours.and_then(|a| a.price),
        listings: yours.and_then(|a| a.listings),
        observed_ms: yours.and_then(|a| a.observed_ms),
        currency: r.currency.clone(),
        market_kind: r.market_kind.clone(),
        chest_kinah: a2tracker::chest_kinah(r.item),
        pool,
    }
}

/// One refresh's figures.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Reading {
    /// The refreshes that brought new figures, counted this run: this one's number (the
    /// page checks alerts and flashes once for each).
    pub seq: u64,
    /// When this refresh landed, and when A2-Tracker was asked for what it shows (Unix ms).
    pub landed_ms: u64,
    pub fetched_ms: u64,
    /// Served from the reader's memory: A2-Tracker was asked less than 5 minutes before (by
    /// the widget or the market window), and not again.
    pub cached: bool,
    pub world: u16,
    pub world_name: Option<String>,
    /// "list" (the pins by item ID) or "board" (the World Market board).
    pub route: &'static str,
    pub delay_s: u64,
    pub stale_after_s: u64,
    /// The pins asked for, in their order, and the figures of those the answer has.
    pub asked: Vec<u32>,
    pub items: Vec<PinFigures>,
    /// The Kina chests (the Kina row on), when they were read, or why they couldn't be.
    pub chests: Option<Vec<ChestFigures>>,
    pub chests_fetched_ms: Option<u64>,
    pub chests_error: Option<PriceError>,
    /// An answer read before, shown because asking couldn't be done now: why.
    pub warning: Option<PriceError>,
}

/// The widget's memory: the last refresh's figures and those of the one before (in memory
/// only: never written anywhere), and whether a refresh is under way.
#[derive(Debug, Default)]
pub struct Memory {
    last: Option<Reading>,
    before: Option<Reading>,
    seq: u64,
    asking: bool,
    /// Goes up each time what was read is forgotten: a refresh that started before lands
    /// nothing.
    epoch: u64,
}

impl Memory {
    /// A refresh lands. Newer figures (a later read of A2-Tracker's on the same world, or
    /// any read of another world) become the last, and the last the one before. The same
    /// figures again (served from memory within their 5 minutes), or older ones of the same
    /// world (the reader's kept answer for pins asked before, read before the last), only
    /// bring the last up to date: what it shows, when it landed, a warning, the chests; the
    /// one before stays, and nothing is new to check alerts against. Whether the figures
    /// moved on.
    fn land(&mut self, mut r: Reading) -> bool {
        if let Some(last) = self.last.as_mut().filter(|l| l.world == r.world && r.fetched_ms <= l.fetched_ms) {
            r.seq = last.seq;
            *last = r;
            return false;
        }
        self.seq += 1;
        r.seq = self.seq;
        self.before = self.last.take();
        self.last = Some(r);
        true
    }

    /// Prices turned off: what was read is forgotten, and a refresh under way lands nothing.
    pub fn forget(&mut self) {
        self.last = None;
        self.before = None;
        self.epoch += 1;
    }
}

// ---------------------------------------------------------------- asking

/// What a refresh asks for: the world shown, the pins in their order, the board or the list,
/// and the Kina chests or not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefreshAsk {
    pub world: u16,
    pub pins: Vec<u32>,
    pub board: bool,
    pub kina: bool,
}

/// The widget may ask A2-Tracker: prices on, then the overlay up and showing (not hidden by
/// its hotkey nor stepping aside) with this widget on. Else why not; nothing is asked.
pub fn may_ask(prices_on: bool, overlay_showing: bool, widget_on: bool) -> Result<(), PriceError> {
    if !prices_on {
        return Err(a2tracker::off());
    }
    if !overlay_showing || !widget_on {
        return Err(not_showing());
    }
    Ok(())
}

fn not_showing() -> PriceError {
    PriceError::new("hidden", "the overlay or its market pins widget isn't showing")
}

fn no_pins() -> PriceError {
    PriceError::new("no_pins", "nothing pinned yet: 📌 an item on the market page")
}

fn under_way() -> PriceError {
    PriceError::new("busy", "a refresh is under way")
}

/// Where the market's prices come from, as the widget heeds it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Prices {
    /// The widget may ask: the switch is on and A2-Tracker is the source picked (its yes for
    /// a widget is its own: see the note at the top; no other source is asked from here).
    enabled: bool,
    switch_on: bool,
    /// The picked source's name.
    name: &'static str,
}

fn prices_from(s: &crate::store::Settings) -> Prices {
    Prices { enabled: crate::prices::may_ask(s, a2tracker::INFO.id), switch_on: s.market_prices, name: crate::prices::picked(s).name }
}

/// The gate as the app is now. Reads only the settings and the overlay's own flags (no
/// window is asked anything), so it can be asked from any thread.
fn may_ask_now(app: &AppState) -> Result<(), PriceError> {
    let (on, overlay, widget) = {
        let s = lock(&app.settings);
        (prices_from(&s).enabled, s.overlay_on, s.widgets.iter().any(|w| w == WIDGET))
    };
    let aside = !lock(&app.step_aside).is_empty();
    let showing = overlay && app.hud_shown.load(Ordering::SeqCst) && !app.hud_hidden.load(Ordering::SeqCst) && !aside;
    may_ask(on, showing, widget)
}

/// What a click asks for now: the world the market window shows (picked, else yours).
fn ask_now(app: &AppState) -> Result<RefreshAsk, PriceError> {
    // (Locks the meter, then the settings, one after the other.)
    let yours = crate::inspect::your_server(app);
    let (picked, pins, look) = {
        let s = lock(&app.settings);
        (s.market_world, s.market_pins.clone(), s.market_pins_look.clone())
    };
    let world = a2tracker::world_for(None, picked, yours)?;
    Ok(RefreshAsk { world, pins, board: look.world, kina: look.kina })
}

fn chest_ids() -> Vec<u32> {
    KINA_CHESTS.iter().map(|c| c.0).collect()
}

/// The asking of one refresh: one request for the pins (the board, else the list by ID with
/// the chests in it), and for the chests at most one more (the board without them).
fn read(reader: &Reader, ask: &RefreshAsk, wanted: &dyn Fn() -> bool, now_ms: u64) -> Result<Reading, PriceError> {
    if ask.pins.is_empty() && !ask.kina {
        return Err(no_pins());
    }
    let chests = chest_ids();
    let reading = |route, meta: &a2tracker::Meta, items| Reading {
        seq: 0,
        landed_ms: now_ms,
        fetched_ms: meta.fetched_ms,
        cached: meta.cached,
        world: meta.world,
        world_name: meta.world_name.clone(),
        route,
        delay_s: meta.delay_s,
        stale_after_s: meta.stale_after_s,
        asked: ask.pins.clone(),
        items,
        chests: None,
        chests_fetched_ms: None,
        chests_error: None,
        warning: meta.warning.clone(),
    };
    if ask.board && !ask.pins.is_empty() {
        let board = reader.board(ask.world, wanted)?;
        let items = ask.pins.iter().filter_map(|p| board.rows.iter().find(|r| r.item == *p)).map(board_figures).collect();
        let mut r = reading("board", &board.meta, items);
        if ask.kina {
            let on_board: Vec<ChestFigures> = chests.iter().filter_map(|c| board.rows.iter().find(|r| r.item == *c)).map(board_chest).collect();
            if on_board.len() == chests.len() {
                r.chests = Some(on_board);
                r.chests_fetched_ms = Some(board.meta.fetched_ms);
            } else {
                match reader.by_ids(ask.world, &chests).and_then(|a| reader.list(&a, wanted)) {
                    Ok(list) => {
                        r.chests = Some(chests.iter().filter_map(|c| list.items.iter().find(|x| x.item == *c)).map(list_chest).collect());
                        r.chests_fetched_ms = Some(list.meta.fetched_ms);
                    }
                    Err(e) => r.chests_error = Some(e),
                }
            }
        }
        return Ok(r);
    }
    let ids: Vec<u32> = ask.pins.iter().copied().chain(chests.iter().copied().filter(|_| ask.kina)).collect();
    let list = reader.list(&reader.by_ids(ask.world, &ids)?, wanted)?;
    let items = ask.pins.iter().filter_map(|p| list.items.iter().find(|r| r.item == *p)).map(list_figures).collect();
    let mut r = reading("list", &list.meta, items);
    if ask.kina {
        r.chests = Some(chests.iter().filter_map(|c| list.items.iter().find(|x| x.item == *c)).map(list_chest).collect());
        r.chests_fetched_ms = Some(list.meta.fetched_ms);
    }
    Ok(r)
}

/// Ends a refresh's turn, however it ends.
struct Asking<'a>(&'a Mutex<Memory>);

impl Drop for Asking<'_> {
    fn drop(&mut self) {
        lock(self.0).asking = false;
    }
}

/// A click on the widget's refresh: through its gate (`ask`: what to ask for, or why nothing
/// may be), one refresh at a time, then landed in `memory`. `wanted`: whether it's still
/// to be asked when its turn comes (the gate again). Whether the figures moved on.
fn refresh(reader: &Reader, memory: &Mutex<Memory>, ask: Result<RefreshAsk, PriceError>, wanted: &dyn Fn() -> bool) -> Result<bool, PriceError> {
    let ask = ask?;
    let epoch = {
        let mut m = lock(memory);
        if m.asking {
            return Err(under_way());
        }
        m.asking = true;
        m.epoch
    };
    let turn = Asking(memory);
    let read = read(reader, &ask, wanted, crate::hotkeys::now_ms());
    // An ask dropped while waiting its turn (the overlay hidden meanwhile) says so as the
    // widget would, not as the market window.
    let reading = read.map_err(|e| if e.kind == "hidden" { not_showing() } else { e })?;
    // Prices turned off while it was out (what was read forgotten, the reader off): the
    // answer is let go, not kept. (The reader still hands over an answer that lands after
    // that; it only doesn't keep it.)
    let landed = {
        let mut m = lock(memory);
        (m.epoch == epoch && reader.enabled()).then(|| m.land(reading))
    };
    drop(turn);
    landed.ok_or_else(a2tracker::off)
}

// ---------------------------------------------------------------- the widget's commands

/// A pin as the app's own item data has it (its name and grade, when the app has the item;
/// else A2-Tracker's, from the last refresh).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PinItem {
    pub item: u32,
    pub name: Option<String>,
    pub grade_class: Option<String>,
    pub known: bool,
}

/// What the widget (and its settings) are given. Nothing in it is asked of anyone.
#[derive(Debug, Clone, Serialize)]
pub struct PinsView {
    /// Prices are on (settings → general) and A2-Tracker is the source picked for them; the
    /// switch alone, and the picked source's name, to say which of the two it is; the widget
    /// is on (the overlay's widgets).
    pub enabled: bool,
    pub switch_on: bool,
    pub price_source_name: &'static str,
    pub widget_on: bool,
    /// The world a refresh asks about (the market window's: picked, else yours), if known.
    pub world: Option<u16>,
    pub world_name: Option<String>,
    pub pins: Vec<PinItem>,
    pub pins_most: usize,
    pub alerts: Vec<PriceAlert>,
    pub look: PinsLook,
    /// The last refresh's figures, and the one's before.
    pub last: Option<Reading>,
    pub before: Option<Reading>,
    /// A refresh is under way.
    pub asking: bool,
    /// What holds all asking back now (a 429's wait, a 403's refusal), if anything: the same
    /// as the market page is given it (`market_setup`).
    pub held: Option<PriceError>,
    pub now_ms: u64,
    /// How long an answer is served from memory (s), A2-Tracker's delay and when an ask is
    /// stale, as the reader has them.
    pub fresh_s: u64,
    pub chests: Vec<KinaChest>,
    pub link: &'static str,
}

fn view_of(app: &AppState) -> PinsView {
    let yours = crate::inspect::your_server(app);
    let (from, widget_on, picked, pins, alerts, look) = {
        let s = lock(&app.settings);
        (prices_from(&s), s.widgets.iter().any(|w| w == WIDGET), s.market_world, s.market_pins.clone(), s.market_alerts.clone(), s.market_pins_look.clone())
    };
    let (last, before, asking) = {
        let m = lock(&app.market_pins);
        (m.last.clone(), m.before.clone(), m.asking)
    };
    let held = app.a2tracker.hold();
    let world = a2tracker::world_for(None, picked, yours).ok();
    let read_name = |item: u32| last.iter().chain(before.iter()).flat_map(|r| r.items.iter()).find(|f| f.item == item && !f.name.is_empty()).map(|f| (f.name.clone(), f.grade.clone()));
    let pins = {
        let data = lock(&app.data);
        pins.iter()
            .map(|&item| match data.market_item(item) {
                Some(f) => PinItem { item, name: Some(f.name), grade_class: f.grade, known: true },
                None => {
                    let (name, grade) = read_name(item).unzip();
                    PinItem { item, name, grade_class: grade.flatten().and_then(|g| a2tracker::app_grade_name(&g)).map(str::to_string), known: false }
                }
            })
            .collect()
    };
    PinsView {
        enabled: from.enabled,
        switch_on: from.switch_on,
        price_source_name: from.name,
        widget_on,
        world,
        world_name: world.and_then(|w| crate::inspect::servers().iter().find(|(id, _)| *id == w).map(|(_, n)| n.clone())),
        pins,
        pins_most: PINS_MOST,
        alerts,
        look,
        last,
        before,
        asking,
        held,
        now_ms: crate::hotkeys::now_ms(),
        fresh_s: a2tracker::FRESH_S,
        chests: KINA_CHESTS.iter().map(|&(item, kinah)| KinaChest { item, kinah }).collect(),
        link: LINK,
    }
}

/// The widget's pins, alerts and look, with its last figures. Quick: nothing is asked of
/// anyone (its page asks for this as it loads, and when told something changed). Off the
/// main thread all the same: it takes the reader's lock, which an answer coming in holds a
/// moment.
#[tauri::command(async)]
pub fn market_pins_view(app: State<'_, Arc<AppState>>) -> PinsView {
    view_of(&app)
}

/// The widget's refresh: one request to A2-Tracker for the pins (or none, within 5 minutes
/// of the last read), off the main thread, only through the widget's gate. Answers with
/// the widget's figures, or why there are none new.
#[tauri::command]
pub async fn market_pins_refresh(app: State<'_, Arc<AppState>>) -> Result<PinsView, PriceError> {
    let app = Arc::clone(&app);
    let worker = Arc::clone(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let ask = may_ask_now(&worker).and_then(|()| ask_now(&worker));
        refresh(&worker.a2tracker, &worker.market_pins, ask, &|| may_ask_now(&worker).is_ok())
    })
    .await
    .map_err(|_| a2tracker::unfinished())??;
    Ok(view_of(&app))
}

/// What every page is told when the pins, the alerts or the look change.
#[derive(Debug, Clone, Serialize)]
struct Said {
    pins: Vec<u32>,
    alerts: Vec<PriceAlert>,
    look: PinsLook,
}

fn tell(handle: &AppHandle, app: &AppState) {
    let said = {
        let s = lock(&app.settings);
        Said { pins: s.market_pins.clone(), alerts: s.market_alerts.clone(), look: s.market_pins_look.clone() }
    };
    let _ = handle.emit(EVENT, said);
}

/// Pins an item to the widget or takes its pin off (📌 in the market window; kept in the
/// settings, on this computer only). Asks nothing of anyone. Answers with the pins now.
#[tauri::command]
pub fn set_market_pin(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, on: bool) -> Result<Vec<u32>, String> {
    let item = u32::try_from(item).map_err(|_| "that isn't an item ID".to_string())?;
    let list = {
        let mut s = lock(&app.settings);
        if pin(&mut s.market_pins, item, on)? {
            s.save(&app.config_dir);
        }
        s.market_pins.clone()
    };
    tell(&handle, &app);
    Ok(list)
}

/// Moves a pin up (`by` below 0) or down the widget's rows.
#[tauri::command]
pub fn move_market_pin(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, by: i64) -> Result<Vec<u32>, String> {
    let item = u32::try_from(item).map_err(|_| "that isn't an item ID".to_string())?;
    let by = by.clamp(-(PINS_MOST as i64), PINS_MOST as i64);
    let list = {
        let mut s = lock(&app.settings);
        if move_pin(&mut s.market_pins, item, by) {
            s.save(&app.config_dir);
        }
        s.market_pins.clone()
    };
    tell(&handle, &app);
    Ok(list)
}

/// Sets your price alert on an item (both none: clears it); kept in the settings, never
/// shared. Answers with the alerts now.
#[tauri::command]
pub fn set_market_alert(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, below: Option<i64>, above: Option<i64>) -> Result<Vec<PriceAlert>, String> {
    let item = u32::try_from(item).map_err(|_| "that isn't an item ID".to_string())?;
    let price = |n: Option<i64>| n.map(|n| u64::try_from(n).map_err(|_| NOT_A_PRICE.to_string())).transpose();
    let (below, above) = (price(below)?, price(above)?);
    let list = {
        let mut s = lock(&app.settings);
        if alert_set(&mut s.market_alerts, item, below, above)? {
            s.save(&app.config_dir);
        }
        s.market_alerts.clone()
    };
    tell(&handle, &app);
    Ok(list)
}

/// The widget's look (its settings beside it); a sound file that isn't there plays the chime.
#[tauri::command]
pub fn set_market_pins_look(handle: AppHandle, app: State<'_, Arc<AppState>>, look: PinsLook) -> PinsLook {
    let mut look = look.sanitized();
    if !crate::sounds::is_sound(&app.config_dir, &look.sound_choice) {
        look.sound_choice = crate::sounds::CHIME.into();
    }
    {
        let mut s = lock(&app.settings);
        s.market_pins_look = look.clone();
        s.save(&app.config_dir);
    }
    tell(&handle, &app);
    look
}

/// The world the market window shows changed: the widget's next refresh asks about it (what
/// it shows stays the last refresh's, of the world it was for). Every page told.
pub fn world_changed(handle: &AppHandle, app: &AppState) {
    tell(handle, app);
}

/// A2-Tracker's prices on or off (off too when another source is picked), by whatever set
/// them (the switch, the pick, a setup taken in, a reset: all through
/// [`crate::prices::settle`]): the reader as they are now (off, all it read forgotten and
/// asks waiting give up), the widget's figures forgotten too when off, and every page told.
/// (The market window is told by the caller: `market-prices`, `market-price-source`.)
pub fn prices_switched(handle: &AppHandle, app: &AppState, on: bool) {
    switch(&app.a2tracker, &app.market_pins, on);
    tell(handle, app);
}

/// [`prices_switched`]'s own part: the reader first, then the widget's memory, so that a
/// refresh landing between the two finds the reader off.
fn switch(reader: &Reader, memory: &Mutex<Memory>, on: bool) {
    reader.set_enabled(on);
    if !on {
        lock(memory).forget();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::time::Duration;

    use crate::a2tracker::{Reply, Transport};

    const WORLD: u16 = 1301;
    const PIN_A: u32 = 100_000_001;
    const PIN_B: u32 = 100_000_002;
    const PIN_C: u32 = 100_000_003;

    // Made-up answers in A2-Tracker's shapes (names, prices and times invented).
    fn list_body(price_a: &str) -> String {
        format!(
            r#"{{"ok":true,"total":5,"page":1,"limit":50,"pages":1,"serverId":"1301","items":[
              {{"itemId":100000001,"name":"Testblade","grade":"Legend","price":"{price_a}","listings":"4","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","currency":"Kinah","marketKind":"items","pool":{{"median":"1500.5","min":"900","max":"3000","servers":4}}}},
              {{"itemId":100000002,"name":"Testpebble","price":null,"listings":null,"priceStatus":"awaiting_prices","priceObservedAt":null,"currency":"Kinah","marketKind":"items","pool":null}},
              {{"itemId":516130001,"name":"Made-up chest L","price":"500.0000","listings":"2","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","currency":null,"marketKind":"kina-chests","pool":null}},
              {{"itemId":516140001,"name":"Made-up chest M","price":"110.0000","listings":"2","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","currency":null,"marketKind":"kina-chests","pool":null}},
              {{"itemId":516150001,"name":"Made-up chest S","price":"23.0000","listings":"2","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","currency":null,"marketKind":"kina-chests","pool":null}}
            ],"facets":{{}},"pool":{{"worldMarketId":"9","label":"Made-up pool","servers":4,"minServers":2}},"priceDelaySec":300}}"#
        )
    }

    fn board_body(with_chests: bool) -> String {
        let chests = if with_chests {
            r#",{"itemId":516130001,"name":"Made-up chest L","marketKind":"kina-chests","currency":null,"yours":{"price":"480","listings":"1","observedAt":"2026-01-02T03:00:00Z"}},
               {"itemId":516140001,"name":"Made-up chest M","marketKind":"kina-chests","yours":{"price":"100","listings":"1","observedAt":"2026-01-02T03:00:00Z"}},
               {"itemId":516150001,"name":"Made-up chest S","marketKind":"kina-chests","yours":null}"#
        } else {
            ""
        };
        format!(
            r#"{{"ok":true,"serverId":"1301","worldMarketLabel":"Made-up pool","groupServers":[1301,1302],"worldMarket":{{"open":true,"feeRate":"0.5"}},"delaySeconds":300,"staleAfterSeconds":600,"items":[
              {{"itemId":100000001,"name":"Testblade","grade":"Legend","marketKind":"items","currency":"Kinah","yours":{{"price":"1200","listings":"3","observedAt":"2026-01-02T03:00:00Z"}},"group":{{"min":"950","median":"1100","max":"2000","servers":2,"listings":9}},"world":{{"price":"1050","listings":"5","observedAt":"2026-01-02T03:00:00Z"}}}},
              {{"itemId":100000077,"name":"Testother","yours":null}}{chests}
            ]}}"#
        )
    }

    /// A stand-in for the network: the replies queued, else a good answer for the route;
    /// each address asked noted.
    #[derive(Default)]
    struct Fake {
        replies: Mutex<VecDeque<Reply>>,
        asked: Mutex<Vec<String>>,
        board_chests: bool,
        /// Met twice by each request, if set: once as it goes out, once before it answers
        /// (for a test to do something while it's out).
        out: Option<Arc<std::sync::Barrier>>,
    }

    impl Fake {
        fn calls(&self) -> usize {
            lock(&self.asked).len()
        }
        fn urls(&self) -> Vec<String> {
            lock(&self.asked).clone()
        }
    }

    impl Transport for Arc<Fake> {
        fn get(&self, url: &str) -> Result<Reply, PriceError> {
            // (Two reads never in the same millisecond: each has its own fetch time.)
            std::thread::sleep(Duration::from_millis(3));
            lock(&self.asked).push(url.to_string());
            if let Some(out) = &self.out {
                out.wait();
                out.wait();
            }
            let body = if url.contains("servercompare") { board_body(self.board_chests) } else { list_body("1000.0000") };
            Ok(lock(&self.replies).pop_front().unwrap_or(Reply { status: 200, retry_after: None, data_source: None, body: body.into_bytes() }))
        }
    }

    fn reader(fake: &Arc<Fake>, fresh: Duration) -> Reader {
        Reader::for_tests(Box::new(Arc::clone(fake)), fresh, None)
    }

    fn yes() -> bool {
        true
    }

    fn ask(pins: &[u32], board: bool, kina: bool) -> Result<RefreshAsk, PriceError> {
        Ok(RefreshAsk { world: WORLD, pins: pins.to_vec(), board, kina })
    }

    fn scratch(what: &str) -> std::path::PathBuf {
        static MADE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("glass-cannon-pins-{what}-{}-{}-{}", std::process::id(), crate::hotkeys::now_ms(), MADE.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_widgets_gate_asks_nothing_unless_prices_the_overlay_and_the_widget_are_on() {
        assert_eq!(may_ask(false, true, true).unwrap_err().kind, "off");
        assert_eq!(may_ask(true, false, true).unwrap_err().kind, "hidden");
        assert_eq!(may_ask(true, true, false).unwrap_err().kind, "hidden");
        assert!(may_ask(true, true, true).is_ok());
        // Each refused click asks nothing and changes nothing.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        for gate in [may_ask(false, true, true), may_ask(true, false, true), may_ask(true, true, false)] {
            let refused = refresh(&r, &memory, gate.and_then(|()| ask(&[PIN_A], false, true)), &yes).unwrap_err();
            assert!(["off", "hidden"].contains(&refused.kind));
        }
        assert_eq!(fake.calls(), 0);
        {
            let m = lock(&memory);
            assert!(m.last.is_none() && !m.asking);
        }
        // An ask whose turn comes after the overlay was hidden is dropped, unasked, and says
        // so as the widget would.
        let dropped = refresh(&r, &memory, ask(&[PIN_A], false, false), &|| false).unwrap_err();
        assert_eq!((dropped.kind, fake.calls()), ("hidden", 0));
        assert!(dropped.message.contains("overlay"), "{}", dropped.message);
        // Nothing pinned and no Kina row: nothing to ask for.
        assert_eq!(refresh(&r, &memory, ask(&[], false, false), &yes).unwrap_err().kind, "no_pins");
        assert_eq!(fake.calls(), 0);
    }

    #[test]
    fn one_request_a_refresh_by_the_list_unless_the_world_column_wants_the_board() {
        // The list by ID: the pins (their order kept on the widget, by ID in the address),
        // with the chests in the same request when the Kina row is on.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        assert_eq!(refresh(&r, &memory, ask(&[PIN_B, PIN_A, PIN_C], false, true), &yes), Ok(true));
        assert_eq!(fake.calls(), 1);
        let url = &fake.urls()[0];
        assert!(url.starts_with("https://a2-tracker.com/api.database.ashx?server=1301&page=1&limit=50"), "{url}");
        assert!(url.contains("&priced=all") && url.ends_with("&ids=100000001,100000002,100000003,516130001,516140001,516150001"), "{url}");
        let m = lock(&memory);
        let last = m.last.as_ref().unwrap();
        assert_eq!((last.route, last.world, last.asked.clone()), ("list", WORLD, vec![PIN_B, PIN_A, PIN_C]));
        // The answer's order is the pins': a pin the answer leaves out has no figures.
        assert_eq!(last.items.iter().map(|f| f.item).collect::<Vec<_>>(), [PIN_B, PIN_A]);
        let a = &last.items[1];
        assert_eq!((a.server, a.listings, a.median, a.cheapest, a.pool_servers, a.world), (Some(1000), Some(4), Some(1501), Some(900), Some(4), None));
        // No data stays none, never 0.
        assert_eq!((last.items[0].server, last.items[0].median), (None, None));
        let chests = last.chests.as_ref().unwrap();
        assert_eq!(chests.iter().map(|c| (c.item, c.price, c.chest_kinah)).collect::<Vec<_>>(), [(516130001, Some(500), Some(10_000_000)), (516140001, Some(110), Some(2_000_000)), (516150001, Some(23), Some(400_000))]);
        assert!(chests.iter().all(|c| c.market_kind.as_deref() == Some("kina-chests") && c.currency.is_none()));
        drop(m);

        // The "world" column: the board, instead (never both), its chests riding along.
        let fake = Arc::new(Fake { board_chests: true, ..Fake::default() });
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A, PIN_B], true, true), &yes), Ok(true));
        assert_eq!(fake.urls(), ["https://a2-tracker.com/api.servercompare.ashx?server=1301"]);
        let m = lock(&memory);
        let last = m.last.as_ref().unwrap();
        assert_eq!((last.route, last.stale_after_s), ("board", 600));
        let a = &last.items[0];
        assert_eq!((a.server, a.world, a.median, a.cheapest, a.pool_servers), (Some(1200), Some(1050), Some(1100), Some(950), Some(2)));
        assert_eq!(last.items.len(), 1, "a pin not on the board has no figures");
        assert_eq!(last.chests.as_ref().unwrap().iter().map(|c| c.price).collect::<Vec<_>>(), [Some(480), Some(100), None]);
        drop(m);

        // A board without the chests: one more request for them, and only with the Kina row.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        refresh(&r, &memory, ask(&[PIN_A], true, false), &yes).unwrap();
        assert_eq!(fake.calls(), 1);
        assert!(lock(&memory).last.as_ref().unwrap().chests.is_none());
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        refresh(&r, &memory, ask(&[PIN_A], true, true), &yes).unwrap();
        let urls = fake.urls();
        assert_eq!(urls.len(), 2);
        assert!(urls[0].contains("servercompare") && urls[1].ends_with("&ids=516130001,516140001,516150001"), "{urls:?}");
        assert_eq!(lock(&memory).last.as_ref().unwrap().chests.as_ref().unwrap().len(), 3);
    }

    #[test]
    fn a_click_within_five_minutes_asks_nothing_and_moves_nothing() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes), Ok(true));
        let first = lock(&memory).last.clone().unwrap();
        assert!(!first.cached);
        // Clicked again: from memory, no request; the same figures, nothing moved to before.
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes), Ok(false));
        assert_eq!(fake.calls(), 1);
        let m = lock(&memory);
        let again = m.last.as_ref().unwrap();
        assert!(again.cached && m.before.is_none());
        assert_eq!((again.seq, again.fetched_ms), (first.seq, first.fetched_ms));
    }

    #[test]
    fn a_hold_is_kept_and_the_button_asks_nothing_meanwhile() {
        let fake = Arc::new(Fake::default());
        lock(&fake.replies).push_back(Reply { status: 429, retry_after: Some("120".into()), data_source: None, body: br#"{"ok":false,"error":"rate_limited"}"#.to_vec() });
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        let e = refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap_err();
        assert_eq!((e.kind, e.wait_s), ("wait", Some(120)));
        let held = r.hold().unwrap();
        assert_eq!(held.kind, "wait");
        // Clicked during the wait: nothing asked, the wait said again.
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap_err().kind, "wait");
        assert_eq!(fake.calls(), 1);
        // A refusal: its ref kept to show.
        let fake = Arc::new(Fake::default());
        lock(&fake.replies).push_back(Reply { status: 403, retry_after: None, data_source: None, body: br#"{"ok":false,"error":"access_restricted","ref":"MADEUP-1"}"#.to_vec() });
        let r = reader(&fake, Duration::from_secs(300));
        let e = refresh(&r, &memory, ask(&[PIN_A], true, false), &yes).unwrap_err();
        assert_eq!((e.kind, e.reference.as_deref()), ("refused", Some("MADEUP-1")));
        assert_eq!(r.hold().unwrap().reference.as_deref(), Some("MADEUP-1"));
        assert!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).is_err());
        assert_eq!(fake.calls(), 1);
        // One refresh at a time: a second click while one is under way asks nothing.
        lock(&memory).asking = true;
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap_err().kind, "busy");
        assert!(lock(&memory).asking, "the one under way still holds its turn");
    }

    #[test]
    fn before_moves_only_on_a_refresh_of_the_widget() {
        let fresh = Duration::from_millis(400);
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, fresh);
        let memory = Mutex::new(Memory::default());
        refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap();
        let first = lock(&memory).last.clone().unwrap();
        // The market window reads the same address later (its own request): the widget's
        // figures don't move with it.
        std::thread::sleep(fresh + Duration::from_millis(50));
        lock(&fake.replies).push_back(Reply { status: 200, retry_after: None, data_source: None, body: list_body("1100.0000").into_bytes() });
        let asked = r.by_ids(WORLD, &[PIN_A]).unwrap();
        let window = r.list(&asked, &yes).unwrap();
        assert_eq!(fake.calls(), 2);
        {
            let m = lock(&memory);
            assert_eq!(m.last.as_ref().unwrap().fetched_ms, first.fetched_ms);
            assert!(m.before.is_none());
        }
        // The widget's next click shows that answer (the same memory, no request), and only
        // now is the first refresh's the one before.
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes), Ok(true));
        assert_eq!(fake.calls(), 2);
        let m = lock(&memory);
        let (last, before) = (m.last.as_ref().unwrap(), m.before.as_ref().unwrap());
        assert_eq!((last.fetched_ms, last.items[0].server, last.seq), (window.meta.fetched_ms, Some(1100), first.seq + 1));
        assert_eq!((before.fetched_ms, before.items[0].server), (first.fetched_ms, Some(1000)));
        drop(m);
        // Forgotten when prices go off.
        let mut m = lock(&memory);
        m.forget();
        assert!(m.last.is_none() && m.before.is_none());
    }

    #[test]
    fn a_refusal_of_the_widgets_counts_as_any_other() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        let no = || Reply { status: 403, body: br#"{"ok":false,"error":"access_restricted","ref":"0000-made-up"}"#.to_vec(), ..Reply::default() };
        for (board, route) in [(false, "list"), (true, "board")] {
            let fake = Arc::new(Fake::default());
            let r = reader(&fake, Duration::from_secs(300));
            lock(&fake.replies).push_back(no());
            let e = refresh(&r, &memory, ask(&[PIN_A], board, true), &yes).unwrap_err();
            let refusal = e.refusal.as_ref().unwrap();
            assert_eq!((e.kind, e.wait_s, e.reference.as_deref(), refusal.step, refusal.route), ("refused", Some(60), Some("0000-made-up"), 1, Some(route)));
            // What its view is given from then on, and the market page: the same refusal. The
            // next click asks nothing.
            assert_eq!(r.hold().unwrap().refusal, e.refusal);
            assert_eq!(refresh(&r, &memory, ask(&[PIN_B], board, true), &yes).unwrap_err().kind, "refused");
            assert_eq!(fake.calls(), 1, "one request, not the chests' after it");
        }
        // Refused at the chests' list, after the board: told beside the board's figures.
        refresh(&r, &memory, ask(&[PIN_A], true, false), &yes).unwrap();
        lock(&fake.replies).push_back(no());
        refresh(&r, &memory, ask(&[PIN_A], true, true), &yes).unwrap();
        let m = lock(&memory);
        let e = m.last.as_ref().unwrap().chests_error.as_ref().unwrap();
        assert_eq!((e.kind, e.refusal.as_ref().unwrap().route), ("refused", Some("list")));
        assert_eq!(fake.calls(), 2);
    }

    #[test]
    fn nothing_of_a_refresh_is_written_to_disk() {
        let dir = scratch("disk");
        let fake = Arc::new(Fake::default());
        let r = Reader::for_tests(Box::new(Arc::clone(&fake)), Duration::from_secs(300), Some(dir.join("a2tracker-hold.json")));
        let memory = Mutex::new(Memory::default());
        refresh(&r, &memory, ask(&[PIN_A, PIN_B], false, true), &yes).unwrap();
        refresh(&r, &memory, ask(&[PIN_A], true, true), &yes).unwrap();
        assert_eq!(fake.calls(), 3);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "nothing written");
        // Nor in the settings: they have no place for figures.
        let saved = serde_json::to_string(&crate::store::Settings::default()).unwrap();
        assert!(!saved.contains("Testblade") && !saved.contains("fetched_ms"));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_refresh_out_when_prices_go_off_lands_nothing() {
        // The request is out; prices are turned off meanwhile (the reader off, the widget's
        // memory forgotten), then its answer comes: it isn't kept anywhere.
        for board in [false, true] {
            let out = Arc::new(std::sync::Barrier::new(2));
            let fake = Arc::new(Fake { out: Some(Arc::clone(&out)), ..Fake::default() });
            let r = reader(&fake, Duration::from_secs(300));
            let memory = Mutex::new(Memory::default());
            let said = std::thread::scope(|scope| {
                let clicked = scope.spawn(|| refresh(&r, &memory, ask(&[PIN_A], board, false), &yes));
                out.wait();
                switch(&r, &memory, false);
                out.wait();
                clicked.join().unwrap()
            });
            assert_eq!(said.unwrap_err().kind, "off");
            assert_eq!(fake.calls(), 1);
            {
                let m = lock(&memory);
                assert!(m.last.is_none() && m.before.is_none() && !m.asking, "nothing landed");
            }
        }
        // Forgotten alone (prices back on before the answer came): still nothing lands.
        let out = Arc::new(std::sync::Barrier::new(2));
        let fake = Arc::new(Fake { out: Some(Arc::clone(&out)), ..Fake::default() });
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        let said = std::thread::scope(|scope| {
            let clicked = scope.spawn(|| refresh(&r, &memory, ask(&[PIN_A], false, false), &yes));
            out.wait();
            switch(&r, &memory, false);
            switch(&r, &memory, true);
            out.wait();
            clicked.join().unwrap()
        });
        assert_eq!(said.unwrap_err().kind, "off");
        {
            let m = lock(&memory);
            assert!(m.last.is_none() && !m.asking);
        }
        // Prices on, nothing switched: it lands as ever.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        switch(&r, &memory, true);
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes), Ok(true));
        // Switched off: the reader off and the figures forgotten; a click asks nothing.
        switch(&r, &memory, false);
        {
            let m = lock(&memory);
            assert!(m.last.is_none() && m.before.is_none());
        }
        assert!(r.hold().is_none());
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap_err().kind, "off");
        assert_eq!(fake.calls(), 1);
    }

    #[test]
    fn another_source_picked_the_widget_asks_nothing_and_forgets() {
        let mut s = crate::store::Settings::default();
        assert_eq!(prices_from(&s), Prices { enabled: true, switch_on: true, name: "A2-Tracker" });
        s.market_price_source = crate::prices::NOBODY.into();
        let yours = prices_from(&s);
        assert_eq!(yours, Prices { enabled: false, switch_on: true, name: "Your prices" });
        s.market_prices = false;
        assert_eq!(prices_from(&s), Prices { enabled: false, switch_on: false, name: "Your prices" });
        s.market_price_source = a2tracker::INFO.id.into();
        assert_eq!(prices_from(&s), Prices { enabled: false, switch_on: false, name: "A2-Tracker" });

        // Figures read, then the other source picked: they're gone, a click asks nothing.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap();
        switch(&r, &memory, yours.enabled);
        {
            let m = lock(&memory);
            assert!(m.last.is_none() && m.before.is_none());
        }
        let e = refresh(&r, &memory, may_ask(yours.enabled, true, true).and_then(|()| ask(&[PIN_A], false, false)), &yes).unwrap_err();
        assert_eq!((e.kind, fake.calls()), ("off", 1));
        // Not even past its own gate: the reader itself is off.
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes).unwrap_err().kind, "off");
        assert_eq!(fake.calls(), 1);
    }

    #[test]
    fn an_older_answer_never_becomes_the_newest() {
        // Pin A, click; pin B, click; take B off, click: the answer for A alone is the one
        // read at the first click, still kept. It's what's shown, but it isn't new figures:
        // the one before stays, and nothing is counted as a refresh to check alerts for.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Duration::from_secs(300));
        let memory = Mutex::new(Memory::default());
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes), Ok(true));
        let first = lock(&memory).last.clone().unwrap();
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A, PIN_B], false, false), &yes), Ok(true));
        let second = lock(&memory).last.clone().unwrap();
        assert!(second.fetched_ms > first.fetched_ms);
        assert_eq!(refresh(&r, &memory, ask(&[PIN_A], false, false), &yes), Ok(false));
        assert_eq!(fake.calls(), 2);
        let m = lock(&memory);
        let (last, before) = (m.last.as_ref().unwrap(), m.before.as_ref().unwrap());
        assert!(last.cached);
        assert_eq!((last.fetched_ms, last.seq, last.asked.clone()), (first.fetched_ms, second.seq, vec![PIN_A]));
        assert_eq!((before.fetched_ms, before.seq), (first.fetched_ms, first.seq));
        drop(m);
        // Another world's answer is new figures, however old.
        let mut other = first.clone();
        other.world = 2503;
        other.fetched_ms = 1;
        assert!(lock(&memory).land(other));
    }

    #[test]
    fn pins_are_valid_once_each_and_capped() {
        let mut list = Vec::new();
        assert_eq!(pin(&mut list, PIN_A, true), Ok(true));
        assert_eq!(pin(&mut list, PIN_A, true), Ok(false));
        assert!(pin(&mut list, 0, true).is_err());
        assert_eq!(pin(&mut list, PIN_B, true), Ok(true));
        assert_eq!(pin(&mut list, PIN_A, false), Ok(true));
        assert_eq!(list, [PIN_B]);
        let mut full: Vec<u32> = (1..=PINS_MOST as u32).collect();
        assert!(pin(&mut full, 999, true).unwrap_err().contains("20 pins"));
        assert_eq!(full.len(), PINS_MOST);
        assert_eq!(pins_clean(vec![3, 0, 1, 3, 2]), [3, 1, 2]);
        assert_eq!(pins_clean((1..=40).collect()).len(), PINS_MOST);
        // Moved up and down, within the list.
        let mut l = vec![1, 2, 3, 4];
        assert!(move_pin(&mut l, 3, -1));
        assert_eq!(l, [1, 3, 2, 4]);
        assert!(move_pin(&mut l, 1, 9));
        assert_eq!(l, [3, 2, 4, 1]);
        assert!(!move_pin(&mut l, 3, -1) && !move_pin(&mut l, 77, 1));
    }

    #[test]
    fn alerts_are_whole_prices_one_an_item_and_capped() {
        let mut list = Vec::new();
        assert_eq!(alert_set(&mut list, PIN_A, Some(900), None), Ok(true));
        assert_eq!(alert_set(&mut list, PIN_A, Some(900), None), Ok(false));
        assert_eq!(alert_set(&mut list, PIN_A, Some(800), Some(2000)), Ok(true));
        assert_eq!(list, [PriceAlert { item: PIN_A, below: Some(800), above: Some(2000) }]);
        assert!(alert_set(&mut list, PIN_B, Some(0), None).is_err());
        assert!(alert_set(&mut list, PIN_B, None, Some(PRICE_MOST + 1)).is_err());
        assert!(alert_set(&mut list, 0, Some(5), None).is_err());
        // Both set: a band, "at or below" under "at or above"; else every price meets one.
        assert_eq!(alert_set(&mut list, PIN_B, Some(1000), Some(500)), Err(NOT_A_BAND.to_string()));
        assert_eq!(alert_set(&mut list, PIN_B, Some(700), Some(700)), Err(NOT_A_BAND.to_string()));
        assert!(!list.iter().any(|a| a.item == PIN_B), "refused, not kept");
        assert_eq!(alert_set(&mut list, PIN_A, Some(2000), Some(800)), Err(NOT_A_BAND.to_string()));
        assert_eq!(list, [PriceAlert { item: PIN_A, below: Some(800), above: Some(2000) }], "the one set stays as it was");
        // Both cleared: gone.
        assert_eq!(alert_set(&mut list, PIN_A, None, None), Ok(true));
        assert!(list.is_empty());
        assert_eq!(alert_set(&mut list, PIN_A, None, None), Ok(false));
        let mut full: Vec<PriceAlert> = (1..=ALERTS_MOST as u32).map(|i| PriceAlert { item: i, below: Some(1), above: None }).collect();
        assert!(alert_set(&mut full, 9999, Some(1), None).is_err());
        assert_eq!(alert_set(&mut full, 1, None, Some(5)), Ok(true), "one already there can change");
        let kept = alerts_clean(vec![
            PriceAlert { item: 7, below: Some(0), above: None },
            PriceAlert { item: 8, below: Some(10), above: Some(PRICE_MOST + 1) },
            PriceAlert { item: 8, below: Some(99), above: None },
            PriceAlert { item: 0, below: Some(10), above: None },
            PriceAlert { item: 9, below: Some(500), above: Some(400) },
        ]);
        assert_eq!(kept, [PriceAlert { item: 8, below: Some(10), above: None }]);
    }

    #[test]
    fn an_old_or_hand_edited_settings_file_loads_and_pins_and_alerts_stay_yours() {
        let dir = scratch("settings");
        let load = |json: &str| {
            std::fs::write(dir.join("settings.json"), json).unwrap();
            crate::store::Settings::load(&dir)
        };
        // A file from before the widget: none of it, the widget off, the rest as it was.
        let s = load(r#"{"market_world":1301,"market_favourites":[100000001],"hide_after_s":30,"widgets":["meter"]}"#);
        assert!(s.market_pins.is_empty() && s.market_alerts.is_empty());
        assert_eq!(s.market_pins_look, PinsLook::default());
        assert_eq!((s.market_world, s.hide_after_s, s.market_favourites.clone(), s.widgets.clone()), (Some(1301), 30, vec![100000001], vec!["meter".to_string()]));
        assert!(!crate::store::Settings::default().widgets.contains(&WIDGET.to_string()), "off until turned on");
        assert!(crate::widgets::WIDGETS.contains(&WIDGET));
        // Hand-edited: what can't be read is left out, not the file.
        let s = load(
            r#"{"market_pins":[100000001,"x",0,-5,4294967296,100000002,100000001],
                "market_alerts":[{"item":100000001,"below":900},{"item":"x","below":1},{"item":100000002,"below":0,"above":null},{"item":100000001,"above":5}],
                "market_pins_look":{"rows":99,"sound_choice":"../evil.wav","world":true},"hide_after_s":30}"#,
        );
        assert_eq!(s.market_pins, [100000001, 100000002]);
        assert_eq!(s.market_alerts, [PriceAlert { item: 100000001, below: Some(900), above: None }]);
        assert_eq!((s.market_pins_look.rows, s.market_pins_look.sound_choice.as_str(), s.market_pins_look.world, s.market_pins_look.server), (20, "chime", true, true));
        assert_eq!(s.hide_after_s, 30);
        assert_eq!(load(r#"{"market_pins_look":{"sound_choice":"builtin:sound-03"}}"#).market_pins_look.sound_choice, "builtin:sound-03");
        assert!(load(r#"{"market_pins":"100000001","market_alerts":{}}"#).market_pins.is_empty());
        // Saved and read back the same.
        s.save(&dir);
        let back = crate::store::Settings::load(&dir);
        assert_eq!((back.market_pins, back.market_alerts, back.market_pins_look), (s.market_pins.clone(), s.market_alerts.clone(), s.market_pins_look.clone()));
        // Never in a shared setup (the look is, as any widget's).
        let mut mine = crate::store::Settings::default();
        mine.market_pins = vec![100000001];
        mine.market_alerts = vec![PriceAlert { item: 100000001, below: Some(12345), above: None }];
        mine.market_pins_look.kina = true;
        let file = crate::setup::shared(&mine, serde_json::json!({}), &crate::setup::PARTS.map(String::from), None);
        let text = serde_json::to_string(&file).unwrap();
        assert!(!text.contains("market_pins\"") && !text.contains("market_alerts") && !text.contains("100000001") && !text.contains("12345"), "{text}");
        assert!(text.contains("market_pins_look"));
        std::fs::remove_dir_all(dir).ok();
    }
}
