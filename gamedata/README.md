# Game data

Skill, class and mob names, icons and skill details for Glass Cannon's overlay and
analysis window. The release zip ships this folder next to the program.

**This folder is not covered by Glass Cannon's MIT licence.** The names, text, numbers
and artwork are Aion 2 game data and belong to NCSOFT. It comes from these places:

| file | from | licence |
| --- | --- | --- |
| `skills.json` (names), class icons, mob skills' icons (`1604.png`, …, and the few class skills' with no official one), `npcs.json` (bosses) | [NOIA2](https://github.com/ZDYoung0519/NOIA2) | GPL-3.0 |
| `npcs.json` (English mob names), extra names in `skills.json` | [RATmeter](https://github.com/Kuroukihime/AIon2-Dps-Meter) | GPL-3.0 |
| `skill-details.json` (cooldowns, costs, descriptions, specialties) | [aion2.app](https://aion2.app/db/skills), compiled from NCSOFT's data | none: used without a licence |
| `theostones.json` (Theostone grades, effects, cooldowns) | a scraped item database collected from public fan databases (the bundle names no sites) | none: used without a licence |
| `dungeons.json` (each dungeon mob's dungeon and mode) | the same bundle's monsters and dungeons | none: used without a licence |
| `shop-items.json` (the pets, skins and Theostones the Black Cloud Merchant sells, by item ID, for the black market window) | the same bundle's items (of 2026-10-21); then the names, grades and 450 more items (Season 2's among them) of [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter)'s `Client/assets/aion2/items/item_names.json` (commit `04182465a3ab`), read from the game's own tables; the icon names of 54 Fists worked out from the rest of their set; 271 more skins' icon names, 356 skin IDs, and the numbers and pieces of 38 outfits from <a href="https://metabot.gg/en/aion-2/skins">AION 2 Skins & Costumes - MetaBot.GG</a> and [aion2data.com](https://aion2data.com/skins), both read 2027-01-01 (44 of the skin IDs are also in answers of NCSOFT's character index, `aion2.plaync.com`, saved in November and December 2026) | none: NCSOFT's game data, used without a licence; the two sites' reused with a link, not under Glass Cannon's MIT licence, removed on request |
| `places.json` (which Sealed Dungeon, Stronghold or Dimensional Invasion each of their bosses is in, which `dungeons.json` doesn't have; the hard mode of the raid Abyssal Forge: Ludra, whose mobs the scrape misses; and `corrections`, which win over `dungeons.json` where it has a mob's mode wrong: 14 mobs of Dying Dramata's Nest that are its hard mode's, and 15 of the Submerged Life Temple that are its Stage 2's) | written by hand from [Legaeon](https://legaeon.co.uk/guides/sealed-dungeons.html)'s Sealed Dungeons list, [aion2data.com](https://aion2data.com/bosses)'s Stronghold Commanders and [ExpCarry](https://expcarry.com/aion-2-dimensional-invasion-guide)'s Dimensional Invasion guide, matched by name to the boss types in `npcs.json`; the raid's hard mode from our own recording of 2027-01-01; the corrections from our own recordings of 2026-12-23 to 2026-12-27 (that the Temple's was Stage 2 goes by its name, `SunkenTemple_G_03`, and what `G_03` is in the Deus Research Base; no screen has shown it) | none (the names are NCSOFT's) |
| `maps.json` (optional: which dungeon and mode each dungeon map is, by map number, for 18 maps; and `aliases`, the key our lists have for a dungeon the game names otherwise) | written by hand from our own recordings: the maps in them, each as the game's own name for the place has it (`DeadDramataNest_Hard_MapEvent`) | none (the IDs and names are NCSOFT's) |
| `pets.json` (222 pets' names and genus, for the pet soul ticker) | the same bundle's pets; 14 more from [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) (commit `04182465a3ab`) | none: used without a licence; the 14 as `pantheon.json` |
| `gear.json` (names, grades and item levels of 4,135 weapons, pieces of armour and accessories, for the gear players wear) | the same bundle's items; 498 more, and 237 newer item levels and 16 icon names, from [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) (commit `04182465a3ab`) | none: used without a licence; what is Aion DPS Meter's as `pantheon.json` |
| `items.json` (names of materials, consumables and currencies by item ID, with their grade, for the farming widget; and each one's icon name, for the market window) | the same bundle's items; the names and grades of six titles and statues are Aion DPS Meter's, as `shop-items.json`'s | none: used without a licence |
| `line-shares.json` (how many of Korea's ranked players of each class carry each soul-binding line and skill on each slot, for PvE gear, PvP gear and all of it; the largest roll of each line on each slot; and the lines only the global game's gear rolls on a slot: what the inspect window grades gear by) | the counts: [cielui.com](https://cielui.com/stats/engrave)'s, of NC's armory (its item-stats answers, one a class and mode); the largest rolls: the same bundle's items (each item's random lines and their ranges); the global-only lines: the ones [kisk.app](https://kisk.app/scoring)'s table of shares has on a slot that the counts never do. One thing is put right in the counts: cielui files some skills several classes have by the same name under another class's ID, and here each is under the class's own (60 places of Chanter, Elementalist and Brawler, mended 2027-01-03; 22 more, of one to three players each, were of a class without such a skill and are left out) | none: used without a licence |
| `wings.json` (116 wings' names, grades and factions by wing ID, for your collection and the black market's wings) | the same bundle's wings; 26 more, and two wings' newer grade, from [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) (commit `04182465a3ab`) | none: used without a licence; what is Aion DPS Meter's as `pantheon.json` |
| `pantheon.json` (the Pantheon's artworks, statues and colossi by decoration ID: names, sides, stats and icon names, for your collection) | [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) by SkeeveAN (`Backend/src/data/aion2/pantheon.json`, from the game's own tables: 178 at commit `04182465a3ab`, and 124 that commit no longer has from `e5e8ec4b43be`) | the project is MIT (`LICENSE-MIT-AionDPSMeter.txt`), the game data in it NCSOFT's (see below) |
| `npc-names.json` (NPCs' names: quest givers, merchants and the like, which the mob lists don't have) | the same bundle's NPCs | none: used without a licence |
| `pet-spawns.json` (which mob types give which pet's souls, and where each pet is found, for the pet tracker) | [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter) by SkeeveAN (`Client/assets/aion2/pets/`) | as `pantheon.json` |
| `pet-map.json` (where the mobs that give each pet's souls spawn on the world and Abyss maps, in metres, for the pet map) | the same (`spawns.json`) | as `pantheon.json` |
| `boss-skills.json` (the game's own names for 1,125 boss and mob skills: 928 `skills.json` only calls "Attack" or doesn't have, and 197 it names differently, where the game's wins; for the boss warnings, cast marks and death recaps) | the same (`Backend/src/data/aion2/skill_names.json`, read from the game's text tables) | as `pantheon.json` |
| `pet-map.json`'s zones and `petmap_<map>.jpg` (the pet map's zones and pictures) | [Questlog](https://questlog.gg/aion-2/en/map)'s interactive map (`map.getRegions`, its map images) | no licence (NCSOFT's artwork) |
| `gather-map.json` (where each material and collectable is on the world and Abyss maps, in metres, for the map's gathering side) and `gather_<icon>.png` (their icons) | [Questlog](https://questlog.gg/aion-2/en/map)'s interactive map (`map.getMarkers`, its item icons) | no licence (NCSOFT's names and artwork) |
| `field-bosses.json` (world-map field boss IDs to map and mob type) | [NOIA2](https://github.com/ZDYoung0519/NOIA2) (`field_boss_timer.rs`) | GPL-3.0 |
| `field-bosses.json` (field bosses' level and location) | the same bundle's monsters | none: used without a licence |
| `boss-mechanics.json` (dungeon bosses' mechanics for the boss warnings: which buff, debuff, cue cast, stagger gauge or ground hit means what, and what to do; the casts that always warn; `labels`, our own short names for moves the game only calls "Attack"; `lasting_casts`, the casts that go on hurting people, or leave something behind, after a stagger cuts them, so their warning stays up; and `after_stagger`, what a boss is known to cast after its first stagger of a pull, and how many seconds after it; `quiet` on a mechanic keeps its card behind every other warning, and silent) | written by hand; which effect and skill IDs go with which mechanic came from [GT Companion](https://gaming.tools)'s dungeon warnings (0.5.110) as leads, the Ludra raid's from our own runs (its hard mode from the one of 2027-01-01) and two guides to it ([aion2tierlist.com](https://aion2tierlist.com/guides/aion-2-ludra-raid-guide)'s and [dbaion2.ru](https://dbaion2.ru/en/guides/mekhaniki-rudra/)'s), the labels, `lasting_casts` and `after_stagger` from what each move did in our runs, as are Manager Nasium's and Deep Sea Pydeon's cards (its `source` says which of the lasting ones were measured and which are only kept as before); the wording is ours | none (the IDs are NCSOFT's) |
| `boss-scripts.json` (optional: when nine dungeon bosses cast what, for the boss timers, by mob type: the HP marks their big casts come at, how long each of their moves takes, what announces or always follows what, and what comes back after how long; what its keys mean is under "Boss scripts" below) | written by hand from our own recordings: 143 pulls of 2026-12-23 to 2026-12-27 ([docs/research/boss-casts.md](../docs/research/boss-casts.md) says how the numbers were found) | none (the IDs and names are NCSOFT's) |
| `tickets.json` (which content ticket ID is which, and how sure: Odyle energy confirmed, four likely, each with the evidence; Odyle energy's +15 every 3 hours) | written by hand from what each ticket did in our own recordings, matched to the caps public daily and weekly checklists give ([mobalytics.gg](https://mobalytics.gg/gamebase/guides/aion-2-daily-weekly-checklist), [metaroad.gg](https://metaroad.gg/aion2/checklist), [expcarry.com](https://expcarry.com/aion-2-daily-weekly-checklist), [mmopixel.com](https://www.mmopixel.com)); the wording is ours | none (the names are NCSOFT's) |
| `boss-cast-defaults.json` (optional: the app's default boss cast names, and which warn and have a timer; an export from the boss casts window, `{ "casts": { "1803080": { "name": "tail swipe", "warn": true, "timer": false } } }`, put here to become everyone's start; each player's own choices still win) | a player's export, checked before it goes in | none (the IDs are NCSOFT's) |
| `pet_<id>.png` (pet portraits, for the pet tracker) | NCSOFT's game asset server, by the bundle's pets' icon names (14 by Aion DPS Meter's) | NCSOFT's artwork, used without a licence |
| `Icon_*.png` (icons for what the Black Cloud Merchant sells and for gear, under each icon's own name: a skin and the gear it looks like share one) | NCSOFT's game asset server, by the icon names `shop-items.json`, `gear.json` and `wings.json` keep (the bundle's, those of the gear and wings Aion DPS Meter added, the Fist skins' worked out from ours, and 271 skins' from <a href="https://metabot.gg/en/aion-2/skins">AION 2 Skins & Costumes - MetaBot.GG</a>, 134 of them on [aion2data.com](https://aion2data.com/skins) too: 254 different pictures, 232 of them fetched for it on 2027-01-02). `shop-items.json` names 1,877 in all | NCSOFT's artwork, used without a licence |
| `Icon_*.png` and the other icons `items.json` names (materials', consumables' and currencies' icons for the market window, under each icon's own name: the 480 `packet-lab market-icons` made are 48 px; the rest it names are pictures already shipped, reused as they are: a pet's soul names its pet's portrait, `pet_<id>` at 64 px, and some consumables a buff icon, 64 px from `item-icons` or 96 px from `effects`) | NCSOFT's game asset server (`assets.playnccdn.com`; the 48 px ones fetched 2026-11-19, the reused ones as their own rows say), by the icon names `items.json` keeps from the bundle's items | NCSOFT's artwork, used without a licence |
| `arcana.json` (which skills each kind of Arcana can carry, for each class; the cards' IDs, names, icon names, item levels and main stats; the sets and their effects; how many skills and enchants each grade has: for the arcana calculator) | the pools, a grade's skills and a skill's largest level: NCSOFT's [published table of Arcana option chances](https://probability.plaync.com/aion2/view?probCategoryId=6af3c608db19cde47609a939), the Korean game's, of 2026-12-23; the IDs, names, sets, slots, largest enchants, main stats and (where the file says so) item levels: NCSOFT's character index (`aion2.plaync.com`), both read 2026-12-28; see [Arcana](#arcana) | none: used without a licence |
| `Icon_Arcana_Card_*.webp` (the 52 Arcana cards' pictures, 192 px, under each icon's own name) | NCSOFT's game asset server (`assets.playnccdn.com`, fetched 2026-12-28), by the icon names in `arcana.json` | NCSOFT's artwork, used without a licence |
| `ICON_*_SKILL_*.png` and `skill-icons.json` (the official class skill icons, 96 px, by base skill ID: the app shows them over NOIA2's, for every variant of a skill) | NCSOFT's game asset server (`assets.playnccdn.com`), by the icon names in a scrape of [aion2.app](https://aion2.app/db/skills)'s skill database | NCSOFT's artwork, used without a licence |
| `effects.json` and the icons it names that aren't a skill's (`ICON_Abnormal_*.png` and others, 96 px): each buff's and debuff's own picture, name and description, which the app shows over its skill's | the pictures: NCSOFT's game asset server; which effect shows which, and what it's called: the table of the game's effects packed inside [NotMeter](https://notmeter.com/) (buffs' and debuffs' IDs, icon names, English names and descriptions only) | none: used without a licence, removed on request |
| `Icon_Item_Usable_*.png` and `item-icons.json` (icons for scroll, potion and food buffs) | NCSOFT's game asset server (`assets.playnccdn.com`), matched to skills by the bundle's item names | NCSOFT's artwork, used without a licence |
| `boss-enrage.json` (optional: bosses' usual enrage limits, which the target frame shows dimmed for the few seconds of a pull before the game says the boss's own time; `limit_s` null for a boss the game gives no timed enrage; each entry's `source` and `note` say how it's known) | written by hand: eight limits read from our own recordings and saved fights (`source: "recordings"`), none now from a guide (`source: "guide"`) | none (the IDs and names are NCSOFT's) |
| `cleansable.json` (optional: the debuffs a cleanse has been seen to take off, which the party frames' cleanse mark goes by, with how often, by which cleanses and when; the app adds those it sees itself in its own config folder) | written by hand from our own recordings (`packet-lab cleanses` over 66 recorded game flows, the rebuilt sessions included: 462 removals by a cleanse, 460 of them taken as cleansable, October and December 2026); the names as `effects.json` has them | none (the IDs and names are NCSOFT's) |

The NOIA2 and RATmeter data stays under their GPL-3.0 licence (the release includes
`LICENSE-GPL-3.0.txt`); the exact upstream commits are in `scripts/gamedata-pins.json` and
in each file's `source` field. `skill-details.json` was scraped from aion2.app, whose
terms don't allow that without permission; it's here at the maintainer's own risk and
will be removed on request from aion2.app or NCSOFT. Until the site has Season 2
(2026-12-16), a few entries are changed by hand from NCSOFT's patch notes (the base
cooldowns the notes change, and Tempest's Call in Sprint Mantra's place), and a few
cooldowns by what casts said in our own recordings (the Brawler's Focused Block, Full Force,
Ferocity and Phantom, Guardian Blessing, Noble Armor, Illusive Clone and Summon: Ancient
Spirit): the file's `source.patched` says which, and from how many casts. A few skill names of our own (`scripts/skill-names.json`:
what the upstream lists lack, or have had wrong since a patch) go over NOIA2's and
RATmeter's when `skills.json` is made. `theostones.json` and `dungeons.json`
hold only the Theostone entries and the dungeon mobs (and `pets.json` the pets' names, `npc-names.json` the NPCs' names) of a larger scraped bundle whose
sources aren't named; they're here on the same terms and will be removed on request.

Aion DPS Meter's code is under the MIT licence, whose text is here
(`LICENSE-MIT-AionDPSMeter.txt`). Its own `THIRD_PARTY.md` says the game's tables, names and
icons in it are NCSOFT's and not under that licence, so what we take from them is NCSOFT's
game data like the rest of this folder, whatever a file's `source` field says of a licence.

## Arcana

What `arcana.json` says, and how sure it is (all of it read on 2026-12-28):

- `rules`: a card has at most 4 different skills, each level 1 to 4; a skill sits on at most
  3 kinds of card, so 12 levels is the most; and each grade's skills at +0 and largest
  enchant.
- `kinds`: 1 to 10, in slots 41 to 50. `pools` names the small pools a kind draws from
  (Chalice and Scales draw from all four). Kinds 7 to 10 carry stats, not skills.
- `classes`: by class code, each small pool's skills by base ID, in the published table's
  order. The table has Korean names; each was matched to its ID by the index's own Korean
  name for it, in all nine classes.
- `families`, `sets` (one a family; `kinds` count toward it) and `cards` (one row a kind and
  family; the grades share its name and picture).
- `item_levels` (on a family): its cards' item level at +0, by grade, the same for every kind;
  the run stops if it isn't. `item_levels_confirmed` says what each rests on: an index that
  showed a card of that family and grade (all seven Unique ones, and five of the lower
  grades), or only `text tables` (the other 16, below). The index gives the same number at
  any enchant; that the game writes the enchants beside it, **90(+5)**, is from its own
  tooltip of one +5 card.
- `stats` (on a card): the Unique one's main stats at +0, for the 20 cards of the 40 with
  skills that were read in an index (`stats_confirmed`); a Scales has two. `stat_per_enchant`:
  what each enchant adds to each of them, by the cards read with enchants on: 1 on Vigor and
  Magic, 2 on Punishment, Protection and Indomitability, and 1 on each stat of any Scales. A
  card whose family wasn't read so (Frenzy and Purity, but for their Scales) has none, and the
  app then says nothing of how its stat grows.
- `confirmed`: `global index` was seen on the global game's characters, `Korean index` only
  on Korea's (in its English answers). Only seen in Korea: the Frenzy and Purity families and
  the four stat kinds. That says nothing on whether the global game has them.

What rests on less:

- The published table is the Korean game's. NCSOFT's global page wasn't read; the worn
  global cards that were read all fit the Korean pools.
- [Aion DPS Meter](https://github.com/SkeeveAN/Aion-DPS-Meter)'s copy of the game's text
  tables (`Client/assets/aion2/items/`, commit e484065) is all there is for three things: that
  the Frenzy and Purity sets read the same in the global game as in Korea's English, the
  icon names of 10 of the 52 cards, and the item levels marked `text tables`. The rest it
  has agrees with the index, every item level the index showed among it.
- That a card below Unique gains the skills it starts without by its first enchants, and only
  then raises levels: the table doesn't say it, and only a few enchanted ones were read (one Legend
  among them), which all fit. The inspect window's best
  Legend, Rare and Common cards go by it, and a card that raised a level with a place still
  empty gets no grade there; the calculator plans Unique cards only.
- That a family's cards that weren't read themselves grow as the ones that were. The app
  checks it against the card you wear before it says so.
- 8 cards have `icon_confirmed: false`: the picture is on the asset server under the name its
  family's other cards point to, but no such card was seen worn.

Korea differs in things the file leaves out: the Punishment, Protection and Indomitability
sets have other effects there (the file has the global ones), and its stat Arcana have
published lists of stats. One Korean thing is in: `stat_kinds`, the stat kinds the Korean
index counts toward those three sets (the global index lists no stat kind in a set).

## Updating

- Names and icons: `packet-lab update-data --pins scripts/gamedata-pins.json --out gamedata`
  (add `--bump` to move to the latest upstream commits, `--lang ko|zh-TW|zh-CN` for other
  skill languages), check the meter still names skills and mobs, then commit the folder.
- Skill details: `packet-lab skill-details <scrape.json> --scraped <date>` from a fresh
  scrape of aion2.app's skill database.
- Theostones: `packet-lab theostones <items.json> --scraped <date>` from a scraped item
  database with in-game descriptions. Theostones missing from `skills.json` are skipped.
- Skill icons: `packet-lab skill-icons <skills scrape.json> --scraped <date>` downloads
  each class skill's official icon at 96 px and writes `skill-icons.json`. Run it before
  `update-data`, which then leaves out NOIA2's icons the official ones stand in for (those
  only class skills with an official icon point at, and no mob skill falls back to).
- Arcana: `python scripts/arcana-data.py --table <table.json> --skills <skills.json> --cards
  <cards.json> --pictures <folder>` writes `arcana.json` and the 192 px pictures (needs
  Python, and Pillow for the pictures). The three files were gathered from NCSOFT's published
  table and its index (and Aion DPS Meter's copy of the text tables, for what
  [Arcana](#arcana) says rests on it) and aren't kept here; the script's own text says what
  each holds. It stops, and leaves `arcana.json` as it was, when they disagree or a skill's
  name, a skill's icon or a card's picture is missing. `--check` looks at the file that's
  here: its shape and limits, and that its skills, icons and pictures exist (not whether the
  pools, texts and pictures are the right ones: only a build from the three files can tell).
  Run it after `skill-icons` and `update-data`.
- Consumable icons: `packet-lab item-icons <items.json> --fetched <date>` downloads the
  icons of consumables whose buffs are named in `skills.json` but have no icon (64 px).
- Dungeons: `packet-lab dungeons <monsters.json> <dungeons.json> --scraped <date>` from the
  same kind of scrape (monsters with their dungeon and mode, and the dungeon list).
- Dungeon maps and corrections: by hand, from a recording of the dungeon. The app places a
  fight by the game's own name for the dungeon first (sent some seconds after you enter),
  then by `maps.json`, then by the mob's type, so a new dungeon whose name starts with a key
  `dungeons.json` has needs neither. Add a map once a recording shows it (numbers follow no
  rule: the Nest's hard mode is 610044, its normal one 600042), and a mob to `corrections` in
  `places.json` where a recording shows `dungeons.json` wrong. The mobs in `mobs` there only
  fill in what it lacks.
- Pets: `packet-lab pets <pets.json> --scraped <date>` from the same kind of scrape.
- Black market items: `packet-lab shop-items <items.json> --scraped <date>` from the same
  kind of scrape (after `pets`: it links each pet item to its pet). That writes the file
  anew, so the next command has to follow it.
- Black market items of a newer client: `packet-lab merge-shop-items <item_names.json>
  --commit <sha>` from Aion DPS Meter's `Client/assets/aion2/items/item_names.json`, then
  `packet-lab shop-icons`. By item ID, its names and grades win, our icon names stay, and
  nothing of ours is dropped; a grade number we don't know stops it. It has no icon name for a
  skin, so a new one gets one only where ours give it away: a Fist its Greatsword's number and
  tier when all eight other weapons of the set agree on the number, and any second item of a
  look we have that look's. Crown Chess's and Eternal Sun's Fists are named by hand, each
  picture looked at beside its set's. Last run on 2027-01-01 (commit `04182465a3ab`): 2,182
  items became 2,624 (450 new; 8 titles and statues once taken for wings moved to `items.json`,
  which had two of them already and is 2,374 items now), 45 were renamed, 735 got the grade they lacked, and 52 Fists, 27 other skins and 51 Theostones got
  their icon name from ours. 281 new skins had none after it, 10 Fists among them; `merge-skins`
  (the next entry) has since given 271 of those one, and the other ten, all worn on the head, show a letter. What `merge-skins` put in
  stays through it, and it works nothing out from them. The grade is the item's own, which needn't be the
  wing's in `wings.json`: the newer client sells Springflower Butterfly, a Unique wing, both as
  a Unique item (532400021 and 022) and as a Special one (532400051 and 052, with another
  wing's picture), and both files say what it says. Every other wing item has its wing's grade.
- Skins' icon names and IDs: `packet-lab merge-skins <skins.json> [--without <source>]…`, then
  `packet-lab shop-icons`. The table is a file made outside this repository: a row an item, and
  with each value the list of sources that state it. In `shop-items.json` go:
  - `icon`, where the item had none.
  - `skin`, the skin ID an item unlocks, only where its icon's number and slot say nothing or the
    wrong one (a few pieces have another set's picture for a stand-in).
  - `outfit` and `pieces` on a "Set" item, the first six digits of its pieces' skin IDs and those
    IDs, only where its icon has no number. `pieces` only when the table says they're all there
    and each is an ID another item of ours has by then, or none of the outfit's sources is off.

  A value goes in when one of its sources isn't switched off. `--without` takes a source's name as
  the table has it, or `inference` for our own reasoning, and can be given more than once; a name
  the table doesn't have stops it. Every run first takes out what the last one put in, so the same
  run again changes nothing, and one with a source switched off takes back what rested on it
  alone. Their pictures stay in the folder: the run lists the ones no data file names any more, to
  delete by hand. A stand-in's icon name is left out when the ID that corrects it is. `source.skins` in the
  file says which sources are in, and which items' icon names came this way. Leads, names the
  asset server has no picture for and rejected names are in the table to read, and never loaded.
  Last run on 2027-01-02 with `--without inference`, so with both sites and the saved answers of
  NCSOFT's character index: 271 icon names, 356 `skin`, 38 `outfit` (all with `pieces`). A value may
  have more than one source: aion2data.com gives 134 of the icon names, 302 `skin` and 25 `outfit`;
  MetaBot.GG all 271, 254 and 37; the saved answers 44 `skin`. 52 of the 1,974 skins still can't be
  tied to a skin ID.
- Gear, wings and pets of a newer client: `packet-lab merge-gear <item_info.json> --names
  <item_names.json> --icons <item_icons.json> --commit <sha>` (only pieces the client has a
  name for and we an icon), `merge-wings <wings.json> --commit <sha>` and `merge-pets
  <pets.json> --commit <sha>`, from the same project, with their pictures. Every merge can
  write to another folder first (`--out <folder>`), and changes nothing when it's run again.
  Last run on 2027-01-01 (commit `04182465a3ab`):
  - Gear: 3,637 pieces became 4,135 (165 of the 498 new ones Fists, 220 Heroic, a grade we
    had none of), and 16 have another icon. The picture of the three Fighting Spirit Belts
    (`Icon_G_Acc_Belt_U_001`, `_R_001` and `_L_001`) isn't on the asset server.
  - Item levels: 359 of ours differed, and 237 took the newer one. The scraped bundle holds
    Korea's level beside the global game's, so each could be looked at. On the 3,202 pieces
    where the two regions differ and the client has a name, theirs is never Korea's: 2,965
    times it is the global level we had, and 237 times a newer one. (Eight of
    those are breastplates that now have the level of the rest of their set.) The other 122 (the Guardian and Archon sets of
    Decanus, Centurion and Tribunus, and eight weapons) the client no longer names, and there
    theirs is Korea's level every time: those stay as they were. No recording shows an item
    level, so none of this is checked against the game itself.
  - Wings: 90 became 116; Abyssal Waves and Fiery Darkness are Unique now, not Special.
  - Pets: 208 became 222, and the 14 pet items without a pet have theirs.
- `gone` in `wings.json` and `pantheon.json`: `true` on an entry the game's tables no longer
  have at the commit last merged (8 wings, 124 decorations), and left out on the rest.
  `merge-wings` and `pantheon` set it afresh each time. Your collection shows such a one only
  when you own it.
- NPC names: `packet-lab npc-names <npcs.json> --scraped <date>` from the same kind of
  scrape. They only name types the mob lists in `npcs.json` don't.
- Gear: `packet-lab gear <items.json> --scraped <date>` from the same kind of scrape.
- Gear grades' counts: `packet-lab line-shares <items.json> --taken <date> --scraped <date>`
  asks cielui.com's item-stats for each class and mode (27 requests, a second apart),
  takes the largest roll of each line on each slot from a scraped item database (the
  upper end of each item's random lines' ranges), and writes `line-shares.json`.
  `--taken` is the day cielui's page says its counts are of. It says which lines top
  players carry that no item in the database rolls on that slot (Korea's gear is
  ahead): the app recommends those to nobody, and counts one at its full share on a
  piece that has it. It also says which skills it put under the class's own ID, or left
  out (`arcana.json` and `skills.json`, from `--data`, say which are whose). The other way
  round, the lines the global
  game's gear rolls on a slot that Korea's doesn't are a table in the command (`GLOBAL`,
  from kisk.app's scoring page), written to the file as `global`; the app gives each
  the class's share on the slot that carries it most. The command says when the counts
  come to have one of them on its slot. Run it again now and then: what top players
  carry moves with the game's patches.
- Item names: `packet-lab item-names <items.json> --scraped <date>` from the same kind of
  scrape: its materials, consumables and currencies, by name and grade only.
- Item icons: `packet-lab market-icons <items.json> --fetched <date>` after `item-names`,
  `gear-icons`, `shop-icons`, `pet-icons`, `effects`, `item-icons` and `skill-icons`:
  gives each item in `items.json` its icon name from the same kind of scrape, and puts the
  icons it makes into this folder at 48 px as `<icon>.png`. `--from <folder>` (more than
  once if need be) shrinks them from icons already downloaded from NCSOFT's asset server
  at full size; the rest are downloaded from it one at a time, a second apart
  (`--offline`: none). One the server hasn't got (a 404) is listed and its items left
  without an icon name; any other answer (429, a 5xx, no answer) stops the run, and
  `items.json` is left as it was. Icons already here are kept. A name `effects.json`,
  `item-icons.json` or `skill-icons.json` lists is that command's, at its own size (64 or
  96 px): reused when it's here, never made at 48 px (its items get no icon name till that
  command has run). Items `gear.json` or `shop-items.json` already show an icon for get
  none, and a pet's soul names its pet's portrait (`pet_<id>`, 64 px), so nothing is
  shipped twice. Last run on
  2026-12-19 from the icons fetched on 2026-11-19, with no download: 1,934 of the 2,368
  items named (430 more show the shop's icon or a pet's portrait; the scrape lacks 4),
  480 new icons, 2.7 MB.
- Pet portraits: `packet-lab pet-icons <pets.json>` from the same kind of scrape (its pets'
  icon names), downloaded from NCSOFT's asset server at 64 px.
- Black market and gear icons: `packet-lab shop-items <items.json> --scraped <date>` keeps
  each item's icon name (skins, Theostones, wings, emotes, skin chests); `packet-lab
  gear-icons <items.json>` adds each piece's icon name to `gear.json`. `packet-lab
  shop-icons` and `gear-icons` download the icons from NCSOFT's asset server at 48 px as
  `<icon>.png` (four at a time; icons already there, a skin's and its gear's shared, are
  kept).
- Wings: `packet-lab wings <wings.json> --scraped <date>` from the same kind of scrape (a
  JSON object by wing ID), fetching any wing icon not there yet.
- Pantheon: `packet-lab pantheon <pantheon.json> --commit <sha>` from Aion DPS Meter's
  `Backend/src/data/aion2/pantheon.json`, fetching any decoration icon not there yet. It
  merges: what a newer table no longer has stays, marked `gone` (`source.before` is the commit
  that's from).
  Nine pictures aren't on the asset server: `icon_AD_pic_L_l_Verteron_ZumionVillage`, and those of
  the eight "Wrathful" artworks (198 to 205) added on 2027-01-01.
- Boss skill names: checked on 2026-11-16 against Aion DPS Meter's newer `skill_names.json`
  (commit e5e8ec4b43be): every boss and mob skill the game's text names (2,814 of 9,625) is
  already named the same in `skills.json` and `boss-skills.json`; the other 6,811 are only
  "Attack" in the game, in every language, so they stay unnamed (yours from the boss casts
  window, or our labels in `boss-mechanics.json`).
- Pet spawns: `packet-lab pet-spawns <pets.json> <regions.json> --commit <sha>` from Aion DPS
  Meter's `Client/assets/aion2/pets/` at that commit.
- Boss skill names: `packet-lab boss-skills <skill_names.json> --commit <sha>` from Aion DPS
  Meter's `Backend/src/data/aion2/skill_names.json` (after `update-data`: it leaves out the
  skills `skills.json` already gives the same name).
- Pet map: `packet-lab pet-map <spawns.json> --regions <regions.json> --images <dir> --commit <sha>`
  from the same folder, after `pet-spawns` (it takes which mobs give which pet from
  `pet-spawns.json`). `regions.json` is Questlog's
  `questlog.gg/aion-2/api/trpc/map.getRegions?input={"language":"en"}`; the images are its
  `cdn.questlog.gg/aion-2/map/v3/<key>.webp` (the world maps and Lower Reshanta) and
  `cdn.questlog.gg/aion-2/assets/Game/UI/Map/WorldMap/<key>/Res/<key>_<x>_<y>.webp` (Middle
  and Upper Reshanta's 2×2 tiles).
- Boss scripts: by hand, from recordings, and only what they prove. One entry a boss, in
  seconds and percent of its HP:
  - `modes`: its mob `type` in each mode, how many `pulls` of it were recorded (not how often
    each line below was seen: some were joined late, and a few moves were only ever made in the
    other mode), and `taken_over` (true: copied from another mode, not checked). Anything below
    with `types` holds only in those.
  - `lengths`: seconds from a move's start to the next one's. A cast that isn't here counts as
    no move (helpers' casts, and those that go on beside what the boss does).
  - `chains`: the move that always follows this one. `forks`: the follower is `then` when `s`
    seconds have passed since the last of `skills`, else `other`. `repeats`: a follower that may be
    made twice in a row when the move it follows began with the boss's HP at or under this; nobody
    knows beforehand, so until the second one there's no countdown. `blocks`: from the `nth` cast
    of `skill` the boss is busy for `s` seconds. `after_stagger` 1: it makes one ordinary move
    after a stagger before a cast that is due.
  - `casts`: the timers, those with the right of way first. `skills`: any of them is this cast;
    `nth`: which use in the pull. Exactly one of these says when it comes: `at_hp` (the first
    free moment once its HP is at or under this), `from` (`s` seconds after another cast began;
    dropped when a move that isn't in `via` begins), `again` (ready `s` seconds after its last
    use; `pick` `first`: then taken at the first free moment, `any`: whenever) or `opening` (the
    first of a pull, by your last fight's second). Beside it: `after` (and not sooner than this),
    `lead` (casts that announce it, `s` seconds ahead; `not_after_stagger`: not as the boss's first
    move after one), `say` `soon` (it comes, but no second can be said; with `again`, once it's
    ready), `off` (no timer unless you turn it on).

  An entry that makes no sense is left out by itself when the app reads the file.
- Boss mechanics: by hand. Each has a `seen` date once our own captures have shown it; the
  rest are leads until a run does (look in a saved fight's `effects` and `boss_casts`).
  `quiet`: true is for a card that would come several times a minute, or right beside
  something worse: it shows only while no other warning does, and has no sound but one the
  player gave its cast. A card with `steps` needs a `max_s` past its last step. `docs/guide.md`
  says how many mechanics, bosses and dungeons there are; a test counts them.
- Gathering: `packet-lab gather-map <markers.json> --icons <dir>`. `markers.json` is
  Questlog's `questlog.gg/aion-2/api/trpc/map.getMarkers?input={"language":"en"}`; the icons
  are its `cdn.questlog.gg/aion-2<icon path>.webp` for each material's `icon` (saved by name,
  `<icon name>.webp`), shrunk to 64 px.
