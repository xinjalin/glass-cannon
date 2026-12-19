//! Buffs and debuffs ("effects"): opcodes 0x382a (applied), 0x382b (still active) and
//! 0x382c (removed), and the spans they make; and the effects already on you as you appear
//! (in `0x3633`: see [`parse_spawn_effects`]).
//!
//! One effect entry:
//!
//! ```text
//! u8 kind (0x13 with a skill, 0x11 without), varint instance, u32 effect,
//! u64 duration_ms, u64 ends_ms, varint source, u8,
//! [kind 0x13: u32 skill], …
//! ```
//!
//! `ends_ms` is when the effect ends by the server's clock (ms since 1970): in an apply it
//! is the server's time plus the duration (the two differ by the same amount, to a tenth of
//! a second, through a whole recording).
//!
//! - `0x382a`: varint target, varint count (always 1 so far), entry.
//! - `0x382b`: varint target, entry. Sent about once a second for long-running effects.
//! - `0x382c`: varint target, varint count, then per effect either `00, varint instance,
//!   u8 reason` or `07, varint instance, u8 reason, varint remover, u32 skill, u32`. The
//!   reason says why it went (see [`REASON_BY_SKILL`]); a `07` entry is one taken off by
//!   a skill, and names who cast it and which (see [`parse_removals`]).
//!
//! `instance` identifies one application of an effect on one target; the remove message
//! and heal-over-time ticks (`0x3805`) refer to it. Cast again while it's still on, an
//! effect is often topped up rather than applied anew: a still-active message for the same
//! instance, with a later end. Its duration can't be gone by: it is counted either from
//! when the effect was first applied (the raid capture of 2026-11-13: a 30 s buff of yours
//! recast 13.6 s in came back as 43,600 ms) or from the message itself (a Ranger's 15 s
//! buff recast 9.65 s in came back as 15,000 ms, and was removed 15.0 s after that), and
//! one effect is told both ways (43,600 ms, then 30,000 ms with the same end). Its end is
//! always right: the effect ends later by as much as its end moved. Over our recordings
//! that is right about when 7,307 refreshed effects were removed (within 0.6 s); reading
//! the duration one way or the other is right about 42 more, debuffs in stacks that went
//! together. `effect` is a 9-digit ID that starts
//! with the skill's family (Recuperation 1812·00101, Earth's Promise 1878·00011). Worked out
//! from our live dummy tests: Recuperation's three 8 s applications each ended 8.1 s later
//! with a remove for the same instance, and Earth's Promise's 5 s debuffs 5.0 s later.

use std::collections::{HashMap, VecDeque};

use serde::Serialize;

use crate::protocol::read_varint;

pub const OPCODE_BUFF_APPLY: u16 = 0x382a;
pub const OPCODE_BUFF_ACTIVE: u16 = 0x382b;
pub const OPCODE_BUFF_REMOVE: u16 = 0x382c;

/// Entry kinds.
const KIND_WITH_SKILL: u8 = 0x13;
const REMOVE_SHORT: u8 = 0x00;
const REMOVE_LONG: u8 = 0x07;
/// Closed spans older than this (relative to the newest) are dropped.
const KEEP_CLOSED_US: u64 = 30 * 60 * 1_000_000;

/// Why an effect was removed (`0x382c`'s reason byte), as far as our recordings tell, by
/// when each went against its end. It ran out: all 3,452 with a set end in the Season 2
/// party recording went within 0.4 s of it.
pub const REASON_EXPIRED: u8 = 1;
/// Taken off by a skill: always a `07` entry, with who cast it and which (1,158 of 1,158 in
/// that recording, and every one in the other 50 game flows). A cleanse is one of these,
/// as are a Chanter's stacks used up and a Defiance breaking its caster's own stun.
pub const REASON_BY_SKILL: u8 = 11;
/// Replaced by a new application of the same effect (1,209 of 1,238 and 1,787 of 1,806
/// were applied again to the same target within 150 ms, in two October recordings).
/// Reasons 5, 7, 15 and 19 are seen too; what they mean isn't known.
pub const REASON_REAPPLIED: u8 = 16;
/// The skill removals kept (see [`EffectTracker::skill_removals_since`]): enough for the
/// few seconds between two polls, even with a Chanter's stacks used up in between.
const KEEP_SKILL_REMOVALS: usize = 256;

/// One effect, as the apply and still-active messages describe it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Effect {
    pub instance: u64,
    /// Which effect (9 digits; the first four are the skill family).
    pub effect: u32,
    /// The skill behind it, when the entry carries one.
    pub skill: Option<u32>,
    /// Who applied it.
    pub source: u64,
    pub duration_ms: u32,
    /// When it ends by the server's clock, in milliseconds since the Unix epoch.
    pub time_ms: u64,
}

fn u32_at(p: &[u8], i: &mut usize) -> Option<u32> {
    let v = u32::from_le_bytes(p.get(*i..*i + 4)?.try_into().ok()?);
    *i += 4;
    Some(v)
}

fn entry(p: &[u8], i: &mut usize) -> Option<Effect> {
    let kind = *p.get(*i)?;
    *i += 1;
    let instance = read_varint(p, i)?;
    let effect = u32_at(p, i)?;
    // A u64; durations so far fit in the low half.
    let duration_ms = u32_at(p, i)?;
    *i += 4;
    let time_ms = u64::from_le_bytes(p.get(*i..*i + 8)?.try_into().ok()?);
    *i += 8;
    let source = read_varint(p, i)?;
    *i += 1;
    let skill = if kind == KIND_WITH_SKILL { Some(u32_at(p, i)?) } else { None };
    Some(Effect {
        instance,
        effect,
        skill,
        source,
        duration_ms,
        time_ms,
    })
}

/// `0x382a`: the target and the effect applied to it. Only the first entry is read: the
/// entry's tail varies in length, and every apply seen so far carries exactly one.
pub fn parse_apply(p: &[u8]) -> Option<(u64, Effect)> {
    let mut i = 0;
    let target = read_varint(p, &mut i)?;
    let count = read_varint(p, &mut i)?;
    if count == 0 {
        return None;
    }
    Some((target, entry(p, &mut i)?))
}

/// `0x382b`: the target and one effect that's still active on it.
pub fn parse_active(p: &[u8]) -> Option<(u64, Effect)> {
    let mut i = 0;
    let target = read_varint(p, &mut i)?;
    Some((target, entry(p, &mut i)?))
}

