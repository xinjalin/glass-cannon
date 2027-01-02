//! Which map you're on, and a dungeon's progress: entering it, its start (the countdown
//! ending) and its completion. Layouts are in `docs/protocol.md`.
//!
//! Worked out from a Vakron Sky Island run (2026-10-22) with screenshots: the game opens a
//! new connection to the dungeon's server and sends `0x4002` with the map, `0x6100` step 2
//! as the countdown ends and step 3 with `0x6101` at "Expedition Complete".
//!
//! In Fire Temple (six runs, 2026-10-23) the game sends `0x4002` and step 2 again twice
//! mid-run, as you're moved on to the next part: the same stay. A new run of the same
//! dungeon starts with step 1, or after it was completed.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

/// You're on a map: u32 map ID, u8. First thing on every game server connection.
pub const OPCODE_MAP_ENTERED: u16 = 0x4002;
/// A dungeon's state (Questlog's DungeonState): u32 map ID, u8 state (1 entered, 2 started,
/// 3 complete, 4 over), u64 start and u64 end of its time limit (ms since 1970).
pub const OPCODE_DUNGEON_STEP: u16 = 0x6100;
/// Dungeons' map IDs have six digits (503003, 600022, 620011); the open maps have fewer
/// (21, 24, 901, 1110). Some open maps send a state of their own as you arrive, as a
/// dungeon does: started days ago, with no end (maps 21, 24 and 901, in the captures of
/// 2026-11-21 to 2026-11-29). That isn't a run you're in.
pub const FIRST_DUNGEON_MAP: u32 = 100_000;

/// This dungeon state (`0x6100`) is a dungeon's, not an open map's own.
pub fn is_dungeon_state(p: &[u8]) -> bool {
    u32_at(p, 0).is_some_and(|map| map >= FIRST_DUNGEON_MAP)
}

/// A dungeon's result (Questlog's DungeonCompleteResult): u8 flags, u32 map ID, u8 1 when
/// cleared, then its rewards. Only a clear counts, as in Questlog: it came with every
/// state 3 in our captures.
pub const OPCODE_DUNGEON_COMPLETE: u16 = 0x6101;

/// A dungeon's objective (map event) progress: u32 event ID, u8 state (2 running, 3 done),
/// varint stage, varint step, then the step's objectives. In both Vakron Sky Island runs
/// the stage goes 1 -> 2 just after the first boss, 2 -> 3 after the second; Fire Temple
/// stays at stage 1 and its step goes up instead. So the stages are split at the middle
/// bosses' deaths ([`crate::state::OPCODE_MIDBOSS_KILLED`]), which both send.
pub const OPCODE_MAP_EVENT_PROGRESS: u16 = 0x922d;
/// Joining a map event: u32 event ID, u8 length, its name, then as in a progress message.
pub const OPCODE_MAP_EVENT_JOIN: u16 = 0x922e;
/// Stages kept per stay.
pub const MAX_STAGES: usize = 6;

const STEP_ENTERED: u8 = 1;
const STEP_STARTED: u8 = 2;

/// One stay on a map (a dungeon run, when the map is a dungeon's).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Instance {
    pub map: u32,
    /// When you entered (capture time, µs since the Unix epoch): what tells one stay
    /// from the next.
    pub entered_us: u64,
    /// When the dungeon started (its countdown ended), if it's a dungeon.
    pub started_us: Option<u64>,
    /// When it was completed, if it was.
    pub completed_us: Option<u64>,
    /// When each stage of the dungeon began (0: not reached): its start, then each middle
    /// boss's death.
    #[serde(default)]
    pub stages: [u64; MAX_STAGES],
}

/// A dungeon's clock, as its last `0x6100` set it. On our captures (2026-10-25): phase 1
/// the 30 s before it starts, 2 its time limit (60 min, 30 min in some, 14 min in an
/// event), 3 the 10 min after its last boss, 4 the 10 s before you're sent out. Open maps
/// send an end of 0: no limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct DungeonClock {
    pub map: u32,
    pub phase: u8,
    /// Server time, ms since 1970.
    pub start_ms: u64,
    pub end_ms: u64,
}

/// Follows the map you're on. Feed it every message; it says when what it knows changed.
#[derive(Debug, Default, Clone)]
pub struct Maps {
    current: Option<Instance>,
    clock: Option<DungeonClock>,
    /// The game's name for the dungeon of each of the last stays ([`EVENTS_KEPT`]), by when
    /// you entered it: the first it sent that says which dungeon and level it is.
    events: VecDeque<(u64, String)>,
}

