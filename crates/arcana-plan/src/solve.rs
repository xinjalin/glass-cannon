//! Answers for one set of targets on a [`Shape`]: yes or no, every skill's reachable
//! targets, and the layout that costs least.

use crate::bits::Bits;
use crate::shape::{Card, Piece, Shape, Way};
use crate::{Action, CardPlan, Cost, Layout, Request, Row, SkillLevel, State};

/// A [`Cost`] in one number, so that adding and comparing are single steps. 16 bits a part
/// are enough: at most 12 cards of 8 places, 64 skills, levels up to 255.
type Packed = u64;
const NONE: Packed = Packed::MAX;

fn pack(skills: usize, levels: usize, enchants: usize, rank: usize) -> Packed {
    (skills as u64) << 48 | (levels as u64) << 32 | (enchants as u64) << 16 | rank as u64
}

fn unpack(c: Packed) -> Cost {
    let part = |by: u32| (c >> by) as u16;
    Cost { skill_changes: part(48), level_changes: part(32), enchants: part(16), filler_rank: part(0) }
}

/// The skills that finish a card, and what they cost.
struct Fill {
    cost: Packed,
    skills: Vec<SkillLevel>,
}

/// The states reached after some skills, smallest first, each with its least cost.
type Layer = Vec<(usize, Packed)>;

/// A skill with a target, the cards it can sit on, and its ways with what each costs.
struct Step<'a> {
    skill: usize,
    on: &'a [usize],
    ways: Vec<(&'a Way, Packed)>,
}

/// A piece's walk, kept for the way back.
struct Walk<'a> {
    steps: Vec<Step<'a>>,
    /// One more than `steps`: the first is the empty state.
    layers: Vec<Layer>,
    /// Per hub state: the least cost with the piece's own cards finished, and the state it
    /// comes from.
    ends: Vec<(Packed, usize)>,
    /// The hub states that have an end.
    ended: Bits,
}

pub struct Solver<'a> {
    shape: &'a Shape<'a>,
    req: &'a Request,
    /// Per planned card: how many skills of its pool have no target.
    free: Vec<usize>,
    /// Per skill: its place in the priority order.
    rank: Vec<usize>,
}

impl<'a> Solver<'a> {
    pub fn new(shape: &'a Shape<'a>, req: &'a Request) -> Self {
        let n = req.targets.len();
        let free = shape.cards.iter().map(|c| (0..n).filter(|s| c.pool >> s & 1 == 1 && req.targets[*s] == 0).count());
        let mut rank = vec![usize::MAX; n];
        let order = req.priority.iter().map(|s| usize::from(*s)).chain(0..n);
        let mut next = 0;
        for s in order {
            if rank[s] == usize::MAX {
                rank[s] = next;
                next += 1;
            }
        }
        Self { free: free.collect(), rank, shape, req }
    }

    fn wanted(&self, s: usize) -> bool {
        self.req.targets[s] > 0
    }

    /// The levels a skill still needs from planned cards; below 0 when the kept ones give
    /// too much. 0 for a skill without a target.
    fn rest(&self, s: usize) -> i32 {
        if self.wanted(s) { i32::from(self.req.targets[s]) - i32::from(self.shape.kept[s]) } else { 0 }
    }

    pub fn kept_break(&self) -> Vec<u8> {
        (0..self.rank.len()).filter(|s| self.rest(*s) < 0).map(|s| s as u8).collect()
    }

    pub fn no_card(&self) -> Vec<u8> {
        (0..self.rank.len()).filter(|s| self.rest(*s) > 0 && self.shape.piece_of[*s].is_none()).map(|s| s as u8).collect()
    }

    /// Skills whose target fails whatever the planned cards are.
    fn hopeless(&self) -> Vec<usize> {
        self.kept_break().into_iter().chain(self.no_card()).map(usize::from).collect()
    }

    pub fn feasible(&self) -> bool {
        if !self.hopeless().is_empty() {
            return false;
        }
        let hubs = self.add_pieces(None);
        hubs.meets(&self.hubs_finish(&self.free))
    }

    /// The states a piece can be in once all its skills but `skip` are placed.
    fn placed(&self, piece: &Piece, skip: Option<usize>) -> Bits {
        let mut states = Bits::zero_only(piece.states);
        for &(s, g) in &piece.skills {
            // below 0 only when `reachable` asks about this very skill
            let rest = self.rest(s).max(0) as usize;
            if Some(s) != skip && rest > 0 {
                states = place(&states, &piece.groups[g].ways[rest]);
            }
        }
        states
    }

