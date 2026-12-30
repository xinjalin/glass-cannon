//! The party frames' cleanse marks: which debuffs a cleanse can take off, and a tile's
//! flash when one does (see [`meter_core::cleanse`]).
//!
//! Nothing the game sends or ships says which debuffs a cleanse can take off, so only
//! what's been seen counts: `gamedata/cleansable.json` (from our recordings), and what
//! the app sees a cleanse take off itself while the marks are on, kept in
//! `cleansable-learned.json` in the config folder (saved as soon as something new is
//! learned; it can be forgotten from the frames' settings). A debuff never seen cleansed isn't marked, even
//! where it might well be: a mark that's a guess would send a healer's cleanse to waste.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use meter_core::buffs::{EffectTracker, SkillRemoval};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::AppState;

pub const FILE: &str = "cleansable.json";
pub const LEARNED_FILE: &str = "cleansable-learned.json";
/// A cleanse is told to a tile this long after it (its flash is shorter: the page flashes
/// once for each new one).
pub const FLASH_US: u64 = 2_000_000;

/// The debuffs cleanses were seen to take off in our recordings (`gamedata/cleansable.json`;
/// each entry also says how often, by which cleanses and when, for people reading it).
#[derive(Debug, Default, Clone, Deserialize)]
pub struct Known {
    #[serde(default)]
    effects: HashMap<u32, serde::de::IgnoredAny>,
}

impl Known {
    pub fn contains(&self, effect: u32) -> bool {
        self.effects.contains_key(&effect)
    }
}

/// What the app has seen cleanses take off itself (`cleansable-learned.json`).
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Learned {
    pub effects: BTreeSet<u32>,
}

/// The learned list, read from its file the first time it's wanted, and how far through
/// the meter's skill removals it has read.
#[derive(Debug)]
pub struct Learner {
    loaded: bool,
    learned: Learned,
    /// The last skill removal read ([`SkillRemoval::seq`]).
    seq: u64,
    /// Learned something since it was last saved.
    dirty: bool,
}

static LEARNER: Mutex<Learner> = Mutex::new(Learner::new());

/// The learned list, loaded from `config_dir` if it hasn't been.
pub fn learner(config_dir: &Path) -> MutexGuard<'static, Learner> {
    let mut l = LEARNER.lock().unwrap_or_else(|e| e.into_inner());
    l.load(config_dir);
    l
}

/// The debuffs learned so far (a copy: nothing held). The status effects widget goes by
/// them; learning more is the party frames'.
pub fn learned(config_dir: &Path) -> BTreeSet<u32> {
    learner(config_dir).learned.effects.clone()
}

impl Learner {
    pub const fn new() -> Self {
        Self { loaded: false, learned: Learned { effects: BTreeSet::new() }, seq: 0, dirty: false }
    }

    fn load(&mut self, config_dir: &Path) {
        if !self.loaded {
            self.loaded = true;
            self.learned = crate::store::read_json(&config_dir.join(LEARNED_FILE)).unwrap_or_default();
        }
    }

    /// Whether `effect` is one a cleanse can take off: in the shipped list, or learned.
    pub fn knows(&self, known: &Known, effect: u32) -> bool {
        known.contains(effect) || self.learned.effects.contains(&effect)
    }

    pub fn count(&self) -> usize {
        self.learned.effects.len()
    }

    /// Reads the skill removals since last time, learning each effect a cleanse took off
    /// that wasn't put on by `friend` (you and your party: see
    /// [`meter_core::cleanse::teaches`]) and isn't in `known` already.
    pub fn learn(&mut self, effects: &EffectTracker, known: &Known, friend: impl Fn(u64) -> bool) {
        let (mut next, mut removals) = effects.skill_removals_since(self.seq);
        // A meter started over counts from 1 again: read it from the start.
        if next < self.seq {
            (next, removals) = effects.skill_removals_since(0);
        }
        self.seq = next;
        for r in removals.iter().filter(|r| meter_core::cleanse::teaches(r, &friend)) {
            if !known.contains(r.effect) && self.learned.effects.insert(r.effect) {
                self.dirty = true;
            }
        }
    }

    /// Saves what's been learned, if anything new has been, at once. Held back for a later
    /// save it could be lost for good: that save might never come (the mark turned off, the
    /// frames closed or hidden, the app shut), and something new is rare enough (the
    /// shipped list has 15) that writing the small file each time costs nothing.
    pub fn save_new(&mut self, config_dir: &Path) {
        if !self.dirty {
            return;
        }
        if let Ok(json) = serde_json::to_vec_pretty(&self.learned) {
            crate::store::write_atomic(&config_dir.join(LEARNED_FILE), json);
        }
        self.dirty = false;
    }

    /// Forgets everything learned, the file too; the shipped list stays.
    pub fn forget(&mut self, config_dir: &Path) {
        self.learned = Learned::default();
        self.dirty = false;
        let _ = std::fs::remove_file(config_dir.join(LEARNED_FILE));
    }
}

