//! The Arcana planner: which skill levels a set of cards can reach together, and the cards
//! that give exactly those levels with the least to change on the ones worn now.
//!
//! Pure arithmetic on small numbers: no files, no network, no names. Skills are places in
//! the caller's list of the class's Arcana skills, kinds are places in [`Request::kinds`],
//! and every number of the game (places on a card, largest level, enchant cap, pools) comes
//! in with the request.
//!
//! The model: a planned card has [`Rules::slots`] different skills of its kind's pool, each
//! at level 1 to [`Rules::max_level`], with at most `cap` levels above 1 in all. A target is
//! met when a skill's levels over all cards add up to exactly the target; 0 is "no wish".
//! What becomes of the worn card is its [`State`].
//!
//! How it's solved: skills without a target only fill places, so all that matters about a
//! card is how many wanted skills sit on it and their levels above 1 (30 states today).
//! `shape.rs` splits the kinds so that few of those have to be looked at together,
//! `solve.rs` walks them: as bit sets for yes and no, with a least cost for the layout.
//! Nothing is sampled or cut short; the tests compare it with walking every layout.

mod bits;
mod shape;
mod solve;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

use shape::Shape;
use solve::Solver;

/// The most skills a request can have (a pool is kept as one `u64`).
const MOST_SKILLS: usize = 64;
/// The most skills on one card, and the most places [`Rules::slots`] can ask for.
const MOST_SLOTS: usize = 8;

/// A skill (its place in the class's list) and a level.
pub type SkillLevel = (u8, u8);

/// What the game allows on any planned card.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rules {
    /// Skills on a Unique card (4 today); at most 8.
    pub slots: u8,
    /// Largest level of one skill on one card (4 today); at most 15.
    pub max_level: u8,
    /// Largest target to answer for (12 today: three cards of 4); at most 31.
    pub max_target: u8,
}

/// The card worn in a kind's place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Worn {
    /// Its skills, each once, with their levels on this card.
    pub skills: Vec<SkillLevel>,
    /// Whether it's of the planned grade (Unique).
    pub unique: bool,
}

/// One kind of card (Chalice, Parchment, …), what is worn there and what the player wants.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Kind {
    /// The skills a card of this kind can carry.
    pub pool: Vec<u8>,
    /// The most enchants a planned card can have: levels above 1, over all its skills.
    pub cap: u8,
    pub worn: Option<Worn>,
    /// The player pinned this place: it stays as it is, empty if nothing is worn.
    /// Wins over `new_card`.
    pub keep: bool,
    /// The player wants a new card here instead of changing the worn one.
    pub new_card: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Request {
    pub rules: Rules,
    /// How many skills the class has (22 today).
    pub n_skills: u8,
    pub kinds: Vec<Kind>,
    /// Per skill: 0 for no wish, else the levels it must have over all cards.
    pub targets: Vec<u8>,
    /// Skills to fill places with, most wanted first. Those left out come last, by number.
    pub priority: Vec<u8>,
}

/// What a kind's place means to the plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Fixed exactly as worn, whatever its grade.
    Kept,
    /// The worn card itself, a whole Unique one: any of its skills can be changed and its
    /// levels dealt out again, but their sum can't go below what it is now.
    Stay,
    /// Any card: nothing is worn, or what is worn can't become the plan (another grade, too
    /// few skills, a skill outside the pool, more levels than the cap), or the player asked.
    Fresh,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Answer {
    /// Whether the targets can all be met together.
    pub feasible: bool,
    /// Per skill: bit v is set when target v works with every other target as it is. The
    /// sets can have gaps. When `feasible`, a skill's own target is always in its set; when
    /// not, the set holds the values that would repair everything by changing this skill.
    pub reachable: Vec<u32>,
    /// Per kind.
    pub states: Vec<State>,
    /// Per skill: the levels the kept cards already give.
    pub kept_levels: Vec<u16>,
    /// Skills whose kept cards give more than the target.
    pub kept_break: Vec<u8>,
    /// Skills whose target needs levels that no card still open can carry (all their kinds
    /// are kept).
    pub no_card: Vec<u8>,
    /// All targets added up.
    pub levels_asked: u16,
    /// The most levels the targets could add up to: what the planned cards hold, and what
    /// the kept cards give to skills with a target. Asking more never works; asking less
    /// can still fail.
    pub levels_fit: u16,
    /// The plan; `None` when the targets can't be met.
    pub layout: Option<Layout>,
}

/// What a layout costs. The planner takes the least, compared in this order.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Cost {
    /// Skills to change on the cards that stay. A new card has none, whatever it replaces: it
    /// starts from nothing.
    pub skill_changes: u16,
    /// Levels up and down on the cards that stay, over the skills that stay on them.
    pub level_changes: u16,
    /// Enchants still to do, over all cards.
    pub enchants: u16,
    /// Places in the priority order of the fillers put on, added up: all of a new card's, and
    /// on one that stays those it doesn't have yet.
    pub filler_rank: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Layout {
    pub cost: Cost,
    /// One per kind, in the request's order.
    pub cards: Vec<CardPlan>,
}

