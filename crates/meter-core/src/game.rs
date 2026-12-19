//! Turns live reassembled TCP data into game messages.
//!
//! The game process also keeps a few TLS (HTTPS) connections open. Their encrypted
//! bytes could occasionally look like a message, so a connection's messages are held
//! back until it has framed cleanly for a while. TLS breaks framing within a few
//! records; the game connection never does once it's in step.
//!
//! Getting in step can take a few tries, though: a meter started while the game is
//! connected often sees its first packet begin in the middle of a message (anything the
//! server sends that's bigger than one packet), and a packet the capture drops does the
//! same. So a connection that loses framing before it's trusted isn't written off at once:
//! what it held is thrown away and it starts again, with a longer clean run to prove
//! itself ([`CONFIRM_AFTER_SLIP`]), up to [`MAX_SLIPS`] times. Random bytes break framing
//! about once in five messages, so they fail that every time; the game's stream passes it
//! from the first packet that begins on a message. (The pipeline says when a connection
//! was joined part-way, as a gap of no bytes, so the framer starts out wary: see
//! [`Framer::reset`].)

use std::collections::HashMap;

use crate::pipeline::{ChunkKind, StreamChunk};
use crate::protocol::{Framer, Message};
use crate::recorder::Side;
use crate::session::TimedMessage;

/// Messages that must frame cleanly before a connection is trusted.
pub const CONFIRM_AFTER: usize = 50;
/// The same, for a connection that has lost framing before: twice as many, so the extra
/// tries don't make it any likelier that random bytes pass.
pub const CONFIRM_AFTER_SLIP: usize = 100;
/// A connection that loses framing this many times without ever being trusted isn't the
/// game's. Finding the first packet that begins on a message can take a slip per packet,
/// and in a raid's traffic a few thousand packets can go by before one does (joining our
/// Force recording at 401 places, 7 took over 1,000). Each try's odds for random bytes
/// are about 1 in 10^10, so this many still leaves them 1 in 100,000.
pub const MAX_SLIPS: u32 = 100_000;
/// Web traffic; never the game.
const HTTPS_PORT: u16 = 443;
/// Two game connections delivering within this long of each other count as at once.
pub const OVERLAP_WINDOW_US: u64 = 2_000_000;
/// Turns (one connection delivering right after another, within [`OVERLAP_WINDOW_US`]) in a
/// row before two connections count as at once. A server change is one turn; the old
/// connection's last bytes, held by reassembly over a missed packet and let go after the
/// new one began, add two each. Two game clients both in play take this many in a second.
pub const OVERLAP_TURNS: u32 = 8;

#[derive(Default)]
struct FlowState {
    framer: Framer,
    confirmed: bool,
    rejected: bool,
    /// Times framing was lost before the flow was confirmed.
    slips: u32,
    /// Held until the flow is confirmed.
    pending: Vec<TimedMessage>,
}

#[derive(Default)]
pub struct GameStreams {
    flows: HashMap<u32, FlowState>,
    resyncs: u64,
    /// The connection that delivered messages last, and when.
    last_out: Option<(u32, u64)>,
    /// Turns in a row, and when the latest was.
    turns: u32,
    last_turn_us: u64,
    overlapping: u64,
}

