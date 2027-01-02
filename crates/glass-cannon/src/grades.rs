//! Gear grades for the inspect window: how close a piece's lines come to what Korea's top
//! players of the class carry on that slot.
//!
//! The method is the one kisk.app describes for its grades, on the counts it uses
//! (cielui.com's, of Korea's ranked players' gear from NC's armory; `line-shares.json`):
//!
//! - a line counts the share of the class's top players who carry it on that slot, times
//!   its roll over the largest roll any item of the slot has of it (from the game's
//!   item data; a skill line: its share);
//! - a piece's score is its lines' sum over the best piece of its slot: six of the most
//!   carried lines, at their largest rolls. 100 is that piece; a line under the eight
//!   most carried counts as nothing;
//! - a line the global game's gear rolls on a slot where Korea's doesn't (Move Speed on
//!   earrings, Might and Precision on accessories: the file's `global`) counts the share
//!   the class carries it at on the slot that carries it most, as kisk's table has it;
//! - the other way round, a line Korea's players are counted carrying that no item we know
//!   of rolls on the slot (Perfect Chance on a cloak) isn't asked of a piece: it's in no
//!   best piece and nothing to hope for, unless the piece itself has it;
//! - the letters are kisk's bands.
//!
//! Six lines and the game's own largest rolls are what bring kisk's grades out: a +15
//! guard with Might, Precision and Combat Speed at their best is 47 there and here, a
//! pair of boots with Move Speed and one carried skill 33 (November 2026).
//!
//! From the same sums comes what would raise a piece ([`LineShares::plan`]): which of
//! its lines to reroll, what to hope for in their place and what each would add at
//! most, and whether it has room for another line (crafted gear holds five, and a
//! Philosopher's Stone adds one more to a piece: six, the best piece's count).
//!
//! An Arcana has no lines, only skills with levels, and cielui doesn't count the skills
//! top players' Arcana carry. So an Arcana is graded by a stand-in of our own (see
//! [`LineShares::grade_arcana`]): each skill counts by how widely the class's top players
//! carry it on their gear, times its level, against the best card of its kind and grade
//! there can be. It isn't kisk's Arcana grade.
//!
//! Nothing is projected: a line that isn't fully bound counts at its size now. The counts
//! come three ways, and the window swaps between them: top players' PvE gear, their PvP
//! gear, or all of it. Our scores can differ a little from kisk's own (its counts are of
//! another day).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::arcana::Makeup;

/// Whose gear a piece is held against: top players' PvE gear, PvP gear, or all of it.
pub const MODES: [&str; 3] = ["pve", "pvp", "all"];

/// The letters, by the least score that earns each (kisk's bands).
pub const LETTERS: [(f64, &str); 7] = [(90.0, "BiS"), (55.0, "S+"), (35.0, "S"), (22.0, "A"), (12.0, "B"), (5.0, "C"), (0.0, "D")];

pub fn letter(score: f64) -> &'static str {
    LETTERS.iter().find(|(least, _)| score >= *least).map_or("D", |(_, l)| l)
}

/// The ways a piece can be scored (settings → general → gear grades by): as kisk.app
/// grades (this file's top), or as aion2index.com scores (see
/// [`LineShares::grade_held`]).
pub const SYSTEMS: [&str; 2] = ["kisk", "aion2index"];
/// aion2index's bands, by the least score that earns each.
pub const BANDS: [(f64, &str); 4] = [(75.0, "Radiant"), (55.0, "Strong"), (35.0, "Stirring"), (0.0, "Dormant")];
/// A line a tenth of the class's top players carry on a slot is on the class's list for
/// it, and one off the list counts as nothing: aion2index keeps a line 14% carry and
/// has one 5% carry replaced (November 2026).
const LISTED: f64 = 0.10;
/// What a line on the list but not among the slot's best counts, of a whole line.
const LISTED_COUNTS: f64 = 0.75;

/// A system's letters or bands, by the least score that earns each.
pub fn letters_of(system: &str) -> &'static [(f64, &'static str)] {
    if system == SYSTEMS[1] {
        &BANDS
    } else {
        &LETTERS
    }
}

pub fn letter_in(system: &str, score: f64) -> &'static str {
    let letters = letters_of(system);
    letters.iter().find(|(least, _)| score >= *least).map_or(letters[letters.len() - 1].1, |(_, l)| l)
}

/// What a line counts held against a slot's best (aion2index's way): all of a line when
/// its share is among the best `cut` marks, three quarters on the list, else nothing.
fn held_weight(share: f64, cut: f64) -> f64 {
    if share <= 0.0 {
        0.0
    } else if share >= cut {
        1.0
    } else if share >= LISTED {
        LISTED_COUNTS
    } else {
        0.0
    }
}

/// `line-shares.json`: who carries what (see `packet-lab line-shares`).
#[derive(Debug, Default, Deserialize)]
pub struct LineShares {
    #[serde(default)]
    source: Source,
    /// Each stat's name, by its ID.
    #[serde(default)]
    names: BTreeMap<String, String>,
    /// How many lines the best piece of each slot has.
    #[serde(default)]
    lines: BTreeMap<String, usize>,
    /// The largest roll of each line (by stat ID) on each slot.
    #[serde(default)]
    largest: BTreeMap<String, BTreeMap<String, f64>>,
    /// The lines (by stat ID) the global game's gear rolls on a slot that Korea's
    /// doesn't, so the counts have none of them there (see
    /// [`LineShares::stat_shares`]).
    #[serde(default)]
    global: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    modes: BTreeMap<String, Mode>,
}

#[derive(Debug, Default, Deserialize)]
struct Source {
    /// The day the counts are of.
    #[serde(default)]
    taken: String,
}

#[derive(Debug, Default, Deserialize)]
struct Mode {
    #[serde(default)]
    classes: BTreeMap<String, Class>,
}

#[derive(Debug, Default, Deserialize)]
struct Class {
    #[serde(default)]
    players: u64,
    #[serde(default)]
    slots: BTreeMap<String, Slot>,
}

#[derive(Debug, Default, Deserialize)]
struct Slot {
    /// How many pieces were counted.
    sample: u64,
    /// How many of them carry each line, by stat ID.
    #[serde(default)]
    stats: BTreeMap<String, u64>,
    /// And each skill, by its ID.
    #[serde(default)]
    skills: BTreeMap<String, u64>,
}

/// Each stat line of a slot, by its ID: the share of the class's top players carrying it,
/// and whether that share is of another slot (see [`LineShares::stat_shares`]).
type StatShares<'a> = BTreeMap<&'a str, (f64, bool)>;

/// A line's part in a grade.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct LineGrade {
    /// The share of the class's top players who carry it on this slot (0 to 1; 0 when it
    /// isn't among the eight most carried).
    pub share: f64,
    /// Its roll over the slot's largest (0 to 1; 1 for a skill).
    pub of_largest: f64,
    /// The share is of another slot: Korea's gear doesn't roll this line here, so it
    /// counts as on the slot the class carries it most.
    pub elsewhere: bool,
    /// How much of a whole line it counts as in the system graded by (0 to 1): its
    /// share times its roll (kisk's way), or all, three quarters or nothing
    /// (aion2index's).
    pub weight: f64,
}

impl LineGrade {
    /// A line as kisk counts it: its share times its roll over the largest.
    fn of(share: f64, of_largest: f64, elsewhere: bool) -> Self {
        Self { share, of_largest, elsewhere, weight: share * of_largest }
    }
}

/// A piece's grade.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Grade {
    /// 0 to 100: 100 is the best piece of the slot.
    pub score: f64,
    pub letter: &'static str,
}

/// A line worth rerolling, and what it counts toward the piece's score now.
#[derive(Debug, Clone, PartialEq)]
pub struct Reroll {
    /// Its place among the lines given (stats, then skills).
    pub line: usize,
    pub now: f64,
}

/// A line to hope for in a reroll: a stat (by ID) or a skill, the share of top players
/// carrying it on the slot, and what it would add to the piece's score.
#[derive(Debug, Clone, PartialEq)]
pub struct Hope {
    pub id: String,
    pub skill: bool,
    pub share: f64,
    pub adds: f64,
    /// As [`LineGrade::elsewhere`].
    pub elsewhere: bool,
}

