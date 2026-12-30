# Building and the tools

For developers: building Glass Cannon, the game data, and packet-lab. For installing the app, see the [README](../README.md).

## Game data

The `gamedata` folder holds skill, mob, NPC and class names, icons, skill details,
Theostone effects, dungeon mobs, pets and Arcana. It isn't under the MIT licence: see
[gamedata/README.md](../gamedata/README.md) for sources and how to update it.

`arcana.json` is what the arcana calculator plans with: which skills each kind of card can
carry for each class, the cards with their item levels and main stats, the sets, and each
grade's limits. No number of the game's
is written in the planner. `scripts/arcana-data.py` (Python 3; Pillow for the pictures)
makes it, and the 52 card pictures, from three files gathered by hand from NCSOFT's published
table and its character index, which aren't in the repository; the script's own text says
what each holds. It writes nothing to `arcana.json` when they disagree. `--check` looks at
the file that's there and needs neither them nor Pillow: its shape and limits, and that its
skills, icons and pictures exist. Whether the pools, texts and pictures are the right ones
only a build from the three can tell. (CI doesn't run it; a Rust test checks the shipped
file much the same way.)

```bash
python scripts/arcana-data.py --table <table.json> --skills <skills.json> --cards <cards.json> --pictures <folder>
python scripts/arcana-data.py --check
```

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

The launcher is one window, `ui/shell.html` (`shell.js`), with Home, Widgets
(`widgetspage.js`) and Themes (`themes.js`) in it; every other page is an HTML file of its
own in `ui`, in a frame made when it's first opened (`inshell.js` is the page's end of it).
Which page shows is kept in `src/shell.rs`.

A page in a window of its own is `ui/popout.html` (`popout.js`): a strip and the same frame,
which finds the same `window.GCShell` there as in the launcher. `src/popout.rs` makes and
closes those windows and keeps what's said to a page until it can hear it. Where a page was
goes along as its `sessionStorage` keys: a new key belongs in its page's list in `ui/carry.js`
(`carry.test.mjs` finds one that's missing). In the launcher and in these windows, listen by
the script's own `listen` (`shell.js`, `popout.js`), never by `tauri.event.listen`: it gives
the window's label as the `target`, and without that a page hears what's said to every other
window, another Inspect's character among it.

A step inside a page (someone clicked in Inspect's ranking) is taken back by the launcher's
back arrow and Esc before the page is left, and the arrow shows for it too. The page says so
through `inshell.js`: `GCInShell.step(undo)` as it goes somewhere, with what takes it back, or,
for a list and what's opened from it, `GCInShell.oneStep(undo)` at each drawing (null on the
list), as Market and Battles do. They're the document's: a page loaded anew has none. A page
that's opened on something from elsewhere drops them (`noSteps`), for back to go there.

A launcher look is a scene, a preset and what you've changed of it (`looks.js`; saved by
`src/launcherlook.rs`, which has the same first values: a new field goes into both, and through
`sanitized`). `skin.js` puts its colours on the page. A guild's preset has ornaments as well, in a
sheet of its own, `ui/themes/<house>-launcher.css`, with its pictures in `ui/art/<house>`. Tier 1's
is the only one; `HOUSES` in `looks.js` lists them. While its preset is on, `skin.js` puts
`data-house` on `<html>`, links the sheet the first time and puts it out of use in any other look
(by the link's `media`: one `disabled` while it's still loading would never come back), so
nobody else loads it or its pictures (but for the small emblem on the preset's own tile in Themes,
which is in `shellpages.css`). `inshell.js` does the same for a page in a frame, from the launcher
or the page's own window. `data-crest="off"` and `data-emblem="off"` say what the player left out
(`crest` and `emblem` in the look); they're on the window alone, as no page in a frame has either.
The sheet moves no word and changes no size, and takes the look's own `--acc`, `--acc2` and
`--ground`. `shellpages.test.mjs` holds every rule in it to `html[data-house="tier1"]`, lets nothing in
it be animated, and wants each picture in `ui/art/tier1` used by a sheet in `ui/themes` or by
`shellpages.css`.

