//! Your skills' cooldowns.
//!
//! Casting a skill (`0x3802`) says how long until it can be cast again, and for skills
//! with charges how many are left and when the next one comes back. Later `0x3847`
//! messages change a skill's remaining time (a reset, or a reduction); 0 means ready.
//! Only your own casts count: the game sends `0x3847` for you alone.

use std::collections::HashMap;

use serde::Serialize;

use crate::buffs::Effect;
use crate::cast::{parse_cast, parse_stop_cooldown, OPCODE_CAST, OPCODE_CAST_STOP, OPCODE_CHARGE_STOP};
use crate::protocol::read_varint;

/// Cooldowns changing: a varint count, then for each a u32 skill and a varint remaining
/// time in ms (0: ready).
pub const OPCODE_COOLDOWN: u16 = 0x3847;

/// Your skills, sent at login, on entering a dungeon and when you switch skill loadouts:
/// a u8 count, then entries of a tag, a u32 id and more by kind (not all of them skills).
/// The skills are the ids of a player skill's base form (`xxyy0000`), all of one class:
/// the loadout's, so of the stigmas only those it has equipped. Speccing or resetting a
/// stigma in the skill window doesn't send it again ([`OPCODE_STIGMA_ON`],
/// [`OPCODE_STIGMA_OFF`] change it).
pub const OPCODE_SKILL_LIST: u16 = 0x5100;

/// A stigma specced (put on, in the skill window) without a loadout switch: its u32 base id
/// first, then its levels (a u8 level and the u32 id each). Only yours.
pub const OPCODE_STIGMA_ON: u16 = 0x3907;

/// A stigma reset or unspecced (taken off): `00 00 02`, then its u32 base id (twice, a
/// `01` between). Only yours.
pub const OPCODE_STIGMA_OFF: u16 = 0x3844;

/// A player skill's base id (`xxyy0000`) at `at`, if that's what's there.
fn base_skill_at(p: &[u8], at: usize) -> Option<u32> {
    let v = u32::from_le_bytes(p.get(at..at + 4)?.try_into().ok()?);
    ((11_000_000..20_000_000).contains(&v) && v % 10_000 == 0).then_some(v)
}


/// The changes a `0x3847` tells: each skill and its remaining time in ms (0: ready). One
/// cut short gives those before the cut.
fn parse_changes(p: &[u8]) -> Vec<(u32, u32)> {
    let mut i = 0;
    let mut out = Vec::new();
    for _ in 0..read_varint(p, &mut i).unwrap_or(0).min(64) {
        let Some(skill) = p.get(i..i + 4).and_then(|b| b.try_into().ok()).map(u32::from_le_bytes) else { break };
        i += 4;
        let Some(ms) = read_varint(p, &mut i).and_then(|v| u32::try_from(v).ok()) else { break };
        out.push((skill, ms));
    }
    out
}

/// The base skill ids in a skill list, found by their shape: of the 8-digit ids with no
/// variant, the ones of the class most of them are.
pub fn parse_skill_list(p: &[u8]) -> Vec<u32> {
    let mut ids: Vec<u32> = p
        .windows(4)
        .map(|w| u32::from_le_bytes([w[0], w[1], w[2], w[3]]))
        .filter(|v| (11_000_000..20_000_000).contains(v) && v % 10_000 == 0)
        .collect();
    let mut by_class: HashMap<u32, usize> = HashMap::new();
    for v in &ids {
        *by_class.entry(v / 1_000_000).or_default() += 1;
    }
    let Some((&class, _)) = by_class.iter().max_by_key(|(c, n)| (**n, std::cmp::Reverse(**c))) else {
        return Vec::new();
    };
    ids.retain(|v| v / 1_000_000 == class);
    ids.sort_unstable();
    ids.dedup();
    ids
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Cooldown {
    /// The skill as cast (variants of a skill share its cooldown).
    skill: u32,
    ends_us: u64,
    duration_ms: u32,
    charges: Option<u8>,
}

/// A skill that isn't ready, as the cooldown window shows it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CooldownView {
    pub skill: u32,
    pub remaining_ms: u32,
    pub duration_ms: u32,
    /// Charges left, for skills that have them (it can still be cast while above 0).
    pub charges: Option<u8>,
}

#[derive(Debug, Default)]
pub struct Cooldowns {
    by_base: HashMap<u32, Cooldown>,
    /// Your skills, from the last skill list.
    known: Vec<u32>,
}

/// The skill a cooldown is kept under. A skill's variants (a chosen specialty changes the
/// last digits) share one cooldown. A Brawler's skill and its Rampage form are one button
/// in game and kept as one here too (see [`crate::classes::normal_form`]): whichever was
/// cast last is what's cooling. A Brawler's own recording (2026-12-18) settles that the
/// two share it: Ascending Blow pressed, its cooldown then reset by a change keyed by the
/// Rampage family (1915), and pressed again 2 s later; replayed this way, none of 10
/// fights had a press while its button was cooling, and kept apart, 5 of them did.
pub fn base(skill: u32) -> u32 {
    let skill = crate::classes::normal_form(skill);
    skill - skill % 10_000
}

impl Cooldowns {
    /// Feeds one game message; `me` is your entity, when known.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, payload: &[u8], me: Option<u64>) {
        match opcode {
            OPCODE_CAST => {
                let Some(c) = parse_cast(payload) else { return };
                if me != Some(c.caster) {
                    return;
                }
                let (ms, charges) = match c.charges {
                    // Charges left: castable now, the next one comes back in `recharge`.
                    Some((left, recharge)) if left > 0 => (recharge, Some(left)),
                    Some((_, recharge)) => (c.cooldown_ms.max(recharge), Some(0)),
                    None => (c.cooldown_ms, None),
                };
                if ms == 0 {
                    // A cast that starts no cooldown leaves a running one alone. A skill's
                    // later parts come as casts of their own, variants of the same skill
                    // with no cooldown, after the cast that started it: Hellfire's hits a
                    // fifth of a second on, Delayed Explosion's blast four seconds on.
                    // Taken as "ready", Hellfire showed ready until its next cooldown
                    // message (3 s), and Delayed Explosion for the rest of its 19 s.
                    // (A reset comes as a cooldown message; charges say so themselves.)
                    if charges.is_some() {
                        self.by_base.remove(&base(c.skill));
                    }
                    return;
                }
                self.by_base.insert(
                    base(c.skill),
                    Cooldown { skill: c.skill, ends_us: ts_us + u64::from(ms) * 1000, duration_ms: ms, charges },
                );
            }
            // A cast you stopped, or a charge you let go, can start the skill's cooldown.
            OPCODE_CAST_STOP | OPCODE_CHARGE_STOP => {
                let Some((caster, skill, ms)) = parse_stop_cooldown(payload) else { return };
                if me != Some(caster) || ms == 0 {
                    return;
                }
                self.by_base.insert(base(skill), Cooldown { skill, ends_us: ts_us + u64::from(ms) * 1000, duration_ms: ms, charges: None });
            }
            OPCODE_SKILL_LIST => {
                let skills = parse_skill_list(payload);
                if !skills.is_empty() {
                    self.known = skills;
                }
            }
            // A stigma put on or taken off in the skill window: the list changed without
            // being sent again. Only once there is a list (a stigma alone isn't your
            // skills), and only your class's.
            OPCODE_STIGMA_ON | OPCODE_STIGMA_OFF => {
                let at = if opcode == OPCODE_STIGMA_ON { 0 } else { 3 };
                let Some(skill) = base_skill_at(payload, at) else { return };
                let Some(first) = self.known.first() else { return };
                if first / 1_000_000 != skill / 1_000_000 {
                    return;
                }
                if opcode == OPCODE_STIGMA_OFF {
                    self.known.retain(|s| *s != skill);
                } else if let Err(i) = self.known.binary_search(&skill) {
                    self.known.insert(i, skill);
                }
            }
            OPCODE_COOLDOWN => {
                for (skill, ms) in parse_changes(payload) {
                    if ms == 0 {
                        self.by_base.remove(&base(skill));
                        continue;
                    }
                    let e = self.by_base.entry(base(skill)).or_insert(Cooldown {
                        skill,
                        ends_us: 0,
                        duration_ms: ms,
                        charges: None,
                    });
                    e.ends_us = ts_us + u64::from(ms) * 1000;
                    e.duration_ms = e.duration_ms.max(ms);
                }
            }
            _ => {}
        }
    }

    /// Skills not ready at `now_us`, soonest first.
    pub fn active(&self, now_us: u64) -> Vec<CooldownView> {
        let mut out: Vec<CooldownView> = self
            .by_base
            .values()
            .filter(|c| c.ends_us > now_us)
            .map(|c| CooldownView {
                skill: c.skill,
                remaining_ms: ((c.ends_us - now_us) / 1000) as u32,
                duration_ms: c.duration_ms,
                charges: c.charges,
            })
            .collect();
        out.sort_by_key(|c| (c.remaining_ms, c.skill));
        out
    }

    /// Your skills (base ids), if the game has sent their list since the meter started.
    pub fn known(&self) -> &[u32] {
        &self.known
    }

    /// The skills you've cast since the meter started (base ids), whether ready now or not.
    pub fn cast_skills(&self) -> impl Iterator<Item = u32> + '_ {
        self.by_base.keys().copied()
    }

    /// Forgets the cooldowns, not the skill list: a login sends the list just before your
    /// character, which is what clears this.
    pub fn clear(&mut self) {
        self.by_base.clear();
    }
}

/// The shortest cooldown of a cast that's kept for the party cooldowns. A skill's later
/// parts come as casts of their own, some with a cooldown of their own of a second or so
/// (Divine Aura's 0.6 s): kept, one would cut the skill's real cooldown short. Of 14,404
/// casts in our recordings that came while the same skill of theirs was still cooling,
/// 12,342 were under this, and none of the rest under half of what was running.
pub const PARTY_SHORTEST_MS: u32 = 5_000;

/// A party member's effects changing: varint entity, varint count, then so many u32
/// effects. With one effect it has just been put on them; with several (or none) it's all
/// that's on them, sent as they come back to your side. Sent for your own group of up to five
/// wherever they are, unlike their casts (`0x3802`), which come only for those in view. In a raid
/// of ten it never came for the other five (2027-01-01: thousands for each of the four beside
/// you in two hours, none for the others), so a use of theirs out of view is missed.
pub const OPCODE_PARTY_EFFECT: u16 = 0x920e;

/// How long until a party member can use a skill again: a u8 1, varint entity, u32 skill,
/// varint ms. In our recordings only ever Summon Resurrection, 43 times: 41 up to 2.06 s after
/// its cast (and by as much under the cooldown that cast said, while they still did), and two
/// with no cast in view. The one cooldown of somebody else's the game still says.
pub const OPCODE_PARTY_COOLDOWN: u16 = 0x9321;

/// A skill of yours with several uses: how many are there, and how long until the next comes
/// back. A u8 of flags, the u32 skill, [flag 1: u8 uses], [flag 2: varint ms]; what's left out
/// is 0. Sent for you alone, as one comes back (1,041 times in our recordings, always one more)
/// and as the time to the next changes (Power of the Storm on you). The next cast of the skill
/// agreed every time (1,035).
pub const OPCODE_USES: u16 = 0x3822;

/// A skill's cooldown in the game data (ms): at its first level and at its last. (One number
/// there for most; a pair for those that shorten as the skill levels.)
pub fn data_cooldowns_ms(details: &serde_json::Value) -> Option<(u32, u32)> {
    let v = details.get("cooldown_s")?;
    let ms = |v: &serde_json::Value| v.as_f64().filter(|s| *s > 0.0).map(|s| (s * 1000.0).round() as u32);
    ms(v).map(|one| (one, one)).or_else(|| Some((ms(v.get(0)?)?, ms(v.as_array()?.last()?)?)))
}

/// How long a skill's cooldown is, as the game's data has it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DataLength {
    /// At its first level (its longest), and at its last.
    pub first_ms: u32,
    pub last_ms: u32,
    stigma: bool,
    /// Its specialties that shorten it ("-30s cooldown"): each one's number, and by how much (ms).
    shorter: Vec<(u32, u32)>,
}

impl DataLength {
    /// From a skill's entry in `skill-details.json` (None: it has no cooldown).
    pub fn of(details: &serde_json::Value) -> Option<Self> {
        let (first_ms, last_ms) = data_cooldowns_ms(details)?;
        let shorter = |s: &serde_json::Value| {
            let less: f64 = s.get("desc")?.as_str()?.strip_prefix('-')?.strip_suffix("s cooldown")?.parse().ok()?;
            Some((s.get("id")?.as_u64()? as u32 / 10 % 10, (less * 1000.0) as u32))
        };
        let specs = details.get("specs").and_then(|s| s.as_array());
        let stigma = details.get("type").and_then(|t| t.as_str()) == Some("Stigma");
        Some(Self { first_ms, last_ms, stigma, shorter: specs.into_iter().flatten().filter_map(shorter).collect() })
    }

