//! Skill intervals: how often each button was pressed and the gaps between presses, and for
//! your own buttons how long each sat cooling or ready, and how long you pressed nothing.
//!
//! A press is a player's cast (`0x3802`) of a class skill, by its last digit:
//! - 0: a press (most buttons).
//! - 1: a press when the cast started a cooldown or used a charge. Some buttons only ever
//!   go off this way, with no cast ending in 0: a Gladiator's Mocking Blade (11290011, about
//!   19 s), a Templar's Poach (12130131), an Assassin's Shadow Fall (13220031) and a
//!   Chanter's Wave Blow (18080001, 18080241), all seen in other players' casts. With no
//!   cooldown it's a passive's tick (18730001, 18190041).
//! - 2 to 6 with a cooldown: a summoned object's ticks (a Sorcerer's Cold Storm 15200012
//!   every 0.25 s, its first cast 15200011), which aren't a fight's players anyway, though
//!   one shown as a player keeps only its first cast; or a charge level (below).
//! - 7 or 8, or a digit above 5 where the specialties go: a triggered extra hit (18290007,
//!   13350008, Wave Blow's 18080038), never a press.
//!
//! A summon's attack (19330003) and a Theostone aren't presses either. A charged skill goes
//! off as its ID plus the level reached, so a cast with another last digit is a press when
//! its caster was charging that skill (`0x381c`), or when your own charge end (`0x381e`)
//! named it. Your own presses were checked on a Chanter's, a Brawler's and an Assassin's
//! dummy fights (2026-12-18): every first hit of a button had its press in the 3 s before
//! it (2,956 of 2,956), and in a raid 8,466 of 8,481 of the other players' did. That check
//! can't see a button whose presses are all dropped (its hits have no press to miss), so
//! the ending-in-1 buttons were found by casts instead: over 62 recorded game flows, 516
//! other players' presses of them were missed before (4 of them an object's first cast,
//! where the meter showed the object as a player), none of yours, and none of those now
//! kept comes within 1.5 s of another press of its button (no part counted twice).
//! Gladiators, Templars, Rangers, Sorcerers, Clerics and Elementalists were seen only as
//! other players. Buff skills, which hit nothing, show up only here. Basic attacks (a
//! class's `xx00xxxx` IDs) are pressed too, but they're no button to time: they count as
//! activity, for the idle time, and so does starting to charge a skill.
//!
//! Cooling is replayed from your messages as [`crate::cooldowns::Cooldowns`] follows them:
//! a cast's cooldown, a stopped cast's or charge's, and the game's changes (`0x3847`),
//! which only come for you. The game's cooldown is what counts, not the skill data's: its
//! changes cut a 22 s Spinning Strike to a press every 7 to 11 s. Over 44 fights (3,297 of
//! your presses) no button was pressed while the replay said it was cooling. A skill with
//! charges is cooling only while it has none left: its cast says how many are left and how
//! long until they're all back (an Assassin's Heart Gore: (4, 4.6 s) … (0, 2.35 s), then
//! all five back 2.4 s later).
//!
//! A button pressed before the fight (a buff before the pull) and still cooling as it
//! starts keeps that press, outside the fight's presses and gaps, for the cooldown the game
//! gave it: 33 of 166 recorded fights of yours had one, 1.4 s to 95 s before the first hit.
//!
//! Others' cooldowns can't be replayed (the game doesn't send their changes), so their
//! rows have presses and gaps only.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::cast::{parse_charge_start, parse_stop_cooldown, Cast, OPCODE_CAST_STOP, OPCODE_CHARGE_START, OPCODE_CHARGE_STOP, OPCODE_OWN_CHARGE_END};
use crate::cooldowns::{base, OPCODE_COOLDOWN};
use crate::protocol::read_varint;

/// A gap between your presses (basic attacks too) this long or longer is idle time. A
/// choice, not something the game defines: on the dummy, half the gaps were under 0.4 s and
/// nine in ten under 0.65 s.
pub const IDLE_GAP_MS: u32 = 1500;

/// A press this long before a window's start counts in it: the fight starts at its first
/// hit, which lands just after the cast that made it.
pub const LEAD_MS: u32 = 1000;

/// Casts and cooldowns are kept this long (as the buff tracker keeps effects).
const KEEP_US: u64 = 30 * 60 * 1_000_000;
/// And no more than this many casts (a crowded town).
const KEEP_CASTS: usize = 200_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CastKind {
    /// A skill's button.
    Button,
    /// A basic attack: activity, not a button.
    Basic,
    /// A charged skill starting to charge: activity until it goes off.
    Charge,
}

fn is_button(k: &CastKind) -> bool {
    *k == CastKind::Button
}

fn is_zero(v: &u32) -> bool {
    *v == 0
}

/// What a player's cast of `skill` is: a press of a button, a basic attack, or nothing to
/// count (see the module docs). `charged`: its caster was charging it. `cooldown`: the cast
/// started a cooldown or used a charge.
pub fn press_kind(skill: u32, charged: bool, cooldown: bool) -> Option<CastKind> {
    crate::classes::class_code_of_skill(skill)?;
    if skill % 1_000_000 < 10_000 {
        return Some(CastKind::Basic);
    }
    let tail = skill % 10_000;
    if matches!(tail % 10, 7 | 8) || [tail / 1000, tail / 100 % 10, tail / 10 % 10].iter().any(|d| *d > 5) {
        return None;
    }
    (tail.is_multiple_of(10) || charged || (tail % 10 == 1 && cooldown)).then_some(CastKind::Button)
}