/// What would raise a piece's grade.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    /// The lines worth rerolling, the one that counts least first.
    pub rerolls: Vec<Reroll>,
    /// Every line is: starting the piece's lines over is the way.
    pub reset_all: bool,
    /// What to hope for, the most valuable first (lines the piece doesn't have).
    pub hopes: Vec<Hope>,
    /// Where the piece ends with each reroll landed on the best line it could, at the
    /// best this piece rolls.
    pub potential: Grade,
    /// How many more lines it could hold (see [`LineShares::plan`]), and what the best
    /// ones the rerolls leave would add together.
    pub room: usize,
    pub room_adds: f64,
}

/// A reroll has to add this much to the score to be worth saying.
const WORTH_A_REROLL: f64 = 2.0;
/// How many lines to hope for are listed.
const HOPES: usize = 6;
/// A new line's best roll over the slot's largest, for a piece whose own lines don't say
/// (gear of the levels worn at the level cap rolls nine tenths of it and more).
const USUAL_ROLL: f64 = 0.9;

/// A line of the best piece of a slot (see [`LineShares::ideal`]).
#[derive(Debug, Clone, PartialEq)]
pub struct IdealLine {
    /// A stat's ID, or a skill's.
    pub id: String,
    pub skill: bool,
    /// The share of the class's top players carrying it on the slot.
    pub share: f64,
    /// A stat's largest roll on the slot (none for a skill, or where no roll is known).
    pub largest: Option<f64>,
    /// As [`LineGrade::elsewhere`].
    pub elsewhere: bool,
}

/// A skill of the best Arcana there can be (see [`LineShares::grade_arcana`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ArcanaLine {
    pub id: u32,
    pub level: u8,
    /// The share of the class's top players carrying it on their gear.
    pub share: f64,
}

/// An Arcana's grade, and the best card it's held against: all from the one best card, so
/// that they can't say different things.
#[derive(Debug, Clone, PartialEq)]
pub struct ArcanaGrade {
    pub grade: Grade,
    /// Each skill's part, in the order given.
    pub parts: Vec<LineGrade>,
    /// The skills of the best card that are counted, the most carried first (a few pools
    /// have fewer counted than a card holds: whichever fill it up count nothing).
    pub best: Vec<ArcanaLine>,
    /// What would raise it: the best card's skills this one lacks, the most carried first,
    /// and the skills of its own that they'd stand in for, the least carried first.
    pub wanted: Vec<ArcanaLine>,
    pub weakest: Vec<Reroll>,
}

/// What a piece was held against, for the window to say.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Against {
    pub mode: String,
    /// How many of the class's players were counted.
    pub players: u64,
}

/// The slot's name in the counts, by the index's slot number (both earrings are
/// "Earring"). None for a slot that isn't graded (belt, amulet, runes, Arcana).
pub fn slot_key(slot: u64) -> Option<&'static str> {
    Some(match slot {
        1 => "MainHand",
        2 => "SubHand",
        3 => "Helmet",
        4 => "Shoulder",
        5 => "Torso",
        6 => "Pants",
        7 => "Gloves",
        8 => "Boots",
        19 => "Cape",
        10 => "Necklace",
        11 | 12 => "Earring",
        13 | 14 => "Ring",
        15 | 16 => "Bracelet",
        _ => return None,
    })
}

/// The Arcana slots, by the index's slot number (the sixth is Season 2's).
pub fn is_arcana(slot: u64) -> bool {
    (41..=46).contains(&slot)
}

/// A roll as a number: "9.7%", "+31", "1,204".
pub fn roll(value: &str) -> Option<f64> {
    let cleaned: String = value.chars().filter(|c| c.is_ascii_digit() || matches!(c, '.' | '-')).collect();
    cleaned.parse().ok().filter(|v: &f64| v.is_finite())
}

impl LineShares {
    pub fn taken(&self) -> &str {
        &self.source.taken
    }

    /// A stat's name by its ID (the ID when it has none).
    pub fn name(&self, id: &str) -> String {
        self.names.get(id).cloned().unwrap_or_else(|| id.to_string())
    }

