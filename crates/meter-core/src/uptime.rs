//! Buff and debuff uptime over a fight, worked out from a fight's analysis (its effect
//! spans and deaths), so fights saved before this have it too.
//!
//! A buff's uptime on a player is the share of the time they were alive that it was on
//! them: the game takes buffs off at death, so over the whole fight a player who lay dead
//! for a minute looked as if the party let their buffs drop. The share of the whole fight
//! is kept too. Spans from several casters count once (the union), and one buff's effect
//! IDs from different builds of its skill count as one (see [`groups`]).

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use crate::buffs::NO_END_MS;
use crate::meter::{Analysis, TimelineEffect};

/// An effect's family: the effect whatever form of its skill gave it. An effect's ID is its
/// skill's and one more digit, and the skill's last two digits are its form, which changes
/// with the caster's build: one Cleric's Light of Regeneration is 170901201, another's
/// 170901401. Two effects of one skill that differ further up stay apart (Recuperation's
/// 181200101 and 181201901). Small IDs (Theostones, items) are as they are.
///
/// So are effects that stack ([`crate::buffs::STACKING`]) and the others of their would-be
/// family: an Assassin's Insignia (130000011), Bloodlust (130000021) and an endless unnamed
/// effect (130000001) come from no one skill in forms, they are three effects.
///
/// The app's action bars go by this same rule (`family` in actionbar.rs).
pub fn effect_family(effect: u32) -> u32 {
    let formless = |e: u32| e - (e / 10 % 100) * 10;
    if effect < 100_000_000 || crate::buffs::STACKING.iter().any(|(e, _)| formless(*e) == formless(effect)) {
        return effect;
    }
    formless(effect)
}

/// Which effects count as one buff: those of one [`effect_family`] that are named alike.
/// The family alone is a rule read off the numbers, and it isn't always right: Protection
/// Circle puts up three effects, the circle (187300011), Divine Barrier (187300021) and
/// Noble Protective Shield (187300031), all of one family, and an unnamed passive
/// (187300001) as well; one row for them all read 100% on the Chanter who has the passive.
///
/// An effect's name is its own (`effect_name`: the game's, or one you gave it), else that
/// of the skill it came with (`skill_name`), else none: Sprint Mantra's builds (181600111,
/// 181600211) have no names of their own but come with the skill, and the passive comes
/// with no skill. Effects with no name stay as they are.
///
/// The last digit tells a skill's parts apart, but the game also sends some buffs under two
/// IDs that differ only there: Fury came as 127800011 and, cast again later in the same
/// fight, as 127800012, from the same skill, named alike and 20 s both times, so as two
/// rows it read half its uptime twice. Rage Burst's 113900071 (10 s) and 113900072 (half a
/// second) are named alike and come from one skill too, but are two effects. So two IDs
/// that differ only in the last digit count as one when they came with the same skill, are
/// named alike and usually last about as long (the longer under twice the other: renewals
/// stretch a span, so the lower median of each ID's lengths is compared; Fury's were 20 and
/// 21.5 s, Rage Burst's ten times apart or more). With no length to go by (endless effects,
/// or fights saved before lengths were) they stay apart.
///
/// `effects` are the effect IDs with a skill each came with, if any, and how long the game
/// said it lasts (0: not said). Returns each effect's group, named by its lowest ID.
pub fn groups(
    effects: impl IntoIterator<Item = (u32, Option<u32>, u32)>,
    effect_name: impl Fn(u32) -> Option<String>,
    skill_name: impl Fn(u32) -> Option<String>,
) -> BTreeMap<u32, u32> {
    #[derive(Default)]
    struct Seen {
        skill: Option<u32>,
        skills: BTreeSet<u32>,
        lengths: Vec<u32>,
    }
    let mut seen: BTreeMap<u32, Seen> = BTreeMap::new();
    for (effect, skill, duration_ms) in effects {
        let s = seen.entry(effect).or_default();
        s.skill = s.skill.or(skill);
        s.skills.extend(skill);
        if duration_ms != 0 && duration_ms != NO_END_MS {
            s.lengths.push(duration_ms);
        }
    }
    let mut first: BTreeMap<(u32, String), u32> = BTreeMap::new();
    let mut group: BTreeMap<u32, u32> = BTreeMap::new();
    let mut named: Vec<(u32, String)> = Vec::new();
    for (id, s) in &seen {
        match effect_name(*id).or_else(|| s.skill.and_then(&skill_name)) {
            Some(n) => {
                group.insert(*id, *first.entry((effect_family(*id), n.clone())).or_insert(*id));
                named.push((*id, n));
            }
            None => {
                group.insert(*id, *id);
            }
        }
    }
    let usual = |id: u32| {
        let mut l = seen[&id].lengths.clone();
        l.sort_unstable();
        (!l.is_empty()).then(|| l[(l.len() - 1) / 2])
    };
    // `named` is in ID order, so IDs that differ only in the last digit are next to each other.
    for (i, (a, name_a)) in named.iter().enumerate() {
        for (b, name_b) in named[i + 1..].iter().take_while(|(b, _)| b / 10 == a / 10) {
            let alike = *a >= 100_000_000
                && name_a == name_b
                && !seen[a].skills.is_disjoint(&seen[b].skills)
                && match (usual(*a), usual(*b)) {
                    (Some(x), Some(y)) => x.max(y) < x.min(y).saturating_mul(2),
                    _ => false,
                };
            if alike {
                let (keep, gone) = (group[a].min(group[b]), group[a].max(group[b]));
                for g in group.values_mut() {
                    if *g == gone {
                        *g = keep;
                    }
                }
            }
        }
    }
    group
}