/// One press (or bit of activity) in a fight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CastMark {
    /// Milliseconds from the fight's first counted hit (before it: below 0).
    pub t: i32,
    pub player: u64,
    pub skill: u32,
    /// Yours only: the cooldown the cast started (0: none, or charges left).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub cooldown_ms: u32,
    /// Yours only, for skills with charges: how many were left, and how long until they're
    /// all back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub charges: Option<(u8, u32)>,
    #[serde(default = "button", skip_serializing_if = "is_button")]
    pub kind: CastKind,
}

fn button() -> CastKind {
    CastKind::Button
}

/// A time one of your buttons was cooling (for one with charges: had none left), in ms
/// from the fight's first counted hit, clipped to the fight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoolSpan {
    /// The button (see [`crate::cooldowns::base`]).
    pub button: u32,
    pub start: u32,
    pub end: u32,
}

/// A fight's presses, as a saved fight keeps them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Presses {
    /// Set by meters that keep presses: a fight saved before then has none to show.
    #[serde(default)]
    pub kept: bool,
    /// Every shown player's presses; yours with your basic attacks and charges too, and,
    /// for each of your buttons still cooling as the fight starts, the press before it that
    /// started that.
    #[serde(default)]
    pub casts: Vec<CastMark>,
    /// Your buttons' cooling.
    #[serde(default)]
    pub cooling: Vec<CoolSpan>,
    /// Your skills (base IDs) as the game last listed them, for the ones never pressed.
    #[serde(default)]
    pub known: Vec<u32>,
}

#[derive(Debug, Clone, Copy)]
struct Logged {
    at_us: u64,
    player: u64,
    skill: u32,
    cooldown_ms: u32,
    charges: Option<(u8, u32)>,
    kind: CastKind,
}

/// A button cooling now (or, with charges left, recharging).
#[derive(Debug, Clone, Copy)]
struct Open {
    start_us: u64,
    ends_us: u64,
    /// Not just recharging: no charges left, or none to have.
    cooling: bool,
}

/// Your buttons' cooling over time, replayed from your messages.
#[derive(Debug, Default)]
struct Replay {
    open: HashMap<u32, Open>,
    /// (button, start, end), oldest first.
    closed: VecDeque<(u32, u64, u64)>,
}

impl Replay {
    /// Closes a button's cooldown that ran out by `now_us`.
    fn settle(&mut self, button: u32, now_us: u64) {
        if let Some(o) = self.open.get(&button).copied().filter(|o| o.ends_us <= now_us) {
            self.open.remove(&button);
            if o.cooling {
                self.closed.push_back((button, o.start_us, o.ends_us));
            }
        }
    }

    fn set(&mut self, button: u32, now_us: u64, ends_us: u64, cooling: bool) {
        self.settle(button, now_us);
        match self.open.get_mut(&button) {
            Some(o) => {
                if o.cooling && !cooling {
                    self.closed.push_back((button, o.start_us, now_us));
                }
                if !o.cooling && cooling {
                    o.start_us = now_us;
                }
                o.ends_us = ends_us;
                o.cooling = cooling;
            }
            None => {
                self.open.insert(button, Open { start_us: now_us, ends_us, cooling });
            }
        }
    }

    fn ready(&mut self, button: u32, now_us: u64) {
        self.settle(button, now_us);
        if let Some(o) = self.open.remove(&button) {
            if o.cooling {
                self.closed.push_back((button, o.start_us, now_us));
            }
        }
    }

    /// One of your casts, by the rules [`crate::cooldowns::Cooldowns::feed`] follows.
    fn cast(&mut self, now_us: u64, c: &Cast) {
        let (ms, charges) = match c.charges {
            Some((left, recharge)) if left > 0 => (recharge, Some(left)),
            Some((_, recharge)) => (c.cooldown_ms.max(recharge), Some(0)),
            None => (c.cooldown_ms, None),
        };
        let button = base(c.skill);
        if ms == 0 {
            // A skill's later parts come as casts with no cooldown: they leave it alone.
            if charges.is_some() {
                self.ready(button, now_us);
            }
            return;
        }
        self.set(button, now_us, now_us + u64::from(ms) * 1000, charges.is_none_or(|left| left == 0));
    }

    fn change(&mut self, now_us: u64, skill: u32, ms: u32) {
        let button = base(skill);
        if ms == 0 {
            self.ready(button, now_us);
            return;
        }
        self.settle(button, now_us);
        let cooling = self.open.get(&button).is_none_or(|o| o.cooling);
        self.set(button, now_us, now_us + u64::from(ms) * 1000, cooling);
    }

    fn prune(&mut self, now_us: u64) {
        let cutoff = now_us.saturating_sub(KEEP_US);
        while self.closed.front().is_some_and(|(_, _, end)| *end < cutoff) {
            self.closed.pop_front();
        }
    }

    /// (button, start, end) of the cooling that overlaps `from_us..to_us`, ends clipped to it.
    fn spans(&self, from_us: u64, to_us: u64) -> Vec<(u32, u64, u64)> {
        let open = self.open.iter().filter(|(_, o)| o.cooling).map(|(b, o)| (*b, o.start_us, o.ends_us));
        let mut out: Vec<(u32, u64, u64)> = self
            .closed
            .iter()
            .copied()
            .chain(open)
            .filter(|(_, start, end)| *start < to_us && *end > from_us)
            .map(|(b, start, end)| (b, start.max(from_us), end.min(to_us)))
            .filter(|(_, start, end)| end > start)
            .collect();
        out.sort_unstable_by_key(|(b, start, _)| (*start, *b));
        out
    }
}

