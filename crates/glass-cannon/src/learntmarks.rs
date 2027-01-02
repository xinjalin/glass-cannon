//! Marks of a boss's HP that it casts something at, learnt from your own saved fights: for a
//! boss we have no script of ([`meter_core::bossscript`]).
//!
//! A cast that waits for the boss's HP comes at the same percent whatever your party's damage,
//! and at another second each time; one that goes by the clock, the other way round. So a mark
//! is taken only from enough fights that went at different speeds, and a boss whose fights all
//! went alike has none. It misses marks rather than make them up: of the 31 known of six
//! bosses in two modes each it finds about half, and makes up one.
//!
//! Nothing is fetched and nothing is saved: it's worked out from the fights there are.

use std::collections::{BTreeMap, BTreeSet};

use meter_core::meter::{EncounterView, FightEnd};

use crate::bossrows::JOINED_LATE_PCT;

/// A cast that comes at a mark.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Mark {
    pub(crate) skill: u32,
    /// Which of its uses in a fight: the first, the second, the third.
    pub(crate) nth: usize,
    /// The boss's HP it comes at, in whole percent: at it or a little under.
    pub(crate) at_hp: f32,
    /// The longest it took to cast (0: it only marks the ground).
    pub(crate) cast_ms: u32,
}

/// The newest fights that are looked at, and how long one has to have lasted.
const FIGHTS: usize = 12;
const SHORTEST_S: f64 = 20.0;
/// In so many of them a cast has to have come, and to have come near its mark.
const NEED: usize = 5;
/// Each skill's first uses, each looked at by itself.
const USES: usize = 3;
/// More often than this in one fight, and it's no mark's.
const OFTEN: usize = 12;
/// An instant skill made this often in a fight is an area ticking, not a cast.
const TICKS: usize = 10;
/// What every boss "casts" as it's staggered.
const STAGGER_CASTS: [u32; 2] = [1_000_009, 1_001_450];

// HP is counted in tenths of a percent here, whole as they're saved, so that none of this
// hangs on a rounding.
/// Where a mark can be: the highest known is at 81 %, and above that an opening looks like one.
const HIGHEST: f64 = 830.0;
const LOWEST: f64 = 50.0;
/// The highest it was cast at is one fight's oddity when it's this far over the second.
const ODD: f64 = 30.0;
/// It waits for the cast under way, so it comes at its mark or up to this much under it.
const BAND: f64 = 60.0;
/// A fight that got this far past the mark without it says it's no mark.
const PAST: f64 = 80.0;
/// What was cast at a HP further under the mark than this was cast after it was passed.
const UNDER: f64 = 6.0;
/// One other cast may come between.
const BETWEEN: usize = 1;
/// Its HP may be spread by this much of what the boss's HP was at the same second.
const CLOCK: f64 = 0.6;
/// One that's always this close behind another mark's cast is that one's follower.
const FOLLOWS_S: f64 = 20.0;

/// One of a boss's casts in an earlier fight.
#[derive(Clone, Copy)]
struct Seen {
    at_s: f64,
    hp: f64,
    skill: u32,
    nth: usize,
    cast_ms: u32,
    /// It takes time, or marks the ground.
    timed: bool,
}

/// An earlier fight, as far as marks go.
struct Told {
    /// Without ticks.
    casts: Vec<Seen>,
    /// The boss's HP over time, as far as its casts tell.
    line: Vec<(f64, f64)>,
    /// The lowest its HP got.
    low: f64,
}

impl Told {
    fn of(boss: u32, fight: &EncounterView) -> Self {
        let own = || fight.boss_casts.iter().filter(|c| c.boss_type == Some(boss));
        let mut times: BTreeMap<u32, usize> = BTreeMap::new();
        own().for_each(|c| *times.entry(c.skill).or_default() += 1);
        let (mut casts, mut line) = (Vec::new(), Vec::new());
        let mut made: BTreeMap<u32, usize> = BTreeMap::new();
        for c in own().filter(|c| !c.down && !STAGGER_CASTS.contains(&c.skill)) {
            let Some(hp) = c.hp_pct.map(|hp| (f64::from(hp) * 10.0).round()) else { continue };
            line.push((c.at_s, hp));
            if c.cast_ms == 0 && times[&c.skill] >= TICKS {
                continue;
            }
            let nth = made.entry(c.skill).or_default();
            *nth += 1;
            casts.push(Seen { at_s: c.at_s, hp, skill: c.skill, nth: *nth, cast_ms: c.cast_ms, timed: c.cast_ms > 0 || c.lands_ms > 0 });
        }
        let low = if fight.end == Some(FightEnd::Kill) { 0.0 } else { line.iter().map(|(_, hp)| *hp).fold(1000.0, f64::min) };
        Self { casts, line, low }
    }

