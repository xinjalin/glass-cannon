//! Each character's content tickets (`tickets.json`): entries left and charged, a time
//! ticket's time left, the most seen, and where one was last spent. The checklist window
//! shows them under each character's Odyle energy.
//!
//! The game sends a whole list at login and at every zone change, and an update as a
//! ticket changes; the meter says whose they are (see `meter_core::tickets`). The game's
//! messages carry no names, maxima or refill times: names come from what you typed in,
//! then from `gamedata/tickets.json`, which says how each is known (Odyle energy is
//! confirmed; four more are likely, and show so). Everything else is unknown. A maximum is
//! only ever "the most seen". Nothing here goes online.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use meter_core::contents::{ODYLE_ENERGY, REASON_SPENT};
use meter_core::meter::Contents;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::gamedata::GameData;
use crate::store::{read_json, write_atomic};
use crate::{lock, AppState};

const HOUR_MS: u64 = 3_600_000;
/// The longest name you can give a ticket.
const NAME_CHARS: usize = 40;

/// One ticket of one character, as the game last sent it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct TicketState {
    /// Entries (or energy) left, and charged ones.
    #[serde(default)]
    pub left: u32,
    #[serde(default)]
    pub charged: u32,
    /// A time ticket's time left and the extra time charged onto it (ms), as last sent;
    /// they aren't counted down here (nothing says when the game does).
    #[serde(default)]
    pub time_ms: Option<u64>,
    #[serde(default)]
    pub charged_time_ms: Option<u64>,
    /// It has come with a time: a time ticket (the game leaves a time out when it's 0).
    #[serde(default)]
    pub timed: bool,
    /// When the game last sent it (ms since 1970).
    #[serde(default)]
    pub seen_ms: u64,
    /// The most entries left ever seen (the game never says the maximum).
    #[serde(default)]
    pub max_seen: u32,
    /// When one was last spent, and the game's name of the map event it was spent in.
    #[serde(default)]
    pub last_spent_ms: Option<u64>,
    #[serde(default)]
    pub spent_in: Option<String>,
}

/// One character's tickets.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CharacterTickets {
    /// When the last whole list came (ms since 1970).
    #[serde(default)]
    pub list_ms: u64,
    #[serde(default)]
    pub tickets: BTreeMap<u32, TicketState>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct BookFile {
    /// Character name -> its tickets. By name alone: this assumes your own characters have
    /// names of their own (two of the same name on different servers would share an entry),
    /// as `checklist.json` does.
    #[serde(default)]
    characters: BTreeMap<String, CharacterTickets>,
    /// The names you gave tickets (they used to be kept in `contents.json`).
    #[serde(default)]
    names: BTreeMap<u32, String>,
}

/// How a ticket's refill comes: `amount` every `every_h` hours from `from_utc_h` UTC.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
pub struct Refill {
    pub amount: u32,
    pub every_h: u64,
    pub from_utc_h: u64,
}

/// A ticket `gamedata/tickets.json` names.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct CatalogEntry {
    pub name: String,
    /// "confirmed" or "likely".
    pub known: String,
    /// What that rests on, for the "likely" badge's tooltip.
    #[serde(default)]
    pub evidence: String,
    /// Likely one count for all your characters on a server.
    #[serde(default)]
    pub per_server: bool,
    #[serde(default)]
    pub refill: Option<Refill>,
}

#[derive(Debug, Default, Deserialize)]
struct CatalogFile {
    #[serde(default)]
    tickets: BTreeMap<u32, CatalogEntry>,
}

/// The names you typed into `contents.json` before they moved here.
#[derive(Debug, Default, Deserialize)]
struct OldNames {
    #[serde(default)]
    ticket_names: BTreeMap<u32, String>,
}

pub struct TicketBook {
    path: PathBuf,
    file: BookFile,
    /// `gamedata/tickets.json`, and the folder it was read from.
    catalog: BTreeMap<u32, CatalogEntry>,
    catalog_dir: Option<PathBuf>,
}

