//! Dungeon runs: fights in a row in the same dungeon, grouped for the history.
//!
//! Where a fight was is what the game called the dungeon and its level while you were in it,
//! else what the map's number says, else the dungeon the data has its mob in (see
//! [`GameData::place_of`]). Older fights have only the last, or the last two.
//!
//! A run starts at a fight in a dungeon and goes on while the fights keep coming (no gap
//! longer than [`RUN_GAP_MS`]) and stay in that dungeon. Fights nothing places (adds and
//! summons, in those older fights) between two of the dungeon's fights belong to the run;
//! ones after its last dungeon fight don't. A fight in another dungeon ends it.
//!
//! Fights the meter saw you enter the dungeon for (it reads the map you're on) are grouped
//! by that entry: one entry, one run, however long the breaks and whatever dungeon each
//! fight was put in (the data has filed some mobs under another), and the game's own start
//! and completion give the clear time. Older fights don't have it, and fall back to this:
//!
//! Going straight back into the same dungeon isn't a gap or another dungeon, so a run also
//! ends when a boss it already fought comes round again (other than a retry of the boss
//! just fought, after a wipe): the run ended at its last boss, and the next one starts with
//! the fights after that. Against 266 dungeon fights recorded by another meter (which reads
//! instance entry from the game), this grouping agreed on 255.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use serde::Serialize;

use crate::gamedata::{DungeonPlace, GameData};
use crate::store::FightSummary;

/// The longest quiet spell inside a run: walking between packs and bosses takes a while.
pub const RUN_GAP_MS: u64 = 10 * 60 * 1000;

/// What grouping needs to know about one fight.
#[derive(Debug, Clone, Copy)]
pub struct Leg<'a> {
    pub start_ms: u64,
    pub end_ms: u64,
    /// The dungeon it was in (an ID), if anything says.
    pub dungeon: Option<&'a str>,
    /// The boss it was on (its mob type), if it was a boss fight.
    pub boss: Option<u32>,
    /// When you entered the map it was on, when the meter saw it.
    pub instance: Option<u64>,
}

/// The run being built.
struct Open<'a> {
    dungeon: &'a str,
    first: usize,
    /// The last fight in the dungeon.
    last: usize,
    /// When the latest fight in it ended.
    end_ms: u64,
    bosses: HashSet<u32>,
    /// The latest boss fought, and where.
    last_boss: Option<(u32, usize)>,
    /// The map entry its fights share, when known.
    instance: Option<u64>,
}

impl<'a> Open<'a> {
    fn start(dungeon: &'a str, first: usize, legs: &[Leg]) -> Self {
        let mut run =
            Open { dungeon, first, last: first, end_ms: 0, bosses: HashSet::new(), last_boss: None, instance: legs[first].instance };
        for (i, leg) in legs.iter().enumerate().skip(first) {
            run.add(i, leg);
        }
        run
    }

    fn add(&mut self, i: usize, leg: &Leg) {
        self.end_ms = self.end_ms.max(leg.end_ms);
        // Every fight in the run's map entry was in the dungeon, placed or not.
        if leg.dungeon.is_some() || (self.instance.is_some() && leg.instance == self.instance) {
            self.last = i;
        }
        if let Some(b) = leg.boss {
            self.bosses.insert(b);
            self.last_boss = Some((b, i));
        }
    }

