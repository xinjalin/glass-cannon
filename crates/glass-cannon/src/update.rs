//! The notice that a newer release of the app is on GitHub.
//!
//! What's asked: one address, [`LATEST`] (which leaves drafts and pre-releases out), under the
//! app's name and version. Nothing else goes with it: no cookies, no token, nothing about you
//! or this PC. Of the answer only the release's tag is read, and only a plain "v1.2.3" is
//! taken; the page's address is made here from that ([`Version::page`]), never taken from the
//! answer. Nothing is downloaded or installed: the notice opens the release's page in your
//! browser, on a click ([`open_update_page`]).
//!
//! When: a little after the launcher has first come up ([`launcher`]), and again as it comes
//! up once GitHub's last answer is a day old. Never as the app starts, never on a timer, one
//! request at a time, on a thread of its own. A request that fails says so to nobody and isn't
//! made again before the launcher next comes up; GitHub saying no more (403 or 429) is the
//! last of it in this run.
//!
//! Its switch (settings: "update_lookups", on by itself) has a small file of its own beside
//! the settings ([`FILE`]). Off, nothing is asked and nothing is shown; nor is anything asked
//! in the page walk (walk.rs turns it off) or while a recording is played back.
//!
//! Locks: [`Updates`]' own is held only to look or to note, never during a request, a write
//! or an event.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::{lock, AppState, LAUNCHER};

const LATEST: &str = "https://api.github.com/repos/xinjalin/glass-cannon/releases/latest";
const PAGES: &str = "https://github.com/xinjalin/glass-cannon/releases/tag/";
/// The launcher's page is told what [`update_release`] would answer now, in this event.
const EVENT: &str = "update-release";
pub const FILE: &str = "updates.json";
/// How long after the launcher has come up the request goes out: its page is up by then.
const DELAY: Duration = Duration::from_secs(5);
/// How long an answer stands.
const KEEP: Duration = Duration::from_secs(24 * 60 * 60);
/// The largest answer read (a release's notes are a few kilobytes of it).
const ANSWER_LIMIT: u64 = 1 << 20;

/// The switch, as its file has it. (Named like the other online switches, so that the page
/// walk's test counts it with them.)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Switch {
    pub update_lookups: bool,
}

impl Default for Switch {
    fn default() -> Self {
        Self { update_lookups: true }
    }
}

impl Switch {
    pub fn load(config_dir: &Path) -> Self {
        crate::store::read_json(&config_dir.join(FILE)).unwrap_or_default()
    }
}

/// A release's number, in the order releases come.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Version(u64, u64, u64);

impl Version {
    /// The number in a release's tag: exactly "v1.2.3", as it's written back.
    fn of(tag: &str) -> Option<Self> {
        let mut parts = tag.strip_prefix('v')?.split('.').map(|p| p.parse().ok());
        let version = Self(parts.next()??, parts.next()??, parts.next()??);
        // (Which leaves out a sign, a zero in front, and anything after it.)
        (version.tag() == tag).then_some(version)
    }

    /// The version running.
    fn running() -> Option<Self> {
        Self::of(concat!("v", env!("CARGO_PKG_VERSION")))
    }

    fn tag(self) -> String {
        format!("v{}.{}.{}", self.0, self.1, self.2)
    }

    /// Its release's page.
    fn page(self) -> String {
        format!("{PAGES}{}", self.tag())
    }
}

/// A newer release, as the page is told of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Release {
    /// "0.69.0", as the app's own version is written.
    version: String,
    url: String,
}

/// What came of a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Heard {
    Latest(Version),
    /// An answer, with nothing in it to go by.
    Nothing,
    /// GitHub wants no more of them.
    Stop,
    /// No answer, or one cut short.
    Failed,
}

/// The part of the answer that's read.
#[derive(Deserialize)]
struct Latest {
    tag_name: String,
}

fn builder() -> ureq::AgentBuilder {
    // (No redirects: they'd be an address from the answer.)
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("glass-cannon/", env!("CARGO_PKG_VERSION")))
        .redirects(0)
}

