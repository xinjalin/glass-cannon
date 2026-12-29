//! The legions window: the legions of a server and who's in each, as kisk.app's census
//! pages list them (what its users' addons saw in the last 30 days), with the inspect
//! window's eye beside every member.
//!
//! The lists are kisk's, read from its own pages when you ask: the census (every server),
//! a server's legions, a legion's members. One request each, only when the window shows
//! that list, kept for a while so going back and forth asks nothing, and one at a time.
//! Only what a legion list needs is taken from a page: names, counts, classes and combat
//! power. The window says the data is kisk.app's, and opens its page for the rest.
//!
//! This is the second thing the app goes online for (after the inspect window's
//! lookups), and has its own switch (settings → general): off, nothing is asked.
//!
//! The pages are read by the marks their lists are built with (a ranking's rows, each
//! with its link). When kisk changes its pages and nothing can be read, the window says
//! so rather than showing an empty list.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::connection::Still;
use crate::inspect::{region, servers};
use crate::pages::{Miss, Pages};
use crate::shell::{self, Page, Word};
use crate::{lock, AppState};

const SITE: &str = "https://kisk.app";
/// The event the page is told by which legion to open.
const OPEN: &str = "legions-open";

/// A server in the census: where it is, how many characters kisk's users saw there, and
/// its strongest legion.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ServerRow {
    id: u16,
    name: String,
    region: String,
    side: &'static str,
    characters: u64,
    strongest: String,
}

/// A legion in a server's list.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LegionRow {
    name: String,
    members: u64,
    combat_power: u64,
}

/// A member of a legion.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct MemberRow {
    name: String,
    class: String,
    combat_power: u64,
    /// Their level and gear score, and how long ago they were read, where the site read
    /// from says (aion2index does; kisk's census doesn't: 0 and nothing).
    level: u64,
    gear_score: u64,
    updated: String,
}

/// A legion's members, and whose list they are.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Members {
    source: &'static str,
    rows: Vec<MemberRow>,
}

/// Where a legion's members can be read from: kisk.app's census (what its users' addons
/// saw in the last 30 days) or aion2index.com's legion page (the characters it has read
/// from the official pages, with level and gear score). A server's
/// legions are always kisk's: aion2index lists none.
pub const SOURCES: [&str; 2] = ["kisk", "aion2index"];
/// The one read from until you choose: aion2index's members are read from the official
/// pages, so they are the fuller and fresher list.
pub const SOURCE_FIRST: &str = "aion2index";

// ---------------------------------------------------------------- reading kisk's pages

/// The text between `start` and the next `end` after it.
pub(crate) fn between<'a>(s: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let from = s.find(start)? + start.len();
    let len = s[from..].find(end)?;
    Some(&s[from..from + len])
}

/// The text just before `marker`, back to the tag before it ("…<span>142<span class…").
fn before<'a>(s: &'a str, marker: &str) -> Option<&'a str> {
    let head = &s[..s.find(marker)?];
    Some(head.rsplit('>').next().unwrap_or(head).trim())
}

/// A count as the pages write them: "285,446", or a `<data value="30792749">31M</data>`
/// just before the marker.
fn count_before(s: &str, marker: &str) -> u64 {
    let head = &s[..s.find(marker).unwrap_or(0)];
    // The last number given exactly, if the short form ("31M") is what's shown.
    let tail = head.rsplit("<span>").next().unwrap_or(head);
    if let Some(exact) = between(tail, "<data value=\"", "\"").and_then(|v| v.parse().ok()) {
        return exact;
    }
    before(s, marker).map(|t| t.chars().filter(char::is_ascii_digit).collect::<String>()).and_then(|d| d.parse().ok()).unwrap_or(0)
}

