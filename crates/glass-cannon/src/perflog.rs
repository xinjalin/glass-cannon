//! The overlay's performance log: `overlay-perf.log`, in the settings folder.
//!
//! After a long evening the overlay's page has been seen using a whole core, with whatever
//! builds up over the hours not found from outside. So the page (`ui/perf.js`) measures
//! itself and sends a sample now and then ([`perf_note`]); each is one line here, after what
//! the app knows of its own process:
//!
//! ```text
//! 2026-12-24 21:05:09 v0.62.0 up 512 min · 812 handles · 143 MB · {"fps":60,…}
//! ```
//!
//! It holds numbers and widgets' names only: no player's name, no chat, nothing the game
//! sent. It's never sent anywhere; it's there to be looked at (or passed on by hand) when
//! the overlay has become slow. Two files of two megabytes at most, this one and the one
//! before it (`overlay-perf.old.log`): some 16 hours each with a full overlay, so a long
//! evening's start is still there at its end.
//!
//! It isn't urgent and must never be in the way: a command off the main thread, no lock but
//! its own, and a file that can't be written is let be.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use serde_json::Value;
use tauri::State;

use crate::{lock, AppState};

const FILE: &str = "overlay-perf.log";
const OLD_FILE: &str = "overlay-perf.old.log";
/// A sample larger than this isn't one (a full overlay's is a few KB).
const MOST_SAMPLE: usize = 16 * 1024;
/// Past this the file becomes the old one, and a new one starts.
const MOST_FILE: u64 = 2 * 1024 * 1024;

static STARTED: OnceLock<Instant> = OnceLock::new();
/// One line at a time: samples can come on two threads at once.
static WRITING: Mutex<()> = Mutex::new(());

/// The app is starting: what its uptime counts from.
pub fn started() {
    STARTED.get_or_init(Instant::now);
}

/// What the app uses itself, where Windows says.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Process {
    handles: Option<u32>,
    private_bytes: Option<usize>,
}

/// PROCESS_MEMORY_COUNTERS_EX.
#[repr(C)]
#[derive(Default)]
struct MemoryCounters {
    cb: u32,
    page_faults: u32,
    /// Working set and pool sizes, the last of them the private bytes.
    sizes: [usize; 9],
}

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn GetProcessHandleCount(process: isize, count: *mut u32) -> i32;
    fn K32GetProcessMemoryInfo(process: isize, counters: *mut MemoryCounters, cb: u32) -> i32;
}

fn this_process() -> Process {
    let mut handles = 0u32;
    let cb = std::mem::size_of::<MemoryCounters>() as u32;
    let mut memory = MemoryCounters { cb, ..Default::default() };
    // SAFETY: this process's own handle (nothing to close), and each call writes one value
    // of the size it's told into a local.
    let (counted, measured) = unsafe {
        let me = GetCurrentProcess();
        (GetProcessHandleCount(me, &mut handles) != 0, K32GetProcessMemoryInfo(me, &mut memory, cb) != 0)
    };
    Process { handles: counted.then_some(handles), private_bytes: measured.then_some(memory.sizes[8]) }
}

/// A line of the log, without its end; none for a sample that's too large.
fn line(time: &str, up_min: u64, process: Process, sample: &Value) -> Option<String> {
    // (Compact JSON has no line breaks: one in a text is written "\n".)
    let sample = sample.to_string();
    if sample.len() > MOST_SAMPLE {
        return None;
    }
    let mut line = format!("{time} v{} up {up_min} min", env!("CARGO_PKG_VERSION"));
    if let Some(n) = process.handles {
        line += &format!(" · {n} handles");
    }
    if let Some(b) = process.private_bytes {
        line += &format!(" · {} MB", b / (1024 * 1024));
    }
    Some(format!("{line} · {sample}"))
}