impl GameStreams {
    /// Feeds one chunk; appends any game messages it completes to `out`.
    pub fn push(&mut self, chunk: StreamChunk, out: &mut Vec<TimedMessage>) {
        if chunk.side != Side::In || chunk.remote.port() == HTTPS_PORT {
            return;
        }
        match chunk.kind {
            ChunkKind::Open => {
                self.flows.insert(chunk.flow, FlowState::default());
            }
            ChunkKind::Close => {
                self.flows.remove(&chunk.flow);
            }
            ChunkKind::Gap(_) => {
                if let Some(f) = self.flows.get_mut(&chunk.flow) {
                    f.framer.reset();
                }
            }
            ChunkKind::Data(bytes) => {
                let f = self.flows.entry(chunk.flow).or_default();
                if f.rejected {
                    return;
                }
                let mut batch: Vec<Message> = Vec::new();
                let framed = f.framer.push(&bytes, &mut batch);
                let timed = batch.into_iter().map(|m| TimedMessage {
                    ts_us: chunk.ts_us,
                    opcode: m.opcode,
                    payload: m.payload,
                });
                let before = out.len();
                if f.confirmed {
                    if framed.is_err() {
                        self.resyncs += 1;
                    }
                    out.extend(timed);
                } else if framed.is_err() {
                    // Out of step: what it held may be nonsense. Start again, unless it
                    // has done this too often to be the game.
                    f.pending.clear();
                    f.slips += 1;
                    f.rejected = f.slips > MAX_SLIPS;
                    return;
                } else {
                    f.pending.extend(timed);
                    let needed = if f.slips == 0 { CONFIRM_AFTER } else { CONFIRM_AFTER_SLIP };
                    if f.pending.len() >= needed {
                        f.confirmed = true;
                        out.append(&mut f.pending);
                    }
                }
                let delivered = (out.len() - before) as u64;
                if delivered > 0 {
                    self.note_delivery(chunk.flow, chunk.ts_us, delivered);
                }
            }
        }
    }

    /// Whether any connection has been confirmed as the game.
    pub fn connected(&self) -> bool {
        self.flows.values().any(|f| f.confirmed)
    }

    /// Times framing was lost on a confirmed game connection.
    pub fn resyncs(&self) -> u64 {
        self.resyncs
    }

    /// Messages a game connection delivered while another one was delivering too: two
    /// game connections at once, whose hits would both reach the meter. No recording has
    /// had any (the game keeps one connection, and a new one only once the old is done),
    /// so they're counted to be seen, never dropped: two game clients on one PC would do
    /// this as well, and dropping either's messages would lose real hits.
    pub fn overlapping(&self) -> u64 {
        self.overlapping
    }

    /// Counts `n` messages from `flow` as overlapping once connections have taken
    /// [`OVERLAP_TURNS`] turns in a row, each within [`OVERLAP_WINDOW_US`] of the one
    /// before. A new connection taking over from an old one (the game moving to another
    /// server) is one turn, and a few late bytes of the old one a couple more, so neither
    /// counts; two connections both delivering keep taking turns and do.
    fn note_delivery(&mut self, flow: u32, ts_us: u64, n: u64) {
        if ts_us.saturating_sub(self.last_turn_us) > OVERLAP_WINDOW_US {
            self.turns = 0;
        }
        if let Some((last_flow, last_us)) = self.last_out {
            if last_flow != flow && ts_us.saturating_sub(last_us) <= OVERLAP_WINDOW_US {
                self.turns += 1;
                self.last_turn_us = ts_us;
            }
        }
        self.last_out = Some((flow, ts_us));
        if self.turns >= OVERLAP_TURNS {
            self.overlapping += n;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::tests::frame;
    use std::net::SocketAddr;

    fn chunk(flow: u32, port: u16, kind: ChunkKind) -> StreamChunk {
        let remote: SocketAddr = format!("1.2.3.4:{port}").parse().unwrap();
        StreamChunk {
            flow,
            remote,
            side: Side::In,
            ts_us: flow as u64,
            kind,
        }
    }

    #[test]
    fn game_messages_are_released_once_confirmed() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        g.push(chunk(1, 13328, ChunkKind::Open), &mut out);
        for i in 0..CONFIRM_AFTER - 1 {
            g.push(chunk(1, 13328, ChunkKind::Data(frame(0x3600, &[i as u8]))), &mut out);
        }
        assert!(out.is_empty());
        assert!(!g.connected());
        g.push(chunk(1, 13328, ChunkKind::Data(frame(0x364a, b"x"))), &mut out);
        assert_eq!(out.len(), CONFIRM_AFTER);
        assert_eq!(out[0].payload, vec![0]);
        assert!(g.connected());
        // After confirmation, messages flow straight through.
        g.push(chunk(1, 13328, ChunkKind::Data(frame(0x3804, b"hit"))), &mut out);
        assert_eq!(out.last().unwrap().opcode, 0x3804);
    }

    /// Bytes that look random, as encrypted ones do.
    fn noise(seed: &mut u32, n: usize) -> Vec<u8> {
        (0..n)
            .map(|_| {
                *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (*seed >> 16) as u8
            })
            .collect()
    }

    #[test]
    fn tls_like_stream_is_rejected() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        let mut seed = 7;
        // TLS records: content type, version, length, then encrypted bytes. 3 MB of them.
        let mut record = |g: &mut GameStreams, out: &mut Vec<TimedMessage>| {
            let mut tls = vec![0x17, 0x03, 0x03, 0x05, 0x64];
            tls.extend(noise(&mut seed, 1380));
            g.push(chunk(2, 8443, ChunkKind::Data(tls)), out);
        };
        for _ in 0..2000 {
            record(&mut g, &mut out);
        }
        assert!(out.is_empty(), "random bytes never frame cleanly for long enough");
        assert!(!g.connected());
        let slips = g.flows[&2].slips;
        assert!(slips > 100, "it keeps losing framing: {slips} times in 2,000 packets");
        // After enough of that (a few hundred megabytes) it's written off...
        g.flows.get_mut(&2).unwrap().slips = MAX_SLIPS;
        while !g.flows[&2].rejected {
            record(&mut g, &mut out);
        }
        // ...and nothing it sends counts, however well it frames.
        for _ in 0..CONFIRM_AFTER_SLIP + 1 {
            g.push(chunk(2, 8443, ChunkKind::Data(frame(0x3600, b"ok"))), &mut out);
        }
        assert!(out.is_empty());
    }