/// One effect taken off, as `0x382c` tells it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Removal {
    pub instance: u64,
    /// Why (see [`REASON_BY_SKILL`] and its neighbours).
    pub reason: u8,
    /// Taken off by a skill: who cast it, and the skill (as cast, specialties and all).
    pub by: Option<(u64, u32)>,
}

/// `0x382c`: the target and the effects removed from it. Stops at an entry kind it
/// doesn't know, keeping the ones before it. A `07` entry's last u32 isn't read: it looks
/// like the remover's own effect (Radiant Recovery's 1712001012), and nothing needs it.
pub fn parse_removals(p: &[u8]) -> Option<(u64, Vec<Removal>)> {
    let mut i = 0;
    let target = read_varint(p, &mut i)?;
    let count = read_varint(p, &mut i)?;
    let mut out = Vec::new();
    for _ in 0..count {
        let Some(&kind) = p.get(i) else { break };
        i += 1;
        let Some(instance) = read_varint(p, &mut i) else { break };
        let Some(&reason) = p.get(i) else { break };
        i += 1;
        let by = match kind {
            REMOVE_SHORT => None,
            REMOVE_LONG => {
                let Some(remover) = read_varint(p, &mut i) else { break };
                let Some(skill) = u32_at(p, &mut i) else { break };
                i += 4;
                if i > p.len() {
                    break;
                }
                Some((remover, skill))
            }
            _ => break,
        };
        out.push(Removal { instance, reason, by });
    }
    Some((target, out))
}

/// `0x382c`: the target and the instances removed from it (see [`parse_removals`]).
pub fn parse_remove(p: &[u8]) -> Option<(u64, Vec<u64>)> {
    let (target, removals) = parse_removals(p)?;
    Some((target, removals.into_iter().map(|r| r.instance).collect()))
}

/// An effect with no end: its time left reads as all ones (in an apply as in a spawn's list).
pub const NO_END_MS: u32 = u32::MAX;

/// The effects already on you as you appear (`0x3633`: at login, and on entering a zone or
/// a dungeon), which no apply message is sent for: a stance turned on before (a Chanter's
/// mantras), a scroll or food still running, and what your passive skills, gear and
/// Theostones give you. A list inside the message:
///
/// ```text
/// varint count, then per effect:
///   u8 kind (0x10, +1 with a source, +2 with a skill), varint instance, u32 effect,
///   u64 time left (ms; all ones: no end), u64 when it ends (ms since 1970; 2099-12-31: never),
///   [kind & 1: varint source], u8 level, [kind & 2: u32 skill],
///   [the 1st, 9th, 17th... effect: u8, a flag bit for it and the seven after],
///   3 × f32 where it was applied
/// ```
///
/// Each with whether it names a source. Where the list starts isn't fixed (your name,
/// stats and more come first), so it's found by its shape: the place from which a count
/// and that many effects read through, each with a kind and an end time that can be one
/// (the longest such list, should two places do). Checked on a login of 2026-11-19: 35
/// effects, read to the byte where the next list starts; the two with no source were the
/// character's two mantras, turned on before, and the one with an end a 30-day effect with
/// 26.9 days left, ending on the hour. All 34 such messages in our captures have a list
/// that reads through.
pub fn parse_spawn_effects(p: &[u8]) -> Vec<(Effect, bool)> {
    const KINDS: std::ops::RangeInclusive<u8> = 0x10..=0x13;
    const ENDS: std::ops::RangeInclusive<u64> = 1_600_000_000_000..=4_200_000_000_000;
    let read = |from: usize| -> Option<Vec<(Effect, bool)>> {
        let mut i = from;
        let count = read_varint(p, &mut i).filter(|n| (1..=250).contains(n))?;
        let mut out = Vec::with_capacity(count as usize);
        for n in 0..count {
            let kind = *p.get(i).filter(|k| KINDS.contains(k))?;
            i += 1;
            let instance = read_varint(p, &mut i)?;
            let effect = u32_at(p, &mut i).filter(|e| *e > 0)?;
            let left = u64::from_le_bytes(p.get(i..i + 8)?.try_into().ok()?);
            let time_ms = u64::from_le_bytes(p.get(i + 8..i + 16)?.try_into().ok()?);
            i += 16;
            if !ENDS.contains(&time_ms) {
                return None;
            }
            let source = if kind & 1 != 0 { Some(read_varint(p, &mut i)?) } else { None };
            i += 1;
            let skill = if kind & 2 != 0 { Some(u32_at(p, &mut i)?) } else { None };
            i += usize::from(n % 8 == 0) + 12;
            if i > p.len() {
                return None;
            }
            let duration_ms = u32::try_from(left).unwrap_or(NO_END_MS);
            out.push((Effect { instance, effect, skill, source: source.unwrap_or(0), duration_ms, time_ms }, source.is_some()));
        }
        Some(out)
    };
    (0..p.len()).filter_map(read).max_by_key(Vec::len).unwrap_or_default()
}

/// One effect's time on one target. `end_us` is `None` while it's still active.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EffectSpan {
    pub target: u64,
    pub instance: u64,
    pub effect: u32,
    pub skill: Option<u32>,
    pub source: u64,
    /// How long the game said it lasts (0 for ones without a set length).
    pub duration_ms: u32,
    /// Capture times, microseconds since the Unix epoch.
    pub start_us: u64,
    pub end_us: Option<u64>,
    /// When it was last applied or topped up (its start, if never topped up): what's left
    /// of it is out of the time from here to its end. Not saved with a fight.
    #[serde(skip)]
    pub renewed_us: u64,
}

/// An effect a skill took off someone (a `07` removal, see [`REASON_BY_SKILL`]): a cleanse,
/// stacks used up, a Defiance. Only those whose effect the tracker had on: what it was
/// isn't told otherwise.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SkillRemoval {
    /// Counts up from 1 with each one kept (see [`EffectTracker::skill_removals_since`]).
    pub seq: u64,
    pub ts_us: u64,
    /// Who it came off.
    pub target: u64,
    pub instance: u64,
    pub effect: u32,
    /// Who had put it on.
    pub effect_source: u64,
    /// Who cast the skill that took it off, and the skill.
    pub by: u64,
    pub skill: u32,
}

