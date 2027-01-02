//! A2-Tracker's prices in the market window: its public guest view of the trade broker (the
//! lowest ask each item has on a world, 5 minutes delayed), read under the written licence
//! A2-Tracker gave Glass Cannon (see THIRD_PARTY.md).
//!
//! It's one of the sources prices can come from ([`crate::prices`]: the switch between them
//! and the page's price commands are there), and is asked only while it's the one picked:
//! another picked is, for this file, the same as prices off.
//!
//! This is one more thing the app goes online for, and only when you do something in the
//! market window's [market], [favourites], [world market], [drops] or [kina] tab with prices
//! on: a search, a page, a sort or a filter, a world, "current asks" or "whole catalogue", an
//! item opened, the favourites shown (one list for them all, by ID: [`favourite_ids`]), the
//! Kina chests shown (one list for the three, by ID: [`KINA_CHESTS`]), a world's World Market
//! board shown ([world market]: one request for the whole board, which the page then sorts,
//! filters and pages without asking), the market drops shown ([drops]: every world's, or
//! one world's). Nothing is asked when its page loads, while the window is hidden, or on a
//! timer, and nothing is fetched ahead. One more of your actions asks, through the same
//! reader and its limits: a click on the market pins widget's refresh (overlay → market
//! pins: one list of the pinned items by ID, or the world's board; see
//! [`crate::marketpins`]), which has a gate of its own (the overlay showing with that widget
//! on) in place of the market window's. Turned off (settings → general), nothing is asked of
//! A2-Tracker at all and what was read is forgotten. Nothing of it is written to disk or goes
//! in a shared setup.
//!
//! Five routes, plain GETs answered in JSON, with the plain browser User-Agent A2-Tracker
//! told the app to send ([`USER_AGENT`]: here only, never to another site) and the app's name
//! and version in a header of its own, which A2-Tracker logs and decides nothing by
//! ([`CLIENT_HEADER`]), with the one `Sec-Fetch-Site: none` its check wants ([`FETCH_HEADER`]:
//! "no web page started this", which is true), and no cookies, Referer or Origin: the list (`/api.database.ashx`),
//! one item on every world (`/api.serverprices.ashx`), one item's price history
//! (`/api.history.ashx`), a world's World Market board (`/api.servercompare.ashx?server=`,
//! [`Reader::board`]) and the market drops feed (`/api.a2market.ashx`, with `?server=` or
//! without, [`Reader::drops`]). The World
//! Market's fees are read from the board's answer ([`WorldMarketTerms`], its rates exactly:
//! [`Rate`]), never written in the app; a Kina chest's figures ("kina-chests") are never
//! taken for Kina. The limits agreed with A2-Tracker are kept here, where a page can't get
//! round them:
//! - one request at a time across all five, at least [`GAP`] after the last one ended; an
//!   address asked again while it's under way, or waiting its turn, waits for that answer
//!   rather than asking twice; at most [`QUEUE_MOST`] wait their turn, and a newer ask
//!   takes the oldest one's place (that one is told so and asks nothing);
//! - every answer kept [`FRESH`] (5 minutes) by its address, and served from memory then;
//! - a 429 stops all asking for its Retry-After, in full (see [`retry_after_s`]);
//! - a refusal (403 `access_restricted`, whatever its ref) stops all asking for a step of the
//!   ladder A2-Tracker agreed to ([`LADDER`]): 1 minute after the first, 2 after the second in
//!   a row, 5 after the third, 10 from the fourth on. Only the first successful answer
//!   ends the row, and only a refusal adds to it (see [`Inner::row`]). The ref is shown each
//!   time, at the last step too; which route was refused, and when, is kept in memory with it;
//! - both of those are kept across a restart, and between two copies of the app running at
//!   once, in [`HOLD_FILE`]: its kind, when it ends and the step, nothing else. It's read as
//!   the app starts and again just before each request. A refusal in it counts in the row
//!   until an answer succeeds, however long ago it was, as one this run saw itself does. A
//!   429 or a 403 is one by its status alone, even when the rest of it is cut short;
//! - a busy history (503 `history_busy`) holds that address for [`BUSY_HOLD`], and is no step
//!   of the ladder;
//! - the reader never asks again by itself: a wait over, the next request is the next thing
//!   you do, and it's one request;
//! - a page made again (the launcher let it go meanwhile) says so (`kept`), and gets what's
//!   still in memory or nothing: such an ask never goes to A2-Tracker ([`Reader::if_kept`]);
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

use serde::ser::SerializeStruct as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::inspect::{region, servers};
use crate::prices::{Call, Can, Part, PriceSource, SourceInfo};
use crate::shell::Page;
use crate::{lock, AppState};

/// A2-Tracker as one of the sources prices can come from (see [`crate::prices`]).
pub const INFO: SourceInfo = SourceInfo {
    id: "a2-tracker",
    name: "A2-Tracker",
    host: Some("a2-tracker.com"),
    online: true,
    credit: "A2-Tracker's public view. Lowest asks, not sales",
    can: Can { list: true, worlds: true, history: true, board: true, drops: true, chests: true },
};
/// A2-Tracker's site: the three routes and the pages linked to are on it, nowhere else.
const ORIGIN: &str = "https://a2-tracker.com";
/// Since 29 December 2026 A2-Tracker's own check lets only a plain browser string through.
/// This exact one, with nothing added, is sent at A2-Tracker's written instruction, and to
/// A2-Tracker only (so it's private to this file); who the app is, [`CLIENT_HEADER`] says.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
/// Items a page of the list holds (as A2-Tracker's own list).
pub const PER_PAGE: u32 = 50;
/// The header that says who asks, for A2-Tracker's log, and what it says.
const CLIENT_HEADER: &str = "X-Client";
const CLIENT: &str = concat!("glass-cannon/", env!("CARGO_PKG_VERSION"));
/// What A2-Tracker's check also wants on a request, as its operator wrote on 29 December
/// 2026: one of the Fetch standard's `Sec-Fetch-*` headers, whatever it says (a probe that
/// day: refused without one, answered with this). The value sent is the true one: `none`
/// means no web page started the request, and none did; the player's action in the app did.
const FETCH_HEADER: &str = "Sec-Fetch-Site";
const FETCH: &str = "none";
/// How long an answer is served from memory without asking again.
const FRESH: Duration = Duration::from_secs(300);
/// The same, in seconds, for what tells the player how old figures are.
pub const FRESH_S: u64 = FRESH.as_secs();
/// How long an answer is kept to show, marked, when asking again can't be done.
const KEEP_OLD: Duration = Duration::from_secs(1800);
/// Answers kept at most (the oldest goes first).
const KEPT_MOST: usize = 48;
/// World Market boards past their 5 minutes kept at most, of those (the oldest goes first):
/// a board is the whole of a world's market, about a megabyte in memory now and several at
/// its most, and stepping through the worlds asks for one each. (One under 5 minutes old is
/// kept: it's what's served instead of asking again.)
const BOARDS_KEPT: usize = 4;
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
/// kind, when it ends and the refusals' step, nothing of A2-Tracker's data.
const HOLD_FILE: &str = "a2tracker-hold.json";
/// How long nothing is asked after A2-Tracker refused a request (403): after the first, the
/// second in a row, the third, and the fourth and every later one (as agreed with
/// A2-Tracker on 2026-12-29).
const LADDER: [Duration; 4] = [Duration::from_secs(60), Duration::from_secs(120), Duration::from_secs(300), Duration::from_secs(600)];
/// The wait v0.68.0 and earlier gave every refusal, whose [`HOLD_FILE`] says no step. It was
/// that version's own, asked for by nobody, and isn't kept: of one found, the first step's
/// wait is, from when it was refused (see [`SavedHold::left`]).
const REFUSED_BEFORE: Duration = Duration::from_secs(3600);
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
/// The trade broker's three Kina chests, by the game's item ID, with the Kina each holds
/// (as their names say, in A2-Tracker's list and in the game's data: "Kina Chest:
/// 10,000,000 Kina" is 516130001, the dearest first). The [kina] tab asks for the three in
/// one list ([`ListAsk::chests`]); a list's row for one says what it holds
/// ([`Row::chest_kinah`]).
pub const KINA_CHESTS: [(u32, u64); 3] = [(516_130_001, 10_000_000), (516_140_001, 2_000_000), (516_150_001, 400_000)];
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
/// refused, 403: its ref to show, `wait_s` until the app may ask again, and [`Refusal`]),
/// `history_busy` (503: `wait_s` before asking once more), `busy` (too many asks at once here: try again),
/// `superseded` (a newer ask took this one's place: nothing to show), `bad_request` (A2-Tracker
/// refused what was asked, 400: `code`), `unreachable` (no connection), `failed` (anything
/// else: `status` and `code` when there were).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PriceError {
    pub kind: &'static str,
    pub message: String,
    pub wait_s: Option<u64>,
    pub reference: Option<Box<str>>,
    /// Which refusal in the row it is, and of what (`refused` only).
    pub refusal: Option<Box<Refusal>>,
    pub code: Option<Box<str>>,
    pub status: Option<u16>,
    /// The matching A2-Tracker page, for the link the window always shows.
    pub link: Option<Box<str>>,
}

/// A refusal, besides its ref.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    /// Its step on [`LADDER`]: 1 to 4 (the fourth in a row and every later one).
    pub step: u8,
    /// Which of the five routes was refused ([`route_of`]) and when (Unix ms). None when it
    /// was another run of the app that was.
    pub route: Option<&'static str>,
    pub at_ms: Option<u64>,
}

/// Every field is there for the page, null when there's nothing to say. The ref goes by two
/// names, `ref` as ever and `reference`.
impl Serialize for PriceError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let refusal = self.refusal.as_deref();
        let mut out = s.serialize_struct("PriceError", 11)?;
        out.serialize_field("kind", self.kind)?;
        out.serialize_field("message", &self.message)?;
        out.serialize_field("wait_s", &self.wait_s)?;
        out.serialize_field("ref", &self.reference)?;
        out.serialize_field("reference", &self.reference)?;
        out.serialize_field("step", &refusal.map(|r| r.step))?;
        out.serialize_field("route", &refusal.and_then(|r| r.route))?;
        out.serialize_field("at_ms", &refusal.and_then(|r| r.at_ms))?;
        out.serialize_field("code", &self.code)?;
        out.serialize_field("status", &self.status)?;
        out.serialize_field("link", &self.link)?;
        out.end()
    }
}

impl PriceError {
    pub(crate) fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self { kind, message: message.into(), wait_s: None, reference: None, refusal: None, code: None, status: None, link: None }
    }

    pub(crate) fn with_link(mut self, link: &str) -> Self {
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

pub(crate) fn off() -> PriceError {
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

fn refused(reference: Option<String>, refusal: Refusal, s: u64) -> PriceError {
    let said = reference.as_deref().map_or(String::new(), |r| format!(" (ref {r})"));
    PriceError {
        wait_s: Some(s),
        reference: reference.map(String::into_boxed_str),
        refusal: Some(Box::new(refusal)),
        status: Some(403),
        ..PriceError::new("refused", format!("A2-Tracker refused the request{said}: the app won't ask it anything for {s} s"))
    }
}

fn history_busy(s: u64) -> PriceError {
    PriceError { wait_s: Some(s), code: Some("history_busy".into()), ..PriceError::new("history_busy", format!("A2-Tracker's price history is busy: try again in {s} s")) }
}

fn busy() -> PriceError {
    PriceError::new("busy", "too many price requests at once: try again in a moment")
}

fn hidden() -> PriceError {
    PriceError::new("hidden", "the market page isn't showing")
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

/// An ISO time with its offset (`2026-12-19T15:06:28.346+09:00`, `…06:21:08.865Z`, or hours
/// alone, `…+00`; up to nine digits of a second) as Unix milliseconds; none for anything
/// else, or before 1970.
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
        [sign @ (b'+' | b'-'), h1, h2] if h1.is_ascii_digit() && h2.is_ascii_digit() => {
            let oh = i64::from((h1 - b'0') * 10 + (h2 - b'0'));
            if oh > 14 {
                return None;
            }
            if *sign == b'-' { -oh * 60 } else { oh * 60 }
        }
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
    /// What the price is in, in A2-Tracker's word for it ("Kinah" for items).
    pub currency: Option<String>,
    /// The item's World Market pool (its asks on the worlds that share one), if given.
    pub pool: Option<ItemPool>,
    /// The Kina it holds, for one of the [`KINA_CHESTS`].
    pub chest_kinah: Option<u64>,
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

/// An item's World Market pool, as the list gives it with each item: the item's lowest ask
/// on each world that shares its World Market (one a world), summed up. Each figure is
/// none when missing or not a number, never 0.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ItemPool {
    /// The middle of those asks, whole: one between two asks (a half) is rounded half up.
    pub median: Option<u64>,
    /// The cheapest of them, and the dearest.
    pub min: Option<u64>,
    pub max: Option<u64>,
    /// How many of the pool's worlds have an ask for it.
    pub servers: Option<u64>,
}

/// The World Market pool the list's world is in, as its answer says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ListPool {
    /// A2-Tracker's ID for the pool.
    pub id: Option<String>,
    /// Its name ("Region · Side").
    pub label: Option<String>,
    /// How many worlds share it.
    pub servers: Option<u64>,
    /// An item asked on fewer of them than this is thinly priced.
    pub min_servers: Option<u64>,
}

/// An item's pool: none when it isn't an object or has none of its four figures.
fn item_pool(v: &Value) -> Option<ItemPool> {
    if !v.is_object() {
        return None;
    }
    let p = ItemPool { median: kina(&v["median"]), min: kina(&v["min"]), max: kina(&v["max"]), servers: count(&v["servers"]) };
    (p.median.is_some() || p.min.is_some() || p.max.is_some() || p.servers.is_some()).then_some(p)
}

fn list_pool(v: &Value) -> Option<ListPool> {
    if !v.is_object() {
        return None;
    }
    let id = text(v, "worldMarketId").or_else(|| uint(&v["worldMarketId"]).map(|n| n.to_string()));
    let p = ListPool { id, label: text(v, "label"), servers: count(&v["servers"]), min_servers: count(&v["minServers"]) };
    (p.id.is_some() || p.label.is_some() || p.servers.is_some() || p.min_servers.is_some()).then_some(p)
}

/// The Kina one of the [`KINA_CHESTS`] holds.
pub fn chest_kinah(item: u32) -> Option<u64> {
    KINA_CHESTS.iter().find(|c| c.0 == item).map(|c| c.1)
}

#[derive(Debug, Clone, PartialEq)]
pub struct ListBody {
    total: Option<u64>,
    page: Option<u64>,
    pages: Option<u64>,
    rows: Vec<Row>,
    facets: Facets,
    pool: Option<ListPool>,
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
        currency: text(v, "currency"),
        pool: item_pool(&v["pool"]),
        chest_kinah: chest_kinah(item),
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
        pool: list_pool(&v["pool"]),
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

// ---------------------------------------------------------------- the board and the drops

/// Rows read at most from one World Market board (an answer is the whole board: some 800
/// items on a world in December 2026).
const BOARD_ROWS_MOST: usize = 5000;
/// Drops kept at most from one answer (the feed sends its newest 100).
const DEALS_MOST: usize = 100;
/// Worlds a World Market pool is read with at most.
const POOL_WORLDS_MOST: usize = 64;
/// A whole, in parts per million (a rate of 0.25 is 250,000 of them).
pub const PPM: u64 = 1_000_000;

/// A rate as A2-Tracker gives it, a fraction of a whole ("0.25" is 25%): read exactly, in
/// parts per million ([`PPM`]), and kept as it was given (to show).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Rate {
    pub ppm: u64,
    pub given: String,
}

/// A rate's text read exactly in parts per million: digits, then optionally a point and
/// digits; none for anything else, finer than a millionth, or over a whole.
fn rate_ppm(text: &str) -> Option<u64> {
    let (whole, fraction) = match text.split_once('.') {
        Some((w, f)) if !f.is_empty() => (w, f),
        Some(_) => return None,
        None => (text, ""),
    };
    let digits = |p: &str| p.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || whole.len() > 3 || !digits(whole) || !digits(fraction) {
        return None;
    }
    let kept = fraction.trim_end_matches('0');
    if kept.len() > 6 {
        return None;
    }
    let w: u64 = whole.parse().ok()?;
    let f: u64 = if kept.is_empty() { 0 } else { format!("{kept:0<6}").parse().ok()? };
    let ppm = w * PPM + f;
    (ppm <= PPM).then_some(ppm)
}

/// A rate given as a decimal string ("0.25"), or as a plain number, read from the shortest
/// text that gives that number back (0.25 is "0.25", as the answer wrote it): never through
/// sums of floats that drift.
fn rate(v: &Value) -> Option<Rate> {
    let given = match v {
        Value::String(s) => plain(s, 24)?,
        Value::Number(n) => match n.as_u64() {
            Some(u) => u.to_string(),
            None => format!("{}", n.as_f64()?),
        },
        _ => return None,
    };
    Some(Rate { ppm: rate_ppm(&given)?, given })
}

/// A value as the answer gives it, to show as given: text, or a number's own text.
fn as_given(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => plain(s, 48),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Text from a value given as text or as a whole number (an ID: "1300" or 1300).
fn label(v: &Value, key: &str) -> Option<String> {
    text(v, key).or_else(|| uint(&v[key]).map(|n| n.to_string()))
}

/// One world's lowest ask for an item on the board: yours, or the World Market's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BoardAsk {
    /// Whole Kina; none: no data.
    pub price: Option<u64>,
    pub listings: Option<u64>,
    /// When it was seen (Unix ms).
    pub observed_ms: Option<u64>,
}

/// An item's asks over a set of worlds, one ask a world, as the board gives them: the World
/// Market pool's (`group`), the region's, or all worlds' (`global`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BoardPool {
    pub min: Option<u64>,
    /// The world with the lowest ask, as A2-Tracker names it.
    pub min_server: Option<String>,
    /// The middle of the asks, whole (one between two asks is rounded half up).
    pub median: Option<u64>,
    pub max: Option<u64>,
    pub max_server: Option<String>,
    /// How many of the worlds have an ask.
    pub servers: Option<u64>,
    pub listings: Option<u64>,
}

