//! A2-Tracker's prices in the market window: its public guest view of the trade broker (the
//! lowest ask each item has on a world, 5 minutes delayed), read under the written licence
//! A2-Tracker gave Glass Cannon (see THIRD_PARTY.md).
//!
//! This is one more thing the app goes online for, and only when you do something in the
//! market window's [market] or [favourites] tab with prices on: a search, a page, a sort or a
//! filter, a world, "current asks" or "whole catalogue", an item opened, the favourites shown
//! (one list for them all, by ID: [`favourite_ids`]). Nothing is asked when its page
//! loads, while the window is hidden, or on a timer, and nothing is fetched ahead. Turned off
//! (settings → general), nothing is asked of A2-Tracker at all and what was read is
//! forgotten. Nothing of it is written to disk or goes in a shared setup.
//!
//! Three routes, plain GETs answered in JSON, under the app's own name ([`USER_AGENT`]), with
//! no cookies, Referer or Origin: the list (`/api.database.ashx`), one item on every world
//! (`/api.serverprices.ashx`) and one item's price history (`/api.history.ashx`). The limits
//! agreed with A2-Tracker are kept here, where a page can't get round them:
//! - one request at a time across all three, at least [`GAP`] after the last one ended; an
//!   address asked again while it's under way, or waiting its turn, waits for that answer
//!   rather than asking twice; at most [`QUEUE_MOST`] wait their turn, and a newer ask
//!   takes the oldest one's place (that one is told so and asks nothing);
//! - every answer kept [`FRESH`] (5 minutes) by its address, and served from memory then;
//! - a 429 stops all asking for its Retry-After, in full (see [`retry_after_s`]); a 403 for
//!   [`REFUSED_FOR`], keeping its ref to show; both are kept across a restart ([`HOLD_FILE`]);
//!   a busy history (503 `history_busy`) holds that address for [`BUSY_HOLD`]. The reader
//!   never asks again by itself;
//! - a connection is kept between requests only while it's in use: A2-Tracker closes one
//!   that has been quiet a while, and a request made on a closed one fails at once without
//!   being sent, so one quiet for [`QUIET_MOST`] isn't used again and the next request
//!   opens its own. A request that fails is not made again here (the HTTP library may
//!   itself send a GET once more when a connection it had just used is reset under it;
//!   keeping only a connection in use makes that rare);
//! - an ask waiting its turn is dropped, unasked, if the market window was hidden meanwhile.
//!
//! While asking can't be done (held, refused, busy, unreachable), an answer read before (at
//! most [`KEEP_OLD`] ago) is served instead, marked as such with why.
//!
//! The answers are read leniently into our own shapes (unknown fields ignored, missing ones
//! left out): prices and counts come as decimal strings ("400000.0000") and are read exactly
//! into whole numbers (see [`decimal`]); a price that is missing, or an item still
//! `awaiting_prices`, is no price (null), never 0. Times come with an offset (+09:00 or Z) and
//! are read into Unix milliseconds ([`epoch_ms`]). The site's own icons aren't used (pages
//! load no remote images): the page asks the app's own by item ID (`market_icon`).

use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt::Write as _;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::inspect::{region, servers};
use crate::{lock, AppState, MARKET};

/// A2-Tracker's site: the three routes and the pages linked to are on it, nowhere else.
const ORIGIN: &str = "https://a2-tracker.com";
/// Who asks, as the licence has it: the app's name and version, in the form A2-Tracker lets
/// through, and nothing that pretends to be a browser.
pub const USER_AGENT: &str = concat!("Mozilla/5.0 (compatible; glass-cannon/", env!("CARGO_PKG_VERSION"), ")");
/// Items a page of the list holds (as A2-Tracker's own list).
pub const PER_PAGE: u32 = 50;
/// How long an answer is served from memory without asking again.
const FRESH: Duration = Duration::from_secs(300);
/// How long an answer is kept to show, marked, when asking again can't be done.
const KEEP_OLD: Duration = Duration::from_secs(1800);
/// Answers kept at most (the oldest goes first).
const KEPT_MOST: usize = 48;
/// The least time between the end of one request and the start of the next.
const GAP: Duration = Duration::from_secs(1);
/// Asks waiting for their turn at most; a newer one takes the oldest one's place.
const QUEUE_MOST: usize = 3;
/// Asks waiting at all (their turn, or another's answer to the same address) at most; past
/// this an ask is told to try again, so a stuck site can't hold many threads.
const PARKED_MOST: usize = 8;
/// The longest an ask waits for its turn.
const TURN_MOST: Duration = Duration::from_secs(40);
/// A connection not used for this long isn't used again: A2-Tracker closes a quiet one
/// after a while (two minutes or so), and a request made on a closed one fails at once,
/// without being sent.
const QUIET_MOST: Duration = Duration::from_secs(20);
/// The longest answer read (a month's history is a few hundred kilobytes).
const ANSWER_LIMIT: u64 = 4 << 20;
/// A 429's wait when it has no Retry-After.
const WAIT_UNSAID_S: u64 = 60;
/// A 429's wait when its Retry-After can't be read (not seconds, nor a date in the form
/// [`http_date_ms`] reads): long, on the safe side.
const WAIT_UNREAD_S: u64 = 900;
/// A 429's wait at least, whatever its Retry-After says; and the longest one held, a
/// century (as good as for ever: a wait past it, or a number too big to read, is this).
const WAIT_LEAST_S: u64 = 5;
const WAIT_EVER_S: u64 = 100 * 365 * 86_400;
/// The file, in the app's folder, that keeps a 429's or a 403's hold across a restart: its
/// kind and when it ends, nothing of A2-Tracker's data.
const HOLD_FILE: &str = "a2tracker-hold.json";
/// How long nothing is asked after A2-Tracker refused a request (403).
const REFUSED_FOR: Duration = Duration::from_secs(3600);
/// How long a history that was busy (503) isn't asked again: the page asks once more after
/// it (A2-Tracker asks for 30 to 60 s).
const BUSY_HOLD: Duration = Duration::from_secs(45);
/// A2-Tracker's delay and when a price counts as stale, when an answer doesn't say.
const DELAY_S: u64 = 300;
const STALE_AFTER_S: u64 = 900;
/// The longest search sent.
const QUERY_MOST: usize = 48;
/// The last page and the highest level asked for.
const PAGE_MOST: i64 = 1000;
const LEVEL_MOST: i64 = 200;
/// The histories A2-Tracker gives, in days.
pub const DAYS: [i64; 3] = [1, 7, 30];
/// The list's orders (A2-Tracker's own: "observed" is when the price was last seen).
pub const SORTS: [&str; 8] = ["name", "price", "listings", "observed", "grade", "level", "rarity", "type"];
pub const DIRS: [&str; 2] = ["asc", "desc"];
/// Only the items with a current ask, or the whole catalogue.
pub const PRICED: [&str; 2] = ["current", "all"];
/// Items one list asks for by ID at most (its `ids`, as A2-Tracker takes them).
pub const IDS_MOST: usize = 100;
/// Text from an answer is never longer than this; a facet's value never longer than
/// [`FACET_MOST`], nor a list of them longer than [`FACETS_MOST`].
const TEXT_MOST: usize = 120;
const FACET_MOST: usize = 48;
const FACETS_MOST: usize = 200;
/// Rows read at most from one answer.
const ROWS_MOST: usize = 200;
const WORLDS_MOST: usize = 400;
const POINTS_MOST: usize = 5000;
const HOURS_MOST: usize = 1000;
/// The largest whole number a page's JavaScript holds exactly.
const MAX_SAFE: u64 = (1 << 53) - 1;

// ---------------------------------------------------------------- errors

/// Why there's no answer, for the page: `kind` tells them apart, `message` says it in words.
///
/// Kinds: `off` (prices are off in the settings), `hidden` (the market window isn't
/// showing), `no_world` (no world picked and yours isn't known), `invalid` (an argument the
/// app won't send), `wait` (A2-Tracker asked us to wait: `wait_s` left), `refused` (A2-Tracker
/// refused, 403: `ref` to show, `wait_s` until the app asks again), `history_busy` (503:
/// `wait_s` before asking once more), `busy` (too many asks at once here: try again),
/// `superseded` (a newer ask took this one's place: nothing to show), `bad_request` (A2-Tracker
/// refused what was asked, 400: `code`), `unreachable` (no connection), `failed` (anything
/// else: `status` and `code` when there were).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PriceError {
    pub kind: &'static str,
    pub message: String,
    pub wait_s: Option<u64>,
    #[serde(rename = "ref")]
    pub reference: Option<Box<str>>,
    pub code: Option<Box<str>>,
    pub status: Option<u16>,
    /// The matching A2-Tracker page, for the link the window always shows.
    pub link: Option<Box<str>>,
}

impl PriceError {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self { kind, message: message.into(), wait_s: None, reference: None, code: None, status: None, link: None }
    }

    fn with_link(mut self, link: &str) -> Self {
        if self.link.is_none() {
            self.link = Some(link.into());
        }
        self
    }

    /// Whether an answer read before can stand in (asking can't be done now); not for an
    /// ask that is wrong, off, or no longer wanted.
    fn can_show_old(&self) -> bool {
        matches!(self.kind, "wait" | "refused" | "history_busy" | "busy" | "unreachable" | "failed")
    }
}

fn off() -> PriceError {
    PriceError::new("off", "prices are off (settings → general)")
}

fn invalid(message: &str) -> PriceError {
    PriceError::new("invalid", message)
}

fn failed(message: impl Into<String>) -> PriceError {
    PriceError::new("failed", message)
}

fn unexpected() -> PriceError {
    failed("A2-Tracker's answer wasn't what we expected")
}

fn wait_for(s: u64) -> PriceError {
    PriceError { wait_s: Some(s), ..PriceError::new("wait", format!("A2-Tracker asked us to wait {s} s")) }
}

fn refused(reference: Option<String>, s: u64) -> PriceError {
    let said = reference.as_deref().map_or(String::new(), |r| format!(" (ref {r})"));
    PriceError { wait_s: Some(s), reference: reference.map(String::into_boxed_str), status: Some(403), ..PriceError::new("refused", format!("A2-Tracker refused the request{said}: the app won't ask it again for a while")) }
}

fn history_busy(s: u64) -> PriceError {
    PriceError { wait_s: Some(s), code: Some("history_busy".into()), ..PriceError::new("history_busy", format!("A2-Tracker's price history is busy: try again in {s} s")) }
}

fn busy() -> PriceError {
    PriceError::new("busy", "too many price requests at once: try again in a moment")
}

fn hidden() -> PriceError {
    PriceError::new("hidden", "the market window isn't showing")
}

fn superseded() -> PriceError {
    PriceError::new("superseded", "a newer request took this one's place")
}

fn bad_request(code: Option<String>, status: u16) -> PriceError {
    let message = match code.as_deref() {
        Some("server_required") => "A2-Tracker needs a world for that (server_required)".to_string(),
        Some("invalid_filter") => "A2-Tracker doesn't take that filter (invalid_filter)".to_string(),
        Some(c) => format!("A2-Tracker refused what was asked ({c})"),
        None => format!("A2-Tracker refused what was asked ({status})"),
    };
    PriceError { code: code.map(String::into_boxed_str), status: Some(status), ..PriceError::new("bad_request", message) }
}

/// Whole seconds of a wait, at least 1.
fn ceil_s(d: Duration) -> u64 {
    (d.as_secs() + u64::from(d.subsec_nanos() > 0)).max(1)
}

// ---------------------------------------------------------------- reading the answers

/// Text from an answer: no control characters, trimmed, not too long; none if empty.
fn plain(s: &str, most: usize) -> Option<String> {
    let s: String = s.chars().filter(|c| !c.is_control()).take(most).collect();
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

fn text(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).and_then(|s| plain(s, TEXT_MOST))
}

/// A whole number given as a number or as a string of digits ("2503").
fn uint(v: &Value) -> Option<u64> {
    match v {
        Value::Number(n) => n.as_u64(),
        Value::String(s) => decimal(s, false),
        _ => None,
    }
}

/// A decimal string read exactly as a whole number: digits, then optionally a point and
/// more digits ("400000.0000" is 400000). A fraction that isn't all zeros is rounded to the
/// nearest whole (half up) when `round`, else it's no number. Anything else (empty, a sign,
/// an exponent, spaces, letters, "5." or ".5") is no number, as is one past [`MAX_SAFE`].
pub fn decimal(s: &str, round: bool) -> Option<u64> {
    let (whole, fraction) = match s.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (s, None),
    };
    let digits = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || fraction.is_some_and(|f| !digits(f)) || whole.len() > 16 {
        return None;
    }
    let n: u64 = whole.parse().ok()?;
    let n = match fraction {
        Some(f) if f.bytes().any(|b| b != b'0') => {
            if !round {
                return None;
            }
            n + u64::from(f.as_bytes()[0] >= b'5')
        }
        _ => n,
    };
    (n <= MAX_SAFE).then_some(n)
}

/// A number as JSON gives it (a decimal string, or a plain number), as [`decimal`] reads it.
fn whole(v: &Value, round: bool) -> Option<u64> {
    match v {
        Value::String(s) => decimal(s, round),
        Value::Number(n) => match n.as_u64() {
            Some(u) => (u <= MAX_SAFE).then_some(u),
            None => {
                let f = n.as_f64().filter(|f| f.is_finite() && *f >= 0.0 && *f <= MAX_SAFE as f64)?;
                if f.fract() == 0.0 {
                    Some(f as u64)
                } else if round {
                    Some(f.round() as u64)
                } else {
                    None
                }
            }
        },
        _ => None,
    }
}

/// Kina: whole, a fraction rounded (every ask is whole Kina; only an average has one).
fn kina(v: &Value) -> Option<u64> {
    whole(v, true)
}

/// A count (listings, samples): whole, or none.
fn count(v: &Value) -> Option<u64> {
    whole(v, false)
}

fn time(v: &Value) -> Option<u64> {
    v.as_str().and_then(epoch_ms)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// An ISO time with its offset (`2026-12-19T15:06:28.346+09:00`, `…06:21:08.865Z`, up to
/// nine digits of a second) as Unix milliseconds; none for anything else, or before 1970.
pub fn epoch_ms(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    let num = |from: usize, len: usize| -> Option<i64> {
        let part = b.get(from..from + len)?;
        part.iter().all(u8::is_ascii_digit).then(|| part.iter().fold(0i64, |n, d| n * 10 + i64::from(d - b'0')))
    };
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let (y, mo, d, h, mi, sec) = (num(0, 4)?, num(5, 2)?, num(8, 2)?, num(11, 2)?, num(14, 2)?, num(17, 2)?);
    let mut i = 19;
    let mut ms = 0;
    if b.get(i) == Some(&b'.') {
        let start = i + 1;
        i = start;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        if !(1..=9).contains(&(i - start)) {
            return None;
        }
        let digits = &b[start..i];
        for k in 0..3 {
            ms = ms * 10 + digits.get(k).map_or(0, |d| i64::from(d - b'0'));
        }
    }
    let offset_min = match &b[i..] {
        b"Z" => 0,
        [sign @ (b'+' | b'-'), h1, h2, b':', m1, m2] if [h1, h2, m1, m2].iter().all(|c| c.is_ascii_digit()) => {
            let (oh, om) = (i64::from((h1 - b'0') * 10 + (h2 - b'0')), i64::from((m1 - b'0') * 10 + (m2 - b'0')));
            if oh > 14 || om > 59 {
                return None;
            }
            if *sign == b'-' { -(oh * 60 + om) } else { oh * 60 + om }
        }
        _ => return None,
    };
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let month_days = match mo {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if !(1..=12).contains(&mo) || !(1..=month_days).contains(&d) || h > 23 || mi > 59 || sec > 59 {
        return None;
    }
    let secs = days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + sec - offset_min * 60;
    u64::try_from(secs * 1000 + ms).ok()
}

/// A list's filter values, as the answer offers them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Facets {
    pub grades: Vec<String>,
    pub categories: Vec<String>,
    pub tiers: Vec<String>,
}

fn words(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| a.iter().filter_map(Value::as_str).filter(|s| s.chars().count() <= FACET_MOST).filter_map(|s| plain(s, FACET_MOST)).take(FACETS_MOST).collect())
        .unwrap_or_default()
}

