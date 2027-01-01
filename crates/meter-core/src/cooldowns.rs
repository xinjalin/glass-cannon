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

/// A skill of yours with several uses: how many are there, and how long until the next comes
/// back. A u8 of flags, the u32 skill, [flag 1: u8 uses], [flag 2: varint ms]; what's left out
/// is 0. Sent for you alone, as one comes back (1,041 times in our recordings, always one more)
/// and as the time to the next changes (Power of the Storm on you). The next cast of the skill
/// agreed every time (1,035).
pub const OPCODE_USES: u16 = 0x3822;

/// The most uses there are (three) of the longest skill that has several (20 s) are all back
/// after this long without one.
const ALL_BACK_US: u64 = 60_000_000;

/// No more of somebody's presses are kept than this: only the last few say how many are out.
const PRESSES_KEPT: usize = 64;

/// The most uses anyone has of a skill, of those the party cooldowns can show (1: no more).
pub fn most_uses(skill: u32) -> u8 {
    match base(skill) / 10_000 {
        // Focused Block, Evasion Stance, Focused Defense, Radiant Recovery, Recuperation.
        1111 | 1308 | 1814 | 1712 | 1812 => 2,
        // Shield of Protection, a Brawler's Focused Block.
        1211 | 1935 => 3,
        _ => 1,
    }
}

/// How many uses a skill has, as the ID it was cast with says: the specialties its caster chose
/// are in there, in anyone's cast. None: nobody has more than one of it ([`most_uses`]).
///
/// A skill's ID names every specialty chosen; a stigma's only the highest, which has those
/// before it too, so any at all has the first, "+1 consecutive use". Radiant Recovery's second,
/// and the third use that Shield of Protection's and the Brawler's Focused Block's fourth give,
/// aren't in the game's text. Held against 3,042 casts that said, of 396 players and skills
/// (everyone's up to 2026-12-30, yours since): none had another number.
pub fn uses_of(skill: u32) -> Option<u8> {
    let chosen = skill % 10_000 / 10;
    let has = |spec: u32| [chosen / 100, chosen / 10 % 10, chosen % 10].contains(&spec);
    let more = match base(skill) / 10_000 {
        1111 | 1308 | 1814 => u8::from(chosen > 0),
        1211 | 1935 => u8::from(chosen > 0) + u8::from(chosen == 4),
        1712 => u8::from(has(2)),
        1812 => u8::from(has(1)),
        _ => return None,
    };
    Some(1 + more)
}

/// How a skill with several uses stands, by its presses (how long ago each was, in ms, the
/// oldest first), how many `uses` there are and its cooldown: how long until one comes back (ms;
/// 0: one has, since the last press), and how many are still to come back.
///
/// One clock a skill: the first use starts it, those after it leave it alone. As it ends, one
/// use comes back, and with more still out it starts over there and then. So the game has it:
/// each of 1,041 [`OPCODE_USES`] gave back one, within 50 ms of when that says for 1,006 of the
/// 1,037 whose clock had been told.
/// Where the next cast could tell this from each use coming back by its own press, it was this
/// 752 times of 756 (that way 449); from all coming back together, 671 of 681.
///
/// A press with none left means one was back sooner than the cooldown given: the next one's
/// clock started by then at the latest. So does one in the cooldown's last eighth: the one given
/// is the data's, and the real one was 0.87 of that in the middle for Focused Defense and
/// Recuperation. Without it, whoever had a use nobody saw and pressed each as it came back was
/// called ready nearly all the time. (Of 2,699 presses whose casts said, the number out was
/// right for 2,551 with it, 2,500 without; called ready too early 1.9 % of the time, not 2.8.)
pub fn uses_running(presses: &[u32], uses: u8, cooldown_ms: u32) -> (u32, u8) {
    let cooldown = i64::from(cooldown_ms);
    // Times are from now: what's past is below 0.
    let (mut out, mut next, mut back) = (0, 0, false);
    for (at, press) in presses.iter().map(|ago| (-i64::from(*ago), true)).chain([(0, false)]) {
        while out > 0 && next <= at {
            out -= 1;
            next += cooldown;
            back = true;
        }
        if press {
            let just_back = out > 0 && next - at <= cooldown / 8;
            if out == 0 || out >= uses || just_back {
                next = at + cooldown;
            }
            if !just_back {
                out = (out + 1).min(uses);
            }
            back = false;
        }
    }
    (if out > 0 && !back { u32::try_from(next).unwrap_or(0) } else { 0 }, out)
}

