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
rewritten when they hold much more than is kept. `overlay-perf.log` (and
`overlay-perf.old.log` before it) is what the overlay measures of itself, a line a minute
while it shows: numbers and the names of widgets and our own scripts (`ui/perf.js` says what
each is).

## Building

Needs Rust (stable, MSVC) and [Npcap](https://npcap.com); no Npcap SDK.

```bash
cargo build --release
```

The built-in alert sounds are `crates/glass-cannon/data/sounds/*.ogg`, built into the
program by the table in `sounds.rs` (kept out of `ui/`, which is built in as a whole: they'd
be in it twice). Whose they are, and each one's original file, is in
[THIRD_PARTY.md](../THIRD_PARTY.md). Each was made from its original with ffmpeg and a small
script, and another should be made the same way:

1. decoded to 48 kHz stereo;
2. levelled with one gain so that its loudest 400 ms is -20 LUFS (ITU-R BS.1770
   K-weighting, the sound padded with silence, as some are shorter than that),
   its peak never over -2 dBFS: no limiter or compressor;
3. trimmed: from 2 ms before the first sample over -45 dBFS (those 2 ms a fade in) to
   40 ms after the last 10 ms over -70 dBFS, 2.5 s at most, the last 80 ms a fade out;
4. encoded with `libvorbis -q:a 4`, no tags. Ogg Vorbis because it starts on its first
   sample (an mp3 or AAC file has the encoder's own silence before it) and WebView2 decodes
   it.

A sound's file name is its choice in people's settings (`builtin:<name>`), so it stays once
released.

`scripts/package.ps1` builds the release zip (Windows PowerShell 5.1 or PowerShell 7).
CI lints, tests and builds every push; pushing a `vX.Y.Z` tag (after bumping
`Cargo.toml` and writing `docs/releases/vX.Y.Z.md`) publishes a release.

Some of the pages' JavaScript has tests of its own in `crates/glass-cannon/ui-tests`: the
analysis window's crit maths (`ui/crits.js`), its killing blow and its tab keys
(`ui/analysis.js`), the checklist's Odyle refill note (`ui/checklist.js`), and the death
popup's cards: one death, deaths within 2 s on one card, a wipe counted (`ui/deathpopup.js`),
and the market window's links, server-to-region rule and trade sums, and how it shows
A2-Tracker's prices: figures, ages, the stale mark, A2-Tracker's page addresses, the
history chart's scales and runs, the World Market board's estimate (both formulas, the
basis, exact and rounded once), its sort over every row, filters and pages, the drops' rows
as the feed gives them, and the Kina chests' exact arithmetic and rounding
(`ui/marketdata.js`, in `market.test.mjs`); and the market
window's page itself with prices on (`ui/market.js`, in `marketpage.test.mjs`, on
`market.html`'s elements and a made-up app): nothing asked of A2-Tracker at load, hidden
or after the window closed, a busy history asked once more and once only, the list shown
and its controls one view, the chart keeping every wheel turn over it, [world market],
[drops] and [kina] asking once on opening (not again within 5 minutes, and nothing when the
board is sorted, filtered, searched or paged), the drops' rows (the reference named, the
availability's time, the alert's time, the period as given, a chest's figures apart), the
keys 1 to 6, and the base window with prices off; and the arrange menu's groups
(`ui/hud.js`, in `arrange.test.mjs`): every widget in one, how many are on, all folded at
first and then as you left them, where a widget's settings panel opens beside it, and its
guides: there only during a drag, your own lines, and what's kept with the layout; and where
a dragged or resized widget goes and what it lines up with (`ui/lineups.js`, only sums, which
`hud.js` draws, in `lineups.test.mjs`): each kind of guide, which goes first, and a few
thousand made-up layouts; and the combat text (`ui/combattext.js`, in `combattext.test.mjs`, on a clock of its own): how
long a number waits in a busy fight (in a column about as long as in a cluster), how near
each other a column's numbers get, how fast it goes and how soon it's back at its own speed
(at once in a slow fight, a step at a time in a busy one), that every number's animation
keeps its column's clock however late the page draws it, that nothing's left once they're
done, that the sample numbers show every setting while arranging, and that the settings
panel has each; and the lists of sounds (`ui/theme.js`, in `sounds.test.mjs`): their groups
and order, the choice kept or gone, and a built-in sound fetched only once it's played.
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

# Your own trades at the broker: listings with their fee and market, sales, Kina collected and
# its market (with the listings whose fee it fits there, and the price that works out to),
# purchases with their price (item names, no players'; --json for what the app gets). Give
# several recordings to read them as one run: a listing in one, collected in a later one
target/release/packet-lab trades captures/<session> captures/<later>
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
- The market window's [world market] tab is A2-Tracker's World Market board
  (`/api.servercompare.ashx?server=`, `market_board`): the whole board in one answer
  (about 600 KB and 800 items for a world in December 2026, under the reader's 4 MB
  limit), sorted, filtered and paged in the page. Its estimate's two formulas are
  `boardEstimate` in `ui/marketdata.js`, with the fees read from the answer's
  `worldMarket` block (rates exactly, in millionths: `a2tracker::Rate`), never written in
  the app. The item page's listing calculator is the other way on purpose: it asks nothing,
  so its rates (the game's own as seen on 20 and 21 December 2026) are written in
  `ui/marketdata.js` (`LISTING_FEE_PCT`, `MARKET_TAX_PCT`, used by `listingSums`); a change
  of rate in the game is made there. The board gives no rank in the pool, so "place" is your ask against the pool's
  lowest, median and highest. A stale ask (`isStale` against the answer's
  `staleAfterSeconds`, as [market] marks one) is flagged in `boardFigures` but still
  counts in the estimate, the sort and the filters, so the tab agrees with the site's own
  board row for row. Its `opensAt` came as a date alone, so it's shown as given. A row's
  columns are short (`columnKinaText`, `columnPctText`: "12.3M" from a million) and
  `aria-hidden`; its line two holds every figure exact and named, with a stale ask's
  reason in words, and is what a screen reader reads: those with a column are hidden but
  read (clipped, never `display: none`), and all of it shows on `:focus-visible`.
  The [drops] tab is the market drops feed (`/api.a2market.ashx`, every world or
  `?server=`, `market_drops`), shown as sent; a row opens its item on its own world with
  the commands every item view uses. The [kina] tab asks for the three chests by item ID
  (`a2tracker::KINA_CHESTS`); in December 2026 A2-Tracker's answer for them named no
  currency and gave no item pool, so the tab names no currency and shows a pool line only
  when one is given. A Kina chest ("kina-chests") is never taken for Kina, on any tab.
- The overlay's market pins widget (`marketpins.rs`, `ui/marketpins.js`, its settings
  `ui/marketpinssettings.js`) is the overlay widget A2-Tracker approved (without a link
  back) in its addendum of 2026-12-20. The market window's price commands answer only
  while that window is up and showing (`a2tracker::gate`, `market_up`); the widget has a
  gate of its own (`marketpins::may_ask`: prices on, the overlay up and showing, the
  widget on), checked again when its ask's turn comes, and asks only on its ↻ through the
  same reader: one request a click, the list by item IDs (`Reader::by_ids`, the pins and,
  with the Kina row on, the three chests) or, with the World Market column on, the board
  (`Reader::board`) instead, never both; the chests ride in the board when it has them,
  else one more list (so two requests a click with both on: the boards seen so far don't
  carry them). The reader's 5-minute memory, kept by address, makes a click soon after a
  read of the same ask (world, pins, choices) ask nothing; a pin or a column changed is
  another address. Its figures are kept in `AppState::market_pins` (`marketpins::Memory`:
  the last refresh and the one before, in memory only); a read by the market window of
  the same address can show on the next click, but only a refresh of the widget moves
  "before", and an answer older than the one shown (a kept answer for pins asked before)
  never moves it. `marketpins::prices_switched` sets the reader on or off for every path
  that changes prices (the switch, a setup taken in, a reset) and, off, forgets the
  widget's figures; a refresh still out then lands nothing (`Memory`'s epoch).
  The pins (`market_pins`) and price alerts (`market_alerts`) are settings kept out of a
  shared setup (`setup::SETTINGS_KEYS` names `market_pins_look` alone); the alerts are
  checked in the page, when a refresh with new figures lands, against a current ask on
  the world shown (the market window's), on every pin (one past the rows shown is named
  on the "+n more" line). The Kina row uses `kinaPricing` in `ui/marketdata.js`. Its
  page test is `ui-tests/marketpins.test.mjs`.
- The other online readers (the character index in `inspect.rs`; kisk.app's and
  aion2index.com's pages in `pages.rs`) keep their connections between requests, so a
  lookup soon after another pays no new handshake. A request that fails within a few
  milliseconds (under `connection::QUICK`, and under a quarter of the quickest answer
  those connections had) with a reset or an abort, because the site had reset a kept
  connection (the HTTP library's check of it fails, and the request is never sent), is
  made once more at once on new connections (`connection.rs`), in its own place under
  the reader's limits; never a slower failure, another kind of I/O error, a time-out or
  an HTTP error, and never more than once. These readers make nothing else again (apart
  from the HTTP library's own second send of a GET whose reused connection is reset under
  it, which it has always done). Going to new connections lets go of all the kept ones,
  the healthy too: requests under way at the time finish, but their connections aren't
  kept, so the next few lookups each pay a handshake.