fn board_ask(v: &Value) -> Option<BoardAsk> {
    if !v.is_object() {
        return None;
    }
    let a = BoardAsk { price: kina(&v["price"]), listings: count(&v["listings"]), observed_ms: time(&v["observedAt"]) };
    (a.price.is_some() || a.listings.is_some() || a.observed_ms.is_some()).then_some(a)
}

fn board_pool(v: &Value) -> Option<BoardPool> {
    if !v.is_object() {
        return None;
    }
    let p = BoardPool { min: kina(&v["min"]), min_server: label(v, "minServer"), median: kina(&v["median"]), max: kina(&v["max"]), max_server: label(v, "maxServer"), servers: count(&v["servers"]), listings: count(&v["listings"]) };
    (p.min.is_some() || p.median.is_some() || p.max.is_some() || p.servers.is_some() || p.listings.is_some()).then_some(p)
}

/// An item on the World Market board.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BoardRow {
    pub item: u32,
    /// A2-Tracker's name for it (English).
    pub name: String,
    pub grade: Option<String>,
    pub grade_rank: Option<u64>,
    pub category: Option<String>,
    pub sub_category: Option<String>,
    pub auction_category: Option<String>,
    pub max_stack: Option<u64>,
    /// "items" or "kina-chests", when given (one of the [`KINA_CHESTS`] is "kina-chests"
    /// whether it's given or not): different markets, never one figure.
    pub market_kind: Option<String>,
    pub currency: Option<String>,
    /// Its lowest ask on the board's world.
    pub yours: Option<BoardAsk>,
    /// Its asks on the World Market pool's worlds, the region's, every world's.
    pub group: Option<BoardPool>,
    pub region: Option<BoardPool>,
    pub global: Option<BoardPool>,
    /// The World Market's own lowest ask.
    pub world: Option<BoardAsk>,
    /// The item's page on A2-Tracker.
    pub link: String,
    pub known: bool,
    pub app_name: Option<String>,
    pub app_grade: Option<String>,
    pub grade_class: Option<String>,
}

fn board_row(v: &Value) -> Option<BoardRow> {
    let item = u32::try_from(uint(&v["itemId"])?).ok().filter(|i| *i > 0)?;
    Some(BoardRow {
        item,
        name: text(v, "name").or_else(|| text(&v["localized"], "name")).unwrap_or_default(),
        grade: text(v, "grade"),
        grade_rank: uint(&v["gradeRank"]),
        category: text(v, "category"),
        sub_category: text(v, "subCategory"),
        auction_category: text(v, "auctionCategory"),
        max_stack: count(&v["maxStack"]),
        market_kind: text(v, "marketKind").or_else(|| chest_kinah(item).map(|_| "kina-chests".to_string())),
        currency: text(v, "currency"),
        yours: board_ask(&v["yours"]),
        group: board_pool(&v["group"]),
        region: board_pool(&v["region"]),
        global: board_pool(&v["global"]),
        world: board_ask(&v["world"]),
        link: item_link(item),
        known: false,
        app_name: None,
        app_grade: None,
        grade_class: None,
    })
}

/// The World Market's terms as the board's answer gives them: none of them is the app's own
/// (its fees above all: what a trade pays is read here, never written in the app).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WorldMarketTerms {
    /// When it opens (Unix ms), and as given.
    pub opens_ms: Option<u64>,
    pub opens_at: Option<String>,
    pub open: Option<bool>,
    pub sales_tax: Option<Rate>,
    pub registration_fee: Option<Rate>,
    /// What a trade on the World Market pays, in all; and one on a world's own broker.
    pub fee_rate: Option<Rate>,
    pub server_fee_rate: Option<Rate>,
    pub daily_listing_limit: Option<u64>,
    pub membership_required: Option<bool>,
    pub scope: Option<String>,
}

fn terms(v: &Value) -> Option<WorldMarketTerms> {
    if !v.is_object() {
        return None;
    }
    Some(WorldMarketTerms {
        opens_ms: time(&v["opensAt"]),
        opens_at: text(v, "opensAt"),
        open: v["open"].as_bool(),
        sales_tax: rate(&v["salesTax"]),
        registration_fee: rate(&v["registrationFee"]),
        fee_rate: rate(&v["feeRate"]),
        server_fee_rate: rate(&v["serverFeeRate"]),
        daily_listing_limit: count(&v["dailyListingLimit"]),
        membership_required: v["membershipRequired"].as_bool(),
        scope: as_given(&v["scope"]),
    })
}

/// A world of the World Market pool: its ID, A2-Tracker's name for it, the app's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PoolWorld {
    pub world: Option<u16>,
    pub label: Option<String>,
    pub name: Option<String>,
}

fn pool_world(v: &Value) -> Option<PoolWorld> {
    let (id, said) = if v.is_object() {
        (uint(&v["serverId"]).or_else(|| uint(&v["id"])), text(v, "serverLabel").or_else(|| text(v, "label")).or_else(|| text(v, "name")))
    } else {
        (uint(v), None)
    };
    let world = id.and_then(|w| u16::try_from(w).ok());
    let said = said.or_else(|| v.as_str().filter(|_| world.is_none()).and_then(|s| plain(s, TEXT_MOST)));
    let p = PoolWorld { world, label: said, name: world.and_then(world_name) };
    (p.world.is_some() || p.label.is_some()).then_some(p)
}

#[derive(Debug, Clone, PartialEq)]
pub struct BoardBody {
    world_label: Option<String>,
    region_name: Option<String>,
    faction_name: Option<String>,
    pool_id: Option<String>,
    pool_label: Option<String>,
    pool_worlds: Vec<PoolWorld>,
    pool_servers: Option<u64>,
    terms: Option<WorldMarketTerms>,
    delayed: Option<bool>,
    delay_s: u64,
    stale_after_s: u64,
    last_observed_ms: Option<u64>,
    as_of_ms: Option<u64>,
    total: Option<u64>,
    rows: Vec<BoardRow>,
}

fn board_from(v: &Value) -> Option<Parsed> {
    let items = v.get("items")?.as_array()?;
    let group = &v["groupServers"];
    let pool_worlds: Vec<PoolWorld> = group.as_array().map(|a| a.iter().filter_map(pool_world).take(POOL_WORLDS_MOST).collect()).unwrap_or_default();
    let pool_servers = group.as_array().map(|a| a.len() as u64).or_else(|| count(group));
    Some(Parsed::Board(Box::new(BoardBody {
        world_label: text(v, "serverLabel"),
        region_name: text(v, "regionName"),
        faction_name: text(v, "factionName"),
        pool_id: label(v, "worldMarketId"),
        pool_label: text(v, "worldMarketLabel"),
        pool_worlds,
        pool_servers,
        terms: terms(&v["worldMarket"]),
        delayed: v["delayed"].as_bool(),
        delay_s: uint(&v["delaySeconds"]).unwrap_or(DELAY_S).min(86_400),
        stale_after_s: uint(&v["staleAfterSeconds"]).unwrap_or(STALE_AFTER_S).clamp(60, 86_400),
        last_observed_ms: time(&v["lastObservedAt"]),
        as_of_ms: time(&v["asOf"]),
        total: count(&v["total"]),
        rows: items.iter().filter_map(board_row).take(BOARD_ROWS_MOST).collect(),
    })))
}

/// A drop in an item's ask, as the market drops feed sent the alert for it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Deal {
    /// The feed's own key for it (stable: the same drop is never shown twice).
    pub id: String,
    pub identity_key: Option<String>,
    /// "items" or "kina-chests": different markets, never one figure.
    pub market_kind: Option<String>,
    pub item: u32,
    pub name: String,
    pub grade: Option<String>,
    /// The ask that dropped, the one before, and the one the drop is measured against (whole,
    /// in `currency`; none: no data).
    pub price: Option<u64>,
    pub previous_price: Option<u64>,
    pub reference_price: Option<u64>,
    /// What the reference is (an average over some days, the ask before), as given.
    pub reference_label: Option<String>,
    /// The size of the drop, in hundredths of a percent.
    pub drop_bp: Option<u64>,
    /// When the alert was sent (Unix ms): the only time a drop has, not when the ask was seen.
    pub sent_ms: Option<u64>,
    pub world: Option<u16>,
    /// A2-Tracker's name for the world, and the app's.
    pub world_label: Option<String>,
    pub world_name: Option<String>,
    /// The drop is on the World Market itself (not a world's own broker), as given.
    pub world_market: Option<bool>,
    /// "Kinah" for items; none for a chest's (not Kina).
    pub currency: Option<String>,
    /// "available", "unavailable" or "unknown", as of `availability_ms` (a snapshot).
    pub status: Option<String>,
    pub availability_ms: Option<u64>,
    /// The item's page on A2-Tracker, as the app makes it from the item ID (the only address
    /// opened); `url_same`: the feed's own link for it is that same page (its path: the feed
    /// may add the world to it, as `?server=`).
    pub link: String,
    pub url_same: bool,
    pub known: bool,
    pub app_name: Option<String>,
    pub app_grade: Option<String>,
    pub grade_class: Option<String>,
}

fn deal(v: &Value) -> Option<Deal> {
    let id = label(v, "id")?;
    let item = u32::try_from(uint(&v["itemId"])?).ok().filter(|i| *i > 0)?;
    let world = uint(&v["serverId"]).and_then(|w| u16::try_from(w).ok());
    let path = format!("/item/{item}");
    Some(Deal {
        id,
        identity_key: label(v, "identityKey"),
        market_kind: text(v, "marketKind"),
        item,
        name: text(v, "name").unwrap_or_default(),
        grade: text(v, "grade"),
        price: kina(&v["price"]),
        previous_price: kina(&v["previousPrice"]),
        reference_price: kina(&v["referencePrice"]),
        reference_label: text(v, "referenceLabel"),
        drop_bp: count(&v["dropBasisPoints"]),
        sent_ms: time(&v["sentAt"]),
        world,
        world_label: text(v, "serverLabel"),
        world_name: world.and_then(world_name),
        world_market: v["worldMarket"].as_bool(),
        currency: text(v, "currency"),
        status: text(v, "status"),
        availability_ms: time(&v["availabilityAsOf"]),
        link: item_link(item),
        url_same: v["url"].as_str().is_some_and(|u| u.split('?').next() == Some(path.as_str())),
        known: false,
        app_name: None,
        app_grade: None,
        grade_class: None,
    })
}

/// What the feed's list covers, as it says (never worked out again from the rows).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DropsPeriod {
    /// Its days, as given.
    pub days: Option<String>,
    pub since_ms: Option<u64>,
    pub until_ms: Option<u64>,
    /// How many drops were recorded in it.
    pub recorded_drops: Option<u64>,
    /// The most the list holds, and whether it is cut short of what was recorded.
    pub limit: Option<u64>,
    pub truncated: Option<bool>,
    /// Since when listings have been tracked.
    pub listed_since_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DropsBody {
    deals: Vec<Deal>,
    minimum_drop: Option<String>,
    source: Option<String>,
    as_of_ms: Option<u64>,
    observation_times: Option<bool>,
    period: Option<DropsPeriod>,
    delayed: Option<bool>,
    delay_s: u64,
}

fn drops_from(v: &Value) -> Option<Parsed> {
    let deals = v.get("deals")?.as_array()?;
    let mut seen = HashSet::new();
    let p = &v["period"];
    Some(Parsed::Drops(Box::new(DropsBody {
        // Newest first, as sent; each drop once (by its key), the first kept.
        deals: deals.iter().filter_map(deal).filter(|d| seen.insert(d.id.clone())).take(DEALS_MOST).collect(),
        minimum_drop: as_given(&v["minimumDropPercent"]),
        source: text(v, "source"),
        as_of_ms: time(&v["asOf"]),
        observation_times: v["observationTimesAvailable"].as_bool(),
        period: p.is_object().then(|| DropsPeriod {
            days: as_given(&p["days"]),
            since_ms: time(&p["since"]),
            until_ms: time(&p["until"]),
            recorded_drops: count(&p["recordedDrops"]),
            limit: count(&p["limit"]),
            truncated: p["truncated"].as_bool(),
            listed_since_ms: time(&p["listedSince"]),
        }),
        delayed: v["delayed"].as_bool(),
        delay_s: uint(&v["delaySeconds"]).unwrap_or(DELAY_S).min(86_400),
    })))
}

/// An answer, read.
#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    List(Box<ListBody>),
    Worlds(WorldsBody),
    History(Box<HistoryBody>),
    Board(Box<BoardBody>),
    Drops(Box<DropsBody>),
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
pub(crate) fn world_for(asked: Option<i64>, picked: Option<u16>, yours: Option<u16>) -> Result<u16, PriceError> {
    match asked {
        Some(w) => u16::try_from(w).ok().filter(|w| is_world(*w)).ok_or_else(|| invalid("that isn't a world the app knows")),
        None => picked.filter(|w| is_world(*w)).or_else(|| yours.filter(|w| is_world(*w))).ok_or_else(|| PriceError::new("no_world", "pick a world to see its prices")),
    }
}

pub(crate) fn item_id(item: i64) -> Result<u32, PriceError> {
    u32::try_from(item).ok().filter(|i| *i > 0).ok_or_else(|| invalid("that isn't an item ID"))
}

pub(crate) fn days_of(days: i64) -> Result<u32, PriceError> {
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
    /// The Kina chests (the [kina] tab): the three [`KINA_CHESTS`] by ID, whatever their ask,
    /// on one page; nothing else of the ask but the world applies.
    #[serde(default)]
    pub chests: bool,
    /// Only if it's still in memory ([`Reader::if_kept`]): never asked of A2-Tracker.
    #[serde(default)]
    pub kept: bool,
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
    /// The Kina chests' list: the [`KINA_CHESTS`] asked for by ID, as `ids`.
    pub chests: bool,
    /// The items asked for by ID: in order, each once, at most [`IDS_MOST`] (none: any).
    #[serde(skip)]
    pub ids: Vec<u32>,
}

impl Asked {
    /// The list's first page as it opens.
    fn first(world: u16) -> Self {
        Self { world, page: 1, sort: SORTS[0], dir: DIRS[0], priced: PRICED[0], q: None, grade: None, category: None, tier: None, minlevel: None, maxlevel: None, favourites: false, chests: false, ids: Vec::new() }
    }

