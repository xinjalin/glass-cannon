# Glass Cannon

A DPS meter and overlay for **Aion 2** on Windows.

Glass Cannon reads the game's network traffic passively through
[Npcap](https://npcap.com). It never reads or writes the game's memory and needs no admin
rights. It goes online for five things when you ask, and for one by itself. When you ask:
looking a character up in the official character index (**Inspect**, and your own cards
for **Arcana**), listing a server's legions from kisk.app's census and a legion's members
from there or from aion2index.com (**Legions**), reading a siege or another big fight from
kisk.app's battle reports (**Battles**), listing a server's characters by combat power
from aion2index.com's rankings (Inspect's **Browse ranking**), and showing a world's
market prices from A2-Tracker's public data (**Market**). By itself: a few seconds after
the launcher opens, and about once a day at most while the app stays open, it asks GitHub
for the number of the latest release, sending only the app's name and version (Settings →
General → **Check GitHub for a newer release** turns that off). Settings can turn each
off. (A character is looked up as your pointer rests on their eye, a moment ahead of the
click; that has a switch of its own.) The Market page's links open market sites in your
own browser, when you click one.

![The overlay in a boss fight: world timers, the target frame, the cast bar charging Rushing Smash in thin holy light, two action bars (buffs, and cooldowns with a gap), party cooldowns, the meter, party frames with their buffs and debuffs, and timer pins](docs/screenshots/overlay.png)

## Features

Two parts: the overlay over the game, and the launcher, a window with a menu on the left
that has everything else as pages. Make it as large as you like, and open any page but Home,
Widgets and Themes in a window of its own, which opens where you last had it.

- **Meter**
- **Overlay**
- **Status effects**
- **Party cooldowns**
- **Vitals arcs and cast bar**
- **Scrolling combat text**
- **Boss warnings**
- **Analysis**
- **History**
- **Attempts**
- **Map & pets**
- **Black market**
- **Market**
- **Market without a price site**
- **Collection**
- **Legions**
- **Battles**
- **Inspect**
  **My character**
- **Arcana**
- **Boss casts**
- **Checklist**
- **Themes**

## Screenshots

| Launcher | Settings |
| --- | --- |
| ![The launcher's Home page: the menu on the left, the overlay's status with its buttons, and the last fight, the widgets and the capture in a row below, over the dithered Flare scene in red, orange and blue](docs/screenshots/launcher.png) | ![The Settings page's Appearance tab: a sample meter beside the overlay's themes, and under them the theme's colours, the class colours, the text and the glass](docs/screenshots/settings.png) |

| Fight history | Pet tracker |
| --- | --- |
| ![The history: runs and fights by day, a dungeon run unfolded into its fights with its stage times and personal bests, and the picked boss kill beside, with your record against that boss](docs/screenshots/history.png) | ![The pets you track, with their level and souls](docs/screenshots/pets.png) |

![The Inspect page's Character tab: a character from the official index with combat power and gear grade, the gear and arcana with their grades, and the picked piece beside with its lines, the share of top players carrying each, and its stones](docs/screenshots/inspect.png)

| Upgrades | Legions |
| --- | --- |
| ![The Inspect page's Upgrades tab: the pieces with the most to gain by rerolling, and beside them what to do with the one picked, which lines to hope for and what each would add](docs/screenshots/upgrades.png) | ![The legions: a server's legions by combat power, and the picked one's classes and members beside, each member with the inspect eye](docs/screenshots/legions.png) |

![Battles: a siege's score, the map of Lower Reshanta with a heat map of where the deaths fell and a note on the square under the pointer, the timeline with kills a minute below, and the legions beside with their kills, deaths and damage](docs/screenshots/battles.png)

![Map & pets: the pets you still need, with their souls and number of spots, beside Altgard with its zones and where each pet's mobs spawn](docs/screenshots/petmap.png)

![Fight analysis: a Vakron kill, with one player's numbers, everyone's DPS over the fight with the boss's HP under it, and a table of the party](docs/screenshots/analysis-overview.png)

| Collection | Black market |
| --- | --- |
| ![The collection: how far along each kind and slot is, and the greatswords, the ones you have in colour with a tick and the missing ones greyed](docs/screenshots/collection.png) | ![The black market: this hour's special offers, pets and skins in three columns, each with its price and discount, the skins you're missing marked and the ones you have dimmed](docs/screenshots/blackmarket.png) |

![Boss casts: the raids' bosses in a list, and Eternal Ludra's casts beside it, each with its warning, timer and sound](docs/screenshots/bosscasts.png)

![Action bars while the overlay is arranged: a cooldowns bar and a buffs bar, outlined over the grid, and bar 1's settings beside it (what it tracks, its skills laid out with a gap, your class's active and stigma skills)](docs/screenshots/actionbars.png)

![Vitals arcs in the thin look while the overlay is arranged, with vines and leaves along them (the nature effect), HP and stamina on the left, MP and flight power on the right, the cast bar under them charging Hellfire in holy light, and the vitals arcs' effect settings beside them](docs/screenshots/vitals.png)

<sub>Fights from a real dungeon run and a real raid night. The launcher's pages are shown
over its default scene; the overlay's widgets over a painted backdrop, on frosted glass.
Other players' names in the fights are made up, and so are the legions, their members,
the battle and its players.</sub>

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

- **Network**: Npcap captures on the network adapter the game uses (and your PC's own
  loopback traffic, when the game goes through a ping reducer's relay). Packets that aren't
  the game's are dropped as they arrive; nothing is saved unless you turn on recording.
- **Screen**: to step aside for game menus, the overlay looks at a small square in the
  game's top-right corner, a strip at its bottom middle (for reward screens' Confirm
  button), the top of the screen (for a window's close X, as the Attendance window's) and
  a band across the middle (for a login pop-up's bar), only while the cursor is showing. None of it is ever saved, and the setting can be
  turned off. While you're at the Black Cloud Merchant, the same corner and a band at the
  top left (where the Shop's signs are) tell when you've left it, for the black market's
  small window to go (Settings → General → **Black market opens with the merchant** turns
  that off).

  With the last two the market pins widget asks nothing either. Picking one sends nothing. The app
  never changes the source by itself, whatever a site answers; a setup you import can turn
  market prices on or off, never pick the source. Links are apart from this (**Links**, below).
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