    #[test]
    fn a_connection_joined_in_the_middle_of_a_message_is_still_the_game() {
        // 2,000 messages of 20 to 120 random bytes (about 150 KB).
        let mut seed = 0x1234_5678;
        let messages: Vec<Vec<u8>> = (0..2000)
            .map(|_| {
                let n = 20 + noise(&mut seed, 1)[0] as usize % 100;
                frame(0x3804, &noise(&mut seed, n))
            })
            .collect();
        // The meter starts `cut` bytes into the first one, wherever that is.
        for cut in 1..messages[0].len() {
            let mut g = GameStreams::default();
            let mut out = Vec::new();
            g.push(chunk(1, 13328, ChunkKind::Open), &mut out);
            // Joined part-way: the pipeline says so.
            g.push(chunk(1, 13328, ChunkKind::Gap(0)), &mut out);
            g.push(chunk(1, 13328, ChunkKind::Data(messages[0][cut..].to_vec())), &mut out);
            for m in &messages[1..] {
                g.push(chunk(1, 13328, ChunkKind::Data(m.clone())), &mut out);
            }
            // A wrong start can wait on a "message" of up to 64 KB before it's found out
            // (and then on another): at worst about half of these go by first.
            assert!(g.connected(), "cut at {cut}");
            assert!(out.len() >= 500, "cut at {cut}: {} of 1999 messages", out.len());
        }
    }

