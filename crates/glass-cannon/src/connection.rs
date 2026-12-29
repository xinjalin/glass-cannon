//! A site's kept connections, for the readers that keep theirs between requests (the
//! character index in inspect.rs, and the pages of pages.rs), and the one request made
//! again when a kept connection turns out to have been closed under us.
//!
//! Connections are kept so that a request a few seconds or tens of seconds after the last
//! doesn't pay for a new one (about half a second to the character index: see inspect.rs).
//! A site closes a connection that has been quiet a while. The HTTP library (ureq 2) looks
//! at a kept connection before using it and opens a new one if the site closed it, but when
//! the site reset it instead, that look itself fails (its peek at the socket gives an error
//! other than "nothing to read yet"), and the library hands that error back as the
//! request's: a transport error of the I/O kind, in well under a millisecond, without having
//! sent anything and without trying a new connection. The next request would then work.
//!
//! So a request that fails like that ([`again`]: a transport error of the I/O kind that the
//! look can give, a reset or an abort, sooner than [`QUICK`] and than a quarter of the
//! quickest answer these connections have had, on connections that have had an answer
//! before) is made once more, at once, on new connections: the kept ones are let go (they
//! went quiet together), so the second go can't land on another of them. Never more than one
//! more go, never after a failure slow enough to have been a request sent (a new
//! connection's handshake and the request take round trips; the look takes microseconds),
//! never after a time-out or another kind of I/O error (a broken write, a cut-short or
//! garbled answer: those come after sending), never for an HTTP status (the site answered),
//! never for a failure to connect (that was already a new connection). Only plain GETs are
//! made here, so even a request that had somehow been sent would be safe to make twice. The
//! second go is made straight after the first, in its place: nothing is asked ahead, later
//! or on a timer, and the readers' own limits (how many at once, one at a time) hold for it
//! too. (Apart from this, the library itself sends a GET once more when a kept connection is
//! reset under it after the request went out; it always has, and this doesn't change it:
//! that retry takes a new connection, so it's never quick enough to be made a third time.)
//!
//! The cost, and a limit: letting the kept connections go lets go of all of them, the
//! healthy too. Requests already under way on the old ones (the character index is asked
//! three at a time) finish on them, but the connections they would have kept go with the
//! old agent, so the next few requests each pay for a new connection (about half a second
//! to the character index) even where a kept one was still alive. Kept instead, a dead kept
//! connection the second go lands on would fail it too; and they do go quiet together.
//!
//! The connections are shared by requests made at once (the character index is asked a
//! few things at a time): the lock here is held only to take or swap them, never during a
//! request.

use std::io;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::lock;

/// Whether whoever asked for something still may, or why not. Asked with a request's turn
/// taken, just before it's made: one that waited its turn doesn't go out for a page that was
/// left, or with its switch turned off, meanwhile.
pub(crate) type Still<'a> = &'a (dyn Fn() -> Result<(), String> + Sync);

/// A request that fails sooner than this, with a reset or an abort, failed on a kept
/// connection without being sent: looking at a kept connection takes microseconds, while
/// anything sent on a new one takes a handshake and the request, three round trips at the
/// least, and the work of the handshake. Kept to a few milliseconds, under that even for a
/// site (or a scanning proxy) a fraction of a millisecond away; a failure missed by it is
/// only not made again, as before.
pub(crate) const QUICK: Duration = Duration::from_millis(3);

/// Whether a request that failed is made once more on new connections: a transport error
/// of the I/O kind (`kind`) that's a reset or an abort (`io`, the I/O error's own kind: what
/// the library's look at a kept connection can give), `took` from the start of the request
/// to its failure, under [`QUICK`] and under a quarter of `quickest` (the quickest answer
/// these connections have had, if any: no new connection and request can be that quick),
/// on connections that had an answer before (`answered_before`; new ones have none kept to
/// have been closed).
pub(crate) fn again(kind: ureq::ErrorKind, io: Option<io::ErrorKind>, took: Duration, answered_before: bool, quickest: Option<Duration>) -> bool {
    answered_before
        && kind == ureq::ErrorKind::Io
        && matches!(io, Some(io::ErrorKind::ConnectionReset | io::ErrorKind::ConnectionAborted))
        && took < QUICK
        && quickest.is_none_or(|q| took < q / 4)
}

