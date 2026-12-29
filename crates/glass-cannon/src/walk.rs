//! The page walk: `--walk-pages` opens every page of the launcher once, then all of them
//! again, and writes down which reported ready (`page-walk.log`, in the settings folder).
//! `scripts/start-check.ps1` reads it.
//!
//! The pages load only when they're first opened, so a start no longer runs what they ask
//! the app as they load; and that's where v0.48.0 froze: a command that never returned, on
//! the main thread, three seconds after the start. Here every page's own questions are
//! asked, on the main thread as always, and a page that doesn't report ready in time fails
//! the walk. The walk itself waits on a thread of its own and asks the window nothing, so it
//! still says what happened when the main thread has stopped.
//!
//! Only on an empty settings folder (the check makes one): it turns off everything that goes
//! online, so no page asks another site for anything, and it would change the settings of
//! whoever ran it on their own.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::mpsc::channel;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::shell::{self, Page};
use crate::store::Settings;
use crate::update::Switch;
use crate::AppState;

pub const FILE: &str = "page-walk.log";
/// How long a page gets to report ready (a CI machine's first page takes seconds), and the
/// launcher's own at the start, while the windows are being made.
const READY_IN: Duration = Duration::from_secs(20);
const START_IN: Duration = Duration::from_secs(60);
/// How long the main thread gets to answer after a page has been looked at.
const ANSWER_IN: Duration = Duration::from_secs(10);
/// How long each page stays up: what it asks for a moment after loading is asked too.
const STAY: Duration = Duration::from_millis(700);
const LOOK_EVERY: Duration = Duration::from_millis(50);
const ROUNDS: usize = 2;

/// Whether the walk may run here: nobody's settings are in the folder. Asked before anything
/// is written there.
pub fn may_run(config_dir: &Path) -> bool {
    !config_dir.join("settings.json").exists()
}

/// Everything that asks another site for something, off: in the settings, and the switch for
/// newer releases, which has a file of its own.
pub fn offline(mut s: Settings, mut updates: Switch) -> (Settings, Switch) {
    s.inspect_lookups = false;
    s.inspect_own = false;
    s.inspect_ahead = false;
    s.legion_lookups = false;
    s.battle_lookups = false;
    s.search_lookups = false;
    s.market_prices = false;
    updates.update_lookups = false;
    (s, updates)
}

/// Walks the pages, on a thread of its own.
pub fn start(handle: AppHandle, app: Arc<AppState>) {
    let started = thread::Builder::new().name("walk".into()).spawn(move || {
        let path = app.config_dir.join(FILE);
        let _ = fs::create_dir_all(&app.config_dir);
        let _ = fs::write(&path, "");
        let say = |line: String| {
            if let Ok(mut f) = fs::OpenOptions::new().append(true).open(&path) {
                let _ = writeln!(f, "{line}");
            }
        };
        let failed = walk(&handle, &app, &say);
        // The last line, whatever happened before it: without it the walk isn't over.
        say(if failed == 0 { format!("done: {} pages, {ROUNDS} times", Page::ALL.len()) } else { format!("failed: {failed}") });
    });
    started.expect("starting the page walk");
}

fn walk(handle: &AppHandle, app: &Arc<AppState>, say: &dyn Fn(String)) -> usize {
    if !until(START_IN, || app.shown.is_ready(Page::Home)) {
        say(format!("FAILED home: the launcher's page wasn't ready {} s after the start", START_IN.as_secs()));
        return 1;
    }
    let mut failed = 0;
    for round in 1..=ROUNDS {
        for page in Page::ALL {
            let from = Instant::now();
            let (h, a) = (handle.clone(), Arc::clone(app));
            let sent = handle.run_on_main_thread(move || shell::visit(&h, &a, page));
            let ready = sent.is_ok() && until(READY_IN, || app.shown.page_showing(page) && app.shown.is_ready(page));
            let took = from.elapsed().as_secs_f64();
            if !ready {
                let why = if answers(handle) { "it never reported ready" } else { "the app stopped answering" };
                say(format!("FAILED {page:?}, round {round}: {why} (after {took:.1} s)"));
                failed += 1;
                if !answers(handle) {
                    return failed;
                }
                continue;
            }
            thread::sleep(STAY);
            if !answers(handle) {
                say(format!("FAILED {page:?}, round {round}: the app stopped answering once it was up"));
                return failed + 1;
            }
            let problems = app.shown.take_problems();
            for (whose, problem) in &problems {
                say(format!("FAILED {whose:?}, round {round}: {problem}"));
            }
            failed += problems.len();
            if problems.is_empty() {
                say(format!("ok {page:?}, round {round}: {took:.2} s"));
            }
        }
    }
    failed
}

/// Whether something comes true in time.
fn until(within: Duration, so: impl Fn() -> bool) -> bool {
    let from = Instant::now();
    loop {
        if so() {
            return true;
        }
        if from.elapsed() >= within {
            return false;
        }
        thread::sleep(LOOK_EVERY);
    }
}

/// Whether the main thread still does what it's asked.
fn answers(handle: &AppHandle) -> bool {
    let (tx, rx) = channel();
    let sent = handle.run_on_main_thread(move || {
        let _ = tx.send(());
    });
    sent.is_ok() && rx.recv_timeout(ANSWER_IN).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_never_runs_on_someones_settings_and_asks_nobody() {
        static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("gc-walk-{}-{}-{n}", std::process::id(), crate::hotkeys::now_ms()));
        fs::create_dir_all(&dir).unwrap();
        assert!(may_run(&dir));
        fs::write(dir.join("settings.json"), "{}").unwrap();
        assert!(!may_run(&dir));
        fs::remove_dir_all(&dir).ok();

        // Whatever is on by itself and goes online is off. (A new switch of that kind has to
        // be added to `offline`: this counts them by their names.)
        let switches = |(s, updates): (Settings, Switch)| {
            let mut all = serde_json::to_value(s).unwrap().as_object().unwrap().clone();
            all.append(&mut serde_json::to_value(updates).unwrap().as_object().unwrap().clone());
            all.retain(|k, v| (k.ends_with("_lookups") || k.ends_with("_prices") || k.starts_with("inspect_")) && *v == true);
            all.into_iter().map(|(k, _)| k).collect::<Vec<String>>()
        };
        assert!(switches((Settings::default(), Switch::default())).iter().any(|k| k == "update_lookups"));
        let on = switches(offline(Settings::default(), Switch::default()));
        assert!(on.is_empty(), "still on: {on:?}");
    }

    #[test]
    fn it_waits_no_longer_than_it_says() {
        let from = Instant::now();
        assert!(!until(Duration::from_millis(120), || false));
        assert!(from.elapsed() < Duration::from_secs(5));
        assert!(until(Duration::ZERO, || true));
    }
}
