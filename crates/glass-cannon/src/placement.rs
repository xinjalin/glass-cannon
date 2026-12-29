//! Where the windows open: where you last left them. The launcher otherwise opens in the
//! middle of the main screen; the others beside it (or, in game, on the game's screen).
//!
//! Every window's position and size are kept in `windows.json` as you move or resize it
//! (written at most once a second), so they come back next time even after a crash. The size
//! you gave the launcher has an entry of its own there (shell.rs's `SIZE_KEPT`); the pages'
//! own windows have theirs by their labels ("pop-history", "pop-inspect-1": popout.rs).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{Monitor, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow, Window};

use crate::layout::{keep_inside, Rect};
use crate::lock;

const WINDOWS_FILE: &str = "windows.json";

/// Saved in physical pixels.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Placement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Placement {
    /// A place there can be on some desk of screens. (A file edited by hand can say anything,
    /// and the sums done with places are in whole numbers that end somewhere.)
    fn can_be(&self) -> bool {
        const FAR: i32 = 1_000_000;
        let side = |v: u32| (1..=FAR as u32).contains(&v);
        (-FAR..=FAR).contains(&self.x) && (-FAR..=FAR).contains(&self.y) && side(self.width) && side(self.height)
    }
}

/// Every window's last placement, by label.
pub struct Placements {
    path: PathBuf,
    by_label: BTreeMap<String, Placement>,
    changed: bool,
}

impl Placements {
    pub fn load(config_dir: &Path) -> Self {
        let path = config_dir.join(WINDOWS_FILE);
        let mut by_label: BTreeMap<String, Placement> = crate::store::read_json(&path).unwrap_or_default();
        by_label.retain(|_, p| p.can_be());
        Self { path, by_label, changed: false }
    }

    pub fn get(&self, label: &str) -> Option<Placement> {
        self.by_label.get(label).copied()
    }

    pub fn set(&mut self, label: &str, p: Placement) {
        if self.by_label.get(label) != Some(&p) {
            self.by_label.insert(label.into(), p);
            self.changed = true;
        }
    }

    /// What's to be written, and where, if anything moved since the last time.
    fn unsaved(&mut self) -> Option<(PathBuf, Vec<u8>)> {
        if !std::mem::take(&mut self.changed) {
            return None;
        }
        Some((self.path.clone(), serde_json::to_vec_pretty(&self.by_label).ok()?))
    }

    #[cfg(test)]
    fn save_if_changed(&mut self) {
        if let Some((path, json)) = self.unsaved() {
            crate::store::write_atomic(&path, json);
        }
    }
}

/// Writes the file if anything moved since the last time. The places aren't held meanwhile:
/// every step of a window being dragged sets one, on the main thread, and would wait for the
/// disk. (One writing at a time, so an older one never comes last.)
pub fn save(all: &Mutex<Placements>) {
    static WRITING: Mutex<()> = Mutex::new(());
    let _turn = lock(&WRITING);
    let unsaved = lock(all).unsaved();
    if let Some((path, json)) = unsaved {
        crate::store::write_atomic(&path, json);
    }
}

/// Where a window is now (its outside: position and size), if it's showing. A minimised
/// window reports a position far off-screen, and a hidden one isn't anywhere to keep.
pub fn current<R: Runtime>(window: &Window<R>) -> Option<Placement> {
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
        return None;
    }
    let (pos, size) = (window.outer_position().ok()?, window.outer_size().ok()?);
    Some(Placement { x: pos.x, y: pos.y, width: size.width, height: size.height })
}

/// Puts a window back where it was saved, pulled fully onto the screen it's mostly on (a
/// screen can have changed size, or the window been left half off it); with `size`, at its
/// saved size too. False when no screen has it any more.
pub fn restore<R: Runtime>(window: &WebviewWindow<R>, p: Placement, size: bool) -> bool {
    let screens: Vec<(Rect, Rect)> = window.available_monitors().unwrap_or_default().iter().map(|m| (whole(m), crate::settings::work_area(m))).collect();
    let keeps = window.outer_size().ok().filter(|_| !size).map(|now| (now.width as i32, now.height as i32));
    let Some(r) = back_on(&p, keeps, &screens) else { return false };
    if size {
        // Saved as the window's outside; set_size takes the inside, so take off the frame
        // (or the window would grow by it every time it opens).
        let frame = match (window.outer_size(), window.inner_size()) {
            (Ok(o), Ok(i)) => (o.width as i32 - i.width as i32, o.height as i32 - i.height as i32),
            _ => (0, 0),
        };
        let _ = window.set_size(PhysicalSize::new((r.w - frame.0).max(1) as u32, (r.h - frame.1).max(1) as u32));
    }
    let _ = window.set_position(PhysicalPosition::new(r.x, r.y));
    true
}

