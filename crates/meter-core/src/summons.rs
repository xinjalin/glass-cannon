//! Summons whose owner isn't known yet: which hits to keep for them, and since when.
//!
//! A summon's hits count for its owner, and the meter credits each hit when it lands, so a
//! fight shows what each player did then (an entity ID is used again by another summon,
//! of another player, a minute later: in a Season 2 recording an Elementalist's Ancient
//! Spirit's damage went to a Sorcerer whose wind took its ID). When the owner isn't known
//! yet (a spawn whose owner we can't read, and the spirit's first echo names them; a spawn
//! that comes after the summon's first hits), its hits are kept under its own ID until it
//! is, and then they move to the owner ([`crate::meter`] does the moving). A spirit with no
//! spawn at all (summoned before the meter started) has no type, so its hits before its
//! first echo can't be told from a mob's: they're left out, as before.
//!
//! An ID that left view a while ago is no longer its old owner's summon: when it hits
//! again before a spawn says whose it is now, the earlier owner isn't used (see
//! [`Summons::gone`]).
//!
//! Some spawns name the owner by name, not by entity ID (see
//! [`crate::entities::parse_summon_owner_name`]): the summon waits here for the meter to
//! find the one player in view with that name ([`Summons::named_owners`]), which may come
//! after the spawn (the player's own spawn came up to 1.5 s after their summon's in our
//! recordings). One whose owner has no legion waits [`NAME_SETTLE_US`] first, whoever is in
//! view. It stops waiting when it leaves view, spawns again, or you change maps.
//!
//! What can wait like that: anything that hits with a player skill and isn't a known mob
//! (as before), and a known mob whose type is a summon's (the static list below, or a type
//! seen with an owner since the meter started) hitting with a class skill or a spirit's
//! basic attack (`1000xx`). Before, those were dropped: with the owners the spawn parser
//! missed, 314,309 damage on bosses and dummies in our recordings, much of it an Ancient
//! Spirit's basic attacks before its echo.

use std::collections::{HashMap, HashSet};

use crate::classes;
use crate::dungeon::OPCODE_MAP_ENTERED;
use crate::entities::{OwnerByName, Registry, OPCODE_MOB_SPAWN, OPCODE_PLAYER_SPAWN};
use crate::protocol::read_varint;
use crate::state::OPCODE_NPC_REMOVED;

/// A player leaves view (`0x3647`).
pub(crate) const OPCODE_PLAYER_GONE: u16 = 0x3647;

/// Mob types of summons. The spirits by the game's own names for them (Fire, Water, Wind,
/// Earth and Ancient Spirit); the Sorcerer's (Bittercold Wind 1528, Cold Storm 1520, Fire
/// Wall 1539 and a few more) as seen with an owner in our recordings, no wider: a mob of a
/// type next to them (2920663 is Vakron's Thorn Root) is a mob.
const SUMMON_TYPES: [std::ops::RangeInclusive<u32>; 13] = [
    2_920_011..=2_920_012,
    2_920_101..=2_920_115,
    2_920_121..=2_920_135,
    2_920_141..=2_920_155,
    2_920_161..=2_920_175,
    2_920_181..=2_920_195,
    2_920_295..=2_920_295,
    2_920_551..=2_920_551,
    2_920_653..=2_920_660,
    2_920_662..=2_920_662,
    2_920_713..=2_920_713,
    2_920_734..=2_920_741,
    2_920_827..=2_920_827,
];

/// How long after a summon left view its hits are still its old owner's. Ticks of damage
/// over time (and a spirit's hits) by a summon that had left view came up to 5.8 s after
/// it, in every recording; an ID came back as another player's summon 15.6 s after it left
/// at the soonest, and its first hits came up to 8.7 s before its spawn said so (a Cold
/// Storm on an Elementalist's spirit's ID, in `20261023-221120`).
const LEFT_VIEW_GRACE_US: u64 = 8_000_000;

/// How long a summon whose spawn names its owner by name, and no legion, waits before a
/// player of that name is taken for its owner. The owner's own spawn came up to 1.5 s after
/// their summon's in our recordings: till then another player of that name in view (from
/// another server, of the same class) would fit as well as they do, and the summon would be
/// theirs for good. Once the owner is in view too, two fit and neither gets it. A legion's
/// ID and name are one player's with that name, so a summon naming one doesn't wait.
pub(crate) const NAME_SETTLE_US: u64 = 2_000_000;