/// [`again`] for an error as the library gives it.
fn again_after(error: &ureq::Error, took: Duration, answered_before: bool, quickest: Option<Duration>) -> bool {
    let io = std::error::Error::source(error).and_then(|s| s.downcast_ref::<io::Error>()).map(io::Error::kind);
    again(error.kind(), io, took, answered_before, quickest)
}

/// A site's connections: an agent (ureq keeps an agent's connections for its next
/// requests), and a new one in its place when a request finds them closed.
pub(crate) struct Connection {
    /// Makes an agent as the reader wants it (time limits, how many connections kept, the
    /// app's name).
    make: fn() -> ureq::Agent,
    kept: Mutex<Kept>,
}

/// The agent in use.
struct Kept {
    agent: ureq::Agent,
    /// Counts the agents made: of requests that fail together, only the first one's lets
    /// the agent go, and the others go again on its new one.
    made: u64,
    /// A request on this agent has had an answer (any answer: a connection may be kept
    /// from it).
    answered: bool,
    /// The quickest answer a request on this agent has had, from its start.
    quickest: Option<Duration>,
}

/// The agent a request is made on, as it was when the request started.
struct Go {
    agent: ureq::Agent,
    made: u64,
    answered: bool,
    quickest: Option<Duration>,
}

impl Connection {
    pub(crate) fn new(make: fn() -> ureq::Agent) -> Self {
        Self { make, kept: Mutex::new(Kept { agent: make(), made: 0, answered: false, quickest: None }) }
    }

    /// A plain GET of `url`, uncompressed (a compressed answer's connection wasn't kept for
    /// the next request): made once, and once more at once if it failed on a closed kept
    /// connection ([`again`]). (The library's error comes boxed: it's large.)
    pub(crate) fn get(&self, url: &str) -> Result<ureq::Response, Box<ureq::Error>> {
        self.asked(|agent| agent.get(url).set("Accept-Encoding", "identity").call(), Instant::now)
    }

    /// A request, made by `send` on the agent it's given, timed by `now`: once, and once
    /// more on a new agent if it failed as [`again`] says.
    fn asked<T>(&self, mut send: impl FnMut(&ureq::Agent) -> Result<T, ureq::Error>, mut now: impl FnMut() -> Instant) -> Result<T, Box<ureq::Error>> {
        let go = self.take();
        let start = now();
        let first = send(&go.agent);
        let took = now().saturating_duration_since(start);
        match first {
            Err(ref e) if again_after(e, took, go.answered, go.quickest) => {
                let go = self.renew(go.made);
                let start = now();
                let second = send(&go.agent);
                let took = now().saturating_duration_since(start);
                self.note(&second, go.made, took);
                second.map_err(Box::new)
            }
            first => {
                self.note(&first, go.made, took);
                first.map_err(Box::new)
            }
        }
    }

    /// The agent in use.
    fn take(&self) -> Go {
        let kept = lock(&self.kept);
        Go { agent: kept.agent.clone(), made: kept.made, answered: kept.answered, quickest: kept.quickest }
    }

    /// The agent `made` let go for a new one (unless another request already did), and the
    /// agent in use after that.
    fn renew(&self, made: u64) -> Go {
        // (Made before the lock is taken, and the old one let go after: nothing but the
        // swap is done under it.)
        let fresh = (self.make)();
        let (old, go) = {
            let mut kept = lock(&self.kept);
            let old = (kept.made == made).then(|| std::mem::replace(&mut *kept, Kept { agent: fresh, made: made + 1, answered: false, quickest: None }));
            (old, Go { agent: kept.agent.clone(), made: kept.made, answered: kept.answered, quickest: kept.quickest })
        };
        drop(old);
        go
    }