/// [`OPCODE_USES`]: the skill, how many uses are there, and how long until the next (ms).
fn parse_uses(p: &[u8]) -> Option<(u32, u8, u32)> {
    let flags = *p.first()?;
    let skill = u32::from_le_bytes(p.get(1..5)?.try_into().ok()?);
    let mut i = 5 + usize::from(flags & 1);
    let left = if flags & 1 != 0 { *p.get(5)? } else { 0 };
    let ms = if flags & 2 != 0 { u32::try_from(read_varint(p, &mut i)?).ok()? } else { 0 };
    Some((skill, left, ms))
}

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

/// An effect that comes before its cast does so by less than this (0.4 s at most, and twice in
/// 1,294: else the cast is first).
const EFFECT_FIRST_US: u64 = 500_000;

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
#[derive(Debug, Clone, Default)]
struct Used {
    /// As cast, or as its effect has it while no cast has been seen: an effect's ID often
    /// leaves out the specialties.
    skill: u32,
    used_us: u64,
    /// When it was last seen cast (0: never, only its effect).
    cast_us: u64,
    /// When its cooldown ends; of one with several uses, when the next comes back.
    ends_us: u64,
    /// The longest cooldown it has come with, and the last (0: it has never come with one).
    duration_ms: u32,
    last_ms: u32,
    /// How many uses they have ([`uses_of`], or as its casts said). None: one, or that isn't
    /// known, as only its plain effect has been seen.
    uses: Option<u8>,
    /// Where the game says how many uses are left (yours): how many are still to come back, and
    /// whether one has since the last press.
    out: u8,
    back: bool,
    /// Where it doesn't (anyone else's): when each of its uses was, the oldest first, since they
    /// last were all back, of a skill that can have several ([`uses_running`]).
    presses: Vec<u64>,
}

impl Used {
    /// The uses that have come back by now, where the game said how many were out: one as the
    /// clock ends, which then starts over for the next. (It says so itself just then,
    /// [`OPCODE_USES`]: this only has it in time.)
    fn come_back(&mut self, now_us: u64) {
        while self.out > 0 && self.ends_us <= now_us {
            self.out -= 1;
            self.back = true;
            self.ends_us += if self.out > 0 { u64::from(self.duration_ms) * 1000 } else { 0 };
        }
    }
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
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct CasterCooldown {
    pub entity: u64,
    pub skill: u32,
    pub remaining_ms: u32,
    /// The longest cooldown it has been cast with (0: see `since_ms`).
    pub duration_ms: u32,
    /// Used so long ago, and how long its cooldown is has never been said (as with anyone
    /// but you), so `remaining_ms` is 0 too. The game's data has to say.
    pub since_ms: Option<u32>,
    /// Of a skill its player has several uses of: how many are still to come back. Until the
    /// first of them is, since the last press, `remaining_ms` is its time, and then 0.
    pub running: u8,
    /// With `since_ms`, of a skill that can have several uses: how many they have (None: not
    /// known), and how long ago each was (ms, the oldest first), for [`uses_running`].
    pub uses: Option<u8>,
    pub presses: Vec<u32>,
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
        // The uses under either are theirs, as many as the later cast says they have.
        if later.uses.is_none() && earlier.uses.is_some() {
            later.uses = earlier.uses;
            later.skill = earlier.skill;
        }
        later.presses.extend(earlier.presses);
        later.presses.sort_unstable_by_key(|ago| std::cmp::Reverse(*ago));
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
        let (longest, had) = self.by_cast.get(&(caster, base(skill))).map_or((0, None), |e| (e.duration_ms, e.uses));
        let ends_us = ts_us + u64::from(ms) * 1000;
        // (One's just been used, so there's one more than are left at the least.)
        let uses = charges.map(|(left, _)| uses_of(skill).or(had).unwrap_or(1).max(left.saturating_add(1)));
        let out = uses.zip(charges).map_or(0, |(uses, (left, _))| uses - left);
        let used = Used { skill, used_us: ts_us, cast_us: ts_us, ends_us, duration_ms: longest.max(ms), last_ms: ms, uses: uses.or(uses_of(skill)), out, back: false, presses: Vec::new() };
        self.by_cast.insert((caster, base(skill)), used);
        if base(skill) == SALVATION {
            self.salvation_by(ts_us, caster);
        }
    }