/// A spirit's basic attacks (`100014` … `100055` so far): 6-digit skills like a mob's.
const SPIRIT_BASIC_ATTACKS: std::ops::RangeInclusive<u32> = 100_000..=100_999;

/// A summon waiting for its owner by name.
#[derive(Debug, Clone)]
struct Named {
    owner: OwnerByName,
    /// From when a player may be taken for its owner (see [`NAME_SETTLE_US`]).
    due: u64,
    /// Whether the meter has looked for its owner since then.
    looked: bool,
}

#[derive(Debug, Default, Clone)]
pub struct Summons {
    /// Mob types seen with an owner since the meter started.
    learned: HashSet<u32>,
    /// Entities with hits kept under their own ID, and when the first of those landed since
    /// the entity last left view.
    waiting: HashMap<u64, u64>,
    /// Summons that left view and haven't spawned since, and when they left.
    left: HashMap<u64, u64>,
    /// Players seen leaving view (`0x3647`) and not seen since (a spawn, or a hit of theirs).
    players_left: HashSet<u64>,
    /// Players seen on this map (a spawn, or a hit of theirs, since you entered it), in
    /// view or not.
    on_map: HashSet<u64>,
    /// Summons whose spawn named their owner by name, while no single player in view has
    /// that name yet.
    by_name: HashMap<u64, Named>,
    /// When you last entered a map: who was in view before isn't known to be now (the game
    /// doesn't say what left view with a map change).
    map_at: u64,
}

impl Summons {
    /// A mob of this type is someone's summon.
    pub fn is_summon_type(&self, type_id: u32) -> bool {
        self.learned.contains(&type_id) || SUMMON_TYPES.iter().any(|r| r.contains(&type_id))
    }

    /// A mob of this type was seen with an owner.
    pub fn learn(&mut self, type_id: u32) {
        self.learned.insert(type_id);
    }

    /// A hit by a known mob of `type_id` with no owner (yet) is a summon's: its type is a
    /// summon's, and so is the skill (a class skill, or a spirit's basic attack).
    pub fn unowned_summon_hit(&self, type_id: u32, skill: u32) -> bool {
        self.is_summon_type(type_id) && (classes::class_code_of_skill(skill).is_some() || SPIRIT_BASIC_ATTACKS.contains(&skill))
    }

    /// A hit kept under `id`'s own ID (as attacker or target) at `ts_us`, for when its
    /// owner turns up.
    pub fn kept(&mut self, id: u64, ts_us: u64) {
        self.waiting.entry(id).or_insert(ts_us);
    }

    /// Call with every message. An entity that left view is gone: its ID may come back as
    /// another's (an Elementalist's spirit's as a Sorcerer's wind 70 s later, in a Season 2
    /// recording), so what was kept under it isn't the next one's. Not its spawn: a spirit's
    /// first hits can come before it (three spirits in a recording of 2026-10-24, by up to
    /// 1.5 s). Nor is anything kept on the map before: the game doesn't say what left view
    /// when you change maps (in our recordings, 157 mobs that had been hit were still in
    /// view at a map change), and IDs come back on the next. Call before `registry` sees
    /// the message.
    pub fn observe(&mut self, ts_us: u64, opcode: u16, payload: &[u8], registry: &Registry) {
        let mut i = 0;
        match opcode {
            OPCODE_NPC_REMOVED | OPCODE_PLAYER_GONE => {
                if let Some(id) = read_varint(payload, &mut i) {
                    self.waiting.remove(&id);
                    self.by_name.remove(&id);
                    if registry.owner_of(id).is_some() {
                        self.left.insert(id, ts_us);
                    }
                    if opcode == OPCODE_PLAYER_GONE {
                        self.players_left.insert(id);
                    }
                }
            }
            OPCODE_MOB_SPAWN | OPCODE_PLAYER_SPAWN => {
                if let Some(id) = read_varint(payload, &mut i) {
                    self.left.remove(&id);
                    self.players_left.remove(&id);
                    // A spawn says anew what the ID is: a name the last one gave is no
                    // longer its owner's.
                    self.by_name.remove(&id);
                    if opcode == OPCODE_PLAYER_SPAWN {
                        self.on_map.insert(id);
                    } else {
                        self.on_map.remove(&id);
                    }
                }
            }
            OPCODE_MAP_ENTERED => {
                self.waiting.clear();
                self.players_left.clear();
                self.on_map.clear();
                self.by_name.clear();
                self.map_at = ts_us;
            }
            _ => {}
        }
    }

