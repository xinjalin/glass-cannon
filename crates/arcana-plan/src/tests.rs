//! The planner against three things that don't share its shortcuts: vectors made outside
//! this crate, a walk over every layout of whole cards (below), and facts seen in the game.

use std::collections::{BTreeMap, HashMap};
use std::time::{Duration, Instant};

use super::*;

// ---- today's shape

const TODAY: Rules = Rules { slots: 4, max_level: 4, max_target: 12 };

/// Chalice, Parchment, Compass, Bell, Mirror, Scales; skills 0-5 Parchment, 6-11 Compass,
/// 12-16 Bell, 17-21 Mirror.
fn today() -> Request {
    let pools = [0..22, 0..6, 6..12, 12..17, 17..22, 0..22];
    let kind = |pool: std::ops::Range<u8>| Kind { pool: pool.collect(), cap: 5, worn: None, keep: false, new_card: false };
    Request { rules: TODAY, n_skills: 22, kinds: pools.map(kind).to_vec(), targets: vec![0; 22], priority: vec![] }
}

fn wish(req: &mut Request, targets: &[SkillLevel]) {
    for (s, t) in targets {
        req.targets[usize::from(*s)] = *t;
    }
}

fn wear(req: &mut Request, kind: usize, skills: &[SkillLevel]) {
    req.kinds[kind].worn = Some(Worn { skills: skills.to_vec(), unique: true });
}

/// The largest reachable target per skill.
fn tops(a: &Answer) -> Vec<u32> {
    a.reachable.iter().map(|m| m.checked_ilog2().unwrap_or(0)).collect()
}

fn cost_of(a: &Answer) -> Option<[u16; 4]> {
    a.layout.as_ref().map(|l| parts(&l.cost))
}

fn parts(c: &Cost) -> [u16; 4] {
    [c.skill_changes, c.level_changes, c.enchants, c.filler_rank]
}

fn planned(card: &CardPlan) -> Vec<SkillLevel> {
    let mut skills: Vec<SkillLevel> = card.rows.iter().filter_map(|r| r.new).collect();
    skills.sort_unstable();
    skills
}

// ---- made-up requests