/// Everyone's presses and your cooling, as they come; a fight takes its own out
/// ([`CastLog::presses`]).
#[derive(Debug, Default)]
pub struct CastLog {
    casts: VecDeque<Logged>,
    cooling: Replay,
    /// The IDs your charged skills went off as (`0x381e`).
    charge_ids: HashSet<u32>,
}

impl CastLog {
    /// Feeds one game message other than a cast (casts come through [`CastLog::cast`]).
    pub fn feed(&mut self, ts_us: u64, opcode: u16, payload: &[u8], me: Option<u64>) {
        match opcode {
            // A cast you stopped, or a charge you let go, can start the skill's cooldown.
            OPCODE_CAST_STOP | OPCODE_CHARGE_STOP => {
                let Some((caster, skill, ms)) = parse_stop_cooldown(payload) else { return };
                if me == Some(caster) && ms > 0 && crate::classes::class_code_of_skill(skill).is_some() {
                    self.cooling.set(base(skill), ts_us, ts_us + u64::from(ms) * 1000, true);
                }
            }
            OPCODE_COOLDOWN => {
                let mut i = 0;
                let Some(n) = read_varint(payload, &mut i) else { return };
                for _ in 0..n.min(64) {
                    let Some(skill) = payload.get(i..i + 4).and_then(|b| b.try_into().ok()).map(u32::from_le_bytes) else {
                        return;
                    };
                    i += 4;
                    let Some(ms) = read_varint(payload, &mut i).and_then(|v| u32::try_from(v).ok()) else { return };
                    if crate::classes::class_code_of_skill(skill).is_some() {
                        self.cooling.change(ts_us, skill, ms);
                    }
                }
            }
            // u8, u16, u32 skill, u32 level, u32 the skill it casts.
            OPCODE_OWN_CHARGE_END => {
                if let Some(id) = payload.get(11..15).and_then(|b| b.try_into().ok()).map(u32::from_le_bytes) {
                    if crate::classes::class_code_of_skill(id).is_some() && self.charge_ids.len() < 4096 {
                        self.charge_ids.insert(id);
                    }
                }
            }
            OPCODE_CHARGE_START => {
                if let Some(c) = parse_charge_start(payload).filter(|c| me == Some(c.caster)) {
                    if crate::classes::class_code_of_skill(c.skill).is_some() {
                        self.log(Logged { at_us: ts_us, player: c.caster, skill: c.skill, cooldown_ms: 0, charges: None, kind: CastKind::Charge });
                    }
                }
            }
            _ => {}
        }
    }

    /// A player's cast; `charging`: they were charging this skill.
    pub fn cast(&mut self, ts_us: u64, c: &Cast, charging: bool, me: Option<u64>) {
        let mine = me == Some(c.caster);
        if mine && crate::classes::class_code_of_skill(c.skill).is_some() {
            self.cooling.cast(ts_us, c);
        }
        let charged = charging || (mine && self.charge_ids.contains(&c.skill));
        let Some(kind) = press_kind(c.skill, charged, c.cooldown_ms > 0 || c.charges.is_some()) else { return };
        // Others' basic attacks aren't kept: only your idle time is worked out.
        if !mine && kind != CastKind::Button {
            return;
        }
        let (cooldown_ms, charges) = if mine { (c.cooldown_ms, c.charges) } else { (0, None) };
        self.log(Logged { at_us: ts_us, player: c.caster, skill: c.skill, cooldown_ms, charges, kind });
    }

    fn log(&mut self, l: Logged) {
        self.casts.push_back(l);
        let cutoff = l.at_us.saturating_sub(KEEP_US);
        while self.casts.front().is_some_and(|f| f.at_us < cutoff) || self.casts.len() > KEEP_CASTS {
            self.casts.pop_front();
        }
        self.cooling.prune(l.at_us);
    }

    /// A fight's presses: from [`LEAD_MS`] before `start_us` (its first hit) to `end_us`,
    /// by the players `keep` lets through, and your last press before that of each button
    /// still cooling at `start_us` (buffs pressed before the pull: their cooldown is the
    /// game's word, and they weren't forgotten); your cooling clipped to the fight. `known`:
    /// your skills.
    pub fn presses(&self, start_us: u64, end_us: u64, me: Option<u64>, keep: impl Fn(u64) -> bool, known: &[u32]) -> Presses {
        let from = start_us.saturating_sub(u64::from(LEAD_MS) * 1000);
        let ms = |us: u64| ((us as i64 - start_us as i64) / 1000).clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32;
        let mark = |l: &Logged| CastMark { t: ms(l.at_us), player: l.player, skill: l.skill, cooldown_ms: l.cooldown_ms, charges: l.charges, kind: l.kind };
        let cooling_at_start: HashSet<u32> = match me {
            Some(_) => self.cooling.spans(start_us, start_us + 1).into_iter().map(|(b, _, _)| b).collect(),
            None => HashSet::new(),
        };
        let mut before: HashMap<u32, &Logged> = HashMap::new();
        for l in self.casts.iter().take_while(|l| l.at_us < from) {
            if me == Some(l.player) && l.kind == CastKind::Button && cooling_at_start.contains(&base(l.skill)) {
                before.insert(base(l.skill), l);
            }
        }
        let mut casts: Vec<CastMark> = before.values().map(|l| mark(l)).collect();
        casts.sort_unstable_by_key(|c| (c.t, c.skill));
        casts.extend(self.casts.iter().filter(|l| l.at_us >= from && l.at_us <= end_us && keep(l.player)).map(mark));
        let cooling = match me {
            Some(_) => self
                .cooling
                .spans(start_us, end_us)
                .into_iter()
                .map(|(button, s, e)| CoolSpan { button, start: ms(s).max(0) as u32, end: ms(e).max(0) as u32 })
                .filter(|s| s.end > s.start)
                .collect(),
            None => Vec::new(),
        };
        Presses { kept: true, casts, cooling, known: known.to_vec() }
    }

