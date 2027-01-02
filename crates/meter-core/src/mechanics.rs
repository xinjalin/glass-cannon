//! Boss mechanics: hand-written warnings (`gamedata/boss-mechanics.json`) for what the
//! general rule (a long cast, or one that marks the ground) misses. Each one goes off on:
//!
//! - an effect: a buff on the boss (Lakshmi's reflect), or a debuff on you, another player
//!   or any player (a bomb to carry away, an ally to free);
//! - a cast: the boss casts a cue skill, until it casts the one that ends it;
//! - the boss's stagger check: its gauge turning breakable;
//! - a hit on you from something on the ground (a pool).
//!
//! The meter feeds it the stagger gauges and the hits on you as they come; effects and
//! casts it reads from the meter's own logs when asked.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::buffs::EffectSpan;
use crate::state::{Stagger, STAGGERED};

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Book {
    #[serde(default)]
    pub mechanics: Vec<Mechanic>,
    /// Boss skills always worth a warning, whatever their cast time: ones that killed the
    /// most in our runs though their cast is short and marks no ground. Your own marks in
    /// the settings still win.
    #[serde(default)]
    pub warn_casts: Vec<u32>,
    /// Our own short labels for boss skills the game itself only calls "Attack" (what the
    /// move does, from our runs: "raid-wide blast"). A name from the game, or one you gave
    /// the skill, always comes first.
    #[serde(default)]
    pub labels: std::collections::BTreeMap<u32, String>,
    /// Boss casts that go on doing damage after a stagger has cut them: their bar, line and
    /// card stay when one is cut after it went off. (Cut before, nothing comes of them.)
    #[serde(default)]
    pub lasting_casts: Vec<u32>,
    /// What a boss is known to cast after its first stagger of a pull.
    #[serde(default)]
    pub after_stagger: Vec<AfterStagger>,
}

/// The casts a boss makes, each a fixed time after the break of its first stagger.
#[derive(Debug, Clone, Deserialize)]
pub struct AfterStagger {
    /// The boss's mob types, one per mode.
    pub bosses: Vec<u32>,
    pub casts: Vec<FollowCast>,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct FollowCast {
    pub skill: u32,
    /// Seconds from the break.
    pub at_s: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Mechanic {
    pub id: String,
    /// The boss's mob types, one per mode.
    #[serde(default)]
    pub bosses: Vec<u32>,
    pub when: When,
    /// What it is, and what to do.
    pub what: String,
    pub say: String,
    /// When it lands, from its start: a countdown.
    #[serde(default)]
    pub due_s: Option<f64>,
    /// What to do once it's over.
    #[serde(default)]
    pub then: Option<Then>,
    /// The longest it shows.
    pub max_s: f64,
    #[serde(default)]
    pub priority: u8,
    /// A script the cast opens (cast mechanics only): what comes, in order, each so long
    /// after the cast began. The card shows the next one and counts down to it.
    #[serde(default)]
    pub steps: Vec<Step>,
    /// Comes too often to ring or to cover anything: it shows behind every other card, and
    /// silently unless you gave its cast a sound of your own.
    #[serde(default)]
    pub quiet: bool,
}

/// One step of a scripted mechanic: when it lands (seconds after the opening cast began),
/// what it is (the card's first line; the mechanic's own when left out) and what to do.
#[derive(Debug, Clone, Deserialize)]
pub struct Step {
    pub at_s: f64,
    #[serde(default)]
    pub what: Option<String>,
    pub say: String,
    /// What to do instead while an effect is on you (the mark that aims this step at you).
    #[serde(default)]
    pub on_you: Option<OnYou>,
}

/// A step's other line, for the player an effect is on.
#[derive(Debug, Clone, Deserialize)]
pub struct OnYou {
    pub effect: u32,
    pub say: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Then {
    pub say: String,
    pub s: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum When {
    Effect { effect: u32, on: On },
    /// Over when one of `until` goes off (a cast time counts down to it; its own skill:
    /// when that cast goes off).
    Cast {
        skills: Vec<u32>,
        #[serde(default)]
        until: Vec<u32>,
    },
    Stagger,
    Hit { skills: Vec<u32> },
}

/// Whom an effect is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum On {
    Boss,
    You,
    /// Another player.
    Ally,
    /// Any player, you included.
    Player,
}

/// A mechanic going on now.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Alert {
    /// The mechanic and when it started: one chime per key.
    pub key: String,
    pub what: String,
    pub say: String,
    /// The players it's on, for an ally's.
    pub who: Vec<String>,
    pub priority: u8,
    /// Until it lands or ends, when known.
    pub left_ms: Option<u32>,
    /// It's over: this is what to do next.
    pub after: bool,
    /// The boss cast it's for, when a cast set it off (its own sound, where you gave it one).
    pub skill: Option<u32>,
    /// As the mechanic's [`Mechanic::quiet`].
    pub quiet: bool,
}

/// A boss cast, as the meter logged it.
#[derive(Debug, Clone, Copy)]
pub struct CastSeen {
    pub at_us: u64,
    pub fired_us: Option<u64>,
    pub caster: u64,
    pub caster_type: Option<u32>,
    pub skill: u32,
    pub cast_ms: u32,
    /// When it was cut so that nothing more comes of it (see `Meter::cut_us`).
    pub cut_us: Option<u64>,
}

/// What the meter knows right now, for [`Mechanics::alerts`].
pub struct Now<'a> {
    pub now_us: u64,
    /// Effects of the last minute or so, open and closed.
    pub effects: &'a [EffectSpan],
    pub casts: &'a [CastSeen],
    pub you: Option<u64>,
    pub mob_type: &'a dyn Fn(u64) -> Option<u32>,
    pub player_name: &'a dyn Fn(u64) -> Option<String>,
}

/// How far back [`Now`]'s effects and casts should go: the longest a mechanic and its
/// follow-up show, with room to spare.
pub const LOOK_BACK_US: u64 = 60_000_000;

#[derive(Debug, Default)]
pub struct Mechanics {
    book: Book,
    /// Stagger gauges of the bosses with a stagger check.
    gauges: HashMap<u64, Gauge>,
    /// When those bosses spawned.
    spawns: HashMap<u64, u64>,
    /// Ground hits on you: skill -> (first of the run of hits, latest).
    hits: HashMap<u32, (u64, u64)>,
}

#[derive(Debug, Clone, Copy)]
struct Gauge {
    mob_type: Option<u32>,
    /// The check going on: since when.
    open: Option<u64>,
    /// Its last message said it was idle (it can't be broken).
    idle: bool,
}

/// A gauge first seen this long after its boss spawned is a check opening; one there
/// from the start is the boss's own (Lakshmi's comes 0.2 s after her spawn, Bakarma's
/// check 54 s after his).
const CHECK_AFTER_SPAWN_US: u64 = 5_000_000;

fn us(s: f64) -> u64 {
    (s.max(0.0) * 1e6) as u64
}

fn ms_left(until_us: u64, now_us: u64) -> Option<u32> {
    (until_us > now_us).then(|| ((until_us - now_us) / 1000) as u32)
}

impl Mechanics {
    pub fn set_book(&mut self, book: Book) {
        self.book = book;
    }