/// Builds effect spans from the apply / still-active / remove messages.
#[derive(Debug, Default, Clone)]
pub struct EffectTracker {
    open: HashMap<(u64, u64), EffectSpan>,
    /// When each open effect ends by the server's clock, as its last message said (ms).
    ends: HashMap<(u64, u64), u64>,
    closed: Vec<EffectSpan>,
    /// The latest effects taken off by a skill, oldest first.
    skill_removals: VecDeque<SkillRemoval>,
    /// The last [`SkillRemoval::seq`] given (kept through [`EffectTracker::clear`]).
    removal_seq: u64,
}

/// A duration that is a length of time (not none, and not "no end").
fn timed(duration_ms: u32) -> bool {
    duration_ms != 0 && duration_ms != NO_END_MS
}

impl EffectTracker {
    /// Feeds one message; returns true if it was an effect message.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, payload: &[u8]) -> bool {
        match opcode {
            OPCODE_BUFF_APPLY => {
                if let Some((target, e)) = parse_apply(payload) {
                    self.open(ts_us, target, e, true);
                }
            }
            OPCODE_BUFF_ACTIVE => {
                // Effects that were already up when the capture started appear here first.
                if let Some((target, e)) = parse_active(payload) {
                    self.open(ts_us, target, e, false);
                }
            }
            OPCODE_BUFF_REMOVE => {
                if let Some((target, removals)) = parse_removals(payload) {
                    for r in removals {
                        let instance = r.instance;
                        self.ends.remove(&(target, instance));
                        if let Some(mut span) = self.open.remove(&(target, instance)) {
                            if let (Some((by, skill)), REASON_BY_SKILL) = (r.by, r.reason) {
                                self.removal_seq += 1;
                                if self.skill_removals.len() == KEEP_SKILL_REMOVALS {
                                    self.skill_removals.pop_front();
                                }
                                self.skill_removals.push_back(SkillRemoval {
                                    seq: self.removal_seq,
                                    ts_us,
                                    target,
                                    instance,
                                    effect: span.effect,
                                    effect_source: span.source,
                                    by,
                                    skill,
                                });
                            }
                            span.end_us = Some(ts_us);
                            self.closed.push(span);
                        }
                    }
                    self.prune(ts_us);
                }
            }
            _ => return false,
        }
        true
    }

    /// You appear (`0x3633`), with the effects already on you (see
    /// [`parse_spawn_effects`]). Those with an end are taken, with the time they have left
    /// (scrolls, food, a skill's buff still running); of those with none, all but the ones
    /// with a source and no skill: those are what your passive skills, gear and Theostones
    /// give you (950 of the 1,014 endless ones in our captures' 34 lists, yours all but 2),
    /// which aren't buffs to anyone. What's left with no end are the stances you've turned
    /// on: a mantra on since before you logged in has no source, one turned on while
    /// playing keeps its skill.
    pub fn self_spawn(&mut self, ts_us: u64, payload: &[u8]) {
        let mut i = 0;
        let Some(me) = read_varint(payload, &mut i) else { return };
        for (mut e, sourced) in parse_spawn_effects(payload) {
            if e.duration_ms == NO_END_MS && sourced && e.skill.is_none() {
                continue;
            }
            if !sourced {
                e.source = me;
            }
            match self.open.get_mut(&(me, e.instance)) {
                // On you since before (a zone entered with it on): it ends when this says.
                Some(open) if open.effect == e.effect => {
                    let run_ms = u32::try_from(ts_us.saturating_sub(open.start_us) / 1000).unwrap_or(NO_END_MS);
                    open.duration_ms = e.duration_ms.saturating_add(run_ms);
                    self.ends.insert((me, e.instance), e.time_ms);
                }
                _ => self.open(ts_us, me, e, true),
            }
        }
    }

    fn open(&mut self, ts_us: u64, target: u64, e: Effect, restart: bool) {
        let span = EffectSpan {
            target,
            instance: e.instance,
            effect: e.effect,
            skill: e.skill,
            source: e.source,
            duration_ms: e.duration_ms,
            start_us: ts_us,
            end_us: None,
            renewed_us: ts_us,
        };
        let key = (target, e.instance);
        let before = self.ends.insert(key, e.time_ms);
        if !restart {
            if let Some(open) = self.open.get_mut(&key).filter(|open| open.effect == e.effect) {
                // Still active: if it was topped up (cast again while it was on), it ends
                // later by as much as its end moved. Not by its duration, which is counted
                // from when it was first applied or from this message, either way for the
                // same effect: taken as the first, a buff recast ran out on the bar while
                // it was still on.
                open.duration_ms = match before {
                    Some(before) if timed(open.duration_ms) && timed(e.duration_ms) => {
                        let moved = i128::from(e.time_ms) - i128::from(before);
                        if moved > 0 {
                            open.renewed_us = ts_us;
                        }
                        u32::try_from((i128::from(open.duration_ms) + moved).clamp(1, i128::from(NO_END_MS - 1))).unwrap_or(open.duration_ms)
                    }
                    // No end before, or none now: as it says.
                    _ => e.duration_ms,
                };
                return;
            }
        }
        if let Some(mut old) = self.open.insert(key, span) {
            // Applied again without a remove (or the instance is another effect's now):
            // close the previous span here.
            old.end_us = Some(ts_us);
            self.closed.push(old);
        }
    }

    fn prune(&mut self, now_us: u64) {
        let cutoff = now_us.saturating_sub(KEEP_CLOSED_US);
        self.closed.retain(|s| s.end_us.unwrap_or(u64::MAX) >= cutoff);
    }

    /// Effects active on `target` right now.
    pub fn active_on(&self, target: u64) -> impl Iterator<Item = &EffectSpan> {
        self.open.values().filter(move |s| s.target == target)
    }

    /// Who applied the effect `instance` that is on one of `entities` right now.
    pub fn source_of(&self, instance: u64, entities: [u64; 2]) -> Option<u64> {
        entities.iter().find_map(|e| self.open.get(&(*e, instance)).map(|s| s.source))
    }

    /// Every span that overlaps `[from_us, to_us]`, open ones included, by start time.
    pub fn spans(&self, from_us: u64, to_us: u64) -> Vec<EffectSpan> {
        let mut out: Vec<EffectSpan> = self
            .closed
            .iter()
            .chain(self.open.values())
            .filter(|s| s.start_us <= to_us && s.end_us.is_none_or(|e| e >= from_us))
            .cloned()
            .collect();
        out.sort_by_key(|s| (s.start_us, s.target, s.instance));
        out
    }

    /// The effects taken off by a skill after the one numbered `seq` (0: all still kept, the
    /// last [`KEEP_SKILL_REMOVALS`]), oldest first, and the number to ask from next time.
    pub fn skill_removals_since(&self, seq: u64) -> (u64, Vec<SkillRemoval>) {
        (self.removal_seq, self.skill_removals.iter().filter(|r| r.seq > seq).copied().collect())
    }

    pub fn clear(&mut self) {
        self.open.clear();
        self.ends.clear();
        self.closed.clear();
        self.skill_removals.clear();
    }
}

