//! What a boss casts next, for the overlay's boss timers and warnings and the meter's cast
//! line: by what's proved of it, when it has a script ([`crate::bossrows`]), else as it came in
//! an earlier fight against it, counted from where this one is.
//!
//! Which earlier fight that is ([`Kept`]) is chosen once a pull: a short reset, an early
//! wipe or a fight joined late says nothing of what a whole fight brings. The times hold
//! only until the boss's first stagger of the pull (after one it starts on something else
//! than last time); from then on there's only what it's known to cast after a stagger. Where
//! that leaves places, a boss with no script has the marks of its HP your own fights show
//! ([`crate::learntmarks`]).
//!
//! Uses nothing of the app's but the meter's own types: names come from whoever asks, and
//! the earlier fights as their views.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use meter_core::bossscript::{Cast, Pick, Script};
use meter_core::meter::{BossCastView, BossMove, CastCounts, EncounterView, FightEnd, LiveBossCast};
use serde::Serialize;

use crate::bossrows::{self, Kind, SoFar, JOINED_LATE_PCT};
use crate::learntmarks::{self, Mark};

/// A boss's next cast.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct NextCast {
    pub(crate) skill: u32,
    pub(crate) skill_name: Option<String>,
    pub(crate) cast_ms: u32,
    /// How long after it went off its marked areas landed (0: none).
    pub(crate) lands_ms: u32,
    /// Worth a warning: see [`dangerous`].
    pub(crate) danger: bool,
    /// Shown by the boss timers: as you set it in the boss casts window, else as the
    /// warning goes.
    pub(crate) timer: bool,
    /// Seconds from now.
    pub(crate) in_s: f64,
    /// It comes at this much of the boss's HP (%), and `in_s` says nothing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) at_pct: Option<f32>,
}

/// A row of the boss timers.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct Row {
    /// The same for one cast from look to look.
    pub(crate) id: String,
    pub(crate) kind: Kind,
    pub(crate) skill: u32,
    pub(crate) name: Option<String>,
    /// 0: not known.
    pub(crate) cast_ms: u32,
    /// The boss's HP it waits for (%).
    pub(crate) mark: Option<f32>,
    /// Seconds from now, and what a full bar stands for.
    pub(crate) in_s: Option<f64>,
    pub(crate) of_s: Option<f64>,
    /// Its mark is worked out from your own fights.
    pub(crate) learnt: bool,
    /// It has a row in the widget. (False: there's only its warning card.)
    pub(crate) bar: bool,
    /// The warning card may say it's coming.
    pub(crate) card: bool,
}

/// The boss's casts ahead, and the one it's casting now that's dangerous, if any.
#[derive(Debug, Serialize)]
pub(crate) struct BossAhead {
    /// The cast to warn of: the dangerous one that comes first. The meter's cast line may be
    /// showing another (a harmless one that comes sooner).
    pub(crate) cast: Option<LiveBossCast>,
    /// There is one: a warning, not just a bar.
    pub(crate) cast_danger: bool,
    /// The boss's HP now (%).
    pub(crate) hp_pct: Option<f32>,
    /// The lowest mark of a cast with a row that its HP has passed (100 before the first).
    pub(crate) passed_pct: f32,
    /// What it does next, in the order it's shown in.
    pub(crate) rows: Vec<Row>,
}

impl Default for BossAhead {
    fn default() -> Self {
        Self { cast: None, cast_danger: false, hp_pct: None, passed_pct: FULL_PCT, rows: Vec::new() }
    }
}

const FULL_PCT: f32 = 100.0;
/// At most so many rows, and of those so many kept for casts that wait for the boss's HP.
const MOST_ROWS: usize = 5;
const HP_ROWS: usize = 2;
/// What a full bar stands for when the time is an earlier fight's.
const ABOUT_OF_S: f64 = 30.0;

/// Bosses cast these this often or more in a fight as routine; they're not worth a warning.
const ROUTINE_CASTS: usize = 8;
/// How far ahead an earlier fight's casts are shown.
const UPCOMING_S: f64 = 60.0;
/// A cast this long (or one that marks the ground) is dangerous, unless you say otherwise.
/// 2.5 s: at 2 s, bosses' short casts of 2.0-2.2 s chimed every few seconds in a fight.
/// (analysis.js's `looksDangerous` says the same for the [boss] tab.)
const DANGER_CAST_MS: u32 = 2500;
/// With no kill yet, how many of the newest tries are looked at for the longest.
const TRIES: usize = 30;
/// And the part of it one has to reach to be gone by. A third, not half: on a night of 29
/// tries at Ludra's hard mode (2027-01-01), half passed over good newer tries for one of 387 s,
/// and 55 % of the times (in tries with no stagger) were right to 2 s, where a third had 69 %.
const GOOD_TRY: f64 = 1.0 / 3.0;
/// So many other timed casts begun since a learnt mark was passed, and its own isn't coming.
const LET_GO: usize = 2;

/// Whether a boss skill gets a warning: as you marked it (the analysis window's [boss]
/// tab), else when it marks the ground or takes [`DANGER_CAST_MS`] or more to cast.
pub(crate) fn dangerous(marks: &BTreeMap<u32, bool>, skill: u32, cast_ms: u32, lands_ms: u32) -> bool {
    marks.get(&skill).copied().unwrap_or(lands_ms > 0 || cast_ms >= DANGER_CAST_MS)
}

/// What the timers go by: the casts of one earlier fight against this boss.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Model {
    /// Its casts as it began them, in order: no other boss's, none made from inside a stagger.
    /// Those that were stopped are among them: it began them all the same, and Atiel's blow on
    /// everyone was cut short in every fight we have (by her death or a stagger), so it would
    /// never have a bar.
    casts: Vec<BossCastView>,
    /// How often each skill was cast in that fight, and the longest it took to cast and to
    /// land: of every cast in it, those made while it was down too (a routine cast could look rare).
    counts: CastCounts,
    longest: HashMap<u32, (u32, u32)>,
}

impl Model {
    fn of(boss: u32, fight: &EncounterView) -> Self {
        let mut longest: HashMap<u32, (u32, u32)> = HashMap::new();
        for c in &fight.boss_casts {
            let (cast_ms, lands_ms) = longest.entry(c.skill).or_default();
            (*cast_ms, *lands_ms) = ((*cast_ms).max(c.cast_ms), (*lands_ms).max(c.lands_ms));
        }
        let casts = fight.boss_casts.iter().filter(|c| c.boss_type == Some(boss) && !c.down).cloned().collect();
        Self { casts, counts: CastCounts::of(&fight.boss_casts), longest }
    }

    /// The longest this skill took to cast and then to land (0: never seen to).
    fn longest(&self, skill: u32) -> (u32, u32) {
        self.longest.get(&skill).copied().unwrap_or_default()
    }
}

/// How long a boss was fought: from its pull, or (older fights) from the first hit.
fn length(fight: &EncounterView) -> f64 {
    fight.boss_now_s.unwrap_or(fight.duration_s)
}

/// The fight to go by against this boss: of those it cast anything in (not the one going on,
/// nor one joined late) the newest kill, or a newer try that lasted as long; with no kill
/// yet, the newest try that lasted [`GOOD_TRY`] of the longest of the last [`TRIES`].
fn choose<'a>(boss: u32, start_us: u64, newest_first: impl Iterator<Item = &'a EncounterView>) -> Option<&'a EncounterView> {
    let mut tries: Vec<&EncounterView> = Vec::new();
    let fights = newest_first
        .filter(|f| f.start_us != start_us && f.boss_start_hp.is_none_or(|hp| hp >= JOINED_LATE_PCT))
        .filter(|f| f.boss_casts.iter().any(|c| c.boss_type == Some(boss)));
    for fight in fights {
        if fight.end == Some(FightEnd::Kill) {
            let kill = length(fight);
            return Some(tries.into_iter().find(|t| length(t) >= kill).unwrap_or(fight));
        }
        tries.push(fight);
    }
    tries.truncate(TRIES);
    let longest = tries.iter().map(|t| length(t)).fold(0.0, f64::max);
    tries.into_iter().find(|t| length(t) >= longest * GOOD_TRY)
}

/// The boss a fight's timers are for: its main target, else the first boss that cast.
pub(crate) fn boss_of(enc: &EncounterView, counts: &CastCounts) -> Option<u32> {
    enc.target_type.or(counts.boss_type)
}

/// The model of the pull going on and the marks learnt for it, kept: the history can be
/// thousands of fights, and they're asked for several times a second.
#[derive(Debug, Default)]
pub(crate) struct Kept {
    chosen: Option<(Pull, Option<Arc<Model>>)>,
    learnt: Option<(Pull, Arc<[Mark]>)>,
}

/// What the choice was made for: made again once any of it is another.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Pull {
    pub(crate) boss: u32,
    /// When this fight began.
    pub(crate) start_us: u64,
    /// How many fights the history has, and when the newest began (a full history stays as
    /// long as it is when a fight is added).
    pub(crate) fights: usize,
    pub(crate) newest_us: Option<u64>,
}