/// A small fixed sequence of numbers that look random (SplitMix64).
struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ z >> 30).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ z >> 27).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ z >> 31
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }

    fn from(&mut self, low: usize, high: usize) -> usize {
        low + self.below(high.max(low) - low + 1)
    }

    fn percent(&mut self, p: usize) -> bool {
        self.below(100) < p
    }

    fn pick(&mut self, from: &[u8], n: usize) -> Vec<u8> {
        let mut from = from.to_vec();
        (0..n.min(from.len())).map(|_| from.swap_remove(self.below(from.len()))).collect()
    }

    /// A card of `n` skills with `enchants`, dealt one by one as the game does.
    fn card(&mut self, pool: &[u8], n: usize, max_level: u8, enchants: usize) -> Vec<SkillLevel> {
        let mut card: Vec<SkillLevel> = self.pick(pool, n).into_iter().map(|s| (s, 1)).collect();
        for _ in 0..enchants {
            let open: Vec<usize> = (0..card.len()).filter(|i| card[*i].1 < max_level).collect();
            if !open.is_empty() {
                card[open[self.below(open.len())]].1 += 1;
            }
        }
        card
    }

    /// Kept, staying and fresh places mixed, with cards of any grade.
    fn wear_any(&mut self, req: &mut Request) {
        let (slots, max_level) = (usize::from(req.rules.slots), req.rules.max_level);
        let every: Vec<u8> = (0..req.n_skills).collect();
        for kind in &mut req.kinds {
            let cap = usize::from(kind.cap);
            let what = self.below(100);
            kind.worn = (what >= 12).then(|| {
                let unique = !(72..92).contains(&what);
                let skills = if what >= 92 {
                    let enchants = self.from(0, cap + 2);
                    self.card(&every, slots, max_level, enchants)
                } else {
                    let n = if unique { slots } else { self.from(1, slots) };
                    let enchants = self.from(0, cap);
                    self.card(&kind.pool, n, max_level, enchants)
                };
                Worn { skills, unique }
            });
            kind.keep = self.percent(20);
            kind.new_card = self.percent(15);
        }
    }

    /// Targets taken from cards one could really end with, some dropped, some nudged.
    fn want_any(&mut self, req: &mut Request, share: usize) {
        let mut sums = vec![0u8; req.targets.len()];
        let slots = usize::from(req.rules.slots);
        for k in 0..req.kinds.len() {
            let kind = &req.kinds[k];
            let worn = kind.worn.clone().unwrap_or(Worn { skills: vec![], unique: true });
            let card = match req.state(k) {
                State::Kept => worn.skills,
                _ if kind.pool.len() < slots => vec![],
                state => {
                    let enchants = self.from(if state == State::Stay { worn.extra() } else { 0 }, kind.cap.into());
                    self.card(&kind.pool, slots, req.rules.max_level, enchants)
                }
            };
            for (s, l) in card {
                sums[usize::from(s)] += l;
            }
        }
        for t in &mut sums {
            *t = if self.percent(share) { *t } else { 0 };
        }
        for _ in 0..[0, 0, 1, 1, 2][self.below(5)] {
            let s = self.below(sums.len());
            sums[s] = match self.below(4) {
                0 => sums[s].saturating_sub(1),
                1 => sums[s] + 2,
                _ => sums[s] + 1,
            };
        }
        req.targets = sums.into_iter().map(|t| t.min(req.rules.max_target)).collect();
    }

    /// A few kinds, places and skills: any pools at all, or two wide ones around narrow ones.
    fn small(&mut self) -> Request {
        let slots = [1, 2, 2, 3][self.below(4)];
        let max_level = self.from(1, 4) as u8;
        let n = self.from(slots.max(2), 6);
        let every: Vec<u8> = (0..n as u8).collect();
        let pools: Vec<Vec<u8>> = if self.percent(40) {
            let cut = self.from(1, n - 1);
            let mut pools = vec![every.clone(), every[..cut].to_vec(), every[cut..].to_vec()];
            if self.percent(30) {
                pools.push(every.clone());
            }
            pools
        } else {
            (0..self.from(1, 3))
                .map(|_| {
                    // sometimes too small for a card
                    let least = if self.percent(20) { 1 } else { slots };
                    let size = self.from(least, n);
                    self.pick(&every, size)
                })
                .collect()
        };
        let rules = Rules { slots: slots as u8, max_level, max_target: max_level * pools.len() as u8 };
        let mut req = self.request(rules, n, pools, 4);
        let share = [30, 60, 100][self.below(3)];
        self.want_any(&mut req, share);
        req
    }

    /// Four places and level 4 as in the game, but so few skills that fillers run out.
    fn crowded(&mut self) -> Request {
        let cut = self.from(4, 5);
        let every: Vec<u8> = (0..9).collect();
        let pools = vec![every.clone(), every[..cut].to_vec(), every[cut..].to_vec()];
        let mut req = self.request(Rules { max_target: 8, ..TODAY }, 9, pools, 5);
        let share = [50, 100][self.below(2)];
        self.want_any(&mut req, share);
        req
    }

    fn request(&mut self, rules: Rules, n: usize, pools: Vec<Vec<u8>>, most_cap: usize) -> Request {
        let kinds = pools.into_iter().map(|pool| {
            let cap = self.from(0, most_cap) as u8;
            Kind { pool, cap, worn: None, keep: false, new_card: false }
        });
        let kinds = kinds.collect();
        let every: Vec<u8> = (0..n as u8).collect();
        let named = self.from(0, n);
        let priority = self.pick(&every, named);
        let mut req = Request { rules, n_skills: n as u8, kinds, targets: vec![0; n], priority };
        self.wear_any(&mut req);
        req
    }

    /// Whole Unique cards worn everywhere, all enchants done or not.
    fn dressed(&mut self) -> Request {
        let mut req = today();
        for k in 0..6 {
            let enchants = self.from(0, 5);
            let skills = self.card(&req.kinds[k].pool, 4, 4, enchants);
            wear(&mut req, k, &skills);
        }
        let every: Vec<u8> = (0..22).collect();
        req.priority = self.pick(&every, 22);
        req
    }
}

// ---- every layout, walked

/// A whole card with its price, straight from the rules' words.
struct Whole {
    levels: Vec<u8>,
    cost: [usize; 4],
}