/// An item of the list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Row {
    pub item: u32,
    /// A2-Tracker's name for it (English).
    pub name: String,
    /// A2-Tracker's grade ("Common", "Rare", "Epic", "Unique", "Legend", "Special").
    pub grade: Option<String>,
    pub grade_rank: Option<u64>,
    pub category: Option<String>,
    pub sub_category: Option<String>,
    pub tier: Option<String>,
    pub level: Option<u64>,
    /// The lowest ask, whole Kina; none: no data.
    pub price: Option<u64>,
    pub listings: Option<u64>,
    /// "current", "awaiting_prices", or what else A2-Tracker says.
    pub status: Option<String>,
    /// When the price was seen (Unix ms).
    pub observed_ms: Option<u64>,
    /// The price was seen longer ago than `stale_after_s` (or it's not known when).
    pub stale: bool,
    /// "items" or "kina-chests": different markets, never one figure.
    pub market_kind: Option<String>,
    /// The item's page on A2-Tracker.
    pub link: String,
    /// The app's own data has this item ID (its icon is asked by ID: `market_icon`).
    pub known: bool,
    pub app_name: Option<String>,
    pub app_grade: Option<String>,
    /// The grade to colour it by, in the app's names (`grade-<lowercase>`): the app's own,
    /// else A2-Tracker's (its "Legend" is the app's "Legendary").
    pub grade_class: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ListBody {
    total: Option<u64>,
    page: Option<u64>,
    pages: Option<u64>,
    rows: Vec<Row>,
    facets: Facets,
    delay_s: u64,
    market_available: Option<bool>,
}

/// The price fields of a row: none at all while the item is awaiting prices.
fn priced(v: &Value, status: Option<&str>, price: &str) -> (Option<u64>, Option<u64>) {
    if status == Some("awaiting_prices") {
        return (None, None);
    }
    (kina(&v[price]), count(&v["listings"]))
}

fn row_from(v: &Value) -> Option<Row> {
    let item = u32::try_from(uint(&v["itemId"])?).ok().filter(|i| *i > 0)?;
    let status = text(v, "priceStatus");
    let (price, listings) = priced(v, status.as_deref(), "price");
    Some(Row {
        item,
        name: text(v, "name").or_else(|| text(&v["localized"], "name")).unwrap_or_default(),
        grade: text(v, "grade"),
        grade_rank: uint(&v["gradeRank"]),
        category: text(v, "category"),
        sub_category: text(v, "subCategory"),
        tier: text(v, "tier"),
        level: uint(&v["level"]),
        price,
        listings,
        status,
        observed_ms: time(&v["priceObservedAt"]),
        stale: false,
        market_kind: text(v, "marketKind"),
        link: item_link(item),
        known: false,
        app_name: None,
        app_grade: None,
        grade_class: None,
    })
}

fn list_from(v: &Value) -> Option<Parsed> {
    let items = v.get("items")?.as_array()?;
    let facets = &v["facets"];
    Some(Parsed::List(Box::new(ListBody {
        total: uint(&v["total"]),
        page: uint(&v["page"]),
        pages: uint(&v["pages"]),
        rows: items.iter().filter_map(row_from).take(ROWS_MOST).collect(),
        facets: Facets { grades: words(&facets["grades"]), categories: words(&facets["categories"]), tiers: words(&facets["tiers"]) },
        delay_s: uint(&v["priceDelaySec"]).unwrap_or(DELAY_S).min(86_400),
        market_available: v["marketAvailable"].as_bool(),
    })))
}

/// An item's ask on one world.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WorldRow {
    pub world: u16,
    /// The app's name for the world, else A2-Tracker's.
    pub name: String,
    pub region: Option<String>,
    pub faction: Option<String>,
    /// The app knows this world (its own list).
    pub known: bool,
    pub price: Option<u64>,
    /// The ask seen before the current one.
    pub last_price: Option<u64>,
    pub listings: Option<u64>,
    pub status: Option<String>,
    pub observed_ms: Option<u64>,
    pub stale: bool,
    pub market_kind: Option<String>,
    /// Your character's world.
    pub yours: bool,
    /// The world the list shows.
    pub shown: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct WorldsBody {
    primary_price: Option<u64>,
    rows: Vec<WorldRow>,
    stale_after_s: u64,
    delay_s: u64,
}

fn world_row(v: &Value) -> Option<WorldRow> {
    let world = u16::try_from(uint(&v["serverId"])?).ok()?;
    let status = text(v, "status");
    let (price, listings) = priced(v, status.as_deref(), "price");
    let last_price = if status.as_deref() == Some("awaiting_prices") { None } else { kina(&v["lastPrice"]) };
    let app_name = world_name(world);
    Some(WorldRow {
        world,
        known: app_name.is_some(),
        name: app_name.or_else(|| text(v, "serverName")).unwrap_or_else(|| format!("world {world}")),
        region: region(world).map(|r| r.1.to_string()).or_else(|| text(v, "regionName")),
        faction: text(v, "factionName").or_else(|| side(world).map(str::to_string)),
        price,
        last_price,
        listings,
        status,
        observed_ms: time(&v["observedAt"]),
        stale: false,
        market_kind: text(v, "marketKind"),
        yours: false,
        shown: false,
    })
}

fn worlds_from(v: &Value) -> Option<Parsed> {
    let prices = v.get("prices")?.as_array()?;
    Some(Parsed::Worlds(WorldsBody {
        primary_price: kina(&v["primaryPrice"]),
        rows: prices.iter().filter_map(world_row).take(WORLDS_MOST).collect(),
        stale_after_s: uint(&v["staleAfterSeconds"]).unwrap_or(STALE_AFTER_S).clamp(60, 86_400),
        delay_s: uint(&v["delaySeconds"]).unwrap_or(DELAY_S).min(86_400),
    }))
}

/// An ask seen at a time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Point {
    pub at_ms: u64,
    /// None: no ask then (a gap).
    pub price: Option<u64>,
    pub listings: Option<u64>,
}

/// One of the period's asks (its lowest, highest, first, last).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ask {
    pub at_ms: Option<u64>,
    pub price: Option<u64>,
    pub listings: Option<u64>,
}

/// An hour's lowest asks, from samples a minute apart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Hour {
    pub start_ms: u64,
    pub lowest: Option<u64>,
    pub highest: Option<u64>,
    /// Rounded to whole Kina.
    pub average: Option<u64>,
    pub samples: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HistoryBody {
    points: Vec<Point>,
    hours: Vec<Hour>,
    lowest: Option<Ask>,
    highest: Option<Ask>,
    first: Option<Ask>,
    last: Option<Ask>,
    since_ms: Option<u64>,
    until_ms: Option<u64>,
    available: Option<bool>,
    availability: Option<String>,
    truncated: bool,
    market_kind: Option<String>,
    delay_s: u64,
}

fn ask_from(v: &Value) -> Option<Ask> {
    v.is_object().then(|| Ask { at_ms: time(&v["observedAt"]), price: kina(&v["price"]), listings: count(&v["listings"]) })
}

fn history_from(v: &Value) -> Option<Parsed> {
    // None, where A2-Tracker says it has no history for it (available: false): an empty
    // history, not an answer that can't be read. Otherwise they're what makes it one.
    let observations = match v.as_object()?.get("observations") {
        None | Some(Value::Null) if v["available"] == Value::Bool(false) => &[][..],
        o => o?.as_array()?.as_slice(),
    };
    let period = &v["period"];
    let hours = v["hourly"]["hours"].as_array().map(Vec::as_slice).unwrap_or_default();
    Some(Parsed::History(Box::new(HistoryBody {
        points: observations.iter().filter_map(|o| Some(Point { at_ms: time(&o["observedAt"])?, price: kina(&o["price"]), listings: count(&o["listings"]) })).take(POINTS_MOST).collect(),
        hours: hours
            .iter()
            .filter_map(|h| Some(Hour { start_ms: time(&h["hourStart"])?, lowest: kina(&h["lowest"]), highest: kina(&h["highest"]), average: kina(&h["average"]), samples: count(&h["samples"]) }))
            .take(HOURS_MOST)
            .collect(),
        lowest: ask_from(&period["lowestAsk"]),
        highest: ask_from(&period["highestAsk"]),
        first: ask_from(&period["firstAsk"]),
        last: ask_from(&period["lastAsk"]),
        since_ms: time(&period["since"]),
        until_ms: time(&period["until"]),
        available: v["available"].as_bool(),
        availability: text(v, "availability"),
        truncated: v["truncated"].as_bool().unwrap_or(false),
        market_kind: text(v, "marketKind"),
        delay_s: uint(&v["delaySeconds"]).unwrap_or(DELAY_S).min(86_400),
    })))
}

/// An answer, read.
#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    List(Box<ListBody>),
    Worlds(WorldsBody),
    History(Box<HistoryBody>),
}

// ---------------------------------------------------------------- what's asked

fn world_name(world: u16) -> Option<String> {
    servers().iter().find(|(id, _)| *id == world).map(|(_, name)| name.clone())
}

fn side(world: u16) -> Option<&'static str> {
    match world / 1000 {
        1 => Some("Elyos"),
        2 => Some("Asmodian"),
        _ => None,
    }
}

/// A world the app knows (its own server list), so one that may be asked about.
pub fn is_world(world: u16) -> bool {
    region(world).is_some() && world_name(world).is_some()
}

/// The world asked about: the one asked for (it must be one the app knows), else the one
/// picked in the window, else yours; with none of them, the player is to pick one.
fn world_for(asked: Option<i64>, picked: Option<u16>, yours: Option<u16>) -> Result<u16, PriceError> {
    match asked {
        Some(w) => u16::try_from(w).ok().filter(|w| is_world(*w)).ok_or_else(|| invalid("that isn't a world the app knows")),
        None => picked.filter(|w| is_world(*w)).or_else(|| yours.filter(|w| is_world(*w))).ok_or_else(|| PriceError::new("no_world", "pick a world to see its prices")),
    }
}

fn item_id(item: i64) -> Result<u32, PriceError> {
    u32::try_from(item).ok().filter(|i| *i > 0).ok_or_else(|| invalid("that isn't an item ID"))
}

fn days_of(days: i64) -> Result<u32, PriceError> {
    if DAYS.contains(&days) {
        Ok(days as u32)
    } else {
        Err(invalid("a history is for 1, 7 or 30 days"))
    }
}

/// The list as the page asks for it. Every field may be left out: the first page, by name
/// from A, current asks only, no search or filter, the world picked (else yours).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct ListAsk {
    pub world: Option<i64>,
    pub page: Option<i64>,
    pub sort: Option<String>,
    pub dir: Option<String>,
    pub priced: Option<String>,
    pub q: Option<String>,
    pub grade: Option<String>,
    pub category: Option<String>,
    pub tier: Option<String>,
    pub minlevel: Option<i64>,
    pub maxlevel: Option<i64>,
    /// Your favourites (the [favourites] tab): the items starred, whatever their ask, by the
    /// IDs the app keeps (the page sends none); a search, filters and "current asks" don't
    /// apply.
    #[serde(default)]
    pub favourites: bool,
}

/// The list as it's asked of A2-Tracker: every value checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Asked {
    pub world: u16,
    pub page: u32,
    pub sort: &'static str,
    pub dir: &'static str,
    pub priced: &'static str,
    pub q: Option<String>,
    pub grade: Option<String>,
    pub category: Option<String>,
    pub tier: Option<String>,
    pub minlevel: Option<u32>,
    pub maxlevel: Option<u32>,
    /// The favourites' list: `ids` asked for (and none of the rest narrows it).
    pub favourites: bool,
    /// The items asked for by ID: in order, each once, at most [`IDS_MOST`] (none: any).
    #[serde(skip)]
    pub ids: Vec<u32>,
}

impl Asked {
    /// The list's first page as it opens.
    fn first(world: u16) -> Self {
        Self { world, page: 1, sort: SORTS[0], dir: DIRS[0], priced: PRICED[0], q: None, grade: None, category: None, tier: None, minlevel: None, maxlevel: None, favourites: false, ids: Vec::new() }
    }
}

/// The favourites as a list asks for them: in order of ID, each once (so the same ones
/// always make the same address, and the same kept answer), at most [`IDS_MOST`].
pub fn favourite_ids(kept: &[u32]) -> Vec<u32> {
    let mut seen = HashSet::new();
    let mut ids: Vec<u32> = kept.iter().copied().filter(|i| *i > 0 && seen.insert(*i)).take(IDS_MOST).collect();
    ids.sort_unstable();
    ids
}

fn no_favourites() -> PriceError {
    PriceError::new("no_favourites", "no favourites yet: star an item to keep it here")
}

fn one_of(said: Option<&str>, set: &[&'static str], what: &str) -> Result<&'static str, PriceError> {
    match said.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(set[0]),
        Some(s) => set.iter().find(|x| **x == s).copied().ok_or_else(|| invalid(&format!("that isn't {what} A2-Tracker takes"))),
    }
}

/// A filter's value: one the last list of this world offered; before any, plain letters,
/// digits, spaces, `-` and `_`, 32 at most.
fn filter(said: Option<&str>, offered: Option<&[String]>, what: &str) -> Result<Option<String>, PriceError> {
    let Some(v) = said.map(str::trim).filter(|s| !s.is_empty()) else { return Ok(None) };
    let fits = match offered {
        Some(values) if !values.is_empty() => values.iter().any(|x| x == v),
        _ => v.chars().count() <= 32 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '-' || c == '_'),
    };
    if fits {
        Ok(Some(v.to_string()))
    } else {
        Err(invalid(&format!("that isn't {what} A2-Tracker offers")))
    }
}

fn level(said: Option<i64>) -> Result<Option<u32>, PriceError> {
    match said {
        None => Ok(None),
        Some(l) if (0..=LEVEL_MOST).contains(&l) => Ok(Some(l as u32)),
        Some(_) => Err(invalid("that isn't a level")),
    }
}

/// The search as it's sent: no control characters, spaces as one, trimmed, not too long.
fn query(said: Option<&str>) -> Option<String> {
    let q = said?.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let q: String = q.chars().take(QUERY_MOST).collect();
    let q = q.trim();
    (!q.is_empty()).then(|| q.to_string())
}

/// The list's ask checked. `favourites`: the items starred, as the settings keep them (used
/// only for the favourites' list, which asks for them by ID, whatever their ask, and for
/// nothing else: with none, nothing is asked).
fn asked_from(world: u16, ask: &ListAsk, facets: Option<&Facets>, favourites: &[u32]) -> Result<Asked, PriceError> {
    let page = match ask.page {
        None => 1,
        Some(p) if (1..=PAGE_MOST).contains(&p) => p as u32,
        Some(_) => return Err(invalid("that isn't a page of the list")),
    };
    if ask.favourites {
        let ids = favourite_ids(favourites);
        if ids.is_empty() {
            return Err(no_favourites());
        }
        return Ok(Asked {
            page,
            sort: one_of(ask.sort.as_deref(), &SORTS, "an order")?,
            dir: one_of(ask.dir.as_deref(), &DIRS, "a direction")?,
            priced: PRICED[1],
            favourites: true,
            ids,
            ..Asked::first(world)
        });
    }
    let (minlevel, maxlevel) = (level(ask.minlevel)?, level(ask.maxlevel)?);
    if let (Some(lo), Some(hi)) = (minlevel, maxlevel) {
        if lo > hi {
            return Err(invalid("the lowest level is above the highest"));
        }
    }
    Ok(Asked {
        world,
        page,
        sort: one_of(ask.sort.as_deref(), &SORTS, "an order")?,
        dir: one_of(ask.dir.as_deref(), &DIRS, "a direction")?,
        priced: one_of(ask.priced.as_deref(), &PRICED, "a choice of items")?,
        q: query(ask.q.as_deref()),
        grade: filter(ask.grade.as_deref(), facets.map(|f| f.grades.as_slice()), "a grade")?,
        category: filter(ask.category.as_deref(), facets.map(|f| f.categories.as_slice()), "a category")?,
        tier: filter(ask.tier.as_deref(), facets.map(|f| f.tiers.as_slice()), "a tier")?,
        minlevel,
        maxlevel,
        favourites: false,
        ids: Vec::new(),
    })
}

