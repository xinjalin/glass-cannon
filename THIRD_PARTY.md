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
- The same bundle's items, **no licence**: `shop-items.json` (2,624 pets, skins,
  Theostones, wings, emotes and skin chests: name, grade, and what a skin is for, for the black
  market and your collection), 2,174 of them the bundle's. Only those entries are used; same
  terms. The names, the grades and the other 450 are from Aion DPS Meter's copy of the game's
  item names (below); the icon names of 271 skins, 356 skin IDs and the numbers of 38 outfits are
  from the two sites in the next entry.
- Skins' icon names, skin IDs, and outfits' numbers and pieces in `shop-items.json` (its
  `source.skins` names the sources), **no licence**, from two fan sites:
  - <a href="https://metabot.gg/en/aion-2/skins">AION 2 Skins & Costumes - MetaBot.GG</a> (game
    client 0.0.4387.0, read 2027-01-01): all 271 icon names, and the set numbers behind 254 of the
    skin IDs and 37 of the outfits (the digits for the slot are put on by our own rule).
  - [aion2data.com](https://aion2data.com/skins) (game client 2026.11.11, read 2027-01-01): 134 of
    the same icon names, 302 of the skin IDs and 25 of the outfits' numbers.

  Many values are on both sites, so these add up to more than there are. 44 of the skin IDs are also
  in answers of NCSOFT's character index saved in November and December 2026, and one outfit's number
  is from its pieces' own items. Four of the skin IDs (three pieces of facewear and a Fist) aren't
  stated as such but worked out from what the sites state. Only these values are taken. The pictures aren't the sites': they
  come from NCSOFT's game asset server (below), 232 of them fetched on 2027-01-02 by these icon names.
  aion2data.com calls its data free to read and quote with a link, and MetaBot.GG's terms let its
  published game statistics be reused with a followed link to the page they came from, which is why
  both are linked here, in the README and on the Collection page. Neither says anything of a skin
  table shipped inside an app, and MetaBot.GG's terms are for personal, non-commercial use. So none
  of it is covered by Glass Cannon's MIT licence, and the game data in it belongs to NCSOFT. It's
  included at the maintainer's own risk and will be removed on request.
- `places.json` (which Sealed Dungeon, Stronghold or Dimensional Invasion each of 96
  bosses is in, which the scrape doesn't have) is written by hand from community guides
  (Legaeon's Sealed Dungeons list, aion2data.com's Stronghold Commanders, ExpCarry's
  Dimensional Invasion guide), matched by name to the boss types in `npcs.json`. The
  names are NCSOFT's. Its 14 other mobs, the hard mode of Abyssal Forge: Ludra, are from
  our own recording of 2027-01-01. Its 29 `corrections`, mobs whose mode `dungeons.json` has
  wrong (14 of the hard mode of Dying Dramata's Nest, 15 of Stage 2 of the Submerged Life
  Temple), are from our own recordings of 2026-12-23 to 2026-12-27.
- `maps.json` (which dungeon and mode each of 18 dungeon maps is, and one other name the game
  has for a dungeon) is written by hand from our own recordings. The map numbers and the names
  are NCSOFT's.
- `boss-scripts.json` (when nine dungeon bosses cast what: HP marks, the lengths of their moves
  and what follows what, by skill ID and mob type) is written by hand from our own recordings of
  2026-12-23 to 2026-12-27. The IDs and the bosses' names are NCSOFT's.
- `tickets.json` (which content ticket ID is which, and how sure) is written by hand from
  what each ticket did in our own recordings, matched to the caps in public daily and
  weekly checklists (mobalytics.gg, metaroad.gg, expcarry.com, mmopixel.com). The names
  are NCSOFT's.
- The same bundle's items, **no licence**: `gear.json` (4,135 weapons, armour and
  accessories: name, grade and item level, for the gear players wear in the party view's
  tooltips), 3,637 of them the bundle's. Only those fields are kept; same terms. The other
  498, and 237 newer item levels, are from Aion DPS Meter's copy of the game's item table
  (below).
- The same bundle's items, **no licence**: `items.json` (2,374 materials, consumables and
  currencies: name, and grade when it isn't Common, for the farming widget; and the
  icon's name of 1,942 of them, for the market page). Only those fields are kept;
  same terms. The names and grades of six of them (titles and statues) are from Aion DPS
  Meter's copy of the game's item names (below).
- The same bundle's pets, wings and NPCs, **no licence**: `pets.json` (222 pets' names and
  genus, for the pet soul ticker; 208 of them the bundle's), `wings.json` (116 wings' names,
  grades and sides, for your collection; 90 of them the bundle's) and `npc-names.json` (3,719
  NPCs' names, for the quest givers, merchants and the like that the mob lists don't name).
  Only those are kept; same terms. The other 14 pets and 26 wings are from Aion DPS Meter's
  copy of the game's tables (below).
