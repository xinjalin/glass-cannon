//! Opcode 0x3804: one hit (or effect tick) from an attacker to a target.
//!
//! Layout as far as our captures show (see `docs/protocol.md`). Fields named `unknown_*`
//! are consistently present but not understood yet.
//!
//! ```text
//! varint target, u16 flags, varint attacker, u32 skill, u8 cast_id, [flags & 0x01: u32],
//! u8 result, [flags & 0x02: u8 special, varint, u8 position], u32 unknown_a, u32 hit,
//! varint unknown_b, [flags & 0x04: varint damage], [flags & 0x08: u32 MP damage],
//! [flags & 0x10 without 0x02: 1 byte], [flags & 0x20: varint n, n × varint parts],
//! [flags & 0x40: varint n, n × u32 barriers hit], [flags & 0x80: u8],
//! [flags & 0x100: varint n, n × u32 effects], u16 hit_echo,
//! [flags & 0x200: varint HP drained], [flags & 0x400: varint HP recovered],
//! [flags & 0x800: u32], [flags & 0x1000: u8], [flags & 0x2000: u32]
//! ```
//!
//! The fields from 0x08 on follow Questlog's SkillEffect; with them, all but 308 of 197,103
//! hits in our 2026-10-23/24 captures read to the last byte. HP drained and recovered heal
//! the attacker (Questlog counts both as healing): 6,635 hits recovered 3.7M HP.
//!
//! The damage value's position depends only on bits 0x02 and 0x04, so damage is read
//! correctly even when later fields include bits we haven't decoded.
//!
//! The hit outcome fields were worked out on a training dummy and checked against another
//! meter's per-skill numbers for the same fight, which they match exactly (see
//! `docs/protocol.md`, "Hit outcomes").

use crate::protocol::read_varint;

/// Flag bits whose fields we know how to skip.
const KNOWN_FLAGS: u16 = 0x3fff;

/// `result` of a critical hit (a normal hit is 2).
const RESULT_CRIT: u8 = 3;
/// `result` of a hit that bounced back: damage reflected onto whoever landed the hit it
/// answers (see [`crate::reflects`]).
pub const RESULT_REFLECTED: u8 = 9;
/// A tick's flag bit for a reflect: the tick that comes with each reflected hit, with the
/// reflecting skill after its own skill.
const TICK_REFLECT: u16 = 0x40;
/// `result` of a crowd-control effect the target resisted (a stun, a knockdown, a root):
/// it comes with no damage, with the effect in its effect list, and nearly always beside
/// a hit of the same cast that landed (1,245 of 1,308 on bosses, to 2026-12-19).
const RESULT_RESISTED: u8 = 6;
/// Bits of `special`. 0x01 is a shield block (only on hits players take, never with 0x02).
const SPECIAL_PARRIED: u8 = 0x02;
const SPECIAL_PERFECT: u8 = 0x04;
const SPECIAL_DOUBLE: u8 = 0x08;

/// Where the attacker stood relative to the target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Position {
    /// Neither front nor back (also every hit without the outcome block).
    Side,
    Back,
    Front,
    /// A value we haven't seen in tests.
    Other(u8),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DamageEvent {
    pub target: u64,
    pub attacker: u64,
    pub flags: u16,
    pub skill: u32,
    /// The attacker's cast this hit belongs to: every hit of one cast shares it (and the
    /// cast's `0x3802` message carries it too). Counts up and wraps at 255.
    pub cast_id: u8,
    /// How the hit landed (Questlog's hit types): 2 normal, 3 critical; 1 evaded, 6 resisted,
    /// 4, 5, 7 and 8 immune, 9 reflected (see [`DamageEvent::is_avoided`]); 0 no effect.
    pub result: u8,
    /// Outcome bits from the optional 3-byte block: 0x02 parried, 0x04 perfect, 0x08 double
    /// strike; 0x01 a shield block on hits players take. Other bits (0x80 is common on hits
    /// taken) aren't identified yet. 0 without the block.
    pub special: u8,
    /// Raw position byte from the same block: 0 side, 1 back, 2 front. 0 without the block.
    pub position_byte: u8,
    /// 1, 2, 3… within a multi-hit skill. Not every skill starts at 1, so count casts with
    /// `cast_id` instead.
    pub hit: u32,
    /// `None` for events without a damage value (buffs, ticks, effects), and for an amount
    /// below zero (see `real_amount`): no hit, no miss, no heal.
    pub damage: Option<u64>,
    /// The pieces of a multi-hit, listed after the damage when bit 0x20 is set. Two or
    /// more pieces make this a multi-hit (see [`DamageEvent::hit_count`]).
    pub parts: Vec<u64>,
    pub unknown_a: u32,
    pub unknown_b: u64,
    /// Every byte was accounted for. False when unknown flag bits add fields we skip.
    pub fully_parsed: bool,
    /// A damage-over-time tick (opcode 0x3805) rather than a direct hit.
    pub is_dot: bool,
    /// For ticks: the instance ID of the effect producing them (as in the buff messages).
    pub instance: Option<u64>,
    /// HP the hit gave back to its attacker (drained and recovered), 0 if none.
    pub healed: u64,
    /// For a reflect's tick: the skill that reflected (a mob's Damage Reflection, a
    /// Gladiator's Wave Armor). `skill` is then the skill of the hit that bounced.
    pub reflect_skill: Option<u32>,
}