    pub fn clear(&mut self) {
        self.casts.clear();
        self.cooling = Replay::default();
        self.charge_ids.clear();
    }
}

/// One button's presses in a window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SkillInterval {
    /// The button (see [`crate::cooldowns::base`]).
    pub button: u32,
    /// The ID it was pressed as most (a Brawler's Rampage form as its normal one), for its
    /// name and icon.
    pub skill: u32,
    pub casts: u32,
    /// Between its presses (none under two presses).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avg_gap_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_gap_ms: Option<u32>,
    /// Yours only: the longest cooldown the game gave it at a press (0: none); for one
    /// never pressed, filled in from the game data by the app.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cooldown_ms: Option<u32>,
    /// A button you never pressed in the window (its cooldown is the game data's).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unpressed: bool,
    /// Yours, a button not pressed in the window but before it, still cooling as it starts:
    /// its cooldown is the one the game gave that press (one with charges gets no count of
    /// them, nor ready time).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pressed_before: bool,
    /// Yours, for a skill with charges: the most it had (left at a press, plus the one
    /// pressed), and the presses that used its last.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub charges: Option<u8>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub out_of_charges: u32,
    /// Yours: time in the window it was cooling (with charges: had none left).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cooling_ms: Option<u32>,
    /// Yours: time in the window it could have been pressed (not for skills with charges,
    /// nor those with no cooldown).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ready_ms: Option<u32>,
}

/// One player's buttons in a window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IntervalReport {
    pub player: u64,
    /// Yours: with cooling, ready and idle time.
    pub own: bool,
    pub window_ms: u32,
    /// Most presses first; then yours pressed before the window only, then those never
    /// pressed.
    pub rows: Vec<SkillInterval>,
    /// Yours: the gaps of [`IDLE_GAP_MS`] or more between any two of your presses (basic
    /// attacks and charging too), their count, and the longest gap.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idle_gaps: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub longest_gap_ms: Option<u32>,
}

