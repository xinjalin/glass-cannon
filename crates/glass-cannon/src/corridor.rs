//! Your faction's Abyss artifacts, for the world timers window: how many of each layer's
//! artifacts your faction holds and until when, as the game last sent them (the Abyss map,
//! `0xe307`, and entering the Abyss, `0xe305`; see `meter_core::contents`). Your faction
//! is your server's: 1xxx Elyos, 2xxx Asmodians, as the official character index and
//! kisk.app's battles have them.
//!
//! It is there for the Abyss Corridor, but it says nothing about the Corridor itself, on
//! purpose. Guides tie the Corridor to the artifacts your faction holds (one entry per
//! artifact in Season 1, Lower Abyss Keys "issued by occupying" them in Season 2), yet
//! they disagree on how (Korea's 2026-12-16 update gives a key for an artifact the enemy
//! holds too, and Season 1 had a corridor for a faction holding none), and none of our
//! recordings has a Corridor run. So this shows who holds what, until when, and not
//! whether you can go in.
//!
//! Which ticket is the Corridor's isn't known either, and none is shown as such. The
//! leads, for when a recording of a run settles it: tickets 10000001-10000006 (six, one
//! per artifact; all six were cleared together, with 208 and 209, at the first login of
//! Season 2, when nobody held any artifact; 10000001 had 130,000 ms, the Corridor's
//! 2 min 10 s, in one login list on 2026-10-24, while that character's faction held all
//! three of the first layer's), and 208 and 209 (new in Season 2, never with a count:
//! perhaps the Lower and Middle Abyss Keys).
//!
//! The Abyss isn't one for every server: sieges are fought between servers (kisk.app's
//! battles name two), so a map read on one server says nothing about another's. Each
//! layer keeps the server it was read on, and when, and counts as your faction's only on
//! that server. Entering the Abyss sends one layer, so the other keeps its own time.

use std::collections::BTreeMap;
use std::sync::Arc;

use meter_core::contents::{Artifact, Siege, ASMODIANS, ELYOS};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::{lock, AppState};

/// A week: the sieges are weekly, so who held a layer a week ago says nothing about now,
/// even where the game gave no "until" (the second layer, in every map we have).
const WEEK_MS: u64 = 7 * 24 * 3_600_000;

/// A server's faction ([`ELYOS`] or [`ASMODIANS`]) by its ID: the thousands say it.
pub fn faction_of_server(server: u16) -> Option<u8> {
    match server / 1000 {
        1 => Some(ELYOS),
        2 => Some(ASMODIANS),
        _ => None,
    }
}

fn faction_name(faction: u8) -> Option<&'static str> {
    match faction {
        ELYOS => Some("Elyos"),
        ASMODIANS => Some("Asmodians"),
        _ => None,
    }
}

fn server_name(server: u16) -> Option<&'static str> {
    crate::inspect::servers().iter().find(|(id, _)| *id == server).map(|(_, name)| name.as_str())
}

/// When and where a layer's artifacts were last sent (kept in `contents.json`).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LayerSeen {
    /// ms since 1970.
    pub ms: u64,
    /// The server you were on; None when the meter didn't know it.
    #[serde(default)]
    pub server: Option<u16>,
    /// The first "until" (any layer's) after it was read: a siege may change hands then.
    #[serde(default)]
    pub next_until_ms: Option<u64>,
}

/// Your faction's artifacts, layer by layer.
#[derive(Debug, Serialize, PartialEq)]
pub struct FactionArtifacts {
    /// "Elyos" or "Asmodians"; None until the meter has seen your server.
    pub faction: Option<&'static str>,
    pub layers: Vec<LayerHold>,
}

/// One layer's artifacts: how many there are, and who holds how many.
#[derive(Debug, Serialize, PartialEq)]
pub struct LayerHold {
    /// 1 or 2 (the game's 1001-1003 and 2001-2003).
    pub layer: u32,
    pub artifacts: u32,
    pub elyos: u32,
    pub asmodians: u32,
    /// How many your faction holds: only when it was read on the server you're on.
    pub yours: Option<u32>,
    /// When the layer's holding ends (ms since 1970), as the game said.
    pub until_ms: Option<u64>,
    /// When the game last sent this layer (ms since 1970).
    pub as_of_ms: u64,
    /// The server it was read on (None: not known), and its name.
    pub seen_on: Option<u16>,
    pub seen_on_name: Option<&'static str>,
    /// Who holds them now isn't known: its holding's time has passed, or another layer's
    /// has since it was read (a siege may have changed hands), or it's a week old.
    pub stale: bool,
}