/// For a query's value: everything but letters, digits and `-_.~` as %XX (UTF-8 bytes).
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(char::from(b));
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

fn list_url(a: &Asked) -> String {
    let mut url = format!("{ORIGIN}/api.database.ashx?server={}&page={}&limit={PER_PAGE}&locale=en-US&sort={}&dir={}&priced={}", a.world, a.page, a.sort, a.dir, a.priced);
    for (key, value) in [("q", &a.q), ("grade", &a.grade), ("category", &a.category), ("tier", &a.tier)] {
        if let Some(v) = value {
            let _ = write!(url, "&{key}={}", encode(v));
        }
    }
    for (key, value) in [("minlevel", a.minlevel), ("maxlevel", a.maxlevel)] {
        if let Some(v) = value {
            let _ = write!(url, "&{key}={v}");
        }
    }
    // Items by ID: a comma list (digits and commas only, nothing to encode).
    for (n, id) in a.ids.iter().take(IDS_MOST).enumerate() {
        let _ = write!(url, "{}{id}", if n == 0 { "&ids=" } else { "," });
    }
    url
}

fn worlds_url(item: u32, world: u16) -> String {
    format!("{ORIGIN}/api.serverprices.ashx?item={item}&server={world}")
}

fn history_url(item: u32, world: u16, days: u32) -> String {
    format!("{ORIGIN}/api.history.ashx?item={item}&server={world}&days={days}")
}

/// A2-Tracker's own page for the same list (its address takes no search text). For the
/// favourites (its address takes no IDs either): its whole catalogue's first page, in the
/// same order.
fn list_link(a: &Asked) -> String {
    let page = if a.favourites { 1 } else { a.page };
    format!("{ORIGIN}/database?page={page}&limit={PER_PAGE}&locale=en-US&sort={}&dir={}&priced={}", a.sort, a.dir, a.priced)
}

/// An item's page on A2-Tracker.
fn item_link(item: u32) -> String {
    format!("{ORIGIN}/item/{item}")
}

// ---------------------------------------------------------------- asking

/// What came back over HTTP, whatever its status.
#[derive(Debug, Clone, Default)]
pub struct Reply {
    pub status: u16,
    pub retry_after: Option<String>,
    pub data_source: Option<String>,
    pub body: Vec<u8>,
}

/// How a request is made: over the network, or in tests by a stand-in.
pub trait Transport: Send + Sync {
    /// A GET of `url`: what came back, or (no answer at all) why, in words.
    fn get(&self, url: &str) -> Result<Reply, PriceError>;
}

/// The network: A2-Tracker only, over HTTPS, under [`USER_AGENT`], no redirects followed.
struct Web {
    line: Mutex<Line>,
}

/// The connection kept between requests, and when a request on it last ended well.
struct Line {
    agent: ureq::Agent,
    used: Option<Instant>,
}

/// Whether the kept connection has been quiet too long to use again ([`QUIET_MOST`]).
fn quiet_too_long(used: Option<Instant>, now: Instant) -> bool {
    used.is_some_and(|at| now.saturating_duration_since(at) >= QUIET_MOST)
}

impl Web {
    fn new() -> Self {
        Self { line: Mutex::new(Line { agent: Self::agent(), used: None }) }
    }

    /// A connection of its own: nothing kept from one before.
    fn agent() -> ureq::Agent {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(6))
            .timeout(Duration::from_secs(15))
            .user_agent(USER_AGENT)
            .https_only(true)
            .redirects(0)
            .build()
    }

    /// The connection for a request made at `now`: the kept one, or a new one in its place
    /// when that has been quiet too long.
    fn line(&self, now: Instant) -> ureq::Agent {
        let mut line = lock(&self.line);
        if quiet_too_long(line.used, now) {
            *line = Line { agent: Self::agent(), used: None };
        }
        line.agent.clone()
    }

    /// A request on the kept connection ended well at `at`.
    fn used(&self, at: Instant) {
        lock(&self.line).used = Some(at);
    }
}

impl Transport for Web {
    fn get(&self, url: &str) -> Result<Reply, PriceError> {
        // Uncompressed, as the app's other reads (pages.rs).
        let agent = self.line(Instant::now());
        let answer = match agent.get(url).set("Accept-Encoding", "identity").call() {
            Ok(a) | Err(ureq::Error::Status(_, a)) => a,
            Err(ureq::Error::Transport(_)) => return Err(PriceError::new("unreachable", "couldn't reach A2-Tracker")),
        };
        let status = answer.status();
        let retry_after = answer.header("Retry-After").map(str::to_string);
        let data_source = answer.header("X-Data-Source").map(str::to_string);
        let mut body = Vec::new();
        answer.into_reader().take(ANSWER_LIMIT + 1).read_to_end(&mut body).map_err(|_| failed("A2-Tracker's answer was cut short"))?;
        if body.len() as u64 > ANSWER_LIMIT {
            return Err(failed("A2-Tracker's answer was too long"));
        }
        self.used(Instant::now());
        Ok(Reply { status, retry_after, data_source, body })
    }
}

/// A 429's Retry-After, in seconds, never cut short: a number of seconds, or an HTTP date
/// (till then, from `now_ms`), waited out in full: at least [`WAIT_LEAST_S`], and one past
/// [`WAIT_EVER_S`] (or a number too big to read) is that, as good as for ever.
/// [`WAIT_UNSAID_S`] when there's none; [`WAIT_UNREAD_S`] when there's one that can't be
/// read (another form of date, anything else).
fn retry_after_s(said: Option<&str>, now_ms: u64) -> u64 {
    let Some(s) = said.map(str::trim).filter(|s| !s.is_empty()) else { return WAIT_UNSAID_S };
    let secs = if s.bytes().all(|b| b.is_ascii_digit()) {
        s.parse::<u64>().unwrap_or(WAIT_EVER_S)
    } else if let Some(at) = http_date_ms(s) {
        at.saturating_sub(now_ms).div_ceil(1000)
    } else {
        return WAIT_UNREAD_S;
    };
    secs.clamp(WAIT_LEAST_S, WAIT_EVER_S)
}

/// An HTTP date in the form RFC 9110 has servers send ("Sun, 06 Nov 1994 08:49:37 GMT") as
/// Unix milliseconds; none for anything else.
fn http_date_ms(s: &str) -> Option<u64> {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let parts: Vec<&str> = s.split(' ').collect();
    let [day, d, mon, y, clock, "GMT"] = parts.as_slice() else { return None };
    let month = MONTHS.iter().position(|m| m == mon)? + 1;
    if day.len() != 4 || !day.ends_with(',') || d.len() != 2 || y.len() != 4 || clock.len() != 8 {
        return None;
    }
    epoch_ms(&format!("{y}-{month:02}-{d}T{clock}Z"))
}

/// What a reply means.
#[derive(Debug, PartialEq)]
enum Verdict {
    Body(Value),
    /// 429: wait this many seconds.
    Wait(u64),
    /// 403: refused, with its ref.
    Refused(Option<String>),
    /// 503 `history_busy`.
    HistoryBusy,
    Fail(PriceError),
}

/// What a reply means; `now_ms` (Unix ms) tells how far off a Retry-After's date is.
fn judge(reply: &Reply, now_ms: u64) -> Verdict {
    let json: Option<Value> = serde_json::from_slice(&reply.body).ok();
    let code = json.as_ref().and_then(|v| v.get("error")).and_then(Value::as_str).and_then(|c| plain(c, 48));
    let reference = json.as_ref().and_then(|v| v.get("ref")).and_then(Value::as_str).and_then(|r| plain(r, 64));
    let said_no = json.as_ref().is_some_and(|v| v.get("ok") == Some(&Value::Bool(false)));
    let status = reply.status;
    if status == 429 {
        return Verdict::Wait(retry_after_s(reply.retry_after.as_deref(), now_ms));
    }
    if status == 403 || code.as_deref() == Some("access_restricted") {
        return Verdict::Refused(reference);
    }
    if code.as_deref() == Some("history_busy") {
        return Verdict::HistoryBusy;
    }
    match status {
        200 if said_no => Verdict::Fail(bad_request(code, status)),
        200 => match json {
            Some(v) if v.is_object() => Verdict::Body(v),
            _ => Verdict::Fail(unexpected()),
        },
        400 => Verdict::Fail(bad_request(code, status)),
        300..=399 => Verdict::Fail(PriceError { status: Some(status), ..failed(format!("A2-Tracker sent us elsewhere ({status})")) }),
        404 => Verdict::Fail(PriceError { status: Some(status), code: code.map(String::into_boxed_str), ..failed("A2-Tracker has no such page (404)") }),
        _ => Verdict::Fail(PriceError { status: Some(status), code: code.map(String::into_boxed_str), ..failed(format!("A2-Tracker answered with an error ({status})")) }),
    }
}

/// An answer kept.
struct Kept {
    at: Instant,
    fetched_ms: u64,
    source: Option<String>,
    answer: Arc<Parsed>,
}

/// An answer as served: fresh, or from memory (and why, if it's an old one shown because
/// asking can't be done now).
#[derive(Debug, Clone, PartialEq)]
struct Served {
    answer: Arc<Parsed>,
    at: Instant,
    fetched_ms: u64,
    source: Option<String>,
    cached: bool,
    warning: Option<PriceError>,
}

impl Kept {
    fn served(&self, cached: bool, warning: Option<PriceError>) -> Served {
        Served { answer: Arc::clone(&self.answer), at: self.at, fetched_ms: self.fetched_ms, source: self.source.clone(), cached, warning }
    }
}

/// What stops asking for a while.
enum Hold {
    /// A 429's Retry-After.
    Wait(Instant),
    /// A 403, and its ref (none when the hold was read back after a restart).
    Refused { until: Instant, reference: Option<String> },
}

/// A hold as [`HOLD_FILE`] keeps it: its kind ("wait" or "refused") and when it ends (Unix
/// ms). Nothing else: not the ref, nothing A2-Tracker sent.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct SavedHold {
    kind: String,
    until_ms: u64,
}

/// The hold kept in `path` by an earlier run, if it hasn't ended (by the clock now).
fn read_hold(path: &Path, now_ms: u64) -> Option<Hold> {
    let saved: SavedHold = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let left = saved.until_ms.checked_sub(now_ms).filter(|ms| *ms > 0)?;
    let until = Instant::now() + Duration::from_millis(left.min(WAIT_EVER_S * 1000));
    match saved.kind.as_str() {
        "wait" => Some(Hold::Wait(until)),
        "refused" => Some(Hold::Refused { until, reference: None }),
        _ => None,
    }
}

/// Ends a request's turn if it ends without an answer (a panic in the connection), so the
/// next ask isn't kept waiting for ever; [`Reader::ask`] ends it itself otherwise.
struct Out<'a> {
    reader: &'a Reader,
    armed: bool,
}

impl Drop for Out<'_> {
    fn drop(&mut self) {
        if self.armed {
            {
                let mut inner = lock(&self.reader.inner);
                inner.flying = false;
                inner.last_end = Some(Instant::now());
            }
            self.reader.turn.notify_all();
        }
    }
}

/// A request under way (or waiting its turn), for asks of the same address to wait on.
#[derive(Default)]
struct Flight {
    said: Mutex<Option<Result<Served, PriceError>>>,
    landed: Condvar,
}

impl Flight {
    fn wait(&self) -> Result<Served, PriceError> {
        let mut said = lock(&self.said);
        loop {
            if let Some(answer) = said.as_ref() {
                return answer.clone();
            }
            said = self.landed.wait(said).unwrap_or_else(|e| e.into_inner());
        }
    }
}

/// Ends a flight: with its answer, or (dropped without one: a panic) with an error, so
/// nobody waits for ever.
struct Landing<'a> {
    reader: &'a Reader,
    url: &'a str,
    flight: &'a Arc<Flight>,
}

impl Landing<'_> {
    fn land(self, answer: Result<Served, PriceError>) {
        *lock(&self.flight.said) = Some(answer);
    }
}

impl Drop for Landing<'_> {
    fn drop(&mut self) {
        lock(&self.flight.said).get_or_insert_with(|| Err(failed("the request to A2-Tracker didn't finish")));
        {
            let mut inner = lock(&self.reader.inner);
            if inner.flights.get(self.url).is_some_and(|f| Arc::ptr_eq(f, self.flight)) {
                inner.flights.remove(self.url);
            }
        }
        self.flight.landed.notify_all();
    }
}

#[derive(Default)]
struct Inner {
    /// Answers by their address.
    kept: HashMap<String, Kept>,
    /// Each world's last list's filter values.
    facets: HashMap<u16, Facets>,
    /// Asks under way or waiting their turn, by address.
    flights: HashMap<String, Arc<Flight>>,
    /// The asks waiting their turn, oldest first, and those told a newer one took their place.
    queue: VecDeque<u64>,
    superseded: HashSet<u64>,
    tickets: u64,
    /// A request is out.
    flying: bool,
    /// When the last one ended.
    last_end: Option<Instant>,
    hold: Option<Hold>,
    /// Histories that were busy, by address, until when.
    busy: HashMap<String, Instant>,
    /// Asks waiting (their turn, or another's answer).
    parked: usize,
    /// Goes up when what was read is forgotten: an answer landing after that isn't kept.
    generation: u64,
}

impl Inner {
    /// Why nothing may be asked of `url` now, if something stops it.
    fn held(&self, now: Instant, url: &str) -> Option<PriceError> {
        match &self.hold {
            Some(Hold::Wait(until)) if now < *until => return Some(wait_for(ceil_s(*until - now))),
            Some(Hold::Refused { until, reference }) if now < *until => return Some(refused(reference.clone(), ceil_s(*until - now))),
            _ => {}
        }
        self.busy.get(url).filter(|until| now < **until).map(|until| history_busy(ceil_s(*until - now)))
    }

    /// An answer read before standing in for one that can't be had now, if there is one
    /// young enough and the error allows it.
    fn old(&self, url: &str, e: PriceError, keep_old: Duration) -> Result<Served, PriceError> {
        if e.can_show_old() {
            if let Some(k) = self.kept.get(url).filter(|k| k.at.elapsed() < keep_old) {
                return Ok(k.served(true, Some(e)));
            }
        }
        Err(e)
    }

