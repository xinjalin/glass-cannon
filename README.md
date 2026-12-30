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

- **Meter**: damage, healing and damage taken for you, your party or everyone nearby, with
  each player's skills and combat power, in thirteen row styles: blocks and bars, floating
  cards that slide past each other as places change, a race timing tower, a podium, rival
  (everyone measured against you), tiles, a ladder of lights, stigma stones, a pulse chart
  of each player's last minute, a stats ledger, a terminal readout and a calm hairline. The
  ledger comes in four looks, and you pick its columns and those of a player's list of skills.
- **Overlay**: the meter, target frame, a stagger bar, a word for where your last hit landed
  from (behind, front or side), boss warnings and timers, player bars, party frames, action
  bars of your cooldowns, buffs and debuffs, world timers and timer pins as widgets over the
  game, each set up beside it or on the launcher's **Widgets** page. Arrange them freely;
  they step aside for the world map and full-screen menus. They have the launcher's look in
  themes of their own, with your font and colours if you like, on frosted, tinted or clear
  glass, for all of them or widget by widget.
- **Status effects**: what's on you, or on your party, and for how long: stuns, roots,
  silences and other crowd control large, poisons, slows and a boss's marks small, with a sound
  as a crowd control lands on you if you want one.
- **Party cooldowns**: who has what ready, as a list, rows or a grid, by player or by class:
  the long cooldowns and party buffs by themselves, or the skills you pick for each class.
- **Vitals arcs and cast bar**: your HP, MP, stamina and flight power as arcs around your
  character, and a cast bar for the charged skills you hold, with animated effects
  (flames, frost, lightning, holy light and more) that you can tune.
- **Scrolling combat text**: each hit you deal, each hit you take, the healing you get
  and the healing you give, as numbers scrolling past in areas you place yourself: along
  an arc, in a straight line or as a list, crits bigger, quick hits of one skill merged. Or
  each new number in one spot, with your DPS under it. Eight number styles, and small words for
  crits, doubles, perfect hits and hits from behind or the front.
- **Boss warnings**: dangerous casts, dungeon and raid mechanics with what to do, and when
  the boss turns to you; hidden cubes as they come into view (only while you have a key,
  if you like).
- **Analysis**: every fight in detail: skills, rotation, buffs, healing, deaths and the
  boss's casts, with everyone's combat power and the inspect eye beside every player.
- **History**: fights grouped into dungeon and raid runs, with stage times and personal
  bests.
- **Attempts**: each character's tries at every dungeon and raid boss, with kills and wipes.
- **Map & pets**: where each pet's mobs spawn and where to gather, and a tracker for the
  pets you're working on.
- **Black market**: what the Black Cloud Merchant offers each character this hour, with the
  pets, skins and wings you don't have yet marked, and Theostones' effects. It also comes up
  in a small window beside the game when you open the merchant, if you like.