/// The one request.
fn ask(agent: &ureq::Agent, url: &str) -> Heard {
    // Uncompressed, as the app's other reads (pages.rs).
    let answer = match agent.get(url).set("Accept", "application/vnd.github+json").set("Accept-Encoding", "identity").call() {
        Ok(a) if a.status() == 200 => a,
        Err(ureq::Error::Status(403 | 429, _)) => return Heard::Stop,
        Ok(_) | Err(ureq::Error::Status(..)) => return Heard::Nothing,
        Err(ureq::Error::Transport(_)) => return Heard::Failed,
    };
    let mut body = Vec::new();
    if answer.into_reader().take(ANSWER_LIMIT).read_to_end(&mut body).is_err() {
        return Heard::Failed;
    }
    let latest = serde_json::from_slice::<Latest>(&body).ok().and_then(|l| Version::of(&l.tag_name));
    latest.map_or(Heard::Nothing, Heard::Latest)
}

/// What's known of newer releases, and whether to ask.
pub struct Updates {
    file: PathBuf,
    on: AtomicBool,
    /// Nothing is ever asked in this run (the page walk, a recording played back).
    quiet: bool,
    /// The launcher was up when last heard of.
    up: AtomicBool,
    running: Option<Version>,
    known: Mutex<Known>,
}

#[derive(Default)]
struct Known {
    /// A request is on its way, or about to be.
    asking: bool,
    /// When GitHub last answered.
    answered: Option<Instant>,
    /// GitHub wants no more requests: none in this run.
    stopped: bool,
    newer: Option<Version>,
}

impl Updates {
    pub fn new(config_dir: &Path, switch: Switch, quiet: bool) -> Self {
        Self {
            file: config_dir.join(FILE),
            on: AtomicBool::new(switch.update_lookups),
            quiet,
            up: AtomicBool::new(false),
            running: Version::running(),
            known: Mutex::new(Known::default()),
        }
    }

    /// The switch.
    pub fn on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }

    fn may_ask(&self) -> bool {
        self.on() && !self.quiet
    }

    /// The newer release there is, if one's known of and the switch is on.
    fn newer(&self) -> Option<Release> {
        let newer = lock(&self.known).newer;
        newer.filter(|_| self.on()).map(|v| Release { version: v.tag().trim_start_matches('v').into(), url: v.page() })
    }

    /// The launcher is up, or not. True as it comes up.
    fn comes_up(&self, up: bool) -> bool {
        !self.up.swap(up, Ordering::SeqCst) && up
    }

    /// Whether to ask now: true once, until what came of it is noted ([`Self::note`]).
    /// `keep`: how long an answer stands.
    fn begin(&self, keep: Duration) -> bool {
        if !self.may_ask() {
            return false;
        }
        let mut k = lock(&self.known);
        if k.asking || k.stopped || k.answered.is_some_and(|at| at.elapsed() < keep) {
            return false;
        }
        k.asking = true;
        true
    }

    /// Notes what came of a request (None: it wasn't made after all). True if what's known of
    /// a newer release changed.
    fn note(&self, heard: Option<Heard>) -> bool {
        let mut k = lock(&self.known);
        k.asking = false;
        match heard {
            None | Some(Heard::Failed) => false,
            Some(Heard::Stop) => {
                k.stopped = true;
                false
            }
            Some(Heard::Nothing) => {
                k.answered = Some(Instant::now());
                false
            }
            Some(Heard::Latest(latest)) => {
                k.answered = Some(Instant::now());
                let newer = self.running.filter(|&running| latest > running).map(|_| latest);
                std::mem::replace(&mut k.newer, newer) != newer
            }
        }
    }

    /// Makes the request it was decided to make ([`Self::begin`]), if it still may be, and
    /// notes what came of it. True if what's known of a newer release changed.
    fn look(&self, agent: &ureq::Agent, url: &str) -> bool {
        // (The switch may have been turned off since.)
        let heard = self.may_ask().then(|| ask(agent, url));
        self.note(heard)
    }

    /// Sets the switch; saved for next time.
    fn set(&self, on: bool) {
        self.on.store(on, Ordering::SeqCst);
        if let Ok(json) = serde_json::to_vec_pretty(&Switch { update_lookups: on }) {
            crate::store::write_atomic(&self.file, json);
        }
    }
}