    /// Someone else's press of a skill, which says no cooldown: it starts again, as long as it
    /// last was, if that was ever said. While one still runs as well: the time it runs by is
    /// the data's, longer than most players'. One with several uses has one fewer
    /// ([`uses_running`]).
    pub fn pressed(&mut self, ts_us: u64, caster: u64, skill: u32) {
        self.starts(ts_us, caster, skill, true);
        if base(skill) == SALVATION {
            self.salvation_by(ts_us, caster);
        }
    }

    /// A use of someone else's: `cast`, or else told by its effect.
    fn starts(&mut self, ts_us: u64, caster: u64, skill: u32, cast: bool) {
        let e = self.by_cast.entry((caster, base(skill))).or_default();
        if let Some(uses) = uses_of(skill) {
            // (Its effect came a moment before it: one use.)
            if !(cast && e.used_us != e.cast_us && ts_us.abs_diff(e.used_us) < EFFECT_FIRST_US) {
                // (Any later than this one are from before the PC's clock was put back.)
                e.presses.retain(|at| *at <= ts_us);
                if e.presses.last().is_some_and(|at| ts_us.saturating_sub(*at) >= ALL_BACK_US) {
                    e.presses.clear();
                }
                if e.presses.len() >= PRESSES_KEPT {
                    e.presses.remove(0);
                }
                e.presses.push(ts_us);
            }
            // An effect with a specialty in its ID says there are several; a plain one, nothing.
            if cast || (e.cast_us == 0 && uses > 1) {
                e.uses = Some(uses);
            }
        }
        if cast || e.cast_us == 0 {
            e.skill = skill;
        }
        if cast {
            e.cast_us = ts_us;
        }
        e.used_us = ts_us;
        e.ends_us = ts_us + u64::from(e.last_ms) * 1000;
        e.out = 0;
    }

