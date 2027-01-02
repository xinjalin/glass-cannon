//! One analysis out of several fights (a dungeon run): the fights placed back to back on
//! one timeline, so time is time spent fighting, and every player's damage, healing and
//! damage taken added up.

use std::collections::BTreeMap;

use crate::holdup::HoldLog;
use crate::meter::{Analysis, DeathView, EncounterView, Outcomes, PlayerRow, SkillRow};

/// Joins fights (oldest first) into one analysis. Returns it with where each fight starts
/// on the joined timeline (ms), or `None` when there are none.
pub fn join(parts: Vec<Analysis>) -> Option<(Analysis, Vec<u32>)> {
    let first_view = parts.first()?.view.clone();
    let mut starts = Vec::with_capacity(parts.len());
    let mut offset: u32 = 0;
    let mut out = Analysis {
        view: first_view,
        hits: Vec::new(),
        effects: Vec::new(),
        names: BTreeMap::new(),
        mob_types: BTreeMap::new(),
        target_hp: Vec::new(),
        heals: Vec::new(),
        taken: Vec::new(),
        hold: Some(HoldLog::default()),
        presses: crate::intervals::Presses { kept: true, ..Default::default() },
    };
    let mut views = Vec::with_capacity(parts.len());
    for part in parts {
        starts.push(offset);
        let shift = |t: u32| t.saturating_add(offset);
        out.hits.extend(part.hits.into_iter().map(|mut h| {
            h.t = shift(h.t);
            h
        }));
        out.heals.extend(part.heals.into_iter().map(|mut h| {
            h.t = shift(h.t);
            h
        }));
        out.taken.extend(part.taken.into_iter().map(|mut h| {
            h.t = shift(h.t);
            h
        }));
        out.effects.extend(part.effects.into_iter().map(|mut e| {
            e.start = shift(e.start);
            e.end = shift(e.end);
            e
        }));
        out.target_hp.extend(part.target_hp.into_iter().map(|mut hp| {
            for s in &mut hp.samples {
                s.t = shift(s.t);
            }
            hp
        }));
        // How the targets held up, only when every fight kept it: one saved before would
        // read as nothing parried.
        out.hold = match (out.hold.take(), part.hold) {
            (Some(mut all), Some(this)) => {
                let this = this.shifted(offset);
                all.staggers.extend(this.staggers);
                all.resisted.extend(this.resisted);
                // A skill that crit on every hit in any of them is left out in all of them.
                all.sure_crits.extend(this.sure_crits);
                all.maybe_crits.extend(this.maybe_crits);
                Some(all)
            }
            _ => None,
        };
        // Presses only when every fight kept them: a run of some is no run's worth.
        out.presses.kept &= part.presses.kept;
        // A later fight's presses from before its start (the gap between pulls isn't on the
        // timeline) would land in the fight before it: only the first fight keeps those.
        let lead = -i32::try_from(crate::intervals::LEAD_MS).unwrap_or(i32::MAX);
        out.presses.casts.extend(part.presses.casts.into_iter().filter(|c| starts.len() == 1 || c.t >= lead).map(|mut c| {
            c.t = c.t.saturating_add(i32::try_from(offset).unwrap_or(i32::MAX));
            c
        }));
        out.presses.cooling.extend(part.presses.cooling.into_iter().map(|mut s| {
            s.start = shift(s.start);
            s.end = shift(s.end);
            s
        }));
        if !part.presses.known.is_empty() {
            out.presses.known = part.presses.known;
        }
        out.names.extend(part.names);
        out.mob_types.extend(part.mob_types);
        offset = offset.saturating_add((part.view.duration_s * 1000.0).round() as u32);
        views.push(part.view);
    }
    out.view = join_views(&views);
    Some((out, starts))
}