    #[test]
    fn a_gap_before_a_connection_is_trusted_does_not_write_it_off() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        g.push(chunk(1, 13328, ChunkKind::Open), &mut out);
        for i in 0..10u8 {
            g.push(chunk(1, 13328, ChunkKind::Data(frame(0x3600, &[i]))), &mut out);
        }
        // The capture drops a packet; the next one begins in the middle of a message.
        g.push(chunk(1, 13328, ChunkKind::Gap(700)), &mut out);
        g.push(chunk(1, 13328, ChunkKind::Data(vec![0x00, 0x01, 0x02])), &mut out);
        for i in 0..CONFIRM_AFTER_SLIP as u32 {
            g.push(chunk(1, 13328, ChunkKind::Data(frame(0x3600, &i.to_le_bytes()))), &mut out);
        }
        assert!(g.connected());
        assert_eq!(out.len(), CONFIRM_AFTER_SLIP, "what it held before the slip is gone");
    }

    #[test]
    fn https_port_is_ignored() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        for _ in 0..CONFIRM_AFTER {
            g.push(chunk(3, 443, ChunkKind::Data(frame(0x3600, b"ok"))), &mut out);
        }
        assert!(out.is_empty());
    }

    /// One message from `flow` at `ts_us`.
    fn one_at(g: &mut GameStreams, out: &mut Vec<TimedMessage>, flow: u32, ts_us: u64, opcode: u16) {
        let mut c = chunk(flow, 13328, ChunkKind::Data(frame(opcode, b"hit")));
        c.ts_us = ts_us;
        g.push(c, out);
    }

    /// A game connection opened and confirmed at `ts_us`.
    fn confirmed(g: &mut GameStreams, out: &mut Vec<TimedMessage>, flow: u32, ts_us: u64) {
        g.push(chunk(flow, 13328, ChunkKind::Open), out);
        for _ in 0..CONFIRM_AFTER {
            one_at(g, out, flow, ts_us, 0x3600);
        }
    }

    #[test]
    fn two_game_connections_at_once_are_counted_and_both_pass() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        confirmed(&mut g, &mut out, 1, 1_000_000);
        confirmed(&mut g, &mut out, 2, 1_100_000);
        // The second connection's confirmation is one turn: not yet two at once.
        assert_eq!(g.overlapping(), 0);
        // Then they take turns, 100 ms apart: each message is another turn, and from the
        // one that makes OVERLAP_TURNS on, every message is counted...
        for i in 0..20u64 {
            one_at(&mut g, &mut out, 1 + (i % 2) as u32, 1_200_000 + i * 100_000, 0x3804);
        }
        assert_eq!(g.overlapping(), 20 - (OVERLAP_TURNS as u64 - 2));
        // ...and none is held back or dropped.
        assert_eq!(out.len(), 2 * CONFIRM_AFTER + 20);
        assert_eq!(out.iter().filter(|m| m.opcode == 0x3804).count(), 20);
        // Once one goes quiet for longer than the window, it's over.
        let counted = g.overlapping();
        for i in 0..5u64 {
            one_at(&mut g, &mut out, 1, 6_000_000 + i * 100_000, 0x3804);
        }
        assert_eq!(g.overlapping(), counted);
    }

    #[test]
    fn a_new_game_connection_taking_over_is_not_two_at_once() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        // The game moves to another server: the old connection goes quiet (it isn't
        // closed at once) and the new one takes over within the same second.
        confirmed(&mut g, &mut out, 1, 1_000_000);
        one_at(&mut g, &mut out, 1, 5_000_000, 0x3804);
        confirmed(&mut g, &mut out, 2, 5_200_000);
        for i in 0..20u64 {
            one_at(&mut g, &mut out, 2, 5_300_000 + i * 50_000, 0x3804);
        }
        assert_eq!(g.overlapping(), 0);
        // Turns further apart than the window aren't at once either.
        one_at(&mut g, &mut out, 1, 9_000_000, 0x3804);
        one_at(&mut g, &mut out, 2, 9_000_000 + OVERLAP_WINDOW_US + 1, 0x3804);
        assert_eq!(g.overlapping(), 0);
        // A closed connection is done with.
        g.push(chunk(1, 13328, ChunkKind::Close), &mut out);
        one_at(&mut g, &mut out, 2, 12_000_000, 0x3804);
        assert_eq!(g.overlapping(), 0);
    }

    #[test]
    fn the_old_connections_last_bytes_let_go_late_are_not_two_at_once() {
        let mut g = GameStreams::default();
        let mut out = Vec::new();
        // The game moves to another server, and the capture missed a packet near the old
        // connection's end: reassembly holds what came after the hole for up to 2 s and
        // lets it go (on its tick) once the new connection is already delivering. Twice,
        // for two holes.
        confirmed(&mut g, &mut out, 1, 1_000_000);
        one_at(&mut g, &mut out, 1, 5_000_000, 0x3804);
        confirmed(&mut g, &mut out, 2, 5_300_000);
        for i in 0..10u64 {
            one_at(&mut g, &mut out, 2, 5_400_000 + i * 100_000, 0x3804);
        }
        one_at(&mut g, &mut out, 1, 6_900_000, 0x3804);
        for i in 0..5u64 {
            one_at(&mut g, &mut out, 2, 7_000_000 + i * 100_000, 0x3804);
        }
        one_at(&mut g, &mut out, 1, 7_500_000, 0x3804);
        for i in 0..20u64 {
            one_at(&mut g, &mut out, 2, 7_600_000 + i * 100_000, 0x3804);
        }
        assert_eq!(g.overlapping(), 0);
        assert_eq!(out.iter().filter(|m| m.opcode == 0x3804).count(), 38);
    }
}