    /// The longest it can be for whoever used it as `skill`: at its first level, less what the
    /// specialties in that ID take off. A skill's ID names every one chosen, a stigma's only the
    /// highest, which has those before it too. What a player has less of every cooldown
    /// ([`less_of`]), and Power of the Storm, come off what's left: 8.85 s of Recuperation's
    /// 15 - 4 s (2026-12), not of 15.
    pub fn as_cast(&self, skill: u32) -> u32 {
        let chosen = [skill / 1000 % 10, skill / 100 % 10, skill / 10 % 10];
        let has = |spec: u32| chosen.iter().any(|c| if self.stigma { *c >= spec } else { *c == spec });
        let less: u32 = self.shorter.iter().filter(|(spec, _)| has(*spec)).map(|(_, ms)| ms).sum();
        self.first_ms.saturating_sub(less)
    }
}

/// `ms` less so many thousandths of it.
fn shortened(ms: u32, thousandths: u32) -> u32 {
    (u64::from(ms) * u64::from(1000u32.saturating_sub(thousandths)) / 1000) as u32
}

/// How much of every cooldown Power of the Storm takes off whoever wears this effect, in
/// thousandths: a fifth of the Chanter's own who cast it (`1825xxx01`), a tenth of anyone's it's
/// given to (`1825xxx11`). Of 851 casts of the [`STEADY`] skills and two others under one in
/// Season 2's recordings, by players whose casts still said their cooldown, 846 were as much shorter, and
/// one of 3,970 with none seen on was too.
fn storm_takes(effect: u32) -> Option<u32> {
    match (effect / 100_000, effect % 100) {
        (1825, 1) => Some(200),
        (1825, 11) => Some(100),
        _ => None,
    }
}

/// How long a Power of the Storm that's over is kept: as long as there can be presses from
/// before it ([`PRESSES_KEPT`]).
const STORMS_KEPT_US: u64 = 600_000_000;

/// A Power of the Storm on somebody.
#[derive(Debug, Clone, Copy)]
struct Storm {
    instance: u64,
    takes: u32,
    from_us: u64,
    to_us: u64,
    /// When it ends by the server's clock (ms).
    ends_ms: u64,
}

/// A Power of the Storm that's been on a player: what it takes off ([`storm_takes`]), and how
/// long ago (ms) it came and went (None: it's on).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct StormSpan {
    pub takes: u32,
    pub from_ms: u32,
    pub to_ms: Option<u32>,
}

/// What takes time off a cooldown of its caster's that's running, as they hit with it: the ID of
/// the hit's own cast, the skill, and by how much (ms). Each is in the skill's text, as Season 2
/// has it. Taken off, none was pressed again early of the pairs of casts in our recordings of
/// Season 2 that said their cooldown (before: so many), and the presses came in the second after:
const SHORTENS: [(u32, u32, u32); 8] = [
    (11_400_047, 11_400_000, 1_000), // Lunge Stance, by critical hits: 123 of 220
    (14_310_047, 14_310_000, 1_000), // Vaizel's Authority, the same: 43 of 89
    (16_750_002, 16_250_000, 1_000), // Summon: Ancient Spirit, by Spirit Revitalization: 7 of 12
    (12_010_047, 12_350_000, 1_000), // Warding Strike, by Vicious Strike: 43 of 64
    (12_020_047, 12_350_000, 1_000), // ... by Decisive Strike
    (12_030_047, 12_350_000, 1_000), // ... by Desperate Strike
    (12_440_457, 12_350_000, 1_000), // ... by Threatening Blow
    (15_050_057, 15_310_000, 3_000), // Wish of Concentration, by Blaze: 62 of 82
];

/// Wish of Concentration with its fifth specialty: 10 s off the cooldowns running, its own that
/// it has just started too. Those it was seen to: of 190 pairs of casts of Steel Barrier, Cold
/// Storm, Fire Wall, Element Enhancement and Glacial Smite 120 were nearer than the first said,
/// and none is with it; and Arctic Armor's two that came too soon for anything else (2027-01-01).
const WISH: u32 = 15_310_000;
const WISH_TAKES_MS: u32 = 10_000;
const WISH_SHORTENS: [u32; 7] = [WISH, 15_120_000, 15_160_000, 15_200_000, 15_230_000, 15_390_000, 15_400_000];

/// Jointstrike: Destructive Attack with its fourth specialty landing, once a press: Jointstrike:
/// Curse and Corrode are ready there and then, as its text says. Of 66 times one of them was still
/// cooling as it came, whatever its player had less, 57 were pressed again before that time was up,
/// half of those within 0.8 s (2026-12-30 and 31, by others' casts).
const RESETS_TWO: u32 = 16_240_047;
const TWO_RESET: [u32; 2] = [16_140_000, 16_150_000];

/// The skills whose presses show how much shorter a player's cooldowns are ([`less_of`]). Of each,
/// the casts that said their cooldown in Season 2's recordings (20 to 736 of each) were as long as
/// the data has it, less the player's own part and the storm's, all but 6 of 4,763; and of 17 pairs
/// or more of each (4,168 in all) none was pressed again before its time was up, [`SHORTENS`] taken
/// off. Anything that resets or shortens a skill in a way we don't see, or a length the data has
/// wrong, would call everything of that player's ready too early: so a skill that isn't shown to be
/// steady isn't here. Two looked it and aren't: Doom Shield, which its third specialty resets as an
/// enemy falls (73 of 574 presses came too soon for anyone, once casts said nothing), and
/// Jointstrike: Corrode, pressed again too soon 31 times with no reset seen ([`RESETS_TWO`]).
const STEADY: [u32; 42] = [
    11_250_000, // Zikel's Blessing
    11_340_000, // Lifestealing Blade
    11_360_000, // Rush Strike
    11_400_000, // Lunge Stance
    11_410_000, // Wave Armor
    11_700_000, // Assault Strike
    12_120_000, // Taunt
    12_230_000, // Noble Armor
    12_310_000, // Empyrean Lord's Punishment
    12_350_000, // Warding Strike
    12_450_000, // Battlefield Banner
    13_270_000, // Savage Fang
    13_310_000, // Illusive Clone
    13_390_000, // Swift Contract
    14_060_000, // Griffon Arrow
    14_220_000, // Bow of Blessing
    14_310_000, // Vaizel's Authority
    15_200_000, // Cold Storm
    15_310_000, // Wish of Concentration
    15_390_000, // Fire Wall
    15_400_000, // Element Enhancement
    16_140_000, // Jointstrike: Curse
    16_330_000, // Dimensional Control
    17_070_000, // Chain of Torment
    17_090_000, // Light of Regeneration
    17_150_000, // Divine Aura
    17_400_000, // Earth Punishment
    17_430_000, // Prayer of Amplification
    17_440_000, // Noble Aura
    18_060_000, // Impactful Crush
    18_130_000, // Fracturing Blow
    18_160_000, // Tempest's Call
    18_170_000, // Healing Touch
    18_210_000, // Tremor Crush
    18_240_000, // Impeding Authority
    18_250_000, // Power of the Storm
    18_330_000, // Marchutan's Wrath
    18_420_000, // Guardian Blessing
    19_280_000, // Ferocity
    19_310_000, // Pulverize
    19_330_000, // Phantom
    19_370_000, // Full Force
];

/// The most a player's cooldowns can be shorter by, in thousandths: 203 was the most of 172
/// players whose casts said, in Season 2's recordings. A press that would show more shows
/// something else.
const LESS_MOST: u32 = 210;

/// Two casts can come this much nearer each other than they were (51 ms at most, of 4,168
/// pairs of a steady skill).
const NEARER_MS: u32 = 100;

/// How many of the shortest times between two presses count, of one skill cast alike: one with so
/// many later ones as short says nothing more.
const GAPS_KEPT: usize = 3;

/// And for how long. A player's part can go down while you're with them (gear changed, or whatever
/// else it was: of four seen on two connections within the hour, 2026-12-17, two had changed by 3
/// points, one of them down), and nothing says so: from then on theirs would be called ready too
/// early. So what they showed longer ago than this doesn't count.
const GAPS_LAST_US: u64 = 1_800_000_000;

/// A player's presses can't show less than this, in thousandths, for a Power of the Storm nobody saw:
/// the least it takes is a tenth, of which [`NEARER_MS`] hides up to 13 (of 8 s).
const STORM_SHOWS: u32 = 80;
/// And it's on nobody for longer than this (2,309 of the 2,898 in Season 2's recordings were on for
/// that, none for more).
const STORM_LONGEST_US: u64 = 20_000_000;

/// A player has pressed a skill of theirs again so soon, what has been taken off its cooldown
/// meanwhile added ([`SHORTENS`]): it's no longer than that.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct Gap {
    /// As the first of the two was cast, with this much off by Power of the Storm.
    pub skill: u32,
    pub storm: u32,
    pub ms: u32,
    /// When the first was, and the second.
    pub from_us: u64,
    pub at_us: u64,
}

impl Gap {
    fn lately(&self, now_us: u64) -> bool {
        now_us.saturating_sub(self.at_us) < GAPS_LAST_US
    }
}

/// How much shorter a player's cooldowns all are than the data's, in thousandths, at the least:
/// what their presses of the last half hour show (the game tells nobody else's). It's one part for
/// every skill of theirs (172 players in Season 2's recordings, 0 to 20 %, 11 % in the middle), and
/// seldom changes. Two different skills have to show it, so that one the data has wrong doesn't by
/// itself. And one Power of the Storm nobody saw would shorten every skill pressed under it: so
/// where it's enough to be a storm's, the two have to have been first pressed too far apart to be
/// under the same one. (In a crowd some go unseen: a Cleric's three skills pressed within 1.3 s all
/// showed 9 points too many, 2026-12-31.) Until then it's 0, as it is for some. Of 170 players
/// treated as others are told now, none was taken for more than half a hundredth shorter than their
/// casts said.
pub fn less_of(skills: &[CasterCooldown], length: impl Fn(u32) -> Option<DataLength>) -> u32 {
    let shows = |length: &DataLength, g: &Gap| {
        let of = length.as_cast(g.skill);
        let long = (u64::from(g.ms) + u64::from(NEARER_MS)) * 1000;
        let long = long.div_ceil(u64::from(of.max(1)));
        1000u64.checked_sub(u64::from(g.storm) + long).map(|less| less as u32).filter(|less| *less <= LESS_MOST)
    };
    // What each shows, whose skill's, and when that was first pressed: the most first.
    let mut all: Vec<(u32, u32, u64)> = Vec::new();
    for c in skills.iter().filter(|c| !c.gaps.is_empty() && STEADY.contains(&base(c.skill))) {
        let Some(l) = length(c.skill) else { continue };
        all.extend(c.gaps.iter().filter_map(|g| Some((shows(&l, g)?, base(c.skill), g.from_us))));
    }
    all.sort_unstable_by_key(|(less, ..)| std::cmp::Reverse(*less));
    let apart = |a: u64, b: u64| a.abs_diff(b) >= STORM_LONGEST_US;
    let shown = |(i, (less, skill, from)): (usize, &(u32, u32, u64))| {
        let too = |(_, other, at): &(u32, u32, u64)| other != skill && (*less < STORM_SHOWS || apart(*from, *at));
        all[..i].iter().any(too).then_some(*less)
    };
    all.iter().enumerate().find_map(shown).unwrap_or(0)
}

/// The most uses there are (three) of the longest skill that has several (20 s) are all back
/// after this long without one.
const ALL_BACK_US: u64 = 60_000_000;

/// No more of somebody's presses are kept than this: only the last few say how many are out.
const PRESSES_KEPT: usize = 64;

/// The most uses anyone has of a skill, of those the party cooldowns can show (1: no more).
pub fn most_uses(skill: u32) -> u8 {
    match base(skill) / 10_000 {
        // Focused Block, Evasion Stance, Focused Defense, Radiant Recovery, Recuperation.
        1111 | 1308 | 1814 | 1712 | 1812 => 2,
        // Shield of Protection, a Brawler's Focused Block.
        1211 | 1935 => 3,
        _ => 1,
    }
}

/// How many uses a skill has, as the ID it was cast with says: the specialties its caster chose
/// are in there, in anyone's cast. None: nobody has more than one of it ([`most_uses`]).
///
/// A skill's ID names every specialty chosen; a stigma's only the highest, which has those
/// before it too, so any at all has the first, "+1 consecutive use". Radiant Recovery's second,
/// and the third use that Shield of Protection's and the Brawler's Focused Block's fourth give,
/// aren't in the game's text. Held against 3,042 casts that said, of 396 players and skills
/// (everyone's up to 2026-12-30, yours since): none had another number.
pub fn uses_of(skill: u32) -> Option<u8> {
    let chosen = skill % 10_000 / 10;
    let has = |spec: u32| [chosen / 100, chosen / 10 % 10, chosen % 10].contains(&spec);
    let more = match base(skill) / 10_000 {
        1111 | 1308 | 1814 => u8::from(chosen > 0),
        1211 | 1935 => u8::from(chosen > 0) + u8::from(chosen == 4),
        1712 => u8::from(has(2)),
        1812 => u8::from(has(1)),
        _ => return None,
    };
    Some(1 + more)
}

