//! The inspect window's character search: a server's characters by combat power, of one
//! class or of all, as aion2index.com's rankings list them.
//!
//! The lists are aion2index's (a fan site that reads the official character pages and
//! ranks what it has read), read from its own rankings page when you ask: one page of 50
//! characters for a click on [find] or [more], kept for a while (see `pages.rs`), and one
//! request at a time. Only its public pages are read, never its API or its search (its
//! robots file keeps those to itself), and nothing is sent but the address. The window
//! says the data is aion2index.com's, and opens its page for the rest.
//!
//! This is the third thing the app goes online for (after the inspect window's lookups
//! and the legions window's lists), and has its own switch (settings → general): off,
//! nothing is asked.
//!
//! A page is read by the marks its table is built with: a row per character, with a link
//! to them and a cell each for level, item level and combat power. When aion2index
//! changes its pages and nothing can be read, the window says so.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::connection::Still;
use crate::inspect::region;
use crate::legions::{between, encode, name_of, place, unescape};
use crate::pages::{Miss, Pages};
use crate::{lock, AppState};

const SITE: &str = "https://aion2index.com";
/// The classes, as the rankings name them (lowercase in an address).
pub const CLASSES: [&str; 9] = ["Gladiator", "Templar", "Ranger", "Assassin", "Sorcerer", "Spiritmaster", "Cleric", "Chanter", "Brawler"];
/// How many characters a page of the rankings has, and how many pages it goes to.
const PER_PAGE: u32 = 50;
const PAGES_MOST: u32 = 200;

/// A character in a ranking.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ranked {
    /// Their place in the list asked for (1 first).
    pub(crate) rank: u32,
    pub(crate) name: String,
    pub(crate) class: String,
    pub(crate) level: u64,
    /// Their gear score (the sites call it the item level).
    pub(crate) gear_score: u64,
    pub(crate) combat_power: u64,
    /// How long ago aion2index read them, in its words ("4 minutes ago").
    pub(crate) updated: String,
}

/// A page of a ranking.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RankPage {
    rows: Vec<Ranked>,
    /// How many characters the whole ranking has (0 when the page doesn't say).
    total: u64,
    page: u32,
    /// There's a page after this one.
    more: bool,
}

// ---------------------------------------------------------------- reading its pages

/// A cell's text, piece by piece: what's between its tags, without the empty ones.
fn pieces(cell: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = cell;
    loop {
        let (text, after) = match rest.find('<') {
            Some(i) => (&rest[..i], rest[i..].find('>').map(|j| &rest[i + j + 1..])),
            None => (rest, None),
        };
        let text = unescape(text);
        if !text.is_empty() {
            out.push(text);
        }
        match after {
            Some(a) => rest = a,
            None => break,
        }
    }
    out
}

/// A count as the pages write them ("291,946"), if the text is nothing else.
fn count(text: &str) -> Option<u64> {
    let digits: String = text.chars().filter(|c| *c != ',').collect();
    (!digits.is_empty() && digits.len() <= 12 && digits.chars().all(|c| c.is_ascii_digit())).then(|| digits.parse().ok()).flatten()
}