    /// The Kina chests' list: all three by ID, by name, whatever their ask.
    fn chests(world: u16) -> Self {
        Self { priced: PRICED[1], chests: true, ids: KINA_CHESTS.iter().map(|c| c.0).collect(), ..Self::first(world) }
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
    if ask.chests {
        if ask.favourites {
            return Err(invalid("one list at a time: the favourites or the Kina chests"));
        }
        return Ok(Asked::chests(world));
    }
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
        chests: false,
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

/// The World Market board of a world: the whole board, in one answer.
fn board_url(world: u16) -> String {
    format!("{ORIGIN}/api.servercompare.ashx?server={world}")
}

/// The market drops feed: one world's, or (none) every world's; its newest 100 either way.
fn drops_url(world: Option<u16>) -> String {
    match world {
        Some(w) => format!("{ORIGIN}/api.a2market.ashx?server={w}"),
        None => format!("{ORIGIN}/api.a2market.ashx"),
    }
}

/// Which of the five routes an address is on, in a word (never what was asked there).
fn route_of(url: &str) -> Option<&'static str> {
    let path = url.strip_prefix(ORIGIN)?.split('?').next()?;
    match path {
        "/api.database.ashx" => Some("list"),
        "/api.serverprices.ashx" => Some("item"),
        "/api.history.ashx" => Some("history"),
        "/api.servercompare.ashx" => Some("board"),
        "/api.a2market.ashx" => Some("drops"),
        _ => None,
    }
}

/// A2-Tracker's own page for the same list (its address takes no search text). For the
/// favourites (its address takes no IDs either): its whole catalogue's first page, in the
/// same order. For the Kina chests: its page comparing them.
fn list_link(a: &Asked) -> String {
    if a.chests {
        return kina_link();
    }
    let page = if a.favourites { 1 } else { a.page };
    format!("{ORIGIN}/database?page={page}&limit={PER_PAGE}&locale=en-US&sort={}&dir={}&priced={}", a.sort, a.dir, a.priced)
}

/// An item's page on A2-Tracker.
fn item_link(item: u32) -> String {
    format!("{ORIGIN}/item/{item}")
}

/// A2-Tracker's page comparing the Kina chests.
fn kina_link() -> String {
    format!("{ORIGIN}/kina-pricing")
}

/// A2-Tracker's World Market page (its board), and its market drops page.
fn board_link() -> String {
    format!("{ORIGIN}/world-market")
}

fn drops_link() -> String {
    format!("{ORIGIN}/market-deals")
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

/// A reply's body as far as it was read (`well`: to its end), and whether that's all of it.
/// One cut short or too long is no answer, except a 429's or a 403's: those say what they
/// have to by their status, and must be heeded whatever became of the rest.
fn body_of(status: u16, well: bool, body: Vec<u8>) -> Result<(Vec<u8>, bool), PriceError> {
    let why = match (well, body.len() as u64 > ANSWER_LIMIT) {
        (true, false) => return Ok((body, true)),
        (false, _) => "A2-Tracker's answer was cut short",
        (true, true) => "A2-Tracker's answer was too long",
    };
    if matches!(status, 403 | 429) {
        Ok((body, false))
    } else {
        Err(failed(why))
    }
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
        Self::builder().https_only(true).build()
    }

    /// The connection but for its being HTTPS only (a test's stand-in site isn't).
    fn builder() -> ureq::AgentBuilder {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(6))
            .timeout(Duration::from_secs(15))
            .user_agent(USER_AGENT)
            .redirects(0)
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
        let answer = match agent.get(url).set("Accept-Encoding", "identity").set(CLIENT_HEADER, CLIENT).set(FETCH_HEADER, FETCH).call() {
            Ok(a) | Err(ureq::Error::Status(_, a)) => a,
            Err(ureq::Error::Transport(_)) => return Err(PriceError::new("unreachable", "couldn't reach A2-Tracker")),
        };
        let status = answer.status();
        let retry_after = answer.header("Retry-After").map(str::to_string);
        let data_source = answer.header("X-Data-Source").map(str::to_string);
        let mut body = Vec::new();
        let well = answer.into_reader().take(ANSWER_LIMIT + 1).read_to_end(&mut body).is_ok();
        let (body, whole) = body_of(status, well, body)?;
        if whole {
            self.used(Instant::now());
        }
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
    /// A 403, and its ref (none when the hold was read from [`HOLD_FILE`]).
    Refused { until: Instant, reference: Option<String>, refusal: Refusal },
}

/// A hold as [`HOLD_FILE`] keeps it: its kind ("wait" or "refused"), when it ends (Unix ms)
/// and how many refusals in a row there were so far, as their step on [`LADDER`]. Nothing
/// else: not the ref, nor which route, nothing A2-Tracker sent. What a later version may add
/// is passed over.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct SavedHold {
    kind: String,
    until_ms: u64,
    /// None: no refusal (a 429's wait), or v0.68.0 or earlier wrote it (a refusal is then
    /// the first).
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "step_said")]
    step: Option<u8>,
}

/// A step as a file has it: 1 to 4, a higher one the last; none for anything else.
fn step_said<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u8>, D::Error> {
    let said = Value::deserialize(d)?.as_u64().filter(|n| *n > 0);
    Ok(said.map(|n| n.min(LADDER.len() as u64) as u8))
}

impl SavedHold {
    /// What's in the file, over or not. None: there's none, or it can't be read.
    fn read(path: &Path) -> Option<Self> {
        let saved: Self = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        matches!(saved.kind.as_str(), "wait" | "refused").then_some(saved)
    }

    /// How long it still holds by the clock now; none once it has ended. A refusal never for
    /// longer than its own step's wait: more left than that is this PC's clock having been put
    /// back since. (A 429's can be any length, so it's taken as it stands.)
    ///
    /// A refusal with no step is v0.68.0's or an earlier version's, which waited an hour
    /// after each. That hour doesn't carry over to this version: it holds as the first step
    /// does, a minute from when it was refused, which is the hour's first minute. (The
    /// refusal still counts in the row: see [`SavedHold::row`].)
    fn left(&self, now_ms: u64) -> Option<Duration> {
        let left = Duration::from_millis(self.until_ms.checked_sub(now_ms).filter(|ms| *ms > 0)?);
        match (self.kind.as_str(), self.step) {
            ("wait", _) => Some(left.min(Duration::from_secs(WAIT_EVER_S))),
            (_, Some(step)) => Some(left.min(LADDER[usize::from(step.max(1)).min(LADDER.len()) - 1])),
            (_, None) => left.checked_sub(REFUSED_BEFORE - LADDER[0]).filter(|left| !left.is_zero()).map(|left| left.min(LADDER[0])),
        }
    }

    /// The hold, if it hasn't ended (by the clock now).
    fn hold(&self, now_ms: u64) -> Option<Hold> {
        let until = Instant::now() + self.left(now_ms)?;
        Some(if self.kind == "wait" {
            Hold::Wait(until)
        } else {
            Hold::Refused { until, reference: None, refusal: Refusal { step: self.step.unwrap_or(1), route: None, at_ms: None } }
        })
    }