/// Effects whose stacks are instances of their own, with the most there can be: an
/// Assassin's Insignia (130000011), up to 5. Each hit that engraves one applies a new
/// instance and tells every other one still on (`0x382b`) with the same new end, so they
/// all run out together; at 5 a hit only renews them. Insignia Explosion takes all five
/// off, or three with the specialty that keeps two. The `u8` after the source is not a
/// count: it is 1 on every Insignia. Since Season 2 (December's recordings) the stacks
/// are on the Assassin, from the Assassin, for 15 s; in October's they were on the target
/// for 10 s.
pub const STACKING: [(u32, u32); 1] = [(130_000_011, 5)];

/// The most stacks of `effect` there can be, if it's one that stacks (see [`STACKING`]).
pub fn stacking_max(effect: u32) -> Option<u32> {
    STACKING.iter().find(|(e, _)| *e == effect).map(|(_, max)| *max)
}

/// Stacks of one effect from one source, as they stand.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stacks {
    pub stacks: u32,
    pub max: u32,
    /// When they run out (capture time, µs).
    pub ends_us: u64,
    /// When they were last added to or renewed: what's left is out of the time from here.
    pub renewed_us: u64,
}

/// Stacks that are on together were renewed together: each hit tells every instance
/// still on again, in the same instant, with the same new end. One last renewed further
/// back than this before the newest is left from before, its remove missed.
const STACKS_RENEWED_US: u64 = 500_000;