    /// `id` left view more than a moment ago and hasn't spawned since: whatever hits with
    /// its ID now may be something new (another player's summon, a reused ID), so the owner
    /// it had may not be its owner any more. When it left, once; the caller decides.
    pub fn gone(&mut self, id: u64, ts_us: u64) -> Option<u64> {
        let at = self.left.get(&id).copied().filter(|at| ts_us.saturating_sub(*at) > LEFT_VIEW_GRACE_US)?;
        self.left.remove(&id);
        Some(at)
    }

    /// Player `id` landed a hit: they're in view, whatever an earlier `0x3647` said. An
    /// Elementalist's hits came on with no spawn 0.25 s after one in `20261024-010705`, and
    /// so did their Water Spirit's, which had left view with them. Whether they weren't
    /// known to be in view before.
    pub fn acting(&mut self, id: u64) -> bool {
        let back = !self.players_left.is_empty() && self.players_left.remove(&id);
        self.on_map.insert(id) || back
    }

    /// Player `id` has been in view since `since`, as far as the game said: not seen
    /// leaving (or seen again since), and no map change since then.
    pub fn in_view(&self, id: u64, since: u64) -> bool {
        !self.players_left.contains(&id) && self.map_at <= since
    }

    /// Player `id` has been seen on this map (a spawn or a hit since you entered it).
    pub fn on_map(&self, id: u64) -> bool {
        self.on_map.contains(&id)
    }

    /// Player `id` is in view now, as far as the game said: seen on this map, and not seen
    /// leaving since.
    pub fn in_view_now(&self, id: u64) -> bool {
        self.on_map.contains(&id) && !self.players_left.contains(&id)
    }

    /// A summon's spawn named its owner by name at `ts_us`: it waits for that player (a
    /// later spawn of the same ID replaces it), [`NAME_SETTLE_US`] at least when it names
    /// no legion.
    pub fn wait_for_owner(&mut self, owner: OwnerByName, ts_us: u64) {
        let due = if owner.legion.is_some() { ts_us } else { ts_us + NAME_SETTLE_US };
        self.by_name.insert(owner.id, Named { owner, due, looked: false });
    }

    /// The summons waiting for their owner by name that may be given one at `ts_us`.
    pub fn named_owners(&self, ts_us: u64) -> impl Iterator<Item = &OwnerByName> {
        self.by_name.values().filter(move |n| n.due <= ts_us).map(|n| &n.owner)
    }

    /// Whether a summon waiting for its owner by name may be given one at `ts_us` and
    /// wasn't looked at since it may: the meter looks now (and an entry is looked at once
    /// this way; after, as players come into view).
    pub fn names_due(&mut self, ts_us: u64) -> bool {
        let mut due = false;
        for n in self.by_name.values_mut().filter(|n| !n.looked && n.due <= ts_us) {
            n.looked = true;
            due = true;
        }
        due
    }

    /// Whether any summon waits for its owner by name.
    pub fn waiting_for_names(&self) -> bool {
        !self.by_name.is_empty()
    }

    /// Summon `id` found its owner by name: it stops waiting.
    pub fn owner_named(&mut self, id: u64) {
        self.by_name.remove(&id);
    }

    /// `id`'s owner is known now: since when its kept hits are its (None: nothing kept).
    pub fn owner_found(&mut self, id: u64) -> Option<u64> {
        self.waiting.remove(&id)
    }