    /// What would raise a piece's grade: its stat lines (ID and roll) and skills as
    /// [`LineShares::grade`] takes them, and how many lines it can hold (its own count
    /// and the one a Philosopher's Stone adds).
    ///
    /// The piece's lines, least valuable first, are set against the most valuable lines
    /// it doesn't have: a line is worth rerolling while the best one left would add
    /// [`WORTH_A_REROLL`] points over it. A new stat line is taken at the best this
    /// piece rolls: as its best line stands against the slot's largest (a line's roll is
    /// somewhere in its range, so what a reroll adds is "up to"). None when the piece
    /// can't be graded.
    pub fn plan(&self, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64], holds: usize) -> Option<Plan> {
        let (_, parts) = self.grade(mode, class, slot, stats, skills)?;
        let key = slot_key(slot)?;
        let (counted, lines) = self.stat_shares(self.class(mode, class)?, key, stats)?;
        let share = |count: u64| (count as f64 / counted.sample as f64).min(1.0);
        let mut shares: Vec<f64> = lines.values().map(|(s, _)| *s).chain(counted.skills.values().map(|c| share(*c))).collect();
        shares.sort_by(|a, b| b.total_cmp(a));
        let best: f64 = shares.iter().take(self.lines.get(key).copied().unwrap_or(shares.len()).max(1)).sum();
        let point = 100.0 / best;
        // What each line counts now.
        let full: Vec<f64> = parts.iter().map(|p| p.share * p.of_largest * point).collect();
        // The best this piece rolls against the slot's largest: its best line's.
        let item_roll = parts.iter().take(stats.len()).zip(stats).filter(|(_, (id, _))| self.largest.get(key).is_some_and(|l| l.contains_key(*id))).map(|(p, _)| p.of_largest).fold(0.0, f64::max);
        let item_roll = if item_roll > 0.0 { item_roll } else { USUAL_ROLL };
        // What it could have instead, the most valuable first.
        let mut hopes: Vec<Hope> = lines
            .iter()
            .filter(|(id, _)| !stats.iter().any(|(have, _)| *have == **id))
            .map(|(id, (s, elsewhere))| Hope { id: id.to_string(), skill: false, share: *s, adds: s * item_roll * point, elsewhere: *elsewhere })
            .chain(counted.skills.iter().filter(|(id, _)| !skills.iter().any(|have| have.to_string() == **id)).map(|(id, c)| Hope { id: id.clone(), skill: true, share: share(*c), adds: share(*c) * point, elsewhere: false }))
            .collect();
        hopes.sort_by(|a, b| b.adds.total_cmp(&a.adds));
        let mut order: Vec<usize> = (0..full.len()).collect();
        order.sort_by(|a, b| full[*a].total_cmp(&full[*b]));
        let mut rerolls = Vec::new();
        let mut potential: f64 = full.iter().sum();
        for (line, hope) in order.iter().zip(&hopes) {
            if hope.adds - full[*line] < WORTH_A_REROLL {
                break;
            }
            potential += hope.adds - full[*line];
            rerolls.push(Reroll { line: *line, now: full[*line] });
        }
        let potential = potential.clamp(0.0, 100.0);
        // Lines it could still be given (never more than the best piece has): the best of
        // what the rerolls don't take.
        let room = holds.min(self.lines.get(key).copied().unwrap_or(0)).saturating_sub(full.len());
        let room_adds = hopes.iter().skip(rerolls.len()).take(room).map(|h| h.adds).sum();
        hopes.truncate(HOPES);
        Some(Plan { reset_all: full.len() > 1 && rerolls.len() == full.len(), rerolls, hopes, potential: Grade { score: potential, letter: letter(potential) }, room, room_adds })
    }

    /// The best piece of a slot for a class, as the system chosen takes it (what a score of
    /// 100 is) for a piece with these lines: the stats and skills its top players carry
    /// most there, the most carried first. As many as the best piece in the game has
    /// (kisk's way), or as this piece holds as it is (aion2index's). None for a slot that
    /// isn't graded or has no counts.
    pub fn ideal(&self, system: &str, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64]) -> Option<Vec<IdealLine>> {
        let key = slot_key(slot)?;
        let (counted, lines) = self.stat_shares(self.class(mode, class)?, key, stats)?;
        let share = |count: u64| (count as f64 / counted.sample as f64).min(1.0);
        let largest = self.largest.get(key);
        let mut all: Vec<IdealLine> = lines
            .iter()
            .map(|(id, (s, elsewhere))| IdealLine { id: id.to_string(), skill: false, share: *s, largest: largest.and_then(|l| l.get(*id)).copied(), elsewhere: *elsewhere })
            .chain(counted.skills.iter().map(|(id, c)| IdealLine { id: id.clone(), skill: true, share: share(*c), largest: None, elsewhere: false }))
            .collect();
        // Of two carried alike, one the piece has first, then stats before skills and then by
        // ID: the same order every time.
        let lacks = |l: &IdealLine| if l.skill { !skills.iter().any(|s| s.to_string() == l.id) } else { !stats.iter().any(|(id, _)| *id == l.id) };
        all.sort_by(|a, b| b.share.total_cmp(&a.share).then_with(|| lacks(a).cmp(&lacks(b))).then_with(|| a.skill.cmp(&b.skill)).then_with(|| a.id.cmp(&b.id)));
        let most = if system == SYSTEMS[1] { stats.len() + skills.len() } else { self.lines.get(key).copied().unwrap_or(all.len()).max(1) };
        all.truncate(most);
        Some(all).filter(|a| !a.is_empty())
    }

    /// Whether a stat rolls in percent ("9.6%") and not whole numbers ("32"). The counts
    /// don't say; a percentage rolls in tenths, so it's a stat whose largest roll on
    /// some slot isn't whole (Combat Speed is 13.0 on a weapon and 7.3 on gloves).
    pub fn percent(&self, id: &str) -> bool {
        self.largest.values().any(|l| l.get(id).is_some_and(|v| v.fract() != 0.0))
    }

    /// The lines (by name) some item we know of rolls on a slot, each with its ID and
    /// largest roll, for the tests of what's recommended.
    #[cfg(test)]
    pub fn rolls_on(&self, slot: u64) -> BTreeMap<String, (String, f64)> {
        slot_key(slot).and_then(|key| self.largest.get(key)).into_iter().flatten().map(|(id, v)| (self.name(id), (id.clone(), *v))).collect()
    }

    /// There are counts to grade by.
    pub fn any(&self) -> bool {
        self.modes.values().any(|m| !m.classes.is_empty())
    }

    /// The share of a class's top players carrying each stat line on a slot, and the
    /// slot's counts. Beside the lines counted there come the ones only the global
    /// game's gear rolls on the slot (`global`): Korea's gear can't have them there, so
    /// nobody is counted carrying them. Each takes the share the class carries it at on
    /// the slot that carries it most, which is how kisk.app's own table has them (Move
    /// Speed on earrings as on boots, Might and Precision on accessories as on the
    /// weapon), flagged as from elsewhere. A line counted on the slot keeps its count.
    ///
    /// Left out is the reverse: a line counted there that no item we know of rolls on the
    /// slot (none has a largest roll). Nobody can be told to get it, and a best piece with it
    /// couldn't be had. A piece that has it (`worn`, its stat lines) shows that it does
    /// roll, and is graded with it. Where no largest rolls are known at all, nothing is.
    fn stat_shares<'a>(&'a self, c: &'a Class, key: &str, worn: &[(&str, &str)]) -> Option<(&'a Slot, StatShares<'a>)> {
        let counted = c.slots.get(key).filter(|s| s.sample > 0)?;
        let share_in = |s: &Slot, id: &str| s.stats.get(id).map(|n| (*n as f64 / s.sample as f64).min(1.0));
        let rolls = |id: &str| self.largest.get(key).is_none_or(|l| l.contains_key(id)) || worn.iter().any(|(have, _)| *have == id);
        let mut shares: StatShares = counted.stats.keys().filter(|id| rolls(id)).filter_map(|id| Some((id.as_str(), (share_in(counted, id)?, false)))).collect();
        for id in self.global.get(key).into_iter().flatten() {
            if shares.contains_key(id.as_str()) {
                continue;
            }
            let most = c.slots.iter().filter(|(k, s)| k.as_str() != key && s.sample > 0).filter_map(|(_, s)| share_in(s, id)).fold(0.0, f64::max);
            if most > 0.0 {
                shares.insert(id.as_str(), (most, true));
            }
        }
        Some((counted, shares))
    }

    fn class(&self, mode: &str, class: &str) -> Option<&Class> {
        // Season 2's Brawler is the Korean game's Fighter (권성), whose counts these are, and
        // the Elementalist its Spiritmaster.
        let class = match class.trim() {
            c if c.eq_ignore_ascii_case("Brawler") => "Fighter",
            c if c.eq_ignore_ascii_case("Elementalist") => "Spiritmaster",
            c => c,
        };
        self.modes.get(mode)?.classes.iter().find(|(name, _)| name.eq_ignore_ascii_case(class)).map(|(_, c)| c)
    }

    /// Whose gear a class is held against in this mode, if there are counts for it.
    pub fn against(&self, mode: &str, class: &str) -> Option<Against> {
        self.class(mode, class).map(|c| Against { mode: mode.to_string(), players: c.players })
    }

    /// How widely a class's top players carry each skill on their gear: its share on the
    /// slot that carries it most.
    fn skill_shares(&self, mode: &str, class: &str) -> Option<BTreeMap<&str, f64>> {
        let c = self.class(mode, class)?;
        let mut most: BTreeMap<&str, f64> = BTreeMap::new();
        for slot in c.slots.values().filter(|s| s.sample > 0) {
            for (id, count) in &slot.skills {
                let share = (*count as f64 / slot.sample as f64).min(1.0);
                let now = most.entry(id.as_str()).or_insert(0.0);
                *now = now.max(share);
            }
        }
        Some(most)
    }

    /// Grades an Arcana by its skills (ID and level) against the best card there can be of
    /// its kind and grade (`makeup`, by the arcana calculator's rules). A stand-in, since
    /// nobody counts the skills top players' Arcana carry:
    ///
    /// - a skill counts how widely the class's top players carry it on their gear (its
    ///   share on the slot that carries it most), times its level;
    /// - the best card has the most carried skills of those its kind can carry, with the
    ///   levels a card of its grade has on the most carried of them, as high as a skill
    ///   gets. That card is 100, and nothing a card can't carry counts against it.
    ///
    /// Each skill's part: its share, and its level over the highest a skill gets. None
    /// where there are no counts, and for a card the rules say there can't be: what would
    /// be said of it would be wrong.
    pub fn grade_arcana(&self, mode: &str, class: &str, makeup: &Makeup, skills: &[(u64, u64)]) -> Option<ArcanaGrade> {
        if !makeup.allows(skills) {
            return None;
        }
        let shares = self.skill_shares(mode, class)?;
        let share = |id: u64| shares.get(id.to_string().as_str()).copied().unwrap_or(0.0);
        let have: Vec<u64> = skills.iter().map(|(id, _)| *id).collect();
        let card: Vec<ArcanaLine> = makeup.best(&|id| share(u64::from(id)), &have).into_iter().map(|(id, level)| ArcanaLine { id, level, share: share(u64::from(id)) }).collect();
        let whole: f64 = card.iter().map(|l| l.share * f64::from(l.level)).sum();
        if whole <= 0.0 {
            return None;
        }
        let point = 100.0 / whole;
        let parts: Vec<LineGrade> = skills.iter().map(|(id, level)| LineGrade::of(share(*id), *level as f64 / f64::from(makeup.max_level()), false)).collect();
        let score = (point * skills.iter().map(|(id, level)| share(*id) * *level as f64).sum::<f64>()).clamp(0.0, 100.0);

        // What it lacks goes into the places it has left, then in place of what few carry, as
        // long as that is worth saying (as with a piece's rerolls).
        let places = card.len().saturating_sub(skills.len());
        let mut extra: Vec<usize> = (0..skills.len()).filter(|i| !card.iter().any(|l| u64::from(l.id) == have[*i])).collect();
        extra.sort_by(|a, b| parts[*a].share.total_cmp(&parts[*b].share));
        let (mut wanted, mut weakest) = (Vec::new(), Vec::new());
        for (n, line) in card.iter().filter(|l| !have.contains(&u64::from(l.id))).enumerate() {
            let out = n.checked_sub(places).and_then(|i| extra.get(i)).copied();
            let (now, level) = out.map_or((0.0, 1), |i| (parts[i].share, skills[i].1));
            if (line.share - now) * level as f64 * point < WORTH_A_REROLL {
                break;
            }
            wanted.push(*line);
            weakest.extend(out.map(|i| Reroll { line: i, now: now * level as f64 * point }));
        }
        let best = card.into_iter().filter(|l| l.share > 0.0).collect();
        Some(ArcanaGrade { grade: Grade { score, letter: letter(score) }, parts, best, wanted, weakest })
    }

    /// A piece graded in the system chosen (one of [`SYSTEMS`]).
    pub fn grade_by(&self, system: &str, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64]) -> Option<(Grade, Vec<LineGrade>)> {
        if system == SYSTEMS[1] {
            self.grade_held(mode, class, slot, stats, skills)
        } else {
            self.grade(mode, class, slot, stats, skills)
        }
    }

    /// The slot's lines' shares (stats, with the global-only ones, and skills), and the
    /// share that makes a line one of the best `held` of them: the `held`-th highest.
    fn held_cut(lines: &StatShares, counted: &Slot, held: usize) -> f64 {
        let mut all: Vec<f64> = lines.values().map(|(s, _)| *s).chain(counted.skills.values().map(|c| (*c as f64 / counted.sample as f64).min(1.0))).collect();
        all.sort_by(|a, b| b.total_cmp(a));
        all.get(held.saturating_sub(1)).copied().unwrap_or(0.0)
    }

    /// Grades a piece as aion2index.com scores one (worked out from the scores its
    /// pages show, which this reproduces): against the best lines the piece can hold as
    /// it is, not the best piece in the game.
    ///
    /// - each line the piece holds is an equal part of 100 (a quarter each for four);
    /// - a line among the slot's best counts whole: the most carried lines, as many as
    ///   the piece holds;
    /// - a line on the class's list for the slot but not among those counts three
    ///   quarters ([`LISTED`]); any other counts nothing;
    /// - how big a line rolled doesn't count.
    ///
    /// So a weapon with three of its slot's best lines is near 100 (kisk's way has it
    /// near 50: half of a six-line best piece). The shares are the same counts kisk's
    /// way uses, the global-only lines included; aion2index has lists of its own, so a
    /// piece can come out a line's worth apart from its page.
    pub fn grade_held(&self, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64]) -> Option<(Grade, Vec<LineGrade>)> {
        let key = slot_key(slot)?;
        let (counted, lines) = self.stat_shares(self.class(mode, class)?, key, stats)?;
        let held = stats.len() + skills.len();
        if held == 0 {
            return None;
        }
        let cut = Self::held_cut(&lines, counted, held);
        let largest = self.largest.get(key);
        let mut parts = Vec::with_capacity(held);
        for (id, value) in stats {
            let (share, elsewhere) = lines.get(*id).copied().unwrap_or((0.0, false));
            // Its roll is shown, though it doesn't count here.
            let most = largest.and_then(|l| l.get(*id)).copied().filter(|v| *v > 0.0);
            let of_largest = match (roll(value), most) {
                (Some(v), Some(most)) => (v / most).clamp(0.0, 1.0),
                _ => 1.0,
            };
            parts.push(LineGrade { share, of_largest, elsewhere, weight: held_weight(share, cut) });
        }
        for id in skills {
            let share = counted.skills.get(&id.to_string()).map_or(0.0, |c| (*c as f64 / counted.sample as f64).min(1.0));
            parts.push(LineGrade { share, of_largest: 1.0, elsewhere: false, weight: held_weight(share, cut) });
        }
        let score = (100.0 * parts.iter().map(|p| p.weight).sum::<f64>() / held as f64).clamp(0.0, 100.0);
        Some((Grade { score, letter: letter_in(SYSTEMS[1], score) }, parts))
    }

    /// What would raise a piece's grade, aion2index's way: the lines that count nothing
    /// are the ones to replace (a line on the list is kept), each for the most carried
    /// line the piece lacks; a line among the slot's best adds a whole line's part, one
    /// on the list three quarters. The piece is held against what it holds, so there's
    /// no room to count for another line.
    pub fn plan_held(&self, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64]) -> Option<Plan> {
        let (grade, parts) = self.grade_held(mode, class, slot, stats, skills)?;
        let key = slot_key(slot)?;
        let (counted, lines) = self.stat_shares(self.class(mode, class)?, key, stats)?;
        let held = parts.len();
        let cut = Self::held_cut(&lines, counted, held);
        let point = 100.0 / held as f64;
        let mut hopes: Vec<Hope> = lines
            .iter()
            .filter(|(id, _)| !stats.iter().any(|(have, _)| *have == **id))
            .map(|(id, (s, elsewhere))| Hope { id: id.to_string(), skill: false, share: *s, adds: held_weight(*s, cut) * point, elsewhere: *elsewhere })
            .chain(counted.skills.iter().filter(|(id, _)| !skills.iter().any(|have| have.to_string() == **id)).map(|(id, c)| {
                let s = (*c as f64 / counted.sample as f64).min(1.0);
                Hope { id: id.clone(), skill: true, share: s, adds: held_weight(s, cut) * point, elsewhere: false }
            }))
            .filter(|h| h.adds > 0.0)
            .collect();
        hopes.sort_by(|a, b| b.adds.total_cmp(&a.adds).then(b.share.total_cmp(&a.share)));
        let mut rerolls = Vec::new();
        let mut potential = grade.score;
        for (line, hope) in parts.iter().enumerate().filter(|(_, p)| p.weight == 0.0).map(|(i, _)| i).zip(&hopes) {
            potential += hope.adds;
            rerolls.push(Reroll { line, now: 0.0 });
        }
        let potential = potential.clamp(0.0, 100.0);
        hopes.truncate(HOPES);
        Some(Plan { reset_all: held > 1 && rerolls.len() == held, rerolls, hopes, potential: Grade { score: potential, letter: letter_in(SYSTEMS[1], potential) }, room: 0, room_adds: 0.0 })
    }

    /// Grades a piece: its stat lines (stat ID and roll as written) and the skills it
    /// raises (by ID), for a class, on a slot. Each line's part comes back in the order
    /// given (stats, then skills). None when there are no counts for the class or slot.
    pub fn grade(&self, mode: &str, class: &str, slot: u64, stats: &[(&str, &str)], skills: &[u64]) -> Option<(Grade, Vec<LineGrade>)> {
        let key = slot_key(slot)?;
        let c = self.class(mode, class)?;
        let (counted, lines) = self.stat_shares(c, key, stats)?;
        let share = |count: u64| (count as f64 / counted.sample as f64).min(1.0);
        // The best piece: the most carried lines, stats and skills alike, as many as top
        // players' pieces carry, each at its largest roll.
        let mut shares: Vec<f64> = lines.values().map(|(s, _)| *s).chain(counted.skills.values().map(|c| share(*c))).collect();
        shares.sort_by(|a, b| b.total_cmp(a));
        let best: f64 = shares.iter().take(self.lines.get(key).copied().unwrap_or(shares.len()).max(1)).sum();
        if best <= 0.0 {
            return None;
        }
        let largest = self.largest.get(key);
        let mut parts = Vec::with_capacity(stats.len() + skills.len());
        for (id, value) in stats {
            // A line no item we know of rolls on this slot, and here it is: at its full
            // share, having nothing to measure its roll against.
            let most = largest.and_then(|l| l.get(*id)).copied().filter(|v| *v > 0.0);
            let of_largest = match (roll(value), most) {
                (Some(v), Some(most)) => (v / most).clamp(0.0, 1.0),
                (Some(_), None) => 1.0,
                _ => 0.0,
            };
            let (share, elsewhere) = lines.get(*id).copied().unwrap_or((0.0, false));
            parts.push(LineGrade::of(share, of_largest, elsewhere));
        }
        for id in skills {
            parts.push(LineGrade::of(counted.skills.get(&id.to_string()).map_or(0.0, |c| share(*c)), 1.0, false));
        }
        let score = (100.0 * parts.iter().map(|p| p.share * p.of_largest).sum::<f64>() / best).clamp(0.0, 100.0);
        Some((Grade { score, letter: letter(score) }, parts))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_best_piece_of_a_slot_is_its_most_carried_lines() {
        let s = shares();
        // Three lines to the best boots: Move Speed (all), Perfect (90%), then Attack and
        // a skill at 80% each, the stat first.
        let ideal = |mode, class, slot| s.ideal("kisk", mode, class, slot, &[], &[]);
        let best = ideal("pve", "chanter", 8).unwrap();
        assert_eq!(best.iter().map(|l| (l.id.as_str(), l.skill, (l.share * 100.0).round() as u32, l.largest)).collect::<Vec<_>>(), [("MoveSpeed", false, 100, Some(29.4)), ("Perfect", false, 90, Some(6.4)), ("WeaponFixingDamage", false, 80, Some(23.0))]);
        // What a score of 100 is made of: the piece with those lines at those rolls.
        let (grade, _) = s.grade("pve", "Chanter", 8, &[("MoveSpeed", "29.4%"), ("Perfect", "6.4%"), ("WeaponFixingDamage", "23")], &[]).unwrap();
        assert!((grade.score - 100.0).abs() < 1e-9);
        // PvP's counts are their own; a slot that isn't graded, or a class not counted, has none.
        assert_eq!(ideal("pvp", "Chanter", 8).unwrap().iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), ["MoveSpeed", "Critical"]);
        assert!(ideal("pve", "Chanter", 41).is_none() && ideal("pve", "Chanter", 1).is_none() && ideal("pve", "Bard", 8).is_none());
        // Of two carried alike, the one the piece has: the skill, here, and not attack.
        assert_eq!(s.ideal("kisk", "pve", "Chanter", 8, &[], &[18_760_000]).unwrap()[2].id, "18760000");
        // aion2index's 100 is as many of them as the piece holds as it is, and no more.
        let held = |stats: &[(&str, &str)], skills: &[u64]| s.ideal("aion2index", "pve", "Chanter", 8, stats, skills).unwrap().iter().map(|l| l.id.clone()).collect::<Vec<_>>();
        assert_eq!(held(&[("Block", "26")], &[18_750_000]), ["MoveSpeed", "Perfect"]);
        assert_eq!(held(&[("Block", "26"), ("CON", "9"), ("Critical", "9")], &[18_750_000]), ["MoveSpeed", "Perfect", "WeaponFixingDamage", "18760000"]);
        // A stat that rolls in tenths somewhere is a percentage; one that never does is a number.
        assert!(s.percent("MoveSpeed") && s.percent("Perfect") && !s.percent("WeaponFixingDamage") && !s.percent("Critical") && !s.percent("Nothing"));
    }

    /// Chanters' boots, as the counts have them, with a best piece of three lines.
    fn shares() -> LineShares {
        serde_json::from_value(serde_json::json!({
            "source": { "taken": "2026-11-27" },
            "names": { "MoveSpeed": "Move Speed" },
            "lines": { "Boots": 3 },
            "largest": { "Boots": { "MoveSpeed": 29.4, "Perfect": 6.4, "WeaponFixingDamage": 23.0, "Critical": 25.0 } },
            "modes": {
                "pve": { "classes": { "Chanter": { "players": 758, "slots": { "Boots": {
                    "sample": 700, "stats": { "MoveSpeed": 700, "Perfect": 630, "WeaponFixingDamage": 560, "Critical": 70 }, "skills": { "18760000": 560, "18750000": 350 } } } } } },
                "pvp": { "classes": { "Chanter": { "players": 300, "slots": { "Boots": { "sample": 100, "stats": { "MoveSpeed": 100, "Critical": 50 }, "skills": {} } } } } }
            }
        }))
        .unwrap()
    }

    #[test]
    fn a_piece_is_scored_against_the_best_of_its_slot() {
        let s = shares();
        // The best piece: move speed (100%), perfect (90%) and attack or the skill (80%).
        let best = 1.0 + 0.9 + 0.8;
        // Move speed a third of the largest roll, a line nobody carries, a skill 80% carry
        // and one nobody does.
        let (grade, parts) = s.grade("pve", "Chanter", 8, &[("MoveSpeed", "9.8%"), ("Block", "26")], &[18_760_000, 18_730_000]).unwrap();
        assert_eq!(parts.len(), 4);
        assert!((parts[0].share - 1.0).abs() < 1e-9 && (parts[0].of_largest - 9.8 / 29.4).abs() < 1e-9);
        // (No item's range has Block on boots here: nothing to measure it against.)
        assert_eq!((parts[1].share, parts[1].of_largest), (0.0, 1.0));
        assert_eq!((parts[2].share, parts[2].of_largest, parts[3].share), (0.8, 1.0, 0.0));
        let want = 100.0 * (9.8 / 29.4 + 0.8) / best;
        assert!((grade.score - want).abs() < 1e-9, "{} vs {want}", grade.score);
        assert_eq!(grade.letter, "S");
        // The best piece itself is 100; a roll past the largest doesn't count for more.
        let (top, _) = s.grade("pve", "chanter", 8, &[("MoveSpeed", "29.4%"), ("Perfect", "7"), ("WeaponFixingDamage", "+23")], &[]).unwrap();
        assert_eq!((top.score, top.letter), (100.0, "BiS"));
        // Nothing anyone carries: 0, a D.
        let (none, _) = s.grade("pve", "Chanter", 8, &[("Block", "26")], &[]).unwrap();
        assert_eq!((none.score, none.letter), (0.0, "D"));
    }

    #[test]
    fn a_plan_rerolls_the_lines_that_count_least() {
        let s = shares();
        // Boots with move speed at nine tenths of the largest, a line nobody carries, and a
        // skill nobody carries. A point is 100 over the best three (2.7).
        let point = 100.0 / 2.7;
        let p = s.plan("pve", "Chanter", 8, &[("MoveSpeed", "26.46%"), ("Block", "26")], &[18_730_000], 3).unwrap();
        // The two worthless lines are the ones to reroll; move speed is kept.
        assert_eq!(p.rerolls.iter().map(|r| (r.line, r.now)).collect::<Vec<_>>(), [(1, 0.0), (2, 0.0)]);
        assert!(!p.reset_all);
        // Hoped for: what's carried most and isn't on it. A new stat line is taken to roll
        // as this piece's best does, nine tenths of the largest: perfect (90%), then the
        // skill four in five carry (a skill counts whole), then attack.
        assert_eq!(p.hopes.iter().map(|h| (h.id.as_str(), h.skill)).collect::<Vec<_>>(), [("Perfect", false), ("18760000", true), ("WeaponFixingDamage", false), ("18750000", true), ("Critical", false)]);
        assert!((p.hopes[0].adds - 0.9 * 0.9 * point).abs() < 1e-9 && (p.hopes[1].adds - 0.8 * point).abs() < 1e-9);
        // Move speed kept, the two rerolls landed on the best two.
        assert!((p.potential.score - (0.9 + 0.81 + 0.8) * point).abs() < 1e-9 && p.potential.letter == "BiS", "{}", p.potential.score);
        // It has as many lines as the best piece: no room for more, whatever it holds.
        assert_eq!(s.plan("pve", "Chanter", 8, &[("MoveSpeed", "26.46%"), ("Block", "26")], &[18_730_000], 6).unwrap().room, 0);
        assert_eq!((p.room, p.room_adds), (0, 0.0));
        // Nothing worth carrying on it: start over.
        let p = s.plan("pve", "Chanter", 8, &[("Block", "26"), ("CON", "9")], &[], 3).unwrap();
        assert!(p.reset_all && p.rerolls.len() == 2);
        // Two lines, and it holds three: room for one more, the best the rerolls leave. A
        // piece that holds only its two has none.
        assert_eq!(s.plan("pve", "Chanter", 8, &[("Block", "26"), ("CON", "9")], &[], 2).unwrap().room, 0);
        assert!(p.room == 1 && (p.room_adds - p.hopes[2].adds).abs() < 1e-9 && p.room_adds > 0.0);
        // The best piece has nothing to reroll.
        let p = s.plan("pve", "Chanter", 8, &[("MoveSpeed", "29.4%"), ("Perfect", "6.4"), ("WeaponFixingDamage", "23")], &[], 3).unwrap();
        assert!(p.rerolls.is_empty() && !p.reset_all && p.potential.score == 100.0);
        assert!(s.plan("pve", "Templar", 8, &[], &[], 3).is_none());
        assert_eq!((s.name("MoveSpeed"), s.name("Nope")), ("Move Speed".to_string(), "Nope".to_string()));
    }

    /// A line counted in Korea that no item we know of rolls on the slot is asked of nobody,
    /// and counts on a piece that has it.
    #[test]
    fn a_line_the_slot_cant_roll_is_recommended_to_nobody() {
        let s: LineShares = serde_json::from_value(serde_json::json!({
            "lines": { "Cape": 2 },
            "largest": { "Cape": { "HardHit": 2.0, "DamageRatio": 2.0, "WIS": 20.0 } },
            "modes": { "pve": { "classes": { "Chanter": { "players": 100, "slots": { "Cape": { "sample": 100, "stats": { "HardHit": 100, "Perfect": 95, "DamageRatio": 60, "WIS": 20 } } } } } } }
        }))
        .unwrap();
        let ids = |lines: Option<Vec<IdealLine>>| lines.unwrap().into_iter().map(|l| l.id).collect::<Vec<_>>();
        for system in SYSTEMS {
            // The best cloak goes without it, and scores 100.
            let best = [("HardHit", "2.0%"), ("DamageRatio", "2.0%")];
            assert_eq!(ids(s.ideal(system, "pve", "Chanter", 19, &best, &[])), ["HardHit", "DamageRatio"], "{system}");
            assert!((s.grade_by(system, "pve", "Chanter", 19, &best, &[]).unwrap().0.score - 100.0).abs() < 1e-9, "{system}");
            // One that has it after all: counted at its share, and among the best.
            let odd = [("HardHit", "2.0%"), ("Perfect", "4.0%")];
            assert_eq!(ids(s.ideal(system, "pve", "Chanter", 19, &odd, &[])), ["HardHit", "Perfect"], "{system}");
            let (grade, parts) = s.grade_by(system, "pve", "Chanter", 19, &odd, &[]).unwrap();
            assert!((grade.score - 100.0).abs() < 1e-9 && parts[1].share == 0.95, "{system} {}", grade.score);
        }
        let worn = [("WIS", "2"), ("Block", "1")];
        let hopes = |plan: Option<Plan>| plan.unwrap().hopes.into_iter().map(|h| h.id).collect::<Vec<_>>();
        assert_eq!(hopes(s.plan("pve", "Chanter", 19, &worn, &[], 3)), ["HardHit", "DamageRatio"]);
        assert_eq!(hopes(s.plan_held("pve", "Chanter", 19, &worn, &[])), ["HardHit", "DamageRatio"]);
    }

    #[test]
    fn an_arcana_is_graded_against_the_best_card_there_can_be() {
        let s = shares();
        // On Chanters' gear: one skill 80% carry, one 50%, and three of this kind's aren't
        // counted. The best +5 card has the first at 4, the most a skill gets, the second at
        // 3, and any two of the rest.
        let kind = Makeup::made(&[18_750_000, 18_730_000, 18_760_000, 18_710_000, 18_790_000], 4, 5);
        let grade = |skills: &[(u64, u64)]| s.grade_arcana("pve", "Chanter", &kind, skills).unwrap();
        let whole = 0.8 * 4.0 + 0.5 * 3.0;
        let g = grade(&[(18_760_000, 4), (18_750_000, 2), (18_730_000, 2), (18_710_000, 1)]);
        assert_eq!(g.parts.iter().map(|p| (p.share, p.of_largest)).collect::<Vec<_>>(), [(0.8, 1.0), (0.5, 0.5), (0.0, 0.5), (0.0, 0.25)]);
        let want = 100.0 * (0.8 * 4.0 + 0.5 * 2.0) / whole;
        assert!((g.grade.score - want).abs() < 1e-9 && g.grade.letter == "S+", "{} vs {want}", g.grade.score);
        // Only what's counted is said of the best one. This card has its skills: none to want.
        let best = [ArcanaLine { id: 18_760_000, level: 4, share: 0.8 }, ArcanaLine { id: 18_750_000, level: 3, share: 0.5 }];
        assert_eq!((g.best.as_slice(), g.wanted.len(), g.weakest.len()), (&best[..], 0, 0));
        // The best card is 100.
        let g = grade(&[(18_760_000, 4), (18_750_000, 3), (18_730_000, 1), (18_790_000, 1)]);
        assert!((g.grade.score - 100.0).abs() < 1e-9 && g.wanted.is_empty() && g.weakest.is_empty());
        // One that lacks the second: it's wanted, in place of a skill nobody carries.
        let g = grade(&[(18_730_000, 3), (18_760_000, 3), (18_710_000, 2), (18_790_000, 1)]);
        assert_eq!((g.wanted.iter().map(|l| l.id).collect::<Vec<_>>(), g.weakest.as_slice()), (vec![18_750_000], &[Reroll { line: 3, now: 0.0 }][..]));
        // Skills nobody carries: 0, a D, and two to want.
        let none = Makeup::made(&[1, 2, 3, 4, 18_750_000, 18_760_000], 4, 5);
        let g = s.grade_arcana("pve", "Chanter", &none, &[(1, 4), (2, 1), (3, 1), (4, 1)]).unwrap();
        assert_eq!((g.grade.score, g.grade.letter, g.wanted.len(), g.weakest.len()), (0.0, "D", 2, 2));

        // A Legend's own best: three skills at +0, a fourth by the first enchant, and the three
        // left on the first. One still at three skills has a place to fill, and gives up none.
        let legend = Makeup::made(&[18_750_000, 18_730_000, 18_760_000, 18_710_000], 3, 4);
        let g = s.grade_arcana("pve", "Chanter", &legend, &[(18_760_000, 1), (18_710_000, 1), (18_730_000, 1)]).unwrap();
        assert!((g.grade.score - 100.0 * 0.8 / (0.8 * 4.0 + 0.5)).abs() < 1e-9);
        assert_eq!((g.best.iter().map(|l| l.level).collect::<Vec<_>>(), g.wanted.len(), g.weakest.len()), (vec![4, 1], 1, 0));
        // A skill hardly more carried than the one it would stand in for isn't worth saying.
        let near: LineShares = serde_json::from_value(serde_json::json!({ "modes": { "pve": { "classes": { "Chanter": { "players": 1, "slots": { "Ring": { "sample": 100, "skills": { "1": 90, "2": 80, "3": 70, "4": 12, "5": 10 } } } } } } } })).unwrap();
        let five = Makeup::made(&[1, 2, 3, 4, 5], 4, 5);
        let g = near.grade_arcana("pve", "Chanter", &five, &[(1, 4), (2, 3), (3, 1), (5, 1)]).unwrap();
        assert!(g.grade.score < 100.0 && g.best[3].id == 4 && g.wanted.is_empty() && g.weakest.is_empty());

        // No card there can be: a skill of another kind, a level past the highest, none at all.
        for odd in [&[(1, 1), (18_760_000, 1), (18_750_000, 1), (18_730_000, 1)][..], &[(18_760_000, 6), (18_750_000, 1), (18_730_000, 1), (18_710_000, 1)], &[]] {
            assert!(s.grade_arcana("pve", "Chanter", &kind, odd).is_none(), "{odd:?}");
        }
        // A class without counts, a mode with no skills on gear: no grade.
        let card = [(18_760_000, 1), (18_750_000, 1), (18_730_000, 1), (18_710_000, 1)];
        assert!(s.grade_arcana("pve", "Templar", &kind, &card).is_none() && s.grade_arcana("pvp", "Chanter", &kind, &card).is_none());
        assert!(is_arcana(41) && is_arcana(46) && !is_arcana(8) && !is_arcana(47));
    }

    #[test]
    fn the_same_piece_grades_differently_by_mode() {
        let s = shares();
        let piece: [(&str, &str); 1] = [("Critical", "25")];
        let pve = s.grade("pve", "Chanter", 8, &piece, &[]).unwrap().0.score;
        let pvp = s.grade("pvp", "Chanter", 8, &piece, &[]).unwrap().0.score;
        assert!((pve - 100.0 * 0.1 / 2.7).abs() < 1e-9 && (pvp - 100.0 * 0.5 / 1.5).abs() < 1e-9);
        assert_eq!(s.against("pvp", "Chanter"), Some(Against { mode: "pvp".into(), players: 300 }));
    }

    #[test]
    fn what_has_no_counts_isnt_graded() {
        let s = shares();
        assert!(s.grade("pve", "Templar", 8, &[], &[]).is_none());
        assert!(s.grade("all", "Chanter", 8, &[], &[]).is_none());
        // Gloves aren't in these counts; a belt and an Arcana are never graded.
        assert!(s.grade("pve", "Chanter", 7, &[], &[]).is_none());
        assert_eq!((slot_key(17), slot_key(41), slot_key(22), slot_key(12), slot_key(14)), (None, None, None, Some("Earring"), Some("Ring")));
        assert!(!LineShares::default().any() && s.any());
        assert_eq!(s.taken(), "2026-11-27");
    }

    /// The file the app ships: every mode has every class, each graded slot has its count
    /// of lines and largest rolls, and a piece comes out with a score.
    #[test]
    fn the_shipped_counts_grade_every_class_in_every_mode() {
        let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata/line-shares.json")).unwrap();
        let s: LineShares = serde_json::from_str(&text).unwrap();
        assert!(s.any() && s.taken().len() == 10);
        for mode in MODES {
            // The global game's name for the Korean Fighter.
            assert_eq!(s.against(mode, "Brawler"), s.against(mode, "Fighter"));
            assert!(s.against(mode, "Brawler").is_some());
            for class in ["Gladiator", "Templar", "Assassin", "Ranger", "Sorcerer", "Spiritmaster", "Cleric", "Chanter", "Fighter"] {
                assert!(s.against(mode, class).is_some_and(|a| a.players > 100), "{mode} {class}");
                for slot in [1, 2, 3, 4, 5, 6, 7, 8, 19, 10, 11, 13] {
                    let key = slot_key(slot).unwrap();
                    assert!(s.lines.get(key) == Some(&6) && s.largest.contains_key(key), "{key}");
                    let (grade, _) = s.grade(mode, class, slot, &[("WeaponFixingDamage", "10")], &[]).unwrap_or_else(|| panic!("{mode} {class} {key}"));
                    assert!((0.0..=100.0).contains(&grade.score));
                }
            }
        }
        // Every top Chanter has move speed on their PvE boots.
        let (_, parts) = s.grade("pve", "Chanter", 8, &[("MoveSpeed", "29.4%")], &[]).unwrap();
        assert!(parts[0].share > 0.95 && parts[0].of_largest == 1.0);
        // Two pieces kisk.app grades 47 and 33 (November 2026): a +15 guard with Might,
        // Precision and Combat Speed at its best and a skill nobody carries there, and boots
        // with Move Speed, Block and two skills, one of them carried. Within a few points,
        // as the counts move from day to day.
        let (guard, _) = s.grade("pve", "Chanter", 2, &[("STR", "25"), ("AGI", "25"), ("CombatSpeed", "9.6%")], &[18_100_000]).unwrap();
        let (boots, _) = s.grade("pve", "Chanter", 8, &[("MoveSpeed", "9.7%"), ("Block", "26")], &[18_730_000, 18_760_000]).unwrap();
        assert!((guard.score - 47.0).abs() < 4.0 && (boots.score - 33.0).abs() < 4.0, "{} {}", guard.score, boots.score);
        // The guard's plan: its one worthless line, for one of the lines everyone carries.
        let plan = s.plan("pve", "Chanter", 2, &[("STR", "25"), ("AGI", "25"), ("CombatSpeed", "9.6%")], &[18_100_000], 5).unwrap();
        assert_eq!(plan.rerolls.iter().map(|r| r.line).collect::<Vec<_>>(), [3]);
        // (kisk has it at 60 to 63 after that reroll.) It holds its four and a stone's one.
        assert!(plan.room == 1 && (10.0..=18.0).contains(&plan.room_adds));
        assert!((12.0..=18.0).contains(&plan.hopes[0].adds) && (58.0..=68.0).contains(&plan.potential.score), "{} {}", plan.hopes[0].adds, plan.potential.score);
        assert!(!plan.hopes[0].skill && ["Weapon Damage Boost", "Damage Boost", "Multi-hit Chance"].contains(&s.name(&plan.hopes[0].id).as_str()));
        // The lines only the global game's gear rolls on a slot count for every class, as
        // kisk.app's table has them: Move Speed on earrings as on boots, Might and Precision
        // on accessories as on the weapon, Combat Speed on a necklace, Perfect Chance on a
        // chest piece, Double Chance on shoulders.
        for class in ["Gladiator", "Templar", "Assassin", "Ranger", "Sorcerer", "Spiritmaster", "Cleric", "Chanter", "Fighter"] {
            for (slot, lines) in [(11, ["MoveSpeed", "STR", "AGI"]), (10, ["CombatSpeed", "STR", "AGI"]), (13, ["STR", "AGI", "STR"]), (5, ["Perfect", "Perfect", "Perfect"]), (4, ["HardHit", "HardHit", "HardHit"])] {
                let stats: Vec<(&str, &str)> = lines.iter().map(|id| (*id, "1")).collect();
                let (_, parts) = s.grade("pve", class, slot, &stats, &[]).unwrap();
                assert!(parts.iter().all(|p| p.share > 0.85 && p.elsewhere && p.of_largest > 0.0), "{class} {slot} {parts:?}");
            }
        }
        // An earring with Move Speed, Might and Attack at their best is half a best piece
        // and more; with Attack alone it was all the counts knew of the three.
        let (earring, parts) = s.grade("pve", "Gladiator", 11, &[("MoveSpeed", "6.5%"), ("STR", "16"), ("WeaponFixingDamage", "33")], &[]).unwrap();
        assert!((50.0..=60.0).contains(&earring.score) && !parts[2].elsewhere, "{}", earring.score);
        // And its upgrades say Precision is the line to hope for, not one Korea's earrings have.
        let plan = s.plan("pve", "Gladiator", 11, &[("MoveSpeed", "6.5%"), ("STR", "16"), ("WeaponFixingDamage", "33")], &[], 5).unwrap();
        assert!(plan.hopes[0].id == "AGI" && plan.hopes[0].elsewhere);
    }

    /// A class with the shares aion2index's pages show for a Chanter's guard, helmet and
    /// shoulders (November 2026), by made-up stat IDs.
    fn held_shares() -> LineShares {
        serde_json::from_value(serde_json::json!({
            "modes": { "pve": { "classes": { "Chanter": { "players": 700, "slots": {
                "SubHand": { "sample": 100, "stats": { "Might": 100, "Speed": 100, "WeaponBoost": 100, "Boost": 100, "MultiHit": 98, "Precision": 97, "Attack": 90, "Rare": 5 }, "skills": {} },
                "Helmet": { "sample": 100, "stats": { "Double": 100, "AttackUp": 100, "Attack": 90 }, "skills": { "1": 79, "2": 77, "3": 74, "9": 5 } },
                "Shoulder": { "sample": 100, "stats": { "Double": 100, "CritBoost": 100, "Attack": 93, "Crit": 14 }, "skills": { "1": 81, "2": 81, "3": 76 } }
            } } } } }
        }))
        .unwrap()
    }

    #[test]
    fn a_piece_held_against_what_it_can_hold_scores_as_aion2index_shows() {
        let s = held_shares();
        let score = |slot, stats: &[(&str, &str)], skills: &[u64]| s.grade_by("aion2index", "pve", "Chanter", slot, stats, skills).unwrap();
        // A guard with Might, Precision, Combat Speed and a skill nobody carries there: two
        // among the best four, one on the list, one nothing. Its page says 69.
        let (guard, parts) = score(2, &[("Might", "25"), ("Precision", "25"), ("Speed", "9.6%")], &[77]);
        assert_eq!((guard.score.round(), guard.letter), (69.0, "Strong"));
        assert_eq!(parts.iter().map(|p| p.weight).collect::<Vec<_>>(), [1.0, 0.75, 1.0, 0.0]);
        // How big a line rolled doesn't count.
        assert_eq!(score(2, &[("Might", "1"), ("Precision", "1"), ("Speed", "0.1%")], &[77]).0.score, guard.score);
        // Crafted, with five lines, a line is a fifth: two best, two on the list, a blank. 70.
        assert_eq!(score(2, &[("Attack", "39"), ("Speed", "9.3%"), ("Precision", "25"), ("WeaponBoost", "7.1%")], &[77]).0.score.round(), 70.0);
        // A helmet with one skill, the fourth most carried line of its slot: a quarter. 25.
        let (helm, _) = score(3, &[("Other", "239"), ("HP", "189")], &[9, 1]);
        assert_eq!((helm.score, helm.letter), (25.0, "Dormant"));
        // Shoulders with a line 14% carry and the sixth most carried skill: both on the
        // list, neither among the best four. 38.
        let (shoulders, _) = score(4, &[("Crit", "32"), ("Dex", "23")], &[3, 99]);
        assert_eq!((shoulders.score.round(), shoulders.letter), (38.0, "Stirring"));
        // Nothing anyone carries: 0. All of the best: 100.
        assert_eq!(score(2, &[("A", "1"), ("B", "1")], &[]).0.score, 0.0);
        assert_eq!(score(2, &[("Might", "1"), ("Speed", "1"), ("WeaponBoost", "1")], &[]).0, Grade { score: 100.0, letter: "Radiant" });
        assert!(s.grade_held("pve", "Chanter", 2, &[], &[]).is_none());
        // The other system is kisk's, whatever else is asked for.
        assert_eq!(s.grade_by("kisk", "pve", "Chanter", 2, &[("Might", "25")], &[]), s.grade("pve", "Chanter", 2, &[("Might", "25")], &[]));
        assert_eq!((letter_in("aion2index", 54.9), letter_in("aion2index", 55.0), letter_in("kisk", 55.0), letters_of("nonsense").len()), ("Stirring", "Strong", "S+", 7));
    }

    #[test]
    fn what_raises_a_held_piece_is_replacing_the_lines_that_count_nothing() {
        let s = held_shares();
        // The guard: its skill goes, for one of the best lines it lacks. 69 to 94, as its page says.
        let plan = s.plan_held("pve", "Chanter", 2, &[("Might", "25"), ("Precision", "25"), ("Speed", "9.6%")], &[77]).unwrap();
        assert_eq!(plan.rerolls, [Reroll { line: 3, now: 0.0 }]);
        assert_eq!((plan.potential.score.round(), plan.potential.letter, plan.reset_all, plan.room), (94.0, "Radiant", false, 0));
        // What to hope for: the best lines first (a whole quarter each), then the list's.
        assert_eq!(plan.hopes.iter().map(|h| (h.id.as_str(), h.adds)).collect::<Vec<_>>(), [("Boost", 25.0), ("WeaponBoost", 25.0), ("MultiHit", 18.75), ("Attack", 18.75)]);
        // The shoulders keep their two listed lines and replace the other two: 38 to 88.
        let plan = s.plan_held("pve", "Chanter", 4, &[("Crit", "32"), ("Dex", "23")], &[3, 99]).unwrap();
        assert_eq!((plan.rerolls.iter().map(|r| r.line).collect::<Vec<_>>(), plan.potential.score.round()), (vec![1, 3], 88.0));
        // Every line counting nothing: start the piece over.
        assert!(s.plan_held("pve", "Chanter", 2, &[("A", "1"), ("B", "1")], &[]).unwrap().reset_all);
    }

    #[test]
    fn a_line_only_global_gear_rolls_counts_as_where_korea_carries_it() {
        let s: LineShares = serde_json::from_value(serde_json::json!({
            "lines": { "Earring": 3 },
            "largest": { "Earring": { "MoveSpeed": 6.5, "STR": 16.0, "WeaponFixingDamage": 33.0, "Critical": 47.0 } },
            "global": { "Earring": ["MoveSpeed", "STR", "Critical", "FPMax"], "Ring": ["STR"] },
            "modes": { "pve": { "classes": { "Gladiator": { "players": 900, "slots": {
                "Boots": { "sample": 900, "stats": { "MoveSpeed": 900, "STR": 90, "Critical": 810 } },
                "MainHand": { "sample": 800, "stats": { "STR": 760 } },
                "Empty": { "sample": 0, "stats": { "MoveSpeed": 5 } },
                "Earring": { "sample": 1000, "stats": { "WeaponFixingDamage": 1000, "Critical": 300 }, "skills": { "1": 500 } }
            } } } } }
        }))
        .unwrap();
        let (grade, parts) = s.grade("pve", "Gladiator", 11, &[("MoveSpeed", "6.5%"), ("STR", "8"), ("Critical", "47"), ("FPMax", "1"), ("WeaponFixingDamage", "33")], &[]).unwrap();
        // Move Speed as on boots (everyone); Might as on the weapon, the slot that carries
        // it most (95%), at half its largest roll here.
        assert_eq!((parts[0].share, parts[0].elsewhere, parts[0].of_largest), (1.0, true, 1.0));
        assert_eq!((parts[1].share, parts[1].elsewhere, parts[1].of_largest), (0.95, true, 0.5));
        // A line the counts have on the slot keeps its own count, whatever it is elsewhere;
        // one nobody carries anywhere counts as nothing; a counted line is as it was.
        assert_eq!((parts[2].share, parts[2].elsewhere), (0.3, false));
        assert_eq!((parts[3].share, parts[3].elsewhere), (0.0, false));
        assert_eq!((parts[4].share, parts[4].elsewhere), (1.0, false));
        // The best piece counts them: Move Speed, Attack and Might, not the skill half carry.
        let best = 1.0 + 1.0 + 0.95;
        assert!((grade.score - 100.0 * (1.0 + 0.95 * 0.5 + 0.3 + 1.0) / best).abs() < 1e-9);
        // What an earring with Attack alone should hope for: Move Speed, then Might.
        let plan = s.plan("pve", "Gladiator", 11, &[("WeaponFixingDamage", "33")], &[], 4).unwrap();
        assert_eq!(plan.hopes.iter().map(|h| (h.id.as_str(), h.elsewhere)).collect::<Vec<_>>(), [("MoveSpeed", true), ("STR", true), ("1", false), ("Critical", false)]);
        // A slot with no counts isn't graded for having lines of its own.
        assert!(s.grade("pve", "Gladiator", 13, &[("STR", "16")], &[]).is_none());
    }

    #[test]
    fn letters_and_rolls() {
        assert_eq!([95.0, 90.0, 60.0, 40.0, 22.0, 21.9, 5.0, 0.0].map(letter), ["BiS", "BiS", "S+", "S", "A", "B", "C", "D"]);
        assert_eq!((roll("9.7%"), roll("+31"), roll("1,204"), roll(""), roll("n/a")), (Some(9.7), Some(31.0), Some(1204.0), None, None));
    }
}
