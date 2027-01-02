//! Boss scripts (`gamedata/boss-scripts.json`): what our recordings proved of when a boss
//! casts what: the marks of its HP its big casts come at, how long each of its moves takes,
//! which cast announces or always follows another, and which comes back after how long.
//!
//! Only the data and its reading: what the boss timers make of it is theirs to say. An
//! entry that makes no sense is left out by itself, so one slip costs one row, and a file
//! that doesn't read at all means no scripts.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::Value;

/// The file as it is: [`Self::scripts`] makes of it what each mob type's script is. Each
/// boss is read by itself, so one that doesn't read leaves the others.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct ScriptFile {
    #[serde(default)]
    bosses: Vec<Value>,
}

/// What one mob type (a boss in one mode) is known to do.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Script {
    pub boss_type: u32,
    /// Copied from the boss's other mode, and not checked in this one.
    pub taken_over: bool,
    /// Seconds from a move's start to the next move's. A cast without one is no move: a
    /// helper's, or one that goes on beside what the boss is doing.
    pub lengths: HashMap<u32, f64>,
    /// The move that always follows this one (only a stagger comes between). They make no
    /// circle in the shipped file.
    pub chains: HashMap<u32, u32>,
    /// Moves with one of two followers.
    pub forks: HashMap<u32, Fork>,
    /// Moves that may be made once more right after themselves, when the one they follow began
    /// with the boss's HP at or under this (%). Nothing we have tells when, so until the second
    /// is made nobody knows when the boss is free.
    pub repeats: HashMap<u32, f32>,
    /// Set pieces: the boss does nothing else until they're over.
    pub blocks: Vec<Block>,
    /// How many ordinary moves the boss makes after a stagger before a cast that is due.
    pub after_stagger: u8,
    /// Its casts, those with the right of way first.
    pub casts: Vec<Cast>,
}

/// A cast the boss timers have a row for. Just one of `at_hp`, `from`, `again` and
/// `opening` says when it comes.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cast {
    /// Any of these is this cast.
    pub skills: Vec<u32>,
    /// Which use in the pull, from 1. None: every later one (`again`), or every one (`from`).
    pub nth: Option<u8>,
    /// It comes at the first free moment once the boss's HP is at or under this, in percent.
    pub at_hp: Option<f32>,
    /// And not sooner than this.
    pub after: Option<After>,
    /// It comes a fixed time after one of these began.
    pub from: Vec<From>,
    /// Casts that announce it, once its time has come.
    pub lead: Vec<Lead>,
    /// It can be used again so long after its last use.
    pub again: Option<Again>,
    pub say: Say,
    /// The first of a pull, at about the same second each time.
    pub opening: bool,
    /// No row unless you turn its timer on.
    pub off: bool,
}

/// Not sooner than `s` seconds after the last of these began.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct After {
    pub skills: Vec<u32>,
    pub s: f64,
}

/// Once one of these is cast, the announced cast comes `s` seconds later.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Lead {
    pub skills: Vec<u32>,
    pub s: f64,
    /// Made as the boss's first move after a stagger, it announces nothing.
    #[serde(default)]
    pub not_after_stagger: bool,
}

/// `s` seconds after one of these began (its `nth` use, when given), unless the boss begins
/// a move that isn't in `via`, when given.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct From {
    pub skills: Vec<u32>,
    #[serde(default)]
    pub nth: Option<u8>,
    pub s: f64,
    #[serde(default)]
    pub via: Option<Vec<u32>>,
}

/// Ready again `s` seconds after its last use began.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Again {
    pub s: f64,
    pub pick: Pick,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Pick {
    /// Taken at the first free moment once it's ready.
    First,
    /// Taken whenever, once it's ready.
    Any,
}

/// Whether the second it comes at can be said once its time has come.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Say {
    #[default]
    Count,
    /// It comes, but not at the first free moment; or (`again`) not for a good while after
    /// it's ready.
    Soon,
}

