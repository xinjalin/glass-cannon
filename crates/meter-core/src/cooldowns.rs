//! Your skills' cooldowns.
//!
//! Casting a skill (`0x3802`) says how long until it can be cast again, and for skills
//! with charges how many are left and when the next one comes back. Later `0x3847`
//! messages change a skill's remaining time (a reset, or a reduction); 0 means ready.
//! Only your own casts count: the game sends `0x3847` for you alone.

use std::collections::HashMap;

use serde::Serialize;

use crate::cast::{parse_cast, parse_stop_cooldown, OPCODE_CAST, OPCODE_CAST_STOP, OPCODE_CHARGE_STOP};
use crate::protocol::read_varint;

/// Cooldowns changing: a varint count, then for each a u32 skill and a varint remaining
/// time in ms (0: ready).
pub const OPCODE_COOLDOWN: u16 = 0x3847;

/// Your skills, sent at login, on entering a dungeon and when you switch skill loadouts:
/// a u8 count, then entries of a tag, a u32 id and more by kind (not all of them skills).
/// The skills are the ids of a player skill's base form (`xxyy0000`), all of one class:
/// the loadout's, so of the stigmas only those it has equipped. Speccing or resetting a
/// stigma in the skill window doesn't send it again ([`OPCODE_STIGMA_ON`],
/// [`OPCODE_STIGMA_OFF`] change it).
pub const OPCODE_SKILL_LIST: u16 = 0x5100;

/// A stigma specced (put on, in the skill window) without a loadout switch: its u32 base id
/// first, then its levels (a u8 level and the u32 id each). Only yours.
pub const OPCODE_STIGMA_ON: u16 = 0x3907;

/// A stigma reset or unspecced (taken off): `00 00 02`, then its u32 base id (twice, a
/// `01` between). Only yours.
pub const OPCODE_STIGMA_OFF: u16 = 0x3844;

/// A player skill's base id (`xxyy0000`) at `at`, if that's what's there.
fn base_skill_at(p: &[u8], at: usize) -> Option<u32> {
    let v = u32::from_le_bytes(p.get(at..at + 4)?.try_into().ok()?);
    ((11_000_000..20_000_000).contains(&v) && v % 10_000 == 0).then_some(v)
}


/// The changes a `0x3847` tells: each skill and its remaining time in ms (0: ready). One
/// cut short gives those before the cut.
fn parse_changes(p: &[u8]) -> Vec<(u32, u32)> {
    let mut i = 0;
    let mut out = Vec::new();
    for _ in 0..read_varint(p, &mut i).unwrap_or(0).min(64) {
        let Some(skill) = p.get(i..i + 4).and_then(|b| b.try_into().ok()).map(u32::from_le_bytes) else { break };
        i += 4;
        let Some(ms) = read_varint(p, &mut i).and_then(|v| u32::try_from(v).ok()) else { break };
        out.push((skill, ms));
    }
    out
}

/// The base skill ids in a skill list, found by their shape: of the 8-digit ids with no
/// variant, the ones of the class most of them are.
pub fn parse_skill_list(p: &[u8]) -> Vec<u32> {
    let mut ids: Vec<u32> = p
        .windows(4)
        .map(|w| u32::from_le_bytes([w[0], w[1], w[2], w[3]]))
        .filter(|v| (11_000_000..20_000_000).contains(v) && v % 10_000 == 0)
        .collect();
    let mut by_class: HashMap<u32, usize> = HashMap::new();
    for v in &ids {
        *by_class.entry(v / 1_000_000).or_default() += 1;
    }
    let Some((&class, _)) = by_class.iter().max_by_key(|(c, n)| (**n, std::cmp::Reverse(**c))) else {
        return Vec::new();
    };
    ids.retain(|v| v / 1_000_000 == class);
    ids.sort_unstable();
    ids.dedup();
    ids
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Cooldown {
    /// The skill as cast (variants of a skill share its cooldown).
    skill: u32,
    ends_us: u64,
    duration_ms: u32,
    charges: Option<u8>,
}

/// A skill that isn't ready, as the cooldown window shows it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CooldownView {
    pub skill: u32,
    pub remaining_ms: u32,
    pub duration_ms: u32,
    /// Charges left, for skills that have them (it can still be cast while above 0).
    pub charges: Option<u8>,
}

#[derive(Debug, Default)]
pub struct Cooldowns {
    by_base: HashMap<u32, Cooldown>,
    /// Your skills, from the last skill list.
    known: Vec<u32>,
}

/// The skill a cooldown is kept under. A skill's variants (a chosen specialty changes the
/// last digits) share one cooldown. A Brawler's skill and its Rampage form are one button
/// in game and kept as one here too (see [`crate::classes::normal_form`]): whichever was
/// cast last is what's cooling. A Brawler's own recording (2026-12-18) settles that the
/// two share it: Ascending Blow pressed, its cooldown then reset by a change keyed by the
/// Rampage family (1915), and pressed again 2 s later; replayed this way, none of 10
/// fights had a press while its button was cooling, and kept apart, 5 of them did.
pub fn base(skill: u32) -> u32 {
    let skill = crate::classes::normal_form(skill);
    skill - skill % 10_000
}

