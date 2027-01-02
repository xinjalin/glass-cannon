# Glass Cannon

A DPS meter and overlay for **Aion 2** on Windows.

Glass Cannon reads the game's network traffic passively through
[Npcap](https://npcap.com). It never reads or writes the game's memory and needs no admin
rights. It goes online when you use something that needs it (a character can be looked up as
your pointer rests on their eye, just before the click), and by itself only to check for a
newer release, about once a day. Each can be turned off: [Privacy](#privacy) lists every use
and its switch.

![The overlay in a boss fight: a boss warning card counts down, the boss's and your own cast bars fill, the meter's rows grow and swap places, a party cooldown with two uses goes from x1 to x2, the party's HP drops and is healed, and combat text scrolls past](docs/clips/overlay.webp)

## Features

Two parts: [the overlay](docs/guide.md#the-overlay) over the game, and
[the launcher](docs/guide.md#the-launcher), a window with a menu on the left that has
everything else as pages. Make it as large as you like, and open any page but Home, Widgets
and Themes in [a window of its own](docs/guide.md#windows), which opens where you last had it.

### Scrolling combat text

The hits you deal and take, and the healing you get and give, as numbers in areas you place
yourself. The clip shows three of the nine number styles.

![Scrolling combat text in three number styles: first Plain, the default, then Pixel, with speed lines bursting from behind a big double hit, then Ember, with small words under the numbers for the kind of hit; in the last two the big hit stays while the next ones come and go](docs/clips/combat-text.webp)

### The launcher

Your fights, your characters, the market and the map, each a page in the menu. The scene
behind them is yours to pick.

![A tour of the launcher: Home over a pond of koi, History with a dungeon run unfolded into its fights, Analysis with everyone's DPS over a fight, Collection with the skins you have in colour and ticked, and Themes, where another preset turns the pond and the page's colours violet](docs/clips/launcher.webp)

### Arranging the overlay

Drag each widget where you want it and size it by its corner; guide lines show what it lines
up with. Each widget's settings open from its own sign, and the whole overlay has themes to
pick from in Settings.

![Arranging the overlay: the party frames are dragged under the meter and resized to its width, with guide lines showing what they line up with; the meter's settings open and its row style changes; then the whole overlay changes theme twice](docs/clips/arrange.webp)

## What's in it

### In a fight

- **[Meter](docs/guide.md#the-meter)**: damage, healing and damage taken, in thirteen row styles.
- **[Overlay](docs/guide.md#the-overlay)**: target frame, party frames, action bars, timers and more, each a widget.
- **Status effects**: the stuns, roots, poisons and boss's marks on you or your party, and for how long.
- **Party cooldowns**: your party's long cooldowns and party buffs, ready or with the time left.
- **Vitals arcs and cast bar**: HP, MP, stamina and flight power round your character, and your charged skills, with effects like holy light or leaves.
- **Scrolling combat text**: the numbers above, each kind with its own motion, style and filter.
- **Boss warnings**: dangerous casts as they come, and dungeon bosses' mechanics with what to do.

### After the fight

- **[Analysis](docs/guide.md#analysis)**: a fight's skills, rotation, buffs, healing, deaths and boss casts.
- **[History](docs/guide.md#history-and-dungeon-runs)**: fights grouped into runs, with stage times and personal bests.
- **Attempts**: each character's tries at every boss, with kills and wipes.
- **Boss casts**: the casts the meter has seen each boss make, to rename and to set warnings, timers and sounds for.

![Boss casts: the raids' bosses in a list, and Eternal Ludra's casts beside it, each with its warning, timer and sound](docs/screenshots/bosscasts.png)

### Your characters and collection

- **Inspect**: anyone's gear graded against what top players carry, what to upgrade first, stats, skills and Daevanion, from the official character index.
- **My character**: the same page on your own character, in a click.
- **Arcana**: set the Arcana levels you want, and see the six cards that give exactly those.
- **Collection**: skins, outfits, wings and Pantheon decorations, the ones you have and the ones you're missing.
- **Checklist**: each character's Odyle energy, its weekly sources, today's Duty Missions and content tickets.

### Market

- **Market**: a world's asks from A2-Tracker with price history and alerts, your own trades, and a mode that asks nobody and shows what you paid, asked or typed in.
- **Black market**: the Black Cloud Merchant's offers this hour, with what you're missing marked.

### The world

- **[Map & pets](docs/guide.md#map)**: where each pet's mobs spawn, where to gather, the pets you still need, and a tracker for the pets you're working on.
- **Legions**: a server's legions by combat power, and each one's classes and members.
- **Battles**: a siege or another big fight on its map, with where the deaths fell and a clock that plays it back.

![Battles: a siege's score, the map of Lower Reshanta with a heat map of where the deaths fell and a note on the square under the pointer, the timeline with kills a minute below, and the legions beside with their kills, deaths and damage](docs/screenshots/battles.png)

### Look

- **Themes**: pictures and drawn scenes for the launcher, moving or still; the overlay has themes of its own, with colours, text and glass you can change.

<sub>The fights, players and figures in the clips are all made up; the skill, boss, dungeon and
item names are the game's. The overlay's widgets are shown over a painted backdrop, not the game.
In the still pictures, the launcher's pages are over its default scene; the boss casts are from
real fights, and the battle, its legions and its players are made up.</sub>

## Install

Requires Windows 10 or 11 with WebView2 (built into Windows 11).

1. Install [Npcap](https://npcap.com). Leave **"Restrict Npcap driver's access to
   Administrators only"** unticked, so the meter can run without admin rights, and keep
   **"Support loopback traffic"** ticked (the default), which ExitLag and other ping
   reducers need.
2. Download the zip from [Releases](../../releases) and extract it anywhere.
3. Run `glass-cannon.exe`. The program isn't code-signed, so SmartScreen may ask:
   **More info → Run anyway**.

To update, close Glass Cannon and extract a new release over the old one (or anywhere else: then,
if you have it start with Windows, press **Use this copy** in Settings → General once). Your
settings, layout and history aren't in the program's folder: they're in
`%APPDATA%\io.github.xinjalin.glass-cannon` (paste that into Explorer's address bar), so every
version finds them. To start afresh, delete that folder while the meter's closed.

**Ping reducers and VPNs** (ExitLag and the like) work: the meter follows the game's
connection to wherever it goes, a relay on your PC included. If the launcher says Npcap
can't see your PC's own traffic, reinstall Npcap with "Support loopback traffic" ticked.

## Usage

Start Glass Cannon before or after the game. It begins capturing at once and waits for
the game if it isn't running. Its window is the launcher: a menu on the left, and the page
you pick beside it. Drag its edges to make it larger. Start it again while it's running, and the
launcher that's there comes up.

| Action | How |
| --- | --- |
| Show the overlay | **Launch overlay** on the launcher's Home |
| Open the settings | **Settings** in the launcher's menu |
| Have it start when you sign in to Windows | **Start with Windows** in Settings → General |
| Open a page in a window of its own | Right-click it in the launcher's menu, or **Open in its own window** at the launcher's top right |
| Inspect someone in a new window | **Ctrl**+click their name or eye |
| Turn a widget on or off, or set it up | **Widgets** in the launcher's menu |
| Arrange the widgets | **Arrange widgets** on Home, or **Ctrl+Shift+F10** in game |
| Hide or show the widgets | **Alt+E** in game |
| See a player's skills | Click their row on the meter |
| Open a fight's analysis | Right-click a player, or the chart icon |
| Choose whose market prices are shown | **Prices from** at the top of **Market** (**Your prices** and **Off** ask nobody) |
| Keep a price you saw | Open the item on **Market** and type it in under **Your prices** |

Both hotkeys can be changed in Settings → Keybinds. The full guide is in
[docs/guide.md](docs/guide.md).

## Privacy

- **What goes online**: five things when you ask for them, and one by itself. Settings →
  General can turn each off, with the switch named at its end:
  - **Inspect**, and your own cards for **Arcana**: looking a character up in the official
    character index (**Character lookups**). A character is looked up as your pointer rests on
    their eye, a moment ahead of the click; that has a switch of its own (**Look characters up
    ahead of the click**).
  - Inspect's **Browse ranking**: listing a server's characters by combat power from
    aion2index.com's rankings (**Character search**).
  - **Legions**: listing a server's legions from kisk.app's census, and a legion's members
    from there or from aion2index.com (**Legion lists**).
  - **Battles**: reading a siege or another big fight from kisk.app's battle reports
    (**Battles**).
  - **Market**: showing a world's market prices from A2-Tracker's public data (**Market
    prices**).
  - By itself: a few seconds after the launcher opens, and about once a day at most while the
    app stays open, it asks GitHub for the number of the latest release, sending only the
    app's name and version (**Check GitHub for a newer release**).
- **Market prices**: **Prices from**, at the top of the Market page, is **A2-Tracker** (to begin
  with), **Your prices** or **Off**. What A2-Tracker is asked, when, and what is sent is in
  [THIRD_PARTY.md](THIRD_PARTY.md). The other two ask nobody, and with them the market pins
  widget asks nothing either. Picking one sends nothing. The app never changes the source by
  itself, whatever a site answers; a setup you import can turn market prices on or off, never
  pick the source. Links are apart from this (**Links**, below).
- **Links**: the Market page's links open market sites in your own browser, when you click one.
- **Network**: Npcap captures on the network adapter the game uses (and your PC's own
  loopback traffic, when the game goes through a ping reducer's relay). Packets that aren't
  the game's are dropped as they arrive; nothing is saved unless you turn on recording.
- **Screen**: to step aside for game menus, the overlay looks at a small square in the
  game's top-right corner, a strip at its bottom middle (for reward screens' Confirm
  button), the top of the screen (for a window's close X, as the Attendance window's) and
  a band across the middle (for a login pop-up's bar), only while the cursor is showing. None
  of it is ever saved, and the setting can be turned off. While you're at the Black Cloud
  Merchant, the same corner and a band at the top left (where the Shop's signs are) tell when
  you've left it, for the black market's small window to go (Settings → General → **Black
  market opens with the merchant** turns that off).
- **Storage**: settings, history, attempts, your trade log and the prices you typed in stay on your PC, in
  `%APPDATA%\io.github.xinjalin.glass-cannon`. Nothing is uploaded. One setting is kept outside
  that folder, in Windows itself, and only when you turn it on: **Start with Windows** (Settings →
  General) adds one entry to your own list of startup apps, with this copy's path. Turning it off
  takes it out. (Setups you export and fights you record are saved beside the program, when you ask.)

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

[MIT](LICENSE) © Xinjalin. The launcher's artwork (all rights reserved), the Tier 1 guild's
crest (all rights the guild's), the two factions' sigils and the shugo companion's voice (both
NCSOFT's), the companion's pictures (fan drawings of NCSOFT's characters), the built-in alert
sounds, the fonts, game data and third-party software have their own terms: see
[gamedata/README.md](gamedata/README.md) and [THIRD_PARTY.md](THIRD_PARTY.md).

For the Collection page and the black market, the icon names of 271 skins, 356 skin IDs and the
numbers of 38 outfits are from two fan sites, read on 2027-01-01:

- <a href="https://metabot.gg/en/aion-2/skins">AION 2 Skins & Costumes - MetaBot.GG</a>: icon names,
  and the set numbers of skins and outfits.
- [aion2data.com](https://aion2data.com/skins): skin IDs, icon names and outfits' numbers.

That data is not under the MIT licence above. The game data in it belongs to NCSOFT, and it will be
removed on request.