/// Every card kind `k` can end with: each choice of skills, each choice of levels.
fn whole_cards(req: &Request, k: usize) -> Vec<Whole> {
    let (kind, n) = (&req.kinds[k], req.targets.len());
    let worn: Vec<SkillLevel> = kind.worn.as_ref().map_or(vec![], |w| w.skills.clone());
    if kind.keep {
        let mut levels = vec![0; n];
        worn.iter().for_each(|(s, l)| levels[usize::from(*s)] = *l);
        return vec![Whole { levels, cost: [0; 4] }];
    }
    let slots = usize::from(req.rules.slots);
    let sum = |levels: &[u8]| levels.iter().map(|l| usize::from(*l)).sum::<usize>();
    let now: usize = worn.iter().map(|x| usize::from(x.1)).sum();
    let stays = kind.worn.as_ref().is_some_and(|w| w.unique)
        && !kind.new_card
        && worn.len() == slots
        && worn.iter().all(|(s, l)| kind.pool.contains(s) && *l <= req.rules.max_level)
        && now <= slots + usize::from(kind.cap);
    let least = if stays { now } else { slots };
    let mut order = req.priority.clone();
    order.extend((0..n as u8).filter(|s| !req.priority.contains(s)));

    let mut dealt = Vec::new();
    deal(&kind.pool, slots, req.rules.max_level, &mut vec![0; n], &mut dealt);
    dealt.retain(|levels| (least..=slots + usize::from(kind.cap)).contains(&sum(levels)));
    let price = |levels: &[u8]| {
        let on = (0..n).filter(|s| levels[*s] > 0);
        // (a new card starts from nothing, whatever it replaces)
        let was = |s: usize| worn.iter().filter(|_| stays).find(|w| usize::from(w.0) == s).map(|w| w.1);
        let (old, new): (Vec<usize>, Vec<usize>) = on.partition(|s| was(*s).is_some());
        let place = |s: &usize| order.iter().position(|o| usize::from(*o) == *s).unwrap();
        [
            if stays { new.len() } else { 0 },
            old.iter().map(|s| usize::from(was(*s).unwrap().abs_diff(levels[*s]))).sum(),
            sum(levels) - least,
            new.iter().filter(|s| req.targets[**s] == 0).map(place).sum(),
        ]
    };
    dealt.into_iter().map(|levels| Whole { cost: price(&levels), levels }).collect()
}

/// Every way to put `left` more skills of `pool` on a card, each at every level.
fn deal(pool: &[u8], left: usize, max_level: u8, card: &mut Vec<u8>, out: &mut Vec<Vec<u8>>) {
    if left == 0 {
        return out.push(card.clone());
    }
    for (i, s) in pool.iter().enumerate() {
        for level in 1..=max_level {
            card[usize::from(*s)] = level;
            deal(&pool[i + 1..], left - 1, max_level, card, out);
        }
        card[usize::from(*s)] = 0;
    }
}

/// What a layout gives (levels per skill over all cards) and its cost.
type Total = (Vec<u8>, [usize; 4]);

fn plus(so_far: &Total, card: &Whole) -> Total {
    let levels = so_far.0.iter().zip(&card.levels).map(|(a, b)| a + b).collect();
    (levels, std::array::from_fn(|i| so_far.1[i] + card.cost[i]))
}

/// Keeps the least cost of what gives the same.
fn note(found: &mut HashMap<Vec<u8>, [usize; 4]>, (levels, cost): Total) {
    let least = found.entry(levels).or_insert(cost);
    *least = cost.min(*least);
}

/// One layout after the other, nothing merged on the way.
fn walk_all(kinds: &[Vec<Whole>], so_far: Total, found: &mut HashMap<Vec<u8>, [usize; 4]>) {
    match kinds.split_first() {
        None => note(found, so_far),
        Some((first, rest)) => first.iter().for_each(|card| walk_all(rest, plus(&so_far, card), found)),
    }
}

/// Everything the layouts can give, each with its least cost.
fn every_layout(req: &Request, literally: bool) -> HashMap<Vec<u8>, [usize; 4]> {
    let kinds: Vec<Vec<Whole>> = (0..req.kinds.len()).map(|k| whole_cards(req, k)).collect();
    let nothing = (vec![0; req.targets.len()], [0; 4]);
    let mut found = HashMap::new();
    if literally {
        walk_all(&kinds, nothing, &mut found);
        return found;
    }
    // card by card; layouts that give the same so far go on as one, the cheapest
    note(&mut found, nothing);
    for cards in &kinds {
        let mut next = HashMap::new();
        for so_far in found {
            cards.iter().for_each(|card| note(&mut next, plus(&so_far, card)));
        }
        found = next;
    }
    found
}

