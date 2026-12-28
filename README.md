# Glass Cannon

A DPS meter and overlay for **Aion 2** on Windows.

Glass Cannon reads the game's network traffic passively through [Npcap](https://npcap.com).
It never reads or writes the game's memory and needs no admin rights. It goes online for
five things only, and only when you ask: looking a character up in the official character
index (**Inspect**, and your own cards for the **Arcana calculator**), listing a server's
legions from kisk.app's census (**Legions**), reading a siege or another big fight from
kisk.app's battle reports (**Battles**), listing a server's characters by combat power
from aion2index.com's rankings (Inspect's **[find]**), and showing a world's market prices
from A2-Tracker's public data (**Market**). Settings can turn each off. (A character is
looked up as your pointer rests on their eye, a moment ahead of the click; that has a
switch of its own.) The market window's links open market sites in your own browser, when
you click one.

![The overlay in a boss fight: world timers, the target frame, the cast bar charging Hellfire in thin holy light, two action bars (buffs, and cooldowns with a gap), party cooldowns, the meter, party frames with their buffs and debuffs, and timer pins](docs/screenshots/overlay.png)

## Features

- **Meter**: damage, healing and damage taken for you, your party or everyone nearby, with
  each player's skills and combat power, in thirteen row styles: blocks and bars, floating
  cards that slide past each other as places change, a race timing tower, a podium, rival
  (everyone measured against you), tiles, a ladder of lights, stigma stones, a pulse chart
  of each player's last minute, a stats ledger, a terminal readout and a calm hairline.
- **Overlay**: the meter, target frame, a stagger bar, a word for where your last hit landed
  from (behind, front or side), boss warnings and timers, player bars, party frames, action
  bars of your cooldowns, buffs and debuffs, world timers and timer pins as widgets over the
  game, each set up beside it. Arrange them freely; they step aside for the world map and
  full-screen menus.
- **Vitals arcs and cast bar**: your HP, MP, stamina and flight power as arcs around your
  character, and a cast bar for the charged skills you hold, with animated effects
  (flames, frost, lightning, holy light and more) that you can tune.
- **Scrolling combat text**: each hit you deal, each hit you take, the healing you get
  and the healing you give, as numbers scrolling past in areas you place yourself: along
  an arc, in a straight line or as a list, crits bigger, quick hits of one skill merged.
- **Boss warnings**: dangerous casts, dungeon and raid mechanics with what to do, and when
  the boss turns to you; hidden cubes as they come into view (only while you have a key,
  if you like).
- **Analysis**: every fight in detail: skills, rotation, buffs, healing, deaths and the
  boss's casts.
- **History**: fights grouped into dungeon and raid runs, with stage times, personal
  bests, and each character's attempts at every boss.
- **Map and pets**: where each pet's mobs spawn and where to gather, and a tracker for the
  pets you're working on.
- **Black market**: what the Black Cloud Merchant offers each character this hour, with the
  pets, skins and wings you don't have yet marked, and Theostones' effects.