/// An address's part as it's meant ("%E7%A5%9E" is one letter).
fn decode(part: &str) -> Option<String> {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = part.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The characters a page lists (a ranking's, or a legion's), in its order: each table row
/// with a link to a character. The cells after the link's are read by what they hold: the
/// first three that are numbers are the level, the item level and the combat power, and
/// the text that ends in "ago" is when the site read them. `first` is the first row's rank.
pub(crate) fn characters_from(page: &str, first: u32) -> Vec<Ranked> {
    let mut out: Vec<Ranked> = Vec::new();
    for chunk in page.split("<tr").skip(1) {
        let row = chunk.split("</tr>").next().unwrap_or(chunk);
        let Some(link) = between(row, "href=\"/c/", "\"") else {
            continue;
        };
        // (/c/<region>/<server>/<name>: the name is the last part.)
        let Some(name) = link.rsplit('/').next().and_then(decode).as_deref().and_then(name_of) else {
            continue;
        };
        // Each cell's own content: after its tag's end, up to its close.
        let mut cells = row.split("<td").skip(1).map(|c| c.split("</td>").next().unwrap_or(c)).map(|c| c.split_once('>').map_or(c, |(_, inside)| inside));
        let Some(who) = cells.by_ref().find(|c| c.contains("href=\"/c/")) else {
            continue;
        };
        let class = pieces(who).into_iter().find(|p| CLASSES.contains(&p.as_str())).unwrap_or_default();
        let mut numbers = Vec::new();
        let mut updated = String::new();
        for cell in cells {
            let said = pieces(cell);
            if let Some(n) = said.first().and_then(|p| count(p)) {
                numbers.push(n);
            }
            if let Some(when) = said.iter().find(|p| p.ends_with(" ago") || p.as_str() == "just now") {
                updated = when.chars().take(24).collect();
            }
        }
        // (A row with fewer isn't guessed at.)
        if numbers.len() < 3 {
            continue;
        }
        out.push(Ranked { rank: first + out.len() as u32, name, class, level: numbers[0], gear_score: numbers[1], combat_power: numbers[2], updated });
    }
    out
}

/// How many characters a ranking has in all ("… · 24,830 ranked characters"): the last
/// count written before those words, whatever marks the page puts between its texts
/// (it's built with comments between them).
fn total_from(page: &str) -> u64 {
    let Some(at) = page.find("ranked characters") else {
        return 0;
    };
    let mut from = at.saturating_sub(240);
    while !page.is_char_boundary(from) {
        from += 1;
    }
    // (From the first tag's end in what's kept, so half a tag isn't read as text.)
    let tail = &page[from..at];
    let tail = tail.split_once('>').map_or(tail, |(_, rest)| rest);
    pieces(tail).iter().rev().find_map(|p| p.rsplit(' ').next().and_then(count)).unwrap_or(0)
}

/// A class as an address has it, if it is one.
fn class_slug(class: &str) -> Option<String> {
    CLASSES.iter().find(|c| c.eq_ignore_ascii_case(class.trim())).map(|c| c.to_lowercase())
}

/// The address of a page of a server's ranking, of one class or of all.
fn address(server: u16, class: Option<&str>, page: u32) -> Option<String> {
    let (code, _) = region(server)?;
    let mut url = format!("{SITE}/rankings?region={code}&server={server}");
    if let Some(class) = class {
        url.push_str(&format!("&class={}", class_slug(class)?));
    }
    if page > 1 {
        url.push_str(&format!("&page={}", page.min(PAGES_MOST)));
    }
    Some(url)
}

/// The address of a legion's page: its members as aion2index has read them.
fn legion_address(server: u16, legion: &str) -> Option<String> {
    Some(format!("{SITE}/legion/{}/{}", place(server)?, encode(legion)))
}

/// The address of aion2index's page of a server, or of all of them.
fn servers_address(server: Option<u16>) -> Option<String> {
    Some(match server {
        Some(s) => format!("{SITE}/servers/{}", place(s)?),
        None => format!("{SITE}/servers"),
    })
}

// ---------------------------------------------------------------- asking aion2index

/// aion2index's pages, as read (see `pages.rs`).
pub struct Ranks {
    pages: Pages,
}

impl Default for Ranks {
    fn default() -> Self {
        Self { pages: Pages::new("aion2index.com") }
    }
}

impl Ranks {
    fn page(&self, url: &str, fresh: bool, still: Still) -> Result<Arc<str>, String> {
        self.pages.page(url, fresh, still).map_err(|miss| match miss {
            Miss::Missing => "aion2index.com has no such list".to_string(),
            Miss::Held(why) | Miss::Other(why) => why,
        })
    }

    pub(crate) fn ranked(&self, server: u16, class: Option<&str>, page: u32, fresh: bool, still: Still) -> Result<RankPage, String> {
        let page = page.clamp(1, PAGES_MOST);
        let text = self.page(&address(server, class, page).ok_or("pick a server and a class")?, fresh, still)?;
        let rows = characters_from(&text, (page - 1) * PER_PAGE + 1);
        // A ranking with nobody in it still says how many it has: a page that says nothing
        // isn't laid out as it was.
        if rows.is_empty() && !text.contains("ranked characters") {
            return Err("aion2index.com's page isn't laid out as it was: the search needs an update to read it".into());
        }
        let total = total_from(&text);
        let more = rows.len() as u32 == PER_PAGE && page < PAGES_MOST && (total == 0 || u64::from(page * PER_PAGE) < total);
        Ok(RankPage { rows, total, page, more })
    }

    /// A legion's members as aion2index has read them (the legions window, when its
    /// members are asked of aion2index): the strongest first. The game
    /// publishes no rosters, so a member is on its page once it has read them.
    pub(crate) fn legion(&self, server: u16, legion: &str, fresh: bool, still: Still) -> Result<Vec<Ranked>, String> {
        let text = self.pages.page(&legion_address(server, legion).ok_or("pick a server")?, fresh, still).map_err(|miss| match miss {
            Miss::Missing => "aion2index.com has no legion of that name there (it has read none of its members)".to_string(),
            Miss::Held(why) | Miss::Other(why) => why,
        })?;
        let rows = characters_from(&text, 1);
        if rows.is_empty() && !text.contains("Members") {
            return Err("aion2index.com's page isn't laid out as it was: the app needs an update to read it".into());
        }
        Ok(rows)
    }
}

// ---------------------------------------------------------------- the window's commands

fn allowed(app: &AppState) -> Result<(), String> {
    if lock(&app.settings).search_lookups {
        Ok(())
    } else {
        Err("the character search is off (settings → general)".into())
    }
}

/// Whether aion2index may be asked for the search: it's on, and the page it's part of, the
/// inspect page, is there to be seen.
fn may_ask(app: &AppState) -> Result<(), String> {
    allowed(app)?;
    app.shown.must_show(crate::shell::Page::Inspect)
}

/// A page of a server's characters by combat power: of one class, or of all.
#[tauri::command]
pub async fn find_ranked(app: State<'_, Arc<AppState>>, server: u16, class: Option<String>, page: u32, fresh: bool) -> Result<RankPage, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    tauri::async_runtime::spawn_blocking(move || app.ranks.ranked(server, class.as_deref().filter(|c| !c.is_empty()), page, fresh, &|| may_ask(&app))).await.map_err(|e| e.to_string())?
}

/// Opens aion2index's own page for the ranking shown, or for a legion, in your browser:
/// the address is made here, from a server and a class we know and a legion's name.
#[tauri::command]
pub fn open_aion2index(server: u16, class: Option<String>, page: u32, legion: Option<String>) -> Result<(), String> {
    let url = match legion.as_deref().and_then(crate::legions::legion_name) {
        Some(legion) => legion_address(server, legion),
        None => address(server, class.as_deref().filter(|c| !c.is_empty()), page.max(1)),
    }
    .ok_or("no such page")?;
    crate::store::open_in_browser(&url)
}

/// Opens aion2index's own page for a server (or its list of servers) in your browser:
/// the legions window's foot, with a legion's members read from there.
#[tauri::command]
pub fn open_aion2index_servers(server: Option<u16>) -> Result<(), String> {
    let url = servers_address(server).ok_or("no such page")?;
    crate::store::open_in_browser(&url)
}

/// Whether the character search can ask for anything at all.
#[tauri::command]
pub fn set_search_lookups(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    {
        let mut s = lock(&app.settings);
        s.search_lookups = on;
        s.save(&app.config_dir);
    }
    if !on {
        app.ranks.pages.clear();
    }
    let _ = handle.emit("search-changed", on);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A ranking's page, as aion2index lays one out (made-up characters): the first three
    /// ranks are pictures, the combat power's cell says when they were read, and the last
    /// cell is the week's change.
    fn ranking() -> String {
        let row = |rank: &str, tag: &str, link: &str, name: &str, class: &str, level: u32, gear: &str, power: &str, when: &str, week: &str| {
            format!(
                "<tr class=\"border-b\" style=\"background:linear-gradient(90deg, rgba(245,195,90,0.16) 0%, transparent 60%)\"><td class=\"px-5 py-3\">{rank}</td><td class=\"px-5\"><a class=\"flex items-center\" href=\"/c/as/triniel/{link}\"><span title=\"{class}\" class=\"tag\">{tag}</span><span class=\"min-w-0\"><span class=\"block\">{name}</span><span class=\"text-muted\">{class}</span></span></a></td><td><span>Triniel</span><span class=\"text-muted\">Asia</span></td><td class=\"tabular\">{level}</td><td>{gear}</td><td><span>{power}</span><span class=\"text-muted\">{when}</span></td><td><span class=\"up\">{week}</span></td></tr>"
            )
        };
        let podium = "<svg role=\"img\" aria-label=\"Rank 1\" width=\"40\"><defs><linearGradient id=\"podium-1\"><stop offset=\"0%\"></stop></linearGradient></defs></svg>";
        format!(
            "<html><body><p>Triniel · Chanter · 24,830 ranked characters</p><table><thead><tr><th>#</th><th>Character</th><th>Server</th><th>Lv</th><th>Item lv</th><th>Combat power</th><th>7 days</th></tr></thead><tbody>{}{}{}{}</tbody></table></body></html>",
            row(podium, "CH", "Testchanter", "Testchanter", "Chanter", 45, "3,739", "291,946", "4 minutes ago", "▲ 20,790"),
            row("2", "CH", "Tom%20%26%20Co", "Tom &amp; Co", "Chanter", 45, "3,758", "290,745", "34 minutes ago", "▼ 1,200"),
            row("3", "CH", "%E7%A5%9EFumi", "神Fumi", "Chanter", 44, "2,896", "186,815", "just now", "–"),
            // A row with no link is no character; one with too few numbers isn't guessed at.
            "<tr><td>4</td><td>nobody</td><td>45</td><td>3,000</td><td>200,000</td></tr><tr><td>5</td><td><a href=\"/c/as/triniel/Half\">Half</a></td><td>45</td><td>3,000</td></tr>"
        )
    }

    #[test]
    fn a_rankings_page_is_read_row_by_row() {
        let rows = characters_from(&ranking(), 51);
        assert_eq!(
            rows.iter().map(|r| (r.rank, r.name.as_str(), r.class.as_str(), r.level, r.gear_score, r.combat_power, r.updated.as_str())).collect::<Vec<_>>(),
            [(51, "Testchanter", "Chanter", 45, 3739, 291_946, "4 minutes ago"), (52, "Tom & Co", "Chanter", 45, 3758, 290_745, "34 minutes ago"), (53, "神Fumi", "Chanter", 44, 2896, 186_815, "just now")]
        );
        assert_eq!(total_from(&ranking()), 24_830);
        // As the page is built: the count in a tag of its own, comments between the texts.
        assert_eq!(total_from("<p class=\"m-0\"><span class=\"text-soft\">Triniel · Chanter</span> ·<!-- --> <span class=\"font-mono\">24,848</span> <!-- -->ranked characters</p><span role=\"status\">Updating 15 characters</span>"), 24_848);
        assert_eq!(total_from("<p>87,017 ranked characters</p>"), 87_017);
        // A page that isn't a ranking has nobody, and says nothing of how many.
        assert!(characters_from("<html><body><p>Not found</p></body></html>", 1).is_empty());
        assert_eq!(total_from("<html></html>"), 0);
    }

    #[test]
    fn a_legions_page_reads_the_same_way() {
        // Its rows have no server cell and a cell of their own for when they were read.
        let page = "<table><tr><th>#</th><th>Character</th><th>Level</th><th>Item level</th><th>Combat power</th><th>Updated</th></tr><tr><td>1</td><td><a href=\"/c/as/triniel/Testsorc\"><span title=\"Sorcerer\">SO</span><span>Testsorc</span><span>Sorcerer</span></a></td><td>45</td><td>3,755</td><td>294,796</td><td>31 minutes ago</td></tr></table>";
        let rows = characters_from(page, 1);
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].name.as_str(), rows[0].class.as_str(), rows[0].level, rows[0].gear_score, rows[0].combat_power, rows[0].updated.as_str()), ("Testsorc", "Sorcerer", 45, 3755, 294_796, "31 minutes ago"));
    }

    #[test]
    fn addresses_are_made_from_what_we_know() {
        assert_eq!(address(2503, None, 1).as_deref(), Some("https://aion2index.com/rankings?region=as&server=2503"));
        assert_eq!(address(2503, Some("Chanter"), 1).as_deref(), Some("https://aion2index.com/rankings?region=as&server=2503&class=chanter"));
        assert_eq!(address(1203, Some(" spiritmaster "), 3).as_deref(), Some("https://aion2index.com/rankings?region=naw&server=1203&class=spiritmaster&page=3"));
        // No further than its last page; a server or a class we don't know is no address.
        assert_eq!(address(2503, None, 900).as_deref(), Some("https://aion2index.com/rankings?region=as&server=2503&page=200"));
        assert!(address(9999, None, 1).is_none() && address(2503, Some("Bard"), 1).is_none() && address(2503, Some("chanter&x=1"), 1).is_none());
        // A legion's page: the server's place and the name, whatever is in it.
        assert_eq!(legion_address(2503, "Teapot").as_deref(), Some("https://aion2index.com/legion/as/triniel/Teapot"));
        assert_eq!(legion_address(2503, "Tom & Co/?").as_deref(), Some("https://aion2index.com/legion/as/triniel/Tom%20%26%20Co%2F%3F"));
        assert!(legion_address(9999, "Teapot").is_none());
        // A server's own page, and the list of them all.
        assert_eq!(servers_address(Some(2503)).as_deref(), Some("https://aion2index.com/servers/as/triniel"));
        assert_eq!(servers_address(None).as_deref(), Some("https://aion2index.com/servers"));
        assert!(servers_address(Some(9999)).is_none());
    }

    #[test]
    fn a_cells_text_and_counts() {
        assert_eq!(pieces("<span>291,946</span><span class=\"m\"> 4 minutes ago </span><svg><path d=\"M0 0\"></path></svg>"), ["291,946", "4 minutes ago"]);
        assert_eq!((count("291,946"), count("45"), count("▲ 20,790"), count(""), count("4 minutes ago")), (Some(291_946), Some(45), None, None, None));
        assert_eq!((decode("Tom%20%26%20Co").as_deref(), decode("%E7%A5%9EFumi").as_deref(), decode("bad%2").as_deref(), decode("%FF").as_deref()), (Some("Tom & Co"), Some("神Fumi"), None, None));
    }
}