    pub fn is_empty(&self) -> bool {
        self.book.mechanics.is_empty()
    }

    /// A cast that goes on doing damage once a stagger has cut it, if it had gone off.
    pub fn outlasts_a_cut(&self, skill: u32) -> bool {
        self.book.lasting_casts.contains(&skill)
    }

    /// A cast that opens a card.
    pub fn is_cue(&self, skill: u32) -> bool {
        self.book.mechanics.iter().any(|m| matches!(&m.when, When::Cast { skills, .. } if skills.contains(&skill)))
    }

    /// What a boss of this type is known to cast after its first stagger of a pull.
    pub fn after_stagger(&self, mob_type: u32) -> impl Iterator<Item = &FollowCast> {
        self.book.after_stagger.iter().filter(move |a| a.bosses.contains(&mob_type)).flat_map(|a| &a.casts)
    }

    pub fn clear(&mut self) {
        self.gauges.clear();
        self.spawns.clear();
        self.hits.clear();
    }

    /// The boss fight ended (a kill or a wipe): a check going on, and the ground under you,
    /// went with it.
    pub fn fight_over(&mut self) {
        for g in self.gauges.values_mut() {
            g.open = None;
        }
        self.hits.clear();
    }

    fn checks_stagger(&self, mob_type: Option<u32>) -> bool {
        self.book.mechanics.iter().any(|m| matches!(m.when, When::Stagger) && mob_type.is_some_and(|t| m.bosses.contains(&t)))
    }

    /// A mob spawning.
    pub fn on_spawn(&mut self, ts_us: u64, mob: u64, mob_type: u32) {
        if self.checks_stagger(Some(mob_type)) {
            self.spawns.insert(mob, ts_us);
            self.gauges.remove(&mob);
        }
    }

    /// A mob's stagger gauge. A check opens when it turns breakable after idling, or first
    /// shows up a while after the boss spawned; it's over once broken or idle again. A
    /// gauge breakable from the start, or again right after a break, is no check.
    pub fn on_stagger(&mut self, ts_us: u64, mob: u64, mob_type: Option<u32>, s: &Stagger) {
        if !self.checks_stagger(mob_type) {
            return;
        }
        let spawned = self.spawns.get(&mob).copied();
        let first = !self.gauges.contains_key(&mob);
        let g = self.gauges.entry(mob).or_insert(Gauge { mob_type, open: None, idle: false });
        if s.state == STAGGERED || s.breakable == Some(false) {
            g.open = None;
            g.idle = s.state != STAGGERED;
            return;
        }
        if s.breakable == Some(true) {
            let late = first && spawned.is_some_and(|at| ts_us.saturating_sub(at) >= CHECK_AFTER_SPAWN_US);
            if g.open.is_none() && (g.idle || late) {
                g.open = Some(ts_us);
            }
            g.idle = false;
        }
    }

    /// A mob's hit on you.
    pub fn on_hit_you(&mut self, ts_us: u64, skill: u32) {
        // Hits closer together than the warning lasts are one pool.
        let gap = self.book.mechanics.iter().filter(|m| matches!(&m.when, When::Hit { skills } if skills.contains(&skill))).map(|m| us(m.max_s)).max();
        let Some(gap) = gap else { return };
        let e = self.hits.entry(skill).or_insert((ts_us, ts_us));
        if ts_us.saturating_sub(e.1) > gap {
            e.0 = ts_us;
        }
        e.1 = ts_us;
    }

    /// The mechanics going on now, most important first.
    pub fn alerts(&self, n: &Now) -> Vec<Alert> {
        let mut out: Vec<Alert> = self.book.mechanics.iter().filter_map(|m| self.alert(m, n)).collect();
        out.sort_by(|a, b| b.priority.cmp(&a.priority).then(a.after.cmp(&b.after)));
        out
    }

