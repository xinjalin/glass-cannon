//! `packet-lab dups`: what repeats among a recording's hits, and whether two game
//! connections ever delivered at once. It only counts: the meter drops nothing, since every
//! repeat with damage checked so far was a real hit (see `meter_core::repeats`).

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::net::SocketAddr;
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::Value;

use meter_core::game::GameStreams;
use meter_core::pipeline::{ChunkKind, StreamChunk};
use meter_core::recorder::Side;
use meter_core::repeats::{self, Repeats, SAME_BYTES_US, SAME_HIT_US, WINDOW_HITS};
use meter_core::session;

pub fn run(path: &Path) -> Result<()> {
    let mut total = Repeats::default();
    let flows = super::game_flows(path)?;
    for flow in &flows {
        let m = session::read_messages(flow, Side::In)?;
        let r = repeats::scan(&m.messages);
        let name = flow.file_name().unwrap_or_default().to_string_lossy();
        println!("{name}");
        print(&r);
        total.hits += r.hits;
        total.same_bytes += r.same_bytes;
        total.same_bytes_damage += r.same_bytes_damage;
        total.same_bytes_damage_sum += r.same_bytes_damage_sum;
        total.same_bytes_missed += r.same_bytes_missed;
        total.same_bytes_2s_damage += r.same_bytes_2s_damage;
        total.same_hit_other_bytes += r.same_hit_other_bytes;
    }
    if flows.len() > 1 {
        println!("all {} game connections", flows.len());
        print(&total);
    }
    // Two game connections at once: the session's connections through the live engine's
    // own check, in the order their data came.
    if path.join("flows").is_dir() {
        let (delivering, messages, overlapping) = replay_session(path)?;
        println!(
            "\nlive check: {delivering} game connection(s) delivered {messages} messages; two game connections at once: {overlapping} messages"
        );
    }
    println!("\nnothing is dropped: these are counts, for checking a recording");
    Ok(())
}

fn print(r: &Repeats) {
    println!("  hits (0x3804): {}", r.hits);
    println!(
        "  same bytes as one of the {WINDOW_HITS} before: {} ({} with damage, {} damage; {} count as a miss)",
        r.same_bytes, r.same_bytes_damage, r.same_bytes_damage_sum, r.same_bytes_missed
    );
    println!("  same bytes with damage within {} s: {}", SAME_BYTES_US / 1_000_000, r.same_bytes_2s_damage);
    println!(
        "  same target, attacker, skill, cast, hit and damage within {} s, other bytes: {}",
        SAME_HIT_US / 1_000_000,
        r.same_hit_other_bytes
    );
}

/// Feeds every TCP connection of a session through [`GameStreams`], merged by time as
/// the capture saw them. Returns the connections that delivered messages, the messages,
/// and how many of those came while another connection was delivering too.
fn replay_session(session: &Path) -> Result<(usize, usize, u64)> {
    let chunks = session_chunks(session)?;
    let mut game = GameStreams::default();
    let mut out = Vec::new();
    let mut by_flow: BTreeMap<u32, usize> = BTreeMap::new();
    for c in chunks {
        let flow = c.flow;
        let before = out.len();
        game.push(c, &mut out);
        if out.len() > before {
            *by_flow.entry(flow).or_default() += out.len() - before;
        }
        // Only the count matters here.
        out.clear();
    }
    Ok((by_flow.len(), by_flow.values().sum(), game.overlapping()))
}

/// A session's received TCP data as the live engine gets it, in time order.
fn session_chunks(session: &Path) -> Result<Vec<StreamChunk>> {
    let mut chunks = Vec::new();
    let dir = session.join("flows");
    for entry in fs::read_dir(&dir).with_context(|| format!("reading {}", dir.display()))? {
        let flow_dir = entry?.path();
        let name = flow_dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
        // `<id>-tcp-<local port>-to-<ip>_<port>`
        let Some((id, rest)) = name.split_once("-tcp-") else { continue };
        let Ok(flow) = id.parse::<u32>() else { continue };
        let remote = rest
            .split_once("-to-")
            .and_then(|(_, r)| r.rsplit_once('_'))
            .and_then(|(ip, port)| format!("{ip}:{port}").parse::<SocketAddr>().ok().or_else(|| format!("[{ip}]:{port}").parse().ok()))
            .unwrap_or_else(|| SocketAddr::from(([0, 0, 0, 0], 0)));
        let (Ok(index), Ok(data)) = (File::open(flow_dir.join("index.jsonl")), fs::read(flow_dir.join("in.bin"))) else {
            continue;
        };
        let mut opened = false;
        for line in BufReader::new(index).lines() {
            let rec: Value = serde_json::from_str(&line?)?;
            if rec["side"].as_str() != Some("in") {
                continue;
            }
            let ts_us = rec["t"].as_u64().unwrap_or(0);
            let kind = match rec["kind"].as_str() {
                Some("data") => {
                    let pos = rec["pos"].as_u64().unwrap_or(0) as usize;
                    let len = rec["len"].as_u64().unwrap_or(0) as usize;
                    match data.get(pos..pos + len) {
                        Some(bytes) => ChunkKind::Data(bytes.to_vec()),
                        None => continue,
                    }
                }
                Some("gap") => ChunkKind::Gap(rec["len"].as_u64().unwrap_or(0)),
                // Joined part-way: the pipeline says so with a gap of no bytes.
                Some("midstream") => ChunkKind::Gap(0),
                _ => continue,
            };
            if !opened {
                opened = true;
                chunks.push(StreamChunk { flow, remote, side: Side::In, ts_us, kind: ChunkKind::Open });
            }
            chunks.push(StreamChunk { flow, remote, side: Side::In, ts_us, kind });
        }
    }
    // Stable: each connection's chunks keep their order.
    chunks.sort_by_key(|c| c.ts_us);
    Ok(chunks)
}
