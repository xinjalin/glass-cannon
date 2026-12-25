//! On-disk layout of a capture session:
//!
//! ```text
//! <session>/
//!   session.json          what was captured, when, from which process and adapters
//!   raw.pcap              every matched IP packet (open in Wireshark)
//!   events.jsonl          flow opened/closed with per-direction stats
//!   flows/<id>-<proto>-<localport>-to-<remote>_<port>/
//!     out.bin / in.bin    reassembled bytes we sent / received
//!     index.jsonl         one line per chunk: time, side, kind, stream offset, file pos, length
//! ```

use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use anyhow::{Context, Result};
use serde_json::{json, Value};

use crate::pcapfile::{PcapWriter, LINKTYPE_RAW};

/// A connection's files are let go once nothing has gone into them for this long, or this
/// long when it has ended (its last packets can still come). What comes later opens them
/// again. The game opens a hundred short connections an hour and more: kept open for the
/// whole recording, three files each, they were 3,500 handles after a night.
const IDLE_US: u64 = 30_000_000;
const ENDED_US: u64 = 2_000_000;
/// Opening a file again can fail for a moment (another program is just reading it: a virus
/// scanner, a backup). Tried this many times, this far apart, before it counts: a failed
/// write stops the capture.
const REOPEN_TRIES: u32 = 5;
const REOPEN_WAIT: Duration = Duration::from_millis(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Side {
    /// Sent by the game client.
    Out,
    /// Received from the server.
    In,
}

impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Out => "out",
            Side::In => "in",
        }
    }
}

pub struct Recorder {
    dir: PathBuf,
    pcap: PcapWriter<BufWriter<File>>,
    events: BufWriter<File>,
}

impl Recorder {
    pub fn create(dir: &Path, meta: &Value) -> Result<Self> {
        fs::create_dir_all(dir.join("flows"))
            .with_context(|| format!("creating {}", dir.display()))?;
        fs::write(dir.join("session.json"), serde_json::to_vec_pretty(meta)?)?;
        let pcap = PcapWriter::new(
            BufWriter::new(File::create(dir.join("raw.pcap"))?),
            LINKTYPE_RAW,
        )?;
        let events = BufWriter::new(File::create(dir.join("events.jsonl"))?);
        Ok(Self {
            dir: dir.to_path_buf(),
            pcap,
            events,
        })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn packet(&mut self, ts_us: u64, ip: &[u8]) -> Result<()> {
        self.pcap.write(ts_us, ip)?;
        Ok(())
    }

    pub fn event(&mut self, v: &Value) -> Result<()> {
        write_line(&mut self.events, v)
    }

    pub fn open_flow(&mut self, id: u32, proto: &str, local: SocketAddr, remote: SocketAddr) -> Result<FlowFiles> {
        let name = format!(
            "{id:03}-{proto}-{}-to-{}_{}",
            local.port(),
            path_safe(remote.ip()),
            remote.port()
        );
        FlowFiles::create(self.dir.join("flows").join(name))
    }

    pub fn flush(&mut self) -> Result<()> {
        self.pcap.flush()?;
        self.events.flush()?;
        Ok(())
    }
}

/// One connection's files: open while it talks, let go when it's quiet or over.
pub struct FlowFiles {
    dir: PathBuf,
    open: Option<OpenFiles>,
    out_pos: u64,
    in_pos: u64,
    /// When something last went into them, and whether the connection has said it's over
    /// (a FIN or a reset).
    last_us: u64,
    ended: bool,
}

struct OpenFiles {
    out: BufWriter<File>,
    inn: BufWriter<File>,
    index: BufWriter<File>,
}

impl OpenFiles {
    fn with(dir: &Path, options: &OpenOptions) -> std::io::Result<Self> {
        let open = |name: &str| options.open(dir.join(name)).map(BufWriter::new);
        Ok(Self { out: open("out.bin")?, inn: open("in.bin")?, index: open("index.jsonl")? })
    }

    /// Opens them again, to go on where they end.
    fn again(dir: &Path) -> Result<Self> {
        let mut tries = 1;
        loop {
            // (The folder too: closed files can be deleted, and the recording goes on.)
            let opened = fs::create_dir_all(dir).and_then(|()| Self::with(dir, OpenOptions::new().create(true).append(true)));
            match opened {
                Err(_) if tries < REOPEN_TRIES => {
                    tries += 1;
                    thread::sleep(REOPEN_WAIT);
                }
                other => return other.with_context(|| format!("opening the files in {} again", dir.display())),
            }
        }
    }

    /// How much is in `out.bin` and `in.bin`.
    fn lengths(&self) -> std::io::Result<(u64, u64)> {
        Ok((self.out.get_ref().metadata()?.len(), self.inn.get_ref().metadata()?.len()))
    }

