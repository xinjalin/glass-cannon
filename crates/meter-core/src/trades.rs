//! Your own trades at the trade broker: what you listed (where, and the fee it cost), which
//! of your listings sold, the Kina you collected for sales, and what you bought (and what it
//! cost). Worked out on our recording of 2026-10-24 (an hour in town: ten listings, six
//! sales, six collections, two purchases) and checked on two of Season 2: 2026-12-20 (one
//! listing on the server's own market, one on the new World Market, no other trade) and
//! 2026-12-21 (those two sales collected, no other trade); nobody else's notes had these.
//! Other players' listings, searches and prices never come over the game's connection (they
//! ride the game's HTTPS connections, which a traffic reader can't see; searching both
//! markets in the December recording brought no message of a new type and no price in:
//! what the game sends is encrypted, so its side can't be checked).
//!
//! ```text
//! 0xe265  a listing registered: u16 0, u8 36, the listing's ID (36 ASCII characters, a
//!         GUID), 41 bytes (all 0), u16 where it is listed (see market_of)
//! 0xe26e  one of your listings sold (sent when it happens with you in the game; not
//!         later for a sale made while you weren't): u8 36, the listing's ID, u32 item,
//!         u64 count, u16
//! 0xe270  a sale's Kina collected: u16 0, u8 36, an ID (not the listing's), u16 the
//!         market it paid out on (as a listing's)
//! 0xe26d  you bought a listing: u16 0, u8 36, an ID, 12 bytes (all 0), u16
//! ```
//!
//! A listing's last u16 is where it went: 0x30d7 (12503) for the eleven on the server's own
//! market (ten in October, one in December, all on one server, 2503), 70 for the one on the
//! World Market (see [`market_of`]). That 12503 is 10,000 and the server's ID is a guess
//! until another server's is recorded. A collection's last u16 is the same: on 2026-12-21
//! the World Market's sale was collected with 70 and the server market's, 17 s later, with
//! 12503 (each paying that market's share, below); October's six, all on the server's
//! market, end 12503. A sale's and a purchase's last u16 was 12503 in every one (6 sales,
//! 2 purchases, all in October, all on the server's market); with none on the World Market
//! recorded, whether theirs says the market too isn't known, and it isn't read.
//!
//! None of them carries a price. The Kina is in the bag change (`0x561b`, see
//! [`crate::inventory`]) that comes with each, marked by its reason byte (a plain entry's
//! one nonzero byte after the stack):
//!
//! - a listing: one bag change 0 to 104 ms before the `0xe265` removes the stack and takes
//!   the fee, both entries reason 0x1a (12 of 12). The fee came from Kina in October (10 of
//!   10, with no bound Kina carried at any of them, so they don't show which kind the game
//!   spends first) and from bound Kina ([`KINA_BOUND`]) in December (2 of 2, with
//!   tradeable Kina in the bag, untouched; the game's top bar shows tradeable Kina and a
//!   total with bound Kina, and the total fell by the 79 fee). So both are Kina here: a bag
//!   change's Kina is the sum of the two's changes;
//! - a purchase: Kina paid (0x1b) 95 to 98 ms before the `0xe26d`, the item added (0x1d) 50
//!   to 54 ms after it (2 of 2);
//! - a collection: Kina added (0x1c) 46 to 104 ms after each `0xe270`, before the next
//!   `0xe270` of the same burst (8 of 8; December's two were tradeable Kina);
//! - a sale: no bag change (its Kina waits to be collected).
//!
//! A sale names its listing (6 of 6 IDs are an `0xe265`'s, item and count those of the stack
//! the listing took), but a collection doesn't: its ID is no listing's (0 of 8), and four
//! sales were collected in one go, newest first. So a collection's Kina isn't tied to a sale
//! here. And a sale can come with no message at all: December's two listings sold while the
//! game was closed (the game's Settlement screen gave their times), and no `0xe26e` came at
//! the next login or after, up to their collection.
//!
//! Every sold listing's fee in October's recording (6 of 6) is 2 % of a price, rounded
//! down, whose 90 % is exactly one collection's Kina (each fitting one only), rounded down
//! or rounded up alike: each of the six fits either, so how the payout rounds isn't shown;
//! its four unsold listings' fees have no collection. December's fit the same way by
//! their own market's share ([`payout_percent`]): the game's Settlement screens gave the
//! sale price and the settlement amount, 3,990 and 3,591 (exactly 90 %) on the server's
//! market, 7,490 and 5,992 (exactly 80 %) on the World Market, with a "current tax rate" of
//! 10 % and 20 %; both fees were 2 % of the price, rounded down (79 and 149). So a
//! collection's Kina fits a listing when some price gives both its fee and that Kina on the
//! collection's market ([`sale_prices`]). No message says so, and the meter doesn't pair
//! them on it; the market window offers it as a guess.
//!
//! A broker message takes a bag change waiting for it only when exactly one is, within
//! [`PAIR_WAIT_US`]: with none, or more than one, the event comes without what the bag
//! change would have told, never with a guess. Nor when one of its kind went without its
//! own a moment before (it waited too long, or wasn't the only one): the bag change could
//! be that one's, come late.
//!
//! Not in any recording: a listing cancelled or running out, a request refused (the
//! leading u16 is always 0; a message with another value is left unread), a sale or
//! purchase on the World Market, a sale message or a purchase in Season 2 (its status
//! block, `0xe262`, is laid out as October's), a payout that shows how it rounds on either
//! market (October's six fit rounding down or up, December's two were exact), a tax rate
//! other than 10 % and 20 % (the game calls it the current one, so it may change), a broker
//! fee bigger than your
//! bound Kina (other payments in October, reasons 0x48 and 0x4e, 3 of 3, used up the bound
//! Kina and took the rest from Kina in the one bag change, both entries the same reason:
//! the shape the sum reads; whether the broker does the same isn't known), a purchase paid
//! from bound Kina (it would be read the same way; none was carried at October's two), a
//! piece of gear or a timed item bought (its bag change's reason isn't read, see
//! `read_bag`, so such a purchase would come without its item).

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::inventory::{stacks, ItemChange, KINA, KINA_BOUND, OPCODE_INVENTORY_CHANGED, STACK_LEN};

/// A listing registered.
pub const OPCODE_LISTED: u16 = 0xe265;
/// You bought a listing.
pub const OPCODE_BOUGHT: u16 = 0xe26d;
/// One of your listings sold.
pub const OPCODE_SOLD: u16 = 0xe26e;
/// A sale's Kina collected.
pub const OPCODE_COLLECTED: u16 = 0xe270;
/// The broker's status block, at login and with broker use: see [`parse_status`].
pub const OPCODE_STATUS: u16 = 0xe262;

/// A bag change's reason byte: a listing (the stack and the fee).
pub const REASON_LISTED: u8 = 0x1a;
/// Kina paid for a purchase.
pub const REASON_PAID: u8 = 0x1b;
/// A sale's Kina collected.
pub const REASON_PROCEEDS: u8 = 0x1c;
/// A bought item added.
pub const REASON_BOUGHT: u8 = 0x1d;

/// A listing's or a collection's place (its `0xe265`'s or `0xe270`'s last u16) on the World
/// Market: one listing and one collection seen.
pub const PLACE_WORLD_MARKET: u16 = 70;
/// A place on a server's own market is this and the server's ID: a guess from one server
/// (12503 for 2503, eleven listings and seven collections) until another server's is
/// recorded.
pub const PLACE_SERVER_FROM: u16 = 10_000;

/// How far apart (capture time) a broker message and its bag change may be. The
/// recording's were 0 to 104 ms apart.
pub const PAIR_WAIT_US: u64 = 1_000_000;
/// Events kept until taken (the app takes them every second).
const EVENTS_KEPT: usize = 256;
/// Bag changes kept waiting for their broker message.
const BAGS_KEPT: usize = 16;
/// A listing's ID: a GUID as text.
const ID_LEN: usize = 36;