fn join_views(views: &[EncounterView]) -> EncounterView {
    let duration_s: f64 = views.iter().map(|v| v.duration_s).sum();
    let total_damage: u64 = views.iter().map(|v| v.total_damage).sum();
    let total_healing: u64 = views.iter().map(|v| v.total_healing).sum();
    let total_taken: u64 = views.iter().map(|v| v.total_taken).sum();
    // The run is named after its biggest fight (usually its last boss).
    let main = views.iter().max_by_key(|v| v.total_damage).expect("at least one fight");
    EncounterView {
        active: false,
        duration_s,
        total_damage,
        total_dps: total_damage as f64 / duration_s.max(1.0),
        target: main.target.clone(),
        target_id: main.target_id,
        target_type: main.target_type,
        target_boss: main.target_boss,
        target_count: views.iter().map(|v| v.target_count).sum(),
        start_us: views.iter().map(|v| v.start_us).min().unwrap_or(0),
        end_us: views.iter().map(|v| v.end_us).max().unwrap_or(0),
        players: join_rows(views.iter().map(|v| &v.players), duration_s, total_damage),
        map: main.map,
        instance_us: main.instance_us,
        healing: join_rows(views.iter().map(|v| &v.healing), duration_s, total_healing),
        taken: join_rows(views.iter().map(|v| &v.taken), duration_s, total_taken),
        total_healing,
        total_taken,
        end: views.last().and_then(|v| v.end),
        // Each fight's deaths, timed from the run's start.
        deaths: views
            .iter()
            .scan(0.0, |offset, v| {
                let at = *offset;
                *offset += v.duration_s;
                Some(v.deaths.iter().map(move |d| DeathView { at_s: d.at_s + at, t_ms: d.t_ms.map(|t| t + (at * 1000.0) as u32), ..d.clone() }))
            })
            .flatten()
            .collect(),
        berserk_us: None,
        berserk_corrected: false,
        target_hp: None,
        target_max_hp: None,
        boss_casts: Vec::new(),
        boss_now_s: None,
        boss_cast: None,
        boss_live: Vec::new(),
        boss_on_you_us: None,
        target_low_hp: None,
        map_event: main.map_event.clone(),
        boss_staggers: Vec::new(),
        boss_start_hp: None,
        boss_zero_us: None,
        boss_cut_us: None,
        boss_follows: Vec::new(),
        boss_down: None,
        boss_hp_pct: None,
    }
}

/// Each player's rows added up, highest first, with rates over `duration_s` and shares of
/// `total`.
fn join_rows<'a>(lists: impl Iterator<Item = &'a Vec<PlayerRow>>, duration_s: f64, total: u64) -> Vec<PlayerRow> {
    let mut rows: BTreeMap<u64, PlayerRow> = BTreeMap::new();
    let mut skills: BTreeMap<u64, BTreeMap<u32, SkillRow>> = BTreeMap::new();
    for row in lists.flatten() {
        let r = rows.entry(row.id).or_insert_with(|| PlayerRow {
            damage: 0,
            hits: 0,
            max_hit: 0,
            outcomes: Outcomes::default(),
            skills: Vec::new(),
            ..row.clone()
        });
        // A real name beats a bare "#ID" from a fight where the game hadn't named them.
        if r.name.starts_with('#') && !row.name.starts_with('#') {
            r.name.clone_from(&row.name);
        }
        r.is_self |= row.is_self;
        r.in_party = (r.in_party || row.in_party) && !r.is_self;
        r.class_code = r.class_code.or(row.class_code);
        r.combat_power = r.combat_power.or(row.combat_power);
        r.server = r.server.or(row.server);
        if r.class_name.is_none() {
            r.class_name.clone_from(&row.class_name);
        }
        r.damage += row.damage;
        r.hits += row.hits;
        r.max_hit = r.max_hit.max(row.max_hit);
        add_outcomes(&mut r.outcomes, &row.outcomes);
        let theirs = skills.entry(row.id).or_default();
        for s in &row.skills {
            let k = theirs.entry(s.skill).or_insert_with(|| SkillRow {
                damage: 0,
                hits: 0,
                max: 0,
                min: 0,
                outcomes: Outcomes::default(),
                ..s.clone()
            });
            k.damage += s.damage;
            k.hits += s.hits;
            k.max = k.max.max(s.max);
            k.min = match (k.min, s.min) {
                (0, m) | (m, 0) => m,
                (a, b) => a.min(b),
            };
            add_outcomes(&mut k.outcomes, &s.outcomes);
        }
    }
    let mut out: Vec<PlayerRow> = rows
        .into_iter()
        .map(|(id, mut r)| {
            r.dps = r.damage as f64 / duration_s.max(1.0);
            r.share = if total > 0 { r.damage as f64 / total as f64 } else { 0.0 };
            let mut list: Vec<SkillRow> = skills.remove(&id).unwrap_or_default().into_values().collect();
            for s in &mut list {
                s.share = if r.damage > 0 { s.damage as f64 / r.damage as f64 } else { 0.0 };
            }
            list.sort_by(|a, b| b.damage.cmp(&a.damage));
            r.skills = list;
            r
        })
        .collect();
    out.sort_by(|a, b| b.damage.cmp(&a.damage));
    out
}

