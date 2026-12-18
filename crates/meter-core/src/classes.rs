//! Player classes, identified by the first two digits of their skill IDs.
//!
//! Worked out from the skills each prefix uses (e.g. 18 has "Barrier Spell" and
//! "Chanter_equip weapon"; 14 has "Arrow Storm" and "Deadshot").

/// The class for a class code (a skill ID / 1,000,000), if it's a player class.
pub fn class_name(code: u32) -> Option<&'static str> {
    Some(match code {
        11 => "Gladiator",
        12 => "Templar",
        13 => "Assassin",
        14 => "Ranger",
        15 => "Sorcerer",
        16 => "Elementalist",
        17 => "Cleric",
        18 => "Chanter",
        // Season 2's new class (2026-12-16); the Korean game's data calls it Fighter.
        19 => "Brawler",
        _ => return None,
    })
}

/// The class code for a skill ID, if the skill belongs to a player class.
pub fn class_code_of_skill(skill: u32) -> Option<u32> {
    let code = skill / 1_000_000;
    class_name(code).map(|_| code)
}

/// A Brawler's skills in Rampage, by family (a skill ID's first four digits): the family
/// cast in Rampage, and the skill's own. Rampage is a stance (skill 1913), and while it
/// lasts each skill casts as another family with a cooldown of its own in the cast: one
/// button in game, two IDs here. From the skill names ("Whirlwind [Rampage]" beside
/// "Whirlwind"; 1947 is Flash Step's, named Shadowslicer in English) and a recording of
/// 2026-12-17: Brawlers cast Ascending Blow as 1915 23 times and as 1916 never, Chain Fist
/// as 1943 49 times and as 1942 twice.
const RAMPAGE_FORMS: [(u32, u32); 17] = [
    (1908, 1907),
    (1910, 1909),
    (1912, 1911),
    (1915, 1916),
    (1918, 1917),
    (1919, 1920),
    (1922, 1921),
    (1924, 1923),
    (1926, 1925),
    (1943, 1942),
    (1947, 1946),
    (1951, 1901),
    (1952, 1902),
    (1953, 1903),
    (1954, 1904),
    (1955, 1905),
    (1956, 1906),
];

/// The skill a button casts, whatever stance it's cast in: a Brawler's Rampage form as
/// its normal form (specialties and part kept), anything else as it is. For what goes by
/// button: cooldowns, and the skills on an action bar.
pub fn normal_form(skill: u32) -> u32 {
    match RAMPAGE_FORMS.iter().find(|(rampage, _)| skill / 10_000 == *rampage) {
        Some((_, normal)) => normal * 10_000 + skill % 10_000,
        None => skill,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rampage_form_is_its_skill() {
        // Ascending Blow [Rampage] with specialties 2 and 4, and Chain Fist's.
        assert_eq!(normal_form(19_150_240), 19_160_240);
        assert_eq!(normal_form(19_430_020), 19_420_020);
        // The normal forms, Rampage itself and other classes' skills are as they are.
        for id in [19_160_240, 19_130_130, 19_310_030, 18_120_120, 1_604_660, 0] {
            assert_eq!(normal_form(id), id);
        }
        // No family is both a Rampage form and a normal one.
        for (rampage, normal) in RAMPAGE_FORMS {
            assert!(!RAMPAGE_FORMS.iter().any(|(r, _)| *r == normal), "{rampage} -> {normal}");
        }
    }

    #[test]
    fn codes_and_skills() {
        assert_eq!(class_name(18), Some("Chanter"));
        assert_eq!(class_name(19), Some("Brawler"));
        assert_eq!(class_code_of_skill(18_010_340), Some(18));
        assert_eq!(class_code_of_skill(30_000_071), None); // Theostone, not a class
        assert_eq!(class_code_of_skill(1_216_760), None); // a mob skill
    }
}