    /// A party member's cooldown as the game tells it ([`OPCODE_PARTY_COOLDOWN`]), just after
    /// they used the skill: how long is left, and by when that was how long it is.
    pub fn told(&mut self, ts_us: u64, who: u64, skill: u32, left_ms: u32) {
        let e = self.by_cast.entry((who, base(skill))).or_insert(Used { skill, ..Used::default() });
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
                    e.out = 0;
                }
                continue;
            }
            let e = self.by_cast.entry(key).or_insert(Used { skill, used_us: ts_us, ..Used::default() });
            e.duration_ms = e.duration_ms.max(ms);
            // (Of one with several uses, until the next.)
            e.ends_us = ts_us + u64::from(ms) * 1000;
        }
    }

    /// Your uses of a skill that has several, as the game tells them ([`OPCODE_USES`]): one is
    /// back, with the next on its way or all there, or the next one's time has changed. One
    /// you've not been seen using isn't listed for it.
    pub fn uses_changed(&mut self, ts_us: u64, me: u64, payload: &[u8]) {
        // (Neither: none there and no time left, said once, 0.1 s before one was back.)
        let Some((skill, left, ms)) = parse_uses(payload).filter(|(_, left, ms)| *left > 0 || *ms > 0) else { return };
        let Some(e) = self.by_cast.get_mut(&(me, base(skill))) else { return };
        e.come_back(ts_us);
        let uses = e.uses.unwrap_or(1).max(left.saturating_add(u8::from(ms > 0)));
        let out = if ms > 0 { uses - left } else { 0 };
        // (As many as there were: only the time has changed.)
        if out != e.out {
            e.back = out < e.out;
        }
        e.uses = Some(uses);
        e.out = out;
        e.ends_us = ts_us + u64::from(ms) * 1000;
        e.duration_ms = e.duration_ms.max(ms);
    }

    /// An effect put on a party member, `who`: when it says they've just used a skill (see
    /// [`cast_behind`]) and their cast wasn't seen, its cooldown starts, as long as it was
    /// last time. (Still cooling, it had been reset, which the game says to nobody else:
    /// every one of these effects that came with its wearer in view, 1,074 in our recordings,
    /// had their cast beside it, so one without is a use out of view.)
    pub fn party_effect(&mut self, ts_us: u64, who: u64, effect: u32) {
        let Some(skill) = cast_behind(effect) else { return };
        let last = self.by_cast.get(&(who, base(skill))).cloned();
        // (One effect a use, so after another that came with no cast, it's another use of a
        // skill that can have several.)
        let same_use = |e: &Used| ts_us.abs_diff(e.used_us) < SAME_USE_US && (e.cast_us == e.used_us || most_uses(skill) == 1);
        if last.as_ref().is_some_and(same_use) {
            return;
        }
        if effect == PLAIN_SALVATION {
            match self.salvation.filter(|(at, _)| ts_us.saturating_sub(*at) <= GIVEN_WITHIN_US) {
                Some((_, by)) if by != who => return,
                Some(_) => {}
                None => self.unsure = Some((ts_us, who, last)),
            }
        }
        self.starts(ts_us, who, skill, false);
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
            .map(|((caster, _), c)| {
                let mut c = c.clone();
                c.come_back(now_us);
                (*caster, c)
            })
            .map(|(entity, c)| CasterCooldown {
                entity,
                skill: c.skill,
                remaining_ms: if c.out > 0 && c.back { 0 } else { (c.ends_us.saturating_sub(now_us) / 1000) as u32 },
                duration_ms: c.duration_ms,
                since_ms: (c.duration_ms == 0).then(|| u32::try_from(now_us.saturating_sub(c.used_us) / 1000).unwrap_or(u32::MAX)),
                // (One use: it's cooling or it isn't, and there's nothing to count.)
                running: if c.uses.is_some_and(|uses| uses > 1) { c.out } else { 0 },
                uses: c.uses,
                presses: c.presses.iter().map(|at| u32::try_from(now_us.saturating_sub(*at) / 1000).unwrap_or(u32::MAX)).collect(),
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
        assert_eq!(v, [CasterCooldown { entity: 9268, skill: 17_390_000, remaining_ms: 52_950, duration_ms: 111_950, used_us: S, last_ms: 111_950, ..Default::default() }]);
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
        // A skill with two uses: the next one's time, and how many are out.
        let mut c = CastCooldowns::default();
        let (one, two) = (|left| vec![(11_110_010, left, 18_000, None)], |n| vec![n]);
        c.cast(S, 9, 11_110_010, 0, Some((1, 18_000)));
        assert_eq!((all(&c, 2 * S), running(&c, 2 * S)), (one(17_000), two(1)));
        c.cast(3 * S, 9, 11_110_010, 0, Some((0, 16_000)));
        assert_eq!((all(&c, 4 * S), running(&c, 4 * S)), (one(15_000), two(2)));
        // One back: ready, with the other still out for a whole cooldown from then.
        assert_eq!((all(&c, 19 * S), running(&c, 19 * S)), (one(0), two(1)));
        assert_eq!((all(&c, 36 * S), running(&c, 36 * S)), (one(0), two(1)));
        assert_eq!((all(&c, 37 * S), running(&c, 37 * S)), (one(0), two(0)));
    }

    /// How many uses are out of everyone's skills, in the same order.
    fn running(c: &CastCooldowns, now_us: u64) -> Vec<u8> {
        c.of(now_us, |_| true).iter().map(|v| v.running).collect()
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
    fn a_casts_id_says_how_many_uses_there_are() {
        let all = |ids: &[u32]| ids.iter().map(|id| uses_of(*id)).collect::<Vec<_>>();
        // A stigma's has only the highest specialty: any at all has the first.
        for stigma in [11_110_000, 13_080_000, 18_140_000] {
            assert_eq!(all(&[stigma, stigma + 10, stigma + 20, stigma + 30, stigma + 40]), [1, 2, 2, 2, 2].map(Some), "{stigma}");
        }
        for stigma in [12_110_000, 19_350_000] {
            assert_eq!(all(&[stigma, stigma + 10, stigma + 30, stigma + 40]), [1, 2, 2, 3].map(Some), "{stigma}");
        }
        // The others' has every one chosen: Recuperation's first, Radiant Recovery's second.
        assert_eq!(all(&[18_120_000, 18_120_010, 18_120_140, 18_121_250, 18_120_240]), [1, 2, 2, 2, 1].map(Some));
        assert_eq!(all(&[17_120_000, 17_120_230, 17_122_350, 17_120_140]), [1, 2, 2, 1].map(Some));
        // Healing Touch has one, and nothing to say about it.
        assert_eq!((uses_of(18_170_040), most_uses(18_170_040)), (None, 1));
        assert_eq!([18_140_000, 12_110_010, 19_350_000, 17_120_000].map(most_uses), [2, 3, 3, 2]);
    }

    #[test]
    fn uses_come_back_one_at_a_time() {
        // A Chanter's own Focused Defense (2026-12-30), 17.4 s: pressed, again 6.9 s on and
        // again 22.25 s after that. Each time the game said so many left, the next in so long.
        let at = |now: u32, presses: &[u32]| uses_running(&presses.iter().map(|p| now - p).collect::<Vec<_>>(), 2, 17_400);
        assert_eq!(at(0, &[0]), (17_400, 1));
        assert_eq!(at(6_900, &[0, 6_900]), (10_500, 2));
        assert_eq!(at(29_150, &[0, 6_900, 29_150]), (5_650, 2));
        // Between: the first one's time until it's back, then ready with the other still out for
        // a whole cooldown more, and then with none.
        assert_eq!((at(17_399, &[0, 6_900]), at(17_400, &[0, 6_900])), ((1, 2), (0, 1)));
        assert_eq!((at(34_799, &[0, 6_900]), at(34_800, &[0, 6_900])), ((0, 1), (0, 0)));
        // Used again with one out: the time of the one that was.
        assert_eq!((at(5_000, &[0]), at(20_000, &[0, 6_900, 20_000])), ((12_400, 1), (14_800, 2)));
        // Three uses at once: back one by one.
        assert_eq!([1_000, 21_000, 41_000, 61_000].map(|now| uses_running(&[now, now - 300, now - 600], 3, 20_000)), [(19_000, 3), (0, 2), (0, 1), (0, 0)]);
        // Pressed with none left: one was back before this said so, and the next one's clock
        // started by then.
        assert_eq!(at(15_000, &[0, 1_000, 15_000]), (17_400, 2));
        // Pressed as the time's nearly up: it was back already, and that one is out again.
        assert_eq!((at(15_226, &[0, 15_226]), at(15_224, &[0, 15_224])), ((17_400, 1), (2_176, 2)));
        // So a player with a use out that nobody saw, pressing each as it's back (Radiant
        // Recovery, 12 s in the data and 11.45 s theirs, 2026-10-18), isn't called ready.
        let pressed = [6_800, 18_400, 30_000, 41_400, 52_900, 64_500, 76_100];
        for now in (6_800..87_500).step_by(100) {
            let so_far: Vec<u32> = pressed.iter().filter(|p| **p <= now).map(|p| now - p).collect();
            assert!(uses_running(&so_far, 2, 12_000).0 > 0, "{now}");
        }
        // One use is as ever: from the last press. Never used: there.
        assert_eq!(uses_running(&[30_000, 4_000], 1, 20_000), (16_000, 1));
        assert_eq!(uses_running(&[], 2, 20_000), (0, 0));
    }

    /// (skill, how many uses, how long ago each was) of everyone's.
    fn uses(c: &CastCooldowns, now_us: u64) -> Vec<(u32, Option<u8>, Vec<u32>)> {
        c.of(now_us, |_| true).into_iter().map(|v| (v.skill, v.uses, v.presses)).collect()
    }

    #[test]
    fn someone_elses_uses_are_kept_until_theyre_all_back() {
        const DEFENSE: u32 = 18_140_020;
        const PLAIN: u32 = 181_400_001; // What it puts on its caster, whatever their specialties.
        let mut c = CastCooldowns::default();
        c.pressed(10 * S, 9, DEFENSE);
        c.pressed(10 * S + 400_000, 9, DEFENSE);
        // Their effects are the same uses, and don't say they've no specialty.
        c.party_effect(10 * S + 401_000, 9, PLAIN);
        assert_eq!(uses(&c, 12 * S), [(DEFENSE, Some(2), vec![2_000, 1_600])]);
        // Out of view each effect is one, even right after another.
        c.party_effect(30 * S, 9, PLAIN);
        c.party_effect(31 * S, 9, PLAIN);
        assert_eq!(uses(&c, 32 * S), [(DEFENSE, Some(2), vec![22_000, 21_600, 2_000, 1_000])]);
        // A minute without one: they were all back, and it starts anew.
        c.pressed(91 * S, 9, DEFENSE);
        assert_eq!(uses(&c, 91 * S), [(DEFENSE, Some(2), vec![0])]);
        // The specialty taken off: one use.
        c.pressed(95 * S, 9, 18_140_000);
        assert_eq!(uses(&c, 95 * S)[0].1, Some(1));

        // Only its plain effect: how many they have isn't known, until a cast says; the use
        // counts all the same. And one whose effect comes a moment before it is one use.
        let mut c = CastCooldowns::default();
        c.party_effect(10 * S, 9, PLAIN);
        assert_eq!(uses(&c, 11 * S), [(18_140_000, None, vec![1_000])]);
        c.party_effect(15 * S, 9, PLAIN);
        c.pressed(15 * S + 400_000, 9, DEFENSE);
        assert_eq!(uses(&c, 16 * S), [(DEFENSE, Some(2), vec![6_000, 1_000])]);
        // An effect with a specialty in it says there are two (Focused Block's, with its third).
        let mut c = CastCooldowns::default();
        c.party_effect(S, 9, 111_100_301);
        assert_eq!(uses(&c, S), [(11_110_030, Some(2), vec![0])]);
        // The PC's clock put back five minutes: what it pressed "later" goes, and it's counted
        // from now, whether cast or told by its effect.
        let mut c = CastCooldowns::default();
        c.pressed(400 * S, 9, DEFENSE);
        c.pressed(100 * S, 9, DEFENSE);
        assert_eq!(uses(&c, 105 * S), [(DEFENSE, Some(2), vec![5_000])]);
        c.pressed(400 * S, 9, DEFENSE);
        c.party_effect(100 * S, 9, PLAIN);
        assert_eq!(uses(&c, 105 * S), [(DEFENSE, Some(2), vec![5_000])]);
        // Pressed on and on, only the last ones are kept.
        for n in 0..200 {
            c.pressed((200 + 10 * n) * S, 9, DEFENSE);
        }
        assert_eq!(uses(&c, 2_200 * S)[0].2.len(), PRESSES_KEPT);
        let mut c = CastCooldowns::default();
        // Of a skill with one use there's nothing to keep.
        c.pressed(S, 8, 18_170_040);
        assert_eq!(uses(&c, S)[0], (18_170_040, None, vec![]));
    }

    #[test]
    fn your_uses_come_back_as_the_game_says() {
        // As sent (2026-12-30): one Focused Defense back and the next in 17.4 s; all there; none,
        // and the next in 9.8 s.
        let (one, both, none) = (hex("03 74 cb 14 01 01 f8 87 01"), hex("01 74 cb 14 01 02"), hex("02 74 cb 14 01 c8 4c"));
        assert_eq!([&one, &both, &none].map(|p| parse_uses(p)), [Some((18_140_020, 1, 17_400)), Some((18_140_020, 2, 0)), Some((18_140_020, 0, 9_800))]);
        assert_eq!([&one[..0], &one[..4], &one[..5], &one[..6]].map(parse_uses), [None; 4]);
        let mut c = CastCooldowns::default();
        // Not seen used: nothing to list.
        c.uses_changed(S, 7, &both);
        assert!(all(&c, S).is_empty());
        let now = |c: &CastCooldowns, at: u64| (all(c, at)[0].1, running(c, at)[0]);
        c.cast(10 * S, 7, 18_140_020, 0, Some((1, 17_400)));
        assert_eq!(now(&c, 10 * S), (17_400, 1));
        c.cast(13 * S, 7, 18_140_020, 0, Some((0, 14_400)));
        // Power of the Storm took some off.
        c.uses_changed(14 * S, 7, &none);
        assert_eq!(now(&c, 14 * S), (9_800, 2));
        // Nothing there and no time left: one's about to be back, and the next message says so.
        c.uses_changed(23 * S + 700_000, 7, &hex("00 74 cb 14 01"));
        assert_eq!(now(&c, 23 * S + 700_000), (100, 2));
        // One back a moment before or after its time was up, the other still out. Its time
        // changing doesn't make it cooling again.
        c.uses_changed(23 * S + 790_000, 7, &one);
        assert_eq!(now(&c, 24 * S), (0, 1));
        c.uses_changed(30 * S, 7, &hex("03 74 cb 14 01 01 c8 4c"));
        assert_eq!((now(&c, 30 * S), now(&c, 39 * S)), ((0, 1), (0, 1)));
        // Used again meanwhile: the time of the one that's out.
        c.cast(32 * S, 7, 18_140_020, 0, Some((0, 7_800)));
        assert_eq!(now(&c, 32 * S), (7_800, 2));
        c.uses_changed(39 * S + 800_000, 7, &one);
        c.uses_changed(57 * S + 200_000, 7, &both);
        assert_eq!(now(&c, 57 * S + 200_000), (0, 0));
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
        // Of one with two uses it's the next one's time that changes; reset, none is out.
        c.cast(20 * S, 7, 18_140_020, 0, Some((1, 20_000)));
        c.changed(21 * S, 7, &change(18_140_000, 15_000));
        assert_eq!((all(&c, 21 * S)[1], running(&c, 21 * S)[1]), ((18_140_020, 15_000, 20_000, None), 1));
        c.changed(22 * S, 7, &change(18_140_000, 0));
        assert_eq!((all(&c, 22 * S)[1], running(&c, 22 * S)[1]), ((18_140_020, 0, 20_000, None), 0));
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