impl TicketBook {
    /// Loads `tickets.json`; the first time, with the ticket names `contents.json` kept.
    pub fn load(dir: &Path) -> Self {
        let path = dir.join("tickets.json");
        let file = match read_json::<BookFile>(&path) {
            Some(f) => f,
            None if !path.exists() => {
                // Read only: contents.json is the world timers' file.
                let old: OldNames = std::fs::read(dir.join("contents.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
                BookFile { names: old.ticket_names, ..Default::default() }
            }
            None => BookFile::default(),
        };
        Self { path, file, catalog: BTreeMap::new(), catalog_dir: None }
    }

    fn save(&self) {
        if let Ok(s) = serde_json::to_string_pretty(&self.file) {
            write_atomic(&self.path, s);
        }
    }

    /// Reads `tickets.json` from the game data folder, when it isn't the one read already.
    pub fn use_catalog(&mut self, gamedata_dir: &Path) {
        if self.catalog_dir.as_deref() != Some(gamedata_dir) {
            self.catalog = read_json::<CatalogFile>(&gamedata_dir.join("tickets.json")).unwrap_or_default().tickets;
            self.catalog_dir = Some(gamedata_dir.to_path_buf());
        }
    }

    /// A character's tickets, as last sent.
    pub fn character(&self, name: &str) -> Option<&CharacterTickets> {
        self.file.characters.get(name)
    }

    /// Takes what the game sent about `owner`'s tickets (`now_ms` when it doesn't say when).
    pub fn update(&mut self, owner: &str, c: &Contents, now_ms: u64) {
        if c.tickets.is_empty() && c.ticket_changes.is_empty() {
            return;
        }
        let at_ms = if c.tickets_us > 0 { c.tickets_us / 1000 } else { now_ms };
        let ch = self.file.characters.entry(owner.to_string()).or_default();
        if c.full_list {
            ch.tickets.retain(|id, _| c.tickets.iter().any(|t| t.id == *id));
            ch.list_ms = at_ms;
        }
        for t in &c.tickets {
            let s = ch.tickets.entry(t.id).or_default();
            (s.left, s.charged, s.time_ms, s.charged_time_ms) = (t.left(), t.charged_left(), t.time_ms, t.charged_time_ms);
            s.timed |= t.time_ms.is_some() || t.charged_time_ms.is_some();
            s.seen_ms = at_ms;
            s.max_seen = s.max_seen.max(s.left);
        }
        for logged in c.ticket_changes.iter().filter(|l| l.change.reason == REASON_SPENT) {
            let s = ch.tickets.entry(logged.change.ticket.id).or_default();
            s.last_spent_ms = Some(logged.at_us / 1000);
            s.spent_in = logged.map_event.clone();
        }
        self.save();
    }

    /// Names a ticket (an empty name takes yours away).
    pub fn rename(&mut self, id: u32, name: &str) {
        let name = name.trim();
        if name.is_empty() {
            self.file.names.remove(&id);
        } else {
            self.file.names.insert(id, name.chars().take(NAME_CHARS).collect());
        }
        self.save();
    }

    /// A ticket's name and how it's known: "yours" (you named it), "confirmed" or
    /// "likely" (from the game data), with the data's entry; None when nothing names it.
    pub fn name(&self, id: u32) -> Option<(String, &'static str, Option<&CatalogEntry>)> {
        let entry = self.catalog.get(&id);
        if let Some(n) = self.file.names.get(&id) {
            return Some((n.clone(), "yours", entry));
        }
        let e = entry?;
        let known = if e.known == "confirmed" { "confirmed" } else { "likely" };
        Some((e.name.clone(), known, Some(e)))
    }
}

/// The next refill at or after `now_ms`, on its grid of hours (UTC).
pub fn next_refill(r: &Refill, now_ms: u64) -> Option<u64> {
    let period = r.every_h.checked_mul(HOUR_MS).filter(|p| *p > 0)?;
    let offset = (r.from_utc_h % r.every_h) * HOUR_MS;
    let since = now_ms.checked_sub(offset)?;
    Some(offset + (since / period + 1) * period)
}

/// Where a ticket was spent, for people: the dungeon the map event is in when the game
/// data knows it, else the game's own name without its `_MapEvent` tail.
pub fn place_name(data: &GameData, event: &str) -> String {
    match data.map_event_place(event) {
        Some(name) => name.to_string(),
        None => event.strip_suffix("_MapEvent").unwrap_or(event).to_string(),
    }
}

#[derive(Debug, Serialize, PartialEq)]
pub struct TicketRow {
    pub id: u32,
    pub name: Option<String>,
    /// "yours", "confirmed", "likely", or None (unknown).
    pub known: Option<&'static str>,
    /// Why a likely name is likely.
    pub evidence: Option<String>,
    pub per_server: bool,
    pub left: u32,
    pub charged: u32,
    pub max_seen: u32,
    pub timed: bool,
    pub time_ms: Option<u64>,
    pub charged_time_ms: Option<u64>,
    pub seen_ms: u64,
    pub last_spent_ms: Option<u64>,
    /// Where it was last spent, for people, and the game's name of it.
    pub spent_in: Option<String>,
    pub spent_in_game: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct TicketsView {
    pub character: Option<String>,
    /// When the last whole list came (ms since 1970).
    pub list_ms: Option<u64>,
    /// Named tickets first, then the rest by ID; Odyle energy isn't one of them (the
    /// checklist has its own place for it).
    pub tickets: Vec<TicketRow>,
    /// When Odyle energy's next refill comes, and how much: if it isn't full, which nothing
    /// here can tell (the game never says its cap, and membership changes it).
    pub odyle_next_ms: Option<u64>,
    pub odyle_refill: Option<u32>,
}

pub fn view(book: &TicketBook, data: &GameData, character: Option<&str>, now_ms: u64) -> TicketsView {
    let ch = character.and_then(|c| book.character(c));
    let mut tickets: Vec<TicketRow> = ch
        .map(|ch| {
            ch.tickets
                .iter()
                .filter(|(id, _)| **id != ODYLE_ENERGY)
                .map(|(id, s)| {
                    let named = book.name(*id);
                    let entry = named.as_ref().and_then(|n| n.2);
                    TicketRow {
                        id: *id,
                        name: named.as_ref().map(|n| n.0.clone()),
                        known: named.as_ref().map(|n| n.1),
                        evidence: entry.map(|e| e.evidence.clone()).filter(|e| !e.is_empty()),
                        per_server: entry.is_some_and(|e| e.per_server),
                        left: s.left,
                        charged: s.charged,
                        max_seen: s.max_seen,
                        timed: s.timed,
                        time_ms: s.time_ms,
                        charged_time_ms: s.charged_time_ms,
                        seen_ms: s.seen_ms,
                        last_spent_ms: s.last_spent_ms,
                        spent_in: s.spent_in.as_deref().map(|e| place_name(data, e)),
                        spent_in_game: s.spent_in.clone(),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    tickets.sort_by_key(|t| (t.name.is_none(), t.id));
    let refill = book.catalog.get(&ODYLE_ENERGY).and_then(|e| e.refill);
    let odyle_known = ch.is_some_and(|ch| ch.tickets.contains_key(&ODYLE_ENERGY));
    TicketsView {
        character: character.map(str::to_string),
        list_ms: ch.map(|ch| ch.list_ms).filter(|ms| *ms > 0),
        tickets,
        odyle_next_ms: refill.filter(|_| odyle_known).and_then(|r| next_refill(&r, now_ms)),
        odyle_refill: refill.filter(|_| odyle_known).map(|r| r.amount),
    }
}

/// A character's tickets, for the checklist window.
#[tauri::command]
pub fn tickets_view(app: State<'_, Arc<AppState>>, character: Option<String>) -> TicketsView {
    let data = lock(&app.data);
    let mut book = lock(&app.tickets);
    book.use_catalog(data.dir());
    view(&book, &data, character.as_deref(), crate::hotkeys::now_ms())
}

/// Whose to count what the game sent without saying whose it is: you, as the game named
/// you this login, else the name remembered from before once this login has shown it's
/// yours ([`crate::store::Profile::confirmed_name`]). None while that isn't sure (the app
/// started after you logged in, maybe on an alt): then it's kept for no one, and the next
/// whole list (at a zone change) says it again.
pub(crate) fn you(app: &AppState) -> Option<String> {
    you_and_login(app).0
}

/// [`you`], and this login's own entity ID (the same until you log in again), when the
/// meter has it.
pub(crate) fn you_and_login(app: &AppState) -> (Option<String>, Option<u64>) {
    let (name, id) = {
        let meter = app.engine.meter();
        let registry = meter.registry();
        (registry.self_name().map(str::to_string), registry.self_id())
    };
    (name.or_else(|| lock(&app.profile).confirmed_name(id).map(str::to_string)), id)
}

/// Called with what the meter read since its last snapshot: the tickets go to the
/// character the meter says they're of (else to you, when that's sure: see [`you`]).
pub fn take(app: &AppState, c: &Contents) {
    if c.tickets.is_empty() && c.ticket_changes.is_empty() {
        return;
    }
    let owner = c.owner.clone().or_else(|| you(app));
    if let Some(owner) = owner {
        lock(&app.tickets).update(&owner, c, crate::hotkeys::now_ms());
    }
}

/// A ticket's name and how it's known, for the world timers window (the data folder read
/// first).
pub fn names(app: &AppState) -> BTreeMap<u32, (String, &'static str)> {
    let dir = lock(&app.data).dir().to_path_buf();
    let mut book = lock(&app.tickets);
    book.use_catalog(&dir);
    let ids: Vec<u32> = book.catalog.keys().chain(book.file.names.keys()).copied().collect();
    ids.into_iter().filter_map(|id| book.name(id).map(|(n, k, _)| (id, (n, k)))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::contents::{Ticket, TicketChange, REASON_REFILL};
    use meter_core::tickets::LoggedChange;
    use std::fs;

    /// Friday 2026-10-23 13:00:41 UTC: Odyle energy's +15 in our recording.
    const REFILL_SEEN: u64 = 1_792_760_441_000;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("meter-tickets-{tag}-{}-{}", std::process::id(), crate::hotkeys::now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    /// The game data, in its own folder (its tickets.json isn't the book's).
    fn data(dir: &Path) -> GameData {
        let dir = dir.join("gamedata");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("skills.json"), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        fs::write(dir.join("dungeons.json"), r#"{ "dungeons": { "BakronIsland": { "name": "Vakron Sky Island", "type": "Expedition" } } }"#).unwrap();
        fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata/tickets.json"), dir.join("tickets.json")).unwrap();
        GameData::load_for_tests(dir)
    }

    fn ticket(id: u32, count: Option<u32>) -> Ticket {
        Ticket { id, count, charged: None, time_ms: None, charged_time_ms: None }
    }

    fn spend(id: u32, count: Option<u32>, at_us: u64, event: &str) -> LoggedChange {
        LoggedChange { change: TicketChange { ticket: ticket(id, count), reason: REASON_SPENT, amount: None }, at_us, map_event: Some(event.into()) }
    }

    #[test]
    fn odyle_energys_refill_every_three_hours_from_seven_utc() {
        let r = Refill { amount: 15, every_h: 3, from_utc_h: 7 };
        // Seen at 13:00:41 and 16:00:05 UTC (2026-10-23): both on the grid.
        let thirteen = REFILL_SEEN - 41_000;
        assert_eq!(thirteen % HOUR_MS, 0);
        assert_eq!(next_refill(&r, thirteen - 1), Some(thirteen));
        assert_eq!(next_refill(&r, thirteen), Some(thirteen + 3 * HOUR_MS), "16:00");
        assert_eq!(next_refill(&r, REFILL_SEEN), Some(thirteen + 3 * HOUR_MS));
        // And 13:00 UTC on 2026-12-17, 55 days later.
        assert_eq!(next_refill(&r, thirteen + 55 * 24 * HOUR_MS - 1), Some(thirteen + 55 * 24 * HOUR_MS));
    }

    #[test]
    fn a_characters_tickets_most_seen_and_where_spent() {
        let dir = temp_dir("book");
        let data = data(&dir);
        let mut book = TicketBook::load(&dir);
        book.use_catalog(data.dir());
        let list = Contents {
            full_list: true,
            tickets: vec![
                Ticket { count: Some(355), charged: Some(1345), ..ticket(ODYLE_ENERGY, None) },
                ticket(8, Some(7)),
                Ticket { time_ms: Some(23_535_000), charged_time_ms: Some(3_600_000), ..ticket(3, None) },
                ticket(12, Some(14)),
                ticket(6, None),
            ],
            owner: Some("Testchanter".into()),
            tickets_us: REFILL_SEEN * 1000,
            ..Default::default()
        };
        book.update("Testchanter", &list, 0);
        // An invasion key spent inside its map event, and a spend inside a dungeon.
        let spent = Contents {
            tickets: vec![ticket(8, Some(6)), ticket(12, Some(13))],
            ticket_changes: vec![spend(8, Some(6), (REFILL_SEEN + 60_000) * 1000, "IN_SpiritAttack_01_D_MapEvent"), spend(12, Some(13), (REFILL_SEEN + 90_000) * 1000, "BakronIsland_Normal_MapEvent")],
            owner: Some("Testchanter".into()),
            tickets_us: (REFILL_SEEN + 90_000) * 1000,
            ..Default::default()
        };
        book.update("Testchanter", &spent, 0);

        // As saved.
        let mut saved = TicketBook::load(&dir);
        saved.use_catalog(data.dir());
        let v = view(&saved, &data, Some("Testchanter"), REFILL_SEEN);
        assert_eq!(v.list_ms, Some(REFILL_SEEN));
        assert!(v.tickets.iter().all(|t| t.id != ODYLE_ENERGY), "Odyle energy has its own place");
        assert_eq!((v.odyle_next_ms, v.odyle_refill), (Some(REFILL_SEEN - 41_000 + 3 * HOUR_MS), Some(15)));
        // Named first: ticket 8 likely, with the evidence and per server.
        let eight = &v.tickets[0];
        assert_eq!((eight.id, eight.name.as_deref(), eight.known), (8, Some("Dimensional Invasion reward keys"), Some("likely")));
        assert!(eight.evidence.as_deref().unwrap().contains("IN_SpiritAttack_01_D_MapEvent") && eight.per_server);
        assert_eq!((eight.left, eight.max_seen), (6, 7), "the most seen stays");
        assert_eq!((eight.last_spent_ms, eight.spent_in.as_deref()), (Some(REFILL_SEEN + 60_000), Some("IN_SpiritAttack_01_D")));
        // The rest unknown, by ID: a time ticket, a zero, one spent in a dungeon the data knows.
        let ids: Vec<u32> = v.tickets.iter().map(|t| t.id).collect();
        assert_eq!(ids, [8, 3, 6, 12]);
        let three = &v.tickets[1];
        assert_eq!((three.known, three.timed, three.time_ms, three.charged_time_ms), (None, true, Some(23_535_000), Some(3_600_000)));
        assert_eq!((v.tickets[2].left, v.tickets[2].timed), (0, false), "a missing count is 0, and shows");
        assert_eq!(v.tickets[3].spent_in.as_deref(), Some("Vakron Sky Island"));
        assert_eq!(v.tickets[3].spent_in_game.as_deref(), Some("BakronIsland_Normal_MapEvent"));

        // A later list without ticket 6: gone; a refill isn't a spend.
        let refill = Contents {
            full_list: true,
            tickets: vec![ticket(8, Some(7)), ticket(12, Some(14))],
            ticket_changes: vec![LoggedChange { change: TicketChange { ticket: ticket(12, Some(14)), reason: REASON_REFILL, amount: None }, at_us: 1, map_event: None }],
            ..Default::default()
        };
        book.update("Testchanter", &refill, REFILL_SEEN + HOUR_MS);
        let ch = book.character("Testchanter").unwrap();
        assert_eq!(ch.tickets.keys().copied().collect::<Vec<_>>(), [8, 12]);
        assert_eq!((ch.list_ms, ch.tickets[&12].last_spent_ms), (REFILL_SEEN + HOUR_MS, Some(REFILL_SEEN + 90_000)));
        // Another character's tickets are its own.
        assert!(book.character("Testgladiator").is_none());
        assert_eq!(view(&book, &data, Some("Testgladiator"), REFILL_SEEN).odyle_next_ms, None);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn your_names_win_and_move_over_from_contents_json() {
        let dir = temp_dir("names");
        let data = data(&dir);
        // contents.json as v0.58.0 wrote it, with a name typed in.
        fs::write(dir.join("contents.json"), r#"{ "tickets": { "4": { "id": 4, "count": 3, "charged": null } }, "ticket_names": { "101": "my keys" }, "tickets_ms": 1 }"#).unwrap();
        let mut book = TicketBook::load(&dir);
        book.use_catalog(data.dir());
        assert_eq!(book.name(101), Some(("my keys".to_string(), "yours", None)));
        assert_eq!(book.name(60_000_001).map(|n| (n.0, n.1)), Some(("Odyle energy".to_string(), "confirmed")));
        assert_eq!(book.name(102), None, "unknown");
        book.rename(4, "  nightmare  ");
        assert_eq!(book.name(4).map(|n| (n.0, n.1)), Some(("nightmare".to_string(), "yours")));
        book.rename(4, "");
        assert_eq!(book.name(4).map(|n| n.1), Some("likely"));
        // Once tickets.json is there, contents.json isn't read again.
        fs::write(dir.join("contents.json"), r#"{ "ticket_names": { "102": "other" } }"#).unwrap();
        let mut again = TicketBook::load(&dir);
        again.use_catalog(data.dir());
        assert_eq!((again.name(101).map(|n| n.0), again.name(102)), (Some("my keys".to_string()), None));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn spent_in_names_the_dungeon_the_data_keys() {
        let dir = temp_dir("place");
        let data = data(&dir);
        assert_eq!(place_name(&data, "BakronIsland_Normal_MapEvent"), "Vakron Sky Island");
        assert_eq!(place_name(&data, "BakronIslandX_MapEvent"), "BakronIslandX", "a key only as a whole word");
        assert_eq!(place_name(&data, "FE_JumpJump_S2_D"), "FE_JumpJump_S2_D");
        fs::remove_dir_all(dir).ok();
    }
}
