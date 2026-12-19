//! Skill intervals in the app: each player's buttons over a fight (the meter keeps the
//! presses, see `meter_core::intervals`), and the game data's say on the buttons you never
//! pressed.

use meter_core::intervals::{report, IntervalReport};
use meter_core::meter::Analysis;

use crate::gamedata::GameData;

/// The game data's cooldown for a button (ms): an active skill's or a stigma's. A passive
/// has none to wait for.
pub fn data_cooldown(data: &GameData, button: u32) -> Option<u32> {
    let d = data.skill_details(button)?;
    if d["type"] == "Passive" {
        return None;
    }
    d["cooldown_s"].as_f64().filter(|s| *s > 0.0).map(|s| (s * 1000.0).round() as u32)
}

/// Keeps the rows of buttons never pressed that have a cooldown (`cooldown` says which),
/// with it: a passive, or a filler with none, isn't a button you forgot.
pub fn fill_unpressed(r: &mut IntervalReport, cooldown: impl Fn(u32) -> Option<u32>) {
    r.rows.retain_mut(|row| {
        if !row.unpressed {
            return true;
        }
        row.cooldown_ms = cooldown(row.button);
        row.cooldown_ms.is_some()
    });
}

/// Every shown player's buttons over the whole fight: yours in full, the others' presses
/// and gaps (their cooldowns can't be followed). None for a fight saved before presses were
/// kept.
pub fn fight_reports(a: &Analysis, cooldown: impl Fn(u32) -> Option<u32>) -> Vec<IntervalReport> {
    if !a.presses.kept {
        return Vec::new();
    }
    let end = (a.view.duration_s * 1000.0).round().max(0.0) as u32;
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for p in a.view.players.iter().chain(&a.view.healing) {
        if !seen.insert(p.id) {
            continue;
        }
        let mut r = report(&a.presses, p.id, p.is_self, 0, end);
        if p.is_self {
            fill_unpressed(&mut r, &cooldown);
        } else if r.rows.is_empty() {
            continue;
        }
        out.push(r);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::intervals::{CastKind, CastMark, CoolSpan, Presses};

    fn fight(presses: Presses) -> Analysis {
        let json = r#"{"view":{"active":false,"duration_s":20.0,"total_damage":0,"total_dps":0,"target":null,"target_id":null,"target_type":null,"target_count":1,"start_us":0,"end_us":0,
            "players":[{"id":1,"name":"Testchanter","is_self":true,"class_code":18,"class_name":null,"damage":0,"dps":0,"share":1,"hits":0,"max_hit":0,"skills":[]},
                       {"id":2,"name":"Testtemplar","is_self":false,"class_code":12,"class_name":null,"damage":0,"dps":0,"share":0,"hits":0,"max_hit":0,"skills":[]},
                       {"id":3,"name":"Testranger","is_self":false,"class_code":14,"class_name":null,"damage":0,"dps":0,"share":0,"hits":0,"max_hit":0,"skills":[]}]},
            "hits":[],"effects":[],"names":{},"mob_types":{}}"#;
        let mut a: Analysis = serde_json::from_str(json).unwrap();
        a.presses = presses;
        a
    }

    fn press(t: i32, player: u64, skill: u32, cooldown_ms: u32) -> CastMark {
        CastMark { t, player, skill, cooldown_ms, charges: None, kind: CastKind::Button }
    }

    #[test]
    fn a_fight_saved_before_presses_were_kept_has_none() {
        // As v0.58.0 saved it: no "presses" at all.
        let a = fight(Presses::default());
        assert!(fight_reports(&a, |_| None).is_empty());
    }

    #[test]
    fn yours_in_full_others_presses_and_gaps() {
        let presses = Presses {
            kept: true,
            casts: vec![press(0, 1, 18_290_130, 22_000), press(10_000, 1, 18_290_130, 22_000), press(1_000, 2, 12_240_000, 0), press(9_000, 2, 12_240_000, 0)],
            cooling: vec![CoolSpan { button: 18_290_000, start: 0, end: 8_000 }],
            // Spinning Strike (pressed), Guardian Blessing (a stigma, never pressed) and a
            // passive.
            known: vec![18_290_000, 18_420_000, 18_730_000],
        };
        let reports = fight_reports(&fight(presses), |b| (b != 18_730_000).then_some(300_000));
        // Ranger pressed nothing: no row of theirs.
        assert_eq!(reports.iter().map(|r| (r.player, r.own)).collect::<Vec<_>>(), [(1, true), (2, false)]);
        let mine = &reports[0];
        assert_eq!(mine.rows.iter().map(|r| (r.button, r.casts, r.unpressed)).collect::<Vec<_>>(), [(18_290_000, 2, false), (18_420_000, 0, true)]);
        assert_eq!((mine.rows[0].ready_ms, mine.rows[1].cooldown_ms, mine.rows[1].ready_ms), (Some(12_000), Some(300_000), Some(20_000)));
        let theirs = &reports[1];
        assert_eq!((theirs.rows[0].casts, theirs.rows[0].avg_gap_ms, theirs.rows[0].ready_ms), (2, Some(8_000), None));
    }

    #[test]
    fn a_buff_pressed_before_the_pull_keeps_the_games_cooldown() {
        // Guardian Blessing pressed 2 s before the first hit, the game's cooldown 105.6 s,
        // cooling all 20 s of the fight: not "never", nor the skill data's 300 s.
        let presses = Presses {
            kept: true,
            casts: vec![press(-2_000, 1, 18_420_030, 105_600), press(0, 1, 18_290_130, 22_000)],
            cooling: vec![CoolSpan { button: 18_420_000, start: 0, end: 20_000 }, CoolSpan { button: 18_290_000, start: 0, end: 20_000 }],
            known: vec![18_290_000, 18_420_000],
        };
        let reports = fight_reports(&fight(presses), |_| Some(300_000));
        let rows: Vec<_> = reports[0].rows.iter().map(|r| (r.button, r.casts, r.unpressed, r.pressed_before, r.cooldown_ms, r.ready_ms)).collect();
        assert_eq!(rows, [(18_290_000, 1, false, false, Some(22_000), Some(0)), (18_420_000, 0, false, true, Some(105_600), Some(0))]);
    }
}
