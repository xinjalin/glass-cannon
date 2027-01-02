//! What a boss with a script does next (see [`meter_core::bossscript`]), worked out afresh at
//! each look from what it has cast so far in the pull, its HP and its staggers.
//!
//! Only what the script proves has a second to it: a cast that waits for the boss's HP has
//! none until its mark is passed, then it comes as the move under way ends. Nothing is kept
//! from one look to the next, so a look missed or a meter started late costs nothing.
//!
//! Which of these rows are shown, and under what name, is for [`crate::bosstimers`].

use meter_core::bossscript::{Cast, Pick, Say, Script};
use meter_core::cast::CastStop;
use meter_core::meter::BossMove;
use serde::Serialize;

/// What a row can say.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    /// The boss is staggered, and casts again in so many seconds.
    Down,
    /// It comes in so many seconds.
    Count,
    /// It comes first once the boss is free; when that is isn't known.
    Next,
    /// It's off its cooldown: any moment.
    Any,
    /// It comes, and no second can be said.
    Soon,
    /// It's off its cooldown in so many seconds.
    Cool,
    /// When it came in an earlier fight.
    About,
    /// It comes at a mark of the boss's HP.
    Hp,
}

/// The pull so far.
#[derive(Debug, Clone, Copy)]
pub(crate) struct SoFar<'a> {
    /// Seconds since the boss was pulled.
    pub(crate) now_s: f64,
    /// Its HP now and as the pull began, in percent. None: not known.
    pub(crate) hp_pct: Option<f32>,
    pub(crate) start_hp: Option<f32>,
    /// Its casts, in order.
    pub(crate) moves: &'a [BossMove],
    /// When each of its staggers began.
    pub(crate) staggers: &'a [f64],
    /// It's staggered now.
    pub(crate) down: bool,
}

/// What can be said of one of the script's casts.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct ScriptRow {
    /// Which of [`Script::casts`].
    pub(crate) entry: usize,
    pub(crate) kind: Kind,
    /// Seconds from now, and what of it there was from the start (None where there's none to
    /// say: for [`Kind::About`] the earlier fight has them).
    pub(crate) in_s: Option<f64>,
    pub(crate) of_s: Option<f64>,
}

/// Under this as the pull began (%), the boss had been fought already: you joined late.
pub(crate) const JOINED_LATE_PCT: f32 = 99.0;
/// How long a cast that comes a fixed time after another stays once it's due.
const LATE_S: f64 = 0.3;
/// How far HP may still be above its mark when the cast that announces it is made.
const LEAD_GRACE_PCT: f32 = 1.0;
/// Two times this close are the same.
const SAME_S: f64 = 0.05;
/// So many moves made since a cast was due, and it isn't coming at the first free moment.
const LET_GO: usize = 2;
/// The most moves that follow one another without a choice (the longest known has four).
const LONGEST_CHAIN: usize = 8;

/// A time span: of a countdown, or of what the boss is doing.
#[derive(Debug, Clone, Copy)]
struct Span {
    from_s: f64,
    to_s: f64,
}

/// What an entry comes to by itself, before who goes first is settled.
enum Said {
    Nothing,
    Row(Kind, Option<Span>),
    /// A cast of the boss's just now announces it.
    Announced(Span),
    /// Its time has come. When it was ready, if it had to get ready.
    Due(Option<f64>),
}

/// Every row there is to say, in the script's order.
pub(crate) fn rows(script: &Script, so_far: &SoFar) -> Vec<ScriptRow> {
    let look = Look::new(script, so_far);
    let mut out = Vec::new();
    // Someone has the right of way: of two that are due, the boss casts one first.
    let (mut announced, mut taken) = (false, false);
    let mut due = Vec::new();
    for (entry, cast) in script.casts.iter().enumerate() {
        match look.said(cast, announced) {
            Said::Nothing => {}
            Said::Row(kind, span) => out.push(look.row(entry, kind, span)),
            Said::Announced(span) => {
                // One cast announces one.
                announced = true;
                taken |= cast.at_hp.is_some() || first_moment(cast);
                out.push(look.row(entry, Kind::Count, Some(span)));
            }
            Said::Due(ready) => due.push((entry, cast, ready)),
        }
    }
    for (entry, cast, ready) in due {
        let (kind, span) = if taken || cast.say == Say::Soon { (Kind::Soon, None) } else { look.first_due(cast, ready) };
        taken = true;
        out.push(look.row(entry, kind, span));
    }
    out.sort_by_key(|r| r.entry);
    out
}

/// Whether the seconds of an earlier fight still hold: seen from its start, and neither
/// staggered nor at its first cast that waits for its HP yet.
pub(crate) fn as_last_time(script: &Script, so_far: &SoFar) -> bool {
    Look::new(script, so_far).as_last_time()
}

/// A cast taken at the first free moment once it's off its cooldown.
fn first_moment(cast: &Cast) -> bool {
    cast.again.is_some_and(|a| a.pick == Pick::First)
}

/// Cut, by a stagger or its target's death: the boss does something else at once.
fn cut(m: &BossMove) -> bool {
    matches!(m.stop, Some(CastStop::Stagger | CastStop::Target))
}

struct Look<'a> {
    script: &'a Script,
    so_far: &'a SoFar<'a>,
    /// What the boss itself did: its casts with a length, without those from inside a stagger.
    moves: Vec<&'a BossMove>,
    busy: Option<Span>,
}

impl<'a> Look<'a> {
    fn new(script: &'a Script, so_far: &'a SoFar<'a>) -> Self {
        let moves = so_far.moves.iter().filter(|m| !m.down && script.lengths.contains_key(&m.skill)).collect();
        let mut look = Self { script, so_far, moves, busy: None };
        look.busy = look.busy();
        look
    }

    fn row(&self, entry: usize, kind: Kind, span: Option<Span>) -> ScriptRow {
        ScriptRow { entry, kind, in_s: span.map(|s| (s.to_s - self.so_far.now_s).max(0.0)), of_s: span.map(|s| s.to_s - s.from_s) }
    }