/// How a skill with several uses stands, by its presses (how long ago each was, in ms, the
/// oldest first), how many `uses` there are, its `cooldown` with so much taken off by Power of the
/// Storm, and when one was on: how long until one comes back (ms; 0: one has, since the last
/// press), and how many are still to come back.
///
/// The storm coming or going moves the clock that's running, as much of it left as there was: of
/// yours the game says so each time ([`OPCODE_USES`], 10.0 s left turning into 7.7 and back). A
/// cooldown of a skill with one use is as long as when it was pressed: of 188 such pairs of casts
/// with a storm come meanwhile none was nearer, and 50 came in the second after it was up.
///
/// One clock a skill: the first use starts it, those after it leave it alone. As it ends, one
/// use comes back, and with more still out it starts over there and then. So the game has it:
/// each of 1,041 [`OPCODE_USES`] gave back one, within 50 ms of when that says for 1,006 of the
/// 1,037 whose clock had been told.
/// Where the next cast could tell this from each use coming back by its own press, it was this
/// 752 times of 756 (that way 449); from all coming back together, 671 of 681.
///
/// A press with none left means one was back sooner than the cooldown given: the next one's
/// clock started by then at the latest. So does one in the cooldown's last eighth: the one given
/// can be longer than theirs, until their presses have shown how much ([`less_of`]). Without it,
/// whoever had a use nobody saw and pressed each as it came back was called ready nearly all the
/// time.
pub fn uses_running(presses: &[u32], uses: u8, cooldown: impl Fn(u32) -> u32, storms: &[StormSpan]) -> (u32, u8) {
    // Times are from now: what's past is below 0.
    let ago = |ms: u32| -i64::from(ms);
    let long = |at: i64| {
        let on = storms.iter().filter(|s| ago(s.from_ms) <= at && s.to_ms.is_none_or(|to| at < ago(to)));
        i64::from(cooldown(on.map(|s| s.takes).max().unwrap_or(0)))
    };
    // A storm come or gone, a press, and now.
    let (turn, pressed, now) = (0, 1, 2);
    let turns = storms.iter().flat_map(|s| [Some(s.from_ms), s.to_ms]).flatten();
    let mut all: Vec<(i64, u8)> = turns.map(|ms| (ago(ms), turn)).chain(presses.iter().map(|ms| (ago(*ms), pressed))).chain([(0, now)]).collect();
    all.sort_unstable();
    let mut cooldown = long(i64::MIN);
    let (mut out, mut next, mut back) = (0, 0, false);
    for (at, what) in all {
        while out > 0 && next <= at {
            out -= 1;
            next += cooldown;
            back = true;
        }
        if what == turn {
            let new = long(at);
            next = at + (next - at) * new / cooldown.max(1);
            cooldown = new;
        }
        if what == pressed {
            let just_back = out > 0 && next - at <= cooldown / 8;
            if out == 0 || out >= uses || just_back {
                next = at + cooldown;
            }
            if !just_back {
                out = (out + 1).min(uses);
            }
            back = false;
        }
    }
    (if out > 0 && !back { u32::try_from(next).unwrap_or(0) } else { 0 }, out)
}

/// [`OPCODE_USES`]: the skill, how many uses are there, and how long until the next (ms).
fn parse_uses(p: &[u8]) -> Option<(u32, u8, u32)> {
    let flags = *p.first()?;
    let skill = u32::from_le_bytes(p.get(1..5)?.try_into().ok()?);
    let mut i = 5 + usize::from(flags & 1);
    let left = if flags & 1 != 0 { *p.get(5)? } else { 0 };
    let ms = if flags & 2 != 0 { u32::try_from(read_varint(p, &mut i)?).ok()? } else { 0 };
    Some((skill, left, ms))
}

/// Effects that say a player has just used a skill, by the skill's family (an effect's first
/// four digits) and the effect's part (its last two): what a skill puts on its own caster
/// alone, as it's cast. Read off our recordings (27 of them, 2026-12-30), for skills of 15 s
/// and more: every time one of these was put on anyone in view (`0x382a`, 10 times at least
/// each), it was by themselves (but for [`PLAIN_SALVATION`], seen since), and 98 % and more of
/// each had their cast of the skill beside it. What isn't here can't say who used it: Nezekan's
/// Shield lands on the whole party, and Ruinous Blow's comes again while the skill's still
/// cooling. Those of skills with charges are here too: nobody
/// else's charges are said any more, by a cast either (see [`CastCooldowns::pressed`]).
const OWN_CAST_EFFECTS: [(u32, u32); 34] = [
    (1111, 1),  // Focused Block
    (1119, 71), // Leaping Slam
    (1125, 1),  // Zikel's Blessing
    (1139, 81), // Rage Burst
    (1140, 1),  // Lunge Stance
    (1207, 71), // Doom Shield
    (1211, 1),  // Shield of Protection
    (1223, 1),  // Noble Armor
    (1231, 71), // Empyrean Lord's Punishment
    (1235, 1),  // Warding Strike (but see OTHERS_TOO)
    (1245, 1),  // Battlefield Banner
    (1308, 1),  // Evasion Stance
    (1331, 1),  // Illusive Clone
    (1339, 1),  // Swift Contract
    (1422, 1),  // Bow of Blessing
    (1431, 1),  // Vaizel's Authority
    (1438, 1),  // Supporting Fire
    (1511, 1),  // Winter's Shackles
    (1516, 1),  // Steel Barrier
    (1531, 1),  // Wish of Concentration
    (1540, 1),  // Element Enhancement
    (1637, 2),  // Flame Blessing
    (1637, 3),
    (1637, 4),
    (1637, 5),
    (1716, 1),  // Benevolence
    (1727, 1),  // Salvation
    (1740, 71), // Earth Punishment
    (1743, 1),  // Prayer of Amplification
    (1744, 1),  // Noble Aura
    (1814, 1),  // Focused Defense
    (1825, 1),  // Power of the Storm
    (1829, 71), // Spinning Strike
    (1842, 1),  // Guardian Blessing
];

/// The one effect that looks like its neighbours in [`OWN_CAST_EFFECTS`] and isn't: Warding
/// Strike's with its fifth specialty goes to the others in the party (143 of 143).
const OTHERS_TOO: u32 = 123_500_501;

/// Salvation's effect without a specialty of its own: a Cleric's own as they use it, and with
/// its third specialty another member's too, who hasn't used anything. (Both seen: 3 times
/// their own, 2026-12-18; once another's, 50 ms before the Cleric's, 2027-01-01.)
const PLAIN_SALVATION: u32 = 172_700_001;
const SALVATION: u32 = 17_270_000;

/// Another member's [`PLAIN_SALVATION`] and the Salvation it came of are within this long of
/// each other.
const GIVEN_WITHIN_US: u64 = 500_000;

/// A cast and its effect come within this long of each other (0.4 s at most in our
/// recordings, either one first).
const SAME_USE_US: u64 = 2_000_000;

/// An effect that comes before its cast does so by less than this (0.4 s at most, and twice in
/// 1,294: else the cast is first).
const EFFECT_FIRST_US: u64 = 500_000;

/// A cast and what the game says of its cooldown ([`OPCODE_PARTY_COOLDOWN`]) come within this
/// long of each other (2.06 s at most in our recordings).
const TOLD_WITHIN_US: u64 = 5_000_000;

/// The skill (as cast) that whoever `effect` was just put on has used, when it says so (see
/// [`OWN_CAST_EFFECTS`]).
pub fn cast_behind(effect: u32) -> Option<u32> {
    (effect != OTHERS_TOO && OWN_CAST_EFFECTS.contains(&(effect / 100_000, effect % 100))).then_some(effect / 10)
}

/// `0x920e` with one effect: who it's on, and the effect.
pub fn parse_party_effect(p: &[u8]) -> Option<(u64, u32)> {
    let mut i = 0;
    let who = read_varint(p, &mut i)?;
    if read_varint(p, &mut i)? != 1 {
        return None;
    }
    Some((who, u32::from_le_bytes(p.get(i..i + 4)?.try_into().ok()?)))
}

/// `0x9321`: who, their skill, and how long until they can use it again (ms).
pub fn parse_party_cooldown(p: &[u8]) -> Option<(u64, u32, u32)> {
    let mut i = 1;
    if *p.first()? != 1 {
        return None;
    }
    let who = read_varint(p, &mut i)?;
    let skill = u32::from_le_bytes(p.get(i..i + 4)?.try_into().ok()?);
    i += 4;
    Some((who, skill, u32::try_from(read_varint(p, &mut i)?).ok()?))
}

/// A player's skill, as last used.
#[derive(Debug, Clone, Default)]
struct Used {
    /// As cast, or as its effect has it while no cast has been seen: an effect's ID often
    /// leaves out the specialties.
    skill: u32,
    used_us: u64,
    /// When it was last seen cast (0: never, only its effect).
    cast_us: u64,
    /// When its cooldown ends; of one with several uses, when the next comes back.
    ends_us: u64,
    /// The longest cooldown it has come with, and the last (0: it has never come with one).
    duration_ms: u32,
    last_ms: u32,
    /// How many uses they have ([`uses_of`], or as its casts said). None: one, or that isn't
    /// known, as only its plain effect has been seen.
    uses: Option<u8>,
    /// Where the game says how many uses are left (yours): how many are still to come back, and
    /// whether one has since the last press.
    out: u8,
    back: bool,
    /// Where it doesn't (anyone else's): when each of its uses was, the oldest first, since they
    /// last were all back, of a skill that can have several ([`uses_running`]).
    presses: Vec<u64>,
    /// What Power of the Storm took off its cooldown as it was last used ([`storm_takes`]), and
    /// what has been taken off it since ([`SHORTENS`], ms; all there is: reset).
    storm: u32,
    cut_ms: u32,
    /// The shortest times between two casts of it seen lately, of a [`STEADY`] skill, the oldest
    /// first ([`less_of`]).
    gaps: Vec<Gap>,
}

impl Used {
    /// The uses that have come back by now, where the game said how many were out: one as the
    /// clock ends, which then starts over for the next. (It says so itself just then,
    /// [`OPCODE_USES`]: this only has it in time.)
    fn come_back(&mut self, now_us: u64) {
        while self.out > 0 && self.ends_us <= now_us {
            self.out -= 1;
            self.back = true;
            self.ends_us += if self.out > 0 { u64::from(self.duration_ms) * 1000 } else { 0 };
        }
    }

    /// It's cast again: how soon after the last time, kept while that's among the shortest since.
    /// (Only from a cast to a cast: an effect doesn't say how it was cast. Nor after a reset.)
    fn gap(&mut self, ts_us: u64) {
        let (unseen, reset) = (self.cast_us == 0 || self.cast_us != self.used_us, self.cut_ms == u32::MAX);
        if unseen || reset || ts_us < self.cast_us || !STEADY.contains(&base(self.skill)) {
            return;
        }
        let ms = u32::try_from((ts_us - self.cast_us) / 1000).unwrap_or(u32::MAX).saturating_add(self.cut_ms);
        self.gaps.push(Gap { skill: self.skill, storm: self.storm, ms, from_us: self.cast_us, at_us: ts_us });
        let all = std::mem::take(&mut self.gaps);
        let as_short = |g: &Gap, later: &[Gap]| later.iter().filter(|l| l.skill == g.skill && l.storm == g.storm && l.ms <= g.ms).count();
        let counts = all.iter().enumerate().filter(|(i, g)| g.lately(ts_us) && as_short(g, &all[i + 1..]) < GAPS_KEPT);
        self.gaps = counts.map(|(_, g)| *g).collect();
    }
}

/// The cooldowns of everyone's skills, for the party cooldowns. Your own casts say how long
/// they are, and the game tells you as they change. Of the others' the game says only that
/// they were cast: since the evening of 2026-12-30 everyone else's cast (`0x3802`) comes with
/// a cooldown of 0 and no charges, where it used to say both (299 casts recorded by their
/// caster and by another player, 2027-01-01: 28 say one to their caster, none to the other).
/// So for them a press starts it ([`CastCooldowns::pressed`]), out of view what their skill
/// put on them does ([`cast_behind`]), and how long it is the game's data has to say
/// ([`DataLength`]), with what their presses ([`less_of`]), a Power of the Storm on them
/// ([`CastCooldowns::effect_on`]) and their hits ([`CastCooldowns::hit_with`]) show is off it.
#[derive(Debug, Default)]
pub struct CastCooldowns {
    /// (caster, base skill) -> its last use.
    by_cast: HashMap<(u64, u32), Used>,
    /// The last Salvation known to be its user's own: when, and whose.
    salvation: Option<(u64, u64)>,
    /// The last one counted by [`PLAIN_SALVATION`] alone: when, whose, and their last use
    /// before it, for when it turns out to have been given to them.
    unsure: Option<(u64, u64, Option<Used>)>,
    /// The Power of the Storms seen on each player, the oldest first.
    storms: HashMap<u64, Vec<Storm>>,
}

