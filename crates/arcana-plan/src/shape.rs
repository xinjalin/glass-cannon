//! The part of a request that doesn't depend on the targets: the cards still to plan, and
//! how to split them so that few have to be looked at together.
//!
//! A planned card's state is `count * width + extra`: the wanted skills on it and their
//! levels above 1. A few "hub" kinds are set aside (today Chalice and Scales, which share
//! skills with everything); the others then fall apart into pieces that share no skill. A
//! piece's state is the hubs' states and its own cards' in one number, first card fastest.

use crate::bits::Bits;
use crate::{BadInput, Request, State, Worn};

/// More kinds than this aren't tried (every subset of them is a possible set of hubs).
const MOST_KINDS: usize = 12;
/// The most states all pieces may have together (108,000 today).
const MOST_STATES: usize = 2_000_000;
/// The most states the hubs may have (900 today); their sums are formed pair by pair.
const MOST_HUB_STATES: usize = 5_000;
/// The most words the masks of a piece's ways may take (about 53,000 today).
const MOST_MASK_WORDS: usize = 4_000_000;

/// A card to plan.
pub struct Card<'a> {
    pub kind: usize,
    pub pool: u64,
    /// Most levels above 1.
    pub cap: usize,
    /// Least levels above 1: what the worn card has, when the plan is for that same card.
    pub floor: usize,
    /// The worn card, when the plan is for that same card. A new card starts from nothing,
    /// whatever it replaces, so its place is planned and priced as an empty one.
    pub worn: Option<&'a Worn>,
    /// `cap + 1`: the values `extra` can take.
    pub width: usize,
    /// All its states.
    pub size: usize,
}

/// One way to spread a skill's levels over the cards that can carry it.
pub struct Way {
    /// Per card in [`Group::on`]; 0: not on that card.
    pub levels: Vec<u8>,
    /// The states in which every card it uses still has a place and enough enchants.
    pub mask: Bits,
    /// What it adds to a state.
    pub by: usize,
}

/// Skills of a piece that can sit on the same cards, so that they spread the same ways.
pub struct Group {
    pub on: Vec<usize>,
    /// By the levels to spread; the first card's level high to low, then the next card's.
    pub ways: Vec<Vec<Way>>,
}

/// Cards that share no skill with the cards of another piece (the hubs aside).
pub struct Piece {
    pub cards: Vec<usize>,
    /// Its skills, each with its group.
    pub skills: Vec<(usize, usize)>,
    pub groups: Vec<Group>,
    pub states: usize,
}

pub struct Shape<'a> {
    pub slots: usize,
    pub max_level: usize,
    pub cards: Vec<Card<'a>>,
    /// Per skill: the levels the kept cards give.
    pub kept: Vec<u16>,
    pub hubs: Vec<usize>,
    pub hub_states: usize,
    /// Per hub state: the hub states that still fit on top of it.
    pub fits: Vec<Bits>,
    pub pieces: Vec<Piece>,
    /// Per skill: its piece; `None` when no planned card can carry it.
    pub piece_of: Vec<Option<usize>>,
}

/// A way to split the cards, before anything is built.
struct Split {
    /// Roughly what the time goes with, see [`best_split`].
    work: usize,
    hubs: Vec<usize>,
    hub_states: usize,
    /// Each piece's cards and skills; without cards: the skills only the hubs carry.
    pieces: Vec<(Vec<usize>, u64)>,
}