- [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) by SkeeveAN. Its code is MIT;
  its own `THIRD_PARTY.md` says the game data in it is NCSOFT's and not under that licence, and
  so is what we take from it:
  `pet-spawns.json` (which of 2,256 mob types give which pet's souls, and the areas 163
  pets are found in) and `pet-map.json` (where those mobs spawn on the world and Abyss
  maps: 16,028 points), from its `Client/assets/aion2/pets/` files, and `boss-skills.json`
  (the game's names for 1,125 boss and mob skills `skills.json` only calls "Attack" or
  names differently), from its
  `Backend/src/data/aion2/skill_names.json` (commit 602d317); `pantheon.json` (302 Pantheon
  artworks, statues and colossi: names, sides, stats and icon names), from its
  `Backend/src/data/aion2/pantheon.json` (commit 04182465a3ab, and e5e8ec4b43be for the 124 that one no
  longer has); the names and grades in `shop-items.json`, and of six titles and statues in `items.json`, from its
  `Client/assets/aion2/items/item_names.json`; and what was added to `gear.json`, `wings.json`
  and `pets.json`, from its `Backend/src/data/aion2/item_info.json`, `item_icons.json` and
  `wings.json` and its `Client/assets/aion2/pets/pets.json` (all commit 04182465a3ab). Its code's licence:
  `gamedata/LICENSE-MIT-AionDPSMeter.txt` (Copyright (c) 2026 SkeeveTV).