    fn alert(&self, m: &Mechanic, n: &Now) -> Option<Alert> {
        let max = us(m.max_s);
        let boss = |t: Option<u32>| m.bosses.is_empty() || t.is_some_and(|t| m.bosses.contains(&t));
        let alert = |start: u64, left_ms: Option<u32>, who: Vec<String>| Alert {
            key: format!("{}:{start}", m.id),
            what: m.what.clone(),
            say: m.say.clone(),
            who,
            priority: m.priority,
            left_ms: m.due_s.and_then(|d| ms_left(start + us(d), n.now_us)).or(left_ms),
            after: false,
            skill: None,
            quiet: m.quiet,
        };
        // Its follow-up, for a while after it ended.
        let after = |start: u64, end: u64| {
            let t = m.then.as_ref()?;
            (n.now_us >= end && n.now_us - end <= us(t.s)).then(|| Alert {
                key: format!("{}:{start}:then", m.id),
                what: m.what.clone(),
                say: t.say.clone(),
                who: Vec::new(),
                priority: m.priority,
                left_ms: ms_left(end + us(t.s), n.now_us),
                after: true,
                skill: None,
                quiet: m.quiet,
            })
        };
        match &m.when {
            When::Effect { effect, on } => {
                let on_it = |s: &EffectSpan| match on {
                    On::Boss => boss((n.mob_type)(s.target)),
                    On::You => n.you == Some(s.target),
                    On::Ally => n.you != Some(s.target) && (n.player_name)(s.target).is_some(),
                    On::Player => n.you == Some(s.target) || (n.player_name)(s.target).is_some(),
                };
                let spans: Vec<&EffectSpan> = n.effects.iter().filter(|s| s.effect == *effect && on_it(s)).collect();
                let live: Vec<&&EffectSpan> = spans.iter().filter(|s| s.end_us.is_none() && n.now_us.saturating_sub(s.start_us) <= max).collect();
                if let Some(first) = live.iter().min_by_key(|s| s.start_us) {
                    let mut who: Vec<String> = Vec::new();
                    if *on == On::Ally {
                        for s in &live {
                            if let Some(name) = (n.player_name)(s.target).filter(|x| !who.contains(x)) {
                                who.push(name);
                            }
                        }
                    }
                    let ends = (first.duration_ms > 0).then(|| first.start_us + u64::from(first.duration_ms) * 1000);
                    return Some(alert(first.start_us, ends.and_then(|e| ms_left(e.min(first.start_us + max), n.now_us)), who));
                }
                spans.iter().rev().find_map(|s| after(s.start_us, s.end_us?))
            }
            When::Cast { skills, until } => {
                let c = n.casts.iter().rev().find(|c| skills.contains(&c.skill) && boss(c.caster_type) && n.now_us.saturating_sub(c.at_us) <= max)?;
                // Cut: nothing more comes of it, and an older one is no news.
                if c.cut_us.is_some() {
                    return None;
                }
                // When a cast goes off: a cast time's end (Vakron's prison lasts until its
                // 4.5 s explosion goes off, not until it starts), else at once.
                let goes_off = |o: &CastSeen| match o.cast_ms {
                    0 => o.at_us,
                    ms => o.fired_us.unwrap_or(o.at_us + u64::from(ms) * 1000),
                };
                // Over once the cast that ends it goes off.
                let ends = if until.contains(&c.skill) && c.cast_ms > 0 {
                    Some(goes_off(c))
                } else {
                    let ender = n.casts.iter().find(|o| o.caster == c.caster && o.at_us > c.at_us && until.contains(&o.skill));
                    // That one cut before it went off: over, with nothing to do next.
                    if ender.is_some_and(|o| o.cut_us.is_some() && o.fired_us.is_none()) {
                        return None;
                    }
                    ender.map(goes_off)
                };
                match ends {
                    Some(end) if end <= n.now_us => after(c.at_us, end),
                    // A script: the next step still to come, and none once the last has landed.
                    _ if !m.steps.is_empty() => {
                        let since = n.now_us.saturating_sub(c.at_us);
                        let (i, step) = m.steps.iter().enumerate().find(|(_, s)| us(s.at_s) > since)?;
                        // Aimed at you (its mark is on you now): what you do, not the others.
                        let yours = step.on_you.as_ref().filter(|o| n.effects.iter().any(|s| s.effect == o.effect && s.end_us.is_none() && n.you == Some(s.target)));
                        Some(Alert {
                            // A key a step: each is its own warning.
                            key: format!("{}:{}:{i}", m.id, c.at_us),
                            what: step.what.clone().unwrap_or_else(|| m.what.clone()),
                            say: yours.map_or_else(|| step.say.clone(), |o| o.say.clone()),
                            who: Vec::new(),
                            priority: m.priority,
                            left_ms: ms_left(c.at_us + us(step.at_s), n.now_us),
                            after: false,
                            skill: Some(c.skill),
                            quiet: m.quiet,
                        })
                    }
                    _ => {
                        let casting = (c.cast_ms > 0 && c.fired_us.is_none()).then(|| c.at_us + u64::from(c.cast_ms) * 1000);
                        Some(Alert { skill: Some(c.skill), ..alert(c.at_us, ends.or(casting).and_then(|e| ms_left(e, n.now_us)), Vec::new()) })
                    }
                }
            }
            When::Stagger => {
                let since = self.gauges.values().filter(|g| boss(g.mob_type)).filter_map(|g| g.open).filter(|since| n.now_us.saturating_sub(*since) <= max).min()?;
                Some(alert(since, None, Vec::new()))
            }
            When::Hit { skills } => {
                let (first, _) = skills
                    .iter()
                    .filter_map(|s| self.hits.get(s))
                    .filter(|(_, last)| n.now_us.saturating_sub(*last) <= max)
                    .min_by_key(|(first, _)| *first)?;
                Some(alert(*first, None, Vec::new()))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: u64 = 1_000_000;
    const YOU: u64 = 10;
    const ALLY: u64 = 11;
    const BOSS: u64 = 99;
    const LAKSHMI: u32 = 2_320_401;

    fn book(json: &str) -> Mechanics {
        let mut m = Mechanics::default();
        m.set_book(serde_json::from_str(json).unwrap());
        m
    }

    fn span(target: u64, effect: u32, start: u64, end: Option<u64>, duration_ms: u32) -> EffectSpan {
        EffectSpan { target, instance: start, effect, skill: None, source: BOSS, duration_ms, start_us: start, end_us: end, renewed_us: start }
    }

    fn alerts(m: &Mechanics, now_us: u64, effects: &[EffectSpan], casts: &[CastSeen]) -> Vec<Alert> {
        let mob_type = |e: u64| (e == BOSS).then_some(LAKSHMI);
        let player_name = |e: u64| match e {
            YOU => Some("Me".to_string()),
            ALLY => Some("Ally".to_string()),
            _ => None,
        };
        m.alerts(&Now { now_us, effects, casts, you: Some(YOU), mob_type: &mob_type, player_name: &player_name })
    }

    // Lakshmi's reflect as our own Draupnir runs show it: 8 s on herself, twice a fight.
    const REFLECT: &str = r#"{"mechanics":[{"id":"reflect","bosses":[2320401],"when":{"kind":"effect","effect":16059101,"on":"boss"},
        "what":"Lakshmi · reflect","say":"stop attacking","max_s":9,"priority":100}]}"#;

    #[test]
    fn a_buff_on_the_boss_warns_while_it_lasts() {
        let m = book(REFLECT);
        let reflect = span(BOSS, 16_059_101, 23 * S, None, 8000);
        let a = alerts(&m, 25 * S, std::slice::from_ref(&reflect), &[]);
        assert_eq!(a.len(), 1);
        assert_eq!((a[0].say.as_str(), a[0].left_ms), ("stop attacking", Some(6000)));
        // Gone once removed, and on anyone but the boss it's not hers.
        assert!(alerts(&m, 32 * S, &[span(BOSS, 16_059_101, 23 * S, Some(31 * S), 8000)], &[]).is_empty());
        assert!(alerts(&m, 25 * S, &[span(ALLY, 16_059_101, 23 * S, None, 8000)], &[]).is_empty());
        // A remove we missed doesn't keep it up.
        assert!(alerts(&m, 33 * S, &[reflect], &[]).is_empty());
    }