/// Compares everything the planner says with the walk over every layout.
fn compare(req: &Request, literally: bool, seen: &mut BTreeMap<String, usize>) {
    let all = every_layout(req, literally);
    let got = plan(req).unwrap();
    let mut count = |what: &str, n: usize| *seen.entry(what.to_string()).or_default() += n;

    // what is reachable: other skills on target (or without one), this skill anywhere
    let mut reachable = vec![0u32; req.targets.len()];
    let mut least: Option<[usize; 4]> = None;
    for (levels, cost) in &all {
        let off: Vec<usize> = (0..levels.len()).filter(|s| req.targets[*s] > 0 && levels[*s] != req.targets[*s]).collect();
        match off.as_slice() {
            [] => {
                least = Some(least.map_or(*cost, |l| l.min(*cost)));
                levels.iter().zip(&mut reachable).for_each(|(l, m)| *m |= 1 | 1 << l);
            }
            [s] => reachable[*s] |= 1 | 1 << levels[*s],
            _ => {}
        }
    }
    let shown = (1u32 << req.rules.max_target) * 2 - 1;
    let reachable: Vec<u32> = reachable.iter().map(|m| m & shown).collect();
    assert_eq!(got.reachable, reachable, "{req:?}");
    assert_eq!(got.feasible, least.is_some(), "{req:?}");
    assert_eq!(cost_of(&got).map(|c| c.map(usize::from)), least, "{req:?}");
    assert_eq!(feasible(req), Ok(got.feasible));
    count("sets", reachable.len());
    let gap = |m: &u32| m.count_ones() + m.trailing_zeros() + m.leading_zeros() != 32;
    count("sets with gaps", reachable.iter().filter(|m| **m != 0 && gap(m)).count());
    count(if got.feasible { "feasible" } else { "not feasible" }, 1);
    got.states.iter().for_each(|s| count(&format!("{s:?}"), 1));
    if let Some(layout) = &got.layout {
        check_layout(req, layout);
        layout.cards.iter().for_each(|c| count(&format!("card {:?}", c.action), 1));
    }
}

/// The plan itself: real cards that meet the targets, at the cost it names, described truly.
fn check_layout(req: &Request, layout: &Layout) {
    let mut sums = vec![0u16; req.targets.len()];
    let mut cost = [0usize; 4];
    assert_eq!(layout.cards.len(), req.kinds.len());
    for (k, card) in layout.cards.iter().enumerate() {
        let new = planned(card);
        let old: Vec<SkillLevel> = req.kinds[k].worn.as_ref().map_or(vec![], |w| w.skills.clone());
        assert_eq!(card.rows.iter().filter_map(|r| r.old).collect::<Vec<_>>(), old, "{req:?}");
        let filler = |r: &Row| r.new.is_some_and(|n| req.targets[usize::from(n.0)] == 0);
        assert!(card.rows.iter().all(|r| r.filler == filler(r)));
        let mut levels = vec![0u8; sums.len()];
        for (s, l) in &new {
            sums[usize::from(*s)] += u16::from(*l);
            levels[usize::from(*s)] = *l;
        }
        // it is one of the cards the rules allow, at its price
        let whole = price_of(req, k, &levels).unwrap_or_else(|| panic!("no such card {k}: {card:?} {req:?}"));
        (0..4).for_each(|i| cost[i] += whole[i]);
        let same = |a: &[SkillLevel], b: &[SkillLevel]| a.iter().all(|x| b.iter().any(|y| x.0 == y.0));
        let action = match (req.state(k), &req.kinds[k].worn) {
            (State::Kept, _) => Action::Kept,
            (_, None) => Action::Add,
            (State::Fresh, _) => Action::NewCard,
            _ if !same(&new, &old) => Action::ChangeSkills,
            _ if new.iter().all(|n| old.contains(n)) => Action::Unchanged,
            _ if old.iter().all(|o| levels[usize::from(o.0)] >= o.1) => Action::Enchant,
            _ => Action::Redistribute,
        };
        assert_eq!(card.action, action, "{req:?}");
        assert_eq!(usize::from(card.enchants_to_do), whole[2]);
        let sum = |x: &[SkillLevel]| x.iter().map(|x| u16::from(x.1)).sum::<u16>();
        assert_eq!((card.levels_now, card.levels_planned), (sum(&old), sum(&new)));
    }
    for (s, t) in req.targets.iter().enumerate().filter(|(_, t)| **t > 0) {
        assert_eq!(sums[s], u16::from(*t), "skill {s} {req:?}");
    }
    assert_eq!(cost, parts(&layout.cost).map(usize::from));
}

/// The price of one card, if kind `k` can end with it.
fn price_of(req: &Request, k: usize, levels: &[u8]) -> Option<[usize; 4]> {
    // of the pool only its own skills and the worn ones matter: quick with 22 skills too
    let mut only = req.clone();
    let worn = |s: u8| req.kinds[k].worn.iter().any(|w| w.skills.iter().any(|x| x.0 == s));
    only.kinds[k].pool.retain(|s| levels[usize::from(*s)] > 0 || worn(*s));
    whole_cards(&only, k).iter().find(|w| w.levels == levels).map(|w| w.cost)
}

// ---- the tests