impl Cooldowns {
    /// Feeds one game message; `me` is your entity, when known.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, payload: &[u8], me: Option<u64>) {
        match opcode {
            OPCODE_CAST => {
                let Some(c) = parse_cast(payload) else { return };
                if me != Some(c.caster) {
                    return;
                }
                let (ms, charges) = match c.charges {
                    // Charges left: castable now, the next one comes back in `recharge`.
                    Some((left, recharge)) if left > 0 => (recharge, Some(left)),
                    Some((_, recharge)) => (c.cooldown_ms.max(recharge), Some(0)),
                    None => (c.cooldown_ms, None),
                };
                if ms == 0 {
                    // A cast that starts no cooldown leaves a running one alone. A skill's
                    // later parts come as casts of their own, variants of the same skill
                    // with no cooldown, after the cast that started it: Hellfire's hits a
                    // fifth of a second on, Delayed Explosion's blast four seconds on.
                    // Taken as "ready", Hellfire showed ready until its next cooldown
                    // message (3 s), and Delayed Explosion for the rest of its 19 s.
                    // (A reset comes as a cooldown message; charges say so themselves.)
                    if charges.is_some() {
                        self.by_base.remove(&base(c.skill));
                    }
                    return;
                }
                self.by_base.insert(
                    base(c.skill),
                    Cooldown { skill: c.skill, ends_us: ts_us + u64::from(ms) * 1000, duration_ms: ms, charges },
                );
            }
            // A cast you stopped, or a charge you let go, can start the skill's cooldown.
            OPCODE_CAST_STOP | OPCODE_CHARGE_STOP => {
                let Some((caster, skill, ms)) = parse_stop_cooldown(payload) else { return };
                if me != Some(caster) || ms == 0 {
                    return;
                }
                self.by_base.insert(base(skill), Cooldown { skill, ends_us: ts_us + u64::from(ms) * 1000, duration_ms: ms, charges: None });
            }
            OPCODE_SKILL_LIST => {
                let skills = parse_skill_list(payload);
                if !skills.is_empty() {
                    self.known = skills;
                }
            }
            // A stigma put on or taken off in the skill window: the list changed without
            // being sent again. Only once there is a list (a stigma alone isn't your
            // skills), and only your class's.
            OPCODE_STIGMA_ON | OPCODE_STIGMA_OFF => {
                let at = if opcode == OPCODE_STIGMA_ON { 0 } else { 3 };
                let Some(skill) = base_skill_at(payload, at) else { return };
                let Some(first) = self.known.first() else { return };
                if first / 1_000_000 != skill / 1_000_000 {
                    return;
                }
                if opcode == OPCODE_STIGMA_OFF {
                    self.known.retain(|s| *s != skill);
                } else if let Err(i) = self.known.binary_search(&skill) {
                    self.known.insert(i, skill);
                }
            }
            OPCODE_COOLDOWN => {
                for (skill, ms) in parse_changes(payload) {
                    if ms == 0 {
                        self.by_base.remove(&base(skill));
                        continue;
                    }
                    let e = self.by_base.entry(base(skill)).or_insert(Cooldown {
                        skill,
                        ends_us: 0,
                        duration_ms: ms,
                        charges: None,
                    });
                    e.ends_us = ts_us + u64::from(ms) * 1000;
                    e.duration_ms = e.duration_ms.max(ms);
                }
            }
            _ => {}
        }
    }

    /// Skills not ready at `now_us`, soonest first.
    pub fn active(&self, now_us: u64) -> Vec<CooldownView> {
        let mut out: Vec<CooldownView> = self
            .by_base
            .values()
            .filter(|c| c.ends_us > now_us)
            .map(|c| CooldownView {
                skill: c.skill,
                remaining_ms: ((c.ends_us - now_us) / 1000) as u32,
                duration_ms: c.duration_ms,
                charges: c.charges,
            })
            .collect();
        out.sort_by_key(|c| (c.remaining_ms, c.skill));
        out
    }

    /// Your skills (base ids), if the game has sent their list since the meter started.
    pub fn known(&self) -> &[u32] {
        &self.known
    }

    /// The skills you've cast since the meter started (base ids), whether ready now or not.
    pub fn cast_skills(&self) -> impl Iterator<Item = u32> + '_ {
        self.by_base.keys().copied()
    }

    /// Forgets the cooldowns, not the skill list: a login sends the list just before your
    /// character, which is what clears this.
    pub fn clear(&mut self) {
        self.by_base.clear();
    }
}

/// The shortest cooldown of a cast that's kept for the party cooldowns. A skill's later
/// parts come as casts of their own, some with a cooldown of their own of a second or so
/// (Divine Aura's 0.6 s): kept, one would cut the skill's real cooldown short. Of 14,404
/// casts in our recordings that came while the same skill of theirs was still cooling,
/// 12,342 were under this, and none of the rest under half of what was running.
pub const PARTY_SHORTEST_MS: u32 = 5_000;

/// A party member's effects changing: varint entity, varint count, then so many u32
/// effects. With one effect it has just been put on them; with several (or none) it's all
/// that's on them, sent as they come back to your side. Sent for your whole party wherever
/// they are, unlike their casts (`0x3802`), which come only for those in view.
pub const OPCODE_PARTY_EFFECT: u16 = 0x920e;

/// How long until a party member can use a skill again: a u8 1, varint entity, u32 skill,
/// varint ms. In our recordings only ever Summon Resurrection, 43 times: 41 up to 2.06 s after
/// its cast (and by as much under the cooldown that cast said, while they still did), and two
/// with no cast in view. The one cooldown of somebody else's the game still says.
pub const OPCODE_PARTY_COOLDOWN: u16 = 0x9321;

