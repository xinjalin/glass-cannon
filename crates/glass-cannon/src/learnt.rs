//! Bosses the game data doesn't know, learnt from the traffic (a stagger gauge, a berserk
//! time, a middle boss kill: see `Meter::take_learnt_bosses`), kept from one run of the app
//! to the next in `learnt-bosses.json`: a dungeon newer than the data has its kills and wipes
//! from its first pull.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::store;

const FILE: &str = "learnt-bosses.json";

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    /// Their mob types.
    #[serde(default)]
    types: BTreeSet<u32>,
}

pub(crate) struct Learnt {
    saved: Saved,
    /// Where it's kept; None in a replay, which leaves the file as it is.
    path: Option<PathBuf>,
}

impl Learnt {
    /// The bosses learnt so far (none when the file can't be read: it's set aside).
    pub(crate) fn load(dir: &Path, replay: bool) -> Self {
        let path = dir.join(FILE);
        let saved = store::read_json(&path).unwrap_or_default();
        Self { saved, path: (!replay).then_some(path) }
    }

    pub(crate) fn types(&self) -> Vec<u32> {
        self.saved.types.iter().copied().collect()
    }

    /// Adds what the meter has learnt since it was last asked, and saves if any of it is new.
    /// Not while the meter's lock is held: this writes a file.
    pub(crate) fn add(&mut self, types: Vec<u32>) {
        let before = self.saved.types.len();
        self.saved.types.extend(types);
        if self.saved.types.len() == before {
            return;
        }
        if let (Some(path), Ok(json)) = (&self.path, serde_json::to_string(&self.saved)) {
            store::write_atomic(path, json);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU32, Ordering};

    /// An empty folder of the test's own.
    fn temp_dir() -> PathBuf {
        static MADE: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!("learnt-bosses-{}-{}", std::process::id(), MADE.fetch_add(1, Ordering::Relaxed)));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn learnt_bosses_are_there_the_next_time() {
        let dir = temp_dir();
        let mut learnt = Learnt::load(&dir, false);
        assert!(learnt.types().is_empty());
        learnt.add(vec![9_000_002, 9_000_001]);
        learnt.add(vec![9_000_003, 9_000_001]);
        assert_eq!(Learnt::load(&dir, false).types(), [9_000_001, 9_000_002, 9_000_003]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn an_unreadable_file_is_an_empty_one() {
        let dir = temp_dir();
        let path = dir.join(FILE);
        for bad in ["", "{\"types\":[90000", "[1, 2]", "{\"types\":\"none\"}"] {
            fs::write(&path, bad).unwrap();
            let mut learnt = Learnt::load(&dir, false);
            assert!(learnt.types().is_empty(), "{bad}");
            learnt.add(vec![9_000_001]);
            assert_eq!(Learnt::load(&dir, false).types(), [9_000_001], "{bad}");
        }
        // One with nothing of ours in it (or with more than this version knows) is read.
        fs::write(&path, "{\"later\":1}").unwrap();
        assert!(Learnt::load(&dir, false).types().is_empty());
        assert!(path.exists());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn its_written_only_when_something_new_is_learnt() {
        let dir = temp_dir();
        let path = dir.join(FILE);
        let mut learnt = Learnt::load(&dir, false);
        learnt.add(Vec::new());
        assert!(!path.exists());
        learnt.add(vec![9_000_001]);
        assert!(path.exists());
        // Known already: not written again.
        fs::remove_file(&path).unwrap();
        learnt.add(vec![9_000_001]);
        learnt.add(Vec::new());
        assert!(!path.exists());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_replay_reads_it_and_leaves_it_alone() {
        let dir = temp_dir();
        Learnt::load(&dir, false).add(vec![9_000_001]);
        let mut replay = Learnt::load(&dir, true);
        replay.add(vec![9_000_002]);
        assert_eq!(replay.types(), [9_000_001, 9_000_002]);
        assert_eq!(Learnt::load(&dir, false).types(), [9_000_001]);
        fs::remove_dir_all(dir).ok();
    }
}