#[test]
fn small_shapes_match_a_walk_over_every_layout() {
    let mut dice = Dice(20_261_228);
    let mut seen = BTreeMap::new();
    let mut walked = 0;
    while walked < 3000 {
        let req = dice.small();
        let layouts: usize = (0..req.kinds.len()).map(|k| whole_cards(&req, k).len()).product();
        if layouts <= 4000 {
            compare(&req, true, &mut seen);
            walked += 1;
        }
    }
    println!("{seen:?}");
    // the cases are worth something: all sorts came up
    for what in [
        "feasible", "not feasible", "sets with gaps", "Kept", "Stay", "Fresh", "card Kept", "card Unchanged",
        "card Enchant", "card Redistribute", "card ChangeSkills", "card NewCard", "card Add",
    ] {
        assert!(seen.get(what).is_some_and(|n| *n >= 50), "{what}: {seen:?}");
    }
}

#[test]
fn wider_shapes_match_every_layout_added_card_by_card() {
    let mut dice = Dice(7);
    let mut seen = BTreeMap::new();
    let mut done = 0;
    while done < 400 {
        let req = dice.small();
        let layouts: usize = (0..req.kinds.len()).map(|k| whole_cards(&req, k).len()).product();
        if (4000..150_000).contains(&layouts) {
            compare(&req, false, &mut seen);
            done += 1;
        }
    }
    println!("{seen:?}");
}

#[test]
fn crowded_pools_match_every_layout_added_card_by_card() {
    let mut dice = Dice(99);
    let mut seen = BTreeMap::new();
    let mut done = 0;
    while done < 60 {
        let req = dice.crowded();
        // with all three open there would be too many totals to go through
        let cards: usize = (0..3).map(|k| whole_cards(&req, k).len()).product();
        if cards <= 60_000 {
            compare(&req, false, &mut seen);
            done += 1;
        }
    }
    println!("{seen:?}");
}

#[derive(Deserialize)]
struct Vectors {
    vectors: Vec<Vector>,
}

#[derive(Deserialize)]
struct Vector {
    name: String,
    request: Request,
    expect: Expect,
}

#[derive(Deserialize)]
struct Expect {
    feasible: bool,
    reachable: Vec<u32>,
    kept_break: Vec<u8>,
    cost: Option<[u16; 4]>,
    cards: Option<Vec<Vec<SkillLevel>>>,
    actions: Option<Vec<Action>>,
    enchants_to_do: Option<Vec<u16>>,
}

#[test]
fn vectors_made_outside_this_crate() {
    let file: Vectors = serde_json::from_str(include_str!("../testdata/vectors.json")).unwrap();
    assert!(file.vectors.len() > 200);
    for v in &file.vectors {
        let a = plan(&v.request).unwrap_or_else(|e| panic!("{}: {e}", v.name));
        assert_eq!(a.feasible, v.expect.feasible, "{}", v.name);
        assert_eq!(a.reachable, v.expect.reachable, "{}", v.name);
        assert_eq!(a.kept_break, v.expect.kept_break, "{}", v.name);
        assert_eq!(cost_of(&a), v.expect.cost, "{}", v.name);
        let Some(layout) = &a.layout else { continue };
        check_layout(&v.request, layout);
        let of = |c: &CardPlan| if c.action == Action::Kept { vec![] } else { planned(c) };
        assert_eq!(Some(layout.cards.iter().map(of).collect()), v.expect.cards, "{}", v.name);
        assert_eq!(Some(layout.cards.iter().map(|c| c.action).collect()), v.expect.actions, "{}", v.name);
        let to_do = |c: &CardPlan| c.enchants_to_do;
        assert_eq!(Some(layout.cards.iter().map(to_do).collect()), v.expect.enchants_to_do, "{}", v.name);
    }
}

#[test]
fn without_targets_every_skill_can_reach_12() {
    let a = plan(&today()).unwrap();
    assert!(a.feasible);
    assert_eq!(a.reachable, vec![0b1_1111_1111_1111; 22]);
    assert_eq!((a.levels_asked, a.levels_fit), (0, 54));
}

/// Seen on a known calculator, but for the last fact: it shows 9 for other Compass skills.
/// The six cards that give 10 exist (Chalice and Scales 4 3 1 1, Parchment 4 1 1 1,
/// Compass 4 3 1 1), and nothing in the published rules forbids them.
#[test]
fn a_parchment_skill_at_12_and_a_compass_skill_at_5() {
    let mut req = today();
    wish(&mut req, &[(0, 12), (6, 5)]);
    let a = plan(&req).unwrap();
    let top = tops(&a);
    assert_eq!(top[0], 12);
    assert_eq!(top[1..6], [9; 5], "other Parchment skills");
    assert_eq!(top[6], 10, "the Compass skill itself");
    assert_eq!(top[7..12], [10; 5], "other Compass skills");
    assert_eq!(top[12..], [10; 10], "passives");
    req.targets[7] = 10;
    check_layout(&req, &plan(&req).unwrap().layout.unwrap());
}