/// The launcher can be seen, or not (from `shell::tell`, on the main thread, whenever that's
/// looked at). As it comes up GitHub is asked, if it's time to, on a thread of its own.
pub fn launcher<R: Runtime>(handle: &AppHandle<R>, app: &AppState, up: bool) {
    if !app.updates.comes_up(up) || !app.updates.begin(KEEP) {
        return;
    }
    let own = handle.clone();
    let started = thread::Builder::new().name("update".into()).spawn(move || {
        thread::sleep(DELAY);
        let app = Arc::clone(&own.state::<Arc<AppState>>());
        if app.updates.look(&builder().https_only(true).build(), LATEST) {
            tell(&own);
        }
    });
    if started.is_err() {
        app.updates.note(None);
    }
}

/// Tells the launcher's page what's known now. It's looked at and said in one go on the main
/// thread (at once, if this is it), so that what the page hears last is how things stand: a
/// release found just as the switch goes off isn't said after it.
fn tell<R: Runtime>(handle: &AppHandle<R>) {
    let own = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        let newer = own.state::<Arc<AppState>>().updates.newer();
        let _ = own.emit_to(LAUNCHER, EVENT, newer);
    });
}

/// Sets the switch, and tells the launcher's page: off, there's no notice; on again, what was
/// known before is back. (Turning it on asks nothing: that waits for the launcher to come up.)
pub fn switch<R: Runtime>(handle: &AppHandle<R>, app: &AppState, on: bool) {
    app.updates.set(on);
    tell(handle);
}

/// The newer release there is, if one's known of. (Asks nobody.)
#[tauri::command]
pub fn update_release(app: State<'_, Arc<AppState>>) -> Option<Release> {
    app.updates.newer()
}

/// Opens the newer release's page on GitHub in your browser: the address is made here.
#[tauri::command]
pub fn open_update_page(app: State<'_, Arc<AppState>>) -> Result<(), String> {
    let url = app.updates.newer().ok_or("no newer release is known of")?.url;
    crate::store::open_in_browser(&url)
}