    fn keep(&mut self, url: String, kept: Kept, keep_old: Duration) {
        self.kept.retain(|_, k| k.at.elapsed() < keep_old);
        self.kept.insert(url, kept);
        while self.kept.len() > KEPT_MOST {
            let Some(oldest) = self.kept.iter().min_by_key(|(_, k)| k.at).map(|(u, _)| u.clone()) else { break };
            self.kept.remove(&oldest);
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Limits {
    fresh: Duration,
    keep_old: Duration,
    gap: Duration,
    turn_most: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self { fresh: FRESH, keep_old: KEEP_OLD, gap: GAP, turn_most: TURN_MOST }
    }
}

/// A2-Tracker's prices: the connection, the answers kept, and the limits kept.
pub struct Reader {
    transport: Box<dyn Transport>,
    inner: Mutex<Inner>,
    /// Woken when a request ends, a turn is given up, or what was read is forgotten.
    turn: Condvar,
    /// Prices are on (the settings' switch, as last set: turning it off clears all).
    enabled: AtomicBool,
    limits: Limits,
    /// Where a 429's or a 403's hold is kept across a restart (none: not kept).
    hold_file: Option<PathBuf>,
}

impl Reader {
    /// The app's reader, with a hold an earlier run was given (a 429's wait, a 403's hour)
    /// still kept to, read from the app's folder. It starts on: the app sets it as the
    /// settings have it ([`Reader::set_enabled`]) before anything can ask.
    pub fn new(config_dir: &Path) -> Self {
        Self::with(Box::new(Web::new()), Limits::default(), Some(config_dir.join(HOLD_FILE)))
    }

    fn with(transport: Box<dyn Transport>, limits: Limits, hold_file: Option<PathBuf>) -> Self {
        let hold = hold_file.as_deref().and_then(|p| read_hold(p, crate::hotkeys::now_ms()));
        Self { transport, inner: Mutex::new(Inner { hold, ..Inner::default() }), turn: Condvar::new(), enabled: AtomicBool::new(true), limits, hold_file }
    }

    /// Keeps a hold for the next run too (written with no lock held).
    fn save_hold(&self, saved: &SavedHold) {
        if let (Some(path), Ok(bytes)) = (&self.hold_file, serde_json::to_vec(saved)) {
            crate::store::write_atomic(path, bytes);
        }
    }

    /// Prices on or off. Off, everything read is forgotten and nothing more is asked (asks
    /// waiting their turn give up); what holds asking back (a 429, a 403) stays.
    pub fn set_enabled(&self, on: bool) {
        self.enabled.store(on, Ordering::SeqCst);
        if !on {
            let mut inner = lock(&self.inner);
            inner.kept.clear();
            inner.facets.clear();
            inner.generation += 1;
        }
        self.turn.notify_all();
    }

    fn enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    /// The answer at `url`: from memory if it's fresh, else asked (in turn, within the
    /// limits), else one read before if asking can't be done now. `wanted` says whether it's
    /// still to be asked when its turn comes (the market window still up): it's asked with
    /// no lock held, just before the request.
    fn fetch(&self, url: &str, parse: fn(&Value) -> Option<Parsed>, wanted: &dyn Fn() -> bool) -> Result<Served, PriceError> {
        if !self.enabled() {
            return Err(off());
        }
        let (ticket, flight) = {
            let mut inner = lock(&self.inner);
            let now = Instant::now();
            if let Some(k) = inner.kept.get(url).filter(|k| now.duration_since(k.at) < self.limits.fresh) {
                return Ok(k.served(true, None));
            }
            if let Some(e) = inner.held(now, url) {
                return inner.old(url, e, self.limits.keep_old);
            }
            if inner.parked >= PARKED_MOST {
                return inner.old(url, busy(), self.limits.keep_old);
            }
            if let Some(f) = inner.flights.get(url).cloned() {
                inner.parked += 1;
                drop(inner);
                let answer = f.wait();
                lock(&self.inner).parked -= 1;
                return answer;
            }
            if inner.queue.len() >= QUEUE_MOST {
                if let Some(oldest) = inner.queue.pop_front() {
                    inner.superseded.insert(oldest);
                    self.turn.notify_all();
                }
            }
            inner.tickets += 1;
            let ticket = inner.tickets;
            inner.queue.push_back(ticket);
            inner.parked += 1;
            let flight = Arc::new(Flight::default());
            inner.flights.insert(url.to_string(), Arc::clone(&flight));
            (ticket, flight)
        };
        let landing = Landing { reader: self, url, flight: &flight };
        let answer = match self.take_turn(ticket, url).and_then(|generation| self.ask_if(url, parse, generation, wanted)) {
            Err(e) => lock(&self.inner).old(url, e, self.limits.keep_old),
            ok => ok,
        };
        landing.land(answer.clone());
        answer
    }

    /// With its turn taken: the request, if it's still wanted; else the turn given back,
    /// nothing asked (the window was hidden while it waited).
    fn ask_if(&self, url: &str, parse: fn(&Value) -> Option<Parsed>, generation: u64, wanted: &dyn Fn() -> bool) -> Result<Served, PriceError> {
        if wanted() {
            return self.ask(url, parse, generation);
        }
        lock(&self.inner).flying = false;
        self.turn.notify_all();
        Err(hidden())
    }

    /// Waits for this ask's turn: first in line, nothing out, the gap since the last kept.
    /// Gives up (and its place) when a newer ask takes it, prices go off, asking is held
    /// back, or it waited too long.
    fn take_turn(&self, ticket: u64, url: &str) -> Result<u64, PriceError> {
        let started = Instant::now();
        let mut inner = lock(&self.inner);
        let turn = loop {
            let now = Instant::now();
            if inner.superseded.remove(&ticket) {
                break Err(superseded());
            }
            if !self.enabled() {
                break Err(off());
            }
            if let Some(e) = inner.held(now, url) {
                break Err(e);
            }
            let waited = now.duration_since(started);
            if waited >= self.limits.turn_most {
                break Err(busy());
            }
            let mut wait = self.limits.turn_most - waited;
            if inner.queue.front() == Some(&ticket) && !inner.flying {
                let ready = inner.last_end.map_or(now, |end| end + self.limits.gap);
                if now >= ready {
                    inner.queue.pop_front();
                    inner.flying = true;
                    break Ok(inner.generation);
                }
                wait = wait.min(ready - now);
            }
            inner = self.turn.wait_timeout(inner, wait).map_or_else(|e| e.into_inner().0, |(g, _)| g);
        };
        inner.parked -= 1;
        if turn.is_err() {
            inner.queue.retain(|t| *t != ticket);
            self.turn.notify_all();
        }
        turn
    }

    /// The request itself (its turn taken), and what its reply means for what's asked next.
    fn ask(&self, url: &str, parse: fn(&Value) -> Option<Parsed>, generation: u64) -> Result<Served, PriceError> {
        let mut out = Out { reader: self, armed: true };
        let reply = self.transport.get(url);
        let now = Instant::now();
        let now_ms = crate::hotkeys::now_ms();
        let (answer, saved) = {
            let mut inner = lock(&self.inner);
            out.armed = false;
            inner.flying = false;
            inner.last_end = Some(now);
            self.turn.notify_all();
            match reply.map(|reply| (judge(&reply, now_ms), reply.data_source)) {
                Err(e) => (Err(e), None),
                Ok((Verdict::Body(v), source)) => match parse(&v) {
                    None => (Err(unexpected()), None),
                    Some(answer) => {
                        let kept = Kept { at: now, fetched_ms: now_ms, source: source.as_deref().and_then(|s| plain(s, 300)), answer: Arc::new(answer) };
                        let served = kept.served(false, None);
                        if inner.generation == generation && self.enabled() {
                            inner.keep(url.to_string(), kept, self.limits.keep_old);
                        }
                        (Ok(served), None)
                    }
                },
                Ok((Verdict::Wait(s), _)) => {
                    inner.hold = Some(Hold::Wait(now + Duration::from_secs(s)));
                    (Err(wait_for(s)), Some(SavedHold { kind: "wait".into(), until_ms: now_ms.saturating_add(s.saturating_mul(1000)) }))
                }
                Ok((Verdict::Refused(reference), _)) => {
                    inner.hold = Some(Hold::Refused { until: now + REFUSED_FOR, reference: reference.clone() });
                    let until_ms = now_ms.saturating_add(u64::try_from(REFUSED_FOR.as_millis()).unwrap_or(u64::MAX));
                    (Err(refused(reference, REFUSED_FOR.as_secs())), Some(SavedHold { kind: "refused".into(), until_ms }))
                }
                Ok((Verdict::HistoryBusy, _)) => {
                    inner.busy.retain(|_, until| now < *until);
                    inner.busy.insert(url.to_string(), now + BUSY_HOLD);
                    (Err(history_busy(BUSY_HOLD.as_secs())), None)
                }
                Ok((Verdict::Fail(e), _)) => (Err(e), None),
            }
        };
        if let Some(saved) = saved {
            self.save_hold(&saved);
        }
        answer
    }

    /// The list's ask checked: filters against what this world's last list offered; the
    /// favourites' list for `favourites` (the settings' IDs).
    pub fn asked(&self, world: u16, ask: &ListAsk, favourites: &[u32]) -> Result<Asked, PriceError> {
        let facets = lock(&self.inner).facets.get(&world).cloned();
        asked_from(world, ask, facets.as_ref(), favourites)
    }

    /// A page of the list. `wanted`: as [`Reader::fetch`] has it.
    pub fn list(&self, asked: &Asked, wanted: &dyn Fn() -> bool) -> Result<PriceList, PriceError> {
        let link = list_link(asked);
        let url = list_url(asked);
        let served = self.fetch(&url, list_from, wanted).map_err(|e| e.with_link(&link))?;
        let Parsed::List(body) = &*served.answer else { return Err(unexpected().with_link(&link)) };
        {
            // Its filter values, only from an answer still kept (not one that landed after
            // prices went off, and what was read was forgotten), and not the favourites'
            // (what they offer is no measure of the whole list's).
            let mut inner = lock(&self.inner);
            if !asked.favourites && inner.kept.get(&url).is_some_and(|k| Arc::ptr_eq(&k.answer, &served.answer)) {
                inner.facets.insert(asked.world, body.facets.clone());
            }
        }
        let now = crate::hotkeys::now_ms();
        let items = body
            .rows
            .iter()
            .map(|r| Row { stale: stale(r.price, r.observed_ms, now, STALE_AFTER_S), ..r.clone() })
            .collect();
        Ok(PriceList {
            meta: meta(asked.world, &served, now, body.delay_s, STALE_AFTER_S, link),
            asked: asked.clone(),
            total: body.total,
            page: body.page.and_then(|p| u32::try_from(p).ok()).unwrap_or(asked.page),
            pages: body.pages.and_then(|p| u32::try_from(p).ok()).unwrap_or(0),
            per_page: PER_PAGE,
            items,
            facets: body.facets.clone(),
            market_available: body.market_available,
        })
    }

    /// An item's ask on every world.
    pub fn worlds(&self, item: u32, world: u16, yours: Option<u16>, wanted: &dyn Fn() -> bool) -> Result<ItemWorlds, PriceError> {
        let link = item_link(item);
        let served = self.fetch(&worlds_url(item, world), worlds_from, wanted).map_err(|e| e.with_link(&link))?;
        let Parsed::Worlds(body) = &*served.answer else { return Err(unexpected().with_link(&link)) };
        let now = crate::hotkeys::now_ms();
        let rows = body
            .rows
            .iter()
            .map(|r| WorldRow { stale: stale(r.price, r.observed_ms, now, body.stale_after_s), yours: Some(r.world) == yours, shown: r.world == world, ..r.clone() })
            .collect();
        Ok(ItemWorlds {
            meta: meta(world, &served, now, body.delay_s, body.stale_after_s, link),
            item,
            primary_price: body.primary_price,
            rows,
            known: false,
            app_name: None,
            app_grade: None,
        })
    }

    /// An item's price history on a world, over 1, 7 or 30 days.
    pub fn history(&self, item: u32, world: u16, days: u32, wanted: &dyn Fn() -> bool) -> Result<ItemHistory, PriceError> {
        let link = item_link(item);
        let served = self.fetch(&history_url(item, world, days), history_from, wanted).map_err(|e| e.with_link(&link))?;
        let Parsed::History(body) = &*served.answer else { return Err(unexpected().with_link(&link)) };
        let now = crate::hotkeys::now_ms();
        let b = (**body).clone();
        Ok(ItemHistory {
            meta: meta(world, &served, now, b.delay_s, STALE_AFTER_S, link),
            item,
            days,
            points: b.points,
            hours: b.hours,
            lowest: b.lowest,
            highest: b.highest,
            first: b.first,
            last: b.last,
            since_ms: b.since_ms,
            until_ms: b.until_ms,
            available: b.available,
            availability: b.availability,
            truncated: b.truncated,
            market_kind: b.market_kind,
            known: false,
            app_name: None,
            app_grade: None,
        })
    }
}

/// A price seen longer ago than `after_s` is stale; one with no time is too (not known how
/// old). No price, nothing to be stale.
fn stale(price: Option<u64>, observed_ms: Option<u64>, now_ms: u64, after_s: u64) -> bool {
    match (price, observed_ms) {
        (None, _) => false,
        (Some(_), None) => true,
        (Some(_), Some(t)) => now_ms.saturating_sub(t) > after_s * 1000,
    }
}

// ---------------------------------------------------------------- the answers

/// What every answer carries besides its own: the world, when it was read and whether it
/// came from memory, A2-Tracker's delay and data-source line, the page to link to.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Meta {
    pub world: u16,
    pub world_name: Option<String>,
    pub world_region: Option<&'static str>,
    pub world_side: Option<&'static str>,
    /// When A2-Tracker was asked (Unix ms).
    pub fetched_ms: u64,
    /// Served from memory, not asked now.
    pub cached: bool,
    /// How long ago it was asked (s).
    pub age_s: u64,
    /// The app's time as it answered (Unix ms), to tell ages by.
    pub now_ms: u64,
    /// A2-Tracker's prices are this much behind (s).
    pub delay_s: u64,
    /// A price seen longer ago than this is stale (s).
    pub stale_after_s: u64,
    /// The reply's X-Data-Source line.
    pub data_source: Option<String>,
    /// The matching A2-Tracker page.
    pub link: String,
    /// Why an old answer is shown instead of a new one (asking couldn't be done now).
    pub warning: Option<PriceError>,
}

fn meta(world: u16, served: &Served, now_ms: u64, delay_s: u64, stale_after_s: u64, link: String) -> Meta {
    Meta {
        world,
        world_name: world_name(world),
        world_region: region(world).map(|r| r.1),
        world_side: side(world),
        fetched_ms: served.fetched_ms,
        cached: served.cached,
        age_s: served.at.elapsed().as_secs(),
        now_ms,
        delay_s,
        stale_after_s,
        data_source: served.source.clone(),
        link,
        warning: served.warning.clone(),
    }
}

/// A page of the list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PriceList {
    #[serde(flatten)]
    pub meta: Meta,
    /// What was asked, as it was sent.
    pub asked: Asked,
    pub total: Option<u64>,
    pub page: u32,
    pub pages: u32,
    pub per_page: u32,
    pub items: Vec<Row>,
    pub facets: Facets,
    pub market_available: Option<bool>,
}

/// An item on every world.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ItemWorlds {
    #[serde(flatten)]
    pub meta: Meta,
    pub item: u32,
    /// Its ask on the world shown.
    pub primary_price: Option<u64>,
    pub rows: Vec<WorldRow>,
    pub known: bool,
    pub app_name: Option<String>,
    pub app_grade: Option<String>,
}

/// An item's price history on a world.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ItemHistory {
    #[serde(flatten)]
    pub meta: Meta,
    pub item: u32,
    pub days: u32,
    /// The asks seen, oldest first (sampled by A2-Tracker); a gap has no price.
    pub points: Vec<Point>,
    /// Each hour's lowest asks.
    pub hours: Vec<Hour>,
    /// The period's lowest, highest, first and last ask.
    pub lowest: Option<Ask>,
    pub highest: Option<Ask>,
    pub first: Option<Ask>,
    pub last: Option<Ask>,
    pub since_ms: Option<u64>,
    pub until_ms: Option<u64>,
    pub available: Option<bool>,
    pub availability: Option<String>,
    pub truncated: bool,
    pub market_kind: Option<String>,
    pub known: bool,
    pub app_name: Option<String>,
    pub app_grade: Option<String>,
}

/// A2-Tracker's grade in the app's names (its "Legend" is the app's "Legendary").
fn app_grade_name(site: &str) -> Option<&'static str> {
    match site {
        "Common" => Some("Common"),
        "Rare" => Some("Rare"),
        "Epic" => Some("Epic"),
        "Unique" => Some("Unique"),
        "Legend" | "Legendary" => Some("Legendary"),
        "Special" => Some("Special"),
        _ => None,
    }
}