/// What has to happen in a kind's place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    /// Pinned by the player (without rows when nothing is worn there).
    Kept,
    /// The worn card already is the plan.
    Unchanged,
    /// Same skills, no level goes down: only enchants are missing.
    Enchant,
    /// Same skills, but a level has to go down.
    Redistribute,
    /// The same card with one or more of its skills changed.
    ChangeSkills,
    /// The worn card can't become the plan, or the player asked for a new one.
    NewCard,
    /// Nothing is worn there now.
    Add,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardPlan {
    /// The kind's place in the request.
    pub kind: u8,
    pub action: Action,
    /// The worn skills in their order, each with what it becomes; then planned skills that
    /// take no worn one's row.
    pub rows: Vec<Row>,
    /// Levels on the worn card, all skills added up (0: nothing worn).
    pub levels_now: u16,
    /// Levels on the planned card.
    pub levels_planned: u16,
    /// Enchants the planned card still needs: all of them on a new card.
    pub enchants_to_do: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Row {
    /// Worn now. `None`: this skill comes on top.
    pub old: Option<SkillLevel>,
    /// Planned. The same skill as `old` when it stays; `None`: the worn skill goes and
    /// nothing takes its row.
    pub new: Option<SkillLevel>,
    /// The planned skill has no target; it only fills the place.
    pub filler: bool,
}

/// A request that can't be answered at all (not one whose targets don't work out).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BadInput {
    /// A number in [`Rules`] is 0 or larger than the planner takes.
    Rules,
    /// Not one target per skill.
    Lengths,
    /// A pool, a worn card or the priority names a skill past `n_skills`.
    Skill(u8),
    /// This skill's target is larger than [`Rules::max_target`].
    Target(u8),
    /// This kind's worn card has a skill twice, a level 0 or more than 8 skills.
    Worn(u8),
    /// Too many skills or kinds, or pools that overlap too much to be solved in good time.
    TooWide,
}

impl std::fmt::Display for BadInput {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Self::Rules => write!(f, "arcana rules out of range"),
            Self::Lengths => write!(f, "not one arcana target per skill"),
            Self::Skill(s) => write!(f, "arcana skill {s} is not in the list"),
            Self::Target(s) => write!(f, "the target of arcana skill {s} is too large"),
            Self::Worn(k) => write!(f, "the worn arcana in place {k} can't be read"),
            Self::TooWide => write!(f, "too many arcana kinds or skills to plan"),
        }
    }
}

impl std::error::Error for BadInput {}

/// The whole answer to one click: yes or no, every skill's reachable targets, the layout.
pub fn plan(req: &Request) -> Result<Answer, BadInput> {
    let shape = Shape::new(req)?;
    let solver = Solver::new(&shape, req);
    let feasible = solver.feasible();
    let kept_of = |s: usize| if req.targets[s] > 0 { shape.kept[s] } else { 0 };
    let room: usize = shape.cards.iter().map(|c| shape.slots + c.cap).sum();
    Ok(Answer {
        feasible,
        reachable: solver.reachable(),
        states: (0..req.kinds.len()).map(|k| req.state(k)).collect(),
        kept_levels: shape.kept.clone(),
        kept_break: solver.kept_break(),
        no_card: solver.no_card(),
        levels_asked: req.targets.iter().map(|t| u16::from(*t)).sum(),
        levels_fit: room as u16 + (0..req.targets.len()).map(kept_of).sum::<u16>(),
        layout: feasible.then(|| solver.layout()).flatten(),
    })
}

/// Only whether the targets can be met: a small part of [`plan`]'s work.
pub fn feasible(req: &Request) -> Result<bool, BadInput> {
    let shape = Shape::new(req)?;
    Ok(Solver::new(&shape, req).feasible())
}

impl Request {
    /// What kind `k`'s place means to the plan.
    pub fn state(&self, k: usize) -> State {
        let kind = &self.kinds[k];
        if kind.keep {
            return State::Kept;
        }
        match &kind.worn {
            Some(worn) if worn.unique && !kind.new_card && self.whole(kind, worn) => State::Stay,
            _ => State::Fresh,
        }
    }

    /// Whether a planned card could look like this worn one.
    fn whole(&self, kind: &Kind, worn: &Worn) -> bool {
        worn.skills.len() == usize::from(self.rules.slots)
            && worn.skills.iter().all(|(s, l)| kind.pool.contains(s) && *l <= self.rules.max_level)
            && worn.extra() <= usize::from(kind.cap)
    }

    fn check(&self) -> Result<(), BadInput> {
        let r = &self.rules;
        if !(1..=MOST_SLOTS as u8).contains(&r.slots) || !(1..=15).contains(&r.max_level) || r.max_target > 31 {
            return Err(BadInput::Rules);
        }
        if usize::from(self.n_skills) > MOST_SKILLS {
            return Err(BadInput::TooWide);
        }
        if self.targets.len() != usize::from(self.n_skills) {
            return Err(BadInput::Lengths);
        }
        if let Some(s) = self.targets.iter().position(|t| *t > r.max_target) {
            return Err(BadInput::Target(s as u8));
        }
        let worn = |k: &Kind| k.worn.iter().flat_map(|w| w.skills.iter().map(|x| x.0)).collect::<Vec<_>>();
        let named = self.kinds.iter().flat_map(|k| k.pool.iter().copied().chain(worn(k)));
        if let Some(s) = named.chain(self.priority.iter().copied()).find(|s| *s >= self.n_skills) {
            return Err(BadInput::Skill(s));
        }
        for (k, kind) in self.kinds.iter().enumerate() {
            let skills = worn(kind);
            let twice = skills.iter().enumerate().any(|(i, s)| skills[..i].contains(s));
            let level_0 = kind.worn.iter().any(|w| w.skills.iter().any(|x| x.1 == 0));
            if twice || level_0 || skills.len() > MOST_SLOTS {
                return Err(BadInput::Worn(k as u8));
            }
        }
        Ok(())
    }
}

impl Worn {
    fn level_of(&self, skill: usize) -> Option<u8> {
        self.skills.iter().find(|(s, _)| usize::from(*s) == skill).map(|(_, l)| *l)
    }

    /// Levels above 1, over all its skills.
    fn extra(&self) -> usize {
        self.skills.iter().map(|(_, l)| usize::from(*l).saturating_sub(1)).sum()
    }
}