The arrange menu and a widget's settings beside it (`hud.html`, `hud.js`) are in the launcher's
look too, but the overlay holds nothing of the launcher while you play: `dressUp` in `hud.js`
brings it as arranging starts, and `undress` takes it away about 2 s after it ends. That is
`arrange.css` (never linked by a page), `arrangelook.html` in a frame nobody sees (the scripts
that work out the scene's colours, no scene drawn), those colours on the page, and
`window.GCShell`, which the settings page in the panel finds as it would in the launcher. The
menu shows after 600 ms at the latest, dressed or not, so **Done** is always there. A changed
look is sent to the overlay only while it's arranged (`launcherlook.rs`). `arrange.css` has its
own copy of the parts of `pagekit.css` it needs (that sheet, or its class `kit`, on `hud.html`
would restyle the widgets that are drawn there): change both together.

The widgets themselves have a sheet of their own in the launcher's manner, in the overlay's own
theme: `ui/widgets.css`, last on every widget's page and on `hud.html`, and before
`rowstyles.css` in the meter, so that the row styles win over it. It says at its top what its
colours and sizes are made of, and which of the player's colours has which job. A picked colour
comes in the same variable as the theme's (`theme.js`, `applyParts`), so a rule takes `--fig`,
`--w`'s strengths, `--mark` or `--acc` and never asks whether it was picked. `data-own` says only
where the player's choice has to win over something the sheet has of its own: a text colour or
opacity (`text`), Numbers (`numbers`), a glass colour (`ground`, with `close` when it's as pale as
the words on it and `turned` when dark words are picked for it), a text edge (`edge`), Lines (`lines`,
for Quiet alone) and an HP or MP colour (`hp`, `mp`: for the figures that lie on such a bar). A card or
halo on the game itself is `--card` or `--halo`, never the glass colour as it is.

A state is drawn in `--ok`, `--warn` or `--bad`, and an HP or MP bar filled with `--hp` or `--mp`
(`theme.css`; `--hp` is each theme's `--bad` said a second time, so that a Danger colour of the
player's own doesn't repaint HP bars; `--star` and `--cube-red` are its `--warn` and `--bad` said again
in the same way, for stars, the guides while arranging and the hidden cubes, which are no states). No rule or script writes such a colour out, or the player's
wouldn't reach it. A picked state's colour is also in `--ok-own`, `--warn-own` and `--bad-own`, made
to read on something dark in every theme: for what lies on an icon or the game,
`var(--warn-own, <its own>)`. On pale glass a picked one is darkened till it has the contrast of the
light theme's own (`theme.js`, `stateOnPale`), not only to a lightness as an accent is. How strong the lines are is an attribute of the page, `data-lines`
(`faint` or `strong`, none for normal), which sets `--line-k` for lines and `--ground-k` for tracks
and grounds; how much of the colours is worn is `data-amount` (`quiet` or `bold`, none for themed),
through `--head`, `--named`, `--title` and `--thicker` in `widgets.css` and a few rules of the
widgets' own. A page in the launcher's look has none of these: `theme.js` leaves them out there
(`WIDGETS_ONLY`), and the settings page puts them on its preview alone.

A theme of the overlay's can have ornaments as well, in a sheet of its own,
`ui/themes/<theme>.css` (the launcher's, `<house>-launcher.css`, is another matter: see above).
Tier 1's is the only one. While that theme is worn, `theme.js` links the sheet last on each
widget's page and on `hud.html`, after `widgets.css` and `rowstyles.css`, and says which level the
player picked in `data-ornaments` on the root (`trim` or `regalia`; `ornaments` in the
appearance, `regalia` at first). With **None** or another theme both are taken away again, live, so
nobody else loads the sheet or its pictures; a page in the launcher's look never has either. Every
rule in the sheet hangs on `data-ornaments`, changes no widget's size, and takes the colours from
the variables a picked one comes in (`--mark`, `--fig`, `--w`, `--acc`), so the ornaments follow the
player's.

The meter drawn
in Settings → Appearance (`.st-hud` in `settings.css`) repeats the meter's sums; `widgetslook.test.mjs`
compares the two. Signs
are drawn (`sign("bell")`, `theme.js`), not letters. `panel.css` has the widgets' two kinds of
button with a word, `w-switch` (on or off) and `link` (does something). No label anywhere has
square brackets round it.

The font called **Launcher** is two on a widget's page: `var(--sans)` for words and `var(--code)`
for figures, cut-down copies of the launcher's fonts in `ui/fonts/widgets` under names of their
own ([THIRD_PARTY.md](../THIRD_PARTY.md) says what was cut). Every widget is a page of its own
and unpacks its own copy: with the full files the overlay took some 230 MB more in a browser, so
those, and the launcher's own sheets, are never on a widget's page (`arrangelook.test.mjs` holds
it). Any other font is one for both.

A widget's glass is its own or the overall one (`Appearance::glass_of`, and `glassOf` in
`theme.js`). `hud.js` tells the app the boxes of the frosted widgets alone, and each gets a plate
behind it; the three drawn in `hud.html` (boss warnings, boss timers, hidden cubes) never have
one. The row that sets it is over a widget's settings, in `hud.js` and in `widgetspage.js`.

The pages' JavaScript has tests of its own in `crates/glass-cannon/ui-tests`; the comment at
the top of each says what it holds its page to. Among them: the analysis page's crit maths
(`ui/crits.js`), its killing blow and its tab keys (`ui/analysis.js`), the checklist's Odyle refill note (`ui/checklist.js`), and the death
popup's cards: one death, deaths within 2 s on one card, a wipe counted (`ui/deathpopup.js`),
and the Market page's links, server-to-region rule and trade sums, and how it shows
A2-Tracker's prices: figures, ages, the stale mark, A2-Tracker's page addresses, the
history chart's scales and runs, the World Market board's estimate (both formulas, the
basis, exact and rounded once), its sort over every row, filters and pages, the drops' rows
as the feed gives them, and the Kina chests' exact arithmetic and rounding
(`ui/marketdata.js`, in `market.test.mjs`); and the page
itself with prices on (`ui/market.js`, in `marketpage.test.mjs`, on
`market.html`'s elements and a made-up app): nothing asked of A2-Tracker at load, hidden
or after the page was left, a busy history asked once more and once only, the list shown
and its controls one view, the chart keeping every wheel turn over it, World Market,
Drops and Kina asking once on opening (not again within 5 minutes, and nothing when the
board is sorted, filtered, searched or paged), the drops' rows (the reference named, the
availability's time, the alert's time, the period as given, a chest's figures apart), the
keys 1 to 6, and the page with prices off; and the arrange menu's groups
(`ui/hud.js`, in `arrange.test.mjs`): every widget in one, how many are on, all folded at
first and then as you left them, where a widget's settings panel opens beside it, and its
guides: there only during a drag, your own lines, and what's kept with the layout; also that
the launcher's look comes and goes with arranging, that the menu shows without it, makes way
for a panel and steps back during a drag, and that Reset layout asks first (every answer but
its red button keeps the layout); and that look itself (`ui/arrange.css` and
`ui/arrangelook.html`, in `arrangelook.test.mjs`): the parts it shares with `pagekit.css` the
same in both, nothing of it linked by a page, the overlay told of a new look only while
it's arranged, and no widget with anything of the launcher's but the cut-down fonts; and the
widgets' own sheet against the pages it dresses (`ui/widgets.css`, in `widgetslook.test.mjs`,
with `charwidgets.test.mjs` for those about you and your target and `meterlook.test.mjs` for
the meter round its rows); and a widget's own glass (`glass.test.mjs`): who takes it, where a
plate goes, and the row that sets it; and that no label of the app's own is in square brackets (every page, script
and sheet, and the texts `src` hands a page, in `brackets.test.mjs`); and the steps back
inside a page, through the launcher and a window of its own, with Inspect's, and when Inspect
opens on your own character (`inspectsteps.test.mjs`); and where
a dragged or resized widget goes and what it lines up with (`ui/lineups.js`, only sums, which
`hud.js` draws, in `lineups.test.mjs`): each kind of guide, which goes first, and a few
thousand made-up layouts; and the combat text (`ui/combattext.js`, in `combattext.test.mjs`, on a clock of its own): how
long a number waits in a busy fight (in a column about as long as in a cluster), how near
each other a column's numbers get, how fast it goes and how soon it's back at its own speed
(at once in a slow fight, a step at a time in a busy one), that every number's animation
keeps its column's clock however late the page draws it, that nothing's left once they're
done, that the sample numbers show every setting while arranging, and that the settings
panel has each; and the ledger's figures and looks, and an open row's columns
(`ui/rowstyles.js` and `ui/app.js`, in `ledger.test.mjs`), its table with the first three
columns written as it always was; and the status effects (`ui/statuseffects.js` and its
settings, in `statuseffects.test.mjs`): a row written only where it reads otherwise, a new one
coming in once, a crowd control on you heard once, and made-up ones alone while arranging; and
the party cooldowns (`ui/party-cooldowns.js` and its settings, in `partycooldowns.test.mjs`):
each layout by player and by class, the page made again only as who or what is in it changes,
nothing cut off without a word, and a picked skill nobody was seen using never called ready;
and the attack direction (`ui/attackdirection.js` and its settings, in
`attackdirection.test.mjs`): each direction's word, the newest hit at once, nothing left up
that's no longer true, no timer between hits, a word saved once it's typed, and a first
place clear of the other widgets'; and an action bar's sounds (`ui/actionbar.js`, in
`barsounds.test.mjs`, on a clock of its own): "about to end" once, and again after a renewal,
never for effects too short for it or endless, nothing made up for after the bar was hidden
or its sounds off, and which goes first; and the lists of sounds (`ui/theme.js`, in `sounds.test.mjs`): their groups
and order, the choice kept or gone, and a built-in sound fetched only once it's played;
and the arcana calculator's sums and words (`ui/arcanaplan.js`, in `arcana.test.mjs`):
steppers over the gaps, a typed number, what's asked of the planner, every mark, a card's
face (its enchants, item level and main stat, and what's left unsaid), a skill's own level
with the planned cards; and its page (`ui/arcana.js`, in `arcanapage.test.mjs`,
on `arcana.html`'s elements and a made-up app): nothing looked up while hidden or with
lookups off, cards of another class not planned from, one plan asked at a time and the
last change's shown, a stepper never off the reachable levels, the cards' three views with
up and down told apart, the skill levels only your
own character's, and what's saved when.
They run with Node (no packages, no test runner; each exits non-zero on a failure), from
any folder.
`cargo test` and CI don't run them, so run them after changing those pages:

```bash
for t in crates/glass-cannon/ui-tests/*.test.mjs; do node "$t" || break; done
```

## The arcana planner

`crates/arcana-plan` works out the arcana calculator's answers: arithmetic only, with no
files, network or names in it. `crates/glass-cannon/src/arcana.rs` is between it and the
Arcana page: it turns skill IDs into the planner's numbers and back, reads your cards and your
character's skill levels through `Inspect::arcana` (inspect's own requests, memory and
switch), counts the sets and keeps the plans in the settings.

The model: a planned card has four different skills of its kind's pool, each at level 1 to
4, their levels adding up to 4 plus its enchants (0 to 5). A target is met when a skill's
levels over all six cards add up to exactly it; 0 is no wish. A worn card is *kept* (as it
is, any grade), *stays* (a Unique one with four skills of its pool: any of them can be
changed and the levels dealt out again, but their sum can't go down), or the place is
*fresh* (any card). Of the layouts that meet the targets it takes the one with the fewest
skills changed on the cards that stay, then the fewest levels moved on them, then the fewest
enchants to do on any card, then the fillers first in the caller's order. A fresh place is
priced as an empty one, whatever is worn there: a new card's levels are all enchants to do.
For each skill it also gives every target that works with the others as they are, a set that
can have gaps. Skills without a target only fill places, so all that matters of a card is
how many wanted skills it has and their levels above 1: 30 states. `shape.rs` picks the
cards to hold aside (with none kept, the Chalice and the Scales) so that the rest fall into
parts that share no skill; `solve.rs` works out each part with them and puts the parts
together. Every placement is covered: nothing is sampled or cut short.

```bash
cargo test -p arcana-plan            # the planner
cargo test -p glass-cannon arcana    # the page's side, and the shipped arcana.json
# How long a click takes (prints only)
cargo test -p arcana-plan --release -- --ignored --nocapture
```

The planner's tests hold it to a walk over every layout of small made-up games, and to
`testdata/vectors.json`: 224 requests with answers made outside the crate, which it must
match card for card (ties included, so a change of tie rule means making them anew).

## The Market page's price sources

Whose prices the Market page shows is a setting of its own (`market_price_source`), apart
from the site its links open on (`market_source`), which never makes the app ask anyone.
`src/prices.rs` is the switch: one interface (`PriceSource`), one list (`SOURCES`), and the
page's price commands, which ask the one picked. A source says what it can give (`Can`: a
list, one item on every world, an item's history, a World Market board, a drops feed, the
Kina chests), and the page says "this source has no ..." for the rest. Only the player (or a
reset of every setting) changes the pick: no refusal, error or shared setup does, and an ID
this version doesn't know is read as "yours", which asks nobody. `prices::settle` is the one
place that turns sources on and off, for whatever changed the switch or the pick; "prices
are on" alone never means that a site may be asked (`prices::may_ask` does).

There are two: A2-Tracker (`src/a2tracker.rs`) and "Your prices", which has none of those
parts. What's yours is in `src/ownprices.rs`, with commands of its own: what you paid and
asked, worked out from `trades.json` each time, and what you typed in, in `own-prices.json`.
That file never holds anything a source gave: its entries have no field for a name or an
origin, and a test keeps the module from knowing any source's types.

### Adding a site

Not before its owner's yes is in writing. A site being open, or having let another project
in, is not a yes. Then:

1. **`THIRD_PARTY.md`**: a section with who said yes, when, to what, and every condition.
2. **`src/<site>.rs`**, one new file. Its `INFO`: ID (kept in people's settings, so it stays
   once released), name, host, the credit line under its prices, and what it `can`. Its
   address and how its answers are read into the shapes `prices.rs` re-exports: what it
   doesn't give is none, never 0 and never worked out, and each answer's `price_source` is its
   ID and `link` its matching page. Limits of its own, the ones agreed with its owner: the
   gap between requests, one at a time, how long an answer is kept, what a refusal and a 429
   do, and its own hold file (`<site>-hold.json` in `Start::dir`), so that a restart doesn't
   shorten a wait. It asks as `concat!("glass-cannon/", env!("CARGO_PKG_VERSION"))`, never as
   a browser. Then `impl PriceSource`: `turn(false)` forgets what was read and lets go of asks
   still waiting; the parts it lacks are left out (the interface answers for them); `setup`
   gives its own orders, days and delay if they aren't A2-Tracker's.
3. **`src/prices.rs`**: one line in `SOURCES`. That puts it in the page's "Prices from" and
   the settings' list, with its credit line. Leave the first one first: nobody is moved to a
   new source by an update.
4. **Its off switch** comes with that: a source that isn't picked is off, and "Market
   prices" off turns off whichever is picked. Nothing to build, but test it.
5. **The link back**: its origin has to be in `MARKET_SITES` (`ui/marketdata.js`), or the app
   won't open its pages.
6. **Privacy**: a line in the README's Privacy section (what it's asked, when, and what is
   sent), one in the guide, and the text of the settings' row.