    /// The states of a piece's own cards in which all of them can be finished.
    fn own_finish(&self, piece: &Piece, free: &[usize]) -> Vec<usize> {
        (0..piece.states / self.shape.hub_states).filter(|own| self.shape.all_finish(&piece.cards, free, *own)).collect()
    }

    /// The hub states of those `states` whose own cards are in one of the states `finish`.
    fn close(&self, states: &Bits, finish: &[usize]) -> Bits {
        let hub = self.shape.hub_states;
        let mut out = Bits::new(hub);
        for own in finish {
            out.add_moved_down(states, None, own * hub, hub);
        }
        out
    }

    fn hubs_finish(&self, free: &[usize]) -> Bits {
        let mut out = Bits::new(self.shape.hub_states);
        for x in 0..self.shape.hub_states {
            if self.shape.all_finish(&self.shape.hubs, free, x) {
                out.set(x);
            }
        }
        out
    }

    /// The hub states of all pieces (but `skip`) added together.
    fn add_pieces(&self, skip: Option<usize>) -> Bits {
        let mut all = Bits::zero_only(self.shape.hub_states);
        for (i, piece) in self.shape.pieces.iter().enumerate() {
            if Some(i) != skip {
                let one = self.close(&self.placed(piece, None), &self.own_finish(piece, &self.free));
                all = self.add_hubs(&all, &one);
            }
        }
        all
    }

    /// Every sum of a hub state in `a` and one in `b` that fits.
    fn add_hubs(&self, a: &Bits, b: &Bits) -> Bits {
        let (few, many) = if a.count() <= b.count() { (a, b) } else { (b, a) };
        let mut out = Bits::new(self.shape.hub_states);
        for x in few.iter() {
            out.add_moved_up(many, &self.shape.fits[x], x);
        }
        out
    }

    /// The hub states that some state in `others` completes to one in `good`.
    fn partners(&self, others: &Bits, good: &Bits) -> Bits {
        let mut out = Bits::new(self.shape.hub_states);
        for y in others.iter() {
            out.add_moved_down(good, Some(&self.shape.fits[y]), y, self.shape.hub_states);
        }
        out
    }

    /// Per skill, the targets (as bits) that work with every other target as it is.
    pub fn reachable(&self) -> Vec<u32> {
        let mut out = vec![0; self.rank.len()];
        let hopeless = self.hopeless();
        if hopeless.len() > 1 {
            return out;     // changing one skill can't mend two
        }
        let alone = |s: usize| hopeless.iter().all(|h| *h == s);

        // skills that no planned card carries: only the kept cards' levels, or no wish
        let idle: Vec<usize> = (0..out.len()).filter(|s| self.shape.piece_of[*s].is_none() && alone(*s)).collect();
        if !idle.is_empty() && self.add_pieces(None).meets(&self.hubs_finish(&self.free)) {
            for s in idle {
                out[s] = 1;
                if self.shape.kept[s] <= u16::from(self.req.rules.max_target) {
                    out[s] |= 1 << self.shape.kept[s];
                }
            }
        }

        for (i, piece) in self.shape.pieces.iter().enumerate() {
            if !piece.skills.iter().any(|(s, _)| alone(*s)) {
                continue;
            }
            let others = self.add_pieces(Some(i));
            // what completes the others, by the free fillers of the hubs: few differ
            let mut known: Vec<(Vec<usize>, Bits)> = Vec::new();
            for &(s, g) in piece.skills.iter().filter(|(s, _)| alone(*s)) {
                let group = &piece.groups[g];
                let without = self.placed(piece, Some(s));
                for wish in [false, true] {
                    // with a target the skill is no filler, without one it is
                    let mut free = self.free.clone();
                    for c in &group.on {
                        free[*c] = free[*c] + usize::from(self.wanted(s)) - usize::from(wish);
                    }
                    let key: Vec<usize> = self.shape.hubs.iter().map(|h| free[*h]).collect();
                    let at = known.iter().position(|(k, _)| *k == key).unwrap_or_else(|| {
                        known.push((key, self.partners(&others, &self.hubs_finish(&free))));
                        known.len() - 1
                    });
                    let good = &known[at].1;
                    let finish = self.own_finish(piece, &free);
                    let works = |states: &Bits| self.close(states, &finish).meets(good);
                    if !wish {
                        out[s] |= u32::from(works(&without));
                        continue;
                    }
                    let kept = usize::from(self.shape.kept[s]);
                    for v in kept.max(1)..=usize::from(self.req.rules.max_target) {
                        let ok = if v == kept { works(&without) } else { works(&place(&without, &group.ways[v - kept])) };
                        out[s] |= u32::from(ok) << v;
                    }
                }
            }
        }
        out
    }