/// Whether GitHub is asked for newer releases at all.
#[tauri::command]
pub fn set_update_lookups(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    switch(&handle, &app, on);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::sync::atomic::AtomicU32;

    const DAY: Duration = KEEP;
    /// An answer is old at once.
    const OLD: Duration = Duration::ZERO;

    /// A folder of the test's own.
    fn folder() -> PathBuf {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let n = COUNT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-update-{}-{}-{n}", std::process::id(), crate::hotkeys::now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// v0.68.0 running, whatever this is. (Its folder is nowhere: only `set` writes.)
    fn updates(on: bool, quiet: bool) -> Updates {
        Updates { running: Some(Version(0, 68, 0)), ..Updates::new(Path::new("nowhere"), Switch { update_lookups: on }, quiet) }
    }

    /// A stand-in for GitHub on this computer.
    struct Site(TcpListener);

    impl Site {
        fn new() -> Self {
            let site = TcpListener::bind("127.0.0.1:0").unwrap();
            site.set_nonblocking(true).unwrap();
            Self(site)
        }

        fn url(&self) -> String {
            format!("http://{}/latest", self.0.local_addr().unwrap())
        }

        /// The next request, answered so; what was asked.
        fn answer(&self, reply: &str) -> String {
            let from = Instant::now();
            let mut to = loop {
                match self.0.accept() {
                    Ok((to, _)) => break to,
                    Err(_) => assert!(from.elapsed() < Duration::from_secs(20), "nobody came"),
                }
                thread::sleep(Duration::from_millis(2));
            };
            to.set_nonblocking(false).unwrap();
            to.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
            let mut asked = Vec::new();
            while !asked.ends_with(b"\r\n\r\n") {
                let mut byte = [0];
                to.read_exact(&mut byte).unwrap();
                asked.push(byte[0]);
            }
            to.write_all(reply.as_bytes()).unwrap();
            String::from_utf8(asked).unwrap()
        }

        fn nobody_else_came(&self) {
            assert!(self.0.accept().is_err(), "one more came");
        }
    }

    fn reply(status: &str, body: &str) -> String {
        format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
    }

    /// One whole go at asking, answered so: whether what's known changed.
    fn go(u: &Updates, site: &Site, reply: &str) -> bool {
        assert!(u.begin(OLD));
        let url = site.url();
        thread::scope(|s| {
            let looks = s.spawn(|| u.look(&builder().build(), &url));
            site.answer(reply);
            looks.join().unwrap()
        })
    }

    #[test]
    fn only_a_plain_tag_is_a_version_and_they_go_by_number() {
        assert_eq!(Version::of("v0.69.0"), Some(Version(0, 69, 0)));
        for junk in ["", "v", "0.69.0", "V0.69.0", "v0.69", "v0.69.0.1", "v0.69.0-beta", "v0.69.0 ", " v0.69.0", "v0.069.0", "v+0.69.0", "v0.-9.0", "v0..0", "vv0.69.0", "v0.69.0/../../x", "v1.2.99999999999999999999999", "v١.٢.٣"] {
            assert_eq!(Version::of(junk), None, "{junk:?}");
        }
        assert!(Version(0, 100, 0) > Version(0, 68, 9) && Version(1, 0, 0) > Version(0, 99, 99) && Version(0, 68, 10) > Version(0, 68, 9));
        assert_eq!(Version(0, 69, 0).page(), "https://github.com/xinjalin/glass-cannon/releases/tag/v0.69.0");
        // This version's own number is one, or no release would ever be newer.
        assert!(Version::running().is_some());
    }

    #[test]
    fn a_newer_release_is_told_by_its_tag_alone() {
        let (u, site) = (updates(true, false), Site::new());
        let body = r#"{ "tag_name": "v0.70.1", "name": "x", "html_url": "https://example.invalid/", "url": "https://example.invalid/", "assets": [] }"#;
        assert!(go(&u, &site, &reply("200 OK", body)));
        let found = u.newer().unwrap();
        assert_eq!(serde_json::to_value(&found).unwrap(), serde_json::json!({ "version": "0.70.1", "url": "https://github.com/xinjalin/glass-cannon/releases/tag/v0.70.1" }));
        // The same again a day later is no news.
        assert!(!go(&u, &site, &reply("200 OK", body)));
        // Taken back, with this one the latest again: that's news too.
        assert!(go(&u, &site, &reply("200 OK", r#"{ "tag_name": "v0.68.0" }"#)));
        assert_eq!(u.newer(), None);
        // An older one never is.
        assert!(!go(&u, &site, &reply("200 OK", r#"{ "tag_name": "v0.9.12" }"#)));
        site.nobody_else_came();
    }

    #[test]
    fn it_sends_the_apps_name_and_nothing_about_you() {
        let site = Site::new();
        let url = site.url();
        let asked = thread::scope(|s| {
            let asks = s.spawn(|| ask(&builder().build(), &url));
            let asked = site.answer(&reply("200 OK", r#"{ "tag_name": "v0.69.0" }"#));
            assert_eq!(asks.join().unwrap(), Heard::Latest(Version(0, 69, 0)));
            asked
        });
        let mut lines = asked.trim_end().split("\r\n");
        assert_eq!(lines.next(), Some("GET /latest HTTP/1.1"));
        let mut sent: Vec<String> = lines.map(|l| l.split_once(": ").map(|(k, v)| format!("{}: {v}", k.to_lowercase())).unwrap()).collect();
        sent.sort();
        let host = url.trim_start_matches("http://").trim_end_matches("/latest");
        let agent = concat!("user-agent: glass-cannon/", env!("CARGO_PKG_VERSION"));
        assert_eq!(sent, ["accept-encoding: identity", "accept: application/vnd.github+json", &format!("host: {host}"), agent]);
    }

    #[test]
    fn a_bad_answer_is_kept_quiet_about() {
        let (u, site) = (updates(true, false), Site::new());
        for body in ["", "not json", "[]", "{}", r#"{ "tag_name": 7 }"#, r#"{ "tag_name": "v0.69.0-rc1" }"#, r#"{ "tag_name": "nightly" }"#] {
            assert!(!go(&u, &site, &reply("200 OK", body)), "{body}");
        }
        for status in ["404 Not Found", "500 Internal Server Error"] {
            assert!(!go(&u, &site, &reply(status, r#"{ "tag_name": "v0.70.0" }"#)), "{status}");
        }
        // Sent elsewhere, it doesn't go.
        let there = Site::new();
        assert!(!go(&u, &site, &format!("HTTP/1.1 302 Found\r\nLocation: {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", there.url())));
        there.nobody_else_came();
        assert_eq!(u.newer(), None);
        // Any answer stands for a day.
        assert!(!u.begin(DAY));
        // One cut short isn't one.
        let u = updates(true, false);
        assert!(!go(&u, &site, "HTTP/1.1 200 OK\r\nContent-Length: 500\r\nConnection: close\r\n\r\n{ \"tag_name\": \"v0.70.0\" }"));
        assert_eq!(u.newer(), None);
        assert!(u.begin(DAY));
    }

    #[test]
    fn it_asks_as_the_launcher_comes_up_once_a_day_and_one_at_a_time() {
        let u = updates(true, false);
        // Up, and still up at the next look; away and back.
        assert!(!u.comes_up(false));
        assert!(u.comes_up(true) && !u.comes_up(true) && !u.comes_up(false) && u.comes_up(true));
        // One at a time.
        assert!(u.begin(DAY) && !u.begin(DAY) && !u.begin(OLD));
        // It failed: again when the launcher next comes up.
        assert!(!u.note(Some(Heard::Failed)));
        assert!(u.begin(DAY));
        // Answered: not for a day.
        assert!(u.note(Some(Heard::Latest(Version(0, 69, 0)))));
        assert!(!u.begin(DAY));
        assert!(u.begin(OLD));
        assert!(!u.note(Some(Heard::Nothing)));
        assert!(!u.begin(DAY));
    }

    #[test]
    fn told_to_stop_it_asks_no_more() {
        for status in ["403 Forbidden", "429 Too Many Requests"] {
            let (u, site) = (updates(true, false), Site::new());
            assert!(!go(&u, &site, &reply(status, "{}")));
            assert!(!u.begin(OLD), "{status}");
        }
    }

    #[test]
    fn off_or_quiet_it_asks_nobody() {
        assert!(!updates(false, false).begin(OLD));
        assert!(!updates(true, true).begin(OLD));
        // Turned off between deciding to ask and asking.
        let (u, site) = (updates(true, false), Site::new());
        assert!(u.begin(OLD));
        u.on.store(false, Ordering::SeqCst);
        assert!(!u.look(&builder().build(), &site.url()));
        site.nobody_else_came();
        // On again, it can.
        u.on.store(true, Ordering::SeqCst);
        assert!(u.begin(DAY));
    }

    #[test]
    fn the_real_request_goes_over_https_only() {
        let site = Site::new();
        assert_eq!(ask(&builder().https_only(true).build(), &site.url()), Heard::Failed);
        site.nobody_else_came();
        assert!(LATEST.starts_with("https://"));
    }

    #[test]
    fn the_switch_is_on_until_turned_off_and_hides_whats_known() {
        let dir = folder();
        assert!(Switch::load(&dir).update_lookups);
        let u = Updates { running: Some(Version(0, 68, 0)), ..Updates::new(&dir, Switch::load(&dir), false) };
        assert!(u.on() && u.note(Some(Heard::Latest(Version(0, 69, 0)))));
        u.set(false);
        assert_eq!((u.on(), u.newer(), Switch::load(&dir)), (false, None, Switch { update_lookups: false }));
        u.set(true);
        assert_eq!((u.newer().unwrap().version.as_str(), Switch::load(&dir)), ("0.69.0", Switch::default()));
        std::fs::remove_dir_all(&dir).ok();
    }
}