/// Time spans in ms from the fight's start, `(from, to)`.
pub type Spans = Vec<(u32, u32)>;

/// Spans clipped to `[0, end]`, sorted and merged where they overlap or touch.
fn merge(spans: impl IntoIterator<Item = (u32, u32)>, end: u32) -> Vec<(u32, u32)> {
    let mut spans: Vec<(u32, u32)> = spans.into_iter().map(|(a, b)| (a.min(end), b.min(end))).filter(|(a, b)| b > a).collect();
    spans.sort_unstable();
    let mut out: Vec<(u32, u32)> = Vec::with_capacity(spans.len());
    for (a, b) in spans {
        match out.last_mut() {
            Some(last) if a <= last.1 => last.1 = last.1.max(b),
            _ => out.push((a, b)),
        }
    }
    out
}

fn total(merged: &[(u32, u32)]) -> u32 {
    merged.iter().map(|(a, b)| b - a).sum()
}

/// How much two merged lists of spans overlap.
fn overlap(a: &[(u32, u32)], b: &[(u32, u32)]) -> u32 {
    let (mut i, mut j, mut sum) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        let (from, to) = (a[i].0.max(b[j].0), a[i].1.min(b[j].1));
        if to > from {
            sum += to - from;
        }
        if a[i].1 < b[j].1 {
            i += 1;
        } else {
            j += 1;
        }
    }
    sum
}

/// The time covered by `spans` within `[0, end]`, overlaps counted once.
pub fn union_ms(spans: &[(u32, u32)], end: u32) -> u32 {
    total(&merge(spans.iter().copied(), end))
}

/// Effects a player puts on themselves this soon after dying are the death's own (a passive
/// that goes off as they fall, 50 to 100 ms after it in the recordings), not a sign that
/// they're back. The quickest revive recorded took 2.7 s.
const DEATH_EFFECTS_MS: u32 = 1000;

/// When each player was dead, from their deaths: from the death until they were back, or to
/// the end of their fight (`starts`: where each fight of a dungeon run starts) if they
/// weren't. They're back when brought back (a revive), at the first effect they put on
/// themselves after dying, or when they die again, whichever is first. Not every way back
/// sends a revive: in the recordings, players who went back to the start without one came
/// back with effects of their own (10002 and 19000001, or a Dodge), and the revive that
/// ended a later death was taken for the earlier one's too; every revive came with an
/// effect of the player's own (10003) at that moment. Players with a death that has no time on the
/// timeline (fights saved before v0.37) are in the second list: their dead time isn't
/// known.
pub fn dead_spans(a: &Analysis, end: u32, starts: &[u32]) -> (BTreeMap<u64, Spans>, BTreeSet<u64>) {
    let mut dead: BTreeMap<u64, Spans> = BTreeMap::new();
    let mut untimed = BTreeSet::new();
    for d in &a.view.deaths {
        let Some(at) = d.t_ms else {
            untimed.insert(d.entity);
            continue;
        };
        // Not back: dead until the fight ended, not into the run's next fight (fights are
        // apart, and they came back in between).
        let fight_end = starts.iter().copied().find(|s| *s > at).unwrap_or(end).min(end);
        let revived = d.revived_after_s.map(|s| at.saturating_add((s.max(0.0) * 1000.0).round() as u32));
        let own = a
            .effects
            .iter()
            .filter(|e| e.target == d.entity && e.source == d.entity && e.start > at.saturating_add(DEATH_EFFECTS_MS))
            .map(|e| e.start)
            .min();
        let again = a.view.deaths.iter().filter(|o| o.entity == d.entity).filter_map(|o| o.t_ms).filter(|t| *t > at).min();
        let back = [revived, own, again].into_iter().flatten().min().unwrap_or(fight_end).min(fight_end);
        dead.entry(d.entity).or_default().push((at, back));
    }
    for id in &untimed {
        dead.remove(id);
    }
    for spans in dead.values_mut() {
        *spans = merge(spans.iter().copied(), end);
    }
    (dead, untimed)
}