7. **Tests**, all offline with a stand-in for the network: its limits; nothing asked while
   it isn't picked, prices are off or the page is hidden; nothing on disk but its hold; the
   file's name added to the list in `no_other_site_is_sent_a_browsers_user_agent`, and its ID
   to the one in `the_sources_are_each_made_once_with_an_id_of_their_own`; and the page with
   what it `can` and can't.
8. **Not part of it**: the market pins widget (an overlay needs the owner's own yes, and is
   A2-Tracker's now), and any mixing of two sources or falling back from one to another.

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

# How the party cooldowns count the skills whose effect says a party member used them
# (0x920e): with their cast seen or not, and whether any use is counted twice (numbers and
# skill IDs only)
target/release/packet-lab party-uses captures/<session> captures/<other>

# How each boss held up against each player (the analysis's Boss tab: parries, crits outside
# staggers, crowd control resisted), with the staggers' lengths
target/release/packet-lab holdup --everyone captures/<session>

# Each finished fight's analysis saved as the app saves it, then a fight's buff uptime
# (players by number, no names; --json for what the Analysis page gets)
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
opcodes in our recordings, 62 are decoded by the meter and 48 more understood. These include
other players' and mobs' movement, targets, skill acknowledgements, chain skills, loot and
the login lists. 108 are named by other projects but not checked yet, and 210 rare ones
(0.25 % of the traffic) are unknown. Learn something new? Fix its row in the notes and
rebuild; the window shows it from then on. It uses the colours of Glass Cannon's Night theme, and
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
  the player did on the Market page or the market pins widget. Tests use made-up answers in its shapes, never its
  data; and a fork isn't covered by the licence.
- The Market page's World Market tab is A2-Tracker's World Market board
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
  `staleAfterSeconds`, as the Search tab marks one) is flagged in `boardFigures` but still
  counts in the estimate, the sort and the filters, so the tab agrees with the site's own
  board row for row. Its `opensAt` came as a date alone, so it's shown as given. A row's
  columns are short (`columnKinaText`, `columnPctText`: "12.3M" from a million) and
  `aria-hidden`; its line two holds every figure exact and named, with a stale ask's
  reason in words, and is what a screen reader reads: those with a column are hidden but
  read (clipped, never `display: none`), and all of it shows on `:focus-visible`.
  The Drops tab is the market drops feed (`/api.a2market.ashx`, every world or
  `?server=`, `market_drops`), shown as sent; a row opens its item on its own world with
  the commands every item view uses. The Kina tab asks for the three chests by item ID
  (`a2tracker::KINA_CHESTS`); in December 2026 A2-Tracker's answer for them named no
  currency and gave no item pool, so the tab names no currency and shows a pool line only
  when one is given. A Kina chest ("kina-chests") is never taken for Kina, on any tab.