    /// The casts of any of these skills, but for those from inside a stagger.
    fn uses<'s>(&'s self, skills: &'s [u32]) -> impl DoubleEndedIterator<Item = &'a BossMove> + 's {
        self.so_far.moves.iter().filter(move |m| !m.down && skills.contains(&m.skill))
    }

    /// Its HP as the pull began, when you joined late.
    fn joined_at(&self) -> Option<f32> {
        self.so_far.start_hp.filter(|hp| *hp < JOINED_LATE_PCT)
    }

    /// Made before you came: the opening, and what its HP was past already.
    fn done_before(&self, cast: &Cast) -> bool {
        self.joined_at().is_some_and(|hp| cast.opening || cast.at_hp.is_some_and(|mark| mark >= hp))
    }

    /// How many uses of these skills came before you did.
    fn unseen(&self, skills: &[u32]) -> usize {
        let of_these = |c: &&Cast| c.skills.iter().any(|s| skills.contains(s));
        self.script.casts.iter().filter(of_these).filter(|c| self.done_before(c)).map(|c| usize::from(c.nth.unwrap_or(1))).max().unwrap_or(0)
    }

    fn staggered_since(&self, at_s: f64) -> bool {
        self.so_far.staggers.last().is_some_and(|s| *s > at_s)
    }

    fn as_last_time(&self) -> bool {
        let at_marks = |c: &Cast| c.at_hp.is_some() && self.uses(&c.skills).next().is_some();
        self.joined_at().is_none() && self.so_far.staggers.is_empty() && !self.script.casts.iter().any(at_marks)
    }

    /// The set pieces it has begun, each until it's over: in its time, or as a stagger or the
    /// next one cuts it short.
    fn set_pieces(&self) -> impl Iterator<Item = Span> + '_ {
        self.script.blocks.iter().filter_map(|b| {
            let skill = [b.skill];
            let mut from = self.uses(&skill).map(|m| m.at_s).skip(usize::from(b.nth).checked_sub(1 + self.unseen(&skill))?);
            let from_s = from.next()?;
            let stagger = self.so_far.staggers.iter().copied().find(|s| *s > from_s);
            Some(Span { from_s, to_s: from.next().into_iter().chain(stagger).fold(from_s + b.s, f64::min) })
        })
    }

    /// What the boss is doing, with all that always follows it. None: not known.
    fn busy(&self) -> Option<Span> {
        let last = self.moves.last()?;
        if let Some(piece) = self.set_pieces().find(|p| self.so_far.now_s < p.to_s) {
            return Some(piece);
        }
        if cut(last) || self.so_far.staggers.last().is_some_and(|s| *s >= last.at_s) {
            return None;
        }
        let (mut skill, mut to_s) = (last.skill, last.at_s);
        for _ in 0..LONGEST_CHAIN {
            if self.may_repeat(skill) {
                return None;
            }
            to_s += self.script.lengths.get(&skill)?;
            let Some(next) = self.follower(skill, to_s) else { return Some(Span { from_s: last.at_s, to_s }) };
            skill = next;
        }
        None
    }

    /// Whether this move, under way or to follow the one that is, may be made once more right
    /// after itself: not once it has been, nor when what it follows began over its HP.
    fn may_repeat(&self, skill: u32) -> bool {
        let Some(under_hp) = self.script.repeats.get(&skill) else { return false };
        let mut back = self.moves.iter().rev().take_while(|m| !self.staggered_since(m.at_s)).skip_while(|m| m.skill == skill);
        let made = self.moves.iter().rev().take_while(|m| m.skill == skill && !self.staggered_since(m.at_s)).count();
        // (The HP of the move it follows, which is the one under way while it's still to come.)
        let first = back.next().filter(|m| self.script.chains.get(&m.skill) == Some(&skill)).or(self.moves.last());
        made < 2 && first.is_none_or(|m| m.hp_pct.is_none_or(|hp| hp <= *under_hp))
    }

    /// What always follows this move, when it would begin at `at_s`.
    fn follower(&self, skill: u32, at_s: f64) -> Option<u32> {
        let Some(fork) = self.script.forks.get(&skill) else { return self.script.chains.get(&skill).copied() };
        let ready = self.uses(&fork.skills).next_back().is_none_or(|m| at_s + SAME_S >= m.at_s + fork.s);
        Some(if ready { fork.then } else { fork.other })
    }

    fn said(&self, cast: &Cast, announced: bool) -> Said {
        let now = self.so_far.now_s;
        let last_use = self.uses(&cast.skills).next_back();
        let used = self.uses(&cast.skills).count() + self.unseen(&cast.skills);
        let nth = cast.nth.or(cast.at_hp.map(|_| 1)).map(usize::from);
        if nth.is_some_and(|nth| used >= nth) || self.done_before(cast) || cast.again.is_some() && last_use.is_none() {
            return Said::Nothing;
        }
        // With its HP not known as the pull began, what came before you did isn't either.
        if self.so_far.start_hp.is_none() && (cast.opening || cast.at_hp.is_some() || nth.is_some_and(|nth| nth > 1)) {
            return Said::Nothing;
        }
        if !cast.from.is_empty() {
            return self.follows(cast).map_or(Said::Nothing, |span| Said::Row(Kind::Count, Some(span)));
        }
        let in_turn = nth.is_none_or(|nth| used + 1 == nth);
        let (ready, unsure) = self.ready(cast, last_use);
        if let Some(span) = self.announced(cast, ready).filter(|_| in_turn && !announced) {
            return Said::Announced(span);
        }
        if cast.opening {
            let begun = cast.lead.iter().any(|l| self.uses(&l.skills).next().is_some());
            return if self.as_last_time() && !begun { Said::Row(Kind::About, None) } else { Said::Nothing };
        }
        // (Ready by the time the boss is free is ready.)
        let waits = ready.filter(|r| r.to_s > now && self.busy.is_none_or(|b| r.to_s > b.to_s));
        if let Some(again) = cast.again {
            return match (again.pick, ready.filter(|r| r.to_s > now), waits) {
                (Pick::Any, Some(ready), _) | (Pick::First, _, Some(ready)) => Said::Row(Kind::Cool, Some(ready)),
                (Pick::Any, None, _) => Said::Row(if cast.say == Say::Soon { Kind::Soon } else { Kind::Any }, None),
                (Pick::First, _, None) => Said::Due(ready.map(|r| r.to_s)),
            };
        }
        let (Some(hp), Some(mark)) = (self.so_far.hp_pct, cast.at_hp) else { return Said::Nothing };
        if hp > mark {
            return Said::Row(Kind::Hp, None);
        }
        match waits {
            _ if !in_turn || unsure => Said::Row(Kind::Soon, None),
            Some(ready) => Said::Row(Kind::Cool, Some(ready)),
            None => Said::Due(ready.map(|r| r.to_s)),
        }
    }

    /// A cast that comes a fixed time after another: until when, from that one's start.
    fn follows(&self, cast: &Cast) -> Option<Span> {
        let begun = cast.from.iter().filter_map(|f| {
            let m = match f.nth {
                // (Its nth use, counting those you didn't see.)
                Some(nth) => self.uses(&f.skills).nth(usize::from(nth).checked_sub(1 + self.unseen(&f.skills))?).filter(|m| !m.stopped)?,
                None => self.uses(&f.skills).rfind(|m| !m.stopped)?,
            };
            let strayed = f.via.as_ref().is_some_and(|via| self.moves.iter().any(|o| o.at_s > m.at_s && !via.contains(&o.skill)));
            (!strayed).then_some(Span { from_s: m.at_s, to_s: m.at_s + f.s })
        });
        let span = begun.max_by(|a, b| a.from_s.total_cmp(&b.from_s))?;
        let came = self.uses(&cast.skills).next_back().is_some_and(|m| m.at_s > span.from_s);
        (!came && !self.staggered_since(span.from_s) && self.so_far.now_s <= span.to_s + LATE_S).then_some(span)
    }

    /// From when to when it has to get ready (None: it hasn't), and whether that's only the
    /// latest it can be, what it waits for having come before you did.
    fn ready(&self, cast: &Cast, last_use: Option<&BossMove>) -> (Option<Span>, bool) {
        let again = cast.again.zip(last_use).map(|(again, m)| {
            // Its own cooldown, when the game said one, from as it went off.
            let own = f64::from(m.cast_ms) / 1000.0 + f64::from(m.cooldown_ms) / 1000.0;
            Span { from_s: m.at_s, to_s: m.at_s + own.max(again.s) }
        });
        let seen = cast.after.as_ref().map(|a| (a, self.uses(&a.skills).next_back()));
        let (after, unsure) = match seen {
            Some((a, Some(m))) => (Some(Span { from_s: m.at_s, to_s: m.at_s + a.s }), false),
            Some((a, None)) if self.joined_at().is_some() => (Some(Span { from_s: 0.0, to_s: a.s }), self.so_far.now_s < a.s),
            _ => (None, false),
        };
        (again.into_iter().chain(after).max_by(|a, b| a.to_s.total_cmp(&b.to_s)), unsure)
    }

    /// The boss's last move announces it: until when, from that one's start.
    fn announced(&self, cast: &Cast, ready: Option<Span>) -> Option<Span> {
        let m = *self.moves.last()?;
        let lead = cast.lead.iter().find(|l| l.skills.contains(&m.skill))?;
        let span = Span { from_s: m.at_s, to_s: m.at_s + lead.s };
        let first_up = || self.so_far.staggers.last().is_some_and(|s| self.moves.iter().filter(|o| o.at_s > *s).count() == 1);
        if lead.not_after_stagger && first_up() {
            return None;
        }
        let on = !m.stopped && !cut(m) && self.so_far.staggers.last().is_none_or(|s| *s < m.at_s) && self.so_far.now_s <= span.to_s + LATE_S;
        let at_mark = cast.at_hp.is_none_or(|mark| self.so_far.hp_pct.is_some_and(|hp| hp <= mark + LEAD_GRACE_PCT));
        (on && at_mark && ready.is_none_or(|r| r.to_s <= span.to_s + SAME_S)).then_some(span)
    }

    /// The one of those due that goes first: when the boss is free for it.
    fn first_due(&self, cast: &Cast, ready: Option<f64>) -> (Kind, Option<Span>) {
        let now = self.so_far.now_s;
        let since_stagger = self.so_far.staggers.last().map(|s| self.moves.iter().filter(|m| m.at_s > *s).count());
        let ordinary_first = usize::from(self.script.after_stagger);
        if ordinary_first > 0 && (self.so_far.down || since_stagger.is_some_and(|n| n < ordinary_first)) {
            return (Kind::Soon, None);
        }
        if self.so_far.down {
            return (Kind::Next, None);
        }
        if self.let_go(cast, ready) >= LET_GO {
            return (Kind::Soon, None);
        }
        match self.busy.filter(|b| b.to_s >= now) {
            Some(b) => {
                // (With the cast that announces it still to come.)
                let lead = cast.lead.iter().map(|l| l.s).fold(0.0, f64::max);
                (Kind::Count, Some(Span { from_s: b.from_s, to_s: b.to_s + lead }))
            }
            None => (Kind::Next, None),
        }
    }

    /// How many moves the boss chose since this cast was due: not those that always follow
    /// another, nor the ones that announce it, nor those of a set piece.
    fn let_go(&self, cast: &Cast, ready: Option<f64>) -> usize {
        let last_use = self.uses(&cast.skills).next_back().map(|m| m.at_s);
        // (Under its mark by as much as is told apart: the move begun right at it was chosen before.)
        let under = |m: &BossMove| cast.at_hp.is_none_or(|mark| m.hp_pct.is_some_and(|hp| hp + 0.05 < mark));
        let pieces: Vec<Span> = self.set_pieces().collect();
        let in_piece = |m: &BossMove| pieces.iter().any(|p| m.at_s > p.from_s && m.at_s + SAME_S < p.to_s);
        let forked = |before: Option<&&BossMove>, m: &BossMove| {
            before.and_then(|b| self.script.forks.get(&b.skill)).is_some_and(|f| f.skills.contains(&m.skill) || m.skill == f.then || m.skill == f.other)
        };
        let chosen = |i: usize, m: &BossMove| {
            !self.script.chains.values().any(|s| *s == m.skill) && !forked(i.checked_sub(1).and_then(|b| self.moves.get(b)), m) && !in_piece(m)
        };
        self.moves
            .iter()
            .enumerate()
            .filter(|(_, m)| under(m) && ready.is_none_or(|r| m.at_s >= r) && last_use.is_none_or(|at| m.at_s > at))
            .filter(|(i, m)| chosen(*i, m) && !cast.lead.iter().any(|l| l.skills.contains(&m.skill)))
            .count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::bossscript::ScriptFile;
    use Kind::*;

    const BOSS: u32 = 9_100_001;
    /// Ordinary moves of the made-up boss, of 2, 3 and 4 s.
    const TWO: u32 = 102;
    const THREE: u32 = 103;
    const FOUR: u32 = 104;

    /// A made-up boss's script: `casts` on top of its ordinary moves, and `more` of the
    /// file's other keys.
    fn script(casts: serde_json::Value, more: serde_json::Value) -> Script {
        let mut boss = serde_json::json!({
            "modes": [{ "type": BOSS }],
            "lengths": { "102": 2.0, "103": 3.0, "104": 4.0, "201": 5.0, "202": 6.0, "301": 1.0 },
            "casts": casts,
        });
        for (key, value) in more.as_object().unwrap() {
            boss[key] = value.clone();
        }
        let wanted = boss["casts"].as_array().unwrap().len();
        let file: ScriptFile = serde_json::from_value(serde_json::json!({ "bosses": [boss] })).unwrap();
        let script = (*file.scripts()[&BOSS]).clone();
        assert_eq!(script.casts.len(), wanted, "an entry was left out");
        script
    }

    fn plain(casts: serde_json::Value) -> Script {
        script(casts, serde_json::json!({}))
    }

    /// Which entry, how, and in how long and of how long (in tenths of a second).
    type Seen = (usize, Kind, Option<(i64, i64)>);

    /// A pull as it's told.
    #[derive(Clone)]
    struct Pull {
        hp: Option<f32>,
        start: Option<f32>,
        moves: Vec<BossMove>,
        staggers: Vec<f64>,
        down: bool,
    }

    fn cast(at_s: f64, skill: u32, hp: f32) -> BossMove {
        BossMove { at_s, skill, cast_ms: 0, cooldown_ms: 0, hp_pct: Some(hp), stopped: false, stop: None, stopped_s: None, down: false }
    }

    fn cut_at(m: BossMove, why: CastStop, at_s: f64) -> BossMove {
        BossMove { stop: Some(why), stopped_s: Some(at_s), ..m }
    }

    fn pull(hp: f32, moves: &[BossMove]) -> Pull {
        Pull { hp: Some(hp), start: Some(100.0), moves: moves.to_vec(), staggers: Vec::new(), down: false }
    }

    impl Pull {
        fn from(mut self, hp: Option<f32>) -> Self {
            self.start = hp;
            self
        }

        fn staggered(mut self, at_s: f64, down: bool) -> Self {
            self.staggers.push(at_s);
            self.down = down;
            self
        }

        /// What's said at a second.
        fn at(&self, script: &Script, now_s: f64) -> Vec<Seen> {
            let so_far = SoFar { now_s, hp_pct: self.hp, start_hp: self.start, moves: &self.moves, staggers: &self.staggers, down: self.down };
            let tenths = |s: f64| (s * 10.0).round() as i64;
            rows(script, &so_far).iter().map(|r| (r.entry, r.kind, r.in_s.zip(r.of_s).map(|(i, of)| (tenths(i), tenths(of))))).collect()
        }
    }

    #[test]
    fn a_mark_waits_for_its_hp_then_counts_to_the_end_of_the_move_under_way() {
        let s = plain(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]));
        let moves = [cast(10.0, FOUR, 82.0)];
        assert_eq!(pull(80.1, &moves).at(&s, 11.0), [(0, Hp, None)]);
        assert_eq!(pull(80.0, &moves).at(&s, 11.0), [(0, Count, Some((30, 40)))]);
        // It ran over, or nothing is known of what it's doing: next, with no second.
        assert_eq!(pull(80.0, &moves).at(&s, 14.0), [(0, Count, Some((0, 40)))]);
        assert_eq!(pull(80.0, &moves).at(&s, 14.1), [(0, Next, None)]);
        assert_eq!(pull(80.0, &[]).at(&s, 1.0), [(0, Next, None)]);
        // Cast: gone for good.
        let done = [moves[0], cast(14.0, 201, 79.0)];
        assert!(pull(79.0, &done).at(&s, 14.1).is_empty() && pull(10.0, &done).at(&s, 90.0).is_empty());
        // One from inside a stagger isn't it.
        let inside = [moves[0], BossMove { down: true, ..cast(12.0, 201, 79.0) }];
        assert_eq!(pull(79.0, &inside).at(&s, 13.0), [(0, Count, Some((10, 40)))]);
    }

    #[test]
    fn a_cast_that_is_no_move_changes_nothing() {
        let s = plain(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]));
        let moves = [cast(10.0, FOUR, 79.0), cast(11.0, 999, 79.0), cast(11.5, 998, 79.0), cast(11.6, 997, 79.0)];
        assert_eq!(pull(79.0, &moves).at(&s, 12.0), [(0, Count, Some((20, 40)))]);
    }

    #[test]
    fn of_two_marks_passed_the_first_in_the_file_goes_first() {
        let s = plain(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 60 }, { "skills": [202], "nth": 1, "at_hp": 50 }]));
        let moves = [cast(10.0, FOUR, 62.0)];
        assert_eq!(pull(55.0, &moves).at(&s, 11.0), [(0, Count, Some((30, 40))), (1, Hp, None)]);
        assert_eq!(pull(49.0, &moves).at(&s, 11.0), [(0, Count, Some((30, 40))), (1, Soon, None)]);
        let moves = [moves[0], cast(14.0, 201, 48.0)];
        assert_eq!(pull(48.0, &moves).at(&s, 15.0), [(1, Count, Some((40, 50)))]);
    }

    #[test]
    fn a_second_use_waits_for_the_first_and_its_own_time() {
        let s = plain(serde_json::json!([
            { "skills": [201], "nth": 1, "at_hp": 80 },
            { "skills": [201], "nth": 2, "at_hp": 40, "after": { "skills": [201], "s": 61 } },
            { "skills": [201], "nth": 3, "from": [{ "skills": [201], "nth": 2, "s": 10.2 }] }
        ]));
        // Both marks passed and neither cast: the second has no second.
        assert_eq!(pull(39.0, &[cast(10.0, FOUR, 85.0)]).at(&s, 11.0), [(0, Count, Some((30, 40))), (1, Soon, None)]);
        let first = [cast(10.0, 201, 80.0), cast(40.0, FOUR, 41.0)];
        assert_eq!(pull(41.0, &first).at(&s, 41.0), [(1, Hp, None)]);
        // Under its mark it's ready 61 s after the first.
        assert_eq!(pull(39.0, &first).at(&s, 41.0), [(1, Cool, Some((300, 610)))]);
        // Ready by the end of the move under way: that.
        let late = [&first[..], &[cast(68.0, FOUR, 30.0)]].concat();
        assert_eq!(pull(30.0, &late).at(&s, 69.0), [(1, Count, Some((30, 40)))]);
        // The third comes its set time after the second, from that one's start.
        let second = [&late[..], &[cast(72.0, 201, 30.0)]].concat();
        assert_eq!(pull(30.0, &second).at(&s, 73.0), [(2, Count, Some((92, 102)))]);
        assert_eq!(pull(30.0, &second).at(&s, 82.4), [(2, Count, Some((0, 102)))]);
        assert!(pull(30.0, &second).at(&s, 82.6).is_empty());
        let third = [&second[..], &[cast(82.2, 201, 30.0)]].concat();
        assert!(pull(30.0, &third).at(&s, 82.3).is_empty());
    }

    #[test]
    fn what_always_follows_the_move_under_way_is_waited_for() {
        let s = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]),
            serde_json::json!({
                "chains": { "102": 103, "103": 104, "301": 999 },
                "forks": { "202": { "skills": [103], "s": 20, "then": 104, "other": 301 } }
            }),
        );
        assert_eq!(pull(79.0, &[cast(10.0, TWO, 79.0)]).at(&s, 11.0), [(0, Count, Some((80, 90)))]);
        assert_eq!(pull(79.0, &[cast(10.0, TWO, 79.0), cast(12.0, THREE, 79.0)]).at(&s, 13.0), [(0, Count, Some((60, 70)))]);
        // A follower with no known length: when the boss is free isn't known.
        assert_eq!(pull(79.0, &[cast(10.0, 301, 79.0)]).at(&s, 10.5), [(0, Next, None)]);
        // The fork, as it stands when the follower would begin: 6 s after 202 began.
        let fork = |since: f64| pull(79.0, &[cast(30.0 - since, THREE, 90.0), cast(30.0, 202, 79.0)]).at(&s, 31.0);
        assert_eq!(fork(14.0), [(0, Count, Some((90, 100)))]);
        assert_eq!(fork(13.0), [(0, Next, None)], "the other one, which ends in the unknown");
        // None of them yet: the first.
        assert_eq!(pull(79.0, &[cast(30.0, 202, 79.0)]).at(&s, 31.0), [(0, Count, Some((90, 100)))]);
        // Moves that go round in a circle end nowhere.
        let round = script(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]), serde_json::json!({ "chains": { "102": 103, "103": 102 } }));
        assert_eq!(pull(79.0, &[cast(10.0, TWO, 79.0)]).at(&round, 11.0), [(0, Next, None)]);
    }

    #[test]
    fn a_set_piece_is_finished_first() {
        let s = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 50 }]),
            serde_json::json!({ "blocks": [{ "skill": 104, "nth": 1, "s": 30 }] }),
        );
        let moves = [cast(10.0, FOUR, 80.0), cast(14.0, TWO, 60.0), cast(16.0, TWO, 50.0)];
        assert_eq!(pull(49.0, &moves).at(&s, 17.0), [(0, Count, Some((230, 300)))]);
        // Its second time is no set piece, nor is one a stagger broke.
        let again = [&moves[..], &[cast(38.0, FOUR, 50.0)]].concat();
        assert_eq!(pull(49.0, &again).at(&s, 39.0), [(0, Count, Some((30, 40)))]);
        let broken = [&moves[..], &[cast(25.0, TWO, 50.0)]].concat();
        assert_eq!(pull(49.0, &broken).staggered(19.0, false).at(&s, 26.0), [(0, Count, Some((10, 20)))]);
    }

    #[test]
    fn the_moves_of_a_set_piece_arent_ones_it_chose() {
        let s = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 50 }]),
            serde_json::json!({ "blocks": [{ "skill": 104, "nth": 1, "s": 30 }] }),
        );
        // The mark is passed early in it: three of its own moves begin under the mark.
        let moves = [cast(10.0, FOUR, 60.0), cast(14.0, TWO, 49.0), cast(20.0, THREE, 45.0), cast(30.0, TWO, 40.0)];
        assert_eq!(pull(40.0, &moves).at(&s, 31.0), [(0, Count, Some((90, 300)))]);
        // (One that begins as it ends is a choice; it takes two to say "soon".)
        let after = [&moves[..], &[cast(39.97, FOUR, 38.0)]].concat();
        assert_eq!(pull(38.0, &after).at(&s, 41.0), [(0, Count, Some((30, 40)))]);
        let twice = [&after[..], &[cast(44.0, FOUR, 37.0)]].concat();
        assert_eq!(pull(37.0, &twice).at(&s, 45.0), [(0, Soon, None)]);
        // Broken by a stagger, what's begun since is its choice, what came before isn't.
        let broken = [&moves[..3], &[cast(25.0, FOUR, 44.0)]].concat();
        assert_eq!(pull(44.0, &broken).staggered(21.0, false).at(&s, 26.0), [(0, Count, Some((30, 40)))]);
        let broken = [&broken[..], &[cast(29.0, FOUR, 43.0)]].concat();
        assert_eq!(pull(43.0, &broken).staggered(21.0, false).at(&s, 30.0), [(0, Soon, None)]);
    }

    #[test]
    fn a_move_that_may_be_made_twice_has_no_known_end_until_it_was() {
        let s = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 70 }]),
            serde_json::json!({ "chains": { "104": 102 }, "repeats": { "102": 70.5 } }),
        );
        let (first, then) = (|hp| cast(10.0, FOUR, hp), |at_s, hp| cast(at_s, TWO, hp));
        // Begun over that HP: once, also when its HP is under it by now.
        assert_eq!(pull(69.0, &[first(70.6)]).at(&s, 11.0), [(0, Count, Some((50, 60)))]);
        assert_eq!(pull(69.0, &[first(70.6), then(14.0, 69.0)]).at(&s, 15.0), [(0, Count, Some((10, 20)))]);
        // Under it (or not known): next, until the second is under way.
        assert_eq!(pull(69.0, &[first(70.5)]).at(&s, 11.0), [(0, Next, None)]);
        assert_eq!(pull(69.0, &[first(70.5), then(14.0, 69.0)]).at(&s, 15.0), [(0, Next, None)]);
        assert_eq!(pull(69.0, &[BossMove { hp_pct: None, ..first(0.0) }, then(14.0, 69.0)]).at(&s, 15.0), [(0, Next, None)]);
        assert_eq!(pull(69.0, &[first(70.5), then(14.0, 69.0), then(16.0, 68.0)]).at(&s, 17.0), [(0, Count, Some((10, 20)))]);
        // By itself it goes by its own HP. One from before a stagger isn't the first of two.
        assert_eq!(pull(69.0, &[then(14.0, 71.0)]).at(&s, 15.0), [(0, Count, Some((10, 20)))]);
        assert_eq!(pull(69.0, &[then(14.0, 69.0)]).at(&s, 15.0), [(0, Next, None)]);
        assert_eq!(pull(69.0, &[then(14.0, 69.0), then(21.0, 69.0)]).staggered(15.0, false).at(&s, 22.0), [(0, Next, None)]);
        // Another move after it has its own end.
        assert_eq!(pull(69.0, &[first(70.5), then(14.0, 69.0), cast(16.0, THREE, 68.0)]).at(&s, 17.0), [(0, Count, Some((20, 30)))]);
    }

    #[test]
    fn a_stagger_or_a_dead_target_ends_what_was_known_of_the_move_under_way() {
        let s = script(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]), serde_json::json!({ "chains": { "103": 104 } }));
        let p = pull(79.0, &[cast(10.0, THREE, 81.0)]);
        assert_eq!(p.at(&s, 11.0), [(0, Count, Some((60, 70)))]);
        assert_eq!(p.clone().staggered(11.0, true).at(&s, 11.5), [(0, Next, None)]);
        // Up again, and nothing cast yet.
        assert_eq!(p.clone().staggered(11.0, false).at(&s, 16.2), [(0, Next, None)]);
        // The next move counts again. (One from before the stagger is no matter.)
        let mut up = p.clone().staggered(11.0, false);
        up.moves.push(cast(16.2, FOUR, 79.9));
        assert_eq!(up.at(&s, 17.2), [(0, Count, Some((30, 40)))]);
        for (why, known) in [(CastStop::Target, false), (CastStop::Stagger, false), (CastStop::Over, true), (CastStop::Other, true)] {
            let p = pull(79.0, &[cut_at(cast(10.0, THREE, 81.0), why, 10.5)]);
            assert_eq!(p.at(&s, 11.0)[0].1, if known { Count } else { Next }, "{why:?}");
        }
    }

    #[test]
    fn some_bosses_make_an_ordinary_move_first_after_a_stagger() {
        let s = script(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]), serde_json::json!({ "after_stagger": 1 }));
        let p = pull(79.0, &[cast(10.0, THREE, 81.0)]);
        assert_eq!(p.clone().staggered(11.0, true).at(&s, 12.0), [(0, Soon, None)]);
        let mut up = p.staggered(11.0, false);
        assert_eq!(up.at(&s, 16.2), [(0, Soon, None)]);
        up.moves.push(cast(16.3, TWO, 79.0));
        assert_eq!(up.at(&s, 16.4), [(0, Count, Some((19, 20)))]);
    }

    #[test]
    fn a_mark_let_go_by_twice_says_no_second() {
        let s = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80, "lead": [{ "skills": [301], "s": 1.0 }] }]),
            serde_json::json!({ "chains": { "102": 103 } }),
        );
        // (Every other move of it follows another, and the first began right at the mark.)
        let moves = [cast(10.0, FOUR, 80.0), cast(14.0, TWO, 79.9), cast(16.0, THREE, 78.0)];
        assert_eq!(pull(77.0, &moves).at(&s, 17.0), [(0, Count, Some((30, 40)))]);
        let announced = [&moves[..], &[cast(19.0, 301, 76.0)]].concat();
        assert_eq!(pull(77.0, &announced).at(&s, 21.0), [(0, Next, None)], "announced, and it didn't come");
        let twice = [&moves[..], &[cast(19.0, FOUR, 76.0)]].concat();
        assert_eq!(pull(75.0, &twice).at(&s, 20.0), [(0, Soon, None)]);
        // What a fork brings isn't a choice either, whichever it is.
        let fork = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }]),
            serde_json::json!({ "forks": { "301": { "skills": [103, 202], "s": 20, "then": 103, "other": 102 } } }),
        );
        for brought in [TWO, THREE, 202] {
            let moves = [cast(10.0, 301, 79.0), cast(11.0, brought, 78.0)];
            assert_eq!(pull(77.0, &moves).at(&fork, 11.5)[0].1, Count, "{brought}");
        }
        assert_eq!(pull(77.0, &[cast(10.0, FOUR, 79.0), cast(14.0, TWO, 78.0)]).at(&fork, 15.0), [(0, Soon, None)]);
        // A second use isn't due before the first came.
        let s = plain(serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }, { "skills": [201], "nth": 2, "at_hp": 60 }]));
        let moves = [cast(10.0, FOUR, 59.0), cast(14.0, 201, 58.0), cast(19.0, FOUR, 57.0)];
        assert_eq!(pull(57.0, &moves).at(&s, 20.0), [(1, Count, Some((30, 40)))]);
    }

    #[test]
    fn a_fixed_time_after_another_cast() {
        let s = plain(serde_json::json!([{ "skills": [901], "from": [{ "skills": [104], "s": 6.6, "via": [102, 103] }, { "skills": [103], "s": 1.5 }] }]));
        let row = |tenths: i64, of: i64| vec![(0, Count, Some((tenths, of)))];
        // (A helper's blow: its own casts are never seen, and its first has a row like any.)
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0)]).at(&s, 11.0), row(56, 66));
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0)]).at(&s, 16.8), row(0, 66));
        assert!(pull(90.0, &[cast(10.0, FOUR, 90.0)]).at(&s, 17.0).is_empty());
        // A move it goes by, and the later of the two, which counts from itself.
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0), cast(14.0, TWO, 90.0)]).at(&s, 14.5), row(21, 66));
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0), cast(14.0, TWO, 90.0), cast(16.0, THREE, 90.0)]).at(&s, 16.5), row(10, 15));
        // Another move drops it; a cast that's no move doesn't.
        assert!(pull(90.0, &[cast(10.0, FOUR, 90.0), cast(14.0, 202, 90.0)]).at(&s, 14.5).is_empty());
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0), cast(14.0, 999, 90.0)]).at(&s, 14.5), row(21, 66));
        // So does a stagger since, not one before; and one stopped before it went off brings nothing.
        assert!(pull(90.0, &[cast(10.0, FOUR, 90.0)]).staggered(11.0, true).at(&s, 11.1).is_empty());
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0)]).staggered(5.0, false).at(&s, 11.0), row(56, 66));
        let stopped = BossMove { stopped: true, ..cut_at(cast(10.0, FOUR, 90.0), CastStop::Target, 10.5) };
        assert!(pull(90.0, &[stopped]).at(&s, 11.0).is_empty());
        // It came: gone, until the next.
        assert!(pull(90.0, &[cast(10.0, FOUR, 90.0), cast(16.5, 901, 90.0)]).at(&s, 16.6).is_empty());
        assert_eq!(pull(90.0, &[cast(10.0, FOUR, 90.0), cast(16.5, 901, 90.0), cast(20.0, FOUR, 90.0)]).at(&s, 21.0), row(56, 66));
    }

    #[test]
    fn a_cast_that_announces_another() {
        let s = plain(serde_json::json!([
            { "skills": [201], "nth": 1, "at_hp": 50, "lead": [{ "skills": [301], "s": 1.0 }] },
            { "skills": [202], "nth": 1, "at_hp": 30, "lead": [{ "skills": [301], "s": 1.0 }] }
        ]));
        let p = |hp: f32, at_s: f64| pull(hp, &[cast(at_s, 301, hp)]);
        // Until then the countdown has the announcement in it.
        assert_eq!(pull(49.0, &[cast(10.0, FOUR, 55.0)]).at(&s, 11.0), [(0, Count, Some((40, 50))), (1, Hp, None)]);
        assert_eq!(p(49.0, 10.0).at(&s, 10.4), [(0, Count, Some((6, 10))), (1, Hp, None)]);
        // HP as told can be a little behind: a percent of grace, no more.
        assert_eq!(p(51.0, 10.0).at(&s, 10.4)[0], (0, Count, Some((6, 10))));
        assert_eq!(p(51.1, 10.0).at(&s, 10.4)[0], (0, Hp, None));
        // Two marks passed, one announcement: one countdown, and the other waits for it.
        assert_eq!(p(29.0, 10.0).at(&s, 10.4), [(0, Count, Some((6, 10))), (1, Soon, None)]);
        // Cut or staggered, it announces nothing.
        let cut = pull(49.0, &[cut_at(cast(10.0, 301, 49.0), CastStop::Target, 10.3)]);
        assert_eq!(cut.at(&s, 10.4)[0], (0, Next, None));
        assert_eq!(p(49.0, 10.0).staggered(10.3, true).at(&s, 10.4)[0], (0, Next, None));
        // Over by more than a moment: it isn't what comes next.
        assert_eq!(p(49.0, 10.0).at(&s, 11.3)[0], (0, Count, Some((0, 10))));
        assert_eq!(p(49.0, 10.0).at(&s, 11.4)[0], (0, Next, None));
    }

    #[test]
    fn a_cast_on_its_own_cooldown() {
        let s = plain(serde_json::json!([{ "skills": [201, 202], "again": { "s": 40, "pick": "any" }, "lead": [{ "skills": [301], "s": 1.0 }] }]));
        // Nothing before its first use, whatever its HP (known or not).
        assert!(pull(90.0, &[cast(10.0, FOUR, 90.0)]).at(&s, 60.0).is_empty());
        let first = [cast(10.0, 202, 90.0)];
        let mut p = pull(90.0, &first).from(None);
        p.hp = None;
        assert_eq!(p.at(&s, 20.0), [(0, Cool, Some((300, 400)))]);
        // A move that ends after it's ready is no matter: it comes when it likes.
        p.moves.push(cast(48.0, FOUR, 80.0));
        assert_eq!(p.at(&s, 49.0), [(0, Cool, Some((10, 400)))]);
        assert_eq!(p.at(&s, 50.0), [(0, Any, None)]);
        // Announced: only once it's ready by then.
        let led = |at_s: f64| pull(90.0, &[first[0], cast(at_s, 301, 80.0)]).at(&s, at_s + 0.5);
        assert_eq!(led(49.0), [(0, Count, Some((5, 10)))]);
        assert_eq!(led(48.8), [(0, Cool, Some((7, 400)))]);
        // The boss's own cooldown, when it's the longer: from as the cast went off.
        let own = BossMove { cast_ms: 2000, cooldown_ms: 45_000, ..first[0] };
        assert_eq!(pull(90.0, &[own]).at(&s, 20.0), [(0, Cool, Some((370, 470)))]);
        let short = BossMove { cooldown_ms: 15_000, ..own };
        assert_eq!(pull(90.0, &[short]).at(&s, 20.0), [(0, Cool, Some((300, 400)))]);
        // One that takes its time once it's ready: soon, and only what announces it has seconds;
        // not as the boss's first move after a stagger, where the data says so.
        let slow = plain(serde_json::json!([{ "skills": [201, 202], "again": { "s": 40, "pick": "any" }, "say": "soon", "lead": [{ "skills": [301], "s": 1.0, "not_after_stagger": true }] }]));
        assert_eq!(pull(90.0, &first).at(&slow, 49.0), [(0, Cool, Some((10, 400)))]);
        assert_eq!(pull(90.0, &first).at(&slow, 51.0), [(0, Soon, None)]);
        let led = pull(90.0, &[first[0], cast(60.0, 301, 80.0)]);
        assert_eq!(led.at(&slow, 60.5), [(0, Count, Some((5, 10)))]);
        assert_eq!(led.clone().staggered(55.0, false).at(&slow, 60.5), [(0, Soon, None)]);
        let later = pull(90.0, &[first[0], cast(58.0, TWO, 80.0), cast(60.0, 301, 80.0)]).staggered(55.0, false);
        assert_eq!(later.at(&slow, 60.5), [(0, Count, Some((5, 10)))]);
        // It runs on through a stagger.
        assert_eq!(pull(90.0, &first).staggered(15.0, true).at(&s, 20.0), [(0, Cool, Some((300, 400)))]);
    }

    #[test]
    fn a_cooldown_taken_at_the_first_free_moment() {
        let s = plain(serde_json::json!([{ "skills": [201], "again": { "s": 20, "pick": "first" }, "after": { "skills": [202], "s": 10 } }]));
        let first = cast(10.0, 201, 90.0);
        assert_eq!(pull(90.0, &[first]).at(&s, 20.0), [(0, Cool, Some((100, 200)))]);
        // Ready by the end of what the boss is doing: that.
        assert_eq!(pull(90.0, &[first, cast(28.0, FOUR, 80.0)]).at(&s, 29.0), [(0, Count, Some((30, 40)))]);
        assert_eq!(pull(90.0, &[first, cast(28.0, TWO, 80.0)]).at(&s, 29.0), [(0, Count, Some((10, 20)))]);
        assert_eq!(pull(90.0, &[first, cast(27.0, TWO, 80.0)]).at(&s, 28.0), [(0, Cool, Some((20, 200)))]);
        // Not before the other's own time is up, when that's later.
        assert_eq!(pull(90.0, &[first, cast(25.0, 202, 80.0)]).at(&s, 26.0), [(0, Cool, Some((90, 100)))]);
        // Ready, and two moves made all the same.
        assert_eq!(pull(90.0, &[first, cast(31.0, TWO, 80.0)]).at(&s, 32.0), [(0, Count, Some((10, 20)))]);
        assert_eq!(pull(90.0, &[first, cast(31.0, TWO, 80.0), cast(33.0, TWO, 80.0)]).at(&s, 34.0), [(0, Soon, None)]);
    }

    #[test]
    fn a_cast_that_only_comes_soon_keeps_its_right_of_way() {
        let s = plain(serde_json::json!([
            { "skills": [201], "nth": 1, "at_hp": 66, "after": { "skills": [103], "s": 15 }, "say": "soon" },
            { "skills": [202], "nth": 1, "at_hp": 50 }
        ]));
        let moves = [cast(10.0, FOUR, 52.0)];
        assert_eq!(pull(49.0, &moves).at(&s, 11.0), [(0, Soon, None), (1, Soon, None)]);
        // Not ready, it holds nothing back.
        let waits = [cast(7.0, THREE, 60.0), moves[0]];
        assert_eq!(pull(49.0, &waits).at(&s, 11.0), [(0, Cool, Some((110, 150))), (1, Count, Some((30, 40)))]);
        // Cast: the other's turn.
        assert_eq!(pull(49.0, &[moves[0], cast(14.0, 201, 49.5)]).at(&s, 15.0), [(1, Count, Some((40, 50)))]);
    }

    #[test]
    fn the_opening_goes_by_last_time_until_the_pull_has_gone_its_own_way() {
        let s = plain(serde_json::json!([
            { "skills": [201], "nth": 1, "opening": true, "lead": [{ "skills": [301], "s": 1.0 }] },
            { "skills": [202], "nth": 1, "at_hp": 80 },
            { "skills": [201], "again": { "s": 30, "pick": "any" } }
        ]));
        let of_first = |p: &Pull, now: f64| p.at(&s, now).first().filter(|r| r.0 == 0).map(|r| (r.1, r.2));
        let p = pull(95.0, &[cast(2.0, FOUR, 99.0)]);
        assert_eq!(of_first(&p, 3.0), Some((About, None)));
        // A cast that waits for its HP, a stagger, or what announces it: that's over.
        assert_eq!(of_first(&pull(79.0, &[cast(2.0, 202, 80.0)]), 3.0), None);
        assert_eq!(of_first(&p.clone().staggered(2.5, true), 3.0), None);
        let led = pull(95.0, &[cast(2.0, 301, 99.0)]);
        assert_eq!(of_first(&led, 2.5), Some((Count, Some((5, 10)))));
        assert_eq!(of_first(&led, 4.0), None);
        // Cast, it's the other entry's.
        assert_eq!(pull(95.0, &[cast(2.0, 201, 99.0)]).at(&s, 3.0), [(1, Hp, None), (2, Cool, Some((290, 300)))]);
        let so_far = |p: &'static [BossMove], start_hp| as_last_time(&s, &SoFar { now_s: 3.0, hp_pct: None, start_hp, moves: p, staggers: &[], down: false });
        assert!(so_far(&[], Some(99.0)) && so_far(&[], None) && !so_far(&[], Some(98.9)));
    }

    #[test]
    fn joined_late() {
        let s = plain(serde_json::json!([
            { "skills": [103], "nth": 1, "opening": true, "lead": [{ "skills": [102], "s": 2.0 }] },
            { "skills": [201], "nth": 1, "at_hp": 66 },
            { "skills": [201], "nth": 2, "at_hp": 15 },
            { "skills": [202], "nth": 1, "at_hp": 64, "after": { "skills": [201], "s": 10 } },
            { "skills": [103], "again": { "s": 30, "pick": "any" } }
        ]));
        // At 65 %: no opening (nor what announces it), and the first mark is behind it.
        let p = pull(65.0, &[cast(1.0, TWO, 65.0)]).from(Some(65.0));
        assert_eq!(p.at(&s, 1.5), [(2, Hp, None), (3, Hp, None)]);
        // The next of that skill is its second.
        let second = pull(14.0, &[cast(40.0, 201, 15.0)]).from(Some(65.0));
        assert_eq!(second.at(&s, 41.0), [(3, Cool, Some((90, 100)))]);
        // One that waits for a cast you didn't see: no second until it must be over.
        let mut p = pull(63.0, &[cast(1.0, FOUR, 65.0)]).from(Some(65.0));
        assert_eq!(p.at(&s, 2.0), [(2, Hp, None), (3, Soon, None)]);
        p.moves.push(cast(8.0, FOUR, 64.0));
        assert_eq!(p.at(&s, 9.9)[1], (3, Soon, None));
        assert_eq!(p.at(&s, 10.0)[1], (3, Count, Some((20, 40))));
        // Right at a mark: done. A cooldown counts from the use you saw.
        assert_eq!(pull(15.0, &[cast(2.0, 103, 15.0)]).from(Some(15.0)).at(&s, 3.0), [(4, Cool, Some((290, 300)))]);
        // A set piece counts the ones before you, too.
        let set = script(
            serde_json::json!([{ "skills": [201], "nth": 1, "at_hp": 80 }, { "skills": [202], "nth": 1, "at_hp": 50 }]),
            serde_json::json!({ "blocks": [{ "skill": 201, "nth": 2, "s": 30 }] }),
        );
        let moves = [cast(3.0, 201, 50.0)];
        assert_eq!(pull(49.0, &moves).from(Some(60.0)).at(&set, 4.0), [(1, Count, Some((290, 300)))]);
        assert_eq!(pull(49.0, &moves).at(&set, 4.0), [(1, Count, Some((40, 50)))]);
    }

    #[test]
    fn with_its_hp_not_known_only_what_goes_by_casts_is_said() {
        let s = plain(serde_json::json!([
            { "skills": [103], "nth": 1, "opening": true },
            { "skills": [201], "nth": 1, "at_hp": 66, "lead": [{ "skills": [102], "s": 2.0 }] },
            { "skills": [201], "nth": 2, "from": [{ "skills": [201], "nth": 1, "s": 9.0 }] },
            { "skills": [901], "from": [{ "skills": [201], "s": 7.0 }] },
            { "skills": [202], "again": { "s": 30, "pick": "any" } }
        ]));
        let mut p = pull(50.0, &[cast(1.0, 202, 50.0), cast(7.0, 201, 50.0), cast(12.0, TWO, 50.0)]).from(None);
        for hp in [None, Some(50.0)] {
            p.hp = hp;
            assert_eq!(p.at(&s, 13.0), [(3, Count, Some((10, 70))), (4, Cool, Some((180, 300)))]);
        }
        // Known at the start and lost since: no mark either.
        p.hp = None;
        p.moves = vec![cast(1.0, TWO, 99.0)];
        assert_eq!(p.from(Some(100.0)).at(&s, 1.5), [(0, About, None)]);
    }
}
