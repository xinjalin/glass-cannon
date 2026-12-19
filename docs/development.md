# Building and the tools

For developers: building Glass Cannon, the game data, and packet-lab. For installing the app, see the [README](../README.md).

## Game data

The `gamedata` folder holds skill, mob, NPC and class names, icons, skill details,
Theostone effects, dungeon mobs and pets. It isn't under the MIT licence: see
[gamedata/README.md](../gamedata/README.md) for sources and how to update it.

If skills show as numbers, check `meter.log` in `%APPDATA%\io.github.xinjalin.glass-cannon`.
That folder also holds your settings, history and the names you typed. Each file is
written whole or not at all (to `<name>.tmp`, then renamed). One that can't be read at
start is set aside as `<name>.bad` rather than written over, and the app starts that
file afresh. `history.jsonl` and the other `.jsonl` logs are added to a line at a time and
rewritten when they hold much more than is kept.

## Building

Needs Rust (stable, MSVC) and [Npcap](https://npcap.com); no Npcap SDK.

```bash
cargo build --release
```

`scripts/package.ps1` builds the release zip (Windows PowerShell 5.1 or PowerShell 7).
CI lints, tests and builds every push; pushing a `vX.Y.Z` tag (after bumping
`Cargo.toml` and writing `docs/releases/vX.Y.Z.md`) publishes a release.

Some of the pages' JavaScript has tests of its own in `crates/glass-cannon/ui-tests`: the
analysis window's crit maths (`ui/crits.js`), its killing blow and its tab keys
(`ui/analysis.js`), the checklist's Odyle refill note (`ui/checklist.js`), and the death
popup's cards: one death, deaths within 2 s on one card, a wipe counted (`ui/deathpopup.js`),
and the market window's links, server-to-region rule and trade sums, and how it shows
A2-Tracker's prices: figures, ages, the stale mark, A2-Tracker's page addresses, the
history chart's scales and runs (`ui/marketdata.js`, in `market.test.mjs`); and the market
window's page itself with prices on (`ui/market.js`, in `marketpage.test.mjs`, on
`market.html`'s elements and a made-up app): nothing asked of A2-Tracker at load, hidden
or after the window closed, a busy history asked once more and once only, the list shown
and its controls one view, and the base window with prices off.
They run with Node (no packages, no test runner; each exits non-zero on a failure), from
any folder.
`cargo test` and CI don't run them, so run them after changing those pages:

```bash
for t in crates/glass-cannon/ui-tests/*.test.mjs; do node "$t" || break; done
```

## packet-lab

The command-line tool behind the meter: it captures and inspects the game's traffic. Run
`target/release/packet-lab --help` for every command.

```bash
# Capture until Ctrl+C
target/release/packet-lab capture --process AION2

# The meter over a recording, or the meter live in the terminal
target/release/packet-lab meter captures/<session> --party
target/release/packet-lab live

# Every message of one type, or which messages contain a number or a text (UTF-8 or
# UTF-16LE: a name, a label) you saw in game
target/release/packet-lab messages captures/<session> 8d00
target/release/packet-lab find captures/<session> 2674
target/release/packet-lab find-text captures/<session> "Shugo Festival"

# Count the message types, or write every message of recordings as JSON lines
# (session, flow, time, opcode, payload in hex) for analysis in other tools
target/release/packet-lab opcodes captures/<session>
target/release/packet-lab export captures/<session> captures/<other> --out all.jsonl

# Hits that repeat (counts only: the meter drops none), and two game connections at once
target/release/packet-lab dups captures/<session>

# How each boss held up against each player (the [boss] tab: parries, crits outside
# staggers, crowd control resisted), with the staggers' lengths
target/release/packet-lab holdup --everyone captures/<session>

# Each finished fight's analysis saved as the app saves it, then a fight's buff uptime
# (players by number, no names; --json for what the analysis window gets)
target/release/packet-lab meter captures/<session> --party --fights fights
target/release/packet-lab uptime fights/3.json
# A fight's skill intervals: presses and gaps per button, and yours with cooling, ready and
# idle time (--from and --to, in seconds from the first hit, for part of it)
target/release/packet-lab intervals fights/3.json --to 60

# The Duty Mission boards: whether each reads to its end, when it was drawn, whose it is
target/release/packet-lab duty captures/<session> captures/<other>

# The world events (the Dimensional Invasion…): each one's states and times, whether every
# message reads to its end, and what the meter holds after each
target/release/packet-lab events captures/<session> captures/<other>

# Your own trades at the broker: listings with their fee, sales, Kina collected, purchases
# with their price (item names, no players'; --json for what the app gets)
target/release/packet-lab trades captures/<session>
# Give gamedata/items.json each item's icon name and put its icon into gamedata (48 px),
# from icons already downloaded at full size, else NCSOFT's asset server one at a time
# (see gamedata/README.md for this and the other game data commands)
target/release/packet-lab market-icons <items.json> --from <icons folder> --fetched <date>
```

### Packet Lab (GUI)

`target/release/packet-lab-gui` (`cargo build --release -p packet-lab-gui`) shows the
message stream as it comes in, live from the game or from a recording (a session or flow
folder, all at once or played at 1×, 4× or 16×). Only what the server sends can be read:
what your game sends is encrypted. The window has:

- **opcodes** by family, each marked by how well it's understood (decoded, understood,
  named elsewhere, unknown, or not in the notes at all), with counts and rates; click one
  (or a family) to show only it, ctrl-click to add more;
- **the stream** through that filter, following the newest (scroll up to stop), or frozen;
- **one message**: its bytes, and every reading of the value at the byte you click (u8 to
  u64, f32, varint, zigzag, a length-first string, a timestamp);
- **find** a number (as varint, u16, u32 or u64) or bytes in hex, across the stream and
  marked in the message.

What each opcode is comes from [docs/opcodes.md](opcodes.md), built in: of the 428
opcodes in our recordings, 53 are decoded by the meter and 49 more understood. These include
other players' and mobs' movement, targets, skill acknowledgements, chain skills, loot and
the login lists. 110 are named by other projects but not checked yet, and 216 rare ones
(0.25 % of the traffic) are unknown. Learn something new? Fix its row in the notes and
rebuild; the window shows it from then on. It uses Glass Cannon's launcher colours, and
`--hidden` starts it without a window, for scripted checks.

The app replays a recording with `glass-cannon.exe --replay <session> --speed 10` (the
overlay then covers the launcher's screen); `--hidden` starts it without the launcher, for
scripted checks.
What's known about the protocol is in [docs/protocol.md](protocol.md). Captures go to
`captures/` and can hold login tokens: don't share them.

## Ground rules

- The protocol is worked out from our own captures. Leads from open-source projects
  (NOIA2, RATmeter, Aion DPS Meter and the others in
  [docs/opcodes.md](opcodes.md#sources)) are re-checked and implemented
  independently; nothing from closed-source meters.
- Some game data is scraped without a licence and will be removed on request (see
  [gamedata/README.md](../gamedata/README.md)).
- The game's terms may forbid third-party meters. Use at your own risk.
- A2-Tracker's prices are read under its written licence to Glass Cannon (see
  [THIRD_PARTY.md](../THIRD_PARTY.md)), within the limits in `a2tracker.rs`: one request
  at a time, answers kept 5 minutes, its waits and refusals honoured, only on something
  the player did in the market window. Tests use made-up answers in its shapes, never its
  data; and a fork isn't covered by the licence.