    /// A new login: entity IDs mean nothing any more. Learned types stay.
    pub fn forget(&mut self) {
        self.waiting.clear();
        self.left.clear();
        self.players_left.clear();
        self.on_map.clear();
        self.by_name.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::tests::encode_varint;

    #[test]
    fn summon_types_and_their_skills() {
        let mut s = Summons::default();
        // An Ancient Spirit's basic attack and an Elementalist skill; a Cold Storm's.
        assert!(s.unowned_summon_hit(2_920_190, 100_044));
        assert!(s.unowned_summon_hit(2_920_190, 16_250_000));
        assert!(s.unowned_summon_hit(2_920_737, 15_200_011));
        // A summon type with a mob's skill, a mob with a spirit's.
        assert!(!s.unowned_summon_hit(2_920_190, 1_604_521));
        assert!(!s.unowned_summon_hit(2_920_663, 100_044));
        assert!(!s.unowned_summon_hit(2_340_352, 16_250_000));
        // A type seen with an owner counts from then on.
        s.learn(2_340_352);
        assert!(s.unowned_summon_hit(2_340_352, 16_250_000));
    }

    #[test]
    fn leaving_view_starts_over() {
        let r = Registry::default();
        let mut s = Summons::default();
        s.kept(23407, 5);
        s.kept(23407, 9);
        s.kept(31000, 7);
        // Its spawn coming late changes nothing.
        let mut spawn = encode_varint(23407);
        spawn.extend([0x1f, 0, 0]);
        s.observe(1, OPCODE_MOB_SPAWN, &spawn, &r);
        // 23407 leaves view: what was kept under it isn't the next one's.
        let mut gone = encode_varint(23407);
        gone.extend([0, 1]);
        s.observe(2, OPCODE_NPC_REMOVED, &gone, &r);
        assert_eq!(s.owner_found(23407), None);
        s.kept(23407, 12);
        assert_eq!(s.owner_found(23407), Some(12));
        assert_eq!(s.owner_found(23407), None);
        assert_eq!(s.owner_found(31000), Some(7));
        // A player leaving view too.
        s.kept(40000, 3);
        s.observe(3, OPCODE_PLAYER_GONE, &encode_varint(40000), &r);
        assert_eq!(s.owner_found(40000), None);
        // A map change: nothing kept on the map before is anyone's on this one.
        s.kept(35652, 4);
        s.observe(5, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0, 0, 1], &r);
        assert_eq!(s.owner_found(35652), None);
    }

    #[test]
    fn an_id_that_left_view_a_while_ago_is_something_new() {
        use crate::entities::tests::{owner_tail, summon_spawn};
        const S: u64 = 1_000_000;
        let mut r = Registry::default();
        let spawn = summon_spawn(21617, 2_920_130, 21617, &owner_tail(0x06, 9001));
        r.observe(OPCODE_MOB_SPAWN, &spawn);
        assert_eq!(r.owner_of(21617), Some(9001));
        let mut s = Summons::default();
        let mut gone = encode_varint(21617);
        gone.extend([0, 1]);
        s.observe(10 * S, OPCODE_NPC_REMOVED, &gone, &r);
        // A tick of its damage over time a few seconds on is still its own.
        assert_eq!(s.gone(21617, 15 * S), None);
        assert_eq!(s.gone(21617, 10 * S + LEFT_VIEW_GRACE_US), None);
        // Later, its ID may be something else's: when it left, once.
        assert_eq!(s.gone(21617, 30 * S), Some(10 * S));
        assert_eq!(s.gone(21617, 31 * S), None);
        // Spawned again (in view again): its owner is what that spawn says.
        s.observe(40 * S, OPCODE_NPC_REMOVED, &gone, &r);
        s.observe(41 * S, OPCODE_MOB_SPAWN, &spawn, &r);
        assert_eq!(s.gone(21617, 60 * S), None);
        // Never seen leaving; a mob with no owner leaving (nothing to forget).
        assert_eq!(s.gone(30817, 60 * S), None);
        let mut mob_gone = encode_varint(30817);
        mob_gone.extend([0, 1]);
        s.observe(61 * S, OPCODE_NPC_REMOVED, &mob_gone, &r);
        assert_eq!(s.gone(30817, 90 * S), None);
    }