    /// Where this use of the skill is among its casts.
    fn place(&self, skill: u32, nth: usize) -> Option<usize> {
        self.casts.iter().position(|c| (c.skill, c.nth) == (skill, nth))
    }

    /// The boss's HP at this second, straight between the casts around it. None after the last.
    fn hp_at(&self, at_s: f64) -> Option<f64> {
        let after = self.line.partition_point(|(t, _)| *t <= at_s);
        let (to_s, to) = *self.line.get(after)?;
        let Some(&(from_s, from)) = after.checked_sub(1).and_then(|i| self.line.get(i)) else { return Some(to) };
        Some(from + (to - from) * (at_s - from_s) / (to_s - from_s).max(0.01))
    }
}

/// The standard deviation.
fn spread(of: &[f64]) -> f64 {
    let n = of.len().max(1) as f64;
    let mean = of.iter().sum::<f64>() / n;
    (of.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n).sqrt()
}

/// The middle one, of at least one.
fn median(mut of: Vec<f64>) -> f64 {
    of.sort_by(f64::total_cmp);
    (of[(of.len() - 1) / 2] + of[of.len() / 2]) / 2.0
}

/// At least four in five.
fn most(some: usize, all: usize) -> bool {
    some * 5 >= all * 4
}

/// The mark this use of the skill comes at, and its middle second in those fights; None: it
/// doesn't come at one.
fn mark_of(fights: &[Told], skill: u32, nth: usize) -> Option<(Mark, f64)> {
    let uses: Vec<(&Told, usize)> = fights.iter().filter_map(|f| Some((f, f.place(skill, nth)?))).collect();
    let seen: Vec<Seen> = uses.iter().map(|(f, at)| f.casts[*at]).collect();
    if seen.len() < NEED || !seen.iter().any(|c| c.timed) {
        return None;
    }
    let mut hps: Vec<f64> = seen.iter().map(|c| c.hp).collect();
    hps.sort_by(|a, b| b.total_cmp(a));
    let mark = if hps[0] - hps[1] > ODD { hps[1] } else { hps[0] };
    let near = hps.iter().filter(|hp| (mark - BAND..=mark).contains(*hp)).count();
    if !(LOWEST..=HIGHEST).contains(&mark) || near < NEED || !most(near, seen.len()) {
        return None;
    }
    if fights.iter().any(|f| f.low < mark - PAST && f.place(skill, nth).is_none()) {
        return None;
    }
    // The first thing it did once its HP was there, or the second.
    let at_once = uses.iter().filter(|(f, at)| f.casts[..*at].iter().rev().take_while(|c| c.hp < mark - UNDER).count() <= BETWEEN).count();
    if !most(at_once, seen.len()) {
        return None;
    }
    // Or is it the clock it goes by?
    let at_s = median(seen.iter().map(|c| c.at_s).collect());
    let then: Vec<f64> = uses.iter().filter_map(|(f, _)| f.hp_at(at_s)).collect();
    let then = spread(&then);
    if then <= 0.0 || spread(&hps) > CLOCK * then {
        return None;
    }
    let cast_ms = seen.iter().map(|c| c.cast_ms).max().unwrap_or(0);
    Some((Mark { skill, nth, at_hp: (mark / 10.0).ceil() as f32, cast_ms }, at_s))
}

/// Whether one comes at most [`FOLLOWS_S`] behind the other in every fight with both.
fn follows(fights: &[Told], one: &Mark, other: &Mark) -> bool {
    let at = |f: &Told, m: &Mark| f.place(m.skill, m.nth).map(|i| f.casts[i].at_s);
    let mut behind = fights.iter().filter_map(|f| Some(at(f, one)? - at(f, other)?)).peekable();
    behind.peek().is_some() && behind.all(|s| s > 0.0 && s < FOLLOWS_S)
}

