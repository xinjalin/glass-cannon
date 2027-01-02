//! The arcana window: which Arcana levels your skills can reach together, and the six cards
//! that give exactly those, held against the cards you wear now.
//!
//! What a card can be (which skills each kind carries, how many, how high) is in
//! `gamedata/arcana.json`; the planning is the `arcana-plan` crate's, which knows places in a
//! list and no skill IDs. Between the two is this module: it turns IDs into places and back,
//! says which worn card the plan starts from, counts the sets and puts what doesn't work into
//! words.
//!
//! Your cards come from the official character index through the inspect window's own lookup
//! (its memory, its few requests at a time, its switch): only when this window asks, and only
//! while it's up. Nothing else here goes online.
//!
//! What you plan is kept in the settings, a plan for each class ([`Saved`]). It's yours: it
//! isn't in a shared setup, and a reset of the settings leaves it.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use arcana_plan as planner;
use meter_core::classes::{class_code_of_skill, class_name};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State, WebviewWindow};

use crate::shell::{self, Page};
use crate::{lock, AppState};

/// The grade planned for; the others only as worn.
const PLANNED: &str = "Unique";
/// A skill's card target is never saved above this (the planner takes no more; the game's own
/// largest is in the data file).
const TARGET_MOST: u8 = 31;
/// The most targets, flags or families one class's saved plan keeps.
const SAVED_MOST: usize = 64;

// ---------------------------------------------------------------- the data file

/// `gamedata/arcana.json` (made by `scripts/arcana-data.py`). Empty when it's missing.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Book {
    source: Source,
    rules: Rules,
    kinds: Vec<KindRow>,
    classes: BTreeMap<u32, ClassRow>,
    families: Vec<FamilyRow>,
    sets: Vec<SetInfo>,
    cards: Vec<CardRow>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Source {
    /// Where the pools are from, with the published table's date in it.
    pools: String,
}

#[derive(Debug, Default, Deserialize)]
struct Rules {
    slots: u8,
    max_level: u8,
    max_target: u8,
    grades: BTreeMap<String, GradeRule>,
}

#[derive(Debug, Deserialize)]
struct GradeRule {
    /// How many skills it has at +0, each at level 1.
    #[serde(default)]
    skills: u8,
    max_enchant: u8,
}

/// A kind of card and its place. `carries`: "skills" (planned) or "stats" (only shown).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct KindRow {
    id: u8,
    name: String,
    slot: u64,
    carries: String,
    /// The small cards' kinds whose skills it takes (a small card: its own).
    #[serde(default)]
    pools: Vec<u8>,
    confirmed: String,
}

#[derive(Debug, Deserialize)]
struct ClassRow {
    /// By small card, the skills it carries, in the published table's order.
    pools: BTreeMap<u8, Vec<u32>>,
}

/// A family of cards, and the kinds there are of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct FamilyRow {
    id: u8,
    name: String,
    kinds: Vec<u8>,
    confirmed: String,
    /// Its cards' item level at +0, by grade, whatever the kind; and what says so ("global
    /// index", "Korean index" or "text tables").
    #[serde(default)]
    item_levels: BTreeMap<String, u16>,
    #[serde(default, skip_serializing)]
    #[cfg_attr(not(test), allow(dead_code))]
    item_levels_confirmed: BTreeMap<String, String>,
}

/// What wearing a family's cards gives.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct SetInfo {
    family: u8,
    name: String,
    effects: Vec<Bonus>,
    confirmed: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bonus {
    pub pieces: u64,
    pub text: String,
}

/// A card there is: its name and its picture (`collection_icon` gives it by this name), and
/// what's known of the Unique one's main stat.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct CardRow {
    kind: u8,
    family: u8,
    name: String,
    icon: String,
    #[serde(default, skip_serializing)]
    #[cfg_attr(not(test), allow(dead_code))]
    ids: BTreeMap<String, u64>,
    /// Its main stats at +0 (a Scales has two); empty when no such card was read.
    #[serde(default)]
    stats: Vec<BaseStat>,
    /// What each enchant adds to each of them; none where that wasn't read.
    #[serde(default)]
    stat_per_enchant: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct BaseStat {
    name: String,
    base: u16,
}

/// What a card's item ID says of it: 81 KK G 000F, its kind, grade and family.
fn from_id(id: u64) -> Option<(u8, &'static str, u8)> {
    let rest = id.checked_sub(810_000_000).filter(|r| *r < 10_000_000)?;
    let (kind, grade, family) = (rest / 100_000, rest / 10_000 % 10, rest % 10_000);
    let grade = match grade {
        3 => "Unique",
        4 => "Legend",
        5 => "Rare",
        6 => "Common",
        _ => return None,
    };
    (kind > 0 && (1..100).contains(&family)).then_some((kind as u8, grade, family as u8))
}

/// What a card in one place can be for a class: the inspect window holds an Arcana against
/// this, by the same rules the plan goes by.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Makeup {
    /// The skills it can carry, in the published table's order.
    pool: Vec<u32>,
    /// How many skills it has at +0, and the most it can have.
    at_first: usize,
    lines: usize,
    /// Its skills' levels added up, at its largest enchant: each skill's first, and one an
    /// enchant.
    levels: usize,
    max_level: u8,
}

impl Makeup {
    /// One made up, for the tests of what reads it.
    #[cfg(test)]
    pub(crate) fn made(pool: &[u32], at_first: usize, max_enchant: usize) -> Self {
        Self { pool: pool.to_vec(), at_first, lines: (at_first + max_enchant).min(4), levels: at_first + max_enchant, max_level: 4 }
    }

    pub(crate) fn max_level(&self) -> u8 {
        self.max_level
    }

    /// Whether a card of these skills (ID and level) is one the rules know. One with a place
    /// left has raised no skill yet, as [`best`](Self::best) takes it: a card that had would
    /// be worth more than the best one.
    pub(crate) fn allows(&self, skills: &[(u64, u64)]) -> bool {
        let fits = |(i, (id, level)): (usize, &(u64, u64))| self.pool.iter().any(|p| u64::from(*p) == *id) && (1..=u64::from(self.max_level)).contains(level) && !skills[..i].iter().any(|(other, _)| other == id);
        let filled = skills.len() == self.lines || skills.iter().all(|(_, level)| *level == 1);
        (self.at_first..=self.lines).contains(&skills.len()) && filled && skills.iter().enumerate().all(fits) && skills.iter().map(|(_, l)| *l).sum::<u64>() <= self.levels as u64
    }

    /// The best such card, by what a level of each skill is worth: its skills and their
    /// levels, the best first. Every skill is there at level 1 and the enchants left go to
    /// the best of them, each as high as a skill gets (a Unique card's: 4, 3, 1 and 1). Of
    /// two worth the same, one `worn` has comes first, then the published table's order.
    ///
    /// A card below Unique starts with fewer skills: its first enchants are taken to add the
    /// missing ones, which the few such cards read all fit (`gamedata/README.md`).
    pub(crate) fn best(&self, worth: &dyn Fn(u32) -> f64, worn: &[u64]) -> Vec<(u32, u8)> {
        let mut pool = self.pool.clone();
        pool.sort_by(|a, b| worth(*b).total_cmp(&worth(*a)).then_with(|| worn.contains(&u64::from(*b)).cmp(&worn.contains(&u64::from(*a)))));
        pool.truncate(self.lines);
        let mut left = self.levels.saturating_sub(pool.len());
        pool.into_iter()
            .map(|id| {
                let more = left.min(usize::from(self.max_level) - 1);
                left -= more;
                (id, 1 + more as u8)
            })
            .collect()
    }
}

impl Book {
    /// What a card in this slot can be for a class (by the index's word for it), its grade
    /// told by the most enchants it takes. None for a slot whose cards carry no skills, and
    /// where the data doesn't have the slot, the class or the grade.
    pub(crate) fn makeup(&self, slot: u64, class: &str, max_enchant: u64) -> Option<Makeup> {
        let kind = self.planned_kinds().find(|k| k.slot == slot)?;
        let grade = self.rules.grades.values().find(|g| u64::from(g.max_enchant) == max_enchant).filter(|g| g.skills > 0)?;
        let skills = self.skills_of(class_of(std::iter::empty(), class)?);
        let pool: Vec<u32> = skills.into_iter().filter(|(_, small)| kind.pools.contains(small)).map(|(id, _)| id).collect();
        let levels = usize::from(grade.skills) + usize::from(grade.max_enchant);
        let lines = usize::from(self.rules.slots).min(levels);
        (self.rules.max_level > 0 && lines > 0 && pool.len() >= lines).then_some(Makeup { pool, at_first: usize::from(grade.skills), lines, levels, max_level: self.rules.max_level })
    }

    /// It's there and has what a plan needs.
    fn usable(&self) -> bool {
        self.rules.slots > 0 && self.rules.grades.contains_key(PLANNED) && !self.classes.is_empty() && self.planned_kinds().next().is_some()
    }

    /// The kinds that carry skills, in slot order.
    fn planned_kinds(&self) -> impl Iterator<Item = &KindRow> {
        self.kinds.iter().filter(|k| k.carries == "skills")
    }

    /// The most enchants a planned card can have.
    fn cap(&self) -> u8 {
        self.rules.grades.get(PLANNED).map_or(0, |g| g.max_enchant)
    }

    /// A class's Arcana skills, each with the small card that carries it: the planner's list,
    /// a skill's place in it being its number there. In the published table's order.
    fn skills_of(&self, class: u32) -> Vec<(u32, u8)> {
        self.classes.get(&class).map(|c| c.pools.iter().flat_map(|(kind, ids)| ids.iter().map(|id| (*id, *kind))).collect()).unwrap_or_default()
    }

    fn card(&self, kind: u8, family: u8) -> Option<&CardRow> {
        self.cards.iter().find(|c| c.kind == kind && c.family == family)
    }

    /// The published table's date ("2026-12-23"), as the file says it.
    fn table_date(&self) -> Option<&str> {
        let text = &self.source.pools;
        let dated = |s: &str| s.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
        (0..text.len()).filter_map(|i| text.get(i..i + 10)).find(|s| dated(s))
    }