impl<'a> Shape<'a> {
    pub fn new(req: &'a Request) -> Result<Self, BadInput> {
        req.check()?;
        let (slots, max_level) = (usize::from(req.rules.slots), usize::from(req.rules.max_level));
        let n = usize::from(req.n_skills);
        let mut kept = vec![0u16; n];
        let mut cards = Vec::new();
        for (k, kind) in req.kinds.iter().enumerate() {
            let state = req.state(k);
            if state == State::Kept {
                for (s, l) in kind.worn.iter().flat_map(|w| &w.skills) {
                    kept[usize::from(*s)] += u16::from(*l);
                }
                continue;
            }
            let worn = kind.worn.as_ref().filter(|_| state == State::Stay);
            let cap = usize::from(kind.cap).min(slots * (max_level - 1));
            cards.push(Card {
                kind: k,
                pool: kind.pool.iter().fold(0, |p, s| p | 1 << s),
                cap,
                floor: worn.map_or(0, Worn::extra),
                worn,
                width: cap + 1,
                size: (slots + 1) * (cap + 1),
            });
        }
        if req.kinds.len() > MOST_KINDS {
            return Err(BadInput::TooWide);
        }
        let split = best_split(&cards).ok_or(BadInput::TooWide)?;

        let mut shape = Shape {
            slots,
            max_level,
            cards,
            kept,
            fits: Vec::new(),
            hubs: split.hubs,
            hub_states: split.hub_states,
            pieces: Vec::new(),
            piece_of: vec![None; n],
        };
        for (own, _) in split.pieces {
            let piece = shape.piece(own, n, usize::from(req.rules.max_target))?;
            for (s, _) in &piece.skills {
                shape.piece_of[*s] = Some(shape.pieces.len());
            }
            shape.pieces.push(piece);
        }
        shape.fits = (0..shape.hub_states).map(|x| shape.fits_on(x)).collect();
        Ok(shape)
    }

    /// The states of a card that can be finished: skills without a target take the places
    /// left (`free` of them are in the pool) and may take levels too, so that a card that
    /// stays doesn't end with fewer than it has.
    pub fn can_finish(&self, card: usize, free: usize, state: usize) -> bool {
        let c = &self.cards[card];
        let (count, extra) = (state / c.width, state % c.width);
        let left = self.slots - count;
        left <= free && extra + left * (self.max_level - 1) >= c.floor
    }

    /// Whether every one of `cards`' states, packed in `x`, can be finished.
    pub fn all_finish(&self, cards: &[usize], free: &[usize], mut x: usize) -> bool {
        cards.iter().all(|&c| {
            let state = x % self.cards[c].size;
            x /= self.cards[c].size;
            self.can_finish(c, free[c], state)
        })
    }

    /// The hub states that fit on top of hub state `x`.
    fn fits_on(&self, mut x: usize) -> Bits {
        let mut fits = Bits::zero_only(self.hub_states);
        let mut step = 1;
        for &h in &self.hubs {
            let c = &self.cards[h];
            let (count, extra) = (x % c.size / c.width, x % c.size % c.width);
            x /= c.size;
            let below: Vec<usize> = fits.iter().collect();
            for more in 0..=self.slots - count {
                for add in 0..c.width - extra {
                    for y in &below {
                        fits.set(y + (more * c.width + add) * step);
                    }
                }
            }
            step *= c.size;
        }
        fits
    }

    fn piece(&self, own: Vec<usize>, n_skills: usize, max_target: usize) -> Result<Piece, BadInput> {
        // the hubs first, then its own cards: each card's step in the packed state
        let dims: Vec<usize> = self.hubs.iter().chain(&own).copied().collect();
        let mut steps = vec![0; self.cards.len()];
        let mut states = 1;
        for &c in &dims {
            steps[c] = states;
            states *= self.cards[c].size;
        }
        // open[card][level - 1]: the states in which the card takes one more skill at `level`
        let open: Vec<Vec<Bits>> = (0..self.cards.len())
            .map(|c| {
                let levels = if dims.contains(&c) { self.max_level.min(self.cards[c].width) } else { 0 };
                (1..=levels).map(|l| self.open(c, l, steps[c], states)).collect()
            })
            .collect();

        let mut skills = Vec::new();
        let mut groups: Vec<Group> = Vec::new();
        let mut words = 0;
        for s in 0..n_skills {
            let on: Vec<usize> = (0..self.cards.len()).filter(|c| self.cards[*c].pool >> s & 1 == 1).collect();
            let mine = if own.is_empty() {
                !on.is_empty() && on.iter().all(|c| self.hubs.contains(c))
            } else {
                on.iter().any(|c| own.contains(c))
            };
            if !mine {
                continue;
            }
            if let Some(g) = groups.iter().position(|g| g.on == on) {
                skills.push((s, g));
                continue;
            }
            let ways = on.iter().fold(1usize, |n, c| n.saturating_mul(open[*c].len() + 1));
            words += ways.saturating_mul(states.div_ceil(64));
            if words > MOST_MASK_WORDS {
                return Err(BadInput::TooWide);
            }
            skills.push((s, groups.len()));
            groups.push(Group { ways: self.ways(&on, &open, &steps, states, max_target), on });
        }
        Ok(Piece { cards: own, skills, groups, states })
    }