    /// Its fights, if there are at least two.
    fn close(self, runs: &mut Vec<(Range<usize>, &'a str)>) {
        if self.last > self.first {
            runs.push((self.first..self.last + 1, self.dungeon));
        }
    }
}

/// Groups fights (oldest first) into runs of two or more: each run's fights as a range of
/// indexes into `legs`, and its dungeon.
pub fn group<'a>(legs: &[Leg<'a>]) -> Vec<(Range<usize>, &'a str)> {
    let mut runs = Vec::new();
    let mut open: Option<Open<'a>> = None;
    for (i, leg) in legs.iter().enumerate() {
        // Both from a known map entry: the same entry is the same run, whatever the break.
        let entry = open.as_ref().and_then(|run| run.instance.zip(leg.instance));
        let continues = open.as_ref().is_some_and(|run| match entry {
            Some((a, b)) => a == b,
            None => leg.start_ms.saturating_sub(run.end_ms) <= RUN_GAP_MS && leg.dungeon.is_none_or(|d| d == run.dungeon),
        });
        if !continues {
            if let Some(run) = open.take() {
                run.close(&mut runs);
            }
            // From a map entry, the run takes in that entry's fights before this one too.
            let first = match leg.instance {
                Some(at) => (0..i).rev().take_while(|&j| legs[j].instance == Some(at)).last().unwrap_or(i),
                None => i,
            };
            open = leg.dungeon.map(|d| Open::start(d, first, &legs[..=i]));
            continue;
        }
        let run = open.as_mut().expect("checked above");
        let again = entry.is_none()
            && leg.boss.is_some_and(|b| run.bosses.contains(&b) && run.last_boss.is_some_and(|(last, _)| last != b));
        if !again {
            run.add(i, leg);
            continue;
        }
        // Back in for another run: this one ended at its last boss, and the next starts at
        // the first of the dungeon's fights after it.
        let (_, boss_at) = run.last_boss.expect("a boss was fought");
        let dungeon = run.dungeon;
        let next = (boss_at + 1..=i).find(|&j| legs[j].dungeon == Some(dungeon)).unwrap_or(i);
        let mut done = open.take().expect("checked above");
        done.last = boss_at;
        done.close(&mut runs);
        open = Some(Open::start(dungeon, next, &legs[..=i]));
    }
    if let Some(run) = open {
        run.close(&mut runs);
    }
    runs
}

/// Where a fight was: a dungeon and the mode it was in.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Hash)]
pub struct Place {
    pub name: String,
    /// The dungeon's type (Expedition, Transcendence…).
    pub kind: Option<String>,
    /// Exploration, Conquest, Stage 2…
    pub mode: Option<String>,
}

impl From<&DungeonPlace<'_>> for Place {
    fn from(p: &DungeonPlace<'_>) -> Self {
        Place { name: p.name.to_string(), kind: p.kind.map(str::to_string), mode: p.mode.map(str::to_string) }
    }
}

/// One dungeon run in the history list.
#[derive(Debug, Clone, Serialize)]
pub struct Run {
    pub place: Place,
    /// Its first and last fights' history indexes (for the analysis window).
    pub first: usize,
    pub last: usize,
    pub started_ms: u64,
    pub ended_ms: u64,
    /// Time spent fighting: its fights' lengths added up.
    pub fight_s: f64,
    /// The game said it was completed: from the countdown ending to "complete".
    pub clear_s: Option<f64>,
    /// How long each of its stages took (the game's map events), for the stages that
    /// ended: the last ends at "complete".
    pub stages: Vec<f64>,
    /// Which of those were the fastest of any run of the same dungeon and mode.
    pub best_stages: Vec<bool>,
    /// Its clear time was the fastest of any run of the same dungeon and mode.
    pub best_clear: bool,
    pub fights: usize,
    pub bosses: usize,
    pub total_damage: u64,
    /// The most players in any of its fights.
    pub players: usize,
    /// Your damage over the time you spent fighting.
    pub my_dps: Option<f64>,
}

/// The history list: fights newest first, and the dungeon runs they make up.
#[derive(Debug, Serialize)]
pub struct HistoryList {
    pub fights: Vec<FightSummary>,
    pub runs: Vec<Run>,
    /// How many fights the history has in all (the list may be its newest only).
    pub total: usize,
    /// How many of them are boss fights and how many aren't, and how many of each the
    /// history keeps: at that many it's full, and the oldest goes with each new one.
    pub bosses: usize,
    pub others: usize,
    pub keep: usize,
}