    /// A request on agent `made` ended so, `took` after it started: an answer (an HTTP error
    /// is one) marks the agent as having had one, and how quick it was, if it's still the
    /// one in use.
    fn note<T>(&self, said: &Result<T, ureq::Error>, made: u64, took: Duration) {
        if matches!(said, Ok(_) | Err(ureq::Error::Status(..))) {
            let mut kept = lock(&self.kept);
            if kept.made == made {
                kept.answered = true;
                kept.quickest = Some(kept.quickest.map_or(took, |q| q.min(took)));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Nothing here makes a request or waits: the agents are only made, and what a request
    // would have done is said by the tests, as is the time.

    fn agent() -> ureq::Agent {
        ureq::AgentBuilder::new().build()
    }

    fn reset() -> ureq::Error {
        ureq::Error::from(io::Error::new(io::ErrorKind::ConnectionReset, "reset"))
    }

    fn status(code: u16) -> ureq::Error {
        ureq::Error::Status(code, ureq::Response::new(code, "made up", "").unwrap())
    }

    const FAST: Duration = Duration::from_micros(300);

    #[test]
    fn only_a_quick_io_failure_on_kept_connections_goes_again() {
        use io::ErrorKind as Io;
        use ureq::ErrorKind as K;
        let q = Some(Duration::from_millis(180));
        // The fault: the look at a kept connection the site reset.
        assert!(again(K::Io, Some(Io::ConnectionReset), FAST, true, q));
        assert!(again(K::Io, Some(Io::ConnectionAborted), FAST, true, q));
        assert!(again(K::Io, Some(Io::ConnectionReset), QUICK - Duration::from_micros(1), true, q));
        assert!(again(K::Io, Some(Io::ConnectionReset), FAST, true, None));
        // New connections only: nothing kept to have been closed.
        assert!(!again(K::Io, Some(Io::ConnectionReset), FAST, false, q));
        // Slow: it may have been sent, and waited on (a new connection and the request, even
        // a millisecond away, take a few).
        assert!(!again(K::Io, Some(Io::ConnectionReset), QUICK, true, q));
        assert!(!again(K::Io, Some(Io::ConnectionReset), Duration::from_millis(10), true, q));
        assert!(!again(K::Io, Some(Io::ConnectionReset), Duration::from_secs(3), true, q));
        // ...or slower than a quarter of the quickest answer these connections had: a site
        // that close may have had it sent and reset on a new connection.
        let near = Some(Duration::from_micros(800));
        assert!(again(K::Io, Some(Io::ConnectionReset), Duration::from_micros(150), true, near));
        assert!(!again(K::Io, Some(Io::ConnectionReset), Duration::from_micros(250), true, near));
        // A time-out never, however it's timed; nor an I/O error the look can't give: a
        // broken write, an answer cut short or garbled (those come after sending), or one
        // that doesn't say its kind.
        for io in [Io::TimedOut, Io::WouldBlock, Io::BrokenPipe, Io::UnexpectedEof, Io::InvalidData, Io::Other] {
            assert!(!again(K::Io, Some(io), FAST, true, q), "{io:?}");
        }
        assert!(!again(K::Io, None, FAST, true, q));
        // The site answered; or a new connection couldn't be made, or the address is wrong.
        for kind in [K::HTTP, K::ConnectionFailed, K::Dns, K::InvalidUrl, K::UnknownScheme, K::TooManyRedirects, K::BadStatus, K::BadHeader, K::ProxyConnect, K::InsecureRequestHttpsOnly] {
            assert!(!again(kind, Some(Io::ConnectionReset), FAST, true, q), "{kind:?}");
        }
        // Well under one round trip to the character index, and a new connection's handshake
        // and request a millisecond away.
        assert!(QUICK * 50 < Duration::from_millis(185) && QUICK <= Duration::from_millis(3));
    }

    #[test]
    fn errors_are_read_as_the_library_gives_them() {
        assert!(again_after(&reset(), FAST, true, None));
        assert!(!again_after(&ureq::Error::from(io::Error::new(io::ErrorKind::TimedOut, "slow")), FAST, true, None));
        assert!(!again_after(&ureq::Error::from(io::Error::new(io::ErrorKind::UnexpectedEof, "cut short")), FAST, true, None));
        assert!(!again_after(&ureq::Error::from(io::Error::new(io::ErrorKind::InvalidData, "garbled")), FAST, true, None));
        assert!(!again_after(&status(503), FAST, true, None));
        assert!(!again_after(&status(429), FAST, true, None));
    }

    /// A request said by `goes` (one result a go), at the times `clock` gives (two reads a
    /// go): how many goes were made, and on which agents (by when they were made).
    fn run(connection: &Connection, goes: Vec<Result<(), ureq::Error>>, clock: Vec<Instant>) -> (Result<(), Box<ureq::Error>>, Vec<u64>) {
        let mut goes = goes.into_iter();
        let mut clock = clock.into_iter();
        let on = std::cell::RefCell::new(Vec::new());
        let said = connection.asked(
            |_| {
                on.borrow_mut().push(lock(&connection.kept).made);
                goes.next().expect("one go too many")
            },
            || clock.next().expect("the clock read too often"),
        );
        (said, on.into_inner())
    }

    #[test]
    fn a_request_on_closed_kept_connections_goes_once_more_on_new_ones() {
        let c = Connection::new(agent);
        let t = Instant::now();
        // The first request: answered, on the first agent.
        let (said, on) = run(&c, vec![Ok(())], vec![t, t + Duration::from_millis(200)]);
        assert!(said.is_ok() && on == [0]);
        assert!(lock(&c.kept).answered);
        // Later, a request fails at once: made once more, on a new agent.
        let (said, on) = run(&c, vec![Err(reset()), Ok(())], vec![t, t + FAST, t, t + Duration::from_millis(200)]);
        assert!(said.is_ok());
        assert_eq!(on, [0, 1]);
        {
            let k = lock(&c.kept);
            assert!(k.answered && k.made == 1);
        }
        // Both goes failing: no third.
        let (said, on) = run(&c, vec![Err(reset()), Err(reset())], vec![t, t + FAST, t, t + FAST]);
        assert!(said.is_err());
        assert_eq!(on, [1, 2]);
        // The new agent has had no answer: a quick failure on it isn't made again.
        let (said, on) = run(&c, vec![Err(reset())], vec![t, t + FAST]);
        assert!(said.is_err());
        assert_eq!(on, [2]);
        assert!(!lock(&c.kept).answered);
    }

    #[test]
    fn slow_failures_and_answers_are_not_made_again() {
        let c = Connection::new(agent);
        let t = Instant::now();
        assert!(run(&c, vec![Ok(())], vec![t, t]).0.is_ok());
        // Slow: once only, and the connections are kept.
        let (said, on) = run(&c, vec![Err(reset())], vec![t, t + Duration::from_secs(12)]);
        assert!(said.is_err() && on == [0]);
        // An HTTP error is an answer: once only, and it counts as one.
        let (said, on) = run(&c, vec![Err(status(429))], vec![t, t + FAST]);
        assert!(matches!(said.map_err(|e| *e), Err(ureq::Error::Status(429, _))) && on == [0]);
        {
            let k = lock(&c.kept);
            assert!(k.answered && k.made == 0);
        }
    }

    #[test]
    fn the_quickest_answer_is_kept_with_its_agent() {
        let c = Connection::new(agent);
        let t = Instant::now();
        assert!(run(&c, vec![Ok(())], vec![t, t + Duration::from_millis(200)]).0.is_ok());
        assert!(run(&c, vec![Err(status(404))], vec![t, t + Duration::from_millis(150)]).0.is_err());
        assert!(run(&c, vec![Ok(())], vec![t, t + Duration::from_millis(300)]).0.is_ok());
        assert_eq!(lock(&c.kept).quickest, Some(Duration::from_millis(150)));
        // A quick reset: made again, and the new agent starts with none.
        let (said, on) = run(&c, vec![Err(reset()), Err(reset())], vec![t, t + FAST, t, t + FAST]);
        assert!(said.is_err() && on == [0, 1]);
        assert_eq!(lock(&c.kept).quickest, None);
    }

    #[test]
    fn of_requests_failing_together_only_the_first_lets_the_agent_go() {
        let c = Connection::new(agent);
        let t = Instant::now();
        assert!(run(&c, vec![Ok(())], vec![t, t]).0.is_ok());
        // Two requests started on agent 0; the first to fail makes agent 1, and the other,
        // failing after, goes again on agent 1 too, not on a third.
        let a = c.take();
        let b = c.take();
        assert_eq!(c.renew(a.made).made, 1);
        let b2 = c.renew(b.made);
        assert_eq!(b2.made, 1);
        assert!(!b2.answered);
        // An answer to a request on the agent let go doesn't mark the new one.
        c.note(&Ok::<(), ureq::Error>(()), 0, Duration::from_millis(100));
        assert!(!lock(&c.kept).answered);
        c.note(&Ok::<(), ureq::Error>(()), 1, Duration::from_millis(100));
        assert!(lock(&c.kept).answered);
        // No lock is left held.
        assert!(c.kept.try_lock().is_ok());
    }
}