/// Adds a line, the file becoming the old one first when it's past `most` bytes.
fn append(dir: &Path, line: &str, most: u64) -> std::io::Result<()> {
    let path = dir.join(FILE);
    if fs::metadata(&path).is_ok_and(|m| m.len() > most) {
        fs::rename(&path, dir.join(OLD_FILE))?;
    }
    // In one write, so a line is never half there.
    OpenOptions::new().create(true).append(true).open(&path)?.write_all(format!("{line}\n").as_bytes())
}

/// Notes a sample the overlay's page took of itself.
#[tauri::command(async)]
pub fn perf_note(app: State<'_, Arc<AppState>>, sample: Value) -> Result<(), String> {
    // With the overlay off its page may still take itself for shown: what it says then isn't
    // how the overlay does in play.
    if !app.hud_shown.load(Ordering::SeqCst) {
        return Ok(());
    }
    let up_min = STARTED.get().map_or(0, |t| t.elapsed().as_secs() / 60);
    let line = line(&meter_core::live::local_time(), up_min, this_process(), &sample).ok_or_else(|| format!("a sample is at most {MOST_SAMPLE} bytes"))?;
    let _one = lock(&WRITING);
    let _ = append(&app.config_dir, &line, MOST_FILE);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicU64;

    fn temp_dir(tag: &str) -> PathBuf {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let d = std::env::temp_dir().join(format!("gc-perflog-{tag}-{}-{}-{n}", std::process::id(), crate::hotkeys::now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_line_has_the_time_the_app_and_the_sample() {
        let sample = json!({ "busy": 0.25, "widgets": { "meter": 12 }, "note": "two\nlines" });
        let v = env!("CARGO_PKG_VERSION");
        let whole = line("2026-12-24 21:05:09", 512, Process { handles: Some(812), private_bytes: Some(143 * 1024 * 1024 + 5) }, &sample).unwrap();
        let (head, json) = whole.split_at(whole.find('{').unwrap());
        assert_eq!(head, format!("2026-12-24 21:05:09 v{v} up 512 min · 812 handles · 143 MB · "));
        // The sample as it was, on the one line.
        assert_eq!(serde_json::from_str::<Value>(json).unwrap(), sample);
        assert!(!whole.contains('\n'));
        // What Windows doesn't say is left out.
        let bare = line("2026-12-24 21:05:09", 0, Process { handles: None, private_bytes: None }, &json!({})).unwrap();
        assert_eq!(bare, format!("2026-12-24 21:05:09 v{v} up 0 min · {{}}"));
    }

    #[test]
    fn this_process_counts_itself() {
        let p = this_process();
        assert!(p.handles.is_some_and(|n| n > 0));
        assert!(p.private_bytes.is_some_and(|b| b > 100 * 1024));
    }

    #[test]
    fn a_sample_over_the_limit_is_refused() {
        let nothing = Process { handles: None, private_bytes: None };
        // (Two quotes around the text.)
        let of = |bytes: usize| Value::String("x".repeat(bytes - 2));
        assert!(line("t", 0, nothing, &of(MOST_SAMPLE)).is_some());
        assert!(line("t", 0, nothing, &of(MOST_SAMPLE + 1)).is_none());
    }

    #[test]
    fn a_full_file_becomes_the_old_one() {
        let dir = temp_dir("rotate");
        let read = |f: &str| fs::read_to_string(dir.join(f)).unwrap_or_default();
        append(&dir, "one", 5).unwrap();
        append(&dir, "two", 5).unwrap();
        assert_eq!((read(FILE).as_str(), read(OLD_FILE).as_str()), ("one\ntwo\n", ""));
        // Eight bytes, over the five: the next line starts a new file.
        append(&dir, "three", 5).unwrap();
        assert_eq!((read(FILE).as_str(), read(OLD_FILE).as_str()), ("three\n", "one\ntwo\n"));
        // And again: the last old one is replaced.
        append(&dir, "four", 5).unwrap();
        assert_eq!((read(FILE).as_str(), read(OLD_FILE).as_str()), ("four\n", "three\n"));
        // A folder that isn't there is an error for the caller to ignore, not a panic.
        assert!(append(&dir.join("none"), "five", 5).is_err());
        fs::remove_dir_all(&dir).ok();
    }
}