    /// Leaves only the levels of what cards can carry for the character's own class: none
    /// when that isn't known.
    fn own_levels(&self, worn: &mut Worn) {
        let on_cards: Vec<u32> = worn.class.map(|c| self.skills_of(c)).unwrap_or_default().into_iter().map(|(id, _)| id).collect();
        worn.levels.retain(|id, _| on_cards.contains(id));
    }

    /// Fills in what the app knows of a card the index named: its kind (by its ID, else by
    /// the slot it's in), family, grade and picture.
    fn identify(&self, card: &mut Card) {
        let known = from_id(card.id).filter(|(kind, ..)| self.kinds.iter().any(|k| k.id == *kind));
        card.kind = known.map(|(kind, ..)| kind).or_else(|| self.kinds.iter().find(|k| k.slot == card.slot).map(|k| k.id));
        card.family = known.map(|(.., family)| family).filter(|f| self.families.iter().any(|row| row.id == *f));
        if let Some((_, grade, _)) = known {
            card.grade = grade.to_string();
        }
        card.icon = card.kind.zip(card.family).and_then(|(k, f)| self.card(k, f)).map(|c| c.icon.clone());
    }
}

// ---------------------------------------------------------------- your cards

/// A card worn, as the index says it, with what the app knows of it. The page has these from
/// [`arcana_cards`] and hands them back as they are to [`arcana_plan`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Card {
    pub slot: u64,
    pub id: u64,
    pub name: String,
    /// Unique, Legend, Rare or Common.
    pub grade: String,
    pub enchant: u64,
    pub max_enchant: u64,
    /// The kind (1 Chalice … 10 Lantern) and the family, by the data file's numbers; none for
    /// a card it doesn't know.
    pub kind: Option<u8>,
    pub family: Option<u8>,
    /// Its picture in the data folder, by name; and the index's own address for it.
    pub icon: Option<String>,
    pub picture: Option<String>,
    pub skills: Vec<CardSkill>,
    /// Its stats: the one every such card has, and a stat Arcana's own.
    pub stats: Vec<CardStat>,
    pub set: Option<CardSet>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CardSkill {
    pub id: u32,
    pub name: String,
    pub level: u8,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CardStat {
    pub name: String,
    pub value: String,
    /// What enchanting added ("" when nothing).
    pub extra: String,
}

/// The set a card is of, as the index counts it: how many are worn, and what each count gives.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CardSet {
    pub name: String,
    pub worn: u64,
    pub bonuses: Vec<Bonus>,
}

/// Your character's Arcana.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Worn {
    pub name: String,
    pub server_name: String,
    /// The class these cards are for; none when the index's answer doesn't show it. Cards of
    /// another class than the one shown aren't that class's to plan from.
    pub class: Option<u32>,
    /// When the index was asked (Unix milliseconds): up to 5 minutes ago, unless asked afresh.
    pub fetched_ms: u64,
    /// In slot order; stat Arcana too.
    pub cards: Vec<Card>,
    /// By skill ID, the character's own level of each of the class's Arcana skills, as the
    /// index shows it: what the cards give is in it already, as are gear and Daevanion
    /// boards. 0: not learned. One that isn't here isn't known.
    pub levels: BTreeMap<u32, u16>,
}

/// A character's class: what most of these skills are of, else by the index's word for it
/// (it has names of its own for two).
pub(crate) fn class_of(skills: impl Iterator<Item = u64>, name: &str) -> Option<u32> {
    let mut seen: BTreeMap<u32, usize> = BTreeMap::new();
    for class in skills.filter_map(|id| class_code_of_skill(u32::try_from(id).ok()?)) {
        *seen.entry(class).or_default() += 1;
    }
    seen.into_iter().max_by_key(|(_, n)| *n).map(|(class, _)| class).or_else(|| {
        let name = match name {
            "Spiritmaster" => "Elementalist",
            "Fighter" => "Brawler",
            other => other,
        };
        crate::store::CLASS_CODES.into_iter().find(|c| class_name(*c) == Some(name))
    })
}

// ---------------------------------------------------------------- what you plan

/// What you've asked of the planner for one class; also as it's saved.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlanState {
    /// By skill ID, the levels it's to have over all six cards. A skill not here: no wish.
    targets: BTreeMap<u32, u8>,
    /// The kinds whose worn card stays exactly as it is.
    keep: Vec<u8>,
    /// The kinds to have a new card for, not the worn one worked on.
    new_card: Vec<u8>,
    /// By kind, the family picked. Another than the worn card's is a new card.
    families: BTreeMap<u8, u8>,
}

impl PlanState {
    /// Only what could be a plan of this class's (it comes from a page, or from a file
    /// edited by hand).
    fn cleaned(mut self, class: u32) -> Self {
        self.targets = self.targets.into_iter().filter(|(id, t)| id / 1_000_000 == class && (1..=TARGET_MOST).contains(t)).take(SAVED_MOST).collect();
        self.families = self.families.into_iter().filter(|(k, f)| *k > 0 && *f > 0).take(SAVED_MOST).collect();
        for kinds in [&mut self.keep, &mut self.new_card] {
            kinds.retain(|k| *k > 0);
            kinds.sort_unstable();
            kinds.dedup();
            kinds.truncate(SAVED_MOST);
        }
        self
    }
}

/// What the settings keep for the window: a plan for each class (by its code), and the class
/// last planned for, for when the meter doesn't know yours.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Saved {
    class: Option<u32>,
    plans: BTreeMap<u32, PlanState>,
}

impl Saved {
    /// Keeps a class's plan (an empty one is taken out). Whether anything changed.
    fn put(&mut self, class: u32, plan: PlanState) -> bool {
        let plan = Some(plan.cleaned(class)).filter(|p| *p != PlanState::default());
        let same = self.class == Some(class) && self.plans.get(&class) == plan.as_ref();
        self.class = Some(class);
        match plan {
            Some(plan) => self.plans.insert(class, plan),
            None => self.plans.remove(&class),
        };
        !same
    }
}

/// Reads it from the settings file leniently: a plan that can't be read is left out (a
/// hand-edited file loses that one, not every setting).
pub fn saved_read<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Saved, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    let class = v["class"].as_u64().and_then(|c| u32::try_from(c).ok()).filter(|c| class_name(*c).is_some());
    let mut saved = Saved { class, ..Saved::default() };
    for (code, plan) in v["plans"].as_object().into_iter().flatten() {
        let Some(code) = code.parse().ok().filter(|c| class_name(*c).is_some()) else { continue };
        let plan = serde_json::from_value::<PlanState>(plan.clone()).unwrap_or_default().cleaned(code);
        if plan != PlanState::default() {
            saved.plans.insert(code, plan);
        }
    }
    Ok(saved)
}

// ---------------------------------------------------------------- the plan

/// The answer to one click.
#[derive(Debug, Serialize)]
pub struct PlanView {
    class: u32,
    /// The targets can all be met together. When not, `reasons` says why and the cards have
    /// no action or rows.
    feasible: bool,
    reasons: Vec<Reason>,
    /// All targets added up; the most that could fit with the cards you keep; the most six
    /// free cards hold.
    levels_asked: u16,
    levels_fit: u16,
    levels_most: u16,
    /// Every Arcana skill of the class, in the setup's order.
    skills: Vec<SkillPlan>,
    /// The six kinds that carry skills, in slot order.
    cards: Vec<CardPlan>,
    cost: Option<planner::Cost>,
    /// The sets with a card in them now or in the plan.
    sets: Vec<SetPlan>,
    /// The cards handed in were used. False when they are another class's: planned from
    /// nothing.
    cards_used: bool,
}

/// Why the targets don't work. `kind`: "kept_more" (the cards kept already give the skill
/// more), "no_card" (every card that carries it is kept), "too_many" (more levels asked than
/// fit), "together" (none of those: no six cards give them all, with the kept and the worn
/// cards as they are).
#[derive(Debug, Serialize)]
struct Reason {
    kind: &'static str,
    skill: Option<u32>,
    text: String,
}

#[derive(Debug, Serialize)]
struct SkillPlan {
    id: u32,
    /// Its levels over the cards worn now.
    now: u16,
    target: u8,
    /// It has a target, and the cards worn now give exactly that.
    met: bool,
    /// The targets that work with every other as it is, in order, 0 among them; it can have
    /// gaps. When the plan doesn't work: those that would make it work.
    reachable: Vec<u8>,
    /// The largest of them.
    max: u8,
    /// What the cards kept give it.
    kept: u16,
}

#[derive(Debug, Serialize)]
struct CardPlan {
    kind: u8,
    /// "kept", "stay" (the worn card, worked on) or "fresh" (any card).
    state: planner::State,
    /// None when the targets can't be met.
    action: Option<planner::Action>,
    /// Why the worn card can't become the plan: "asked", "family" (another one picked),
    /// "grade" (not Unique), "skills" (not four of its kind's), "rules" (levels past what the
    /// data allows).
    new_because: Option<&'static str>,
    /// A card is worn there now.
    worn: bool,
    /// The planned card: its family (none picked and nothing worn: none), its name ("Chalice
    /// of Vigor", or only the kind's) and its picture's name.
    family: Option<u8>,
    name: String,
    icon: Option<String>,
    grade: Option<String>,
    enchant: Option<u64>,
    enchants_to_do: u16,
    levels_now: u16,
    levels: Option<u16>,
    rows: Vec<Row>,
}