/// Notes the layers a message sent artifacts for: now, on `server`, with the first
/// "until" to come of the sieges known once the message's own are in (`known`, the ones
/// kept, before the message is merged into them).
pub fn note_seen(
    seen: &mut BTreeMap<u32, LayerSeen>,
    known: &BTreeMap<u32, Siege>,
    sieges: &[Siege],
    artifacts: &[Artifact],
    server: Option<u16>,
    now_ms: u64,
) {
    let sent = |event: u32| sieges.iter().any(|s| s.event == event);
    let next_until_ms = sieges
        .iter()
        .chain(known.values().filter(|s| !sent(s.event)))
        .filter_map(|s| s.until_ms)
        .filter(|u| *u > now_ms)
        .min();
    for a in artifacts {
        seen.insert(a.id / 1000, LayerSeen { ms: now_ms, server, next_until_ms });
    }
}

/// Who held each layer's artifacts, as last sent, counted for `server`'s faction where the
/// layer was read on `server`. A layer with nothing in `seen` (kept before the meter noted
/// it) was read at `abyss_ms` on a server not known.
pub fn faction_artifacts(
    sieges: &BTreeMap<u32, Siege>,
    artifacts: &BTreeMap<u32, Artifact>,
    seen: &BTreeMap<u32, LayerSeen>,
    abyss_ms: u64,
    server: Option<u16>,
    now_ms: u64,
) -> FactionArtifacts {
    let faction = server.and_then(faction_of_server);
    let mut layers: BTreeMap<u32, LayerHold> = BTreeMap::new();
    for a in artifacts.values() {
        let layer = a.id / 1000;
        let l = layers.entry(layer).or_insert_with(|| {
            let until_ms = sieges.get(&(layer * 1000 + 1)).and_then(|s| s.until_ms);
            let seen = seen.get(&layer).copied().unwrap_or_else(|| LayerSeen {
                ms: abyss_ms,
                server: None,
                next_until_ms: sieges.values().filter_map(|s| s.until_ms).filter(|u| *u > abyss_ms).min(),
            });
            let here = faction.is_some() && seen.server.is_some() && seen.server == server;
            let stale = until_ms.is_some_and(|u| now_ms >= u)
                || seen.next_until_ms.is_some_and(|u| now_ms >= u)
                || now_ms.saturating_sub(seen.ms) >= WEEK_MS;
            LayerHold {
                layer,
                artifacts: 0,
                elyos: 0,
                asmodians: 0,
                yours: here.then_some(0),
                until_ms,
                as_of_ms: seen.ms,
                seen_on: seen.server,
                seen_on_name: seen.server.and_then(server_name),
                stale,
            }
        });
        l.artifacts += 1;
        match a.owner {
            ELYOS => l.elyos += 1,
            ASMODIANS => l.asmodians += 1,
            _ => {}
        }
        if let Some(n) = l.yours.as_mut() {
            *n += u32::from(Some(a.owner) == faction);
        }
    }
    FactionArtifacts { faction: faction.and_then(faction_name), layers: layers.into_values().collect() }
}

/// Notes where and when the game sent artifacts (before the contents are merged and
/// saved, which saves this too).
pub fn take(app: &AppState, c: &meter_core::meter::Contents) {
    if c.artifacts.is_empty() {
        return;
    }
    let server = crate::inspect::your_server(app);
    let mut known = lock(&app.contents);
    let known = &mut *known;
    note_seen(&mut known.abyss_seen, &known.sieges, &c.sieges, &c.artifacts, server, crate::hotkeys::now_ms());
}

/// The world timers' block of your faction's artifacts, on or off; the widget is told
/// (`timer-settings`).
#[tauri::command]
pub fn set_faction_artifacts(handle: AppHandle, app: State<'_, Arc<AppState>>, on: bool) {
    let mut s = lock(&app.settings);
    s.faction_artifacts = on;
    s.save(&app.config_dir);
    drop(s);
    let _ = handle.emit("timer-settings", ());
}

#[cfg(test)]
mod tests {
    use super::*;
    use meter_core::contents::{parse_abyss, OPCODE_ABYSS_ENTERED, OPCODE_ABYSS_MAP};

    const HOUR: u64 = 3_600_000;

    fn hex(s: &str) -> Vec<u8> {
        s.split_whitespace().map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
    }

    /// What the app keeps: the sieges, the artifacts and where and when each layer was
    /// read, as `take` and `KnownContents::update` keep them.
    #[derive(Default)]
    struct Kept {
        sieges: BTreeMap<u32, Siege>,
        artifacts: BTreeMap<u32, Artifact>,
        seen: BTreeMap<u32, LayerSeen>,
        abyss_ms: u64,
    }

    impl Kept {
        fn read(&mut self, opcode: u16, p: &[u8], server: Option<u16>, now: u64) {
            let (sieges, artifacts) = parse_abyss(opcode, p).unwrap();
            note_seen(&mut self.seen, &self.sieges, &sieges, &artifacts, server, now);
            self.sieges.extend(sieges.into_iter().map(|s| (s.event, s)));
            self.artifacts.extend(artifacts.into_iter().map(|a| (a.id, a)));
            self.abyss_ms = now;
        }