#[test]
fn all_22_skills_work_at_2_but_not_at_1() {
    let mut req = today();
    req.targets = vec![1; 22];
    let a = plan(&req).unwrap();
    // 24 places, 22 levels, and no skill left to fill with
    assert!(!a.feasible && a.layout.is_none());
    // one skill dropped, or at 3 and on three cards, mends it: a set with a gap
    assert_eq!(a.reachable[0], 0b1_1111_1111_1001);
    req.targets = vec![2; 22];
    let a = plan(&req).unwrap();
    assert!(a.feasible);
    check_layout(&req, &a.layout.unwrap());
}

#[test]
fn a_kept_card_can_break_a_target() {
    let mut req = today();
    wear(&mut req, 0, &[(0, 4), (1, 3), (6, 1), (12, 1)]);
    req.kinds[0].keep = true;
    wish(&mut req, &[(0, 2)]);
    let a = plan(&req).unwrap();
    assert!(!a.feasible);
    assert_eq!(a.kept_break, [0]);
    assert_eq!(a.kept_levels[..2], [4, 3]);
    // no wish, or what the kept card gives and up to two more cards
    assert_eq!(a.reachable[0], 0b1_1111_1111_0001);
    assert!(a.reachable[1..].iter().all(|m| *m == 0), "no other skill can mend it");
    req.targets[1] = 1;
    let a = plan(&req).unwrap();
    assert_eq!(a.kept_break, [0, 1]);
    assert!(a.reachable.iter().all(|m| *m == 0), "no single skill can mend two");
}

#[test]
fn a_target_no_open_card_can_carry_is_named() {
    let mut req = today();
    for k in [0, 1, 5] {
        req.kinds[k].keep = true;
    }
    wear(&mut req, 1, &[(0, 2), (1, 1), (2, 1), (3, 1)]);
    wish(&mut req, &[(0, 3)]);
    let a = plan(&req).unwrap();
    assert!(!a.feasible);
    assert_eq!((a.no_card.as_slice(), a.kept_break.as_slice()), (&[0][..], &[][..]));
    assert_eq!(a.reachable[0], 0b101);
    assert!(a.reachable[1..].iter().all(|m| *m == 0));
    // skill 0's 2 on the kept card, and 9 on each of the three open ones
    assert_eq!(a.levels_fit, 2 + 27);
}

#[test]
fn more_levels_than_fit_never_work() {
    let mut dice = Dice(5);
    let mut req = dice.dressed();
    // every place and every enchant used: 54 levels
    for k in 0..6 {
        let skills = dice.card(&req.kinds[k].pool.clone(), 4, 4, 5);
        for (s, l) in skills {
            req.targets[usize::from(s)] += l;
        }
    }
    let a = plan(&req).unwrap();
    assert_eq!((a.levels_asked, a.levels_fit, a.feasible), (54, 54, true));
    let s = req.targets.iter().position(|t| (1..12).contains(t)).unwrap();
    req.targets[s] += 1;
    let a = plan(&req).unwrap();
    assert_eq!((a.levels_asked, a.levels_fit, a.feasible), (55, 54, false));
}

#[test]
fn a_pool_with_too_few_fillers_fails() {
    // three of the Bell's five skills are used up on kept cards, so the Bell can't be filled
    let mut req = today();
    for k in [0, 5] {
        wear(&mut req, k, &[(12, 1), (13, 1), (14, 1), (0, 1)]);
        req.kinds[k].keep = true;
    }
    wish(&mut req, &[(12, 2), (13, 2)]);
    assert!(!plan(&req).unwrap().feasible);
    req.targets[13] = 0;
    assert!(plan(&req).unwrap().feasible);
}

#[test]
fn a_kept_place_with_nothing_worn_stays_empty() {
    let mut req = today();
    req.kinds[0].keep = true;
    let a = plan(&req).unwrap();
    assert_eq!(tops(&a), [8; 22]);
    let card = &a.layout.unwrap().cards[0];
    assert_eq!((card.action, card.rows.len(), card.levels_planned), (Action::Kept, 0, 0));
}

/// One card worn, every other place kept empty.
fn one_card(skills: &[SkillLevel]) -> Request {
    let mut req = today();
    for k in [0, 2, 3, 4, 5] {
        req.kinds[k].keep = true;
    }
    wear(&mut req, 1, skills);
    req
}