/// A skill of a card, before and after. `change`: "same", "up", "down", "changed" (another
/// skill takes its place), "added" (comes on top) or "gone".
#[derive(Debug, PartialEq, Serialize)]
struct Row {
    old: Option<Level>,
    new: Option<Level>,
    /// The planned skill has no target: it only fills the place.
    filler: bool,
    change: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
struct Level {
    id: u32,
    level: u8,
}

impl Row {
    fn new(old: Option<Level>, new: Option<Level>, filler: bool) -> Self {
        let change = match (old, new) {
            (Some(o), Some(n)) if o.id != n.id => "changed",
            (Some(o), Some(n)) if o.level < n.level => "up",
            (Some(o), Some(n)) if o.level > n.level => "down",
            (Some(_), Some(_)) => "same",
            (None, _) => "added",
            (Some(_), None) => "gone",
        };
        Self { old, new, filler, change }
    }
}

#[derive(Debug, Serialize)]
struct SetPlan {
    family: u8,
    name: String,
    /// How many of its cards count now, and in the plan.
    now: u64,
    planned: u64,
    /// How many of those are stat Arcana (they stay as they are).
    stat_cards: u64,
    effects: Vec<EffectPlan>,
    confirmed: String,
}

#[derive(Debug, Serialize)]
struct EffectPlan {
    pieces: u64,
    text: String,
    now: bool,
    planned: bool,
}

/// Whether these cards are of this class: none has a skill of another's.
fn of_class(cards: &[Card], class: u32) -> bool {
    cards.iter().flat_map(|c| &c.skills).filter_map(|s| class_code_of_skill(s.id)).all(|c| c == class)
}

/// A worn card as the planner takes it: the skills the class's list has, by their places in
/// it. Only a card read whole can count as Unique: one with a skill we don't know isn't one
/// the plan can work on.
fn worn_for_planner(card: &Card, places: &HashMap<u32, u8>) -> planner::Worn {
    let mut skills: Vec<planner::SkillLevel> = card.skills.iter().filter_map(|s| Some((*places.get(&s.id)?, s.level))).collect();
    // (More than any card has: the planner refuses them.)
    skills.truncate(8);
    planner::Worn { unique: card.grade == PLANNED && skills.len() == card.skills.len(), skills }
}

/// How many cards of a family count now, and how many of those are stat Arcana: as the index
/// counts them (the global one leaves stat Arcana out, Korea's counts them for some sets),
/// else the cards that carry skills.
fn counted(cards: &[(u8, bool, &Card)], family: u8) -> (u64, u64) {
    let of_it = || cards.iter().filter(|(.., c)| c.family == Some(family));
    let skill = of_it().filter(|(_, skills, _)| *skills).count() as u64;
    let stat = of_it().count() as u64 - skill;
    match of_it().filter_map(|(.., c)| c.set.as_ref()).map(|s| s.worn).max().filter(|n| *n > 0) {
        Some(said) => (said, said.saturating_sub(skill).min(stat)),
        None => (skill, 0),
    }
}

/// The whole answer: pure, from the data, what's asked and the cards worn.
fn plan_view(book: &Book, class: u32, plan: &PlanState, cards: &[Card], name_of: &dyn Fn(u32) -> String) -> Result<PlanView, String> {
    let skills = book.skills_of(class);
    if !book.usable() || skills.is_empty() {
        return Err(NO_DATA.into());
    }
    let cards_used = of_class(cards, class);
    let mut cards: Vec<Card> = if cards_used { cards.to_vec() } else { Vec::new() };
    for card in &mut cards {
        // (Told again from its ID: it comes from the page.)
        book.identify(card);
        // A skill twice or without a level is nothing a card has: counted once, or not.
        let mut seen: Vec<u32> = Vec::new();
        card.skills.retain(|s| s.level > 0 && !seen.contains(&s.id) && { seen.push(s.id); true });
    }
    // One card a kind: its number, whether it carries skills, and the card.
    let mut worn: Vec<(u8, bool, &Card)> = Vec::new();
    for card in &cards {
        if let Some(kind) = book.kinds.iter().find(|k| Some(k.id) == card.kind).filter(|k| !worn.iter().any(|(w, ..)| *w == k.id)) {
            worn.push((kind.id, kind.carries == "skills", card));
        }
    }

    let places: HashMap<u32, u8> = skills.iter().enumerate().map(|(i, (id, _))| (*id, i as u8)).collect();
    let targets: Vec<u8> = skills.iter().map(|(id, _)| plan.targets.get(id).copied().unwrap_or(0).min(book.rules.max_target)).collect();
    let kinds: Vec<&KindRow> = book.planned_kinds().collect();
    let worn_at = |kind: u8| worn.iter().find(|(k, ..)| *k == kind).map(|(.., c)| *c);
    let kept = |kind: u8| plan.keep.contains(&kind);
    let picked = |kind: u8| plan.families.get(&kind).copied().filter(|f| book.card(kind, *f).is_some());
    let other_family = |kind: u8| worn_at(kind).is_some_and(|c| picked(kind).is_some_and(|f| c.family != Some(f)));
    let request = planner::Request {
        rules: planner::Rules { slots: book.rules.slots, max_level: book.rules.max_level, max_target: book.rules.max_target },
        n_skills: skills.len() as u8,
        kinds: kinds
            .iter()
            .map(|k| planner::Kind {
                pool: skills.iter().enumerate().filter(|(_, (_, small))| k.pools.contains(small)).map(|(i, _)| i as u8).collect(),
                cap: book.cap(),
                worn: worn_at(k.id).map(|c| worn_for_planner(c, &places)),
                keep: kept(k.id),
                new_card: plan.new_card.contains(&k.id) || other_family(k.id),
            })
            .collect(),
        targets: targets.clone(),
        // On a card that stays its own skills come first by themselves; then the published
        // table's order, which is the list's own.
        priority: (0..skills.len() as u8).collect(),
    };
    let answer = planner::plan(&request).map_err(|e| format!("the app's arcana data can't be planned with ({e})"))?;

    let level = |(place, level): planner::SkillLevel| Level { id: skills[usize::from(place)].0, level };
    let card_plans: Vec<CardPlan> = kinds
        .iter()
        .enumerate()
        .map(|(i, kind)| {
            let card = worn_at(kind.id);
            let state = answer.states[i];
            let done = answer.layout.as_ref().map(|l| &l.cards[i]);
            let is_kept = state == planner::State::Kept;
            let worn_family = card.and_then(|c| c.family);
            let family = if is_kept { worn_family } else { picked(kind.id).or(worn_family) };
            let row = family.and_then(|f| book.card(kind.id, f));
            let mut rows: Vec<Row> = Vec::new();
            match (card, done) {
                // Kept is as it's worn, whatever is on it.
                (Some(c), Some(_)) if is_kept => {
                    rows.extend(c.skills.iter().map(|s| Level { id: s.id, level: s.level }).map(|s| Row::new(Some(s), Some(s), plan.targets.get(&s.id).copied().unwrap_or(0) == 0)));
                }
                (_, Some(d)) => {
                    rows.extend(d.rows.iter().map(|r| Row::new(r.old.map(level), r.new.map(level), r.filler)));
                    // A worn skill the planner wasn't given (one the data doesn't have) goes.
                    for s in card.iter().flat_map(|c| &c.skills).filter(|s| !rows_have(&d.rows, places.get(&s.id))) {
                        rows.push(Row::new(Some(Level { id: s.id, level: s.level }), None, false));
                    }
                }
                _ => {}
            }
            CardPlan {
                kind: kind.id,
                state,
                action: done.map(|d| d.action),
                new_because: card.filter(|_| state == planner::State::Fresh).map(|c| {
                    let known = |s: &CardSkill| places.get(&s.id).is_some_and(|p| request.kinds[i].pool.contains(p));
                    if plan.new_card.contains(&kind.id) {
                        "asked"
                    } else if other_family(kind.id) {
                        "family"
                    } else if c.grade != PLANNED {
                        "grade"
                    } else if c.skills.len() != usize::from(book.rules.slots) || !c.skills.iter().all(known) {
                        "skills"
                    } else {
                        "rules"
                    }
                }),
                worn: card.is_some(),
                family,
                name: match (row, card) {
                    (Some(r), _) => r.name.clone(),
                    // (One worn that the data doesn't have: the index's name for it.)
                    (None, Some(c)) if family.is_none() && !c.name.is_empty() => c.name.clone(),
                    _ => kind.name.clone(),
                },
                icon: row.map(|r| r.icon.clone()),
                grade: if is_kept { card.map(|c| c.grade.clone()) } else { Some(PLANNED.to_string()) },
                enchant: if is_kept { card.map(|c| c.enchant) } else { done.map(|d| u64::from(d.levels_planned.saturating_sub(u16::from(book.rules.slots)))) },
                enchants_to_do: done.map_or(0, |d| d.enchants_to_do),
                levels_now: card.map_or(0, |c| c.skills.iter().map(|s| u16::from(s.level)).sum()),
                levels: done.map(|d| if is_kept { card.map_or(0, |c| c.skills.iter().map(|s| u16::from(s.level)).sum()) } else { d.levels_planned }),
                rows,
            }
        })
        .collect();

    let sets = book
        .sets
        .iter()
        .filter_map(|set| {
            let (now, stat_cards) = counted(&worn, set.family);
            let planned = card_plans.iter().filter(|c| c.family == Some(set.family)).count() as u64 + stat_cards;
            let effects = set.effects.iter().map(|e| EffectPlan { pieces: e.pieces, text: e.text.clone(), now: now >= e.pieces, planned: planned >= e.pieces }).collect();
            (now > 0 || planned > 0).then(|| SetPlan { family: set.family, name: set.name.clone(), now, planned, stat_cards, effects, confirmed: set.confirmed.clone() })
        })
        .collect();

    let now_of = |id: u32| worn.iter().flat_map(|(.., c)| &c.skills).filter(|s| s.id == id).map(|s| u16::from(s.level)).sum::<u16>();
    let skill_plans = skills
        .iter()
        .enumerate()
        .map(|(i, (id, _))| {
            let (now, target) = (now_of(*id), targets[i]);
            let reachable: Vec<u8> = (0..32).filter(|v| answer.reachable[i] >> v & 1 == 1).collect();
            SkillPlan { id: *id, now, target, met: target > 0 && now == u16::from(target), max: reachable.last().copied().unwrap_or(0), reachable, kept: answer.kept_levels[i] }
        })
        .collect();

    Ok(PlanView {
        class,
        feasible: answer.feasible,
        reasons: reasons(&request, &answer, &skills, name_of),
        levels_asked: answer.levels_asked,
        levels_fit: answer.levels_fit,
        levels_most: levels_most(book),
        skills: skill_plans,
        cards: card_plans,
        cost: answer.layout.as_ref().map(|l| l.cost),
        sets,
        cards_used,
    })
}

/// Whether the planner's rows have this worn skill (by its place in the list; none: one the
/// list doesn't have).
fn rows_have(rows: &[planner::Row], place: Option<&u8>) -> bool {
    place.is_some_and(|p| rows.iter().any(|r| r.old.is_some_and(|(s, _)| s == *p)))
}

/// The most levels the six cards can hold.
fn levels_most(book: &Book) -> u16 {
    book.planned_kinds().count() as u16 * (u16::from(book.rules.slots) + u16::from(book.cap()))
}

/// Why the targets don't work, in words; none when they do.
fn reasons(request: &planner::Request, answer: &planner::Answer, skills: &[(u32, u8)], name_of: &dyn Fn(u32) -> String) -> Vec<Reason> {
    if answer.feasible {
        return Vec::new();
    }
    let of = |place: &u8| {
        let i = usize::from(*place);
        (skills[i].0, name_of(skills[i].0), request.targets[i], answer.kept_levels[i])
    };
    let mut all: Vec<Reason> = Vec::new();
    for (id, name, target, kept) in answer.kept_break.iter().map(of) {
        all.push(Reason { kind: "kept_more", skill: Some(id), text: format!("{name}: the cards you keep already give {kept}, more than the {target} asked") });
    }
    for (id, name, target, kept) in answer.no_card.iter().map(of) {
        all.push(Reason { kind: "no_card", skill: Some(id), text: format!("{name}: every card that can carry it is kept, and they give {kept} of the {target} asked") });
    }
    if answer.levels_asked > answer.levels_fit {
        all.push(Reason { kind: "too_many", skill: None, text: format!("{} levels asked, only {} fit on the cards", answer.levels_asked, answer.levels_fit) });
    }
    if all.is_empty() {
        all.push(Reason { kind: "together", skill: None, text: together(request) });
    }
    all
}

/// Targets no single number rules out: says only what would really help, by asking the
/// planner (a yes or no is quick).
fn together(request: &planner::Request) -> String {
    let works_with = |change: fn(&mut planner::Kind)| {
        let mut other = request.clone();
        other.kinds.iter_mut().for_each(change);
        planner::feasible(&other) == Ok(true)
    };
    let one = request.targets.iter().filter(|t| **t > 0).count() == 1;
    let what = if one { "this level can't be had with your cards as they are" } else { "they don't fit on six cards together" };
    let mut ways = vec![if one { "ask for another" } else { "change one" }];
    if works_with(|k| k.keep = false) {
        ways.push("take keep off a card");
    }
    // (A kept card stays kept: keep wins.)
    if works_with(|k| k.new_card = true) {
        ways.push("ask for a new card in place of a worn one");
    }
    format!("{what}: {}", ways.join(", or "))
}

// ---------------------------------------------------------------- the window's commands

const NO_DATA: &str = "the app's arcana data (gamedata/arcana.json) is missing or can't be read";

/// What the window starts from, and each class's side of it.
#[derive(Serialize)]
pub struct Setup {
    /// The window is up. Its page loads with the app, hidden, and has nothing looked up until
    /// this says someone is looking.
    showing: bool,
    /// Characters can be looked up (settings → general): your cards can be read.
    lookups: bool,
    /// The class shown: the one asked for, else yours, else the one last planned for; none
    /// until one is picked.
    class: Option<u32>,
    /// Yours, as far as the meter knows.
    your_class: Option<u32>,
    /// Your character, as the cards are asked for: another than they were last asked for, and
    /// the page's cards are someone else's. None until the meter knows them.
    you: Option<crate::inspect::Target>,
    classes: Vec<ClassName>,
    /// Why there is nothing to plan with, when the data file isn't there.
    problem: Option<&'static str>,
    #[serde(flatten)]
    data: DataView,
    /// What's saved for the class.
    plan: PlanState,
}

#[derive(Serialize)]
struct ClassName {
    code: u32,
    name: &'static str,
}

/// The data file as the page needs it, with the class's skills named.
#[derive(Debug, Serialize)]
struct DataView {
    /// The published table's date.
    table_date: Option<String>,
    rules: RulesView,
    kinds: Vec<KindRow>,
    families: Vec<FamilyRow>,
    sets: Vec<SetInfo>,
    /// Every card there is, by kind and family: its name and picture.
    cards: Vec<CardRow>,
    skills: Vec<SkillView>,
}

/// What a planned (Unique) card allows; a skill's largest target; what six cards hold.
#[derive(Debug, Serialize)]
struct RulesView {
    slots: u8,
    max_level: u8,
    max_enchant: u8,
    max_target: u8,
    levels_most: u16,
}

#[derive(Debug, Serialize)]
struct SkillView {
    id: u32,
    name: String,
    /// The key its icon is asked for by (`skill_icon`); none without one.
    icon: Option<u32>,
    passive: bool,
    /// The small card that carries it (2 to 5).
    kind: u8,
}

/// Bells and Mirrors carry the passives, Parchments and Compasses the actives.
fn is_passive(small: u8) -> bool {
    matches!(small, 4 | 5)
}

fn data_view(book: &Book, class: Option<u32>, data: &crate::gamedata::GameData) -> DataView {
    let skills = class.map(|c| book.skills_of(c)).unwrap_or_default();
    DataView {
        table_date: book.table_date().map(str::to_string),
        rules: RulesView { slots: book.rules.slots, max_level: book.rules.max_level, max_enchant: book.cap(), max_target: book.rules.max_target, levels_most: levels_most(book) },
        kinds: book.kinds.clone(),
        families: book.families.clone(),
        sets: book.sets.clone(),
        cards: book.cards.clone(),
        skills: skills
            .into_iter()
            .map(|(id, kind)| {
                let (name, icon) = data.skill_meta(id);
                SkillView { id, name: name.unwrap_or_else(|| unnamed(id)), icon, passive: is_passive(kind), kind }
            })
            .collect(),
    }
}

fn unnamed(id: u32) -> String {
    format!("Skill {id}")
}

/// What the window shows for a class (`class`: a tab clicked; none: whichever it opens on).
/// Local and quick: nothing is asked of anyone.
#[tauri::command]
pub fn arcana_setup(app: State<'_, Arc<AppState>>, class: Option<u32>) -> Setup {
    let you = crate::inspect::own(&app);
    let your_class = crate::actionbar::class(&app).filter(|c| class_name(*c).is_some());
    let showing = app.shown.page_showing(Page::Arcana);
    let (lookups, saved) = {
        let s = lock(&app.settings);
        (s.inspect_lookups, s.arcana.clone())
    };
    let class = class.filter(|c| class_name(*c).is_some()).or(your_class).or(saved.class);
    let (problem, view) = {
        let data = lock(&app.data);
        let book = data.arcana();
        ((!book.usable()).then_some(NO_DATA), data_view(&book, class, &data))
    };
    Setup {
        showing,
        lookups,
        class,
        your_class,
        you,
        classes: crate::store::CLASS_CODES.filter_map(|code| Some(ClassName { code, name: class_name(code)? })).collect(),
        problem,
        data: view,
        plan: class.and_then(|c| saved.plans.get(&c).cloned()).unwrap_or_default(),
    }
}

/// Shows the arcana page.
#[tauri::command]
pub fn open_arcana(handle: AppHandle, app: State<'_, Arc<AppState>>, from: WebviewWindow) -> Result<(), String> {
    shell::open(&handle, &app, &from, Page::Arcana, None, true)
}

/// Whether your cards may be read: with lookups on, while the page can be seen. If not, why.
fn may_read(app: &AppState) -> Result<(), String> {
    if !lock(&app.settings).inspect_lookups {
        return Err("character lookups are off (settings → general)".into());
    }
    app.shown.must_show(Page::Arcana)
}

/// The cards your own character wears, from the official character index: a lookup as the
/// inspect window's, only while this window is up. `fresh`: asked again even if it was a
/// moment ago ([reload my cards]). All of them or an error: a plan from half the cards would
/// call the others missing.
#[tauri::command]
pub async fn arcana_cards(app: State<'_, Arc<AppState>>, fresh: bool) -> Result<Worn, String> {
    let app = Arc::clone(&app);
    may_read(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let you = crate::inspect::own(&app).ok_or("the meter doesn't know your character yet: it learns your name and server when you log in or load into a map with it running")?;
        let mut worn = app.inspect.arcana(&you, fresh, &|| may_read(&app))?;
        let data = lock(&app.data);
        let book = data.arcana();
        book.own_levels(&mut worn);
        for card in &mut worn.cards {
            book.identify(card);
            for s in &mut card.skills {
                // The app's name for it (yours, if you gave it one), else the index's.
                if let Some(name) = data.skill_meta(s.id).0 {
                    s.name = name;
                }
            }
        }
        Ok(worn)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What can be reached and the six cards that give it: for a class, what's asked, and the
/// cards worn as [`arcana_cards`] gave them (none: planned from nothing). Off the main thread:
/// it's a few milliseconds of sums. Nothing is saved.
#[tauri::command(async)]
pub fn arcana_plan(app: State<'_, Arc<AppState>>, class: u32, plan: PlanState, cards: Vec<Card>) -> Result<PlanView, String> {
    let (book, names) = {
        let data = lock(&app.data);
        let book = data.arcana();
        let names: HashMap<u32, String> = book.skills_of(class).into_iter().filter_map(|(id, _)| Some((id, data.skill_meta(id).0?))).collect();
        (book, names)
    };
    plan_view(&book, class, &plan, &cards, &|id| names.get(&id).cloned().unwrap_or_else(|| unnamed(id)))
}

/// Keeps what's asked for a class (an empty plan: forgets it), and the class as the one last
/// planned for.
#[tauri::command]
pub fn save_arcana_plan(app: State<'_, Arc<AppState>>, class: u32, plan: PlanState) -> Result<(), String> {
    if class_name(class).is_none() {
        return Err(format!("no such class: {class}"));
    }
    let mut s = lock(&app.settings);
    if s.arcana.put(class, plan) {
        s.save(&app.config_dir);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use arcana_plan::{Action, State as Seat};
    use serde_json::json;

    const CLASS: u32 = 18;

    /// The nth Arcana skill of the made-up class (0 to 21): 0-5 on Parchments, 6-11 on
    /// Compasses, 12-16 on Bells, 17-21 on Mirrors.
    fn id(n: u32) -> u32 {
        18_010_000 + n * 10_000
    }

    /// A made-up data file in the real one's shape: six kinds with skills, a stat kind, and
    /// three families (the first without Scales, the last with the stat kind).
    fn book() -> Book {
        let ids = |r: std::ops::Range<u32>| r.map(id).collect::<Vec<_>>();
        let kinds = [(1, "Chalice", vec![2, 3, 4, 5]), (2, "Parchment", vec![2]), (3, "Compass", vec![3]), (4, "Bell", vec![4]), (5, "Mirror", vec![5]), (6, "Scales", vec![2, 3, 4, 5])];
        let families = [(1u8, "Vigor", 1..=5u8), (5, "Punishment", 1..=7), (6, "Protection", 1..=7)];
        let mut rows: Vec<_> = kinds.iter().map(|(k, name, pools)| json!({ "id": k, "name": name, "slot": 40 + k, "carries": "skills", "pools": pools, "confirmed": "global index" })).collect();
        rows.push(json!({ "id": 7, "name": "Key", "slot": 47, "carries": "stats", "confirmed": "Korean index" }));
        let name_of = |k: u8| rows[usize::from(k) - 1]["name"].as_str().unwrap().to_string();
        let cards: Vec<_> = families.iter().flat_map(|(f, name, kinds)| kinds.clone().map(|k| json!({ "kind": k, "family": f, "name": format!("{} of {name}", name_of(k)), "icon": format!("Card_{k}_{f}"), "ids": {} })).collect::<Vec<_>>()).collect();
        serde_json::from_value(json!({
            "source": { "pools": "A made-up table, of 2026-01-02: nothing real." },
            "rules": { "slots": 4, "max_level": 4, "max_target": 12, "grades": { "Unique": { "skills": 4, "max_enchant": 5 }, "Legend": { "skills": 3, "max_enchant": 4 } } },
            "kinds": rows,
            "classes": { "18": { "name": "Chanter", "pools": { "2": ids(0..6), "3": ids(6..12), "4": ids(12..17), "5": ids(17..22) } } },
            "families": families.iter().map(|(f, name, kinds)| json!({ "id": f, "name": name, "kinds": kinds.clone().collect::<Vec<_>>(), "confirmed": "global index" })).collect::<Vec<_>>(),
            "sets": families.iter().map(|(f, name, _)| json!({ "family": f, "name": format!("Set of {name}"), "kinds": [], "stat_kinds": [], "effects": [{ "pieces": 2, "text": "two" }, { "pieces": 4, "text": "four" }], "confirmed": "global index" })).collect::<Vec<_>>(),
            "cards": cards,
        }))
        .unwrap()
    }

    /// A worn card as the index has it: its kind, grade digit and family in its ID, its
    /// skills by their numbers above.
    fn card(kind: u64, digit: u64, family: u64, skills: &[(u32, u8)]) -> Card {
        Card {
            slot: 40 + kind,
            id: 810_000_000 + kind * 100_000 + digit * 10_000 + family,
            name: "as the index calls it".into(),
            grade: "Unique".into(),
            enchant: skills.iter().map(|(_, l)| u64::from(*l)).sum::<u64>().saturating_sub(4),
            skills: skills.iter().map(|(n, level)| CardSkill { id: id(*n), name: String::new(), level: *level }).collect(),
            ..Card::default()
        }
    }

    /// Six whole Unique cards of family 5, at +2 each.
    fn six() -> Vec<Card> {
        vec![
            card(1, 3, 5, &[(0, 3), (6, 1), (12, 1), (17, 1)]),
            card(2, 3, 5, &[(0, 3), (1, 1), (2, 1), (3, 1)]),
            card(3, 3, 5, &[(6, 3), (7, 1), (8, 1), (9, 1)]),
            card(4, 3, 5, &[(12, 3), (13, 1), (14, 1), (15, 1)]),
            card(5, 3, 5, &[(17, 3), (18, 1), (19, 1), (20, 1)]),
            card(6, 3, 5, &[(0, 3), (7, 1), (13, 1), (18, 1)]),
        ]
    }

    fn asked(v: serde_json::Value) -> PlanState {
        serde_json::from_value(v).unwrap()
    }

    /// Targets by the skills' numbers above.
    fn targets(of: &[(u32, u8)]) -> PlanState {
        PlanState { targets: of.iter().map(|(n, t)| (id(*n), *t)).collect(), ..PlanState::default() }
    }

    fn planned(plan: &PlanState, cards: &[Card]) -> PlanView {
        plan_view(&book(), CLASS, plan, cards, &|id| format!("skill {id}")).unwrap()
    }

    #[test]
    fn a_cards_item_id_says_its_kind_grade_and_family() {
        assert_eq!(from_id(810_130_001), Some((1, "Unique", 1)));
        assert_eq!(from_id(810_640_007), Some((6, "Legend", 7)));
        assert_eq!(from_id(810_350_002), Some((3, "Rare", 2)));
        assert_eq!(from_id(810_260_005), Some((2, "Common", 5)));
        // Two digits of kind: the tenth.
        assert_eq!(from_id(811_030_007), Some((10, "Unique", 7)));
        // No such grade, kind or family; and other items.
        for other in [810_120_001, 810_030_001, 810_130_000, 810_130_100, 210_630_053, 820_130_001, 0, u64::MAX] {
            assert_eq!(from_id(other), None, "{other}");
        }
        // By its ID; one we can't read, by the slot it's in, without a family.
        let mut c = card(2, 4, 5, &[]);
        book().identify(&mut c);
        assert_eq!((c.kind, c.family, c.grade.as_str(), c.icon.as_deref()), (Some(2), Some(5), "Legend", Some("Card_2_5")));
        let mut odd = Card { id: 7, slot: 44, grade: "Unique".into(), ..Card::default() };
        book().identify(&mut odd);
        assert_eq!((odd.kind, odd.family, odd.grade.as_str(), odd.icon), (Some(4), None, "Unique", None));
        // A family the data doesn't know is none, not a wrong one.
        let mut new = card(2, 3, 8, &[]);
        book().identify(&mut new);
        assert_eq!((new.kind, new.family), (Some(2), None));
    }

    #[test]
    fn what_you_wear_as_targets_changes_nothing() {
        let worn = six();
        let now = planned(&PlanState::default(), &worn);
        assert!(now.feasible && now.cards_used && now.reasons.is_empty());
        let mine: Vec<(u32, u8)> = now.skills.iter().enumerate().map(|(n, s)| (n as u32, s.now as u8)).collect();
        assert_eq!((mine[0], mine[6], mine[21]), ((0, 9), (6, 4), (21, 0)));
        let same = planned(&targets(&mine), &worn);
        assert!(same.feasible);
        assert!(same.cards.iter().all(|c| c.action == Some(Action::Unchanged) && c.state == Seat::Stay && c.rows.iter().all(|r| r.change == "same")));
        assert!(same.skills.iter().all(|s| s.met == (s.target > 0)));
        assert_eq!((same.levels_asked, same.levels_most), (36, 54));
    }

    #[test]
    fn skill_ids_go_to_the_planner_and_back() {
        // One skill of each pool, none worn: each lands only on cards that carry it.
        let v = planned(&targets(&[(3, 12), (9, 5), (16, 2), (21, 1)]), &[]);
        assert!(v.feasible);
        assert_eq!(v.skills.iter().map(|s| s.id).collect::<Vec<_>>(), (0..22).map(id).collect::<Vec<_>>());
        let mut given: BTreeMap<u32, u32> = BTreeMap::new();
        for c in &v.cards {
            assert_eq!((c.action, c.rows.len(), c.worn, c.family, c.grade.as_deref()), (Some(Action::Add), 4, false, None, Some("Unique")));
            for r in &c.rows {
                let new = r.new.unwrap();
                let small = match (new.id - id(0)) / 10_000 {
                    0..=5 => 2,
                    6..=11 => 3,
                    12..=16 => 4,
                    _ => 5,
                };
                assert!(matches!(c.kind, 1 | 6) || c.kind == small, "{} on kind {}", new.id, c.kind);
                assert_eq!((r.old, r.change, r.filler), (None, "added", !matches!(new.id, i if [3, 9, 16, 21].map(id).contains(&i))));
                *given.entry(new.id).or_default() += u32::from(new.level);
            }
        }
        assert_eq!([3, 9, 16, 21].map(|n| given[&id(n)]), [12, 5, 2, 1]);
        // Sets of targets come back as numbers, 0 among them, up to the largest.
        assert_eq!((v.skills[0].reachable.first(), v.skills[3].max, v.skills[3].now, v.skills[3].met), (Some(&0), 12, 0, false));
        assert!(v.skills[3].reachable.contains(&12));
        // A target of another class's skill, or past the game's largest, isn't passed on.
        let odd = asked(json!({ "targets": { "11020000": 4, "18010000": 31 } }));
        assert_eq!(planned(&odd, &[]).levels_asked, 12);
    }

    #[test]
    fn a_worn_card_stays_only_when_the_plan_can_be_that_card() {
        // (kind 2, Parchment: skills 0 to 5.)
        let seat = |c: Card, plan: &PlanState| {
            let v = planned(plan, &[c]);
            let p = v.cards.into_iter().find(|p| p.kind == 2).unwrap();
            (p.state, p.new_because)
        };
        let free = PlanState::default();
        let whole: &[(u32, u8)] = &[(0, 2), (1, 1), (2, 1), (3, 1)];
        assert_eq!(seat(card(2, 3, 5, whole), &free), (Seat::Stay, None));
        // Another grade (by its ID, whatever word came with it), or too few skills.
        assert_eq!(seat(card(2, 4, 5, whole), &free), (Seat::Fresh, Some("grade")));
        assert_eq!(seat(card(2, 3, 5, &whole[..3]), &free), (Seat::Fresh, Some("skills")));
        // A skill of another kind's cards; one the class doesn't have; one twice.
        assert_eq!(seat(card(2, 3, 5, &[(0, 2), (1, 1), (2, 1), (6, 1)]), &free), (Seat::Fresh, Some("skills")));
        assert_eq!(seat(card(2, 3, 5, &[(0, 2), (1, 1), (2, 1), (40, 1)]), &free), (Seat::Fresh, Some("skills")));
        assert_eq!(seat(card(2, 3, 5, &[(0, 2), (1, 1), (2, 1), (2, 1)]), &free).0, Seat::Fresh);
        // Five skills, one of them unknown, isn't four.
        assert_eq!(seat(card(2, 3, 5, &[(0, 2), (1, 1), (2, 1), (3, 1), (40, 1)]), &free), (Seat::Fresh, Some("skills")));
        // A level past the largest, more levels than the enchants, no level.
        assert_eq!(seat(card(2, 3, 5, &[(0, 5), (1, 1), (2, 1), (3, 1)]), &free), (Seat::Fresh, Some("rules")));
        assert_eq!(seat(card(2, 3, 5, &[(0, 4), (1, 4), (2, 4), (3, 4)]), &free), (Seat::Fresh, Some("rules")));
        assert_eq!(seat(card(2, 3, 5, &[(0, 255), (1, 0), (2, 1), (3, 1)]), &free).0, Seat::Fresh);
        // The player's word: a new card; another family (it can't be changed on a card), but
        // not the one it has, nor one there is none of; and kept wins.
        assert_eq!(seat(card(2, 3, 5, whole), &asked(json!({ "new_card": [2] }))), (Seat::Fresh, Some("asked")));
        assert_eq!(seat(card(2, 3, 5, whole), &asked(json!({ "families": { "2": 6 } }))), (Seat::Fresh, Some("family")));
        assert_eq!(seat(card(2, 3, 5, whole), &asked(json!({ "families": { "2": 5 } }))), (Seat::Stay, None));
        assert_eq!(seat(card(2, 3, 5, whole), &asked(json!({ "families": { "2": 9 } }))), (Seat::Stay, None));
        assert_eq!(seat(card(2, 4, 5, &whole[..3]), &asked(json!({ "keep": [2], "new_card": [2], "families": { "2": 6 } }))), (Seat::Kept, None));
    }

    #[test]
    fn rows_show_every_worn_skill_and_a_kept_card_as_it_is() {
        // Kept at a lower grade, with a skill the data doesn't have: shown all the same.
        let odd = card(2, 4, 5, &[(0, 3), (1, 2), (40, 1)]);
        let v = planned(&asked(json!({ "keep": [2], "targets": { "18010000": 5 } })), std::slice::from_ref(&odd));
        let c = &v.cards[1];
        assert_eq!((c.action, c.grade.as_deref(), c.enchant, c.levels, c.name.as_str()), (Some(Action::Kept), Some("Legend"), Some(2), Some(6), "Parchment of Punishment"));
        assert_eq!(c.rows.iter().map(|r| (r.new.unwrap().id, r.new.unwrap().level, r.filler, r.change)).collect::<Vec<_>>(), [(id(0), 3, false, "same"), (id(1), 2, true, "same"), (id(40), 1, true, "same")]);
        assert_eq!((v.skills[0].kept, v.skills[0].now, v.skills[0].met), (3, 3, false));
        // Not kept, it's a new card, and the skill the data doesn't have goes.
        let v = planned(&targets(&[(0, 5)]), &[odd]);
        let c = &v.cards[1];
        assert_eq!((c.action, c.levels_now), (Some(Action::NewCard), 6));
        assert_eq!(c.rows.iter().find(|r| r.old.is_some_and(|o| o.id == id(40))).map(|r| r.change), Some("gone"));
        assert_eq!(c.rows.iter().filter(|r| r.new.is_some()).count(), 4);
        // Kept with nothing worn: the place stays empty.
        let v = planned(&asked(json!({ "keep": [3] })), &[]);
        let c = &v.cards[2];
        assert_eq!((c.action, c.rows.len(), c.grade.as_deref(), c.enchant, c.levels, c.worn), (Some(Action::Kept), 0, None, None, Some(0), false));
        // What each change is called.
        let l = |n, level| Some(Level { id: id(n), level });
        let kinds = [(l(1, 2), l(1, 2)), (l(1, 2), l(1, 3)), (l(1, 2), l(1, 1)), (l(1, 2), l(2, 2)), (None, l(1, 1)), (l(1, 1), None)];
        assert_eq!(kinds.map(|(old, new)| Row::new(old, new, false).change), ["same", "up", "down", "changed", "added", "gone"]);
    }

    #[test]
    fn an_enchant_and_a_changed_skill_are_told_apart() {
        // Skill 0 from 9 to 10: one more enchant somewhere, no skill changed.
        let v = planned(&targets(&[(0, 10)]), &six());
        assert_eq!(v.cost.map(|c| (c.skill_changes, c.level_changes, c.enchants)), Some((0, 1, 1)));
        let done: Vec<_> = v.cards.iter().filter(|c| c.action == Some(Action::Enchant)).collect();
        assert_eq!((done.len(), done[0].enchants_to_do, done[0].enchant, done[0].levels_now, done[0].levels), (1, 1, Some(3), 6, Some(7)));
        // A skill none of the cards has.
        let v = planned(&targets(&[(21, 1)]), &six());
        let changed: Vec<_> = v.cards.iter().filter(|c| c.action == Some(Action::ChangeSkills)).collect();
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].rows.iter().filter(|r| r.change == "changed").map(|r| r.new.unwrap().id).collect::<Vec<_>>(), [id(21)]);
    }

    #[test]
    fn cards_of_another_class_are_not_planned_from() {
        let mut theirs = six();
        for s in theirs.iter_mut().flat_map(|c| &mut c.skills) {
            s.id -= 7_000_000;
        }
        let v = planned(&PlanState::default(), &theirs);
        assert!(!v.cards_used && v.sets.is_empty());
        assert!(v.cards.iter().all(|c| !c.worn && c.state == Seat::Fresh) && v.skills.iter().all(|s| s.now == 0));
        // One the class doesn't have, but of no other class's: still theirs.
        assert!(of_class(&[Card { skills: vec![CardSkill { id: 30_000_071, ..CardSkill::default() }], ..Card::default() }], CLASS));
        // A class there's no data for: said, not planned.
        assert_eq!(plan_view(&book(), 12, &PlanState::default(), &[], &|_| String::new()).err().as_deref(), Some(NO_DATA));
        assert_eq!(plan_view(&Book::default(), CLASS, &PlanState::default(), &[], &|_| String::new()).err().as_deref(), Some(NO_DATA));
    }

    #[test]
    fn a_characters_class_is_their_skills() {
        // A Theostone's among them, and a stray one of another class.
        assert_eq!(class_of([18_010_000, 18_730_000, 11_020_000, 30_000_071].into_iter(), "Gladiator"), Some(18));
        assert_eq!(class_of(std::iter::empty(), "Chanter"), Some(18));
        // The index's own names for two.
        assert_eq!((class_of(std::iter::empty(), "Spiritmaster"), class_of(std::iter::empty(), "Fighter")), (Some(16), Some(19)));
        assert_eq!(class_of([1_604_390].into_iter(), "Somebody"), None);
    }

    #[test]
    fn levels_are_those_of_your_own_class_and_only_of_what_cards_carry() {
        let all = BTreeMap::from([(id(0), 16), (id(21), 0), (18_420_000, 15), (11_020_000, 4)]);
        let left = |class: Option<u32>| {
            let mut worn = Worn { class, levels: all.clone(), ..Worn::default() };
            book().own_levels(&mut worn);
            worn.levels
        };
        // Not learned (0) stays told apart from one the index didn't say (not there). The
        // stigma skill and the other class's aren't on this class's cards.
        assert_eq!(left(Some(CLASS)), BTreeMap::from([(id(0), 16), (id(21), 0)]));
        // A class there's no data for, or one that isn't known: none.
        assert!(left(Some(12)).is_empty() && left(None).is_empty());
        // The page finds them by the skill's ID.
        let worn = Worn { levels: left(Some(CLASS)), ..Worn::default() };
        assert_eq!(serde_json::to_value(&worn).unwrap()["levels"], json!({ "18010000": 16, "18220000": 0 }));
    }

    #[test]
    fn sets_count_mixed_grades_and_stat_arcana_as_the_index_does() {
        let row = |v: &PlanView, family: u8| v.sets.iter().find(|s| s.family == family).map(|s| (s.now, s.planned, s.stat_cards, s.effects.iter().map(|e| (e.now, e.planned)).collect::<Vec<_>>()));
        let said = |mut c: Card, worn: u64| {
            c.set = Some(CardSet { name: "Set of Punishment".into(), worn, bonuses: Vec::new() });
            c
        };
        let whole = |kind: u64, first: u32| card(kind, 3, 5, &[(first, 1), (first + 1, 1), (first + 2, 1), (first + 3, 1)]);
        let rare = || card(3, 5, 5, &[(6, 1), (7, 1)]);
        // A Unique and a Rare: two, without the index's count.
        let v = planned(&PlanState::default(), &[whole(2, 0), rare()]);
        assert_eq!(row(&v, 5), Some((2, 2, 0, vec![(true, true), (false, false)])));
        assert_eq!(v.sets.len(), 1);
        // A stat Arcana: not counted when the index doesn't, counted when it does; it stays
        // in the plan as it is, and isn't one of the planned cards.
        let key = || card(7, 3, 5, &[]);
        let v = planned(&PlanState::default(), &[said(whole(2, 0), 2), said(rare(), 2), key()]);
        assert_eq!(row(&v, 5), Some((2, 2, 0, vec![(true, true), (false, false)])));
        let v = planned(&PlanState::default(), &[said(whole(2, 0), 3), said(rare(), 3), key()]);
        assert_eq!(row(&v, 5), Some((3, 3, 1, vec![(true, true), (false, false)])));
        assert_eq!(v.cards.len(), 6);
        // Families picked: one more of it for the empty Chalice, the Compass to another; the
        // kept one stays of its family whatever is picked.
        let plan = asked(json!({ "keep": [2], "families": { "1": 5, "2": 6, "3": 6, "4": 5 } }));
        let v = planned(&plan, &[said(whole(2, 0), 3), said(rare(), 3), key()]);
        assert_eq!(row(&v, 5), Some((3, 4, 1, vec![(true, true), (false, true)])));
        assert_eq!(row(&v, 6), Some((0, 1, 0, vec![(false, false), (false, false)])));
        assert_eq!((v.cards[0].name.as_str(), v.cards[0].icon.as_deref()), ("Chalice of Punishment", Some("Card_1_5")));
        assert_eq!((v.cards[2].name.as_str(), v.cards[2].new_because), ("Compass of Protection", Some("family")));
        // Nothing worn, nothing picked: only the kind's name, and no picture.
        assert_eq!((v.cards[4].name.as_str(), v.cards[4].icon.as_deref(), v.cards[4].family), ("Mirror", None, None));
        // There are no Scales of Vigor: picking them picks nothing.
        assert_eq!(planned(&asked(json!({ "families": { "6": 1 } })), &[]).cards[5].family, None);
    }

    #[test]
    fn what_doesnt_work_is_said_in_words() {
        let kinds = |v: &PlanView| v.reasons.iter().map(|r| (r.kind, r.skill)).collect::<Vec<_>>();
        // A kept card already gives more.
        let v = planned(&asked(json!({ "keep": [2], "targets": { "18010000": 2 } })), &six());
        assert!(!v.feasible && v.cost.is_none());
        assert_eq!(kinds(&v), [("kept_more", Some(id(0)))]);
        assert_eq!(v.reasons[0].text, "skill 18010000: the cards you keep already give 3, more than the 2 asked");
        assert!(v.cards.iter().all(|c| c.action.is_none() && c.rows.is_empty() && c.levels.is_none()));
        // (What would make it work: from the kept card's 3 up, or no target.)
        assert!(v.skills[0].reachable.contains(&3) && v.skills[0].reachable.contains(&0) && !v.skills[0].reachable.contains(&2));
        // Every card it could go on is kept.
        let v = planned(&asked(json!({ "keep": [1, 2, 6], "targets": { "18010000": 10 } })), &six());
        assert_eq!(kinds(&v), [("no_card", Some(id(0)))]);
        assert_eq!(v.reasons[0].text, "skill 18010000: every card that can carry it is kept, and they give 9 of the 10 asked");
        // More than fits.
        let v = planned(&targets(&[(0, 12), (6, 12), (12, 12), (17, 12), (1, 12)]), &[]);
        assert_eq!(kinds(&v), [("too_many", None)]);
        assert_eq!(v.reasons[0].text, "60 levels asked, only 54 fit on the cards");
        // Each would do, not together: 12 of a skill is on three cards, and so is 12 of two
        // more of the same pool. Nothing is worn, so there's no card to do anything about.
        let v = planned(&targets(&[(0, 12), (1, 12), (2, 12)]), &[]);
        assert_eq!(kinds(&v), [("together", None)]);
        assert_eq!(v.reasons[0].text, "they don't fit on six cards together: change one");
    }

    /// What's said to do about targets that don't work is what would make them work.
    #[test]
    fn only_a_way_out_that_helps_is_offered() {
        let text = |plan: serde_json::Value, cards: &[Card]| {
            let v = planned(&asked(plan), cards);
            assert_eq!(v.reasons.iter().map(|r| r.kind).collect::<Vec<_>>(), ["together"]);
            v.reasons[0].text.clone()
        };
        // The kept Bell has 1 of the skill, and 4 and 4 on the Chalice and the Scales make 9.
        let bell = [card(4, 3, 5, &[(12, 1), (13, 4), (14, 3), (15, 1)])];
        assert_eq!(text(json!({ "keep": [4], "targets": { "18130000": 12 } }), &bell), "this level can't be had with your cards as they are: ask for another, or take keep off a card");
        // Six cards of 9 levels each can't go down to a 1 for 21 skills; new ones can.
        let full: Vec<Card> = [(1, 0), (2, 0), (3, 6), (4, 12), (5, 17), (6, 0)].map(|(kind, n)| card(kind, 3, 5, &[(n, 4), (n + 1, 3), (n + 2, 1), (n + 3, 1)])).to_vec();
        let ones = |keep: &[u8]| json!({ "keep": keep, "targets": (0..21).map(|n| (id(n).to_string(), 1)).collect::<BTreeMap<_, _>>() });
        assert_eq!(text(ones(&[]), &full), "they don't fit on six cards together: change one, or ask for a new card in place of a worn one");
    }

    #[test]
    fn plans_are_kept_by_class_and_read_leniently() {
        let mut saved = Saved::default();
        let plan = asked(json!({ "targets": { "18010000": 9, "18020000": 0, "11020000": 3, "18030000": 200 }, "keep": [2, 2, 0, 1], "new_card": [3], "families": { "1": 5, "0": 1 } }));
        assert!(saved.put(18, plan.clone()));
        assert!(!saved.put(18, plan));
        let kept = &saved.plans[&18];
        assert_eq!((kept.targets.clone(), kept.keep.as_slice(), kept.new_card.as_slice(), kept.families.clone()), (BTreeMap::from([(id(0), 9)]), &[1, 2][..], &[3][..], BTreeMap::from([(1, 5)])));
        // Another class has its own; an empty plan is forgotten, the class remembered.
        assert!(saved.put(11, asked(json!({ "targets": { "11020000": 3 } }))));
        assert!(saved.put(18, PlanState::default()));
        assert_eq!((saved.class, saved.plans.keys().copied().collect::<Vec<_>>()), (Some(18), vec![11]));

        // Through the settings file and back.
        let dir = temp_dir("saved");
        let mut settings = crate::store::Settings::default();
        settings.arcana = saved.clone();
        settings.save(&dir);
        assert_eq!(crate::store::Settings::load(&dir).arcana, saved);
        // By hand: what can't be read goes, the rest and the other settings stay.
        std::fs::write(
            dir.join("settings.json"),
            r#"{ "hide_after_s": 30, "arcana": { "class": 99, "plans": { "18": { "targets": { "18010000": 9 } }, "12": { "targets": "all" }, "77": { "keep": [1] }, "x": {}, "13": 5 } } }"#,
        )
        .unwrap();
        let s = crate::store::Settings::load(&dir);
        assert_eq!((s.hide_after_s, s.arcana.class, s.arcana.plans.keys().copied().collect::<Vec<_>>()), (30, None, vec![18]));
        for odd in [r#"{ "hide_after_s": 30, "arcana": null }"#, r#"{ "hide_after_s": 30, "arcana": [1] }"#, r#"{ "hide_after_s": 30 }"#] {
            std::fs::write(dir.join("settings.json"), odd).unwrap();
            let s = crate::store::Settings::load(&dir);
            assert_eq!((s.hide_after_s, s.arcana), (30, Saved::default()), "{odd}");
        }
        std::fs::remove_dir_all(dir).ok();
    }

    /// A folder of its own for each call (tests run side by side).
    fn temp_dir(tag: &str) -> std::path::PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let d = std::env::temp_dir().join(format!("glass-cannon-arcana-{tag}-{}-{}-{n}", std::process::id(), crate::hotkeys::now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// What the page hands back is what it was given.
    #[test]
    fn a_card_goes_to_the_page_and_back() {
        let mut c = card(1, 3, 5, &[(0, 4), (6, 1), (12, 1), (17, 1)]);
        c.set = Some(CardSet { name: "Set of Punishment".into(), worn: 2, bonuses: vec![Bonus { pieces: 2, text: "two".into() }] });
        c.stats.push(CardStat { name: "Time [Siel]".into(), value: "20".into(), extra: "3".into() });
        book().identify(&mut c);
        assert_eq!(serde_json::from_value::<Card>(serde_json::to_value(&c).unwrap()).unwrap(), c);
        // Only what a plan needs is enough.
        let short: Card = serde_json::from_value(json!({ "slot": 41, "id": 810_130_005, "skills": [{ "id": id(0), "level": 4 }] })).unwrap();
        assert_eq!((short.skills[0].level, short.set), (4, None));
    }

    // ------------------------------------------------------------ the shipped data

    fn gamedata() -> crate::gamedata::GameData {
        crate::gamedata::GameData::load_for_tests(concat!(env!("CARGO_MANIFEST_DIR"), "/../../gamedata").into())
    }

    #[test]
    fn the_shipped_data_is_whole() {
        let data = gamedata();
        let book = data.arcana();
        assert!(book.usable());
        assert_eq!((book.rules.slots, book.rules.max_level, book.rules.max_target, book.cap(), levels_most(&book)), (4, 4, 12, 5, 54));
        assert_eq!(book.table_date(), Some("2026-12-23"));

        // The kinds, each in its slot, and which small cards' skills the two big ones take.
        assert_eq!(book.kinds.iter().map(|k| (k.id, k.slot)).collect::<Vec<_>>(), (1..=10).map(|k| (k, 40 + u64::from(k))).collect::<Vec<_>>());
        assert_eq!(book.planned_kinds().map(|k| (k.id, k.pools.clone())).collect::<Vec<_>>(), [(1, vec![2, 3, 4, 5]), (2, vec![2]), (3, vec![3]), (4, vec![4]), (5, vec![5]), (6, vec![2, 3, 4, 5])]);

        // Each class's 22 skills: its own, once each, named, with a picture, and active or
        // passive as the skill details say.
        let details: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(data.dir().join("skill-details.json")).unwrap()).unwrap();
        assert_eq!(book.classes.keys().copied().collect::<Vec<_>>(), crate::store::CLASS_CODES.collect::<Vec<_>>());
        for (class, row) in &book.classes {
            assert_eq!(row.pools.iter().map(|(k, ids)| (*k, ids.len())).collect::<Vec<_>>(), [(2, 6), (3, 6), (4, 5), (5, 5)], "{class}");
            let view = data_view(&book, Some(*class), &data);
            assert_eq!(view.skills.iter().map(|s| s.id).collect::<std::collections::BTreeSet<_>>().len(), 22, "{class}");
            for s in &view.skills {
                assert!(s.id / 1_000_000 == *class && s.id % 10_000 == 0, "{}", s.id);
                assert!(data.skill_meta(s.id).0.is_some(), "{} has no name", s.id);
                assert!(s.icon.and_then(|key| data.skill_icon(key)).is_some(), "{} has no icon", s.id);
                let kind = details["skills"][s.id.to_string()]["type"].as_str();
                assert_eq!(kind, Some(if s.passive { "Passive" } else { "Active" }), "{}", s.id);
            }
        }

        // The families, a set each with its two effects, and a card with a picture for every
        // kind of each; every card's ID says what the table says.
        assert_eq!(book.families.iter().map(|f| f.id).collect::<Vec<_>>(), (1..=7).collect::<Vec<_>>());
        assert_eq!(book.sets.iter().map(|s| s.family).collect::<Vec<_>>(), (1..=7).collect::<Vec<_>>());
        assert!(book.sets.iter().all(|s| s.effects.iter().map(|e| e.pieces).eq([2, 4]) && s.effects.iter().all(|e| !e.text.is_empty())));
        let there: Vec<(u8, u8)> = book.families.iter().flat_map(|f| f.kinds.iter().map(|k| (*k, f.id))).collect();
        assert_eq!(there.len(), book.cards.len());
        let mut ids = std::collections::BTreeSet::new();
        for (kind, family) in there {
            let card = book.card(kind, family).unwrap_or_else(|| panic!("no card of kind {kind}, family {family}"));
            assert!(data.icon_named(&card.icon).is_some_and(|url| url.starts_with("data:image/webp;base64,")), "{}", card.icon);
            for (grade, id) in &card.ids {
                assert_eq!(from_id(*id), Some((kind, grade.as_str(), family)), "{id}");
                assert!(ids.insert(*id), "{id} twice");
            }
        }
        assert_eq!(ids.len(), 172);
    }

    /// What a card's head and stat line are drawn from: item levels, and Unique main stats.
    #[test]
    fn the_shipped_item_levels_and_main_stats_are_whole() {
        let data = gamedata();
        let book = data.arcana();
        for f in &book.families {
            let of = |grade: &str| f.item_levels.get(grade).copied();
            let want = if f.id < 5 { [80, 60, 40, 20] } else { [90, 70, 50, 30] };
            assert_eq!(["Unique", "Legend", "Rare", "Common"].map(of), want.map(Some), "{}", f.name);
            assert!(f.item_levels.keys().eq(book.rules.grades.keys()) && f.item_levels_confirmed.keys().eq(f.item_levels.keys()), "{}", f.name);
            // Every family's Unique level was seen on a card, not only read in a table.
            assert!(f.item_levels_confirmed["Unique"].ends_with(" index"), "{}", f.name);
        }
        let mut read = 0;
        for c in &book.cards {
            let scales = c.kind == 6;
            if !c.stats.is_empty() {
                read += 1;
                assert_eq!(c.stats.iter().map(|s| s.base).collect::<Vec<_>>(), if scales { vec![10, 10] } else { vec![20] }, "{}", c.name);
            }
            // Nothing is claimed of the stat kinds, nor of the two families no card of which was
            // read with enchants on (but for their Scales).
            let grows = match (c.kind, c.family) {
                (7.., _) => None,
                (6, _) => Some(1),
                (_, 3 | 4) => None,
                (_, 1 | 2) => Some(1),
                _ => Some(2),
            };
            assert_eq!(c.stat_per_enchant, grows, "{}", c.name);
        }
        assert_eq!(read, 20);
        // The +5 card of the game's own tooltip: item level 90, Death [Triniel] 20 (+10).
        let compass = book.card(3, 5).unwrap();
        assert_eq!((compass.name.as_str(), compass.stats[0].name.as_str(), compass.stats[0].base, compass.stat_per_enchant), ("Compass of Punishment", "Death [Triniel]", 20, Some(2)));
        // The page has them under these names, and not where they're from.
        let page = serde_json::to_value(data_view(&book, None, &data)).unwrap();
        assert_eq!(page["families"][4]["item_levels"], json!({ "Unique": 90, "Legend": 70, "Rare": 50, "Common": 30 }));
        assert!(page["families"][4].get("item_levels_confirmed").is_none());
        let row = page["cards"].as_array().unwrap().iter().find(|c| c["kind"] == 3 && c["family"] == 5).unwrap();
        assert_eq!((&row["stats"], &row["stat_per_enchant"]), (&json!([{ "name": "Death [Triniel]", "base": 20 }]), &json!(2)));
    }

    /// A data file from before these fields still plans: no item level, no stat, no claim.
    #[test]
    fn a_file_without_item_levels_or_stats_is_read() {
        let book = book();
        assert!(book.usable() && book.families.iter().all(|f| f.item_levels.is_empty()));
        assert!(book.cards.iter().all(|c| c.stats.is_empty() && c.stat_per_enchant.is_none()));
    }

    /// What a card can be: the pools of its kind, as many skills and levels as its grade has.
    #[test]
    fn what_a_card_can_be_goes_by_its_kind_and_grade() {
        let book = book();
        let of = |slot, enchant| book.makeup(slot, "Chanter", enchant);
        let bell = of(44, 5).unwrap();
        // Worth by number: the later the skill, the more.
        let worth = |id: u32| f64::from(id);
        assert_eq!(bell.best(&worth, &[]), [(id(16), 4), (id(15), 3), (id(14), 1), (id(13), 1)]);
        assert_eq!(of(44, 4).unwrap().best(&worth, &[]), [(id(16), 4), (id(15), 1), (id(14), 1), (id(13), 1)]);
        // (The Chalice takes all four pools.)
        assert_eq!(of(41, 5).unwrap().best(&worth, &[]).iter().map(|(i, _)| *i).collect::<Vec<_>>(), [id(21), id(20), id(19), id(18)]);
        // All worth the same: the ones worn first, then the table's order.
        assert_eq!(bell.best(&|_| 1.0, &[u64::from(id(16))]).iter().map(|(i, _)| *i).collect::<Vec<_>>(), [id(16), id(12), id(13), id(14)]);
        // No such slot, stat cards, a class or grade the data doesn't have, no data.
        assert!(of(40, 5).is_none() && of(47, 5).is_none() && of(44, 9).is_none() && of(44, 0).is_none());
        assert!(book.makeup(44, "Cleric", 5).is_none() && book.makeup(44, "", 5).is_none() && Book::default().makeup(44, "Chanter", 5).is_none());

        let allows = |skills: &[(u32, u64)]| bell.allows(&skills.iter().map(|(n, l)| (u64::from(id(*n)), *l)).collect::<Vec<_>>());
        assert!(allows(&[(12, 4), (13, 3), (14, 1), (15, 1)]) && allows(&[(12, 1), (13, 1), (14, 1), (15, 1)]));
        // A Mirror's skill, a level past 4 or at 0, ten levels, a skill twice, three or five skills, none.
        for odd in [&[(12, 1), (13, 1), (14, 1), (17, 1)][..], &[(12, 5), (13, 1), (14, 1), (15, 1)], &[(12, 0), (13, 1), (14, 1), (15, 1)], &[(12, 4), (13, 4), (14, 1), (15, 1)], &[(12, 1), (12, 1), (14, 1), (15, 1)], &[(12, 1), (13, 1), (14, 1)], &[(12, 1), (13, 1), (14, 1), (15, 1), (16, 1)], &[]] {
            assert!(!allows(odd), "{odd:?}");
        }
        // Below Unique the first enchants add skills: one raised while a place is empty isn't
        // a card the rules know, and would be worth more than the best that is.
        let (legend, common) = (of(44, 4).unwrap(), Makeup::made(&[id(12), id(13), id(14), id(15)], 1, 2));
        let as_ids = |skills: &[(u32, u64)]| skills.iter().map(|(n, l)| (u64::from(id(*n)), *l)).collect::<Vec<_>>();
        assert!(legend.allows(&as_ids(&[(12, 1), (13, 1), (14, 1)])) && legend.allows(&as_ids(&[(12, 4), (13, 1), (14, 1), (15, 1)])));
        assert!(!legend.allows(&as_ids(&[(12, 4), (13, 2), (14, 1)])) && !legend.allows(&as_ids(&[(12, 2), (13, 1), (14, 1)])));
        assert!(common.allows(&as_ids(&[(12, 1)])) && common.allows(&as_ids(&[(12, 1), (13, 1), (14, 1)])) && !common.allows(&as_ids(&[(12, 3)])));
        // The index's own word for two classes, with the shipped data.
        let shipped = gamedata().arcana();
        assert!(["Spiritmaster", "Elementalist", "Brawler", "Fighter"].iter().all(|c| shipped.makeup(42, c, 5).is_some()));
        // Each grade is told from the others by its largest enchant.
        assert_eq!(shipped.rules.grades.values().map(|g| (g.max_enchant, g.skills)).collect::<BTreeMap<_, _>>(), BTreeMap::from([(2, 1), (3, 2), (4, 3), (5, 4)]));
    }

    /// Every class plans with the shipped data: nothing asked, and every skill at its most.
    #[test]
    fn every_class_can_be_planned() {
        let data = gamedata();
        let book = data.arcana();
        for class in crate::store::CLASS_CODES {
            let v = plan_view(&book, class, &PlanState::default(), &[], &unnamed).unwrap();
            assert!(v.feasible && v.skills.len() == 22 && v.skills.iter().all(|s| s.max == 12), "{class}");
        }
    }

    /// Without its file the window has nothing to plan with, and nothing else is the worse.
    #[test]
    fn without_the_data_there_is_a_reason() {
        let dir = temp_dir("bare");
        std::fs::write(dir.join("skills.json"), r#"{ "skills": { "18010000": { "name": "Onslaught" } } }"#).unwrap();
        for file in [None, Some("{"), Some("{}"), Some(r#"{ "kinds": 4 }"#)] {
            if let Some(text) = file {
                std::fs::write(dir.join("arcana.json"), text).unwrap();
            }
            let data = crate::gamedata::GameData::load_for_tests(dir.clone());
            assert!(!data.arcana().usable() && data.skill_count() == 1);
            assert!(data_view(&data.arcana(), Some(18), &data).skills.is_empty());
        }
        std::fs::remove_dir_all(dir).ok();
    }
}