/// Stays whose dungeon's name is kept: a fight is put right after you have moved on (a
/// summon's owner turning up).
const EVENTS_KEPT: usize = 4;

impl Maps {
    /// The game's name for the dungeon of the stay that began at `entered_us`, once it has
    /// sent it (6 to 30 s after you enter).
    pub fn event_of(&self, entered_us: u64) -> Option<&str> {
        self.events.iter().find(|(at, _)| *at == entered_us).map(|(_, name)| name.as_str())
    }

    /// Keeps a map event's name for the stay you're in, if it's the first that says where
    /// that is.
    fn name_stay(&mut self, p: &[u8]) {
        let Some(stay) = self.current.filter(|i| i.map >= FIRST_DUNGEON_MAP) else { return };
        let Some((_, name)) = parse_map_event_join(p) else { return };
        if parse_event_place(&name).is_none() || self.event_of(stay.entered_us).is_some() {
            return;
        }
        self.events.push_back((stay.entered_us, name));
        while self.events.len() > EVENTS_KEPT {
            self.events.pop_front();
        }
    }

    pub fn current(&self) -> Option<&Instance> {
        self.current.as_ref()
    }

    /// The dungeon's clock, while you're in a dungeon with a time limit.
    pub fn clock(&self) -> Option<DungeonClock> {
        self.clock
    }

    /// This `0x4002` is you moving on inside the dungeon you're in, not a new stay (the
    /// mobs keep their entity IDs: Kromede's Desire left and came back as the same one).
    pub fn moving_within(&self, p: &[u8]) -> bool {
        u32_at(p, 0).is_some_and(|map| self.current.is_some_and(|i| i.map == map && i.completed_us.is_none()))
    }

    /// Returns the instance when this message changed it.
    pub fn feed(&mut self, ts_us: u64, opcode: u16, p: &[u8]) -> Option<Instance> {
        if opcode == OPCODE_DUNGEON_STEP && p.len() >= 21 {
            let (start_ms, end_ms) = (u64_at(p, 5)?, u64_at(p, 13)?);
            let clock = DungeonClock { map: u32_at(p, 0)?, phase: p[4], start_ms, end_ms };
            self.clock = (end_ms > start_ms).then_some(clock);
        }
        match opcode {
            OPCODE_MAP_ENTERED => {
                if self.moving_within(p) {
                    return None;
                }
                self.current = Some(Instance::new(u32_at(p, 0)?, ts_us));
                self.clock = None;
            }
            OPCODE_DUNGEON_STEP => {
                let (map, step) = (u32_at(p, 0)?, *p.get(4)?);
                let i = self.current.as_mut().filter(|i| i.map == map)?;
                match step {
                    STEP_ENTERED if i.started_us.is_some() => *i = Instance::new(map, ts_us),
                    STEP_STARTED if i.started_us.is_none() => {
                        i.started_us = Some(ts_us);
                        i.stages[0] = ts_us;
                    }
                    _ => return None,
                }
            }
            OPCODE_DUNGEON_COMPLETE => {
                let map = u32_at(p, 1)?;
                if *p.get(5)? != 1 {
                    return None;
                }
                let i = self.current.as_mut().filter(|i| i.map == map && i.completed_us.is_none())?;
                i.completed_us = Some(ts_us);
            }
            crate::state::OPCODE_MIDBOSS_KILLED => {
                let i = self.current.as_mut().filter(|i| i.started_us.is_some() && i.completed_us.is_none())?;
                let next = i.stages.iter().position(|t| *t == 0)?;
                i.stages[next] = ts_us;
            }
            OPCODE_MAP_EVENT_JOIN => {
                self.name_stay(p);
                return None;
            }
            _ => return None,
        }
        self.current
    }
}

impl Instance {
    fn new(map: u32, entered_us: u64) -> Self {
        Instance { map, entered_us, started_us: None, completed_us: None, stages: [0; MAX_STAGES] }
    }
}

fn u32_at(p: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(p.get(i..i + 4)?.try_into().ok()?))
}

fn u64_at(p: &[u8], i: usize) -> Option<u64> {
    Some(u64::from_le_bytes(p.get(i..i + 8)?.try_into().ok()?))
}

/// Leaving a map event: u32 event ID, and nothing more (every one in our recordings).
pub const OPCODE_MAP_EVENT_LEAVE: u16 = 0x922f;