#[test]
fn a_card_that_stays_never_loses_levels() {
    let mut req = one_card(&[(0, 4), (1, 3), (2, 1), (3, 1)]);
    wish(&mut req, &[(0, 1)]);
    let layout = plan(&req).unwrap().layout.unwrap();
    let card = &layout.cards[1];
    assert_eq!((card.action, card.levels_now, card.levels_planned, card.enchants_to_do), (Action::Redistribute, 9, 9, 0));
    // with four targets no filler is left to take the rest
    wish(&mut req, &[(1, 1), (2, 1), (3, 1)]);
    let a = plan(&req).unwrap();
    assert!(!a.feasible);
    // as a new card it works
    req.kinds[1].new_card = true;
    let a = plan(&req).unwrap();
    assert_eq!((a.states[1], a.layout.unwrap().cards[1].action), (State::Fresh, Action::NewCard));
}

/// A new card's levels are all enchants to be done: none is spent on a skill nobody asked for
/// because the card it replaces had it.
#[test]
fn new_cards_are_enchanted_only_for_the_targets() {
    let mut dice = Dice(29);
    let mut req = dice.dressed();
    for k in 0..6 {
        let skills = dice.card(&req.kinds[k].pool.clone(), 4, 4, 4);
        req.kinds[k].worn = Some(Worn { skills, unique: false });
    }
    wish(&mut req, &[(4, 4)]);
    let layout = plan(&req).unwrap().layout.unwrap();
    assert!(layout.cards.iter().all(|c| c.action == Action::NewCard));
    // 2, 1 and 1 on the three cards that can carry it
    assert_eq!((layout.cost.skill_changes, layout.cost.level_changes, layout.cost.enchants), (0, 0, 1));
}

/// What a new card replaces changes neither the cards planned nor their price, so no card that
/// stays is worked on to spare one that goes.
#[test]
fn a_new_card_is_planned_as_in_an_empty_place() {
    let mut dice = Dice(31);
    let mut worked = 0;
    for _ in 0..40 {
        let mut req = dice.dressed();
        for k in [dice.below(6), dice.below(6)] {
            req.kinds[k].new_card = true;
        }
        for _ in 0..3 {
            let s = dice.below(22);
            req.targets[s] = dice.from(3, 8) as u8;
        }
        let mut empty = req.clone();
        empty.kinds.iter_mut().filter(|k| k.new_card).for_each(|k| k.worn = None);
        let (a, b) = (plan(&req).unwrap(), plan(&empty).unwrap());
        assert_eq!((a.feasible, &a.reachable, cost_of(&a)), (b.feasible, &b.reachable, cost_of(&b)), "{req:?}");
        if let (Some(a), Some(b)) = (a.layout, b.layout) {
            assert!(a.cards.iter().zip(&b.cards).all(|(a, b)| planned(a) == planned(b)), "{req:?}");
            worked += 1;
        }
    }
    assert!(worked >= 20, "{worked} of 40 feasible");
}

#[test]
fn what_the_worn_card_is_decides_its_state() {
    let whole = [(0, 4), (1, 3), (2, 1), (3, 1)];
    let mut req = one_card(&whole);
    assert_eq!((req.state(1), req.state(0)), (State::Stay, State::Kept));
    req.kinds[1].worn.as_mut().unwrap().unique = false;
    assert_eq!(req.state(1), State::Fresh, "another grade, even with four skills");
    for (card, why) in [
        (&whole[..3], "three skills"),
        (&[(0, 1), (1, 1), (2, 1), (6, 1)][..], "a skill of another pool"),
        (&[(0, 4), (1, 4), (2, 1), (3, 1)][..], "more levels than the cap"),
        (&[(0, 5), (1, 1), (2, 1), (3, 1)][..], "a level above the largest"),
    ] {
        assert_eq!(one_card(card).state(1), State::Fresh, "{why}");
    }
    req = one_card(&whole);
    req.kinds[1].new_card = true;
    assert_eq!(req.state(1), State::Fresh, "the player asked");
    req.kinds[1].keep = true;
    assert_eq!(req.state(1), State::Kept, "keep wins");
}

#[test]
fn the_worn_totals_as_targets_change_nothing() {
    let mut dice = Dice(11);
    for _ in 0..20 {
        let mut req = dice.dressed();
        for (s, l) in req.kinds.iter().flat_map(|k| k.worn.as_ref().unwrap().skills.clone()) {
            req.targets[usize::from(s)] += l;
        }
        let layout = plan(&req).unwrap().layout.unwrap();
        assert_eq!(layout.cost, Cost::default());
        assert!(layout.cards.iter().all(|c| c.action == Action::Unchanged));
    }
}