/// A name as it's meant: the pages write `&amp;` and the like.
pub(crate) fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let named = [("&amp;", '&'), ("&lt;", '<'), ("&gt;", '>'), ("&quot;", '"'), ("&#39;", '\''), ("&#x27;", '\''), ("&apos;", '\'')];
        if let Some((entity, c)) = named.iter().find(|(e, _)| rest.starts_with(e)) {
            out.push(*c);
            rest = &rest[entity.len()..];
        } else {
            out.push('&');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

/// A name off a page, if it could be one: not empty, not long, no markup.
pub(crate) fn name_of(raw: &str) -> Option<String> {
    if raw.contains(['<', '>']) {
        return None;
    }
    let name = unescape(raw);
    (!name.is_empty() && name.chars().count() <= 48 && !name.chars().any(char::is_control)).then_some(name)
}

/// The rows of a page's ranking: what's between each `<li>` and its `</li>`.
fn rows(page: &str) -> impl Iterator<Item = &str> {
    page.split("<li>").skip(1).filter_map(|chunk| chunk.split("</li>").next())
}

/// A server's legions, from its legions page.
fn legions_from(page: &str) -> Vec<LegionRow> {
    rows(page)
        .filter_map(|row| {
            let link = between(row, "<a href=\"/l/", "</a>")?;
            let name = name_of(link.split("\">").nth(1)?)?;
            Some(LegionRow { name, members: count_before(row, "<span class=\"hidden\"> members"), combat_power: count_before(row, "<span class=\"hidden\"> combat power") })
        })
        .collect()
}

/// A legion's members, from its page.
fn members_from(page: &str) -> Vec<MemberRow> {
    rows(page)
        .filter_map(|row| {
            let link = between(row, "<a href=\"/c/", "</a>")?;
            let name = name_of(link.split("\">").nth(1)?)?;
            let class = before(row, "<span class=\"hidden\"> class").and_then(name_of).unwrap_or_default();
            Some(MemberRow { name, class, combat_power: count_before(row, "<span class=\"hidden\"> combat power"), ..MemberRow::default() })
        })
        .collect()
}

/// Every server, from the census page: each is a link to its own census, with its side,
/// its name, how many characters and its strongest legion.
fn servers_from(page: &str) -> Vec<ServerRow> {
    page.split("<a class=\"server ")
        .skip(1)
        .filter_map(|chunk| {
            let chunk = chunk.split("</a>").next()?;
            let mut path = between(chunk, "href=\"/census/", "\"")?.split('/');
            let (code, key) = (path.next()?, path.next()?);
            // Ours by the region's code and the server's name, as kisk's addresses have them.
            let (id, name) = servers().iter().find(|(id, name)| region(*id).is_some_and(|(c, _)| c == code) && name.to_lowercase() == key)?;
            let strongest = between(chunk, "<small>Strongest legion</small>", "</span>").and_then(name_of).unwrap_or_default();
            Some(ServerRow {
                id: *id,
                name: name.clone(),
                region: region(*id)?.1.to_string(),
                side: if *id < 2000 { "Elyos" } else { "Asmodian" },
                characters: between(chunk, "<data value=\"", "\"").and_then(|v| v.parse().ok()).unwrap_or(0),
                strongest,
            })
        })
        .collect()
}

/// A path's part as an address has it: everything but letters, digits and `-_.~` as %XX.
pub(crate) fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A server's place in kisk's addresses: its region's code and its name in lowercase.
pub(crate) fn place(server: u16) -> Option<String> {
    let (code, _) = region(server)?;
    let (_, name) = servers().iter().find(|(id, _)| *id == server)?;
    Some(format!("{code}/{}", encode(&name.to_lowercase())))
}

/// The server at a place in kisk's addresses ("as" and "triniel"): `place` the other way
/// round, for an address read off one of its pages.
pub(crate) fn server_at(code: &str, name: &str) -> Option<u16> {
    let at = format!("{code}/{name}");
    servers().iter().map(|(id, _)| *id).find(|id| place(*id).as_deref() == Some(at.as_str()))
}

/// The address of the census, of a server's legions, or of one legion.
fn address(server: Option<u16>, legion: Option<&str>) -> Option<String> {
    Some(match (server, legion) {
        (None, _) => format!("{SITE}/census"),
        (Some(s), None) => format!("{SITE}/l/{}", place(s)?),
        (Some(s), Some(l)) => format!("{SITE}/l/{}/{}", place(s)?, encode(l)),
    })
}

// ---------------------------------------------------------------- asking kisk

/// kisk's pages, as read (see `pages.rs`).
pub struct Legions {
    pub(crate) pages: Pages,
}

impl Default for Legions {
    fn default() -> Self {
        Self { pages: Pages::new("kisk.app") }
    }
}

impl Legions {
    /// A page of kisk's: as last read, if that was a while ago at most, else asked for.
    fn page(&self, url: &str, fresh: bool, still: Still) -> Result<Arc<str>, String> {
        self.pages.page(url, fresh, still).map_err(|miss| match miss {
            Miss::Missing => "kisk.app has no such list (nobody's addon has seen it lately)".to_string(),
            Miss::Held(why) | Miss::Other(why) => why,
        })
    }

    fn servers(&self, fresh: bool, still: Still) -> Result<Vec<ServerRow>, String> {
        let page = self.page(&address(None, None).ok_or("no census")?, fresh, still)?;
        Some(servers_from(&page)).filter(|s| !s.is_empty()).ok_or_else(changed)
    }

    fn legions(&self, server: u16, fresh: bool, still: Still) -> Result<Vec<LegionRow>, String> {
        let page = self.page(&address(Some(server), None).ok_or("pick a server")?, fresh, still)?;
        let legions = legions_from(&page);
        // A server nobody's addon has seen has a page with no rows: that's none, not a change.
        if legions.is_empty() && !page.contains("legions</h2>") {
            return Err(changed());
        }
        Ok(legions)
    }

    fn members(&self, server: u16, legion: &str, fresh: bool, still: Still) -> Result<Vec<MemberRow>, String> {
        let page = self.page(&address(Some(server), Some(legion)).ok_or("pick a server")?, fresh, still)?;
        Some(members_from(&page)).filter(|m| !m.is_empty()).ok_or_else(changed)
    }
}

fn changed() -> String {
    "kisk.app's page isn't laid out as it was: the app needs an update to read it".into()
}

// ---------------------------------------------------------------- the window's commands

/// What the window starts from.
#[derive(Serialize)]
pub struct Setup {
    /// Legion lists are on (settings → general).
    enabled: bool,
    /// The window is up. Its page loads with the app, hidden, and asks kisk.app for
    /// nothing until this says someone is looking.
    showing: bool,
    /// Members can be looked up (the eye; the inspect window's own switch).
    inspect: bool,
    /// Your character's server, when the meter has seen it (now, or before).
    your_server: Option<u16>,
    /// Where a legion's members are read from, and the choices (see [`SOURCES`]).
    members_from: String,
    sources: [&'static str; 2],
    /// Every server we know, to name a server with before the census has been read.
    servers: Vec<Known>,
}

/// A server we know, for a window to name servers with.
#[derive(Serialize)]
pub(crate) struct Known {
    id: u16,
    name: &'static str,
    region: &'static str,
    side: &'static str,
}

/// Every server we know (the legions and battles windows' lists of them).
pub(crate) fn known() -> Vec<Known> {
    servers().iter().filter_map(|(id, name)| Some(Known { id: *id, name: name.as_str(), region: region(*id)?.1, side: if *id < 2000 { "Elyos" } else { "Asmodian" } })).collect()
}

#[tauri::command]
pub fn legions_setup(app: State<'_, Arc<AppState>>) -> Setup {
    let your_server = crate::inspect::your_server(&app);
    // Not yet for a page that's about to be told which legion to open: it would ask for your
    // own server's list first, which nobody asked to see.
    let showing = app.shown.page_showing(Page::Legions) && !app.shown.waits(Page::Legions, OPEN);
    let s = lock(&app.settings);
    Setup {
        enabled: s.legion_lookups,
        showing,
        inspect: s.inspect_lookups,
        your_server,
        members_from: s.legion_members.clone(),
        sources: SOURCES,
        servers: known(),
    }
}

/// A legion's name as one can be asked for: some text, of a name's length.
pub(crate) fn legion_name(legion: &str) -> Option<&str> {
    Some(legion).filter(|l| !l.is_empty() && l.chars().count() <= 48 && !l.chars().any(char::is_control))
}

/// A legion for the window to show: its server's list, with the legion open.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct Wanted {
    server: u16,
    legion: String,
}

/// What a click on a character's legion asks the window for, if it can be asked.
fn wanted(server: u16, legion: &str) -> Result<Wanted, String> {
    if region(server).is_none() {
        return Err("pick a server".into());
    }
    let legion = legion_name(legion).ok_or("that isn't a legion's name")?.to_string();
    Ok(Wanted { server, legion })
}

/// Shows the legions page; with a server and a legion (a click on a character's legion in
/// the inspect page, or on a battle's), on that legion.
#[tauri::command]
pub fn open_legions(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow, server: Option<u16>, legion: Option<String>) -> Result<(), String> {
    let (Some(server), Some(legion)) = (server, legion) else {
        return shell::open(&handle, &app, &from, Page::Legions, None, true);
    };
    allowed(&app)?;
    let wanted = wanted(server, &legion)?;
    // The page asks kisk.app for the server's legions and the legion's members: your click.
    shell::open(&handle, &app, &from, Page::Legions, Some(Word::new(OPEN, wanted)), false)
}

fn allowed(app: &AppState) -> Result<(), String> {
    if lock(&app.settings).legion_lookups {
        Ok(())
    } else {
        Err("legion lists are off (settings → general)".into())
    }
}

/// Whether the lists' sites may be asked: the lists on, and their page there to be seen.
/// Asked by each command as it starts, and again just before a request of its goes out.
fn may_ask(app: &AppState) -> Result<(), String> {
    allowed(app)?;
    app.shown.must_show(Page::Legions)
}

/// Every server in kisk's census.
#[tauri::command]
pub async fn legions_servers(app: State<'_, Arc<AppState>>, fresh: bool) -> Result<Vec<ServerRow>, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    tauri::async_runtime::spawn_blocking(move || app.legions.servers(fresh, &|| may_ask(&app))).await.map_err(|e| e.to_string())?
}

/// A server's legions.
#[tauri::command]
pub async fn legions_list(app: State<'_, Arc<AppState>>, server: u16, fresh: bool) -> Result<Vec<LegionRow>, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    tauri::async_runtime::spawn_blocking(move || app.legions.legions(server, fresh, &|| may_ask(&app))).await.map_err(|e| e.to_string())?
}

/// A legion's members.
#[tauri::command]
pub async fn legions_members(app: State<'_, Arc<AppState>>, server: u16, legion: String, fresh: bool, source: Option<String>) -> Result<Members, String> {
    let app = Arc::clone(&app);
    may_ask(&app)?;
    if legion_name(&legion).is_none() {
        return Err("that isn't a legion's name".into());
    }
    // From the site chosen in the settings, unless the window asks for one by name (a
    // legion kisk doesn't list, read from aion2index on a click).
    let source = source.unwrap_or_else(|| lock(&app.settings).legion_members.clone());
    let source = SOURCES.iter().copied().find(|s| *s == source).ok_or("no such source")?;
    tauri::async_runtime::spawn_blocking(move || {
        let rows = if source == SOURCES[1] {
            let read = app.ranks.legion(server, &legion, fresh, &|| may_ask(&app))?;
            read.into_iter().map(|r| MemberRow { name: r.name, class: r.class, combat_power: r.combat_power, level: r.level, gear_score: r.gear_score, updated: r.updated }).collect()
        } else {
            app.legions.members(server, &legion, fresh, &|| may_ask(&app))?
        };
        Ok(Members { source, rows })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Where a legion's members are read from (see [`SOURCES`]).
#[tauri::command]
pub fn set_legion_members(handle: AppHandle, app: State<'_, Arc<AppState>>, source: String) -> Result<(), String> {
    if !SOURCES.contains(&source.as_str()) {
        return Err(format!("no such source: {source}"));
    }
    {
        let mut s = lock(&app.settings);
        s.legion_members.clone_from(&source);
        s.save(&app.config_dir);
    }
    // The legions window reads the legions it has open again, from the other site.
    let _ = handle.emit("legions-source", source);
    Ok(())
}

/// Opens kisk.app's own page for what the window shows (the census, a server's legions or
/// a legion) in your browser: the address is made here, from a server we know.
#[tauri::command]
pub fn open_kisk(server: Option<u16>, legion: Option<String>) -> Result<(), String> {
    let url = address(server, legion.as_deref().and_then(legion_name)).ok_or("no such page")?;
    crate::store::open_in_browser(&url)
}

/// Whether legion lists can be asked for at all.
#[tauri::command]
pub fn set_legion_lookups(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    {
        let mut s = lock(&app.settings);
        s.legion_lookups = on;
        s.save(&app.config_dir);
    }
    if !on {
        app.legions.pages.clear();
    }
    let _ = handle.emit("legions-changed", on);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_legion_to_show_needs_a_server_we_know_and_a_name() {
        assert_eq!(wanted(2503, "Teapot"), Ok(Wanted { server: 2503, legion: "Teapot".into() }));
        // As the page hears it.
        assert_eq!(serde_json::to_value(wanted(2503, "Tom & Co").unwrap()).unwrap(), serde_json::json!({ "server": 2503, "legion": "Tom & Co" }));
        assert!(wanted(9999, "Teapot").is_err());
        assert!(wanted(2503, "").is_err() && wanted(2503, "line\nbreak").is_err() && wanted(2503, &"x".repeat(49)).is_err());
        assert!(wanted(2503, &"x".repeat(48)).is_ok());
    }

    /// A server's legions page, cut to what its list is made of (made-up legions).
    const LEGIONS_PAGE: &str = r#"<div class="heading" id="legions"><h2>3 legions</h2></div><ol class="ranking" style="--columns:2"><li class="cols" aria-hidden="true"><span></span><span></span><span>Members</span><span>Combat power</span></li><li><span class="rank">1</span><b><a href="/l/as/triniel/Pancake">Pancake</a></b><span>142<span class="hidden"> members</span></span><span><data value="30792749" title="30,792,749">31M</data><span class="hidden"> combat power</span></span><i style="width:calc((100% - 60px) * 1.000)"></i></li><li><span class="rank">2</span><b><a href="/l/as/triniel/Tom%20%26%20Co">Tom &amp; Co</a></b><span>1,204<span class="hidden"> members</span></span><span>989,120<span class="hidden"> combat power</span></span><i></i></li><li><span class="rank">3</span><b><a href="/l/as/triniel/%E6%9E%81%E9%81%93">极道</a></b><span>1<span class="hidden"> members</span></span><span><data value="36000" title="36,000">36k</data><span class="hidden"> combat power</span></span></li></ol>"#;

    const MEMBERS_PAGE: &str = r#"<section class="tally"><div class="panel"><b>2</b><span class="note">members in 30 days</span></div></section><h2>Members</h2><ol class="ranking" style="--columns:2"><li class="cols" aria-hidden="true"><span></span><span></span><span>Class</span><span>Combat power</span></li><li><span class="rank">1</span><b><a href="/c/as/triniel/Testsorc">Testsorc</a></b><span>Sorcerer<span class="hidden"> class</span></span><span>285,446<span class="hidden"> combat power</span></span><i style="width:1px"></i></li><li><span class="rank">2</span><b><a href="/c/as/triniel/Testchanter">Testchanter</a></b><span>Chanter<span class="hidden"> class</span></span><span><data value="1266297" title="1,266,297">1.3M</data><span class="hidden"> combat power</span></span></li></ol>"#;

    const CENSUS_PAGE: &str = r#"<div class="servers"><div><a class="server elyos" href="/census/naw/vaizel"><span class="what"><b>Vaizel</b><span class="facets"><span class="facet"><small>Most played</small> Chanter</span> <span class="facet"><small>Strongest legion</small> Pancake</span></span></span><b><data value="27165" title="27,165">27k</data><span class="hidden"> characters</span></b><i></i></a><a class="server asmodian" href="/census/as/triniel"><span class="what"><b>Triniel</b><span class="facets"><span class="facet"><small>Strongest legion</small> Tom &amp; Co</span></span></span><b><data value="8100" title="8,100">8.1k</data></b></a><a class="server elyos" href="/census/zz/nowhere"><b>Nowhere</b></a></div></div>"#;

    #[test]
    fn a_servers_legions_are_read_from_its_page() {
        let legions = legions_from(LEGIONS_PAGE);
        assert_eq!(legions.len(), 3, "the header row isn't one");
        assert_eq!(legions[0], LegionRow { name: "Pancake".into(), members: 142, combat_power: 30_792_749 });
        // A name with a mark the page writes another way; counts written out with commas.
        assert_eq!(legions[1], LegionRow { name: "Tom & Co".into(), members: 1204, combat_power: 989_120 });
        assert_eq!((legions[2].name.as_str(), legions[2].members, legions[2].combat_power), ("极道", 1, 36_000));
        assert!(legions_from("<main>something else entirely</main>").is_empty());
    }

    #[test]
    fn a_legions_members_are_read_from_its_page() {
        let members = members_from(MEMBERS_PAGE);
        assert_eq!(members, [MemberRow { name: "Testsorc".into(), class: "Sorcerer".into(), combat_power: 285_446, ..MemberRow::default() }, MemberRow { name: "Testchanter".into(), class: "Chanter".into(), combat_power: 1_266_297, ..MemberRow::default() }]);
        // A legions page has no members, and the other way round.
        assert!(members_from(LEGIONS_PAGE).is_empty() && legions_from(MEMBERS_PAGE).is_empty());
    }

    #[test]
    fn the_census_names_the_servers_we_know() {
        let found = servers_from(CENSUS_PAGE);
        // A server we have no ID for is left out.
        assert_eq!(found.len(), 2);
        assert_eq!((found[0].id, found[0].name.as_str(), found[0].region.as_str(), found[0].side, found[0].characters, found[0].strongest.as_str()), (1203, "Vaizel", "NA West", "Elyos", 27_165, "Pancake"));
        assert_eq!((found[1].id, found[1].side, found[1].strongest.as_str()), (2503, "Asmodian", "Tom & Co"));
    }

    #[test]
    fn addresses_are_made_from_servers_we_know() {
        assert_eq!(address(None, None).as_deref(), Some("https://kisk.app/census"));
        assert_eq!(address(Some(2503), None).as_deref(), Some("https://kisk.app/l/as/triniel"));
        assert_eq!(address(Some(1203), Some("Tom & Co/..")).as_deref(), Some("https://kisk.app/l/naw/vaizel/Tom%20%26%20Co%2F.."));
        assert_eq!(address(Some(2503), Some("极道")).as_deref(), Some("https://kisk.app/l/as/triniel/%E6%9E%81%E9%81%93"));
        assert_eq!((address(Some(9999), None), address(Some(0), Some("x"))), (None, None));
        // Names that couldn't be one aren't taken off a page.
        assert_eq!((name_of("  A &lt;3 B "), name_of(""), name_of(&"x".repeat(60)), name_of("a<b>")), (Some("A <3 B".into()), None, None, None));
        assert_eq!(unescape("Fish &amp; Chips &#39;n&#x27; &unknown; &"), "Fish & Chips 'n' &unknown; &");
    }
}