/// The event ID and game name of a map event joined (`0x922e`): only the head is read, as
/// the rest is the progress message's. The names are the game's own, such as
/// `BossChallenge_MapEvent` or `Dungeon_Awaken_001_03_Sub_MapEvent`; one that isn't plain
/// printable text isn't a name.
pub fn parse_map_event_join(p: &[u8]) -> Option<(u32, String)> {
    let id = u32_at(p, 0)?;
    let len = usize::from(*p.get(4)?);
    let name = p.get(5..5 + len)?;
    if len == 0 || !name.iter().all(|b| b.is_ascii_graphic()) {
        return None;
    }
    Some((id, String::from_utf8(name.to_vec()).ok()?))
}

/// The dungeon and level a map event's name says, as the game writes them:
/// `ReforgedAbyss_Hard_Ketu_MapEvent` is ("ReforgedAbyss", "Hard"), and a dungeon with
/// stages has them as `G_01`, `G_03`…: `SunkenTemple_G_03_BossRoom_MapEvent` is
/// ("SunkenTemple", "G_03"). None for an event that names no level (a solo one, such as
/// `BossChallenge_MapEvent`, or one in the open world). Horn Den writes `_Mapevent`.
pub fn parse_event_place(name: &str) -> Option<(&str, &str)> {
    if !name.to_ascii_lowercase().contains("mapevent") {
        return None;
    }
    let (mut key, mut rest) = name.split_once('_')?;
    loop {
        let (token, after) = rest.split_once('_').unwrap_or((rest, ""));
        let len = match token {
            "Easy" | "Normal" | "Hard" => token.len(),
            "G" if after.split('_').next().is_some_and(|n| n.len() == 2 && n.bytes().all(|b| b.is_ascii_digit())) => "G_00".len(),
            _ => 0,
        };
        if len > 0 {
            return (!key.is_empty()).then(|| (key, &rest[..len]));
        }
        if after.is_empty() {
            return None;
        }
        // The token is part of the dungeon's own name.
        key = &name[..name.len() - after.len() - 1];
        rest = after;
    }
}

/// The mode a level of [`parse_event_place`] is, by the names the app shows. None for the
/// stages no recording has proven yet (`G_01`, `G_06`) and for anything new.
pub fn level_mode(level: &str) -> Option<&'static str> {
    match level {
        "Easy" => Some("Exploration"),
        "Normal" => Some("Conquest"),
        "Hard" => Some("Conquest [Hard]"),
        "G_03" => Some("Stage 2"),
        "G_09" => Some("Stage 4"),
        _ => None,
    }
}