impl Kept {
    /// The model for this pull. `newest_first` gives the history's fights, and is only asked
    /// for them when a model has to be chosen.
    pub(crate) fn model<'a, I: Iterator<Item = &'a EncounterView>>(&mut self, pull: Pull, newest_first: impl FnOnce() -> I) -> Option<Arc<Model>> {
        if let Some((_, model)) = self.chosen.as_ref().filter(|(of, _)| *of == pull) {
            return model.clone();
        }
        let model = choose(pull.boss, pull.start_us, newest_first()).map(|f| Arc::new(Model::of(pull.boss, f)));
        self.chosen = Some((pull, model.clone()));
        model
    }

    /// The marks learnt for this pull's boss, from the history's fights as [`Kept::model`] has
    /// them. Not to be asked for a boss with a script, nor with learnt marks turned off.
    pub(crate) fn learnt<'a, I: Iterator<Item = &'a EncounterView>>(&mut self, pull: Pull, newest_first: impl FnOnce() -> I) -> Arc<[Mark]> {
        if let Some((_, marks)) = self.learnt.as_ref().filter(|(of, _)| *of == pull) {
            return marks.clone();
        }
        let marks: Arc<[Mark]> = learntmarks::learn(pull.boss, newest_first().filter(|f| f.start_us != pull.start_us)).into();
        self.learnt = Some((pull, marks.clone()));
        marks
    }
}

/// Of a boss's casts under way (the one that comes first before the rest): the one the
/// meter's cast line has, the first that's `shown`; and the one to warn of, the first of
/// those that's a `danger`.
fn pick_live(live: Vec<LiveBossCast>, shown: impl Fn(u32) -> bool, danger: impl Fn(&LiveBossCast) -> bool) -> (Option<LiveBossCast>, Option<LiveBossCast>) {
    let mut live = live.into_iter().filter(|c| shown(c.skill)).peekable();
    let line = live.peek().cloned();
    (line, live.find(|c| danger(c)))
}

/// What the rows are worked out from, besides the fight itself.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct By<'a> {
    /// The earlier fight to go by.
    pub(crate) model: Option<&'a Model>,
    /// What's proved of this boss. None: it has no script.
    pub(crate) script: Option<&'a Script>,
    /// Its casts so far in this pull.
    pub(crate) moves: &'a [BossMove],
    /// Marks learnt from your own fights, for a boss with no script.
    pub(crate) learnt: &'a [Mark],
}

impl By<'_> {
    /// The longest this skill took to cast and then to land in the earlier fight.
    fn longest(&self, skill: u32) -> (u32, u32) {
        self.model.map_or((0, 0), |m| m.longest(skill))
    }
}

/// The boss casts to show: not routine (cast [`ROUTINE_CASTS`] times or more in the model
/// fight, or in this one so far: `counts`). Picks the live cast for the meter's line and the
/// one to warn of (see [`pick_live`]), and gives what comes next, and apart from that the very
/// next for the meter's "next" line: by the boss's script ([`by_script`]), or for a boss with
/// none by the earlier fight ([`by_model`]).
pub(crate) fn boss_casts_to_show(
    by: By,
    name: impl Fn(u32) -> Option<String>,
    marks: &BTreeMap<u32, bool>,
    timers: &BTreeMap<u32, bool>,
    enc: &mut EncounterView,
    counts: &CastCounts,
) -> (BossAhead, Option<NextCast>) {
    let routine = |skill: u32| counts.times(skill) >= ROUTINE_CASTS || by.model.is_some_and(|m| m.counts.times(skill) >= ROUTINE_CASTS);
    let (line, cast) = pick_live(
        std::mem::take(&mut enc.boss_live),
        |skill| !routine(skill) || marks.get(&skill) == Some(&true),
        // (Its landing areas last time, for a cast that hasn't gone off yet.)
        |c| dangerous(marks, c.skill, c.cast_ms, c.lands_ms.max(by.longest(c.skill).1)),
    );
    enc.boss_cast = line;
    let mut ahead = BossAhead { cast_danger: cast.is_some(), cast, hp_pct: enc.boss_hp_pct, ..Default::default() };
    let next;
    if let Some(script) = by.script {
        (ahead.rows, next) = by_script(&by, script, name, marks, timers, enc);
        ahead.passed_pct = passed(script.casts.iter().filter(|c| has_row(c, marks, timers)).filter_map(|c| c.at_hp), enc.boss_hp_pct);
    } else {
        (ahead.rows, next) = by_model(&by, name, marks, timers, enc, boss_of(enc, counts), routine);
        ahead.passed_pct = passed(learnt_to_show(by.learnt, marks, timers, enc).map(|m| m.at_hp), enc.boss_hp_pct);
    }
    (ahead, next)
}

/// The boss is staggered, and casts again as that ends.
fn down_row(enc: &EncounterView) -> Option<Row> {
    let secs = |ms: u32| f64::from(ms) / 1000.0;
    enc.boss_down.map(|d| Row {
        id: "down".into(),
        kind: Kind::Down,
        skill: 0,
        name: None,
        cast_ms: 0,
        mark: None,
        in_s: Some(secs(d.left_ms)),
        of_s: Some(secs(d.total_ms)),
        learnt: false,
        bar: true,
        card: false,
    })
}

/// A time of an earlier fight's.
fn about_row(at_s: f64, c: &NextCast, card: bool) -> Row {
    Row {
        id: format!("{}@{at_s:.1}", c.skill),
        kind: Kind::About,
        skill: c.skill,
        name: c.skill_name.clone(),
        cast_ms: c.cast_ms,
        mark: None,
        in_s: Some(c.in_s),
        of_s: Some(ABOUT_OF_S),
        learnt: false,
        bar: c.timer,
        card,
    }
}

/// The order rows are shown in: what has a second first, what waits for the boss's HP last,
/// its next mark before the ones under it.
fn in_order(rows: &mut [Row]) {
    let place = |r: &Row| match r.kind {
        Kind::Down => (0, 0.0),
        Kind::Count => (1, r.in_s.unwrap_or(0.0)),
        Kind::Next => (2, 0.0),
        Kind::Any => (3, 0.0),
        Kind::Soon => (4, 0.0),
        Kind::Cool | Kind::About => (5, r.in_s.unwrap_or(0.0)),
        Kind::Hp => (6, -f64::from(r.mark.unwrap_or(0.0))),
    };
    rows.sort_by(|a, b| {
        let ((a, a_s), (b, b_s)) = (place(a), place(b));
        a.cmp(&b).then(a_s.total_cmp(&b_s))
    });
}

/// Of rows in order, the [`MOST_ROWS`] there's place for, [`HP_ROWS`] of them kept for those
/// that wait for the boss's HP; then those with no row of their own, which take none.
fn with_places(rows: Vec<Row>) -> Vec<Row> {
    let (shown, cards): (Vec<Row>, Vec<Row>) = rows.into_iter().partition(|r| r.bar);
    let (hp, mut out): (Vec<Row>, Vec<Row>) = shown.into_iter().partition(|r| r.kind == Kind::Hp);
    out.truncate(MOST_ROWS - hp.len().min(HP_ROWS));
    let left = MOST_ROWS - out.len();
    out.extend(hp.into_iter().take(left).chain(cards));
    out
}

/// What you chose for a cast that goes by several skills: on for one of them is on.
fn choice(of: &BTreeMap<u32, bool>, skills: &[u32]) -> Option<bool> {
    skills.iter().filter_map(|s| of.get(s).copied()).reduce(|a, b| a || b)
}

/// Whether a script's cast has a row: as you set its timer, else not with its warning turned
/// off, nor when it's off by itself.
fn has_row(cast: &Cast, marks: &BTreeMap<u32, bool>, timers: &BTreeMap<u32, bool>) -> bool {
    choice(timers, &cast.skills).unwrap_or(choice(marks, &cast.skills) != Some(false) && !cast.off)
}

/// The lowest of these marks (those you see) the boss's HP has passed.
fn passed(seen: impl Iterator<Item = f32>, hp_pct: Option<f32>) -> f32 {
    seen.filter(|mark| hp_pct.is_some_and(|hp| hp <= *mark)).fold(FULL_PCT, f32::min)
}

/// The learnt marks that can have a row in this pull: not those you turned off (the timer, or
/// the warning with the timer left alone); and if you joined late, only of first uses, as how
/// many there were before you came isn't known.
fn learnt_to_show<'a>(
    learnt: &'a [Mark],
    marks: &'a BTreeMap<u32, bool>,
    timers: &'a BTreeMap<u32, bool>,
    enc: &EncounterView,
) -> impl Iterator<Item = &'a Mark> {
    let start_hp = enc.boss_start_hp;
    let seen = move |m: &&Mark| start_hp.is_some_and(|hp| hp >= JOINED_LATE_PCT || m.nth == 1);
    let on = |m: &&Mark| timers.get(&m.skill).copied().unwrap_or(marks.get(&m.skill) != Some(&false));
    learnt.iter().filter(seen).filter(on)
}