/// What follows a move: `then` if `s` seconds have passed since the last of `skills` began,
/// else `other`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Fork {
    pub skills: Vec<u32>,
    pub s: f64,
    pub then: u32,
    pub other: u32,
}

/// From the `nth` cast of `skill` on, the boss is busy for `s` seconds.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Block {
    pub skill: u32,
    pub nth: u8,
    pub s: f64,
}

/// A boss as the file has it: its modes, and what it does in all of them or in some.
#[derive(Deserialize)]
struct RawBoss {
    modes: Vec<RawMode>,
    #[serde(default)]
    lengths: HashMap<u32, f64>,
    #[serde(default)]
    chains: HashMap<u32, u32>,
    #[serde(default)]
    forks: HashMap<u32, Value>,
    #[serde(default)]
    repeats: HashMap<u32, f32>,
    #[serde(default)]
    blocks: Vec<Value>,
    #[serde(default)]
    after_stagger: u8,
    #[serde(default)]
    casts: Vec<Value>,
}

#[derive(Deserialize)]
struct RawMode {
    #[serde(rename = "type")]
    boss_type: u32,
    #[serde(default)]
    taken_over: bool,
}

/// Something that may hold in some of a boss's modes only.
#[derive(Deserialize)]
struct Typed<T> {
    /// The mob types it holds for (none given: all of the boss's).
    #[serde(default)]
    types: Option<Vec<u32>>,
    #[serde(flatten)]
    what: T,
}

impl<T> Typed<T> {
    fn is_for(&self, boss_type: u32) -> bool {
        self.types.as_ref().is_none_or(|t| t.contains(&boss_type))
    }
}

#[derive(Deserialize)]
struct RawCast {
    skills: Vec<u32>,
    #[serde(default)]
    nth: Option<u8>,
    #[serde(default)]
    at_hp: Option<f32>,
    #[serde(default)]
    after: Option<After>,
    #[serde(default)]
    from: Vec<From>,
    #[serde(default)]
    lead: Vec<Typed<Lead>>,
    #[serde(default)]
    again: Option<Again>,
    #[serde(default)]
    say: Say,
    #[serde(default)]
    opening: bool,
    #[serde(default)]
    off: bool,
}

impl ScriptFile {
    /// Each mob type's script, with what holds for that type only. A type two bosses claim
    /// is the first's.
    pub fn scripts(self) -> BTreeMap<u32, Arc<Script>> {
        let mut all = BTreeMap::new();
        for boss in self.bosses.into_iter().filter_map(read::<RawBoss>) {
            let blocks: Vec<Typed<Block>> = boss.blocks.into_iter().filter_map(read).filter(|b: &Typed<Block>| b.what.nth > 0 && above_zero(b.what.s)).collect();
            let casts: Vec<Typed<RawCast>> = boss.casts.into_iter().filter_map(read).filter(|c: &Typed<RawCast>| c.what.makes_sense()).collect();
            let forks: HashMap<u32, Fork> = boss.forks.into_iter().filter_map(|(skill, f)| Some((skill, read::<Fork>(f).filter(|f| timed(&f.skills, f.s))?))).collect();
            let repeats: HashMap<u32, f32> = boss.repeats.into_iter().filter(|(_, hp)| *hp > 0.0 && *hp <= 100.0).collect();
            let lengths: HashMap<u32, f64> = boss.lengths.into_iter().filter(|(_, s)| above_zero(*s)).collect();
            for mode in boss.modes {
                let boss_type = mode.boss_type;
                all.entry(boss_type).or_insert_with(|| {
                    Arc::new(Script {
                        boss_type,
                        taken_over: mode.taken_over,
                        lengths: lengths.clone(),
                        chains: boss.chains.clone(),
                        forks: forks.clone(),
                        repeats: repeats.clone(),
                        blocks: blocks.iter().filter(|b| b.is_for(boss_type)).map(|b| b.what).collect(),
                        after_stagger: boss.after_stagger,
                        casts: casts.iter().filter(|c| c.is_for(boss_type)).map(|c| c.what.for_type(boss_type)).collect(),
                    })
                });
            }
        }
        all
    }
}