/// The marks of this type of boss, highest first, from the newest [`FIGHTS`] of your fights
/// against it that were seen from the start to their end.
pub(crate) fn learn<'a>(boss: u32, newest_first: impl Iterator<Item = &'a EncounterView>) -> Vec<Mark> {
    let fights: Vec<Told> = newest_first
        .filter(|f| f.target_type == Some(boss) && matches!(f.end, Some(FightEnd::Kill | FightEnd::Wipe)))
        .filter(|f| f.boss_start_hp.is_some_and(|hp| hp >= JOINED_LATE_PCT) && f.boss_now_s.is_some_and(|s| s >= SHORTEST_S))
        .take(FIGHTS)
        .map(|f| Told::of(boss, f))
        .collect();
    let skills: BTreeSet<u32> = fights.iter().flat_map(|f| &f.casts).map(|c| c.skill).collect();
    let seldom = skills.into_iter().filter(|skill| fights.iter().all(|f| f.casts.iter().filter(|c| c.skill == *skill).count() <= OFTEN));
    let mut found: Vec<(Mark, f64)> = seldom.flat_map(|skill| (1..=USES).map(move |nth| (skill, nth))).filter_map(|(skill, nth)| mark_of(&fights, skill, nth)).collect();
    // Of casts that always go together, the earlier.
    found.sort_by(|(_, a), (_, b)| a.total_cmp(b));
    let mut marks: Vec<Mark> = Vec::new();
    for (mark, _) in found {
        if !marks.iter().any(|m| follows(&fights, &mark, m)) {
            marks.push(mark);
        }
    }
    marks.sort_by(|a, b| b.at_hp.total_cmp(&a.at_hp));
    marks
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::meter::BossCastView;

    const BOSS: u32 = 7;
    /// An ordinary cast of the made-up boss's, and the one that waits for its HP.
    const MOVE: u32 = 101;
    const BIG: u32 = 201;

    fn cast(at_s: f64, skill: u32, cast_ms: u32, hp: f64) -> BossCastView {
        let hp_pct = Some(((hp * 10.0).round() / 10.0) as f32);
        BossCastView { at_s, boss_type: Some(BOSS), skill, cast_ms, hp_pct, ..Default::default() }
    }

    fn fight(start_us: u64, secs: f64, casts: Vec<BossCastView>) -> EncounterView {
        let mut f: EncounterView = serde_json::from_value(serde_json::json!({
            "active": false, "duration_s": secs, "total_damage": 0, "total_dps": 0.0, "target": null, "target_id": null,
            "target_type": BOSS, "target_boss": true, "target_count": 1, "start_us": start_us, "end_us": start_us, "players": []
        }))
        .unwrap();
        (f.boss_now_s, f.end, f.boss_casts, f.boss_start_hp) = (Some(secs), Some(FightEnd::Kill), casts, Some(100.0));
        f
    }

    /// A kill at so many percent a second, a move every 5 s (each its own skill's turn), and
    /// the big cast in the place of the first move once its HP is at this mark.
    fn kill(start_us: u64, per_s: f64, mark: f64) -> EncounterView {
        let secs = 100.0 / per_s;
        let (mut casts, mut done) = (Vec::new(), false);
        for i in 0..(secs / 5.0) as u32 {
            let at_s = f64::from(i) * 5.0;
            let hp = 100.0 - per_s * at_s;
            let big = !done && hp <= mark;
            done |= big;
            casts.push(if big { cast(at_s, BIG, 4000, hp) } else { cast(at_s, MOVE + i % 4, 2000, hp) });
        }
        fight(start_us, secs, casts)
    }

    /// Two kills each by a slow, a middling and a quick party.
    fn three_speeds() -> Vec<EncounterView> {
        [0.4, 0.7, 1.1, 0.45, 0.75, 1.0].iter().zip(1..).map(|(per_s, at)| kill(at, *per_s, 50.0)).collect()
    }

    /// The marks learnt from these (oldest first), each as "skill:nth at".
    fn learnt(fights: &[EncounterView]) -> Vec<String> {
        learn(BOSS, fights.iter().rev()).iter().map(|m| format!("{}:{} {}", m.skill, m.nth, m.at_hp)).collect()
    }

    #[test]
    fn a_mark_is_found_whatever_the_partys_speed() {
        let fights = three_speeds();
        assert_eq!(learn(BOSS, fights.iter().rev()), [Mark { skill: BIG, nth: 1, at_hp: 50.0, cast_ms: 4000 }]);
        // Rounded up, as it's shown: at 49.3 % at the highest, it's "at 50 %".
        let mut fights = three_speeds();
        for c in fights.iter_mut().flat_map(|f| &mut f.boss_casts).filter(|c| c.skill == BIG) {
            c.hp_pct = c.hp_pct.map(|hp| hp.min(49.3));
        }
        assert_eq!(learnt(&fights), ["201:1 50"]);
        // Another type's fights are another boss's.
        assert!(learn(BOSS + 1, fights.iter()).is_empty());
    }

    #[test]
    fn what_comes_by_the_clock_is_no_mark() {
        // The big cast at 60 s, in fights that all go at about one speed, and at any speed.
        let by_clock = |speeds: [f64; 6]| {
            let mut fights: Vec<_> = speeds.iter().zip(1..).map(|(per_s, at)| kill(at, *per_s, -1.0)).collect();
            for f in &mut fights {
                let c = f.boss_casts.iter_mut().find(|c| c.at_s == 60.0).unwrap();
                (c.skill, c.cast_ms) = (BIG, 4000);
            }
            learnt(&fights)
        };
        assert!(by_clock([0.80, 0.81, 0.82, 0.83, 0.84, 0.85]).is_empty());
        assert!(by_clock([0.4, 0.5, 0.6, 0.7, 0.8, 0.9]).is_empty());
        // All of them the very same: it can't be told from the clock.
        assert!(learnt(&(1..=6).map(|at| kill(at, 0.8, 50.0)).collect::<Vec<_>>()).is_empty());
    }

    #[test]
    fn it_takes_five_whole_fights() {
        let fights = three_speeds();
        assert!(learnt(&fights[..4]).is_empty());
        assert_eq!(learnt(&fights[..5]), ["201:1 50"]);
        // One joined late, one whose HP at the start isn't known, a reset and one put away by
        // hand aren't whole. A wipe is.
        let fifth = |change: &dyn Fn(&mut EncounterView)| {
            let mut five = fights[..5].to_vec();
            change(&mut five[2]);
            learnt(&five).len()
        };
        assert_eq!(fifth(&|f| f.boss_start_hp = Some(98.9)), 0);
        assert_eq!(fifth(&|f| f.boss_start_hp = None), 0);
        assert_eq!(fifth(&|f| f.boss_now_s = Some(19.0)), 0);
        assert_eq!(fifth(&|f| f.end = Some(FightEnd::Manual)), 0);
        assert_eq!(fifth(&|f| f.end = Some(FightEnd::Wipe)), 1);
        assert_eq!(fifth(&|f| f.target_type = Some(BOSS + 1)), 0);
    }

    #[test]
    fn only_the_newest_twelve_count() {
        // Its mark was moved: six old fights at 70, and twelve since at 50.
        let speeds = [0.4, 0.7, 1.1, 0.45, 0.75, 1.0];
        let at = |from: u64, mark: f64| speeds.iter().zip(from..).map(move |(per_s, at)| kill(at, *per_s, mark)).collect::<Vec<_>>();
        let fights = [at(1, 70.0), at(7, 50.0), at(13, 50.0)].concat();
        assert_eq!(learnt(&fights), ["201:1 50"]);
        // Five of the newest twelve from before it was moved: nothing can be said.
        assert!(learnt(&fights[..13]).is_empty());
    }

    #[test]
    fn one_fight_that_had_it_early_is_let_go() {
        let mut fights = three_speeds();
        let early = |f: &mut EncounterView, hp: f32| f.boss_casts.iter_mut().find(|c| c.skill == BIG).unwrap().hp_pct = Some(hp);
        early(&mut fights[0], 57.0);
        assert_eq!(learnt(&fights), ["201:1 50"]);
        // (But it's none of the five that are needed.)
        assert!(learnt(&fights[..5]).is_empty());
        let mut fights = [three_speeds(), three_speeds()].concat();
        early(&mut fights[0], 54.0);
        assert_eq!(learnt(&fights), ["201:1 50"]);
        // Two that had it there are no oddity: the others are too far under it.
        early(&mut fights[1], 53.9);
        assert!(learnt(&fights).is_empty());
    }

    #[test]
    fn a_fight_that_got_past_it_without_it_says_its_no_mark() {
        let mut fights = three_speeds();
        let without = |low: f64, end| {
            let mut f = kill(9, 0.6, -1.0);
            f.boss_casts.retain(|c| f64::from(c.hp_pct.unwrap()) >= low);
            f.end = Some(end);
            f
        };
        // A wipe at 43 %: it may have been about to come. One at 40 %, or a kill: no.
        fights.push(without(43.0, FightEnd::Wipe));
        assert_eq!(learnt(&fights), ["201:1 50"]);
        fights.push(without(40.0, FightEnd::Wipe));
        assert!(learnt(&fights).is_empty());
        *fights.last_mut().unwrap() = without(43.0, FightEnd::Kill);
        assert!(learnt(&fights).is_empty());
    }

    #[test]
    fn neither_ticks_nor_instant_casts_nor_common_ones_are() {
        let with = |change: &dyn Fn(&mut BossCastView)| {
            let mut fights = three_speeds();
            fights.iter_mut().flat_map(|f| &mut f.boss_casts).filter(|c| c.skill == BIG).for_each(change);
            fights
        };
        let instant = with(&|c| c.cast_ms = 0);
        assert!(learnt(&instant).is_empty());
        // (Marking the ground makes it one that counts, if it did in one fight.)
        let mut lands = instant.clone();
        lands[3].boss_casts.iter_mut().find(|c| c.skill == BIG).unwrap().lands_ms = 1500;
        assert_eq!(learnt(&lands), ["201:1 50"]);
        // Ticks of an area between the mark and the cast aren't casts that came first.
        let between = |skill: u32, cast_ms: u32, times: usize| {
            let mut fights = three_speeds();
            for f in &mut fights {
                let at = f.boss_casts.iter().position(|c| c.skill == BIG).unwrap();
                let hp = f64::from(f.boss_casts[at].hp_pct.unwrap());
                f.boss_casts[at].hp_pct = Some((hp - 1.0) as f32);
                // (The highest of them says where the mark is.)
                let on = cast(f.boss_casts[at].at_s - 0.5, skill, cast_ms, hp - 1.0);
                f.boss_casts.splice(at..at, std::iter::repeat_n(on, times));
            }
            learnt(&fights)
        };
        assert_eq!(between(301, 0, 10), ["201:1 49"]);
        assert!(!between(301, 0, 10).iter().any(|m| m.starts_with("301")));
        // Made thirteen times in one fight, it's none.
        let mut often = three_speeds();
        let late = f64::from(often[0].boss_casts.last().unwrap().hp_pct.unwrap());
        often[0].boss_casts.extend((0..12).map(|i| cast(240.0 + f64::from(i), BIG, 4000, late)));
        assert!(learnt(&often).is_empty());
        often[0].boss_casts.pop();
        assert_eq!(learnt(&often), ["201:1 50"]);
    }

    #[test]
    fn it_has_to_be_the_first_or_second_cast_once_its_hp_is_there() {
        // So many casts come between, each in every fight, all just under the mark.
        let after = |casts: u32| {
            let mut fights = three_speeds();
            // (One fight has it right at the mark: that's where the mark is.)
            fights.push(kill(9, 0.5, 50.0));
            for f in fights.iter_mut().take(6) {
                let at = f.boss_casts.iter().position(|c| c.skill == BIG).unwrap();
                let at_s = f.boss_casts[at].at_s;
                f.boss_casts[at].hp_pct = Some(47.0);
                let between = (0..casts).map(|i| cast(at_s - 2.0 + f64::from(i) * 0.1, MOVE + i, 1000, 48.0));
                f.boss_casts.splice(at..at, between.collect::<Vec<_>>());
            }
            learnt(&fights)
        };
        assert_eq!(after(1), ["201:1 50"]);
        assert!(after(2).is_empty());
    }

    #[test]
    fn of_two_that_go_together_the_earlier_stays() {
        let followed = |gap_s: f64| {
            let mut fights = three_speeds();
            for f in &mut fights {
                let at = f.boss_casts.iter().position(|c| c.skill == BIG).unwrap();
                let (at_s, hp) = (f.boss_casts[at].at_s, f64::from(f.boss_casts[at].hp_pct.unwrap()));
                f.boss_casts.insert(at + 1, cast(at_s + gap_s, BIG + 1, 3000, hp));
            }
            learnt(&fights)
        };
        assert_eq!(followed(4.0), ["201:1 50"]);
        // (Two casts at one mark that don't go together are two.)
        assert_eq!(followed(21.0), ["201:1 50", "202:1 50"]);
    }

    #[test]
    fn each_use_has_its_own_mark_and_none_is_over_83() {
        let speeds = [0.4, 0.7, 1.1, 0.45, 0.75, 1.0];
        let twice = |first: f64, second: f64| {
            let fights: Vec<_> = speeds
                .iter()
                .zip(1..)
                .map(|(per_s, at)| {
                    let (mut f, then) = (kill(at, *per_s, first), kill(at, *per_s, second));
                    let i = then.boss_casts.iter().position(|c| c.skill == BIG).unwrap();
                    f.boss_casts[i] = then.boss_casts[i].clone();
                    f
                })
                .collect();
            learnt(&fights)
        };
        assert_eq!(twice(70.0, 30.0), ["201:1 70", "201:2 30"]);
        assert_eq!(twice(88.0, 30.0), ["201:2 30"]);
        // Casts made while it's staggered aren't uses, nor are the two that say it is.
        let mut fights = three_speeds();
        for f in &mut fights {
            let mut down = cast(6.0, BIG, 4000, 97.0);
            down.down = true;
            f.boss_casts.splice(1..1, [down, cast(6.1, STAGGER_CASTS[0], 1000, 97.0)]);
        }
        assert_eq!(learnt(&fights), ["201:1 50"]);
    }
}