/// Enough of the window is on some screen to take hold of it.
pub fn on_a_screen<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    let Some(r) = crate::settings::outer_rect(window) else { return false };
    let p = Placement { x: r.x, y: r.y, width: r.w as u32, height: r.h as u32 };
    window.available_monitors().unwrap_or_default().iter().any(|m| overlaps(m, &p))
}

/// Where [`restore`] puts a window saved there, `keeps` being its size if that's to stay as it
/// is. `screens`: each one whole, and what of it the taskbar leaves.
fn back_on(p: &Placement, keeps: Option<(i32, i32)>, screens: &[(Rect, Rect)]) -> Option<Rect> {
    let saved = Rect::new(p.x, p.y, p.width as i32, p.height as i32);
    let (_, area) = screens.iter().filter(|(screen, _)| in_reach(screen, p)).max_by_key(|(_, area)| saved.overlap(area))?;
    let (w, h) = keeps.unwrap_or((saved.w, saved.h));
    Some(keep_inside(Rect::new(p.x, p.y, w, h), *area))
}

fn whole(m: &Monitor) -> Rect {
    let (at, size) = (m.position(), m.size());
    Rect::new(at.x, at.y, size.width as i32, size.height as i32)
}

fn overlaps(m: &Monitor, p: &Placement) -> bool {
    in_reach(&whole(m), p)
}