/// Effects that say a player has just used a skill, by the skill's family (an effect's first
/// four digits) and the effect's part (its last two): what a skill puts on its own caster
/// alone, as it's cast. Read off our recordings (27 of them, 2026-12-30), for skills of 15 s
/// and more: every time one of these was put on anyone in view (`0x382a`, 10 times at least
/// each), it was by themselves (but for [`PLAIN_SALVATION`], seen since), and 98 % and more of
/// each had their cast of the skill beside it. What isn't here can't say who used it: Nezekan's
/// Shield lands on the whole party, and Ruinous Blow's comes again while the skill's still
/// cooling. Those of skills with charges are here too: nobody
/// else's charges are said any more, by a cast either (see [`CastCooldowns::pressed`]).
const OWN_CAST_EFFECTS: [(u32, u32); 34] = [
    (1111, 1),  // Focused Block
    (1119, 71), // Leaping Slam
    (1125, 1),  // Zikel's Blessing
    (1139, 81), // Rage Burst
    (1140, 1),  // Lunge Stance
    (1207, 71), // Doom Shield
    (1211, 1),  // Shield of Protection
    (1223, 1),  // Noble Armor
    (1231, 71), // Empyrean Lord's Punishment
    (1235, 1),  // Warding Strike (but see OTHERS_TOO)
    (1245, 1),  // Battlefield Banner
    (1308, 1),  // Evasion Stance
    (1331, 1),  // Illusive Clone
    (1339, 1),  // Swift Contract
    (1422, 1),  // Bow of Blessing
    (1431, 1),  // Vaizel's Authority
    (1438, 1),  // Supporting Fire
    (1511, 1),  // Winter's Shackles
    (1516, 1),  // Steel Barrier
    (1531, 1),  // Wish of Concentration
    (1540, 1),  // Element Enhancement
    (1637, 2),  // Flame Blessing
    (1637, 3),
    (1637, 4),
    (1637, 5),
    (1716, 1),  // Benevolence
    (1727, 1),  // Salvation
    (1740, 71), // Earth Punishment
    (1743, 1),  // Prayer of Amplification
    (1744, 1),  // Noble Aura
    (1814, 1),  // Focused Defense
    (1825, 1),  // Power of the Storm
    (1829, 71), // Spinning Strike
    (1842, 1),  // Guardian Blessing
];

/// The one effect that looks like its neighbours in [`OWN_CAST_EFFECTS`] and isn't: Warding
/// Strike's with its fifth specialty goes to the others in the party (143 of 143).
const OTHERS_TOO: u32 = 123_500_501;

/// Salvation's effect without a specialty of its own: a Cleric's own as they use it, and with
/// its third specialty another member's too, who hasn't used anything. (Both seen: 3 times
/// their own, 2026-12-18; once another's, 50 ms before the Cleric's, 2027-01-01.)
const PLAIN_SALVATION: u32 = 172_700_001;
const SALVATION: u32 = 17_270_000;

/// Another member's [`PLAIN_SALVATION`] and the Salvation it came of are within this long of
/// each other.
const GIVEN_WITHIN_US: u64 = 500_000;

/// A cast and its effect come within this long of each other (0.4 s at most in our
/// recordings, either one first).
const SAME_USE_US: u64 = 2_000_000;

/// A cast and what the game says of its cooldown ([`OPCODE_PARTY_COOLDOWN`]) come within this
/// long of each other (2.06 s at most in our recordings).
const TOLD_WITHIN_US: u64 = 5_000_000;

/// The skill (as cast) that whoever `effect` was just put on has used, when it says so (see
/// [`OWN_CAST_EFFECTS`]).
pub fn cast_behind(effect: u32) -> Option<u32> {
    (effect != OTHERS_TOO && OWN_CAST_EFFECTS.contains(&(effect / 100_000, effect % 100))).then_some(effect / 10)
}

/// `0x920e` with one effect: who it's on, and the effect.
pub fn parse_party_effect(p: &[u8]) -> Option<(u64, u32)> {
    let mut i = 0;
    let who = read_varint(p, &mut i)?;
    if read_varint(p, &mut i)? != 1 {
        return None;
    }
    Some((who, u32::from_le_bytes(p.get(i..i + 4)?.try_into().ok()?)))
}

/// `0x9321`: who, their skill, and how long until they can use it again (ms).
pub fn parse_party_cooldown(p: &[u8]) -> Option<(u64, u32, u32)> {
    let mut i = 1;
    if *p.first()? != 1 {
        return None;
    }
    let who = read_varint(p, &mut i)?;
    let skill = u32::from_le_bytes(p.get(i..i + 4)?.try_into().ok()?);
    i += 4;
    Some((who, skill, u32::try_from(read_varint(p, &mut i)?).ok()?))
}

/// A player's skill, as last used.
#[derive(Debug, Clone, Copy)]
struct Used {
    /// As cast.
    skill: u32,
    used_us: u64,
    ends_us: u64,
    /// The longest cooldown it has come with, and the last (0: it has never come with one).
    duration_ms: u32,
    last_ms: u32,
    /// How many charges it had left, if it has them: with some, what's running is the next
    /// one's time, and it can be used all the same.
    charges: Option<u8>,
}

/// The cooldowns of everyone's skills, for the party cooldowns. Your own casts say how long
/// they are, and the game tells you as they change. Of the others' the game says only that
/// they were cast: since the evening of 2026-12-30 everyone else's cast (`0x3802`) comes with
/// a cooldown of 0 and no charges, where it used to say both (299 casts recorded by their
/// caster and by another player, 2027-01-01: 28 say one to their caster, none to the other).
/// So for them a press starts it ([`CastCooldowns::pressed`]), out of view what their skill
/// put on them does ([`cast_behind`]), and how long it is the game's data has to say.
#[derive(Debug, Default)]
pub struct CastCooldowns {
    /// (caster, base skill) -> its last use.
    by_cast: HashMap<(u64, u32), Used>,
    /// The last Salvation known to be its user's own: when, and whose.
    salvation: Option<(u64, u64)>,
    /// The last one counted by [`PLAIN_SALVATION`] alone: when, whose, and their last use
    /// before it, for when it turns out to have been given to them.
    unsure: Option<(u64, u64, Option<Used>)>,
}

