# Third-party software and data

Glass Cannon itself is MIT licensed (see `LICENSE`). It builds on, or works alongside, the
following, none of which is covered by that licence.

## Game data (the `gamedata` folder, in this repository and the release)

None of the `gamedata` folder is covered by Glass Cannon's MIT licence. The names, text,
numbers and artwork in it are from Aion 2 and belong to NCSOFT. It comes from:

- [NOIA2](https://github.com/ZDYoung0519/NOIA2) by ZDYoung0519, GPL-3.0: skill names,
  class icons, mob skills' icons (and the few class skills' with no official one), boss
  lists, and which field boss each world-map ID is.
- [RATmeter (AIon2-Dps-Meter)](https://github.com/Kuroukihime/AIon2-Dps-Meter) by
  Kuroukihime, GPL-3.0: English mob names and extra skill names.
- [aion2.app](https://aion2.app/db/skills), **no licence**: `skill-details.json`
  (cooldowns, costs, descriptions, specialties), scraped from its skill database. Its
  terms don't allow that without permission; it's included at the maintainer's own risk
  and will be removed on request.
- A scraped Aion 2 item database, **no licence**: `theostones.json` (Theostone grades,
  effects and cooldowns, 51 Theostones). The bundle it came from was collected from public
  fan databases and doesn't name them. Only the Theostone entries are used; included at
  the maintainer's own risk and removed on request.
- The same bundle's monsters and dungeons, **no licence**: `dungeons.json` (which dungeon
  and mode each of 1,536 dungeon mobs is in, for the history's dungeon runs). Only those
  entries are used; same terms.
- The same bundle's items, **no licence**: `shop-items.json` (1,984 pets, skins and
  Theostones: name, and what a skin is for, for the black market window). Only those
  entries are used; same terms.
- `places.json` (which Sealed Dungeon, Stronghold or Dimensional Invasion each of 96
  bosses is in, which the scrape doesn't have) is written by hand from community guides
  (Legaeon's Sealed Dungeons list, aion2data.com's Stronghold Commanders, ExpCarry's
  Dimensional Invasion guide), matched by name to the boss types in `npcs.json`. The
  names are NCSOFT's.
- `tickets.json` (which content ticket ID is which, and how sure) is written by hand from
  what each ticket did in our own recordings, matched to the caps in public daily and
  weekly checklists (mobalytics.gg, metaroad.gg, expcarry.com, mmopixel.com). The names
  are NCSOFT's.
- The same bundle's items, **no licence**: `gear.json` (3,637 weapons, armour and
  accessories: name, grade and item level, for the gear players wear in the party view's
  tooltips). Only those fields are kept; same terms.
- The same bundle's items, **no licence**: `items.json` (2,368 materials, consumables and
  currencies: name, and grade when it isn't Common, for the farming widget; and the
  icon's name of 1,934 of them, for the market window). Only those fields are kept;
  same terms.
- The same bundle's pets and NPCs, **no licence**: `pets.json` (208 pets' names and genus,
  for the pet soul ticker) and `npc-names.json` (3,719 NPCs' names, for the quest givers,
  merchants and the like that the mob lists don't name). Only names are kept; same terms.
- [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) by SkeeveAN, MIT:
  `pet-spawns.json` (which of 2,256 mob types give which pet's souls, and the areas 163
  pets are found in) and `pet-map.json` (where those mobs spawn on the world and Abyss
  maps: 16,028 points), from its `Client/assets/aion2/pets/` files, and `boss-skills.json`
  (the game's names for 1,125 boss and mob skills `skills.json` only calls "Attack" or
  names differently), from its
  `Backend/src/data/aion2/skill_names.json` (commit 602d317). Its licence:
  `gamedata/LICENSE-MIT-AionDPSMeter.txt` (Copyright (c) 2026 SkeeveTV).
- [Questlog](https://questlog.gg/aion-2/en/map)'s interactive map, **no licence**: the
  pet map's pictures (`petmap_<map>.jpg`, its map images shrunk to 2 m a pixel, and
  Lower Reshanta's as it is, `petmap_Abyss_Reshanta_A.webp`, 1 m a pixel, which the
  battles window lays a battle over; NCSOFT's artwork) and the zones in `pet-map.json` (their outlines and where their names go); and
  `gather-map.json` (where 23 materials and collectables are on the world and Abyss maps:
  13,584 spots, from its `map.getMarkers`) with 15 material icons (`gather_<icon>.png`,
  shrunk to 64 px; NCSOFT's artwork).
- [GT Companion](https://gaming.tools)'s dungeon warnings (0.5.110), **no licence**: which
  effect and skill IDs go with 30 mechanics of 15 dungeon bosses in
  `boss-mechanics.json`, as leads. Nothing of its code or text is used: the file and its
  wording are ours, and each mechanic is checked against our own captures as runs show it.
- [aion2tierlist.com](https://aion2tierlist.com/guides/aion-2-ludra-raid-guide)'s Ludra raid
  guide (updated 2026-10-30) and [dbaion2.ru](https://dbaion2.ru/en/guides/mekhaniki-rudra/)'s,
  **no licence**: what to do in Eternal Ludra's grid (Ludra's Trial) and when Rahu splits
  the arena, for their warnings in `boss-mechanics.json`. Nothing of their text is used.
- [NotMeter](https://notmeter.com/) (another Aion 2 meter), **closed source, no licence**:
  which icon the game shows for each buff and debuff, what it calls each and what each
  does, from the table of the game's effects packed inside the program. Only each buff's
  and debuff's ID, its icon's name and its English name and description are taken, for
  `effects.json`; the pictures themselves come from NCSOFT's server. Used at the
  maintainer's own decision; removed on request.
- NCSOFT's game asset server, **no licence**: 378 official skill icons (`ICON_*_SKILL_*.png`,
  96 px) for 405 class skills, by the icon names in a scrape of aion2.app's skill database,
  and for 24 more of the Brawler's (its Rampage forms and chain attacks, by the icons' own
  numbers on that server); 220 more icons (`ICON_Abnormal_*.png` and others, 96 px) that the
  game shows for buffs and debuffs, so that 3,526 of them have their own picture
  (`effects.json`);
  56 consumable icons (`Icon_Item_Usable_*.png`, scrolls, potions and food, 64 px) for
  their buffs; 208 pet portraits (`pet_<id>.png`, 64 px) for the pet tracker; and the icons
  of the gear, skins, wings, Theostones and Pantheon decorations (`Icon_*.png`,
  `icon_AD_*.png`, 48 px) for the black market, your collection and the gear players wear;
  and the icons of the materials, consumables and currencies `items.json` names for the
  market window: 480 more files (`Icon_*.png` and others, 48 px, fetched 2026-11-19), and,
  reused as they are, some of the pet portraits and consumable and buff icons above (64 and
  96 px);
  and the 52 Arcana cards' pictures (`Icon_Arcana_Card_*.webp`, 192 px, fetched 2026-12-28)
  for the arcana calculator.
  NCSOFT's artwork, like the rest of the game data; removed on request.
- NCSOFT's own pages, **no licence**: `arcana.json`, for the arcana calculator. Which skills
  each kind of Arcana can carry, for each class, how many a grade starts with and a skill's
  largest level are from its
  [published table of Arcana option chances](https://probability.plaync.com/aion2/view?probCategoryId=6af3c608db19cde47609a939)
  (the Korean game's, of 2026-12-23); the skills' and cards' IDs, the names, the sets with
  their effects, the slots, the largest enchants, the main stats and part of the item levels
  are from its character index, the global one and the Korean one. Both were read on 2026-12-28. The names and texts are NCSOFT's;
  removed on request.
- [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter)'s copy of the game's text tables
  (`Client/assets/aion2/items/`, commit e484065; the text is NCSOFT's, not under that project's
  MIT licence): a second source for `arcana.json`, and the only one for the icon names of
  10 of its 52 cards, for the item levels it marks `text tables` and for two sets' effects (Frenzy, Purity) being worded in the global game
  as they are in Korea's English.
- [aion2data.com](https://aion2data.com/dungeons/guides)'s dungeon guides (game version
  2026.11.11, read from the game's client), **no licence**: the enrage limit of one of
  the bosses in `boss-enrage.json` (Eternal Ludra's 10:00), marked there as a guide's.
  The others are read from our own recordings. Only that number is used; the mob types
  are ours.

The NOIA2 and RATmeter files are a separate work alongside the meter (aggregation) and
stay under their projects' GPL-3.0 licence; the release adds the licence text
(`LICENSE-GPL-3.0.txt`) and a `SOURCES.txt` naming the exact commits (pinned in
`scripts/gamedata-pins.json`). Their data is published in its preferred form (JSON and
the original images) in those projects' repositories.

## The built-in alert sounds (`crates/glass-cannon/data/sounds`, built into the program)

The 22 built-in sounds are not covered by Glass Cannon's MIT licence. By their files' names
they are sound effects from [Pixabay](https://pixabay.com/sound-effects/), by the creators
below, under Pixabay's Content License: section 5 of
[Pixabay's terms](https://pixabay.com/service/terms/), which is what binds (its
[summary](https://pixabay.com/service/license-summary/) says of itself that it doesn't). As
read on 2026-12-26, it lets anyone use and change them, with no credit needed (given here
anyway), but not sell them or pass them on "on a Standalone basis": with no creative work
added and much as they were, which small changes such as cropping don't alter. Each sound here
was only trimmed of its silence, brought to one loudness and encoded again, so by itself it is
still Pixabay's sound: the files are here only as this app's alert sounds. For anything else
take them from Pixabay, not from here.

The creators' names and the numbers are as the downloaded files' names have them
(creator-title-number, Pixabay's pattern); the sounds' own pages, with the date each was
published, weren't checked (the terms put what was published before 9 January 2019 under CC0
instead).

| sound | file | creator | original file |
| --- | --- | --- | --- |
| sound 1 | `sound-01.ogg` | soundshelfstudio | `soundshelfstudio-ui-soft-glass-ping-526562.mp3` |
| sound 2 | `sound-02.ogg` | universfield | `universfield-bright-notification-352449.mp3` |
| sound 3 | `sound-03.ogg` | universfield | `universfield-positive-notification-351299.mp3` |
| sound 4 | `sound-04.ogg` | lucadialessandro | `lucadialessandro-alert-sound-230091.mp3` |
| sound 5 | `sound-05.ogg` | 47313572 | `47313572-notification-alert-269289.mp3` |
| sound 6 | `sound-06.ogg` | universfield | `universfield-error-notification-352286.mp3` |
| sound 7 | `sound-07.ogg` | soundreality | `soundreality-notification-error-427345.mp3` |
| sound 8 | `sound-08.ogg` | 47313572 | `47313572-ui-sound-off-270300.mp3` |
| sound 9 | `sound-09.ogg` | dragon-studio | `dragon-studio-new-notification-1-398650.mp3` |
| sound 10 | `sound-10.ogg` | universfield | `universfield-new-notification-04-326127.mp3` |
| sound 11 | `sound-11.ogg` | universfield | `universfield-new-notification-08-352461.mp3` |
| sound 12 | `sound-12.ogg` | universfield | `universfield-new-notification-09-352705.mp3` |
| sound 13 | `sound-13.ogg` | universfield | `universfield-new-notification-010-352755.mp3` |
| sound 14 | `sound-14.ogg` | universfield | `universfield-new-notification-012-363675.mp3` |
| sound 15 | `sound-15.ogg` | universfield | `universfield-new-notification-013-363676.mp3` |
| sound 16 | `sound-16.ogg` | universfield | `universfield-new-notification-014-363678.mp3` |
| sound 17 | `sound-17.ogg` | universfield | `universfield-new-notification-016-350210.mp3` |
| sound 18 | `sound-18.ogg` | universfield | `universfield-new-notification-017-352293.mp3` |
| sound 19 | `sound-19.ogg` | universfield | `universfield-new-notification-035-485894.mp3` |
| sound 20 | `sound-20.ogg` | universfield | `universfield-new-notification-040-493469.mp3` |
| sound 21 | `sound-21.ogg` | universfield | `universfield-new-notification-047-494238.mp3` |
| sound 22 | `sound-22.ogg` | universfield | `universfield-new-notification-062-494544.mp3` |

## The official character index (asked while running, never bundled)

The inspect window shows a character as NCSOFT's own character index
(aion2.plaync.com) shows them to anyone: it asks the index's public pages' own JSON for
one character at a time, when you look someone up, and shows the answer (with icons
loaded from NCSOFT's image hosts). Nothing of what it looks up is stored or shipped (the
index was also read by hand on 2026-12-28 for `gamedata/arcana.json`: skills, cards and
sets, nothing about any character). The index has no
published terms for programs; lookups are made a few requests at a time (three at most),
on a click, or as the pointer rests on or presses what the click would be on (one such
lookup at a time; a setting turns that off), and can be turned off in the settings.

The arcana calculator reads your own character's Arcana cards from the index the same way:
a lookup of that one character and of each Arcana worn, when its window is shown, on its
[reload my cards], when you come back to it on another character, or when lookups are turned
on while it's up; never while it's hidden.
The same setting turns it off, and answers are kept in memory for 5 minutes. The cards
aren't stored; the plan you make from them is, on your PC.

The list of servers and their IDs built into the program (`crates/glass-cannon/data/servers.json`)
is the index's own list.

The inspect window's gear grades follow the method [kisk.app](https://kisk.app/scoring)
publishes for its own, on
[cielui.com](https://cielui.com/stats/engrave)'s counts of which lines Korea's ranked
players carry (`gamedata/line-shares.json`: the counts only, fetched once with
`packet-lab line-shares`). cielui publishes no licence for them; they're used without
one, credited in the window, and removed on request. The largest roll of each line on
each slot, in the same file, is from the scraped item database the other item data
comes from. The other way of grading the window offers follows how
[aion2index.com](https://aion2index.com) scores a piece, worked out from the scores its
pages show (it publishes no formula): none of its code or data is used, and the shares
are the same counts of cielui's. None of kisk's code is used, and of its data one thing: which lines its
published table of shares has on a slot that Korea's counts never do (the lines only
the global game's gear rolls there: seven lines over six slots, listed in the same
file). Their shares are worked out from cielui's counts, not taken from kisk's table.

## kisk.app's census (asked while running, never bundled)

The legions window lists a server's legions and each legion's members as
[kisk.app](https://kisk.app/census)'s census has them (the characters its users'
addons saw in the last 30 days). The lists are kisk's: the app reads its public census
and legion pages (the ones its `robots.txt` leaves open, not its API or its character
pages) as a browser would, under its own name (`glass-cannon/<version>`), one page at a
time and only when the window shows that list, keeps a page for 15 minutes, and takes
from it only names, member counts, classes and combat power. Nothing of it is stored or
shipped. The window says the data is kisk.app's and links to its page; the lists can be
turned off in the settings, and the window will be removed on request.

## kisk.app's battle reports (asked while running, never bundled)

The battles window lists a server's battles and lays one out (where its deaths fell,
when, and who scored them) as [kisk.app](https://kisk.app)'s battle reports have them,
put together from what its users' addons saw. The reports are kisk's: the app reads its
public battle pages (a server's list, a battle's coverage page and its list of people:
ones its `robots.txt` leaves open, never its API, a single kill's page or its search) as
a browser would, under its own name (`glass-cannon/<version>`), one request at a time
and only when the window shows that list or battle, and keeps a page for 15 minutes.
Nothing of it is stored or shipped. The window says the data is kisk.app's and that it
isn't every kill, and links to kisk's page for the battle; battles can be turned off in
the settings, and the window will be removed on request. The picture under a battle's
map is not kisk's: it is the map window's own (the pet map's pictures, listed above), placed by the game's coordinates, which kisk's are too.

## aion2index.com's rankings (asked while running, never bundled)

The inspect window's character search lists a server's characters by combat power, of
one class or of all, as [aion2index.com](https://aion2index.com/rankings)'s rankings
have them (a fan site that reads the official character pages). The lists are
aion2index's: the app reads its public rankings page (which its `robots.txt` leaves open;
never its API or its search, which it keeps to itself) as a browser would, under its own
name (`glass-cannon/<version>`), one page of 50 at a time and only when you ask for that
list, keeps a page for 15 minutes, and takes from it only names, classes, levels, item
levels, combat power and when each was read. Nothing of it is stored or shipped, and it
isn't copied in bulk (its terms ask that). The search says the data is aion2index.com's
and links to its page; it can be turned off in the settings, and will be removed on
request.

The legions window can read a legion's members from aion2index's legion page in the same
way (one page when a legion is opened, with that source chosen or asked for a legion kisk
doesn't list), taking the same things from it.

## A2-Tracker's market prices (asked while running, never bundled)

The market window shows a world's market prices as [A2-Tracker](https://a2-tracker.com)
has them: the lowest ask it saw for each item, how many were listed and when, an item's
ask on every world, and its price history; in its [world market] tab, A2-Tracker's World
Market board for the world shown (each item's ask there beside the World Market's own and
its pool's, region's and all worlds', and the World Market's terms); in its [drops] tab,
A2-Tracker's market drops feed (asks that dropped, on every world or one); in its [kina]
tab, the three Kina chests' asks, compared by what a million Kina costs in each. The
prices are A2-Tracker's public guest view (5 minutes behind), read from its public data
endpoints (`/api.database.ashx`, `/api.serverprices.ashx`, `/api.history.ashx`,
`/api.servercompare.ashx`, `/api.a2market.ashx`) for the world the player picks.

A2-Tracker licensed this in writing on 2026-12-19, for Glass Cannon (not for forks), and
widened it in a written addendum on 2026-12-20 (the World Market board and the market
drops feed, and an overlay widget), on these conditions, which the app keeps:

- every view of its prices in the market window links to the matching page of
  A2-Tracker's site, opened in the player's browser: [market] and [favourites] to its
  list, an item to the item's page, [world market] to its World Market page
  (https://a2-tracker.com/world-market) and each of its items to the item's page,
  [drops] to its market deals page (https://a2-tracker.com/market-deals) and each drop to
  the item's page, [kina] to its Kina pricing page;
- the addendum approves an overlay widget of its prices without that link back (this
  record is its attribution): the overlay's market pins widget, which keeps every other
  term below (a refresh on a click only, the same memory and one request at a time). Its
  settings page and its heading's tooltip say whose prices they are ("A2-Tracker's asks,
  5 minutes behind, asks not sales") and link to https://a2-tracker.com/;
- the World Market's fees are read from the board's answer (its `worldMarket` block), never
  written in the app; the estimates made from them are said to be estimates from asks, not
  sales; Kina chests ("kina-chests") are a market of their own and never taken for Kina
  (A2-Tracker's "Kinah") or mixed with items in one figure; the drops feed's threshold and period are shown as it
  gives them, never worked out again;
- its rate and technical limits are respected. As agreed with A2-Tracker: one request at
  a time across the five endpoints, only when the player does something in the window (a
  search, a page, a sort, a filter, a world, current asks or the whole catalogue, an item
  opened, a history's days, their favourites shown: one list for all of them, by their
  item IDs, at most 100; the [kina] tab opened with no answer for that world under 5
  minutes old, its ↻ or another world picked there: one list of the three Kina chests,
  by their item IDs; the [world market] tab opened the same way, its ↻ or another world:
  the world's whole board in one request, then sorted, filtered and paged in the window
  without asking; the [drops] tab opened the same way, its ↻, its pick of every world or
  the world shown, or another world), never when the window opens or while it's hidden,
  nothing on a timer but one more try at a busy history (30 to 60 s later, while it's
  still open and the window up), and nothing fetched ahead. The market pins widget's ↻ is
  one more action of the player's that asks, through the same reader and its limits, with
  a gate of its own (prices on, the overlay up and showing, the widget on): one request a
  click, for the items pinned to it (one list by their item IDs, the three Kina chests in
  it when its Kina row is on), or, with its World Market column on, the world's board
  instead (never both; the chests in the board, else one more list of them, so two
  requests a click with the World Market column and the Kina row both on when the board
  doesn't carry the chests); never as the overlay loads, on a timer, while the overlay or
  the widget is hidden, nor because the market window opened. A click asks nothing while
  the reader's answer for the same ask (the same world, pins and choices) is under 5
  minutes old; a pin added or taken off, or a column or the Kina row switched, is another
  ask, and the next click asks. What it read is kept in memory only, and forgotten when
  prices are turned off (an answer still coming then is let go). Each answer is served
  from memory for 5 minutes (and kept up to 30 minutes to show, marked as old, when
  A2-Tracker can't be asked); a 429's Retry-After is waited out in full, and after a
  refusal (403) nothing is asked for an hour and its ref is shown; both waits hold across
  a restart of the app (only their end time is kept, nothing of A2-Tracker's data);
- only the public endpoints and data: never around the delay, and never member data;
- no redistribution: nothing of it is written to disk, exported, put in a shared setup,
  or passed on through a feed, file or API of the app's.

The window also says, beside the prices, that they are A2-Tracker's public view, asks and
not sales, and 5 minutes behind. So do the market pins widget's settings page and its
heading's tooltip.

The app identifies itself on every request as
`Mozilla/5.0 (compatible; glass-cannon/<version>)`, with no cookies, Referer or Origin,
and sends nothing of the player's but the world and items asked about. The favourites
and the widget's pins are kept by the app as item IDs only, and the player's price alerts
as an item ID and the player's own two thresholds (none of A2-Tracker's names or prices);
none of them goes in a shared setup. The items' icons
are the app's own, never A2-Tracker's. Prices can be turned off in the settings
(general → market prices), and then nothing is asked of A2-Tracker at all.

## Npcap (installed separately)

Packet capture uses [Npcap](https://npcap.com), loaded at runtime from its install folder.
Npcap's free licence doesn't allow bundling it, so it isn't included; install it once
from npcap.com.

## Microsoft Edge WebView2

The windows are drawn by the WebView2 runtime, which ships with Windows 11.

## Rust crates

The programs are built with [Tauri](https://tauri.app) (MIT/Apache-2.0) and other Rust
crates, all under permissive licences (MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0,
MPL-2.0, CDLA-Permissive-2.0 and similar). The release zip lists every crate with its
licence in `THIRD-PARTY-CRATES.txt`; `Cargo.lock` pins the exact versions.

## Trademarks

Aion and Aion 2 are trademarks of NCSOFT Corporation. This is an unofficial fan project,
not affiliated with or endorsed by NCSOFT. It only reads the game's network traffic on
your own PC; it doesn't modify the game or its memory.
