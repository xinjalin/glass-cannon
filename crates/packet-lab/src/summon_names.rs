//! `summon-names`: every summon spawn (`0x3641`) whose tail names its owner by name
//! (`07 02 01 07`, a length and a name) in a recording, with what the meter knew then: who
//! has that name, their class, whether they're in view, how their spawn fits the summon's
//! (see `meter_core::entities::name_fit`), and the classes the summon's hits
//! were of until it left view or spawned again. For working out the layout (see
//! docs/protocol.md, "Summoned creatures and their owners").

use std::collections::{HashMap, HashSet};
use std::path::Path;

use anyhow::Result;

use meter_core::classes::class_code_of_skill;
use meter_core::entities::{name_fit, OPCODE_MOB_SPAWN, OPCODE_PLAYER_SPAWN};
use meter_core::meter::{Meter, Scope};
use meter_core::protocol::{read_varint, OPCODE_DAMAGE, OPCODE_DOT};
use meter_core::damage;

const MARK: [u8; 16] = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x80, 0x75, 0xd5, 0x2a, 0xbb, 0x03, 0x00, 0x00];
const NAME_TAG: [u8; 4] = [0x07, 0x02, 0x01, 0x07];
const PLAYER_GONE: u16 = 0x3647;
const NPC_GONE: u16 = 0x3642;
const MAP_ENTERED: u16 = 0x4002;

struct Found {
    /// Which of the recording's connections it came on.
    from: usize,
    at_s: f64,
    before: HashMap<u32, u32>,
    before_damage: u64,
    first_before_s: Option<f64>,
    id: u64,
    line: String,
    classes: HashMap<u32, u32>,
    damage: u64,
    open: bool,
    /// Who the meter had as its owner just after its spawn, and when it left view (or
    /// spawned again, or the recording ended).
    owner_then: Option<u64>,
    owner_last: Option<u64>,
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(" ")
}

fn name_at(p: &[u8], i: usize) -> Option<(String, usize)> {
    let len = usize::from(*p.get(i)?);
    if !(1..=36).contains(&len) {
        return None;
    }
    let s = std::str::from_utf8(p.get(i + 1..i + 1 + len)?).ok()?;
    s.chars().all(char::is_alphanumeric).then(|| (s.to_string(), i + 1 + len))
}