/// The event ID of a map event left (`0x922f`).
pub fn parse_map_event_leave(p: &[u8]) -> Option<u32> {
    if p.len() != 4 {
        return None;
    }
    u32_at(p, 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::entities::tests::hex;

    #[test]
    fn follows_a_dungeon_run() {
        // The Vakron Sky Island run: entered, the countdown ends, "Expedition Complete",
        // then back in the world (map 1110).
        let mut m = Maps::default();
        let entered = m.feed(1_000, OPCODE_MAP_ENTERED, &hex("08 28 09 00 00 01")).unwrap();
        assert_eq!((entered.map, entered.entered_us, entered.started_us), (600_072, 1_000, None));
        m.feed(1_100, OPCODE_DUNGEON_STEP, &hex("08 28 09 00 01 8c 08 c4 62 a1 01 00 00 bc 7d c4 62 a1 01 00 00"));
        let started = m.feed(23_000, OPCODE_DUNGEON_STEP, &hex("08 28 09 00 02 ef 7d c4 62 a1 01 00 00 6f 6c fb 62 a1 01 00 00"));
        assert_eq!(started.unwrap().started_us, Some(23_000));
        // Its clock: the hour from when the countdown ended.
        let clock = m.clock().unwrap();
        assert_eq!((clock.phase, (clock.end_ms - clock.start_ms) / 1000), (2, 3600));
        // "Complete" as its state changes nothing: its result says it was cleared.
        assert!(m.feed(716_000, OPCODE_DUNGEON_STEP, &hex("08 28 09 00 03 b9 12 cf 62 a1 01 00 00 79 3a d8 62 a1 01 00 00")).is_none());
        assert!(m.feed(716_000, OPCODE_DUNGEON_COMPLETE, &hex("00 08 28 09 00 00 00")).is_none());
        let done = m.feed(716_000, OPCODE_DUNGEON_COMPLETE, &hex("00 08 28 09 00 01 00"));
        assert_eq!(done.unwrap().completed_us, Some(716_000));
        let world = m.feed(780_000, OPCODE_MAP_ENTERED, &hex("56 04 00 00 00 01")).unwrap();
        assert_eq!((world.map, world.started_us), (1110, None));
        assert_eq!(world.stages, [0; MAX_STAGES]);
        // A step for another map isn't this one's.
        assert!(m.feed(781_000, OPCODE_DUNGEON_STEP, &hex("08 28 09 00 02")).is_none());
    }

    #[test]
    fn a_dungeons_stages() {
        // Vakron Sky Island (2026-10-22): started 30 s in, Tiere died at 150 s, Thamon at 490 s.
        let mut m = Maps::default();
        let killed = |kind: u32| kind.to_le_bytes();
        m.feed(7, OPCODE_MAP_ENTERED, &hex("08 28 09 00 00 01"));
        // Not started yet: a middle boss doesn't count.
        assert!(m.feed(8, crate::state::OPCODE_MIDBOSS_KILLED, &killed(2_300_810)).is_none());
        assert_eq!(m.feed(30, OPCODE_DUNGEON_STEP, &hex("08 28 09 00 02")).unwrap().stages[0], 30);
        m.feed(150, crate::state::OPCODE_MIDBOSS_KILLED, &killed(2_300_810));
        let i = m.feed(490, crate::state::OPCODE_MIDBOSS_KILLED, &killed(2_300_811)).unwrap();
        assert_eq!(i.stages, [30, 150, 490, 0, 0, 0]);
        m.feed(723, OPCODE_DUNGEON_COMPLETE, &hex("00 08 28 09 00 01 00"));
        // Completed: no more stages.
        assert!(m.feed(730, crate::state::OPCODE_MIDBOSS_KILLED, &killed(2_300_811)).is_none());
    }

    #[test]
    fn moving_on_inside_a_dungeon_is_the_same_run() {
        // Fire Temple (2026-10-23): the map and its start again after each middle boss, then
        // a second run in the same connection, from step 1.
        let mut m = Maps::default();
        let ft = "d6 27 09 00";
        m.feed(7, OPCODE_MAP_ENTERED, &hex(&format!("{ft} 00 01")));
        m.feed(7, OPCODE_DUNGEON_STEP, &hex(&format!("{ft} 01")));
        m.feed(29, OPCODE_DUNGEON_STEP, &hex(&format!("{ft} 02")));
        m.feed(144, crate::state::OPCODE_MIDBOSS_KILLED, &2_300_311u32.to_le_bytes());
        assert!(m.feed(179, OPCODE_MAP_ENTERED, &hex(&format!("{ft} 00 01"))).is_none());
        assert!(m.feed(179, OPCODE_DUNGEON_STEP, &hex(&format!("{ft} 02"))).is_none());
        let i = m.feed(564, OPCODE_DUNGEON_COMPLETE, &hex(&format!("00 {ft} 01 00"))).unwrap();
        assert_eq!((i.map, i.entered_us, i.started_us, i.completed_us), (600_022, 7, Some(29), Some(564)));
        assert_eq!(i.stages[..3], [29, 144, 0]);
        // The next run: a new stay, whether the map comes first or step 1 does.
        assert_eq!(m.feed(642, OPCODE_MAP_ENTERED, &hex(&format!("{ft} 00 01"))).unwrap().entered_us, 642);
        m.feed(668, OPCODE_DUNGEON_STEP, &hex(&format!("{ft} 02")));
        let again = m.feed(700, OPCODE_DUNGEON_STEP, &hex(&format!("{ft} 01"))).unwrap();
        assert_eq!((again.entered_us, again.started_us), (700, None));
    }

    #[test]
    fn joining_and_leaving_a_map_event() {
        // As joining a boss challenge sent it (the head; the progress after it is made up).
        let p = hex("80 7b 05 00 16 42 6f 73 73 43 68 61 6c 6c 65 6e 67 65 5f 4d 61 70 45 76 65 6e 74 02 01 01");
        assert_eq!(parse_map_event_join(&p), Some((0x05_7b80, "BossChallenge_MapEvent".to_string())));
        assert_eq!(parse_map_event_join(&p[..20]), None, "cut short");
        assert_eq!(parse_map_event_join(&hex("80 7b 05 00 02 00 41")), None, "not a name");
        assert_eq!(parse_map_event_leave(&hex("80 7b 05 00")), Some(0x05_7b80));
        assert_eq!(parse_map_event_leave(&hex("80 7b 05 00 00")), None);
    }

    #[test]
    fn a_map_events_name_says_the_dungeon_and_its_level() {
        for (name, place) in [
            ("ReforgedAbyss_Hard_MapEvent", Some(("ReforgedAbyss", "Hard"))),
            ("ReforgedAbyss_Hard_Ketu_MapEvent", Some(("ReforgedAbyss", "Hard"))),
            ("Fire_Temple_Normal_BossRoom_MapEvent", Some(("Fire_Temple", "Normal"))),
            ("MadeUpKeep_Easy_MapEvent", Some(("MadeUpKeep", "Easy"))),
            ("FierceHornCave_Normal_Wave_Mapevent", Some(("FierceHornCave", "Normal"))),
            ("SunkenTemple_G_03_BossRoom_MapEvent", Some(("SunkenTemple", "G_03"))),
            ("MadeUp_G_Hard_MapEvent", Some(("MadeUp_G", "Hard"))),
            ("SF_WatchYourStep_01_D_MapEvent", None),
            ("BossChallenge_MapEvent", None),
            ("MadeUp_G_3_MapEvent", None),
            ("MadeUp_G", None),
            ("ReforgedAbyss_Hard", None),
            ("Hard_MapEvent", None),
            ("_Hard_MapEvent", None),
            ("MapEvent", None),
            ("_", None),
            ("", None),
        ] {
            assert_eq!(parse_event_place(name), place, "{name}");
        }
        let modes = ["Easy", "Normal", "Hard", "G_03", "G_09", "G_01", "G_06", "Nightmare"].map(level_mode);
        let proven = [Some("Exploration"), Some("Conquest"), Some("Conquest [Hard]"), Some("Stage 2"), Some("Stage 4")];
        assert_eq!(modes[..5], proven);
        assert_eq!(modes[5..], [None; 3]);
    }

    #[test]
    fn each_stay_keeps_the_first_name_that_says_where_it_is() {
        let mut m = Maps::default();
        let enter = |map: u32| [&map.to_le_bytes()[..], &[0, 1]].concat();
        let join = |name: &str| [&7u32.to_le_bytes()[..], &[name.len() as u8], name.as_bytes()].concat();
        // Not of an open map's.
        m.feed(1, OPCODE_MAP_ENTERED, &enter(1110));
        m.feed(2, OPCODE_MAP_EVENT_JOIN, &join("MadeUp_Hard_MapEvent"));
        assert_eq!(m.event_of(1), None);
        m.feed(10, OPCODE_MAP_ENTERED, &enter(699_001));
        m.feed(11, OPCODE_MAP_EVENT_JOIN, &join("MadeUp_Sub_MapEvent"));
        assert_eq!(m.event_of(10), None, "it says no level");
        assert!(m.feed(12, OPCODE_MAP_EVENT_JOIN, &join("MadeUp_Hard_MapEvent")).is_none(), "the stay itself is as it was");
        // Kept over a move inside the dungeon, and over the names of its parts.
        m.feed(20, OPCODE_MAP_ENTERED, &enter(699_001));
        m.feed(21, OPCODE_MAP_EVENT_JOIN, &join("MadeUp_Hard_BossRoom_MapEvent"));
        assert_eq!(m.event_of(m.current().unwrap().entered_us), Some("MadeUp_Hard_MapEvent"));
        // A new stay has none until its own comes; the one before keeps its name, for four.
        m.feed(30, OPCODE_MAP_ENTERED, &enter(699_002));
        assert_eq!((m.event_of(30), m.event_of(10)), (None, Some("MadeUp_Hard_MapEvent")));
        for (at, map) in [(40, 699_003), (50, 699_004), (60, 699_005)] {
            m.feed(at, OPCODE_MAP_ENTERED, &enter(map));
            m.feed(at, OPCODE_MAP_EVENT_JOIN, &join("MadeUp_Normal_MapEvent"));
        }
        assert!(m.event_of(10).is_some() && m.event_of(60).is_some());
        m.feed(70, OPCODE_MAP_ENTERED, &enter(699_006));
        m.feed(70, OPCODE_MAP_EVENT_JOIN, &join("MadeUp_Normal_MapEvent"));
        assert!(m.event_of(10).is_none() && m.event_of(40).is_some());
    }
}
