//! `packet-lab party-uses`: how the party cooldowns count the skills whose effect says a party
//! member has used them (`0x920e`, see `meter_core::cooldowns::cast_behind`): with their cast
//! seen beside it, or without (they were out of view), and whether any is counted twice. The
//! meter itself is asked just before and after each. Numbers and skill IDs only, no names.

use std::collections::BTreeMap;
use std::path::PathBuf;

use anyhow::Result;

use meter_core::cast::{parse_cast, OPCODE_CAST};
use meter_core::cooldowns::{base, cast_behind, parse_party_effect, CasterCooldown, OPCODE_PARTY_EFFECT};
use meter_core::intervals::{press_kind, CastKind};
use meter_core::meter::Meter;
use meter_core::recorder::Side;
use meter_core::session;

/// How near a cast is to its effect, at most.
const NEAR_US: u64 = 2_000_000;

#[derive(Debug, Default)]
struct Counts {
    /// Effects with the member's cast beside them: the cooldown was running from the cast, or
    /// (the effect first by a moment) started and then was the cast's.
    seen: u32,
    /// Of those, any that started the cooldown again after its cast had: a use counted twice.
    twice: u32,
    /// No cast beside them: a use added.
    added: u32,
    /// Of the added, how many had never been seen cast (timed by the game's data).
    unknown_length: u32,
    /// Of the added, those while it was still cooling by the last use: it had been reset, or
    /// it wasn't a use.
    still_cooling: u32,
    /// No cast, and nothing started: another effect of the same use, or not your party.
    nothing: u32,
    /// An added use followed by a use sooner than the cooldown the next cast had (by over a
    /// tenth): one of the two wasn't one, or the cooldown was reset.
    too_soon: u32,
}

/// A use, added or seen cast: when, and a cast's cooldown (0: added, or it said none, as
/// everyone's but yours since the evening of 2026-12-30).
type Uses = BTreeMap<(u64, u32), Vec<(u64, u32)>>;

pub fn run(paths: &[PathBuf]) -> Result<()> {
    let mut by_skill: BTreeMap<u32, Counts> = BTreeMap::new();
    for (n, path) in paths.iter().enumerate() {
        let mut total = Counts::default();
        for flow in super::game_flows(path)? {
            for (skill, c) in flow_counts(&session::read_messages(&flow, Side::In)?.messages) {
                add(&mut total, &c);
                add(by_skill.entry(skill).or_default(), &c);
            }
        }
        println!("recording {}: {}", n + 1, line(&total));
    }
    println!("\nby skill, all recordings");
    for (skill, c) in &by_skill {
        println!("{skill}: {}", line(c));
    }
    Ok(())
}

fn line(c: &Counts) -> String {
    format!(
        "{} with their cast seen ({} counted twice), {} added with none ({} never seen cast before; {} still cooling; {} with the next use too soon after), {} with none and not counted",
        c.seen, c.twice, c.added, c.unknown_length, c.still_cooling, c.too_soon, c.nothing
    )
}

fn add(a: &mut Counts, b: &Counts) {
    a.seen += b.seen;
    a.twice += b.twice;
    a.added += b.added;
    a.unknown_length += b.unknown_length;
    a.still_cooling += b.still_cooling;
    a.nothing += b.nothing;
    a.too_soon += b.too_soon;
}

fn flow_counts(messages: &[session::TimedMessage]) -> BTreeMap<u32, Counts> {
    let mut casts: Uses = BTreeMap::new();
    for m in messages.iter().filter(|m| m.opcode == OPCODE_CAST) {
        if let Some(c) = parse_cast(&m.payload).filter(|c| c.cooldown_ms >= meter_core::cooldowns::PARTY_SHORTEST_MS || press_kind(c.skill, false, false) == Some(CastKind::Button)) {
            casts.entry((c.caster, base(c.skill))).or_default().push((m.ts_us, c.cooldown_ms));
        }
    }
    let mut out: BTreeMap<u32, Counts> = BTreeMap::new();
    let mut added: Uses = BTreeMap::new();
    let mut meter = Meter::default();
    for m in messages {
        let told = (m.opcode == OPCODE_PARTY_EFFECT).then(|| parse_party_effect(&m.payload)).flatten();
        let Some((who, skill)) = told.and_then(|(who, e)| Some((who, base(cast_behind(e)?)))).filter(|(who, _)| meter.self_entity() != Some(*who)) else {
            meter.feed(m.ts_us, m.opcode, &m.payload);
            continue;
        };
        let state = |meter: &Meter| -> Option<CasterCooldown> { meter.party_cooldowns(m.ts_us).into_iter().find(|p| p.entity == who)?.skills.into_iter().find(|c| base(c.skill) == skill) };
        let before = state(&meter);
        meter.feed(m.ts_us, m.opcode, &m.payload);
        let after = state(&meter);
        let started = after.is_some() && after != before;
        let near = casts.get(&(who, skill)).into_iter().flatten().find(|(at, _)| at.abs_diff(m.ts_us) <= NEAR_US);
        let c = out.entry(skill).or_default();
        match near {
            Some((at, _)) => {
                c.seen += 1;
                c.twice += u32::from(started && *at <= m.ts_us);
            }
            None if started => {
                c.added += 1;
                c.still_cooling += u32::from(before.as_ref().is_some_and(|b| b.remaining_ms > 0));
                c.unknown_length += u32::from(after.is_some_and(|a| a.since_ms.is_some()));
                added.entry((who, skill)).or_default().push((m.ts_us, 0));
            }
            None => c.nothing += 1,
        }
    }
    for ((who, skill), uses) in &added {
        let seen = casts.get(&(*who, *skill)).map(Vec::as_slice).unwrap_or_default();
        for (at, _) in uses {
            let Some((next, ms)) = seen.iter().find(|(t, _)| t > at) else { continue };
            if (next - at) / 1000 < u64::from(*ms) * 9 / 10 {
                out.entry(*skill).or_default().too_soon += 1;
            }
        }
    }
    out
}