        fn view(&self, server: Option<u16>, now: u64) -> FactionArtifacts {
            faction_artifacts(&self.sieges, &self.artifacts, &self.seen, self.abyss_ms, server, now)
        }
    }

    /// The repo's real Abyss map of 2026-10-23, read on `server` that Friday.
    fn october(server: Option<u16>) -> Kept {
        let mut k = Kept::default();
        k.read(OPCODE_ABYSS_MAP, &hex(include_str!("../../meter-core/testdata/abyss-map.hex")), server, FRIDAY);
        k
    }

    /// The Abyss map as the game sent it on 2026-12-17, Season 2's first day (11:05 UTC,
    /// before that day's siege), built from its layout with its times and owners (the
    /// artifacts' other fields left 0). The first layer's war has an "until" (Thursday
    /// 12:10 UTC) though nobody holds anything.
    fn season_two_start() -> Vec<u8> {
        let mut p = vec![0, 0, 2];
        p.extend([1, 0xe9, 3, 0, 0, 3, 0]); // 1001
        p.extend(0u64.to_le_bytes());
        p.extend(DEC_17_1210.to_le_bytes());
        p.extend([0, 0xd1, 7, 0, 0, 3, 0]); // 2001, no "until"
        p.extend(0u64.to_le_bytes());
        p.push(6);
        for id in [1001u32, 1002, 1003, 2001, 2002, 2003] {
            p.extend(id.to_le_bytes());
            p.extend([0; 13]);
        }
        p
    }

    /// Entering the first layer, made up from the layout `0xe305` is read by (no recording
    /// has one): its war, with no "until", and its three artifacts, all held by `owner`.
    fn entered_first_layer(owner: u8) -> Vec<u8> {
        let mut p = vec![0, 0xe9, 3, 0, 0, 3, 0];
        p.extend(0u64.to_le_bytes());
        p.push(3);
        for id in [1001u32, 1002, 1003] {
            p.extend(id.to_le_bytes());
            p.extend([0; 4]);
            p.push(owner);
            p.extend([0; 8]);
        }
        p
    }

    /// Friday 2026-10-23 10:06:40 UTC: when the tests read that map.
    const FRIDAY: u64 = 1_792_750_000_000;
    /// Saturday 2026-10-24 12:10 UTC: the first layer's "until" in that map.
    const OCT_24_1210: u64 = 1_792_843_800_000;
    /// Thursday 2026-12-17 12:10 UTC.
    const DEC_17_1210: u64 = 1_797_509_400_000;

    #[test]
    fn a_server_says_its_faction() {
        assert_eq!(faction_of_server(1501), Some(ELYOS));
        assert_eq!(faction_of_server(2503), Some(ASMODIANS));
        assert_eq!(faction_of_server(999), None);
        assert_eq!(faction_of_server(3001), None);
    }

    #[test]
    fn your_faction_holds_the_first_layer_until_saturday() {
        // Opening the Abyss map (2026-10-23, a Friday): the Asmodians hold the first layer's
        // three since Thursday's siege, until Saturday 12:10 UTC; nobody the second's.
        let k = october(Some(2503));
        let v = k.view(Some(2503), FRIDAY);
        assert_eq!(v.faction, Some("Asmodians"));
        assert_eq!(
            v.layers[0],
            LayerHold {
                layer: 1,
                artifacts: 3,
                elyos: 0,
                asmodians: 3,
                yours: Some(3),
                until_ms: Some(OCT_24_1210),
                as_of_ms: FRIDAY,
                seen_on: Some(2503),
                seen_on_name: server_name(2503),
                stale: false,
            }
        );
        assert_eq!((v.layers[1].layer, v.layers[1].artifacts, v.layers[1].yours, v.layers[1].until_ms), (2, 3, Some(0), None));
        // Your server not seen yet: the counts, and no faction.
        let v = k.view(None, FRIDAY);
        assert_eq!((v.faction, v.layers[0].yours, v.layers[0].asmodians), (None, None, 3));
    }

    #[test]
    fn a_map_read_on_another_server_isnt_yours() {
        // Read on 2503, then seen from an alt on another server, of either faction: the
        // counts, but none of them yours (that server's sieges are its own).
        let k = october(Some(2503));
        for alt in [2507, 1501] {
            let v = k.view(Some(alt), FRIDAY);
            assert!(v.faction.is_some());
            assert!(v.layers.iter().all(|l| l.yours.is_none() && l.seen_on == Some(2503)));
            assert_eq!((v.layers[0].asmodians, v.layers[0].elyos), (3, 0));
        }
        // Read while the meter didn't know your server: not yours on any.
        let k = october(None);
        assert!(k.view(Some(2503), FRIDAY).layers.iter().all(|l| l.yours.is_none() && l.seen_on.is_none()));
    }