- The overlay's market pins widget (`marketpins.rs`, `ui/marketpins.js`, its settings
  `ui/marketpinssettings.js`) is the overlay widget A2-Tracker approved (without a link
  back) in its addendum of 2026-12-20. The Market page's price commands answer only
  while that page is the one shown and the launcher is up (`a2tracker::gate`, `market_up`); the widget has a
  gate of its own (`marketpins::may_ask`: prices on, the overlay up and showing, the
  widget on, and A2-Tracker the source picked), checked again when its ask's turn comes, and asks only on its ↻ through the
  same reader: one request a click, the list by item IDs (`Reader::by_ids`, the pins and,
  with the Kina row on, the three chests) or, with the World Market column on, the board
  (`Reader::board`) instead, never both; the chests ride in the board when it has them,
  else one more list (so two requests a click with both on: the boards seen so far don't
  carry them). The reader's 5-minute memory, kept by address, makes a click soon after a
  read of the same ask (world, pins, choices) ask nothing; a pin or a column changed is
  another address. Its figures are kept in `AppState::market_pins` (`marketpins::Memory`:
  the last refresh and the one before, in memory only); a read by the Market page of
  the same address can show on the next click, but only a refresh of the widget moves
  "before", and an answer older than the one shown (a kept answer for pins asked before)
  never moves it. `marketpins::prices_switched` (called by `prices::settle`) sets the reader
  on or off for every path that changes prices (the switch, the pick of a source, a setup
  taken in, a reset) and, off, forgets the widget's figures; a refresh still out then lands nothing (`Memory`'s epoch).
  The pins (`market_pins`) and price alerts (`market_alerts`) are settings kept out of a
  shared setup (`setup::SETTINGS_KEYS` names `market_pins_look` alone); the alerts are
  checked in the page, when a refresh with new figures lands, against a current ask on
  the world shown (the Market page's), on every pin (one past the rows shown is named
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