/// Marks each fight in a dungeon with where it was, and groups the fights into runs.
/// `fights` is newest first (as the history lists them).
pub fn history_list(mut fights: Vec<FightSummary>, data: &GameData, instances: &crate::store::Instances) -> HistoryList {
    let mut ids: Vec<Option<&str>> = Vec::with_capacity(fights.len());
    for f in fights.iter_mut() {
        let place = data.place_of(f.map_event.as_deref(), f.map, f.target_type);
        ids.push(place.as_ref().map(|p| p.id));
        f.dungeon = place.as_ref().map(Place::from);
        // Named again from today's data (fights saved before a name was known kept
        // "Mob <type>"), and "Unknown" rather than a number when there's still none.
        if let Some((name, _)) = f.target_type.and_then(|t| data.npc(t)) {
            f.target = Some(name);
        }
        if let Some(t) = f.target.as_mut().filter(|t| crate::gamedata::is_stand_in(t)) {
            *t = crate::gamedata::UNNAMED.to_string();
        }
    }
    // Grouping goes oldest first.
    let legs: Vec<Leg> = fights
        .iter()
        .zip(&ids)
        .rev()
        .map(|(f, d)| Leg {
            start_ms: f.started_ms,
            end_ms: f.ended_ms,
            dungeon: *d,
            boss: f.target_type.filter(|_| f.target_boss),
            instance: f.instance_us,
        })
        .collect();
    let n = fights.len();
    let mut runs = Vec::new();
    for (range, _) in group(&legs) {
        // Back to newest-first positions.
        let members: Vec<usize> = range.map(|i| n - 1 - i).collect();
        let run = runs.len();
        for &i in &members {
            fights[i].run = Some(run);
        }
        let mut run = summarise(members.iter().map(|&i| &fights[i]));
        let entry = members.iter().find_map(|&i| fights[i].instance_us);
        if let Some(i) = entry.and_then(|at| instances.get(at)) {
            if let (Some(start), Some(done)) = (i.started_us, i.completed_us) {
                run.clear_s = Some(done.saturating_sub(start) as f64 / 1e6);
            }
            run.stages = stage_times(i);
        }
        runs.push(run);
    }
    mark_bests(&mut runs);
    HistoryList { total: fights.len(), fights, runs, bosses: 0, others: 0, keep: 0 }
}

/// Each stage's length: from its start to the next one's, the last to "complete".
fn stage_times(i: &meter_core::dungeon::Instance) -> Vec<f64> {
    let starts: Vec<u64> = i.stages.iter().copied().take_while(|t| *t != 0).collect();
    let ends = starts.iter().skip(1).copied().map(Some).chain([i.completed_us]);
    starts
        .iter()
        .zip(ends)
        .map_while(|(s, e)| e.map(|e| e.saturating_sub(*s) as f64 / 1e6))
        .collect()
}

/// Marks each run's stages and clear time that were the fastest of their dungeon and mode.
fn mark_bests(runs: &mut [Run]) {
    let mut best: HashMap<Place, (Vec<f64>, f64)> = HashMap::new();
    for r in runs.iter() {
        let b = best.entry(r.place.clone()).or_insert_with(|| (Vec::new(), f64::INFINITY));
        for (k, s) in r.stages.iter().enumerate() {
            if b.0.len() <= k {
                b.0.push(f64::INFINITY);
            }
            b.0[k] = b.0[k].min(*s);
        }
        if let Some(c) = r.clear_s {
            b.1 = b.1.min(c);
        }
    }
    for r in runs.iter_mut() {
        let b = &best[&r.place];
        r.best_stages = r.stages.iter().enumerate().map(|(k, s)| *s <= b.0[k]).collect();
        r.best_clear = r.clear_s.is_some_and(|c| c <= b.1);
    }
}