/// When a cleanse last took something off each one it took something off (ms, by the
/// capture's clock), within [`FLASH_US`] of `now_us`: what a tile flashes for.
pub fn cleansed(removals: &[SkillRemoval], now_us: u64) -> HashMap<u64, u64> {
    let mut out = HashMap::new();
    for r in removals.iter().filter(|r| meter_core::cleanse::is_cleanse(r) && now_us.saturating_sub(r.ts_us) <= FLASH_US) {
        let at = out.entry(r.target).or_insert(0);
        *at = (*at).max(r.ts_us / 1000);
    }
    out
}

/// How many debuffs the app has learned a cleanse takes off (the frames' settings).
#[tauri::command]
pub fn learned_cleanses(app: State<'_, Arc<AppState>>) -> usize {
    learner(&app.config_dir).count()
}

/// Forgets the debuffs the app has learned a cleanse takes off; how many are left (none).
#[tauri::command]
pub fn forget_learned_cleanses(app: State<'_, Arc<AppState>>) -> usize {
    let mut l = learner(&app.config_dir);
    l.forget(&app.config_dir);
    l.count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::buffs::{OPCODE_BUFF_APPLY, OPCODE_BUFF_REMOVE};

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("gc-cleanse-{tag}-{}-{}", std::process::id(), crate::hotkeys::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn varint(mut v: u64, out: &mut Vec<u8>) {
        loop {
            let b = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                out.push(b);
                return;
            }
            out.push(b | 0x80);
        }
    }

    /// An apply of `effect` on `target` from `source`, as the game lays it out.
    fn apply(target: u64, instance: u64, effect: u32, source: u64) -> Vec<u8> {
        let mut m = Vec::new();
        varint(target, &mut m);
        m.push(1);
        m.push(0x13);
        varint(instance, &mut m);
        m.extend(effect.to_le_bytes());
        m.extend(5_000u64.to_le_bytes());
        m.extend(1_800_000_005_000u64.to_le_bytes());
        varint(source, &mut m);
        m.push(1);
        m.extend(1_600_001u32.to_le_bytes());
        m.extend([0; 13]);
        m
    }

    /// `instance` taken off `target` by `skill`, cast by `by`.
    fn removed(target: u64, instance: u64, by: u64, skill: u32) -> Vec<u8> {
        let mut m = Vec::new();
        varint(target, &mut m);
        m.push(1);
        m.push(0x07);
        varint(instance, &mut m);
        m.push(meter_core::buffs::REASON_BY_SKILL);
        varint(by, &mut m);
        m.extend(skill.to_le_bytes());
        m.extend(0u32.to_le_bytes());
        m
    }

    /// Made-up entities: a member, the Cleric cleansing them, a mob, and a friend.
    const MEMBER: u64 = 4001;
    const CLERIC: u64 = 4002;
    const MOB: u64 = 70_001;
    const FRIEND: u64 = 4003;

    fn known() -> Known {
        serde_json::from_str(r#"{ "effects": { "12000161": { "name": "Burn", "seen": 3 } } }"#).unwrap()
    }

    #[test]
    fn the_shipped_list_reads_and_each_is_named_as_the_game_names_it() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata");
        let text = std::fs::read_to_string(dir.join(FILE)).unwrap();
        let list: Known = serde_json::from_str(&text).unwrap();
        assert!(list.contains(12_000_161) && list.contains(12_000_001) && !list.contains(12_000_600));
        let raw: serde_json::Value = serde_json::from_str(&text).unwrap();
        let names: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("effects.json")).unwrap()).unwrap();
        for (id, e) in raw["effects"].as_object().unwrap() {
            assert_eq!(e["name"], names["names"][id], "{id}");
            assert!(e["seen"].as_u64().is_some_and(|n| n > 0), "{id}: how often it was seen");
        }
    }

    #[test]
    fn the_shipped_lists_counts_are_every_recordings_rebuilt_ones_too() {
        // `packet-lab cleanses` over every recorded game flow, the rebuilt sessions' four
        // included: 460 removals taken as cleansable, 16 effects. Leaving out the rebuilt
        // Vakron run loses its Bleed (12000111, one Radiant Recovery) and 14 of the Slows.
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata");
        let raw: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join(FILE)).unwrap()).unwrap();
        let effects = raw["effects"].as_object().unwrap();
        let seen = |id: &str| effects[id]["seen"].as_u64().unwrap();
        assert_eq!(effects.len(), 16);
        assert_eq!(effects.values().map(|e| e["seen"].as_u64().unwrap()).sum::<u64>(), 460);
        assert_eq!((seen("12000111"), seen("12000173"), seen("12000175"), seen("12000161")), (1, 12, 18, 264));
        let source = raw["_source"].as_str().unwrap();
        assert!(source.contains("66 recorded game flows") && source.contains("460 removals"), "{source}");
    }

    #[test]
    fn every_skill_the_details_call_cleansing_is_a_cleanse() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../gamedata");
        let details: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("skill-details.json")).unwrap()).unwrap();
        let cleansing: Vec<u32> = details["skills"]
            .as_object()
            .unwrap()
            .iter()
            .filter(|(_, v)| v["properties"].as_str().is_some_and(|p| p.split('|').any(|x| x.trim() == "Cleansing")))
            .map(|(id, _)| id.parse().unwrap())
            .collect();
        assert_eq!(cleansing.len(), 3);
        assert!(cleansing.iter().all(|s| meter_core::cleanse::is_cleanse_skill(*s)), "{cleansing:?}");
    }

    #[test]
    fn a_cleanse_seen_is_learned_saved_and_forgotten() {
        let dir = temp_dir("learn");
        let known = known();
        let mut t = EffectTracker::default();
        // A Poison from a mob, and a Burn (already known), taken off by a Radiant Recovery;
        // a Slow your friend put on, taken off too (not learned: nothing of your side's).
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply(MEMBER, 1, 12_000_101, MOB));
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply(MEMBER, 2, 12_000_161, MOB));
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply(MEMBER, 3, 12_000_173, FRIEND));
        for i in 1..=3 {
            t.feed(2_000_000, OPCODE_BUFF_REMOVE, &removed(MEMBER, i, CLERIC, 17_120_130));
        }
        let mut l = Learner::new();
        l.load(&dir);
        assert_eq!(l.count(), 0);
        assert!(!l.knows(&known, 12_000_101) && l.knows(&known, 12_000_161));
        l.learn(&t, &known, |e| e == FRIEND);
        assert_eq!(l.learned.effects.iter().copied().collect::<Vec<_>>(), [12_000_101]);
        assert!(l.knows(&known, 12_000_101) && !l.knows(&known, 12_000_173));
        l.save_new(&dir);
        assert!(dir.join(LEARNED_FILE).exists());
        // Something else new seconds later is saved at once too, so nothing is lost when
        // no poll follows (the mark turned off, the frames hidden, the app shut): the
        // learner is left as it is and the next start reads both.
        t.feed(3_000_000, OPCODE_BUFF_APPLY, &apply(MEMBER, 4, 12_000_151, MOB));
        t.feed(3_500_000, OPCODE_BUFF_REMOVE, &removed(MEMBER, 4, CLERIC, 18_120_000));
        l.learn(&t, &known, |_| false);
        l.save_new(&dir);
        drop(l);
        // Read back by the next start.
        let mut again = Learner::new();
        again.load(&dir);
        assert_eq!(again.learned.effects.iter().copied().collect::<Vec<_>>(), [12_000_101, 12_000_151]);
        // Read again, nothing is new: the file isn't written.
        let stamp = std::fs::metadata(dir.join(LEARNED_FILE)).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        again.learn(&t, &known, |e| e == FRIEND);
        again.save_new(&dir);
        assert_eq!(std::fs::metadata(dir.join(LEARNED_FILE)).unwrap().modified().unwrap(), stamp);
        // Forgotten: the file goes, the shipped list stays.
        again.forget(&dir);
        assert!(!dir.join(LEARNED_FILE).exists());
        assert!(!again.knows(&known, 12_000_101) && again.knows(&known, 12_000_161));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_meter_started_over_is_read_from_its_start() {
        let known = Known::default();
        let mut l = Learner::new();
        l.seq = 40;
        let mut t = EffectTracker::default();
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply(MEMBER, 1, 12_000_101, MOB));
        t.feed(2_000_000, OPCODE_BUFF_REMOVE, &removed(MEMBER, 1, CLERIC, 17_120_130));
        l.learn(&t, &known, |_| false);
        assert_eq!((l.seq, l.count()), (1, 1));
    }

    #[test]
    fn a_tile_flashes_for_a_cleanse_only_and_only_just_after() {
        let mut t = EffectTracker::default();
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply(MEMBER, 1, 12_000_101, MOB));
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply(CLERIC, 2, 12_000_001, MOB));
        t.feed(2_000_000, OPCODE_BUFF_REMOVE, &removed(MEMBER, 1, CLERIC, 17_120_130));
        // A Defiance breaking the Cleric's own stun: no cleanse.
        t.feed(2_000_000, OPCODE_BUFF_REMOVE, &removed(CLERIC, 2, CLERIC, 17_240_000));
        let (_, log) = t.skill_removals_since(0);
        assert_eq!(log.len(), 2);
        assert_eq!(cleansed(&log, 2_500_000), HashMap::from([(MEMBER, 2_000)]));
        assert!(cleansed(&log, 2_000_000 + FLASH_US + 1).is_empty());
    }

    #[test]
    fn a_learned_list_from_before_or_damaged_still_reads() {
        let old: Learned = serde_json::from_str("{}").unwrap();
        assert_eq!(old, Learned::default());
        let dir = temp_dir("bad");
        std::fs::write(dir.join(LEARNED_FILE), "not json").unwrap();
        let mut l = Learner::new();
        l.load(&dir);
        assert_eq!(l.count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