    #[test]
    fn once_a_siege_time_passes_neither_layer_is_known() {
        let k = october(Some(2503));
        // Before Saturday 12:10 UTC both stand.
        assert!(k.view(Some(2503), OCT_24_1210 - 1).layers.iter().all(|l| !l.stale));
        // After it, the first layer's holding has ended, and the second's (it has no "until"
        // of its own) may have changed with it: neither is known.
        assert!(k.view(Some(2503), OCT_24_1210).layers.iter().all(|l| l.stale));
        // Two months on, as in Season 2 with the map not opened again: still not known.
        assert!(k.view(Some(2503), DEC_17_1210).layers.iter().all(|l| l.stale));
        // A map with no "until" at all is not known after a week.
        let mut k = Kept::default();
        let mut p = season_two_start();
        p[3] = 0; // the first layer's war without its "until"
        p.drain(18..26);
        k.read(OPCODE_ABYSS_MAP, &p, Some(2503), FRIDAY);
        assert!(k.view(Some(2503), FRIDAY + 6 * 24 * HOUR).layers.iter().all(|l| !l.stale));
        assert!(k.view(Some(2503), FRIDAY + WEEK_MS).layers.iter().all(|l| l.stale));
    }

    #[test]
    fn entering_one_layer_leaves_the_others_time_alone() {
        // The map on Friday, then the first layer entered on Sunday (the Elyos hold it now).
        let mut k = october(Some(2503));
        let sunday = FRIDAY + 2 * 24 * HOUR;
        k.read(OPCODE_ABYSS_ENTERED, &entered_first_layer(ELYOS), Some(2503), sunday);
        let v = k.view(Some(2503), sunday);
        assert_eq!((v.layers[0].as_of_ms, v.layers[0].yours, v.layers[0].elyos, v.layers[0].stale), (sunday, Some(0), 3, false));
        // The second layer is still Friday's, and Saturday's siege time has passed since.
        assert_eq!((v.layers[1].as_of_ms, v.layers[1].stale), (FRIDAY, true));
    }

    #[test]
    fn nobody_holds_anything_at_season_two_start() {
        let mut k = Kept::default();
        k.read(OPCODE_ABYSS_MAP, &season_two_start(), Some(2503), DEC_17_1210 - HOUR);
        let v = k.view(Some(2503), DEC_17_1210 - HOUR);
        assert_eq!(v.layers.len(), 2);
        assert!(v.layers.iter().all(|l| l.artifacts == 3 && l.yours == Some(0) && l.elyos + l.asmodians == 0 && !l.stale));
        assert_eq!(v.layers[0].until_ms, Some(DEC_17_1210));
    }

    #[test]
    fn contents_saved_before_it_are_from_an_unknown_server() {
        // contents.json as v0.58.0 wrote it: the artifacts and their time, no layers seen.
        let old: crate::store::KnownContents = serde_json::from_str(
            r#"{ "tickets": {}, "tickets_ms": 0,
                 "sieges": { "1001": { "event": 1001, "since_ms": 1792679280000, "until_ms": 1792843800000 } },
                 "artifacts": { "1001": { "id": 1001, "owner": 2 }, "1002": { "id": 1002, "owner": 2 } },
                 "abyss_ms": 1792750000000 }"#,
        )
        .unwrap();
        assert!(old.abyss_seen.is_empty());
        let v = faction_artifacts(&old.sieges, &old.artifacts, &old.abyss_seen, old.abyss_ms, Some(2503), FRIDAY);
        let l = &v.layers[0];
        assert_eq!((l.as_of_ms, l.seen_on, l.yours, l.asmodians, l.stale), (FRIDAY, None, None, 2, false));
        // Its siege time still ends it.
        assert!(faction_artifacts(&old.sieges, &old.artifacts, &old.abyss_seen, old.abyss_ms, Some(2503), OCT_24_1210).layers[0].stale);
    }

    #[test]
    fn settings_saved_before_it_have_it_on() {
        // settings.json as v0.58.0 wrote it has no such field: on.
        let old: crate::store::Settings = serde_json::from_str(r#"{ "record": true }"#).unwrap();
        assert!(old.faction_artifacts && crate::store::Settings::default().faction_artifacts);
        let off: crate::store::Settings = serde_json::from_str(r#"{ "faction_artifacts": false }"#).unwrap();
        assert!(!off.faction_artifacts);
    }

    #[test]
    fn nothing_known_is_no_layers() {
        let v = faction_artifacts(&BTreeMap::new(), &BTreeMap::new(), &BTreeMap::new(), 0, Some(2503), 1);
        assert_eq!((v.faction, v.layers.len()), (Some("Asmodians"), 0));
    }
}