/// Whether the meter hands a message to the [`TradeTracker`]: bag changes and the broker's
/// four trade messages.
pub fn wanted(opcode: u16) -> bool {
    matches!(opcode, OPCODE_INVENTORY_CHANGED | OPCODE_LISTED | OPCODE_BOUGHT | OPCODE_SOLD | OPCODE_COLLECTED)
}

/// What happened at the broker.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TradeKind {
    /// You listed something: `item` × `count` taken from your bag, `kina` the fee.
    Listed,
    /// One of your listings sold: `item` × `count` as the game says; never a price.
    Sold,
    /// You collected a sale's Kina: `kina` what came in (what the broker paid out: the
    /// price less the market's tax, 10 % on a server's own market and 20 % on the World
    /// Market by the sales seen so far, an inference: see [`payout_percent`]). Its `id` is
    /// not a listing's; its `place` is the market's.
    Collected,
    /// You bought a listing: `kina` what you paid, `item` × `count` what came in.
    Bought,
}

/// One of your trades, as the game's messages prove it. A field is None when the message
/// doesn't carry it and its bag change wasn't seen, or couldn't be told apart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeEvent {
    pub kind: TradeKind,
    /// When the broker's message came (capture time, µs since 1970; the messages carry no
    /// time of their own).
    pub at_us: u64,
    /// The ID the message carries: the listing's for `Listed` and `Sold` (a sale's is its
    /// listing's), the purchase's for `Bought`, the collection's own for `Collected`.
    pub id: String,
    /// The game's item ID.
    pub item: Option<u32>,
    pub count: Option<u64>,
    /// Kina, always positive: the fee (`Listed`), what came in (`Collected`), what you paid
    /// (`Bought`); None for `Sold`.
    pub kina: Option<u64>,
    /// Who you were (your character's name) when it came, if the meter knew.
    pub owner: Option<String>,
    /// A listing: where it went; a collection: the market it paid out on. The `0xe265`'s or
    /// `0xe270`'s last u16 as sent (see [`market_of`]). None for a sale or a purchase (theirs
    /// isn't read), and in what was stored before it was read (a listing's by v0.61.0 and
    /// before, a collection's by v0.61.1 and before).
    #[serde(default)]
    pub place: Option<u16>,
}

/// Where a listing went, by its place (see [`market_of`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Market {
    /// A server's own market: the server's game ID.
    Server { id: u16 },
    /// The World Market.
    World,
}

/// Where a listing went (or a collection paid out), by its `0xe265`'s (`0xe270`'s) last
/// u16: 12503 is server 2503's own market (11 listings and 7 collections so far, all on that
/// one server), and any 10,000 and a four-digit server ID is read as that server's (a guess
/// until another server's is recorded); 70 the World Market (1 listing, 1 collection); any
/// other value isn't known (None).
pub fn market_of(place: u16) -> Option<Market> {
    match place {
        PLACE_WORLD_MARKET => Some(Market::World),
        11_000..=19_999 => Some(Market::Server { id: place - PLACE_SERVER_FROM }),
        _ => None,
    }
}

/// `u8 36` and a listing ID in the GUID's shape (8-4-4-4-12 hex digits) at `at`.
fn id_at(p: &[u8], at: usize) -> Option<String> {
    if usize::from(*p.get(at)?) != ID_LEN {
        return None;
    }
    let s = p.get(at + 1..at + 1 + ID_LEN)?;
    let shaped = s
        .iter()
        .enumerate()
        .all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() });
    shaped.then(|| String::from_utf8_lossy(s).into_owned())
}

/// A reply of `len` bytes that starts `u16 0` and then the ID.
fn reply_id(p: &[u8], len: usize) -> Option<String> {
    if p.len() != len || p[..2] != [0, 0] {
        return None;
    }
    id_at(p, 2)
}

/// A listing registered (`0xe265`): its ID and its place (the last u16: see [`market_of`]).
pub fn parse_listed(p: &[u8]) -> Option<(String, u16)> {
    let id = reply_id(p, 3 + ID_LEN + 41 + 2)?;
    Some((id, u16::from_le_bytes(p[p.len() - 2..].try_into().ok()?)))
}

/// A purchase (`0xe26d`): its ID.
pub fn parse_bought(p: &[u8]) -> Option<String> {
    reply_id(p, 3 + ID_LEN + 12 + 2)
}

/// A collection (`0xe270`): its ID and its place (the last u16, as a listing's: see
/// [`market_of`]).
pub fn parse_collected(p: &[u8]) -> Option<(String, u16)> {
    let id = reply_id(p, 3 + ID_LEN + 2)?;
    Some((id, u16::from_le_bytes(p[p.len() - 2..].try_into().ok()?)))
}

/// A sale (`0xe26e`): the listing's ID, the item and how many.
pub fn parse_sold(p: &[u8]) -> Option<(String, u32, u64)> {
    if p.len() != 1 + ID_LEN + 4 + 8 + 2 {
        return None;
    }
    let id = id_at(p, 0)?;
    let at = 1 + ID_LEN;
    let item = u32::from_le_bytes(p[at..at + 4].try_into().ok()?);
    let count = u64::from_le_bytes(p[at + 4..at + 12].try_into().ok()?);
    ((100_000_000..1_000_000_000).contains(&item) && count > 0).then_some((id, item, count))
}

/// One entry of the broker's status block.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct StatusEntry {
    /// Two bytes, always equal (2, 3, 4, 5).
    pub ids: (u8, u8),
    /// 0 in every message recorded, listings and sales or not.
    pub value: i64,
    /// 500,000,000 for the first entry, -1 for the others: a limit, by the look of it.
    pub limit: i64,
    /// ms since 1970: one time per game connection (about when it began), the same in all
    /// four, except that entry 3's stayed at the time it had when you first bought, and
    /// entry 4's at the time it had when you first listed, while the others moved on
    /// (2026-10-24). Unexplained: read nothing from it.
    pub at_ms: i64,
}

/// The broker's status block (`0xe262`), as far as its bytes go. Its four values were 0
/// throughout, but two entries' times follow your trades (see [`StatusEntry::at_ms`]); what
/// that means isn't known, and nothing reads it but packet-lab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BrokerStatus {
    /// The first byte: 7 (3 once).
    pub head: u8,
    pub entries: Vec<StatusEntry>,
    /// ms since 1970: a day or more before the entries' time.
    pub at_ms: i64,
    /// The last u32: 5 (4 with head 3).
    pub tail: u32,
}

/// The status block: u8, u8 n, n × (u8, u8, i64, i64, i64), i64, u32, read to its last
/// byte (all 89 in our recordings are 118 bytes, n = 4).
pub fn parse_status(p: &[u8]) -> Option<BrokerStatus> {
    let i64_at = |at: usize| p.get(at..at + 8).map(|b| i64::from_le_bytes(b.try_into().unwrap()));
    let (&head, &n) = (p.first()?, p.get(1)?);
    let n = usize::from(n);
    if p.len() != 2 + n * 26 + 12 {
        return None;
    }
    let entries = (0..n)
        .map(|k| {
            let at = 2 + k * 26;
            Some(StatusEntry { ids: (p[at], p[at + 1]), value: i64_at(at + 2)?, limit: i64_at(at + 10)?, at_ms: i64_at(at + 18)? })
        })
        .collect::<Option<Vec<_>>>()?;
    let end = 2 + n * 26;
    Some(BrokerStatus { head, entries, at_ms: i64_at(end)?, tail: u32::from_le_bytes(p[end + 8..end + 12].try_into().ok()?) })
}

/// The price a listing's fee points to, if the fee is 2 % of it rounded down: the lowest
/// and the highest whole price that give it. An inference (see the module's notes): no
/// message carries a price. Both markets' fees seen so far (2 of 2 in Season 2) fit it.
pub fn price_from_fee(fee: u64) -> (u64, u64) {
    (fee.saturating_mul(50), fee.saturating_mul(50).saturating_add(49))
}

/// The share of a sale's price, in percent, that a market pays out when you collect it:
/// 90 on a server's own market (October's six fit it; December's one is exact), 80 on the
/// World Market (December's one, exact). The game's market screen gave the tax as 10 % and
/// 20 % on 2026-12-20, and its Settlement screens as the "current tax rate", the same, on
/// 2026-12-21: it may change. An inference from those eight sales (seven on the server's
/// market, one on the World Market), not a message's word.
pub fn payout_percent(market: Market) -> u64 {
    match market {
        Market::Server { .. } => 90,
        Market::World => 80,
    }
}

