//! `packet-lab holdup`: how each boss held up against each player in a recording's fights,
//! as the analysis window's [boss] tab shows it (see `meter_core::holdup`), with what the
//! staggers looked like, to check the read-out against a recording.

use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use anyhow::Result;

use meter_core::holdup::{self, HoldUp, Rate};
use meter_core::meter::{Analysis, Scope, TimelineHit};

pub fn run(path: &Path, scope: Scope) -> Result<()> {
    let (_, m) = super::load_messages(path, super::SideArg::In)?;
    let bosses: HashSet<u32> = super::boss_types().into_iter().collect();
    let mut meter = super::new_meter(15, scope);
    let mut seen = 0;
    let mut total = Total::default();
    for msg in &m.messages {
        meter.tick(msg.ts_us);
        if meter.encounters_completed() > seen {
            seen = meter.encounters_completed();
            if let Some(a) = meter.analysis(msg.ts_us) {
                report(seen, &a, &bosses, &mut total);
            }
        }
        meter.feed(msg.ts_us, msg.opcode, &msg.payload);
    }
    let end = m.messages.last().map_or(0, |msg| msg.ts_us);
    if let Some(a) = meter.analysis(end).filter(|a| a.view.active) {
        report(seen + 1, &a, &bosses, &mut total);
    }
    println!(
        "\nall bosses: parried {} | crit outside staggers: back {}, front/side {} | while staggered {} | cc resisted {}",
        rate(&Rate::new(total.parried.0, total.parried.1)),
        rate(&Rate::new(total.back.0, total.back.1)),
        rate(&Rate::new(total.front.0, total.front.1)),
        rate(&Rate::new(total.staggered.0, total.staggered.1)),
        total.resisted
    );
    println!(
        "staggers: {} ({} cut at {:.1} s, as their end was missed or came after)",
        total.staggers,
        total.capped,
        holdup::STAGGER_MAX_US as f64 / 1e6,
    );
    println!(
        "direct hits on a stagger's first ms (not counted in it) {}, on its last ms (not counted) {}; parried inside staggers {} of the front/side hits there",
        rate(&Rate::new(total.edge_start.0, total.edge_start.1)),
        rate(&Rate::new(total.edge_end.0, total.edge_end.1)),
        rate(&Rate::new(total.parried_inside.0, total.parried_inside.1)),
    );
    if !total.lengths.is_empty() {
        let l: Vec<String> = total.lengths.iter().map(|(ms, n)| format!("{:.1} s ×{n}", f64::from(*ms) / 1000.0)).collect();
        println!("stagger lengths (to 0.1 s): {}", l.join(", "));
    }
    Ok(())
}

#[derive(Default)]
struct Total {
    parried: (u64, u64),
    back: (u64, u64),
    front: (u64, u64),
    staggered: (u64, u64),
    resisted: u64,
    staggers: usize,
    capped: usize,
    /// Crits of the direct hits on a stagger's first and last millisecond.
    edge_start: (u64, u64),
    edge_end: (u64, u64),
    /// Parried of the direct front/side hits inside staggers.
    parried_inside: (u64, u64),
    lengths: BTreeMap<u32, usize>,
}

fn report(n: u32, a: &Analysis, bosses: &HashSet<u32>, total: &mut Total) {
    let is_boss = |t: u64| a.mob_types.get(&t).is_some_and(|ty| bosses.contains(ty));
    let Some(HoldUp { rows, sure_crits, maybe_crits }) = holdup::hold_up(a, is_boss) else { return };
    if rows.is_empty() {
        return;
    }
    let name = |id: &u64| a.names.get(id).cloned().unwrap_or_else(|| format!("#{id}"));
    println!("── fight {n}: {} · {:.0} s ──", a.view.target.as_deref().unwrap_or("?"), a.view.duration_s);
    for r in &rows {
        println!(
            "  {:<16} on {:<20} parried {:<26} crit back {:<24} front/side {:<24} staggered {:<24} cc resisted {}",
            name(&r.player),
            name(&r.target),
            rate(&r.parried),
            rate(&r.crit_back),
            rate(&r.crit_front),
            rate(&r.crit_staggered),
            r.cc_resisted
        );
        for (sum, x) in [
            (&mut total.parried, &r.parried),
            (&mut total.back, &r.crit_back),
            (&mut total.front, &r.crit_front),
            (&mut total.staggered, &r.crit_staggered),
        ] {
            sum.0 += x.k;
            sum.1 += x.n;
        }
        total.resisted += r.cc_resisted;
    }
    if !sure_crits.is_empty() {
        println!("  left out of crits (crit on every hit): {sure_crits:?}");
    }
    if !maybe_crits.is_empty() {
        println!("  left in, crit on every hit but too few to tell: {maybe_crits:?}");
    }
    let Some(log) = &a.hold else { return };
    let max_ms = (holdup::STAGGER_MAX_US / 1000) as u32;
    for s in log.staggers.iter().filter(|s| is_boss(s.target)) {
        total.staggers += 1;
        total.capped += usize::from(s.end - s.start >= max_ms);
        *total.lengths.entry((s.end - s.start) / 100 * 100).or_default() += 1;
        let direct = |h: &&TimelineHit| h.target == s.target && h.flags & (TimelineHit::DOT | TimelineHit::REFLECTED) == 0;
        for h in a.hits.iter().filter(direct) {
            let crit = u64::from(h.flags & TimelineHit::CRIT != 0);
            let edge = if h.t == s.start {
                &mut total.edge_start
            } else if h.t == s.end {
                &mut total.edge_end
            } else if h.t > s.start && h.t < s.end && h.flags & TimelineHit::BACK == 0 {
                total.parried_inside.0 += u64::from(h.parried);
                total.parried_inside.1 += 1;
                continue;
            } else {
                continue;
            };
            edge.0 += crit;
            edge.1 += 1;
        }
    }
}

fn rate(r: &Rate) -> String {
    if r.n == 0 {
        return "–".into();
    }
    format!("{}/{} {:.1}% [{:.1}-{:.1}]", r.k, r.n, r.k as f64 * 100.0 / r.n as f64, r.low * 100.0, r.high * 100.0)
}