- **Market**: [A2-Tracker](https://a2-tracker.com)'s prices for your world or one you
  pick (its public view, 5 minutes behind: the lowest asks, not sales), searched, sorted,
  filtered and paged as on its site, current asks or the whole catalogue; an item's ask
  on every world and its price history over a day, a week or a month, charted. Any item
  opens on a market site of your choice (A2-Tracker, aion2.exchange, QuestLog, DaevaOS,
  aion2.market) in your browser, or its ID is copied. Star an item (☆) to keep it in
  **favourites**: its own tab, with all their asks on one list (up to 100 items, kept on
  your PC). **World market**: A2-Tracker's World Market board for your world, every item
  with your ask beside the World Market's own and its pool's (median, lowest, your place
  in it, the region's and all worlds' medians), and an estimate of the profit either way
  (out to the World Market, or in from it) with the fees A2-Tracker gives; sorted,
  filtered, searched and paged in the window from one request. **Drops**: A2-Tracker's
  market drops, asks that dropped on every world or on yours, the newest first, each with
  the reference it dropped from and how available it was. **Kina**: the three Kina chests
  on your world compared by what a million Kina costs in each, the cheapest marked. Pin
  items (📌) to the overlay's **market pins** widget: their asks as of your last click on
  its ↻ (one request a click, two with its World Market column and Kina row both on when
  the board doesn't carry the chests; nothing asked while the answer for the same pins and
  figures is under 5 minutes old), how they moved since the click before, optionally the
  World Market's own ask, the pool's median and cheapest and the Kina chests' best deal,
  and your price alerts (a row flashes when a refresh meets one).
  And
  **my trades**: your own
  listings (on your server's market or the World Market) and their fees, sales, the Kina you collected and what you bought and paid,
  per character, as the game sent them, with totals and per-item sums. (Other players'
  prices never reach the meter: the prices shown are A2-Tracker's.)
- **Collection**: every skin, outfit, wing and Pantheon decoration (artworks, statues,
  colossi), which your characters have and which they're missing, slot by slot.
- **Legions**: a server's legions and who's in each, from
  [kisk.app](https://kisk.app/census)'s census, opening on your own server, with the
  inspect eye beside every member.
- **Battles**: a server's sieges and other big fights as [kisk.app](https://kisk.app)
  reports them, each laid out round a map of its ground: a heat map of where the deaths
  fell (zoom in, click a square for its kills), a clock that plays the fight back on
  the map, the players whose addons reported it, legions pinned to the map in colours
  of their own, and the legions, the players, who beat whom and every kill beside it.
  Whatever you pick narrows the rest; the inspect eye is beside every player, and every
  legion opens in the legions window.
- **Inspect**: anyone's gear (each piece with its lines, stones and skills), stats, titles,
  Daevanion, Arcana, pet, wings and skills, looked up in the official character index: by
  name, or with the eye beside each member of your party or a party-finder group. Each
  piece is graded (BiS to D) by how its lines compare with what Korea's top players of
  the class carry: on their PvE gear, their PvP gear, or all of it. An **upgrades** tab
  lists the pieces with the most to gain and what to do to each: lines to reroll and
  what to hope for, room for another line, binding, empty stone slots.
  A **daevanion** tab shows their boards node by node, and what they give together.
  Grades can be kisk.app's way (against the best piece of the slot) or aion2index.com's
  (against the best lines the piece can hold).
- **Arcana calculator**: set the Arcana levels you want for your class's skills and see
  which can be had together, the six Unique cards that give exactly those, what to
  change on the ones you wear, and what your skill levels become.
- **Boss casts**: every boss by content, with the casts the meter has seen it make: rename
  them, and choose which show in the boss warnings and timers.
- **Weekly checklist**: each character's Odyle energy and its weekly sources.

## Screenshots

| Launcher | Settings |
| --- | --- |
| ![The launcher: status, the overlay, the fight going on and the history, over its buttons for the other windows](docs/screenshots/launcher.png) | ![Settings: the theme and its parts, text, glass and class colours](docs/screenshots/settings.png) |

| Fight history | Pet tracker |
| --- | --- |
| ![A dungeon run grouped into one, with its stage times, each fight and the personal bests](docs/screenshots/history.png) | ![The pets you track, with their level and souls](docs/screenshots/pets.png) |

![Inspect: a character from the official index, each piece with its lines, the share of top players carrying each, and its grade; stats and titles beside](docs/screenshots/inspect.png)

| Upgrades | Legions |
| --- | --- |
| ![The inspect window's upgrades tab: the pieces with the most to gain, which lines to reroll, what to hope for and what each would add](docs/screenshots/upgrades.png) | ![The legions window: Triniel's legions by combat power, one opened to its members, each with the inspect eye](docs/screenshots/legions.png) |

![The battles window: a siege's score, the map of Lower Reshanta with a heat map of where the deaths fell and one square's deaths under the pointer, the clock over kills a minute, and the legions with their kills, deaths and damage](docs/screenshots/battles.png)

![The map: Altgard with its zones, and where each pet's mobs spawn](docs/screenshots/petmap.png)

![Fight analysis: each player's DPS over the fight and their numbers](docs/screenshots/analysis-overview.png)

| Collection | Black market |
| --- | --- |
| ![The collection: your greatswords, with the looks each skin shares](docs/screenshots/collection.png) | ![The black market: this hour's offers, with the skins and wings you're missing marked](docs/screenshots/blackmarket.png) |

![Boss casts: the raids' bosses, with Eternal Ludra's casts unfolded, each with its warning, timer and sound](docs/screenshots/bosscasts.png)

![Action bars: a buffs bar and a cooldowns bar, and bar 1's settings beside it on the overlay (what it tracks, its skills laid out with a gap, your class's active and stigma skills)](docs/screenshots/actionbars.png)

![Vitals arcs in the thin look, one with vines and leaves (nature) and one with motes pulled into it (void), HP and stamina on the left, MP and flight power on the right, each with the cast bar under it charging Hellfire in holy light, and the vitals arcs' effect settings beside them on the overlay](docs/screenshots/vitals.png)

<sub>Fights from a real dungeon run and a real raid night over a painted backdrop, the
widgets on frosted glass. Other players' names in the fights are made up; the legions
window shows a server's census as kisk.app lists it; the battle is made up, legions and
players too.</sub>

## Install

Requires Windows 10 or 11 with WebView2 (built into Windows 11).

1. Install [Npcap](https://npcap.com). Leave **"Restrict Npcap driver's access to
   Administrators only"** unticked, so the meter can run without admin rights, and keep
   **"Support loopback traffic"** ticked (the default), which ExitLag and other ping
   reducers need.
2. Download the zip from [Releases](../../releases) and extract it anywhere.
3. Run `glass-cannon.exe`. The program isn't code-signed, so SmartScreen may ask:
   **More info → Run anyway**.

To update, extract a new release over the old one (or anywhere else). Your settings, layout
and history aren't in the program's folder: they're in `%APPDATA%\io.github.xinjalin.glass-cannon`
(paste that into Explorer's address bar), so every version finds them. To start afresh,
delete that folder while the meter's closed.

**Ping reducers and VPNs** (ExitLag and the like) work: the meter follows the game's
connection to wherever it goes, a relay on your PC included. If the launcher says Npcap
can't see your PC's own traffic, reinstall Npcap with "Support loopback traffic" ticked.

## Usage

Start Glass Cannon before or after the game. It begins capturing at once and waits for
the game if it isn't running.

| Action | How |
| --- | --- |
| Show the overlay | **▶** on the launcher |
| Open the settings | **≡** on the launcher |
| Arrange the widgets | The launcher's grid button, or **Ctrl+Shift+F10** in game |
| Hide or show the widgets | **Alt+E** in game |
| See a player's skills | Click their row on the meter |
| Open a fight's analysis | Right-click a player, or the chart icon |

Both hotkeys can be changed in the settings. The full guide is in
[docs/guide.md](docs/guide.md).

## Privacy

- **Network**: Npcap captures on the network adapter the game uses (and your PC's own
  loopback traffic, when the game goes through a ping reducer's relay). Packets that aren't
  the game's are dropped as they arrive; nothing is saved unless you turn on recording.
- **Screen**: to step aside for game menus, the overlay looks at a small square in the
  game's top-right corner, a strip at its bottom middle (for reward screens' Confirm
  button), the top of the screen (for a window's close X, as the Attendance window's) and
  a band across the middle (for a login pop-up's bar), only while the cursor is showing. None of it is ever saved, and the setting can be
  turned off. While you're at the Black Cloud Merchant, the same corner and a band at the
  top left (where the Shop's signs are) tell when you've left it, for the black market
  window to go (settings → general turns that off).
- **Market prices**: with them on (settings → general → **market prices (online,
  A2-Tracker)**), the market window asks A2-Tracker's public data for a page of its list,
  an item's asks on every world, an item's history, a world's World Market board or the
  market drops feed, only when you search, turn a page, sort, filter, pick a world, open
  an item, open your favourites (one list for them all; starring an item asks nothing),
  open the **[world market]** tab (one request for that world's whole board, when what's
  held is over 5 minutes old), its ↻ or another world there (sorting, filtering,
  searching and paging the board ask nothing), open the **[drops]** tab (the feed for
  every world or for the world shown, the same way), its ↻, its every-world / this-world
  pick or another world there, or open the Kina chests tab (one list of the three, the
  same way) there, and when you click the market pins widget's ↻ (one request: your pins'
  list, or the world's World Market board with its World Market column on; one more, a
  list of the three Kina chests, when its Kina row is on too and the board doesn't carry
  them; nothing while the answer for the same pins and figures is under 5 minutes old;
  pinning asks nothing): never at start or with the window (or the widget) hidden, and on
  a timer only once: a busy price history is asked once more about 45 s later, while that
  item is still open and the window up. It asks one thing at a time
  under the app's own name, serves an answer from memory for 5 minutes (and keeps it up to
  30, to show, marked as old, when A2-Tracker can't be asked), and sends nothing of yours
  but the world asked about (and, for your favourites, your pins and the Kina chests,
  their item IDs). When A2-Tracker
  asks it to wait (or refuses), it waits that long, across a restart too. Nothing of
  A2-Tracker's is saved or shared (your favourites and pins are kept as item IDs only,
  your price alerts as an item ID and your own thresholds; the widget's figures are kept in
  memory only). Off,
  nothing is asked of A2-Tracker.
- **Your Arcana**: with character lookups on (settings → general), the arcana calculator
  asks the official character index about your own character, by name and server, when
  its window is shown (an answer is kept for 5 minutes), on **[reload my cards]**, when you
  come back to it on another character, and if lookups are turned on while it's up; never
  while it's hidden. The cards and your skill levels are kept in memory only; the plan you
  make is saved on your PC.
- **Links**: the market window opens a market site's page in your own browser only when
  you click one of its buttons. An address is made from an item's ID and English name and
  a server's number, never your character's name.
- **Storage**: settings, history, attempts and your trade log stay on your PC, in
  `%APPDATA%\io.github.xinjalin.glass-cannon`. Nothing is uploaded.

## Building

Requires Rust (the toolchain in `rust-toolchain.toml`) and Npcap.

```bash
cargo build --release
```

See [docs/development.md](docs/development.md) for the tools, the game data and how
releases are made, and [docs/protocol.md](docs/protocol.md) for what is known about the
game's protocol.

## Disclaimer

Glass Cannon is an unofficial fan project. The game's terms may forbid third-party
meters: use it at your own risk. Aion is a trademark of NCSOFT.

## License

[MIT](LICENSE) © Xinjalin. Game data and third-party software have their own terms: see
[gamedata/README.md](gamedata/README.md) and [THIRD_PARTY.md](THIRD_PARTY.md).