/// The rows of the learnt marks: each waits for the boss's HP, then is "soon" until it's cast
/// or the boss has gone on to [`LET_GO`] others. Never a second, and never a card.
fn learnt_rows(by: &By, name: impl Fn(u32) -> Option<String>, marks: &BTreeMap<u32, bool>, timers: &BTreeMap<u32, bool>, enc: &EncounterView) -> Vec<Row> {
    let (Some(_), Some(hp), Some(start_hp)) = (enc.boss_now_s, enc.boss_hp_pct, enc.boss_start_hp) else { return Vec::new() };
    let moves = || by.moves.iter().filter(|m| !m.down);
    // (A mark at or over the HP you came at: it was cast before you did.)
    let ahead = learnt_to_show(by.learnt, marks, timers, enc).filter(|m| m.at_hp < start_hp);
    let kind = |m: &Mark| {
        if moves().filter(|c| c.skill == m.skill).count() >= m.nth {
            return None;
        }
        if hp > m.at_hp {
            return Some(Kind::Hp);
        }
        let others = moves().filter(|c| c.skill != m.skill && c.cast_ms > 0 && c.hp_pct.is_some_and(|hp| hp <= m.at_hp)).count();
        (others < LET_GO).then_some(Kind::Soon)
    };
    let row = |m: &Mark| {
        Some(Row {
            id: format!("{}:{}:learnt", m.skill, m.nth),
            kind: kind(m)?,
            skill: m.skill,
            name: name(m.skill),
            cast_ms: m.cast_ms,
            mark: Some(m.at_hp),
            in_s: None,
            of_s: None,
            learnt: true,
            bar: true,
            card: false,
        })
    };
    ahead.filter_map(row).collect()
}

/// What comes next by the boss's script (see [`bossrows`]). Of the earlier fight there's only
/// when the opening came, and casts the script says nothing of that you marked yourself, until
/// the pull goes its own way.
///
/// The "next" line has the first countdown; with none, the next mark, unless something comes
/// before that which has no second (not one on a cooldown that is cast whenever: a mark's may
/// well come first).
fn by_script(
    by: &By,
    script: &Script,
    name: impl Fn(u32) -> Option<String>,
    marks: &BTreeMap<u32, bool>,
    timers: &BTreeMap<u32, bool>,
    enc: &EncounterView,
) -> (Vec<Row>, Option<NextCast>) {
    let mut rows: Vec<Row> = down_row(enc).into_iter().collect();
    let Some(now_s) = enc.boss_now_s else { return (rows, None) };
    let staggers: Vec<f64> = enc.boss_staggers.iter().filter(|s| s.boss_type == Some(script.boss_type)).map(|s| s.at_s).collect();
    let so_far = SoFar { now_s, hp_pct: enc.boss_hp_pct, start_hp: enc.boss_start_hp, moves: by.moves, staggers: &staggers, down: enc.boss_down.is_some() };
    let last_time = by.model.map_or(&[][..], |m| &m.casts);
    let mut whenever = Vec::new();

    for r in bossrows::rows(script, &so_far) {
        let cast = &script.casts[r.entry];
        let (mut in_s, mut of_s) = (r.in_s, r.of_s);
        if r.kind == Kind::About {
            let Some(at_s) = last_time.iter().find(|c| cast.skills.contains(&c.skill)).map(|c| c.at_s).filter(|at| *at > now_s) else { continue };
            (in_s, of_s) = (Some(at_s - now_s), Some(ABOUT_OF_S));
        }
        let bar = has_row(cast, marks, timers);
        let card = r.kind == Kind::Count && choice(marks, &cast.skills).unwrap_or(!cast.off);
        if !bar && !card {
            continue;
        }
        let first = cast.skills[0];
        let (skill, name) = cast.skills.iter().find_map(|s| Some((*s, Some(name(*s)?)))).unwrap_or((first, None));
        let seen = by.moves.iter().filter(|m| cast.skills.contains(&m.skill)).map(|m| m.cast_ms);
        let cast_ms = seen.chain(cast.skills.iter().map(|s| by.longest(*s).0)).max().unwrap_or(0);
        let which = match cast.nth.or(cast.at_hp.map(|_| 1)) {
            Some(nth) => nth.to_string(),
            None if cast.again.is_some() => "again".into(),
            None => "from".into(),
        };
        if cast.again.is_some_and(|a| a.pick == Pick::Any) {
            whenever.push(format!("{first}:{which}"));
        }
        rows.push(Row { id: format!("{first}:{which}"), kind: r.kind, skill, name, cast_ms, mark: cast.at_hp, in_s, of_s, learnt: false, bar, card });
    }

    if bossrows::as_last_time(script, &so_far) {
        let yours = |skill: u32| match timers.get(&skill) {
            Some(on) => *on,
            None => marks.get(&skill) == Some(&true),
        };
        let ahead = last_time.iter().filter(|c| c.at_s > now_s && c.at_s - now_s <= UPCOMING_S);
        for c in ahead.filter(|c| yours(c.skill) && !script.casts.iter().any(|s| s.skills.contains(&c.skill))) {
            rows.push(about_row(c.at_s, &next_cast(c, now_s, &name, marks, timers), false));
        }
    }

    in_order(&mut rows);
    let shown = || rows.iter().filter(|r| r.bar);
    let line = shown().find(|r| r.kind == Kind::Count).or_else(|| {
        let waiting = shown().any(|r| matches!(r.kind, Kind::Next | Kind::Soon) && !whenever.contains(&r.id));
        shown().find(|r| r.kind == Kind::Hp).filter(|_| !waiting)
    });
    let next = line.map(|r| NextCast {
        skill: r.skill,
        skill_name: r.name.clone(),
        cast_ms: r.cast_ms,
        lands_ms: by.longest(r.skill).1,
        danger: marks.get(&r.skill).copied().unwrap_or(true),
        timer: true,
        in_s: r.in_s.unwrap_or(0.0),
        at_pct: r.mark.filter(|_| r.kind == Kind::Hp),
    });
    (with_places(rows), next)
}

/// A cast of the earlier fight's, as the next of this one.
fn next_cast(c: &BossCastView, now_s: f64, name: impl Fn(u32) -> Option<String>, marks: &BTreeMap<u32, bool>, timers: &BTreeMap<u32, bool>) -> NextCast {
    let danger = dangerous(marks, c.skill, c.cast_ms, c.lands_ms);
    NextCast {
        skill: c.skill,
        skill_name: name(c.skill),
        cast_ms: c.cast_ms,
        lands_ms: c.lands_ms,
        danger,
        timer: timers.get(&c.skill).copied().unwrap_or(danger),
        in_s: c.at_s - now_s,
        at_pct: None,
    }
}