/// What a sale at `price` pays out on `market` ([`payout_percent`]): rounded down and
/// rounded up (the same when the share is whole). How the game rounds isn't shown on either
/// market: October's six fit either, and December's two were exact.
pub fn payout(price: u64, market: Market) -> (u64, u64) {
    let share = u128::from(price) * u128::from(payout_percent(market));
    ((share / 100) as u64, share.div_ceil(100) as u64)
}

/// The whole prices that give both a listing's fee (2 %, rounded down) and a collection's
/// Kina on that market ([`payout`]), rounded down or rounded up (so rounded to the nearest
/// too: how the game rounds isn't known): the lowest and the highest (the payout never falls
/// as the price rises, and the two roundings' prices meet, so every price between gives them
/// too); None when no price does. A lead, not the game's word: see the module's notes.
pub fn sale_prices(fee: u64, proceeds: u64, market: Market) -> Option<(u64, u64)> {
    let (lo, hi) = price_from_fee(fee);
    let (n, k) = (u128::from(proceeds), u128::from(payout_percent(market)));
    // The prices whose payout is `proceeds`: rounded up, from (100n - 99) / k rounded up;
    // rounded down, to (100n + 99) / k rounded down.
    let from = (100 * n).saturating_sub(99).div_ceil(k);
    let to = (100 * n + 99) / k;
    let (lo, hi) = (from.max(u128::from(lo)), to.min(u128::from(hi)));
    // When lo <= hi, both lie within the fee's prices, so in a u64.
    (lo <= hi).then_some((lo as u64, hi as u64))
}

/// Whether a collection's Kina could be a listing's on that market: some price gives both
/// ([`sale_prices`]). Every pair in our recordings fits (eight: seven on the server's
/// market, one on the World Market), and each fee fits one collection only; it is a lead,
/// not the game's word.
pub fn proceeds_fit(fee: u64, proceeds: u64, market: Market) -> bool {
    sale_prices(fee, proceeds, market).is_some()
}

/// What a bag change did, as far as the broker needs it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Bag {
    at_us: u64,
    reason: u8,
    /// Kina gained (above 0) or spent, Kina and bound Kina together; None when the message
    /// has neither, or the count before of one it has wasn't known.
    kina: Option<i64>,
    /// The one item other than Kina (of either kind) in it (None when none, or more than one).
    item: Option<u32>,
    /// That item's change, when its count before was known.
    delta: Option<i64>,
}

/// Kina of either kind: a fee has come from each (see the module's notes).
fn is_kina(item: u32) -> bool {
    item == KINA || item == KINA_BOUND
}

/// A bag change's reason and what it did to Kina and the one other item. `changes` is what
/// the inventory made of it. None when it isn't read, or its entries' reasons differ.
fn read_bag(at_us: u64, p: &[u8], changes: &[ItemChange]) -> Option<Bag> {
    let found = stacks(p, 1);
    if found.is_empty() || p.first().map(|n| usize::from(*n)) != Some(found.len()) {
        return None;
    }
    let (mut reason, mut kinas, mut items) = (None, Vec::new(), Vec::new());
    for (k, s) in found.iter().enumerate() {
        // An entry ends where the next one's two bytes before its stack begin.
        let end = found.get(k + 1).map_or(p.len(), |next| next.at.saturating_sub(2));
        let tail = p.get(s.at + STACK_LEN..end).unwrap_or(&[]);
        // A plain entry's tail (12 to 14 bytes) is zeros but for its reason. Only a tail
        // with one nonzero byte is read: a timed item's tail is as short but holds its end
        // time before the reason, gear's (its stats) is longer, and neither is read; and a
        // lone byte can be a flag, not a reason (seen in long lists, never 0x1a to 0x1d).
        if tail.len() <= 16 {
            let mut set = tail.iter().filter(|b| **b != 0);
            if let (Some(&r), None) = (set.next(), set.next()) {
                if reason.is_some_and(|x| x != r) {
                    return None;
                }
                reason = Some(r);
            }
        }
        let list = if is_kina(s.item) { &mut kinas } else { &mut items };
        if !list.contains(&s.item) {
            list.push(s.item);
        }
    }
    let item = (items.len() == 1).then(|| items[0]);
    let change = |item: u32| changes.iter().find(|c| c.item == item).map(|c| c.delta);
    Some(Bag {
        at_us,
        reason: reason?,
        // Each kind of Kina in it, its change known; none when one's isn't.
        kina: if kinas.is_empty() { None } else { kinas.iter().map(|k| change(*k)).sum() },
        item,
        delta: item.and_then(change),
    })
}

/// What a trade message waits for after it.
#[derive(Debug, Clone, Copy)]
enum Waiting {
    /// A collection's Kina.
    Kina,
    /// A purchase's item.
    Item,
}

impl Waiting {
    /// The reason of the bag change it waits for.
    fn reason(self) -> u8 {
        match self {
            Waiting::Kina => REASON_PROCEEDS,
            Waiting::Item => REASON_BOUGHT,
        }
    }
}

/// Puts each trade message together with its bag change; see the module's notes.
#[derive(Debug, Default)]
pub struct TradeTracker {
    /// Bag changes of a listing or a payment, waiting for their broker message.
    bags: VecDeque<Bag>,
    /// Collections waiting for their Kina.
    collecting: Vec<TradeEvent>,
    /// Purchases waiting for their item.
    buying: Vec<TradeEvent>,
    ready: VecDeque<TradeEvent>,
    /// Per reason (0x1a to 0x1d), when a bag change or a broker message of it last went
    /// without its partner (it waited too long, or wasn't the only one): that partner may
    /// still come, late, so until [`PAIR_WAIT_US`] after, nothing of that reason is paired.
    lapsed_us: [Option<u64>; 4],
}