/// One of a player's skills: ready (`remaining_ms` 0) or how long left.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CasterCooldown {
    pub entity: u64,
    pub skill: u32,
    pub remaining_ms: u32,
    /// The longest cooldown it has been cast with (0: see `since_ms`).
    pub duration_ms: u32,
    /// Used so long ago, and how long its cooldown is has never been said (as with anyone
    /// but you), so `remaining_ms` is 0 too. The game's data has to say.
    pub since_ms: Option<u32>,
    /// How many charges are left while the next comes back (`remaining_ms`): above 0, it can
    /// be used now. None: it has none, or that hasn't been said, or none is on its way.
    pub charges: Option<u8>,
    /// When it was last used, and the cooldown it last came with (0: none seen).
    pub used_us: u64,
    pub last_ms: u32,
}

impl CasterCooldown {
    /// The same skill of the same player, known under two entities: the later use counts,
    /// whatever is left of the other. One whose length was never said is as long as the
    /// other's last.
    pub fn with(self, other: Self) -> Self {
        let (mut later, earlier) = if other.used_us > self.used_us { (other, self) } else { (self, other) };
        if let (Some(since), true) = (later.since_ms, earlier.last_ms > 0) {
            later.since_ms = None;
            later.last_ms = earlier.last_ms;
            later.remaining_ms = earlier.last_ms.saturating_sub(since);
        }
        later.duration_ms = later.duration_ms.max(earlier.duration_ms);
        later
    }
}

impl CastCooldowns {
    /// A cast that says its cooldown (one under [`PARTY_SHORTEST_MS`] isn't kept). `charges`:
    /// a skill's that has them, how many are left and how long until the next.
    pub fn cast(&mut self, ts_us: u64, caster: u64, skill: u32, cooldown_ms: u32, charges: Option<(u8, u32)>) {
        let ms = cooldown_ms.max(charges.map_or(0, |(_, recharge)| recharge));
        if ms < PARTY_SHORTEST_MS && charges.is_none() {
            return;
        }
        let longest = self.by_cast.get(&(caster, base(skill))).map_or(0, |e| e.duration_ms);
        let ends_us = ts_us + u64::from(ms) * 1000;
        self.by_cast.insert((caster, base(skill)), Used { skill, used_us: ts_us, ends_us, duration_ms: longest.max(ms), last_ms: ms, charges: charges.map(|(left, _)| left) });
        if base(skill) == SALVATION {
            self.salvation_by(ts_us, caster);
        }
    }

    /// Someone else's press of a skill, which says no cooldown: it starts again, as long as it
    /// last was, if that was ever said. While one still runs as well: the time it runs by is
    /// the data's, longer than most players' (or they'd a charge left).
    pub fn pressed(&mut self, ts_us: u64, caster: u64, skill: u32) {
        self.starts(ts_us, caster, skill);
        if base(skill) == SALVATION {
            self.salvation_by(ts_us, caster);
        }
    }

    fn starts(&mut self, ts_us: u64, caster: u64, skill: u32) {
        let e = self.by_cast.entry((caster, base(skill))).or_insert(Used { skill, used_us: 0, ends_us: 0, duration_ms: 0, last_ms: 0, charges: None });
        *e = Used { skill, used_us: ts_us, ends_us: ts_us + u64::from(e.last_ms) * 1000, charges: None, ..*e };
    }

    /// A party member's cooldown as the game tells it ([`OPCODE_PARTY_COOLDOWN`]), just after
    /// they used the skill: how long is left, and by when that was how long it is.
    pub fn told(&mut self, ts_us: u64, who: u64, skill: u32, left_ms: u32) {
        let e = self.by_cast.entry((who, base(skill))).or_insert(Used { skill, used_us: 0, ends_us: 0, duration_ms: 0, last_ms: 0, charges: None });
        if e.used_us == 0 || ts_us.saturating_sub(e.used_us) > TOLD_WITHIN_US {
            // Out of view: used just now.
            e.used_us = ts_us;
        }
        e.last_ms = left_ms.saturating_add((ts_us.saturating_sub(e.used_us) / 1000) as u32);
        e.duration_ms = e.duration_ms.max(e.last_ms);
        e.ends_us = ts_us + u64::from(left_ms) * 1000;
    }

    /// Your own cooldowns changing (`0x3847`): resets, reductions, and those running when the
    /// game first tells you.
    pub fn changed(&mut self, ts_us: u64, me: u64, payload: &[u8]) {
        for (skill, ms) in parse_changes(payload).into_iter().filter(|(s, _)| crate::classes::class_code_of_skill(*s).is_some()) {
            let key = (me, base(skill));
            if ms == 0 {
                // Ready again. (One never seen used is no use of it.)
                if let Some(e) = self.by_cast.get_mut(&key) {
                    e.ends_us = ts_us;
                }
                continue;
            }
            let e = self.by_cast.entry(key).or_insert(Used { skill, used_us: ts_us, ends_us: 0, duration_ms: 0, last_ms: 0, charges: None });
            e.duration_ms = e.duration_ms.max(ms);
            // (With a charge left, the next one's time.)
            e.ends_us = ts_us + u64::from(ms) * 1000;
        }
    }

    /// An effect put on a party member, `who`: when it says they've just used a skill (see
    /// [`cast_behind`]) and their cast wasn't seen, its cooldown starts, as long as it was
    /// last time. (Still cooling, it had been reset, which the game says to nobody else:
    /// every one of these effects that came with its wearer in view, 1,074 in our recordings,
    /// had their cast beside it, so one without is a use out of view.)
    pub fn party_effect(&mut self, ts_us: u64, who: u64, effect: u32) {
        let Some(skill) = cast_behind(effect) else { return };
        let last = self.by_cast.get(&(who, base(skill))).copied();
        if last.is_some_and(|e| ts_us.saturating_sub(e.used_us) < SAME_USE_US) {
            return;
        }
        if effect == PLAIN_SALVATION {
            match self.salvation.filter(|(at, _)| ts_us.saturating_sub(*at) <= GIVEN_WITHIN_US) {
                Some((_, by)) if by != who => return,
                Some(_) => {}
                None => self.unsure = Some((ts_us, who, last)),
            }
        }
        self.starts(ts_us, who, skill);
    }