/// What the app's own data says of the list's items: whether it has each, and its name and
/// grade. `look` gives an item's name and grade, if the app has it.
pub fn annotate_rows(rows: &mut [Row], look: impl Fn(u32) -> Option<(String, Option<String>)>) {
    for r in rows {
        let own = look(r.item);
        r.known = own.is_some();
        let (name, grade) = own.unzip();
        r.app_name = name;
        r.app_grade = grade.flatten();
        r.grade_class = r.app_grade.clone().or_else(|| r.grade.as_deref().and_then(app_grade_name).map(str::to_string));
    }
}

// ---------------------------------------------------------------- the window's commands

/// What the market window needs to show prices, at its start (nothing is asked of anyone).
#[derive(Debug, Clone, Serialize)]
pub struct PricesSetup {
    /// Prices are on (settings → general).
    pub enabled: bool,
    /// The world picked in the window; none: yours.
    pub world: Option<u16>,
    /// The world the list shows: the one picked, else yours; none: the player is to pick.
    pub shown: Option<u16>,
    /// Every world the app knows, by ID.
    pub worlds: Vec<WorldChoice>,
    pub per_page: u32,
    pub delay_s: u64,
    pub stale_after_s: u64,
    pub sorts: [&'static str; 8],
    pub dirs: [&'static str; 2],
    pub priced: [&'static str; 2],
    pub days: [i64; 3],
    /// A2-Tracker's list page, for the link before anything was asked.
    pub link: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorldChoice {
    pub id: u16,
    pub name: String,
    pub region: &'static str,
    pub side: &'static str,
}

pub fn prices_setup(enabled: bool, picked: Option<u16>, yours: Option<u16>) -> PricesSetup {
    let world = picked.filter(|w| is_world(*w));
    PricesSetup {
        enabled,
        world,
        shown: world.or_else(|| yours.filter(|w| is_world(*w))),
        worlds: servers().iter().filter_map(|(id, name)| Some(WorldChoice { id: *id, name: name.clone(), region: region(*id)?.1, side: side(*id)? })).collect(),
        per_page: PER_PAGE,
        delay_s: DELAY_S,
        stale_after_s: STALE_AFTER_S,
        sorts: SORTS,
        dirs: DIRS,
        priced: PRICED,
        days: DAYS,
        link: list_link(&Asked::first(0)),
    }
}

/// The market window is up where it can be seen (prices are asked for only then).
fn market_up(handle: &AppHandle) -> bool {
    handle.get_webview_window(MARKET).is_some_and(|w| crate::settings::showing(&w))
}

/// Prices on (the saved switch), then the market window up (`up` is asked only when
/// they're on): else why nothing may be asked.
fn gate(on: bool, up: impl FnOnce() -> bool) -> Result<(), PriceError> {
    if !on {
        return Err(off());
    }
    if !up() {
        return Err(hidden());
    }
    Ok(())
}

/// What every price command checks first: prices on and the market window up (nothing is
/// asked while it's hidden); then the world to ask about. Returns it and yours.
fn ready(handle: &AppHandle, app: &AppState, asked: Option<i64>) -> Result<(u16, Option<u16>), PriceError> {
    let (on, picked) = {
        let s = lock(&app.settings);
        (s.market_prices, s.market_world)
    };
    gate(on, || market_up(handle))?;
    // (Locks the meter, then the settings, one after the other.)
    let yours = crate::inspect::your_server(app);
    Ok((world_for(asked, picked, yours)?, yours))
}

fn unfinished() -> PriceError {
    failed("the request to A2-Tracker didn't finish")
}

/// The app's own name and grade for an item, if it has it.
fn own_item(app: &AppState, item: u32) -> Option<(String, Option<String>)> {
    let data = lock(&app.data);
    data.market_item(item).map(|f| (f.name, f.grade))
}

/// A page of A2-Tracker's list for a world.
#[tauri::command]
pub async fn market_prices(handle: AppHandle, app: State<'_, Arc<AppState>>, ask: ListAsk) -> Result<PriceList, PriceError> {
    let app = Arc::clone(&app);
    let first = list_link(&Asked::first(0));
    let (world, _) = ready(&handle, &app, ask.world).map_err(|e| e.with_link(&first))?;
    // The favourites' list asks for the items the settings keep (never IDs from the page).
    let favourites = if ask.favourites { lock(&app.settings).market_favourites.clone() } else { Vec::new() };
    let asked = app.a2tracker.asked(world, &ask, &favourites).map_err(|e| e.with_link(&first))?;
    let reader = Arc::clone(&app);
    let h = handle.clone();
    let mut list = tauri::async_runtime::spawn_blocking(move || reader.a2tracker.list(&asked, &|| market_up(&h))).await.map_err(|_| unfinished().with_link(&first))??;
    let data = lock(&app.data);
    annotate_rows(&mut list.items, |i| data.market_item(i).map(|f| (f.name, f.grade)));
    Ok(list)
}

/// An item's ask on every world (the one shown and yours marked).
#[tauri::command]
pub async fn market_item_prices(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, world: Option<i64>) -> Result<ItemWorlds, PriceError> {
    let app = Arc::clone(&app);
    let item = item_id(item).map_err(|e| e.with_link(&list_link(&Asked::first(0))))?;
    let link = item_link(item);
    let (world, yours) = ready(&handle, &app, world).map_err(|e| e.with_link(&link))?;
    let reader = Arc::clone(&app);
    let h = handle.clone();
    let mut answer = tauri::async_runtime::spawn_blocking(move || reader.a2tracker.worlds(item, world, yours, &|| market_up(&h))).await.map_err(|_| unfinished().with_link(&link))??;
    let own = own_item(&app, item);
    answer.known = own.is_some();
    (answer.app_name, answer.app_grade) = own.map_or((None, None), |(n, g)| (Some(n), g));
    Ok(answer)
}

/// An item's price history on a world over 1, 7 or 30 days.
#[tauri::command]
pub async fn market_item_history(handle: AppHandle, app: State<'_, Arc<AppState>>, item: i64, world: Option<i64>, days: i64) -> Result<ItemHistory, PriceError> {
    let app = Arc::clone(&app);
    let item = item_id(item).map_err(|e| e.with_link(&list_link(&Asked::first(0))))?;
    let link = item_link(item);
    let days = days_of(days).map_err(|e| e.with_link(&link))?;
    let (world, _) = ready(&handle, &app, world).map_err(|e| e.with_link(&link))?;
    let reader = Arc::clone(&app);
    let h = handle.clone();
    let mut answer = tauri::async_runtime::spawn_blocking(move || reader.a2tracker.history(item, world, days, &|| market_up(&h))).await.map_err(|_| unfinished().with_link(&link))??;
    let own = own_item(&app, item);
    answer.known = own.is_some();
    (answer.app_name, answer.app_grade) = own.map_or((None, None), |(n, g)| (Some(n), g));
    Ok(answer)
}

/// Prices on or off (settings → general). Off, nothing is asked of A2-Tracker and what was
/// read is forgotten.
#[tauri::command]
pub fn set_market_prices(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    {
        let mut s = lock(&app.settings);
        s.market_prices = on;
        s.save(&app.config_dir);
    }
    app.a2tracker.set_enabled(on);
    let _ = handle.emit("market-prices", on);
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
    let _ = handle.emit_to(MARKET, "market-world", world);
    Ok(world)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    // Made-up answers in A2-Tracker's shapes (names, IDs, prices and times invented).
    const LIST: &str = r#"{"ok":true,"game":"AION2","locale":"en-US","total":123,"page":2,"limit":50,"pages":3,"serverId":"1301",
        "items":[
          {"itemId":100000001,"itemKey":"made_up_blade","grade":"Legend","gradeRank":3,"category":"Equip","subCategory":"Sword","levelReq":20,"itemLevel":20,"equipLevel":20,"maxStack":0,"tradeable":null,"auctionCategory":"Sword","tier":"t3","namePlaceholder":false,"iconWebPath":"Made_Up.png","name":"Testblade","localized":{"name":"Testblade","description":null},"icon":"/made/up.webp","placeholder":false,"level":20,"traits":0,"patch":null,"price":"1234500.0000","prices":null,"serverId":"1301","priceStatus":"current","priceObservedAt":"2026-01-02T12:00:00.123+09:00","currency":"Kinah","delayed":true,"listings":"7","marketKind":"items","pool":{"median":"1000.5","min":"1","max":"2","servers":3},"vsPoolBps":12,"poolProfit":"-5","aFieldFromLater":{"x":[1,2]}},
          {"itemId":100000002,"grade":"Common","gradeRank":1,"category":"Misc","subCategory":null,"tier":"t1","name":"Testpebble","level":1,"price":null,"listings":null,"priceStatus":"awaiting_prices","priceObservedAt":null,"currency":"Kinah","delayed":true,"marketKind":"items","pool":null},
          {"itemId":100000003,"grade":"Rare","name":"Testleaf","price":"77.0000","listings":"3","priceStatus":"awaiting_prices","priceObservedAt":"2026-01-02T03:00:00Z","marketKind":"items"},
          {"itemId":"not an id","name":"Broken"},
          {"itemId":100000004,"name":"Testchest","grade":"Special","price":"5000.0000","listings":"2","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","marketKind":"kina-chests"},
          {"itemId":100000005,"localized":{"name":"Testnamed"},"price":"12.5","listings":"1.5"}
        ],
        "stats":{"totalItems":9},"pool":{"worldMarketId":"1300","label":"made up","servers":2,"minServers":1},
        "facets":{"grades":["Common","Legend","Rare","Special"],"categories":["Equip","Misc"],"subcategories":["Sword"],"tiers":["t1","t3"],"auctionCategories":["Sword"],"locales":["en-US"]},
        "marketAvailable":true,"priceDelayed":true,"priceWarming":false,"priceAsOfSec":null,"priceDelaySec":300,"source":"made-up"}"#;

    const WORLDS: &str = r#"{"ok":true,"game":"AION2","itemId":100000001,"primaryServer":"1301","primaryPrice":"2500.0000",
        "prices":[
          {"serverId":"1301","serverName":"Siel · Europe · Elyos","itemId":100000001,"regionId":"eu","regionName":"Europe","factionId":"1","factionName":"Elyos","price":"2500.0000","lastPrice":"2400.0000","status":"current","currency":"Kinah","marketKind":"items","delayed":true,"delaySeconds":300,"observedAt":"2026-01-02T12:00:00.000+09:00","listings":"12"},
          {"serverId":"2301","serverName":"Siel · Europe · Asmodian","itemId":100000001,"regionId":"eu","regionName":"Europe","factionId":"2","factionName":"Asmodian","price":null,"lastPrice":null,"status":"awaiting_prices","currency":"Kinah","marketKind":"items","delayed":true,"delaySeconds":300,"observedAt":null,"listings":null},
          {"serverId":"1999","serverName":"Testworld · Nowhere · Elyos","regionName":"Nowhere","factionName":"Elyos","price":"10.0000","status":"current","observedAt":"2026-01-02T03:00:00Z","listings":"1","marketKind":"items"},
          {"serverId":"x"}
        ],
        "marketAvailable":true,"currency":"Kinah","delayed":true,"delaySeconds":300,"staleAfterSeconds":900}"#;

    const HISTORY: &str = r#"{"ok":true,"game":"AION2","source":"asking-price-observations","itemId":100000001,"serverId":"1301","currency":"Kinah","marketKind":"items","delayed":true,"delaySeconds":300,"days":7,
        "observations":[
          {"observedAt":"2026-01-01T09:00:00.000+09:00","fetchedAt":"2026-01-01T00:00:00.000Z","price":"2000.0000","listings":"10","between":{"recorded":0,"from":null,"lowest":null,"highest":null}},
          {"observedAt":"2026-01-01T10:00:00.000+09:00","fetchedAt":"2026-01-01T01:00:00.000Z","price":null,"listings":null,"between":{"recorded":0,"from":null,"lowest":null,"highest":null}},
          {"observedAt":null,"price":"1.0000"}
        ],
        "truncated":false,"available":true,"availability":"observed","carryIn":null,
        "hourly":{"source":"lowest-ask-minute-samples","until":"2026-01-01T02:00:00.0000000+00:00","hours":[
          {"hourStart":"2026-01-01T00:00:00.0000000+00:00","lowest":"1900","highest":"2100","average":"2000.5000","samples":60,"listingsLow":9,"listingsHigh":11}]},
        "period":{"since":"2025-12-25T00:00:00.0000000+00:00","until":"2026-01-01T01:00:00.0000000+00:00","recordedObservations":2,"recordedAsks":2,"recordedGaps":0,
          "lowestAsk":{"observedAt":"2026-01-01T09:00:00.000+09:00","fetchedAt":"2026-01-01T00:00:00.000Z","price":"2000.0000","listings":"10"},
          "highestAsk":{"observedAt":"2025-12-30T08:00:00.000+09:00","fetchedAt":"2025-12-29T23:00:00.000Z","price":"2600.0000","listings":"4"},
          "firstAsk":{"observedAt":"2025-12-25T09:30:00.000+09:00","fetchedAt":"2025-12-25T00:30:00.000Z","price":"2300.0000","listings":"8"},
          "lastAsk":{"observedAt":"2026-01-01T09:00:00.000+09:00","fetchedAt":"2026-01-01T00:00:00.000Z","price":"2000.0000","listings":"10"},
          "firstObservedAt":"2025-12-25T00:30:00.0000000Z","lastObservedAt":"2026-01-01T00:00:00.0000000Z","recordedBefore":false,"unobserved":[]},
        "sampling":{"bucketMinutes":6,"rule":"made-up","returnedObservations":2}}"#;

    /// Unix ms of `2026-01-02T03:00:00Z` (worked out by hand: 20,455 days after 1970).
    const JAN_2_3AM: u64 = 1_767_322_800_000;

    fn reply(status: u16, body: &str) -> Reply {
        Reply { status, retry_after: None, data_source: Some("Made-up source line".into()), body: body.as_bytes().to_vec() }
    }

    /// A stand-in for the network: the replies queued (else a good answer for the route),
    /// each request noted with when it started and ended.
    #[derive(Default)]
    struct Fake {
        replies: Mutex<VecDeque<Result<Reply, PriceError>>>,
        asked: Mutex<Vec<(String, Instant, Instant)>>,
        pause: Duration,
        out: AtomicUsize,
        most_out: AtomicUsize,
    }

    impl Fake {
        fn pausing(pause: Duration) -> Arc<Self> {
            Arc::new(Self { pause, ..Self::default() })
        }
        fn then(&self, r: Result<Reply, PriceError>) {
            lock(&self.replies).push_back(r);
        }
        fn urls(&self) -> Vec<String> {
            lock(&self.asked).iter().map(|a| a.0.clone()).collect()
        }
        fn calls(&self) -> usize {
            lock(&self.asked).len()
        }
    }

    impl Transport for Arc<Fake> {
        fn get(&self, url: &str) -> Result<Reply, PriceError> {
            let out = self.out.fetch_add(1, Ordering::SeqCst) + 1;
            self.most_out.fetch_max(out, Ordering::SeqCst);
            let start = Instant::now();
            std::thread::sleep(self.pause);
            let queued = lock(&self.replies).pop_front();
            let r = queued.unwrap_or_else(|| {
                Ok(reply(200, if url.contains("serverprices") { WORLDS } else if url.contains("history") { HISTORY } else { LIST }))
            });
            self.out.fetch_sub(1, Ordering::SeqCst);
            lock(&self.asked).push((url.to_string(), start, Instant::now()));
            r
        }
    }

    fn quick() -> Limits {
        Limits { fresh: FRESH, keep_old: KEEP_OLD, gap: Duration::ZERO, turn_most: Duration::from_secs(10) }
    }

    fn reader(fake: &Arc<Fake>, limits: Limits) -> Reader {
        Reader::with(Box::new(Arc::clone(fake)), limits, None)
    }

    /// Still wanted when its turn comes (the window up).
    fn yes() -> bool {
        true
    }

    /// A folder of its own for a test's files.
    fn scratch(what: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("glass-cannon-a2t-{what}-{}-{}", std::process::id(), crate::hotkeys::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn url(n: usize) -> String {
        format!("{ORIGIN}/api.database.ashx?server=1301&page={n}")
    }

    fn parsed(body: &str, parse: fn(&Value) -> Option<Parsed>) -> Parsed {
        parse(&serde_json::from_str(body).unwrap()).unwrap()
    }

    #[test]
    fn a_quiet_connection_is_not_used_again() {
        let now = Instant::now();
        // Never used: there's nothing to have been closed.
        assert!(!quiet_too_long(None, now));
        assert!(!quiet_too_long(Some(now), now));
        assert!(!quiet_too_long(Some(now), now + QUIET_MOST - Duration::from_millis(1)));
        assert!(quiet_too_long(Some(now), now + QUIET_MOST));
        assert!(quiet_too_long(Some(now), now + Duration::from_secs(150)));
        // A clock read before the last use is no quiet time at all.
        assert!(!quiet_too_long(Some(now + Duration::from_secs(60)), now));
        // Well under the two minutes or so A2-Tracker keeps a quiet connection, and over
        // the gap between an item's two requests, which share one connection.
        assert!(QUIET_MOST < Duration::from_secs(60) && QUIET_MOST > GAP * 5);
    }

    #[test]
    fn the_kept_connection_is_renewed_after_a_quiet_time() {
        // No request is made here: this is only which connection one would be made on.
        let web = Web::new();
        let t0 = Instant::now();
        let _ = web.line(t0);
        assert!(lock(&web.line).used.is_none(), "nothing was asked on it yet");
        web.used(t0);
        // An item's second request, and a page turned soon after, share it.
        let _ = web.line(t0 + Duration::from_secs(7));
        assert_eq!(lock(&web.line).used, Some(t0));
        // Quiet too long: a new one in its place, which nothing was asked on.
        let _ = web.line(t0 + QUIET_MOST);
        assert!(lock(&web.line).used.is_none());
        // And that one is kept in its turn while it's in use.
        web.used(t0 + QUIET_MOST);
        let _ = web.line(t0 + QUIET_MOST + Duration::from_secs(1));
        assert_eq!(lock(&web.line).used, Some(t0 + QUIET_MOST));
    }

    #[test]
    fn who_asks_is_the_app_by_its_own_name() {
        assert_eq!(USER_AGENT, format!("Mozilla/5.0 (compatible; glass-cannon/{})", env!("CARGO_PKG_VERSION")));
        assert!(!USER_AGENT.contains("Chrome") && !USER_AGENT.contains("Firefox") && !USER_AGENT.contains("Edg"));
    }

    #[test]
    fn the_list_is_read() {
        let Parsed::List(b) = parsed(LIST, list_from) else { panic!() };
        assert_eq!((b.total, b.page, b.pages, b.delay_s, b.market_available), (Some(123), Some(2), Some(3), 300, Some(true)));
        assert_eq!(b.facets.grades, ["Common", "Legend", "Rare", "Special"]);
        assert_eq!(b.facets.categories, ["Equip", "Misc"]);
        assert_eq!(b.facets.tiers, ["t1", "t3"]);
        // The row with an ID that isn't one is left out; the rest in order.
        assert_eq!(b.rows.iter().map(|r| r.item).collect::<Vec<_>>(), [100000001, 100000002, 100000003, 100000004, 100000005]);
        let blade = &b.rows[0];
        assert_eq!((blade.name.as_str(), blade.grade.as_deref(), blade.grade_rank, blade.category.as_deref(), blade.sub_category.as_deref()), ("Testblade", Some("Legend"), Some(3), Some("Equip"), Some("Sword")));
        assert_eq!((blade.tier.as_deref(), blade.level, blade.price, blade.listings, blade.status.as_deref()), (Some("t3"), Some(20), Some(1_234_500), Some(7), Some("current")));
        assert_eq!(blade.observed_ms, Some(JAN_2_3AM + 123));
        assert_eq!((blade.market_kind.as_deref(), blade.link.as_str()), (Some("items"), "https://a2-tracker.com/item/100000001"));
        // Awaiting prices: no price, in null, never 0; even when a price string came with it.
        let pebble = &b.rows[1];
        assert_eq!((pebble.price, pebble.listings, pebble.observed_ms, pebble.sub_category.as_deref()), (None, None, None, None));
        assert_eq!(pebble.status.as_deref(), Some("awaiting_prices"));
        assert_eq!((b.rows[2].price, b.rows[2].listings), (None, None));
        // Kina chests keep their own market; fields left out are none.
        let chest = &b.rows[3];
        assert_eq!((chest.market_kind.as_deref(), chest.price, chest.level, chest.tier.as_deref()), (Some("kina-chests"), Some(5000), None, None));
        // A name only under "localized"; a fractional price rounds, a fractional count is none.
        let named = &b.rows[4];
        assert_eq!((named.name.as_str(), named.price, named.listings, named.status.as_deref()), ("Testnamed", Some(13), None, None));
    }

    #[test]
    fn an_item_on_every_world_is_read() {
        let Parsed::Worlds(b) = parsed(WORLDS, worlds_from) else { panic!() };
        assert_eq!((b.primary_price, b.stale_after_s, b.delay_s), (Some(2500), 900, 300));
        assert_eq!(b.rows.len(), 3, "the row without a world ID is left out");
        let siel = &b.rows[0];
        assert_eq!((siel.world, siel.name.as_str(), siel.region.as_deref(), siel.faction.as_deref(), siel.known), (1301, "Siel", Some("Europe"), Some("Elyos"), true));
        assert_eq!((siel.price, siel.last_price, siel.listings, siel.observed_ms), (Some(2500), Some(2400), Some(12), Some(JAN_2_3AM)));
        let waiting = &b.rows[1];
        assert_eq!((waiting.world, waiting.faction.as_deref(), waiting.price, waiting.last_price, waiting.listings, waiting.status.as_deref()), (2301, Some("Asmodian"), None, None, None, Some("awaiting_prices")));
        // A world the app doesn't know: A2-Tracker's words for it.
        let other = &b.rows[2];
        assert_eq!((other.name.as_str(), other.region.as_deref(), other.known), ("Testworld · Nowhere · Elyos", Some("Nowhere"), false));
    }

    #[test]
    fn a_history_is_read() {
        let Parsed::History(b) = parsed(HISTORY, history_from) else { panic!() };
        // The observation without a time is left out; a gap keeps its place, priceless.
        assert_eq!(b.points, [Point { at_ms: 1_767_225_600_000, price: Some(2000), listings: Some(10) }, Point { at_ms: 1_767_229_200_000, price: None, listings: None }]);
        assert_eq!(b.hours, [Hour { start_ms: 1_767_225_600_000, lowest: Some(1900), highest: Some(2100), average: Some(2001), samples: Some(60) }]);
        assert_eq!(b.lowest, Some(Ask { at_ms: Some(1_767_225_600_000), price: Some(2000), listings: Some(10) }));
        assert_eq!(b.highest.as_ref().and_then(|a| a.price), Some(2600));
        assert_eq!(b.first.as_ref().and_then(|a| a.price), Some(2300));
        assert_eq!(b.last.as_ref().and_then(|a| a.at_ms), Some(1_767_225_600_000));
        assert_eq!((b.since_ms, b.until_ms), (Some(1_766_620_800_000), Some(1_767_229_200_000)));
        assert_eq!((b.available, b.availability.as_deref(), b.truncated, b.market_kind.as_deref()), (Some(true), Some("observed"), false, Some("items")));
        // A history with nothing but its list.
        let Parsed::History(bare) = parsed(r#"{"observations":[]}"#, history_from) else { panic!() };
        assert!(bare.points.is_empty() && bare.hours.is_empty() && bare.lowest.is_none() && bare.available.is_none());
        // Not a history at all.
        assert!(history_from(&serde_json::json!({ "ok": true })).is_none());
        assert!(list_from(&serde_json::json!({ "items": "none" })).is_none());
        assert!(worlds_from(&serde_json::json!([])).is_none());
    }

    #[test]
    fn a_history_with_nothing_seen_is_empty() {
        for body in [r#"{"ok":true,"available":false,"availability":"unobserved"}"#, r#"{"ok":true,"available":false,"observations":null}"#] {
            let Parsed::History(h) = parsed(body, history_from) else { panic!() };
            assert!(h.points.is_empty() && h.hours.is_empty() && h.available == Some(false), "{body}");
        }
        assert!(history_from(&serde_json::json!({ "observations": "x", "available": false })).is_none());
        // Without them, and nothing saying there's none: not an answer.
        assert!(history_from(&serde_json::json!({ "ok": true, "observations": null })).is_none());
        assert!(history_from(&serde_json::json!({ "ok": true, "available": true })).is_none());
        assert!(history_from(&serde_json::json!([])).is_none());
    }

    #[test]
    fn decimal_strings_are_whole_kina() {
        for (s, round, n) in [
            ("400000.0000", false, Some(400_000)),
            ("37", false, Some(37)),
            ("0.0000", true, Some(0)),
            ("007", false, Some(7)),
            ("1234.2667", true, Some(1234)),
            ("100000.5", true, Some(100_001)),
            ("100000.4999", true, Some(100_000)),
            ("1234.2667", false, None),
            ("9007199254740991", false, Some(MAX_SAFE)),
            ("9007199254740992", false, None),
            ("99999999999999999999", false, None),
        ] {
            assert_eq!(decimal(s, round), n, "{s}");
        }
        for s in ["", "-5", "+5", "1e5", " 5", "5 ", "5.", ".5", "1.2.3", "abc", "0x10", "5,000", "∞"] {
            assert_eq!(decimal(s, true), None, "{s:?}");
        }
        use serde_json::json;
        assert_eq!((kina(&json!(null)), kina(&json!(37)), kina(&json!(2.5)), kina(&json!(-1)), kina(&json!(true))), (None, Some(37), Some(3), None, None));
        assert_eq!((count(&json!(2.5)), count(&json!(4.0)), count(&json!("4.0000")), count(&json!(1e300))), (None, Some(4), Some(4), None));
    }

    #[test]
    fn times_are_read_with_their_offsets() {
        assert_eq!(epoch_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(epoch_ms("2000-03-01T00:00:00Z"), Some(951_868_800_000));
        assert_eq!(epoch_ms("2024-02-29T12:00:00.5Z"), Some(1_709_208_000_500));
        // The same moment in each form A2-Tracker writes.
        for s in ["2026-01-02T12:00:00+09:00", "2026-01-02T12:00:00.000+09:00", "2026-01-02T03:00:00Z", "2026-01-02T03:00:00.0000000Z", "2026-01-02T03:00:00.0000000+00:00", "2026-01-01T22:30:00-04:30"] {
            assert_eq!(epoch_ms(s), Some(JAN_2_3AM), "{s}");
        }
        assert_eq!(epoch_ms("2026-01-02T03:00:00.1234567Z"), Some(JAN_2_3AM + 123));
        for s in ["", "2026-01-02T03:00:00", "2026-01-02 03:00:00Z", "2026-13-02T03:00:00Z", "2026-02-29T03:00:00Z", "2026-01-02T24:00:00Z", "2026-01-02T03:00:00.Z", "2026-01-02T03:00:00.1234567890Z", "2026-01-02T03:00:00+15:00", "2026-01-02T03:00:00+0900", "2026-01-02T03:00:00Zjunk", "1969-12-31T23:59:59Z", "２026-01-02T03:00:00Z"] {
            assert_eq!(epoch_ms(s), None, "{s:?}");
        }
    }

    #[test]
    fn error_replies_say_what_they_are() {
        let r = |status: u16, body: &str| judge(&reply(status, body), JAN_2_3AM);
        assert_eq!(r(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-test"}"#), Verdict::Refused(Some("0000-test".into())));
        assert_eq!(r(403, "<html>no</html>"), Verdict::Refused(None));
        assert_eq!(r(200, r#"{"ok":false,"error":"access_restricted","ref":"x"}"#), Verdict::Refused(Some("x".into())));
        assert_eq!(r(503, r#"{"ok":false,"error":"history_busy"}"#), Verdict::HistoryBusy);
        let Verdict::Fail(e) = r(400, r#"{"ok":false,"error":"server_required"}"#) else { panic!() };
        assert_eq!((e.kind, e.code.as_deref(), e.status), ("bad_request", Some("server_required"), Some(400)));
        let Verdict::Fail(e) = r(400, r#"{"ok":false,"error":"invalid_filter"}"#) else { panic!() };
        assert_eq!((e.kind, e.code.as_deref()), ("bad_request", Some("invalid_filter")));
        assert!(e.message.contains("A2-Tracker"));
        let Verdict::Fail(e) = r(200, r#"{"ok":false,"error":"something_new"}"#) else { panic!() };
        assert_eq!((e.kind, e.code.as_deref()), ("bad_request", Some("something_new")));
        let Verdict::Fail(e) = r(503, "down") else { panic!() };
        assert_eq!((e.kind, e.status, e.message.as_str()), ("failed", Some(503), "A2-Tracker answered with an error (503)"));
        let Verdict::Fail(e) = r(301, "") else { panic!() };
        assert_eq!((e.kind, e.status), ("failed", Some(301)));
        let Verdict::Fail(e) = r(200, "<html>") else { panic!() };
        assert_eq!(e, unexpected());
        assert!(matches!(r(200, r#"{"ok":true,"items":[]}"#), Verdict::Body(_)));
        // 429: its Retry-After waited out in full, never cut short.
        let wait = |after: Option<&str>| judge(&Reply { status: 429, retry_after: after.map(str::to_string), ..Reply::default() }, JAN_2_3AM);
        assert_eq!(wait(Some("30")), Verdict::Wait(30));
        assert_eq!(wait(Some(" 120 ")), Verdict::Wait(120));
        assert_eq!(wait(Some("3600")), Verdict::Wait(3600));
        assert_eq!(wait(Some("86400")), Verdict::Wait(86_400));
        assert_eq!(wait(None), Verdict::Wait(WAIT_UNSAID_S));
        assert_eq!(wait(Some("0")), Verdict::Wait(WAIT_LEAST_S));
        assert_eq!(wait(Some("99999999999999999999999")), Verdict::Wait(WAIT_EVER_S));
        assert_eq!(wait(Some("9999999999999")), Verdict::Wait(WAIT_EVER_S));
        // A date: till then (20 minutes on), or the least if it's gone.
        assert_eq!(wait(Some("Fri, 02 Jan 2026 03:20:00 GMT")), Verdict::Wait(1200));
        assert_eq!(wait(Some("Fri, 02 Jan 2026 03:20:00.5 GMT")), Verdict::Wait(WAIT_UNREAD_S));
        assert_eq!(wait(Some("Thu, 01 Jan 2026 03:00:00 GMT")), Verdict::Wait(WAIT_LEAST_S));
        // Said, but not readable: long, on the safe side.
        for said in ["-5", "soon", "Friday, 02-Jan-26 03:20:00 GMT", "Fri Jan  2 03:20:00 2026", "Fri, 02 Jan 2026 03:20:00 UTC", "1.5"] {
            assert_eq!(wait(Some(said)), Verdict::Wait(WAIT_UNREAD_S), "{said}");
        }
        assert_eq!((WAIT_UNREAD_S, WAIT_UNSAID_S), (900, 60));
        assert_eq!(http_date_ms("Sun, 06 Nov 1994 08:49:37 GMT"), Some(784_111_777_000));
    }

    #[test]
    fn addresses_are_built_and_odd_asks_refused() {
        let first = asked_from(1301, &ListAsk::default(), None, &[]).unwrap();
        assert_eq!(first, Asked::first(1301));
        assert_eq!(list_url(&first), "https://a2-tracker.com/api.database.ashx?server=1301&page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current");
        assert_eq!(list_link(&first), "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current");
        let ask = ListAsk {
            page: Some(3),
            sort: Some("price".into()),
            dir: Some("desc".into()),
            priced: Some("all".into()),
            q: Some("  Tom &\tCo/ä \u{7}  ".into()),
            grade: Some("Legend".into()),
            category: Some("Equip".into()),
            tier: Some("t3".into()),
            minlevel: Some(10),
            maxlevel: Some(45),
            ..ListAsk::default()
        };
        let a = asked_from(2503, &ask, None, &[]).unwrap();
        assert_eq!(a.q.as_deref(), Some("Tom & Co/ä"));
        assert_eq!(
            list_url(&a),
            "https://a2-tracker.com/api.database.ashx?server=2503&page=3&limit=50&locale=en-US&sort=price&dir=desc&priced=all&q=Tom%20%26%20Co%2F%C3%A4&grade=Legend&category=Equip&tier=t3&minlevel=10&maxlevel=45"
        );
        assert_eq!(list_link(&a), "https://a2-tracker.com/database?page=3&limit=50&locale=en-US&sort=price&dir=desc&priced=all");
        assert_eq!(worlds_url(100000001, 2503), "https://a2-tracker.com/api.serverprices.ashx?item=100000001&server=2503");
        assert_eq!(history_url(100000001, 2503, 7), "https://a2-tracker.com/api.history.ashx?item=100000001&server=2503&days=7");
        // The pages linked to are pages the app opens (market.rs's own check).
        for link in [list_link(&a), item_link(4_294_967_295)] {
            assert!(crate::market::site_page(&link), "{link}");
        }
        // A long search is cut; an empty one isn't sent.
        let long = asked_from(1301, &ListAsk { q: Some("x".repeat(500)), ..ListAsk::default() }, None, &[]).unwrap();
        assert_eq!(long.q.map(|q| q.len()), Some(QUERY_MOST));
        assert_eq!(asked_from(1301, &ListAsk { q: Some(" \n ".into()), ..ListAsk::default() }, None, &[]).unwrap().q, None);
        // Refused before anything is asked.
        let bad = |ask: ListAsk| asked_from(1301, &ask, None, &[]).unwrap_err().kind;
        for ask in [
            ListAsk { sort: Some("price; drop".into()), ..ListAsk::default() },
            ListAsk { sort: Some("PRICE".into()), ..ListAsk::default() },
            ListAsk { dir: Some("up".into()), ..ListAsk::default() },
            ListAsk { priced: Some("some".into()), ..ListAsk::default() },
            ListAsk { page: Some(0), ..ListAsk::default() },
            ListAsk { page: Some(PAGE_MOST + 1), ..ListAsk::default() },
            ListAsk { minlevel: Some(-1), ..ListAsk::default() },
            ListAsk { maxlevel: Some(LEVEL_MOST + 1), ..ListAsk::default() },
            ListAsk { minlevel: Some(50), maxlevel: Some(10), ..ListAsk::default() },
            ListAsk { grade: Some("Legend&page=9".into()), ..ListAsk::default() },
            ListAsk { tier: Some("x".repeat(33)), ..ListAsk::default() },
        ] {
            assert_eq!(bad(ask.clone()), "invalid", "{ask:?}");
        }
        // Once a world's list offered its filters, only those.
        let facets = Facets { grades: vec!["Rare".into()], categories: vec!["Misc".into()], tiers: vec!["t1".into()] };
        assert!(asked_from(1301, &ListAsk { grade: Some("Rare".into()), ..ListAsk::default() }, Some(&facets), &[]).is_ok());
        assert_eq!(asked_from(1301, &ListAsk { grade: Some("Legend".into()), ..ListAsk::default() }, Some(&facets), &[]).unwrap_err().kind, "invalid");
        assert_eq!(asked_from(1301, &ListAsk { category: Some("Equip".into()), ..ListAsk::default() }, Some(&facets), &[]).unwrap_err().kind, "invalid");
        // Items, days and worlds.
        assert_eq!(item_id(100000001), Ok(100000001));
        for i in [0, -1, 4_294_967_296] {
            assert_eq!(item_id(i).unwrap_err().kind, "invalid");
        }
        assert_eq!((days_of(1), days_of(7), days_of(30)), (Ok(1), Ok(7), Ok(30)));
        assert!(days_of(2).is_err() && days_of(0).is_err() && days_of(31).is_err());
        assert_eq!(world_for(Some(2503), None, None), Ok(2503));
        assert_eq!(world_for(None, Some(1301), Some(2503)), Ok(1301));
        assert_eq!(world_for(None, None, Some(2503)), Ok(2503));
        assert_eq!(world_for(None, Some(9999), Some(2503)), Ok(2503), "a picked world no longer known gives way");
        assert_eq!(world_for(None, None, None).unwrap_err().kind, "no_world");
        for w in [9999, 0, -1, 70_000, 1100] {
            assert_eq!(world_for(Some(w), Some(1301), None).unwrap_err().kind, "invalid", "{w}");
        }
    }

    #[test]
    fn answers_are_kept_five_minutes_by_address_and_no_more_than_so_many() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let a = r.fetch(&url(1), list_from, &yes).unwrap();
        assert!(!a.cached && a.warning.is_none() && a.source.as_deref() == Some("Made-up source line"));
        let b = r.fetch(&url(1), list_from, &yes).unwrap();
        assert!(b.cached && Arc::ptr_eq(&a.answer, &b.answer));
        assert_eq!(fake.calls(), 1);
        // Bounded: the oldest goes.
        for n in 2..=KEPT_MOST + 1 {
            r.fetch(&url(n), list_from, &yes).unwrap();
        }
        assert_eq!(fake.calls(), KEPT_MOST + 1);
        assert_eq!(lock(&r.inner).kept.len(), KEPT_MOST);
        assert!(!lock(&r.inner).kept.contains_key(&url(1)));
        r.fetch(&url(2), list_from, &yes).unwrap();
        assert_eq!(fake.calls(), KEPT_MOST + 1, "still kept");
        r.fetch(&url(1), list_from, &yes).unwrap();
        assert_eq!(fake.calls(), KEPT_MOST + 2, "asked again");
        // Past five minutes: asked again.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Limits { fresh: Duration::from_millis(40), ..quick() });
        r.fetch(&url(1), list_from, &yes).unwrap();
        std::thread::sleep(Duration::from_millis(60));
        assert!(!r.fetch(&url(1), list_from, &yes).unwrap().cached);
        assert_eq!(fake.calls(), 2);
    }

    #[test]
    fn an_old_answer_stands_in_when_asking_fails() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Limits { fresh: Duration::from_millis(30), keep_old: Duration::from_millis(400), ..quick() });
        let first = r.fetch(&url(1), list_from, &yes).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        fake.then(Err(PriceError::new("unreachable", "couldn't reach A2-Tracker")));
        let old = r.fetch(&url(1), list_from, &yes).unwrap();
        assert!(old.cached && Arc::ptr_eq(&old.answer, &first.answer));
        assert_eq!(old.warning.map(|w| w.kind), Some("unreachable"));
        // Not when nothing was read, nor when it's too old.
        fake.then(Err(PriceError::new("unreachable", "couldn't reach A2-Tracker")));
        assert_eq!(r.fetch(&url(2), list_from, &yes).unwrap_err().kind, "unreachable");
        std::thread::sleep(Duration::from_millis(400));
        fake.then(Ok(reply(500, "")));
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().status, Some(500));
        // An answer that isn't one isn't kept.
        fake.then(Ok(reply(200, r#"{"ok":true}"#)));
        assert_eq!(r.fetch(&url(3), list_from, &yes).unwrap_err(), unexpected());
        assert!(!lock(&r.inner).kept.contains_key(&url(3)));
    }

    #[test]
    fn after_a_429_nothing_is_asked_till_its_time() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Limits { fresh: Duration::from_millis(30), ..quick() });
        r.fetch(&url(1), list_from, &yes).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        fake.then(Ok(Reply { status: 429, retry_after: Some("30".into()), ..Reply::default() }));
        let e = r.fetch(&url(2), list_from, &yes).unwrap_err();
        assert_eq!((e.kind, e.wait_s, e.message.as_str()), ("wait", Some(30), "A2-Tracker asked us to wait 30 s"));
        // Anything else: told to wait, without a request; what was read before, shown.
        let e = r.fetch(&url(3), worlds_from, &yes).unwrap_err();
        assert!(e.kind == "wait" && (29..=30).contains(&e.wait_s.unwrap()));
        let old = r.fetch(&url(1), list_from, &yes).unwrap();
        assert_eq!(old.warning.map(|w| w.kind), Some("wait"));
        assert_eq!(fake.calls(), 2);
        // Its time over: asked.
        lock(&r.inner).hold = Some(Hold::Wait(Instant::now()));
        assert!(r.fetch(&url(3), list_from, &yes).is_ok());
        assert_eq!(fake.calls(), 3);
    }

    #[test]
    fn a_long_429_is_waited_out_in_full() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        fake.then(Ok(Reply { status: 429, retry_after: Some("3600".into()), ..Reply::default() }));
        let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert_eq!((e.kind, e.wait_s), ("wait", Some(3600)));
        assert!(e.message.contains("3600 s"));
        // Past where a 15-minute cap would have let go: still held, nothing asked.
        let left = match &lock(&r.inner).hold {
            Some(Hold::Wait(until)) => until.duration_since(Instant::now()),
            _ => panic!("no hold"),
        };
        assert!(left > Duration::from_secs(3590));
        let e = r.fetch(&url(2), list_from, &yes).unwrap_err();
        assert!(e.kind == "wait" && e.wait_s.unwrap() > 3590);
        assert_eq!(fake.calls(), 1);
    }

    #[test]
    fn holds_are_kept_across_a_restart() {
        let dir = scratch("hold");
        let file = dir.join(HOLD_FILE);
        // A 403: kept for its hour, by a reader made after (as at the next start).
        let fake = Arc::new(Fake::default());
        let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        fake.then(Ok(reply(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-test"}"#)));
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().kind, "refused");
        let saved: SavedHold = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(saved.kind, "refused");
        // Only the kind and the time: never the ref, nothing of A2-Tracker's.
        assert!(!std::fs::read_to_string(&file).unwrap().contains("0000-test"));
        let fake2 = Arc::new(Fake::default());
        let again = Reader::with(Box::new(Arc::clone(&fake2)), quick(), Some(file.clone()));
        let e = again.fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(e.kind == "refused" && e.wait_s.unwrap() > 3500 && e.reference.is_none());
        assert_eq!(fake2.calls(), 0);
        // A 429's wait likewise.
        let fake3 = Arc::new(Fake::default());
        std::fs::remove_file(&file).unwrap();
        let r = Reader::with(Box::new(Arc::clone(&fake3)), quick(), Some(file.clone()));
        fake3.then(Ok(Reply { status: 429, retry_after: Some("600".into()), ..Reply::default() }));
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().kind, "wait");
        let again = Reader::with(Box::new(Arc::clone(&fake3)), quick(), Some(file.clone()));
        let e = again.fetch(&url(2), list_from, &yes).unwrap_err();
        assert!(e.kind == "wait" && (590..=600).contains(&e.wait_s.unwrap()));
        assert_eq!(fake3.calls(), 1);
        // One that has ended, or a file that isn't one, holds nothing.
        assert!(read_hold(&file, u64::MAX).is_none());
        std::fs::write(&file, "{not json").unwrap();
        assert!(read_hold(&file, 0).is_none());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn after_a_403_nothing_is_asked_for_an_hour_and_its_ref_is_kept() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        fake.then(Ok(reply(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-test"}"#)));
        let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert_eq!((e.kind, e.reference.as_deref(), e.wait_s, e.status), ("refused", Some("0000-test"), Some(3600), Some(403)));
        assert!(e.message.contains("0000-test"));
        let again = r.fetch(&history_url(1, 1301, 7), history_from, &yes).unwrap_err();
        assert_eq!((again.kind, again.reference.as_deref()), ("refused", Some("0000-test")));
        assert!(again.wait_s.unwrap() > 3500);
        assert_eq!(fake.calls(), 1);
        // Turning prices off and on again doesn't lift it.
        r.set_enabled(false);
        r.set_enabled(true);
        assert_eq!(r.fetch(&url(2), list_from, &yes).unwrap_err().kind, "refused");
        assert_eq!(fake.calls(), 1);
        // The error, as the page sees it.
        let json = serde_json::to_value(&e).unwrap();
        assert_eq!((json["kind"].as_str(), json["ref"].as_str(), json["wait_s"].as_u64()), (Some("refused"), Some("0000-test"), Some(3600)));
    }

    #[test]
    fn a_busy_history_is_held_and_asked_once_more_later() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let busy_url = history_url(100000001, 1301, 30);
        fake.then(Ok(reply(503, r#"{"ok":false,"error":"history_busy"}"#)));
        let e = r.fetch(&busy_url, history_from, &yes).unwrap_err();
        assert_eq!((e.kind, e.wait_s, e.code.as_deref()), ("history_busy", Some(45), Some("history_busy")));
        let e = r.fetch(&busy_url, history_from, &yes).unwrap_err();
        assert!(e.kind == "history_busy" && e.wait_s.unwrap() <= 45);
        assert_eq!(fake.calls(), 1, "held: not asked");
        // Another address is asked; this one once its hold is over.
        assert!(r.fetch(&history_url(100000001, 1301, 7), history_from, &yes).is_ok());
        lock(&r.inner).busy.insert(busy_url.clone(), Instant::now());
        assert!(r.fetch(&busy_url, history_from, &yes).is_ok());
        assert_eq!(fake.calls(), 3);
    }

    #[test]
    fn off_asks_nothing_and_forgets() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        r.fetch(&url(1), list_from, &yes).unwrap();
        lock(&r.inner).facets.insert(1301, Facets::default());
        r.set_enabled(false);
        {
            let inner = lock(&r.inner);
            assert!(inner.kept.is_empty() && inner.facets.is_empty());
        }
        for e in [r.fetch(&url(1), list_from, &yes).unwrap_err(), r.list(&Asked::first(1301), &yes).unwrap_err(), r.worlds(1, 1301, None, &yes).unwrap_err(), r.history(1, 1301, 7, &yes).unwrap_err()] {
            assert_eq!(e.kind, "off");
        }
        assert_eq!(fake.calls(), 1);
        r.set_enabled(true);
        assert!(!r.fetch(&url(1), list_from, &yes).unwrap().cached);
        assert_eq!(fake.calls(), 2);
        // An answer landing after prices went off isn't kept.
        let fake = Fake::pausing(Duration::from_millis(150));
        let r = Arc::new(reader(&fake, quick()));
        let asking = Arc::clone(&r);
        let t = std::thread::spawn(move || asking.fetch(&url(1), list_from, &yes));
        std::thread::sleep(Duration::from_millis(50));
        r.set_enabled(false);
        r.set_enabled(true);
        assert!(t.join().unwrap().is_ok());
        assert!(lock(&r.inner).kept.is_empty());
        // Nor its filter values (a list's), off and on, or off.
        for back_on in [true, false] {
            let asking = Arc::clone(&r);
            let t = std::thread::spawn(move || asking.list(&Asked::first(1301), &yes));
            std::thread::sleep(Duration::from_millis(50));
            r.set_enabled(false);
            if back_on {
                r.set_enabled(true);
            }
            let _ = t.join().unwrap();
            let inner = lock(&r.inner);
            assert!(inner.kept.is_empty() && inner.facets.is_empty(), "back on: {back_on}");
        }
    }

    #[test]
    fn asks_waiting_their_turn_are_dropped_once_the_window_is_hidden() {
        let fake = Fake::pausing(Duration::from_millis(200));
        let r = Arc::new(reader(&fake, quick()));
        let up = Arc::new(AtomicBool::new(true));
        let ask = |n: usize| {
            let (r, up) = (Arc::clone(&r), Arc::clone(&up));
            let t = std::thread::spawn(move || r.fetch(&url(n), list_from, &|| up.load(Ordering::SeqCst)));
            std::thread::sleep(Duration::from_millis(30));
            t
        };
        // One out, two waiting; then the window is hidden.
        let ts: Vec<_> = (1..=3).map(ask).collect();
        up.store(false, Ordering::SeqCst);
        let kinds: Vec<Option<&str>> = ts.into_iter().map(|t| t.join().unwrap().err().map(|e| e.kind)).collect();
        assert_eq!(kinds, [None, Some("hidden"), Some("hidden")]);
        assert_eq!(fake.urls(), [url(1)]);
        let inner = lock(&r.inner);
        assert!(inner.queue.is_empty() && inner.flights.is_empty() && inner.parked == 0 && !inner.flying);
        drop(inner);
        // Up again: asked as ever.
        up.store(true, Ordering::SeqCst);
        assert!(r.fetch(&url(2), list_from, &|| up.load(Ordering::SeqCst)).is_ok());
        assert_eq!(fake.calls(), 2);
    }

    #[test]
    fn a_request_that_panics_gives_its_turn_back() {
        struct Panics(AtomicUsize);
        impl Transport for Arc<Panics> {
            fn get(&self, _url: &str) -> Result<Reply, PriceError> {
                if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                    panic!("made-up failure in the connection");
                }
                Ok(reply(200, LIST))
            }
        }
        let t = Arc::new(Panics(AtomicUsize::new(0)));
        let r = Reader::with(Box::new(Arc::clone(&t)), Limits { turn_most: Duration::from_millis(500), ..quick() }, None);
        let hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {}));
        let caught = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| r.fetch(&url(1), list_from, &yes)));
        std::panic::set_hook(hook);
        assert!(caught.is_err());
        {
            let inner = lock(&r.inner);
            assert!(!inner.flying && inner.flights.is_empty() && inner.last_end.is_some());
        }
        // The next ask is asked, not left waiting for a turn that never comes.
        assert!(r.fetch(&url(2), list_from, &yes).is_ok());
        assert_eq!(t.0.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn the_agreed_limits_are_the_ones_kept() {
        let l = Limits::default();
        assert_eq!((l.fresh, l.keep_old, l.gap, l.turn_most), (Duration::from_secs(300), Duration::from_secs(1800), Duration::from_secs(1), Duration::from_secs(40)));
        assert_eq!((REFUSED_FOR, BUSY_HOLD), (Duration::from_secs(3600), Duration::from_secs(45)));
        assert!((30..=60).contains(&BUSY_HOLD.as_secs()));
        assert_eq!((QUEUE_MOST, PARKED_MOST, KEPT_MOST, PER_PAGE), (3, 8, 48, 50));
        // The real gap, as kept: two addresses one after the other, a second apart at least.
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Limits { gap: GAP, ..quick() });
        r.fetch(&url(1), list_from, &yes).unwrap();
        r.fetch(&url(2), list_from, &yes).unwrap();
        let asked = lock(&fake.asked).clone();
        assert!(asked[1].1.duration_since(asked[0].2) >= Duration::from_secs(1));
    }

    #[test]
    fn nothing_is_asked_with_prices_off_or_the_window_hidden() {
        assert_eq!(gate(false, || panic!("not asked when off")).unwrap_err().kind, "off");
        assert_eq!(gate(true, || false).unwrap_err().kind, "hidden");
        assert!(gate(true, || true).is_ok());
    }

    #[test]
    fn one_request_at_a_time_and_the_same_address_once() {
        // Three asks of one address at once: one request, one answer for all.
        let fake = Fake::pausing(Duration::from_millis(150));
        let r = Arc::new(reader(&fake, quick()));
        let ts: Vec<_> = (0..3)
            .map(|_| {
                let r = Arc::clone(&r);
                std::thread::spawn(move || r.fetch(&url(1), list_from, &yes))
            })
            .collect();
        let answers: Vec<Served> = ts.into_iter().map(|t| t.join().unwrap().unwrap()).collect();
        assert_eq!(fake.calls(), 1);
        assert!(answers.iter().all(|a| Arc::ptr_eq(&a.answer, &answers[0].answer)));
        assert!(r.fetch(&url(1), list_from, &yes).unwrap().cached);
        assert_eq!(lock(&r.inner).parked, 0);
        // Different addresses at once: one after another, the gap between.
        let fake = Fake::pausing(Duration::from_millis(60));
        let r = Arc::new(reader(&fake, Limits { gap: Duration::from_millis(120), ..quick() }));
        let ts: Vec<_> = (1..=3)
            .map(|n| {
                let r = Arc::clone(&r);
                std::thread::spawn(move || r.fetch(&url(n), list_from, &yes))
            })
            .collect();
        for t in ts {
            t.join().unwrap().unwrap();
        }
        assert_eq!(fake.most_out.load(Ordering::SeqCst), 1);
        let mut asked = lock(&fake.asked).clone();
        asked.sort_by_key(|a| a.1);
        assert_eq!(asked.len(), 3);
        for w in asked.windows(2) {
            assert!(w[1].1.duration_since(w[0].2) >= Duration::from_millis(120), "the gap");
        }
    }

    #[test]
    fn a_burst_of_asks_gives_way_to_the_newest() {
        let fake = Fake::pausing(Duration::from_millis(250));
        let r = Arc::new(reader(&fake, quick()));
        let ask = |n: usize| {
            let r = Arc::clone(&r);
            let t = std::thread::spawn(move || r.fetch(&url(n), list_from, &yes));
            std::thread::sleep(Duration::from_millis(40));
            t
        };
        // One out, three waiting, then a fifth: the oldest waiting gives way, asking nothing.
        let ts: Vec<_> = (1..=5).map(ask).collect();
        let kinds: Vec<Option<&str>> = ts.into_iter().map(|t| t.join().unwrap().err().map(|e| e.kind)).collect();
        assert_eq!(kinds, [None, Some("superseded"), None, None, None]);
        assert_eq!(fake.urls(), [url(1), url(3), url(4), url(5)]);
        let inner = lock(&r.inner);
        assert!(inner.queue.is_empty() && inner.flights.is_empty() && inner.superseded.is_empty() && inner.parked == 0 && !inner.flying);
    }

    #[test]
    fn answers_for_the_page() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let asked = Asked::first(1301);
        let mut list = r.list(&asked, &yes).unwrap();
        assert_eq!((list.total, list.page, list.pages, list.per_page, list.items.len()), (Some(123), 2, 3, 50, 5));
        assert_eq!((list.meta.world, list.meta.world_name.as_deref(), list.meta.world_region, list.meta.world_side), (1301, Some("Siel"), Some("Europe"), Some("Elyos")));
        assert_eq!((list.meta.cached, list.meta.delay_s, list.meta.stale_after_s, list.meta.link.as_str()), (false, 300, 900, list_link(&asked).as_str()));
        // Seen long ago: stale; no price: not.
        assert!(list.items[0].stale && !list.items[1].stale);
        // Its facets now check that world's filters.
        assert_eq!(r.asked(1301, &ListAsk { tier: Some("t2".into()), ..ListAsk::default() }, &[]).unwrap_err().kind, "invalid");
        assert!(r.asked(1301, &ListAsk { tier: Some("t3".into()), ..ListAsk::default() }, &[]).is_ok());
        assert!(r.asked(2503, &ListAsk { tier: Some("t2".into()), ..ListAsk::default() }, &[]).is_ok(), "another world: the plain rule");
        // The app's own data.
        annotate_rows(&mut list.items, |i| match i {
            100000001 => Some(("Own Blade".into(), Some("Unique".into()))),
            100000002 => Some(("Own Pebble".into(), None)),
            _ => None,
        });
        let i = &list.items;
        assert_eq!((i[0].known, i[0].app_name.as_deref(), i[0].app_grade.as_deref(), i[0].grade_class.as_deref()), (true, Some("Own Blade"), Some("Unique"), Some("Unique")));
        assert_eq!((i[1].known, i[1].app_grade.as_deref(), i[1].grade_class.as_deref()), (true, None, Some("Common")));
        assert_eq!((i[2].known, i[2].grade_class.as_deref()), (false, Some("Rare")));
        assert_eq!(i[3].grade_class.as_deref(), Some("Special"));
        assert_eq!(i[4].grade_class, None);
        let json = serde_json::to_value(&list).unwrap();
        for key in ["world", "fetched_ms", "cached", "age_s", "delay_s", "stale_after_s", "data_source", "link", "warning", "asked", "total", "pages", "items", "facets"] {
            assert!(json.get(key).is_some(), "{key}");
        }
        assert_eq!(json["items"][1]["price"], Value::Null);
        // An item on every world: the one shown and yours marked.
        let w = r.worlds(100000001, 1301, Some(2301), &yes).unwrap();
        assert_eq!((w.primary_price, w.meta.link.as_str()), (Some(2500), "https://a2-tracker.com/item/100000001"));
        assert_eq!(w.rows.iter().map(|r| (r.world, r.shown, r.yours, r.stale)).collect::<Vec<_>>(), [(1301, true, false, true), (2301, false, true, false), (1999, false, false, true)]);
        // A history, then the list again: from memory, nothing asked.
        let h = r.history(100000001, 1301, 7, &yes).unwrap();
        assert_eq!((h.days, h.points.len(), h.lowest.as_ref().and_then(|a| a.price)), (7, 2, Some(2000)));
        let calls = fake.calls();
        assert!(r.list(&asked, &yes).unwrap().meta.cached);
        assert_eq!(fake.calls(), calls);
    }

    #[test]
    fn the_setup_offers_the_apps_worlds() {
        let s = prices_setup(true, Some(1301), Some(2503));
        assert_eq!((s.world, s.shown), (Some(1301), Some(1301)));
        assert_eq!(prices_setup(true, None, Some(2503)).shown, Some(2503));
        assert_eq!(prices_setup(true, Some(9999), None).world, None);
        assert_eq!(prices_setup(false, None, None).shown, None);
        assert_eq!(s.worlds.len(), servers().len());
        let triniel = s.worlds.iter().find(|w| w.id == 2503).unwrap();
        assert_eq!((triniel.name.as_str(), triniel.region, triniel.side), ("Triniel", "Asia", "Asmodian"));
        assert_eq!(s.link, "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=current");
    }

    #[test]
    fn the_favourites_are_one_list_asked_for_by_id() {
        // As the settings keep them (in the order added): asked in order of ID, each once.
        let kept = [610511014, 100000002, 100000001, 100000002];
        assert_eq!(favourite_ids(&kept), [100000001, 100000002, 610511014]);
        // Its order and page as asked; everything else that narrows a list doesn't apply, and
        // every item shows, with an ask or not.
        let ask = ListAsk {
            favourites: true,
            page: Some(2),
            sort: Some("price".into()),
            dir: Some("desc".into()),
            priced: Some("current".into()),
            q: Some("blade".into()),
            grade: Some("Rare".into()),
            minlevel: Some(10),
            ..ListAsk::default()
        };
        let a = asked_from(1301, &ask, None, &kept).unwrap();
        assert!(a.favourites && a.q.is_none() && a.grade.is_none() && a.minlevel.is_none());
        assert_eq!(list_url(&a), "https://a2-tracker.com/api.database.ashx?server=1301&page=2&limit=50&locale=en-US&sort=price&dir=desc&priced=all&ids=100000001,100000002,610511014");
        // The same ones in another order: the same address (and so the same kept answer).
        assert_eq!(list_url(&asked_from(1301, &ask, None, &[100000001, 610511014, 100000002]).unwrap()), list_url(&a));
        // Its page on A2-Tracker (whose address takes no IDs): the whole catalogue, in that order.
        assert_eq!(list_link(&a), "https://a2-tracker.com/database?page=1&limit=50&locale=en-US&sort=price&dir=desc&priced=all");
        assert!(crate::market::site_page(&list_link(&a)));
        // An odd order or page is still refused, before anything is asked.
        assert_eq!(asked_from(1301, &ListAsk { favourites: true, sort: Some("x".into()), ..ListAsk::default() }, None, &kept).unwrap_err().kind, "invalid");
        assert_eq!(asked_from(1301, &ListAsk { favourites: true, page: Some(0), ..ListAsk::default() }, None, &kept).unwrap_err().kind, "invalid");
        // None starred: nothing to ask for.
        assert_eq!(asked_from(1301, &ListAsk { favourites: true, ..ListAsk::default() }, None, &[]).unwrap_err().kind, "no_favourites");
        assert_eq!(asked_from(1301, &ListAsk { favourites: true, ..ListAsk::default() }, None, &[0]).unwrap_err().kind, "no_favourites");
        // No more than A2-Tracker takes in one list: the first kept.
        let many: Vec<u32> = (1..=150).rev().collect();
        let ids = asked_from(1301, &ListAsk { favourites: true, ..ListAsk::default() }, None, &many).unwrap().ids;
        assert_eq!(ids, (51..=150).collect::<Vec<u32>>());
        assert_eq!(list_url(&Asked { ids: (1..=150).collect(), ..Asked::first(1301) }).matches(',').count(), IDS_MOST - 1);
        // The plain list never asks by ID, whatever is starred.
        assert!(!list_url(&asked_from(1301, &ListAsk::default(), None, &kept).unwrap()).contains("ids="));
    }

    #[test]
    fn the_favourites_ask_nothing_with_none_with_prices_off_or_the_window_hidden() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let favs = ListAsk { favourites: true, ..ListAsk::default() };
        // None starred: refused, nothing asked.
        assert_eq!(r.asked(1301, &favs, &[]).unwrap_err().kind, "no_favourites");
        // The window hidden when its turn comes: not asked.
        let asked = r.asked(1301, &favs, &[100000002, 100000001]).unwrap();
        assert_eq!(r.list(&asked, &|| false).unwrap_err().kind, "hidden");
        assert_eq!(fake.calls(), 0);
        // Asked: one request, for every ID, over the whole catalogue (one with no ask is "no
        // data", not left out).
        let list = r.list(&asked, &yes).unwrap();
        assert_eq!(fake.urls(), ["https://a2-tracker.com/api.database.ashx?server=1301&page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=all&ids=100000001,100000002"]);
        assert!(list.asked.favourites && list.asked.priced == "all");
        assert_eq!(list.items.iter().find(|x| x.item == 100000002).map(|x| x.price), Some(None));
        // The same again: from memory.
        assert!(r.list(&asked, &yes).unwrap().meta.cached);
        assert_eq!(fake.calls(), 1);
        // What its answer offers to filter by isn't kept to check the whole list's filters.
        assert!(!lock(&r.inner).facets.contains_key(&1301));
        // Prices off: nothing asked, whatever is starred.
        r.set_enabled(false);
        let other = r.asked(1301, &favs, &[100000003]).unwrap();
        assert_eq!(r.list(&other, &yes).unwrap_err().kind, "off");
        assert_eq!(fake.calls(), 1);
        // And the command's own gate comes first: off, then hidden.
        assert_eq!(gate(false, || panic!("not asked when off")).unwrap_err().kind, "off");
        assert_eq!(gate(true, || false).unwrap_err().kind, "hidden");
    }

    #[test]
    fn an_old_settings_file_turns_prices_on_and_picks_no_world() {
        let dir = std::env::temp_dir().join(format!("glass-cannon-a2t-{}-{}", std::process::id(), crate::hotkeys::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let load = |json: &str| {
            std::fs::write(dir.join("settings.json"), json).unwrap();
            crate::store::Settings::load(&dir)
        };
        let s = load(r#"{"market_source":"questlog","inspect_lookups":false}"#);
        assert!(s.market_prices && s.market_world.is_none());
        let s = load(r#"{"market_prices":false,"market_world":1301}"#);
        assert!(!s.market_prices && s.market_world == Some(1301));
        assert_eq!(load(r#"{"market_world":9999}"#).market_world, None);
        std::fs::remove_dir_all(dir).ok();
    }
}