/// One of a player's skills: ready (`remaining_ms` 0) or how long left.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct CasterCooldown {
    pub entity: u64,
    pub skill: u32,
    pub remaining_ms: u32,
    /// The longest cooldown it has been cast with (0: see `since_ms`).
    pub duration_ms: u32,
    /// Used so long ago, and how long its cooldown is has never been said (as with anyone
    /// but you), so `remaining_ms` is 0 too. The game's data has to say.
    pub since_ms: Option<u32>,
    /// Of a skill its player has several uses of: how many are still to come back. Until the
    /// first of them is, since the last press, `remaining_ms` is its time, and then 0.
    pub running: u8,
    /// With `since_ms`, of a skill that can have several uses: how many they have (None: not
    /// known), and how long ago each was (ms, the oldest first), for [`uses_running`].
    pub uses: Option<u8>,
    pub presses: Vec<u32>,
    /// With `since_ms`: what Power of the Storm took off it as it was last used, in thousandths,
    /// and what their hits have since (ms).
    pub storm: u32,
    pub cut_ms: u32,
    /// With `presses`: when a Power of the Storm was on them, the oldest first.
    pub storms: Vec<StormSpan>,
    /// How soon they've cast it again ([`less_of`]).
    pub gaps: Vec<Gap>,
    /// When it was last used, and the cooldown it last came with (0: none seen).
    pub used_us: u64,
    pub last_ms: u32,
}

impl CasterCooldown {
    /// The same skill of the same player, known under two entities: the later use counts,
    /// whatever is left of the other. One whose length was never said is as long as the
    /// other's last.
    pub fn with(self, other: Self) -> Self {
        let (mut later, earlier) = if other.used_us > self.used_us { (other, self) } else { (self, other) };
        if let (Some(since), true) = (later.since_ms, earlier.last_ms > 0) {
            later.since_ms = None;
            later.last_ms = earlier.last_ms;
            later.remaining_ms = earlier.last_ms.saturating_sub(since);
        }
        later.duration_ms = later.duration_ms.max(earlier.duration_ms);
        // The uses under either are theirs, as many as the later cast says they have.
        if later.uses.is_none() && earlier.uses.is_some() {
            later.uses = earlier.uses;
            later.skill = earlier.skill;
        }
        later.presses.extend(earlier.presses);
        later.presses.sort_unstable_by_key(|ago| std::cmp::Reverse(*ago));
        later.storms.extend(earlier.storms);
        later.gaps.extend(earlier.gaps);
        later
    }

    /// Its time left, how long the cooldown running is in all, and of one with several uses how
    /// many are still to come back. One whose length was never said (anyone's but yours) is as
    /// long as the game's `data` has it (None: it has none) at the skill's first level where
    /// levels shorten it, less the specialties its cast shows ([`DataLength::as_cast`]), what its
    /// player has `less` of every cooldown ([`less_of`], thousandths), and the storm's part: others'
    /// levels aren't told, and it's better called ready late than while it's cooling. (Defiance,
    /// 60 s at first and 21 s at last, was 38 to 57 s for 67 of the 71 players seen using it while
    /// their casts still said.)
    /// Theirs are counted from their presses, up to as many as their casts say they have. While
    /// none has been seen (only the skill's plain effect, out of view) that isn't known: then it's
    /// cooling from the last press, with no count, as nobody is called ready on a guess.
    pub fn timed(&self, data: Option<&DataLength>, less: u32) -> Option<(u32, u32, u8)> {
        let Some(since) = self.since_ms else { return Some((self.remaining_ms, self.duration_ms, self.running)) };
        let of = data?.as_cast(self.skill);
        let long = |storm: u32| shortened(of, less + storm);
        let Some(uses) = self.uses.filter(|uses| *uses > 1) else {
            let long = long(self.storm);
            return Some((long.saturating_sub(since).saturating_sub(self.cut_ms), long, 0));
        };
        let (left, running) = uses_running(&self.presses, uses, long, &self.storms);
        let on = self.storms.iter().filter(|s| s.to_ms.is_none()).map(|s| s.takes).max().unwrap_or(0);
        Some((left, long(on), running))
    }
}

impl CastCooldowns {
    /// A cast that says its cooldown (one under [`PARTY_SHORTEST_MS`] isn't kept). `charges`:
    /// a skill's that has them, how many are left and how long until the next.
    pub fn cast(&mut self, ts_us: u64, caster: u64, skill: u32, cooldown_ms: u32, charges: Option<(u8, u32)>) {
        let ms = cooldown_ms.max(charges.map_or(0, |(_, recharge)| recharge));
        if ms < PARTY_SHORTEST_MS && charges.is_none() {
            return;
        }
        let (longest, had) = self.by_cast.get(&(caster, base(skill))).map_or((0, None), |e| (e.duration_ms, e.uses));
        let ends_us = ts_us + u64::from(ms) * 1000;
        // (One's just been used, so there's one more than are left at the least.)
        let uses = charges.map(|(left, _)| uses_of(skill).or(had).unwrap_or(1).max(left.saturating_add(1)));
        let out = uses.zip(charges).map_or(0, |(uses, (left, _))| uses - left);
        let used = Used { skill, used_us: ts_us, cast_us: ts_us, ends_us, duration_ms: longest.max(ms), last_ms: ms, uses: uses.or(uses_of(skill)), out, ..Used::default() };
        self.by_cast.insert((caster, base(skill)), used);
        if base(skill) == SALVATION {
            self.salvation_by(ts_us, caster);
        }
    }

    /// Someone else's press of a skill, which says no cooldown: it starts again, as long as it
    /// last was, if that was ever said. While one still runs as well: the time it runs by is
    /// the data's, longer than most players' until their presses have shown how much
    /// ([`less_of`]). One with several uses has one fewer ([`uses_running`]).
    pub fn pressed(&mut self, ts_us: u64, caster: u64, skill: u32) {
        self.starts(ts_us, caster, skill, true);
        if base(skill) == SALVATION {
            self.salvation_by(ts_us, caster);
        }
    }

    /// A use of someone else's: `cast`, or else told by its effect.
    fn starts(&mut self, ts_us: u64, caster: u64, skill: u32, cast: bool) {
        // (Any from later than this are from before the PC's clock was put back.)
        if let Some(storms) = self.storms.get_mut(&caster) {
            storms.retain(|s| s.from_us <= ts_us);
        }
        let storm = self.storm_on(ts_us, caster);
        let e = self.by_cast.entry((caster, base(skill))).or_default();
        if cast {
            e.gap(ts_us);
        }
        (e.storm, e.cut_ms) = (storm, 0);
        if let Some(uses) = uses_of(skill) {
            // (Its effect came a moment before it: one use.)
            if !(cast && e.used_us != e.cast_us && ts_us.abs_diff(e.used_us) < EFFECT_FIRST_US) {
                // (Any later than this one are from before the PC's clock was put back.)
                e.presses.retain(|at| *at <= ts_us);
                if e.presses.last().is_some_and(|at| ts_us.saturating_sub(*at) >= ALL_BACK_US) {
                    e.presses.clear();
                }
                if e.presses.len() >= PRESSES_KEPT {
                    e.presses.remove(0);
                }
                e.presses.push(ts_us);
            }
            // An effect with a specialty in its ID says there are several; a plain one, nothing.
            if cast || (e.cast_us == 0 && uses > 1) {
                e.uses = Some(uses);
            }
        }
        if cast || e.cast_us == 0 {
            e.skill = skill;
        }
        if cast {
            e.cast_us = ts_us;
        }
        e.used_us = ts_us;
        e.ends_us = ts_us + u64::from(e.last_ms) * 1000;
        e.out = 0;
    }

    /// Somebody else's cast, whatever it is: a hit of theirs that takes time off a cooldown of their
    /// own ([`SHORTENS`]) or ends two ([`RESETS_TWO`]), or Wish of Concentration, which takes some off
    /// several. After [`CastCooldowns::pressed`], which starts the wish's own.
    pub fn hit_with(&mut self, caster: u64, skill: u32) {
        let mut off = |skill: u32, ms: u32| {
            if let Some(e) = self.by_cast.get_mut(&(caster, skill)) {
                e.cut_ms = e.cut_ms.saturating_add(ms);
            }
        };
        if let Some((_, of, ms)) = SHORTENS.iter().find(|(hit, ..)| *hit == skill) {
            off(*of, *ms);
        }
        if skill == RESETS_TWO {
            TWO_RESET.iter().for_each(|of| off(*of, u32::MAX));
        }
        let chosen = skill % 10_000;
        if base(skill) == WISH && chosen.is_multiple_of(10) && [chosen / 1000, chosen / 100 % 10, chosen / 10 % 10].contains(&5) {
            WISH_SHORTENS.iter().for_each(|of| off(*of, WISH_TAKES_MS));
        }
    }

    /// An effect on somebody, put on or still there (`0x382a`, `0x382b`): a Power of the Storm
    /// starts, or lasts longer. One on a player who has another's is the same application with the
    /// other's effect, source and end from then on.
    pub fn effect_on(&mut self, ts_us: u64, on: u64, e: &Effect) {
        let Some(takes) = storm_takes(e.effect) else { return };
        let all = self.storms.entry(on).or_default();
        all.retain(|s| s.to_us.saturating_add(STORMS_KEPT_US) > ts_us);
        if let Some(s) = all.iter_mut().find(|s| s.instance == e.instance && s.to_us > ts_us) {
            if s.takes == takes {
                s.to_us = s.to_us.saturating_add(e.time_ms.saturating_sub(s.ends_ms).saturating_mul(1000));
                s.ends_ms = e.time_ms;
                return;
            }
            s.to_us = ts_us;
        }
        all.push(Storm { instance: e.instance, takes, from_us: ts_us, to_us: ts_us + u64::from(e.duration_ms) * 1000, ends_ms: e.time_ms });
    }

    /// Effects taken off somebody (`0x382c`), or run out.
    pub fn effects_off(&mut self, ts_us: u64, on: u64, instances: &[u64]) {
        for s in self.storms.get_mut(&on).into_iter().flatten().filter(|s| s.to_us > ts_us && instances.contains(&s.instance)) {
            s.to_us = ts_us;
        }
    }

    /// What Power of the Storm takes off a cooldown somebody starts now.
    fn storm_on(&self, ts_us: u64, who: u64) -> u32 {
        self.storms.get(&who).into_iter().flatten().filter(|s| s.from_us <= ts_us && ts_us < s.to_us).map(|s| s.takes).max().unwrap_or(0)
    }

    /// A party member's cooldown as the game tells it ([`OPCODE_PARTY_COOLDOWN`]), just after
    /// they used the skill: how long is left, and by when that was how long it is.
    pub fn told(&mut self, ts_us: u64, who: u64, skill: u32, left_ms: u32) {
        let e = self.by_cast.entry((who, base(skill))).or_insert(Used { skill, ..Used::default() });
        if e.used_us == 0 || ts_us.saturating_sub(e.used_us) > TOLD_WITHIN_US {
            // Out of view: used just now.
            e.used_us = ts_us;
        }
        e.last_ms = left_ms.saturating_add((ts_us.saturating_sub(e.used_us) / 1000) as u32);
        e.duration_ms = e.duration_ms.max(e.last_ms);
        e.ends_us = ts_us + u64::from(left_ms) * 1000;
    }

    /// Your own cooldowns changing (`0x3847`): resets, reductions, and those running when the
    /// game first tells you.
    pub fn changed(&mut self, ts_us: u64, me: u64, payload: &[u8]) {
        for (skill, ms) in parse_changes(payload).into_iter().filter(|(s, _)| crate::classes::class_code_of_skill(*s).is_some()) {
            let key = (me, base(skill));
            if ms == 0 {
                // Ready again. (One never seen used is no use of it.)
                if let Some(e) = self.by_cast.get_mut(&key) {
                    e.ends_us = ts_us;
                    e.out = 0;
                }
                continue;
            }
            let e = self.by_cast.entry(key).or_insert(Used { skill, used_us: ts_us, ..Used::default() });
            e.duration_ms = e.duration_ms.max(ms);
            // (Of one with several uses, until the next.)
            e.ends_us = ts_us + u64::from(ms) * 1000;
        }
    }

    /// Your uses of a skill that has several, as the game tells them ([`OPCODE_USES`]): one is
    /// back, with the next on its way or all there, or the next one's time has changed. One
    /// you've not been seen using isn't listed for it.
    pub fn uses_changed(&mut self, ts_us: u64, me: u64, payload: &[u8]) {
        // (Neither: none there and no time left, said once, 0.1 s before one was back.)
        let Some((skill, left, ms)) = parse_uses(payload).filter(|(_, left, ms)| *left > 0 || *ms > 0) else { return };
        let Some(e) = self.by_cast.get_mut(&(me, base(skill))) else { return };
        e.come_back(ts_us);
        let uses = e.uses.unwrap_or(1).max(left.saturating_add(u8::from(ms > 0)));
        let out = if ms > 0 { uses - left } else { 0 };
        // (As many as there were: only the time has changed.)
        if out != e.out {
            e.back = out < e.out;
        }
        e.uses = Some(uses);
        e.out = out;
        e.ends_us = ts_us + u64::from(ms) * 1000;
        e.duration_ms = e.duration_ms.max(ms);
    }