/// At least 80×40 physical pixels of the window are on this screen.
fn in_reach(screen: &Rect, p: &Placement) -> bool {
    let w = (p.x + p.width as i32).min(screen.x + screen.w) - p.x.max(screen.x);
    let h = (p.y + p.height as i32).min(screen.y + screen.h) - p.y.max(screen.y);
    w >= 80 && h >= 40
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn folder() -> PathBuf {
        static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::env::temp_dir().join(format!("gc-placements-{}-{n}", std::process::id()))
    }

    #[test]
    fn a_place_off_every_screen_isnt_gone_back_to() {
        let screen = crate::layout::Rect::new(1920, 0, 2560, 1440);
        let at = |x, y| Placement { x, y, width: 1000, height: 720 };
        assert!(in_reach(&screen, &at(2000, 100)) && in_reach(&screen, &at(1000, 1000)));
        // On the screen left of it that's gone; a corner left on this one; just in reach.
        assert!(!in_reach(&screen, &at(200, 100)) && !in_reach(&screen, &at(1920 - 950, 0)));
        assert!(in_reach(&screen, &at(1920 - 920, 1400)) && !in_reach(&screen, &at(2000, 1401)));
    }

    /// A screen of 3840 x 2160 at 150% and one of 1920 x 1080 at 100% left of it, taskbars
    /// below: all in physical pixels, as places are.
    #[test]
    fn a_window_comes_back_whole_on_the_screen_it_was_on() {
        let large = (Rect::new(0, 0, 3840, 2160), Rect::new(0, 0, 3840, 2088));
        let small = (Rect::new(-1920, 500, 1920, 1080), Rect::new(-1920, 500, 1920, 1032));
        let both = [large, small];
        let at = |x, y, width, height| Placement { x, y, width, height };
        // Where it was, on either.
        assert_eq!(back_on(&at(300, 200, 1500, 1080), None, &both), Some(Rect::new(300, 200, 1500, 1080)));
        assert_eq!(back_on(&at(-1800, 600, 1000, 720), None, &both), Some(Rect::new(-1800, 600, 1000, 720)));
        // Over both: wholly on the one with most of it.
        assert_eq!(back_on(&at(-300, 600, 1000, 720), None, &both), Some(Rect::new(0, 600, 1000, 720)));
        assert_eq!(back_on(&at(-700, 600, 1000, 720), None, &both), Some(Rect::new(-1000, 600, 1000, 720)));
        // Under the taskbar, or larger than the screen (made on another): as much as there is.
        assert_eq!(back_on(&at(300, 1500, 1500, 1080), None, &both), Some(Rect::new(300, 1008, 1500, 1080)));
        assert_eq!(back_on(&at(-1900, 520, 3000, 1900), None, &[small]), Some(small.1));
        // Only its place is wanted, at the size it has.
        assert_eq!(back_on(&at(3000, 200, 700, 500), Some((1500, 1080)), &both), Some(Rect::new(2340, 200, 1500, 1080)));
        // Its screen has gone, or there's none at all.
        assert_eq!(back_on(&at(-1800, 600, 1000, 720), None, &[large]), None);
        assert_eq!(back_on(&at(300, 200, 1000, 720), None, &[]), None);
    }

    /// Each window by its own label: the pages' windows, the inspect page's by their numbers,
    /// and none of them by the name the old windows had.
    #[test]
    fn a_pages_window_has_a_place_of_its_own() {
        use crate::popout::label;
        use crate::shell::Page;
        let dir = folder();
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(WINDOWS_FILE), r#"{ "history": { "x": 1, "y": 2, "width": 3, "height": 4 } }"#).unwrap();
        let mut p = Placements::load(&dir);
        assert_eq!(p.get(&label(Page::History, 0)), None);
        let at = |n: i32| Placement { x: n, y: 2 * n, width: 900, height: 700 };
        for (n, l) in [label(Page::History, 0), label(Page::Inspect, 1), label(Page::Inspect, 2)].iter().enumerate() {
            p.set(l, at(n as i32));
        }
        p.save_if_changed();
        let again = Placements::load(&dir);
        assert_eq!([again.get("pop-history"), again.get("pop-inspect-1"), again.get("pop-inspect-2")], [Some(at(0)), Some(at(1)), Some(at(2))]);
        assert!(again.get("history").is_some_and(|old| old.width == 3));
        fs::remove_dir_all(dir).ok();
    }

    /// The file is written without the places held, whichever thread moves a window meanwhile;
    /// and once for each change.
    #[test]
    fn places_are_written_with_nobody_kept_waiting() {
        let dir = folder();
        fs::create_dir_all(&dir).unwrap();
        let at = |x: i32| Placement { x, y: 0, width: 900, height: 700 };
        let all = Mutex::new(Placements::load(&dir));
        lock(&all).set("pop-history", at(5));
        save(&all);
        assert_eq!(Placements::load(&dir).get("pop-history"), Some(at(5)));
        // Nothing moved since: the file is let be.
        fs::remove_file(dir.join(WINDOWS_FILE)).unwrap();
        lock(&all).set("pop-history", at(5));
        save(&all);
        assert!(!dir.join(WINDOWS_FILE).exists());
        lock(&all).set("pop-history", at(6));
        save(&all);
        assert_eq!(Placements::load(&dir).get("pop-history"), Some(at(6)));
        fs::remove_dir_all(dir).ok();
        // Let go before the file is touched, and nobody writes it any other way.
        let text = include_str!("placement.rs").replace("\r\n", "\n");
        let body = text.split("pub fn save(").nth(1).unwrap().split("\n}\n").next().unwrap();
        assert!(body.contains("    let unsaved = lock(all).unsaved();\n") && body.matches("lock(all)").count() == 1);
        for other in [include_str!("main.rs"), include_str!("shell.rs")] {
            assert_eq!(other.matches("placement::save(&app.placements)").count(), 1);
        }
    }

    #[test]
    fn a_place_that_cant_be_is_no_place() {
        let dir = folder();
        fs::create_dir_all(&dir).unwrap();
        let places = r#"{
            "pop-history": { "x": 2147483647, "y": 0, "width": 900, "height": 700 },
            "pop-market": { "x": 0, "y": -2147483648, "width": 900, "height": 700 },
            "pop-legions": { "x": 0, "y": 0, "width": 4294967295, "height": 700 },
            "pop-battles": { "x": 0, "y": 0, "width": 900, "height": 0 },
            "pop-analysis": { "x": -3840, "y": 2160, "width": 7680, "height": 700 },
            "launcher size": { "x": 0, "y": 0, "width": 1500, "height": 900 }
        }"#;
        fs::write(dir.join(WINDOWS_FILE), places).unwrap();
        let p = Placements::load(&dir);
        let there: Vec<&str> = p.by_label.keys().map(String::as_str).collect();
        assert_eq!(there, ["launcher size", "pop-analysis"]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn placements_are_kept() {
        let dir = folder();
        fs::create_dir_all(&dir).unwrap();
        let mut p = Placements::load(&dir);
        let target = Placement { x: 600, y: 140, width: 340, height: 220 };
        p.set("target", target);
        p.save_if_changed();
        let again = Placements::load(&dir);
        assert_eq!(again.get("target"), Some(target));
        assert_eq!(again.get("history"), None);
        fs::remove_dir_all(dir).ok();
    }
}