    // ---- the layout

    /// The best fillers for a card that holds `count` wanted skills with `extra` levels
    /// above 1; `None` when the card can't be finished.
    ///
    /// On a card that stays its own skills come first, at their level where there's room, then
    /// the others by priority at level 1. When that is fewer levels than the card has now, the
    /// new ones take them first: a level there changes nothing the player has.
    fn fill(&self, card: usize, count: usize, extra: usize) -> Option<Fill> {
        let c = &self.shape.cards[card];
        if !self.shape.can_finish(card, self.free[card], count * c.width + extra) {
            return None;
        }
        let left = self.shape.slots - count;
        let mut open: Vec<usize> = (0..self.rank.len()).filter(|s| c.pool >> s & 1 == 1 && !self.wanted(*s)).collect();
        open.sort_unstable_by_key(|s| self.rank[*s]);
        let worn_at = |s: usize| c.worn.and_then(|w| w.level_of(s)).map(usize::from);
        let (have, mut new): (Vec<usize>, Vec<usize>) = open.into_iter().partition(|s| worn_at(*s).is_some());
        new.truncate(left.saturating_sub(have.len()));
        // levels above 1 the fillers have to take, and may take
        let (low, high) = (c.floor.saturating_sub(extra), c.cap - extra);
        let rank: usize = new.iter().map(|s| self.rank[*s]).sum();
        let changes = if c.worn.is_some() { new.len() } else { 0 };

        let mut best: Option<Fill> = None;
        for mine in choose(&have, left - new.len()) {
            let mut levels: Vec<usize> = mine.iter().map(|s| worn_at(*s).unwrap_or(1).min(self.shape.max_level)).collect();
            let mut used: usize = levels.iter().map(|l| l - 1).sum();
            // too many: off the least wanted first
            for l in levels.iter_mut().rev() {
                let cut = (*l - 1).min(used.saturating_sub(high));
                *l -= cut;
                used -= cut;
            }
            let mut fresh = vec![1; new.len()];
            for l in fresh.iter_mut().chain(levels.iter_mut()) {
                let up = (self.shape.max_level - *l).min(low.saturating_sub(used));
                *l += up;
                used += up;
            }
            let moved: usize = mine.iter().zip(&levels).map(|(s, l)| worn_at(*s).unwrap_or(*l).abs_diff(*l)).sum();
            let cost = pack(changes, moved, used, rank);
            if best.as_ref().is_none_or(|b| cost < b.cost) {
                let skills = mine.iter().zip(&levels).chain(new.iter().zip(&fresh));
                best = Some(Fill { cost, skills: skills.map(|(s, l)| (*s as u8, *l as u8)).collect() });
            }
        }
        best
    }