    /// An effect put on anyone, you too, and who by if that's said (`0x382a`, in view): whose
    /// Salvation it is, if it's one's. To be told before [`CastCooldowns::party_effect`].
    pub fn put_on(&mut self, ts_us: u64, on: u64, effect: u32, by: Option<u64>) {
        if cast_behind(effect).is_some_and(|s| base(s) == SALVATION) {
            // (Only the plain one is ever given: one with a specialty is its wearer's own.)
            if let Some(by) = by.or((effect != PLAIN_SALVATION).then_some(on)) {
                self.salvation_by(ts_us, by);
            }
        }
    }

    /// `by` has used Salvation, for certain: one counted for somebody else a moment ago, by its
    /// plain effect alone, was given to them by it, so it's taken back.
    fn salvation_by(&mut self, ts_us: u64, by: u64) {
        self.salvation = Some((ts_us, by));
        let Some((at, who, before)) = self.unsure.take() else { return };
        if who != by && ts_us.saturating_sub(at) <= GIVEN_WITHIN_US {
            match before {
                Some(e) => self.by_cast.insert((who, SALVATION), e),
                None => self.by_cast.remove(&(who, SALVATION)),
            };
        }
    }

    /// The skills of those `keep` lets through, by caster then longest cooldown first.
    pub fn of(&self, now_us: u64, keep: impl Fn(u64) -> bool) -> Vec<CasterCooldown> {
        let mut out: Vec<CasterCooldown> = self
            .by_cast
            .iter()
            .filter(|((caster, _), _)| keep(*caster))
            .map(|((caster, _), c)| CasterCooldown {
                entity: *caster,
                skill: c.skill,
                remaining_ms: (c.ends_us.saturating_sub(now_us) / 1000) as u32,
                duration_ms: c.duration_ms,
                since_ms: (c.duration_ms == 0).then(|| u32::try_from(now_us.saturating_sub(c.used_us) / 1000).unwrap_or(u32::MAX)),
                charges: c.charges.filter(|_| c.ends_us > now_us),
                used_us: c.used_us,
                last_ms: c.last_ms,
            })
            .collect();
        out.sort_by_key(|c| (c.entity, std::cmp::Reverse(c.duration_ms), c.skill));
        out
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
    }

    const S: u64 = 1_000_000;

    /// A cast by `caster` of `skill` with a cooldown, as `0x3802` lays it out (no target
    /// position, attack speed 0).
    fn cast_of(caster: u64, skill: u32, cooldown_ms: u32) -> Vec<u8> {
        use crate::protocol::tests::encode_varint;
        let mut p = encode_varint(caster);
        p.push(0);
        p.extend(skill.to_le_bytes());
        p.extend([1, 0]);
        p.extend(encode_varint(caster));
        p.extend(0f32.to_le_bytes());
        p.extend([0, 0]);
        p.extend(encode_varint(u64::from(cooldown_ms)));
        p
    }

