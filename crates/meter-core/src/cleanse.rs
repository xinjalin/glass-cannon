//! Cleanses: the skills that take debuffs off you and your party, and telling one happen.
//!
//! The game says when a skill takes an effect off someone: a `0x382c` entry of kind `07`
//! with reason 11, naming who cast the skill and which (see [`crate::buffs::Removal`]).
//! A cleanse is one of those whose skill is a cleanse. Nothing in the game's data or in
//! the apply messages says which debuffs a cleanse can take off, so the only sure way to
//! know is to have seen one do it: the app keeps a list from our recordings and adds to it
//! what it sees (see the app's `cleanse` module).

use crate::buffs::SkillRemoval;

/// The skills that cleanse, by base (`ccxx0000`), with what says so. The first three have
/// "Cleansing" among their properties in the skill details; the others cleanse with a
/// specialty chosen (its text in brackets), so a removal by one is that specialty at work.
pub const CLEANSE_SKILLS: [(u32, &str); 7] = [
    (17_120_000, "Radiant Recovery"),
    (17_290_000, "Absolution"),
    (18_120_000, "Recuperation"),
    // "50% chance to remove 1 debuff" (17100030).
    (17_100_000, "Healing Light"),
    // "Cleansing effect every 5s for the duration" (17160040).
    (17_160_000, "Benevolence"),
    // "Removes 5 debuff(s)" (18170030).
    (18_170_000, "Healing Touch"),
    // "Removes 1 Status Effect from the caster and nearby party members".
    (15_380_000, "Lumiel's Authority"),
];

/// Whether a skill (any variant: specialties, parts) is one of [`CLEANSE_SKILLS`].
pub fn is_cleanse_skill(skill: u32) -> bool {
    let base = skill - skill % 10_000;
    CLEANSE_SKILLS.iter().any(|(b, _)| *b == base)
}

/// Whether a skill removal is a cleanse at work: its skill is a cleanse, and what it took
/// off isn't the cleanse's own (a skill that heals over time can replace its own effect,
/// which is no debuff). Over our 66 recorded game flows, 462 removals by a cleanse skill,
/// in October's recordings and one of December's (Season 2): every one a debuff.
pub fn is_cleanse(r: &SkillRemoval) -> bool {
    is_cleanse_skill(r.skill) && r.effect / 100_000 != r.skill / 10_000
}

/// Whether a cleanse shows that what it took off can be cleansed, to be learned: also put
/// on by someone other than the one it came off, the cleanse's caster and `friend` (you
/// and your party), so nothing of your side's own is ever learned. In our recordings that
/// leaves out 2 of the 462: Stuns told as put on by the one stunned, Stuns known anyway.
pub fn teaches(r: &SkillRemoval, friend: impl Fn(u64) -> bool) -> bool {
    is_cleanse(r) && r.effect_source != r.target && r.effect_source != r.by && !friend(r.effect_source)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn removal(effect: u32, effect_source: u64, skill: u32) -> SkillRemoval {
        SkillRemoval { seq: 1, ts_us: 0, target: 10, instance: 5, effect, effect_source, by: 20, skill }
    }

    #[test]
    fn a_cleanse_by_its_skill_family() {
        // Radiant Recovery with specialties 1 and 3, Recuperation, Absolution.
        assert!(is_cleanse_skill(17_120_130) && is_cleanse_skill(18_120_000) && is_cleanse_skill(17_290_020));
        // Healing Light with its specialty, Lumiel's Authority.
        assert!(is_cleanse_skill(17_100_030) && is_cleanse_skill(15_380_000));
        // A Defiance (breaks its caster's own stun) and a Chanter's stacks used up.
        assert!(!is_cleanse_skill(17_240_000) && !is_cleanse_skill(18_730_010));
    }

    #[test]
    fn only_a_debuff_from_someone_else_is_learned() {
        let no_friends = |_| false;
        // A mob's Burn taken off by a Radiant Recovery.
        let burn = removal(12_000_161, 900, 17_120_130);
        assert!(is_cleanse(&burn) && teaches(&burn, no_friends));
        // The same by a Defiance: not a cleanse.
        let defiance = removal(12_000_161, 900, 17_240_000);
        assert!(!is_cleanse(&defiance) && !teaches(&defiance, no_friends));
        // A Recuperation's own heal over time (1812·00101) replaced by the next.
        assert!(!is_cleanse(&removal(181_200_101, 900, 18_120_000)));
        // Put on by the one it came off, by the cleanse's caster, or by a friend: a
        // cleanse (it flashes) but nothing learned.
        for (source, friend) in [(10, 0), (20, 0), (30, 30)] {
            let r = removal(12_000_161, source, 17_120_130);
            assert!(is_cleanse(&r) && !teaches(&r, |e| e == friend), "{source}");
        }
    }
}