    /// Places a piece's skills one by one, with the least cost per state instead of a bit.
    fn walk(&self, piece: &'a Piece, fills: &[Vec<Option<Fill>>]) -> Walk<'a> {
        let cards = &self.shape.cards;
        let way_cost = |s: usize, on: &[usize], way: &Way| -> Packed {
            on.iter()
                .zip(&way.levels)
                .filter(|(_, l)| **l > 0)
                .map(|(c, l)| match cards[*c].worn.map(|w| w.level_of(s)) {
                    None => pack(0, 0, usize::from(*l) - 1, 0),
                    Some(None) => pack(1, 0, usize::from(*l) - 1, 0),
                    Some(Some(old)) => pack(0, old.abs_diff(*l).into(), usize::from(*l) - 1, 0),
                })
                .sum()
        };
        let mut steps = Vec::new();
        let mut layers: Vec<Layer> = vec![vec![(0, 0)]];
        let mut least = vec![NONE; piece.states];
        for &(s, g) in &piece.skills {
            let rest = self.rest(s) as usize;
            if rest == 0 {
                continue;
            }
            let group = &piece.groups[g];
            let ways: Vec<_> = group.ways[rest].iter().map(|w| (w, way_cost(s, &group.on, w))).collect();
            let mut reached = Vec::new();
            for &(x, cost) in &layers[layers.len() - 1] {
                for (way, more) in ways.iter().filter(|(w, _)| w.mask.has(x)) {
                    let to = &mut least[x + way.by];
                    if *to == NONE {
                        reached.push(x + way.by);
                    }
                    *to = (*to).min(cost + more);
                }
            }
            reached.sort_unstable();
            layers.push(reached.into_iter().map(|x| (x, std::mem::replace(&mut least[x], NONE))).collect());
            steps.push(Step { skill: s, on: &group.on, ways });
        }

        let hub = self.shape.hub_states;
        let mut ends = vec![(NONE, 0); hub];
        let mut ended = Bits::new(hub);
        for &(x, cost) in &layers[layers.len() - 1] {
            let Some(own) = self.fill_cost(&piece.cards, fills, x / hub) else { continue };
            let end = &mut ends[x % hub];
            if cost + own < end.0 {
                *end = (cost + own, x);
                ended.set(x % hub);
            }
        }
        Walk { steps, layers, ends, ended }
    }

    /// What finishing `cards`, whose states are packed in `x`, costs.
    fn fill_cost(&self, cards: &[usize], fills: &[Vec<Option<Fill>>], x: usize) -> Option<Packed> {
        self.each_state(cards, x).map(|(c, state)| fills[c][state].as_ref().map(|f| f.cost)).sum()
    }

    fn each_state<'b>(&'b self, cards: &'b [usize], mut x: usize) -> impl Iterator<Item = (usize, usize)> + 'b {
        cards.iter().map(move |&c| {
            let size = self.shape.cards[c].size;
            let state = x % size;
            x /= size;
            (c, state)
        })
    }

    /// The layout that costs least. Ties go to the lowest hub state, then, back from the
    /// last piece, to its lowest share of it and its lowest own state, and per skill to the
    /// first way in [`Group::ways`](crate::shape::Group); so the same request always gives
    /// the same cards.
    pub fn layout(&self) -> Option<Layout> {
        let shape = self.shape;
        if !self.hopeless().is_empty() {
            return None;
        }
        let fill_all = |(i, c): (usize, &Card)| (0..c.size).map(|x| self.fill(i, x / c.width, x % c.width)).collect();
        let fills: Vec<Vec<Option<Fill>>> = shape.cards.iter().enumerate().map(fill_all).collect();
        let walks: Vec<Walk> = shape.pieces.iter().map(|p| self.walk(p, &fills)).collect();

        // the pieces together on the hubs
        let mut sums: Vec<Vec<Packed>> = vec![vec![NONE; shape.hub_states]];
        sums[0][0] = 0;
        for walk in &walks {
            let before = &sums[sums.len() - 1];
            let mut next = vec![NONE; shape.hub_states];
            for (x, cost) in before.iter().enumerate().filter(|(_, c)| **c != NONE) {
                for h in walk.ended.both(&shape.fits[x]) {
                    next[x + h] = next[x + h].min(cost + walk.ends[h].0);
                }
            }
            sums.push(next);
        }
        let (total, mut hub) = sums[walks.len()]
            .iter()
            .enumerate()
            .filter(|(_, c)| **c != NONE)
            .filter_map(|(x, c)| Some((c + self.fill_cost(&shape.hubs, &fills, x)?, x)))
            .min()?;

        // and back
        let mut cards: Vec<Vec<SkillLevel>> = vec![Vec::new(); shape.cards.len()];
        let mut ends: Vec<(usize, usize)> = self.each_state(&shape.hubs, hub).collect();
        for (i, walk) in walks.iter().enumerate().rev() {
            let share = walk.ended.iter().take_while(|h| *h <= hub).find(|&h| {
                let before = sums[i][hub - h];
                before != NONE && shape.fits[hub - h].has(h) && before + walk.ends[h].0 == sums[i + 1][hub]
            })?;
            hub -= share;
            let mut x = walk.ends[share].1;
            ends.extend(self.each_state(&shape.pieces[i].cards, x / shape.hub_states));
            for (j, step) in walk.steps.iter().enumerate().rev() {
                let cost_at = |layer: &Layer, x: usize| layer.binary_search_by_key(&x, |e| e.0).ok().map(|at| layer[at].1);
                let now = cost_at(&walk.layers[j + 1], x)?;
                let (way, _) = step.ways.iter().find(|(way, more)| {
                    x >= way.by
                        && way.mask.has(x - way.by)
                        && cost_at(&walk.layers[j], x - way.by).is_some_and(|before| before + more == now)
                })?;
                x -= way.by;
                for (c, l) in step.on.iter().zip(&way.levels).filter(|(_, l)| **l > 0) {
                    cards[*c].push((step.skill as u8, *l));
                }
            }
        }
        for (c, state) in ends {
            cards[c].sort_unstable();
            cards[c].extend(&fills[c][state].as_ref()?.skills);
        }

        // enchants were counted from level 1; a card that stays has some of them already
        let had: usize = shape.cards.iter().map(|c| c.floor).sum();
        let plans = (0..self.req.kinds.len()).map(|k| {
            let card = shape.cards.iter().position(|c| c.kind == k);
            self.card_plan(k, card.map(|c| cards[c].as_slice()))
        });
        Some(Layout { cost: unpack(total - pack(0, 0, had, 0)), cards: plans.collect() })
    }

    /// What happens to the card in kind `k`'s place; `planned` is `None` for a kept one.
    fn card_plan(&self, k: usize, planned: Option<&[SkillLevel]>) -> CardPlan {
        let filler = |s: u8| !self.wanted(s.into());
        let sum = |skills: &[SkillLevel]| skills.iter().map(|(_, l)| u16::from(*l)).sum::<u16>();
        let worn = self.req.kinds[k].worn.as_ref();
        let old = worn.map_or(&[][..], |w| w.skills.as_slice());
        let levels_now = sum(old);
        let Some(planned) = planned else {
            let rows = old.iter().map(|&x| Row { old: Some(x), new: Some(x), filler: filler(x.0) }).collect();
            return CardPlan {
                kind: k as u8,
                action: Action::Kept,
                rows,
                levels_now,
                levels_planned: levels_now,
                enchants_to_do: 0,
            };
        };

        let mut fresh = planned.iter().filter(|(s, _)| !old.iter().any(|o| o.0 == *s)).copied();
        let mut rows: Vec<Row> = Vec::new();
        for &was in old {
            let new = planned.iter().find(|n| n.0 == was.0).copied().or_else(|| fresh.next());
            rows.push(Row { old: Some(was), new, filler: new.is_some_and(|n| filler(n.0)) });
        }
        rows.extend(fresh.map(|n| Row { old: None, new: Some(n), filler: filler(n.0) }));

        let stays = self.req.state(k) == State::Stay;
        let same_skills = rows.iter().all(|r| r.old.map(|o| o.0) == r.new.map(|n| n.0));
        let action = if worn.is_none() {
            Action::Add
        } else if !stays {
            Action::NewCard
        } else if !same_skills {
            Action::ChangeSkills
        } else if rows.iter().all(|r| r.old == r.new) {
            Action::Unchanged
        } else if rows.iter().all(|r| r.old.map(|o| o.1) <= r.new.map(|n| n.1)) {
            Action::Enchant
        } else {
            Action::Redistribute
        };
        let levels_planned = sum(planned);
        let least = if stays { levels_now } else { u16::from(self.req.rules.slots) };
        CardPlan { kind: k as u8, action, rows, levels_now, levels_planned, enchants_to_do: levels_planned - least }
    }
}

/// The states after a skill took one of its ways from each of `states`.
fn place(states: &Bits, ways: &[Way]) -> Bits {
    let mut out = states.like();
    for way in ways {
        out.add_moved_up(states, &way.mask, way.by);
    }
    out
}

/// Every choice of `n` of `from`, the first ones first.
fn choose(from: &[usize], n: usize) -> Vec<Vec<usize>> {
    if n == 0 {
        return vec![Vec::new()];
    }
    let mut out = Vec::new();
    for (i, first) in from.iter().enumerate() {
        for rest in choose(&from[i + 1..], n - 1) {
            out.push(std::iter::once(*first).chain(rest).collect());
        }
    }
    out
}