    #[test]
    fn a_debuff_on_you_or_an_ally_and_its_follow_up() {
        let m = book(
            r#"{"mechanics":[
            {"id":"bomb","when":{"kind":"effect","effect":7,"on":"you"},"what":"bomb on you","say":"away from the party",
             "then":{"say":"out of the fire","s":2},"max_s":6,"priority":90},
            {"id":"jail","when":{"kind":"effect","effect":8,"on":"ally"},"what":"jailed","say":"free them","max_s":15,"priority":80}]}"#,
        );
        let a = alerts(&m, 2 * S, &[span(YOU, 7, S, None, 0), span(ALLY, 8, S, None, 0), span(YOU, 8, S, None, 0)], &[]);
        assert_eq!(a.iter().map(|x| x.say.as_str()).collect::<Vec<_>>(), ["away from the party", "free them"]);
        assert_eq!(a[1].who, ["Ally"]);
        // On you only: the ally's isn't yours, yours isn't an ally's.
        assert!(alerts(&m, 2 * S, &[span(ALLY, 7, S, None, 0)], &[]).is_empty());
        assert!(alerts(&m, 2 * S, &[span(YOU, 8, S, None, 0)], &[]).is_empty());
        // Over: what to do next, for 2 s.
        let done = [span(YOU, 7, S, Some(3 * S), 0)];
        let a = alerts(&m, 4 * S, &done, &[]);
        assert_eq!((a[0].say.as_str(), a[0].after, a[0].left_ms), ("out of the fire", true, Some(1000)));
        assert!(alerts(&m, 6 * S, &done, &[]).is_empty());
    }

    #[test]
    fn ketus_smash_counts_down_from_its_wind_up_to_the_hit() {
        // As in our Ketu pulls (2026-11-07): the 1.3 s wind-up, its hit 3 s after it starts.
        let m = book(
            r#"{"mechanics":[{"id":"smash","when":{"kind":"cast","skills":[1801840,1801843],"until":[1801841,1801842]},
             "what":"x","say":"dodge","due_s":3,"max_s":4}]}"#,
        );
        let a = alerts(&m, 2 * S, &[], &[cast(S, 1_801_843, 1300, None)]);
        assert_eq!((a[0].say.as_str(), a[0].left_ms), ("dodge", Some(2000)));
        assert!(alerts(&m, 4_100_000, &[], &[cast(S, 1_801_843, 1300, Some(2_300_000)), cast(4 * S, 1_801_842, 0, Some(4 * S))]).is_empty());
    }

    #[test]
    fn a_due_time_counts_down_from_the_start() {
        let m = book(
            r#"{"mechanics":[{"id":"stack","when":{"kind":"effect","effect":5,"on":"player"},"what":"x","say":"stack together",
             "due_s":10.75,"max_s":12}]}"#,
        );
        let a = alerts(&m, 4 * S, &[span(ALLY, 5, S, None, 10770)], &[]);
        assert_eq!(a[0].left_ms, Some(7750));
    }

    fn cast(at: u64, skill: u32, cast_ms: u32, fired: Option<u64>) -> CastSeen {
        CastSeen { at_us: at, fired_us: fired, caster: BOSS, caster_type: Some(LAKSHMI), skill, cast_ms, cut_us: None }
    }

    #[test]
    fn a_cut_cue_casts_card_is_gone() {
        let m = book(
            r#"{"mechanics":[
            {"id":"flower","when":{"kind":"cast","skills":[1],"until":[2]},"what":"x","say":"kill it","then":{"say":"rest","s":3},"max_s":20},
            {"id":"script","when":{"kind":"cast","skills":[3]},"what":"x","say":"-","steps":[{"at_s":4,"say":"in"},{"at_s":9,"say":"out"}],"max_s":12},
            {"id":"rings","when":{"kind":"cast","skills":[4],"until":[4]},"what":"x","say":"jump","then":{"say":"run","s":3},"max_s":9}]}"#,
        );
        let cut = |at: u64, c: CastSeen| CastSeen { cut_us: Some(at), ..c };
        let say = |now: u64, casts: &[CastSeen]| alerts(&m, now, &[], casts).iter().map(|a| a.say.clone()).collect::<Vec<_>>();
        // The card, its steps and what comes after it, whether or not it had gone off.
        for (skill, cast_ms) in [(1, 0), (3, 1000), (4, 5000)] {
            let fired = (cast_ms < 5000).then_some(S + u64::from(cast_ms) * 1000);
            let up = cast(S, skill, cast_ms, fired);
            assert_eq!(say(3 * S, &[up]).len(), 1, "{skill}");
            for now in [3 * S, 5 * S, 7 * S] {
                assert!(say(now, &[cut(3 * S, up)]).is_empty(), "{skill}");
            }
        }
        // No older one in its place; the next one has its own card.
        let (old, newer) = (cast(S, 1, 0, Some(S)), cut(5 * S, cast(4 * S, 1, 0, Some(4 * S))));
        assert!(say(6 * S, &[old, newer]).is_empty());
        assert_eq!(say(9 * S, &[old, newer, cast(8 * S, 1, 0, Some(8 * S))]), ["kill it"]);
        // The cast it waits for, cut before it goes off: over, and nothing to do next.
        let ender = cast(3 * S, 2, 4000, None);
        assert_eq!(say(5 * S, &[old, ender]), ["kill it"]);
        for now in [5 * S, 7 * S, 8 * S] {
            assert!(say(now, &[old, cut(5 * S, ender)]).is_empty());
        }
        // Cut once it had gone off: it ended the card as ever.
        assert_eq!(say(8 * S, &[old, cut(7 * S + S / 2, cast(3 * S, 2, 4000, Some(7 * S)))]), ["rest"]);
    }

    #[test]
    fn a_cue_cast_warns_until_the_cast_that_ends_it() {
        let m = book(
            r#"{"mechanics":[
            {"id":"flower","bosses":[2320401],"when":{"kind":"cast","skills":[1],"until":[2]},"what":"x","say":"kill the flower","max_s":7},
            {"id":"rings","bosses":[2320401],"when":{"kind":"cast","skills":[3],"until":[3]},"what":"x","say":"jump","max_s":15}]}"#,
        );
        assert_eq!(alerts(&m, 2 * S, &[], &[cast(S, 1, 0, Some(S))])[0].say, "kill the flower");
        assert!(alerts(&m, 4 * S, &[], &[cast(S, 1, 0, Some(S)), cast(3 * S, 2, 0, Some(3 * S))]).is_empty());
        assert!(alerts(&m, 9 * S, &[], &[cast(S, 1, 0, Some(S))]).is_empty());
        // Its own skill ends it when the cast goes off; until then, the cast's time left.
        let a = alerts(&m, 2 * S, &[], &[cast(S, 3, 4000, None)]);
        assert_eq!((a[0].say.as_str(), a[0].left_ms), ("jump", Some(3000)));
        assert!(alerts(&m, 6 * S, &[], &[cast(S, 3, 4000, Some(5 * S))]).is_empty());
        // A cast time on the one that ends it: up, counting down, until it goes off.
        let prison = book(r#"{"mechanics":[{"id":"prison","when":{"kind":"cast","skills":[4],"until":[5]},"what":"x","say":"break out","max_s":15}]}"#);
        let a = alerts(&prison, 4 * S, &[], &[cast(S, 4, 0, Some(S)), cast(3 * S, 5, 4500, None)]);
        assert_eq!((a[0].say.as_str(), a[0].left_ms), ("break out", Some(3500)));
        assert!(alerts(&prison, 8 * S, &[], &[cast(S, 4, 0, Some(S)), cast(3 * S, 5, 4500, Some(7_500_000))]).is_empty());
        // Another boss's cast of the same skill isn't this one.
        let other = CastSeen { caster_type: Some(1), ..cast(S, 1, 0, Some(S)) };
        assert!(alerts(&m, 2 * S, &[], &[other]).is_empty());
    }

    #[test]
    fn the_stagger_gauge_and_ground_hits() {
        let mut m = book(
            r#"{"mechanics":[
            {"id":"stagger","bosses":[2320401],"when":{"kind":"stagger"},"what":"x","say":"stagger it now","max_s":25},
            {"id":"pool","when":{"kind":"hit","skills":[1605144]},"what":"x","say":"move out","max_s":1.5}]}"#,
        );
        let gauge = |left: u32, breakable: bool| Stagger { state: 1, left, size: 557, breakable: Some(breakable), locked: false };
        let broken = Stagger { state: STAGGERED, left: 0, size: 0, breakable: Some(true), locked: false };
        // As Bakarma's in our Draupnir run: no gauge until the check, 54 s after he spawned.
        m.on_spawn(0, BOSS, LAKSHMI);
        m.on_stagger(54 * S, BOSS, Some(LAKSHMI), &gauge(557, true));
        m.on_stagger(60 * S, BOSS, Some(LAKSHMI), &gauge(300, true));
        let a = alerts(&m, 66 * S, &[], &[]);
        assert_eq!((a[0].say.as_str(), a[0].key.as_str()), ("stagger it now", "stagger:54000000"));
        // Broken: over, and the gauge filling up idle again is no check.
        m.on_stagger(68 * S, BOSS, Some(LAKSHMI), &broken);
        assert!(alerts(&m, 68 * S, &[], &[]).is_empty());
        m.on_stagger(73 * S, BOSS, Some(LAKSHMI), &gauge(557, false));
        assert!(alerts(&m, 74 * S, &[], &[]).is_empty());
        // The next check: breakable after idling; idle again (not broken in time) ends it.
        m.on_stagger(109 * S, BOSS, Some(LAKSHMI), &gauge(557, true));
        assert_eq!(alerts(&m, 110 * S, &[], &[])[0].key, "stagger:109000000");
        m.on_stagger(119 * S, BOSS, Some(LAKSHMI), &gauge(240, false));
        assert!(alerts(&m, 119 * S, &[], &[]).is_empty());
        // Idle from its spawn (Atiel's in Trans Deus): nothing until the check.
        m.on_spawn(200 * S, BOSS, LAKSHMI);
        m.on_stagger(200 * S, BOSS, Some(LAKSHMI), &gauge(480, false));
        assert!(alerts(&m, 201 * S, &[], &[]).is_empty());
        // A gauge breakable from the spawn on, and again after each break, is the boss's
        // own (Lakshmi's), never a check.
        m.on_spawn(300 * S, BOSS, LAKSHMI);
        m.on_stagger(300 * S, BOSS, Some(LAKSHMI), &gauge(557, true));
        m.on_stagger(320 * S, BOSS, Some(LAKSHMI), &broken);
        m.on_stagger(325 * S, BOSS, Some(LAKSHMI), &gauge(557, true));
        assert!(alerts(&m, 326 * S, &[], &[]).is_empty());
        // A pool's ticks keep one warning up; a later pool is a new one.
        m.on_hit_you(10 * S, 1_605_144);
        m.on_hit_you(11 * S, 1_605_144);
        m.on_hit_you(12 * S, 1_600_000);
        assert_eq!(alerts(&m, 12 * S, &[], &[])[0].key, "pool:10000000");
        assert!(alerts(&m, 13 * S, &[], &[]).is_empty());
        m.on_hit_you(20 * S, 1_605_144);
        assert_eq!(alerts(&m, 20 * S, &[], &[])[0].key, "pool:20000000");
    }

    #[test]
    fn a_cast_that_opens_a_script_counts_down_to_each_step() {
        let m = book(
            r#"{"mechanics":[{"id":"script","bosses":[2320401],"when":{"kind":"cast","skills":[40],"until":[99]},
            "what":"Boss · closing in","say":"it begins",
            "steps":[{"at_s":4,"say":"move in"},{"at_s":10,"what":"Boss · lanes","say":"stand in a gap"},{"at_s":20.5,"what":"Boss · circles","say":"spread"}],
            "max_s":25,"priority":90}]}"#,
        );
        let open = cast(100 * S, 40, 1500, Some(101 * S + S / 2));
        let at = |s: f64| alerts(&m, 100 * S + (s * 1e6) as u64, &[], std::slice::from_ref(&open));
        // The next step, counted down to; a step with no line of its own takes the mechanic's.
        let a = at(1.0);
        assert_eq!((a[0].what.as_str(), a[0].say.as_str(), a[0].left_ms, a[0].skill), ("Boss · closing in", "move in", Some(3000), Some(40)));
        // As one lands the next takes over, each its own warning (a key a step).
        let (b, c) = (at(4.0), at(12.0));
        assert_eq!((b[0].what.as_str(), b[0].say.as_str(), b[0].left_ms), ("Boss · lanes", "stand in a gap", Some(6000)));
        assert_eq!((c[0].say.as_str(), c[0].left_ms), ("spread", Some(8500)));
        assert!(a[0].key != b[0].key && b[0].key != c[0].key);
        assert_eq!(at(9.9)[0].key, b[0].key);
        // Over once the last has landed.
        assert!(at(20.5).is_empty() && at(24.0).is_empty());
        // A step aimed at whoever carries a mark: that player is told what they do.
        let m2 = book(
            r#"{"mechanics":[{"id":"script","when":{"kind":"cast","skills":[40]},"what":"Boss · breath","say":"-",
            "steps":[{"at_s":5,"say":"out of the cone","on_you":{"effect":77,"say":"it's on you"}}],"max_s":6,"priority":90}]}"#,
        );
        let say = |effects: &[EffectSpan]| alerts(&m2, 102 * S, effects, std::slice::from_ref(&open))[0].say.clone();
        assert_eq!(say(&[]), "out of the cone");
        assert_eq!(say(&[span(YOU, 77, 101 * S, None, 0)]), "it's on you");
        // On someone else, or already gone from you: the others' line.
        assert_eq!(say(&[span(ALLY, 77, 101 * S, None, 0)]), "out of the cone");
        assert_eq!(say(&[span(YOU, 77, 100 * S, Some(101 * S), 0)]), "out of the cone");
        // Cut short by the cast that ends it (the boss went on to something else).
        let cut = [open, cast(106 * S, 99, 0, Some(106 * S))];
        assert_eq!(alerts(&m, 105 * S, &[], &cut)[0].say, "stand in a gap");
        assert!(alerts(&m, 107 * S, &[], &cut).is_empty());
        // Another boss's cast of that skill isn't hers.
        let other = CastSeen { caster_type: Some(1), ..open };
        assert!(alerts(&m, 101 * S, &[], &[other]).is_empty());
    }

    #[test]
    fn a_quiet_mechanic_says_so_in_every_alert() {
        // Once as most are (the key left out), once quiet: a plain card, its follow-up, one
        // on a player, a script's steps, a stagger check and a pool.
        let all = |quiet: &str| {
            let m = book(
                &r#"{"mechanics":[
                {"id":"plain","when":{"kind":"cast","skills":[1],"until":[2]},"what":"x","say":"plain","then":{"say":"after","s":3},"max_s":9 QUIET},
                {"id":"mark","when":{"kind":"effect","effect":7,"on":"you"},"what":"x","say":"mark","max_s":9 QUIET},
                {"id":"script","when":{"kind":"cast","skills":[3]},"what":"x","say":"-","steps":[{"at_s":2,"say":"one"},{"at_s":4,"say":"two"}],"max_s":5 QUIET},
                {"id":"check","bosses":[2320401],"when":{"kind":"stagger"},"what":"x","say":"check","max_s":25 QUIET},
                {"id":"pool","when":{"kind":"hit","skills":[5]},"what":"x","say":"pool","max_s":2 QUIET}]}"#
                    .replace(" QUIET", quiet),
            );
            let mut m = m;
            m.on_spawn(0, BOSS, LAKSHMI);
            m.on_stagger(10 * S, BOSS, Some(LAKSHMI), &Stagger { state: 1, left: 9, size: 9, breakable: Some(true), locked: false });
            m.on_hit_you(10 * S, 5);
            let mark = [span(YOU, 7, 10 * S, None, 0)];
            let log = [cast(10 * S, 1, 0, Some(10 * S)), cast(10 * S, 3, 0, Some(10 * S)), cast(12 * S, 2, 0, Some(12 * S))];
            let mut out = alerts(&m, 11 * S, &mark, &log[..2]);
            out.extend(alerts(&m, 13 * S, &[], &log));
            out
        };
        let (loud, quiet) = (all(""), all(r#","quiet":true"#));
        let mut says: Vec<&str> = quiet.iter().map(|a| a.say.as_str()).collect();
        says.sort_unstable();
        assert_eq!(says, ["after", "check", "check", "mark", "one", "plain", "pool", "two"]);
        assert!(loud.iter().all(|a| !a.quiet) && quiet.iter().all(|a| a.quiet));
        // Nothing else about them differs, and the page gets it by that name.
        assert_eq!(quiet.iter().map(|a| Alert { quiet: false, ..a.clone() }).collect::<Vec<_>>(), loud);
        assert_eq!(serde_json::to_value(&quiet[0]).unwrap()["quiet"], true);
        assert_eq!(serde_json::to_value(&loud[0]).unwrap()["quiet"], false);
    }

    /// The book we ship, as it reads and as the meter asks it.
    fn shipped() -> (Book, Mechanics) {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/boss-mechanics.json")).unwrap();
        (serde_json::from_str(&text).unwrap(), book(&text))
    }

    #[test]
    fn nasiums_and_pydeons_quiet_cards_count_down_to_each_hit() {
        const NASIUMS: [u32; 2] = [2_310_507, 2_300_153];
        const PYDEON: u32 = 2_300_016;
        let (b, m) = shipped();
        // These four are quiet, and no other is.
        let quiet: Vec<&str> = b.mechanics.iter().filter(|m| m.quiet).map(|m| m.id.as_str()).collect();
        assert_eq!(quiet, ["nest.nasium.four-hits", "nest.nasium.ground", "temple.pydeon.slams", "temple.pydeon.wall"]);
        // Behind the rest by priority too, and forgotten only once the last hit has landed.
        let loudest = b.mechanics.iter().filter(|m| m.quiet).map(|m| m.priority).max();
        assert!(loudest < b.mechanics.iter().filter(|m| !m.quiet).map(|m| m.priority).min());
        assert!(b.mechanics.iter().filter(|m| m.quiet).all(|m| m.steps.last().map(|s| s.at_s).or(m.due_s).is_some_and(|last| last < m.max_s)));

        // The cards `s` seconds after `boss` began `skill`: title, line and time left.
        let player_name = |_: u64| None;
        let at = |boss: u32, skill: u32, s: f64, cut: Option<f64>| {
            let mob_type = move |e: u64| (e == BOSS).then_some(boss);
            let c = CastSeen { caster_type: Some(boss), cut_us: cut.map(|c| 50 * S + us(c)), ..cast(50 * S, skill, 1000, Some(51 * S)) };
            m.alerts(&Now { now_us: 50 * S + us(s), effects: &[], casts: &[c], you: Some(YOU), mob_type: &mob_type, player_name: &player_name })
        };
        // At the start, then just after each hit: the next one, counted down to, under a key
        // of its own; nothing once the last has landed.
        let steps = |boss: u32, skill: u32, hits: &[f64]| {
            let mut keys = std::collections::HashSet::new();
            let mut from = 0.0;
            for (i, hit) in hits.iter().enumerate() {
                let a = at(boss, skill, from + 0.05, None);
                assert_eq!(a.len(), 1, "{skill} {i}");
                assert!(a[0].quiet && a[0].skill == Some(skill) && !a[0].after, "{skill} {i}");
                assert!(a[0].left_ms.unwrap().abs_diff(((hit - from - 0.05) * 1000.0) as u32) <= 2, "{skill} {i}: {:?}", a[0].left_ms);
                // The page tells a cast's first step by this (its sound plays on that one).
                assert!(a[0].key.ends_with(&format!(":{i}")), "{skill} {i}: {}", a[0].key);
                keys.insert(a[0].key.clone());
                // Cut by a stagger: gone.
                assert!(at(boss, skill, from + 0.05, Some(from + 0.04)).is_empty(), "{skill} {i}");
                from = *hit;
            }
            assert_eq!(keys.len(), hits.len());
            assert!(at(boss, skill, from + 0.05, None).is_empty(), "{skill}");
        };
        for nasium in NASIUMS {
            steps(nasium, 1_606_160, &[1.65, 2.65, 3.65, 4.65]);
            assert_eq!(at(nasium, 1_606_160, 2.0, None)[0].what, "Nasium · hit 2 of 4");
            // The ground: counted to its first tick, then said a moment longer.
            let g = at(nasium, 1_606_180, 0.75, None);
            assert_eq!((g.len(), g[0].what.as_str(), g[0].left_ms, g[0].quiet), (1, "Nasium · ground", Some(1000), true));
            assert_eq!(at(nasium, 1_606_180, 2.5, None)[0].left_ms, None);
            assert!(at(nasium, 1_606_180, 3.1, None).is_empty());
            assert!(at(nasium, 1_606_180, 0.75, Some(0.5)).is_empty());
        }
        steps(PYDEON, 1_804_850, &[1.8, 2.8, 3.8, 4.7, 5.95, 7.15]);
        steps(PYDEON, 1_804_860, &[1.9, 7.9]);
        assert_eq!(at(PYDEON, 1_804_850, 5.0, None)[0].what, "Pydeon · slam 5 of 5");
        assert_eq!(at(PYDEON, 1_804_850, 6.5, None)[0].what, "Pydeon · last hit");
        // Another boss's cast of one of those isn't theirs, and his other casts open none.
        assert!(at(PYDEON, 1_606_160, 1.0, None).is_empty() && at(NASIUMS[0], 1_804_850, 1.0, None).is_empty());
        assert!(at(NASIUMS[0], 1_606_200, 1.0, None).is_empty());
    }

    #[test]
    fn the_nest_cradle_and_temple_labels_are_of_casts_we_follow() {
        let (b, _) = shipped();
        let new: [(u32, &str); 10] = [
            (1_606_200, "blades"),
            (1_606_235, "copies of players"),
            (1_605_370, "tether"),
            (1_804_012, "pillars"),
            (1_804_120, "pillar blast"),
            (1_804_061, "rift"),
            (1_804_160, "pulse"),
            (1_804_660, "three blasts"),
            (1_804_850, "five slams"),
            (1_803_610, "souls"),
        ];
        let scripts: crate::bossscript::ScriptFile =
            serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/boss-scripts.json")).unwrap()).unwrap();
        let scripts = scripts.scripts();
        let text = |file: &str| serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("{}/../../gamedata/{file}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let (skills, more) = (text("skills.json"), text("boss-skills.json"));
        for (skill, label) in new {
            assert_eq!(b.labels[&skill], label);
            let card = b.mechanics.iter().any(|m| matches!(&m.when, When::Cast { skills, .. } if skills.contains(&skill)));
            assert!(card || scripts.values().any(|s| s.casts.iter().any(|c| c.skills.contains(&skill))), "{skill}");
            // Only where the game says nothing, or "Attack".
            let named = [&skills["skills"][skill.to_string()]["name"], &more["skills"][skill.to_string()]];
            assert!(named.iter().all(|n| n.is_null() || *n == "Attack"), "{skill}: {named:?}");
        }
        // Nayatman's 1605390 and its blow have only a guide's word for a name.
        assert!(!b.labels.contains_key(&1_605_390) && !b.labels.contains_key(&1_605_395));
        // The three killers the general rule misses, each once.
        for s in [1_606_200, 1_804_850, 1_804_860] {
            assert_eq!(b.warn_casts.iter().filter(|w| **w == s).count(), 1, "{s}");
        }
    }

    #[test]
    fn the_shipped_book_reads() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/boss-mechanics.json")).unwrap();
        let b: Book = serde_json::from_str(&text).unwrap();
        assert!(b.mechanics.len() >= 30);
        let mut ids: Vec<&str> = b.mechanics.iter().map(|m| m.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), b.mechanics.len(), "ids are unique");
        // A script's steps come in order, within how long it shows, and only a cast opens one.
        for m in b.mechanics.iter().filter(|m| !m.steps.is_empty()) {
            assert!(matches!(m.when, When::Cast { .. }), "{}: only a cast opens a script", m.id);
            assert!(m.steps.windows(2).all(|w| w[0].at_s < w[1].at_s), "{}: steps in order", m.id);
            assert!(m.steps.last().is_some_and(|s| s.at_s <= m.max_s), "{}: steps within max_s", m.id);
        }
        let script = b.mechanics.iter().find(|m| m.id == "ludra.ludra.closing").expect("Ludra's phase 1 script");
        assert_eq!(script.steps.iter().map(|s| s.at_s).collect::<Vec<_>>(), [3.9, 10.0, 15.3, 20.4, 24.9, 30.2, 37.2]);
        // Her three other killers (2027-01-01), and the orbs' label for both modes.
        assert!([1_803_110, 1_803_120, 1_803_380].iter().all(|s| b.warn_casts.contains(s)));
        assert_eq!(b.labels[&1_803_200], "orbs: blue + red");
        // What outlasts a cut, each once, and what Ludra casts after her first stagger.
        let lasting: std::collections::HashSet<u32> = b.lasting_casts.iter().copied().collect();
        assert_eq!((lasting.len(), b.lasting_casts.len()), (38, 38));
        assert!(lasting.contains(&1_605_370) && lasting.contains(&1_804_420));
        let follows = [FollowCast { skill: 1_803_000, at_s: 10.6 }, FollowCast { skill: 1_803_275, at_s: 20.7 }];
        assert_eq!(b.after_stagger.iter().map(|a| (a.bosses.as_slice(), a.casts.as_slice())).collect::<Vec<_>>(), [(&[2_301_014, 2_300_290][..], &follows[..])]);
        // The guide says how many there are (an id is its dungeon, its boss and its own name).
        let guide = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/guide.md")).unwrap();
        let guide = guide.split_whitespace().collect::<Vec<_>>().join(" ");
        let first = |parts: usize| b.mechanics.iter().map(|m| m.id.split('.').take(parts).collect::<Vec<_>>()).collect::<std::collections::HashSet<_>>().len();
        let says = format!("{} mechanics of {} bosses in {} dungeons", b.mechanics.len(), first(2), first(1));
        assert!(guide.contains(&says), "docs/guide.md should say \"{says}\"");
    }

    #[test]
    fn the_raids_cards_come_in_both_modes() {
        const KETUS: [u32; 2] = [2_301_007, 2_300_283];
        const LUDRAS: [u32; 2] = [2_301_014, 2_300_290];
        let m = book(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/boss-mechanics.json")).unwrap());
        let player_name = |_: u64| None;
        // The cards `ms` after 100 s, `boss` having cast `casts` (seconds after 100 s, skill, ms).
        let at = |boss: u32, casts: &[(f64, u32, u32)], ms: u64| {
            let now_us = 100 * S + ms * 1000;
            let mob_type = move |e: u64| (e == BOSS).then_some(boss);
            let log: Vec<CastSeen> = casts
                .iter()
                .map(|&(s, skill, cast_ms)| (100 * S + us(s), skill, cast_ms))
                .filter(|(at, ..)| *at <= now_us)
                .map(|(at, skill, cast_ms)| {
                    let fired = at + u64::from(cast_ms) * 1000;
                    CastSeen { caster_type: Some(boss), ..cast(at, skill, cast_ms, (fired <= now_us).then_some(fired)) }
                })
                .collect();
            m.alerts(&Now { now_us, effects: &[], casts: &log, you: Some(YOU), mob_type: &mob_type, player_name: &player_name })
        };
        let left = |a: &[Alert]| a.iter().map(|a| a.left_ms.unwrap_or(0)).collect::<Vec<_>>();

        for ketu in KETUS {
            // Weapon smash: counted to its hit, 3 s on.
            let a = at(ketu, &[(0.0, 1_801_840, 1300)], 1000);
            assert_eq!((a[0].what.as_str(), a[0].left_ms), ("Ketu · weapon smash", Some(2000)));
            // Abyssal Gaze: one card (one chime) from the 20 s cast to the last of the
            // pulses after it, which open none of their own.
            let pulses = (22..=28).map(|s| (f64::from(s), 1_801_966, 0));
            let gaze: Vec<_> = [(0.0, 1_801_969, 20_000)].into_iter().chain(pulses.clone()).collect();
            for ms in (100..=28_900).step_by(400) {
                let a = at(ketu, &gaze, ms);
                assert_eq!(a.iter().map(|a| a.key.as_str()).collect::<Vec<_>>(), ["ludra.ketu.gaze:100000000"], "{ms}");
            }
            assert_eq!(left(&at(ketu, &gaze, 5_000)), [15_000]);
            assert!(at(ketu, &gaze, 29_100).is_empty());
            assert!(at(ketu, &pulses.collect::<Vec<_>>(), 25_000).is_empty());
        }
        assert!(at(LAKSHMI, &[(0.0, 1_801_840, 1300)], 1000).is_empty());

        for ludra in LUDRAS {
            // The second Trial: its orbs, the safe tile, and the blow after the timer.
            let trial = [(0.0, 1_803_040, 2670)];
            let a = at(ludra, &trial, 1_300);
            assert_eq!((a.len(), a[0].what.as_str(), a[0].left_ms), (1, "Eternal Ludra · second Trial", Some(15_000)));
            assert_eq!(left(&at(ludra, &trial, 18_300)), [5_000]);
            assert_eq!(left(&at(ludra, &trial, 25_000)), [1_100]);
            assert!(at(ludra, &trial, 26_200).is_empty());
            // Survived: over at once.
            let survived = [trial[0], (25.5, 1_803_440, 0)];
            assert_eq!(at(ludra, &survived, 25_400).len(), 1);
            assert!(at(ludra, &survived, 25_500).is_empty());
            // The first Trial has its own card, and neither opens the other's.
            let first = at(ludra, &[(0.0, 1_803_010, 1670)], 1_000);
            assert_eq!(first.iter().map(|a| a.what.as_str()).collect::<Vec<_>>(), ["Eternal Ludra · Ludra's Trial"]);

            // The four lines and the pillars after each: five steps, each its own card.
            let lines = [(0.0, 1_803_390, 3000)];
            let keys: Vec<(String, u32)> = [1_300, 8_200, 12_200, 16_100, 20_500]
                .into_iter()
                .map(|ms| {
                    let a = at(ludra, &lines, ms);
                    assert_eq!(a.len(), 1, "{ms}");
                    (a[0].key.clone(), a[0].left_ms.unwrap())
                })
                .collect();
            assert_eq!(keys.iter().map(|k| k.1).collect::<Vec<_>>(), [6_000, 3_000, 3_000, 3_000, 2_000]);
            assert!(keys.windows(2).all(|k| k[0].0 != k[1].0));
            assert!(at(ludra, &lines, 22_600).is_empty());
        }
    }

    #[test]
    fn the_facilitys_cards_count_down_from_the_casts_that_open_them() {
        const BARGOTT: u32 = 2_301_208;
        const BLATT: u32 = 2_301_207;
        let m = book(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/boss-mechanics.json")).unwrap());
        let player_name = |_: u64| None;
        // What shows `ms` after `boss` starts casting `skill`: the card's title and the time left.
        let at = |boss: u32, skill: u32, ms: u64| {
            let mob_type = move |e: u64| (e == BOSS).then_some(boss);
            let open = CastSeen { caster_type: Some(boss), ..cast(100 * S, skill, 1500, None) };
            let now = Now { now_us: 100 * S + ms * 1000, effects: &[], casts: std::slice::from_ref(&open), you: Some(YOU), mob_type: &mob_type, player_name: &player_name };
            m.alerts(&now).into_iter().map(|a| (a.what, a.left_ms.unwrap_or(0))).collect::<Vec<_>>()
        };
        let shows = |got: &[(String, u32)], what: &str, left: u32| got.len() == 1 && got[0].0 == what && got[0].1.abs_diff(left) <= 2;
        // Bargott's leap, then the shared slams 18.2 s after it started (22 of 22 before
        // his enrage, 2026-11-28); the card is gone once they have landed.
        assert!(shows(&at(BARGOTT, 1_803_770, 500), "Bargott · leap to the centre", 1_500));
        assert!(shows(&at(BARGOTT, 1_803_770, 8_200), "Bargott · three shared slams", 10_000));
        assert!(at(BARGOTT, 1_803_770, 18_300).is_empty());
        // The first of the eight rolls 8.3 s after the marks; bombs left go off at 28.4 s.
        assert!(shows(&at(BARGOTT, 1_803_860, 300), "Bargott · numbered rolls", 8_000));
        assert!(shows(&at(BARGOTT, 1_803_860, 18_400), "Bargott · bombs left blow up", 10_000));
        // The flash blinds 2.1 s after its cast starts.
        assert!(shows(&at(BARGOTT, 1_805_700, 100), "Bargott · blinding flash", 2_000));
        assert_eq!(at(BARGOTT, 1_803_776, 5_000)[0].0, "Bargott · bomb phase");
        assert_eq!(at(BARGOTT, 1_805_730, 1_000)[0].0, "Bargott · spinning chains");
        // Blatt's two colour checks, 7.9 and 14.5 s after the phase opens, and the slimes'
        // steps up to the Wave.
        assert!(shows(&at(BLATT, 1_804_568, 2_900), "Blatt · colour phase", 5_000));
        assert!(shows(&at(BLATT, 1_804_568, 9_500), "Blatt · colour phase", 5_000));
        assert!(shows(&at(BLATT, 1_804_420, 1_700), "Blatt · four slimes", 5_000));
        assert!(shows(&at(BLATT, 1_804_420, 17_100), "Blatt · the Wave is next", 1_000));
        // Another boss casting one of those IDs isn't theirs.
        assert!(at(LAKSHMI, 1_803_770, 8_200).is_empty() && at(BARGOTT, 1_804_568, 2_900).is_empty());

        // With the chains on you, your card says what you do; a puddle under you says move.
        let mob_type = |e: u64| (e == BOSS).then_some(BARGOTT);
        let chains = [span(YOU, 18_057_301, 100 * S, None, 10_000)];
        let now = Now { now_us: 102 * S, effects: &chains, casts: &[], you: Some(YOU), mob_type: &mob_type, player_name: &player_name };
        assert_eq!(m.alerts(&now)[0].what, "Bargott · chains on you");
        let mut m = m;
        m.on_hit_you(200 * S, 1_803_840);
        let now = Now { now_us: 200 * S + S / 2, effects: &[], casts: &[], you: Some(YOU), mob_type: &mob_type, player_name: &player_name };
        assert_eq!((m.alerts(&now)[0].what.as_str(), m.alerts(&now)[0].say.as_str()), ("Bargott · puddle", "move out"));
    }
}