    /// How many refusals in a row it stands for, however long ago: an answer that succeeds
    /// takes the file away, so while it's there none has.
    fn row(&self) -> u8 {
        self.step.unwrap_or(u8::from(self.kind == "refused"))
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
    /// When the last hold ends or ended as [`HOLD_FILE`] has it (Unix ms), to tell it there
    /// from another copy's.
    hold_until_ms: u64,
    /// The refusals in a row, counted up to the last step of [`LADDER`]. Each 403 (or an
    /// `access_restricted` with another status: whatever [`judge`] calls refused) is one
    /// more. The first successful answer makes it none: that's a 200 whose body is what the
    /// route promises and was read, whether or not it's then kept. Nothing else changes it:
    /// not an answer from memory, a 429, a busy history, any other error or a body that
    /// isn't one, no connection, nor an ask the app itself let go.
    row: u8,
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
            Some(Hold::Refused { until, reference, refusal }) if now < *until => return Some(refused(reference.clone(), refusal.clone(), ceil_s(*until - now))),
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

    /// Keeps an answer: those past `keep_old` go, then the oldest boards past `fresh` (kept
    /// only to stand in when asking can't be done) beyond [`BOARDS_KEPT`] of them, then the
    /// oldest answers past [`KEPT_MOST`]. A board under `fresh` is never let go for being a
    /// board: it's served from memory its 5 minutes, as every answer is. What went, to be
    /// let go of with no lock held (a board takes a while to free).
    fn keep(&mut self, url: String, kept: Kept, fresh: Duration, keep_old: Duration) -> Vec<Kept> {
        let mut gone = Vec::new();
        let old: Vec<String> = self.kept.iter().filter(|(_, k)| k.at.elapsed() >= keep_old).map(|(u, _)| u.clone()).collect();
        gone.extend(old.iter().filter_map(|u| self.kept.remove(u)));
        self.kept.insert(url, kept);
        let old_board = |k: &Kept| matches!(*k.answer, Parsed::Board(_)) && k.at.elapsed() >= fresh;
        while self.kept.values().filter(|k| old_board(k)).count() > BOARDS_KEPT {
            let Some(oldest) = self.kept.iter().filter(|(_, k)| old_board(k)).min_by_key(|(_, k)| k.at).map(|(u, _)| u.clone()) else { break };
            gone.extend(self.kept.remove(&oldest));
        }
        while self.kept.len() > KEPT_MOST {
            let Some(oldest) = self.kept.iter().min_by_key(|(_, k)| k.at).map(|(u, _)| u.clone()) else { break };
            gone.extend(self.kept.remove(&oldest));
        }
        gone
    }
}

#[derive(Debug, Clone, Copy)]
struct Limits {
    fresh: Duration,
    keep_old: Duration,
    gap: Duration,
    turn_most: Duration,
    ladder: [Duration; 4],
}

impl Default for Limits {
    fn default() -> Self {
        Self { fresh: FRESH, keep_old: KEEP_OLD, gap: GAP, turn_most: TURN_MOST, ladder: LADDER }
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
    /// The app's reader, with a hold an earlier run was given (a 429's wait, a 403's step)
    /// still kept to, read from the app's folder. It starts on: the app sets it as the
    /// settings have it ([`Reader::set_enabled`]) before anything can ask.
    pub fn new(config_dir: &Path) -> Self {
        Self::with(Box::new(Web::new()), Limits::default(), Some(config_dir.join(HOLD_FILE)))
    }

    /// A reader for other modules' tests: answers from `transport`, kept `fresh`, no gap
    /// between requests, and a 429's or 403's hold kept in `hold_file` if given.
    #[cfg(test)]
    pub(crate) fn for_tests(transport: Box<dyn Transport>, fresh: Duration, hold_file: Option<PathBuf>) -> Self {
        Self::with(transport, Limits { fresh, gap: Duration::ZERO, turn_most: Duration::from_secs(10), ..Limits::default() }, hold_file)
    }

    fn with(transport: Box<dyn Transport>, limits: Limits, hold_file: Option<PathBuf>) -> Self {
        let mut inner = Inner::default();
        if let Some(saved) = hold_file.as_deref().and_then(SavedHold::read) {
            let now_ms = crate::hotkeys::now_ms();
            (inner.hold, inner.hold_until_ms, inner.row) = (saved.hold(now_ms), saved.until_ms, saved.row());
        }
        Self { transport, inner: Mutex::new(inner), turn: Condvar::new(), enabled: AtomicBool::new(true), limits, hold_file }
    }

    /// Keeps a hold for the next run, and for another copy running now (written with no lock
    /// held). Of it and one already there (another copy's) the one that ends later is kept, with
    /// the higher step; not the last one this run knew (`known_until_ms`), over before it asked.
    fn save_hold(&self, mut saved: SavedHold, known_until_ms: u64) {
        let Some(path) = &self.hold_file else { return };
        let now_ms = crate::hotkeys::now_ms();
        if let Some(there) = SavedHold::read(path).filter(|there| there.until_ms != known_until_ms) {
            let row = there.row().max(saved.step.unwrap_or(0));
            if there.left(now_ms) > saved.left(now_ms) {
                saved = there;
            }
            saved.step = (row > 0).then_some(row);
        }
        if let Ok(bytes) = serde_json::to_vec(&saved) {
            crate::store::write_atomic(path, bytes);
        }
    }

    /// An answer succeeded: a hold kept that's over (or the one this run knew, which was) is
    /// let go, and its step with it. Another copy's, still running, stays. (No lock held.)
    fn forget_hold(&self, known_until_ms: u64) {
        let Some(path) = &self.hold_file else { return };
        if SavedHold::read(path).is_some_and(|s| s.until_ms == known_until_ms || s.until_ms <= crate::hotkeys::now_ms()) {
            let _ = std::fs::remove_file(path);
        }
    }

    /// Why nothing may be asked after all, if another copy of the app was told so since this
    /// one last looked: its hold, from the file, is this one's too. (The file is read with no
    /// lock held.)
    fn held_elsewhere(&self, url: &str) -> Option<PriceError> {
        let saved = self.hold_file.as_deref().and_then(SavedHold::read)?;
        let hold = saved.hold(crate::hotkeys::now_ms());
        let mut inner = lock(&self.inner);
        // (The hold this run knows is over by its own clock, or it wouldn't be asking; and it's
        // counted in the row already, unless an answer has ended that since.)
        if saved.until_ms == inner.hold_until_ms {
            return None;
        }
        inner.hold_until_ms = saved.until_ms;
        inner.row = inner.row.max(saved.row());
        inner.hold = Some(hold?);
        inner.held(Instant::now(), url)
    }

    /// Prices on or off. Off, everything read is forgotten and nothing more is asked (asks
    /// waiting their turn give up); what holds asking back (a 429, a 403) stays.
    pub fn set_enabled(&self, on: bool) {
        self.enabled.store(on, Ordering::SeqCst);
        if !on {
            // (Let go of after the lock: this runs on the main thread, and boards are large.)
            let gone = {
                let mut inner = lock(&self.inner);
                inner.facets.clear();
                inner.generation += 1;
                std::mem::take(&mut inner.kept)
            };
            drop(gone);
        }
        self.turn.notify_all();
    }

    /// Prices are on, as last set.
    pub(crate) fn enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    /// The answer at `url` is in memory, and fresh.
    fn has(&self, url: &str) -> bool {
        self.enabled() && lock(&self.inner).kept.get(url).is_some_and(|k| k.at.elapsed() < self.limits.fresh)
    }

    /// `ask`, given what's to say whether it's still wanted at its turn: `up` (the page
    /// showing). But with `kept` (a page made again, taking up where it was, which nobody
    /// clicked) only for the answer at `url` in memory: without one it ends here, `hidden`,
    /// taking no place in the queue; and should the answer have aged since, it's never wanted.
    fn if_kept<T>(&self, kept: bool, url: &str, up: &dyn Fn() -> bool, ask: impl FnOnce(&dyn Fn() -> bool) -> Result<T, PriceError>) -> Result<T, PriceError> {
        if kept && !self.has(url) {
            return Err(hidden());
        }
        ask(&|| !kept && up())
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

    /// With its turn taken: the request, if it's still wanted and no other copy of the app
    /// was told to wait; else the turn given back, nothing asked (the window was hidden while
    /// it waited, or that hold is this one's too).
    fn ask_if(&self, url: &str, parse: fn(&Value) -> Option<Parsed>, generation: u64, wanted: &dyn Fn() -> bool) -> Result<Served, PriceError> {
        let why = if wanted() { self.held_elsewhere(url) } else { Some(hidden()) };
        let Some(why) = why else { return self.ask(url, parse, generation) };
        lock(&self.inner).flying = false;
        self.turn.notify_all();
        Err(why)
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
        // What the reply means, and its answer read, before the lock is taken: an answer can
        // be megabytes (a board), and the lock is taken on the main thread too (the widget's
        // view, prices switched), so it's held for the bookkeeping alone. The turn stays
        // this request's meanwhile (nothing else is asked before it's read).
        let judged = reply.map(|reply| {
            let read = match judge(&reply, now_ms) {
                Verdict::Body(v) => parse(&v).ok_or_else(|| Verdict::Fail(unexpected())),
                other => Err(other),
            };
            (read, reply.data_source.as_deref().and_then(|s| plain(s, 300)))
        });
        let mut gone = Vec::new();
        let (answer, saved, known_until_ms) = {
            let mut inner = lock(&self.inner);
            // (The last hold there was, by now over.)
            let known_until_ms = inner.hold_until_ms;
            out.armed = false;
            inner.flying = false;
            inner.last_end = Some(now);
            self.turn.notify_all();
            let (answer, saved) = match judged {
                Err(e) => (Err(e), None),
                Ok((Ok(answer), source)) => {
                    inner.row = 0;
                    let kept = Kept { at: now, fetched_ms: now_ms, source, answer: Arc::new(answer) };
                    let served = kept.served(false, None);
                    if inner.generation == generation && self.enabled() {
                        gone = inner.keep(url.to_string(), kept, self.limits.fresh, self.limits.keep_old);
                    }
                    (Ok(served), None)
                }
                Ok((Err(Verdict::Body(_)), _)) => (Err(unexpected()), None),
                Ok((Err(Verdict::Wait(s)), _)) => {
                    inner.hold = Some(Hold::Wait(now + Duration::from_secs(s)));
                    inner.hold_until_ms = now_ms.saturating_add(s.saturating_mul(1000));
                    (Err(wait_for(s)), Some(SavedHold { kind: "wait".into(), until_ms: inner.hold_until_ms, step: (inner.row > 0).then_some(inner.row) }))
                }
                Ok((Err(Verdict::Refused(reference)), _)) => {
                    let step = (inner.row + 1).min(LADDER.len() as u8);
                    let wait = self.limits.ladder[usize::from(step) - 1];
                    let refusal = Refusal { step, route: route_of(url), at_ms: Some(now_ms) };
                    inner.row = step;
                    inner.hold = Some(Hold::Refused { until: now + wait, reference: reference.clone(), refusal: refusal.clone() });
                    inner.hold_until_ms = now_ms.saturating_add(wait.as_millis() as u64);
                    (Err(refused(reference, refusal, ceil_s(wait))), Some(SavedHold { kind: "refused".into(), until_ms: inner.hold_until_ms, step: Some(step) }))
                }
                Ok((Err(Verdict::HistoryBusy), _)) => {
                    inner.busy.retain(|_, until| now < *until);
                    inner.busy.insert(url.to_string(), now + BUSY_HOLD);
                    (Err(history_busy(BUSY_HOLD.as_secs())), None)
                }
                Ok((Err(Verdict::Fail(e)), _)) => (Err(e), None),
            };
            (answer, saved, known_until_ms)
        };
        drop(gone);
        if let Some(saved) = saved {
            self.save_hold(saved, known_until_ms);
        } else if answer.is_ok() {
            self.forget_hold(known_until_ms);
        }
        answer
    }

    /// The list's ask checked: filters against what this world's last list offered; the
    /// favourites' list for `favourites` (the settings' IDs).
    pub fn asked(&self, world: u16, ask: &ListAsk, favourites: &[u32]) -> Result<Asked, PriceError> {
        let facets = lock(&self.inner).facets.get(&world).cloned();
        asked_from(world, ask, facets.as_ref(), favourites)
    }

    /// The list of these items by ID on a world (the market pins widget's: its pins, and the
    /// Kina chests with them when its Kina row is on): whatever their ask, by name, on one
    /// page, as the favourites' list is asked (the same items make the same address, and the
    /// same kept answer: the [kina] tab's for the three chests alone).
    pub fn by_ids(&self, world: u16, ids: &[u32]) -> Result<Asked, PriceError> {
        asked_from(world, &ListAsk { favourites: true, ..ListAsk::default() }, None, ids)
    }

    /// What holds all asking back now, if anything does: a 429's wait or a 403's refusal
    /// (asks nothing; a busy history holds only its own address). For a page to know of it
    /// before anything is clicked. (One another copy of the app was given is known here once
    /// something is asked, or at the next start.)
    pub fn hold(&self) -> Option<PriceError> {
        // (No address is "": a busy history's hold, kept by address, never counts here.)
        lock(&self.inner).held(Instant::now(), "")
    }

    /// A page of the list. `wanted`: as [`Reader::fetch`] has it.
    pub fn list(&self, asked: &Asked, wanted: &dyn Fn() -> bool) -> Result<PriceList, PriceError> {
        let link = list_link(asked);
        let url = list_url(asked);
        let served = self.fetch(&url, list_from, wanted).map_err(|e| e.with_link(&link))?;
        let Parsed::List(body) = &*served.answer else { return Err(unexpected().with_link(&link)) };
        {
            // Its filter values, only from an answer still kept (not one that landed after
            // prices went off, and what was read was forgotten), and not a list asked by ID
            // (the favourites', the Kina chests': what they offer is no measure of the whole
            // list's).
            let mut inner = lock(&self.inner);
            if asked.ids.is_empty() && inner.kept.get(&url).is_some_and(|k| Arc::ptr_eq(&k.answer, &served.answer)) {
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
            pool: body.pool.clone(),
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

impl Reader {
    /// The World Market board of a world: every item, in one answer. `wanted`: as
    /// [`Reader::fetch`] has it.
    pub fn board(&self, world: u16, wanted: &dyn Fn() -> bool) -> Result<Board, PriceError> {
        let link = board_link();
        let served = self.fetch(&board_url(world), board_from, wanted).map_err(|e| e.with_link(&link))?;
        let Parsed::Board(b) = &*served.answer else { return Err(unexpected().with_link(&link)) };
        let now = crate::hotkeys::now_ms();
        let b = (**b).clone();
        Ok(Board {
            meta: meta(world, &served, now, b.delay_s, b.stale_after_s, link),
            world_label: b.world_label,
            region_name: b.region_name,
            faction_name: b.faction_name,
            pool_id: b.pool_id,
            pool_label: b.pool_label,
            pool_worlds: b.pool_worlds,
            pool_servers: b.pool_servers,
            terms: b.terms,
            delayed: b.delayed,
            last_observed_ms: b.last_observed_ms,
            as_of_ms: b.as_of_ms,
            total: b.total,
            rows: b.rows,
        })
    }

    /// The market drops feed: a world's (`Some`), or every world's.
    pub fn drops(&self, world: Option<u16>, wanted: &dyn Fn() -> bool) -> Result<Drops, PriceError> {
        let link = drops_link();
        let served = self.fetch(&drops_url(world), drops_from, wanted).map_err(|e| e.with_link(&link))?;
        let Parsed::Drops(d) = &*served.answer else { return Err(unexpected().with_link(&link)) };
        let now = crate::hotkeys::now_ms();
        let d = (**d).clone();
        Ok(Drops {
            meta: meta(world.unwrap_or(0), &served, now, d.delay_s, STALE_AFTER_S, link),
            all: world.is_none(),
            deals: d.deals,
            minimum_drop: d.minimum_drop,
            source: d.source,
            as_of_ms: d.as_of_ms,
            observation_times: d.observation_times,
            period: d.period,
            delayed: d.delayed,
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
    /// Whose prices these are: the source's ID ([`SourceInfo::id`]).
    pub price_source: &'static str,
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
        price_source: INFO.id,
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
    /// The World Market pool the world is in (each row's `pool` is the item's figures in it).
    pub pool: Option<ListPool>,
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

/// A world's World Market board, as the page has it: every item, in A2-Tracker's order (the
/// page sorts, filters and pages it, asking nothing).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Board {
    #[serde(flatten)]
    pub meta: Meta,
    /// A2-Tracker's name for the world, its region and side.
    pub world_label: Option<String>,
    pub region_name: Option<String>,
    pub faction_name: Option<String>,
    /// The World Market pool the world is in: its ID and name, its worlds (and how many).
    pub pool_id: Option<String>,
    pub pool_label: Option<String>,
    pub pool_worlds: Vec<PoolWorld>,
    pub pool_servers: Option<u64>,
    /// The World Market's terms (its fees among them), as given.
    pub terms: Option<WorldMarketTerms>,
    pub delayed: Option<bool>,
    pub last_observed_ms: Option<u64>,
    pub as_of_ms: Option<u64>,
    pub total: Option<u64>,
    pub rows: Vec<BoardRow>,
}

/// The market drops feed, as the page has it: the newest first, as sent.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Drops {
    #[serde(flatten)]
    pub meta: Meta,
    /// Every world's (then `world` is 0), not one world's.
    pub all: bool,
    pub deals: Vec<Deal>,
    /// The least drop the feed sends, in percent, as given (it filters by it already).
    pub minimum_drop: Option<String>,
    pub source: Option<String>,
    pub as_of_ms: Option<u64>,
    /// Whether the feed keeps when each ask was seen (it says it doesn't).
    pub observation_times: Option<bool>,
    pub period: Option<DropsPeriod>,
    pub delayed: Option<bool>,
}

/// A2-Tracker's grade in the app's names (its "Legend" is the app's "Legendary").
pub(crate) fn app_grade_name(site: &str) -> Option<&'static str> {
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

/// What the app's own data says of an item (`own`: its name and grade, if the app has it):
/// whether it has it, its name and grade there, and the grade to colour it by (the app's,
/// else A2-Tracker's `grade` in the app's names).
type Own = (bool, Option<String>, Option<String>, Option<String>);
fn own_of(own: Option<(String, Option<String>)>, grade: Option<&str>) -> Own {
    let known = own.is_some();
    let (name, app_grade) = own.unzip();
    let app_grade = app_grade.flatten();
    let class = app_grade.clone().or_else(|| grade.and_then(app_grade_name).map(str::to_string));
    (known, name, app_grade, class)
}

/// What the app's own data says of the list's items: whether it has each, and its name and
/// grade. `look` gives an item's name and grade, if the app has it.
pub fn annotate_rows(rows: &mut [Row], look: impl Fn(u32) -> Option<(String, Option<String>)>) {
    for r in rows {
        (r.known, r.app_name, r.app_grade, r.grade_class) = own_of(look(r.item), r.grade.as_deref());
    }
}

/// The same for a board's rows.
pub fn annotate_board(rows: &mut [BoardRow], look: impl Fn(u32) -> Option<(String, Option<String>)>) {
    for r in rows {
        (r.known, r.app_name, r.app_grade, r.grade_class) = own_of(look(r.item), r.grade.as_deref());
    }
}

/// The same for the drops.
pub fn annotate_deals(deals: &mut [Deal], look: impl Fn(u32) -> Option<(String, Option<String>)>) {
    for d in deals {
        (d.known, d.app_name, d.app_grade, d.grade_class) = own_of(look(d.item), d.grade.as_deref());
    }
}

// ---------------------------------------------------------------- the window's side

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
    pub sorts: &'static [&'static str],
    pub dirs: &'static [&'static str],
    pub priced: &'static [&'static str],
    pub days: &'static [i64],
    /// A2-Tracker's list page, for the link before anything was asked.
    pub link: String,
    /// The Kina chests the [kina] tab compares, the dearest first (KINA_CHESTS).
    pub chests: Vec<KinaChest>,
}

/// A Kina chest: its item ID and the Kina it holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct KinaChest {
    pub item: u32,
    pub kinah: u64,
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
        sorts: &SORTS,
        dirs: &DIRS,
        priced: &PRICED,
        days: &DAYS,
        link: list_link(&Asked::first(0)),
        chests: KINA_CHESTS.iter().map(|&(item, kinah)| KinaChest { item, kinah }).collect(),
    }
}

/// The launcher is up on the market page, where it can be seen (prices are asked for only
/// then).
pub(crate) fn market_up(handle: &AppHandle) -> bool {
    handle.state::<Arc<AppState>>().shown.page_showing(Page::Market)
}

/// Prices on (the saved switch), then the market window up (`up` is asked only when
/// they're on): else why nothing may be asked.
pub(crate) fn gate(on: bool, up: impl FnOnce() -> bool) -> Result<(), PriceError> {
    if !on {
        return Err(off());
    }
    if !up() {
        return Err(hidden());
    }
    Ok(())
}

pub(crate) fn unfinished() -> PriceError {
    failed("the request to A2-Tracker didn't finish")
}

/// The list's first page, for what's refused before anything is asked.
fn first_link() -> String {
    list_link(&Asked::first(0))
}

/// A2-Tracker as a source (see [`crate::prices`], whose commands ask it): each way through
/// the reader's own methods above, with the page it's for linked on every error.
impl PriceSource for Reader {
    fn info(&self) -> &'static SourceInfo {
        &INFO
    }

    fn turn(&self, on: bool) {
        self.set_enabled(on);
    }

    fn held(&self) -> Option<PriceError> {
        self.hold()
    }

    fn link(&self, part: Part, item: u32) -> Option<String> {
        Some(match part {
            Part::List => first_link(),
            Part::Chests => kina_link(),
            Part::Worlds | Part::History => item_link(item),
            Part::Board => board_link(),
            Part::Drops => drops_link(),
        })
    }

    fn read_list(&self, ask: &ListAsk, favourites: &[u32], c: &Call) -> Result<PriceList, PriceError> {
        // (What's refused before anything is asked links the page it was for.)
        let first = if ask.chests { kina_link() } else { first_link() };
        let asked = self.asked(c.world, ask, favourites).map_err(|e| e.with_link(&first))?;
        self.if_kept(c.kept, &list_url(&asked), c.up, |wanted| self.list(&asked, wanted)).map_err(|e| e.with_link(&list_link(&asked)))
    }

    fn read_worlds(&self, item: u32, c: &Call) -> Result<ItemWorlds, PriceError> {
        self.if_kept(c.kept, &worlds_url(item, c.world), c.up, |wanted| self.worlds(item, c.world, c.yours, wanted)).map_err(|e| e.with_link(&item_link(item)))
    }

    fn read_history(&self, item: u32, days: u32, c: &Call) -> Result<ItemHistory, PriceError> {
        self.if_kept(c.kept, &history_url(item, c.world, days), c.up, |wanted| self.history(item, c.world, days, wanted)).map_err(|e| e.with_link(&item_link(item)))
    }

    fn read_board(&self, c: &Call) -> Result<Board, PriceError> {
        self.board(c.world, c.up)
    }

    fn read_drops(&self, world: Option<u16>, c: &Call) -> Result<Drops, PriceError> {
        self.drops(world, c.up)
    }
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
                Ok(reply(
                    200,
                    if url.contains("serverprices") {
                        WORLDS
                    } else if url.contains("history") {
                        HISTORY
                    } else if url.contains("servercompare") {
                        BOARD
                    } else if url.contains("a2market") {
                        DROPS
                    } else {
                        LIST
                    },
                ))
            });
            self.out.fetch_sub(1, Ordering::SeqCst);
            lock(&self.asked).push((url.to_string(), start, Instant::now()));
            r
        }
    }

    fn quick() -> Limits {
        Limits { gap: Duration::ZERO, turn_most: Duration::from_secs(10), ..Limits::default() }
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
        static MADE: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("glass-cannon-a2t-{what}-{}-{}-{}", std::process::id(), crate::hotkeys::now_ms(), MADE.fetch_add(1, Ordering::SeqCst)));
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

    /// The User-Agent A2-Tracker told the app to send, written out once more.
    const AS_TOLD: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    #[test]
    fn the_user_agent_is_the_one_a2_tracker_gave_and_the_client_header_names_the_app() {
        // To the letter: nothing before it, nothing after it, nothing of the app's in it.
        assert_eq!(USER_AGENT, AS_TOLD);
        let version = env!("CARGO_PKG_VERSION");
        assert!(!USER_AGENT.contains(version) && !USER_AGENT.contains("glass"));
        assert_eq!((CLIENT_HEADER, CLIENT), ("X-Client", format!("glass-cannon/{version}").as_str()));
        // The one fetch header, saying the truth: no web page started this.
        assert_eq!((FETCH_HEADER, FETCH), ("Sec-Fetch-Site", "none"));
    }

    /// A browser's User-Agent goes to A2-Tracker only, as it asked: every other site is asked
    /// under the app's own name.
    #[test]
    fn no_other_site_is_sent_a_browsers_user_agent() {
        let mut named = Vec::new();
        let mut folders = vec![PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/src"))];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    folders.push(path);
                    continue;
                }
                let file = path.file_name().unwrap().to_str().unwrap().to_string();
                if file == "a2tracker.rs" {
                    continue;
                }
                let text = std::fs::read_to_string(&path).unwrap();
                for word in [AS_TOLD, "Mozilla/", "Chrome/", "Safari/", "AppleWebKit", "Firefox/"] {
                    assert!(!text.contains(word), "{file} has {word}");
                }
                // Whoever sets one gives the app's name and version.
                for said in text.split(".user_agent(").skip(1) {
                    assert!(said.starts_with(r#"concat!("glass-cannon/", env!("CARGO_PKG_VERSION")))"#), "{file} asks under another name");
                    named.push(file.clone());
                }
            }
        }
        named.sort_unstable();
        assert_eq!(named, ["inspect.rs", "pages.rs", "update.rs"]);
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
        // The World Market pool: the item's (a median between two asks rounded half up)
        // and the world's; the price's currency as given; none where none came.
        assert_eq!(blade.pool, Some(ItemPool { median: Some(1001), min: Some(1), max: Some(2), servers: Some(3) }));
        assert_eq!((blade.currency.as_deref(), pebble.currency.as_deref(), chest.currency.as_deref()), (Some("Kinah"), Some("Kinah"), None));
        assert_eq!((pebble.pool.as_ref(), chest.pool.as_ref(), named.pool.as_ref()), (None, None, None));
        assert_eq!(b.pool, Some(ListPool { id: Some("1300".into()), label: Some("made up".into()), servers: Some(2), min_servers: Some(1) }));
        // None of these is one of the Kina chests.
        assert!(b.rows.iter().all(|r| r.chest_kinah.is_none()));
    }

    #[test]
    fn pools_are_read_leniently() {
        let item = |json: &str| item_pool(&serde_json::from_str(json).unwrap());
        // Whole and decimal strings, plain numbers; a count that isn't whole is none.
        assert_eq!(item(r#"{"median":"2500.0000","min":"2400","max":2600,"servers":4}"#), Some(ItemPool { median: Some(2500), min: Some(2400), max: Some(2600), servers: Some(4) }));
        assert_eq!(item(r#"{"median":"7.5","min":"7","max":"8","servers":"2"}"#).unwrap().median, Some(8));
        assert_eq!(item(r#"{"median":"7.4","servers":2.5}"#), Some(ItemPool { median: Some(7), min: None, max: None, servers: None }));
        // Missing, null or not a number: none, never 0; nothing at all: no pool.
        assert_eq!(item(r#"{"median":null,"min":"-1","max":"1e3","servers":null,"later":true}"#), None);
        for none in ["{}", "null", "\"pool\"", "[1,2]", "12"] {
            assert_eq!(item(none), None, "{none}");
        }
        assert_eq!(item(r#"{"min":"","max":" 5"}"#), None);
        // The world's pool: an ID as a string or a number; what's left out is none.
        let world = |json: &str| list_pool(&serde_json::from_str(json).unwrap());
        assert_eq!(world(r#"{"worldMarketId":1300,"label":"Testland · Elyos","servers":"9","minServers":null}"#), Some(ListPool { id: Some("1300".into()), label: Some("Testland · Elyos".into()), servers: Some(9), min_servers: None }));
        assert_eq!(world(r#"{"label":null,"servers":-2}"#), None);
        assert_eq!(world("null"), None);
        let Parsed::List(b) = parsed(r#"{"items":[]}"#, list_from) else { panic!() };
        assert_eq!(b.pool, None);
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
    fn an_offset_of_hours_alone_is_read() {
        assert_eq!(epoch_ms("2026-01-02T03:00:00+00"), Some(JAN_2_3AM));
        assert_eq!(epoch_ms("2026-01-02T12:00:00.5+09"), Some(JAN_2_3AM + 500));
        assert_eq!(epoch_ms("2026-01-01T22:00:00-05"), Some(JAN_2_3AM));
        for bad in ["2026-01-02T03:00:00+0", "2026-01-02T03:00:00+15", "2026-01-02T03:00:00+0a", "2026-01-02T03:00:00+000"] {
            assert_eq!(epoch_ms(bad), None, "{bad}");
        }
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
        // Boards, large, are kept fewer once past their 5 minutes: the oldest such board goes,
        // the other answers stay; one still fresh is never let go for being a board.
        let fresh = Duration::from_millis(200);
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, Limits { fresh, ..quick() });
        r.fetch(&url(1), list_from, &yes).unwrap();
        let worlds: Vec<u16> = (0..=BOARDS_KEPT as u16 + 1).map(|n| 1301 + n).collect();
        let boards = |r: &Reader| lock(&r.inner).kept.values().filter(|k| matches!(*k.answer, Parsed::Board(_))).count();
        for w in &worlds[..=BOARDS_KEPT] {
            r.fetch(&board_url(*w), board_from, &yes).unwrap();
        }
        assert_eq!(boards(&r), BOARDS_KEPT + 1, "fresh, all kept");
        std::thread::sleep(fresh + Duration::from_millis(50));
        r.fetch(&board_url(worlds[BOARDS_KEPT + 1]), board_from, &yes).unwrap();
        assert_eq!(fake.calls(), BOARDS_KEPT + 3);
        assert_eq!(boards(&r), BOARDS_KEPT + 1, "the old ones down to their most, the fresh one kept");
        {
            let inner = lock(&r.inner);
            assert!(!inner.kept.contains_key(&board_url(worlds[0])));
            assert!(worlds[1..].iter().all(|w| inner.kept.contains_key(&board_url(*w))));
            assert!(inner.kept.contains_key(&url(1)), "a list isn't let go for a board");
        }
        r.fetch(&board_url(worlds[BOARDS_KEPT + 1]), board_from, &yes).unwrap();
        assert_eq!(fake.calls(), BOARDS_KEPT + 3, "the fresh board served from memory");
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
        // A 403: its wait kept to by a reader made after (as at the next start).
        let fake = Arc::new(Fake::default());
        let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        fake.then(Ok(reply(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-test"}"#)));
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().kind, "refused");
        let saved: SavedHold = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!((saved.kind.as_str(), saved.step), ("refused", Some(1)));
        // Only the kind, the time and the step: never the ref nor the route, nothing of
        // A2-Tracker's.
        let written: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(written, serde_json::json!({ "kind": "refused", "until_ms": saved.until_ms, "step": 1 }));
        let fake2 = Arc::new(Fake::default());
        let again = Reader::with(Box::new(Arc::clone(&fake2)), quick(), Some(file.clone()));
        let e = again.fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(e.kind == "refused" && (50..=60).contains(&e.wait_s.unwrap()) && e.reference.is_none());
        assert_eq!(e.refusal.as_deref(), Some(&Refusal { step: 1, route: None, at_ms: None }));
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
        assert!(SavedHold::read(&file).unwrap().hold(u64::MAX).is_none());
        std::fs::write(&file, "{not json").unwrap();
        assert!(SavedHold::read(&file).is_none());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn after_a_403_nothing_is_asked_for_a_minute_and_its_ref_is_kept() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        fake.then(Ok(reply(403, r#"{"ok":false,"error":"access_restricted","ref":"0000-test"}"#)));
        let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert_eq!((e.kind, e.reference.as_deref(), e.wait_s, e.status), ("refused", Some("0000-test"), Some(60), Some(403)));
        assert!(e.message.contains("0000-test"));
        let again = r.fetch(&history_url(1, 1301, 7), history_from, &yes).unwrap_err();
        assert_eq!((again.kind, again.reference.as_deref()), ("refused", Some("0000-test")));
        assert!((50..=60).contains(&again.wait_s.unwrap()));
        assert_eq!(fake.calls(), 1);
        // Turning prices off and on again doesn't lift it.
        r.set_enabled(false);
        r.set_enabled(true);
        assert_eq!(r.fetch(&url(2), list_from, &yes).unwrap_err().kind, "refused");
        assert_eq!(fake.calls(), 1);
        // The error, as the page sees it.
        let json = serde_json::to_value(&e).unwrap();
        assert_eq!((json["kind"].as_str(), json["ref"].as_str(), json["wait_s"].as_u64()), (Some("refused"), Some("0000-test"), Some(60)));
    }

    /// A refusal as A2-Tracker sends one, with a made-up ref.
    fn no(reference: &str) -> Result<Reply, PriceError> {
        Ok(reply(403, &format!(r#"{{"ok":false,"error":"access_restricted","ref":"{reference}"}}"#)))
    }

    /// The wait is over (the hold's time can't be moved back: see the board's test).
    fn wait_over(r: &Reader) {
        lock(&r.inner).hold = None;
    }

    fn step(e: &PriceError) -> Option<u8> {
        e.refusal.as_ref().map(|r| r.step)
    }

    #[test]
    fn refusals_in_a_row_wait_longer_up_to_ten_minutes() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        for (n, (rung, wait)) in [(1, 60), (2, 120), (3, 300), (4, 600), (4, 600), (4, 600)].into_iter().enumerate() {
            let said = format!("0000-made-up-{n}");
            fake.then(no(&said));
            let e = r.fetch(&url(n), list_from, &yes).unwrap_err();
            assert_eq!((e.kind, step(&e), e.wait_s, e.reference.as_deref()), ("refused", Some(rung), Some(wait), Some(said.as_str())));
            assert!(e.message.contains(&said) && e.message.contains(&format!("{wait} s")), "{}", e.message);
            // Meanwhile nothing is asked, on any route, and each ask is told the same.
            for held in [r.fetch(&url(90), list_from, &yes).unwrap_err(), r.drops(None, &yes).unwrap_err(), r.hold().unwrap()] {
                assert_eq!((held.kind, step(&held), held.reference.as_deref()), ("refused", Some(rung), Some(said.as_str())));
                assert!((wait - 5..=wait).contains(&held.wait_s.unwrap()), "{:?}", held.wait_s);
            }
            assert_eq!(fake.calls(), n + 1);
            wait_over(&r);
            assert!(r.hold().is_none());
        }
        // An answer that succeeds ends the row: the next refusal is the first again.
        assert!(r.fetch(&url(7), list_from, &yes).is_ok());
        fake.then(no("0000-made-up"));
        let e = r.fetch(&url(8), list_from, &yes).unwrap_err();
        assert_eq!((step(&e), e.wait_s), (Some(1), Some(60)));
    }

    #[test]
    fn only_a_successful_answer_ends_the_row_and_only_a_refusal_adds_to_it() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        r.fetch(&url(1), list_from, &yes).unwrap();
        fake.then(no("0000-made-up"));
        assert_eq!(step(&r.fetch(&url(2), list_from, &yes).unwrap_err()), Some(1));
        // Refused while held: the app's own word, not another refusal.
        assert_eq!(step(&r.fetch(&url(2), list_from, &yes).unwrap_err()), Some(1));
        wait_over(&r);
        let mut n = 10;
        let mut asks = |answer: Result<Reply, PriceError>, kind: &str| {
            n += 1;
            fake.then(answer);
            assert_eq!(r.fetch(&history_url(n, 1301, 7), history_from, &yes).unwrap_err().kind, kind);
            assert_eq!(lock(&r.inner).row, 1, "{kind}");
            wait_over(&r);
        };
        asks(Ok(Reply { status: 429, retry_after: Some("30".into()), ..Reply::default() }), "wait");
        asks(Ok(reply(503, r#"{"ok":false,"error":"history_busy"}"#)), "history_busy");
        asks(Ok(reply(400, r#"{"ok":false,"error":"invalid_filter"}"#)), "bad_request");
        asks(Ok(reply(500, "")), "failed");
        asks(Ok(reply(200, "<html>")), "failed");
        asks(Ok(reply(200, "[]")), "failed");
        asks(Err(PriceError::new("unreachable", "couldn't reach A2-Tracker")), "unreachable");
        // From memory, and an ask let go by the app's own gate.
        assert!(r.fetch(&url(1), list_from, &yes).unwrap().cached);
        assert_eq!(r.fetch(&url(3), list_from, &|| false).unwrap_err().kind, "hidden");
        r.set_enabled(false);
        assert_eq!(r.fetch(&url(3), list_from, &yes).unwrap_err().kind, "off");
        r.set_enabled(true);
        assert_eq!(lock(&r.inner).row, 1);
        // Refused with another status counts too.
        fake.then(Ok(reply(200, r#"{"ok":false,"error":"access_restricted","ref":"0000-made-up"}"#)));
        assert_eq!(step(&r.fetch(&url(4), list_from, &yes).unwrap_err()), Some(2));
        wait_over(&r);
        assert!(r.fetch(&url(5), list_from, &yes).is_ok());
        assert_eq!(lock(&r.inner).row, 0);
    }

    #[test]
    fn a_wait_over_nothing_is_asked_until_you_do_something_and_then_once() {
        let fake = Fake::pausing(Duration::from_millis(300));
        let r = Arc::new(reader(&fake, Limits { ladder: [Duration::from_millis(900); 4], ..quick() }));
        fake.then(no("0000-made-up"));
        // One refused, two waiting their turn behind it: they're told, not asked later.
        let ts: Vec<_> = (1..=3)
            .map(|n| {
                let r = Arc::clone(&r);
                let t = std::thread::spawn(move || r.fetch(&url(n), list_from, &yes));
                std::thread::sleep(Duration::from_millis(15));
                t
            })
            .collect();
        for t in ts {
            assert_eq!(t.join().unwrap().unwrap_err().kind, "refused");
        }
        std::thread::sleep(Duration::from_millis(1000));
        assert!(r.hold().is_none(), "the wait is over");
        assert_eq!(fake.calls(), 1, "nothing asked by itself");
        assert!(r.fetch(&url(2), list_from, &yes).is_ok());
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(fake.urls(), [url(1), url(2)]);
    }

    #[test]
    fn the_step_is_kept_across_a_restart_until_an_answer() {
        let dir = scratch("step");
        let file = dir.join(HOLD_FILE);
        let started = |fake: &Arc<Fake>| Reader::with(Box::new(Arc::clone(fake)), quick(), Some(file.clone()));
        let fake = Arc::new(Fake::default());
        let r = started(&fake);
        for wait in [60, 120] {
            fake.then(no("0000-made-up"));
            assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().wait_s, Some(wait));
            wait_over(&r);
        }
        // Started again meanwhile: held as before, on the second step.
        let held = started(&fake).fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(step(&held) == Some(2) && (110..=120).contains(&held.wait_s.unwrap()), "{held:?}");
        assert_eq!(fake.calls(), 2);
        // What a file says, and the step of a refusal straight after starting on it.
        let now = crate::hotkeys::now_ms();
        let next = |json: String| {
            std::fs::write(&file, &json).unwrap();
            let fake = Arc::new(Fake::default());
            let r = started(&fake);
            assert!(r.hold().is_none(), "over: {json}");
            fake.then(no("0000-made-up"));
            step(&r.fetch(&url(1), list_from, &yes).unwrap_err()).unwrap()
        };
        let ago = |ms: u64| now - ms;
        let minutes = 60_000;
        assert_eq!(next(format!(r#"{{"kind":"refused","until_ms":{},"step":2}}"#, ago(minutes))), 3);
        // However long ago: only an answer ends the row (it takes the file away).
        assert_eq!(next(format!(r#"{{"kind":"refused","until_ms":{},"step":2}}"#, ago(31 * minutes))), 3);
        assert_eq!(next(format!(r#"{{"kind":"refused","until_ms":{},"step":1}}"#, ago(365 * 24 * 60 * minutes))), 2);
        // A 429 between keeps the row; one alone is none.
        assert_eq!(next(format!(r#"{{"kind":"wait","until_ms":{},"step":2}}"#, ago(minutes))), 3);
        assert_eq!(next(format!(r#"{{"kind":"wait","until_ms":{}}}"#, ago(minutes))), 1);
        // v0.68.0's, which has no step: the first.
        assert_eq!(next(format!(r#"{{"kind":"refused","until_ms":{}}}"#, ago(minutes))), 2);
        // A later version's, with what this one doesn't know.
        assert_eq!(next(format!(r#"{{"kind":"refused","until_ms":{},"step":9,"more":{{"x":[1]}}}}"#, ago(minutes))), 4);
        assert_eq!(next(format!(r#"{{"kind":"refused","until_ms":{},"step":"two"}}"#, ago(minutes))), 2);
        assert_eq!(next(format!(r#"{{"kind":"something later","until_ms":{},"step":3}}"#, ago(minutes))), 1);
        // v0.68.0's hour still running doesn't carry over: only its first minute holds, as the
        // first step's wait from when it was refused.
        let now = crate::hotkeys::now_ms();
        std::fs::write(&file, format!(r#"{{"kind":"refused","until_ms":{}}}"#, now + 60 * minutes - 20_000)).unwrap();
        let held = started(&fake).hold().unwrap();
        assert!(step(&held) == Some(1) && (30..=40).contains(&held.wait_s.unwrap()), "{held:?}");
        // Past that minute (updated ten minutes after the old version was refused, say) nothing
        // is held: the first click asks, and an answer takes the old file away.
        for left in [59 * minutes, 50 * minutes, minutes, 1] {
            std::fs::write(&file, format!(r#"{{"kind":"refused","until_ms":{}}}"#, crate::hotkeys::now_ms() + left)).unwrap();
            let fake = Arc::new(Fake::default());
            let r = started(&fake);
            assert!(r.hold().is_none(), "{left} ms of the hour left");
            assert!(r.fetch(&url(1), list_from, &yes).is_ok());
            assert_eq!(fake.calls(), 1);
            assert!(!file.exists());
        }
        // Refused again straight after instead: the second in the row, two minutes, and the
        // file is this version's from then on.
        std::fs::write(&file, format!(r#"{{"kind":"refused","until_ms":{}}}"#, crate::hotkeys::now_ms() + 50 * minutes)).unwrap();
        let fake = Arc::new(Fake::default());
        let r = started(&fake);
        fake.then(no("0000-made-up"));
        let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert_eq!((step(&e), e.wait_s), (Some(2), Some(120)));
        let saved = SavedHold::read(&file).unwrap();
        assert_eq!((saved.kind.as_str(), saved.step), ("refused", Some(2)));
        assert!(saved.until_ms <= crate::hotkeys::now_ms() + 120_000);
        // An old version still running beside this one, refused just now: its first minute
        // holds here too, and no longer.
        wait_over(&r);
        std::fs::write(&file, format!(r#"{{"kind":"refused","until_ms":{}}}"#, crate::hotkeys::now_ms() + 60 * minutes)).unwrap();
        let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(e.kind == "refused" && (55..=60).contains(&e.wait_s.unwrap()), "{e:?}");
        assert_eq!(fake.calls(), 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_success_lets_the_saved_step_go() {
        let dir = scratch("success");
        let file = dir.join(HOLD_FILE);
        let fake = Arc::new(Fake::default());
        let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        fake.then(no("0000-made-up"));
        r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(file.exists());
        wait_over(&r);
        // An error leaves it; an answer doesn't.
        fake.then(Ok(reply(500, "")));
        r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(file.exists());
        r.fetch(&url(1), list_from, &yes).unwrap();
        assert!(!file.exists());
        let again = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        fake.then(no("0000-made-up"));
        assert_eq!(step(&again.fetch(&url(1), list_from, &yes).unwrap_err()), Some(1));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn two_copies_of_the_app_share_a_hold() {
        let dir = scratch("two");
        let file = dir.join(HOLD_FILE);
        let (fake, other) = (Arc::new(Fake::default()), Arc::new(Fake::default()));
        // Both running before either was refused.
        let one = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        let two = Reader::with(Box::new(Arc::clone(&other)), quick(), Some(file.clone()));
        fake.then(no("0000-made-up"));
        assert_eq!(one.fetch(&url(1), list_from, &yes).unwrap_err().kind, "refused");
        assert!(two.hold().is_none());
        for _ in 0..2 {
            let e = two.fetch(&url(2), list_from, &yes).unwrap_err();
            assert!(e.kind == "refused" && step(&e) == Some(1) && e.reference.is_none() && (50..=60).contains(&e.wait_s.unwrap()), "{e:?}");
        }
        assert_eq!(other.calls(), 0);
        assert!(two.hold().is_some());
        {
            let inner = lock(&two.inner);
            assert!(!inner.flying && inner.queue.is_empty() && inner.flights.is_empty() && inner.parked == 0, "its turn given back");
        }
        // That over, the other's refusal is the second in the row, for both.
        wait_over(&one);
        wait_over(&two);
        other.then(no("0000-made-up"));
        assert_eq!(step(&two.fetch(&url(2), list_from, &yes).unwrap_err()), Some(2));
        assert_eq!(step(&one.fetch(&url(3), list_from, &yes).unwrap_err()), Some(2));
        assert_eq!((fake.calls(), other.calls()), (1, 1));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_saved_hold_that_ends_later_stays() {
        let dir = scratch("later");
        let file = dir.join(HOLD_FILE);
        let fake = Arc::new(Fake::default());
        // Another copy is told to wait an hour while this one's request is out.
        struct Meanwhile(Arc<Fake>, PathBuf, String);
        impl Transport for Meanwhile {
            fn get(&self, url: &str) -> Result<Reply, PriceError> {
                std::fs::write(&self.1, &self.2).unwrap();
                self.0.get(url)
            }
        }
        let until = crate::hotkeys::now_ms() + 3_600_000;
        let hour = format!(r#"{{"kind":"wait","until_ms":{until}}}"#);
        let r = Reader::with(Box::new(Meanwhile(Arc::clone(&fake), file.clone(), hour.clone())), quick(), Some(file.clone()));
        fake.then(no("0000-made-up"));
        assert_eq!(step(&r.fetch(&url(1), list_from, &yes).unwrap_err()), Some(1));
        assert_eq!(SavedHold::read(&file), Some(SavedHold { kind: "wait".into(), until_ms: until, step: Some(1) }));
        // Its own minute over, this copy waits out the hour too.
        wait_over(&r);
        let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
        assert!(e.kind == "wait" && e.wait_s.unwrap() > 3500);
        assert_eq!(fake.calls(), 1);
        // An answer to a copy that doesn't know of it yet doesn't let it go.
        std::fs::remove_file(&file).unwrap();
        let r = Reader::with(Box::new(Meanwhile(Arc::clone(&fake), file.clone(), hour.clone())), quick(), Some(file.clone()));
        assert!(r.fetch(&url(1), list_from, &yes).is_ok());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), hour);
        // One that ends sooner is written over.
        r.save_hold(SavedHold { kind: "wait".into(), until_ms: until + 1, step: Some(1) }, 0);
        assert_eq!(SavedHold::read(&file).unwrap().until_ms, until + 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_clock_put_back_or_forward_makes_no_refusal_longer_nor_lifts_one() {
        let dir = scratch("clock");
        let file = dir.join(HOLD_FILE);
        let started = |fake: &Arc<Fake>, json: &str| {
            std::fs::write(&file, json).unwrap();
            Reader::with(Box::new(Arc::clone(fake)), quick(), Some(file.clone()))
        };
        let now = crate::hotkeys::now_ms();
        let (hour, year) = (3_600_000, 365 * 86_400_000);
        // Started again with the clock an hour back, or a year: each step's own wait, no more.
        for (n, wait) in [(1, 60), (2, 120), (3, 300), (4, 600)] {
            for ahead in [hour, year] {
                let fake = Arc::new(Fake::default());
                let r = started(&fake, &format!(r#"{{"kind":"refused","until_ms":{},"step":{n}}}"#, now + wait * 1000 + ahead));
                let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
                assert_eq!((e.kind, step(&e)), ("refused", Some(n)));
                assert!((wait - 5..=wait).contains(&e.wait_s.unwrap()), "{e:?}");
                assert_eq!(fake.calls(), 0);
                // That waited out, refused again: its own step's wait, in the file too, and no
                // more after it.
                wait_over(&r);
                fake.then(no("0000-made-up"));
                let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
                let next = LADDER[usize::from(n).min(3)].as_secs();
                assert_eq!((step(&e), e.wait_s), (Some((n + 1).min(4)), Some(next)));
                assert!(SavedHold::read(&file).unwrap().until_ms <= crate::hotkeys::now_ms() + next * 1000);
                wait_over(&r);
                assert!(r.fetch(&url(1), list_from, &yes).is_ok());
                assert!(!file.exists());
            }
        }
        // v0.68.0's: the first step's minute at most. A 429's is as long as it says.
        let fake = Arc::new(Fake::default());
        let held = started(&fake, &format!(r#"{{"kind":"refused","until_ms":{}}}"#, now + year)).hold().unwrap();
        assert_eq!((held.wait_s, step(&held)), (Some(60), Some(1)));
        let held = started(&fake, &format!(r#"{{"kind":"wait","until_ms":{}}}"#, now + year)).hold().unwrap();
        assert!(held.kind == "wait" && held.wait_s.unwrap() > 364 * 86_400);
        // The clock put on while it runs: this run goes by its own, and the file's having
        // "ended" by the other lifts nothing.
        std::fs::remove_file(&file).unwrap();
        let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        fake.then(no("0000-made-up"));
        r.fetch(&url(1), list_from, &yes).unwrap_err();
        std::fs::write(&file, format!(r#"{{"kind":"refused","until_ms":{},"step":1}}"#, now - 24 * hour)).unwrap();
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().kind, "refused");
        assert_eq!(fake.calls(), 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn started_again_on_any_step_it_waits_out_what_is_left() {
        let dir = scratch("steps");
        let file = dir.join(HOLD_FILE);
        let fake = Arc::new(Fake::default());
        for (rung, wait) in [(1, 60), (2, 120), (3, 300), (4, 600), (4, 600), (4, 600)] {
            // (Each refusal is a run of its own: only the file carries the row.)
            let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
            let before = fake.calls();
            fake.then(no("0000-made-up"));
            assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().wait_s, Some(wait));
            // Half of it gone, then started again: the other half, nothing asked, the same step.
            let saved = SavedHold::read(&file).unwrap();
            assert_eq!((saved.kind.as_str(), saved.step), ("refused", Some(rung)));
            let half = SavedHold { until_ms: saved.until_ms - wait * 500, ..saved };
            std::fs::write(&file, serde_json::to_vec(&half).unwrap()).unwrap();
            let again = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
            for e in [again.hold().unwrap(), again.fetch(&url(2), list_from, &yes).unwrap_err()] {
                assert_eq!((e.kind, step(&e)), ("refused", Some(rung)));
                assert!((wait / 2 - 5..=wait / 2).contains(&e.wait_s.unwrap()), "{e:?}");
            }
            assert_eq!(fake.calls(), before + 1);
            // And the whole of it.
            std::fs::write(&file, serde_json::to_vec(&SavedHold { until_ms: crate::hotkeys::now_ms() - 1, ..half }).unwrap()).unwrap();
        }
        // Empty, damaged, or not a hold at all: nothing held, no refusal counted, no trouble.
        for bad in ["", "{", "null", "[]", "7", r#"{"kind":"refused"}"#, r#"{"kind":"refused","until_ms":-5}"#, r#"{"kind":"refused","until_ms":"soon","step":4}"#, "\u{0}\u{0}\u{0}"] {
            std::fs::write(&file, bad).unwrap();
            let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
            assert!(r.hold().is_none(), "{bad:?}");
            fake.then(no("0000-made-up"));
            assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().wait_s, Some(60), "{bad:?}");
            assert_eq!(SavedHold::read(&file).unwrap().step, Some(1), "written over");
        }
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn what_the_file_keeps_of_a_429_and_a_refusal_after_one_another() {
        let dir = scratch("between");
        let file = dir.join(HOLD_FILE);
        let fake = Arc::new(Fake::default());
        let started = || Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        let wait = |s: u64| Ok(Reply { status: 429, retry_after: Some(s.to_string()), ..Reply::default() });
        let r = started();
        // Refused, then a 429: its time in the file, and the step still.
        fake.then(no("0000-made-up"));
        r.fetch(&url(1), list_from, &yes).unwrap_err();
        wait_over(&r);
        fake.then(wait(3600));
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().wait_s, Some(3600));
        let saved = SavedHold::read(&file).unwrap();
        assert_eq!((saved.kind.as_str(), saved.step), ("wait", Some(1)));
        // Waited out by this run's own clock (the PC's was put back, so the file's end is still
        // ahead) and refused: the file has the refusal, not that hour over again.
        wait_over(&r);
        fake.then(no("0000-made-up"));
        assert_eq!(r.fetch(&url(1), list_from, &yes).unwrap_err().wait_s, Some(120));
        let saved = SavedHold::read(&file).unwrap();
        assert_eq!((saved.kind.as_str(), saved.step), ("refused", Some(2)));
        assert!(started().hold().unwrap().wait_s.unwrap() <= 120);
        std::fs::remove_file(&file).unwrap();
        // Another copy's refusal, dated a year on, written while this one's request was out: it
        // holds no longer than its step, so a longer 429 here takes its place, and keeps the step.
        struct Meanwhile(Arc<Fake>, PathBuf);
        impl Transport for Meanwhile {
            fn get(&self, url: &str) -> Result<Reply, PriceError> {
                let until = crate::hotkeys::now_ms() + 365 * 86_400_000;
                std::fs::write(&self.1, format!(r#"{{"kind":"refused","until_ms":{until},"step":1}}"#)).unwrap();
                self.0.get(url)
            }
        }
        let r = Reader::with(Box::new(Meanwhile(Arc::clone(&fake), file.clone())), quick(), Some(file.clone()));
        fake.then(wait(600));
        r.fetch(&url(1), list_from, &yes).unwrap_err();
        let saved = SavedHold::read(&file).unwrap();
        assert_eq!((saved.kind.as_str(), saved.step), ("wait", Some(1)));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn two_copies_refused_in_turn_climb_one_ladder() {
        let dir = scratch("turns");
        let file = dir.join(HOLD_FILE);
        let (a, b) = (Arc::new(Fake::default()), Arc::new(Fake::default()));
        let one = Reader::with(Box::new(Arc::clone(&a)), quick(), Some(file.clone()));
        let two = Reader::with(Box::new(Arc::clone(&b)), quick(), Some(file.clone()));
        let over = || {
            let saved = SavedHold::read(&file).unwrap();
            std::fs::write(&file, serde_json::to_vec(&SavedHold { until_ms: crate::hotkeys::now_ms() - 1, ..saved }).unwrap()).unwrap();
            wait_over(&one);
            wait_over(&two);
            // The next refusal is at a later millisecond than the last: a copy knows another's
            // hold from its own by when it ends, and the last two waits here are as long as each
            // other. (Minutes lie between them in use; here a coarse clock, as a CI runner's,
            // gave both the same time once in a while, and the other copy asked.)
            let then = crate::hotkeys::now_ms();
            while crate::hotkeys::now_ms() == then {
                std::thread::sleep(Duration::from_millis(1));
            }
        };
        for (n, wait) in [60, 120, 300, 600, 600].into_iter().enumerate() {
            let ((r, fake), other) = if n % 2 == 0 { ((&one, &a), &two) } else { ((&two, &b), &one) };
            fake.then(no("0000-made-up"));
            assert_eq!(r.fetch(&url(n), list_from, &yes).unwrap_err().wait_s, Some(wait), "refusal {n}");
            // The other asks nothing meanwhile, or (every second time) isn't even used then: it
            // still counts what the file says once it's over.
            if n % 2 == 0 {
                assert_eq!(other.fetch(&url(n), list_from, &yes).unwrap_err().kind, "refused");
            }
            over();
        }
        assert_eq!((a.calls(), b.calls()), (3, 2));
        // One succeeds: the file goes, and the row of the one that did with it.
        assert!(one.fetch(&url(9), list_from, &yes).is_ok());
        assert!(!file.exists());
        a.then(no("0000-made-up"));
        assert_eq!(one.fetch(&url(8), list_from, &yes).unwrap_err().wait_s, Some(60));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_success_ends_the_row_even_if_the_file_cannot_go() {
        let dir = scratch("stuck");
        let file = dir.join(HOLD_FILE);
        let fake = Arc::new(Fake::default());
        let r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(file.clone()));
        for _ in 0..2 {
            fake.then(no("0000-made-up"));
            r.fetch(&url(1), list_from, &yes).unwrap_err();
            wait_over(&r);
        }
        let left = std::fs::read(&file).unwrap();
        assert!(r.fetch(&url(1), list_from, &yes).is_ok());
        // (As when something else had it open.)
        std::fs::write(&file, left).unwrap();
        fake.then(no("0000-made-up"));
        assert_eq!(r.fetch(&url(2), list_from, &yes).unwrap_err().wait_s, Some(60));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_refusal_is_one_whatever_its_body_and_a_429_is_never_cut_by_the_ladder() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let long = "x".repeat(500);
        // No body, a web page, one cut short, a ref of an odd kind: a step each, no made-up ref.
        for (n, body) in ["", "<!doctype html><title>Forbidden</title>", r#"{"ok":false,"error":"access_restr"#, r#"{"ok":false,"error":"something else","ref":7}"#].into_iter().enumerate() {
            fake.then(Ok(reply(403, body)));
            let e = r.fetch(&url(n), list_from, &yes).unwrap_err();
            assert_eq!((e.kind, step(&e), e.wait_s, e.reference.as_deref()), ("refused", Some(n as u8 + 1), Some(LADDER[n].as_secs()), None), "{body}");
            assert!(!e.message.contains("(ref"), "{}", e.message);
            wait_over(&r);
        }
        // A ref too long, or with line breaks, is text of a decent length.
        fake.then(no(&long));
        assert_eq!(r.fetch(&url(7), list_from, &yes).unwrap_err().reference.unwrap().len(), 64);
        wait_over(&r);
        // On the last step, a 429: its own time, all of it, though it's an access_restricted
        // one by its body; and a refusal after it is on the last step still.
        fake.then(Ok(Reply { status: 429, retry_after: Some("7200".into()), body: br#"{"ok":false,"error":"access_restricted","ref":"0000-made-up"}"#.to_vec(), ..Reply::default() }));
        let e = r.fetch(&url(7), list_from, &yes).unwrap_err();
        assert_eq!((e.kind, e.wait_s, step(&e)), ("wait", Some(7200), None));
        assert!(r.hold().unwrap().wait_s.unwrap() > 7190);
        wait_over(&r);
        fake.then(no("0000-made-up"));
        assert_eq!(r.fetch(&url(7), list_from, &yes).unwrap_err().wait_s, Some(600));
    }

    #[test]
    fn a_kept_ask_during_a_hold_is_only_not_there() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let first = Asked::first(1301);
        r.list(&first, &yes).unwrap();
        fake.then(no("0000-made-up"));
        r.drops(None, &yes).unwrap_err();
        // What's in memory and fresh is served, held or not; else nothing, and nothing is asked
        // or counted.
        let list = r.if_kept(true, &list_url(&first), &yes, |w| r.list(&first, w)).unwrap();
        assert!(list.meta.cached && list.meta.warning.is_none());
        assert_eq!(r.if_kept(true, &board_url(1301), &yes, |w| r.board(1301, w)).unwrap_err().kind, "hidden");
        assert_eq!((fake.calls(), lock(&r.inner).row), (2, 1));
    }

    #[test]
    fn a_page_made_again_is_never_the_reason_for_a_request() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let first = Asked::first(1301);
        let list = |kept: bool| r.if_kept(kept, &list_url(&first), &yes, |wanted| r.list(&first, wanted));
        let item = |kept: bool| r.if_kept(kept, &worlds_url(7, 1301), &yes, |wanted| r.worlds(7, 1301, None, wanted));
        let history = |kept: bool| r.if_kept(kept, &history_url(7, 1301, 7), &yes, |wanted| r.history(7, 1301, 7, wanted));
        // Nothing in memory: nothing asked, no place taken in the queue.
        assert_eq!((list(true).unwrap_err().kind, item(true).unwrap_err().kind, history(true).unwrap_err().kind), ("hidden", "hidden", "hidden"));
        assert_eq!((fake.calls(), lock(&r.inner).tickets), (0, 0));
        // Read by a click, it's there for the page.
        assert!(list(false).is_ok() && item(false).is_ok() && history(false).is_ok());
        assert_eq!(fake.calls(), 3);
        assert!(list(true).unwrap().meta.cached && item(true).unwrap().meta.cached && history(true).unwrap().meta.cached);
        // Prices off and on again: forgotten, and not asked for.
        r.set_enabled(false);
        assert_eq!(list(true).unwrap_err().kind, "hidden");
        r.set_enabled(true);
        assert_eq!((list(true).unwrap_err().kind, item(true).unwrap_err().kind, history(true).unwrap_err().kind), ("hidden", "hidden", "hidden"));
        // Gone between the look and the asking: still not asked.
        lock(&r.inner).kept.clear();
        list(false).unwrap();
        let gone = r.if_kept(true, &list_url(&first), &yes, |wanted| {
            lock(&r.inner).kept.clear();
            r.list(&first, wanted)
        });
        assert_eq!(gone.unwrap_err().kind, "hidden");
        assert_eq!(fake.calls(), 4);
        // As the page says it.
        let ask = |json: &str| serde_json::from_str::<ListAsk>(json).unwrap().kept;
        assert!(ask(r#"{"page":2,"kept":true}"#) && !ask(r#"{"page":2}"#));
    }

    #[test]
    fn a_refusal_says_which_route_and_when_and_never_what_was_searched() {
        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let searched = r.asked(1301, &ListAsk { q: Some("testblade".into()), ..ListAsk::default() }, &[]).unwrap();
        for route in ["list", "item", "history", "board", "drops"] {
            fake.then(no("0000-made-up"));
            let before = crate::hotkeys::now_ms();
            let e = match route {
                "list" => r.list(&searched, &yes).unwrap_err(),
                "item" => r.worlds(7, 1301, None, &yes).unwrap_err(),
                "history" => r.history(7, 1301, 30, &yes).unwrap_err(),
                "board" => r.board(1301, &yes).unwrap_err(),
                _ => r.drops(None, &yes).unwrap_err(),
            };
            let at = e.refusal.as_ref().unwrap().at_ms.unwrap();
            assert!((before..=crate::hotkeys::now_ms()).contains(&at));
            // As a page is given it, at once and from then on.
            let json = serde_json::to_value(&e).unwrap();
            assert_eq!((json["route"].as_str(), json["at_ms"].as_u64()), (Some(route), Some(at)));
            assert!(!json.to_string().contains("testblade"));
            let held = serde_json::to_value(r.hold().unwrap()).unwrap();
            for key in ["kind", "ref", "reference", "step", "route", "at_ms"] {
                assert_eq!(held[key], json[key], "{key}");
            }
            assert_eq!((held["reference"].as_str(), held["ref"].as_str()), (Some("0000-made-up"), Some("0000-made-up")));
            wait_over(&r);
        }
        // Another run's: null, as every field that says nothing is.
        let old = serde_json::to_value(refused(None, Refusal { step: 2, route: None, at_ms: None }, 90)).unwrap();
        assert_eq!((old["step"].as_u64(), old["wait_s"].as_u64()), (Some(2), Some(90)));
        let wait = serde_json::to_value(wait_for(30)).unwrap();
        for (json, keys) in [(&old, vec!["ref", "reference", "route", "at_ms"]), (&wait, vec!["ref", "reference", "step", "route", "at_ms", "code", "status", "link"])] {
            for key in keys {
                assert!(json.get(key).is_some_and(Value::is_null), "{key}");
            }
        }
        assert_eq!(route_of("https://a2-tracker.com/item/7"), None);
        assert_eq!(route_of("https://example.com/api.history.ashx"), None);
    }

    /// A stand-in site on this PC: answers each request on a connection with the next of
    /// `answers`, closing it after the last. What it was sent, one text a request.
    fn site(answers: Vec<&'static str>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let site = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}/api.history.ashx?item=7", site.local_addr().unwrap());
        let t = std::thread::spawn(move || {
            let (mut line, _) = site.accept().unwrap();
            let mut heard = Vec::new();
            for answer in answers {
                let mut said = Vec::new();
                let mut byte = [0];
                while !said.ends_with(b"\r\n\r\n") && line.read(&mut byte).unwrap() == 1 {
                    said.push(byte[0]);
                }
                heard.push(String::from_utf8(said).unwrap());
                std::io::Write::write_all(&mut line, answer.as_bytes()).unwrap();
            }
            heard
        });
        (at, t)
    }

    /// The app's own connection, but for being let ask a stand-in that has no HTTPS.
    fn web() -> Web {
        Web { line: Mutex::new(Line { agent: Web::builder().build(), used: None }) }
    }

    #[test]
    fn a_request_is_sent_as_a2_tracker_asked_and_says_nothing_of_you() {
        let (at, site) = site(vec!["HTTP/1.1 200 OK\r\nSet-Cookie: made=up; Path=/\r\nContent-Length: 2\r\n\r\n{}", "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}"]);
        let host = at.split('/').nth(2).unwrap();
        let client = format!("glass-cannon/{}", env!("CARGO_PKG_VERSION"));
        let web = web();
        for _ in 0..2 {
            assert_eq!(web.get(&at).unwrap().status, 200);
        }
        let heard = site.join().unwrap();
        assert_eq!(heard.len(), 2);
        for said in heard {
            let mut headers: Vec<(String, &str)> = said.lines().skip(1).filter(|l| !l.is_empty()).map(|l| l.split_once(": ").unwrap()).map(|(k, v)| (k.to_ascii_lowercase(), v)).collect();
            headers.sort_unstable();
            // The whole of what's sent: no Cookie (though one was given), Referer or Origin.
            let sent: Vec<(&str, &str)> = headers.iter().map(|(k, v)| (k.as_str(), *v)).collect();
            assert_eq!(sent, [("accept", "*/*"), ("accept-encoding", "identity"), ("host", host), ("sec-fetch-site", "none"), ("user-agent", AS_TOLD), ("x-client", client.as_str())], "{said}");
        }
    }

    #[test]
    fn a_refusal_or_a_wait_cut_short_is_still_one() {
        // Read to its end, cut short, too long.
        let long = || vec![b' '; ANSWER_LIMIT as usize + 1];
        for status in [200, 403, 429, 500] {
            assert_eq!(body_of(status, true, b"{}".to_vec()).unwrap(), (b"{}".to_vec(), true));
            for (well, body) in [(false, b"{".to_vec()), (true, long()), (false, long())] {
                match body_of(status, well, body.clone()) {
                    Ok(read) => assert!(matches!(status, 403 | 429) && read == (body, false)),
                    Err(e) => assert!(matches!(status, 200 | 500) && e.kind == "failed"),
                }
            }
        }
        // Over a real connection that ends too soon, through the reader.
        let cut = |answer: &'static str| {
            let (at, site) = site(vec![answer]);
            let web = web();
            let reply = web.get(&at);
            site.join().unwrap();
            assert!(lock(&web.line).used.is_none(), "not a connection to use again");
            let fake = Arc::new(Fake::default());
            fake.then(reply);
            let r = reader(&fake, quick());
            let e = r.fetch(&url(1), list_from, &yes).unwrap_err();
            (e.kind, e.wait_s, r.hold().is_some())
        };
        assert_eq!(cut("HTTP/1.1 403 Forbidden\r\nContent-Length: 90\r\n\r\n{\"ok\":false,"), ("refused", Some(60), true));
        assert_eq!(cut("HTTP/1.1 429 Too Many Requests\r\nRetry-After: 77\r\nContent-Length: 90\r\n\r\n{"), ("wait", Some(77), true));
        assert_eq!(cut("HTTP/1.1 200 OK\r\nContent-Length: 90\r\n\r\n{"), ("failed", None, false));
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
        assert_eq!((l.ladder.map(|d| d.as_secs()), BUSY_HOLD), ([60, 120, 300, 600], Duration::from_secs(45)));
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
        for key in ["world", "fetched_ms", "cached", "age_s", "delay_s", "stale_after_s", "data_source", "link", "warning", "asked", "total", "pages", "items", "facets", "pool"] {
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
        // The Kina chests, for the [kina] tab, the dearest first.
        assert_eq!(s.chests, [KinaChest { item: 516_130_001, kinah: 10_000_000 }, KinaChest { item: 516_140_001, kinah: 2_000_000 }, KinaChest { item: 516_150_001, kinah: 400_000 }]);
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

    // The Kina chests' list, as A2-Tracker shapes it (made-up prices and times): their market
    // of their own, no currency named and no pool given; the world's pool all the same.
    const CHESTS: &str = r#"{"ok":true,"game":"AION2","total":3,"page":1,"limit":50,"pages":1,"serverId":"1301",
        "items":[
          {"itemId":516130001,"name":"Made-up chest of ten million","grade":"Unique","category":"Usable","subCategory":"KinaBox","price":"1000.0000","listings":"5","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","currency":null,"delayed":true,"marketKind":"kina-chests","pool":null,"vsPoolBps":null,"poolProfit":null},
          {"itemId":516140001,"name":"Made-up chest of two million","price":"210.0000","listings":"6","priceStatus":"current","priceObservedAt":"2026-01-02T03:00:00Z","currency":null,"marketKind":"kina-chests","pool":null},
          {"itemId":516150001,"name":"Made-up chest of four hundred thousand","price":null,"listings":null,"priceStatus":"awaiting_prices","priceObservedAt":null,"currency":null,"marketKind":"kina-chests","pool":null}
        ],
        "facets":{"grades":["Rare","Unique"],"categories":["Usable"],"tiers":[]},
        "pool":{"worldMarketId":"1300","label":"made up","servers":2,"minServers":1},"marketAvailable":true,"priceDelaySec":300}"#;

    #[test]
    fn the_kina_chests_are_one_list_asked_for_by_id() {
        // The three, by ID, whatever their ask, on one page by name; nothing else of the ask
        // applies (not a page, an order, a search or a filter), and nothing of the settings'.
        let ask = ListAsk { chests: true, page: Some(3), sort: Some("price".into()), dir: Some("desc".into()), priced: Some("current".into()), q: Some("chest".into()), grade: Some("Rare".into()), minlevel: Some(5), ..ListAsk::default() };
        let a = asked_from(1301, &ask, None, &[100000001]).unwrap();
        assert!(a.chests && !a.favourites && a.q.is_none() && a.grade.is_none() && a.minlevel.is_none());
        assert_eq!(list_url(&a), "https://a2-tracker.com/api.database.ashx?server=1301&page=1&limit=50&locale=en-US&sort=name&dir=asc&priced=all&ids=516130001,516140001,516150001");
        assert_eq!(list_url(&asked_from(1301, &ListAsk { chests: true, ..ListAsk::default() }, None, &[]).unwrap()), list_url(&a), "the same address however it was asked");
        // Its page on A2-Tracker: the one comparing the chests (and the app opens it).
        assert_eq!(list_link(&a), "https://a2-tracker.com/kina-pricing");
        assert!(crate::market::site_page(&list_link(&a)));
        // Not both lists at once.
        assert_eq!(asked_from(1301, &ListAsk { chests: true, favourites: true, ..ListAsk::default() }, None, &[100000001]).unwrap_err().kind, "invalid");
        // What each chest holds, by its ID (and nothing else holds any).
        assert_eq!(KINA_CHESTS.map(|c| chest_kinah(c.0)), [Some(10_000_000), Some(2_000_000), Some(400_000)]);
        assert_eq!(chest_kinah(100000001), None);

        let fake = Arc::new(Fake::default());
        let r = reader(&fake, quick());
        let asked = r.asked(1301, &ListAsk { chests: true, ..ListAsk::default() }, &[]).unwrap();
        // The window hidden when its turn comes: not asked.
        assert_eq!(r.list(&asked, &|| false).unwrap_err().kind, "hidden");
        assert_eq!(fake.calls(), 0);
        fake.then(Ok(reply(200, CHESTS)));
        let list = r.list(&asked, &yes).unwrap();
        assert_eq!(fake.calls(), 1);
        assert_eq!((list.meta.link.as_str(), list.asked.chests, list.asked.priced), ("https://a2-tracker.com/kina-pricing", true, "all"));
        let rows: Vec<_> = list.items.iter().map(|x| (x.item, x.price, x.chest_kinah, x.market_kind.as_deref(), x.currency.as_deref(), x.pool.is_some())).collect();
        assert_eq!(
            rows,
            [
                (516130001, Some(1000), Some(10_000_000), Some("kina-chests"), None, false),
                (516140001, Some(210), Some(2_000_000), Some("kina-chests"), None, false),
                (516150001, None, Some(400_000), Some("kina-chests"), None, false),
            ]
        );
        assert_eq!(list.pool.as_ref().and_then(|p| p.label.as_deref()), Some("made up"));
        // From memory the second time; and its filter values aren't kept for the whole list's.
        assert!(r.list(&asked, &yes).unwrap().meta.cached);
        assert_eq!(fake.calls(), 1);
        assert!(!lock(&r.inner).facets.contains_key(&1301));
        // Prices off: nothing asked.
        r.set_enabled(false);
        assert_eq!(r.list(&asked, &yes).unwrap_err().kind, "off");
        assert_eq!(fake.calls(), 1);
    }

    // A World Market board as A2-Tracker shapes it (made-up worlds' asks, names and times;
    // unknown fields, nulls and a missing block among them).
    const BOARD: &str = r#"{"ok":true,"game":"AION2","serverId":"1301","serverLabel":"Siel · Europe · Elyos","regionId":"eu","regionName":"Europe","factionId":"1","factionName":"Elyos",
        "worldMarketId":"1300","worldMarketLabel":"World Market · Made up","groupServers":[{"id":"1301","name":"Siel"},{"id":1302,"name":"Madeup"},{"name":"Nowhere"},"1303",{"x":1}],
        "worldMarket":{"opensAt":"2026-01-05","open":true,"salesTax":"0.21","registrationFee":"0.04","feeRate":"0.25","serverFeeRate":0.1,"dailyListingLimit":7,"membershipRequired":true,"scope":"made-up-scope","later":{"a":1}},
        "delayed":true,"delaySeconds":300,"staleAfterSeconds":900,"lastObservedAt":"2026-01-02T12:00:00.000+09:00","asOf":"2026-01-02T03:00:00.1234567+00","total":4,
        "items":[
          {"itemId":100000001,"name":"Testblade","grade":"Legend","gradeRank":5,"category":"Equip","subCategory":"Sword","auctionCategory":"Sword","icon":"/made/up.webp","maxStack":0,
           "yours":{"price":"1000.0000","listings":"3","observedAt":"2026-01-02T12:00:00.000+09:00"},
           "group":{"min":"900","minServer":"1302","median":"1500.5","max":"3000","maxServer":"1303","servers":4,"listings":9},
           "region":{"min":"800","minServer":"1305","median":"1400","max":"5000","maxServer":"1306","servers":6,"listings":20},
           "global":{"min":"700","minServer":"2301","median":"1300","max":"9000","maxServer":"2302","servers":12,"listings":40},
           "world":{"price":"1200","listings":"2","observedAt":"2026-01-02T03:00:00Z"},"aLaterField":[1,2]},
          {"itemId":"100000002","name":"Testpebble","grade":"Common","category":"Misc","subCategory":null,"yours":null,"world":null,
           "group":{"min":"5","minServer":1301,"median":"5","max":"5","maxServer":"1301","servers":1,"listings":1}},
          {"itemId":516150001,"name":"Made-up chest","grade":"Rare","category":"Usable","yours":{"price":"77","listings":"1","observedAt":null},"group":{"min":null,"median":null,"servers":null}},
          {"itemId":"not an id","name":"Broken"}
        ]}"#;

    // The market drops feed as A2-Tracker shapes it (made-up drops; one sent twice, a chest's,
    // one whose link carries its world, one with nulls).
    const DROPS: &str = r#"{"ok":true,"game":"AION2","delayed":true,"delaySeconds":300,"minimumDropPercent":12,"source":"made-up-alerts","asOf":"2026-01-02T03:00:00.0000000+00:00","observationTimesAvailable":false,
        "period":{"days":7,"since":"2025-12-26T03:00:00.0000000+00:00","until":"2026-01-02T03:00:00.0000000+00:00","recordedDrops":4321,"limit":100,"truncated":true,"listedSince":"2025-12-20T00:00:00.000Z","later":1},
        "deals":[
          {"id":"aa01","identityKey":"eu/1/1301","marketKind":"items","itemId":"100000001","name":"Testblade","icon":"/made/up.webp","grade":"Legend","price":"800.0000","previousPrice":"1000.0000","referencePrice":"1000.0000","referenceLabel":"Made-up previous ask","dropBasisPoints":2000,"sentAt":"2026-01-02T03:00:00.000Z","observedAt":null,"fetchedAt":null,"serverId":"1301","serverLabel":"Siel · Europe · Elyos","worldMarket":false,"url":"/item/100000001","currency":"Kinah","status":"available","availabilityAsOf":"2026-01-02T03:00:00.0000000+00:00"},
          {"id":"aa01","itemId":"100000001","name":"Testblade again","price":"1","sentAt":"2026-01-02T02:00:00.000Z"},
          {"id":"aa02","identityKey":"eu/1/1301","marketKind":"kina-chests","itemId":516150001,"name":"Made-up chest","grade":"Rare","price":"60.0000","previousPrice":"80.0000","referencePrice":"75.5000","referenceLabel":"Made-up 9-day average","dropBasisPoints":"2053","sentAt":"2026-01-02T01:00:00.000Z","serverId":"1301","serverLabel":"Siel · Europe · Elyos","worldMarket":true,"url":"/item/516150001?server=1301","currency":null,"status":"unavailable","availabilityAsOf":"2026-01-02T02:00:00.0000000+00:00"},
          {"id":7,"itemId":100000002,"name":"Testpebble","price":null,"previousPrice":null,"referencePrice":null,"referenceLabel":null,"dropBasisPoints":null,"sentAt":null,"serverId":"9999","url":"https://elsewhere.example/item/100000002","status":"unknown","availabilityAsOf":null},
          {"id":null,"itemId":100000003,"name":"No key"},
          {"id":"aa04","itemId":0,"name":"No item"}
        ]}"#;

    #[test]
    fn the_board_and_the_drops_are_asked_at_their_own_addresses() {
        assert_eq!(board_url(2503), "https://a2-tracker.com/api.servercompare.ashx?server=2503");
        assert_eq!(drops_url(None), "https://a2-tracker.com/api.a2market.ashx");
        assert_eq!(drops_url(Some(1301)), "https://a2-tracker.com/api.a2market.ashx?server=1301");
        // Their pages on A2-Tracker, which the app opens.
        assert_eq!((board_link().as_str(), drops_link().as_str()), ("https://a2-tracker.com/world-market", "https://a2-tracker.com/market-deals"));
        assert!(crate::market::site_page(&board_link()) && crate::market::site_page(&drops_link()));
    }

    #[test]
    fn rates_are_read_exactly() {
        for (given, ppm) in [("0.25", Some(250_000)), ("0.13", Some(130_000)), ("0.20", Some(200_000)), ("0", Some(0)), ("1", Some(PPM)), ("1.000", Some(PPM)), ("0.000001", Some(1)), ("0.0000010", Some(1)), ("0.0000001", None), ("1.01", None), ("", None), (".2", None), ("2.", None), ("-0.1", None), ("0.2e1", None), (" 0.2", None), ("1000", None)] {
            assert_eq!(rate_ppm(given), ppm, "{given}");
        }
        // A plain number is read from its own shortest text, never summed as a float.
        let of = |json: &str| rate(&serde_json::from_str(json).unwrap());
        assert_eq!(of("0.25"), Some(Rate { ppm: 250_000, given: "0.25".into() }));
        assert_eq!(of("0.1"), Some(Rate { ppm: 100_000, given: "0.1".into() }));
        assert_eq!(of("0.07"), Some(Rate { ppm: 70_000, given: "0.07".into() }));
        assert_eq!(of("1"), Some(Rate { ppm: PPM, given: "1".into() }));
        for none in ["null", "true", "\"x\"", "-0.5", "2", "{}"] {
            assert_eq!(of(none), None, "{none}");
        }
    }

    #[test]
    fn the_board_is_read_leniently() {
        let Parsed::Board(b) = parsed(BOARD, board_from) else { panic!() };
        assert_eq!((b.world_label.as_deref(), b.region_name.as_deref(), b.faction_name.as_deref()), (Some("Siel · Europe · Elyos"), Some("Europe"), Some("Elyos")));
        assert_eq!((b.pool_id.as_deref(), b.pool_label.as_deref(), b.pool_servers), (Some("1300"), Some("World Market · Made up"), Some(5)));
        // Its worlds: an ID as a string or a number, a name alone, an ID alone; not nothing.
        let worlds: Vec<_> = b.pool_worlds.iter().map(|w| (w.world, w.label.as_deref(), w.name.as_deref())).collect();
        assert_eq!(worlds, [(Some(1301), Some("Siel"), Some("Siel")), (Some(1302), Some("Madeup"), world_name(1302).as_deref()), (None, Some("Nowhere"), None), (Some(1303), None, world_name(1303).as_deref())]);
        // The terms, as given; the fees read exactly, from the answer (a number too).
        let t = b.terms.as_ref().unwrap();
        assert_eq!((t.opens_at.as_deref(), t.opens_ms, t.open, t.daily_listing_limit, t.membership_required, t.scope.as_deref()), (Some("2026-01-05"), None, Some(true), Some(7), Some(true), Some("made-up-scope")));
        assert_eq!(t.fee_rate, Some(Rate { ppm: 250_000, given: "0.25".into() }));
        assert_eq!(t.server_fee_rate, Some(Rate { ppm: 100_000, given: "0.1".into() }));
        assert_eq!((t.sales_tax.as_ref().map(|r| r.ppm), t.registration_fee.as_ref().map(|r| r.ppm)), (Some(210_000), Some(40_000)));
        // Times, an offset of hours alone among them; the stale time and the delay.
        assert_eq!((b.as_of_ms, b.last_observed_ms, b.stale_after_s, b.delay_s, b.total, b.delayed), (Some(JAN_2_3AM + 123), Some(JAN_2_3AM), 900, 300, Some(4), Some(true)));
        // The rows: the one without an ID left out, the rest in order.
        assert_eq!(b.rows.iter().map(|r| r.item).collect::<Vec<_>>(), [100000001, 100000002, 516150001]);
        let blade = &b.rows[0];
        assert_eq!((blade.name.as_str(), blade.grade.as_deref(), blade.grade_rank, blade.category.as_deref(), blade.sub_category.as_deref(), blade.auction_category.as_deref(), blade.max_stack), ("Testblade", Some("Legend"), Some(5), Some("Equip"), Some("Sword"), Some("Sword"), Some(0)));
        assert_eq!(blade.yours, Some(BoardAsk { price: Some(1000), listings: Some(3), observed_ms: Some(JAN_2_3AM) }));
        assert_eq!(blade.world, Some(BoardAsk { price: Some(1200), listings: Some(2), observed_ms: Some(JAN_2_3AM) }));
        // A median between two asks: whole, rounded half up.
        assert_eq!(blade.group, Some(BoardPool { min: Some(900), min_server: Some("1302".into()), median: Some(1501), max: Some(3000), max_server: Some("1303".into()), servers: Some(4), listings: Some(9) }));
        assert_eq!((blade.region.as_ref().and_then(|p| p.median), blade.global.as_ref().and_then(|p| p.median)), (Some(1400), Some(1300)));
        assert_eq!((blade.link.as_str(), blade.market_kind.as_deref()), ("https://a2-tracker.com/item/100000001", None));
        // Null and missing blocks are none, never 0; a world named by a number is its ID.
        let pebble = &b.rows[1];
        assert_eq!((pebble.yours.as_ref(), pebble.world.as_ref(), pebble.region.as_ref(), pebble.global.as_ref(), pebble.sub_category.as_deref()), (None, None, None, None, None));
        assert_eq!(pebble.group.as_ref().and_then(|g| g.min_server.as_deref()), Some("1301"));
        // A Kina chest is in its own market, said or not; its pool with nothing in it is none.
        let chest = &b.rows[2];
        assert_eq!((chest.market_kind.as_deref(), chest.group.as_ref(), chest.yours.as_ref().and_then(|y| y.observed_ms)), (Some("kina-chests"), None, None));
        // Not a board at all; a board with nothing else is one.
        assert!(board_from(&serde_json::json!({ "ok": true })).is_none());
        assert!(board_from(&serde_json::json!({ "items": {} })).is_none());
        let Parsed::Board(bare) = parsed(r#"{"items":[],"worldMarket":null,"groupServers":3}"#, board_from) else { panic!() };
        assert!(bare.rows.is_empty() && bare.terms.is_none() && bare.pool_worlds.is_empty() && bare.pool_servers == Some(3) && bare.stale_after_s == STALE_AFTER_S);
        // Terms with every fee missing or not a rate: none of them, nothing put in their place.
        let t = terms(&serde_json::json!({ "feeRate": null, "serverFeeRate": "12%", "open": "yes" })).unwrap();
        assert_eq!((t.fee_rate, t.server_fee_rate, t.open), (None, None, None));
    }

    #[test]
    fn the_drops_are_read_leniently() {
        let Parsed::Drops(d) = parsed(DROPS, drops_from) else { panic!() };
        // The threshold, the period and the rest as given (never worked out from the rows).
        assert_eq!((d.minimum_drop.as_deref(), d.source.as_deref(), d.observation_times, d.delayed, d.delay_s), (Some("12"), Some("made-up-alerts"), Some(false), Some(true), 300));
        assert_eq!(d.as_of_ms, Some(JAN_2_3AM));
        let p = d.period.as_ref().unwrap();
        assert_eq!((p.days.as_deref(), p.recorded_drops, p.limit, p.truncated), (Some("7"), Some(4321), Some(100), Some(true)));
        assert_eq!((p.since_ms, p.until_ms, p.listed_since_ms), (Some(JAN_2_3AM - 7 * 86_400_000), Some(JAN_2_3AM), Some(JAN_2_3AM - 13 * 86_400_000 - 3 * 3_600_000)));
        // Newest first as sent, each once (the first of a key sent twice), none without a
        // key or an item.
        assert_eq!(d.deals.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["aa01", "aa02", "7"]);
        let blade = &d.deals[0];
        assert_eq!((blade.name.as_str(), blade.price, blade.previous_price, blade.reference_price, blade.reference_label.as_deref(), blade.drop_bp), ("Testblade", Some(800), Some(1000), Some(1000), Some("Made-up previous ask"), Some(2000)));
        assert_eq!((blade.sent_ms, blade.world, blade.world_label.as_deref(), blade.world_name.as_deref(), blade.world_market), (Some(JAN_2_3AM), Some(1301), Some("Siel · Europe · Elyos"), Some("Siel"), Some(false)));
        assert_eq!((blade.status.as_deref(), blade.availability_ms, blade.currency.as_deref(), blade.market_kind.as_deref()), (Some("available"), Some(JAN_2_3AM), Some("Kinah"), Some("items")));
        assert_eq!((blade.link.as_str(), blade.url_same, blade.identity_key.as_deref()), ("https://a2-tracker.com/item/100000001", true, Some("eu/1/1301")));
        // A chest's drop: its own market, no currency (never Kinah); its link with its world
        // is the same page; the reference read as whole (half up).
        let chest = &d.deals[1];
        assert_eq!((chest.market_kind.as_deref(), chest.currency.as_deref(), chest.url_same, chest.world_market, chest.reference_price, chest.drop_bp), (Some("kina-chests"), None, true, Some(true), Some(76), Some(2053)));
        // Nulls are none; a link to another page isn't the item's (the app opens its own).
        let pebble = &d.deals[2];
        assert_eq!((pebble.price, pebble.reference_label.as_deref(), pebble.drop_bp, pebble.sent_ms, pebble.availability_ms, pebble.world_name.as_deref()), (None, None, None, None, None, None));
        assert_eq!((pebble.url_same, pebble.link.as_str(), pebble.world), (false, "https://a2-tracker.com/item/100000002", Some(9999)));
        // Not a feed; a feed with no period.
        assert!(drops_from(&serde_json::json!({ "ok": true })).is_none());
        let Parsed::Drops(bare) = parsed(r#"{"deals":[]}"#, drops_from) else { panic!() };
        assert!(bare.deals.is_empty() && bare.period.is_none() && bare.minimum_drop.is_none());
        // No more than the feed's 100.
        let many = serde_json::json!({ "deals": (0..150).map(|i| serde_json::json!({ "id": i.to_string(), "itemId": 100000001 })).collect::<Vec<_>>() });
        let Parsed::Drops(many) = drops_from(&many).unwrap() else { panic!() };
        assert_eq!(many.deals.len(), DEALS_MOST);
    }

    #[test]
    fn the_board_and_the_drops_keep_the_readers_rules() {
        let dir = scratch("board");
        let fake = Arc::new(Fake::default());
        let mut r = Reader::with(Box::new(Arc::clone(&fake)), quick(), Some(dir.join(HOLD_FILE)));
        // The window hidden when its turn comes: nothing asked.
        assert_eq!(r.board(1301, &|| false).unwrap_err().kind, "hidden");
        assert_eq!(r.drops(None, &|| false).unwrap_err().kind, "hidden");
        assert_eq!(fake.calls(), 0);
        // Each asked once, at its address; the same again comes from memory.
        let b = r.board(1301, &yes).unwrap();
        assert_eq!((b.meta.world, b.meta.cached, b.meta.link.as_str(), b.rows.len(), b.pool_servers), (1301, false, "https://a2-tracker.com/world-market", 3, Some(5)));
        let all = r.drops(None, &yes).unwrap();
        assert_eq!((all.all, all.meta.world, all.meta.link.as_str(), all.deals.len()), (true, 0, "https://a2-tracker.com/market-deals", 3));
        let one = r.drops(Some(1301), &yes).unwrap();
        assert!(!one.all && one.meta.world == 1301);
        assert!(r.board(1301, &yes).unwrap().meta.cached && r.drops(None, &yes).unwrap().meta.cached);
        assert_eq!(fake.urls(), [board_url(1301), drops_url(None), drops_url(Some(1301))]);
        // As the page sees them.
        let json = serde_json::to_value(&b).unwrap();
        for key in ["world", "fetched_ms", "cached", "link", "warning", "terms", "pool_worlds", "rows", "stale_after_s"] {
            assert!(json.get(key).is_some(), "{key}");
        }
        assert_eq!(json["terms"]["fee_rate"]["ppm"], 250_000);
        assert_eq!(json["rows"][1]["yours"], Value::Null);
        // Nothing of A2-Tracker's on disk: the folder holds no file at all.
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        // A hold (a 429) stops them too, without a request; the old copy is shown, marked.
        fake.then(Ok(Reply { status: 429, retry_after: Some("120".into()), ..Reply::default() }));
        assert_eq!(r.board(1302, &yes).unwrap_err().kind, "wait");
        let calls = fake.calls();
        assert_eq!(r.drops(Some(1302), &yes).unwrap_err().kind, "wait");
        assert_eq!(r.board(2503, &yes).unwrap_err().kind, "wait");
        assert_eq!(fake.calls(), calls);
        // (No answer counts as fresh from here on. An answer's time can't be moved back
        // instead: on a PC just started there is no earlier time to move it to.)
        r.limits.fresh = Duration::ZERO;
        assert_eq!(r.board(1301, &yes).unwrap().meta.warning.map(|w| w.kind), Some("wait"));
        assert_eq!(fake.calls(), calls);
        // Off: nothing asked, and what was read forgotten.
        lock(&r.inner).hold = None;
        r.set_enabled(false);
        assert_eq!(r.board(1301, &yes).unwrap_err().kind, "off");
        assert_eq!(r.drops(None, &yes).unwrap_err().kind, "off");
        assert_eq!(fake.calls(), calls);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn the_app_s_own_data_names_the_board_and_the_drops() {
        let Parsed::Board(b) = parsed(BOARD, board_from) else { panic!() };
        let mut rows = b.rows.clone();
        annotate_board(&mut rows, |i| (i == 100000001).then(|| ("Own Blade".to_string(), Some("Unique".to_string()))));
        assert_eq!((rows[0].known, rows[0].app_name.as_deref(), rows[0].grade_class.as_deref()), (true, Some("Own Blade"), Some("Unique")));
        assert_eq!((rows[1].known, rows[1].grade_class.as_deref()), (false, Some("Common")));
        let Parsed::Drops(d) = parsed(DROPS, drops_from) else { panic!() };
        let mut deals = d.deals.clone();
        annotate_deals(&mut deals, |_| None);
        assert_eq!(deals.iter().map(|x| x.grade_class.as_deref()).collect::<Vec<_>>(), [Some("Legendary"), Some("Rare"), None]);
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