/// `player`'s buttons from `from_ms` to `to_ms` (ms from the fight's first hit). For you
/// (`own`), with cooling, ready and idle time, a row for each button pressed before the
/// window and still cooling as it starts, and one for each of your skills in `p.known`
/// never pressed.
pub fn report(p: &Presses, player: u64, own: bool, from_ms: u32, to_ms: u32) -> IntervalReport {
    let window_ms = to_ms.saturating_sub(from_ms);
    let lo = i64::from(from_ms) - i64::from(LEAD_MS);
    let inside = |t: i32| i64::from(t) >= lo && i64::from(t) < i64::from(to_ms);
    let mine: Vec<&CastMark> = p.casts.iter().filter(|c| c.player == player && inside(c.t)).collect();
    let mut by: BTreeMap<u32, Vec<&CastMark>> = BTreeMap::new();
    for c in mine.iter().filter(|c| c.kind == CastKind::Button) {
        by.entry(base(c.skill)).or_default().push(c);
    }
    // A button's cooling in the window.
    let cooling = |button: u32| -> u32 {
        p.cooling
            .iter()
            .filter(|s| s.button == button)
            .map(|s| s.end.min(to_ms).saturating_sub(s.start.max(from_ms)))
            .sum::<u32>()
            .min(window_ms)
    };
    let mut rows: Vec<SkillInterval> = by
        .iter()
        .map(|(button, casts)| {
            let mut ids: BTreeMap<u32, u32> = BTreeMap::new();
            for c in casts {
                *ids.entry(crate::classes::normal_form(c.skill)).or_default() += 1;
            }
            let skill = ids.iter().max_by_key(|(id, n)| (**n, std::cmp::Reverse(**id))).map_or(*button, |(id, _)| *id);
            let mut times: Vec<i32> = casts.iter().map(|c| c.t).collect();
            times.sort_unstable();
            let gaps: Vec<u32> = times.windows(2).map(|w| (w[1] - w[0]).max(0) as u32).collect();
            let avg_gap_ms = (!gaps.is_empty()).then(|| (gaps.iter().map(|g| u64::from(*g)).sum::<u64>() / gaps.len() as u64) as u32);
            let mut row = SkillInterval {
                button: *button,
                skill,
                casts: casts.len() as u32,
                avg_gap_ms,
                max_gap_ms: gaps.iter().max().copied(),
                cooldown_ms: None,
                unpressed: false,
                pressed_before: false,
                charges: None,
                out_of_charges: 0,
                cooling_ms: None,
                ready_ms: None,
            };
            if own {
                let cd = casts.iter().map(|c| c.cooldown_ms.max(c.charges.map_or(0, |(_, r)| r))).max().unwrap_or(0);
                row.cooldown_ms = Some(cd);
                row.charges = casts.iter().filter_map(|c| c.charges).map(|(left, _)| left.saturating_add(1)).max();
                row.out_of_charges = casts.iter().filter(|c| c.charges.is_some_and(|(left, _)| left == 0)).count() as u32;
                let cool = cooling(*button);
                row.cooling_ms = Some(cool);
                row.ready_ms = (cd > 0 && row.charges.is_none()).then(|| window_ms - cool);
            }
            row
        })
        .collect();
    rows.sort_by(|a, b| b.casts.cmp(&a.casts).then(a.button.cmp(&b.button)));
    let (mut idle_ms, mut idle_gaps, mut longest_gap_ms) = (None, None, None);
    if own {
        // Buttons pressed before the window and still cooling as it starts: the last such
        // press of each (the fight keeps the one before its start).
        let cooling_at_start = |button: u32| p.cooling.iter().any(|s| s.button == button && s.start <= from_ms && s.end > from_ms);
        let mut before: BTreeMap<u32, &CastMark> = BTreeMap::new();
        for c in p.casts.iter().filter(|c| c.player == player && c.kind == CastKind::Button && i64::from(c.t) < lo) {
            let button = base(c.skill);
            if !by.contains_key(&button) && cooling_at_start(button) && before.get(&button).is_none_or(|b| b.t <= c.t) {
                before.insert(button, c);
            }
        }
        for (button, c) in &before {
            let cool = cooling(*button);
            let cd = c.cooldown_ms.max(c.charges.map_or(0, |(_, r)| r));
            rows.push(SkillInterval {
                button: *button,
                skill: crate::classes::normal_form(c.skill),
                casts: 0,
                avg_gap_ms: None,
                max_gap_ms: None,
                cooldown_ms: Some(cd),
                unpressed: false,
                pressed_before: true,
                // One press (its last charge) says nothing of how many it holds.
                charges: None,
                out_of_charges: 0,
                cooling_ms: Some(cool),
                ready_ms: (cd > 0 && c.charges.is_none()).then(|| window_ms - cool),
            });
        }
        let mut known: Vec<u32> = p.known.iter().map(|k| base(*k)).filter(|k| !by.contains_key(k) && !before.contains_key(k)).collect();
        known.sort_unstable();
        known.dedup();
        for button in known {
            let cool = cooling(button);
            rows.push(SkillInterval {
                button,
                skill: button,
                casts: 0,
                avg_gap_ms: None,
                max_gap_ms: None,
                cooldown_ms: None,
                unpressed: true,
                pressed_before: false,
                charges: None,
                out_of_charges: 0,
                cooling_ms: Some(cool),
                ready_ms: Some(window_ms - cool),
            });
        }
        let mut times: Vec<i32> = mine.iter().map(|c| c.t).collect();
        times.sort_unstable();
        let gaps: Vec<u32> = times.windows(2).map(|w| (w[1] - w[0]).max(0) as u32).collect();
        let idle: Vec<u32> = gaps.iter().copied().filter(|g| *g >= IDLE_GAP_MS).collect();
        idle_ms = Some(idle.iter().sum());
        idle_gaps = Some(idle.len() as u32);
        longest_gap_ms = gaps.iter().max().copied();
    }
    IntervalReport { player, own, window_ms, rows, idle_ms, idle_gaps, longest_gap_ms }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::tests::encode_varint;

    const ME: u64 = 700;
    const S: u64 = 1_000_000;

    /// A cast as `0x3802` lays it out (no target position, attack speed 0), with charges
    /// when given.
    fn cast_of(caster: u64, skill: u32, cooldown_ms: u32, charges: Option<(u8, u32)>) -> Vec<u8> {
        let mut p = encode_varint(caster);
        p.push(if charges.is_some() { 12 } else { 0 });
        p.extend(skill.to_le_bytes());
        p.extend([1, 0]);
        p.extend(encode_varint(caster));
        p.extend(0f32.to_le_bytes());
        p.extend([0, 0]);
        p.extend(encode_varint(u64::from(cooldown_ms)));
        if let Some((left, recharge)) = charges {
            p.push(left);
            p.extend(encode_varint(u64::from(recharge)));
        }
        p
    }

    fn change(skill: u32, ms: u32) -> Vec<u8> {
        let mut p = encode_varint(1);
        p.extend(skill.to_le_bytes());
        p.extend(encode_varint(u64::from(ms)));
        p
    }

    fn feed_cast(log: &mut CastLog, at: u64, caster: u64, skill: u32, cooldown_ms: u32, charges: Option<(u8, u32)>) {
        let c = crate::cast::parse_cast(&cast_of(caster, skill, cooldown_ms, charges)).unwrap();
        assert_eq!((c.skill, c.cooldown_ms, c.charges), (skill, cooldown_ms, charges));
        log.cast(at, &c, false, Some(ME));
    }

    #[test]
    fn what_is_a_press() {
        // Passives' ticks, triggered extra hits, a summon's attacks and a Theostone: no.
        for id in [18_730_001, 18_800_001, 19_800_001, 18_190_041, 18_290_007, 13_350_008, 19_200_027, 19_330_003, 3_001_009, 1_604_380] {
            assert_eq!(press_kind(id, false, false), None, "{id}");
        }
        // Buttons, a Brawler's Rampage form among them, and basic attacks.
        for id in [18_290_130, 19_160_240, 19_150_240, 19_130_130, 13_353_450] {
            assert_eq!(press_kind(id, false, true), Some(CastKind::Button), "{id}");
        }
        assert_eq!(press_kind(19_000_002, false, false), Some(CastKind::Basic));
        // A charge level is a press when its caster was charging it.
        assert_eq!(press_kind(19_160_243, false, true), None);
        assert_eq!(press_kind(19_160_243, true, true), Some(CastKind::Button));
        // Charging doesn't make a triggered hit a press, nor a cooldown.
        assert_eq!(press_kind(19_160_247, true, true), None);
        assert_eq!(press_kind(18_080_038, false, true), None);
    }

    /// Buttons that go off as an ID ending in 1 (other players' casts in the recordings):
    /// the cast carries the cooldown, and no cast of the skill ends in 0.
    #[test]
    fn a_button_can_end_in_1() {
        // Mocking Blade, Poach, Shadow Fall and Wave Blow with their cooldowns: presses.
        for id in [11_290_011, 11_290_151, 12_130_131, 13_220_031, 18_080_001, 18_080_241] {
            assert_eq!(press_kind(id, false, true), Some(CastKind::Button), "{id}");
            // The same ending with no cooldown is a passive's tick.
            assert_eq!(press_kind(id, false, false), None, "{id}");
        }
        // A summoned object's tick, with a cooldown, ends in 2 or more: not a press.
        assert_eq!(press_kind(15_200_012, false, true), None);
        let mut log = CastLog::default();
        // Mocking Blade as a Gladiator cast it: 11290011 (19.1 s), its hit 11290006 just
        // after; then Wave Blow's proc and the Chanter's own press of it (12.8 s).
        feed_cast(&mut log, 10 * S, 9, 11_290_011, 19_100, None);
        feed_cast(&mut log, 10 * S + 300_000, 9, 11_290_006, 0, None);
        feed_cast(&mut log, 30 * S, 9, 11_290_011, 18_600, None);
        feed_cast(&mut log, 11 * S, ME, 18_080_038, 0, None);
        feed_cast(&mut log, 11 * S + 450_000, ME, 18_080_001, 12_800, None);
        let p = log.presses(10 * S, 40 * S, Some(ME), |_| true, &[18_080_000]);
        let r = report(&p, 9, false, 0, 30_000);
        assert_eq!(r.rows.iter().map(|r| (r.button, r.skill, r.casts, r.avg_gap_ms)).collect::<Vec<_>>(), [(11_290_000, 11_290_011, 2, Some(20_000))]);
        let r = report(&p, ME, true, 0, 30_000);
        let wave = &r.rows[0];
        assert_eq!((wave.button, wave.casts, wave.unpressed, wave.cooldown_ms, wave.cooling_ms), (18_080_000, 1, false, Some(12_800), Some(12_800)));
        assert_eq!(r.rows.len(), 1, "the known skill was pressed: no never-pressed row");
    }

    #[test]
    fn your_charge_end_names_a_charge_level() {
        let mut log = CastLog::default();
        // 0x381e: u8, u16, skill, level, the skill it casts (a Brawler's, 2026-12-18 shape).
        let mut end = vec![0, 0, 0];
        end.extend(19_160_240u32.to_le_bytes());
        end.extend(3u32.to_le_bytes());
        end.extend(19_160_243u32.to_le_bytes());
        log.feed(S, OPCODE_OWN_CHARGE_END, &end, Some(ME));
        feed_cast(&mut log, S, ME, 19_160_243, 9_400, None);
        // Someone else's cast of it isn't (their charging would say so).
        feed_cast(&mut log, S, 9, 19_160_243, 9_400, None);
        let p = log.presses(S, 2 * S, Some(ME), |_| true, &[]);
        assert_eq!(p.casts.iter().map(|c| (c.player, c.skill)).collect::<Vec<_>>(), [(ME, 19_160_243)]);
    }

    /// Spinning Strike as a Chanter's dummy recording had it (2026-12-18): a 22 s cooldown
    /// at the cast, cut by the game's changes until it was ready 9 s on.
    #[test]
    fn the_games_changes_end_a_cooldown_early() {
        const SPIN: u32 = 18_290_130;
        let mut log = CastLog::default();
        feed_cast(&mut log, 10 * S, ME, SPIN, 22_000, None);
        log.feed(11 * S, OPCODE_COOLDOWN, &change(18_290_000, 19_500), Some(ME));
        log.feed(15 * S, OPCODE_COOLDOWN, &change(18_290_000, 9_000), Some(ME));
        log.feed(18 * S + 500_000, OPCODE_COOLDOWN, &change(18_290_000, 0), Some(ME));
        feed_cast(&mut log, 20 * S, ME, SPIN, 22_000, None);
        log.feed(21 * S, OPCODE_COOLDOWN, &change(18_290_000, 2_000), Some(ME));
        // A fight from 10 s to 30 s.
        let p = log.presses(10 * S, 30 * S, Some(ME), |_| true, &[18_290_000]);
        assert!(p.kept);
        assert_eq!(p.cooling, [CoolSpan { button: 18_290_000, start: 0, end: 8_500 }, CoolSpan { button: 18_290_000, start: 10_000, end: 13_000 }]);
        let r = report(&p, ME, true, 0, 20_000);
        assert_eq!(r.rows.len(), 1, "the known skill was pressed: no second row");
        let row = &r.rows[0];
        assert_eq!((row.button, row.skill, row.casts, row.avg_gap_ms, row.max_gap_ms), (18_290_000, SPIN, 2, Some(10_000), Some(10_000)));
        assert_eq!((row.cooldown_ms, row.cooling_ms, row.ready_ms), (Some(22_000), Some(11_500), Some(8_500)));
        // A window of the fight: 5 s to 12 s.
        let r = report(&p, ME, true, 5_000, 12_000);
        assert_eq!((r.rows[0].casts, r.rows[0].cooling_ms, r.rows[0].ready_ms), (1, Some(5_500), Some(1_500)));
    }

    /// A Brawler's recording (2026-12-18, fight 7): Ascending Blow pressed, its Rampage
    /// form's cooldown reset (the change keyed by the Rampage family), pressed again 2 s on.
    #[test]
    fn a_rampage_reset_frees_its_button() {
        let mut log = CastLog::default();
        feed_cast(&mut log, 10 * S - 50_000, ME, 19_160_240, 9_400, None);
        log.feed(11 * S + 400_000, OPCODE_COOLDOWN, &change(19_150_000, 0), Some(ME));
        feed_cast(&mut log, 12 * S + 100_000, ME, 19_160_240, 9_400, None);
        feed_cast(&mut log, 22 * S, ME, 19_150_240, 9_400, None);
        let p = log.presses(10 * S, 30 * S, Some(ME), |_| true, &[]);
        assert_eq!(p.cooling.iter().map(|s| (s.button, s.start, s.end)).collect::<Vec<_>>(), [(19_160_000, 0, 1_400), (19_160_000, 2_100, 11_500), (19_160_000, 12_000, 20_000)]);
        // The press 50 ms before the first hit counts: it made that hit.
        let r = report(&p, ME, true, 0, 20_000);
        let row = &r.rows[0];
        assert_eq!((row.button, row.skill, row.casts, row.max_gap_ms), (19_160_000, 19_160_240, 3, Some(9_900)));
        assert_eq!(row.ready_ms, Some(20_000 - 1_400 - 9_400 - 8_000));
    }

    /// An Assassin's Heart Gore (a guild mate's recording, 2026-12-18, fight 22): five
    /// charges, all used, then all back.
    #[test]
    fn charges_cool_only_when_none_are_left() {
        const GORE: u32 = 13_350_250;
        let mut log = CastLog::default();
        let presses = [(10_050, 4, 4_600), (10_600, 3, 4_050), (11_150, 2, 3_500), (11_750, 1, 2_900), (12_310, 0, 2_350), (14_750, 4, 4_600)];
        for (ms, left, recharge) in presses {
            feed_cast(&mut log, ms * 1000, ME, GORE, 0, Some((left, recharge)));
        }
        let p = log.presses(10 * S, 20 * S, Some(ME), |_| true, &[]);
        assert_eq!(p.cooling, [CoolSpan { button: 13_350_000, start: 2_310, end: 4_660 }]);
        let r = report(&p, ME, true, 0, 10_000);
        let row = &r.rows[0];
        assert_eq!((row.casts, row.charges, row.out_of_charges), (6, Some(5), 1));
        assert_eq!((row.cooldown_ms, row.cooling_ms, row.ready_ms), (Some(4_600), Some(2_350), None));
    }

    #[test]
    fn idle_gaps_count_any_press_of_yours() {
        let mut log = CastLog::default();
        // Presses and basic attacks 0.5 s apart, then 2 s and 1.4 s with nothing.
        for (ms, skill) in [(0, 18_010_340), (500, 18_000_002), (1_000, 18_010_340), (3_000, 18_000_002), (4_400, 18_020_120)] {
            feed_cast(&mut log, 10 * S + ms * 1000, ME, skill, 0, None);
        }
        // Starting to charge something is activity too.
        let mut charge = encode_varint(ME);
        charge.push(0);
        charge.extend(18_050_140u32.to_le_bytes());
        charge.extend([1, 0]);
        charge.extend(encode_varint(ME));
        charge.extend(0f32.to_le_bytes());
        charge.extend(1f32.to_le_bytes());
        charge.push(0);
        log.feed(10 * S + 6_500_000, OPCODE_CHARGE_START, &charge, Some(ME));
        feed_cast(&mut log, 10 * S + 7_000_000, ME, 18_010_340, 0, None);
        // Someone else's basic attacks aren't kept.
        feed_cast(&mut log, 10 * S + 2_000_000, 9, 18_000_002, 0, None);
        let p = log.presses(10 * S, 20 * S, Some(ME), |_| true, &[]);
        assert_eq!(p.casts.iter().filter(|c| c.kind == CastKind::Charge).count(), 1);
        let r = report(&p, ME, true, 0, 10_000);
        assert_eq!((r.idle_ms, r.idle_gaps, r.longest_gap_ms), (Some(2_000 + 2_100), Some(2), Some(2_100)));
        // Fillers with no cooldown: no ready time.
        let filler = r.rows.iter().find(|r| r.button == 18_010_000).unwrap();
        assert_eq!((filler.casts, filler.avg_gap_ms, filler.cooldown_ms, filler.ready_ms), (3, Some(3_500), Some(0), None));
    }

    #[test]
    fn others_get_presses_and_gaps_only() {
        let mut log = CastLog::default();
        feed_cast(&mut log, 10 * S, 9, 12_240_000, 12_000, None);
        feed_cast(&mut log, 25 * S, 9, 12_240_000, 12_000, None);
        log.feed(11 * S, OPCODE_COOLDOWN, &change(12_240_000, 3_000), Some(ME));
        let p = log.presses(10 * S, 30 * S, Some(ME), |id| id == 9, &[18_290_000]);
        assert_eq!(p.casts.iter().map(|c| (c.t, c.cooldown_ms)).collect::<Vec<_>>(), [(0, 0), (15_000, 0)]);
        let r = report(&p, 9, false, 0, 20_000);
        assert_eq!(r.rows.len(), 1);
        let row = &r.rows[0];
        assert_eq!((row.casts, row.avg_gap_ms, row.cooldown_ms, row.cooling_ms, row.ready_ms), (2, Some(15_000), None, None, None));
        assert_eq!((r.idle_ms, r.longest_gap_ms), (None, None));
        // Those `keep` doesn't let through aren't in the fight.
        assert!(log.presses(10 * S, 30 * S, Some(ME), |id| id == ME, &[]).casts.is_empty());
    }

    #[test]
    fn a_skill_never_pressed_sat_ready() {
        let mut log = CastLog::default();
        // Pressed long ago, its cooldown over by the pull.
        feed_cast(&mut log, 10 * S, ME, 18_420_030, 60_000, None);
        feed_cast(&mut log, 100 * S, ME, 18_010_340, 0, None);
        let p = log.presses(100 * S, 130 * S, Some(ME), |_| true, &[18_420_000, 18_010_000]);
        assert_eq!(p.casts.len(), 1, "a press whose cooldown is over isn't kept");
        let r = report(&p, ME, true, 0, 30_000);
        let never = r.rows.iter().find(|r| r.button == 18_420_000).unwrap();
        assert!(never.unpressed && !never.pressed_before);
        assert_eq!((never.casts, never.cooldown_ms, never.cooling_ms, never.ready_ms), (0, None, Some(0), Some(30_000)));
        assert_eq!(r.rows.last().unwrap().button, 18_420_000);
    }

    /// A Chanter's dummy fight (2026-12-18): Guardian Blessing pressed 2 s before the first
    /// hit (the game's cooldown 105.6 s, the skill data's 300 s) and Power of the Storm 1.2 s
    /// before (79.2 s), neither again in the 50.6 s fight.
    #[test]
    fn a_buff_pressed_before_the_pull_keeps_its_press() {
        let mut log = CastLog::default();
        feed_cast(&mut log, 98 * S, ME, 18_420_030, 105_600, None);
        feed_cast(&mut log, 98 * S + 800_000, ME, 18_250_030, 79_200, None);
        // Pressed in an earlier fight, its cooldown long over.
        feed_cast(&mut log, 10 * S, ME, 18_290_130, 22_000, None);
        feed_cast(&mut log, 100 * S, ME, 18_010_340, 0, None);
        feed_cast(&mut log, 110 * S, ME, 18_010_340, 0, None);
        let p = log.presses(100 * S, 150 * S + 600_000, Some(ME), |_| true, &[18_420_000, 18_250_000, 18_290_000, 18_010_000]);
        assert_eq!(p.casts.iter().map(|c| (c.t, c.skill)).collect::<Vec<_>>(), [(-2_000, 18_420_030), (-1_200, 18_250_030), (0, 18_010_340), (10_000, 18_010_340)]);
        let r = report(&p, ME, true, 0, 50_600);
        let rows: Vec<_> = r.rows.iter().map(|r| (r.button, r.casts, r.pressed_before, r.unpressed, r.cooldown_ms, r.cooling_ms, r.ready_ms)).collect();
        assert_eq!(
            rows,
            [
                (18_010_000, 2, false, false, Some(0), Some(0), None),
                (18_250_000, 0, true, false, Some(79_200), Some(50_600), Some(0)),
                (18_420_000, 0, true, false, Some(105_600), Some(50_600), Some(0)),
                (18_290_000, 0, false, true, None, Some(0), Some(50_600)),
            ]
        );
        // Heart Gore's last charge used 1.5 s before: cooling, but its charges unknown.
        let mut log2 = CastLog::default();
        feed_cast(&mut log2, 98 * S + 500_000, ME, 13_350_250, 0, Some((0, 2_350)));
        let p2 = log2.presses(100 * S, 110 * S, Some(ME), |_| true, &[]);
        let gore = &report(&p2, ME, true, 0, 10_000).rows[0];
        assert_eq!((gore.pressed_before, gore.cooldown_ms, gore.charges, gore.cooling_ms, gore.ready_ms), (true, Some(2_350), None, Some(850), None));
        // Not a press of the fight: no gap, no idle time from it.
        assert_eq!((r.rows[1].avg_gap_ms, r.idle_ms, r.longest_gap_ms), (None, Some(10_000), Some(10_000)));
        // A window later in the fight (a dummy run from 5 s): the press before the fight
        // still explains its cooling; one inside the window counts as ever.
        let r = report(&p, ME, true, 5_000, 50_600);
        assert!(r.rows.iter().any(|r| r.button == 18_420_000 && r.pressed_before && r.cooldown_ms == Some(105_600)));
        // Saved and read back.
        let back: Presses = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(back, p);
        let row = serde_json::to_value(&r.rows[0]).unwrap();
        assert!(row.get("pressed_before").is_none(), "only written when set");
    }

    #[test]
    fn a_skills_later_parts_leave_its_cooldown_alone() {
        // A Sorcerer's Delayed Explosion: 18.85 s, its blast a cast of its own 4.4 s on.
        let mut log = CastLog::default();
        feed_cast(&mut log, 10 * S, ME, 15_320_020, 18_850, None);
        feed_cast(&mut log, 14 * S + 400_000, ME, 15_320_007, 0, None);
        let p = log.presses(10 * S, 40 * S, Some(ME), |_| true, &[]);
        assert_eq!(p.cooling, [CoolSpan { button: 15_320_000, start: 0, end: 18_850 }]);
        assert_eq!(p.casts.len(), 1);
    }

    #[test]
    fn a_fight_saved_before_presses_were_kept() {
        let p: Presses = serde_json::from_str("{}").unwrap();
        assert!(!p.kept && p.casts.is_empty());
        // Marks keep their defaults small: a button's kind and an empty cooldown aren't written.
        let m = CastMark { t: -50, player: 1, skill: 18_010_340, cooldown_ms: 0, charges: None, kind: CastKind::Button };
        let s = serde_json::to_string(&m).unwrap();
        assert_eq!(s, r#"{"t":-50,"player":1,"skill":18010340}"#);
        assert_eq!(serde_json::from_str::<CastMark>(&s).unwrap(), m);
    }
}