#[test]
fn bad_requests_are_refused() {
    let is = |change: &dyn Fn(&mut Request), bad: BadInput| {
        let mut req = today();
        change(&mut req);
        assert_eq!(plan(&req), Err(bad));
        assert_eq!(feasible(&req), Err(bad));
    };
    is(&|r| r.targets.truncate(21), BadInput::Lengths);
    is(&|r| r.targets[3] = 13, BadInput::Target(3));
    is(&|r| r.kinds[2].pool.push(22), BadInput::Skill(22));
    is(&|r| r.priority.push(40), BadInput::Skill(40));
    is(&|r| wear(r, 4, &[(17, 1), (30, 1)]), BadInput::Skill(30));
    is(&|r| wear(r, 4, &[(17, 1), (17, 2)]), BadInput::Worn(4));
    is(&|r| wear(r, 4, &[(17, 0)]), BadInput::Worn(4));
    is(&|r| r.rules.slots = 0, BadInput::Rules);
    is(&|r| r.rules.max_target = 32, BadInput::Rules);
    // six kinds that all share skills never fall apart: 30^6 states
    is(&|r| r.kinds.iter_mut().for_each(|k| k.pool = (0..22).collect()), BadInput::TooWide);
    is(&|r| (0..7).for_each(|_| r.kinds.push(r.kinds[1].clone())), BadInput::TooWide);
}

#[test]
fn nothing_to_plan_is_no_trouble() {
    let mut req = today();
    req.kinds.clear();
    let a = plan(&req).unwrap();
    assert!(a.feasible && a.reachable == [1; 22]);
    req.targets.clear();
    req.n_skills = 0;
    assert!(plan(&req).unwrap().feasible);
}

/// Requests that take long: cards worn, some of them kept (which splits the kinds in other
/// ways: with both wide ones and one more left, a bad split once took 40 times as long),
/// and targets on most skills.
fn heavy(dice: &mut Dice) -> Request {
    let mut req = dice.dressed();
    if dice.percent(20) {
        dice.wear_any(&mut req);
    } else if dice.percent(60) {
        req.kinds.iter_mut().for_each(|k| k.keep = dice.percent(35));
    }
    if dice.percent(50) {
        dice.want_any(&mut req, 80);
    } else {
        for _ in 0..dice.from(6, 16) {
            let s = dice.below(22);
            req.targets[s] = dice.from(1, 7) as u8;
        }
    }
    req
}

/// A loose bound for a slow machine and a build without optimising: a click must not turn
/// into a wait.
#[test]
fn heavy_requests_stay_quick() {
    let mut dice = Dice(3);
    let heavy: Vec<Request> = (0..60).map(|_| heavy(&mut dice)).collect();
    let start = Instant::now();
    let worked = heavy.iter().filter(|r| plan(r).unwrap().feasible).count();
    assert!(worked >= 20, "{worked} of 60 feasible");
    let each = start.elapsed() / 60;
    assert!(each < Duration::from_secs(1), "{each:?} a click");
}

/// A third wide kind isn't in the game yet; it must not catch the planner out.
#[test]
fn a_third_wide_kind_is_still_solved() {
    let mut req = today();
    req.kinds[1..4].iter_mut().for_each(|k| k.keep = true);
    req.kinds[4].pool = (0..22).collect();
    wish(&mut req, &[(0, 12), (6, 5), (13, 4)]);
    let start = Instant::now();
    let a = plan(&req).unwrap();
    assert!(start.elapsed() < Duration::from_secs(5), "{:?}", start.elapsed());
    check_layout(&req, &a.layout.unwrap());
}

/// Real timings, for a person: `cargo test -p arcana-plan --release -- --ignored --nocapture`.
/// Climbs from many starts towards the slowest click it can find.
#[test]
#[ignore = "only prints timings"]
fn timings() {
    let took = |req: &Request| {
        let once = || {
            let start = Instant::now();
            std::hint::black_box(plan(std::hint::black_box(req)).unwrap());
            start.elapsed()
        };
        (0..3).map(|_| once()).min().unwrap()
    };
    let mut dice = Dice(1);
    let mut all = Vec::new();
    for _ in 0..300 {
        let mut req = heavy(&mut dice);
        let mut slowest = took(&req);
        for _ in 0..25 {
            let mut next = req.clone();
            for _ in 0..dice.from(1, 3) {
                next.targets[dice.below(22)] = dice.from(0, 8) as u8;
            }
            let t = took(&next);
            all.push((t, plan(&next).unwrap().feasible));
            if t > slowest {
                (slowest, req) = (t, next);
            }
        }
    }
    all.sort_unstable();
    let feasible = all.iter().filter(|x| x.1).count();
    let (median, slowest) = (all[all.len() / 2].0, all[all.len() - 1].0);
    println!("{} clicks, {feasible} feasible: median {median:?}, slowest {slowest:?}", all.len());
}