    fn open(&self, card: usize, level: usize, step: usize, states: usize) -> Bits {
        let c = &self.cards[card];
        let mut open = Bits::new(states);
        for block in (0..states).step_by(step * c.size) {
            for count in 0..self.slots {
                open.set_range(block + count * c.width * step, (c.width - (level - 1)) * step);
            }
        }
        open
    }

    fn ways(&self, on: &[usize], open: &[Vec<Bits>], steps: &[usize], states: usize, most: usize) -> Vec<Vec<Way>> {
        let mut ways: Vec<Vec<Way>> = (0..=most).map(|_| Vec::new()).collect();
        // counts down like a clock, the first card slowest
        let mut levels: Vec<usize> = on.iter().map(|c| open[*c].len()).collect();
        loop {
            let sum: usize = levels.iter().sum();
            if (1..=most).contains(&sum) {
                let mut mask = Bits::new(states);
                mask.set_range(0, states);
                let mut by = 0;
                for (&c, &l) in on.iter().zip(&levels).filter(|(_, l)| **l > 0) {
                    mask.and(&open[c][l - 1]);
                    by += (self.cards[c].width + l - 1) * steps[c];
                }
                ways[sum].push(Way { levels: levels.iter().map(|l| *l as u8).collect(), mask, by });
            }
            let Some(i) = levels.iter().rposition(|l| *l > 0) else { return ways };
            levels[i] -= 1;
            for (l, c) in levels.iter_mut().zip(on).skip(i + 1) {
                *l = open[*c].len();
            }
        }
    }
}

/// The split with the least work; the first of equals, fewer hubs first. Every skill of a
/// piece goes through all its states, 64 at a time, and through the states of its own cards
/// one at a time.
fn best_split(cards: &[Card]) -> Option<Split> {
    let mut sets: Vec<Vec<usize>> =
        (0..1usize << cards.len()).map(|m| (0..cards.len()).filter(|c| m >> c & 1 == 1).collect()).collect();
    sets.sort_by(|a, b| (a.len(), a).cmp(&(b.len(), b)));
    let size = |of: &[usize]| of.iter().fold(1usize, |n, c| n.saturating_mul(cards[*c].size));
    let mut best: Option<Split> = None;
    for hubs in sets {
        let hub_states = size(&hubs);
        if hub_states > MOST_HUB_STATES {
            continue;
        }
        let pieces = pieces(cards, &hubs);
        let states = |own: &[usize]| hub_states.saturating_mul(size(own));
        if pieces.iter().fold(0usize, |n, p| n.saturating_add(states(&p.0))) > MOST_STATES {
            continue;
        }
        let each = |(own, skills): &(Vec<usize>, u64)| {
            (states(own) + 64 * size(own)) * (skills.count_ones() as usize).max(1)
        };
        let work = pieces.iter().map(each).sum();
        if best.as_ref().is_none_or(|b| work < b.work) {
            best = Some(Split { work, hubs, hub_states, pieces });
        }
    }
    best
}

/// What the cards fall into without the hubs, with the skills of each part.
fn pieces(cards: &[Card], hubs: &[usize]) -> Vec<(Vec<usize>, u64)> {
    let mut pieces: Vec<(Vec<usize>, u64)> = Vec::new();
    for (c, card) in cards.iter().enumerate().filter(|(c, _)| !hubs.contains(c)) {
        // joins every piece it shares a skill with; the first keeps its place
        let mut at = None;
        let mut i = 0;
        while i < pieces.len() {
            if pieces[i].1 & card.pool == 0 {
                i += 1;
                continue;
            }
            match at {
                None => {
                    pieces[i].0.push(c);
                    pieces[i].1 |= card.pool;
                    at = Some(i);
                    i += 1;
                }
                Some(first) => {
                    let (more, pool) = pieces.remove(i);
                    let into: &mut (Vec<usize>, u64) = &mut pieces[first];
                    into.0.extend(more);
                    into.0.sort_unstable();
                    into.1 |= pool;
                }
            }
        }
        if at.is_none() {
            pieces.push((vec![c], card.pool));
        }
    }
    let covered = pieces.iter().fold(0, |p, x| p | x.1);
    let hub_only = hubs.iter().fold(0, |p, h| p | cards[*h].pool) & !covered;
    if hub_only != 0 {
        pieces.push((Vec::new(), hub_only));
    }
    pieces
}