/// Every count, misses too: a run's accuracy is its fights' hits against their misses.
fn add_outcomes(a: &mut Outcomes, b: &Outcomes) {
    a.merge(b);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meter::TimelineHit;

    fn row(id: u64, name: &str, damage: u64, skill: u32) -> PlayerRow {
        PlayerRow {
            id,
            name: name.into(),
            is_self: id == 1,
            in_party: false,
            class_code: Some(18),
            class_name: None,
            damage,
            dps: 0.0,
            share: 0.0,
            hits: 2,
            max_hit: damage / 2,
            outcomes: Outcomes { crits: 1, ..Outcomes::default() },
            combat_power: None,
            server: None,
            skills: vec![SkillRow {
                skill,
                name: None,
                icon_key: None,
                source_type: None,
                damage,
                hits: 2,
                max: damage / 2,
                min: damage / 4,
                share: 1.0,
                outcomes: Outcomes::default(),
            }],
        }
    }

    fn fight(secs: f64, rows: Vec<PlayerRow>, hit_t: u32) -> Analysis {
        let total = rows.iter().map(|r| r.damage).sum();
        Analysis {
            view: EncounterView {
                active: false,
                duration_s: secs,
                total_damage: total,
                total_dps: 0.0,
                target: Some("Mob".into()),
                target_id: Some(9),
                target_type: None,
                target_boss: false,
                target_count: 1,
                start_us: 0,
                end_us: 0,
                players: rows,
                map: None,
                instance_us: None,
                healing: Vec::new(),
                taken: Vec::new(),
                total_healing: 0,
                total_taken: 0,
                end: None,
                deaths: Vec::new(),
                berserk_us: None,
                berserk_corrected: false,
                target_hp: None,
                target_max_hp: None,
                boss_casts: Vec::new(),
                boss_now_s: None,
                boss_cast: None,
                boss_live: Vec::new(),
                boss_on_you_us: None,
                target_low_hp: None,
                map_event: None,
                boss_staggers: Vec::new(),
                boss_start_hp: None,
                boss_zero_us: None,
                boss_cut_us: None,
                boss_follows: Vec::new(),
                boss_down: None,
                boss_hp_pct: None,
            },
            hits: vec![TimelineHit { t: hit_t, player: 1, target: 9, skill: 1, cast: 0, damage: 1, flags: 0, n: 1, parried: false }],
            effects: Vec::new(),
            names: BTreeMap::new(),
            mob_types: BTreeMap::new(),
            target_hp: Vec::new(),
            heals: Vec::new(),
            taken: Vec::new(),
            hold: Some(HoldLog::default()),
            presses: Default::default(),
        }
    }

    #[test]
    fn fights_go_back_to_back_and_add_up() {
        let a = fight(10.0, vec![row(1, "#1", 100, 5), row(2, "Bob", 300, 7)], 4000);
        let b = fight(20.0, vec![row(1, "Me", 500, 5)], 1000);
        let (j, starts) = join(vec![a, b]).unwrap();
        assert_eq!(starts, vec![0, 10_000]);
        // The second fight's hit moves along by the first fight's length.
        assert_eq!(j.hits.iter().map(|h| h.t).collect::<Vec<_>>(), vec![4000, 11_000]);
        assert_eq!((j.view.duration_s, j.view.total_damage), (30.0, 900));
        let me = &j.view.players[0];
        assert_eq!((me.id, me.name.as_str(), me.damage, me.hits, me.outcomes.crits), (1, "Me", 600, 4, 2));
        assert_eq!(me.dps, 20.0);
        assert!((me.share - 600.0 / 900.0).abs() < 1e-9);
        assert_eq!((me.skills.len(), me.skills[0].damage, me.skills[0].min), (1, 600, 25));
        assert_eq!(j.view.players[1].name, "Bob");
        assert!(join(Vec::new()).is_none());
    }

    #[test]
    fn whoever_was_in_your_party_in_one_fight_is_in_the_runs() {
        let mate = |in_party| PlayerRow { in_party, ..row(2, "Tovrik", 300, 7) };
        let stranger = row(3, "Ysolde", 200, 7);
        // (Yours, from a fight where the game hadn't said who you are yet, isn't a member's.)
        let early = PlayerRow { is_self: false, in_party: true, ..row(1, "#1", 100, 5) };
        let (j, _) = join(vec![fight(10.0, vec![early, mate(false), stranger], 0), fight(10.0, vec![row(1, "Mirelle", 100, 5), mate(true)], 0)]).unwrap();
        let said = |id: u64| j.view.players.iter().find(|p| p.id == id).map(|p| (p.is_self, p.in_party)).unwrap();
        assert_eq!([1, 2, 3].map(said), [(true, false), (false, true), (false, false)]);
    }

    #[test]
    fn a_runs_accuracy_is_its_fights_hits_against_their_misses() {
        // Before, the misses were left out of a run: its accuracy read 100%.
        let missed = |missed: u64, cc_resisted: u64| Outcomes { crits: 1, missed, cc_resisted, ..Outcomes::default() };
        let mut a = row(1, "Testchanter", 100, 5);
        (a.outcomes, a.skills[0].outcomes) = (missed(3, 1), missed(3, 1));
        let mut b = row(1, "Testchanter", 500, 5);
        (b.outcomes, b.skills[0].outcomes) = (missed(2, 0), missed(2, 0));
        let (j, _) = join(vec![fight(10.0, vec![a], 0), fight(20.0, vec![b], 0)]).unwrap();
        let me = &j.view.players[0];
        assert_eq!((me.hits, me.outcomes.missed, me.outcomes.cc_resisted), (4, 5, 1));
        assert_eq!((me.skills[0].hits, me.skills[0].outcomes.missed, me.skills[0].outcomes.cc_resisted), (4, 5, 1));
        let accuracy = |hits: u64, o: &Outcomes| hits as f64 / (hits + o.missed) as f64;
        assert!((accuracy(me.hits, &me.outcomes) - 4.0 / 9.0).abs() < 1e-12);
    }

    #[test]
    fn a_run_moves_staggers_along_and_keeps_them_only_if_every_fight_did() {
        use crate::holdup::{CritSkill, ResistedCc, StaggerSpan};
        let mut a = fight(10.0, vec![row(1, "Me", 100, 5)], 4000);
        let mut b = fight(20.0, vec![row(1, "Me", 500, 5)], 1000);
        let stagger = StaggerSpan { target: 9, start: 2000, end: 7000 };
        let resisted = ResistedCc { player: 1, target: 9, skill: 5, n: 2 };
        let sure = CritSkill { player: 1, skill: 7, n: 30 };
        a.hold = Some(HoldLog { staggers: vec![stagger], resisted: vec![resisted], ..Default::default() });
        b.hold = Some(HoldLog { staggers: vec![stagger], resisted: vec![resisted], sure_crits: vec![sure], ..Default::default() });
        let (j, _) = join(vec![a.clone(), b.clone()]).unwrap();
        let hold = j.hold.unwrap();
        assert_eq!(hold.staggers.iter().map(|s| (s.start, s.end)).collect::<Vec<_>>(), [(2000, 7000), (12_000, 17_000)]);
        assert_eq!(hold.resisted.len(), 2);
        assert_eq!(hold.sure_crits, [sure]);
        // A fight saved before they were kept: the run has none.
        b.hold = None;
        assert_eq!(join(vec![a, b]).unwrap().0.hold, None);
    }

    #[test]
    fn presses_go_back_to_back_when_every_fight_kept_them() {
        use crate::intervals::{CastKind, CastMark, CoolSpan, Presses};
        let kept = |t: i32| Presses {
            kept: true,
            casts: vec![CastMark { t, player: 1, skill: 18_290_130, cooldown_ms: 22_000, charges: None, kind: CastKind::Button }],
            cooling: vec![CoolSpan { button: 18_290_000, start: 0, end: 5_000 }],
            known: vec![18_290_000],
        };
        let (mut a, mut b) = (fight(10.0, vec![row(1, "Me", 100, 5)], 0), fight(20.0, vec![row(1, "Me", 100, 5)], 0));
        a.presses = kept(-50);
        b.presses = kept(2_000);
        // Each pressed something 30 s before its start too: the first fight keeps that.
        for p in [&mut a.presses, &mut b.presses] {
            p.casts.insert(0, CastMark { t: -30_000, ..p.casts[0] });
        }
        let (j, _) = join(vec![a.clone(), b]).unwrap();
        assert!(j.presses.kept);
        assert_eq!(j.presses.casts.iter().map(|c| c.t).collect::<Vec<_>>(), [-30_000, -50, 12_000]);
        assert_eq!(j.presses.cooling.iter().map(|s| (s.start, s.end)).collect::<Vec<_>>(), [(0, 5_000), (10_000, 15_000)]);
        // One saved before presses were kept: the run has none to show.
        let (j, _) = join(vec![a, fight(5.0, vec![row(1, "Me", 100, 5)], 0)]).unwrap();
        assert!(!j.presses.kept);
    }
}