/// Uptime over one fight (or a run of fights joined back to back).
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Uptime {
    /// The fight's length (ms), what everything is a share of.
    pub end_ms: u32,
    /// The players in the table: the damage rows, then healers who dealt no damage.
    pub players: Vec<PlayerTime>,
    /// Buffs players put on other players (and on themselves too, once someone else has
    /// it from them), one row per buff (see [`groups`]), the most up first.
    pub party: Vec<BuffRow>,
    /// Debuffs players put on mobs, one row per target and buff, the most up first.
    pub debuffs: Vec<DebuffRow>,
    /// Each effect ID in the fight that counts with a lower one, and that one: the page
    /// keeps one lane per buff.
    pub groups: BTreeMap<u32, u32>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PlayerTime {
    pub id: u64,
    /// Time alive: the fight less the time dead.
    pub alive_ms: u32,
    pub deaths: u32,
    /// When they were dead (ms, merged): the page's lanes leave it out of their uptime.
    pub dead: Spans,
    /// The deaths have times: false in fights saved before they did, where alive time is
    /// the whole fight.
    pub timed: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BuffRow {
    /// The lowest effect ID of the buff (see [`groups`]).
    pub group: u32,
    /// The ID most of its spans have, for its name and icon, and that span's skill.
    pub effect: u32,
    pub skill: Option<u32>,
    /// Every effect ID of the buff seen on the party.
    pub effects: Vec<u32>,
    /// Players it was on (in the players' order); a player without a cell never had it.
    pub cells: Vec<BuffCell>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BuffCell {
    pub player: u64,
    /// Time it was up: over the fight, and of that while they were alive.
    pub fight_ms: u32,
    pub alive_ms: u32,
    /// Its spans (a span from before the fight counts as one).
    pub applied: u32,
    /// Each caster's own time up while they were alive, most first. Casters overlap, so
    /// these can add up to more than `alive_ms`.
    pub by: Vec<Share>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Share {
    pub source: u64,
    pub ms: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DebuffRow {
    pub target: u64,
    pub group: u32,
    pub effect: u32,
    pub skill: Option<u32>,
    pub effects: Vec<u32>,
    /// Time it was up, over the fight.
    pub ms: u32,
    /// What that is a share of: the fight, or in a dungeon run the fights the target was in
    /// (a boss is there for its own fight, not the whole run).
    pub of_ms: u32,
    pub applied: u32,
    /// Each caster's own time up, most first.
    pub by: Vec<Share>,
}

/// The ID most of the spans have (the lowest on a tie), and its skill.
fn representative(spans: &[&TimelineEffect]) -> (u32, Option<u32>, Vec<u32>) {
    let mut count: BTreeMap<u32, (usize, Option<u32>)> = BTreeMap::new();
    for s in spans {
        let c = count.entry(s.effect).or_insert((0, s.skill));
        c.0 += 1;
        c.1 = c.1.or(s.skill);
    }
    let (effect, (_, skill)) = count.iter().max_by(|a, b| a.1 .0.cmp(&b.1 .0).then(b.0.cmp(a.0))).map(|(e, c)| (*e, *c)).unwrap_or_default();
    (effect, skill, count.into_keys().collect())
}

/// Each source's own time up (less `cut`), most first.
fn by_source(spans: &[&TimelineEffect], end: u32, cut: &[(u32, u32)]) -> Vec<Share> {
    let mut sources: BTreeMap<u64, Vec<(u32, u32)>> = BTreeMap::new();
    for s in spans {
        sources.entry(s.source).or_default().push((s.start, s.end));
    }
    let mut by: Vec<Share> = sources
        .into_iter()
        .map(|(source, spans)| {
            let m = merge(spans, end);
            Share { source, ms: total(&m) - overlap(&m, cut) }
        })
        .collect();
    by.sort_by(|a, b| b.ms.cmp(&a.ms).then(a.source.cmp(&b.source)));
    by
}

/// Uptime from a fight's analysis. `starts` are where each fight of a joined run starts on
/// its timeline (empty, or just 0, for one fight); the names tell buffs apart (see
/// [`groups`]).
pub fn uptime(a: &Analysis, starts: &[u32], effect_name: impl Fn(u32) -> Option<String>, skill_name: impl Fn(u32) -> Option<String>) -> Uptime {
    // As the page's lanes: the fight from its first counted hit to its last, a second at
    // least. A live fight's open spans run to now, past its last hit: they stop here.
    let end = ((a.view.duration_s.max(0.0) * 1000.0).round() as u32).max(1000);
    let mut ids: Vec<u64> = a.view.players.iter().map(|p| p.id).collect();
    for p in &a.view.healing {
        if !ids.contains(&p.id) {
            ids.push(p.id);
        }
    }
    let is_player: BTreeSet<u64> = ids.iter().copied().collect();
    let (dead, untimed) = dead_spans(a, end, starts);
    let none = Vec::new();
    let dead_of = |id: u64| dead.get(&id).unwrap_or(&none);
    let players: Vec<PlayerTime> = ids
        .iter()
        .map(|id| PlayerTime {
            id: *id,
            alive_ms: end - total(dead_of(*id)),
            dead: dead_of(*id).clone(),
            deaths: a.view.deaths.iter().filter(|d| d.entity == *id).count() as u32,
            timed: !untimed.contains(id),
        })
        .collect();

    // The effects by buff and target.
    let mut groups = groups(a.effects.iter().map(|e| (e.effect, e.skill, e.duration_ms)), effect_name, skill_name);
    let mut by_family: BTreeMap<(u32, u64), Vec<&TimelineEffect>> = BTreeMap::new();
    for e in &a.effects {
        by_family.entry((groups[&e.effect], e.target)).or_default().push(e);
    }
    groups.retain(|id, g| id != g);
    // A party buff: one a player put on another player.
    let party_families: BTreeSet<u32> = by_family
        .iter()
        .filter(|((_, target), spans)| is_player.contains(target) && spans.iter().any(|s| s.source != *target && is_player.contains(&s.source)))
        .map(|((f, _), _)| *f)
        .collect();

    let mut party = Vec::new();
    for f in &party_families {
        let mut cells = Vec::new();
        let mut all: Vec<&TimelineEffect> = Vec::new();
        for id in &ids {
            let Some(spans) = by_family.get(&(*f, *id)) else {
                continue;
            };
            all.extend(spans.iter().copied());
            let up = merge(spans.iter().map(|s| (s.start, s.end)), end);
            let fight_ms = total(&up);
            cells.push(BuffCell {
                player: *id,
                fight_ms,
                alive_ms: fight_ms - overlap(&up, dead_of(*id)),
                applied: spans.len() as u32,
                by: by_source(spans, end, dead_of(*id)),
            });
        }
        let (effect, skill, effects) = representative(&all);
        party.push(BuffRow { group: *f, effect, skill, effects, cells });
    }
    // Most up across the party first.
    let share = |row: &BuffRow| -> f64 {
        row.cells
            .iter()
            .map(|c| {
                let alive = players.iter().find(|p| p.id == c.player).map_or(end, |p| p.alive_ms);
                if alive == 0 {
                    0.0
                } else {
                    f64::from(c.alive_ms) / f64::from(alive)
                }
            })
            .sum()
    };
    party.sort_by(|a, b| share(b).total_cmp(&share(a)).then(a.group.cmp(&b.group)));

    // In a dungeon run, the fights each target was in: those with hits on it or debuffs put
    // on it. Its debuffs are a share of those, not of the whole run.
    let fights: Vec<(u32, u32)> =
        starts.iter().enumerate().map(|(i, s)| ((*s).min(end), starts.get(i + 1).copied().unwrap_or(end).min(end))).collect();
    let mut fights_of: BTreeMap<u64, BTreeSet<usize>> = BTreeMap::new();
    if fights.len() > 1 {
        let times = a.hits.iter().map(|h| (h.target, h.t)).chain(a.effects.iter().map(|e| (e.target, e.start)));
        for (target, t) in times.filter(|(target, _)| !is_player.contains(target)) {
            if let Some(i) = fights.iter().rposition(|(from, _)| *from <= t) {
                fights_of.entry(target).or_default().insert(i);
            }
        }
    }
    let of_ms = |target: u64| match fights_of.get(&target) {
        Some(set) => set.iter().map(|i| fights[*i].1 - fights[*i].0).sum::<u32>().max(1),
        None => end,
    };

    let mut debuffs: Vec<DebuffRow> = by_family
        .iter()
        .filter(|((_, target), spans)| !is_player.contains(target) && spans.iter().any(|s| is_player.contains(&s.source)))
        .map(|((f, target), spans)| {
            let (effect, skill, effects) = representative(spans);
            DebuffRow {
                target: *target,
                group: *f,
                effect,
                skill,
                effects,
                ms: total(&merge(spans.iter().map(|s| (s.start, s.end)), end)),
                of_ms: of_ms(*target),
                applied: spans.len() as u32,
                by: by_source(spans, end, &[]),
            }
        })
        .collect();
    debuffs.sort_by(|a, b| a.target.cmp(&b.target).then(b.ms.cmp(&a.ms)).then(a.group.cmp(&b.group)));

    Uptime { end_ms: end, players, party, debuffs, groups }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meter::TimelineHit;

    const CHANTER: u64 = 101;
    const CLERIC: u64 = 102;
    const CLERIC_2: u64 = 103;
    const BOSS: u64 = 900;

    fn player(id: u64, damage: u64) -> serde_json::Value {
        serde_json::json!({
            "id": id, "name": format!("Test{id}"), "is_self": false, "class_code": null, "class_name": null,
            "damage": damage, "dps": 0.0, "share": 0.0, "hits": 1, "max_hit": damage, "skills": []
        })
    }

    /// A fight shaped as v0.58.0 saved it (no fields added since), `secs` long.
    fn fight(secs: f64, deaths: serde_json::Value) -> Analysis {
        serde_json::from_value(serde_json::json!({
            "view": {
                "active": false, "duration_s": secs, "total_damage": 3, "total_dps": 0.0,
                "target": "Boss", "target_id": BOSS, "target_type": null, "target_count": 1,
                "start_us": 0, "end_us": 0,
                "players": [player(CHANTER, 2), player(CLERIC, 1)],
                "healing": [player(CLERIC, 5), player(CLERIC_2, 4)],
                "deaths": deaths
            },
            "hits": [], "effects": [], "names": {}, "mob_types": {}
        }))
        .unwrap()
    }

    fn death(entity: u64, t_ms: Option<u32>, revived_after_s: Option<f64>) -> serde_json::Value {
        let mut d = serde_json::json!({
            "entity": entity, "name": "x", "at_s": 1.0, "killer": null, "killer_type": null, "skill": 1,
            "skill_name": null, "time_to_death_s": 1.0, "direct": 1, "over_time": 0, "healed": 0,
            "hits": [], "last_heal": null
        });
        if let Some(t) = t_ms {
            d["t_ms"] = t.into();
        }
        if let Some(r) = revived_after_s {
            d["revived_after_s"] = r.into();
        }
        d
    }

    fn span(effect: u32, source: u64, target: u64, start: u32, end: u32) -> TimelineEffect {
        TimelineEffect { start, end, before: false, open: false, target, source, skill: Some(effect / 10), effect, duration_ms: 0 }
    }

    /// Names every effect after its family, as the game data names a buff's builds alike.
    fn named(effect: u32) -> Option<String> {
        Some(format!("buff {}", effect_family(effect)))
    }

    fn no_name(_: u32) -> Option<String> {
        None
    }

    /// The cell of the row with `effect` in it.
    fn cell(u: &Uptime, effect: u32, player: u64) -> &BuffCell {
        let row = u.party.iter().find(|r| r.effects.contains(&effect)).expect("row");
        row.cells.iter().find(|c| c.player == player).expect("cell")
    }

    #[test]
    fn families_merge_builds_and_keep_other_effects_apart() {
        assert_eq!(effect_family(170901201), effect_family(170901401));
        assert_eq!(effect_family(181900401), effect_family(181900411));
        assert_ne!(effect_family(181200101), effect_family(181201901));
        // The last digit tells one skill's effects apart: it stays.
        assert_ne!(effect_family(187300021), effect_family(187300022));
        assert_eq!(effect_family(30010161), 30010161);
    }

    #[test]
    fn effects_of_one_family_named_apart_stay_apart() {
        let names = |e: u32| match e {
            187300011 => Some("Protection Circle".to_string()),
            187300021 => Some("Divine Barrier".to_string()),
            187300031 => Some("Noble Protective Shield".to_string()),
            170901201 | 170901401 => Some("Light of Regeneration".to_string()),
            _ => None,
        };
        let skills = |s: u32| match s {
            18730000..=18730003 => Some("Protection Circle".to_string()),
            18160011 | 18160021 => Some("Sprint Mantra".to_string()),
            _ => None,
        };
        let ids = [
            (187300001, None, NO_END_MS),
            (187300011, Some(18730001), 0),
            (187300021, Some(18730002), 0),
            (187300031, Some(18730003), 0),
            (170901201, Some(17090120), 0),
            (170901401, Some(17090140), 0),
            (181600111, Some(18160011), 0),
            (181600211, None, 0),
            (181600211, Some(18160021), 0),
            (181201901, None, 0),
            (181201911, None, 0),
        ];
        let g = groups(ids, names, skills);
        let pairs: Vec<(u32, u32)> = g.into_iter().filter(|(id, g)| id != g).collect();
        // The two builds of a buff named alike count as one, by their own names or their
        // skill's; the passive with no skill stays apart, and so do effects with no name.
        assert_eq!(pairs, [(170901401, 170901201), (181600211, 181600111)]);

        let mut a = fight(100.0, serde_json::json!([]));
        let mut passive = span(187300001, CHANTER, CHANTER, 0, 100_000);
        passive.skill = None;
        a.effects = vec![passive, span(187300021, CHANTER, CHANTER, 0, 30_000), span(187300021, CHANTER, CLERIC, 0, 30_000)];
        let u = uptime(&a, &[], names, skills);
        assert_eq!(u.party.len(), 1);
        assert_eq!(cell(&u, 187300021, CHANTER).fight_ms, 30_000);
    }

    #[test]
    fn one_buff_under_two_last_digits_is_one_when_it_lasts_as_long() {
        let names = |e: u32| match e / 10 {
            12780001 => Some("Fury".to_string()),
            11390007 => Some("Rage Burst".to_string()),
            15710007 => Some("Fire Mark".to_string()),
            _ => None,
        };
        let ids = [
            // Fury cast again came as ...012, from the same skill and as long (a renewed
            // span runs longer: the usual length counts).
            (127800011, Some(12780001), 20_000),
            (127800011, Some(12780001), 35_400),
            (127800011, Some(12780001), 20_000),
            (127800012, Some(12780001), 21_500),
            // Rage Burst's two parts: one skill, one name, 10 s and half a second.
            (113900071, Some(11390007), 10_000),
            (113900072, Some(11390007), 500),
            (113900072, Some(11390007), 1_350),
            // Fire Mark under its last digit from two other skills: two effects.
            (157100071, Some(15710007), 5_000),
            (157100072, Some(15060143), 5_000),
        ];
        let g = groups(ids, names, no_name);
        let pairs: Vec<(u32, u32)> = g.into_iter().filter(|(id, g)| id != g).collect();
        assert_eq!(pairs, [(127800012, 127800011)]);
        // With no length to go by (saved before lengths were, or endless), they stay apart.
        for length in [0, NO_END_MS] {
            let g = groups([(127800011, Some(12780001), length), (127800012, Some(12780001), length)], names, no_name);
            assert_eq!(g[&127800012], 127800012);
        }

        // Fury on one player as ...011 and later as ...012: one row, up 40 of the 200 s.
        let mut a = fight(200.0, serde_json::json!([]));
        let fury = |effect: u32, start: u32| TimelineEffect { skill: Some(12780001), duration_ms: 20_000, ..span(effect, CHANTER, CLERIC, start, start + 20_000) };
        a.effects = vec![fury(127800011, 128_000), fury(127800012, 172_000)];
        let u = uptime(&a, &[], names, no_name);
        assert_eq!(u.party.len(), 1);
        assert_eq!(u.party[0].effects, [127800011, 127800012]);
        assert_eq!(cell(&u, 127800012, CLERIC).fight_ms, 40_000);
        assert_eq!(u.groups.get(&127800012), Some(&127800011));
    }

    #[test]
    fn overlapping_casters_count_once_and_each_has_its_share() {
        let mut a = fight(100.0, serde_json::json!([]));
        a.effects = vec![
            // Light of Regeneration from two Clerics of different builds, on the Chanter.
            span(170901201, CLERIC, CHANTER, 0, 50_000),
            span(170901401, CLERIC_2, CHANTER, 30_000, 70_000),
            // The same ID twice from one Cleric, overlapping.
            span(171200401, CLERIC, CHANTER, 10_000, 20_000),
            span(171200401, CLERIC, CHANTER, 15_000, 25_000),
        ];
        let u = uptime(&a, &[], named, no_name);
        assert_eq!(u.end_ms, 100_000);
        let light = cell(&u, 170901201, CHANTER);
        assert_eq!((light.fight_ms, light.alive_ms, light.applied), (70_000, 70_000, 2));
        assert_eq!(light.by, [Share { source: CLERIC, ms: 50_000 }, Share { source: CLERIC_2, ms: 40_000 }]);
        let row = u.party.iter().find(|r| r.group == 170901201).unwrap();
        assert_eq!(row.effects, [170901201, 170901401]);
        assert_eq!(cell(&u, 171200401, CHANTER).fight_ms, 15_000);
        assert_eq!(u.groups.get(&170901401), Some(&170901201));
        assert_eq!(u.groups.get(&170901201), None);
    }

    #[test]
    fn open_endless_spans_run_to_the_end_and_early_ones_from_the_start() {
        let mut a = fight(60.0, serde_json::json!([]));
        // Up before the fight (clipped to 0 by the analysis) and still up at its end; a live
        // fight's open span runs past its last hit, to now.
        let mut aura = span(181900411, CHANTER, CLERIC, 0, 75_000);
        aura.before = true;
        aura.open = true;
        aura.duration_ms = u32::MAX;
        a.effects = vec![aura];
        let u = uptime(&a, &[], named, no_name);
        let c = cell(&u, 181900411, CLERIC);
        assert_eq!((c.fight_ms, c.alive_ms, c.applied), (60_000, 60_000, 1));
    }

    #[test]
    fn self_buffs_are_not_party_buffs_but_a_shared_one_counts_on_its_caster() {
        let mut a = fight(10.0, serde_json::json!([]));
        a.effects = vec![
            span(20111011, CHANTER, CHANTER, 0, 1000),
            span(181900401, CHANTER, CHANTER, 0, 10_000),
            span(181900411, CHANTER, CLERIC, 0, 5_000),
            // A boss's buff on itself, and a mob's debuff on a player: neither.
            span(500000011, BOSS, BOSS, 0, 10_000),
            span(500000021, BOSS, CLERIC, 0, 10_000),
        ];
        let u = uptime(&a, &[], named, no_name);
        assert_eq!(u.party.len(), 1);
        assert_eq!(cell(&u, 181900401, CHANTER).fight_ms, 10_000);
        assert_eq!(u.party[0].effect, 181900401);
        assert!(u.debuffs.is_empty());
    }

    #[test]
    fn alive_time_leaves_out_time_dead() {
        let deaths = serde_json::json!([
            death(CLERIC, Some(20_000), Some(10.0)),
            // Never brought back: dead to the end.
            death(CHANTER, Some(80_000), None),
        ]);
        let mut a = fight(100.0, deaths);
        a.effects = vec![
            span(181900411, CHANTER, CLERIC, 0, 20_000),
            span(181900411, CHANTER, CLERIC, 30_000, 80_000),
            span(170901201, CLERIC, CHANTER, 0, 80_000),
        ];
        let u = uptime(&a, &[], named, no_name);
        let alive: Vec<_> = u.players.iter().map(|p| (p.id, p.alive_ms, p.deaths, p.timed)).collect();
        assert_eq!(alive, [(CHANTER, 80_000, 1, true), (CLERIC, 90_000, 1, true), (CLERIC_2, 100_000, 0, true)]);
        let c = cell(&u, 181900411, CLERIC);
        assert_eq!((c.fight_ms, c.alive_ms), (70_000, 70_000));
        // Up 80 of the Chanter's 80 s alive: all of it, though 80% of the fight.
        let c = cell(&u, 170901201, CHANTER);
        assert_eq!((c.fight_ms, c.alive_ms), (80_000, 80_000));
    }

    #[test]
    fn a_buff_counted_while_dead_comes_off_alive_time() {
        let mut a = fight(100.0, serde_json::json!([death(CLERIC, Some(40_000), Some(20.0))]));
        a.effects = vec![span(181900411, CHANTER, CLERIC, 0, 100_000)];
        let u = uptime(&a, &[], named, no_name);
        let c = cell(&u, 181900411, CLERIC);
        assert_eq!((c.fight_ms, c.alive_ms), (100_000, 80_000));
        assert_eq!(c.by, [Share { source: CHANTER, ms: 80_000 }]);
    }

    #[test]
    fn back_without_a_revive_ends_the_time_dead() {
        let deaths = serde_json::json!([
            // No revive: back at the first effect of their own (a return to the start), not
            // at one the death set off.
            death(CLERIC, Some(10_000), None),
            // No revive: dead again before any sign, so back before that.
            death(CHANTER, Some(20_000), None),
            death(CHANTER, Some(50_000), None),
            // The revive found for the first death was the second's (60 s): it was back at
            // the effect it came back with.
            death(CLERIC_2, Some(30_000), Some(33.0)),
            death(CLERIC_2, Some(55_000), Some(8.0)),
        ]);
        let mut a = fight(100.0, deaths);
        a.effects = vec![
            span(180800381, CLERIC, CLERIC, 10_050, 12_000),
            span(10002, CLERIC, CLERIC, 23_000, 28_000),
            span(10003, CLERIC_2, CLERIC_2, 35_000, 38_000),
            span(10003, CLERIC_2, CLERIC_2, 63_000, 66_000),
            // Put on by someone else: no sign.
            span(181900411, CHANTER, CLERIC, 15_000, 16_000),
        ];
        let (dead, _) = dead_spans(&a, 100_000, &[]);
        assert_eq!(dead[&CLERIC], [(10_000, 23_000)]);
        assert_eq!(dead[&CHANTER], [(20_000, 100_000)]);
        assert_eq!(dead[&CLERIC_2], [(30_000, 35_000), (55_000, 63_000)]);
        let u = uptime(&a, &[], named, no_name);
        assert_eq!(u.players.iter().find(|p| p.id == CLERIC).unwrap().alive_ms, 87_000);
    }

    #[test]
    fn deaths_without_a_time_leave_alive_time_unknown() {
        // Saved before v0.37: no t_ms. Alive time is then the whole fight, and it says so.
        let a = fight(100.0, serde_json::json!([death(CLERIC, None, Some(5.0)), death(CHANTER, Some(10_000), Some(5.0))]));
        let u = uptime(&a, &[], named, no_name);
        let p = |id| u.players.iter().find(|p| p.id == id).unwrap().clone();
        assert_eq!((p(CLERIC).alive_ms, p(CLERIC).timed), (100_000, false));
        assert_eq!((p(CHANTER).alive_ms, p(CHANTER).timed), (95_000, true));
    }

    #[test]
    fn in_a_joined_run_deaths_stay_in_their_fight() {
        let first = fight(50.0, serde_json::json!([death(CLERIC, Some(40_000), None)]));
        let mut second = fight(50.0, serde_json::json!([death(CHANTER, Some(10_000), Some(2.0))]));
        second.effects = vec![span(181900411, CHANTER, CLERIC, 0, 50_000)];
        let (run, starts) = crate::join::join(vec![first, second]).unwrap();
        assert_eq!(starts, [0, 50_000]);
        let u = uptime(&run, &starts, named, no_name);
        let p = |id| u.players.iter().find(|p| p.id == id).unwrap().alive_ms;
        // Dead from 40 s to the end of the first fight, not through the second.
        assert_eq!(p(CLERIC), 90_000);
        // Died 10 s into the second fight: 60 s on the run's timeline, back 2 s later.
        let (dead, _) = dead_spans(&run, u.end_ms, &starts);
        assert_eq!(dead.get(&CHANTER), Some(&vec![(60_000, 62_000)]));
        assert_eq!(cell(&u, 181900411, CLERIC).fight_ms, 50_000);
    }

    #[test]
    fn debuffs_on_targets_with_each_casters_share() {
        let mut a = fight(100.0, serde_json::json!([]));
        a.effects = vec![
            span(157100071, CHANTER, BOSS, 0, 60_000),
            span(157100071, CLERIC, BOSS, 40_000, 90_000),
            span(157300071, CLERIC, BOSS, 0, 10_000),
        ];
        let u = uptime(&a, &[], named, no_name);
        let rows: Vec<_> = u.debuffs.iter().map(|r| (r.target, r.group, r.ms, r.applied)).collect();
        assert_eq!(rows, [(BOSS, 157100071, 90_000, 2), (BOSS, 157300071, 10_000, 1)]);
        assert_eq!(u.debuffs[0].by, [Share { source: CHANTER, ms: 60_000 }, Share { source: CLERIC, ms: 50_000 }]);
    }

    #[test]
    fn in_a_joined_run_a_targets_debuffs_are_a_share_of_its_fights() {
        let first = fight(100.0, serde_json::json!([]));
        let mut second = fight(50.0, serde_json::json!([]));
        second.hits = vec![TimelineHit { t: 1_000, player: CHANTER, target: BOSS, skill: 1, cast: 0, damage: 1, flags: 0, n: 1, parried: false }];
        second.effects = vec![span(157100071, CHANTER, BOSS, 10_000, 35_000)];
        let (run, starts) = crate::join::join(vec![first, second]).unwrap();
        let u = uptime(&run, &starts, named, no_name);
        assert_eq!(u.end_ms, 150_000);
        assert_eq!((u.debuffs[0].ms, u.debuffs[0].of_ms), (25_000, 50_000));
        // One fight: a share of it.
        let mut one = fight(100.0, serde_json::json!([]));
        one.effects = vec![span(157100071, CHANTER, BOSS, 10_000, 35_000)];
        let u = uptime(&one, &[0], named, no_name);
        assert_eq!(u.debuffs[0].of_ms, 100_000);
    }

    #[test]
    fn healers_who_dealt_no_damage_are_in_the_table() {
        let mut a = fight(10.0, serde_json::json!([]));
        a.effects = vec![span(181900411, CHANTER, CLERIC_2, 0, 5_000)];
        let u = uptime(&a, &[], named, no_name);
        assert_eq!(u.players.iter().map(|p| p.id).collect::<Vec<_>>(), [CHANTER, CLERIC, CLERIC_2]);
        assert_eq!(cell(&u, 181900411, CLERIC_2).fight_ms, 5_000);
    }

    #[test]
    fn spans_merge_and_clip() {
        assert_eq!(union_ms(&[(0, 10), (5, 20), (30, 40), (35, 200)], 100), 90);
        assert_eq!(union_ms(&[], 100), 0);
        assert_eq!(overlap(&merge([(0, 10), (20, 30)], 100), &merge([(5, 25)], 100)), 10);
    }
}
