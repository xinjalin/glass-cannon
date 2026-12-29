//! Reading a site's public pages for a window that lists what they say (kisk.app's
//! census for the legions window and its battles for the battles window, aion2index.com's
//! rankings for the character search).
//!
//! A page is asked for only when a window shows its list, under the app's own name, one
//! request at a time, and its text is kept for a while so going back and forth asks
//! nothing. Nothing is sent but the address. The connection is kept between requests; a
//! request that fails at once because the site had closed it, unsent, is made once more on
//! a new one, straight away and in its place (see connection.rs). Nothing else is made
//! again here (the HTTP library itself sends a GET once more when a kept connection is
//! reset under it as it asks, as it always has).
//!
//! Whether a page is still wanted is asked again when its turn comes ([`Still`]): one that
//! waited while its list was left isn't asked for.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::connection::{Connection, Still};
use crate::lock;

/// How long a page read is kept.
const KEEP: Duration = Duration::from_secs(900);
/// The largest page read whole (a server's legions is about 140 KB, a ranking 210 KB, a
/// two-hour siege's coverage 230 KB: a battle several times that still fits).
const PAGE_LIMIT: u64 = 8 << 20;

/// Why a page couldn't be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Miss {
    /// The site has no such page (for the window to say in its own words).
    Missing,
    /// It wasn't asked for: whoever wanted it no longer may, in the words of that check.
    Held(String),
    /// Anything else, in words that name the site.
    Other(String),
}

/// A site's pages: the connection, and each page's text for a while.
pub struct Pages {
    /// The site's name, for the words of an error ("kisk.app").
    site: &'static str,
    line: Connection,
    kept: Mutex<HashMap<String, (Instant, Arc<str>)>>,
    /// One request at a time.
    gate: Mutex<()>,
}

/// The connection's agent: its time limits and the app's own name.
fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("glass-cannon/", env!("CARGO_PKG_VERSION")))
        .build()
}

impl Pages {
    pub fn new(site: &'static str) -> Self {
        Self { site, line: Connection::new(agent), kept: Mutex::new(HashMap::new()), gate: Mutex::new(()) }
    }

    /// A page as last read, if that was a while ago at most.
    fn read_before(&self, url: &str) -> Option<Arc<str>> {
        lock(&self.kept).get(url).filter(|(at, _)| at.elapsed() < KEEP).map(|(_, text)| Arc::clone(text))
    }

    /// A page: as last read, if that was a while ago at most, else asked for, if it's `still`
    /// wanted when its turn comes.
    pub(crate) fn page(&self, url: &str, fresh: bool, still: Still) -> Result<Arc<str>, Miss> {
        if let Some(text) = self.read_before(url).filter(|_| !fresh) {
            return Ok(text);
        }
        let site = self.site;
        let _one = lock(&self.gate);
        // (Someone else may have asked for the same page while this waited its turn.)
        if let Some(text) = self.read_before(url).filter(|_| !fresh) {
            return Ok(text);
        }
        still().map_err(Miss::Held)?;
        // (Uncompressed, and made once more only as connection.rs says, under this gate.)
        let answer = match self.line.get(url).map_err(|e| *e) {
            Ok(a) => a,
            Err(ureq::Error::Status(404, _)) => return Err(Miss::Missing),
            Err(ureq::Error::Status(429, _)) => return Err(Miss::Other(format!("{site} is asking us to slow down: try again in a minute"))),
            Err(ureq::Error::Status(code, _)) => return Err(Miss::Other(format!("{site} answered with an error ({code})"))),
            Err(_) => return Err(Miss::Other(format!("couldn't reach {site}"))),
        };
        let mut body = String::new();
        answer.into_reader().take(PAGE_LIMIT).read_to_string(&mut body).map_err(|_| Miss::Other(format!("{site}'s answer was cut short")))?;
        let text: Arc<str> = body.into();
        let mut kept = lock(&self.kept);
        kept.retain(|_, (at, _)| at.elapsed() < KEEP);
        kept.insert(url.to_string(), (Instant::now(), Arc::clone(&text)));
        Ok(text)
    }

    /// Forgets every page read (the window's switch was turned off).
    pub fn clear(&self) {
        lock(&self.kept).clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two askers at the same moment make one request: the one that waited its turn finds
    /// what the other has read. (The address is one that's nowhere: were it asked, it would
    /// fail.)
    #[test]
    fn a_page_read_while_waiting_isnt_asked_for_again() {
        const URL: &str = "https://kisk.invalid/legions";
        let pages = Arc::new(Pages::new("kisk.app"));
        let first = lock(&pages.gate);
        let waiting = {
            let pages = Arc::clone(&pages);
            std::thread::spawn(move || pages.page(URL, false, &|| Ok(())))
        };
        // (Long enough for it to have looked and be waiting. Were it slower, it would find
        // the page at its first look, and this would prove nothing but fail nothing.)
        std::thread::sleep(Duration::from_millis(150));
        assert!(!waiting.is_finished());
        lock(&pages.kept).insert(URL.into(), (Instant::now(), "a list".into()));
        drop(first);
        assert_eq!(waiting.join().unwrap().as_deref(), Ok("a list"));
        pages.clear();
        assert!(pages.read_before(URL).is_none());
    }

    /// Three lists clicked, and their page left while the first was being answered: the two
    /// still waiting their turn aren't asked for.
    #[test]
    fn what_waits_its_turn_isnt_asked_for_once_its_page_is_left() {
        use std::io::Write;
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let site = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = site.local_addr().unwrap();
        let (shown, asked) = (AtomicBool::new(true), AtomicUsize::new(0));
        let pages = Pages::new("a site on this computer");
        let still = || if shown.load(Ordering::SeqCst) { Ok(()) } else { Err("left".to_string()) };
        let ask = |name: &str| pages.page(&format!("http://{at}/{name}"), false, &still);
        std::thread::scope(|s| {
            let first = s.spawn(|| ask("first"));
            let (mut to, _) = site.accept().unwrap();
            asked.fetch_add(1, Ordering::SeqCst);
            // The first is on its way, so the others wait behind it.
            let rest = [s.spawn(|| ask("second")), s.spawn(|| ask("third"))];
            shown.store(false, Ordering::SeqCst);
            let mut heard = [0; 4096];
            let n = to.read(&mut heard).unwrap();
            assert!(heard[..n].starts_with(b"GET /first "));
            to.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\na list").unwrap();
            drop(to);
            assert_eq!(first.join().unwrap().as_deref(), Ok("a list"));
            for waited in rest {
                assert_eq!(waited.join().unwrap(), Err(Miss::Held("left".into())));
            }
        });
        // Nobody else came to the door.
        site.set_nonblocking(true).unwrap();
        assert!(site.accept().is_err());
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        // What was read before is there whoever asks.
        assert_eq!(ask("first").as_deref(), Ok("a list"));
    }
}