impl DamageEvent {
    pub fn is_self(&self) -> bool {
        self.target == self.attacker
    }

    pub fn is_crit(&self) -> bool {
        self.result == RESULT_CRIT
    }

    /// The target evaded, resisted or was immune: a miss, for accuracy (as Questlog counts
    /// them). Reflected damage still lands on someone, so it isn't one.
    pub fn is_avoided(&self) -> bool {
        self.damage.is_none() && matches!(self.result, 1 | 4..=8)
    }

    /// Damage reflected back on whoever landed a hit: the attacker is the reflector, the
    /// target the one whose hit bounced. Its skill is 0 in the message; the tick that
    /// comes with it names the reflecting skill ([`DamageEvent::is_reflect_tick`]).
    pub fn is_reflected(&self) -> bool {
        !self.is_dot && self.result == RESULT_REFLECTED
    }

    /// The tick that comes with each reflected hit, for the same amount (before shields:
    /// the hit's is after). The victim's HP falls once, by the hit's, so it isn't damage.
    pub fn is_reflect_tick(&self) -> bool {
        self.is_dot && self.flags & TICK_REFLECT != 0
    }

    /// The target parried it: it still lands, for about half its damage (a median 0.45 of
    /// the same player's same skill and result, 416 hits). Never from behind (0 of 62,519
    /// back hits on bosses) and never on a training dummy (0 of 96,266), to 2026-12-19.
    pub fn is_parried(&self) -> bool {
        self.special & SPECIAL_PARRIED != 0
    }

    /// A crowd-control effect the target resisted: no damage, and not the hit's own miss
    /// (the hit of the same cast mostly lands). [`DamageEvent::is_avoided`] counts it too.
    pub fn is_cc_resisted(&self) -> bool {
        self.damage.is_none() && self.result == RESULT_RESISTED
    }

    pub fn is_perfect(&self) -> bool {
        self.special & SPECIAL_PERFECT != 0
    }

    pub fn is_double(&self) -> bool {
        self.special & SPECIAL_DOUBLE != 0
    }

    pub fn position(&self) -> Position {
        match self.position_byte {
            0 => Position::Side,
            1 => Position::Back,
            2 => Position::Front,
            other => Position::Other(other),
        }
    }

    /// A multi-hit: two or more parts.
    pub fn is_multi(&self) -> bool {
        self.parts.len() >= 2
    }

    /// Hits this event stands for: its parts when it's a multi-hit, otherwise 1.
    pub fn hit_count(&self) -> u32 {
        if self.is_multi() {
            self.parts.len() as u32
        } else {
            1
        }
    }

    /// A heal-over-time tick (0x3805 with flag 0x01): `damage` is then the amount healed.
    pub fn is_heal(&self) -> bool {
        self.is_dot && self.flags & 0x01 != 0
    }

    /// A tick that names a player's skill but comes from a mob's effect. A tick's
    /// `unknown_a` is its effect and level: 10 digits for a player's (its skill's family
    /// first), 9 for a mob's (a 7-digit effect). Vakron's Thamon has one (1604660): with
    /// each player hit on him comes a tick of four times its damage that names that player
    /// and skill, and his HP *rises* by it. Across his fight on 2026-12-17 every HP change
    /// is exactly minus the hits plus these ticks, so they're him healing, not the
    /// player's damage (4.1M of 29.4M there; Questlog leaves them out). In two expedition
    /// recordings every other tick of a player's skill carries a 10-digit effect of its
    /// own skill's family (886 and 943 of them). In game, he turns red or purple and then
    /// heals from physical or magic damage.
    pub fn is_mob_effect_tick(&self) -> bool {
        self.is_dot
            && MOB_EFFECTS.contains(&self.unknown_a)
            && crate::classes::class_code_of_skill(self.skill).is_some()
    }
}

/// A mob's effect and level as a tick carries it (see [`DamageEvent::is_mob_effect_tick`]).
const MOB_EFFECTS: std::ops::Range<u32> = 100_000_000..1_000_000_000;