fn summarise<'a>(fights: impl Iterator<Item = &'a FightSummary> + Clone) -> Run {
    // The place: where its bosses were (the mode can differ for trash), else most fights.
    let mut counts: HashMap<&Place, (usize, usize)> = HashMap::new();
    for f in fights.clone() {
        if let Some(p) = &f.dungeon {
            let c = counts.entry(p).or_default();
            c.0 += usize::from(f.target_boss);
            c.1 += 1;
        }
    }
    // Ties go to the later mode name, so the same history always reads the same.
    let place = counts
        .into_iter()
        .max_by(|(pa, a), (pb, b)| a.cmp(b).then_with(|| pa.mode.cmp(&pb.mode)))
        .map(|(p, _)| p.clone())
        .expect("a run has dungeon fights");
    let mut run = Run {
        place,
        first: usize::MAX,
        last: 0,
        started_ms: u64::MAX,
        ended_ms: 0,
        fight_s: 0.0,
        clear_s: None,
        stages: Vec::new(),
        best_stages: Vec::new(),
        best_clear: false,
        fights: 0,
        bosses: 0,
        total_damage: 0,
        players: 0,
        my_dps: None,
    };
    let (mut mine, mut secs, mut any_mine) = (0u64, 0.0, false);
    for f in fights {
        run.started_ms = run.started_ms.min(f.started_ms);
        run.ended_ms = run.ended_ms.max(f.ended_ms);
        run.first = run.first.min(f.index);
        run.last = run.last.max(f.index);
        run.fights += 1;
        run.bosses += usize::from(f.target_boss);
        run.total_damage += f.total_damage;
        run.players = run.players.max(f.players);
        secs += f.duration_s;
        if let Some(d) = f.my_damage {
            mine += d;
            any_mine = true;
        }
    }
    run.fight_s = secs;
    run.my_dps = (any_mine && secs > 0.0).then(|| mine as f64 / secs);
    run
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60_000;

    fn leg(start_min: u64, dungeon: Option<&'static str>) -> Leg<'static> {
        Leg { start_ms: start_min * MIN, end_ms: start_min * MIN + MIN, dungeon, boss: None, instance: None }
    }

    fn boss(start_min: u64, dungeon: &'static str, boss: u32) -> Leg<'static> {
        Leg { boss: Some(boss), ..leg(start_min, Some(dungeon)) }
    }

    #[test]
    fn a_boss_coming_round_again_starts_the_next_run() {
        // Draupnir twice in a row, as recorded: trash, Saraswati (1), Lakshmi (2), Bakarma
        // (3) with a wipe and a retry, then straight back in: trash, Saraswati again.
        let d = "Draupnir";
        let legs = [
            leg(0, Some(d)),
            boss(1, d, 1),
            boss(3, d, 2),
            leg(5, Some(d)),
            boss(6, d, 3),
            boss(9, d, 3),
            leg(12, Some(d)),
            boss(13, d, 1),
            boss(15, d, 2),
        ];
        // The first run ends at the last Bakarma; the trash after it opens the second.
        assert_eq!(group(&legs), vec![(0..6, d), (6..9, d)]);
    }

    #[test]
    fn fights_in_one_dungeon_make_a_run() {
        let deus = Some("DeusCenter");
        let legs = [leg(0, None), leg(10, deus), leg(13, None), leg(16, deus), leg(19, deus), leg(22, None)];
        // The unplaced fight between Deus fights is in; the ones before and after aren't.
        assert_eq!(group(&legs), vec![(1..5, "DeusCenter")]);
    }

    #[test]
    fn a_long_break_or_another_dungeon_ends_a_run() {
        let (deus, krao) = (Some("DeusCenter"), Some("KraoCave"));
        let legs = [leg(0, deus), leg(3, deus), leg(30, deus), leg(33, deus), leg(35, krao), leg(37, krao)];
        assert_eq!(group(&legs), vec![(0..2, "DeusCenter"), (2..4, "DeusCenter"), (4..6, "KraoCave")]);
    }

    fn summary(index: usize, start_min: u64, target_type: u32, boss: bool) -> FightSummary {
        FightSummary {
            index,
            started_ms: start_min * MIN,
            ended_ms: start_min * MIN + MIN,
            target: None,
            target_type: Some(target_type),
            instance_us: None,
            map: None,
            map_event: None,
            target_boss: boss,
            duration_s: 60.0,
            total_damage: 1000,
            total_dps: 1000.0 / 60.0,
            players: 2 + index,
            my_dps: Some(10.0),
            my_damage: Some(600),
            has_details: false,
            dungeon: None,
            run: None,
            end: None,
            deaths: 0,
            best_dps: false,
            fastest: false,
            low_hp: None,
            best_try: false,
        }
    }

    #[test]
    fn the_list_marks_runs_newest_first() {
        let dir = std::env::temp_dir().join(format!("meter-runs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("skills.json"), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        std::fs::write(
            dir.join("dungeons.json"),
            r#"{ "dungeons": { "DeusCenter": { "name": "Deus Research Base", "type": "Transcendence" } },
                 "mobs": { "2340601": { "dungeon": "DeusCenter", "mode": "Stage 2" },
                           "2340602": { "dungeon": "DeusCenter", "mode": "Ordeal" } } }"#,
        )
        .unwrap();
        let data = GameData::load(vec![dir.clone()], None);
        let instances = crate::store::Instances::load(&dir);
        // Oldest is index 0; the list comes newest first. A field mob, then a Deus run of
        // trash, an unplaced add and the boss.
        let mut fights = vec![
            summary(0, 0, 2_400_010, false),
            summary(1, 10, 2_340_602, false),
            summary(2, 12, 9_999_999, false),
            summary(3, 14, 2_340_601, true),
        ];
        fights.reverse();
        let list = history_list(fights, &data, &instances);
        let runs: Vec<Option<usize>> = list.fights.iter().map(|f| f.run).collect();
        assert_eq!(runs, [Some(0), Some(0), Some(0), None]);
        let run = &list.runs[0];
        // The boss fight's mode names the run, not the trash's.
        assert_eq!((run.place.name.as_str(), run.place.mode.as_deref()), ("Deus Research Base", Some("Stage 2")));
        assert_eq!((run.fights, run.bosses, run.total_damage, run.players), (3, 1, 3000, 5));
        assert_eq!((run.first, run.last), (1, 3));
        assert_eq!((run.started_ms, run.ended_ms, run.fight_s), (10 * MIN, 15 * MIN, 180.0));
        assert_eq!(run.my_dps, Some(10.0));
        assert!(list.fights[1].dungeon.is_none(), "the unplaced add has no place of its own");
        std::fs::remove_dir_all(dir).ok();
    }

    /// The game data as it ships.
    fn shipped() -> GameData {
        GameData::load_for_tests(std::path::PathBuf::from("../../gamedata"))
    }

    /// The history list of these fights (oldest first), with what's kept of the map entries.
    fn listed(mut fights: Vec<FightSummary>, data: &GameData, entries: &[meter_core::dungeon::Instance]) -> HistoryList {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("meter-runs-listed-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut instances = crate::store::Instances::load(&dir);
        for i in entries {
            instances.record(*i);
        }
        fights.reverse();
        let list = history_list(fights, data, &instances);
        std::fs::remove_dir_all(dir).ok();
        list
    }

    /// A fight where the meter saw you go in (`entry`), and what it then knew of the place.
    fn inside(f: FightSummary, entry: u64, map: Option<u32>, event: Option<&str>) -> FightSummary {
        FightSummary { instance_us: Some(entry), map, map_event: event.map(str::to_string), ..f }
    }

    fn place(run: &Run) -> (&str, Option<&str>) {
        (&run.place.name, run.place.mode.as_deref())
    }

    #[test]
    fn a_raids_hard_mode_is_one_run_without_its_mobs() {
        let data = shipped();
        // Trash, a boss tried twice, another, and the first again: on mobs no file has.
        let night = |map: Option<u32>, event: Option<&str>| {
            [(0, 9_999_901, false), (4, 9_999_902, true), (30, 9_999_902, true), (40, 9_999_903, true), (70, 9_999_902, true)]
                .into_iter()
                .enumerate()
                .map(|(i, (at, mob, boss))| inside(summary(i, at, mob, boss), 7, map, event))
                .collect::<Vec<_>>()
        };
        for (map, event) in [(None, Some("ReforgedAbyss_Hard_MapEvent")), (Some(600_083), None), (Some(600_083), Some("ReforgedAbyss_Hard_Ketu_MapEvent"))] {
            let list = listed(night(map, event), &data, &[]);
            assert_eq!(list.runs.len(), 1, "{map:?} {event:?}");
            assert_eq!(list.runs[0].place.mode.as_deref(), Some("Conquest [Hard]"), "{map:?} {event:?}");
            assert_eq!(list.runs[0].place.name, data.place_name("ReforgedAbyss").unwrap());
            assert_eq!((list.runs[0].fights, list.runs[0].bosses), (5, 4));
            assert!(list.fights.iter().all(|f| f.run == Some(0) && f.dungeon.as_ref() == Some(&list.runs[0].place)));
        }
        // Neither: nothing says it was a dungeon.
        let list = listed(night(None, None), &data, &[]);
        assert!(list.runs.is_empty() && list.fights.iter().all(|f| f.dungeon.is_none() && f.run.is_none()));
    }

    #[test]
    fn a_dungeons_modes_have_their_own_bests() {
        let data = shipped();
        let s = 1_000_000;
        // Dying Dramata's Nest: hard (fights saved before the map was read), normal and
        // faster, and hard again, by the game's name for it, on a mob no file has.
        let entry = |entered_us: u64, secs: u64| meter_core::dungeon::Instance {
            map: 610_044,
            entered_us,
            started_us: Some(entered_us),
            completed_us: Some(entered_us + secs * s),
            stages: [entered_us, 0, 0, 0, 0, 0],
        };
        let run = |first: usize, at: u64, mob: u32, event: Option<&str>| {
            let entry = at * 60 * s;
            [inside(summary(first, at, mob, false), entry, None, event), inside(summary(first + 1, at + 2, mob, true), entry, None, event)]
        };
        let fights = [run(0, 100, 2_300_153, None), run(2, 200, 2_310_507, None), run(4, 300, 9_999_901, Some("DeadDramataNest_Hard_MapEvent"))];
        let list = listed(fights.into_iter().flatten().collect(), &data, &[entry(100 * 60 * s, 300), entry(200 * 60 * s, 200), entry(300 * 60 * s, 250)]);
        let runs: Vec<_> = list.runs.iter().map(|r| (r.place.mode.as_deref(), r.clear_s, r.best_clear, r.best_stages.clone())).collect();
        let hard = Some("Conquest [Hard]");
        assert_eq!(
            runs,
            [
                (hard, Some(300.0), false, vec![false]),
                (Some("Conquest"), Some(200.0), true, vec![true]),
                (hard, Some(250.0), true, vec![true]),
            ]
        );
        assert!(list.runs.iter().all(|r| r.place.name == list.runs[0].place.name));
    }

    #[test]
    fn an_older_fight_goes_by_its_map() {
        let data = shipped();
        // The Nest's hard mode by its map, whatever its mobs say: no name was kept then. And
        // without the entry either, an add nothing but the map places is the run's all the same.
        let on = |f: FightSummary, map: u32| FightSummary { map: Some(map), ..f };
        let fights = vec![
            on(summary(0, 0, 2_310_507, true), 610_044),
            on(summary(1, 3, 2_310_508, true), 610_044),
            on(summary(2, 6, 9_999_999, false), 610_044),
            // A field boss, on a map that isn't a dungeon's; and a map no list has.
            on(summary(3, 9, 2_400_010, true), 21),
            on(summary(4, 12, 9_999_999, true), 699_999),
        ];
        let list = listed(fights, &data, &[]);
        assert_eq!(list.runs.len(), 1);
        assert_eq!(place(&list.runs[0]), (data.place_name("DeadDramataNest").unwrap(), Some("Conquest [Hard]")));
        assert_eq!((list.runs[0].first, list.runs[0].last, list.runs[0].fights), (0, 2, 3));
        assert!(list.fights[2].dungeon.is_some(), "the add was in it");
        assert!(list.fights[..2].iter().all(|f| f.dungeon.is_none() && f.run.is_none()));
    }

    #[test]
    fn a_stages_trash_reads_its_stage() {
        let data = shipped();
        // Deus: the lists have its trash as "Ordeal", whatever the stage.
        let trash = 2_320_602;
        let list = listed(vec![inside(summary(0, 0, trash, false), 7, Some(600_055), Some("DeusCenter_G_03_MapEvent")), inside(summary(1, 2, trash, false), 7, None, None)], &data, &[]);
        assert_eq!(list.fights[1].dungeon.as_ref().unwrap().mode.as_deref(), Some("Stage 2"));
        assert_eq!(list.fights[0].dungeon.as_ref().unwrap().mode.as_deref(), Some("Ordeal"), "nothing but the mob says");
    }

    #[test]
    fn a_known_map_entry_is_one_run() {
        let d = "Draupnir";
        let at = |l: Leg<'static>, entry: u64| Leg { instance: Some(entry), ..l };
        // A long break and a boss again, but the same entry: one run. A new entry: a new run,
        // even straight after.
        let legs = [at(boss(0, d, 1), 7), at(boss(40, d, 2), 7), at(boss(42, d, 1), 7), at(boss(43, d, 1), 8), at(leg(45, Some(d)), 8)];
        assert_eq!(group(&legs), vec![(0..3, d), (3..5, d)]);
    }

    #[test]
    fn a_map_entry_keeps_fights_the_data_files_elsewhere() {
        // Draupnir Conquest [Hard] twice (2026-10-31), its bosses filed under another
        // dungeon by the data, and an add the data doesn't place first.
        let (d, other) = ("Draupnir", "DeadDramataNest");
        let at = |l: Leg<'static>, entry: u64| Leg { instance: Some(entry), ..l };
        let legs = [
            at(leg(0, None), 7),
            at(boss(1, other, 3), 7),
            at(leg(3, Some(d)), 7),
            at(boss(4, other, 1), 7),
            at(boss(6, other, 71), 7),
            at(leg(10, Some(d)), 8),
            at(boss(11, other, 3), 8),
            at(boss(13, other, 1), 8),
            at(leg(15, None), 8),
        ];
        assert_eq!(group(&legs), vec![(0..5, other), (5..9, d)]);
    }

    #[test]
    fn stage_splits() {
        // Vakron Sky Island (2026-10-22): started 30 s in, Tiere died at 150 s, Thamon at
        // 490 s; complete at 723 s.
        let s = 1_000_000;
        let mut i = meter_core::dungeon::Instance {
            map: 600_072,
            entered_us: 0,
            started_us: Some(30 * s),
            completed_us: Some(723 * s),
            stages: [30 * s, 150 * s, 490 * s, 0, 0, 0],
        };
        assert_eq!(stage_times(&i), [120.0, 340.0, 233.0]);
        // Not completed: the last stage hasn't ended.
        i.completed_us = None;
        assert_eq!(stage_times(&i), [120.0, 340.0]);
    }

    #[test]
    fn one_fight_is_not_a_run() {
        let legs = [leg(0, Some("DeusCenter")), leg(5, None), leg(8, Some("KraoCave"))];
        assert!(group(&legs).is_empty());
    }
}