impl RawCast {
    /// Whether it says what it is, one way when it comes, and only times and marks there can
    /// be.
    fn makes_sense(&self) -> bool {
        let ways = [self.at_hp.is_some(), !self.from.is_empty(), self.again.is_some(), self.opening];
        !self.skills.is_empty()
            && ways.iter().filter(|w| **w).count() == 1
            && self.nth != Some(0)
            && self.at_hp.is_none_or(|hp| hp > 0.0 && hp <= 100.0)
            && self.after.as_ref().is_none_or(|a| timed(&a.skills, a.s))
            && self.from.iter().all(|f| timed(&f.skills, f.s) && f.nth != Some(0))
            && self.lead.iter().all(|l| timed(&l.what.skills, l.what.s))
            && self.again.is_none_or(|a| above_zero(a.s))
    }

    fn for_type(&self, boss_type: u32) -> Cast {
        Cast {
            skills: self.skills.clone(),
            nth: self.nth,
            at_hp: self.at_hp,
            after: self.after.clone(),
            from: self.from.clone(),
            lead: self.lead.iter().filter(|l| l.is_for(boss_type)).map(|l| l.what.clone()).collect(),
            again: self.again,
            say: self.say,
            opening: self.opening,
            off: self.off,
        }
    }
}

/// None when it isn't that.
fn read<T: DeserializeOwned>(value: Value) -> Option<T> {
    serde_json::from_value(value).ok()
}

fn above_zero(s: f64) -> bool {
    s.is_finite() && s > 0.0
}