    #[test]
    fn a_brawlers_rampage_form_is_its_skills_cooldown() {
        let me = Some(700);
        let mut c = Cooldowns::default();
        // Ascending Blow cast in Rampage (family 1915): the cooldown of Ascending Blow
        // (1916), shown as what was cast.
        c.feed(S, OPCODE_CAST, &cast_of(700, 19_150_240, 9_250), me);
        assert_eq!(c.active(S).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(19_150_240, 9_250)]);
        assert_eq!(c.cast_skills().collect::<Vec<_>>(), [19_160_000]);
        assert_eq!(base(c.active(S)[0].skill), 19_160_000);
        // Cast again out of Rampage: the same cooldown, not a second one.
        c.feed(12 * S, OPCODE_CAST, &cast_of(700, 19_160_240, 30_000), me);
        assert_eq!(c.active(12 * S).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(19_160_240, 30_000)]);
        // Everyone's casts, for the party window: one skill a caster, too.
        let mut all = CastCooldowns::default();
        all.cast(S, 9, 19_280_030, 84_150, None);
        all.cast(S, 9, 19_150_240, 25_000, None);
        all.cast(2 * S, 9, 19_160_240, 30_000, None);
        assert_eq!(all.of(2 * S, |_| true).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(19_280_030, 83_150), (19_160_240, 30_000)]);
    }

    #[test]
    fn casts_start_cooldowns_and_updates_change_them() {
        let mut c = Cooldowns::default();
        // Your Recuperation (11792): one charge left, the next back in 14.4 s.
        c.feed(S, OPCODE_CAST, &hex("90 5c 0c b8 7d 14 01 92 00 90 5c 8b 70 e9 c2 96 56 01 00 01 c0 70"), Some(11792));
        let r = &c.active(S)[0];
        assert_eq!((r.skill, r.remaining_ms, r.charges), (18_120_120, 14_400, Some(1)));
        // Someone else's cast doesn't count.
        c.feed(S, OPCODE_CAST, &hex("90 5c 0c b8 7d 14 01 92 00 90 5c 8b 70 e9 c2 96 56 01 00 01 c0 70"), Some(3199));
        assert_eq!(c.active(S).len(), 1);
        // From the Vakron capture: skill 18290000 has 18.05 s left.
        c.feed(2 * S, OPCODE_COOLDOWN, &hex("01 50 15 17 01 82 8d 01"), Some(11792));
        let v = c.active(2 * S);
        assert_eq!(v.iter().map(|c| (c.skill, c.remaining_ms)).collect::<Vec<_>>(), [(18_120_120, 13_400), (18_290_000, 18_050)]);
        // Ready again.
        c.feed(3 * S, OPCODE_COOLDOWN, &hex("01 50 15 17 01 00"), Some(11792));
        assert_eq!(c.active(3 * S).len(), 1);
        assert!(c.active(20 * S).is_empty());
    }

    /// From a Sorcerer's capture (2026-11-30, entity 560): the cast that starts the
    /// cooldown, then the skill's later part as a cast of its own with none.
    #[test]
    fn a_skills_later_parts_dont_end_its_cooldown() {
        let me = Some(560);
        let mut c = Cooldowns::default();
        // Hellfire: 42.4 s; its hits follow 0.2 s and 0.36 s on, as casts with no cooldown.
        c.feed(S, OPCODE_CAST, &hex("b0 04 00 9b cc e5 00 01 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 a0 cb 02"), me);
        assert_eq!(c.active(S).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(15_060_123, 42_400)]);
        c.feed(S + 200_000, OPCODE_CAST, &hex("b0 04 00 3d cc e5 00 02 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 00"), me);
        c.feed(S + 360_000, OPCODE_CAST, &hex("b0 04 00 3d cc e5 00 06 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 00"), me);
        assert_eq!(c.active(S + 400_000).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(15_060_123, 42_000)]);
        // Delayed Explosion: 18.85 s; its blast comes 4.4 s on.
        c.feed(10 * S, OPCODE_CAST, &hex("b0 04 00 d4 c3 e9 00 43 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 ce 6a 01 a2 93 01"), me);
        c.feed(10 * S + 4_440_000, OPCODE_CAST, &hex("b0 04 00 c7 c3 e9 00 63 00 f6 dc 01 89 c8 29 43 ce 6a 01 00"), me);
        let now = c.active(15 * S);
        assert_eq!(now.iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(15_320_020, 13_850), (15_060_123, 28_400)]);
        // A cooldown message still ends one (a reset), and it runs out by itself.
        c.feed(16 * S, OPCODE_COOLDOWN, &hex("01 20 cc e5 00 00"), me);
        assert_eq!(c.active(16 * S).iter().map(|v| v.skill).collect::<Vec<_>>(), [15_320_020]);
        assert!(c.active(30 * S).is_empty());
        // A skill with no cooldown at all isn't one that's cooling.
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_CAST, &hex("b0 04 00 3d cc e5 00 02 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 00"), me);
        assert!(c.active(S).is_empty());
    }

    #[test]
    fn a_charge_let_go_starts_its_cooldown() {
        let mut c = Cooldowns::default();
        // You (11792) let go of a charged skill: 12 s.
        let mut p = vec![0x90, 0x5c, 0, 0];
        p.extend(14_300_000u32.to_le_bytes());
        p.extend([0xe0, 0x5d]);
        c.feed(S, OPCODE_CHARGE_STOP, &p, Some(11792));
        assert_eq!(c.active(S)[0].remaining_ms, 12_000);
        // Someone else's doesn't count.
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_CHARGE_STOP, &p, Some(3199));
        assert!(c.active(S).is_empty());
    }

    #[test]
    fn your_skill_list() {
        // Entering Vakron Sky Island: a Chanter's 30 skills.
        let p = hex(include_str!("../testdata/skill-list.hex"));
        let skills = parse_skill_list(&p);
        assert_eq!(skills.len(), 30);
        assert!(skills.iter().all(|s| s / 1_000_000 == 18 && s % 10_000 == 0));
        assert!(skills.contains(&18_120_000) && skills.contains(&18_290_000));
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_SKILL_LIST, &p, None);
        assert_eq!(c.known(), &skills[..]);
        assert!(parse_skill_list(&[0, 1, 2]).is_empty());
    }

    #[test]
    fn stigmas_put_on_and_taken_off_change_the_list() {
        // A Chanter in the skill window, no loadout switch: Guardian Blessing reset, then
        // Marchutan's Wrath specced, then unspecced, then Guardian Blessing specced again.
        const BLESSING: u32 = 18_420_000;
        const WRATH: u32 = 18_330_000;
        const SPRINT: u32 = 18_160_000;
        let off_blessing = hex("00 00 02 20 11 19 01 01 20 11 19 01 00 01 02 0f 00");
        let on_wrath = hex("90 b1 17 01 05 01 9a b1 17 01 02 a4 b1 17 01 03 ae b1 17 01 04 b8 b1 17 01 05 00 00 00 00");
        let off_wrath = hex("00 00 02 90 b1 17 01 01 90 b1 17 01 00 01 02 0f 00");
        let on_blessing = hex("20 11 19 01 05 01 2a 11 19 01 02 34 11 19 01 03 3e 11 19 01 04 48 11 19 01 05 00 00 00 00");

        let mut c = Cooldowns::default();
        // Before any skill list, a stigma alone isn't taken for your skills.
        c.feed(S, OPCODE_STIGMA_ON, &on_wrath, None);
        assert!(c.known().is_empty());
        c.feed(S, OPCODE_SKILL_LIST, &hex(include_str!("../testdata/skill-list-stigma-swap.hex")), None);
        assert!(c.known().contains(&BLESSING) && c.known().contains(&SPRINT) && !c.known().contains(&WRATH));
        let others = c.known().len();
        c.feed(S, OPCODE_STIGMA_OFF, &off_blessing, None);
        assert!(!c.known().contains(&BLESSING));
        c.feed(S, OPCODE_STIGMA_ON, &on_wrath, None);
        assert!(c.known().contains(&WRATH));
        assert_eq!(c.known().len(), others);
        c.feed(S, OPCODE_STIGMA_OFF, &off_wrath, None);
        c.feed(S, OPCODE_STIGMA_ON, &on_blessing, None);
        c.feed(S, OPCODE_STIGMA_ON, &on_blessing, None);
        assert!(c.known().contains(&BLESSING) && c.known().contains(&SPRINT) && !c.known().contains(&WRATH));
        assert_eq!(c.known().len(), others);
        assert!(c.known().windows(2).all(|w| w[0] < w[1]));
        // Another class's skill (or something else) changes nothing.
        c.feed(S, OPCODE_STIGMA_ON, &hex("20 11 19 02 00"), None);
        c.feed(S, OPCODE_STIGMA_OFF, &hex("00 00"), None);
        assert_eq!(c.known().len(), others);
    }

    #[test]
    fn a_loadout_switch_sends_its_skills() {
        // Switching skill loadouts (a Chanter, loadouts 2 and 3): the list again, with that
        // loadout's stigmas and no others.
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_SKILL_LIST, &hex(include_str!("../testdata/skill-list-loadout2.hex")), None);
        // Impeding Authority, Power of the Storm, Marchutan's Wrath, Guardian Blessing.
        for stigma in [18_240_000, 18_250_000, 18_330_000, 18_420_000] {
            assert!(c.known().contains(&stigma), "{stigma}");
        }
        assert!(!c.known().contains(&18_160_000) && !c.known().contains(&18_140_000));
        c.feed(S, OPCODE_SKILL_LIST, &hex(include_str!("../testdata/skill-list-loadout3.hex")), None);
        // Focused Defense, Sprint Mantra, Undefeated Mantra, Guardian Blessing.
        for stigma in [18_140_000, 18_160_000, 18_190_000, 18_420_000] {
            assert!(c.known().contains(&stigma), "{stigma}");
        }
        assert!(!c.known().contains(&18_240_000) && !c.known().contains(&18_330_000));
    }

    #[test]
    fn party_members_long_cooldowns() {
        let mut c = CastCooldowns::default();
        // From Vakron: a Cleric's Summon Resurrection (112 s), a short skill (not kept).
        c.cast(S, 9268, 17_390_000, 111_950, None);
        c.cast(S, 9268, 17_060_000, 4_000, None);
        c.cast(2 * S, 4875, 12_450_000, 83_950, None);
        let v = c.of(60 * S, |e| e != 4875);
        assert_eq!(v, [CasterCooldown { entity: 9268, skill: 17_390_000, remaining_ms: 52_950, duration_ms: 111_950, since_ms: None, charges: None, used_us: S, last_ms: 111_950 }]);
        // Ready again: still listed, with nothing left.
        assert_eq!(c.of(200 * S, |_| true)[1].remaining_ms, 0);
    }

    /// (skill, left, out of, since) of everyone's.
    fn all(c: &CastCooldowns, now_us: u64) -> Vec<(u32, u32, u32, Option<u32>)> {
        c.of(now_us, |_| true).iter().map(|v| (v.skill, v.remaining_ms, v.duration_ms, v.since_ms)).collect()
    }

    #[test]
    fn a_shorter_skills_cooldown_is_kept_and_its_parts_are_not() {
        let mut c = CastCooldowns::default();
        // An 8 s cast is kept (a picked skill can be one); a part's 0.6 s cuts nothing short.
        c.cast(S, 9, 12_300_000, 8_000, None);
        c.cast(2 * S, 9, 12_300_000, 600, None);
        assert_eq!(all(&c, 3 * S), [(12_300_000, 6_000, 8_000, None)]);
        // A skill with charges: the next one's time, with one left to use and with none.
        let mut c = CastCooldowns::default();
        c.cast(S, 9, 11_110_000, 0, Some((1, 18_000)));
        assert_eq!((all(&c, 2 * S), left(&c, 2 * S)), (vec![(11_110_000, 17_000, 18_000, None)], vec![Some(1)]));
        c.cast(3 * S, 9, 11_110_000, 0, Some((0, 16_000)));
        assert_eq!((all(&c, 4 * S), left(&c, 4 * S)), (vec![(11_110_000, 15_000, 18_000, None)], vec![Some(0)]));
        // Back: ready, with nothing said of charges.
        assert_eq!((all(&c, 20 * S), left(&c, 20 * S)), (vec![(11_110_000, 0, 18_000, None)], vec![None]));
    }

    /// The charges left of everyone's skills, in the same order.
    fn left(c: &CastCooldowns, now_us: u64) -> Vec<Option<u8>> {
        c.of(now_us, |_| true).iter().map(|v| v.charges).collect()
    }

    #[test]
    fn someone_elses_press_starts_a_cooldown_nobody_says() {
        let mut c = CastCooldowns::default();
        c.pressed(S, 9, 18_170_040);
        assert_eq!(all(&c, 6 * S), [(18_170_040, 0, 0, Some(5_000))]);
        // Again before the data's time is up: from there.
        c.pressed(21 * S, 9, 18_170_040);
        assert_eq!(all(&c, 22 * S), [(18_170_040, 0, 0, Some(1_000))]);
        // Its effect just after is the same use.
        c.pressed(30 * S, 9, 18_140_020);
        c.party_effect(30 * S + 300_000, 9, 181_400_201);
        assert_eq!(all(&c, 31 * S)[0], (18_140_020, 0, 0, Some(1_000)));
        // One whose length was said once is as long again.
        c.cast(40 * S, 9, 17_390_031, 67_600, None);
        c.pressed(200 * S, 9, 17_390_031);
        assert_eq!(all(&c, 210 * S)[0], (17_390_031, 57_600, 67_600, None));
    }

    #[test]
    fn a_members_resurrection_cooldown_is_told() {
        // As sent (2027-01-01, the entity made up): 66.9 s left, 0.7 s after the cast, whose
        // caster was told 67.6 s.
        let told = parse_party_cooldown(&hex("01 09 ce 59 09 01 d4 8a 04")).unwrap();
        assert_eq!(told, (9, 17_390_030, 66_900));
        assert_eq!(parse_party_cooldown(&hex("02 09 ce 59 09 01 d4 8a 04")), None);
        assert_eq!(parse_party_cooldown(&hex("01 09 ce 59")), None);
        let (who, skill, left_ms) = told;
        let mut c = CastCooldowns::default();
        c.pressed(S, 9, 17_390_031);
        c.told(S + 700_000, who, skill, left_ms);
        assert_eq!(all(&c, 11 * S), [(17_390_031, 57_600, 67_600, None)]);
        assert_eq!(c.of(11 * S, |_| true)[0].used_us, S);
        // Out of view, with no cast: used then.
        c.told(300 * S, who, skill, left_ms);
        assert_eq!(all(&c, 300 * S), [(17_390_031, 66_900, 67_600, None)]);
        assert_eq!(c.of(300 * S, |_| true)[0].used_us, 300 * S);
        // And by someone never seen using it.
        let mut c = CastCooldowns::default();
        c.told(S, who, skill, left_ms);
        assert_eq!(all(&c, S), [(17_390_030, 66_900, 66_900, None)]);
    }

    #[test]
    fn your_own_cooldowns_follow_the_games_changes() {
        use crate::protocol::tests::encode_varint;
        let change = |skill: u32, ms: u32| {
            let mut p = vec![1];
            p.extend(skill.to_le_bytes());
            p.extend(encode_varint(ms.into()));
            p
        };
        let mut c = CastCooldowns::default();
        // Power of the Storm: cast, cut by 30 s, then reset.
        c.cast(S, 7, 18_250_020, 110_000, None);
        c.changed(11 * S, 7, &change(18_250_000, 70_000));
        assert_eq!(all(&c, 11 * S), [(18_250_020, 70_000, 110_000, None)]);
        c.changed(12 * S, 7, &change(18_250_000, 0));
        assert_eq!(all(&c, 12 * S), [(18_250_020, 0, 110_000, None)]);
        // One running since before the meter started; a reset of one never used is no use,
        // and what isn't a class's skill isn't one.
        c.changed(13 * S, 7, &change(18_290_000, 18_050));
        c.changed(13 * S, 7, &change(18_120_000, 0));
        c.changed(13 * S, 7, &change(1_000_001, 60_000));
        assert_eq!(all(&c, 14 * S), [(18_250_020, 0, 110_000, None), (18_290_000, 17_050, 18_050, None)]);
        // With a charge left, it's the next one's time that changes.
        c.cast(20 * S, 7, 18_140_000, 0, Some((1, 20_000)));
        c.changed(21 * S, 7, &change(18_140_000, 15_000));
        assert_eq!((all(&c, 21 * S)[1], left(&c, 21 * S)[1]), ((18_140_000, 15_000, 20_000, None), Some(1)));
    }

    #[test]
    fn a_party_members_effect_is_a_use_when_their_cast_wasnt_seen() {
        const BANNER: u32 = 124_500_301; // Battlefield Banner's, cast with its third specialty.
        assert_eq!(cast_behind(BANNER), Some(12_450_030));
        // On the whole party, and Warding Strike's that goes to the others: no telling whose.
        for effect in [123_200_002, 170_901_201, 123_500_501, 181_200_101, 182_500_411, 100_000_301, 1245] {
            assert_eq!(cast_behind(effect), None, "{effect}");
        }
        // Benevolence's, as recorded with its fourth specialty.
        assert_eq!(cast_behind(171_600_401), Some(17_160_040));
        // Skills with charges, whose casts say no more than their effects do.
        assert_eq!([111_100_001, 121_100_101, 130_800_001, 181_400_201].map(cast_behind), [Some(11_110_000), Some(12_110_010), Some(13_080_000), Some(18_140_020)]);
        let mut c = CastCooldowns::default();
        // Never seen cast: when, and not how long.
        c.party_effect(S, 9, BANNER);
        assert_eq!(all(&c, 31 * S), [(12_450_030, 0, 0, Some(30_000))]);
        // Cast in view, the effect a moment before it or after it: one use.
        c.party_effect(100 * S, 9, BANNER);
        c.cast(100 * S + 300_000, 9, 12_450_030, 80_000, None);
        c.party_effect(100 * S + 700_000, 9, BANNER);
        assert_eq!(all(&c, 101 * S + 300_000), [(12_450_030, 79_000, 80_000, None)]);
        // Then out of view: as long as the last time.
        c.party_effect(200 * S, 9, BANNER);
        assert_eq!(all(&c, 210 * S), [(12_450_030, 70_000, 80_000, None)]);
        // Again while it cools: it had been reset.
        c.party_effect(230 * S, 9, BANNER);
        assert_eq!(all(&c, 230 * S), [(12_450_030, 80_000, 80_000, None)]);
    }

    #[test]
    fn a_party_effect_alone_is_one_just_put_on() {
        assert_eq!(parse_party_effect(&hex("90 5c 01 6d c1 6b 07")), Some((11792, 124_502_381)));
        // Everything on someone coming back to your side, and nothing: not told apart.
        assert_eq!(parse_party_effect(&hex("90 5c 02 6d c1 6b 07 6d c1 6b 07")), None);
        assert_eq!(parse_party_effect(&hex("90 5c 00")), None);
        assert_eq!(parse_party_effect(&hex("90 5c 01 6d c1")), None);
    }
}