    /// An effect put on a party member, `who`: when it says they've just used a skill (see
    /// [`cast_behind`]) and their cast wasn't seen, its cooldown starts, as long as it was
    /// last time. (Still cooling, it had been reset, which the game says to nobody else:
    /// every one of these effects that came with its wearer in view, 1,074 in our recordings,
    /// had their cast beside it, so one without is a use out of view.)
    pub fn party_effect(&mut self, ts_us: u64, who: u64, effect: u32) {
        let Some(skill) = cast_behind(effect) else { return };
        let last = self.by_cast.get(&(who, base(skill))).cloned();
        // (One effect a use, so after another that came with no cast, it's another use of a
        // skill that can have several.)
        let same_use = |e: &Used| ts_us.abs_diff(e.used_us) < SAME_USE_US && (e.cast_us == e.used_us || most_uses(skill) == 1);
        if last.as_ref().is_some_and(same_use) {
            return;
        }
        if effect == PLAIN_SALVATION {
            match self.salvation.filter(|(at, _)| ts_us.saturating_sub(*at) <= GIVEN_WITHIN_US) {
                Some((_, by)) if by != who => return,
                Some(_) => {}
                None => self.unsure = Some((ts_us, who, last)),
            }
        }
        self.starts(ts_us, who, skill, false);
    }

    /// An effect put on anyone, you too, and who by if that's said (`0x382a`, in view): whose
    /// Salvation it is, if it's one's. To be told before [`CastCooldowns::party_effect`].
    pub fn put_on(&mut self, ts_us: u64, on: u64, effect: u32, by: Option<u64>) {
        if cast_behind(effect).is_some_and(|s| base(s) == SALVATION) {
            // (Only the plain one is ever given: one with a specialty is its wearer's own.)
            if let Some(by) = by.or((effect != PLAIN_SALVATION).then_some(on)) {
                self.salvation_by(ts_us, by);
            }
        }
    }

    /// `by` has used Salvation, for certain: one counted for somebody else a moment ago, by its
    /// plain effect alone, was given to them by it, so it's taken back.
    fn salvation_by(&mut self, ts_us: u64, by: u64) {
        self.salvation = Some((ts_us, by));
        let Some((at, who, before)) = self.unsure.take() else { return };
        if who != by && ts_us.saturating_sub(at) <= GIVEN_WITHIN_US {
            match before {
                Some(e) => self.by_cast.insert((who, SALVATION), e),
                None => self.by_cast.remove(&(who, SALVATION)),
            };
        }
    }

    /// The skills of those `keep` lets through, by caster then longest cooldown first.
    pub fn of(&self, now_us: u64, keep: impl Fn(u64) -> bool) -> Vec<CasterCooldown> {
        let ago = |at: u64| u32::try_from(now_us.saturating_sub(at) / 1000).unwrap_or(u32::MAX);
        let span = |s: &Storm| StormSpan { takes: s.takes, from_ms: ago(s.from_us), to_ms: (s.to_us <= now_us).then(|| ago(s.to_us)) };
        let mut out: Vec<CasterCooldown> = self
            .by_cast
            .iter()
            .filter(|((caster, _), _)| keep(*caster))
            .map(|((caster, _), c)| {
                let mut c = c.clone();
                c.come_back(now_us);
                (*caster, c)
            })
            .map(|(entity, c)| CasterCooldown {
                entity,
                skill: c.skill,
                remaining_ms: if c.out > 0 && c.back { 0 } else { (c.ends_us.saturating_sub(now_us) / 1000) as u32 },
                duration_ms: c.duration_ms,
                since_ms: (c.duration_ms == 0).then(|| ago(c.used_us)),
                // (One use: it's cooling or it isn't, and there's nothing to count.)
                running: if c.uses.is_some_and(|uses| uses > 1) { c.out } else { 0 },
                uses: c.uses,
                presses: c.presses.iter().map(|at| ago(*at)).collect(),
                storm: c.storm,
                cut_ms: c.cut_ms,
                storms: if c.presses.is_empty() { Vec::new() } else { self.storms.get(&entity).into_iter().flatten().filter(|s| s.from_us <= now_us).map(span).collect() },
                gaps: c.gaps.into_iter().filter(|g| g.lately(now_us)).collect(),
                used_us: c.used_us,
                last_ms: c.last_ms,
            })
            .collect();
        out.sort_by_key(|c| (c.entity, std::cmp::Reverse(c.duration_ms), c.skill));
        out
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
    }

    const S: u64 = 1_000_000;

    /// A cast by `caster` of `skill` with a cooldown, as `0x3802` lays it out (no target
    /// position, attack speed 0).
    fn cast_of(caster: u64, skill: u32, cooldown_ms: u32) -> Vec<u8> {
        use crate::protocol::tests::encode_varint;
        let mut p = encode_varint(caster);
        p.push(0);
        p.extend(skill.to_le_bytes());
        p.extend([1, 0]);
        p.extend(encode_varint(caster));
        p.extend(0f32.to_le_bytes());
        p.extend([0, 0]);
        p.extend(encode_varint(u64::from(cooldown_ms)));
        p
    }