/// What comes next (with a cast time or landing areas: a mechanic) by the earlier fight, from
/// where this one is: the casts with a warning or a timer, and apart from them the very next,
/// whatever it is, for the meter's "next" line.
///
/// From this boss's first stagger of the pull on, the model says nothing of what's next: only
/// the casts it's known to make after one come (`boss_follows`), and there's no "next" line.
/// Learnt marks come after either ([`learnt_rows`]).
fn by_model(
    by: &By,
    name: impl Fn(u32) -> Option<String>,
    marks: &BTreeMap<u32, bool>,
    timers: &BTreeMap<u32, bool>,
    enc: &EncounterView,
    boss: Option<u32>,
    routine: impl Fn(u32) -> bool,
) -> (Vec<Row>, Option<NextCast>) {
    let mut rows: Vec<Row> = down_row(enc).into_iter().collect();
    let mut next = None;
    let broke = boss.and_then(|_| enc.boss_staggers.iter().rfind(|s| s.boss_type == boss)).map(|s| s.at_s);
    if broke.is_some() || !enc.boss_follows.is_empty() {
        let follows = enc.boss_follows.iter().filter(|f| f.in_s > 0.0).map(|f| {
            let (cast_ms, lands_ms) = by.longest(f.skill);
            Row {
                id: format!("{}:from", f.skill),
                kind: Kind::Count,
                skill: f.skill,
                name: name(f.skill),
                cast_ms,
                mark: None,
                in_s: Some(f.in_s),
                // (Counted from the break.)
                of_s: Some(f.in_s + enc.boss_now_s.zip(broke).map_or(0.0, |(now, at)| (now - at).max(0.0))),
                learnt: false,
                bar: timers.get(&f.skill).copied().unwrap_or(true),
                card: dangerous(marks, f.skill, cast_ms, lands_ms),
            }
        });
        rows.extend(follows.filter(|r| r.card || r.bar).take(MOST_ROWS));
    } else if let (Some(now), Some(model)) = (enc.boss_now_s, by.model) {
        let mut ahead = model
            .casts
            .iter()
            .filter(|c| c.at_s > now && c.at_s - now <= UPCOMING_S)
            .filter(|c| marks.get(&c.skill) == Some(&true) || timers.get(&c.skill) == Some(&true) || (!routine(c.skill) && (c.cast_ms > 0 || c.lands_ms > 0)))
            .map(|c| (c.at_s, next_cast(c, now, &name, marks, timers)))
            .peekable();
        next = ahead.peek().map(|(_, c)| c.clone());
        rows.extend(ahead.filter(|(_, c)| c.danger || c.timer).take(MOST_ROWS).map(|(at_s, c)| about_row(at_s, &c, c.danger)));
    }
    // Learnt marks have what places are left, and none while there's a time for the same cast:
    // what this boss's timers always had stays as it was.
    let mut learnt = learnt_rows(by, name, marks, timers, enc);
    learnt.retain(|l| !rows.iter().any(|r| r.skill == l.skill));
    in_order(&mut learnt);
    let left = MOST_ROWS.saturating_sub(rows.iter().filter(|r| r.bar).count());
    rows.extend(learnt.into_iter().take(left));
    (rows, next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::meter::{BossDown, BossFollow, BossStagger};
    use std::cell::Cell;

    const BOSS: u32 = 7;
    const ADD: u32 = 8;

    /// A made-up fight against [`BOSS`]: when it began, how long it went on, and how it ended.
    fn fight(start_us: u64, secs: f64, end: Option<FightEnd>, casts: Vec<BossCastView>) -> EncounterView {
        let mut f: EncounterView = serde_json::from_value(serde_json::json!({
            "active": end.is_none(), "duration_s": secs, "total_damage": 0, "total_dps": 0.0, "target": null, "target_id": null,
            "target_type": BOSS, "target_boss": true, "target_count": 1, "start_us": start_us, "end_us": start_us, "players": []
        }))
        .unwrap();
        (f.boss_now_s, f.end, f.boss_casts) = (Some(secs), end, casts);
        f
    }

    fn cast(at_s: f64, skill: u32, cast_ms: u32) -> BossCastView {
        BossCastView { at_s, boss_type: Some(BOSS), skill, cast_ms, ..Default::default() }
    }

    fn live(skill: u32, cast_ms: u32) -> LiveBossCast {
        LiveBossCast { skill, skill_name: None, started_us: u64::from(skill), cast_ms, cast_left_ms: cast_ms, lands_ms: 0, lands_left_ms: 0 }
    }

    fn stagger(boss: u32) -> BossStagger {
        BossStagger { at_s: 5.0, end_s: None, boss_type: Some(boss) }
    }

    /// When the fight chosen for a new pull began (`fights` oldest first).
    fn chosen(fights: &[EncounterView]) -> Option<u64> {
        choose(BOSS, 1000, fights.iter().rev()).map(|f| f.start_us)
    }

    fn kill(start_us: u64, secs: f64) -> EncounterView {
        fight(start_us, secs, Some(FightEnd::Kill), vec![cast(3.0, 1, 3000)])
    }

    fn wipe(start_us: u64, secs: f64) -> EncounterView {
        fight(start_us, secs, Some(FightEnd::Wipe), vec![cast(3.0, 1, 3000)])
    }

    fn by(model: &Model) -> By<'_> {
        By { model: Some(model), ..Default::default() }
    }

    /// What's shown `now` seconds into a pull with this model fight: the skills of the list,
    /// and of the "next" line.
    fn shown(model: &EncounterView, marks: &[(u32, bool)], timers: &[(u32, bool)], enc: &mut EncounterView) -> (Vec<u32>, Option<u32>) {
        let map = |m: &[(u32, bool)]| m.iter().copied().collect::<BTreeMap<_, _>>();
        let (ahead, next) = boss_casts_to_show(by(&Model::of(BOSS, model)), |_| None, &map(marks), &map(timers), enc, &CastCounts::default());
        (ahead.rows.iter().map(|r| r.skill).collect(), next.map(|c| c.skill))
    }

    fn pull(now: f64) -> EncounterView {
        fight(1000, now, None, Vec::new())
    }

    #[test]
    fn a_boss_cast_warns_when_long_or_marking_the_ground_unless_marked() {
        let none = BTreeMap::new();
        // Short casts (the 2.0-2.2 s ones that chimed all fight) don't; 2.5 s and more do.
        assert!(!dangerous(&none, 1, 2000, 0));
        assert!(!dangerous(&none, 1, 2167, 0));
        assert!(dangerous(&none, 1, 2500, 0));
        assert!(dangerous(&none, 1, 4500, 0));
        // Marking the ground does, however short.
        assert!(dangerous(&none, 1, 700, 2150));
        // What you marked in the [boss] tab wins.
        let marks = BTreeMap::from([(1, true), (2, false)]);
        assert!(dangerous(&marks, 1, 500, 0));
        assert!(!dangerous(&marks, 2, 4500, 1000));
    }

    #[test]
    fn the_cast_shown_and_the_cast_warned_of_are_picked_each_on_its_own() {
        let pick = |casts: &[(u32, u32)]| {
            let casts = casts.iter().map(|&(skill, ms)| live(skill, ms)).collect();
            let (line, warn) = pick_live(casts, |skill| skill != 9, |c| c.cast_ms >= DANGER_CAST_MS);
            (line.map(|c| c.skill), warn.map(|c| c.skill))
        };
        // One that matters: both.
        assert_eq!(pick(&[(1, 3000)]), (Some(1), Some(1)));
        // A routine one is passed over, for the line and the warning, dangerous or not.
        assert_eq!(pick(&[(9, 3000), (1, 3000)]), (Some(1), Some(1)));
        // A harmless one that comes first has the line; the warning stays on the dangerous one.
        assert_eq!(pick(&[(2, 1000), (1, 3000), (3, 4000)]), (Some(2), Some(1)));
        assert_eq!(pick(&[(2, 1000)]), (Some(2), None));
        assert_eq!(pick(&[(9, 3000)]), (None, None));
        assert_eq!(pick(&[]), (None, None));
    }

    #[test]
    fn a_short_try_after_a_kill_never_takes_its_place() {
        assert_eq!(chosen(&[]), None);
        assert_eq!(chosen(&[kill(1, 90.0), wipe(2, 10.0)]), Some(1));
        // One that lasted as long does, the newest such; and a newer kill before either.
        assert_eq!(chosen(&[kill(1, 90.0), wipe(2, 90.0), wipe(3, 120.0), wipe(4, 89.0)]), Some(3));
        assert_eq!(chosen(&[wipe(1, 300.0), kill(2, 90.0), kill(3, 60.0), wipe(4, 30.0)]), Some(3));
        // However it ended, one that isn't a kill is a try.
        let mut by_hand = kill(2, 20.0);
        by_hand.end = Some(FightEnd::Manual);
        assert_eq!(chosen(&[kill(1, 90.0), by_hand]), Some(1));
    }

    #[test]
    fn with_no_kill_yet_the_newest_good_try_is_gone_by() {
        // At least a third as long as the longest.
        assert_eq!(chosen(&[wipe(1, 200.0), wipe(2, 67.0), wipe(3, 66.0), wipe(4, 10.0)]), Some(2));
        assert_eq!(chosen(&[wipe(1, 10.0)]), Some(1));
        // The longest of the newest 30: an older one doesn't count.
        let mut many = vec![wipe(1, 600.0)];
        many.extend((2..32).map(|i| wipe(i, 40.0)));
        assert_eq!(chosen(&many), Some(31));
        many.pop();
        assert_eq!(chosen(&many), Some(1));
    }

    #[test]
    fn only_a_whole_fight_of_this_boss_is_gone_by() {
        // Not the one going on.
        assert_eq!(chosen(&[kill(1, 90.0), kill(1000, 90.0)]), Some(1));
        // Not one joined late; one that doesn't say (an older fight) is let in.
        let hp = |mut f: EncounterView, pct| {
            f.boss_start_hp = pct;
            f
        };
        assert_eq!(chosen(&[hp(kill(1, 90.0), Some(99.6)), hp(kill(2, 90.0), Some(64.0))]), Some(1));
        assert_eq!(chosen(&[hp(kill(1, 90.0), Some(100.0)), hp(kill(2, 90.0), None)]), Some(2));
        assert_eq!(chosen(&[hp(kill(1, 90.0), Some(64.0))]), None);
        // Nor one in which it never cast, or only another boss did.
        let mut other = kill(2, 90.0);
        other.boss_casts[0].boss_type = Some(ADD);
        let mut silent = kill(3, 90.0);
        silent.boss_casts.clear();
        assert_eq!(chosen(&[kill(1, 90.0), other, silent]), Some(1));
    }

    #[test]
    fn a_fight_saved_without_its_boss_time_goes_by_its_length() {
        let old = |mut f: EncounterView| {
            f.boss_now_s = None;
            f
        };
        assert_eq!(chosen(&[old(kill(1, 90.0)), old(wipe(2, 89.0))]), Some(1));
        assert_eq!(chosen(&[old(kill(1, 90.0)), old(wipe(2, 91.0))]), Some(2));
    }

    #[test]
    fn the_choice_is_made_once_a_pull() {
        let fights = [kill(1, 90.0), kill(2, 90.0)];
        let asked = Cell::new(0);
        let mut kept = Kept::default();
        let mut ask = |boss, start_us, fights: &[EncounterView]| {
            let pull = Pull { boss, start_us, fights: fights.len(), newest_us: fights.last().map(|f| f.start_us) };
            kept.model(pull, || {
                asked.set(asked.get() + 1);
                fights.iter().rev()
            })
            .is_some()
        };
        for _ in 0..50 {
            assert!(ask(BOSS, 1000, &fights));
        }
        assert_eq!(asked.get(), 1);
        // Another pull, another boss (none found is an answer too), another fight saved.
        assert!(ask(BOSS, 1001, &fights));
        assert!(!ask(ADD, 1001, &fights) && !ask(ADD, 1001, &fights));
        assert_eq!(asked.get(), 3);
        assert!(ask(BOSS, 1001, &fights[..1]));
        // The history full: the oldest went as the newest came.
        assert!(ask(BOSS, 1001, &fights[1..]));
        assert_eq!(asked.get(), 5);
    }

    #[test]
    fn casts_made_while_down_and_another_bosss_are_left_out_but_not_stopped_ones() {
        let mut casts: Vec<_> = (1..=4).map(|i| cast(f64::from(i) * 10.0, i, 3000)).collect();
        casts[0].stopped = true;
        casts[1].down = true;
        casts[2].boss_type = Some(ADD);
        let model = fight(1, 90.0, Some(FightEnd::Kill), casts);
        assert_eq!(shown(&model, &[], &[], &mut pull(1.0)), (vec![1, 4], Some(1)));
    }

    #[test]
    fn a_routine_cast_stays_one_when_a_stagger_stopped_it_once() {
        let mut casts: Vec<_> = (1..=8).map(|i| cast(f64::from(i) * 5.0, 1, 3000)).collect();
        casts[3].stopped = true;
        let model = fight(1, 90.0, Some(FightEnd::Kill), casts);
        assert_eq!(shown(&model, &[], &[], &mut pull(1.0)), (vec![], None));
        // Marked by you, it's shown.
        assert_eq!(shown(&model, &[(1, true)], &[], &mut pull(1.0)).0, [1; 5]);
    }

    #[test]
    fn harmless_casts_dont_take_the_places_of_dangerous_ones() {
        let mut casts: Vec<_> = (1..=6).map(|i| cast(f64::from(i) * 4.0, i, 1000)).collect();
        casts.push(cast(40.0, 20, 3000));
        casts.push(cast(61.0, 21, 3000));
        casts.push(cast(62.0, 22, 3000)); // over a minute ahead
        let model = fight(1, 90.0, Some(FightEnd::Kill), casts);
        // (The "next" line has the very next, harmless or not.)
        assert_eq!(shown(&model, &[], &[], &mut pull(1.0)), (vec![20, 21], Some(1)));
        // A harmless one with its timer on is in the list, and one marked harmless isn't.
        assert_eq!(shown(&model, &[(20, false)], &[(3, true)], &mut pull(1.0)), (vec![3, 21], Some(1)));
        // Five at most.
        let many = fight(1, 90.0, Some(FightEnd::Kill), (1..=7).map(|i| cast(f64::from(i) * 4.0, i, 3000)).collect());
        assert_eq!(shown(&many, &[], &[], &mut pull(5.0)), (vec![2, 3, 4, 5, 6], Some(2)));
    }

    #[test]
    fn a_next_cast_says_when_and_what() {
        let mut long = cast(12.5, 1, 1000);
        long.lands_ms = 1500;
        let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), vec![long]));
        let none = BTreeMap::new();
        let (ahead, next) = boss_casts_to_show(by(&model), |s| Some(format!("cast {s}")), &none, &BTreeMap::from([(1, false)]), &mut pull(2.0), &CastCounts::default());
        let it = NextCast { skill: 1, skill_name: Some("cast 1".into()), cast_ms: 1000, lands_ms: 1500, danger: true, timer: false, in_s: 10.5, at_pct: None };
        let row = Row {
            id: "1@12.5".into(),
            kind: Kind::About,
            skill: 1,
            name: Some("cast 1".into()),
            cast_ms: 1000,
            mark: None,
            in_s: Some(10.5),
            of_s: Some(30.0),
            learnt: false,
            bar: false,
            card: true,
        };
        assert_eq!((ahead.rows, next), (vec![row], Some(it)));
        // With no earlier fight, or no pull to count from, nothing's ahead.
        let nothing = |by, enc: &mut EncounterView| {
            let (ahead, next) = boss_casts_to_show(by, |_| None, &none, &none, enc, &CastCounts::default());
            ahead.rows.is_empty() && next.is_none()
        };
        assert!(nothing(By::default(), &mut pull(2.0)));
        let mut unpulled = pull(2.0);
        unpulled.boss_now_s = None;
        assert!(nothing(by(&model), &mut unpulled));
    }

    #[test]
    fn the_first_stagger_ends_the_last_fights_times() {
        let model = fight(1, 90.0, Some(FightEnd::Kill), vec![cast(10.0, 1, 3000), cast(20.0, 2, 3000)]);
        let mut enc = pull(6.0);
        // An add's stagger doesn't.
        enc.boss_staggers = vec![stagger(ADD)];
        assert_eq!(shown(&model, &[], &[], &mut enc), (vec![1, 2], Some(1)));
        enc.boss_staggers.push(stagger(BOSS));
        assert_eq!(shown(&model, &[], &[], &mut enc), (vec![], None));
        // Nor do your marks bring them back.
        assert_eq!(shown(&model, &[(1, true)], &[(2, true)], &mut enc), (vec![], None));
        // What the model says of a cast under way still holds: how it lands, and routine ones.
        let mut ground = cast(20.0, 2, 1000);
        ground.lands_ms = 2000;
        let mut casts = vec![ground];
        casts.extend((1..=8).map(|i| cast(f64::from(i), 3, 3000)));
        let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), casts));
        enc.boss_live = vec![live(3, 3000), live(2, 1000)];
        let (ahead, _) = boss_casts_to_show(by(&model), |_| None, &BTreeMap::new(), &BTreeMap::new(), &mut enc, &CastCounts::default());
        assert_eq!((ahead.cast.map(|c| c.skill), ahead.cast_danger), (Some(2), true));
        assert_eq!(enc.boss_cast.map(|c| c.skill), Some(2));
    }

    #[test]
    fn what_follows_a_stagger_takes_their_place() {
        let model = fight(1, 90.0, Some(FightEnd::Kill), vec![cast(10.0, 1, 3000), cast(20.0, 2, 3000)]);
        let mut enc = pull(6.0);
        enc.boss_staggers = vec![stagger(BOSS)];
        enc.boss_follows = vec![BossFollow { skill: 2, in_s: 9.5 }, BossFollow { skill: 5, in_s: 19.5 }];
        assert_eq!(shown(&model, &[], &[], &mut enc), (vec![2, 5], None));
        // A timer, unless you turned it off; a warning by the usual rule, and its cast time
        // the model fight's.
        let none = BTreeMap::new();
        let next = |timers: &BTreeMap<u32, bool>, enc: &mut EncounterView| {
            let (ahead, _) = boss_casts_to_show(by(&Model::of(BOSS, &model)), |_| None, &none, timers, enc, &CastCounts::default());
            ahead.rows.iter().map(|r| (r.skill, r.cast_ms, r.card, r.bar, r.in_s.unwrap())).collect::<Vec<_>>()
        };
        assert_eq!(next(&none, &mut enc), [(2, 3000, true, true, 9.5), (5, 0, false, true, 19.5)]);
        // (A dangerous one turned off is still warned of.)
        assert_eq!(next(&BTreeMap::from([(2, false), (5, false)]), &mut enc), [(2, 3000, true, false, 9.5)]);
        // One that's due has nothing left to count, and with no earlier fight they show too.
        enc.boss_follows[0].in_s = -0.5;
        assert_eq!(next(&none, &mut enc), [(5, 0, false, true, 19.5)]);
        let (ahead, _) = boss_casts_to_show(By::default(), |_| None, &none, &none, &mut enc, &CastCounts::default());
        assert_eq!(ahead.rows.len(), 1);
    }

    #[test]
    fn the_timers_are_the_main_targets() {
        let counts = CastCounts { boss_type: Some(ADD), ..Default::default() };
        let mut enc = pull(1.0);
        assert_eq!(boss_of(&enc, &counts), Some(BOSS));
        enc.target_type = None;
        assert_eq!(boss_of(&enc, &counts), Some(ADD));
    }

    /// A made-up boss's script, of these casts; its one ordinary move, 104, takes 4 s.
    fn script(casts: serde_json::Value) -> Script {
        let file: meter_core::bossscript::ScriptFile = serde_json::from_value(serde_json::json!({
            "bosses": [{ "modes": [{ "type": BOSS }], "lengths": { "104": 4.0 }, "casts": casts }]
        }))
        .unwrap();
        (*file.scripts()[&BOSS]).clone()
    }

    fn mv(at_s: f64, skill: u32) -> BossMove {
        BossMove::from(&cast(at_s, skill, 0))
    }

    /// A pull seen from the start, with the boss's HP at this.
    fn at_hp(now: f64, hp: f32) -> EncounterView {
        let mut enc = pull(now);
        (enc.boss_start_hp, enc.boss_hp_pct) = (Some(100.0), Some(hp));
        enc
    }

    /// The "next" line's skill, seconds and mark.
    type Line = (u32, f64, Option<f32>);

    /// The rows of a boss with a script, each as "id kind" (`-`: no row, its card alone; `!`:
    /// with a card), and the "next" line's skill, seconds and mark.
    fn scripted(
        by: By,
        marks: &[(u32, bool)],
        timers: &[(u32, bool)],
        enc: &mut EncounterView,
    ) -> (Vec<String>, Option<Line>) {
        let map = |m: &[(u32, bool)]| m.iter().copied().collect::<BTreeMap<_, _>>();
        let (ahead, next) = boss_casts_to_show(by, |_| None, &map(marks), &map(timers), enc, &CastCounts::default());
        let said = |r: &Row| format!("{}{} {:?}{}", if r.bar { "" } else { "-" }, r.id, r.kind, if r.card { "!" } else { "" });
        (ahead.rows.iter().map(said).collect(), next.map(|n| (n.skill, n.in_s, n.at_pct)))
    }

    #[test]
    fn a_row_of_each_kind_as_its_sent() {
        let one_of_each = script(serde_json::json!([
            { "skills": [201], "nth": 1, "at_hp": 80 },
            { "skills": [202], "nth": 1, "at_hp": 70 },
            { "skills": [203, 204], "nth": 1, "at_hp": 31.5 },
            { "skills": [205], "again": { "s": 40, "pick": "any" } },
            { "skills": [206], "again": { "s": 20, "pick": "any" } }
        ]));
        let moves = [mv(1.0, 205), mv(2.0, 206), mv(28.0, 104)];
        let name = |skill: u32| [(201, "Made-up Blow"), (204, "Made-up Wave")].iter().find(|(s, _)| *s == skill).map(|(_, n)| n.to_string());
        let sent = |by: By, enc: &mut EncounterView| {
            let (ahead, next) = boss_casts_to_show(by, name, &BTreeMap::new(), &BTreeMap::new(), enc, &CastCounts::default());
            // (As text: that's how the page gets it, and one decimal stays one.)
            let json = |s: String| serde_json::from_str::<serde_json::Value>(&s).unwrap();
            (json(serde_json::to_string(&ahead).unwrap()), json(serde_json::to_string(&next).unwrap()))
        };
        let by = By { script: Some(&one_of_each), moves: &moves, ..Default::default() };
        let (ahead, next) = sent(by, &mut at_hp(30.0, 63.4));
        assert_eq!(
            ahead,
            serde_json::json!({
                "cast": null, "cast_danger": false, "hp_pct": 63.4, "passed_pct": 70.0,
                "rows": [
                    { "id": "201:1", "kind": "count", "skill": 201, "name": "Made-up Blow", "cast_ms": 0, "mark": 80.0, "in_s": 2.0, "of_s": 4.0, "learnt": false, "bar": true, "card": true },
                    { "id": "206:again", "kind": "any", "skill": 206, "name": null, "cast_ms": 0, "mark": null, "in_s": null, "of_s": null, "learnt": false, "bar": true, "card": false },
                    { "id": "202:1", "kind": "soon", "skill": 202, "name": null, "cast_ms": 0, "mark": 70.0, "in_s": null, "of_s": null, "learnt": false, "bar": true, "card": false },
                    { "id": "205:again", "kind": "cool", "skill": 205, "name": null, "cast_ms": 0, "mark": null, "in_s": 11.0, "of_s": 40.0, "learnt": false, "bar": true, "card": false },
                    { "id": "203:1", "kind": "hp", "skill": 204, "name": "Made-up Wave", "cast_ms": 0, "mark": 31.5, "in_s": null, "of_s": null, "learnt": false, "bar": true, "card": false }
                ]
            })
        );
        assert_eq!(next, serde_json::json!({ "skill": 201, "skill_name": "Made-up Blow", "cast_ms": 0, "lands_ms": 0, "danger": true, "timer": true, "in_s": 2.0 }));
        // Staggered.
        let mut enc = at_hp(30.0, 75.0);
        enc.boss_staggers = vec![BossStagger { at_s: 29.0, end_s: None, boss_type: Some(BOSS) }];
        enc.boss_down = Some(BossDown { since_us: 0, total_ms: 5100, left_ms: 4100 });
        let (ahead, next) = sent(by, &mut enc);
        assert_eq!(
            [&ahead["rows"][0], &ahead["rows"][1]],
            [
                &serde_json::json!({ "id": "down", "kind": "down", "skill": 0, "name": null, "cast_ms": 0, "mark": null, "in_s": 4.1, "of_s": 5.1, "learnt": false, "bar": true, "card": false }),
                &serde_json::json!({ "id": "201:1", "kind": "next", "skill": 201, "name": "Made-up Blow", "cast_ms": 0, "mark": 80.0, "in_s": null, "of_s": null, "learnt": false, "bar": true, "card": false })
            ]
        );
        assert!(next.is_null());
        // Waiting for its HP, on the "next" line.
        let (_, next) = sent(by, &mut at_hp(30.0, 90.0));
        assert_eq!(next, serde_json::json!({ "skill": 201, "skill_name": "Made-up Blow", "cast_ms": 0, "lands_ms": 0, "danger": true, "timer": true, "in_s": 0.0, "at_pct": 80.0 }));
        // An earlier fight's second, and no boss at all.
        let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), vec![cast(12.5, 201, 3000)]));
        let (ahead, _) = sent(super::tests::by(&model), &mut pull(2.0));
        assert_eq!(
            ahead,
            serde_json::json!({
                "cast": null, "cast_danger": false, "hp_pct": null, "passed_pct": 100.0,
                "rows": [{ "id": "201@12.5", "kind": "about", "skill": 201, "name": "Made-up Blow", "cast_ms": 3000, "mark": null, "in_s": 10.5, "of_s": 30.0, "learnt": false, "bar": true, "card": true }]
            })
        );
        let none = serde_json::to_value(BossAhead::default()).unwrap();
        assert_eq!(none, serde_json::json!({ "cast": null, "cast_danger": false, "hp_pct": null, "passed_pct": 100.0, "rows": [] }));
    }

    #[test]
    fn your_choices_for_a_scripts_casts() {
        let s = script(serde_json::json!([
            { "skills": [201, 202], "nth": 1, "at_hp": 80 },
            { "skills": [203], "nth": 1, "at_hp": 50, "off": true },
            { "skills": [204], "nth": 1, "at_hp": 30 }
        ]));
        let moves = [mv(10.0, 104)];
        let by = By { script: Some(&s), moves: &moves, ..Default::default() };
        let rows = |marks: &[(u32, bool)], timers: &[(u32, bool)], hp: f32| scripted(by, marks, timers, &mut at_hp(11.0, hp)).0;
        // By itself: a row and a card, but for the one that's off.
        assert_eq!(rows(&[], &[], 79.0), ["201:1 Count!", "204:1 Hp"]);
        // The timer off (of either skill it goes by): its card alone, and only as it's coming.
        assert_eq!(rows(&[], &[(202, false)], 79.0), ["204:1 Hp", "-201:1 Count!"]);
        assert_eq!(rows(&[], &[(202, false)], 81.0), ["204:1 Hp"]);
        // The warning off: neither, unless you set the timer on.
        assert_eq!(rows(&[(201, false)], &[], 79.0), ["204:1 Hp"]);
        assert_eq!(rows(&[(201, false)], &[(201, true)], 79.0), ["201:1 Count", "204:1 Hp"]);
        // The one that's off, turned on.
        assert_eq!(rows(&[], &[(203, true)], 79.0), ["201:1 Count!", "203:1 Hp", "204:1 Hp"]);
        // Hidden or not, the boss casts it first.
        let done = [mv(8.0, 201), moves[0]];
        let by = By { moves: &done, ..by };
        assert_eq!(scripted(by, &[], &[], &mut at_hp(11.0, 29.0)).0, ["204:1 Soon"]);
        assert_eq!(scripted(by, &[(203, true)], &[], &mut at_hp(11.0, 29.0)).0, ["204:1 Soon", "-203:1 Count!"]);
    }

    #[test]
    fn the_marks_passed_are_those_you_see() {
        let s = script(serde_json::json!([
            { "skills": [201], "nth": 1, "at_hp": 80 },
            { "skills": [203], "nth": 1, "at_hp": 50, "off": true }
        ]));
        let passed = |hp: Option<f32>, timers: &[(u32, bool)]| {
            let mut enc = at_hp(5.0, 0.0);
            enc.boss_hp_pct = hp;
            let by = By { script: Some(&s), ..Default::default() };
            boss_casts_to_show(by, |_| None, &BTreeMap::new(), &timers.iter().copied().collect(), &mut enc, &CastCounts::default()).0.passed_pct
        };
        assert_eq!([Some(80.1), Some(80.0), Some(20.0), None].map(|hp| passed(hp, &[])), [100.0, 80.0, 80.0, 100.0]);
        assert_eq!(passed(Some(20.0), &[(203, true)]), 50.0);
    }

    #[test]
    fn the_line_says_no_mark_while_something_comes_before_it() {
        let s = script(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }, { "skills": [202], "nth": 1, "at_hp": 31 }]));
        let moves = [mv(10.0, 104)];
        let by = By { script: Some(&s), moves: &moves, ..Default::default() };
        let line = |now: f64, hp: f32, timers: &[(u32, bool)]| scripted(by, &[], timers, &mut at_hp(now, hp)).1;
        assert_eq!(line(11.0, 90.0, &[]), Some((201, 0.0, Some(80.0))));
        assert_eq!(line(11.0, 79.0, &[]), Some((201, 3.0, None)));
        // Its second not known any more: not the other's mark.
        assert_eq!(line(15.0, 79.0, &[]), None);
        // A hidden one is left out of it.
        assert_eq!(line(15.0, 79.0, &[(201, false)]), Some((202, 0.0, Some(31.0))));
        // One that comes whenever, if only "soon", doesn't hold the mark's back.
        let s = script(serde_json::json!([{ "skills": [201], "again": { "s": 20, "pick": "any" }, "say": "soon" }, { "skills": [202], "nth": 1, "at_hp": 31 }]));
        let soon = [mv(10.0, 201)];
        assert_eq!(
            scripted(By { script: Some(&s), moves: &soon, ..Default::default() }, &[], &[], &mut at_hp(40.0, 79.0)),
            (vec!["201:again Soon".into(), "202:1 Hp".into()], Some((202, 0.0, Some(31.0))))
        );
        // Nor is a cooldown or an earlier fight's second what's next.
        assert_eq!(scripted(by, &[], &[(201, false), (202, false)], &mut at_hp(11.0, 90.0)).1, None);
    }

    #[test]
    fn of_an_earlier_fight_a_scripted_boss_has_its_opening_and_what_you_marked() {
        let s = script(serde_json::json!([
            { "skills": [201], "nth": 1, "opening": true },
            { "skills": [202], "nth": 1, "at_hp": 80 }
        ]));
        let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), vec![cast(12.0, 201, 3000), cast(20.0, 301, 3000), cast(25.0, 302, 3000), cast(40.0, 201, 3000), cast(41.0, 202, 3000)]));
        let by = By { model: Some(&model), script: Some(&s), ..Default::default() };
        let rows = |by: By, marks: &[(u32, bool)], timers: &[(u32, bool)], enc: &mut EncounterView| scripted(by, marks, timers, enc);
        // No card for a time that's a guess, and it's not on the meter's line.
        assert_eq!(rows(by, &[], &[], &mut at_hp(2.0, 99.0)), (vec!["201:1 About".into(), "202:1 Hp".into()], Some((202, 0.0, Some(80.0)))));
        // Casts the script doesn't know, by your timer or your warning.
        let yours = ["201:1 About", "301@20.0 About", "302@25.0 About", "202:1 Hp"];
        assert_eq!(rows(by, &[(302, true)], &[(301, true)], &mut at_hp(2.0, 99.0)).0, yours);
        assert_eq!(rows(by, &[(302, true)], &[(302, false)], &mut at_hp(2.0, 99.0)).0, ["201:1 About", "202:1 Hp"]);
        // Its second come and gone, and none for the later one.
        assert_eq!(rows(by, &[], &[], &mut at_hp(12.0, 99.0)).0, ["202:1 Hp"]);
        // The first cast at a mark, or a stagger, ends them all; so does coming late.
        let mark = [mv(3.0, 202)];
        assert!(rows(By { moves: &mark, ..by }, &[], &[(301, true)], &mut at_hp(4.0, 79.0)).0.is_empty());
        let mut enc = at_hp(4.0, 99.0);
        enc.boss_staggers = vec![stagger(ADD)];
        assert_eq!(rows(by, &[], &[(301, true)], &mut enc).0.len(), 3);
        enc.boss_staggers.push(stagger(BOSS));
        assert_eq!(rows(by, &[], &[(301, true)], &mut enc).0, ["202:1 Hp"]);
        let mut enc = at_hp(4.0, 60.0);
        enc.boss_start_hp = Some(64.0);
        assert!(rows(by, &[], &[(301, true)], &mut enc).0.is_empty());
        // No earlier fight, or its second unknown in it.
        assert_eq!(rows(By { model: None, ..by }, &[], &[], &mut at_hp(2.0, 99.0)).0, ["202:1 Hp"]);
    }

    #[test]
    fn five_rows_in_their_order_and_two_kept_for_marks() {
        let again = |skill: u32, s: u32| serde_json::json!({ "skills": [skill], "again": { "s": s, "pick": "any" } });
        let hp = |skill: u32, at: u32| serde_json::json!({ "skills": [skill], "nth": 1, "at_hp": at });
        let all = |now: f64, casts: Vec<serde_json::Value>, down: bool| {
            let s = script(casts.into());
            let moves = [401, 402, 403, 404, 405].map(|skill| mv(1.0, skill));
            let mut enc = at_hp(now, 90.0);
            if down {
                enc.boss_staggers = vec![stagger(BOSS)];
                enc.boss_down = Some(BossDown { since_us: 0, total_ms: 5100, left_ms: 100 });
            }
            scripted(By { script: Some(&s), moves: &moves, ..Default::default() }, &[], &[], &mut enc).0
        };
        let cooldowns = || vec![again(401, 50), again(402, 30), again(403, 40), again(404, 5), again(405, 60)];
        assert_eq!(all(10.0, cooldowns(), false), ["404:again Any", "402:again Cool", "403:again Cool", "401:again Cool", "405:again Cool"]);
        // One mark has its place, two have two, a third none; the highest first.
        let with = |marks: &[(u32, u32)]| [marks.iter().map(|(s, at)| hp(*s, *at)).collect(), cooldowns()].concat();
        assert_eq!(all(10.0, with(&[(201, 80)]), false), ["404:again Any", "402:again Cool", "403:again Cool", "401:again Cool", "201:1 Hp"]);
        assert_eq!(all(10.0, with(&[(201, 20), (202, 80), (203, 50)]), false), ["404:again Any", "402:again Cool", "403:again Cool", "202:1 Hp", "203:1 Hp"]);
        // The stagger's row counts among them; and marks have what places are left.
        assert_eq!(all(10.0, with(&[(201, 20), (202, 80)]), true), ["down Down", "404:again Any", "402:again Cool", "202:1 Hp", "201:1 Hp"]);
        let marks = [(201, 20), (202, 80), (203, 50), (204, 40), (205, 30), (206, 10)];
        assert_eq!(all(10.0, marks.iter().map(|(s, at)| hp(*s, *at)).collect(), false), ["202:1 Hp", "203:1 Hp", "204:1 Hp", "205:1 Hp", "201:1 Hp"]);
    }

    #[test]
    fn a_staggered_boss_with_no_script_says_so_too() {
        let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), vec![cast(10.0, 1, 3000)]));
        let mut enc = pull(6.0);
        enc.boss_staggers = vec![stagger(BOSS)];
        enc.boss_down = Some(BossDown { since_us: 0, total_ms: 10_100, left_ms: 9100 });
        enc.boss_follows = vec![BossFollow { skill: 2, in_s: 9.5 }];
        let (ahead, _) = boss_casts_to_show(by(&model), |_| None, &BTreeMap::new(), &BTreeMap::new(), &mut enc, &CastCounts::default());
        // What follows is a real countdown, from the break (at 5 s) on.
        let got: Vec<_> = ahead.rows.iter().map(|r| (r.id.as_str(), r.kind, r.in_s, r.of_s)).collect();
        assert_eq!(got, [("down", Kind::Down, Some(9.1), Some(10.1)), ("2:from", Kind::Count, Some(9.5), Some(10.5))]);
    }

    fn learnt(skill: u32, nth: usize, at_hp: f32) -> Mark {
        Mark { skill, nth, at_hp, cast_ms: 3000 }
    }

    /// The rows of a boss with no script and these learnt marks, each as "id kind" (see
    /// [`scripted`]).
    fn with_learnt(by: By, marks: &[(u32, bool)], timers: &[(u32, bool)], enc: &mut EncounterView) -> Vec<String> {
        scripted(by, marks, timers, enc).0
    }

    /// A cast of this pull's, with the boss's HP as it began.
    fn mv_at(at_s: f64, skill: u32, cast_ms: u32, hp: f32) -> BossMove {
        BossMove { hp_pct: Some(hp), ..BossMove::from(&cast(at_s, skill, cast_ms)) }
    }

    #[test]
    fn learnt_marks_only_have_the_places_an_earlier_fight_leaves() {
        let marks = [learnt(53, 1, 80.0), learnt(52, 1, 60.0), learnt(51, 1, 30.0)];
        let skills = |casts: u32| {
            let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), (1..=casts).map(|i| cast(f64::from(i) * 4.0, i, 3000)).collect()));
            let (ahead, next) = boss_casts_to_show(By { learnt: &marks, ..by(&model) }, |_| None, &BTreeMap::new(), &BTreeMap::new(), &mut at_hp(1.0, 79.0), &CastCounts::default());
            (ahead.rows.iter().map(|r| r.skill).collect::<Vec<_>>(), next.map(|n| n.skill))
        };
        // (None of them is ever on the "next" line.)
        assert_eq!(skills(0), (vec![53, 52, 51], None));
        assert_eq!(skills(3), (vec![1, 2, 3, 53, 52], Some(1)));
        assert_eq!(skills(7), (vec![1, 2, 3, 4, 5], Some(1)));
    }

    #[test]
    fn a_learnt_mark_waits_then_is_soon_then_gone() {
        let marks = [learnt(51, 1, 80.0), learnt(51, 2, 40.0)];
        let rows = |moves: &[BossMove], hp: f32| with_learnt(By { learnt: &marks, moves, ..Default::default() }, &[], &[], &mut at_hp(60.0, hp));
        assert_eq!(rows(&[], 100.0), ["51:1:learnt Hp", "51:2:learnt Hp"]);
        assert_eq!(rows(&[], 80.1), ["51:1:learnt Hp", "51:2:learnt Hp"]);
        // Never a second, whatever is under way.
        let other = mv_at(50.0, 9, 2000, 79.0);
        assert_eq!(rows(&[other], 79.0), ["51:1:learnt Soon", "51:2:learnt Hp"]);
        // Two others begun since, and it isn't coming; instant ones, those from before the
        // mark, and those made while it's staggered don't say so.
        assert_eq!(rows(&[other, other], 79.0), ["51:2:learnt Hp"]);
        let (instant, before) = (mv_at(51.0, 9, 0, 79.0), mv_at(40.0, 9, 2000, 80.5));
        let down = BossMove { down: true, ..other };
        assert_eq!(rows(&[before, other, instant, down], 79.0), ["51:1:learnt Soon", "51:2:learnt Hp"]);
        // Cast: on to its second.
        let cast = mv_at(52.0, 51, 3000, 78.0);
        assert_eq!(rows(&[other, other, cast], 78.0), ["51:2:learnt Hp"]);
        assert_eq!(rows(&[other, cast], 40.0), ["51:2:learnt Soon"]);
        assert!(rows(&[cast, mv_at(70.0, 51, 3000, 39.0)], 39.0).is_empty());
        // Its HP not known: nothing to go by.
        let mut enc = at_hp(60.0, 0.0);
        enc.boss_hp_pct = None;
        assert!(with_learnt(By { learnt: &marks, ..Default::default() }, &[], &[], &mut enc).is_empty());
    }

    #[test]
    fn a_learnt_marks_row_as_its_sent_and_the_marks_passed() {
        let marks = [learnt(51, 1, 80.0), learnt(52, 1, 40.0)];
        let by = By { learnt: &marks, ..Default::default() };
        let of = |timers: &[(u32, bool)], hp: f32| {
            let name = |s: u32| (s == 51).then(|| "Made-up Blow".to_string());
            boss_casts_to_show(by, name, &BTreeMap::new(), &timers.iter().copied().collect(), &mut at_hp(9.0, hp), &CastCounts::default()).0
        };
        let sent: serde_json::Value = serde_json::from_str(&serde_json::to_string(&of(&[], 79.5)).unwrap()).unwrap();
        assert_eq!(
            sent,
            serde_json::json!({
                "cast": null, "cast_danger": false, "hp_pct": 79.5, "passed_pct": 80.0,
                "rows": [
                    { "id": "51:1:learnt", "kind": "soon", "skill": 51, "name": "Made-up Blow", "cast_ms": 3000, "mark": 80.0, "in_s": null, "of_s": null, "learnt": true, "bar": true, "card": false },
                    { "id": "52:1:learnt", "kind": "hp", "skill": 52, "name": null, "cast_ms": 3000, "mark": 40.0, "in_s": null, "of_s": null, "learnt": true, "bar": true, "card": false }
                ]
            })
        );
        assert_eq!([of(&[], 81.0).passed_pct, of(&[], 40.0).passed_pct], [100.0, 40.0]);
        // One you turned off doesn't move the line.
        assert_eq!(of(&[(52, false)], 40.0).passed_pct, 80.0);
    }

    #[test]
    fn a_learnt_row_is_left_out_while_the_cast_has_a_time() {
        let model = Model::of(BOSS, &fight(1, 90.0, Some(FightEnd::Kill), vec![cast(10.0, 1, 3000), cast(80.0, 51, 3000)]));
        let marks = [learnt(51, 1, 50.0)];
        let by = By { learnt: &marks, ..by(&model) };
        // Over a minute off it has none; then its time, with its card, as ever.
        assert_eq!(with_learnt(by, &[], &[], &mut at_hp(5.0, 95.0)), ["1@10.0 About!", "51:1:learnt Hp"]);
        assert_eq!(with_learnt(by, &[], &[], &mut at_hp(21.0, 80.0)), ["51@80.0 About!"]);
        // Back after the first stagger, as the times end; and below the stagger's own row.
        let mut enc = at_hp(21.0, 80.0);
        enc.boss_staggers = vec![stagger(BOSS)];
        assert_eq!(with_learnt(by, &[], &[], &mut enc), ["51:1:learnt Hp"]);
        enc.boss_down = Some(BossDown { since_us: 0, total_ms: 5100, left_ms: 100 });
        assert_eq!(with_learnt(by, &[], &[], &mut enc), ["down Down", "51:1:learnt Hp"]);
        // A cast that follows a stagger has its countdown, not both.
        enc.boss_follows = vec![BossFollow { skill: 51, in_s: 9.5 }];
        assert_eq!(with_learnt(by, &[], &[], &mut enc), ["down Down", "51:from Count!"]);
    }

    #[test]
    fn your_choices_hide_a_learnt_row() {
        let marks = [learnt(51, 1, 50.0)];
        let by = By { learnt: &marks, ..Default::default() };
        let rows = |marks: &[(u32, bool)], timers: &[(u32, bool)]| with_learnt(by, marks, timers, &mut at_hp(5.0, 95.0)).len();
        assert_eq!(rows(&[], &[(51, false)]), 0);
        assert_eq!(rows(&[(51, true)], &[(51, false)]), 0);
        assert_eq!(rows(&[(51, false)], &[]), 0);
        assert_eq!(rows(&[(51, false)], &[(51, true)]), 1);
        assert_eq!(rows(&[(51, true)], &[]), 1);
    }

    #[test]
    fn joined_late_only_first_uses_under_where_you_came_have_a_row() {
        let marks = [learnt(51, 1, 80.0), learnt(52, 1, 60.0), learnt(51, 2, 40.0), learnt(53, 1, 20.0)];
        let by = By { learnt: &marks, ..Default::default() };
        let rows = |start: Option<f32>| {
            let mut enc = at_hp(5.0, 59.0);
            enc.boss_start_hp = start;
            with_learnt(by, &[], &[], &mut enc)
        };
        assert_eq!(rows(Some(99.0)), ["51:1:learnt Soon", "52:1:learnt Soon", "51:2:learnt Hp", "53:1:learnt Hp"]);
        assert_eq!(rows(Some(64.0)), ["52:1:learnt Soon", "53:1:learnt Hp"]);
        assert_eq!(rows(Some(60.0)), ["53:1:learnt Hp"]);
        assert!(rows(None).is_empty());
    }

    #[test]
    fn a_boss_with_a_script_never_has_a_learnt_row() {
        let s = script(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]));
        let marks = [learnt(51, 1, 90.0)];
        let by = By { script: Some(&s), learnt: &marks, ..Default::default() };
        let mut enc = at_hp(5.0, 85.0);
        assert_eq!(with_learnt(by, &[], &[], &mut enc), ["201:1 Hp"]);
        assert_eq!(boss_casts_to_show(by, |_| None, &BTreeMap::new(), &BTreeMap::new(), &mut enc, &CastCounts::default()).0.passed_pct, 100.0);
        // Nor are any worked out for it, or with them turned off: read out of the source, as
        // there's no app in a test.
        let main = include_str!("main.rs");
        assert_eq!(main.matches("kept.learnt(").count(), 1);
        assert!(main.contains("(learn_marks && script.is_none()).then(|| kept.learnt("));
    }

    #[test]
    fn marks_are_learnt_once_a_pull_and_never_from_the_one_going_on() {
        // Six kills at six speeds, a move every 5 s, and the one that waits for 50 %.
        let told = |start_us: u64, per_s: f64| {
            let (mut casts, mut done) = (Vec::new(), false);
            for i in 0..(20.0 / per_s) as u32 {
                let hp = 100.0 - per_s * 5.0 * f64::from(i);
                let big = !done && hp <= 50.0;
                done |= big;
                casts.push(BossCastView { hp_pct: Some(hp as f32), ..cast(f64::from(i) * 5.0, if big { 51 } else { 1 + i % 4 }, 3000) });
            }
            let mut f = fight(start_us, 100.0 / per_s, Some(FightEnd::Kill), casts);
            f.boss_start_hp = Some(100.0);
            f
        };
        let fights: Vec<_> = (1..).zip([0.4, 0.7, 1.1, 0.45, 0.75, 1.0]).map(|(at, per_s)| told(at, per_s)).collect();
        let asked = Cell::new(0);
        let mut kept = Kept::default();
        let mut ask = |boss, start_us, fights: &[EncounterView]| {
            let pull = Pull { boss, start_us, fights: fights.len(), newest_us: fights.last().map(|f| f.start_us) };
            let marks = kept.learnt(pull, || {
                asked.set(asked.get() + 1);
                fights.iter().rev()
            });
            marks.iter().map(|m| (m.skill, m.nth, m.at_hp)).collect::<Vec<_>>()
        };
        for _ in 0..50 {
            assert_eq!(ask(BOSS, 1000, &fights), [(51, 1, 50.0)]);
        }
        assert_eq!(asked.get(), 1);
        // None found is an answer too.
        assert!(ask(ADD, 1000, &fights).is_empty() && ask(ADD, 1000, &fights).is_empty());
        assert_eq!(asked.get(), 2);
        // Another fight saved, and another pull: worked out again. Five are enough, but not
        // with one of them this very pull.
        assert_eq!(ask(BOSS, 1000, &fights[1..]).len(), 1);
        assert!(ask(BOSS, 6, &fights[1..]).is_empty());
        assert_eq!(asked.get(), 4);
    }
}