/// An amount of damage or healing as the game means it: signed. `None` for one below zero,
/// which only heals have been (a heal something on its target cuts by more than all of it:
/// -32, -1,313): read as unsigned it's just under 2^64, and it was a player's biggest hit
/// (2026-12-31). HP doesn't move by it: 48 HP updates after such a hit fit the other hits
/// alone, and none fits it taken as damage. Any amount above zero is kept, however large
/// (kill hits of five times a target's health, a scripted 500,000,000).
fn real_amount(v: u64) -> Option<u64> {
    i64::try_from(v).is_ok().then_some(v)
}

/// Parses the payload of an opcode 0x3804 message (the bytes after the opcode).
pub fn parse(p: &[u8]) -> Option<DamageEvent> {
    let mut i = 0;
    let target = read_varint(p, &mut i)?;
    let flags = u16_at(p, &mut i)?;
    let attacker = read_varint(p, &mut i)?;
    let skill = u32_at(p, &mut i)?;
    let cast_id = *take(p, &mut i, 1)?.first()?;
    if flags & 0x01 != 0 {
        take(p, &mut i, 4)?;
    }
    let result = *take(p, &mut i, 1)?.first()?;
    let (special, position_byte) = if flags & 0x02 != 0 {
        let special = *take(p, &mut i, 1)?.first()?;
        read_varint(p, &mut i)?; // HP restored by blocking (0 but when it happens)
        (special, *take(p, &mut i, 1)?.first()?)
    } else {
        (0, 0)
    };
    let unknown_a = u32_at(p, &mut i)?;
    let hit = u32_at(p, &mut i)?;
    let unknown_b = read_varint(p, &mut i)?;
    let damage = if flags & 0x04 != 0 {
        real_amount(read_varint(p, &mut i)?)
    } else {
        None
    };

    let mut ev = DamageEvent {
        target,
        attacker,
        flags,
        skill,
        cast_id,
        result,
        special,
        position_byte,
        hit,
        damage,
        parts: Vec::new(),
        unknown_a,
        unknown_b,
        fully_parsed: false,
        is_dot: false,
        instance: None,
        healed: 0,
        reflect_skill: None,
    };
    // Everything up to the damage value is solid. The rest is best effort: if it
    // doesn't line up, keep the event and mark it as not fully parsed.
    ev.fully_parsed = parse_trailer(p, i, flags, &mut ev.parts, &mut ev.healed) && flags & !KNOWN_FLAGS == 0;
    Some(ev)
}

/// Damage from a fall: a varint entity, then a varint amount, and nothing else.
///
/// No hit comes with it (`0x3804`), only the HP update. Of the 16 in our recordings (to
/// 2026-12-18) every one is two varints exactly; for 10 the faller's HP is known before
/// and after: it fell by exactly the amount in 6, by the amount less a tick of
/// regeneration in 1 (2,520 against 2,312: 208 was that character's tick), and in the
/// other 3 a heal or another hit landed with it.
pub const OPCODE_FALL: u16 = 0x3817;

/// Who fell, and for how much.
pub fn parse_fall(p: &[u8]) -> Option<(u64, u64)> {
    let mut i = 0;
    let entity = read_varint(p, &mut i)?;
    let amount = real_amount(read_varint(p, &mut i)?)?;
    (i == p.len()).then_some((entity, amount))
}

/// What's left of an effect that redirects damage (Command: Proxy, Comrade in Arms), which
/// has no end: it counts down from 2^31 - 1. The most any other had left was 34,861.
const REDIRECTED: std::ops::Range<u64> = 1 << 30..1 << 31;