    #[test]
    fn a_name_waits_till_the_summon_leaves_view_spawns_again_or_the_map_changes() {
        let r = Registry::default();
        let mut s = Summons::default();
        let named = |id| OwnerByName {
            id,
            name: "Testsorc".into(),
            class_code: Some(15),
            server: None,
            head: [0x1c, 0, 0, 0, 2, 2],
            legion: None,
        };
        let ids = |s: &Summons| {
            let mut v: Vec<u64> = s.named_owners(u64::MAX).map(|n| n.id).collect();
            v.sort();
            v
        };
        for id in [41001, 41002, 41003, 41004] {
            s.wait_for_owner(named(id), 0);
        }
        let mut gone = encode_varint(41001);
        gone.extend([0, 1]);
        s.observe(1, OPCODE_NPC_REMOVED, &gone, &r);
        let mut spawn = encode_varint(41002);
        spawn.extend([0x1f, 0, 0]);
        s.observe(2, OPCODE_MOB_SPAWN, &spawn, &r);
        s.observe(3, OPCODE_PLAYER_GONE, &encode_varint(41003), &r);
        assert_eq!(ids(&s), [41004]);
        s.owner_named(41004);
        assert!(!s.waiting_for_names());
        s.wait_for_owner(named(41005), 0);
        s.observe(4, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0, 0, 1], &r);
        assert!(!s.waiting_for_names());
    }

    #[test]
    fn a_name_without_a_legion_waits_before_it_names_anyone() {
        // No legion: nobody is taken for its owner for NAME_SETTLE_US (its owner's own spawn
        // may still come); then it's looked at once. With a legion, at once.
        let mut s = Summons::default();
        let named = |id, legion: Option<Vec<u8>>| OwnerByName {
            id,
            name: "Testsorc".into(),
            class_code: Some(15),
            server: legion.as_ref().map(|_| 2503),
            head: [0x1c, 0, 0, 0, 2, 2],
            legion,
        };
        let ids = |s: &Summons, at: u64| s.named_owners(at).map(|n| n.id).collect::<Vec<_>>();
        s.wait_for_owner(named(41001, None), 10);
        assert!(ids(&s, 10).is_empty());
        assert!(!s.names_due(9 + NAME_SETTLE_US));
        assert!(ids(&s, 9 + NAME_SETTLE_US).is_empty());
        assert!(s.names_due(10 + NAME_SETTLE_US));
        assert!(!s.names_due(11 + NAME_SETTLE_US));
        assert_eq!(ids(&s, 10 + NAME_SETTLE_US), [41001]);
        let mut s = Summons::default();
        s.wait_for_owner(named(41002, Some(crate::entities::tests::legion_block(2503))), 10);
        assert_eq!(ids(&s, 10), [41002]);
        assert!(s.names_due(10));
    }

    #[test]
    fn players_on_the_map_and_in_view() {
        let r = Registry::default();
        let mut s = Summons::default();
        assert!(!s.on_map(9001) && !s.in_view_now(9001));
        let mut spawn = encode_varint(9001);
        spawn.extend([0, 0, 0]);
        s.observe(1, OPCODE_PLAYER_SPAWN, &spawn, &r);
        assert!(s.on_map(9001) && s.in_view_now(9001));
        s.observe(2, OPCODE_PLAYER_GONE, &encode_varint(9001), &r);
        assert!(s.on_map(9001) && !s.in_view_now(9001));
        // Seen hitting: back in view, and new to it.
        assert!(s.acting(9001));
        assert!(!s.acting(9001));
        assert!(s.in_view_now(9001));
        assert!(s.acting(9002) && s.in_view_now(9002));
        s.observe(3, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0, 0, 1], &r);
        assert!(!s.on_map(9001) && !s.on_map(9002));
    }

    #[test]
    fn a_player_is_in_view_till_seen_leaving_or_a_map_change() {
        const S: u64 = 1_000_000;
        let r = Registry::default();
        let mut s = Summons::default();
        assert!(s.in_view(9001, 0));
        s.observe(10 * S, OPCODE_PLAYER_GONE, &encode_varint(9001), &r);
        assert!(!s.in_view(9001, 5 * S));
        assert!(s.in_view(9002, 5 * S));
        // Back in view: spawned, or seen hitting.
        let mut spawn = encode_varint(9001);
        spawn.extend([0, 0, 0]);
        s.observe(20 * S, OPCODE_PLAYER_SPAWN, &spawn, &r);
        assert!(s.in_view(9001, 5 * S));
        s.observe(21 * S, OPCODE_PLAYER_GONE, &encode_varint(9001), &r);
        assert!(!s.in_view(9001, 5 * S));
        s.acting(9001);
        assert!(s.in_view(9001, 5 * S));
        // A map change since: not known to be.
        s.observe(30 * S, OPCODE_MAP_ENTERED, &[0x08, 0x28, 0x09, 0, 0, 1], &r);
        assert!(!s.in_view(9001, 25 * S));
        assert!(s.in_view(9001, 35 * S));
    }
}