/// How many stacks of `effect` from `source` there are among `spans` (the effects on
/// one target) at `now_us`: its instances still on and not run out that were renewed
/// with the newest, at most its [`stacking_max`] (more is a moment's overlap: a hit
/// applied in the same instant as the explosion's remove, before it). They end with the
/// first of them to end: all end together by the server's clock, but one first seen
/// still active (on before the meter started) can be told with its length from when it
/// was first applied, and would run 9 s past the rest. `None` when the effect doesn't
/// stack or none of it is on.
pub fn stack_count(spans: &[&EffectSpan], effect: u32, source: u64, now_us: u64) -> Option<Stacks> {
    let max = stacking_max(effect)?;
    let on: Vec<(u64, u64)> = spans
        .iter()
        .filter(|s| s.effect == effect && s.source == source && s.end_us.is_none() && timed(s.duration_ms))
        .map(|s| (s.start_us + u64::from(s.duration_ms) * 1000, s.renewed_us))
        .filter(|(ends, _)| *ends > now_us)
        .collect();
    let renewed_us = on.iter().map(|(_, renewed)| *renewed).max()?;
    let together: Vec<&(u64, u64)> = on.iter().filter(|(_, renewed)| renewed_us - renewed <= STACKS_RENEWED_US).collect();
    let ends_us = together.iter().map(|(ends, _)| *ends).min().unwrap_or(now_us);
    Some(Stacks { stacks: u32::try_from(together.len()).unwrap_or(u32::MAX).min(max), max, ends_us, renewed_us })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace()
            .map(|b| u8::from_str_radix(b, 16).unwrap())
            .collect()
    }

    // From the live dummy tests (you = 11792, the dummy = 25002).
    const RECUPERATION_APPLY: &str = "90 5c 01 13 ad 10 e5 e4 cc 0a 40 1f 00 00 00 00 00 00 3d 3b 6a 58 a1 01 00 00 \
                                      90 5c 0d b8 7d 14 01 00 21 23 96 c7 39 12 01 c8 00 ed 0d 47";
    const RECUPERATION_REMOVE: &str = "90 5c 01 00 ad 10 01";

    #[test]
    fn the_effects_on_you_as_you_log_in() {
        // The list from a login (2026-11-19), with what comes before and after it in the
        // message; the character (11555) had turned two mantras on before.
        let list = hex(include_str!("../testdata/self-spawn-effects.hex"));
        let all = parse_spawn_effects(&list);
        assert_eq!(all.len(), 35);
        assert_eq!(all.iter().filter(|(_, sourced)| !sourced).map(|(e, _)| (e.effect, e.instance, e.duration_ms)).collect::<Vec<_>>(), [
            (181_600_201, 20, NO_END_MS),
            (181_900_401, 21, NO_END_MS),
        ]);
        // One with an end: 26.9 days left, ending on the hour.
        let timed: Vec<&Effect> = all.iter().map(|(e, _)| e).filter(|e| e.duration_ms != NO_END_MS).collect();
        assert_eq!(timed.iter().map(|e| (e.effect, e.duration_ms, e.time_ms, e.source)).collect::<Vec<_>>(), [(20_100, 2_320_783_884, 1_797_404_400_049, 11_555)]);
        // The rest: passive skills, gear and Theostones, yours, with no end.
        assert!(all.iter().filter(|(_, sourced)| *sourced).all(|(e, _)| e.source == 11_555));
        assert_eq!(all.last().unwrap().0.effect, 188_000_001);
        // No list: nothing (a short message, one of other things).
        assert!(parse_spawn_effects(&list[..20]).is_empty());
        assert!(parse_spawn_effects(&[0x13; 64]).is_empty());
        // (An apply's count and effect are laid out the same: a list of one.)
        assert_eq!(parse_spawn_effects(&hex(RECUPERATION_APPLY)).iter().map(|(e, _)| e.effect).collect::<Vec<_>>(), [181_200_101]);

        // As you appear: your entity, the rest of the message, the list somewhere in it.
        let mut spawn = vec![0xa3, 0x5a, 0, 0, 0, 0, 0, 2, b'M', b'e'];
        spawn.extend(&list);
        let mut t = EffectTracker::default();
        t.self_spawn(5_000_000, &spawn);
        let mut on: Vec<(u32, u64, u32, u64)> = t.active_on(11_555).map(|s| (s.effect, s.source, s.duration_ms, s.start_us)).collect();
        on.sort_unstable();
        // The mantras (yours, though the list names no source) and the one with an end; not
        // the 32 from passives and gear.
        assert_eq!(on, [(20_100, 11_555, 2_320_783_884, 5_000_000), (181_600_201, 11_555, NO_END_MS, 5_000_000), (181_900_401, 11_555, NO_END_MS, 5_000_000)]);
        // A mantra turned off is removed as any effect is.
        t.feed(6_000_000, OPCODE_BUFF_REMOVE, &[0xa3, 0x5a, 1, 0, 20, 1]);
        assert_eq!(t.active_on(11_555).count(), 2);
        // A zone entered with them still on: the same spans, the timed one ending when the
        // new list says (a second less left, a second on).
        let mut later = spawn.clone();
        let at = later.windows(4).position(|w| w == 20_100u32.to_le_bytes()).unwrap() + 4;
        later[at..at + 8].copy_from_slice(&2_320_782_884u64.to_le_bytes());
        t.self_spawn(6_000_000, &later);
        let mut on: Vec<(u32, u32, u64)> = t.active_on(11_555).map(|s| (s.effect, s.duration_ms, s.start_us)).collect();
        on.sort_unstable();
        assert_eq!(on, [(20_100, 2_320_783_884, 5_000_000), (181_600_201, NO_END_MS, 6_000_000), (181_900_401, NO_END_MS, 5_000_000)]);

        // A mantra turned on while playing is listed with its source and skill at the next
        // zone: taken too (a list of one, as the game lays it out).
        let mut zone = vec![0xa3, 0x5a, 0, 0, 0, 0, 0, 2, b'M', b'e', 0xee, 0xee, 1, 0x13, 7];
        zone.extend(181_900_301u32.to_le_bytes());
        zone.extend([0xff; 8]);
        zone.extend(4_102_412_400_000u64.to_le_bytes());
        zone.extend([0xa3, 0x5a, 20]);
        zone.extend(18_190_030u32.to_le_bytes());
        zone.extend([0; 13]);
        let mut t = EffectTracker::default();
        t.self_spawn(1_000_000, &zone);
        assert_eq!(t.active_on(11_555).map(|s| (s.effect, s.skill, s.source)).collect::<Vec<_>>(), [(181_900_301, Some(18_190_030), 11_555)]);
    }

    #[test]
    fn a_buff_topped_up_while_on_lasts_longer() {
        // Recuperation (8 s) applied, then still active 5 s in, ending 5 s later than it
        // was going to: cast again, and topped up. The message's duration is told either
        // from when it was first applied (13 s) or from the message (8 s again).
        let apply = hex(RECUPERATION_APPLY);
        let ends = u64::from_le_bytes(apply[18..26].try_into().unwrap());
        let active = |duration_ms: u64, ends_ms: u64| {
            let mut active = apply.clone();
            active.remove(2); // no count in a still-active message
            active[9..17].copy_from_slice(&duration_ms.to_le_bytes());
            active[17..25].copy_from_slice(&ends_ms.to_le_bytes());
            active
        };
        for said in [13_000, 8_000] {
            let mut t = EffectTracker::default();
            t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply);
            t.feed(6_000_000, OPCODE_BUFF_ACTIVE, &active(said, ends + 5_000));
            let span = t.active_on(11792).next().unwrap();
            assert_eq!((span.start_us, span.duration_ms), (1_000_000, 13_000), "the same start, 5 s more, told as {said}");
            // Told again the other way with the same end: nothing changes.
            t.feed(6_500_000, OPCODE_BUFF_ACTIVE, &active(21_000 - said, ends + 5_000));
            assert_eq!(t.active_on(11792).next().unwrap().duration_ms, 13_000);
        }
        // Only said to be still on (the same end): as long as it was.
        let mut t = EffectTracker::default();
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &apply);
        t.feed(2_000_000, OPCODE_BUFF_ACTIVE, &active(8_000, ends));
        assert_eq!(t.active_on(11792).map(|s| (s.duration_ms, s.renewed_us)).collect::<Vec<_>>(), [(8_000, 1_000_000)]);
        // First seen still active (on since before the meter started): as it says.
        let mut t = EffectTracker::default();
        t.feed(2_000_000, OPCODE_BUFF_ACTIVE, &active(8_000, ends));
        assert_eq!(t.active_on(11792).map(|s| (s.start_us, s.duration_ms)).collect::<Vec<_>>(), [(2_000_000, 8_000)]);
    }

    #[test]
    fn an_aura_kept_on_second_by_second_stays_on() {
        // Another player's mantra reaching you: 2,400 ms, told again every second with
        // the same 2,400 ms and an end a second later (as in the recording of 2026-12-11).
        // Taken as 2,400 ms from when it was first applied, it was gone after 2.4 s.
        let apply = hex(RECUPERATION_APPLY);
        let ends = u64::from_le_bytes(apply[18..26].try_into().unwrap());
        let mut first = apply.clone();
        first[10..18].copy_from_slice(&2_400u64.to_le_bytes());
        let mut t = EffectTracker::default();
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &first);
        for second in 1..=20u64 {
            let mut active = first.clone();
            active.remove(2);
            active[17..25].copy_from_slice(&(ends + second * 1000).to_le_bytes());
            t.feed(1_000_000 + second * 1_000_000, OPCODE_BUFF_ACTIVE, &active);
            let span = t.active_on(11792).next().unwrap();
            let left_us = (span.start_us + u64::from(span.duration_ms) * 1000).saturating_sub(1_000_000 + second * 1_000_000);
            assert_eq!(left_us, 2_400_000, "2.4 s left again, {second} s in");
        }
    }

    #[test]
    fn a_buff_recast_before_it_ran_out_runs_from_the_recast() {
        // A Ranger's 15 s buff (effect 140900171) from a player's recording of 2026-12-11,
        // as the game sent it (but for where they stood, blanked): applied, cast again
        // 9.65 s in (still active: 15,000 ms again, ending 9,651 ms later), and removed
        // 15.0 s after that. Its duration taken from when it was first applied, their bar
        // had it run out 9.65 s early.
        let apply = hex("9b 46 01 13 50 4b f7 65 08 98 3a 00 00 00 00 00 00 da 91 2e 64 a2 01 00 00 9b 46 01 99 ff d6 00 00 00 00 00 00 00 00 00 00 00 00 00 00");
        let active = hex("9b 46 13 50 4b f7 65 08 98 3a 00 00 00 00 00 00 8d b7 2e 64 a2 01 00 00 9b 46 01 99 ff d6 00 02 00 00 00 00 00 00 00 00 00 00 00 00");
        let remove = hex("9b 46 01 00 50 01");
        let mut t = EffectTracker::default();
        t.feed(336_150_000, OPCODE_BUFF_APPLY, &apply);
        let span = t.active_on(8987).next().unwrap();
        assert_eq!((span.effect, span.skill, span.duration_ms), (140_900_171, Some(14_090_137), 15_000));
        t.feed(345_803_000, OPCODE_BUFF_ACTIVE, &active);
        let span = t.active_on(8987).next().unwrap().clone();
        assert_eq!((span.start_us, span.duration_ms, span.renewed_us), (336_150_000, 24_651, 345_803_000));
        // It runs out when the game removes it, to a hundredth of a second.
        let out_us = span.start_us + u64::from(span.duration_ms) * 1000;
        assert!(out_us.abs_diff(360_804_000) < 10_000, "{out_us}");
        t.feed(360_804_000, OPCODE_BUFF_REMOVE, &remove);
        assert_eq!(t.active_on(8987).count(), 0);
        // Applied anew under the same instance: 15 s from then, whatever it was before.
        t.feed(400_000_000, OPCODE_BUFF_APPLY, &apply);
        assert_eq!(t.active_on(8987).map(|s| (s.start_us, s.duration_ms)).collect::<Vec<_>>(), [(400_000_000, 15_000)]);
    }

    #[test]
    fn buff_apply() {
        let (target, e) = parse_apply(&hex(RECUPERATION_APPLY)).unwrap();
        assert_eq!(target, 11792);
        assert_eq!(
            e,
            Effect {
                instance: 2093,
                effect: 181_200_101,
                skill: Some(18_120_120),
                source: 11792,
                duration_ms: 8000,
                time_ms: 0x0000_01a1_586a_3b3d,
            }
        );
    }

    #[test]
    fn debuff_from_another_player() {
        // Earth's Promise (5 s) on the dummy, applied by another Chanter (8355).
        let (target, e) = parse_apply(&hex(
            "aa c3 01 01 13 86 bc 09 cb 99 31 0b 88 13 00 00 00 00 00 00 17 aa 6c 58 a1 01 00 00 \
             a3 41 10 61 8f 1e 01 00 ed 43 96 c7 ca 68 01 c8 00 ed 0d 47",
        ))
        .unwrap();
        assert_eq!((target, e.source, e.skill), (25002, 8355, Some(18_780_001)));
        assert_eq!((e.effect, e.duration_ms, e.instance), (187_800_011, 5000, 155_142));
    }

    #[test]
    fn effect_without_a_skill() {
        let (_, e) = parse_apply(&hex(
            "ef ce 02 01 11 02 92 96 98 00 08 07 00 00 00 00 00 00 bf 18 6f 58 a1 01 00 00 \
             ef ce 02 01 00 80 b5 97 c7 c0 65 04 c8 00 3c 0e 47",
        ))
        .unwrap();
        assert_eq!((e.instance, e.effect, e.duration_ms, e.skill), (2, 10_000_018, 1800, None));
    }

    #[test]
    fn still_active() {
        let (target, e) = parse_active(&hex(
            "90 5c 13 f5 0b d3 ff d2 0a 60 09 00 00 00 00 00 00 0c 11 6a 58 a1 01 00 00 \
             90 5c 0a 95 19 15 01 02 4f 0d 96 c7 a0 fc 00 c8 00 ed 0d 47",
        ))
        .unwrap();
        assert_eq!((target, e.instance, e.skill), (11792, 1525, Some(18_160_021)));
    }

    #[test]
    fn removes_short_and_long_entries() {
        assert_eq!(parse_remove(&hex(RECUPERATION_REMOVE)), Some((11792, vec![2093])));
        assert_eq!(
            parse_remove(&hex("a4 a1 01 02 00 c6 f4 0c 01 00 c5 f4 0c 01")),
            Some((20644, vec![211_526, 211_525]))
        );
        let long = hex(
            "8a 0e 04 07 d3 02 0b 8a 0e e2 b7 f8 00 5d d4 27 61 07 cf 02 0b 8a 0e e2 b7 f8 00 5d d4 27 61 \
             07 c7 02 0b 8a 0e e2 b7 f8 00 5d d4 27 61 07 cb 02 0b 8a 0e e2 b7 f8 00 5d d4 27 61",
        );
        assert_eq!(parse_remove(&long), Some((1802, vec![339, 335, 327, 331])));
    }

    /// A made-up cleanse: a Burn (instance 300) taken off 11792 by a Radiant Recovery with
    /// specialties 1 and 3 (17120130) that 1802 cast, then a Recuperation's own heal over
    /// time (2093) running out, in one message.
    const CLEANSE_REMOVE: &str = "90 5c 02 07 ac 02 0b 8a 0e 82 3b 05 01 f4 dd 0c 66 00 ad 10 01";

    #[test]
    fn a_removal_says_why_and_who_by() {
        let (target, r) = parse_removals(&hex(CLEANSE_REMOVE)).unwrap();
        assert_eq!(target, 11792);
        assert_eq!(r, [
            Removal { instance: 300, reason: REASON_BY_SKILL, by: Some((1802, 17_120_130)) },
            Removal { instance: 2093, reason: REASON_EXPIRED, by: None },
        ]);
        assert_eq!(parse_removals(&hex(RECUPERATION_REMOVE)).unwrap().1, [Removal { instance: 2093, reason: REASON_EXPIRED, by: None }]);
        // Cut short in a 07 entry's skill: the entries before it are kept.
        let cut = hex("90 5c 02 00 ad 10 01 07 ac 02 0b 8a 0e 82 3b");
        assert_eq!(parse_removals(&cut).unwrap().1.len(), 1);
        assert_eq!(parse_remove(&hex(CLEANSE_REMOVE)), Some((11792, vec![300, 2093])));
    }

    #[test]
    fn the_tracker_keeps_what_skills_took_off() {
        let mut t = EffectTracker::default();
        assert_eq!(t.skill_removals_since(0), (0, vec![]));
        // A mob's (77001) Burn on 11792, and the Recuperation on them.
        let mut burn = hex(RECUPERATION_APPLY);
        burn.splice(4..6, [0xac, 0x02]);
        burn.splice(6..10, 12_000_161u32.to_le_bytes());
        burn.splice(26..28, [0xc9, 0xd9, 0x04]);
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &burn);
        t.feed(1_000_000, OPCODE_BUFF_APPLY, &hex(RECUPERATION_APPLY));
        assert_eq!(t.active_on(11792).count(), 2);
        t.feed(2_000_000, OPCODE_BUFF_REMOVE, &hex(CLEANSE_REMOVE));
        assert_eq!(t.active_on(11792).count(), 0);
        let (seq, log) = t.skill_removals_since(0);
        // Only the Burn: the heal over time ran out.
        assert_eq!((seq, log.len()), (1, 1));
        let r = log[0];
        assert_eq!((r.seq, r.ts_us, r.target, r.instance, r.effect, r.effect_source, r.by, r.skill), (1, 2_000_000, 11792, 300, 12_000_161, 77001, 1802, 17_120_130));
        assert_eq!(t.skill_removals_since(seq), (1, vec![]));
        // Its number goes on counting after a clear, so a reader isn't sent back.
        t.clear();
        t.feed(3_000_000, OPCODE_BUFF_APPLY, &burn);
        t.feed(4_000_000, OPCODE_BUFF_REMOVE, &hex(CLEANSE_REMOVE));
        assert_eq!(t.skill_removals_since(seq).1.iter().map(|r| r.seq).collect::<Vec<_>>(), [2]);
    }

    #[test]
    fn tracker_makes_spans() {
        let mut t = EffectTracker::default();
        assert!(t.feed(1_000_000, OPCODE_BUFF_APPLY, &hex(RECUPERATION_APPLY)));
        assert_eq!(t.active_on(11792).count(), 1);
        // While it's up, the span is open.
        assert_eq!(t.spans(0, 2_000_000)[0].end_us, None);
        assert!(t.feed(9_100_000, OPCODE_BUFF_REMOVE, &hex(RECUPERATION_REMOVE)));
        assert_eq!(t.active_on(11792).count(), 0);
        let spans = t.spans(0, 20_000_000);
        assert_eq!(spans.len(), 1);
        assert_eq!((spans[0].start_us, spans[0].end_us), (1_000_000, Some(9_100_000)));
        assert_eq!((spans[0].skill, spans[0].source), (Some(18_120_120), 11792));
        // Outside the window: nothing.
        assert!(t.spans(10_000_000, 20_000_000).is_empty());
        assert!(!t.feed(0, 0x3804, &[]));
    }
}