/// Parses the payload of an opcode 0x3805 message: one damage-over-time or heal-over-time tick.
///
/// ```text
/// varint target, u8 flags, varint attacker, varint instance, u32 unknown_a,
/// [flags & 0x01: varint amount left], [flags & 0x02: varint amount],
/// u32 skill (absent on some self-effects), [flags & 0x40: u32 reflecting skill]
/// ```
///
/// Flag 0x02 means an amount is present; flag 0x01, what's left of the effect, marks a heal
/// or a shield (Recuperation's ticks are 0x09 then 0x0b; damage ticks are 0x0a/0x08).
/// `instance` is the effect's instance ID from the buff messages. Worked out from our own
/// captures (997 of 998 parse exactly). With both numbers the HP moves by the second: in
/// 38,677 ticks alone before an HP update, to 2026-12-31, against 1 by the first. (Until
/// then the first was read as the amount healed.)
///
/// Flag 0x40 is a reflect's (0x4a): `skill` is then the skill of the hit that bounced and
/// the last u32 the skill that reflected it. In 128,970 ticks to 2026-12-18 it was on 50,
/// each with a reflected hit (see [`crate::reflects`]).
pub fn parse_dot(p: &[u8]) -> Option<DamageEvent> {
    let mut i = 0;
    let target = read_varint(p, &mut i)?;
    let flags = *p.get(i)? as u16;
    i += 1;
    let attacker = read_varint(p, &mut i)?;
    let instance = read_varint(p, &mut i)?;
    let unknown_a = u32_at(p, &mut i)?;
    // What's left of the effect comes first, then what this tick did.
    let left = if flags & 0x01 != 0 { Some(read_varint(p, &mut i)?) } else { None };
    let damage = if flags & 0x02 != 0 { real_amount(read_varint(p, &mut i)?) } else { None };
    // The caster's share of a hit on someone else: no heal (their HP falls by it).
    let damage = damage.filter(|_| !left.is_some_and(|l| REDIRECTED.contains(&l)));
    let skill = if p.len() - i >= 4 { u32_at(p, &mut i)? } else { 0 };
    let reflect_skill = if flags & TICK_REFLECT != 0 && p.len() - i >= 4 { Some(u32_at(p, &mut i)?) } else { None };
    Some(DamageEvent {
        target,
        attacker,
        flags,
        skill,
        cast_id: 0,
        result: 0,
        special: 0,
        position_byte: 0,
        hit: 0,
        damage,
        parts: Vec::new(),
        unknown_a,
        unknown_b: 0,
        fully_parsed: i == p.len(),
        is_dot: true,
        instance: Some(instance),
        healed: 0,
        reflect_skill,
    })
}

fn parse_trailer(p: &[u8], mut i: usize, flags: u16, parts: &mut Vec<u64>, healed: &mut u64) -> bool {
    let mut inner = || -> Option<u64> {
        let u32_list = |i: &mut usize| -> Option<()> {
            let n = read_varint(p, i)?;
            if n > 64 {
                return None;
            }
            take(p, i, 4 * n as usize).map(|_| ())
        };
        if flags & 0x08 != 0 {
            take(p, &mut i, 4)?;
        }
        if flags & 0x10 != 0 && flags & 0x02 == 0 {
            take(p, &mut i, 1)?;
        }
        if flags & 0x20 != 0 {
            let n = read_varint(p, &mut i)?;
            if n > 64 {
                return None;
            }
            for _ in 0..n {
                parts.push(read_varint(p, &mut i)?);
            }
        }
        if flags & 0x40 != 0 {
            u32_list(&mut i)?;
        }
        if flags & 0x80 != 0 {
            take(p, &mut i, 1)?;
        }
        if flags & 0x100 != 0 {
            u32_list(&mut i)?;
        }
        u16_at(p, &mut i)?;
        let mut back = 0;
        for bit in [0x200, 0x400] {
            if flags & bit != 0 {
                back += real_amount(read_varint(p, &mut i)?).unwrap_or(0);
            }
        }
        for (bit, n) in [(0x800, 4), (0x1000, 1), (0x2000, 4)] {
            if flags & bit != 0 {
                take(p, &mut i, n)?;
            }
        }
        (i == p.len()).then_some(back)
    };
    match inner() {
        Some(back) => {
            *healed = back;
            true
        }
        None => {
            parts.clear();
            false
        }
    }
}

fn take<'a>(p: &'a [u8], i: &mut usize, n: usize) -> Option<&'a [u8]> {
    let s = p.get(*i..*i + n)?;
    *i += n;
    Some(s)
}

fn u16_at(p: &[u8], i: &mut usize) -> Option<u16> {
    Some(u16::from_le_bytes(take(p, i, 2)?.try_into().ok()?))
}