    #[test]
    fn a_brawlers_rampage_form_is_its_skills_cooldown() {
        let me = Some(700);
        let mut c = Cooldowns::default();
        // Ascending Blow cast in Rampage (family 1915): the cooldown of Ascending Blow
        // (1916), shown as what was cast.
        c.feed(S, OPCODE_CAST, &cast_of(700, 19_150_240, 9_250), me);
        assert_eq!(c.active(S).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(19_150_240, 9_250)]);
        assert_eq!(c.cast_skills().collect::<Vec<_>>(), [19_160_000]);
        assert_eq!(base(c.active(S)[0].skill), 19_160_000);
        // Cast again out of Rampage: the same cooldown, not a second one.
        c.feed(12 * S, OPCODE_CAST, &cast_of(700, 19_160_240, 30_000), me);
        assert_eq!(c.active(12 * S).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(19_160_240, 30_000)]);
        // Everyone's casts, for the party window: one skill a caster, too.
        let mut all = CastCooldowns::default();
        all.cast(S, 9, 19_280_030, 84_150, None);
        all.cast(S, 9, 19_150_240, 25_000, None);
        all.cast(2 * S, 9, 19_160_240, 30_000, None);
        assert_eq!(all.of(2 * S, |_| true).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(19_280_030, 83_150), (19_160_240, 30_000)]);
    }

    #[test]
    fn casts_start_cooldowns_and_updates_change_them() {
        let mut c = Cooldowns::default();
        // Your Recuperation (11792): one charge left, the next back in 14.4 s.
        c.feed(S, OPCODE_CAST, &hex("90 5c 0c b8 7d 14 01 92 00 90 5c 8b 70 e9 c2 96 56 01 00 01 c0 70"), Some(11792));
        let r = &c.active(S)[0];
        assert_eq!((r.skill, r.remaining_ms, r.charges), (18_120_120, 14_400, Some(1)));
        // Someone else's cast doesn't count.
        c.feed(S, OPCODE_CAST, &hex("90 5c 0c b8 7d 14 01 92 00 90 5c 8b 70 e9 c2 96 56 01 00 01 c0 70"), Some(3199));
        assert_eq!(c.active(S).len(), 1);
        // From the Vakron capture: skill 18290000 has 18.05 s left.
        c.feed(2 * S, OPCODE_COOLDOWN, &hex("01 50 15 17 01 82 8d 01"), Some(11792));
        let v = c.active(2 * S);
        assert_eq!(v.iter().map(|c| (c.skill, c.remaining_ms)).collect::<Vec<_>>(), [(18_120_120, 13_400), (18_290_000, 18_050)]);
        // Ready again.
        c.feed(3 * S, OPCODE_COOLDOWN, &hex("01 50 15 17 01 00"), Some(11792));
        assert_eq!(c.active(3 * S).len(), 1);
        assert!(c.active(20 * S).is_empty());
    }

    /// From a Sorcerer's capture (2026-11-30, entity 560): the cast that starts the
    /// cooldown, then the skill's later part as a cast of its own with none.
    #[test]
    fn a_skills_later_parts_dont_end_its_cooldown() {
        let me = Some(560);
        let mut c = Cooldowns::default();
        // Hellfire: 42.4 s; its hits follow 0.2 s and 0.36 s on, as casts with no cooldown.
        c.feed(S, OPCODE_CAST, &hex("b0 04 00 9b cc e5 00 01 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 a0 cb 02"), me);
        assert_eq!(c.active(S).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(15_060_123, 42_400)]);
        c.feed(S + 200_000, OPCODE_CAST, &hex("b0 04 00 3d cc e5 00 02 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 00"), me);
        c.feed(S + 360_000, OPCODE_CAST, &hex("b0 04 00 3d cc e5 00 06 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 00"), me);
        assert_eq!(c.active(S + 400_000).iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(15_060_123, 42_000)]);
        // Delayed Explosion: 18.85 s; its blast comes 4.4 s on.
        c.feed(10 * S, OPCODE_CAST, &hex("b0 04 00 d4 c3 e9 00 43 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 ce 6a 01 a2 93 01"), me);
        c.feed(10 * S + 4_440_000, OPCODE_CAST, &hex("b0 04 00 c7 c3 e9 00 63 00 f6 dc 01 89 c8 29 43 ce 6a 01 00"), me);
        let now = c.active(15 * S);
        assert_eq!(now.iter().map(|v| (v.skill, v.remaining_ms)).collect::<Vec<_>>(), [(15_320_020, 13_850), (15_060_123, 28_400)]);
        // A cooldown message still ends one (a reset), and it runs out by itself.
        c.feed(16 * S, OPCODE_COOLDOWN, &hex("01 20 cc e5 00 00"), me);
        assert_eq!(c.active(16 * S).iter().map(|v| v.skill).collect::<Vec<_>>(), [15_320_020]);
        assert!(c.active(30 * S).is_empty());
        // A skill with no cooldown at all isn't one that's cooling.
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_CAST, &hex("b0 04 00 3d cc e5 00 02 02 f6 dc 01 89 c8 29 43 a5 ad 95 c7 bc b3 00 c8 00 ed 0d 47 e6 62 01 00"), me);
        assert!(c.active(S).is_empty());
    }

    #[test]
    fn a_charge_let_go_starts_its_cooldown() {
        let mut c = Cooldowns::default();
        // You (11792) let go of a charged skill: 12 s.
        let mut p = vec![0x90, 0x5c, 0, 0];
        p.extend(14_300_000u32.to_le_bytes());
        p.extend([0xe0, 0x5d]);
        c.feed(S, OPCODE_CHARGE_STOP, &p, Some(11792));
        assert_eq!(c.active(S)[0].remaining_ms, 12_000);
        // Someone else's doesn't count.
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_CHARGE_STOP, &p, Some(3199));
        assert!(c.active(S).is_empty());
    }

    #[test]
    fn your_skill_list() {
        // Entering Vakron Sky Island: a Chanter's 30 skills.
        let p = hex(include_str!("../testdata/skill-list.hex"));
        let skills = parse_skill_list(&p);
        assert_eq!(skills.len(), 30);
        assert!(skills.iter().all(|s| s / 1_000_000 == 18 && s % 10_000 == 0));
        assert!(skills.contains(&18_120_000) && skills.contains(&18_290_000));
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_SKILL_LIST, &p, None);
        assert_eq!(c.known(), &skills[..]);
        assert!(parse_skill_list(&[0, 1, 2]).is_empty());
    }

    #[test]
    fn stigmas_put_on_and_taken_off_change_the_list() {
        // A Chanter in the skill window, no loadout switch: Guardian Blessing reset, then
        // Marchutan's Wrath specced, then unspecced, then Guardian Blessing specced again.
        const BLESSING: u32 = 18_420_000;
        const WRATH: u32 = 18_330_000;
        const SPRINT: u32 = 18_160_000;
        let off_blessing = hex("00 00 02 20 11 19 01 01 20 11 19 01 00 01 02 0f 00");
        let on_wrath = hex("90 b1 17 01 05 01 9a b1 17 01 02 a4 b1 17 01 03 ae b1 17 01 04 b8 b1 17 01 05 00 00 00 00");
        let off_wrath = hex("00 00 02 90 b1 17 01 01 90 b1 17 01 00 01 02 0f 00");
        let on_blessing = hex("20 11 19 01 05 01 2a 11 19 01 02 34 11 19 01 03 3e 11 19 01 04 48 11 19 01 05 00 00 00 00");

        let mut c = Cooldowns::default();
        // Before any skill list, a stigma alone isn't taken for your skills.
        c.feed(S, OPCODE_STIGMA_ON, &on_wrath, None);
        assert!(c.known().is_empty());
        c.feed(S, OPCODE_SKILL_LIST, &hex(include_str!("../testdata/skill-list-stigma-swap.hex")), None);
        assert!(c.known().contains(&BLESSING) && c.known().contains(&SPRINT) && !c.known().contains(&WRATH));
        let others = c.known().len();
        c.feed(S, OPCODE_STIGMA_OFF, &off_blessing, None);
        assert!(!c.known().contains(&BLESSING));
        c.feed(S, OPCODE_STIGMA_ON, &on_wrath, None);
        assert!(c.known().contains(&WRATH));
        assert_eq!(c.known().len(), others);
        c.feed(S, OPCODE_STIGMA_OFF, &off_wrath, None);
        c.feed(S, OPCODE_STIGMA_ON, &on_blessing, None);
        c.feed(S, OPCODE_STIGMA_ON, &on_blessing, None);
        assert!(c.known().contains(&BLESSING) && c.known().contains(&SPRINT) && !c.known().contains(&WRATH));
        assert_eq!(c.known().len(), others);
        assert!(c.known().windows(2).all(|w| w[0] < w[1]));
        // Another class's skill (or something else) changes nothing.
        c.feed(S, OPCODE_STIGMA_ON, &hex("20 11 19 02 00"), None);
        c.feed(S, OPCODE_STIGMA_OFF, &hex("00 00"), None);
        assert_eq!(c.known().len(), others);
    }

    #[test]
    fn a_loadout_switch_sends_its_skills() {
        // Switching skill loadouts (a Chanter, loadouts 2 and 3): the list again, with that
        // loadout's stigmas and no others.
        let mut c = Cooldowns::default();
        c.feed(S, OPCODE_SKILL_LIST, &hex(include_str!("../testdata/skill-list-loadout2.hex")), None);
        // Impeding Authority, Power of the Storm, Marchutan's Wrath, Guardian Blessing.
        for stigma in [18_240_000, 18_250_000, 18_330_000, 18_420_000] {
            assert!(c.known().contains(&stigma), "{stigma}");
        }
        assert!(!c.known().contains(&18_160_000) && !c.known().contains(&18_140_000));
        c.feed(S, OPCODE_SKILL_LIST, &hex(include_str!("../testdata/skill-list-loadout3.hex")), None);
        // Focused Defense, Sprint Mantra, Undefeated Mantra, Guardian Blessing.
        for stigma in [18_140_000, 18_160_000, 18_190_000, 18_420_000] {
            assert!(c.known().contains(&stigma), "{stigma}");
        }
        assert!(!c.known().contains(&18_240_000) && !c.known().contains(&18_330_000));
    }

    #[test]
    fn party_members_long_cooldowns() {
        let mut c = CastCooldowns::default();
        // From Vakron: a Cleric's Summon Resurrection (112 s), a short skill (not kept).
        c.cast(S, 9268, 17_390_000, 111_950, None);
        c.cast(S, 9268, 17_060_000, 4_000, None);
        c.cast(2 * S, 4875, 12_450_000, 83_950, None);
        let v = c.of(60 * S, |e| e != 4875);
        assert_eq!(v, [CasterCooldown { entity: 9268, skill: 17_390_000, remaining_ms: 52_950, duration_ms: 111_950, used_us: S, last_ms: 111_950, ..Default::default() }]);
        // Ready again: still listed, with nothing left.
        assert_eq!(c.of(200 * S, |_| true)[1].remaining_ms, 0);
    }

    /// (skill, left, out of, since) of everyone's.
    fn all(c: &CastCooldowns, now_us: u64) -> Vec<(u32, u32, u32, Option<u32>)> {
        c.of(now_us, |_| true).iter().map(|v| (v.skill, v.remaining_ms, v.duration_ms, v.since_ms)).collect()
    }

    #[test]
    fn a_shorter_skills_cooldown_is_kept_and_its_parts_are_not() {
        let mut c = CastCooldowns::default();
        // An 8 s cast is kept (a picked skill can be one); a part's 0.6 s cuts nothing short.
        c.cast(S, 9, 12_300_000, 8_000, None);
        c.cast(2 * S, 9, 12_300_000, 600, None);
        assert_eq!(all(&c, 3 * S), [(12_300_000, 6_000, 8_000, None)]);
        // A skill with two uses: the next one's time, and how many are out.
        let mut c = CastCooldowns::default();
        let (one, two) = (|left| vec![(11_110_010, left, 18_000, None)], |n| vec![n]);
        c.cast(S, 9, 11_110_010, 0, Some((1, 18_000)));
        assert_eq!((all(&c, 2 * S), running(&c, 2 * S)), (one(17_000), two(1)));
        c.cast(3 * S, 9, 11_110_010, 0, Some((0, 16_000)));
        assert_eq!((all(&c, 4 * S), running(&c, 4 * S)), (one(15_000), two(2)));
        // One back: ready, with the other still out for a whole cooldown from then.
        assert_eq!((all(&c, 19 * S), running(&c, 19 * S)), (one(0), two(1)));
        assert_eq!((all(&c, 36 * S), running(&c, 36 * S)), (one(0), two(1)));
        assert_eq!((all(&c, 37 * S), running(&c, 37 * S)), (one(0), two(0)));
    }

    /// How many uses are out of everyone's skills, in the same order.
    fn running(c: &CastCooldowns, now_us: u64) -> Vec<u8> {
        c.of(now_us, |_| true).iter().map(|v| v.running).collect()
    }

    #[test]
    fn someone_elses_press_starts_a_cooldown_nobody_says() {
        let mut c = CastCooldowns::default();
        c.pressed(S, 9, 18_170_040);
        assert_eq!(all(&c, 6 * S), [(18_170_040, 0, 0, Some(5_000))]);
        // Again before the data's time is up: from there.
        c.pressed(21 * S, 9, 18_170_040);
        assert_eq!(all(&c, 22 * S), [(18_170_040, 0, 0, Some(1_000))]);
        // Its effect just after is the same use.
        c.pressed(30 * S, 9, 18_140_020);
        c.party_effect(30 * S + 300_000, 9, 181_400_201);
        assert_eq!(all(&c, 31 * S)[0], (18_140_020, 0, 0, Some(1_000)));
        // One whose length was said once is as long again.
        c.cast(40 * S, 9, 17_390_031, 67_600, None);
        c.pressed(200 * S, 9, 17_390_031);
        assert_eq!(all(&c, 210 * S)[0], (17_390_031, 57_600, 67_600, None));
    }

    #[test]
    fn a_casts_id_says_how_many_uses_there_are() {
        let all = |ids: &[u32]| ids.iter().map(|id| uses_of(*id)).collect::<Vec<_>>();
        // A stigma's has only the highest specialty: any at all has the first.
        for stigma in [11_110_000, 13_080_000, 18_140_000] {
            assert_eq!(all(&[stigma, stigma + 10, stigma + 20, stigma + 30, stigma + 40]), [1, 2, 2, 2, 2].map(Some), "{stigma}");
        }
        for stigma in [12_110_000, 19_350_000] {
            assert_eq!(all(&[stigma, stigma + 10, stigma + 30, stigma + 40]), [1, 2, 2, 3].map(Some), "{stigma}");
        }
        // The others' has every one chosen: Recuperation's first, Radiant Recovery's second.
        assert_eq!(all(&[18_120_000, 18_120_010, 18_120_140, 18_121_250, 18_120_240]), [1, 2, 2, 2, 1].map(Some));
        assert_eq!(all(&[17_120_000, 17_120_230, 17_122_350, 17_120_140]), [1, 2, 2, 1].map(Some));
        // Healing Touch has one, and nothing to say about it.
        assert_eq!((uses_of(18_170_040), most_uses(18_170_040)), (None, 1));
        assert_eq!([18_140_000, 12_110_010, 19_350_000, 17_120_000].map(most_uses), [2, 3, 3, 2]);
    }

    #[test]
    fn uses_come_back_one_at_a_time() {
        // A Chanter's own Focused Defense (2026-12-30), 17.4 s: pressed, again 6.9 s on and
        // again 22.25 s after that. Each time the game said so many left, the next in so long.
        let at = |now: u32, presses: &[u32]| uses_running(&presses.iter().map(|p| now - p).collect::<Vec<_>>(), 2, |_| 17_400, &[]);
        assert_eq!(at(0, &[0]), (17_400, 1));
        assert_eq!(at(6_900, &[0, 6_900]), (10_500, 2));
        assert_eq!(at(29_150, &[0, 6_900, 29_150]), (5_650, 2));
        // Between: the first one's time until it's back, then ready with the other still out for
        // a whole cooldown more, and then with none.
        assert_eq!((at(17_399, &[0, 6_900]), at(17_400, &[0, 6_900])), ((1, 2), (0, 1)));
        assert_eq!((at(34_799, &[0, 6_900]), at(34_800, &[0, 6_900])), ((0, 1), (0, 0)));
        // Used again with one out: the time of the one that was.
        assert_eq!((at(5_000, &[0]), at(20_000, &[0, 6_900, 20_000])), ((12_400, 1), (14_800, 2)));
        // Three uses at once: back one by one.
        assert_eq!([1_000, 21_000, 41_000, 61_000].map(|now| uses_running(&[now, now - 300, now - 600], 3, |_| 20_000, &[])), [(19_000, 3), (0, 2), (0, 1), (0, 0)]);
        // Pressed with none left: one was back before this said so, and the next one's clock
        // started by then.
        assert_eq!(at(15_000, &[0, 1_000, 15_000]), (17_400, 2));
        // Pressed as the time's nearly up: it was back already, and that one is out again.
        assert_eq!((at(15_226, &[0, 15_226]), at(15_224, &[0, 15_224])), ((17_400, 1), (2_176, 2)));
        // So a player with a use out that nobody saw, pressing each as it's back (Radiant
        // Recovery, 12 s in the data and 11.45 s theirs, 2026-10-18), isn't called ready.
        let pressed = [6_800, 18_400, 30_000, 41_400, 52_900, 64_500, 76_100];
        for now in (6_800..87_500).step_by(100) {
            let so_far: Vec<u32> = pressed.iter().filter(|p| **p <= now).map(|p| now - p).collect();
            assert!(uses_running(&so_far, 2, |_| 12_000, &[]).0 > 0, "{now}");
        }
        // One use is as ever: from the last press. Never used: there.
        assert_eq!(uses_running(&[30_000, 4_000], 1, |_| 20_000, &[]), (16_000, 1));
        assert_eq!(uses_running(&[], 2, |_| 20_000, &[]), (0, 0));
    }

    /// A Chanter's own Focused Defense, as the game told them (2027-01-01): 17.4 s a use, 13.4 s
    /// under their own Power of the Storm.
    #[test]
    fn a_storm_moves_the_clock_that_runs() {
        let long = |takes: u32| 20_000 - 20 * takes - 2_600;
        // Pressed at 0 and 2.248 s, one back at 17.4. The storm came at 25.299 s, and the game said
        // 7.25 s left 0.05 s after; it went with a death at 26.097, and it said 8.35. (It's told a
        // moment late, so this is within a tenth of a second.)
        let at = |now: u32| {
            let storm = StormSpan { takes: 200, from_ms: now.saturating_sub(25_299), to_ms: (now >= 26_097).then(|| now - 26_097) };
            let storms = if now >= 25_299 { vec![storm] } else { vec![] };
            let presses: Vec<u32> = [0, 2_248].into_iter().filter(|p| *p <= now).map(|p| now - p).collect();
            (uses_running(&presses, 2, long, &storms), presses)
        };
        assert_eq!([2_248, 17_399, 17_400, 25_298].map(|now| at(now).0), [(15_152, 2), (1, 2), (0, 1), (0, 1)]);
        // (Ready with one out, so its time isn't shown: a third press shows it.)
        let left = |now: u32| {
            let (_, mut presses) = at(now);
            presses.push(0);
            let storms = [StormSpan { takes: 200, from_ms: now - 25_299, to_ms: (now >= 26_097).then(|| now - 26_097) }];
            uses_running(&presses, 2, long, &storms)
        };
        assert_eq!((left(25_349), left(26_148)), ((7_266, 2), (8_412, 2)));
        // It was back at 34.497 s, as the game said: by this at 34.56.
        assert_eq!((at(34_559).0, at(34_560).0), ((0, 1), (0, 0)));
        // One over before the first press, and one given by another over the whole of it.
        assert_eq!(uses_running(&[5_000], 2, long, &[StormSpan { takes: 200, from_ms: 30_000, to_ms: Some(10_000) }]), (12_400, 1));
        assert_eq!(uses_running(&[5_000], 2, long, &[StormSpan { takes: 100, from_ms: 6_000, to_ms: None }]), (10_400, 1));
    }

    #[test]
    fn a_storm_is_seen_come_go_and_change_hands() {
        const OWN: u32 = 182_500_401;
        const GIVEN: u32 = 182_500_411;
        let effect = |instance, effect, duration_ms, time_ms| Effect { instance, effect, skill: None, source: 9, duration_ms, time_ms };
        let mut c = CastCooldowns::default();
        // Put on 5 s before the press, for 20 s: a tenth off it, and off none after.
        c.effect_on(5 * S, 9, &effect(1, GIVEN, 20_000, 1_020_000));
        c.pressed(10 * S, 9, 18_170_040);
        c.pressed(40 * S, 9, 18_250_040);
        let storms = |c: &CastCooldowns, now: u64| c.of(now, |_| true).iter().map(|v| (v.skill, v.storm)).collect::<std::collections::BTreeMap<_, _>>();
        assert_eq!(storms(&c, 41 * S), [(18_170_040, 100), (18_250_040, 0)].into());
        // Their own comes of it just after: that skill's own cooldown has none off.
        c.effect_on(40 * S + 50_000, 9, &effect(2, OWN, 20_000, 1_060_000));
        c.pressed(41 * S, 9, 18_170_040);
        assert_eq!(storms(&c, 41 * S), [(18_170_040, 200), (18_250_040, 0)].into());
        // Another Chanter's over it, as the same application: a tenth, until it ends.
        c.effect_on(45 * S, 9, &effect(2, GIVEN, 20_000, 1_065_000));
        c.pressed(46 * S, 9, 18_140_020);
        let spans = c.of(50 * S, |_| true).iter().find(|v| v.skill == 18_140_020).unwrap().storms.clone();
        let span = |takes, from_ms, to_ms| StormSpan { takes, from_ms, to_ms };
        assert_eq!(spans, [span(100, 45_000, Some(25_000)), span(200, 9_950, Some(5_000)), span(100, 5_000, None)]);
        // And another's yet: it ends later by as much as its end has moved. Then it's taken off.
        c.effect_on(50 * S, 9, &effect(2, GIVEN, 20_000, 1_070_000));
        assert_eq!((c.storm_on(69 * S, 9), c.storm_on(70 * S, 9)), (100, 0));
        c.effects_off(60 * S, 9, &[7, 2]);
        assert_eq!((c.storm_on(59 * S, 9), c.storm_on(60 * S, 9)), (100, 0));
        // Somebody else's, and what isn't one (it can't be given under Earth's Blessing).
        c.effect_on(80 * S, 8, &effect(3, OWN, 20_000, 0));
        c.effect_on(80 * S, 9, &effect(4, 182_500_071, 20_000, 0));
        assert_eq!((c.storm_on(81 * S, 8), c.storm_on(81 * S, 9)), (200, 0));
    }

    #[test]
    fn hits_that_take_time_off_a_cooldown_do() {
        let mut c = CastCooldowns::default();
        let cut = |c: &CastCooldowns| c.of(100 * S, |e| e == 9).iter().filter(|v| v.cut_ms > 0).map(|v| (v.skill, v.cut_ms)).collect::<std::collections::BTreeMap<_, _>>();
        // Lunge Stance's critical hits: a second each off it, not off another's or another skill.
        for (who, skill) in [(9, 11_400_040), (9, 11_250_040), (8, 11_400_040)] {
            c.pressed(S, who, skill);
        }
        c.hit_with(9, 11_400_047);
        c.hit_with(9, 11_400_047);
        c.hit_with(9, 11_010_347);
        assert_eq!(cut(&c), [(11_400_040, 2_000)].into());
        // Used again: none.
        c.pressed(40 * S, 9, 11_400_040);
        assert!(cut(&c).is_empty());
        // Warding Strike, by each of the four; Blaze's 3 s off Wish of Concentration.
        c.pressed(41 * S, 9, 12_350_150);
        [12_010_047, 12_020_047, 12_030_047, 12_440_457].iter().for_each(|hit| c.hit_with(9, *hit));
        assert_eq!(cut(&c), [(12_350_150, 4_000)].into());
        // Wish of Concentration with its fifth specialty: 10 s off what runs, itself too.
        let mut c = CastCooldowns::default();
        for skill in [15_200_040, 15_240_040, 15_312_450] {
            c.pressed(S, 9, skill);
            c.hit_with(9, skill);
        }
        c.hit_with(9, 15_050_057);
        assert_eq!(cut(&c), [(15_200_040, 10_000), (15_312_450, 13_000)].into());
        // Without it, none.
        c.pressed(50 * S, 9, 15_310_240);
        c.hit_with(9, 15_310_240);
        assert_eq!(cut(&c), [(15_200_040, 10_000)].into());
    }

    /// Healing Touch, 30 s, and Guardian Blessing, 120 s, in the data.
    fn data(skill: u32) -> Option<DataLength> {
        let (stigma, ms) = match base(skill) {
            18_170_000 => (false, 30_000),
            18_420_000 => (true, 120_000),
            18_250_000 => (true, 120_000),
            11_350_000 => (false, 40_000),
            _ => return None,
        };
        let shorter = if base(skill) == 18_250_000 { vec![(1, 30_000)] } else { vec![] };
        Some(DataLength { first_ms: ms, last_ms: ms, stigma, shorter })
    }

    #[test]
    fn presses_show_how_much_shorter_a_players_cooldowns_are() {
        const TOUCH: u32 = 18_170_040;
        const BLESSING: u32 = 18_420_040;
        let less = |c: &CastCooldowns, now: u64| less_of(&c.of(now, |e| e == 9), data);
        let mut c = CastCooldowns::default();
        c.pressed(S, 9, BLESSING);
        c.pressed(21 * S, 9, TOUCH);
        // 26.15 s on (as the owner's own says, 12.8 % less): one skill alone shows nothing.
        c.pressed(21 * S + 26_150_000, 9, TOUCH);
        assert_eq!(less(&c, 48 * S), 0);
        // Another that shows as much: the lesser of the two, with 0.1 s for how far apart they come.
        c.pressed(S + 104_600_000, 9, BLESSING);
        assert_eq!(less(&c, 106 * S), 125);
        let row = |c: &CastCooldowns, now: u64, skill: u32| {
            let all = c.of(now, |e| e == 9);
            all.iter().find(|v| v.skill == skill).unwrap().timed(data(skill).as_ref(), less_of(&all, data)).unwrap()
        };
        assert_eq!(row(&c, 111 * S, BLESSING), (99_600, 105_000, 0));
        // A later one that took longer changes nothing; one of another player is not theirs.
        c.pressed(200 * S, 9, TOUCH);
        c.pressed(200 * S, 8, TOUCH);
        assert_eq!((less(&c, 201 * S), less_of(&c.of(201 * S, |e| e == 8), data)), (125, 0));

        // With a storm on at the first press, its part is its own. The next one is without.
        let mut c = CastCooldowns::default();
        let storm = |instance| Effect { instance, effect: 182_500_411, skill: None, source: 7, duration_ms: 20_000, time_ms: 0 };
        c.effect_on(S / 2, 9, &storm(1));
        c.pressed(S, 9, BLESSING);
        c.effect_on(21 * S, 9, &storm(2));
        c.pressed(21 * S, 9, TOUCH);
        c.pressed(21 * S + 23_150_000, 9, TOUCH);
        c.pressed(S + 92_600_000, 9, BLESSING);
        assert_eq!(less(&c, 100 * S), 125);
        // So much sooner than anyone's could be back (a reset nobody told of): that shows
        // nothing, and the others kept still do.
        c.pressed(101 * S, 9, TOUCH);
        c.pressed(103 * S, 9, TOUCH);
        assert_eq!(less(&c, 104 * S), 125);
        // Nor does a skill that isn't known to be steady, or a use seen only by its effect.
        let mut c = CastCooldowns::default();
        for skill in [18_290_040, 18_090_040] {
            c.pressed(S, 9, skill);
            c.pressed(10 * S, 9, skill);
        }
        c.pressed(S, 9, BLESSING);
        c.party_effect(50 * S, 9, 184_200_401);
        c.pressed(100 * S, 9, BLESSING);
        assert_eq!(c.of(100 * S, |_| true).iter().filter(|v| v.skill == BLESSING).map(|v| v.gaps.len()).sum::<usize>(), 0);
    }

    /// A Power of the Storm nobody saw on a player shortens all they press under it alike.
    #[test]
    fn a_storm_nobody_saw_is_not_taken_for_a_players_own() {
        let length = |_| Some(DataLength { first_ms: 60_000, last_ms: 60_000, stigma: true, shorter: vec![] });
        let skills = [17_430_040, 17_440_040, 17_400_040];
        // One skill a second from 1 s on, and each again so long after; then the first once more.
        let shown = |took: u64, last: u64| {
            let mut c = CastCooldowns::default();
            skills.iter().zip(1..).for_each(|(s, at)| c.pressed(at * S, 9, *s));
            skills.iter().zip(1..).for_each(|(s, at)| c.pressed(at * S + took, 9, *s));
            let before = less_of(&c.of(70 * S, |_| true), length);
            c.pressed(S + took + last, 9, skills[0]);
            (before, less_of(&c.of(200 * S, |_| true), length))
        };
        // A tenth of their own and the storm's: three skills say a fifth, and it isn't believed. The
        // next, without the storm, says a tenth, and so do all.
        assert_eq!(shown(48 * S, 54 * S), (0, 98));
        // The same share their own: the next says so too.
        assert_eq!(shown(48 * S, 48 * S), (0, 198));
        // Nothing of their own: the storm's alone isn't believed either.
        assert_eq!(shown(54 * S, 60 * S), (0, 0));
        // Less than a storm takes can't be one's: no need to wait.
        assert_eq!(shown(56 * S, 60 * S), (65, 65));
    }

    /// Destructive Attack landing, with its fourth specialty, has Curse and Corrode ready.
    #[test]
    fn destructive_attack_resets_two_and_shows_nothing_of_the_rest() {
        const CURSE: u32 = 16_140_340;
        const CORRODE: u32 = 16_150_040;
        let length = |skill: u32| {
            let ms = match base(skill) {
                16_140_000 => 10_000,
                16_150_000 => 45_000,
                16_330_000 => 30_000,
                _ => return None,
            };
            Some(DataLength { first_ms: ms, last_ms: ms, stigma: false, shorter: vec![] })
        };
        let mut c = CastCooldowns::default();
        c.pressed(60 * S, 9, 16_330_000);
        c.pressed(60 * S + 26_100_000, 9, 16_330_000);
        c.pressed(100 * S, 9, CORRODE);
        c.pressed(130 * S, 9, CURSE);
        c.pressed(130 * S, 8, CURSE);
        let left = |c: &CastCooldowns, now: u64, who: u64| {
            let all = c.of(now, |e| e == who);
            let left = all.iter().map(|v| (v.skill, v.timed(length(v.skill).as_ref(), less_of(&all, length)).unwrap().0));
            left.collect::<std::collections::BTreeMap<_, _>>()
        };
        // As it goes off, nothing yet; as it lands, both of theirs, and nobody else's.
        c.hit_with(9, 16_240_043);
        assert_eq!(left(&c, 136 * S, 9), [(CURSE, 4_000), (CORRODE, 9_000), (16_330_000, 0)].into());
        c.hit_with(9, RESETS_TWO);
        assert_eq!(left(&c, 136 * S, 9), [(CURSE, 0), (CORRODE, 0), (16_330_000, 0)].into());
        assert_eq!(left(&c, 136 * S, 8), [(CURSE, 4_000)].into());
        // Pressed again, they cool as long as ever: so soon after the last time shows nothing.
        c.pressed(138 * S + 700_000, 9, CURSE);
        c.pressed(138 * S + 700_000, 9, CORRODE);
        assert_eq!(left(&c, 139 * S + 700_000, 9), [(CURSE, 9_000), (CORRODE, 44_000), (16_330_000, 0)].into());
        // With no reset in between, Curse does.
        c.pressed(147 * S + 400_000, 9, CURSE);
        assert_eq!(less_of(&c.of(148 * S, |e| e == 9), length), 120);
    }

    #[test]
    fn what_a_hit_took_off_counts_with_the_time_between() {
        // Lunge Stance, 60 s: pressed again 44 s on with 10 hits' seconds off it: 54 s of it, and so a
        // tenth less, as the other skill shows.
        let length = |skill: u32| Some(DataLength { first_ms: 60_000, last_ms: 60_000, stigma: true, shorter: vec![] }).filter(|_| skill > 0);
        let mut c = CastCooldowns::default();
        for skill in [11_400_040, 11_250_040] {
            c.pressed(S, 9, skill);
        }
        (0..10).for_each(|_| c.hit_with(9, 11_400_047));
        let all = c.of(45 * S, |_| true);
        assert_eq!(all.iter().map(|v| v.timed(length(v.skill).as_ref(), 0).unwrap().0).collect::<std::collections::BTreeSet<_>>(), [6_000, 16_000].into());
        c.pressed(45 * S, 9, 11_400_040);
        c.pressed(60 * S, 9, 11_250_040);
        c.pressed(114 * S, 9, 11_250_040);
        assert_eq!(less_of(&c.of(115 * S, |_| true), length), 98);
    }

    #[test]
    fn only_the_shortest_times_between_presses_lately_are_kept() {
        let mut c = CastCooldowns::default();
        for at in [1, 41, 71, 106, 166, 201] {
            c.pressed(at * S, 9, 18_170_040);
        }
        let gaps = |c: &CastCooldowns| c.of(300 * S, |_| true)[0].gaps.iter().map(|g| (g.skill % 10_000, g.ms / 1_000)).collect::<Vec<_>>();
        // (40 s, the first, has three later ones as short.)
        assert_eq!(gaps(&c), [(40, 30), (40, 35), (40, 60), (40, 35)]);
        // Of another specialty they're apart; the clock put back says nothing.
        c.pressed(231 * S, 9, 18_170_030);
        c.pressed(263 * S, 9, 18_170_030);
        c.pressed(100 * S, 9, 18_170_030);
        assert_eq!(gaps(&c), [(40, 30), (40, 35), (40, 60), (40, 35), (40, 30), (30, 32)]);
        // And half an hour on from each, it doesn't count.
        let left = |now: u64| c.of(now * S, |_| true)[0].gaps.len();
        assert_eq!([1_870, 1_871, 1_906, 2_062, 2_063].map(left), [6, 5, 4, 1, 0]);
    }

    /// Somebody puts on other gear, and their cooldowns are longer again: what they showed before
    /// counts for half an hour.
    #[test]
    fn what_a_player_showed_long_ago_does_not_count() {
        let mut c = CastCooldowns::default();
        let less = |c: &CastCooldowns, now: u64| less_of(&c.of(now * S, |_| true), data);
        for at in [0, 27, 54] {
            c.pressed((1 + at) * S, 9, 18_170_040);
        }
        for at in [0, 108] {
            c.pressed((1 + at) * S, 9, 18_420_040);
        }
        assert_eq!(less(&c, 110), 96);
        // Now 30 and 120 s: never sooner.
        (200..=1_850).step_by(30).for_each(|at| c.pressed(at * S, 9, 18_170_040));
        (230..=1_850).step_by(120).for_each(|at| c.pressed(at * S, 9, 18_420_040));
        assert_eq!([1_850, 1_854, 1_855, 1_910].map(|now| less(&c, now)), [96, 96, 0, 0]);
    }

    /// (skill, how many uses, how long ago each was) of everyone's.
    fn uses(c: &CastCooldowns, now_us: u64) -> Vec<(u32, Option<u8>, Vec<u32>)> {
        c.of(now_us, |_| true).into_iter().map(|v| (v.skill, v.uses, v.presses)).collect()
    }

    #[test]
    fn someone_elses_uses_are_kept_until_theyre_all_back() {
        const DEFENSE: u32 = 18_140_020;
        const PLAIN: u32 = 181_400_001; // What it puts on its caster, whatever their specialties.
        let mut c = CastCooldowns::default();
        c.pressed(10 * S, 9, DEFENSE);
        c.pressed(10 * S + 400_000, 9, DEFENSE);
        // Their effects are the same uses, and don't say they've no specialty.
        c.party_effect(10 * S + 401_000, 9, PLAIN);
        assert_eq!(uses(&c, 12 * S), [(DEFENSE, Some(2), vec![2_000, 1_600])]);
        // Out of view each effect is one, even right after another.
        c.party_effect(30 * S, 9, PLAIN);
        c.party_effect(31 * S, 9, PLAIN);
        assert_eq!(uses(&c, 32 * S), [(DEFENSE, Some(2), vec![22_000, 21_600, 2_000, 1_000])]);
        // A minute without one: they were all back, and it starts anew.
        c.pressed(91 * S, 9, DEFENSE);
        assert_eq!(uses(&c, 91 * S), [(DEFENSE, Some(2), vec![0])]);
        // The specialty taken off: one use.
        c.pressed(95 * S, 9, 18_140_000);
        assert_eq!(uses(&c, 95 * S)[0].1, Some(1));

        // Only its plain effect: how many they have isn't known, until a cast says; the use
        // counts all the same. And one whose effect comes a moment before it is one use.
        let mut c = CastCooldowns::default();
        c.party_effect(10 * S, 9, PLAIN);
        assert_eq!(uses(&c, 11 * S), [(18_140_000, None, vec![1_000])]);
        c.party_effect(15 * S, 9, PLAIN);
        c.pressed(15 * S + 400_000, 9, DEFENSE);
        assert_eq!(uses(&c, 16 * S), [(DEFENSE, Some(2), vec![6_000, 1_000])]);
        // An effect with a specialty in it says there are two (Focused Block's, with its third).
        let mut c = CastCooldowns::default();
        c.party_effect(S, 9, 111_100_301);
        assert_eq!(uses(&c, S), [(11_110_030, Some(2), vec![0])]);
        // The PC's clock put back an hour: a storm from before that isn't on any more.
        let mut c = CastCooldowns::default();
        let storm = Effect { instance: 1, effect: 182_500_411, skill: None, source: 7, duration_ms: 20_000, time_ms: 0 };
        c.effect_on(4_000 * S, 9, &storm);
        c.pressed(400 * S, 9, DEFENSE);
        let at = |now: u64| c.of(now, |e| e == 9).iter().map(|v| (v.storm, v.storms.clone())).collect::<Vec<_>>();
        assert_eq!((at(401 * S), at(4_001 * S)), (vec![(0, vec![])], vec![(0, vec![])]));
        // Nor is it before they press anything.
        let mut c = CastCooldowns::default();
        c.pressed(3_999 * S, 9, DEFENSE);
        c.effect_on(4_000 * S, 9, &storm);
        assert_eq!(c.of(400 * S, |_| true)[0].storms, []);
        // The PC's clock put back five minutes: what it pressed "later" goes, and it's counted
        // from now, whether cast or told by its effect.
        let mut c = CastCooldowns::default();
        c.pressed(400 * S, 9, DEFENSE);
        c.pressed(100 * S, 9, DEFENSE);
        assert_eq!(uses(&c, 105 * S), [(DEFENSE, Some(2), vec![5_000])]);
        c.pressed(400 * S, 9, DEFENSE);
        c.party_effect(100 * S, 9, PLAIN);
        assert_eq!(uses(&c, 105 * S), [(DEFENSE, Some(2), vec![5_000])]);
        // Pressed on and on, only the last ones are kept.
        for n in 0..200 {
            c.pressed((200 + 10 * n) * S, 9, DEFENSE);
        }
        assert_eq!(uses(&c, 2_200 * S)[0].2.len(), PRESSES_KEPT);
        let mut c = CastCooldowns::default();
        // Of a skill with one use there's nothing to keep.
        c.pressed(S, 8, 18_170_040);
        assert_eq!(uses(&c, S)[0], (18_170_040, None, vec![]));
    }

    #[test]
    fn your_uses_come_back_as_the_game_says() {
        // As sent (2026-12-30): one Focused Defense back and the next in 17.4 s; all there; none,
        // and the next in 9.8 s.
        let (one, both, none) = (hex("03 74 cb 14 01 01 f8 87 01"), hex("01 74 cb 14 01 02"), hex("02 74 cb 14 01 c8 4c"));
        assert_eq!([&one, &both, &none].map(|p| parse_uses(p)), [Some((18_140_020, 1, 17_400)), Some((18_140_020, 2, 0)), Some((18_140_020, 0, 9_800))]);
        assert_eq!([&one[..0], &one[..4], &one[..5], &one[..6]].map(parse_uses), [None; 4]);
        let mut c = CastCooldowns::default();
        // Not seen used: nothing to list.
        c.uses_changed(S, 7, &both);
        assert!(all(&c, S).is_empty());
        let now = |c: &CastCooldowns, at: u64| (all(c, at)[0].1, running(c, at)[0]);
        c.cast(10 * S, 7, 18_140_020, 0, Some((1, 17_400)));
        assert_eq!(now(&c, 10 * S), (17_400, 1));
        c.cast(13 * S, 7, 18_140_020, 0, Some((0, 14_400)));
        // Power of the Storm took some off.
        c.uses_changed(14 * S, 7, &none);
        assert_eq!(now(&c, 14 * S), (9_800, 2));
        // Nothing there and no time left: one's about to be back, and the next message says so.
        c.uses_changed(23 * S + 700_000, 7, &hex("00 74 cb 14 01"));
        assert_eq!(now(&c, 23 * S + 700_000), (100, 2));
        // One back a moment before or after its time was up, the other still out. Its time
        // changing doesn't make it cooling again.
        c.uses_changed(23 * S + 790_000, 7, &one);
        assert_eq!(now(&c, 24 * S), (0, 1));
        c.uses_changed(30 * S, 7, &hex("03 74 cb 14 01 01 c8 4c"));
        assert_eq!((now(&c, 30 * S), now(&c, 39 * S)), ((0, 1), (0, 1)));
        // Used again meanwhile: the time of the one that's out.
        c.cast(32 * S, 7, 18_140_020, 0, Some((0, 7_800)));
        assert_eq!(now(&c, 32 * S), (7_800, 2));
        c.uses_changed(39 * S + 800_000, 7, &one);
        c.uses_changed(57 * S + 200_000, 7, &both);
        assert_eq!(now(&c, 57 * S + 200_000), (0, 0));
    }

    #[test]
    fn a_members_resurrection_cooldown_is_told() {
        // As sent (2027-01-01, the entity made up): 66.9 s left, 0.7 s after the cast, whose
        // caster was told 67.6 s.
        let told = parse_party_cooldown(&hex("01 09 ce 59 09 01 d4 8a 04")).unwrap();
        assert_eq!(told, (9, 17_390_030, 66_900));
        assert_eq!(parse_party_cooldown(&hex("02 09 ce 59 09 01 d4 8a 04")), None);
        assert_eq!(parse_party_cooldown(&hex("01 09 ce 59")), None);
        let (who, skill, left_ms) = told;
        let mut c = CastCooldowns::default();
        c.pressed(S, 9, 17_390_031);
        c.told(S + 700_000, who, skill, left_ms);
        assert_eq!(all(&c, 11 * S), [(17_390_031, 57_600, 67_600, None)]);
        assert_eq!(c.of(11 * S, |_| true)[0].used_us, S);
        // Out of view, with no cast: used then.
        c.told(300 * S, who, skill, left_ms);
        assert_eq!(all(&c, 300 * S), [(17_390_031, 66_900, 67_600, None)]);
        assert_eq!(c.of(300 * S, |_| true)[0].used_us, 300 * S);
        // And by someone never seen using it.
        let mut c = CastCooldowns::default();
        c.told(S, who, skill, left_ms);
        assert_eq!(all(&c, S), [(17_390_030, 66_900, 66_900, None)]);
    }

    #[test]
    fn your_own_cooldowns_follow_the_games_changes() {
        use crate::protocol::tests::encode_varint;
        let change = |skill: u32, ms: u32| {
            let mut p = vec![1];
            p.extend(skill.to_le_bytes());
            p.extend(encode_varint(ms.into()));
            p
        };
        let mut c = CastCooldowns::default();
        // Power of the Storm: cast, cut by 30 s, then reset.
        c.cast(S, 7, 18_250_020, 110_000, None);
        c.changed(11 * S, 7, &change(18_250_000, 70_000));
        assert_eq!(all(&c, 11 * S), [(18_250_020, 70_000, 110_000, None)]);
        c.changed(12 * S, 7, &change(18_250_000, 0));
        assert_eq!(all(&c, 12 * S), [(18_250_020, 0, 110_000, None)]);
        // One running since before the meter started; a reset of one never used is no use,
        // and what isn't a class's skill isn't one.
        c.changed(13 * S, 7, &change(18_290_000, 18_050));
        c.changed(13 * S, 7, &change(18_120_000, 0));
        c.changed(13 * S, 7, &change(1_000_001, 60_000));
        assert_eq!(all(&c, 14 * S), [(18_250_020, 0, 110_000, None), (18_290_000, 17_050, 18_050, None)]);
        // Of one with two uses it's the next one's time that changes; reset, none is out.
        c.cast(20 * S, 7, 18_140_020, 0, Some((1, 20_000)));
        c.changed(21 * S, 7, &change(18_140_000, 15_000));
        assert_eq!((all(&c, 21 * S)[1], running(&c, 21 * S)[1]), ((18_140_020, 15_000, 20_000, None), 1));
        c.changed(22 * S, 7, &change(18_140_000, 0));
        assert_eq!((all(&c, 22 * S)[1], running(&c, 22 * S)[1]), ((18_140_020, 0, 20_000, None), 0));
    }

    #[test]
    fn a_party_members_effect_is_a_use_when_their_cast_wasnt_seen() {
        const BANNER: u32 = 124_500_301; // Battlefield Banner's, cast with its third specialty.
        assert_eq!(cast_behind(BANNER), Some(12_450_030));
        // On the whole party, and Warding Strike's that goes to the others: no telling whose.
        for effect in [123_200_002, 170_901_201, 123_500_501, 181_200_101, 182_500_411, 100_000_301, 1245] {
            assert_eq!(cast_behind(effect), None, "{effect}");
        }
        // Benevolence's, as recorded with its fourth specialty.
        assert_eq!(cast_behind(171_600_401), Some(17_160_040));
        // Skills with charges, whose casts say no more than their effects do.
        assert_eq!([111_100_001, 121_100_101, 130_800_001, 181_400_201].map(cast_behind), [Some(11_110_000), Some(12_110_010), Some(13_080_000), Some(18_140_020)]);
        let mut c = CastCooldowns::default();
        // Never seen cast: when, and not how long.
        c.party_effect(S, 9, BANNER);
        assert_eq!(all(&c, 31 * S), [(12_450_030, 0, 0, Some(30_000))]);
        // Cast in view, the effect a moment before it or after it: one use.
        c.party_effect(100 * S, 9, BANNER);
        c.cast(100 * S + 300_000, 9, 12_450_030, 80_000, None);
        c.party_effect(100 * S + 700_000, 9, BANNER);
        assert_eq!(all(&c, 101 * S + 300_000), [(12_450_030, 79_000, 80_000, None)]);
        // Then out of view: as long as the last time.
        c.party_effect(200 * S, 9, BANNER);
        assert_eq!(all(&c, 210 * S), [(12_450_030, 70_000, 80_000, None)]);
        // Again while it cools: it had been reset.
        c.party_effect(230 * S, 9, BANNER);
        assert_eq!(all(&c, 230 * S), [(12_450_030, 80_000, 80_000, None)]);
    }

    #[test]
    fn a_party_effect_alone_is_one_just_put_on() {
        assert_eq!(parse_party_effect(&hex("90 5c 01 6d c1 6b 07")), Some((11792, 124_502_381)));
        // Everything on someone coming back to your side, and nothing: not told apart.
        assert_eq!(parse_party_effect(&hex("90 5c 02 6d c1 6b 07 6d c1 6b 07")), None);
        assert_eq!(parse_party_effect(&hex("90 5c 00")), None);
        assert_eq!(parse_party_effect(&hex("90 5c 01 6d c1")), None);
    }
}