- [Questlog](https://questlog.gg/aion-2/en/map)'s interactive map, **no licence**: the
  pet map's pictures (`petmap_<map>.jpg`, its map images shrunk to 2 m a pixel, and
  Lower Reshanta's as it is, `petmap_Abyss_Reshanta_A.webp`, 1 m a pixel, which the
  battles page lays a battle over; NCSOFT's artwork) and the zones in `pet-map.json` (their outlines and where their names go); and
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
  their buffs; 222 pet portraits (`pet_<id>.png`, 64 px) for the pet tracker; and the icons
  of the gear, skins, wings, Theostones and Pantheon decorations (`Icon_*.png`,
  `icon_AD_*.png`, 48 px) for the black market, your collection and the gear players wear;
  and the icons of the materials, consumables and currencies `items.json` names for the
  market page: 480 more files (`Icon_*.png` and others, 48 px, fetched 2026-11-19), and,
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
  2026.11.11, read from the game's client), **no licence**: named in `boss-enrage.json`
  as agreeing with Eternal Ludra's 10:00. No number is taken from these guides any more: every
  limit there, that one too, is read from our own recordings, and the mob types are ours. (The
  same site's skin data is used: see `shop-items.json` above.)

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

## The companion's voice (`crates/glass-cannon/ui/sounds/shugo`, built into the program)

The 36 clips the shugo companion speaks with (`scholar-*.ogg` and `merchant-*.ogg`: nyerks, laughs
and lines) are NCSOFT's recordings, **no licence**: Shugos' voices from the client of the first
Aion, the global game's English ones. Each was only cut to its length, brought to one quiet
loudness and encoded again. The words beside them in `crates/glass-cannon/ui/matevoices.js` are
what is said in them. None of it is covered by Glass Cannon's MIT licence; it's included at the
maintainer's own risk and will be removed on request.

## The official character index (asked while running, never bundled)

The launcher's Inspect page shows a character as NCSOFT's own character index
(aion2.plaync.com) shows them to anyone: it asks the index's public pages' own JSON for
one character at a time, when you look someone up, and shows the answer (with icons
loaded from NCSOFT's image hosts). Nothing of what it looks up is stored or shipped (the
index was also read by hand on 2026-12-28 for `gamedata/arcana.json`: skills, cards and
sets, nothing about any character). The index has no
published terms for programs; lookups are made a few requests at a time (three at most),
on a click, or as the pointer rests on or presses what the click would be on (one such
lookup at a time; a setting turns that off), or, with another setting on, of your own
character as the page first opens. They can be turned off in the settings. What's still to
be asked of a look waits while the page isn't the one shown.

The arcana calculator reads your own character's Arcana cards from the index the same way:
a lookup of that one character and of each Arcana worn, when you turn to its page or bring
the launcher back up on it, on its refresh button, when you come back to it on another
character, or when lookups are turned on while it's shown; never while it isn't.
The same setting turns it off, and answers are kept in memory for 5 minutes. The cards
aren't stored; the plan you make from them is, on your PC.

The list of servers and their IDs built into the program (`crates/glass-cannon/data/servers.json`)
is the index's own list.

The Inspect page's gear grades follow the method [kisk.app](https://kisk.app/scoring)
publishes for its own, on
[cielui.com](https://cielui.com/stats/engrave)'s counts of which lines Korea's ranked
players carry (`gamedata/line-shares.json`: the counts only, fetched once with
`packet-lab line-shares`; the skills it files under another class's ID are put under the
class's own). cielui publishes no licence for them; they're used without
one, credited on the page, and removed on request. The largest roll of each line on
each slot, in the same file, is from the scraped item database the other item data
comes from. The other way of grading the page offers follows how
[aion2index.com](https://aion2index.com) scores a piece, worked out from the scores its
pages show (it publishes no formula): none of its code or data is used, and the shares
are the same counts of cielui's. None of kisk's code is used, and of its data one thing: which lines its
published table of shares has on a slot that Korea's counts never do (the lines only
the global game's gear rolls there: seven lines over six slots, listed in the same
file). Their shares are worked out from cielui's counts, not taken from kisk's table.

## kisk.app's census (asked while running, never bundled)

The Legions page lists a server's legions and each legion's members as
[kisk.app](https://kisk.app/census)'s census has them (the characters its users'
addons saw in the last 30 days). The lists are kisk's: the app reads its public census
and legion pages (the ones its `robots.txt` leaves open, not its API or its character
pages) as a browser would, under its own name (`glass-cannon/<version>`), one page at a
time and only when the page shows that list, keeps a page for 15 minutes, and takes
from it only names, member counts, classes and combat power. Nothing of it is stored or
shipped. The page says the data is kisk.app's and links to its page; the lists can be
turned off in the settings, and the page will be removed on request.

## kisk.app's battle reports (asked while running, never bundled)

The Battles page lists a server's battles and lays one out (where its deaths fell,
when, and who scored them) as [kisk.app](https://kisk.app)'s battle reports have them,
put together from what its users' addons saw. The reports are kisk's: the app reads its
public battle pages (a server's list, a battle's coverage page and its list of people:
ones its `robots.txt` leaves open, never its API, a single kill's page or its search) as
a browser would, under its own name (`glass-cannon/<version>`), one request at a time
and only when the page shows that list or battle, and keeps a page for 15 minutes.
Nothing of it is stored or shipped. The page says the data is kisk.app's and that it
isn't every kill, and links to kisk's page for the battle; battles can be turned off in
the settings, and the page will be removed on request. The picture under a battle's
map is not kisk's: it is the map page's own (the pet map's pictures, listed above), placed by the game's coordinates, which kisk's are too.

## aion2index.com's rankings (asked while running, never bundled)

The Inspect page's character search lists a server's characters by combat power, of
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

The Legions page can read a legion's members from aion2index's legion page in the same
way (one page when a legion is opened, with that source chosen or asked for a legion kisk
doesn't list), taking the same things from it.

## A2-Tracker's market prices (asked while running, never bundled)

With A2-Tracker picked under **Prices from** (it is to begin with), the Market page shows a
world's market prices as [A2-Tracker](https://a2-tracker.com)
has them: the lowest ask it saw for each item, how many were listed and when, an item's
ask on every world, and its price history; in its **World Market** tab, A2-Tracker's World
Market board for the world shown (each item's ask there beside the World Market's own and
its pool's, region's and all worlds', and the World Market's terms); in its **Drops** tab,
A2-Tracker's market drops feed (asks that dropped, on every world or one); in its **Kina**
tab, the three Kina chests' asks, compared by what a million Kina costs in each. The
prices are A2-Tracker's public guest view (5 minutes behind), read from its public data
endpoints (`/api.database.ashx`, `/api.serverprices.ashx`, `/api.history.ashx`,
`/api.servercompare.ashx`, `/api.a2market.ashx`) for the world the player picks.

A2-Tracker licensed this in writing on 2026-12-19, for Glass Cannon (not for forks), and
widened it in a written addendum on 2026-12-20 (the World Market board and the market
drops feed, and an overlay widget), on these conditions, which the app keeps:

- every view of its prices on the Market page links to the matching page of
  A2-Tracker's site, opened in the player's browser: **Search** and **Favourites** to its
  list, an item to the item's page, **World Market** to its World Market page
  (https://a2-tracker.com/world-market) and each of its items to the item's page,
  **Drops** to its market deals page (https://a2-tracker.com/market-deals) and each drop to
  the item's page, **Kina** to its Kina pricing page;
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
  a time, a second apart, across the five endpoints, only when the player does something
  on the page (a search, a page, a sort, a filter, a world, current asks or the whole
  catalogue, an item opened, a history's days, their favourites shown: one list for all of them, by their
  item IDs, at most 100; the **Kina** tab opened with no answer for that world under 5
  minutes old, its ↻ or another world picked there: one list of the three Kina chests,
  by their item IDs; the **World Market** tab opened the same way, its ↻ or another world:
  the world's whole board in one request, then sorted, filtered and paged on the page
  without asking; the **Drops** tab opened the same way, its ↻, its pick of every world or
  the world shown, or another world), never when the page opens or while it's hidden,
  nothing on a timer but one more try at a busy history (30 to 60 s later, while it's
  still open and the page up), and nothing fetched ahead. The market pins widget's ↻ is
  one more action of the player's that asks, through the same reader and its limits, with
  a gate of its own (prices on with A2-Tracker the source picked, the overlay up and
  showing, the widget on): one request a
  click, for the items pinned to it (one list by their item IDs, the three Kina chests in
  it when its Kina row is on), or, with its World Market column on, the world's board
  instead (never both; the chests in the board, else one more list of them, so two
  requests a click with the World Market column and the Kina row both on when the board
  doesn't carry the chests); never as the overlay loads, on a timer, while the overlay or
  the widget is hidden, nor because the Market page opened. A click asks nothing while
  the reader's answer for the same ask (the same world, pins and choices) is under 5
  minutes old; a pin added or taken off, or a column or the Kina row switched, is another
  ask, and the next click asks. What it read is kept in memory only, and forgotten when
  prices are turned off or another source is picked (an answer still coming then is let
  go). Each answer is served from memory for 5 minutes (and kept up to 30 minutes to show,
  marked as old, when A2-Tracker can't be asked). A 429's Retry-After is waited out in full. After a refusal
  (a 403 `access_restricted`, whatever its ref) the app waits by steps, as agreed with
  A2-Tracker on 2026-12-29: it asks nothing for 1 minute after the first, 2 minutes after
  the second in a row, 5 after the third, and 10 after the fourth and every later one (10
  is the most); the first successful answer starts the count again. (A wait left behind by
  v0.68.0 or earlier, which waited an hour after every refusal, is kept as a first refusal's:
  1 minute from when it was refused.) It never tries again by
  itself: once the wait is over the next request goes out only when the player does
  something, and it is a single one. The ref is shown each time. A busy history (503
  `history_busy`) isn't one of these steps and keeps its own rule (the one more try above,
  then it's said to be busy). Both waits hold across a restart of the app (only which of
  the two it is, when it ends and the step are kept, nothing of A2-Tracker's data);
- only the public endpoints and data: never around the delay, and never member data;
- no redistribution: nothing of it is written to disk, exported, put in a shared setup,
  or passed on through a feed, file or API of the app's.

The page also says, under the prices, that they are A2-Tracker's public view, asks and
not sales, and 5 minutes behind. So do the market pins widget's settings page and its
heading's tooltip.

Every request has this User-Agent, exactly, with nothing added:
`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36`.
It is a plain desktop browser's, and the app sends it because A2-Tracker told it to, in
writing, on 2026-12-29: as of that day the site's own access check lets only such strings
through and refuses the one the app sent before
(`Mozilla/5.0 (compatible; glass-cannon/<version>)`). That instruction supersedes the
User-Agent note in the approval of 2026-12-19. The app says who it is in a header on every
request, `X-Client: glass-cannon/<version>`, which the site logs and decides nothing by.
The site's check also wants one of the Fetch standard's `Sec-Fetch-*` headers on a request
(its operator's words of 2026-12-29, and one request of ours that day: refused without,
answered with): the app sends `Sec-Fetch-Site: none`, which says that no web page started
the request, as is true.
This is for A2-Tracker only: to every other site it asks, the app sends its own name
(`glass-cannon/<version>`), never a browser's. (The icons on a looked-up character are
loaded from NCSOFT's image hosts by the page itself, under WebView2's own User-Agent, as
they always were.) No cookies, Referer or Origin are sent to A2-Tracker, and nothing of the
player's but what they asked for: the world, the search and filters, and the items. The favourites
and the widget's pins are kept by the app as item IDs only, and the player's price alerts
as an item ID and the player's own two thresholds (none of A2-Tracker's names or prices);
none of them goes in a shared setup. The items' icons
are the app's own, never A2-Tracker's. Prices can be turned off (**Off** under **Prices
from** at the top of the Market page, or Settings → General → **Market prices**), and then
nothing is asked of A2-Tracker at all.

A2-Tracker is one source, and the only site the app reads market prices from. The player
picks whose prices the Market page shows (**Prices from** there, or Settings → General →
**Market prices from**): A2-Tracker to begin with, or **Your prices**, which asks nobody.
With that picked, A2-Tracker isn't asked anything (by the market pins widget neither) and what
was read of it is forgotten, as with prices off; a wait it asked for, or one after a refusal,
still runs to its end. The app never changes the pick by itself,
never mixes two sources, and says with every price whose it is.

**Your prices** is the player's own: what they paid and asked, worked out from their own
trades, and prices they typed in themselves, which are kept in `own-prices.json` in the
app's settings folder. Nothing of A2-Tracker's goes into that file, not a price either: an
entry has no place for a name or for where it came from, the app never fills in the price
to be kept, and nothing offers to save an ask that's shown. (What a player types in is theirs
to say: the page asks for what they saw in the game's own listing window.) It isn't in a
shared setup or any export.

### For maintainers: adding another price site

**None may be added without its owner's yes, in writing, first.** A site that's open to read,
has a documented interface, or has let another project in has not said yes to this app; nor
does a link to a site under **Opens on** count (that opens it in the player's browser and
reads nothing). Until then nothing of it is built in, and the app doesn't ask it anything.
With that yes:

1. **Here**: a section of its own with the site, the day of the yes, what it covers and every
   condition, as above. No name, email or address of a person.
2. **One new file**, `crates/glass-cannon/src/<site>.rs`, implementing `PriceSource`
   (`prices.rs`): what it can give, its credit line, its page to link back to, and limits of
   its own as agreed (the gap between requests, one at a time, how long an answer is kept,
   what a refusal and a 429 do, its own `<site>-hold.json`). It asks under the app's own
   name, sends nothing of the player's but what was asked for, and keeps nothing it read on
   disk. What it doesn't give is none, never 0 or worked out.
3. **One entry** in `SOURCES` (`prices.rs`), after the ones there: that puts it under **Prices
   from** and in the settings. It's off unless the player picks it, and an update never moves
   anyone to it.
4. **The link back**: its address in `MARKET_SITES` (`ui/marketdata.js`), or the app won't open
   its pages.
5. **Privacy**: what it's asked, when, and what is sent, in the README's Privacy part, the
   guide, and the settings row's own text.
6. **Tests**, all offline with a stand-in for the site: its limits, that nothing is asked while it
   isn't picked, prices are off or the page is hidden, and that nothing but its hold is on disk.

Not part of it: the market pins widget (an overlay needs a yes of its own, and shows
A2-Tracker's alone), and mixing two sources or falling back from one to another. The steps in
full are in [docs/development.md](docs/development.md) (The Market page's price sources).

## Fonts (`crates/glass-cannon/ui/fonts`, built into the program)

The launcher and its pages, and the overlay's arrange menu and settings panels, are set in two
fonts, both under the SIL Open Font License 1.1. These two files are shipped unmodified but for
their names (the overlay's widgets have cut-down copies, below). Neither is covered by Glass
Cannon's MIT licence; each licence is beside its font, as published.

- [Sora](https://github.com/sora-xor/sora-font) (Copyright 2019 The Sora Project Authors,
  and others its licence lists): `sora/sora.woff2`, its
  `fonts/woff2/Sora[wght].woff2` (commit 4d048e898a09). Its licence:
  `crates/glass-cannon/ui/fonts/sora/OFL.txt`.
- [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) (Copyright 2020 The JetBrains
  Mono Project Authors): `jetbrains-mono/jetbrains-mono.woff2`, its
  `fonts/webfonts/JetBrainsMono[wght].woff2` (commit 19371302b95d). Its licence:
  `crates/glass-cannon/ui/fonts/jetbrains-mono/OFL.txt`.

The overlay's widgets use cut-down copies of the same two fonts, made by us from the files
above: `widgets/glass-cannon-sans.woff2` (from Sora) and `widgets/glass-cannon-mono.woff2`
(from JetBrains Mono). What was changed:

- the weights are limited to 400 to 700;
- the characters are cut to Latin (Basic Latin, Latin-1, Latin Extended-A, S and T with a comma
  below, the Welsh W, capital sharp S), general punctuation, the euro and trade mark signs, and
  a few arrows and signs, as far as the source has them;
- layout features not needed are dropped (in the second, the one that raises a colon between
  figures was written again);
- the fonts are named "Glass Cannon Sans" and "Glass Cannon Mono".

A third, `widgets/glass-cannon-names.woff2`, is for the meter's name styles. It's cut down from
Sora in the same way, but to one weight (800) and without the arrows and signs, and is named
"Glass Cannon Names".

They stay under the SIL Open Font License 1.1, with the copyright notices and the licence's
address kept inside the files; the licence texts are the two `OFL.txt` files beside the
originals. The Reserved Font Names those declare are "Source" (Adobe) and "UniHieroglyphica"
(Regents of the University of California), both in Sora's; JetBrains Mono's declares none. The
copies use neither.

## The launcher's artwork (`crates/glass-cannon/ui/art`, built into the program)

The eleven pictures behind the launcher (Eclipse, Bloom, Glimmer, Koi maple, Lantern, Cranes,
Deer, Koi lotus, Peacock, Tiger and Wisteria; each is kept as four strips) and the small copies
of them in its Themes page are all the maintainer's own work, all rights reserved. They are not
covered by Glass Cannon's MIT licence.

The same goes for the moving picture of the Atreia theme in `crates/glass-cannon/ui/art/atreia`:
the clip (`atreia.webm`), its still (`atreia.jpg`) and the small copies of it for the Themes page
(`tile.jpg`, `tile-daeva.jpg`, `tile-elyos.jpg` and `tile-asmodian.jpg`) are the maintainer's own
work, all rights reserved, and not covered by Glass Cannon's MIT licence.

Two of the three sigils in that folder are not the maintainer's: `sigil-elyos.png` (the winged sword)
and `sigil-asmodian.png` (the crossed spears) are the emblems of the game's two factions, NCSOFT's
artwork, **no licence**. They are included at the maintainer's own risk and will be removed on
request, and they are not covered by Glass Cannon's MIT licence either. The same goes for the small
copies of them inside `crates/glass-cannon/ui/themes/elyos-launcher.css` and
`asmodian-launcher.css`. The third, `sigil-daeva.svg` (a ring of one light wing and one dark, with a
tower between them), and its small copies inside `daeva-launcher.css` are the maintainer's own
drawing: it's no emblem of the game's, and nothing of the other two is in it. The theme's feathers,
frames, corners and plates are drawings of our own.

The pictures in `crates/glass-cannon/ui/art/tier1` are not the maintainer's: they are the crest of
the Tier 1 guild, and the winged emblem made from it, included for the theme that has the guild's
name. The same goes for the crest's sign drawn in `crates/glass-cannon/ui/themes/tier1.css`, and
for the winged crystal and the crest border drawn after it in
`crates/glass-cannon/ui/namestyles.css` (the Tier 1 name styles and class icon border). All
rights in the crest stay with the guild. It is not covered by Glass Cannon's MIT licence either.

The five pictures in `crates/glass-cannon/ui/art/shugo` (the companion's two sheets, `scholar.png`
and `merchant.png`; the two of them running and jumping, `travel-scholar.png` and
`travel-merchant.png`; and the door both use, `door.png`) are all
the maintainer's own drawings, made by code, of two Shugo characters from Aion 2. No picture of
NCSOFT's is in them, but the characters and their designs are NCSOFT's, so these are fan
drawings: they are not covered by Glass Cannon's MIT licence, and they will be removed on
request.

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