fn u32_at(p: &[u8], i: &mut usize) -> Option<u32> {
    Some(u32::from_le_bytes(take(p, i, 4)?.try_into().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hit_that_heals_its_attacker() {
        // A Gladiator's (8967) hit from behind: 1,352 damage, 497 HP back (2026-10-24).
        let p = hex_bytes("a7 ea 03 16 04 87 46 9c 9c a8 00 0e 02 80 00 01 fb 2c dd 41 01 00 00 00 d6 5d c8 0a 01 00 f1 03");
        let e = parse(&p).unwrap();
        assert_eq!((e.attacker, e.skill, e.damage, e.healed, e.position()), (8967, 11_050_140, Some(1352), 497, Position::Back));
        assert!(e.fully_parsed);
    }

    fn hex_bytes(s: &str) -> Vec<u8> {
        s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
    }

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace()
            .map(|b| u8::from_str_radix(b, 16).unwrap())
            .collect()
    }

    // Payloads below are real 0x3804 messages from our test captures (opcode removed).

    #[test]
    fn plain_hit() {
        // Test B: noted 2674 damage on the training dummy.
        let ev = parse(&hex(
            "f5 a1 02 04 00 ff 18 e4 d0 12 01 62 03 0d 20 59 6b 02 00 00 00 96 56 f2 14 02 00",
        ))
        .unwrap();
        assert_eq!(ev.target, 37109);
        assert_eq!(ev.attacker, 3199);
        assert_eq!(ev.skill, 18_010_340);
        assert_eq!(ev.hit, 2);
        assert_eq!(ev.damage, Some(2674));
        assert!(ev.fully_parsed);
    }

    #[test]
    fn hit_with_parts() {
        // Test C: noted 11096 damage, a four-part skill.
        let ev = parse(&hex(
            "f5 a1 02 24 00 ff 18 1e 46 13 01 30 03 d0 63 87 6b 02 00 00 00 96 56 d8 56 04 f6 01 f6 01 f6 01 f6 01 02 00",
        ))
        .unwrap();
        assert_eq!(ev.skill, 18_040_350);
        assert_eq!(ev.damage, Some(11096));
        assert_eq!(ev.parts, vec![246, 246, 246, 246]);
        assert!(ev.fully_parsed);
    }

    #[test]
    fn hit_with_extra_block() {
        // Test D: noted 435 damage taken. Bit 0x02 adds 3 bytes before the damage.
        let ev = parse(&hex(
            "ff 18 06 00 ad ae 02 f8 90 12 00 0e 02 00 00 02 eb a0 40 07 01 00 00 00 90 4e b3 03 01 00",
        ))
        .unwrap();
        assert_eq!(ev.target, 3199);
        assert_eq!(ev.damage, Some(435));
        assert!(ev.fully_parsed);
    }

    #[test]
    fn self_effect_has_no_damage() {
        let ev = parse(&hex(
            "ff 18 00 00 ff 18 95 19 15 01 14 02 3f fe 3d 6c 01 00 00 00 96 56 01 00",
        ))
        .unwrap();
        assert!(ev.is_self());
        assert_eq!(ev.damage, None);
        assert!(ev.fully_parsed);
    }

    #[test]
    fn trailing_u16_flag() {
        let ev = parse(&hex(
            "f5 a1 02 06 04 cf 34 18 48 c7 00 89 03 00 00 01 6c 29 d8 4d 01 00 00 00 86 81 01 fa ac 01 01 00 d2 04",
        ))
        .unwrap();
        assert_eq!(ev.damage, Some(22138));
        assert!(ev.fully_parsed);
    }

    #[test]
    fn unknown_flag_keeps_damage() {
        // Bit 0x1000/0x40 adds fields we can't skip yet; damage is still readable.
        let ev = parse(&hex(
            "ae 50 46 10 f5 a1 02 b2 08 13 00 9e 02 82 00 02 f5 56 be 00 01 00 00 00 90 4e 01 01 13 b7 a3 6f 01 00",
        ))
        .unwrap();
        assert_eq!(ev.damage, Some(1));
        assert!(!ev.fully_parsed);
    }

    #[test]
    fn dot_tick() {
        // Testpal (15585), a Cleric, ticking 416 damage with skill 17400000.
        let ev = parse_dot(&hex("9c c0 02 0a e1 79 02 0b 4b b6 67 a0 03 c0 80 09 01")).unwrap();
        assert_eq!(ev.attacker, 15585);
        assert_eq!(ev.damage, Some(416));
        assert_eq!(ev.skill, 17_400_000);
        assert!(ev.is_dot && ev.fully_parsed);
    }

    #[test]
    fn a_bosss_healing_named_after_a_player_is_not_their_damage() {
        // Vakron, 2026-12-17: Thamon (101759) healing 523,976 off a Templar's (14837) hit,
        // from his effect 1604660 (level 11) though it names their skill 12300340.
        let heal = parse_dot(&hex("ff 9a 06 0a f5 73 b8 01 5b 84 90 09 c8 fd 1f 34 b0 bb 00")).unwrap();
        assert_eq!((heal.target, heal.attacker, heal.damage, heal.skill), (101_759, 14_837, Some(523_976), 12_300_340));
        assert_eq!(heal.unknown_a, 160_466_011);
        assert!(heal.is_mob_effect_tick());
        // The same Templar's own tick on Tiere: effect 1209002011, their skill's family.
        let own = parse_dot(&hex("9d 95 0e 0a f5 73 06 1b e8 0f 48 94 11 76 7b b8 00")).unwrap();
        assert_eq!((own.damage, own.skill, own.unknown_a), (Some(2196), 12_090_230, 1_209_002_011));
        assert!(!own.is_mob_effect_tick());
        // A tick of no player's skill isn't one either (a buff's on its owner).
        let buff = parse_dot(&hex("f5 73 0b f5 73 7a 5f b2 fc 0b d2 0f f4 03 dd af 1e 00")).unwrap();
        assert!(!buff.is_mob_effect_tick());
    }

    #[test]
    fn a_fall() {
        // 2026-12-18: entity 11460 fell for 2,520 (their HP went from 32,393 to 30,081
        // with a tick of regeneration).
        assert_eq!(parse_fall(&hex("c4 59 d8 13")), Some((11_460, 2_520)));
        // Anything after the two numbers isn't one.
        assert_eq!(parse_fall(&hex("c4 59 d8 13 00")), None);
        assert_eq!(parse_fall(&hex("c4")), None);
    }

    #[test]
    fn dot_with_extra_field() {
        // Flag 0x01 adds a varint before the amount: what's left.
        let ev = parse_dot(&hex("ff 18 0b f5 a1 02 e3 0c 13 b7 a3 6f 8f 06 01 12 cc 1d 01")).unwrap();
        assert_eq!((ev.target, ev.attacker), (3199, 37109));
        assert_eq!(ev.damage, Some(1));
        assert_eq!(ev.skill, 18_730_002);
        assert!(ev.fully_parsed);
    }

    #[test]
    fn dot_without_damage_or_skill() {
        let ev = parse_dot(&hex("f5 a1 02 00 f5 a1 02 01 0a e1 f5 05")).unwrap();
        assert_eq!(ev.damage, None);
        assert_eq!(ev.skill, 0);
        assert!(ev.fully_parsed);
    }

    // Hit outcomes, from the live dummy tests on 2026-10-20 (you = entity 11792 = `90 5c`,
    // the dummy = 25002 = `aa c3 01`).

    #[test]
    fn crit_from_the_front() {
        // Resonance Crush, first hit of cast 103: result 3 (crit), position 2 (front).
        let ev = parse(&hex(
            "aa c3 01 06 00 90 5c f4 f7 12 01 67 03 00 00 02 5b db 68 6b 01 00 00 00 96 56 d2 0a 01 00",
        ))
        .unwrap();
        assert_eq!((ev.target, ev.attacker, ev.skill), (25002, 11792, 18_020_340));
        assert_eq!((ev.cast_id, ev.damage), (103, Some(1362)));
        assert!(ev.is_crit() && !ev.is_perfect() && !ev.is_double());
        assert_eq!(ev.position(), Position::Front);
        assert!(ev.fully_parsed);
    }

    #[test]
    fn normal_hit_from_the_front() {
        let ev = parse(&hex(
            "aa c3 01 06 00 90 5c 81 dd 1e 01 63 02 00 00 02 6f 86 0e 70 01 00 00 00 96 56 f0 1c 01 00",
        ))
        .unwrap();
        assert_eq!((ev.skill, ev.cast_id, ev.damage), (18_800_001, 99, Some(3696)));
        assert!(!ev.is_crit());
        assert_eq!(ev.position(), Position::Front);
    }

    #[test]
    fn back_attack() {
        let ev = parse(&hex(
            "aa c3 01 26 00 90 5c e4 d0 12 01 9a 03 00 00 01 1b 99 59 6b 01 00 00 00 96 56 e0 17 01 43 01 00",
        ))
        .unwrap();
        assert_eq!((ev.skill, ev.cast_id, ev.damage), (18_010_340, 154, Some(3040)));
        assert_eq!(ev.position(), Position::Back);
        assert!(ev.is_crit());
        // A single part isn't a multi-hit.
        assert_eq!((ev.parts.len(), ev.hit_count()), (1, 1));
    }

    #[test]
    fn side_hits_have_no_outcome_block() {
        // From the side, with nothing special, the 3-byte block is left out (no flag 0x02).
        let ev = parse(&hex(
            "aa c3 01 04 00 90 5c 81 dd 1e 01 fd 03 6f 86 0e 70 01 00 00 00 96 56 b2 35 01 00",
        ))
        .unwrap();
        assert_eq!((ev.cast_id, ev.damage), (253, Some(6834)));
        assert_eq!(ev.position(), Position::Side);
        assert!(ev.is_crit() && ev.fully_parsed);
    }

    #[test]
    fn perfect_and_double() {
        let perfect = parse(&hex(
            "aa c3 01 06 00 90 5c f4 f7 12 01 d4 03 04 00 01 61 62 68 6b 04 00 00 00 96 56 be 0b 04 00",
        ))
        .unwrap();
        assert!(perfect.is_perfect() && !perfect.is_double());
        assert_eq!((perfect.damage, perfect.position()), (Some(1470), Position::Back));

        let double = parse(&hex(
            "aa c3 01 06 00 90 5c 54 c4 18 01 a5 03 08 00 01 db b0 ac 6d 01 00 00 00 96 56 8c 96 03 01 00",
        ))
        .unwrap();
        assert!(double.is_double() && !double.is_perfect());
        assert_eq!((double.skill, double.damage), (18_400_340, Some(51980)));
    }

    #[test]
    fn multi_hit_counts_its_parts() {
        let ev = parse(&hex(
            "aa c3 01 26 00 90 5c 1e 46 13 01 ab 02 00 00 01 c6 63 87 6b 01 00 00 00 96 56 92 33 04 91 01 91 01 91 01 91 01 01 00",
        ))
        .unwrap();
        assert_eq!(ev.damage, Some(6546));
        assert_eq!(ev.parts, vec![145; 4]);
        assert!(ev.is_multi());
        assert_eq!(ev.hit_count(), 4);
    }

    #[test]
    fn heal_tick() {
        // Recuperation (18120120) healing you for 325, 976 still to come; 2093 is the buff's
        // instance ID.
        let ev = parse_dot(&hex("90 5c 0b 90 5c ad 10 f3 f0 00 6c d0 07 c5 02 b8 7d 14 01")).unwrap();
        assert!(ev.is_heal());
        assert_eq!((ev.target, ev.attacker, ev.skill), (11792, 11792, 18_120_120));
        assert_eq!((ev.damage, ev.instance), (Some(325), Some(2093)));
        assert!(ev.fully_parsed);
        // A damage tick isn't a heal.
        let dot = parse_dot(&hex("9c c0 02 0a e1 79 02 0b 4b b6 67 a0 03 c0 80 09 01")).unwrap();
        assert!(!dot.is_heal());
    }

    #[test]
    fn a_heal_ticks_amount_is_its_second_number() {
        use crate::protocol::tests::encode_varint;
        let below = |n: i64| (-n) as u64;
        let tick = |left: u64, amount: u64| {
            let mut p = encode_varint(9000);
            p.push(0x0b);
            p.extend(encode_varint(4000));
            p.extend(encode_varint(77));
            p.extend(1_709_023_011u32.to_le_bytes());
            p.extend(encode_varint(left));
            p.extend(encode_varint(amount));
            p.extend(17_090_230u32.to_le_bytes());
            let ev = parse_dot(&p).unwrap();
            assert!(ev.fully_parsed && ev.is_heal());
            assert_eq!(ev.skill, 17_090_230);
            ev.damage
        };
        // The HP rose by the second (5,426 left: 542).
        assert_eq!(tick(5426, 542), Some(542));
        // Under something that cuts healing, what's left goes below zero and the tick heals
        // 1; or it's below zero itself, and is no heal at all.
        assert_eq!(tick(below(5596), 1), Some(1));
        assert_eq!(tick(below(1875), below(375)), None);
        // A Templar's share of a hit on a party member: what's left has no end, their HP falls
        // by the second. It isn't healing (it was read as 2,147,483,260 of it).
        assert_eq!(tick(2_147_483_260, 194), None);
    }

    #[test]
    fn a_reflect_is_a_tick_naming_both_skills_and_a_hit_with_result_9() {
        use crate::protocol::tests::encode_varint;
        // Made up in the form recorded on 2026-12-17: a Gladiator (4000) with Wave Armor
        // (11410040, effect and level 1141004012) reflects 1 of a scarecrow's (5000) hit of
        // 1247410. The tick's last 4 bytes are the reflecting skill: `78 1a ae 00`.
        let mut p = encode_varint(5000);
        p.push(0x4a);
        p.extend(encode_varint(4000));
        p.extend(encode_varint(77));
        p.extend(1_141_004_012u32.to_le_bytes());
        p.extend(encode_varint(1));
        p.extend(1_247_410u32.to_le_bytes());
        p.extend([0x78, 0x1a, 0xae, 0x00]);
        let tick = parse_dot(&p).unwrap();
        assert_eq!((tick.target, tick.attacker, tick.damage), (5000, 4000, Some(1)));
        assert_eq!((tick.skill, tick.reflect_skill), (1_247_410, Some(11_410_040)));
        assert!(tick.fully_parsed && tick.is_reflect_tick() && !tick.is_reflected());
        // Other ticks have no reflecting skill.
        let dot = parse_dot(&hex("9c c0 02 0a e1 79 02 0b 4b b6 67 a0 03 c0 80 09 01")).unwrap();
        assert_eq!(dot.reflect_skill, None);
        assert!(!dot.is_reflect_tick());

        // The hit: no skill, no cast, result 9, the damage after shields.
        let mut p = encode_varint(5000);
        p.extend(0x04u16.to_le_bytes());
        p.extend(encode_varint(4000));
        p.extend(0u32.to_le_bytes());
        p.extend([0, 9]);
        p.extend(12_474_101u32.to_le_bytes());
        p.extend(0u32.to_le_bytes());
        p.extend([0, 1, 0, 0]);
        let hit = parse(&p).unwrap();
        assert_eq!((hit.skill, hit.result, hit.damage), (0, RESULT_REFLECTED, Some(1)));
        assert!(hit.fully_parsed && hit.is_reflected() && !hit.is_avoided() && !hit.is_reflect_tick());
    }

    /// A made-up hit in the message's layout: `special` and `position` in the outcome
    /// block when `flags` has 0x02, the damage when it has 0x04, the effects when 0x100.
    fn made_up_hit(flags: u16, result: u8, special: u8, position: u8, damage: u64, effects: &[u32]) -> Vec<u8> {
        use crate::protocol::tests::encode_varint;
        let mut p = encode_varint(9000);
        p.extend(flags.to_le_bytes());
        p.extend(encode_varint(4000));
        p.extend(17_050_240u32.to_le_bytes());
        p.extend([7, result]);
        if flags & 0x02 != 0 {
            p.extend([special, 0, position]);
        }
        p.extend(0u32.to_le_bytes());
        p.extend(1u32.to_le_bytes());
        p.extend(encode_varint(0));
        if flags & 0x04 != 0 {
            p.extend(encode_varint(damage));
        }
        if flags & 0x100 != 0 {
            p.extend(encode_varint(effects.len() as u64));
            for e in effects {
                p.extend(e.to_le_bytes());
            }
        }
        p.extend(1u16.to_le_bytes());
        p
    }

    #[test]
    fn a_parried_hit_and_a_resisted_stun() {
        // special 0x02 from the front: parried, and it still did damage (crit or not).
        let parried = parse(&made_up_hit(0x06, 3, 0x02, 2, 1500, &[])).unwrap();
        assert!(parried.fully_parsed && parried.is_parried() && parried.is_crit());
        assert_eq!((parried.damage, parried.position()), (Some(1500), Position::Front));
        assert!(!parried.is_avoided() && !parried.is_cc_resisted());
        // With perfect and the unknown 0x80 beside it, still parried.
        assert!(parse(&made_up_hit(0x06, 2, 0x86, 0, 700, &[])).unwrap().is_parried());
        // 0x01, a shield block on a hit a player takes, is not a parry; nor is a plain hit.
        assert!(!parse(&made_up_hit(0x06, 2, 0x01, 2, 900, &[])).unwrap().is_parried());
        assert!(!parse(&made_up_hit(0x04, 2, 0, 0, 900, &[])).unwrap().is_parried());

        // Result 6 with an effect list and no damage: a stun (100000311) resisted. It is
        // still a miss to the accuracy column, as before.
        let resisted = parse(&made_up_hit(0x102, 6, 0, 2, 0, &[100_000_311])).unwrap();
        assert!(resisted.fully_parsed && resisted.is_cc_resisted() && resisted.is_avoided());
        assert!(!resisted.is_parried());
        // An evade isn't a resisted effect.
        assert!(!parse(&made_up_hit(0x02, 1, 0, 2, 0, &[])).unwrap().is_cc_resisted());
    }

    #[test]
    fn an_amount_below_zero_is_no_amount() {
        use crate::protocol::tests::encode_varint;
        let below = |n: i64| (-n) as u64;
        // Open world, 2026-12-31: an Elementalist's Spirit Communion on a spirit, for -32
        // (its IDs, skill and effect zeroed). The row's biggest hit read 18446744073710M.
        let cut = parse(&hex("80 80 00 04 00 80 00 00 00 00 00 fa 02 00 00 00 00 01 00 00 00 de 82 01 e0 ff ff ff ff ff ff ff ff 01 01 00")).unwrap();
        assert_eq!((cut.flags, cut.result, cut.damage), (0x04, 2, None));
        assert!(cut.fully_parsed && !cut.is_avoided(), "read to its last byte, and not a miss");

        // HP given back to the attacker: the hit keeps its damage and gives back nothing.
        let mut p = made_up_hit(0x404, 2, 0, 0, 1500, &[]);
        p.extend(encode_varint(below(42)));
        let hit = parse(&p).unwrap();
        assert_eq!((hit.damage, hit.healed, hit.fully_parsed), (Some(1500), 0, true));

        // A fall; and real amounts stay, however large: a kill hit of five times a player's
        // health, the largest in our recordings (scripted), and the largest there can be.
        assert_eq!(parse_fall(&[encode_varint(9000), encode_varint(below(1))].concat()), None);
        for most in [240_000, 500_000_000, i64::MAX as u64] {
            assert_eq!(parse(&made_up_hit(0x04, 2, 0, 0, most, &[])).unwrap().damage, Some(most));
        }
    }

    #[test]
    fn truncated_payload_is_rejected() {
        assert!(parse(&hex("f5 a1 02 04 00 ff 18")).is_none());
    }
}
