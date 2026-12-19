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

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::connection::Connection;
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

    /// A page: as last read, if that was a while ago at most, else asked for.
    pub fn page(&self, url: &str, fresh: bool) -> Result<Arc<str>, Miss> {
        if !fresh {
            if let Some((at, text)) = lock(&self.kept).get(url) {
                if at.elapsed() < KEEP {
                    return Ok(Arc::clone(text));
                }
            }
        }
        let site = self.site;
        let _one = lock(&self.gate);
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