/// So long after one of these: there must be one, and the time above nothing.
fn timed(skills: &[u32], s: f64) -> bool {
    !skills.is_empty() && above_zero(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scripts(json: &str) -> BTreeMap<u32, Arc<Script>> {
        serde_json::from_str::<ScriptFile>(json).unwrap().scripts()
    }

    /// The casts read from one made-up boss with these entries.
    fn casts(entries: &str) -> Vec<Cast> {
        let all = scripts(&format!(r#"{{ "bosses": [ {{ "modes": [{{ "type": 1 }}], "casts": [{entries}] }} ] }}"#));
        all[&1].casts.clone()
    }

    #[test]
    fn a_boss_is_read_with_everything_it_says() {
        let all = scripts(
            r#"{ "source": { "from": "made up" }, "bosses": [ { "boss": "Made-up Boss", "colour": "red",
                 "modes": [{ "type": 11, "mode": "Low", "pulls": 4 }, { "type": 12, "mode": "High", "pulls": 0, "taken_over": true }],
                 "lengths": { "101": 2.5, "102": 3, "103": 0.75 }, "chains": { "101": 102 },
                 "forks": { "103": { "skills": [101, 102], "s": 44, "then": 101, "other": 102 } },
                 "repeats": { "102": 70.5, "103": 0, "101": 101 },
                 "blocks": [{ "skill": 101, "nth": 1, "s": 34.5 }, { "skill": 101, "nth": 2, "s": 42, "types": [12] }],
                 "after_stagger": 1,
                 "casts": [
                   { "skills": [101], "nth": 1, "opening": true, "lead": [{ "skills": [103], "s": 0.75, "types": [11] }, { "skills": [102, 103], "s": 3, "not_after_stagger": true }] },
                   { "skills": [102, 103], "nth": 2, "at_hp": 66.5, "after": { "skills": [102], "s": 15 }, "say": "soon", "later": "a key nobody knows" },
                   { "skills": [104], "from": [{ "skills": [101], "nth": 1, "s": 6.6, "via": [102] }, { "skills": [102], "s": 1.65 }], "types": [12] },
                   { "skills": [101], "again": { "s": 17.5, "pick": "first" }, "off": true },
                   { "skills": [102], "again": { "s": 60, "pick": "any" }, "types": [11] } ] } ] }"#,
        );
        assert_eq!(all.keys().copied().collect::<Vec<_>>(), [11, 12]);
        let low = Script {
            boss_type: 11,
            taken_over: false,
            lengths: [(101, 2.5), (102, 3.0), (103, 0.75)].into(),
            chains: [(101, 102)].into(),
            forks: [(103, Fork { skills: vec![101, 102], s: 44.0, then: 101, other: 102 })].into(),
            // (HP there can't be: left out.)
            repeats: [(102, 70.5)].into(),
            blocks: vec![Block { skill: 101, nth: 1, s: 34.5 }],
            after_stagger: 1,
            casts: vec![
                Cast {
                    skills: vec![101],
                    nth: Some(1),
                    opening: true,
                    lead: vec![Lead { skills: vec![103], s: 0.75, not_after_stagger: false }, Lead { skills: vec![102, 103], s: 3.0, not_after_stagger: true }],
                    ..Cast::default()
                },
                Cast { skills: vec![102, 103], nth: Some(2), at_hp: Some(66.5), after: Some(After { skills: vec![102], s: 15.0 }), say: Say::Soon, ..Cast::default() },
                Cast { skills: vec![101], again: Some(Again { s: 17.5, pick: Pick::First }), off: true, ..Cast::default() },
                Cast { skills: vec![102], again: Some(Again { s: 60.0, pick: Pick::Any }), ..Cast::default() },
            ],
        };
        assert_eq!(*all[&11], low);
        // The other mode: its own block, lead and casts, in the file's order, and marked.
        let high = &all[&12];
        assert!(high.taken_over && high.boss_type == 12 && high.lengths == low.lengths && high.chains == low.chains && high.forks == low.forks && high.repeats == low.repeats);
        assert_eq!(high.blocks.iter().map(|b| (b.nth, b.s)).collect::<Vec<_>>(), [(1, 34.5), (2, 42.0)]);
        assert_eq!(high.casts.iter().map(|c| c.skills[0]).collect::<Vec<_>>(), [101, 102, 104, 101]);
        assert_eq!(high.casts[0].lead, [Lead { skills: vec![102, 103], s: 3.0, not_after_stagger: true }]);
        let blow = Cast {
            skills: vec![104],
            from: vec![From { skills: vec![101], nth: Some(1), s: 6.6, via: Some(vec![102]) }, From { skills: vec![102], nth: None, s: 1.65, via: None }],
            ..Cast::default()
        };
        assert_eq!(high.casts[2], blow);
    }

    #[test]
    fn what_is_left_out_has_its_default() {
        let all = scripts(r#"{ "bosses": [ { "modes": [{ "type": 7 }] } ] }"#);
        assert_eq!(*all[&7], Script { boss_type: 7, ..Script::default() });
        assert_eq!(casts(r#"{ "skills": [5], "at_hp": 50 }"#), [Cast { skills: vec![5], at_hp: Some(50.0), ..Cast::default() }]);
        assert_eq!(Cast::default().say, Say::Count);
    }

    #[test]
    fn an_entry_that_makes_no_sense_is_left_out_by_itself() {
        let good = r#"{ "skills": [1], "at_hp": 80 }"#;
        for bad in [
            // No way to say when it comes, or more than one.
            r#"{ "skills": [2] }"#,
            r#"{ "skills": [2], "opening": false }"#,
            r#"{ "skills": [2], "from": [] }"#,
            r#"{ "skills": [2], "at_hp": 50, "opening": true }"#,
            r#"{ "skills": [2], "at_hp": 50, "again": { "s": 5, "pick": "any" } }"#,
            r#"{ "skills": [2], "again": { "s": 5, "pick": "any" }, "from": [{ "skills": [1], "s": 5 }] }"#,
            // No skill.
            r#"{ "at_hp": 50 }"#,
            r#"{ "skills": [], "at_hp": 50 }"#,
            // Marks there can't be.
            r#"{ "skills": [2], "at_hp": 0 }"#,
            r#"{ "skills": [2], "at_hp": -5 }"#,
            r#"{ "skills": [2], "at_hp": 100.5 }"#,
            r#"{ "skills": [2], "at_hp": "half" }"#,
            // Seconds that aren't above nothing, and times after no cast.
            r#"{ "skills": [2], "at_hp": 50, "after": { "skills": [1], "s": 0 } }"#,
            r#"{ "skills": [2], "at_hp": 50, "after": { "skills": [], "s": 5 } }"#,
            r#"{ "skills": [2], "from": [{ "skills": [1], "s": 5 }, { "skills": [1], "s": -1 }] }"#,
            r#"{ "skills": [2], "from": [{ "skills": [], "s": 5 }] }"#,
            r#"{ "skills": [2], "again": { "s": 0, "pick": "any" } }"#,
            r#"{ "skills": [2], "at_hp": 50, "lead": [{ "skills": [1], "s": 0 }] }"#,
            r#"{ "skills": [2], "at_hp": 50, "lead": [{ "skills": [], "s": 1 }] }"#,
            // Uses are counted from 1.
            r#"{ "skills": [2], "nth": 0, "at_hp": 50 }"#,
            r#"{ "skills": [2], "from": [{ "skills": [1], "nth": 0, "s": 5 }] }"#,
            // Words nobody knows, and no entry at all.
            r#"{ "skills": [2], "again": { "s": 5, "pick": "last" } }"#,
            r#"{ "skills": [2], "at_hp": 50, "say": "maybe" }"#,
            r#"7"#,
        ] {
            let read = casts(&format!("{bad}, {good}"));
            assert_eq!(read.iter().map(|c| c.skills[0]).collect::<Vec<_>>(), [1], "{bad}");
        }
        // The edges that are fine.
        assert_eq!(casts(r#"{ "skills": [2], "at_hp": 100 }, { "skills": [3], "at_hp": 0.5 }"#).len(), 2);
    }

    #[test]
    fn a_bad_length_fork_block_or_boss_costs_only_itself() {
        let all = scripts(
            r#"{ "bosses": [ 5, { "boss": "no modes" }, { "modes": [{ "type": 3 }], "lengths": "none" },
                 { "modes": [{ "type": 1 }], "lengths": { "10": 2, "11": 0, "12": -3 },
                   "forks": { "10": { "skills": [], "s": 5, "then": 1, "other": 2 }, "11": { "skills": [1], "s": 0, "then": 1, "other": 2 },
                              "12": { "skills": [1], "s": 5, "then": 1 }, "13": { "skills": [1], "s": 5, "then": 1, "other": 2 } },
                   "blocks": [{ "skill": 1, "nth": 0, "s": 5 }, { "skill": 1, "nth": 1, "s": 0 }, { "skill": 1 }, { "skill": 2, "nth": 1, "s": 5 }] },
                 { "boss": "the same type again", "modes": [{ "type": 1 }, { "type": 2 }] } ] }"#,
        );
        assert_eq!(all.keys().copied().collect::<Vec<_>>(), [1, 2]);
        let one = &all[&1];
        assert_eq!(one.lengths, [(10, 2.0)].into());
        assert_eq!(one.forks.keys().copied().collect::<Vec<_>>(), [13]);
        assert_eq!(one.blocks, [Block { skill: 2, nth: 1, s: 5.0 }]);
    }

    #[test]
    fn no_bosses_are_no_scripts() {
        assert!(scripts("{}").is_empty());
        assert!(scripts(r#"{ "bosses": [] }"#).is_empty());
        assert!(ScriptFile::default().scripts().is_empty());
    }
}