impl TradeTracker {
    /// Takes one message. `bag` is what the inventory made of it when it is a `0x561b`
    /// ([`crate::inventory::Inventory`], fed first); `me` is who the meter knows you as.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, p: &[u8], bag: &[ItemChange], me: Option<&str>) {
        self.expire(ts_us);
        let event = |kind, id| TradeEvent { kind, at_us: ts_us, id, item: None, count: None, kina: None, owner: me.map(str::to_string), place: None };
        let spent = |k: Option<i64>| k.filter(|k| *k < 0).map(i64::unsigned_abs);
        let gained = |k: Option<i64>| k.filter(|k| *k > 0).map(i64::unsigned_abs);
        match opcode {
            OPCODE_INVENTORY_CHANGED => {
                let Some(b) = read_bag(ts_us, p, bag) else { return };
                match b.reason {
                    REASON_LISTED | REASON_PAID => {
                        self.bags.push_back(b);
                        if self.bags.len() > BAGS_KEPT {
                            if let Some(old) = self.bags.pop_front() {
                                self.lapse(old.reason, ts_us);
                            }
                        }
                    }
                    REASON_PROCEEDS => {
                        if let Some(mut e) = self.only(Waiting::Kina, ts_us) {
                            e.kina = gained(b.kina);
                            self.push(e);
                        }
                    }
                    REASON_BOUGHT => {
                        if let Some(mut e) = self.only(Waiting::Item, ts_us) {
                            (e.item, e.count) = (b.item, gained(b.delta));
                            self.push(e);
                        }
                    }
                    _ => {}
                }
            }
            OPCODE_LISTED => {
                let Some((id, place)) = parse_listed(p) else { return };
                let mut e = event(TradeKind::Listed, id);
                e.place = Some(place);
                if let Some(b) = self.claim(REASON_LISTED, ts_us) {
                    (e.item, e.count, e.kina) = (b.item, spent(b.delta), spent(b.kina));
                }
                self.push(e);
            }
            OPCODE_BOUGHT => {
                let Some(id) = parse_bought(p) else { return };
                let mut e = event(TradeKind::Bought, id);
                if let Some(b) = self.claim(REASON_PAID, ts_us) {
                    e.kina = spent(b.kina);
                }
                self.buying.push(e);
            }
            OPCODE_SOLD => {
                let Some((id, item, count)) = parse_sold(p) else { return };
                let mut e = event(TradeKind::Sold, id);
                (e.item, e.count) = (Some(item), Some(count));
                self.push(e);
            }
            OPCODE_COLLECTED => {
                let Some((id, place)) = parse_collected(p) else { return };
                let mut e = event(TradeKind::Collected, id);
                e.place = Some(place);
                self.collecting.push(e);
            }
            _ => {}
        }
    }

    /// Something of this reason went without its partner (see `lapsed_us`) at `at_us`.
    fn lapse(&mut self, reason: u8, at_us: u64) {
        if let Some(slot) = self.lapsed_us.get_mut(usize::from(reason.wrapping_sub(REASON_LISTED))) {
            *slot = Some(slot.map_or(at_us, |x| x.max(at_us)));
        }
    }

    /// Whether something of this reason went without its partner within [`PAIR_WAIT_US`]
    /// before `now_us` (or is taken to have, after a flush): what comes now could be its.
    fn in_doubt(&self, reason: u8, now_us: u64) -> bool {
        let at = self.lapsed_us.get(usize::from(reason.wrapping_sub(REASON_LISTED))).copied().flatten();
        at.is_some_and(|at| now_us.saturating_sub(at) <= PAIR_WAIT_US)
    }

    /// The bag change of this reason waiting, if it is the only one and none of its reason
    /// went unpaired a moment before; all of them go either way.
    fn claim(&mut self, reason: u8, now_us: u64) -> Option<Bag> {
        let mut found = (0, None);
        self.bags.retain(|b| {
            if b.reason != reason {
                return true;
            }
            found = (found.0 + 1, Some(*b));
            false
        });
        if found.0 == 1 && !self.in_doubt(reason, now_us) {
            return found.1;
        }
        if found.0 > 0 {
            // Dropped unpaired: their own messages may still come.
            self.lapse(reason, now_us);
        }
        None
    }

    fn waiting(&mut self, w: Waiting) -> &mut Vec<TradeEvent> {
        match w {
            Waiting::Kina => &mut self.collecting,
            Waiting::Item => &mut self.buying,
        }
    }

    /// The one event waiting; with more than one, or one of its kind gone without its bag
    /// change a moment before (whose this one could be, late), which is whose can't be
    /// told, so they all go as they are.
    fn only(&mut self, w: Waiting, now_us: u64) -> Option<TradeEvent> {
        let mut waiting = std::mem::take(self.waiting(w));
        if waiting.len() == 1 && !self.in_doubt(w.reason(), now_us) {
            return waiting.pop();
        }
        if !waiting.is_empty() {
            // Gone unpaired: their own bag changes may still come.
            self.lapse(w.reason(), now_us);
        }
        for e in waiting {
            self.push(e);
        }
        None
    }

    /// Lets go of what waited too long: bag changes are dropped, events go without them,
    /// and either's partner, should it come late, is paired with nothing (`lapsed_us`).
    fn expire(&mut self, now_us: u64) {
        let old = |at_us: u64| now_us.saturating_sub(at_us) > PAIR_WAIT_US;
        let mut lapsed = Vec::new();
        self.bags.retain(|b| {
            if old(b.at_us) {
                lapsed.push((b.reason, b.at_us));
                return false;
            }
            true
        });
        for w in [Waiting::Kina, Waiting::Item] {
            if self.waiting(w).iter().any(|e| old(e.at_us)) {
                let (due, keep): (Vec<_>, Vec<_>) = std::mem::take(self.waiting(w)).into_iter().partition(|e| old(e.at_us));
                *self.waiting(w) = keep;
                for e in due {
                    lapsed.push((w.reason(), e.at_us));
                    self.push(e);
                }
            }
        }
        // When each stopped waiting, in capture time (not `now_us`, which a flush sets to
        // the end of time).
        for (reason, at_us) in lapsed {
            self.lapse(reason, at_us.saturating_add(PAIR_WAIT_US));
        }
    }

    fn push(&mut self, e: TradeEvent) {
        self.ready.push_back(e);
        if self.ready.len() > EVENTS_KEPT {
            self.ready.pop_front();
        }
    }

    /// The trades complete (or done waiting) by `now_us`, oldest first.
    pub fn take(&mut self, now_us: u64) -> Vec<TradeEvent> {
        self.expire(now_us);
        let mut out: Vec<TradeEvent> = self.ready.drain(..).collect();
        out.sort_by_key(|e| e.at_us);
        out
    }

    /// Everything, the trades still waiting for a bag change without it (at the end of a
    /// recording, or as the app closes).
    pub fn flush(&mut self) -> Vec<TradeEvent> {
        self.take(u64::MAX)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inventory::{Inventory, OPCODE_INVENTORY};

    const MS: u64 = 1_000;
    const T0: u64 = 1_792_775_551_477_851;

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
    }

    /// The inventory and the tracker, fed as the meter feeds them.
    #[derive(Default)]
    struct Rig {
        inv: Inventory,
        trades: TradeTracker,
    }

    impl Rig {
        fn feed(&mut self, ts_us: u64, opcode: u16, p: &[u8]) {
            self.inv.feed(opcode, p);
            if wanted(opcode) {
                self.trades.feed(ts_us, opcode, p, self.inv.last_changes(), Some("Testtemplar"));
            }
        }

        /// What you carry at login (`0x5611`): these stacks.
        fn login(&mut self, stacks: &[(u64, u32, u64)]) {
            let mut p = vec![0x10, 0x02, stacks.len() as u8, 0x00, 0x00];
            for &(id, item, count) in stacks {
                p.extend(stack(id, item, count));
                p.extend([0; 12]);
            }
            self.feed(0, OPCODE_INVENTORY, &p);
        }
    }

    fn stack(id: u64, item: u32, count: u64) -> Vec<u8> {
        let mut s = Vec::new();
        s.extend(id.to_le_bytes());
        s.extend(item.to_le_bytes());
        s.extend(count.to_le_bytes());
        s.extend([1, 0x1d, 0, 0, 0]);
        s
    }

    /// A bag change of plain entries (what, stack ID, item, count), each with this reason.
    fn bag(reason: u8, entries: &[(u8, u64, u32, u64)]) -> Vec<u8> {
        let mut p = vec![entries.len() as u8];
        for &(what, id, item, count) in entries {
            p.extend([what, 0]);
            p.extend(stack(id, item, count));
            p.extend([0; 10]);
            p.extend([reason, 0]);
        }
        p
    }

    fn reply(id: &str, zeros: usize) -> Vec<u8> {
        let mut p = vec![0, 0, 36];
        p.extend(id.as_bytes());
        p.extend(vec![0; zeros]);
        p.extend(0x30d7u16.to_le_bytes());
        p
    }

    fn listed(id: &str) -> Vec<u8> {
        reply(id, 41)
    }

    /// A listing whose last u16 (its place) is this.
    fn listed_at(id: &str, place: u16) -> Vec<u8> {
        let mut p = listed(id);
        let n = p.len();
        p[n - 2..].copy_from_slice(&place.to_le_bytes());
        p
    }

    fn bought(id: &str) -> Vec<u8> {
        reply(id, 12)
    }

    fn collected(id: &str) -> Vec<u8> {
        reply(id, 0)
    }

    /// A collection whose last u16 (its market's place) is this.
    fn collected_at(id: &str, place: u16) -> Vec<u8> {
        let mut p = collected(id);
        let n = p.len();
        p[n - 2..].copy_from_slice(&place.to_le_bytes());
        p
    }

    fn sold(id: &str, item: u32, count: u64) -> Vec<u8> {
        let mut p = vec![36];
        p.extend(id.as_bytes());
        p.extend(item.to_le_bytes());
        p.extend(count.to_le_bytes());
        p.extend(0x30d7u16.to_le_bytes());
        p
    }

    /// A made-up listing ID.
    fn id(n: u32) -> String {
        format!("{n:08X}-0000-4000-8000-{n:012X}")
    }

    const KINA_STACK: u64 = 0x0000_3200_0000_0001;
    const ODYLE: u32 = 610_610_013;
    const ODYLE_STACK: u64 = 0x0000_3200_0000_0002;
    const BLOOD: u32 = 610_620_013;
    const BLOOD_STACK: u64 = 0x0000_3200_0000_0003;

    fn rig() -> Rig {
        let mut r = Rig::default();
        r.login(&[(KINA_STACK, KINA, 1_000_000), (ODYLE_STACK, ODYLE, 178), (BLOOD_STACK, BLOOD, 115)]);
        r
    }

    fn list_bag(stack_id: u64, item: u32, kina_after: u64) -> Vec<u8> {
        bag(REASON_LISTED, &[(2, stack_id, item, 0), (1, KINA_STACK, KINA, kina_after)])
    }

    // Recorded on 2026-10-24 (no names in them): a listing of 2 × 610511014 for a 14,799
    // Kina fee, the bag change 48 ms before its `0xe265`; its sale; a purchase of one
    // Superior Soulstone (513560004) for 720,000; a collection of 1,979,988.
    const LIST_BAG: &str = "0202007966020000b30100a6a863240000000000000000011d00000000000000000000000000001a0001000817100000b801003f3370372ab51200000000000100000000000000000000000000001a00";
    const LISTED: &str = "00002432423539463742322d374335422d343732382d393931392d4335394241384641463535300000000000000000000000000000000000000000000000000000000000000000000000000000000000d730";
    const SOLD: &str = "2432423539463742322d374335422d343732382d393931392d433539424138464146353530a6a863240200000000000000d730";
    const PAY_BAG: &str = "01010041fa0800001901003f337037a78a170000000000010000000000000000000000000000001b00";
    const BOUGHT: &str = "00002435333144424546452d384143412d343144442d424634462d413930413337313331393731000000000000000000000000d730";
    const BOUGHT_BAG: &str = "010000182d120000fc0000c44d9c1e01000000000000000140000000000000000000000000001d0000";
    const COLLECTED: &str = "00002434314646373736422d364446452d343745422d393437442d463945384430413839353246d730";
    const PROCEEDS_BAG: &str = "0101000817100000b801003f3370370f6e2b00000000000100000000000000000000000000001c0000";

    #[test]
    fn a_recorded_listing_and_its_sale() {
        let mut r = Rig::default();
        // The listed stack and Kina, as the game last sent them.
        r.login(&[(0x0001_b300_0002_6679, 610_511_014, 2), (0x0001_b800_0010_1708, KINA, 1_226_026 + 14_799)]);
        r.feed(T0 - 48 * MS, OPCODE_INVENTORY_CHANGED, &hex(LIST_BAG));
        assert!(r.trades.take(T0).is_empty(), "the bag change waits for its listing");
        r.feed(T0, OPCODE_LISTED, &hex(LISTED));
        let id = "2B59F7B2-7C5B-4728-9919-C59BA8FAF550".to_string();
        let got = r.trades.take(T0);
        assert_eq!(
            got,
            [TradeEvent {
                kind: TradeKind::Listed,
                at_us: T0,
                id: id.clone(),
                item: Some(610_511_014),
                count: Some(2),
                kina: Some(14_799),
                owner: Some("Testtemplar".into()),
                place: Some(12_503),
            }]
        );
        // Sold 22 minutes later: the listing's ID, item and count, no price.
        let at = T0 + 1_335_793_660;
        r.feed(at, OPCODE_SOLD, &hex(SOLD));
        let got = r.trades.take(at);
        assert_eq!((got.len(), got[0].kind, &got[0].id), (1, TradeKind::Sold, &id));
        assert_eq!((got[0].item, got[0].count, got[0].kina), (Some(610_511_014), Some(2), None));
    }

    #[test]
    fn a_recorded_purchase_pays_first_and_gets_the_item_after() {
        let mut r = Rig::default();
        r.login(&[(0x0001_1900_0008_fa41, KINA, 1_542_823 + 720_000)]);
        r.feed(T0 - 95 * MS, OPCODE_INVENTORY_CHANGED, &hex(PAY_BAG));
        r.feed(T0, OPCODE_BOUGHT, &hex(BOUGHT));
        assert!(r.trades.take(T0 + 10 * MS).is_empty(), "waits for its item");
        r.feed(T0 + 50 * MS, OPCODE_INVENTORY_CHANGED, &hex(BOUGHT_BAG));
        let got = r.trades.take(T0 + 50 * MS);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].kind, got[0].id.as_str(), got[0].at_us), (TradeKind::Bought, "531DBEFE-8ACA-41DD-BF4F-A90A37131971", T0));
        assert_eq!((got[0].kina, got[0].item, got[0].count), (Some(720_000), Some(513_560_004), Some(1)));
    }

    #[test]
    fn a_recorded_collection_gets_the_kina_after_it() {
        let mut r = Rig::default();
        r.login(&[(0x0001_b800_0010_1708, KINA, 866_235)]);
        r.feed(T0, OPCODE_COLLECTED, &hex(COLLECTED));
        r.feed(T0 + 51 * MS, OPCODE_INVENTORY_CHANGED, &hex(PROCEEDS_BAG));
        let got = r.trades.take(T0 + 51 * MS);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].kind, got[0].id.as_str()), (TradeKind::Collected, "41FF776B-6DFE-47EB-947D-F9E8D0A8952F"));
        assert_eq!((got[0].kina, got[0].item, got[0].count), (Some(1_979_988), None, None));
        // Its last u16: the server's own market, as every October collection's.
        assert_eq!((got[0].place, got[0].place.and_then(market_of)), (Some(12_503), Some(Market::Server { id: 2503 })));
    }

    #[test]
    fn a_collection_on_each_market_says_which() {
        // In the shape recorded on 2026-12-21 (the balances and IDs made up): the World
        // Market's sale collected (last u16 70), then the server market's (12503) 17 s later,
        // each followed by its Kina about 50 ms after.
        let mut r = season2(1_000_000, 500_000);
        r.feed(T0, OPCODE_COLLECTED, &collected_at(&id(1), PLACE_WORLD_MARKET));
        r.feed(T0 + 48 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_005_992)]));
        r.feed(T0 + 17_000 * MS, OPCODE_COLLECTED, &collected_at(&id(2), 12_503));
        r.feed(T0 + 17_050 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_009_583)]));
        let got = r.trades.flush();
        let read: Vec<_> = got.iter().map(|e| (e.kind, e.id.clone(), e.kina, e.place.and_then(market_of))).collect();
        assert_eq!(
            read,
            [
                (TradeKind::Collected, id(1), Some(5_992), Some(Market::World)),
                (TradeKind::Collected, id(2), Some(3_591), Some(Market::Server { id: 2503 })),
            ]
        );
        assert_eq!(parse_collected(&collected_at(&id(3), 70)), Some((id(3), 70)));
    }

    #[test]
    fn what_each_market_pays_out_and_the_price_it_points_to() {
        let (server, world) = (Market::Server { id: 2503 }, Market::World);
        // The game's Settlement screens of 2026-12-21: 3,990 paid 3,591 on the server's
        // market, 7,490 paid 5,992 on the World Market.
        assert_eq!((payout(3_990, server), payout(7_490, world)), ((3_591, 3_591), (5_992, 5_992)));
        // Worked back from the fees (79, 149) and the Kina, on its own market only: each true
        // price, the one above it (rounding down would lose it) and the one below (rounding
        // up would): how the game rounds isn't shown.
        assert_eq!(sale_prices(79, 3_591, server), Some((3_989, 3_991)));
        assert_eq!(sale_prices(149, 5_992, world), Some((7_489, 7_491)));
        assert_eq!((sale_prices(79, 3_591, world), sale_prices(149, 5_992, server)), (None, None));
        assert!(proceeds_fit(79, 3_591, server) && !proceeds_fit(79, 3_591, world));
        // October's 4,200,000 listing: fee 84,000, Kina 3,780,000 (4,199,999 would be a fee
        // of 83,999).
        assert_eq!(sale_prices(84_000, 3_780_000, server), Some((4_200_000, 4_200_001)));
        // October's 739,998 one (fee 14,799, Kina 665,998): 739,997 if it rounded up.
        assert_eq!(sale_prices(14_799, 665_998, server), Some((739_997, 739_998)));
        // 9 pays 8.1 at 90 %, 7.2 at 80 %.
        assert_eq!((payout(9, server), payout(9, world)), ((8, 9), (7, 8)));
        assert_eq!(payout(u64::MAX, server), (u64::MAX / 10 * 9 + 4, u64::MAX / 10 * 9 + 5));
        // Every price between the lowest and the highest gives both, rounded down or up; and
        // a price that gives them rounded to the nearest is among them.
        for (fee, kina, m) in [(79, 3_591, server), (149, 5_992, world), (4_324, 194_580, server), (14_799, 665_998, server), (149, 5_995, world), (79, 3_595, server)] {
            let (lo, hi) = sale_prices(fee, kina, m).unwrap();
            for p in lo - 3..=hi + 3 {
                let (down, up) = payout(p, m);
                let gives = p / 50 == fee && (down == kina || up == kina);
                assert_eq!(gives, (lo..=hi).contains(&p), "{fee} {kina} {p}");
                let nearest = (u128::from(p) * u128::from(payout_percent(m)) + 50) / 100;
                if p / 50 == fee && nearest == u128::from(kina) {
                    assert!((lo..=hi).contains(&p), "nearest {fee} {kina} {p}");
                }
            }
        }
    }

    #[test]
    fn messages_cut_short_or_misshapen_are_left() {
        let mut r = rig();
        let whole = [
            (OPCODE_LISTED, hex(LISTED)),
            (OPCODE_SOLD, hex(SOLD)),
            (OPCODE_BOUGHT, hex(BOUGHT)),
            (OPCODE_COLLECTED, hex(COLLECTED)),
            (OPCODE_INVENTORY_CHANGED, hex(LIST_BAG)),
        ];
        for (op, p) in &whole {
            for cut in [0, 1, 3, p.len() / 2, p.len() - 1] {
                r.feed(T0, *op, &p[..cut]);
            }
            let mut longer = p.clone();
            longer.push(0);
            if *op != OPCODE_INVENTORY_CHANGED {
                r.feed(T0, *op, &longer);
            }
        }
        // An ID that isn't a GUID, a refusal (another leading u16), a sale of no item.
        let mut bad_id = listed(&id(1));
        bad_id[3 + 8] = b'x';
        r.feed(T0, OPCODE_LISTED, &bad_id);
        let mut refused = listed(&id(2));
        refused[0] = 1;
        r.feed(T0, OPCODE_LISTED, &refused);
        r.feed(T0, OPCODE_SOLD, &sold(&id(3), 0, 5));
        r.feed(T0, OPCODE_SOLD, &sold(&id(3), ODYLE, 0));
        assert!(r.trades.flush().is_empty());
        assert_eq!(parse_listed(&listed(&id(4))), Some((id(4), 0x30d7)));
    }

    #[test]
    fn a_listing_whose_bag_change_never_comes_has_no_item_or_fee() {
        let mut r = rig();
        r.feed(T0, OPCODE_LISTED, &listed(&id(1)));
        // One whose bag change came too long before.
        r.feed(T0 + 10_000 * MS, OPCODE_INVENTORY_CHANGED, &list_bag(ODYLE_STACK, ODYLE, 986_205));
        r.feed(T0 + 10_000 * MS + PAIR_WAIT_US + 1, OPCODE_LISTED, &listed(&id(2)));
        let got = r.trades.take(T0 + 20_000 * MS);
        assert_eq!(got.len(), 2);
        for (e, n) in got.iter().zip([1, 2]) {
            assert_eq!((e.kind, &e.id), (TradeKind::Listed, &id(n)));
            assert_eq!((e.item, e.count, e.kina), (None, None, None));
        }
    }

    #[test]
    fn two_listings_in_the_same_50_ms() {
        // Each bag change followed by its listing: each paired.
        let mut r = rig();
        r.feed(T0, OPCODE_INVENTORY_CHANGED, &list_bag(ODYLE_STACK, ODYLE, 986_205));
        r.feed(T0 + 10 * MS, OPCODE_LISTED, &listed(&id(1)));
        r.feed(T0 + 20 * MS, OPCODE_INVENTORY_CHANGED, &list_bag(BLOOD_STACK, BLOOD, 981_881));
        r.feed(T0 + 30 * MS, OPCODE_LISTED, &listed(&id(2)));
        let got = r.trades.take(T0 + 50 * MS);
        let read: Vec<_> = got.iter().map(|e| (e.id.clone(), e.item, e.count, e.kina)).collect();
        assert_eq!(read, [(id(1), Some(ODYLE), Some(178), Some(13_795)), (id(2), Some(BLOOD), Some(115), Some(4_324))]);

        // Both bag changes before either listing: which is whose isn't known, so neither
        // listing takes one (and the second doesn't take what the first left).
        let mut r = rig();
        r.feed(T0, OPCODE_INVENTORY_CHANGED, &list_bag(ODYLE_STACK, ODYLE, 986_205));
        r.feed(T0 + 10 * MS, OPCODE_INVENTORY_CHANGED, &list_bag(BLOOD_STACK, BLOOD, 981_881));
        r.feed(T0 + 20 * MS, OPCODE_LISTED, &listed(&id(1)));
        r.feed(T0 + 30 * MS, OPCODE_LISTED, &listed(&id(2)));
        let got = r.trades.take(T0 + 50 * MS);
        assert_eq!(got.len(), 2);
        assert!(got.iter().all(|e| e.kind == TradeKind::Listed && e.item.is_none() && e.kina.is_none()));
    }

    #[test]
    fn a_sale_of_a_listing_the_meter_never_saw() {
        // The app started after the listing: the sale says what sold on its own.
        let mut r = Rig::default();
        r.feed(T0, OPCODE_SOLD, &sold(&id(7), BLOOD, 115));
        let got = r.trades.take(T0);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].kind, &got[0].id, got[0].item, got[0].count, got[0].kina), (TradeKind::Sold, &id(7), Some(BLOOD), Some(115), None));
    }

    #[test]
    fn proceeds_with_no_sale_seen_and_collections_without_their_kina() {
        let mut r = rig();
        // A collection of a sale made while the meter wasn't running.
        r.feed(T0, OPCODE_COLLECTED, &collected(&id(1)));
        r.feed(T0 + 50 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_194_580)]));
        let got = r.trades.take(T0 + 50 * MS);
        assert_eq!((got.len(), got[0].kind, got[0].kina), (1, TradeKind::Collected, Some(194_580)));

        // Kina that never comes: the collection goes without it once the wait is over.
        r.feed(T0 + 1_000 * MS, OPCODE_COLLECTED, &collected(&id(2)));
        assert!(r.trades.take(T0 + 1_500 * MS).is_empty());
        let got = r.trades.take(T0 + 1_000 * MS + PAIR_WAIT_US + 1);
        assert_eq!((got.len(), &got[0].id, got[0].kina), (1, &id(2), None));

        // Two collections before either's Kina: neither takes it.
        r.feed(T0 + 5_000 * MS, OPCODE_COLLECTED, &collected(&id(3)));
        r.feed(T0 + 5_010 * MS, OPCODE_COLLECTED, &collected(&id(4)));
        r.feed(T0 + 5_050 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_418_383)]));
        r.feed(T0 + 5_060 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_612_963)]));
        let got = r.trades.flush();
        assert_eq!(got.len(), 2);
        assert!(got.iter().all(|e| e.kind == TradeKind::Collected && e.kina.is_none()));
        // Kina in with no collection waiting is nobody's.
        r.feed(T0 + 9_000 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_700_000)]));
        assert!(r.trades.flush().is_empty());
    }

    #[test]
    fn a_bag_change_come_too_late_is_given_to_no_other_trade() {
        // A collection whose Kina comes 1.05 s after it, after a second collection: the
        // Kina could be either's, so neither takes it (and the second's own finds none).
        let mut r = rig();
        r.feed(T0, OPCODE_COLLECTED, &collected(&id(1)));
        r.feed(T0 + 1_020 * MS, OPCODE_COLLECTED, &collected(&id(2)));
        r.feed(T0 + 1_050 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_194_580)]));
        r.feed(T0 + 1_100 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_418_383)]));
        let got = r.trades.flush();
        assert_eq!(got.iter().map(|e| (e.id.clone(), e.kina)).collect::<Vec<_>>(), [(id(1), None), (id(2), None)]);
        // Once that wait is over, a collection takes its Kina again.
        r.feed(T0 + 3_000 * MS, OPCODE_COLLECTED, &collected(&id(3)));
        r.feed(T0 + 3_050 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PROCEEDS, &[(1, KINA_STACK, KINA, 1_500_000)]));
        assert_eq!(r.trades.take(T0 + 3_050 * MS).iter().map(|e| e.kina).collect::<Vec<_>>(), [Some(81_617)]);

        // A purchase whose item comes after the next purchase's payment and message: each
        // keeps its price, neither takes the item.
        let mut r = rig();
        r.feed(T0 - 95 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PAID, &[(1, KINA_STACK, KINA, 280_000)]));
        r.feed(T0, OPCODE_BOUGHT, &bought(&id(4)));
        r.feed(T0 + 1_000 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PAID, &[(1, KINA_STACK, KINA, 30_000)]));
        r.feed(T0 + 1_100 * MS, OPCODE_BOUGHT, &bought(&id(5)));
        r.feed(T0 + 1_150 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_BOUGHT, &[(0, 0x0000_3200_0000_0009, 513_560_004, 1)]));
        let got = r.trades.flush();
        assert_eq!(got.iter().map(|e| (e.id.clone(), e.kina, e.item)).collect::<Vec<_>>(), [(id(4), Some(720_000), None), (id(5), Some(250_000), None)]);

        // Two listings' bag changes, the first listing (which takes neither), then a third
        // bag change before the second listing: that one could be the third's, so it takes
        // none either.
        let mut r = rig();
        r.feed(T0, OPCODE_INVENTORY_CHANGED, &list_bag(ODYLE_STACK, ODYLE, 986_205));
        r.feed(T0 + 10 * MS, OPCODE_INVENTORY_CHANGED, &list_bag(BLOOD_STACK, BLOOD, 981_881));
        r.feed(T0 + 20 * MS, OPCODE_LISTED, &listed(&id(6)));
        r.feed(T0 + 200 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_LISTED, &[(1, KINA_STACK, KINA, 980_000)]));
        r.feed(T0 + 220 * MS, OPCODE_LISTED, &listed(&id(7)));
        let got = r.trades.flush();
        assert_eq!(got.len(), 2);
        assert!(got.iter().all(|e| e.kind == TradeKind::Listed && e.item.is_none() && e.kina.is_none()));
    }

    #[test]
    fn a_purchase_whose_item_never_comes_keeps_its_price() {
        let mut r = rig();
        r.feed(T0 - 95 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_PAID, &[(1, KINA_STACK, KINA, 250_002)]));
        r.feed(T0, OPCODE_BOUGHT, &bought(&id(1)));
        let got = r.trades.flush();
        assert_eq!((got.len(), got[0].kind, got[0].kina, got[0].item), (1, TradeKind::Bought, Some(749_998), None));
        // The Kina before not known (no login seen): the price isn't either.
        let mut r = Rig::default();
        r.feed(T0, OPCODE_INVENTORY_CHANGED, &bag(REASON_PAID, &[(1, KINA_STACK, KINA, 250_002)]));
        r.feed(T0 + 95 * MS, OPCODE_BOUGHT, &bought(&id(2)));
        r.feed(T0 + 150 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_BOUGHT, &[(0, 0x0000_3200_0000_0009, 513_560_004, 1)]));
        let got = r.trades.take(T0 + 150 * MS);
        assert_eq!((got.len(), got[0].kina, got[0].item, got[0].count), (1, None, Some(513_560_004), Some(1)));
    }

    #[test]
    fn other_bag_changes_are_no_trade() {
        let mut r = rig();
        // A kill's reward (reason 0x0b) and a bag change whose entries' reasons differ.
        r.feed(T0, OPCODE_INVENTORY_CHANGED, &bag(0x0b, &[(1, KINA_STACK, KINA, 1_000_300)]));
        let mut mixed = list_bag(ODYLE_STACK, ODYLE, 986_205);
        let last = mixed.len() - 2;
        mixed[last] = REASON_PAID;
        r.feed(T0 + 10 * MS, OPCODE_INVENTORY_CHANGED, &mixed);
        r.feed(T0 + 20 * MS, OPCODE_LISTED, &listed(&id(1)));
        let got = r.trades.flush();
        assert_eq!((got.len(), got[0].item, got[0].kina), (1, None, None));
    }

    #[test]
    fn the_meter_hands_trades_over() {
        let mut m = crate::meter::Meter::default();
        m.feed(T0 - 48 * MS, OPCODE_INVENTORY_CHANGED, &hex(LIST_BAG));
        m.feed(T0, OPCODE_LISTED, &hex(LISTED));
        m.feed(T0 + 300 * MS, OPCODE_COLLECTED, &collected(&id(9)));
        let got = m.take_trades();
        // The Kina and the stack weren't known before (no login seen): ID and item only.
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].kind, got[0].item, got[0].count, got[0].kina, got[0].owner.as_deref()), (TradeKind::Listed, Some(610_511_014), None, None, None));
        assert!(m.take_trades().is_empty(), "taken once; the collection still waits");
        let got = m.flush_trades();
        assert_eq!((got.len(), got[0].kind, got[0].kina), (1, TradeKind::Collected, None));
    }

    const CALENDULA: u32 = 610_670_044;
    const CALENDULA_STACK: u64 = 0x0000_3200_0000_0004;
    const BOUND_STACK: u64 = 0x0000_3200_0000_0005;

    /// Season 2: Kina and bound Kina both carried, and one Calendula (made-up stack IDs).
    fn season2(kina: u64, bound: u64) -> Rig {
        let mut r = Rig::default();
        r.login(&[(KINA_STACK, KINA, kina), (BOUND_STACK, KINA_BOUND, bound), (CALENDULA_STACK, CALENDULA, 1)]);
        r
    }

    /// A bag change as December's came: each entry's tail (after its stack) zeros, its
    /// reason, zeros, in these lengths (what, stack ID, item, count, zeros, reason, zeros).
    fn bag_as_sent(entries: &[(u8, u64, u32, u64, usize, u8, usize)]) -> Vec<u8> {
        let mut p = vec![entries.len() as u8];
        for &(what, id, item, count, before, reason, after) in entries {
            p.extend([what, 0]);
            p.extend(stack(id, item, count));
            p.extend(vec![0; before]);
            p.push(reason);
            p.extend(vec![0; after]);
        }
        p
    }

    #[test]
    fn a_season_2_listing_paid_from_bound_kina() {
        // In the shape recorded on 2026-12-20 (the balances made up): one Calendula listed
        // on the server's own market (2503) at 3,990; the 79 fee taken from bound Kina, the
        // tradeable Kina untouched. An 80-byte bag change, as the game's was.
        let mut r = season2(1_000_000, 500_000);
        let listing = bag_as_sent(&[(2, CALENDULA_STACK, CALENDULA, 0, 11, REASON_LISTED, 1), (1, BOUND_STACK, KINA_BOUND, 500_000 - 79, 10, REASON_LISTED, 1)]);
        assert_eq!(listing.len(), 80);
        r.feed(T0 - 50 * MS, OPCODE_INVENTORY_CHANGED, &listing);
        r.feed(T0, OPCODE_LISTED, &listed_at(&id(1), 12_503));
        let got = r.trades.take(T0);
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].kind, &got[0].id), (TradeKind::Listed, &id(1)));
        assert_eq!((got[0].item, got[0].count, got[0].kina, got[0].place), (Some(CALENDULA), Some(1), Some(79), Some(12_503)));
        assert_eq!(got[0].place.and_then(market_of), Some(Market::Server { id: 2503 }));
        let (lo, hi) = price_from_fee(79);
        assert!((lo..=hi).contains(&3_990));
    }

    #[test]
    fn a_world_market_listing() {
        // In the shape recorded on 2026-12-20 (the counts made up): one Calendula moved from
        // a bigger stack into a new one of its own (one bag change, two entries, reasons
        // 0x22 and 0x10: no trade), then listed on the World Market at 7,490, the 149 fee
        // from bound Kina.
        let (pile, moved) = (0x0000_3200_0000_0006, 0x0000_3200_0000_0008);
        let mut r = Rig::default();
        r.login(&[(KINA_STACK, KINA, 1_000_000), (BOUND_STACK, KINA_BOUND, 500_000 - 79), (pile, CALENDULA, 20)]);
        let mv = bag_as_sent(&[(1, pile, CALENDULA, 19, 11, 0x22, 1), (0, moved, CALENDULA, 1, 9, 0x10, 2)]);
        assert_eq!(mv.len(), 80);
        r.feed(T0 - 2_000 * MS, OPCODE_INVENTORY_CHANGED, &mv);
        // Its entries' reasons differ: it isn't read, and nothing waits for a broker message.
        assert_eq!(stacks(&mv, 1).len(), 2);
        assert!(read_bag(T0, &mv, r.inv.last_changes()).is_none());
        assert!(r.trades.bags.is_empty());
        let listing = bag_as_sent(&[(2, moved, CALENDULA, 0, 11, REASON_LISTED, 1), (1, BOUND_STACK, KINA_BOUND, 500_000 - 79 - 149, 10, REASON_LISTED, 1)]);
        r.feed(T0 - 50 * MS, OPCODE_INVENTORY_CHANGED, &listing);
        r.feed(T0, OPCODE_LISTED, &listed_at(&id(2), PLACE_WORLD_MARKET));
        let got = r.trades.flush();
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].item, got[0].count, got[0].kina, got[0].place), (Some(CALENDULA), Some(1), Some(149), Some(70)));
        assert_eq!(got[0].place.and_then(market_of), Some(Market::World));
        let (lo, hi) = price_from_fee(149);
        assert!((lo..=hi).contains(&7_490));
    }

    #[test]
    fn a_fee_split_over_both_kinds_of_kina() {
        // Made up (no recording has it): a fee of 149 with 100 bound Kina left, taken from
        // both in one bag change. The Kina is the two changes summed.
        let mut r = season2(1_000_000, 100);
        r.feed(T0 - 50 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_LISTED, &[(2, CALENDULA_STACK, CALENDULA, 0), (2, BOUND_STACK, KINA_BOUND, 0), (1, KINA_STACK, KINA, 1_000_000 - 49)]));
        r.feed(T0, OPCODE_LISTED, &listed_at(&id(3), 12_503));
        let got = r.trades.flush();
        assert_eq!((got.len(), got[0].item, got[0].count, got[0].kina), (1, Some(CALENDULA), Some(1), Some(149)));

        // Made up too: one of the two stacks never seen before, so its change isn't known:
        // nor is the fee (never just the other's part of it); the item still is.
        let mut r = season2(1_000_000, 100);
        r.feed(T0 - 50 * MS, OPCODE_INVENTORY_CHANGED, &bag(REASON_LISTED, &[(2, CALENDULA_STACK, CALENDULA, 0), (1, 0x0000_3200_0000_0007, KINA_BOUND, 0), (1, KINA_STACK, KINA, 1_000_000 - 49)]));
        r.feed(T0, OPCODE_LISTED, &listed_at(&id(4), 12_503));
        let got = r.trades.flush();
        assert_eq!((got.len(), got[0].item, got[0].count, got[0].kina), (1, Some(CALENDULA), Some(1), None));
    }

    #[test]
    fn where_a_listing_went() {
        assert_eq!(market_of(0x30d7), Some(Market::Server { id: 2503 }));
        assert_eq!(market_of(11_101), Some(Market::Server { id: 1101 }));
        assert_eq!(market_of(70), Some(Market::World));
        for other in [0, 69, 71, 1101, 2503, 10_000, 10_999, 20_000, u16::MAX] {
            assert_eq!(market_of(other), None, "{other}");
        }
        // As the window gets it.
        assert_eq!(serde_json::to_string(&Market::Server { id: 2503 }).unwrap(), r#"{"kind":"server","id":2503}"#);
        assert_eq!(serde_json::to_string(&Market::World).unwrap(), r#"{"kind":"world"}"#);
    }

    #[test]
    fn a_trade_stored_before_the_place_was_read_still_loads() {
        let old = r#"{"kind":"listed","at_us":1792775551477851,"id":"00000001-0000-4000-8000-000000000001","item":610511014,"count":2,"kina":14799,"owner":"Testtemplar"}"#;
        let e: TradeEvent = serde_json::from_str(old).unwrap();
        assert_eq!((e.kind, e.item, e.count, e.kina, e.place), (TradeKind::Listed, Some(610_511_014), Some(2), Some(14_799), None));
        let back: TradeEvent = serde_json::from_str(&serde_json::to_string(&e).unwrap()).unwrap();
        assert_eq!(back, e);
        // A collection as v0.61.1 stored it: no place either.
        let old = r#"{"kind":"collected","at_us":1792775551477851,"id":"00000002-0000-4000-8000-000000000002","item":null,"count":null,"kina":3591,"owner":"Testtemplar"}"#;
        let e: TradeEvent = serde_json::from_str(old).unwrap();
        assert_eq!((e.kind, e.kina, e.place), (TradeKind::Collected, Some(3_591), None));
    }

    #[test]
    fn fees_and_collections_fit_one_to_one() {
        // The October recording's six sold listings' fees and its six collections, all on
        // the server's own market: each fee fits exactly one collection.
        let server = Market::Server { id: 2503 };
        let fees = [14_799, 13_795, 84_000, 43_999, 4_324, 4_973];
        let collected = [665_998, 620_775, 3_780_000, 1_979_988, 194_580, 223_803];
        for (k, fee) in fees.iter().enumerate() {
            let fits: Vec<usize> = (0..collected.len()).filter(|&j| proceeds_fit(*fee, collected[j], server)).collect();
            assert_eq!(fits, [k], "fee {fee}");
            // By the World Market's share, none of them would.
            assert!(collected.iter().all(|c| !proceeds_fit(*fee, *c, Market::World)), "fee {fee}");
        }
        assert_eq!(price_from_fee(84_000), (4_200_000, 4_200_049));
        // A fee of 0 is a price of 0 to 49: 49 pays 44.1, so 44 or 45.
        assert!(proceeds_fit(0, 0, server) && proceeds_fit(0, 45, server) && !proceeds_fit(0, 46, server));
        assert!(!proceeds_fit(u64::MAX, 1, server) && !proceeds_fit(u64::MAX, u64::MAX, Market::World), "no overflow");
        assert_eq!(sale_prices(u64::MAX, u64::MAX / 10 * 9, server), None);
    }

    #[test]
    fn the_status_block_reads_to_its_end() {
        let mut p = vec![7, 4];
        for (k, limit) in [(2u8, 500_000_000i64), (3, -1), (4, -1), (5, -1)] {
            p.extend([k, k]);
            p.extend(0i64.to_le_bytes());
            p.extend(limit.to_le_bytes());
            p.extend(1_797_509_000_000i64.to_le_bytes());
        }
        p.extend(1_797_300_000_000i64.to_le_bytes());
        p.extend(5u32.to_le_bytes());
        assert_eq!(p.len(), 118);
        let s = parse_status(&p).unwrap();
        assert_eq!((s.head, s.entries.len(), s.tail, s.at_ms), (7, 4, 5, 1_797_300_000_000));
        assert_eq!(s.entries[0], StatusEntry { ids: (2, 2), value: 0, limit: 500_000_000, at_ms: 1_797_509_000_000 });
        assert_eq!(parse_status(&p[..117]), None);
        assert_eq!(parse_status(&[]), None);
    }
}