    fn flush(&mut self) -> Result<()> {
        self.out.flush()?;
        self.inn.flush()?;
        self.index.flush()?;
        Ok(())
    }
}

impl FlowFiles {
    fn create(dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&dir).with_context(|| format!("creating {}", dir.display()))?;
        let open = OpenFiles::with(&dir, OpenOptions::new().write(true).create(true).truncate(true))?;
        Ok(Self { dir, open: Some(open), out_pos: 0, in_pos: 0, last_us: 0, ended: false })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The files, to write something that came at `ts_us`: opened again if they were let go.
    fn files(&mut self, ts_us: u64) -> Result<&mut OpenFiles> {
        self.last_us = self.last_us.max(ts_us);
        let open = match self.open.take() {
            Some(open) => open,
            None => {
                let open = OpenFiles::again(&self.dir)?;
                // (From where they really end: deleted meanwhile, they begin again, and an
                // index going by the old place would point past their end.)
                (self.out_pos, self.in_pos) = open.lengths()?;
                open
            }
        };
        Ok(self.open.insert(open))
    }

    /// Appends bytes to the side's file. `stream_off` is the TCP stream offset (None for UDP).
    pub fn data(&mut self, ts_us: u64, side: Side, kind: &str, stream_off: Option<u64>, bytes: &[u8]) -> Result<()> {
        // (Opened first if need be: that can move the place.)
        self.files(ts_us)?;
        let pos = match side {
            Side::Out => self.out_pos,
            Side::In => self.in_pos,
        };
        let mut rec = json!({
            "t": ts_us,
            "side": side.as_str(),
            "kind": kind,
            "pos": pos,
            "len": bytes.len(),
        });
        if let Some(off) = stream_off {
            rec["off"] = json!(off);
        }
        let files = self.files(ts_us)?;
        match side {
            Side::Out => files.out.write_all(bytes)?,
            Side::In => files.inn.write_all(bytes)?,
        }
        write_line(&mut files.index, &rec)?;
        match side {
            Side::Out => self.out_pos += bytes.len() as u64,
            Side::In => self.in_pos += bytes.len() as u64,
        }
        Ok(())
    }

    /// Records a non-data event (syn, fin, rst, gap) with extra fields.
    pub fn mark(&mut self, ts_us: u64, side: Side, kind: &str, extra: Value) -> Result<()> {
        let mut rec = json!({ "t": ts_us, "side": side.as_str(), "kind": kind });
        if let (Some(obj), Value::Object(extra)) = (rec.as_object_mut(), extra) {
            obj.extend(extra);
        }
        self.ended |= matches!(kind, "fin" | "rst");
        write_line(&mut self.files(ts_us)?.index, &rec)
    }

    /// Writes out what's waiting, and lets the files go when the connection has been quiet
    /// (or over) long enough.
    pub fn settle(&mut self, now_us: u64) -> Result<()> {
        self.flush()?;
        let quiet = now_us.saturating_sub(self.last_us);
        if quiet >= if self.ended { ENDED_US } else { IDLE_US } {
            self.open = None;
        }
        Ok(())
    }

    pub fn flush(&mut self) -> Result<()> {
        self.open.as_mut().map_or(Ok(()), OpenFiles::flush)
    }
}

fn write_line(w: &mut impl Write, v: &Value) -> Result<()> {
    serde_json::to_writer(&mut *w, v)?;
    w.write_all(b"\n")?;
    Ok(())
}

fn path_safe(ip: IpAddr) -> String {
    ip.to_string().replace(':', "-")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::read_messages;
    use crate::testutil::temp_dir;

    #[test]
    fn files_deleted_while_let_go_begin_again() {
        let dir = temp_dir("recorder-deleted");
        let mut rec = Recorder::create(&dir, &json!({})).unwrap();
        let mut f = rec.open_flow(1, "tcp", "10.0.0.2:50000".parse().unwrap(), "10.0.0.1:443".parse().unwrap()).unwrap();
        let places = |f: &FlowFiles| -> Vec<(String, u64)> {
            let index = fs::read_to_string(f.dir().join("index.jsonl")).unwrap();
            index.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()).map(|r| (r["side"].as_str().unwrap().to_owned(), r["pos"].as_u64().unwrap())).collect()
        };
        f.data(0, Side::In, "data", Some(0), b"before").unwrap();
        f.data(0, Side::Out, "data", Some(0), b"ask").unwrap();
        // Let go, and still there: it goes on where they end.
        f.settle(IDLE_US).unwrap();
        assert!(f.open.is_none());
        f.data(IDLE_US, Side::In, "data", Some(6), b"more").unwrap();
        f.settle(2 * IDLE_US).unwrap();
        assert_eq!(places(&f), [("in".to_owned(), 0), ("out".to_owned(), 0), ("in".to_owned(), 6)]);
        // Let go, and deleted: from the beginning, and what's there can be read.
        assert!(f.open.is_none());
        fs::remove_dir_all(f.dir()).unwrap();
        f.data(2 * IDLE_US, Side::In, "data", Some(10), b"after").unwrap();
        f.data(2 * IDLE_US, Side::In, "data", Some(15), b" that").unwrap();
        f.flush().unwrap();
        assert_eq!(places(&f), [("in".to_owned(), 0), ("in".to_owned(), 5)]);
        assert_eq!(fs::read(f.dir().join("in.bin")).unwrap(), b"after that");
        assert!(read_messages(f.dir(), Side::In).is_ok());
        drop(f);
        fs::remove_dir_all(dir).ok();
    }
}