#[cfg(test)]
mod stack_tests {
    use super::*;

    const INSIGNIA: u32 = 130_000_011;
    const BLOODLUST: u32 = 130_000_021;
    /// An endless effect without a skill that comes with Insignia (what it is isn't known).
    const MARKER: u32 = 130_000_001;
    /// A made-up Assassin, and another.
    const YOU: u64 = 9_001;
    const OTHER: u64 = 9_002;
    /// The server's clock at the first hit (ms) and the capture's (µs).
    const SERVER_MS: u64 = 1_800_000_000_000;
    const T0: u64 = 50_000_000;

    fn varint(mut v: u64, out: &mut Vec<u8>) {
        loop {
            let b = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                out.push(b);
                return;
            }
            out.push(b | 0x80);
        }
    }

    /// An effect message as the game lays it out: target, (an apply's count,) the entry
    /// with level 1 and a skill, then the tail (a byte, where it was applied).
    fn message(apply: bool, target: u64, instance: u64, effect: u32, duration_ms: u64, ends_ms: u64, source: u64) -> Vec<u8> {
        let mut m = Vec::new();
        varint(target, &mut m);
        if apply {
            m.push(1);
        }
        m.push(KIND_WITH_SKILL);
        varint(instance, &mut m);
        m.extend(effect.to_le_bytes());
        m.extend(duration_ms.to_le_bytes());
        m.extend(ends_ms.to_le_bytes());
        varint(source, &mut m);
        m.push(1);
        m.extend(13_720_005u32.to_le_bytes());
        m.extend([0; 13]);
        m
    }

    fn remove(target: u64, instances: &[u64]) -> Vec<u8> {
        let mut m = Vec::new();
        varint(target, &mut m);
        varint(instances.len() as u64, &mut m);
        for i in instances {
            m.push(REMOVE_SHORT);
            varint(*i, &mut m);
            m.push(0);
        }
        m
    }

    /// A hit engraving Insignia `at_s` seconds in: a new instance, and every one before it
    /// told again with the new end (as the game does).
    fn hit(t: &mut EffectTracker, at_s: u64, instance: u64, before: &[u64]) {
        let ts = T0 + at_s * 1_000_000;
        let ends = SERVER_MS + at_s * 1000 + 15_000;
        t.feed(ts, OPCODE_BUFF_APPLY, &message(true, YOU, instance, INSIGNIA, 15_000, ends, YOU));
        for i in before {
            t.feed(ts, OPCODE_BUFF_ACTIVE, &message(false, YOU, *i, INSIGNIA, 15_000, ends, YOU));
        }
    }

    fn count(t: &EffectTracker, now_us: u64) -> Option<Stacks> {
        let on: Vec<&EffectSpan> = t.active_on(YOU).collect();
        stack_count(&on, INSIGNIA, YOU, now_us)
    }

    fn five(t: &mut EffectTracker) {
        for n in 0..5u64 {
            hit(t, n, 100 + n, &(100..100 + n).collect::<Vec<_>>());
        }
    }

    #[test]
    fn insignia_stacks_to_five_and_runs_out_together() {
        assert_eq!((stacking_max(INSIGNIA), stacking_max(BLOODLUST), stacking_max(MARKER)), (Some(5), None, None));
        let mut t = EffectTracker::default();
        assert_eq!(count(&t, T0), None);
        hit(&mut t, 0, 100, &[]);
        assert_eq!(count(&t, T0 + 500_000), Some(Stacks { stacks: 1, max: 5, ends_us: T0 + 15_000_000, renewed_us: T0 }));
        five(&mut t);
        // Five on, all ending 15 s after the last hit, renewed by it.
        assert_eq!(count(&t, T0 + 4_500_000), Some(Stacks { stacks: 5, max: 5, ends_us: T0 + 19_000_000, renewed_us: T0 + 4_000_000 }));
        // A hit at five only renews them: all five told again, no new instance.
        let ends = SERVER_MS + 6_000 + 15_000;
        for i in 100..105 {
            t.feed(T0 + 6_000_000, OPCODE_BUFF_ACTIVE, &message(false, YOU, i, INSIGNIA, 15_000, ends, YOU));
        }
        assert_eq!(count(&t, T0 + 6_500_000), Some(Stacks { stacks: 5, max: 5, ends_us: T0 + 21_000_000, renewed_us: T0 + 6_000_000 }));
        // Run out (the game's remove comes a little after): none.
        assert_eq!(count(&t, T0 + 21_000_000), None);
        assert_eq!(count(&t, T0 + 20_999_000).map(|s| s.stacks), Some(5));
    }

    #[test]
    fn an_explosion_takes_five_or_three() {
        let mut t = EffectTracker::default();
        five(&mut t);
        // With the specialty that keeps two: three removed.
        t.feed(T0 + 4_200_000, OPCODE_BUFF_REMOVE, &remove(YOU, &[100, 101, 102]));
        let left = count(&t, T0 + 4_300_000).unwrap();
        assert_eq!((left.stacks, left.ends_us), (2, T0 + 19_000_000));
        // Without it: all of them.
        let mut t = EffectTracker::default();
        five(&mut t);
        t.feed(T0 + 4_200_000, OPCODE_BUFF_REMOVE, &remove(YOU, &[100, 101, 102, 103, 104]));
        assert_eq!(count(&t, T0 + 4_300_000), None);
    }

    #[test]
    fn a_hit_before_the_explosions_remove_is_a_moments_sixth() {
        let mut t = EffectTracker::default();
        five(&mut t);
        // In the same instant: a sixth instance applied, then the explosion's remove.
        hit(&mut t, 5, 105, &[100, 101, 102, 103, 104]);
        assert_eq!(t.active_on(YOU).count(), 6);
        assert_eq!(count(&t, T0 + 5_000_000).map(|s| s.stacks), Some(5));
        t.feed(T0 + 5_000_000, OPCODE_BUFF_REMOVE, &remove(YOU, &[100, 101, 102, 103, 104]));
        assert_eq!(count(&t, T0 + 5_000_000).map(|s| s.stacks), Some(1));
    }

    #[test]
    fn one_left_from_before_doesnt_count() {
        let mut t = EffectTracker::default();
        // An instance whose remove was missed: the hits after it don't tell it again.
        hit(&mut t, 0, 90, &[]);
        for (n, i) in [200u64, 201, 202].into_iter().enumerate() {
            let n = n as u64;
            let at = T0 + 8_000_000 + n * 100_000;
            let ends = SERVER_MS + 8_000 + n * 100 + 15_000;
            t.feed(at, OPCODE_BUFF_APPLY, &message(true, YOU, i, INSIGNIA, 15_000, ends, YOU));
            for before in 200..i {
                t.feed(at, OPCODE_BUFF_ACTIVE, &message(false, YOU, before, INSIGNIA, 15_000, ends, YOU));
            }
        }
        // 9 s in, the old one still has 6 s, the three 14.2 s: three stacks.
        let now = T0 + 9_000_000;
        assert_eq!(t.active_on(YOU).count(), 4);
        let s = count(&t, now).unwrap();
        assert_eq!((s.stacks, s.ends_us, s.renewed_us), (3, T0 + 23_200_000, T0 + 8_200_000));
    }

    #[test]
    fn stacks_on_before_the_meter_started() {
        // First seen still active, all with the same end, one told with its length from
        // when it was first applied (9.3 s before): they are three stacks, ending when the
        // other two say.
        let mut t = EffectTracker::default();
        let ends = SERVER_MS + 15_000;
        for (i, said) in [(100u64, 24_300u64), (101, 15_000), (102, 15_000)] {
            t.feed(T0, OPCODE_BUFF_ACTIVE, &message(false, YOU, i, INSIGNIA, said, ends, YOU));
        }
        let s = count(&t, T0 + 1_000_000).unwrap();
        assert_eq!((s.stacks, s.ends_us, s.renewed_us), (3, T0 + 15_000_000, T0));
        // The next hit tells them all again: still together, ending 15 s from it.
        let ends = SERVER_MS + 2_000 + 15_000;
        t.feed(T0 + 2_000_000, OPCODE_BUFF_APPLY, &message(true, YOU, 103, INSIGNIA, 15_000, ends, YOU));
        for i in 100..103 {
            t.feed(T0 + 2_000_000, OPCODE_BUFF_ACTIVE, &message(false, YOU, i, INSIGNIA, 15_000, ends, YOU));
        }
        let s = count(&t, T0 + 3_000_000).unwrap();
        assert_eq!((s.stacks, s.ends_us, s.renewed_us), (4, T0 + 17_000_000, T0 + 2_000_000));
    }

    #[test]
    fn bloodlust_the_marker_and_others_insignia_dont_count() {
        let mut t = EffectTracker::default();
        hit(&mut t, 0, 100, &[]);
        hit(&mut t, 1, 101, &[100]);
        hit(&mut t, 2, 102, &[100, 101]);
        let ts = T0 + 2_000_000;
        // Bloodlust twice (7 s), the endless marker, and another Assassin's Insignia.
        t.feed(ts, OPCODE_BUFF_APPLY, &message(true, YOU, 300, BLOODLUST, 7_000, SERVER_MS + 9_000, YOU));
        t.feed(ts, OPCODE_BUFF_APPLY, &message(true, YOU, 301, BLOODLUST, 7_000, SERVER_MS + 9_000, YOU));
        t.feed(ts, OPCODE_BUFF_APPLY, &message(true, YOU, 302, MARKER, u64::MAX, u64::MAX, YOU));
        t.feed(ts, OPCODE_BUFF_APPLY, &message(true, YOU, 303, INSIGNIA, 15_000, SERVER_MS + 17_000, OTHER));
        assert_eq!(t.active_on(YOU).count(), 7);
        let s = count(&t, ts).unwrap();
        assert_eq!((s.stacks, s.ends_us), (3, T0 + 17_000_000));
        // Only effects that stack are counted.
        let on: Vec<&EffectSpan> = t.active_on(YOU).collect();
        assert_eq!(stack_count(&on, BLOODLUST, YOU, ts), None);
        assert_eq!(stack_count(&on, MARKER, YOU, ts), None);
        assert_eq!(stack_count(&on, INSIGNIA, OTHER, ts).map(|s| s.stacks), Some(1));
    }
}