pub fn run(path: &Path, meter: &mut Meter) -> Result<()> {
    let m = super::load_recording(path)?;
    let t0 = m.messages.first().map_or(0, |msg| msg.ts_us);
    meter.set_scope(Scope::Everyone);
    // Players seen on this map (a spawn or a hit since the last map change), and seen leaving.
    let mut on_map: HashSet<u64> = HashSet::new();
    let mut left: HashSet<u64> = HashSet::new();
    let mut player_spawns: HashMap<u64, Vec<u8>> = HashMap::new();
    // Classes of skills each entity hit with (whole recording).
    let mut player_classes: HashMap<u64, HashSet<u32>> = HashMap::new();
    for msg in &m.messages {
        if matches!(msg.opcode, OPCODE_DAMAGE | OPCODE_DOT) {
            if let Some(ev) = damage::parse(&msg.payload) {
                if let Some(c) = class_code_of_skill(ev.skill) {
                    player_classes.entry(ev.attacker).or_default().insert(c);
                }
            }
        }
    }
    let mut found: Vec<Found> = Vec::new();
    // Hits by each ID since it last left view (or the map changed): (classes, damage, first).
    let mut pending: HashMap<u64, (HashMap<u32, u32>, u64, f64)> = HashMap::new();
    // When each name was first seen named (a player spawn, your own, a death).
    let mut named: HashMap<String, (f64, u64)> = HashMap::new();
    // Every time each name was named, and when each mob ID left view.
    let mut named_all: HashMap<String, Vec<f64>> = HashMap::new();
    let mut gone_at: HashMap<u64, Vec<f64>> = HashMap::new();
    let mut maps: Vec<f64> = Vec::new();
    for (msg, from) in m.messages.iter().zip(&m.from) {
        let p = &msg.payload;
        let at_s = (msg.ts_us - t0) as f64 / 1e6;
        match msg.opcode {
            MAP_ENTERED => {
                maps.push(at_s);
                pending.clear();
                on_map.clear();
                left.clear();
            }
            OPCODE_PLAYER_SPAWN => {
                let mut i = 0;
                if let Some(id) = read_varint(p, &mut i) {
                    on_map.insert(id);
                    left.remove(&id);
                    player_spawns.insert(id, p.clone());
                }
            }
            PLAYER_GONE => {
                let mut i = 0;
                if let Some(id) = read_varint(p, &mut i) {
                    left.insert(id);
                }
            }
            NPC_GONE | OPCODE_MOB_SPAWN => {
                let mut i = 0;
                if let Some(id) = read_varint(p, &mut i) {
                    if msg.opcode == NPC_GONE {
                        gone_at.entry(id).or_default().push(at_s);
                        pending.remove(&id);
                    }
                    let owner = meter.registry().owner_of(id);
                    for f in found.iter_mut().filter(|f| f.id == id && f.open) {
                        f.open = false;
                        f.owner_last = owner;
                    }
                }
            }
            OPCODE_DAMAGE | OPCODE_DOT => {
                if let Some(ev) = damage::parse(p) {
                    if meter.registry().player_name(ev.attacker).is_some() || meter.registry().is_self(ev.attacker) {
                        on_map.insert(ev.attacker);
                        left.remove(&ev.attacker);
                    }
                    if ev.damage.is_some() {
                        let e = pending.entry(ev.attacker).or_insert_with(|| (HashMap::new(), 0, at_s));
                        *e.0.entry(class_code_of_skill(ev.skill).unwrap_or(0)).or_default() += 1;
                        e.1 += ev.damage.unwrap_or(0);
                    }
                    for f in found.iter_mut().filter(|f| f.id == ev.attacker && f.open) {
                        let c = class_code_of_skill(ev.skill).unwrap_or(0);
                        *f.classes.entry(c).or_default() += 1;
                        f.damage += ev.damage.unwrap_or(0);
                    }
                }
            }
            _ => {}
        }
        if msg.opcode == OPCODE_MOB_SPAWN {
            if let Some(line) = describe(p, meter, &on_map, &left, &player_spawns, &player_classes) {
                let mut i = 0;
                let id = read_varint(p, &mut i).unwrap_or(0);
                let (before, before_damage, first) = pending.remove(&id).map_or((HashMap::new(), 0, None), |(c, d, f)| (c, d, Some(f)));
                found.push(Found { from: *from, at_s, before, before_damage, first_before_s: first, id, line, classes: HashMap::new(), damage: 0, open: true, owner_then: None, owner_last: None });
            }
        }
        if matches!(msg.opcode, OPCODE_PLAYER_SPAWN | 0x3633) {
            if let Some((id, n)) = meter_core::entities::parse_named_spawn(p) {
                named_all.entry(n.clone()).or_default().push(at_s);
                named.entry(n).or_insert((at_s, id));
            }
        }
        meter.tick(msg.ts_us);
        meter.feed(msg.ts_us, msg.opcode, p);
        if msg.opcode == OPCODE_MOB_SPAWN {
            let mut i = 0;
            let id = read_varint(p, &mut i).unwrap_or(0);
            if let Some(f) = found.iter_mut().rev().find(|f| f.id == id && f.open) {
                f.owner_then = meter.registry().owner_of(id);
            }
        }
    }
    for f in found.iter_mut().filter(|f| f.open) {
        f.owner_last = meter.registry().owner_of(f.id);
    }
    for f in &found {
        let mut cl: Vec<_> = f.classes.iter().collect();
        cl.sort();
        let mut bl: Vec<_> = f.before.iter().collect();
        bl.sort();
        let name1 = f.line.split("name1 \"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("");
        let later = named.get(name1).map(|(t, id)| format!("first named at {t:.3} ent {id}"));
        let next = named_all.get(name1).and_then(|v| v.iter().find(|t| **t >= f.at_s)).map(|t| t - f.at_s);
        let left = gone_at.get(&f.id).and_then(|v| v.iter().find(|t| **t >= f.at_s)).map(|t| t - f.at_s);
        let map = maps.iter().find(|t| **t >= f.at_s).map(|t| t - f.at_s);
        let later = format!("{later:?} next named +{next:?} summon left +{left:?} next map +{map:?} owner then {:?} last {:?}", f.owner_then, f.owner_last);
        let flow_name = m.flows[f.from].display();
        println!(
            "{flow_name}\t{:.3}\t{}\t{}\thits after {:?} damage {}\tbefore {:?} damage {} first {:?}\tname {:?}",
            f.at_s, f.id, f.line, cl, f.damage, bl, f.before_damage, f.first_before_s, later
        );
    }
    Ok(())
}

fn describe(
    p: &[u8],
    meter: &Meter,
    on_map: &HashSet<u64>,
    left: &HashSet<u64>,
    spawns: &HashMap<u64, Vec<u8>>,
    classes: &HashMap<u64, HashSet<u32>>,
) -> Option<String> {
    let mut i = 0;
    let id = read_varint(p, &mut i)?;
    let mark = p.windows(MARK.len()).position(|w| w == MARK)? + MARK.len();
    let mut j = mark;
    let who = read_varint(p, &mut j)?;
    let tag = j + p.get(j..)?.windows(4).position(|w| w == NAME_TAG)?;
    let (name1, end1) = name_at(p, tag + 4)?;
    let after = &p[end1..p.len().min(end1 + 64)];
    let u = after.get(..4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    let rest = after.get(4..).unwrap_or(&[]);
    // A u16 server and a second name, wherever they read.
    let mut second = None;
    for k in 0..rest.len().min(12) {
        if let Some((n, _)) = name_at(rest, k + 2) {
            if n.len() >= 2 {
                let server = u16::from_le_bytes([rest[k], rest[k + 1]]);
                second = Some((k, server, n));
                break;
            }
        }
    }
    let r = meter.registry();
    let ty = meter_core::entities::parse_mob_spawn(p).map(|(_, t)| t);
    let named = meter_core::entities::parse_summon_owner_name(p);
    let who_name = |n: &str| -> String {
        let mut ids: Vec<u64> = r.players().filter(|(_, pn)| *pn == n).map(|(id, _)| id).collect();
        if r.self_name() == Some(n) {
            if let Some(me) = r.self_id() {
                ids.push(me);
            }
        }
        let party = r.party().iter().find(|m| m.name == n).map(|m| format!("party(char {} server {})", m.character, m.server));
        let mut out = format!("{} matches", ids.len());
        for id in ids {
            let me = if r.is_self(id) { " SELF" } else { "" };
            let state = if left.contains(&id) { "left" } else if on_map.contains(&id) || r.is_self(id) { "onmap" } else { "notseen" };
            let sc = r.spawn_info(id).class_code;
            let mut hc: Vec<_> = classes.get(&id).map(|s| s.iter().copied().collect()).unwrap_or_default();
            hc.sort();
            // Where this spawn's u32 and server sit in the player's own spawn, if anywhere.
            let in_spawn = spawns.get(&id).map(|s| {
                let pos_u = u.and_then(|u| s.windows(4).position(|w| w == u.to_le_bytes()));
                let pos_s = second.as_ref().and_then(|(_, sv, _)| s.windows(2).position(|w| w == sv.to_le_bytes()));
                let block = second.as_ref().map(|(k, _, n)| &after[6..4 + k + 3 + n.len()]);
                let pos_b = block.and_then(|b| s.windows(b.len()).position(|w| w == b));
                let head = s.windows(6).position(|w| w == &after[..6]);
                format!("u32@{pos_u:?} server@{pos_s:?} legionblock@{pos_b:?} head6@{head:?} len {}", s.len())
            });
            // How the meter's rule takes their latest spawn (you: by your class and server).
            let fit = named.as_ref().map(|n| if r.is_self(id) { meter.your_name_fit(n) } else { name_fit(n, r.spawn_tail(id)) });
            out += &format!(" [ent {id}{me} {state} spawncls {sc:?} hitcls {hc:?} fit {fit:?} {in_spawn:?}]");
        }
        if let Some(pt) = party {
            out += &format!(" {pt}");
        }
        out
    };
    let cls = p.get(end1).and_then(|b| meter_core::entities::class_of_byte(*b));
    let mut line = format!(
        "bytecls {cls:?} type {ty:?} who {} tag@+{} len1 {} name1 {name1:?} u32 {u:?} ({}) second {:?} | {}",
        if who == id { "self".to_string() } else { who.to_string() },
        tag - mark,
        name1.len(),
        u.map(|u| format!("{u:#x}")).unwrap_or_default(),
        second.as_ref().map(|(k, s, n)| (k, s, n.len(), n.clone())),
        who_name(&name1),
    );
    if let Some((_, _, n2)) = &second {
        line += &format!(" | second: {}", who_name(n2));
    }
    line += &format!(" | selfsrv {:?} | after: {}", r.self_server(), hex(after));
    line += &format!(" | before: {}", hex(&p[mark..tag]));
    Some(line)
}