- **Market**: prices from the source you pick, look-ups on the market sites, and your own
  trades. **Prices from**, at the top of the page, is **A2-Tracker** (to begin with), **Your
  prices** or **Off**, and only you change it. With
  [A2-Tracker](https://a2-tracker.com): its prices for your world or one you
  pick (its public view, 5 minutes behind: the lowest asks, not sales), searched, sorted,
  filtered and paged as on its site, current asks or the whole catalogue; an item's ask
  on every world and its price history over a day, a week or a month, charted. Any item
  opens on a market site of your choice (A2-Tracker, aion2.exchange, QuestLog, DaevaOS,
  aion2.market) in your browser, or its ID is copied. Click the star by an item to keep it
  in **Favourites**: its own tab, with all their asks on one list (up to 100 items, kept on
  your PC). **World Market**: A2-Tracker's World Market board for your world, every item
  with your ask beside the World Market's own and its pool's (median, lowest, your place
  in it, the region's and all worlds' medians), and an estimate of the profit either way
  (out to the World Market, or in from it) with the fees A2-Tracker gives; sorted,
  filtered, searched and paged on the page from one request. **Drops**: A2-Tracker's
  market drops, asks that dropped on every world or on yours, the newest first, each with
  the reference it dropped from and how available it was. **Kina**: the three Kina chests
  on your world compared by what a million Kina costs in each, the cheapest marked. The pin
  beside an item's star puts it on the overlay's **market pins** widget: their asks as of
  your last click on its ↻ (one request a click, two with its World Market column and Kina
  row both on when the board doesn't carry the chests; nothing asked while the answer for
  the same pins and figures is under 5 minutes old), how they moved since the click before,
  optionally the World Market's own ask, the pool's median and cheapest and the Kina
  chests' best deal, and your price alerts (a row flashes when a refresh meets one). And
  **My trades**: your own listings (on your server's market or the World Market) and their
  fees, sales, the Kina you collected and what you bought and paid, per character, as the
  game sent them, with totals and per-item sums. (Other players' prices never reach the
  meter: the market prices shown are A2-Tracker's.)
- **Market without a price site**: **Your prices** asks nobody. For each item it has what you
  paid (exact), what you asked (a range, worked back from the listing fee) and prices you typed
  in yourself, each marked as what it is and none called a market price. Every item's own page has
  them, whichever source is picked. With **Your prices**, or with prices off, search and
  favourites still work on the app's own item data, and an item still opens with what the app
  knows of it, a link to each market site, and a calculator of what listing it would pay.
- **Collection**: every skin, outfit, wing and Pantheon decoration (artworks, statues,
  colossi), which your characters have and which they're missing, slot by slot.
- **Legions**: a server's legions, from [kisk.app](https://kisk.app/census)'s census, and
  who's in each, from [aion2index.com](https://aion2index.com) or kisk.app as you choose,
  opening on your own server, with the inspect eye beside every member.
- **Battles**: a server's sieges and other big fights as [kisk.app](https://kisk.app)
  reports them, each laid out round a map of its ground: a heat map of where the deaths
  fell (zoom in, click a square for its kills), a clock that plays the fight back on
  the map, the players whose addons reported it, legions pinned to the map in colours
  of their own, and the legions, the players, who beat whom and every kill beside it.
  Whatever you pick narrows the rest; the inspect eye is beside every player, and every
  legion opens on the Legions page.
- **Inspect**: anyone's gear (each piece with its lines, stones and skills), stats, titles,
  Daevanion, Arcana, pet, wings and skills, looked up in the official character index: by
  name, with the eye beside each member of your party or a party-finder group, or your own with
  **My character** (the page can open on them). Each
  piece is graded (BiS to D) by how its lines compare with what Korea's top players of
  the class carry: on their PvE gear, their PvP gear, or all of it. An **Upgrades** tab
  lists the pieces with the most to gain and what to do to each: lines to reroll and
  what to hope for, room for another line, binding, empty stone slots.
  A **Daevanion** tab shows their boards node by node, and what they give together, and
  **Compare** sets two characters side by side. Up to six more characters can be open at once,
  each in a window of their own.
  Grades can be kisk.app's way (against the best piece of the slot) or aion2index.com's
  (against the best lines the piece can hold).
- **Arcana**: a calculator for your cards. Set the Arcana levels you want for your
  class's skills and see which can be had together, the six Unique cards that give exactly
  those, what to change on the ones you wear, and what your skill levels become.
- **Boss casts**: every boss by content, with the casts the meter has seen it make: rename
  them, and choose which show in the boss warnings and timers.
- **Checklist**: each character's Odyle energy, today's Duty Missions, the week's sources of
  Odyle energy, and content tickets.
- **Themes**: the launcher's scene and its colours: eleven artwork pictures (Eclipse, Bloom,
  Glimmer, Koi maple, Lantern, Cranes, Deer, Koi lotus, Peacock, Tiger and Wisteria, all the
  maintainer's own work) with a little motion over them, scenes drawn by the app in
  colours you can change (among them a pond of koi in several presets), or a plain ground that
  matches your overlay. Drawn clean or dithered, with as much motion as you like, or none, and
  clear to see on Home. It starts as Flare, a moving, dithered scene of red, orange and blue
  light. The overlay has a theme of its own.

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

To update, extract a new release over the old one (or anywhere else). Your settings, layout
and history aren't in the program's folder: they're in `%APPDATA%\io.github.xinjalin.glass-cannon`
(paste that into Explorer's address bar), so every version finds them. To start afresh,
delete that folder while the meter's closed.

**Ping reducers and VPNs** (ExitLag and the like) work: the meter follows the game's
connection to wherever it goes, a relay on your PC included. If the launcher says Npcap
can't see your PC's own traffic, reinstall Npcap with "Support loopback traffic" ticked.

## Usage

Start Glass Cannon before or after the game. It begins capturing at once and waits for
the game if it isn't running. Its window is the launcher: a menu on the left, and the page
you pick beside it. Drag its edges to make it larger.

| Action | How |
| --- | --- |
| Show the overlay | **Launch overlay** on the launcher's Home |
| Open the settings | **Settings** in the launcher's menu |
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
- **Market: what goes online** is decided by **Prices from**, at the top of the Market page
  (Settings → General has the same as **Market prices from** and the **Market prices** switch):
  - **A2-Tracker** (to begin with): the requests to a2-tracker.com told under **A2-Tracker's
    prices** below, and no other site;
  - **Your prices**: nothing, and nobody is asked;
  - **Off**: nothing, and nobody is asked.

  With the last two the market pins widget asks nothing either. Picking one sends nothing. The app
  never changes the source by itself, whatever a site answers; a setup you import can turn
  market prices on or off, never pick the source. Links are apart from this (**Links**, below).
- **A2-Tracker's prices**: with prices on and A2-Tracker picked, the Market
  page asks A2-Tracker's public data for a page of its list,
  an item's asks on every world, an item's history, a world's World Market board or the
  market drops feed, only when you search, turn a page, sort, filter, pick a world, open
  an item, open your favourites (one list for them all; starring an item asks nothing),
  open the **World Market** tab (one request for that world's whole board, when what's
  held is over 5 minutes old), its ↻ or another world there (sorting, filtering,
  searching and paging the board ask nothing), open the **Drops** tab (the feed for
  every world or for the world shown, the same way), its ↻, its every-world / this-world
  pick or another world there, or open the **Kina** tab (one list of the three, the
  same way) there, and when you click the market pins widget's ↻ (one request: your pins'
  list, or the world's World Market board with its World Market column on; one more, a
  list of the three Kina chests, when its Kina row is on too and the board doesn't carry
  them; nothing while the answer for the same pins and figures is under 5 minutes old;
  pinning asks nothing). Typing in the page's search asks nothing: the names suggested are from
  what the app already has, and a search goes out when you press Enter or pick one. It
  never asks at start or with the page (or the widget) out of sight, and on a timer
  only once: a busy price history is asked once more about 45 s later, while that item is
  still open and the page up. It asks one thing at a time,
  with the plain desktop browser's User-Agent A2-Tracker told the app in writing to send (its
  site lets only such strings through since 29 December 2026): a fixed text, the same in every
  copy of the app, not read from your PC or your browser. A header, `X-Client`, says it's
  Glass Cannon, and which version; another, `Sec-Fetch-Site: none`, which A2-Tracker's site
  wants to see, says that no web page started the request. No other site is sent that text: the app asks those under
  its own name (only a looked-up character's pictures are loaded, from NCSOFT's servers, by
  the app's window itself, which names itself as the WebView2 it runs in). It
  serves an answer from memory for 5 minutes (and keeps it up to 30, to show,
  marked as old, when A2-Tracker can't be asked), and sends nothing of yours but what you
  asked for: the world, your search, filters and order, and the item opened (and, for your
  favourites, your pins and the Kina chests, their item IDs).
  When A2-Tracker
  asks it to wait, it waits that long; when A2-Tracker refuses a request, it asks nothing for 1
  minute, then 2, 5 and at most 10 minutes if it's refused again and again, and asks again
  only when you do something. Both hold across a restart (`a2tracker-hold.json` has which of
  the two it is, when it ends and how many refusals came in a row, and nothing else). No price or
  other data of A2-Tracker's is saved or shared: what it answered is in memory only, and
  forgotten when you turn prices off or pick another source.
- **Your prices**: what you paid and asked for an item is worked out from your trade log on
  this PC each time it's shown, and nobody is asked for it. A price you type in yourself is
  kept in `own-prices.json`, in the app's settings folder on this PC, a file of your own: the
  item's ID, the price, the market and day you gave, when you typed it, and a number to tell it
  from the others. It's shared with nobody and is never
  part of an exported setup. The app never puts a price there itself, A2-Tracker's included.
  Beside it there can be `own-prices.json.bak` (a copy made before a file from a later version
  is written over) or `own-prices.json.bad` (a damaged one, set aside).
- **What the Market page keeps on your PC**, whichever source is picked: in the app's
  settings, the source, whether prices are on, the site items open on, the world you picked, your
  favourites and pins (item IDs only) and your price alerts (an item ID and your own
  thresholds); your trades (`trades.json`) and the prices you typed in, each in a file of its
  own; and in the page's own storage your last 8 searches (**Clear** forgets them), how you
  left the page (its tab, orders and choices, whose trades were shown) and the search and
  item you were on. Keeping it sends none of it anywhere.
- **Your Arcana**: with character lookups on (Settings → General), the Arcana page
  asks the official character index about your own character, by name and server, when
  it's shown (an answer is kept for 5 minutes), on its refresh button, when you
  come back to it on another character, and if lookups are turned on while it's up; never
  while it's hidden. The cards and your skill levels are kept in memory only; the plan you
  make is saved on your PC.
- **Newer releases**: with the switch on (Settings → General → **Check GitHub for a newer
  release**; it's on to begin with), the app asks GitHub (api.github.com) for the number of
  its latest release a few seconds after the launcher opens, and again as the launcher
  comes back up once the last answer is a day old (or if none came). It sends the app's
  name and version and nothing about you. Nothing is downloaded or installed: a newer
  release shows as a notice at the top of the launcher, and a click on it opens its page
  in your browser. Off, nothing is asked and nothing is shown.
- **Links**: the Market page opens a market site's page in your own browser only when
  you click one of its buttons. An address is made from an item's ID and English name and
  a server's number, never your character's name.
- **Storage**: settings, history, attempts, your trade log and the prices you typed in stay on your PC, in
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

[MIT](LICENSE) © Xinjalin. The launcher's artwork (all rights reserved), the Tier 1 guild's
crest (all rights the guild's), the built-in alert sounds, the fonts, game data and third-party
software have their own terms: see
[gamedata/README.md](gamedata/README.md) and [THIRD_PARTY.md](THIRD_PARTY.md).
